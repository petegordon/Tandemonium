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
//   MC-15c #909 · Player 1's phone away PHONE_ONE_PROMPT_MS (10 s): nothing changes
//          before (no prompt at 9 s; mid-ride the disconnect pause and the phone's
//          QR as before), then the panel asks for a phone or a controller (by
//          11 s). The phone coming back ends it and keeps Player 1. Instead, a
//          controller's press (a fresh pad, or Player 2's pad) takes Player 1: the
//          phone's slot is unbound and P2 is free. In the lobby and mid-ride.
//          Screenshots of the prompt at TV and phone size.
//   MC-15  #908 · with a pad on Player 1, a phone that scans the first page's QR
//          joins as the next player (Phone 2, an Available phone controller)
//          instead of sharing Player 1: it does not pedal Player 1. Phones as
//          Player 2..4 on the co-op and versus screens: smoke:phone-multi.
//   MC-15d lab #196 · a phone controller's Become host: it is the host and Player 1. When it
//          drops and a pad's A takes Player 1, it gives Player 1 back: back, it is a free
//          phone (a join candidate, its own name) and does not pedal Player 1.
//   MC-15e lab #196 · co-op ride, a phone as Player 2: one take-over path (Become host;
//          no separate take-over button); its tap ends the ride to the lobby as a pad's
//          confirm does, the phone is Player 1 and pedals it, Player 2's seat is empty.
//   MC-15f lab #196 · Versus race, a phone riding: its Become host leads from its own
//          place and bike (not moved into P1); the race rides on.
//
// Real pad relay under `wrangler dev` (port 8793), the game on the shared
// harness (port 8984) with no pad at boot (a fake Xbox pad is plugged in
// later), each phone page in its own browser (a background tab would be
// throttled).
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { startHarness, sleep, clickId, waitState } from './lib/smoke-harness.mjs';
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

