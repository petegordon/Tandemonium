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
 * for a disconnected controller.
 */
export function slotHasController(slot) {
  if (!slot || !slot.exists) return false;
  const c = slot.controller;
  return !c || c.unavailableBecause !== 'disconnected';
}

/**
 * Does this slot hold a phone controller (controller-core 0.15: a Controller whose kind is
 * 'phone')? Its slot takes a place like any other, so a press never takes that place; what
 * the game reads from it is the phone's own input (relay), never a pad's. True while the
 * slot is kept for a disconnected phone too.
 */
export function slotIsPhone(slot) {
  if (!slot || !slot.exists) return false;
  const c = slot.controller;
  return !!(c && c.kind === 'phone');
}

/** Is there a phone controller in the place `id` (bound, here or kept while it is away)? */
export const placeHasPhone = (mgr, id) => slotIsPhone(slotIn(mgr, id));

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
  // Checked before anything is bound: the place is free and not waiting for idle. A bind
  // that lands in another place and is undone would send bound / unbound for that place.
  if (!mgr || !number || slotIn(mgr, id) || placeAwaitsIdle(mgr, id)) return null;
  let player = playerOfPlace(mgr, id);
  if (player && player.playerControllerSlots.length) return null;
  const made = !player;
  if (made) player = mgr.addPlayer({ id, number, ...(team != null ? { team } : {}) });
  if (!player) return null;
  let slot = run(player) || null;
  // Cannot happen after the checks above (the player's number is the place's); kept so a
  // change in the lab's choice of place never seats a controller in the wrong one.
  if (slot && slot.id !== id) { mgr.unbindPlayerControllerSlot(slot, { reason: 'game' }); slot = null; }
  if (!slot && made) mgr.removePlayer(player);
  return slot;
}

/**
 * Was the place unbound a moment ago, with its controller not seen idle since? The lab
 * binds no slot there until it has (so the press that left a place cannot take it back),
 * and gives a bind from code another place instead.
 */
export function placeAwaitsIdle(mgr, id) {
  const number = placeNumber(id);
  return !!(mgr && number && mgr.isWaitingForControllerIdle(number));
}

/**
 * Back to one team of up to two (leaving Versus). Limits govern joining, never removal:
 * nobody is unbound or removed, the players are only arranged between the lab's two teams
 * before the limit is lowered, and whoever is on the second team keeps their slot.
 *   - Player 1's controller (the slot in place P1) is first on the one team.
 *     The one team's other player stays; when it has room, the second team's lowest
 *     number joins it.
 *   - With no slot in place P1 (Player 1 is on the keyboard), the one team keeps a place
 *     free, so a press, or a bind in place P1, still has a team with room. It holds one
 *     player: the lowest number, the controller the lobby offers as the local second player.
 * @param {import('../shared/manager.js').ControllerManager} mgr
 */
export function backToOneTeam(mgr) {
  if (!mgr || !mgr.configureTeams) return;
  // Room to arrange in: both teams, no size limit that could refuse a move.
  mgr.configureTeams({ maxTeams: 2, maxPlayersPerTeam: 8 });
  const [t1, t2] = mgr.teams;
  const p1 = slotIn(mgr, 'P1');
  const first = p1 ? p1.player : null;
  if (first && first.team !== t1) mgr.movePlayerToTeam(first, t1, { order: 0 });
  const hold = first ? 2 : 1;
  const byNumber = (a, b) => a.number - b.number;
  if (!first) {
    const keep = mgr.players.filter((pl) => pl.team).sort(byNumber)[0];
    if (keep && keep.team !== t1) mgr.movePlayerToTeam(keep, t1, { order: 0 });
    for (const pl of t1.players) if (pl !== keep) mgr.movePlayerToTeam(pl, t2);
  }
  while (t1.players.length > hold) {
    const out = t1.players.filter((pl) => pl !== first).sort(byNumber).pop();
    if (!out || !mgr.movePlayerToTeam(out, t2)) break;
  }
  while (t1.players.length < hold && t2.players.length) {
    if (!mgr.movePlayerToTeam(t2.players.slice().sort(byNumber)[0], t1)) break;
  }
  mgr.configureTeams({ maxTeams: 1, maxPlayersPerTeam: 2 });
}

/** Bind the place to a controller the manager already holds (a phone controller). */
export const bindControllerIn = (mgr, id, controller, { how = 'code', ...opts } = {}) =>
  (controller ? bindIn(mgr, id, (p) => mgr.bindPlayerControllerSlot(p, controller, { how }), opts) : null);

/** Bind the place to an exact Gamepad API pad. */
export const bindGamepadIn = (mgr, id, gp, pads, opts) =>
  (gp ? bindIn(mgr, id, (p) => mgr.bindPlayerControllerSlotToGamepad(p, gp, pads || [gp]), opts) : null);

/** Bind the place to a WebHID device. */
export const bindHidDeviceIn = (mgr, id, device, opts) =>
  (device ? bindIn(mgr, id, (p) => mgr.bindPlayerControllerSlotToHidDevice(p, device), opts) : null);

/** Bind the place to the one clean Gamepad API pad in no slot. */
export const bindFirstAvailableGamepadIn = (mgr, id, pads, opts) =>
  bindIn(mgr, id, (p) => mgr.bindPlayerControllerSlotToFirstAvailableGamepad(p, pads), opts);

/**
 * The player leaves the place on purpose (B on a joined player, Back out of a
 * screen): unbind its slot. Reason 'left' arms the short re-bind cooldown on that
 * controller. A slot kept for a disconnected
 * controller stays (as before). Returns true when a slot was unbound.
 */
export function leavePlace(mgr, id) {
  const slot = slotIn(mgr, id);
  if (!slot || !slotHasController(slot)) return false;
  return mgr.unbindPlayerControllerSlot(slot, { reason: 'left' });
}
