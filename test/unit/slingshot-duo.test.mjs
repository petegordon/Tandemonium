// #931, #937 · two players, two bands, one slingshot (js/slingshot-duo.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { DUO, stickAim, duoAim, duoTracker, duoUpdate, duoReleaseText, loadPair, bankPair, bankPairDaily } from '../../js/slingshot-duo.js';
import { aimPose } from '../../js/slingshot.js';

const store = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }; };
const aim = (x) => (typeof x === 'number' ? { pull: x, side: 0 } : { pull: x[0], side: x[1] });
/** Feed [t, p1, p2] rows (a player: pull, or [pull, side]); returns the last result and the shot, if any. */
function feed(rows) {
  const tr = duoTracker(); let shot = null, alone = 0, last;
  for (const [t, a, b] of rows) { last = duoUpdate(tr, [aim(a), aim(b)], t); shot = shot || last.shot; alone = alone || last.alone; }
  return { shot, alone, last };
}

test('a round stick reaches the whole of a band: full pull and full aside together', () => {
  const at = (deg) => stickAim(Math.sin(deg * Math.PI / 180), Math.cos(deg * Math.PI / 180));   // 0 = straight back
  assert.deepEqual(at(0), { pull: 1, side: 0 });
  assert.deepEqual(at(45), { pull: 1, side: 1 });
  assert.deepEqual(at(-45), { pull: 1, side: -1 });
  for (let d = 0, was = -1; d <= 45; d += 5) { const a = at(d); assert.equal(a.pull, 1); assert.ok(a.side >= was); was = a.side; }
  assert.equal(at(90).pull, 0);
  assert.deepEqual(stickAim(0.1, 0.1), { pull: 0, side: 0 }, 'a resting stick is slack');
  assert.deepEqual(stickAim(0, -1), { pull: 0, side: 0 }, 'pushing forward is not a pull');
  const half = stickAim(0, 0.55);
  assert.ok(Math.abs(half.pull - 0.5) < 0.01, 'half way back is half the pull');
  assert.deepEqual(stickAim(undefined, undefined), { pull: 0, side: 0 });
});

test('the two bands are averaged: the tandem sits midway between them', () => {
  assert.deepEqual(duoAim(aim(1), aim(1)), { pull: 1, side: 0 });
  assert.equal(duoAim(aim(1), aim(0.5)).pull, 0.75);
  assert.equal(duoAim(aim([1, -1]), aim([1, 1])).side, 0, 'opposite aims cancel');
  for (const [a, b] of [[[1, 1], [0.4, -0.5]], [[0.8, 0.2], [0.3, 1]], [[1, -1], [0, 0]]]) {
    const A = aimPose(...a), B = aimPose(...b), m = duoAim(aim(a), aim(b)), M = aimPose(m.pull, m.side);
    assert.ok(Math.abs(M.lateral - (A.lateral + B.lateral) / 2) < 1e-9 && Math.abs(M.d - (A.d + B.d) / 2) < 1e-9);
    assert.ok(Math.abs(M.angle - (A.angle + B.angle) / 2) < 1e-9);
  }
  assert.deepEqual(duoAim(aim(0), aim(0)), { pull: 0, side: 0 });
});

test('the first to let go is frozen; the second keeps aiming, and letting go launches the average', () => {
  const tr = duoTracker();
  const go = (t, a, b) => duoUpdate(tr, [aim(a), aim(b)], t);
  go(0, [1, -0.5], [1, 0]);
  let r = go(100, 0, [1, 0]);                       // Player 1 lets go
  assert.deepEqual(r.released, [true, false]);
  assert.deepEqual(r.aims[0], { pull: 1, side: -0.5 }, 'frozen at their setting');
  assert.equal(r.waiting.id, 2);
  r = go(600, [0.4, 1], [0.5, 1]);                  // Player 1's stick does nothing now; Player 2 still aims
  assert.deepEqual(r.aims, [{ pull: 1, side: -0.5 }, { pull: 0.5, side: 1 }]);
  assert.ok(Math.abs(r.waiting.left - 0.5) < 1e-9);
  const { shot } = go(620, 0, 0);
  assert.equal(shot.pull, 0.75);
  assert.equal(shot.side, 0);                       // (1 × -0.5 + 0.5 × 1) / 1.5
  assert.equal(shot.late, 2);
  assert.equal(shot.forced, false);
  assert.equal(duoReleaseText(shot), 'Player 2 let it fly!');
});

test('the second player has a second; then it launches as they hold it', () => {
  const rows = [[0, 1, 1], [100, 1, 0], [900, [0.6, 0.5], 0], [99 + DUO.FORCE_MS, [0.6, 0.5], 0]];
  assert.equal(feed(rows).shot, null, 'not before');
  const { shot } = feed([...rows, [100 + DUO.FORCE_MS, [0.6, 0.5], 0]]);
  assert.equal(shot.forced, true);
  assert.equal(shot.late, 1);
  assert.equal(shot.pull, 0.8);
  assert.match(duoReleaseText(shot), /Player 1 held on/);
});

test('the timing never makes the shot weaker, stronger or crooked', () => {
  const together = feed([[0, 1, 1], [100, 0, 0]]).shot, apart = feed([[0, 1, 1], [100, 0, 1], [800, 0, 0]]).shot;
  assert.equal(together.together, true);
  assert.equal(duoReleaseText(together), 'Let go together!');
  assert.equal(apart.together, false);
  assert.deepEqual([apart.pull, apart.side], [together.pull, together.side]);
  assert.ok(!('speed' in apart) && !('angle' in apart));
});

test('one player alone cannot launch, and can try again', () => {
  const { shot, alone } = feed([[0, 1, 0], [100, 0, 0], [2000, 0, 0]]);
  assert.equal(shot, null);
  assert.equal(alone, 1);
  assert.ok(feed([[0, 1, 0], [100, 0, 0], [200, 1, 1], [300, 0, 0]]).shot);
});

test('a stick passing through half on its way home keeps the pull and the aim it had', () => {
  const { shot } = feed([[0, [1, 0.8], [1, 0.8]], [16, [0.5, 0.4], [0.5, 0.4]], [32, [0.2, 0.1], [0.2, 0.1]], [48, 0, 0]]);
  assert.equal(shot.pull, 1);
  assert.equal(shot.side, 0.8);
});

test('easing off on purpose does lower the power', () => {
  const { shot } = feed([[0, 1, 1], [300, 0.5, 0.5], [600, 0.5, 0.5], [616, 0, 0]]);
  assert.equal(shot.pull, 0.5);
});

test('the pair keeps its own best', () => {
  const s = store();
  assert.deepEqual(loadPair(s), { best: 0, runs: 0, daily: null });
  bankPair(s, loadPair(s), 412.7);
  assert.deepEqual(bankPair(s, loadPair(s), 398), { best: 412, runs: 2, daily: null });
  s.set('tandemonium_sling_pair', '{bad');
  assert.deepEqual(loadPair(s), { best: 0, runs: 0, daily: null });
});

test("a pair's Daily Launch is kept beside its best distance, one day at a time", () => {
  const s = store();
  bankPair(s, loadPair(s), 300);
  bankPairDaily(s, '2026-12-31', { distance: 700 });
  bankPair(s, loadPair(s), 350);
  assert.equal(loadPair(s).daily.best, 700);
  assert.equal(loadPair(s).best, 350);
  assert.equal(bankPairDaily(s, '2027-01-01', { distance: 200 }).daily.best, 200);
});
