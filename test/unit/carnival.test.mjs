// Tandem Carnival: visits and the consent question (worker/carnival.js), and Carnival Saber's
// finished runs (worker/carnival-saber.js), on a real in-memory database.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { carnival } from '../../worker/carnival.js';
import { handleSaberRun, judgeRun, mostScore, mostTargets, readRun, SABER_ACHIEVEMENTS } from '../../worker/carnival-saber.js';
import { CONSENT_VERSION } from '../../worker/accounts/consent.js';
import { gameProfile, recordGame } from '../../worker/games.js';
import { pruneAnalytics } from '../../worker/retention.js';
import worker from '../../worker/leaderboard.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

function freshEnv() {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(path.join(ROOT, 'worker/schema.sql'), 'utf8'));
  for (const m of fs.readdirSync(path.join(ROOT, 'worker/migrations')).sort()) {
    const text = fs.readFileSync(path.join(ROOT, 'worker/migrations', m), 'utf8').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    for (const s of text.split(';').map((x) => x.trim()).filter(Boolean)) {
      try { db.exec(s); } catch (e) { if (!/duplicate column|already exists|no such table/i.test(e.message)) throw e; }
    }
  }
  db.exec("INSERT INTO users (id, provider, provider_id, display_name) VALUES (7, 'steam', 's7', 'Goose'); INSERT INTO user_logins (login_id, user_id, provider, provider_id, display_name) VALUES (70, 7, 'steam', 's7', 'Goose')");
  const bound = (sql, args) => ({
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
  });
  const DB = { prepare: (sql) => ({ ...bound(sql, []), bind: (...a) => bound(sql, a) }), batch: async (list) => { for (const s of list) await s.run(); } };
  return { db, env: { DB, CORS_ORIGIN: 'https://lab.housetandem.com', OUR_ACCOUNTS: '1, 7' } };
}
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const US = { country: 'US' }, DE = { country: 'DE' };
const yes = { id: uuid(1), choice: 'accept', version: CONSENT_VERSION }, no = { id: uuid(2), choice: 'decline', version: CONSENT_VERSION };
const visit = (o = {}) => ({ game: 'dice', id: uuid(9), place: 'web', device: 'phone', seconds: 30, games: 1, finished: 0, people: 2, ...o });
const rows = (db) => db.prepare('SELECT * FROM carnival_visits').all();

test('a visit is one row that grows, with nothing in it that says whose it was', async () => {
  const { db, env } = freshEnv();
  assert.deepEqual(await carnival(env, 'visit', US, visit()), { ok: true });
  await carnival(env, 'visit', US, visit({ seconds: 95, games: 2, finished: 1, people: 1 }));
  await carnival(env, 'visit', US, visit({ seconds: 10 }));
  const [r, ...more] = rows(db);
  assert.equal(more.length, 0);
  assert.deepEqual([r.game, r.place, r.device, r.country, r.seconds, r.games, r.finished, r.people, r.signed_in, r.ours], ['dice', 'web', 'phone', 'US', 95, 2, 1, 2, 0, 0]);
  assert.deepEqual(Object.keys(r).filter((k) => /user|name|ip|login|device_id/.test(k)), []);
});

test('junk is refused or tidied', async () => {
  const { db, env } = freshEnv();
  for (const bad of [visit({ game: 'chess' }), visit({ id: 'x' }), {}, null]) assert.equal((await carnival(env, 'visit', US, bad)).status, 400);
  assert.equal((await carnival(env, 'nope', US, {})).status, 404);
  await carnival(env, 'visit', US, visit({ place: '<b>', device: 5, seconds: 1e12, games: -4, people: 'x' }));
  const [r] = rows(db);
  assert.deepEqual([r.place, r.device, r.seconds, r.games, r.people], ['web', 'computer', 43200, 0, 0]);
});

