(function () {
    'use strict';

    /**
     * window.GTACharacters (v2 Realistic Visuals)
     *
     * Owns:
     *  - Anatomical articulated 3D humanoids (head w/ eyes/brow/hair/shades, tapered torso/jacket/belt,
     *    upper arm + elbow + forearm + hand, thigh + knee + shin + sneaker/boot, procedural fabric textures)
     *  - Smooth biomechanical walk/sprint/idle/combat/knockdown animations
     *  - On-foot controller (WASD, Sprint, Jump) + 4 Weapon Modes: 'fist', 'stick', 'blaster', 'bomb'
     *  - 3D camera-ray aiming + aim-assist + getAimLock() for HUD reticle
     *  - ~30 wandering/fleeing pedestrians with knockback, cash drops, and respawns
     *  - Foot police officers spawning at wantedLevel >= 1 (chasing & firing pulse bolts)
     *  - Glowing pulse projectiles, throwable bouncing bombs + explosions, & pickups
     *
     * API:
     *  - init(scene)
     *  - update(dt, playerState, input, camYaw, wantedLevel, vehicles)
     *  - triggerAttack(playerState, camYaw, aimDir)
     *  - getAimLock(playerState, camYaw, aimDir) -> { hasTarget, dist, isEnemy }
     *  - getPeds() -> Array<{ x, z, alive, isCop }>
     *  - getProjectiles() -> active bolts & bombs
     *  - setPlayerVisible(visible, x, y, z, yaw)
     */

    const DEFAULT_WORLD_LIMIT = 750;
    const PED_COUNT = 48;
    const MAX_COPS = 8;
    const PLAYER_RADIUS = 0.52;
    const GRAVITY = -25;
    const BOMB_GRAVITY = -22;
    const JUMP_SPEED = 9.0;
    const WALK_SPEED = 7.4;
    const SPRINT_SPEED = 12.8;
    const WEAPON_ORDER = ['fist', 'stick', 'blaster', 'bomb'];

    let sceneRef = null;
    let shared = null;

    // Player state
    let playerMesh = null;
    let playerVy = 0;
    let playerGrounded = true;
    let playerPunchTimer = 0;
    let playerPunchDuration = 0.24;
    let playerPunchLeft = false;
    let activeMeleeWeapon = 'fist';
    let playerThrowTimer = 0;
    let playerAimTimer = 0;
    let playerAttackCooldown = 0;
    let prevAttackPressed = false;
    let prevJumpPressed = false;
    let prevSwitchPressed = false;
    let playerWasInVehicle = false;

    // Entities
    const peds = [];
    const cops = [];
    const projectiles = [];
    const bombs = [];
    const explosions = [];
    const pickups = [];
    const sparks = [];

    let lastVehiclesRef = [];
    let nextProjId = 1;
    let copSpawnTimer = 0;
    let pendingHeatAdded = 0;

    // ---------- Safe external helpers ----------
    function audioCall(method) {
        if (window.GTAAudio && typeof window.GTAAudio[method] === 'function') {
            try {
                window.GTAAudio[method]();
            } catch (_) {
                // Ignore audio context errors before user gesture
            }
        }
    }

    function worldGroundHeight(x, z) {
        if (window.GTAWorld && typeof window.GTAWorld.getGroundHeight === 'function') {
            return window.GTAWorld.getGroundHeight(x, z);
        }
        return 0;
    }

    function getWorldLimit() {
        if (window.GTAWorld && typeof window.GTAWorld.getMinimapData === 'function') {
            const data = window.GTAWorld.getMinimapData();
            if (data && typeof data.bounds === 'number' && data.bounds > 20) {
                return data.bounds - 6;
            }
        }
        return DEFAULT_WORLD_LIMIT;
    }

    function worldResolveCollision(x, z, radius, options) {
        const limit = getWorldLimit();
        const clampedX = Math.max(-limit, Math.min(limit, x));
        const clampedZ = Math.max(-limit, Math.min(limit, z));
        if (window.GTAWorld && typeof window.GTAWorld.resolveCollision === 'function') {
            return window.GTAWorld.resolveCollision(clampedX, clampedZ, radius, options);
        }
        return { x: clampedX, z: clampedZ, hit: false };
    }

    function worldIsWater(x, z) {
        if (window.GTAWorld && typeof window.GTAWorld.isPointInWater === 'function') {
            return Boolean(window.GTAWorld.isPointInWater(x, z));
        }
        return false;
    }

    function getVehiclesList(vehiclesArg) {
        if (Array.isArray(vehiclesArg)) {
            lastVehiclesRef = vehiclesArg;
            return vehiclesArg;
        }
        if (lastVehiclesRef && lastVehiclesRef.length > 0) {
            return lastVehiclesRef;
        }
        if (window.GTAVehicles && typeof window.GTAVehicles.getVehicles === 'function') {
            return window.GTAVehicles.getVehicles() || [];
        }
        return [];
    }

    function clampAngle(a) {
        while (a > Math.PI) a -= Math.PI * 2;
        while (a < -Math.PI) a += Math.PI * 2;
        return a;
    }

    function lerpAngle(current, target, t) {
        const diff = clampAngle(target - current);
        return clampAngle(current + diff * t);
    }

    function randRange(min, max) {
        return min + Math.random() * (max - min);
    }

    function randInt(min, max) {
        return Math.floor(randRange(min, max + 1));
    }

    function pickRandom(arr) {
        return arr[Math.floor(Math.random() * arr.length)];
    }

    // ---------- Procedural Fabric / Denim Canvas Textures ----------
    function createFabricTexture(kind) {
        if (typeof document === 'undefined' || typeof THREE.CanvasTexture !== 'function') {
            return null;
        }
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;

        ctx.fillStyle = kind === 'denim' ? '#d8dee9' : '#ededed';
        ctx.fillRect(0, 0, 64, 64);

        if (kind === 'denim') {
            // Subtle diagonal twill grain
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
            ctx.lineWidth = 1;
            for (let i = -64; i < 128; i += 4) {
                ctx.beginPath();
                ctx.moveTo(i, 0);
                ctx.lineTo(i + 64, 64);
                ctx.stroke();
            }
            ctx.fillStyle = 'rgba(255,255,255,0.06)';
            for (let y = 0; y < 64; y += 3) {
                ctx.fillRect(0, y, 64, 1);
            }
        } else {
            // Woven cotton/jacket micro-texture + soft vertical shading
            for (let y = 0; y < 64; y += 2) {
                for (let x = 0; x < 64; x += 2) {
                    const v = ((x + y) % 4 === 0) ? 245 : 225;
                    ctx.fillStyle = `rgb(${v},${v},${v})`;
                    ctx.fillRect(x, y, 2, 2);
                }
            }
            const grad = ctx.createLinearGradient(0, 0, 64, 0);
            grad.addColorStop(0, 'rgba(0,0,0,0.08)');
            grad.addColorStop(0.5, 'rgba(255,255,255,0.06)');
            grad.addColorStop(1, 'rgba(0,0,0,0.08)');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, 64, 64);
        }

        const tex = new THREE.CanvasTexture(canvas);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(2, 2);
        return tex;
    }

    // ---------- Shared Geometries & Materials ----------
    function ensureSharedAssets() {
        if (shared) return shared;

        const clothTex = createFabricTexture('cloth');
        const denimTex = createFabricTexture('denim');

        shared = {
            clothTex,
            denimTex,

            // Anatomical torso & pelvis
            pelvisGeo: new THREE.CylinderGeometry(0.185, 0.175, 0.17, 12),
            beltGeo: new THREE.CylinderGeometry(0.192, 0.192, 0.055, 12),
            buckleGeo: new THREE.BoxGeometry(0.065, 0.045, 0.03),
            chestGeo: new THREE.CylinderGeometry(0.225, 0.18, 0.44, 12),
            shoulderCapGeo: new THREE.SphereGeometry(0.082, 10, 8),
            collarRingGeo: new THREE.TorusGeometry(0.095, 0.026, 8, 14),
            lapelGeo: new THREE.BoxGeometry(0.055, 0.34, 0.03),
            shirtPanelGeo: new THREE.BoxGeometry(0.10, 0.38, 0.025),
            neckGeo: new THREE.CylinderGeometry(0.064, 0.074, 0.14, 10),

            // Detailed Head
            headGeo: new THREE.SphereGeometry(0.145, 16, 12),
            hairCapGeo: new THREE.SphereGeometry(0.153, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
            hairBackGeo: new THREE.SphereGeometry(0.135, 10, 8),
            noseGeo: new THREE.BoxGeometry(0.030, 0.052, 0.042),
            browGeo: new THREE.BoxGeometry(0.145, 0.022, 0.038),
            eyeScleraGeo: new THREE.SphereGeometry(0.022, 8, 8),
            eyeIrisGeo: new THREE.SphereGeometry(0.012, 8, 8),
            shadesLensGeo: new THREE.BoxGeometry(0.066, 0.036, 0.025),
            shadesBridgeGeo: new THREE.BoxGeometry(0.035, 0.012, 0.022),
            capDomeGeo: new THREE.CylinderGeometry(0.142, 0.156, 0.10, 14),
            capBrimGeo: new THREE.CylinderGeometry(0.16, 0.17, 0.024, 14, 1, false, -Math.PI * 0.45, Math.PI * 0.9),
            badgeGeo: new THREE.BoxGeometry(0.065, 0.075, 0.025),

            // Articulated Arms (upper arm -> elbow -> forearm -> hand)
            upperArmGeo: new THREE.CylinderGeometry(0.066, 0.054, 0.27, 10),
            jointSphereGeo: new THREE.SphereGeometry(0.053, 8, 8),
            forearmGeo: new THREE.CylinderGeometry(0.052, 0.040, 0.25, 10),
            handGeo: new THREE.SphereGeometry(0.048, 8, 8),

            // Articulated Legs (thigh -> knee -> shin -> sneaker/boot)
            thighGeo: new THREE.CylinderGeometry(0.088, 0.072, 0.40, 10),
            kneeSphereGeo: new THREE.SphereGeometry(0.070, 8, 8),
            shinGeo: new THREE.CylinderGeometry(0.068, 0.050, 0.38, 10),
            shoeUpperGeo: new THREE.BoxGeometry(0.125, 0.082, 0.23),
            shoeSoleGeo: new THREE.BoxGeometry(0.132, 0.028, 0.245),
            shoeToeGeo: new THREE.SphereGeometry(0.062, 8, 8),

            // Blaster
            blasterBodyGeo: new THREE.BoxGeometry(0.075, 0.28, 0.13),
            blasterCoreGeo: new THREE.BoxGeometry(0.085, 0.15, 0.055),
            blasterGripGeo: new THREE.BoxGeometry(0.065, 0.10, 0.11),

            // Stick / Bat
            stickShaftGeo: new THREE.CylinderGeometry(0.042, 0.024, 0.86, 10),
            stickGripGeo: new THREE.CylinderGeometry(0.030, 0.028, 0.22, 10),
            stickTipGeo: new THREE.CylinderGeometry(0.045, 0.043, 0.10, 10),

            // Bomb & Explosion
            bombSphereGeo: new THREE.SphereGeometry(0.17, 12, 10),
            bombRingGeo: new THREE.TorusGeometry(0.175, 0.028, 8, 18),
            bombBeaconGeo: new THREE.SphereGeometry(0.06, 8, 8),
            fireballGeo: new THREE.SphereGeometry(1.0, 16, 12),
            shockwaveGeo: new THREE.TorusGeometry(1.0, 0.12, 8, 28),

            // Projectiles & Sparks
            boltCoreGeo: new THREE.CylinderGeometry(0.055, 0.055, 0.88, 8),
            boltGlowGeo: new THREE.SphereGeometry(0.18, 8, 8),
            sparkGeo: new THREE.BoxGeometry(0.13, 0.13, 0.13),

            // Pickups
            cashGeo: new THREE.BoxGeometry(0.56, 0.32, 0.30),
            cashBandGeo: new THREE.BoxGeometry(0.14, 0.34, 0.32),
            healthBoxGeo: new THREE.BoxGeometry(0.54, 0.42, 0.42),
            crossHGeo: new THREE.BoxGeometry(0.30, 0.10, 0.45),
            crossVGeo: new THREE.BoxGeometry(0.10, 0.30, 0.45),
            armorBodyGeo: new THREE.BoxGeometry(0.50, 0.54, 0.24),
            armorShoulderGeo: new THREE.BoxGeometry(0.58, 0.16, 0.26),
            ringGeo: new THREE.RingGeometry(0.42, 0.58, 20),

            // Materials
            shoeMat: new THREE.MeshStandardMaterial({ color: 0x1e2430, roughness: 0.72 }),
            soleMat: new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.6 }),
            bootMat: new THREE.MeshStandardMaterial({ color: 0x11151d, roughness: 0.55, metalness: 0.15 }),
            beltMat: new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.6 }),
            buckleMat: new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.8, roughness: 0.25 }),
            darkPantsMat: new THREE.MeshStandardMaterial({ color: 0x26354d, map: denimTex, roughness: 0.82 }),
            copPantsMat: new THREE.MeshStandardMaterial({ color: 0x121d33, map: denimTex, roughness: 0.72 }),
            copCapMat: new THREE.MeshStandardMaterial({ color: 0x10192b, roughness: 0.55 }),
            goldMat: new THREE.MeshStandardMaterial({ color: 0xffcc33, metalness: 0.75, roughness: 0.25 }),
            visorMat: new THREE.MeshStandardMaterial({ color: 0x0b0f19, metalness: 0.75, roughness: 0.15 }),
            scleraMat: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }),
            irisMat: new THREE.MeshStandardMaterial({ color: 0x1e1b18, roughness: 0.3 }),
            gunMetalMat: new THREE.MeshStandardMaterial({ color: 0x2a313d, metalness: 0.7, roughness: 0.3 }),
            woodBatMat: new THREE.MeshStandardMaterial({ color: 0xb47b44, roughness: 0.55 }),
            batGripMat: new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.9 }),
            batTipMat: new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0x78350f, emissiveIntensity: 0.45 }),

            bombShellMat: new THREE.MeshStandardMaterial({ color: 0x1f2937, metalness: 0.75, roughness: 0.3 }),
            bombGlowMat: new THREE.MeshBasicMaterial({ color: 0xff4500 }),

            playerBlasterGlow: new THREE.MeshBasicMaterial({ color: 0x00f0ff }),
            copBlasterGlow: new THREE.MeshBasicMaterial({ color: 0xff3355 }),

            playerBoltMat: new THREE.MeshBasicMaterial({ color: 0x66ffff }),
            playerBoltHaloMat: new THREE.MeshBasicMaterial({ color: 0x00d9ff, transparent: true, opacity: 0.48 }),
            copBoltMat: new THREE.MeshBasicMaterial({ color: 0xff5577 }),
            copBoltHaloMat: new THREE.MeshBasicMaterial({ color: 0xff1144, transparent: true, opacity: 0.48 }),

            cashMat: new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x0f5132, emissiveIntensity: 0.7, roughness: 0.4 }),
            cashBandMat: new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0x854d0e, emissiveIntensity: 0.4 }),
            healthMat: new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0x334155, emissiveIntensity: 0.25, roughness: 0.35 }),
            healthCrossMat: new THREE.MeshBasicMaterial({ color: 0x22ff66 }),
            armorMat: new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0369a1, emissiveIntensity: 0.65, roughness: 0.3, metalness: 0.35 }),
            cashRingMat: new THREE.MeshBasicMaterial({ color: 0x4ade80, side: THREE.DoubleSide, transparent: true, opacity: 0.75 }),
            healthRingMat: new THREE.MeshBasicMaterial({ color: 0x22ff88, side: THREE.DoubleSide, transparent: true, opacity: 0.75 }),
            armorRingMat: new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.75 })
        };

        return shared;
    }

    // ---------- Anatomical Humanoid Builder ----------
    function buildHumanoid(opts) {
        const s = ensureSharedAssets();
        const group = new THREE.Group();

        const skinMat = new THREE.MeshStandardMaterial({ color: opts.skinColor, roughness: 0.66 });
        const browMat = new THREE.MeshStandardMaterial({ color: opts.hairColor || 0x261c16, roughness: 0.8 });
        const shirtMat = new THREE.MeshStandardMaterial({
            color: opts.shirtColor,
            map: s.clothTex,
            roughness: 0.68,
            emissive: opts.emissive || 0x000000,
            emissiveIntensity: opts.emissive ? 0.22 : 0
        });
        const pantsMat = opts.pantsMat || new THREE.MeshStandardMaterial({
            color: opts.pantsColor,
            map: s.denimTex,
            roughness: 0.82
        });
        const hairMat = new THREE.MeshStandardMaterial({ color: opts.hairColor || 0x221b18, roughness: 0.82 });
        const sleeveMat = opts.shortSleeves ? skinMat : shirtMat;

        // Torso Pivot at waist (y = 0.92) for realistic breathing/sprint lean/twist
        const torsoPivot = new THREE.Group();
        torsoPivot.position.y = 0.92;
        group.add(torsoPivot);

        // Pelvis & Belt
        const pelvis = new THREE.Mesh(s.pelvisGeo, pantsMat);
        pelvis.scale.set(1.0, 1.0, 0.70);
        pelvis.position.y = -0.02;
        pelvis.castShadow = true;
        torsoPivot.add(pelvis);

        const belt = new THREE.Mesh(s.beltGeo, s.beltMat);
        belt.scale.set(1.0, 1.0, 0.72);
        belt.position.y = 0.04;
        torsoPivot.add(belt);

        const buckle = new THREE.Mesh(s.buckleGeo, s.buckleMat);
        buckle.position.set(0, 0.04, 0.135);
        torsoPivot.add(buckle);

        // Tapered anatomical chest
        const chest = new THREE.Mesh(s.chestGeo, shirtMat);
        chest.scale.set(1.0, 1.0, 0.65);
        chest.position.y = 0.26;
        chest.castShadow = true;
        chest.receiveShadow = true;
        torsoPivot.add(chest);

        // Collar & Jacket/Tee styling
        const collarColor = opts.collarColor || (opts.isCop ? 0x38bdf8 : 0xe2e8f0);
        const collarMat = new THREE.MeshStandardMaterial({ color: collarColor, map: s.clothTex, roughness: 0.6 });
        const collar = new THREE.Mesh(s.collarRingGeo, collarMat);
        collar.rotation.x = Math.PI / 2;
        collar.scale.set(1.0, 0.85, 1.0);
        collar.position.set(0, 0.48, 0.01);
        torsoPivot.add(collar);

        if (opts.isPlayer || opts.hasJacket) {
            const innerTee = new THREE.Mesh(s.shirtPanelGeo, collarMat);
            innerTee.position.set(0, 0.26, 0.135);
            torsoPivot.add(innerTee);

            const lapelL = new THREE.Mesh(s.lapelGeo, shirtMat);
            lapelL.position.set(-0.075, 0.28, 0.132);
            lapelL.rotation.z = -0.10;
            torsoPivot.add(lapelL);

            const lapelR = new THREE.Mesh(s.lapelGeo, shirtMat);
            lapelR.position.set(0.075, 0.28, 0.132);
            lapelR.rotation.z = 0.10;
            torsoPivot.add(lapelR);
        }

        if (opts.isCop) {
            const badge = new THREE.Mesh(s.badgeGeo, s.goldMat);
            badge.position.set(0.095, 0.34, 0.136);
            torsoPivot.add(badge);
        }

        // Neck
        const neck = new THREE.Mesh(s.neckGeo, skinMat);
        neck.position.y = 0.52;
        torsoPivot.add(neck);

        // Detailed Head (attached to torsoPivot at y = 0.67 -> world y = 1.59)
        const headPivot = new THREE.Group();
        headPivot.position.set(0, 0.67, 0);
        torsoPivot.add(headPivot);

        const head = new THREE.Mesh(s.headGeo, skinMat);
        head.scale.set(0.94, 1.08, 1.02);
        head.castShadow = true;
        headPivot.add(head);

        const nose = new THREE.Mesh(s.noseGeo, skinMat);
        nose.position.set(0, -0.01, 0.142);
        headPivot.add(nose);

        const brow = new THREE.Mesh(s.browGeo, browMat);
        brow.position.set(0, 0.048, 0.132);
        headPivot.add(brow);

        // Eyes (sclera + dark iris)
        const eyeLX = -0.050;
        const eyeRX = 0.050;
        const eyeL = new THREE.Mesh(s.eyeScleraGeo, s.scleraMat);
        eyeL.position.set(eyeLX, 0.018, 0.126);
        headPivot.add(eyeL);
        const irisL = new THREE.Mesh(s.eyeIrisGeo, s.irisMat);
        irisL.position.set(eyeLX, 0.018, 0.141);
        headPivot.add(irisL);

        const eyeR = new THREE.Mesh(s.eyeScleraGeo, s.scleraMat);
        eyeR.position.set(eyeRX, 0.018, 0.126);
        headPivot.add(eyeR);
        const irisR = new THREE.Mesh(s.eyeIrisGeo, s.irisMat);
        irisR.position.set(eyeRX, 0.018, 0.141);
        headPivot.add(irisR);

        if (opts.hasVisor) {
            const lensL = new THREE.Mesh(s.shadesLensGeo, s.visorMat);
            lensL.position.set(-0.052, 0.022, 0.146);
            headPivot.add(lensL);
            const lensR = new THREE.Mesh(s.shadesLensGeo, s.visorMat);
            lensR.position.set(0.052, 0.022, 0.146);
            headPivot.add(lensR);
            const bridge = new THREE.Mesh(s.shadesBridgeGeo, s.visorMat);
            bridge.position.set(0, 0.028, 0.148);
            headPivot.add(bridge);
        }

        if (opts.isCop) {
            const capDome = new THREE.Mesh(s.capDomeGeo, s.copCapMat);
            capDome.position.set(0, 0.115, 0);
            headPivot.add(capDome);

            const capBrim = new THREE.Mesh(s.capBrimGeo, s.shoeMat);
            capBrim.position.set(0, 0.075, 0.045);
            headPivot.add(capBrim);

            const capBadge = new THREE.Mesh(s.badgeGeo, s.goldMat);
            capBadge.scale.set(0.65, 0.65, 0.65);
            capBadge.position.set(0, 0.125, 0.148);
            headPivot.add(capBadge);
        } else {
            const hairCap = new THREE.Mesh(s.hairCapGeo, hairMat);
            hairCap.scale.set(0.96, 1.05, 1.04);
            hairCap.position.set(0, 0.02, -0.008);
            headPivot.add(hairCap);

            const hairBack = new THREE.Mesh(s.hairBackGeo, hairMat);
            hairBack.scale.set(0.92, 0.85, 0.72);
            hairBack.position.set(0, 0.01, -0.052);
            headPivot.add(hairBack);
        }

        // Articulated Left & Right Arms (attached to torsoPivot at shoulder y = 0.45 -> world y = 1.37)
        function buildArm(sideSign) {
            const shoulderPivot = new THREE.Group();
            shoulderPivot.position.set(sideSign * 0.255, 0.45, 0);
            torsoPivot.add(shoulderPivot);

            const shoulderCap = new THREE.Mesh(s.shoulderCapGeo, shirtMat);
            shoulderCap.castShadow = true;
            shoulderPivot.add(shoulderCap);

            const upperArm = new THREE.Mesh(s.upperArmGeo, shirtMat);
            upperArm.position.y = -0.14;
            upperArm.castShadow = true;
            shoulderPivot.add(upperArm);

            const elbowPivot = new THREE.Group();
            elbowPivot.position.y = -0.28;
            shoulderPivot.add(elbowPivot);

            const elbowBall = new THREE.Mesh(s.jointSphereGeo, sleeveMat);
            elbowPivot.add(elbowBall);

            const forearm = new THREE.Mesh(s.forearmGeo, sleeveMat);
            forearm.position.y = -0.13;
            forearm.castShadow = true;
            elbowPivot.add(forearm);

            const hand = new THREE.Mesh(s.handGeo, skinMat);
            hand.scale.set(0.85, 1.15, 0.72);
            hand.position.y = -0.275;
            elbowPivot.add(hand);

            return { shoulderPivot, elbowPivot, hand };
        }

        const leftArm = buildArm(-1);
        const rightArm = buildArm(1);

        // Attach weapons cleanly to rightArm.elbowPivot (hand at y = -0.28)
        let blasterGroup = null;
        if (opts.hasBlaster) {
            blasterGroup = new THREE.Group();
            blasterGroup.position.set(0, -0.28, 0.035);

            const body = new THREE.Mesh(s.blasterBodyGeo, s.gunMetalMat);
            body.position.set(0, -0.13, 0.04);
            blasterGroup.add(body);

            const core = new THREE.Mesh(
                s.blasterCoreGeo,
                opts.isCop ? s.copBlasterGlow : s.playerBlasterGlow
            );
            core.position.set(0, -0.15, 0.09);
            blasterGroup.add(core);

            const grip = new THREE.Mesh(s.blasterGripGeo, s.shoeMat);
            grip.position.set(0, -0.02, -0.02);
            blasterGroup.add(grip);

            rightArm.elbowPivot.add(blasterGroup);
        }

        let stickGroup = null;
        let heldBombGroup = null;
        if (opts.isPlayer) {
            stickGroup = new THREE.Group();
            stickGroup.position.set(0, -0.28, 0.03);

            const shaft = new THREE.Mesh(s.stickShaftGeo, s.woodBatMat);
            shaft.position.set(0, -0.37, 0.035);
            shaft.castShadow = true;
            stickGroup.add(shaft);

            const batGrip = new THREE.Mesh(s.stickGripGeo, s.batGripMat);
            batGrip.position.set(0, -0.06, 0.035);
            stickGroup.add(batGrip);

            const batTip = new THREE.Mesh(s.stickTipGeo, s.batTipMat);
            batTip.position.set(0, -0.76, 0.035);
            stickGroup.add(batTip);

            stickGroup.visible = false;
            rightArm.elbowPivot.add(stickGroup);

            heldBombGroup = new THREE.Group();
            heldBombGroup.position.set(0, -0.31, 0.09);
            const bombSphere = new THREE.Mesh(s.bombSphereGeo, s.bombShellMat);
            bombSphere.scale.set(0.82, 0.82, 0.82);
            heldBombGroup.add(bombSphere);
            const bombRing = new THREE.Mesh(s.bombRingGeo, s.bombGlowMat);
            bombRing.scale.set(0.82, 0.82, 0.82);
            heldBombGroup.add(bombRing);
            heldBombGroup.visible = false;
            rightArm.elbowPivot.add(heldBombGroup);
        }

        // Articulated Left & Right Legs (hip at y = 0.88 -> feet sole at y = 0.00)
        const shoeUpperMat = opts.isCop ? s.bootMat : (opts.shoeMat || s.shoeMat);
        const shoeSoleMat = opts.isCop ? s.bootMat : s.soleMat;

        function buildLeg(sideSign) {
            const hipPivot = new THREE.Group();
            hipPivot.position.set(sideSign * 0.115, 0.88, 0);
            group.add(hipPivot);

            const thigh = new THREE.Mesh(s.thighGeo, pantsMat);
            thigh.position.y = -0.20;
            thigh.castShadow = true;
            hipPivot.add(thigh);

            const kneePivot = new THREE.Group();
            kneePivot.position.y = -0.41;
            hipPivot.add(kneePivot);

            const kneeBall = new THREE.Mesh(s.kneeSphereGeo, pantsMat);
            kneePivot.add(kneeBall);

            const shin = new THREE.Mesh(s.shinGeo, pantsMat);
            shin.position.y = -0.19;
            shin.castShadow = true;
            kneePivot.add(shin);

            const shoeUpper = new THREE.Mesh(s.shoeUpperGeo, shoeUpperMat);
            shoeUpper.position.set(0, -0.415, 0.032);
            shoeUpper.castShadow = true;
            kneePivot.add(shoeUpper);

            const shoeToe = new THREE.Mesh(s.shoeToeGeo, shoeUpperMat);
            shoeToe.scale.set(0.95, 0.65, 1.0);
            shoeToe.position.set(0, -0.422, 0.125);
            kneePivot.add(shoeToe);

            const shoeSole = new THREE.Mesh(s.shoeSoleGeo, shoeSoleMat);
            shoeSole.position.set(0, -0.456, 0.035);
            kneePivot.add(shoeSole);

            return { hipPivot, kneePivot };
        }

        const leftLeg = buildLeg(-1);
        const rightLeg = buildLeg(1);

        return {
            group,
            torsoPivot,
            headPivot,
            leftArmPivot: leftArm.shoulderPivot,
            leftElbowPivot: leftArm.elbowPivot,
            rightArmPivot: rightArm.shoulderPivot,
            rightElbowPivot: rightArm.elbowPivot,
            leftLegPivot: leftLeg.hipPivot,
            leftKneePivot: leftLeg.kneePivot,
            rightLegPivot: rightLeg.hipPivot,
            rightKneePivot: rightLeg.kneePivot,
            blasterGroup,
            stickGroup,
            heldBombGroup,
            walkPhase: Math.random() * Math.PI * 2,
            idlePhase: Math.random() * Math.PI * 2
        };
    }

    function animateHumanoid(hm, speed, dt, opts) {
        const isGrounded = opts.grounded !== false;
        const aimActive = !!opts.aimActive;
        const punchTimer = opts.punchTimer || 0;
        const punchDur = opts.punchDuration || 0.24;
        const punchLeft = !!opts.punchLeft;
        const meleeMode = opts.meleeMode || 'fist';
        const throwTimer = opts.throwTimer || 0;
        const alive = opts.alive !== false;

        if (!alive) {
            hm.group.rotation.x = lerpAngle(hm.group.rotation.x, -Math.PI / 2, Math.min(1, dt * 10));
            hm.torsoPivot.rotation.set(0, 0, 0);
            hm.leftArmPivot.rotation.set(-0.35, 0, -0.35);
            hm.rightArmPivot.rotation.set(0.25, 0, 0.35);
            hm.leftElbowPivot.rotation.x = -0.45;
            hm.rightElbowPivot.rotation.x = -0.55;
            hm.leftLegPivot.rotation.x = 0.12;
            hm.rightLegPivot.rotation.x = -0.15;
            hm.leftKneePivot.rotation.x = 0.38;
            hm.rightKneePivot.rotation.x = 0.28;
            return;
        }

        hm.group.rotation.x = lerpAngle(hm.group.rotation.x, 0, Math.min(1, dt * 14));
        hm.leftArmPivot.rotation.z = 0;
        hm.rightArmPivot.rotation.z = 0;

        if (speed > 0.25 && isGrounded) {
            hm.walkPhase += dt * (4.3 + speed * 0.88);
            const ampNorm = Math.min(1.0, speed / 8.5);
            const amp = Math.min(0.88, speed / 7.8);
            const swing = Math.sin(hm.walkPhase) * amp;

            // Hip swing
            hm.leftLegPivot.rotation.x = swing;
            hm.rightLegPivot.rotation.x = -swing;

            // Biomechanical knee bend (only bends backward: positive X)
            hm.leftKneePivot.rotation.x = Math.max(0.06, (0.28 - 0.78 * Math.cos(hm.walkPhase)) * ampNorm);
            hm.rightKneePivot.rotation.x = Math.max(0.06, (0.28 + 0.78 * Math.cos(hm.walkPhase)) * ampNorm);

            // Arm swing & natural forward elbow bend (negative X)
            hm.leftArmPivot.rotation.x = -swing * 0.85;
            hm.rightArmPivot.rotation.x = swing * 0.85;
            hm.leftElbowPivot.rotation.x = -0.28 - Math.max(0, swing) * 0.72 * ampNorm;
            hm.rightElbowPivot.rotation.x = -0.28 - Math.max(0, -swing) * 0.72 * ampNorm;

            // Athletic forward torso lean, counter-twist & vertical stride bob
            hm.torsoPivot.position.y = 0.92 + Math.abs(Math.cos(hm.walkPhase)) * 0.038 * ampNorm;
            hm.torsoPivot.rotation.x = Math.min(0.20, speed * 0.015);
            hm.torsoPivot.rotation.y = -Math.sin(hm.walkPhase) * 0.09 * ampNorm;
        } else if (!isGrounded) {
            hm.leftLegPivot.rotation.x = -0.35;
            hm.rightLegPivot.rotation.x = 0.25;
            hm.leftKneePivot.rotation.x = 0.65;
            hm.rightKneePivot.rotation.x = 0.45;
            hm.leftArmPivot.rotation.x = -0.45;
            hm.rightArmPivot.rotation.x = -0.35;
            hm.leftElbowPivot.rotation.x = -0.55;
            hm.rightElbowPivot.rotation.x = -0.55;
            hm.torsoPivot.position.y = 0.92;
            hm.torsoPivot.rotation.x = 0.08;
        } else {
            // Subtle lifelike idle breathing sway
            hm.idlePhase += dt * 2.1;
            const relax = Math.min(1, dt * 11);
            hm.leftLegPivot.rotation.x *= (1 - relax);
            hm.rightLegPivot.rotation.x *= (1 - relax);
            hm.leftKneePivot.rotation.x += (0.06 - hm.leftKneePivot.rotation.x) * relax;
            hm.rightKneePivot.rotation.x += (0.06 - hm.rightKneePivot.rotation.x) * relax;
            hm.leftArmPivot.rotation.x += (Math.sin(hm.idlePhase) * 0.03 - hm.leftArmPivot.rotation.x) * relax;
            hm.rightArmPivot.rotation.x += (-Math.sin(hm.idlePhase) * 0.03 - hm.rightArmPivot.rotation.x) * relax;
            hm.leftElbowPivot.rotation.x += (-0.18 - hm.leftElbowPivot.rotation.x) * relax;
            hm.rightElbowPivot.rotation.x += (-0.18 - hm.rightElbowPivot.rotation.x) * relax;
            hm.torsoPivot.position.y = 0.92 + Math.sin(hm.idlePhase * 1.4) * 0.008;
            hm.torsoPivot.rotation.x += (Math.sin(hm.idlePhase) * 0.02 - hm.torsoPivot.rotation.x) * relax;
            hm.torsoPivot.rotation.y *= (1 - relax);
        }

        if (aimActive) {
            hm.rightArmPivot.rotation.x = -Math.PI / 2 + 0.06;
            hm.rightElbowPivot.rotation.x = -0.06;
        }

        if (throwTimer > 0) {
            const t = 1 - Math.min(1, throwTimer / 0.32);
            hm.rightArmPivot.rotation.x = -2.35 + t * 1.9;
            hm.rightElbowPivot.rotation.x = -0.85 + t * 0.72;
            hm.torsoPivot.rotation.y = (0.5 - t) * 0.45;
        } else if (punchTimer > 0) {
            const progress = 1 - Math.min(1, punchTimer / punchDur);
            if (meleeMode === 'stick') {
                hm.rightArmPivot.rotation.x = -2.0 + progress * 1.65;
                hm.rightArmPivot.rotation.z = -0.85 + progress * 1.75;
                hm.rightElbowPivot.rotation.x = -0.26;
                hm.torsoPivot.rotation.y = 0.55 - progress * 1.1;
            } else {
                const punchAmt = Math.sin(progress * Math.PI);
                if (punchLeft) {
                    hm.leftArmPivot.rotation.x = -1.62 * punchAmt;
                    hm.leftElbowPivot.rotation.x = -0.08 - (1 - punchAmt) * 0.9;
                    hm.torsoPivot.rotation.y = -0.36 * punchAmt;
                } else {
                    hm.rightArmPivot.rotation.x = -1.62 * punchAmt;
                    hm.rightElbowPivot.rotation.x = -0.08 - (1 - punchAmt) * 0.9;
                    hm.torsoPivot.rotation.y = 0.36 * punchAmt;
                }
            }
        }
    }

    // ---------- Spawn Location Helpers ----------
    function findSafeWalkSpot(nearX, nearZ, minRadius, maxRadius) {
        const limit = getWorldLimit();
        const net = (window.GTAWorld && typeof window.GTAWorld.getRoadNetwork === 'function')
            ? window.GTAWorld.getRoadNetwork()
            : null;
        const outerZones = [
            { xMin: -320, xMax: -255, zMin: -230, zMax: 230 },  // Sunburst Beach
            { xMin: 290, xMax: 610, zMin: 290, zMax: 600 },    // Horizon International Airport
            { xMin: -260, xMax: 260, zMin: -620, zMax: -280 }, // Redwood Canyon & Countryside
            { xMin: 290, xMax: 620, zMin: -240, zMax: 230 }    // Redrock Desert & Quarry
        ];

        for (let attempt = 0; attempt < 48; attempt++) {
            let x, z;
            let preferredYaw = null;
            if (nearX != null && nearZ != null && attempt < 26) {
                const ang = Math.random() * Math.PI * 2;
                const dist = randRange(minRadius || 16, maxRadius || 40);
                x = nearX + Math.cos(ang) * dist;
                z = nearZ + Math.sin(ang) * dist;
            } else if (net && Array.isArray(net.sidewalkBounds) && net.sidewalkBounds.length > 0 && Math.random() < 0.72) {
                const sw = pickRandom(net.sidewalkBounds);
                const hw = Math.max(0.8, (sw.w || 5) * 0.34);
                const hd = Math.max(0.8, (sw.d || 5) * 0.34);
                x = sw.x + randRange(-hw, hw);
                z = sw.z + randRange(-hd, hd);
                preferredYaw = (sw.w || 0) >= (sw.d || 0)
                    ? (Math.random() < 0.5 ? Math.PI / 2 : -Math.PI / 2)
                    : (Math.random() < 0.5 ? 0 : Math.PI);
            } else if (Math.random() < 0.65) {
                const zBox = pickRandom(outerZones);
                x = randRange(zBox.xMin, zBox.xMax);
                z = randRange(zBox.zMin, zBox.zMax);
            } else {
                const span = Math.max(260, limit - 40);
                x = randRange(-span, span);
                z = randRange(-span, span);
            }

            if (Math.abs(x) > limit - 10 || Math.abs(z) > limit - 10) continue;
            if (worldIsWater(x, z)) continue;
            const res = worldResolveCollision(x, z, 0.85);
            if (!res.hit && !worldIsWater(res.x, res.z)) {
                const gh = worldGroundHeight(res.x, res.z);
                if (gh >= -0.05 && gh < 6.5) {
                    return { x: res.x, y: gh, z: res.z, yaw: preferredYaw };
                }
            }
        }
        const fallback = worldResolveCollision(0, 12, 0.85);
        return { x: fallback.x, y: worldGroundHeight(fallback.x, fallback.z), z: fallback.z, yaw: 0 };
    }

    // ---------- Pickups ----------
    function createPickupMesh(type) {
        const s = ensureSharedAssets();
        const group = new THREE.Group();

        let ringMat = s.cashRingMat;
        if (type === 'cash') {
            const bill = new THREE.Mesh(s.cashGeo, s.cashMat);
            bill.position.y = 0.58;
            group.add(bill);
            const band = new THREE.Mesh(s.cashBandGeo, s.cashBandMat);
            band.position.y = 0.58;
            group.add(band);
            ringMat = s.cashRingMat;
        } else if (type === 'health') {
            const box = new THREE.Mesh(s.healthBoxGeo, s.healthMat);
            box.position.y = 0.58;
            group.add(box);
            const ch = new THREE.Mesh(s.crossHGeo, s.healthCrossMat);
            ch.position.y = 0.58;
            group.add(ch);
            const cv = new THREE.Mesh(s.crossVGeo, s.healthCrossMat);
            cv.position.y = 0.58;
            group.add(cv);
            ringMat = s.healthRingMat;
        } else {
            const vest = new THREE.Mesh(s.armorBodyGeo, s.armorMat);
            vest.position.y = 0.60;
            group.add(vest);
            const shoulders = new THREE.Mesh(s.armorShoulderGeo, s.armorMat);
            shoulders.position.y = 0.80;
            group.add(shoulders);
            ringMat = s.armorRingMat;
        }

        const ring = new THREE.Mesh(s.ringGeo, ringMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.06;
        group.add(ring);

        return { group, itemMesh: group.children[0], ring };
    }

    function spawnPickup(type, x, z, value, isStatic) {
        if (!sceneRef) return null;
        const res = worldResolveCollision(x, z, 0.6);
        const gy = worldGroundHeight(res.x, res.z);
        const visual = createPickupMesh(type);
        visual.group.position.set(res.x, gy, res.z);
        sceneRef.add(visual.group);

        const p = {
            type,
            x: res.x,
            y: gy,
            z: res.z,
            value,
            isStatic: !!isStatic,
            active: true,
            respawnTimer: 0,
            ttl: isStatic ? Infinity : 35,
            phase: Math.random() * Math.PI * 2,
            group: visual.group,
            ring: visual.ring
        };
        pickups.push(p);
        return p;
    }

    function seedWorldPickups() {
        const staticSpots = [
            { type: 'cash', x: 24, z: 24, val: 75 },
            { type: 'cash', x: -38, z: -26, val: 60 },
            { type: 'health', x: 18, z: -48, val: 35 },
            { type: 'armor', x: -52, z: 42, val: 35 },
            { type: 'cash', x: -165, z: 145, val: 100 },
            { type: 'cash', x: -130, z: 185, val: 80 },
            { type: 'armor', x: -185, z: 120, val: 40 },
            { type: 'health', x: -110, z: 130, val: 35 },
            { type: 'health', x: 0, z: -155, val: 40 },
            { type: 'cash', x: -35, z: -195, val: 75 },
            { type: 'armor', x: 42, z: -175, val: 40 },
            { type: 'cash', x: 25, z: -125, val: 50 },
            { type: 'cash', x: 165, z: 25, val: 65 },
            { type: 'cash', x: 195, z: -45, val: 90 },
            { type: 'health', x: 145, z: 85, val: 35 },
            { type: 'armor', x: 175, z: -95, val: 35 },
            { type: 'cash', x: -88, z: -88, val: 60 },
            { type: 'health', x: 92, z: 92, val: 35 },
            { type: 'armor', x: 95, z: -88, val: 35 },
            { type: 'cash', x: -95, z: 90, val: 70 },
            // Sunburst Beach
            { type: 'cash', x: -285, z: -120, val: 85 },
            { type: 'health', x: -290, z: 45, val: 35 },
            { type: 'armor', x: -280, z: 165, val: 40 },
            { type: 'cash', x: -295, z: -20, val: 75 },
            // Horizon International Airport
            { type: 'cash', x: 360, z: 340, val: 100 },
            { type: 'armor', x: 425, z: 450, val: 50 },
            { type: 'health', x: 520, z: 470, val: 40 },
            { type: 'cash', x: 380, z: 540, val: 95 },
            // Redwood Canyon & Countryside
            { type: 'cash', x: -120, z: -420, val: 80 },
            { type: 'health', x: 40, z: -475, val: 40 },
            { type: 'armor', x: 160, z: -390, val: 40 },
            { type: 'cash', x: -55, z: -555, val: 90 },
            // Redrock Desert & Quarry
            { type: 'cash', x: 380, z: -80, val: 85 },
            { type: 'health', x: 480, z: 60, val: 40 },
            { type: 'armor', x: 530, z: -155, val: 45 },
            { type: 'cash', x: 415, z: 145, val: 80 }
        ];

        for (let i = 0; i < staticSpots.length; i++) {
            const sp = staticSpots[i];
            const safe = findSafeWalkSpot(sp.x, sp.z, 0, 26);
            spawnPickup(sp.type, safe.x, safe.z, sp.val, true);
        }
    }

    // ---------- Sparks & Explosions ----------
    function spawnImpactSparks(x, y, z, colorHex, count, speedScale) {
        if (!sceneRef) return;
        const s = ensureSharedAssets();
        const mat = new THREE.MeshBasicMaterial({ color: colorHex || 0x66ffff });
        const n = count || 6;
        const spScale = speedScale || 1;
        for (let i = 0; i < n; i++) {
            const m = new THREE.Mesh(s.sparkGeo, mat);
            m.position.set(x, y, z);
            sceneRef.add(m);
            sparks.push({
                mesh: m,
                mat,
                vx: randRange(-5, 5) * spScale,
                vy: randRange(1.5, 6.5) * spScale,
                vz: randRange(-5, 5) * spScale,
                life: 0.30 + Math.random() * 0.12
            });
        }
    }

    function spawnExplosionVisual(x, y, z) {
        if (!sceneRef) return;
        const s = ensureSharedAssets();

        const fireballMat = new THREE.MeshBasicMaterial({
            color: 0xff7722,
            transparent: true,
            opacity: 0.92
        });
        const fireball = new THREE.Mesh(s.fireballGeo, fireballMat);
        fireball.position.set(x, y + 0.4, z);
        fireball.scale.set(0.6, 0.6, 0.6);
        sceneRef.add(fireball);

        const coreMat = new THREE.MeshBasicMaterial({
            color: 0xfff3a1,
            transparent: true,
            opacity: 0.95
        });
        const core = new THREE.Mesh(s.fireballGeo, coreMat);
        core.position.set(x, y + 0.4, z);
        core.scale.set(0.35, 0.35, 0.35);
        sceneRef.add(core);

        const ringMat = new THREE.MeshBasicMaterial({
            color: 0xffaa33,
            transparent: true,
            opacity: 0.85,
            side: THREE.DoubleSide
        });
        const ring = new THREE.Mesh(s.shockwaveGeo, ringMat);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(x, y + 0.18, z);
        ring.scale.set(0.5, 0.5, 0.5);
        sceneRef.add(ring);

        explosions.push({
            fireball,
            fireballMat,
            core,
            coreMat,
            ring,
            ringMat,
            age: 0,
            duration: 0.65
        });

        spawnImpactSparks(x, y + 0.5, z, 0xff6622, 12, 1.8);
    }

    // ---------- Pedestrians & Police ----------
    const PED_SHIRT_COLORS = [
        0xe11d48, 0x2563eb, 0xf59e0b, 0x10b981, 0x8b5cf6,
        0xf97316, 0xec4899, 0x06b6d4, 0x84cc16, 0xe2e8f0, 0x64748b
    ];
    const SKIN_COLORS = [0xf5cfa0, 0xe8b48a, 0xc68652, 0x8d5524, 0xf1c27d];
    const PANTS_COLORS = [0x1e293b, 0x334155, 0x3f2e21, 0x1f2937, 0x475569];
    const HAIR_COLORS = [0x1c1917, 0x451a03, 0x78350f, 0xd6d3d1, 0x92400e];

    function createPedestrian(index) {
        const hm = buildHumanoid({
            skinColor: SKIN_COLORS[index % SKIN_COLORS.length],
            shirtColor: PED_SHIRT_COLORS[index % PED_SHIRT_COLORS.length],
            pantsColor: PANTS_COLORS[(index * 3) % PANTS_COLORS.length],
            hairColor: HAIR_COLORS[(index * 2) % HAIR_COLORS.length],
            hasVisor: index % 4 === 0,
            hasJacket: index % 3 === 0,
            shortSleeves: index % 2 === 1,
            hasBlaster: false,
            isCop: false
        });

        const spot = findSafeWalkSpot(null, null);
        const dirAngles = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
        const yaw = typeof spot.yaw === 'number' ? spot.yaw : pickRandom(dirAngles);

        hm.group.position.set(spot.x, spot.y, spot.z);
        hm.group.rotation.y = yaw;
        sceneRef.add(hm.group);

        return {
            isCop: false,
            alive: true,
            hp: 50,
            maxHp: 50,
            x: spot.x,
            y: spot.y,
            z: spot.z,
            vx: 0,
            vy: 0,
            vz: 0,
            yaw,
            speed: randRange(1.85, 2.55),
            walkSpeed: randRange(1.85, 2.55),
            state: 'walk',
            turnTimer: randRange(3, 9),
            fleeTimer: 0,
            fleeFromX: 0,
            fleeFromZ: 0,
            downTimer: 0,
            respawnTimer: 0,
            hm,
            publicInfo: { x: spot.x, z: spot.z, alive: true, isCop: false }
        };
    }

    function createCop(playerX, playerZ) {
        const s = ensureSharedAssets();
        const hm = buildHumanoid({
            skinColor: pickRandom(SKIN_COLORS),
            shirtColor: 0x172542,
            collarColor: 0x38bdf8,
            pantsMat: s.copPantsMat,
            hasVisor: true,
            hasBlaster: true,
            isCop: true
        });

        const spot = findSafeWalkSpot(playerX, playerZ, 22, 38);
        const yaw = Math.atan2(playerX - spot.x, playerZ - spot.z);

        hm.group.position.set(spot.x, spot.y, spot.z);
        hm.group.rotation.y = yaw;
        sceneRef.add(hm.group);

        return {
            isCop: true,
            alive: true,
            hp: 90,
            maxHp: 90,
            x: spot.x,
            y: spot.y,
            z: spot.z,
            vx: 0,
            vy: 0,
            vz: 0,
            yaw,
            speed: 5.8,
            state: 'chase',
            shootCooldown: randRange(0.7, 1.4),
            aimTimer: 0,
            downTimer: 0,
            respawnTimer: 0,
            hm,
            publicInfo: { x: spot.x, z: spot.z, alive: true, isCop: true }
        };
    }

    function panicPedsNear(cx, cz, radius) {
        const r2 = radius * radius;
        for (let i = 0; i < peds.length; i++) {
            const p = peds[i];
            if (!p.alive) continue;
            const dx = p.x - cx;
            const dz = p.z - cz;
            if (dx * dx + dz * dz <= r2) {
                p.state = 'flee';
                p.fleeTimer = randRange(4.0, 7.0);
                p.fleeFromX = cx;
                p.fleeFromZ = cz;
            }
        }
    }

    function knockDownCharacter(ch, dirX, dirZ, power, dropCash) {
        if (!ch.alive) return;
        ch.alive = false;
        ch.hp = 0;
        const len = Math.hypot(dirX, dirZ) || 1;
        ch.vx = (dirX / len) * (power || 7.5);
        ch.vz = (dirZ / len) * (power || 7.5);
        ch.vy = 3.6;
        ch.downTimer = 2.6;
        ch.respawnTimer = ch.isCop ? 5.0 : randRange(6.5, 10.0);
        if (dropCash) {
            spawnPickup('cash', ch.x, ch.z, ch.isCop ? randInt(50, 100) : randInt(25, 100), false);
        }
        panicPedsNear(ch.x, ch.z, 22);
    }

    function damageCharacter(ch, dmg, dirX, dirZ, power) {
        if (!ch.alive) return false;
        ch.hp -= dmg;
        if (ch.hp <= 0) {
            knockDownCharacter(ch, dirX, dirZ, power, true);
            return true;
        }
        const len = Math.hypot(dirX, dirZ) || 1;
        ch.x += (dirX / len) * 0.45;
        ch.z += (dirZ / len) * 0.45;
        if (!ch.isCop) {
            ch.state = 'flee';
            ch.fleeTimer = 6.0;
            ch.fleeFromX = ch.x - dirX;
            ch.fleeFromZ = ch.z - dirZ;
        }
        return false;
    }

    function hasLineOfSight(x1, z1, x2, z2) {
        const dx = x2 - x1;
        const dz = z2 - z1;
        const dist = Math.hypot(dx, dz);
        if (dist < 1.5) return true;
        const steps = Math.min(18, Math.ceil(dist / 2.2));
        for (let i = 1; i < steps; i++) {
            const t = i / steps;
            const res = worldResolveCollision(x1 + dx * t, z1 + dz * t, 0.25, { allowWater: true });
            if (res.hit) return false;
        }
        return true;
    }

    // ---------- 3D Aiming & Aim-Assist ----------
    function resolveAimDirection(playerState, camYaw, aimDir) {
        if (aimDir && typeof aimDir.x === 'number' && typeof aimDir.z === 'number') {
            const ay = typeof aimDir.y === 'number' ? aimDir.y : 0;
            const len = Math.hypot(aimDir.x, ay, aimDir.z);
            if (len > 0.001) {
                return { x: aimDir.x / len, y: ay / len, z: aimDir.z / len };
            }
        }
        const basis = getCameraBasis(camYaw != null ? camYaw : (playerState ? playerState.yaw : 0));
        return { x: basis.fwdX, y: 0, z: basis.fwdZ };
    }

    function findAimAssistTarget(originX, originY, originZ, dir, maxDist, minCos, vehicles) {
        let best = null;
        let bestScore = minCos;

        const checkCandidate = (tx, ty, tz, kind, isEnemy, ref) => {
            const dx = tx - originX;
            const dy = ty - originY;
            const dz = tz - originZ;
            const dist = Math.hypot(dx, dy, dz);
            if (dist < 0.75 || dist > maxDist) return;
            const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / dist;
            if (dot < bestScore) return;
            if (!hasLineOfSight(originX, originZ, tx, tz)) return;
            bestScore = dot;
            best = {
                kind,
                isEnemy,
                dist,
                ref,
                aimVec: { x: dx / dist, y: dy / dist, z: dz / dist }
            };
        };

        for (let i = 0; i < cops.length; i++) {
            const c = cops[i];
            if (c.alive) checkCandidate(c.x, c.y + 1.15, c.z, 'cop', true, c);
        }
        for (let i = 0; i < peds.length; i++) {
            const p = peds[i];
            if (p.alive) checkCandidate(p.x, p.y + 1.15, p.z, 'ped', false, p);
        }
        if (Array.isArray(vehicles)) {
            for (let i = 0; i < vehicles.length; i++) {
                const v = vehicles[i];
                if (!v || v.occupied || v.wrecked) continue;
                checkCandidate(v.x, (v.y || 0) + 0.9, v.z, 'vehicle', !!v.isPolice, v);
            }
        }

        return best;
    }

    function getAimLock(playerState, camYaw, aimDir) {
        if (!playerState || playerState.inVehicle) {
            return { hasTarget: false, dist: 0, isEnemy: false };
        }
        const weapon = WEAPON_ORDER.includes(playerState.weapon) ? playerState.weapon : 'blaster';
        const maxDist = weapon === 'blaster' ? 62 : (weapon === 'bomb' ? 36 : (weapon === 'stick' ? 3.8 : 2.8));
        const dir = resolveAimDirection(playerState, camYaw, aimDir);
        const vehicles = getVehiclesList(null);
        const hit = findAimAssistTarget(
            playerState.x,
            (playerState.y || 0) + 1.4,
            playerState.z,
            dir,
            maxDist,
            weapon === 'blaster' || weapon === 'bomb' ? 0.948 : 0.80,
            vehicles
        );
        if (!hit) {
            return { hasTarget: false, dist: 0, isEnemy: false };
        }
        return {
            hasTarget: true,
            dist: Number(hit.dist.toFixed(2)),
            isEnemy: hit.isEnemy
        };
    }

    // ---------- Projectiles & Bombs ----------
    function spawnBolt(x, y, z, dirX, dirY, dirZ, isEnemy) {
        if (!sceneRef) return null;
        const s = ensureSharedAssets();
        const speed = isEnemy ? 27 : 54;
        const len = Math.hypot(dirX, dirY, dirZ) || 1;
        const vx = (dirX / len) * speed;
        const vy = (dirY / len) * speed;
        const vz = (dirZ / len) * speed;

        const group = new THREE.Group();
        const core = new THREE.Mesh(s.boltCoreGeo, isEnemy ? s.copBoltMat : s.playerBoltMat);
        core.rotation.x = Math.PI / 2;
        group.add(core);

        const halo = new THREE.Mesh(s.boltGlowGeo, isEnemy ? s.copBoltHaloMat : s.playerBoltHaloMat);
        group.add(halo);

        group.position.set(x, y, z);
        group.lookAt(x + vx, y + vy, z + vz);
        sceneRef.add(group);

        const bolt = {
            id: nextProjId++,
            kind: 'bolt',
            x,
            y,
            z,
            vx,
            vy,
            vz,
            isEnemy: !!isEnemy,
            color: isEnemy ? '#ff3355' : '#00f0ff',
            life: isEnemy ? 1.6 : 1.35,
            mesh: group
        };
        projectiles.push(bolt);
        return bolt;
    }

    function spawnBomb(x, y, z, dir) {
        if (!sceneRef) return null;
        const s = ensureSharedAssets();
        const throwSpeed = 19.5;
        const vx = dir.x * throwSpeed;
        const vy = dir.y * throwSpeed + 6.2;
        const vz = dir.z * throwSpeed;

        const group = new THREE.Group();
        const shell = new THREE.Mesh(s.bombSphereGeo, s.bombShellMat);
        shell.castShadow = true;
        group.add(shell);

        const ring = new THREE.Mesh(s.bombRingGeo, s.bombGlowMat);
        group.add(ring);

        const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff5500 });
        const beacon = new THREE.Mesh(s.bombBeaconGeo, beaconMat);
        beacon.position.y = 0.17;
        group.add(beacon);

        group.position.set(x, y, z);
        sceneRef.add(group);

        const bomb = {
            id: nextProjId++,
            kind: 'bomb',
            x,
            y,
            z,
            vx,
            vy,
            vz,
            fuse: 1.25,
            age: 0,
            isEnemy: false,
            color: '#ff5500',
            beaconMat,
            mesh: group
        };
        bombs.push(bomb);
        return bomb;
    }

    function explodeBomb(bomb, playerState, vehicles, outResult) {
        const bx = bomb.x;
        const by = bomb.y;
        const bz = bomb.z;
        const radius = 8.8;
        const r2 = radius * radius;

        spawnExplosionVisual(bx, by, bz);
        audioCall('playExplosion');

        let hitCount = 0;
        let hitCop = false;
        const allTargets = peds.concat(cops);
        for (let i = 0; i < allTargets.length; i++) {
            const t = allTargets[i];
            if (!t.alive) continue;
            const dx = t.x - bx;
            const dz = t.z - bz;
            const d2 = dx * dx + dz * dz;
            if (d2 <= r2) {
                const dist = Math.sqrt(d2);
                const falloff = Math.max(0.25, 1 - dist / (radius + 1));
                const dmg = Math.round(135 * falloff);
                const killed = damageCharacter(t, dmg, dx || 0.1, dz || 0.1, 15 * falloff + 4);
                hitCount++;
                if (t.isCop || killed) hitCop = true;
            }
        }

        if (Array.isArray(vehicles)) {
            for (let i = 0; i < vehicles.length; i++) {
                const v = vehicles[i];
                if (!v || v.wrecked) continue;
                const dx = v.x - bx;
                const dz = v.z - bz;
                const dist = Math.hypot(dx, dz);
                if (dist <= radius + 1.2) {
                    const falloff = Math.max(0.2, 1 - dist / (radius + 2.2));
                    if (window.GTAVehicles && typeof window.GTAVehicles.damageVehicle === 'function') {
                        window.GTAVehicles.damageVehicle(v, Math.round(80 * falloff));
                    }
                    hitCount++;
                    if (v.isPolice) hitCop = true;
                }
            }
        }

        if (playerState && !playerState.inVehicle) {
            const pDist = Math.hypot(playerState.x - bx, playerState.z - bz);
            if (pDist < 4.4) {
                outResult.damageTaken += Math.round(18 * (1 - pDist / 4.4));
            }
        }

        panicPedsNear(bx, bz, 32);
        if (hitCount > 0 || hitCop) {
            outResult.heatAdded = Math.max(outResult.heatAdded, hitCop ? 2 : 1);
        } else {
            outResult.heatAdded = Math.max(outResult.heatAdded, 1);
        }
    }

    // ---------- Input Helpers ----------
    function readAxisInput(input) {
        if (!input) {
            return { fwd: 0, right: 0, sprint: false, jump: false, attack: false, switchWeapon: false, aimDir: null };
        }
        const keys = input.keys || {};
        const keyDown = (k1, k2, k3) => Boolean(keys[k1] || keys[k2] || keys[k3]);

        let fwd = 0;
        if (input.forward || keyDown('KeyW', 'w', 'ArrowUp')) fwd += 1;
        if (input.backward || keyDown('KeyS', 's', 'ArrowDown')) fwd -= 1;
        if (typeof input.moveZ === 'number') fwd = input.moveZ;

        let right = 0;
        if (input.right || keyDown('KeyD', 'd', 'ArrowRight')) right += 1;
        if (input.left || keyDown('KeyA', 'a', 'ArrowLeft')) right -= 1;
        if (typeof input.moveX === 'number') right = input.moveX;

        const sprint = Boolean(input.sprint || keyDown('ShiftLeft', 'ShiftRight', 'shift'));
        const jump = Boolean(input.jump || keyDown('Space', ' ', 'space'));
        const attack = Boolean(input.attack || input.fire || input.shoot || input.mouseDown);
        const switchWeapon = Boolean(input.switchWeapon || input.toggleWeapon || keyDown('Tab'));

        return { fwd, right, sprint, jump, attack, switchWeapon, aimDir: input.aimDir || null };
    }

    function getCameraBasis(camYaw) {
        const y = camYaw || 0;
        const fwdX = -Math.sin(y);
        const fwdZ = -Math.cos(y);
        const rightX = Math.cos(y);
        const rightZ = -Math.sin(y);
        return { fwdX, fwdZ, rightX, rightZ };
    }

    function resolveAgainstVehicles(x, z, radius, vehicles) {
        if (!Array.isArray(vehicles)) return { x, z };
        let rx = x;
        let rz = z;
        const minDist = radius + 1.45;
        for (let i = 0; i < vehicles.length; i++) {
            const v = vehicles[i];
            if (!v) continue;
            if (v.isHelicopter && (v.y || 0) > 2.2) continue;
            const dx = rx - v.x;
            const dz = rz - v.z;
            const dist = Math.hypot(dx, dz);
            if (dist > 0.001 && dist < minDist) {
                const push = minDist - dist;
                rx += (dx / dist) * push;
                rz += (dz / dist) * push;
            }
        }
        return { x: rx, z: rz };
    }

    // ---------- Public API ----------
    function init(scene) {
        sceneRef = scene;
        ensureSharedAssets();

        peds.length = 0;
        cops.length = 0;
        projectiles.length = 0;
        bombs.length = 0;
        explosions.length = 0;
        pickups.length = 0;
        sparks.length = 0;
        lastVehiclesRef = [];

        playerVy = 0;
        playerGrounded = true;
        playerPunchTimer = 0;
        playerPunchDuration = 0.24;
        activeMeleeWeapon = 'fist';
        playerThrowTimer = 0;
        playerAimTimer = 0;
        playerAttackCooldown = 0;
        prevAttackPressed = false;
        prevJumpPressed = false;
        prevSwitchPressed = false;
        playerWasInVehicle = false;
        copSpawnTimer = 0;
        pendingHeatAdded = 0;

        playerMesh = buildHumanoid({
            skinColor: 0xe6b892,
            shirtColor: 0x111827,
            collarColor: 0x00e5ff,
            pantsMat: shared.darkPantsMat,
            hairColor: 0x1e1b18,
            hasVisor: true,
            hasJacket: true,
            hasBlaster: true,
            isCop: false,
            isPlayer: true,
            emissive: 0x062033
        });
        sceneRef.add(playerMesh.group);

        for (let i = 0; i < PED_COUNT; i++) {
            peds.push(createPedestrian(i));
        }

        seedWorldPickups();
    }

    function syncPlayerWeaponMeshes(weapon) {
        if (!playerMesh) return;
        if (playerMesh.blasterGroup) playerMesh.blasterGroup.visible = weapon === 'blaster';
        if (playerMesh.stickGroup) playerMesh.stickGroup.visible = weapon === 'stick';
        if (playerMesh.heldBombGroup) playerMesh.heldBombGroup.visible = weapon === 'bomb';
    }

    function triggerAttack(playerState, camYaw, aimDir) {
        if (!playerState || playerState.inVehicle || playerAttackCooldown > 0) {
            return null;
        }

        const weapon = WEAPON_ORDER.includes(playerState.weapon) ? playerState.weapon : 'blaster';
        syncPlayerWeaponMeshes(weapon);

        const dir = resolveAimDirection(playerState, camYaw, aimDir);
        const horizLen = Math.hypot(dir.x, dir.z);
        const dirX = horizLen > 0.001 ? dir.x / horizLen : Math.sin(playerState.yaw || 0);
        const dirZ = horizLen > 0.001 ? dir.z / horizLen : Math.cos(playerState.yaw || 0);
        const aimYaw = Math.atan2(dirX, dirZ);
        playerState.yaw = aimYaw;

        const vehicles = getVehiclesList(null);

        if (weapon === 'fist' || weapon === 'stick') {
            const isStick = weapon === 'stick';
            activeMeleeWeapon = weapon;
            playerAttackCooldown = isStick ? 0.42 : 0.28;
            playerPunchDuration = isStick ? 0.34 : 0.24;
            playerPunchTimer = playerPunchDuration;
            playerPunchLeft = isStick ? false : !playerPunchLeft;

            if (isStick) {
                audioCall('playStick');
            }

            const range = isStick ? 3.35 : 2.65;
            const minDot = isStick ? -0.15 : 0.10;
            const dmg = isStick ? 55 : 40;
            const knockPower = isStick ? 11.5 : 8.5;
            const maxHits = isStick ? 3 : 2;
            const sparkColor = isStick ? 0xffcc55 : 0xffaa33;

            const allTargets = peds.concat(cops);
            let hits = 0;
            let heat = 0;
            for (let i = 0; i < allTargets.length; i++) {
                const t = allTargets[i];
                if (!t.alive) continue;
                const dx = t.x - playerState.x;
                const dz = t.z - playerState.z;
                const dist = Math.hypot(dx, dz);
                if (dist <= range) {
                    const dot = dist > 0.01 ? ((dx / dist) * dirX + (dz / dist) * dirZ) : 1;
                    if (dot > minDot || dist < 1.3) {
                        const killed = damageCharacter(t, dmg, dirX, dirZ, knockPower);
                        hits++;
                        if (t.isCop || killed) {
                            heat = 1;
                        }
                        spawnImpactSparks(t.x, t.y + 1.25, t.z, sparkColor);
                        audioCall('playDamage');
                        if (hits >= maxHits) break;
                    }
                }
            }

            if (isStick && Array.isArray(vehicles)) {
                for (let i = 0; i < vehicles.length; i++) {
                    const v = vehicles[i];
                    if (!v || v.occupied || v.wrecked) continue;
                    const dx = v.x - playerState.x;
                    const dz = v.z - playerState.z;
                    const dist = Math.hypot(dx, dz);
                    if (dist <= range + 0.9) {
                        const dot = dist > 0.01 ? ((dx / dist) * dirX + (dz / dist) * dirZ) : 1;
                        if (dot > -0.1) {
                            if (window.GTAVehicles && typeof window.GTAVehicles.damageVehicle === 'function') {
                                window.GTAVehicles.damageVehicle(v, 14);
                            }
                            hits++;
                            if (v.isPolice) heat = 1;
                            spawnImpactSparks(playerState.x + dirX * 1.6, playerState.y + 1.1, playerState.z + dirZ * 1.6, 0xffcc55);
                            break;
                        }
                    }
                }
            }

            if (hits > 0) {
                panicPedsNear(playerState.x, playerState.z, 18);
                pendingHeatAdded = Math.max(pendingHeatAdded, heat);
            }
            return { type: 'melee', weapon, hit: hits > 0, hits, heatAdded: heat };
        }

        const rightX = Math.cos(aimYaw);
        const rightZ = -Math.sin(aimYaw);
        const muzzleX = playerState.x + dirX * 0.72 - rightX * 0.25;
        const muzzleY = playerState.y + 1.36;
        const muzzleZ = playerState.z + dirZ * 0.72 - rightZ * 0.25;

        if (weapon === 'bomb') {
            playerAttackCooldown = 0.55;
            playerThrowTimer = 0.32;
            audioCall('playBombThrow');

            const assist = findAimAssistTarget(muzzleX, muzzleY, muzzleZ, dir, 34, 0.945, vehicles);
            const throwDir = assist ? assist.aimVec : dir;
            panicPedsNear(playerState.x, playerState.z, 18);
            return spawnBomb(muzzleX, muzzleY + 0.15, muzzleZ, throwDir);
        }

        playerAttackCooldown = 0.20;
        playerAimTimer = 0.55;

        const assist = findAimAssistTarget(muzzleX, muzzleY, muzzleZ, dir, 62, 0.948, vehicles);
        const shotDir = assist ? assist.aimVec : dir;

        panicPedsNear(playerState.x, playerState.z, 24);
        return spawnBolt(muzzleX, muzzleY, muzzleZ, shotDir.x, shotDir.y, shotDir.z, false);
    }

    function updatePlayer(dt, playerState, input, camYaw, vehicles, outResult) {
        const inp = readAxisInput(input);

        if (playerAttackCooldown > 0) playerAttackCooldown = Math.max(0, playerAttackCooldown - dt);
        if (playerPunchTimer > 0) playerPunchTimer = Math.max(0, playerPunchTimer - dt);
        if (playerThrowTimer > 0) playerThrowTimer = Math.max(0, playerThrowTimer - dt);
        if (playerAimTimer > 0) playerAimTimer = Math.max(0, playerAimTimer - dt);

        if (inp.switchWeapon && !prevSwitchPressed && !playerState.inVehicle) {
            const curIdx = WEAPON_ORDER.indexOf(playerState.weapon);
            playerState.weapon = WEAPON_ORDER[(curIdx + 1) % WEAPON_ORDER.length];
        }
        prevSwitchPressed = inp.switchWeapon;

        syncPlayerWeaponMeshes(playerState.weapon);

        if (playerState.inVehicle) {
            if (playerMesh) playerMesh.group.visible = false;
            playerWasInVehicle = true;
            playerState.speed = 0;
            prevAttackPressed = inp.attack;
            prevJumpPressed = inp.jump;
            return;
        }

        if (playerWasInVehicle) {
            playerWasInVehicle = false;
            playerVy = 0;
            playerGrounded = true;
            if (playerMesh) playerMesh.group.visible = true;
        }

        const basis = getCameraBasis(camYaw);
        let moveX = basis.fwdX * inp.fwd + basis.rightX * inp.right;
        let moveZ = basis.fwdZ * inp.fwd + basis.rightZ * inp.right;
        const moveMag = Math.hypot(moveX, moveZ);
        if (moveMag > 0.001) {
            moveX /= moveMag;
            moveZ /= moveMag;
        }

        const targetSpeed = moveMag > 0.05 ? (inp.sprint ? SPRINT_SPEED : WALK_SPEED) : 0;
        const currentSpeed = playerState.speed || 0;
        const nextSpeed = currentSpeed + (targetSpeed - currentSpeed) * Math.min(1, dt * 13);
        playerState.speed = nextSpeed;

        if (moveMag > 0.05) {
            const targetYaw = Math.atan2(moveX, moveZ);
            playerState.yaw = lerpAngle(playerState.yaw || 0, targetYaw, Math.min(1, dt * 14));
        }

        const candX = playerState.x + moveX * nextSpeed * dt;
        const candZ = playerState.z + moveZ * nextSpeed * dt;

        const worldRes = worldResolveCollision(candX, candZ, PLAYER_RADIUS);
        const vehRes = resolveAgainstVehicles(worldRes.x, worldRes.z, PLAYER_RADIUS, vehicles);
        const finalRes = worldResolveCollision(vehRes.x, vehRes.z, PLAYER_RADIUS);

        playerState.x = finalRes.x;
        playerState.z = finalRes.z;

        if (inp.jump && !prevJumpPressed && playerGrounded) {
            playerVy = JUMP_SPEED;
            playerGrounded = false;
        }
        prevJumpPressed = inp.jump;

        const groundY = worldGroundHeight(playerState.x, playerState.z);
        playerVy += GRAVITY * dt;
        playerState.y = (playerState.y || 0) + playerVy * dt;

        if (playerState.y <= groundY) {
            playerState.y = groundY;
            playerVy = 0;
            playerGrounded = true;
        } else if (playerState.y - groundY < 0.06 && playerVy <= 0) {
            playerState.y = groundY;
            playerVy = 0;
            playerGrounded = true;
        } else {
            playerGrounded = false;
        }

        if (inp.attack && (!prevAttackPressed || playerState.weapon === 'blaster')) {
            const atk = triggerAttack(playerState, camYaw, inp.aimDir);
            if (atk) {
                if (atk.type === 'melee') {
                    if (atk.weapon === 'fist') audioCall('playPunch');
                } else if (atk.kind === 'bolt') {
                    audioCall('playShoot');
                    outResult.firedBolt = true;
                }
            }
        }
        prevAttackPressed = inp.attack;

        if (Array.isArray(vehicles)) {
            for (let i = 0; i < vehicles.length; i++) {
                const v = vehicles[i];
                if (!v || v.occupied || Math.abs(v.speed || 0) < 5.0) continue;
                if (v.isHelicopter && (v.y || 0) > 2.2) continue;
                const dx = playerState.x - v.x;
                const dz = playerState.z - v.z;
                const d = Math.hypot(dx, dz);
                if (d < 2.05) {
                    const nx = d > 0.01 ? dx / d : 1;
                    const nz = d > 0.01 ? dz / d : 0;
                    playerState.x += nx * 1.4;
                    playerState.z += nz * 1.4;
                    outResult.damageTaken += 16;
                    spawnImpactSparks(playerState.x, playerState.y + 1.0, playerState.z, 0xff4444);
                    break;
                }
            }
        }

        if (playerMesh) {
            playerMesh.group.position.set(playerState.x, playerState.y, playerState.z);
            playerMesh.group.rotation.y = playerState.yaw || 0;
            animateHumanoid(playerMesh, nextSpeed, dt, {
                grounded: playerGrounded,
                aimActive: playerAimTimer > 0,
                punchTimer: playerPunchTimer,
                punchDuration: playerPunchDuration,
                punchLeft: playerPunchLeft,
                meleeMode: activeMeleeWeapon,
                throwTimer: playerThrowTimer,
                alive: (playerState.health == null || playerState.health > 0)
            });
        }
    }

    function updateDownedCharacter(ch, dt) {
        ch.vx *= Math.max(0, 1 - dt * 5);
        ch.vz *= Math.max(0, 1 - dt * 5);
        ch.vy += GRAVITY * dt;

        const res = worldResolveCollision(ch.x + ch.vx * dt, ch.z + ch.vz * dt, 0.45);
        ch.x = res.x;
        ch.z = res.z;
        ch.y += ch.vy * dt;

        const gy = worldGroundHeight(ch.x, ch.z);
        if (ch.y <= gy) {
            ch.y = gy;
            ch.vy = 0;
        }

        ch.downTimer -= dt;
        ch.respawnTimer -= dt;
        if (ch.downTimer <= 0) {
            ch.hm.group.visible = false;
        } else {
            ch.hm.group.position.set(ch.x, ch.y + 0.14, ch.z);
            ch.hm.group.rotation.y = ch.yaw;
            animateHumanoid(ch.hm, 0, dt, { alive: false });
        }
    }

    function updatePedestrians(dt, playerState, wantedLevel, vehicles) {
        const sirenThreat = wantedLevel >= 2;
        for (let i = 0; i < peds.length; i++) {
            const p = peds[i];
            if (!p.alive) {
                updateDownedCharacter(p, dt);
                if (p.respawnTimer <= 0) {
                    let spot = findSafeWalkSpot(null, null);
                    for (let k = 0; k < 5; k++) {
                        if (Math.hypot(spot.x - playerState.x, spot.z - playerState.z) > 45) break;
                        spot = findSafeWalkSpot(null, null);
                    }
                    p.alive = true;
                    p.hp = p.maxHp;
                    p.x = spot.x;
                    p.y = spot.y;
                    p.z = spot.z;
                    p.vx = 0;
                    p.vy = 0;
                    p.vz = 0;
                    p.state = 'walk';
                    p.hm.group.visible = true;
                    p.hm.group.rotation.x = 0;
                }
                continue;
            }

            if (sirenThreat) {
                const d2 = (p.x - playerState.x) ** 2 + (p.z - playerState.z) ** 2;
                if (d2 < 24 * 24 && p.state !== 'flee') {
                    p.state = 'flee';
                    p.fleeTimer = 3.5;
                    p.fleeFromX = playerState.x;
                    p.fleeFromZ = playerState.z;
                }
            }

            let curSpeed = p.walkSpeed;
            if (p.state === 'flee') {
                p.fleeTimer -= dt;
                curSpeed = 6.0;
                const awayYaw = Math.atan2(p.x - p.fleeFromX, p.z - p.fleeFromZ);
                p.yaw = lerpAngle(p.yaw, awayYaw, Math.min(1, dt * 8));
                if (p.fleeTimer <= 0) {
                    p.state = 'walk';
                }
            } else {
                p.turnTimer -= dt;
                if (p.turnTimer <= 0) {
                    p.turnTimer = randRange(4.0, 9.5);
                    p.yaw = clampAngle(p.yaw + (Math.random() < 0.5 ? Math.PI / 2 : -Math.PI / 2));
                }
            }

            const dirX = Math.sin(p.yaw);
            const dirZ = Math.cos(p.yaw);
            const nextX = p.x + dirX * curSpeed * dt;
            const nextZ = p.z + dirZ * curSpeed * dt;
            const res = worldResolveCollision(nextX, nextZ, 0.45);
            const limit = getWorldLimit();
            if (res.hit || Math.abs(nextX) >= limit - 2 || Math.abs(nextZ) >= limit - 2) {
                p.yaw = clampAngle(p.yaw + (Math.random() < 0.5 ? Math.PI / 2 : Math.PI));
            }
            p.x = res.x;
            p.z = res.z;
            p.y = worldGroundHeight(p.x, p.z);

            if (Array.isArray(vehicles)) {
                for (let vIdx = 0; vIdx < vehicles.length; vIdx++) {
                    const v = vehicles[vIdx];
                    if (!v || Math.abs(v.speed || 0) < 4.5) continue;
                    if (v.isHelicopter && (v.y || 0) > 2.2) continue;
                    const dx = p.x - v.x;
                    const dz = p.z - v.z;
                    if (dx * dx + dz * dz < 1.95 * 1.95) {
                        knockDownCharacter(p, dx, dz, Math.min(14, Math.abs(v.speed) * 0.7), true);
                        audioCall('playDamage');
                        spawnImpactSparks(p.x, p.y + 1.0, p.z, 0xff5555);
                        break;
                    }
                }
            }

            if (p.alive) {
                p.hm.group.position.set(p.x, p.y, p.z);
                p.hm.group.rotation.y = p.yaw;
                animateHumanoid(p.hm, curSpeed, dt, { grounded: true, alive: true });
            }
        }
    }

    function updateCops(dt, playerState, wantedLevel, vehicles, outResult) {
        const desiredCops = wantedLevel >= 1 ? Math.min(MAX_COPS, 1 + Math.floor(wantedLevel * 1.4)) : 0;

        copSpawnTimer -= dt;
        if (cops.length < desiredCops && copSpawnTimer <= 0) {
            cops.push(createCop(playerState.x, playerState.z));
            copSpawnTimer = 1.6;
        }

        for (let i = cops.length - 1; i >= 0; i--) {
            const c = cops[i];

            if (!c.alive) {
                updateDownedCharacter(c, dt);
                if (c.respawnTimer <= 0) {
                    if (c.hm && c.hm.group) sceneRef.remove(c.hm.group);
                    cops.splice(i, 1);
                }
                continue;
            }

            const dx = playerState.x - c.x;
            const dz = playerState.z - c.z;
            const dist = Math.hypot(dx, dz);

            if (wantedLevel < 1 || dist > 110) {
                if (c.hm && c.hm.group) sceneRef.remove(c.hm.group);
                cops.splice(i, 1);
                continue;
            }

            const targetYaw = Math.atan2(dx, dz);
            c.yaw = lerpAngle(c.yaw, targetYaw, Math.min(1, dt * 10));

            let moveSpeed = 0;
            const canSee = dist < 34 && hasLineOfSight(c.x, c.z, playerState.x, playerState.z);

            if (dist > 13 || !canSee) {
                moveSpeed = c.speed;
                const nx = c.x + Math.sin(c.yaw) * moveSpeed * dt;
                const nz = c.z + Math.cos(c.yaw) * moveSpeed * dt;
                const res = worldResolveCollision(nx, nz, 0.5);
                if (res.hit) {
                    c.yaw = clampAngle(c.yaw + (i % 2 === 0 ? 0.9 : -0.9));
                }
                c.x = res.x;
                c.z = res.z;
                c.y = worldGroundHeight(c.x, c.z);
            }

            c.shootCooldown -= dt;
            if (c.aimTimer > 0) c.aimTimer -= dt;

            if (canSee && dist < 30 && c.shootCooldown <= 0) {
                const baseCadence = Math.max(0.85, 1.75 - wantedLevel * 0.18);
                c.shootCooldown = randRange(baseCadence * 0.85, baseCadence * 1.2);
                c.aimTimer = 0.65;

                const spread = (Math.random() - 0.5) * (dist > 20 ? 0.22 : 0.11);
                const shotYaw = targetYaw + spread;
                const sx = Math.sin(shotYaw);
                const sz = Math.cos(shotYaw);
                const dy = ((playerState.y + 1.1) - (c.y + 1.32)) / Math.max(1, dist);

                spawnBolt(c.x + sx * 0.75, c.y + 1.32, c.z + sz * 0.75, sx, dy, sz, true);
                audioCall('playShoot');
            }

            if (Array.isArray(vehicles)) {
                for (let vIdx = 0; vIdx < vehicles.length; vIdx++) {
                    const v = vehicles[vIdx];
                    if (!v || Math.abs(v.speed || 0) < 4.5) continue;
                    if (v.isHelicopter && (v.y || 0) > 2.2) continue;
                    const vx = c.x - v.x;
                    const vz = c.z - v.z;
                    if (vx * vx + vz * vz < 2.0 * 2.0) {
                        knockDownCharacter(c, vx, vz, Math.min(15, Math.abs(v.speed) * 0.75), true);
                        audioCall('playDamage');
                        spawnImpactSparks(c.x, c.y + 1.0, c.z, 0xff3355);
                        if (v.occupied) {
                            outResult.heatAdded = Math.max(outResult.heatAdded, 1);
                        }
                        break;
                    }
                }
            }

            if (c.alive) {
                c.hm.group.position.set(c.x, c.y, c.z);
                c.hm.group.rotation.y = c.yaw;
                animateHumanoid(c.hm, moveSpeed, dt, {
                    grounded: true,
                    aimActive: c.aimTimer > 0 || (canSee && dist < 22),
                    alive: true
                });
            }
        }
    }

    function updateProjectiles(dt, playerState, vehicles, outResult) {
        const allTargets = peds.concat(cops);
        for (let i = projectiles.length - 1; i >= 0; i--) {
            const b = projectiles[i];
            b.life -= dt;
            b.x += b.vx * dt;
            b.y += b.vy * dt;
            b.z += b.vz * dt;
            b.mesh.position.set(b.x, b.y, b.z);

            const limit = getWorldLimit();
            let remove = b.life <= 0 || Math.abs(b.x) > limit || Math.abs(b.z) > limit;

            if (!remove) {
                const res = worldResolveCollision(b.x, b.z, 0.2, { allowWater: true });
                const gy = worldGroundHeight(b.x, b.z);
                if (res.hit || b.y <= gy + 0.05) {
                    spawnImpactSparks(b.x, Math.max(gy + 0.2, b.y), b.z, b.isEnemy ? 0xff3355 : 0x00f0ff);
                    remove = true;
                }
            }

            if (!remove && !b.isEnemy) {
                for (let tIdx = 0; tIdx < allTargets.length; tIdx++) {
                    const t = allTargets[tIdx];
                    if (!t.alive) continue;
                    const dx = t.x - b.x;
                    const dz = t.z - b.z;
                    if (dx * dx + dz * dz < 0.78 * 0.78 && b.y >= t.y - 0.15 && b.y <= t.y + 2.05) {
                        const killed = damageCharacter(t, 50, b.vx, b.vz, 9.0);
                        if (t.isCop || killed) {
                            outResult.heatAdded = Math.max(outResult.heatAdded, 1);
                        }
                        spawnImpactSparks(b.x, b.y, b.z, 0xffaa00);
                        audioCall('playDamage');
                        remove = true;
                        break;
                    }
                }
            }

            if (!remove && b.isEnemy && !playerState.inVehicle) {
                const dx = playerState.x - b.x;
                const dz = playerState.z - b.z;
                if (dx * dx + dz * dz < 0.62 * 0.62 && b.y >= playerState.y - 0.1 && b.y <= playerState.y + 2.0) {
                    outResult.damageTaken += 10;
                    spawnImpactSparks(b.x, b.y, b.z, 0xff3355);
                    remove = true;
                }
            }

            if (!remove && Array.isArray(vehicles)) {
                for (let vIdx = 0; vIdx < vehicles.length; vIdx++) {
                    const v = vehicles[vIdx];
                    if (!v || v.wrecked) continue;
                    if (!b.isEnemy && v.occupied) continue;
                    const dx = v.x - b.x;
                    const dz = v.z - b.z;
                    if (dx * dx + dz * dz < 2.0 * 2.0 && b.y >= (v.y || 0) - 0.2 && b.y <= (v.y || 0) + 2.4) {
                        if (window.GTAVehicles && typeof window.GTAVehicles.damageVehicle === 'function') {
                            window.GTAVehicles.damageVehicle(v, b.isEnemy ? 4 : 18);
                        }
                        if (!b.isEnemy && v.isPolice) {
                            outResult.heatAdded = Math.max(outResult.heatAdded, 1);
                        }
                        spawnImpactSparks(b.x, b.y, b.z, 0xffcc44);
                        remove = true;
                        break;
                    }
                }
            }

            if (remove) {
                if (b.mesh && sceneRef) sceneRef.remove(b.mesh);
                projectiles.splice(i, 1);
            }
        }
    }

    function updateBombs(dt, playerState, vehicles, outResult) {
        const allTargets = peds.concat(cops);
        for (let i = bombs.length - 1; i >= 0; i--) {
            const b = bombs[i];
            b.age += dt;
            b.fuse -= dt;
            b.vy += BOMB_GRAVITY * dt;

            const nextX = b.x + b.vx * dt;
            const nextZ = b.z + b.vz * dt;
            const res = worldResolveCollision(nextX, nextZ, 0.22, { allowWater: true });
            if (res.hit) {
                b.vx = -b.vx * 0.45;
                b.vz = -b.vz * 0.45;
            }
            b.x = res.x;
            b.z = res.z;
            b.y += b.vy * dt;

            const gy = worldGroundHeight(b.x, b.z);
            if (b.y <= gy + 0.16) {
                b.y = gy + 0.16;
                if (Math.abs(b.vy) > 1.5) {
                    b.vy = Math.abs(b.vy) * 0.45;
                } else {
                    b.vy = 0;
                }
                b.vx *= Math.max(0, 1 - dt * 4.5);
                b.vz *= Math.max(0, 1 - dt * 4.5);
            }

            b.mesh.position.set(b.x, b.y, b.z);
            b.mesh.rotation.x += dt * 7;
            b.mesh.rotation.z += dt * 5;
            const blink = Math.sin(b.age * 24) > 0;
            b.beaconMat.color.setHex(blink ? 0xffff55 : 0xff2200);

            let detonate = b.fuse <= 0;
            if (!detonate && b.age > 0.08) {
                for (let tIdx = 0; tIdx < allTargets.length; tIdx++) {
                    const t = allTargets[tIdx];
                    if (!t.alive) continue;
                    const dx = t.x - b.x;
                    const dz = t.z - b.z;
                    if (dx * dx + dz * dz < 1.0 * 1.0 && b.y >= t.y - 0.1 && b.y <= t.y + 2.1) {
                        detonate = true;
                        break;
                    }
                }
            }
            if (!detonate && b.age > 0.08 && Array.isArray(vehicles)) {
                for (let vIdx = 0; vIdx < vehicles.length; vIdx++) {
                    const v = vehicles[vIdx];
                    if (!v || v.occupied || v.wrecked) continue;
                    const dx = v.x - b.x;
                    const dz = v.z - b.z;
                    if (dx * dx + dz * dz < 2.0 * 2.0 && b.y >= (v.y || 0) - 0.2 && b.y <= (v.y || 0) + 2.4) {
                        detonate = true;
                        break;
                    }
                }
            }

            if (detonate) {
                explodeBomb(b, playerState, vehicles, outResult);
                if (b.mesh && sceneRef) sceneRef.remove(b.mesh);
                bombs.splice(i, 1);
            }
        }
    }

    function updateExplosions(dt) {
        for (let i = explosions.length - 1; i >= 0; i--) {
            const ex = explosions[i];
            ex.age += dt;
            const t = Math.min(1, ex.age / ex.duration);

            const fbScale = 0.8 + Math.sin(t * Math.PI * 0.75) * 4.2;
            ex.fireball.scale.set(fbScale, fbScale, fbScale);
            ex.fireballMat.opacity = Math.max(0, 0.92 * (1 - t));

            const cScale = 0.5 + t * 2.4;
            ex.core.scale.set(cScale, cScale, cScale);
            ex.coreMat.opacity = Math.max(0, 0.95 * (1 - t * 1.25));

            const rScale = 0.8 + t * 8.2;
            ex.ring.scale.set(rScale, rScale, 1);
            ex.ringMat.opacity = Math.max(0, 0.85 * (1 - t));

            if (ex.age >= ex.duration) {
                if (sceneRef) {
                    sceneRef.remove(ex.fireball);
                    sceneRef.remove(ex.core);
                    sceneRef.remove(ex.ring);
                }
                explosions.splice(i, 1);
            }
        }
    }

    function updatePickups(dt, playerState, outResult) {
        for (let i = pickups.length - 1; i >= 0; i--) {
            const pk = pickups[i];
            if (!pk.active) {
                if (pk.isStatic) {
                    pk.respawnTimer -= dt;
                    if (pk.respawnTimer <= 0) {
                        pk.active = true;
                        pk.group.visible = true;
                    }
                } else {
                    if (pk.group && sceneRef) sceneRef.remove(pk.group);
                    pickups.splice(i, 1);
                }
                continue;
            }

            if (!pk.isStatic) {
                pk.ttl -= dt;
                if (pk.ttl <= 0) {
                    if (pk.group && sceneRef) sceneRef.remove(pk.group);
                    pickups.splice(i, 1);
                    continue;
                }
            }

            pk.phase += dt * 3.0;
            pk.group.rotation.y += dt * 2.2;
            const bob = Math.sin(pk.phase) * 0.12;
            pk.group.position.y = pk.y + bob;
            if (pk.ring) {
                const s = 0.92 + Math.sin(pk.phase * 1.5) * 0.14;
                pk.ring.scale.set(s, s, 1);
            }

            const pickupRadius = playerState.inVehicle ? 2.4 : 1.55;
            const dx = playerState.x - pk.x;
            const dz = playerState.z - pk.z;
            if (dx * dx + dz * dz <= pickupRadius * pickupRadius && Math.abs((playerState.y || 0) - pk.y) < 2.5) {
                let collected = false;
                if (pk.type === 'cash') {
                    outResult.cashGained += pk.value;
                    collected = true;
                } else if (pk.type === 'health') {
                    if ((playerState.health || 0) < 100) {
                        const heal = Math.min(pk.value, 100 - (playerState.health || 0));
                        playerState.health = Math.min(100, (playerState.health || 0) + pk.value);
                        outResult.healthGained += heal;
                        collected = true;
                    }
                } else if (pk.type === 'armor') {
                    if ((playerState.armor || 0) < 100) {
                        const arm = Math.min(pk.value, 100 - (playerState.armor || 0));
                        playerState.armor = Math.min(100, (playerState.armor || 0) + pk.value);
                        outResult.armorGained += arm;
                        collected = true;
                    }
                }

                if (collected) {
                    if (pk.type !== 'cash') {
                        audioCall('playCash');
                    }
                    pk.active = false;
                    pk.group.visible = false;
                    pk.respawnTimer = 30;
                }
            }
        }
    }

    function updateSparks(dt) {
        for (let i = sparks.length - 1; i >= 0; i--) {
            const sp = sparks[i];
            sp.life -= dt;
            sp.vy -= 14 * dt;
            sp.mesh.position.x += sp.vx * dt;
            sp.mesh.position.y += sp.vy * dt;
            sp.mesh.position.z += sp.vz * dt;
            const sc = Math.max(0.01, sp.life / 0.36);
            sp.mesh.scale.set(sc, sc, sc);
            if (sp.life <= 0) {
                if (sceneRef) sceneRef.remove(sp.mesh);
                sparks.splice(i, 1);
            }
        }
    }

    function update(dt, playerState, input, camYaw, wantedLevel, vehicles) {
        const clampedDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
        const result = {
            cashGained: 0,
            heatAdded: pendingHeatAdded,
            damageTaken: 0,
            firedBolt: false,
            healthGained: 0,
            armorGained: 0
        };
        pendingHeatAdded = 0;

        const vehList = getVehiclesList(vehicles);
        if (!sceneRef || !playerState) return result;

        updatePlayer(clampedDt, playerState, input, camYaw, vehList, result);
        updatePedestrians(clampedDt, playerState, wantedLevel || 0, vehList);
        updateCops(clampedDt, playerState, wantedLevel || 0, vehList, result);
        updateProjectiles(clampedDt, playerState, vehList, result);
        updateBombs(clampedDt, playerState, vehList, result);
        updateExplosions(clampedDt);
        updatePickups(clampedDt, playerState, result);
        updateSparks(clampedDt);

        return result;
    }

    function getPeds() {
        const list = [];
        for (let i = 0; i < peds.length; i++) {
            const p = peds[i];
            p.publicInfo.x = p.x;
            p.publicInfo.z = p.z;
            p.publicInfo.alive = p.alive;
            p.publicInfo.isCop = false;
            list.push(p.publicInfo);
        }
        for (let i = 0; i < cops.length; i++) {
            const c = cops[i];
            c.publicInfo.x = c.x;
            c.publicInfo.z = c.z;
            c.publicInfo.alive = c.alive;
            c.publicInfo.isCop = true;
            list.push(c.publicInfo);
        }
        return list;
    }

    function getProjectiles() {
        return projectiles.concat(bombs);
    }

    function setPlayerVisible(visible, x, y, z, yaw) {
        if (!playerMesh) return;
        playerMesh.group.visible = !!visible;
        if (typeof x === 'number' && typeof z === 'number') {
            playerMesh.group.position.set(x, typeof y === 'number' ? y : worldGroundHeight(x, z), z);
        }
        if (typeof yaw === 'number') {
            playerMesh.group.rotation.y = yaw;
        }
        if (visible) {
            playerVy = 0;
            playerGrounded = true;
        }
    }

    window.GTACharacters = {
        init,
        update,
        triggerAttack,
        getAimLock,
        getPeds,
        getProjectiles,
        setPlayerVisible
    };
})();
