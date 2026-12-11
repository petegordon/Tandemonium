// ============================================================
// steam-input — is Steam Input holding a controller we could read ourselves?
// ============================================================
//
// Under Steam a controller reaches the page one of two ways (docs/controller-units.md,
// F2/F3): over WebHID, where our driver reads its motion sensors, or as Steam's
// virtual XInput pad ("Xbox 360 Controller (XInput STANDARD GAMEPAD)"), which
// has no motion sensors and no real name. A DualSense or Switch Pro that only
// arrives the second way has lost its gyro: Steam Input is holding it.
//
// This module turns what an app can see (Steam's XInput slot map, the
// manager's controllers, what Steam put in the process environment) into one
// plain report an app can show, log or copy. It is pure: core never talks to
// Steam. The lab's "Steam Input check" window and the game's sheet both render
// the same report.
//
// What the app can do about a held controller is limited: Steam has no call
// that lets a running game switch Steam Input off. The choices are the game's
// Steamworks settings (per app id, per controller type) and the player's own
// setting for the game, which the app can open (`steamControllerSettingsUrl`).
// ============================================================

import { steamTypeFamily, isUnknownSteamType, isXInputPadId, isSteamControllerEntry, steamTypeLosesGyroWhenHeld, steamHeldIdentity } from './units.js';

export { steamTypeLosesGyroWhenHeld, steamHeldIdentity };

/** ESteamInputType, as Steam reports it (the app passes the enum as a number or numeric string). */
export const STEAM_INPUT_TYPE_NAMES = Object.freeze({
  0: 'Unknown',
  1: 'Steam Controller',
  2: 'Xbox 360',
  3: 'Xbox One',
  4: 'Generic gamepad',
  5: 'PlayStation 4',
  6: 'Apple MFi',
  7: 'Android',
  8: 'Switch Joy-Con pair',
  9: 'Switch Joy-Con',
  10: 'Switch Pro',
  11: 'Mobile touch',
  12: 'PlayStation 3',
  13: 'PlayStation 5',
  14: 'Steam Controller',   // Steam Deck / 2026 Steam Controller
});

function typeNumber(type) {
  const t = String(type ?? '').trim().replace(/^k_ESteamInputType_/i, '');
  return /^\d+$/.test(t) ? Number(t) : null;
}

/** A readable name for a Steam input type ('13' → 'PlayStation 5'). */
export function steamInputTypeName(type) {
  const n = typeNumber(type);
  if (n == null) return String(type ?? '').trim() || 'Unknown';
  return STEAM_INPUT_TYPE_NAMES[n] || `Type ${n}`;
}

// `EnableConfiguratorSupport` is a bit mask Steam sets in a game's environment:
// which controller types Steam Input is switched on for in this launch. It is
// what SDL reads to know which real devices to ignore. Not in Valve's public
// docs; treat it as evidence, and the slot map as the truth.
const CONFIGURATOR_BITS = { playstation: 1, xbox: 2, generic: 4, switch: 8 };

/**
 * What Steam told the process at launch, from its environment variables.
 * @param {Record<string, string|undefined>|null|undefined} env  process.env, or the few keys below
 * @returns {{ underSteam: boolean, appId: string|null, configurator: number|null,
 *            steamInputFor: { playstation: boolean, xbox: boolean, generic: boolean, switch: boolean }|null }}
 */
export function parseSteamLaunch(env) {
  const e = env || {};
  const appId = String(e.SteamAppId || e.SteamGameId || e.STEAM_APP_ID || '').trim() || null;
  const raw = e.EnableConfiguratorSupport;
  const mask = raw != null && /^\d+$/.test(String(raw).trim()) ? Number(String(raw).trim()) : null;
  const steamInputFor = mask == null ? null : {
    playstation: !!(mask & CONFIGURATOR_BITS.playstation),
    xbox: !!(mask & CONFIGURATOR_BITS.xbox),
    generic: !!(mask & CONFIGURATOR_BITS.generic),
    switch: !!(mask & CONFIGURATOR_BITS.switch),
  };
  return { underSteam: !!appId || mask != null || !!e.SteamClientLaunch, appId, configurator: mask, steamInputFor };
}

