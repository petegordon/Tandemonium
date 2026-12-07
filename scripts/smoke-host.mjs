#!/usr/bin/env node
// smoke:host · lab #196: one player, the host, leads the game and drives its menus
// (controller-core 0.16). Fake Gamepad API pads (scripts/lib/fake-gamepads.mjs) go
// through the real ControllerManager, so a disconnect is the lab's own.
//
//   first    the first player to join is the host; Player 2 is not
//   menus    only the host's pad drives the lobby's menus; P2's does once it is the host
//   prompt   the host's DualSense disconnects: no prompt at 9 s, the prompt at 10 s;
//            it comes back: the prompt is gone
//   take     disconnects again: Player 2's press makes it the host, and it moves into P1
//   done     DONE ends the prompt; a press after that takes nothing
//   versus   a Versus team switch keeps the host
//   shots    the prompt at TV (1920x1080) and phone (844x390) sizes
//
// Online rooms are smoke:online (only the local host on each screen; the room's
// HOST INSTEAD is unchanged).
import { startHarness, sleep, clickId } from './lib/smoke-harness.mjs';
import { installFakeGamepads, fakePads } from './lib/fake-gamepads.mjs';

const h = await startHarness({ port: 8953, outDir: 'tandemonium-host' });
const { check } = h;
const STORAGE = { tandemonium_tutorial_done: 'smoke' };

async function open(atBoot, viewport) {
  const page = await h.gamePage({ storage: STORAGE, viewport, before: (p) => installFakeGamepads(p, { atBoot }) });
  await sleep(1200);
  return { page, pads: fakePads(page) };
}

/** Jump to the captain's host step (no relay in a smoke). */
const toHostStep = (page) => page.evaluate(() => {
  const l = window._game.lobby;
  document.getElementById('room-code-display').textContent = 'TNDM-HOST';
  l._pendingMode = 'multiplayer'; l._roomRole = 'captain';
  l._showStep(l.hostStep); l._refreshHostNext();
});

const state = (page) => page.evaluate(() => {
  const m = window.__controllerManager;
  const slot = (id) => m.playerControllerSlots.find((x) => x.id === id) || null;
  const p1 = slot('P1'), p2 = slot('P2');
  const panel = document.getElementById('host-prompt-panel');
  return {
    hostPlace: m.host && m.host.playerControllerSlots[0] ? m.host.playerControllerSlots[0].id : null,
    hasHost: !!m.host,
    p1: p1 ? { index: p1.gamepadIndex, available: !!(p1.controller && p1.controller.available), kind: p1.controller && p1.controller.label } : null,
    p2: p2 ? { index: p2.gamepadIndex } : null,
    labPrompt: m.hostPrompt ? m.hostPrompt.reason : null,
    panel: !!panel && panel.classList.contains('open'),
    text: panel ? panel.querySelector('#hpp-status').textContent : '',
    held: !!window._game._hostPrompt,
  };
});

/** Two pads in co-op: a DualSense in P1 (at boot), an Xbox pad in P2 (a press on the host step). */
async function twoPads(viewport) {
  const { page, pads } = await open(['dualsense'], viewport);
  await toHostStep(page);
  await sleep(500);
  const i = await pads.plug('xbox');
  await sleep(600);
  await pads.tap(i, 'A');
  await sleep(900);
  return { page, pads, i };
}

// ── first + menus ──
console.log('first + menus');
{
  const { page, pads, i } = await twoPads();
  let s = await state(page);
  check(s.hostPlace === 'P1' && s.p1 && s.p1.index === 0 && s.p2 && s.p2.index === i, 'first: the first player to join (P1\'s DualSense) is the host; Player 2 is not', s);
  await clickId(page, 'btn-host-local-next');
  await sleep(900);
  const focus = () => page.evaluate(() => { const f = window._game.lobby._stepFocus.focused; return f ? (f.id || f.dataset?.level || f.textContent.trim().slice(0, 24)) : null; });
  let before = await focus();
  await pads.tap(i, 'DOWN');
  await sleep(300);
  check((await focus()) === before, 'menus: P2\'s pad does not drive the lobby menus (not the host)', { before, after: await focus() });
  await pads.tap(0, 'DOWN');
  await sleep(300);
  check((await focus()) !== before, 'menus: the host\'s pad (P1) drives them', { before, after: await focus() });
  await page.evaluate(() => { const m = window.__controllerManager; m.setHost(m.playerControllerSlots.find((x) => x.id === 'P2').player); });
  before = await focus();
  await pads.tap(0, 'UP');
  await sleep(300);
  check((await focus()) === before, 'menus: P2 the host: P1\'s pad no longer drives the menus', { before, after: await focus() });
  await pads.tap(i, 'UP');
  await sleep(300);
  check((await focus()) !== before, 'menus: P2 the host: P2\'s pad drives them', { before, after: await focus() });
  await page.close();
}