test('where a player is asked first, nothing is kept until they say yes', async () => {
  const { db, env } = freshEnv();
  assert.equal((await carnival(env, 'status', US, {})).say, 'on');
  assert.equal((await carnival(env, 'status', DE, {})).say, 'ask');
  assert.deepEqual(await carnival(env, 'visit', DE, visit()), { ok: false });
  assert.deepEqual(await carnival(env, 'visit', DE, visit({ answer: { ...yes, version: 'old' } })), { ok: false });
  assert.equal(rows(db).length, 0);
  assert.equal((await carnival(env, 'answer', DE, { answer: yes })).say, 'on');
  assert.deepEqual(await carnival(env, 'visit', DE, visit({ answer: yes })), { ok: true });
  assert.equal(rows(db).length, 1);
});

test('a no holds in every country', async () => {
  const { db, env } = freshEnv();
  assert.equal((await carnival(env, 'answer', US, { answer: no })).say, 'off');
  assert.equal((await carnival(env, 'status', US, { answer: no })).say, 'off');
  assert.deepEqual(await carnival(env, 'visit', US, visit({ answer: no })), { ok: false });
  assert.equal(rows(db).length, 0);
});

test('an answer given before signing in joins the account, and the account has the last word', async () => {
  const { db, env } = freshEnv();
  const me = { ...DE, userId: 7, loginId: 70 };
  assert.equal((await carnival(env, 'status', me, {})).say, 'ask');
  assert.equal((await carnival(env, 'status', me, { answer: no })).say, 'off');
  assert.equal(db.prepare('SELECT user_id FROM consents').get().user_id, 7);
  // another device, which said yes
  assert.equal((await carnival(env, 'status', me, { answer: yes })).say, 'off');
  assert.deepEqual(await carnival(env, 'visit', me, visit({ answer: yes })), { ok: false });
  // changed on purpose
  assert.equal((await carnival(env, 'answer', me, { answer: { ...yes, id: uuid(3) } })).say, 'on');
  assert.equal((await carnival(env, 'status', me, {})).say, 'on');
  await carnival(env, 'visit', me, visit());
  assert.deepEqual([rows(db)[0].signed_in, rows(db)[0].ours], [1, 1]);
});

test('visits go after 24 months', async () => {
  const { db, env } = freshEnv();
  await carnival(env, 'visit', US, visit());
  await carnival(env, 'visit', US, visit({ id: uuid(10) }));
  db.prepare("UPDATE carnival_visits SET started_at = '2024-01-01T00:00:00.000Z' WHERE id = ?").run(uuid(9));
  const out = await pruneAnalytics(env, { now: Date.parse('2027-01-02T00:00:00Z') });
  assert.equal(out.removed.carnival_visits, 1);
  assert.equal(rows(db).length, 1);
});

const run = (o = {}) => ({ mode: 'training', seconds: 60, players: 1, score: 1200, hits: 50, misses: 8, bestCombo: 22, crates: 15, mine: 50, least: 50, phone: false, ...o });

test('Carnival Saber: a run has to be possible', () => {
  assert.ok(readRun(run()));
  const bad = { hits: 5000, score: mostScore(50, 22) + 1, bestCombo: 51, crates: 51, mine: 51, players: 5, misses: -1, mode: 'free', least: 51 };
  for (const [k, v] of Object.entries(bad)) assert.equal(readRun(run({ [k]: v })), null, k);
  assert.equal(readRun(run({ players: 4, hits: 50, mine: 20, least: 13 })), null);   // 4 × 13 is more than 50
  assert.equal(readRun(run({ mode: 'endless', seconds: 0 })), null);
  // the same sum the game does, one hit at a time
  let score = 0; for (let c = 1; c <= 50; c++) score += 10 * (1 + Math.floor(c / 5));
  assert.equal(mostScore(50, 50), score);
  // a perfect training is possible: the game throws fewer than 100 at one player
  assert.ok(mostTargets(60, 1) >= 100);
});

