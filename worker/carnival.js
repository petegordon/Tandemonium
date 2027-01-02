// ============================================================
// TANDEM CARNIVAL — gameplay analytics for the carnival games
// ============================================================
//
// The games: 7, 11, Doubles (dice), Carnival Dozer (coins), Roulette and Carnival Saber (saber).
// One row per visit to a game: which game, where it was opened, what kind of device, for how
// long, and how many games were played with how many people. The visit's id is random, made
// when the page opens and never stored on the device, so two visits can't be told to be the
// same person. No account, name or IP address is kept.
//
// In the EEA, the UK and Switzerland the player is asked first (accounts/consent.js): the
// answer is the one every House Tandem game shares. Without a yes nothing is stored, and a no
// holds in every country. Rows go after 24 months (retention.js).
//
//   status → { say: 'ask' | 'on' | 'off', version }   may this player's visit be recorded?
//   answer → { say, version }                          the question answered, or changed
//   visit  → { ok }                                    the visit so far (sent again as it goes on)
//
// Web pages on the allowed sites use POST /carnival/<op>. The Discord Activities can't reach this
// address from inside Discord, so their own Workers pass it on (HouseTandemGames.carnival).

import { CONSENT_VERSION, accountConsent, consentRequired, recordConsent } from './accounts/consent.js';

export const CARNIVAL_GAMES = Object.freeze(['dice', 'coins', 'roulette', 'saber']);
const PLACES = ['web', 'discord', 'hub'];
const DEVICES = ['phone', 'computer'];
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_VISIT_S = 12 * 3600;

const whole = (v, max) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.floor(v))) : 0);
const isAnswer = (a) => !!a && ID_RE.test(String(a.id)) && (a.choice === 'accept' || a.choice === 'decline') && a.version === CONSENT_VERSION;

/**
 * `who`: { country, ip, userId, loginId }, worked out by the server, never by the page.
 * `body.answer`: what this device was told earlier ({ id, choice, version }), if anything.
 */
async function verdict(env, who, answer) {
  const say = (choice) => ({ say: choice === 'accept' ? 'on' : 'off', version: CONSENT_VERSION, account: !!who.userId });
  let acct = who.userId ? await accountConsent(env, who.userId) : null;
  if (acct && acct.version !== CONSENT_VERSION) acct = null;
  if (acct) return say(acct.choice);
  if (isAnswer(answer)) {
    // Given before signing in: it joins the account.
    if (who.userId) await recordConsent(env, { ...who, ...answer });
    return say(answer.choice);
  }
  return { say: consentRequired(who.country) ? 'ask' : 'on', version: CONSENT_VERSION };
}

export async function carnival(env, op, who, body) {
  const b = body && typeof body === 'object' ? body : {};
  if (op === 'status') return verdict(env, who, b.answer);
  if (op === 'answer') {
    if (!isAnswer(b.answer)) return { error: 'bad answer', status: 400 };
    const r = await recordConsent(env, { ...who, ...b.answer });
    if (r.error) return r;
    return { say: b.answer.choice === 'accept' ? 'on' : 'off', version: CONSENT_VERSION };
  }
  if (op !== 'visit') return { error: 'unknown', status: 404 };

  if (!CARNIVAL_GAMES.includes(b.game) || typeof b.id !== 'string' || !ID_RE.test(b.id)) return { error: 'bad visit', status: 400 };
  // Checked again here: the page's word isn't enough to keep something.
  if ((await verdict(env, who, b.answer)).say !== 'on') return { ok: false };
  const now = new Date().toISOString();
  const seconds = whole(b.seconds, MAX_VISIT_S);
  const ours = who.userId && String(env.OUR_ACCOUNTS || '').split(',').map((x) => x.trim()).includes(String(who.userId)) ? 1 : 0;
  // Sent again as the visit goes on: numbers only ever go up, and the rest stays as first told.
  await env.DB.prepare(
    `INSERT INTO carnival_visits (id, game, place, device, country, signed_in, ours, started_at, last_at, seconds, games, finished, people)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET last_at = excluded.last_at, seconds = MAX(seconds, excluded.seconds), games = MAX(games, excluded.games),
       finished = MAX(finished, excluded.finished), people = MAX(people, excluded.people),
       signed_in = MAX(signed_in, excluded.signed_in), ours = MAX(ours, excluded.ours)`
  ).bind(b.id.toLowerCase(), b.game, PLACES.includes(b.place) ? b.place : 'web', DEVICES.includes(b.device) ? b.device : 'computer', who.country,
    who.userId ? 1 : 0, ours, now, now, seconds, whole(b.games, 999), whole(b.finished, 999), whole(b.people, 48)).run();
  return { ok: true };
}
