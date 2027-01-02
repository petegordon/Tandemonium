// @ts-check
// ============================================================
// Steam Input notice — "Steam Input is holding your controller".
// ============================================================
//
// A DualSense, DualShock 4 or Switch Pro that Steam Input holds reaches the
// game only as Steam's virtual Xbox pad: no tilt steering, and until
// controller-core 0.17 the wrong name ("Xbox Wireless (BT)"). Steam has no call
// that lets a running game switch Steam Input off, so the game does the next
// best thing: it sees the held controller at launch (core's Steam Input check),
// says so once, and opens Steam's controller settings for the player.
// docs/steam-input.md has the model.
//
// The same check runs in the controller lab (its Steam Input check window).
// To see this sheet without Steam: `__steamInputNotice('held')` in DevTools.

import { steamInputCheck, steamInputCheckText, parseSteamLaunch } from '../shared/steam-input.js';

export const STEAM_INPUT_NOTICE_OFF_KEY = 'tandemonium_steam_input_notice_off';
/** How long the menu must sit idle first, so Steam's slot map has arrived (ms). */
export const STEAM_INPUT_NOTICE_SETTLE_MS = 2000;
const POLL_MS = 250;
const APP_NAME = 'Tandemonium';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[/** @type {'&'} */ (c)]));

/** A canned report, for looking at the sheet without Steam. */
export function replayedSteamInputCheck(which = 'held') {
  const launch = parseSteamLaunch({ SteamAppId: '4510250', EnableConfiguratorSupport: '1' });
  const types = which === 'two' ? ['13', '10'] : ['13'];
  return steamInputCheck({ steamMap: types.map((type, index) => ({ index, handle: String(100 + index), type })), launch, appName: APP_NAME });
}

/** The sheet's body for a report. @param {any} report @param {boolean} canOpen */
export function steamInputNoticeHtml(report, canOpen) {
  const steps = canOpen
    ? ['Press OPEN STEAM SETTINGS below.'].concat(report.steps.slice(1))
    : report.steps;
  return `<p class="si-summary">${esc(report.summary)}</p>
    <ol class="si-steps">${steps.map((/** @type {string} */ s) => `<li>${esc(s)}</li>`).join('')}</ol>
    <p class="si-foot">Steam decides this, not ${APP_NAME}. Until then the controller still plays with its stick.</p>`;
}

export class SteamInputNotice {
  /**
   * @param {object} deps
   * @param {any} deps.sheet the <uf-sheet>, focus already attached
   * @param {HTMLElement} deps.body where the report goes
   * @param {any} deps.toggle the "Don't show this again" <uf-setting>
   * @param {any} deps.open the OPEN STEAM SETTINGS button
   * @param {any} deps.later the NOT NOW button
   * @param {any} deps.focus the FocusController driving the sheet
   * @param {() => boolean} deps.canShow the main menu is up with nothing over it
   * @param {() => any} deps.manager the ControllerManager (or null before it exists)
   * @param {any} deps.steamInput window.steam.input
   * @param {(msg: string) => void} [deps.log] a line into tandemonium-diag.log
   * @param {(types: string[]) => void} [deps.onHeld] the first time in a launch that Steam is seen holding a motion controller
   */
  constructor({ sheet, body, toggle, open, later, focus, canShow, manager, steamInput, log, onHeld }) {
    this.onHeld = onHeld || null;
    this.sheet = sheet;
    this.body = body;
    this.openBtn = open;
    this.canShow = canShow;
    this.manager = manager;
    this.steamInput = steamInput;
    this.log = log || (() => {});
    this._shown = false;
    this._logged = '';
    /** @type {any} */ this._timer = null;
    /** @type {any} */ this._launch = null;
    this._canOpen = !!(steamInput && typeof steamInput.openSettings === 'function');
    if (steamInput && typeof steamInput.getLaunch === 'function') {
      Promise.resolve(steamInput.getLaunch()).then((env) => { this._launch = parseSteamLaunch(env); }).catch(() => {});
    }
    later.addEventListener('click', () => sheet.close());
    open.addEventListener('click', () => {
      this.log('[SteamInput] player opened Steam\'s controller settings');
      try { steamInput.openSettings(); } catch (e) {}
      sheet.close();
    });
    sheet.addEventListener('uf-sheet:close', () => {
      if (!toggle.checked) return;
      try { localStorage.setItem(STEAM_INPUT_NOTICE_OFF_KEY, '1'); } catch (e) {}
    });
    // Land on the action, not on "Don't show this again" (as the gyro tip does).
    const land = (tries = 0) => {
      if (!sheet.open) return;
      const items = sheet.focusables();
      const want = this._canOpen ? open : later;
      if (items.includes(want)) focus.setSpatial(items, want);
      else if (tries < 20) requestAnimationFrame(() => land(tries + 1));
    };
    sheet.addEventListener('uf-sheet:open', () => requestAnimationFrame(() => land()));
  }

  get _optedOut() {
    try { return localStorage.getItem(STEAM_INPUT_NOTICE_OFF_KEY) === '1'; } catch (e) { return false; }
  }

  /** The check, now. Null before the manager exists. */
  check() {
    const mgr = this.manager();
    if (!mgr || typeof mgr.steamInputCheck !== 'function') return null;
    const pads = Array.from((navigator.getGamepads && navigator.getGamepads()) || []).filter(Boolean);
    const report = mgr.steamInputCheck({ pads, launch: this._launch, appName: APP_NAME });
    // One line per distinct finding in the diag log: what a playtester sends back.
    const text = steamInputCheckText(report);
    if (report.underSteam && text !== this._logged) { this._logged = text; this.log('[SteamInput check] ' + text.replace(/\n/g, ' | ')); }
    if (report.verdict === 'steam-holds-gyro' && this.onHeld) {
      const tell = this.onHeld;
      this.onHeld = null;
      tell((report.held || []).map((/** @type {any} */ h) => String(h.name || h.type || '')).slice(0, 4));
    }
    return report;
  }

  /** Is Steam Input holding a motion controller right now? */
  get holding() {
    const r = this.check();
    return !!r && r.verdict === 'steam-holds-gyro';
  }

  /** Show the sheet for a report (the Players sheet's button, DevTools, or arm()). */
  show(report = this.check()) {
    if (!report) return false;
    this.body.innerHTML = steamInputNoticeHtml(report, this._canOpen);
    if (this._canOpen) this.openBtn.removeAttribute('hidden'); else this.openBtn.setAttribute('hidden', '');
    this.sheet.show();
    return true;
  }

  /** The main menu came up: once per launch, say so if Steam holds a motion controller. */
  arm() {
    if (this._shown || this._timer || this._optedOut) return;
    let idle = 0;
    this._timer = setInterval(() => {
      if (!this.canShow()) { idle = 0; return; }
      idle += POLL_MS;
      if (idle < STEAM_INPUT_NOTICE_SETTLE_MS) return;
      const report = this.check();
      if (!report || report.verdict !== 'steam-holds-gyro') return;   // keeps watching: a pad switched on later
      this._stop();
      this._shown = true;
      this.show(report);
    }, POLL_MS);
  }

  _stop() {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
  }
}
