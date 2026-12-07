// #908 · a phone is a controller: it gets a real lab PlayerControllerSlot (controller-core
// 0.15 phone controllers), so the lab's rules hold for it. A press never takes a phone's
// place, and each InputManager follows only its own place's controller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ControllerManager } from '../../shared/manager.js';
import { slotIn, slotIsPhone, placeHasPhone, bindControllerIn, bindGamepadIn, slotHasController, moveControllerToPlace } from '../../js/controller-places.js';
import { InputManager } from '../../js/input-manager.js';
import { PhoneEntry } from '../../js/phone-controller/phone-entry.js';
import { NAV } from '../../js/phone-controller/pad-protocol.js';

// analytics (a pad's slot names the controller) keeps it in sessionStorage.
if (typeof globalThis.sessionStorage === 'undefined') {
  const m = new Map();
  globalThis.sessionStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

const button = (pressed = false) => ({ pressed, touched: pressed, value: pressed ? 1 : 0 });
/** A fake Gamepad API pad, pressing A or not. */
function pad(index, { press = false } = {}) {
  return { index, id: `Xbox 360 Controller (XInput STANDARD GAMEPAD) #${index}`, connected: true, mapping: 'standard', timestamp: 1 + index,
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => button(press && i === 0)) };
}
/** The game's manager (game.js): four places, every slot kept, one team of up to two. */
const game = () => new ControllerManager({ maxPlayerControllerSlots: 4, unbindPlayerControllerSlotAfterUnavailableMs: Infinity, maxTeams: 1, maxPlayersPerTeam: 2 });
let clock = 1000;
const frame = (mgr, pads) => { clock += 16; pads.forEach((p) => { p.timestamp = clock; }); mgr.ingestFrame(pads, clock); };
const places = (mgr) => mgr.playerControllerSlots.map((s) => `${s.id}:${s.controller && s.controller.kind}`).sort();
/** Player 1's InputManager, as game.js makes it (no keyboard, motion or touch in node). */
const p1Input = (mgr) => {
  const im = new InputManager({ enableKeyboard: false, enableMotion: false, enableTouch: false });
  im.suppressGamepadBadge = true;   // no DOM in node
  im.attachPlace(mgr, 'P1');
  return im;
};

test('a phone bound in place P1 takes it: a pad press binds P2, never P1', () => {
  const mgr = game();
  const phone = mgr.addPhoneController({ name: 'Phone 1' });
  const slot = bindControllerIn(mgr, 'P1', phone, { how: 'qr' });
  assert.equal(slot && slot.id, 'P1');
  assert.ok(slotIsPhone(slot) && placeHasPhone(mgr, 'P1'));
  frame(mgr, [pad(0)]);
  frame(mgr, [pad(0, { press: true })]);
  assert.deepEqual(places(mgr), ['P1:phone', 'P2:gamepad']);
  // The forced binds (boot poll, co-op host step, entering Versus) are refused too.
  assert.equal(bindGamepadIn(mgr, 'P1', pad(0), [pad(0)]), null);
});

test('a dropped phone keeps place P1: a press while it is away binds P2, and it comes back to P1', () => {
  const mgr = game();
  const phone = mgr.addPhoneController({ name: 'Phone 1' });
  bindControllerIn(mgr, 'P1', phone);
  mgr.setPhoneControllerAvailable(phone, false);
  assert.equal(slotHasController(slotIn(mgr, 'P1')), false, 'kept for a disconnected controller');
  frame(mgr, [pad(0)]);
  frame(mgr, [pad(0, { press: true })]);
  assert.deepEqual(places(mgr), ['P1:phone', 'P2:gamepad']);
  mgr.setPhoneControllerAvailable(phone, true);
  assert.equal(slotIn(mgr, 'P1').controller, phone);
});

