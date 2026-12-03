(function () {
    'use strict';

    window.addEventListener('DOMContentLoaded', function () {
        const canvas = document.getElementById('game-canvas');
        const menuOverlay = document.getElementById('menu-overlay');
        const btnStart = document.getElementById('btn-start');
        const btnMenuRadio = document.getElementById('btn-menu-radio');
        const btnMenuMute = document.getElementById('btn-menu-mute');

        if (!canvas || typeof THREE === 'undefined') {
            console.error('Missing #game-canvas or THREE.js');
            return;
        }

        // --- Renderer, Scene, Camera ---
        const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(window.innerWidth, window.innerHeight);
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        if (THREE.ACESFilmicToneMapping !== undefined) {
            renderer.toneMapping = THREE.ACESFilmicToneMapping;
            renderer.toneMappingExposure = 1.18;
        }

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.4, 1850);

        window.addEventListener('resize', function () {
            camera.aspect = window.innerWidth / window.innerHeight;
            camera.updateProjectionMatrix();
            renderer.setSize(window.innerWidth, window.innerHeight);
        });

        // --- Initialize World & Subsystems ---
        if (window.GTAWorld && typeof window.GTAWorld.init === 'function') {
            window.GTAWorld.init(scene, renderer);
        }

        // Ensure crisp 2048x2048 directional shadow map
        scene.traverse(function (obj) {
            if (obj && obj.isDirectionalLight && obj.castShadow && obj.shadow) {
                if (obj.shadow.mapSize.width < 2048 || obj.shadow.mapSize.height < 2048) {
                    obj.shadow.mapSize.set(2048, 2048);
                    if (obj.shadow.map) {
                        obj.shadow.map.dispose();
                        obj.shadow.map = null;
                    }
                }
            }
        });

        if (window.GTAVehicles && typeof window.GTAVehicles.init === 'function') {
            window.GTAVehicles.init(scene);
        }
        if (window.GTACharacters && typeof window.GTACharacters.init === 'function') {
            window.GTACharacters.init(scene);
        }
        if (window.GTAMissions && typeof window.GTAMissions.init === 'function') {
            window.GTAMissions.init(scene);
        }

        const worldMinimapData = (window.GTAWorld && typeof window.GTAWorld.getMinimapData === 'function')
            ? window.GTAWorld.getMinimapData()
            : { bounds: 340, buildings: [], roads: [], water: [] };

        // --- Safe Starting Spawn (Downtown Neon Central Plaza) ---
        let spawnX = 0;
        let spawnZ = 32;
        if (window.GTAWorld && typeof window.GTAWorld.resolveCollision === 'function') {
            const safe = window.GTAWorld.resolveCollision(spawnX, spawnZ, 2.0);
            spawnX = safe.x;
            spawnZ = safe.z;
        }
        const spawnY = (window.GTAWorld && typeof window.GTAWorld.getGroundHeight === 'function')
            ? window.GTAWorld.getGroundHeight(spawnX, spawnZ)
            : 0;

        // --- Player State ---
        const WEAPON_ORDER = ['fist', 'stick', 'blaster', 'bomb'];
        const playerState = {
            x: spawnX,
            y: spawnY,
            z: spawnZ,
            yaw: Math.PI,
            speed: 0,
            health: 100,
            armor: 50,
            cash: 250,
            wanted: 0,
            heatTimer: 0,
            weapon: 'blaster',
            inVehicle: null
        };

        if (window.GTACharacters && typeof window.GTACharacters.setPlayerVisible === 'function') {
            window.GTACharacters.setPlayerVisible(true, playerState.x, playerState.y, playerState.z, playerState.yaw);
        }

        // --- Game Loop & Camera State ---
        let gameStarted = false;
        let isPaused = true;
        let audioInitialized = false;
        let timeOfDay01 = 0.42; // ~10:05 AM
        let scenicAngle = 0;

        let camYaw = 0;
        let camPitch = 0.02;
        let camDist = 8.5;
        let lastMouseLookTime = -10;
        let isDragging = false;
        let prevMouseX = 0;
        let prevMouseY = 0;

        const camPosSmooth = new THREE.Vector3(playerState.x, playerState.y + 2, playerState.z + 6);
        const camLookSmooth = new THREE.Vector3(playerState.x, playerState.y + 1.68, playerState.z);
        const _aimRayDir = new THREE.Vector3(0, 0, -1);

        function getCameraAimDir() {
            camera.getWorldDirection(_aimRayDir);
            if (playerState.inVehicle) {
                return { x: _aimRayDir.x, y: _aimRayDir.y, z: _aimRayDir.z };
            }
            // Converge center-reticle ray onto a downrange target point 32m ahead of camera
            const targetX = camera.position.x + _aimRayDir.x * 32;
            const targetY = camera.position.y + _aimRayDir.y * 32;
            const targetZ = camera.position.z + _aimRayDir.z * 32;
            const dx = targetX - playerState.x;
            const dy = targetY - ((playerState.y || 0) + 1.4);
            const dz = targetZ - playerState.z;
            const len = Math.hypot(dx, dy, dz) || 1;
            return { x: dx / len, y: dy / len, z: dz / len };
        }

        // --- Particle System (Sparks, Explosions) ---
        const particles = [];
        const particleGeo = new THREE.SphereGeometry(0.35, 6, 6);
        const MAX_PARTICLES = 120;

        function spawnParticle(x, y, z, vx, vy, vz, colorHex, scale, life, gravity, grow) {
            if (particles.length >= MAX_PARTICLES) {
                const oldest = particles.shift();
                scene.remove(oldest.mesh);
                oldest.mesh.material.dispose();
            }
            const mat = new THREE.MeshBasicMaterial({
                color: colorHex,
                transparent: true,
                opacity: 0.85,
                depthWrite: false
            });
            const mesh = new THREE.Mesh(particleGeo, mat);
            mesh.position.set(x, y, z);
            mesh.scale.setScalar(scale);
            scene.add(mesh);
            particles.push({
                mesh,
                vx, vy, vz,
                life,
                maxLife: life,
                gravity: gravity || 0,
                grow: grow || 0,
                baseScale: scale
            });
        }

        function spawnSparks(x, y, z, count) {
            for (let i = 0; i < count; i++) {
                const a = Math.random() * Math.PI * 2;
                const sp = 3 + Math.random() * 7;
                spawnParticle(
                    x, y, z,
                    Math.cos(a) * sp,
                    2 + Math.random() * 5,
                    Math.sin(a) * sp,
                    Math.random() > 0.4 ? 0xffcc33 : 0xff6600,
                    0.32,
                    0.35 + Math.random() * 0.25,
                    14,
                    -0.3
                );
            }
        }

        function spawnExplosion(x, y, z) {
            for (let i = 0; i < 20; i++) {
                const a = Math.random() * Math.PI * 2;
                const sp = 2 + Math.random() * 10;
                const isFire = i < 13;
                spawnParticle(
                    x + (Math.random() - 0.5) * 1.2,
                    y + 0.8,
                    z + (Math.random() - 0.5) * 1.2,
                    Math.cos(a) * sp,
                    3 + Math.random() * 8,
                    Math.sin(a) * sp,
                    isFire ? (Math.random() > 0.5 ? 0xff5500 : 0xffcc22) : 0x333333,
                    isFire ? 1.4 : 1.9,
                    isFire ? 0.55 : 0.95,
                    isFire ? 3 : -1.5,
                    isFire ? 2.4 : 3.2
                );
            }
            if (window.GTAAudio && typeof window.GTAAudio.playExplosion === 'function') {
                window.GTAAudio.playExplosion();
            }
        }

        function updateParticles(dt) {
            for (let i = particles.length - 1; i >= 0; i--) {
                const p = particles[i];
                p.life -= dt;
                if (p.life <= 0) {
                    scene.remove(p.mesh);
                    p.mesh.material.dispose();
                    particles.splice(i, 1);
                    continue;
                }
                p.vy -= p.gravity * dt;
                p.mesh.position.x += p.vx * dt;
                p.mesh.position.y += p.vy * dt;
                p.mesh.position.z += p.vz * dt;
                const t = 1 - p.life / p.maxLife;
                const s = Math.max(0.05, p.baseScale + p.grow * t);
                p.mesh.scale.setScalar(s);
                p.mesh.material.opacity = Math.max(0, 0.85 * (p.life / p.maxLife));
            }
        }

        // --- Wanted / Heat Management ---
        const keys = {};
        let attackCooldown = 0;
        let heatAccumulator = 0;
        let eUsedForVehicle = false;
        let reticleHitPulse = false;

        function addHeat(amount, reasonText) {
            if (!(amount > 0)) return;
            const prevWanted = playerState.wanted;
            heatAccumulator += amount;

            if (heatAccumulator >= 1) {
                const wholeStars = Math.floor(heatAccumulator);
                heatAccumulator -= wholeStars;
                playerState.wanted = Math.min(5, playerState.wanted + wholeStars);
            }
            if (playerState.wanted > 0) {
                playerState.heatTimer = 18 + playerState.wanted * 4;
            }
            if (playerState.wanted > prevWanted && reasonText && window.GTAHud && typeof window.GTAHud.showToast === 'function') {
                window.GTAHud.showToast(reasonText, '#ff4d4d');
            }
        }

        function togglePauseMenu(show) {
            isPaused = show;
            if (menuOverlay) {
                if (show) {
                    menuOverlay.classList.remove('hidden');
                    menuOverlay.style.display = '';
                    if (document.pointerLockElement === canvas) {
                        document.exitPointerLock();
                    }
                    if (window.GTAHud && typeof window.GTAHud.setReticle === 'function') {
                        window.GTAHud.setReticle({ visible: false, locked: false, hit: false });
                    }
                } else {
                    menuOverlay.classList.add('hidden');
                    menuOverlay.style.display = 'none';
                }
            }
        }

        function startOrResumeGame() {
            if (!audioInitialized && window.GTAAudio && typeof window.GTAAudio.init === 'function') {
                window.GTAAudio.init();
                audioInitialized = true;
            }
            gameStarted = true;
            togglePauseMenu(false);
            updateCamera(1, performance.now() * 0.001);
        }

        if (btnStart) {
            btnStart.addEventListener('click', function () {
                startOrResumeGame();
            });
        }

        function handleEnterExitVehicle() {
            if (!window.GTAVehicles) return false;
            if (playerState.inVehicle) {
                const v = playerState.inVehicle;
                let exitPos = window.GTAVehicles.exitVehicle(v);

                // Ensure player does not get stranded in water when exiting a boat near shore/pier
                if (window.GTAWorld && typeof window.GTAWorld.isPointInWater === 'function' && window.GTAWorld.isPointInWater(exitPos.x, exitPos.z)) {
                    if (typeof window.GTAWorld.resolveCollision === 'function') {
                        const dry = window.GTAWorld.resolveCollision(exitPos.x, exitPos.z, 0.8);
                        exitPos = { x: dry.x, z: dry.z };
                    }
                }

                playerState.inVehicle = null;
                playerState.x = exitPos.x;
                playerState.z = exitPos.z;
                playerState.y = (window.GTAWorld && typeof window.GTAWorld.getGroundHeight === 'function')
                    ? window.GTAWorld.getGroundHeight(exitPos.x, exitPos.z)
                    : 0;
                playerState.speed = 0;
                if (window.GTACharacters && typeof window.GTACharacters.setPlayerVisible === 'function') {
                    window.GTACharacters.setPlayerVisible(true, playerState.x, playerState.y, playerState.z, playerState.yaw);
                }
                if (window.GTAAudio && typeof window.GTAAudio.playEnterCar === 'function') {
                    window.GTAAudio.playEnterCar();
                }
                return true;
            } else {
                const nearest = window.GTAVehicles.getNearestVehicle(playerState.x, playerState.z, 7.2);
                if (nearest) {
                    const wasTraffic = !!nearest.isTraffic;
                    window.GTAVehicles.enterVehicle(nearest);
                    playerState.inVehicle = nearest;
                    playerState.x = nearest.x;
                    playerState.y = nearest.y;
                    playerState.z = nearest.z;
                    playerState.yaw = nearest.yaw;
                    if (window.GTACharacters && typeof window.GTACharacters.setPlayerVisible === 'function') {
                        window.GTACharacters.setPlayerVisible(false, nearest.x, nearest.y, nearest.z, nearest.yaw);
                    }
                    if (window.GTAAudio && typeof window.GTAAudio.playEnterCar === 'function') {
                        window.GTAAudio.playEnterCar();
                    }

                    // Stealing a police cruiser or hijacking near police raises wanted level
                    let copWitness = !!nearest.isPolice;
                    if (!copWitness && window.GTACharacters && typeof window.GTACharacters.getPeds === 'function') {
                        const peds = window.GTACharacters.getPeds();
                        for (let i = 0; i < peds.length; i++) {
                            const p = peds[i];
                            if (p.alive && p.isCop && Math.hypot(p.x - nearest.x, p.z - nearest.z) < 35) {
                                copWitness = true;
                                break;
                            }
                        }
                    }
                    if (!copWitness && wasTraffic) {
                        const allV = window.GTAVehicles.getVehicles();
                        for (let i = 0; i < allV.length; i++) {
                            if (allV[i] !== nearest && allV[i].isPolice && Math.hypot(allV[i].x - nearest.x, allV[i].z - nearest.z) < 38) {
                                copWitness = true;
                                break;
                            }
                        }
                    }
                    if (copWitness) {
                        addHeat(1, 'Grand Theft Auto! Wanted +1');
                    }
                    return true;
                }
            }
            return false;
        }

        function performPlayerAttack() {
            if (!gameStarted || isPaused || playerState.inVehicle || attackCooldown > 0) return null;
            if (!window.GTACharacters || typeof window.GTACharacters.triggerAttack !== 'function') return null;

            const aimDir = getCameraAimDir();
            const result = window.GTACharacters.triggerAttack(playerState, camYaw, aimDir);

            if (playerState.weapon === 'fist') {
                attackCooldown = 0.28;
                if (window.GTAAudio && typeof window.GTAAudio.playPunch === 'function') {
                    window.GTAAudio.playPunch();
                }
                if (result && result.hit) {
                    reticleHitPulse = true;
                }
                if (result && result.heatAdded > 0) {
                    addHeat(result.heatAdded, 'Assault! Wanted Level Up');
                }
            } else if (playerState.weapon === 'stick') {
                attackCooldown = 0.42;
                if (result && result.hit) {
                    reticleHitPulse = true;
                }
                if (result && result.heatAdded > 0) {
                    addHeat(result.heatAdded, 'Assault! Wanted Level Up');
                }
            } else if (playerState.weapon === 'bomb') {
                attackCooldown = 0.55;
                if (result) {
                    reticleHitPulse = true;
                }
                if (playerState.wanted > 0) {
                    playerState.heatTimer = Math.max(playerState.heatTimer, 18);
                }
            } else {
                // Blaster
                attackCooldown = 0.20;
                if (window.GTAAudio && typeof window.GTAAudio.playShoot === 'function') {
                    window.GTAAudio.playShoot();
                }
                if (result) {
                    reticleHitPulse = true;
                }
                // Shots fired near cops or while already wanted draw police heat
                if (playerState.wanted === 0 && window.GTACharacters.getPeds) {
                    const peds = window.GTACharacters.getPeds();
                    for (let i = 0; i < peds.length; i++) {
                        if (peds[i].alive && peds[i].isCop && Math.hypot(peds[i].x - playerState.x, peds[i].z - playerState.z) < 40) {
                            addHeat(1, 'Shots Fired! Wanted +1');
                            break;
                        }
                    }
                } else if (playerState.wanted > 0) {
                    playerState.heatTimer = Math.max(playerState.heatTimer, 18);
                }
            }
            return result;
        }

        function switchWeapon(nextWeapon) {
            if (nextWeapon && WEAPON_ORDER.includes(nextWeapon)) {
                playerState.weapon = nextWeapon;
            } else {
                const idx = WEAPON_ORDER.indexOf(playerState.weapon);
                playerState.weapon = WEAPON_ORDER[(idx + 1) % WEAPON_ORDER.length];
            }
            if (window.GTAHud && typeof window.GTAHud.showToast === 'function') {
                window.GTAHud.showToast('Weapon: ' + playerState.weapon.toUpperCase(), '#22d3ee');
            }
        }

        window.addEventListener('keydown', function (e) {
            const code = e.code;
            keys[code] = true;

            if (code === 'Escape' || code === 'KeyP') {
                if (gameStarted) {
                    togglePauseMenu(!isPaused);
                }
                return;
            }

            if (!gameStarted || isPaused) return;

            if (code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight' || code === 'Space') {
                e.preventDefault();
            }

            if (code === 'KeyE') {
                if (!e.repeat) {
                    eUsedForVehicle = handleEnterExitVehicle();
                }
            } else if (code === 'KeyF') {
                if (!e.repeat) {
                    handleEnterExitVehicle();
                }
            } else if (code === 'Tab') {
                e.preventDefault();
                if (!playerState.inVehicle) {
                    switchWeapon();
                }
            } else if (code === 'Digit1') {
                switchWeapon('fist');
            } else if (code === 'Digit2') {
                switchWeapon('stick');
            } else if (code === 'Digit3') {
                switchWeapon('blaster');
            } else if (code === 'Digit4') {
                switchWeapon('bomb');
            } else if (code === 'KeyR') {
                if (window.GTAAudio && typeof window.GTAAudio.toggleRadio === 'function') {
                    const station = window.GTAAudio.toggleRadio();
                    if (btnMenuRadio) btnMenuRadio.textContent = 'Radio: ' + station;
                    if (window.GTAHud && typeof window.GTAHud.showToast === 'function') {
                        window.GTAHud.showToast(station, '#22d3ee');
                    }
                }
            } else if (code === 'KeyM') {
                if (window.GTAAudio && typeof window.GTAAudio.toggleMute === 'function') {
                    const muted = window.GTAAudio.toggleMute();
                    if (btnMenuMute) btnMenuMute.textContent = muted ? 'Audio: Muted' : 'Audio: On';
                    if (window.GTAHud && typeof window.GTAHud.showToast === 'function') {
                        window.GTAHud.showToast(muted ? 'Audio Muted' : 'Audio Unmuted', '#ffffff');
                    }
                }
            } else if (code === 'KeyT') {
                timeOfDay01 = (timeOfDay01 + 2 / 24) % 1;
                if (window.GTAHud && typeof window.GTAHud.showToast === 'function') {
                    window.GTAHud.showToast('Time: ' + formatClock(timeOfDay01), '#66ccff');
                }
            } else if (code === 'KeyH') {
                if (playerState.inVehicle && !playerState.inVehicle.isHelicopter && window.GTAAudio && typeof window.GTAAudio.playHorn === 'function') {
                    window.GTAAudio.playHorn();
                }
            } else if (code === 'KeyN') {
                if (window.GTAMissions && typeof window.GTAMissions.selectNextMission === 'function') {
                    const title = window.GTAMissions.selectNextMission(playerState);
                    if (window.GTAHud && typeof window.GTAHud.showToast === 'function') {
                        window.GTAHud.showToast('Mission: ' + title, '#00e5ff');
                    }
                }
            } else if (code === 'KeyJ' || code === 'ControlLeft' || code === 'ControlRight') {
                performPlayerAttack();
            }
        });

        window.addEventListener('keyup', function (e) {
            keys[e.code] = false;
            if (e.code === 'KeyE') {
                eUsedForVehicle = false;
            }
        });

        // Mouse orbit & attack
        canvas.addEventListener('mousedown', function (e) {
            if (!gameStarted || isPaused) return;
            if (e.button === 0) {
                isDragging = true;
                prevMouseX = e.clientX;
                prevMouseY = e.clientY;
                if (!playerState.inVehicle) {
                    performPlayerAttack();
                }
            } else if (e.button === 2) {
                isDragging = true;
                prevMouseX = e.clientX;
                prevMouseY = e.clientY;
            }
        });

        window.addEventListener('mouseup', function () {
            isDragging = false;
        });

        window.addEventListener('mousemove', function (e) {
            if (!gameStarted || isPaused) return;
            if (document.pointerLockElement === canvas) {
                camYaw -= e.movementX * 0.0028;
                camPitch = Math.max(-0.25, Math.min(0.85, camPitch + e.movementY * 0.0022));
                lastMouseLookTime = performance.now() * 0.001;
            } else if (isDragging) {
                const dx = e.clientX - prevMouseX;
                const dy = e.clientY - prevMouseY;
                prevMouseX = e.clientX;
                prevMouseY = e.clientY;
                camYaw -= dx * 0.0055;
                camPitch = Math.max(-0.25, Math.min(0.85, camPitch + dy * 0.0045));
                lastMouseLookTime = performance.now() * 0.001;
            }
        });

        canvas.addEventListener('wheel', function (e) {
            if (!gameStarted || isPaused) return;
            camDist = Math.max(5.5, Math.min(20, camDist + e.deltaY * 0.006));
        }, { passive: true });

        canvas.addEventListener('contextmenu', function (e) {
            e.preventDefault();
        });

        // --- Helpers ---
        function formatClock(t01) {
            const totalMinutes = Math.floor(((t01 % 1) + 1) % 1 * 24 * 60);
            const hh = Math.floor(totalMinutes / 60) % 24;
            const mm = totalMinutes % 60;
            return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
        }

        function lerpAngle(a, b, t) {
            let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
            if (diff < -Math.PI) diff += Math.PI * 2;
            return a + diff * t;
        }

        function applyDamage(amount) {
            if (amount <= 0) return;
            let rem = amount;
            if (playerState.armor > 0) {
                const absorbed = Math.min(playerState.armor, rem);
                playerState.armor -= absorbed;
                rem -= absorbed;
            }
            if (rem > 0) {
                playerState.health = Math.max(0, playerState.health - rem);
            }
            if (window.GTAAudio && typeof window.GTAAudio.playDamage === 'function') {
                window.GTAAudio.playDamage();
            }
            if (playerState.health <= 0) {
                handleWasted();
            }
        }

        function handleWasted() {
            if (playerState.inVehicle && window.GTAVehicles) {
                window.GTAVehicles.exitVehicle(playerState.inVehicle);
                playerState.inVehicle = null;
            }
            const penalty = Math.min(playerState.cash, 50);
            playerState.cash -= penalty;
            playerState.health = 100;
            playerState.armor = 25;
            playerState.wanted = 0;
            playerState.heatTimer = 0;
            heatAccumulator = 0;
            playerState.speed = 0;

            const safe = (window.GTAWorld && typeof window.GTAWorld.resolveCollision === 'function')
                ? window.GTAWorld.resolveCollision(0, 32, 2.5)
                : { x: 0, z: 32 };
            playerState.x = safe.x;
            playerState.z = safe.z;
            playerState.y = (window.GTAWorld && typeof window.GTAWorld.getGroundHeight === 'function')
                ? window.GTAWorld.getGroundHeight(safe.x, safe.z)
                : 0;

            if (window.GTACharacters && typeof window.GTACharacters.setPlayerVisible === 'function') {
                window.GTACharacters.setPlayerVisible(true, playerState.x, playerState.y, playerState.z, playerState.yaw);
            }
            if (window.GTAHud && typeof window.GTAHud.showToast === 'function') {
                window.GTAHud.showToast('WASTED! Hospital Fee -$' + penalty, '#ff3344');
            }
        }

        function updateWantedCooldown(dt, vehiclesList, pedsList) {
            if (playerState.wanted <= 0) {
                playerState.heatTimer = 0;
                return;
            }
            let copNearby = false;
            for (let i = 0; i < vehiclesList.length; i++) {
                const v = vehiclesList[i];
                if (v.isPolice && !v.wrecked && v !== playerState.inVehicle) {
                    if (Math.hypot(v.x - playerState.x, v.z - playerState.z) < 42) {
                        copNearby = true;
                        break;
                    }
                }
            }
            if (!copNearby) {
                for (let i = 0; i < pedsList.length; i++) {
                    const p = pedsList[i];
                    if (p.alive && p.isCop && Math.hypot(p.x - playerState.x, p.z - playerState.z) < 34) {
                        copNearby = true;
                        break;
                    }
                }
            }

            const decayRate = copNearby ? 0.15 : 1.0;
            playerState.heatTimer -= dt * decayRate;
            if (playerState.heatTimer <= 0) {
                playerState.wanted = Math.max(0, playerState.wanted - 1);
                if (playerState.wanted > 0) {
                    playerState.heatTimer = 14;
                } else {
                    heatAccumulator = 0;
                    if (window.GTAHud && typeof window.GTAHud.showToast === 'function') {
                        window.GTAHud.showToast('Heat Cleared!', '#39ff14');
                    }
                }
            }
        }

        function updateCamera(dt, nowSec) {
            if (!gameStarted || isPaused) {
                scenicAngle += dt * 0.14;
                const r = 135;
                camera.position.set(
                    Math.cos(scenicAngle) * r,
                    58 + Math.sin(scenicAngle * 0.7) * 10,
                    Math.sin(scenicAngle) * r
                );
                camera.lookAt(0, 14, 0);
                return;
            }

            // Orbit camera with Q / E (when E wasn't just used to enter/exit)
            if (keys['KeyQ']) {
                camYaw += dt * 2.1;
                lastMouseLookTime = nowSec;
            }
            if (keys['KeyE'] && !eUsedForVehicle) {
                camYaw -= dt * 2.1;
                lastMouseLookTime = nowSec;
            }

            const v = playerState.inVehicle;
            const inCar = !!v;
            const isHeli = Boolean(v && v.isHelicopter);
            const isBoat = Boolean(v && v.isBoat);

            // Smooth auto-align behind vehicle when driving/sailing/flying and not actively orbiting
            if (inCar && (nowSec - lastMouseLookTime > 1.2) && (Math.abs(playerState.speed) > 1.2 || (isHeli && (v.y > 0.5 || Math.abs(v.vy || 0) > 0.4)))) {
                const targetYaw = playerState.yaw + Math.PI;
                camYaw = lerpAngle(camYaw, targetYaw, Math.min(1, dt * (isHeli ? 2.4 : 3.4)));
            }

            const dist = isHeli ? Math.max(camDist, 14.2) : (isBoat ? Math.max(camDist, 10.6) : (inCar ? Math.max(camDist, 8.8) : Math.min(camDist, 5.4)));
            const targetHeight = isHeli ? 2.5 : (inCar ? 1.75 : 1.58);
            const shoulderOffset = inCar ? 0 : 0.62;
            const rightX = Math.cos(camYaw) * shoulderOffset;
            const rightZ = -Math.sin(camYaw) * shoulderOffset;
            const lookTarget = new THREE.Vector3(playerState.x + rightX, playerState.y + targetHeight, playerState.z + rightZ);

            const horiz = Math.cos(camPitch) * dist;
            const vert = Math.sin(camPitch) * dist + (isHeli ? 3.4 : (inCar ? 1.7 : 0));
            const desiredX = lookTarget.x + Math.sin(camYaw) * horiz;
            const desiredZ = lookTarget.z + Math.cos(camYaw) * horiz;
            let desiredY = lookTarget.y + vert;

            const groundAtCam = (window.GTAWorld && typeof window.GTAWorld.getGroundHeight === 'function')
                ? window.GTAWorld.getGroundHeight(desiredX, desiredZ)
                : 0;
            desiredY = Math.max(desiredY, groundAtCam + 1.2);

            camPosSmooth.lerp(new THREE.Vector3(desiredX, desiredY, desiredZ), Math.min(1, dt * (isHeli ? 7.5 : 9.5)));
            camLookSmooth.lerp(lookTarget, Math.min(1, dt * 12));
            camera.position.copy(camPosSmooth);
            camera.lookAt(camLookSmooth);
        }

        // --- Main Animation Loop ---
        let lastTime = performance.now();

        function tick(now) {
            requestAnimationFrame(tick);
            const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
            lastTime = now;
            const nowSec = now * 0.001;

            if (attackCooldown > 0) attackCooldown -= dt;

            // Advance day/night clock smoothly
            timeOfDay01 = (timeOfDay01 + dt / 300) % 1;
            if (window.GTAWorld && typeof window.GTAWorld.update === 'function') {
                window.GTAWorld.update(dt, timeOfDay01);
            }

            let speedMph = 0;

            if (gameStarted && !isPaused) {
                // Vehicle driving / sailing / flying
                if (playerState.inVehicle && window.GTAVehicles) {
                    const v = playerState.inVehicle;
                    const steerLeft = (keys['KeyA'] || keys['ArrowLeft']) ? 1 : 0;
                    const steerRight = (keys['KeyD'] || keys['ArrowRight']) ? 1 : 0;
                    const carInput = {
                        throttle: (keys['KeyW'] || keys['ArrowUp']) ? 1 : 0,
                        brake: (keys['KeyS'] || keys['ArrowDown']) ? 1 : 0,
                        steer: steerLeft - steerRight,
                        handbrake: !!keys['Space'],
                        ascend: !!keys['Space'],
                        descend: !!(keys['ShiftLeft'] || keys['ShiftRight'] || keys['KeyC'])
                    };
                    const driveRes = window.GTAVehicles.drivePlayerVehicle(v, carInput, dt) || { speedMph: 0, crashIntensity: 0 };
                    speedMph = Math.abs(driveRes.speedMph || 0);
                    playerState.x = v.x;
                    playerState.y = v.y;
                    playerState.z = v.z;
                    playerState.yaw = v.yaw;
                    playerState.speed = v.speed || 0;

                    if (driveRes.crashIntensity > 0.35) {
                        spawnSparks(
                            v.x + Math.sin(v.yaw) * 2.0,
                            (v.y || 0) + 0.8,
                            v.z + Math.cos(v.yaw) * 2.0,
                            Math.min(10, Math.floor(driveRes.crashIntensity * 10))
                        );
                        if (driveRes.crashIntensity > 0.6) {
                            applyDamage(Math.floor(driveRes.crashIntensity * 8));
                        }
                    }

                    if (v.wrecked) {
                        spawnExplosion(v.x, v.y || 0, v.z);
                        handleEnterExitVehicle();
                        applyDamage(35);
                        if (window.GTAHud && typeof window.GTAHud.showToast === 'function') {
                            window.GTAHud.showToast('Vehicle Wrecked!', '#ff5500');
                        }
                    }
                }

                // Update traffic, boats, helicopters & police vehicles
                if (window.GTAVehicles && typeof window.GTAVehicles.update === 'function') {
                    const vUpdate = window.GTAVehicles.update(dt, playerState, playerState.wanted) || {};
                    if (vUpdate.rammedPeds && vUpdate.rammedPeds.length > 0) {
                        addHeat(1, 'Hit & Run! Wanted +1');
                        spawnSparks(playerState.x, playerState.y + 0.7, playerState.z, 5);
                    }
                    if (vUpdate.crashIntensity > 0.45 && !playerState.inVehicle) {
                        applyDamage(Math.floor(vUpdate.crashIntensity * 12));
                    }
                }

                // Update characters, on-foot movement, pedestrians, cops, pickups, bombs
                const aimDir = getCameraAimDir();
                const charInput = {
                    forward: (keys['KeyW'] || keys['ArrowUp']) ? 1 : 0,
                    backward: (keys['KeyS'] || keys['ArrowDown']) ? 1 : 0,
                    left: (keys['KeyA'] || keys['ArrowLeft']) ? 1 : 0,
                    right: (keys['KeyD'] || keys['ArrowRight']) ? 1 : 0,
                    sprint: !!(keys['ShiftLeft'] || keys['ShiftRight']),
                    jump: !!keys['Space'],
                    aimDir
                };

                const vehiclesList = (window.GTAVehicles && typeof window.GTAVehicles.getVehicles === 'function')
                    ? window.GTAVehicles.getVehicles()
                    : [];

                if (window.GTACharacters && typeof window.GTACharacters.update === 'function') {
                    const cRes = window.GTACharacters.update(dt, playerState, charInput, camYaw, playerState.wanted, vehiclesList) || {};
                    if (cRes.cashGained > 0) {
                        playerState.cash += cRes.cashGained;
                        if (window.GTAHud && typeof window.GTAHud.showToast === 'function') {
                            window.GTAHud.showToast('+$' + cRes.cashGained, '#39ff14');
                        }
                    }
                    if (cRes.heatAdded > 0) {
                        addHeat(cRes.heatAdded, 'Police Alert! Wanted Level Up');
                    }
                    if (cRes.damageTaken > 0) {
                        applyDamage(cRes.damageTaken);
                    }
                }

                // Update Center Crosshair / Aim Lock Reticle
                if (window.GTAHud && typeof window.GTAHud.setReticle === 'function') {
                    const onFoot = !playerState.inVehicle;
                    let locked = false;
                    if (onFoot && window.GTACharacters && typeof window.GTACharacters.getAimLock === 'function') {
                        const aimLock = window.GTACharacters.getAimLock(playerState, camYaw, aimDir);
                        locked = Boolean(aimLock && aimLock.hasTarget);
                    }
                    window.GTAHud.setReticle({
                        visible: onFoot,
                        locked,
                        hit: reticleHitPulse
                    });
                }
                reticleHitPulse = false;

                const pedsList = (window.GTACharacters && typeof window.GTACharacters.getPeds === 'function')
                    ? window.GTACharacters.getPeds()
                    : [];

                updateWantedCooldown(dt, vehiclesList, pedsList);

                // Update Missions
                let missionInfo = { missionTitle: 'Free Roam', missionDesc: 'Explore the city!', target: null, cashReward: 0, completedText: '' };
                if (window.GTAMissions && typeof window.GTAMissions.update === 'function') {
                    missionInfo = window.GTAMissions.update(dt, playerState, playerState.inVehicle) || missionInfo;
                    if (missionInfo.cashReward > 0) {
                        playerState.cash += missionInfo.cashReward;
                        if (window.GTAAudio && typeof window.GTAAudio.playMissionComplete === 'function') {
                            window.GTAAudio.playMissionComplete();
                        }
                        if (window.GTAHud && typeof window.GTAHud.showToast === 'function') {
                            window.GTAHud.showToast(missionInfo.completedText || ('Mission Passed! +$' + missionInfo.cashReward), '#ffd700');
                        }
                    }
                }

                // Contextual Prompt
                if (window.GTAHud && typeof window.GTAHud.setPrompt === 'function') {
                    if (playerState.inVehicle) {
                        const v = playerState.inVehicle;
                        if (v.isHelicopter) {
                            window.GTAHud.setPrompt('[E] Exit HELICOPTER  |  [SPACE] Up  |  [SHIFT] Down');
                        } else if (v.isBoat) {
                            window.GTAHud.setPrompt('[E] Exit BOAT  |  [W A S D] Sail');
                        } else {
                            window.GTAHud.setPrompt('[E] Exit ' + v.type.toUpperCase() + '  |  [SPACE] Drift  |  [H] Horn');
                        }
                    } else if (window.GTAVehicles) {
                        const nearV = window.GTAVehicles.getNearestVehicle(playerState.x, playerState.z, 7.2);
                        if (nearV) {
                            if (nearV.isHelicopter) {
                                window.GTAHud.setPrompt('[E] Fly HELICOPTER');
                            } else if (nearV.isBoat) {
                                window.GTAHud.setPrompt('[E] Board BOAT');
                            } else {
                                window.GTAHud.setPrompt('[E] Enter ' + nearV.type.toUpperCase());
                            }
                        } else {
                            window.GTAHud.setPrompt('');
                        }
                    }
                }

                // Audio updates (car / boat / helicopter)
                if (window.GTAAudio) {
                    if (typeof window.GTAAudio.updateEngine === 'function') {
                        const v = playerState.inVehicle;
                        const vType = v ? (v.isHelicopter ? 'helicopter' : (v.isBoat ? 'boat' : 'car')) : 'car';
                        const engineSpd = v && v.isHelicopter && (v.y || 0) > 0.5 ? Math.max(speedMph, 25) : speedMph;
                        window.GTAAudio.updateEngine(engineSpd, !!v, vType);
                    }
                    if (typeof window.GTAAudio.updateSiren === 'function') {
                        window.GTAAudio.updateSiren(playerState.wanted);
                    }
                }

                // HUD & Minimap updates
                if (window.GTAHud) {
                    const district = (window.GTAWorld && typeof window.GTAWorld.getDistrict === 'function')
                        ? window.GTAWorld.getDistrict(playerState.x, playerState.z)
                        : 'Downtown Neon';
                    if (typeof window.GTAHud.updateStats === 'function') {
                        window.GTAHud.updateStats({
                            cash: playerState.cash,
                            health: Math.ceil(playerState.health),
                            armor: Math.ceil(playerState.armor),
                            wanted: playerState.wanted,
                            weapon: playerState.inVehicle ? playerState.inVehicle.type.toUpperCase() : playerState.weapon.toUpperCase(),
                            district,
                            timeStr: formatClock(timeOfDay01),
                            inVehicle: !!playerState.inVehicle,
                            speedMph: Math.round(speedMph)
                        });
                    }
                    if (typeof window.GTAHud.setMission === 'function') {
                        window.GTAHud.setMission(missionInfo.missionTitle, missionInfo.missionDesc);
                    }
                    if (typeof window.GTAHud.drawMinimap === 'function') {
                        window.GTAHud.drawMinimap(worldMinimapData, playerState, vehiclesList, pedsList, missionInfo.target);
                    }
                }
            } else {
                // Background scenic traffic when in menu
                if (window.GTAVehicles && typeof window.GTAVehicles.update === 'function') {
                    window.GTAVehicles.update(dt, playerState, 0);
                }
                if (window.GTAHud && typeof window.GTAHud.setReticle === 'function') {
                    window.GTAHud.setReticle({ visible: false, locked: false, hit: false });
                }
                if (window.GTAAudio) {
                    if (typeof window.GTAAudio.updateEngine === 'function') window.GTAAudio.updateEngine(0, false, 'car');
                    if (typeof window.GTAAudio.updateSiren === 'function') window.GTAAudio.updateSiren(0);
                }
            }

            updateParticles(dt);
            updateCamera(dt, nowSec);
            renderer.render(scene, camera);
        }

        requestAnimationFrame(tick);
    });
})();
