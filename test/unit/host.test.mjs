// Lab #196 · Host: one player leads the game and drives its menus (controller-core 0.16).
// Tandemonium's menus follow the host's controller (js/host-input.js), the host prompt is the
// lab's for any controller (js/host-prompt-ui.js for a controller that is not a phone), and a
// controller that takes the role moves into Player 1 (moveControllerToPlace, #909).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ControllerManager, HOST_PROMPT_AFTER_UNAVAILABLE_MS } from '../../shared/manager.js';
import { slotIn, bindControllerIn, bindGamepadIn, moveControllerToPlace, slotControllerAvailable } from '../../js/controller-places.js';
import { hostMenuInput, hostInPlace, hostSlot } from '../../js/host-input.js';
import { hostPromptText } from '../../js/host-prompt-ui.js';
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

test('the host prompt words: connect, a controller; never remote, plug in, hook up or pair', () => {
  const a = hostPromptText('unavailable', 'Player 1');
  const b = hostPromptText('left', 'Player 1');
  assert.match(a.status, /Connect it again, or press a button on a controller to play as Player 1/);
  assert.match(b.status, /Player 1 left\. Press a button on a controller to play as Player 1/);
  const all = [a.title, a.status, b.title, b.status].join(' ').toLowerCase();
  for (const w of ['remote', 'plug in', 'hook up', 'pair']) assert.ok(!all.includes(w), w);
});
