// ============================================================
// SLINGSHOT RIG — the giant slingshot on the start line
// ============================================================
//
// Two wooden Y-forks straddle the road at SLING_POST_D. Two rubber bands run
// from the fork tips to a leather pouch behind the bike's rear wheel. As the
// player drags, the bike (and the pouch) is drawn back and aside, the bands
// stretch, and a guide on the road shows where it will fly; on release the
// pouch whips forward past the fork and wobbles to rest while the bike flies.

import * as THREE from 'three';
import { SLING_POST_D, aimPose } from './slingshot.js';

const POST_LATERAL = 3.1;      // just off the 2.5 m half-width road
const POST_HEIGHT = 1.4;       // trunk height; the fork tips sit above it
const FORK_RISE = 0.9;
const BAND_Y = 0.75;           // pouch height: the bike's rear hub, roughly
const REAR_OFFSET = 2.3;       // bike centre → just behind its rear wheel
const WOOD = 0x8a5a2b;
const BAND = 0xc0392b;
const LEATHER = 0x5a3a1e;
const GRIP_APART = 0.32;       // #937 · two players' handles move this far apart when they would overlap

const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();

export class SlingshotRig {
  /** @param {string[]|null} [duoColors]  #937 · two players: a whole band each, in these colours */
  constructor(scene, roadPath, duoColors = null) {
    this.scene = scene;
    this.roadPath = roadPath;
    this.group = new THREE.Group();
    this._disposables = [];
    this._released = false;
    this._releaseT = 0;
    this._releaseFrom = new THREE.Vector3();

    const pt = roadPath.getPointAtDistance(SLING_POST_D);
    this._fwd = new THREE.Vector3(Math.sin(pt.heading), 0, Math.cos(pt.heading));
    const right = new THREE.Vector3(Math.cos(pt.heading), 0, -Math.sin(pt.heading));
    this._center = new THREE.Vector3(pt.x, pt.y, pt.z);
    this._ridersRight = right.clone().negate();   // (`right` above points to the left of somebody riding forward)

    const wood = this._mat(new THREE.MeshLambertMaterial({ color: WOOD }));
    const trunkGeo = this._geo(new THREE.CylinderGeometry(0.16, 0.22, POST_HEIGHT, 10));
    const prongGeo = this._geo(new THREE.CylinderGeometry(0.1, 0.14, FORK_RISE * 1.15, 8));

    // Fork tips, where the bands attach (world space).
    this.tips = [];
    for (const side of [-1, 1]) {
      const base = this._center.clone().addScaledVector(right, side * POST_LATERAL);
      const trunk = new THREE.Mesh(trunkGeo, wood);
      trunk.position.copy(base).add(new THREE.Vector3(0, POST_HEIGHT / 2, 0));
      this.group.add(trunk);
      // The Y: two prongs leaning out along the road, so the bands pass between.
      for (const lean of [-1, 1]) {
        const prong = new THREE.Mesh(prongGeo, wood);
        const tip = base.clone().add(new THREE.Vector3(0, POST_HEIGHT + FORK_RISE, 0)).addScaledVector(this._fwd, lean * 0.35);
        const root = base.clone().add(new THREE.Vector3(0, POST_HEIGHT, 0));
        this._placeBetween(prong, root, tip);
        this.group.add(prong);
      }
      this.tips.push(base.clone().add(new THREE.Vector3(0, POST_HEIGHT + FORK_RISE * 0.55, 0)));
    }

    const bandMat = this._mat(new THREE.MeshLambertMaterial({ color: BAND }));
    this._bandMat = bandMat;
    this._bandCold = new THREE.Color(BAND);
    this._bandHot = new THREE.Color(0xff9f1a);     // stretched rubber runs hot
    const bandGeo = this._geo(new THREE.CylinderGeometry(0.06, 0.06, 1, 6));
    this.bands = this.tips.map(() => {
      const m = new THREE.Mesh(bandGeo, bandMat);
      this.group.add(m);
      return m;
    });
    this.pouch = new THREE.Mesh(
      this._geo(new THREE.BoxGeometry(0.9, 0.35, 0.25)),
      this._mat(new THREE.MeshLambertMaterial({ color: LEATHER }))
    );
    this.pouch.rotation.y = pt.heading;
    this.group.add(this.pouch);

    // "Grab me": a ring that pulses around the pouch until the first pull.
    const ringGeo = this._geo(new THREE.RingGeometry(0.75, 0.95, 32));
    ringGeo.rotateX(-Math.PI / 2);
    this.grabRing = new THREE.Mesh(ringGeo, this._mat(new THREE.MeshBasicMaterial({
      color: 0xffd23f, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide,
    })));
    this.group.add(this.grabRing);
    this._t = 0;

    this._pouchRest = this._center.clone().add(new THREE.Vector3(0, BAND_Y, 0));
    this.duo = duoColors ? duoColors.map((c, i) => this._makeDuoBand(c, i, bandGeo)) : null;
    // The players' own bands stand in for the red one, and their cords hold the bike by its rear wheel: no
    // pouch (drawn back between two cords, the leather read as a brown box; Pete, 2027-01-01).
    if (this.duo) for (const m of [...this.bands, this.pouch]) m.visible = false;
    this._setPouch(this._pouchRest);
    if (this.duo) this.holdDuo([{ pull: 0, side: 0 }, { pull: 0, side: 0 }]);

    // Aim guide: a flat strip on the road ahead of the bike, longer with more pull.
    const guideGeo = this._geo(new THREE.PlaneGeometry(0.35, 1));
    guideGeo.rotateX(-Math.PI / 2);        // lie flat; length runs along local Z
    guideGeo.translate(0, 0, 0.5);         // grow forward from its origin
    this.guide = new THREE.Mesh(guideGeo, this._mat(new THREE.MeshBasicMaterial({
      color: 0xffd23f, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide,
    })));
    this.guide.visible = false;
    this.group.add(this.guide);
    // …and its continuation past the road edge, in red: that line ends in grass.
    this.guideOff = new THREE.Mesh(guideGeo, this._mat(new THREE.MeshBasicMaterial({
      color: 0xff4a3c, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide,
    })));
    this.guideOff.visible = false;
    this.group.add(this.guideOff);
    scene.add(this.group);
  }

