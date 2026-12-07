// ============================================================
// The game's four controller places (P1–P4) on the lab's players API
// ============================================================
//
// controller-core 0.11+ (lab #176): a PlayerControllerSlot is the binding of one
// controller to one player and exists only from bind to unbind. A slot has an
// id, the place it takes among `maxPlayerControllerSlots` ('P1' … 'P4'), and
// the manager gives a player's new slot the place of that player's number when
// it is free. Tandemonium names its controller places: P1 is the host's, P2 the
// local stoker's, P2–P4 the versus joiners'. So here a place 'P<k>' is bound by
// binding a slot for the lab player number k, made when there is none.
//
// Nothing here keeps state: every answer is read from the manager.
// ============================================================

/** The place's number: 'P3' → 3. */
export const placeNumber = (id) => Number(String(id || '').slice(1)) || 0;

/** The PlayerControllerSlot that takes the place `id` right now, or null. */
export function slotIn(mgr, id) {
  if (!mgr || !id) return null;
  for (const s of mgr.playerControllerSlots) if (s.id === id) return s;
  return null;
}

/** The lab player of the place `id`: the one with its number, or null. */
export function playerOfPlace(mgr, id) {
  const n = placeNumber(id);
  return (mgr && n && mgr.players.find((p) => p.number === n)) || null;
}

/**
 * Is this slot's controller here? False for no slot, and while the slot is kept
 * for a disconnected controller. (The older API: `state === 'claimed'`.)
 */
export function slotHasController(slot) {
  if (!slot || !slot.exists) return false;
  const c = slot.controller;
  return !c || c.unavailableBecause !== 'disconnected';
}

/**
 * Bind a slot in the place `id` with `run(player)` (one of the manager's
 * bindPlayerControllerSlot… calls). Refused (null) when a slot already takes the
 * place, when the player of that number already has a slot elsewhere, or when no
 * team has room for a new player. The manager picks another place when this one
 * was unbound a moment ago and its controller has not been seen idle yet; the
 * game's seats are named, so that bind is undone and refused, as it always was.
 * @param {import('../shared/manager.js').ControllerManager} mgr
 * @param {string} id  'P1' … 'P4'
 * @param {(player: any) => any} run  → the PlayerControllerSlot, or null
 * @param {{ team?: any }} [opts]  the team a new player joins (default: the lab's placement rule)
 * @returns {import('../shared/manager.js').PlayerControllerSlot|null}
 */
export function bindIn(mgr, id, run, { team } = {}) {
  const number = placeNumber(id);
  if (!mgr || !number || slotIn(mgr, id)) return null;
  let player = playerOfPlace(mgr, id);
  if (player && player.playerControllerSlots.length) return null;
  const made = !player;
  if (made) player = mgr.addPlayer({ id, number, ...(team != null ? { team } : {}) });
  if (!player) return null;
  let slot = run(player) || null;
  if (slot && slot.id !== id) { mgr.unbindPlayerControllerSlot(slot, { reason: 'game' }); slot = null; }
  if (!slot && made) mgr.removePlayer(player);
  return slot;
}

/** Bind the place to an exact Gamepad API pad (older: claimPadForSlot). */
export const bindGamepadIn = (mgr, id, gp, pads, opts) =>
  (gp ? bindIn(mgr, id, (p) => mgr.bindPlayerControllerSlotToGamepad(p, gp, pads || [gp]), opts) : null);

/** Bind the place to a WebHID device (older: claimHidDeviceForSlot). */
export const bindHidDeviceIn = (mgr, id, device, opts) =>
  (device ? bindIn(mgr, id, (p) => mgr.bindPlayerControllerSlotToHidDevice(p, device), opts) : null);

/** Bind the place to the one clean Gamepad API pad in no slot (older: claimFirstAvailable). */
export const bindFirstAvailableGamepadIn = (mgr, id, pads, opts) =>
  bindIn(mgr, id, (p) => mgr.bindPlayerControllerSlotToFirstAvailableGamepad(p, pads), opts);

/**
 * The player leaves the place on purpose (B on a joined player, Back out of a
 * screen): unbind its slot. Reason 'left' arms the short re-bind cooldown on that
 * controller, as the older releaseSlotToPool did. A slot kept for a disconnected
 * controller stays (as before). Returns true when a slot was unbound.
 */
export function leavePlace(mgr, id) {
  const slot = slotIn(mgr, id);
  if (!slot || !slotHasController(slot)) return false;
  return mgr.unbindPlayerControllerSlot(slot, { reason: 'left' });
}
