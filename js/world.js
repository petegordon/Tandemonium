// ============================================================
// WORLD — terrain ground, road chunks, trees, lighting
// ============================================================

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoadPath } from './road-path.js';
import { RoadChunkManager } from './road-chunks.js';
import { isLowPower } from './config.js';
import { deriveSeed, SALT } from './daily-seed.js';
import { buildArchPuffs, archTime } from './arch-puffs.js';
import { buildGrandmaFinish, HOUSE_SPOT, housePushOut } from './grandma-finish.js';
import { bikeSegment, BIKE_CONTACT_RADIUS } from './versus/bike-contact.js';
import { buildGrandmaHouse, HOUSE } from './props-3d.js';
import { buildTutorialBoard, boardPose, BOARD_PLACES } from './tutorial-board.js';
import { tutorialPhaseGates } from './race-config.js';

const GROUND_SIZE = 500;
const GROUND_SEGS_FULL = 120;    // ~4.2-unit vertex spacing — covers visible road/tree range
const GROUND_SEGS_LOW = 60;      // reduced for low-end devices

// How far the ground is sunk beneath the road surface, and over what lateral
// distance it comes back up. The road mesh is 9 m wide, so the full drop is
// hidden under it and the ramp is finished before the grass is anything the
// rider looks at.
const ROAD_CLEARANCE_DROP = 0.30;   // metres, at the road centre
const ROAD_CLEARANCE_INNER = 5;     // full drop out to here
const ROAD_CLEARANCE_OUTER = 16;    // back to flat by here
const TREE_POOL_SIZE = 400;
const TREE_AHEAD = 250;       // trees placed this far ahead
const TREE_BEHIND = 50;       // keep trees this far behind
const TREE_AHEAD_LOW = 120;   // Low tier: trees drawn this far ahead (the fog hides the edge)
const TREE_BASE_OFFSET = 0.94; // model origin is this far above its base

const CLOUD_COUNT = 100;
const CLOUD_AHEAD = 400;
const CLOUD_BEHIND = 250;
const CLOUD_MIN_Y = 10;
const CLOUD_MAX_Y = 20;
const CLOUD_DRIFT = 1.5;      // units/sec lateral drift

// Chromakey shaders for green-screen video billboards.
// Uses green-dominance (G - max(R,B)) instead of distance from a single key color,
// so it handles wide-ranging green screens (dark to light) in a single pass.
const chromakeyVertex = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const chromakeyFragment = `
  uniform sampler2D map;
  uniform sampler2D maskTex;
  uniform float threshold;
  uniform float smoothness;
  varying vec2 vUv;
  void main() {
    float mask = texture2D(maskTex, vUv).r;
    if (mask > 0.5) discard;
    vec4 texColor = texture2D(map, vUv);
    // Green dominance: how much G exceeds the stronger of R and B
    float greenDom = texColor.g - max(texColor.r, texColor.b);
    // Pixels where green dominates → transparent
    float alpha = 1.0 - smoothstep(threshold, threshold + smoothness, greenDom);
    if (alpha < 0.01) discard;
    // Spill suppression: reduce green where it exceeds average of R and B
    vec3 col = texColor.rgb;
    float spillMax = 0.5 * (col.r + col.b) + 0.05;
    col.g = min(col.g, spillMax);
    gl_FragColor = vec4(col, alpha);
  }
`;

export class World {
  /**
   * The world every existing level is built from. B-4 made the seed a
   * parameter; 42 must keep producing the exact road, trees, clouds and
   * balloons players already know, so it is special-cased to the original
   * literals rather than run through the derivation.
   */
  static DEFAULT_ROAD_SEED = 42;

  /**
   * The four seeds a world needs, from one integer.
   *
   * The legacy case is explicit on purpose: `deriveSeed(42, …)` would produce
   * perfectly good seeds that are NOT 42/137/271/53, and every tree in the
   * game would move. Do not try to be clever here.
   */
  static seedsFor(seed) {
    if (seed === World.DEFAULT_ROAD_SEED || seed == null) {
      return { road: 42, trees: 137, clouds: 271, balloons: 53 };
    }
    return {
      road: deriveSeed(seed, SALT.road),
      trees: deriveSeed(seed, SALT.trees),
      clouds: deriveSeed(seed, SALT.clouds),
      balloons: deriveSeed(seed, SALT.balloons)
    };
  }

  constructor(scene, options = {}) {
    this.scene = scene;
    this._lowEnd = !!options.lowEnd;
    // Low quality tier: trees drawn as one instanced batch, and less far.
    // Placement and collisions are the same at every tier (fair rides).
    this._tier = options.tier || (this._lowEnd ? 'medium' : 'high');
    this._treeAhead = this._tier === 'low' ? TREE_AHEAD_LOW : TREE_AHEAD;
    this._treeBatch = null;   // InstancedMesh per tree part, when batched
    this._treeTemplate = null;
    // Brighter, warmer lighting is part of the Show Riders experience (so the
    // riders' Victorian colors read); off = the original world lighting.
    this._showRiders = !!options.showRiders;
    // #456 · 'lean' riders lighting: no fill light, a brighter hemisphere instead
    this._leanRidersLight = options.ridersLight === 'lean';
    this.tileSize = 4;

    // Road path (deterministic). The seed the whole world is built from —
    // B-4 made this a parameter so a shared "Today's Road" can exist. The
    // default is the legacy world, byte for byte.
    this.roadSeed = options.roadSeed ?? World.DEFAULT_ROAD_SEED;
    const seeds = World.seedsFor(this.roadSeed);
    this.roadPath = new RoadPath(seeds.road);

    // Road chunks
    this.roadChunks = new RoadChunkManager(scene, this.roadPath);

    // Ground deformation tracking — skip when snap position unchanged
    this._lastSnapX = NaN;
    this._lastSnapZ = NaN;

    // Tree PRNG — separate seed so road path changes don't affect trees
    this._treeRngState = seeds.trees;
    this._treeSeedBase = seeds.trees;
    this._treeSeededRandom = () => {
      this._treeRngState = (this._treeRngState * 9301 + 49297) % 233280;
      return this._treeRngState / 233280;
    };

    // Tree pool
    this._treePool = [];     // { mesh, roadD, lateralOffset, scale, active }
    this._treeNextD = 0;     // next road-distance to place trees at
    this._treeSpacing = 3;   // average spacing along road
    this._treeModelReady = false;

    // Cloud pool
    this._cloudPool = [];    // { group, roadD, lateralOffset, baseY }
    this._cloudNextD = 0;
    this._cloudSpacing = 10;

    // Cloud PRNG — separate seed
    this._cloudRngState = seeds.clouds;
    this._cloudSeedBase = seeds.clouds;
    this._cloudSeededRandom = () => {
      this._cloudRngState = (this._cloudRngState * 9301 + 49297) % 233280;
      return this._cloudRngState / 233280;
    };

    // Hot air balloons
    this._balloons = [];
    this._balloonRngState = seeds.balloons;
    this._balloonSeedBase = seeds.balloons;
    this._balloonSeededRandom = () => {
      this._balloonRngState = (this._balloonRngState * 9301 + 49297) % 233280;
      return this._balloonRngState / 233280;
    };

    this._noTrees = new URLSearchParams(window.location.search).has('notrees') || !!options.noTrees;
    this._buildGround();
    if (!this._noTrees) this._buildTreePool();
    if (!this._noTrees) this._buildClouds();
    this._buildLighting();

    // Race markers (checkpoints + destination)
    this._raceMarkers = [];  // { mesh, roadD, type }
    /** @type {ReturnType<typeof buildGrandmaFinish>|null} #475 Grandma + props at her house */
    this._grandmaFinish = null;
  }

  _buildGround() {
    const segs = this._lowEnd ? GROUND_SEGS_LOW : GROUND_SEGS_FULL;
    const geom = new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE, segs, segs);
    const size = 512;
    const canvas2d = document.createElement('canvas');
    canvas2d.width = size;
    canvas2d.height = size;
    const ctx = canvas2d.getContext('2d');
    const imgData = ctx.createImageData(size, size);
    const d = imgData.data;

    // Seeded PRNG
    let seed = 12345;
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

    // Value noise with permutation table
    const perm = new Uint8Array(512);
    for (let i = 0; i < 256; i++) perm[i] = Math.floor(rand() * 256);
    for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
    const grad = new Float32Array(256);
    for (let i = 0; i < 256; i++) grad[i] = rand();

    const noise2d = (x, y) => {
      const ix = Math.floor(x) & 255, iy = Math.floor(y) & 255;
      const fx = x - Math.floor(x), fy = y - Math.floor(y);
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const v00 = grad[perm[ix + perm[iy]]];
      const v10 = grad[perm[ix + 1 + perm[iy]]];
      const v01 = grad[perm[ix + perm[iy + 1]]];
      const v11 = grad[perm[ix + 1 + perm[iy + 1]]];
      return v00 + sx * (v10 - v00) + sy * (v01 - v00) + sx * sy * (v11 - v10 - v01 + v00);
    };

