// ============================================================
// CONTROLLER MANAGER — headless players, controllers and PlayerControllerSlots
// ============================================================
//
// Owns the players, the teams, the controllers and the
// PlayerControllerSlots that bind one controller to one player. A slot
// exists from bind to unbind; while its controller is Unavailable the slot
// is kept for as long as the game allows. Agnostic of UI; the view layer
// listens to the manager's events and renders whatever visualization it
// wants (3D overlay, lobby card, debug HUD, etc.).
// The vocabulary: docs/CONTROLLERS-AND-PLAYERS.md.
//
// Granting a WebHID device (auto at boot, hot-plug, or via user gesture)
// makes a `HidEntry` that no slot holds — the entry starts its own fusion +
// synthetic gamepad and processes HID reports immediately. A slot takes the
// entry only when it is bound, which keeps the order strictly "first to
// press". When the slot is unbound, the entry is held with no slot again
// (fusion continues running, so the next bind is seamless).
//
// Inside, a slot takes one of `maxPlayerControllerSlots` pre-made places
// (`Place`, ids 'P1'…): private bookkeeping that is reused from one slot to
// the next. Apps see only PlayerControllerSlots.
//// See #222 for the design doc and #224 for the consolidation plan.
// ============================================================

import { ControllerRegistry } from './drivers/controller-registry.js';
import { identityOf, identifyGamepadId, identifyHidDevice, connectionOf, KEYBOARD_IDENTITY } from './device-identity.js';
import { steamInputCheck } from './steam-input.js';
import {
  Controller, DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS, hidUnavailableBecause, lastReportOf,
  isSteamControllerEntry, isXInputPadId, steamSlotForPadIndex, steamTypeFamily, isUnknownSteamType,
} from './units.js';
// NOTE: SensorFusion (and its `three` dependency) is loaded lazily in
// poolDevice — the only place a real fusion is constructed — so importing
// this module for its bind / unbind / reconnect logic doesn't drag in `three`.
// That keeps the headless manager tests dependency-free (CI runs them with
// no `npm install`) and matches core's package.json, which doesn't declare
// `three` directly.

// A ceiling for how many controllers/players an app allows
// (`maxPlayerControllerSlots`). A slot is cheap (just state — no canvas); a
// view/panel is created only when a slot is BOUND, so this is a safety ceiling
// well past a practical local-multiplayer count, not a per-slot cost. Apps
// import this instead of hardcoding their own cap so the overlay, multi, and
// lobby stay consistent.
export const MAX_CONTROLLERS = 16;

/**
 * How long the host's controller may be Unavailable before the game asks for
 * it back or for another controller (docs/CONTROLLERS-AND-PLAYERS.md, *Host*).
 * Counted from the moment it became Unavailable, never from its last input.
 * The one value to tune after playtests; a game may set
 * `mgr.hostPromptAfterUnavailableMs` instead.
 */
export const HOST_PROMPT_AFTER_UNAVAILABLE_MS = 10000;

/** ['P1','P2',…,'Pn']: the ids of the pre-made places. */
function placeIds(n) {
  return Array.from({ length: n }, (_, i) => `P${i + 1}`);
}
/**
 * Is a WebHID entry that no slot holds a real, currently-usable controller worth showing in a
 * controller list — as opposed to a discovered (never-streamed) fan-out sibling interface? A fan-out
 * driver (SteamControllerDriver.needsSiblingFanout) exposes several same-vid:pid
 * interfaces per physical Puck; only the ones actually streaming STATE
 * (hidActiveSince > 0, i.e. a body is paired on that receiver slot) represent a
 * real controller — the idle siblings are kept pooled (so a later power-on is
 * caught) but must not appear as phantom Available rows. Non-fan-out entries
 * are always presentable. This is the single source of truth for the filter the
 * overlay / multi / lobby controller lists all share.
 */
export function isHidEntryAvailable(entry, now = performance.now(), controllerUnavailableAfterMs = DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS) {
  if (!entry) return false;
  // A fan-out interface that never streamed has never reported; a controller
  // that streams while idle and has gone quiet for the detection time is
  // switched off. Neither is a controller worth listing.
  return hidUnavailableBecause(entry, now, controllerUnavailableAfterMs) === null;
}

/**
 * Unbind reasons that arm the re-bind cooldown (opts.rebindCooldownMs): a
 * player leaving on purpose, whose button may still be down. Never the game's
 * own unbind, nor a controller that went Unavailable.
 */
const COOLDOWN_REASONS = new Set(['gesture', 'left']);

/**
 * Option names that were removed (lab #176 step 8), and the name to use. A
 * manager given one warns once: the option would otherwise be ignored in silence.
 */
const REMOVED_OPTIONS = {
  slotIds: 'maxPlayerControllerSlots',
  silentAfterMs: 'controllerUnavailableAfterMs',
  releaseHoldMs: 'leaveGestureHoldMs',
  reclaimCooldownMs: 'rebindCooldownMs',
  twinClaimHoldMs: 'twinBindHoldMs',
  releaseSilentSeats: 'unbindPlayerControllerSlotAfterUnavailableMs',
  unbindPlayerControllerSlotWhenSilent: 'unbindPlayerControllerSlotAfterUnavailableMs',
  autoClaimSuspended: 'bindPlayerControllerSlotOnPress',
};
const DEFAULTS = {
  // How long the leave gesture (PS / Home) is held to unbind a slot.
  leaveGestureHoldMs: 2000,
  // How long a controller that left on purpose binds no new slot.
  rebindCooldownMs: 1500,
  psButtonIndex: 16,
  hidStaleMs: 800,
  axisActivityThreshold: 0.6,
  // Grace window before a held HID handle that has NEVER streamed a report is
  // evicted as a phantom. Present controllers stream within tens of ms; a
  // spoofing pad's dragged-in same-vid:pid ghosts never do.
  poolProbationMs: 3000,
  // Window over which a button counts as "recently pressed" when folding a
  // Gamepad pad to its WebHID handle. The binding press often lands on the two
  // faces a frame or two apart, so a same-frame match misses it.
  foldWindowMs: 350,
  // ── Controllers (docs/controller-units.md) ──
  // The detection time. A controller that streams while idle (driver static
  // streamsWhileIdle: the Steam Controller reports STATE + IMU continuously,
  // even lying still) and has sent nothing for this long is switched off: it is
  // Unavailable ('stopped-reporting'). A Puck stays connected while its bodies
  // are off, so no 'disconnect' ever fires. Also a writable mgr property.
  controllerUnavailableAfterMs: DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS,
  // Steam's virtual XInput pad mirrors the hardware's presses a few ms late (or,
  // across a frame boundary, early); a quick tap can be fully released on WebHID
  // before the twin reads pressed. A press on an XInput pad counts as the twin
  // of a controller that pressed the same buttons within this window.
  twinWindowMs: 500,
  // An XInput pad's first press waits this long for the hardware's report before
  // it may bind a slot, while some WebHID controller that Steam could be
  // mirroring has no twin yet. Only XInput pads (no vid:pid) ever wait.
  twinBindHoldMs: 200,  // `(device) => fusion`: build the per-device sensor fusion. Default: a
  // SensorFusion (lazy-loaded; it needs `three`). Tests pass a stub.
  createFusion: null,
  // Host veto over Gamepad-API pads: `(gamepad) => boolean`, consulted before
  // ANY Gamepad-API bind (at boot, on a press, or an explicit bind by the app).
  // Return false to keep a pad out of every slot. The motivating case is a
  // Steam launch, where Steam re-emits a controller it captured as a generic
  // virtual XInput pad: with a Steam Controller already live over WebHID,
  // that XInput device is the SAME physical pad, and binding it cross-drives
  // two slots from one controller. The host knows which pads are twins
  // (Steam's getControllerForGamepadIndex); the manager just honours the veto.
  // null = every pad is eligible.
  padFilter: null,
  // Per-player DualSense lightbar colors (1-indexed by player number).
  // Override via `new ControllerManager({ playerColors: { 1: {...}, ... } })`.
  playerColors: {
    1: { r: 0,   g: 64,  b: 255 },  // P1 blue
    2: { r: 255, g: 32,  b: 0 },    // P2 red
    3: { r: 0,   g: 200, b: 0 },    // P3 green
    4: { r: 160, g: 0,   b: 255 },  // P4 purple
  },
};

// ── Synthetic gamepad helpers ──

export function makeSyntheticGamepad(hidDevice) {
  const buttons = [];
  // 22 slots: 0-16 standard + 17 shared extra (Switch Capture / DualSense mic /
  // Steam "…") + 18-21 back paddles (L4/L5/R4/R5). None of 17-21 have a standard
  // Gamepad-API index; each controller profile maps them to its own meshes.
  for (let i = 0; i < 22; i++) buttons.push({ pressed: false, touched: false, value: 0 });
  return {
    id: `HID::${hidDevice.productName || 'hid'}`,
    index: -1,
    mapping: 'standard',
    connected: true,
    timestamp: 0,
    buttons,
    axes: [0, 0, 0, 0],
    _isSynthetic: true,
  };
}

export function resetSynthetic(gp) {
  if (!gp) return;
  for (const b of gp.buttons) { b.pressed = false; b.touched = false; b.value = 0; }
  for (let i = 0; i < gp.axes.length; i++) gp.axes[i] = 0;
  gp.timestamp = 0;
}

export function applyParsedToSynthetic(gp, parsed) {
  if (!gp || !parsed) return;
  const setBtn = (i, pressed, value) => {
    gp.buttons[i].pressed = !!pressed;
    gp.buttons[i].touched = !!pressed;
    gp.buttons[i].value = typeof value === 'number' ? value : (pressed ? 1 : 0);
  };
  const b = parsed.buttons;
  if (b) {
    setBtn(0, b.cross); setBtn(1, b.circle); setBtn(2, b.square); setBtn(3, b.triangle);
    setBtn(4, b.l1); setBtn(5, b.r1);
    setBtn(8, b.create); setBtn(9, b.options);
    setBtn(10, b.l3); setBtn(11, b.r3);
    setBtn(12, b.dpadUp); setBtn(13, b.dpadDown);
    setBtn(14, b.dpadLeft); setBtn(15, b.dpadRight);
    setBtn(16, b.ps);
    // 17 = shared "extra" slot with no standard Gamepad index: DualSense mic /
    // Steam Controller "…" quick-access / Switch Pro Capture. Each controller
    // profile maps slot 17 to its own mesh; undefined fields stay false.
    setBtn(17, b.capture || b.mic || b.quickAccess);
  }
  if (parsed.paddles) {
    // 18-21 = back paddles (Steam Controller L4/L5/R4/R5). No standard index;
    // the Steam profile maps these slots to the paddle meshes.
    const p = parsed.paddles;
    setBtn(18, p.l4); setBtn(19, p.l5); setBtn(20, p.r4); setBtn(21, p.r5);
  }
  if (parsed.triggers) {
    setBtn(6, parsed.triggers.l2 > 0.1, parsed.triggers.l2);
    setBtn(7, parsed.triggers.r2 > 0.1, parsed.triggers.r2);
  }
  if (parsed.sticks) {
    gp.axes[0] = parsed.sticks.lx; gp.axes[1] = parsed.sticks.ly;
    gp.axes[2] = parsed.sticks.rx; gp.axes[3] = parsed.sticks.ry;
  }
  gp.timestamp = performance.now();
}

export function stableIdFor(gamepad) {
  return `${gamepad.id}::${gamepad.mapping || 'std'}`;
}

export function gamepadHasActivity(gp, axisThreshold = DEFAULTS.axisActivityThreshold) {
  if (!gp) return false;
  for (const b of gp.buttons) {
    if (b && (b.pressed || (typeof b.value === 'number' && b.value > 0.5))) return true;
  }
  for (const a of gp.axes) {
    if (Math.abs(a) > axisThreshold) return true;
  }
  return false;
}

/**
 * Stricter activity check for bind time only: button presses count
 * unconditionally, but axes have to *move* between frames (not just be
 * pinned at a non-center value). Chrome persists BT-reconnect ghost
 * pads with stuck stick axes that gamepadHasActivity would falsely
 * treat as active input; this check needs prevAxes from the last frame
 * to distinguish. Call with the output of `prevAxesByIndex.get(gp.index)`.
 */
export function gamepadHasFreshActivity(gp, prevAxes, axisThreshold = DEFAULTS.axisActivityThreshold) {
  if (!gp) return false;
  // Buttons: any press is fresh activity.
  for (const b of gp.buttons) {
    if (b && (b.pressed || (typeof b.value === 'number' && b.value > 0.5))) return true;
  }
  // Axes: require motion (delta > 0.1) vs last-frame values. If we have
  // no prev data yet, axes must be near center (<= threshold) to count —
  // otherwise they're probably a stuck ghost we've never seen move.
  if (!prevAxes) {
    for (const a of gp.axes) {
      if (Math.abs(a) > axisThreshold) return false; // suspect ghost
    }
    return false; // no motion, no buttons, nothing fresh
  }
  for (let i = 0; i < gp.axes.length; i++) {
    const prev = prevAxes[i] != null ? prevAxes[i] : 0;
    if (Math.abs(gp.axes[i] - prev) > 0.1) return true;
  }
  return false;
}

/**
 * Is a button on this Gamepad-API pad pressed right now? The bind rule for
 * Gamepad-API pads: a controller binds a slot only when someone presses a
 * button on it. Stick motion never binds — under Steam Input a layout can
 * route gyro onto the left stick, so tilting (or bumping) a second controller
 * would otherwise steal Player 1 from the one in your hand.
 */
export function gamepadHasButtonPress(gp) {
  if (!gp) return false;
  for (const b of gp.buttons) {
    if (b && (b.pressed || (typeof b.value === 'number' && b.value > 0.5))) return true;
  }
  return false;
}

// ── HidEntry ──
//
// One per granted WebHID device. Lives in
// ControllerManager._hidEntriesWithoutSlot while its controller is in no
// slot; moves to the slot's place when a slot is bound to it. Owns the
// device handle, driver instance, per-device sensor fusion, synthetic
// Gamepad, and the inputreport listener.
//
// Reports update the entry's synthetic + fusion unconditionally. When
// the entry is attached to a slot, it also calls slot._emit('hid-report',
// parsed) so views can forward touchpad / other report-level data.

// Stuck-IMU self-heal thresholds (#198 — BT controller transient where
// IMU goes silent without dropping the inputreport stream). Real IMU
// data is never all-zero across six axes — noise alone produces small
// non-zero values — so all six reading exactly 0 for IMU_ZERO_TIMEOUT_MS+
// is unambiguously a stuck-IMU signal. Without this self-heal, a stuck
// IMU freezes orientation at its last value and the bike pulls hard to
// whatever direction was being held.
const IMU_ZERO_TIMEOUT_MS = 500;
const MAX_IMU_REINIT = 2;
// Frozen motion (Tandemonium #822): reports keep coming, buttons and all, but the six motion values
// stop changing. Steam does this to a controller it has taken over. Real motion data always has noise
// in it, so this long, over this many reports, without one value moving is never a controller at rest.
const IMU_FROZEN_MS = 250;
const IMU_FROZEN_REPORTS = 10;

export class HidEntry {
  constructor(device, driver, fusion) {
    this.device = device;
    this.driver = driver;
    this.fusion = fusion;
    this.fusion.startCalibration(driver?.connectionType);
    this.synthetic = makeSyntheticGamepad(device);
    this.hasButtons = false;
    this.hidActiveSince = 0;
    // Liveness bookkeeping for phantom eviction: when this handle entered the
    // pool, and when it last received ANY raw inputreport (0 = never streamed).
    // A physically-present controller sets lastRawReportAt within tens of ms;
    // a granted-but-absent / spoof-dragged-in handle stays at 0.
    this.pooledAt = performance.now();
    this.lastRawReportAt = 0;
    // When the driver last / first parsed a report (0 = never). Unlike
    // hidActiveSince these are NEVER zeroed (staleness, unbind), so "switched
    // off" (lastReportAt old) and "never streamed" (0) stay distinguishable.
    this.lastReportAt = 0;
    this.firstReportAt = 0;
    // Rolling window of recently-pressed buttons (index → timestamp), used to
    // fold this handle to the Gamepad pad showing the same press. Populated by
    // the manager each frame from `synthetic`.
    this._recentBtns = new Map();
    // True once this handle has EVER reported a non-zero button. Distinct from
    // hasButtons (has a buttons *field*): a GameSir-as-DS4 gyro interface reports
    // a DS4-shaped buttons field that's always zero — hasButtons=true but it
    // never actually presses. _everPressed drives (a) whether effectiveGamepad
    // trusts this synthetic for buttons and (b) whether it can be input-folded
    // vs must be folded by elimination.
    this._everPressed = false;
    this.slot = null; // the place of the PlayerControllerSlot holding this entry; set by ControllerManager
    this._handler = (ev) => this._onReport(ev);
    device.addEventListener('inputreport', this._handler);
    // Stuck-IMU self-heal state.
    this._imuZeroSince = 0;
    this._imuReinitAttempts = 0;
    this._imuReinitInFlight = false;
    // Frozen motion: the last values, when they last changed, and how many reports repeated them.
    this._imuLast = null;
    this._imuChangedAt = 0;
    this._imuRepeats = 0;
    /** True while reports arrive with motion that has stopped changing: its lean is stale, don't steer by it. */
    this.motionFrozen = false;
    // One-time accel magnitude sanity check (diagnostic log only). Confirms
    // the driver is parsing accel bytes at the expected scale (~1g at rest)
    // — if a new driver's parseReport is wrong, mag would be off by 10×+
    // and gravity correction would be garbage. Logged once per entry.
    this._accelVerified = false;
    // Snapshot of buttons reported as pressed on the first report. Used
    // to gate a pooled entry binding a slot on a press: a "fresh press" is a
    // button that wasn't stuck-pressed from the start. Some drivers mis-parse
    // foreign HID layouts (e.g. DualSense driver reading a GameSir-as-DS4
    // report) and report phantom stuck buttons that would otherwise bind a
    // slot with no user input.
    this._initialPressedMask = null;
    // Axis baseline (first report), paired with the button mask above so a
    // stick NUDGE also counts as fresh input — not just a stuck/drifted axis.
    this._initialAxes = null;
  }

  /**
   * Fresh USER input to gate a pooled entry binding a slot: a button not stuck
   * from the first report, OR a stick moved past a deadband from its first-report
   * baseline. The stick path matters for a DualSense over Bluetooth in full-
   * report (0x31) mode — Chromium's Gamepad API can't see it, so its ONLY way
   * to be slotted is this WebHID bind, and a user often nudges the stick
   * (which lights the "in use" dot) without pressing a face button.
   */
  hasFreshInput() {
    if (this.hasFreshButtonPress()) return true;
    const gp = this.synthetic;
    if (!gp || !gp.axes || this.hidActiveSince === 0) return false;
    if (this._initialAxes == null) { this._initialAxes = [...gp.axes]; return false; }
    for (let i = 0; i < gp.axes.length; i++) {
      if (Math.abs((gp.axes[i] || 0) - (this._initialAxes[i] || 0)) > 0.35) return true;
    }
    return false;
  }

  /** True if any button not in the initial-stuck set is currently pressed. */
  hasFreshButtonPress() {
    if (!this.synthetic) return false;
    const buttons = this.synthetic.buttons;
    if (this._initialPressedMask == null) {
      // Snapshot on first query — by now the first HID report has landed.
      if (!this.hasButtons) return false;
      this._initialPressedMask = new Set();
      for (let i = 0; i < buttons.length; i++) {
        if (buttons[i] && buttons[i].pressed) this._initialPressedMask.add(i);
      }
      return false; // first frame never counts as fresh
    }
    for (let i = 0; i < buttons.length; i++) {
      const b = buttons[i];
      if (!b) continue;
      const pressed = b.pressed || (typeof b.value === 'number' && b.value > 0.5);
      if (pressed && !this._initialPressedMask.has(i)) return true;
    }
    return false;
  }

  _onReport(ev) {
    this.lastRawReportAt = performance.now();   // raw report arrived — proves the device is present/streaming
    if (!this.driver) return;
    const parsed = this.driver.parseReport(ev.reportId, ev.data);
    if (!parsed) return;
    if (parsed.buttons) this.hasButtons = true;
    applyParsedToSynthetic(this.synthetic, parsed);
    // Expose report-level extras so a POOLED entry (in no slot) driving a viz can
    // read touchpad/grips without a slot 'hid-report' emit. Used by the overlay
    // once it reads the selected pool entry directly (WebHID-first, Phase 3b).
    this._lastTouchpad = parsed.touchpad || null;
    this._lastTouchpadButton = !!parsed.touchpadButton;
    this._lastGrips = parsed.grips || null;
    if (!this._everPressed) {
      for (const b of this.synthetic.buttons) { if (b && (b.pressed || (b.value || 0) > 0.5)) { this._everPressed = true; break; } }
    }
    this.hidActiveSince = performance.now();
    this.lastReportAt = this.hidActiveSince;
    if (!this.firstReportAt) this.firstReportAt = this.lastReportAt;
    if (parsed.gyro) {
      const a = parsed.accel;
      const rawGx = parsed.gyro.x, rawGy = parsed.gyro.y, rawGz = parsed.gyro.z;
      const rawAx = a ? a.x : 0, rawAy = a ? a.y : 0, rawAz = a ? a.z : 0;
      this._checkStuckImu(rawGx, rawGy, rawGz, rawAx, rawAy, rawAz);
      if (!this._accelVerified && a) {
        const mag = Math.sqrt(rawAx * rawAx + rawAy * rawAy + rawAz * rawAz);
        const expectedG = parsed.accelScale ? (1.0 / parsed.accelScale) : 8192;
        if (mag > expectedG * 0.4 && mag < expectedG * 2.0) {
          this._accelVerified = true;
          console.log(`Accel verified (${this.driver.entry?.name || '?'}): mag=${mag.toFixed(0)} expected ~${expectedG.toFixed(0)}`);
        }
      }
      // A frozen value is not a sample: integrated it turns forever, and to a calibration it looks like
      // the stillest controller ever seen, a zero nothing could later replace.
      const a3 = a ? [rawAx, rawAy, rawAz] : null;
      if (!this._trackFrozenMotion(rawGx, rawGy, rawGz, a3, parsed.accelScale)) this.fusion.ingest(
        rawGx, rawGy, rawGz,
        a ? rawAx : null, a ? rawAy : null, a ? rawAz : null,
        parsed.gyroScale || (2000 / 32768),
        parsed.accelScale || (1 / 8192),
        performance.now(),
        parsed.imuTicks,
        parsed.imuTicksPerMs,
      );
    }
    if (this.slot) this.slot._emit('hid-report', parsed);
  }

