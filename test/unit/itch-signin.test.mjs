// itch.io sign-in on the web: sign in, link, combine and the delete confirmation.
// itch.io is answered from fixtures, and checks the PKCE proof the way its docs say it does
// (https://itch.io/docs/api/oauth).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import worker from '../../worker/leaderboard.js';
import { listIdentities } from '../../worker/accounts/identity.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SITE = 'https://housetandem.com';
const RETURN = SITE + '/account';
const ERASE = SITE + '/account-delete';
const NONCE = 'n'.repeat(43);
const CALLBACK = 'https://api.test/auth/itch/callback';
const hash = (s) => createHash('sha256').update(s).digest('base64url');

function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(fs.readFileSync(path.join(ROOT, 'worker/schema.sql'), 'utf8'));
  for (const m of fs.readdirSync(path.join(ROOT, 'worker/migrations')).sort()) {
    const text = fs.readFileSync(path.join(ROOT, 'worker/migrations', m), 'utf8')
      .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    for (const stmt of text.split(';')) {
      const s = stmt.trim();
      if (!s) continue;
      try { db.exec(s); } catch (e) { if (!/duplicate column|already exists|no such table/i.test(e.message)) throw e; }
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
const envFor = (db, extra = {}) => ({
  DB: d1(db), CORS_ORIGIN: SITE, JWT_SECRET: 'test-secret', RELAY_SECRET: 'relay-secret', ITCH_CLIENT_ID: 'itch-app',
  AUTH_LIMITER: allow, READ_LIMITER: allow, ...extra,
});
const call = (env, p, { method = 'GET', body, token } = {}) => {
  const headers = { 'CF-Connecting-IP': '1.2.3.4', Origin: SITE };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body) headers['Content-Type'] = 'application/json';
  return worker.fetch(new Request('https://api.test' + p, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' }), env, { waitUntil() {} });
};
const post = (env, p, body, token) => call(env, p, { method: 'POST', body, token });

const AMOS = { id: 29789, username: 'amos', display_name: 'Amos', cover_url: 'https://img.itch.zone/abc/100x100%23/x.png' };
const ROSA = { id: 555, username: 'rosa', display_name: '', cover_url: null };

/** itch.io: gives codes for a challenge, and swaps one (once) for a token when the verifier matches. */
function mockItch() {
  const real = globalThis.fetch;
  const codes = new Map();
  const itch = {
    user: AMOS, calls: 0,
    approve(challenge) { const c = 'code' + (codes.size + 1); codes.set(c, challenge); return c; },
    restore() { globalThis.fetch = real; },
  };
  globalThis.fetch = async (input, init = {}) => {
    const u = String(input && input.url ? input.url : input);
    itch.calls += 1;
    if (u === 'https://api.itch.io/oauth/token') {
      const f = new URLSearchParams(init.body);
      const challenge = codes.get(f.get('code'));
      codes.delete(f.get('code'));
      const ok = challenge && hash(f.get('code_verifier')) === challenge && f.get('client_id') === 'itch-app'
        && f.get('redirect_uri') === CALLBACK && f.get('grant_type') === 'authorization_code';
      return ok ? Response.json({ access_token: 'tok', token_type: 'bearer' }) : Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    if (u === 'https://api.itch.io/profile') {
      assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer tok');
      return Response.json({ user: itch.user });
    }
    throw new Error('unexpected fetch ' + u);
  };
  return itch;
}

/** Follow our "go" address to itch.io, say yes there, and come back. → the callback's answer */
async function throughItch(env, itch, goUrl, { code } = {}) {
  const go = await call(env, new URL(goUrl).pathname + new URL(goUrl).search);
  assert.equal(go.status, 302);
  const auth = new URL(go.headers.get('Location'));
  assert.equal(auth.origin + auth.pathname, 'https://itch.io/user/oauth');
  const q = Object.fromEntries(auth.searchParams);
  assert.equal(q.client_id, 'itch-app');
  assert.equal(q.scope, 'profile:me', 'the public profile and nothing else');
  assert.equal(q.response_type, 'code');
  assert.equal(q.redirect_uri, CALLBACK);
  assert.equal(q.code_challenge_method, 'S256');
  const cb = `/auth/itch/callback?code=${code || itch.approve(q.code_challenge)}&state=${encodeURIComponent(q.state)}`;
  const res = await call(env, cb);
  res.again = () => call(env, cb);
  return res;
}
const beginBody = (extra = {}) => ({ return_to: RETURN, nonce_hash: hash(NONCE), ...extra });
const held = (res, key) => {
  const m = (res.headers.get('Location') || '').match(new RegExp(`#${key}=([^&]+)$`));
  assert.ok(m, 'back with a one-time code and nothing else: ' + res.headers.get('Location'));
  return decodeURIComponent(m[1]);
};
const split = (v) => { const [id, code] = v.split('.'); return { id, code }; };
async function signIn(env, itch) {
  const begin = await (await post(env, '/auth/itch/begin', beginBody())).json();
  const cb = await throughItch(env, itch, begin.url);
  const res = await post(env, '/auth/exchange', { ...split(held(cb, 'ht_result')), nonce: NONCE });
  assert.equal(res.status, 200);
  return res.json();
}
const count = (db, sql, ...a) => db.prepare(sql).get(...a).n;

test('itch.io sign-in makes an account, and the next one finds it again by itch.io id', async () => {
  const db = freshDb(); const env = envFor(db); const itch = mockItch();
  try {
    const one = await signIn(env, itch);
    assert.equal(one.user.name, 'Amos');
    assert.deepEqual(one.user.identities, { itch: { name: 'Amos', avatar: AMOS.cover_url } });
    assert.equal((await call(env, '/me', { token: one.token })).status, 200);

    itch.user = { ...AMOS, username: 'renamed', display_name: 'Amos R' };
    const two = await signIn(env, itch);
    assert.equal(two.user.id, one.user.id, 'a new name on itch.io is still the same account');
    itch.user = ROSA;
    const three = await signIn(env, itch);
    assert.notEqual(three.user.id, one.user.id);
    assert.equal(three.user.name, 'rosa', 'no display name: the username');
    assert.equal(count(db, 'SELECT COUNT(*) n FROM users'), 2);
  } finally { itch.restore(); }
});

test('the proof never reaches the browser, a code works once, and a code from another sign-in is refused', async () => {
  const db = freshDb(); const env = envFor(db); const itch = mockItch();
  const error = console.error; console.error = () => {};
  try {
    const text = await (await post(env, '/auth/itch/begin', beginBody())).text();
    const begin = JSON.parse(text);
    const { verifier } = JSON.parse(db.prepare('SELECT profile_json FROM auth_requests WHERE id = ?').get(begin.id).profile_json);
    assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(!text.includes(verifier));
    const cb = await throughItch(env, itch, begin.url);
    assert.ok(!cb.headers.get('Location').includes(verifier));
    assert.equal((await cb.again()).status, 410);

    // A code itch.io gave for somebody else's sign-in.
    const other = await (await post(env, '/auth/itch/begin', beginBody())).json();
    assert.equal((await throughItch(env, itch, other.url, { code: itch.approve(hash('someone else')) })).status, 401);
    assert.equal(count(db, 'SELECT COUNT(*) n FROM users'), 0);
    assert.equal((await call(env, '/auth/itch/callback?code=x&state=nope')).status, 410);
  } finally { itch.restore(); console.error = error; }
});

test('no to itch.io goes back with nothing changed; an answer without a real account id is refused', async () => {
  const db = freshDb(); const env = envFor(db); const itch = mockItch();
  const error = console.error; console.error = () => {};
  try {
    const begin = await (await post(env, '/auth/itch/begin', beginBody())).json();
    const no = await call(env, `/auth/itch/callback?error=access_denied&state=${begin.id}`);
    assert.equal(no.status, 302);
    assert.equal(no.headers.get('Location'), RETURN);
    assert.equal(count(db, 'SELECT COUNT(*) n FROM auth_requests'), 0);
    for (const id of [undefined, null, 0, -1, 1.5, '29789', {}]) {
      itch.user = { ...AMOS, id };
      const b = await (await post(env, '/auth/itch/begin', beginBody())).json();
      assert.equal((await throughItch(env, itch, b.url)).status, 401, JSON.stringify(id));
    }
    assert.equal(count(db, 'SELECT COUNT(*) n FROM users'), 0);
  } finally { itch.restore(); console.error = error; }
});

const FROG = 'https://static.itch.io/images/frog.png';

test('someone with no itch.io picture gets itch.io\'s default, also when the login was saved without one', async () => {
  const db = freshDb(); const env = envFor(db); const itch = mockItch();
  try {
    itch.user = ROSA;
    const first = (await signIn(env, itch)).user;
    assert.equal(first.identities.itch.avatar, FROG);
    assert.equal(first.avatar, FROG);
    db.exec("UPDATE user_logins SET avatar_url = NULL WHERE provider = 'itch'");
    assert.equal((await listIdentities(env, first.id)).itch.avatar, FROG);
  } finally { itch.restore(); }
});

test('a picture from anywhere but itch.io is not kept', async () => {
  const db = freshDb(); const env = envFor(db); const itch = mockItch();
  try {
    for (const cover_url of ['https://evil.example/x.png', 'https://itch.zone.evil.example/x.png', 'http://img.itch.zone/x.png', 'javascript:alert(1)']) {
      itch.user = { ...AMOS, cover_url };
      assert.equal((await signIn(env, itch)).user.identities.itch.avatar, FROG, cover_url);
    }
  } finally { itch.restore(); }
});

test('begin is refused when itch.io is not set up, for another site, and without the browser value', async () => {
  const db = freshDb(); const env = envFor(db);
  const off = await post(envFor(db, { ITCH_CLIENT_ID: undefined }), '/auth/itch/begin', beginBody());
  assert.equal(off.status, 503);
  assert.equal((await post(env, '/auth/itch/begin', beginBody({ return_to: 'https://evil.example/' }))).status, 400);
  assert.notEqual((await post(env, '/auth/itch/begin', { return_to: RETURN })).status, 200);
  assert.equal(count(db, 'SELECT COUNT(*) n FROM auth_requests'), 0);
});

test('linking itch.io to an account; one that has its own account is combined only on yes', async () => {
  const db = freshDb(); const env = envFor(db); const itch = mockItch();
  try {
    itch.user = ROSA;
    const rosa = await signIn(env, itch);
    const link = async (token) => {
      const begin = await (await post(env, '/auth/itch/begin', { return_to: RETURN }, token)).json();
      const ticket = split(held(await throughItch(env, itch, begin.url), 'ht_link'));
      return { begin, res: await (await post(env, '/auth/link/complete', { ...ticket, secret: begin.secret }, token)).json() };
    };
    // Amos has an account already: asked first.
    itch.user = AMOS;
    const amos = await signIn(env, itch);
    const { begin, res } = await link(rosa.token);
    assert.equal(res.status, 'combine', JSON.stringify(res));
    assert.equal(count(db, "SELECT COUNT(DISTINCT user_id) n FROM user_logins WHERE provider = 'itch'"), 2, 'nothing moved yet');
    const yes = await post(env, '/auth/link/combine', { id: begin.id, secret: begin.secret, ok: true }, rosa.token);
    assert.equal(yes.status, 200);
    assert.equal(count(db, "SELECT COUNT(DISTINCT user_id) n FROM user_logins WHERE provider = 'itch'"), 1);
    // A new itch.io account links straight away.
    itch.user = { ...AMOS, id: 777, username: 'third' };
    assert.equal((await link(rosa.token)).res.status, 'linked');
    assert.ok(amos.user.id);
  } finally { itch.restore(); }
});

test('the delete page: itch.io confirms an itch.io account, and one with Discord too still needs Discord', async () => {
  const db = freshDb(); const env = envFor(db); const itch = mockItch();
  try {
    const amos = await signIn(env, itch);
    const uid = count(db, "SELECT user_id n FROM user_logins WHERE provider = 'itch' AND provider_id = '29789'");
    const confirm = async () => {
      const flow = await (await post(env, '/erase/start', { return_to: ERASE })).json();
      const f = { id: flow.id, secret: flow.secret };
      const { url } = await (await post(env, '/erase/signin', { ...f, provider: 'itch' })).json();
      const ticket = held(await throughItch(env, itch, url), 'ht_erase');
      return { f, st: await (await post(env, '/erase/attach', { ...f, ticket })).json() };
    };
    db.prepare("INSERT INTO user_logins (user_id, provider, provider_id, display_name) VALUES (?, 'discord', '222', 'Amos D')").run(uid);
    const both = await confirm();
    assert.equal(both.st.ready, false);
    assert.deepEqual(both.st.needed.map((l) => l.provider), ['discord']);
    assert.equal((await post(env, '/erase/confirm', { ...both.f, confirm: 'DELETE', understood: true })).status, 409);

    db.prepare("DELETE FROM user_logins WHERE provider = 'discord'").run();
    const { f, st } = await confirm();
    assert.equal(st.ready, true, JSON.stringify(st));
    assert.ok(!JSON.stringify(st).includes('29789'), 'the page is never sent provider ids');
    assert.equal((await post(env, '/erase/confirm', { ...f, confirm: 'DELETE', understood: true })).status, 200);
    assert.equal(count(db, 'SELECT COUNT(*) n FROM users WHERE id = ?', uid), 0);
    assert.ok(amos.token);
  } finally { itch.restore(); }
});
