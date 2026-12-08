#!/usr/bin/env node
// smoke:host · lab #196: one player, the host, leads the game and drives its menus
// (controller-core 0.16). Fake Gamepad API pads (scripts/lib/fake-gamepads.mjs) go
// through the real ControllerManager, so a disconnect is the lab's own.
//
//   first    the first player to join is the host; Player 2 is not
//   menus    only the host's pad drives the lobby's menus; P2's does once it is the host
//   prompt   the host's DualSense disconnects: no prompt at 9 s, the prompt at 10 s;
//            it comes back: the prompt is gone
//   take     disconnects again: Player 2's pedal (RT) and bumper (RB) take nothing (owner:
//            only the confirm button does); its A makes it the host, and it moves into P1
//   done     B on a pad closes the "unavailable" prompt like DONE (DONE has the focus); a
//            press after that takes nothing
//   left     the host leaves: the "left" prompt has no DONE (Escape doesn't close it);
//            Player 2's pedal takes nothing; a free pad's bumper / trigger neither joins nor
//            takes it; that pad's ✕ joins, takes the host and Player 1
//   race     a Versus race: the host's pad disconnects; a rider's pedal does not take the
//            host (P1 is not stranded); a spare pad's A moves into P1 and rides on
//   steam    a Steam Controller switched off in the lobby with Player 2 here: the
//            "unavailable" prompt at 10 s, never "left" (lab #196 review)
//   coop     a co-op ride: the card sits under the disconnect pause, both read (TV, phone);
//            one focus only (no focus ring on the pause under the card)
//   versus screen  the screen binds no slot on a press: during the prompt a free pad's
//            bumper does nothing, its confirm joins, takes the host and Player 1
//   solo     owner: no other controller → no prompt at 11 s; a second pad connects → the
//            prompt; its press takes the host and Player 1
//   versus   a Versus team switch keeps the host
//   shots    the prompt at TV (1920x1080) and phone (844x390) sizes
//
// Online rooms are smoke:online (only the local host on each screen; the room's
// HOST INSTEAD is unchanged).
import { startHarness, sleep, clickId } from './lib/smoke-harness.mjs';
import { installFakeGamepads, fakePads } from './lib/fake-gamepads.mjs';
import { installFakeWebHid, fakeHid, hidDevice, FACE_A } from './lib/fake-webhid.mjs';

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
    title: panel ? panel.querySelector('#hpp-title').textContent : '',
    doneShown: !!panel && !panel.querySelector('#hpp-row').hidden,
    doneFocused: !!document.activeElement && document.activeElement.id === 'btn-hpp-done',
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
  check(s.labPrompt === 'unavailable' && s.panel && /Player 1’s controller disconnected\. Connect it again, or press A on another controller to play as Player 1\./.test(s.text), 'prompt: at 10 s the host prompt shows (any controller, not only a phone), naming A', s);
  check(s.doneShown && s.doneFocused, 'prompt: DONE shows and has the focus (a pad can close it)', s);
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
  for (const b of ['RT', 'RB', 'X', 'DOWN']) {
    await pads.tap(i, b, 200);
    await sleep(300);
  }
  s = await state(page);
  check(s.labPrompt === 'unavailable' && s.panel && s.p1 && s.p1.index === null && s.p2 && s.p2.index === i, 'take: Player 2\'s pedal (RT), bumper (RB), X and d-pad take nothing (only the confirm button does)', s);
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
  await pads.tap(j, 'B', 200);
  await sleep(400);
  s = await state(page);
  check(!s.labPrompt && !s.panel && !s.held, 'done: B on a pad closes it like DONE', s);
  await pads.tap(j, 'A');
  await sleep(600);
  s = await state(page);
  check(s.p1 && s.p1.index === null && !s.p1.available && s.hostPlace === 'P1' && !s.panel, 'done: a press after DONE takes nothing: P1 stays kept for its pad and the host (DONE ended the prompt, so joining is as usual: the press joins as the next player)', s);
  await page.close();
}

