// @usersfirst/rooms-relay — the room relay: a Cloudflare Worker + Durable Object (lab #137)
//
// Lifted from Tandemonium's worker/relay.js with its behaviour unchanged. A game deploys it
// from its own Worker entry (so the Durable Object class is exported under the game's own
// name) and sets what is its own in env:
//   ROOM_BINDING       name of the Durable Object binding (default "ROOM")
//   ROOM_CODE_PATTERN  a regular expression's source for the room codes it accepts
//                      (default: 4 to 16 of A-Z, 0-9 and "-")
//   ALLOWED_ORIGINS    comma-separated origins for CORS; the first is the fallback. localhost
//                      and 127.0.0.1 are always allowed.
//   RELAY_NAME         the word in the health line ("<name> Relay OK")
// and, as before: RELAY_SECRET, TURN_KEY_ID, TURN_KEY_API_TOKEN, ANALYTICS, RELAY_IP_LIMITER.
//
// Who may be in a room (2026-11-17): a room has two players, first and second, one in
// each role (wire-roles.js: the wire strings stay as deployed). A role's place in the room belongs to the first connection that enters in it —
// known by its account (a valid relay token) or, for a guest, the device it dialled from.
// While that player is connected, and for ROOM_PLAYER_HOLD_MS after it leaves, only that
// account or device may enter in that role again (its own reconnects and re-dials replace
// the old socket as before). Anyone else is told the room is full and closed.
// A relay token that is present must be genuine and for this room and role.
// With both players here the room hands them a pair proof (room-proof.js) for their
// score posts, and a P2P key so only they can find each other's peer ids.
// TURN credentials go only to a player in the room while both players are here: the
// direct connection they are for needs two players. They last an hour.
//
// Words (lab #176, docs/CONTROLLERS-AND-PLAYERS.md). The relay knows players and their
// roles; it knows nothing about controllers. What 0.1 called a "seat" is a player's place
// in the room in one role, and its record is a RoomPlayer. The stored record keeps its 0.1
// names (key 'seats', field 'releasedAt') and is mapped where it is read and written, in
// roomPlayersFromStorage() and roomPlayersToStorage() below.
//
// Wire version 2 (0.3): the role strings are the ones in wire-roles.js. A room's stored
// record lives as long as the room (ROOM_TTL_MS after its last use). An entry stored under
// a wire-version-1 role is not read: roomPlayersFromStorage() and _touch() keep only the
// two wire roles (and p2p), so it is dropped at the next write. At worst a player who was
// in a room before the deploy is not held for ROOM_PLAYER_HOLD_MS and its name is not
// shown in "waiting"; nothing fails.
//
// Each socket has a frame size limit and a message budget. Only the relay itself speaks in
// text control frames ('partner-ready', 'waiting', 'disconnect'), so a player's text frame is
// forwarded only in the one form players ever used: {type:'relay', data:[bytes]}.

import { guestKey, readToken, signPairProof, ROOM_PLAYER_HOLD_MS } from './room-proof.js';
import { WIRE_ROLE_FIRST, WIRE_ROLE_SECOND, WIRE_ROLES, isWireRole, partnerWireRole } from './wire-roles.js';

const ROOM_TTL_MS = 30 * 60 * 1000; // 30 minutes
/** A relay token's signature is what matters; one that expired during a long ride still names its account. */
const TOKEN_GRACE_S = 24 * 3600;
/** How long TURN credentials last. A client asks for new ones when it next connects. */
const TURN_TTL_S = 3600;
/** The largest frame forwarded. A game's largest (a profile) is a few KB. */
const MAX_FRAME_BYTES = 64 * 1024;
/** Per socket, per second. A ride sends about 60 (state and lean at 30 Hz each) plus pedals. */
const MSG_RATE = 240;
const MSG_BURST = 480;
/** The room's expiry is pushed back at most this often: it is a storage write. */
const ALARM_REFRESH_MS = 60 * 1000;
/** Close code + reason for "both players' places are taken". */
// (Not exported: a Worker's main module may export only handlers and classes.)
const ROOM_FULL_CODE = 4009;
const ROOM_FULL_REASON = 'room-full';

