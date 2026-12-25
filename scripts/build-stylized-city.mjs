#!/usr/bin/env node
// ============================================================
// BUILD STYLIZED CITY (#913) — bake one place's map data for the Illustrated Map Tourist style
//
//   node scripts/build-stylized-city.mjs columbus
//
// Fetches OpenStreetMap features around a place from the Overpass API (a dev-time step, run by hand:
// the game itself never calls Overpass) and writes assets/tourist/<id>.json in the ride's own frame:
// metres from the place's origin, +X WEST, +Z NORTH (the frame Map Tourist's tiles use, see
// headingForBearing in js/tourist-route.js), stored as whole decimetres to keep the file small.
//
// The file is plain features, not meshes: js/stylized-city.js turns them into geometry at ride time,
// so the look can change without re-baking, and phase 3 can feed the same builders from live tiles.
//
// Map data © OpenStreetMap contributors, ODbL. The ride shows that credit on screen.
// ============================================================

import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The places that have a baked city. origin = the scenic place's start (js/tourist-places.js). */
const PLACES = {
  columbus: { name: 'Scioto Mile, Columbus', lat: 39.9575, lon: -83.004, radius: 3000, trail: 'Scioto Trail' },
};

const OVERPASS = 'https://overpass-api.de/api/interpreter';
const R = 6378137;
const DEG = Math.PI / 180;

const id = process.argv[2] || 'columbus';
const place = PLACES[id];
if (!place) { console.error(`No place "${id}". Known: ${Object.keys(PLACES).join(', ')}`); process.exit(1); }

const around = `(around:${place.radius},${place.lat},${place.lon})`;
const query = `[out:json][timeout:180];
(
  way["building"]${around};
  relation["building"]${around};
  way["highway"]${around};
  way["railway"="rail"]${around};
  way["leisure"~"^(park|garden|pitch|playground)$"]${around};
  relation["leisure"="park"]${around};
  way["landuse"~"^(grass|recreation_ground|cemetery|meadow)$"]${around};
  way["natural"~"^(water|wood|scrub|grassland)$"]${around};
  relation["natural"="water"]${around};
);
out tags geom;
relation["route"="bicycle"]["name"="${place.trail}"]${around};
out ids;`;

console.log(`Fetching ${place.name} (${place.radius} m) from Overpass…`);
const res = await fetch(OVERPASS, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'tandemonium-city-baker/1' },
  body: new URLSearchParams({ data: query }),
});
if (!res.ok) { console.error(`Overpass said ${res.status}`); process.exit(1); }
const osm = await res.json();
const els = osm.elements;

// The trail's own ways (the relation's members), so they can be drawn as THE trail.
const trailRels = els.filter((e) => e.type === 'relation' && !e.tags);
let trailWays = new Set();
if (trailRels.length) {
  const q2 = `[out:json][timeout:90];rel(id:${trailRels.map((r) => r.id).join(',')});way(r);out ids;`;
  const r2 = await fetch(OVERPASS, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'tandemonium-city-baker/1' }, body: new URLSearchParams({ data: q2 }) });
  if (r2.ok) trailWays = new Set((await r2.json()).elements.map((e) => e.id));
}

// ── frame ──
const cosLat = Math.cos(place.lat * DEG);
/** lat/lon → [x, z] decimetres in the ride frame (+X west, +Z north). */
function xz(p) {
  const east = (p.lon - place.lon) * DEG * R * cosLat;
  const north = (p.lat - place.lat) * DEG * R;
  return [Math.round(-east * 10), Math.round(north * 10)];
}
const flat = (geom) => geom.filter(Boolean).flatMap(xz);
/** Delta-encode a flat [x,z,x,z…] list: the first point whole, then each step from the one before. */
const delta = (p) => p.map((v, i) => (i < 2 ? v : v - p[i - 2]));
const reach = (place.radius + 300) * 10;
const near = (pts) => { for (let i = 0; i < pts.length; i += 2) if (Math.hypot(pts[i], pts[i + 1]) < reach) return true; return false; };

/** Join a relation's member ways into closed rings (each relation on its own). */
function rings(members, role) {
  const segs = members.filter((m) => m.type === 'way' && m.role === role && m.geometry).map((m) => m.geometry.map((p) => [p.lat, p.lon]));
  const out = [];
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  while (segs.length) {
    let r = segs.shift();
    let grew = true;
    while (grew && !same(r[0], r[r.length - 1])) {
      grew = false;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (same(s[0], r[r.length - 1])) r = r.concat(s.slice(1));
        else if (same(s[s.length - 1], r[r.length - 1])) r = r.concat(s.slice().reverse().slice(1));
        else if (same(s[s.length - 1], r[0])) r = s.concat(r.slice(1));
        else if (same(s[0], r[0])) r = s.slice().reverse().concat(r.slice(1));
        else continue;
        segs.splice(i, 1); grew = true; break;
      }
    }
    if (same(r[0], r[r.length - 1]) && r.length > 3) out.push(r.map(([lat, lon]) => ({ lat, lon })));
  }
  return out;
}

