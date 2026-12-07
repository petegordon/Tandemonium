// controller-places — the game's places P1 to P4 on the lab's players and teams
// (controller-core 0.12, lab #176), against the real ControllerManager.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ControllerManager } from '../../shared/manager.js';
import { slotIn, bindIn, bindGamepadIn, bindFirstAvailableGamepadIn, leavePlace, placeAwaitsIdle, backToOneTeam } from '../../js/controller-places.js';

const button = (pressed = false) => ({ pressed, touched: pressed, value: pressed ? 1 : 0 });
/** A fake Gamepad API pad. */
function pad(index, { press = false } = {}) {
  return { index, id: `Xbox 360 Controller (XInput STANDARD GAMEPAD) #${index}`, connected: true, mapping: 'standard', timestamp: 1 + index,
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => button(press && i === 0)) };
}
/** The game's manager: four places, one team of up to two. */
const game = () => new ControllerManager({ maxPlayerControllerSlots: 4, unbindPlayerControllerSlotAfterUnavailableMs: Infinity, maxTeams: 1, maxPlayersPerTeam: 2 });
/** Versus: two teams of two, players kept when their last slot goes (the lobby's _beginVersusTeams). */
function versus(mgr) { mgr.removePlayerWhenLastPlayerControllerSlotUnbound = false; mgr.configureTeams({ maxTeams: 2, maxPlayersPerTeam: 2 }); }
/** The lobby's _endVersusTeams, for the lab: players with no slot go, then one team of two. */
function leaveVersus(mgr) {
  for (const pl of mgr.players) if (!pl.playerControllerSlots.length) mgr.removePlayer(pl);
  mgr.removePlayerWhenLastPlayerControllerSlotUnbound = true;
  backToOneTeam(mgr);
}
const teams = (mgr) => mgr.teams.map((t) => t.players.map((p) => p.playerControllerSlots.map((s) => s.id).join('+') || `(${p.id})`));
const places = (mgr) => mgr.playerControllerSlots.map((s) => s.id).sort();
let clock = 1000;
/** One frame of the manager with these pads (a press binds, as in the game loop). */
const frame = (mgr, pads) => { clock += 16; mgr.ingestFrame(pads, clock); };

test('bindIn binds the named place for the lab player of that number', () => {
  const mgr = game();
  const pads = [pad(0), pad(1)];
  const s = bindGamepadIn(mgr, 'P2', pads[1], pads);
  assert.equal(s && s.id, 'P2');
  assert.equal(s.player.number, 2);
  assert.equal(bindGamepadIn(mgr, 'P2', pads[0], pads), null, 'a taken place is refused');
  assert.deepEqual(places(mgr), ['P2']);
});

test('bindIn refuses a place that waits for idle, before it binds anything', () => {
  const mgr = game();
  const pads = [pad(0), pad(1)];
  assert.ok(bindGamepadIn(mgr, 'P2', pads[0], pads));
  assert.equal(leavePlace(mgr, 'P2'), true);
  assert.equal(placeAwaitsIdle(mgr, 'P2'), true, 'just left: the place waits for its controller to go idle');
  const events = [];
  mgr.on((type) => { if (/slot-(bound|unbound)|team/.test(type)) events.push(type); });
  assert.equal(bindGamepadIn(mgr, 'P2', pads[1], pads), null);
  assert.deepEqual(events, [], 'no slot was bound in another place and undone, and no player was made');
  assert.deepEqual(places(mgr), []);
  assert.equal(mgr.players.length, 0);
});

test('bindIn: every team full → refused, and the player it would have made is not left behind', () => {
  const mgr = game();
  const pads = [pad(0), pad(1), pad(2)];
  assert.ok(bindGamepadIn(mgr, 'P1', pads[0], pads));
  assert.ok(bindGamepadIn(mgr, 'P2', pads[1], pads));
  assert.equal(bindGamepadIn(mgr, 'P3', pads[2], pads), null);
  assert.equal(mgr.players.length, 2);
});

