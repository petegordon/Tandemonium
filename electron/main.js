const { app, BrowserWindow, globalShortcut, ipcMain, session, protocol, net, nativeImage } = require('electron');
const path = require('path');
const { keepReferenceZoom } = require('./ui-zoom');
const { createExitFlush } = require('./exit-flush');
const fs = require('fs');
const { localizeThree, installedThreeVersion } = require('./local-vendors');
const { isApiUrl, isTilesUrl, isGameUrl, isWebOrigin, isWebLink, isSignInUrl, appFilePath } = require('./trust');

// Local diagnostic log: %USERPROFILE%\tandemonium-diag.log. Steam-launched
// runs swallow stdout, so the main process, the renderer (errors, warnings,
// window.electronApp.diag()) and the window's own lifecycle (page crashed,
// hung, reloaded) all land here.
//
// Each launch starts a fresh file but keeps the last one as
// tandemonium-diag.previous.log: after a crash the player relaunches, and the
// session that crashed is the one we need (TV playtest 2026-11-06). A file
// that passes _DIAG_MAX_BYTES is rolled the same way mid-session.
const _diagDir = process.env.USERPROFILE || process.env.HOME || __dirname;
const _diagLogPath = path.join(_diagDir, 'tandemonium-diag.log');
const _diagPrevPath = path.join(_diagDir, 'tandemonium-diag.previous.log');
const _DIAG_MAX_BYTES = 8 * 1024 * 1024;
let _diagBytes = 0;
function _diagRoll() {
  try { if (fs.existsSync(_diagLogPath)) fs.renameSync(_diagLogPath, _diagPrevPath); } catch (e) {}
  _diagBytes = 0;
}
function _diagLog(msg) {
  console.log(msg);
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try {
    if (_diagBytes + line.length > _DIAG_MAX_BYTES) {
      _diagRoll();
      fs.appendFileSync(_diagLogPath, '--- continued (earlier part in tandemonium-diag.previous.log) ---\n');
    }
    fs.appendFileSync(_diagLogPath, line);
    _diagBytes += line.length;
  } catch (e) {}
}
process.on('uncaughtException', (err) => { _diagLog('[main] uncaught exception: ' + ((err && err.stack) || err)); });
process.on('unhandledRejection', (err) => { _diagLog('[main] unhandled rejection: ' + ((err && err.stack) || err)); });

// Group all Electron processes under one taskbar/alt-tab entry on Windows.
if (process.platform === 'win32') {
  app.setAppUserModelId('com.jimandi.tandemonium');
}

// Prevent Chromium from opening listening sockets that trigger Windows Firewall prompt.
// The game only uses outbound connections (WebRTC, HTTPS) — no inbound listening needed.
app.commandLine.appendSwitch('remote-debugging-port', '-1');
app.commandLine.appendSwitch('disable-background-networking');

// --- Single instance lock ---
// Prevent multiple app instances (common with Steam launching or double-clicks).
const gotTheLock = app.requestSingleInstanceLock();
// Roll the diag log only in the instance that runs: a second launch quits
// straight away and must not move the running game's log aside.
if (gotTheLock) { _diagRoll(); _diagLog(`--- launch ${app.getVersion()} pid=${process.pid} electron=${process.versions.electron} ${process.platform} ---`); }
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    // Focus existing window when a second instance tries to launch
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    // #694 E5: a second launch carrying a Steam room ("+tandemonium_room TNDM-ABCD") joins it here.
    _steamJoinFromText((argv || []).join(' '), 'second-instance');
  });
}

// --- Steamworks initialization (before app.ready) ---
// Migrated 2026-05-16 from steamworks.js@0.4.0 to steamworks-ffi-node@0.10.3.
// The new SDK exposes Steam Input methods (runFrame, getActionSetHandle, etc.)
// that 0.4.0 was missing - that gap was the root cause of every IGA failure
// we hit earlier on this branch.
let steam = null;
let appId = 4482940; // hoisted so Steam Input diagnostic can reference it below

// #400 / PR #397 B4c: the Steam demo is its own Steam app id. Main decides
// "is this the demo" once and both appends ?demo=1 to the page URL and
// exposes it to the renderer via preload (tandemoniumSteam.isDemo), so the
// demo does not depend on the --demo launch option alone.
// A demo build's steam_appid.txt holds this id (scripts/set-build-edition.js).
const DEMO_STEAM_APP_ID = 6043940;
function _resolveIsDemo() {
  if (process.argv.includes('--demo') || process.env.TANDEMONIUM_DEMO === '1') return true;
  // Steam sets SteamAppId for Steam-launched processes; steam_appid.txt (appId) covers dev runs.
  const running = parseInt(process.env.SteamAppId || '', 10);
  return running === DEMO_STEAM_APP_ID || appId === DEMO_STEAM_APP_ID;
}
try {
  // Read app ID from steam_appid.txt (playtest: 4510250, release: 4482940)
  try {
    const idPath = app.isPackaged
      ? path.join(process.resourcesPath, 'steam_appid.txt')
      : path.join(__dirname, '..', 'steam_appid.txt');
    const raw = fs.readFileSync(idPath, 'utf-8').trim();
    if (raw) appId = parseInt(raw, 10);
  } catch (e) {
    console.warn('Could not read steam_appid.txt, using default app ID:', e.message);
  }

  const { SteamworksSDK } = require('steamworks-ffi-node');
  steam = SteamworksSDK.getInstance();

  // Tell the SDK where to find steam_api64.dll. In dev it's checked into
  // the repo at <repo>/steamworks_sdk/redistributable_bin/win64/. Packaged
  // builds get the same folder shipped via forge.config.js extraResource
  // into the install's resources/ dir.
  const sdkDir = app.isPackaged
    ? path.join(process.resourcesPath, 'steamworks_sdk')
    : path.join(__dirname, '..', 'steamworks_sdk');
  steam.setSdkPath(sdkDir);

  const ok = steam.init({ appId });
  if (!ok) throw new Error('SteamworksSDK.init() returned false');
  console.log('Steamworks initialized via steamworks-ffi-node, appId=' + appId);

  // Steam Overlay support: the Chromium switches below are what upstream
  // steamworks.js's electronEnableSteamOverlay() used. We deliberately do
  // NOT install the per-frame webContents.invalidate() shim that ships with
  // that helper - it caused visible flicker and made the overlay's close
  // button unresponsive.
  //
  // Applied ONLY after Steam init SUCCEEDS. in-process-gpu makes a D3D
  // device-lost (driver TDR, DXGI 0x887A00xx) unrecoverable: Chromium
  // normally relaunches the crashed GPU process, but in-process there is
  // nothing to relaunch, so the app spins forever on "eglCreateContext:
  // Context lost" (seen after a versus race with Steam exited). Non-Steam
  // sessions don't need the overlay and keep the recoverable GPU process.
  // Windows only: both switches are about D3D / DirectComposition (#192).
  if (process.platform === 'win32') {
    app.commandLine.appendSwitch('in-process-gpu');
    app.commandLine.appendSwitch('disable-direct-composition');
  }
} catch (err) {
  console.warn('Steamworks unavailable, running without Steam:', err.message);
  steam = null;
}

