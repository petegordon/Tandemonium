#!/usr/bin/env node
// smoke:phone-coop · the phone controller next to a gamepad (docs/test-script.md
// PR-06, MC-15, MC-15b; #908).
//
//   MC-15b #908 · Player 1's phone (the first page's QR) holds place P1: a pad's
//          press binds the next place (P2) and never Player 1, Player 1 is still
//          driven by the phone alone (no pad merged into its menu pad), and the
//          press does not act on the menu.
//   PR-06  "Disconnect" (Disconnect phone) lets the phone go: the game stops
//          reading it, place P1 is free, and the phone page is told the game has
//          left. With a pad as P1, B and Start on the pad close the QR panel the
//          first page opens (a pad has no Escape key).
//   MC-15  #908 · with a pad on Player 1, a phone that scans the first page's QR
//          joins as the next player (Phone 2, an Available phone controller)
//          instead of sharing Player 1: it does not pedal Player 1. Phones as
//          Player 2..4 on the co-op and versus screens: smoke:phone-multi.
//
// Real pad relay under `wrangler dev` (port 8793), the game on the shared
// harness (port 8984) with no pad at boot (a fake Xbox pad is plugged in
// later), each phone page in its own browser (a background tab would be
// throttled).
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { startHarness, sleep, clickId } from './lib/smoke-harness.mjs';
import { installFakeGamepads, fakePads } from './lib/fake-gamepads.mjs';

const ROOT = process.cwd();
const require = createRequire(ROOT + '/package.json');
const puppeteer = require('puppeteer');
const RELAY_PORT = 8793;
const RELAY = `ws://127.0.0.1:${RELAY_PORT}`;

