// Rooms wire version 2 (lab #176): the wire says first / second, the game and everything it
// stores say captain / stoker. These pin the two edges where one becomes the other.
//
//   node --test test/unit/wire-role.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { ROOM_ROLES, wireRoleOf, gameRoleOf } from '../../js/net/wire-role.js';
import { WIRE_ROLE_FIRST, WIRE_ROLE_SECOND } from '../../shared/rooms/wire-roles.js';
import * as proof from '../../worker/room-proof.js';
import { signToken } from '../../worker/room-proof.js';

const SECRET = 'relay-secret';

test('the wire strings are first / second, and the game\'s stored words are captain / stoker', () => {
  assert.equal(WIRE_ROLE_FIRST, 'first');
  assert.equal(WIRE_ROLE_SECOND, 'second');
  assert.deepEqual([...ROOM_ROLES], ['captain', 'stoker']);
  assert.deepEqual([...proof.ROOM_ROLES], ['captain', 'stoker']);
});

test('client edge: captain ⇄ first, stoker ⇄ second; anything else is null', () => {
  assert.equal(wireRoleOf('captain'), 'first');
  assert.equal(wireRoleOf('stoker'), 'second');
  assert.equal(gameRoleOf('first'), 'captain');
  assert.equal(gameRoleOf('second'), 'stoker');
  for (const v of ['first', 'solo', '', null, undefined]) assert.equal(wireRoleOf(v), null);
  for (const v of ['captain', 'stoker', '', null, undefined]) assert.equal(gameRoleOf(v), null);
});

test('API edge: a wire-version-2 proof read in the game\'s words (what D1 stores)', async () => {
  const p = await proof.signPairProof(SECRET, 'TNDM-ABCD', { u: 7, l: 3 }, { u: 9 });
  assert.deepEqual(await proof.partnerFromProofAs(SECRET, p, 7, 'captain'), { role: 'stoker', userId: '9', loginId: null });
  assert.deepEqual(await proof.partnerFromProofAs(SECRET, p, 9, 'stoker'), { role: 'captain', userId: '7', loginId: 3 });
  assert.equal(await proof.partnerFromProofAs(SECRET, p, 7, 'stoker'), null, 'not in that seat');
  assert.equal(await proof.partnerFromProofAs(SECRET, p, 7, 'first'), null, 'the API is asked in the game\'s words');
  assert.equal(await proof.partnerFromProofAs(SECRET, p, 7, 'solo'), null);
});

test('API edge: a proof signed before the deploy (wire version 1 fields) names no partner', async () => {
  const old = await signToken({ typ: 'pair', room: 'TNDM-ABCD', captain: { u: '7' }, stoker: { u: '9' } }, SECRET, 3600);
  assert.equal(await proof.partnerFromProofAs(SECRET, old, 7, 'captain'), null);
  assert.equal(await proof.partnerFromProofAs(SECRET, old, 9, 'stoker'), null);
});