/** A device id from the query: what the game's analytics id looks like, or null. */
export function cleanDevice(raw) {
    return typeof raw === 'string' && /^[A-Za-z0-9_.:-]{8,64}$/.test(raw) ? raw : null;
}

/**
 * The room's record of the player in one role.
 * @typedef {object} RoomPlayer
 * @property {string|null} sub      the account (from a relay token), or null for a guest
 * @property {number|null} [lid]    #783: the login the player entered with
 * @property {string|null} device   the device it dialled from
 * @property {string|null} gk       a guest's key (room-proof.js)
 * @property {number|null} leftAt   when its last socket closed; null while it is connected
 */

/**
 * STORAGE → JS, the one place the stored names are read. The Durable Object's record keeps
 * its 0.1 names, because rooms written by a deployed relay must stay readable: the storage
 * key is 'seats' (see Room._readRoomPlayers) and each role's record has `releasedAt`.
 * In JS that field is `leftAt`. The two wire roles and `p2p` pass as they are; any other key
 * (a wire-version-1 role) is dropped.
 * @param {object|null|undefined} stored  { first?: {…, releasedAt}, second?: {…, releasedAt}, p2p? }
 * @returns {{first?: RoomPlayer, second?: RoomPlayer, p2p?: string}}
 */
export function roomPlayersFromStorage(stored) {
    const roomPlayers = {};
    for (const [key, value] of Object.entries(stored || {})) {
        if (key !== 'p2p' && !isWireRole(key)) continue;
        if (value && typeof value === 'object') {
            const { releasedAt, ...rest } = value;
            roomPlayers[key] = { ...rest, leftAt: releasedAt ?? null };
        } else roomPlayers[key] = value;
    }
    return roomPlayers;
}

/**
 * JS → STORAGE, the one place the stored names are written: `leftAt` goes back to
 * `releasedAt`. The opposite of roomPlayersFromStorage().
 * @param {{first?: RoomPlayer, second?: RoomPlayer, p2p?: string}} roomPlayers
 */
export function roomPlayersToStorage(roomPlayers) {
    const stored = {};
    for (const [key, value] of Object.entries(roomPlayers || {})) {
        if (value && typeof value === 'object') {
            const { leftAt, ...rest } = value;
            stored[key] = { ...rest, releasedAt: leftAt ?? null };
        } else stored[key] = value;
    }
    return stored;
}

/**
 * May this connection enter the room in a role? `roomPlayer` is the room's record for that
 * role (or null), `connected` whether a socket is open in it now.
 * → 'owner' (the place is theirs), 'free' (a new player), 'full' (it is someone else's).
 * @param {RoomPlayer|null} roomPlayer
 * @param {boolean} connected
 * @param {{sub?: string|null, device?: string|null}} who
 * @param {number} now
 */
export function decideRoomPlayerEntry(roomPlayer, connected, who, now) {
    if (roomPlayer) {
        const mine = (who.sub && roomPlayer.sub && String(who.sub) === String(roomPlayer.sub))
            || (who.device && roomPlayer.device && who.device === roomPlayer.device);
        if (mine) return 'owner';
        const held = connected || (roomPlayer.leftAt != null && now - roomPlayer.leftAt < ROOM_PLAYER_HOLD_MS);
        if (held) return 'full';
    }
    return 'free';
}

/**
 * @deprecated since 0.2: use decideRoomPlayerEntry(). The same decision, for a record in its
 * stored shape (`releasedAt`). Removed with the next major version (lab #176).
 */
export function seatDecision(seat, open, who, now) {
    return decideRoomPlayerEntry(seat ? roomPlayersFromStorage({ [WIRE_ROLE_FIRST]: seat })[WIRE_ROLE_FIRST] : null, open, who, now);
}

const DEFAULT_ROOM_CODE = /^[A-Z0-9-]{4,16}$/;
/**
 * A room code this relay accepts. `pattern` is env.ROOM_CODE_PATTERN (a regular expression's
 * source, e.g. "^TNDM-[A-Z0-9]{4}$"); without one, 4 to 16 of A-Z, 0-9 and "-". A pattern that
 * does not compile accepts nothing.
 */
export function isRoomCode(v, pattern) {
    if (typeof v !== 'string') return false;
    if (!pattern) return DEFAULT_ROOM_CODE.test(v);
    try { return new RegExp(pattern).test(v); } catch (e) { return false; }
}

