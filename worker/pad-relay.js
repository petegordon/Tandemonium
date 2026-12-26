// Tandemonium phone-pad relay (#421): Cloudflare Worker + Durable Object
//
// A phone controller steers and pedals for a player in a game on another
// screen. One PadRoom per pad code. Roles: `host` (the game) and
// `phone-controller-1`..`phone-controller-16`. A role this version doesn't know
// is refused (a page left open from before a deploy).
//
// Every message names a phone controller by its number, 1..16, in
// `phoneController` (js/phone-controller/pad-protocol.js; lab #188).
//
//   phone -> host  : binary input frames, forwarded with one byte in front,
//                    the phone controller's number; JSON text wrapped as
//                    {type:'from-phone-controller', phoneController, msg}
//   host  -> phones: JSON {type:'to-phone-controller', phoneController?: n, msg}
//                    (no phoneController = every phone)
//   relay -> host  : {type:'relay', v} first, then
//                    {type:'phone-controller-joined', phoneController, via} |
//                    {type:'phone-controller-left', phoneController}
//   relay -> phone : {type:'host-ready'|'host-left'|'waiting'}
//
// Host: the first host socket takes the room with ?k=<host key> (its SHA-256
// is stored); a reconnect must present the same key, so knowing the code alone
// can't take over or wipe a game's room.
//
// Keys: the host registers SHA-256(key) per phone controller. A phone connects
// with ?k=<key>; the relay hashes it and compares, so knowing the 6-letter code
// alone is not enough. The key travels in the link's #fragment (never sent
// to the game site or to link-preview bots).
//
// Two keys per phone controller (#454), both set with
// {type:'phone-controller-key', phoneController, qrKeyHash, phoneControllerKeyHash}:
//   - the QR's key, which is in the link on screen;
//   - the phone's own key (null: none). The host gives a phone that joined
//     with the QR a private key and then moves the QR to a new key, so the QR
//     is single-use while that phone can still reconnect by itself.
// Setting keys never drops a phone that is connected.
// phone-controller-joined says which one the phone used: via 'qr-key' or
// 'phone-controller-key'.
//
// Stored per room (Durable Object storage, which outlives a deploy, so these
// keys keep the names they were first written with): 'hostkey',
// 'allow:<n>' (the QR key's hash) and 'phone:<n>' (the phone's own key's hash).
//
// Kept separate from relay.js (RIDE TOGETHER) so each deploys on its own.
// Deploy: CI (deploy-workers.yml), or wrangler deploy --config wrangler-pad.toml

import {
  parsePadRole, phoneControllerOfRole, phoneControllerRole, isValidPadCode, sha256hex,
  HOST_ROLE, MAX_PHONE_CONTROLLERS, PAD_PROTOCOL, VIA_QR_KEY, VIA_PHONE_CONTROLLER_KEY,
} from '../js/phone-controller/pad-protocol.js';

const ROOM_TTL_MS = 30 * 60 * 1000;   // like RIDE TOGETHER rooms
const MAX_FRAME_BYTES = 64;           // input frames are 8 bytes
const MSG_RATE = 90;                  // per socket, per second (phones send ~30)
const MSG_BURST = 180;
const ALARM_REFRESH_MS = 60 * 1000;   // TTL refresh: at most a storage write a minute
const HASH_RE = /^[0-9a-f]{64}$/;

/** Durable Object storage keys (see the note at the top: they keep their names). */
const HOST_KEY_STORE = 'hostkey';
const qrKeyStore = (n) => 'allow:' + n;
const phoneControllerKeyStore = (n) => 'phone:' + n;

const ALL_PHONE_CONTROLLERS = Array.from({ length: MAX_PHONE_CONTROLLERS }, (_, i) => i + 1);

/**
 * Where a message from `senderRole` goes. Pure; exported for tests.
 * @param {string} senderRole
 * @param {string|ArrayBuffer|Uint8Array} message
 */
export function routeMessage(senderRole, message) {
  if (senderRole === HOST_ROLE) {
    if (typeof message !== 'string') return null;
    let m;
    try { m = JSON.parse(message); } catch { return null; }
    if (!m || typeof m !== 'object') return null;
    const phoneController = Number(m.phoneController);
    const known = ALL_PHONE_CONTROLLERS.includes(phoneController);
    if (m.type === 'phone-controller-key') {
      if (!known || typeof m.qrKeyHash !== 'string' || !HASH_RE.test(m.qrKeyHash)) return null;
      const own = m.phoneControllerKeyHash;
      if (own != null && (typeof own !== 'string' || !HASH_RE.test(own))) return null;
      return { keys: { phoneController, qrKeyHash: m.qrKeyHash, phoneControllerKeyHash: own || null } };
    }
    if (m.type === 'to-phone-controller') {
      const to = m.phoneController ? (known ? [phoneController] : []) : ALL_PHONE_CONTROLLERS;
      return { to: to.map(phoneControllerRole), data: JSON.stringify(m.msg ?? null) };
    }
    return null;
  }
  const phoneController = phoneControllerOfRole(senderRole);
  if (!phoneController) return null;
  if (typeof message === 'string') {
    if (message.length > 2048) return null;
    let msg;
    try { msg = JSON.parse(message); } catch { return null; }
    return { to: [HOST_ROLE], data: JSON.stringify({ type: 'from-phone-controller', phoneController, msg }) };
  }
  const bytes = message instanceof Uint8Array ? message : new Uint8Array(message);
  if (bytes.length === 0 || bytes.length > MAX_FRAME_BYTES) return null;
  const out = new Uint8Array(bytes.length + 1);
  out[0] = phoneController;
  out.set(bytes, 1);
  return { to: [HOST_ROLE], data: out };
}

