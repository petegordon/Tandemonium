// ============================================================
// NETWORK MANAGER — game adapter over the generic RoomTransport
// ============================================================
//
// Tandemonium's multiplayer entry point. Extends the game-agnostic
// RoomTransport (js/net/room-transport.js) with the bike message protocol:
// outbound send* helpers encode via BikeCodec; inbound opaque frames are
// routed by the codec's dispatch to the game callbacks. The transport owns
// room join, relay + P2P + fallback, reconnect, heartbeat, and media — it
// never sees a bike. This is the @usersfirst/room consumer seam (#318 Step 2).
// ============================================================

import { RoomTransport } from './net/room-transport.js';
import { BikeCodec } from './net/bike-codec.js';
import { partnerWireRole } from '../shared/rooms/wire-roles.js';
import { gameRoleOf } from './net/wire-role.js';

/** #623 · the profile message a transport sends as it leaves on purpose. */
export const PARTNER_LEFT_TYPE = 'partnerLeft';
/** The onDisconnected reason when the partner left on purpose. */
export const PARTNER_LEFT_REASON = 'Your partner ended the ride together';

export class NetworkManager extends RoomTransport {
  constructor() {
    super();

    // Game receive callbacks (consumers assign these).
    this.onPedalReceived = null;
    this.onStateReceived = null;
    this.onEventReceived = null;
    this.onLeanReceived = null;
    this.onProfileReceived = null;

    // Game message codec — owns the wire schema, the pre-allocated 60Hz send
    // buffers, and the inbound dispatch.
    this._codec = new BikeCodec();
    // Inbound routing table handed to the codec — maps decoded game messages
    // back to the public callbacks. Reads the (possibly reassigned) on*Received
    // fields at call time. The pedal role-flip lives here (session state): `this.role`
    // is the wire's role (first / second); the game hears its own word for the partner's.
    this._msgHandlers = {
      onState:   (s) => { if (this.onStateReceived) this.onStateReceived(s); },
      onPedal:   (foot) => { if (this.onPedalReceived) this.onPedalReceived(gameRoleOf(partnerWireRole(this.role)), foot); },
      onEvent:   (b) => { if (this.onEventReceived) this.onEventReceived(b); },
      onLean:    (v, t) => {
        // LEAN rides the unordered fast channel: ignore one older than the
        // last we applied (t is undefined from pre-sendTime builds).
        if (t !== undefined) {
          if (this._lastLeanTime !== null) {
            const diff = (t - this._lastLeanTime) | 0;
            if (diff <= 0 && diff > -5000) return;
          }
          this._lastLeanTime = t;
        }
        if (this.onLeanReceived) this.onLeanReceived(v);
      },
      onProfile: (p) => {
        // #623 · the partner left on purpose (END RIDE TOGETHER, Back out of the room): end the
        // session here too rather than treat the closing socket as a drop to wait out.
        if (p && p.type === PARTNER_LEFT_TYPE) {
          if (this._partnerLeft) return;
          this._partnerLeft = true;
          console.warn('NET: partner left the session');
          if (this.onPartnerLeft) this.onPartnerLeft();
          else if (this.onDisconnected) this.onDisconnected(PARTNER_LEFT_REASON);
          return;
        }
        if (this.onProfileReceived) this.onProfileReceived(p);
      },
    };
    // Wire the transport's opaque inbound frames into the game protocol.
    this.onMessage = (bytes) => this._codec.dispatch(bytes, this._msgHandlers);

    this._lastLeanTime = null; // send time (ms, u32) of the last applied LEAN

    // Pending retries for sendEventReliable (eventByte → setTimeout id list).
    this._reliableEventTimers = [];
  }

  sendPedal(foot) {
    this._send(this._codec.encodePedal(foot));
  }

  // STATE and LEAN are latest-wins streams (30Hz) — send them on the
  // transport's unordered fast lane when available (issue #390).
  sendLean(leanValue) {
    this._sendFast(this._codec.encodeLean(leanValue));
  }

  sendState(bike, timerRemaining, syncScore = -1) {
    this._sendFast(this._codec.encodeState(bike, timerRemaining, syncScore));
  }

  sendEvent(eventType) {
    this._send(this._codec.encodeEvent(eventType));
  }

  // Send a one-shot terminal event (FINISH, GAMEOVER) with retries so a
  // single dropped packet at the relay/WebRTC boundary doesn't strand the
  // partner waiting forever. Receiver-side handlers must be idempotent
  // (state-guarded) — they already are for FINISH and GAMEOVER.
  sendEventReliable(eventType, attempts = 3, intervalMs = 200) {
    const msg = this._codec.encodeEvent(eventType);
    this._send(msg);
    for (let i = 1; i < attempts; i++) {
      const t = setTimeout(() => {
        this._send(msg);
        // Drop the timer id from the list once it fires
        const idx = this._reliableEventTimers.indexOf(t);
        if (idx >= 0) this._reliableEventTimers.splice(idx, 1);
      }, intervalMs * i);
      this._reliableEventTimers.push(t);
    }
  }

  sendProfile(data) {
    this._send(this._codec.encodeProfile(data));
  }

  destroy() {
    // Cancel any pending reliable-event retries, then tear down the transport.
    for (const t of this._reliableEventTimers) clearTimeout(t);
    this._reliableEventTimers.length = 0;
    // #623 · leaving on purpose: tell the partner first, on every open path (a socket sends what
    // it has queued before it closes). Otherwise they only saw the socket drop and waited for a
    // reconnect, and "lost connection" later when this phone slept. Not when the partner is the
    // one who left.
    if (this.connected && !this._partnerLeft && !this._destroyed) {
      const bye = this._codec.encodeProfile({ type: PARTNER_LEFT_TYPE });
      try { if (this._relayWs && this._relayWs.readyState === 1) this._relayWs.send(bye); } catch (e) { /* closing */ }
      try { if (this.conn && this.conn.open) this.conn.send(bye); } catch (e) { /* closing */ }
    }
    super.destroy();
  }
}