  /**
   * Has this controller's motion stopped changing? Sets `motionFrozen`. A calibration under way starts
   * its window again, and when motion is back the fusion goes straight to how the controller is held now.
   * @returns {boolean} motionFrozen
   */
  _trackFrozenMotion(gx, gy, gz, accel, accelScale) {
    const now = performance.now();
    const v = accel ? [gx, gy, gz, accel[0], accel[1], accel[2]] : [gx, gy, gz];
    const same = !!this._imuLast && this._imuLast.length === v.length && v.every((x, i) => x === this._imuLast[i]);
    if (!same) {
      if (this.motionFrozen) {
        this.motionFrozen = false;
        console.warn(`Motion is back after ${Math.round(now - this._imuChangedAt)} ms frozen (${this.driver?.entry?.name || '?'})`);
        if (accel) this.fusion.resumeFrom?.(accel[0], accel[1], accel[2], accelScale || (1 / 8192));
      }
      this._imuLast = v;
      this._imuChangedAt = now;
      this._imuRepeats = 0;
      return false;
    }
    this._imuRepeats++;
    if (!this.motionFrozen && this._imuRepeats >= IMU_FROZEN_REPORTS && now - this._imuChangedAt >= IMU_FROZEN_MS) {
      this.motionFrozen = true;
      console.warn(`Motion froze (${this.driver?.entry?.name || '?'}): reports still arrive, motion values stopped changing`);
      if (this.fusion.calibrating) this.fusion.startCalibration(this.driver?.connectionType);
    }
    return this.motionFrozen;
  }

  _checkStuckImu(gx, gy, gz, ax, ay, az) {
    const now = performance.now();
    const allZero = gx === 0 && gy === 0 && gz === 0 && ax === 0 && ay === 0 && az === 0;
    if (allZero) {
      if (this._imuZeroSince === 0) this._imuZeroSince = now;
      if (!this._imuReinitInFlight &&
          (now - this._imuZeroSince) >= IMU_ZERO_TIMEOUT_MS &&
          this._imuReinitAttempts < MAX_IMU_REINIT) {
        this._imuReinitAttempts++;
        this._imuZeroSince = 0;
        this._imuReinitInFlight = true;
        console.warn(`IMU stuck at zero for ${IMU_ZERO_TIMEOUT_MS}ms — re-running driver init (${this._imuReinitAttempts}/${MAX_IMU_REINIT})`);
        this._reinitDriver();
      }
    } else if (this._imuZeroSince !== 0) {
      this._imuZeroSince = 0;
    }
  }

  async _reinitDriver() {
    if (!this.driver || typeof this.driver.init !== 'function') {
      this._imuReinitInFlight = false;
      return;
    }
    try {
      await this.driver.init();
      this.fusion.startCalibration(this.driver?.connectionType);
    } catch (err) {
      console.warn('Driver re-init failed:', err.message);
    } finally {
      this._imuReinitInFlight = false;
    }
  }

  destroy() {
    try { this.device.removeEventListener('inputreport', this._handler); } catch {}
    // Let the driver tear down its own timers/listeners (PlayStation BT
    // background re-activation, Steam lizard-mode heartbeat) so they don't
    // keep running against a disconnected device.
    try { this.driver?.destroy?.(); } catch {}
    this._handler = null;
    this.slot = null;
  }
}

// ── Player ──

/**
 * A person taking part: what games count, score and show. A player knows
 * nothing about devices; its PlayerControllerSlots do
 * (docs/CONTROLLERS-AND-PLAYERS.md).
 *
 * A player has no state of its own. It has zero or more PlayerControllerSlots:
 * the manager makes a player when a press binds a slot, and a game can make
 * one with no slots (mgr.addPlayer). Whether a player can play right now is a
 * question about its slots: does one hold an Available controller?
 */
export class Player {
  /**
   * @param {string} id  e.g. 'P1'
   * @param {number} number  1-based
   * @param {object} [props]  the game's own fields (name, colour, …), copied on
   */
  constructor(id, number, props) {
    if (props) Object.assign(this, props);
    this.id = id;
    this.number = number;
    /** @type {PlayerControllerSlot[]} the slots that exist for this player */
    this.playerControllerSlots = [];
    // Not enumerable: a team lists its players, so a log or a failed assertion
    // that prints a player would otherwise walk the whole team.
    Object.defineProperty(this, '_team', { value: null, writable: true });
  }

  /**
   * The team this player is in (null once the player is removed). Its
   * order in the team is `player.team.players.indexOf(player)`: the lab has no
   * name for it; a game maps it to its own words (First, Second…).
   * @returns {Team|null}
   */
  get team() { return this._team; }

  /**
   * Is this player's order in its team within `maxPlayersPerTeam`? Worked
   * out from its order and the current limit, never stored: after the game
   * lowers `maxPlayersPerTeam` the players past it stay, after the others, in
   * order. False with no team. Its team may itself be past `maxTeams`
   * (`player.team.withinTeamLimit`). Whether it plays is the game's decision.
   * @returns {boolean}
   */
  get withinPlayerLimit() {
    const t = this._team;
    return !!t && t._players.indexOf(this) < t._mgr.maxPlayersPerTeam;
  }

}
// ── Team ──

/**
 * An ordered group of players (docs/CONTROLLERS-AND-PLAYERS.md, *Team*). The
 * manager makes `maxTeams` of them and keeps them: players joining and leaving
 * don't make or remove teams. A team holds up to `maxPlayersPerTeam` players.
 * A player's place in a team is its order in `players` and nothing else: when
 * a player leaves, the players after it move up. Apps never construct one.
 */
export class Team {
  /** @param {ControllerManager} mgr @param {number} number  1-based */
  constructor(mgr, number) {
    Object.defineProperty(this, '_mgr', { value: mgr });
    Object.defineProperty(this, '_players', { value: [], writable: true });
    /** @type {string} 'T1', 'T2', … */
    this.id = `T${number}`;
    /** @type {number} 1-based; `mgr.teams` lists teams by number */
    this.number = number;
  }

  /** The players, in order (index 0 first). A copy. @returns {Player[]} */
  get players() { return this._players.slice(); }

  /**
   * True when the team takes no more players: it holds `maxPlayersPerTeam`
   * (or more, after the limit was lowered), or it is past `maxTeams`.
   */
  get full() {
    return this._players.length >= this._mgr.maxPlayersPerTeam || !this.withinTeamLimit;
  }

  /**
   * Is this team within `maxTeams`? Worked out from its number and the
   * current limit, never stored: after the game lowers `maxTeams` a team past
   * it keeps its players (limits govern joining, never removal) and takes no
   * new ones; raising the limit again brings it back. Whether its players play
   * is the game's decision.
   * @returns {boolean}
   */
  get withinTeamLimit() {
    return this.number <= this._mgr.maxTeams;
  }
}

/** A team limit from an option or a setter: a whole number, at least 0. */
function teamLimit(n, fallback) {
  if (n == null) return fallback;
  const v = Math.floor(Number(n));
  return Number.isFinite(v) ? Math.max(0, v) : (Number(n) === Infinity ? Infinity : fallback);
}

// ── PlayerControllerSlot ──

/**
 * The binding of one controller to one player. It exists from bind to unbind
 * (mgr.bindPlayerControllerSlot … mgr.unbindPlayerControllerSlot); there is no
 * empty slot and no slot state. Its player never changes. Apps never
 * construct one.
 *
 * While it exists it also gives the controller's WebHID side (driver, fusion,
 * synthetic, hidDevice), null when the controller has none. After unbind those
 * read null; `player`, `controller`, `how` and `boundAt` stay readable, so a
 * listener of 'player-controller-slot-unbound' can see what the slot was.
 */
export class PlayerControllerSlot {
  /** @param {Place} slot  the pre-made place it takes  @param {Player} player */
  constructor(slot, player, how, boundAt) {
    // Not enumerable: a log or a failed assertion that prints a slot stops
    // here and does not walk the whole manager.
    Object.defineProperty(this, '_slot', { value: slot });
    Object.defineProperty(this, '_controller', { value: null, writable: true });
    /** @type {Player} */
    this.player = player;
    /** @type {'press' | 'qr' | 'code' | string} how it got bound */
    this.how = how;
    /** @type {number} when it was bound (the clock ingestFrame is given) */
    this.boundAt = boundAt;
    this._exists = true;
  }

  /** False once it has been unbound. */
  get exists() { return this._exists; }

  /**
   * The id of the pre-made place it takes ('P1' … up to maxPlayerControllerSlots).
   * No two slots that exist share one; a later slot can reuse it.
   */
  get id() { return this._slot.id; }

  /**
   * The controller (a Controller). While the controller is disconnected
   * this is its last record, with `available` false. A browser gives a
   * returning device a new handle, so after a reconnect this is a new record
   * of the same physical controller.
   */
  get controller() {
    if (this._exists) {
      const u = this._slot._mgr._controllerOfPlace(this._slot);
      if (u) this._controller = u;
    }
    return this._controller;
  }

  get _live() { return this._exists ? this._slot : null; }

  // ── The controller's sources, while the slot exists ──
  get hidDevice()      { return this._live?.hidDevice || null; }
  get driver()         { return this._live?.driver || null; }
  get fusion()         { return this._live?.fusion || null; }
  get synthetic()      { return this._live?.synthetic || null; }
  get hidActiveSince() { return this._live?.hidActiveSince || 0; }
  /** Reports still arrive but the motion in them has stopped changing: its lean is stale (Tandemonium #822). */
  get motionFrozen()   { return !!this._live?.motionFrozen; }
  get gamepadIndex()   { return this._live ? this._live.gamepadIndex : null; }
  get controllerId()   { return this._live ? this._live.controllerId : null; }
  get controllerType() { return this._live ? this._live.controllerType : null; }
  get controllerLabel() { return this._live ? this._live.controllerLabel : null; }
  /** 0–100 while the leave gesture is held. */
  get ringPct()        { return this._live ? this._live.ringPct : 0; }

  /**
   * This frame's input source: the WebHID synthetic when the controller has
   * one that has shown real button presses, else its Gamepad API pad.
   */
  effectiveGamepad(pads) { return this._live ? this._live.effectiveGamepad(pads) : null; }
  startGyroCalibration() { if (this._live) this._live.startGyroCalibration(); }

  /**
   * Listen to this slot until it is unbound: `fn(slot, event, data)` for
   * 'ring', 'calibration-start', 'hid-bound', 'hid-unbound', 'rebound',
   * 'hid-report' and, last, 'player-controller-slot-unbound' { slot, reason }.
   * Returns a function that stops listening.
   */
  on(fn) {
    if (!this._exists) return () => {};
    const off = this._slot.on((_s, event, data) => {
      if (event === 'player-controller-slot-bound') return;
      if (event === 'player-controller-slot-unbound') {
        if (!data || data.slot !== this) return;
        off();
      } else if (!this._exists) return;
      fn(this, event, data);
    });
    return off;
  }
}

// ── Place (private) ──

/**
 * One pre-made place a PlayerControllerSlot can take ('P1', 'P2', …). The
 * manager makes `maxPlayerControllerSlots` of them and reuses them from one
 * slot to the next; this is how the manager works inside, and no app sees
 * one. Headless — no DOM references.
 *
 * `state` (private):
 *   'free'        no PlayerControllerSlot takes this place
 *   'bound'       one does
 *   'bound-gone'  one does, and its Gamepad API controller is disconnected
 *
 * The HID-backed state (driver, fusion, synthetic, hidDevice) is proxied from
 * an attached HidEntry. When no entry is attached, these getters return
 * null/default.
 */
class Place {
  constructor(id, opts) {
    this.id = id;
    this.state = 'free';
    /** @type {Player|null} the player of the slot that takes this place, while one does */
    this.player = null;
    /** @type {PlayerControllerSlot|null} the slot that takes this place, while one does */
    this._pcs = null;
    /** @type {Controller|null} the phone controller the slot in this place holds (mgr.addPhoneController), or null */
    this._phone = null;
    this._pendingHow = null;
    this._pendingPlayer = null;
    this._pendingController = null;
    /** When its controller was first seen Unavailable (the slot-kept timer), or null. */
    this._unavailableSince = null;

    this.gamepadIndex = null;
    this.controllerId = null;
    this.controllerType = null;
    this.controllerLabel = null;

    this._hidEntry = null;

    this.psHoldStart = 0;
    this.ringPct = 0;
    this._awaitingIdle = false;

    this._listeners = [];
    this._opts = opts || DEFAULTS;

    this._wasCalibrating = false;
    /** Set by the ControllerManager that owns this place. */
    this._mgr = null;
    this._reporting = true;
    /**
     * Why the slot that last took this place was unbound: the `reason` of its
     * 'player-controller-slot-unbound' event.
     */
    this._unboundReason = null;
  }

  /**
   * The browser said this place's WebHID controller disconnected, it has not
   * returned, and the place has no Gamepad pad of its own to read instead.
   * (A controller with a pad goes to 'bound-gone' when the pad leaves.)
   */
  get _hidControllerGone() { return !!this._returningHid && !this._hidEntry && this.gamepadIndex == null; }

  /**
   * Is the controller in this place connected and reporting, as far as the
   * place knows? (Its controller record, when there is one, is the authority:
   * `controller.available`.)
   */
  get _available() { return this.state === 'bound' && this._reporting !== false && !this._hidControllerGone; }

  // ── HID passthrough getters ──
  get hidDevice()       { return this._hidEntry?.device || null; }
  get driver()          { return this._hidEntry?.driver || null; }
  get fusion()          { return this._hidEntry?.fusion || null; }
  get synthetic()       { return this._hidEntry?.synthetic || null; }
  get hidActiveSince()  { return this._hidEntry?.hidActiveSince || 0; }
  get motionFrozen()    { return !!this._hidEntry?.motionFrozen; }
  get _synthHasButtons() { return this._hidEntry?.hasButtons || false; }

  on(fn) {
    this._listeners.push(fn);
    return () => { this._listeners = this._listeners.filter((f) => f !== fn); };
  }

  /** The PlayerControllerSlot that takes this place, or null. */
  get playerControllerSlot() { return this._pcs; }

  /** An event for the listeners of the slot that takes this place (PlayerControllerSlot.on). */
  _emit(event, data) {
    for (const fn of this._listeners) {
      try { fn(this, event, data); } catch (err) { console.error('slot listener threw', err); }
    }
  }

  /**
   * This place was bound. When no slot took it yet, the PlayerControllerSlot
   * now exists: 'player-controller-slot-bound' { slot }, to the manager's
   * listeners. (A kept slot whose controller returned is no new slot, and
   * sends nothing: that is the manager's 'controller-availability-changed'.)
   */
  _emitBound(how) {
    const mgr = this._mgr;
    const made = !this._pcs && mgr ? mgr._slotBound(this, how || this._pendingHow || 'code') : null;
    this._pendingHow = null;
    if (!made) return;
    if (mgr._frameSlots) mgr._frameSlots.bound.push(made);
    const ev = { slot: made };
    this._emit('player-controller-slot-bound', ev);
    mgr._emitEvent('player-controller-slot-bound', ev);
    mgr._hostAfterSlotBound(made);
  }

  /** The slot that took this place no longer exists: 'player-controller-slot-unbound' { slot, reason }. */
  _emitUnbound() {
    const mgr = this._mgr;
    const was = mgr ? mgr._slotUnbound(this) : null;
    if (!was) return;
    const ev = { slot: was, reason: this._unboundReason || 'game' };
    if (mgr._frameSlots) mgr._frameSlots.unbound.push({ slot: was, reason: ev.reason });
    this._emit('player-controller-slot-unbound', ev);
    mgr._emitEvent('player-controller-slot-unbound', ev);
    mgr._hostAfterSlotUnbound(was);
  }
  /**
   * Bind this place to a gamepad-shaped source: record what the controller is
   * and mark the place bound. The caller attaches the matching WebHID entry
   * and then calls `_emitBound()`, so listeners see a slot that already has
   * its HID entry, fusion, and synthetic ready.
   */
  _bind(gamepad, { controllerTypeHint } = {}) {
    this.state = 'bound';
    this._reporting = true;
    this.gamepadIndex = gamepad.index >= 0 ? gamepad.index : null;
    this.controllerId = stableIdFor(gamepad);
    this.controllerLabel = gamepad.id;
    if (controllerTypeHint) this.controllerType = controllerTypeHint;
  }

  /** Unbind this place: forget its controller and send the unbound event. */
  _unbind(reason = 'game') {
    if (this._pcs && !this._pcs._controller) void this._pcs.controller;   // remember what it held
    const heldPhone = !!this._phone;
    // 0.16 (lab #196) · nor on a controller that is gone (its slot kept while it is
    // disconnected): nothing on it can be held, and it is not here to be seen idle. A game
    // putting another controller in that place (the host prompt) can bind it at once.
    const wasGone = this.state === 'bound-gone';
    this._unboundReason = reason;
    this._returningHid = null;
    this._goneAt = null;
    this.state = 'free';
    this.gamepadIndex = null;
    this.controllerId = null;
    this.controllerLabel = null;
    this._phone = null;
    this.psHoldStart = 0;
    this.ringPct = 0;
    // Note: we do NOT clear the attached HidEntry here — the manager
    // does that when it unbinds the slot so the entry is held with no slot
    // cleanly. We also don't reset the synthetic buttons (the manager
    // handles that in the unbind path).
    // Nothing core reads can still be held on a phone controller: no wait for idle.
    this._awaitingIdle = !heldPhone && !wasGone;
    this._emitUnbound();
  }

  /**
   * Its Gamepad API controller is gone: keep the slot (so the same controller
   * goes straight back in when it returns); `state` 'bound-gone'.
   */
  _keepSlotWhileGone() {
    if (this.state !== 'bound') return;
    this.state = 'bound-gone';
    this.gamepadIndex = null;
  }
  startGyroCalibration() {
    if (!this.fusion) return;
    this.fusion.startCalibration(this.driver?.connectionType);
    this._wasCalibrating = true;
    this._emit('calibration-start');
  }

  /**
   * Choose the input source each frame: prefer the HID-backed synthetic when
   * bound AND that handle has actually shown real button presses (BT DualSense).
   * Fall back to the Gamepad pad for driver-skinny devices (Switch Pro) and for
   * a spoof interface whose HID buttons are always zero (GameSir-as-DS4: buttons
   * come over the Gamepad API, only gyro over WebHID) — or when HID goes stale.
   */
  effectiveGamepad(pads) {
    const realGp = this.gamepadIndex != null ? pads[this.gamepadIndex] : null;
    const entry = this._hidEntry;
    if (entry && entry.hidActiveSince > 0 && entry._everPressed) {
      // 0.7: staleness is read from the last report; nothing is zeroed here
      // (zero also meant "never streamed", so "switched off" read the same).
      const staleFor = performance.now() - lastReportOf(entry);
      if (staleFor > this._opts.hidStaleMs) {
        resetSynthetic(entry.synthetic);
        return realGp;
      }
      return entry.synthetic;
    }
    return realGp;
  }

  _advanceLeaveGestureRing(now, psPressed) {
    if (this.state !== 'bound') {
      if (this.ringPct !== 0) { this.ringPct = 0; this._emit('ring'); }
      return false;
    }
    if (!psPressed) {
      if (this.psHoldStart !== 0 || this.ringPct !== 0) {
        this.psHoldStart = 0;
        this.ringPct = 0;
        this._emit('ring');
      }
      return false;
    }
    if (this.psHoldStart === 0) this.psHoldStart = now;
    const held = now - this.psHoldStart;
    const pct = Math.min(100, (held / this._opts.leaveGestureHoldMs) * 100);
    if (pct !== this.ringPct) { this.ringPct = pct; this._emit('ring'); }
    return held >= this._opts.leaveGestureHoldMs;
  }
}


// ── Controller Manager ──