test('a phone in P2 with a pad in P1: the team is full, another pad press is refused', () => {
  const mgr = game();
  const pads = [pad(0), pad(1)];
  bindGamepadIn(mgr, 'P1', pads[0], pads);
  const phone = mgr.addPhoneController({ name: 'Phone 2' });
  assert.equal(bindControllerIn(mgr, 'P2', phone).id, 'P2');
  let refused = 0;
  mgr.on('controller-refused', () => { refused++; });
  frame(mgr, [pads[0], pad(1)]);
  frame(mgr, [pads[0], pad(1, { press: true })]);
  assert.deepEqual(places(mgr), ['P1:gamepad', 'P2:phone']);
  assert.equal(refused, 1);
});

test('Player 1\'s InputManager follows the phone in its place: the phone drives it, no pad merges in', () => {
  const mgr = game();
  const im = p1Input(mgr);
  // No phone in P1: a phone's input does not reach Player 1.
  im.setPhoneNav(true, NAV.up);
  assert.equal(im.gamepadConnected, false);
  im.setPhonePedals(true, false);
  assert.equal(im._phoneLeft, false);
  const phone = mgr.addPhoneController({ name: 'Phone 1' });
  bindControllerIn(mgr, 'P1', phone);
  assert.equal(im.phoneSlot, true);
  im.setPhoneNav(true, NAV.up | NAV.ok);
  assert.equal(im.gamepadConnected, true, 'the phone menu pad is a gamepad to the menus');
  const gp = im.getGamepadState();
  assert.equal(gp.buttons[12].pressed, true);
  assert.equal(gp.buttons[0].pressed, true);
  assert.equal(gp.id, 'Phone controller');
  im.setPhoneNav(false);
  assert.equal(im.gamepadConnected, false, 'riding: no gamepad, as before');
  assert.equal(im.getGamepadState(), null);
  // The phone leaves place P1: its input stops at once.
  im.setPhoneNav(true, NAV.down);
  mgr.removePhoneController(phone);
  assert.equal(im.phoneSlot, false);
  assert.equal(im._phoneMenu, false);
  assert.equal(im.gamepadConnected, false);
});

test('a pad in place P1 drives Player 1 alone: a phone\'s menu buttons are not merged into it', () => {
  const mgr = game();
  const im = p1Input(mgr);
  const pads = [pad(0)];
  const had = globalThis.navigator.getGamepads;
  try {
    Object.defineProperty(globalThis.navigator, 'getGamepads', { value: () => pads, configurable: true, writable: true });
    bindGamepadIn(mgr, 'P1', pads[0], pads);
    im.setPhoneNav(true, NAV.up);
    const gp = im.getGamepadState();
    assert.ok(gp, 'the pad');
    assert.equal(gp.buttons[12].pressed, false, 'no phone press on the pad');
    assert.equal(im._phoneMenu, false);
  } finally {
    Object.defineProperty(globalThis.navigator, 'getGamepads', { value: had, configurable: true, writable: true });
  }
});

test('a pool phone is a phone controller: Available while here, bound in its seat\'s place, let go with the phone', () => {
  const mgr = game();
  /** A stand-in for its phone controller in the pad room. */
  let hooks = null;
  const host = { link: 'x', status: 'idle', open: async () => 'x', close() {}, reoffer: async () => {}, setMode() {}, cue() {}, setLabel(l) { this.label = l; } };
  const entry = new PhoneEntry(2, {
    manager: mgr,
    makeInput: () => new InputManager({ enableKeyboard: false, enableMotion: false, enableTouch: false, phoneOnly: true }),
    makePhoneController: (n, opts) => { hooks = opts; return host; },
  });
  assert.equal(entry.controller, null);
  hooks.onStatus('connected');
  assert.equal(entry.controller.kind, 'phone');
  assert.equal(entry.controller.available, true);
  assert.equal(mgr.playerControllerSlotOf(entry.controller), null, 'Available, not bound');
  const input = entry.attach('Player 2', 'P2');
  assert.equal(input, entry.input);
  assert.equal(entry.placeId, 'P2');
  hooks.onStatus('waiting');   // dropped: its slot is kept
  assert.equal(entry.controller.available, false);
  assert.equal(entry.placeId, 'P2');
  hooks.onStatus('connected');
  entry.release();
  assert.equal(entry.placeId, null);
  assert.deepEqual(places(mgr), []);
  // Versus: the first free place in order, never one a slot takes.
  const pads = [pad(0), pad(1)];
  bindGamepadIn(mgr, 'P2', pads[1], pads);
  entry.attach('Player 3', ['P2', 'P3', 'P4']);
  assert.equal(entry.placeId, 'P3');
  entry.destroy();
  assert.equal(entry.controller, null);
  assert.deepEqual(mgr.phoneControllers(), []);
  assert.deepEqual(mgr.playerControllerSlots.map((s) => s.id), ['P2'], 'the pad keeps its place');
});

