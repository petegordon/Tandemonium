// ============================================================
// STYLIZED PALETTE (#913) — the Illustrated Map Tourist look: material colours and the time of day
//
// Colours were measured from openly licensed 2015–2024 photos of downtown Columbus, then softened by
// one rule into Tandemonium's light (in OKLCH: L' = L^0.58, chroma × 0.68, the sky further still),
// calibrated so real Columbus lawn and sky land on the game's own grass and sky. The board with every
// source photo: https://claude.ai/artifact/HPY1PJpQxxvGFFZBbk5e4f
//
// Pete, 2026-12-24: autumn; a blue river; several times of day, later a timelapse.
//
// These are BASE colours for materials. The time of day is not paint: skyAt(hour) gives the sun,
// the sky, the fog and a night factor, and the city's lights do the rest.
//
// Pure: no three, no DOM. Colours are 0xRRGGBB numbers.
// ============================================================

/** Downtown Columbus, game colours (the photo colour each came from is in the comment). */
export const COLUMBUS = Object.freeze({
  // ground
  ground: 0xd9d3c8,          // sidewalk / lot concrete between everything (light pavers, a step down)
  lawn: 0x8ba976,            // #4a6b30 Bicentennial, Genoa Park, the Mile's lawns
  lawnShade: 0x6b7862,       // #2a371f
  pitch: 0x7fa36c,           // ball fields, a touch greener than lawn
  woods: 0x7d8c63,           // wooded banks, under the canopy
  riverbank: 0xa3a888,       // #757b4d meadow planting on the greenway banks
  water: 0xa7b6c8,           // #748eae the Scioto on a clear day (Pete: blue)
  // paving
  trail: 0xe3e2df,           // #d1cfca THE riding surface
  trailEdge: 0xa5a3a0,       // #787570
  path: 0xdcd1c7,            // #c5b5a7 footways, plazas
  promenade: 0xe7b0a8,       // #d08379 Scioto Mile brick (pedestrian areas)
  road: 0x9e9d9f,            // #949295 kept darker than the trail so the trail reads
  roadMajor: 0x939295,       // big roads a shade darker again
  rail: 0x8f8a86,
  bridge: 0xc9c2b2,          // #a89e87 Discovery Bridge concrete
  bridgeArch: 0xf4f7f9,      // #eef2f5 Main Street Bridge white
  // buildings
  limestone: 0xe3d9ca,       // #d0c1ab LeVeque, civic stone
  statehouse: 0xd0c9c4,      // #a09690
  officeWhite: 0xeeedea,     // #e2e0dc white precast towers
  brick: 0xe1b8a6,           // #c99076 Arena District / warehouse brick
  brickDark: 0xa68677,       // #7a4f3a older brick
  brownTower: 0xb6a29d,      // #8e736c
  glass: 0x7a8790,           // #42545f
  greenCrown: 0x729491,      // #2f635f
  concreteWhite: 0xf1f1f1,   // #dcdcdd Veterans Memorial
  cosiPanels: 0xdad6d4,      // #c2bcba
  house: 0xe6d7c3,           // small houses: limestone, a little warmer
  roofDark: 0x8c8a8f,        // flat roofs read darker from above
  // trees (autumn)
  treeGreen: 0x949f6c,       // #626f1e
  treeGold: 0xc7b28c,        // #a5874e honey locust / ginkgo
  treeRed: 0xb4796e,         // #8a3a2e red maple
  treeOrange: 0xc99a74,      // between the two
  trunk: 0x6f6259,
  iron: 0x616160,            // #2c2d2a railings, lamp posts
  lampGlow: 0xffd9a0,
});

/** Building wall colours by kind: towers lean stone and glass, low blocks lean brick. */
export const TOWER_WALLS = Object.freeze([COLUMBUS.limestone, COLUMBUS.officeWhite, COLUMBUS.brownTower, COLUMBUS.glass, COLUMBUS.statehouse, COLUMBUS.officeWhite]);
export const MIDRISE_WALLS = Object.freeze([COLUMBUS.brick, COLUMBUS.limestone, COLUMBUS.brickDark, COLUMBUS.officeWhite, COLUMBUS.brick]);
export const HOUSE_WALLS = Object.freeze([COLUMBUS.house, COLUMBUS.brick, COLUMBUS.house, COLUMBUS.brickDark, 0xd9cbb8, 0xcfd3d6]);
export const AUTUMN_CROWNS = Object.freeze([COLUMBUS.treeRed, COLUMBUS.treeGold, COLUMBUS.treeOrange, COLUMBUS.treeGreen, COLUMBUS.treeGold, COLUMBUS.treeRed]);

/** Named landmarks get their own stone (matched on the OSM name, case ignored). */
export const LANDMARKS = Object.freeze([
  { match: /leveque tower/i, wall: COLUMBUS.limestone },
  { match: /statehouse/i, wall: COLUMBUS.statehouse },
  { match: /veterans memorial/i, wall: COLUMBUS.concreteWhite },
  { match: /^cosi$/i, wall: COLUMBUS.cosiPanels },
  { match: /rhodes state office/i, wall: COLUMBUS.officeWhite },
  { match: /supreme court/i, wall: COLUMBUS.limestone },
  { match: /huntington center/i, wall: COLUMBUS.statehouse, crown: COLUMBUS.greenCrown },
  { match: /riffe/i, wall: COLUMBUS.brownTower },
]);

// ── time of day ───────────────────────────────────────────────────────────────

