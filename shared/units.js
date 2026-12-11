// ============================================================
// CONTROLLER UNITS — one physical controller, however many sources
// ============================================================
//
// A single pad can reach a page through several sources at once:
//
//   webhid        our driver's HidEntry (real vid:pid, gyro, synthetic buttons)
//   gamepad       a Gamepad-API pad: live, or FROZEN (a DualSense listed from
//                 its compat-mode reports, then switched to full reports by the
//                 driver, which Chromium can't parse: still listed, never
//                 changes again)
//   steam-xinput  Steam's virtual XInput pad for a controller Steam captured
//                 ("Xbox 360 Controller (XInput STANDARD GAMEPAD)", no vid:pid,
//                 mirrors the hardware's presses a few ms late)
//
// A Controller is that physical controller. The ControllerManager builds
// and maintains them every frame (manager.js `_reconcileUnits`); binding, the
// roster and join lists operate on them, so one controller is one row, one
// card and one slot whatever it arrives through. The design and the platform
// facts behind it: docs/controller-units.md.
// ============================================================

import { identityOf, identifyGamepadId, identifyHidDevice, connectionOf } from './device-identity.js';

/**
 * The default detection time (`controllerUnavailableAfterMs`): a controller
 * that reports continuously is Unavailable after this long without a report.
 */
export const DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS = 4000;
/**
 * A controller is Available (`controller.available`) or Unavailable. That is
 * its only state in the model (docs/CONTROLLERS-AND-PLAYERS.md).
 * `controller.unavailableBecause` gives the cause, for diagnostics:
 *
 * @typedef {'never-reported' | 'stopped-reporting' | 'disconnected' | null} UnavailableBecause
 *   null               Available: connected (and, for a controller that
 *                      streams while idle, reporting within the detection time)
 *   never-reported     found and connected, but never heard from: a receiver
 *                      interface that has never streamed (an idle Puck slot).
 *                      Not listed, can't be bound.
 *   stopped-reporting  connected device, but a controller that streams while
 *                      idle has sent nothing for the detection time: switched
 *                      off (a Steam Controller body on a Puck that stays
 *                      connected)
 *   disconnected       every source disconnected (the record is about to be
 *                      dropped)
 */
/**
 * @typedef {object} UnitSource
 * @property {'webhid' | 'gamepad' | 'steam-xinput'} kind
 * @property {object} [device]  the HIDDevice (webhid)
 * @property {number} [index]   Gamepad index (gamepad, steam-xinput)
 * @property {string} [id]      Gamepad id (gamepad, steam-xinput)
 * @property {boolean} [frozen] a gamepad source Chromium stopped updating
 * @property {{index:number, handle:string, type:string}|null} [steamSlot]  Steam's XInput slot, when known
 */

/** Does this HidEntry's driver keep reporting while the controller lies still? (silence = off) */
export function streamsWhileIdle(entry) {
  return !!(entry && entry.driver && entry.driver.constructor && entry.driver.constructor.streamsWhileIdle);
}

/** Is this HidEntry a fan-out receiver interface (Steam Puck), whose idle siblings never stream? */
export function isFanoutEntry(entry) {
  return !!(entry && entry.driver && entry.driver.constructor && entry.driver.constructor.needsSiblingFanout);
}

/** A Steam Controller (any transport): Steam always captures it, so under Steam it always has an XInput twin. */
export function isSteamControllerEntry(entry) {
  const d = entry && entry.driver;
  if (!d) return false;
  if (d.constructor && d.constructor.needsSiblingFanout) return true;
  return !!(d.entry && d.entry.protocol === 'steam');
}

/** When this entry last delivered a parsed report (0 = never). Never zeroed. */
export function lastReportOf(entry) {
  if (!entry) return 0;
  return entry.lastReportAt || entry.hidActiveSince || 0;
}

/**
 * Why a WebHID source is Unavailable (null: it is Available), by the rules in
 * the typedef above.
 * @returns {UnavailableBecause}
 */
export function hidUnavailableBecause(entry, now, controllerUnavailableAfterMs = DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS) {
  const last = lastReportOf(entry);
  if (!last) return isFanoutEntry(entry) ? 'never-reported' : null;
  if (streamsWhileIdle(entry) && now - last > controllerUnavailableAfterMs) return 'stopped-reporting';
  return null;
}
// ── Steam's XInput slot map (fed by the app: window.steam.input.getXInputMap) ──

