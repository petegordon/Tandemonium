// ============================================================
// CARNIVAL SABER — who earned what
// ============================================================
//
// The game (tandemonium-controller-lab, apps/overlay/src/blade.html) has no server of its own:
// it runs on the screen, and phones only send it their aim. When a run ends, each signed-in
// player's page (the screen, or their phone) reports it here, and this decides what it earned.
//
// TRUST: the numbers come from the player's own page, so they could be made up. Nothing here
// is worth anything outside the account, so the checks only keep a report possible: no more
// targets than the game can throw in that time, no score higher than those hits can make, and no
// run that started before the account's last one ended. What a page says it earned is never read.

export const SABER = 'saber';
export const TRAINING_S = 60;
/** A run in Endless counts up to this long. */
const MAX_RUN_S = 2 * 3600;
const MAX_PLAYERS = 4;

// How fast the game throws targets at its hardest (blade-app.js updateRun, spawnTarget): every
// 560 ms × 0.8, divided by 1 + 0.6 for each extra player, at most two at once.
const FASTEST_MS = 560 * 0.8;
const PER_PLAYER = 0.6;
export const mostTargets = (seconds, players) => Math.ceil((seconds * 1000) / (FASTEST_MS / (1 + PER_PLAYER * (players - 1)))) * 2 + 2;
/** The most `hits` can score: 10 each, and 10 more for every 5 in a row, with runs of at most `combo`. */
export function mostScore(hits, combo) {
  const run = (n) => { let s = 0; for (let i = 1; i <= n; i++) s += 10 * (1 + Math.floor(i / 5)); return s; };
  if (!hits || !combo) return 0;
  return Math.floor(hits / combo) * run(combo) + run(hits % combo);
}

export const SABER_ACHIEVEMENTS = Object.freeze([
  { id: 'first_cut', name: 'First Cut', description: 'Slice a target.', icon: '⚔️', group: 'firsts' },
  { id: 'trained', name: 'Trained', description: 'Finish a 60-second training.', icon: '🎓', group: 'firsts' },
  { id: 'box_cutter', name: 'Box Cutter', description: 'Your team slices 20 crates in one training.', icon: '📦', group: 'firsts' },

  { id: 'in_the_zone', name: 'In the Zone', description: 'Slice 10 in a row without a miss.', icon: '🎯', group: 'streaks' },
  { id: 'flow', name: 'Flow', description: 'Slice 25 in a row without a miss.', icon: '🌊', group: 'streaks' },
  { id: 'untouchable', name: 'Untouchable', description: 'Slice 50 in a row without a miss.', icon: '🛡️', group: 'streaks' },
  { id: 'clean_sweep', name: 'Clean Sweep', description: 'Finish a training without missing a target.', icon: '🧹', group: 'streaks' },

  { id: 'sharp', name: 'Sharp', description: 'Score 1,000 in a training.', icon: '🔪', group: 'scores' },
  { id: 'sharper', name: 'Sharper', description: 'Score 2,500 in a training.', icon: '🗡️', group: 'scores' },
  { id: 'sharpest', name: 'Sharpest', description: 'Score 5,000 in a training.', icon: '💎', group: 'scores' },

  { id: 'side_by_side', name: 'Side by Side', description: 'Finish a training with 2 or more players.', icon: '🤝', group: 'team' },
  { id: 'full_row', name: 'Full Row', description: 'Finish a training with 4 players.', icon: '🎪', group: 'team' },
  { id: 'fair_share', name: 'Fair Share', description: 'Every player on a team slices 10 or more in one training.', icon: '⚖️', group: 'team' },

  { id: 'keep_swinging', name: 'Keep Swinging', description: 'Play Endless for 5 minutes in one go.', icon: '⏳', group: 'lifetime' },
  { id: 'regular', name: 'Regular', description: 'Finish 25 trainings.', icon: '🎟️', group: 'lifetime' },
  { id: 'thousand_cuts', name: 'A Thousand Cuts', description: 'Slice 1,000 targets yourself.', icon: '✨', group: 'lifetime' },
  { id: 'phone_fencer', name: 'Phone Fencer', description: 'Finish 10 trainings with a phone as your controller.', icon: '📱', group: 'lifetime' },
]);

const whole = (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);

