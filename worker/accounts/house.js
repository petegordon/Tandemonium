// ============================================================
// SIGN IN WITH HOUSE TANDEM — one page for every game (housetandem-web #90)
// ============================================================
//
// A game does not ask which login. It begins a request here and sends the player to the
// sign-in page (housetandem.com/signin?r=<id>), which offers every provider, or the account
// already signed in there. The page signs in to itself, then passes that on:
//
//   redirect  (a browser game)  the page gets the address to go back to, with a one-time code.
//             The game swaps it at POST /auth/exchange with the value only it holds, the same
//             as any redirect sign-in. So a page opened from someone else's link gives them
//             nothing: their browser never sees the code, and the code alone is not enough.
//   device    (a TV, the Steam build)  the player types the 4-letter code the screen shows.
//             The game polls with a secret only it holds. Whoever began it is not proven to be
//             whoever approved it, so the session is marked (`dev`) and is never "fresh".
//
// Both need a sign-in on the page from the last hour (HANDOFF_FRESH_S), like any hand-off.

import {
  b64url, randomId, randomCode, sha256, nowS, sessionClaims, freshEnough, needFreshSignIn, basisOf, sessionFor, accountFace,
  allowedReturnTo, cleanNonceHash, cleanDeviceId, updateRequired, requestingDevice, liveRequest, claimGuestPairs,
  REQUEST_TTL_S, HANDOFF_FRESH_S,
} from './identity.js';

export const MAX_CODE_TRIES = 3;
const GONE = 'This sign-in has expired. Go back to the game and start it again.';

const info = (row) => { try { return JSON.parse(row.profile_json || '{}') || {}; } catch { return {}; } };
const signinPage = (env) => env.SIGNIN_URL || 'https://housetandem.com/signin';

async function readJson(request) {
  try { const b = await request.json(); return b && typeof b === 'object' ? b : {}; } catch { return {}; }
}
async function liveHouse(env, id) {
  const row = typeof id === 'string' && id.length <= 64 ? await liveRequest(env, id) : null;
  return row && row.provider === 'house' ? row : null;
}

/**
 * POST /auth/house/begin { mode: 'redirect'|'device', return_to?, nonce_hash?, device_id? }
 * → { id, secret, code, url, expires_in }. `url` is the sign-in page: short, so it fits a QR.
 */
export async function handleHouseBegin(request, env, corsOrigin, deps) {
  const body = await readJson(request);
  const mode = body.mode === 'device' ? 'device' : 'redirect';
  let returnTo = null;
  const held = {};
  if (mode === 'redirect') {
    returnTo = allowedReturnTo(body.return_to, env.CORS_ORIGIN, deps.pickCorsOrigin);
    if (!returnTo) return deps.jsonResponse({ error: 'return_to not allowed' }, 400, corsOrigin);
    held.nonceHash = cleanNonceHash(body.nonce_hash);
    if (!held.nonceHash) return updateRequired(deps, corsOrigin);
  } else {
    held.asker = requestingDevice(request);
  }
  const deviceId = cleanDeviceId(body.device_id);
  if (deviceId) held.deviceId = deviceId;
  const id = randomId(12);
  const secret = randomId(24);
  const code = mode === 'device' ? randomCode(4) : null;
  await env.DB.prepare('DELETE FROM auth_requests WHERE created_at < ?').bind(nowS() - 3600).run();
  await env.DB.prepare(
    `INSERT INTO auth_requests (id, secret_hash, provider, mode, user_code, link_user_id, return_to, status, profile_json, created_at)
     VALUES (?, ?, 'house', ?, ?, NULL, ?, 'pending', ?, ?)`
  ).bind(id, await sha256(secret), mode, code, returnTo, JSON.stringify(held), nowS()).run();
  return deps.jsonResponse({ id, secret, code, expires_in: REQUEST_TTL_S, url: `${signinPage(env)}?r=${encodeURIComponent(id)}` }, 200, corsOrigin);
}

/** POST /auth/house/info { id } → what is asking: { mode, site } or { mode, asker }. Never the code. */
export async function handleHouseInfo(request, env, corsOrigin, deps) {
  const row = await liveHouse(env, (await readJson(request)).id);
  if (!row || (row.status !== 'pending' && row.status !== 'confirm')) return deps.jsonResponse({ error: GONE, code: 'signin_gone' }, 410, corsOrigin);
  return deps.jsonResponse(row.mode === 'device'
    ? { mode: 'device', asker: info(row).asker || null }
    : { mode: 'redirect', site: new URL(row.return_to).origin }, 200, corsOrigin);
}

/**
 * POST /auth/house/finish { id, code?, cancel? } (signed in on the page)
 *   redirect          → { to }: the game's address with its one-time code
 *   device, no code   → { type_code: true }: the screen now says to type the code
 *   device, code      → { done: true, name } or { error, code: 'wrong_code', left }
 */
