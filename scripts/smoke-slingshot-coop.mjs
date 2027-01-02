#!/usr/bin/env node
// smoke:slingshot-coop · #931 couch co-op Slingshot, two fake pads through the real menus.
//   SC-01  the co-op level list offers Slingshot; START RIDE opens the garage with both seats kept
//   SC-02  both sticks pull; one player alone cannot launch
//   SC-03  letting go launches one tandem; both leans steer it and move their own goose
//   SC-10  #937 · two full bands: each follows its own player, the tandem sits midway, the first to let go is
//          frozen while the other still aims, and after a second it launches by itself
//   SC-11  a round stick held down-and-aside takes either player's band all the way back and all the way over
//   SC-04  the results say how the release went and bank the pair's best, not the solo one
//   SC-05  Player 2's A launches again
//   SC-06  Player 2's controller dropping pauses the aim
//   SC-07  leaving through the lobby clears co-op; solo Slingshot is solo again
//   SC-08  the demo has two-player Slingshot too, up to its stage 3, without the Daily Launch
//   SC-09  the Daily Launch in co-op: the fixed slingshot, medals, and the pair's own best of the day
import { startHarness, sleep, clickId, waitState } from './lib/smoke-harness.mjs';
import { installFakeGamepads, fakePads } from './lib/fake-gamepads.mjs';

const h = await startHarness({ port: 8987, outDir: 'tandemonium-slingshot-coop' });
const { check } = h;

async function coopLevels(query, extra = {}) {
  const page = await h.gamePage({ query, storage: { tandemonium_tutorial_done: 'smoke', ...extra }, before: (p) => installFakeGamepads(p, { atBoot: ['xbox'] }) });
  await sleep(1200);
  const pads = fakePads(page);
  await page.evaluate(() => {
    const l = window._game.lobby;
    document.getElementById('room-code-display').textContent = 'TNDM-LOCL';
    l._pendingMode = 'multiplayer'; l._roomRole = 'captain';
    l._showStep(l.hostStep); l._refreshHostNext();
  });
  await sleep(500);
  const p2 = await pads.plug('xbox');
  await sleep(600);
  await pads.tap(p2, 'A');
  await sleep(900);
  await clickId(page, 'btn-host-local-next');
  await sleep(800);
  return { page, pads, p2 };
}
const hasCard = (page) => page.evaluate(() => !!document.querySelector('#level-cards .level-card-slingshot'));
const st = (page) => page.evaluate(() => { const g = window._game, r = g._slingRun || {}; return { state: g.state, mode: g.mode, p2: !!g.inputP2, pull: r.pull, side: r.side, speed: g.bike.speed, duo: r.duo || null, dropped: !!g._drop }; });

const { page, pads, p2 } = await coopLevels();
check(await hasCard(page), 'SC-01: Slingshot is in the couch co-op level list');
await page.evaluate(() => document.querySelector('#level-cards .level-card-slingshot').click());
await clickId(page, 'btn-start-ride');
await waitState(page, 'slingGarage');
let s = await st(page);
check(s.mode === 'local' && s.p2, 'SC-01: the garage opens with both players seated', s);
check(await page.evaluate(() => !/DAILY LAUNCH/i.test(document.getElementById('sling-garage').textContent)), 'SC-01: no Daily Launch in co-op');
await page.evaluate(() => Array.from(document.querySelectorAll('#sling-garage button, #sling-garage uf-button')).find((b) => /launch/i.test(b.textContent)).click());
await waitState(page, 'slingAim');
await sleep(800);
await h.shot(page, 'sc01-aim');

await pads.stick(0, 'LY', 1);
await page.waitForFunction(() => window._game._slingRun.pull > 0.4, { timeout: 30000 });
s = await st(page);
check(Math.abs(s.pull - 0.5) < 0.03 && Math.abs(s.side) < 0.05, 'SC-02: Player 1 alone is half the power, straight', s);
await pads.stick(0, 'LY', 0);
await page.waitForFunction(() => window._game._slingRun.pull === 0, { timeout: 30000 });
await sleep(900);
s = await st(page);
check(s.state === 'slingAim' && !s.duo, 'SC-02: one player letting go alone does not launch', s);

