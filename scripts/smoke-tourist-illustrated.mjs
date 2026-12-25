#!/usr/bin/env node
// smoke-tourist-illustrated.mjs — #913 · the Illustrated Map Tourist style (Columbus)
//
//   TI-01  with no Maps key (staging, PR previews) Map Tourist still opens, with only the Illustrated
//          rides and nothing to look up; the Illustrated Scioto Mile rides
//   TI-02  the city is built from the baked map file; nothing is asked of Google
//   TI-03  the bike lands on the generated ground at once (no tile wait), and the credit is OpenStreetMap
//   TI-04  the bike rides along the trail and stays on the ground
//   TI-05  the time of day changes the light: night is dark with the windows lit
//   TI-06  cost: build time, triangles, draw calls, frame time (printed; SMOKE_GPU=1 for real frame times)
//
//   node scripts/smoke-tourist-illustrated.mjs        screenshots in %TEMP%/tandemonium-tourist-illustrated
import { startHarness, sleep } from './lib/smoke-harness.mjs';

const h = await startHarness({ port: 8997, outDir: 'tandemonium-tourist-illustrated' });
const { check } = h;

const google = [];
const page = await h.gamePage({
  storage: { tandemonium_tutorial_done: 'smoke' },
  before: async (p) => {
    p.on('console', (m) => { const t = m.text(); if (/Tourist|illustrat|Error|error/.test(t)) console.log('  [page]', t.slice(0, 300)); });
    p.on('request', (req) => { if (/google|gstatic/.test(req.url())) google.push(req.url()); });
    // no Maps key, as on staging and PR previews: Map Tourist still opens, with the Illustrated rides only
    await p.evaluateOnNewDocument(() => { window.__TOURIST_MAPS_KEY__ = ''; });
  },
});
await page.waitForFunction(() => window._game.lobby._presetKeys && window._game.lobby._presetKeys.length > 1, { timeout: 90000 });

// SOLO → Map Tourist → the Illustrated card
await page.evaluate(() => document.getElementById('btn-solo').click());
await page.waitForFunction(() => { const c = document.querySelector('#level-cards .level-card[data-level-id="tourist"]'); return !!c && c.getBoundingClientRect().width > 0; }, { timeout: 15000 }).catch(() => {});
await sleep(300);
await page.evaluate(() => document.querySelector('#level-cards .level-card[data-level-id="tourist"]').click());
await page.waitForFunction(() => !!document.getElementById('tourist-place-columbus-illustrated'), { timeout: 15000 }).catch(() => {});
const card = await page.evaluate(() => { const b = document.getElementById('tourist-place-columbus-illustrated'); return b ? b.textContent : null; });
check(card && /Illustrated/.test(card), 'TI-01: the Illustrated Scioto Mile is on the places screen', card);
const keyless = await page.evaluate(() => {
  const vis = (el) => !!el && el.getBoundingClientRect().width > 0;
  return { scenic: [...document.querySelectorAll('#tourist-scenic .tourist-place')].filter(vis).map((b) => b.dataset.place),
    yours: vis(document.getElementById('tourist-yours-head')), fresh: vis(document.getElementById('btn-tourist-new')) };
});
check(keyless.scenic.length >= 1 && keyless.scenic.every((id) => /illustrated/.test(id)) && !keyless.yours && !keyless.fresh,
  'TI-01: no Maps key: only the Illustrated rides, no address to type', keyless);
const t0 = Date.now();
await page.evaluate(() => document.getElementById('tourist-place-columbus-illustrated').click());
const started = await page.waitForFunction(() => { const g = window._game; return g.world && g.world.illustrated && !g._touristPending && g.state === 'instructions'; }, { timeout: 120000 }).then(() => true, () => false);
const loadMs = Date.now() - t0;
await page.mouse.click(640, 400);                    // tap to start
check(started, 'TI-01: it rides', await page.evaluate(() => ({ state: window._game.state, err: (document.getElementById('tourist-error') || {}).textContent })));
await page.waitForFunction(() => window._game.state === 'playing', { timeout: 60000 }).catch(() => {});
await sleep(1500);

const info = await page.evaluate(() => {
  const w = window._game.world;
  return { stats: w.tiles.stats, credit: w.attribution, hasGround: w._ground.hasGround, y: window._game.bike.position.y, groundY: w._ground.groundY, notice: !!w._noticeEl };
});
check(info.stats && info.stats.buildings > 10000, 'TI-02: the city is built from the baked map file', info.stats);
check(google.length === 0, 'TI-02: nothing is asked of Google', google.slice(0, 3));
check(info.hasGround && Math.abs(info.y - info.groundY) < 0.3, 'TI-03: the bike is on the generated ground', { y: info.y, ground: info.groundY });
check(/OpenStreetMap/.test(info.credit), 'TI-03: the credit is OpenStreetMap', info.credit);
await h.shot(page, '01-start-afternoon');