/**
 * What to forward for a player's frame, or null to drop it. Binary frames pass as they are, up
 * to the size limit. A text frame passes only as {type:'relay', data:[bytes]}, rebuilt here,
 * so nothing a player sends can read as one of the relay's own control frames.
 */
export function relayFrame(message) {
    if (typeof message === 'string') {
        if (message.length > MAX_FRAME_BYTES) return null;
        let m;
        try { m = JSON.parse(message); } catch (e) { return null; }
        if (!m || m.type !== 'relay' || !Array.isArray(m.data)) return null;
        return JSON.stringify({ type: 'relay', data: m.data });
    }
    const size = message ? message.byteLength : 0;
    return size > 0 && size <= MAX_FRAME_BYTES ? message : null;
}

/** Are two short strings the same? (Every character is compared, so timing says nothing.) */
function sameText(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
}
function randomKey() {
    const b = crypto.getRandomValues(new Uint8Array(12));
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
// #694 · the room remembers when it was last used and when each role's player was last here (and the
// name it gave), for a week, so a joiner or a rejoin can hear "Room ABCD hasn't been used for
// 2 h" or "Pete was here 3 min ago" even on a device with no history. Only a few small fields;
// an old client ignores them (they ride on the 'waiting' message it already reads by type).
const ROOM_META_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** A display name from the query: trimmed, no control characters, at most 32 characters. */
export function cleanName(raw) {
    if (typeof raw !== 'string') return null;
    const n = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 32);
    return n || null;
}

export class Room {
    constructor(state, env) {
        this.state = state;
        this.env = env;
        this._meta = undefined;      // #694 · { createdAt, lastUsedAt, seen: { first?: {at, name}, second?: {at, name} } } | null
        /** @type {WeakMap<object, {t: number, at: number}>} */
        this._buckets = new WeakMap();
        this._alarmAt = 0;
    }

    /** A token bucket per socket: a flood is dropped, not forwarded. */
    _withinRate(ws) {
        const now = Date.now();
        let b = this._buckets.get(ws);
        if (!b) { b = { t: MSG_BURST, at: now }; this._buckets.set(ws, b); }
        b.t = Math.min(MSG_BURST, b.t + ((now - b.at) * MSG_RATE) / 1000);
        b.at = now;
        if (b.t < 1) return false;
        b.t -= 1;
        return true;
    }

    /** #694 · the room's record (cached; null for a room never used). Storage trouble = no record. */
    async _readMeta() {
        if (this._meta === undefined) {
            try { this._meta = (await this.state.storage.get('meta')) || null; } catch (e) { this._meta = null; }
        }
        return this._meta;
    }

    /** #694 · the room is in use now, and `role` (with `name`, if given) is here. */
    async _touch(role, name) {
        const now = Date.now();
        const prev = await this._readMeta();
        // Only the two wire roles: an entry under a wire-version-1 role is dropped here.
        const seen = Object.fromEntries(WIRE_ROLES.filter((r) => prev && prev.seen && prev.seen[r]).map((r) => [r, prev.seen[r]]));
        if (role) seen[role] = { at: now, name: name || (seen[role] && seen[role].name) || null };
        this._meta = { createdAt: (prev && prev.createdAt) || now, lastUsedAt: now, seen };
        try { await this.state.storage.put('meta', this._meta); } catch (e) { /* the record is a nicety */ }
    }

    /**
     * The player in each role, and the room's P2P key: { first?: RoomPlayer, second?: …, p2p? }.
     * Stored under the key 'seats' (its 0.1 name, kept: see roomPlayersFromStorage).
     */
    async _readRoomPlayers() {
        if (this._roomPlayers === undefined) {
            try { this._roomPlayers = roomPlayersFromStorage(await this.state.storage.get('seats')); } catch (e) { this._roomPlayers = {}; }
        }
        return this._roomPlayers;
    }

    async _writeRoomPlayers() {
        try { await this.state.storage.put('seats', roomPlayersToStorage(this._roomPlayers)); } catch (e) { /* kept in memory */ }
    }