// SC-10 · two bands. Player 1 pulls left, Player 2 right and less.
const bands = () => page.evaluate(() => {
  const g = window._game, r = g._slingRig, right = r._ridersRight, c = r._center;
  const across = (v) => (v.x - c.x) * right.x + (v.z - c.z) * right.z, back = (v) => -((v.x - c.x) * r._fwd.x + (v.z - c.z) * r._fwd.z);
  return { red: r.bands.some((b) => b.visible) || r.pouch.visible, grips: r.duo.map((b) => ({ across: +(across(b.at) - b.apart).toFixed(2), seen: +across(b.at).toFixed(2), back: +back(b.at).toFixed(2), color: b.mat.color.getHexString(), halves: b.halves.length })),
    bike: +across(g.bike.position).toFixed(2), state: g.state, side: g._slingRun.side, pull: g._slingRun.pull, hint: document.querySelector('.sling-duo-hint').textContent,
    set: [...document.querySelectorAll('.sling-duo-side')].map((x) => x.classList.contains('released')), timer: document.querySelector('.sling-duo-timer').classList.contains('on') };
});
// SC-11 · both sticks at the rim of their circle, down and aside; then the other way round.
for (const [name, one] of [['apart', -1], ['crossed', 1]]) {
  const r = Math.SQRT1_2;
  await pads.stick(0, 'LY', r); await pads.stick(p2, 'LY', r); await pads.stick(0, 'LX', one * r); await pads.stick(p2, 'LX', -one * r);
  await sleep(900);
  const w = await bands();
  await h.shot(page, 'sc11-' + name);
  check(w.grips.every((g, i) => Math.abs(g.seen - (i ? -one : one) * 1.4) < 0.03 && Math.abs(g.back - w.grips[0].back) < 0.03) && w.pull > 0.99, 'SC-11: both bands all the way back and all the way over (' + name + ')', w);
}
// …and each player alone reaches exactly as far left as right, on screen. (Nobody's stick goes home here: that would be letting go.)
for (const [who, other] of [[0, p2], [p2, 0]]) {
  const seen = [], r = Math.SQRT1_2;
  await pads.stick(other, 'LY', 1); await pads.stick(other, 'LX', 0);
  for (const dir of [-1, 1]) {
    await pads.stick(who, 'LY', r); await pads.stick(who, 'LX', dir * r);
    await sleep(600);
    seen.push((await bands()).grips[who === 0 ? 0 : 1].seen);
  }
  check(Math.abs(seen[0] + 1.4) < 0.03 && Math.abs(seen[1] - 1.4) < 0.03, `SC-11: Player ${who === 0 ? 1 : 2} reaches as far left as right`, seen);
}
await pads.stick(0, 'LY', 1); await pads.stick(0, 'LX', -0.9); await pads.stick(p2, 'LY', 0.55); await pads.stick(p2, 'LX', 0.9);
await sleep(1200);
let b = await bands();
await h.shot(page, 'sc10-two-bands');
check(!b.red && b.grips.every((x) => x.halves === 2) && b.grips[0].color !== b.grips[1].color, 'SC-10: each player has a whole band, fork to fork, in their own colour', b);
check(b.grips[0].across < -0.5 && b.grips[1].across > 0.2 && b.grips[0].back > b.grips[1].back + 0.5, 'SC-10: each band follows its own player (pull and aim)', b.grips);
check(Math.abs(b.bike - (b.grips[0].across + b.grips[1].across) / 2) < 0.06, 'SC-10: the tandem sits midway between the two', b);
// Player 1 lets go: frozen. Hold the clock so the slow headless frames can look around inside the second.
await page.evaluate(() => { const real = performance.now.bind(performance); window.__now = null; performance.now = () => (window.__now == null ? real() : window.__now); window.__now = real(); });
await pads.stick(0, 'LY', 0); await pads.stick(0, 'LX', 0);
await page.waitForFunction(() => document.querySelector('.sling-duo-timer').classList.contains('on'), { timeout: 30000 }).catch(() => {});
await pads.stick(p2, 'LY', 1); await pads.stick(p2, 'LX', 0);
await sleep(900);
const f = await bands();
await h.shot(page, 'sc10-frozen');
check(f.state === 'slingAim' && f.set[0] && !f.set[1] && f.timer && /Player 2: let go/.test(f.hint), 'SC-10: Player 1 let go first: their band is SET, and Player 2 is told to let go', f);
check(Math.abs(f.grips[0].across - b.grips[0].across) < 0.05 && Math.abs(f.grips[0].back - b.grips[0].back) < 0.05 && f.grips[1].back > b.grips[1].back + 0.5, 'SC-10: the set band stays put; Player 2 can still pull and aim', { before: b.grips, after: f.grips });
await page.evaluate(() => { window.__now += 1001; });
await waitState(page, 'playing');
const forced = await st(page);
check(forced.duo && forced.duo.forced && forced.duo.late === 2 && Math.abs(forced.duo.pull - f.pull) < 0.03 && Math.abs(forced.duo.side - f.side) < 0.05, 'SC-10: after a second it launches by itself, with the average of the two', forced);
await page.evaluate(() => { window.__now = null; });
await pads.stick(p2, 'LY', 0);
await page.evaluate(() => window._game._armSlingRun && (window._game._endSlingRun('stall')));
await waitState(page, 'slingResults'); await sleep(1800);
await pads.tap(p2, 'A'); await waitState(page, 'slingAim'); await sleep(600);