// --- Steam Input (emulation mode) ---
// The game ships NO action manifest (IGA), on purpose. Without one, Steam
// treats Tandemonium as a plain gamepad game and re-emits every controller it
// captures as a virtual XInput pad that navigator.getGamepads() can see; the
// player's Steam layout decides what that pad's inputs do (the official layout
// routes the Steam Controller's gyro onto the left stick). Steam Input is
// initialised only so getControllerForGamepadIndex / getInputTypeForHandle can
// name the physical controller behind each virtual pad (#362): the renderer
// uses that to hide the XInput twin of a Steam Controller it already reads
// over WebHID. docs/steam-input.md has the whole model.
let steamInputReady = false;
let steamInputTimer = null;

if (steam) {
  try {
    // explicitCallRunFrame=true: we drive ISteamInput::RunFrame() from the tick.
    const inputOk = steam.input.init(true);
    if (!inputOk) throw new Error('Steam Input init returned false');
    steamInputReady = true;
    _diagLog('Steam Input initialized (emulation mode: no action manifest)');
    _diagLog(`[SteamInput] launch: EnableConfiguratorSupport=${process.env.EnableConfiguratorSupport ?? 'unset'} (1 PlayStation, 2 Xbox, 4 generic, 8 Switch)`);
  } catch (err) {
    _diagLog('Steam Input init failed: ' + err.message);
  }
}

// Diag heartbeat: how many controllers Steam reports as captured. In emulation
// mode that is normally 0 even while virtual XInput pads exist. A non-zero count
// means Steam is treating the game as a Steam Input API game — a stray
// game_actions_<appid>.vdf left in <Steam>/controller_config/, for one.
let _diagHeartbeatAt = 0;
function tickSteamInput() {
  try { steam.input.runFrame(); } catch (e) { /* skip transient errors */ }
  if (Date.now() - _diagHeartbeatAt > 10000) {
    _diagHeartbeatAt = Date.now();
    let n = 0;
    try { n = steam.input.getConnectedControllers().length; } catch (e) {}
    _diagLog(`[SteamInput diag] heartbeat: ${n} captured pad(s) (emulation mode expects 0)`);
  }
}

// XInput-slot identity link (#362). In Steam's emulation mode
// getConnectedControllers() can return NOTHING while Steam still re-emits each
// captured pad as a virtual XInput device — the renderer then sees generic
// "Xbox 360 Controller" pads with no way to tell a DualSense from the Steam
// Controller's own twin. getControllerForGamepadIndex(i) DOES resolve those
// slots to live handles (observed on hardware), and getInputTypeForHandle
// names the pad behind each. Probed every tick and pushed to the renderer.
let steamXInputMap = [];
let _diagXInputKey = '';
function probeSteamXInputSlots() {
  const out = [];
  for (let i = 0; i < 4; i++) {
    let handle = null;
    try { handle = steam.input.getControllerForGamepadIndex(i); } catch (e) { continue; }
    if (handle == null || handle === 0n || handle === 0) continue;
    let type = 'Unknown';
    try { type = String(steam.input.getInputTypeForHandle(handle)); } catch (e) {}
    out.push({ index: i, handle: handle.toString(), type });
  }
  const key = out.map((e) => `${e.index}:${e.type}:${e.handle}`).join('|');
  if (key !== _diagXInputKey) {
    _diagXInputKey = key;
    _diagLog(`[SteamInput diag] XInput slots: ${key || '(none)'}`);
  }
  return out;
}

function startSteamInputTickLoop() {
  if (steamInputTimer || !steamInputReady) return;
  steamInputTimer = setInterval(() => {
    tickSteamInput();
    steamXInputMap = probeSteamXInputSlots();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('steam:input:xinput', steamXInputMap);
    }
  }, 16);
}