const h = await startHarness({ port: 8984, outDir: 'tandemonium-phone-coop' });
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
  /** Open a phone page at `link` in its own browser and press Connect (or `btn`: the host step QR asks Control the TV / Play). */
  const openPhone = async (link, btn = '#btn-connect') => {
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
    await phone.click(btn);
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
  const g = await game.evaluate(() => ({ status: window.__phonePad.status, prompt: !!window.__phonePad.promptShown, phoneMenu: !!window._game.input._phoneMenu, phoneTilt: !!window._game.input._phoneTilt, phones: window.__controllerManager.phoneControllers().length, text: document.getElementById('ppp-status').textContent, title: document.getElementById('ppp-title').textContent, done: getComputedStyle(document.getElementById('btn-ppp-done')).display !== 'none' }));
  check(g.status !== 'connected' && !g.phoneMenu && !g.phoneTilt && g.phones === 0, 'PR-06: "Disconnect": the game stops reading the phone and its phone controller goes', g);
  // #909 review: a pad waits in P2 (it pressed while the phone was Player 1), so the prompt shows now.
  // Lab #196: the host left (the "left" prompt): it has no DONE, only someone taking the host ends it.
  check(g.prompt && /Player 1 left. Press (A|✕) on a controller to play as Player 1/.test(g.text) && /PLAYER 1 LEFT/.test(g.title) && !g.done, 'MC-15c: right after Disconnect, with a pad waiting in P2, the "left" prompt shows (no DONE; a fresh code for a phone)', g);
  await game.keyboard.press('Escape');
  await sleep(300);
  check(await game.evaluate(() => !!window.__phonePad.promptShown && window.__controllerManager.hostPrompt?.reason === 'left'), 'MC-15c: Escape does not close the "left" prompt (lab #196)');
  check(JSON.stringify(await places()) === JSON.stringify(['P2:gamepad']), 'PR-06: place P1 is free again', await places());
  // The phone page hears that the game left.
  await phone1.waitForFunction(() => !window.__pad.hostHere, { timeout: 10000 }).catch(() => {});
  const ph = await phone1.evaluate(() => ({ host: window.__pad.hostHere, gone: !!window.__pad.closedForGood, status: document.getElementById('status')?.textContent || '' }));
  check(!ph.host, 'PR-06: the phone page shows the game has let it go', ph);
  const gone = await whilePhoneHolds(phone1, () => window._game.input.isPressed('ArrowLeft'), () => false);
  check(gone === false, 'PR-06: the phone no longer pedals the game', gone);
  await phone1.close();

  // ── MC-15c: the pad waiting in P2 presses: it moves up to Player 1, P2 is free ──
  await sleep(400);
  await pads.tap(i, 'A');
  await game.waitForFunction(() => window.__controllerManager.playerControllerSlots.some((s) => s.id === 'P1'), { timeout: 15000 }).catch(() => {});
  await sleep(800);
  const up = await game.evaluate(() => ({ prompt: !!window.__phonePad.promptShown, panel: document.getElementById('phone-pad-panel').classList.contains('open'), phone: window.__phonePad.status, step: document.getElementById('lobby-flow').current }));
  check(JSON.stringify(await places()) === JSON.stringify(['P1:gamepad']) && !up.prompt && !up.panel && up.phone === 'idle', 'MC-15c: after Disconnect, the pad that waited in P2 moves up to Player 1 (P2 free, the prompt and its code go)', { places: await places(), ...up });
  check(up.step === 'lobby-mode', 'MC-15c: that press did not also act on the menu', up.step);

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

  // ── MC-20 (#916): the QR screen was left, then the phone dropped: the next QR takes it back ──
  console.log('MC-20 phone back after the QR screen closed');
  const entry2 = () => game.evaluate(() => { const e = window.__phonePool.pool.entries.get(2); return { entries: [...window.__phonePool.pool.entries.keys()].join(), present: !!e?.present, kind: e?.controller?.kind || null }; });
  const nextQr = () => game.waitForFunction(() => {
    const l = window.__phonePool.pool.joinLink();
    return l && document.getElementById('ppool-qr').dataset.link === l ? l : null;
  }, { timeout: 20000 }).then((x) => x.jsonValue()).catch(() => null);
  const isBack = () => game.waitForFunction(() => !!window.__phonePool.pool.entries.get(2)?.present, { timeout: 20000 }).then(() => true).catch(() => false);
  const isGone = () => game.waitForFunction(() => !window.__phonePool.pool.entries.get(2)?.present, { timeout: 20000 }).then(() => true).catch(() => false);
  await phone2.close();
  await isGone();
  await clickId(game, 'btn-mode-phone');
  const link2 = await nextQr();
  check(!!link2, 'MC-20: the QR screen shows a code again (it used to say "Phone connected" with no code)', { link2, status: await game.evaluate(() => document.getElementById('ppool-status').textContent) });
  const phone3 = link2 ? await openPhone(link2) : null;
  check(!!phone3 && await isBack(), 'MC-20: scanning it connects the phone again, as the same Phone 2', await entry2());
  await clickId(game, 'btn-ppool-done');
  if (phone3) {
    // ...and a phone that only slept or reloaded comes back by itself, with the QR screen open.
    await phone3.evaluate(() => { const p = window.__pad; p.__code = p.ws; p.ws.onclose = null; p.ws.close(); p.ws = null; });
    await isGone();
    await clickId(game, 'btn-mode-phone');
    check(!!(await nextQr()), 'MC-20: the QR is up while the phone sleeps');
    await phone3.reload({ waitUntil: 'domcontentloaded' });
    await phone3.click('#btn-connect');
    check(await isBack(), 'MC-20: the phone page reloaded: it comes back by itself, without a scan', await entry2());
    await sleep(1500);
    const e = await entry2();
    check(e.present && e.entries === '2', 'MC-20: and it stays', e);
    await clickId(game, 'btn-ppool-done');
    await phone3.close();
  }

  // ── MC-15c (#909): Player 1's phone away 10 s → a phone or a controller ──
  /** A fresh game page with Player 1's phone paired (and, with `p2Pad`, a pad that pressed into P2). */
  const pairedGame = async ({ viewport, p2Pad = false }) => {
    const pg = await h.gamePage({
      viewport, storage: { tandemonium_tutorial_done: 'smoke' },
      query: `?padRelay=${encodeURIComponent(RELAY)}`,
      before: (x) => installFakeGamepads(x, { atBoot: [] }),
    });
    const pp = fakePads(pg);
    await pg.waitForFunction(() => !!window.__phonePad && !!window.__controllerManager, { timeout: 30000 });
    await clickId(pg, 'btn-mode-phone');
    await pg.waitForFunction(() => window.__phonePad.status === 'waiting' && !!window.__phonePad.link, { timeout: 60000 });
    const ph = await openPhone(await pg.evaluate(() => window.__phonePad.link));
    await pg.waitForFunction(() => window.__phonePad.status === 'connected', { timeout: 60000 });
    await pg.waitForFunction(() => !document.getElementById('phone-pad-panel').classList.contains('open'), { timeout: 10000 }).catch(() => {});
    let pad = null;
    if (p2Pad) { pad = await wakePad(pg, 'xbox'); await sleep(1000); }
    // Lab #196 (owner): the prompt needs a controller that could take the host: a spare pad, idle.
    else { await pg.evaluate(() => window.__fakePads.plug('ds4')); await sleep(600); }
    return { pg, pp, ph, pad };
  };
  const placesOf = (pg) => pg.evaluate(() => window.__controllerManager.playerControllerSlots.map((x) => x.id + ':' + (x.controller ? x.controller.kind : '?')).sort());
  const promptUp = (pg) => pg.evaluate(() => !!window.__phonePad.promptShown);
  /** The phone drops (asleep / closed); resolves when the game has seen it go. */
  const dropPhone = async (pg, ph) => {
    await ph.evaluate(() => { window.__pad.ws.onclose = null; window.__pad.ws.close(); window.__pad.ws = null; });
    await pg.waitForFunction(() => window.__phonePad.status !== 'connected', { timeout: 15000 });
    return Date.now();
  };
  /** No prompt at 9 s after the drop, the prompt by 11 s. */
  const promptTiming = async (pg, t0, tag) => {
    await sleep(Math.max(0, 9000 - (Date.now() - t0)));
    const early = await promptUp(pg);
    const st = await pg.evaluate(() => ({ panel: document.getElementById('phone-pad-panel').classList.contains('open'), title: document.getElementById('ppp-title').textContent, paused: !!window._game._pause, state: window._game.state }));
    check(!early, `MC-15c ${tag}: no prompt 9 s after the drop (as before: the phone's QR, slot kept)`, st);
    await pg.waitForFunction(() => !!window.__phonePad.promptShown, { timeout: Math.max(500, 11000 - (Date.now() - t0)) }).catch(() => {});
    const up = await pg.evaluate(() => ({ prompt: !!window.__phonePad.promptShown, status: document.getElementById('ppp-status').textContent, qr: !!document.querySelector('#ppp-qr svg') || !!document.getElementById('ppp-link').textContent, at: 0 }));
    up.at = Date.now() - t0;
    check(up.prompt && /press (A|✕) on another controller to play as Player 1/.test(up.status) && up.qr, `MC-15c ${tag}: the prompt by 11 s, with the phone's QR`, up);
    return st;
  };
  /**
   * A pad connects the way a real one does: the button that woke it is already held when the
   * page first sees it (plugged and held in one task, so no frame sees it idle), then let go.
   */
  const wakePad = async (pg, model, button = 'A', ms = 200) => {
    const i = await pg.evaluate((m, b) => { const n = window.__fakePads.plug(m); window.__fakePads.hold(n, b, true); return n; }, model, button);
    await sleep(ms);
    await pg.evaluate((n, b) => window.__fakePads.hold(n, b, false), i, button);
    return i;
  };
  /** A pad's press takes Player 1: that pad is P1, the phone's slot is gone, P2 is free. */
  const pressTakesP1 = async (pg, pp, pad, tag) => {
    await sleep(400);
    await pp.tap(pad, 'A');
    return tookP1(pg, tag);
  };
  /** After the press: that pad is P1, the phone's slot is gone, P2 is free, the prompt went. */
  const tookP1 = async (pg, tag) => {
    await pg.waitForFunction(() => window.__controllerManager.playerControllerSlots.some((x) => x.id === 'P1' && x.controller && x.controller.kind !== 'phone'), { timeout: 8000 }).catch(() => {});
    await sleep(800);
    const r = await pg.evaluate(() => ({ phones: window.__controllerManager.phoneControllers().length, phone: window.__phonePad.status, prompt: !!window.__phonePad.promptShown,
      panel: document.getElementById('phone-pad-panel').classList.contains('open'), p1Pad: window._game.input.gamepadIndex, step: document.getElementById('lobby-flow').current, state: window._game.state }));
    const pl = await placesOf(pg);
    check(JSON.stringify(pl) === JSON.stringify(['P1:gamepad']) && r.phones === 0 && r.phone === 'idle', `MC-15c ${tag}: the pad's press takes Player 1 (phone's slot unbound, P2 free)`, { pl, ...r });
    check(!r.prompt && !r.panel, `MC-15c ${tag}: the prompt goes once the press is let go`, r);
    return r;
  };

  /** A pad waking with its press takes Player 1 while a seated Player 2 keeps P2 (the full team refused it). */
  const wakeTakesP1Seated = async (pg) => {
    await sleep(400);
    await wakePad(pg, 'dualsense');
    await sleep(1200);
    const pl = await placesOf(pg);
    const r = await pg.evaluate(() => ({ phones: window.__controllerManager.phoneControllers().length, prompt: !!window.__phonePad.promptShown, seated: !!window._game.lobby._localSeatedOnHost }));
    check(JSON.stringify(pl) === JSON.stringify(['P1:gamepad', 'P2:gamepad']) && r.phones === 0 && !r.prompt && r.seated, 'MC-15c host step: a free pad\'s press (refused by the full team) takes Player 1; Player 2 stays seated', { pl, ...r });
  };

  console.log('MC-15c lobby: phone away, then back (TV size)');
  {
    const { pg, ph } = await pairedGame({ viewport: { width: 1920, height: 1080 } });
    const t0 = await dropPhone(pg, ph);
    await promptTiming(pg, t0, 'lobby');
    await h.shot(pg, 'mc15c-prompt-tv-1920x1080');
    // Lab #196 (owner): Escape (and a pad's B / Start) close the "unavailable" prompt like DONE.
    await pg.keyboard.press('Escape');
    await sleep(300);
    const esc = await pg.evaluate(() => ({ prompt: !!window.__phonePad.promptShown, lab: window.__controllerManager.hostPrompt }));
    check(!esc.prompt && !esc.lab, 'MC-15c lobby: Escape closes the "unavailable" prompt like DONE (lab #196)', esc);
    await ph.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await pg.waitForFunction(() => window.__phonePad.status === 'connected', { timeout: 15000 }).catch(() => {});
    await pg.waitForFunction(() => !document.getElementById('phone-pad-panel').classList.contains('open'), { timeout: 5000 }).catch(() => {});
    const back = { prompt: await promptUp(pg), places: await placesOf(pg), status: await pg.evaluate(() => window.__phonePad.status) };
    check(!back.prompt && back.status === 'connected' && JSON.stringify(back.places) === JSON.stringify(['P1:phone']), 'MC-15c lobby: the phone comes back: the prompt goes and the phone is still Player 1', back);
    await pg.close();
  }

  console.log('MC-15c lobby: a fresh pad takes Player 1');
  {
    const { pg, pp, ph } = await pairedGame({ viewport: { width: 960, height: 600 } });
    const t0 = await dropPhone(pg, ph);
    await promptTiming(pg, t0, 'lobby, fresh pad');
    await wakePad(pg, 'dualsense');
    const r = await tookP1(pg, 'lobby, fresh pad (one waking press)');
    check(r.step === 'lobby-mode', 'MC-15c lobby: the waking press that took Player 1 did not also act on the menu', r.step);
    await pg.close();
  }

  console.log('MC-15c lobby: a pad seen idle first, then pressed (unbound), takes Player 1');
  {
    const { pg, pp, ph } = await pairedGame({ viewport: { width: 960, height: 600 } });
    const t0 = await dropPhone(pg, ph);
    await promptTiming(pg, t0, 'lobby, idle pad');
    const pad = await pp.plug('dualsense');
    await sleep(800);
    check(JSON.stringify(await placesOf(pg)) === JSON.stringify(['P1:phone']) && await promptUp(pg), 'MC-15c lobby, idle pad: connected and seen idle, it is in no place yet (the prompt stays)', await placesOf(pg));
    await pressTakesP1(pg, pp, pad, 'lobby, idle pad');
    await pg.close();
  }

  for (const where of ['lobby', 'mid-ride']) {
    console.log(`MC-15c ${where}: DONE in the first 10 s cancels the prompt`);
    const { pg, ph } = await pairedGame({ viewport: { width: 960, height: 600 } });
    if (where === 'mid-ride') {
      await clickId(pg, 'btn-solo'); await sleep(600); await clickId(pg, 'btn-start-ride');
      await waitState(pg, 'playing').catch(() => {});
      await sleep(1500);
    }
    const t0 = await dropPhone(pg, ph);
    await sleep(Math.max(0, 3000 - (Date.now() - t0)));
    await clickId(pg, 'btn-ppp-done');
    await sleep(Math.max(0, 11500 - (Date.now() - t0)));
    const st = await pg.evaluate(() => ({ prompt: !!window.__phonePad.promptShown, active: !!window.__phonePad.promptActive, held: !!window._game._hostPrompt,
      panel: document.getElementById('phone-pad-panel').classList.contains('open'), status: window.__phonePad.status, state: window._game.state, paused: !!window._game._pause }));
    check(!st.prompt && !st.active && !st.held && !st.panel && st.status !== 'idle' && JSON.stringify(await placesOf(pg)) === JSON.stringify(['P1:phone']),
      `MC-15c ${where}: DONE at 3 s: no prompt at 11 s, the phone is not let go, P1 stays kept for it`, { places: await placesOf(pg), ...st });
    await wakePad(pg, 'dualsense');
    await sleep(1500);
    const later = await placesOf(pg);
    check(later.includes('P1:phone') && !later.includes('P1:gamepad'), `MC-15c ${where}: DONE at 3 s: a pad's press afterwards does not take Player 1`, later);
    await pg.close();
  }

  console.log('MC-15c lobby: DONE ends the prompt; a later press does not take Player 1');
  {
    const { pg, ph } = await pairedGame({ viewport: { width: 960, height: 600 } });
    const t0 = await dropPhone(pg, ph);
    await promptTiming(pg, t0, 'lobby, DONE');
    await clickId(pg, 'btn-ppp-done');
    await sleep(400);
    const done = await pg.evaluate(() => ({ prompt: !!window.__phonePad.promptShown, active: !!window.__phonePad.promptActive, held: !!window._game._hostPrompt,
      panel: document.getElementById('phone-pad-panel').classList.contains('open'), status: window.__phonePad.status }));
    check(!done.prompt && !done.active && !done.held && !done.panel && done.status !== 'idle' && JSON.stringify(await placesOf(pg)) === JSON.stringify(['P1:phone']),
      'MC-15c DONE: the prompt ends, the phone is not let go, P1 stays kept for it', { places: await placesOf(pg), ...done });
    // Reopened ("Phone as controller"): the plain drop message, not the prompt's words.
    await clickId(pg, 'btn-mode-phone');
    await sleep(600);
    const re = await pg.evaluate(() => ({ panel: document.getElementById('phone-pad-panel').classList.contains('open'), status: document.getElementById('ppp-status').textContent, title: document.getElementById('ppp-title').textContent }));
    check(re.panel && !/press A on/i.test(re.status) && /scan the code/.test(re.status), 'MC-15c DONE: reopened, the panel shows the plain drop message (no "press A")', re);
    await clickId(pg, 'btn-ppp-done');
    await sleep(300);
    await wakePad(pg, 'dualsense');
    await sleep(1500);
    const later = await placesOf(pg);
    check(later.includes('P1:phone') && !later.includes('P1:gamepad'), 'MC-15c DONE: a pad pressed afterwards does not take Player 1', later);
    await sleep(2000);
    check(!(await promptUp(pg)), 'MC-15c DONE: the prompt does not come back by itself', await promptUp(pg));
    await ph.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await pg.waitForFunction(() => window.__phonePad.status === 'connected', { timeout: 15000 }).catch(() => {});
    const back = await placesOf(pg);
    check(back.includes('P1:phone') && await pg.evaluate(() => window.__phonePad.status === 'connected'), 'MC-15c DONE: the phone comes back as Player 1', back);
    await pg.close();
  }

  console.log("MC-15c lobby: Player 2's pad moves up (phone size)");
  {
    const { pg, pp, ph, pad } = await pairedGame({ viewport: { width: 844, height: 390 }, p2Pad: true });
    check(JSON.stringify(await placesOf(pg)) === JSON.stringify(['P1:phone', 'P2:gamepad']), 'MC-15c: a pad pressed into P2 while the phone is Player 1', await placesOf(pg));
    const t0 = await dropPhone(pg, ph);
    await promptTiming(pg, t0, "lobby, P2's pad");
    await h.shot(pg, 'mc15c-prompt-phone-844x390');
    const r = await pressTakesP1(pg, pp, pad, "lobby, P2's pad");
    check(r.step === 'lobby-mode', "MC-15c lobby: the press that took Player 1 did not also act on the menu", r.step);
    await pg.close();
  }

  console.log("#909 review: Player 1's QR closed with DONE, then a pad takes P1");
  {
    const pg = await h.gamePage({ viewport: { width: 960, height: 600 }, storage: { tandemonium_tutorial_done: 'smoke' },
      query: `?padRelay=${encodeURIComponent(RELAY)}`, before: (x) => installFakeGamepads(x, { atBoot: [] }) });
    const pp = fakePads(pg);
    await pg.waitForFunction(() => !!window.__phonePad && !!window.__controllerManager, { timeout: 30000 });
    await clickId(pg, 'btn-mode-phone');
    await pg.waitForFunction(() => window.__phonePad.status === 'waiting' && !!window.__phonePad.link, { timeout: 60000 });
    const oldLink = await pg.evaluate(() => window.__phonePad.link);
    await clickId(pg, 'btn-ppp-done');
    await wakePad(pg, 'xbox'); await sleep(1000);
    const r = await pg.evaluate(() => ({ status: window.__phonePad.status, pool: document.getElementById('phone-pool-panel').classList.contains('open') }));
    check(JSON.stringify(await placesOf(pg)) === JSON.stringify(['P1:gamepad']) && r.status === 'idle' && !r.pool, "#909 review: a pad takes P1 while Player 1's QR is offered (panel closed): the offer is withdrawn, no panel pops up", { places: await placesOf(pg), ...r });
    const late = await openPhone(oldLink);
    await sleep(5000);
    const after = await pg.evaluate(() => ({ status: window.__phonePad.status, phones: window.__controllerManager.phoneControllers().length }));
    check(after.status !== 'connected' && after.phones === 0 && JSON.stringify(await placesOf(pg)) === JSON.stringify(['P1:gamepad']), "#909 review: a phone scanning that old QR later is not Player 1 (it drives nobody, so it is not taken)", after);
    await late.close();
    await pg.close();
  }

  console.log('MC-15c host step, Player 2 empty: a pad that wakes with its press takes Player 1');
  {
    const { pg, ph } = await pairedGame({ viewport: { width: 1280, height: 720 } });
    await clickId(pg, 'btn-together'); await sleep(500); await clickId(pg, 'btn-captain');
    await pg.waitForFunction(() => document.getElementById('lobby-flow').current === 'lobby-host', { timeout: 15000 }).catch(() => {});
    await sleep(800);
    const t0 = await dropPhone(pg, ph);
    await promptTiming(pg, t0, 'host step, P2 empty');
    await wakePad(pg, 'dualsense');
    await tookP1(pg, 'host step, P2 empty (the waking press)');
    const seat = await pg.evaluate(() => ({ seated: !!window._game.lobby._localSeatedOnHost, p2: !!window._game.lobby._localP2InputManager }));
    check(!seat.seated && !seat.p2, 'MC-15c host step, P2 empty: the waking press seated nobody as Player 2', seat);
    await pg.close();
  }

  /** Co-op host step with the P2 pad seated; resolves with that pad. */
  const seatP2OnHost = async (pg, pp, p2) => {
    await clickId(pg, 'btn-together'); await sleep(500); await clickId(pg, 'btn-captain');
    await pg.waitForFunction(() => document.getElementById('lobby-flow').current === 'lobby-host', { timeout: 15000 }).catch(() => {});
    await sleep(1200);
    if (!(await pg.evaluate(() => !!window._game.lobby._localSeatedOnHost))) { await pp.tap(p2, 'A'); await sleep(1200); }
    const seated = await pg.evaluate(() => ({ seated: !!window._game.lobby._localSeatedOnHost, slot: window._game.lobby._localP2InputManager && window._game.lobby._localP2InputManager.slotId }));
    check(seated.seated && seated.slot === 'P2', 'MC-15c host step: the pad is seated as Player 2', seated);
  };

  console.log("MC-15c host step: a seated Player 2's press moves them up to Player 1");
  {
    const { pg, pp, ph, pad: p2 } = await pairedGame({ viewport: { width: 1280, height: 720 }, p2Pad: true });
    await seatP2OnHost(pg, pp, p2);
    const t0 = await dropPhone(pg, ph);
    await promptTiming(pg, t0, 'host step, seated P2');
    await pressTakesP1(pg, pp, p2, 'host step, seated P2');
    const seat = await pg.evaluate(() => ({ seated: !!window._game.lobby._localSeatedOnHost, p2: !!window._game.lobby._localP2InputManager }));
    check(!seat.seated && !seat.p2, "MC-15c host step: Player 2's seat empties when its pad moves up", seat);
    await pg.close();
  }

  console.log('MC-15c host step: a seated Player 2 stays; a pad that wakes with its press takes Player 1');
  {
    const { pg, pp, ph, pad: p2 } = await pairedGame({ viewport: { width: 1280, height: 720 }, p2Pad: true });
    await seatP2OnHost(pg, pp, p2);
    const t0 = await dropPhone(pg, ph);
    await promptTiming(pg, t0, 'host step');
    await wakeTakesP1Seated(pg);
    await pg.close();
  }

  console.log("MC-15c co-op ride: Player 2's press takes Player 1 and the ride ends to the lobby");
  {
    const { pg, pp, ph, pad: p2 } = await pairedGame({ viewport: { width: 1280, height: 720 }, p2Pad: true });
    await seatP2OnHost(pg, pp, p2);
    await clickId(pg, 'btn-host-local-next');
    await sleep(700);
    await clickId(pg, 'btn-start-ride');
    const riding = await waitState(pg, 'playing').then(() => true).catch(() => false);
    const ride = await pg.evaluate(() => ({ mode: window._game.mode, p2: window._game.inputP2 && window._game.inputP2.slotId }));
    check(riding && ride.mode === 'local' && ride.p2 === 'P2', 'MC-15c co-op ride: riding with Player 2 on its pad', ride);
    await sleep(1500);
    const t0 = await dropPhone(pg, ph);
    await promptTiming(pg, t0, 'co-op ride');
    await sleep(400);
    await pp.tap(p2, 'A');
    await waitState(pg, 'lobby').catch(() => {});
    await sleep(1500);
    const r = await pg.evaluate(() => ({ state: window._game.state, mode: window._game.mode, inputP2: !!window._game.inputP2, seated: !!window._game.lobby._localSeatedOnHost,
      p2: !!window._game.lobby._localP2InputManager, phone: window.__phonePad.status, prompt: !!window.__phonePad.promptShown, panel: document.getElementById('phone-pad-panel').classList.contains('open') }));
    const pl = await placesOf(pg);
    check(JSON.stringify(pl) === JSON.stringify(['P1:gamepad']) && r.phone === 'idle', "MC-15c co-op ride: Player 2's pad took Player 1 (the phone's slot unbound, P2 free)", { pl, ...r });
    check(r.state === 'lobby' && !r.inputP2 && !r.seated && !r.p2 && !r.prompt && !r.panel, 'MC-15c co-op ride: the ride ended to the lobby and Player 2\'s seat is empty', r);
    await h.shot(pg, 'mc15c-ride-ends-lobby-1280x720');
    await pg.close();
  }

  for (const [tag, p2Pad] of [["mid-ride, P2's pad", true], ['mid-ride, fresh pad', false]]) {
    console.log('MC-15c ' + tag);
    const { pg, pp, ph, pad: p2 } = await pairedGame({ viewport: { width: 960, height: 600 }, p2Pad });
    await clickId(pg, 'btn-solo');
    await sleep(600);
    await clickId(pg, 'btn-start-ride');
    const riding = await waitState(pg, 'playing').then(() => true).catch(() => false);
    check(riding, `MC-15c ${tag}: a solo ride on the phone`);
    await sleep(1500);
    const t0 = await dropPhone(pg, ph);
    const st = await promptTiming(pg, t0, tag);
    check(st.paused && st.panel && /DISCONNECTED/.test(st.title), `MC-15c ${tag}: the first 10 s are as before (paused, the phone's QR)`, st);
    const r = p2Pad ? await pressTakesP1(pg, pp, p2, tag) : (await wakePad(pg, 'dualsense'), await tookP1(pg, tag + ' (one waking press)'));
    check(r.state === 'playing' || r.state === 'countdown', `MC-15c ${tag}: still in the ride (the pause menu waits for the player)`, r.state);
    await pg.close();
  }

  // ── Lab #196 (owner): a phone controller's "Become host" ──
  // Player 1's phone drops; a second phone (joined, in no place) shows Become host while the
  // prompt is up; its tap makes it the host and moves it into Player 1, where it pedals.
  console.log('MC-15d phone Become host');
  {
    const { pg, ph } = await pairedGame({ viewport: { width: 1920, height: 1080 } });
    await pg.evaluate(() => window._game.phonePool.open({ next: true }));
    const jl = await pg.waitForFunction(() => window.__phonePool.pool.joinLink() || null, { timeout: 60000 }).then((x) => x.jsonValue()).catch(() => null);
    const phone2 = await openPhone(jl);
    await pg.waitForFunction(() => !!window.__phonePool.pool.entries.get(2)?.present, { timeout: 60000 }).catch(() => {});
    await pg.evaluate(() => window.__phonePool.close?.());
    await clickId(pg, 'btn-ppool-done').catch(() => {});
    const offerShown = () => phone2.evaluate(() => document.getElementById('host-offer').classList.contains('on'));
    check(!(await offerShown()), 'MC-15d: no Become host while Player 1’s phone is here');
    const t0 = await dropPhone(pg, ph);
    await pg.waitForFunction(() => !!window.__phonePad.promptShown, { timeout: Math.max(500, 12000 - (Date.now() - t0)) }).catch(() => {});
    await phone2.waitForFunction(() => document.getElementById('host-offer').classList.contains('on'), { timeout: 5000 }).catch(() => {});
    const words = await pg.evaluate(() => document.getElementById('ppp-status').textContent);
    check(await offerShown() && /tap Become host on a phone controller/.test(words), 'MC-15d: the prompt is up: the second phone shows Become host, and the prompt says so', { words });
    await h.shot(phone2, 'host-phone-become-host').catch(() => {});
    await phone2.click('#host-offer');
    await pg.waitForFunction(() => { const m = window.__controllerManager; const s = m.playerControllerSlots.find((x) => x.id === 'P1'); return !!(s && s.controller && s.controller.kind === 'phone' && s.controller !== null && window.__phonePad.status === 'idle'); }, { timeout: 8000 }).catch(() => {});
    await sleep(600);
    const r = await pg.evaluate(() => {
      const m = window.__controllerManager; const e = window.__phonePool.pool.entries.get(2);
      const s = m.playerControllerSlots.find((x) => x.id === 'P1');
      return { p1IsPhone2: !!(s && e && s.controller === e.controller), hostP1: !!(m.host && s && m.host === s.player), prompt: !!window.__phonePad.promptShown, lab: m.hostPrompt, phone1: window.__phonePad.status };
    });
    check(r.p1IsPhone2 && r.hostP1 && !r.prompt && !r.lab && r.phone1 === 'idle', 'MC-15d: Become host: the second phone is the host and Player 1 (Player 1’s old phone let go)', r);
    check(!(await offerShown()), 'MC-15d: the button goes once it is taken');
    // (whilePhoneHolds reads the first page; this is the paired page's Player 1)
    await phone2.mouse.move(150, 250); await phone2.mouse.down();
    let pedals = false;
    for (const t1 = Date.now(); Date.now() - t1 < 4000 && !pedals;) { pedals = await pg.evaluate(() => window._game.input.isPressed('ArrowLeft')); if (!pedals) await sleep(150); }
    await phone2.mouse.up();
    check(pedals === true, 'MC-15d: the second phone pedals Player 1 now', pedals);
    // Final check · that phone drops in turn; a pad's confirm takes Player 1: the phone gives
    // Player 1 back (it is a free phone again, a join candidate, and does not drive Player 1).
    const dropPhone2 = async (g, ph2) => {
      await ph2.evaluate(() => { window.__pad.ws.onclose = null; window.__pad.ws.close(); window.__pad.ws = null; });
      await g.waitForFunction(() => { const e = window.__phonePool.pool.entries.get(2); return !!e && !(e.controller && e.controller.available); }, { timeout: 15000 }).catch(() => {});
      return Date.now();
    };
    const t1 = await dropPhone2(pg, phone2);
    await pg.waitForFunction(() => !!window.__controllerManager.hostPrompt, { timeout: Math.max(500, 13000 - (Date.now() - t1)) }).catch(() => {});
    await sleep(400);
    await wakePad(pg, 'xbox');
    await sleep(1500);
    const gave = await pg.evaluate(() => {
      const e = window.__phonePool.pool.entries.get(2);
      return { attached: !!e?.attached, ownInput: !!e && e.host.input === e.input, label: e?.host?.label || null };
    });
    check(JSON.stringify(await placesOf(pg)) === JSON.stringify(['P1:gamepad']) && !gave.attached && gave.ownInput && gave.label === 'Phone 2',
      'MC-15d: dropped, a pad’s A takes Player 1: the phone gives Player 1 back (its own input and name again)', { places: await placesOf(pg), ...gave });
    await phone2.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await pg.waitForFunction(() => !!window.__phonePool.pool.entries.get(2)?.present, { timeout: 20000 }).catch(() => {});
    await sleep(800);
    const back = await pg.evaluate(() => ({ present: !!window.__phonePool.pool.entries.get(2)?.present,
      candidate: window.__phonePool.pool.presentableEntries().some((x) => x.n === 2), label: window.__phonePool.pool.entries.get(2)?.host?.label || null }));
    await phone2.mouse.move(150, 250); await phone2.mouse.down();
    let drives = false;
    for (const t2 = Date.now(); Date.now() - t2 < 2500 && !drives;) { drives = await pg.evaluate(() => window._game.input.isPressed('ArrowLeft')); if (!drives) await sleep(150); }
    await phone2.mouse.up();
    check(back.present && back.candidate && back.label === 'Phone 2' && !drives, 'MC-15d: the phone back: a free phone that can join (not “Player 1”), and it does not pedal Player 1', { ...back, drives });
    await phone2.close();
    await pg.close();
  }

  // ── Lab #196 final check: a phone that rides takes the host like a pad that rides ──
  /** Tap a phone's menu button (ok / back / left / right). */
  const phoneTap = async (phone, nav) => {
    await phone.evaluate((n) => {
      const el = document.querySelector(`#controls [data-nav="${n}"]`);
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7 }));
      setTimeout(() => el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7 })), 250);
    }, nav);
    await sleep(450);
  };
  /** A fresh game page with an Xbox pad as Player 1 (and the host). */
  const padGame = async () => {
    const pg = await h.gamePage({
      viewport: { width: 1280, height: 720 }, storage: { tandemonium_tutorial_done: 'smoke' },
      query: `?padRelay=${encodeURIComponent(RELAY)}`,
      before: (x) => installFakeGamepads(x, { atBoot: [] }),
    });
    await pg.waitForFunction(() => !!window.__phonePad && !!window.__phonePool && !!window.__controllerManager, { timeout: 30000 });
    const pad = await wakePad(pg, 'xbox');
    await sleep(1000);
    return { pg, pad };
  };
  const waitOffer = (phone) => phone.waitForFunction(() => document.getElementById('host-offer').classList.contains('on'), { timeout: 15000 }).then(() => true).catch(() => false);

  console.log('MC-15e co-op ride: a phone Player 2 taps Become host: the ride ends to the lobby');
  {
    const { pg, pad } = await padGame();
    await clickId(pg, 'btn-together'); await sleep(500); await clickId(pg, 'btn-captain');
    await pg.waitForFunction(() => document.getElementById('lobby-flow').current === 'lobby-host', { timeout: 15000 }).catch(() => {});
    const jl = await pg.waitForFunction(() => { const v = document.getElementById('host-join-qr')?.value || ''; return /phoneControllers=/.test(v) ? v : null; }, { timeout: 60000 }).then((x) => x.jsonValue()).catch(() => null);
    const phone = await openPhone(jl, '#btn-control');
    await pg.waitForFunction(() => !!window.__phonePool.pool.entries.get(2)?.present, { timeout: 60000 }).catch(() => {});
    await phoneTap(phone, 'ok');
    const seated = await pg.waitForFunction(() => { const l = window._game.lobby; return !!(l._localSeatedOnHost && l._localP2InputManager && l._localP2InputManager.phoneOnly); }, { timeout: 15000 }).then(() => true).catch(() => false);
    check(seated && JSON.stringify(await placesOf(pg)) === JSON.stringify(['P1:gamepad', 'P2:phone']), 'MC-15e: the pad is Player 1, the phone is seated as Player 2 (place P2)', await placesOf(pg));
    await clickId(pg, 'btn-host-local-next');
    await sleep(700);
    await clickId(pg, 'btn-start-ride');
    const riding = await waitState(pg, 'playing').then(() => true).catch(() => false);
    check(riding && await pg.evaluate(() => window._game.mode === 'local' && !!window._game.inputP2?.phoneOnly), 'MC-15e: a co-op ride with Player 2 on the phone');
    await sleep(1500);
    await pg.evaluate((i) => window.__fakePads.unplug(i), pad);
    await sleep(10800);
    const offered = await waitOffer(phone);
    const st = await pg.evaluate(() => ({ lab: window.__controllerManager.hostPrompt?.reason || null, sub: document.getElementById('disconnect-sub').textContent,
      card: document.getElementById('hpp-status').textContent, alone: !document.getElementById('btn-ride-alone').hidden }));
    check(offered && st.lab === 'unavailable' && /Player 2: tap Become host on your phone to play as Player 1[.] The ride ends/.test(st.sub) && /Player 2 taps Become host on their phone to play as Player 1/.test(st.card) && !st.alone,
      'MC-15e: one take-over path: the phone shows Become host; pause and card say Player 2 taps it (the ride ends); no separate take-over button', { offered, ...st });
    await phone.click('#host-offer');
    await waitState(pg, 'lobby').catch(() => {});
    await sleep(1500);
    const r = await pg.evaluate(() => {
      const g = window._game, l = g.lobby, m = window.__controllerManager, e = window.__phonePool.pool.entries.get(2);
      const s = m.playerControllerSlots.find((x) => x.id === 'P1');
      return { state: g.state, p1IsPhone: !!(s && e && s.controller === e.controller), hostP1: !!(s && m.host === s.player), inputP2: !!g.inputP2,
        seated: !!l._localSeatedOnHost, p2: !!l._localP2InputManager, lab: !!m.hostPrompt, panel: document.getElementById('host-prompt-panel').classList.contains('open') };
    });
    check(r.state === 'lobby' && r.p1IsPhone && r.hostP1 && !r.inputP2 && !r.seated && !r.p2 && !r.lab, 'MC-15e: Become host: the phone is Player 1 and the host, the ride ended to the lobby, Player 2’s seat is empty', { places: await placesOf(pg), ...r });
    check(JSON.stringify(await placesOf(pg)) === JSON.stringify(['P1:phone']), 'MC-15e: place P2 is free (the pad’s kept P1 slot went to the phone)', await placesOf(pg));
    await phone.mouse.move(150, 250); await phone.mouse.down();
    let pedals = false;
    for (const t1 = Date.now(); Date.now() - t1 < 4000 && !pedals;) { pedals = await pg.evaluate(() => window._game.input.isPressed('ArrowLeft')); if (!pedals) await sleep(150); }
    await phone.mouse.up();
    check(pedals === true, 'MC-15e: the phone pedals Player 1 now', pedals);
    await phone.close();
    await pg.close();
  }

  console.log('MC-15f Versus race: a riding phone taps Become host: it leads from its own bike');
  {
    const { pg, pad } = await padGame();
    await clickId(pg, 'btn-together'); await sleep(500);
    await clickId(pg, 'btn-versus');
    await pg.waitForFunction(() => document.getElementById('lobby-flow').current === 'lobby-versus', { timeout: 15000 });
    await sleep(800);
    await clickId(pg, 'btn-versus-join-phone');
    const jl = await pg.waitForFunction(() => window.__phonePool.pool.joinLink() || null, { timeout: 60000 }).then((x) => x.jsonValue()).catch(() => null);
    const phone = await openPhone(jl);
    await pg.waitForFunction(() => !!window.__phonePool.pool.entries.get(2)?.present, { timeout: 60000 }).catch(() => {});
    await clickId(pg, 'btn-ppool-done').catch(() => {});
    await phoneTap(phone, 'ok');
    await pg.waitForFunction(() => window._game.lobby._versusPlayers.some((p) => p.input && p.input.phoneOnly), { timeout: 15000 }).catch(() => {});
    const teams = await pg.evaluate(() => window._game.lobby._versusPlayers.map((p) => ({ team: p.team, phone: !!(p.input && p.input.phoneOnly) })));
    if (teams.length === 2 && teams[0].team === teams[1].team) await phoneTap(phone, teams[1].team === 'A' ? 'right' : 'left');
    await pg.waitForFunction(() => !document.getElementById('btn-versus-continue').disabled, { timeout: 10000 }).catch(() => {});
    await clickId(pg, 'btn-versus-continue');
    await sleep(800);
    await clickId(pg, 'btn-start-ride');
    const racing = await pg.waitForFunction(() => window._game.state === 'playing' && window._game.mode === 'versus', { timeout: 180000 }).then(() => true).catch(() => false);
    const before = await pg.evaluate(() => { const e = window.__phonePool.pool.entries.get(2); return { place: e && e.placeId, rigs: (window._game.versusRigs || []).length }; });
    check(racing && before.place && before.place !== 'P1' && before.rigs === 2, 'MC-15f: a Versus race: the pad is Player 1, the phone rides its own bike', before);
    await sleep(1500);
    await pg.evaluate((i) => window.__fakePads.unplug(i), pad);
    await sleep(10800);
    const offered = await waitOffer(phone);
    check(offered && await pg.evaluate(() => window.__controllerManager.hostPrompt?.reason === 'unavailable'), 'MC-15f: the host’s pad gone 10 s: the riding phone shows Become host');
    await phone.click('#host-offer');
    await sleep(1500);
    const r = await pg.evaluate(() => {
      const g = window._game, m = window.__controllerManager, e = window.__phonePool.pool.entries.get(2);
      const p1 = m.playerControllerSlots.find((x) => x.id === 'P1');
      const mine = e && e.controller ? m.playerControllerSlotOf(e.controller) : null;
      return { state: g.state, mode: g.mode, rigs: (g.versusRigs || []).length, place: mine ? mine.id : null, hostIsPhone: !!(mine && m.host === mine.player),
        p1Kept: !!(p1 && p1.controller && p1.controller.kind !== 'phone' && !p1.controller.available), lab: !!m.hostPrompt, routed: !!(e && e.host && e.host.input !== e.input) };
    });
    check(r.state === 'playing' && r.mode === 'versus' && r.rigs === 2 && r.place === before.place && r.hostIsPhone && r.p1Kept && !r.lab && !r.routed,
      'MC-15f: Become host: the phone is the host from its own place and bike (not moved into P1); P1 stays kept for its pad; the race rides on', r);
    await phone.close();
    await pg.close();
  }
} catch (e) {
  check(false, 'crashed: ' + (e && e.message));
}

for (const b of phoneBrowsers) await b.close().catch(() => {});
killWrangler();
check(h.errors.length === 0, 'no page errors', h.errors);
await h.finish();
