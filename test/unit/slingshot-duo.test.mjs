// #931 · two players, one slingshot (js/slingshot-duo.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { DUO, duoAim, duoRelease, duoTracker, duoUpdate, duoReleaseText, loadPair, bankPair, bankPairDaily } from '../../js/slingshot-duo.js';
import { aimPose } from '../../js/slingshot.js';

const store = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }; };
/** Feed [t, p1, p2] rows; returns the last result and the shot, if any. */
function feed(rows) {
  const tr = duoTracker(); let shot = null, alone = 0, last;
  for (const [t, a, b] of rows) { last = duoUpdate(tr, [a, b], t); shot = shot || last.shot; alone = alone || last.alone; }
  return { shot, alone, last };
}

test('two equal pulls are a straight shot; one alone is half the power', () => {
  assert.deepEqual(duoAim(1, 1), { pull: 1, side: 0 });
  assert.equal(duoAim(1, 0).pull, 0.5);
});

test('pulling harder on the left band moves the pouch left and flies right', () => {
  const a = duoAim(1, 0.6);
  assert.ok(a.side < 0);
  assert.ok(aimPose(a.pull, a.side).angle > 0);
  assert.ok(duoAim(0.6, 1).side > 0);
});

test('letting go together launches straight with the bonus', () => {
  const { shot } = feed([[0, 1, 1], [100, 1, 1], [116, 0, 1], [200, 0, 0]]);
  assert.ok(shot.together);
  assert.equal(shot.speed, DUO.BONUS);
  assert.equal(shot.angle, 0);
  assert.equal(shot.pull, 1);
});

test('letting go apart is weaker and drags toward the late player', () => {
  const p2late = feed([[0, 1, 1], [100, 0, 1], [500, 0, 0]]).shot;
  assert.equal(p2late.late, 2);
  assert.ok(p2late.speed < 1 && p2late.speed > DUO.LATE_MIN);
  assert.ok(p2late.angle > 0, 'Player 2 is on the right');
  const p1late = feed([[0, 1, 1], [100, 1, 0], [500, 0, 0]]).shot;
  assert.equal(p1late.late, 1);
  assert.ok(p1late.angle < 0);
  assert.match(duoReleaseText(p1late), /Player 1 let go 0\.4 s late/);
});

test('holding on past the window still launches', () => {
  const { shot } = feed([[0, 1, 1], [100, 0, 1], [400, 0, 1], [100 + DUO.WINDOW_MS, 0, 1]]);
  assert.equal(shot.late, 2);
  assert.equal(shot.speed, DUO.LATE_MIN);
  assert.equal(duoReleaseText(shot), 'Player 2 held on!');
});

test('one player alone cannot launch, and can try again', () => {
  const { shot, alone } = feed([[0, 1, 0], [100, 0, 0], [2000, 0, 0]]);
  assert.equal(shot, null);
  assert.equal(alone, 1);
  assert.ok(feed([[0, 1, 0], [100, 0, 0], [200, 1, 1], [300, 0, 0]]).shot);
});

test('a stick passing through half on its way home keeps the pull it had', () => {
  const { shot } = feed([[0, 1, 1], [16, 0.5, 0.5], [32, 0.2, 0.2], [48, 0, 0]]);
  assert.equal(shot.pull, 1);
});

test('easing off on purpose does lower the power', () => {
  const { shot } = feed([[0, 1, 1], [300, 0.5, 0.5], [600, 0.5, 0.5], [616, 0, 0]]);
  assert.equal(shot.pull, 0.5);
});

test('the release penalty never leaves its range', () => {
  for (const g of [-5, 0, 150, 151, 400, 600, 9999]) {
    const r = duoRelease(g, 2);
    assert.ok(r.speed >= DUO.LATE_MIN && r.speed <= DUO.BONUS);
  }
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
