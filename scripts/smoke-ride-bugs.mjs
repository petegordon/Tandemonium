#!/usr/bin/env node
// smoke:ride-bugs · four things that went wrong in real rides.
//   RB-01  #881  the D-pad's ← and → no longer end or restart a ride; both are in the pause menu
//   RB-02  #895  the tutorial ends at its finish line, not 5 m before it
//   RB-03  #895  a bike that went back past the start line still finishes at the line
//   RB-04  #907  Grandma's house is solid: in the ride and in the finish slow motion
//   RB-06         finishing on a phone: no error, and the end screen's buttons ignore a stray tap at first
//   RB-05  #822  a Steam Controller whose motion freezes: the lean eases off, Steam's tilt on the twin pad
//                steers, and the controller's own tilt takes over again when it is back
import { startHarness, sleep, waitState } from './lib/smoke-harness.mjs';
import { installFakeGamepads, fakePads } from './lib/fake-gamepads.mjs';
import { installFakeWebHid, fakeHid, hidDevice, FACE_A } from './lib/fake-webhid.mjs';
import { installFakeSteam } from './lib/fake-steam.mjs';

const h = await startHarness({ port: 8976, outDir: 'tandemonium-ride-bugs' });
const { check } = h;
const DONE = { tandemonium_tutorial_done: 'smoke' };

/** Start a solo ride on a level, past any instructions. */
async function ride(page, id) {
  await page.evaluate((id) => {
    const l = window._game.lobby;
    document.getElementById('btn-solo').click();
    return new Promise((r) => setTimeout(() => { document.querySelector(`#level-cards .level-card[data-level-id="${id}"]`)?.click(); document.getElementById('btn-start-ride').click(); r(!!l); }, 900));
  }, id);
  await waitState(page, 'playing');
}

// (first: the tutorial needs a profile that hasn't done it)
console.log('RB-02 tutorial');
{
  const page = await h.gamePage({});
  await page.evaluate(() => document.getElementById('btn-solo').click());
  await page.waitForFunction(() => document.getElementById('tutorial-intro')?.open, { timeout: 30000 });
  await page.evaluate(() => document.getElementById('btn-tutorial-intro-start').click());
  await waitState(page, 'playing');
  const t = await page.evaluate(async () => {
    const g = window._game, b = g.bike; let at = null, retried = 0;
    const done = g._tutorialComplete.bind(g); g._tutorialComplete = () => { if (at == null) at = b.distanceTraveled; return done(); };
    const retry = g._tutorialPhaseRetry.bind(g); g._tutorialPhaseRetry = (...a) => { retried++; return retry(...a); };
    g._tutTargetPhase = 2; g._tutorialPhase = 2;
    for (const c of g.collectibleManager._items) c.collected = true;
    for (const c of g.obstacleManager._items) { c._hidden = true; c._passEvaluated = true; c._bikeLateralAtPass = -Math.sign(c.lateralOffset); }
    b.resetToDistance(144);
    const hold = setInterval(() => { b.fallen = false; b.lean = 0; b.heading = b.roadPath.getPointAtDistance(b.roadD).heading; b.speed = 3; }, 4);
    const passed = new Promise((r) => { const i = setInterval(() => { if (at != null) { clearInterval(i); r(true); } }, 20); setTimeout(() => r(false), 40000); });
    await passed; clearInterval(hold);
    return { at, retried, line: g.raceManager ? g.raceManager.raceDistance : null };
  });
  check(t.at >= 150 && t.at < 152 && !t.retried, 'RB-02: the tutorial ends as the bike reaches its finish line', t);
  await page.close();
}