// TI-04 · a ride: the bike moved along by its own physics would take minutes at headless frame rates, so
// it is set down at points up the trail (heading along it) and the ground follower has to find each one
const spots = await page.evaluate(() => {
  const w = window._game.world, city = w.tiles.city, out = [];
  const t = city.trail.slice().sort((a, b) => b.line.length - a.line.length)[0];
  for (const f of [0.2, 0.5, 0.8]) {
    const i = Math.floor((t.line.length / 2 - 2) * f) * 2;
    const x = t.line[i], z = t.line[i + 1], dx = t.line[i + 2] - x, dz = t.line[i + 3] - z;
    out.push({ x, z, heading: Math.atan2(dx, dz) });
  }
  return out;
});
let landed = 0, i = 0;
for (const s of spots) {
  await page.evaluate((s) => { const b = window._game.bike; b.position.x = s.x; b.position.z = s.z; b.heading = s.heading; b.speed = 4; }, s);
  await sleep(1200);
  const r = await page.evaluate(() => { const g = window._game, w = g.world; return { y: g.bike.position.y, gy: w._ground.groundY, ok: w._ground.hasGround, state: g.state }; });
  if (r.ok && Math.abs(r.y - r.gy) < 0.5) landed++;
  await h.shot(page, `02-trail-${++i}`);
}
check(landed === spots.length, `TI-04: on the ground at ${landed}/${spots.length} points along the Scioto Trail`);

// TI-05 · time of day
const light = async (hour) => page.evaluate((hour) => { const w = window._game.world; w.setHour(hour); return { sun: w._sun.intensity, windows: w.tiles.wallMat.emissiveIntensity, hour: w.hour }; }, hour);
const noon = await light(12.5);
await sleep(600); await h.shot(page, '03-noon');
const golden = await light(18.4);
await sleep(600); await h.shot(page, '04-golden');
const dusk = await light(19.8);
await sleep(600); await h.shot(page, '05-dusk');
const night = await light(22);
await sleep(600); await h.shot(page, '06-night');
check(noon.sun > golden.sun && golden.sun > night.sun && night.windows > 0.8 && noon.windows === 0, 'TI-05: noon bright, night dark with the windows lit', { noon, golden, dusk, night });
await light(16);

// TI-06 · cost
const perf = await page.evaluate(async () => {
  const g = window._game, r = g.renderer;
  const frames = [], calls = [], tris = [];
  let last = performance.now();
  r.info.autoReset = false;                   // a frame is several renders (the ride, the rider cam): count them all
  r.info.reset();
  await new Promise((done) => {
    const tick = () => {
      const now = performance.now(); frames.push(now - last); last = now;
      calls.push(r.info.render.calls); tris.push(r.info.render.triangles); r.info.reset();
      if (frames.length < 120 && now - frames.t0 < 15000) requestAnimationFrame(tick); else done();
    };
    frames.t0 = performance.now();
    requestAnimationFrame(tick);
  });
  frames.shift(); calls.shift(); tris.shift();
  r.info.autoReset = true;
  const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
  frames.sort((a, b) => a - b);
  const mem = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
  return { calls: med(calls), triangles: med(tris), geometries: r.info.memory.geometries, textures: r.info.memory.textures,
    medianMs: Math.round(frames[frames.length >> 1] * 10) / 10, p95Ms: Math.round(frames[Math.floor(frames.length * 0.95)] * 10) / 10, frames: frames.length, heapMB: mem,
    gl: (() => { try { const gl = r.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : ''; } catch { return ''; } })() };
});
console.log(`  cost: ride ready ${loadMs} ms after the pick; build ${info.stats.buildMs} ms; ${info.stats.triangles} triangles built, ${info.stats.trees} trees, ${info.stats.lamps} lamps, ${info.stats.chunks} chunks`);
console.log(`  frame: ${perf.calls} draw calls, ${perf.triangles} triangles drawn, ${perf.geometries} geometries, ${perf.textures} textures; median ${perf.medianMs} ms, p95 ${perf.p95Ms} ms over ${perf.frames} frames; heap ${perf.heapMB} MB; ${perf.gl}`);
check(perf.calls > 0 && perf.calls < 1500, 'TI-06: draw calls stay in the hundreds', perf.calls);

await h.finish();
