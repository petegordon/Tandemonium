// ============================================================
// STYLIZED CITY (#913) — map features → meshes, and what the bike rides on
//
// The Illustrated Map Tourist style builds the city at ride time from plain map features (baked from
// OpenStreetMap by scripts/build-stylized-city.mjs; phase 3 feeds the same functions from live tiles):
//
//   decodeCity(json)            the baked file → features in metres, ride frame (+X west, +Z north)
//   buildCityGeometry(city)     → per-chunk geometry arrays: flat layers, buildings, trees, lamps
//   new CityCollider(city)      → raycast(raycaster, hits), the same call Google's tiles answer, so
//                                 TouristGround (ground following, wall bumps, crash spots) and the
//                                 arrival camera work on the illustrated city unchanged
//
// Everything here is pure geometry: three's math and ShapeUtils, no DOM, no network, no renderer, so
// it is unit-tested (test/unit/stylized-city.test.mjs). js/tourist-illustrated.js puts it on screen.
// ============================================================

import * as THREE from 'three';
import { COLUMBUS, TOWER_WALLS, MIDRISE_WALLS, HOUSE_WALLS, AUTUMN_CROWNS, LANDMARKS } from './stylized-palette.js';

/** Heights of the flat layers, metres. The bike rides on GROUND_Y (the top of the paving). */
export const LAYER_Y = Object.freeze({ ground: 0, park: 0.06, water: 0.09, rail: 0.11, road: 0.13, path: 0.16, trail: 0.19, bridge: 0.2 });
export const GROUND_Y = LAYER_Y.trail;

/** Chunk size for drawing (metres): big enough to keep draw calls low, small enough to cull. */
export const CHUNK_M = 500;

/** Road half-widths by class (scripts/build-stylized-city.mjs ROAD codes). */
const ROAD_HALF = { 1: 9, 2: 7, 3: 6, 4: 5, 5: 3.6, 6: 2.4, 7: 4 };
const PATH_HALF = { 1: 1.2, 2: 3, 3: 1.2, 4: 1.6, 5: 1 };
const TRAIL_HALF = 2;

/** A floor is this tall; a missing height comes from the footprint's size. */
export const FLOOR_M = 3.5;

