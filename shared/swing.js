// ============================================================
// SWING — building blocks for games you swing a controller in (lab #165)
// ============================================================
//
// The energy-blade demo (apps/overlay/src/blade.html) is the first user, but
// nothing here is about blades: a mallet (Tandem Tsuki, housetandem-web #70),
// a bat or a racket needs the same four things.
//
//  1. A grip calibration that works however the player holds the controller.
//     The pose at "point at the screen and touch" is the grip; afterwards the
//     held object's world rotation is  Ry(yawOffset) · q · conj(grip).  The
//     fusion's pitch and roll are gravity-anchored, so only the heading needs a
//     fresh "point at the screen" (recenterYaw) in a new session: no axis flips,
//     no per-model tables.
//  2. A swept hit test. A 10 rad/s swing moves a 1 m tip ~16 cm per 60 fps
//     frame, so a per-frame test lets fast swings pass straight through small
//     targets. sweepSegment() sub-steps the arc between two IMU samples so the
//     tip never moves more than the target's radius per step.
//  3. A touch gate: on at once, off only after the touch has been gone a
//     moment, so a brushed thumb doesn't flicker it.
//  4. A swipe detector for the touchpad / trackpad.
//
// Deliberately THREE-free, like yaw-return.js: core CI runs without an install.
// Quaternions are plain { x, y, z, w } and vectors { x, y, z }; THREE types are
// structurally compatible for reads.
// ============================================================

/** The held object's rest axis: straight ahead, into the screen. */
export const FORWARD = Object.freeze({ x: 0, y: 0, z: -1 });

// ── Quaternion helpers ──

export function quat(x = 0, y = 0, z = 0, w = 1) { return { x, y, z, w }; }

export function qMul(a, b) {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function qConj(q) { return { x: -q.x, y: -q.y, z: -q.z, w: q.w }; }

export function qNormalize(q) {
  const n = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
}

export function qFromAxisAngle(axis, angle) {
  const n = Math.hypot(axis.x, axis.y, axis.z) || 1;
  const s = Math.sin(angle / 2) / n;
  return { x: axis.x * s, y: axis.y * s, z: axis.z * s, w: Math.cos(angle / 2) };
}

/** Rotation about world up (Y). */
export function qYaw(angle) { return { x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) }; }

/** Rotate vector v by unit quaternion q. */
export function qRotate(q, v) {
  // t = 2 · (q.xyz × v);  v' = v + w·t + q.xyz × t
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

/** Angle (radians, 0..π) of the rotation between unit quaternions a and b. */
export function qAngle(a, b) {
  const d = Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w);
  return 2 * Math.acos(Math.min(1, d));
}

/** Shortest-path spherical interpolation between unit quaternions. */
export function qSlerp(a, b, t) {
  let bx = b.x, by = b.y, bz = b.z, bw = b.w;
  let cos = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  if (cos > 0.9995) {
    return qNormalize({
      x: a.x + (bx - a.x) * t, y: a.y + (by - a.y) * t,
      z: a.z + (bz - a.z) * t, w: a.w + (bw - a.w) * t,
    });
  }
  const theta = Math.acos(cos);
  const sin = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sin;
  const wb = Math.sin(t * theta) / sin;
  return { x: a.x * wa + bx * wb, y: a.y * wa + by * wb, z: a.z * wa + bz * wb, w: a.w * wa + bw * wb };
}

// ── Grip calibration ──

/**
 * World rotation of the held object: Ry(yawOffset) · q · conj(grip).
 * `q` is the fusion orientation now, `grip` the fusion orientation captured
 * while the player pointed at the screen. Equal to identity (FORWARD points
 * into the screen) in that pose, whatever the grip.
 */
export function heldRotation(q, grip, yawOffset = 0) {
  return qNormalize(qMul(qYaw(yawOffset), qMul(q, qConj(grip))));
}

/**
 * The yaw offset that makes the held object point straight into the screen
 * (heading only; pitch stays as gravity measures it). Call while the player
 * points at the screen. Falls back to the twist about Y when the object points
 * straight up or down and has no heading.
 */
export function recenterYaw(q, grip) {
  const r = qMul(q, qConj(grip));
  const f = qRotate(r, FORWARD);
  const flat = Math.hypot(f.x, f.z);
  if (flat < 1e-3) return -2 * Math.atan2(r.y, r.w);
  // Heading of f measured from -Z, positive turning left (counter-clockwise
  // seen from above), the same sense as qYaw.
  const heading = Math.atan2(-f.x, -f.z);
  return -heading;
}

/** Yaw / pitch / roll (radians) of a held rotation, for readouts. */
export function headingPitch(r) {
  const f = qRotate(r, FORWARD);
  return {
    yaw: Math.atan2(-f.x, -f.z),
    pitch: Math.asin(Math.max(-1, Math.min(1, f.y))),
  };
}

// ── Swept hit test ──