export class ControllerManager {
  constructor(options = {}) {
    this.opts = { ...DEFAULTS, ...options };
    const removed = Object.keys(options || {}).filter((k) => Object.prototype.hasOwnProperty.call(REMOVED_OPTIONS, k));
    if (removed.length) {
      console.warn('[manager] removed option name(s), ignored: '
        + removed.map((k) => `${k} (use ${REMOVED_OPTIONS[k]})`).join(', '));
    }
    const max = options.maxPlayerControllerSlots != null ? Math.max(0, Math.floor(Number(options.maxPlayerControllerSlots) || 0)) : 2;
    /**
     * The pre-made places a PlayerControllerSlot can take, bound or not.
     * Private: `playerControllerSlots` lists the slots that exist.
     * @type {Place[]}
     */
    this._places = placeIds(max).map((id) => new Place(id, this.opts));
    for (const s of this._places) s._mgr = this;
    this._placeById = Object.fromEntries(this._places.map((s) => [s.id, s]));
    this._maxPlayerControllerSlots = max;
    /** @type {Player[]} */
    this._players = [];
    /** Manager-level listeners (mgr.on). */
    this._listeners = [];
    /** Controllers whose last 'controller-availability-changed' event said Available. */
    this._availableControllers = new Set();
    this._availabilityDeferred = false;
    // HIDDevice -> HidEntry, for every WebHID entry no slot holds. Private:
    // apps read hidEntriesWithoutPlayerControllerSlot(),
    // hidEntryWithoutPlayerControllerSlot(device) and
    // availableHidEntriesWithoutPlayerControllerSlot().
    this._hidEntriesWithoutSlot = new Map();
    // HIDDevice -> Promise<HidEntry|null> while its driver is still connecting.
    // poolDevice awaits driver init; a second caller in that window (the lobby's
    // connectHidDevice racing autoPoolApprovedHid at boot) must share this
    // promise, not pool the same controller twice and put it in two slots.
    this._pooling = new Map();
    /**
     * Setting: does a fresh press bind a slot? While false, ingestFrame makes
     * NO automatic decisions about who owns what: a press on an available pad
     * or pooled HID entry does not bind an unbound slot, and no pooled HID
     * entry (or unslotted Gamepad pad) is attached to an already-bound slot by
     * vid:pid. Explicit calls (bindPlayerControllerSlot…,
     * unbindPlayerControllerSlot, connectHidDevice) still work.
     *
     * It governs only binding a NEW slot. A controller going back to the slot
     * it already has is never gated: a kept slot takes its controller back
     * when it returns (by stable id, or the WebHID controller it held before
     * a disconnect), and a WebHID slot adopts the Gamepad pad the units know
     * is its own controller.
     *
     * A navigator screen sets this false so IT is the only one binding slots:
     * with two identical pads (two DualSenses; two Steam Controllers on one
     * Puck) the vid:pid attach would otherwise pull the second pad's stream
     * into the first player's slot — the second pad then drives the host's
     * menus.
     * @type {boolean}
     */
    this.bindPlayerControllerSlotOnPress = options.bindPlayerControllerSlotOnPress !== false;
    // When a controller last left its slot on purpose, by its Gamepad index and
    // by its WebHID device: the re-bind cooldown (opts.rebindCooldownMs).
    this._unboundAtByPadIndex = new Map();
    this._unboundAtByHidDevice = new WeakMap();
    // Prev-frame axes per gamepad index — lets ingestFrame's bind path
    // require axis motion (not just pinned position) to treat a pad as
    // active. Counters Chrome BT-reconnect ghost pads with stuck axes.
    this._prevAxesByIndex = new Map();
    // Rolling window of recently-pressed buttons per Gamepad-pad index — the
    // pad half of the fold correlation (the HID half lives on each HidEntry).
    this._recentPadBtns = new Map();
    this._frameNow = 0;
    // ── Controller units (src/units.js, docs/controller-units.md) ──
    /** @type {Controller[]} every controller, Unavailable ones included, oldest first */
    this._units = [];
    /**
     * The phone controllers the game added (addPhoneController), Available or
     * not, oldest first. Kept apart from `_units`, which is rebuilt from the
     * WebHID and Gamepad API sources every frame.
     * @type {Controller[]}
     */
    this._phoneControllers = [];
    /** HidEntry → its unit */
    this._unitByEntry = new Map();
    /** Gamepad index → what that pad is: { id, role, unit, … } (see _classifyPad) */
    this._padInfo = new Map();
    /** Steam's XInput slot map as the app last fed it (null = not under Steam). */
    this._steamMap = null;
    /** Last pads snapshot ingestFrame saw (unit.frame() default). */
    this._lastPads = [];
    /**
     * Setting, writable: how long a slot is kept after its controller became
     * Unavailable.
     *   0         the slot is unbound as soon as its controller is Unavailable
     *   a number  the slot is kept that many ms; if its controller is not
     *             Available again by then, it is unbound (reason 'unavailable')
     *   Infinity  the slot is kept until the player or the game unbinds it
     *   { stoppedReporting, disconnected }
     *             one of the values above for each cause. A cause left out is
     *             kept (Infinity).
     * A number covers both causes a slot can meet (its controller stopped
     * reporting, or it disconnected).
     *   null      not set (the default): the manager's own rule, as it always
     *             was. A slot that holds its controller's WebHID source is
     *             unbound at once when that controller stops reporting
     *             (switched off); every other slot is kept, a disconnected
     *             controller's too. `{ stoppedReporting: 0, disconnected:
     *             Infinity }` is the same for those slots, and also unbinds a
     *             slot that does not hold the WebHID source (see
     *             _applyReporting).
     * @type {number|{ stoppedReporting?: number, disconnected?: number }|null}
     */
    this.unbindPlayerControllerSlotAfterUnavailableMs = options.unbindPlayerControllerSlotAfterUnavailableMs ?? null;
    /**
     * Setting, writable: is a player removed from `players` when its last slot
     * is unbound (true, a lobby), or kept with no slots until removePlayer
     * (false: a score that outlasts a controller swap)?
     * @type {boolean}
     */
    this.removePlayerWhenLastPlayerControllerSlotUnbound = options.removePlayerWhenLastPlayerControllerSlotUnbound !== false;
    // ── Teams (docs/CONTROLLERS-AND-PLAYERS.md, *Team*) ──
    // How many teams, and how many players each holds. The lab counts players,
    // not slots, and enforces both. Defaults: 2 teams of 2 players.
    this._maxTeams = teamLimit(options.maxTeams, 2);
    this._maxPlayersPerTeam = teamLimit(options.maxPlayersPerTeam, 2);
    /** @type {Team[]} */
    this._teams = [];
    this._syncTeams();
    /** Controller → when its press was last refused (the 'controller-refused' event, at most once a second). */
    this._refusedAt = new Map();
    // ── Host (docs/CONTROLLERS-AND-PLAYERS.md, *Host*) ──
    /** @type {Player|null} the player who leads the game */
    this._host = null;
    /**
     * Setting, writable: how long the host's controller may be Unavailable
     * before the host prompt shows (default HOST_PROMPT_AFTER_UNAVAILABLE_MS).
     * @type {number}
     */
    this.hostPromptAfterUnavailableMs = options.hostPromptAfterUnavailableMs ?? HOST_PROMPT_AFTER_UNAVAILABLE_MS;
    /**
     * Setting, writable: while the host prompt shows, does a fresh button press
     * on a controller core reads (WebHID, Gamepad API) make that controller's
     * player the host? A press that binds a new slot makes its new player the
     * host. False: the game calls takeHostWithController() itself.
     * @type {boolean}
     */
    this.takeHostOnPress = options.takeHostOnPress !== false;
    /** When the host's controller became Unavailable (frame time), or null. */
    this._hostUnavailableSince = null;
    /** @type {{ reason: 'unavailable'|'left', since: number, seen: Map<Controller, boolean> }|null} */
    this._hostPrompt = null;
    /** DONE: no prompt until the host's controller is Available again, or another host. */
    this._hostPromptDismissed = false;
    /** The player who keeps the role when core unbinds the host's Steam twin (see _resolveTwinPlayerControllerSlots). */
    this._hostHeir = null;
    /** The host left (removed, or its last slot unbound) while players stay: the "left" prompt is due. */
    this._hostLeft = false;
    /** Inside takeHostWithController's join: addPlayer makes no 'joined' host. */
    this._joiningForHost = false;
    this._hidConnectHandler = null;
    this._hidDisconnectHandler = null;
  }

  // ── Players, controllers and PlayerControllerSlots ──
  // The model of docs/CONTROLLERS-AND-PLAYERS.md.

  /**
   * Manager-level events:
   *   'player-controller-slot-bound'     { slot }
   *   'player-controller-slot-unbound'   { slot, reason }
   *   'controller-availability-changed'  { controller, available, unavailableBecause }
   *   'player-added-to-team'             { player, team }
   *   'player-removed-from-team'         { player, team, reason }  reason 'player-removed' | 'moved'
   *   'teams-configured'                 { maxTeams, maxPlayersPerTeam }
   *   'controller-refused'               { controller, reason }    reason 'no-team-has-room': a press
   *                                      would have made a player and every team is full; the
   *                                      controller stays Available (at most once a second per controller)
   *   'host-changed'                     { host, previous, reason, controller? }  reason 'joined' (no host,
   *                                      a player joined) | 'game' (setHost) | 'prompt' (a press while
   *                                      the host prompt showed; `controller` pressed) | 'removed'
   *   'host-prompt-changed'              { shown, reason, host }  shown: reason 'unavailable' | 'left';
   *                                      ended: 'returned' | 'taken' | 'dismissed' | 'game' | 'no-players'
   * `mgr.on((type, data) => …)` hears them all; `mgr.on(type, (data) => …)`
   * hears one. Returns a function that stops listening.
   * @param {string | ((type: string, data: object) => void)} typeOrFn
   * @param {(data: object) => void} [fn]
   * @returns {() => void}
   */
  on(typeOrFn, fn) {
    const listener = typeof typeOrFn === 'function'
      ? typeOrFn
      : (type, data) => { if (type === typeOrFn) fn(data); };
    this._listeners.push(listener);
    return () => { this._listeners = this._listeners.filter((f) => f !== listener); };
  }

  _emitEvent(type, data) {
    for (const fn of this._listeners) {
      try { fn(type, data); } catch (err) { console.error('manager listener threw', err); }
    }
  }

  /** Setting: an Available controller is Unavailable after this long without a report (the detection time). */
  get controllerUnavailableAfterMs() { return this.opts.controllerUnavailableAfterMs; }
  set controllerUnavailableAfterMs(ms) { this.opts.controllerUnavailableAfterMs = ms; }

  /**
   * Setting: how many PlayerControllerSlots can exist at once (the game's
   * limit). Starts as the `maxPlayerControllerSlots` option (default 2).
   * Raising it makes room for more; lowering it unbinds nothing, it only
   * refuses new slots.
   */
  get maxPlayerControllerSlots() { return this._maxPlayerControllerSlots; }
  set maxPlayerControllerSlots(n) {
    const max = Math.max(0, Math.floor(Number(n) || 0));
    for (let i = 1; this._places.length < max; i++) {
      const id = `P${i}`;
      if (this._placeById[id]) continue;
      const s = new Place(id, this.opts);
      s._mgr = this;
      this._places.push(s);
      this._placeById[id] = s;
    }
    this._maxPlayerControllerSlots = max;
  }

  /** Every PlayerControllerSlot that exists. @returns {PlayerControllerSlot[]} */
  get playerControllerSlots() {
    const out = [];
    for (const s of this._places) if (s._pcs) out.push(s._pcs);
    return out;
  }

  /** The players, in the order they were made. A player can have no slots. @returns {Player[]} */
  get players() { return this._players.slice(); }

  /**
   * Make a player with no slots (a game that makes players itself, e.g. a
   * Discord Activity). `id` and `number` default to the lowest free player
   * number ('P1', 1); any other fields (name, colour, …) are copied onto the
   * player. The player joins `team` (a Team of `mgr.teams`, or its id) when
   * given, else the team the default rule picks (see `teamForNewPlayer()`).
   * Returns null when a player already has that id, or the team is full (or,
   * with no team named, every team is full).
   * @param {{ id?: string, number?: number, team?: Team|string, [key: string]: any }} [props]
   * @returns {Player|null}
   */
  addPlayer(props = {}) {
    const { id, number, team, playerControllerSlots: _ignored, ...rest } = props || {};
    const n = number != null ? number : this._freePlayerNumber();
    const pid = id != null ? String(id) : this._freePlayerId(n);
    if (this._players.some((p) => p.id === pid)) return null;
    const t = team != null ? this._resolveTeam(team) : this.teamForNewPlayer();
    if (!t || t.full) return null;
    const player = new Player(pid, n, rest);
    this._players.push(player);
    this._addPlayerToTeam(player, t);
    // No host (an empty game, or the host was removed): the player who joins is the host. Also
    // while the "left" prompt shows for a host that has no controller: a player joining ends it.
    const leftPrompt = this._hostPrompt && this._hostPrompt.reason === 'left';
    if ((!this._host || leftPrompt) && !this._joiningForHost) this._setHost(player, 'joined');
    return player;
  }

  /**
   * Remove a player. Its slots are unbound first (reason 'game' unless given),
   * then it leaves its team, and the players after it move up. Returns true
   * when the player was one of `mgr.players`.
   * @param {Player|string} player  the player, or its id
   * @param {{ reason?: string, now?: number, cooldown?: boolean }} [opts]  cooldown as for unbindPlayerControllerSlot
   */
  removePlayer(player, { reason = 'game', now = performance.now(), cooldown } = {}) {
    const p = this._resolvePlayer(player);
    if (!p) return false;
    for (const slot of p.playerControllerSlots.slice()) this.unbindPlayerControllerSlot(slot, { reason, now, cooldown });
    if (!this._players.includes(p)) return true;   // its last slot took it (removePlayerWhenLastPlayerControllerSlotUnbound)
    this._players = this._players.filter((x) => x !== p);
    this._removePlayerFromTeam(p, 'player-removed');
    this._hostPlayerGone(p);
    return true;
  }

  // ── Host (docs/CONTROLLERS-AND-PLAYERS.md, *Host*) ──
  //
  // One player leads the game: the host's controller drives the game's menus.
  // The role is on the Player, so it survives that player's controller
  // changing. At most one player is the host. When there is no host, the next
  // player to join becomes the host (so the first player to join is). The role
  // never passes on its own: when the host's controller has been Unavailable
  // for hostPromptAfterUnavailableMs, or the host left, the host prompt shows,
  // and while it shows the first button press on any controller makes that
  // controller's player the host. The host's controller coming back ends it.

  /** The player who leads the game, or null. @returns {Player|null} */
  get host() { return this._host; }

  /**
   * Make this player the host (or nobody, with null). Ends the host prompt.
   * Returns false when `player` is not one of `mgr.players`.
   * Event: 'host-changed' { host, previous, reason: 'game' }.
   * @param {Player|string|null} player  the player, its id, or null
   * @returns {boolean}
   */
  setHost(player) {
    if (player == null) { this._setHost(null, 'game'); return true; }
    const p = this._resolvePlayer(player);
    if (!p) return false;
    this._setHost(p, 'game');
    return true;
  }

  /**
   * Should this controller drive the game's menus? True when a slot of the
   * host holds it. (The keyboard and mouse are not lab controllers: a game
   * lets them drive its menus as well.) Per-player screens let each player's
   * own controllers drive their own part.
   * @param {Controller|null} controller
   * @returns {boolean}
   */
  isHostController(controller) {
    const h = this._host;
    if (!h || !controller) return false;
    return h.playerControllerSlots.some((s) => s.controller === controller);
  }

  /** The controllers in the host's slots (Available or not). @returns {Controller[]} */
  hostControllers() {
    const h = this._host;
    return h ? h.playerControllerSlots.map((s) => s.controller).filter(Boolean) : [];
  }

  /**
   * When the host's controller became Unavailable (the frame time core saw it),
   * or null: no host, the host has no slot, or one of its controllers is
   * Available.
   * @returns {number|null}
   */
  get hostControllerUnavailableSince() { return this._hostUnavailableSince; }

  /**
   * The host prompt while it shows, else null. `reason`: 'unavailable' (the
   * host's controller has been Unavailable for hostPromptAfterUnavailableMs)
   * or 'left' (the host's last slot was unbound, or the host was removed,
   * while other players stay). `host` is the host (null after it was removed).
   * @returns {{ reason: 'unavailable'|'left', since: number, host: Player|null }|null}
   */
  get hostPrompt() {
    const p = this._hostPrompt;
    return p ? { reason: p.reason, since: p.since, host: this._host } : null;
  }

  /**
   * DONE: end the "unavailable" host prompt, or cancel the one still to come
   * (pressed while the host's controller is Unavailable, before the prompt
   * shows). No press takes the role after that; the prompt comes back only
   * when the host's controller is Available again and is then lost again (or
   * when there is a new host). The "left" prompt has no DONE (owner, lab
   * #196): it stays until a controller takes the role or a player joins, so a
   * game always has a host while it has players. Returns true when a prompt
   * was ended or cancelled.
   * @returns {boolean}
   */
  dismissHostPrompt() {
    const h = this._host;
    if (this._hostPrompt && this._hostPrompt.reason === 'left') return false;
    const waiting = !!(h && h.playerControllerSlots.length && this._hostUnavailableSince != null);
    if (!this._hostPrompt && !waiting) return false;
    this._hostPromptDismissed = true;
    this._endHostPrompt('dismissed');
    return true;
  }

  /**
   * Take the role on purpose while the host prompt shows: that controller's
   * player becomes the host. A controller in no slot is first bound to a new
   * player by the lab's free-place rule (`how: 'press'`); if that is refused
   * (no room) nothing changes. For a choice core does not see itself: a phone
   * controller's "Become host" button, or the confirm button while
   * `takeHostOnPress` is false. Returns the new host, or null (no prompt
   * showing, or no player for the controller).
   * @param {Controller} controller
   * @returns {Player|null}
   */
  takeHostWithController(controller) {
    if (!this._hostPrompt || !controller) return null;
    let slot = this.playerControllerSlotOf(controller);
    if (!slot) {
      this._joiningForHost = true;
      let p = null;
      try { p = this.joinPlayerWithController(controller, { how: 'press' }); } finally { this._joiningForHost = false; }
      slot = p ? this.playerControllerSlotOf(controller) : null;
    }
    if (!slot) return null;
    if (!this._hostPrompt) return this._host === slot.player ? slot.player : null;
    this._setHost(slot.player, 'prompt', controller);
    return slot.player;
  }

  /**
   * Show the host prompt now: a game that undid a take it could not carry out
   * names the host back with `setHost`, then shows the prompt again for
   * another try. Returns false with no players, or when a prompt shows already.
   * @param {'unavailable'|'left'} [reason]
   * @returns {boolean}
   */
  showHostPrompt(reason = 'unavailable') {
    if (!this._players.length || this._hostPrompt) return false;
    this._hostPromptDismissed = false;
    this._showHostPrompt(reason === 'left' ? 'left' : 'unavailable', this._frameNow || 0);
    return true;
  }

  /**
   * Is a controller here that could take the host? An Available controller
   * that is not in the host's slots: a pad or WebHID controller (its confirm
   * button) or a phone controller (its "Become host" button, which the game
   * shows). The host prompt shows only while one is (owner, lab #196): with
   * none, a game's own disconnect pause covers it.
   * @returns {boolean}
   */
  hostTakerConnected() {
    const mine = new Set(this.hostControllers());
    return this.controllers().some((c) => c && c.available && !mine.has(c));
  }

  /** @param {Player|null} player @param {string} reason @param {Controller} [controller] */
  _setHost(player, reason, controller) {
    const previous = this._host;
    const promptWas = this._hostPrompt;
    if (player === previous && !promptWas) return;
    this._host = player;
    this._hostLeft = false;
    if (player !== previous) {
      this._hostPromptDismissed = false;
      this._hostUnavailableSince = null;
      const ev = { host: player, previous, reason };
      if (controller) ev.controller = controller;
      this._emitEvent('host-changed', ev);
    }
    if (promptWas) this._endHostPrompt(reason === 'game' ? 'game' : 'taken');
  }

  /** The player left the manager's players: if it was the host, there is none now. */
  _hostPlayerGone(player) {
    if (!player || player !== this._host || this._players.includes(player)) return;
    this._host = null;
    this._hostUnavailableSince = null;
    this._hostPromptDismissed = false;
    this._emitEvent('host-changed', { host: null, previous: player, reason: 'removed' });
    // Core unbound Steam's twin of a controller another slot holds: that slot's player leads.
    const heir = this._hostHeir;
    if (heir && this._players.includes(heir)) { this._setHost(heir, 'joined'); return; }
    if (!this._players.length) { this._endHostPrompt('no-players'); return; }
    this._hostLeft = true;
    // Players stay: the "left" prompt at the next frame (so a game moving its players about in
    // one go shows none), or at once when the "unavailable" prompt shows.
    this._hostPromptBecomesLeft();
  }

  /** After 'player-controller-slot-bound': a confirm press during the prompt, or the host back. */
  _hostAfterSlotBound(slot) {
    const p = slot.player;
    if (!p || !this._players.includes(p)) return;
    // Only the confirm button takes the role (owner, lab #196). During the prompt only the
    // confirm button binds a free controller (_pressMayJoin), so a press join here is one.
    if (this._hostPrompt && slot.how === 'press' && this.takeHostOnPress && p !== this._host
      && slot.controller && this._confirmPressed(slot.controller)) {
      this._setHost(p, 'prompt', slot.controller);
      return;
    }
    if (!this._host && !this._joiningForHost) this._setHost(p, 'joined');
    else if (p === this._host) this._hostCheckAvailable();
  }

  /** After 'player-controller-slot-unbound': the host removed, or the host's last slot gone. */
  _hostAfterSlotUnbound(slot) {
    const p = slot.player;
    if (!p || p !== this._host) return;
    if (!this._players.includes(p)) { this._hostPlayerGone(p); return; }
    if (p.playerControllerSlots.length) return;
    const heir = this._hostHeir;
    if (heir && heir !== p && this._players.includes(heir)) { this._setHost(heir, 'joined'); return; }
    // The host stays a player with no slot: it left (no controller to come back).
    this._hostUnavailableSince = null;
    this._hostPromptDismissed = false;
    this._hostLeft = true;
    this._hostPromptBecomesLeft();
  }

  /** The prompt was for an Unavailable controller, and the host has now left: it says so. */
  _hostPromptBecomesLeft() {
    const p = this._hostPrompt;
    if (!p || p.reason === 'left') return;
    p.reason = 'left';
    this._emitEvent('host-prompt-changed', { shown: true, reason: 'left', host: this._host });
  }

  /**
   * Has one of the host's controllers come back? Then the Unavailable time is
   * over, DONE is forgotten, and a prompt for that host ends ('returned').
   * Time-free: also run when the game says a phone is back.
   * @returns {boolean} true when the host has an Available controller
   */
  _hostCheckAvailable() {
    const h = this._host;
    if (!h || !h.playerControllerSlots.length) return false;
    if (!h.playerControllerSlots.some((s) => !s.controller || s.controller.available)) return false;
    this._hostUnavailableSince = null;
    this._hostPromptDismissed = false;
    this._hostLeft = false;
    if (this._hostPrompt) this._endHostPrompt('returned');
    return true;
  }

  /**
   * May this press bind a new slot? Always, except while a host prompt shows (owner, lab #196):
   * then only the confirm button joins a free controller (and that join takes the role, with
   * takeHostOnPress). A trigger, bumper, stick, d-pad, B, Start or gyro does nothing then: no
   * join, no seat, no refusal.
   * @param {Controller|null} c  the controller, when core knows it
   * @param {{buttons?: ArrayLike<{pressed: boolean}>}|null} gp  the frame that pressed
   * @param {boolean[]|null} [held]  the buttons of a press held back for its hardware report (a
   *   Steam twin hold): a quick tap already let go still counts as the button it was
   */
  _pressMayJoin(c, gp, held = null) {
    if (!this._hostPrompt) return true;
    const i = c ? c.confirmButton : 0;
    if (i == null) return false;
    if (held && held[i]) return true;
    const b = gp && gp.buttons ? gp.buttons[i] : null;
    return !!(b && b.pressed);
  }

  /** Is the controller's confirm button (A; ✕ on PlayStation; Nintendo order) down now? */
  _confirmPressed(c, pads) {
    const i = c.confirmButton;
    if (i == null) return false;
    const gp = c.frame(pads);
    const b = gp && gp.buttons ? gp.buttons[i] : null;
    return !!(b && b.pressed);
  }

  /** @param {'unavailable'|'left'} reason @param {number} now */
  _showHostPrompt(reason, now) {
    this._hostPrompt = { reason, since: now, seen: new Map() };
    this._emitEvent('host-prompt-changed', { shown: true, reason, host: this._host });
  }

  /** @param {string} reason  'returned' | 'taken' | 'dismissed' | 'game' | 'no-players' */
  _endHostPrompt(reason) {
    if (!this._hostPrompt) return;
    this._hostPrompt = null;
    this._emitEvent('host-prompt-changed', { shown: false, reason, host: this._host });
  }

