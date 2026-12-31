#!/usr/bin/env node
// smoke-demo-waiting.mjs — the demo's "what's waiting in the full game" screen (Pete, 2026-12-30):
//   from 35 achievements (earned + saved) it comes up once by itself after a ride, shows the six reward
//   bikes turning, and SEE WHAT'S WAITING on the end screen opens it again. Never in the full game.
//   Pass a folder to keep screenshots.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url'; import puppeteer from 'puppeteer';
const ROOT = process.cwd(), PORT = 8964, OUT = process.argv[2] || '';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.json': 'application/json', '.wasm': 'application/wasm' };
const server = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  fs.stat(f, (e, st) => { if (e || st.isDirectory()) return r.writeHead(404).end(); r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }); });
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--use-gl=angle', '--mute-audio'] });
const { ACHIEVEMENTS } = await import(pathToFileURL(path.join(ROOT, 'js/achievement-defs.js')).href);
const rec = (a) => ({ id: a.id, name: a.name, icon: a.icon, earnedAt: 1 });
const demo = ACHIEVEMENTS.filter((a) => a.demo).map(rec), full = ACHIEVEMENTS.filter((a) => !a.demo).map(rec);
let failed = 0;
const check = (ok, name, info) => { console.log((ok ? '  ok   ' : '  FAIL ') + name + (info ? '  ' + JSON.stringify(info) : '')); if (!ok) failed++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(query, saved, [width, height]) {
  const ctx = await browser.createBrowserContext(); const page = await ctx.newPage(); await page.setViewport({ width, height });
  await page.evaluateOnNewDocument((e, s) => { localStorage.setItem('tandemonium_tutorial_done', 'smoke');
    localStorage.setItem('tandemonium_achievements', JSON.stringify(e)); if (s) localStorage.setItem('tandemonium_achievements_saved', JSON.stringify(s)); }, demo, saved ? full.slice(0, saved) : null);
  await page.setRequestInterception(true);
  page.on('request', (req) => { const u = req.url(); if (u.startsWith(`http://127.0.0.1:${PORT}`) || /^(data|blob):/.test(u)) return req.continue();
    const js = (f) => req.respond({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fs.readFileSync(f) });
    if (/three@[^/]+\/build\/three\.module\.js/.test(u)) return js(path.join(ROOT, 'node_modules/three/build/three.module.js'));
    const m = u.match(/three@[^/]+\/examples\/jsm\/(.+)$/); const f = m && path.join(ROOT, 'node_modules/three/examples/jsm/' + m[1]);
    return f && fs.existsSync(f) ? js(f) : req.abort(); });
  page.on('pageerror', (e) => { console.log('  PAGEERROR:', e.message); failed++; });
  await page.goto(`http://127.0.0.1:${PORT}/index.html${query}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!(window._game && window._game.lobby && window._game.lobby._presetKeys), { timeout: 60000 });
  await page.evaluate(() => { document.getElementById('tap-to-start')?.click(); });
  return page;
}
/** The end of a ride, as the game does it. */
const endRide = (page) => page.evaluate(() => { const g = window._game; g.state = 'victory'; document.getElementById('victory-overlay').classList.add('visible'); g._updateCtaButtons('victory'); g._celebrateNewBikes('victory'); });
const state = (page) => page.evaluate(() => { const s = document.getElementById('new-bike-sheet'), b = document.getElementById('btn-waiting-victory'), sc = window._game.lobby.bikeCelebration._showcase;
  const card = s && s.querySelector('.uf-sheet__card'), r = card && card.getBoundingClientRect();
  return { open: !!(s && s.open && s.hasAttribute('data-waiting')), welcome: s?.querySelector('.nb-welcome')?.textContent || '', bikes: [...(s ? s.querySelectorAll('.nb-card') : [])].map((c) => c.innerText.replace(/\s*\n\s*/g, ' | ')),
    drawn: sc ? sc._entries.filter((e) => e.drawn).length : 0, geese: sc ? sc._entries.filter((e) => e.riders && Object.values(e.riders.riders).filter(Boolean).length === 2).length : 0,
    turns: sc ? sc._entries.map((e) => e.turntable.rotation.y) : [], button: b.style.display !== 'none', // nothing hidden below a scroll edge, the panel in the middle, and every goose whole (nothing drawn on the card's top or side edges)
    hidden: card ? Math.max(0, ...[card, ...card.querySelectorAll('*')].filter((e) => /auto|scroll|hidden/.test(getComputedStyle(e).overflowY)).map((e) => e.scrollHeight - e.clientHeight)) : 0,
    centred: !r || Math.abs((r.left + r.right) / 2 - innerWidth / 2) < 3, inside: !r || (r.top >= -1 && r.bottom <= innerHeight + 1),
    cut: sc ? sc._entries.filter((e) => { const { width: w, height: h } = e.canvas; return [[0, 0, w, 1], [0, 0, 1, h], [w - 1, 0, 1, h]].some((r) => { const d = e.ctx.getImageData(...r).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 20) return true; return false; }); }).map((e) => e.key) : [] }; });

for (const [name, size] of [['desktop', [1280, 800]], ['tv', [960, 540]], ['phone', [390, 844]]]) {
  const page = await open('?demo=1', 12, size);
  await endRide(page);
  await page.waitForFunction(() => { const sc = window._game.lobby.bikeCelebration._showcase; return sc && sc._entries.length === 6 && sc._entries.every((e) => e.drawn) && sc._entries.filter((e) => e.riders && Object.values(e.riders.riders).filter(Boolean).length === 2).length >= 4; }, { timeout: 60000 }).catch(() => {});
  await wait(1500);
  const a = await state(page); await wait(500); const b = await state(page);
  const cut = new Set([...a.cut, ...b.cut]);
  for (let k = 0; k < 22; k++) { await wait(500); for (const c of (await state(page)).cut) cut.add(c); }   // (over a whole turn)
  check(a.open && a.bikes.length === 6 && a.drawn === 6, `${name}: comes up after a ride with six bikes`, { welcome: a.welcome, bikes: a.bikes, geese: a.geese });
  check(a.turns.every((t, i) => t !== b.turns[i]), `${name}: every bike turns`);
  const apart = Math.min(...a.turns.flatMap((t, i) => a.turns.slice(i + 1).map((u) => { const d = Math.abs(t - u) % (Math.PI * 2); return Math.min(d, Math.PI * 2 - d); })));
  check(apart > 0.5, `${name}: no two bikes point the same way`, { closestDegrees: Math.round(apart * 180 / Math.PI) });
  check(a.inside && a.centred && a.hidden <= 2, `${name}: all of it fits, in the middle`, { hidden: a.hidden, centred: a.centred });
  check(!cut.size, `${name}: no goose or bike is cut off`, { cut: [...cut] });
  if (OUT) await page.screenshot({ path: `${OUT}/${name}.png` });
  if (name === 'desktop') {
    await page.evaluate(() => document.getElementById('waiting-close').click()); await wait(400);
    check(!(await state(page)).open, 'KEEP RIDING closes it');
    await endRide(page); await wait(2200);
    const again = await state(page);
    check(!again.open && again.button, 'the next ride does not bring it up again; the button is there');
    await page.evaluate(() => document.getElementById('btn-waiting-victory').click()); await wait(1500);
    check((await state(page)).open, "SEE WHAT'S WAITING opens it");
  }
  await page.browserContext().close();
}
for (const [name, query, saved] of [['the demo with 34', '?demo=1', 9], ['the full game', '', 12]]) {
  const page = await open(query, saved, [1280, 800]); await endRide(page); await wait(2500);
  const s = await state(page); check(!s.open && !s.button, `${name}: no screen, no button`); await page.browserContext().close();
}
await browser.close(); server.close();
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