console.log('RB-01 D-pad');
{
  const page = await h.gamePage({ storage: DONE, before: (p) => installFakeGamepads(p, { atBoot: ['xbox'] }) });
  const pads = fakePads(page);
  await sleep(800); await pads.tap(0, 'A'); await sleep(600);
  if (await page.evaluate(() => window._game.state !== 'lobby')) throw new Error('left the lobby too soon');
  await ride(page, 'grandma');
  await page.evaluate(() => { const b = window._game.bike; b.resetToDistance(60); window.__r = window._game.raceManager.restartCount; });
  await pads.tap(0, 'LEFT'); await sleep(700);
  await pads.tap(0, 'RIGHT'); await sleep(700);
  const s = await page.evaluate(() => ({ state: window._game.state, d: Math.round(window._game.bike.distanceTraveled), end: !!document.getElementById('btn-pause-end'), restart: !!document.getElementById('btn-pause-restart') }));
  check(s.state === 'playing' && s.d >= 59, 'RB-01: D-pad left and right leave the ride alone', s);
  check(s.end && s.restart, 'RB-01: END RIDE and CHECKPOINT RESTART are in the pause menu', s);

  console.log('RB-03 behind the start line');
  const back = await page.evaluate(() => {
    const g = window._game, b = g.bike, rp = b.roadPath; g.state = 'lobby';   // the game's own loop leaves the bike alone
    const pedal = { crankAngle: 0, braking: false, acceleration: 0, wobble: 0 }, still = { leanInput: 0, gyroActive: false };
    b.fullReset(); let low = 0;
    const go = (turn, v) => { b.fallen = false; b.lean = 0; b.leanVelocity = 0; b.speed = v; b.heading = rp.getPointAtDistance(b.roadD).heading + turn - (turn ? 0 : b._lateralOffset * 0.1); b.update(pedal, still, 1 / 60, true, false); low = Math.max(low, b._behindStart); };
    for (let i = 0; i < 120; i++) go(Math.PI, 2);
    for (let i = 0; i < 20000 && b.distanceTraveled < 250; i++) go(0, 9);
    const f = rp.getPointAtDistance(250);
    return { wentBack: +low.toFixed(1), pastLine: +((b.position.x - f.x) * Math.sin(f.heading) + (b.position.z - f.z) * Math.cos(f.heading)).toFixed(2) };
  });
  check(back.wentBack > 1.5 && back.pastLine > -0.2 && back.pastLine < 1.5, 'RB-03: back past the start, then ridden: it finishes at the line', back);

  console.log('RB-04 the house');
  const house = await page.evaluate(() => {
    const g = window._game, b = g.bike, rp = b.roadPath, pt = rp.getPointAtDistance(250);
    const fx = Math.sin(pt.heading), fz = Math.cos(pt.heading), m = g.world._raceMarkers.find((k) => k.house);
    const inside = () => { const p = g.world.housePush(b); return p ? Math.hypot(p.x, p.z) : 0; };
    const out = [];
    for (const [along, lat, turn, v] of [[-12, 1, 0.5, 9], [-2, 0, 1.4, 6], [9, 3, 2.6, 7], [0, 13, -1.6, 6], [-9, 2, 0.45, 16]]) {
      b.fullReset(); b.roadD = 250 + along; b.distanceTraveled = 200;
      b.position.set(pt.x + fx * along + fz * lat, pt.y, pt.z + fz * along - fx * lat);
      let worst = 0, hit = false;
      for (let i = 0; i < 240; i++) {
        b.fallen = false; b.lean = 0; b.leanVelocity = 0; b.heading = pt.heading + turn; b.speed = v;   // it keeps steering at the house
        b.update({ crankAngle: 0, braking: false, acceleration: 0, wobble: 0 }, { leanInput: 0, gyroActive: false }, 1 / 60, true, false);
        if (inside() > 0) hit = true;
        g._keepOutOfHouse(b, 1 / 60);
        worst = Math.max(worst, inside());
      }
      out.push({ turn, hit, worst: +worst.toFixed(3) });
    }
    b.fullReset(); b.position.set(pt.x, pt.y, pt.z); b.heading = pt.heading;
    return { house: !!m, out, onRoad: inside() };
  });
  check(house.house && house.out.filter((o) => o.hit).length >= 3 && house.out.every((o) => o.worst < 0.05), 'RB-04: steered at the house from every side, the bike never gets in', house.out);
  check(house.onRoad === 0, 'RB-04: crossing the line on the road never touches it', house.onRoad);
  await page.close();
}
{
  const page = await h.gamePage({ storage: DONE });
  await ride(page, 'grandma');
  await page.evaluate(() => {
    const g = window._game, b = g.bike, pt = b.roadPath.getPointAtDistance(250); g.safetyMode = true;
    b.resetToDistance(249.2);
    b.position.x += Math.cos(pt.heading) * 1.2; b.position.z -= Math.sin(pt.heading) * 1.2;
    window.__in = 0; window.__cine = false; window.__hold = setInterval(() => { b.fallen = false; b.lean = 0; b.heading = pt.heading + 0.9; b.speed = Math.max(b.speed, 9); }, 4);
    const draw = () => { const p = g.world.housePush(b); window.__in = Math.max(window.__in, p ? Math.hypot(p.x, p.z) : 0); if (g.state === 'finishCinematic') window.__cine = true; requestAnimationFrame(draw); }; draw();
  });
  await waitState(page, 'victory');
  const v = await page.evaluate(() => { clearInterval(window.__hold); return { cine: window.__cine, in: +window.__in.toFixed(2) }; });
  check(v.cine && v.in < 0.6, 'RB-04: aimed at the house through the finish slow motion, it stays outside', v);
  await h.shot(page, 'rb04-finish');
  await page.close();
}