// ── solo (owner, lab #196): no other controller → no prompt; a second pad connects → the prompt; its press takes P1 ──
console.log('solo');
{
  const { page, pads } = await open(['dualsense']);
  await clickId(page, 'btn-solo');
  await sleep(600);
  await clickId(page, 'btn-start-ride');
  await page.waitForFunction(() => window._game.state === 'playing', { timeout: 120000 });
  await sleep(800);
  await pads.unplug(0);
  await sleep(11000);
  let s = await state(page);
  const pause = await page.evaluate(() => document.getElementById('disconnect-overlay').style.display !== 'none');
  check(!s.labPrompt && !s.panel && pause && s.hostPlace === 'P1', 'solo: the host’s DualSense gone 11 s with no other controller: no prompt (the disconnect pause alone)', { ...s, pause });
  const j = await pads.plug('xbox');
  await sleep(600);
  s = await state(page);
  check(s.labPrompt === 'unavailable' && s.panel, 'solo: a second pad connects: the prompt appears', s);
  await pads.tap(j, 'A', 200);
  await sleep(700);
  s = await state(page);
  check(s.hostPlace === 'P1' && s.p1 && s.p1.index === j && s.p1.available && !s.p2 && !s.panel, 'solo: its press takes the host and Player 1', s);
  await page.close();
}

// ── left (owner, lab #196): no DONE; only the confirm button (or a joiner) ends it ──
console.log('left');
{
  const { page, pads, i } = await twoPads({ width: 1920, height: 1080 });
  const k = await pads.plug('ds4');   // a free DualShock 4 is here too: the words name A and ✕
  await sleep(500);
  // The host leaves: its DualSense goes, and its kept slot is let go (no return).
  await pads.unplug(0);
  await sleep(300);
  await page.evaluate(() => { const m = window.__controllerManager; m.unbindPlayerControllerSlot(m.playerControllerSlots.find((x) => x.id === 'P1'), { reason: 'game', cooldown: false }); });
  await sleep(600);
  let s = await state(page);
  check(s.labPrompt === 'left' && s.panel && !s.doneShown && /PLAYER 1 LEFT/.test(s.title) && /Player 1 left\. Press A or ✕ on a controller to play as Player 1\./.test(s.text), 'left: the host leaves: the "left" prompt, with no DONE', s);
  await page.keyboard.press('Escape');
  await pads.tap(i, 'RT', 200);
  await sleep(500);
  s = await state(page);
  check(s.labPrompt === 'left' && s.panel && s.p2 && s.p2.index === i, 'left: Escape and Player 2’s pedal leave it up', s);
  // Owner: a free pad's bumper or trigger neither joins nor takes the host under "left"; its ✕ does.
  await pads.tap(k, 'RB', 200);
  await pads.tap(k, 'RT', 200);
  await pads.tap(k, 'LB', 200);
  await sleep(600);
  const joined = () => page.evaluate((n) => window.__controllerManager.playerControllerSlots.some((x) => x.gamepadIndex === n), k);
  s = await state(page);
  check(s.labPrompt === 'left' && s.panel && !(await joined()) && !s.hasHost, 'left: a free pad’s bumper / trigger press does not join or take the host', { ...s, joined: await joined() });
  await pads.tap(k, 'A', 200);
  await sleep(900);
  s = await state(page);
  check(s.hostPlace === 'P1' && s.p1 && s.p1.index === k && s.p2 && s.p2.index === i && !s.panel && !s.labPrompt, 'left: its ✕ (confirm) joins it, takes the host and Player 1; Player 2 stays', s);
  await page.close();
}