  /**
   * While aiming: the pouch sits behind the bike's rear wheel along the bike's
   * own heading, and the guide points where it will fly.
   */
  hold(bike, pull = 0, preview = null) {
    this._released = false;
    const fwd = new THREE.Vector3(Math.sin(bike.heading), 0, Math.cos(bike.heading));
    const p = bike.position.clone().addScaledVector(fwd, -REAR_OFFSET);
    p.y = bike.position.y + BAND_Y;
    this._setPouch(p);
    this.pouch.rotation.y = bike.heading;

    // The preview: where this pull and aim send the bike. `length` is how far
    // to draw (metres ahead of the bike's nose), `exitAt` where the straight
    // line leaves the road; past it the strip turns red.
    const show = pull > 0.02;
    const nose = REAR_OFFSET + 0.2;
    const length = preview ? preview.length : 3 + 22 * pull;
    const exitAt = preview && Number.isFinite(preview.exitAt) ? Math.max(0, preview.exitAt - nose) : Infinity;
    const onRoad = Math.min(length, exitAt);
    this.guide.visible = show && onRoad > 0.05;
    this.guideOff.visible = show && length > exitAt;
    for (const [strip, from, len] of [[this.guide, 0, onRoad], [this.guideOff, exitAt, length - exitAt]]) {
      if (!strip.visible) continue;
      strip.position.copy(bike.position).addScaledVector(fwd, nose + from);
      strip.position.y = bike.position.y + 0.06;
      strip.rotation.y = bike.heading;
      strip.scale.z = Math.max(0.05, len);
    }
  }