export async function handleHouseFinish(request, env, corsOrigin, userId, deps, loginId = null) {
  const body = await readJson(request);
  const gone = () => deps.jsonResponse({ error: GONE, code: 'signin_gone' }, 410, corsOrigin);
  const row = await liveHouse(env, body.id);
  if (!row || (row.status !== 'pending' && row.status !== 'confirm')) return gone();
  const claims = await sessionClaims(request, env, deps);
  if (!freshEnough(claims, HANDOFF_FRESH_S)) return needFreshSignIn(deps, corsOrigin, 'passing it on to a game');
  const held = info(row);

  if (row.mode !== 'device') {
    const code = b64url(crypto.getRandomValues(new Uint8Array(24)));
    const next = {
      session: { userId, loginId: loginId ?? null, basis: basisOf(claims) },
      nonceHash: held.nonceHash, deviceId: held.deviceId, at: nowS(),
    };
    // One statement moves it on, so a request is answered once.
    const taken = await env.DB.prepare(
      "UPDATE auth_requests SET status = 'exchange', secret_hash = ?, profile_json = ? WHERE id = ? AND status = 'pending' RETURNING id"
    ).bind(await sha256(code), JSON.stringify(next), row.id).all();
    if (!(taken.results && taken.results.length)) return gone();
    return deps.jsonResponse({ to: `${row.return_to}#ht_result=${encodeURIComponent(row.id + '.' + code)}` }, 200, corsOrigin);
  }

  const stop = (error) => env.DB.prepare("UPDATE auth_requests SET status = 'error', result_json = ?, profile_json = NULL WHERE id = ? AND status IN ('pending', 'confirm')")
    .bind(JSON.stringify({ error }), row.id).run();
  if (body.cancel === true) { await stop('cancelled'); return deps.jsonResponse({ cancelled: true }, 200, corsOrigin); }
  if (body.code == null) {
    await env.DB.prepare("UPDATE auth_requests SET status = 'confirm' WHERE id = ? AND status = 'pending'").bind(row.id).run();
    return deps.jsonResponse({ type_code: true }, 200, corsOrigin);
  }
  // Counted before it is compared, in one statement: tries sent at the same moment all count.
  const tried = await env.DB.prepare(
    `UPDATE auth_requests SET profile_json = json_set(profile_json, '$.tries', COALESCE(json_extract(profile_json, '$.tries'), 0) + 1)
     WHERE id = ? AND status IN ('pending', 'confirm') AND COALESCE(json_extract(profile_json, '$.tries'), 0) < ? RETURNING profile_json`
  ).bind(row.id, MAX_CODE_TRIES).all();
  const now = tried.results && tried.results[0];
  if (!now) return gone();
  const left = MAX_CODE_TRIES - (info(now).tries || 0);
  if (String(body.code).toUpperCase().replace(/[^A-Z0-9]/g, '') !== row.user_code) {
    if (left <= 0) await stop('cancelled');
    return deps.jsonResponse({
      error: left > 0 ? 'That isn’t the code on the screen. Check it and try again.' : 'That code didn’t match, so nothing was changed. Start again on the game’s screen.',
      code: left > 0 ? 'wrong_code' : 'signin_gone', left,
    }, left > 0 ? 400 : 410, corsOrigin);
  }
  const done = await env.DB.prepare("UPDATE auth_requests SET status = 'finishing' WHERE id = ? AND status IN ('pending', 'confirm') RETURNING id").bind(row.id).all();
  if (!(done.results && done.results.length)) return gone();
  await claimGuestPairs(env, cleanDeviceId(held.deviceId), userId, deps);
  const result = await sessionFor(env, userId, deps, loginId ?? null, { ...basisOf(claims), dev: 1 });
  await env.DB.prepare("UPDATE auth_requests SET status = 'done', result_json = ?, profile_json = NULL WHERE id = ?")
    .bind(JSON.stringify(result), row.id).run();
  deps.writeMetric && deps.writeMetric(env, 'auth_house_device');
  const { identities, name, avatar } = result.user;
  return deps.jsonResponse({ done: true, name: accountFace(identities, { display_name: name, avatar_url: avatar }).name }, 200, corsOrigin);
}

/** POST /auth/exchange for a request this page finished: the session it passed on. */
export async function houseExchange(env, held, deps) {
  const { userId, loginId, basis } = held.session;
  const user = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(userId).first();
  if (!user) return null;
  await claimGuestPairs(env, cleanDeviceId(held.deviceId), userId, deps);
  deps.writeMetric && deps.writeMetric(env, 'auth_house');
  return sessionFor(env, userId, deps, loginId ?? null, basis);
}