// --- IPC handlers for Steam API calls from renderer ---
// Renderer-facing IPC channel names stay identical to the old steamworks.js
// implementation; only the handler bodies changed. preload.js and every JS
// file under js/ that calls window.steam.* keep working without edits.
// Perf readout: the display the game window is on (Windows names it, e.g. the TV's model).
ipcMain.handle('app:display', (e) => {
  const { screen } = require('electron');
  const win = BrowserWindow.fromWebContents(e.sender);
  const d = win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
  return { label: d.label || '', width: d.size.width, height: d.size.height, scale: d.scaleFactor,
    hz: d.displayFrequency || 0, internal: !!d.internal, count: screen.getAllDisplays().length,
    zoom: e.sender.getZoomFactor() };   // #885 · the reference-viewport zoom (electron/ui-zoom.js)
});
ipcMain.handle('steam:isAvailable', () => !!steam);
ipcMain.handle('steam:input:isAvailable', () => steamInputReady);
ipcMain.handle('steam:input:xinputMap', () => steamXInputMap);
// What Steam put in our environment at launch: the app id, and the mask of controller types
// Steam Input is on for (core's parseSteamLaunch reads it). Evidence for the Steam Input
// check (js/steam-input-notice.js); the slot map above decides.
function steamLaunchEnv() {
  const e = process.env;
  return {
    SteamAppId: e.SteamAppId || (steam ? String(appId) : undefined), SteamGameId: e.SteamGameId,
    SteamClientLaunch: e.SteamClientLaunch, EnableConfiguratorSupport: e.EnableConfiguratorSupport,
  };
}
ipcMain.handle('steam:input:launch', () => steamLaunchEnv());
// Steam has no call that switches Steam Input off for a running game. This opens Steam's
// controller settings for this app, where the player turns it off. Our own app id only.
ipcMain.handle('steam:input:openSettings', async () => {
  if (!steam) return false;
  try {
    await require('electron').shell.openExternal(`steam://controllerconfig/${Number(appId)}`);
    _diagLog(`[SteamInput] opened steam://controllerconfig/${Number(appId)}`);
    return true;
  } catch (err) {
    _diagLog('[SteamInput] could not open Steam\'s controller settings: ' + err.message);
    return false;
  }
});
// #617 · Steam Controller haptics. A Steam Controller read over WebHID has no rumble
// command of the game's own, so the renderer also asks Steam: TriggerVibration on a handle
// from the XInput-slot map (Steam renders it as the controller's haptics), stopped after
// ms. Only handles listed in that map are accepted. (SetLEDColor did nothing on a Steam
// Controller and was removed, #623.)
const _vibrateStops = new Map();
let _diagVibrateOnce = false;
function _knownSteamHandle(h) {
  if (!steamInputReady || typeof h !== 'string' || !/^\d+$/.test(h)) return null;
  return steamXInputMap.some((e) => e.handle === h) ? BigInt(h) : null;
}
ipcMain.on('steam:input:vibrate', (_e, m) => {
  const handle = _knownSteamHandle(m && m.handle);
  if (handle == null) return;
  const speed = (v) => Math.max(0, Math.min(65535, Math.round((Number(v) || 0) * 65535)));
  try {
    steam.input.triggerVibration(handle, speed(m.strong), speed(m.weak));
    if (!_diagVibrateOnce) { _diagVibrateOnce = true; _diagLog('[SteamInput] TriggerVibration on ' + m.handle); }
  } catch (err) { _diagLog('[SteamInput] TriggerVibration failed: ' + err.message); return; }
  clearTimeout(_vibrateStops.get(m.handle));
  _vibrateStops.set(m.handle, setTimeout(() => {
    _vibrateStops.delete(m.handle);
    try { steam.input.triggerVibration(handle, 0, 0); } catch (e) { /* controller gone */ }
  }, Math.max(20, Math.min(2000, Number(m.ms) || 100))));
});

// B4c: preload reads this synchronously at load so js/edition.js sees
// window.tandemoniumSteam.isDemo before the first getEditionRules() call.
ipcMain.on('app:isDemo', (e) => { e.returnValue = _resolveIsDemo(); });
// #172: the lobby's QUIT pill (js/app-quit.js via preload's electronApp.quit).
// app.quit() closes the window and runs will-quit like the window's close box.
ipcMain.on('app:quit', () => { _diagLog('[app] quit requested from the lobby'); _exitReason = 'app_quit'; app.quit(); });

// #890 · before the game's window closes (lobby QUIT, Cmd+Q, the close box, Alt+F4, Steam's
// Stop when it closes the window first), the page saves the open analytics ride and the
// session's end, and the close waits for it (1.2 s at most; see electron/exit-flush.js).
// Otherwise a page closing as the app exits loses its keepalive requests.
let _exitReason = null;   // app_quit | window_close | os_shutdown
let _exitFlush = null;    // the main window's, made in createWindow
const EXIT_FLUSH_MS = 1200;
ipcMain.on('app:flushedBeforeQuit', () => { if (_exitFlush) _exitFlush.answered(); });
app.on('before-quit', () => { if (!_exitReason) _exitReason = 'app_quit'; });