    /** Is a socket open in this role now? */
    _roleConnected(role, except = null) {
        return this.state.getWebSockets(role).some((s) => s !== except && s.readyState === 1);
    }

    /**
     * GET /turn on the room: TURN credentials for a player in the room whose partner is here too.
     * The proof is the room's P2P key, which the relay hands only to the two connected players
     * (in partner-ready) and replaces when a new player takes a role.
     */
    async _turn(url) {
        const role = url.searchParams.get('role');
        const key = url.searchParams.get('key') || '';
        const roomPlayers = await this._readRoomPlayers();
        const roomPlayer = isWireRole(role) ? roomPlayers[role] : null;
        const partner = partnerWireRole(role);
        if (!roomPlayer || !roomPlayers.p2p || !sameText(key, roomPlayers.p2p) || !this._roleConnected(role) || !this._roleConnected(partner)) {
            return new Response(JSON.stringify({ error: 'Not in this room' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
        }
        const resp = await fetch(
            `https://rtc.live.cloudflare.com/v1/turn/keys/${this.env.TURN_KEY_ID}/credentials/generate-ice-servers`,
            {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${this.env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ ttl: TURN_TTL_S }),
            }
        );
        return new Response(await resp.text(), { status: resp.ok ? 200 : 502, headers: { 'Content-Type': 'application/json' } });
    }

    async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === '/turn-credentials') return this._turn(url);
        const role = url.searchParams.get('role');
        if (!role || !isWireRole(role)) {
            return new Response('Invalid role', { status: 400 });
        }
        const room = url.searchParams.get('room') || this.state.id.toString();

        // A relay token, when sent, must be genuine and for this room and role.
        let sub = null;
        let lid = null;
        const token = url.searchParams.get('token');
        if (token && this.env.RELAY_SECRET) {
            let payload;
            try { payload = await readToken(token, this.env.RELAY_SECRET, TOKEN_GRACE_S); } catch (e) {
                return new Response('Invalid token', { status: 403 });
            }
            if (payload.room !== room || payload.role !== role) {
                return new Response('Token mismatch', { status: 403 });
            }
            sub = payload.sub != null ? String(payload.sub) : null;
            lid = Number.isInteger(payload.lid) ? payload.lid : null;   // #783: the login this player entered with
        }
        const device = cleanDevice(url.searchParams.get('device'));
        const gk = !sub && device && this.env.RELAY_SECRET ? await guestKey(this.env.RELAY_SECRET, device) : null;

        // Whose place is it? (Decided before the stale sockets close; see below.)
        const roomPlayers = await this._readRoomPlayers();
        const decision = decideRoomPlayerEntry(roomPlayers[role] || null, this._roleConnected(role), { sub, device }, Date.now());

        // #694: what the room knew BEFORE this connection (read first: touching it changes it).
        // Read before the stale sockets close: from there to acceptWebSocket must not await, or a
        // replaced socket's close sees no socket in the role and tells the partner "disconnect" (#620).
        const prior = await this._readMeta();
        const partnerRoleForMeta = partnerWireRole(role);
        const partnerSeen = prior && prior.seen && prior.seen[partnerRoleForMeta];

        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);

        if (decision === 'full') {
            // The place is another player's: say so and close. Nothing of the room is sent.
            server.accept();
            try { server.send(JSON.stringify({ type: ROOM_FULL_REASON })); } catch (e) {}
            server.close(ROOM_FULL_CODE, ROOM_FULL_REASON);
            return new Response(null, { status: 101, webSocket: client });
        }
        const prev = roomPlayers[role];
        const newPlayer = decision === 'free';
        roomPlayers[role] = {
            sub: sub || (newPlayer ? null : prev.sub || null),
            lid: sub ? lid : (newPlayer ? null : prev.lid ?? null),
            device: device || (newPlayer ? null : prev.device || null),
            gk: sub ? null : (gk || (newPlayer ? null : prev.gk || null)),
            leftAt: null,
        };
        // A new player in a role: a new P2P key, so an earlier player can't find the peers.
        if (newPlayer || !roomPlayers.p2p) roomPlayers.p2p = randomKey();

        // Close stale sockets for same role (reconnection dedup)
        const existing = this.state.getWebSockets(role);
        for (const sock of existing) {
            try { sock.close(1000, 'replaced'); } catch (e) {}
        }