/** A small deterministic hash (same city, same colours, every ride and both co-op screens). */
export function hash32(a, b = 0) {
  let h = (Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
const rnd = (a, b) => hash32(a, b) / 4294967296;

// ── decoding ────────────────────────────────────────────────────────────────

/** Undo the baker's delta encoding and decimetres → metres. */
function points(p, enc) {
  const out = new Float64Array(p.length);
  let x = 0, z = 0;
  for (let i = 0; i < p.length; i += 2) {
    if (enc === 'delta' && i >= 2) { x += p[i]; z += p[i + 1]; } else { x = p[i]; z = p[i + 1]; }
    out[i] = x / 10; out[i + 1] = z / 10;
  }
  return out;
}

/** Drop a closing point equal to the first (OSM rings repeat it). */
function openRing(pts) {
  const n = pts.length;
  if (n >= 4 && pts[0] === pts[n - 2] && pts[1] === pts[n - 1]) return pts.slice(0, n - 2);
  return pts;
}

/** Signed area of a ring in the x/z plane (positive = counter-clockwise looking down -Y... see ringSign). */
export function ringArea(r) {
  let a = 0;
  for (let i = 0, n = r.length; i < n; i += 2) {
    const j = (i + 2) % n;
    a += r[i] * r[j + 1] - r[j] * r[i + 1];
  }
  return a / 2;
}

/** Is (x, z) inside the ring (even-odd)? */
export function inRing(r, x, z) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * A building's height when the map has none: a small footprint is a house, a big one a block.
 * @param {number} h  the map's height (0 = none)
 * @param {number} area  footprint area, m²
 */
export function buildingHeight(h, area) {
  if (h > 0) return h;
  if (area < 150) return 7;
  if (area < 600) return 10;
  if (area < 3000) return 14;
  return 18;
}

/** Wall colour: a landmark's own, else one from its height class, picked by its position. */
export function wallColor(b, seed) {
  if (b.name) for (const l of LANDMARKS) if (l.match.test(b.name)) return l.wall;
  const set = b.h >= 45 ? TOWER_WALLS : b.h >= 15 ? MIDRISE_WALLS : HOUSE_WALLS;
  return set[seed % set.length];
}

/**
 * The baked file → features in metres.
 * @param {any} json  assets/tourist/<id>.json
 */
export function decodeCity(json) {
  const enc = json.enc;
  const city = {
    id: json.id, name: json.name, origin: json.origin, radius: json.radius, credit: json.credit || '© OpenStreetMap contributors',
    buildings: [], roads: [], paths: [], trail: [], rail: [], water: [], parks: [], woods: [],
  };
  for (const b of json.buildings || []) {
    const r = openRing(points(b.p, enc));
    if (r.length < 6) continue;
    const area = Math.abs(ringArea(r));
    if (area < 4) continue;
    const h = buildingHeight(b.h || 0, area);
    city.buildings.push({ ring: r, h, base: Math.min(b.m || 0, h - 1), name: b.n || '', area, roof: b.k === 'roof' });
  }
  for (const k of ['roads', 'paths', 'trail', 'rail']) {
    for (const f of json[k] || []) city[k].push({ line: points(f.p, enc), c: f.c || 0, bridge: !!f.b, name: f.n || '' });
  }
  for (const k of ['water', 'parks', 'woods']) {
    for (const f of json[k] || []) {
      const ring = openRing(points(f.p, enc));
      if (ring.length < 6) continue;
      city[k].push({ ring, holes: (f.i || []).map((h) => openRing(points(h, enc))).filter((h) => h.length >= 6), c: f.c || 0, name: f.n || '' });
    }
  }
  return city;
}

// ── geometry writing ────────────────────────────────────────────────────────

/** Growing arrays for one mesh: positions, normals, colours, and optionally uvs. */
export class GeoBuf {
  constructor(uv = false) {
    this.pos = []; this.nrm = []; this.col = []; this.uv = uv ? [] : null;
  }
  get triangles() { return this.pos.length / 9; }
  /**
   * One triangle, wound so its front faces `n` (three draws front faces only).
   * @param {number[]} a @param {number[]} b @param {number[]} c  [x, y, z]
   * @param {number[]} n  [nx, ny, nz]
   * @param {number[]} ca @param {number[]} cb @param {number[]} cc  [r, g, b] 0–1
   */
  tri(a, b, c, n, ca, cb = ca, cc = ca, ua = null, ub = null, uc = null) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * n[0] + cy * n[1] + cz * n[2] < 0) { [b, c] = [c, b]; [cb, cc] = [cc, cb]; [ub, uc] = [uc, ub]; }
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    for (let i = 0; i < 3; i++) this.nrm.push(n[0], n[1], n[2]);
    this.col.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
    if (this.uv) this.uv.push(...(ua || [0, 0]), ...(ub || [0, 0]), ...(uc || [0, 0]));
  }
}

/** 0xRRGGBB → [r, g, b] in linear-ish 0–1 (three converts sRGB vertex colours when told; we hand it sRGB). */
export function rgb(hex, k = 1) {
  return [((hex >> 16) & 255) / 255 * k, ((hex >> 8) & 255) / 255 * k, (hex & 255) / 255 * k];
}

const UP = [0, 1, 0];

/** Fill a flat polygon (with holes) at height y. */
export function fillPolygon(buf, ring, holes, y, color) {
  const v2 = (r) => { const out = []; for (let i = 0; i < r.length; i += 2) out.push(new THREE.Vector2(r[i], r[i + 1])); return out; };
  const contour = v2(ring);
  const hs = (holes || []).map(v2);
  let tris;
  try { tris = THREE.ShapeUtils.triangulateShape(contour, hs); } catch { return; }
  const all = contour.concat(...hs);
  const c = rgb(color);
  for (const [i, j, k] of tris) {
    const A = all[i], B = all[j], C = all[k];
    if (!A || !B || !C) continue;
    buf.tri([A.x, y, A.y], [B.x, y, B.y], [C.x, y, C.y], UP, c);
  }
}

/**
 * A flat strip along a polyline (roads, paths, the trail): one quad a segment, each stretched by
 * half its width at both ends so the joins between segments have no gaps.
 */