// Diagnostic: what Steam Input reports right now — the captured controllers
// (normally none in emulation mode) and the XInput-slot map.
ipcMain.handle('steam:input:fullDiag', () => {
  const out = { ready: steamInputReady, controllers: [], xinput: steamXInputMap };
  if (!steamInputReady) return out;
  let controllers = [];
  try { controllers = steam.input.getConnectedControllers(); } catch (e) {}
  for (const handle of controllers) {
    let type = 'Unknown';
    try { type = String(steam.input.getInputTypeForHandle(handle)); } catch (e) {}
    out.controllers.push({ handle: handle.toString(), type });
  }
  return out;
});
ipcMain.handle('steam:getPlayerName', () => {
  if (!steam) return null;
  try { return steam.friends.getPersonaName(); }
  catch (e) { return null; }
});
// The running Steam user's SteamID64 as a string, or null. Used by Steam account sign-in
// (js/auth.js, which proves it with a ticket) and, #889, sent with the analytics session
// (js/analytics.js). The SDK says '0' when Steam has no user: that is null here.
ipcMain.handle('steam:getSteamId', () => {
  if (!steam) return null;
  try {
    const id = String(steam.getStatus().steamId || '');
    return /^\d{17}$/.test(id) ? id : null;
  } catch (e) { return null; }
});
ipcMain.handle('steam:isSubscribed', () => {
  if (!steam) return false;
  try { return steam.apps.isSubscribed(); }
  catch (e) { return false; }
});
ipcMain.handle('steam:activateAchievement', async (_event, apiName) => {
  if (!steam) return false;   // the demo's app has the demo's 25 (js/edition.js · DEMO_ACHIEVEMENTS)
  try {
    // unlockAchievement auto-calls StoreStats internally
    return await steam.achievements.unlockAchievement(apiName);
  } catch (e) {
    console.error('Steam achievement error:', e.message);
    return false;
  }
});
ipcMain.handle('steam:isAchievementActivated', async (_event, apiName) => {
  if (!steam) return false;
  try { return await steam.achievements.isAchievementUnlocked(apiName); }
  catch (e) { return false; }
});
ipcMain.handle('steam:getAuthTicket', async (event) => {
  if (!steam || !fromGame(event)) return null;
  try {
    // The ffi-node binding returns ticketHex already (no Buffer→hex needed).
    // The binding's name for a plain-text identity is genericString; any other key is dropped
    // silently, and the API then refuses the ticket ("Identity parameter did not match").
    const ticket = await steam.user.getAuthTicketForWebApi({ genericString: 'tandemonium' });
    return ticket && ticket.success ? ticket.ticketHex : null;
  } catch (e) {
    console.error('Steam auth ticket error:', e.message);
    return null;
  }
});
// ── Steam Join Game / invites (#694 E5) ──────────────────────────
// While a captain's online room has a free seat, js/steam-join.js puts the room in our
// rich presence ("connect" = "+tandemonium_room TNDM-ABCD"), so Steam friends see Join
// Game, and the room's "Invite a Steam friend" button opens Steam's invite picker with
// the same string. The string comes back to the friend's game one of three ways:
//   - the game wasn't running: Steam starts it with the string on the command line;
//   - the game is running: Steam posts GameRichPresenceJoinRequested_t (callback 337),
//     which steamworks-ffi-node has no wrapper for, so it's registered here the way the
//     library registers its own web-API ticket callback (a CCallbackBase + vtable);
//   - a steam://run/<appid>//... link while running: the launch command line changes.
// Main only forwards the raw text; js/steam-join.js reads the room code out of it.
// Steam only offers Join Game between copies of the same app: the demo and the full
// game are separate apps, so a demo player joins a full-game friend by code / QR.
const STEAM_CONNECT_FLAG = '+tandemonium_room';
const K_I_GAME_RICH_PRESENCE_JOIN_REQUESTED = 337;   // k_iSteamFriendsCallbacks + 37
let _pendingSteamJoin = null;   // a join heard before the renderer asked for it (a cold start)
let _rendererTakesJoins = false;
let _steamJoinKeepAlive = null;   // koffi callbacks, vtable and CCallbackBase (never collected)
let _lastLaunchCommandLine = '';

function _forwardSteamJoin(req) {
  _diagLog(`[steam-join] ${req.via}: ${String(req.connect).slice(0, 80)}`);
  // _rendererTakesJoins first: at load mainWindow (declared further down) is not readable yet.
  if (_rendererTakesJoins && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('steam:joinRequested', req);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  } else {
    _pendingSteamJoin = req;
  }
}

function _steamJoinFromText(text, via) {
  const s = String(text || '');
  if (!s.includes(STEAM_CONNECT_FLAG)) return false;
  _forwardSteamJoin({ connect: s, via, friend: null });
  return true;
}

function _registerSteamJoinCallback() {
  if (_steamJoinKeepAlive) return;
  try {
    const koffi = require('koffi');
    const L = require('steamworks-ffi-node/dist/internal/SteamLibraryLoader');
    // GameRichPresenceJoinRequested_t { CSteamID m_steamIDFriend; char m_rgchConnect[256]; } (264 bytes)
    const JoinRequested = koffi.struct('TandemGameRichPresenceJoinRequested_t', {
      m_steamIDFriend: 'uint64',
      m_rgchConnect: koffi.array('char', 256, 'String'),
    });
    const onJoin = (pvParam) => {
      try {
        const r = koffi.decode(pvParam, JoinRequested);
        _forwardSteamJoin({ connect: String(r.m_rgchConnect || ''), friend: String(r.m_steamIDFriend || ''), via: 'join-request' });
      } catch (e) { _diagLog('[steam-join] decode failed: ' + e.message); }
    };
    // Same vtable order as the library's own callback (Run, Run-with-result, size):
    // Windows dispatches through the second slot, macOS / Linux the first.
    const fns = [
      koffi.register((_self, pvParam) => onJoin(pvParam), L.FnCallbackRunPtr),
      koffi.register((_self, pvParam) => onJoin(pvParam), L.FnCallbackRunResultPtr),
      koffi.register(() => 264, L.FnGetCallbackSizeBytesPtr),
    ];
    const vtable = koffi.alloc('void*', 3);
    koffi.encode(vtable, koffi.array('void*', 3), fns);
    const obj = koffi.alloc(L.CCallbackBase, 1);
    koffi.encode(obj, L.CCallbackBase, { vfptr: vtable, m_nCallbackFlags: 0, _pad: [0, 0, 0], m_iCallback: K_I_GAME_RICH_PRESENCE_JOIN_REQUESTED });
    steam.libraryLoader.SteamAPI_RegisterCallback(obj, K_I_GAME_RICH_PRESENCE_JOIN_REQUESTED);
    _steamJoinKeepAlive = { fns, vtable, obj };
    _diagLog('[steam-join] join-request callback registered');
  } catch (e) {
    _diagLog('[steam-join] callback registration failed: ' + e.message);
  }
}

