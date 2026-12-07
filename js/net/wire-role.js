// ============================================================
// The room's roles on the wire (rooms wire version 2, lab #176)
// ============================================================
//
// On the wire a room's two players are the lab's 'first' and 'second'
// (shared/rooms/wire-roles.js): the relay's `role` query parameter, the PeerJS
// ids, a relay token's role and the pair proof's fields. In the game they are
// the Captain and the Stoker, and everything the game keeps says so: the saved
// rooms in localStorage ('tandemonium-rooms'), D1, analytics. So the game's
// words are mapped to the wire's here, at the edge, and nothing stored changes.
//
// Order 0 = the player who opens the room = the Captain; order 1 = the Stoker.
// ============================================================

import { orderOfWireRole, wireRoleOfOrder } from '../../shared/rooms/wire-roles.js';

/** The game's own words for order 0 and 1 in a room. Stored values: never change them. */
export const ROOM_ROLES = Object.freeze(['captain', 'stoker']);

/** 'captain' | 'stoker' → the wire role ('first' | 'second'), else null. */
export const wireRoleOf = (gameRole) => wireRoleOfOrder(ROOM_ROLES.indexOf(gameRole));

/** A wire role → 'captain' | 'stoker', else null. */
export const gameRoleOf = (wireRole) => ROOM_ROLES[orderOfWireRole(wireRole)] ?? null;
