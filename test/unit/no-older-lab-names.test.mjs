// The game uses none of the names the controller lab removes in controller-core 0.14,
// @usersfirst/ui 1.0 and @usersfirst/rooms-relay 1.0 (lab #176 step 8, lab PR #192: the
// "Removed names and what to use" table). This reads the game's own files (not shared/,
// the vendored lab packages) and fails on any of them, comments included, so a new use
// cannot come back unseen.
//
// Two kinds of rule:
//   - a name no game code has a reason to say: matched as a whole word, anywhere;
//   - a common word that was a lab name only on a lab object (`slot.state`,
//     `mgr.slots`, a slot event `'claimed'`): matched only where it is read from one.
//     The game's own words ('claimed' in a smoke's snapshot, a card's `state`, a room's
//     `connected`) are not lab names and are left alone.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SELF = path.relative(ROOT, fileURLToPath(import.meta.url)).replace(/\\/g, '/');

// The game's own code. Left out: shared/ (the vendored lab packages), docs/ (history),
// third-party and generated folders.
const DIRS = ['js', 'css', 'test', 'scripts', 'electron', 'tools', 'worker', 'phone', 'controller', 'dashboard', 'types'];
const SKIP_DIRS = new Set(['node_modules', 'vendor', 'fixtures', '.wrangler', 'dist', 'out']);
const EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.html', '.css']);

/** Whole-word names: [removed name, what to use]. */
const WORDS = [
  // controller-core
  ['getSlot', 'mgr.playerControllerSlots.find((s) => s.id === id)'],
  ['unitForSlot', 'slot.controller'],
  ['releaseReason', "the reason of 'player-controller-slot-unbound'"],
  ['participation', 'a player has no state'],
  ['claimUnitForSlot', 'bindPlayerControllerSlot(player, controller)'],
  ['claimPadForSlot', 'bindPlayerControllerSlotToGamepad(player, gamepad, pads)'],
  ['claimHidDeviceForSlot', 'bindPlayerControllerSlotToHidDevice(player, device)'],
  ['claimFirstAvailable', 'bindPlayerControllerSlotToFirstAvailableGamepad(player, pads)'],
  ['releaseSlotToPool', 'unbindPlayerControllerSlot(slot, { reason, now })'],
  ['autoClaimSuspended', 'bindPlayerControllerSlotOnPress (the inverse)'],
  ['releaseSilentSeats', 'unbindPlayerControllerSlotAfterUnavailableMs'],
  ['unbindPlayerControllerSlotWhenSilent', 'unbindPlayerControllerSlotAfterUnavailableMs'],
  ['slotIds', 'the option maxPlayerControllerSlots'],
  ['playerSlotIds', 'the option maxPlayerControllerSlots'],
  ['silentAfterMs', 'controllerUnavailableAfterMs'],
  ['releaseHoldMs', 'leaveGestureHoldMs'],
  ['reclaimCooldownMs', 'rebindCooldownMs'],
  ['twinClaimHoldMs', 'twinBindHoldMs'],
  ['player-controller-slot-disconnected', "'controller-availability-changed'"],
  ['player-controller-slot-reconnected', "'controller-availability-changed'"],
  ['ControllerUnit', 'Controller'],
  ['allUnits', 'mgr.allControllers()'],
  ['presenceSince', 'controller.available / controller.unavailableBecause'],
  ['hidPresence', 'controller.available / controller.unavailableBecause'],
  ['controllerAvailability', 'controller.available'],
  ['isControllerAvailable', 'controller.available / mgr.playerControllerSlotOf(controller)'],
  ['unitForPad', 'controllerForGamepad(index)'],
  ['unitForDevice', 'controllerForHidDevice(device)'],
  ['connectHidForSlot', 'connectHidDevice({ prompt, playerControllerSlot })'],
  ['slotIdentity', 'playerControllerSlotIdentity(slotOrId)'],
  ['_hidPool', 'hidEntriesWithoutPlayerControllerSlot() / hidEntryWithoutPlayerControllerSlot(device)'],
  ['presentablePoolEntries', 'availableHidEntriesWithoutPlayerControllerSlot()'],
  ['isPresentableEntry', 'isHidEntryAvailable()'],
  ['_awaitingIdle', 'mgr.isWaitingForControllerIdle(player)'],
  ['DEFAULT_SILENT_AFTER_MS', 'DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS'],
  ['electronAutoRequestDevice', 'nothing (it did nothing)'],
  ['unitKey', 'the roster row field controllerKey'],
  ['seatOf', 'positionOf, answering { position }'],
  // @usersfirst/ui
  ['UfSeat', 'UfPlayerController'],
  // @usersfirst/rooms-relay
  ['seatDecision', 'decideRoomPlayerEntry(roomPlayer, connected, who, now)'],
  ['SEAT_HOLD_MS', 'ROOM_PLAYER_HOLD_MS'],
].map(([name, use]) => ({ name, use, re: new RegExp(`(?<![\\w$-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$-])`) }));

// A manager, a slot, a controller, as the game names them in a variable or a property.
const MGR = String.raw`(?:\b(?:mgr|m|manager|\w*[cC]ontrollerManager|_manager))`;
const SLOT = String.raw`(?:\b\w*(?:[sS]lot|[pP]lace)\w*)`;
const CONTROLLER = String.raw`(?:\b\w*(?:[uU]nit|[cC]ontroller)\w*)`;

