(function () {
    'use strict';

    let sceneRef = null;
    let beaconGroup = null;
    let outerBeam = null;
    let innerBeam = null;
    let groundRing = null;
    let floatingDiamond = null;
    let animTime = 0;

    let missionIndex = 0;
    let stage = 0;
    let bountyProgress = 0;
    let lastObservedCash = null;
    let pauseTimer = 0;

    // Exact clear district road, runway, island, and ramp coordinates aligned with GTAWorld (±760)
    const WAYPOINTS = {
        harborPickup: { x: -180, z: 135, color: '#00e5ff' },
        downtownDrop: { x: 0, z: 45, color: '#ff33cc' },
        suburbsChopShop: { x: 180, z: 45, color: '#ffaa00' },
        stuntRamp: { x: -90, z: -175, color: '#39ff14' },
        airportApron: { x: 420, z: 460, color: '#38bdf8' },
        airportRunwayEnd: { x: 590, z: 440, color: '#f43f5e' },
        islandShore: { x: -505, z: 440, color: '#2dd4bf' },
        desertRamp: { x: 340, z: -10, color: '#f97316' }
    };

    const KNOWN_RAMPS = [
        { x: 0, z: 14 },
        { x: 92, z: 106 },
        { x: -90, z: -175 },
        { x: -162, z: 92 },
        { x: 180, z: 195 },
        { x: 480, z: 548 },
        { x: 340, z: -10 },
        { x: 510, z: 20 }
    ];

    const DESERT_RAMPS = [
        { x: 340, z: -10 },
        { x: 510, z: 20 }
    ];

    const MISSIONS = [
        {
            id: 'harbor_heist',
            title: 'Harbor Heist Delivery',
            reward: 500
        },
        {
            id: 'airport_jet_run',
            title: 'Airport Jet Run',
            reward: 750
        },
        {
            id: 'grand_theft_sports',
            title: 'Grand Theft Sports',
            reward: 450
        },
        {
            id: 'island_boat_express',
            title: 'Island Boat Express',
            reward: 650
        },
        {
            id: 'heat_escape',
            title: 'Heat Escape',
            reward: 600
        },
        {
            id: 'desert_stunt_jump',
            title: 'Desert Stunt Jump',
            reward: 550
        },
        {
            id: 'stunt_park_air',
            title: 'Stunt Park Air',
            reward: 400
        },
        {
            id: 'city_bounty',
            title: 'City Bounty',
            reward: 350
        }
    ];

    function snapToSafeSpot(x, z, radius) {
        if (window.GTAWorld && typeof window.GTAWorld.resolveCollision === 'function') {
            const res = window.GTAWorld.resolveCollision(x, z, radius || 3.5);
            return { x: res.x, z: res.z };
        }
        return { x, z };
    }

    function createBeacon(scene) {
        beaconGroup = new THREE.Group();

        const outerGeo = new THREE.CylinderGeometry(2.8, 2.8, 48, 24, 1, true);
        const outerMat = new THREE.MeshBasicMaterial({
            color: 0x00e5ff,
            transparent: true,
            opacity: 0.25,
            side: THREE.DoubleSide,
            depthWrite: false
        });
        outerBeam = new THREE.Mesh(outerGeo, outerMat);
        outerBeam.position.y = 24;
        beaconGroup.add(outerBeam);

        const innerGeo = new THREE.CylinderGeometry(0.95, 0.95, 48, 16, 1, true);
        const innerMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.4,
            side: THREE.DoubleSide,
            depthWrite: false
        });
        innerBeam = new THREE.Mesh(innerGeo, innerMat);
        innerBeam.position.y = 24;
        beaconGroup.add(innerBeam);

        const ringGeo = new THREE.TorusGeometry(3.2, 0.22, 10, 36);
        const ringMat = new THREE.MeshBasicMaterial({
            color: 0x00e5ff,
            transparent: true,
            opacity: 0.9
        });
        groundRing = new THREE.Mesh(ringGeo, ringMat);
        groundRing.rotation.x = Math.PI / 2;
        groundRing.position.y = 0.22;
        beaconGroup.add(groundRing);

        const diamondGeo = new THREE.OctahedronGeometry(1.35, 0);
        const diamondMat = new THREE.MeshBasicMaterial({
            color: 0x00e5ff,
            transparent: true,
            opacity: 0.92
        });
        floatingDiamond = new THREE.Mesh(diamondGeo, diamondMat);
        floatingDiamond.position.y = 6.2;
        beaconGroup.add(floatingDiamond);

        beaconGroup.visible = false;
        scene.add(beaconGroup);
    }

    function updateBeaconVisual(target, dt) {
        if (!beaconGroup) return;
        if (!target) {
            beaconGroup.visible = false;
            return;
        }

        animTime += dt;
        beaconGroup.visible = true;

        const groundY = (window.GTAWorld && typeof window.GTAWorld.getGroundHeight === 'function')
            ? window.GTAWorld.getGroundHeight(target.x, target.z)
            : 0;
        beaconGroup.position.set(target.x, groundY, target.z);

        const col = new THREE.Color(target.color || '#00e5ff');
        outerBeam.material.color.copy(col);
        groundRing.material.color.copy(col);
        floatingDiamond.material.color.copy(col);

        const pulse = 1 + 0.14 * Math.sin(animTime * 4.2);
        groundRing.scale.set(pulse, pulse, 1);
        outerBeam.material.opacity = 0.2 + 0.1 * Math.sin(animTime * 3.5);
        floatingDiamond.rotation.y += dt * 2.4;
        floatingDiamond.position.y = 6.2 + Math.sin(animTime * 3.2) * 0.8;
    }

    function dist2D(ax, az, bx, bz) {
        const dx = ax - bx;
        const dz = az - bz;
        return Math.sqrt(dx * dx + dz * dz);
    }

    function isNearRampList(px, pz, ramps) {
        for (let i = 0; i < ramps.length; i++) {
            if (dist2D(px, pz, ramps[i].x, ramps[i].z) < 34) {
                return true;
            }
        }
        return false;
    }

    function resetMissionState(playerState) {
        stage = 0;
        bountyProgress = 0;
        lastObservedCash = playerState ? playerState.cash : null;
    }

    function advanceMission(playerState) {
        missionIndex = (missionIndex + 1) % MISSIONS.length;
        resetMissionState(playerState);
    }

    window.GTAMissions = {
        init(scene) {
            sceneRef = scene;
            missionIndex = 0;
            stage = 0;
            bountyProgress = 0;
            lastObservedCash = null;
            pauseTimer = 0;
            animTime = 0;

            const safeKeys = ['harborPickup', 'downtownDrop', 'suburbsChopShop', 'airportApron', 'airportRunwayEnd', 'islandShore'];
            for (let i = 0; i < safeKeys.length; i++) {
                const wp = WAYPOINTS[safeKeys[i]];
                const snapped = snapToSafeSpot(wp.x, wp.z, 3.5);
                wp.x = snapped.x;
                wp.z = snapped.z;
            }

            if (beaconGroup && sceneRef) {
                sceneRef.remove(beaconGroup);
            }
            createBeacon(scene);
        },

        selectNextMission(playerState) {
            advanceMission(playerState);
            pauseTimer = 0;
            return MISSIONS[missionIndex].title;
        },

        getCurrentMissionIndex() {
            return missionIndex;
        },

        update(dt, playerState, currentVehicle) {
            const m = MISSIONS[missionIndex];
            let desc = '';
            let target = null;
            let cashReward = 0;
            let completedText = '';

            if (lastObservedCash === null && playerState) {
                lastObservedCash = playerState.cash;
            }

            if (pauseTimer > 0) {
                pauseTimer = Math.max(0, pauseTimer - dt);
                updateBeaconVisual(null, dt);
                return {
                    missionTitle: m.title,
                    missionDesc: 'Mission Passed! Preparing next contract...',
                    target: null,
                    cashReward: 0,
                    completedText: ''
                };
            }

            const px = playerState ? playerState.x : 0;
            const py = playerState ? playerState.y : 0;
            const pz = playerState ? playerState.z : 0;
            const speed = Math.abs(playerState ? playerState.speed : 0);

            if (m.id === 'harbor_heist') {
                if (stage === 0) {
                    target = WAYPOINTS.harborPickup;
                    desc = 'Drive to the Harbor Docks pickup beacon and grab the package.';
                    if (dist2D(px, pz, target.x, target.z) < 6.5) {
                        stage = 1;
                    }
                } else {
                    target = WAYPOINTS.downtownDrop;
                    desc = 'Deliver the package to the Downtown Neon drop-off beacon!';
                    if (dist2D(px, pz, target.x, target.z) < 7.0) {
                        cashReward = m.reward;
                        completedText = `${m.title} Passed! +$${m.reward}`;
                    }
                }
            } else if (m.id === 'airport_jet_run') {
                if (stage === 0) {
                    target = WAYPOINTS.airportApron;
                    desc = 'Head to Horizon International Airport terminal apron (SE).';
                    if (dist2D(px, pz, target.x, target.z) < 10.0) {
                        stage = 1;
                    }
                } else {
                    target = WAYPOINTS.airportRunwayEnd;
                    desc = 'Race or fly down the main runway to the east beacon!';
                    if (dist2D(px, pz, target.x, target.z) < 11.0) {
                        cashReward = m.reward;
                        completedText = `${m.title} Passed! +$${m.reward}`;
                    }
                }
            } else if (m.id === 'grand_theft_sports') {
                const inFastCar = !!(currentVehicle && (currentVehicle.type === 'sports' || currentVehicle.type === 'muscle'));
                if (stage === 0) {
                    desc = 'Steal a Sports or Muscle car anywhere in the city.';
                    if (inFastCar) {
                        stage = 1;
                    }
                } else {
                    target = WAYPOINTS.suburbsChopShop;
                    if (!inFastCar) {
                        desc = 'Get back into a Sports or Muscle car and head to the Palm Suburbs chop-shop!';
                    } else {
                        desc = 'Bring the stolen ride to the Palm Suburbs chop-shop beacon!';
                        if (dist2D(px, pz, target.x, target.z) < 7.5) {
                            cashReward = m.reward;
                            completedText = `${m.title} Passed! +$${m.reward}`;
                        }
                    }
                }
            } else if (m.id === 'island_boat_express') {
                target = WAYPOINTS.islandShore;
                desc = 'Cross the ocean by speedboat, bridge, or helicopter to Tropical Cove Island!';
                if (dist2D(px, pz, target.x, target.z) < 14.0) {
                    cashReward = m.reward;
                    completedText = `${m.title} Passed! +$${m.reward}`;
                }
            } else if (m.id === 'heat_escape') {
                const wanted = playerState ? playerState.wanted : 0;
                if (stage === 0) {
                    desc = `Reach 2+ Wanted Stars by causing chaos (${wanted}/2 stars).`;
                    if (wanted >= 2) {
                        stage = 1;
                    }
                } else {
                    desc = `Evade the police and survive until your Wanted Level clears! (${wanted} stars)`;
                    if (wanted === 0) {
                        cashReward = m.reward;
                        completedText = `${m.title} Passed! +$${m.reward}`;
                    }
                }
            } else if (m.id === 'desert_stunt_jump') {
                target = WAYPOINTS.desertRamp;
                const groundHere = (window.GTAWorld && typeof window.GTAWorld.getGroundHeight === 'function')
                    ? window.GTAWorld.getGroundHeight(px, pz)
                    : 0;
                const airborneHeight = py - groundHere;
                desc = 'Hit the Redrock Desert canyon stunt ramp at high speed!';
                if (isNearRampList(px, pz, DESERT_RAMPS) && (py > 2.0 || airborneHeight > 1.2) && speed > 13) {
                    cashReward = m.reward;
                    completedText = `${m.title} Passed! +$${m.reward}`;
                }
            } else if (m.id === 'stunt_park_air') {
                target = WAYPOINTS.stuntRamp;
                const groundHere = (window.GTAWorld && typeof window.GTAWorld.getGroundHeight === 'function')
                    ? window.GTAWorld.getGroundHeight(px, pz)
                    : 0;
                const airborneHeight = py - groundHere;
                desc = 'Hit any city, park, airport, or desert stunt ramp at high speed!';
                const onRamp = isNearRampList(px, pz, KNOWN_RAMPS);
                if ((onRamp && (py > 2.0 || airborneHeight > 1.2) && speed > 13) || (py > 3.2 && speed > 16)) {
                    cashReward = m.reward;
                    completedText = `${m.title} Passed! +$${m.reward}`;
                }
            } else if (m.id === 'city_bounty') {
                if (playerState && lastObservedCash !== null) {
                    const delta = playerState.cash - lastObservedCash;
                    if (delta > 0) {
                        bountyProgress += delta;
                    }
                    lastObservedCash = playerState.cash;
                }
                const shown = Math.min(300, Math.floor(bountyProgress));
                desc = `Earn $300 cash around the city ($${shown} / $300).`;
                if (bountyProgress >= 300) {
                    cashReward = m.reward;
                    completedText = `${m.title} Passed! +$${m.reward}`;
                }
            }

            if (cashReward > 0) {
                if (playerState) {
                    lastObservedCash = playerState.cash + cashReward;
                }
                advanceMission(playerState);
                pauseTimer = 0.1;
                updateBeaconVisual(null, dt);
                return {
                    missionTitle: m.title,
                    missionDesc: desc,
                    target: null,
                    cashReward,
                    completedText
                };
            }

            updateBeaconVisual(target, dt);

            return {
                missionTitle: m.title,
                missionDesc: desc,
                target: target ? { x: target.x, z: target.z, color: target.color } : null,
                cashReward: 0,
                completedText: ''
            };
        }
    };
})();
