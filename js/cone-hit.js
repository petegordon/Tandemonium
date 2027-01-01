// @ts-check
// ============================================================
// CONE HIT (#918) — the whole bike hits a cone, not its middle
// ============================================================
//
// A cone used to count only within 0.75 m of the bike's CENTRE. The bike is 4.4 m long, so its front
// wheel rode straight through cones. Now the bike is the line between its wheels (the same shape two
// Versus bikes touch with, js/versus/bike-contact.js) and a cone hits when any part of that line comes
// this close. Pure: no DOM, no three.js.

import { bikeSegment } from './versus/bike-contact.js';

/** Half the riders' and bars' width at cone height. */
export const CONE_HIT_BIKE = 0.35;
/** The cone's radius at wheel height (its square foot is 0.98 m across). */
export const CONE_HIT_CONE = 0.45;

/**
 * How far the cone's middle is from the bike, in metres (0 = under it).
 * @param {{position: {x: number, z: number}, heading: number, contactLength?: number}} bike
 * @param {number} x @param {number} z
 */
export function coneDistance(bike, x, z) {
  const s = bikeSegment(bike);
  const ux = s.bx - s.ax, uz = s.bz - s.az;
  const len2 = ux * ux + uz * uz;
  const k = len2 > 1e-9 ? Math.max(0, Math.min(1, ((x - s.ax) * ux + (z - s.az) * uz) / len2)) : 0;
  return Math.hypot(x - (s.ax + ux * k), z - (s.az + uz * k));
}

/** @param {Parameters<typeof coneDistance>[0]} bike @param {number} x @param {number} z */
export const coneHit = (bike, x, z) => coneDistance(bike, x, z) < CONE_HIT_BIKE + CONE_HIT_CONE;
