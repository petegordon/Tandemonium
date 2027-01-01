// The December 27 playtest fixes: cones hit the whole bike (#918), the road left (#919).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coneHit } from '../../js/cone-hit.js';
import { rideLeftText } from '../../js/ride-left.js';

const bike = (o = {}) => ({ position: { x: 0, z: 0 }, heading: 0, contactLength: 4.4, ...o });   // rides toward +z

test('#918: the front and the back wheel hit a cone, not only the middle', () => {
  assert.ok(coneHit(bike(), 0, 0));
  assert.ok(coneHit(bike(), 0, 2.1), 'front wheel');
  assert.ok(coneHit(bike(), 0.5, 2), 'front wheel, off to one side');
  assert.ok(coneHit(bike(), 0, -2.1), 'back wheel');
});
test('#918: clear daylight is a miss', () => {
  assert.ok(!coneHit(bike(), 1, 0), '1 m to the side of the middle');
  assert.ok(!coneHit(bike(), 1, 2), '1 m to the side of the front wheel');
  assert.ok(!coneHit(bike(), 0, 3.2), 'still ahead');
});
test('#918: it follows the heading and the bike\'s own length', () => {
  const east = bike({ heading: Math.PI / 2 });
  assert.ok(coneHit(east, 2, 0));
  assert.ok(!coneHit(east, 0, 2));
  assert.ok(coneHit(bike({ contactLength: 5.6 }), 0, 3), 'a longer bike reaches further');
  assert.ok(coneHit(bike({ contactLength: undefined }), 0, 2), 'its model not loaded yet: a tandem\'s length');
});
test('#919: the road left, in words', () => {
  assert.equal(rideLeftText(0, 2500), '2.5 km left');
  assert.equal(rideLeftText(10, 250), '240 m left');
  assert.equal(rideLeftText(236, 250), '14 m left');
  assert.equal(rideLeftText(250, 250), 'Finish!');
  assert.equal(rideLeftText(400, 250), 'Finish!');
  assert.equal(rideLeftText(0, 0), '');
});
