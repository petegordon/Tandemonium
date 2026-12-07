// @usersfirst/rooms — see README.md
import { RoomTransport } from './room-transport.js';
import { withP2P } from './p2p.js';
import { withMedia } from './media.js';

export { RoomTransport, withP2P, withMedia };
// The two roles' wire strings (kept byte-identical) and their order, first and second.
export { WIRE_ROLE_FIRST, WIRE_ROLE_SECOND, WIRE_ROLES, isWireRole, partnerWireRole, orderOfWireRole, wireRoleOfOrder } from './wire-roles.js';
/** The relay room with the PeerJS P2P upgrade. */
export const P2PRoomTransport = withP2P(RoomTransport);
/** …and with camera and microphone calls. */
export const MediaRoomTransport = withMedia(P2PRoomTransport);