if (steam) {
  _registerSteamJoinCallback();
  try { _lastLaunchCommandLine = steam.apps.getLaunchCommandLine() || ''; } catch (e) {}
  // A cold start from Join Game / an invite: the string is on our command line.
  if (!_steamJoinFromText(process.argv.join(' '), 'launch')) _steamJoinFromText(_lastLaunchCommandLine, 'launch-url');
  // Steam's callbacks (the join request above) are delivered from RunCallbacks.
  let _pumpTicks = 0;
  setInterval(() => {
    try { steam.runCallbacks(); } catch (e) { /* transient */ }
    if (++_pumpTicks % 10) return;   // every 2 s: a steam://run link while running
    let line = '';
    try { line = steam.apps.getLaunchCommandLine() || ''; } catch (e) { return; }
    if (line !== _lastLaunchCommandLine) { _lastLaunchCommandLine = line; _steamJoinFromText(line, 'launch-url'); }
  }, 200);
} else {
  // No Steam: a dev run can still pass the flag on the command line.
  _steamJoinFromText(process.argv.join(' '), 'launch');
}

// The renderer is listening: hand over a join heard before it was (null when none).
ipcMain.handle('steam:takePendingJoin', () => {
  _rendererTakesJoins = true;
  const req = _pendingSteamJoin;
  _pendingSteamJoin = null;
  return req;
});
// Our room in Steam's rich presence: { connect, status } (null / '' clears a key).
ipcMain.handle('steam:setPresence', (_e, p) => {
  if (!steam) return false;
  const connect = p && typeof p.connect === 'string' && p.connect.startsWith(STEAM_CONNECT_FLAG + ' ') ? p.connect.slice(0, 255) : null;
  const status = p && typeof p.status === 'string' && p.status ? p.status.slice(0, 255) : null;
  try {
    steam.richPresence.setRichPresence('connect', connect);
    steam.richPresence.setRichPresence('status', status);
    return true;
  } catch (e) { _diagLog('[steam-join] setRichPresence failed: ' + e.message); return false; }
});
// The room's "Invite a Steam friend": Steam's own invite picker (the Steam overlay).
ipcMain.handle('steam:inviteFriends', (_e, connect) => {
  if (!steam || typeof connect !== 'string' || !connect.startsWith(STEAM_CONNECT_FLAG + ' ')) return false;
  try { steam.overlay.activateGameOverlayInviteDialogConnectString(connect.slice(0, 255)); return true; }
  catch (e) { _diagLog('[steam-join] invite dialog failed: ' + e.message); return false; }
});
// A friend's Steam name (the one who sent the invite), or null.
ipcMain.handle('steam:friendName', (_e, id) => {
  if (!steam || typeof id !== 'string' || !/^\d{5,20}$/.test(id)) return null;
  try { return steam.friends.getFriendPersonaName(id) || null; } catch (e) { return null; }
});

ipcMain.handle('steam:storeStats', () => {
  // No-op: every stats-affecting call in the new SDK (unlockAchievement,
  // setStatInt, etc.) auto-flushes via StoreStats internally. Kept as an
  // IPC handler so renderer code that still calls window.steam.storeStats()
  // doesn't break.
  return !!steam;
});