// ── race (lab #196 review): a Versus rider's pedal doesn't strand P1; a spare pad's A rescues it ──
console.log('race');
{
  const { page, pads } = await open([], { width: 1600, height: 900 });
  await clickId(page, 'btn-together');
  await sleep(800);
  await clickId(page, 'btn-versus');
  await page.waitForFunction(() => window._game.lobby._currentStep === window._game.lobby.versusStep, { timeout: 20000 });
  await sleep(600);
  const join = async (model) => { const n = await pads.plug(model); await sleep(500); await pads.tap(n, 'A', 200); await sleep(500); return n; };
  const a = await join('xbox');
  const b = await join('dualsense');
  await clickId(page, 'btn-versus-continue');
  await sleep(800);
  await clickId(page, 'btn-start-ride');
  await page.waitForFunction(() => window._game.state === 'playing' && window._game.mode === 'versus', { timeout: 180000 });
  await sleep(1500);
  await pads.unplug(a);
  await sleep(10600);
  let s = await state(page);
  check(s.labPrompt === 'unavailable' && s.panel && /press ✕ on a spare controller to play as Player 1, or on a rider’s controller to lead the game/.test(s.text), 'race: the host\'s pad gone 10 s: the prompt says what a spare pad and a rider do', s);
  await pads.hold(b, 'RT', true);
  await sleep(1200);
  await pads.hold(b, 'RT', false);
  s = await state(page);
  check(s.labPrompt === 'unavailable' && s.hostPlace === 'P1' && s.p1 && !s.p1.available && s.p2 && s.p2.index === b, 'race: the rider pedals: nothing changes (P1 kept, the rider stays in P2)', s);
  const c = await pads.plug('ds4');
  await sleep(600);
  await pads.tap(c, 'A', 200);
  await sleep(1200);
  s = await state(page);
  const race = await page.evaluate(() => ({ state: window._game.state, rigs: window._game.versusRigs ? window._game.versusRigs.length : 0 }));
  check(s.hostPlace === 'P1' && s.p1 && s.p1.index === c && s.p1.available && s.p2 && s.p2.index === b && !s.panel && race.state === 'playing' && race.rigs === 2, 'race: a spare pad\'s A moves into P1 and rides on (the rider keeps P2)', { ...s, ...race });
  await page.close();
}

// ── versus screen (lab #196 final check): the screen binds no slot on a press; during the
//    prompt a free pad's confirm still joins, takes the host and Player 1, as the prompt says ──
console.log('versus screen');
{
  const { page, pads } = await open([], { width: 1600, height: 900 });
  await clickId(page, 'btn-together');
  await sleep(800);
  await clickId(page, 'btn-versus');
  await page.waitForFunction(() => window._game.lobby._currentStep === window._game.lobby.versusStep, { timeout: 20000 });
  await sleep(600);
  const join = async (model) => { const n = await pads.plug(model); await sleep(500); await pads.tap(n, 'A', 200); await sleep(500); return n; };
  const a = await join('xbox');
  const b = await join('dualsense');
  await pads.unplug(a);
  await sleep(10600);
  let s = await state(page);
  check(s.labPrompt === 'unavailable' && s.panel && /on another controller to play as Player 1/.test(s.text), 'versus screen: the host’s pad gone 10 s: the prompt invites another controller’s confirm', s);
  const seats = () => page.evaluate(() => window._game.lobby._versusPlayers.length);
  const c = await pads.plug('ds4');
  await sleep(600);
  await pads.tap(c, 'RB', 200);
  await sleep(800);
  s = await state(page);
  check(s.labPrompt === 'unavailable' && s.p1 && s.p1.index === null && (await seats()) === 2, 'versus screen: the free pad’s bumper does nothing', { ...s, seats: await seats() });
  await pads.tap(c, 'A', 200);
  await sleep(1500);
  s = await state(page);
  const after = await page.evaluate(() => ({ seats: window._game.lobby._versusPlayers.length, step: window._game.lobby._currentStep === window._game.lobby.versusStep, players: window.__controllerManager.players.length }));
  check(s.hostPlace === 'P1' && s.p1 && s.p1.index === c && s.p1.available && s.p2 && s.p2.index === b && !s.labPrompt && !s.panel && after.seats === 2 && after.step && after.players === 2,
    'versus screen: its ✕ joins, takes the host and Player 1 (Player 1’s seat rides on with it); Player 2 stays; no player is left behind without a controller', { ...s, ...after });
  await page.close();
}