await pads.stick(0, 'LY', 1); await pads.stick(p2, 'LY', 1);
await page.waitForFunction(() => window._game._slingRun.pull > 0.95, { timeout: 30000 });
await h.shot(page, 'sc03-pulled');
// Freeze the ride's clock-independent part: hold the bike at speed while the leans are read.
await pads.stick(0, 'LY', 0); await pads.stick(p2, 'LY', 0);
await waitState(page, 'playing');
s = await st(page);
check(s.duo && s.duo.pull > 0.95 && s.speed > 5, 'SC-03: both let go: one tandem launches', s);
const leans = async (a, b) => {
  await pads.stick(0, 'LX', a); await pads.stick(p2, 'LX', b); await sleep(700);
  return page.evaluate(() => ({ state: window._game.state, merged: window._game._slingLean, cap: window._game.bike._captainLeanTarget, sto: window._game.bike._stokerLeanTarget }));
};
await page.evaluate(() => { const b = window._game.bike; window.__hold = setInterval(() => { if (!b.fallen) b.speed = 6; b.lean = 0; b.leanVelocity = 0; }, 20); });
let l = await leans(0, 0.9);
check(l.sto > 0.2 && Math.abs(l.cap) < 0.05 && l.merged > 0.1, "SC-03: Player 2's lean steers and moves the back goose only", l);
l = await leans(0.9, -0.9);
check(Math.abs(l.merged) < 0.1 && l.cap > 0.2 && l.sto < -0.2, 'SC-03: opposite leans cancel; each goose follows its own player', l);
await leans(0, 0);
await h.shot(page, 'sc03-flight');

await page.evaluate(() => { clearInterval(window.__hold); window._game._endSlingRun('stall'); });
await waitState(page, 'slingResults');
await sleep(500);
const res = await page.evaluate(() => ({ line: document.querySelector('.sling-duo-line')?.textContent, pair: JSON.parse(localStorage.getItem('tandemonium_sling_pair')), solo: JSON.parse(localStorage.getItem('tandemonium_slingshot')).best }));
check(/together|let it fly|held on/.test(res.line || '') && res.pair.runs === 2 && res.pair.best > 0 && res.solo === 0, "SC-04: the results explain the release; the pair's best is banked, the solo best is untouched", res);
await h.shot(page, 'sc04-results');
await sleep(1500);
await pads.tap(p2, 'A');
await waitState(page, 'slingAim');
s = await st(page);
check(s.mode === 'local' && s.p2, "SC-05: Player 2's A launches again, still two players", s);

await pads.unplug(p2);
await page.waitForFunction(() => !!window._game._drop, { timeout: 30000 }).catch(() => {});
s = await st(page);
check(s.dropped && s.state === 'slingAim', "SC-06: Player 2's controller dropping pauses the aim", s);
await h.shot(page, 'sc06-dropped');

await page.evaluate(() => window._game._returnToLobby());
await sleep(1000);
const after = await page.evaluate(() => ({ mode: window._game.mode, p2: !!window._game.inputP2, sling: !!window._game.isSlingshot, duo: !document.getElementById('sling-duo').hidden, body: document.body.className }));
check(after.mode === 'solo' && !after.p2 && !after.sling && !after.duo && !/sling-mode|mode-local/.test(after.body), 'SC-07: the lobby clears co-op', after);
await page.close();