test('after a versus race with Player 1 on the keyboard, the one team keeps a place for Player 1', () => {
  const mgr = game();
  versus(mgr);
  const host = mgr.addPlayer({ number: 1, team: 'T1' });        // Player 1 on the keyboard: no slot
  const pads = [pad(0), pad(1), pad(2), pad(3)];
  assert.ok(host && bindGamepadIn(mgr, 'P2', pads[0], pads) && bindGamepadIn(mgr, 'P3', pads[1], pads) && bindGamepadIn(mgr, 'P4', pads[2], pads));
  assert.deepEqual(teams(mgr), [['(P1)', 'P3'], ['P2', 'P4']]);
  leaveVersus(mgr);
  assert.deepEqual([mgr.maxTeams, mgr.maxPlayersPerTeam], [1, 2]);
  assert.deepEqual(places(mgr), ['P2', 'P3', 'P4'], 'nobody was unbound');
  assert.deepEqual(teams(mgr)[0], ['P2'], 'the team keeps a place free, and holds the lowest place');
  assert.deepEqual(teams(mgr)[1].slice().sort(), ['P3', 'P4'], 'the others stay on team 2 with their slots');
  // (b) the lobby's forced bind of place P1 works
  const forced = bindFirstAvailableGamepadIn(mgr, 'P1', pads);
  assert.equal(forced && forced.id, 'P1');
  assert.deepEqual(teams(mgr)[0].slice().sort(), ['P1', 'P2']);
});

test('… and a press on a free controller binds it for Player 1 in place P1', () => {
  const mgr = game();
  versus(mgr);
  mgr.addPlayer({ number: 1, team: 'T1' });
  const pads = [pad(0), pad(1)];
  frame(mgr, pads);
  assert.ok(bindGamepadIn(mgr, 'P2', pads[0], pads) && bindGamepadIn(mgr, 'P3', pads[1], pads));
  leaveVersus(mgr);
  assert.deepEqual(teams(mgr), [['P2'], ['P3']], 'one joiner on the team (the lowest place: the local second player), a place kept');
  const free = pad(2, { press: true });
  const all = [...pads, free];
  frame(mgr, all); frame(mgr, all);
  const p1 = slotIn(mgr, 'P1');
  assert.ok(p1, 'the press bound place P1');
  assert.equal(p1.gamepadIndex, 2);
  assert.deepEqual(teams(mgr)[0].slice().sort(), ['P1', 'P2'], '(c) the joiner kept on the team is still there with Player 1');
});

test('two joiners on team 1 and Player 1 (keyboard) on team 2: one moves to team 2, nobody is unbound', () => {
  const mgr = game();
  versus(mgr);
  mgr.addPlayer({ number: 1, team: 'T2' });
  const pads = [pad(0), pad(1)];
  assert.ok(bindIn(mgr, 'P2', (p) => mgr.bindPlayerControllerSlotToGamepad(p, pads[0], pads), { team: 'T1' }));
  assert.ok(bindIn(mgr, 'P3', (p) => mgr.bindPlayerControllerSlotToGamepad(p, pads[1], pads), { team: 'T1' }));
  leaveVersus(mgr);
  assert.deepEqual(teams(mgr), [['P2'], ['P3']]);
  assert.deepEqual(places(mgr), ['P2', 'P3']);
});

test('with Player 1 on a controller the one team is as before: its players stay, team 2 keeps its slots', () => {
  const mgr = game();
  versus(mgr);
  const pads = [pad(0), pad(1), pad(2), pad(3)];
  for (const [i, id] of ['P1', 'P2', 'P3', 'P4'].entries()) assert.ok(bindGamepadIn(mgr, id, pads[i], pads));
  assert.deepEqual(teams(mgr), [['P1', 'P3'], ['P2', 'P4']]);
  leaveVersus(mgr);
  assert.deepEqual(teams(mgr), [['P1', 'P3'], ['P2', 'P4']]);
  assert.deepEqual(places(mgr), ['P1', 'P2', 'P3', 'P4']);
});

test('Player 1 on a controller, alone on team 2: comes first on the one team, which then takes who it has room for', () => {
  const mgr = game();
  versus(mgr);
  const pads = [pad(0), pad(1), pad(2)];
  assert.ok(bindIn(mgr, 'P1', (p) => mgr.bindPlayerControllerSlotToGamepad(p, pads[0], pads), { team: 'T2' }));
  assert.ok(bindIn(mgr, 'P2', (p) => mgr.bindPlayerControllerSlotToGamepad(p, pads[1], pads), { team: 'T1' }));
  assert.ok(bindIn(mgr, 'P3', (p) => mgr.bindPlayerControllerSlotToGamepad(p, pads[2], pads), { team: 'T1' }));
  leaveVersus(mgr);
  assert.deepEqual(teams(mgr), [['P1', 'P2'], ['P3']]);
  // 1 v 1: both fit, and the lab drops the empty second team
  const m2 = game(); versus(m2);
  assert.ok(bindGamepadIn(m2, 'P1', pads[0], pads) && bindGamepadIn(m2, 'P2', pads[1], pads));
  leaveVersus(m2);
  assert.deepEqual(teams(m2), [['P1', 'P2']]);
});