// ── pad relay under wrangler dev ──
const wrangler = spawn(`npx wrangler dev --config worker/wrangler-pad.toml --port ${RELAY_PORT} --ip 127.0.0.1 --persist-to "${path.join(os.tmpdir(), 'tandemonium-smoke-phone-coop')}" --show-interactive-dev-session=false`,
  { cwd: ROOT, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
let wlog = '';
wrangler.stdout.on('data', (d) => { wlog += d; });
wrangler.stderr.on('data', (d) => { wlog += d; });
const killWrangler = () => {
  try {
    if (process.platform === 'win32') execSync(`taskkill /pid ${wrangler.pid} /T /F`, { stdio: 'ignore' });
    else wrangler.kill('SIGTERM');
  } catch { /* gone */ }
};
process.on('exit', killWrangler);
let up = false;
for (let i = 0; i < 120 && !up; i++) {
  try { up = (await fetch(`http://127.0.0.1:${RELAY_PORT}/`)).ok; } catch { /* not yet */ }
  if (!up) await sleep(500);
}
if (!up) { console.log(wlog.slice(-2000)); killWrangler(); throw new Error('pad relay did not start'); }

const h = await startHarness({ port: 8984 });
const { check } = h;
/** @type {any[]} */
const phoneBrowsers = [];

try {
  const game = await h.gamePage({
    viewport: { width: 960, height: 600 },
    storage: { tandemonium_tutorial_done: 'smoke' },
    query: `?padRelay=${encodeURIComponent(RELAY)}`,
    before: (p) => installFakeGamepads(p, { atBoot: [] }),
  });
  const pads = fakePads(game);
  await game.waitForFunction(() => !!window.__phonePad && !!window.__phonePool && !!window.__controllerManager, { timeout: 30000 });
  const panelOpen = (id) => game.evaluate((i) => document.getElementById(i).classList.contains('open'), id);
  const step = () => game.evaluate(() => document.getElementById('lobby-flow').current);
  /** Where each controller is: 'P1:phone', 'P2:gamepad' … */
  const places = () => game.evaluate(() => window.__controllerManager.playerControllerSlots
    .map((s) => s.id + ':' + (s.controller ? s.controller.kind : '?')).sort());
  /** Open a phone page at `link` in its own browser and press Connect. */
  const openPhone = async (link) => {
    const b = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--mute-audio'] });
    phoneBrowsers.push(b);
    const phone = await b.newPage();
    await phone.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: false });
    // The harness serves index.html only for "/", so name the phone page's file.
    await phone.goto(link.replace('/phone/?', '/phone/index.html?'), { waitUntil: 'domcontentloaded' });
    // Stand-in sensors for the phone page.
    await phone.evaluate(() => {
      window.__tilt = 0;
      setInterval(() => { const e = new Event('deviceorientation'); Object.assign(e, { alpha: 0, beta: 5, gamma: window.__tilt }); window.dispatchEvent(e); }, 16);
    });
    await phone.click('#btn-connect');
    return phone;
  };
  /** Hold a phone's left pedal; poll the game's `read` until `ok` (up to 4 s). */
  const whilePhoneHolds = async (phone, read, ok) => {
    await phone.mouse.move(150, 250); await phone.mouse.down();
    let v;
    for (const t0 = Date.now(); Date.now() - t0 < 4000;) { v = await game.evaluate(read); if (ok(v)) break; await sleep(150); }
    await phone.mouse.up();
    return v;
  };

  // ── Player 1's phone, with nobody on Player 1 ──
  await clickId(game, 'btn-mode-phone');
  await game.waitForFunction(() => window.__phonePad.status === 'waiting' && !!window.__phonePad.link, { timeout: 60000 });
  const phone1 = await openPhone(await game.evaluate(() => window.__phonePad.link));
  await game.waitForFunction(() => window.__phonePad.status === 'connected', { timeout: 60000 });
  await game.waitForFunction(() => !document.getElementById('phone-pad-panel').classList.contains('open'), { timeout: 10000 }).catch(() => {});
  check(JSON.stringify(await places()) === JSON.stringify(['P1:phone']), 'MC-15b: Player 1\'s phone is a phone controller bound in place P1', await places());

  // ── MC-15b (#908): a pad's press never takes Player 1 from the phone ──
  console.log('MC-15b phone on P1 + pad press');
  const i = await pads.plug('dualsense');
  await sleep(800);
  await pads.tap(i, 'A');
  await sleep(1500);
  const after = await game.evaluate(() => {
    const g = window._game;
    const saved = g.input._phoneNav;
    g.input._phoneNav = 2;   // the phone holding DOWN
    const gp = g.input.getGamepadState();
    g.input._phoneNav = saved;
    return { p1Pad: g.input.gamepadIndex, id: gp && gp.id, padButtonsOnP1: gp ? gp.buttons.filter((b) => b.pressed).length : -1 };
  });
  check(JSON.stringify(await places()) === JSON.stringify(['P1:phone', 'P2:gamepad']), 'MC-15b: the pad\'s press bound the next place (P2), not Player 1', await places());
  check(after.p1Pad === null && after.id === 'Phone controller' && after.padButtonsOnP1 === 1, 'MC-15b: Player 1 is driven by the phone alone (nothing of the pad merged in)', after);
  check(await step() === 'lobby-mode', 'MC-15b: the pad\'s press did not act on Player 1\'s menu', await step());
  const p1Left = await whilePhoneHolds(phone1, () => window._game.input.isPressed('ArrowLeft'), (v) => v === true);
  check(p1Left === true, 'MC-15b: the phone still pedals Player 1', p1Left);

  // ── PR-06: "Disconnect" lets the phone go ──
  console.log('PR-06 stop using phone');
  await clickId(game, 'btn-mode-phone');
  await game.waitForFunction(() => document.getElementById('phone-pad-panel').classList.contains('open'), { timeout: 15000 }).catch(() => {});
  await clickId(game, 'btn-ppp-stop');
  await game.waitForFunction(() => window.__phonePad.status !== 'connected', { timeout: 30000 }).catch(() => {});
  const g = await game.evaluate(() => ({ status: window.__phonePad.status, panel: document.getElementById('phone-pad-panel').classList.contains('open'), phoneMenu: !!window._game.input._phoneMenu, phoneTilt: !!window._game.input._phoneTilt, phones: window.__controllerManager.phoneControllers().length }));
  check(g.status !== 'connected' && !g.panel && !g.phoneMenu && !g.phoneTilt && g.phones === 0, 'PR-06: "Disconnect" closes the panel, the game stops reading the phone and its phone controller goes', g);
  check(JSON.stringify(await places()) === JSON.stringify(['P2:gamepad']), 'PR-06: place P1 is free again', await places());
  // The phone page hears that the game left.
  await phone1.waitForFunction(() => !window.__pad.hostHere, { timeout: 10000 }).catch(() => {});
  const ph = await phone1.evaluate(() => ({ host: window.__pad.hostHere, gone: !!window.__pad.closedForGood, status: document.getElementById('status')?.textContent || '' }));
  check(!ph.host, 'PR-06: the phone page shows the game has let it go', ph);
  const gone = await whilePhoneHolds(phone1, () => window._game.input.isPressed('ArrowLeft'), () => false);
  check(gone === false, 'PR-06: the phone no longer pedals the game', gone);
  await phone1.close();

  // ── a pad on Player 1: unplug and plug it back, its press takes the first free place ──
  await pads.unplug(i);
  await sleep(800);
  await game.evaluate(() => { const m = window.__controllerManager; for (const s of m.playerControllerSlots) m.unbindPlayerControllerSlot(s, { reason: 'game' }); });
  await pads.replug(i);
  await sleep(500);
  await pads.tap(i, 'A');
  await game.waitForFunction(() => window.__controllerManager.playerControllerSlots.some((s) => s.id === 'P1'), { timeout: 15000 }).catch(() => {});
  // The press may have acted on the menu: back to the first page.
  if (await step() !== 'lobby-mode') { await game.evaluate(() => window._game.lobby._showStep(window._game.lobby.modeStep)); await sleep(500); }
  check(JSON.stringify(await places()) === JSON.stringify(['P1:gamepad']), 'a pad is Player 1', await places());

  // ── PR-06: B and Start close the QR panel; the menu under it stays put ──
  // With a pad on Player 1 the first page's button opens the join QR (#908).
  console.log('PR-06 pad closes the panel');
  for (const b of ['B', 'START']) {
    await clickId(game, 'btn-mode-phone');
    await game.waitForFunction(() => document.getElementById('phone-pool-panel').classList.contains('open'), { timeout: 15000 }).catch(() => {});
    const opened = await panelOpen('phone-pool-panel');
    const p1Panel = await panelOpen('phone-pad-panel');
    await sleep(300);   // the panel ignores whatever was held as it opened; give it a poll
    await pads.hold(i, b, true);
    await game.waitForFunction(() => !document.getElementById('phone-pool-panel').classList.contains('open'), { timeout: 15000 }).catch(() => {});
    await pads.hold(i, b, false);
    const r = { opened, p1Panel, closed: !(await panelOpen('phone-pool-panel')), step: await step() };
    check(r.opened && !r.p1Panel && r.closed, `PR-06: with a pad on Player 1 the button opens the join QR; ${b} on the pad closes it`, r);
    check(r.step === 'lobby-mode', `PR-06: ${b} doesn't also act on the menu underneath`, r.step);
  }

  // ── MC-15 (#908): with a pad on Player 1, the first page's QR seats the phone as the next player ──
  console.log('MC-15 pad on P1 + phone scan');
  await clickId(game, 'btn-mode-phone');
  const link = await game.waitForFunction(() => {
    const l = window.__phonePool.pool.joinLink();
    return l && document.getElementById('ppool-qr').dataset.link === l ? l : null;
  }, { timeout: 60000 }).then((x) => x.jsonValue()).catch(() => null);
  check(!!link && !/phoneControllers=1/.test(link), 'MC-15: the QR is the join QR, without Player 1\'s phone controller', link);
  const phone2 = await openPhone(link);
  await game.waitForFunction(() => !!window.__phonePool.pool.entries.get(2)?.present, { timeout: 60000 }).catch(() => {});
  const joined = await game.evaluate(() => {
    const e = window.__phonePool.pool.entries.get(2);
    const m = window.__controllerManager;
    return { present: !!e?.present, kind: e?.controller?.kind, available: !!e?.controller?.available,
      bound: !!(e?.controller && m.playerControllerSlotOf(e.controller)), p1Phone: window.__phonePad.status,
      status: document.getElementById('ppool-status').textContent };
  });
  check(joined.present && joined.kind === 'phone' && joined.available && !joined.bound, 'MC-15: the phone joins as Phone 2, an Available phone controller (not on Player 1)', joined);
  check(joined.p1Phone !== 'connected', 'MC-15: Player 1\'s phone controller is not taken', joined);
  const shared = await whilePhoneHolds(phone2, () => window._game.input.isPressed('ArrowLeft'), () => false);
  check(shared === false, 'MC-15: the phone does not pedal Player 1', shared);
  check(JSON.stringify(await places()) === JSON.stringify(['P1:gamepad']), 'MC-15: the pad is still Player 1', await places());
  await clickId(game, 'btn-ppool-done');
} catch (e) {
  check(false, 'crashed: ' + (e && e.message));
}

for (const b of phoneBrowsers) await b.close().catch(() => {});
killWrangler();
check(h.errors.length === 0, 'no page errors', h.errors);
await h.finish();
