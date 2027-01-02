// #913 · Illustrated Map Tourist: the city is built from map features, and the bike rides on it with
// the same ground follower the Google tiles use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  decodeCity, buildCityGeometry, CityCollider, GeoBuf, extrudeBuilding, ringArea, inRing, buildingHeight,
  wallColor, GROUND_Y, alongLine,
} from '../../js/stylized-city.js';
import { skyAt, wrapHour, timelapseHour, COLUMBUS, TIME_PRESETS } from '../../js/stylized-palette.js';
import { TouristGround } from '../../js/tourist-ground.js';
import { TOURIST_TUNE } from '../../js/tourist-config.js';

/** A tiny baked city in the file format (decimetres, delta-encoded): one block, one road, a river. */
function tinyCity() {
  const sq = (x0, z0, s) => [x0, z0, s, 0, 0, s, -s, 0];            // a square as steps
  return decodeCity({
    v: 1, id: 't', name: 'Test', origin: { lat: 0, lon: 0 }, radius: 1000, enc: 'delta',
    buildings: [{ h: 20, p: sq(100, 100, 200) }, { h: 0, p: sq(-500, -500, 60) }],   // 20 m block at 10..30 m; a small house
    roads: [{ c: 5, b: 0, p: [-2000, 0, 4000, 0] }],
    paths: [], trail: [{ b: 0, p: [-2000, 50, 4000, 0] }], rail: [],
    water: [{ p: sq(-3000, 2000, 1000) }],                             // water from x −300..−200, z 200..300
    parks: [{ c: 1, p: sq(500, 500, 400) }], woods: [],
  });
}

const ray = (ox, oy, oz, dx, dy, dz, far = 1000) => {
  const r = new THREE.Raycaster(new THREE.Vector3(ox, oy, oz), new THREE.Vector3(dx, dy, dz).normalize(), 0, far);
  return r;
};

test('decodeCity undoes the delta encoding into metres, and gives a missing height one', () => {
  const c = tinyCity();
  assert.equal(c.buildings.length, 2);
  const b = c.buildings[0];
  assert.deepEqual([...b.ring], [10, 10, 30, 10, 30, 30, 10, 30]);
  assert.equal(b.h, 20);
  assert.equal(c.buildings[1].h, buildingHeight(0, 36));
  assert.equal(c.buildings[1].h, 7, 'a 36 m² footprint is a house');
});

test('ring helpers: area sign and point inside', () => {
  const r = [0, 0, 10, 0, 10, 10, 0, 10];
  assert.equal(ringArea(r), 100);
  assert.equal(ringArea([0, 0, 0, 10, 10, 10, 10, 0]), -100);
  assert.ok(inRing(r, 5, 5));
  assert.ok(!inRing(r, 15, 5));
});

test('a building is walls facing out, and a roof facing up', () => {
  for (const ring of [[0, 0, 10, 0, 10, 10, 0, 10], [0, 0, 0, 10, 10, 10, 10, 0]]) {
    const buf = new GeoBuf(true);
    extrudeBuilding(buf, { ring, h: 12, base: 0 }, COLUMBUS.brick);
    assert.equal(buf.triangles, 4 * 2 + 2, '4 walls of 2 triangles, a 2-triangle roof');
    for (let t = 0; t < buf.triangles; t++) {
      const p = buf.pos.slice(t * 9, t * 9 + 9), n = buf.nrm.slice(t * 9, t * 9 + 3);
      const a = new THREE.Vector3(p[0], p[1], p[2]), b = new THREE.Vector3(p[3], p[4], p[5]), c = new THREE.Vector3(p[6], p[7], p[8]);
      const face = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
      assert.ok(face.dot(new THREE.Vector3(...n)) > 0.99, 'wound to face its normal');
      if (n[1] === 0) {
        const mid = a.clone().add(b).add(c).multiplyScalar(1 / 3);
        assert.ok(new THREE.Vector3(n[0], 0, n[2]).dot(new THREE.Vector3(mid.x - 5, 0, mid.z - 5)) > 0, 'wall faces away from the middle');
      }
    }
    assert.equal(buf.uv.length / 2, buf.pos.length / 3, 'every vertex has a uv');
  }
});

