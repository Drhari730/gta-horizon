(function () {
    'use strict';

    /**
     * window.GTACharacters
     *
     * Owns:
     *  - Articulated 3D player humanoid + on-foot controller (WASD, Sprint, Jump, Fist/Blaster)
     *  - ~30 wandering/fleeing pedestrians with knockback, cash drops, and respawns
     *  - Foot police officers spawning at wantedLevel >= 1 (chasing & firing pulse bolts)
     *  - Glowing pulse projectiles & world/dropped Cash, Health, and Armor pickups
     *
     * Expected playerState shape:
     *  { x, y, z, yaw, speed, health, armor, cash, wanted, weapon: 'fist'|'blaster', inVehicle }
     *
     * Expected input shape (booleans or numeric -1..1, plus optional input.keys fallback):
     *  { forward, backward, left, right, sprint, jump, attack, switchWeapon }
     */

    const WORLD_LIMIT = 334;
    const PED_COUNT = 30;
    const MAX_COPS = 8;
    const PLAYER_RADIUS = 0.52;
    const GRAVITY = -25;
    const JUMP_SPEED = 9.0;
    const WALK_SPEED = 7.4;
    const SPRINT_SPEED = 12.8;

    let sceneRef = null;
    let shared = null;

    // Player state
    let playerMesh = null;
    let playerVy = 0;
    let playerGrounded = true;
    let playerPunchTimer = 0;
    let playerPunchLeft = false;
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
    const pickups = [];
    const sparks = [];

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

    function worldResolveCollision(x, z, radius) {
        const clampedX = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, x));
        const clampedZ = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, z));
        if (window.GTAWorld && typeof window.GTAWorld.resolveCollision === 'function') {
            return window.GTAWorld.resolveCollision(clampedX, clampedZ, radius);
        }
        return { x: clampedX, z: clampedZ, hit: false };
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

    // ---------- Shared Geometries & Materials ----------
    function ensureSharedAssets() {
        if (shared) return shared;

        shared = {
            torsoGeo: new THREE.BoxGeometry(0.46, 0.56, 0.25),
            collarGeo: new THREE.BoxGeometry(0.32, 0.08, 0.26),
            headGeo: new THREE.SphereGeometry(0.175, 12, 10),
            hairGeo: new THREE.SphereGeometry(0.185, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.54),
            visorGeo: new THREE.BoxGeometry(0.23, 0.065, 0.07),
            capDomeGeo: new THREE.CylinderGeometry(0.17, 0.19, 0.12, 12),
            capBrimGeo: new THREE.BoxGeometry(0.30, 0.035, 0.16),
            badgeGeo: new THREE.BoxGeometry(0.085, 0.085, 0.03),
            beltGeo: new THREE.BoxGeometry(0.48, 0.08, 0.27),
            armGeo: new THREE.BoxGeometry(0.13, 0.50, 0.13),
            handGeo: new THREE.BoxGeometry(0.11, 0.11, 0.11),
            legGeo: new THREE.BoxGeometry(0.155, 0.68, 0.165),
            shoeGeo: new THREE.BoxGeometry(0.165, 0.11, 0.24),

            // Blaster attached to rightArm (-Y is barrel forward when arm raises -90deg on X)
            blasterBodyGeo: new THREE.BoxGeometry(0.08, 0.30, 0.14),
            blasterCoreGeo: new THREE.BoxGeometry(0.09, 0.16, 0.06),
            blasterGripGeo: new THREE.BoxGeometry(0.07, 0.11, 0.12),

            // Projectiles
            boltCoreGeo: new THREE.CylinderGeometry(0.055, 0.055, 0.85, 8),
            boltGlowGeo: new THREE.SphereGeometry(0.18, 8, 8),
            sparkGeo: new THREE.BoxGeometry(0.12, 0.12, 0.12),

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
            shoeMat: new THREE.MeshStandardMaterial({ color: 0x1e2229, roughness: 0.85 }),
            darkPantsMat: new THREE.MeshStandardMaterial({ color: 0x263244, roughness: 0.8 }),
            copBodyMat: new THREE.MeshStandardMaterial({ color: 0x172542, roughness: 0.65 }),
            copPantsMat: new THREE.MeshStandardMaterial({ color: 0x111a2e, roughness: 0.75 }),
            copCapMat: new THREE.MeshStandardMaterial({ color: 0x10192b, roughness: 0.6 }),
            goldMat: new THREE.MeshStandardMaterial({ color: 0xffcc33, metalness: 0.75, roughness: 0.25 }),
            visorMat: new THREE.MeshStandardMaterial({ color: 0x111118, metalness: 0.6, roughness: 0.2 }),
            gunMetalMat: new THREE.MeshStandardMaterial({ color: 0x2a313d, metalness: 0.7, roughness: 0.3 }),
            playerBlasterGlow: new THREE.MeshBasicMaterial({ color: 0x00f0ff }),
            copBlasterGlow: new THREE.MeshBasicMaterial({ color: 0xff3355 }),

            playerBoltMat: new THREE.MeshBasicMaterial({ color: 0x66ffff }),
            playerBoltHaloMat: new THREE.MeshBasicMaterial({ color: 0x00d9ff, transparent: true, opacity: 0.45 }),
            copBoltMat: new THREE.MeshBasicMaterial({ color: 0xff5577 }),
            copBoltHaloMat: new THREE.MeshBasicMaterial({ color: 0xff1144, transparent: true, opacity: 0.45 }),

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

    // ---------- Articulated Humanoid Builder ----------
    function createHumanoidMesh(opts) {
        const s = ensureSharedAssets();
        const group = new THREE.Group();

        const skinMat = new THREE.MeshStandardMaterial({ color: opts.skinColor, roughness: 0.75 });
        const shirtMat = new THREE.MeshStandardMaterial({
            color: opts.shirtColor,
            roughness: 0.65,
            emissive: opts.emissive || 0x000000,
            emissiveIntensity: opts.emissive ? 0.25 : 0
        });
        const pantsMat = opts.pantsMat || new THREE.MeshStandardMaterial({ color: opts.pantsColor, roughness: 0.8 });
        const hairMat = new THREE.MeshStandardMaterial({ color: opts.hairColor || 0x221b18, roughness: 0.85 });

        // Torso
        const torso = new THREE.Mesh(s.torsoGeo, shirtMat);
        torso.position.y = 1.11;
        torso.castShadow = true;
        torso.receiveShadow = true;
        group.add(torso);

        if (opts.collarColor) {
            const collar = new THREE.Mesh(
                s.collarGeo,
                new THREE.MeshStandardMaterial({ color: opts.collarColor, roughness: 0.6 })
            );
            collar.position.set(0, 0.26, 0.01);
            torso.add(collar);
        }

        if (opts.isCop) {
            const badge = new THREE.Mesh(s.badgeGeo, s.goldMat);
            badge.position.set(0.11, 0.13, 0.135);
            torso.add(badge);

            const belt = new THREE.Mesh(s.beltGeo, s.shoeMat);
            belt.position.set(0, -0.24, 0);
            torso.add(belt);
        }

        // Head
        const headPivot = new THREE.Group();
        headPivot.position.set(0, 1.56, 0);
        group.add(headPivot);

        const head = new THREE.Mesh(s.headGeo, skinMat);
        head.castShadow = true;
        headPivot.add(head);

        if (opts.isCop) {
            const capDome = new THREE.Mesh(s.capDomeGeo, s.copCapMat);
            capDome.position.set(0, 0.14, 0);
            headPivot.add(capDome);

            const capBrim = new THREE.Mesh(s.capBrimGeo, s.shoeMat);
            capBrim.position.set(0, 0.09, 0.14);
            headPivot.add(capBrim);

            const capBadge = new THREE.Mesh(s.badgeGeo, s.goldMat);
            capBadge.scale.set(0.65, 0.65, 0.65);
            capBadge.position.set(0, 0.15, 0.18);
            headPivot.add(capBadge);
        } else {
            const hair = new THREE.Mesh(s.hairGeo, hairMat);
            hair.position.set(0, 0.02, -0.01);
            headPivot.add(hair);
        }

        if (opts.hasVisor) {
            const visor = new THREE.Mesh(s.visorGeo, s.visorMat);
            visor.position.set(0, 0.02, 0.155);
            headPivot.add(visor);
        }

        // Left & Right Arms (pivot at shoulder y=1.36)
        const leftArmPivot = new THREE.Group();
        leftArmPivot.position.set(-0.31, 1.36, 0);
        group.add(leftArmPivot);

        const leftArmMesh = new THREE.Mesh(s.armGeo, shirtMat);
        leftArmMesh.position.y = -0.25;
        leftArmMesh.castShadow = true;
        leftArmPivot.add(leftArmMesh);

        const leftHand = new THREE.Mesh(s.handGeo, skinMat);
        leftHand.position.y = -0.53;
        leftArmPivot.add(leftHand);

        const rightArmPivot = new THREE.Group();
        rightArmPivot.position.set(0.31, 1.36, 0);
        group.add(rightArmPivot);

        const rightArmMesh = new THREE.Mesh(s.armGeo, shirtMat);
        rightArmMesh.position.y = -0.25;
        rightArmMesh.castShadow = true;
        rightArmPivot.add(rightArmMesh);

        const rightHand = new THREE.Mesh(s.handGeo, skinMat);
        rightHand.position.y = -0.53;
        rightArmPivot.add(rightHand);

        // Optional Blaster attached to right hand (points along -Y when idle, +Z when arm.rotation.x = -PI/2)
        let blasterGroup = null;
        if (opts.hasBlaster) {
            blasterGroup = new THREE.Group();
            blasterGroup.position.set(0, -0.54, 0.05);

            const body = new THREE.Mesh(s.blasterBodyGeo, s.gunMetalMat);
            body.position.set(0, -0.14, 0.04);
            blasterGroup.add(body);

            const core = new THREE.Mesh(
                s.blasterCoreGeo,
                opts.isCop ? s.copBlasterGlow : s.playerBlasterGlow
            );
            core.position.set(0, -0.16, 0.09);
            blasterGroup.add(core);

            const grip = new THREE.Mesh(s.blasterGripGeo, s.shoeMat);
            grip.position.set(0, -0.02, -0.02);
            blasterGroup.add(grip);

            rightArmPivot.add(blasterGroup);
        }

        // Left & Right Legs (pivot at hip y=0.82)
        const leftLegPivot = new THREE.Group();
        leftLegPivot.position.set(-0.125, 0.82, 0);
        group.add(leftLegPivot);

        const leftLegMesh = new THREE.Mesh(s.legGeo, pantsMat);
        leftLegMesh.position.y = -0.34;
        leftLegMesh.castShadow = true;
        leftLegPivot.add(leftLegMesh);

        const leftShoe = new THREE.Mesh(s.shoeGeo, s.shoeMat);
        leftShoe.position.set(0, -0.73, 0.035);
        leftLegPivot.add(leftShoe);

        const rightLegPivot = new THREE.Group();
        rightLegPivot.position.set(0.125, 0.82, 0);
        group.add(rightLegPivot);

        const rightLegMesh = new THREE.Mesh(s.legGeo, pantsMat);
        rightLegMesh.position.y = -0.34;
        rightLegMesh.castShadow = true;
        rightLegPivot.add(rightLegMesh);

        const rightShoe = new THREE.Mesh(s.shoeGeo, s.shoeMat);
        rightShoe.position.set(0, -0.73, 0.035);
        rightLegPivot.add(rightShoe);

        return {
            group,
            headPivot,
            torso,
            leftArmPivot,
            rightArmPivot,
            leftLegPivot,
            rightLegPivot,
            blasterGroup,
            walkPhase: Math.random() * Math.PI * 2
        };
    }

    function animateHumanoid(hm, speed, dt, opts) {
        const isGrounded = opts.grounded !== false;
        const aimActive = !!opts.aimActive;
        const punchTimer = opts.punchTimer || 0;
        const punchLeft = !!opts.punchLeft;
        const alive = opts.alive !== false;

        if (!alive) {
            hm.group.rotation.x = lerpAngle(hm.group.rotation.x, -Math.PI / 2, Math.min(1, dt * 10));
            hm.leftArmPivot.rotation.x = -0.35;
            hm.rightArmPivot.rotation.x = 0.25;
            hm.leftArmPivot.rotation.z = -0.3;
            hm.rightArmPivot.rotation.z = 0.35;
            hm.leftLegPivot.rotation.x = 0.12;
            hm.rightLegPivot.rotation.x = -0.1;
            return;
        }

        hm.group.rotation.x = lerpAngle(hm.group.rotation.x, 0, Math.min(1, dt * 14));
        hm.leftArmPivot.rotation.z = 0;
        hm.rightArmPivot.rotation.z = 0;

        if (speed > 0.25 && isGrounded) {
            hm.walkPhase += dt * (4.2 + speed * 0.92);
            const amp = Math.min(0.92, speed / 7.8);
            const swing = Math.sin(hm.walkPhase) * amp;
            hm.leftLegPivot.rotation.x = swing;
            hm.rightLegPivot.rotation.x = -swing;
            hm.leftArmPivot.rotation.x = -swing * 0.85;
            hm.rightArmPivot.rotation.x = swing * 0.85;
            hm.torso.position.y = 1.11 + Math.abs(Math.cos(hm.walkPhase)) * 0.035 * amp;
        } else if (!isGrounded) {
            hm.leftLegPivot.rotation.x = 0.32;
            hm.rightLegPivot.rotation.x = -0.25;
            hm.leftArmPivot.rotation.x = -0.45;
            hm.rightArmPivot.rotation.x = -0.35;
        } else {
            const relax = Math.min(1, dt * 12);
            hm.leftLegPivot.rotation.x *= (1 - relax);
            hm.rightLegPivot.rotation.x *= (1 - relax);
            hm.leftArmPivot.rotation.x *= (1 - relax);
            hm.rightArmPivot.rotation.x *= (1 - relax);
            hm.torso.position.y = 1.11;
        }

        if (aimActive) {
            hm.rightArmPivot.rotation.x = -Math.PI / 2 + 0.06;
        }

        if (punchTimer > 0) {
            const punchAmt = Math.sin((punchTimer / 0.28) * Math.PI);
            if (punchLeft) {
                hm.leftArmPivot.rotation.x = -1.55 * punchAmt;
                hm.torso.rotation.y = -0.35 * punchAmt;
            } else {
                hm.rightArmPivot.rotation.x = -1.55 * punchAmt;
                hm.torso.rotation.y = 0.35 * punchAmt;
            }
        } else {
            hm.torso.rotation.y *= Math.max(0, 1 - dt * 12);
        }
    }

    // ---------- Spawn Location Helpers ----------
    function findSafeWalkSpot(nearX, nearZ, minRadius, maxRadius) {
        const net = (window.GTAWorld && typeof window.GTAWorld.getRoadNetwork === 'function')
            ? window.GTAWorld.getRoadNetwork()
            : null;

        for (let attempt = 0; attempt < 35; attempt++) {
            let x, z;
            if (nearX != null && nearZ != null && attempt < 22) {
                const ang = Math.random() * Math.PI * 2;
                const dist = randRange(minRadius || 16, maxRadius || 40);
                x = nearX + Math.cos(ang) * dist;
                z = nearZ + Math.sin(ang) * dist;
            } else if (net && Array.isArray(net.sidewalkBounds) && net.sidewalkBounds.length > 0 && Math.random() < 0.85) {
                const sw = pickRandom(net.sidewalkBounds);
                const hw = Math.max(0.8, (sw.w || 5) * 0.34);
                const hd = Math.max(0.8, (sw.d || 5) * 0.34);
                x = sw.x + randRange(-hw, hw);
                z = sw.z + randRange(-hd, hd);
                const preferredYaw = (sw.w || 0) >= (sw.d || 0)
                    ? (Math.random() < 0.5 ? Math.PI / 2 : -Math.PI / 2)
                    : (Math.random() < 0.5 ? 0 : Math.PI);
                if (Math.abs(x) <= WORLD_LIMIT - 10 && Math.abs(z) <= WORLD_LIMIT - 10) {
                    const res = worldResolveCollision(x, z, 0.85);
                    if (!res.hit) {
                        const gh = worldGroundHeight(res.x, res.z);
                        if (gh >= -0.05 && gh < 2.5) {
                            return { x: res.x, y: gh, z: res.z, yaw: preferredYaw };
                        }
                    }
                }
                continue;
            } else {
                x = randRange(-260, 260);
                z = randRange(-260, 260);
            }

            if (Math.abs(x) > WORLD_LIMIT - 10 || Math.abs(z) > WORLD_LIMIT - 10) continue;
            const res = worldResolveCollision(x, z, 0.85);
            if (!res.hit) {
                const gh = worldGroundHeight(res.x, res.z);
                if (gh >= -0.05 && gh < 2.5) {
                    return { x: res.x, y: gh, z: res.z };
                }
            }
        }
        const fallback = worldResolveCollision(0, 12, 0.85);
        return { x: fallback.x, y: worldGroundHeight(fallback.x, fallback.z), z: fallback.z };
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
            // Downtown alleys & plazas
            { type: 'cash', x: 24, z: 24, val: 75 },
            { type: 'cash', x: -38, z: -26, val: 60 },
            { type: 'health', x: 18, z: -48, val: 35 },
            { type: 'armor', x: -52, z: 42, val: 35 },
            // Harbor Docks
            { type: 'cash', x: -165, z: 145, val: 100 },
            { type: 'cash', x: -130, z: 185, val: 80 },
            { type: 'armor', x: -185, z: 120, val: 40 },
            { type: 'health', x: -110, z: 130, val: 35 },
            // Redwood Park & Hills
            { type: 'health', x: 0, z: -155, val: 40 },
            { type: 'cash', x: -35, z: -195, val: 75 },
            { type: 'armor', x: 42, z: -175, val: 40 },
            { type: 'cash', x: 25, z: -125, val: 50 },
            // Palm Suburbs
            { type: 'cash', x: 165, z: 25, val: 65 },
            { type: 'cash', x: 195, z: -45, val: 90 },
            { type: 'health', x: 145, z: 85, val: 35 },
            { type: 'armor', x: 175, z: -95, val: 35 },
            // Extra crossroads stashes
            { type: 'cash', x: -88, z: -88, val: 60 },
            { type: 'health', x: 92, z: 92, val: 35 },
            { type: 'armor', x: 95, z: -88, val: 35 },
            { type: 'cash', x: -95, z: 90, val: 70 }
        ];

        for (let i = 0; i < staticSpots.length; i++) {
            const sp = staticSpots[i];
            const safe = findSafeWalkSpot(sp.x, sp.z, 0, 14);
            spawnPickup(sp.type, safe.x, safe.z, sp.val, true);
        }
    }

    // ---------- Sparks ----------
    function spawnImpactSparks(x, y, z, colorHex) {
        if (!sceneRef) return;
        const s = ensureSharedAssets();
        const mat = new THREE.MeshBasicMaterial({ color: colorHex || 0x66ffff });
        for (let i = 0; i < 6; i++) {
            const m = new THREE.Mesh(s.sparkGeo, mat);
            m.position.set(x, y, z);
            sceneRef.add(m);
            sparks.push({
                mesh: m,
                mat,
                vx: randRange(-5, 5),
                vy: randRange(1.5, 6),
                vz: randRange(-5, 5),
                life: 0.28
            });
        }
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
        const hm = createHumanoidMesh({
            skinColor: SKIN_COLORS[index % SKIN_COLORS.length],
            shirtColor: PED_SHIRT_COLORS[index % PED_SHIRT_COLORS.length],
            pantsColor: PANTS_COLORS[(index * 3) % PANTS_COLORS.length],
            hairColor: HAIR_COLORS[(index * 2) % HAIR_COLORS.length],
            hasVisor: index % 4 === 0,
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
        const hm = createHumanoidMesh({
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
        ch.vy = 3.4;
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
        // Flinch / flee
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
            const res = worldResolveCollision(x1 + dx * t, z1 + dz * t, 0.25);
            if (res.hit) return false;
        }
        return true;
    }

    // ---------- Projectiles ----------
    function spawnBolt(x, y, z, dirX, dirY, dirZ, isEnemy) {
        if (!sceneRef) return null;
        const s = ensureSharedAssets();
        const speed = isEnemy ? 27 : 48;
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
            x,
            y,
            z,
            vx,
            vy,
            vz,
            isEnemy: !!isEnemy,
            color: isEnemy ? '#ff3355' : '#00f0ff',
            life: isEnemy ? 1.6 : 1.4,
            mesh: group
        };
        projectiles.push(bolt);
        return bolt;
    }

    // ---------- Input Helpers ----------
    function readAxisInput(input) {
        if (!input) {
            return { fwd: 0, right: 0, sprint: false, jump: false, attack: false, switchWeapon: false };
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
        const switchWeapon = Boolean(input.switchWeapon || input.toggleWeapon || keyDown('Digit1', 'Digit2', 'Tab'));

        return { fwd, right, sprint, jump, attack, switchWeapon };
    }

    // Camera forward convention: camYaw=0 looks along +Z or -Z?
    // Standard Three.js follow camera placed at (x - sin(camYaw)*d, y, z - cos(camYaw)*d)
    // looks toward +sin(camYaw), +cos(camYaw).
    // Wait: if camera is placed at (+sin(camYaw)*d, +cos(camYaw)*d), forward is (-sin, -cos).
    // We match standard Three.js vehicle/orbit yaw where yaw=0 faces +Z when cam is behind (-Z):
    function getCameraBasis(camYaw) {
        const y = camYaw || 0;
        const fwdX = -Math.sin(y);
        const fwdZ = -Math.cos(y);
        // Right = forward x up = (-sin, 0, -cos) x (0, 1, 0) = (cos, 0, -sin)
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

        // Reset arrays if re-initialized
        peds.length = 0;
        cops.length = 0;
        projectiles.length = 0;
        pickups.length = 0;
        sparks.length = 0;

        playerVy = 0;
        playerGrounded = true;
        playerPunchTimer = 0;
        playerAimTimer = 0;
        playerAttackCooldown = 0;
        prevAttackPressed = false;
        prevJumpPressed = false;
        prevSwitchPressed = false;
        playerWasInVehicle = false;
        copSpawnTimer = 0;
        pendingHeatAdded = 0;

        // Build Player Mesh
        playerMesh = createHumanoidMesh({
            skinColor: 0xe6b892,
            shirtColor: 0x0f172a,
            collarColor: 0x00e5ff,
            pantsMat: shared.darkPantsMat,
            hairColor: 0x1e1b18,
            hasVisor: true,
            hasBlaster: true,
            isCop: false,
            emissive: 0x082f49
        });
        sceneRef.add(playerMesh.group);

        // Spawn ~30 Pedestrians
        for (let i = 0; i < PED_COUNT; i++) {
            peds.push(createPedestrian(i));
        }

        // Seed Pickups across Downtown, Harbor, Park, and Suburbs
        seedWorldPickups();
    }

    function triggerAttack(playerState, camYaw) {
        if (!playerState || playerState.inVehicle || playerAttackCooldown > 0) {
            return null;
        }

        const weapon = playerState.weapon === 'fist' ? 'fist' : 'blaster';
        const basis = getCameraBasis(camYaw != null ? camYaw : playerState.yaw);
        const dirX = camYaw != null ? basis.fwdX : Math.sin(playerState.yaw);
        const dirZ = camYaw != null ? basis.fwdZ : Math.cos(playerState.yaw);
        const aimYaw = Math.atan2(dirX, dirZ);
        playerState.yaw = aimYaw;

        if (weapon === 'fist') {
            playerAttackCooldown = 0.36;
            playerPunchTimer = 0.28;
            playerPunchLeft = !playerPunchLeft;

            const allTargets = peds.concat(cops);
            let hits = 0;
            let heat = 0;
            for (let i = 0; i < allTargets.length; i++) {
                const t = allTargets[i];
                if (!t.alive) continue;
                const dx = t.x - playerState.x;
                const dz = t.z - playerState.z;
                const dist = Math.hypot(dx, dz);
                if (dist <= 2.35) {
                    const dot = dist > 0.01 ? ((dx / dist) * dirX + (dz / dist) * dirZ) : 1;
                    if (dot > 0.15 || dist < 1.1) {
                        const killed = damageCharacter(t, 45, dirX, dirZ, 8.2);
                        hits++;
                        if (t.isCop || killed) {
                            heat = 1;
                        }
                        spawnImpactSparks(t.x, t.y + 1.25, t.z, 0xffaa33);
                        audioCall('playDamage');
                        if (hits >= 2) break;
                    }
                }
            }
            if (hits > 0) {
                panicPedsNear(playerState.x, playerState.z, 16);
                pendingHeatAdded = Math.max(pendingHeatAdded, heat);
            }
            return { type: 'melee', hit: hits > 0, hits, heatAdded: heat };
        }

        // Blaster shot
        playerAttackCooldown = 0.20;
        playerAimTimer = 0.55;

        // Spawn from blaster barrel side
        const rightX = Math.cos(aimYaw);
        const rightZ = -Math.sin(aimYaw);
        const muzzleX = playerState.x + dirX * 0.75 - rightX * 0.28;
        const muzzleY = playerState.y + 1.32;
        const muzzleZ = playerState.z + dirZ * 0.75 - rightZ * 0.28;

        panicPedsNear(playerState.x, playerState.z, 24);
        return spawnBolt(muzzleX, muzzleY, muzzleZ, dirX, 0, dirZ, false);
    }

    function updatePlayer(dt, playerState, input, camYaw, vehicles, outResult) {
        const inp = readAxisInput(input);

        if (playerAttackCooldown > 0) playerAttackCooldown = Math.max(0, playerAttackCooldown - dt);
        if (playerPunchTimer > 0) playerPunchTimer = Math.max(0, playerPunchTimer - dt);
        if (playerAimTimer > 0) playerAimTimer = Math.max(0, playerAimTimer - dt);

        // Weapon toggle on edge press
        if (inp.switchWeapon && !prevSwitchPressed && !playerState.inVehicle) {
            playerState.weapon = playerState.weapon === 'fist' ? 'blaster' : 'fist';
        }
        prevSwitchPressed = inp.switchWeapon;

        // Sync blaster visibility on player mesh
        if (playerMesh && playerMesh.blasterGroup) {
            playerMesh.blasterGroup.visible = playerState.weapon !== 'fist';
        }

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

        // Compute movement relative to camera yaw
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

        // Vertical & jump physics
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

        // Attack (continuous blaster or edge-triggered/held if caller passes input.attack)
        if (inp.attack && (!prevAttackPressed || playerState.weapon !== 'fist')) {
            const atk = triggerAttack(playerState, camYaw);
            if (atk) {
                if (atk.type === 'melee') {
                    audioCall('playPunch');
                } else {
                    audioCall('playShoot');
                    outResult.firedBolt = true;
                }
            }
        }
        prevAttackPressed = inp.attack;

        // Check if fast vehicle hits player on foot
        if (Array.isArray(vehicles)) {
            for (let i = 0; i < vehicles.length; i++) {
                const v = vehicles[i];
                if (!v || v.occupied || Math.abs(v.speed || 0) < 5.0) continue;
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
                punchLeft: playerPunchLeft,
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

    function updatePedestrians(dt, playerState, wantedLevel, vehicles, outResult) {
        const sirenThreat = wantedLevel >= 2;
        for (let i = 0; i < peds.length; i++) {
            const p = peds[i];
            if (!p.alive) {
                updateDownedCharacter(p, dt);
                if (p.respawnTimer <= 0) {
                    // Respawn away from player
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

            // Siren panic near player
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
            if (res.hit || Math.abs(nextX) >= WORLD_LIMIT - 2 || Math.abs(nextZ) >= WORLD_LIMIT - 2) {
                p.yaw = clampAngle(p.yaw + (Math.random() < 0.5 ? Math.PI / 2 : Math.PI));
            }
            p.x = res.x;
            p.z = res.z;
            p.y = worldGroundHeight(p.x, p.z);

            // Check vehicle ramming
            if (Array.isArray(vehicles)) {
                for (let vIdx = 0; vIdx < vehicles.length; vIdx++) {
                    const v = vehicles[vIdx];
                    if (!v || Math.abs(v.speed || 0) < 4.5) continue;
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

        // Spawn cops gradually when wantedLevel >= 1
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

            // Despawn if wanted cleared or super far away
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
                    // Sidestep around building corner
                    c.yaw = clampAngle(c.yaw + (i % 2 === 0 ? 0.9 : -0.9));
                }
                c.x = res.x;
                c.z = res.z;
                c.y = worldGroundHeight(c.x, c.z);
            }

            // Fire warning / blaster shots
            c.shootCooldown -= dt;
            if (c.aimTimer > 0) c.aimTimer -= dt;

            if (canSee && dist < 29 && c.shootCooldown <= 0) {
                const baseCadence = Math.max(0.85, 1.75 - wantedLevel * 0.18);
                c.shootCooldown = randRange(baseCadence * 0.85, baseCadence * 1.2);
                c.aimTimer = 0.65;

                // Slight spread for dodgeable fun gameplay
                const spread = (Math.random() - 0.5) * (dist > 20 ? 0.22 : 0.11);
                const shotYaw = targetYaw + spread;
                const sx = Math.sin(shotYaw);
                const sz = Math.cos(shotYaw);
                const dy = ((playerState.y + 1.1) - (c.y + 1.32)) / Math.max(1, dist);

                spawnBolt(c.x + sx * 0.75, c.y + 1.32, c.z + sz * 0.75, sx, dy, sz, true);
                audioCall('playShoot');
            }

            // Vehicle ramming against cop
            if (Array.isArray(vehicles)) {
                for (let vIdx = 0; vIdx < vehicles.length; vIdx++) {
                    const v = vehicles[vIdx];
                    if (!v || Math.abs(v.speed || 0) < 4.5) continue;
                    const vx = c.x - v.x;
                    const vz = c.z - v.z;
                    if (vx * vx + vz * vz < 2.0 * 2.0) {
                        knockDownCharacter(c, vx, vz, Math.min(15, Math.abs(v.speed) * 0.75), true);
                        audioCall('playDamage');
                        spawnImpactSparks(c.x, c.y + 1.0, c.z, 0xff3355);
                        if (v.occupied) {
                            outResult.heatAdded += 1.0;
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

            let remove = b.life <= 0 || Math.abs(b.x) > WORLD_LIMIT || Math.abs(b.z) > WORLD_LIMIT;

            if (!remove) {
                const res = worldResolveCollision(b.x, b.z, 0.2);
                const gy = worldGroundHeight(b.x, b.z);
                if (res.hit || b.y <= gy + 0.05) {
                    spawnImpactSparks(b.x, Math.max(gy + 0.2, b.y), b.z, b.isEnemy ? 0xff3355 : 0x00f0ff);
                    remove = true;
                }
            }

            // Hit characters
            if (!remove && !b.isEnemy) {
                for (let tIdx = 0; tIdx < allTargets.length; tIdx++) {
                    const t = allTargets[tIdx];
                    if (!t.alive) continue;
                    const dx = t.x - b.x;
                    const dz = t.z - b.z;
                    if (dx * dx + dz * dz < 0.72 * 0.72 && b.y >= t.y - 0.1 && b.y <= t.y + 2.0) {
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

            // Enemy bolt hits player
            if (!remove && b.isEnemy && !playerState.inVehicle) {
                const dx = playerState.x - b.x;
                const dz = playerState.z - b.z;
                if (dx * dx + dz * dz < 0.62 * 0.62 && b.y >= playerState.y - 0.1 && b.y <= playerState.y + 2.0) {
                    outResult.damageTaken += 10;
                    spawnImpactSparks(b.x, b.y, b.z, 0xff3355);
                    remove = true;
                }
            }

            // Bolts hitting vehicles
            if (!remove && Array.isArray(vehicles)) {
                for (let vIdx = 0; vIdx < vehicles.length; vIdx++) {
                    const v = vehicles[vIdx];
                    if (!v) continue;
                    if (!b.isEnemy && v.occupied) continue;
                    const dx = v.x - b.x;
                    const dz = v.z - b.z;
                    if (dx * dx + dz * dz < 1.85 * 1.85 && b.y >= v.y && b.y <= v.y + 2.1) {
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

            // Collect check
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
            const sc = Math.max(0.01, sp.life / 0.28);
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

        if (!sceneRef || !playerState) return result;

        updatePlayer(clampedDt, playerState, input, camYaw, vehicles, result);
        updatePedestrians(clampedDt, playerState, wantedLevel || 0, vehicles, result);
        updateCops(clampedDt, playerState, wantedLevel || 0, vehicles, result);
        updateProjectiles(clampedDt, playerState, vehicles, result);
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
        return projectiles;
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
        getPeds,
        getProjectiles,
        setPlayerVisible
    };
})();
