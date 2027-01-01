// @ts-check
// ============================================================
// PhoneEntry + PhonePool — phones as controllers for extra seats (#562)
// ============================================================
//
// A phone that joins the co-op or versus screen is a controller like any
// other: it shows in the screen's roster, takes a seat with OK, switches
// team with the D-pad and leaves with Back. This module is shaped like
// controller-core's HidEntry (shared/manager.js) so it can move into the lab
// as a controller source later:
//
//   entry.synthetic            standard-mapping gamepad built from the
//                              phone's held menu buttons (+ pedals on 6/7)
//   entry.hasFreshInput()      a button pressed that wasn't held when it joined
//   entry.hasFreshButtonPress()
//   entry.identity             { kind: 'phone', name: 'Phone 2', glyphFamily }
//   entry.attach() / release() a seat takes / gives back the phone
//   entry.controller           #908 · its lab phone controller (controller-core 0.15):
//                              Available while the phone is here, bound in the
//                              seat's place while a seat holds it
//   entry.destroy()            the phone is let go (its phone controller in the pad room closes)
//
// All phones share ONE pad room (PhonePadHost): Phone N is the room's phone
// controller N (2..4), with its own InputManager (phoneOnly), which becomes the seat's
// input when the phone sits down. Ride-time tilt and pedals flow host → that
// InputManager (feedPhoneTilt / setPhonePedals), exactly as the Player 1
// phone does. Phone 1 is the first page's "Phone as controller" (Player 1's
// own input, the room's phone controller 1).
// ============================================================

import { phoneNavPad } from '../input-manager.js';
import { bindControllerIn } from '../controller-places.js';

/** What a pool phone shows once it joins: the game is on the big screen, not here. */
export const PHONE_CONTROLLER_NOTE = 'You’re the controller — watch the TV';

/** Phones the pool hands out: 2..4 (Phone 1 is Player 1's, see phone-pad-ui). */
export const FIRST_POOL_PHONE = 2;
export const LAST_POOL_PHONE = 4;

/** A fresh standard-mapping synthetic gamepad (same shape as controller-core's). @param {number} n */
export function makePhoneSynthetic(n) {
  const buttons = [];
  for (let i = 0; i < 17; i++) buttons.push({ pressed: false, touched: false, value: 0 });
  return {
    id: `Phone ${n} (Tandemonium phone controller)`,
    index: -1,
    mapping: 'standard',
    connected: true,
    timestamp: 0,
    buttons,
    axes: [0, 0, 0, 0],
    _isSynthetic: true,
  };
}

/**
 * Write a phone frame into a synthetic: the held menu buttons (NAV bits →
 * standard indices, OK = 0, Back = 1) and the pedal halves on 6 / 7.
 * @param {ReturnType<typeof makePhoneSynthetic>} gp
 * @param {number} nav  NAV bits held (latched buttons already removed)
 * @param {{left?: boolean, right?: boolean}} [pedals]
 */