// #657 · SHARE RESULT in the Steam build: the renderer draws the result card
// (js/result-card.js) and sends it here; it goes into the player's Steam
// screenshot library with the strip's headline as its caption ("location"),
// where the overlay (Shift+Tab / the Steam button) can upload or share it.
//   req = { png: Uint8Array, rgb: Uint8Array (w*h*3), width, height, caption }
// WriteScreenshot takes the raw RGB pixels and needs no file; if it gives back
// no handle, the PNG is written to userData and added from disk instead.
// Every step is feature-detected: a missing method or a throw resolves
// { ok: false, error } and the renderer falls back to the clipboard.
const INVALID_SCREENSHOT = 0;   // INVALID_SCREENSHOT_HANDLE in steamworks-ffi-node/dist/types/screenshots.js
ipcMain.handle('steam:saveScreenshot', async (_event, req) => {
  if (!steam) return { ok: false, error: 'steam-unavailable' };
  const shots = steam.screenshots;
  if (!shots) return { ok: false, error: 'no-screenshots-api' };
  try {
    const width = Math.round(Number(req && req.width));
    const height = Math.round(Number(req && req.height));
    if (!(width > 0 && height > 0 && width <= 8192 && height <= 8192)) return { ok: false, error: 'bad-size' };
    const caption = String((req && req.caption) || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    let handle = INVALID_SCREENSHOT;
    let method = null;

    const rgb = req && req.rgb ? Buffer.from(req.rgb) : null;
    if (rgb && rgb.length === width * height * 3 && typeof shots.writeScreenshot === 'function') {
      handle = shots.writeScreenshot(rgb, width, height);
      method = 'write';
    }
    if ((!handle || handle === INVALID_SCREENSHOT) && req && req.png && typeof shots.addScreenshotToLibrary === 'function') {
      const dir = path.join(app.getPath('userData'), 'share-cards');
      fs.mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = path.join(dir, 'result-' + stamp + '.png');
      fs.writeFileSync(file, Buffer.from(req.png));
      // A 200-px-wide thumbnail, as Steam asks (an empty name is not the API's NULL).
      let thumb = null;
      try {
        const img = nativeImage.createFromPath(file);
        if (!img.isEmpty()) {
          thumb = path.join(dir, 'result-' + stamp + '-thumb.png');
          fs.writeFileSync(thumb, img.resize({ width: 200 }).toPNG());
        }
      } catch (e) { thumb = null; }
      handle = thumb ? shots.addScreenshotToLibrary(file, thumb, width, height) : INVALID_SCREENSHOT;
      method = 'file';
    }
    if (!handle || handle === INVALID_SCREENSHOT) return { ok: false, error: 'no-handle', method };
    let captioned = false;
    if (caption && typeof shots.setLocation === 'function') {
      try { captioned = !!shots.setLocation(handle, caption); } catch (e) { captioned = false; }
    }
    console.log('[share] Steam screenshot saved via ' + method + ', handle=' + handle + (captioned ? '' : ' (no caption)'));
    return { ok: true, handle, method, captioned };
  } catch (e) {
    console.error('Steam screenshot error:', e && e.message);
    return { ok: false, error: String((e && e.message) || e) };
  }
});

// ── WebHID pairing (see the select-hid-device handler) ──
// Which attached device should a requestDevice() grant? One wrong answer —
// "the first one" — makes pairing a SECOND controller impossible, because
// every prompt re-grants the pad we already hold. The policy lives in
// @usersfirst/controller-core (pickNewHidDevice), vendored under shared/, so
// the game and the lab's overlay app decide identically. The core is ESM and
// this file is CommonJS, hence the dynamic import; resolved once at startup.
let pickNewHidDevice = null;
const { pathToFileURL } = require('url');
import(pathToFileURL(path.join(__dirname, '..', 'shared', 'controller-inventory.js')).href)
  .then((m) => { pickNewHidDevice = m.pickNewHidDevice; _diagLog('[hid] pick policy loaded from shared/controller-inventory.js'); })
  .catch((err) => _diagLog(`[hid] pick policy unavailable (${err.message}) — falling back to first un-granted device`));

// What the renderer already holds (ControllerManager.heldHidDescriptors()),
// pushed over 'hid:held' before it prompts. Plus the deviceIds we have handed
// out this session, which break ties so repeated prompts walk the controllers.
let heldHidDevices = [];
const hidAlreadyPicked = new Set();
ipcMain.on('hid:held', (_event, list) => {
  heldHidDevices = Array.isArray(list) ? list.filter(Boolean) : [];
});

// Renderer diagnostics → the same log file as the main-process ones. preload
// has always SENT on this channel (uncaught errors, rejections) but nothing
// listened, so every renderer error was dropped. Renderer code can also log
// deliberately via window.electronApp.diag().
ipcMain.on('renderer:diag', (_event, msg) => {
  if (typeof msg === 'string' && msg) _diagLog(msg.slice(0, 4000));
});

// #612: "Sign in with Discord" / "Link Discord" finishes in the system browser
// (where the player is already signed in to Discord). Only our API's sign-in
// pages, never an arbitrary URL from the page.
ipcMain.handle('app:openSignIn', async (event, url) => {
  if (!fromGame(event)) return false;
  try {
    if (!isSignInUrl(url)) return false;
    await require('electron').shell.openExternal(new URL(String(url)).toString());
    return true;
  } catch (e) {
    return false;
  }
});

ipcMain.handle('app:toggleDevTools', () => {
  if (mainWindow && mainWindow.webContents) {
    mainWindow.webContents.toggleDevTools();
    return mainWindow.webContents.isDevToolsOpened();
  }
  return false;
});

let mainWindow;

// What is ours (the game's page, House Tandem's servers) is decided in ./trust.js.
/** Did this message come from the game's own page (not a frame or a window showing another site)? */
function fromGame(event) {
  try { return isGameUrl(event.senderFrame && event.senderFrame.url); } catch (e) { return false; }
}

// ── Custom protocol (replaces local HTTP server) ─────────────────
// Serve game files via a custom 'tandemonium://' protocol instead of
// http://localhost. This avoids opening a listening socket, which
// triggers the Windows Firewall prompt on first launch. The scheme is
// registered as privileged so WebRTC, fetch(), and CORS work normally.
protocol.registerSchemesAsPrivileged([{
  scheme: 'tandemonium',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
}]);

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 720,
    fullscreen: true,
    fullscreenable: true,
    autoHideMenuBar: true,
    // Opaque backing for the window surface. Without it the window has no
    // backing colour, so until the compositor owns a fully painted frame the
    // desktop behind bleeds through — visible for the first seconds of a race
    // while the GLBs and first WebGL frames land. Much more likely to show
    // when Steam init succeeded, since that path adds `in-process-gpu` and
    // `disable-direct-composition`, which take Windows' own compositor out of
    // the loop and remove the surface that would otherwise hide this.
    backgroundColor: '#000000',
    icon: path.join(__dirname, '..', 'assets', 'icon'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  mainWindow.setMenu(null);
  // Load via custom protocol (no network socket → no Windows Firewall prompt)
  // Tourist Mode (#333) dev toggle: `TANDEM_TOURIST=1 npm start` streams Google
  // Photorealistic 3D Tiles instead of the procedural road.
  // #400: the demo is the full game restricted by js/edition.js, switched on
  // by ?demo=1. Launch with --demo (Steam demo launch option) or
  // TANDEMONIUM_DEMO=1 to get it in the desktop build.
  const _params = new URLSearchParams();
  if (process.env.TANDEM_TOURIST) _params.set('mode', 'tourist');
  if (_resolveIsDemo()) _params.set('demo', '1');
  const _query = _params.toString() ? '?' + _params.toString() : '';
  mainWindow.loadURL('tandemonium://app/index.html' + _query);
  _watchWindow(mainWindow);
  // #885 · lay out at a 1920×1080 reference viewport whatever the OS scaling (4K TV @ 300%).
  keepReferenceZoom(mainWindow, { screen: require('electron').screen, log: _diagLog });

  // A link that opens a new window (credits, the Steam page, Discord) is a plain web page:
  // its window has no preload, so none of the game's bridge (Steam, devices, files), and is
  // sandboxed. Only http(s); anything else is refused.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!isWebLink(url)) return { action: 'deny' };
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        fullscreen: false,
        autoHideMenuBar: true,
        webPreferences: { preload: undefined, nodeIntegration: false, contextIsolation: true, sandbox: true },
      },
    };
  });
  // The game's window only ever shows the game.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isGameUrl(url)) { event.preventDefault(); _diagLog('[app] blocked navigation away from the game'); }
  });
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());

  // #890 · hold the close once while the page saves its analytics (see _exitFlush above).
  const win = mainWindow;
  const exitFlush = _exitFlush = createExitFlush({
    ask: (reason) => {
      const wc = win.webContents;
      if (!wc || wc.isDestroyed() || wc.isCrashed()) return false;
      wc.send('app:flushBeforeQuit', reason);
      return true;
    },
    finish: () => { if (!win.isDestroyed()) win.close(); },
    timeoutMs: EXIT_FLUSH_MS,
    log: _diagLog,
  });
  win.on('close', (event) => {
    if (!exitFlush.begin(_exitReason || 'window_close')) event.preventDefault();
  });
  // Windows shutdown, restart or sign-out: Windows doesn't wait for us, so this is a best try.
  win.on('session-end', () => { _exitReason = 'os_shutdown'; exitFlush.begin('os_shutdown'); });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Window lifecycle + renderer console → the diag log. The game's own recovery