  /**
   * Once a frame, from ingestFrame: the Unavailable time, the prompt, and
   * (with takeHostOnPress) a fresh press of the confirm button on a
   * controller in a slot while the prompt shows. Pedals, bumpers, sticks, the
   * d-pad, gyro and every other button never take the role. A controller's
   * first look while the prompt shows only notes the button, so one already
   * held is no press.
   * @param {number} now @param {Array<Gamepad|null>} pads
   */
  _updateHost(now, pads) {
    const h = this._host;
    if (!this._players.length) {
      this._hostUnavailableSince = null;
      this._hostLeft = false;
      this._endHostPrompt('no-players');
      return;
    }
    // (A host with no slot that never had one, a Discord Activity's player or a keyboard
    // player, did not leave: no prompt.)
    if (this._hostLeft && (!h || !h.playerControllerSlots.length)) {
      // The host left (removed, or a player with no controller): the "left" prompt, while a
      // controller that could take the role is here (one connecting later brings it).
      this._hostUnavailableSince = null;
      if (this._hostPrompt) this._hostPromptBecomesLeft();
      else if (this.hostTakerConnected()) this._showHostPrompt('left', now);
    } else if (h && h.playerControllerSlots.length && !this._hostCheckAvailable()) {
      if (this._hostUnavailableSince == null) this._hostUnavailableSince = now;
      // Owner, lab #196: only while another controller that could take the role is here.
      // With none, no prompt (the game's own disconnect pause covers it); one that connects
      // later, while the host's is still Unavailable past the time, brings it then.
      if (!this._hostPrompt && !this._hostPromptDismissed
        && now - this._hostUnavailableSince >= this.hostPromptAfterUnavailableMs
        && this.hostTakerConnected()) this._showHostPrompt('unavailable', now);
    }
    const prompt = this._hostPrompt;
    if (!prompt || !this.takeHostOnPress) return;
    for (const slot of this.playerControllerSlots) {
      const c = slot.controller;
      if (!c || c.kind === 'phone' || !c.available || slot.player === this._host) continue;
      const down = this._confirmPressed(c, pads);
      const before = prompt.seen.get(c);
      prompt.seen.set(c, down);
      if (before === undefined || before || !down) continue;
      this._setHost(slot.player, 'prompt', c);
      return;
    }
  }

  // ── Teams ──

  /**
   * The teams, in order: `maxTeams` of them, each with its `players` in order,
   * then any team past `maxTeams` that still has players (after the game
   * lowered the limit). A team with no players within the limit is listed.
   * @returns {Team[]}
   */
  get teams() { return this._teams.slice(); }

  /**
   * Setting: how many teams new players can join (default 2). The same as
   * `configureTeams({ maxTeams })`.
   */
  get maxTeams() { return this._maxTeams; }
  set maxTeams(n) { this.configureTeams({ maxTeams: n }); }

  /**
   * Setting: how many players each team holds (default 2). The lab counts
   * players, not slots: a player with two controllers takes one place. The
   * same as `configureTeams({ maxPlayersPerTeam })`.
   */
  get maxPlayersPerTeam() { return this._maxPlayersPerTeam; }
  set maxPlayersPerTeam(n) { this.configureTeams({ maxPlayersPerTeam: n }); }

  /**
   * Change the teams while the game runs (Tandemonium: 1 × 2 in its menus,
   * 2 × 2 for Versus, back to 1 × 2 after). Either value may be left out.
   *
   * **Limits govern joining, never removal** (the owner's rule). Raising a
   * limit makes the new teams, empty, at once. Lowering one never unbinds,
   * removes or moves anyone: a team past `maxTeams` keeps its players and
   * their slots, listed after the teams within the limit; players past
   * `maxPlayersPerTeam` stay in their team after the others, in order. Such a
   * team or player is "past the limit" only by its place against the current
   * limits (`team.withinTeamLimit`, `player.withinPlayerLimit`); whether it
   * plays is the game's decision (Tandemonium leaving Versus: team 2 watches).
   * New players join only teams within the limits, and a team at or over the
   * size takes none. A team past `maxTeams` that empties goes away; raising
   * the limit again brings a team that kept its players back within it, with
   * the same players in the same order.
   *
   * @param {{ maxTeams?: number, maxPlayersPerTeam?: number }} [config]
   */
  configureTeams({ maxTeams, maxPlayersPerTeam } = {}) {
    const teams = teamLimit(maxTeams, this._maxTeams);
    const size = teamLimit(maxPlayersPerTeam, this._maxPlayersPerTeam);
    const changed = teams !== this._maxTeams || size !== this._maxPlayersPerTeam;
    this._maxTeams = teams;
    this._maxPlayersPerTeam = size;
    this._syncTeams();
    if (changed) this._emitEvent('teams-configured', { maxTeams: teams, maxPlayersPerTeam: size });
  }

  /**
   * The team a new player joins when the game names none: the first team with
   * no players; otherwise the team with the fewest players that still has
   * room (ties: the first such team). Null when every team is full.
   * @returns {Team|null}
   */
  teamForNewPlayer() {
    let best = null;
    // The first empty team is also the first team with the fewest players.
    for (const t of this._teams) if (!t.full && (!best || t._players.length < best._players.length)) best = t;
    return best;
  }

  /**
   * Move a player to a team (a Team of `mgr.teams`, or its id), at `order`
   * in that team (default: last). The players after it in its old team move
   * up. Moving within its own team changes only its order. Returns false when
   * the player or the team is unknown, or the other team is full.
   * @param {Player|string} player
   * @param {Team|string} team
   * @param {{ order?: number }} [opts]
   */
  movePlayerToTeam(player, team, { order } = {}) {
    const p = this._resolvePlayer(player);
    const t = this._resolveTeam(team);
    if (!p || !t) return false;
    if (p._team !== t && t.full) return false;
    this._removePlayerFromTeam(p, 'moved');
    this._addPlayerToTeam(p, t, order);
    return true;
  }

  /** A Team of this manager, or its id ('T1'). @param {Team|string} team @returns {Team|null} */
  _resolveTeam(team) {
    if (typeof team === 'string') return this._teams.find((t) => t.id === team) || null;
    return team && this._teams.includes(team) ? team : null;
  }

  /**
   * A team for every number up to maxTeams (a team past the limit that kept
   * its players is that team again); a team past maxTeams with no players
   * goes away. Teams are kept in number order.
   */
  _syncTeams() {
    const want = Number.isFinite(this._maxTeams) ? this._maxTeams : Math.max(this._teams.length, 1);
    const kept = this._teams.filter((t) => t.number <= want || t._players.length);
    for (let n = 1; n <= want; n++) if (!kept.some((t) => t.number === n)) kept.push(new Team(this, n));
    this._teams = kept.sort((a, b) => a.number - b.number);
  }

  /** @param {Player} player @param {Team} team @param {number} [order] */
  _addPlayerToTeam(player, team, order) {
    const list = team._players;
    const at = order == null ? list.length : Math.max(0, Math.min(list.length, Math.floor(order)));
    list.splice(at, 0, player);
    player._team = team;
    this._emitEvent('player-added-to-team', { player, team });
  }

  /** The player leaves its team; the players after it move up. @param {Player} player @param {string} reason */
  _removePlayerFromTeam(player, reason) {
    const team = player._team;
    if (!team) return;
    team._players = team._players.filter((x) => x !== player);
    player._team = null;
    this._emitEvent('player-removed-from-team', { player, team, reason });
    this._syncTeams();
  }

  /**
   * A press on this controller would have made a player, and every team is
   * full: it stays Available. Tell the game, at most once a second per controller.
   */
  _refusePress(controller, now) {
    const key = controller || 'unknown';
    const last = this._refusedAt.get(key);
    if (last != null && now - last < 1000) return;
    this._refusedAt.set(key, now);
    this._emitEvent('controller-refused', { controller: controller || null, reason: 'no-team-has-room' });
  }

  /** @param {Player|string} player */
  _resolvePlayer(player) {
    if (typeof player === 'string') return this._players.find((p) => p.id === player) || null;
    return player && this._players.includes(player) ? player : null;
  }

  _freePlayerNumber(preferred) {
    const taken = new Set(this._players.map((p) => p.number));
    if (preferred != null && !taken.has(preferred)) return preferred;
    let n = 1;
    while (taken.has(n)) n++;
    return n;
  }

  _freePlayerId(number, preferred) {
    const taken = new Set(this._players.map((p) => p.id));
    if (preferred != null && !taken.has(preferred)) return preferred;
    let id = `P${number}`;
    for (let i = 2; taken.has(id); i++) id = `P${number}-${i}`;
    return id;
  }

  /** The pre-made place behind a slot that exists, or behind an id. @returns {Place|null} */
  _internalSlot(x) {
    if (typeof x === 'string') return this._placeById[x] || null;
    if (x instanceof PlayerControllerSlot) return x._exists ? x._slot : null;
    return x instanceof Place ? x : null;
  }

  /**
   * A pre-made place was bound: the PlayerControllerSlot now exists. Its
   * player is the one the caller named (bindPlayerControllerSlot), else a new
   * one (a press in the lobby).
   * @returns {PlayerControllerSlot}
   */
  _slotBound(slot, how) {
    let player = slot._pendingPlayer;
    if (!player) {
      const number = this._freePlayerNumber(this._places.indexOf(slot) + 1);
      player = new Player(this._freePlayerId(number, slot.id), number);
      this._players.push(player);
      // A press checked for room first.
      const team = this.teamForNewPlayer();
      if (team) this._addPlayerToTeam(player, team);
    }
    const pcs = new PlayerControllerSlot(slot, player, how, this._frameNow || performance.now());
    pcs._controller = this._controllerOfPlace(slot) || slot._pendingController || null;
    slot._pcs = pcs;
    slot.player = player;
    slot._unavailableSince = null;
    player.playerControllerSlots.push(pcs);
    return pcs;
  }

  /** A pre-made place was unbound: its PlayerControllerSlot no longer exists. */
  _slotUnbound(slot) {
    const pcs = slot._pcs;
    if (!pcs) return null;
    pcs._exists = false;
    slot._pcs = null;
    slot.player = null;
    slot._unavailableSince = null;
    const p = pcs.player;
    p.playerControllerSlots = p.playerControllerSlots.filter((s) => s !== pcs);
    if (!p.playerControllerSlots.length && this.removePlayerWhenLastPlayerControllerSlotUnbound && this._players.includes(p)) {
      this._players = this._players.filter((x) => x !== p);
      this._removePlayerFromTeam(p, 'player-removed');
    }
    return pcs;
  }

  /** The player's slots. @param {Player} player @returns {PlayerControllerSlot[]} */
  playerControllerSlotsOf(player) { return player ? player.playerControllerSlots.slice() : []; }

  /** The slot that holds this controller, or null. @param {Controller} controller @returns {PlayerControllerSlot|null} */
  playerControllerSlotOf(controller) {
    if (!controller) return null;
    for (const s of this._places) if (s._pcs && s._pcs.controller === controller) return s._pcs;
    return null;
  }

  /**
   * Every Available controller the game can use, and every controller a slot
   * holds (Available or not), one per physical controller. Receiver
   * interfaces that never reported, controllers that stopped reporting,
   * Steam's XInput twins and pads the host's padFilter rejects are left out
   * unless a slot holds them.
   * @returns {Controller[]}
   */
  controllers() {
    const out = this._listedControllers();
    for (const s of this._places) {
      const c = s._pcs ? s._pcs.controller : null;
      if (c && !out.includes(c)) out.push(c);
    }
    return out;
  }

  /** Every controller, including Unavailable ones no slot holds (diagnostics). */
  allControllers() { return this._units.concat(this._phoneControllers); }

  /**
   * The pre-made place a new slot of this player takes: the one with the
   * player's number when it is free (so player 2's lights are player 2's),
   * else the first free one. Null when the game's limit is reached.
   */
  _freeSlotFor(player) {
    if (this.playerControllerSlots.length >= this._maxPlayerControllerSlots) return null;
    const own = this._places[player.number - 1];
    if (own && own.state === 'free' && !own._awaitingIdle) return own;
    const free = this._places.find((s) => s.state === 'free' && !s._awaitingIdle)
      // Just unbound and not yet seen idle: that guards a press, not a bind from code.
      || this._places.find((s) => s.state === 'free');
    if (free) free._awaitingIdle = false;
    return free || null;
  }

  /**
   * Is this player waiting for a controller to go idle? True from the moment the
   * player's last slot was unbound until the next `ingestFrame()` that sees no
   * button held on what the slot held. Today that is the very next frame: the
   * unbind forgets the pad, so the wait guards only the rest of the frame the
   * slot was unbound in (the press that left cannot take it back in that frame).
   * While it is true, a press binds no slot with this player's number, and a bind
   * from code for this player gets another slot id (`slot.id`) than the one that
   * goes with the player's number. A game that needs the slot's id to follow the
   * player's number asks this first and binds when it is false.
   * @param {Player|number} player  a player, or a player's number (a player that
   *   was removed, or is not made yet, is asked by its number)
   * @returns {boolean}
   */
  isWaitingForControllerIdle(player) {
    const number = typeof player === 'number' ? player : player && player.number;
    const own = Number.isInteger(number) ? this._places[number - 1] : null;
    return !!(own && own.state === 'free' && own._awaitingIdle);
  }

  /** The pre-made place the next press takes, or null (all taken, or the game's limit is reached). */
  _freeSlotForPress() {
    if (this._maxPlayerControllerSlots < this._places.length
      && this.playerControllerSlots.length >= this._maxPlayerControllerSlots) return null;
    return this._places.find((s) => s.state === 'free' && !s._awaitingIdle) || null;
  }

  _bindFor(player, how, controller, run) {
    const p = this._resolvePlayer(player);
    if (!p) return null;
    const slot = this._freeSlotFor(p);
    if (!slot) return null;
    slot._pendingHow = how;
    slot._pendingPlayer = p;
    slot._pendingController = controller || null;
    try { return run(slot) ? slot._pcs : null; } finally {
      slot._pendingHow = null; slot._pendingPlayer = null; slot._pendingController = null;
    }
  }

  /**
   * Bind slot: create the PlayerControllerSlot of this player and this
   * controller. Returns it, or null when the controller is already in a slot,
   * the game's limit (`maxPlayerControllerSlots`) is reached, or the player is
   * not one of `mgr.players`.
   * @param {Player|string} player  the player, or its id
   * @param {Controller} controller
   * @param {{ how?: 'press' | 'qr' | 'code' }} [opts]  how it got bound (default 'code')
   * @returns {PlayerControllerSlot|null}
   */
  bindPlayerControllerSlot(player, controller, { how = 'code' } = {}) {
    if (!controller || this.playerControllerSlotOf(controller)) return null;
    return this._bindFor(player, how, controller, (slot) => this._bindToController(slot, controller));
  }

  /** Bind slot to an exact Gamepad API pad. Returns the slot, or null. */
  bindPlayerControllerSlotToGamepad(player, gamepad, pads, { how = 'code' } = {}) {
    return this._bindFor(player, how, null, (slot) => (pads ? this._bindToGamepad(slot, gamepad, pads) : this._bindToGamepad(slot, gamepad)));
  }

  /** Bind slot to a WebHID device. Returns the slot, or null. */
  bindPlayerControllerSlotToHidDevice(player, device, { how = 'code' } = {}) {
    return this._bindFor(player, how, null, (slot) => this._bindToHidDevice(slot, device));
  }

  /** Bind slot to the one clean Gamepad API pad that is in no slot. Returns the slot, or null. */
  bindPlayerControllerSlotToFirstAvailableGamepad(player, pads, { how = 'code' } = {}) {
    return this._bindFor(player, how, null, (slot) => this._bindToFirstAvailableGamepad(slot, pads));
  }

  /**
   * Unbind slot: the PlayerControllerSlot stops existing. Its controller, when
   * Available, is listed with no slot again. Its player is removed with its
   * last slot unless `removePlayerWhenLastPlayerControllerSlotUnbound` is
   * false. Returns true when a slot was unbound.
   *
   * The re-bind cooldown (`opts.rebindCooldownMs`) follows the reason: a
   * deliberate leave (`'gesture'`, `'left'`) arms it, so the button the player
   * is still holding doesn't bind a new slot at once; every other reason
   * (`'unavailable'`, `'duplicate'`, `'game'`) doesn't, so the controller's
   * next press binds a slot straight away. `cooldown: true` (or `false`)
   * overrides the reason.
   * @param {PlayerControllerSlot} slot
   * @param {{ reason?: 'gesture' | 'unavailable' | 'left' | 'duplicate' | 'game', now?: number, cooldown?: boolean }} [opts]  reason defaults to 'game'
   */
  unbindPlayerControllerSlot(slot, { reason = 'game', now = performance.now(), cooldown } = {}) {
    const s = this._internalSlot(slot);
    if (!s || !s._pcs) return false;
    if (s.state === 'bound') return this._unbindToPool(s, now, reason, { cooldown });
    // Its controller is disconnected: nothing to hand back to the pool, and
    // nothing is holding a button on it, so no cooldown.
    s._unbind(reason);
    return true;
  }

  /**
   * The lobby's one step: make a player and bind its slot to this controller.
   * The player joins `team` when given (a Team of `mgr.teams`, or its id),
   * else the team the default rule picks. Returns the player, or null when the
   * slot is refused or there is no room in a team (no player is made).
   * @param {Controller} controller
   * @param {{ how?: 'press' | 'qr' | 'code', team?: Team|string }} [opts]
   * @returns {Player|null}
   */
  joinPlayerWithController(controller, { team, ...opts } = {}) {
    if (!controller || this.playerControllerSlotOf(controller)) return null;
    const free = this._freeSlotForPress();
    if (!free) return null;
    const number = this._freePlayerNumber(this._places.indexOf(free) + 1);
    const player = this.addPlayer({ number, id: this._freePlayerId(number, free.id), ...(team != null ? { team } : {}) });
    if (!player) return null;
    if (this.bindPlayerControllerSlot(player, controller, opts)) return player;
    this._players = this._players.filter((p) => p !== player);
    this._removePlayerFromTeam(player, 'player-removed');
    return null;
  }

  // ── Phone controllers (docs/CONTROLLERS-AND-PLAYERS.md, *Phones are controllers*) ──
  //
  // A phone reaches the game through the game's own relay, not WebHID or the
  // Gamepad API, so core cannot find it. The game adds it, says whether it is
  // connected, and removes it when it lets the phone go. In between it is a
  // Controller like any other (`controller.kind === 'phone'`): listed, bound
  // with bindPlayerControllerSlot / joinPlayerWithController (its slot takes a
  // place, so a press binds the next free one and the team limits count its
  // player), and kept while Unavailable as the slot-kept setting says. Core
  // never binds a phone on a press and never reads its buttons: the game binds
  // it from code (a QR scan, a Join press on the phone) and reads its input.

  /**
   * Add a phone controller. It is Available unless `available` is false.
   * Returns the Controller.
   * @param {{ name?: string, available?: boolean }} [opts]  `name`: what lists call it (default 'Phone controller')
   * @returns {Controller}
   */
  addPhoneController({ name = 'Phone controller', available = true } = {}) {
    const c = new Controller(this);
    c._phone = { name: String(name || 'Phone controller') };
    c.createdAt = this._frameNow || performance.now();
    c._unavailableBecause = available ? null : 'disconnected';
    this._phoneControllers.push(c);
    if (available) {
      this._availableControllers.add(c);
      this._emitEvent('controller-availability-changed', { controller: c, available: true, unavailableBecause: null });
    }
    return c;
  }

  /**
   * The phone is connected to the game (true) or not (false: it locked, or
   * lost its connection; `unavailableBecause` is 'disconnected'). Sends
   * 'controller-availability-changed' when that changes. A slot that holds it
   * stays while it is Unavailable, as `unbindPlayerControllerSlotAfterUnavailableMs`
   * says (unset: kept until the game unbinds it), and it plays on in the same
   * slot when it is Available again.
   * @param {Controller} controller  a phone controller of this manager
   * @param {boolean} available
   * @returns {boolean} false when it is not one of this manager's phone controllers
   */
  setPhoneControllerAvailable(controller, available) {
    if (!controller || !this._phoneControllers.includes(controller)) return false;
    const was = controller.available;
    controller._unavailableBecause = available ? null : 'disconnected';
    if (was === !!available) return true;
    if (available) this._availableControllers.add(controller);
    else this._availableControllers.delete(controller);
    this._emitEvent('controller-availability-changed', { controller, available: !!available, unavailableBecause: controller.unavailableBecause });
    if (available && this.isHostController(controller)) this._hostCheckAvailable();
    return true;
  }

  /**
   * The game let the phone go: the slot that holds it is unbound (`reason`,
   * default 'game') and the controller is forgotten. Returns false when it is
   * not one of this manager's phone controllers.
   * @param {Controller} controller
   * @param {{ reason?: string, now?: number }} [opts]
   * @returns {boolean}
   */
  removePhoneController(controller, { reason = 'game', now = performance.now() } = {}) {
    const i = controller ? this._phoneControllers.indexOf(controller) : -1;
    if (i < 0) return false;
    const slot = this.playerControllerSlotOf(controller);
    if (slot) this.unbindPlayerControllerSlot(slot, { reason, now, cooldown: false });
    this.setPhoneControllerAvailable(controller, false);
    this._phoneControllers.splice(i, 1);
    return true;
  }

  /** The phone controllers the game added, Available or not. @returns {Controller[]} */
  phoneControllers() { return this._phoneControllers.slice(); }

  /** Host veto (opts.padFilter) — a pad it rejects never binds a slot. */
  _padAllowed(gp) {
    const f = this.opts.padFilter;
    if (typeof f !== 'function') return true;
    try { return !!f(gp); } catch { return true; }
  }

  /**
   * Descriptors for every HID device this manager already holds — pooled or
   * in a slot — in the shape `pickNewHidDevice({ held })` expects. Hand this to
   * the host's device picker before prompting, so the grant lands on a
   * controller the app does NOT already have. (A renderer's WebHID cannot read
   * serialNumber; the picker copes via per-model counts.)
   */
  heldHidDescriptors() {
    const byDevice = new Map();
    const add = (d) => {
      if (!d || byDevice.has(d)) return;
      byDevice.set(d, {
        vendorId: d.vendorId,
        productId: d.productId,
        productName: d.productName || null,
        serialNumber: d.serialNumber || null,
      });
    };
    for (const e of this._hidEntriesWithoutSlot.values()) add(e.device);
    for (const s of this._places) if (s._hidEntry) add(s._hidEntry.device);
    return [...byDevice.values()];
  }

  /**
   * Every WebHID entry the manager holds that no PlayerControllerSlot holds:
   * one per granted WebHID device, Available or not (a Steam Puck's idle
   * receiver interfaces included). An entry has `device`, `driver`, `fusion`,
   * `synthetic` (its gamepad-shaped input) and `hidActiveSince`. A copy.
   * @returns {object[]}
   */
  hidEntriesWithoutPlayerControllerSlot() { return [...this._hidEntriesWithoutSlot.values()]; }

  /**
   * The WebHID entry of this device while no PlayerControllerSlot holds it, or
   * null (the manager doesn't hold the device, or a slot does: then read
   * `slot.hidDevice`, `slot.driver`, `slot.fusion`, `slot.synthetic`).
   * @param {object} device  the HIDDevice
   * @returns {object|null}
   */
  hidEntryWithoutPlayerControllerSlot(device) { return (device && this._hidEntriesWithoutSlot.get(device)) || null; }