/** Names that are only a lab name in a place: [what it is, pattern, what to use]. */
const PATTERNS = [
  ['mgr.slots', `${MGR}\\.slots\\b`, 'mgr.playerControllerSlots'],
  ['mgr.units()', `\\.units\\(\\)`, 'mgr.controllers()'],
  ['slot.state / .connected / .unit / .bound / .binding', `${SLOT}\\.(?:state|connected|unit|bound|binding)\\b`, 'slot.exists, slot.controller, slot.controller.available, slot.how, slot.boundAt'],
  ['slot.claim() / .release() / .orphan()', `${SLOT}\\.(?:claim|release|orphan)\\(`, "the manager's bind and unbind calls"],
  ['unit.presence / .connected / .slot', `${CONTROLLER}\\.(?:presence|connected|slot)\\b`, 'controller.available, controller.unavailableBecause, mgr.playerControllerSlotOf(controller)'],
  ["a slot event 'claimed' / 'released' / 'orphaned' / 'presence'", String.raw`\b(?:event|type|evt|ev)\s*[!=]==?\s*['"](?:claimed|released|orphaned|presence)['"]|\.on\(\s*['"](?:claimed|released|orphaned|presence)['"]`, "mgr.on: 'player-controller-slot-bound', 'player-controller-slot-unbound', 'controller-availability-changed'"],
  ["ingestFrame()'s claimed / released / why", String.raw`ingestFrame\([^\n]*\)\s*\.(?:claimed|released|why)\b|\b(?:claimed|released|why)\b[^;\n]*=\s*[\w.]*ingestFrame\(`, 'its bound and unbound ({ slot, reason })'],
  ['the bind option silent', String.raw`bindPlayerControllerSlot\w*\([^\n]*\bsilent\s*:`, 'bindPlayerControllerSlot(player, controller)'],
  ['<uf-seat>, its classes and keyframes', String.raw`uf-seat`, '<uf-player-controller>, uf-player-controller__…, uf-player-controller-pop / -bob'],
  ['the seat attribute of a UI kit element', String.raw`<uf-[\w-]+[^>\n]*\sseat=`, 'position'],
  ['uf-team.seats()', String.raw`\.seats\(\)`, 'playerControllers()'],
  ['the tokens --uf-color-captain / --uf-color-stoker', String.raw`--uf-color-(?:captain|stoker)\b`, '--uf-color-first / --uf-color-second'],
  ['the tones captain / stoker', String.raw`\btone\s*(?:=|:|===?)\s*\\?['"](?:captain|stoker)\b|\bdata-tone=\\?['"]?(?:captain|stoker)\b`, "'first' / 'second'"],
].map(([name, src, use]) => ({ name, use, re: new RegExp(src) }));

function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) yield* files(full); }
    else if (EXTENSIONS.has(path.extname(e.name))) yield full;
  }
}

function gameFiles() {
  const out = [];
  for (const d of DIRS) if (fs.existsSync(path.join(ROOT, d))) out.push(...files(path.join(ROOT, d)));
  for (const e of fs.readdirSync(ROOT)) if (e.endsWith('.html')) out.push(path.join(ROOT, e));
  return out.filter((f) => path.relative(ROOT, f).replace(/\\/g, '/') !== SELF);
}

/** Every hit in one text: [{ line, name, use }]. */
export function olderNamesIn(text) {
  const hits = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const rule of [...WORDS, ...PATTERNS]) if (rule.re.test(line)) hits.push({ line: i + 1, name: rule.name, use: rule.use });
  });
  return hits;
}

test('the rules catch the older names where they were used', () => {
  const caught = [
    'const u = mgr.unitForPad(gp.index);',
    "await this.controllerManager.connectHidForSlot('P1', { prompt: false });",
    'for (const e of this.controllerManager._hidPool.values()) {}',
    'const place = mgr.slots[0]; return place._awaitingIdle;',
    'return m.opts.reclaimCooldownMs || 0;',
    "if (slot.state === 'claimed') go();",
    'if (p1Slot.connected) go();',
    "slot.on((s, event) => { if (event === 'released') gone(); });",
    'const { claimed } = mgr.ingestFrame(pads, now);',
    '<uf-seat seat="Captain"></uf-seat>',
    '<uf-player-controller position="Captain · front seat" tone="captain">',
    ".pl-row[data-tone=\"stoker\"] { --_tone: var(--uf-color-stoker); }",
    "position: { label: 'Captain', tone: 'captain' }",
  ];
  for (const line of caught) assert.ok(olderNamesIn(line).length > 0, `not caught: ${line}`);
  const left = [
    'const id = mgr.playerControllerSlotIdentity(slot);',
    'const id = slotIdentityHidFirst(slot, core);',
    "check(p1.state === 'claimed', 'this smoke names a taken place claimed');",
    "if (this._roomRole === 'captain' && this.net.connected) host();",
    '<uf-player-controller id="host-seat-captain" position="Captain · front seat" tone="first">',
    'for (const s of mgr.playerControllerSlots) if (s.controller.available) n++;',
    "onP1Slot(slot, 'claimed');",
  ];
  for (const line of left) assert.deepEqual(olderNamesIn(line), [], `wrongly caught: ${line}`);
});

test('the game uses no name the controller lab removes (lab #176 step 8)', () => {
  const found = [];
  const list = gameFiles();
  assert.ok(list.length > 100, 'the scan found the game');
  for (const file of list) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    for (const h of olderNamesIn(fs.readFileSync(file, 'utf8'))) found.push(`${rel}:${h.line}  ${h.name}  →  ${h.use}`);
  }
  assert.deepEqual(found, [], `older controller-lab names are still used:\n  ${found.join('\n  ')}\n`);
});