// paths (WebGL context lost → reload) only ever said so in the DevTools
// console, so a reload on the TV left no trace anywhere.
const _CONSOLE_LEVELS = ['verbose', 'info', 'warning', 'error'];
function _watchWindow(win) {
  const wc = win.webContents;
  let loads = 0;
  let lastConsole = '';
  let repeats = 0;
  wc.on('console-message', (_e, level, message, line, sourceId) => {
    if (level < 2) return;   // warnings and errors only
    const src = sourceId ? ` (${String(sourceId).split('/').pop()}:${line})` : '';
    const text = `[console:${_CONSOLE_LEVELS[level] || level}] ${String(message).slice(0, 2000)}${src}`;
    // A warning fired every frame would bury everything else: log it once,
    // then how many times it repeated.
    if (text === lastConsole) {
      repeats++;
      if (repeats === 10 || repeats === 100 || repeats % 1000 === 0) _diagLog(`[console] (last message repeated ${repeats}x)`);
      return;
    }
    if (repeats > 0) _diagLog(`[console] (last message repeated ${repeats}x)`);
    lastConsole = text;
    repeats = 0;
    _diagLog(text);
  });
  wc.on('did-start-navigation', (details) => {
    if (details && details.isMainFrame && !details.isSameDocument) _diagLog(`[window] navigating: ${details.url}`);
  });
  wc.on('did-finish-load', () => { loads++; _diagLog(`[window] page loaded (#${loads}${loads > 1 ? ', a RELOAD' : ''})`); });
  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => { if (isMainFrame) _diagLog(`[window] page failed to load: ${code} ${desc} ${url}`); });
  wc.on('render-process-gone', (_e, details) => { _diagLog(`[window] PAGE CRASHED: reason=${details.reason} exitCode=${details.exitCode}`); });
  wc.on('unresponsive', () => _diagLog('[window] page not responding'));
  wc.on('responsive', () => _diagLog('[window] page responding again'));
}
app.on('child-process-gone', (_e, details) => {
  _diagLog(`[app] child process gone: type=${details.type} reason=${details.reason} exitCode=${details.exitCode}${details.name ? ' name=' + details.name : ''}`);
});
app.on('will-quit', () => _diagLog('[app] quitting'));