// ── versus screen, four seated (lab #196 final check): no free place to join, a spare pad's
//    confirm still takes Player 1 as the prompt invites ──
console.log('versus screen, four seated');
{
  const { page, pads } = await open([], { width: 1600, height: 900 });
  await clickId(page, 'btn-together');
  await sleep(800);
  await clickId(page, 'btn-versus');
  await page.waitForFunction(() => window._game.lobby._currentStep === window._game.lobby.versusStep, { timeout: 20000 });
  await sleep(600);
  const join = async (model) => { const n = await pads.plug(model); await sleep(500); await pads.tap(n, 'A', 200); await sleep(500); return n; };
  const a = await join('xbox');
  const b = await join('dualsense');
  await join('ds4');
  await join('xbox');
  const four = await page.evaluate(() => ({ seats: window._game.lobby._versusPlayers.length, players: window.__controllerManager.players.length }));
  check(four.seats === 4 && four.players === 4, 'versus screen, four seated: (setup) four pads seated', four);
  await pads.unplug(a);
  await sleep(10600);
  let s = await state(page);
  check(s.labPrompt === 'unavailable' && s.panel && /on another controller to play as Player 1/.test(s.text), 'versus screen, four seated: the prompt invites another controller', s);
  const c = await pads.plug('dualsense');
  await sleep(600);
  await pads.tap(c, 'A', 200);
  await sleep(1500);
  s = await state(page);
  const after = await page.evaluate(() => ({ seats: window._game.lobby._versusPlayers.length, players: window.__controllerManager.players.length }));
  check(s.hostPlace === 'P1' && s.p1 && s.p1.index === c && s.p1.available && s.p2 && s.p2.index === b && !s.labPrompt && !s.panel && after.seats === 4 && after.players === 4,
    'versus screen, four seated: a spare pad’s confirm takes the host and Player 1 (the kept slot there goes); the other riders stay', { ...s, ...after });
  await page.close();
}

// ── steam (lab #196 review): a Steam Controller switched off in the lobby with Player 2 here ──
console.log('steam');
{
  const page = await h.gamePage({ storage: STORAGE, before: async (p) => { await installFakeWebHid(p, [hidDevice.steamPuck('body-1'), hidDevice.puckIdleSibling('puck-idle')]); await installFakeGamepads(p); } });
  const pads = fakePads(page);
  const hid = fakeHid(page);
  const p1Hid = () => page.evaluate(() => { const s = window.__controllerManager.playerControllerSlots.find((x) => x.id === 'P1'); return s && s.hidDevice ? s.hidDevice.__fakeKey : null; });
  await page.waitForFunction(() => window.__controllerManager.hidEntriesWithoutPlayerControllerSlot().some((e) => e.hidActiveSince > 0) || window.__controllerManager.playerControllerSlots.some((x) => x.hidDevice), { timeout: 45000 }).catch(() => {});
  for (let t = 0; t < 40 && (await p1Hid()) !== 'body-1'; t++) { await hid.hold('body-1', FACE_A.steam, true); await sleep(300); }
  await hid.hold('body-1', FACE_A.steam, false);
  await sleep(500);
  await toHostStep(page);
  await sleep(500);
  const x = await pads.plug('xbox');
  await sleep(600);
  await pads.tap(x, 'A', 200);
  await sleep(900);
  let s = await state(page);
  check((await p1Hid()) === 'body-1' && s.p2 && s.p2.index === x && s.hostPlace === 'P1', 'steam: (setup) the Steam Controller is Player 1 and the host; an Xbox pad is Player 2', s);
  await hid.silence('body-1', true);
  await sleep(6500);
  s = await state(page);
  check(s.labPrompt !== 'left' && s.hostPlace === 'P1' && s.p1 && !s.p1.available, 'steam: switched off 6.5 s: no "PLAYER 1 LEFT" (its slot is kept, Unavailable)', s);
  // Unavailable once it has been quiet 4 s ('stopped-reporting'); the prompt 10 s after that.
  await sleep(4000);
  s = await state(page);
  check(!s.labPrompt, 'steam: no prompt before 10 s Unavailable', s);
  await sleep(4500);
  s = await state(page);
  check(s.labPrompt === 'unavailable' && s.panel && /CONTROLLER DISCONNECTED/.test(s.title), 'steam: the "unavailable" prompt 10 s after it became Unavailable', s);
  await hid.silence('body-1', false);
  await sleep(1500);
  s = await state(page);
  check(!s.labPrompt && !s.panel && s.hostPlace === 'P1', 'steam: switched back on: the prompt goes, nothing changed', s);
  await page.close();
}