export function ribbon(buf, line, half, y, color, chunkOf = null) {
  const c = rgb(color);
  for (let i = 0; i + 3 < line.length; i += 2) {
    const ax = line[i], az = line[i + 1], bx = line[i + 2], bz = line[i + 3];
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
    if (len < 0.01) continue;
    const ux = dx / len, uz = dz / len, nx = -uz * half, nz = ux * half;
    const sx = ax - ux * half, sz = az - uz * half, ex = bx + ux * half, ez = bz + uz * half;
    const b = chunkOf ? chunkOf((ax + bx) / 2, (az + bz) / 2) : buf;
    if (!b) continue;
    b.tri([sx + nx, y, sz + nz], [ex + nx, y, ez + nz], [ex - nx, y, ez - nz], UP, c);
    b.tri([sx + nx, y, sz + nz], [ex - nx, y, ez - nz], [sx - nx, y, sz - nz], UP, c);
  }
}

/**
 * One building: walls (with window uvs: u = metres along the walls / 4, v = metres up / FLOOR_M, both
 * over 8 so one window texture repeat is 8 bays by 8 floors) and a flat roof, a darker shade.
 */
export function extrudeBuilding(buf, b, wall) {
  const r = b.ring, n = r.length / 2;
  const ccw = ringArea(r) > 0;
  const top = b.h, bot = b.base > 0 ? b.base : 0;
  const cTop = rgb(wall), cBot = rgb(wall, 0.86);     // a little darker at the foot: grounds it
  let u = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = r[i * 2], az = r[i * 2 + 1], bx = r[j * 2], bz = r[j * 2 + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.05) continue;
    // outward normal: right of the edge for a counter-clockwise ring in x/z, left for clockwise
    let nx = (bz - az) / len, nz = -(bx - ax) / len;
    if (!ccw) { nx = -nx; nz = -nz; }
    const N = [nx, 0, nz];
    const u0 = u / 32, u1 = (u + len) / 32, v0 = bot / (FLOOR_M * 8), v1 = top / (FLOOR_M * 8);
    buf.tri([ax, bot, az], [bx, bot, bz], [bx, top, bz], N, cBot, cBot, cTop, [u0, v0], [u1, v0], [u1, v1]);
    buf.tri([ax, bot, az], [bx, top, bz], [ax, top, az], N, cBot, cTop, cTop, [u0, v0], [u1, v1], [u0, v1]);
    u += len;
  }
  // roof: the window texture's corner (no window there) keeps it plain
  const before = buf.pos.length;
  fillPolygon(buf, r, null, top, mixHex(wall, COLUMBUS.roofDark, 0.45));
  if (buf.uv) for (let i = (before / 3) * 2; i < buf.uv.length; i++) buf.uv[i] = 0.004;
}

/** Blend two 0xRRGGBB colours (t = 0 → a). */
export function mixHex(a, b, t) {
  const m = (s) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return (m(16) << 16) | (m(8) << 8) | m(0);
}

// ── the whole city ──────────────────────────────────────────────────────────

/**
 * Everything to draw, split into CHUNK_M squares (key "cx,cz").
 * @param {ReturnType<typeof decodeCity>} city
 * @param {{trees?: number}} [opts]  trees: density 0–1 (quality tiers turn it down)
 */