const num = (v) => { const n = parseFloat(String(v || '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };

const city = {
  v: 1, id, name: place.name, origin: { lat: place.lat, lon: place.lon }, radius: place.radius,
  unit: 'dm', frame: '+X west, +Z north',  credit: '© OpenStreetMap contributors',
  buildings: [], roads: [], paths: [], trail: [], rail: [], water: [], parks: [], woods: [],
};

const ROAD = { motorway: 1, trunk: 1, primary: 2, secondary: 3, tertiary: 4, unclassified: 5, residential: 5, living_street: 5, service: 6,
  motorway_link: 7, trunk_link: 7, primary_link: 7, secondary_link: 7, tertiary_link: 7 };
const PATH = { footway: 1, pedestrian: 2, path: 3, cycleway: 4, steps: 5, track: 3 };

for (const e of els) {
  const t = e.tags;
  if (!t) continue;
  if (e.type === 'way' && e.geometry) {
    const p = flat(e.geometry);
    if (!near(p)) continue;
    if (t.building && t.building !== 'no') {
      const h = num(t.height) || num(t['building:levels']) * 3.5 + (t['roof:levels'] ? num(t['roof:levels']) * 2 : 0);
      const minH = num(t.min_height) || num(t['building:min_level']) * 3.5;
      const b = { h: Math.round(h * 10) / 10, p };
      if (minH) b.m = Math.round(minH * 10) / 10;
      if (t.name) b.n = t.name;
      if (t.building === 'roof' || t.building === 'carport') b.k = 'roof';
      city.buildings.push(b);
    } else if (t.highway) {
      const bridge = t.bridge && t.bridge !== 'no' ? 1 : 0;
      const tunnel = t.tunnel && t.tunnel !== 'no' ? 1 : 0;
      if (tunnel) continue;
      if (trailWays.has(e.id) || ((t.highway === 'cycleway' || t.highway === 'path') && /scioto|olentangy|trail/i.test(t.name || ''))) {
        city.trail.push({ b: bridge, p, ...(t.name ? { n: t.name } : {}) });
      } else if (ROAD[t.highway]) {
        city.roads.push({ c: ROAD[t.highway], b: bridge, l: num(t.lanes) || 0, p, ...(t.name && bridge ? { n: t.name } : {}) });
      } else if (PATH[t.highway] && t.area !== 'yes') {
        city.paths.push({ c: PATH[t.highway], b: bridge, p });
      }
    } else if (t.railway === 'rail') {
      if (!(t.tunnel && t.tunnel !== 'no')) city.rail.push({ b: t.bridge && t.bridge !== 'no' ? 1 : 0, p });
    } else if (t.natural === 'water') {
      city.water.push({ p });
    } else if (t.natural === 'wood' || t.natural === 'scrub') {
      city.woods.push({ p });
    } else if (t.leisure || t.landuse || t.natural === 'grassland') {
      city.parks.push({ c: t.leisure === 'pitch' ? 2 : 1, p, ...(t.name ? { n: t.name } : {}) });
    }
  } else if (e.type === 'relation' && e.members) {
    const outer = rings(e.members, 'outer');
    const inner = rings(e.members, 'inner');
    for (const r of outer) {
      const p = flat(r);
      const holes = inner.map(flat).filter((h) => h.length);
      if (t.natural === 'water') city.water.push({ p, ...(holes.length ? { i: holes } : {}) });
      else if (t.leisure === 'park') { if (near(p)) city.parks.push({ c: 1, p, ...(t.name ? { n: t.name } : {}) }); }
      else if (t.building && near(p)) {
        const h = num(t.height) || num(t['building:levels']) * 3.5;
        city.buildings.push({ h: Math.round(h * 10) / 10, p, ...(t.name ? { n: t.name } : {}) });
      }
    }
  }
}

const out = join(ROOT, 'assets', 'tourist', `${id}.json`);
await mkdir(dirname(out), { recursive: true });
// store every point list as steps (small numbers compress far better); js/stylized-city.js undoes it
for (const k of ['buildings','roads','paths','trail','rail','water','parks','woods']) for (const f of city[k]) { f.p = delta(f.p); if (f.i) f.i = f.i.map(delta); }
city.enc = 'delta';
const text = JSON.stringify(city);
await writeFile(out, text);
const counts = Object.fromEntries(Object.entries(city).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length]));
console.log(`Wrote ${out}: ${(text.length / 1024).toFixed(0)} KB`, counts,
  `· ${city.buildings.filter((b) => b.h > 0).length} buildings with a height`);
