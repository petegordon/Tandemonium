// Lab #196 · Host: one player leads the game and drives its menus (controller-core 0.16).
// Tandemonium's menus follow the host's controller (js/host-input.js), the host prompt is the
// lab's for any controller (js/host-prompt-ui.js for a controller that is not a phone), and a
// controller that takes the role moves into Player 1 (moveControllerToPlace, #909).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ControllerManager, HOST_PROMPT_AFTER_UNAVAILABLE_MS } from '../../shared/manager.js';
import { slotIn, bindControllerIn, bindGamepadIn, moveControllerToPlace, slotControllerAvailable } from '../../js/controller-places.js';
import { hostMenuInput, hostInPlace, hostSlot } from '../../js/host-input.js';
import { hostPromptText, confirmLabelFor } from '../../js/host-prompt-ui.js';
import { PHONE_ONE_PROMPT_MS } from '../../js/phone-controller/phone-pad-ui.js';

if (typeof globalThis.sessionStorage === 'undefined') {
  const m = new Map();
  globalThis.sessionStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

const button = (pressed = false) => ({ pressed, touched: pressed, value: pressed ? 1 : 0 });
function pad(index, { press = false } = {}) {
  return { index, id: `Xbox 360 Controller (XInput STANDARD GAMEPAD) #${index}`, connected: true, mapping: 'standard', timestamp: 1 + index,
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => button(press && i === 0)) };
}
const game = () => new ControllerManager({ maxPlayerControllerSlots: 4, unbindPlayerControllerSlotAfterUnavailableMs: Infinity, maxTeams: 1, maxPlayersPerTeam: 2 });
let clock = 1000;
const frame = (mgr, pads, ms = 16) => { clock += ms; pads.forEach((p) => { if (p) p.timestamp = clock; }); mgr.ingestFrame(pads, clock); };
const places = (mgr) => mgr.playerControllerSlots.map((s) => `${s.id}:${s.controller && s.controller.kind}`).sort();

test('the prompt time is the lab\'s one constant (10 s); the phone panel uses it', () => {
  assert.equal(HOST_PROMPT_AFTER_UNAVAILABLE_MS, 10000);
  assert.equal(PHONE_ONE_PROMPT_MS, HOST_PROMPT_AFTER_UNAVAILABLE_MS);
});

test('the first player to join is the host; Player 2 is not', () => {
  const mgr = game();
  const pads = [pad(0), pad(1)];
  bindGamepadIn(mgr, 'P1', pads[0], pads);
  frame(mgr, pads);
  frame(mgr, [pads[0], pad(1, { press: true })]);
  assert.deepEqual(places(mgr), ['P1:gamepad', 'P2:gamepad']);
  assert.equal(mgr.host, slotIn(mgr, 'P1').player);
  assert.ok(hostInPlace(mgr, 'P1'));
  assert.equal(mgr.isHostController(slotIn(mgr, 'P2').controller), false);
});

test("moveControllerToPlace: P1 kept for a disconnected pad: Player 2's pad moves up, the kept slot goes", () => {
  const mgr = game();
  const pads = [pad(0), pad(1)];
  bindGamepadIn(mgr, 'P1', pads[0], pads);
  frame(mgr, pads);
  frame(mgr, [pads[0], pad(1, { press: true })]);
  frame(mgr, [null, pad(1)]);   // P1's pad disconnects: its slot is kept
  assert.equal(slotControllerAvailable(slotIn(mgr, 'P1')), false);
  const c = slotIn(mgr, 'P2').controller;
  const r = moveControllerToPlace(mgr, c, 'P1');
  assert.equal(r.slot && r.slot.id, 'P1');
  assert.deepEqual(places(mgr), ['P1:gamepad']);
  assert.equal(slotIn(mgr, 'P1').controller, c);
  assert.equal(mgr.host, slotIn(mgr, 'P1').player, 'the moved controller\'s player (made in P1) is the host');
});

test('the host prompt for a pad: 10 s after it disconnects; P2\'s press makes P2 the host', () => {
  const mgr = game();
  const pads = [pad(0), pad(1)];
  bindGamepadIn(mgr, 'P1', pads[0], pads);
  frame(mgr, pads);
  frame(mgr, [pads[0], pad(1, { press: true })]);
  frame(mgr, [null, pad(1)]);
  const p2 = slotIn(mgr, 'P2').player;
  frame(mgr, [null, pad(1)], 9000);
  assert.equal(mgr.hostPrompt, null, 'not at 9 s');
  frame(mgr, [null, pad(1)], 1100);
  assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'unavailable');
  const events = [];
  mgr.on('host-changed', (e) => events.push(e));
  frame(mgr, [null, pad(1, { press: true })]);
  assert.equal(mgr.host, p2);
  assert.equal(events[0].reason, 'prompt');
  assert.equal(events[0].controller, slotIn(mgr, 'P2').controller);
});