export function buildCityGeometry(city, { trees = 1 } = {}) {
  const chunks = new Map();
  const keep = city.radius + 600;      // the river polygon runs for kilometres past the ride: cut it there
  const chunk = (x, z) => {
    if (x * x + z * z > keep * keep) return null;
    const cx = Math.floor(x / CHUNK_M), cz = Math.floor(z / CHUNK_M), k = cx + ',' + cz;
    let c = chunks.get(k);
    if (!c) { c = { key: k, cx, cz, flat: new GeoBuf(), walls: new GeoBuf(true), trees: [], lamps: [] }; chunks.set(k, c); }
    return c;
  };
  const flatOf = (x, z) => { const c = chunk(x, z); return c ? c.flat : null; };
  const centroid = (r) => { let x = 0, z = 0; for (let i = 0; i < r.length; i += 2) { x += r[i]; z += r[i + 1]; } return [x / (r.length / 2), z / (r.length / 2)]; };

  // areas: parks, woods, then water with its planted banks (polygons go to the chunk of their middle;
  // the river is one long polygon, so it is cut into the chunks it crosses by triangle)
  const areaInto = (ring, holes, y, color) => {
    const tmp = new GeoBuf();
    fillPolygon(tmp, ring, holes, y, color);
    for (let i = 0; i < tmp.pos.length; i += 9) {
      const mx = (tmp.pos[i] + tmp.pos[i + 3] + tmp.pos[i + 6]) / 3, mz = (tmp.pos[i + 2] + tmp.pos[i + 5] + tmp.pos[i + 8]) / 3;
      const b = flatOf(mx, mz);
      if (!b) continue;
      b.pos.push(...tmp.pos.slice(i, i + 9)); b.nrm.push(...tmp.nrm.slice(i, i + 9)); b.col.push(...tmp.col.slice(i, i + 9));
    }
  };
  for (const p of city.parks) areaInto(p.ring, p.holes, LAYER_Y.park, p.c === 2 ? COLUMBUS.pitch : COLUMBUS.lawn);
  for (const w of city.woods) areaInto(w.ring, w.holes, LAYER_Y.park, COLUMBUS.woods);
  for (const w of city.water) {
    // a planted band along the banks, then the water over it
    ribbon(null, closeLine(w.ring), 5, LAYER_Y.park + 0.01, COLUMBUS.riverbank, flatOf);
    areaInto(w.ring, w.holes, LAYER_Y.water, COLUMBUS.water);
  }
  for (const r of city.rail) ribbon(null, r.line, 1.8, LAYER_Y.rail, COLUMBUS.rail, flatOf);
  for (const r of city.roads) {
    const half = ROAD_HALF[r.c] || 4;
    ribbon(null, r.line, half, r.bridge ? LAYER_Y.bridge : LAYER_Y.road, r.bridge ? (/main st/i.test(r.name) ? COLUMBUS.bridgeArch : COLUMBUS.bridge) : (r.c <= 2 ? COLUMBUS.roadMajor : COLUMBUS.road), flatOf);
  }
  for (const p of city.paths) ribbon(null, p.line, PATH_HALF[p.c] || 1.2, p.bridge ? LAYER_Y.bridge : LAYER_Y.path, p.c === 2 ? COLUMBUS.promenade : COLUMBUS.path, flatOf);
  for (const t of city.trail) {
    ribbon(null, t.line, TRAIL_HALF + 0.35, LAYER_Y.trail - 0.005, COLUMBUS.trailEdge, flatOf);
    ribbon(null, t.line, TRAIL_HALF, LAYER_Y.trail, COLUMBUS.trail, flatOf);
  }

  // buildings
  let bi = 0;
  for (const b of city.buildings) {
    const [x, z] = centroid(b.ring);
    const seed = hash32(Math.round(x * 10), Math.round(z * 10));
    const c = chunk(x, z);
    if (c) extrudeBuilding(c.walls, b, wallColor(b, seed));
    bi++;
  }

  // trees: along streets and through parks and woods, never in a building or the water
  const grid = new FootprintGrid(city);
  const ways = new WayGrid(city);
  const treeOk = (x, z) => !grid.insideBuilding(x, z) && !grid.insideWater(x, z) && !ways.near(x, z, 1.8) && Math.hypot(x, z) < city.radius + 200;
  const addTree = (x, z, s) => {
    if (!treeOk(x, z)) return;
    const h = hash32(Math.round(x * 7), Math.round(z * 7));
    const c = chunk(x, z);
    if (c) c.trees.push({ x, z, scale: 0.8 + (h % 1000) / 1000 * 0.55, color: AUTUMN_CROWNS[(h >>> 10) % AUTUMN_CROWNS.length], rot: ((h >>> 3) % 628) / 100, s });
  };
  if (trees > 0) {
    const every = 15 / trees;
    for (const r of city.roads) {
      if (r.bridge || r.c < 2 || r.c > 5) continue;
      const off = (ROAD_HALF[r.c] || 4) + 2.6;
      alongLine(r.line, every, (x, z, ux, uz, n) => {
        if (rnd(n, r.c) < 0.25) return;                  // gaps, as real streets have
        addTree(x - uz * off, z + ux * off, 0); addTree(x + uz * off, z - ux * off, 0);
      });
    }
    const scatter = (ring, step, keep, s) => {
      let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < ring.length; i += 2) { minX = Math.min(minX, ring[i]); maxX = Math.max(maxX, ring[i]); minZ = Math.min(minZ, ring[i + 1]); maxZ = Math.max(maxZ, ring[i + 1]); }
      if ((maxX - minX) * (maxZ - minZ) > 4e6) return;     // a huge polygon (a whole cemetery, a reservoir): skip
      for (let x = Math.ceil(minX / step) * step; x < maxX; x += step) {
        for (let z = Math.ceil(minZ / step) * step; z < maxZ; z += step) {
          const k = hash32(Math.round(x), Math.round(z));
          if (k / 4294967296 > keep) continue;
          const jx = x + ((k >>> 8) % 100) / 100 * step * 0.8, jz = z + ((k >>> 16) % 100) / 100 * step * 0.8;
          if (inRing(ring, jx, jz)) addTree(jx, jz, s);
        }
      }
    };
    for (const p of city.parks) if (p.c !== 2) scatter(p.ring, 16 / Math.sqrt(trees), 0.32, 1);
    for (const w of city.woods) scatter(w.ring, 9 / Math.sqrt(trees), 0.85, 1);
  }

  // lamps along the trail, both sides in turn
  for (const t of city.trail) {
    let side = 1;
    alongLine(t.line, 30, (x, z, ux, uz) => { side = -side; const o = TRAIL_HALF + 0.8; const lx = x - uz * o * side, lz = z + ux * o * side; const c = chunk(lx, lz); if (c && !grid.insideWater(lx, lz)) c.lamps.push({ x: lx, z: lz }); });
  }
  return { chunks: [...chunks.values()], buildings: bi };
}