const XINPUT_ID = /xinput/i;
/** Is this a Gamepad id of an XInput pad (no vid:pid: a real Xbox pad, or Steam's virtual one)? */
export function isXInputPadId(id) { return XINPUT_ID.test(String(id || '')); }

// ESteamInputType as Steam reports it (main.js stringifies the enum: '14', not 'SteamDeckController').
const STEAM_TYPE_FAMILY = {
  1: 'steam', 14: 'steam',          // Steam Controller; Steam Deck / 2026 Steam Controller
  5: 'dualsense', 13: 'dualsense',  // PS4, PS5 (our PlayStation driver's protocol id)
  10: 'switch-pro',
  2: 'xbox', 3: 'xbox', 4: 'xbox',  // Xbox 360, Xbox One, generic XInput
};

/** Our driver protocol family for a Steam input type, or null (0 / unknown → null). */
export function steamTypeFamily(type) {
  const t = String(type ?? '').trim().replace(/^k_ESteamInputType_/i, '');
  if (/^steam/i.test(t)) return 'steam';
  return STEAM_TYPE_FAMILY[Number(t)] || null;
}

/** Steam has not said what this slot is (type 0): a Steam Controller switched on after launch stays 0. */
export function isUnknownSteamType(type) {
  const t = String(type ?? '').trim().replace(/^k_ESteamInputType_/i, '');
  return t === '' || t === '0' || /^unknown$/i.test(t);
}

/**
 * Does this Steam type belong to a controller we read over WebHID with its
 * motion sensors (so Steam holding it costs the player gyro steering)?
 * A Steam Controller is not one: Steam always holds it, and its gyro arrives
 * through the Steam layout.
 */
export function steamTypeLosesGyroWhenHeld(type) {
  const fam = steamTypeFamily(type);
  return fam === 'dualsense' || fam === 'switch-pro';
}

// What a player calls a controller Steam holds, and which button prompts it
// wears. Steam's virtual pad is Xbox-ordered, so a Switch Pro keeps Xbox prompts.
const STEAM_HELD_IDENTITY = {
  5: { name: 'DualShock 4', glyphFamily: 'playstation' },
  13: { name: 'DualSense', glyphFamily: 'playstation' },
  10: { name: 'Switch Pro', glyphFamily: 'xbox' },
};

/**
 * The identity of a controller that only reaches the page through Steam's
 * virtual pad, from Steam's type; null when Steam's type says nothing better
 * than the pad's own id (Xbox, generic, unknown, a Steam Controller).
 * `viaSteamInput` marks it; `entry` is null, so it has no capabilities of ours.
 * @param {string|number|null|undefined} type
 * @returns {(import('./device-identity.js').DeviceIdentity & { viaSteamInput: true })|null}
 */
export function steamHeldIdentity(type) {
  const t = String(type ?? '').trim().replace(/^k_ESteamInputType_/i, '');
  const hit = /^\d+$/.test(t) ? STEAM_HELD_IDENTITY[Number(t)] : null;
  if (!hit) return null;
  return { name: `${hit.name} (Steam Input)`, shortName: hit.name, glyphFamily: hit.glyphFamily, swapAB: false, entry: null, viaSteamInput: true };
}

/**
 * Steam's XInput slot behind the XInput pad at `index`, by rank: Chromium hands
 * XInput pads ascending Gamepad indices in enumeration order, so the k-th XInput
 * pad is the k-th occupied XInput slot. Only sound when every XInput pad
 * Chromium shows is one Steam emitted, so it refuses (null) whenever the counts
 * differ, which they do exactly while players press A/B (Chromium reveals a pad
 * only after its first press). Press correlation covers that window.
 */
export function steamSlotForPadIndex(pads, index, map) {
  if (!Array.isArray(map) || !map.length) return null;
  const xinput = [];
  for (const p of pads || []) if (p && isXInputPadId(p.id)) xinput.push(p);
  xinput.sort((a, b) => a.index - b.index);
  const k = xinput.findIndex((p) => p.index === index);
  if (k < 0) return null;
  const slots = [...map].sort((a, b) => a.index - b.index);
  if (xinput.length !== slots.length) return null;
  return slots[k] || null;
}

/**
 * One gamepad-shaped object whose buttons are pressed when ANY source has them
 * pressed and whose axes take the largest deflection. Keeps the first source's
 * id; says 'standard' mapping only when every source does.
 */
