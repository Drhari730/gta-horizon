(function () {
  "use strict";

  const WORLD_BOUND = 760;
  const ROAD_MIN = -720;
  const ROAD_MAX = 720;
  const ROAD_COORDS = [-600, -420, -225, -135, -45, 45, 135, 225, 420, 600];
  const INNER_ROAD_COORDS = [-225, -135, -45, 45, 135, 225];
  const ROAD_WIDTH = 16;
  const ROAD_HALF = ROAD_WIDTH / 2;
  const LANE_OFFSET = 3.6;
  const SIDEWALK_HEIGHT = 0.18;
  const BLOCK_CENTERS = [-180, -90, 0, 90, 180];
  const CELL_SIZE = 40;

  // Deterministic PRNG for consistent city generation
  let _seed = 421337;
  function rand() {
    _seed = (_seed * 1664525 + 1013904223) >>> 0;
    return _seed / 4294967296;
  }
  function randRange(a, b) {
    return a + rand() * (b - a);
  }
  function pick(arr) {
    return arr[Math.floor(rand() * arr.length)];
  }

  // World state
  let _scene = null;
  let _worldGroup = null;
  let _colliders = [];
  let _colliderGrid = new Map();
  let _waterZones = [];
  let _piers = [];
  let _islandBoxes = [];
  let _ramps = [];
  let _boatRamps = [];
  let _helipads = [];
  let _boatSpawns = [];
  let _minimapBuildings = [];
  let _minimapRoads = [];
  let _minimapWater = [];
  let _sidewalkBounds = [];
  let _sidewalkPads = [];

  // Animated references
  let _waterMeshes = [];
  let _waterTex = null;
  let _waterBumpTex = null;
  let _foamMeshes = [];
  let _envRT = null;
  let _neonSigns = [];
  let _windowMats = [];
  let _beaconMeshes = [];
  let _streetLightBulbMat = null;
  let _streetLightHaloMat = null;
  let _trafficRedMat = null;
  let _trafficAmberMat = null;
  let _trafficGreenMat = null;
  let _clouds = [];
  let _skyDome = null;
  let _skyMat = null;
  let _stars = null;
  let _sunMesh = null;
  let _moonMesh = null;
  let _hemiLight = null;
  let _dirLight = null;
  let _ambientLight = null;
  let _animTime = 0;

  // Cached reusable colors for atmosphere
  const _cDayZenith = new THREE.Color(0x1668d9);
  const _cDayHorizon = new THREE.Color(0x88ccff);
  const _cDawnZenith = new THREE.Color(0x3a488c);
  const _cDawnHorizon = new THREE.Color(0xff9266);
  const _cDuskZenith = new THREE.Color(0x2c2b6b);
  const _cDuskHorizon = new THREE.Color(0xff6b57);
  const _cNightZenith = new THREE.Color(0x050816);
  const _cNightHorizon = new THREE.Color(0x121c38);
  const _cZenith = new THREE.Color();
  const _cHorizon = new THREE.Color();
  const _cSun = new THREE.Color();
  const _cFog = new THREE.Color();
  const _cWaterDay = new THREE.Color(0x1889c4);
  const _cWaterNight = new THREE.Color(0x0a2442);
  const _cCloudDay = new THREE.Color(0xffffff);
  const _cCloudSunset = new THREE.Color(0xffb399);
  const _cCloudNight = new THREE.Color(0x283452);

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function mergeGeos(geos) {
    const nonIndexed = geos.map((g) => (g.index ? g.toNonIndexed() : g));
    let totalVerts = 0;
    for (let i = 0; i < nonIndexed.length; i++) {
      totalVerts += nonIndexed[i].attributes.position.count;
    }
    const posArr = new Float32Array(totalVerts * 3);
    const normArr = new Float32Array(totalVerts * 3);
    const uvArr = new Float32Array(totalVerts * 2);
    let offset = 0;
    for (let i = 0; i < nonIndexed.length; i++) {
      const g = nonIndexed[i];
      const count = g.attributes.position.count;
      posArr.set(g.attributes.position.array, offset * 3);
      if (g.attributes.normal) {
        normArr.set(g.attributes.normal.array, offset * 3);
      }
      if (g.attributes.uv) {
        uvArr.set(g.attributes.uv.array, offset * 2);
      }
      offset += count;
      if (g !== geos[i]) g.dispose();
      geos[i].dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute("position", new THREE.BufferAttribute(posArr, 3));
    merged.setAttribute("normal", new THREE.BufferAttribute(normArr, 3));
    merged.setAttribute("uv", new THREE.BufferAttribute(uvArr, 2));
    return merged;
  }

  // ---------- Spatial Hash Helpers ----------

  function gridKey(cx, cz) {
    return cx + "," + cz;
  }

  function addCollider(minX, maxX, minZ, maxZ, isWater) {
    const c = {
      minX: minX,
      maxX: maxX,
      minZ: minZ,
      maxZ: maxZ,
      isWater: !!isWater,
    };
    const idx = _colliders.length;
    _colliders.push(c);
    const gx0 = Math.floor(minX / CELL_SIZE);
    const gx1 = Math.floor(maxX / CELL_SIZE);
    const gz0 = Math.floor(minZ / CELL_SIZE);
    const gz1 = Math.floor(maxZ / CELL_SIZE);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const k = gridKey(gx, gz);
        let bucket = _colliderGrid.get(k);
        if (!bucket) {
          bucket = [];
          _colliderGrid.set(k, bucket);
        }
        bucket.push(idx);
      }
    }
  }

  function addBoxCollider(cx, cz, w, d, isWater) {
    addCollider(cx - w / 2, cx + w / 2, cz - d / 2, cz + d / 2, isWater);
  }

  // ---------- Geometry / Zone Queries ----------

  function getRoadRangeNS(rx) {
    if (rx <= -420) return { min: -728, max: -127 };
    if (rx <= 135) return { min: -728, max: 242 };
    if (rx === 420) return { min: -728, max: 428 };
    return { min: -728, max: 728 };
  }

  function getRoadRangeEW(rz) {
    if (rz <= -135) return { min: -728, max: 728 };
    if (rz <= 225) return { min: -242, max: 728 };
    if (rz === 420) return { min: 217, max: 428 };
    return { min: 217, max: 728 };
  }

  function isPointOnRoad(x, z) {
    for (let i = 0; i < ROAD_COORDS.length; i++) {
      const rc = ROAD_COORDS[i];
      if (Math.abs(x - rc) <= ROAD_HALF) {
        const rng = getRoadRangeNS(rc);
        if (z >= rng.min && z <= rng.max) return true;
      }
      if (Math.abs(z - rc) <= ROAD_HALF) {
        const rng = getRoadRangeEW(rc);
        if (x >= rng.min && x <= rng.max) return true;
      }
    }
    return false;
  }

  function isPointOnPier(x, z) {
    for (let i = 0; i < _piers.length; i++) {
      const p = _piers[i];
      if (x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ) return true;
    }
    return false;
  }

  function isPointOnIsland(x, z) {
    for (let i = 0; i < _islandBoxes.length; i++) {
      const b = _islandBoxes[i];
      if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) return true;
    }
    return false;
  }

  function isPointInWater(x, z) {
    if (isPointOnRoad(x, z) || isPointOnPier(x, z) || isPointOnIsland(x, z)) return false;
    for (let i = 0; i < _waterZones.length; i++) {
      const w = _waterZones[i];
      if (x >= w.minX && x <= w.maxX && z >= w.minZ && z <= w.maxZ) return true;
    }
    return false;
  }

  function getHillHeight(x, z) {
    // Rolling hills in North Redwood Park & Countryside (z < -236) and NW foothills
    if (z > -234 && (x > -234 || z >= -45)) return 0;
    let factor = 0;
    if (z < -236 && x < 260) {
      factor = Math.max(factor, smoothstep(-236, -295, z));
    }
    if (x < -236 && z < -45) {
      factor = Math.max(factor, smoothstep(-236, -285, x));
    }
    if (factor <= 0.001) return 0;

    // Keep road corridors, Mountain Lookout Helipad (-120,-510), and Ranch/Diner flat
    let minRoadDist = 999;
    for (let i = 0; i < ROAD_COORDS.length; i++) {
      const rc = ROAD_COORDS[i];
      const ns = getRoadRangeNS(rc);
      if (z >= ns.min - 12 && z <= ns.max + 12) {
        minRoadDist = Math.min(minRoadDist, Math.abs(x - rc));
      }
      const ew = getRoadRangeEW(rc);
      if (x >= ew.min - 12 && x <= ew.max + 12) {
        minRoadDist = Math.min(minRoadDist, Math.abs(z - rc));
      }
    }
    const padDist = Math.hypot(x + 120, z + 510);
    const dinerDist = Math.hypot(x + 180, z + 390);
    const barn1Dist = Math.hypot(x + 320, z + 330);
    const barn2Dist = Math.hypot(x - 110, z + 510);
    const clearLandmark = Math.min(
      smoothstep(18, 34, padDist),
      smoothstep(22, 38, dinerDist),
      smoothstep(22, 38, barn1Dist),
      smoothstep(22, 38, barn2Dist)
    );
    const roadClear = smoothstep(11, 26, minRoadDist) * clearLandmark;
    if (roadClear <= 0.001) return 0;

    const n1 = Math.sin(x * 0.022) * Math.cos(z * 0.026);
    const n2 = Math.sin(x * 0.055 + 1.4) * Math.sin(z * 0.048 - 0.7);
    const deepNorth = smoothstep(-320, -640, z);
    const raw = 8.5 + deepNorth * 11.0 + n1 * 6.5 + n2 * 3.0;
    return Math.max(0, raw * factor * roadClear);
  }

  function getDistrict(x, z) {
    if (x > 260 && z > 240) {
      return "Horizon International Airport";
    }
    if (x > 260 && z >= -260) {
      return "Redrock Desert & Quarry";
    }
    if (z < -260) {
      return "Redwood Canyon & Countryside";
    }
    if (x < -244 && z >= -45) {
      return "Sunburst Beach & Open Sea";
    }
    if (z > 244 && x <= 260) {
      return "Sunburst Beach & Open Sea";
    }
    if (x > 135 || (x > 45 && z > 135)) {
      return "Palm Suburbs";
    }
    if (z < -45) {
      return "Redwood Park & Hills";
    }
    if (x < -135 || z > 135 || (x < -45 && z > 45)) {
      return "Harbor Docks";
    }
    return "Downtown Neon";
  }

  function getGroundHeight(x, z) {
    // Check stunt ramps first
    for (let i = 0; i < _ramps.length; i++) {
      const r = _ramps[i];
      const dx = x - r.cx;
      const dz = z - r.cz;
      const u = dx * r.dirX + dz * r.dirZ;
      const v = -dx * r.dirZ + dz * r.dirX;
      if (Math.abs(v) <= r.halfW && u >= -r.halfL && u <= r.halfL) {
        const t = (u + r.halfL) / (2 * r.halfL);
        return r.baseY + t * r.height;
      }
    }

    // Check coastal boat-launch ramps
    for (let i = 0; i < _boatRamps.length; i++) {
      const b = _boatRamps[i];
      if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
        const t = b.axis === "x"
          ? (b.maxX - x) / (b.maxX - b.minX)
          : (z - b.minZ) / (b.maxZ - b.minZ);
        return -0.65 * clamp(t, 0, 1);
      }
    }

    if (isPointOnPier(x, z)) return 0.28;
    if (isPointOnIsland(x, z)) return 0.35;
    if (isPointOnRoad(x, z)) return 0;

    const hill = getHillHeight(x, z);
    if (hill > 0.05) return hill;

    // Raised city block sidewalks/pads
    for (let i = 0; i < _sidewalkPads.length; i++) {
      const s = _sidewalkPads[i];
      if (x >= s.minX && x <= s.maxX && z >= s.minZ && z <= s.maxZ) {
        if (!isPointInWater(x, z)) return SIDEWALK_HEIGHT;
      }
    }

    // Flat Airport Helipad apron / Mountain Lookout pad
    if (Math.abs(x - 420) <= 10 && Math.abs(z - 460) <= 10) return SIDEWALK_HEIGHT;
    if (Math.abs(x + 120) <= 10 && Math.abs(z + 510) <= 10) return SIDEWALK_HEIGHT;

    return 0;
  }

  function resolveAABB(px, pz, r, minX, maxX, minZ, maxZ) {
    const closestX = clamp(px, minX, maxX);
    const closestZ = clamp(pz, minZ, maxZ);
    const dx = px - closestX;
    const dz = pz - closestZ;
    const distSq = dx * dx + dz * dz;

    if (distSq === 0) {
      const dl = px - minX;
      const dr = maxX - px;
      const dt = pz - minZ;
      const db = maxZ - pz;
      const m = Math.min(dl, dr, dt, db);
      if (m === dl) px = minX - r;
      else if (m === dr) px = maxX + r;
      else if (m === dt) pz = minZ - r;
      else pz = maxZ + r;
      return { x: px, z: pz, hit: true };
    } else if (distSq < r * r) {
      const dist = Math.sqrt(distSq);
      const push = (r - dist) / dist;
      return { x: px + dx * push, z: pz + dz * push, hit: true };
    }
    return { x: px, z: pz, hit: false };
  }

  function resolveCollision(x, z, radius, options) {
    const r = radius > 0 ? radius : 0.6;
    const opts = options || {};
    const allowWater = !!opts.allowWater;
    const ignoreBuildings = !!opts.ignoreBuildings;
    let px = x;
    let pz = z;
    let hit = false;

    const limit = WORLD_BOUND - r;
    if (px < -limit) {
      px = -limit;
      hit = true;
    } else if (px > limit) {
      px = limit;
      hit = true;
    }
    if (pz < -limit) {
      pz = -limit;
      hit = true;
    } else if (pz > limit) {
      pz = limit;
      hit = true;
    }

    // Boats (opts.keepInWater) stay inside navigable sea & bounce off piers, islands, bridges, and shore
    if (opts.keepInWater) {
      for (let pass = 0; pass < 2; pass++) {
        // Keep clear of wooden piers
        for (let i = 0; i < _piers.length; i++) {
          const p = _piers[i];
          const res = resolveAABB(px, pz, r, p.minX, p.maxX, p.minZ, p.maxZ);
          if (res.hit) {
            px = res.x;
            pz = res.z;
            hit = true;
          }
        }
        // Keep clear of islands and island bridges
        for (let i = 0; i < _islandBoxes.length; i++) {
          const b = _islandBoxes[i];
          const res = resolveAABB(px, pz, r, b.minX, b.maxX, b.minZ, b.maxZ);
          if (res.hit) {
            px = res.x;
            pz = res.z;
            hit = true;
          }
        }
        // Keep inside L-shaped navigable ocean (West Sea [-760..-244, -44..760] U South Sea [-760..214, 244..760])
        if (pz < -44 + r) {
          pz = -44 + r;
          hit = true;
        }
        if (px > -244 - r && pz < 244 + r) {
          const pushWest = px - (-244 - r);
          const pushSouth = (244 + r) - pz;
          if (pushWest < pushSouth) {
            px = -244 - r;
          } else {
            pz = 244 + r;
          }
          hit = true;
        }
        if (px > 214 - r && pz >= 244 - r) {
          px = 214 - r;
          hit = true;
        }
      }
    }

    if (ignoreBuildings && allowWater) {
      return { x: px, z: pz, hit: hit };
    }

    // Land/car entities (!allowWater) stay out of expanded West/South Sea while walking freely on islands, piers & bridges
    if (!allowWater && !isPointOnRoad(px, pz) && !isPointOnPier(px, pz) && !isPointOnIsland(px, pz)) {
      const inWestSea = px < -244 + r && pz > -44 - r;
      const inSouthSea = pz > 244 - r && px < 214 + r;
      if (inWestSea || inSouthSea) {
        // Check if near an island/pier/bridge first so island explorers bounce smoothly back onto their island
        let clampedToSafe = false;
        let bestDistSq = 28 * 28;
        let bestX = px;
        let bestZ = pz;
        const safeBoxes = _islandBoxes.concat(_piers);
        for (let i = 0; i < safeBoxes.length; i++) {
          const b = safeBoxes[i];
          const cx = clamp(px, b.minX + r, b.maxX - r);
          const cz = clamp(pz, b.minZ + r, b.maxZ - r);
          const dSq = (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestX = cx;
            bestZ = cz;
            clampedToSafe = true;
          }
        }
        if (clampedToSafe) {
          px = bestX;
          pz = bestZ;
          hit = true;
        } else {
          // Push smoothly onto mainland shoreline
          const dNorth = inWestSea && !inSouthSea ? Math.abs(pz - (-44 - r)) : 9999;
          const dWest = inWestSea ? Math.abs(px - (-244 + r)) : 9999;
          const dSouth = inSouthSea ? Math.abs(pz - (244 - r)) : 9999;
          const dEast = inSouthSea ? Math.abs(px - (214 + r)) : 9999;
          const m = Math.min(dNorth, dWest, dSouth, dEast);
          if (m === dWest) px = -244 + r;
          else if (m === dSouth) pz = 244 - r;
          else if (m === dNorth) pz = -44 - r;
          else px = 214 + r;
          hit = true;
        }
      }
    }

    for (let pass = 0; pass < 2; pass++) {
      const gx0 = Math.floor((px - r - 1) / CELL_SIZE);
      const gx1 = Math.floor((px + r + 1) / CELL_SIZE);
      const gz0 = Math.floor((pz - r - 1) / CELL_SIZE);
      const gz1 = Math.floor((pz + r + 1) / CELL_SIZE);
      const checked = new Set();

      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gz = gz0; gz <= gz1; gz++) {
          const bucket = _colliderGrid.get(gridKey(gx, gz));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const idx = bucket[i];
            if (checked.has(idx)) continue;
            checked.add(idx);

            const c = _colliders[idx];
            if (c.isWater && allowWater) continue;
            if (!c.isWater && ignoreBuildings) continue;

            const res = resolveAABB(px, pz, r, c.minX, c.maxX, c.minZ, c.maxZ);
            if (res.hit) {
              px = res.x;
              pz = res.z;
              hit = true;
            }
          }
        }
      }
    }

    return { x: px, z: pz, hit: hit };
  }

  // ---------- Procedural Textures ----------

  function makeCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }

  function createAsphaltTexture() {
    const c = makeCanvas(256, 256);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#22262e";
    ctx.fillRect(0, 0, 256, 256);

    // Subtle weathered aggregate noise
    for (let i = 0; i < 4200; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 256;
      const v = 24 + Math.floor(Math.random() * 28);
      ctx.fillStyle = "rgb(" + v + "," + (v + 2) + "," + (v + 5) + ")";
      ctx.fillRect(x, y, Math.random() < 0.7 ? 2 : 1, 2);
    }

    // Subtle longitudinal tire-wear tracks in both lanes
    ctx.fillStyle = "rgba(12, 14, 18, 0.24)";
    ctx.fillRect(48, 0, 22, 256);
    ctx.fillRect(82, 0, 22, 256);
    ctx.fillRect(152, 0, 22, 256);
    ctx.fillRect(186, 0, 22, 256);

    // Subtle tar crack lines
    ctx.strokeStyle = "rgba(14, 16, 20, 0.48)";
    ctx.lineWidth = 1.4;
    for (let t = 0; t < 6; t++) {
      let cx = 20 + Math.random() * 216;
      let cy = Math.random() * 256;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let s = 0; s < 5; s++) {
        cx += (Math.random() - 0.5) * 18;
        cy += 10 + Math.random() * 14;
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }

    // Crisp white road edge lines
    ctx.fillStyle = "rgba(246, 249, 255, 0.92)";
    ctx.fillRect(5, 0, 4, 256);
    ctx.fillRect(247, 0, 4, 256);

    // High-contrast double yellow center line
    ctx.fillStyle = "#ffd12e";
    ctx.fillRect(122, 0, 4, 256);
    ctx.fillRect(130, 0, 4, 256);

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 26);
    tex.anisotropy = 8;
    return tex;
  }

  function createIntersectionTexture() {
    const c = makeCanvas(256, 256);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#20242c";
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2400; i++) {
      const v = 24 + Math.floor(Math.random() * 24);
      ctx.fillStyle = "rgb(" + v + "," + (v + 2) + "," + (v + 5) + ")";
      ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
    }

    // Subtle tar seams
    ctx.strokeStyle = "rgba(12, 14, 18, 0.4)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(36, 36, 184, 184);

    // Crisp zebra crosswalks on all 4 edges of the intersection tile
    ctx.fillStyle = "rgba(248, 251, 255, 0.94)";
    for (let k = 28; k <= 216; k += 22) {
      ctx.fillRect(k, 8, 12, 28);
      ctx.fillRect(k, 220, 12, 28);
      ctx.fillRect(8, k, 28, 12);
      ctx.fillRect(220, k, 28, 12);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 8;
    return tex;
  }

  function createSidewalkTexture() {
    const c = makeCanvas(128, 128);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#a5abb4";
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 900; i++) {
      const v = 148 + Math.floor(Math.random() * 28);
      ctx.fillStyle = "rgb(" + v + "," + v + "," + (v + 3) + ")";
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
    }
    ctx.strokeStyle = "rgba(52, 58, 68, 0.45)";
    ctx.lineWidth = 2;
    for (let p = 0; p <= 128; p += 32) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 128);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(128, p);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(8, 8);
    tex.anisotropy = 8;
    return tex;
  }

  function createGrassTexture(baseHex, speckHex) {
    const c = makeCanvas(128, 128);
    const ctx = c.getContext("2d");
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = speckHex;
    for (let i = 0; i < 1600; i++) {
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(16, 16);
    return tex;
  }

  function createWaterTexture() {
    const c = makeCanvas(256, 256);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#1684bc";
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 6) {
      for (let x = 0; x < 256; x += 12) {
        const wave = Math.sin(x * 0.12 + y * 0.08) * 0.5 + 0.5;
        ctx.fillStyle = wave > 0.55 ? "rgba(175, 242, 255, 0.28)" : "rgba(7, 46, 84, 0.24)";
        ctx.fillRect(x, y, 10, 3);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(14, 14);
    tex.anisotropy = 8;
    return tex;
  }

  function createWaterBumpTexture() {
    const c = makeCanvas(256, 256);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#808080";
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 4) {
      for (let x = 0; x < 256; x += 4) {
        const h =
          Math.sin(x * 0.14 + y * 0.09) * 0.45 +
          Math.cos(x * 0.07 - y * 0.16) * 0.35 +
          (Math.random() - 0.5) * 0.2;
        const g = clamp(Math.floor(128 + h * 95), 0, 255);
        ctx.fillStyle = "rgb(" + g + "," + g + "," + g + ")";
        ctx.fillRect(x, y, 4, 4);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(16, 16);
    tex.anisotropy = 4;
    return tex;
  }

  function createFoamTexture() {
    const c = makeCanvas(128, 64);
    const ctx = c.getContext("2d");
    const grad = ctx.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0, "rgba(245, 252, 255, 0.85)");
    grad.addColorStop(0.45, "rgba(225, 248, 255, 0.45)");
    grad.addColorStop(1, "rgba(210, 245, 255, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 64);
    for (let i = 0; i < 160; i++) {
      ctx.fillStyle = "rgba(255, 255, 255, 0.42)";
      ctx.fillRect(Math.random() * 128, Math.random() * 36, 3 + Math.random() * 6, 2);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(6, 1);
    return tex;
  }

  function createSkyscraperFacade(baseColor, glowTint, cols, rows) {
    const dc = makeCanvas(256, 512);
    const dctx = dc.getContext("2d");
    const ec = makeCanvas(256, 512);
    const ectx = ec.getContext("2d");

    dctx.fillStyle = baseColor;
    dctx.fillRect(0, 0, 256, 512);
    ectx.fillStyle = "#000000";
    ectx.fillRect(0, 0, 256, 512);

    const padX = 256 / cols;
    const padY = 512 / rows;
    const winW = padX * 0.66;
    const winH = padY * 0.62;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const wx = c * padX + padX * 0.17;
        const wy = r * padY + padY * 0.19;
        // Recessed window sill & glass gradient
        dctx.fillStyle = "#0d1622";
        dctx.fillRect(wx - 1, wy - 1, winW + 2, winH + 2);
        const wGrad = dctx.createLinearGradient(wx, wy, wx, wy + winH);
        wGrad.addColorStop(0, "#24476b");
        wGrad.addColorStop(0.55, "#15283d");
        wGrad.addColorStop(1, "#0f1b29");
        dctx.fillStyle = wGrad;
        dctx.fillRect(wx, wy, winW, winH);
        // Subtle diagonal sky specular reflection
        dctx.fillStyle = "rgba(170, 225, 255, 0.22)";
        dctx.fillRect(wx + 2, wy + 2, Math.max(2, winW - 4), Math.max(2, winH * 0.28));

        // ~62% of office/apartment windows lit at night
        const lit = rand() < 0.62;
        if (lit) {
          const warm = rand() < 0.5;
          ectx.fillStyle = warm ? "#ffe18f" : glowTint;
          ectx.fillRect(wx + 2, wy + 2, Math.max(2, winW - 4), Math.max(2, winH - 4));
        }
      }
    }

    // Horizontal spandrel & vertical curtain-wall mullions
    dctx.fillStyle = "rgba(0,0,0,0.42)";
    for (let r = 0; r < rows; r++) {
      dctx.fillRect(0, r * padY, 256, 3);
    }
    for (let c = 0; c < cols; c++) {
      dctx.fillRect(c * padX, 0, 2, 512);
    }

    const map = new THREE.CanvasTexture(dc);
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 8;
    const emissiveMap = new THREE.CanvasTexture(ec);
    emissiveMap.wrapS = THREE.RepeatWrapping;
    emissiveMap.wrapT = THREE.RepeatWrapping;
    emissiveMap.anisotropy = 8;

    return { map: map, emissiveMap: emissiveMap };
  }

  function createStorefrontTexture(trimHex) {
    const dc = makeCanvas(256, 96);
    const dctx = dc.getContext("2d");
    const ec = makeCanvas(256, 96);
    const ectx = ec.getContext("2d");
    dctx.fillStyle = trimHex || "#272d38";
    dctx.fillRect(0, 0, 256, 96);
    ectx.fillStyle = "#000000";
    ectx.fillRect(0, 0, 256, 96);

    for (let b = 0; b < 4; b++) {
      const x0 = b * 64 + 6;
      dctx.fillStyle = "#182838";
      dctx.fillRect(x0, 20, 52, 64);
      dctx.fillStyle = "rgba(180, 230, 255, 0.22)";
      dctx.fillRect(x0 + 3, 24, 46, 18);
      ectx.fillStyle = b % 2 === 0 ? "#ffd98a" : "#b8f0ff";
      ectx.fillRect(x0 + 4, 24, 44, 54);
    }
    const map = new THREE.CanvasTexture(dc);
    const emissiveMap = new THREE.CanvasTexture(ec);
    map.anisotropy = 4;
    return { map: map, emissiveMap: emissiveMap };
  }

  function createShingleTexture(baseHex) {
    const c = makeCanvas(128, 128);
    const ctx = c.getContext("2d");
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 12) {
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.fillRect(0, y, 128, 2);
      const off = (y / 12) % 2 === 0 ? 0 : 12;
      for (let x = off; x < 128; x += 24) {
        ctx.fillRect(x, y, 2, 12);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 3);
    return tex;
  }

  function createStuccoTexture(baseHex) {
    const c = makeCanvas(128, 128);
    const ctx = c.getContext("2d");
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = Math.random() < 0.5 ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)";
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
    }
    // Trim band + windows
    ctx.fillStyle = "#223447";
    ctx.fillRect(16, 36, 26, 34);
    ctx.fillRect(86, 36, 26, 34);
    ctx.strokeStyle = "#f2f4f7";
    ctx.lineWidth = 3;
    ctx.strokeRect(16, 36, 26, 34);
    ctx.strokeRect(86, 36, 26, 34);
    return new THREE.CanvasTexture(c);
  }

  function createBarkTexture(baseHex) {
    const c = makeCanvas(64, 128);
    const ctx = c.getContext("2d");
    ctx.fillStyle = baseHex || "#63462e";
    ctx.fillRect(0, 0, 64, 128);
    for (let i = 0; i < 140; i++) {
      ctx.fillStyle = Math.random() < 0.5 ? "rgba(0,0,0,0.22)" : "rgba(255,230,200,0.1)";
      ctx.fillRect(Math.random() * 64, Math.random() * 128, 2, 8 + Math.random() * 14);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  function createNeonSignTexture(label, fgColor, bgColor) {
    const c = makeCanvas(256, 96);
    const ctx = c.getContext("2d");
    ctx.fillStyle = bgColor || "#0b0d1c";
    ctx.fillRect(0, 0, 256, 96);

    ctx.strokeStyle = fgColor;
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, 244, 84);

    ctx.fillStyle = fgColor;
    ctx.shadowColor = fgColor;
    ctx.shadowBlur = 14;
    ctx.font = "bold 36px Impact, Arial Black, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 128, 50);

    const tex = new THREE.CanvasTexture(c);
    return tex;
  }

  function createContainerTexture(baseHex) {
    const c = makeCanvas(128, 64);
    const ctx = c.getContext("2d");
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 128, 64);
    for (let x = 0; x < 128; x += 8) {
      ctx.fillStyle = "rgba(0,0,0,0.18)";
      ctx.fillRect(x, 0, 3, 64);
      ctx.fillStyle = "rgba(255,255,255,0.1)";
      ctx.fillRect(x + 3, 0, 2, 64);
    }
    ctx.strokeStyle = "rgba(0,0,0,0.35)";
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 124, 60);
    return new THREE.CanvasTexture(c);
  }

  function createRampTexture() {
    const c = makeCanvas(128, 256);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#363b45";
    ctx.fillRect(0, 0, 128, 256);

    // Hazard chevron stripes & side rails
    ctx.fillStyle = "#f5b82e";
    for (let y = 12; y < 256; y += 36) {
      ctx.beginPath();
      ctx.moveTo(20, y + 18);
      ctx.lineTo(64, y);
      ctx.lineTo(108, y + 18);
      ctx.lineTo(108, y + 28);
      ctx.lineTo(64, y + 10);
      ctx.lineTo(20, y + 28);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = "#ff5a36";
    ctx.fillRect(0, 0, 10, 256);
    ctx.fillRect(118, 0, 10, 256);

    const tex = new THREE.CanvasTexture(c);
    return tex;
  }

  function createHelipadTexture() {
    const c = makeCanvas(128, 128);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#30353e";
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = "#f2c94c";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(64, 64, 48, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#f2f2f2";
    ctx.fillRect(42, 34, 10, 60);
    ctx.fillRect(76, 34, 10, 60);
    ctx.fillRect(42, 59, 44, 10);
    return new THREE.CanvasTexture(c);
  }

  // ---------- Scene Builders ----------

  function buildEnvironmentMap(scene, renderer) {
    if (!renderer || typeof THREE.PMREMGenerator !== "function") return;
    try {
      if (_envRT) {
        _envRT.dispose();
        _envRT = null;
      }
      const envScene = new THREE.Scene();
      const skyGeo = new THREE.SphereGeometry(60, 20, 12);
      const pos = skyGeo.attributes.position;
      const cols = new Float32Array(pos.count * 3);
      const cTop = new THREE.Color(0x287be8);
      const cHor = new THREE.Color(0xbce3ff);
      const cBot = new THREE.Color(0x3a4854);
      const tmp = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        const ny = pos.getY(i) / 60;
        if (ny >= 0) {
          tmp.copy(cHor).lerp(cTop, Math.pow(ny, 0.55));
        } else {
          tmp.copy(cHor).lerp(cBot, Math.min(1, -ny * 2.2));
        }
        cols[i * 3] = tmp.r;
        cols[i * 3 + 1] = tmp.g;
        cols[i * 3 + 2] = tmp.b;
      }
      skyGeo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
      const skyM = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
      envScene.add(new THREE.Mesh(skyGeo, skyM));

      // Bright warm sun hotspot in envMap for crisp car & glass specular highlights
      const sunDisc = new THREE.Mesh(
        new THREE.SphereGeometry(6, 12, 8),
        new THREE.MeshBasicMaterial({ color: 0xfff8df })
      );
      sunDisc.position.set(28, 36, -16);
      envScene.add(sunDisc);

      const pmrem = new THREE.PMREMGenerator(renderer);
      if (typeof pmrem.compileEquirectangularShader === "function") {
        pmrem.compileEquirectangularShader();
      }
      _envRT = pmrem.fromScene(envScene, 0.035);
      scene.environment = _envRT.texture;
      pmrem.dispose();
      skyGeo.dispose();
      skyM.dispose();
    } catch (e) {
      // Ignore PMREM failures in headless/mock environments
    }
  }

  function buildDistantHeadlands() {
    const headlandMat = new THREE.MeshStandardMaterial({ color: 0x2c5737, roughness: 0.92 });
    const addHeadland = (cx, cz, rx, rz, height) => {
      const geo = new THREE.ConeGeometry(1, height, 10);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vy = pos.getY(i);
        const vz = pos.getZ(i);
        const wobble = 1 + 0.16 * Math.sin(vx * 5 + vz * 4);
        pos.setX(i, vx * rx * wobble);
        pos.setZ(i, vz * rz * wobble);
        pos.setY(i, vy + height * 0.42);
      }
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, headlandMat);
      m.position.set(cx, -1.5, cz);
      _worldGroup.add(m);
    };

    // Expansive distant coastal headlands beyond playable [-760, 760] sea horizon
    addHeadland(-890, 120, 85, 180, 56);
    addHeadland(-900, 480, 95, 195, 68);
    addHeadland(-780, 890, 165, 88, 58);
    addHeadland(-360, 910, 210, 86, 48);
    addHeadland(80, 900, 160, 82, 42);
  }

  function buildSkyAndLights(scene, renderer) {
    buildEnvironmentMap(scene, renderer);
    // Vertex-colored sky dome for smooth horizon -> zenith gradient
    const skyGeo = new THREE.SphereGeometry(1450, 28, 18);
    const pos = skyGeo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    skyGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    _skyMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    _skyDome = new THREE.Mesh(skyGeo, _skyMat);
    scene.add(_skyDome);

    // Night stars
    const starCount = 620;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(0.12 + Math.random() * 0.88);
      const rad = 1350;
      starPos[i * 3] = rad * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = rad * Math.cos(phi);
      starPos[i * 3 + 2] = rad * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 3.4,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false,
    });
    _stars = new THREE.Points(starGeo, starMat);
    scene.add(_stars);

    // Sun & Moon
    _sunMesh = new THREE.Mesh(
      new THREE.SphereGeometry(34, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xfff0b5, fog: false })
    );
    scene.add(_sunMesh);

    _moonMesh = new THREE.Mesh(
      new THREE.SphereGeometry(22, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xdbe8ff, fog: false })
    );
    scene.add(_moonMesh);

    // Drifting puffy clouds across expanded sky
    const cloudGeo = new THREE.DodecahedronGeometry(1, 1);
    const cloudMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.86,
      fog: false,
    });
    for (let i = 0; i < 36; i++) {
      const cg = new THREE.Group();
      const puffs = 3 + Math.floor(rand() * 3);
      for (let p = 0; p < puffs; p++) {
        const m = new THREE.Mesh(cloudGeo, cloudMat);
        m.position.set((p - puffs / 2) * 14, randRange(-2, 3), randRange(-6, 6));
        m.scale.set(randRange(14, 24), randRange(6, 9.5), randRange(10, 18));
        cg.add(m);
      }
      cg.position.set(randRange(-780, 780), randRange(140, 210), randRange(-780, 780));
      cg.userData.speed = randRange(3.0, 6.5);
      cg.userData.mat = cloudMat;
      _worldGroup.add(cg);
      _clouds.push(cg);
    }

    // Lighting
    _ambientLight = new THREE.AmbientLight(0x8aa4c8, 0.32);
    scene.add(_ambientLight);

    _hemiLight = new THREE.HemisphereLight(0x9ed4ff, 0x38424d, 0.65);
    scene.add(_hemiLight);

    _dirLight = new THREE.DirectionalLight(0xfff4de, 1.15);
    _dirLight.position.set(180, 280, 140);
    _dirLight.castShadow = true;
    _dirLight.shadow.mapSize.width = 2048;
    _dirLight.shadow.mapSize.height = 2048;
    _dirLight.shadow.camera.near = 20;
    _dirLight.shadow.camera.far = 1100;
    const d = 420;
    _dirLight.shadow.camera.left = -d;
    _dirLight.shadow.camera.right = d;
    _dirLight.shadow.camera.top = d;
    _dirLight.shadow.camera.bottom = -d;
    _dirLight.shadow.bias = -0.0007;
    scene.add(_dirLight);

    scene.fog = new THREE.FogExp2(0x88ccff, 0.00028);
  }

  function updateAtmosphere(timeOfDay01, scene) {
    if (!_skyDome) return;
    const t = ((timeOfDay01 % 1) + 1) % 1;
    const targetScene = scene || _scene;

    // Sun angle: 0.25 dawn (horizon east), 0.5 noon (zenith), 0.75 dusk (horizon west)
    const angle = (t - 0.25) * Math.PI * 2;
    const sunY = Math.sin(angle);
    const sunX = Math.cos(angle);
    const sunZ = -0.28;

    const orbitR = 1200;
    _sunMesh.position.set(sunX * orbitR, sunY * orbitR, sunZ * orbitR);
    _moonMesh.position.set(-sunX * orbitR, -sunY * orbitR, -sunZ * orbitR);
    _sunMesh.visible = sunY > -0.14;
    _moonMesh.visible = sunY < 0.14;

    // Compute sky colors across dawn / day / dusk / night
    const dayFactor = smoothstep(-0.08, 0.24, sunY);
    const duskWindow = Math.exp(-Math.pow((sunY - 0.04) / 0.16, 2));
    const isMorning = sunX > 0;

    _cZenith.copy(_cNightZenith).lerp(_cDayZenith, dayFactor);
    _cHorizon.copy(_cNightHorizon).lerp(_cDayHorizon, dayFactor);

    if (duskWindow > 0.02) {
      const zTint = isMorning ? _cDawnZenith : _cDuskZenith;
      const hTint = isMorning ? _cDawnHorizon : _cDuskHorizon;
      _cZenith.lerp(zTint, duskWindow * 0.72);
      _cHorizon.lerp(hTint, duskWindow * 0.85);
    }

    // Update sky dome vertex colors
    const pos = _skyDome.geometry.attributes.position;
    const col = _skyDome.geometry.attributes.color;
    for (let i = 0; i < pos.count; i++) {
      const ny = clamp(pos.getY(i) / 1450, 0, 1);
      const blend = Math.pow(ny, 0.55);
      const r = _cHorizon.r + (_cZenith.r - _cHorizon.r) * blend;
      const g = _cHorizon.g + (_cZenith.g - _cHorizon.g) * blend;
      const b = _cHorizon.b + (_cZenith.b - _cHorizon.b) * blend;
      col.setXYZ(i, r, g, b);
    }
    col.needsUpdate = true;

    // Stars visibility
    _stars.material.opacity = clamp((0.1 - sunY) * 3.5, 0, 0.9);
    _stars.rotation.y = t * Math.PI * 0.4;

    // Directional light follows sun by day, moon by night (strong crisp contrast)
    if (sunY >= -0.05) {
      _dirLight.position.set(sunX * 320, Math.max(50, sunY * 320), sunZ * 320);
      _cSun.setHex(0xfff6e5).lerp(_cDuskHorizon, duskWindow * 0.6);
      _dirLight.color.copy(_cSun);
      _dirLight.intensity = 0.42 + dayFactor * 1.12;
    } else {
      _dirLight.position.set(-sunX * 300, Math.max(60, -sunY * 300), -sunZ * 300);
      _dirLight.color.setHex(0x88b2f2);
      _dirLight.intensity = 0.4;
    }

    _hemiLight.color.copy(_cZenith).lerp(_cHorizon, 0.45);
    _hemiLight.groundColor.setHex(0x28303b).lerp(new THREE.Color(0x636b73), dayFactor);
    _hemiLight.intensity = 0.36 + dayFactor * 0.54;
    _ambientLight.intensity = 0.18 + dayFactor * 0.18;

    if (targetScene && targetScene.fog) {
      _cFog.copy(_cHorizon);
      targetScene.fog.color.copy(_cFog);
      targetScene.fog.density = 0.00028 + (1 - dayFactor) * 0.00020;
    }

    // Cloud tint
    if (_clouds.length > 0) {
      const cMat = _clouds[0].userData.mat;
      cMat.color.copy(_cCloudNight).lerp(_cCloudDay, dayFactor);
      if (duskWindow > 0.05) cMat.color.lerp(_cCloudSunset, duskWindow * 0.75);
    }

    // Water color
    for (let i = 0; i < _waterMeshes.length; i++) {
      _waterMeshes[i].material.color.copy(_cWaterNight).lerp(_cWaterDay, dayFactor);
    }

    // Night illumination (windows, streetlights, neon)
    const nightAmt = smoothstep(0.18, -0.08, sunY);
    for (let i = 0; i < _windowMats.length; i++) {
      _windowMats[i].emissiveIntensity = 0.08 + nightAmt * 1.15;
    }
    if (_streetLightBulbMat) {
      _streetLightBulbMat.emissiveIntensity = 0.15 + nightAmt * 1.85;
    }
    if (_streetLightHaloMat) {
      _streetLightHaloMat.opacity = nightAmt * 0.38;
    }
  }

  // ---------- Terrain, Ocean, Roads, Sidewalks ----------

  function buildBaseTerrain() {
    // Main flat city & harbor seabed base covering full 1520x1520 open world
    const groundGeo = new THREE.PlaneGeometry(1760, 1760);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshStandardMaterial({ color: 0x3b4440, roughness: 0.95 });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.y = -0.06;
    ground.receiveShadow = true;
    _worldGroup.add(ground);

    // Sculpted rolling hills for North Redwood Park & Redwood Canyon Countryside
    const hillGeo = new THREE.PlaneGeometry(1520, 1520, 112, 112);
    hillGeo.rotateX(-Math.PI / 2);
    const pos = hillGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const pz = pos.getZ(i);
      const hy = getHillHeight(px, pz);
      pos.setY(i, hy > 0.02 ? hy : -0.5);
    }
    hillGeo.computeVertexNormals();
    const hillTex = createGrassTexture("#2d5a34", "#244929");
    hillTex.repeat.set(32, 32);
    const hillMat = new THREE.MeshStandardMaterial({ map: hillTex, roughness: 0.92 });
    const hillMesh = new THREE.Mesh(hillGeo, hillMat);
    hillMesh.receiveShadow = true;
    _worldGroup.add(hillMesh);

    // North-East Countryside grass lawn
    const neLawn = new THREE.Mesh(
      new THREE.PlaneGeometry(520, 500),
      new THREE.MeshStandardMaterial({ map: createGrassTexture("#3f6f3b", "#345d31"), roughness: 0.92 })
    );
    neLawn.rotation.x = -Math.PI / 2;
    neLawn.position.set(500, -0.028, -510);
    neLawn.receiveShadow = true;
    _worldGroup.add(neLawn);

    // East Redrock Desert terracotta sand (x in [240, 760], z in [-260, 244])
    const desertTex = createGrassTexture("#c78353", "#b16f43");
    desertTex.repeat.set(24, 24);
    const desertFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(530, 510),
      new THREE.MeshStandardMaterial({ map: desertTex, roughness: 0.92 })
    );
    desertFloor.rotation.x = -Math.PI / 2;
    desertFloor.position.set(505, -0.025, -8);
    desertFloor.receiveShadow = true;
    _worldGroup.add(desertFloor);

    // South-East Sunburst coastal beach sand & Horizon International Airport tarmac
    const beachStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 520),
      new THREE.MeshStandardMaterial({ color: 0xe3cb95, roughness: 0.9 })
    );
    beachStrip.rotation.x = -Math.PI / 2;
    beachStrip.position.set(248, -0.02, 500);
    beachStrip.receiveShadow = true;
    _worldGroup.add(beachStrip);

    const airportGround = new THREE.Mesh(
      new THREE.PlaneGeometry(510, 520),
      new THREE.MeshStandardMaterial({ color: 0x565d66, roughness: 0.88 })
    );
    airportGround.rotation.x = -Math.PI / 2;
    airportGround.position.set(510, -0.022, 500);
    airportGround.receiveShadow = true;
    _worldGroup.add(airportGround);
  }

  function addWaterBody(cx, cz, w, d, skipAutoCollider) {
    if (!_waterTex) {
      _waterTex = createWaterTexture();
    }
    if (!_waterBumpTex) {
      _waterBumpTex = createWaterBumpTexture();
    }
    const mat = new THREE.MeshStandardMaterial({
      color: 0x1686bd,
      map: _waterTex,
      bumpMap: _waterBumpTex,
      bumpScale: 0.42,
      roughness: 0.15,
      metalness: 0.25,
      envMapIntensity: 1.25,
      transparent: true,
      opacity: 0.92,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(cx, -0.18, cz);
    mesh.receiveShadow = true;
    _worldGroup.add(mesh);
    _waterMeshes.push(mesh);

    const zObj = {
      minX: cx - w / 2,
      maxX: cx + w / 2,
      minZ: cz - d / 2,
      maxZ: cz + d / 2,
    };
    _waterZones.push(zObj);
    if (!skipAutoCollider) {
      addBoxCollider(cx, cz, w, d, true);
    }
    _minimapWater.push({ x: cx, z: cz, w: w, d: d });
  }

  function buildOceanAndLakes() {
    // Expanded West Open Sea (x in [-760, -244], z in [-44, 760])
    addWaterBody(-502, 358, 516, 804, true);
    // Expanded South Open Sea (x in [-244, 214], z in [244, 760])
    addWaterBody(-15, 502, 458, 516, true);

    // Harbor dock basin inside block (-180, 180)
    addWaterBody(-180, 180, 46, 46, false);

    // Redwood Park central lake inside block (0, -180), split around wooden dock (-3..3, -170..-154)
    addWaterBody(0, -180, 46, 38, true);
    addCollider(-23, 23, -199, -170, true);
    addCollider(-23, -3, -170, -161, true);
    addCollider(3, 23, -170, -161, true);

    // Shoreline animated white foam strips hugging seawalls, piers, basin & lake
    const foamMat = new THREE.MeshBasicMaterial({
      map: createFoamTexture(),
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const addFoamStrip = (cx, cz, len, depth, rotY) => {
      const fm = new THREE.Mesh(new THREE.PlaneGeometry(len, depth), foamMat);
      fm.rotation.x = -Math.PI / 2;
      fm.rotation.z = rotY || 0;
      fm.position.set(cx, -0.13, cz);
      fm.userData.baseX = cx;
      fm.userData.baseZ = cz;
      fm.userData.phase = rand() * Math.PI * 2;
      _worldGroup.add(fm);
      _foamMeshes.push(fm);
    };
    addFoamStrip(-245.5, 100, 288, 3.8, Math.PI / 2);
    addFoamStrip(-15, 245.5, 458, 3.8, 0);
    addFoamStrip(212.5, 502, 516, 4.2, -Math.PI / 2);
    // Foam around West & South piers
    addFoamStrip(-279, -5.4, 74, 2.2, Math.PI);
    addFoamStrip(-279, 5.4, 74, 2.2, 0);
    addFoamStrip(-84.6, 279, 74, 2.2, -Math.PI / 2);
    addFoamStrip(-95.4, 279, 74, 2.2, Math.PI / 2);
    // Foam inside Harbor Basin & Redwood Lake
    addFoamStrip(-180, 158.5, 44, 2.0, 0);
    addFoamStrip(-180, 201.5, 44, 2.0, Math.PI);
    addFoamStrip(0, -162.5, 44, 1.8, Math.PI);
    addFoamStrip(0, -197.5, 44, 1.8, 0);

    // Concrete seawall curbs with openings at coastal boat-launch ramps and wooden piers
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x868e98, roughness: 0.85 });
    const addSeawall = (x, z, w, d) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.9, d), wallMat);
      m.position.set(x, 0.1, z);
      m.receiveShadow = true;
      m.castShadow = true;
      _worldGroup.add(m);
    };
    addSeawall(-242, -23.5, 3, 27);
    addSeawall(-242, 23.5, 3, 27);
    addSeawall(-242, 90, 3, 74);
    addSeawall(-242, 180, 3, 74);
    addSeawall(-242, 238, 3, 10);

    addSeawall(-180, 242, 74, 3);
    addSeawall(-113.5, 242, 27, 3);
    addSeawall(-66.5, 242, 27, 3);
    addSeawall(0, 242, 74, 3);
    addSeawall(90, 242, 74, 3);
    addSeawall(178, 242, 68, 3);

    // Basin rim
    addSeawall(-180, 156, 50, 2.5);
    addSeawall(-180, 204, 50, 2.5);
    addSeawall(-204, 180, 2.5, 48);
    addSeawall(-156, 180, 2.5, 48);
  }

  function buildRoadsAndSidewalks() {
    const roadTex = createAsphaltTexture();
    const interTex = createIntersectionTexture();
    const roadMat = new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.85, metalness: 0.05 });
    const interMat = new THREE.MeshStandardMaterial({ map: interTex, roughness: 0.85, metalness: 0.05 });

    // North-South roads (city + outer ring highways)
    for (let i = 0; i < ROAD_COORDS.length; i++) {
      const rx = ROAD_COORDS[i];
      const rng = getRoadRangeNS(rx);
      const len = rng.max - rng.min;
      const cz = (rng.min + rng.max) / 2;
      const rTex = roadTex.clone();
      rTex.repeat.set(1, Math.max(8, Math.round(len / 25)));
      rTex.needsUpdate = true;
      const geo = new THREE.PlaneGeometry(ROAD_WIDTH, len);
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({ map: rTex, roughness: 0.85, metalness: 0.05 })
      );
      mesh.position.set(rx, 0.01, cz);
      mesh.receiveShadow = true;
      _worldGroup.add(mesh);

      _minimapRoads.push({ x: rx, z: cz, w: ROAD_WIDTH, d: len });
    }

    // East-West roads (city + outer ring highways)
    for (let i = 0; i < ROAD_COORDS.length; i++) {
      const rz = ROAD_COORDS[i];
      const rng = getRoadRangeEW(rz);
      const len = rng.max - rng.min;
      const cx = (rng.min + rng.max) / 2;
      const rTex = roadTex.clone();
      rTex.repeat.set(1, Math.max(8, Math.round(len / 25)));
      rTex.needsUpdate = true;
      const geo = new THREE.PlaneGeometry(ROAD_WIDTH, len);
      geo.rotateX(-Math.PI / 2);
      geo.rotateY(Math.PI / 2);
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({ map: rTex, roughness: 0.85, metalness: 0.05 })
      );
      mesh.position.set(cx, 0.015, rz);
      mesh.receiveShadow = true;
      _worldGroup.add(mesh);

      _minimapRoads.push({ x: cx, z: rz, w: len, d: ROAD_WIDTH });
    }

    // Intersections with crosswalks (where N-S & E-W roads genuinely meet)
    const interGeo = new THREE.PlaneGeometry(ROAD_WIDTH + 1, ROAD_WIDTH + 1);
    interGeo.rotateX(-Math.PI / 2);
    for (let ix = 0; ix < ROAD_COORDS.length; ix++) {
      const rx = ROAD_COORDS[ix];
      const ns = getRoadRangeNS(rx);
      for (let iz = 0; iz < ROAD_COORDS.length; iz++) {
        const rz = ROAD_COORDS[iz];
        const ew = getRoadRangeEW(rz);
        if (rz >= ns.min && rz <= ns.max && rx >= ew.min && rx <= ew.max) {
          const m = new THREE.Mesh(interGeo, interMat);
          m.position.set(rx, 0.025, rz);
          m.receiveShadow = true;
          _worldGroup.add(m);
        }
      }
    }

    // Concrete boat-launch ramps sloping into the ocean at the end of coastal Harbor Docks roads
    const rampDeckMat = new THREE.MeshLambertMaterial({ color: 0x7b838d });
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xf7b824 });
    const addBoatRamp = (cx, cz, w, d, axis) => {
      const len = axis === "x" ? w : d;
      const rampGeo = new THREE.BoxGeometry(w, 0.45, d);
      const mesh = new THREE.Mesh(rampGeo, rampDeckMat);
      const slope = Math.atan2(0.68, len);
      if (axis === "x") {
        mesh.rotation.z = slope; // slopes down toward -X
      } else {
        mesh.rotation.x = slope; // slopes down toward +Z
      }
      mesh.position.set(cx, -0.34, cz);
      mesh.receiveShadow = true;
      _worldGroup.add(mesh);

      // Yellow guide curbs along ramp sides
      const curbGeo = new THREE.BoxGeometry(axis === "x" ? len : 0.35, 0.25, axis === "x" ? 0.35 : len);
      [-1, 1].forEach((side) => {
        const curb = new THREE.Mesh(curbGeo, stripeMat);
        if (axis === "x") {
          curb.rotation.z = slope;
          curb.position.set(cx, -0.05, cz + side * (d / 2 - 0.3));
        } else {
          curb.rotation.x = slope;
          curb.position.set(cx + side * (w / 2 - 0.3), -0.05, cz);
        }
        _worldGroup.add(curb);
      });

      _boatRamps.push({
        minX: cx - w / 2,
        maxX: cx + w / 2,
        minZ: cz - d / 2,
        maxZ: cz + d / 2,
        axis: axis,
      });
    };

    // West shore boat-launch ramps at z = 45, 135, 225
    [45, 135, 225].forEach((rz) => addBoatRamp(-247, rz, 12, ROAD_WIDTH - 1, "x"));
    // South shore boat-launch ramps at x = -225, -135, -45, 45, 135
    [-225, -135, -45, 45, 135].forEach((rx) => addBoatRamp(rx, 247, ROAD_WIDTH - 1, 12, "z"));

    // Outer highway walkable shoulders / sidewalkBounds for peds & pickups across ±760 world
    _sidewalkBounds.push(
      { x: 420, z: 390, w: 8, d: 50 },
      { x: -180, z: -405, w: 46, d: 8 },
      { x: 245, z: 420, w: 14, d: 180 },
      { x: -240, z: 120, w: 8, d: 140 },
      { x: 480, z: 130, w: 40, d: 10 },
      { x: -320, z: -315, w: 30, d: 8 }
    );

    // Build raised sidewalk block pads (74x74) for all 25 interior blocks
    const swTex = createSidewalkTexture();
    const swMat = new THREE.MeshStandardMaterial({ map: swTex, roughness: 0.82, metalness: 0.04 });
    const parkGrassMat = new THREE.MeshStandardMaterial({
      map: createGrassTexture("#326939", "#28562e"),
      roughness: 0.92,
    });
    const suburbGrassMat = new THREE.MeshStandardMaterial({
      map: createGrassTexture("#4f8045", "#436e3a"),
      roughness: 0.92,
    });
    const dockConcreteMat = new THREE.MeshStandardMaterial({ color: 0x6a6e75, roughness: 0.85 });

    const blockSize = 74; // 90 - 16
    const swPadGeo = new THREE.BoxGeometry(blockSize, SIDEWALK_HEIGHT, blockSize);

    // Raised granite curbstones around every block perimeter (instanced)
    const curbHGeo = new THREE.BoxGeometry(blockSize, 0.21, 0.55);
    const curbVGeo = new THREE.BoxGeometry(0.55, 0.21, blockSize);
    const curbMat = new THREE.MeshStandardMaterial({ color: 0x7b828c, roughness: 0.78 });
    const curbHM = new THREE.InstancedMesh(curbHGeo, curbMat, 50);
    const curbVM = new THREE.InstancedMesh(curbVGeo, curbMat, 50);
    const curbDummy = new THREE.Object3D();
    let curbIdx = 0;
    for (let ix = 0; ix < BLOCK_CENTERS.length; ix++) {
      for (let iz = 0; iz < BLOCK_CENTERS.length; iz++) {
        const bx = BLOCK_CENTERS[ix];
        const bz = BLOCK_CENTERS[iz];
        curbDummy.position.set(bx, 0.105, bz - blockSize / 2 + 0.27);
        curbDummy.updateMatrix();
        curbHM.setMatrixAt(curbIdx, curbDummy.matrix);
        curbDummy.position.set(bx, 0.105, bz + blockSize / 2 - 0.27);
        curbDummy.updateMatrix();
        curbHM.setMatrixAt(curbIdx + 1, curbDummy.matrix);

        curbDummy.position.set(bx - blockSize / 2 + 0.27, 0.105, bz);
        curbDummy.updateMatrix();
        curbVM.setMatrixAt(curbIdx, curbDummy.matrix);
        curbDummy.position.set(bx + blockSize / 2 - 0.27, 0.105, bz);
        curbDummy.updateMatrix();
        curbVM.setMatrixAt(curbIdx + 1, curbDummy.matrix);
        curbIdx += 2;
      }
    }
    curbHM.instanceMatrix.needsUpdate = true;
    curbVM.instanceMatrix.needsUpdate = true;
    curbHM.receiveShadow = curbVM.receiveShadow = true;
    _worldGroup.add(curbHM, curbVM);

    for (let ix = 0; ix < BLOCK_CENTERS.length; ix++) {
      for (let iz = 0; iz < BLOCK_CENTERS.length; iz++) {
        const bx = BLOCK_CENTERS[ix];
        const bz = BLOCK_CENTERS[iz];
        const dist = getDistrict(bx, bz);

        // Register sidewalk pad
        _sidewalkPads.push({
          minX: bx - blockSize / 2,
          maxX: bx + blockSize / 2,
          minZ: bz - blockSize / 2,
          maxZ: bz + blockSize / 2,
        });

        // Register 4 outer walkable sidewalk strips per block (5m wide along curbs)
        const swW = 5;
        const innerLen = blockSize - swW * 2;
        _sidewalkBounds.push({ x: bx, z: bz - blockSize / 2 + swW / 2, w: blockSize, d: swW });
        _sidewalkBounds.push({ x: bx, z: bz + blockSize / 2 - swW / 2, w: blockSize, d: swW });
        _sidewalkBounds.push({ x: bx - blockSize / 2 + swW / 2, z: bz, w: swW, d: innerLen });
        _sidewalkBounds.push({ x: bx + blockSize / 2 - swW / 2, z: bz, w: swW, d: innerLen });

        // Skip full solid block slab on Harbor Basin block (-180, 180) and Lake block (0, -180)
        if (bx === -180 && bz === 180) {
          // 4 concrete quay strips around the 46x46 harbor basin
          const qTop = new THREE.Mesh(new THREE.BoxGeometry(74, SIDEWALK_HEIGHT, 14), dockConcreteMat);
          qTop.position.set(bx, SIDEWALK_HEIGHT / 2, bz - 30);
          const qBot = qTop.clone();
          qBot.position.z = bz + 30;
          const qLeft = new THREE.Mesh(new THREE.BoxGeometry(14, SIDEWALK_HEIGHT, 46), dockConcreteMat);
          qLeft.position.set(bx - 30, SIDEWALK_HEIGHT / 2, bz);
          const qRight = qLeft.clone();
          qRight.position.x = bx + 30;
          qTop.receiveShadow = qBot.receiveShadow = qLeft.receiveShadow = qRight.receiveShadow = true;
          _worldGroup.add(qTop, qBot, qLeft, qRight);
          continue;
        }

        if (bx === 0 && bz === -180) {
          // Park lawn strips around the 46x38 Redwood Lake
          const pTop = new THREE.Mesh(new THREE.BoxGeometry(74, SIDEWALK_HEIGHT, 18), parkGrassMat);
          pTop.position.set(bx, SIDEWALK_HEIGHT / 2, bz - 28);
          const pBot = pTop.clone();
          pBot.position.z = bz + 28;
          const pLeft = new THREE.Mesh(new THREE.BoxGeometry(14, SIDEWALK_HEIGHT, 38), parkGrassMat);
          pLeft.position.set(bx - 30, SIDEWALK_HEIGHT / 2, bz);
          const pRight = pLeft.clone();
          pRight.position.x = bx + 30;
          pTop.receiveShadow = pBot.receiveShadow = pLeft.receiveShadow = pRight.receiveShadow = true;
          _worldGroup.add(pTop, pBot, pLeft, pRight);
          continue;
        }

        // Base raised sidewalk slab
        const pad = new THREE.Mesh(swPadGeo, swMat);
        pad.position.set(bx, SIDEWALK_HEIGHT / 2, bz);
        pad.receiveShadow = true;
        _worldGroup.add(pad);

        // Interior ground dress (grass for parks/suburbs, concrete for harbor)
        if (dist === "Redwood Park & Hills") {
          const lawn = new THREE.Mesh(new THREE.PlaneGeometry(64, 64), parkGrassMat);
          lawn.rotation.x = -Math.PI / 2;
          lawn.position.set(bx, SIDEWALK_HEIGHT + 0.015, bz);
          lawn.receiveShadow = true;
          _worldGroup.add(lawn);
        } else if (dist === "Palm Suburbs") {
          const lawn = new THREE.Mesh(new THREE.PlaneGeometry(64, 64), suburbGrassMat);
          lawn.rotation.x = -Math.PI / 2;
          lawn.position.set(bx, SIDEWALK_HEIGHT + 0.015, bz);
          lawn.receiveShadow = true;
          _worldGroup.add(lawn);
        } else if (dist === "Harbor Docks") {
          const yard = new THREE.Mesh(new THREE.PlaneGeometry(64, 64), dockConcreteMat);
          yard.rotation.x = -Math.PI / 2;
          yard.position.set(bx, SIDEWALK_HEIGHT + 0.012, bz);
          yard.receiveShadow = true;
          _worldGroup.add(yard);
        }
      }
    }
  }

  // ---------- Buildings & District Props ----------

  function addSolidBuilding(x, z, w, h, d, material, minimapColor, opts) {
    const o = opts || {};
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    const baseY = o.baseY !== undefined ? o.baseY : SIDEWALK_HEIGHT;
    mesh.position.set(x, baseY + h / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    _worldGroup.add(mesh);

    addBoxCollider(x, z, w, d, false);
    _minimapBuildings.push({ x: x, z: z, w: w, d: d, color: minimapColor || "#556070" });
    return mesh;
  }

  function addRooftopDetails(x, z, w, topY, d, hasHelipad) {
    const acMat = new THREE.MeshLambertMaterial({ color: 0x7c8591 });
    const darkMat = new THREE.MeshLambertMaterial({ color: 0x3a404a });

    if (hasHelipad && w >= 18 && d >= 18) {
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(12, 0.25, 12),
        new THREE.MeshLambertMaterial({ map: createHelipadTexture() })
      );
      pad.position.set(x, topY + 0.13, z);
      _worldGroup.add(pad);
    } else {
      // Penthouse & AC units
      const pent = new THREE.Mesh(
        new THREE.BoxGeometry(w * 0.34, 2.6, d * 0.34),
        darkMat
      );
      pent.position.set(x - w * 0.16, topY + 1.3, z - d * 0.16);
      pent.castShadow = true;
      _worldGroup.add(pent);

      for (let i = 0; i < 2; i++) {
        const ac = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.3, 2.0), acMat);
        ac.position.set(x + w * 0.2, topY + 0.65, z + (i === 0 ? -2.2 : 2.2));
        _worldGroup.add(ac);
      }
    }

    // Tall spire + blinking red aviation beacon on taller roofs
    if (topY > 36) {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.25, 6.5, 6), acMat);
      mast.position.set(x + w * 0.28, topY + 3.25, z + d * 0.28);
      _worldGroup.add(mast);

      const bMat = new THREE.MeshBasicMaterial({ color: 0xff2b2b });
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), bMat);
      beacon.position.set(x + w * 0.28, topY + 6.7, z + d * 0.28);
      beacon.userData.phase = rand() * Math.PI * 2;
      _worldGroup.add(beacon);
      _beaconMeshes.push(beacon);
    }
  }

  function addNeonBillboard(x, y, z, w, h, rotY, label, colorHex) {
    const tex = createNeonSignTexture(label, colorHex, "#080b18");
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color(colorHex),
      emissiveIntensity: 1.3,
      roughness: 0.3,
    });
    const sign = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.45), mat);
    sign.position.set(x, y, z);
    sign.rotation.y = rotY;
    sign.userData.baseColor = new THREE.Color(colorHex);
    sign.userData.phase = rand() * Math.PI * 2;
    _worldGroup.add(sign);
    _neonSigns.push(sign);
  }

  function buildDowntownNeon() {
    const facades = [
      createSkyscraperFacade("#263447", "#7be8ff", 8, 16),
      createSkyscraperFacade("#313846", "#ffe08a", 7, 14),
      createSkyscraperFacade("#222d3d", "#ff8fe6", 8, 18),
      createSkyscraperFacade("#364152", "#9effd8", 6, 12),
    ];

    const towerMats = facades.map((f) => {
      const m = new THREE.MeshStandardMaterial({
        map: f.map,
        emissiveMap: f.emissiveMap,
        emissive: 0xffffff,
        emissiveIntensity: 0.9,
        roughness: 0.18,
        metalness: 0.35,
        envMapIntensity: 1.15,
      });
      _windowMats.push(m);
      return m;
    });

    const sfTex = createStorefrontTexture("#252c36");
    const storefrontMat = new THREE.MeshStandardMaterial({
      map: sfTex.map,
      emissiveMap: sfTex.emissiveMap,
      emissive: 0xffffff,
      emissiveIntensity: 0.55,
      roughness: 0.25,
      metalness: 0.2,
    });
    _windowMats.push(storefrontMat);
    const awningMats = [0x9e2a3b, 0x1e6b6b, 0x294473, 0xa86420].map(
      (hex) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.72 })
    );
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x3b434f, roughness: 0.55, metalness: 0.3 });

    const addSkyscraper = (x, z, w, h, d, matIdx, mColor, hasHelipad, awningSide) => {
      const mat = towerMats[matIdx];
      const podiumH = 4.5;
      const mainH = Math.max(10, h * 0.74 - podiumH);
      const crownH = h - podiumH - mainH;

      // Ground-floor retail storefront podium
      const podium = new THREE.Mesh(new THREE.BoxGeometry(w + 0.8, podiumH, d + 0.8), storefrontMat);
      podium.position.set(x, SIDEWALK_HEIGHT + podiumH / 2, z);
      podium.castShadow = true;
      podium.receiveShadow = true;
      _worldGroup.add(podium);

      // Ledge cornice above podium
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, 0.45, d + 1.2), trimMat);
      cornice.position.set(x, SIDEWALK_HEIGHT + podiumH + 0.22, z);
      _worldGroup.add(cornice);

      // Colorful retail awning on street-facing side
      if (awningSide) {
        const awMat = awningMats[(matIdx + Math.abs(Math.round(x))) % awningMats.length];
        const awW = awningSide === "z+" || awningSide === "z-" ? w * 0.72 : 1.8;
        const awD = awningSide === "x+" || awningSide === "x-" ? d * 0.72 : 1.8;
        const aw = new THREE.Mesh(new THREE.BoxGeometry(awW, 0.38, awD), awMat);
        const ox = awningSide === "x+" ? w / 2 + 1.1 : awningSide === "x-" ? -w / 2 - 1.1 : 0;
        const oz = awningSide === "z+" ? d / 2 + 1.1 : awningSide === "z-" ? -d / 2 - 1.1 : 0;
        aw.position.set(x + ox, SIDEWALK_HEIGHT + 3.4, z + oz);
        aw.castShadow = true;
        _worldGroup.add(aw);
      }

      // Main glass curtain-wall shaft
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(w, mainH, d), mat);
      shaft.position.set(x, SIDEWALK_HEIGHT + podiumH + mainH / 2, z);
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      _worldGroup.add(shaft);

      // Stepped upper crown tier
      let topW = w;
      let topD = d;
      if (crownH > 3) {
        topW = Math.max(10, w * 0.74);
        topD = Math.max(10, d * 0.74);
        const crown = new THREE.Mesh(new THREE.BoxGeometry(topW, crownH, topD), mat);
        crown.position.set(x, SIDEWALK_HEIGHT + podiumH + mainH + crownH / 2, z);
        crown.castShadow = true;
        crown.receiveShadow = true;
        _worldGroup.add(crown);

        const parapet = new THREE.Mesh(new THREE.BoxGeometry(topW + 0.5, 0.5, topD + 0.5), trimMat);
        parapet.position.set(x, SIDEWALK_HEIGHT + h + 0.25, z);
        _worldGroup.add(parapet);
      }

      addRooftopDetails(x, z, topW, SIDEWALK_HEIGHT + h, topD, hasHelipad);
      addBoxCollider(x, z, w + 0.8, d + 0.8, false);
      _minimapBuildings.push({ x: x, z: z, w: w, d: d, color: mColor });
    };

    const neonPalette = [
      { label: "HORIZON", color: "#00f0ff" },
      { label: "NEON CLUB", color: "#ff2ec4" },
      { label: "CYBER BAR", color: "#ffaa00" },
      { label: "STARLIGHT", color: "#68ff8e" },
      { label: "DRIFT 24/7", color: "#ff4f6d" },
      { label: "HYPER CORP", color: "#52b6ff" },
    ];

    // Block (-90, 0): Financial District Twin Towers
    addSkyscraper(-106, -14, 22, 54, 22, 0, "#3c4b62", true, "z+");
    addNeonBillboard(-106, 22, -2.7, 14, 4.2, 0, neonPalette[0].label, neonPalette[0].color);

    addSkyscraper(-74, 14, 20, 44, 22, 1, "#485266", false, "z-");
    addSkyscraper(-106, 16, 20, 28, 18, 3, "#4f5c70", false, "x-");

    // Block (0, 0): Downtown Neon Central Plaza (clear center corridor x in [-11, 11] for spawn, helipad & ramp!)
    addSkyscraper(-22, -16, 18, 62, 22, 2, "#394860", true, "x+");
    addNeonBillboard(-12.7, 16, -16, 12, 4, Math.PI / 2, neonPalette[1].label, neonPalette[1].color);

    addSkyscraper(22, -16, 18, 52, 22, 0, "#3e4e68", false, "x-");
    addNeonBillboard(12.7, 14, -16, 12, 4, -Math.PI / 2, neonPalette[2].label, neonPalette[2].color);

    addSkyscraper(-22, 16, 18, 34, 18, 1, "#4b576e", false, "z+");
    addSkyscraper(22, 16, 18, 38, 18, 3, "#44526a", false, "z+");
    addNeonBillboard(22, 18, 25.3, 13, 3.8, 0, neonPalette[4].label, neonPalette[4].color);

    // Block (90, 0): Entertainment District
    addSkyscraper(76, -14, 22, 48, 22, 2, "#424a63", true, "z+");
    addNeonBillboard(76, 16, -2.7, 15, 4.4, 0, neonPalette[3].label, neonPalette[3].color);

    addSkyscraper(106, 12, 20, 38, 24, 0, "#3d4a60", false, "x-");
    addNeonBillboard(95.7, 12, 12, 11, 3.6, -Math.PI / 2, neonPalette[5].label, neonPalette[5].color);

    addSkyscraper(75, 17, 18, 24, 16, 1, "#4e586d", false, "z+");

    // Block (0, 90): South Commercial Towers
    addSkyscraper(-16, 75, 22, 42, 20, 3, "#46546a", false, "z-");
    addSkyscraper(17, 75, 20, 34, 20, 1, "#4e5a70", false, "z-");
    addSkyscraper(0, 106, 44, 26, 18, 0, "#3e4e66", false, "z+");
    addNeonBillboard(0, 15, 96.7, 18, 4.4, Math.PI, "DOWNTOWN", "#00f0ff");

    // Block (90, 90): Tech Center (leaves south strip clear for Overpass Stunt Ramp at (92, 106))
    addSkyscraper(74, 75, 20, 44, 20, 0, "#3c4c63", true, "z-");
    addSkyscraper(106, 75, 20, 32, 20, 2, "#434f68", false, "x+");
  }

  function buildHarborDocks() {
    const warehouseMat = new THREE.MeshLambertMaterial({ color: 0x5c6670 });
    const roofMat = new THREE.MeshLambertMaterial({ color: 0x3b424a });
    const brickMat = new THREE.MeshLambertMaterial({ color: 0x7c4f44 });
    const craneMat = new THREE.MeshLambertMaterial({ color: 0xe69f22 });
    const woodMat = new THREE.MeshLambertMaterial({ color: 0x7d5d3f });
    const pilingMat = new THREE.MeshLambertMaterial({ color: 0x4b3b2c });

    const containerColors = ["#c93b3b", "#2a69b8", "#d97b24", "#288f76", "#647282"];
    const containerMats = containerColors.map(
      (hex) => new THREE.MeshLambertMaterial({ map: createContainerTexture(hex) })
    );

    const addWarehouse = (x, z, w, h, d, wallMat, mColor) => {
      addSolidBuilding(x, z, w, h, d, wallMat, mColor);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 1, 0.7, d + 1), roofMat);
      roof.position.set(x, SIDEWALK_HEIGHT + h + 0.35, z);
      _worldGroup.add(roof);
    };

    const addContainerStack = (x, z, rotY, count, baseY) => {
      const w = rotY === 0 ? 7.2 : 2.8;
      const d = rotY === 0 ? 2.8 : 7.2;
      const by = baseY !== undefined ? baseY : SIDEWALK_HEIGHT;
      for (let i = 0; i < count; i++) {
        const mat = pick(containerMats);
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, 2.8, d), mat);
        m.position.set(x, by + 1.4 + i * 2.85, z);
        m.castShadow = true;
        m.receiveShadow = true;
        _worldGroup.add(m);
      }
      addBoxCollider(x, z, w, d, false);
      _minimapBuildings.push({ x: x, z: z, w: w, d: d, color: "#9c563a" });
    };

    const addGantryCrane = (x, z, rotY) => {
      const g = new THREE.Group();
      const legGeo = new THREE.BoxGeometry(1.4, 20, 1.4);
      const offsets = [
        [-4.5, -4.5],
        [4.5, -4.5],
        [-4.5, 4.5],
        [4.5, 4.5],
      ];
      offsets.forEach((o) => {
        const leg = new THREE.Mesh(legGeo, craneMat);
        leg.position.set(o[0], 10, o[1]);
        leg.castShadow = true;
        g.add(leg);
      });
      const beam = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.0, 26), craneMat);
      beam.position.set(0, 20.5, 4);
      beam.castShadow = true;
      g.add(beam);

      const cab = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.8, 3.6), craneMat);
      cab.position.set(0, 18.2, 2);
      g.add(cab);

      g.position.set(x, SIDEWALK_HEIGHT, z);
      g.rotation.y = rotY;
      _worldGroup.add(g);

      // Register leg colliders roughly
      addBoxCollider(x, z, 10, 10, false);
      _minimapBuildings.push({ x: x, z: z, w: 10, d: 10, color: "#d69222" });
    };

    // Block (-180, 0): Westside Harbor Brick Depot
    addWarehouse(-190, -10, 24, 11, 30, brickMat, "#7d5146");
    addWarehouse(-160, 12, 18, 9, 22, warehouseMat, "#5c6670");

    // Block (-180, 90): Container Yard + Harbor Stunt Ramp at (-162, 92)
    addContainerStack(-196, 74, 0, 2);
    addContainerStack(-196, 82, 0, 1);
    addContainerStack(-184, 74, Math.PI / 2, 2);
    addContainerStack(-194, 108, 0, 2);
    addGantryCrane(-172, 110, 0);

    // Block (-90, 90): Customs & Cold Storage
    addWarehouse(-95, 78, 38, 11, 22, warehouseMat, "#56616b");
    addContainerStack(-76, 106, 0, 2);
    addContainerStack(-96, 108, 0, 1);

    // Block (-90, 180): Port Terminal & Crane
    addWarehouse(-92, 168, 40, 12, 22, warehouseMat, "#5c6672");
    addGantryCrane(-74, 198, Math.PI / 2);
    addContainerStack(-105, 198, 0, 2);

    // Block (0, 180): South Port Logistics
    addWarehouse(0, 168, 42, 11, 20, brickMat, "#785046");
    addContainerStack(-12, 198, 0, 2);
    addContainerStack(14, 198, Math.PI / 2, 2);

    // Piers extending over the ocean
    const buildPier = (cx, cz, w, d) => {
      const deck = new THREE.Mesh(new THREE.BoxGeometry(w, 0.5, d), woodMat);
      deck.position.set(cx, 0.03, cz);
      deck.receiveShadow = true;
      deck.castShadow = true;
      _worldGroup.add(deck);

      // Pilings
      const pGeo = new THREE.CylinderGeometry(0.45, 0.45, 2.5, 8);
      for (let px = -w / 2 + 2; px <= w / 2 - 2; px += 8) {
        for (let pz = -d / 2 + 2; pz <= d / 2 - 2; pz += 8) {
          const pil = new THREE.Mesh(pGeo, pilingMat);
          pil.position.set(cx + px, -1.1, cz + pz);
          _worldGroup.add(pil);
        }
      }

      _piers.push({
        minX: cx - w / 2,
        maxX: cx + w / 2,
        minZ: cz - d / 2,
        maxZ: cz + d / 2,
      });
      _minimapRoads.push({ x: cx, z: cz, w: w, d: d });
    };

    // West Ocean Pier (x in [-316, -242], z in [-4, 4])
    buildPier(-279, 0, 74, 8);

    // South Ocean Pier (x in [-94, -86], z in [242, 316])
    buildPier(-90, 279, 8, 74);

    // Boat spawns moored right alongside wooden piers (~2.8m from pier edge, <=6.8m from pier center)
    _boatSpawns.push(
      { x: -270, y: 0, z: -6.8, yaw: -Math.PI / 2 },
      { x: -270, y: 0, z: 6.8, yaw: -Math.PI / 2 },
      { x: -83.2, y: 0, z: 274, yaw: Math.PI },
      { x: -96.8, y: 0, z: 274, yaw: Math.PI }
    );

    // Moored Cargo Ship in West Ocean (-295, 92)
    const ship = new THREE.Group();
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(16, 4.5, 44),
      new THREE.MeshLambertMaterial({ color: 0x263240 })
    );
    hull.position.y = 1.2;
    ship.add(hull);
    const bridge = new THREE.Mesh(
      new THREE.BoxGeometry(12, 8, 9),
      new THREE.MeshLambertMaterial({ color: 0xe8edf2 })
    );
    bridge.position.set(0, 6.5, 13);
    ship.add(bridge);
    for (let k = -12; k <= 2; k += 8) {
      const cMesh = new THREE.Mesh(new THREE.BoxGeometry(10, 3, 6.5), pick(containerMats));
      cMesh.position.set(0, 4.8, k);
      ship.add(cMesh);
    }
    ship.position.set(-296, 0, 92);
    _worldGroup.add(ship);
  }

  function buildPalmSuburbs() {
    const wallPalette = ["#f2dcc4", "#d8e8dc", "#f3e5b5", "#e8ced2", "#d7e3f0"];
    const roofPalette = ["#a84c32", "#4b5868", "#7a4e36", "#3b685e"];
    const wallMats = wallPalette.map(
      (hex) => new THREE.MeshStandardMaterial({ map: createStuccoTexture(hex), roughness: 0.85 })
    );
    const roofMats = roofPalette.map(
      (hex) => new THREE.MeshStandardMaterial({ map: createShingleTexture(hex), roughness: 0.82 })
    );
    const driveMat = new THREE.MeshStandardMaterial({ color: 0x7b8189, roughness: 0.88 });
    const porchMat = new THREE.MeshStandardMaterial({ color: 0xc2b8ab, roughness: 0.84 });
    const doorMat = new THREE.MeshStandardMaterial({ color: 0x5c3622, roughness: 0.6 });
    const garageMat = new THREE.MeshStandardMaterial({ color: 0xe6eaef, roughness: 0.55 });
    const hedgeMat = new THREE.MeshStandardMaterial({ color: 0x2c6932, roughness: 0.9 });
    const fenceMat = new THREE.MeshStandardMaterial({ color: 0xf4f5f7, roughness: 0.72 });

    const addHouse = (x, z, rotY) => {
      const w = randRange(12.5, 15);
      const d = randRange(10, 12.5);
      const h = randRange(4.8, 6.2);
      const wallMat = pick(wallMats);
      const roofMat = pick(roofMats);

      const hg = new THREE.Group();
      hg.position.set(x, SIDEWALK_HEIGHT, z);
      hg.rotation.y = rotY;

      // Main house volume
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
      body.position.y = h / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      hg.add(body);

      // Overhanging shingled pitched roof
      const roof = new THREE.Mesh(
        new THREE.ConeGeometry(Math.max(w, d) * 0.84, 3.4, 4),
        roofMat
      );
      roof.position.y = h + 1.6;
      roof.rotation.y = Math.PI / 4;
      roof.castShadow = true;
      hg.add(roof);

      // Front porch deck + steps + pillars + framed door
      const porch = new THREE.Mesh(new THREE.BoxGeometry(w * 0.42, 0.45, 2.2), porchMat);
      porch.position.set(-w * 0.18, 0.22, d / 2 + 1.1);
      porch.receiveShadow = true;
      hg.add(porch);

      const step = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.22, 0.9), porchMat);
      step.position.set(-w * 0.18, 0.11, d / 2 + 2.4);
      hg.add(step);

      [-w * 0.35, -w * 0.01].forEach((px) => {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 3.1, 6), fenceMat);
        col.position.set(px, 1.8, d / 2 + 1.9);
        hg.add(col);
      });
      const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(w * 0.46, 0.3, 2.4), roofMat);
      porchRoof.position.set(-w * 0.18, 3.45, d / 2 + 1.2);
      hg.add(porchRoof);

      // Framed front door & paneled garage door
      const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.5, 0.2), fenceMat);
      doorFrame.position.set(-w * 0.18, 1.6, d / 2 + 0.05);
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.25, 2.3, 0.24), doorMat);
      door.position.set(-w * 0.18, 1.55, d / 2 + 0.08);
      const garage = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.6, 0.22), garageMat);
      garage.position.set(w * 0.24, 1.35, d / 2 + 0.06);
      hg.add(doorFrame, door, garage);

      // Driveway leading from garage
      const drive = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.05, 7.8), driveMat);
      drive.position.set(w * 0.24, 0.03, d / 2 + 3.9);
      drive.receiveShadow = true;
      hg.add(drive);

      // Low picket fence & yard hedges flanking front yard
      const hedge = new THREE.Mesh(new THREE.BoxGeometry(w * 0.36, 0.9, 1.0), hedgeMat);
      hedge.position.set(-w * 0.24, 0.45, d / 2 + 3.1);
      const fenceL = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.85, d + 2), fenceMat);
      fenceL.position.set(-w / 2 - 1.2, 0.42, 0);
      const fenceR = fenceL.clone();
      fenceR.position.x = w / 2 + 1.2;
      hg.add(hedge, fenceL, fenceR);

      _worldGroup.add(hg);

      const colW = Math.abs(Math.cos(rotY)) * w + Math.abs(Math.sin(rotY)) * d;
      const colD = Math.abs(Math.sin(rotY)) * w + Math.abs(Math.cos(rotY)) * d;
      addBoxCollider(x, z, colW, colD, false);
      _minimapBuildings.push({ x: x, z: z, w: colW, d: colD, color: "#c99e7c" });
    };

    const suburbBlocks = [
      [180, -180],
      [180, -90],
      [180, 0],
      [180, 90],
      [90, 180],
    ];

    suburbBlocks.forEach(([bx, bz]) => {
      addHouse(bx - 16, bz - 15, 0);
      addHouse(bx + 16, bz - 15, 0);
      addHouse(bx - 16, bz + 15, Math.PI);
      addHouse(bx + 16, bz + 15, Math.PI);
    });

    // Block (180, 180): Beachfront houses on North half (South half has Suburbs Stunt Ramp)
    addHouse(164, 162, 0);
    addHouse(196, 162, 0);

    // Outer East cul-de-sac villas along x = 278
    [-180, -90, 0, 90, 180].forEach((bz) => {
      addHouse(278, bz - 14, -Math.PI / 2);
      addHouse(278, bz + 14, -Math.PI / 2);
    });
  }

  function buildRedwoodPark() {
    // Wooden bridge/dock jutting onto the Redwood Lake at (0, -180)
    const deckMat = new THREE.MeshLambertMaterial({ color: 0x7c5b3e });
    const dock = new THREE.Mesh(new THREE.BoxGeometry(6, 0.4, 16), deckMat);
    dock.position.set(0, 0.1, -162);
    dock.receiveShadow = true;
    _worldGroup.add(dock);
    _piers.push({ minX: -3, maxX: 3, minZ: -170, maxZ: -154 });

    // Central Monument & Plaza in block (0, -90)
    const stoneMat = new THREE.MeshLambertMaterial({ color: 0xaab0b8 });
    const plaza = new THREE.Mesh(new THREE.CylinderGeometry(16, 16, 0.15, 24), stoneMat);
    plaza.position.set(0, SIDEWALK_HEIGHT + 0.06, -90);
    plaza.receiveShadow = true;
    _worldGroup.add(plaza);

    const obeliskBase = new THREE.Mesh(new THREE.BoxGeometry(5, 2.2, 5), stoneMat);
    obeliskBase.position.set(0, SIDEWALK_HEIGHT + 1.1, -90);
    const obeliskSpire = new THREE.Mesh(new THREE.ConeGeometry(2.0, 11, 4), stoneMat);
    obeliskSpire.position.set(0, SIDEWALK_HEIGHT + 7.5, -90);
    obeliskSpire.rotation.y = Math.PI / 4;
    obeliskBase.castShadow = obeliskSpire.castShadow = true;
    _worldGroup.add(obeliskBase, obeliskSpire);
    addBoxCollider(0, -90, 5, 5, false);
    _minimapBuildings.push({ x: 0, z: -90, w: 5, d: 5, color: "#9da5b0" });

    // Picnic Gazebo in (90, -180)
    const woodMat = new THREE.MeshLambertMaterial({ color: 0x6b4b32 });
    const roofMat = new THREE.MeshLambertMaterial({ color: 0x2d5e40 });
    const gBase = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 0.4, 8), stoneMat);
    gBase.position.set(90, SIDEWALK_HEIGHT + 0.2, -180);
    const gRoof = new THREE.Mesh(new THREE.ConeGeometry(8.5, 4, 8), roofMat);
    gRoof.position.set(90, SIDEWALK_HEIGHT + 6, -180);
    gRoof.castShadow = true;
    _worldGroup.add(gBase, gRoof);
    for (let a = 0; a < 4; a++) {
      const ang = (a * Math.PI) / 2 + Math.PI / 4;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 4.2, 6), woodMat);
      post.position.set(90 + Math.cos(ang) * 5.2, SIDEWALK_HEIGHT + 2.3, -180 + Math.sin(ang) * 5.2);
      _worldGroup.add(post);
    }

    // Ranger Outpost Cabin in (-180, -180)
    addSolidBuilding(-180, -180, 16, 6, 12, woodMat, "#6b4b32");
    const cRoof = new THREE.Mesh(new THREE.ConeGeometry(12, 4, 4), roofMat);
    cRoof.position.set(-180, SIDEWALK_HEIGHT + 8, -180);
    cRoof.rotation.y = Math.PI / 4;
    _worldGroup.add(cRoof);
  }

  function buildOuterRegions() {
    const sandMat = new THREE.MeshStandardMaterial({ color: 0xe6cf98, roughness: 0.9 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x7c5b3e, roughness: 0.85 });
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0x808791, roughness: 0.85 });
    const darkAsphaltMat = new THREE.MeshStandardMaterial({ color: 0x20252d, roughness: 0.86 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xbec7d4, roughness: 0.35, metalness: 0.7 });

    // ---------- 1. Sunburst Beach & 3 Explorable Sea Islands ----------
    const addBeachProps = (cx, cz, isVertical) => {
      const bw = new THREE.Mesh(
        new THREE.BoxGeometry(isVertical ? 5 : 46, 0.25, isVertical ? 46 : 5),
        woodMat
      );
      bw.position.set(cx, 0.12, cz);
      bw.receiveShadow = true;
      _worldGroup.add(bw);
      const umbColors = [0xff4b5c, 0x00b4d8, 0xffbe0b, 0x06d6a0];
      for (let i = -1; i <= 1; i++) {
        const ux = cx + (isVertical ? -4 : i * 14);
        const uz = cz + (isVertical ? i * 14 : 4);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.8, 6), woodMat);
        pole.position.set(ux, 1.4, uz);
        const cap = new THREE.Mesh(
          new THREE.ConeGeometry(2.0, 0.9, 8),
          new THREE.MeshStandardMaterial({ color: umbColors[Math.abs(i) % umbColors.length], roughness: 0.7 })
        );
        cap.position.set(ux, 2.8, uz);
        cap.castShadow = true;
        _worldGroup.add(pole, cap);
      }
    };
    addBeachProps(-237, 90, true);
    addBeachProps(-237, 180, true);
    addBeachProps(220, 340, true);
    addBeachProps(220, 500, true);

    // Lifeguard Towers along Sunburst Beach
    const addLifeguardTower = (x, z) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      const hut = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.6, 3.2), new THREE.MeshStandardMaterial({ color: 0xf4f7fb, roughness: 0.6 }));
      hut.position.y = 3.6;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.8, 1.4, 4), new THREE.MeshStandardMaterial({ color: 0xd93838, roughness: 0.65 }));
      roof.position.y = 5.5;
      roof.rotation.y = Math.PI / 4;
      const stilts = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.4, 2.8), woodMat);
      stilts.position.y = 1.2;
      g.add(stilts, hut, roof);
      _worldGroup.add(g);
      addBoxCollider(x, z, 3.4, 3.4, false);
    };
    addLifeguardTower(236, 390);
    addLifeguardTower(-235, 135);

    // Helper for Sea Islands
    const buildIsland = (cx, cz, w, d) => {
      const base = new THREE.Mesh(new THREE.BoxGeometry(w, 0.85, d), sandMat);
      base.position.set(cx, -0.08, cz);
      base.receiveShadow = true;
      _worldGroup.add(base);
      _islandBoxes.push({
        minX: cx - w / 2,
        maxX: cx + w / 2,
        minZ: cz - d / 2,
        maxZ: cz + d / 2,
      });
      _minimapBuildings.push({ x: cx, z: cz, w: w, d: d, color: "#d8c18a" });
    };
    const addIslandPier = (cx, cz, w, d) => {
      const deck = new THREE.Mesh(new THREE.BoxGeometry(w, 0.45, d), woodMat);
      deck.position.set(cx, 0.06, cz);
      deck.receiveShadow = true;
      _worldGroup.add(deck);
      _piers.push({ minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2 });
      _minimapRoads.push({ x: cx, z: cz, w: w, d: d });
    };

    // Island 1: Lighthouse Island (-450, 120)
    buildIsland(-450, 120, 88, 88);
    addIslandPier(-394, 120, 24, 8);
    const lhHill = new THREE.Mesh(new THREE.CylinderGeometry(16, 26, 6, 10), new THREE.MeshStandardMaterial({ color: 0x3b6e3c, roughness: 0.9 }));
    lhHill.position.set(-458, 3.0, 120);
    const lhTower = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.4, 22, 10), new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.55 }));
    lhTower.position.set(-458, 16, 120);
    const lhStripe = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.8, 5, 10), new THREE.MeshStandardMaterial({ color: 0xd93838, roughness: 0.5 }));
    lhStripe.position.set(-458, 20, 120);
    const lhLamp = new THREE.Mesh(new THREE.SphereGeometry(1.5, 8, 8), new THREE.MeshBasicMaterial({ color: 0xfff3a8 }));
    lhLamp.position.set(-458, 28, 120);
    lhLamp.userData.phase = 0.5;
    _beaconMeshes.push(lhLamp);
    _worldGroup.add(lhHill, lhTower, lhStripe, lhLamp);
    addBoxCollider(-458, 120, 12, 12, false);

    // Island 2: Tropical Cove Island (-520, 440)
    buildIsland(-520, 440, 108, 96);
    addIslandPier(-520, 380, 8, 24);
    const coveLawn = new THREE.Mesh(new THREE.BoxGeometry(84, 0.2, 72), new THREE.MeshStandardMaterial({ color: 0x458040, roughness: 0.9 }));
    coveLawn.position.set(-520, 0.36, 440);
    const tikiHut = new THREE.Mesh(new THREE.BoxGeometry(10, 4.2, 8), woodMat);
    tikiHut.position.set(-530, 2.4, 435);
    const tikiRoof = new THREE.Mesh(new THREE.ConeGeometry(8.5, 3.8, 4), new THREE.MeshStandardMaterial({ color: 0xc29348, roughness: 0.88 }));
    tikiRoof.position.set(-530, 6.2, 435);
    tikiRoof.rotation.y = Math.PI / 4;
    _worldGroup.add(coveLawn, tikiHut, tikiRoof);
    addBoxCollider(-530, 435, 10, 8, false);

    // Island 3: Harbor Fuel Island (-180, 460)
    buildIsland(-180, 460, 96, 84);
    addIslandPier(-180, 406, 8, 24);
    [-198, -162].forEach((tx) => {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 7.5, 10, 14), metalMat);
      tank.position.set(tx, 5.3, 470);
      tank.castShadow = true;
      _worldGroup.add(tank);
      addBoxCollider(tx, 470, 15, 15, false);
    });

    // Island Causeway Bridge linking Tropical Cove Island (-466) and Harbor Fuel Island (-228) at z = 460
    const bridgeDeck = new THREE.Mesh(new THREE.BoxGeometry(238, 0.6, 10), concreteMat);
    bridgeDeck.position.set(-347, 0.25, 460);
    bridgeDeck.receiveShadow = true;
    _worldGroup.add(bridgeDeck);
    _islandBoxes.push({ minX: -466, maxX: -228, minZ: 455, maxZ: 465 });
    _minimapRoads.push({ x: -347, z: 460, w: 238, d: 10 });

    // Add Island Pier Boat Spawns
    _boatSpawns.push(
      { x: -394, y: 0, z: 113.2, yaw: Math.PI / 2 },
      { x: -513.2, y: 0, z: 380, yaw: 0 },
      { x: -173.2, y: 0, z: 406, yaw: 0 }
    );

    // ---------- 2. Horizon International Airport (x > 260, z > 240) ----------
    // Wide paved runway (x = 520, z = 440, 28m x 290m)
    const runway = new THREE.Mesh(new THREE.BoxGeometry(28, 0.12, 290), darkAsphaltMat);
    runway.position.set(520, 0.04, 440);
    runway.receiveShadow = true;
    _worldGroup.add(runway);
    _minimapRoads.push({ x: 520, z: 440, w: 28, d: 290 });

    // Runway centerline dashes & white threshold markings
    const stripeWMat = new THREE.MeshBasicMaterial({ color: 0xf4f7fc });
    for (let zPos = 310; zPos <= 570; zPos += 16) {
      const dash = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 8), stripeWMat);
      dash.rotation.x = -Math.PI / 2;
      dash.position.set(520, 0.11, zPos);
      _worldGroup.add(dash);
    }
    const edgeLightMat = new THREE.MeshBasicMaterial({ color: 0x38d9ff });
    for (let zPos = 300; zPos <= 580; zPos += 28) {
      [-13.5, 13.5].forEach((ox) => {
        const l = new THREE.Mesh(new THREE.SphereGeometry(0.45, 6, 6), edgeLightMat);
        l.position.set(520 + ox, 0.25, zPos);
        _worldGroup.add(l);
      });
    }

    // Airport Control Tower at (458, 338)
    addSolidBuilding(458, 338, 12, 34, 12, concreteMat, "#7d8896", { baseY: 0 });
    const cab = new THREE.Mesh(
      new THREE.CylinderGeometry(8.5, 6.2, 5.5, 8),
      new THREE.MeshStandardMaterial({ color: 0x1e4e6e, roughness: 0.1, metalness: 0.7 })
    );
    cab.position.set(458, 36.5, 338);
    const towerCap = new THREE.Mesh(new THREE.CylinderGeometry(9.2, 9.2, 1.1, 8), concreteMat);
    towerCap.position.set(458, 39.8, 338);
    const radar = new THREE.Mesh(new THREE.BoxGeometry(5, 1.8, 0.8), metalMat);
    radar.position.set(458, 41.6, 338);
    _worldGroup.add(cab, towerCap, radar);

    // 2 Aircraft Hangars at (458, 416) & (458, 512)
    [416, 512].forEach((hz) => {
      addSolidBuilding(458, hz, 28, 12, 36, new THREE.MeshStandardMaterial({ color: 0x4c5866, roughness: 0.65 }), "#546070", { baseY: 0 });
      const arch = new THREE.Mesh(
        new THREE.CylinderGeometry(14, 14, 36, 12, 1, false, 0, Math.PI),
        metalMat
      );
      arch.rotation.z = Math.PI / 2;
      arch.rotation.y = Math.PI / 2;
      arch.position.set(458, 12, hz);
      _worldGroup.add(arch);
    });

    // 2 Static Parked Jets on Airport Apron
    const buildParkedJet = (jx, jz, rotY) => {
      const jg = new THREE.Group();
      jg.position.set(jx, 0.1, jz);
      jg.rotation.y = rotY;
      const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf2f5f9, roughness: 0.25, metalness: 0.4 });
      const accentMat = new THREE.MeshStandardMaterial({ color: 0x1c64d9, roughness: 0.3, metalness: 0.4 });
      const fuse = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.5, 22, 12), bodyMat);
      fuse.rotation.x = Math.PI / 2;
      fuse.position.y = 2.6;
      const nose = new THREE.Mesh(new THREE.ConeGeometry(1.7, 4.5, 12), bodyMat);
      nose.rotation.x = Math.PI / 2;
      nose.position.set(0, 2.6, 13.2);
      const wing = new THREE.Mesh(new THREE.BoxGeometry(22, 0.35, 4.6), bodyMat);
      wing.position.set(0, 2.3, 1.0);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.4, 5.2, 4.2), accentMat);
      tail.position.set(0, 5.4, -9.2);
      const hStab = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.28, 2.2), accentMat);
      hStab.position.set(0, 3.0, -9.8);
      jg.add(fuse, nose, wing, tail, hStab);
      _worldGroup.add(jg);
      addBoxCollider(jx, jz, 18, 20, false);
      _minimapBuildings.push({ x: jx, z: jz, w: 14, d: 20, color: "#dce4f0" });
    };
    buildParkedJet(558, 355, -Math.PI / 2);
    buildParkedJet(558, 495, -Math.PI / 2);

    // ---------- 3. Redwood Canyon & Countryside (z < -260) ----------
    // Ranch Barns & Grain Silos at (-320, -330) and (110, -510)
    const barnMat = new THREE.MeshStandardMaterial({ color: 0x9e2f2b, roughness: 0.8 });
    const barnRoofMat = new THREE.MeshStandardMaterial({ color: 0x3b424c, roughness: 0.78 });
    [
      [-320, -330],
      [110, -510],
    ].forEach(([bx, bz]) => {
      addSolidBuilding(bx, bz, 18, 9, 14, barnMat, "#9e2f2b", { baseY: 0 });
      const bRoof = new THREE.Mesh(new THREE.ConeGeometry(13.5, 4.5, 4), barnRoofMat);
      bRoof.position.set(bx, 11.2, bz);
      bRoof.rotation.y = Math.PI / 4;
      _worldGroup.add(bRoof);
      const silo = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 15, 10), metalMat);
      silo.position.set(bx + 13, 7.5, bz);
      silo.castShadow = true;
      _worldGroup.add(silo);
      addBoxCollider(bx + 13, bz, 6.6, 6.6, false);
    });

    // Roadside Gas Station & Neon Diner at (-180, -390) off z = -420 highway
    addSolidBuilding(-180, -384, 18, 5.5, 10, new THREE.MeshStandardMaterial({ color: 0xe6dac5, roughness: 0.8 }), "#d8c3a5", { baseY: 0 });
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(18, 0.7, 10), new THREE.MeshStandardMaterial({ color: 0xd93838, roughness: 0.45 }));
    canopy.position.set(-180, 5.2, -399);
    [-185, -175].forEach((px) => {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 5.2, 6), metalMat);
      col.position.set(px, 2.6, -399);
      _worldGroup.add(col);
    });
    _worldGroup.add(canopy);
    addNeonBillboard(-180, 8.2, -389, 12, 3.2, Math.PI, "ROUTE 66", "#ffaa00");

    // ---------- 4. Redrock Desert & Industrial Quarry (x > 260, z in [-260, 240]) ----------
    const mesaMat = new THREE.MeshStandardMaterial({ color: 0xb35d3b, roughness: 0.92 });
    const addDesertMesa = (mx, mz, rad, h) => {
      const tier1 = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.78, rad, h * 0.55, 8), mesaMat);
      tier1.position.set(mx, h * 0.27, mz);
      const tier2 = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.58, rad * 0.74, h * 0.45, 8), mesaMat);
      tier2.position.set(mx + 2, h * 0.76, mz - 1);
      tier1.castShadow = tier2.castShadow = true;
      _worldGroup.add(tier1, tier2);
      addBoxCollider(mx, mz, rad * 1.65, rad * 1.65, false);
      _minimapBuildings.push({ x: mx, z: mz, w: rad * 1.6, d: rad * 1.6, color: "#b35d3b" });
    };
    addDesertMesa(510, -115, 24, 22);
    addDesertMesa(335, 130, 18, 16);
    addDesertMesa(685, 35, 28, 26);

    // Industrial Quarry & Refinery Tanks at (510, 130)
    [
      [492, 122],
      [512, 122],
      [532, 122],
      [502, 146],
    ].forEach(([tx, tz]) => {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 6.5, 13, 12), metalMat);
      tank.position.set(tx, 6.5, tz);
      tank.castShadow = true;
      _worldGroup.add(tank);
      addBoxCollider(tx, tz, 13.5, 13.5, false);
      _minimapBuildings.push({ x: tx, z: tz, w: 13.5, d: 13.5, color: "#9ea8b4" });
    });

    // Saguaro Cacti across Redrock Desert (instanced)
    const cParts = [];
    const cMain = new THREE.CylinderGeometry(0.32, 0.38, 4.2, 7);
    cMain.translate(0, 2.1, 0);
    const cArmL = new THREE.CylinderGeometry(0.22, 0.24, 1.6, 6);
    cArmL.translate(-0.85, 2.8, 0);
    const cArmR = new THREE.CylinderGeometry(0.22, 0.24, 1.3, 6);
    cArmR.translate(0.8, 2.3, 0);
    const cJointL = new THREE.BoxGeometry(0.9, 0.35, 0.35);
    cJointL.translate(-0.45, 2.1, 0);
    const cJointR = new THREE.BoxGeometry(0.85, 0.35, 0.35);
    cJointR.translate(0.4, 1.8, 0);
    cParts.push(cMain, cArmL, cArmR, cJointL, cJointR);
    const cactusGeo = mergeGeos(cParts);
    const cactusMat = new THREE.MeshStandardMaterial({ color: 0x3b7a3e, roughness: 0.85 });
    const cactusCoords = [];
    for (let i = 0; i < 42; i++) {
      const cx = randRange(265, 710);
      const cz = randRange(-235, 220);
      if (isPointOnRoad(cx, cz)) continue;
      if (Math.hypot(cx - 510, cz - 130) < 42 || Math.hypot(cx - 510, cz + 115) < 35) continue;
      if (Math.hypot(cx - 335, cz - 130) < 28 || Math.hypot(cx - 685, cz - 35) < 38) continue;
      cactusCoords.push([cx, cz]);
    }
    const cacti = new THREE.InstancedMesh(cactusGeo, cactusMat, cactusCoords.length);
    const cDummy = new THREE.Object3D();
    cacti.castShadow = true;
    for (let i = 0; i < cactusCoords.length; i++) {
      cDummy.position.set(cactusCoords[i][0], 0, cactusCoords[i][1]);
      cDummy.rotation.set(0, rand() * Math.PI * 2, 0);
      const sc = randRange(0.85, 1.35);
      cDummy.scale.set(sc, sc, sc);
      cDummy.updateMatrix();
      cacti.setMatrixAt(i, cDummy.matrix);
    }
    cacti.instanceMatrix.needsUpdate = true;
    _worldGroup.add(cacti);
  }

  function buildStuntRamps() {
    const rampTex = createRampTexture();
    const rampMat = new THREE.MeshLambertMaterial({ map: rampTex });
    const sideMat = new THREE.MeshLambertMaterial({ color: 0x2a2f38 });

    function addRamp(cx, cz, width, length, height, dirX, dirZ, baseY) {
      const hw = width / 2;
      const hl = length / 2;
      const by = baseY !== undefined ? baseY : 0;

      // Build wedge geometry in local space where +Z is dir (ramp climbs from -hl to +hl)
      const geo = new THREE.BufferGeometry();
      const verts = new Float32Array([
        // Slope top (2 triangles)
        -hw, 0, -hl,   hw, 0, -hl,   hw, height, hl,
        -hw, 0, -hl,   hw, height, hl,  -hw, height, hl,
        // Back vertical wall (+hl)
        -hw, 0, hl,    hw, 0, hl,    hw, height, hl,
        -hw, 0, hl,    hw, height, hl,  -hw, height, hl,
        // Left side triangle
        -hw, 0, -hl,  -hw, height, hl,  -hw, 0, hl,
        // Right side triangle
        hw, 0, -hl,    hw, 0, hl,    hw, height, hl,
      ]);
      const uvs = new Float32Array([
        0, 0,  1, 0,  1, 1,
        0, 0,  1, 1,  0, 1,
        0, 0,  1, 0,  1, 1,
        0, 0,  1, 1,  0, 1,
        0, 0,  1, 1,  1, 0,
        0, 0,  1, 0,  1, 1,
      ]);
      geo.setAttribute("position", new THREE.BufferAttribute(verts, 3));
      geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
      geo.computeVertexNormals();

      // Simple single material wedge with clean hazard texture
      const wedge = new THREE.Mesh(geo, rampMat);
      wedge.position.set(cx, by, cz);
      wedge.rotation.y = Math.atan2(dirX, dirZ);
      wedge.castShadow = true;
      wedge.receiveShadow = true;
      _worldGroup.add(wedge);

      // Glowing neon side rails on the ramp
      const railGeo = new THREE.BoxGeometry(0.35, 0.35, Math.sqrt(length * length + height * height));
      const railMat = new THREE.MeshBasicMaterial({ color: 0xffb703 });
      const slopeAng = Math.atan2(height, length);
      [-hw, hw].forEach((rx) => {
        const railGroup = new THREE.Group();
        railGroup.position.set(cx, by, cz);
        railGroup.rotation.y = Math.atan2(dirX, dirZ);
        const rail = new THREE.Mesh(railGeo, railMat);
        rail.position.set(rx, height / 2 + 0.15, 0);
        rail.rotation.x = -slopeAng;
        railGroup.add(rail);
        _worldGroup.add(railGroup);
      });

      _ramps.push({
        cx: cx,
        cz: cz,
        halfW: hw,
        halfL: hl,
        dirX: dirX,
        dirZ: dirZ,
        height: height,
        baseY: by,
      });
    }

    // 1. Downtown Neon Central Stunt Ramp (climbs North toward -Z)
    addRamp(0, 14, 11, 18, 4.0, 0, -1, SIDEWALK_HEIGHT);
    // 2. Downtown East Overpass Ramp (climbs East toward +X)
    addRamp(92, 106, 10, 16, 3.6, 1, 0, SIDEWALK_HEIGHT);
    // 3. Redwood Park Stunt Ramp (climbs East toward +X)
    addRamp(-90, -175, 11, 18, 4.2, 1, 0, SIDEWALK_HEIGHT);
    // 4. Harbor Docks Container Ramp (climbs North toward -Z)
    addRamp(-162, 92, 10, 16, 3.8, 0, -1, SIDEWALK_HEIGHT);
    // 5. Palm Suburbs Beachfront Ramp (climbs West toward -X)
    addRamp(180, 195, 10, 16, 3.4, -1, 0, SIDEWALK_HEIGHT);
    // 6. Horizon Airport Cargo Ramp (climbs North toward -Z)
    addRamp(480, 548, 12, 20, 4.6, 0, -1, 0);
    // 7. Redrock Desert Canyon Jump (climbs East toward +X)
    addRamp(340, -10, 11, 18, 4.2, 1, 0, 0);
    // 8. Redrock Quarry Jump (climbs South toward +Z)
    addRamp(510, 20, 11, 18, 4.0, 0, 1, 0);
  }

  function buildGroundHelipads() {
    const padTex = createHelipadTexture();
    const padMat = new THREE.MeshLambertMaterial({ map: padTex });
    const rimMat = new THREE.MeshBasicMaterial({ color: 0xf5b82e });

    const pads = [
      { x: 0, y: 0.2, z: -20, name: "Downtown Plaza" },
      { x: -160, y: 0.2, z: -18, name: "Harbor Docks" },
      { x: -90, y: 0.2, z: -90, name: "Redwood Park" },
      { x: 420, y: 0.2, z: 460, name: "Horizon Airport" },
      { x: -120, y: 0.2, z: -510, name: "Mountain Lookout" },
    ];

    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      const base = new THREE.Mesh(new THREE.BoxGeometry(12, 0.04, 12), padMat);
      base.position.set(p.x, SIDEWALK_HEIGHT + 0.02, p.z);
      base.receiveShadow = true;
      _worldGroup.add(base);

      // Corner hazard markers so helipads stand out clearly from ground and air
      const cornerGeo = new THREE.BoxGeometry(1.4, 0.06, 1.4);
      [
        [-5.3, -5.3],
        [5.3, -5.3],
        [-5.3, 5.3],
        [5.3, 5.3],
      ].forEach(([ox, oz]) => {
        const m = new THREE.Mesh(cornerGeo, rimMat);
        m.position.set(p.x + ox, SIDEWALK_HEIGHT + 0.03, p.z + oz);
        _worldGroup.add(m);
      });

      _helipads.push({ x: p.x, y: p.y, z: p.z, name: p.name });
    }
  }

  // ---------- Trees, Palms, Streetlights, Traffic Poles ----------

  function buildFoliage() {
    const dummy = new THREE.Object3D();
    const barkTex = createBarkTexture("#6b4c33");
    const palmBarkTex = createBarkTexture("#82664a");

    // --- Palm Trees (curved segmented ringed trunks + arching multi-segment fronds) ---
    const palmCoords = [];
    [-180, -90, 0, 90, 180].forEach((bz) => {
      palmCoords.push([148, bz - 28], [148, bz + 28], [212, bz - 28], [212, bz + 28]);
      palmCoords.push([242, bz - 18], [242, bz + 18]);
    });
    [-135, -45, 45, 135].forEach((coord) => {
      palmCoords.push([coord - 11, -33], [coord + 11, 33]);
    });
    palmCoords.push(
      [-238, 12], [-238, -12], [-238, 72], [-238, 160], [100, 238], [145, 238],
      // Sunburst Beach & Islands palms
      [238, 300], [238, 360], [238, 440], [238, 520], [238, 620],
      [-500, 410], [-545, 412], [-492, 465], [-550, 468], [-430, 95], [-430, 145]
    );

    // Build curved segmented palm trunk geometry (6 tapering segments + coconut cluster)
    const trunkParts = [];
    let curX = 0;
    let curY = 0;
    for (let s = 0; s < 6; s++) {
      const rBot = 0.36 - s * 0.032;
      const rTop = 0.33 - s * 0.032;
      const segH = 1.32;
      const seg = new THREE.CylinderGeometry(rTop, rBot, segH, 7);
      const tilt = 0.05 + s * 0.035;
      seg.rotateZ(-tilt);
      seg.translate(curX + Math.sin(tilt) * segH * 0.5, curY + segH * 0.5, 0);
      trunkParts.push(seg);
      curX += Math.sin(tilt) * segH * 0.92;
      curY += Math.cos(tilt) * segH * 0.96;
    }
    for (let c = 0; c < 3; c++) {
      const ang = (c / 3) * Math.PI * 2;
      const coco = new THREE.SphereGeometry(0.24, 6, 5);
      coco.translate(curX + Math.cos(ang) * 0.3, curY - 0.15, Math.sin(ang) * 0.3);
      trunkParts.push(coco);
    }
    const palmTrunkGeo = mergeGeos(trunkParts);
    const palmTrunkMat = new THREE.MeshStandardMaterial({ map: palmBarkTex, roughness: 0.9 });

    // Build arching multi-segment palm fronds (9 curved fronds radiating from crown)
    const frondParts = [];
    for (let f = 0; f < 9; f++) {
      const az = (f / 9) * Math.PI * 2 + (f % 2) * 0.15;
      const droopOffset = f % 2 === 0 ? 0.15 : -0.1;
      for (let seg = 0; seg < 4; seg++) {
        const dist = 0.65 + seg * 0.85;
        const w = 0.68 - seg * 0.13;
        const blade = new THREE.BoxGeometry(w, 0.07, 0.95);
        const pitch = -0.25 + seg * 0.34 + droopOffset;
        blade.rotateX(pitch);
        const yOff = 0.32 + Math.sin(0.35 - seg * 0.25) * dist * 0.55 - seg * seg * 0.14;
        blade.translate(0, yOff, dist);
        blade.rotateY(az);
        frondParts.push(blade);
      }
    }
    const palmFrondGeo = mergeGeos(frondParts);
    const palmCrownMat = new THREE.MeshStandardMaterial({
      color: 0x3b913f,
      roughness: 0.72,
      side: THREE.DoubleSide,
    });

    const pTrunks = new THREE.InstancedMesh(palmTrunkGeo, palmTrunkMat, palmCoords.length);
    const pCrowns = new THREE.InstancedMesh(palmFrondGeo, palmCrownMat, palmCoords.length);
    pTrunks.castShadow = true;
    pCrowns.castShadow = true;

    for (let i = 0; i < palmCoords.length; i++) {
      const [px, pz] = palmCoords[i];
      const by = getGroundHeight(px, pz);
      const yaw = rand() * Math.PI * 2;
      const sc = randRange(0.9, 1.22);
      dummy.position.set(px, by, pz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      pTrunks.setMatrixAt(i, dummy.matrix);

      const crownX = px + Math.cos(yaw) * curX * sc;
      const crownZ = pz - Math.sin(yaw) * curX * sc;
      dummy.position.set(crownX, by + curY * sc, crownZ);
      dummy.rotation.set(0, yaw + 0.3, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      pCrowns.setMatrixAt(i, dummy.matrix);
    }
    pTrunks.instanceMatrix.needsUpdate = true;
    pCrowns.instanceMatrix.needsUpdate = true;
    _worldGroup.add(pTrunks, pCrowns);

    // --- Organic Multi-Tier Pine / Redwood Trees (Redwood Park & Hills) ---
    const pineCoords = [];
    const parkBlocks = [
      [-180, -180],
      [-90, -180],
      [90, -180],
      [-180, -90],
      [-90, -90],
      [90, -90],
    ];
    parkBlocks.forEach(([bx, bz]) => {
      for (let k = 0; k < 11; k++) {
        const tx = bx + randRange(-29, 29);
        const tz = bz + randRange(-29, 29);
        if (Math.abs(tx + 180) < 12 && Math.abs(tz + 180) < 10) continue;
        if (Math.abs(tx + 90) < 14 && Math.abs(tz + 175) < 10) continue;
        if (Math.abs(tx + 90) < 12 && Math.abs(tz + 90) < 12) continue;
        pineCoords.push([tx, tz]);
      }
    });
    for (let a = 0; a < 14; a++) {
      const ang = (a / 14) * Math.PI * 2;
      const lx = Math.cos(ang) * 29;
      const lz = -180 + Math.sin(ang) * 26;
      if (Math.abs(lx) > 6 || lz < -180) pineCoords.push([lx, lz]);
    }
    for (let k = 0; k < 140; k++) {
      const hx = randRange(-705, 240);
      const hz = randRange(-705, -245);
      if (isPointOnRoad(hx, hz)) continue;
      if (Math.hypot(hx + 120, hz + 510) < 22) continue;
      if (Math.hypot(hx + 180, hz + 390) < 28) continue;
      if (Math.hypot(hx + 320, hz + 330) < 28 || Math.hypot(hx - 110, hz + 510) < 28) continue;
      pineCoords.push([hx, hz]);
    }

    const pineTrunkGeo = new THREE.CylinderGeometry(0.28, 0.48, 4.4, 7);
    const pineTrunkMat = new THREE.MeshStandardMaterial({ map: barkTex, roughness: 0.92 });
    const pineFoliageParts = [];
    const tierSpecs = [
      { y: 4.1, rx: 2.5, ry: 1.5, rz: 2.4 },
      { y: 5.6, rx: 2.1, ry: 1.4, rz: 2.0 },
      { y: 7.0, rx: 1.6, ry: 1.3, rz: 1.6 },
      { y: 8.3, rx: 1.0, ry: 1.2, rz: 1.0 },
    ];
    tierSpecs.forEach((ts, idx) => {
      const mainLobe = new THREE.IcosahedronGeometry(1, 1);
      mainLobe.scale(ts.rx, ts.ry, ts.rz);
      mainLobe.translate(0, ts.y, 0);
      pineFoliageParts.push(mainLobe);
      if (idx < 3) {
        const sideLobe = new THREE.IcosahedronGeometry(0.75, 1);
        sideLobe.scale(ts.rx * 0.72, ts.ry * 0.75, ts.rz * 0.72);
        const ang = idx * 2.1;
        sideLobe.translate(Math.cos(ang) * ts.rx * 0.45, ts.y - 0.25, Math.sin(ang) * ts.rz * 0.45);
        pineFoliageParts.push(sideLobe);
      }
    });
    const pineCanopyGeo = mergeGeos(pineFoliageParts);
    const pineMat = new THREE.MeshStandardMaterial({ color: 0x205e35, roughness: 0.85 });

    const rTrunks = new THREE.InstancedMesh(pineTrunkGeo, pineTrunkMat, pineCoords.length);
    const rCanopies = new THREE.InstancedMesh(pineCanopyGeo, pineMat, pineCoords.length);
    rTrunks.castShadow = rCanopies.castShadow = true;

    for (let i = 0; i < pineCoords.length; i++) {
      const [px, pz] = pineCoords[i];
      const by = getGroundHeight(px, pz);
      const sc = randRange(0.85, 1.45);
      const yaw = rand() * Math.PI * 2;
      dummy.position.set(px, by + 2.2 * sc, pz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      rTrunks.setMatrixAt(i, dummy.matrix);

      dummy.position.set(px, by, pz);
      dummy.updateMatrix();
      rCanopies.setMatrixAt(i, dummy.matrix);
    }
    rTrunks.instanceMatrix.needsUpdate = true;
    rCanopies.instanceMatrix.needsUpdate = true;
    _worldGroup.add(rTrunks, rCanopies);

    // --- City Shade Trees with Multi-Layered Organic Canopies & Iron Tree Grates ---
    const cityTreeCoords = [
      [-33, -33], [33, -33], [-33, 33], [33, 33],
      [-57, -33], [-123, -33], [57, -33], [123, -33],
      [-33, -57], [33, -57], [-33, -123], [33, -123],
      [-33, 57], [33, 57], [57, 57], [123, 57],
    ];
    const cTrunkGeo = new THREE.CylinderGeometry(0.24, 0.36, 3.4, 7);
    const leafParts = [];
    [
      [0, 4.4, 0, 1.65],
      [-1.05, 3.9, 0.7, 1.25],
      [1.05, 4.0, -0.65, 1.3],
      [0.45, 4.1, 1.0, 1.2],
      [-0.5, 4.85, -0.5, 1.15],
    ].forEach(([lx, ly, lz, lr]) => {
      const puff = new THREE.IcosahedronGeometry(lr, 1);
      puff.translate(lx, ly, lz);
      leafParts.push(puff);
    });
    const cLeafGeo = mergeGeos(leafParts);
    const cLeafMat = new THREE.MeshStandardMaterial({ color: 0x41823c, roughness: 0.82 });
    const grateGeo = new THREE.BoxGeometry(2.6, 0.05, 2.6);
    const grateMat = new THREE.MeshStandardMaterial({ color: 0x262b33, roughness: 0.6, metalness: 0.5 });

    const cTrunks = new THREE.InstancedMesh(cTrunkGeo, pineTrunkMat, cityTreeCoords.length);
    const cLeaves = new THREE.InstancedMesh(cLeafGeo, cLeafMat, cityTreeCoords.length);
    const cGrates = new THREE.InstancedMesh(grateGeo, grateMat, cityTreeCoords.length);
    cTrunks.castShadow = cLeaves.castShadow = true;

    for (let i = 0; i < cityTreeCoords.length; i++) {
      const [tx, tz] = cityTreeCoords[i];
      const by = getGroundHeight(tx, tz);
      dummy.position.set(tx, by + 1.7, tz);
      dummy.rotation.set(0, i * 0.9, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      cTrunks.setMatrixAt(i, dummy.matrix);

      dummy.position.set(tx, by, tz);
      dummy.updateMatrix();
      cLeaves.setMatrixAt(i, dummy.matrix);

      dummy.position.set(tx, by + 0.025, tz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      cGrates.setMatrixAt(i, dummy.matrix);
    }
    cTrunks.instanceMatrix.needsUpdate = true;
    cLeaves.instanceMatrix.needsUpdate = true;
    cGrates.instanceMatrix.needsUpdate = true;
    _worldGroup.add(cTrunks, cLeaves, cGrates);
  }

  function buildStreetLightsAndTrafficPoles() {
    const dummy = new THREE.Object3D();

    // Streetlights along block corners & mid-blocks
    const lightPositions = [];
    for (let ix = 0; ix < BLOCK_CENTERS.length; ix++) {
      for (let iz = 0; iz < BLOCK_CENTERS.length; iz++) {
        const bx = BLOCK_CENTERS[ix];
        const bz = BLOCK_CENTERS[iz];
        lightPositions.push({ x: bx - 34, z: bz - 34, rot: Math.PI / 4 });
        lightPositions.push({ x: bx + 34, z: bz + 34, rot: -Math.PI * 0.75 });
      }
    }

    const poleGeo = new THREE.CylinderGeometry(0.14, 0.2, 6.4, 6);
    const poleMat = new THREE.MeshLambertMaterial({ color: 0x353c45 });
    const armGeo = new THREE.BoxGeometry(0.18, 0.16, 2.2);
    const bulbGeo = new THREE.SphereGeometry(0.32, 8, 6);
    _streetLightBulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff3d1,
      emissive: 0xffd27a,
      emissiveIntensity: 0.2,
    });
    const haloGeo = new THREE.ConeGeometry(2.6, 5.5, 10, 1, true);
    _streetLightHaloMat = new THREE.MeshBasicMaterial({
      color: 0xffe29c,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const poles = new THREE.InstancedMesh(poleGeo, poleMat, lightPositions.length);
    const arms = new THREE.InstancedMesh(armGeo, poleMat, lightPositions.length);
    const bulbs = new THREE.InstancedMesh(bulbGeo, _streetLightBulbMat, lightPositions.length);
    const halos = new THREE.InstancedMesh(haloGeo, _streetLightHaloMat, lightPositions.length);

    for (let i = 0; i < lightPositions.length; i++) {
      const lp = lightPositions[i];
      const by = SIDEWALK_HEIGHT;

      dummy.position.set(lp.x, by + 3.2, lp.z);
      dummy.rotation.set(0, lp.rot, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);

      const ax = lp.x - Math.sin(lp.rot) * 0.9;
      const az = lp.z - Math.cos(lp.rot) * 0.9;
      dummy.position.set(ax, by + 6.3, az);
      dummy.updateMatrix();
      arms.setMatrixAt(i, dummy.matrix);

      const bx = lp.x - Math.sin(lp.rot) * 1.85;
      const bz = lp.z - Math.cos(lp.rot) * 1.85;
      dummy.position.set(bx, by + 6.1, bz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      bulbs.setMatrixAt(i, dummy.matrix);

      dummy.position.set(bx, by + 3.3, bz);
      dummy.updateMatrix();
      halos.setMatrixAt(i, dummy.matrix);
    }

    poles.instanceMatrix.needsUpdate = true;
    arms.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;
    halos.instanceMatrix.needsUpdate = true;
    _worldGroup.add(poles, arms, bulbs, halos);

    // Traffic Signal Poles with cantilevered arms and 3-lens Red/Amber/Green heads
    const signalCoords = [];
    const innerRoads = [-135, -45, 45, 135];
    for (let ix = 0; ix < innerRoads.length; ix++) {
      for (let iz = 0; iz < innerRoads.length; iz++) {
        signalCoords.push([innerRoads[ix] - 9.2, innerRoads[iz] - 9.2]);
      }
    }

    const tPoleGeo = new THREE.CylinderGeometry(0.16, 0.22, 5.4, 6);
    const tArmGeo = new THREE.BoxGeometry(3.2, 0.18, 0.18);
    const tBoxGeo = new THREE.BoxGeometry(0.68, 2.0, 0.65);
    const tBoxMat = new THREE.MeshStandardMaterial({ color: 0x1d2128, roughness: 0.6 });
    _trafficRedMat = new THREE.MeshBasicMaterial({ color: 0xff3b3b });
    _trafficAmberMat = new THREE.MeshBasicMaterial({ color: 0x4a3510 });
    _trafficGreenMat = new THREE.MeshBasicMaterial({ color: 0x114d24 });
    const lensGeo = new THREE.SphereGeometry(0.2, 6, 6);

    const tPoles = new THREE.InstancedMesh(tPoleGeo, poleMat, signalCoords.length);
    const tArms = new THREE.InstancedMesh(tArmGeo, poleMat, signalCoords.length);
    const tBoxes = new THREE.InstancedMesh(tBoxGeo, tBoxMat, signalCoords.length);
    const tReds = new THREE.InstancedMesh(lensGeo, _trafficRedMat, signalCoords.length);
    const tAmbers = new THREE.InstancedMesh(lensGeo, _trafficAmberMat, signalCoords.length);
    const tGreens = new THREE.InstancedMesh(lensGeo, _trafficGreenMat, signalCoords.length);

    for (let i = 0; i < signalCoords.length; i++) {
      const [sx, sz] = signalCoords[i];
      dummy.position.set(sx, SIDEWALK_HEIGHT + 2.7, sz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tPoles.setMatrixAt(i, dummy.matrix);

      dummy.position.set(sx + 1.4, SIDEWALK_HEIGHT + 5.25, sz);
      dummy.updateMatrix();
      tArms.setMatrixAt(i, dummy.matrix);

      dummy.position.set(sx + 2.4, SIDEWALK_HEIGHT + 4.9, sz);
      dummy.updateMatrix();
      tBoxes.setMatrixAt(i, dummy.matrix);

      dummy.position.set(sx + 2.4, SIDEWALK_HEIGHT + 5.45, sz + 0.3);
      dummy.updateMatrix();
      tReds.setMatrixAt(i, dummy.matrix);

      dummy.position.set(sx + 2.4, SIDEWALK_HEIGHT + 4.9, sz + 0.3);
      dummy.updateMatrix();
      tAmbers.setMatrixAt(i, dummy.matrix);

      dummy.position.set(sx + 2.4, SIDEWALK_HEIGHT + 4.35, sz + 0.3);
      dummy.updateMatrix();
      tGreens.setMatrixAt(i, dummy.matrix);
    }

    tPoles.instanceMatrix.needsUpdate = true;
    tArms.instanceMatrix.needsUpdate = true;
    tBoxes.instanceMatrix.needsUpdate = true;
    tReds.instanceMatrix.needsUpdate = true;
    tAmbers.instanceMatrix.needsUpdate = true;
    tGreens.instanceMatrix.needsUpdate = true;
    _worldGroup.add(tPoles, tArms, tBoxes, tReds, tAmbers, tGreens);

    // Street & Park Benches (wooden slats + dark iron legs)
    const benchPositions = [
      [-10, -28, 0], [10, -28, 0], [-10, 28, Math.PI], [10, 28, Math.PI],
      [-7, -104, 0], [7, -104, 0], [0, -156, 0], [80, -172, Math.PI / 4],
      [-236, -15, Math.PI / 2], [-236, 15, Math.PI / 2], [-108, 236, 0], [-72, 236, 0],
    ];
    const benchParts = [];
    const bSeat = new THREE.BoxGeometry(2.2, 0.12, 0.65);
    bSeat.translate(0, 0.48, 0);
    const bBack = new THREE.BoxGeometry(2.2, 0.5, 0.1);
    bBack.translate(0, 0.78, -0.28);
    const bLegL = new THREE.BoxGeometry(0.14, 0.48, 0.6);
    bLegL.translate(-0.9, 0.24, 0);
    const bLegR = new THREE.BoxGeometry(0.14, 0.48, 0.6);
    bLegR.translate(0.9, 0.24, 0);
    benchParts.push(bSeat, bBack, bLegL, bLegR);
    const benchGeo = mergeGeos(benchParts);
    const benchMat = new THREE.MeshStandardMaterial({ color: 0x7c5032, roughness: 0.78 });
    const benches = new THREE.InstancedMesh(benchGeo, benchMat, benchPositions.length);
    benches.castShadow = true;
    for (let i = 0; i < benchPositions.length; i++) {
      const [bx, bz, rot] = benchPositions[i];
      dummy.position.set(bx, SIDEWALK_HEIGHT, bz);
      dummy.rotation.set(0, rot, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      benches.setMatrixAt(i, dummy.matrix);
    }
    benches.instanceMatrix.needsUpdate = true;
    _worldGroup.add(benches);

    // Fire Hydrants near urban corners
    const hydrantCoords = [
      [-34, -14], [34, -14], [-58, -14], [-122, 14], [58, -14], [122, 14],
      [-34, 58], [34, 58], [58, 58], [-148, 58],
    ];
    const hyParts = [];
    const hyBody = new THREE.CylinderGeometry(0.18, 0.22, 0.72, 8);
    hyBody.translate(0, 0.36, 0);
    const hyTop = new THREE.SphereGeometry(0.2, 8, 6);
    hyTop.translate(0, 0.74, 0);
    const hyNoz = new THREE.CylinderGeometry(0.08, 0.08, 0.5, 6);
    hyNoz.rotateZ(Math.PI / 2);
    hyNoz.translate(0, 0.5, 0);
    hyParts.push(hyBody, hyTop, hyNoz);
    const hydrantGeo = mergeGeos(hyParts);
    const hydrantMat = new THREE.MeshStandardMaterial({ color: 0xd92b2b, roughness: 0.4, metalness: 0.3 });
    const hydrants = new THREE.InstancedMesh(hydrantGeo, hydrantMat, hydrantCoords.length);
    hydrants.castShadow = true;
    for (let i = 0; i < hydrantCoords.length; i++) {
      const [hx, hz] = hydrantCoords[i];
      dummy.position.set(hx, SIDEWALK_HEIGHT, hz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      hydrants.setMatrixAt(i, dummy.matrix);
    }
    hydrants.instanceMatrix.needsUpdate = true;
    _worldGroup.add(hydrants);

    // Bus Shelters along main Downtown avenues
    const shelterCoords = [
      [-35, 0, Math.PI / 2],
      [35, 0, -Math.PI / 2],
      [0, 56, 0],
      [-56, 35, Math.PI],
    ];
    const sFrameMat = new THREE.MeshStandardMaterial({ color: 0x2c3440, roughness: 0.45, metalness: 0.5 });
    const sGlassMat = new THREE.MeshStandardMaterial({
      color: 0x9ed8f5,
      transparent: true,
      opacity: 0.45,
      roughness: 0.12,
      metalness: 0.4,
    });
    const sAdMat = new THREE.MeshBasicMaterial({ color: 0x35c9ff });
    shelterCoords.forEach(([sx, sz, rot]) => {
      const sh = new THREE.Group();
      sh.position.set(sx, SIDEWALK_HEIGHT, sz);
      sh.rotation.y = rot;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.16, 1.8), sFrameMat);
      roof.position.set(0, 2.55, 0);
      const back = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.35, 0.08), sGlassMat);
      back.position.set(0, 1.25, -0.78);
      const pL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.5, 0.12), sFrameMat);
      pL.position.set(-2.05, 1.25, -0.78);
      const pR = pL.clone();
      pR.position.x = 2.05;
      const ad = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.1, 1.4), sAdMat);
      ad.position.set(2.05, 1.2, 0);
      sh.add(roof, back, pL, pR, ad);
      _worldGroup.add(sh);
    });
  }

  // ---------- Public API ----------

  function init(scene, renderer) {
    _scene = scene;
    _seed = 421337;

    if (_worldGroup && _worldGroup.parent) {
      _worldGroup.parent.remove(_worldGroup);
    }

    _worldGroup = new THREE.Group();
    _worldGroup.name = "GTAWorldGroup";
    scene.add(_worldGroup);

    // Reset state
    _colliders = [];
    _colliderGrid = new Map();
    _waterZones = [];
    _piers = [];
    _islandBoxes = [];
    _ramps = [];
    _boatRamps = [];
    _helipads = [];
    _boatSpawns = [];
    _minimapBuildings = [];
    _minimapRoads = [];
    _minimapWater = [];
    _sidewalkBounds = [];
    _sidewalkPads = [];
    _waterMeshes = [];
    _foamMeshes = [];
    _neonSigns = [];
    _windowMats = [];
    _beaconMeshes = [];
    _clouds = [];
    _animTime = 0;

    buildSkyAndLights(scene, renderer);
    buildBaseTerrain();
    buildDistantHeadlands();
    buildOceanAndLakes();
    buildRoadsAndSidewalks();
    buildDowntownNeon();
    buildHarborDocks();
    buildPalmSuburbs();
    buildRedwoodPark();
    buildOuterRegions();
    buildStuntRamps();
    buildGroundHelipads();
    buildFoliage();
    buildStreetLightsAndTrafficPoles();

    updateAtmosphere(0.38, scene);
  }

  function update(dt, timeOfDay01) {
    const step = dt > 0 ? Math.min(dt, 0.1) : 0.016;
    _animTime += step;

    if (typeof timeOfDay01 === "number") {
      updateAtmosphere(timeOfDay01, _scene);
    }

    // Multi-layered water shimmer & bump ripples
    if (_waterTex) {
      _waterTex.offset.x = (_animTime * 0.028) % 1;
      _waterTex.offset.y = Math.sin(_animTime * 0.45) * 0.04;
    }
    if (_waterBumpTex) {
      _waterBumpTex.offset.x = (-_animTime * 0.036) % 1;
      _waterBumpTex.offset.y = (_animTime * 0.022) % 1;
    }

    // Shoreline white foam gentle tide pulse
    for (let i = 0; i < _foamMeshes.length; i++) {
      const fm = _foamMeshes[i];
      fm.position.y = -0.13 + Math.sin(_animTime * 2.1 + fm.userData.phase) * 0.02;
    }

    // Traffic signal light cycle (Red -> Green -> Amber)
    if (_trafficRedMat && _trafficAmberMat && _trafficGreenMat) {
      const phase = _animTime % 12;
      if (phase < 5.5) {
        _trafficGreenMat.color.setHex(0x2cf270);
        _trafficAmberMat.color.setHex(0x4a3510);
        _trafficRedMat.color.setHex(0x4a1212);
      } else if (phase < 7.2) {
        _trafficGreenMat.color.setHex(0x114d24);
        _trafficAmberMat.color.setHex(0xffb82e);
        _trafficRedMat.color.setHex(0x4a1212);
      } else {
        _trafficGreenMat.color.setHex(0x114d24);
        _trafficAmberMat.color.setHex(0x4a3510);
        _trafficRedMat.color.setHex(0xff3b3b);
      }
    }

    // Drifting clouds across expanded ±760 sky
    for (let i = 0; i < _clouds.length; i++) {
      const c = _clouds[i];
      c.position.x += c.userData.speed * step;
      if (c.position.x > 840) c.position.x = -840;
    }

    // Pulsing neon billboards
    for (let i = 0; i < _neonSigns.length; i++) {
      const s = _neonSigns[i];
      const pulse = 1.05 + 0.35 * Math.sin(_animTime * 3.2 + s.userData.phase);
      s.material.emissiveIntensity = pulse;
    }

    // Blinking skyscraper rooftop aviation beacons
    for (let i = 0; i < _beaconMeshes.length; i++) {
      const b = _beaconMeshes[i];
      const on = Math.sin(_animTime * 3.5 + b.userData.phase) > 0.1;
      b.visible = on;
    }
  }

  function getRoadNetwork() {
    const lanes = [];
    for (let i = 0; i < ROAD_COORDS.length; i++) {
      const rc = ROAD_COORDS[i];
      const ew = getRoadRangeEW(rc);
      const ewMin = ew.min + 8;
      const ewMax = ew.max - 8;
      lanes.push({ axis: "x", coord: rc + LANE_OFFSET, dir: 1, min: ewMin, max: ewMax });
      lanes.push({ axis: "x", coord: rc - LANE_OFFSET, dir: -1, min: ewMin, max: ewMax });

      const ns = getRoadRangeNS(rc);
      const nsMin = ns.min + 8;
      const nsMax = ns.max - 8;
      lanes.push({ axis: "z", coord: rc - LANE_OFFSET, dir: 1, min: nsMin, max: nsMax });
      lanes.push({ axis: "z", coord: rc + LANE_OFFSET, dir: -1, min: nsMin, max: nsMax });
    }

    const intersections = [];
    for (let ix = 0; ix < ROAD_COORDS.length; ix++) {
      const rx = ROAD_COORDS[ix];
      const ns = getRoadRangeNS(rx);
      for (let iz = 0; iz < ROAD_COORDS.length; iz++) {
        const rz = ROAD_COORDS[iz];
        const ew = getRoadRangeEW(rz);
        if (rz >= ns.min && rz <= ns.max && rx >= ew.min && rx <= ew.max) {
          intersections.push({ x: rx, z: rz });
        }
      }
    }

    return {
      lanes: lanes,
      intersections: intersections,
      sidewalkBounds: _sidewalkBounds.slice(),
    };
  }

  function getMinimapData() {
    return {
      bounds: WORLD_BOUND,
      buildings: _minimapBuildings.slice(),
      roads: _minimapRoads.slice(),
      water: _minimapWater.slice(),
    };
  }

  function getHelipads() {
    return _helipads.map((h) => ({ x: h.x, y: h.y, z: h.z, name: h.name }));
  }

  function getBoatSpawns() {
    return _boatSpawns.map((b) => ({ x: b.x, y: b.y, z: b.z, yaw: b.yaw }));
  }

  window.GTAWorld = {
    init: init,
    update: update,
    updateAtmosphere: updateAtmosphere,
    resolveCollision: resolveCollision,
    getGroundHeight: getGroundHeight,
    getDistrict: getDistrict,
    getRoadNetwork: getRoadNetwork,
    getMinimapData: getMinimapData,
    isPointInWater: isPointInWater,
    getHelipads: getHelipads,
    getBoatSpawns: getBoatSpawns,
  };
})();