/** Every road, path, trail and rail segment, bucketed, to keep trees off them. */
export class WayGrid {
  constructor(city, cell = 24) {
    this.cell = cell;
    this.cells = new Map();
    this.segs = [];
    const add = (line, half) => {
      for (let i = 0; i + 3 < line.length; i += 2) {
        const s = { ax: line[i], az: line[i + 1], bx: line[i + 2], bz: line[i + 3], half };
        const idx = this.segs.push(s) - 1;
        const r = half + 4;
        for (let cx = Math.floor((Math.min(s.ax, s.bx) - r) / cell); cx <= Math.floor((Math.max(s.ax, s.bx) + r) / cell); cx++) {
          for (let cz = Math.floor((Math.min(s.az, s.bz) - r) / cell); cz <= Math.floor((Math.max(s.az, s.bz) + r) / cell); cz++) {
            const k = cx * 100003 + cz; let a = this.cells.get(k); if (!a) this.cells.set(k, a = []); a.push(idx);
          }
        }
      }
    };
    for (const r of city.roads) add(r.line, ROAD_HALF[r.c] || 4);
    for (const p of city.paths) add(p.line, PATH_HALF[p.c] || 1.2);
    for (const t of city.trail) add(t.line, TRAIL_HALF + 0.4);
    for (const r of city.rail) add(r.line, 1.8);
  }
  /** Is (x, z) on a way, or within `margin` metres of its edge? */
  near(x, z, margin = 0) {
    const list = this.cells.get(Math.floor(x / this.cell) * 100003 + Math.floor(z / this.cell));
    if (!list) return false;
    for (const i of list) { const s = this.segs[i]; if (segDist(x, z, s.ax, s.az, s.bx, s.bz) < s.half + margin) return true; }
    return false;
  }
}

/** The ring as a closed polyline (first point again at the end). */
function closeLine(r) { const out = new Float64Array(r.length + 2); out.set(r); out[r.length] = r[0]; out[r.length + 1] = r[1]; return out; }

/** Call fn at every `step` metres along a polyline, with the direction there. */
export function alongLine(line, step, fn) {
  let carry = step / 2, n = 0;
  for (let i = 0; i + 3 < line.length; i += 2) {
    const ax = line[i], az = line[i + 1], dx = line[i + 2] - ax, dz = line[i + 3] - az, len = Math.hypot(dx, dz);
    if (len < 0.01) continue;
    const ux = dx / len, uz = dz / len;
    let d = carry;
    while (d <= len) { fn(ax + ux * d, az + uz * d, ux, uz, n++); d += step; }
    carry = d - len;
  }
}

// ── what the bike rides on ──────────────────────────────────────────────────