// ── coop (lab #196 review): a co-op ride: the card sits under the disconnect pause, both read ──
for (const vp of [{ width: 1920, height: 1080, name: 'tv' }, { width: 844, height: 390, name: 'phone' }]) {
  console.log('coop ride ' + vp.name);
  const { page, pads } = await open(['dualsense'], { width: vp.width, height: vp.height });
  await toHostStep(page);
  await sleep(500);
  const i = await pads.plug('xbox');
  await sleep(600);
  await pads.tap(i, 'A');
  await sleep(900);
  await clickId(page, 'btn-host-local-next');
  await sleep(900);
  await clickId(page, 'btn-start-ride');
  const riding = await page.waitForFunction(() => window._game.state === 'playing' && window._game.mode === 'local', { timeout: 180000 }).then(() => true).catch(() => false);
  await sleep(1200);
  await pads.unplug(0);
  await sleep(10800);
  const lay = await page.evaluate(() => {
    const card = document.querySelector('#host-prompt-panel .hpp-card').getBoundingClientRect();
    const ov = document.getElementById('disconnect-overlay');
    const texts = ov ? Array.from(ov.querySelectorAll('*')).filter((e) => e.children.length === 0 && e.textContent.trim() && e.getBoundingClientRect().height > 0).map((e) => e.getBoundingClientRect()) : [];
    const overlap = texts.some((r) => r.bottom > card.top && r.top < card.bottom && r.right > card.left && r.left < card.right);
    return { open: document.getElementById('host-prompt-panel').classList.contains('open'), low: document.getElementById('host-prompt-panel').classList.contains('low'), pause: !!ov && ov.style.display !== 'none',
      fits: card.top >= 0 && card.bottom <= innerHeight, overlap, texts: texts.length, sub: document.getElementById('disconnect-sub').textContent, card: document.getElementById('hpp-status').textContent, alone: !document.getElementById('btn-ride-alone').hidden,
      // One focus only: no pad focus ring shows under the card.
      ringsUnder: Array.from(document.querySelectorAll('.gamepad-focus')).filter((e) => !e.closest('#host-prompt-panel') && e.getBoundingClientRect().height > 0).filter((e) => { const cs = getComputedStyle(e); return cs.outlineStyle !== 'none' || cs.boxShadow !== 'none'; }).length };
  });
  check(/Player 2: press A to play as Player 1. The ride ends and you go back to the lobby./.test(lay.sub) && /Player 2 presses A to play as Player 1 [(]the ride ends/.test(lay.card) && !lay.alone, `coop ${vp.name}: one take-over path: pause and card say Player 2's A plays as Player 1 and ends the ride; no separate take-over button`, lay);
  check(riding && lay.open && lay.low && lay.pause && lay.fits && !lay.overlap, `coop ${vp.name}: mid-ride the card sits under the disconnect pause; both read (${vp.width}x${vp.height})`, lay);
  check(lay.ringsUnder === 0, `coop ${vp.name}: one focus only: the pause under the card shows no focus ring`, lay);
  if (vp.name === 'tv') await h.shot(page, 'host-prompt-coop-ride');
  else await h.shot(page, 'host-prompt-coop-ride-phone');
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