/** Opens Steam's controller settings for a game (where the player turns Steam Input off for it). */
export function steamControllerSettingsUrl(appId) {
  const id = String(appId ?? '').trim();
  return /^\d+$/.test(id) ? `steam://controllerconfig/${id}` : null;
}

function familyOfController(c) {
  const e = c && c.entry;
  if (!e) return null;
  if (isSteamControllerEntry(e)) return 'steam';
  return (e.driver && e.driver.entry && e.driver.entry.protocol) || null;
}

function hasWebHidGyro(c) {
  const e = c && c.entry;
  const caps = e && e.driver && e.driver.entry && e.driver.entry.capabilities;
  return !!(caps && caps.gyro);
}

/**
 * @typedef {object} SteamInputCheck
 * @property {boolean} underSteam   the app runs under Steam (a slot map was given, or the launch says so)
 * @property {'not-steam' | 'ok' | 'steam-holds-gyro'} verdict
 * @property {string} summary       one sentence for a heading
 * @property {string[]} steps       what the player does about it (empty when nothing is wrong)
 * @property {string|null} settingsUrl  a steam:// link to the game's controller settings
 * @property {Array<{ family: string, typeName: string, count: number }>} held
 *           motion controllers Steam holds that WebHID does not read, by type
 * @property {Array<{ index: number, handle: string, type: string, typeName: string, family: string|null, losesGyro: boolean }>} slots
 * @property {Array<{ key: string, name: string, connection: string, sources: string[], steamType: string|null,
 *                    steamTypeName: string|null, gyro: 'webhid' | 'steam-layout' | 'held-by-steam' | 'none',
 *                    heldBySteam: boolean, available: boolean }>} controllers
 * @property {Array<{ index: number, id: string, xinput: boolean }>} pads
 * @property {ReturnType<typeof parseSteamLaunch>|null} launch
 */

/**
 * The Steam Input check.
 *
 * A motion controller is "held" when Steam's slot map lists more controllers
 * of its family than WebHID reads. That count needs no press and no pad-to-slot
 * match, so it is known at launch (Chromium shows a pad only after its first
 * press; Steam's map lists it at once).
 *
 * @param {object} o
 * @param {Array<{index:number, handle:string|number, type:string|number}>|null} [o.steamMap]
 *        Steam's XInput slot map (null: not under Steam, or Steam Input not started)
 * @param {any[]} [o.controllers]  mgr.allControllers()
 * @param {any[]} [o.pads]         navigator.getGamepads()
 * @param {ReturnType<typeof parseSteamLaunch>|null} [o.launch]
 * @param {string} [o.appName]     the game's name in the steps
 * @returns {SteamInputCheck}
 */