/** Buildings and water, bucketed on a grid so a point or a ray only looks at what is near it. */
export class FootprintGrid {
  constructor(city, cell = 32) {
    this.cell = cell;
    this.cells = new Map();
    this.water = city.water;
    this.b = city.buildings.map((b) => {
      let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < b.ring.length; i += 2) { minX = Math.min(minX, b.ring[i]); maxX = Math.max(maxX, b.ring[i]); minZ = Math.min(minZ, b.ring[i + 1]); maxZ = Math.max(maxZ, b.ring[i + 1]); }
      return { ...b, minX, minZ, maxX, maxZ, ccw: ringArea(b.ring) > 0 };
    });
    this.b.forEach((b, i) => {
      for (let cx = Math.floor(b.minX / cell); cx <= Math.floor(b.maxX / cell); cx++) {
        for (let cz = Math.floor(b.minZ / cell); cz <= Math.floor(b.maxZ / cell); cz++) {
          const k = cx * 100003 + cz;
          let a = this.cells.get(k); if (!a) this.cells.set(k, a = []); a.push(i);
        }
      }
    });
  }
  at(x, z) { return this.cells.get(Math.floor(x / this.cell) * 100003 + Math.floor(z / this.cell)) || null; }
  insideBuilding(x, z) {
    const list = this.at(x, z);
    if (!list) return false;
    for (const i of list) { const b = this.b[i]; if (b.base <= 0.5 && x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ && inRing(b.ring, x, z)) return true; }
    return false;
  }
  insideWater(x, z) {
    for (const w of this.water) if (inRing(w.ring, x, z) && !w.holes.some((h) => inRing(h, x, z))) return true;
    return false;
  }
}

/**
 * The city as something to raycast: flat ground at GROUND_Y everywhere except inside buildings (they
 * have no floor, as Google's tiles have none), building walls and roofs, and a wall along the river's
 * banks so the bike cannot ride onto the water, broken where a bridge crosses. Hits are three
 * intersections ({distance, point, face.normal, object}) sorted near to far, front faces only, like
 * Mesh.raycast with a FrontSide material.
 */
export class CityCollider {
  constructor(city, grid = new FootprintGrid(city)) {
    this.grid = grid;
    this.object = new THREE.Object3D();     // identity matrixWorld: TouristGround reads hit.object.matrixWorld
    this.object.updateMatrixWorld(true);
    this.groundY = GROUND_Y;
    this.radius = city.radius + 400;
    // bank walls, with gaps under bridges
    const bridges = [];
    for (const k of ['roads', 'paths', 'trail']) for (const f of city[k]) if (f.bridge) bridges.push(f);
    const nearBridge = (x, z) => {
      for (const f of bridges) {
        const l = f.line;
        for (let i = 0; i + 3 < l.length; i += 2) if (segDist(x, z, l[i], l[i + 1], l[i + 2], l[i + 3]) < 14) return true;
      }
      return false;
    };
    this.banks = [];
    this.bankCells = new Map();
    for (const w of city.water) {
      for (const r of [w.ring, ...w.holes]) {
        for (let i = 0, n = r.length; i < n; i += 2) {
          const j = (i + 2) % n;
          const ax = r[i], az = r[i + 1], bx = r[j], bz = r[j + 1];
          if (Math.hypot(ax, az) > this.radius && Math.hypot(bx, bz) > this.radius) continue;
          if (nearBridge((ax + bx) / 2, (az + bz) / 2)) continue;
          const idx = this.banks.push({ ax, az, bx, bz }) - 1;
          const c = grid.cell;
          for (let cx = Math.floor(Math.min(ax, bx) / c); cx <= Math.floor(Math.max(ax, bx) / c); cx++) {
            for (let cz = Math.floor(Math.min(az, bz) / c); cz <= Math.floor(Math.max(az, bz) / c); cz++) {
              const k = cx * 100003 + cz; let a = this.bankCells.get(k); if (!a) this.bankCells.set(k, a = []); a.push(idx);
            }
          }
        }
      }
    }
    this.bankTop = 2.5;
    this._stamp = new Uint32Array(grid.b.length);
    this._bankStamp = new Uint32Array(this.banks.length);
    this._pass = 0;
  }

