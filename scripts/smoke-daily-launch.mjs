#!/usr/bin/env node
// smoke:daily-launch · the Daily Launch card and its garage-free launch (Pete, 2026-12-31).
//   DL-01  Choose Level pairs Grandma's Ride | Daily Ride over Grandma's Launch | Daily Launch, Tutorial and Tourist thin lines, at TV, laptop and phone size
//   DL-02  the controller moves across and down the pairs
//   DL-03  START RIDE goes straight to the slingshot; a full garage flies no farther than an empty one
//   DL-04  the results show the medal and the next one, no garage; the card remembers the day's best
//   DL-05  Time Warp moves the Daily Launch a day and back without changing the pick
//   DL-06  not in the demo or couch co-op, where Slingshot takes the whole row
import { startHarness, sleep, clickId, waitState } from './lib/smoke-harness.mjs';
import { installFakeGamepads, fakePads } from './lib/fake-gamepads.mjs';
const h = await startHarness({ port: 8988, outDir: 'tandemonium-daily-launch' });
const { check } = h;
const maxed = JSON.stringify({ v: 1, coins: 0, earned: 0, lv: { sling: 10, wheels: 10, magnet: 8 }, rebuilds: 0 });
const levels = (page) => page.evaluate(() => { const l = window._game.lobby; l._pendingMode = 'solo'; l._buildLevelCards(); l._showStep(l.levelStep); });
const boxes = (page) => page.evaluate(() => {
  const r = (id) => { const e = document.querySelector(`#level-cards .level-card[data-level-id="${id}"]`); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), r: Math.round(b.right), b: Math.round(b.bottom), clip: [...e.querySelectorAll('*')].some((c) => c.scrollWidth > c.clientWidth + 1 && getComputedStyle(c).display !== 'inline') }; };
  const s = document.getElementById('btn-start-ride').getBoundingClientRect();
  return { t: r('tutorial'), m: r('tourist'), bar: Math.round((document.querySelector('uf-system-bar, #system-bar, .system-bar')?.getBoundingClientRect().top) || innerHeight), g: r('grandma'), d: r('daily'), s: r('slingshot'), l: r('daily-launch'), start: { b: Math.round(s.bottom), y: Math.round(s.y) }, w: innerWidth, h: innerHeight };
});
for (const [name, viewport] of [['tv', { width: 1920, height: 1080 }], ['laptop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844, isMobile: true, hasTouch: true }]]) {
  const page = await h.gamePage({ viewport, storage: { tandemonium_tutorial_done: 'smoke' } });
  await levels(page); await sleep(900);
  const b = await boxes(page);
  check(b.t.x === b.g.x && b.t.r === b.d.r && b.t.b <= b.g.y && b.t.b - b.t.y < (b.g.b - b.g.y) / 2, `DL-01: ${name}: the Tutorial is a thin line above the pairs`, b.t);
  if (name !== 'phone') {   // the fullest it gets: Map Tourist and the warp row
    await page.evaluate(() => { const l = window._game.lobby; l._touristAvailable = () => true; l._timeWarpUnlocked = () => true; l._buildLevelCards(); });
    await sleep(300);
    const f = await boxes(page);
    check(f.start.b <= f.bar && f.m.y >= f.s.b && f.m.x === f.g.x && f.m.r === f.d.r && f.m.b - f.m.y < (f.s.b - f.s.y) / 2 && f.g.y < f.s.y && f.l.x === f.d.x && ![f.g, f.d, f.s, f.l].some((c) => c.clip), `DL-01: ${name}: still fits with Map Tourist and Time Warp`, f);
    await h.shot(page, 'dl01-full-' + name);
    await page.evaluate(() => { const l = window._game.lobby; delete l._touristAvailable; delete l._timeWarpUnlocked; l._buildLevelCards(); });
    await sleep(300);
  }
  const ok = b.g.y === b.d.y && b.s.y === b.l.y && b.s.y >= b.g.b && b.g.x === b.s.x && b.d.x === b.l.x && b.d.x >= b.g.r && b.l.r <= b.w && b.g.x >= 0 && ![b.g, b.d, b.s, b.l].some((c) => c.clip);
  check(ok, `DL-01: ${name}: two pairs, nothing cut off`, b);
  if (name !== 'phone') check(b.start.b <= b.h, `DL-01: ${name}: START RIDE is on screen`, b.start);
  await h.shot(page, 'dl01-' + name);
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
  const coop = await page.evaluate(() => { const l = window._game.lobby; l._pendingMode = 'local'; l._buildLevelCards(); return { sling: !!document.querySelector('#level-cards [data-level-id="slingshot"]'), daily: !!document.querySelector('.level-card-daily-launch') }; });
  check(coop.sling && !coop.daily, 'DL-06: couch co-op has Slingshot, no Daily Launch', coop);
  await page.close();
}
{
  const page = await h.gamePage({ query: '?demo=1', storage: { tandemonium_tutorial_done: 'smoke' } });
  await levels(page); await sleep(600);
  const d = await page.evaluate(() => { const q = (id) => document.querySelector(`#level-cards [data-level-id="${id}"]`); return { daily: !!q('daily-launch'), sling: q('slingshot').getBoundingClientRect().right, tut: q('daily').getBoundingClientRect().right }; });
  check(!d.daily && Math.abs(d.sling - d.tut) < 2, 'DL-06: the demo has no Daily Launch, Slingshot fills its row', d);
  await h.shot(page, 'dl06-demo');
  await page.close();
}
check(h.errors.length === 0, 'no page errors', h.errors);
await h.finish();