/** Does `key` match the hash the host registered? Pure; exported for tests. */
export async function keyMatches(key, registeredHash) {
  if (!registeredHash || typeof key !== 'string' || !/^[0-9a-f]{32}$/.test(key)) return false;
  return (await sha256hex(key)) === registeredHash;
}

/**
 * Which of a phone controller's keys a phone presented: its own
 * ('phone-controller-key'), the QR's ('qr-key'), or neither (null). Pure;
 * exported for tests.
 * @param {string|null} key @param {{qrKeyHash?: string|null, phoneControllerKeyHash?: string|null}} hashes
 */
export async function phoneControllerCredential(key, { qrKeyHash = null, phoneControllerKeyHash = null } = {}) {
  if (await keyMatches(key, phoneControllerKeyHash)) return VIA_PHONE_CONTROLLER_KEY;
  if (await keyMatches(key, qrKeyHash)) return VIA_QR_KEY;
  return null;
}

/**
 * May this /pad connect go on? The same two rules as the API (Pete 2026-11-09;
 * the numbers live in wrangler-pad.toml, since a Worker module with a Durable
 * Object may only export functions and classes):
 *   1. per player: 30 a minute for one role of one room (code + role), so a
 *      phone or game redialling in a loop is cut off;
 *   2. per IP: 300 a minute (PAD_IP_LIMITER). A venue puts every phone and
 *      game on one IP; a script opening rooms still stops here (#454: the free
 *      plan's daily request and storage limits).
 * Fails open: no binding (local dev, tests), no key, or a binding error lets
 * the request through. Exported for tests.
 * @param {any} env @param {Request} request @param {string} [code] @param {string|null} [role]
 */
export async function padRateOk(env, request, code = '', role = '') {
  const ok = async (limiter, key) => {
    if (!limiter || typeof limiter.limit !== 'function' || !key) return true;
    try {
      const { success } = await limiter.limit({ key });
      return success !== false;
    } catch {
      return true;
    }
  };
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip && !(await ok(env && env.PAD_IP_LIMITER, 'ip:' + ip))) return false;
  return ok(env && env.PAD_PLAYER_LIMITER, code ? `pad:${code}:${role || ''}` : '');
}