/** Distance from point p to segment a–b. */
export function segmentPointDistance(a, b, p) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const apx = p.x - a.x, apy = p.y - a.y, apz = p.z - a.z;
  const len2 = abx * abx + aby * aby + abz * abz;
  let t = len2 > 0 ? (apx * abx + apy * aby + apz * abz) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Segment endpoints of a held object at rotation r: from `pivot` out along
 * r·FORWARD, between distances r0 and r1. `pivot` may be a point or a
 * function of r (a wrist that swings about an elbow).
 */
export function segmentAt(r, pivot, r0, r1) {
  const p = typeof pivot === 'function' ? pivot(r) : pivot;
  const d = qRotate(r, FORWARD);
  return [
    { x: p.x + d.x * r0, y: p.y + d.y * r0, z: p.z + d.z * r0 },
    { x: p.x + d.x * r1, y: p.y + d.y * r1, z: p.z + d.z * r1 },
  ];
}

/**
 * Sweep a capsule (segment r0..r1 from the pivot, radius `thickness`) from
 * rotation qA to qB and test it against a sphere. Sub-steps so the far end
 * moves at most `maxTravel` (default: the sphere's radius) per step, which
 * rules out tunnelling.
 *
 * @returns {{ hit: boolean, u: number, steps: number, a?: object, b?: object }}
 *   u: where along the sweep (0..1) the first contact happened; a/b: the
 *   segment at that moment.
 */
export function sweepSegment({ qA, qB, pivot, r0, r1, thickness = 0, center, radius, maxTravel }) {
  const reach = Math.max(r1, 1e-6);
  const travel = Math.max(1e-4, maxTravel ?? radius);
  const angle = qAngle(qA, qB);
  const steps = Math.max(1, Math.min(256, Math.ceil((angle * reach) / travel)));
  const limit = radius + thickness;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const q = i === 0 ? qA : i === steps ? qB : qSlerp(qA, qB, u);
    const [a, b] = segmentAt(q, pivot, r0, r1);
    if (segmentPointDistance(a, b, center) <= limit) return { hit: true, u, steps, a, b };
  }
  return { hit: false, u: 1, steps };
}

/**
 * The plane a swing cuts along: its normal is perpendicular to both the held
 * axis and the direction the tip is moving. Returns a unit vector, or null when
 * the object barely moved.
 */
export function cutNormal(qA, qB) {
  const a = qRotate(qA, FORWARD);
  const b = qRotate(qB, FORWARD);
  const vx = b.x - a.x, vy = b.y - a.y, vz = b.z - a.z;
  const nx = b.y * vz - b.z * vy, ny = b.z * vx - b.x * vz, nz = b.x * vy - b.y * vx;
  const n = Math.hypot(nx, ny, nz);
  if (n < 1e-6) return null;
  return { x: nx / n, y: ny / n, z: nz / n };
}

/** Angular speed (rad/s) between two orientation samples dt seconds apart. */
export function angularSpeed(qA, qB, dt) {
  return dt > 0 ? qAngle(qA, qB) / dt : 0;
}

// ── Touch ──

/**
 * On the moment a touch arrives; off only once the touch has been gone for
 * `releaseMs`, so a brushed thumb doesn't flicker it. In toggle mode a
 * touchpad click flips it instead and touches are ignored.
 */
export class TouchGate {
  constructor({ releaseMs = 50, toggle = false } = {}) {
    this.releaseMs = releaseMs;
    this.toggle = toggle;
    this.on = false;
    this._liftedAt = -1;
    this._lastClick = false;
  }

  /**
   * @param {boolean} touching a finger is on the pad
   * @param {number} nowMs
   * @param {boolean} [clicked] the pad is pressed in
   * @returns {boolean} whether it changed
   */
  update(touching, nowMs, clicked = false) {
    const was = this.on;
    if (this.toggle) {
      if (clicked && !this._lastClick) this.on = !this.on;
      this._lastClick = clicked;
      return this.on !== was;
    }
    this._lastClick = clicked;
    if (touching) {
      this.on = true;
      this._liftedAt = -1;
    } else if (this.on) {
      if (this._liftedAt < 0) this._liftedAt = nowMs;
      if (nowMs - this._liftedAt >= this.releaseMs) { this.on = false; this._liftedAt = -1; }
    }
    return this.on !== was;
  }

  force(on) { this.on = !!on; this._liftedAt = -1; }
}

/**
 * Horizontal swipes on a touchpad. Feed the first touch point each report;
 * returns -1 / +1 once per `distance` travelled while the finger stays down,
 * 0 otherwise. DualSense touch x runs 0..1919.
 */
export class SwipeDetector {
  constructor({ distance = 520 } = {}) {
    this.distance = distance;
    this._startX = null;
  }

  update(active, x) {
    if (!active) { this._startX = null; return 0; }
    if (this._startX == null) { this._startX = x; return 0; }
    const dx = x - this._startX;
    if (Math.abs(dx) >= this.distance) {
      this._startX = x;
      return dx > 0 ? 1 : -1;
    }
    return 0;
  }
}
