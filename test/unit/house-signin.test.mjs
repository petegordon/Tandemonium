// Sign in with House Tandem (worker/accounts/house.js): one page signs a game or a TV in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import worker from '../../worker/leaderboard.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SITE = 'https://housetandem.com', GAME = 'https://party.housetandem.com';
const NONCE = 'n'.repeat(43);
const hash = (s) => createHash('sha256').update(s).digest('base64url');
const now = () => Math.floor(Date.now() / 1000);
const jwt = (claims) => {
  const body = ['{"alg":"HS256","typ":"JWT"}', JSON.stringify({ iat: now(), exp: now() + 86400 * 20, ...claims })].map((t) => Buffer.from(t).toString('base64url')).join('.');
  return body + '.' + createHmac('sha256', 'test-secret').update(body).digest('base64url');
};

function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(fs.readFileSync(path.join(ROOT, 'worker/schema.sql'), 'utf8'));
  for (const m of fs.readdirSync(path.join(ROOT, 'worker/migrations')).sort()) {
    const text = fs.readFileSync(path.join(ROOT, 'worker/migrations', m), 'utf8').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    for (const stmt of text.split(';')) {
      if (!stmt.trim()) continue;
      try { db.exec(stmt); } catch (e) { if (!/duplicate column|already exists|no such table/i.test(e.message)) throw e; }
    }
  }
  return db;
}
function d1(db) {
  const bound = (sql, args) => ({
    _sql: sql, _args: args,
    run: async () => { const r = db.prepare(sql).run(...args); return { success: true, meta: { last_row_id: Number(r.lastInsertRowid) } }; },
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
  });
  return {
    prepare: (sql) => ({ bind: (...args) => bound(sql, args.map((a) => (a === undefined ? null : a))), ...bound(sql, []) }),
    batch: async (stmts) => {
      db.exec('BEGIN');
      try { for (const s of stmts) db.prepare(s._sql).run(...s._args); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      return stmts.map(() => ({ success: true }));
    },
  };
}
const allow = { limit: async () => ({ success: true }) };
const envFor = (db) => ({ DB: d1(db), CORS_ORIGIN: `${SITE},${GAME}`, JWT_SECRET: 'test-secret', RELAY_SECRET: 'r', AUTH_LIMITER: allow, READ_LIMITER: allow });
const post = async (env, p, body, { token } = {}) => {
  const headers = { 'CF-Connecting-IP': '1.2.3.4', Origin: SITE, 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await worker.fetch(new Request('https://api.test' + p, { method: 'POST', headers, body: JSON.stringify(body) }), env, { waitUntil() {} });
  return { status: res.status, body: await res.json() };
};
/** An account signed in on the page `ago` seconds back. */
async function player(db, name, provider = 'itch', { ago = 60, ...more } = {}) {
  const id = Number(db.prepare("INSERT INTO users (provider, provider_id, display_name) VALUES ('account', ?, ?)").run('t-' + name, name).lastInsertRowid);
  const lid = Number(db.prepare('INSERT INTO user_logins (user_id, provider, provider_id, display_name) VALUES (?, ?, ?, ?)').run(id, provider, 'p-' + name, name).lastInsertRowid);
  const token = jwt({ sub: id, lid, name, via: `${provider}:p-${name}`, auth_time: now() - ago, ...more });
  return { id, lid, token };
}
const claimsOf = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());
const redirectBegin = (env, more = {}) => post(env, '/auth/house/begin', { mode: 'redirect', return_to: GAME + '/play?code=ABCD', nonce_hash: hash(NONCE), ...more });
const ticket = (to) => { const [id, code] = decodeURIComponent(to.split('#ht_result=')[1]).split('.'); return { id, code }; };

test('a game: the page passes its session on, once, to the browser that began it', async () => {
  const db = freshDb(), env = envFor(db), pete = await player(db, 'Pete');
  const begin = (await redirectBegin(env)).body;
  assert.equal(begin.url, 'https://housetandem.com/signin?r=' + begin.id);
  assert.deepEqual((await post(env, '/auth/house/info', { id: begin.id })).body, { mode: 'redirect', site: GAME });
  const fin = await post(env, '/auth/house/finish', { id: begin.id }, { token: pete.token });
  assert.equal(fin.status, 200, JSON.stringify(fin.body));
  assert.ok(fin.body.to.startsWith(GAME + '/play?code=ABCD#ht_result='), fin.body.to);
  assert.ok(!fin.body.to.includes(pete.token));
  assert.equal((await post(env, '/auth/house/finish', { id: begin.id }, { token: pete.token })).status, 410, 'answered once');

  const got = await post(env, '/auth/exchange', { ...ticket(fin.body.to), nonce: NONCE });
  assert.equal(got.status, 200, JSON.stringify(got.body));
  assert.equal(got.body.user.id, pete.id);
  const a = claimsOf(pete.token), b = claimsOf(got.body.token);
  assert.equal(b.lid, pete.lid);
  assert.equal(b.auth_time, a.auth_time, 'the sign-in is as old as it was');
  assert.ok(b.exp <= a.exp + 1, 'and never lasts longer');
  assert.notEqual((await post(env, '/auth/exchange', { ...ticket(fin.body.to), nonce: NONCE })).status, 200, 'a code works once');
});

test("a page opened from someone else's link gives them nothing", async () => {
  const db = freshDb(), env = envFor(db), pete = await player(db, 'Pete');
  const begin = (await redirectBegin(env)).body;
  const { to } = (await post(env, '/auth/house/finish', { id: begin.id }, { token: pete.token })).body;
  const res = await post(env, '/auth/exchange', { ...ticket(to), nonce: 'x'.repeat(43) });
  assert.notEqual(res.status, 200);
  assert.equal(res.body.token, undefined);
  // Whoever began it can't poll for it either: it is not a screen's sign-in.
  assert.equal((await post(env, '/auth/poll', { id: begin.id, secret: begin.secret })).body.token, undefined);
});

test('only our own sites, only with the browser value, only from a recent sign-in in a browser', async () => {
  const db = freshDb(), env = envFor(db);
  assert.equal((await redirectBegin(env, { return_to: 'https://evil.example/' })).status, 400);
  assert.equal((await redirectBegin(env, { nonce_hash: undefined })).body.code, 'update_required');
  const { id } = (await redirectBegin(env)).body;
  assert.equal((await post(env, '/auth/house/finish', { id })).status, 401, 'signed out');
  for (const [name, more] of [['Old', { ago: 3700 }], ['Tv', { dev: 1 }]]) {
    const r = await post(env, '/auth/house/finish', { id }, { token: (await player(db, name, 'itch', more)).token });
    assert.equal(r.status, 401, name);
    assert.equal(r.body.code, 'fresh_signin', name);
  }
  assert.equal((await post(env, '/auth/house/finish', { id }, { token: (await player(db, 'Ok', 'steam', { ago: 3000 })).token })).status, 200);
  for (const bad of [undefined, 'nope', { x: 1 }, 7]) assert.equal((await post(env, '/auth/house/info', { id: bad })).status, 410);
});

test('a TV: the code from the screen signs it in, whichever login the phone used', async () => {
  const db = freshDb(), env = envFor(db);
  for (const provider of ['discord', 'steam', 'itch']) {
    const who = await player(db, 'P-' + provider, provider);
    const begin = (await post(env, '/auth/house/begin', { mode: 'device' })).body;
    assert.equal(begin.code.length, 4);
    const poll = () => post(env, '/auth/poll', { id: begin.id, secret: begin.secret });
    const seen = await post(env, '/auth/house/info', { id: begin.id });
    assert.equal(seen.body.mode, 'device');
    assert.ok(seen.body.asker);
    assert.ok(!JSON.stringify(seen.body).includes(begin.code), 'the phone is never told the code');
    assert.equal((await poll()).body.status, 'pending');
    assert.deepEqual((await post(env, '/auth/house/finish', { id: begin.id }, { token: who.token })).body, { type_code: true });
    assert.equal((await poll()).body.status, 'confirming');
    const ok = await post(env, '/auth/house/finish', { id: begin.id, code: ' ' + begin.code.toLowerCase() }, { token: who.token });
    assert.deepEqual(ok.body, { done: true, name: 'P-' + provider });
    const got = (await poll()).body;
    assert.equal(got.status, 'done');
    assert.equal(got.user.id, who.id);
    assert.equal(claimsOf(got.token).dev, 1, 'a screen can play, but not link, delete or pass it on');
    assert.equal((await poll()).body.token, undefined, 'read once');
  }
});

test('three wrong codes end it, even all at once, and the right one is no use after', async () => {
  const db = freshDb(), env = envFor(db), pete = await player(db, 'Pete');
  const begin = (await post(env, '/auth/house/begin', { mode: 'device' })).body;
  const wrong = begin.code === 'AAAA' ? 'BBBB' : 'AAAA';
  const say = (code) => post(env, '/auth/house/finish', { id: begin.id, code }, { token: pete.token });
  const first = await say(wrong);
  assert.equal(first.body.code, 'wrong_code');
  assert.equal(first.body.left, 2);
  await Promise.all([say(wrong), say(wrong), say(wrong), say(wrong)]);
  assert.equal((await say(begin.code)).status, 410);
  const end = (await post(env, '/auth/poll', { id: begin.id, secret: begin.secret })).body;
  assert.equal(end.status, 'error');
  assert.equal(end.token, undefined);
});

test('no on the phone tells the screen', async () => {
  const db = freshDb(), env = envFor(db), pete = await player(db, 'Pete');
  const begin = (await post(env, '/auth/house/begin', { mode: 'device' })).body;
  assert.deepEqual((await post(env, '/auth/house/finish', { id: begin.id, cancel: true }, { token: pete.token })).body, { cancelled: true });
  assert.deepEqual((await post(env, '/auth/poll', { id: begin.id, secret: begin.secret })).body, { status: 'error', error: 'cancelled' });
});