/**
 * Keyframes through a day. hour 0–24; sunElev in degrees (negative = below the horizon); night 0–1
 * turns on the windows and lamps. Colours are interpolated between neighbouring keys.
 */
export const DAY_KEYS = Object.freeze([
  { hour: 0,    sunElev: -40, sun: 0x2b3555, sunI: 0.0,  sky: 0x26324d, hemiG: 0x1e2430, hemiI: 0.55, zenith: 0x0f1626, horizon: 0x2a3550, fog: 0x232c42, night: 1 },
  { hour: 5,    sunElev: -12, sun: 0x3a4466, sunI: 0.0,  sky: 0x3a4766, hemiG: 0x262a35, hemiI: 0.6,  zenith: 0x1c2640, horizon: 0x4a5577, fog: 0x3b4560, night: 0.9 },
  { hour: 6.5,  sunElev: 2,   sun: 0xffb37a, sunI: 0.7,  sky: 0xb7a6b8, hemiG: 0x6d6660, hemiI: 0.9,  zenith: 0x7d8fb5, horizon: 0xf2c3a0, fog: 0xd9c0b2, night: 0.35 },
  { hour: 8,    sunElev: 18,  sun: 0xffe2b8, sunI: 1.2,  sky: 0xc4d3e6, hemiG: 0x8f9a80, hemiI: 1.25, zenith: 0x9cb8d8, horizon: 0xe6e3df, fog: 0xdfe3e6, night: 0 },
  { hour: 12.5, sunElev: 55,  sun: 0xfff6e6, sunI: 1.45, sky: 0xd6e3f0, hemiG: 0x9aa58a, hemiI: 1.4,  zenith: 0x9cb8d8, horizon: 0xdbe7ef, fog: 0xdbe5ec, night: 0 },
  { hour: 16.5, sunElev: 25,  sun: 0xffe7c4, sunI: 1.3,  sky: 0xcfdbe8, hemiG: 0x98a084, hemiI: 1.3,  zenith: 0x98b4d4, horizon: 0xe4e4e2, fog: 0xdde2e6, night: 0 },
  { hour: 18.5, sunElev: 5,   sun: 0xfac37f, sunI: 1.0,  sky: 0xd8b9a6, hemiG: 0x7d6f62, hemiI: 1.0,  zenith: 0x8a9cc0, horizon: 0xf6c99a, fog: 0xe8cdb8, night: 0.15 },
  { hour: 19.75, sunElev: -4, sun: 0xd98a6a, sunI: 0.25, sky: 0x6f6a8c, hemiG: 0x3f3a44, hemiI: 0.75, zenith: 0x3a4670, horizon: 0xc98f86, fog: 0x7d6f80, night: 0.7 },
  { hour: 21,   sunElev: -18, sun: 0x3a4466, sunI: 0.0,  sky: 0x2e3a58, hemiG: 0x20242f, hemiI: 0.6,  zenith: 0x141c30, horizon: 0x34405e, fog: 0x2a3350, night: 1 },
  { hour: 24,   sunElev: -40, sun: 0x2b3555, sunI: 0.0,  sky: 0x26324d, hemiG: 0x1e2430, hemiI: 0.55, zenith: 0x0f1626, horizon: 0x2a3550, fog: 0x232c42, night: 1 },
]);

/** Named times a ride can start at (phase 2 puts them in the ride UI). */
export const TIME_PRESETS = Object.freeze({ dawn: 6.6, morning: 9, noon: 12.5, afternoon: 16, golden: 18.4, dusk: 19.8, night: 22 });

/** The default: a clear autumn afternoon. */
export const DEFAULT_HOUR = TIME_PRESETS.afternoon;

const lerp = (a, b, t) => a + (b - a) * t;
/** Blend two 0xRRGGBB colours. */
export function mixColor(a, b, t) {
  const r = Math.round(lerp((a >> 16) & 255, (b >> 16) & 255, t));
  const g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, t));
  const bl = Math.round(lerp(a & 255, b & 255, t));
  return (r << 16) | (g << 8) | bl;
}

/** Wrap any number of hours into [0, 24). */
export function wrapHour(h) {
  const x = Number(h);
  if (!Number.isFinite(x)) return DEFAULT_HOUR;
  return ((x % 24) + 24) % 24;
}

/**
 * The light and sky at an hour: everything the city needs to look like that time.
 * sunAzimuth is degrees clockwise from north (east in the morning, west in the evening).
 * @param {number} hour
 */
export function skyAt(hour) {
  const h = wrapHour(hour);
  let i = 0;
  while (i < DAY_KEYS.length - 2 && DAY_KEYS[i + 1].hour <= h) i++;
  const a = DAY_KEYS[i], b = DAY_KEYS[i + 1];
  const t = b.hour > a.hour ? (h - a.hour) / (b.hour - a.hour) : 0;
  const out = { hour: h };
  for (const k of ['sun', 'sky', 'hemiG', 'zenith', 'horizon', 'fog']) out[k] = mixColor(a[k], b[k], t);
  for (const k of ['sunElev', 'sunI', 'hemiI', 'night']) out[k] = lerp(a[k], b[k], t);
  // the sun walks from east (90°) at 6:00 through south (180°) at noon to west (270°) at 18:00
  out.sunAzimuth = 90 + (h - 6) * 15;
  return out;
}

/** A timelapse: the hour `seconds` into one that runs `hoursPerSecond`, forward or back. */
export function timelapseHour(startHour, seconds, hoursPerSecond) {
  return wrapHour(startHour + seconds * hoursPerSecond);
}