test('a Versus team switch keeps the host', () => {
  const mgr = game();
  const pads = [pad(0), pad(1)];
  bindGamepadIn(mgr, 'P1', pads[0], pads);
  frame(mgr, pads);
  const host = mgr.host;
  mgr.configureTeams({ maxTeams: 2, maxPlayersPerTeam: 2 });
  assert.ok(mgr.movePlayerToTeam(host, mgr.teams[1]));
  assert.equal(mgr.host, host);
  assert.ok(hostInPlace(mgr, 'P1'));
});

test('hostMenuInput: Player 1\'s input while the host is in P1 (or none); the host\'s place\'s input otherwise', () => {
  const mgr = game();
  const p1 = { gamepadConnected: true, getGamepadState: () => 'p1-pad', _gpSwapAB: false };
  const p2 = { slotId: 'P2', gamepadConnected: true, getGamepadState: () => 'p2-pad', _gpSwapAB: true };
  const menu = hostMenuInput({ mgr, p1: () => p1, inputs: () => [p2] });
  assert.equal(menu.getGamepadState(), 'p1-pad', 'no host yet: Player 1\'s, as before');
  const phone = mgr.addPhoneController({ name: 'Phone 1' });
  bindControllerIn(mgr, 'P1', phone, { how: 'qr' });
  const other = mgr.addPhoneController({ name: 'Phone 2' });
  bindControllerIn(mgr, 'P2', other, { how: 'qr' });
  assert.equal(hostSlot(mgr).id, 'P1');
  assert.equal(menu.getGamepadState(), 'p1-pad');
  mgr.setHost(slotIn(mgr, 'P2').player);
  assert.equal(menu.getGamepadState(), 'p2-pad', 'the host in P2: Player 2\'s input drives the menus');
  assert.equal(menu._gpSwapAB, true);
  assert.equal(menu.target, p2);
  // A place no InputManager reads: the controller itself.
  const bare = hostMenuInput({ mgr, p1: () => p1, inputs: () => [] });
  assert.equal(bare.gamepadConnected, true);
  mgr.setPhoneControllerAvailable(other, false);
  assert.equal(bare.gamepadConnected, false);
  assert.equal(bare.getGamepadState(), null);
});

test('the host prompt words per case: connect, the confirm glyph; never remote, plug in, hook up or pair', () => {
  const a = hostPromptText({ reason: 'unavailable', who: 'Player 1', confirm: 'A' });
  const b = hostPromptText({ reason: 'left', who: 'Player 1', confirm: '✕', phones: true });
  const c = hostPromptText({ reason: 'unavailable', who: 'Player 3', target: null, confirm: 'A or ✕' });
  const d = hostPromptText({ reason: 'unavailable', who: 'Player 1', device: 'phone', versusRace: true });
  assert.match(a.status, /Player 1’s controller disconnected. Connect it again, or press A on another controller to play as Player 1./);
  assert.match(b.status, /Player 1 left. Press ✕ on a controller to play as Player 1, or tap Become host on a phone controller./);
  assert.match(c.status, /Player 3’s controller disconnected. Connect it again, or press A or ✕ on another controller to lead the game./, 'Player 1 is someone else’s: no "play as Player 1"');
  assert.match(d.status, /press A on a spare controller to play as Player 1, or on a rider’s controller to lead the game/);
  assert.match(b.title, /PLAYER 1 LEFT/);
  const all = [a, b, c, d].map((x) => x.title + ' ' + x.status).join(' ').toLowerCase();
  for (const w of ['remote', 'plug in', 'hook up', 'pair']) assert.ok(!all.includes(w), w);
});

test('confirmLabelFor: ✕ for PlayStation, A for the rest, both when both are here', () => {
  assert.equal(confirmLabelFor([]), 'A');
  assert.equal(confirmLabelFor(['xbox', 'steam']), 'A');
  assert.equal(confirmLabelFor(['playstation']), '✕');
  assert.equal(confirmLabelFor(['playstation', 'xbox', 'playstation']), '✕ or A');
});

