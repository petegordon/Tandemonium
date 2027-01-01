// @ts-check
// What the bar at the top of a ride says about the road left (#919). Pure.

/**
 * "1.2 km left", "340 m left", "Finish!". Metres go in tens, so the number doesn't flicker.
 * @param {number} ridden @param {number} total  metres
 */
export function rideLeftText(ridden, total) {
  const left = Math.max(0, (total || 0) - (ridden || 0));
  if (!(total > 0)) return '';
  if (left <= 0) return 'Finish!';
  if (left >= 1000) return (left / 1000).toFixed(1) + ' km left';
  return (left > 20 ? Math.ceil(left / 10) * 10 : Math.ceil(left)) + ' m left';
}