// #909 · Player 1's phone away: a pad's press takes Player 1. Player 2's pad moves up.
test("moveControllerToPlace: Player 2's pad moves up to P1, the phone's kept slot goes", () => {
  const mgr = game();
  const phone = mgr.addPhoneController({ name: 'Phone 1' });
  bindControllerIn(mgr, 'P1', phone, { how: 'qr' });
  mgr.setPhoneControllerAvailable(phone, false);
  frame(mgr, [pad(0)]);
  frame(mgr, [pad(0, { press: true })]);
  assert.deepEqual(places(mgr), ['P1:phone', 'P2:gamepad']);
  const c = slotIn(mgr, 'P2').controller;
  const r = moveControllerToPlace(mgr, c, 'P1');
  assert.equal(r.slot && r.slot.id, 'P1');
  assert.equal(r.fromId, 'P2');
  assert.equal(r.restore, null);
  assert.deepEqual(places(mgr), ['P1:gamepad']);
});

test('moveControllerToPlace: a refused bind in P1 puts both back (the pad when the lab next allows it)', () => {
  const mgr = game();
  const phone = mgr.addPhoneController({ name: 'Phone 1' });
  bindControllerIn(mgr, 'P1', phone, { how: 'qr' });
  mgr.setPhoneControllerAvailable(phone, false);
  frame(mgr, [pad(0)]);
  frame(mgr, [pad(0, { press: true })]);
  const c = slotIn(mgr, 'P2').controller;
  // The lab refuses the pad's bind in P1 (it cannot after the checks; forced here).
  const bind = mgr.bindPlayerControllerSlot.bind(mgr);
  mgr.bindPlayerControllerSlot = (p, ctl, o) => (ctl === c && p.number === 1 ? null : bind(p, ctl, o));
  const r = moveControllerToPlace(mgr, c, 'P1');
  assert.equal(r.slot, null);
  assert.equal(slotIn(mgr, 'P1').controller, phone, 'the phone is kept in P1 again, at once');
  // P2 waits for the lab's idle check (the press that left a place cannot take it back at once):
  // the game calls restore each frame.
  assert.equal(typeof r.restore, 'function');
  assert.equal(r.restore(), false, 'not in the same frame');
  assert.equal(slotIn(mgr, 'P2'), null);
  frame(mgr, [pad(0, { press: true })]);
  assert.equal(r.restore(), true, 'the next frame: back in its place');
  assert.deepEqual(places(mgr), ['P1:phone', 'P2:gamepad']);
  assert.equal(slotIn(mgr, 'P2').controller, c);
});

test('moveControllerToPlace: nothing is unbound when P1 holds a controller that is not a phone', () => {
  const mgr = game();
  const pads = [pad(0), pad(1)];
  bindGamepadIn(mgr, 'P1', pads[0], pads);
  frame(mgr, [pads[0], pad(1)]);
  frame(mgr, [pads[0], pad(1, { press: true })]);
  assert.deepEqual(places(mgr), ['P1:gamepad', 'P2:gamepad']);
  const r = moveControllerToPlace(mgr, slotIn(mgr, 'P2').controller, 'P1');
  assert.equal(r.slot, null);
  assert.equal(r.restore, null);
  assert.deepEqual(places(mgr), ['P1:gamepad', 'P2:gamepad']);
});
