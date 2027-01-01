#!/usr/bin/env node
// smoke:cone-prompt · the December 27 playtest fixes you can see (#917, #918, #919).
//
//   CP-01  tutorial: words say which side to take, beside the cone they are about, on the side to ride to
//   CP-02  the side they name is the side the tutorial counts as right
//   CP-05  the COLLECT marker is on the side the present is
//   CP-03  the front wheel touching a cone is a hit; riding past with daylight isn't
//   CP-04  the bar at the top says how much road is left, and counts down
//
// Headless renders slowly, so the bike is placed rather than ridden.
import { startHarness, sleep } from './lib/smoke-harness.mjs';

const h = await startHarness({ port: 8987, outDir: 'tandemonium-cone-prompt' });
const { check } = h;

for (const [name, viewport] of Object.entries({
  tv: { width: 1920, height: 1080 },
  laptop: { width: 1280, height: 720 },
  phone: { width: 390, height: 844, isMobile: true, hasTouch: true },
  landscape: { width: 844, height: 390, isMobile: true, hasTouch: true },
})) {
  console.log(name);
  const page = await h.gamePage({ viewport });
  await page.waitForFunction(() => !!window._game?.lobby, { timeout: 60000 });
  await page.evaluate(async () => {
    const g = window._game;
    document.getElementById('tap-to-start')?.click();
    document.getElementById('btn-solo').click();
  });
  await page.waitForFunction(() => document.getElementById('tutorial-intro')?.open, { timeout: 20000 }).catch(() => {});
  await page.evaluate(() => document.getElementById('btn-tutorial-intro-start').click());
  await page.waitForFunction(() => window._game.state === 'playing' || document.querySelector('#btn-tilt-skip, #btn-calib-skip'), { timeout: 120000 }).catch(() => {});
  const state = await page.evaluate(() => window._game.state);
  check(state === 'playing', `${name}: the tutorial runs`, state);

  /** Put the bike on the road at `d` metres, `lat` across, and let the camera and the prompt catch up. */
  const at = async (d, lat = 0) => {
    await page.evaluate((d, lat) => {
      const g = window._game, b = g.bike;
      g._tutTargetPhase = 2; g._tutorialPhase = 2;
      clearInterval(window.__hold);
      const put = () => {
        const p = g.world.roadPath.getPointAtDistance(d);
        b.distanceTraveled = d; b.roadD = d; b.heading = p.heading; b.speed = 0; b.lean = 0; b._lateralOffset = lat;
        b.position.x = p.x + Math.cos(p.heading) * lat; b.position.z = p.z - Math.sin(p.heading) * lat; b.position.y = p.y;
      };
      put(); window.__hold = setInterval(put, 5);
      if (g.chaseCamera) g.chaseCamera.initialized = false;
    }, d, lat);
    await sleep(2500);
  };
  const read = () => page.evaluate(() => {
    const g = window._game, el = document.getElementById('coaching-dodge-arrow'), r = el.getBoundingClientRect();
    const next = g.obstacleManager._items.filter((i) => !i._hidden && i.absoluteD > g.bike.distanceTraveled + 1).sort((a, b) => a.absoluteD - b.absoluteD)[0];
    const mid = g.world.roadPath.getPointAtDistance(next.roadD);   // the side is measured on screen, not read from the offset
    const v = g.bike.position.clone().set(next._worldX, next._worldY + 1, next._worldZ).project(g.camera);
    const px = (o) => g.bike.position.clone().set(mid.x + Math.cos(mid.heading) * o, mid.y, mid.z - Math.sin(mid.heading) * o).project(g.camera).x;
    const img = el.querySelector('img');
    return { icon: !!img && img.naturalWidth > 0, counts: px(-Math.sign(next.lateralOffset)) > px(0) ? 'right' : 'left',   // ObstacleManager: a pass counts on the other side of the road from the cone
      on: el.classList.contains('visible'), text: el.innerText.trim(), l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom),
      cone: [Math.round((v.x * .5 + .5) * innerWidth), Math.round((.5 - v.y * .5) * innerHeight)], side: v.x > g.bike.position.clone().set(mid.x, next._worldY + 1, mid.z).project(g.camera).x ? 'right' : 'left', w: innerWidth, h: innerHeight,
      left: document.getElementById('progress-left').textContent, bar: getComputedStyle(document.getElementById('progress-bar-wrap')).display,
      lr: document.getElementById('progress-left').getBoundingClientRect().right };
  });

  // the present's marker is on the present's own side
  await page.evaluate(() => { for (const c of window._game.collectibleManager._items) c.collected = c.absoluteD !== 120; });
  await at(109);
  const m = await page.evaluate(() => {
    const g = window._game, c = g.collectibleManager._items.find((i) => i.absoluteD === 120), p = g.world.roadPath.getPointAtDistance(120), el = document.getElementById('coaching-collect-indicator');
    const x = (o) => g.bike.position.clone().set(p.x + Math.cos(p.heading) * o, p.y, p.z - Math.sin(p.heading) * o).project(g.camera).x;
    return { on: el.classList.contains('visible'), marker: el.classList.contains('collect-right') ? 'right' : 'left', present: x(c.lateralOffset) > x(0) ? 'right' : 'left' };
  });
  check(m.on && m.marker === m.present, `CP-05 ${name}: the present's marker is on the side the present is`, m);

  for (const d of [103, 119]) {
    await at(d);
    const s = await read();
    await h.shot(page, `${name}-${s.side}-cone`);
    const go = s.side === 'right' ? 'left' : 'right';
    check(s.on && new RegExp(`(Steer|Tilt) ${go}\\s+around the cone`).test(s.text) && s.icon, `CP-01 ${name}: a cone on the ${s.side} of the screen: go ${go}, in words, with the cone's picture`, s);
    check(s.counts === go, `CP-02 ${name}: and that is the side the tutorial counts as right`, s.counts);
    const beside = go === 'right' ? s.l > s.cone[0] && s.l - s.cone[0] < s.w * 0.2 : s.r < s.cone[0] && s.cone[0] - s.r < s.w * 0.2;
    // (a phone on its side, stopped: the instruction line covers the cone itself, so the words sit under that line)
    check(s.l >= 0 && s.r <= s.w && beside && (name === 'landscape' || Math.abs((s.t + s.b) / 2 - s.cone[1]) < s.h * 0.15), `CP-01 ${name}: beside its cone, on the ${go}, on screen`, s);
    check(s.bar === 'block' && s.left === (d === 103 ? '50 m left' : '40 m left') && s.lr <= s.w, `CP-04 ${name}: the bar counts the road left down`, { left: s.left, right: s.lr });
  }
  if (name === 'tv') {
    const hit = await page.evaluate(() => {
      const g = window._game, b = g.bike, m = g.obstacleManager;
      clearInterval(window.__hold);
      const c = m._items.find((i) => !i._hidden && i.absoluteD === 127);
      const p = g.world.roadPath.getPointAtDistance(127);
      const tryAt = (back, side) => m.checkCollision({ heading: p.heading, contactLength: b.contactLength,
        position: { x: c._worldX - Math.sin(p.heading) * back + Math.cos(p.heading) * side, z: c._worldZ - Math.cos(p.heading) * back - Math.sin(p.heading) * side } }) === c;
      return { length: b.contactLength, front: tryAt(2, 0), middle: tryAt(0, 0), beside: tryAt(0, 1.1), before: tryAt(3.6, 0) };
    });
    check(hit.front && hit.middle && !hit.beside && !hit.before, 'CP-03: the front wheel hits a cone; daylight beside it or ahead of it is a miss', hit);
  }
  await page.close();
}
await h.finish();