// ── prompt · take · done ──
console.log('prompt + take + done');
{
  const { page, pads, i } = await twoPads({ width: 1920, height: 1080 });
  await pads.unplug(0);
  await sleep(9000);
  let s = await state(page);
  check(s.hostPlace === 'P1' && s.p1 && !s.p1.available && !s.labPrompt && !s.panel, 'prompt: the host\'s DualSense disconnected 9 s ago: no prompt yet, P1 kept', s);
  await sleep(1600);
  s = await state(page);
  check(s.labPrompt === 'unavailable' && s.panel && /Connect it again, or press a button on a controller to play as Player 1/.test(s.text), 'prompt: at 10 s the host prompt shows (any controller, not only a phone)', s);
  await h.shot(page, 'host-prompt-tv');
  await pads.replug(0);
  await sleep(800);
  s = await state(page);
  check(!s.labPrompt && !s.panel && s.hostPlace === 'P1' && s.p1 && s.p1.available, 'prompt: the DualSense back: the prompt is gone, nothing changed', s);

  // take: lost again, Player 2's press takes the role and moves into P1
  await pads.unplug(0);
  await sleep(10600);
  s = await state(page);
  check(s.labPrompt === 'unavailable' && s.panel, 'take: lost again: the prompt again', s);
  await pads.hold(i, 'A', true);
  await sleep(500);
  s = await state(page);
  check(s.hostPlace === 'P1' && s.p1 && s.p1.index === i && !s.p2 && s.panel, 'take: Player 2\'s press made it the host and moved it into P1; the panel waits for the release', s);
  await pads.hold(i, 'A', false);
  await sleep(500);
  s = await state(page);
  check(!s.panel && !s.held && !s.labPrompt, 'take: released: the prompt is closed', s);

  // done: the new host (the Xbox pad in P1) disconnects; DONE ends the prompt; a press then takes nothing
  const j = await pads.plug('ds4');
  await sleep(500);
  await pads.unplug(i);
  await sleep(10600);
  s = await state(page);
  check(s.labPrompt === 'unavailable' && s.panel, 'done: the host disconnects: the prompt', s);
  await page.evaluate(() => document.getElementById('btn-hpp-done').click());
  await sleep(400);
  s = await state(page);
  check(!s.labPrompt && !s.panel && !s.held, 'done: DONE ends it', s);
  await pads.tap(j, 'A');
  await sleep(600);
  s = await state(page);
  check(s.p1 && s.p1.index === null && !s.p1.available && s.hostPlace === 'P1' && !s.panel, 'done: a press after DONE takes nothing: P1 stays kept for its pad and the host (the press joins as the next player, as any press does)', s);
  await page.close();
}

// ── shot at phone size ──
console.log('phone size');
{
  const { page, pads } = await twoPads({ width: 844, height: 390 });
  await pads.unplug(0);
  await sleep(10600);
  const s = await state(page);
  const fits = await page.evaluate(() => { const r = document.querySelector('#host-prompt-panel .hpp-card').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; });
  check(s.panel && fits, 'phone size: the prompt shows and fits a phone held sideways (844x390)', { panel: s.panel, fits });
  await h.shot(page, 'host-prompt-phone');
  await page.close();
}

// ── versus ──
console.log('versus');
{
  const { page, pads } = await open([], { width: 1600, height: 900 });
  await clickId(page, 'btn-together');
  await sleep(800);
  await clickId(page, 'btn-versus');
  await page.waitForFunction(() => window._game.lobby._currentStep === window._game.lobby.versusStep, { timeout: 20000 });
  await sleep(600);
  const join = async (model) => { const i = await pads.plug(model); await sleep(500); await pads.tap(i, 'A', 200); await sleep(500); return i; };
  await join('xbox');      // P1, the host
  await join('dualsense'); // P2, team red
  const lab = () => page.evaluate(() => {
    const m = window.__controllerManager;
    return { host: m.host ? m.host.number : null, teams: m.teams.map((t) => t.players.map((x) => x.number)) };
  });
  const r0 = await lab();
  await pads.stick(1, 0, -1); await sleep(400); await pads.stick(1, 0, 0); await sleep(300);
  const r1 = await lab();
  check(r0.host === 1 && JSON.stringify(r1.teams) !== JSON.stringify(r0.teams) && r1.host === 1, 'versus: P2 switches team; the host stays P1', { r0, r1 });
  await page.evaluate(() => { const m = window.__controllerManager; m.setHost(m.players.find((x) => x.number === 2)); });
  await pads.stick(1, 0, 1); await sleep(400); await pads.stick(1, 0, 0); await sleep(300);
  const r2 = await lab();
  check(r2.host === 2 && JSON.stringify(r2.teams) !== JSON.stringify(r1.teams), 'versus: the host (P2) switches team and stays the host', { r1, r2 });
  await page.close();
}

await h.finish();