{
  const d = await coopLevels('', { tandemonium_wallet: JSON.stringify({ v: 1, coins: 0, earned: 0, lv: { sling: 10, wheels: 10, magnet: 8 }, rebuilds: 0 }) });
  await d.page.evaluate(() => document.querySelector('#level-cards .level-card-daily-launch').click());
  await clickId(d.page, 'btn-start-ride');
  await waitState(d.page, 'slingAim'); await sleep(600);
  const a = await d.page.evaluate(() => ({ mode: window._game.mode, p2: !!window._game.inputP2, daily: !!window._game._slingDaily, max: window._game._slingStats.launchMax, bars: !document.getElementById('sling-duo').hidden, garage: document.getElementById('sling-garage').classList.contains('visible') }));
  check(a.mode === 'local' && a.p2 && a.daily && a.max === 20 && a.bars && !a.garage, 'SC-09: START RIDE goes straight to the two-player Daily Launch with the fixed slingshot', a);
  await d.pads.stick(0, 'LY', 1); await d.pads.stick(d.p2, 'LY', 1);
  await d.page.waitForFunction(() => window._game._slingRun.pull > 0.95, { timeout: 30000 });
  await d.pads.stick(0, 'LY', 0); await d.pads.stick(d.p2, 'LY', 0);
  await waitState(d.page, 'playing');
  await d.page.evaluate(() => { const g = window._game; g.bike.distanceTraveled = 5.2 + 700; g._endSlingRun('stall'); });
  await waitState(d.page, 'slingResults'); await sleep(500);
  const r = await d.page.evaluate(() => ({ text: document.getElementById('sling-results-body').textContent, pair: JSON.parse(localStorage.getItem('tandemonium_sling_pair')), solo: JSON.parse(localStorage.getItem('tandemonium_slingshot') || '{}').daily }));
  check(/SILVER/.test(r.text) && /PAIR'S BEST TODAY/.test(r.text) && r.pair.daily.best >= 700 && r.pair.best < 100 && !r.solo, "SC-09: silver; the pair's day is its own, the solo day untouched", r);
  await h.shot(d.page, 'sc09-results');
  await sleep(1500); await d.pads.tap(d.p2, 'A'); await waitState(d.page, 'slingAim');
  check(await d.page.evaluate(() => !!window._game._slingDaily && window._game.mode === 'local'), "SC-09: Player 2's A flies the day again");
  await d.page.close();
}
{
  const demo = await coopLevels('?demo=1');
  check(await hasCard(demo.page), "SC-08: the demo's co-op list has Slingshot");
  check(await demo.page.evaluate(() => !document.querySelector('#level-cards .level-card-daily-launch')), 'SC-08: the Daily Launch stays in the full game');
  await h.shot(demo.page, 'sc08-demo-list');
  await demo.page.evaluate(() => document.querySelector('#level-cards .level-card-slingshot').click());
  await clickId(demo.page, 'btn-start-ride');
  await waitState(demo.page, 'slingGarage');
  await demo.page.evaluate(() => Array.from(document.querySelectorAll('#sling-garage button, #sling-garage uf-button')).find((b) => /launch/i.test(b.textContent)).click());
  await waitState(demo.page, 'slingAim'); await sleep(600);
  await demo.pads.stick(0, 'LY', 1); await demo.pads.stick(demo.p2, 'LY', 1);
  await demo.page.waitForFunction(() => window._game._slingRun.pull > 0.95, { timeout: 30000 });
  await demo.pads.stick(0, 'LY', 0); await demo.pads.stick(demo.p2, 'LY', 0);
  await waitState(demo.page, 'playing');
  const d = await st(demo.page);
  const cap = await demo.page.evaluate(() => JSON.stringify(window._game._slingLock(4)));
  check(d.mode === 'local' && d.p2 && d.duo && d.duo.pull > 0.95 && /demo/i.test(cap), 'SC-08: two players launch one tandem in the demo', { d, cap });
  await demo.page.close();
}
check(h.errors.length === 0, 'no page errors', h.errors);
await h.finish();