  /**
   * The WebHID entries no slot holds whose controller is Available: worth
   * listing as controllers. Leaves out receiver interfaces that never reported
   * (a Steam Puck's idle ones) and a controller that stopped reporting. See
   * isHidEntryAvailable. The overlay / multi / lobby controller lists share it,
   * so the filter lives in one place.
   * @returns {object[]}
   */
  availableHidEntriesWithoutPlayerControllerSlot() {
    const now = this._frameNow || performance.now();
    return [...this._hidEntriesWithoutSlot.values()].filter((e) => isHidEntryAvailable(e, now, this.opts.controllerUnavailableAfterMs));
  }


  /**
   * Unbind a bound and connected slot: detach any HID entry back to the pool
   * and unbind the slot (await-idle is armed either way). For a deliberate
   * leave (the lobby's "leave", B on a joined player; the PS/Home hold) it
   * also arms the cooldown (rebindCooldownMs) on that controller, so the
   * button still held doesn't bind a new slot at once. `cooldown` overrides
   * the reason. Returns true.
   */
  _unbindToPool(slot, now, reason, { cooldown } = {}) {
    const freedIndex = slot.gamepadIndex;
    const device = slot._hidEntry ? slot._hidEntry.device : null;
    if (slot._hidEntry) this._detachEntryFromPlayerControllerSlot(slot);
    slot._unbind(reason);
    if (cooldown ?? COOLDOWN_REASONS.has(reason)) this._armRebindCooldown(freedIndex, device, now);
    return true;
  }

  /**
   * The re-bind cooldown on one controller (its Gamepad index, its WebHID
   * device): for rebindCooldownMs a press from it binds no new slot. Kept per
   * controller, not per slot, so it never stops another controller's press
   * from binding a free slot.
   */
  _armRebindCooldown(padIndex, device, now) {
    if (padIndex != null) this._unboundAtByPadIndex.set(padIndex, now);
    if (device) this._unboundAtByHidDevice.set(device, now);
  }

  /** Is this WebHID device inside its re-bind cooldown? */
  _hidDeviceCoolingDown(device, now) {
    const at = this._unboundAtByHidDevice.get(device);
    return at != null && (now - at) < this.opts.rebindCooldownMs;
  }

  /**
   * Bind a slot to the first live Gamepad API pad that isn't already in
   * another slot. Used by callers that need P1 to be bound to "whatever pad
   * is hooked up" *before* the user presses any button — e.g. the lobby's
   * local-MP detection, which needs to know which pad is P1's so it can label
   * the other one as P2.
   *
   * Returns the pad now in the slot, or null if nothing changed.
   */
  _bindToFirstAvailableGamepad(slot, pads) {
    if (!slot || slot.state !== 'free' || slot._awaitingIdle) return null;
    const slottedPadIndices = new Set(
      this._places.filter((s) => s.gamepadIndex != null).map((s) => s.gamepadIndex)
    );
    // Binding at boot is a convenience for "controller hooked up before page
    // loaded" — we don't want the user forced to press a button to start
    // nav. BUT Chrome persists ghost pads from past BT reconnects that
    // are indistinguishable from live pads with centered sticks. Without
    // a button press or stick motion we can't tell them apart.
    //
    // Heuristics:
    //  - Skip pads with stuck stick axes (>0.5 at rest — definitely ghost)
    //  - If exactly one clean candidate remains, bind the slot to it. That's
    //    the single-controller case.
    //  - If multiple clean candidates remain, DEFER. Binding on a press
    //    in ingestFrame handles the multi-pad case.
    const candidates = [];
    for (const gp of pads) {
      if (!gp) continue;
      if (slottedPadIndices.has(gp.index)) continue;
      if (!this._padAllowed(gp)) continue;
      // Units: never bind at boot to Steam's twin, a press waiting for its hardware,
      // or a pad whose controller is already slotted. And never an unconfirmed XInput
      // pad while a WebHID controller Steam could be mirroring has no twin yet:
      // with no press there is no evidence it isn't that controller's echo.
      const info = this._padInfo.get(gp.index);
      if (info && info.id === gp.id) {
        if (info.role === 'twin' || info.role === 'pending' || info.role === 'ambiguous') continue;
        if (info.unit && info.unit.entry && info.unit._place) continue;
      }
      if (isXInputPadId(gp.id) && this._twinEligibleUnits().length) continue;
      const stickMag = Math.max(
        Math.abs(gp.axes[0] || 0),
        Math.abs(gp.axes[1] || 0),
        Math.abs(gp.axes[2] || 0),
        Math.abs(gp.axes[3] || 0),
      );
      if (stickMag > 0.5) continue; // definitely ghost
      candidates.push(gp);
    }
    if (candidates.length === 0) return null;
    if (candidates.length > 1) {
      console.log(`[manager] deferring bind at boot: ${candidates.length} candidate pads — waiting for user input to disambiguate`);
      return null;
    }
    const gp = candidates[0];
    const info = ControllerRegistry.identifyFromGamepadId(gp.id);
    slot._bind(gp, { controllerTypeHint: info?.controllerProfile || info?.protocol || null });
    this._attachMatchingPoolEntry(slot, pads);
    slot._emitBound();
    return gp;
  }

  /**
   * Bind a SPECIFIC slot to a SPECIFIC Gamepad pad — e.g. a versus/co-op
   * lobby where the user has already chosen both (pressed to join a chosen
   * place). Unlike _bindToFirstAvailableGamepad (which PICKS from `pads` with
   * ghost detection), the caller supplies the exact pad. Returns true if bound;
   * false if the slot is not unbound, the pad is missing, or the pad is already
   * in another slot. Attaches the matching WebHID pool entry (gyro/synthetic).
   */
  _bindToGamepad(slot, gp, pads = gp ? [gp] : []) {
    if (!slot || slot.state !== 'free' || slot._awaitingIdle || !gp) return false;
    if (this._places.some((s) => s.gamepadIndex != null && s.gamepadIndex === gp.index)) return false;
    // Steam's twin is its controller: bind the slot to the controller, never the twin.
    const pinfo = this._padInfo.get(gp.index);
    if (pinfo && pinfo.id === gp.id && pinfo.role === 'twin') {
      return !!(pinfo.unit && this._bindToController(slot, pinfo.unit));
    }
    if (pinfo && pinfo.unit && pinfo.unit.entry && pinfo.unit._place) return false;   // its controller is already slotted
    if (!this._padAllowed(gp)) return false;
    const info = ControllerRegistry.identifyFromGamepadId(gp.id);
    slot._bind(gp, { controllerTypeHint: info?.controllerProfile || info?.protocol || null });
    this._attachMatchingPoolEntry(slot, pads);
    slot._emitBound();
    return true;
  }

  /**
   * Bind a specific slot to a specific HID DEVICE — the HID-only counterpart
   * of _bindToGamepad, for controllers invisible to the Gamepad API (Steam
   * Controller Puck, DualSense over Bluetooth in 0x31 mode). Resolves the pool
   * entry for `device` (or its streaming same-vid:pid sibling on a fan-out Puck),
   * binds the slot with a HID-derived pseudo-pad, and attaches the entry so the
   * slot has gyro + synthetic buttons. Returns the bound slot, or null if the
   * slot is not unbound or no live pool entry matches.
   */
  _bindToHidDevice(slot, device) {
    if (!slot || slot.state !== 'free' || slot._awaitingIdle || !device) return null;
    const sameVp = (e) => e.device.vendorId === device.vendorId && e.device.productId === device.productId;
    let entry = this._hidEntriesWithoutSlot.get(device);
    // getDevices() can hand back a different handle object for the same physical
    // device — fall back to a streaming same-vid:pid entry.
    if (!entry) { for (const e of this._hidEntriesWithoutSlot.values()) if (sameVp(e) && e.hidActiveSince > 0) { entry = e; break; } }
    // Fan-out (Steam Puck): the designated handle may be a sibling interface
    // that never emits STATE — reroute to a same-vid:pid sibling that IS
    // streaming. BUT only when the designated handle isn't itself streaming:
    // the 2026 Puck is a MULTI-receiver where each paired body streams on its
    // OWN interface, so a streaming handle already IS its own unit. Collapsing
    // to "the first streaming sibling" here would attach the same body to every
    // slot (see [[multi-steam-controller]]). Keep a live handle; only rescue a
    // silent one.
    if (entry && entry.driver?.constructor?.needsSiblingFanout && !(entry.hidActiveSince > 0)) {
      for (const e of this._hidEntriesWithoutSlot.values()) if (sameVp(e) && e.hidActiveSince > 0) { entry = e; break; }
    }
    if (!entry) return null;
    const pseudoPad = {
      index: -1,
      id: `HID::${device.productName || ''} Vendor: ${device.vendorId.toString(16)} Product: ${device.productId.toString(16)}`,
      mapping: 'standard',
    };
    const info = ControllerRegistry.identifyFromGamepadId(pseudoPad.id);
    slot._bind(pseudoPad, { controllerTypeHint: info?.controllerProfile || info?.protocol || null });
    this._attachEntryToPlayerControllerSlot(slot, entry);
    slot._emitBound();
    return slot;
  }

  _isDeviceHeld(device) {
    if (this._hidEntriesWithoutSlot.has(device)) return true;
    return this._places.some((s) => s.hidDevice === device);
  }

  _psPressed(gp) {
    if (!gp) return false;
    const b = gp.buttons[this.opts.psButtonIndex];
    return !!(b && (b.pressed || (typeof b.value === 'number' && b.value > 0.5)));
  }

  /** Create a HidEntry for `device` and add it to the pool. */
  async poolDevice(device) {
    if (this._isDeviceHeld(device)) return this._hidEntriesWithoutSlot.get(device) || null;
    const inFlight = this._pooling.get(device);
    if (inFlight) return inFlight;
    const p = this._poolDeviceNow(device);
    this._pooling.set(device, p);
    try { return await p; } finally { this._pooling.delete(device); }
  }

  async _poolDeviceNow(device) {
    try {
      const driver = await ControllerRegistry.connect(device);
      let fusion;
      if (typeof this.opts.createFusion === 'function') fusion = this.opts.createFusion(device);
      else {
        // Lazy-load SensorFusion (pulls in `three`) only here, where a real
        // fusion is actually needed — see the import note at the top.
        const { SensorFusion } = await import('./sensor-fusion.js');
        fusion = new SensorFusion();
      }
      const entry = new HidEntry(device, driver, fusion);
      this._hidEntriesWithoutSlot.set(device, entry);
      return entry;
    } catch (err) {
      console.error('poolDevice failed', err);
      return null;
    }
  }

  /** Remove a device from the pool and destroy its entry (e.g. on disconnect). */
  _evictFromPool(device) {
    const entry = this._hidEntriesWithoutSlot.get(device);
    if (entry) {
      this._hidEntriesWithoutSlot.delete(device);
      entry.destroy();
    }
  }

  /** Attach a pool entry to a slot (called when a slot is bound, and when reconciling). */
  _attachEntryToPlayerControllerSlot(slot, entry) {
    // A phone controller's place holds the phone itself: never a WebHID entry (every path
    // that attaches one comes through here).
    if (slot._phone) return;
    if (slot._hidEntry === entry) return;
    if (slot._hidEntry) this._detachEntryFromPlayerControllerSlot(slot);
    this._hidEntriesWithoutSlot.delete(entry.device);
    slot._hidEntry = entry;
    slot._returningHid = null;
    entry.slot = slot;
    this._applyPlayerFeedback(slot, entry);
    slot._emit('hid-bound');
  }

  /** Detach the slot's entry back to the pool. */
  _detachEntryFromPlayerControllerSlot(slot) {
    const entry = slot._hidEntry;
    if (!entry) return;
    if (slot._pcs) void slot._pcs.controller;   // remember the controller before its WebHID source leaves
    this._clearPlayerFeedback(entry);
    entry.slot = null;
    slot._hidEntry = null;
    // Reset synthetic so a stale "PS pressed" doesn't bleed into the
    // pool's activity detection after the slot is unbound.
    resetSynthetic(entry.synthetic);
    entry.hidActiveSince = 0;
    this._hidEntriesWithoutSlot.set(entry.device, entry);
    slot._emit('hid-unbound');
  }

  /**
   * Light up the DualSense player-LED row + lightbar to reflect the slot
   * ordinal. P1 = blue, P2 = red (per #222 design). Silently no-ops for
   * drivers that don't implement setPlayerLEDs / setLightbar.
   */
  _applyPlayerFeedback(slot, entry) {
    const driver = entry.driver;
    if (!driver) return;
    const playerNum = this._places.indexOf(slot) + 1;
    const color = this.opts.playerColors?.[playerNum] || null;
    const pattern = driver.constructor.PLAYER_LED_PATTERNS?.[playerNum];
    // Prefer combined setPlayerFeedback (single output report = more
    // reliable over BT). Fall back to individual setters if the driver
    // only has those.
    if (typeof driver.setPlayerFeedback === 'function') {
      driver.setPlayerFeedback({
        playerLEDs: pattern != null ? pattern : undefined,
        lightbar: color || undefined,
      }).catch(() => {});
    } else {
      if (typeof driver.setPlayerLEDs === 'function' && pattern != null) {
        driver.setPlayerLEDs(pattern).catch(() => {});
      }
      if (color && typeof driver.setLightbar === 'function') {
        driver.setLightbar(color.r, color.g, color.b).catch(() => {});
      }
    }
  }

  _clearPlayerFeedback(entry) {
    const driver = entry.driver;
    if (!driver) return;
    if (typeof driver.setPlayerFeedback === 'function') {
      driver.setPlayerFeedback({ playerLEDs: 0, lightbar: { r: 0, g: 0, b: 0 } }).catch(() => {});
    } else {
      if (typeof driver.setPlayerLEDs === 'function') driver.setPlayerLEDs(0).catch(() => {});
      if (typeof driver.setLightbar === 'function') driver.setLightbar(0, 0, 0).catch(() => {});
    }
  }

  /**
   * Match vid:pid to a pool entry. Used by reconciliation + binding over HID.
   */
  _findPoolEntryByVidPid(vendorId, productId) {
    for (const entry of this._hidEntriesWithoutSlot.values()) {
      if (entry.device.vendorId === vendorId && entry.device.productId === productId) return entry;
    }
    return null;
  }

  /** Indices of buttons currently pressed on a gamepad-shaped object. */
  static _pressedSet(gp) {
    const set = new Set();
    const b = gp && gp.buttons;
    if (b) for (let i = 0; i < b.length; i++) {
      const x = b[i];
      if (x && (x.pressed || (typeof x.value === 'number' && x.value > 0.5))) set.add(i);
    }
    return set;
  }

  /**
   * Record this frame's pressed buttons into the rolling fold windows — one per
   * Gamepad pad, one per pooled HID handle. Folding reads these windows so a
   * press that lands on the two faces a frame or two apart still correlates.
   */
  _recordInput(pads, now) {
    for (const gp of pads) {
      if (!gp) continue;
      let m = this._recentPadBtns.get(gp.index);
      if (!m) { m = new Map(); this._recentPadBtns.set(gp.index, m); }
      for (const i of ControllerManager._pressedSet(gp)) m.set(i, now);
    }
    // Every WebHID entry, in a slot or pooled (0.6.x kept pooled only, so a slotted
    // controller could not be correlated with its Steam twin after the fact).
    for (const entry of this._allEntries()) {
      if (!entry._recentBtns) entry._recentBtns = new Map();
      for (const i of ControllerManager._pressedSet(entry.synthetic)) entry._recentBtns.set(i, now);
    }
  }

  /** Every HidEntry the manager holds, pooled or in a slot. */
  _allEntries() {
    const entries = new Set(this._hidEntriesWithoutSlot.values());
    for (const s of this._places) if (s._hidEntry) entries.add(s._hidEntry);
    return entries;
  }

  /** Buttons pressed within `ms` of this frame. */
  _pressedWithin(map, ms) {
    const s = new Set();
    if (!map) return s;
    for (const [i, ts] of map) if (this._frameNow - ts <= ms) s.add(i);
    return s;
  }

  /** When any button on this entry was last pressed (0 = never). */
  _lastPressOf(entry) {
    let t = 0;
    if (entry && entry._recentBtns) for (const ts of entry._recentBtns.values()) if (ts > t) t = ts;
    return t;
  }

  /** Buttons pressed within the fold window as of this frame. */
  _recentPressed(map) {
    const s = new Set();
    if (!map) return s;
    const w = this.opts.foldWindowMs;
    for (const [i, ts] of map) if (this._frameNow - ts <= w) s.add(i);
    return s;
  }

  /**
   * Pool entries (in no slot) that could belong to `slot` — the full vid:pid-OR-
   * productName set (same rule as _entryMatchesPlayerControllerSlot). We deliberately do NOT
   * narrow to vid:pid: a multi-interface pad (GameSir Super Nova presents
   * 054c:0ce6 to the Gamepad API but its real HID handle is 054c:09cc) is
   * reachable only by name, so a vid:pid-only candidate set binds NOTHING and
   * kills its gyro. Cross-wiring among candidates is prevented downstream by
   * input correlation (_correlateEntryByInput), not by shrinking this set.
   */
  _candidateEntriesForPlayerControllerSlot(slot) {
    const out = [];
    for (const entry of this._hidEntriesWithoutSlot.values()) {
      if (this._entryMatchesPlayerControllerSlot(entry, slot)) out.push(entry);
    }
    return out;
  }

  /**
   * Among several candidate entries that a slot's vid:pid can't tell apart
   * (two identical controllers — a real DS4 and a DS4-spoofing clone both on
   * 054c:*), pick the one whose OWN report stream shows the same input as the
   * slot's live Gamepad pad. That's the only signal that ties a physical unit
   * to its HID handle in the browser (no serial). Returns null when there's no
   * input to correlate on, or when two entries match equally — defer rather
   * than guess and cross-wire.
   */
  _correlateEntryByInput(candidates, gp) {
    if (!gp) return null;
    // Buttons over the fold window (not just this frame) — the binding press
    // reaches the Gamepad pad and the HID stream a frame or two apart.
    const target = this._recentPressed(this._recentPadBtns.get(gp.index));
    const axes = gp.axes || [];
    const thr = this.opts.axisActivityThreshold;
    const axisActive = axes.some((a) => Math.abs(a) > thr);
    if (target.size === 0 && !axisActive) return null;

    let best = null, bestScore = 0, tie = false;
    for (const e of candidates) {
      const ep = this._recentPressed(e._recentBtns);
      let score = 0;
      for (const i of target) if (ep.has(i)) score++;
      const ea = (e.synthetic && e.synthetic.axes) || [];
      for (let i = 0; i < 4; i++) {
        const a = axes[i] || 0;
        if (Math.abs(a) > thr && Math.sign(a) === Math.sign(ea[i] || 0) && Math.abs(a - (ea[i] || 0)) < 0.4) score += 0.5;
      }
      if (score > bestScore) { bestScore = score; best = e; tie = false; }
      else if (score === bestScore && score > 0) tie = true;
    }
    if (bestScore <= 0 || tie) return null;
    return best;
  }

