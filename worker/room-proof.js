// Ride Together room proofs, shared by the relay worker (relay.js) and the API.
//
// The code lives in the controller lab's @usersfirst/rooms-relay now, vendored into
// shared/rooms-relay/ (`npm run sync-rooms-relay`; lab #137). Edit it there, not here.
export * from '../shared/rooms-relay/room-proof.js';

// Rooms wire version 2 (lab #176): on the wire a room's two players are the lab's 'first'
// and 'second' (a relay token's role, the pair proof's fields). Everything the game stores
// keeps its own words, 'captain' and 'stoker': scores.mode, score_contributions.role,
// daily_rides.mode. So the API maps at this edge, and no D1 value changes.
import { partnerFromProof } from '../shared/rooms-relay/room-proof.js';
import { isWireRole, orderOfWireRole, wireRoleOfOrder } from '../shared/rooms-relay/wire-roles.js';

/** The game's stored words for order 0 and 1 in a room. Never change them: D1 holds these values. */
export const ROOM_ROLES = Object.freeze(['captain', 'stoker']);

/** 'captain' | 'stoker' → the wire role, else null. */
export const wireRoleOf = (gameRole) => wireRoleOfOrder(ROOM_ROLES.indexOf(gameRole));
/** A wire role → 'captain' | 'stoker', else null. */
export const gameRoleOf = (wireRole) => ROOM_ROLES[orderOfWireRole(wireRole)] ?? null;
export { isWireRole };

/**
 * partnerFromProof in the game's own words: `myRole` is 'captain' | 'stoker' (what the post
 * and D1 say), and the partner comes back with `role` 'stoker' | 'captain'. The proof itself
 * names the wire roles.
 */
export async function partnerFromProofAs(secret, proof, userId, myRole) {
  const wire = wireRoleOf(myRole);
  if (!wire) return null;
  const partner = await partnerFromProof(secret, proof, userId, wire);
  return partner ? { ...partner, role: gameRoleOf(partner.role) } : null;
}