test('the ground is under the bike, except inside a building (no floor there)', () => {
  const col = new CityCollider(tinyCity());
  const hits = [];
  col.raycast(ray(-100, 300, -100, 0, -1, 0, 2000), hits);
  assert.equal(hits.length, 1);
  assert.ok(Math.abs(hits[0].point.y - GROUND_Y) < 1e-9);
  assert.equal(hits[0].face.normal.y, 1);
  const over = [];
  col.raycast(ray(20, 300, 20, 0, -1, 0, 2000), over);
  assert.equal(over.length, 1, 'only the roof');
  assert.ok(Math.abs(over[0].point.y - 20) < 1e-9);
});

test('a wall ahead is hit from outside, with its normal pointing back at the bike', () => {
  const col = new CityCollider(tinyCity());
  const hits = [];
  col.raycast(ray(0, 1, 20, 1, 0, 0, 30), hits);      // riding +X into the block's x = 10 face
  assert.equal(hits.length, 1);
  assert.ok(Math.abs(hits[0].distance - 10) < 1e-9);
  assert.ok(hits[0].face.normal.x < -0.99);
  const inside = [];
  col.raycast(ray(20, 1, 20, 1, 0, 0, 30), inside);   // from inside: back faces are not hit
  assert.equal(inside.length, 0);
  const tall = [];
  col.raycast(ray(0, 25, 20, 1, 0, 0, 30), tall);      // over the top of it
  assert.equal(tall.length, 0);
});

test('the river has a bank the bike bumps into, from either side', () => {
  const col = new CityCollider(tinyCity());
  for (const [ox, dx] of [[-180, -1], [-250, 1]]) {
    const hits = [];
    col.raycast(ray(ox, 1, 250, dx, 0, 0, 80), hits);
    assert.equal(hits.length, 1, 'a bank wall');
    assert.ok(hits[0].face.normal.x * dx < 0, 'facing the rider');
  }
});

test('TouristGround finds the street on the illustrated city, and bumps a wall', () => {
  const col = new CityCollider(tinyCity());
  const g = new TouristGround({ tiles: col, probeUp: TOURIST_TUNE.spawnProbeHeight, probeRay: TOURIST_TUNE.rayLength, tune: TOURIST_TUNE });
  g.expectY = TOURIST_TUNE.wheelOffset + GROUND_Y;
  const bike = new THREE.Vector3(0, 0, 20);
  for (let i = 0; i < 90; i++) g.step(bike, 1 / 60, true, Math.PI / 2, 5);   // heading +X (sin h = 1)
  assert.ok(g.hasGround);
  assert.ok(Math.abs(g.groundY - (GROUND_Y + TOURIST_TUNE.wheelOffset)) < 0.01, `ground at the paving (${g.groundY})`);
  bike.x = 7;                                         // 3 m from the wall, heading at it
  g.step(bike, 1 / 60, true, Math.PI / 2, 5);
  assert.ok(g.bump || g.warn, 'the wall is seen');
});

test('the whole Columbus file builds, with trees and lamps, in chunks', () => {
  const json = JSON.parse(readFileSync(new URL('../../assets/tourist/columbus.json', import.meta.url), 'utf8'));
  const city = decodeCity(json);
  assert.ok(city.buildings.length > 10000);
  assert.ok(city.trail.length > 10, 'the Scioto Trail is there');
  const t0 = performance.now();
  const g = buildCityGeometry(city);
  const ms = performance.now() - t0;
  let tris = 0, trees = 0, lamps = 0;
  for (const c of g.chunks) { tris += c.flat.triangles + c.walls.triangles; trees += c.trees.length; lamps += c.lamps.length; }
  assert.ok(g.chunks.length > 20 && g.chunks.length < 200, `${g.chunks.length} chunks`);
  assert.ok(trees > 1000 && lamps > 50, `${trees} trees, ${lamps} lamps`);
  console.log(`  Columbus: ${city.buildings.length} buildings, ${g.chunks.length} chunks, ${tris} triangles + ${trees} trees + ${lamps} lamps, built in ${ms.toFixed(0)} ms`);
  // the start of the ride (the scenic place's origin) is on rideable ground
  const col = new CityCollider(city);
  const hits = [];
  col.raycast(ray(0, 300, 0, 0, -1, 0, 2000), hits);
  assert.ok(hits.some((h) => Math.abs(h.point.y - GROUND_Y) < 1e-6), 'ground at the start');
});

