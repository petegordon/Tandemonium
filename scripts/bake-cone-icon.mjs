#!/usr/bin/env node
// Renders the game's own cone (js/props-3d.js) to assets/cone-icon.png, for the tutorial's cone prompt (#917).
import fs from 'node:fs';
import { startHarness } from './lib/smoke-harness.mjs';
const h = await startHarness({ port: 8978 });
const page = await h.gamePage({ viewport: { width: 400, height: 400 } });
const url = await page.evaluate(async () => {
  const THREE = await import('three');
  const { buildConeGeometry, coneMaterial, CONE } = await import('/js/props-3d.js');
  const r = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  r.setSize(192, 256, false); r.setClearColor(0, 0);
  const s = new THREE.Scene(), m = new THREE.Mesh(buildConeGeometry(), coneMaterial());
  s.add(m, new THREE.HemisphereLight(0xffffff, 0xb0a090, 2.2)); const d = new THREE.DirectionalLight(0xffffff, 1.6); d.position.set(2, 3, 4); s.add(d);
  const half = CONE.H * 0.56, c = new THREE.OrthographicCamera(-half * .75, half * .75, half, -half, 0.1, 20);
  c.position.set(0, CONE.H / 2 + 1.1, 5); c.lookAt(0, CONE.H / 2, 0);
  for (let i = 0; i < 40; i++) { r.render(s, c); await new Promise((q) => setTimeout(q, 100)); }   // its texture loads meanwhile
  return r.domElement.toDataURL('image/png');
});
fs.writeFileSync('assets/cone-icon.png', Buffer.from(url.split(',')[1], 'base64'));
console.log('assets/cone-icon.png', fs.statSync('assets/cone-icon.png').size, 'bytes');
await h.finish();
