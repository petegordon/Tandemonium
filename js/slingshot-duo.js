// @ts-check
// ============================================================
// SLINGSHOT CO-OP (#931, #937) — two players, two bands, one tandem
// ============================================================
//
// Pure rules, no DOM and no Three.js. Pete's design (2027-01-01, #937): each
// player has a whole band of their own, fork to fork, and pulls and aims it the
// way a solo player does. The two are averaged: the tandem sits midway between
// them and that is the shot. Letting go:
//   - the first to let go is frozen at the setting they had
//   - the second can still pull and aim, and letting go is the launch
//   - the second has FORCE_MS; then it launches as they are holding it
// Nothing about the timing makes the shot weaker, stronger or crooked. Letting
// go while the partner isn't pulling is a cancel, not a launch.

import { MIN_LAUNCH_PULL, STICK, applyDailyLaunch } from './slingshot.js';

export const DUO = Object.freeze({
  FORCE_MS: 1000,       // after the first lets go, the second has this long
  TOGETHER_MS: 150,     // let go within this of each other = "together" (words only)
  RECENT_MS: 150,       // the setting that counts is the strongest pull of the last moment (a stick passes 0 on its way home)
});

export const PAIR_KEY = 'tandemonium_sling_pair';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** @typedef {{pull: number, side: number}} Aim  pull 0..1, side -1..1 (< 0 = to the riders' left) */

/**
 * Two players' bands as the one aim the slingshot understands. Each aim counts as far as its band is
 * pulled, which puts the tandem exactly midway between the two (js/slingshot.js · aimPose: the sideways
 * shift is side × pull); a slack band doesn't water the other one's aim down.
 * @param {Aim} p1 @param {Aim} p2 @returns {Aim}
 */
export function duoAim(p1, p2) {
  const a = clamp(p1.pull || 0, 0, 1), b = clamp(p2.pull || 0, 0, 1);
  if (a + b <= 0) return { pull: 0, side: 0 };
  return { pull: (a + b) / 2, side: (a * clamp(p1.side || 0, -1, 1) + b * clamp(p2.side || 0, -1, 1)) / (a + b) };
}

/**
 * A player's left stick as their pull and aim. A stick moves in a circle: pushed down and to the side it
 * reads only about 0.7 each way, which kept a band to half of its reach. So the circle is stretched to a
 * square: straight down is a full pull, and down-left or down-right is a full pull AND full aside.
 * @param {number} ax @param {number} ay  -1..1, +y = pulled back @returns {Aim}
 */
export function stickAim(ax, ay) {
  const DZ = 0.15, FULL = 0.95;                      // (a worn stick may not quite reach 1)
  const x = ax || 0, y = ay || 0, far = Math.max(Math.abs(x), Math.abs(y));
  if (!far) return { pull: 0, side: 0 };
  const stretch = Math.hypot(x, y) / far;
  const axis = (v) => clamp((Math.abs(v * stretch) - DZ) / (FULL - DZ), 0, 1);
  const pull = y > 0 ? axis(y) : 0;
  return { pull, side: pull > 0 && axis(x) > 0 ? Math.sign(x) * axis(x) : 0 };
}

const SLACK = Object.freeze({ pull: 0, side: 0 });
const newSide = () => ({ recent: /** @type {{t: number, pull: number, side: number}[]} */ ([]), now: /** @type {Aim} */ (SLACK), shot: /** @type {Aim|null} */ (null), at: 0 });

export function duoTracker() {
  return { sides: [newSide(), newSide()] };
}

/** The strongest pull of the last moment, with the aim it had. @returns {Aim} */
function strongest(s) {
  let best = null;
  for (const r of s.recent) if (!best || r.pull > best.pull || (r.pull === best.pull && Math.abs(r.side) > Math.abs(best.side))) best = r;
  return best ? { pull: best.pull, side: best.side } : SLACK;
}

/**
 * Feed this frame's two pulls. Returns the live bands, and on the frame it fires a `shot`.
 * @param {ReturnType<typeof duoTracker>} tr
 * @param {[Aim, Aim]} aims
 * @param {number} t  now, in ms
 * @returns {{ aims: [Aim, Aim], released: [boolean, boolean], alone: 0|1|2,
 *   waiting: null | { id: 1|2, left: number },
 *   shot: null | (Aim & { gapMs: number, late: 1|2|null, together: boolean, forced: boolean }) }}
 *   waiting: who is still holding, and how much of their time is left (1 → 0)
 */
export function duoUpdate(tr, aims, t) {
  const [a, b] = tr.sides;
  let alone = /** @type {0|1|2} */ (0);
  let waiting = /** @type {null | {id: 1|2, left: number}} */ (null);
  tr.sides.forEach((s, i) => {
    if (s.shot) return;                              // already let go: frozen
    const pull = clamp(aims[i].pull || 0, 0, 1), side = clamp(aims[i].side || 0, -1, 1);
    const held = strongest(s);                       // before this frame's sample ages it out
    s.now = { pull, side };
    if (pull >= STICK.HOME_BELOW) {
      s.recent.push({ t, pull, side });
      s.recent = s.recent.filter((r, k, all) => t - r.t <= DUO.RECENT_MS || k === all.length - 1);
    } else {
      s.recent = [];
      if (held.pull >= MIN_LAUNCH_PULL) { s.shot = held; s.at = t; }
    }
  });
  if (!a.shot !== !b.shot) {
    const first = a.shot ? a : b, second = a.shot ? b : a;
    const id = /** @type {1|2} */ (a.shot ? 2 : 1);
    if (strongest(second).pull < MIN_LAUNCH_PULL) {  // nobody on the other band
      alone = /** @type {1|2} */ (a.shot ? 1 : 2);
      Object.assign(first, newSide());
    } else if (t - first.at >= DUO.FORCE_MS) {
      second.shot = second.now.pull >= MIN_LAUNCH_PULL ? second.now : strongest(second);
      second.at = first.at + DUO.FORCE_MS;
      return fire(tr, id, true);
    } else waiting = { id, left: 1 - (t - first.at) / DUO.FORCE_MS };
  } else if (a.shot && b.shot) {
    return fire(tr, a.at === b.at ? null : a.at > b.at ? 1 : 2, false);
  }
  return { aims: [a.shot || a.now, b.shot || b.now], released: [!!a.shot, !!b.shot], alone, waiting, shot: null };
}

function fire(tr, late, forced) {
  const [a, b] = tr.sides;
  const p1 = a.shot || SLACK, p2 = b.shot || SLACK;
  const gapMs = Math.min(DUO.FORCE_MS, Math.abs(a.at - b.at));
  const shot = { ...duoAim(p1, p2), gapMs, late, together: !late || gapMs <= DUO.TOGETHER_MS, forced };
  tr.sides = [newSide(), newSide()];
  return { aims: /** @type {[Aim, Aim]} */ ([p1, p2]), released: /** @type {[boolean, boolean]} */ ([true, true]), alone: /** @type {0} */ (0), waiting: null, shot };
}

/** How the release went, in words. */
export function duoReleaseText(shot) {
  if (!shot) return '';
  if (shot.together) return 'Let go together!';
  if (shot.forced) return `Player ${shot.late} held on: time's up!`;
  return `Player ${shot.late} let it fly!`;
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