  /**
   * @param {THREE.Raycaster} raycaster
   * @param {THREE.Intersection[]} hits  appended to, nearest first
   */
  raycast(raycaster, hits) {
    const o = raycaster.ray.origin, d = raycaster.ray.direction;
    const near = raycaster.near || 0, far = Number.isFinite(raycaster.far) ? raycaster.far : 1e5;
    const found = [];
    const push = (t, nx, ny, nz) => {
      if (t < near || t > far) return;
      found.push({ distance: t, point: new THREE.Vector3(o.x + d.x * t, o.y + d.y * t, o.z + d.z * t), face: { a: 0, b: 0, c: 0, normal: new THREE.Vector3(nx, ny, nz), materialIndex: 0 }, object: this.object });
    };
    // ground
    if (d.y < -1e-9) {
      const t = (this.groundY - o.y) / d.y;
      const x = o.x + d.x * t, z = o.z + d.z * t;
      if (t >= near && t <= far && Math.hypot(x, z) < this.radius && !this.grid.insideBuilding(x, z)) push(t, 0, 1, 0);
    }
    // buildings and banks in the cells the ray crosses
    const pass = ++this._pass;
    if (pass > 4e9) { this._pass = 1; this._stamp.fill(0); this._bankStamp.fill(0); }
    const c = this.grid.cell;
    const flatLen = Math.hypot(d.x, d.z);
    const reach = flatLen > 1e-9 ? Math.min(far, 4000) * flatLen : 0;
    const steps = Math.max(1, Math.ceil(reach / (c * 0.5)));
    const seen = new Set();
    for (let s = 0; s <= steps; s++) {
      const t = flatLen > 1e-9 ? (s / steps) * reach / flatLen : 0;
      const x = o.x + d.x * t, z = o.z + d.z * t;
      for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
        if (flatLen <= 1e-9 && (ox || oz)) continue;
        const k = (Math.floor(x / c) + ox) * 100003 + (Math.floor(z / c) + oz);
        if (seen.has(k)) continue; seen.add(k);
        const list = this.grid.cells.get(k);
        if (list) for (const i of list) { if (this._stamp[i] === pass) continue; this._stamp[i] = pass; this._hitBuilding(this.grid.b[i], o, d, push); }
        const banks = this.bankCells.get(k);
        if (banks) for (const i of banks) { if (this._bankStamp[i] === pass) continue; this._bankStamp[i] = pass; this._hitBank(this.banks[i], o, d, push); }
      }
    }
    found.sort((a, b) => a.distance - b.distance);
    if (raycaster.firstHitOnly && found.length) hits.push(found[0]);
    else for (const h of found) hits.push(h);
  }

  _hitBuilding(b, o, d, push) {
    // roof (seen from above only)
    if (d.y < -1e-9 && o.y > b.h) {
      const t = (b.h - o.y) / d.y, x = o.x + d.x * t, z = o.z + d.z * t;
      if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ && inRing(b.ring, x, z)) push(t, 0, 1, 0);
    }
    // walls (from outside only)
    if (Math.abs(d.x) + Math.abs(d.z) < 1e-9) return;
    const r = b.ring, n = r.length;
    for (let i = 0; i < n; i += 2) {
      const j = (i + 2) % n;
      const ax = r[i], az = r[i + 1], ex = r[j] - ax, ez = r[j + 1] - az;
      const len = Math.hypot(ex, ez);
      if (len < 1e-6) continue;
      let nx = ez / len, nz = -ex / len;
      if (!b.ccw) { nx = -nx; nz = -nz; }
      if (d.x * nx + d.z * nz >= 0) continue;           // back face
      const t = raySeg(o.x, o.z, d.x, d.z, ax, az, ex, ez);
      if (t === null) continue;
      const y = o.y + d.y * t;
      if (y >= b.base && y <= b.h) push(t, nx, 0, nz);
    }
  }

  _hitBank(s, o, d, push) {
    if (Math.abs(d.x) + Math.abs(d.z) < 1e-9) return;
    const ex = s.bx - s.ax, ez = s.bz - s.az, len = Math.hypot(ex, ez);
    if (len < 1e-6) return;
    const t = raySeg(o.x, o.z, d.x, d.z, s.ax, s.az, ex, ez);
    if (t === null) return;
    const y = o.y + d.y * t;
    if (y < -2 || y > this.bankTop) return;
    let nx = ez / len, nz = -ex / len;
    if (d.x * nx + d.z * nz > 0) { nx = -nx; nz = -nz; }   // two-sided: it faces whoever looks at it
    push(t, nx, 0, nz);
  }
}

/** Ray (o + t·d in x/z) against segment a + s·e: t, or null. */
function raySeg(ox, oz, dx, dz, ax, az, ex, ez) {
  const den = dx * ez - dz * ex;
  if (Math.abs(den) < 1e-12) return null;
  const wx = ax - ox, wz = az - oz;
  const t = (wx * ez - wz * ex) / den;
  const s = (wx * dz - wz * dx) / den;
  if (t < 0 || s < 0 || s > 1) return null;
  return t;
}

/** Distance from (px, pz) to segment a–b. */
function segDist(px, pz, ax, az, bx, bz) {
  const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * ex + (pz - az) * ez) / l2)) : 0;
  return Math.hypot(px - ax - ex * t, pz - az - ez * t);
}
