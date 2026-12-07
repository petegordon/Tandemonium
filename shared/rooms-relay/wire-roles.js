// @usersfirst/rooms-relay — the room's two roles as they are on the wire.
//
// WIRE CONSTANTS (wire version 2, rooms-relay 0.3): these exact strings travel and are stored for
// the life of a room: the `role` query parameter, the socket tags, the relay's stored record
// keys, the PeerJS peer ids, the partner-ready message's `role`, a relay token's `role`
// and the pair proof's fields. Every client and the relay must agree on them, so change
// them only together, as a new wire version. They are the lab's words for order 0 and 1:
// the room's first and second player. Wire version 1 (rooms-relay ≤ 0.2, rooms ≤ 0.3) used
// other strings; a room or proof written with them is not read (see README, Wire version 2).

/** Order 0: the player who opens the room. Wire string. */
export const WIRE_ROLE_FIRST = 'first';
/** Order 1: the player who joins it. Wire string. */
export const WIRE_ROLE_SECOND = 'second';
/** Both wire roles, in order. */
export const WIRE_ROLES = Object.freeze([WIRE_ROLE_FIRST, WIRE_ROLE_SECOND]);

/** Is `role` one of the two wire roles? @param {unknown} role */
export const isWireRole = (role) => role === WIRE_ROLE_FIRST || role === WIRE_ROLE_SECOND;
/** The other wire role. @param {string} role */
export const partnerWireRole = (role) => (role === WIRE_ROLE_FIRST ? WIRE_ROLE_SECOND : WIRE_ROLE_FIRST);
/** A wire role's order (0 or 1), or -1. @param {unknown} role */
export const orderOfWireRole = (role) => WIRE_ROLES.indexOf(/** @type {string} */ (role));
/** The wire role for order 0 or 1, else null. @param {number} order */
export const wireRoleOfOrder = (order) => WIRE_ROLES[order] ?? null;