test('owner: only the confirm button takes the host (a pedal or bumper on P2 does not; A does)', () => {
  const mgr = game();
  const pads = [pad(0), pad(1)];
  bindGamepadIn(mgr, 'P1', pads[0], pads);
  frame(mgr, pads);
  frame(mgr, [pads[0], pad(1, { press: true })]);
  frame(mgr, [null, pad(1)]);
  frame(mgr, [null, pad(1)], 10100);
  assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'unavailable');
  const host = mgr.host;
  for (const i of [7, 6, 4, 5, 1, 2, 3, 12, 9]) {
    const q = pad(1); q.buttons[i] = button(true);
    frame(mgr, [null, q]);
    frame(mgr, [null, pad(1)]);
    assert.equal(mgr.host, host, `button ${i} does not take it`);
  }
  assert.ok(mgr.hostPrompt, 'the prompt stays');
  frame(mgr, [null, pad(1, { press: true })]);
  assert.equal(mgr.host, slotIn(mgr, 'P2').player, 'A takes it');
});

test('owner: the "left" prompt has no DONE; a phone controller counts as a taker and takes it with Become host', () => {
  const mgr = game();
  const pads = [pad(0)];
  const phone1 = mgr.addPhoneController({ name: 'Phone 1' });
  bindControllerIn(mgr, 'P1', phone1, { how: 'qr' });
  bindGamepadIn(mgr, 'P2', pads[0], pads);
  frame(mgr, pads);
  const free = mgr.addPhoneController({ name: 'Phone 2' });
  mgr.unbindPlayerControllerSlot(slotIn(mgr, 'P1'), { reason: 'game', cooldown: false });
  mgr.removePhoneController(phone1);
  frame(mgr, pads);
  assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'left');
  assert.equal(mgr.dismissHostPrompt(), false, 'no DONE on "left"');
  assert.ok(mgr.hostPrompt);
  assert.ok(mgr.hostTakerConnected(), 'the free phone counts');
  const p = mgr.takeHostWithController(free);
  assert.ok(p && mgr.host === p, 'Become host: the phone’s new player is the host');
  assert.equal(mgr.hostPrompt, null);
});

test('showHostPrompt: a game that undid a take shows the prompt again at once', () => {
  const mgr = game();
  const pads = [pad(0)];
  bindGamepadIn(mgr, 'P1', pads[0], pads);
  frame(mgr, pads);
  assert.equal(typeof mgr.showHostPrompt, 'function');
  assert.equal(mgr.showHostPrompt('unavailable'), true, 'a game may show it again at once');
  assert.equal(mgr.showHostPrompt('unavailable'), false, 'not twice');
});

test('owner: solo, no other controller: no prompt past 10 s; a second pad connects: the prompt', () => {
  const mgr = game();
  const pads = [pad(0)];
  bindGamepadIn(mgr, 'P1', pads[0], pads);
  frame(mgr, pads);
  frame(mgr, [null]);
  frame(mgr, [null], 11000);
  assert.equal(mgr.hostPrompt, null, 'no other controller: no prompt');
  frame(mgr, [null, pad(1)]);
  assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'unavailable', 'a second pad: the prompt');
});

test('owner: under the "left" prompt a free pad\'s trigger or bumper neither joins nor takes the host; its A does', () => {
  const mgr = game();
  const pads = [pad(0), pad(1)];
  bindGamepadIn(mgr, 'P1', pads[0], pads);
  frame(mgr, pads);
  frame(mgr, [pads[0], pad(1, { press: true })]);
  frame(mgr, [pads[0], pad(1)]);
  mgr.unbindPlayerControllerSlot(slotIn(mgr, 'P1'), { reason: 'game', cooldown: false });
  const free = () => [null, pad(1), pad(2)];
  frame(mgr, free());
  assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'left');
  for (const i of [7, 6, 5, 4]) {
    const f = free(); f[2].buttons[i] = button(true);
    frame(mgr, f);
    frame(mgr, free(), 1100);
    assert.ok(!mgr.playerControllerSlots.some((s) => s.gamepadIndex === 2), `button ${i} does not join`);
  }
  assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'left');
  const f = free(); f[2] = pad(2, { press: true });
  frame(mgr, f);
  const s = mgr.playerControllerSlots.find((x) => x.gamepadIndex === 2);
  assert.ok(s && mgr.host === s.player, 'A joins and takes the host');
  assert.equal(mgr.hostPrompt, null);
});