/** A report with its numbers checked, or null for one that couldn't have happened. */
export function readRun(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const mode = raw.mode === 'training' || raw.mode === 'endless' ? raw.mode : null;
  const n = Object.fromEntries(['players', 'score', 'hits', 'misses', 'bestCombo', 'crates', 'mine', 'least'].map((k) => [k, whole(raw[k])]));
  const seconds = mode === 'training' ? TRAINING_S : whole(raw.seconds);
  if (!mode || Object.values(n).includes(null) || !seconds || seconds > MAX_RUN_S || n.players < 1 || n.players > MAX_PLAYERS) return null;
  if (n.hits + n.misses > mostTargets(seconds, n.players)) return null;
  if (n.bestCombo > n.hits || n.crates > n.hits || n.mine > n.hits || n.least > n.mine || n.least * n.players > n.hits) return null;
  if (n.score > mostScore(n.hits, n.bestCombo)) return null;
  return { mode, seconds, ...n, phone: raw.phone === true };
}

/** What a run earned, and what it adds. `stats`: the account's totals before it. */
export function judgeRun(run, stats, nowS) {
  const total = (k) => (Number.isFinite(stats[k]) ? stats[k] : 0);
  const training = run.mode === 'training';
  const earned = [];
  const give = (id, ok) => { if (ok) earned.push(id); };
  give('first_cut', run.mine > 0);
  give('in_the_zone', run.bestCombo >= 10);
  give('flow', run.bestCombo >= 25);
  give('untouchable', run.bestCombo >= 50);
  give('keep_swinging', !training && run.seconds >= 300);
  give('thousand_cuts', total('targets') + run.mine >= 1000);
  if (training) {
    give('trained', true);
    give('box_cutter', run.crates >= 20);
    give('clean_sweep', run.misses === 0 && run.hits >= 20);
    give('sharp', run.score >= 1000);
    give('sharper', run.score >= 2500);
    give('sharpest', run.score >= 5000);
    give('side_by_side', run.players >= 2);
    give('full_row', run.players >= 4);
    give('fair_share', run.players >= 2 && run.least >= 10);
    give('regular', total('trainings') + 1 >= 25);
    give('phone_fencer', run.phone && total('phoneTrainings') + 1 >= 10);
  }
  return {
    earned,
    delta: {
      add: { targets: run.mine, trainings: training ? 1 : 0, phoneTrainings: training && run.phone ? 1 : 0 },
      max: { bestScore: training ? run.score : 0, bestCombo: run.bestCombo, lastRunAt: nowS },
    },
  };
}

/**
 * POST /games/saber/run { token, run } → { earned: [{ id, name, icon }] }, the ones new to the account.
 * deps: { jsonResponse, sessionFromRequest, sessionFromToken, gameProfile, recordGame }
 */
export async function handleSaberRun(env, corsOrigin, text, deps) {
  let body = null;
  try { body = JSON.parse(text); } catch { /* answered below */ }
  const who = body && typeof body.token === 'string' && body.token.length < 4096 ? await deps.sessionFromToken(body.token, env) : null;
  if (!who) return deps.jsonResponse({ error: 'Unauthorized' }, 401, corsOrigin);
  const run = readRun(body.run);
  // A player who sliced nothing wasn't playing (a screen signed in for someone else's game).
  if (!run || !run.mine) return deps.jsonResponse({ error: 'That run can’t be counted' }, 400, corsOrigin);
  const { stats } = await deps.gameProfile(env, who.userId, SABER);
  const nowS = Math.floor(Date.now() / 1000);
  // One person can't finish two runs at once: the same run from their phone and the screen counts once.
  if (Number.isFinite(stats.lastRunAt) && nowS - stats.lastRunAt < run.seconds - 2) return deps.jsonResponse({ earned: [] }, 200, corsOrigin);
  const { earned, delta } = judgeRun(run, stats, nowS);
  const { newlyEarned } = await deps.recordGame(env, who.userId, SABER, delta, earned, who.loginId);
  const fresh = SABER_ACHIEVEMENTS.filter((a) => newlyEarned.includes(a.id)).map(({ id, name, icon }) => ({ id, name, icon }));
  return deps.jsonResponse({ earned: fresh }, 200, corsOrigin);
}