  /**
   * Choose which pooled HID entry to attach to `slot`. Fast path (the norm):
   * exactly one candidate → that one, no input needed. Ambiguous (2+ identical
   * units) → correlate by the slot's live Gamepad input; defer (null) until the
   * player presses something rather than attaching the wrong unit's gyro.
   */
  _pickPoolEntryForPlayerControllerSlot(slot, pads) {
    // A slot whose controller went away takes back only its own controller.
    if (slot._returningHid || slot.state === 'bound-gone') return this._pickReturningEntryForPlayerControllerSlot(slot, pads);
    const candidates = this._candidateEntriesForPlayerControllerSlot(slot);
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];
    const gp = (pads && slot.gamepadIndex != null) ? pads[slot.gamepadIndex] : null;
    // Tier 1 — correlate live input among handles that have actually shown a
    // real button press. A pressed button appearing in a handle's own report
    // stream unambiguously identifies the physical unit (real DS4, DualSense).
    // Never binds an idle handle, so it can't cross-wire to a phantom.
    const pressers = candidates.filter((e) => e._everPressed);
    const corr = this._correlateEntryByInput(pressers, gp);
    if (corr) return corr;
    // Tier 2 — a handle that has never pressed a real button can't be input-
    // correlated: either a truly gyro-only interface, or a spoof (GameSir-as-DS4)
    // whose HID buttons are always zero because its buttons live on the Gamepad
    // API. Bind it when it's the SOLE such candidate — otherwise its gyro is
    // stranded and the slot stays mislabeled as the spoofed Gamepad identity. We
    // never fall back to a non-correlated presser (that cross-wires to an idle
    // real unit).
    const silent = candidates.filter((e) => !e._everPressed);
    // ...but not while a press is in flight: a presser's own report stream
    // shows a press (within the fold window) that the slot's pad hasn't shown
    // yet. The HID report and the Gamepad sample of one press land a frame or
    // two apart, so this is that slot's unit about to correlate — attaching the
    // silent handle now would hand the slot the OTHER player's identical unit.
    // Defer a frame; Tier 1 matches once the pad catches up.
    if (silent.length === 1) {
      const padNow = gp ? this._recentPressed(this._recentPadBtns.get(gp.index)) : new Set();
      const inFlight = padNow.size === 0 && pressers.some((e) => this._recentPressed(e._recentBtns).size > 0);
      if (inFlight) return null;
      return silent[0];
    }
    return null;
  }

  // ── A controller coming back to its slot ──
  //
  // A slot whose controller went away (disconnected, or its pad left) is kept,
  // and takes back its own controller when it returns. The browser can't tell
  // two identical controllers apart (WebHID has no serial), so:
  //   - A controller that was already there when the slot's controller went
  //     away is never the one coming back (an identical spare nobody joined
  //     with stays a spare).
  //   - A controller that arrived since goes back with no press only when it
  //     is the one controller of its model not in use: no other controller of
  //     that model is Available with no slot (WebHID or Gamepad API).
  //   - Otherwise it goes back when it presses a button (or, for a slot that
  //     still has its Gamepad pad, when that pad's live input matches).

  /** When this slot's controller last went away (its WebHID device or its pad, the later), or null. */
  _returnSince(slot) {
    const times = [slot._returningHid && slot._returningHid.at, slot._goneAt].filter((t) => typeof t === 'number');
    return times.length ? Math.max(...times) : null;
  }

  /** The model of the controller this slot is waiting for: { vendorId, productId, productName }. */
  _returningModel(slot) {
    if (slot._returningHid) return slot._returningHid;
    const vp = ControllerRegistry.parseGamepadVendorProduct(slot.controllerLabel);
    return { vendorId: vp ? vp.vendorId : null, productId: vp ? vp.productId : null, productName: '' };
  }

  /** Is this controller (unit) of this model? By vid:pid on either source, or the WebHID product name. */
  _unitIsModel(u, model) {
    const d = u.entry && u.entry.device;
    if (d) {
      if (model.vendorId != null && d.vendorId === model.vendorId && d.productId === model.productId) return true;
      if (model.productName && (d.productName || '') === model.productName) return true;
    }
    if (u.padId && model.vendorId != null) {
      const vp = ControllerRegistry.parseGamepadVendorProduct(u.padId);
      if (vp && vp.vendorId === model.vendorId && vp.productId === model.productId) return true;
    }
    return false;
  }

  /**
   * Controllers of `model` that are Available and in no slot, apart from
   * `except` (the candidates themselves): identical spares.
   */
  _identicalSparesOf(model, except) {
    return this._units.filter((u) => {
      if (except.has(u) || !u.available || !this._unitIsModel(u, model)) return false;
      if (!u.entry && !this._padUnitListed(u)) return false;
      return !this._places.some((s) => s.state !== 'free'
        && ((u.entry && s._hidEntry === u.entry) || (u.padIndex != null && s.gamepadIndex === u.padIndex)));
    });
  }

  /** Did a source first seen at `at` arrive after `since`? Unknown either way: yes (as before 0.11). */
  static _arrivedSince(at, since) {
    return since == null || at == null || at >= since;
  }

  /** When a pooled entry arrived: when it was pooled, else when its unit was first seen. */
  _entryArrivedAt(e) {
    if (typeof e.pooledAt === 'number') return e.pooledAt;
    const u = this._unitByEntry.get(e);
    return u ? u.createdAt : null;
  }

  /** May this pooled entry be the controller `slot` is waiting for? (Same model; arrived since it went away.) */
  _entryMayReturnTo(entry, slot) {
    const r = slot._returningHid;
    if (r && !(entry.device.vendorId === r.vendorId && entry.device.productId === r.productId
      && (entry.device.productName || '') === r.productName)) return false;
    return ControllerManager._arrivedSince(this._entryArrivedAt(entry), this._returnSince(slot));
  }

  /**
   * The pooled WebHID entry that is this slot's own controller coming back,
   * or null (none yet, or it must press a button first). See the rule above.
   */
  _pickReturningEntryForPlayerControllerSlot(slot, pads) {
    const candidates = this._candidateEntriesForPlayerControllerSlot(slot).filter((e) => this._entryMayReturnTo(e, slot));
    if (candidates.length === 0) return null;
    const units = new Set(candidates.map((e) => this._unitByEntry.get(e)).filter(Boolean));
    const spares = this._identicalSparesOf(this._returningModel(slot), units);
    if (candidates.length === 1 && spares.length === 0) return candidates[0];
    // Identical controllers about: it comes back by pressing a button.
    const pressing = candidates.filter((e) => typeof e.hasFreshButtonPress === 'function' && e.hasFreshButtonPress());
    if (pressing.length === 1) return pressing[0];
    // A slot that still has its Gamepad pad: the pad's live input picks it.
    const gp = (pads && slot.gamepadIndex != null) ? pads[slot.gamepadIndex] : null;
    return this._correlateEntryByInput(candidates.filter((e) => e._everPressed), gp);
  }

  /**
   * Find an already-bound slot that this pool entry belongs to but isn't
   * yet attached to — matched by the slot's gamepad vid:pid OR by productName
   * substring (covers multi-interface pads like GameSir Super Nova where
   * the Gamepad API and WebHID report different vid:pid for one physical
   * device). Returns the slot or null. Attach-only: never binds a slot.
   */
  _findPlayerControllerSlotAwaitingEntry(entry, pads) {
    const matching = this._places.filter((s) =>
      s.state === 'bound' && !s._hidEntry && !s._phone && this._entryMatchesPlayerControllerSlot(entry, s)
      // A slot waiting for its own controller to come back never takes one
      // that was there all along (an identical spare's press binds its own slot).
      && (!s._returningHid || this._entryMayReturnTo(entry, s))
    );
    if (matching.length <= 1) return matching[0] || null;
    // Two identical-vid:pid units, two slots each awaiting their HID handle:
    // attach this entry to the slot whose Gamepad pad shows the same button THIS
    // entry's own report stream shows pressed (over the fold window). No shared
    // press → defer.
    const ep = this._recentPressed(entry._recentBtns);
    if (ep.size) {
      for (const s of matching) {
        const sp = this._recentPressed(this._recentPadBtns.get(s.gamepadIndex));
        for (const i of ep) if (sp.has(i)) return s;
      }
    }
    return null;
  }

  /**
   * Does this pool entry belong to `slot`'s controller? Matched by the
   * slot's gamepad vid:pid OR by productName substring (covers multi-
   * interface pads like GameSir Super Nova where the Gamepad API and
   * WebHID report different vid:pid for one physical device). Works for
   * a slot whose controller is gone too — a kept binding keeps controllerLabel.
   */
  _entryMatchesPlayerControllerSlot(entry, slot) {
    const vp = ControllerRegistry.parseGamepadVendorProduct(slot.controllerLabel);
    if (vp && vp.vendorId === entry.device.vendorId && vp.productId === entry.device.productId) return true;
    const name = (entry.device.productName || '').trim().toLowerCase();
    if (name && slot.controllerLabel && slot.controllerLabel.toLowerCase().includes(name)) return true;
    return false;
  }

  /**
   * A live Gamepad-API pad whose stable id matches `slot`'s remembered
   * controller and that no OTHER slot already owns. Used for sticky
   * reconnect (a slot that kept its binding getting the SAME physical
   * controller back, keeping its player number).
   */
  _findReturningPadForPlayerControllerSlot(slot, pads) {
    if (!slot.controllerId) return null;
    // Identical pads share a stable id, so the rule for a controller coming
    // back applies (see _pickReturningEntryForPlayerControllerSlot).
    const since = this._returnSince(slot);
    const candidates = pads.filter((p) => {
      if (!p || stableIdFor(p) !== slot.controllerId) return false;
      if (this._places.some((o) => o !== slot && o.gamepadIndex === p.index)) return false;
      const info = this._padInfo.get(p.index);
      return ControllerManager._arrivedSince(info ? info.firstSeenAt : null, since);
    });
    if (candidates.length === 0) return null;
    const units = new Set(candidates.map((p) => { const i = this._padInfo.get(p.index); return i && i.unit; }).filter(Boolean));
    const spares = this._identicalSparesOf(this._returningModel(slot), units);
    if (candidates.length === 1 && spares.length === 0) return candidates[0];
    const pressing = candidates.filter((p) => gamepadHasButtonPress(p));
    return pressing.length === 1 ? pressing[0] : null;
  }

  /**
   * The Gamepad-API pad the units already know is this WebHID slot's own
   * controller (a linked pad of the same unit), not owned by another slot.
   * Adopted whether or not a press binds a new slot: it is the slot's own
   * controller, not a second one.
   */
  _ownPadOfHidPlayerControllerSlot(slot, pads) {
    const owned = new Set(this._places.filter((s) => s.gamepadIndex != null).map((s) => s.gamepadIndex));
    return (pads || []).find((p) => {
      if (!p || owned.has(p.index)) return false;
      const info = this._padInfo.get(p.index);
      return !!(info && info.role === 'linked' && info.unit && info.unit.entry === slot._hidEntry);
    }) || null;
  }

  /**
   * For a slot bound over WebHID (its attached HID handle carries buttons), find
   * that device's own Gamepad-API pad — same vid:pid, not already owned by
   * another slot. Prevents a DS4/DualSense that is slotted over WebHID from leaving
   * a redundant free-floating pad that would bind a second slot (and shows as a phantom
   * panel row). Two identical pads → the one whose recent buttons match THIS
   * slot's HID stream; ambiguous & idle → wait. Used only while a press binds a
   * new slot (it may be a second identical controller).
   */
  _findUnslottedPadForHidPlayerControllerSlot(slot, pads) {
    const d = slot._hidEntry && slot._hidEntry.device;
    if (!d) return null;
    const owned = new Set(this._places.filter((s) => s.gamepadIndex != null).map((s) => s.gamepadIndex));
    const candidates = (pads || []).filter((p) => {
      if (!p || owned.has(p.index)) return false;
      const vp = ControllerRegistry.parseGamepadVendorProduct(p.id);
      return vp && vp.vendorId === d.vendorId && vp.productId === d.productId;
    });
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];
    const hidBtns = this._recentPressed(slot._hidEntry._recentBtns);
    if (hidBtns.size) {
      for (const p of candidates) {
        const padBtns = this._recentPressed(this._recentPadBtns.get(p.index));
        for (const i of hidBtns) if (padBtns.has(i)) return p;
      }
    }
    return null;
  }


  // ════════════════════════════════════════════════════════════
  // Controller units — one physical controller across its sources
  // (src/units.js, docs/controller-units.md)
  // ════════════════════════════════════════════════════════════

  /**
   * Feed Steam's XInput slot map ([{ index, handle, type }], from the Steamworks
   * bridge's getControllerForGamepadIndex / getInputTypeForHandle), or null when
   * the page is not running under Steam. Call it every frame before
   * ingestFrame; core never talks to Steam itself. Under Steam any captured
   * WebHID controller (not only a Steam Controller) can have an XInput twin.
   * @param {Array<{index:number, handle:string|number, type:string|number}>|null|undefined} map
   */
  setSteamInputMap(map) { this._steamMap = Array.isArray(map) ? map : null; }

  /**
   * 0.17 · The Steam Input check: is Steam holding a motion controller that
   * WebHID would read (so it has lost its gyro)? A plain report an app shows or
   * logs; see steam-input.js. Uses the slot map last given to setSteamInputMap.
   * @param {{ pads?: any[], launch?: any, appName?: string }} [o]
   * @returns {import('./steam-input.js').SteamInputCheck}
   */
  steamInputCheck({ pads = [], launch = null, appName } = {}) {
    return steamInputCheck({ steamMap: this._steamMap, controllers: this.allControllers(), pads, launch, appName });
  }

  /**
   * The Available controllers a player could use right now, oldest first: one
   * per controller whatever it arrives through (WebHID, a live or frozen
   * Gamepad pad, Steam's XInput twin). Receiver interfaces that never
   * reported, controllers that stopped reporting, Steam twins and pads the
   * host's padFilter rejects are left out.
   * @returns {Controller[]}
   */
  _listedControllers() {
    return this._units.filter((u) => u.available && (u.entry || this._padUnitListed(u)))
      .concat(this._phoneControllers.filter((c) => c.available));
  }

  /** The controller in a place, or null (also null while it is disconnected). @param {Place} s */
  _controllerOfPlace(s) {
    if (!s || s.state !== 'bound') return null;
    if (s._phone) return s._phone;
    if (s._hidEntry) return this._unitByEntry.get(s._hidEntry) || null;
    if (s.gamepadIndex != null) {
      const info = this._padInfo.get(s.gamepadIndex);
      return (info && info.unit) || null;
    }
    return null;
  }
  /**
   * The controller a Gamepad API index belongs to (its own pad, or Steam's
   * XInput twin of it), or null.
   * @param {number|{index: number}|null} gamepad  a Gamepad, or its `index`
   * @returns {Controller|null}
   */
  controllerForGamepad(gamepad) {
    const index = gamepad != null && typeof gamepad === 'object' ? gamepad.index : gamepad;
    const info = this._padInfo.get(index);
    return (info && info.unit) || null;
  }

  /**
   * The controller of a WebHID device the manager holds (in a slot or not), or null.
   * @param {object} device  the HIDDevice
   * @returns {Controller|null}
   */
  controllerForHidDevice(device) {
    if (!device) return null;
    for (const [e, u] of this._unitByEntry) if (e.device === device) return u;
    return null;
  }

  /**
   * Is this Gamepad pad Steam's virtual XInput twin of a controller the
   * manager already reads over WebHID? A twin never binds a slot and is never
   * listed; its presses belong to its unit.
   * @param {Gamepad|number|null} gpOrIndex
   */
  isTwinPad(gpOrIndex) {
    if (gpOrIndex == null) return false;
    const i = typeof gpOrIndex === 'number' ? gpOrIndex : gpOrIndex.index;
    const info = this._padInfo.get(i);
    if (!info) return false;
    if (typeof gpOrIndex === 'object' && gpOrIndex.id !== info.id) return false;
    return info.role === 'twin';
  }

  /**
   * Bind a slot to a controller (the app chose it, e.g. a navigator screen
   * with bindPlayerControllerSlotOnPress off): binds its WebHID source when it
   * has one (plus its own Gamepad pad, never Steam's twin), else its pad.
   * Returns the slot, or null when the slot is not unbound or the controller
   * is already in a slot.
   * @param {Place|null} slot
   * @param {Controller} unit
   * @returns {Place|null}
   */
  _bindToController(slot, unit) {
    if (!slot || !unit || slot.state !== 'free' || slot._awaitingIdle) return null;
    if (unit._place) return null;
    if (unit._phone) {
      // A phone controller of this manager: no WebHID entry and no pad, so the
      // place holds the controller itself. It may be bound while Unavailable
      // (the game knows the phone; it is on its way back).
      if (!this._phoneControllers.includes(unit)) return null;
      slot.state = 'bound';
      slot._reporting = true;
      slot._phone = unit;
      slot.gamepadIndex = null;
      slot.controllerId = `phone:${unit.id}`;
      slot.controllerLabel = null;
      slot.controllerType = 'phone';
      slot._emitBound();
      return slot;
    }
    const pads = this._lastPads || [];
    if (unit.entry) {
      if (!this._bindToHidDevice(slot, unit.entry.device)) return null;
      if (unit.padIndex != null && pads[unit.padIndex] && !this._places.some((o) => o !== slot && o.gamepadIndex === unit.padIndex)) slot.gamepadIndex = unit.padIndex;
      return slot;
    }
    const gp = unit.padIndex != null ? pads[unit.padIndex] : null;
    return gp && this._bindToGamepad(slot, gp, pads) ? slot : null;
  }

  _playerControllerSlotForUnit(u) {
    for (const s of this._places) {
      if (s.state !== 'bound') continue;
      if (u._phone || s._phone) { if (s._phone === u) return s; continue; }
      if (u.entry && s._hidEntry === u.entry) return s;
      if (!u.entry && u.padIndex != null && s.gamepadIndex === u.padIndex && !s._hidEntry) return s;
    }
    return null;
  }

  /** A pad-only unit is listed unless the host's padFilter vetoes it or its sticks sit pinned (a BT ghost). */
  _padUnitListed(u) {
    const gp = u.padIndex != null ? (this._lastPads || [])[u.padIndex] : null;
    if (!gp || !this._padAllowed(gp)) return false;
    if (u._place) return true;
    const axes = gp.axes || [];
    return !(Math.max(0, ...Array.from(axes).slice(0, 4).map((a) => Math.abs(a || 0))) > 0.5);
  }

  /** WebHID units Steam could be mirroring as an XInput pad and that have no twin yet. */
  _twinEligibleUnits() {
    const underSteam = this._steamMap !== null;
    return this._units.filter((u) => u.entry && u.available && u.twinPadIndex == null
      && (isSteamControllerEntry(u.entry) || underSteam));
  }

  /** Our protocol family for a unit ('steam', 'dualsense', …). */
  static _familyOf(u) {
    if (!u.entry) return null;
    if (isSteamControllerEntry(u.entry)) return 'steam';
    return (u.entry.driver && u.entry.driver.entry && u.entry.driver.entry.protocol) || null;
  }

  /**
   * Rebuild the unit picture for this frame: one unit per WebHID entry (with
   * whether it is Available), then every Gamepad pad classified as a unit's own pad, a
   * Steam twin, pending (an XInput press waiting for its hardware report), or
   * a pad-only unit. Runs every frame, before any slot is bound.
   */
  _reconcileUnits(pads, now) {
    const entries = this._allEntries();
    for (const e of entries) {
      let u = this._unitByEntry.get(e);
      if (!u) {
        u = new Controller(this);
        u.entry = e; u.createdAt = now;
        this._unitByEntry.set(e, u);
        this._units.push(u);
      }
      u._unavailableBecause = hidUnavailableBecause(e, now, this.opts.controllerUnavailableAfterMs);
    }
    // WebHID units whose entry left (disconnect / phantom eviction).
    for (const u of this._units) {
      if (u.entry && !entries.has(u.entry)) {
        this._unitByEntry.delete(u.entry);
        u._unavailableBecause = 'disconnected';
        if (u.padIndex != null) { this._padInfo.delete(u.padIndex); u.padIndex = null; }
        if (u.twinPadIndex != null) { this._padInfo.delete(u.twinPadIndex); u.twinPadIndex = null; }
      }
    }

    const live = new Map();
    for (const gp of pads) if (gp) live.set(gp.index, gp);
    for (const [i, info] of [...this._padInfo]) {
      const gp = live.get(i);
      if (!gp || gp.id !== info.id) this._forgetPad(i, info);
    }
    this._units = this._units.filter((u) => u._unavailableBecause !== 'disconnected');

    for (const gp of live.values()) {
      let info = this._padInfo.get(gp.index);
      if (!info) {
        info = { id: gp.id, role: 'new', unit: null, prev: new Set(), onsetAt: 0, checkAt: 0, holdUntil: 0, bindPress: false, lastTs: gp.timestamp, changedAt: now, firstSeenAt: now };
        this._padInfo.set(gp.index, info);
      }
      const pressed = ControllerManager._pressedSet(gp);
      let onset = false;
      for (const b of pressed) if (!info.prev.has(b)) { onset = true; break; }
      info.prev = pressed;
      if (gp.timestamp !== info.lastTs) { info.lastTs = gp.timestamp; info.changedAt = now; }
      if (onset) info.onsetAt = now;
      this._classifyPad(gp, info, pads, now, onset);
    }
  }

  _forgetPad(i, info) {
    const u = info.unit;
    if (u) {
      if (u.padIndex === i) { u.padIndex = null; u.padId = null; u.padFrozen = false; }
      if (u.twinPadIndex === i) { u.twinPadIndex = null; u.twinPadId = null; u.steamSlot = null; }
      if (!u.entry && u.padIndex == null) u._unavailableBecause = 'disconnected';
    }
    this._padInfo.delete(i);
  }

  _setRole(gp, info, role, unit) {
    const prev = info.unit;
    if (prev && prev !== unit) {
      if (prev.padIndex === gp.index) { prev.padIndex = null; prev.padId = null; prev.padFrozen = false; }
      if (prev.twinPadIndex === gp.index) { prev.twinPadIndex = null; prev.twinPadId = null; }
      if (!prev.entry && prev.padIndex == null) prev._unavailableBecause = 'disconnected';
    }
    info.role = role;
    info.unit = unit;
    if (role === 'linked' && unit) { unit.padIndex = gp.index; unit.padId = gp.id; }
    if (role === 'twin' && unit) { unit.twinPadIndex = gp.index; unit.twinPadId = gp.id; }
    if (role === 'twin' || role === 'pending' || role === 'ambiguous') {
      if (prev && !prev.entry && prev !== unit) prev._unavailableBecause = 'disconnected';
    }
    if (role === 'twin') { info.bindPress = false; info.holdUntil = 0; }
  }

  _standalone(gp, info, now) {
    let u = info.unit;
    if (!u || u.entry || u._unavailableBecause === 'disconnected') {
      u = new Controller(this);
      u.createdAt = now;
      this._units.push(u);
    }
    this._setRole(gp, info, 'standalone', u);
    u.padIndex = gp.index; u.padId = gp.id; u._unavailableBecause = null;
    return u;
  }

  _linkTwin(gp, info, unit, steamSlot) {
    this._setRole(gp, info, 'twin', unit);
    if (unit && steamSlot) unit.steamSlot = steamSlot;
  }

  /**
   * What is this pad? The rules, in order (docs/controller-units.md §Merging):
   *   1. a slot holds it together with a WebHID entry → that unit's own pad
   *   2. it carries a vid:pid (or a product name a WebHID entry has) → that
   *      unit's own pad; two identical candidates → the one whose recent
   *      presses match, else 'ambiguous' (hidden until a press decides)
   *   3. an XInput pad (no vid:pid) → Steam's twin of a unit when Steam's slot
   *      map says so by rank, or when its presses mirror that unit's within
   *      twinWindowMs; a press nothing mirrors yet waits twinBindHoldMs
   *      ('pending') while some unit could still be mirrored
   *   4. otherwise a pad-only unit
   * A twin whose later press has no matching hardware press is let go.
   */
  _classifyPad(gp, info, pads, now, onset) {
    const owner = this._places.find((s) => s.state === 'bound' && s.gamepadIndex === gp.index);
    if (owner && owner._hidEntry) {
      const u = this._unitByEntry.get(owner._hidEntry);
      if (u && !(info.role === 'linked' && info.unit === u)) this._setRole(gp, info, 'linked', u);
      if (u) this._updateFrozen(u, info);
      return;
    }

    // Sticky links.
    if (info.role === 'linked' && info.unit && info.unit.entry && info.unit._unavailableBecause !== 'disconnected' && info.unit.padIndex === gp.index) {
      this._updateFrozen(info.unit, info);
      return;
    }

    const vp = ControllerRegistry.parseGamepadVendorProduct(gp.id);
    const xinput = !vp && isXInputPadId(gp.id);

    if (!xinput) {
      // Same candidate rule as attaching an entry to a slot (_entryMatchesPlayerControllerSlot): vid:pid OR
      // product name. Not vid:pid alone: a GameSir Super Nova shows 054c:0ce6
      // to the Gamepad API while its real HID handle is 054c:09cc, and an idle
      // DualSense 0ce6 may be pooled too.
      const id = String(gp.id || '').toLowerCase();
      const cands = this._units.filter((u) => {
        if (!u.entry || u._unavailableBecause === 'disconnected' || u.padIndex != null) return false;
        const d = u.entry.device;
        if (vp && d.vendorId === vp.vendorId && d.productId === vp.productId) return true;
        const n = (d.productName || '').trim().toLowerCase();
        return !!n && id.includes(n);
      });
      if (cands.length === 1) { this._setRole(gp, info, 'linked', cands[0]); return; }
      if (cands.length > 1) {
        // Two or more look alike: the same Tier 1 / Tier 2 rules a slot's entry is picked by,
        // and only on a press (an idle pad gives no evidence).
        const padSet = this._recentPressed(this._recentPadBtns.get(gp.index));
        if (padSet.size) {
          const pressers = cands.filter((u) => u.entry._everPressed);
          const corr = this._correlateEntryByInput(pressers.map((u) => u.entry), gp);
          let pick = corr ? cands.find((u) => u.entry === corr) : null;
          if (!pick) {
            const silent = cands.filter((u) => !u.entry._everPressed);
            const inFlight = pressers.some((u) => this._recentPressed(u.entry._recentBtns).size > 0);
            if (silent.length === 1 && !inFlight) pick = silent[0];
          }
          if (pick) { this._setRole(gp, info, 'linked', pick); return; }
        }
        if (owner) { this._standalone(gp, info, now); return; }
        this._setRole(gp, info, 'ambiguous', null);
        return;
      }
      this._standalone(gp, info, now);
      return;
    }

    // ── XInput pad ──
    const steamSlot = steamSlotForPadIndex(pads, gp.index, this._steamMap);
    if (info.role === 'twin') {
      // Contradiction: the twin pressed and its unit did not, around that press.
      if (onset) info.checkAt = now + this.opts.twinBindHoldMs;
      if (info.checkAt && now >= info.checkAt) {
        info.checkAt = 0;
        const u = info.unit;
        const lastPress = u ? this._lastPressOf(u.entry) : now;
        if (u && !(lastPress >= info.onsetAt - this.opts.twinWindowMs)) {
          this._standalone(gp, info, now);
          return;
        }
      }
      if (info.unit) { if (steamSlot) info.unit.steamSlot = steamSlot; return; }
      // An unassigned twin: settle which unit once a press is unique.
    }

    const eligible = this._twinEligibleUnits();
    if (!eligible.length) {
      if (info.role !== 'twin') {
        const u = this._standalone(gp, info, now);
        u.steamSlot = steamSlot;
      }
      return;
    }

    // Rank evidence from Steam's slot map (sound only when the counts agree).
    if (steamSlot) {
      const fam = steamTypeFamily(steamSlot.type);
      let famUnits = fam ? eligible.filter((u) => ControllerManager._familyOf(u) === fam) : [];
      if (!fam && isUnknownSteamType(steamSlot.type)) {
        // #535: a Steam Controller switched on after launch keeps type 0. When
        // WebHID holds more Steam Controllers than Steam has named, the first
        // unnamed slots are their twins.
        const steamUnits = this._units.filter((u) => u.entry && u.available && isSteamControllerEntry(u.entry));
        const named = this._steamMap.filter((e) => steamTypeFamily(e.type) === 'steam').length;
        const unknown = this._steamMap.filter((e) => isUnknownSteamType(e.type)).sort((a, b) => a.index - b.index);
        const rank = unknown.findIndex((e) => e.index === steamSlot.index);
        if (rank >= 0 && rank < steamUnits.length - named) famUnits = eligible.filter((u) => isSteamControllerEntry(u.entry));
      }
      if (famUnits.length === 1) { this._linkTwin(gp, info, famUnits[0], steamSlot); return; }
      if (famUnits.length > 1 && info.role !== 'twin') {
        // A twin of one of them; which one, a press will tell.
        const mirrored = this._mirroredUnits(gp, famUnits);
        this._linkTwin(gp, info, mirrored.length === 1 ? mirrored[0] : null, steamSlot);
        return;
      }
    }

    const mirrored = this._mirroredUnits(gp, eligible);
    if (mirrored.length === 1) { this._linkTwin(gp, info, mirrored[0], steamSlot); return; }
    if (mirrored.length > 1) {
      const twins = [...this._padInfo.values()].filter((x) => x !== info && x.role === 'twin').length;
      if (info.role === 'twin' || twins < eligible.length) { this._linkTwin(gp, info, null, steamSlot); return; }
    }
    if (info.role === 'twin') return;

    // A press nothing mirrors yet: hold its bind for the hardware's report.
    // A pad never seen before stays unlisted while it waits (a twin must not
    // flash up as a controller); a pad already listed keeps its unit and row.
    if (onset && !owner) {
      info.holdUntil = now + this.opts.twinBindHoldMs; info.bindPress = true;
      // The buttons of that press (lab #196: during a host prompt only confirm joins, and a quick
      // tap may be let go before the hold ends).
      info.bindPressed = gp.buttons ? Array.from(gp.buttons, (b) => !!(b && b.pressed)) : [];
    }
    const holding = info.holdUntil > now;
    if (holding && (info.role === 'new' || info.role === 'pending')) { this._setRole(gp, info, 'pending', null); return; }
    const u = (info.role === 'standalone' && info.unit && info.unit._unavailableBecause !== 'disconnected') ? info.unit : this._standalone(gp, info, now);
    u.steamSlot = steamSlot;
  }

  /** Units whose recent presses include every button this pad pressed recently. */
  _mirroredUnits(gp, units) {
    const padSet = this._pressedWithin(this._recentPadBtns.get(gp.index), this.opts.twinWindowMs);
    if (!padSet.size) return [];
    return units.filter((u) => {
      const es = this._pressedWithin(u.entry._recentBtns, this.opts.twinWindowMs);
      for (const b of padSet) if (!es.has(b)) return false;
      return true;
    });
  }

  /** A linked pad that stopped changing while its WebHID source keeps pressing is frozen. */
  _updateFrozen(u, info) {
    if (!u.entry) return;
    const lastPress = this._lastPressOf(u.entry);
    if (lastPress > info.changedAt + 250) u.padFrozen = true;
    else if (info.changedAt > lastPress && u.padFrozen && info.prev.size) u.padFrozen = false;
  }

  /**
   * A slot holding a pad that turned out to be Steam's twin: move the slot to
   * the twin's unit when that controller is in no slot (same player, the real
   * source), else unbind it. Runs whether or not a press binds a slot
   * (bindPlayerControllerSlotOnPress): a twin never holds a slot.
   */
  _resolveTwinPlayerControllerSlots(now) {
    for (const s of this._places) {
      if (s.state !== 'bound' || s._hidEntry || s.gamepadIndex == null) continue;
      const info = this._padInfo.get(s.gamepadIndex);
      if (!info || info.role !== 'twin') continue;
      const u = info.unit;
      if (u && u.entry && !u._place && this._hidEntriesWithoutSlot.has(u.entry.device)) {
        const d = u.entry.device;
        s.gamepadIndex = null;
        s.controllerLabel = `HID::${d.productName || ''} Vendor: ${d.vendorId.toString(16)} Product: ${d.productId.toString(16)}`;
        s.controllerId = `${s.controllerLabel}::standard`;
        const ident = ControllerRegistry.identifyFromGamepadId(s.controllerLabel);
        s.controllerType = ident?.controllerProfile || ident?.protocol || s.controllerType;
        this._attachEntryToPlayerControllerSlot(s, u.entry);
        s._emit('rebound');
        console.log(`[manager] ${s.id}: held Steam's XInput twin; moved to its controller (${d.productName || 'WebHID'})`);
        continue;
      }
      const freedIndex = s.gamepadIndex;
      // The host's slot held the twin: the player of the slot that holds the real controller
      // keeps the role (no "left" prompt at a Steam boot).
      const realSlot = u ? this.playerControllerSlotOf(u) : null;
      this._hostHeir = realSlot && realSlot.player && realSlot.player !== (s._pcs && s._pcs.player) ? realSlot.player : null;
      try { s._unbind('duplicate'); } finally { this._hostHeir = null; }
      this._unboundAtByPadIndex.set(freedIndex, now);   // Steam's twin pad, never a controller of its own
      console.log(`[manager] ${s.id}: held Steam's XInput twin of a slotted controller; slot unbound`);
    }
  }

  /**
   * Each place remembers whether its WebHID controller is reporting (false: it
   * stopped). With no slot-kept time set (the default), the slot of one that
   * stopped is unbound here at once: only a slot that holds the controller's
   * WebHID source, and at this point of the frame, as the manager always did.
   */
  _applyReporting(now) {
    for (const s of this._places) {
      if (s.state !== 'bound' || !s._hidEntry) continue;
      const u = this._unitByEntry.get(s._hidEntry);
      if (!u) continue;
      s._reporting = u.unavailableBecause !== 'stopped-reporting';
      if (!s._reporting && this.unbindPlayerControllerSlotAfterUnavailableMs == null) {
        this._detachEntryFromPlayerControllerSlot(s);
        // No cooldown: that guards a leave gesture from binding the slot
        // again while the button is still down. Nothing is pressing a
        // switched-off controller, and its first press back should bind a slot.
        s._unbind('unavailable');
        console.log(`[manager] ${s.id}: its controller stopped reporting for ${this.opts.controllerUnavailableAfterMs} ms (switched off); slot unbound`);
      }
    }
  }
  /**
   * 'controller-availability-changed' for every controller whose `available`
   * differs from what the last event said. A controller first seen
   * Unavailable sends nothing until it is Available.
   *
   * Runs twice a frame. Right after the controllers are reconciled it sends
   * every "now Unavailable" (so it comes before the unbind it may cause) and,
   * usually, every "now Available". While a slot is kept for a disconnected
   * controller, "now Available" waits for the end of the frame: a returning
   * device is a new record, and by then the kept slot has taken it, so
   * playerControllerSlotOf(controller) answers inside the listener.
   * @param {boolean} endOfFrame
   */
  _emitAvailabilityChanges(endOfFrame) {
    const was = this._availableControllers;
    if (!endOfFrame) {
      for (const u of [...was]) {
        if (u.available) continue;
        was.delete(u);
        this._emitEvent('controller-availability-changed', { controller: u, available: false, unavailableBecause: u.unavailableBecause });
      }
      // A phone's kept slot takes no returning device (the game says when the phone is back),
      // so it defers nothing.
      this._availabilityDeferred = this._places.some((s) => s._pcs && !s._phone
        && (s.state === 'bound-gone' || (s._pcs._controller && s._pcs._controller._unavailableBecause === 'disconnected')));
      if (this._availabilityDeferred) return;
    } else if (!this._availabilityDeferred) return;
    for (const u of this._units) {
      if (!u.available || was.has(u)) continue;
      was.add(u);
      this._emitEvent('controller-availability-changed', { controller: u, available: true, unavailableBecause: null });
    }
  }

  /** Is the controller a pre-made place holds Available? (Unknown, before any frame has named it: yes.) */
  _slotControllerAvailable(s) {
    if (s.state === 'bound-gone') return false;
    const c = s._pcs ? s._pcs.controller : this._controllerOfPlace(s);
    return c ? c.available : true;
  }

  /**
   * How long a slot is kept for this cause of Unavailable
   * (`controller.unavailableBecause`): the setting's number, or its value for
   * the cause when it is `{ stoppedReporting, disconnected }` (a cause it
   * leaves out, and 'never-reported', are kept). Null while the setting is not set.
   * @param {'never-reported' | 'stopped-reporting' | 'disconnected' | null} cause
   * @returns {number|null}
   */
  _slotKeptMs(cause) {
    const v = this.unbindPlayerControllerSlotAfterUnavailableMs;
    if (v == null) return null;
    if (typeof v !== 'object') return v;
    const ms = cause === 'stopped-reporting' ? v.stoppedReporting : (cause === 'disconnected' ? v.disconnected : null);
    return ms == null ? Infinity : ms;
  }

  /**
   * The slot-kept timer (unbindPlayerControllerSlotAfterUnavailableMs, when it
   * is set): unbind every slot whose controller has been Unavailable for as
   * long as the setting allows, whether it stopped reporting or disconnected.
   */
  _applyUnbindAfterUnavailable(now) {
    for (const s of this._places) {
      if (s.state === 'free') continue;
      if (this._slotControllerAvailable(s)) { s._unavailableSince = null; continue; }
      if (s._unavailableSince == null) s._unavailableSince = now;
      const c = s._pcs ? s._pcs.controller : this._controllerOfPlace(s);
      const keepMs = this._slotKeptMs(s.state === 'bound-gone' || !c ? 'disconnected' : c.unavailableBecause);
      if (keepMs == null || !(now - s._unavailableSince >= keepMs)) continue;
      // No cooldown: that guards a leave gesture from binding the slot again
      // while the button is still down. Nothing is pressing an Unavailable
      // controller, and its first press back should bind a slot.
      if (s._hidEntry) this._detachEntryFromPlayerControllerSlot(s);
      const since = s._unavailableSince;
      s._unbind('unavailable');
      console.log(`[manager] ${s.id}: its controller was Unavailable for ${Math.round(now - since)} ms; slot unbound`);
    }
  }
  /**
   * One game frame: reconcile the controllers, bind and unbind slots, send the
   * events. Returns what changed in this frame:
   *   bound    the PlayerControllerSlots created (the same as the
   *            'player-controller-slot-bound' events)
   *   unbound  `{ slot, reason }` for every slot unbound (the same as the
   *            'player-controller-slot-unbound' events)
   * @param {Array<Gamepad|null>} pads  navigator.getGamepads() snapshot
   * @param {number} now
   * @returns {{ bound: PlayerControllerSlot[], unbound: Array<{ slot: PlayerControllerSlot, reason: string }> }}
   */
  ingestFrame(pads, now) {
    const frameSlots = this._frameSlots = { bound: [], unbound: [] };
    // A throw in here must not leave the frame's lists set: later binds from code
    // would be recorded in a frame that is over.
    try { return this._ingestFrame(pads, now, frameSlots); } finally { this._frameSlots = null; }
  }

  /** The body of ingestFrame(). */
  _ingestFrame(pads, now, frameSlots) {
    this._frameNow = now;
    this._lastPads = pads;
    this._recordInput(pads, now);   // fold-correlation windows (pad + HID button history)
    this._reconcileUnits(pads, now);  // one record per physical controller, Available or not
    this._emitAvailabilityChanges(false);
    this._resolveTwinPlayerControllerSlots(now);
    this._applyReporting(now);

    // Controller gone: keep the slot's binding (slots bound over the Gamepad API only)
    // Note: _prevAxesByIndex is updated at the END of the frame so the
    // bind path sees "previous frame" axes vs this-frame's.
    for (const s of this._places) {
      if (s.state !== 'bound') continue;
      if (s.gamepadIndex == null) continue;
      const gp = pads[s.gamepadIndex];
      if (!gp && !s._hidEntry) {
        s._keepSlotWhileGone();
        s._goneAt = now;   // a controller that was here before this is not the one coming back
      }
    }
    this._applyUnbindAfterUnavailable(now);

    // Clear the awaiting-idle flag once seen idle.
    for (const s of this._places) {
      if (!s._awaitingIdle) continue;
      const gp = s.gamepadIndex != null ? pads[s.gamepadIndex] : null;
      const gpActive = gamepadHasActivity(gp);
      const synthActive = s._hidEntry && gamepadHasActivity(s._hidEntry.synthetic);
      if (!gpActive && !synthActive) s._awaitingIdle = false;
    }

    // ── Reconnect recovery ──
    // A slot that kept its binding — its controller gone, e.g. the GameSir
    // Super Nova docking on its charger — goes back to the SAME controller
    // when it returns, keeping its player number. Without this, a kept
    // binding was a dead end: nothing ever took a slot out of it, so a
    // returning controller recovered neither buttons nor gyro (#30 State 2).
    // Two signals can bring it back; take whichever lands first and the
    // other half wires up afterward:
    //   (1) its Gamepad-API pad re-enumerates (match by stable id), or
    //   (2) its WebHID handle re-pools (match by vid:pid / productName) —
    //       restores gyro immediately; the adopt pass below re-attaches
    //       buttons if/when the Gamepad pad returns.
    for (const s of this._places) {
      if (s.state !== 'bound-gone') continue;
      const gp = this._findReturningPadForPlayerControllerSlot(s, pads);
      if (gp) {
        s._bind(gp, { controllerTypeHint: s.controllerType });
        this._attachMatchingPoolEntry(s, pads);
        console.log(`[manager] ${s.id}: reconnected — its controller returned to the kept binding via Gamepad API`);
        continue;
      }
      const entry = this._pickPoolEntryForPlayerControllerSlot(s, pads);
      if (entry) {
        const pseudo = { index: -1, id: s.controllerLabel || `HID::${entry.device.productName || ''}`, mapping: 'standard' };
        s._bind(pseudo, { controllerTypeHint: s.controllerType });
        this._attachEntryToPlayerControllerSlot(s, entry);
        console.log(`[manager] ${s.id}: reconnected — its controller returned to the kept binding via WebHID (gyro restored, awaiting Gamepad pad)`);
      }
    }

    // Adopt a returning Gamepad pad into a slot that recovered HID-first
    // (gamepadIndex still null) so one physical controller isn't split
    // across two slots. effectiveGamepad picks up the buttons next frame.
    for (const s of this._places) {
      if (s.state !== 'bound' || s.gamepadIndex != null || s._phone) continue;
      // (a) sticky reconnect: the SAME pad returning (matched by stable id).
      // (b) a slot bound over WebHID: adopt its device's own Gamepad pad (vid:pid)
      //     so one physical controller isn't split into a second phantom slot.
      const gp = this._findReturningPadForPlayerControllerSlot(s, pads)
        || (s._hidEntry
          ? (this.bindPlayerControllerSlotOnPress ? this._findUnslottedPadForHidPlayerControllerSlot(s, pads) : this._ownPadOfHidPlayerControllerSlot(s, pads))
          : null);
      if (gp) {
        s.gamepadIndex = gp.index;
        console.log(`[manager] ${s.id}: adopted Gamepad pad (buttons restored / deduped)`);
      }
    }

    // Bind a slot on Gamepad API activity: a button press only. Stick motion
    // doesn't count — a Steam layout can map gyro onto the stick, so moving
    // a second controller would steal the slot (see gamepadHasButtonPress).
    const slottedPadIndices = new Set(
      this._places.filter((s) => s.gamepadIndex != null).map((s) => s.gamepadIndex)
    );
    for (const gp of pads) {
      if (!this.bindPlayerControllerSlotOnPress) break;   // the host is the only one binding slots right now
      if (!gp) continue;
      if (slottedPadIndices.has(gp.index)) continue;
      if (!this._padAllowed(gp)) continue;
      // Units: a Steam twin never binds a slot; an XInput press still waiting for
      // its hardware report doesn't yet; a pad whose controller is already
      // slotted (over WebHID) is that slot's, not a new one.
      const info = this._padInfo.get(gp.index);
      if (info && (info.role === 'twin' || info.role === 'pending' || info.holdUntil > now)) continue;
      if (info && info.unit && info.unit.entry && info.unit._place) continue;
      const unboundAt = this._unboundAtByPadIndex.get(gp.index);
      if (unboundAt != null && (now - unboundAt) < this.opts.rebindCooldownMs) continue;
      const heldPress = !!(info && info.bindPress && now - info.onsetAt < this.opts.twinBindHoldMs + 500);
      if (!gamepadHasButtonPress(gp) && !heldPress) continue;
      // Owner (lab #196): while a host prompt shows, only the confirm button joins.
      if (!this._pressMayJoin((info && info.unit) || this.controllerForGamepad(gp.index), gp, heldPress ? info.bindPressed : null)) continue;
      const unboundSlot = this._freeSlotForPress();
      if (!unboundSlot) break;
      // The press would make a player: every team full → it stays Available.
      if (!this.teamForNewPlayer()) { this._refusePress((info && info.unit) || this.controllerForGamepad(gp.index), now); continue; }
      if (info) info.bindPress = false;
      const ident = ControllerRegistry.identifyFromGamepadId(gp.id);
      unboundSlot._bind(gp, { controllerTypeHint: ident?.controllerProfile || ident?.protocol || null });
      slottedPadIndices.add(gp.index);
      // Attach the matching WebHID entry BEFORE emitting
      // 'player-controller-slot-bound' so listeners
      // see a slot with its HID entry, fusion, and synthetic already
      // hooked up. Without this defer, a lobby subscriber asking "does
      // this slot have gyro?" when the slot is bound would always see false and
      // skip arming the motion toggle.
      this._attachMatchingPoolEntry(unboundSlot, pads);
      unboundSlot._emitBound('press');
    }

    // Reconcile late / reconnected HID entries with already-bound slots.
    // _attachMatchingPoolEntry only attaches when a slot is bound, and the HID-pool
    // bind loop below is gated on a fresh button press — so a device whose
    // WebHID handle arrives (or RE-arrives after a reconnect) AFTER the
    // Gamepad-API bind, and that never emits buttons (IMU-only, e.g.
    // GameSir-as-DS4), would otherwise be left with working buttons but a
    // dead gyro toggle after a reconnect (GameSir Super Nova auto-re-pairs
    // off its charger, so this path gets hit constantly). Attach-only — it
    // never binds a slot — so it's safe to run every frame regardless of
    // button activity. Slot-centric so a UNIQUE remaining candidate cascades
    // to a certain attach: once one of two identical units is attached (and leaves
    // the pool), the other slot has a single candidate left and attaches without
    // needing input. Genuinely ambiguous same-vid:pid pairs correlate by live
    // input inside _pickPoolEntryForPlayerControllerSlot, and defer until a button is pressed.
    //
    // bindPlayerControllerSlotOnPress governs only binding a NEW slot. With it
    // off (a navigator binding slots itself, or a full game), a slot still
    // takes back the WebHID controller it held before a disconnect
    // (_returningHid); what it doesn't do is take a same-vid:pid entry it never
    // held, which could be a second identical controller the host hasn't
    // bound yet.
    for (const slot of this._places) {
      if (slot.state !== 'bound' || slot._hidEntry || slot._phone) continue;
      if (!this.bindPlayerControllerSlotOnPress && !slot._returningHid) continue;
      const entry = this._pickPoolEntryForPlayerControllerSlot(slot, pads);
      if (entry) this._attachEntryToPlayerControllerSlot(slot, entry);
    }

    // Bind a slot on WebHID synthetic activity (covers BT-silent DualSense):
    // iterate the HID pool, not slots. Any pool entry showing activity
    // binds the first unbound slot.
    for (const entry of this._hidEntriesWithoutSlot.values()) {
      if (!this.bindPlayerControllerSlotOnPress) break;   // the host is the only one binding slots right now
      // Require *fresh* input to bind a slot from the HID pool — a button press that
      // wasn't stuck from the first report, OR a stick nudge past its baseline.
      // (Stuck buttons from a mis-parsed foreign layout, and drifted axes, are
      // excluded by the baseline snapshots.) The stick path lets a DualSense
      // over Bluetooth — invisible to the Gamepad API in 0x31 mode — become
      // slotted when the user moves the stick, matching its lit "in use" dot.
      if (!entry.hasFreshInput()) continue;
      const unit = this._unitByEntry.get(entry);
      if (unit && !unit.available) continue;
      // Dedupe: if this physical controller is already slotted via the
      // Gamepad API path (same vid:pid), attach the HID entry to that slot
      // for gyro/touchpad rather than binding a second slot. Fixes pads
      // that expose both Gamepad API and WebHID interfaces (e.g. GameSir
      // Super Nova presenting as DS4 + raw HID). (The reconciliation pass
      // above already covers IMU-only devices; this catches a device that
      // emits buttons AND matches an already-bound slot.)
      const existing = this._findPlayerControllerSlotAwaitingEntry(entry, pads);
      if (existing) {
        this._attachEntryToPlayerControllerSlot(existing, entry);
        continue;
      }
      // 0.7: no "a Gamepad pad shares this productName, leave it to the
      // Gamepad bind" skip. That pad is this unit's own source (live or
      // frozen); the unit binds a slot once, from whichever source pressed. The
      // skip deadlocked a DualSense whose Gamepad entry froze (Tandemonium
      // #581 bug 6): the frozen entry never shows the press it waited for.
      // The cooldown is this controller's (it just left on purpose), not the
      // slot's: it never stops another controller's press binding a free slot.
      if (this._hidDeviceCoolingDown(entry.device, now)) continue;
      // Owner (lab #196): while a host prompt shows, only the confirm button joins.
      if (!this._pressMayJoin(unit || null, entry.synthetic || null)) continue;
      const unboundSlot = this._freeSlotForPress();
      if (!unboundSlot) break;
      // The press would make a player: every team full → it stays Available.
      if (!this.teamForNewPlayer()) { this._refusePress(unit || null, now); continue; }
      // Build a gamepad-shaped bind payload from the HID device's label.
      const pseudoPad = {
        index: -1,
        id: `HID::${entry.device.productName || ''} Vendor: ${entry.device.vendorId.toString(16)} Product: ${entry.device.productId.toString(16)}`,
        mapping: 'standard',
      };
      const info = ControllerRegistry.identifyFromGamepadId(pseudoPad.id);
      unboundSlot._bind(pseudoPad, { controllerTypeHint: info?.controllerProfile || info?.protocol || null });
      this._attachEntryToPlayerControllerSlot(unboundSlot, entry);
      unboundSlot._emitBound('press');
    }

    // Leave gesture: the player unbinds the slot (hold PS/Home for leaveGestureHoldMs).
    for (const s of this._places) {
      const gp = s.effectiveGamepad(pads);
      const ps = this._psPressed(gp);
      if (s._advanceLeaveGestureRing(now, ps)) {
        const freedIndex = s.gamepadIndex;
        const device = s._hidEntry ? s._hidEntry.device : null;
        if (s._hidEntry) this._detachEntryFromPlayerControllerSlot(s);
        s._unbind('gesture');
        this._armRebindCooldown(freedIndex, device, now);
      }
    }

    // Phantom eviction: drop pooled handles that have NEVER streamed a report
    // within the probation window. A spoofing pad (GameSir Super Nova presenting
    // DualSense 054c:0ce6 to the Gamepad API) makes autoPoolApprovedHid grab
    // other approved same-vid:pid handles that aren't physically present; silent,
    // they bloat per-frame cost and confound same-id binding (extra "no-button"
    // candidates that keep the real unit from being uniquely identified). A
    // present controller streams within tens of ms, so this only removes genuine
    // phantoms. Guarded on numeric pooledAt so lightweight test doubles that omit
    // it are never swept.
    for (const [device, entry] of [...this._hidEntriesWithoutSlot]) {
      if (typeof entry.pooledAt !== 'number') continue;
      // Fan-out (Steam Puck) interfaces are present as long as the dongle is
      // plugged, even before any body is paired/streaming — an idle receiver
      // slot is NOT a ghost. Evicting it breaks power-on-after-launch: the
      // controller streams into an already-enumerated interface, which fires no
      // WebHID 'connect', so nothing re-pools it and the user must restart the
      // app. Real removal comes from the hotplug 'disconnect' path (whole Puck
      // unplugged), not this silence sweep. See [[multi-steam-controller]].
      if (entry.driver?.constructor?.needsSiblingFanout) continue;
      if (entry.lastRawReportAt === 0 && (now - entry.pooledAt) > this.opts.poolProbationMs) {
        console.log(`[manager] evicting phantom HID handle ${device.vendorId?.toString(16)}:${device.productId?.toString(16)} (${device.productName || '?'}) — silent for ${Math.round(now - entry.pooledAt)}ms`);
        this._evictFromPool(device);
      }
    }

    // Snapshot axes for next frame's fresh-activity check.
    for (const gp of pads) {
      if (!gp) continue;
      this._prevAxesByIndex.set(gp.index, [...gp.axes]);
    }

    // Each slot remembers its controller, so it can still name it after a disconnect.
    for (const s of this._places) if (s._pcs) void s._pcs.controller;
    this._emitAvailabilityChanges(true);
    this._updateHost(now, pads);

    return { bound: frameSlots.bound, unbound: frameSlots.unbound };
  }

  /**
   * When a slot is bound over the Gamepad API, pull a matching HID entry from the pool into
   * this slot. Matches by vid:pid parsed from gamepad.id.
   */
  _attachMatchingPoolEntry(slot, pads) {
    if (slot._hidEntry || slot._phone) return;
    // The pad's own unit knows its WebHID source (vid:pid, name, or press match).
    if (slot.gamepadIndex != null) {
      const info = this._padInfo.get(slot.gamepadIndex);
      const u = info && info.role === 'linked' ? info.unit : null;
      if (u && u.entry && this._hidEntriesWithoutSlot.has(u.entry.device)) { this._attachEntryToPlayerControllerSlot(slot, u.entry); return; }
    }
    const entry = this._pickPoolEntryForPlayerControllerSlot(slot, pads);
    if (entry) this._attachEntryToPlayerControllerSlot(slot, entry);
  }

  /**
   * Pool every approved, known HID device at boot (no user gesture required).
   *
   * WebHID-first: WebHID is the primary input path, so we pool any controller
   * with a WebHID driver regardless of whether the Gamepad API also sees it.
   * The Gamepad API / XInput is the FALLBACK — ingestFrame's Gamepad bind loop
   * covers controllers that provide input only there (Xbox), and a WebHID-pooled
   * pad that ALSO enumerates in the Gamepad API is de-duped when the slot is bound.
   *
   * There is deliberately NO "is it live in the Gamepad API?" gate here: it
   * structurally excluded HID-only controllers (the Steam Controller Puck is
   * vendor-defined HID and never appears in the Gamepad API), so a present Puck
   * was dropped whenever any other Gamepad-API pad was connected. Stale pairings
   * from prior sessions (approved but not physically present) are handled the
   * same way the single overlay handles them — the phantom-eviction sweep in
   * ingestFrame drops any pooled handle that never streams a raw report within
   * the probation window. See [[multi-steam-controller]].
   */
  async autoPoolApprovedHid() {
    if (!navigator.hid) return;
    try {
      const approved = await navigator.hid.getDevices();
      for (const d of approved) {
        if (!ControllerRegistry.isKnownDevice(d)) continue;
        if (this._isDeviceHeld(d)) continue;
        await this.poolDevice(d);
      }
    } catch (err) {
      console.warn('autoPoolApprovedHid failed', err);
    }
  }

  /**
   * Connect a WebHID controller: a user-gesture HID grant, started from a
   * Connect button. Returns the HIDDevice now held, or null. With
   * `playerControllerSlot` (a slot, or its id) whose controller has no WebHID
   * source yet and is the same model, the device goes straight to that slot
   * (its gyro and lights). Otherwise the controller is Available with no slot,
   * and a press binds one.
   *
   * Two phases: (1) pool an already-approved-but-unpooled device (cheap —
   * getDevices only); (2) if none and `prompt` is set, fall back to
   * requestDevice to grant a new one. `prompt` defaults true (browser: the
   * picker IS the connect mechanism). Callers that want to avoid the
   * requestDevice scan — which in Electron enumerates every system HID device
   * and briefly blocks even when nothing new is present — pass `prompt: false`
   * for the cheap phase and only opt into the scan when it's actually useful.
   * @param {{ prompt?: boolean, playerControllerSlot?: PlayerControllerSlot|string|null }} [opts]
   * @returns {Promise<object|null>}
   */
  async connectHidDevice({ prompt = true, playerControllerSlot = null } = {}) {
    if (!navigator.hid) throw new Error('WebHID not available');
    const slot = playerControllerSlot ? this._internalSlot(playerControllerSlot) : null;
    const approved = await navigator.hid.getDevices();
    const candidate = approved.find((d) =>
      ControllerRegistry.isKnownDevice(d) && !this._isDeviceHeld(d)
    );
    let device = candidate;
    if (!device && prompt) {
      const filters = ControllerRegistry.getHIDFilters();
      const picked = await navigator.hid.requestDevice({ filters });
      device = (picked || []).find((d) => !this._isDeviceHeld(d));
    }
    if (!device) return null;
    const entry = await this.poolDevice(device);
    // If the calling slot is currently bound, attach immediately.
    if (entry && slot && slot.state === 'bound' && !slot._hidEntry && !slot._phone) {
      const vp = ControllerRegistry.parseGamepadVendorProduct(slot.controllerLabel);
      if (!vp || (vp.vendorId === device.vendorId && vp.productId === device.productId)) {
        this._attachEntryToPlayerControllerSlot(slot, entry);
      }
    }
    return device;
  }

  wireHidHotplug() {
    if (!navigator.hid) return;
    this._hidConnectHandler = async (ev) => {
      if (!ControllerRegistry.isKnownDevice(ev.device)) return;
      if (this._isDeviceHeld(ev.device)) return;
      await this.poolDevice(ev.device);
    };
    this._hidDisconnectHandler = (ev) => {
      // If the device is currently attached to a slot, detach and remove.
      const slot = this._places.find((s) => s.hidDevice === ev.device);
      if (slot) {
        this._detachEntryFromPlayerControllerSlot(slot);
        // The slot is kept: remember which WebHID controller it held, so that
        // controller goes back to it when it returns, whether or not a press
        // binds a new slot (bindPlayerControllerSlotOnPress).
        const d = ev.device;
        slot._returningHid = { vendorId: d.vendorId, productId: d.productId, productName: d.productName || '', at: performance.now() };
      }
      this._evictFromPool(ev.device);
    };
    navigator.hid.addEventListener('connect', this._hidConnectHandler);
    navigator.hid.addEventListener('disconnect', this._hidDisconnectHandler);
  }

  unwireHidHotplug() {
    if (!navigator.hid) return;
    if (this._hidConnectHandler) navigator.hid.removeEventListener('connect', this._hidConnectHandler);
    if (this._hidDisconnectHandler) navigator.hid.removeEventListener('disconnect', this._hidDisconnectHandler);
    this._hidConnectHandler = null;
    this._hidDisconnectHandler = null;
  }

  // ── Display identity + roster (docs/UI-KIT-TV-COMPONENTS.md §1–2) ──

  /**
   * What to call the controller in a slot. Prefers the attached HID driver's
   * entry: a GameSir Super Nova presents itself to the Gamepad API as a Sony pad, but
   * once its HID handle is attached the driver knows what it is. Then the
   * Gamepad-API label, then the raw HID product string.
   * @param {PlayerControllerSlot|string} playerControllerSlot  a slot, or its id
   * @returns {import('./device-identity.js').DeviceIdentity}
   */
  playerControllerSlotIdentity(playerControllerSlot) {
    const s = this._internalSlot(playerControllerSlot);
    if (!s) return identityOf(null);
    if (s._phone) return s._phone.identity;
    if (s.driver && s.driver.entry) return identityOf(s.driver.entry);
    // 0.17 · Steam Input holds it: named from Steam's slot type, not the XInput pad's id.
    const held = this._controllerOfPlace(s);
    if (held && held.heldBySteam) return held.identity;
    if (s.controllerLabel) {
      const byLabel = identifyGamepadId(s.controllerLabel);
      if (byLabel.entry) return byLabel;
    }
    if (s.hidDevice) return identifyHidDevice(s.hidDevice);
    return s.controllerLabel ? identifyGamepadId(s.controllerLabel) : identityOf(null);
  }


  /**
   * Every controller this page can see, one row each. Two facts of the model
   * on every row: `available` (the controller is Available) and `slotted` (a
   * PlayerControllerSlot exists for it). A player's position in the game (the
   * row's `position`: a team, a role, a place on the bike) and whether it is
   * ready are the app's business, so the app answers `positionOf(slotId)`
   * with `{ player, position, ready }`; core stores no position and only
   * passes it on.   *
   * Three sources, the same buckets the lab lobby's Controllers panel listed:
   *   slots that exist            → slotted (kind 'slot')
   *   WebHID entries in no slot   → not slotted (kind 'pool'; receiver
   *                                 interfaces that never reported are hidden)
   *   Gamepad pads in no slot     → not slotted (kind 'pad'; stuck-stick BT
   *                                 ghosts and pads the host's padFilter
   *                                 rejects are skipped; a pad whose vid:pid
   *                                 is already a WebHID row isn't repeated)
   *   phone controllers in no slot → not slotted (kind 'phone'; Available ones;
   *                                 a phone in a slot is that slot's row)
   * plus an optional keyboard row, always Available, which core makes no slot
   * for: it reads slotted when the app gives it a player or a position.
   *
   * A slot row whose controller stopped reporting stays, with
   * `available: false`. A slot whose controller is disconnected has a row
   * only with `includeUnavailable: true`.
   *
   * @param {Array<Gamepad|null>} pads navigator.getGamepads() snapshot
   * @param {{
   *   positionOf?: (slotId: string) => (RosterPlayerInfo|null|undefined),
   *   keyboard?: boolean | RosterPlayerInfo,
   *   includeUnavailable?: boolean,
   * }} [opts]
   * @returns {RosterEntry[]}
   */
  controllerRoster(pads = [], { positionOf, keyboard, includeUnavailable = false, ...other } = {}) {
    if ('seatOf' in other && !this._warnedSeatOf) {
      this._warnedSeatOf = true;
      console.warn('[manager] controllerRoster: removed option name seatOf, ignored (use positionOf, answering { player, position, ready })');
    }
    const list = Array.isArray(pads) ? pads : [...(pads || [])];
    /** @type {RosterEntry[]} */
    const rows = [];
    const slottedPadIdx = new Set();

    // Adds what the app says about the row's player: its number and its
    // position in the game.
    const withPosition = (row, info) => {
      if (info && info.player != null) row.player = info.player;
      if (info && info.position) {
        // The app's own description of the position, passed through: core knows nothing
        // about a game's roles or teams (team / role / label / tone are the
        // app's words — e.g. { team: 'red', role: 'player', label: 'P2' }).
        row.position = { team: null, role: null, ...info.position };
        row.ready = !!info.ready;
      }
      return row;
    };
    for (const s of this._places) {
      if (s.state !== 'bound' && !(includeUnavailable && s.state === 'bound-gone')) continue;
      if (s._phone && !s._phone.available && !includeUnavailable) continue;   // a disconnected phone, as a disconnected pad
      if (s.gamepadIndex != null) slottedPadIdx.add(s.gamepadIndex);
      const id = this.playerControllerSlotIdentity(s);
      const dev = s.hidDevice;
      const controller = s._pcs ? s._pcs.controller : null;
      const here = this._controllerOfPlace(s);
      const row = {
        key: 's:' + s.id, kind: 'slot', slotId: s.id, gamepadIndex: s.gamepadIndex,
        available: controller ? controller.available : s._available, slotted: true, player: null, position: null, ready: false,
        teamNumber: s._pcs && s._pcs.player.team ? s._pcs.player.team.number : null,
        orderInTeam: s._pcs && s._pcs.player.team ? s._pcs.player.team._players.indexOf(s._pcs.player) : null,
        withinLimits: s._pcs && s._pcs.player.team ? s._pcs.player.team.withinTeamLimit && s._pcs.player.withinPlayerLimit : null,
        name: id.name, shortName: id.shortName, glyphFamily: id.glyphFamily, swapAB: id.swapAB,
        connection: s._phone ? 'phone' : connectionOf({ driver: s.driver, device: dev }),
        vendorId: dev ? dev.vendorId : (ControllerRegistry.parseGamepadVendorProduct(s.controllerLabel)?.vendorId ?? null),
        productId: dev ? dev.productId : (ControllerRegistry.parseGamepadVendorProduct(s.controllerLabel)?.productId ?? null),
        hwName: (dev && dev.productName) || '',
        active: gamepadHasActivity(s.effectiveGamepad(list), 0.5),
        device: dev || null,
        controllerKey: here ? here.key : (includeUnavailable && controller ? controller.key : null),
      };
      rows.push(withPosition(row, typeof positionOf === 'function' ? positionOf(s.id) : null));
    }

    let hi = 0;
    const pooledVp = new Set();
    for (const entry of this.availableHidEntriesWithoutPlayerControllerSlot()) {
      const dev = entry.device || null;
      if (dev) pooledVp.add(dev.vendorId + ':' + dev.productId);
      const id = entry.driver && entry.driver.entry ? identityOf(entry.driver.entry) : identifyHidDevice(dev);
      rows.push({
        // index in the key: two identical-vid:pid devices (real DS4 + GameSir
        // spoof) would otherwise collide to one row.
        key: 'h:' + (hi++) + ':' + (dev ? dev.vendorId : 0) + ':' + (dev ? dev.productId : 0),
        kind: 'pool', slotId: null, gamepadIndex: null,
        available: true, slotted: false, player: null, position: null, ready: false,
        name: id.name, shortName: id.shortName, glyphFamily: id.glyphFamily, swapAB: id.swapAB,
        connection: connectionOf({ driver: entry.driver, device: dev }),
        vendorId: dev ? dev.vendorId : null, productId: dev ? dev.productId : null,
        hwName: (dev && dev.productName) || '',
        active: gamepadHasActivity(entry.synthetic, 0.5),
        device: dev,
        controllerKey: this._unitByEntry.get(entry)?.key ?? null,
      });
    }

    for (const gp of list) {
      if (!gp || slottedPadIdx.has(gp.index)) continue;
      if (!this._padAllowed(gp)) continue;
      // Units: only a pad that IS a controller of its own gets a row. A pad
      // that belongs to a WebHID unit (its own live/frozen entry) is that
      // unit's row; Steam's twin and a press still waiting for its hardware
      // aren't controllers; two identical pads not yet told apart wait.
      const pinfo = this._padInfo.get(gp.index);
      if (pinfo && pinfo.id === gp.id && pinfo.role !== 'standalone' && pinfo.role !== 'new') continue;
      const axes = gp.axes || [];
      if (Math.max(0, ...axes.slice(0, 4).map((a) => Math.abs(a || 0))) > 0.5) continue;   // stuck-stick BT ghost
      const vp = ControllerRegistry.parseGamepadVendorProduct(gp.id);
      if (vp && pooledVp.has(vp.vendorId + ':' + vp.productId)) continue;   // already a pooled row
      const id = pinfo && pinfo.unit && pinfo.unit.heldBySteam ? pinfo.unit.identity : identifyGamepadId(gp.id);
      rows.push({
        key: 'g:' + gp.index, kind: 'pad', slotId: null, gamepadIndex: gp.index,
        available: true, slotted: false, player: null, position: null, ready: false,
        name: id.name, shortName: id.shortName, glyphFamily: id.glyphFamily, swapAB: id.swapAB,
        connection: 'gamepad',
        vendorId: vp ? vp.vendorId : null, productId: vp ? vp.productId : null,
        hwName: '', active: gamepadHasActivity(gp, 0.5), device: null,
        controllerKey: pinfo && pinfo.unit ? pinfo.unit.key : null,
      });
    }

    // Phone controllers the game added, Available and in no slot.
    for (const c of this._phoneControllers) {
      if (!c.available || this.playerControllerSlotOf(c)) continue;
      const id = c.identity;
      rows.push({
        key: 'p:' + c.key, kind: 'phone', slotId: null, gamepadIndex: null,
        available: true, slotted: false, player: null, position: null, ready: false,
        name: id.name, shortName: id.shortName, glyphFamily: id.glyphFamily, swapAB: id.swapAB,
        connection: 'phone', vendorId: null, productId: null, hwName: '', active: false, device: null,
        controllerKey: c.key,
      });
    }

    if (keyboard) {
      const k = KEYBOARD_IDENTITY;
      const row = withPosition({
        key: 'k', kind: 'keyboard', slotId: null, gamepadIndex: null,
        available: true, slotted: false, player: null, position: null, ready: false,
        name: k.name, shortName: k.shortName, glyphFamily: k.glyphFamily, swapAB: false,
        connection: 'keyboard', vendorId: null, productId: null, hwName: '', active: false, device: null,
      }, typeof keyboard === 'object' ? keyboard : null);
      // Core makes no slot for the keyboard: the row reads slotted when the app says it has a player.
      if (row.player != null || row.position) row.slotted = true;
      rows.push(row);
    }
    return rows;
  }
}