        this.state.acceptWebSocket(server, [role]);
        const myName = cleanName(url.searchParams.get('name'));
        await this._writeRoomPlayers();          // after accept: safe to await
        await this._touch(role, myName);

        // Reset room TTL on new connection
        this._alarmAt = Date.now();
        await this.state.storage.setAlarm(this._alarmAt + ROOM_TTL_MS);

        // Notify both sides when partner is already connected
        const partnerRole = partnerWireRole(role);
        const partnerSockets = this.state.getWebSockets(partnerRole);
        const partnerReady = [];
        for (const sock of partnerSockets) {
            partnerReady.push(sock);
        }

        if (partnerReady.length > 0) {
            // Both players here: a pair proof for their score posts, the P2P key, and each
            // side's guest key (a guest partner's pair record is found by it, never by device id).
            const first = roomPlayers[WIRE_ROLE_FIRST] || {};
            const second = roomPlayers[WIRE_ROLE_SECOND] || {};
            const proof = this.env.RELAY_SECRET
                ? await signPairProof(this.env.RELAY_SECRET, room, { u: first.sub, l: first.lid, g: first.gk }, { u: second.sub, l: second.lid, g: second.gk })
                : null;
            const extra = (r) => ({ pair: proof, p2p: roomPlayers.p2p, partnerGuest: (r === WIRE_ROLE_FIRST ? first : second).gk || null });
            // Tell the new joiner their partner is here
            // #694: with the name each gave the relay (null when none), so both screens can say
            // "Sam joined" at once instead of waiting for the profile message.
            const joinMsg = JSON.stringify({ type: 'partner-ready', role: partnerRole, name: (partnerSeen && partnerSeen.name) || null, ...extra(partnerRole) });
            try { server.send(joinMsg); } catch (e) { /* just connected, shouldn't fail */ }

            // Tell the existing partner the new player joined
            // The name this player sends now, or, for the same player coming back with none
            // (a reconnect), the name the room kept for it (lab #185: this used to be null).
            // A new player in the role is never given the name of the one before.
            const mySeen = !newPlayer && prior && prior.seen && prior.seen[role];
            const readyMsg = JSON.stringify({ type: 'partner-ready', role: role, name: myName || (mySeen && mySeen.name) || null, ...extra(role) });
            for (const sock of partnerReady) {
                try { sock.send(readyMsg); } catch (e) { /* closed */ }
            }
        } else {
            // No partner yet — confirm room is valid
            // #694: plus what the room remembers: when it was last used (null = never, before
            // this connection) and when the partner was last here, with their name.
            try {
                server.send(JSON.stringify({
                    type: 'waiting',
                    fresh: !prior,
                    lastUsedAt: prior ? prior.lastUsedAt : null,
                    partnerSeenAt: partnerSeen ? partnerSeen.at : null,
                    partnerName: partnerSeen ? partnerSeen.name : null,
                }));
            } catch (e) {}
        }