    // Multi-octave fbm
    const fbm = (x, y) => {
      return noise2d(x, y) * 0.5 + noise2d(x * 2.1, y * 2.1) * 0.3 + noise2d(x * 4.7, y * 4.7) * 0.2;
    };

    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const idx = (py * size + px) * 4;

        // Multi-scale noise layers
        const terrain = fbm(px * 0.012, py * 0.012);     // large patches
        const mid = noise2d(px * 0.05, py * 0.05);        // medium detail
        const detail = noise2d(px * 0.12, py * 0.12);     // fine detail
        const fine = noise2d(px * 0.35, py * 0.35);       // per-blade scale
        const clump = fbm(px * 0.035 + 60, py * 0.035 + 60); // grass clumps

        let r, g, b;

        // Rock outcrops
        const rockZone = terrain < 0.2;
        const rockTransition = terrain >= 0.2 && terrain < 0.28;

        // Dirt patches
        const dirtZone = terrain > 0.62;
        const dirtTransition = terrain > 0.56 && terrain <= 0.62;

        if (rockZone) {
          // Rock — gray-brown boulders with variation
          const br = 0.55 + mid * 0.3 + fine * 0.15;
          r = (115 + detail * 30) * br;
          g = (108 + detail * 25) * br;
          b = (95 + detail * 25) * br;
          // Some rocks darker / more brown
          if (fine > 0.6) { r *= 1.1; g *= 0.95; }
        } else if (rockTransition) {
          // Rock → grass blend
          const bl = (terrain - 0.2) / 0.08;
          const rBr = 0.55 + mid * 0.3 + fine * 0.15;
          const rockR = (115 + detail * 30) * rBr;
          const rockG = (108 + detail * 25) * rBr;
          const rockB = (95 + detail * 25) * rBr;
          const gBr = 0.5 + clump * 0.3 + fine * 0.1;
          const grassR = (30 + mid * 20) * gBr;
          const grassG = (85 + mid * 45 + clump * 25) * gBr;
          const grassB = (22 + mid * 12) * gBr;
          r = rockR * (1 - bl) + grassR * bl;
          g = rockG * (1 - bl) + grassG * bl;
          b = rockB * (1 - bl) + grassB * bl;
        } else if (dirtZone) {
          // Dirt — warm brown
          const br = 0.75 + mid * 0.2 + fine * 0.1;
          r = (130 + detail * 30) * br;
          g = (100 + detail * 20) * br;
          b = (60 + detail * 15) * br;
        } else if (dirtTransition) {
          // Grass → dirt blend
          const bl = (terrain - 0.56) / 0.06;
          const dBr = 0.75 + mid * 0.2 + fine * 0.1;
          const dirtR = (130 + detail * 30) * dBr;
          const dirtG = (100 + detail * 20) * dBr;
          const dirtB = (60 + detail * 15) * dBr;
          const gBr = 0.5 + clump * 0.3 + fine * 0.1;
          const grassR = (30 + mid * 20) * gBr;
          const grassG = (85 + mid * 45 + clump * 25) * gBr;
          const grassB = (22 + mid * 12) * gBr;
          r = grassR * (1 - bl) + dirtR * bl;
          g = grassG * (1 - bl) + dirtG * bl;
          b = grassB * (1 - bl) + dirtB * bl;
        } else {
          // GRASS — deep, lush, saturated greens with thick texture
          const gBr = 0.5 + clump * 0.3 + fine * 0.1;
          const hueShift = (mid - 0.5) * 18;
          r = Math.max(0, (30 + hueShift * 0.7 + mid * 20) * gBr);
          g = (85 + mid * 45 + clump * 25 - hueShift * 0.2) * gBr;
          b = Math.max(0, (22 + hueShift * 0.3 + mid * 12) * gBr);

          // Dark shadow tufts — simulate thick grass depth
          if (detail > 0.55 && fine < 0.45) {
            r *= 0.55; g *= 0.65; b *= 0.5;
          }
          // Bright highlight tufts — sun-lit blade tips
          else if (detail < 0.3 && fine > 0.65) {
            r += 12; g += 20; b += 5;
          }

          // Scattered rocks within grass
          const rockScatter = noise2d(px * 0.09 + 40, py * 0.09 + 40);
          if (rockScatter > 0.74) {
            const bl = (rockScatter - 0.74) / 0.26;
            const rb = 0.55 + fine * 0.35;
            r = r * (1 - bl) + 105 * rb * bl;
            g = g * (1 - bl) + 100 * rb * bl;
            b = b * (1 - bl) + 90 * rb * bl;
          }
        }

        d[idx]     = Math.max(0, Math.min(255, Math.floor(r)));
        d[idx + 1] = Math.max(0, Math.min(255, Math.floor(g)));
        d[idx + 2] = Math.max(0, Math.min(255, Math.floor(b)));
        d[idx + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);
    const texture = new THREE.CanvasTexture(canvas2d);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    const mat = new THREE.MeshStandardMaterial({ map: texture });

    this.floor = new THREE.Mesh(geom, mat);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.floor.frustumCulled = false; // always visible around bike — skip bounding sphere

    // Pre-set all normals to (0,1,0) — ground is nearly flat, no need to recompute per frame
    const normalAttr = geom.attributes.normal;
    for (let i = 0; i < normalAttr.count; i++) {
      normalAttr.setXYZ(i, 0, 0, 1); // in geometry space (rotated -PI/2 on X → world Y up)
    }
    normalAttr.needsUpdate = true;