export function mergeGamepads(sources) {
  const list = sources.filter(Boolean);
  let n = 0, m = 4;
  for (const s of list) { n = Math.max(n, (s.buttons || []).length); m = Math.max(m, (s.axes || []).length); }
  const buttons = [];
  for (let i = 0; i < n; i++) {
    let pressed = false, value = 0;
    for (const s of list) {
      const b = s.buttons && s.buttons[i];
      if (!b) continue;
      const v = typeof b.value === 'number' ? b.value : (b.pressed ? 1 : 0);
      if (b.pressed || v > 0.5) pressed = true;
      if (v > value) value = v;
    }
    buttons.push({ pressed, touched: pressed, value: pressed && value === 0 ? 1 : value });
  }
  const axes = [];
  for (let i = 0; i < m; i++) {
    let a = 0;
    for (const s of list) { const x = Number(s.axes && s.axes[i]) || 0; if (Math.abs(x) > Math.abs(a)) a = x; }
    axes.push(a);
  }
  const mapping = list.length && list.every((s) => s.mapping === 'standard') ? 'standard' : '';
  const id = String((list[0] && list[0].id) || '');
  return { id, index: -1, mapping, connected: true, timestamp: Math.max(0, ...list.map((s) => s.timestamp || 0)), buttons, axes, _isUnitFrame: true };
}


let _nextUnitId = 1;

/**
 * One physical controller: the Controller of the model. Created and kept
 * current by the ControllerManager; apps read it, they never construct one.
 * It knows nothing about players.
 */
export class Controller {
  constructor(mgr) {
    this._mgr = mgr;
    /** Stable for the unit's lifetime in this page. */
    this.id = _nextUnitId++;
    /** @type {any|null} the WebHID HidEntry, when the controller has one */
    this.entry = null;
    /** Gamepad index of its own pad (live or frozen), or null. */
    this.padIndex = null;
    /** @type {string|null} */
    this.padId = null;
    /** Its Gamepad source has stopped changing while the WebHID source streams. */
    this.padFrozen = false;
    /** Gamepad index of Steam's virtual XInput twin, or null. */
    this.twinPadIndex = null;
    /** @type {string|null} */
    this.twinPadId = null;
    /** @type {{index:number, handle:string, type:string}|null} Steam's XInput slot for this controller, when known */
    this.steamSlot = null;
    /** @type {UnavailableBecause} set by the manager; read `available` / `unavailableBecause` */
    this._unavailableBecause = null;
    this.createdAt = 0;
    /**
     * A phone controller's own fields (mgr.addPhoneController), else null. A
     * phone reaches the game through the game's own relay, not WebHID or the
     * Gamepad API, so the game tells the manager whether it is connected
     * (mgr.setPhoneControllerAvailable). Core never reads its buttons.
     * @type {{ name: string }|null}
     */
    this._phone = null;
  }

  /**
   * What kind of controller this is: `'phone'` (a phone controller the game
   * added, mgr.addPhoneController), `'webhid'` (read over WebHID, with or
   * without a Gamepad API pad) or `'gamepad'` (a Gamepad API pad only).
   * @returns {'phone' | 'webhid' | 'gamepad'}
   */
  get kind() { return this._phone ? 'phone' : (this.entry ? 'webhid' : 'gamepad'); }

  /** Stable string for UI keys / maps. */
  get key() { return 'u' + this.id; }
  get device() { return this.entry ? this.entry.device : null; }
  /** Available: connected and reporting. The controller's only state. */
  get available() { return this._unavailableBecause === null; }
  /**
   * Why it is Unavailable, for diagnostics; null while Available.
   * @returns {'never-reported' | 'stopped-reporting' | 'disconnected' | null}
   */
  get unavailableBecause() { return this._unavailableBecause; }
  /**
   * Time since its last report, in ms, as of the last ingestFrame: a WebHID
   * report, or the last change of its Gamepad API pad. Infinity when it has
   * never reported. A game reads this to react before the detection time
   * (controllerUnavailableAfterMs) has passed. A phone controller reports to
   * the game, not to core: 0 while it is Available, Infinity while not.
   */
  get msSinceLastReport() {
    if (this._phone) return this.available ? 0 : Infinity;
    const now = this._mgr._frameNow || 0;
    let last = lastReportOf(this.entry);
    const info = this.padIndex != null ? this._mgr._padInfo.get(this.padIndex) : null;
    if (info && !this.padFrozen && info.changedAt > last) last = info.changedAt;
    return last ? Math.max(0, now - last) : Infinity;
  }