console.log('RB-06 finish on a phone');
{
  const before = h.errors.length;
  const page = await h.gamePage({ storage: DONE, viewport: { width: 390, height: 844, isMobile: true, hasTouch: true }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  await page.evaluate(() => { const g = window._game; g.lobby.selectedLevel = g.lobby.selectedLevel || { id: 'grandma' }; g._showVictory(false); });
  await sleep(150);
  const guard = await page.evaluate(() => getComputedStyle(document.getElementById('victory-sheet')).pointerEvents);
  await sleep(2200);
  const open = await page.evaluate(() => getComputedStyle(document.getElementById('victory-sheet')).pointerEvents);
  check(h.errors.length === before && guard === 'none' && open !== 'none', 'RB-06: the end screen opens without an error; its buttons wake after a moment', { errors: h.errors.slice(before), guard, open });
  await page.close();
}

console.log('RB-05 frozen motion');
{
  const page = await h.gamePage({ storage: DONE, before: async (p) => {
    await installFakeWebHid(p, [hidDevice.steamPuck('body'), hidDevice.puckIdleSibling('idle')]);
    await installFakeGamepads(p);
    await installFakeSteam(p, { xinput: [{ index: 0, handle: '100', type: '14' }] });
  } });
  const pads = fakePads(page), hid = fakeHid(page);
  await hid.roll('body', 0);
  const twin = await pads.plug('xbox');
  await sleep(2500);
  for (let i = 0; i < 4; i++) {   // one press, seen on the body and on its twin
    await page.evaluate((o, m, t) => { window.__fakeHid.hold('body', o, m, true); window.__fakePads.hold(t, 'A', true); }, FACE_A.steam.offset, FACE_A.steam.mask, twin);
    await sleep(350);
    await page.evaluate((o, m, t) => { window.__fakeHid.hold('body', o, m, false); window.__fakePads.hold(t, 'A', false); }, FACE_A.steam.offset, FACE_A.steam.mask, twin);
    await sleep(700);
    if (await page.evaluate(() => window._game.input.gyroConnected)) break;
  }
  await page.waitForFunction(() => window._game.input.gyroConnected && !window._game.input._slot.fusion.calibrating, { timeout: 30000 }).catch(() => {});
  await sleep(1500);
  const read = () => page.evaluate(() => { const i = window._game.input; i.suppressGamepadLean = true; i.motionEnabled = true; i.bikeSpeed = 0; i.pollGamepad();
    return { motion: +i.getMotionLean().toFixed(3), stick: +i.getGamepadLean().toFixed(3), frozen: i.motionFrozen, twin: i.steamRumbleTarget()?.padIndex ?? null, bias: Math.abs(i._slot?.fusion?.bias.x || 0) + Math.abs(i._slot?.fusion?.bias.z || 0) }; });
  // A real controller sends 250 reports a second; this page's timer manages a fraction of that.
  const stream = async () => { for (let i = 0; i < 5; i++) { await page.evaluate(() => { for (let k = 0; k < 5; k++) window.__fakeHid.hold('body', 52, 0, false); }); await sleep(20); } };
  const until = async (pred, ms = 20000) => { let s; for (const t0 = Date.now(); ;) { s = await read(); if (pred(s) || Date.now() - t0 > ms) return s; await stream(); } };
  await hid.roll('body', 35);
  let s = await until((x) => Math.abs(x.motion) > 0.04);
  const way = Math.sign(s.motion);
  check(!s.frozen && Math.abs(s.motion) > 0.04 && s.stick === 0 && s.twin === twin, 'RB-05: tilted, the controller steers by its own motion (the twin stick is ignored)', s);
  await pads.stick(twin, 'LX', -0.9);
  await hid.freezeMotion('body', true);
  s = await until((x) => x.frozen && Math.abs(x.motion) < 0.01);
  check(s.frozen && Math.abs(s.motion) < 0.01, 'RB-05: motion froze while tilted: the lean eases to level instead of sticking', s);
  check(s.stick < -0.3, "RB-05: Steam's tilt on the twin pad steers meanwhile", s);
  const told = () => page.evaluate(async () => { const g = window._game, a = await import('/js/analytics.js'); void a; g._reportFrozenMotion(); return { n: g._freezesTold || 0, since: g.input._frozenSince || 0 }; });
  let t = await told();
  check(t.n === 1 && t.since > 0, 'RB-05: the freeze is reported, once', t);
  const bias = s.bias;
  await page.evaluate(() => window._game.input.calibrateGyro());   // what a ride start does
  await sleep(1500);
  await hid.roll('body', -35);
  await hid.freezeMotion('body', false);
  s = await until((x) => !x.frozen && Math.sign(x.motion) === -way && Math.abs(x.motion) > 0.04);
  check(!s.frozen && Math.sign(s.motion) === -way && Math.abs(s.motion) > 0.04 && s.stick === 0, 'RB-05: motion is back: the controller steers again, from how it is held now', s);
  t = await told();
  check(t.n === 1 && t.since === 0, 'RB-05: and its end', t);
  check(s.bias < bias + 20, 'RB-05: a calibration during the freeze learned nothing from it', { before: bias, after: s.bias });
  await page.close();
}
check(h.errors.length === 0, 'no page errors', h.errors);
await h.finish();
