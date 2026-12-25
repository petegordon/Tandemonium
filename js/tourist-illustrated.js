// ============================================================
// TOURIST ILLUSTRATED (#913) — the Illustrated Map Tourist style on screen
//
// Stands where Google's TilesRenderer stands in TouristWorld: it has a `group` in the scene, answers
// `raycast(raycaster, hits)` (so TouristGround, the wall bump and the arrival camera work unchanged),
// `update()`, `getAttributions()` and `dispose()`. Instead of streaming photo tiles it builds the city
// from map features (js/stylized-city.js) in the game's own look, and lights it for a time of day.
//
//   chunks     one merged mesh of flat layers and one of buildings per 500 m square, instanced trees
//              and lamps; chunks past the fog are hidden
//   windows    one 8×8 window texture on every wall; at night its lit windows glow (emissive)
//   time       setHour(h) / setTimelapse(hoursPerSecond): skyAt() drives the sun, the sky dome, the
//              hemisphere light, the fog, the windows and the lamps
// ============================================================

import * as THREE from 'three';
import { decodeCity, buildCityGeometry, CityCollider, FootprintGrid, GROUND_Y, mixHex } from './stylized-city.js';
import { COLUMBUS, skyAt, wrapHour, DEFAULT_HOUR } from './stylized-palette.js';

/** Lambert divides by π: the lights are scaled so a lit ground shows about its own colour at noon. */
const LIGHT_GAIN = 1.35;
/** Chunks whose middle is further than this from the camera are not drawn (the fog has them). */
const DRAW_M = 2300;
/** Trees by quality tier. */
const TREE_DENSITY = { high: 0.8, medium: 0.5, low: 0.3 };

/**
 * Fetch and decode a baked city (assets/tourist/<id>.json).
 * @param {string} id
 */
export async function loadIllustratedCity(id) {
  if (!/^[a-z0-9-]{1,32}$/.test(String(id))) throw new Error(`bad city id ${id}`);
  const res = await fetch(`assets/tourist/${id}.json`);
  if (!res.ok) throw new Error(`city ${id}: ${res.status}`);
  return decodeCity(await res.json());
}

/** sRGB 0–1 → linear (vertex colours are read as linear; the palette is sRGB). */
function toLinear(arr) {
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) { const c = arr[i]; out[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  return out;
}

function geometryOf(buf) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(buf.nrm, 3));
  g.setAttribute('color', new THREE.BufferAttribute(toLinear(buf.col), 3));
  if (buf.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
  g.computeBoundingSphere();
  return g;
}

/** The window textures: 8 bays × 8 floors. map darkens the panes; emissive lights some at night. */
function windowTextures() {
  const S = 256, C = S / 8;
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c; };
  const day = mk(), lit = mk();
  const d = day.getContext('2d'), l = lit.getContext('2d');
  if (d) { d.fillStyle = '#ffffff'; d.fillRect(0, 0, S, S); }
  if (l) { l.fillStyle = '#000000'; l.fillRect(0, 0, S, S); }
  let seed = 7;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let bx = 0; bx < 8; bx++) {
    for (let fy = 0; fy < 8; fy++) {
      const x = bx * C + 9, y = fy * C + 8, w = C - 18, h = C - 14;
      if (d) { d.fillStyle = '#9aa4ae'; d.fillRect(x, y, w, h); }
      if (l && r() < 0.42) { l.fillStyle = r() < 0.7 ? '#ffd08a' : '#fff1d6'; l.fillRect(x, y, w, h); }
    }
  }
  const tex = (c) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
  return { map: tex(day), emissive: tex(lit) };
}