  /** When its WebHID source last delivered a report (0 = never / no WebHID). Never zeroed. */
  get lastReportAt() { return lastReportOf(this.entry); }
  /** Private: the manager's pre-made place holding this controller, or null. Apps: mgr.playerControllerSlotOf(controller). */
  get _place() { return this._mgr._playerControllerSlotForUnit(this); }

  /** @returns {UnitSource[]} */
  get sources() {
    const out = [];
    if (this.entry) out.push({ kind: 'webhid', device: this.entry.device });
    if (this.padIndex != null) out.push({ kind: 'gamepad', index: this.padIndex, id: this.padId, frozen: this.padFrozen });
    if (this.twinPadIndex != null) out.push({ kind: 'steam-xinput', index: this.twinPadIndex, id: this.twinPadId, steamSlot: this.steamSlot });
    return out;
  }

  /**
   * 0.17 · Steam Input holds this controller: it reaches the page only as Steam's
   * virtual XInput pad, though it is a motion controller we would read over WebHID
   * (a DualSense, DualShock 4 or Switch Pro). It has no gyro here. Known only once
   * Steam's slot map names its pad (`steamSlot`). See steam-input.js.
   * @returns {boolean}
   */
  get heldBySteam() {
    return !this._phone && !this.entry && !!this.steamSlot && steamTypeLosesGyroWhenHeld(this.steamSlot.type);
  }

  /** What to call it (driver entry first: a GameSir that presents itself as a Sony pad is named by its HID driver). */
  get identity() {
    if (this._phone) return identityOf(null, this._phone.name);
    const e = this.entry;
    if (e && e.driver && e.driver.entry) return identityOf(e.driver.entry);
    // Steam holds it (docs/controller-units.md F3): the pad's own id only says "Xbox 360".
    if (this.heldBySteam) { const held = steamHeldIdentity(this.steamSlot.type); if (held) return held; }
    if (this.padId) {
      const byId = identifyGamepadId(this.padId);
      if (byId.entry || !e) return byId;
    }
    return e ? identifyHidDevice(e.device) : identityOf(null);
  }

  /**
   * 0.16 · the standard-mapping index of the menu confirm button: A on Xbox, Steam and generic
   * pads, ✕ (Cross) on PlayStation (both the bottom face button, 0), the right face button
   * (1) for a Nintendo-order controller (`identity.swapAB`). Null for a phone controller (its
   * buttons are the game's). Taking the host reads only this button (lab #196).
   * @returns {number|null}
   */
  get confirmButton() {
    if (this._phone) return null;
    return this.identity.swapAB ? 1 : 0;
  }

  /** 0.16 · the menu back button's index (B, ○; the other face button in Nintendo order). Null for a phone. */
  get backButton() {
    if (this._phone) return null;
    return this.identity.swapAB ? 0 : 1;
  }

  get connection() {
    if (this._phone) return 'phone';
    if (this.entry) return connectionOf({ driver: this.entry.driver, device: this.entry.device });
    return 'gamepad';
  }

  /**
   * This controller's input this frame as ONE gamepad-shaped object: buttons
   * pressed on any live source, the largest stick deflection. A frozen pad adds
   * nothing (it never changes); Steam's twin is left out (it echoes the
   * hardware late, which would stretch every press).
   * @param {Array<Gamepad|null>} [pads] defaults to the snapshot of the last ingestFrame
   */
  frame(pads = this._mgr._lastPads || []) {
    const srcs = [];
    const e = this.entry;
    if (e && e.synthetic && lastReportOf(e) > 0 && (this._mgr._frameNow - lastReportOf(e)) <= this._mgr.opts.hidStaleMs) srcs.push(e.synthetic);
    const gp = this.padIndex != null ? pads[this.padIndex] : null;
    if (gp) srcs.push(gp);
    if (!srcs.length && this.twinPadIndex != null && !e && pads[this.twinPadIndex]) srcs.push(pads[this.twinPadIndex]);
    const merged = mergeGamepads(srcs.length ? srcs : [e && e.synthetic].filter(Boolean));
    // Keep the pad's id when there is one (the registry names it from that).
    if (gp) merged.id = gp.id;
    return merged;
  }
}