export class PadRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    // Answered by the runtime without waking the object (phones ping every 5 s).
    try { state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); } catch { /* old runtime */ }
    /** @type {WeakMap<WebSocket, {t: number, at: number}>} */
    this._buckets = new WeakMap();
    this._alarmAt = 0;
  }

  /** A token bucket per socket: a flood is dropped, not relayed or billed twice. */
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

  async fetch(request) {
    const url = new URL(request.url);
    const role = parsePadRole(url.searchParams.get('role'));
    if (!role) return new Response('Unknown role', { status: 400 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });

    /** @type {'qr-key'|'phone-controller-key'|null} */
    let via = null;
    if (role === HOST_ROLE) {
      const key = url.searchParams.get('k');
      if (typeof key !== 'string' || !/^[0-9a-f]{32}$/.test(key)) return new Response('Host key required', { status: 403 });
      // Hash first: no await other than storage between get and put, so two
      // first hosts can't both take the room.
      const keyHash = await sha256hex(key);
      const taken = await this.state.storage.get(HOST_KEY_STORE);
      if (!taken) {
        await this.state.storage.put(HOST_KEY_STORE, keyHash);
      } else if (taken !== keyHash) {
        return new Response('Not this room\'s host', { status: 403 });
      }
    } else {
      const n = phoneControllerOfRole(role);
      const [qrKeyHash, phoneControllerKeyHash] = await Promise.all([
        this.state.storage.get(qrKeyStore(n)),
        this.state.storage.get(phoneControllerKeyStore(n)),
      ]);
      via = await phoneControllerCredential(url.searchParams.get('k'), { qrKeyHash, phoneControllerKeyHash });
      if (!via) return new Response('Key refused', { status: 403 });
    }

    const sockets = new WebSocketPair();
    const [client, server] = Object.values(sockets);

    // A reconnect replaces the old socket for the same role.
    for (const sock of this.state.getWebSockets(role)) {
      try { sock.close(1000, 'replaced'); } catch { /* closed */ }
    }
    this.state.acceptWebSocket(server, [role]);
    if (via) this._setVia(server, via);
    await this.state.storage.setAlarm(Date.now() + ROOM_TTL_MS);

    if (role === HOST_ROLE) {
      // Our version first.
      this._send(server, { type: 'relay', v: PAD_PROTOCOL });
      // Tell the host which phones are already here, and those phones the host is back.
      for (const n of ALL_PHONE_CONTROLLERS) {
        const phones = this.state.getWebSockets(phoneControllerRole(n));
        if (phones.length) {
          this._send(server, { type: 'phone-controller-joined', phoneController: n, via: this._via(phones[phones.length - 1]) });
          for (const p of phones) this._send(p, { type: 'host-ready' });
        }
      }
    } else {
      const hosts = this.state.getWebSockets(HOST_ROLE);
      this._send(server, { type: hosts.length ? 'host-ready' : 'waiting' });
      for (const h of hosts) this._send(h, { type: 'phone-controller-joined', phoneController: phoneControllerOfRole(role), via });
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    if (!this._withinRate(ws)) return;
    const role = this.state.getTags(ws)[0];
    const r = routeMessage(role, message);
    if (!r) return;
    if ('keys' in r) {
      const { phoneController: n, qrKeyHash, phoneControllerKeyHash } = r.keys;
      const [oldQr, oldOwn] = await Promise.all([
        this.state.storage.get(qrKeyStore(n)),
        this.state.storage.get(phoneControllerKeyStore(n)),
      ]);
      if (oldQr !== qrKeyHash) await this.state.storage.put(qrKeyStore(n), qrKeyHash);
      if ((oldOwn || null) !== phoneControllerKeyHash) {
        if (phoneControllerKeyHash) await this.state.storage.put(phoneControllerKeyStore(n), phoneControllerKeyHash);
        else await this.state.storage.delete(phoneControllerKeyStore(n));
      }
      // A phone's own key is only ever given to the phone that is connected
      // now (it just acked it): from here on that socket counts as holding it.
      if (phoneControllerKeyHash) for (const p of this.state.getWebSockets(phoneControllerRole(n))) this._setVia(p, VIA_PHONE_CONTROLLER_KEY);
      return;
    }
    for (const target of r.to) {
      for (const sock of this.state.getWebSockets(target)) {
        try { sock.send(r.data); } catch { /* closed */ }
      }
    }
    // Input streams constantly; refresh the TTL only on control traffic.
    if (typeof message === 'string' && Date.now() - this._alarmAt > ALARM_REFRESH_MS) {
      this._alarmAt = Date.now();
      await this.state.storage.setAlarm(Date.now() + ROOM_TTL_MS);
    }
  }

  async webSocketClose(ws) {
    try { ws.close(1000); } catch { /* already closed */ }
    const role = this.state.getTags(ws)[0];
    // A socket closed because it was replaced must not report its phone controller as gone.
    if (this.state.getWebSockets(role).some((s) => s !== ws)) return;
    if (role === HOST_ROLE) {
      for (const n of ALL_PHONE_CONTROLLERS) {
        for (const p of this.state.getWebSockets(phoneControllerRole(n))) this._send(p, { type: 'host-left' });
      }
    } else {
      for (const h of this.state.getWebSockets(HOST_ROLE)) this._send(h, { type: 'phone-controller-left', phoneController: phoneControllerOfRole(role) });
    }
  }

  async webSocketError(ws) {
    try { ws.close(); } catch { /* closed */ }
  }

  async alarm() {
    if (this.state.getWebSockets().length === 0) await this.state.storage.deleteAll();
    else await this.state.storage.setAlarm(Date.now() + ROOM_TTL_MS);
  }

  /**
   * Which key a phone's socket joined with (kept across hibernation). A deploy
   * closes every socket, so an attachment written by an earlier version is
   * never read.
   */
  _via(ws) {
    try { return ws.deserializeAttachment()?.via || VIA_QR_KEY; } catch { return VIA_QR_KEY; }
  }

  _setVia(ws, via) {
    try { ws.serializeAttachment({ via }); } catch { /* old runtime */ }
  }

  _send(ws, obj) {
    try { ws.send(JSON.stringify(obj)); } catch { /* closed */ }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/pad') return new Response('Tandemonium Pad Relay OK', { status: 200 });
    const code = (url.searchParams.get('code') || '').toUpperCase();
    if (!isValidPadCode(code)) return new Response('Invalid code', { status: 400 });
    // A role this version doesn't know (a phone page or game from before a
    // deploy) is refused here: no rate-limit count, no Durable Object.
    const role = parsePadRole(url.searchParams.get('role'));
    if (!role) return new Response('Unknown role', { status: 400 });
    // Checked before the Durable Object: a refused request costs no DO request
    // or storage. Normal play (a game and a phone redialling with backoff)
    // stays far below the limit.
    if (!(await padRateOk(env, request, code, role))) return new Response('Too many requests', { status: 429 });
    const obj = env.PAD_ROOM.get(env.PAD_ROOM.idFromName(code));
    return obj.fetch(request);
  },
};