export class IllustratedCity {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.Camera} camera
   * @param {ReturnType<typeof decodeCity>} city
   * @param {{hemi: THREE.HemisphereLight, sun: THREE.DirectionalLight, hour?: number, timelapse?: number, quality?: string}} o
   */
  constructor(scene, camera, city, { hemi, sun, hour = DEFAULT_HOUR, timelapse = 0, quality = 'high' }) {
    const t0 = performance.now();
    this.scene = scene;
    this.camera = camera;
    this.city = city;
    this.hemi = hemi;
    this.sun = sun;
    this.group = new THREE.Group();
    this.group.name = 'illustrated-city';

    const grid = new FootprintGrid(city);
    this.collider = new CityCollider(city, grid);
    const geo = buildCityGeometry(city, { trees: TREE_DENSITY[quality] ?? TREE_DENSITY.high });

    const tex = windowTextures();
    this._tex = tex;
    this.flatMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.wallMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: tex.map, emissive: 0xffffff, emissiveMap: tex.emissive, emissiveIntensity: 0 });
    this.trunkMat = new THREE.MeshLambertMaterial({ color: COLUMBUS.trunk });
    this.crownMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    this.postMat = new THREE.MeshLambertMaterial({ color: COLUMBUS.iron });
    this.lampMat = new THREE.MeshLambertMaterial({ color: 0xf3ead8, emissive: COLUMBUS.lampGlow, emissiveIntensity: 0 });

    // the ground under everything, out past the ride's edge
    const groundGeo = new THREE.CircleGeometry(city.radius + 2500, 96);
    groundGeo.rotateX(-Math.PI / 2);
    // (most of what the map leaves blank between streets is yards and verges: the ground leans green)
    this.groundMesh = new THREE.Mesh(groundGeo, new THREE.MeshLambertMaterial({ color: mixHex(COLUMBUS.ground, COLUMBUS.lawn, 0.35) }));
    this.groupAdd(this.groundMesh);

    // instanced parts
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 1, 5, 1, true); trunkGeo.translate(0, 0.5, 0);
    const crownGeo = new THREE.IcosahedronGeometry(1, 0);
    const postGeo = new THREE.BoxGeometry(0.14, 4.2, 0.14); postGeo.translate(0, 2.1, 0);
    const headGeo = new THREE.BoxGeometry(0.55, 0.28, 0.55); headGeo.translate(0, 4.3, 0);
    this._shared = [groundGeo, trunkGeo, crownGeo, postGeo, headGeo];

    this.chunks = [];
    let triangles = 0, trees = 0, lamps = 0;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), col = new THREE.Color();
    const Y = new THREE.Vector3(0, 1, 0);
    for (const c of geo.chunks) {
      const g = new THREE.Group();
      g.name = 'chunk ' + c.key;
      if (c.flat.triangles) { g.add(new THREE.Mesh(geometryOf(c.flat), this.flatMat)); triangles += c.flat.triangles; }
      if (c.walls.triangles) { g.add(new THREE.Mesh(geometryOf(c.walls), this.wallMat)); triangles += c.walls.triangles; }
      if (c.trees.length) {
        const n = c.trees.length;
        const tr = new THREE.InstancedMesh(trunkGeo, this.trunkMat, n);
        const cr = new THREE.InstancedMesh(crownGeo, this.crownMat, n);
        c.trees.forEach((t, i) => {
          const k = t.scale;
          q.setFromAxisAngle(Y, t.rot);
          m.compose(p.set(t.x, GROUND_Y, t.z), q, s.set(k, 3.2 * k, k)); tr.setMatrixAt(i, m);
          m.compose(p.set(t.x, GROUND_Y + 4.6 * k, t.z), q, s.set(2.7 * k, 2.4 * k, 2.7 * k)); cr.setMatrixAt(i, m);
          cr.setColorAt(i, col.setHex(t.color));
        });
        tr.computeBoundingSphere(); cr.computeBoundingSphere();
        g.add(tr, cr);
        trees += n;
      }
      if (c.lamps.length) {
        const n = c.lamps.length;
        const po = new THREE.InstancedMesh(postGeo, this.postMat, n), he = new THREE.InstancedMesh(headGeo, this.lampMat, n);
        c.lamps.forEach((l, i) => { m.makeTranslation(l.x, GROUND_Y, l.z); po.setMatrixAt(i, m); he.setMatrixAt(i, m); });
        po.computeBoundingSphere(); he.computeBoundingSphere();
        g.add(po, he);
        lamps += n;
      }
      this.groupAdd(g);
      this.chunks.push({ group: g, x: (c.cx + 0.5) * 500, z: (c.cz + 0.5) * 500 });
    }

    // the sky: a dome that follows the camera, zenith to horizon
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: { top: { value: new THREE.Color() }, bottom: { value: new THREE.Color() } },
      vertexShader: 'varying float vY; void main(){ vY = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying float vY; void main(){ float t = clamp(pow(max(vY, 0.0), 0.55), 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, t), 1.0);\n#include <colorspace_fragment>\n}',
      side: THREE.BackSide, depthWrite: false, fog: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(3800, 32, 16), this.skyMat);
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    this.groupAdd(this.sky);

    this.stats = { triangles, trees, lamps, chunks: this.chunks.length, buildings: geo.buildings, buildMs: Math.round(performance.now() - t0) };
    this.timelapse = timelapse;
    this.setHour(hour);
  }

  groupAdd(o) { this.group.add(o); }

  /** Light the city for an hour of the day (0–24). */
  setHour(hour) {
    this.hour = wrapHour(hour);
    const s = skyAt(this.hour);
    this.sky_ = s;
    // after dark the key light is the moon: cool, high in the south-east, enough to read the streets by
    const moonI = s.night * 0.42;
    const moon = s.sunI < moonI;
    const el = (moon ? 38 : Math.max(4, s.sunElev)) * Math.PI / 180, az = (moon ? 150 : s.sunAzimuth) * Math.PI / 180;
    // ride frame: +X west, +Z north; azimuth clockwise from north
    this.sun.position.set(-Math.sin(az) * Math.cos(el) * 500, Math.sin(el) * 500, Math.cos(az) * Math.cos(el) * 500);
    this.sun.target.position.set(0, 0, 0);
    this.sun.color.setHex(moon ? 0x9fb0d8 : s.sun);
    this.sun.intensity = (moon ? moonI : s.sunI) * LIGHT_GAIN;
    this.hemi.color.setHex(s.sky);
    this.hemi.groundColor.setHex(s.hemiG);
    this.hemi.intensity = (s.hemiI + s.night * 0.35) * LIGHT_GAIN;
    if (this.scene.fog) this.scene.fog.color.setHex(s.fog);
    this.skyMat.uniforms.top.value.setHex(s.zenith);
    this.skyMat.uniforms.bottom.value.setHex(s.horizon);
    this.wallMat.emissiveIntensity = s.night * 0.95;
    this.lampMat.emissiveIntensity = s.night * 2.2;
  }

  /** Run the clock: hours of the day per second of riding (negative runs it backwards; 0 stops it). */
  setTimelapse(hoursPerSecond) { this.timelapse = Number(hoursPerSecond) || 0; }

  /** Per frame (TouristWorld.update): the clock, the sky on the camera, chunks past the fog hidden. */
  tick(dt) {
    if (this.timelapse) this.setHour(this.hour + this.timelapse * dt);
    const cp = this.camera.position;
    this.sky.position.set(cp.x, 0, cp.z);
    for (const c of this.chunks) c.group.visible = Math.hypot(c.x - cp.x, c.z - cp.z) < DRAW_M;
  }

  // ── the TilesRenderer surface TouristWorld uses ──
  raycast(raycaster, hits) { this.collider.raycast(raycaster, hits); }
  update() {}
  setCamera() {}
  setResolutionFromRenderer() {}
  getAttributions() { return [{ value: `Map data ${this.city.credit}` }]; }

  dispose() {
    this.group.traverse((o) => { if (o.geometry && !this._shared.includes(o.geometry)) o.geometry.dispose(); if (o.isInstancedMesh && o.dispose) o.dispose(); });
    for (const g of this._shared) g.dispose();
    for (const mat of [this.flatMat, this.wallMat, this.trunkMat, this.crownMat, this.postMat, this.lampMat, this.skyMat, this.groundMesh.material]) mat.dispose();
    this._tex.map.dispose(); this._tex.emissive.dispose();
    if (this.group.parent) this.group.parent.remove(this.group);
  }
}
