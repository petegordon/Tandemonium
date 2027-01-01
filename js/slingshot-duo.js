// @ts-check
// ============================================================
// SLINGSHOT CO-OP (#931) — two players, one slingshot, one tandem
// ============================================================
//
// Pure rules, no DOM and no Three.js. Each player holds one band: Player 1 the
// left, Player 2 the right. The two pulls together are the power; pulling
// harder on one side shifts the pouch that way, so the shot flies the other way
// (js/slingshot.js · aimPose). The first to let go starts a short window:
//   - both let go together     → a small speed bonus, straight along the aim
//   - the second is late       → weaker, and pulled toward the late player's side
//   - the second holds too long → it launches anyway, as late as it gets
// Letting go while the partner isn't pulling is a cancel, not a launch.
// The game never counts down: the players do.

import { MIN_LAUNCH_PULL, SLING_MAX_AIM, STICK, applyDailyLaunch } from './slingshot.js';

export const DUO = Object.freeze({
  TOGETHER_MS: 150,     // let go within this of each other = together
  WINDOW_MS: 600,       // after the first lets go, the second has this long
  BONUS: 1.06,          // launch speed × this when together
  LATE_MIN: 0.75,       // launch speed × this at the very end of the window
  SIDE_GAIN: 1.5,       // how far a difference in pull shifts the pouch
  RECENT_MS: 150,       // the pull that counts is the strongest of the last moment (a stick passes 0 on its way home)
});

export const PAIR_KEY = 'tandemonium_sling_pair';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Two pulls (0..1) as the one aim the slingshot understands. side < 0 = the pouch is to the riders' left. */
export function duoAim(p1, p2) {
  const a = clamp(p1 || 0, 0, 1), b = clamp(p2 || 0, 0, 1);
  return { pull: (a + b) / 2, side: clamp((b - a) * DUO.SIDE_GAIN, -1, 1) };
}

/**
 * What the timing does to the launch.
 * @param {number} gapMs  time between the two letting go
 * @param {1|2|null} late  who let go second
 * angle: radians toward the riders' RIGHT (aimPose's sign). The late player's
 * band is still pulling, so Player 1 late drags the shot left.
 */
export function duoRelease(gapMs, late) {
  const gap = clamp(gapMs || 0, 0, DUO.WINDOW_MS);
  if (gap <= DUO.TOGETHER_MS || !late) return { together: true, speed: DUO.BONUS, angle: 0 };
  const miss = (gap - DUO.TOGETHER_MS) / (DUO.WINDOW_MS - DUO.TOGETHER_MS);
  return { together: false, speed: 1 - (1 - DUO.LATE_MIN) * miss, angle: (late === 1 ? -1 : 1) * SLING_MAX_AIM * miss };
}

const newSide = () => ({ recent: /** @type {{t:number,p:number}[]} */ ([]), now: 0, shot: /** @type {number|null} */ (null), at: 0 });

export function duoTracker() {
  return { sides: [newSide(), newSide()] };
}

const strongest = (s) => s.recent.reduce((m, r) => Math.max(m, r.p), 0);

/**
 * Feed this frame's two pulls. Returns the live aim, and on the frame it fires a `shot`.
 * @param {ReturnType<typeof duoTracker>} tr
 * @param {[number, number]} pulls
 * @param {number} t  now, in ms
 * @returns {{ pulls: [number, number], released: [boolean, boolean], alone: 0|1|2,
 *   shot: null | { pull: number, side: number, gapMs: number, late: 1|2|null, together: boolean, speed: number, angle: number } }}
 */
export function duoUpdate(tr, pulls, t) {
  const [a, b] = tr.sides;
  let alone = /** @type {0|1|2} */ (0);
  tr.sides.forEach((s, i) => {
    if (s.shot != null) return;                      // already let go: nothing to add
    const p = clamp(pulls[i] || 0, 0, 1);
    const held = strongest(s);                       // before this frame's sample ages it out
    s.now = p;
    if (p >= STICK.HOME_BELOW) {
      s.recent.push({ t, p });
      s.recent = s.recent.filter((r, k, all) => t - r.t <= DUO.RECENT_MS || k === all.length - 1);
    } else {
      s.recent = [];
      if (held >= MIN_LAUNCH_PULL) { s.shot = held; s.at = t; }
    }
  });
  const done = [a.shot != null, b.shot != null];
  if (done[0] !== done[1]) {
    const first = done[0] ? a : b, second = done[0] ? b : a;
    const lateId = /** @type {1|2} */ (done[0] ? 2 : 1);
    if (strongest(second) < MIN_LAUNCH_PULL) {       // nobody on the other band
      alone = /** @type {1|2} */ (done[0] ? 1 : 2);
      Object.assign(first, newSide());
    } else if (t - first.at >= DUO.WINDOW_MS) {
      second.shot = strongest(second);
      second.at = first.at + DUO.WINDOW_MS;
      return fire(tr, lateId);
    }
  } else if (done[0] && done[1]) {
    return fire(tr, a.at === b.at ? null : a.at > b.at ? 1 : 2);
  }
  return { pulls: [a.shot ?? a.now, b.shot ?? b.now], released: [a.shot != null, b.shot != null], alone, shot: null };
}

function fire(tr, late) {
  const [a, b] = tr.sides;
  const p1 = a.shot || 0, p2 = b.shot || 0;
  const gapMs = Math.min(DUO.WINDOW_MS, Math.abs(a.at - b.at));
  const out = { pulls: /** @type {[number, number]} */ ([p1, p2]), released: /** @type {[boolean, boolean]} */ ([true, true]), alone: /** @type {0} */ (0),
    shot: { ...duoAim(p1, p2), gapMs, late, ...duoRelease(gapMs, late) } };
  tr.sides = [newSide(), newSide()];
  return out;
}

/** How the release went, in words. */
export function duoReleaseText(shot) {
  if (!shot) return '';
  if (shot.together) return 'Let go together!';
  if (shot.gapMs >= DUO.WINDOW_MS) return `Player ${shot.late} held on!`;
  return `Player ${shot.late} let go ${(shot.gapMs / 1000).toFixed(1)} s late`;
}

/** The pair's own best distance on this device (solo keeps its own). */
export function loadPair(store) {
  try {
    const o = JSON.parse(store.get(PAIR_KEY) || 'null');
    const n = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
    return { best: n(o && o.best), runs: n(o && o.runs), daily: (o && o.daily && typeof o.daily === 'object') ? o.daily : null };
  } catch (_) { return { best: 0, runs: 0, daily: null }; }
}

export function bankPair(store, pair, distance) {
  const next = { ...pair, best: Math.max(pair.best, Math.floor(distance || 0)), runs: pair.runs + 1 };
  store.set(PAIR_KEY, JSON.stringify(next));
  return next;
}

/** The pair's own Daily Launch, beside the solo one (js/slingshot.js · applyDailyLaunch). */
export function bankPairDaily(store, key, score) {
  const next = applyDailyLaunch(loadPair(store), key, score);
  store.set(PAIR_KEY, JSON.stringify(next));
  return next;
}