/**
 * A player's position in the game, in the app's own words (the roster field
 * is `position`). Core passes it through untouched; it never
 * interprets team or role names (a game might use teams 'red' / 'blue' and
 * roles 'player', 'driver', 'gunner' …). `label` and `tone` are hints for a UI
 * (uf-controller-roster shows `label` on the row's badge and colours it by
 * `tone`); any other fields are carried along too.
 * @typedef {{ team?: string|null, role?: string|null, label?: string, tone?: string, [key: string]: any }} RosterPosition
 */

/**
 * What the app tells controllerRoster about a slot's player and its position in the game.
 * @typedef {object} RosterPlayerInfo
 * @property {number} [player]  1-based player number, if the app numbers players
 * @property {RosterPosition} [position]  present only when the player has a position
 * @property {boolean} [ready]
 */
/**
 * @typedef {object} RosterEntry
 * @property {string} key  stable per row ('s:P1', 'h:0:1356:3302', 'g:2', 'k')
 * @property {'slot' | 'pool' | 'pad' | 'phone' | 'keyboard'} kind  'phone': a phone controller the game added, in no slot (a phone in a slot is a 'slot' row)
 * @property {string|null} slotId
 * @property {number|null} gamepadIndex

 * @property {boolean} available  the controller is Available (connected and reporting)
 * @property {boolean} slotted  a PlayerControllerSlot exists for the controller
 * @property {number|null} player
 * @property {RosterPosition|null} position  the player's position in the game, as the app gave it
 * @property {boolean} ready  the app says the player is ready (only with a position)

 * @property {number|null} [teamNumber]  slot rows: the number of the player's team (1-based), or null
 * @property {number|null} [orderInTeam]  slot rows: the player's order in its team (0 first), or null. A game maps it to its own words.
 * @property {boolean|null} [withinLimits]  slot rows: the player's team is within maxTeams and its order within maxPlayersPerTeam (false after the game lowered a limit), or null with no team
 * @property {string} name
 * @property {string} shortName
 * @property {import('./device-identity.js').GlyphFamily} glyphFamily
 * @property {boolean} swapAB
 * @property {'usb' | 'bluetooth' | 'puck' | 'webhid' | 'gamepad' | 'phone' | 'keyboard'} connection
 * @property {number|null} vendorId
 * @property {number|null} productId
 * @property {string} hwName  raw HID product string (tells two same-vid:pid pads apart)
 * @property {boolean} active  input in this frame
 * @property {object|null} device  the HIDDevice, when there is one

 * @property {string|null} [controllerKey]  the controller's `key` (not on the keyboard row)

 */