        return new Response(null, { status: 101, webSocket: client });
    }

    async webSocketMessage(ws, message) {
        if (!this._withinRate(ws)) return;
        const frame = relayFrame(message);
        if (frame === null) return;

        // Relay to the other player
        const tags = this.state.getTags(ws);
        const senderRole = tags[0];
        const targetRole = partnerWireRole(senderRole);

        for (const sock of this.state.getWebSockets(targetRole)) {
            try { sock.send(frame); } catch (e) { /* closed */ }
        }

        // Reset TTL on activity, at most once a minute
        const now = Date.now();
        if (now - this._alarmAt >= ALARM_REFRESH_MS) {
            this._alarmAt = now;
            await this.state.storage.setAlarm(now + ROOM_TTL_MS);
        }
    }

    async webSocketClose(ws) {
        const tags = this.state.getTags(ws);
        const senderRole = tags[0];
        const targetRole = partnerWireRole(senderRole);

        // Another socket is already open in this role (a re-dial replaced this one): the player is
        // still here, so don't tell the partner they left. That notice made the partner re-dial
        // too, and the two sides could chase each other (TV playtest 2026-11-06, #620).
        const stillHere = this.state.getWebSockets(senderRole).some((s) => s !== ws && s.readyState === 1);
        if (stillHere) return;

        // The place stays theirs for ROOM_PLAYER_HOLD_MS (a reload, a dropped connection).
        const roomPlayers = await this._readRoomPlayers();
        if (roomPlayers[senderRole]) {
            roomPlayers[senderRole].leftAt = Date.now();
            await this._writeRoomPlayers();
        }

        // Notify partner
        const closeMsg = JSON.stringify({ type: 'disconnect', role: senderRole });
        for (const sock of this.state.getWebSockets(targetRole)) {
            try { sock.send(closeMsg); } catch (e) { /* closed */ }
        }
        await this._touch(senderRole);   // #694: they were here until now
    }

    async webSocketError(ws) {
        ws.close();
    }

    async alarm() {
        // Clean up room if no active WebSockets remain
        const sockets = this.state.getWebSockets();
        if (sockets.length === 0) {
            // #694: keep the small "last used" record for a week, then forget the room.
            const meta = await this._readMeta();
            const until = meta && meta.lastUsedAt ? meta.lastUsedAt + ROOM_META_TTL_MS : 0;
            if (until > Date.now()) {
                await this.state.storage.setAlarm(until);
            } else {
                await this.state.storage.deleteAll();
                this._meta = null;
                this._roomPlayers = undefined;
            }
        } else {
            // Still active — reschedule
            await this.state.storage.setAlarm(Date.now() + ROOM_TTL_MS);
        }
    }
}

/** env.ALLOWED_ORIGINS as a list. */
export function allowedOrigins(env) {
    return String((env && env.ALLOWED_ORIGINS) || '').split(',').map((o) => o.trim()).filter(Boolean);
}

function getCorsHeaders(request, env) {
    const origin = request.headers.get('Origin') || '';
    const list = allowedOrigins(env);
    const allowed = list.includes(origin)
        || /^https?:\/\/localhost(:\d+)?$/.test(origin)
        || /^https?:\/\/127\.0\.0\.1(:\d+)?$/.test(origin);
    return {
        'Access-Control-Allow-Origin': allowed ? origin : (list[0] || 'null'),
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
    };
}

function writeMetric(env, event, extra) {
    if (!env.ANALYTICS) return;
    env.ANALYTICS.writeDataPoint({
        blobs: [event, ...(extra ? [extra] : [])],
        doubles: [1],
        indexes: [event],
    });
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);

        // CORS preflight
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: getCorsHeaders(request, env) });
        }

        const room = url.searchParams.get('room');
        const isTurn = url.pathname === '/turn-credentials';
        if (!room && !isTurn) {
            return new Response((env.RELAY_NAME || 'Rooms') + ' Relay OK', { status: 200 });
        }
        const json = (body, status) => new Response(JSON.stringify(body), {
            status, headers: { 'Content-Type': 'application/json', ...getCorsHeaders(request, env) },
        });
        if (!isRoomCode(room, env.ROOM_CODE_PATTERN)) return isTurn ? json({ error: 'Not in this room' }, 403) : new Response('Bad room', { status: 400 });

        // Per IP: room codes are short, so guessing them has to be slow.
        if (env.RELAY_IP_LIMITER) {
            const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
            try {
                const { success } = await env.RELAY_IP_LIMITER.limit({ key: ip });
                if (!success) return isTurn ? json({ error: 'Too many requests' }, 429) : new Response('Too many requests', { status: 429 });
            } catch (e) { /* the limiter is a guard, not a gate */ }
        }

        writeMetric(env, isTurn ? 'turn_credentials' : 'relay_connect', room);

        // Route to Durable Object by room code (TURN credentials too: only a player in the room gets them)
        const rooms = env[env.ROOM_BINDING || 'ROOM'];
        const id = rooms.idFromName(room);
        const obj = rooms.get(id);
        if (!isTurn) return obj.fetch(request);
        try {
            const res = await obj.fetch(request);
            return new Response(await res.text(), { status: res.status, headers: { 'Content-Type': 'application/json', ...getCorsHeaders(request, env) } });
        } catch (e) {
            writeMetric(env, 'turn_error', e.message);
            return json({ error: 'Failed to generate TURN credentials' }, 502);
        }
    }
};