test('Carnival Saber: what a run earns', () => {
  const earned = (o, stats = {}) => judgeRun(readRun(run(o)), stats, 1).earned;
  assert.deepEqual(earned({}), ['first_cut', 'in_the_zone', 'trained', 'sharp']);
  assert.ok(earned({ misses: 0, bestCombo: 50, score: 2500 }).includes('clean_sweep'));
  assert.ok(!earned({ misses: 0, hits: 10, bestCombo: 10, mine: 10, least: 10, crates: 1, score: 100 }).includes('clean_sweep'));
  const team = earned({ players: 4, mine: 15, least: 10, phone: true }, { phoneTrainings: 9 });
  for (const id of ['side_by_side', 'full_row', 'fair_share', 'phone_fencer']) assert.ok(team.includes(id), id);
  assert.ok(earned({}, { trainings: 24 }).includes('regular'));
  assert.ok(earned({}, { targets: 950 }).includes('thousand_cuts'));
  const endless = earned({ mode: 'endless', seconds: 300 });
  assert.ok(endless.includes('keep_swinging') && !endless.includes('trained') && !endless.includes('sharp'));
});

test('Carnival Saber: ids and groups are tidy', () => {
  assert.equal(new Set(SABER_ACHIEVEMENTS.map((a) => a.id)).size, SABER_ACHIEVEMENTS.length);
  const groups = Object.groupBy(SABER_ACHIEVEMENTS, (a) => a.group);
  for (const [g, list] of Object.entries(groups)) assert.ok(list.length > 1, g);
  const all = new Set();
  const big = { mode: 'training', players: 4, score: 5000, hits: 120, misses: 0, bestCombo: 120, crates: 40, mine: 30, least: 30, phone: true };
  for (const r of [readRun(run(big)), readRun(run({ mode: 'endless', seconds: 300 }))]) for (const id of judgeRun(r, { trainings: 24, phoneTrainings: 9, targets: 999 }, 1).earned) all.add(id);
  assert.deepEqual([...all].sort(), SABER_ACHIEVEMENTS.map((a) => a.id).sort());   // every one can be earned
});

test('Carnival Saber: a run is saved once, to the account that is signed in', async () => {
  const { env } = freshEnv();
  const deps = { jsonResponse: (b, status) => new Response(JSON.stringify(b), { status }), sessionFromToken: async (t) => (t === 'good' ? { userId: 7, loginId: 70 } : null), gameProfile, recordGame };
  const post = async (body) => { const r = await handleSaberRun(env, '*', JSON.stringify(body), deps); return [r.status, await r.json()]; };
  assert.equal((await post({ token: 'bad', run: run() }))[0], 401);
  assert.equal((await post({ token: 'good', run: run({ mine: 0, least: 0 }) }))[0], 400);
  const [status, body] = await post({ token: 'good', run: run() });
  assert.equal(status, 200);
  assert.deepEqual(body.earned.map((e) => e.name), ['First Cut', 'Trained', 'In the Zone', 'Sharp']);
  // the same run again, from their phone
  assert.deepEqual((await post({ token: 'good', run: run({ phone: true }) }))[1], { earned: [] });
  const p = await gameProfile(env, 7, 'saber');
  assert.deepEqual([p.stats.trainings, p.stats.targets, p.stats.bestScore, p.earned.length], [1, 50, 1200, 4]);
});

test('over the web: the list is public, and an op answers with the site it came from', async () => {
  const { env } = freshEnv();
  const call = (p, body) => worker.fetch(new Request('https://api.test' + p, { method: body ? 'POST' : 'GET', headers: { Origin: 'https://lab.housetandem.com', 'CF-IPCountry': 'FR' }, body: body && JSON.stringify(body) }), env, { waitUntil() {} });
  const list = await (await call('/games/saber/achievements')).json();
  assert.equal(list.achievements.length, SABER_ACHIEVEMENTS.length);
  const r = await call('/carnival/status', {});
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://lab.housetandem.com');
  assert.equal((await r.json()).say, 'ask');
  assert.equal((await call('/carnival/visit', visit({ id: 'x' }))).status, 400);
  assert.equal((await call('/games/saber/run', { token: 'x', run: run() })).status, 401);
});