export function applyNavToSynthetic(gp, nav, pedals = {}) {
  const merged = phoneNavPad(nav, false);
  for (let i = 0; i < gp.buttons.length; i++) {
    const on = !!(merged.buttons[i] && merged.buttons[i].pressed);
    gp.buttons[i].pressed = on; gp.buttons[i].touched = on; gp.buttons[i].value = on ? 1 : 0;
  }
  const setPedal = (i, on) => { gp.buttons[i].pressed = on; gp.buttons[i].touched = on; gp.buttons[i].value = on ? 1 : 0; };
  if (pedals.left) setPedal(6, true);
  if (pedals.right) setPedal(7, true);
  gp.timestamp = typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Let go of everything on a synthetic. @param {ReturnType<typeof makePhoneSynthetic>} gp */
export function resetPhoneSynthetic(gp) {
  for (const b of gp.buttons) { b.pressed = false; b.touched = false; b.value = 0; }
  for (let i = 0; i < gp.axes.length; i++) gp.axes[i] = 0;
}

/**
 * @typedef {object} PhoneHostLike   the parts of a PhoneControllerHost an entry uses
 * @property {() => Promise<string|null>} open
 * @property {() => void} close
 * @property {(opts?: {keepPhone?: boolean}) => Promise<void>} reoffer
 * @property {(mode: 'menu'|'ride') => void} setMode
 * @property {(cue: string) => void} cue
 * @property {(label: string) => void} setLabel
 * @property {string|null} link
 * @property {string} status
 * @property {any} [input]  the InputManager its phone drives (lab #196: routeTo moves it)
 * @property {(on: boolean) => void} [setHostOffer]  lab #196 · Become host on the phone
 * @property {(() => void)|null} [onBecomeHost]
 */

export class PhoneEntry {
  /**
   * @param {number} n  phone number = its phone controller number in the pad room (2..4)
   * @param {object} deps
   * @param {() => any} deps.makeInput  a phoneOnly InputManager for this phone
   * @param {(n: number, opts: any) => PhoneHostLike} deps.makePhoneController  its phone controller in the shared pad room
   * @param {(entry: PhoneEntry) => void} [deps.onArrive]  first join
   * @param {(entry: PhoneEntry) => void} [deps.onDrop]    a joined phone went away
   * @param {(entry: PhoneEntry) => void} [deps.onReturn]  ...and came back
   * @param {(entry: PhoneEntry) => void} [deps.onLink]    its link changed
   * @param {(entry: PhoneEntry) => void} [deps.onPause]   Pause on the phone while riding
   * @param {(entry: PhoneEntry) => void} [deps.onHandOff] it asked to play on itself, or that failed (#563)
   * @param {any} [deps.manager]  the ControllerManager its phone controller belongs to (#908)
   */
  constructor(n, { makeInput, makePhoneController, onArrive, onDrop, onReturn, onLink, onPause, onHandOff, manager }) {
    this.n = n;
    this.identity = { kind: 'phone', name: `Phone ${n}`, shortName: `Phone ${n}`, glyphFamily: 'generic' };
    this.synthetic = makePhoneSynthetic(n);
    this.input = makeInput();
    /** A seat holds this phone (its input is that seat's). */
    this.attached = false;
    /** A phone has joined as this phone controller at least once. */
    this.everJoined = false;
    /** The phone is connected right now. */
    this.present = false;
    /** #563: the phone chose "Play on this phone": it's leaving, not a controller. */
    this.handedOff = false;
    this._initialPressedMask = /** @type {Set<number>|null} */ (null);
    /** #908 · the manager, and this phone's controller in it while a phone is joined (else null). */
    this.manager = manager || null;
    /** @type {any} */
    this.controller = null;
    /** Lab #196 · routed into another place's InputManager (routeTo). */
    this._routed = false;
    this.host = makePhoneController(n, {
      input: this.input,
      label: this.identity.name,
      note: PHONE_CONTROLLER_NOTE,
      onFrame: (/** @type {any} */ f, /** @type {number} */ nav) => { if (!this.handedOff) applyNavToSynthetic(this.synthetic, nav, f); },
      onStatus: (/** @type {string} */ s) => this._onStatus(s),
      onDrop: () => onDrop?.(this),
      onReturn: () => onReturn?.(this),
      onLink: () => onLink?.(this),
      onPause: () => onPause?.(this),
      onHandOff: (/** @type {boolean} */ on) => {
        this.handedOff = !!on;
        resetPhoneSynthetic(this.synthetic);
        onHandOff?.(this);
      },
    });
    this._onArrive = onArrive || null;
  }

  get link() { return this.host.link; }
  get status() { return this.host.status; }

  /**
   * #848 · no phone here any more: put this phone controller back on the shared QR.
   * #916 · a phone that only went quiet can still come back by itself (one that left to play on itself can't).
   */
  reoffer() {
    const keepPhone = !this.handedOff;
    this._unroute();
    this._dropController();
    this.everJoined = false;
    this.present = false;
    this.handedOff = false;
    this.input.phonePresent = false;
    resetPhoneSynthetic(this.synthetic);
    this._initialPressedMask = null;
    return this.host.reoffer({ keepPhone });
  }

  /** Open this phone controller (offered with the room's shared join QR). */
  open() { return this.host.open(); }

  /** @param {string} s */
  _onStatus(s) {
    const was = this.present;
    this.present = s === 'connected';
    this.input.phonePresent = this.present;
    if (!this.present) { resetPhoneSynthetic(this.synthetic); this._initialPressedMask = null; }
    // #908 · its phone controller: made when a phone first joins, Available while it is here.
    // A seated phone that drops keeps its slot (the game keeps every slot), so no press takes
    // its place while it is away.
    const mgr = this.manager;
    if (mgr && mgr.addPhoneController) {
      if (!this.controller && this.present) this.controller = mgr.addPhoneController({ name: this.identity.name });
      else if (this.controller) mgr.setPhoneControllerAvailable(this.controller, this.present);
    }
    if (this.present && !was && !this.everJoined) {
      this.everJoined = true;
      this._onArrive?.(this);
    }
  }

  /** True if any button not held when the phone joined is pressed now (HidEntry's rule). */
  hasFreshButtonPress() {
    if (!this.present || this.handedOff) return false;
    const buttons = this.synthetic.buttons;
    if (this._initialPressedMask == null) {
      this._initialPressedMask = new Set();
      for (let i = 0; i < buttons.length; i++) if (buttons[i].pressed) this._initialPressedMask.add(i);
      return false;   // the first look never counts as fresh
    }
    for (let i = 0; i < buttons.length; i++) {
      if (buttons[i].pressed && !this._initialPressedMask.has(i)) return true;
    }
    return false;
  }

  /** A phone has no sticks: fresh input is a fresh button. */
  hasFreshInput() { return this.hasFreshButtonPress(); }

  /**
   * A seat takes this phone: its InputManager becomes the seat's input.
   * @param {string} [label]  what the phone shows now (e.g. "Player 3")
   * @param {string|string[]} [places]  the seat's place ('P2'), or the places it may take (#908)
   *   in order (the first free one): its phone controller is bound there, so the place is taken
   *   like any controller's (a press goes elsewhere)
   * @returns {any} the InputManager
   */
  attach(label, places) {
    this.attached = true;
    if (label) this.host.setLabel(label);
    const mgr = this.manager;
    if (places && mgr && this.controller && !mgr.playerControllerSlotOf(this.controller)) {
      for (const id of [].concat(places)) if (bindControllerIn(mgr, id, this.controller)) break;
    }
    return this.input;
  }

  /**
   * Lab #196 · this phone tapped Become host and moved into a place whose InputManager is the
   * game's own (Player 1's): its tilt, pedals and menu pad drive that input from now on, until
   * it is reoffered or let go (the seat it left releasing it changes nothing: see release).
   * @param {any} input  the place's InputManager @param {string} [label]
   */
  routeTo(input, label) {
    if (!input || this.host.input === input) return;
    this._unroute();
    this.host.input = input;
    this._routed = true;
    this.attached = true;
    if (label) this.host.setLabel(label);
  }

  /** Lab #196 · back to its own InputManager. */
  _unroute() {
    this._routed = false;
    const was = this.host.input;
    if (was && was !== this.input) {
      try { was.detachPhone?.(); } catch { /* gone */ }
      this.host.input = this.input;
    }
  }

  /** #908 · the place its phone controller is bound in, or null. */
  get placeId() {
    const s = this.manager && this.controller ? this.manager.playerControllerSlotOf(this.controller) : null;
    return s ? s.id : null;
  }

  /** The seat gave the phone back: it's a free controller again. */
  release() {
    // Lab #196 · it moved into Player 1 (Become host): the seat it left gives nothing back; it
    // stays Player 1's (its slot and the routing stay).
    if (this._routed) return;
    this.attached = false;
    this.host.setLabel(this.identity.name);
    const mgr = this.manager;
    const s = mgr && this.controller ? mgr.playerControllerSlotOf(this.controller) : null;
    if (s) mgr.unbindPlayerControllerSlot(s, { reason: 'game', cooldown: false });
  }

  /**
   * Lab #196 · routed into Player 1 (Become host) but its phone controller is in no place any
   * more (another controller took Player 1): it gives Player 1 back and is a free phone again
   * (its own input, its own name, a join candidate). Returns true if it let go.
   */
  letGoOfPlace() {
    if (!this._routed) return false;
    if (this.placeId) return false;
    this._unroute();
    this.attached = false;
    this.host.setLabel(this.identity.name);
    return true;
  }

  /** #908 · no phone joined as this phone controller any more: its lab controller goes. */
  _dropController() {
    if (this.controller && this.manager) this.manager.removePhoneController(this.controller);
    this.controller = null;
  }

  /** Let the phone go for good (its phone controller in the pad room closes). */
  destroy() {
    this._unroute();
    this._dropController();
    this.attached = false;
    this.present = false;
    this.input.phonePresent = false;
    this.host.close();
    resetPhoneSynthetic(this.synthetic);
  }
}

/**
 * The extra phones (2..4), all phone controllers of ONE pad room (#562). While
 * the pool is offering, every free phone number is open and registered with
 * the room's join secret, so a single QR (joinLink) on screen stays put and
 * each phone that scans it gets the next free number.
 */
export class PhonePool {
  /**
   * @param {object} deps  as PhoneEntry, plus:
   * @param {() => any} deps.makeInput
   * @param {(n: number, opts: any) => PhoneHostLike} deps.makePhoneController
   * @param {(opts: {play?: boolean}) => string|null} [deps.joinLink]  the room's shared QR link
   * @param {() => void} [deps.rotateJoin]  retire that QR (offering stopped)
   * @param {(pool: PhonePool) => void} [deps.onChange]   entries or presence changed
   * @param {(entry: PhoneEntry) => void} [deps.onDrop]   a SEATED phone went away
   * @param {(entry: PhoneEntry) => void} [deps.onReturn]
   * @param {(entry: PhoneEntry) => void} [deps.onPause]
   * @param {any} [deps.manager]  the ControllerManager each joined phone is a phone controller in (#908)
   */
  constructor(deps) {
    this.deps = deps;
    /** @type {Map<number, PhoneEntry>} */
    this.entries = new Map();
    /** @type {'menu'|'ride'} */
    this.mode = 'menu';
    this.offering = false;
    /** #848 · the highest phone number on offer: 4 for Versus, 2 for co-op. */
    this.last = LAST_POOL_PHONE;
  }

  /** Free phones on offer: open, no phone has joined as them yet. @returns {PhoneEntry[]} */
  offeredEntries() {
    return [...this.entries.values()].filter((e) => !e.everJoined);
  }

  /** The first free phone on offer, or null (all phones out, or not offering). */
  get pending() {
    return this.offeredEntries()[0] || null;
  }

  /**
   * The shared "Scan to join" link: null until the room is ready, while not
   * offering, and when every phone number is taken.
   * @param {{play?: boolean}} [opts]  the phone may also offer "Play on this phone" (#563)
   */
  joinLink(opts = {}) {
    const p = this.pending;
    const open = (p && p.link) || (this.deps.phoneControllerOneOpen && this.deps.phoneControllerOneOpen());   // #848
    if (!this.offering || !open) return null;
    return this.deps.joinLink ? this.deps.joinLink(opts) : p.link;
  }

  /**
   * Open a phone controller for every free phone number (they all share the join QR).
   * @returns {PhoneEntry|null} the first one on offer
   */
  offer() {
    const d = this.deps;
    let added = false;
    for (let n = FIRST_POOL_PHONE; n <= this.last; n++) {
      const had = this.entries.get(n);
      if (had) {
        // #916 · its phone joined, then went away without a seat while no QR was up. Left as it was, the number
        // stayed taken: the QR was withheld (co-op) or seated the returning phone as somebody else (Versus).
        if (had.everJoined && !had.present && !had.attached) {
          added = true;
          had.reoffer().then(() => this._changed(), () => {});
        }
        continue;
      }
      const entry = new PhoneEntry(n, {
        manager: d.manager,
        makeInput: d.makeInput,
        makePhoneController: d.makePhoneController,
        onArrive: () => this._changed(),
        onDrop: (e) => {
          // #563: a phone that went to play on itself is done here; its number
          // goes back on offer.
          // #848 · co-op offers one phone number: a phone that left without sitting down frees it for the next one.
          // It is offered again in place: closing the room's only phone controller would close the room and its QR.
          if (!e.attached && this.offering && this.last < LAST_POOL_PHONE) {
            e.reoffer().then(() => this._changed(), () => {});
            this._changed();
            return;
          }
          if (e.handedOff) { this.remove(e); if (this.offering) this.offer(); return; }
          this._changed();
          if (e.attached) d.onDrop?.(e);
        },
        onReturn: (e) => { this._changed(); d.onReturn?.(e); },
        onLink: () => this._changed(),
        onPause: (e) => { if (e.attached) d.onPause?.(e); },
        onHandOff: () => this._changed(),
      });
      entry.host.setMode(this.mode);
      this.entries.set(n, entry);
      added = true;
      entry.open().then(() => this._changed(), () => {});
    }
    if (added) this._changed();
    return this.pending;
  }

  /**
   * While on (the join QR is on screen), every free phone number is offered. Turning
   * it off closes the ones no phone has joined and retires the QR (the next
   * offer shows a new one). Joined phones stay. Cheap to call repeatedly.
   * @param {boolean} on
   * @param {{last?: number}} [opts]  #848 · the highest phone number to offer (co-op has two riders)
   * @returns {PhoneEntry|null} the first entry on offer
   */
  setOffering(on, { last = LAST_POOL_PHONE } = {}) {
    if (on) {
      this.offering = true;
      this.last = last;
      for (const e of this.offeredEntries()) if (e.n > last) { this.entries.delete(e.n); e.destroy(); }
      return this.offer();
    }
    if (!this.offering && !this.offeredEntries().length) return null;
    this.offering = false;
    for (const e of this.offeredEntries()) { this.entries.delete(e.n); e.destroy(); }
    this.deps.rotateJoin?.();
    this._changed();
    return null;
  }

  /** Joined phones that are here, not seated and not leaving: the screens' join candidates. */
  presentableEntries() {
    return [...this.entries.values()].filter((e) => e.everJoined && e.present && !e.attached && !e.handedOff);
  }

  /** Every phone that has joined (here or dropped), except one leaving to play on itself. */
  joinedEntries() {
    return [...this.entries.values()].filter((e) => e.everJoined && !e.handedOff);
  }

  /** The entry whose input is `input`, or null. @param {any} input */
  entryForInput(input) {
    if (!input) return null;
    for (const e of this.entries.values()) if (e.input === input) return e;
    return null;
  }

  /** Menus or riding, for every phone. @param {'menu'|'ride'} mode */
  setMode(mode) {
    this.mode = mode;
    for (const e of this.entries.values()) e.host.setMode(mode);
  }

  /** A cue on every seated phone. @param {string} cue */
  cue(cue) {
    for (const e of this.entries.values()) if (e.attached) e.host.cue(cue);
  }

  /** Let one phone go. @param {PhoneEntry} e */
  remove(e) {
    if (this.entries.get(e.n) === e) this.entries.delete(e.n);
    e.destroy();
    this._changed();
  }

  _changed() { this.deps.onChange?.(this); }
}