test('wall colours: a landmark keeps its stone; others follow their height', () => {
  assert.equal(wallColor({ name: 'LeVeque Tower', h: 169 }, 3), COLUMBUS.limestone);
  assert.equal(wallColor({ name: 'Ohio Statehouse', h: 18 }, 3), COLUMBUS.statehouse);
  assert.notEqual(wallColor({ name: '', h: 120 }, 3), undefined);
});

test('alongLine steps evenly along a bend', () => {
  const pts = [];
  alongLine([0, 0, 10, 0, 10, 10], 5, (x, z) => pts.push([x, z]));
  assert.deepEqual(pts.map((p) => p.map((v) => Math.round(v * 10) / 10)), [[2.5, 0], [7.5, 0], [10, 2.5], [10, 7.5]]);
});

test('time of day: night is dark with lights on, noon is bright, the clock wraps', () => {
  const night = skyAt(TIME_PRESETS.night), noon = skyAt(TIME_PRESETS.noon), gold = skyAt(TIME_PRESETS.golden);
  assert.ok(night.night > 0.9 && noon.night === 0);
  assert.ok(noon.sunI > gold.sunI && gold.sunI > night.sunI);
  assert.ok(noon.sunElev > 40 && night.sunElev < 0);
  assert.equal(wrapHour(25), 1);
  assert.equal(wrapHour(-1), 23);
  assert.equal(timelapseHour(23, 2, 1), 1);
  assert.equal(timelapseHour(1, 2, -1), 23, 'night to day runs backwards too');
  // continuous: no jumps between neighbouring minutes
  let last = skyAt(0);
  for (let m = 1; m < 24 * 60; m++) {
    const s = skyAt(m / 60);
    assert.ok(Math.abs(s.sunI - last.sunI) < 0.05 && Math.abs(s.night - last.night) < 0.05, `smooth at ${m} min`);
    last = s;
  }
});

test('the Illustrated Scioto Mile is a scenic place whose plan carries its style and city', async () => {
  const { SCENIC_PLACES, planForPlace } = await import('../../js/tourist-places.js');
  const p = SCENIC_PLACES.find((x) => x.style === 'illustrated');
  assert.ok(p, 'listed');
  const plan = planForPlace(p, 'scenic');
  assert.equal(plan.style, 'illustrated');
  assert.equal(plan.city, 'columbus');
  assert.ok(plan.explore, 'an open ride (one baked city: nothing to skip to)');
  readFileSync(new URL(`../../assets/tourist/${plan.city}.json`, import.meta.url));   // its city is baked
  const photo = planForPlace(SCENIC_PLACES.find((x) => x.id === 'columbus'), 'scenic');
  assert.equal(photo.style, undefined, 'the photo Scioto Mile is unchanged');
});

test('co-op: the style and city travel to the stoker, and nothing odd gets through', async () => {
  const { RoomProtocol } = await import('../../js/lobby/room-protocol.js');
  const from = { lat: 39.9575, lon: -83.004, label: 'Scioto Mile, Columbus' };
  const m = JSON.parse(JSON.stringify(RoomProtocol.touristPlan(from, null, null, { kind: 'scenic', title: 'Scioto Mile · Illustrated', style: 'illustrated', city: 'columbus' })));
  assert.equal(m.style, 'illustrated');
  assert.equal(m.city, 'columbus');
  const bad = RoomProtocol.touristPlan(from, null, null, { style: 'illustrated', city: '../../etc' });
  assert.equal(bad.style, undefined);
  assert.equal(bad.city, undefined);
  assert.equal(RoomProtocol.touristPlan(from, null).style, undefined, 'a photo ride says nothing');
});