    this.scene.add(this.floor);
  }

  _buildTreePool() {
    const scales = [0.7, 1.0, 1.3];

    // Load GLB pine tree model, then populate pool with clones
    const loader = new GLTFLoader();
    loader.load('assets/landscape/lowpoly_pine_tree.glb', (gltf) => {
      const template = gltf.scene;
      // Fix Sketchfab baked transforms: node "PineTree_001" has 100x scale
      // and a large translation offset — neutralise them so the tree is
      // ~2.5 units tall and centred at origin.
      template.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
        }
        if (child.name === 'PineTree_001') {
          child.scale.setScalar(1);
          child.position.set(0, 0, 0);
        }
      });

      for (let i = 0; i < TREE_POOL_SIZE; i++) {
        const si = i % scales.length;
        const scale = scales[si];
        const mesh = template.clone();
        mesh.scale.setScalar(scale);
        mesh.visible = false;
        // Slight random Y rotation for variety
        mesh.rotation.set(0, (i * 2.399) % (Math.PI * 2), 0);
        this.scene.add(mesh);

        this._treePool.push({
          mesh,
          roadD: -1,
          lateralOffset: 0,
          scale,
          active: false
        });
      }

      this._treeModelReady = true;
      this._treeTemplate = template;
      // Now place all trees for the loop
      this._placeTreesUpTo(this.roadPath.loopLength);
      if (this._tier === 'low') this._setTreeBatch(true);
    }, undefined, (err) => {
      console.error('Failed to load pine tree model:', err);
    });
  }

  _placeTreesUpTo(maxD) {
    const cap = this.roadPath.loopLength;
    if (maxD > cap) maxD = cap;

    while (this._treeNextD < maxD) {
      const d = this._treeNextD;
      this._treeNextD += this._treeSpacing + this._treeSeededRandom() * 4;

      // Find inactive tree slot
      const slot = this._treePool.find(t => !t.active);
      if (!slot) break;

      const side = this._treeSeededRandom() > 0.5 ? 1 : -1;
      const lateralDist = 5 + this._treeSeededRandom() * 40;
      const lateralOffset = side * lateralDist;

      const pt = this.roadPath.getPointAtDistance(d);
      const fwdX = Math.sin(pt.heading);
      const fwdZ = Math.cos(pt.heading);
      const rightX = fwdZ;
      const rightZ = -fwdX;

      const worldX = pt.x + rightX * lateralOffset;
      const worldZ = pt.z + rightZ * lateralOffset;
      const terrainY = pt.y;

      slot.mesh.position.set(worldX, terrainY + TREE_BASE_OFFSET * slot.scale, worldZ);
      slot.mesh.visible = false;
      slot.roadD = d;
      slot.lateralOffset = lateralOffset;
      slot.active = true;
    }
  }

  /**
   * Wrap-aware "is roadD within (-behind, +ahead) of any anchor" test.
   * Anchors is an array of road distances (1 normally, 2 in versus).
   */
  _nearAnyAnchor(roadD, anchors, behind, ahead) {
    const L = this.roadPath.loopLength;
    for (const d of anchors) {
      let rel = roadD - d;
      if (rel < -L / 2) rel += L;
      if (rel > L / 2) rel -= L;
      if (rel > -behind && rel < ahead) return true;
    }
    return false;
  }

  _updateTreeVisibility(anchors) {
    for (const slot of this._treePool) {
      if (!slot.active) continue;
      slot.mesh.visible = this._nearAnyAnchor(slot.roadD, anchors, TREE_BEHIND, this._treeAhead);
    }
  }

  /**
   * Quality tier, live. Low draws the trees as one instanced batch (a few
   * draw calls instead of one per tree part) and only TREE_AHEAD_LOW ahead.
   * @param {'low'|'medium'|'high'} tier
   */
  setTier(tier) {
    this._tier = tier;
    this._treeAhead = tier === 'low' ? TREE_AHEAD_LOW : TREE_AHEAD;
    this._setTreeBatch(tier === 'low');
  }

  /**
   * Each cloud's puffs drawn as one merged mesh: one draw call per cloud
   * instead of 10-18 (clouds were the biggest draw-call cost at every
   * tier). It looks the same — one material, no depth write.
   * @param {THREE.Group} group
   */
  _mergeCloudPuffs(group) {
    const puffs = group.children.slice();
    if (puffs.length < 2) return;
    const geos = puffs.map((p) => { p.updateMatrix(); return p.geometry.clone().applyMatrix4(p.matrix); });
    const merged = new THREE.Mesh(mergeGeometries(geos), puffs[0].material);
    for (const g of geos) g.dispose();
    group.clear();
    group.add(merged);
  }

  /** @param {boolean} on */
  _setTreeBatch(on) {
    if (!this._treeModelReady || on === !!this._treeBatch) return;
    const parked = !!this._parkedObjects;
    if (on) {
      const parts = [];
      this._treeTemplate.updateMatrixWorld(true);
      this._treeTemplate.traverse((o) => { if (o.isMesh) parts.push(o); });
      this._treeBatch = parts.map((p) => {
        const im = new THREE.InstancedMesh(p.geometry, p.material, TREE_POOL_SIZE);
        im.count = 0;
        im.frustumCulled = false;   // instances spread along the road
        im.userData.part = p.matrixWorld.clone();   // the part within one tree
        if (!parked) this.scene.add(im);
        return im;
      });
      // The slot meshes stay as placement/collision proxies, off the scene.
      for (const s of this._treePool) this.scene.remove(s.mesh);
      if (parked) {
        const slots = new Set(this._treePool.map((s) => s.mesh));
        this._parkedObjects = this._parkedObjects.filter((o) => !slots.has(o)).concat(this._treeBatch);
      }
      this._syncTreeBatch();   // draw now, even if the world isn't updating (Options open)
    } else {
      const batch = new Set(this._treeBatch);
      for (const im of this._treeBatch) { this.scene.remove(im); im.dispose(); }
      this._treeBatch = null;
      if (!parked) for (const s of this._treePool) this.scene.add(s.mesh);
      else this._parkedObjects = this._parkedObjects.filter((o) => !batch.has(o)).concat(this._treePool.map((s) => s.mesh));
    }
  }

  /** Copy the visible trees into the batch (after visibility and heights). */
  _syncTreeBatch() {
    if (!this._treeBatch) return;
    const m = this._treeMat || (this._treeMat = new THREE.Matrix4());
    let n = 0;
    for (const s of this._treePool) {
      if (!s.active || !s.mesh.visible) continue;
      s.mesh.updateMatrix();
      for (const im of this._treeBatch) im.setMatrixAt(n, m.multiplyMatrices(s.mesh.matrix, im.userData.part));
      n++;
    }
    for (const im of this._treeBatch) { im.count = n; im.instanceMatrix.needsUpdate = true; }
  }

  _updateTreeHeights(anchors) {
    // Update visible tree Y positions using same forward-projection as the
    // ground mesh. With multiple anchors each tree projects against its
    // nearest anchor so heights stay correct around both bikes.
    const L = this.roadPath.loopLength;
    const bases = anchors.map((d) => {
      const pt = this.roadPath.getPointAtDistance(d);
      return { d, pt, fwdX: Math.sin(pt.heading), fwdZ: Math.cos(pt.heading) };
    });

    for (const slot of this._treePool) {
      if (!slot.mesh.visible) continue;
      let base = bases[0];
      if (bases.length > 1) {
        let bestAbs = Infinity;
        for (const b of bases) {
          let rel = slot.roadD - b.d;
          if (rel < -L / 2) rel += L;
          if (rel > L / 2) rel -= L;
          const a = Math.abs(rel);
          if (a < bestAbs) { bestAbs = a; base = b; }
        }
      }
      const dx = slot.mesh.position.x - base.pt.x;
      const dz = slot.mesh.position.z - base.pt.z;
      const estD = base.d + dx * base.fwdX + dz * base.fwdZ;
      const h = this.roadPath.getPointAtDistance(estD).y;
      slot.mesh.position.y = h + TREE_BASE_OFFSET * slot.scale;
    }
  }

  // ── Clouds ──────────────────────────────────────────────────

  _buildClouds() {
    const cloudMat = new THREE.MeshBasicMaterial({
      color: 0xf0f6fc,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      fog: false,
    });

    // Shared sphere geometries for cloud puffs (3 size tiers)
    const puffGeos = [
      new THREE.SphereGeometry(1, 7, 5),
      new THREE.SphereGeometry(1, 7, 5),
      new THREE.SphereGeometry(1, 7, 5),
    ];

    for (let i = 0; i < CLOUD_COUNT; i++) {
      const group = new THREE.Group();
      // Build a cluster of overlapping spheres for big fluffy shapes
      // On mobile, cap at 6 puffs to reduce draw calls (~60% fewer cloud meshes)
      const puffCount = 10 + Math.floor(this._cloudSeededRandom() * 9);
      const maxPuffs = isLowPower ? Math.min(puffCount, 6) : puffCount;
      const cloudWidth = 25 + this._cloudSeededRandom() * 40; // 25-65 units wide
      const cloudHeight = 6 + this._cloudSeededRandom() * 8;  // 6-14 units tall

      for (let p = 0; p < puffCount; p++) {
        const t = puffCount > 1 ? p / (puffCount - 1) : 0.5;
        const sx = 5 + this._cloudSeededRandom() * 10;  // puff X scale
        const sy = 4 + this._cloudSeededRandom() * 6;   // puff Y scale
        const sz = 4.5 + this._cloudSeededRandom() * 7;
        const px = (t - 0.5) * cloudWidth + (this._cloudSeededRandom() - 0.5) * 8;
        const py = (this._cloudSeededRandom() - 0.3) * cloudHeight * 0.5;
        const pz = (this._cloudSeededRandom() - 0.5) * 10;
        // Always consume PRNG values for deterministic sync, but skip meshes on mobile
        if (p < maxPuffs) {
          const geo = puffGeos[p % puffGeos.length];
          const puff = new THREE.Mesh(geo, cloudMat);
          puff.scale.set(sx, sy, sz);
          puff.position.set(px, py, pz);
          group.add(puff);
        }
      }

      this._mergeCloudPuffs(group);
      group.visible = false;
      this.scene.add(group);
      this._cloudPool.push({
        group,
        roadD: -1,
        lateralOffset: 0,
        baseY: 0,
        active: false,
      });
    }

    // Place all clouds for the loop
    this._placeCloudsUpTo(this.roadPath.loopLength);
  }

  _placeCloudsUpTo(maxD) {
    const cap = this.roadPath.loopLength;
    if (maxD > cap) maxD = cap;

    while (this._cloudNextD < maxD) {
      const d = this._cloudNextD;
      this._cloudNextD += this._cloudSpacing + this._cloudSeededRandom() * 40;

      const slot = this._cloudPool.find(c => !c.active);
      if (!slot) break;

      const side = this._cloudSeededRandom() > 0.5 ? 1 : -1;
      const lateralDist = 25 + this._cloudSeededRandom() * 125; // 25-150 units from road
      const lateralOffset = side * lateralDist;

      const pt = this.roadPath.getPointAtDistance(d);
      const fwdX = Math.sin(pt.heading);
      const fwdZ = Math.cos(pt.heading);
      const rightX = fwdZ;
      const rightZ = -fwdX;

      const worldX = pt.x + rightX * lateralOffset;
      const worldZ = pt.z + rightZ * lateralOffset;
      const baseY = CLOUD_MIN_Y + this._cloudSeededRandom() * (CLOUD_MAX_Y - CLOUD_MIN_Y);

      slot.group.position.set(worldX, baseY, worldZ);
      slot.group.visible = false;
      slot.roadD = d;
      slot.lateralOffset = lateralOffset;
      slot.baseY = baseY;
      slot.active = true;
    }
  }

  _updateCloudVisibility(anchors) {
    for (const slot of this._cloudPool) {
      if (!slot.active) continue;
      slot.group.visible = this._nearAnyAnchor(slot.roadD, anchors, CLOUD_BEHIND, CLOUD_AHEAD);
    }
  }

  _driftClouds(dt) {
    const drift = CLOUD_DRIFT * dt;
    for (const slot of this._cloudPool) {
      if (!slot.active || !slot.group.visible) continue;
      slot.group.position.x += drift;
    }
  }

  // ── Hot air balloons ────────────────────────────────────

  setBalloonColor(hexColor) {
    // Remove old balloons
    for (const b of this._balloons) this.scene.remove(b.group);
    this._balloons = [];
    this._balloonRngState = this._balloonSeedBase ?? 53; // reset seed for determinism

    const bikeColor = new THREE.Color(hexColor);
    const white = new THREE.Color(0xffffff);
    const BALLOON_COUNT = 3;
    const stripeCount = 8; // vertical stripe panels

    for (let i = 0; i < BALLOON_COUNT; i++) {
      const group = new THREE.Group();

      // ── Envelope (balloon) via LatheGeometry with striped materials ──
      // Profile curve: teardrop/balloon shape
      const pts = [];
      const segs = 20;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const angle = t * Math.PI;
        // Balloon profile: wider at top, tapering at bottom
        let r = Math.sin(angle);
        // Flatten the top slightly, taper the bottom
        if (t < 0.15) r *= t / 0.15;            // neck opening
        r *= 1.0 - 0.25 * Math.pow(t, 3);       // elongate bottom taper
        const y = (1.0 - t) * 6;                 // 6 units tall
        pts.push(new THREE.Vector2(r * 2.5, y)); // 2.5 radius at widest
      }

      const envelopeGeo = new THREE.LatheGeometry(pts, stripeCount);

      // Assign material groups: alternating stripes
      envelopeGeo.clearGroups();
      const facesPerStripe = (segs) * 2; // triangles per stripe column
      for (let s = 0; s < stripeCount; s++) {
        envelopeGeo.addGroup(s * facesPerStripe * 3, facesPerStripe * 3, s % 2);
      }

      const matColor = new THREE.MeshBasicMaterial({ color: bikeColor, side: THREE.DoubleSide, fog: false });
      const matWhite = new THREE.MeshBasicMaterial({ color: white, side: THREE.DoubleSide, fog: false });
      const envelope = new THREE.Mesh(envelopeGeo, [matColor, matWhite]);
      group.add(envelope);

      // ── Basket ──
      const basketGeo = new THREE.BoxGeometry(1.0, 0.7, 1.0);
      const basketMat = new THREE.MeshBasicMaterial({ color: 0x8B5E3C, fog: false });
      const basket = new THREE.Mesh(basketGeo, basketMat);
      basket.position.y = -1.0;
      group.add(basket);

      // ── Ropes (4 lines from basket corners to envelope base) ──
      const ropeMat = new THREE.LineBasicMaterial({ color: 0x665544 });
      const ropeOffsets = [[0.4, 0.4], [-0.4, 0.4], [0.4, -0.4], [-0.4, -0.4]];
      for (const [rx, rz] of ropeOffsets) {
        const ropeGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(rx, -0.6, rz),
          new THREE.Vector3(rx * 0.3, 0.3, rz * 0.3),
        ]);
        group.add(new THREE.Line(ropeGeo, ropeMat));
      }

      // Place in world — keep closer to road so they sit in front of clouds
      const rng = this._balloonSeededRandom;
      const roadD = 200 + rng() * (this.roadPath.loopLength - 400);
      const side = rng() > 0.5 ? 1 : -1;
      const lateralDist = 20 + rng() * 60; // 20-80: closer than most clouds (15-295)
      const pt = this.roadPath.getPointAtDistance(roadD);
      const rightX = Math.cos(pt.heading);
      const rightZ = -Math.sin(pt.heading);
      const worldX = pt.x + rightX * side * lateralDist;
      const worldZ = pt.z + rightZ * side * lateralDist;
      const baseY = 25 + rng() * 30; // Y 25-55: overlap with cloud range
      const scale = 1.5 + rng() * 1.5; // 1.5-3x

      group.position.set(worldX, baseY, worldZ);
      group.scale.setScalar(scale);
      group.visible = false;
      this.scene.add(group);

      this._balloons.push({
        group,
        roadD,
        baseY,
        bobPhase: rng() * Math.PI * 2,
      });
    }
  }

  _updateBalloons(anchors) {
    if (this._balloons.length === 0) return;
    const t = performance.now() * 0.001;
    for (const b of this._balloons) {
      b.group.visible = this._nearAnyAnchor(b.roadD, anchors, CLOUD_BEHIND, CLOUD_AHEAD);
      if (b.group.visible) {
        // Gentle bob
        b.group.position.y = b.baseY + Math.sin(t * 0.4 + b.bobPhase) * 2;
      }
    }
  }

  // ── Ground deformation ────────────────────────────────────

  _deformGround(bikePos, bikeD, floor = this.floor, cacheKey = 'A') {
    // Floor is rotated -PI/2 on X, so geometry X = world X, geometry Y = world -Z
    // relative to the mesh's snap position
    const snapSize = this.tileSize;
    const snapX = Math.round(bikePos.x / snapSize) * snapSize;
    const snapZ = Math.round(bikePos.z / snapSize) * snapSize;

    // Skip recomputation when snap position hasn't changed (~4-8ms saved per
    // frame). Each floor (A = primary, B = versus second bike) keeps its own
    // snap cache.
    if (cacheKey === 'B') {
      if (snapX === this._lastSnapXB && snapZ === this._lastSnapZB) return;
      this._lastSnapXB = snapX;
      this._lastSnapZB = snapZ;
    } else {
      if (snapX === this._lastSnapX && snapZ === this._lastSnapZ) return;
      this._lastSnapX = snapX;
      this._lastSnapZ = snapZ;
    }

    const posAttr = floor.geometry.attributes.position;
    const count = posAttr.count;

    // Pre-sample the road corridor — position, forward vector and height — so
    // each ground vertex can be projected onto the ROAD rather than onto one
    // straight line drawn through the bike.
    //
    // The old version took a single dot product against the bike's own forward
    // vector. On a straight road that is exact; on a curving one the chord
    // falls ever further behind the arc, so a vertex 50 m up the road was
    // given the height of the road 4-6 m short of it. Where the road climbs or
    // drops 3 m in 40 m — which this one does, repeatedly — that put the grass
    // up to 1.8 m ABOVE the road surface and painted it over the road ahead.
    // Two Newton steps against the local tangent fix it for the cost of two
    // array lookups per vertex.
    const profileHalf = 270;
    const profileStep = 2;
    const profileStartD = bikeD - profileHalf;
    const profileEndD = bikeD + profileHalf;
    const profileCount = Math.ceil((profileEndD - profileStartD) / profileStep) + 1;

    // Reuse typed arrays across frames
    if (!this._heightProfile || this._heightProfile.length < profileCount) {
      this._heightProfile = new Float32Array(profileCount);
      this._profileX = new Float32Array(profileCount);
      this._profileZ = new Float32Array(profileCount);
      this._profileFX = new Float32Array(profileCount);
      this._profileFZ = new Float32Array(profileCount);
    }
    const hp = this._heightProfile;
    const px = this._profileX, pz = this._profileZ;
    const pfx = this._profileFX, pfz = this._profileFZ;
    for (let i = 0; i < profileCount; i++) {
      const pt = this.roadPath.getPointAtDistance(profileStartD + i * profileStep);
      hp[i] = pt.y;
      px[i] = pt.x;
      pz[i] = pt.z;
      pfx[i] = Math.sin(pt.heading);
      pfz[i] = Math.cos(pt.heading);
    }

    const lastIdx = profileCount - 2;
    const bikePt = this.roadPath.getPointAtDistance(bikeD);
    const fwdX = Math.sin(bikePt.heading);
    const fwdZ = Math.cos(bikePt.heading);

    for (let i = 0; i < count; i++) {
      const gx = posAttr.getX(i);
      const gy = posAttr.getY(i);

      const worldX = snapX + gx;
      const worldZ = snapZ - gy;

      // First guess: project onto the bike's forward direction.
      const dx = worldX - bikePt.x;
      const dz = worldZ - bikePt.z;
      let estD = bikeD + dx * fwdX + dz * fwdZ;

      // Two Newton steps: slide along the road's OWN tangent at the current
      // guess until the offset to the vertex is purely lateral.
      let idx0 = 0, frac = 0;
      for (let step = 0; step < 3; step++) {
        const fIdx = (estD - profileStartD) / profileStep;
        idx0 = fIdx < 0 ? 0 : (fIdx > lastIdx ? lastIdx : Math.floor(fIdx));
        frac = fIdx - idx0;
        frac = frac < 0 ? 0 : (frac > 1 ? 1 : frac);
        if (step === 2) break;   // last pass only resolves the index
        const rx = px[idx0] + (px[idx0 + 1] - px[idx0]) * frac;
        const rz = pz[idx0] + (pz[idx0 + 1] - pz[idx0]) * frac;
        const tx = pfx[idx0] + (pfx[idx0 + 1] - pfx[idx0]) * frac;
        const tz = pfz[idx0] + (pfz[idx0 + 1] - pfz[idx0]) * frac;
        const inv = 1 / Math.max(0.001, Math.sqrt(tx * tx + tz * tz));
        estD += ((worldX - rx) * tx + (worldZ - rz) * tz) * inv;
      }

      const h = hp[idx0] + (hp[idx0 + 1] - hp[idx0]) * frac;

      // Sink the ground under and beside the road. The road mesh is 9 m wide
      // and hides the first few metres of this, so the dip is invisible; what
      // it buys is that no residual error in the grid — which is 4 m coarse
      // against a road sampled every metre — can lift a grass seam through the
      // surface at a grazing angle, which is the whole of what an uphill view
      // is made of.
      const rx = px[idx0] + (px[idx0 + 1] - px[idx0]) * frac;
      const rz = pz[idx0] + (pz[idx0 + 1] - pz[idx0]) * frac;
      const ldx = worldX - rx, ldz = worldZ - rz;
      const lat = Math.sqrt(ldx * ldx + ldz * ldz);
      const t = lat <= ROAD_CLEARANCE_INNER ? 1
              : lat >= ROAD_CLEARANCE_OUTER ? 0
              : 1 - (lat - ROAD_CLEARANCE_INNER) / (ROAD_CLEARANCE_OUTER - ROAD_CLEARANCE_INNER);
      posAttr.setZ(i, h - 0.02 - ROAD_CLEARANCE_DROP * t * t * (3 - 2 * t));
    }

    posAttr.needsUpdate = true;
    // Normals pre-set to (0,0,1) at construction — ground is nearly flat
    // frustumCulled disabled at construction — no bounding sphere needed
  }

  _buildLighting() {
    const riders = this._showRiders;
    this._ambient = new THREE.AmbientLight(0x5566aa, riders ? 0.8 : 0.5);
    this.scene.add(this._ambient);

    this.sun = new THREE.DirectionalLight(0xffffdd, riders ? 1.7 : 1.1);
    this.sun.position.set(30, 40, 20);
    // Off when the world starts without shadows (Medium/Low), so a live switch
    // to High flips it and every lit material recompiles with shadows.
    this.sun.castShadow = !this._lowEnd;
    this.sun.shadow.mapSize.width = 1024;
    this.sun.shadow.mapSize.height = 1024;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 120;
    this.sun.shadow.camera.left = -35;
    this.sun.shadow.camera.right = 35;
    this.sun.shadow.camera.top = 35;
    this.sun.shadow.camera.bottom = -35;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this._hemi = new THREE.HemisphereLight(0x99bbff, 0x44aa44, 0.35);
    this.scene.add(this._hemi);
    this._fill = null;
    this._applyRidersLight();
  }

  /** Light levels for Show Riders on/off, and the fill light (#456: or not, when lean). */
  _applyRidersLight() {
    const on = this._showRiders;
    this._ambient.intensity = on ? 0.8 : 0.5;
    this.sun.intensity = on ? 1.7 : 1.1;
    this._hemi.intensity = on ? 0.6 : 0.35;
    this._hemi.color.set(0x99bbff);
    this._hemi.groundColor.set(0x44aa44);
    if (on && this._leanRidersLight) {
      // Fold the fill into the hemisphere: a second hemisphere light in the
      // fill's colour, lit from above only, adds the same light to the ground
      // as the fill did (its 35° elevation gives 0.6 x 0.58 = 0.35). One
      // hemisphere can carry both: sky = the two skies summed, ground = ours.
      const fill = new THREE.Color(0xfff2e0).multiplyScalar(World.LEAN_FILL);
      const sum = 0.6 + World.LEAN_FILL;
      this._hemi.color.multiplyScalar(0.6).add(fill).multiplyScalar(1 / sum);
      this._hemi.groundColor.multiplyScalar(0.6 / sum);
      this._hemi.intensity = sum;
    }
    const wantFill = on && !this._leanRidersLight;
    if (wantFill && !this._fill) {
      // Warm fill opposite the sun so the riders' shadowed front (facing the
      // chase camera) still reads its Victorian colors instead of going murky.
      this._fill = new THREE.DirectionalLight(0xfff2e0, 0.6);
      this._fill.position.set(-25, 25, -25);
      // a parked world gets it back with everything else in unpark()
      if (this._parkedObjects) this._parkedObjects.push(this._fill);
      else this.scene.add(this._fill);
    } else if (!wantFill && this._fill) {
      this.scene.remove(this._fill);
      if (this._parkedObjects) this._parkedObjects = this._parkedObjects.filter((o) => o !== this._fill);
      this._fill = null;
    }
  }

  /** #456 · 'full' or 'lean' riders lighting (see getRidersLight). */
  setRidersLight(mode) {
    const lean = mode === 'lean';
    if (lean === this._leanRidersLight) return;
    this._leanRidersLight = lean;
    this._applyRidersLight();
  }

  /** Re-tune the lighting rig for Show Riders toggled at runtime. */
  setShowRiders(on) {
    on = !!on;
    if (on === this._showRiders) return;
    this._showRiders = on;
    this._applyRidersLight();
  }

  checkTreeCollision(bikePos, bikeD, bikeHeading) {
    if (!this._treePool || this._treePool.length === 0) return { hit: false };
    const L = this.roadPath.loopLength;
    const headX = bikePos.x + Math.sin(bikeHeading) * 2;
    const headZ = bikePos.z + Math.cos(bikeHeading) * 2;

    for (const slot of this._treePool) {
      if (!slot.active || !slot.mesh.visible) continue;

      // Quick road-distance filter (wrap-aware)
      let dd = slot.roadD - bikeD;
      if (dd < -L / 2) dd += L;
      if (dd > L / 2) dd -= L;
      if (Math.abs(dd) > 20) continue;

      const tx = slot.mesh.position.x;
      const tz = slot.mesh.position.z;
      const r = 0.6 * slot.scale;

      // Check bike center
      const dx1 = bikePos.x - tx;
      const dz1 = bikePos.z - tz;
      if (dx1 * dx1 + dz1 * dz1 < r * r) return { hit: true, tree: slot };

      // Check front of bike (2m ahead)
      const dx2 = headX - tx;
      const dz2 = headZ - tz;
      if (dx2 * dx2 + dz2 * dz2 < r * r) return { hit: true, tree: slot };
    }
    return { hit: false, tree: null };
  }

  setRaceMarkers(level, camera) {
    // Remove old markers + clean up video if any
    this._cleanupDestVideo();
    this._disposeGrandmaFinish();
    this._raceMarkers.forEach(m => {
      this.scene.remove(m.mesh);
      // Dispose materials and textures to prevent GPU memory leaks
      if (m.mesh.traverse) {
        m.mesh.traverse(child => {
          if (child.material) {
            if (child.material.map) child.material.map.dispose();
            child.material.dispose();
          }
          if (child.geometry) child.geometry.dispose();
        });
      } else {
        if (m.mesh.material) {
          if (m.mesh.material.map) m.mesh.material.map.dispose();
          m.mesh.material.dispose();
        }
        if (m.mesh.geometry) m.mesh.geometry.dispose();
      }
    });
    this._raceMarkers = [];
    this._camera = camera || null;

    const L = this.roadPath.loopLength;

    // Checkpoint gold cloud arches
    const cloudTexture = this._makeCloudSprite();
    const archMat = new THREE.SpriteMaterial({
      map: cloudTexture, color: 0xffd700,
      transparent: true, opacity: 0.6, depthWrite: false
    });
    const minFinishGap = level.checkpointInterval * 0.5;
    for (let d = level.checkpointInterval; d < level.distance - minFinishGap; d += level.checkpointInterval) {
      const roadD = d % L;
      const pt = this.roadPath.getPointAtDistance(roadD);

      const group = new THREE.Group();
      this._addArchPuffs(group, archMat);

      group.position.set(pt.x, pt.y, pt.z);
      group.rotation.y = pt.heading;
      group.visible = false;
      this.scene.add(group);

      this._raceMarkers.push({ mesh: group, roadD, type: 'checkpoint' });
    }

    // #503 · the tutorial starts at a 3D "TUTORIAL START" board (end-card style)
    if (level.isTutorial) {
      this._addTutorialBoard('start', BOARD_PLACES.start.d, BOARD_PLACES.start.d);
    } else {
      // Your Home: chromakey video billboard just ahead of start line, left side
      const homeD = 15;
      const homePt = this.roadPath.getPointAtDistance(homeD);
      const marker = this._createVideoBillboard({
        videoSrc: 'assets/your_house_chromakey.mp4',
        trimStart: 0.00, trimEnd: 6.04,
        threshold: 0.070, smoothness: 0.085,
        maskSrc: null,
        roadPt: homePt, roadD: homeD, lateralOffset: -4,
        type: 'start'
      });
      this._raceMarkers.push(marker);

      // Clear trees near the billboard so they don't overlap
      this._clearTreesAround(marker.mesh.position.x, marker.mesh.position.z, 5);
    }

    // Destination marker
    const destD = level.distance % L;
    const destPt = this.roadPath.getPointAtDistance(destD);

    if (level.id === 'grandma' || level.isDaily) {
      // Grandma's House (and Today's Road, which also rides to Grandma's).
      // #478 · a 3D timber cabin, door turned towards the oncoming riders.
      const marker = this._buildGrandmaHouse(destPt, destD);
      this._raceMarkers.push(marker);
      this._addGrandmaFinish(destD);
    } else if (level.isTutorial) {
      // #503 · a 3D "TUTORIAL END" board just past the finish line
      this._addTutorialBoard('end', destD + BOARD_PLACES.end.dAfter, destD);
    } else {
      // Other levels: simple house shape (box + pyramid roof)
      const destGroup = new THREE.Group();
      const wallGeo = new THREE.BoxGeometry(3, 2.5, 3);
      const wallMat = new THREE.MeshPhongMaterial({ color: 0x8888cc, emissive: 0x111111 });
      const walls = new THREE.Mesh(wallGeo, wallMat);
      walls.position.y = 1.25;
      destGroup.add(walls);

      const roofGeo = new THREE.ConeGeometry(2.5, 1.5, 4);
      const roofMat = new THREE.MeshPhongMaterial({ color: 0xddaa22, emissive: 0x111100 });
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.y = 3.25;
      roof.rotation.y = Math.PI / 4;
      destGroup.add(roof);

      const fwdX = Math.sin(destPt.heading);
      const fwdZ = Math.cos(destPt.heading);
      const rightX = fwdZ;
      const rightZ = -fwdX;
      destGroup.position.set(
        destPt.x + rightX * 6,
        destPt.y,
        destPt.z + rightZ * 6
      );
      destGroup.rotation.y = destPt.heading;
      destGroup.visible = false;
      this.scene.add(destGroup);

      this._raceMarkers.push({ mesh: destGroup, roadD: destD, type: 'destination' });
    }

    // Finish line stripe at the end of every level
    this._createFinishStripe(level.distance);

    // Tutorial: start line + phase boundary arches (only before the finish, #543)
    if (level.isTutorial) {
      this._createFinishStripe(0, 0x44ff66, 0x115511);   // Start line (green)
      for (const d of tutorialPhaseGates(level.distance)) {
        this._createFinishStripe(d, 0xffd700, 0x444400);
        this._createCloudArch(d, archMat, L);
      }
    }
  }

  /**
   * #475 · Grandma waving at the roadside, plus her outhouse, woodpile and a
   * Timber Tandem pine near the house. Her model loads in the background;
   * until it's in, her marker is an empty group.
   */
  _addGrandmaFinish(destD) {
    const set = buildGrandmaFinish(this.roadPath, destD);
    for (const m of set.markers) {
      this.scene.add(m.mesh);
      this._raceMarkers.push(m);
      // Clear roadside pines that would stand inside a piece.
      const px = m.mesh.position.x, pz = m.mesh.position.z;
      for (const slot of this._treePool) {
        if (!slot.active) continue;
        const dx = slot.mesh.position.x - px, dz = slot.mesh.position.z - pz;
        if (dx * dx + dz * dz < 16) { slot.mesh.visible = false; slot.active = false; }
      }
    }
    // #481 · the finish swing passes the far side of the road: keep it clear of
    // pines too, so the camera never flies through one.
    const L = this.roadPath.loopLength;
    for (const slot of this._treePool) {
      if (!slot.active || slot.lateralOffset == null) continue;
      let dd = Math.abs(slot.roadD - destD); if (dd > L / 2) dd = L - dd;
      if (dd < 9 && slot.lateralOffset < 0 && slot.lateralOffset > -12) { slot.mesh.visible = false; slot.active = false; }
    }
    this._grandmaFinish = set;
    // warm: the game's hook that readies a late model for its first frame (set by the game; none in tests)
    set.grandma.load(undefined, this.warm || null).catch((e) => console.warn('[grandma] model did not load:', e && e.message));
  }

  _disposeGrandmaFinish() {
    if (this._grandmaFinish) {
      this._grandmaFinish.grandma.dispose();
      if (this._grandmaFinish.stack) this._grandmaFinish.stack.dispose();
    }
    this._grandmaFinish = null;
  }

  /**
   * #478 · Grandma's house as a 3D timber cabin (props-3d.js), standing where
   * the video billboard stood: 6 units off the road on the house's side, set
   * back so its front sits that far out, door angled towards the riders.
   */
  /**
   * #503 · a tutorial board beside the road at roadD; its glint fires when the
   * lead bike passes glintD. Clears the trees around it like the start sign did.
   */
  _addTutorialBoard(kind, roadD, glintD) {
    const L = this.roadPath.loopLength || Infinity;
    const d = Number.isFinite(L) ? ((roadD % L) + L) % L : roadD;
    const pt = this.roadPath.getPointAtDistance(d);
    const place = BOARD_PLACES[kind];
    const pose = boardPose(pt, place.lateral, place.turn);
    const board = buildTutorialBoard(kind);
    board.position.set(pose.x, pt.y, pose.z);
    board.rotation.y = pose.rotY;
    board.visible = false;
    this.scene.add(board);
    this._raceMarkers.push({ mesh: board, roadD: d, type: kind === 'end' ? 'destination' : 'start', board: true, glintD });
    this._clearTreesAround(pose.x, pose.z, 5.5);
  }

  /** Hide pooled trees within r metres of (x, z) so nothing grows through a sign. */
  _clearTreesAround(x, z, r) {
    for (const slot of this._treePool) {
      if (!slot.active) continue;
      const dx = slot.mesh.position.x - x, dz = slot.mesh.position.z - z;
      if (dx * dx + dz * dz < r * r) { slot.mesh.visible = false; slot.active = false; }
    }
  }

  _buildGrandmaHouse(destPt, destD) {
    if (!this._houseTime) this._houseTime = { value: 0 };
    const house = buildGrandmaHouse(this._houseTime);
    const fwdX = Math.sin(destPt.heading), fwdZ = Math.cos(destPt.heading);
    const rightX = fwdZ, rightZ = -fwdX;
    const lateral = World.HOUSE_LATERAL + HOUSE.D / 2;
    house.position.set(destPt.x + rightX * lateral, destPt.y, destPt.z + rightZ * lateral);
    // door (+z) faces the road (-right), turned World.HOUSE_TURN towards the riders
    house.rotation.y = destPt.heading - Math.PI / 2 - World.HOUSE_TURN;
    house.visible = false;
    this.scene.add(house);
    return { mesh: house, roadD: destD, type: 'destination', house: true };
  }

  /**
   * #907 · how far to move this bike so it isn't inside Grandma's house, or null (no house on this road, or clear of it).
   * @param {{position: {x: number, z: number}, heading: number, contactLength?: number}} bike
   * @returns {{x: number, z: number}|null}
   */
  housePush(bike) {
    const m = this._raceMarkers.find((k) => k.house);
    if (!m) return null;
    const pt = this.roadPath.getPointAtDistance(m.roadD);
    const dx = bike.position.x - pt.x, dz = bike.position.z - pt.z;
    if (dx * dx + dz * dz > 225) return null;
    const fx = Math.sin(pt.heading), fz = Math.cos(pt.heading);   // along the road; "right" (the house's side) is (fz, -fx)
    const s = bikeSegment(bike);
    const points = [0, 0.25, 0.5, 0.75, 1].map((k) => {
      const x = s.ax + (s.bx - s.ax) * k - pt.x, z = s.az + (s.bz - s.az) * k - pt.z;
      return { along: x * fx + z * fz, lateral: x * fz - z * fx };
    });
    const p = housePushOut(points, BIKE_CONTACT_RADIUS);
    return p ? { x: p.along * fx + p.lateral * fz, z: p.along * fz - p.lateral * fx } : null;
  }

  /**
   * #478 · the ride's presents fly into the pile at Grandma's. Call at the
   * finish with how many were collected and where they fly from (the bike).
   * @returns {boolean} false when this level has no pile (not Grandma's)
   */
  startPresentStack(count, fromWorld) {
    const st = this._grandmaFinish && this._grandmaFinish.stack;
    if (!st || !(count > 0)) return false;
    st.start(count, fromWorld);
    return true;
  }

  /** Real-time finish effects (the pile), outside the slow-mo world update. */
  updateFinishFx(dt) {
    const st = this._grandmaFinish && this._grandmaFinish.stack;
    if (st) st.update(dt);
  }

  /** Create a gold cloud arch at the given distance (same as checkpoint arches). */
  _createCloudArch(distance, archMat, loopLen) {
    const roadD = distance % loopLen;
    const pt = this.roadPath.getPointAtDistance(roadD);
    const group = new THREE.Group();
    this._addArchPuffs(group, archMat);
    group.position.set(pt.x, pt.y, pt.z);
    group.rotation.y = pt.heading;
    group.visible = false;
    this.scene.add(group);
    this._raceMarkers.push({ mesh: group, roadD, type: 'checkpoint' });
  }

  /**
   * The gold cloud puffs along a semicircular arch over the road (half the
   * road wide, base just above the ground). #456 · one merged mesh (one draw,
   * see arch-puffs.js); World.SPRITE_ARCH_PUFFS = true builds the old 16
   * sprites instead, for comparing the two.
   */
  _addArchPuffs(group, archMat) {
    if (!World.SPRITE_ARCH_PUFFS) {
      group.add(buildArchPuffs(archMat.map, { color: archMat.color.getHex(), opacity: archMat.opacity }));
      return;
    }
    const archRadius = 2.8;
    const archCenterY = 0.2;
    const puffCount = 16;
    for (let i = 0; i < puffCount; i++) {
      const angle = (i / (puffCount - 1)) * Math.PI; // 0 (right) to PI (left)
      const x = Math.cos(angle) * archRadius;
      const y = archCenterY + Math.sin(angle) * archRadius;
      const puff = new THREE.Sprite(archMat.clone());
      const s = 1.6 + Math.random() * 0.8;
      puff.scale.set(s, s, 1);
      puff.position.set(x, y, (Math.random() - 0.5) * 0.6);
      puff.userData.baseY = y;
      puff.userData.phase = Math.random() * Math.PI * 2;
      group.add(puff);
    }
  }

  /** Create a checkered finish-line stripe on the road at the given distance. */
  _createFinishStripe(distance, color1 = 0xffffff, color2 = 0x222222) {
    const L = this.roadPath.loopLength;
    const roadD = distance % L;
    const pt = this.roadPath.getPointAtDistance(roadD);

    // Build checkered texture
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 16;
    const ctx = canvas.getContext('2d');
    const squareW = 8;
    for (let x = 0; x < 64; x += squareW) {
      for (let y = 0; y < 16; y += squareW) {
        const isWhite = ((x / squareW) + (y / squareW)) % 2 === 0;
        ctx.fillStyle = isWhite ? '#' + color1.toString(16).padStart(6, '0')
                                 : '#' + color2.toString(16).padStart(6, '0');
        ctx.fillRect(x, y, squareW, squareW);
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;

    // Stripe is 6m wide (road width) × 0.8m deep
    const geo = new THREE.PlaneGeometry(6, 0.8);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const stripe = new THREE.Mesh(geo, mat);
    stripe.rotation.x = -Math.PI / 2; // lay flat

    // Use a group to handle road heading rotation independently
    const group = new THREE.Group();
    group.add(stripe);
    group.position.set(pt.x, pt.y + 0.05, pt.z);
    group.rotation.y = pt.heading; // align perpendicular to road direction
    group.visible = false;
    this.scene.add(group);

    const mesh = group;

    this._raceMarkers.push({ mesh, roadD, type: 'stripe' });
    return mesh;
  }

  _createVideoBillboard({ videoSrc, trimStart, trimEnd, threshold, smoothness, maskSrc, roadPt, roadD, lateralOffset, type }) {
    const video = document.createElement('video');
    video.src = videoSrc;
    video.loop = false;
    video.muted = true;
    video.playsInline = true;
    video.play().catch(() => {});
    video.addEventListener('timeupdate', () => {
      if (video.currentTime > trimEnd) {
        video.currentTime = trimStart;
        video.play().catch(() => {});
      }
    });

    const videoTexture = new THREE.VideoTexture(video);
    videoTexture.minFilter = THREE.LinearFilter;
    videoTexture.magFilter = THREE.LinearFilter;

    // Track for cleanup
    if (!this._billboardVideos) this._billboardVideos = [];
    this._billboardVideos.push({ video, texture: videoTexture });

    // Mask texture — fallback to 1x1 empty (no mask)
    const fallbackMask = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
    fallbackMask.needsUpdate = true;
    const maskUniform = { value: fallbackMask };
    if (maskSrc) {
      new THREE.TextureLoader().load(
        maskSrc,
        (tex) => { maskUniform.value = tex; },
        undefined,
        () => { /* mask not found — fallback already set */ }
      );
    }

    const size = 6;
    const geo = new THREE.PlaneGeometry(size, size);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: videoTexture },
        maskTex: maskUniform,
        threshold: { value: threshold },
        smoothness: { value: smoothness }
      },
      vertexShader: chromakeyVertex,
      fragmentShader: chromakeyFragment,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false
    });

    const mesh = new THREE.Mesh(geo, mat);
    const fwdX = Math.sin(roadPt.heading);
    const fwdZ = Math.cos(roadPt.heading);
    const rightX = fwdZ;
    const rightZ = -fwdX;
    mesh.position.set(
      roadPt.x + rightX * lateralOffset,
      roadPt.y + size * 0.5,
      roadPt.z + rightZ * lateralOffset
    );
    mesh.visible = false;
    const marker = { mesh, roadD, type, billboard: true, videoReady: false };
    video.addEventListener('playing', () => { marker.videoReady = true; });
    this.scene.add(mesh);
    return marker;
  }

  _makeCloudSprite() {
    // Cache the cloud sprite texture — reuse across races instead of creating new canvases
    if (this._cachedCloudSpriteTex) return this._cachedCloudSpriteTex;
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.6)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    this._cachedCloudSpriteTex = tex;
    return tex;
  }

  /**
   * B-4 · rebuild the world from a different seed.
   *
   * A no-op when the seed is unchanged, which is the common case: a restart or
   * a checkpoint rewind must NOT rebuild the road (it would hitch a frame and
   * throw away the chunk cache for nothing).
   *
   * The ground bump field is deliberately left alone: it is cosmetic, it is the
   * expensive half of a rebuild, and nobody can tell one bump field from
   * another. Everything the player can navigate by — road, trees, clouds,
   * balloons — is rebuilt.
   */
  reseed(seed) {
    const next = seed ?? World.DEFAULT_ROAD_SEED;
    if (next === this.roadSeed) return false;

    const seeds = World.seedsFor(next);
    this.roadSeed = next;

    // Road: dispose the chunk meshes before dropping the path they were built
    // against, or the geometries leak (this runs on iOS, where that matters).
    this.roadChunks.dispose();
    this.roadPath = new RoadPath(seeds.road);
    this.roadChunks = new RoadChunkManager(this.scene, this.roadPath);

    // Trees: return every slot to the pool and start placing again from 0.
    for (const slot of this._treePool) {
      slot.active = false;
      if (slot.mesh) slot.mesh.visible = false;
    }
    this._treeNextD = 0;
    this._treeRngState = seeds.trees;
    this._treeSeedBase = seeds.trees;
    // ...and place them along the new road. The load callback only ever placed them for the road that
    // was current when the pine model arrived: every road chosen after that was bare (#506 review).
    if (this._treeModelReady) this._placeTreesUpTo(this.roadPath.loopLength);

    // Clouds: same.
    for (const slot of this._cloudPool || []) {
      slot.active = false;
      if (slot.mesh) slot.mesh.visible = false;
    }
    this._cloudNextD = 0;
    if (this._cloudPool) this._placeCloudsUpTo(this.roadPath.loopLength);
    this._cloudRngState = seeds.clouds;
    this._cloudSeedBase = seeds.clouds;

    // Balloons are rebuilt by setBalloonColor(), which re-seeds from the base.
    this._balloonRngState = seeds.balloons;
    this._balloonSeedBase = seeds.balloons;

    // Ground deformation cache is keyed on position; force a recompute.
    this._lastSnapX = NaN;
    this._lastSnapZ = NaN;

    this.clearRaceMarkers();
    return true;
  }

  /**
   * #400 · Tourist Mode swaps a tiles world in for a ride. This world is not
   * disposed for it (it has no dispose, and its road chunks can't be rebuilt in
   * place): everything it put in the scene is taken out, and put back by
   * unpark() — the same road, chunks, trees, clouds and lights, untouched.
   */
  park() {
    if (this._parkedObjects) return;
    this.clearRaceMarkers();
    const owned = [
      this.floor, this.floorB, this._ambient, this.sun, this.sun && this.sun.target, this._hemi, this._fill,
      ...this._treePool.map(t => t.mesh),
      ...(this._treeBatch || []),
      ...this._cloudPool.map(c => c.group),
      ...this._balloons.map(b => b.group),
      ...(this.roadChunks ? this.roadChunks._chunks.map(c => c.group) : [])
    ];
    this._parkedObjects = owned.filter(o => o && o.parent === this.scene);
    for (const o of this._parkedObjects) this.scene.remove(o);
  }

  unpark() {
    if (!this._parkedObjects) return;
    for (const o of this._parkedObjects) this.scene.add(o);
    this._parkedObjects = null;
  }

  get parked() { return !!this._parkedObjects; }

  clearRaceMarkers() {
    this._cleanupDestVideo();
    this._disposeGrandmaFinish();
    this._raceMarkers.forEach(m => {
      this.scene.remove(m.mesh);
      // Dispose materials/textures/geometries on the way out. Without
      // this, every return-to-room/lobby leaks the per-race arch puffs,
      // checkpoint/finish markers, and any cloned sprite materials they
      // own — accumulates as GPU memory on iOS Chrome and contributes
      // to the renderer-OOM freeze (audio keeps playing, UI locks).
      if (m.mesh.traverse) {
        m.mesh.traverse(child => {
          if (child.material) {
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            for (const mat of mats) {
              if (mat.map) mat.map.dispose();
              mat.dispose();
            }
          }
          if (child.geometry) child.geometry.dispose();
        });
      } else {
        if (m.mesh.material) {
          if (m.mesh.material.map) m.mesh.material.map.dispose();
          m.mesh.material.dispose();
        }
        if (m.mesh.geometry) m.mesh.geometry.dispose();
      }
    });
    this._raceMarkers = [];
  }

  /** Hide race markers (arches/stripes) near a specific road distance. */
  hideMarkersNear(distance, tolerance = 2) {
    const L = this.roadPath.loopLength;
    const targetD = distance % L;
    for (const marker of this._raceMarkers) {
      let diff = Math.abs(marker.roadD - targetD);
      if (diff > L / 2) diff = L - diff;
      if (diff < tolerance) {
        marker.mesh.visible = false;
        marker._permanentlyHidden = true;
      }
    }
  }

  _cleanupDestVideo() {
    if (this._billboardVideos) {
      for (const bv of this._billboardVideos) {
        bv.video.pause();
        bv.video.src = '';
        bv.texture.dispose();
      }
    }
    this._billboardVideos = [];
  }

  _updateRaceMarkerVisibility(anchors) {
    for (const marker of this._raceMarkers) {
      const inRange = this._nearAnyAnchor(marker.roadD, anchors, TREE_BEHIND, TREE_AHEAD);
      if (marker._permanentlyHidden) { marker.mesh.visible = false; continue; }
      // Gate billboard video on readiness to prevent black frame flash
      marker.mesh.visible = marker.billboard ? (inRange && marker.videoReady) : inRange;
    }
  }

  _updateRaceMarkerHeights(bikeD) {
    const t = performance.now() * 0.001;
    archTime.value = t;
    for (const marker of this._raceMarkers) {
      if (!marker.mesh.visible) continue;
      const pt = this.roadPath.getPointAtDistance(marker.roadD);

      // #478 · the house's sparkle runs on its own clock
      if (marker.house && this._houseTime) this._houseTime.value = t;
      // #503 · the tutorial boards' bunting + glint
      if (marker.board) marker.mesh.userData.board.update(t, bikeD, marker.glintD);

      // Billboard destination video: offset Y so bottom sits on ground, face camera
      if (marker.billboard) {
        marker.mesh.position.y = pt.y + 3; // half of 6-unit billboard
        if (this._camera) {
          marker.mesh.quaternion.copy(this._camera.quaternion);
        }
      } else if (marker.type === 'stripe') {
        marker.mesh.position.y = pt.y + 0.05; // just above road surface
      } else {
        marker.mesh.position.y = pt.y;
      }

      // Animate checkpoint cloud puffs: gentle bob from stored base position
      // (the merged arches bob in their shader, on archTime)
      if (marker.type === 'checkpoint') {
        for (const child of marker.mesh.children) {
          if (child.userData.baseY === undefined) continue;
          child.position.y = child.userData.baseY + Math.sin(t * 1.2 + child.userData.phase) * 0.08;
        }
      }
    }
  }

  /**
   * @param {THREE.Vector3} bikePos primary bike world position
   * @param {number} bikeD primary bike road distance
   * @param {number} dt
   * @param {{pos: THREE.Vector3, d: number}|null} [anchorB] second bike
   *   (versus mode) — streams road/trees/clouds around it and maintains a
   *   second deformable floor so both viewports look right when the bikes
   *   separate. Sun positioning stays on the primary here; versus
   *   repositions the sun per render pass in game.js.
   * @param {number} [actorDt] clock for characters that shouldn't slow down
   *   with the finish cinematic's slow motion (Grandma, #475). Defaults to dt.
   */
  update(bikePos, bikeD, dt, anchorB = null, actorDt = dt) {
    // Default bikeD from position if not provided (backward compat)
    if (bikeD === undefined) {
      bikeD = Math.max(0, bikePos.z);
    }
    const anchors = anchorB ? [bikeD, anchorB.d] : [bikeD];

    // Sun follows bike
    this.sun.position.set(bikePos.x + 30, bikePos.y + 40, bikePos.z + 20);
    this.sun.target.position.copy(bikePos);
    this.sun.target.updateMatrixWorld();

    // Road chunks
    this.roadChunks.update(anchorB ? anchors : bikeD);

    // Trees
    if (!this._noTrees) {
      this._updateTreeVisibility(anchors);
      this._updateTreeHeights(anchors);
      this._syncTreeBatch();
    }

    // Clouds & balloons
    if (!this._noTrees) {
      this._updateCloudVisibility(anchors);
      if (dt) this._driftClouds(dt);
      this._updateBalloons(anchors);
    }

    // Race markers
    if (this._raceMarkers.length > 0) {
      this._updateRaceMarkerVisibility(anchors);
      this._updateRaceMarkerHeights(bikeD);
    }

    // #475 · Grandma waves the riders in on the final approach, then walks to
    // the finish line. She runs on actorDt (real time during the finish cinematic).
    const gf = this._grandmaFinish;
    if (gf && gf.grandma.group.visible && actorDt) {
      const L = this.roadPath.loopLength;
      gf.update(((bikeD % L) + L) % L, actorDt, bikePos);
    }

    // Floor snap-follow + deform (snap at tileSize to reduce visual pop)
    this._updateFloor(this.floor, bikePos, bikeD, 'A');

    // Versus: second floor follows bike B. Created lazily on first use,
    // hidden again when versus ends (anchorB back to null).
    //
    // The two floors are deformed against DIFFERENT anchors, so where they
    // overlap each is only accurate near its own bike — rendering both in
    // one view z-fights badly (grass seams poking through the road). Split
    // them by render layer instead: layer 1 = floor A (team A's camera),
    // layer 2 = floor B (team B's camera). Each viewport then sees exactly
    // one floor, deformed for the bike it follows — same quality as solo.
    if (anchorB) {
      if (!this.floorB) this._createFloorB();
      if (!this._floorLayersSplit) {
        this._floorLayersSplit = true;
        this.floor.layers.set(1);
        this.floorB.layers.set(2);
      }
      this.floorB.visible = true;
      this._updateFloor(this.floorB, anchorB.pos, anchorB.d, 'B');
    } else {
      if (this._floorLayersSplit) {
        this._floorLayersSplit = false;
        this.floor.layers.set(0); // default layer — visible to solo camera again
      }
      if (this.floorB && this.floorB.visible) this.floorB.visible = false;
    }
  }

  /** Snap-follow + texture offset + deform for one floor mesh. */
  _updateFloor(floor, bikePos, bikeD, cacheKey) {
    const snapSize = this.tileSize;
    const snapX = Math.round(bikePos.x / snapSize) * snapSize;
    const snapZ = Math.round(bikePos.z / snapSize) * snapSize;
    floor.position.x = snapX;
    floor.position.z = snapZ;

    // Offset texture to keep grass stable in world space
    const tex = floor.material.map;
    tex.offset.x = snapX / GROUND_SIZE;
    tex.offset.y = -snapZ / GROUND_SIZE;

    this._deformGround(bikePos, bikeD, floor, cacheKey);
  }

  /**
   * Second deformable floor for versus mode: same geometry recipe as the
   * primary, cloned material + texture (each floor scrolls its own UV
   * offset). Rendered on layer 2 (team B's camera only) — see the layer
   * split in update().
   */
  _createFloorB() {
    const geom = this.floor.geometry.clone();
    const mat = this.floor.material.clone();
    mat.map = this.floor.material.map.clone();
    mat.map.needsUpdate = true;
    this.floorB = new THREE.Mesh(geom, mat);
    this.floorB.rotation.x = -Math.PI / 2;
    this.floorB.receiveShadow = this.floor.receiveShadow;
    this.floorB.frustumCulled = false;
    // No y offset needed: floors A/B are split by render layer, so they
    // never share a viewport — B sits at the same height as A for a
    // seamless match against the road mesh.
    this.scene.add(this.floorB);
    this._lastSnapXB = NaN;
    this._lastSnapZB = NaN;
  }
}

World.LEAN_FILL = 0.35;   // #456 · lean riders lighting: the fill's share folded into the hemisphere
World.SPRITE_ARCH_PUFFS = false;   // #456 · true = the old 16-sprite arches (for A/B)
World.HOUSE_LATERAL = HOUSE_SPOT.lateral;   // #478 · Grandma's house: its front this far off the road centre (house's side)
World.HOUSE_TURN = HOUSE_SPOT.turn;      // #478 · and turned this far (radians) towards the oncoming riders
