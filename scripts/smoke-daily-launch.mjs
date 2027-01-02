#!/usr/bin/env node
// smoke:daily-launch · the Daily Launch card and its garage-free launch (Pete, 2026-12-31).
//   DL-01  Choose Level pairs Grandma's Ride | Daily Ride over Grandma's Launch | Daily Launch, Tutorial and Tourist thin lines, at TV, laptop and phone size
//   DL-02  the controller moves across and down the pairs
//   DL-03  START RIDE goes straight to the slingshot; a full garage flies no farther than an empty one
//   DL-04  the results show the medal and the next one, no garage; the card remembers the day's best
//   DL-05  Time Warp moves the Daily Launch a day and back without changing the pick
//   DL-06  the demo has it too, solo and couch, beside Slingshot; it flies, and gives a medal
//   DL-07  Warp to tomorrow shows locked until the Time Warp bike (always in the demo); pressing it shows the bike and never warps
import { startHarness, sleep, clickId, waitState } from './lib/smoke-harness.mjs';
import { installFakeGamepads, fakePads } from './lib/fake-gamepads.mjs';
const h = await startHarness({ port: 8988, outDir: 'tandemonium-daily-launch' });
const { check } = h;
const maxed = JSON.stringify({ v: 1, coins: 0, earned: 0, lv: { sling: 10, wheels: 10, magnet: 8 }, rebuilds: 0 });
const levels = (page) => page.evaluate(() => { const l = window._game.lobby; l._pendingMode = 'solo'; l._buildLevelCards(); l._showStep(l.levelStep); });
const boxes = (page) => page.evaluate(() => {
  const r = (id) => { const e = document.querySelector(`#level-cards .level-card[data-level-id="${id}"]`); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), r: Math.round(b.right), b: Math.round(b.bottom), clip: [...e.querySelectorAll('*')].some((c) => (c.scrollWidth > c.clientWidth + 1 && !['inline', 'contents'].includes(getComputedStyle(c).display)) || c.getBoundingClientRect().right > b.right - 2) }; };
  const s = document.getElementById('btn-start-ride').getBoundingClientRect();
  const we = document.getElementById('btn-warp-forward'), w = we?.getBoundingClientRect();
  return { t: r('tutorial'), m: r('tourist'), wp: w ? { x: Math.round(w.x), y: Math.round(w.y), r: Math.round(w.right), b: Math.round(w.bottom), clip: we.scrollWidth > we.clientWidth + 1 || we.scrollHeight > we.clientHeight + 1 } : null, bar: Math.round((document.querySelector('uf-system-bar, #system-bar, .system-bar')?.getBoundingClientRect().top) || innerHeight), g: r('grandma'), d: r('daily'), s: r('slingshot'), l: r('daily-launch'), start: { b: Math.round(s.bottom), y: Math.round(s.y) }, w: innerWidth, h: innerHeight };
});
for (const [name, viewport] of [['tv', { width: 1920, height: 1080 }], ['laptop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844, isMobile: true, hasTouch: true }]]) {
  const page = await h.gamePage({ viewport, storage: { tandemonium_tutorial_done: 'smoke' } });
  await levels(page); await sleep(900);
  const b = await boxes(page);
  check(b.t.x === b.g.x && b.t.r === (name === 'phone' ? b.d.r : b.g.r) && b.t.b <= b.g.y && b.t.b - b.t.y < (b.g.b - b.g.y) / 2, `DL-01: ${name}: the Tutorial is a thin line above the pairs`, b.t);
  for (const who of ['solo', 'local']) {   // the fullest it gets: Map Tourist and the warp button, side by side under the pairs (Pete, 2027-01-01)
    await page.evaluate((who) => { const l = window._game.lobby; l._pendingMode = who; l._touristAvailable = () => true; l._timeWarpUnlocked = () => true; l._buildLevelCards(); }, who);
    await sleep(300);
    const f = await boxes(page), tall = (c) => c.b - c.y;
    check((name === 'phone' || f.start.b <= f.bar) && f.m.y >= f.s.b && f.m.x === f.g.x && f.m.r === f.g.r && f.wp.x === f.d.x && f.wp.r === f.d.r && f.wp.y >= f.l.b && f.m.y === f.wp.y && f.m.b === f.wp.b && ![f.g, f.d, f.s, f.l, f.m, f.wp].some((c) => c.clip), `DL-01: ${name}, ${who}: Tourist on the left and Warp on the right, under the pairs`, f);
    check(f.g.y === f.d.y && f.g.b === f.d.b && f.s.y === f.l.y && f.s.b === f.l.b && Math.abs(tall(f.g) - tall(f.s)) <= 3, `DL-01: ${name}, ${who}: the four main cards are the same size`, { ride: tall(f.g), daily: tall(f.d), launch: tall(f.s), dailyLaunch: tall(f.l) });
    const px = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.level-card-tourist .level-card-experimental')).fontSize));
    check(name !== 'tv' || px >= 24, `DL-01: ${name}, ${who}: Experimental can be read from a couch`, px);
    await h.shot(page, `dl01-full-${name}-${who}`);
    await page.evaluate(() => window._game.lobby._warpPress(true)); await sleep(300);
    const wf = await boxes(page);
    const sameSize = Math.abs(wf.d.b - wf.d.y - (f.d.b - f.d.y)) < 3;
    check(sameSize && (name === 'phone' || wf.start.b <= wf.bar), `DL-01: ${name}: and with both dailies warped, the same size`, { start: wf.start, d: wf.d });
    await h.shot(page, `dl01-warped-${name}-${who}`);
    await page.evaluate(() => window._game.lobby._warpPress(false));
    await page.evaluate(() => { const l = window._game.lobby; delete l._touristAvailable; delete l._timeWarpUnlocked; l._pendingMode = 'solo'; l._buildLevelCards(); });
    await sleep(300);
  }
  const ok = b.g.y === b.d.y && b.s.y === b.l.y && b.s.y >= b.g.b && b.g.x === b.s.x && b.d.x === b.l.x && b.d.x >= b.g.r && b.l.r <= b.w && b.g.x >= 0 && ![b.g, b.d, b.s, b.l].some((c) => c.clip);
  check(ok, `DL-01: ${name}: two pairs, nothing cut off`, b);
  const bar = await page.evaluate(() => { const e = document.querySelector('.daily-date-today'), r = e.getBoundingClientRect(); return { text: e.textContent, b: Math.round(r.bottom), x: Math.round(r.x), clip: e.scrollWidth > e.clientWidth + 1, tags: document.querySelectorAll('#level-cards .level-card-day').length }; });
  check(/\w{3}, \w{3} \d+ · new daily at \d/.test(bar.text) && bar.b <= b.d.y && !bar.clip && bar.tags === 0, `DL-01: ${name}: one date bar above both daily cards`, bar);
  if (name !== 'phone') check(b.start.b <= b.h, `DL-01: ${name}: START RIDE is on screen`, b.start);
  await h.shot(page, 'dl01-' + name);
  if (name === 'phone') {
    const w = await page.evaluate(() => { const l = window._game.lobby; l._warpPress(true); l._warpPress(true); const e = document.getElementById('btn-warp-back'); const o = { text: e.textContent, clip: e.scrollWidth > e.clientWidth + 1, h: e.offsetHeight }; return o; });
    check(!w.clip && w.h >= 24, 'DL-01: phone: the way back is whole and easy to tap', w);
    await h.shot(page, 'dl01-warped-phone');
  }
  await page.close();
}
{
  const page = await h.gamePage({ storage: { tandemonium_tutorial_done: 'smoke', tandemonium_wallet: maxed }, before: (p) => installFakeGamepads(p, { atBoot: ['xbox'] }) });
  const pads = fakePads(page);
  await sleep(1000); await levels(page); await sleep(800);
  const at = () => page.evaluate(() => window._game.lobby._stepFocus.focused?.dataset?.levelId || window._game.lobby._stepFocus.focused?.id || null);
  await page.evaluate(() => { const f = window._game.lobby._stepFocus; f.focusedEl?.classList.remove(f.focusClass); f.focusedEl = document.querySelector('#level-cards [data-level-id="grandma"]'); });
  const path = [await at()];
  for (const k of ['RIGHT', 'DOWN', 'LEFT', 'UP']) { await pads.tap(0, k); await sleep(350); path.push(await at()); }
  check(path.join() === 'grandma,daily,daily-launch,slingshot,grandma', 'DL-02: right, down, left, up goes round the pairs', path);

  await page.evaluate(() => document.querySelector('.level-card-daily-launch').click());
  await clickId(page, 'btn-start-ride');
  await waitState(page, 'slingAim');
  const aim = await page.evaluate(() => ({ max: window._game._slingStats.launchMax, garage: document.getElementById('sling-garage').classList.contains('visible'), hud: document.querySelector('#sling-hud .sling-togo').textContent }));
  check(aim.max === 20 && !aim.garage && /🥉 400 m/.test(aim.hud), 'DL-03: straight to the slingshot, the same one with a maxed garage, bronze to aim at', aim);
  await h.shot(page, 'dl03-aim');
  await page.evaluate(() => { const g = window._game; g._slingRun.pull = 1; g._slingGo(); });
  await waitState(page, 'playing');
  await page.evaluate(() => { const g = window._game; g.bike.distanceTraveled = 5.2 + 700; g._endSlingRun('stall'); });
  await waitState(page, 'slingResults'); await sleep(500);
  const res = await page.evaluate(() => ({ text: document.getElementById('sling-results-body').textContent, buttons: [...document.querySelectorAll('#sling-results button, #sling-results uf-button')].filter((b) => b.offsetParent).map((b) => b.textContent.trim()), lv: JSON.parse(localStorage.getItem('tandemonium_wallet')).lv.sling }));
  check(/SILVER/.test(res.text) && /🥇 at 900 m · \d+ m to go/.test(res.text) && !/Multiplier/.test(res.text) && !res.buttons.includes('GARAGE') && res.lv === 10, 'DL-04: silver, gold next, no garage; the real garage is untouched', res);
  await h.shot(page, 'dl04-results');
  await page.evaluate(() => window._game._returnToLobby());
  await sleep(800); await levels(page); await sleep(400);
  const rec = () => page.evaluate(() => document.querySelector('.level-card-daily-launch').textContent);
  check(/Best 7\d\d m · 🥈 · 🥇 at 900 m/.test(await rec()), "DL-04: the card shows the day's best and what's next", await rec());

  const warp = await page.evaluate(async () => {
    const T = await import('/js/time-warp.js'); const l = window._game.lobby;
    l._timeWarpUnlocked = () => true; l._buildLevelCards();
    const card = () => document.querySelector('.level-card-daily-launch');
    card().click();
    const k0 = T.playDayKey();
    l._warpPress(true);
    const fwd = { key: T.playDayKey(), picked: l._slingshotPicked, sel: card().classList.contains('selected'), text: card().textContent };
    window.__back = () => { l._warpPress(false); return { key: T.playDayKey(), picked: l._slingshotPicked, text: card().textContent }; };
    return { k0, fwd };
  });
  await sleep(300); await h.shot(page, 'dl05-warp');
  const back = await page.evaluate(() => window.__back());
  check(warp.fwd.key !== warp.k0 && warp.fwd.picked === 'daily' && warp.fwd.sel && /No launch yet/.test(warp.fwd.text) && back.key === warp.k0 && /Best 7/.test(back.text), 'DL-05: a warp moves the Daily Launch and keeps it picked; back to today returns', { warp, back });
  // One date bar above both dailies: a label today, in a warp one big button back; warp forward sits under both.
  await page.evaluate(() => { const l = window._game.lobby; l._timeWarpUnlocked = () => true; l._pendingMode = 'solo'; l._buildLevelCards(); l._showStep(l.levelStep); l._warpPress(true); });
  await sleep(400);
  const bar = () => page.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect();
    const b = r('#btn-warp-back'), d = r('#level-cards [data-level-id="daily"]'), dl = r('.level-card-daily-launch'), f = r('#btn-warp-forward');
    return { text: document.getElementById('btn-warp-back').textContent, w: Math.round(b.width), dw: Math.round(d.width), above: b.height > 0 && b.bottom <= d.top, under: f.top >= dl.bottom, label: document.querySelector('.daily-date-today').offsetHeight };
  });
  const on = await bar();
  await page.evaluate(() => { const f = window._game.lobby._stepFocus; f.focusedEl?.classList.remove(f.focusClass); f.focusedEl = document.querySelector('#level-cards [data-level-id="daily"]'); });
  await pads.tap(0, 'UP'); await sleep(350);
  const up = await page.evaluate(() => window._game.lobby._stepFocus.focused?.id);
  await pads.tap(0, 'A'); await sleep(400);
  const off = await bar();
  const after = await page.evaluate(async () => (await import('/js/time-warp.js')).warpDays());
  check(/1 day ahead.*Back to today/.test(on.text) && Math.abs(on.w - on.dw) < 3 && on.above && on.under && on.label === 0 && up === 'btn-warp-back' && after === 0 && off.w === 0 && off.label > 0, 'DL-05: in a warp the whole bar is the button back; up from Daily Ride and A returns to today', { on, up, after, off });
  await page.close();
}
{
  const page = await h.gamePage({ query: '?demo=1', storage: { tandemonium_tutorial_done: 'smoke' } });
  for (const who of ['local', 'solo']) {
    await page.evaluate((who) => { const l = window._game.lobby; l._pendingMode = who; l._timeWarpUnlocked = () => true; l._buildLevelCards(); l._showStep(l.levelStep); }, who);
    await sleep(600);
    const b = await boxes(page);
    check(b.l && b.s.y === b.l.y && b.d.x === b.l.x && b.g.x === b.s.x && !b.m && !b.l.clip, `DL-06: the demo has the Daily Launch beside Slingshot (${who})`, b);
    check(b.wp && b.wp.x === b.g.x && b.wp.r === b.d.r && b.wp.y >= b.l.b && !b.wp.clip && b.start.b <= b.bar, `DL-07: the demo: the locked warp has the last row (${who})`, b);
    await h.shot(page, 'dl06-demo-' + who);
  }
  await page.evaluate(() => document.querySelector('.level-card-daily-launch').click());
  await clickId(page, 'btn-start-ride');
  await waitState(page, 'slingAim');
  await page.evaluate(() => { const g = window._game; g._slingRun.pull = 1; g._slingGo(); });
  await waitState(page, 'playing');
  await page.evaluate(() => { const g = window._game; g.bike.distanceTraveled = 5.2 + 700; g._endSlingRun('stall'); });
  await waitState(page, 'slingResults'); await sleep(500);
  const r = await page.evaluate(() => ({ daily: !!window._game._slingDaily, text: document.getElementById('sling-results').textContent }));
  check(r.daily && /SILVER/.test(r.text) && /900 m/.test(r.text), 'DL-06: it flies in the demo and gives a medal', r);
  await h.shot(page, 'dl06-demo-results');
  await page.close();
}
const lockedWarp = async (page, pads, name) => {
  const before = await page.evaluate(async () => (await import('/js/time-warp.js')).warpDays());
  const text = await page.evaluate(() => document.getElementById('btn-warp-forward').textContent);
  await page.evaluate(() => { const f = window._game.lobby._stepFocus; f.focusedEl?.classList.remove(f.focusClass); f.focusedEl = document.querySelector('.level-card-daily-launch'); });
  await pads.tap(0, 'DOWN'); await sleep(350);
  const at = await page.evaluate(() => window._game.lobby._stepFocus.focused?.id);
  await pads.tap(0, 'A'); await sleep(2500);
  const open = await page.evaluate(() => ({ open: window._game.lobby.bikeCelebration.isOpen, text: document.getElementById('new-bike-sheet')?.textContent, wish: !!document.getElementById('warp-wishlist') }));
  await h.shot(page, 'dl07-sheet-' + name);
  await pads.tap(0, 'B'); await sleep(600);
  const end = await page.evaluate(async () => ({ open: window._game.lobby.bikeCelebration.isOpen, days: (await import('/js/time-warp.js')).warpDays(), at: window._game.lobby._stepFocus.focused?.id }));
  return { before, text, at, open, end };
};
for (const [name, query] of [['full', ''], ['demo', '?demo=1']]) {
  const page = await h.gamePage({ query, storage: { tandemonium_tutorial_done: 'smoke' }, before: (p) => installFakeGamepads(p, { atBoot: ['xbox'] }) });
  const pads = fakePads(page);
  await sleep(1000); await levels(page); await sleep(800);
  const w = await lockedWarp(page, pads, name);
  const words = name === 'demo' ? /Warp to tomorrow.*Unlocks with the full game’s Time Warp bike/ : /Warp to tomorrow.*Unlocks with the Time Warp bike/;
  check(words.test(w.text) && !/\d/.test(w.text) && w.at === 'btn-warp-forward', `DL-07: ${name}: the button says what unlocks it, and the controller reaches it`, w);
  check(w.open.open && /Time Warp/.test(w.open.text) && w.open.wish === (name === 'demo') && !w.end.open && w.end.days === w.before && w.end.at === 'btn-warp-forward', `DL-07: ${name}: pressing it shows the bike, B closes it, nothing warps`, w);
  await page.close();
}
for (const [name, viewport] of [['tv', { width: 1920, height: 1080 }], ['laptop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844, isMobile: true, hasTouch: true }]]) for (const query of ['', '?demo=1']) {
  const page = await h.gamePage({ viewport, query, storage: { tandemonium_tutorial_done: 'smoke' } });
  await page.evaluate((demo) => { const l = window._game.lobby; l._pendingMode = 'solo'; if (!demo) l._touristAvailable = () => true; l._buildLevelCards(); l._showStep(l.levelStep); }, !!query);
  await sleep(600);
  const b = await boxes(page);
  check(b.wp && !b.wp.clip && b.wp.y >= b.l.b && (query || (b.m.y === b.wp.y && b.m.b === b.wp.b && b.wp.x === b.d.x)) && (name === 'phone' || b.start.b <= b.bar), `DL-07: ${name}${query ? ', demo' : ''}: the locked button is whole and START RIDE is on screen`, b);
  await h.shot(page, `dl07-${name}${query ? '-demo' : ''}`);
  await page.close();
}
check(h.errors.length === 0, 'no page errors', h.errors);
await h.finish();