export function steamInputCheck({ steamMap = null, controllers = [], pads = [], launch = null, appName = 'this game' } = {}) {
  const map = Array.isArray(steamMap) ? steamMap : [];
  const underSteam = Array.isArray(steamMap) || !!(launch && launch.underSteam);

  const slots = map.map((s) => ({
    index: Number(s.index), handle: String(s.handle), type: String(s.type),
    typeName: steamInputTypeName(s.type), family: steamTypeFamily(s.type),
    losesGyro: steamTypeLosesGyroWhenHeld(s.type),
  })).sort((a, b) => a.index - b.index);

  const rows = (controllers || []).filter((c) => c && c.kind !== 'phone').map((c) => {
    const slot = c.steamSlot || null;
    const heldBySteam = !c.entry && !!slot && steamTypeLosesGyroWhenHeld(slot.type);
    /** @type {'webhid' | 'steam-layout' | 'held-by-steam' | 'none'} */
    let gyro = 'none';
    if (hasWebHidGyro(c)) gyro = 'webhid';
    else if (heldBySteam) gyro = 'held-by-steam';
    else if (!c.entry && slot && (steamTypeFamily(slot.type) === 'steam' || isUnknownSteamType(slot.type))) gyro = 'steam-layout';
    return {
      key: String(c.key), name: (c.identity && c.identity.name) || 'Controller',
      connection: String(c.connection || ''), sources: (c.sources || []).map((s) => s.kind),
      steamType: slot ? String(slot.type) : null, steamTypeName: slot ? steamInputTypeName(slot.type) : null,
      gyro, heldBySteam, available: c.available !== false,
    };
  });

  // Held = Steam lists more of a motion family than WebHID reads.
  const webhidCount = {};
  for (const c of controllers || []) {
    const fam = familyOfController(c);
    if (fam && c.available !== false) webhidCount[fam] = (webhidCount[fam] || 0) + 1;
  }
  const byType = new Map();
  for (const s of slots) {
    if (!s.losesGyro) continue;
    const k = s.family + '|' + s.typeName;
    byType.set(k, { family: /** @type {string} */ (s.family), typeName: s.typeName, count: ((byType.get(k) || {}).count || 0) + 1 });
  }
  const spare = { ...webhidCount };
  const held = [];
  for (const h of byType.values()) {
    const read = Math.min(h.count, spare[h.family] || 0);
    spare[h.family] = (spare[h.family] || 0) - read;
    if (h.count - read > 0) held.push({ family: h.family, typeName: h.typeName, count: h.count - read });
  }

  const appId = launch && launch.appId;
  /** @type {'not-steam' | 'ok' | 'steam-holds-gyro'} */
  const verdict = !underSteam ? 'not-steam' : held.length ? 'steam-holds-gyro' : 'ok';
  let summary;
  let steps = [];
  if (verdict === 'not-steam') summary = 'Not running under Steam: Steam Input is not involved.';
  else if (verdict === 'ok') summary = slots.length ? 'Steam Input is not holding any controller that could steer by tilting.' : 'Steam sees no controllers.';
  else {
    const what = held.map((h) => (h.count > 1 ? `${h.count} ${h.typeName} controllers` : `a ${h.typeName} controller`)).join(' and ');
    summary = `Steam Input is holding ${what}. It plays as a plain gamepad: no tilt steering.`;
    steps = [
      `In Steam, open ${appName}'s controller settings.`,
      'Turn off "Use Steam Input Translation" at the top.',
      `If tilt steering does not come on, close ${appName} and start it again.`,
    ];
  }

  return {
    underSteam, verdict, summary, steps,
    settingsUrl: steamControllerSettingsUrl(appId),
    held, slots, controllers: rows,
    pads: Array.from(pads || []).filter(Boolean).map((p) => ({ index: p.index, id: String(p.id || ''), xinput: isXInputPadId(p.id) })),
    launch: launch || null,
  };
}

/** The report as plain text, for a log line or the clipboard. */
export function steamInputCheckText(report) {
  const r = report;
  const lines = [`Steam Input check: ${r.verdict}`, r.summary];
  if (r.launch) {
    const f = r.launch.steamInputFor;
    lines.push(`launch: appId ${r.launch.appId || '?'}, EnableConfiguratorSupport ${r.launch.configurator ?? 'unset'}`
      + (f ? ` (PlayStation ${f.playstation ? 'on' : 'off'}, Xbox ${f.xbox ? 'on' : 'off'}, Switch ${f.switch ? 'on' : 'off'}, generic ${f.generic ? 'on' : 'off'})` : ''));
  }
  lines.push(`Steam slots: ${r.slots.map((s) => `${s.index}=${s.typeName}[${s.type}]`).join(', ') || '(none)'}`);
  for (const c of r.controllers) {
    lines.push(`controller ${c.key}: ${c.name} · ${c.connection} · sources ${c.sources.join('+') || '-'} · gyro ${c.gyro}`
      + (c.steamTypeName ? ` · Steam says ${c.steamTypeName}` : '') + (c.available ? '' : ' · unavailable'));
  }
  for (const p of r.pads) lines.push(`pad ${p.index}: ${p.id}`);
  return lines.join('\n');
}