app.whenReady().then(async () => {
  // Dev: purge any previously-cached tandemonium:// responses so source
  // edits always show up on the next `npm start` (older sessions cached
  // JS modules heuristically — see the no-store note in protocol.handle).
  if (!app.isPackaged) {
    try { await session.defaultSession.clearCache(); } catch (e) {}
  }

  // WebHID permissions (required for PlayStation gyro via WebHID)
  // The game's own page keeps every permission it had. A web page in a frame or a link's
  // window (the Steam store widget, a credits link) gets none.
  session.defaultSession.setPermissionCheckHandler((_wc, _permission, requestingOrigin) => !isWebOrigin(requestingOrigin));
  session.defaultSession.setPermissionRequestHandler((wc, _permission, callback, details) => {
    const from = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
    callback(!isWebOrigin(from));
  });
  session.defaultSession.setDevicePermissionHandler((details) => {
    return details.deviceType === 'hid' && !isWebOrigin(details.origin);
  });

  // Fix CORS for custom protocol: the tandemonium:// origin isn't whitelisted by
  // API workers. Rewrite outgoing Origin to production URL, and rewrite incoming
  // Access-Control-Allow-Origin back to match the actual page origin so the
  // browser's CORS check passes.
  // Which addresses these are is decided by host name (./trust.js).
  // Tourist Mode (#333): the Google Map Tiles API key is restricted to the
  // tandemonium.housetandem.com referrer, but Electron's page origin is tandemonium://app.
  // Send a matching Referer on tile requests so the restricted key is accepted
  // in the desktop app (the web build matches naturally).
  // maps.googleapis.com is included for the Maps JavaScript API, which Tourist
  // Mode loads to reach ElevationService when anchoring a ?lat/?lon ride. Same
  // restricted key, so it needs the same Referer or the lookup is rejected and
  // the anchor silently degrades to the blind-guess fallback.

  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    if (isApiUrl(details.url)) {
      details.requestHeaders['Origin'] = 'https://tandemonium.housetandem.com';
    }
    if (isTilesUrl(details.url)) {
      // Use the game's own subdomain so it matches the key's referrer restriction
      // (an apex domain does NOT satisfy a `*.` wildcard).
      details.requestHeaders['Referer'] = 'https://tandemonium.housetandem.com/';
    }
    callback({ requestHeaders: details.requestHeaders });
  });
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (isApiUrl(details.url)) {
      const headers = details.responseHeaders || {};
      // Remove any existing ACAO header (case-insensitive) before setting ours,
      // otherwise Electron keeps both and the browser rejects "multiple values".
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === 'access-control-allow-origin') delete headers[key];
        if (key.toLowerCase() === 'access-control-allow-credentials') delete headers[key];
      }
      headers['Access-Control-Allow-Origin'] = ['tandemonium://app'];
      headers['Access-Control-Allow-Credentials'] = ['true'];
    }
    callback({ responseHeaders: details.responseHeaders });
  });

  // Register custom protocol handler to serve game files without a network socket
  const rootDir = path.join(__dirname, '..');
  const _threeVersion = installedThreeVersion(rootDir);
  _diagLog(`[vendors] three ${_threeVersion ? _threeVersion + ' from node_modules' : 'not installed locally — CDN'}`);
  protocol.handle('tandemonium', async (request) => {
    const url = new URL(request.url);
    // Only the app's own files (electron/trust.js).
    const fullPath = appFilePath(rootDir, url.pathname);
    if (!fullPath) return new Response('Forbidden', { status: 403 });
    const filePath = '/' + path.relative(path.resolve(rootDir), fullPath).split(path.sep).join('/');
    // #353: the root page's importmap pulls three from jsdelivr. Point it at
    // the packaged node_modules/three instead, so three — and the Draco
    // decoder, which js/draco-path.js resolves next to three/addons/ — load
    // offline. Left on the CDN if the installed three isn't the pinned version.
    if (filePath === '/index.html') {
      try {
        const html = await fs.promises.readFile(fullPath, 'utf-8');
        const { html: localHtml } = localizeThree(html, { prefix: '/', installedVersion: _threeVersion });
        return new Response(localHtml, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      } catch (e) {
        _diagLog(`[vendors] index.html rewrite failed, serving as-is: ${e && e.message}`);
      }
    }
    // Serve via net.fetch for proper streaming and MIME handling.
    // no-store: the scheme is registered as 'standard', so without cache
    // headers Chromium heuristically caches responses in the profile —
    // which served STALE JS after source edits (fresh `npm start` showed
    // old code). Files are local; re-reading from disk costs nothing.
    const resp = await net.fetch(require('url').pathToFileURL(fullPath).href);
    const headers = new Headers(resp.headers);
    headers.set('Cache-Control', 'no-store');
    return new Response(resp.body, { status: resp.status, headers });
  });

  createWindow();
  startSteamInputTickLoop();

  // Auto-select first matching HID device (skip the browser picker dialog)
  mainWindow.webContents.session.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    const list = (details && details.deviceList) || [];
    const hex = (n) => (n == null ? '????' : n.toString(16).padStart(4, '0'));
    _diagLog(`[hid] picker: ${list.length} device(s): ` +
      (list.map((d) => `${hex(d.vendorId)}:${hex(d.productId)}${d.name ? ' ' + d.name : ''}`).join(', ') || '(none)'));
    if (!list.length) { try { callback(''); } catch (e) {} return; }
    // Shared policy: serials prove which units we already hold, and per-model
    // counts cover the rest — so two identical pads (two DualSenses, a second
    // Steam Controller body) still pair, which a flat vid:pid exclusion would
    // refuse. `reason` says WHY this device won; it is the difference between
    // "nothing new is attached" and "we picked the wrong one".
    const picked = pickNewHidDevice
      ? pickNewHidDevice(list, { held: heldHidDevices, grantedIds: hidAlreadyPicked })
      : { device: list.find((d) => !hidAlreadyPicked.has(d.deviceId)) || list[0], reason: 'fallback: policy unavailable' };
    const chosen = picked.device;
    hidAlreadyPicked.add(chosen.deviceId);
    _diagLog(`[hid] picker: granting ${hex(chosen.vendorId)}:${hex(chosen.productId)}` +
      `${chosen.name ? ' ' + chosen.name : ''} — ${picked.reason} (held ${heldHidDevices.length}, granted ${hidAlreadyPicked.size})`);
    try { callback(chosen.deviceId); } catch (e) { /* callback already used */ }
  });

  // F11 fullscreen toggle
  globalShortcut.register('F11', () => {
    if (mainWindow) {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
    }
  });

  // Ctrl+Shift+F12: DevTools in any build (hidden shortcut for debugging)
  globalShortcut.register('CmdOrCtrl+Shift+F12', () => {
    if (mainWindow) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });

  // DevTools shortcuts (dev only)
  if (!app.isPackaged) {
    globalShortcut.register('F12', () => {
      if (mainWindow) mainWindow.webContents.toggleDevTools();
    });
    globalShortcut.register('CmdOrCtrl+Shift+I', () => {
      if (mainWindow) mainWindow.webContents.toggleDevTools();
    });
  }

  // Right-click context menu — enabled in all builds during playtest phase
  const { Menu } = require('electron');
  mainWindow.webContents.on('context-menu', (_event, params) => {
    Menu.buildFromTemplate([
      { label: 'Inspect Element', click: () => {
        mainWindow.webContents.openDevTools({ mode: 'detach' });
        mainWindow.webContents.inspectElement(params.x, params.y);
      }},
      { label: 'Open DevTools', click: () => mainWindow.webContents.openDevTools({ mode: 'detach' }) },
      { type: 'separator' },
      { label: 'Reload', click: () => mainWindow.webContents.reload() },
      { label: 'Toggle Fullscreen', click: () => mainWindow.setFullScreen(!mainWindow.isFullScreen()) },
    ]).popup();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();  // no port needed — custom protocol handles serving
    }
  });
});

// Quit on every platform, macOS included: a game that lingers with no window
// keeps Steam showing "Running" (#192).
app.on('window-all-closed', () => {
  app.quit();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});
