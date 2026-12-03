/**
 * GTA Horizon - Vehicles System (window.GTAVehicles)
 * 6 detailed 3D vehicle classes, autonomous traffic AI, parked cars,
 * police pursuit AI, arcade-realistic player driving physics, drift smoke,
 * ramp launches, collision/ramming physics, and vehicle damage.
 */
(function () {
  "use strict";

  const VEHICLE_SPECS = {
    sports: {
      label: "Comet GT",
      halfW: 0.98,
      halfL: 2.18,
      height: 1.22,
      radius: 2.05,
      maxSpeed: 46,
      reverseSpeed: 15,
      accel: 29,
      brakeForce: 38,
      turnSpeed: 2.95,
      grip: 0.96,
      mass: 1.0,
      health: 105,
      colors: [0xe11d48, 0x06b6d4, 0xf97316, 0xf8fafc, 0x8b5cf6, 0xfacc15],
    },
    muscle: {
      label: "Sabre V8",
      halfW: 1.02,
      halfL: 2.28,
      height: 1.34,
      radius: 2.15,
      maxSpeed: 43,
      reverseSpeed: 14,
      accel: 26,
      brakeForce: 33,
      turnSpeed: 2.65,
      grip: 0.86,
      mass: 1.35,
      health: 130,
      colors: [0x1d4ed8, 0x27272a, 0xb91c1c, 0xeab308, 0x0f766e],
    },
    sedan: {
      label: "Horizon Sedan",
      halfW: 0.95,
      halfL: 2.15,
      height: 1.44,
      radius: 2.0,
      maxSpeed: 34,
      reverseSpeed: 12,
      accel: 19,
      brakeForce: 29,
      turnSpeed: 2.6,
      grip: 0.94,
      mass: 1.15,
      health: 110,
      colors: [0x94a3b8, 0x1e3a8a, 0x166534, 0x7f1d1d, 0x475569, 0xd6d3d1],
    },
    taxi: {
      label: "Metro Cab",
      halfW: 0.96,
      halfL: 2.18,
      height: 1.48,
      radius: 2.02,
      maxSpeed: 35,
      reverseSpeed: 12,
      accel: 20,
      brakeForce: 30,
      turnSpeed: 2.65,
      grip: 0.94,
      mass: 1.15,
      health: 115,
      colors: [0xf5b800],
    },
    truck: {
      label: "Bison Hauler",
      halfW: 1.08,
      halfL: 2.48,
      height: 1.78,
      radius: 2.32,
      maxSpeed: 31,
      reverseSpeed: 11,
      accel: 16,
      brakeForce: 26,
      turnSpeed: 2.25,
      grip: 0.9,
      mass: 1.8,
      health: 175,
      colors: [0x14532d, 0xc2410c, 0xe2e8f0, 0x1e40af, 0x78350f],
    },
    police: {
      label: "LSPD Cruiser",
      halfW: 0.98,
      halfL: 2.22,
      height: 1.46,
      radius: 2.08,
      maxSpeed: 42,
      reverseSpeed: 14,
      accel: 26,
      brakeForce: 35,
      turnSpeed: 2.85,
      grip: 0.96,
      mass: 1.32,
      health: 145,
      colors: [0x111827],
    },
    boat: {
      label: "Wave Runner",
      halfW: 1.15,
      halfL: 2.75,
      height: 1.25,
      radius: 2.35,
      maxSpeed: 38,
      reverseSpeed: 11,
      accel: 22,
      brakeForce: 26,
      turnSpeed: 2.55,
      grip: 0.8,
      mass: 1.5,
      health: 145,
      colors: [0x0ea5e9, 0xef4444, 0xf97316, 0x10b981],
    },
    helicopter: {
      label: "Skyline Maverick",
      halfW: 1.35,
      halfL: 3.15,
      height: 2.35,
      radius: 2.55,
      maxSpeed: 46,
      reverseSpeed: 18,
      accel: 26,
      brakeForce: 28,
      turnSpeed: 2.45,
      grip: 0.88,
      mass: 1.85,
      health: 180,
      colors: [0x1e293b, 0x0284c7, 0xb91c1c, 0x047857],
    },
  };

  let sceneRef = null;
  let vehicles = [];
  let nextVehicleId = 1;
  let roadNetwork = null;
  let particles = [];
  let particleGroup = null;
  let sharedGeometries = null;
  let frameCrashAccum = 0;
  let globalTime = 0;
  let honkCooldown = 0;
  const recentRammedPeds = new Map();

  function randRange(min, max) {
    return min + Math.random() * (max - min);
  }

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function safeGroundHeight(x, z) {
    if (window.GTAWorld && typeof window.GTAWorld.getGroundHeight === "function") {
      return window.GTAWorld.getGroundHeight(x, z);
    }
    return 0;
  }

  function getWorldBound() {
    if (window.GTAWorld && typeof window.GTAWorld.getMinimapData === "function") {
      const mm = window.GTAWorld.getMinimapData();
      if (mm && typeof mm.bounds === "number" && mm.bounds > 0) {
        return mm.bounds - 10;
      }
    }
    return 750;
  }

  function safeResolveCollision(x, z, radius, options) {
    if (window.GTAWorld && typeof window.GTAWorld.resolveCollision === "function") {
      return window.GTAWorld.resolveCollision(x, z, radius, options);
    }
    const lim = getWorldBound() - radius;
    let nx = x;
    let nz = z;
    let hit = false;
    if (nx < -lim) { nx = -lim; hit = true; }
    if (nx > lim) { nx = lim; hit = true; }
    if (nz < -lim) { nz = -lim; hit = true; }
    if (nz > lim) { nz = lim; hit = true; }
    return { x: nx, z: nz, hit };
  }

  function safeIsPointInWater(x, z) {
    if (window.GTAWorld && typeof window.GTAWorld.isPointInWater === "function") {
      return Boolean(window.GTAWorld.isPointInWater(x, z));
    }
    return x < -244 || z > 244;
  }

  function buildFallbackRoadNetwork() {
    const coords = [-225, -135, -45, 45, 135, 225];
    const lanes = [];
    const intersections = [];
    for (const c of coords) {
      lanes.push({ axis: "x", coord: c + 4, dir: 1, min: -310, max: 310 });
      lanes.push({ axis: "x", coord: c - 4, dir: -1, min: -310, max: 310 });
      lanes.push({ axis: "z", coord: c - 4, dir: 1, min: -310, max: 310 });
      lanes.push({ axis: "z", coord: c + 4, dir: -1, min: -310, max: 310 });
    }
    for (const cx of coords) {
      for (const cz of coords) {
        intersections.push({ x: cx, z: cz });
      }
    }
    return { lanes, intersections, sidewalkBounds: [] };
  }

  function getNetwork() {
    if (window.GTAWorld && typeof window.GTAWorld.getRoadNetwork === "function") {
      const net = window.GTAWorld.getRoadNetwork();
      if (net && Array.isArray(net.lanes) && net.lanes.length > 0) {
        roadNetwork = net;
        return roadNetwork;
      }
    }
    if (!roadNetwork) {
      roadNetwork = buildFallbackRoadNetwork();
    }
    return roadNetwork;
  }

  function createExtrudedProfile(points2D, width, bevel) {
    const shape = new THREE.Shape();
    shape.moveTo(points2D[0][0], points2D[0][1]);
    for (let i = 1; i < points2D.length; i++) {
      shape.lineTo(points2D[i][0], points2D[i][1]);
    }
    shape.closePath();
    const b = bevel !== undefined ? bevel : 0.05;
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: width,
      bevelEnabled: b > 0,
      bevelThickness: b,
      bevelSize: b * 0.85,
      bevelSegments: 2,
      curveSegments: 4,
    });
    geo.translate(0, 0, -width / 2);
    geo.rotateY(-Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  }

  function initSharedGeometries() {
    if (sharedGeometries) return;
    const tireGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.27, 20);
    tireGeo.rotateZ(Math.PI / 2);
    const tireSideGeo = new THREE.TorusGeometry(0.28, 0.085, 8, 20);
    tireSideGeo.rotateY(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.28, 16);
    rimGeo.rotateZ(Math.PI / 2);
    const brakeDiscGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.24, 14);
    brakeDiscGeo.rotateZ(Math.PI / 2);
    const spokeGeo = new THREE.BoxGeometry(0.295, 0.036, 0.2);

    const truckTireGeo = new THREE.CylinderGeometry(0.44, 0.44, 0.33, 20);
    truckTireGeo.rotateZ(Math.PI / 2);
    const truckSideGeo = new THREE.TorusGeometry(0.34, 0.105, 8, 20);
    truckSideGeo.rotateY(Math.PI / 2);
    const truckRimGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.34, 16);
    truckRimGeo.rotateZ(Math.PI / 2);

    const archGeo = new THREE.TorusGeometry(0.43, 0.06, 6, 12, Math.PI);
    archGeo.rotateY(Math.PI / 2);
    const truckArchGeo = new THREE.TorusGeometry(0.52, 0.075, 6, 12, Math.PI);
    truckArchGeo.rotateY(Math.PI / 2);

    const particleGeo = new THREE.SphereGeometry(0.35, 7, 6);

    sharedGeometries = {
      tireGeo,
      tireSideGeo,
      rimGeo,
      brakeDiscGeo,
      spokeGeo,
      truckTireGeo,
      truckSideGeo,
      truckRimGeo,
      archGeo,
      truckArchGeo,
      particleGeo,
      carProfiles: {},
    };
  }

  function createWheelAssembly(isTruck, withCaliper) {
    const pivot = new THREE.Group();
    const spinGroup = new THREE.Group();

    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x151518,
      roughness: 0.88,
      metalness: 0.08,
    });
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.18,
      metalness: 0.92,
    });
    const spokeMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.22,
      metalness: 0.88,
    });
    const discMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.45,
      metalness: 0.75,
    });

    const tire = new THREE.Mesh(
      isTruck ? sharedGeometries.truckTireGeo : sharedGeometries.tireGeo,
      tireMat
    );
    tire.castShadow = true;

    const sidewall = new THREE.Mesh(
      isTruck ? sharedGeometries.truckSideGeo : sharedGeometries.tireSideGeo,
      tireMat
    );

    const rim = new THREE.Mesh(
      isTruck ? sharedGeometries.truckRimGeo : sharedGeometries.rimGeo,
      rimMat
    );

    const disc = new THREE.Mesh(sharedGeometries.brakeDiscGeo, discMat);
    spinGroup.add(tire, sidewall, rim, disc);

    // 5-spoke alloy rim
    for (let i = 0; i < 5; i++) {
      const spoke = new THREE.Mesh(sharedGeometries.spokeGeo, spokeMat);
      spoke.rotation.x = (i * Math.PI) / 5;
      if (isTruck) spoke.scale.set(1.18, 1.15, 1.15);
      spinGroup.add(spoke);
    }

    if (withCaliper) {
      const caliper = new THREE.Mesh(
        new THREE.BoxGeometry(0.27, 0.11, 0.11),
        new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.3, metalness: 0.5 })
      );
      caliper.position.set(0, 0.07, -0.09);
      pivot.add(caliper);
    }

    pivot.add(spinGroup);
    return { pivot, spinGroup };
  }

  function buildBoatMesh(colorHex) {
    const spec = VEHICLE_SPECS.boat;
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    const hullMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.18,
      metalness: 0.25,
    });
    const paintMat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: 0.2,
      metalness: 0.48,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.65,
      metalness: 0.25,
    });
    const leatherMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.72,
      metalness: 0.1,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.14,
      metalness: 0.94,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x0b1628,
      roughness: 0.08,
      metalness: 0.74,
      transparent: true,
      opacity: 0.72,
    });

    const w = spec.halfW * 2;
    const l = spec.halfL * 2;

    // Sculpted V-hull side profile + flared bow
    if (!sharedGeometries.boatHullGeo) {
      sharedGeometries.boatHullGeo = createExtrudedProfile(
        [
          [-l * 0.48, 0.08],
          [l * 0.18, 0.04],
          [l * 0.44, 0.28],
          [l * 0.52, 0.66],
          [l * 0.15, 0.7],
          [-l * 0.48, 0.64],
        ],
        w * 0.86,
        0.06
      );
    }
    const hullMesh = new THREE.Mesh(sharedGeometries.boatHullGeo, hullMat);
    hullMesh.castShadow = true;
    bodyGroup.add(hullMesh);

    // Tapered bow cone fairing (+Z)
    const bowGeo = new THREE.ConeGeometry(w * 0.5, l * 0.32, 6);
    bowGeo.rotateX(Math.PI / 2);
    bowGeo.scale(1.0, 0.44, 1.0);
    const bow = new THREE.Mesh(bowGeo, hullMat);
    bow.position.set(0, 0.46, l * 0.39);
    bow.castShadow = true;
    bodyGroup.add(bow);

    // Racing hull sheer stripe & foredeck accent
    const sideStripe = new THREE.Mesh(new THREE.BoxGeometry(w * 0.98, 0.11, l * 0.68), paintMat);
    sideStripe.position.set(0, 0.52, -0.2);
    bodyGroup.add(sideStripe);

    const bowStripe = new THREE.Mesh(new THREE.BoxGeometry(w * 0.34, 0.06, l * 0.36), paintMat);
    bowStripe.position.set(0, 0.71, l * 0.24);
    bowStripe.rotation.x = 0.05;
    bodyGroup.add(bowStripe);

    // Recessed cockpit deck & bolsters
    const cockpit = new THREE.Mesh(new THREE.BoxGeometry(w * 0.74, 0.12, l * 0.42), trimMat);
    cockpit.position.set(0, 0.68, -0.52);
    bodyGroup.add(cockpit);

    // Helm console + steering wheel
    const consoleBox = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.36, 0.42), trimMat);
    consoleBox.position.set(-0.34, 0.82, 0.16);
    bodyGroup.add(consoleBox);
    const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.025, 6, 14), chromeMat);
    wheelRing.position.set(-0.34, 0.96, -0.06);
    wheelRing.rotation.x = 0.35;
    bodyGroup.add(wheelRing);

    // Twin bolstered sport seats + rear bench
    for (const sx of [-0.38, 0.38]) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.44, 0.44), leatherMat);
      seat.position.set(sx, 0.86, -0.45);
      bodyGroup.add(seat);
      const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.14), paintMat);
      headrest.position.set(sx, 1.14, -0.6);
      bodyGroup.add(headrest);
    }
    const bench = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, 0.3, 0.42), leatherMat);
    bench.position.set(0, 0.8, -l * 0.34);
    bodyGroup.add(bench);

    // Curved tinted wrap-around windshield (center + swept side wings)
    const wsCenter = new THREE.Mesh(new THREE.BoxGeometry(w * 0.74, 0.36, 0.06), glassMat);
    wsCenter.position.set(0, 0.92, 0.42);
    wsCenter.rotation.x = -0.62;
    bodyGroup.add(wsCenter);
    for (const side of [-1, 1]) {
      const wsWing = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.32, 0.68), glassMat);
      wsWing.position.set(side * w * 0.38, 0.89, 0.1);
      wsWing.rotation.z = side * 0.34;
      bodyGroup.add(wsWing);
    }

    // Chrome bow grab rail
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.2, 8), chromeMat);
    rail.rotation.x = Math.PI / 2;
    rail.position.set(0, 0.78, l * 0.22);
    bodyGroup.add(rail);

    // Sculpted V6 outboard motor cowling + 3-blade prop at stern (-Z)
    const motorLower = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.68, 0.36), trimMat);
    motorLower.position.set(0, 0.42, -l * 0.51);
    bodyGroup.add(motorLower);
    const motorCowl = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.52, 0.56), paintMat);
    motorCowl.position.set(0, 0.86, -l * 0.52);
    motorCowl.castShadow = true;
    bodyGroup.add(motorCowl);
    const motorStripe = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.12, 0.48), chromeMat);
    motorStripe.position.set(0, 0.86, -l * 0.52);
    bodyGroup.add(motorStripe);

    const propGroup = new THREE.Group();
    propGroup.position.set(0, 0.12, -l * 0.58);
    for (let i = 0; i < 3; i++) {
      const bWrap = new THREE.Group();
      bWrap.rotation.z = (i * Math.PI * 2) / 3;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, 0.03), chromeMat);
      blade.position.y = 0.12;
      bWrap.add(blade);
      propGroup.add(bWrap);
    }
    bodyGroup.add(propGroup);

    // Port (red) & Starboard (green) nav lights
    const portLight = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.08, 0.2),
      new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 1.6 })
    );
    portLight.position.set(w * 0.44, 0.74, 0.68);
    const starLight = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.08, 0.2),
      new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 1.6 })
    );
    starLight.position.set(-w * 0.44, 0.74, 0.68);
    bodyGroup.add(portLight, starLight);

    return {
      root,
      bodyGroup,
      paintMat,
      propGroup,
      frontPivots: [],
      wheelSpins: [],
      wheelRadius: 0.4,
    };
  }

  function buildHelicopterMesh(colorHex) {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    const paintMat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: 0.22,
      metalness: 0.52,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.65,
      metalness: 0.28,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.16,
      metalness: 0.92,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x0b1628,
      roughness: 0.08,
      metalness: 0.74,
      transparent: true,
      opacity: 0.68,
    });

    // Twin tubular landing skids + upturned toe tips + cross-struts
    for (const sx of [-0.96, 0.96]) {
      const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 3.6, 10), chromeMat);
      skid.rotation.x = Math.PI / 2;
      skid.position.set(sx, 0.08, 0.15);
      bodyGroup.add(skid);
      const toeTip = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.45, 8), chromeMat);
      toeTip.rotation.x = Math.PI / 3;
      toeTip.position.set(sx, 0.18, 2.08);
      bodyGroup.add(toeTip);
      for (const sz of [-0.75, 0.95]) {
        const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.66, 8), trimMat);
        strut.position.set(sx * 0.82, 0.36, sz);
        strut.rotation.z = sx > 0 ? 0.36 : -0.36;
        bodyGroup.add(strut);
      }
    }

    // Rounded sculpted fuselage (central pod + rounded ellipsoid nose)
    if (!sharedGeometries.heliPodGeo) {
      sharedGeometries.heliPodGeo = createExtrudedProfile(
        [
          [-1.55, 0.62],
          [0.95, 0.54],
          [1.95, 0.78],
          [1.65, 1.48],
          [0.45, 1.84],
          [-0.95, 1.82],
          [-1.65, 1.44],
        ],
        1.48,
        0.18
      );
    }
    const fuselagePod = new THREE.Mesh(sharedGeometries.heliPodGeo, paintMat);
    fuselagePod.castShadow = true;
    bodyGroup.add(fuselagePod);

    // Tapered aerodynamic nose cone + bubble glass cockpit canopy
    const noseGeo = new THREE.SphereGeometry(0.86, 18, 12);
    noseGeo.scale(0.95, 0.76, 1.45);
    const nose = new THREE.Mesh(noseGeo, paintMat);
    nose.position.set(0, 1.05, 1.25);
    nose.castShadow = true;
    bodyGroup.add(nose);

    const canopyGeo = new THREE.SphereGeometry(0.82, 18, 12);
    canopyGeo.scale(0.92, 0.74, 1.22);
    const canopy = new THREE.Mesh(canopyGeo, glassMat);
    canopy.position.set(0, 1.32, 1.28);
    bodyGroup.add(canopy);

    // Side cabin windows
    for (const sx of [-0.88, 0.88]) {
      const sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.48, 1.1), glassMat);
      sideWin.position.set(sx, 1.32, 0.15);
      bodyGroup.add(sideWin);
    }

    // Accent racing stripe
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(1.78, 0.14, 2.5),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.3 })
    );
    stripe.position.set(0, 0.94, -0.1);
    bodyGroup.add(stripe);

    // Searchlight on nose
    const searchLight = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xfef9c3, emissive: 0xfef08a, emissiveIntensity: 1.5 })
    );
    searchLight.position.set(0, 0.68, 2.18);
    bodyGroup.add(searchLight);

    // Twin turbine exhaust nacelles on top
    const cowl = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.52, 1.8, 12), trimMat);
    cowl.rotation.x = Math.PI / 2;
    cowl.position.set(0, 1.86, -0.2);
    bodyGroup.add(cowl);
    for (const sx of [-0.28, 0.28]) {
      const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.45, 10), chromeMat);
      exhaust.rotation.x = Math.PI / 2;
      exhaust.position.set(sx, 1.88, -1.15);
      bodyGroup.add(exhaust);
    }

    // Tapered tail boom (-Z)
    const tailBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.32, 3.35, 10), paintMat);
    tailBoom.rotation.x = Math.PI / 2;
    tailBoom.position.set(0, 1.32, -2.85);
    tailBoom.castShadow = true;
    bodyGroup.add(tailBoom);

    const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.08, 0.68), paintMat);
    tailFin.position.set(0, 1.72, -4.32);
    tailFin.rotation.x = -0.28;
    bodyGroup.add(tailFin);

    const hStab = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.07, 0.38), trimMat);
    hStab.position.set(0, 1.32, -3.55);
    bodyGroup.add(hStab);

    // Flashing anti-collision beacon on tail
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xff2222,
      emissiveIntensity: 0.4,
    });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), beaconMat);
    beacon.position.set(0, 2.26, -4.42);
    bodyGroup.add(beacon);

    // Rotor mast + swashplate + 4-blade main rotor + spinning rotor blur disc
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.48, 10), chromeMat);
    mast.position.set(0, 2.22, 0.05);
    bodyGroup.add(mast);

    const mainRotorGroup = new THREE.Group();
    mainRotorGroup.position.set(0, 2.46, 0.05);
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x27272a, roughness: 0.38, metalness: 0.45 });
    const rotorHub = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.14, 12), chromeMat);
    mainRotorGroup.add(rotorHub);
    for (let i = 0; i < 4; i++) {
      const bladeWrap = new THREE.Group();
      bladeWrap.rotation.y = (i * Math.PI) / 2;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.038, 3.65), bladeMat);
      blade.position.z = 1.9;
      const tip = new THREE.Mesh(
        new THREE.BoxGeometry(0.23, 0.042, 0.34),
        new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35 })
      );
      tip.position.z = 3.56;
      bladeWrap.add(blade, tip);
      mainRotorGroup.add(bladeWrap);
    }

    const rotorDiscMat = new THREE.MeshBasicMaterial({
      color: 0x1e293b,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const rotorDisc = new THREE.Mesh(new THREE.CircleGeometry(3.75, 28), rotorDiscMat);
    rotorDisc.rotation.x = -Math.PI / 2;
    rotorDisc.position.y = 0.03;
    mainRotorGroup.add(rotorDisc);
    bodyGroup.add(mainRotorGroup);

    // Tail rotor
    const tailRotorGroup = new THREE.Group();
    tailRotorGroup.position.set(0.18, 1.62, -4.32);
    const tBladeA = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.96, 0.11), bladeMat);
    const tBladeB = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.11, 0.96), bladeMat);
    tailRotorGroup.add(tBladeA, tBladeB);
    bodyGroup.add(tailRotorGroup);

    return {
      root,
      bodyGroup,
      paintMat,
      mainRotorGroup,
      tailRotorGroup,
      rotorDiscMat,
      beaconMat,
      frontPivots: [],
      wheelSpins: [],
      wheelRadius: 0.4,
    };
  }

  function buildVehicleMesh(type, colorHex) {
    initSharedGeometries();
    if (type === "boat") return buildBoatMesh(colorHex);
    if (type === "helicopter") return buildHelicopterMesh(colorHex);
    const spec = VEHICLE_SPECS[type];
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    const paintMat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: 0.22,
      metalness: 0.45,
      envMapIntensity: 1.35,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x16161a,
      roughness: 0.72,
      metalness: 0.22,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.14,
      metalness: 0.94,
      envMapIntensity: 1.5,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x0b1628,
      roughness: 0.08,
      metalness: 0.72,
      envMapIntensity: 1.6,
      transparent: true,
      opacity: 0.76,
    });
    const interiorMat = new THREE.MeshStandardMaterial({
      color: 0x1f242d,
      roughness: 0.88,
    });
    const headlightMat = new THREE.MeshStandardMaterial({
      color: 0xfef9c3,
      emissive: 0xfef08a,
      emissiveIntensity: 1.15,
      roughness: 0.15,
    });
    const brakeMatL = new THREE.MeshStandardMaterial({
      color: 0x991b1b,
      emissive: 0xef4444,
      emissiveIntensity: 0.4,
      roughness: 0.2,
    });
    const brakeMatR = brakeMatL.clone();

    const w = spec.halfW * 2;
    const l = spec.halfL * 2;
    const isTruck = type === "truck";
    const wheelRadius = isTruck ? 0.44 : 0.36;
    const chassisBottom = isTruck ? 0.42 : 0.26;
    const wheelX = spec.halfW - 0.05;
    const frontZ = spec.halfL * 0.62;
    const rearZ = -spec.halfL * 0.62;

    // Underbody chassis pan
    const under = new THREE.Mesh(
      new THREE.BoxGeometry(w * 0.86, 0.12, l * 0.9),
      trimMat
    );
    under.position.y = chassisBottom;
    bodyGroup.add(under);

    // Helper: sculpted wheel-well fender arches & dark wells
    const archGeo = isTruck ? sharedGeometries.truckArchGeo : sharedGeometries.archGeo;
    for (const wz of [frontZ, rearZ]) {
      for (const sx of [-1, 1]) {
        const arch = new THREE.Mesh(archGeo, trimMat);
        arch.position.set(sx * (spec.halfW - 0.04), wheelRadius, wz);
        bodyGroup.add(arch);
      }
    }

    // Helper: aerodynamic side mirrors
    const mirrorY = chassisBottom + (isTruck ? 0.84 : 0.62);
    const mirrorZ = isTruck ? l * 0.2 : l * 0.12;
    for (const sx of [-1, 1]) {
      const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.04, 0.05), trimMat);
      stalk.position.set(sx * (spec.halfW + 0.03), mirrorY, mirrorZ);
      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.11), paintMat);
      housing.position.set(sx * (spec.halfW + 0.09), mirrorY + 0.02, mirrorZ - 0.02);
      bodyGroup.add(stalk, housing);
    }

    // Helper: dual chrome exhaust tips
    const addExhausts = (spreadX, yOff) => {
      for (const sx of [-spreadX, spreadX]) {
        const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.22, 10), chromeMat);
        tip.rotation.x = Math.PI / 2;
        tip.position.set(sx, chassisBottom + yOff, -l * 0.495);
        bodyGroup.add(tip);
      }
    };

    let redLightMat = null;
    let blueLightMat = null;
    let redGlow = null;
    let blueGlow = null;

    if (type === "sports") {
      // Sculpted aerodynamic supercar profile
      if (!sharedGeometries.carProfiles.sports) {
        sharedGeometries.carProfiles.sports = createExtrudedProfile(
          [
            [-l * 0.48, chassisBottom + 0.08],
            [l * 0.48, chassisBottom + 0.04],
            [l * 0.5, chassisBottom + 0.26],
            [l * 0.34, chassisBottom + 0.4],
            [l * 0.14, chassisBottom + 0.48],
            [-l * 0.04, chassisBottom + 0.86],
            [-l * 0.24, chassisBottom + 0.86],
            [-l * 0.44, chassisBottom + 0.54],
            [-l * 0.49, chassisBottom + 0.46],
          ],
          w * 0.88,
          0.06
        );
      }
      const bodyMesh = new THREE.Mesh(sharedGeometries.carProfiles.sports, paintMat);
      bodyMesh.castShadow = true;
      bodyGroup.add(bodyMesh);

      // Sloped wrap-around windshield & side windows
      const ws = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 0.05, 0.62), glassMat);
      ws.position.set(0, chassisBottom + 0.68, l * 0.06);
      ws.rotation.x = -0.68;
      bodyGroup.add(ws);
      const rw = new THREE.Mesh(new THREE.BoxGeometry(w * 0.76, 0.05, 0.58), glassMat);
      rw.position.set(0, chassisBottom + 0.7, -l * 0.33);
      rw.rotation.x = 0.56;
      bodyGroup.add(rw);
      for (const sx of [-w * 0.445, w * 0.445]) {
        const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.26, l * 0.34), glassMat);
        sideGlass.position.set(sx, chassisBottom + 0.64, -l * 0.14);
        bodyGroup.add(sideGlass);
      }

      // Twin racing stripes
      const stripeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.25, metalness: 0.2 });
      for (const sx of [-0.17, 0.17]) {
        const hoodStripe = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, l * 0.32), stripeMat);
        hoodStripe.position.set(sx, chassisBottom + 0.46, l * 0.28);
        hoodStripe.rotation.x = 0.24;
        const roofStripe = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, l * 0.22), stripeMat);
        roofStripe.position.set(sx, chassisBottom + 0.91, -l * 0.14);
        bodyGroup.add(hoodStripe, roofStripe);
      }

      // Side intake scoops & carbon front splitter / rear diffuser
      for (const sx of [-w * 0.48, w * 0.48]) {
        const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.62), trimMat);
        scoop.position.set(sx, chassisBottom + 0.26, -0.18);
        bodyGroup.add(scoop);
      }
      const splitter = new THREE.Mesh(new THREE.BoxGeometry(w * 1.0, 0.06, 0.26), trimMat);
      splitter.position.set(0, chassisBottom + 0.03, l * 0.48);
      const diffuser = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, 0.1, 0.2), trimMat);
      diffuser.position.set(0, chassisBottom + 0.06, -l * 0.48);
      bodyGroup.add(splitter, diffuser);

      // GT Rear Wing Spoiler
      const wing = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, 0.055, 0.34), trimMat);
      wing.position.set(0, chassisBottom + 0.74, -l * 0.44);
      wing.rotation.x = -0.12;
      wing.castShadow = true;
      bodyGroup.add(wing);
      for (const sx of [-0.52, 0.52]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.24, 0.14), trimMat);
        strut.position.set(sx, chassisBottom + 0.6, -l * 0.43);
        bodyGroup.add(strut);
      }
      addExhausts(0.42, 0.08);
    } else if (type === "muscle") {
      // Aggressive sculpted muscle car silhouette
      if (!sharedGeometries.carProfiles.muscle) {
        sharedGeometries.carProfiles.muscle = createExtrudedProfile(
          [
            [-l * 0.48, chassisBottom + 0.1],
            [l * 0.48, chassisBottom + 0.1],
            [l * 0.49, chassisBottom + 0.46],
            [l * 0.12, chassisBottom + 0.54],
            [-l * 0.03, chassisBottom + 0.96],
            [-l * 0.28, chassisBottom + 0.96],
            [-l * 0.44, chassisBottom + 0.6],
            [-l * 0.49, chassisBottom + 0.56],
          ],
          w * 0.9,
          0.055
        );
      }
      const bodyMesh = new THREE.Mesh(sharedGeometries.carProfiles.muscle, paintMat);
      bodyMesh.castShadow = true;
      bodyGroup.add(bodyMesh);

      // Sloped windshield, rear window & side glass
      const ws = new THREE.Mesh(new THREE.BoxGeometry(w * 0.8, 0.05, 0.54), glassMat);
      ws.position.set(0, chassisBottom + 0.76, l * 0.04);
      ws.rotation.x = -0.78;
      const rw = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 0.05, 0.5), glassMat);
      rw.position.set(0, chassisBottom + 0.78, -l * 0.36);
      rw.rotation.x = 0.66;
      bodyGroup.add(ws, rw);
      for (const sx of [-w * 0.46, w * 0.46]) {
        const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.28, l * 0.36), glassMat);
        sideGlass.position.set(sx, chassisBottom + 0.72, -l * 0.16);
        bodyGroup.add(sideGlass);
      }

      // Chrome supercharger blower + red butterfly intake on hood
      const blower = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.22, 0.58), chromeMat);
      blower.position.set(0, chassisBottom + 0.6, l * 0.26);
      const intake = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 0.1, 0.12),
        new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35 })
      );
      intake.position.set(0, chassisBottom + 0.64, l * 0.41);
      bodyGroup.add(blower, intake);

      // Ducktail spoiler & chrome bumpers
      const ducktail = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, 0.15, 0.14), trimMat);
      ducktail.position.set(0, chassisBottom + 0.63, -l * 0.46);
      ducktail.rotation.x = 0.3;
      bodyGroup.add(ducktail);

      for (const bz of [l * 0.49, -l * 0.49]) {
        const bumper = new THREE.Mesh(new THREE.BoxGeometry(w * 1.0, 0.14, 0.14), chromeMat);
        bumper.position.set(0, chassisBottom + 0.14, bz);
        bodyGroup.add(bumper);
      }
      addExhausts(0.46, 0.1);
    } else if (type === "truck") {
      // Sculpted pickup cab + open cargo bed
      if (!sharedGeometries.carProfiles.truckCab) {
        sharedGeometries.carProfiles.truckCab = createExtrudedProfile(
          [
            [-l * 0.06, chassisBottom + 0.08],
            [l * 0.48, chassisBottom + 0.08],
            [l * 0.49, chassisBottom + 0.6],
            [l * 0.24, chassisBottom + 0.68],
            [l * 0.15, chassisBottom + 1.18],
            [-l * 0.06, chassisBottom + 1.18],
          ],
          w * 0.9,
          0.055
        );
      }
      const cabMesh = new THREE.Mesh(sharedGeometries.carProfiles.truckCab, paintMat);
      cabMesh.castShadow = true;
      bodyGroup.add(cabMesh);

      const ws = new THREE.Mesh(new THREE.BoxGeometry(w * 0.84, 0.05, 0.56), glassMat);
      ws.position.set(0, chassisBottom + 0.94, l * 0.19);
      ws.rotation.x = -1.05;
      const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(w * 0.82, 0.4, 0.05), glassMat);
      rearGlass.position.set(0, chassisBottom + 0.94, -l * 0.065);
      bodyGroup.add(ws, rearGlass);
      for (const sx of [-w * 0.46, w * 0.46]) {
        const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.38, l * 0.22), glassMat);
        sideGlass.position.set(sx, chassisBottom + 0.92, l * 0.06);
        bodyGroup.add(sideGlass);
      }

      // Open cargo bed floor, side rails & tailgate
      const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(w * 0.94, 0.2, l * 0.44), trimMat);
      bedFloor.position.set(0, chassisBottom + 0.22, -l * 0.27);
      bodyGroup.add(bedFloor);
      for (const sx of [-w * 0.44, w * 0.44]) {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.48, l * 0.44), paintMat);
        wall.position.set(sx, chassisBottom + 0.44, -l * 0.27);
        wall.castShadow = true;
        bodyGroup.add(wall);
      }
      const tailgate = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, 0.48, 0.14), paintMat);
      tailgate.position.set(0, chassisBottom + 0.44, -l * 0.48);
      bodyGroup.add(tailgate);

      // Chrome bull-bar + rollbar with roof rally lamps
      const bullbar = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, 0.34, 0.15), chromeMat);
      bullbar.position.set(0, chassisBottom + 0.22, l * 0.51);
      bodyGroup.add(bullbar);

      const rollbarTop = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, w * 0.8, 8), trimMat);
      rollbarTop.rotation.z = Math.PI / 2;
      rollbarTop.position.set(0, chassisBottom + 1.15, -l * 0.09);
      bodyGroup.add(rollbarTop);
      for (const sx of [-w * 0.38, w * 0.38]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.55, 8), trimMat);
        leg.position.set(sx, chassisBottom + 0.88, -l * 0.09);
        bodyGroup.add(leg);
      }
      addExhausts(0.52, 0.12);
    } else {
      // Sculpted Sedan / Taxi / Police Interceptor silhouette
      const isPolice = type === "police";
      const isTaxi = type === "taxi";

      if (!sharedGeometries.carProfiles.sedan) {
        sharedGeometries.carProfiles.sedan = createExtrudedProfile(
          [
            [-l * 0.48, chassisBottom + 0.1],
            [l * 0.48, chassisBottom + 0.08],
            [l * 0.49, chassisBottom + 0.38],
            [l * 0.18, chassisBottom + 0.52],
            [l * 0.02, chassisBottom + 0.96],
            [-l * 0.24, chassisBottom + 0.96],
            [-l * 0.4, chassisBottom + 0.54],
            [-l * 0.49, chassisBottom + 0.48],
          ],
          w * 0.88,
          0.055
        );
      }
      const bodyMesh = new THREE.Mesh(sharedGeometries.carProfiles.sedan, paintMat);
      bodyMesh.castShadow = true;
      bodyGroup.add(bodyMesh);

      // Sloped windshield, rear window & side cabin windows
      const ws = new THREE.Mesh(new THREE.BoxGeometry(w * 0.8, 0.05, 0.56), glassMat);
      ws.position.set(0, chassisBottom + 0.74, l * 0.1);
      ws.rotation.x = -0.78;
      const rw = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 0.05, 0.52), glassMat);
      rw.position.set(0, chassisBottom + 0.75, -l * 0.32);
      rw.rotation.x = 0.68;
      bodyGroup.add(ws, rw);
      for (const sx of [-w * 0.45, w * 0.45]) {
        const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.3, l * 0.36), glassMat);
        sideGlass.position.set(sx, chassisBottom + 0.71, -l * 0.11);
        bodyGroup.add(sideGlass);
      }

      if (isPolice) {
        const whiteMat = new THREE.MeshStandardMaterial({
          color: 0xf8fafc,
          roughness: 0.24,
          metalness: 0.28,
        });
        const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, 0.42, l * 0.4), whiteMat);
        doorPanel.position.set(0, chassisBottom + 0.28, -0.05);
        bodyGroup.add(doorPanel);

        const copRoof = new THREE.Mesh(new THREE.BoxGeometry(w * 0.82, 0.06, l * 0.26), whiteMat);
        copRoof.position.set(0, chassisBottom + 0.99, -l * 0.11);
        bodyGroup.add(copRoof);

        // Tactical push-bar
        const pushBar = new THREE.Mesh(new THREE.BoxGeometry(w * 0.68, 0.32, 0.16), trimMat);
        pushBar.position.set(0, chassisBottom + 0.24, l * 0.51);
        bodyGroup.add(pushBar);

        // Low-profile V-shaped LED lightbar
        const barBase = new THREE.Mesh(new THREE.BoxGeometry(w * 0.68, 0.06, 0.24), trimMat);
        barBase.position.set(0, chassisBottom + 1.04, -0.1);
        bodyGroup.add(barBase);

        redLightMat = new THREE.MeshStandardMaterial({
          color: 0xef4444,
          emissive: 0xff1122,
          emissiveIntensity: 0.35,
          roughness: 0.12,
        });
        blueLightMat = new THREE.MeshStandardMaterial({
          color: 0x3b82f6,
          emissive: 0x1d4ed8,
          emissiveIntensity: 0.35,
          roughness: 0.12,
        });

        const redPod = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.2), redLightMat);
        redPod.position.set(0.34, chassisBottom + 1.11, -0.1);
        const centerPod = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.2), chromeMat);
        centerPod.position.set(0, chassisBottom + 1.11, -0.1);
        const bluePod = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.2), blueLightMat);
        bluePod.position.set(-0.34, chassisBottom + 1.11, -0.1);

        const glowGeo = new THREE.SphereGeometry(0.44, 8, 6);
        redGlow = new THREE.Mesh(
          glowGeo,
          new THREE.MeshBasicMaterial({ color: 0xff2233, transparent: true, opacity: 0, depthWrite: false })
        );
        redGlow.position.copy(redPod.position);
        blueGlow = new THREE.Mesh(
          glowGeo,
          new THREE.MeshBasicMaterial({ color: 0x2288ff, transparent: true, opacity: 0, depthWrite: false })
        );
        blueGlow.position.copy(bluePod.position);
        bodyGroup.add(redPod, centerPod, bluePod, redGlow, blueGlow);
      }

      if (isTaxi) {
        for (let i = 0; i < 6; i++) {
          const sqMat = new THREE.MeshStandardMaterial({
            color: i % 2 === 0 ? 0x111827 : 0xf8fafc,
            roughness: 0.45,
          });
          for (const sx of [-w * 0.47, w * 0.47]) {
            const sq = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.11, 0.24), sqMat);
            sq.position.set(sx, chassisBottom + 0.32, -0.6 + i * 0.24);
            bodyGroup.add(sq);
          }
        }
        const taxiSignMat = new THREE.MeshStandardMaterial({
          color: 0xfef08a,
          emissive: 0xfacc15,
          emissiveIntensity: 1.0,
          roughness: 0.2,
        });
        const taxiSign = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.15, 0.24), taxiSignMat);
        taxiSign.position.set(0, chassisBottom + 1.08, -0.1);
        bodyGroup.add(taxiSign);
      }

      for (const bz of [l * 0.49, -l * 0.49]) {
        const bumper = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, 0.13, 0.12), trimMat);
        bumper.position.set(0, chassisBottom + 0.12, bz);
        bodyGroup.add(bumper);
      }
      addExhausts(0.42, 0.1);
    }

    // Interior headrest/seat silhouette
    const seat = new THREE.Mesh(new THREE.BoxGeometry(w * 0.56, 0.26, 0.42), interiorMat);
    seat.position.set(0, chassisBottom + 0.62, -0.15);
    bodyGroup.add(seat);

    // Front grille + chrome surround
    const grilleFrame = new THREE.Mesh(new THREE.BoxGeometry(w * 0.54, 0.2, 0.06), chromeMat);
    grilleFrame.position.set(0, chassisBottom + 0.24, l * 0.488);
    const grilleCore = new THREE.Mesh(new THREE.BoxGeometry(w * 0.48, 0.15, 0.07), trimMat);
    grilleCore.position.set(0, chassisBottom + 0.24, l * 0.49);
    bodyGroup.add(grilleFrame, grilleCore);

    // Glowing headlight lenses (front = +Z)
    const hlY = chassisBottom + (isTruck ? 0.42 : 0.3);
    const hlZ = l * 0.488;
    for (const sx of [-w * 0.34, w * 0.34]) {
      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.05), trimMat);
      housing.position.set(sx, hlY, hlZ - 0.01);
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.1, 0.06), headlightMat);
      hl.position.set(sx, hlY, hlZ);
      bodyGroup.add(housing, hl);
    }

    // Glowing brake light lenses (rear = -Z)
    const blZ = -l * 0.488;
    const blL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.06), brakeMatL);
    blL.position.set(w * 0.33, hlY + 0.05, blZ);
    const blR = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.06), brakeMatR);
    blR.position.set(-w * 0.33, hlY + 0.05, blZ);
    bodyGroup.add(blL, blR);

    // 4 Multi-Spoke Wheels with front steering pivots
    const withCaliper = type === "sports" || type === "muscle";
    const fl = createWheelAssembly(isTruck, withCaliper);
    fl.pivot.position.set(wheelX, wheelRadius, frontZ);
    const fr = createWheelAssembly(isTruck, withCaliper);
    fr.pivot.position.set(-wheelX, wheelRadius, frontZ);
    const rl = createWheelAssembly(isTruck, withCaliper);
    rl.pivot.position.set(wheelX, wheelRadius, rearZ);
    const rr = createWheelAssembly(isTruck, withCaliper);
    rr.pivot.position.set(-wheelX, wheelRadius, rearZ);

    root.add(fl.pivot, fr.pivot, rl.pivot, rr.pivot);

    return {
      root,
      bodyGroup,
      paintMat,
      brakeMatL,
      brakeMatR,
      redLightMat,
      blueLightMat,
      redGlow,
      blueGlow,
      wheelRadius,
      frontPivots: [fl.pivot, fr.pivot],
      wheelSpins: [fl.spinGroup, fr.spinGroup, rl.spinGroup, rr.spinGroup],
    };
  }

  function spawnParticle(x, y, z, vx, vy, vz, color, size, life, grow) {
    if (!particleGroup) return;
    if (particles.length >= 90) {
      const oldest = particles.shift();
      particleGroup.remove(oldest.mesh);
      oldest.mesh.material.dispose();
    }
    initSharedGeometries();
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(sharedGeometries.particleGeo, mat);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(size);
    particleGroup.add(mesh);
    particles.push({
      mesh,
      vx,
      vy,
      vz,
      age: 0,
      life,
      startSize: size,
      grow,
    });
  }

  function emitTireSmoke(v, intensity) {
    const sinY = Math.sin(v.yaw);
    const cosY = Math.cos(v.yaw);
    const rearDist = -v.halfL * 0.62;
    const sideDist = v.halfW * 0.85;
    for (const s of [-1, 1]) {
      if (Math.random() > intensity) continue;
      const wx = v.x + sinY * rearDist + cosY * sideDist * s;
      const wz = v.z + cosY * rearDist - sinY * sideDist * s;
      spawnParticle(
        wx + randRange(-0.15, 0.15),
        v.y + 0.18,
        wz + randRange(-0.15, 0.15),
        randRange(-0.8, 0.8),
        randRange(0.7, 1.8),
        randRange(-0.8, 0.8),
        0xd4d4d8,
        0.55,
        0.55,
        2.1
      );
    }
  }

  function emitBoatWake(v) {
    const sinY = Math.sin(v.yaw);
    const cosY = Math.cos(v.yaw);
    const sternDist = -v.halfL * 0.95;
    for (const s of [-0.55, 0, 0.55]) {
      if (Math.random() > 0.85) continue;
      const wx = v.x + sinY * sternDist + cosY * s;
      const wz = v.z + cosY * sternDist - sinY * s;
      spawnParticle(
        wx + randRange(-0.22, 0.22),
        Math.max(0.02, v.y + 0.08),
        wz + randRange(-0.22, 0.22),
        -sinY * 1.6 + randRange(-0.8, 0.8),
        randRange(0.2, 0.65),
        -cosY * 1.6 + randRange(-0.8, 0.8),
        0xf8fafc,
        0.58,
        0.72,
        2.8
      );
    }
    // Bow V-spray when planing fast
    if (Math.abs(v.speed) > 12) {
      const bowDist = v.halfL * 0.55;
      for (const s of [-0.85, 0.85]) {
        if (Math.random() > 0.55) continue;
        const bx = v.x + sinY * bowDist + cosY * s;
        const bz = v.z + cosY * bowDist - sinY * s;
        spawnParticle(
          bx,
          Math.max(0.06, v.y + 0.14),
          bz,
          cosY * s * 1.8,
          randRange(0.5, 1.3),
          -sinY * s * 1.8,
          0xe0f2fe,
          0.38,
          0.42,
          1.8
        );
      }
    }
  }

  function emitSparks(x, y, z, count) {
    for (let i = 0; i < count; i++) {
      spawnParticle(
        x + randRange(-0.3, 0.3),
        y + randRange(0.3, 0.9),
        z + randRange(-0.3, 0.3),
        randRange(-5, 5),
        randRange(2, 7),
        randRange(-5, 5),
        Math.random() > 0.4 ? 0xfbbf24 : 0xf97316,
        0.24,
        0.32,
        0.4
      );
    }
  }

  function emitExplosion(v) {
    for (let i = 0; i < 18; i++) {
      spawnParticle(
        v.x + randRange(-1.2, 1.2),
        v.y + randRange(0.4, 1.6),
        v.z + randRange(-1.2, 1.2),
        randRange(-6, 6),
        randRange(3, 11),
        randRange(-6, 6),
        i % 3 === 0 ? 0x27272a : i % 2 === 0 ? 0xf97316 : 0xfef08a,
        randRange(0.7, 1.4),
        randRange(0.55, 1.1),
        2.5
      );
    }
  }

  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        particleGroup.remove(p.mesh);
        p.mesh.material.dispose();
        particles.splice(i, 1);
        continue;
      }
      const t = p.age / p.life;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.vx *= Math.max(0, 1 - 2.2 * dt);
      p.vz *= Math.max(0, 1 - 2.2 * dt);
      p.mesh.scale.setScalar(p.startSize * (1 + t * p.grow));
      p.mesh.material.opacity = 0.72 * (1 - t);
    }
  }

  function laneToYaw(lane) {
    if (lane.axis === "x") {
      return lane.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    return lane.dir > 0 ? 0 : Math.PI;
  }

  function positionOnLane(lane, progress) {
    if (lane.axis === "x") {
      return { x: progress, z: lane.coord };
    }
    return { x: lane.coord, z: progress };
  }

  function createVehicle(type, x, z, yaw, options) {
    const spec = VEHICLE_SPECS[type] || VEHICLE_SPECS.sedan;
    const opts = options || {};
    const color = opts.color || pick(spec.colors);
    const parts = buildVehicleMesh(type, color);
    const isBoat = type === "boat";
    const isHelicopter = type === "helicopter";
    const y = opts.y !== undefined ? opts.y : isBoat ? -0.05 : safeGroundHeight(x, z);

    parts.root.position.set(x, y, z);
    parts.root.rotation.y = yaw;
    if (sceneRef) sceneRef.add(parts.root);

    const v = {
      id: nextVehicleId++,
      type,
      label: spec.label,
      x,
      y,
      z,
      vy: 0,
      vx: 0,
      vz: 0,
      yaw,
      speed: 0,
      steerAngle: 0,
      halfW: spec.halfW,
      halfL: spec.halfL,
      height: spec.height,
      radius: spec.radius,
      maxSpeed: spec.maxSpeed,
      reverseSpeed: spec.reverseSpeed,
      accel: spec.accel,
      brakeForce: spec.brakeForce,
      turnSpeed: spec.turnSpeed,
      grip: spec.grip,
      mass: spec.mass,
      health: spec.health,
      maxHealth: spec.health,
      occupied: false,
      isPolice: type === "police",
      isBoat,
      isHelicopter,
      rotorSpeed: 0,
      isTraffic: Boolean(opts.isTraffic),
      isParked: Boolean(opts.isParked),
      pursuit: Boolean(opts.pursuit),
      extraCop: Boolean(opts.extraCop),
      wrecked: false,
      wreckTimer: 0,
      lane: opts.lane || null,
      turnCooldown: 0,
      stuckTimer: 0,
      reverseTimer: 0,
      prevGroundY: y,
      rampLaunchVy: 0,
      braking: false,
      sirenActive: false,
      smokeTimer: 0,
      mesh: parts.root,
      _parts: parts,
    };

    vehicles.push(v);
    return v;
  }

  function spawnFleet() {
    const net = getNetwork();
    const lanes = net.lanes;
    const trafficTypes = ["sedan", "sedan", "taxi", "truck", "muscle", "sports", "police"];

    // 1. Spawn 24 autonomous traffic vehicles across all city & outer highway lanes
    const bnd = getWorldBound();
    const trafficCount = 24;
    for (let i = 0; i < trafficCount; i++) {
      const lane = lanes[i % lanes.length];
      const minP = (lane.min !== undefined ? lane.min : -bnd) + 25;
      const maxP = (lane.max !== undefined ? lane.max : bnd) - 25;
      let placed = false;
      for (let attempt = 0; attempt < 8; attempt++) {
        const prog = randRange(minP, maxP);
        const pos = positionOnLane(lane, prog);
        const res = safeResolveCollision(pos.x, pos.z, 2.2);
        if (res.hit) continue;
        let tooClose = false;
        for (const other of vehicles) {
          const dx = other.x - pos.x;
          const dz = other.z - pos.z;
          if (dx * dx + dz * dz < 196) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;
        const type = i === 0 || i === 14 ? "police" : i === 3 || i === 18 ? "sports" : i === 5 ? "taxi" : pick(trafficTypes);
        createVehicle(type, pos.x, pos.z, laneToYaw(lane), {
          isTraffic: true,
          lane,
        });
        placed = true;
        break;
      }
      if (!placed) {
        const pos = positionOnLane(lane, randRange(minP, maxP));
        const res = safeResolveCollision(pos.x, pos.z, 2.2);
        createVehicle(pick(trafficTypes), res.x, res.z, laneToYaw(lane), {
          isTraffic: true,
          lane,
        });
      }
    }

    // 2. Spawn parked cars ready to steal across city, Airport, Beach, Countryside & Desert
    const parkedSpots = [
      { type: "sports", x: 16, z: 18, yaw: Math.PI / 2 },
      { type: "muscle", x: -18, z: -26, yaw: 0 },
      { type: "taxi", x: 34, z: -16, yaw: -Math.PI / 2 },
      { type: "sedan", x: -56, z: 48, yaw: Math.PI },
      { type: "truck", x: 145, z: 32, yaw: 0 },
      { type: "sports", x: 120, z: -120, yaw: Math.PI / 2 },
      { type: "police", x: -115, z: -40, yaw: 0 },
      { type: "sedan", x: -145, z: 130, yaw: -Math.PI / 2 },
      // Outer expanded zones: Airport, Sunburst Beach, Redwood Canyon, Redrock Desert
      { type: "sports", x: 350, z: 320, yaw: Math.PI / 2 },
      { type: "truck", x: 455, z: 380, yaw: -Math.PI / 2 },
      { type: "muscle", x: -232, z: 95, yaw: 0 },
      { type: "truck", x: -110, z: -360, yaw: Math.PI },
      { type: "sedan", x: 95, z: -440, yaw: Math.PI / 2 },
      { type: "muscle", x: 420, z: -120, yaw: 0 },
    ];

    for (const spot of parkedSpots) {
      let px = spot.x;
      let pz = spot.z;
      const res = safeResolveCollision(px, pz, 2.2);
      px = res.x;
      pz = res.z;
      // Nudge away if overlapping existing vehicle
      for (const other of vehicles) {
        const dx = px - other.x;
        const dz = pz - other.z;
        if (dx * dx + dz * dz < 36) {
          px += 8;
        }
      }
      const res2 = safeResolveCollision(px, pz, 2.2);
      createVehicle(spot.type, res2.x, res2.z, spot.yaw, { isParked: true });
    }

    // 3. Spawn drivable speedboats at ALL Harbor, Beach & Island spawns
    const boatSpawns =
      window.GTAWorld && typeof window.GTAWorld.getBoatSpawns === "function"
        ? window.GTAWorld.getBoatSpawns()
        : null;
    const defaultBoats = [
      { x: -256, z: -22, yaw: Math.PI },
      { x: -256, z: 22, yaw: 0 },
      { x: -68, z: 266, yaw: Math.PI / 2 },
      { x: -112, z: 266, yaw: -Math.PI / 2 },
    ];
    const boatList = Array.isArray(boatSpawns) && boatSpawns.length > 0 ? boatSpawns : defaultBoats;
    for (let i = 0; i < boatList.length; i++) {
      const b = boatList[i];
      const res = safeResolveCollision(b.x, b.z, 2.4, { allowWater: true, keepInWater: true });
      createVehicle("boat", res.x, res.z, b.yaw !== undefined ? b.yaw : 0, {
        isParked: true,
        y: b.y !== undefined ? b.y : -0.05,
      });
    }

    // 4. Spawn drivable helicopters at ALL Helipads (City, Airport, Mountain Lookout)
    const heliPads =
      window.GTAWorld && typeof window.GTAWorld.getHelipads === "function"
        ? window.GTAWorld.getHelipads()
        : null;
    const defaultHelis = [
      { x: 0, z: 58, yaw: 0 },
      { x: -195, z: 12, yaw: Math.PI / 2 },
      { x: 18, z: -135, yaw: Math.PI },
    ];
    const heliList = Array.isArray(heliPads) && heliPads.length > 0 ? heliPads : defaultHelis;
    for (let i = 0; i < heliList.length; i++) {
      const h = heliList[i];
      const res = safeResolveCollision(h.x, h.z, 2.6);
      createVehicle("helicopter", res.x, res.z, h.yaw !== undefined ? h.yaw : 0, {
        isParked: true,
        y: h.y !== undefined ? h.y : safeGroundHeight(res.x, res.z),
      });
    }
  }

  function syncMeshVisuals(v, dt) {
    const parts = v._parts;
    parts.root.position.set(v.x, v.y, v.z);
    parts.root.rotation.y = v.yaw;

    if (v.isBoat) {
      // Boat wave bobbing, speed bow lift & turn bank roll
      const waveBob = -0.05 + Math.sin(globalTime * 2.5 + v.id * 1.7) * 0.1;
      v.y = waveBob;
      parts.root.position.y = v.y;
      const bowLift = Math.max(-0.18, Math.min(0.14, -v.speed * 0.005 + Math.cos(globalTime * 2.1 + v.id) * 0.025));
      parts.root.rotation.x += (bowLift - parts.root.rotation.x) * Math.min(1, dt * 8);
      const bankRoll = Math.max(-0.22, Math.min(0.22, -v.steerAngle * Math.min(1, Math.abs(v.speed) / 16) * 0.32));
      parts.bodyGroup.rotation.z += (bankRoll - parts.bodyGroup.rotation.z) * Math.min(1, dt * 8);
      if (parts.propGroup) {
        parts.propGroup.rotation.z += (v.speed * 1.8 + (v.occupied ? 4 : 0)) * dt;
      }
    } else if (v.isHelicopter) {
      // Helicopter rotors, pitch, bank roll & anti-collision beacon
      const groundY = Math.max(0, safeGroundHeight(v.x, v.z));
      const airborne = v.y > groundY + 0.25;
      const targetRotor = v.wrecked ? 0 : v.occupied || airborne ? 24 : 0;
      v.rotorSpeed += (targetRotor - v.rotorSpeed) * Math.min(1, dt * 2.6);
      if (parts.mainRotorGroup) {
        parts.mainRotorGroup.rotation.y += v.rotorSpeed * dt;
      }
      if (parts.tailRotorGroup) {
        parts.tailRotorGroup.rotation.x += v.rotorSpeed * 1.65 * dt;
      }
      if (parts.rotorDiscMat) {
        parts.rotorDiscMat.opacity = Math.min(0.28, (v.rotorSpeed / 24) * 0.28);
      }
      if (parts.beaconMat) {
        const blink = (v.occupied || airborne) && Math.floor(globalTime * 4) % 2 === 0;
        parts.beaconMat.emissiveIntensity = blink ? 3.0 : 0.25;
      }
      const targetPitch = airborne ? Math.max(-0.32, Math.min(0.32, v.speed * 0.011)) : 0;
      parts.root.rotation.x += (targetPitch - parts.root.rotation.x) * Math.min(1, dt * 6);
      const targetBank = airborne
        ? Math.max(-0.38, Math.min(0.38, -v.steerAngle * (0.45 + 0.55 * Math.min(1, Math.abs(v.speed) / 25)) * 0.6))
        : 0;
      parts.bodyGroup.rotation.z += (targetBank - parts.bodyGroup.rotation.z) * Math.min(1, dt * 7);
    } else {
      // Pitch on airborne launch/fall + subtle acceleration squat/dive
      const groundY = safeGroundHeight(v.x, v.z);
      const airborne = v.y > groundY + 0.15;
      if (airborne) {
        const targetPitch = Math.max(-0.42, Math.min(0.42, -v.vy * 0.032));
        parts.root.rotation.x += (targetPitch - parts.root.rotation.x) * Math.min(1, dt * 8);
      } else {
        parts.root.rotation.x += (0 - parts.root.rotation.x) * Math.min(1, dt * 10);
      }

      // Body roll during steering
      const targetRoll = Math.max(-0.1, Math.min(0.1, -v.steerAngle * Math.min(1, Math.abs(v.speed) / 22) * 0.14));
      parts.bodyGroup.rotation.z += (targetRoll - parts.bodyGroup.rotation.z) * Math.min(1, dt * 10);

      // Front wheel steering & all wheel spin
      for (const pivot of parts.frontPivots) {
        pivot.rotation.y = v.steerAngle;
      }
      const spinDelta = (v.speed / parts.wheelRadius) * dt;
      for (const spin of parts.wheelSpins) {
        spin.rotation.x += spinDelta;
      }

      // Brake lights
      if (parts.brakeMatL && parts.brakeMatR) {
        const brakeIntensity = v.wrecked ? 0 : v.braking ? 2.4 : 0.35;
        parts.brakeMatL.emissiveIntensity = brakeIntensity;
        parts.brakeMatR.emissiveIntensity = brakeIntensity;
      }
    }

    // Police lightbar flash
    if (v.isPolice && parts.redLightMat && parts.blueLightMat) {
      if (v.sirenActive && !v.wrecked) {
        const phase = Math.floor(globalTime * 10) % 2;
        const redOn = phase === 0;
        parts.redLightMat.emissiveIntensity = redOn ? 3.2 : 0.15;
        parts.blueLightMat.emissiveIntensity = redOn ? 0.15 : 3.2;
        if (parts.redGlow) parts.redGlow.material.opacity = redOn ? 0.55 : 0.0;
        if (parts.blueGlow) parts.blueGlow.material.opacity = redOn ? 0.0 : 0.55;
      } else {
        parts.redLightMat.emissiveIntensity = 0.25;
        parts.blueLightMat.emissiveIntensity = 0.25;
        if (parts.redGlow) parts.redGlow.material.opacity = 0;
        if (parts.blueGlow) parts.blueGlow.material.opacity = 0;
      }
    }

    // Low-health engine smoke
    if (!v.wrecked && v.health < 35) {
      v.smokeTimer -= dt;
      if (v.smokeTimer <= 0) {
        v.smokeTimer = 0.12;
        const sinY = Math.sin(v.yaw);
        const cosY = Math.cos(v.yaw);
        spawnParticle(
          v.x + sinY * (v.halfL * 0.65),
          v.y + 0.9,
          v.z + cosY * (v.halfL * 0.65),
          randRange(-0.5, 0.5),
          randRange(1.4, 2.6),
          randRange(-0.5, 0.5),
          0x3f3f46,
          0.48,
          0.7,
          2.0
        );
      }
    }
  }

  function resolveVehiclePairCollisions(focusVehicle) {
    let maxCrash = 0;
    const len = vehicles.length;
    for (let i = 0; i < len; i++) {
      const a = vehicles[i];
      for (let j = i + 1; j < len; j++) {
        const b = vehicles[j];
        if (Math.abs(a.y - b.y) > 2.5) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const minDist = (a.halfW + b.halfW) * 0.55 + (a.halfL + b.halfL) * 0.35;
        const distSq = dx * dx + dz * dz;
        if (distSq >= minDist * minDist || distSq < 0.0001) continue;

        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = minDist - dist;

        const totalMass = a.mass + b.mass;
        const ratioA = b.mass / totalMass;
        const ratioB = a.mass / totalMass;

        a.x -= nx * overlap * ratioA;
        a.z -= nz * overlap * ratioA;
        b.x += nx * overlap * ratioB;
        b.z += nz * overlap * ratioB;

        const rvx = b.vx - a.vx;
        const rvz = b.vz - a.vz;
        const relVelAlongNormal = rvx * nx + rvz * nz;

        if (relVelAlongNormal < 0) {
          const restitution = 0.42;
          const impulse = -(1 + restitution) * relVelAlongNormal;
          a.vx -= impulse * ratioA * nx;
          a.vz -= impulse * ratioA * nz;
          b.vx += impulse * ratioB * nx;
          b.vz += impulse * ratioB * nz;

          // Update scalar speeds along facing directions
          a.speed = a.vx * Math.sin(a.yaw) + a.vz * Math.cos(a.yaw);
          b.speed = b.vx * Math.sin(b.yaw) + b.vz * Math.cos(b.yaw);

          const impactSpeed = Math.abs(relVelAlongNormal);
          if (impactSpeed > 4.5) {
            const intensity = Math.min(1, (impactSpeed - 4.5) / 26);
            if (a === focusVehicle || b === focusVehicle || a.occupied || b.occupied) {
              maxCrash = Math.max(maxCrash, intensity);
              if (window.GTAAudio && typeof window.GTAAudio.playDamage === "function" && intensity > 0.2) {
                window.GTAAudio.playDamage();
              }
            }
            // Spin knockback on hit AI/parked car
            const spinForce = Math.min(0.65, impactSpeed * 0.02);
            if (!a.occupied) a.yaw += (Math.random() - 0.5) * spinForce;
            if (!b.occupied) b.yaw += (Math.random() - 0.5) * spinForce;

            // Wake parked cars slightly and apply damage
            const dmg = impactSpeed * 0.9;
            damageVehicle(a, dmg * ratioA);
            damageVehicle(b, dmg * ratioB);

            emitSparks((a.x + b.x) * 0.5, Math.max(a.y, b.y) + 0.4, (a.z + b.z) * 0.5, 5);
          }
        }
      }
    }
    return maxCrash;
  }

  function applyVerticalPhysics(v, dt) {
    const groundY = safeGroundHeight(v.x, v.z);
    const groundStep = groundY - v.prevGroundY;
    const horizSpeed = Math.hypot(v.vx, v.vz);

    if (v.y <= groundY + 0.14 && v.vy <= 0.6) {
      // Climbing ramp -> track upward velocity for launch at the lip
      if (groundStep > 0.01 && dt > 0) {
        const slopeVy = Math.min(15, groundStep / dt);
        v.rampLaunchVy = v.rampLaunchVy * 0.4 + slopeVy * 0.6;
      } else if (groundStep < -0.18 && v.rampLaunchVy > 2.2 && horizSpeed > 12) {
        // Launch off ramp lip!
        v.vy = Math.min(16, v.rampLaunchVy * 1.15);
        v.rampLaunchVy = 0;
      } else {
        v.y = groundY;
        v.vy = 0;
        v.rampLaunchVy *= Math.max(0, 1 - 10 * dt);
      }
    }

    if (v.y > groundY + 0.05 || v.vy > 0) {
      v.vy -= 22 * dt;
      v.y += v.vy * dt;
      if (v.y <= groundY) {
        const landingSpeed = -v.vy;
        v.y = groundY;
        v.vy = 0;
        if (landingSpeed > 10) {
          emitSparks(v.x, v.y + 0.1, v.z, 6);
          if (v.occupied && window.GTAAudio && typeof window.GTAAudio.playDamage === "function") {
            window.GTAAudio.playDamage();
          }
          frameCrashAccum = Math.max(frameCrashAccum, Math.min(1, (landingSpeed - 10) / 18));
        }
      }
    }
    v.prevGroundY = groundY;
  }

  function chooseNextLaneAtIntersection(v, intersection) {
    const net = getNetwork();
    const bnd = getWorldBound();
    const currentAxis = v.lane ? v.lane.axis : "z";
    const targetAxis = currentAxis === "x" ? "z" : "x";
    const candidates = net.lanes.filter((l) => {
      if (l.axis !== targetAxis) return false;
      const refCoord = targetAxis === "z" ? intersection.x : intersection.z;
      const alongCoord = targetAxis === "z" ? intersection.z : intersection.x;
      const lMin = l.min !== undefined ? l.min : -bnd;
      const lMax = l.max !== undefined ? l.max : bnd;
      return Math.abs(l.coord - refCoord) <= 8 && alongCoord >= lMin - 10 && alongCoord <= lMax + 10;
    });
    if (candidates.length === 0) return null;
    return pick(candidates);
  }

  function findNearestLane(x, z) {
    const net = getNetwork();
    const bnd = getWorldBound();
    let best = net.lanes[0];
    let bestDist = Infinity;
    for (const lane of net.lanes) {
      const perp = lane.axis === "x" ? Math.abs(z - lane.coord) : Math.abs(x - lane.coord);
      const along = lane.axis === "x" ? x : z;
      const lMin = lane.min !== undefined ? lane.min : -bnd;
      const lMax = lane.max !== undefined ? lane.max : bnd;
      const outPenalty = along < lMin ? lMin - along : along > lMax ? along - lMax : 0;
      const d = perp + outPenalty * 1.5;
      if (d < bestDist) {
        bestDist = d;
        best = lane;
      }
    }
    return best;
  }

  function updateTrafficVehicle(v, dt, playerState) {
    if (v.wrecked || v.isParked) {
      v.vx *= Math.max(0, 1 - 6 * dt);
      v.vz *= Math.max(0, 1 - 6 * dt);
      v.speed = v.vx * Math.sin(v.yaw) + v.vz * Math.cos(v.yaw);
      const prevX = v.x;
      const prevZ = v.z;
      v.x += v.vx * dt;
      v.z += v.vz * dt;
      if (v.isBoat) {
        const res = safeResolveCollision(v.x, v.z, v.radius * 0.85, { allowWater: true, keepInWater: true });
        v.x = res.x;
        v.z = res.z;
        if (window.GTAWorld && typeof window.GTAWorld.isPointInWater === "function" && !safeIsPointInWater(v.x, v.z)) {
          v.x = prevX;
          v.z = prevZ;
          v.vx = 0;
          v.vz = 0;
        }
      } else if (v.isHelicopter) {
        const res = safeResolveCollision(v.x, v.z, v.radius * 0.82, {
          allowWater: v.y > 2.5,
          ignoreBuildings: v.y > 16,
        });
        v.x = res.x;
        v.z = res.z;
        const gy = Math.max(0, safeGroundHeight(v.x, v.z));
        if (v.y > gy + 0.05) {
          v.vy = Math.max(-7, v.vy - 9 * dt);
          v.y = Math.max(gy, v.y + v.vy * dt);
        } else {
          v.y = gy;
          v.vy = 0;
        }
      } else {
        const res = safeResolveCollision(v.x, v.z, v.radius * 0.72);
        v.x = res.x;
        v.z = res.z;
        applyVerticalPhysics(v, dt);
      }
      syncMeshVisuals(v, dt);
      return;
    }

    if (!v.lane) {
      v.lane = findNearestLane(v.x, v.z);
    }

    const lane = v.lane;
    const net = getNetwork();
    v.turnCooldown = Math.max(0, v.turnCooldown - dt);

    // Check intersections for occasional turn
    if (v.turnCooldown <= 0 && net.intersections) {
      for (const inter of net.intersections) {
        const dx = inter.x - v.x;
        const dz = inter.z - v.z;
        if (dx * dx + dz * dz < 42) {
          v.turnCooldown = 2.6;
          if (Math.random() < 0.28) {
            const nextLane = chooseNextLaneAtIntersection(v, inter);
            if (nextLane) {
              v.lane = nextLane;
            }
          }
          break;
        }
      }
    }

    // Reverse/turn around near lane limits
    const activeLane = v.lane;
    const bnd = getWorldBound();
    const minB = activeLane.min !== undefined ? activeLane.min : -bnd;
    const maxB = activeLane.max !== undefined ? activeLane.max : bnd;
    const posAlong = activeLane.axis === "x" ? v.x : v.z;
    if ((activeLane.dir > 0 && posAlong > maxB - 14) || (activeLane.dir < 0 && posAlong < minB + 14)) {
      // Switch to opposite direction lane on same street
      const opp = net.lanes.find(
        (l) => l.axis === activeLane.axis && l.dir === -activeLane.dir && Math.abs(l.coord - activeLane.coord) <= 12
      );
      if (opp) {
        v.lane = opp;
        v.turnCooldown = 2.0;
      }
    }

    // Lookahead target on lane
    const curLane = v.lane;
    const look = 11 * curLane.dir;
    const tx = curLane.axis === "x" ? v.x + look : curLane.coord;
    const tz = curLane.axis === "z" ? v.z + look : curLane.coord;
    const desiredYaw = Math.atan2(tx - v.x, tz - v.z);
    const yawDiff = wrapAngle(desiredYaw - v.yaw);
    const steerCmd = Math.max(-1, Math.min(1, yawDiff * 1.8));
    v.steerAngle = steerCmd * 0.45;

    // Obstacle / vehicle / player ahead check
    let targetSpeed = Math.min(18, v.maxSpeed * 0.52);
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    let blockedByPlayer = false;

    // Check other vehicles ahead
    for (const other of vehicles) {
      if (other === v) continue;
      const dx = other.x - v.x;
      const dz = other.z - v.z;
      const fwd = dx * fx + dz * fz;
      if (fwd > 0 && fwd < 16) {
        const lat = Math.abs(dx * fz - dz * fx);
        if (lat < 2.6) {
          if (fwd < 7.2) {
            targetSpeed = 0;
            break;
          } else {
            targetSpeed = Math.min(targetSpeed, ((fwd - 7.2) / 8.8) * 14);
          }
        }
      }
    }

    // Check player on foot or in vehicle ahead
    if (playerState && targetSpeed > 0) {
      const dx = playerState.x - v.x;
      const dz = playerState.z - v.z;
      const fwd = dx * fx + dz * fz;
      if (fwd > 0 && fwd < 14) {
        const lat = Math.abs(dx * fz - dz * fx);
        if (lat < 2.5) {
          if (fwd < 6.5) {
            targetSpeed = 0;
            blockedByPlayer = true;
          } else {
            targetSpeed = Math.min(targetSpeed, ((fwd - 6.5) / 7.5) * 10);
          }
        }
      }
    }

    if (blockedByPlayer && honkCooldown <= 0 && Math.random() < 0.04) {
      honkCooldown = 2.8;
      if (window.GTAAudio && typeof window.GTAAudio.playHorn === "function") {
        window.GTAAudio.playHorn();
      }
    }

    v.braking = targetSpeed < v.speed - 0.8 || targetSpeed === 0;
    const accelRate = v.braking ? 24 : 9;
    v.speed += Math.sign(targetSpeed - v.speed) * Math.min(Math.abs(targetSpeed - v.speed), accelRate * dt);
    if (Math.abs(v.speed) > 0.2) {
      v.yaw = wrapAngle(v.yaw + steerCmd * 2.1 * Math.min(1, Math.abs(v.speed) / 6) * dt);
    }

    v.vx = Math.sin(v.yaw) * v.speed;
    v.vz = Math.cos(v.yaw) * v.speed;
    v.x += v.vx * dt;
    v.z += v.vz * dt;

    const res = safeResolveCollision(v.x, v.z, v.radius * 0.72);
    if (res.hit) {
      v.x = res.x;
      v.z = res.z;
      v.yaw = wrapAngle(v.yaw + 0.6 * dt * 8);
      v.speed *= 0.6;
    }

    applyVerticalPhysics(v, dt);
    syncMeshVisuals(v, dt);
  }

  function updatePolicePursuit(v, dt, playerState, wantedLevel) {
    if (v.wrecked) {
      updateTrafficVehicle(v, dt, playerState);
      return;
    }

    v.sirenActive = true;
    const px = playerState ? playerState.x : 0;
    const pz = playerState ? playerState.z : 0;

    // Slight lead prediction when player is moving fast
    let aimX = px;
    let aimZ = pz;
    if (playerState && playerState.speed && Math.abs(playerState.speed) > 8) {
      aimX += Math.sin(playerState.yaw || 0) * 6;
      aimZ += Math.cos(playerState.yaw || 0) * 6;
    }

    const dx = aimX - v.x;
    const dz = aimZ - v.z;
    const dist = Math.hypot(dx, dz);

    // Wall-avoidance whisker probes
    let avoidTurn = 0;
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const rx = Math.cos(v.yaw);
    const rz = -Math.sin(v.yaw);

    const probeDist = 7.5;
    const leftProbe = safeResolveCollision(v.x + (fx * 0.8 + rx * 0.55) * probeDist, v.z + (fz * 0.8 + rz * 0.55) * probeDist, 1.5);
    const rightProbe = safeResolveCollision(v.x + (fx * 0.8 - rx * 0.55) * probeDist, v.z + (fz * 0.8 - rz * 0.55) * probeDist, 1.5);
    if (leftProbe.hit && !rightProbe.hit) avoidTurn = -1.2;
    else if (rightProbe.hit && !leftProbe.hit) avoidTurn = 1.2;

    if (v.reverseTimer > 0) {
      v.reverseTimer -= dt;
      v.speed = -10;
      v.steerAngle = -0.5;
      v.yaw = wrapAngle(v.yaw - 1.6 * dt);
    } else {
      const targetYaw = Math.atan2(dx, dz);
      let yawDiff = wrapAngle(targetYaw - v.yaw) + avoidTurn;
      const steerCmd = Math.max(-1, Math.min(1, yawDiff * 1.9));
      v.steerAngle = steerCmd * 0.52;

      const stopNearOnFoot = playerState && !playerState.inVehicle && dist < 8.5;
      const maxPursuitSpeed = Math.min(v.maxSpeed, 26 + wantedLevel * 3.5);
      const targetSpeed = stopNearOnFoot ? 0 : maxPursuitSpeed;
      v.braking = stopNearOnFoot && v.speed > 2;

      const rate = targetSpeed > v.speed ? v.accel * 0.92 : v.brakeForce;
      v.speed += Math.sign(targetSpeed - v.speed) * Math.min(Math.abs(targetSpeed - v.speed), rate * dt);

      if (Math.abs(v.speed) > 0.5) {
        v.yaw = wrapAngle(v.yaw + steerCmd * v.turnSpeed * Math.min(1, Math.abs(v.speed) / 7) * dt);
      }
    }

    v.vx = Math.sin(v.yaw) * v.speed;
    v.vz = Math.cos(v.yaw) * v.speed;
    const prevX = v.x;
    const prevZ = v.z;
    v.x += v.vx * dt;
    v.z += v.vz * dt;

    const res = safeResolveCollision(v.x, v.z, v.radius * 0.76);
    if (res.hit) {
      v.x = res.x;
      v.z = res.z;
      v.speed *= 0.5;
    }

    // Unstick if pinned against wall
    const moved = Math.hypot(v.x - prevX, v.z - prevZ);
    if (dist > 10 && moved < 0.04 && v.reverseTimer <= 0) {
      v.stuckTimer += dt;
      if (v.stuckTimer > 0.9) {
        v.reverseTimer = 0.85;
        v.stuckTimer = 0;
      }
    } else {
      v.stuckTimer = 0;
    }

    applyVerticalPhysics(v, dt);
    syncMeshVisuals(v, dt);
  }

  function managePoliceDispatch(wantedLevel, playerState) {
    if (!playerState) return;
    const activePursuit = vehicles.filter((v) => v.isPolice && !v.occupied && !v.wrecked && v.pursuit);

    if (wantedLevel <= 0) {
      for (const cop of activePursuit) {
        cop.pursuit = false;
        cop.sirenActive = false;
        if (cop.extraCop) {
          const dx = cop.x - playerState.x;
          const dz = cop.z - playerState.z;
          if (dx * dx + dz * dz > 110 * 110) {
            // Remove extra dispatched cop far from player
            if (sceneRef) sceneRef.remove(cop.mesh);
            vehicles = vehicles.filter((item) => item !== cop);
          } else {
            cop.isTraffic = true;
            cop.lane = findNearestLane(cop.x, cop.z);
          }
        } else {
          cop.isTraffic = true;
          cop.lane = findNearestLane(cop.x, cop.z);
        }
      }
      return;
    }

    const desiredCops = Math.min(4, wantedLevel + 1);
    if (activePursuit.length < desiredCops) {
      // First convert any idle/traffic unoccupied police car
      for (const v of vehicles) {
        if (v.isPolice && !v.occupied && !v.wrecked && !v.pursuit) {
          v.pursuit = true;
          v.isParked = false;
          v.isTraffic = false;
          v.sirenActive = true;
          activePursuit.push(v);
          if (activePursuit.length >= desiredCops) break;
        }
      }
    }

    // Spawn additional police cruisers on nearby road lanes if still short
    const net = getNetwork();
    const bnd = getWorldBound();
    while (activePursuit.length < desiredCops && vehicles.length < 64) {
      let spawnX = playerState.x + randRange(-95, 95);
      let spawnZ = playerState.z + randRange(-95, 95);
      const lane = findNearestLane(playerState.x, playerState.z) || pick(net.lanes);
      const lMin = (lane.min !== undefined ? lane.min : -bnd) + 14;
      const lMax = (lane.max !== undefined ? lane.max : bnd) - 14;
      const along = (lane.axis === "x" ? playerState.x : playerState.z) + (Math.random() > 0.5 ? 72 : -72);
      const clamped = Math.max(lMin, Math.min(lMax, along));
      const pos = positionOnLane(lane, clamped);
      const distSq = (pos.x - playerState.x) ** 2 + (pos.z - playerState.z) ** 2;
      if (distSq > 45 * 45) {
        spawnX = pos.x;
        spawnZ = pos.z;
      }
      const res = safeResolveCollision(spawnX, spawnZ, 2.2);
      const yaw = Math.atan2(playerState.x - res.x, playerState.z - res.z);
      const cop = createVehicle("police", res.x, res.z, yaw, {
        pursuit: true,
        extraCop: true,
      });
      cop.sirenActive = true;
      activePursuit.push(cop);
    }
  }

  function checkPedestrianRamming() {
    const rammedPeds = [];
    if (!window.GTACharacters || typeof window.GTACharacters.getPeds !== "function") {
      return rammedPeds;
    }
    const peds = window.GTACharacters.getPeds();
    if (!Array.isArray(peds) || peds.length === 0) return rammedPeds;

    // Clean expired cooldown entries
    for (const [pedRef, exp] of recentRammedPeds.entries()) {
      if (globalTime >= exp) recentRammedPeds.delete(pedRef);
    }

    for (const v of vehicles) {
      if (v.wrecked || !v.occupied) continue;
      const spd = Math.hypot(v.vx, v.vz);
      if (spd < 5.5) continue;

      const hitRadius = v.halfW + 0.65;
      for (let i = 0; i < peds.length; i++) {
        const ped = peds[i];
        if (!ped || ped.alive === false) continue;
        if (recentRammedPeds.has(ped)) continue;
        const dx = ped.x - v.x;
        const dz = ped.z - v.z;
        if (dx * dx + dz * dz < hitRadius * hitRadius) {
          recentRammedPeds.set(ped, globalTime + 2.0);
          rammedPeds.push(ped);
          frameCrashAccum = Math.max(frameCrashAccum, Math.min(0.8, spd / 35));
          emitSparks(ped.x, v.y + 0.5, ped.z, 3);
        }
      }
    }
    return rammedPeds;
  }

  function init(scene) {
    sceneRef = scene;
    vehicles = [];
    particles = [];
    nextVehicleId = 1;
    frameCrashAccum = 0;
    globalTime = 0;

    if (particleGroup && sceneRef) {
      sceneRef.remove(particleGroup);
    }
    particleGroup = new THREE.Group();
    if (sceneRef) sceneRef.add(particleGroup);

    roadNetwork = null;
    getNetwork();
    spawnFleet();
  }

  function driveBoatVehicle(v, input, safeDt) {
    const inp = input || {};
    const rawThrottle = Number(inp.throttle) || 0;
    const rawBrake = Number(inp.brake) || 0;
    const throttle = Math.max(0, rawThrottle);
    const brake = Math.max(0, rawBrake) + (rawThrottle < 0 ? -rawThrottle : 0);
    const steer = Math.max(-1, Math.min(1, Number(inp.steer) || 0));

    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const rx = Math.cos(v.yaw);
    const rz = -Math.sin(v.yaw);

    let forwardSpeed = v.vx * fx + v.vz * fz;
    let lateralSpeed = v.vx * rx + v.vz * rz;

    if (throttle > 0) forwardSpeed += v.accel * throttle * safeDt;
    if (brake > 0) {
      if (forwardSpeed > 1.0) forwardSpeed -= v.brakeForce * brake * safeDt;
      else forwardSpeed -= v.accel * 0.55 * brake * safeDt;
    }
    if (throttle <= 0.01 && brake <= 0.01) {
      forwardSpeed *= Math.max(0, 1 - 1.45 * safeDt);
    }
    forwardSpeed = Math.max(-v.reverseSpeed, Math.min(v.maxSpeed, forwardSpeed));

    const speedFactor = Math.min(1, (Math.abs(forwardSpeed) + 1.8) / 4.2);
    const reverseDir = forwardSpeed >= -0.4 ? 1 : -1;
    if (Math.abs(forwardSpeed) > 0.15 || throttle > 0.05 || brake > 0.05) {
      v.yaw = wrapAngle(v.yaw + steer * v.turnSpeed * speedFactor * reverseDir * safeDt);
    }

    lateralSpeed *= Math.max(0, 1 - 7.2 * v.grip * safeDt);

    const nfx = Math.sin(v.yaw);
    const nfz = Math.cos(v.yaw);
    const nrx = Math.cos(v.yaw);
    const nrz = -Math.sin(v.yaw);
    v.vx = nfx * forwardSpeed + nrx * lateralSpeed;
    v.vz = nfz * forwardSpeed + nrz * lateralSpeed;
    v.speed = forwardSpeed;
    v.steerAngle += (steer * 0.52 - v.steerAngle) * Math.min(1, safeDt * 10);

    const prevX = v.x;
    const prevZ = v.z;
    v.x += v.vx * safeDt;
    v.z += v.vz * safeDt;

    let crashIntensity = 0;
    const res = safeResolveCollision(v.x, v.z, v.radius * 0.86, { allowWater: true, keepInWater: true });
    if (res.hit) {
      const pushX = res.x - v.x;
      const pushZ = res.z - v.z;
      const pushLen = Math.hypot(pushX, pushZ);
      v.x = res.x;
      v.z = res.z;
      if (pushLen > 0.0001) {
        const nx = pushX / pushLen;
        const nz = pushZ / pushLen;
        const vn = v.vx * nx + v.vz * nz;
        if (vn < 0) {
          if (-vn > 7) crashIntensity = Math.min(0.8, (-vn - 7) / 22);
          v.vx -= 1.25 * vn * nx;
          v.vz -= 1.25 * vn * nz;
          v.vx *= 0.8;
          v.vz *= 0.8;
          v.speed = v.vx * Math.sin(v.yaw) + v.vz * Math.cos(v.yaw);
        }
      }
    }

    // Keep boat strictly in navigable water (slide along shore/pier edge)
    if (window.GTAWorld && typeof window.GTAWorld.isPointInWater === "function" && !safeIsPointInWater(v.x, v.z)) {
      if (safeIsPointInWater(v.x, prevZ)) {
        v.z = prevZ;
        v.vz *= -0.35;
      } else if (safeIsPointInWater(prevX, v.z)) {
        v.x = prevX;
        v.vx *= -0.35;
      } else {
        v.x = prevX;
        v.z = prevZ;
        v.vx *= -0.4;
        v.vz *= -0.4;
      }
      v.speed = v.vx * Math.sin(v.yaw) + v.vz * Math.cos(v.yaw);
    }

    if (Math.abs(v.speed) > 3.5) {
      emitBoatWake(v);
    }

    const pairCrash = resolveVehiclePairCollisions(v);
    crashIntensity = Math.max(crashIntensity, pairCrash);
    frameCrashAccum = Math.max(frameCrashAccum, crashIntensity);
    syncMeshVisuals(v, safeDt);
    return {
      speedMph: Math.round(Math.abs(v.speed) * 2.237),
      crashIntensity,
    };
  }

  function driveHelicopterVehicle(v, input, safeDt) {
    const inp = input || {};
    const rawThrottle = Number(inp.throttle) || 0;
    const rawBrake = Number(inp.brake) || 0;
    const throttle = Math.max(0, rawThrottle);
    const brake = Math.max(0, rawBrake) + (rawThrottle < 0 ? -rawThrottle : 0);
    const steer = Math.max(-1, Math.min(1, Number(inp.steer) || 0));
    const ascend = Boolean(inp.ascend || inp.handbrake);
    const descend = Boolean(inp.descend);

    const groundY = Math.max(0, safeGroundHeight(v.x, v.z));

    if (ascend) {
      v.vy = Math.min(16, v.vy + 22 * safeDt);
    } else if (descend) {
      v.vy = Math.max(-14, v.vy - 22 * safeDt);
    } else if (v.y > groundY + 0.12) {
      v.vy *= Math.max(0, 1 - 4.8 * safeDt);
    } else {
      v.vy = 0;
    }

    v.y = Math.min(140, v.y + v.vy * safeDt);
    const airborne = v.y > groundY + 0.25;

    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const rx = Math.cos(v.yaw);
    const rz = -Math.sin(v.yaw);

    let forwardSpeed = v.vx * fx + v.vz * fz;
    let lateralSpeed = v.vx * rx + v.vz * rz;

    if (airborne || ascend) {
      if (throttle > 0) forwardSpeed += v.accel * throttle * safeDt;
      if (brake > 0) forwardSpeed -= v.brakeForce * 0.85 * brake * safeDt;
      if (throttle <= 0.01 && brake <= 0.01) {
        forwardSpeed *= Math.max(0, 1 - 1.35 * safeDt);
      }
      forwardSpeed = Math.max(-v.reverseSpeed, Math.min(v.maxSpeed, forwardSpeed));
      v.yaw = wrapAngle(v.yaw + steer * v.turnSpeed * safeDt);
      lateralSpeed *= Math.max(0, 1 - 6.8 * safeDt);
    } else {
      forwardSpeed *= Math.max(0, 1 - 7.5 * safeDt);
      lateralSpeed *= Math.max(0, 1 - 9.0 * safeDt);
      v.yaw = wrapAngle(v.yaw + steer * v.turnSpeed * 0.35 * safeDt);
    }

    const nfx = Math.sin(v.yaw);
    const nfz = Math.cos(v.yaw);
    const nrx = Math.cos(v.yaw);
    const nrz = -Math.sin(v.yaw);
    v.vx = nfx * forwardSpeed + nrx * lateralSpeed;
    v.vz = nfz * forwardSpeed + nrz * lateralSpeed;
    v.speed = forwardSpeed;
    v.steerAngle += (steer * 0.55 - v.steerAngle) * Math.min(1, safeDt * 10);

    v.x += v.vx * safeDt;
    v.z += v.vz * safeDt;

    let crashIntensity = 0;
    const res = safeResolveCollision(v.x, v.z, v.radius * 0.85, {
      allowWater: v.y > 2.5,
      ignoreBuildings: v.y > 16,
    });
    if (res.hit) {
      const pushX = res.x - v.x;
      const pushZ = res.z - v.z;
      const pushLen = Math.hypot(pushX, pushZ);
      v.x = res.x;
      v.z = res.z;
      if (pushLen > 0.0001) {
        const nx = pushX / pushLen;
        const nz = pushZ / pushLen;
        const vn = v.vx * nx + v.vz * nz;
        if (vn < 0) {
          if (-vn > 7.5) {
            crashIntensity = Math.min(1, (-vn - 7.5) / 22);
            damageVehicle(v, (-vn) * 0.55);
            emitSparks(v.x, v.y + 0.8, v.z, 5);
          }
          v.vx -= 1.2 * vn * nx;
          v.vz -= 1.2 * vn * nz;
          v.vx *= 0.78;
          v.vz *= 0.78;
          v.speed = v.vx * Math.sin(v.yaw) + v.vz * Math.cos(v.yaw);
        }
      }
    }

    const newGroundY = Math.max(0, safeGroundHeight(v.x, v.z));
    if (v.y <= newGroundY) {
      if (v.vy < -10) {
        crashIntensity = Math.max(crashIntensity, Math.min(1, (-v.vy - 10) / 14));
        damageVehicle(v, (-v.vy) * 1.1);
        emitSparks(v.x, newGroundY + 0.2, v.z, 6);
      }
      v.y = newGroundY;
      if (v.vy < 0) v.vy = 0;
    }

    const pairCrash = resolveVehiclePairCollisions(v);
    crashIntensity = Math.max(crashIntensity, pairCrash);
    frameCrashAccum = Math.max(frameCrashAccum, crashIntensity);
    syncMeshVisuals(v, safeDt);
    return {
      speedMph: Math.round(Math.hypot(v.vx, v.vz) * 2.237),
      crashIntensity,
    };
  }

  function drivePlayerVehicle(v, input, dt) {
    if (!v) return { speedMph: 0, crashIntensity: 0 };
    const safeDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
    let crashIntensity = 0;

    if (v.wrecked) {
      v.vx *= Math.max(0, 1 - 4 * safeDt);
      v.vz *= Math.max(0, 1 - 4 * safeDt);
      v.speed = v.vx * Math.sin(v.yaw) + v.vz * Math.cos(v.yaw);
      v.x += v.vx * safeDt;
      v.z += v.vz * safeDt;
      if (!v.isBoat) applyVerticalPhysics(v, safeDt);
      syncMeshVisuals(v, safeDt);
      return { speedMph: Math.round(Math.abs(v.speed) * 2.237), crashIntensity: 0 };
    }

    if (v.isBoat) return driveBoatVehicle(v, input, safeDt);
    if (v.isHelicopter) return driveHelicopterVehicle(v, input, safeDt);

    const inp = input || {};
    const rawThrottle = Number(inp.throttle) || 0;
    const rawBrake = Number(inp.brake) || 0;
    const throttle = Math.max(0, rawThrottle);
    const brake = Math.max(0, rawBrake) + (rawThrottle < 0 ? -rawThrottle : 0);
    const steer = Math.max(-1, Math.min(1, Number(inp.steer) || 0));
    const handbrake = Boolean(inp.handbrake);

    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const rx = Math.cos(v.yaw);
    const rz = -Math.sin(v.yaw);

    let forwardSpeed = v.vx * fx + v.vz * fz;
    let lateralSpeed = v.vx * rx + v.vz * rz;

    const groundY = safeGroundHeight(v.x, v.z);
    const grounded = v.y <= groundY + 0.22;

    if (grounded) {
      // Acceleration, braking & reverse
      if (throttle > 0) {
        forwardSpeed += v.accel * throttle * safeDt;
      }
      if (brake > 0) {
        if (forwardSpeed > 1.2) {
          forwardSpeed -= v.brakeForce * brake * safeDt;
        } else {
          forwardSpeed -= v.accel * 0.65 * brake * safeDt;
        }
      }
      if (handbrake) {
        forwardSpeed *= Math.max(0, 1 - 2.4 * safeDt);
      }

      // Rolling resistance / drag
      if (throttle <= 0.01 && brake <= 0.01) {
        forwardSpeed *= Math.max(0, 1 - 1.35 * safeDt);
      }
      forwardSpeed = Math.max(-v.reverseSpeed, Math.min(v.maxSpeed, forwardSpeed));

      // Speed-dependent steering (crisp low-speed authority)
      const speedFactor = Math.min(1, (Math.abs(forwardSpeed) + 1.6) / 4.0);
      const reverseDir = forwardSpeed >= -0.4 ? 1 : -1;
      const driftTurnBoost = handbrake ? 1.28 : 1.0;
      if (Math.abs(forwardSpeed) > 0.2 || throttle > 0.05 || brake > 0.05) {
        v.yaw = wrapAngle(
          v.yaw + steer * v.turnSpeed * driftTurnBoost * speedFactor * reverseDir * safeDt
        );
      }

      // Lateral tire grip (tight when driving normally, loose when handbraking)
      const gripRate = handbrake ? 2.1 : 13.5 * v.grip;
      lateralSpeed *= Math.max(0, 1 - gripRate * safeDt);

      // Recompute world velocity along new heading
      const nfx = Math.sin(v.yaw);
      const nfz = Math.cos(v.yaw);
      const nrx = Math.cos(v.yaw);
      const nrz = -Math.sin(v.yaw);

      v.vx = nfx * forwardSpeed + nrx * lateralSpeed;
      v.vz = nfz * forwardSpeed + nrz * lateralSpeed;

      // Drift / burnout smoke
      const isDrifting =
        (handbrake && Math.abs(forwardSpeed) > 7) || Math.abs(lateralSpeed) > 4.2;
      if (isDrifting) {
        emitTireSmoke(v, handbrake ? 0.85 : 0.55);
      }
    }

    v.speed = forwardSpeed;
    v.braking = brake > 0 || handbrake;
    v.steerAngle += (steer * 0.52 - v.steerAngle) * Math.min(1, safeDt * 12);

    const prevX = v.x;
    const prevZ = v.z;
    v.x += v.vx * safeDt;
    v.z += v.vz * safeDt;

    // Building & water collision
    const res = safeResolveCollision(v.x, v.z, v.radius * 0.78);
    if (res.hit) {
      const pushX = res.x - v.x;
      const pushZ = res.z - v.z;
      const pushLen = Math.hypot(pushX, pushZ);
      v.x = res.x;
      v.z = res.z;

      if (pushLen > 0.0001) {
        const nx = pushX / pushLen;
        const nz = pushZ / pushLen;
        const vn = v.vx * nx + v.vz * nz;
        if (vn < 0) {
          const impact = -vn;
          v.vx -= (1.28 * vn) * nx;
          v.vz -= (1.28 * vn) * nz;
          v.vx *= 0.86;
          v.vz *= 0.86;
          v.speed = v.vx * Math.sin(v.yaw) + v.vz * Math.cos(v.yaw);

          if (impact > 6.5) {
            crashIntensity = Math.min(1, (impact - 6.5) / 24);
            damageVehicle(v, impact * 0.75);
            emitSparks(v.x - nx * v.halfW, v.y + 0.5, v.z - nz * v.halfW, 6);
            if (window.GTAAudio && typeof window.GTAAudio.playDamage === "function") {
              window.GTAAudio.playDamage();
            }
          }
        }
      } else if (Math.hypot(v.x - prevX, v.z - prevZ) < 0.01) {
        v.vx *= 0.5;
        v.vz *= 0.5;
      }
    }

    applyVerticalPhysics(v, safeDt);

    // Police siren toggle if player is in a police car & using horn/handbrake? Keep siren on if wanted >= 1
    const pairCrash = resolveVehiclePairCollisions(v);
    crashIntensity = Math.max(crashIntensity, pairCrash);
    frameCrashAccum = Math.max(frameCrashAccum, crashIntensity);

    syncMeshVisuals(v, safeDt);
    return {
      speedMph: Math.round(Math.abs(v.speed) * 2.237),
      crashIntensity,
    };
  }

  function update(dt, playerState, wantedLevel) {
    const safeDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
    globalTime += safeDt;
    honkCooldown = Math.max(0, honkCooldown - safeDt);

    const wLevel = Number(wantedLevel) || 0;
    managePoliceDispatch(wLevel, playerState);

    for (let i = vehicles.length - 1; i >= 0; i--) {
      const v = vehicles[i];
      if (v.wrecked) {
        v.wreckTimer += safeDt;
        if (!v.occupied && v.wreckTimer > 14 && playerState) {
          const dSq = (v.x - playerState.x) ** 2 + (v.z - playerState.z) ** 2;
          if (dSq > 55 * 55) {
            if (sceneRef) sceneRef.remove(v.mesh);
            vehicles.splice(i, 1);
            continue;
          }
        }
      }

      if (v.occupied) {
        v.sirenActive = v.isPolice && wLevel >= 1;
        syncMeshVisuals(v, safeDt);
        continue;
      }

      if (v.pursuit && wLevel >= 1) {
        updatePolicePursuit(v, safeDt, playerState, wLevel);
      } else {
        v.sirenActive = false;
        updateTrafficVehicle(v, safeDt, playerState);
      }

      // Check AI/pursuit vehicle hitting on-foot player
      if (playerState && !playerState.inVehicle && !v.wrecked) {
        const spd = Math.hypot(v.vx, v.vz);
        if (spd > 5.0) {
          const dx = playerState.x - v.x;
          const dz = playerState.z - v.z;
          const hitR = v.halfW + 0.55;
          if (dx * dx + dz * dz < hitR * hitR) {
            const hitInt = Math.min(1, 0.48 + (spd - 5.0) / 28);
            frameCrashAccum = Math.max(frameCrashAccum, hitInt);
            v.speed *= 0.45;
            v.vx *= 0.45;
            v.vz *= 0.45;
            emitSparks(playerState.x, (playerState.y || 0) + 0.7, playerState.z, 4);
          }
        }
      }
    }

    const pairCrash = resolveVehiclePairCollisions(null);
    const rammedPeds = checkPedestrianRamming();
    updateParticles(safeDt);

    const crashIntensity = Math.max(frameCrashAccum, pairCrash);
    frameCrashAccum = 0;

    return { rammedPeds, crashIntensity };
  }

  function getNearestVehicle(x, z, maxDist) {
    const limit = maxDist !== undefined ? maxDist : 5.0;
    let best = null;
    let bestDistSq = limit * limit;
    for (const v of vehicles) {
      if (v.wrecked || v.occupied) continue;
      const dx = v.x - x;
      const dz = v.z - z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = v;
      }
    }
    return best;
  }

  function getVehicles() {
    return vehicles;
  }

  function enterVehicle(v) {
    if (!v || v.wrecked) return { x: 0, z: 0 };
    v.occupied = true;
    v.isTraffic = false;
    v.isParked = false;
    v.pursuit = false;
    v.braking = false;
    return { x: v.x, z: v.z };
  }

  function exitVehicle(v) {
    if (!v) return { x: 0, z: 0 };
    v.occupied = false;
    v.braking = false;
    v.steerAngle = 0;

    const rx = Math.cos(v.yaw);
    const rz = -Math.sin(v.yaw);
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const sideOffset = v.halfW + 1.2;

    // For boats: prefer a dry pier/shore spot within reach first
    if (v.isBoat) {
      for (const dist of [3.2, 5.0, 7.0]) {
        for (let a = 0; a < 8; a++) {
          const ang = v.yaw + (a * Math.PI) / 4;
          const cx = v.x + Math.cos(ang) * dist;
          const cz = v.z - Math.sin(ang) * dist;
          if (!safeIsPointInWater(cx, cz)) {
            const res = safeResolveCollision(cx, cz, 0.55);
            if (!safeIsPointInWater(res.x, res.z) && Math.hypot(res.x - v.x, res.z - v.z) < 9.5) {
              return { x: res.x, z: res.z };
            }
          }
        }
      }
      const waterSide = safeResolveCollision(v.x + rx * sideOffset, v.z + rz * sideOffset, 0.55, { allowWater: true });
      return { x: waterSide.x, z: waterSide.z };
    }

    // Candidate safe exit offsets: left door, right door, rear, front
    const candidates = [
      { x: v.x + rx * sideOffset, z: v.z + rz * sideOffset },
      { x: v.x - rx * sideOffset, z: v.z - rz * sideOffset },
      { x: v.x - fx * (v.halfL + 1.2), z: v.z - fz * (v.halfL + 1.2) },
      { x: v.x + fx * (v.halfL + 1.2), z: v.z + fz * (v.halfL + 1.2) },
    ];

    for (const cand of candidates) {
      const res = safeResolveCollision(cand.x, cand.z, 0.55);
      if (!res.hit) {
        return { x: res.x, z: res.z };
      }
    }
    const fallback = safeResolveCollision(candidates[0].x, candidates[0].z, 0.55);
    return { x: fallback.x, z: fallback.z };
  }

  function damageVehicle(v, amount) {
    if (!v || v.wrecked || !(amount > 0)) return;
    v.health = Math.max(0, v.health - amount);
    if (v.health <= 0 && !v.wrecked) {
      v.wrecked = true;
      v.wreckTimer = 0;
      v.sirenActive = false;
      v.vy = Math.max(v.vy, 5.5);
      if (v._parts && v._parts.paintMat) {
        v._parts.paintMat.color.setHex(0x1f2937);
        v._parts.paintMat.roughness = 0.95;
        v._parts.paintMat.metalness = 0.1;
      }
      emitExplosion(v);
      if (!v.occupied && window.GTAAudio && typeof window.GTAAudio.playExplosion === "function") {
        window.GTAAudio.playExplosion();
      }
    }
  }

  window.GTAVehicles = {
    init,
    update,
    getNearestVehicle,
    getVehicles,
    enterVehicle,
    exitVehicle,
    drivePlayerVehicle,
    updatePlayerVehicle: drivePlayerVehicle,
    damageVehicle,
  };
})();