  /**
   * #937 · one player's band: fork to handle to fork, a handle (a ball) where they hold it, and a cord from
   * the handle to the bike's rear wheel, which hangs between the two.
   */
  _makeDuoBand(color, i, bandGeo) {
    const mat = this._mat(new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.25 }));
    const mesh = (geo) => { const m = new THREE.Mesh(geo, mat); this.group.add(m); return m; };
    return {
      mat, off: (i ? 1 : -1) * GRIP_APART, at: this._pouchRest.clone(), from: this._pouchRest.clone(),
      halves: this.tips.map(() => mesh(bandGeo)),
      grip: mesh(this._geo(new THREE.SphereGeometry(0.2, 14, 10))),
      cord: mesh(this._geo(new THREE.CylinderGeometry(0.03, 0.03, 1, 5))),
      rise: i ? -0.12 : 0.12,      // equal pulls: one band just above the other, both in sight
    };
  }

  /** Where a player's handle is at this pull and aim: where the pouch would be if they played alone. */
  _gripAt(aim, out) {
    const p = aimPose(aim.pull, aim.side);
    return out.copy(this._center)
      .addScaledVector(this._fwd, p.d - SLING_POST_D - REAR_OFFSET)
      .addScaledVector(this._ridersRight, p.lateral);
  }

  /**
   * #937 · both players' bands, each at its own pull and aim. A band let go first stays where it was set, and
   * glows to say so.
   * @param {{pull: number, side: number}[]} aims @param {boolean[]} [released]
   */
  holdDuo(aims, released = [false, false]) {
    if (!this.duo) return;
    this.duo.forEach((b, i) => this._gripAt(aims[i], b.at));
    // Only handles that would overlap are moved apart. (Always moving them gave each player a longer reach
    // to their own side than to the other.)
    const near = Math.max(0, 1 - this.duo[0].at.distanceTo(this.duo[1].at) / (2 * GRIP_APART));
    this.duo.forEach((b, i) => {
      b.apart = b.off * near;
      b.at.y += BAND_Y + b.rise;
      b.at.addScaledVector(this._ridersRight, b.apart);
      b.mat.emissiveIntensity = released[i] ? 0.9 : 0.25;
      this._placeDuo(b);
    });
  }

  _placeDuo(b) {
    b.grip.position.copy(b.at);
    this.tips.forEach((tip, k) => {
      const t = (this._tipV || (this._tipV = new THREE.Vector3())).copy(tip);
      t.y += b.rise;
      this._placeBetween(b.halves[k], t, b.at);
    });
    this._placeBetween(b.cord, b.at, this.pouch.position);
  }

  /**
   * The aim camera: on the road's centre line behind the slingshot, pitched
   * down at it, so both forks, the pouch and the bike's full sideways travel
   * fit a portrait phone (horizontal half-FOV ≈ 18°; forks at ±3.1 m are
   * ≈ 14.5° off-axis from 12 m back).
   */
  cameraPose(aspect = 0.5) {
    const pos = this._center.clone().addScaledVector(this._fwd, -12);
    pos.y += 4.5;
    if (aspect <= 1) {
      const look = this._center.clone().addScaledVector(this._fwd, 11);
      look.y += 0.5;
      return { pos, look, fov: null };           // portrait: the game's own FOV fits
    }
    // Landscape: the stock vertical FOV makes the horizontal view ~113° wide
    // and the slingshot a speck. Frame ±0.4 m per metre of depth across the
    // screen instead (the forks fill ~70% of the width), and aim lower so the
    // pouch at full pull stays in the shorter vertical view.
    const look = this._center.clone().addScaledVector(this._fwd, 4);
    look.y += 0.5;
    const fov = 2 * Math.atan(0.4 / aspect) * 180 / Math.PI;
    return { pos, look, fov };
  }

  /** Per aim frame: the grab ring pulses while the bands are slack. */
  tickAim(dt, pull) {
    this._t += dt;
    const idle = pull <= 0.001;
    this.grabRing.visible = idle;
    if (idle) {
      const k = 0.5 + 0.5 * Math.sin(this._t * 4);
      this.grabRing.position.copy(this.pouch.position);
      this.grabRing.position.y -= 0.7;
      this.grabRing.scale.setScalar(1 + 0.25 * k);
      this.grabRing.material.opacity = 0.35 + 0.5 * (1 - k);
    }
  }

  /** Let go: the pouch springs forward from where it was held. */
  release() {
    this._released = true;
    this._releaseT = 0;
    this._releaseFrom.copy(this.pouch.position);
    if (this.duo) for (const b of this.duo) b.from.copy(b.at);
    this.guide.visible = false;
    this.guideOff.visible = false;
    this.grabRing.visible = false;
  }

  /** Back to slack, ready for the next pull. */
  reset() {
    this._released = false;
    this.guide.visible = false;
    this.guideOff.visible = false;
    this._setPouch(this._pouchRest);
  }

  /** Per frame after release: a damped overshoot past the fork, then rest. */
  update(dt) {
    if (!this._released) return;
    this._releaseT += dt;
    const t = this._releaseT;
    // 1 → overshoots negative → settles at 0, in about a second.
    const k = Math.exp(-4.5 * t) * Math.cos(14 * t);
    const p = this._pouchRest.clone().lerp(this._releaseFrom, k);
    this._setPouch(p);
    if (this.duo) {
      for (const b of this.duo) {
        b.at.copy(this._pouchRest).addScaledVector(this._ridersRight, b.off);
        b.at.y += b.rise;
        b.at.lerp(b.from, t > 1.5 ? 0 : k);
        b.mat.emissiveIntensity = 0.25;
        this._placeDuo(b);
      }
    }
    if (t > 1.5) { this._released = false; this._setPouch(this._pouchRest); }
  }

  dispose() {
    this.scene.remove(this.group);
    for (const d of this._disposables) d.dispose();
    this._disposables = [];
  }

  _setPouch(p) {
    this.pouch.position.copy(p);
    this.tips.forEach((tip, i) => {
      const band = this.bands[i];
      this._placeBetween(band, tip, p);
      // Rubber thins as it stretches (volume-ish: radius ∝ 1/√stretch) …
      const rest = this._restBandLen || (this._restBandLen = tip.distanceTo(this._pouchRest || p));
      const thin = Math.max(0.45, Math.min(1, Math.sqrt(rest / Math.max(0.01, tip.distanceTo(p)))));
      band.scale.x = band.scale.z = thin;
    });
    // … and runs hotter the harder it is drawn.
    if (this._bandMat && this._restBandLen) {
      const stretch = Math.min(1, Math.max(0, (this.tips[0].distanceTo(p) / this._restBandLen - 1) / 0.6));
      this._bandMat.color.copy(this._bandCold).lerp(this._bandHot, stretch);
    }
  }

  /** Stretch a unit-height, Y-aligned cylinder between two points. */
  _placeBetween(mesh, a, b) {
    _dir.subVectors(b, a);
    const len = _dir.length() || 0.001;
    mesh.position.copy(a).addScaledVector(_dir, 0.5);
    mesh.quaternion.setFromUnitVectors(_up, _dir.divideScalar(len));
    const h = mesh.geometry.parameters.height || 1;
    mesh.scale.set(1, len / h, 1);
  }

  _geo(g) { this._disposables.push(g); return g; }
  _mat(m) { this._disposables.push(m); return m; }
}
