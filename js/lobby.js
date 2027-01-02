// ============================================================
// LOBBY — UI controller for mode/role selection + connection
// ============================================================
//
// ═══════════════════════════════════════════════════════════════
// LOBBY COMPONENT CATALOG
// ═══════════════════════════════════════════════════════════════
//
// SCREENS (lobby steps, shown/hidden by _showStep):
//   #lobby-mode         — Mode selection (Solo / Ride Together)       back: none (root)
//   #lobby-level        — Level + difficulty selection (solo path)    back: #lobby-mode
//   #lobby-role         — Role selection (Captain / Stoker)           back: #lobby-mode
//   #lobby-host         — Captain waiting room (room code + QR)      back: #lobby-role
//   #lobby-join         — Stoker join room (code input / spinner)     back: #lobby-role
//   #lobby-room         — Multiplayer social room (players + PLAY)   back: leave room
//   (multiplayer reuses #lobby-level with START RIDE / wait text)
//
// SHARED COMPONENTS:
//   Level Card           — .level-card button, built by _buildLevelCards() / _buildRoomLevelCards()
//   Difficulty Selector  — #difficulty-selector, wired by _setupDifficultySelector()
//   Tutorial Level Card   — .level-card-tutorial, built in the LEVELS loop (dashed border)
//   Back Button          — .lobby-back per step, plus #lobby-fixed-back (non-gamepad)
//   Toggle Columns       — .lobby-left-col (help/leaderboard/profile)
//                          .lobby-right-col (joystick/motion/music)
//   Waiting Text         — .conn-status elements ("Waiting for captain...")
//
// GAMEPAD NAVIGATION:
//   _stepItems           — Map<step, focusableElements[]> — active nav items per step
//   _stepCenterItems     — Map<step, elements[]> — immutable center column items
//   _stepBack            — Map<step, backButton> — back button per step
//   _modeColumns         — 4-column layout [leftToggles, center, rightToggles, farRight];
//                          flattened into the spatial FocusController's scope
//   _stepFocus           — nav-core FocusController (spatial mode) driving all
//                          step nav; directions move to the nearest on-screen
//                          focusable by geometry (#318) — replaced _moveFocus/
//                          _moveColumn/_modeColIndex column math
//   _pollGamepadNav()    — RAF loop: modal branches + LB/RB, else _stepFocus.poll()
// ═══════════════════════════════════════════════════════════════

import { loadPair } from './slingshot-duo.js';
import { dailyLaunchStatus, launchMedal, loadSave as loadSlingSave, DAILY_LAUNCH_MEDALS } from './slingshot.js';
import * as THREE from 'three';
import { mirrorEnvTexture, isMirrorMaterial } from './mirror-env.js';
import { addBikeSparkle } from './bike-sparkle.js';

// #611 · the Gold Standard in the chooser preview (its exposure is brighter than the ride's)
const PREVIEW_GOLD_WARM = new THREE.Color(1.0, 0.8, 0.5);
const PREVIEW_GOLD_ENV = 0.8;
import { GOOSE_OUTFITS } from './goose-outfits.js';
import { seedKeptOutfits, lockedOutfits, outfitLockHint, rewardProgress, timeWarpProgress, playerBotsProgress, isMultiplayerAchievement } from './rewards.js';
import { ACHIEVEMENTS } from './achievement-defs.js';
import { SPECIAL_BIKE_KEYS, SPECIAL_BIKES, isSpecialBike, SOLO_FLIGHT_BIKE_KEY, bikeModelPathFor } from './special-bikes.js';
import { seedKeptBikes, HOLIDAY_BIKES, BIKE_ACHIEVEMENT_MAP, bikeUnlocked, earnedLine, holidayUnlocked, countBikeProgress, nextBikeGoal, nextBikeGoalText } from './bike-unlocks.js';
import { BikeCelebration, giftOutfit } from './bike-celebration.js';
import { BikeShowcase, showcaseLoader, seatOutfitRiders, applyPresetMaterials, loadStudioGoose, studioGooseFor, prefetchOutfitGeese } from './bike-showcase.js';
import { warmUp, WarmQueue } from './gpu-warmup.js';
import { makePedestal } from './bike-pedestal.js';
import { BOTS, BOT_IDS, NO_BOT, loadBotChoice, saveBotChoice, botStokerLook } from './player-bots.js';
import { resolveRider } from './goose-outfits.js';
import { withGrandmaFinished } from './achievement-defs.js';
import { RACE_TIERS, botTeamFor, botTeamName, loadRaceChoice, saveRaceChoice, raceableLevel } from './bot-race.js';
import { boneFilterFor, trackBone } from './goose-rider-clips.js';
import { PARTNER_LEFT_REASON } from './network-manager.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { InputManager } from './input-manager.js';
import { getSeatLooks, getChooserGeese, isMobile, isTV, RELAY_URL, BIKE_MODEL_PATH, GOOSE_BIKE_MODEL_PATH, CHOOSER_MODEL_PATH, TUNE, GUEST_NAME, applySteeringFeel, feelTuning, snapshotTuningBase, saveSteeringFeelPref, BALANCE_DEFAULTS } from './config.js';
import { getCurrentTier } from './quality.js';
import { LEVELS, getMedals } from './race-config.js';
import { makePlacementSalt, dailyKey, dailySeed, seedFromKey } from './daily-seed.js';
import { escapeHtml } from './escape-html.js';
import { playDayKey, warpDays, warpForward, leaveWarp, canWarpForward, warpLine, MAX_WARP_DAYS } from './time-warp.js';
import { planRoute, planExplore, skipLabel, isValidPoint, interpolate, formatDistance, CAP_HALF_M, shortPlace } from './tourist-route.js';
import { cleanText, cleanPlace } from './remote-safe.js';
import { getMapsApiKey, geocodeAddress, resolveOriginAt, touristLookupMessage, setLookupReporter } from './tourist-config.js';
import { setTilesSessionHooks, hasLiveTilesSession } from './tourist-tiles-session.js';
import { TOURIST_USAGE_KEY, readUsage, mergeUsage, sessionGate, countSession, noteAddresses, storeWithUsage, sessionText } from './tourist-limits.js';
/** Tourist's "experimental" note: '1' = don't show it again. */
const TOURIST_NOTE_OFF_KEY = 'tandemonium_tourist_note_off';
/** Map Tourist: the player's own places and the week's count of new ones (this device). */
const TOURIST_STORE_KEY = 'tandemonium_tourist_places';
import { SCENIC_PLACES, planForPlace, rideKind, emptyStore, readStore, newPlaceGate, countNewPlaces, limitText,
  knownPoint, rememberPlace, placeLabel } from './tourist-places.js';
import {
  resolveDailyLevel, browserStore, nextRoadTime,
  ridesStarted, formatDayLabel
} from './daily-ride.js';
import * as records from './records.js';
import { isTutorialDone, tutorialStore } from './tutorial-progress.js';
import { AuthManager, identityPictures } from './auth.js';
// lab #146 · the Profile card's sign-in buttons and login lines are the shared elements
import '../shared/identity/elements/uf-signin.js';
import '../shared/identity/elements/uf-profile-card.js';
import qrcode from '../shared/ui/third_party/qrcode-generator.js';
import { SeatAccounts } from './seat-accounts.js';
import { SeatAchievements } from './seat-achievements.js';
import { API_BASE } from './config.js';

/** #612 · the Steam "Link Discord" prompt shows at most once a week. */
const LINK_PROMPT_SNOOZE_KEY = 'tandemonium_link_discord_prompt_until';
const LINK_PROMPT_SNOOZE_MS = 7 * 24 * 3600 * 1000;
import { LicenseManager } from './license.js';
import { AchievementManager, showInfoToast } from './achievements.js';
import * as analytics from './analytics.js';
import { SteamJoin } from './steam-join.js';
import { ControllerRegistry } from '../shared/drivers/controller-registry.js';
import { GyroTip, gyroOptionAvailable } from './gyro-tip.js';
import { SteamInputNotice, replayedSteamInputCheck } from './steam-input-notice.js';
import { isHidEntryAvailable } from '../shared/manager.js';
import { identityOf, identifyGamepadId, identifyHidDevice, KEYBOARD_IDENTITY } from '../shared/device-identity.js';
import { slotIn, slotHasController, slotIsPhone, placeNumber, backToOneTeam, bindGamepadIn, bindHidDeviceIn, bindFirstAvailableGamepadIn, leavePlace } from './controller-places.js';
import { prettyGamepadName, prettyHidName, hidDeviceIdentity, slotIdentityHidFirst, fixRosterRow, versusJoinSeat, lowestFreePlayerNumber } from './lobby/controller-labels.js';
import { ROSTER_LABELS } from './lobby/roster-labels.js';
import { isJoinPress } from './lobby/join-poll.js';
import { RowFocusController as FocusController, scrollWithStick, scrollPage } from './row-focus.js';   // #517: nearest-row up/down + scroll-into-view over the kit's controller
import { canQuitApp, requestAppQuit } from './app-quit.js';
import { previewFov } from './lobby/preview-fit.js';   // #521: keep the whole bike across a taller box
import { RoomStore } from './lobby/room-store.js';
import { RoomProtocol, ROOM_MSG, personToWire, partnerPersonFromProfile } from './lobby/room-protocol.js';
import { NetSession } from './lobby/net-session.js';
import { RoomSession } from './lobby/room-session.js';   // #346: create / join / rejoin / leave
import { IdleWatch, ActivityPinger, ROOM_WAIT_COPY, otherRole } from './lobby/room-wait.js';   // #694: who / how long / what you can do
import { isRoomCode } from './lobby/room-protocol.js';   // #667
import { RoomMove, watchMoveNet, closeQuietly } from './lobby/room-move.js';   // #667 HOST INSTEAD
import { NetworkManager } from './network-manager.js';   // #667: the new room's transport, opened beside the old
import { wireRoleOf } from './net/wire-role.js';   // rooms wire version 2: first / second on the wire
import { canHostInstead } from './edition.js';   // #667
import { renderRoomQR, joinUrl } from './lobby/room-qr.js';
import { isDemoEdition, getEditionRules, levelAllowed, carriedQuery, dailyRideGate, bikeAllowed } from './edition.js';
import { mergeRoomRules, roomProfileFields, partnerFromProfile, levelSyncVerdict, roomBadge } from './edition.js'; // PR #397 M1, #666
import { versusBotAllowed } from './versus/versus-bot.js';
import { loadWallet, browserStore as walletStore } from './wallet.js';
import { playerLooks, padKeyFor, vidPidFromGamepadId, lookToWire, lookFromWire, lookColourway, LED_COLOURS } from './player-look.js';   // #548
import { colourwaysFor } from './goose-colourways.js';   // #672
import { getP1Look } from './config.js';   // #672
import { DressingRoom } from './dressing-room.js';   // #548
import { ControllerSettings, settingsKeyFor } from './controller-settings.js';   // #646
import { PlayersSheet, applyPadSettings } from './players-sheet.js';   // #646
import { DressingRoomPreview } from './dressing-room-preview.js';   // #548

/** #576 · the difficulty a leaderboard row was ridden on. */
const DIFF_LABEL = { chill: 'Chill', adventurous: 'Adventurous', daredevil: 'Daredevil' };

const DEFAULT_AVATAR_SVG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 80 80'%3E%3Ccircle cx='40' cy='30' r='14' fill='%23666'/%3E%3Cellipse cx='40' cy='72' rx='24' ry='18' fill='%23666'/%3E%3C/svg%3E";

/** Pete 2026-11-07: the rider's last difficulty pick (the Daily Ride starts on it, else Adventurous). */
const DIFFICULTY_PREF_KEY = 'tandemonium_difficulty';

/** Mark one difficulty selected on every selector (solo + room). */
function diffSelect(diff) {
  document.querySelectorAll('.difficulty-btn').forEach(b => b.classList.toggle('selected', b.dataset.difficulty === diff));
}

// Pete, 2026-11-09: the chooser turns to the next bike every 5 s until Player 1 takes it (_startChooserAttract)
const CHOOSER_ATTRACT_MS = 5000;
// the player's bike, remembered between sessions
const BIKE_PICK_KEY = 'tandemonium_bike_pick';

const BIKE_NAMES = {
  default: "Grandma's Classic",
  bike_orange: 'Marmalade Express',
  bike_magenta: 'Berry Blaster',
  bike_red: 'Cherry Bomb',
  bike_blue: 'Ocean Breeze',
  bike_green: 'Jungle Cruiser',
  bike_yellow: 'Banana Delivery',
  bike_christmas: 'Christmas Cruiser',
  bike_newyears: 'New Year Rider',
  bike_birthday: 'Birthday Express',
  solo_flight: 'Solo Flight',   // #611 · special bikes (their own models, js/special-bikes.js)
  time_warp: 'Time Warp',
  gold_standard: 'Gold Standard',
};


// #736 · which bikes unlock when (colour bikes by achievement count, holiday bikes by Grandma's finishes):
// js/bike-unlocks.js, shared with the "New bike!" celebration.

export class Lobby {
  constructor({ onSolo, onMultiplayerReady, onLocalReady, onVersusReady, onTouristReady, onSlingshotReady, onGarage, input, controllerManager, achievements }) {
    this.onSolo = onSolo;
    this.onSlingshotReady = onSlingshotReady || (() => {});
    this.onGarage = onGarage || (() => {});   // #400 D4 · the one garage
    this.onTouristReady = onTouristReady || (() => {});   // E-6
    this.onMultiplayerReady = onMultiplayerReady;
    this.onLocalReady = onLocalReady;
    this.onVersusReady = onVersusReady;
    this.input = input; // P1 InputManager (slot-bound via ControllerManager)
    // Lab #196 · what the menus read: the host's controller (Game.menuInput, set by setMenuInput).
    // Player 1's input until then, and whenever the host is Player 1 (nearly always).
    this.menuInput = input;
    this.controllerManager = controllerManager; // shared with Game
    // Teams live in the lab (controller-core 0.12, lab #176): see _beginVersusTeams.
    this._versusLab = false;
    this._orderingTeams = false;
    if (controllerManager && controllerManager.on) {
      controllerManager.on('player-added-to-team', () => this._orderLabTeams());
      controllerManager.on('player-controller-slot-bound', ({ slot }) => this._versusOnSlotBound(slot));
      controllerManager.on('controller-refused', ({ controller }) => this._versusOnRefused(controller));
    }
    // Room network session: owns the NetworkManager instance + the stale-
    // callback epoch guard. `this.net` is a getter/setter over it, so every
    // existing `this.net.*` read/write is unchanged. (#318 Step 3)
    this._netSession = new NetSession();
    // #346: a retired room transport (left, replaced, moved) is handed to the game to let go of.
    this._netSession.onRetire = (net) => { if (this.onRoomNetRetired) this.onRoomNetRetired(net); };
    // Recent-room persistence (rejoin UX) — pure localStorage layer. (#318 Step 3)
    this._roomStore = new RoomStore();
    // #694 F · is the connected partner idle on the room screens? (their ACTIVITY pings + any room
    // message), and this side's own throttled pings (at most one per few seconds, only after
    // this player did something).
    this._partnerIdle = new IdleWatch();
    this._activity = new ActivityPinger({
      send: () => { if (this.net && this.net.connected) this.net.sendProfile(RoomProtocol.activity()); },
    });
    const markActive = () => this._activity.mark();
    for (const ev of ['keydown', 'pointerdown', 'touchstart', 'wheel']) {
      try { window.addEventListener(ev, markActive, { capture: true, passive: true }); } catch (e) { /* no window */ }
    }
    this._roomActivityTimer = setInterval(() => this._tickRoomActivity(), 500);
    // The online room's lifecycle (create / join / rejoin / leave), behind a small host
    // interface (_roomSessionHost). (#346)
    this._roomSession = new RoomSession({
      netSession: this._netSession,
      store: this._roomStore,
      relayUrl: RELAY_URL,
      auth: {   // read at call time: this.auth is made later, and smokes stub its methods
        getRelayToken: (code, role) => this.auth.getRelayToken(code, role),
        ensureValidToken: () => this.auth.ensureValidToken(),
      },
      analytics,
      host: this._roomSessionHost(),
    });
    this.selectedLevel = LEVELS.find(l => !l.isTutorial) || LEVELS[0]; // default to first non-tutorial level
    this._forceWizard = false;
    this.selectedPresetKey = 'default';
    this.selectedDifficulty = 'chill'; // 'chill' | 'adventurous' | 'daredevil'
    this._pendingMode = null; // 'solo' | 'multiplayer' | 'local' | 'versus', set during level selection

    // Local multiplayer (JOIN RIDE on host page): second InputManager is created
    // here when P2 presses JOIN RIDE, then handed off to the game via onLocalReady.
    this._localP2InputManager = null;
    this._localP2Type = null; // 'gamepad' | 'keyboard'
    this._localJoinMonitorRAF = null;

    // Versus (local split-screen team racing): 2-4 players, each entry
    // { n, type: 'gamepad'|'keyboard', gpIndex, slotId, name, team: 'A'|'B', input }.
    // P1 auto-joins on entering the versus step; others join by pressing A
    // on an unclaimed pad (or the keyboard button). Handed to the game via
    // onVersusReady({ teams }) on START RIDE.
    this._versusPlayers = [];
    this._versusMonitorRAF = null;
    // Pete, 2026-11-09: each versus team's bike (its team paint until its captain picks another)
    this._versusBikes = { A: 'bike_blue', B: 'bike_red' };
    this._versusPrevButtons = new Map(); // candidate key / member n -> { a, left, right }
    this._versusLastCardsKey = null;
    this._versusKeyHandler = null;
    this._versusCandidates = []; // detected-but-unjoined controllers (all sources)
    // Stable per-device ids for candidate keys — two identical pads (e.g.
    // a pair of DualSenses) share vendor/product/name and would otherwise
    // collide in the edge-detect map.
    this._versusDeviceIds = new WeakMap();
    this._versusNextDeviceId = 1;
    this._localLastUnclaimedGp = null;  // last detected unclaimed gamepad index
    this._localLastJoinState = null;    // cached state string for dirty-checking
    // WebHID device cache for P2 detection (async getDevices() can't run per-frame)
    this._cachedHIDDevices = null;
    this._hidCacheTime = 0;

    this.lobbyEl = document.getElementById('lobby');
    this.modeStep = document.getElementById('lobby-mode');
    this.levelStep = document.getElementById('lobby-level');
    this.roleStep = document.getElementById('lobby-role');
    this.hostStep = document.getElementById('lobby-host');
    this.joinStep = document.getElementById('lobby-join');
    this.versusStep = document.getElementById('lobby-versus');
    this.versusBotsStep = document.getElementById('lobby-versus-bots');   // Pete, 2026-11-18: VERSUS BOTS
    this.touristStep = document.getElementById('lobby-tourist');   // E-6
    this._roomRole = null; // 'captain' | 'stoker'

    // Permission toggle buttons
    this.toggleAll = document.getElementById('toggle-all');
    this.toggleMotion = document.getElementById('toggle-motion');
    this.toggleJoystick = document.getElementById('toggle-joystick');
    this.toggleMusic = document.getElementById('toggle-music');
    this.toggleHelp = document.getElementById('toggle-help');
    this.helpModal = document.getElementById('help-modal');
    this.toggleProfile = document.getElementById('toggle-profile');
    this.toggleLeaderboard = document.getElementById('toggle-leaderboard');
    this.toggleAchievements = document.getElementById('toggle-achievements');   // #540
    this.motionActive = false;
    this.joystickActive = true; // joystick steering on by default when gamepad connected
    this._motionPermitted = false;
    this._permissionsChecked = false;

    // Music toggle (not a permission — just on/off, persisted in localStorage)
    this.musicActive = localStorage.getItem('tandemonium_music') !== 'off';
    // Sync: if volume was set to Mute, treat music as inactive
    const initSavedVol = localStorage.getItem('tandemonium_music_volume');
    if (initSavedVol !== null && parseFloat(initSavedVol) === 0) {
      this.musicActive = false;
    }
    this._setToggleActive('music', this.musicActive);
    this.onMusicChanged = null; // callback set by Game

    // Volume control (discrete levels, persisted in localStorage, default 0.18)
    const volPresets = [0, 0.10, 0.18, 0.40];
    const savedVol = localStorage.getItem('tandemonium_music_volume');
    let rawVol = savedVol !== null ? parseFloat(savedVol) : 0.18;
    // Snap to nearest preset
    this.musicVolume = volPresets.reduce((a, b) => Math.abs(b - rawVol) < Math.abs(a - rawVol) ? b : a);
    this.onVolumeChanged = null; // callback set by Game
    this._volumePicker = document.getElementById('volume-picker');
    this._volBtns = this._volumePicker.querySelectorAll('.vol-btn');
    this._longPressTimer = null;
    this._updateVolumeUI();

    // Gamepad navigation state
    this._currentStep = null;
    // <uf-flow id="lobby-flow"> owns which step is visible. _showStep() asks it
    // to navigate; the change event runs that step's side effects
    // (_onStepShown) — so a step shown by any route gets the same treatment.
    /** @type {import('../shared/ui/elements/uf-flow.js').UfFlow} */
    this._flow = /** @type {any} */ (document.getElementById('lobby-flow'));
    this._flow.addEventListener('uf-flow:change', (e) => {
      const d = /** @type {CustomEvent} */ (e).detail;
      this._onStepShown(document.getElementById(d.to), d.from ? document.getElementById(d.from) : null);
      this._syncSystemBar();
    });
    this._pollRafId = null;
    // Step navigation (mode/level/role/host/join/room) now uses the shared
    // nav-core FocusController in spatial mode (#318): directions move to the
    // nearest on-screen focusable, dissolving the old _modeColumns/_moveColumn/
    // _modeColIndex column math and the difficulty-sibling special-casing.
    // The "one confirm per physical A press" gate that kills the popup flash
    // (a held press bleeding a second confirm into the scope it just opened)
    // now lives inside FocusController itself — armed on scope entry + after
    // each confirm, cleared only on an observed A release — so every call site
    // inherits it; no shared lobby-level gate needed. (#318)
    this._stepFocus = new FocusController({
      input: this.input,
      onConfirm: (el) => { if (el.tagName === 'INPUT') el.focus(); else el.click(); },
      onBack: () => this._goBack(),
    });
    this._stepNavRanLastFrame = false; // for reprime() on modal→step transitions
    // Shared controller for the linear modal lists (profile popup, rejoin
    // overlay). Vertical nav; B runs a per-modal back action set on open.
    // (Leaderboard/help/spinner stay on their bespoke branches — 2D table,
    // scroll-only, and character-wheel input don't fit a flat list.)
    this._modalFocus = new FocusController({
      input: this.input,
      orientation: 'vertical',
      onBack: () => { if (this._modalBack) this._modalBack(); },
      // #517: d-pad past the leaderboard's last row scrolls its sheet.
      onEdge: (dir) => {
        if (this._activeModal === 'leaderboard' && this._leaderboardSheet) scrollPage(this._leaderboardSheet.body, dir);
        else if (this._activeModal === 'achievements' && this._achievementsSheet) scrollPage(this._achievementsSheet.body, dir);   // #540
      },
      // Steam playtest 2026-11-07: hold the d-pad / left stick to run down the 100 achievements.
      repeat: () => this._activeModal === 'achievements',
    });
    this._activeModal = null; // 'profile' | 'volume' | 'leaderboard' | null
    this._modalBack = null;
    // #548 · the Dressing Room (js/dressing-room.js) while it is open: every seated player's card,
    // each driven by its own pad. Null when closed.
    this._room = null;
    this._gpPrevY = false;
    this._gpPrevUp = false;
    this._gpPrevUp = false;
    this._gpPrevDown = false;
    this._gpPrevA = false;
    this._gpPrevB = false;
    this._gpPrevLeft = false;
    this._gpPrevRight = false;

    // Gamepad code spinner state
    this._spinnerChars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    this._spinnerValues = [0, 0, 0, 0]; // indices into _spinnerChars
    this._spinnerSlot = 0; // which of the 4 slots is active
    this._spinnerActive = false; // true when spinners are visible
    this._spinnerRepeatTimer = null;
    this._spinnerRepeatInterval = null;

    // Column-based navigation for mode step
    this._modeColumns = [
      [this.toggleHelp, this.toggleLeaderboard, this.toggleAchievements, this.toggleProfile],
      [document.getElementById('btn-together'), document.getElementById('btn-solo'), document.getElementById('btn-mode-connect-hid'), document.getElementById('btn-mode-phone')].filter(Boolean),
      [this.toggleAll],
      [this.toggleJoystick, this.toggleMotion, this.toggleMusic],
    ];
    this._modeCol = 1;

    // Per-step focusable items and back buttons
    this._stepItems = new Map();
    this._stepCenterItems = new Map(); // immutable center-column items per step
    this._stepBack = new Map();
    this._stepItems.set(this.modeStep, this._modeColumns[1]);
    this._stepCenterItems.set(this.modeStep, this._modeColumns[1]);
    const roleItems = [
      document.getElementById('btn-captain'),
      document.getElementById('btn-stoker'),
      document.getElementById('btn-versus'),
      document.getElementById('btn-versus-bots'),
      document.getElementById('btn-back-mode'),
    ];
    this._stepItems.set(this.roleStep, roleItems);
    this._stepCenterItems.set(this.roleStep, roleItems);
    const versusItems = [
      document.getElementById('btn-versus-join-kb'),
      document.getElementById('btn-versus-controllers'),
      document.getElementById('btn-versus-connect-hid'),
      document.getElementById('btn-versus-join-phone'),   // #562
      document.getElementById('btn-versus-continue'),
      document.getElementById('btn-back-versus'),
    ];
    this._stepItems.set(this.versusStep, versusItems);
    this._stepCenterItems.set(this.versusStep, versusItems);
    const hostItems = [
      document.getElementById('btn-host-room-code'),   // #563
      document.getElementById('btn-back-role-host'),
    ].filter(Boolean);
    // Online / Local CHOOSE LEVEL: enabled once there are two players
    // (_refreshHostNext rebuilds this list when one becomes usable).
    this._stepItems.set(this.hostStep, hostItems);
    this._stepCenterItems.set(this.hostStep, hostItems);
    const joinItems = [
      document.getElementById('room-code-input'),
      document.getElementById('btn-join'),
      document.getElementById('btn-back-role-join'),
    ];
    this._stepItems.set(this.joinStep, joinItems);
    this._stepCenterItems.set(this.joinStep, joinItems);
    this._stepBack.set(this.modeStep, null);
    this._stepBack.set(this.roleStep, document.getElementById('btn-back-mode'));
    this._stepBack.set(this.hostStep, document.getElementById('btn-back-role-host'));
    this._stepBack.set(this.joinStep, document.getElementById('btn-back-role-join'));
    this._stepBack.set(this.versusStep, document.getElementById('btn-back-versus'));
    this._stepBack.set(this.versusBotsStep, document.getElementById('btn-back-versus-bots'));
    // #400: Tourist's inline Back is hidden by .lobby-step .lobby-back like every
    // step's; registering it drives the fixed bottom Back (and gamepad B).
    this._stepBack.set(this.touristStep, document.getElementById('btn-back-tourist'));

    // Fixed back button (non-gamepad, stays at bottom of steps column)
    this._fixedBackBtn = document.getElementById('lobby-fixed-back');

    // Default focus index per step (0 if not specified)
    this._stepDefaultFocus = new Map();
    this._stepDefaultFocus.set(this.modeStep, 0); // RIDE TOGETHER

    // Desktop/TV system bar + Controls sheet (#428 layout A).
    this._initSystemBar();

    // Bike carousel state
    this.selectedPreset = null; // null = default, or preset data object
    this._presetKeys = ['default'];
    this._presetData = {};
    this._presetIndex = 0;
    this._previewRafId = null;
    this._previewModel = null;
    this._previewPivot = null;
    this._previewOriginalMats = null;
    // #644 · the player bot on Solo Flight's back seat (Bolt / Rivet / Sprocket), saved per device
    this.selectedBot = loadBotChoice(typeof localStorage !== 'undefined' ? localStorage : null);
    // #644 step 2 · race a bot ghost team on Solo Flight: 'off' | 'easy' | 'medium' | 'hard', saved per device
    this.selectedRace = loadRaceChoice(typeof localStorage !== 'undefined' ? localStorage : null);

    // Leaderboard state
    this._lbMainTab = 'you';    // 'solo' | 'together' | 'you'
    this._lbSubLevel = LEVELS[0].id;
    // One achievement list for the whole game: the game's own (sign-in merges, sign-out clears and
    // ride unlocks all touch the same list). A second copy here re-awarded a signed-in player's
    // achievements at the next ride start and saved over the merged list.
    this._achievements = achievements || new AchievementManager();
    // #736 · holiday outfits the players already wear stay theirs (recorded once)
    try { seedKeptOutfits(GOOSE_OUTFITS, [1, 2, 3, 4].map((n) => playerLooks.get(n).outfit)); } catch (e) { /* looks not ready */ }
    // #736 · "New bike!" — each bike that unlocks is celebrated once, at a calm moment
    this.bikeCelebration = new BikeCelebration({
      showcase: () => new BikeShowcase(this._presetData),   // the turning bikes on the cards
      onShown: (info) => { try { analytics.trackEvent('bike_unlock_shown', { bikes: info.bikes.join(','), welcome: info.welcome ? info.welcome.kind : '' }); } catch (e) {} },
    });
    this._avatarCache = new Map(); // originalUrl → blobUrl (fetched once per session)

    // Auth (after _avatarCache — _setupAuth triggers updateUI which reads the cache)
    this.auth = new AuthManager();
    // Achievements push to the backend via the identity (token provider), so
    // auth no longer reaches into achievements. (#318 Step 4)
    this._achievements.setIdentity(this.auth);

    // Steam: bypass LicenseManager when Steam ownership is confirmed
    // Initialize with a default license so code that reads this.license.isLicensed
    // before _initSteamLicense completes doesn't crash.
    this._isSteam = false;
    this.license = new LicenseManager(this.auth);
    this._steamReady = this._initSteamLicense().then(() => this._setupAuth());

    this._setup();
    this._buildLeaderboardTabs();
    this._initBikeCarousel();
    this._setupGamepadHotSwap();



    // Lobby is visible by default on page load (show() is only called on
    // re-entry from gameplay), so start gamepad nav now and set initial step.
    this._currentStep = this.modeStep;
    this._startGamepadNav();

    // Auto-join must run AFTER _currentStep is set so _showStep can override it
    this._checkAutoJoin();
    this._checkPermissionStates();

    // "Tap/Press to Start" overlay — unlocks audio autoplay + activates gamepad.
    // On desktop: shows "Press any button to start" and polls for controller input.
    // On mobile: shows "Tap to Start" for audio unlock.
    // Only shown once ever; after first dismissal, localStorage flag prevents it.
    this._tapOverlay = document.getElementById('tap-to-start');
    if (this._tapOverlay) {
      if (isMobile) {
        // Mobile: the old "Tap to Start" tap-gate is obsolete. iOS motion
        // permission is now requested from a real gesture at ride start
        // (game.js doStart) and audio unlocks on the first lobby interaction,
        // so no boot gesture is needed. The overlay is now purely a "Loading…"
        // veil (label set by the boot script) that auto-dismisses once the page
        // finishes loading — no tap. _toggleAll is intentionally NOT called
        // here: a non-gesture requestPermission() is rejected by iOS anyway.
        const lift = () => {
          const o = this._tapOverlay;
          if (!o) return;
          this._tapOverlay = null;
          o.classList.add('fade-out');
          setTimeout(() => o.remove(), 400);
        };
        if (document.readyState === 'complete') requestAnimationFrame(lift);
        else window.addEventListener('load', () => requestAnimationFrame(lift), { once: true });
        setTimeout(lift, 4000); // safety: never let the veil dead-end (see #350)
      } else if (localStorage.getItem('tandemonium_started')) {
        this._tapOverlay.remove();
        this._tapOverlay = null;
        // Subsequent-launch case: the tap overlay was dismissed in a
        // previous session, so _dismissTapOverlay will never fire again.
        // Run the desktop gamepad detection flow directly so the HID
        // bootstrap still has a chance to claim a DualSense that's
        // stuck in 0x31 full-report mode from the previous session —
        // otherwise the user has to power-cycle the controller on
        // every app restart to force it back into Chromium-visible
        // compat mode.
        this._runDesktopGamepadDetection();
      } else {
        this._tapOverlay.addEventListener('click', () => this._dismissTapOverlay(), { once: true });
      }
    }

    // iOS stale-tab recovery: detect when tab resumes and check if
    // the motion sensors were suspended by the OS.
    this._tabHiddenAt = 0;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this._tabHiddenAt = Date.now();
      } else if (document.visibilityState === 'visible') {
        this._onTabResume();
      }
    });
  }

  _dismissTapOverlay() {
    if (!this._tapOverlay) return;
    const overlay = this._tapOverlay;
    this._tapOverlay = null;
    localStorage.setItem('tandemonium_started', '1');

    // Any non-mobile platform (Electron, Chrome desktop, Edge desktop) uses
    // the gamepad-detection poll. The old isDesktop check excluded regular
    // browsers, which meant the web-deployed game never auto-claimed P1 —
    // menu-nav stayed keyboard-only and the gyro toggle never appeared.
    if (!isMobile) {
      console.log('Desktop: overlay dismissed, activating gamepad...');
      this._runDesktopGamepadDetection();
    } else {
      // Mobile/browser: request motion (ALL covers motion + music)
      this._toggleAll();
      if (this.musicActive && this.onMusicChanged) {
        this.onMusicChanged(true);
      }
    }

    // Fade out and remove
    overlay.classList.add('fade-out');
    setTimeout(() => overlay.remove(), 400);
  }

  /**
   * Desktop gamepad detection loop. Polls navigator.getGamepads() for up
   * to 2 seconds, nudging ControllerManager to claim P1 to the first live
   * pad as soon as one is visible. The ControllerManager's HID pool
   * (populated at boot via autoPoolApprovedHid) also handles the
   * "previously-paired DualSense stuck in 0x31 mode and invisible to
   * Chromium's Gamepad API" recovery case automatically — its entry is
   * already in the pool, so claim via synthetic-activity detection works
   * from the very first frame.
   */
  _runDesktopGamepadDetection() {
    // Poll every 100ms for up to 2s, nudging ControllerManager to claim
    // P1 to the first live pad as soon as one is present. Matches the
    // old detectGamepad behavior of "P1 auto-claims on pad plug-in".
    let attempts = 0;
    const pollForPad = () => {
      // #908 · a phone controller's slot takes place P1 too, here or kept while it is away.
      if (slotIn(this.controllerManager, 'P1') || this.controllerManager.hostPrompt) return;   // lab #196: explicit during the prompt
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const claimed = bindFirstAvailableGamepadIn(this.controllerManager, 'P1', pads);
      if (claimed) return;
      if (++attempts < 20) setTimeout(pollForPad, 100);
    };
    setTimeout(pollForPad, 200);

    // ControllerManager owns claim detection + HID pool + gyro fusion —
    // we just watch P1's slot here for UI side-effects.
    //  - 'claimed' event: show the joystick toggle + flip music once
    //    (first claim only; further claims re-fire this event for
    //    re-attach scenarios but the UI is already in the right state)
    //  - 'hid-bound' event: HID attaches either synchronously with claim
    //    (pool had a matching entry) or later (user grants HID via
    //    requestDevice, hot-plug, Electron auto-attach); arm the motion
    //    toggle whenever it fires.
    // A PlayerControllerSlot exists from bind to unbind, so this hears the manager: a slot
    // was bound in place P1 ('claimed'), or its kept slot's controller came back ('claimed'
    // again), and then that slot's own 'hid-bound'. A slot bound with its WebHID source
    // already attached gets 'hid-bound' first, the order the place's own events had.
    let joystickShown = false;
    const mgrP1 = this.controllerManager;
    const onP1Slot = (slot, reason) => {
      if (slotIsPhone(slot)) return;   // #908 · Player 1's phone: none of a pad's toggles
      if (reason === 'claimed') {
        if (!joystickShown) {
          joystickShown = true;
          this.toggleJoystick.style.display = '';
          this._setToggleActive('joystick', this.joystickActive);
          // Only start music if the user actually has it toggled on.
          // Previously this fired unconditionally, which both forced music
          // to play when the toggle was off and made playback depend on
          // controller recognition. Music is now controlled by musicActive
          // + the standard gesture handlers in game.js.
          if (this.musicActive && this.onMusicChanged) this.onMusicChanged(true);
        }
        // Motion-toggle visibility: the claimed pad's id tells us whether
        // the controller has gyro, BEFORE HID is attached. Show the toggle
        // (in OFF state) so the user has a clickable affordance to grant
        // WebHID permission; _toggleMotion's first-click path calls
        // manager.connectHidDevice() for place P1, which in Electron auto-approves
        // invisibly and in a browser shows the HID picker.
        const info = slot.controllerLabel
          ? ControllerRegistry.identifyFromGamepadId(slot.controllerLabel)
          : null;
        if (info?.hasGyro) {
          // Gyro on by default (#428): bind an already-granted device now, no
          // gesture needed (connectHidDevice with prompt:false only pools what
          // getDevices returns). 'hid-bound' below then switches motion on.
          if (!slot.hidDevice && navigator.hid && this.controllerManager.connectHidDevice) {
            this.controllerManager.connectHidDevice({ prompt: false, playerControllerSlot: 'P1' }).catch(() => {});
          }
          this._showMotionToggle();
          // Reflect HID state in the active class: green when bound, off
          // (greyed) otherwise so the user knows it needs a click.
          this._setToggleActive('motion', !!slot.hidDevice);
        }
        // If HID was attached synchronously (pool hit), arm motion now.
        if (slot.hidDevice && !this._motionPermitted) {
          this._motionPermitted = true;
          this.motionActive = true;
          if (this.input) this.input.motionEnabled = true;
          this._setToggleActive('motion', true);
          this._joystickOffForGyro();
        }
      } else if (reason === 'hid-bound' && !this._motionPermitted) {
        this._motionPermitted = true;
        this.motionActive = true;
        if (this.input) this.input.motionEnabled = true;
        this._showMotionToggle();
        this._setToggleActive('motion', true);
        this._joystickOffForGyro();
      }
    };
    const followP1 = (slot) => {
      if (slot.hidDevice) onP1Slot(slot, 'hid-bound');
      onP1Slot(slot, 'claimed');
      slot.on((s, event) => { if (event === 'hid-bound') onP1Slot(s, 'hid-bound'); });
    };
    mgrP1.on('player-controller-slot-bound', ({ slot }) => { if (slot.id === 'P1') followP1(slot); });
    mgrP1.on('controller-availability-changed', ({ controller, available }) => {
      const slot = available ? mgrP1.playerControllerSlotOf(controller) : null;
      if (slot && slot.id === 'P1') onP1Slot(slot, 'claimed');
    });
    // A slot bound before this ran (not at boot today) is followed for its WebHID source.
    const p1Now = slotIn(mgrP1, 'P1');
    if (p1Now) p1Now.on((s, event) => { if (event === 'hid-bound') onP1Slot(s, 'hid-bound'); });
  }

  // ── iOS stale-tab recovery ──────────────────────────────────

  _onTabResume() {
    // Only check if the tab was hidden for more than 5 seconds
    if (this._tabHiddenAt && Date.now() - this._tabHiddenAt < 5000) return;

    // Check if motion data stopped flowing (iOS may suspend sensors)
    if (this.motionActive && this.input && this.input.motionEnabled) {
      const hadMotion = this.input.motionEnabled;
      // Wait briefly to see if motion events resume
      setTimeout(() => {
        // If rawGamma hasn't changed, sensors may be suspended
        const before = this.input.rawGamma;
        setTimeout(() => {
          if (hadMotion && this.input.rawGamma === before && this.motionActive) {
            // Sensors might be stale — don't show overlay for motion alone,
            // but reset the motion permission so re-tapping will re-request
            this._motionPermitted = false;
            this.motionActive = false;
            this.input.motionEnabled = false;
            this._setToggleActive('motion', false);
          }
        }, 500);
      }, 200);
    }
  }

  show() {
    this.lobbyEl.style.display = '';
    // Back from a ride: a versus race is over, so the lab is one team of two again.
    this._endVersusTeams();
    // Refresh achievements and bike unlock state earned during the ride
    if (this._achievements) this._achievements.reload();
    this._renderAchievements();
    this._applyPresetToPreview();
    // Rebuild level cards to reflect newly unlocked levels
    this._rebuildLevelCards();
    this._refreshWallet();   // #400 D4: what the last ride paid
    this._showStep(this.modeStep);
    this._startGamepadNav();
    this._checkPermissionStates();
    if (this._previewModel) this._startPreviewLoop();
  }

  /**
   * Transition to a lobby step. Handles: hiding all other steps, toggle column
   * visibility (hidden on join), bike carousel visibility (hidden on level steps),
   * difficulty selector visibility, fixed back button text, column nav reset,
   * card header update, and initial gamepad focus.
   * @param {HTMLElement} step — the step div to show (e.g. this.levelStep)
   */
  /**
   * Show a lobby step. The flow does the showing; _onStepShown (via the
   * flow's change event) does everything else. Re-showing the current step
   * re-runs its side effects, as it always did (cards rebuilt, then shown).
   */
  _showStep(step) {
    if (!step) return;
    if (this._flow.current === step.id) { this._onStepShown(step, step); return; }
    this._flow.go(step.id, { push: false });   // lobby back buttons own "back"; no flow history
  }

  _onStepShown(step, prevStep) {
    // Restore toggle columns and clean up spinners if leaving join step
    if (this._currentStep === this.joinStep && step !== this.joinStep) {
      this._lastFailedCode = null;
      this._spinnerStopRepeat();
      if (this._spinnerActive) this._showSpinners(false);
      const leftCol = document.querySelector('.lobby-left-col');
      const rightCol = document.querySelector('.lobby-right-col');
      if (leftCol) leftCol.style.display = '';
      if (rightCol) rightCol.style.display = '';
      const backHint = document.getElementById('gamepad-back-hint');
      if (backHint) { backHint.style.display = ''; backHint.style.visibility = ''; }
    }
    this._clearFocusHighlight();
    this._currentStep = step;
    if (step === this.hostStep || step === this.modeStep) this._hostBotRide = false;   // a bot ride starts from the room's CHOOSE LEVEL
    if (step === this.modeStep) this._scheduleMenuBikeCheck();   // #736 · back on the main menu: any new bike
    if (step === this.modeStep) this._gyroTip?.arm();   // #820
    if (step === this.modeStep) this._steamInputNotice?.arm();
    if (this._inSeatRoom() && !this._bikeRideable(this._presetKeys[this._presetIndex])) {   // no locked bike in a room
      const i = this._presetKeys.indexOf(this.selectedPresetKey || 'default');
      this._presetIndex = i >= 0 ? i : 0;
      if (this._previewModel) this._applyPresetToPreview();
    }
    this._syncRoomBikeRows();

    // B-3: cards are built once at boot, but bests change every ride — refresh
    // the record lines whenever a level list comes back into view.
    if (step === this.levelStep || step === this.versusStep) {
      this._refreshRecordLines();
    }
    if (step === this.levelStep) this._refreshTouristCard();
    if (step === this.levelStep) this._paintWarpRow();   // #840 · the day may have been warped from the Slingshot
    if (step === this.levelStep && !this._inOnlineRoom() && this._pendingMode !== 'versus') {
      const want = this._pendingMode === 'versusBots' ? 'versusBots' : 'solo';
      if (this._levelCardsFor && this._levelCardsFor !== want) this._rebuildLevelCards();
    }
    if (step === this.roleStep) this._syncVersusBotsButton();
    if (step === this.versusBotsStep) this._runVbPreview();   // (back from the level list: draw it again)

    // Local-MP JOIN RIDE monitor: run only while the captain host page is visible.
    if (step === this.hostStep) {
      this._startLocalJoinMonitor();
    } else if (prevStep === this.hostStep) {
      this._stopLocalJoinMonitor();
    }
    // #563: the host step's "Scan to join" QR is up only while it shows.
    if (step === this.hostStep || prevStep === this.hostStep) this._syncHostJoinQr();

    // Versus join monitor: run only while the team-setup screen is visible.
    // (Level select keeps the joined players but stops the polling loop.)
    if (step === this.versusStep) {
      this._startVersusMonitor();
    } else if (prevStep === this.versusStep) {
      this._stopVersusMonitor();
    }

    // Hide toggle columns and gamepad back hint on join step
    if (step === this.joinStep) {
      if (prevStep !== this.joinStep) this._renderRejoinCards();   // #547
      const leftCol = document.querySelector('.lobby-left-col');
      const rightCol = document.querySelector('.lobby-right-col');
      if (leftCol) leftCol.style.display = 'none';
      if (rightCol) rightCol.style.display = 'none';
      const backHint = document.getElementById('gamepad-back-hint');
      if (backHint) { backHint.style.display = 'none'; backHint.style.visibility = 'hidden'; }
    }

    // Hide bike carousel on level step (use that space for level cards + difficulty)
    const carousel = document.getElementById('bike-carousel');
    const lobbyCard = document.querySelector('.lobby-card');
    // Tourist opens from the level list (#400): the bike was already chosen
    // there, and on a phone the carousel pushes the route form off-screen.
    const hideCarousel = (step === this.levelStep || step === this.touristStep || step === this.versusBotsStep);
    if (carousel) carousel.style.display = hideCarousel ? 'none' : '';
    if (lobbyCard) lobbyCard.classList.toggle('carousel-hidden', hideCarousel);
    const lobbyEl = document.getElementById('lobby');
    if (lobbyEl) lobbyEl.classList.toggle('lobby-wide', hideCarousel);

    // Show shared difficulty selector on level step; reset hidden state
    const diffSel = document.getElementById('difficulty-selector');
    const showDiff = (step === this.levelStep);
    if (diffSel) {
      diffSel.style.display = showDiff ? '' : 'none';
      // Reset context-aware visibility (show by default, based on selected level)
      if (showDiff) {
        const selId = this.selectedLevel ? this.selectedLevel.id : null;
        this._updateDifficultyVisibility(selId);
      }
    }

    // Show/hide #level-extras wrapper (START RIDE + wait text)
    // Wrapper scopes these to the level step; child visibility is set by
    // _buildLevelCards (solo) or _showRoomLevelsStep (multiplayer role).
    const levelExtras = document.getElementById('level-extras');
    if (levelExtras) levelExtras.style.display = showDiff ? '' : 'none';

    // Show/hide fixed back button at bottom (use visibility to always reserve space)
    const hasBack = this._stepBack.get(step);
    if (hasBack && !(this.input && this.input.gamepadConnected)) {
      this._fixedBackBtn.textContent = '\u2190 Back';
      this._fixedBackBtn.style.visibility = 'visible';
    } else {
      this._fixedBackBtn.style.visibility = 'hidden';
    }
    this._updateBackHint(step);

    // Always reset to center column and update its items
    this._modeCol = 1;
    const centerItems = this._stepCenterItems.get(step) || [];
    this._modeColumns[1] = centerItems;
    this._stepItems.set(step, centerItems);

    this._applyStepSpatialFocus(step);
    this._updateBackHint(step);
    this._updateCardHeader(step);
    if (step === this.levelStep) {
      requestAnimationFrame(() => this._adjustLevelCompact());
    }
  }

  /**
   * The room's two <uf-player-controller>s (#173): which seat is yours, who is in the
   * other one, and whether they are here. Seats are keyed by role; 'self' /
   * 'partner' resolve through this._roomRole.
   * @param {'self'|'partner'} which
   * @param {{ who?: string, dev?: string, state?: 'open'|'joined'|'ready' }} v
   */
  _setRoomSeat(which, v) {
    // The partner's name, shown in the captain's host-step stoker seat.
    if (which === 'partner' && v.who !== undefined) this._roomPartnerName = v.who;
    if (which === 'partner' && v.who === 'LEFT') this._partnerDressing = false;   // #672
    this._renderRoomPlayers();
    if (this._roomRole === 'captain') this._refreshHostNext();
    this._syncLevelRoomBar();
  }

  /**
   * The Level screen is part of the online room (2026-11-06): while a session is on, its room bar
   * shows both seats, who is in them and whether the partner is connected, under the room code.
   * Cheap to call every frame: it only writes when something changed.
   */
  _syncLevelRoomBar() {
    const team = /** @type {any} */ (document.getElementById('level-room-team'));
    if (!team) return;
    const role = this._roomRole;
    const on = !!(this.net && this._pendingMode === 'multiplayer' && role && this._currentStep === this.levelStep);
    const connected = on && !!this.net.connected;
    const partner = this._roomPartnerName && this._roomPartnerName !== 'LEFT' ? this._roomPartnerName : '';
    const user = this.auth && this.auth.isLoggedIn() ? this.auth.getUser() : null;
    const mePerson = user ? this.seatPerson(1) : null;
    const me = { who: (mePerson && mePerson.name) || (user && user.name) || 'You', pic: mePerson ? mePerson.pic : '', source: mePerson ? mePerson.source : '', dev: 'This screen', state: 'joined' };
    const left = this._roomPartnerName === 'LEFT';
    const them = left ? { who: 'Partner left', dev: 'Disconnected', state: 'open' }
      : connected ? { who: partner || 'Partner', dev: 'Online · connected', state: 'joined', ...this._partnerSeatPic() }
        : partner ? { who: partner, dev: 'Reconnecting…', state: 'open', ...this._partnerSeatPic() }
          : { who: 'Waiting for partner…', dev: '', state: 'open' };
    const code = on ? (this.net.roomCode || '') : '';
    // #666 · "Full game room" / "Demo room": the host's edition, so both players know why a level is (not) there.
    const badge = on ? roomBadge(this.roomRules()) : '';
    // #672 · each seat shows its goose (outfit · colours · light swatch); the partner's, while
    // their Wardrobe is open, carries a "dressing…" tag, and the captain's START RIDE says so.
    const dressing = connected && !left && !!this._partnerDressing;
    // #667 · HOST INSTEAD: a full-game guest in a demo host's room, whose build follows a move.
    const rehost = connected && !left ? (this._roomMove ? 'moving' : this._hostInsteadOffered() ? 'offer' : '') : '';
    const key = on ? [role, code, me.who, me.pic, me.source, them.who, them.dev, them.state, them.pic || '', them.source || '', playerLooks.version, this._partnerLookKey || '', dressing, badge, rehost].join('|') : 'off';
    if (key === this._levelRoomKey) return;
    this._levelRoomKey = key;
    team.hidden = !on;
    this._syncHostInsteadRow(on ? rehost : '');
    const wardrobe = document.getElementById('level-room-wardrobe');
    if (wardrobe) wardrobe.hidden = !on;
    const note = document.getElementById('start-dressing-note');
    if (note) note.hidden = !(on && role === 'captain' && dressing);
    if (!on) return;
    me.hint = this._roomSeatHint(me.dev, getP1Look(), false);
    them.hint = them.state === 'joined' ? this._roomSeatHint(them.dev, this._partnerLook, dressing) : '';
    team.heading = (code ? 'Online room ' + code : 'Online room') + ' · ' + badge;
    team.dataset.roomBadge = badge;
    const cap = /** @type {any} */ (document.getElementById('level-room-captain'));
    const sto = /** @type {any} */ (document.getElementById('level-room-stoker'));
    const [mine, theirs] = role === 'captain' ? [cap, sto] : [sto, cap];
    if (mine) Object.assign(mine, me);
    if (theirs) Object.assign(theirs, { pic: '', source: '' }, them);
  }

  /**
   * #672 · a room seat's second line: its device / connection line, then the goose it rides in
   * (outfit · colourway, with a swatch of its controller light), then "dressing…" while that
   * player's Wardrobe is open. A partner on an older build sends no look: just the line.
   * @param {string} dev @param {any} look @param {boolean} dressing
   */
  _roomSeatHint(dev, look, dressing) {
    const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
    let html = dev ? `<span class="room-look__dev">${esc(dev)}</span>` : '';
    if (look && GOOSE_OUTFITS[look.outfit]) {
      const way = colourwaysFor(look.outfit).find((w) => w.key === lookColourway(look));
      const led = LED_COLOURS.find((x) => x.key === look.led);
      const sw = led ? `<span class="room-look__led${led.key === 'off' ? ' room-look__led--off' : ''}" style="background: rgb(${led.rgb.r},${led.rgb.g},${led.rgb.b})" title="${esc(led.label)} controller light"></span>` : '';
      html += `<span class="room-look">${sw}<span class="room-look__name">${esc(GOOSE_OUTFITS[look.outfit].label)} · ${esc(way ? way.label : 'Original')}</span></span>`;
    }
    if (dressing) html += '<span class="room-look__dressing">dressing…</span>';
    return html;
  }

  /** #672 · this screen is on an online room's level screen, before the ride. */
  _inOnlineRoom() {
    return !!(this.net && this._roomRole && this._pendingMode === 'multiplayer' && this._currentStep === this.levelStep);
  }

  /** Both room seats from current state: me in my seat, the partner's seat open until they arrive. */
  _syncRoomSeats(role) {
    this._roomRole = role;
    this._renderRoomPlayers();
  }

  /**
   * The room's two player cards (#428):
   * my profile and recent achievements in my seat, the partner's once their
   * profile message arrives, "Waiting for partner…" until then.
   */
  _renderRoomPlayers() {
    const role = this._roomRole || 'captain';
    const mine = document.getElementById(`room-player-${role}`);
    const theirs = document.getElementById(`room-player-${role === 'captain' ? 'stoker' : 'captain'}`);
    if (!mine || !theirs) return;
    const user = this.auth && this.auth.isLoggedIn() ? this.auth.getUser() : null;
    const recent = (list) => (list || []).slice().sort((a, b) => (b.earnedAt || 0) - (a.earnedAt || 0)).slice(0, 3);
    const fill = (card, { name, avatar, achievements, here, badge }) => {
      Object.assign(card, { name, avatar: avatar || '', state: here ? 'here' : 'waiting', badge: badge || '' });
      card.stats = here && achievements ? [{ value: achievements.length, label: 'Achievements' }] : [];
      const box = card.extra;
      box.replaceChildren(...(here ? recent(achievements) : []).map((a) => {
        const el = document.createElement('uf-achievement');
        Object.assign(el, { icon: a.icon || '🏅', name: a.name || a.id, size: 'sm', state: 'earned' });
        return el;
      }));
    };
    const myAch = this._achievements ? this._achievements.getEarned() : [];
    fill(mine, { name: (user && user.name) || 'You', avatar: user && user.avatar, achievements: myAch, here: true, badge: 'You' });
    const connected = !!(this.net && this.net.connected);
    const partnerName = this._roomPartnerName || '';
    fill(theirs, connected
      ? { name: partnerName || 'Partner', avatar: this._partnerAvatarUrl, achievements: this._partnerAchievements || [], here: true }
      : { name: 'Waiting for partner…', here: false });
  }

  _hideLobby() {
    this.lobbyEl.style.display = 'none';
    this._stopGamepadNav();
    this._stopPreviewLoop();
  }

  /** #400 D4 · the Tandem Token balance on the GARAGE button (js/wallet.js). */
  _refreshWallet() {
    const el = document.getElementById('lobby-wallet');
    if (!el) return;
    const w = loadWallet(walletStore());
    el.textContent = ' · 🪙 ' + w.coins.toLocaleString('en-US');
  }

  _setup() {
    // The garage lives in Slingshot only (no lobby button).

    // On a phone, the phone IS the controller: no WebHID pairing (phones have
    // no WebHID) and no "phone as controller" (that is for a big screen).
    if (isMobile) {
      for (const id of ['btn-mode-connect-hid', 'btn-mode-connect-hid-hint', 'btn-mode-phone', 'set-phone', 'btn-host-room-code', 'host-join-qr', 'btn-versus-join-phone']) {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
      }
    }

    // SOLO → always show level selection
    document.getElementById('btn-solo').addEventListener('click', async () => {
      analytics.trackFirstInput('solo');
      await this._requestMotion();
      this._syncMotionState();
      this._pendingMode = 'solo';
      this._detectAndSetInputMethod();
      // D6 (#400): a first-time player goes straight into the tutorial
      // (SKIP is on screen there) instead of a level list they can't read yet.
      const tutorial = LEVELS.find(l => l.isTutorial);
      if (tutorial && !isTutorialDone(tutorialStore())) {
        this.selectedLevel = tutorial;
        this._forceWizard = true;
        this._updateDifficultyVisibility(tutorial.id);
        analytics.trackEvent('tutorial_auto_start');
        this._startRide();
        return;
      }
      this._showStep(this.levelStep);
    });

    // RIDE TOGETHER → role selection. A recent room is rejoined from JOIN A
    // RIDE's Rejoin cards (#547), not from a pop-up here.
    document.getElementById('btn-together').addEventListener('click', async () => {
      analytics.trackFirstInput('together');
      await this._requestMotion();
      this._syncMotionState();
      this._pendingMode = 'multiplayer';
      this._detectAndSetInputMethod();
      this._updateRoleButtons();
      this._showStep(this.roleStep);
    });

    // Level selection: build cards and handle clicks
    this._buildLevelCards();
    this._setupDifficultySelector();
    this._initTouristEntry();   // E-6 · "ride the distance between you"

    document.getElementById('btn-back-level').addEventListener('click', () => {
      if (this._pendingMode === 'versusBots') { this._showStep(this.versusBotsStep); return; }
      if (this._pendingMode === 'versus') {
        // Back to team setup — players stay joined, monitor restarts via _showStep.
        this._showStep(this.versusStep);
      } else if (this._pendingMode === 'multiplayer') {
        if (this._roomRole === 'captain') {
          // #167 · the captain takes the stoker back with them.
          if (this.net && this.net.connected) this.net.sendProfile(RoomProtocol.backToRoom());
          this._levelsToRoom();
        } else {
          // The stoker's level screen is their room now: Back leaves the ride.
          this._leaveRoomAsStoker();
        }
      } else if (this._pendingMode === 'local' && this._localSeatedOnHost) {
        // Back to the captain's screen with Player 2 still in the stoker seat.
        this._showStep(this.hostStep);
      } else {
        // Local co-op: backing out abandons the setup, so give P2's seat back.
        // The online room was already destroyed when they joined, so there is
        // no half-live host page to return to — a fresh RIDE TOGETHER makes a
        // new room and a clean join.
        if (this._pendingMode === 'local') this._leaveLocalP2('back from level select');
        this._showStep(this.modeStep);
      }
    });

    // Back buttons
    document.getElementById('btn-back-mode').addEventListener('click', () => {
      this._showStep(this.modeStep);
    });
    document.getElementById('btn-back-role-host').addEventListener('click', () => {
      // Don't wipe recent rooms on back-out — keep them so RIDE TOGETHER can
      // still offer to rejoin this room within the 5-min window. Only an
      // explicit "New Room" (rejoin prompt / stale-room timer) clears. (#318)
      this._roomSession.leave();
      this._leaveLocalP2('back from host page');
      this._roomPartnerName = null; this._resetPartnerLook();
      this._refreshHostNext();
      const hostStatus = document.getElementById('host-status');
      if (hostStatus) { hostStatus.textContent = ''; hostStatus.className = 'conn-status'; }
      document.getElementById('room-code-display').textContent = '----';
      document.getElementById('room-qr').innerHTML = '';
      this._hostRoomCode = null;   // #563
      this._showStep(this.roleStep);
    });
    document.getElementById('btn-back-role-join').addEventListener('click', () => {
      // Keep recent rooms on back-out (see btn-back-role-host) so rejoin
      // stays available. (#318)
      this._roomSession.leave();
      this._showSpinners(false);
      this._spinnerStopRepeat();
      this._showStep(this.roleStep);
    });

    // Fixed back button delegates to the per-step back button
    this._fixedBackBtn.addEventListener('click', () => {
      const stepBackBtn = this._stepBack.get(this._currentStep);
      if (stepBackBtn) stepBackBtn.click();
    });

    // CAPTAIN (START A RIDE) — open to all players
    document.getElementById('btn-captain').addEventListener('click', async () => {
      // #563 · on a desktop / TV the host step leads with one "Scan to join"
      // QR, and the online room opens only when it is wanted: a phone picks
      // "Play on this phone", or the code button (to type it elsewhere). A
      // phone captain needs the code for its partner at once, as before.
      if (!isMobile) {
        this._roomSession.leave();
        this._hostRoomCode = null;
        document.getElementById('room-code-display').textContent = '----';
        document.getElementById('room-qr').innerHTML = '';
        const hostStatus = document.getElementById('host-status');
        if (hostStatus) { hostStatus.textContent = ''; hostStatus.className = 'conn-status'; }
        this._showStep(this.hostStep);
        return;
      }
      this._showStep(this.hostStep);
      this._refreshHostNext();   // (the Back seat row is there before the room has connected, or if it never does)
      this._createRoom();
    });
    // #563 · open the online room to type its code on another device.
    document.getElementById('btn-host-room-code')?.addEventListener('click', () => {
      if (!this.net && this._currentStep === this.hostStep) this._createRoom();
    });
    // #694 E5 · the Steam build: open the online room (if it isn't yet) and Steam's invite picker.
    document.getElementById('btn-host-steam-invite')?.addEventListener('click', () => this._inviteSteamFriend());

    // STOKER (JOIN A RIDE)
    document.getElementById('btn-stoker').addEventListener('click', () => {
      this._showStep(this.joinStep);
      if (this.input && this.input.gamepadConnected) {
        this._showSpinners(true);
      } else {
        this._showSpinners(false);
        document.getElementById('room-code-input').focus();
      }
    });

    // VERSUS (local split-screen team racing) — desktop-only, like local co-op:
    // needs multiple physical controllers on one machine.
    const btnVersus = document.getElementById('btn-versus');
    // #641: Versus is the full game's. The demo shows it shut, with a tag, and
    // a press says where it is rather than doing nothing.
    const versusInEdition = getEditionRules().versus;
    if (btnVersus && !isMobile && !versusInEdition) {
      btnVersus.style.display = '';
      btnVersus.classList.add('lobby-role-locked');
      btnVersus.style.opacity = '0.55';
      const desc = btnVersus.querySelector('.lobby-role-desc');
      if (desc) desc.textContent = '🔒 In the full game';
      btnVersus.addEventListener('click', () => {
        showInfoToast('🔒', 'Versus is in the full game', 'Race side by side, 2–4 players. Wishlist Tandemonium on Steam.');
        analytics.trackEvent('demo_locked', { what: 'versus' });
      });
    } else if (btnVersus && !isMobile) {
      btnVersus.style.display = '';
      btnVersus.addEventListener('click', async () => {
        analytics.trackEvent('versus_setup_opened');
        await this._requestMotion();
        this._syncMotionState();
        this._enterVersusStep();
      });
    }
    document.getElementById('btn-back-versus').addEventListener('click', () => {
      this._leaveVersus();
      this._showStep(this.roleStep);
    });
    this._initVersusBots();
    // PAIR A CONTROLLER (mode screen + versus step): the WebHID grant a pad the
    // Gamepad API can't see needs — a Steam Controller is HID-only and a second
    // DualSense over Bluetooth never surfaces. Ported from the host step's
    // CONNECT A CONTROLLER. No slot is named: the device is pooled, and the
    // seat screen offers it as soon as it streams (its first A press seats it).
    // In Electron the main process picks the next un-granted device itself.
    this._wireHidPairButton('btn-mode-connect-hid', 'btn-mode-connect-hid-hint', 'mode');
    this._wireHidPairButton('btn-versus-connect-hid', 'btn-versus-connect-hid-hint', 'versus');

    document.getElementById('btn-versus-join-kb').addEventListener('click', () => {
      this._versusJoinKeyboard();
    });
    document.getElementById('btn-versus-continue').addEventListener('click', () => {
      if (!this._versusTeamsValid()) return;
      this._pendingMode = 'versus';
      this._showStep(this.levelStep);
    });

    // JOIN button
    document.getElementById('btn-join').addEventListener('click', () => {
      const raw = document.getElementById('room-code-input').value.trim().toUpperCase();
      if (raw.length >= 4) {
        const code = raw.startsWith('TNDM-') ? raw : 'TNDM-' + raw;
        this._joinRoom(code);
      }
    });

    // Enter key on room code input
    document.getElementById('room-code-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        document.getElementById('btn-join').click();
      }
    });

    // Host step: CHOOSE LEVEL under Online (the partner on their own device
    // has connected) and under Local (a second controller took the stoker seat).
    // Replaces the old room step's PLAY GAME (Pete, 2026-10-23). PLAY_GAME is
    // still sent, so a stoker on an older build leaves its room step too.
    document.getElementById('btn-host-online-next').addEventListener('click', () => {
      if (this._roomRole !== 'captain' || !(this.net && this.net.connected)) return;
      this.net.sendProfile(RoomProtocol.playGame());
      this.net.sendProfile(RoomProtocol.difficultySync(this.selectedDifficulty));
      this._showRoomLevelsStep();
    });
    document.getElementById('btn-host-local-next').addEventListener('click', () => {
      if (this._localSeatedOnHost && this._localP2InputManager) {
        this._hostBotRide = false;
        this._pendingMode = 'local';
        this._showStep(this.levelStep);
        return;
      }
      // Pete, 2026-11-09: one controller seated and a bot on the back: a ride with the bot (any bike)
      if (!this._hostBotPicked()) return;
      this._hostBotRide = true;
      this._pendingMode = 'solo';
      this._showStep(this.levelStep);
    });

    // Levels step: START RIDE button — works for solo, multiplayer, and local co-op
    document.getElementById('btn-start-ride').addEventListener('click', () => {
      // #517: the Slingshot card was picked — START RIDE opens its garage.
      if (this._slingshotPicked && this._currentStep === this.levelStep) {
        const daily = this._slingshotPicked === 'daily';
        this._slingshotPicked = false;
        const local = this._pendingMode === 'local' && this._localP2InputManager
          ? { inputP2: this._localP2InputManager, sourceType: this._localP2Type } : null;   // #931
        this._pendingMode = 'slingshot';
        this._hideLobby();
        this.onSlingshotReady({ local, daily });
        analytics.trackEvent('slingshot_open', { coop: !!local, daily });
        return;
      }
      // #641: the Daily Ride's gate (the demo opens it after the Tutorial and
      // Grandma's, then gives it three rides a day). The stoker never starts.
      if (this.selectedLevel && this.selectedLevel.isDaily && !this._dailyGateAllows()) return;
      this._startRide();
    });

    this._startRide = () => {
      if (this._pendingMode === 'multiplayer') {
        if (this._roomRole !== 'captain') return;
        // Send start ride to partner — block if not connected
        if (!this.net || !this.net.connected) {
          const statusEl = document.getElementById('status');
          if (statusEl) statusEl.textContent = 'Reconnecting to partner...';
          return;
        }
        // B-4: the captain picks the run's placement salt and ships it with
        // the start message, so both riders meet the same pylons.
        this._placementSalt = makePlacementSalt();
        this.net.sendProfile(RoomProtocol.startRide(this._placementSalt, this.selectedLevel?.seed ?? null, false, this.selectedDifficulty));
        this._transitionToGame();
      } else if (this._pendingMode === 'local') {
        // Local same-screen co-op: hand off the pre-constructed P2 InputManager
        // to the game. onLocalReady handles mode setup + instructions screen.
        this._hideLobby();
        this.onLocalReady({
          inputP2: this._localP2InputManager,
          sourceType: this._localP2Type,
        });
      } else if (this._pendingMode === 'versus') {
        // Versus: hand off both teams' pre-constructed InputManagers.
        if (!this._versusTeamsValid()) return;
        analytics.trackEvent('versus_start', {
          team_a: this._versusPlayers.filter(p => p.team === 'A').length,
          team_b: this._versusPlayers.filter(p => p.team === 'B').length,
        });
        this._hideLobby();
        this.onVersusReady({ teams: this._versusTeams() });
      } else if (this._pendingMode === 'versusBots') {
        // Pete, 2026-11-21: the real couch race, split screen, against a bot team
        const teams = this._versusBotTeams();
        analytics.trackEvent('versus_start', { team_a: teams[0].members.length, team_b: 2, bots: this.selectedRace });
        this._hideLobby();
        this.onVersusReady({ teams, botTier: this.rideRaceTier() });
      } else {
        // Solo: start game directly
        this._hideLobby();
        this.onSolo();
      }
    };

    // JOIN RIDE buttons on the host page: one per P2 path. Each button
    // unambiguously commits to a specific device — no auto-picking when
    // multiple options are present.
    const btnJoinGp = document.getElementById('btn-local-join-gp');
    if (btnJoinGp) {
      btnJoinGp.addEventListener('click', () => {
        const state = this._detectLocalP2State();
        if (!state.hasGamepad) return;
        // P2 may be a Gamepad API pad, a WebHID device, or a seat the manager
        // already claimed.
        if (state.gpIndex === null && !state.hidDevice && !state.slotId) return;
        this._onLocalJoinClick('gamepad', state.gpIndex, state.hidDevice || null, { slotId: state.slotId });
      });
    }
    // "CONNECT A CONTROLLER": the missing connect path (a WebHID grant, not radio pairing). A pad that Chromium's
    // Gamepad API can't see (a Steam Controller Puck; a DualSense over BT in
    // 0x31 mode) only reaches the game once WebHID has been GRANTED for it,
    // and the only requestDevice() in the game was the P1 gyro toggle — so a
    // second controller could never be approved and never showed up to join.
    // requestDevice needs transient user activation, which this click has.
    const btnConnectHid = document.getElementById('btn-local-connect-hid');
    if (btnConnectHid) {
      btnConnectHid.addEventListener('click', async () => {
        const hintEl = document.getElementById('btn-local-connect-hid-hint');
        if (!this.controllerManager || !navigator.hid) return;
        if (btnConnectHid.disabled) return;
        btnConnectHid.disabled = true;
        if (hintEl) hintEl.textContent = 'Searching for a controller…';
        this._publishHeldHidDevices();
        try {
          const device = await this.controllerManager.connectHidDevice({ prompt: true, playerControllerSlot: 'P2' });
          if (hintEl) {
            hintEl.textContent = device
              ? `Connected ${device.productName || 'controller'}`
              : 'No new controller found — turn it on, then try again';
          }
          console.log('[local] P2 HID connect →', device ? (device.productName || 'device') : 'nothing new');
        } catch (err) {
          console.warn('[local] P2 HID connect failed:', err);
          if (hintEl) hintEl.textContent = 'Couldn’t connect — try again';
        } finally {
          btnConnectHid.disabled = false;
        }
      });
    }

    const btnJoinKb = document.getElementById('btn-local-join-kb');
    if (btnJoinKb) {
      btnJoinKb.addEventListener('click', () => {
        const state = this._detectLocalP2State();
        if (!state.hasKeyboard) return;
        this._onLocalJoinClick('keyboard', null);
      });
    }

    // Permission toggles
    this.toggleAll.addEventListener('click', () => this._toggleAll());
    // #646: a choice made here is P1's controller's (js/controller-settings.js).
    this.toggleMotion.addEventListener('click', () => { const want = !this.motionActive; this._toggleMotion(); this._rememberP1Steering({ gyro: want }); });
    this.toggleJoystick.addEventListener('click', () => { const want = !this.joystickActive; this._toggleJoystick(); this._rememberP1Steering({ stick: want }); });
    // Music toggle: tap = mute/unmute, long press (500ms) = show volume slider
    this._musicLongPressed = false;
    this.toggleMusic.addEventListener('pointerdown', (e) => {
      this._musicLongPressed = false;
      this._longPressTimer = setTimeout(() => {
        this._musicLongPressed = true;
        this._showVolumePicker();
      }, 500);
    });
    this.toggleMusic.addEventListener('pointerup', () => {
      clearTimeout(this._longPressTimer);
      if (!this._musicLongPressed) {
        this._toggleMusic();
        this._musicHandledByPointer = true; // prevent click from double-firing
      }
    });
    this.toggleMusic.addEventListener('pointerleave', () => {
      clearTimeout(this._longPressTimer);
    });
    this.toggleMusic.addEventListener('pointercancel', () => {
      clearTimeout(this._longPressTimer);
    });
    // Gamepad A-button fires .click() not pointerdown/pointerup — handle it
    this.toggleMusic.addEventListener('click', () => {
      if (this._musicHandledByPointer) {
        this._musicHandledByPointer = false;
        return; // already handled by pointerup
      }
      if (!this._musicLongPressed) this._toggleMusic();
    });
    // Volume picker buttons
    for (const btn of this._volBtns) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const vol = parseFloat(btn.dataset.vol);
        this.musicVolume = vol;
        localStorage.setItem('tandemonium_music_volume', vol);
        // Apply volume BEFORE toggling so playback starts at correct level
        if (this.onVolumeChanged) this.onVolumeChanged(vol);
        // Sync mute state with volume
        if (vol === 0 && this.musicActive) {
          this._toggleMusic();
        } else if (vol > 0 && !this.musicActive) {
          this._toggleMusic();
        }
        this._updateVolumeUI();
        this._hideVolumePicker();
      });
    }
    // Dismiss picker when clicking outside
    document.addEventListener('pointerdown', (e) => {
      if (this._volumePicker.classList.contains('visible') &&
          !this._volumePicker.contains(e.target) &&
          e.target !== this.toggleMusic &&
          !this.toggleMusic.contains(e.target)) {
        this._hideVolumePicker();
      }
    });
    this.toggleHelp.addEventListener('click', () => this._openHelp());
    this.toggleProfile.addEventListener('click', () => this._toggleProfile());
    this.toggleLeaderboard.addEventListener('click', () => this._openLeaderboard());
    this.toggleAchievements.addEventListener('click', () => this._openAchievements());   // #540
  }

  /**
   * Shared level card builder used by both solo and multiplayer paths.
   * Creates a button per non-tutorial level, handles unlock logic, click behavior,
   * optional tutorial button, and gamepad nav registration.
   * @param {Object} opts
   * @param {HTMLElement} opts.container       — DOM element to append cards to
   * @param {boolean}     opts.isClickable     — true for solo/captain, false for stoker
   * @param {'solo'|'multiplayer'} opts.mode   — determines click behavior
   * @param {boolean}     opts.showTutorial    — whether to include Learn to Ride button
   * @param {HTMLElement|null} opts.startBtn   — START RIDE button (multiplayer only)
   * @param {HTMLElement} opts.backBtn         — back button for this step
   * @param {HTMLElement} opts.step            — step element for _stepItems registration
   */
  /**
   * B-3 · the one line on a level card that gives a reason to ride it again.
   * Reads the local record store for the currently selected difficulty and
   * whichever mode this card list belongs to.
   */
  _recordLine(level, mode) {
    if (level.isTutorial || level.timerEnabled === false) return '';
    const cardMode = mode === 'versus' ? 'versus' : (mode === 'solo' || !mode ? 'solo' : 'coop');
    const store = records.load();
    // Today's Road is recorded under today's day (or week) key; the card's
    // level is the unresolved base, so pass the key it would ride today.
    const roadKey = level.isDaily ? playDayKey() : undefined;   // #611: the warped day in time warp
    const best = records.getBest(store, records.key(records.levelRecordId(level, roadKey), this.selectedDifficulty, cardMode));
    const thresholds = getMedals(level.id, this.selectedDifficulty);
    if (!best) {
      return thresholds
        ? 'No ride yet · ' + records.MEDAL_ICON.gold + ' at ' + records.formatTime(thresholds.gold)
        : 'No ride yet';
    }
    const medal = records.medalFor(best.timeMs, thresholds);
    const next = records.nextMedal(medal);
    let line = 'Best ' + records.formatTime(best.timeMs);
    if (medal) line += ' · ' + records.MEDAL_ICON[medal];
    if (thresholds && next) line += ' · ' + records.MEDAL_ICON[next] + ' at ' + records.formatTime(thresholds[next]);
    return line;
  }

  /**
   * D-2 · the demo build is practice-only. Mirrors game._isDemo (the game owns
   * the Steam-side flag; this is the query-string half, which is what the demo
   * launch URL carries).
   */
  /**
   * PR #397 M1 · the rules this lobby picks by: this edition's, or in an online room the HOST's
   * edition (#666, edition.mergeRoomRules; the captain is the host). Until the partner's room
   * profile arrives it counts as an old client.
   */
  roomRules() {
    const mine = getEditionRules();
    return this._pendingMode === 'multiplayer' ? mergeRoomRules(mine, this._partnerRoom || null, this._roomRole || 'captain') : mine;
  }

  /** PR #397 M1 · { edition, caps } for this side's room profile. */
  roomProfileFields() {
    return roomProfileFields(getEditionRules());
  }

  /**
   * PR #397 M1 · the levelSync payload beyond the level id: the effective
   * difficulty, and for the shared road its kind, key and seed — the stoker
   * adopts these rather than resolving them from its own edition.
   */
  _levelSyncExtra(level) {
    const extra = { difficulty: this.selectedDifficulty };
    if (level && level.isDaily) {
      extra.key = level.key; extra.seed = level.seed;
      extra.roadKind = 'daily';
    }
    return extra;
  }

  get isDemoBuild() {
    // #400: one source of truth for what the demo restricts — js/edition.js.
    return isDemoEdition();
  }

  /**
   * The shared road with its identity attached (the Daily Ride, in both
   * editions since #641). Any other level comes back as is. `key`/`seed` are
   * the captain's when a stoker resolves it (C-2).
   */
  resolveRoadLevel(level, { key, seed } = {}) {
    if (!level || !level.isDaily) return level;
    // #611 · in time warp the road is the warped day's: that day's key, and the
    // seed from that key (the road everyone gets on that real day). A key handed
    // in (the captain's, a link's) is never warped.
    const warp = key ? 0 : warpDays();
    const k = key || playDayKey();
    return resolveDailyLevel(level, {
      key: k, seed: typeof seed === 'number' ? seed : seedFromKey(k), warp
    });
  }

  // ============================================================
  // E-6 / E-8 · "Ride the distance between you"
  // ============================================================
  //
  // Two addresses become a ride over real photogrammetry. This is the only
  // feature in the plan that is *about* the thing the persona actually feels:
  // the distance is the point, and the number on screen is the story.
  //
  // The route maths is pure and tested (js/tourist-route.js). This is the
  // form, the geocoding calls, and remembering the pair's last route so the
  // second ride is one button (E-8).

  /** E-8 · the last route this browser rode, or null (from before "your places"; read once to carry it over). */
  _loadSavedRoute() {
    try {
      const raw = localStorage.getItem('tandemonium_tourist_route');
      const saved = raw ? JSON.parse(raw) : null;
      // #400: `to` is optional — one address is an open-world ride.
      if (!saved || !isValidPoint(saved.from)) return null;
      return saved.to == null || isValidPoint(saved.to) ? saved : null;
    } catch { return null; }
  }

  _saveRoute(from, to = null) {
    try {
      localStorage.setItem('tandemonium_tourist_route', JSON.stringify({ from, to: to || null, at: Date.now() }));
    } catch { /* private mode: the ride still works, it is just not remembered */ }
  }

  /**
   * Show the Tourist entry at all only when it can actually work. Without a
   * Maps key the mode can only disappoint, and an entry point that fails is
   * worse than no entry point — that is the #350 lesson.
   *
   * #400: the entry is a card in the SOLO level list (which couch co-op uses
   * too) and in the captain's RIDE TOGETHER list (_buildLevelCardsShared), not
   * a mode-screen button. Online: the captain plans, the end points go to the
   * stoker (RoomProtocol.touristPlan), and the game meets at a tiles-ready
   * barrier before the countdown (game._startCoopTourist).
   */
  _touristAvailable() {
    // M1: room needs a partner that can ride it. #913: with no Maps key (staging, a PR preview, a
    // build without one) Map Tourist still opens with the rides that ask Google for nothing.
    return this.roomRules().tourist && (this._touristPhotoOk() || SCENIC_PLACES.some((p) => p.style === 'illustrated'));
  }

  /** #913 · can this build ride Google's photo tiles and look addresses up (is there a Maps key)? */
  _touristPhotoOk() {
    return !!getMapsApiKey();
  }

  /** #400: "Tourist" alone, "Tourists" when two ride it. */
  _touristLabel() {
    return this._pendingMode === 'local' || this._pendingMode === 'multiplayer'
      ? 'Tourists' : 'Tourist';
  }

  /** The SOLO list is shared with couch co-op, so name the card as it is shown. */
  _refreshTouristCard() {
    // PR #397 m10: the SOLO list was built for one rider or for the couch;
    // rebuild it when the other one is about to see it (Slingshot card).
    const want = this._pendingMode === 'local' ? 'local' : this._pendingMode === 'solo' ? 'solo' : null;
    if (want && this._soloListFor && want !== this._soloListFor) this._rebuildLevelCards();
    const name = document.querySelector('#level-cards .level-card-tourist .level-card-name');
    if (name) name.textContent = this._touristLabel();
  }

  // ── Map Tourist: where to ride (Pete, 2026-11-17) ──────────────────────────
  //
  // The screen leads with places that need no typing: a dozen scenic rides, and the places this
  // player has ridden before. Typing an address is the third way in, limited to a few new places a
  // week because each one is a paid lookup, and the screen says how many are left and what never
  // counts (js/tourist-places.js). Everything here works with a controller: the places are buttons,
  // and a typed address has an on-screen keyboard.

  /** The player's places and this week's count (kept on this device). */
  _touristStoreLoad() {
    let store = emptyStore();
    try { store = readStore(localStorage.getItem(TOURIST_STORE_KEY)); } catch { /* storage off */ }
    // the one route the old screen remembered becomes the first of "your places"
    if (!store.places.length) {
      const old = this._loadSavedRoute();
      if (old) store = rememberPlace(store, { from: old.from, to: old.to });
    }
    return store;
  }

  _touristStoreSave(store) {
    this._touristStore = store;
    try { localStorage.setItem(TOURIST_STORE_KEY, JSON.stringify(store)); } catch { /* private mode: this ride still works */ }
  }

  /** Pressing the Tourist card: the "experimental" note first, until the player turns it off. */
  _pressTourist() {
    let off = false;
    try { off = localStorage.getItem(TOURIST_NOTE_OFF_KEY) === '1'; } catch { /* storage off: show it */ }
    const sheet = /** @type {any} */ (document.getElementById('tourist-note-sheet'));
    if (off || !sheet) { this._openTouristStep(); return; }
    if (!this._touristNoteWired) {
      this._touristNoteWired = true;
      const never = /** @type {any} */ (document.getElementById('tourist-note-never'));
      const fun = document.getElementById('tourist-note-fun');
      sheet.attachFocus(this._stepFocus);
      document.getElementById('tourist-note-return')?.addEventListener('click', () => sheet.close());
      fun?.addEventListener('click', () => { this._touristNoteGo = true; sheet.close(); });
      // the sheet starts on its first body item, the option: A should mean Have Fun!, not opt out
      // (the first time it opens, its controls can take a frame or two to lay out)
      const land = (tries = 0) => {
        if (!sheet.open) return;
        const items = sheet.focusables();
        if (items.includes(fun)) this._stepFocus.setSpatial(items, fun);
        else if (tries < 20) requestAnimationFrame(() => land(tries + 1));
      };
      sheet.addEventListener('uf-sheet:open', () => requestAnimationFrame(() => land()));
      // every way out keeps the choice; only Have Fun! goes on (the sheet hands the focus back first)
      sheet.addEventListener('uf-sheet:close', () => {
        if (never.checked) { try { localStorage.setItem(TOURIST_NOTE_OFF_KEY, '1'); } catch { /* this session only */ } }
        const go = this._touristNoteGo;
        this._touristNoteGo = false;
        if (go) this._openTouristStep();
      });
    }
    sheet.show();
  }

  _openTouristStep() {
    // Who rides it: alone, two on this screen, or the room (captain plans).
    this._touristFor = this._pendingMode === 'local' || this._pendingMode === 'multiplayer'
      ? this._pendingMode : 'solo';
    const together = this._touristFor !== 'solo';
    const prompt = this.touristStep.querySelector('.lobby-prompt');
    if (prompt) prompt.textContent = together ? 'Tourists · Where will you ride?' : 'Tourist · Where will you ride?';
    const fromIn = document.getElementById('tourist-from');
    const toIn = document.getElementById('tourist-to');
    if (fromIn) fromIn.placeholder = 'Address or place';
    if (toIn) toIn.placeholder = together ? "Your partner's address or city" : 'Second address or city';
    if (this._touristFor === 'solo') this._pendingMode = 'tourist';
    if (this._touristFor === 'multiplayer' && this._roomRole === 'captain' && this.net && this.net.connected) {
      this.net.sendProfile(RoomProtocol.touristChoosing(true));
    }
    this._forceWizard = false;
    this._touristStore = storeWithUsage(this._touristStoreLoad(), this._touristUsage());
    this._showTouristForm(false);
    this._renderTouristPlaces();
    this._showStep(this.touristStep);
    this._syncTouristUsage();   // #824
    this._refreshTouristFocus(true);
    // the step slides in and its fonts settle: the neighbours are worked out again from where things ended up
    for (const ms of [200, 600, 1400]) setTimeout(() => this._refreshTouristFocus(false), ms);
    analytics.trackEvent('tourist_open');
  }

  _initTouristEntry() {
    // the two lookups a typed place needs (a seam: the smoke stands a table in for Google)
    this._touristLookups = { geocode: geocodeAddress, origin: resolveOriginAt };
    if (!this._touristAvailable()) return;     // no card is built either
    this._initTouristCosts();

    const back = document.getElementById('btn-back-tourist');
    if (back) back.addEventListener('click', () => {
      // from the address form, Back is back to the places
      if (this._touristFormShown()) { this._showTouristForm(false); this._renderTouristPlaces(); this._refreshTouristFocus(true); return; }
      if (this._touristFor === 'multiplayer') {
        if (this._roomRole === 'captain' && this.net && this.net.connected) this.net.sendProfile(RoomProtocol.touristChoosing(false));
        this._showRoomLevelsStep();
        return;
      }
      this._pendingMode = this._touristFor === 'local' ? 'local' : 'solo';
      this._showStep(this.levelStep);
    });

    const from = document.getElementById('tourist-from');
    const to = document.getElementById('tourist-to');
    const go = document.getElementById('btn-tourist-ride');
    const onEdit = () => {
      const two = this._touristTwoAddresses();
      const ready = from.value.trim().length > 2 && (!two || to.value.trim().length > 2);
      go.disabled = !ready;
      go.textContent = two ? 'PLAN THE RIDE' : 'EXPLORE HERE';
      this._touristPlan = null;
      const preview = document.getElementById('tourist-preview');
      if (preview) preview.textContent = '';
      const err = document.getElementById('tourist-error');
      if (err) err.textContent = '';
      this._refreshTouristFocus(false);
    };
    this._onTouristEdit = onEdit;
    from.addEventListener('input', onEdit);
    to.addEventListener('input', onEdit);
    // Enter in a field does what the button does
    for (const el of [from, to]) {
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !go.disabled) { e.preventDefault(); this._planTouristRide(); } });
      el.addEventListener('focus', () => this._setTouristOskTarget(el));
    }
    go.addEventListener('click', () => this._planTouristRide());

    // #400: one address explores around it; a second one plans a route.
    const add = document.getElementById('btn-tourist-add-to');
    const remove = document.getElementById('btn-tourist-remove-to');
    if (add) add.addEventListener('click', () => { this._setTouristTwoAddresses(true); this._setTouristOskTarget(to); if (!this._touristOskOn()) to.focus(); onEdit(); });
    if (remove) remove.addEventListener('click', () => { to.value = ''; this._setTouristTwoAddresses(false); this._setTouristOskTarget(from); onEdit(); });

    const fresh = document.getElementById('btn-tourist-new');
    if (fresh) fresh.addEventListener('click', () => {
      if (!newPlaceGate(this._touristStore).allowed) return;
      from.value = ''; to.value = '';
      this._setTouristTwoAddresses(false);
      this._showTouristForm(true);
      onEdit();
      if (!this._touristOskOn()) from.focus();
      this._refreshTouristFocus(true);
    });
    this._buildTouristOsk();
  }

  /** #400 · is the second-address field showing? */
  _touristTwoAddresses() {
    const row = document.getElementById('tourist-to-row');
    return !!row && row.style.display !== 'none';
  }

  _setTouristTwoAddresses(on) {
    const row = document.getElementById('tourist-to-row');
    const add = document.getElementById('btn-tourist-add-to');
    if (row) row.style.display = on ? '' : 'none';
    if (add) add.style.display = on ? 'none' : '';
  }

  _touristFormShown() {
    const form = document.getElementById('tourist-form');
    return !!form && form.style.display !== 'none';
  }

  /** The places (scenic, yours) or the address form: one at a time. */
  _showTouristForm(on) {
    const form = document.getElementById('tourist-form');
    const places = document.getElementById('tourist-places');
    if (form) form.style.display = on ? '' : 'none';
    if (places) places.style.display = on ? 'none' : '';
    this._touristPlan = null;
    if (on) {
      this._setTouristOskTarget(document.getElementById('tourist-from'));
      this._syncTouristOsk();
      this._renderTouristQuota();
    }
  }

  /** The scenic rides, the player's places, and where they stand against the week's new places. */
  _renderTouristPlaces() {
    const grid = document.getElementById('tourist-scenic');
    // #913 · no Maps key: only the Illustrated rides, and nothing to type or keep (no lookups)
    const photo = this._touristPhotoOk();
    for (const id of ['tourist-yours-head', 'tourist-yours', 'btn-tourist-new', 'tourist-quota']) {
      const el = document.getElementById(id);
      if (el) el.style.display = photo ? '' : 'none';
    }
    if (grid && !grid.childElementCount) {
      for (const p of SCENIC_PLACES) {
        if (!photo && p.style !== 'illustrated') continue;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tourist-place';
        b.id = 'tourist-place-' + p.id;
        b.dataset.place = p.id;
        b.innerHTML = '<span class="tourist-place-icon" aria-hidden="true">' + p.icon + '</span>' +
          '<span class="tourist-place-name">' + this._escape(p.name) + '</span>' +
          '<span class="tourist-place-sub">' + this._escape(p.where + ' · ' + rideKind(p)) + '</span>';
        b.addEventListener('click', () => {
          analytics.trackEvent('tourist_scenic_pick', { place: p.id });
          this._startTouristRide(planForPlace(p, 'scenic'));
        });
        grid.appendChild(b);
      }
    }
    const store = this._touristStore || emptyStore();
    const yours = document.getElementById('tourist-yours');
    if (yours) {
      yours.replaceChildren();
      for (const place of store.places) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tourist-yours-place';
        b.textContent = '📍 ' + placeLabel(place);
        b.title = place.to ? `${place.from.label} to ${place.to.label}` : place.from.label;
        b.addEventListener('click', () => {
          analytics.trackEvent('tourist_yours_pick', { route: !!place.to });
          // newest first next time; nothing is looked up
          this._touristStoreSave(rememberPlace(this._touristStore, place));
          this._startTouristRide(planForPlace(place, 'yours'));
        });
        yours.appendChild(b);
      }
      if (!store.places.length) {
        const none = document.createElement('span');
        none.className = 'tourist-yours-none';
        none.textContent = 'Places you look up are kept here to ride again.';
        yours.appendChild(none);
      }
    }
    this._renderTouristQuota();
  }

  // ── #824 · what a player may use of Google, and what it cost ─────────────

  /** Counts only: never a typed address or a ridden place. */
  _initTouristCosts() {
    const track = (name, data) => { try { analytics.trackEvent(name, data); } catch { /* offline */ } };
    const platform = window.steam ? 'steam' : navigator.userAgent.includes('Electron') ? 'desktop' : 'web';
    const edition = this._achievements.demo ? 'demo' : 'full';
    setLookupReporter((r) => track('tourist_lookup', r));
    setTilesSessionHooks({
      onRoot: ({ ok, status }) => {
        track('tourist_tiles_session', { ok, status, platform, edition });
        if (ok) this._saveTouristUsage(countSession(this._touristUsage()));
      },
      onReused: () => track('tourist_session_reused', { platform, edition }),
      onRefused: (status) => { if (this.onTouristRefused) this.onTouristRefused(status); },
    });
  }

  /** This player's counts: the device's and the account's, the higher of each. */
  _touristUsage() {
    let device = null;
    try { device = readUsage(localStorage.getItem(TOURIST_USAGE_KEY)); } catch { /* storage off */ }
    let u = mergeUsage(device, this._achievements.touristUsage());
    const store = this._touristStore;
    if (store && store.week) u = noteAddresses(u, store.week, store.used || 0);
    return u;
  }

  _saveTouristUsage(u) {
    try { localStorage.setItem(TOURIST_USAGE_KEY, JSON.stringify(u)); } catch { /* this session only */ }
    this._achievements.noteTouristUsage(u);
    if (this._currentStep === this.touristStep) this._renderTouristQuota();
  }

  /** May a ride start now? (A live session always may.) */
  touristSessionGate() {
    return sessionGate(this._touristUsage(), Date.now(), hasLiveTilesSession());
  }

  /** Signed in: bring the account's counts here before the player picks. Offline: the device's count stands. */
  async _syncTouristUsage() {
    this._saveTouristUsage(this._touristUsage());
    try { await this._achievements.syncStats(); } catch { return; }
    const u = this._touristUsage();
    this._touristStoreSave(storeWithUsage(this._touristStore, u));
    this._saveTouristUsage(u);
  }

  /** "Map sessions today: 4 of 5 left" and "New places this week: 3 of 5 left", on the places and on the form. */
  _renderTouristQuota() {
    const gate = newPlaceGate(this._touristStore);
    const limit = limitText(gate);
    const sessions = this.touristSessionGate();
    const text = { headline: sessionText(sessions), detail: `${limit.headline}. ${limit.detail}` };
    for (const id of ['tourist-quota', 'tourist-quota-form']) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.innerHTML = '<b>' + this._escape(text.headline) + '</b><span>' + this._escape(text.detail) + '</span>';
      el.classList.toggle('out', !gate.allowed || !sessions.allowed);
    }
    const fresh = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-tourist-new'));
    if (fresh) {
      fresh.disabled = !gate.allowed;
      fresh.textContent = gate.allowed ? '+ A NEW PLACE' : 'NO NEW PLACES LEFT THIS WEEK';
    }
  }

  // ── the on-screen keyboard (a controller on a TV has no other way to type) ──

  _touristOskOn() {
    return !!(this.input && this.input.gamepadConnected) || document.documentElement.classList.contains('tv');
  }

  _buildTouristOsk() {
    const osk = document.getElementById('tourist-osk');
    if (!osk || osk.childElementCount) return;
    const rows = ['1234567890', 'QWERTYUIOP', "ASDFGHJKL'", 'ZXCVBNM,.-'];
    rows.forEach((row, ri) => {
      const r = document.createElement('div');
      r.className = 'tourist-osk-row';
      [...row].forEach((ch, ci) => { const k = this._touristOskKey(ch, ch); k.id = 'tourist-key-' + ri + '-' + ci; r.appendChild(k); });
      osk.appendChild(r);
    });
    const last = document.createElement('div');
    last.className = 'tourist-osk-row';
    [['SPACE', ' '], ['⌫ DELETE', 'Backspace'], ['CLEAR', 'Clear']].forEach(([label, key], i) => {
      const k = this._touristOskKey(label, key, 'wide');
      k.id = 'tourist-key-4-' + i;
      last.appendChild(k);
    });
    osk.appendChild(last);
  }

  _touristOskKey(label, key, cls = '') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tourist-osk-key' + (cls ? ' ' + cls : '');
    b.textContent = label;
    b.dataset.key = key;
    b.addEventListener('click', () => this._touristOskPress(key));
    return b;
  }

  _touristOskPress(key) {
    const el = this._touristOskTarget || document.getElementById('tourist-from');
    if (!el) return;
    if (key === 'Backspace') el.value = el.value.slice(0, -1);
    else if (key === 'Clear') el.value = '';
    else if (el.value.length < 120) {
      // Sentence case as it is typed: capitals only after a space or at the start
      const start = !el.value || /[\s,.-]$/.test(el.value);
      el.value += /[A-Z]/.test(key) && !start ? key.toLowerCase() : key;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /** Which field the keyboard types into (shown with a ring). */
  _setTouristOskTarget(el) {
    this._touristOskTarget = el;
    for (const id of ['tourist-from', 'tourist-to']) {
      const f = document.getElementById(id);
      if (f) f.classList.toggle('osk-target', f === el && this._touristOskOn());
    }
  }

  _syncTouristOsk() {
    const osk = document.getElementById('tourist-osk');
    if (osk) osk.style.display = this._touristOskOn() ? '' : 'none';
    this._setTouristOskTarget(this._touristOskTarget || document.getElementById('tourist-from'));
  }

  /** What a controller can reach on this step right now, in reading order. */
  _touristFocusables() {
    const shown = (el) => !!el && el.getBoundingClientRect().width > 0 && !el.disabled;
    const q = (sel) => [...this.touristStep.querySelectorAll(sel)].filter(shown);
    if (!this._touristFormShown()) {
      return [...q('#tourist-scenic .tourist-place'), ...q('#tourist-yours .tourist-yours-place'), ...q('#btn-tourist-new')];
    }
    // the fields come first (confirm on one makes it the keyboard's target), then the keys, then the actions
    return [...q('#tourist-from'), ...q('#tourist-to'), ...q('#btn-tourist-remove-to'), ...q('#tourist-osk .tourist-osk-key'),
      ...q('#btn-tourist-add-to'), ...q('#btn-tourist-ride')];
  }

  /**
   * Which control each direction leads to, where plain geometry would get it wrong: the focus moves by
   * the nearest centre, and from a card at the grid's edge the nearest centre below is the bottom bar,
   * not the full-width button under the grid; from a letter key it is not the wide key under it.
   */
  _wireTouristNav() {
    const shown = (el) => !!el && el.getBoundingClientRect().width > 0 && !el.disabled;
    const nav = (el, dir, to) => { if (!el) return; if (to && shown(to)) el.dataset['nav' + dir] = to.id; else delete el.dataset['nav' + dir]; };
    const $ = (id) => document.getElementById(id);
    if (!this._touristFormShown()) {
      const cards = [...document.querySelectorAll('#tourist-scenic .tourist-place')].filter(shown);
      const yours = [...document.querySelectorAll('#tourist-yours .tourist-yours-place')].filter(shown);
      const fresh = $('btn-tourist-new');
      yours.forEach((b, i) => { b.id = 'tourist-yours-' + i; });
      // the grid's last row is the cards sharing the lowest top edge
      const lastTop = Math.max(0, ...cards.map((c) => Math.round(c.getBoundingClientRect().top)));
      const lastRow = cards.filter((c) => Math.round(c.getBoundingClientRect().top) === lastTop);
      const below = yours[0] || fresh;
      for (const c of cards) nav(c, 'Down', lastRow.includes(c) ? below : null);
      for (const y of yours) { nav(y, 'Up', lastRow[0] || null); nav(y, 'Down', fresh); }
      nav(fresh, 'Up', yours[0] || lastRow[Math.floor(lastRow.length / 2)] || null);
      return;
    }
    const from = $('tourist-from'), to = $('tourist-to'), add = $('btn-tourist-add-to'), go = $('btn-tourist-ride');
    const key = (r, c) => $('tourist-key-' + r + '-' + c);
    const field = shown(to) ? to : from;
    nav(from, 'Down', shown(to) ? to : key(0, 4));
    nav(to, 'Up', from); nav(to, 'Down', key(0, 4));
    for (let c = 0; c < 10; c++) {
      nav(key(0, c), 'Up', field);
      nav(key(3, c), 'Down', key(4, c < 4 ? 0 : c < 7 ? 1 : 2));
    }
    const after = shown(add) ? add : go;
    [[0, 1], [1, 5], [2, 8]].forEach(([w, c]) => { nav(key(4, w), 'Up', key(3, c)); nav(key(4, w), 'Down', after); });
    nav(add, 'Up', key(4, 1)); nav(add, 'Down', go);
    nav(go, 'Up', shown(add) ? add : key(4, 1));
  }

  /** Hand the step's current controls to the controller focus (after the screen changes). */
  _refreshTouristFocus(reset) {
    if (this._currentStep !== this.touristStep) return;
    this._syncTouristOsk();
    if (!this.menuInput || !this.menuInput.gamepadConnected) return;
    const items = this._touristFocusables();
    this._wireTouristNav();
    this._modeColumns[1] = items;
    const nav = this._stepNavItems();
    const cur = this._stepFocus.focused;
    if (reset || !cur || nav.indexOf(cur) < 0) {
      const first = this._touristFormShown()
        ? (items.find((el) => el.classList.contains('tourist-osk-key')) || items[0])
        : items[0];
      this._stepFocus.setSpatial(nav, first || null);
    } else {
      this._stepFocus.refreshSpatial(nav);
    }
  }

  /**
   * Find the typed places, show what the ride will be, and — on the second press — start it. Two
   * presses for a route on purpose: the distance is the reveal, and riding straight past it would
   * throw away the best moment this mode has.
   *
   * A place the player already has costs nothing and does not count. Each address that has to be
   * looked up counts as one of the week's new places.
   */
  async _planTouristRide() {
    const go = document.getElementById('btn-tourist-ride');
    const errorEl = document.getElementById('tourist-error');
    const preview = document.getElementById('tourist-preview');
    const fromText = document.getElementById('tourist-from').value;
    const toText = document.getElementById('tourist-to').value;
    const two = this._touristTwoAddresses() && toText.trim().length > 0;

    // Second press with a plan already on screen: ride it.
    if (this._touristPlan) {
      this._startTouristRide(this._touristPlan);
      return;
    }

    const label = two ? 'PLAN THE RIDE' : 'EXPLORE HERE';
    const fail = (message) => {
      errorEl.textContent = message;
      go.disabled = false;
      go.textContent = label;
      this._refreshTouristFocus(false);
    };

    // #824 · no paid address lookup for a ride that could not start
    const sessions = this.touristSessionGate();
    if (!sessions.allowed) {
      analytics.trackEvent('tourist_limit_hit', { kind: 'sessions' });
      fail(sessionText(sessions));
      return;
    }

    // which of them need looking up, and is there room in the week for that many
    const texts = two ? [fromText, toText] : [fromText];
    const known = texts.map((t) => knownPoint(this._touristStore, t));
    const need = known.filter((k) => !k).length;
    const gate = newPlaceGate(this._touristStore);
    if (need > gate.left) {
      analytics.trackEvent('tourist_limit_hit', { kind: 'addresses' });
      const t = limitText(gate);
      fail(gate.left === 0 ? `${t.headline}. ${t.detail}`
        : `That is ${need} new places and you have ${gate.left} left this week. Try one address, or a place you have ridden.`);
      return;
    }

    errorEl.textContent = '';
    go.disabled = true;
    go.textContent = 'FINDING…';
    try {
      const points = await Promise.all(texts.map(async (t, i) => {
        if (known[i]) return known[i];
        const p = await this._touristLookups.geocode(t);
        if (!isValidPoint(p)) throw new Error('could not place that address');
        return { ...p, typed: String(t).trim() };
      }));
      // the lookups happened: they count, whatever comes next
      if (need) {
        this._touristStoreSave(countNewPlaces(this._touristStore, need));
        this._saveTouristUsage(this._touristUsage());
      }
      const [from, to] = points;
      const plan = two ? planRoute(from, to) : planExplore(from);
      plan.kind = 'yours';

      // ground heights, once, kept with the place so riding it again looks nothing up
      const place = { from, to: two ? to : null };
      try {
        const o = await this._touristLookups.origin(from);
        if (o && Number.isFinite(o.height) && o.anchored) { plan.anchor = { height: o.height, anchored: true }; place.height = o.height; }
      } catch { /* the ride looks it up */ }
      if (two && plan.route.capped) {
        try {
          const p2 = interpolate(from, to, 1 - CAP_HALF_M / plan.realM);
          const o2 = await this._touristLookups.origin({ lat: p2.lat, lon: p2.lon, label: to.label });
          if (o2 && Number.isFinite(o2.height) && o2.anchored) { plan.toAnchor = { height: o2.height, anchored: true }; place.toHeight = o2.height; }
        } catch { /* looked up at the skip */ }
      }
      this._touristStoreSave(rememberPlace(this._touristStore, place));
      this._saveRoute(from, two ? to : null);
      this._renderTouristQuota();

      if (!two) {
        analytics.trackEvent('tourist_explore_planned', { looked_up: need });
        go.disabled = false;
        go.textContent = label;
        this._startTouristRide(plan);
        return;
      }
      this._touristPlan = plan;
      preview.innerHTML = '<strong>' + this._escape(from.label) + '</strong><br>to <strong>' +
        this._escape(to.label) + '</strong><br>' + this._escape(plan.headline) +
        (plan.route.capped
          ? '<br><span style="opacity:0.7">' + this._escape(skipLabel(plan.route)) +
            ' — you ride the first and last 2.5 km</span>'
          : '');
      go.disabled = false;
      go.textContent = 'RIDE IT';
      analytics.trackEvent('tourist_route_planned', {
        km: Math.round(plan.realM / 1000), capped: plan.route.capped, looked_up: need
      });
      this._refreshTouristFocus(false);
    } catch (err) {
      // Inline, never a console exception: a mistyped address is the most
      // ordinary thing that can happen on this screen.
      fail(touristLookupMessage(err));
      analytics.trackEvent('tourist_route_failed');
    }
  }

  async _startTouristRide(plan) {
    const forMode = this._touristFor || 'solo';
    // #824 · checked before a ride would open a new paid session; a live session always rides
    // (#913: an Illustrated ride asks Google for nothing, so it is never stopped by the limit)
    const sessions = this.touristSessionGate();
    if (!sessions.allowed && plan.style !== 'illustrated') {
      analytics.trackEvent('tourist_limit_hit', { kind: 'sessions' });
      const err = document.getElementById('tourist-error');
      if (err) err.textContent = sessionText(sessions) + ' Grandma’s, the Daily Ride and Slingshot are still open.';
      this._renderTouristQuota();
      return;
    }
    if (forMode === 'multiplayer') {
      // Online co-op: the captain's plan travels as its two end points, then
      // the ordinary start message (flagged), and both sides enter the game.
      if (this._roomRole !== 'captain') return;
      const errorEl = document.getElementById('tourist-error');
      if (!this.net || !this.net.connected) {
        if (errorEl) errorEl.textContent = 'Reconnecting to your partner…';
        return;
      }
      // PR #397 m16: the captain finds the anchor's ground height ONCE, here,
      // outside the shared ready deadline, and sends it with the plan.
      if (!plan.anchor && plan.style !== 'illustrated') {
        const go = document.getElementById('btn-tourist-ride');
        if (go) go.disabled = true;
        try {
          const o = await resolveOriginAt(plan.from);
          if (o && Number.isFinite(o.height)) plan.anchor = { height: o.height, anchored: !!o.anchored };
        } catch { /* the stoker falls back to its own lookup */ }
        if (go) go.disabled = false;
        if (!this.net || !this.net.connected) {
          if (errorEl) errorEl.textContent = 'Reconnecting to your partner…';
          return;
        }
      }
      this._roomTouristPlan = plan;
      this._placementSalt = makePlacementSalt();
      this.net.sendProfile(RoomProtocol.touristPlan(plan.from, plan.explore ? null : plan.to, plan.anchor, { toAnchor: plan.toAnchor, kind: plan.kind, title: plan.title, style: plan.style, city: plan.city }));
      this.net.sendProfile(RoomProtocol.startRide(this._placementSalt, null, true, this.selectedDifficulty));
      analytics.trackEvent('tourist_ride_start', { km: Math.round(plan.realM / 1000), mode: 'online' });
      this._transitionToGame();
      return;
    }
    this._hideLobby();
    if (forMode === 'local') {
      this.onTouristReady({ plan, local: { inputP2: this._localP2InputManager, sourceType: this._localP2Type } });
    } else {
      this.onTouristReady({ plan });
    }
    analytics.trackEvent('tourist_ride_start', { km: Math.round(plan.realM / 1000), mode: forMode });
  }

  /**
   * #400 · the route this room's ride is for, once: the game takes it when the
   * ride starts (null for every ordinary ride).
   */
  takeRoomTouristPlan() {
    const plan = this._roomTouristPlan || null;
    this._roomTouristPlan = null;
    return plan;
  }

  /** Escape a geocoder-supplied label before it goes anywhere near innerHTML. */
  _escape(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /**
   * C-2 · the Daily Ride card text: which day it is, what you've done on it,
   * and when it changes. #641: in the demo, why it is shut (the Tutorial and
   * Grandma's open it; three rides a day) or how many rides are left.
   */
  _roadDescHtml(level, pairs = false) {
    const gate = this._dailyGate();
    if (!gate.ok) return '&#x1F512; ' + this._dailyGateText(gate);
    if (warpDays() > 0) return 'The road everyone gets that day.';   // #611
    return 'Same road for everyone. ' + (gate.left != null
      ? gate.left + ' of ' + this.roomRules().dailyRideCap + ' rides left today.'
      : pairs ? '' : 'New one at ' + nextRoadTime() + '.');   // (the date bar says when)
  }

  /**
   * Today's date, to the right of a daily card's name (Pete, 2026-12-31). In a
   * time warp it gives way to the one warp line above both daily cards.
   */
  _dayTagHtml() {
    return '<span class="level-card-day"' + (warpDays() > 0 ? ' hidden' : '') + '>' + formatDayLabel(playDayKey()) + '</span>';
  }

  _paintDayTag(card) {
    const tag = card.querySelector('.level-card-day');
    if (tag) tag.outerHTML = this._dayTagHtml();
  }

  // ============================================================
  // #611 / #644 · TIME WARP MODE — "Warp to tomorrow" on the Daily Ride card
  // ============================================================
  //
  // Unlocked by the Time Warp reward (any 90 of the 95 non-calendar
  // achievements). One day per press, up to MAX_WARP_DAYS ahead; the card
  // shows the warped day. The warp lives in js/time-warp.js (memory only):
  // "Back to today", an app restart or joining an online room leave it.

  /** Has this player earned the Time Warp reward? (saved list + the lobby's manager, like _dailyGate) */
  _timeWarpUnlocked() {
    const ids = new Set(this._earnedAchievementIds());
    try {
      const raw = localStorage.getItem('tandemonium_achievements');
      if (raw) for (const a of JSON.parse(raw)) if (a && a.id) ids.add(a.id);
    } catch { /* empty */ }
    return timeWarpProgress(ids).unlocked;
  }

  /**
   * Warp to tomorrow, under the daily cards. Until the Time Warp bike is earned (never, in the demo) the
   * button is there but locked, and says what opens it (Pete, 2027-01-01); pressing it shows the bike.
   */
  _buildWarpRow() {
    const locked = getEditionRules().isDemo || !this._timeWarpUnlocked();
    const row = document.createElement('div');
    row.className = 'daily-warp-row' + (locked ? ' is-locked' : '');
    row.id = 'daily-warp-row';
    const fwd = document.createElement('button');
    fwd.className = 'daily-warp-btn daily-warp-fwd';
    fwd.id = 'btn-warp-forward';
    fwd.addEventListener('click', () => (locked ? this._showTimeWarp() : this._warpPress(true)));
    row.append(fwd);
    this._paintWarpRow(row);
    return { row, buttons: [fwd] };
  }

  /**
   * The date bar above both daily cards (Pete, 2026-12-31): the one place that
   * says which day they are on. Today it is a label; in a time warp the whole
   * bar is the button back to today.
   */
  _buildDateBar() {
    const bar = document.createElement('div');
    bar.className = 'daily-date-bar';
    bar.id = 'daily-date-bar';
    const today = document.createElement('div');
    today.className = 'daily-date-today';
    const back = document.createElement('button');
    back.className = 'daily-date-back';
    back.id = 'btn-warp-back';
    back.innerHTML = '<span class="level-card-warp-day"></span><span class="daily-date-return">\u21A9 Back to today</span>';
    back.addEventListener('click', () => this._warpPress(false));
    bar.append(today, back);
    this._paintDateBar(bar);
    return { bar, back };
  }

  _paintDateBar(bar = document.getElementById('daily-date-bar')) {
    if (!bar) return;
    const key = playDayKey(), warp = warpDays();
    const today = bar.querySelector('.daily-date-today'), back = bar.querySelector('.daily-date-back');
    today.hidden = warp > 0;
    back.hidden = !(warp > 0);
    today.innerHTML = '\u{1F4C5} <b>' + formatDayLabel(key) + '</b> <span>\u00B7 new daily at ' + nextRoadTime() + '</span>';
    back.querySelector('.level-card-warp-day').textContent = warp > 0 ? warpLine(key, warp) : '';
  }

  /** Words and states on the warp row for the current warp. */
  _paintWarpRow(row = document.getElementById('daily-warp-row')) {
    this._paintDateBar();
    if (!row) return;
    const fwd = row.querySelector('.daily-warp-fwd');
    if (row.classList.contains('is-locked')) {
      fwd.innerHTML = '<span>\u{1F512} Warp to tomorrow</span> <small>\u00B7 Unlocks with the '
        + (getEditionRules().isDemo ? 'full game\u2019s ' : '') + 'Time Warp bike</small>';
      return;
    }
    const more = canWarpForward();
    // Not `disabled`: a disabled button would drop the controller's highlight.
    fwd.setAttribute('aria-disabled', more ? 'false' : 'true');
    fwd.classList.toggle('is-disabled', !more);
    fwd.textContent = more ? '\u23E9 Warp to tomorrow' : '\u23F3 Limit: ' + MAX_WARP_DAYS + ' days ahead';
  }

  /** The locked Warp button: the bike that opens it, and what it's for. */
  _showTimeWarp() {
    const isDemo = getEditionRules().isDemo;
    this.bikeCelebration.showTimeWarp({ isDemo, focus: this._stepFocus, onWishlist: isDemo ? () => {
      try { analytics.trackWishlistClick('demo_time_warp'); } catch { /* not counted */ }
      window.open('https://store.steampowered.com/app/4482940/Tandemonium/', '_blank', 'noopener');
    } : null });
  }

  /** The Daily Launch card: its day, and your best on it with the next medal. */
  _paintDailyLaunchCard(card = document.querySelector('#level-cards .level-card-daily-launch')) {
    if (!card) return;
    const key = playDayKey();   // #611: follows a time warp, like the Daily Ride
    card.querySelector('.level-card-desc').textContent = 'Same course, same slingshot for everyone.';
    const pair = this._soloListFor === 'local';   // a couch pair has its own best of the day
    const best = dailyLaunchStatus(pair ? loadPair(browserStore()) : loadSlingSave(browserStore()), key).best;
    const medal = launchMedal(best);
    const next = records.nextMedal(medal);
    card.querySelector('.level-card-record').textContent = [
      best ? (pair ? 'Pair best ' : 'Best ') + best + ' m' : 'No launch yet',
      medal && records.MEDAL_ICON[medal],
      next && records.MEDAL_ICON[next] + ' at ' + DAILY_LAUNCH_MEDALS[next] + ' m',
    ].filter(Boolean).join(' \u00B7 ');
  }

  /**
   * One press: forward a day, or back to the real date. The Daily Ride is picked
   * on that day, unless the Daily Launch is: it stays picked and moves along too.
   */
  _warpPress(forward) {
    if (forward) {
      if (!canWarpForward()) return;
      warpForward();
    } else {
      leaveWarp();
    }
    const focused = this._stepFocus && this._stepFocus.focusedEl;
    this._paintWarpRow();
    const level = LEVELS.find(l => l.isDaily);
    const card = document.querySelector('#level-cards .level-card[data-level-id="daily"]');
    if (this._slingshotPicked !== 'daily' && level && card && !card.classList.contains('level-locked')) {
      this.selectedLevel = this.resolveRoadLevel(level);
      this._slingshotPicked = false;
      document.querySelectorAll('#level-cards .level-card').forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');
      this._updateDifficultyVisibility('daily');
      const startBtn = document.getElementById('btn-start-ride');
      if (startBtn) startBtn.disabled = false;
    }
    this._refreshRecordLines();
    // "Back to today" hides itself: keep the controller's highlight on the row.
    if (focused && focused.id === 'btn-warp-back' && focused.hidden && this._stepFocus.focusElement) {
      this._stepFocus.focusElement(document.getElementById('btn-warp-forward'));
    }
    analytics.trackEvent('time_warp', { days: warpDays(), key: playDayKey() });
  }

  /** #641 · can this device start another Daily Ride? (edition.dailyRideGate) */
  _dailyGate() {
    // Read the saved list, not this._achievements: the game holds its own
    // manager, and the Grandma's finish that opens the road is earned there.
    let earned = [];
    try {
      const raw = localStorage.getItem('tandemonium_achievements');
      if (raw) earned = JSON.parse(raw).map(a => a.id);
    } catch { /* empty */ }
    earned = withGrandmaFinished(earned, this._achievements.getStats());   // #819
    return dailyRideGate(this.roomRules(), ridesStarted(browserStore(), playDayKey()), earned);   // #611: per warped day
  }

  /** #641 · the words for a shut Daily Ride. */
  _dailyGateText(gate) {
    if (gate.reason === 'needs') {
      const names = { tutorial_done: 'the Tutorial', home_sweet: 'Grandma’s Ride' };
      const list = gate.needs.map(id => names[id] || id);
      return 'Finish ' + list.join(' and ') + ' to open the Daily Ride';
    }
    return 'That’s today’s ' + this.roomRules().dailyRideCap + ' rides · the full game rides it as often as you like';
  }

  /** #641 · true when a Daily Ride may start; otherwise says why and returns false. */
  _dailyGateAllows() {
    const gate = this._dailyGate();
    if (gate.ok) return true;
    showInfoToast('🔒', 'Daily Ride', this._dailyGateText(gate));
    analytics.trackEvent('daily_gate', { reason: gate.reason });
    return false;
  }

  /** B-3 · re-render the record line (and Today's Road's day line) on every visible level card. */
  _refreshRecordLines() {
    document.querySelectorAll('.level-card').forEach(card => {
      const line = card.querySelector('.level-card-record');
      if (!line) return;
      const base = LEVELS.find(l => l.id === card.dataset.levelId);
      if (!base) return;
      const level = base;
      // The day line changes after every ride on the Daily Ride, and the cards
      // are built once at boot. #641: so does its gate (the demo's lock).
      const desc = level.isDaily && card.querySelector('.level-card-desc');
      if (desc) { desc.innerHTML = this._roadDescHtml(level, !!card.closest('.level-cards-pairs')); this._paintDayTag(card); }
      if (level.isDaily) this._applyDailyLock(card);
      const inVersus = !!card.closest('#versus-level-list, [id*="versus"]');
      line.textContent = this._recordLine(level, inVersus ? 'versus' : (this.net ? 'coop' : 'solo'));
    });
    this._paintDailyLaunchCard();
    this._paintWarpRow();   // #611: the real date may have caught up with the warp
  }

  /**
   * #641 · show the Daily Ride card shut (greyed, skipped by the default pick
   * and by NEXT LEVEL) while its gate is closed. It stays clickable, so a
   * click explains what opens it.
   */
  _applyDailyLock(card) {
    const shut = !this._dailyGate().ok;
    card.classList.toggle('level-locked', shut);
    this._lockedLevelIds = this._lockedLevelIds || new Set();
    if (shut) this._lockedLevelIds.add(card.dataset.levelId);
    else this._lockedLevelIds.delete(card.dataset.levelId);
  }

  _buildLevelCardsShared({ container, isClickable, mode, showTutorial, startBtn, backBtn, step }) {
    container.innerHTML = '';
    const buttons = [];

    // Level unlock requirements: { levelId: achievementId }. None today —
    // the Castle (the only locked level) was removed in #400.
    const LEVEL_UNLOCK = {};

    // C-4 · levels the demo shows locked, pointing at the store. Empty since
    // the Castle was removed (#400).
    const demoLocked = new Set();

    // Check if gyro is active but uncalibrated (show recommendation, don't lock)
    const needsTuning = this._needsMotionTuning();

    // C-2: Today's Road is not in the VERSUS list — versus has its own rules
    // (two teams, one screen) and a shared daily result means nothing there.
    const isVersus = mode === 'versus';
    // #400: every list offers only what this edition includes.
    const rules = this.roomRules();   // PR #397 M1: a room offers what BOTH sides can ride
    const vsBots = mode === 'solo' && this._pendingMode === 'versusBots';   // (Grandma's and the Daily Ride)
    const levels = LEVELS.filter(l =>
      (showTutorial || !l.isTutorial) && !(isVersus && l.isDaily) && levelAllowed(rules, l.id) && (!vsBots || raceableLevel(l)));
    // Solo and couch co-op lay the classics beside the dailies, with the date bar above.
    const pairs = mode === 'solo' && !vsBots && levels.some(l => l.isDaily);
    if (mode === 'solo') this._levelCardsFor = vsBots ? 'versusBots' : 'solo';
    this._lockedLevelIds = this._lockedLevelIds || new Set();   // read by NEXT LEVEL

    levels.forEach(level => {
      const isTutorial = level.isTutorial;
      const requiredAch = LEVEL_UNLOCK[level.id];
      const demoGated = demoLocked.has(level.id);
      const locked = demoGated ||
        (!isTutorial && requiredAch && !this._achievements.getEarnedIds().includes(requiredAch));
      if (locked) this._lockedLevelIds.add(level.id); else this._lockedLevelIds.delete(level.id);

      const card = document.createElement('button');
      card.className = 'level-card' + (locked ? ' level-locked' : '') + (isTutorial ? ' level-card-tutorial' : '');
      card.dataset.levelId = level.id;

      if (locked) {
        card.innerHTML =
          '<div class="level-card-top">' +
            '<span class="level-card-icon">&#x1F512;</span>' +
            '<span class="level-card-name">' + level.name + '</span>' +
          '</div>' +
          '<div class="level-card-desc">' +
            (demoGated ? 'In the full game &mdash; wishlist on Steam'
                       : 'Complete Grandma\'s House to unlock') +
          '</div>';
        card.disabled = true;
      } else {
        // Tutorial description adapts to calibration state
        let desc = isTutorial && needsTuning
          ? '\u2B50 Recommended for calibration'
          : level.description;
        // C-2: Today's Road says which day it is, what you have done on it, and
        // when the next road arrives \u2014 a daily thing nobody knows is daily is
        // just a level.
        if (level.isDaily) desc = this._roadDescHtml(level, pairs);
        card.innerHTML =
          '<div class="level-card-top">' +
            '<span class="level-card-icon">' + level.icon + '</span>' +
            '<span class="level-card-name">' + level.name + '</span>' + (level.isDaily && !pairs ? this._dayTagHtml() : '') +
          '</div>' +
          '<div class="level-card-desc">' + desc + '</div>' +
          // B-3: your best on this road, and the medal you are chasing. Says
          // "No ride yet" rather than nothing, so the line is a promise on the
          // first visit instead of an absence.
          '<div class="level-card-record">' + this._recordLine(level, mode) + '</div>';

        if (level.isDaily) this._applyDailyLock(card);   // #641
        if (isClickable) {
          card.addEventListener('click', () => {
            // #641: a shut Daily Ride explains itself instead of being picked.
            if (level.isDaily && !this._dailyGateAllows()) return;
            // C-2: Today's Road resolves its identity at the moment it is picked
            // — the day key and seed come from the clock now, not from whenever
            // this page was loaded (someone may have left it open overnight).
            this.selectedLevel = this.resolveRoadLevel(level);
            this._forceWizard = isTutorial;
            this._slingshotPicked = false;   // #517
            this._updateDifficultyVisibility(level.id);
            container.querySelectorAll('.level-card').forEach(c => c.classList.remove('selected'));
            card.classList.add('selected');
            if (startBtn) startBtn.disabled = false;
            analytics.trackEvent('level_select', { level: level.id, difficulty: this.selectedDifficulty });
            if (level.isDaily) {
              analytics.trackEvent('daily_open', { key: this.selectedLevel.key });
            }
            if (this.net && this.net.connected) {
              // C-2: the captain's day key and seed are authoritative — a stoker
              // whose clock is on the other side of the 09:00 UTC rollover must
              // still ride the captain's road, not a different one.
              this.net.sendProfile(RoomProtocol.levelSync(level.id, this._levelSyncExtra(this.selectedLevel)));
            }
          });
        } else {
          card.style.opacity = '0.7';
          card.style.pointerEvents = 'none';
        }
      }

      // #611 · time warp mode: once the Time Warp reward is earned, "Warp to
      // tomorrow" sits at the bottom of the daily column, beside Tourist (Pete,
      // 2027-01-01; added last, below: one button for both dailies), or under the Daily Ride
      // when there is no Daily Launch. Not in
      // an online room (the partner is on the real date) and not in the versus
      // list (no Daily Ride there).
      if (level.isDaily && !locked && isClickable && mode === 'solo' && !vsBots && !isDemoEdition() && this._timeWarpUnlocked() && !rules.slingshot.enabled) {
        const stack = document.createElement('div');
        stack.className = 'level-card-stack';
        const warp = this._buildWarpRow();
        stack.append(card, warp.row);
        container.appendChild(stack);
        buttons.push(card, ...warp.buttons);
        return;
      }
      container.appendChild(card);
      if (!locked) buttons.push(card);
    });

    // Slingshot lives under SOLO: a mode, not a level. #517: picking its card
    // selects it like a level (it has no difficulty, so that row greys out)
    // and START RIDE opens its garage. #400: the edition decides (the demo
    // keeps it, with a stage cap).
    // #931: couch co-op has it too (two players, one slingshot), in the demo as
    // well (Pete, 2027-01-01).
    const slingCoop = this._pendingMode === 'local';
    this._soloListFor = mode !== 'solo' ? null : this._pendingMode === 'local' ? 'local' : 'solo';
    if (mode === 'solo' && isClickable && rules.slingshot.enabled && !vsBots) {
      const card = document.createElement('button');
      card.className = 'level-card level-card-slingshot';
      card.dataset.levelId = 'slingshot';
      card.innerHTML =
        '<div class="level-card-top">' +
          '<span class="level-card-icon">&#127919;</span>' +
          '<span class="level-card-name">Grandma\'s Launch</span>' +
        '</div>' +
        '<div class="level-card-desc">' + (slingCoop ? 'One slingshot, a band each. Pull back, let go together, lean to steer.'
          : 'Pull back the slingshot, aim, let go. Then upgrade it.') + '</div>';
      const pick = (el, what) => {
        container.querySelectorAll('.level-card').forEach(c => c.classList.remove('selected'));
        el.classList.add('selected');
        this._slingshotPicked = what;
        document.querySelectorAll('#difficulty-selector .difficulty-btn').forEach(b => {
          b.disabled = true;
          b.classList.add('diff-disabled');
        });
        if (startBtn) startBtn.disabled = false;
      };
      card.addEventListener('click', () => pick(card, true));
      container.appendChild(card);
      buttons.push(card);

      // Pete, 2026-12-31: the Daily Launch beside it, as the Daily Ride is beside
      // Grandma's. START RIDE goes straight to the slingshot. Solo or a couch pair; the demo has it too (2027-01-01).
      const dl = document.createElement('button');
      dl.className = 'level-card level-card-slingshot level-card-daily-launch';
      dl.dataset.levelId = 'daily-launch';
      dl.innerHTML =
        '<div class="level-card-top">' +
          '<span class="level-card-icon">&#127749;</span>' +
          '<span class="level-card-name">Daily Launch</span>' +
        '</div>' +
        '<div class="level-card-desc"></div><div class="level-card-record"></div>';
      dl.addEventListener('click', () => pick(dl, 'daily'));
      buttons.push(dl);
      container.appendChild(dl);
      this._paintDailyLaunchCard(dl);
    }
    // Two columns: the classic on the left, its new-every-day twin on the right.
    container.classList.toggle('level-cards-pairs', pairs);
    if (pairs) {
      const { bar, back } = this._buildDateBar();
      const tutorial = container.querySelector('.level-card-tutorial');   // the bar shares the Tutorial's row
      container.insertBefore(bar, tutorial ? tutorial.nextSibling : container.firstChild);
      buttons.splice(tutorial ? 1 : 0, 0, back);
    }

    // E-6 / #400 · Tourist lives under SOLO too: a mode, not a level, so its
    // card opens the route-planning step. Only when it can work (a Maps key)
    // and the edition includes it — an entry point that fails is worse than
    // none (#350). Solo only: co-op Tourist is not built (see _initTouristEntry).
    // (the stoker's list shows it too, like every other level: the captain picks; Pete, 2026-11-18,
    // "the stoker doesn't see ... Map Tourist but as Captain I see it")
    const stokerView = mode === 'multiplayer' && !isClickable;
    if ((mode === 'solo' || mode === 'multiplayer') && (isClickable || stokerView) && !vsBots && this._touristAvailable()) {
      const card = document.createElement('button');
      card.className = 'level-card level-card-tourist' + (stokerView && this._captainChoosingTourist ? ' selected' : '');
      card.dataset.levelId = 'tourist';
      card.innerHTML =
        '<div class="level-card-top">' +
          '<span class="level-card-icon">&#128205;</span>' +
          '<span class="level-card-name-wrap"><span class="level-card-name">' + this._touristLabel() + '</span>' +
          '<span class="level-card-experimental">⚠️ Experimental</span></span>' +
        '</div>' +
        '<div class="level-card-desc">Ride through real streets.</div>';
      if (stokerView) {
        card.style.opacity = '0.7';
        card.style.pointerEvents = 'none';
        container.appendChild(card);
      } else {
        card.addEventListener('click', () => this._pressTourist());
        container.appendChild(card);
        buttons.push(card);
      }
    }
    // The last row: Tourist on the left, Warp to tomorrow on the right, so the four
    // main cards are two even pairs above it (Pete, 2027-01-01).
    if (pairs && container.querySelector('.level-card-daily-launch')) {
      const warp = this._buildWarpRow();
      container.appendChild(warp.row);
      buttons.push(...warp.buttons);
    }

    // Default selection: restore previous or pick first unlocked non-tutorial level
    if (isClickable) {
      this._slingshotPicked = false;   // #517: the cards were rebuilt; a level is picked below
      let defaultCard = null;
      if (this.selectedLevel) {
        // Restore previous selection
        defaultCard = container.querySelector('.level-card[data-level-id="' + this.selectedLevel.id + '"]:not(.level-locked):not(.level-card-slingshot):not(.level-card-tourist)');
      }
      if (!defaultCard) {
        // Pick first unlocked non-tutorial level (Grandma's)
        defaultCard = container.querySelector('.level-card:not(.level-locked):not(.level-card-tutorial):not(.level-card-slingshot):not(.level-card-tourist)');
      }
      if (defaultCard) {
        defaultCard.classList.add('selected');
        this.selectedLevel = this.resolveRoadLevel(LEVELS.find(l => l.id === defaultCard.dataset.levelId));
        this._forceWizard = !!(this.selectedLevel && this.selectedLevel.isTutorial);
        if (startBtn) startBtn.disabled = false;
        this._updateDifficultyVisibility(defaultCard.dataset.levelId);
        // Sync to partner on multiplayer re-entry
        if (this.net && this.net.connected) {
          this.net.sendProfile(RoomProtocol.levelSync(this.selectedLevel.id, this._levelSyncExtra(this.selectedLevel)));
        }
      }
    }

    // Add individual difficulty buttons to gamepad navigation
    if (isClickable) {
      const diffBtns = document.querySelectorAll('#difficulty-selector .difficulty-btn');
      diffBtns.forEach(b => buttons.push(b));
    }

    // Multiplayer: add START RIDE button to nav after difficulty (natural flow)
    if (startBtn && isClickable) buttons.push(startBtn);

    // Register for gamepad navigation
    const navItems = isClickable ? [...buttons, backBtn] : [backBtn];
    // #672 · online, both players can reach the room's WARDROBE (△ / Y opens it from anywhere here).
    const wardrobeBtn = mode === 'multiplayer' && this.net ? document.getElementById('btn-room-wardrobe') : null;
    if (wardrobeBtn) navItems.splice(navItems.length - 1, 0, wardrobeBtn);
    // #667 · HOST INSTEAD (shown only to a full guest in a Demo room; hidden items are skipped).
    const hostInsteadBtn = mode === 'multiplayer' && this.net ? document.getElementById('btn-host-instead') : null;
    if (hostInsteadBtn) navItems.splice(wardrobeBtn ? navItems.indexOf(wardrobeBtn) : navItems.length - 1, 0, hostInsteadBtn);
    this._stepItems.set(step, navItems);
    this._stepCenterItems.set(step, navItems);
    this._stepBack.set(step, backBtn);
    // Default focus to START RIDE button
    if (startBtn && isClickable) {
      this._stepDefaultFocus.set(step, navItems.indexOf(startBtn));
    }
  }

  /**
   * Build solo-path level cards. Thin wrapper around _buildLevelCardsShared().
   * Also hides multiplayer-only elements in the shared #lobby-level step.
   */
  _buildLevelCards() {
    // Hide multiplayer elements in the shared level step
    const startBtn = document.getElementById('btn-start-ride');
    const waitText = document.getElementById('level-wait-text');
    const prompt = document.getElementById('level-prompt');
    // Reset START RIDE button state (visibility handled by _showStep)
    if (startBtn) { startBtn.disabled = true; startBtn.style.display = ''; }
    if (waitText) waitText.style.display = 'none';
    if (prompt) prompt.style.display = 'none';
    // Reset difficulty selector interactivity
    const diffSel = document.getElementById('difficulty-selector');
    if (diffSel) { diffSel.style.opacity = ''; diffSel.style.pointerEvents = ''; }

    this._buildLevelCardsShared({
      container: document.getElementById('level-cards'),
      isClickable: true,
      mode: 'solo',
      showTutorial: true,
      startBtn: startBtn,
      backBtn: document.getElementById('btn-back-level'),
      step: this.levelStep
    });
  }

  _rebuildLevelCards() {
    // An online room's level step shows the room's list: no Slingshot or other solo-only cards,
    // and the stoker only watches. Sign-in, a controller or gyro turning on and the rest rebuild
    // through here; they used to swap the SOLO list in (Pete 2026-11-08: Slingshot appeared on
    // one screen, the stoker's after its controller came on, and the stoker's never showed the
    // captain's pick).
    if (this._inOnlineRoom()) {
      if (this._currentStep === this.levelStep) this._rebuildRoomLevelCards();
      return;
    }
    const container = document.getElementById('level-cards');
    container.innerHTML = '';
    this._buildLevelCards();
    // Sync _modeColumns[1] only if we're currently on the level step
    if (this._currentStep === this.levelStep) {
      const centerItems = this._stepCenterItems.get(this.levelStep) || [];
      this._modeColumns[1] = centerItems;
      if (this._modeCol === 1) {
        this._stepItems.set(this.levelStep, centerItems);
      }
      // Refresh items (new cards) while PRESERVING the current focus — don't
      // reset to the step default, which would jump focus off a toggle the
      // user just pressed (e.g. ALL/gyro rebuilds the cards). (#318)
      if (this.menuInput && this.menuInput.gamepadConnected) {
        this._stepFocus.refreshSpatial(this._stepNavItems());
      }
    }
  }

  /**
   * Update difficulty selector based on selected level. Tutorial forces Chill
   * and disables harder options; real levels re-enable all options.
   * @param {string|null} levelId — level ID being selected, or null to enable all
   */
  _updateDifficultyVisibility(levelId) {
    const isTutorial = levelId === 'tutorial';
    // C-2 had Today's Road at one difficulty for everyone; Pete (2026-11-07) opened it up: the rider picks, and it
    // starts on their last pick or Adventurous. A level may still pin one with `fixedDifficulty`.
    const daily = LEVELS.find(l => l.id === levelId && l.isDaily);
    const roadDifficulty = daily && daily.fixedDifficulty;
    const forced = isTutorial ? 'chill' : (daily ? roadDifficulty : null);
    if (!isTutorial && !forced) {
      const chosen = this._savedDifficulty();
      const want = chosen || (daily ? 'adventurous' : null);
      if (want && want !== this.selectedDifficulty) {
        this.selectedDifficulty = want;
        diffSelect(want);
        this._syncForcedDifficulty();
        this._refreshRecordLines();
      }
    }
    const diffBtns = document.querySelectorAll('#difficulty-selector .difficulty-btn');
    if (forced && !isTutorial) {
      diffBtns.forEach(b => {
        b.disabled = true;
        b.classList.add('diff-disabled');
        b.classList.toggle('selected', b.dataset.difficulty === forced);
      });
      this.selectedDifficulty = forced;
      this._syncForcedDifficulty();   // PR #397 M1
      this._refreshRecordLines();
      return;
    }
    diffBtns.forEach(btn => {
      const diff = btn.dataset.difficulty;
      if (isTutorial && diff !== 'chill') {
        btn.disabled = true;
        btn.classList.add('diff-disabled');
      } else {
        btn.disabled = false;
        btn.classList.remove('diff-disabled');
      }
    });
    // Auto-select Chill when tutorial is chosen
    if (isTutorial) {
      diffBtns.forEach(b => b.classList.remove('selected'));
      const chillBtn = document.querySelector('#difficulty-selector .difficulty-btn[data-difficulty="chill"]');
      if (chillBtn) chillBtn.classList.add('selected');
      this.selectedDifficulty = 'chill';
      this._syncForcedDifficulty();   // PR #397 M1
    }
  }

  /** The rider's own last difficulty pick (not a forced one), or null. */
  _savedDifficulty() {
    try {
      const v = localStorage.getItem(DIFFICULTY_PREF_KEY);
      return ['chill', 'adventurous', 'daredevil'].includes(v) ? v : null;
    } catch { return null; }
  }

  /** PR #397 M1 · a forced difficulty (road, tutorial) goes to the stoker too. */
  _syncForcedDifficulty() {
    if (this._roomRole === 'captain' && this._pendingMode === 'multiplayer' && this.net && this.net.connected) {
      this.net.sendProfile(RoomProtocol.difficultySync(this.selectedDifficulty));
    }
  }

  /**
   * Wire click handlers on all .difficulty-btn elements. Keeps both selectors
   * (solo and room) in sync — clicking one updates all matching buttons.
   * Syncs selected difficulty to partner via net.sendProfile if connected.
   * Stores selection in this.selectedDifficulty.
   */
  _setupDifficultySelector() {
    // Wire up both difficulty selectors (solo level step + room step)
    document.querySelectorAll('.difficulty-selector').forEach(selector => {
      const btns = selector.querySelectorAll('.difficulty-btn');
      btns.forEach(btn => {
        btn.addEventListener('click', () => {
          // Sync both selectors
          document.querySelectorAll('.difficulty-btn').forEach(b => b.classList.remove('selected'));
          document.querySelectorAll('.difficulty-btn[data-difficulty="' + btn.dataset.difficulty + '"]')
            .forEach(b => b.classList.add('selected'));
          this.selectedDifficulty = btn.dataset.difficulty;
          try { localStorage.setItem(DIFFICULTY_PREF_KEY, btn.dataset.difficulty); } catch { /* private mode */ }
          // B-3: bests and medals are per difficulty, so the card lines have to
          // follow the choice the player just made.
          this._refreshRecordLines();
          // Sync difficulty to partner in multiplayer
          if (this.net && this.net.connected) {
            this.net.sendProfile(RoomProtocol.difficultySync(btn.dataset.difficulty));
          }
        });
      });
    });
  }

  async _initSteamLicense() {
    if (!window.steam) {
      this.license = new LicenseManager(this.auth);
      return;
    }
    try {
      const available = await window.steam.isAvailable();
      if (!available) {
        this.license = new LicenseManager(this.auth);
        return;
      }
      const subscribed = await window.steam.isSubscribed();
      if (subscribed) {
        this._isSteam = true;
        // #517: Help's Profile line said "Sign in with Google" here too.
        const helpProfile = document.getElementById('help-profile-desc');
        if (helpProfile) helpProfile.textContent = '— You are signed in with Steam; your scores save automatically';
        // Shim: Steam ownership = fully licensed, no network checks needed
        this.license = {
          isLicensed: true,
          isFreePlay: false,
          accessLevel: 'licensed',
          _license: { licensed: true },
          check: async () => {},
          refresh: async () => {},
          clear: () => {},
        };
        // Hide all Google sign-in UI on Steam — Steam users auth via Steam identity
        const gsiBtn = document.getElementById('gsi-button-container');
        if (gsiBtn) gsiBtn.style.display = 'none';
        const signInBtn = document.getElementById('btn-sign-in');
        if (signInBtn) signInBtn.style.display = 'none';
        // No Sign out — Steam auth is tied to Steam identity
        this._syncProfileElements();
      } else {
        this.license = new LicenseManager(this.auth);
      }
    } catch (e) {
      console.warn('Steam license check failed, falling back to LicenseManager', e);
      this.license = new LicenseManager(this.auth);
    }
  }

  _setupAuth() {
    this.profilePopup = document.getElementById('profile-popup');
    const popupName = document.getElementById('profile-popup-name');
    const card = /** @type {any} */ (document.getElementById('profile-popup-card'));
    const signin = /** @type {any} */ (document.getElementById('profile-popup-providers'));

    // Initialize auth: Steam signs in by itself; everyone else can sign in
    // with Discord from the Profile popup (#612; Google is no longer offered).
    if (this._isSteam) this.auth.loginWithSteam();

    // Steam identity is automatic, so there's no meaningful logout on Steam (#332).
    // Elsewhere (web, or the desktop app without Steam) Discord can sign back in.
    this._syncProfileElements();

    // Save original SVG to restore on logout
    const profileSvg = this.toggleProfile.innerHTML;
    // #517: the desktop/TV bar's Profile pill shows the picture too.
    const barProfile = document.getElementById('bar-profile');
    const barProfileSvg = barProfile ? barProfile.innerHTML : '';
    // #612: Discord's picture on the left of "Profile", Steam's on the right.
    const setBarAvatars = (pics) => {
      if (!barProfile) return;
      barProfile.innerHTML = barProfileSvg;
      const discord = pics.find((p) => p.provider === 'discord');
      const steam = pics.find((p) => p.provider === 'steam');
      const other = !discord && !steam ? pics[0] : null;
      const mk = (p) => {
        const img = document.createElement('img');
        img.className = 'bar-avatar';
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.dataset.provider = p.provider;
        img.src = this._avatarCache.get(p.avatar) || p.avatar;
        return img;
      };
      const svg = barProfile.querySelector('svg');
      if ((discord || other) && svg) svg.replaceWith(mk(discord || other));
      if (steam) barProfile.append(mk(steam));
    };

    const updateUI = (user) => {
      // P1's seat card shows their picture and name once signed in (#612).
      queueMicrotask(() => { try { this._refreshHostNext(); } catch (e) {} });
      if (user) {
        this.toggleProfile.classList.add('active');
        this.toggleLeaderboard.classList.add('active');
        const pics = identityPictures(user);
        popupName.textContent = user.name || '';
        // One line per login: Discord always (a missing one is the Link Discord button: a Steam
        // player can add it, and it puts both on one House Tandem account), Steam when it is
        // linked or this is the Steam build. Pictures come from the avatar cache when it has them.
        const ids = user.identities || {};
        this._syncProfileElements(ids);
        const cached = {};
        for (const k of Object.keys(ids)) cached[k] = { ...ids[k], avatar: ids[k] && ids[k].avatar ? (this._avatarCache.get(ids[k].avatar) || ids[k].avatar) : ids[k] && ids[k].avatar };
        card.user = { ...user, identities: cached };
        if (pics[0]) {
          const first = pics[0].avatar;
          this.toggleProfile.innerHTML = '<img src="' + (this._avatarCache.get(first) || first) + '" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover;">';
        }
        setBarAvatars(pics);
        // Fire-and-forget: fetch and upgrade to blob URLs
        const uncached = pics.map((p) => p.avatar).filter((a) => a && !this._avatarCache.has(a));
        if (uncached.length) {
          this._cacheAvatarUrls(uncached).then(() => {
            if (this.auth.getUser() !== user) return;
            const img = this.toggleProfile.querySelector('img');
            if (img && pics[0]) img.src = this._avatarCache.get(pics[0].avatar) || pics[0].avatar;
            setBarAvatars(pics);
            // (the card changes its nodes in place, lab #152: the pad's focus stays if it is open)
            const fresh = {};
            for (const k of Object.keys(ids)) fresh[k] = { ...ids[k], avatar: ids[k] && ids[k].avatar ? (this._avatarCache.get(ids[k].avatar) || ids[k].avatar) : ids[k] && ids[k].avatar };
            card.user = { ...user, identities: fresh };
          });
        }
      } else {
        this.toggleProfile.classList.remove('active');
        this.toggleLeaderboard.classList.remove('active');
        this.toggleProfile.innerHTML = profileSvg;
        setBarAvatars([]);
        this.profilePopup.classList.remove('visible');
      }
    };
    this._profileUpdateUI = updateUI;

    this.auth.onLogin(async (user) => {
      updateUI(user);
      this._sendRoomProfile();   // #708 · signed in mid-room: the partner's screen gets my picture
      this._hideProfileDevice();
      this.profilePopup.classList.remove('visible');
      analytics.trackEvent('auth_complete', {});
      // Check license and update mode buttons + level cards
      await this.license.check();
      this._updateModeButtons();

      // Migrate anonymous tuning to logged-in user if they don't have their own
      this._migrateAnonymousTuning(user);

      this._rebuildLevelCards();
      // Fetch server-side achievements (D1 is source of truth for logged-in users)
      try {
        const me = await this.auth.getMe();
        if (me && me.achievements) {
          this._achievements.mergeFromServer(
            me.achievements.map(a => ({ id: a.achievement_id, earnedAt: a.earned_at }))
          );
        }
      } catch (e) {
        console.warn('Failed to fetch server achievements on login', e);
      }
      // housetandem-web #37 · the riding stats: this device's unsynced counts join the account once,
      // and the account's come back (badges they earn arrive quietly, as one note)
      this._syncAccountStats();
      this._checkAccountNotices();   // #612 · linked / combined lately? (with undo)
      // Sync all earned achievements to Steam profile (catches web/mobile unlocks)
      if (this._isSteam) {
        this._achievements.syncToSteam();
      }

      // A live online session (a ride, or a room with the partner in it) is never replaced by a
      // queued "sign in, then create / join": drop the queue instead.
      if (this.net && this.net.connected) { this._roomSession.pendingJoinCode = null; this._roomSession.pendingCreate = false; }
      // Resume auto-join if user arrived via shared URL before logging in
      if (this._roomSession.pendingJoinCode) {
        const code = this._roomSession.pendingJoinCode;
        this._roomSession.pendingJoinCode = null;
        this._showStep(this.joinStep);
        const suffix = code.slice(-4);
        document.getElementById('room-code-input').value = suffix;
        this._lastFailedCode = code;
        this._joinRoom(code);
      }

      // Resume room creation after login / auth refresh
      if (this._roomSession.pendingCreate) {
        this._roomSession.pendingCreate = false;
        if (this.auth.token) {
          this._showStep(this.hostStep);
          this._createRoom();
        } else {
          // Login succeeded but server token exchange failed — show on host step
          this._showStep(this.hostStep);
          const statusEl = document.getElementById('host-status');
          statusEl.textContent = (this.auth.lastAuthError || 'Server auth failed') + ' — please reload';
          statusEl.className = 'conn-status error';
        }
      }
    });

    // Logout: sync achievements to server, then clear local state.
    // sync: false after "Separate them" (#612): this device holds the combined
    // account's badges, which must not be pushed back onto the account that stays.
    this._signOut = async ({ sync = true } = {}) => {
      if (sync) {
        // Push local achievements to server before clearing (no-op if none/anon)
        await this._achievements.syncToServer();
        // housetandem-web #37 · the riding stats and time in game go up, then the device starts empty:
        // the next ride signed out (or the next account) never inherits this player's numbers
        if (this.playtime) this.playtime.flush();
        await this._achievements.syncStats().catch(() => {});
      }
      this._achievements.clear();
      this._achievements.resetStats();
      this.license.clear();
      this.auth.logout();
      updateUI(null);
      this._updateModeButtons();
      this._rebuildLevelCards();
    };
    card.addEventListener('uf-profile-signout', () => this._signOut());
    // A Steam player links Discord: always the device code (QR, or this computer's browser).
    card.addEventListener('uf-profile-link', (e) => { if (e.detail && e.detail.provider === 'discord') this._showProfileDevice(); });
    this._bindAccountNotice(updateUI);

    signin.addEventListener('uf-signin', async (e) => {
      const provider = e.detail && e.detail.provider;
      if (provider === 'steam') {
        // Steam build, signed out: sign back in with this PC's Steam account.
        if (!this._isSteam) return;
        this._profileDiag('SIGN IN WITH STEAM');
        const ok = await this.auth.loginWithSteam();
        if (!ok) { this._showProfileError(this.auth.lastAuthError || 'Steam sign-in is unavailable'); return; }
        updateUI(this.auth.getUser());
        this._updateModeButtons();
        this.profilePopup.classList.remove('visible');
        return;
      }
      if (provider !== 'discord') return;
      // #612 · Sign in with Discord. On this device: go to Discord and back. In
      // the desktop app: the device code, QR first (a phone from the couch), with
      // OPEN ON THIS COMPUTER under it for a player at the desk. The browser no
      // longer opens by itself: on a TV it opened out of sight.
      if (this._hasDesktopBrowser()) { await this._showProfileDevice(); return; }
      const ok = await this.auth.signInWithDiscordRedirect();
      if (!ok) this._showProfileError(this.auth.lastAuthError || 'Discord sign-in is unavailable');
    });

    // Back buttons close the popup
    document.getElementById('profile-popup-back').addEventListener('click', () => {
      this._profileDiag('CLOSE clicked');
      this.profilePopup.classList.remove('visible');
    });
    document.getElementById('profile-popup-signin-back').addEventListener('click', () => {
      this.profilePopup.classList.remove('visible');
    });

    document.getElementById('profile-popup-open-browser').addEventListener('click', () => {
      if (this._profileDevUrl && this._hasDesktopBrowser()) window.electronApp.openSignIn(this._profileDevUrl);
    });

    // Back from a Discord redirect: sign in with what it brought.
    this.auth.resumeFromRedirect().catch((e) => console.warn('AUTH: Discord redirect sign-in failed', e));
    // Pick up sign-ins linked elsewhere (Discord linked from the Steam build shows on the web).
    if (this.auth.isLoggedIn() && !this.auth.isTokenExpired()) {
      this.auth.refreshProfile().then((u) => { if (u) updateUI(u); this._checkAccountNotices(); }).catch(() => {});
    }

    // Close popup when clicking outside
    document.addEventListener('click', (e) => {
      if (!this.profilePopup.classList.contains('visible')) return;
      if (this.profilePopup.contains(e.target)) return;
      if (this.toggleProfile.contains(e.target)) return;
      this.profilePopup.classList.remove('visible');
    });

    // Leaderboard (#517: a kit sheet — its Close, the scrim, Esc and B all
    // close it; the video and the pad focus stop with it whatever closed it).
    this._leaderboardSheet = /** @type {any} */ (document.getElementById('leaderboard-modal'));
    this._leaderboardSheet.addEventListener('uf-sheet:close', () => this._onLeaderboardClosed());
    // #540: Achievements, a sibling sheet of the Leaderboard, and one
    // achievement's detail card, a second sheet over it.
    this._achievementsSheet = /** @type {any} */ (document.getElementById('achievements-modal'));
    this._achievementsSheet.addEventListener('uf-sheet:close', () => this._onAchievementsClosed());
    this._achDetailSheet = /** @type {any} */ (document.getElementById('ach-detail'));
    this._achDetailSheet.addEventListener('uf-sheet:close', () => this._onAchievementDetailClosed());
    // #548: the Dressing Room shell (cards are built per open by js/dressing-room.js).
    this._roomSheet = /** @type {any} */ (document.getElementById('dressing-room'));
    // #672: the online room's WARDROBE (both sides; △ / Y does the same from a pad).
    const roomWardrobeBtn = document.getElementById('btn-room-wardrobe');
    if (roomWardrobeBtn) roomWardrobeBtn.addEventListener('click', () => { if (this._inOnlineRoom()) this._openDressingRoom(1); });
    // #667: HOST INSTEAD (a full-game guest in a demo host's room).
    const hostInsteadBtn = document.getElementById('btn-host-instead');
    if (hostInsteadBtn) hostInsteadBtn.addEventListener('click', () => { this._hostInstead(); });
    this._achDetailId = null;   // the badge the card is showing (focus returns to it)

    // Restore UI if already logged in from localStorage
    if (this.auth.isLoggedIn()) {
      updateUI(this.auth.getUser());

      // Proactively refresh expired JWT before anything needs it
      const tokenReady = this.auth.isTokenExpired()
        ? this.auth.ensureValidToken().catch(() => false)
        : Promise.resolve(true);

      tokenReady.then(() => {
        // Check license and update mode buttons + level cards
        this.license.check().then(() => {
          this._updateModeButtons();
          this._rebuildLevelCards();
        }).catch(() => {});
        // Sync achievements from D1 for returning users
        this.auth.getMe().then(me => {
          if (me && me.achievements) {
            this._achievements.mergeFromServer(
              me.achievements.map(a => ({ id: a.achievement_id, earnedAt: a.earned_at }))
            );
          }
        }).catch(() => {}).then(() => this._syncAccountStats());
      });
    }
    this._updateModeButtons();
  }

  /**
   * housetandem-web #37 · sync the lifetime stats with the signed-in account.
   * Badges the merged stats earn come quietly, with one note instead of a toast each.
   */
  async _syncAccountStats() {
    let res = null;
    try { res = await this._achievements.syncStats(); } catch (e) { res = null; }
    // #736 · a sign-in that brought in saved riding: one welcome screen, with any new bikes
    let shown = null;
    if (this._currentStep === this.modeStep && !this._sheetShowing()) {
      shown = this.checkNewBikes({
        signIn: true,
        focus: this._stepFocus,
        onRide: (key) => { if (this.pickBike(key)) document.getElementById('btn-solo')?.click(); },
      });
    }
    if (!res || !res.ok) return;
    const n = res.newlyEarned.length;
    if (n > 0 && !shown) showInfoToast('🏅', n === 1 ? res.newlyEarned[0].name : n + ' achievements from your riding', 'Saved to your House Tandem account');
  }

  async _requestMotion() {
    if (this.input && this.input.needsMotionPermission) {
      await this.input.requestMotionPermission();
    }
  }

  /** Sync lobby motion flags after permission is granted.
   *  Only auto-enables on first grant — if the user previously had motion
   *  and manually toggled it off, respect their choice.
   */
  _syncMotionState() {
    if (this.input && (this.input.motionEnabled || this.input.gyroConnected)) {
      if (!this.motionActive && !this._motionPermitted) {
        this._showMotionToggle();
        this._motionPermitted = true;
        this.motionActive = true;
        this._setToggleActive('motion', true);
        this._updateTutorialButton();
      }
    }
  }

  _detectAndSetInputMethod() {
    let method = 'keyboard';
    if (this.input) {
      if (this.input.gyroConnected) method = 'gamepad_gyro';
      else if (this.input.gamepadConnected) method = 'gamepad_stick';
      else if (this.input.motionEnabled) method = 'gyro';
      else if (this.motionActive) method = 'gyro';
      // On mobile, motion permission may be granted but events haven't fired yet
      else if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) method = 'gyro';
    }
    analytics.setInputMethod(method);
    analytics.trackEvent('input_select', { method });
  }

  /**
   * Update mode buttons based on auth + license state.
   *   Playtest: all players get full access (SOLO RIDE + RIDE TOGETHER)
   */
  _updateModeButtons() {
    const btnSolo = document.getElementById('btn-solo');
    const btnTogether = document.getElementById('btn-together');
    const access = this.license.accessLevel;

    // All players get full access during playtest
    // `label` (not textContent): uf-button keeps its `sub` second line across it.
    btnSolo.label = 'SOLO RIDE';
    btnTogether.classList.remove('role-locked');
    btnTogether.label = 'RIDE TOGETHER';

    // License status icon next to version: 🔒 not licensed, ✅ licensed, 🆓 free play
    const licIcon = document.getElementById('lobby-license-icon');
    if (licIcon) {
      const freePlay = this.license.isFreePlay;
      const paidLicense = !!(this.license._license && this.license._license.licensed);
      if (paidLicense) {
        licIcon.textContent = '\u2705'; // ✅
      } else if (freePlay) {
        licIcon.textContent = '\uD83C\uDD93'; // 🆓
      } else {
        licIcon.textContent = '\uD83D\uDD12'; // 🔒
      }
    }
  }

  /**
   * Update role buttons: lock START A RIDE for unlicensed users.
   */
  _updateRoleButtons() {
    const btnCaptain = document.getElementById('btn-captain');
    btnCaptain.classList.remove('role-locked');
    btnCaptain.variant = 'accent';
    btnCaptain.innerHTML = 'START A RIDE<br><span class="lobby-role-desc">Captain &middot; Front seat</span>';
  }

  // ── Permission toggles ──────────────────────────────────────
  // Track whether the browser permission has been obtained (separate from
  // the user's on/off toggle choice). Once a browser permission is granted
  // we remember it so re-enabling doesn't re-prompt.

  _toggleAll() {
    // ALL covers motion + music.
    const allOn = (!this._motionAvailable() || this.motionActive) && this.musicActive;
    if (allOn) {
      if (this._motionAvailable() && this.motionActive) this._toggleMotion();
      if (this.musicActive) this._toggleMusic();
    } else {
      if (this._motionAvailable() && !this.motionActive) this._toggleMotion();
      if (!this.musicActive) this._toggleMusic();
    }
  }

  _motionAvailable() {
    return this.toggleMotion.style.display !== 'none';
  }

  _showMotionToggle() {
    this.toggleMotion.style.display = '';

    // Update motion toggle icon: gamepad gyro vs phone tilt
    const svg = document.getElementById('motion-icon-svg');
    if (svg) {
      const isGamepad = this.input && this.input.gamepadConnected;
      if (isGamepad) {
        // Gamepad with tilt waves — represents controller gyro
        svg.innerHTML =
          '<rect x="3" y="6" width="14" height="9" rx="2"/>' +
          '<circle cx="7" cy="10.5" r="1.5" fill="currentColor" stroke="none"/>' +
          '<line x1="11" y1="9" x2="13" y2="9"/>' +
          '<line x1="12" y1="8" x2="12" y2="10"/>' +
          '<path d="M4 4c-1 0.5-1 1.5 0 2" opacity="0.6"/>' +
          '<path d="M16 4c1 0.5 1 1.5 0 2" opacity="0.6"/>';
      } else {
        // Phone with tilt waves — represents mobile tilt
        svg.innerHTML =
          '<rect x="6" y="2" width="8" height="16" rx="2"/>' +
          '<circle cx="10" cy="14" r="1" fill="currentColor" stroke="none"/>' +
          '<path d="M3 6c-1 1.5-1 3.5 0 5" opacity="0.6"/>' +
          '<path d="M17 6c1 1.5 1 3.5 0 5" opacity="0.6"/>';
      }
    }

    // Show joystick toggle when gamepad is connected
    if (this.input && this.input.gamepadConnected) {
      this.toggleJoystick.style.display = '';
      // Load persisted joystick preference
      try {
        const saved = localStorage.getItem('tandemonium_joystick');
        if (saved === 'off') {
          this.joystickActive = false;
          if (this.input) this.input.suppressGamepadLean = true;
        }
      } catch {}
      if (this.input && this.input.gyroConnected) this._joystickOffForGyro();
      this._setToggleActive('joystick', this.joystickActive);
    }

    this._updateTutorialButton();
  }

  /** Copy anonymous tuning to a logged-in user's key if they don't have one yet. */
  _migrateAnonymousTuning(user) {
    if (!user || !user.id) return;
    const userKey = 'tandemonium_motion_tuning_' + user.id;
    const anonKey = 'tandemonium_motion_tuning';
    try {
      // Only migrate if user has no saved tuning
      if (localStorage.getItem(userKey)) return;
      const anonData = localStorage.getItem(anonKey);
      if (!anonData) return;
      localStorage.setItem(userKey, anonData);
    } catch {}
  }

  /** Returns the per-user localStorage key for motion tuning. */
  _tuningKey() {
    const userId = this.auth && this.auth.isLoggedIn() && this.auth.getUser() ? this.auth.getUser().id : null;
    return userId ? 'tandemonium_motion_tuning_' + userId : 'tandemonium_motion_tuning';
  }

  _needsMotionTuning() {
    // Only gate levels for motion/gyro players — keyboard/joystick-only don't need calibration
    const hasMotion = this.motionActive && (
      (this.input && this.input.motionEnabled) ||
      (this.input && this.input.gyroConnected)
    );
    if (!hasMotion) return false;
    try {
      const saved = localStorage.getItem(this._tuningKey());
      if (!saved) return true;
      const data = JSON.parse(saved);
      if (data.version !== 1) return true;
      // Re-require if input type changed
      const curType = (this.input && this.input.gyroConnected) ? 'gyro' : 'phone';
      return data.inputType !== curType;
    } catch { return true; }
  }

  _updateTutorialButton() {
    // Rebuild level cards + tutorial button + gamepad nav in one pass.
    // This ensures the gamepad navigation list stays in sync when the
    // tutorial button appears/disappears due to motion toggle changes.
    const container = document.getElementById('level-cards');
    if (container && container.children.length > 0) {
      this._rebuildLevelCards();
    }
  }

  /**
   * Hot-swap support: when the user unplugs their active controller mid-
   * lobby, clear the motion UI state so a fresh controller triggers the
   * toggle to re-appear. Listens for slot P1's 'hid-unbound' event
   * (ControllerManager fires this when the physical device disconnects
   * or the slot detaches).
   */
  _setupGamepadHotSwap() {
    if (!this.controllerManager) return;
    // P1's slot lost its WebHID source: while the slot exists ('hid-unbound' on the slot), or
    // with the slot itself (a slot unbound while it held a WebHID source).
    const mgr = this.controllerManager;
    const detached = () => {
      if (this._motionPermitted || this.motionActive) {
        console.log('Lobby: P1 HID detached, clearing motion state');
        this._motionPermitted = false;
        this.motionActive = false;
        this._setToggleActive('motion', false);
      }
    };
    const follow = (slot) => {
      let hadHid = !!slot.hidDevice;
      slot.on((s, event) => {
        if (event === 'hid-bound') hadHid = true;
        else if (event === 'hid-unbound') { hadHid = false; detached(); }
        else if (event === 'player-controller-slot-unbound' && hadHid) detached();
      });
    };
    mgr.on('player-controller-slot-bound', ({ slot }) => { if (slot.id === 'P1') follow(slot); });
    const now = slotIn(mgr, 'P1');
    if (now) follow(now);
  }

  _updateAllToggle() {
    const motionOk = !this._motionAvailable() || this.motionActive;
    if (motionOk && this.musicActive) {
      this.toggleAll.classList.add('active');
    } else {
      this.toggleAll.classList.remove('active');
    }
  }

  _toggleMotion() {
    // Gamepad + WebHID: true on/off toggle for controller gyro
    if (this.input && this.input.gamepadConnected && navigator.hid) {
      if (this.motionActive) {
        // Turning off — check if joystick is also off
        if (!this.joystickActive) {
          this._showKeyboardConfirm('motion');
          return;
        }
        // Turn off — disable gyro steering but keep device connected
        this.motionActive = false;
        this.input.motionEnabled = false;
        this.input.motionLean = 0;
        this._setToggleActive('motion', false);
        this._updateTutorialButton();
        return;
      }
      if (this._motionPermitted) {
        // Re-enable previously connected gyro
        this.motionActive = true;
        this.input.motionEnabled = true;
        this.input.startTiltCalibration();
        this._setToggleActive('motion', true);
        this._updateTutorialButton();
        return;
      }
      // First time — request WebHID access via the manager. This is a
      // user-gesture path (triggered by a toggle click), so
      // navigator.hid.requestDevice is allowed. The manager pairs the
      // device into its pool and attaches it to P1's slot; slot events
      // (hid-bound) will flip motion UI state via the subscriber in
      // _runDesktopGamepadDetection.
      // #909 review: Player 1's phone shows a menu pad (gamepadConnected), but its place takes no
      // WebHID device: nothing to connect for it.
      if (this.controllerManager && !this.input.phoneSlot) {
        this._publishHeldHidDevices();
        this.controllerManager.connectHidDevice({ playerControllerSlot: 'P1' }).catch((err) => {
          console.warn('Gyro connect failed:', err);
        });
      }
      return;
    }

    // Mobile: if already permitted, show recalibrate popup
    if (this._motionPermitted) {
      this._showRecalPopup();
      return;
    }
    if (this.input) {
      this.input.requestMotionPermission();
      // Check after a short delay (iOS permission dialog is async)
      setTimeout(() => {
        if (this.input.motionEnabled) {
          this._motionPermitted = true;
          this.motionActive = true;
          this._setToggleActive('motion', true);
          this._updateTutorialButton();
        }
      }, 500);
    }
  }

  /**
   * #576 · a pad with a gyro steers by gyro: the stick starts OFF. Only a
   * default: a rider who has set the Joystick toggle themselves keeps their
   * choice (tandemonium_joystick in localStorage).
   */
  _joystickOffForGyro() {
    // #646: the choice is P1's controller's. A pad with its own Stick or Gyro
    // choice (or the migrated screen-wide one) rides with that instead.
    const padKey = this._p1SettingsKey();
    if (padKey) {
      const s = this.controllerSettings.get(padKey);
      if (s.stick !== null || s.gyro === false) { this._applyP1ControllerSettings(); return; }
    } else {
      let saved = null;
      try { saved = localStorage.getItem('tandemonium_joystick'); } catch {}
      if (saved !== null) return;
    }
    if (!this.joystickActive) return;
    // Never leave a rider with nothing to steer by: only once the gyro is live.
    if (!this.input || !this.input.motionEnabled) return;
    this.joystickActive = false;
    if (this.input) this.input.suppressGamepadLean = true;
    this._setToggleActive('joystick', false);
  }

  _toggleJoystick() {
    if (this.joystickActive) {
      // Turning off — check if motion is also off
      if (!this.motionActive) {
        this._showKeyboardConfirm('joystick');
        return;
      }
      this.joystickActive = false;
      this._setToggleActive('joystick', false);
      if (this.input) this.input.suppressGamepadLean = true;
      try { localStorage.setItem('tandemonium_joystick', 'off'); } catch {}
    } else {
      this.joystickActive = true;
      this._setToggleActive('joystick', true);
      if (this.input) this.input.suppressGamepadLean = false;
      try { localStorage.setItem('tandemonium_joystick', 'on'); } catch {}
    }
  }

  _showKeyboardConfirm(source) {
    // Turn off the toggle immediately
    if (source === 'joystick') {
      this.joystickActive = false;
      this._setToggleActive('joystick', false);
      if (this.input) this.input.suppressGamepadLean = true;
      try { localStorage.setItem('tandemonium_joystick', 'off'); } catch {}
    } else {
      this.motionActive = false;
      if (this.input) { this.input.motionEnabled = false; this.input.motionLean = 0; }
      this._setToggleActive('motion', false);
      this._updateTutorialButton();
    }

    // Show brief "Keyboard only!" notice — tapping the toggle again will re-enable
    const popup = document.getElementById('keyboard-confirm-popup');
    popup.classList.add('visible');
    // Auto-dismiss after 2s or on any click
    const dismiss = () => {
      popup.classList.remove('visible');
      document.removeEventListener('click', autoDismiss, true);
      clearTimeout(timer);
    };
    const autoDismiss = () => dismiss();
    const timer = setTimeout(dismiss, 2000);
    setTimeout(() => document.addEventListener('click', autoDismiss, true), 0);
  }

  _showRecalPopup() {
    const popup = document.getElementById('motion-recal-popup');
    popup.classList.add('visible');

    // Load current feel value into slider
    const slider = document.getElementById('lobby-feel-slider');
    const currentFeel = TUNE.steeringFeel != null ? TUNE.steeringFeel : 0.5;
    slider.value = Math.round(currentFeel * 100);
    slider.oninput = () => this._applySteeringFeel(slider.value / 100);

    const dismiss = () => {
      popup.classList.remove('visible');
      document.removeEventListener('click', outsideClick, true);
    };

    document.getElementById('btn-recalibrate').onclick = () => { this._recalibrateSteering(); dismiss(); };
    document.getElementById('btn-recal-cancel').onclick = dismiss;

    // Click outside to dismiss
    const outsideClick = (e) => {
      if (!popup.contains(e.target) && e.target.id !== 'toggle-motion') {
        dismiss();
      }
    };
    // Defer to avoid immediate trigger
    setTimeout(() => document.addEventListener('click', outsideClick, true), 0);
  }

  _setToggleActive(name, active) {
    const el = name === 'motion' ? this.toggleMotion
             : name === 'joystick' ? this.toggleJoystick
             : this.toggleMusic;
    if (active) {
      el.classList.add('active');
    } else {
      el.classList.remove('active');
    }
    this._updateAllToggle();
    this._syncSystemBar();
  }

  // ============================================================
  // DESKTOP / TV SYSTEM BAR + CONTROLS SHEET (#428 layout A)
  // ============================================================
  // At ≥1024px the round toggle columns, the Back hint and the credits footer
  // give way to <uf-system-bar id="lobby-bar"> (css/lobby-tv.css). Its pills
  // run the same handlers as the toggles; Stick / Gyro steering live in the
  // Players sheet (#646, <uf-sheet id="players-sheet">) behind one pill that names
  // the controller in use. Below 1024px none of this shows and the toggles
  // work as before.

  _initSystemBar() {
    const $ = (id) => document.getElementById(id);
    this._bar = $('lobby-bar');
    this._playersSheet = $('players-sheet');   // #646: Players replaces Controls
    if (!this._bar || !this._playersSheet) return;
    this._tvQuery = window.matchMedia('(min-width: 1024px)');
    // The next-bike line on the Achievements pill shows only while the bar fits one row (see
    // _fitBarNext). Any size change re-checks: the window, a pill's text, Back or Quit coming and going.
    if (typeof ResizeObserver === 'function') {
      this._barFit = new ResizeObserver(() => this._fitBarNext());
      this._barFit.observe(this._bar);
      this._bar.querySelectorAll('uf-button').forEach((b) => this._barFit.observe(b));
    }
    const pill = (id, fn) => {
      const el = $(id);
      // stopPropagation: the popups' "click outside closes" listeners must not
      // see the pill click that just opened them.
      el?.addEventListener('click', (e) => { e.stopPropagation(); fn(el); });
      return el;
    };
    this._barPills = {
      help: pill('bar-help', () => this._openHelp()),
      leaderboard: pill('bar-leaderboard', () => this._openLeaderboard()),
      achievements: pill('bar-achievements', () => this._openAchievements()),   // #540
      profile: pill('bar-profile', (el) => { this._anchorPopup(this.profilePopup, el); this._toggleProfile(); }),
      players: pill('bar-players', () => this._openPlayersSheet()),   // #646
      music: pill('bar-music', (el) => {
        if (this._volumePicker.classList.contains('visible')) { this._hideVolumePicker(); return; }
        this._anchorPopup(this._volumePicker, el);
        this._showVolumePicker();
      }),
      settings: pill('bar-settings', () => $('ctrl-settings-btn')?.click()),
      // #172: desktop app only; _syncSystemBar shows it on the mode step.
      quit: pill('bar-quit', () => this._openQuitSheet()),
    };
    this._bar.addEventListener('uf-system-bar:back', () => this._goBack());
    this._canQuit = canQuitApp(window);

    // Spatial focus: the pills join the toggle columns (hidden toggles and,
    // below 1024px, the hidden bar are skipped by the FocusController).
    const p = this._barPills;
    this._modeColumns[0].push(p.help, p.leaderboard, p.achievements, p.profile);
    this._modeColumns[2].push(p.players, p.music, p.settings, p.quit);   // #517: Quit on the far right
    // The bike chooser's ‹ › join the D-pad focus too: a phone controller or a TV
    // remote has no L1 / R1, so ← from RIDE TOGETHER lands on › and OK changes
    // the bike. Hidden off the first page, where the focus skips them.
    this._modeColumns[0].push(...['bike-prev', 'bike-next'].map((id) => $(id)).filter(Boolean));
    // Explicit links (the nearest-by-geometry pick from RIDE TOGETHER is "Connect it").
    // Only in the TV layout: on a phone-width screen the chooser sits above the buttons.
    const linkChooser = () => {
      const tv = this._tvQuery.matches;
      for (const id of ['btn-together', 'btn-solo']) { const el = $(id); if (el) { if (tv) el.dataset.navLeft = 'bike-next'; else delete el.dataset.navLeft; } }
      const next = $('bike-next');
      if (next) { if (tv) next.dataset.navRight = 'btn-together'; else delete next.dataset.navRight; }
    };
    linkChooser();
    this._tvQuery.addEventListener?.('change', linkChooser);

    // Popups that lived inside the (now hidden) toggle columns move to <body>
    // on desktop and anchor above their pill; back in place on a phone.
    this._barPopups = ['profile-popup', 'volume-picker', 'keyboard-confirm-popup'].map((id) => {
      const el = $(id);
      return el ? { el, parent: el.parentNode, next: el.nextSibling } : null;
    }).filter(Boolean);
    const place = () => {
      for (const p2 of this._barPopups) {
        if (this._tvQuery.matches) { if (p2.el.parentNode !== document.body) { document.body.appendChild(p2.el); p2.el.classList.add('bar-popup'); } }
        else if (p2.el.parentNode !== p2.parent) { p2.parent.insertBefore(p2.el, p2.next); p2.el.classList.remove('bar-popup'); p2.el.style.left = p2.el.style.bottom = ''; }
      }
    };
    place();
    this._tvQuery.addEventListener('change', place);

    // Credits + version move into Help on desktop (the footer is hidden there).
    const credits = document.querySelector('#lobby .lobby-credits');
    const helpInner = $('help-modal-inner');
    if (credits && helpInner) {
      const copy = credits.cloneNode(true);
      copy.className = 'help-credits';   // not .lobby-credits: the old desktop CSS pins that to the screen bottom
      copy.querySelectorAll('[id]').forEach((el) => {
        const orig = $(el.id);
        el.removeAttribute('id');
        if (orig && (el.tagName === 'BUTTON')) el.addEventListener('click', () => orig.click());
      });
      helpInner.appendChild(copy);
      this._helpCredits = copy;
    }

    // ── Esc = Back for keyboard / mouse players (#428) ──
    // Closes whatever is open first (a kit sheet handles its own Esc and
    // marks the event; help, leaderboard, profile and volume popups here),
    // then steps back like ◯ / B. A text field keeps its own Esc.
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (!this.lobbyEl || this.lobbyEl.style.display === 'none') return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (document.querySelector('.phone-qr-panel.open')) return;   // the phone panel closes itself
      if (document.querySelector('#options-overlay.visible')) return; // Options closes itself (game.js)
      if (this.helpModal && this.helpModal.open) { this._closeHelp(); e.preventDefault(); return; }
      if (this._leaderboardSheet && this._leaderboardSheet.open) { this._closeLeaderboard(); e.preventDefault(); return; }
      if (this.profilePopup && this.profilePopup.classList.contains('visible')) { this.profilePopup.classList.remove('visible'); e.preventDefault(); return; }
      if (this._volumePicker && this._volumePicker.classList.contains('visible')) { this._hideVolumePicker(); e.preventDefault(); return; }
      const flow = $('lobby-flow');
      if (flow && flow.current && flow.current !== 'lobby-mode') { this._goBack(); e.preventDefault(); }
    });

    // ── Join with a code (desktop keypad) ──
    const joinCode = /** @type {any} */ ($('join-code-tv'));
    if (joinCode) {
      joinCode.addEventListener('submit', (e) => {
        const status = $('join-status');
        if (status) { status.textContent = 'Connecting...'; status.className = 'conn-status'; status.style.display = ''; }
        this._joinRoom('TNDM-' + e.detail.code);
      });
      // JOIN enables on the 4th character: let the pad reach it (after the keypad syncs it).
      joinCode.addEventListener('input', () => requestAnimationFrame(() => this._refreshJoinKeypadFocus()));
      // A physical keyboard types straight in while the keypad is up.
      window.addEventListener('keydown', (e) => {
        if (!$('join-tv')?.classList.contains('on') || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.target instanceof HTMLInputElement) return;
        if (e.key === 'Backspace') { joinCode.backspace(); e.preventDefault(); }
        else if (e.key === 'Enter' && joinCode.complete) { joinCode.submit(); e.preventDefault(); }
        else if (e.key.length === 1 && joinCode.type(e.key)) e.preventDefault();
      });
    }

    // ── Players sheet (#646) ── who is playing, their controllers and each controller's settings.
    const sheet = this._playersSheet;
    sheet.attachFocus(this._stepFocus);
    this._players = new PlayersSheet(this, sheet);
    $('players-done')?.addEventListener('click', () => sheet.close());
    $('set-phone')?.addEventListener('uf-setting:open', () => { sheet.close(); $('btn-mode-phone')?.click(); });
    sheet.addEventListener('uf-sheet:close', () => { this._stepFocus.setSlider(null); this._syncSystemBar(); });

    // ── Quit confirm (#172) ── desktop app only. The kit sheet handles B /
    // Esc / scrim / its Close control; QUIT asks main to app.quit().
    this._quitSheet = $('quit-sheet');
    if (this._quitSheet && this._canQuit) {
      this._quitSheet.attachFocus(this._stepFocus);
      $('quit-cancel')?.addEventListener('click', () => this._quitSheet.close());
      $('quit-confirm')?.addEventListener('click', () => {
        const btn = $('quit-confirm');
        if (btn) btn.setAttribute('disabled', '');   // one request: the window is on its way out
        analytics.trackEvent('app_quit', { from: 'lobby' });
        if (!requestAppQuit(window) && btn) btn.removeAttribute('disabled');
      });
    }
    this._initGyroTip();
    this._initSteamInputNotice();
    this._syncSystemBar();
  }

  /** Steam Input holds a motion controller: say so once, and open Steam's settings (js/steam-input-notice.js). */
  _initSteamInputNotice() {
    const $ = (id) => /** @type {any} */ (document.getElementById(id));
    const sheet = $('steam-input-sheet');
    if (!sheet) return;
    const steamInput = window.steam && window.steam.input;
    sheet.attachFocus(this._stepFocus);
    const notice = new SteamInputNotice({
      sheet, body: $('steam-input-body'), toggle: $('steam-input-never'), open: $('steam-input-open'), later: $('steam-input-later'),
      focus: this._stepFocus, steamInput,
      manager: () => this.controllerManager,
      log: (msg) => { try { window.electronApp?.diag?.(msg); } catch (e) {} },
      onHeld: (types) => analytics.trackEvent('steam_input_held', { types }),
      canShow: () => !this._tapOverlay && !this._activeModal
        && document.visibilityState === 'visible'
        && this.lobbyEl?.style.display !== 'none' && this._flow.current === this.modeStep.id
        && ![...document.querySelectorAll('uf-sheet[open], #options-overlay.visible, .phone-qr-panel.open')].some((el) => el.getClientRects().length),
    });
    // DevTools: __steamInputNotice() shows it for what is here; __steamInputNotice('held') replays the playtest case.
    /** @type {any} */ (window).__steamInputNotice = (replay) => notice.show(replay ? replayedSteamInputCheck(replay) : notice.check());
    /** @type {any} */ (window).__steamInputCheck = () => notice.check();
    if (!steamInput) return;   // off Steam nothing holds a controller: the hook above is all there is
    this._steamInputNotice = notice;
    notice.arm();
  }

  /** Is seat n's controller one Steam Input holds (no gyro; core 0.17 `controller.heldBySteam`)? */
  seatHeldBySteam(n) {
    const input = n === 1 ? this.input : (this._seatPlayer(n) || {}).input;
    const c = input && input._slot && input._slot.controller;
    return !!(c && c.heldBySteam);
  }

  /** Open the Steam Input sheet from the Players sheet's button. */
  showSteamInputHelp() {
    const show = /** @type {any} */ (window).__steamInputNotice;
    return typeof show === 'function' ? show() : false;
  }

  /** #820 · the Steam build's "best with motion control" popup. */
  _initGyroTip() {
    const $ = (id) => /** @type {any} */ (document.getElementById(id));
    const sheet = $('gyro-tip-sheet');
    if (!sheet || !window.steam) return;
    sheet.attachFocus(this._stepFocus);
    this._gyroTip = new GyroTip({
      sheet, toggle: $('gyro-tip-never'), ok: $('gyro-tip-ok'), focus: this._stepFocus,
      canShow: () => this._isSteam && !this._tapOverlay && !this._activeModal
        && document.visibilityState === 'visible'
        && this.lobbyEl?.style.display !== 'none' && this._flow.current === this.modeStep.id
        // (result sheets stay [open] inside their hidden screens: only a visible one counts)
        && ![...document.querySelectorAll('uf-sheet[open], #options-overlay.visible, .phone-qr-panel.open')].some((el) => el.getClientRects().length),
      hasGyro: () => this._gyroOptionHere(),
    });
    this._gyroTip.arm();
  }

  /** Is a gyro controller or a paired phone here? */
  async _gyroOptionHere() {
    const devices = navigator.hid ? await navigator.hid.getDevices().catch(() => []) : [];
    const pads = Array.from(navigator.getGamepads?.() || []).filter(Boolean);
    return gyroOptionAvailable({
      active: !!(this.motionActive || this.input?.gyroConnected || this.input?._phoneTilt),
      phones: this.phonePool?.joinedEntries().length || 0,
      hidGyro: devices.some((d) => ControllerRegistry.getEntry(d.vendorId, d.productId)?.capabilities?.gyro),
      padGyro: pads.some((p) => ControllerRegistry.identifyFromGamepadId(p.id)?.hasGyro),
      steamTypes: (window.steam?.input?.getXInputMap?.() || []).map((e) => e.type),
    });
  }

  _openQuitSheet() {
    if (!this._quitSheet || !this._canQuit) return;
    const btn = document.getElementById('quit-confirm');
    if (btn) btn.removeAttribute('disabled');
    this._quitSheet.show();
  }

  /** Put a popup that now lives in <body> just above the pill that opened it. */
  _anchorPopup(popup, anchor) {
    if (!popup || !anchor || !popup.classList.contains('bar-popup')) return;
    const r = anchor.getBoundingClientRect();
    popup.style.left = `${Math.round(r.left + r.width / 2)}px`;
    popup.style.bottom = `${Math.round(window.innerHeight - r.top + 12)}px`;
  }

  _openPlayersSheet() {
    this._syncSystemBar();
    this._players.show();
  }

  /** Player 1's steering feel, from the Motion popup's slider or P1's row in Players. */
  _applySteeringFeel(feel) {
    const oldFeel = TUNE.steeringFeel;
    applySteeringFeel(feel);
    this._rememberP1Steering({ feel });   // #646: Player 1's controller's feel
    saveSteeringFeelPref(feel);   // #430: kept even with no calibration saved
    analytics.trackEvent('steering_feel_change', { value: feel, from_value: oldFeel });
    try {
      const tuningKey = this._tuningKey();
      const saved = localStorage.getItem(tuningKey);
      if (saved) {
        const data = JSON.parse(saved);
        data.steeringFeel = feel;
        localStorage.setItem(tuningKey, JSON.stringify(data));
      }
    } catch {}
  }

  /** Forget the saved gyro tuning so the calibration wizard runs on the next ride. */
  _recalibrateSteering() {
    try { localStorage.removeItem(this._tuningKey()); } catch {}
    this._forceWizard = true;
  }

  /** P1's controller identity (core), or null before anyone has pressed a button. */
  _p1Identity() {
    const mgr = this.controllerManager;
    const slot = mgr ? slotIn(mgr, 'P1') : null;
    // #908 · Player 1's phone controller is no pad: no pad identity (as before it had a slot).
    const claimed = !!(slotHasController(slot) && !slotIsPhone(slot) && mgr.playerControllerSlotIdentity);
    // #458: a WebHID binding's vid:pid names the pad (a Puck-paired Steam
    // Controller was "direct USB-C"); core's label-first lookup is the fallback.
    const hidId = claimed ? (slot.driver && slot.driver.entry ? identityOf(slot.driver.entry) : hidDeviceIdentity(slot.hidDevice)) : null;
    if (hidId) return hidId;
    return claimed ? slotIdentityHidFirst(slot, (s) => mgr.playerControllerSlotIdentity(s)) : null;
  }

  /**
   * Bring the bar, the Controls sheet and every family="auto" button prompt in
   * line with P1's controller and the steering toggles. Cheap; called from
   * _setToggleActive, step changes, the sheet, and ~1 Hz from the nav loop.
   */
  /**
   * #738 put the next bike on the Achievements pill ("35 to Jungle Cruiser"). The bar is meant to
   * stay one row (Pete, 2026-11-02); on a narrow one (720p, Back on the step, Quit, a long name) the
   * line wrapped the bar to three rows and it covered the join keypad's Delete / JOIN. So the line
   * drops when the whole bar wouldn't fit one row with it; the pill's tooltip still names the bike.
   * Measured from each part's natural width, so the answer doesn't depend on the current wrapping
   * (no flip-flop when hiding it changes the bar's height).
   */
  _fitBarNext() {
    const bar = this._bar, next = document.getElementById('bar-achievements-next');
    if (!bar) return;
    const back = bar.querySelector('.uf-bar__back');
    if (back && !this._barFitBack && this._barFit) { this._barFitBack = true; this._barFit.observe(back); }
    bar.classList.remove('bar-next-off');
    if (!next || next.hidden) return;
    const w = (e) => e.getBoundingClientRect().width;
    const cs = getComputedStyle(bar);
    const room = w(bar) - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    const parts = Array.from(bar.querySelectorAll('.uf-bar__back, .uf-bar__group')).filter((e) => w(e) > 0);
    if (!parts.length || room <= 0) return;   // the bar isn't showing (phone layout)
    const natural = (e) => {
      if (!e.classList.contains('uf-bar__group')) return w(e);
      const kids = Array.from(e.children).filter((c) => w(c) > 0);
      return kids.reduce((s, c) => s + w(c), 0) + (parseFloat(getComputedStyle(e).columnGap) || 0) * Math.max(0, kids.length - 1);
    };
    const need = parts.reduce((s, e) => s + natural(e), 0) + (parseFloat(cs.columnGap) || 0) * (parts.length - 1);
    if (need > room + 0.5) bar.classList.add('bar-next-off');
  }

  _syncSystemBar() {
    if (!this._bar) return;
    const id = this._p1Identity();
    const stick = !!this.joystickActive, gyro = !!this.motionActive;
    const mode = [stick && 'stick', gyro && 'gyro'].filter(Boolean).join(' + ') || 'buttons';
    void mode;
    // #646: the pill opens Players; it counts this screen's seats once there is more than one.
    const label = document.getElementById('bar-players-label');
    if (label) {
      let count = 1;
      try { count = this.playersOnScreen().length; } catch (e) {}
      const text = count > 1 ? `Players · ${count}` : 'Players';
      if (label.textContent !== text) label.textContent = text;
    }
    // #646: P1's controller brings its own settings when it changes.
    const p1Key = this._p1SettingsKey();
    if (p1Key !== this._p1SettingsKeyApplied) { this._p1SettingsKeyApplied = p1Key; if (p1Key) this._applyP1ControllerSettings(); }
    // #540: the Achievements pill reads "earned / total" (Pete: the count, not the word).
    const count = document.getElementById('bar-achievements-count');
    if (count && this._achievements) {
      if (!this._achTotal) this._achTotal = this._achievements.getAllDefinitions().length;
      const earned = this._achievements.getEarnedIds();
      const text = `${this._achievements.earnedCount()} of ${this._achTotal}`;
      if (count.textContent !== text) count.textContent = text;
      if (this._achGoalFor !== text) {
        this._achGoalFor = text;
        // #736 · the next bike to earn, on the pill ("12 more achievements to Jungle Cruiser")
        const goal = nextBikeGoalText(nextBikeGoal(earned, getEditionRules()));
        const pill = document.getElementById('bar-achievements');
        if (pill) pill.title = goal ? `Achievements · Next bike: ${goal}` : 'Achievements';
        let next = document.getElementById('bar-achievements-next');
        if (!next && pill && goal) { next = document.createElement('span'); next.id = 'bar-achievements-next'; pill.appendChild(next); }
        if (next) { next.textContent = goal ? goal.replace(/ more .*? to /, ' to ') : ''; next.hidden = !goal; }
      }
    }
    const Glyph = customElements.get('uf-controller-glyph');
    // #646: P1's controller may have its Button prompts set by hand (Players).
    const promptPick = p1Key ? this.controllerSettings.get(p1Key).prompts : 'auto';
    const family = promptPick && promptPick !== 'auto' ? promptPick : (id ? id.glyphFamily : 'generic');
    const key = `${family}${id && id.swapAB ? '/swap' : ''}`;
    if (Glyph && key !== this._glyphKey) {
      this._glyphKey = key;
      Glyph.setDefault({ family, swap: !!(id && id.swapAB) });
    }
    this._barPills?.music?.classList.toggle('active', !!this.musicActive);
    // Back shows on every step but the first.
    const flow = document.getElementById('lobby-flow');
    this._bar.back = flow && flow.current && flow.current !== 'lobby-mode' ? 'show' : 'hide';
    // #172: Quit sits next to Help on the mode step of the desktop app only
    // (the web build has the tab's close box; a phone has no pad).
    const quit = this._barPills?.quit;
    if (quit) {
      const want = this._canQuit && flow && flow.current === 'lobby-mode' ? '' : 'none';
      if (quit.style.display !== want) quit.style.display = want;
    }
    // Players, when open (#646).
    if (this._players) this._players.sync();
  }

  // ============================================================
  // PLAYERS (#646) — per-controller steering settings + this screen's seats
  // ============================================================
  // Stick / gyro / steering feel / button prompts follow the controller
  // (js/controller-settings.js: serial in the desktop app, model in a browser).
  // Player 1's ride through the lobby's own toggles + TUNE; players 2–4's are
  // set on their InputManager (applyPadSettings), read by their BalanceController.

  /** The per-controller settings store, made on first use. */
  get controllerSettings() {
    if (!this._controllerSettings) {
      let store = null;
      try { store = window.localStorage; } catch (e) {}
      this._controllerSettings = new ControllerSettings({ store, defaultFeel: BALANCE_DEFAULTS.steeringFeel });
    }
    return this._controllerSettings;
  }

  /**
   * This screen's seats for Players: the Dressing Room's (versus, or P1 + a seated local P2),
   * plus a local Player 2 the narrow layout seated straight onto the level step.
   * An online partner is not here (they stay on the room screen).
   */
  playersOnScreen() {
    let out = [];
    try { out = this._roomPlayers(); } catch (e) { out = []; }
    const im = this._localP2InputManager;
    if (this._currentStep !== this.versusStep && im && !out.some((p) => p.n === 2) && !(this.net && this.net.connected)) {
      out.push({ n: 2, input: im, type: this._localP2Type || 'gamepad', slotId: im.slotId, label: this._localP2Name || 'Player 2', team: null, seat: 'Stoker' });
    }
    return out;
  }

  /** Seat n's player ({n, input, type, slotId}), from this screen's seats. */
  _seatPlayer(n) {
    if (n === 1) return { n: 1, input: this.input, type: this.input && this.input.gamepadConnected ? 'gamepad' : 'keyboard', slotId: 'P1' };
    return this.playersOnScreen().find((p) => p.n === n) || null;
  }

  /** The settings key of the controller a player holds, or null (keyboard, phone, nothing). */
  _padSettingsKey(p) {
    if (!p || p.type === 'keyboard' || !p.input || p.input.phoneOnly) return null;
    if (p.n === 1 && !(p.input.gamepadConnected || p.input.steamInputHandle != null)) return null;
    try { return settingsKeyFor(this._lookKeyFor(p)); } catch (e) { return null; }
  }

  _p1SettingsKey() { return this._padSettingsKey(this._seatPlayer(1)); }

  /** Seat n's controller settings, or null without a controller. */
  seatPadSettings(n) {
    const key = this._padSettingsKey(this._seatPlayer(n));
    return key ? this.controllerSettings.get(key) : null;
  }

  /** The controller identity of a seat (name, glyphs, capabilities), or null. */
  seatIdentity(p) {
    if (!p || p.type === 'keyboard') return null;
    if (p.n === 1) return this._p1Identity();
    if (p.input && p.input.phoneOnly) return null;
    try { return this._versusIdentity({ ...p, kind: undefined }); } catch (e) { return null; }
  }

  /** Does this seat's controller have motion sensors we can steer with? */
  _inputHasGyro(input) {
    return !!(input && ((input._slot && input._slot.hidDevice) || input.gyroConnected || input.steamInputHandle != null));
  }

  /** What seat n's steering does right now: {stick, gyro, gyroCapable, gyroHint}. */
  seatSteering(n) {
    if (n === 1) {
      const id = this._p1Identity();
      const capable = !!(id && id.entry && id.entry.capabilities && id.entry.capabilities.gyro) || this._inputHasGyro(this.input);
      const gyro = !!this.motionActive;
      return { stick: !!this.joystickActive, gyro, gyroCapable: capable,
        // Gyro defaults on whenever the controller's motion sensors are bound
        // (the desktop app grants every controller, so that's automatic there).
        // A browser that hasn't granted this controller yet needs one click.
        gyroHint: !capable ? (this.seatHeldBySteam(1) ? 'Steam Input has this controller, so it cannot tilt-steer here' : 'Not available on this controller')
          : (gyro || this._motionPermitted) ? 'Tilt the controller to lean'
          : 'Turn on to connect the gyro (your browser asks once)' };
    }
    const p = this._seatPlayer(n);
    const input = p && p.input;
    const capable = this._inputHasGyro(input);
    return { stick: !!(input && !input.suppressGamepadLean), gyro: !!(input && input.motionEnabled && capable), gyroCapable: capable,
      gyroHint: capable ? 'Tilt the controller to lean' : (this.seatHeldBySteam(n) ? 'Steam Input has this controller, so it cannot tilt-steer here' : 'Not available on this controller') };
  }

  /**
   * Change seat n's controller settings (Players): saved on the controller, applied at once.
   * @param {number} n @param {{stick?: boolean, gyro?: boolean, feel?: number, prompts?: string}} patch
   */
  setSeatSteering(n, patch) {
    const p = this._seatPlayer(n);
    const key = this._padSettingsKey(p);
    if (n === 1) {
      // Player 1 goes through the lobby's own toggles (WebHID grant, "keyboard only" guard).
      if (patch.stick != null && patch.stick !== !!this.joystickActive) this._toggleJoystick();
      if (patch.gyro != null && patch.gyro !== !!this.motionActive) this._toggleMotion();
      if (patch.feel != null) { this._applySteeringFeel(patch.feel); return; }
      if (key) this.controllerSettings.set(key, patch);
      this._syncSystemBar();
      return;
    }
    if (!key) return;
    this.controllerSettings.set(key, patch);
    this._reapplyControllerSettings(key);
    analytics.trackEvent('controller_setting_change', { seat: n, ...patch });
  }

  /** P1 changed a steering choice somewhere: it is now that controller's. */
  _rememberP1Steering(patch) {
    const key = this._p1SettingsKey();
    if (key) this.controllerSettings.set(key, patch);
  }

  /** Bring Player 1's toggles and TUNE in line with the controller P1 holds now. */
  _applyP1ControllerSettings() {
    const key = this._p1SettingsKey();
    if (!key) return;
    const s = this.controllerSettings.get(key);
    if (!(Math.abs((TUNE.steeringFeel ?? -1) - s.feel) < 1e-6)) applySteeringFeel(s.feel);
    if (s.stick !== null && s.stick !== !!this.joystickActive) {
      this.joystickActive = s.stick;
      if (this.input) this.input.suppressGamepadLean = !s.stick;
      this._setToggleActive('joystick', s.stick);
    }
    if (s.gyro === false && this.motionActive) {
      this.motionActive = false;
      if (this.input) { this.input.motionEnabled = false; this.input.motionLean = 0; }
      this._setToggleActive('motion', false);
    } else if (s.gyro === true && !this.motionActive && this._motionPermitted) {
      this.motionActive = true;
      if (this.input) { this.input.motionEnabled = true; this.input.startTiltCalibration(); }
      this._setToggleActive('motion', true);
    }
  }

  /** Player 1's controller's steering feel (game._loadSavedTuning), or null without a controller. */
  p1SteeringFeel() {
    const key = this._p1SettingsKey();
    return key ? this.controllerSettings.get(key).feel : null;
  }

  /**
   * Put a seat's controller settings on its InputManager (players 2–4): joins, ride starts
   * (game.js), and every change in Players. Keyboard and phone seats have none.
   * @param {{n?: number, input: any, type?: string, slotId?: string|null}} p
   */
  applySeatControllerSettings(p) {
    if (!p || !p.input || p.input === this.input) return;
    const key = this._padSettingsKey({ type: 'gamepad', ...p });
    if (!key) return;
    const s = this.controllerSettings.get(key);
    applyPadSettings(p.input, s, feelTuning(s.feel), this._inputHasGyro(p.input));
  }

  /** Re-apply settings to every live seat holding the controller with this key. */
  _reapplyControllerSettings(key) {
    const seen = new Set();
    const each = (p) => {
      if (!p || !p.input || seen.has(p.input) || p.input === this.input) return;
      seen.add(p.input);
      if (this._padSettingsKey({ type: 'gamepad', ...p }) === key) this.applySeatControllerSettings(p);
    };
    for (const p of this.playersOnScreen()) each(p);
    const g = typeof window !== 'undefined' ? window._game : null;
    if (g) {
      if (g.inputP2) each({ n: 2, input: g.inputP2, type: 'gamepad', slotId: g.inputP2.slotId });
      for (const rig of g.versusRigs || []) for (const m of rig.members || []) {
        if (!m.isP1 && m.type === 'gamepad' && m.input) each({ n: m.n, input: m.input, type: 'gamepad', slotId: m.slotId || m.input.slotId });
      }
    }
  }

  /**
   * Players' Available controllers: connected, not seated. `assign` seats one where this
   * step can (the co-op stoker seat, the next versus seat) through the step's own join,
   * which claims a ControllerManager slot like any join.
   * @returns {{ list: Array<{key: string, name: string, connection: string, detail: string, glyphFamily?: string, assign: (() => void)|null}>, note: string }}
   */
  availableControllers(players) {
    const seatedSlots = new Set(players.map((p) => p.slotId || (p.input && p.input.slotId)).filter(Boolean));
    const seatedIdx = new Set(players.map((p) => p.input && p.input.gamepadIndex).filter((x) => x != null));
    const versus = this._currentStep === this.versusStep;
    let cands = [];
    try { cands = versus ? (this._versusCandidates || []) : (this._detectLocalJoinCandidates() || []); } catch (e) { cands = []; }
    cands = cands.filter((c) => c.kind !== 'phone' && !(c.slotId && seatedSlots.has(c.slotId)) && !(c.gpIndex != null && seatedIdx.has(c.gpIndex)));
    const online = !!(this.net && this.net.connected);
    let join = null, note = '';
    if (versus) {
      if (players.length < 4) join = (c) => this._versusJoinCandidate(c);
      else note = 'All four seats are taken.';
    } else if (this._currentStep === this.hostStep && !online && !this._localSeatedOnHost) {
      join = (c) => this._onLocalJoinClick('gamepad', c.gpIndex ?? null, c.device || null, { slotId: c.slotId, name: c.name, phone: c.entry });
    } else if (this._localSeatedOnHost || online) note = 'Both seats on the tandem are taken.';
    else note = 'Choose RIDE TOGETHER or VERSUS to seat another player.';
    let seatN = 2;
    if (versus) seatN = lowestFreePlayerNumber(this._versusPlayers) ?? players.length + 1;
    const list = cands.map((c) => {
      let id = null;
      try { id = this._versusIdentity(c); } catch (e) {}
      return {
        key: c.key, name: (id && id.name) || c.name || 'Controller',
        connection: c.kind === 'hid' ? 'webhid' : 'gamepad',
        glyphFamily: id ? id.glyphFamily : 'generic',
        detail: join ? `Select to make it Player ${seatN}` : 'Not seated',
        assign: join ? () => join(c) : null,
      };
    });
    return { list, note: list.length ? note : '' };
  }

  /**
   * Sign seat n out of everything on this device: P1 the game's own account (not on Steam:
   * they launched from their own Steam library), P2–4 their seat session.
   */
  signOutSeat(n) {
    if (n === 1) {
      if (this._isSteam) return;
      this._signOut();
      return;
    }
    try { this.seatAccounts.signOut(n); } catch (e) {}
  }

  /** #567: music is on but the browser hasn't let it play yet (it starts on the next key, click or touch). */
  setMusicBlocked(blocked) {
    for (const el of [this.toggleMusic, this._barPills && this._barPills.music]) {
      if (!el) continue;
      el.classList.toggle('music-blocked', !!blocked);
      if (blocked) el.setAttribute('title', 'Music: press any key to start it');
      else if (el.getAttribute('title') === 'Music: press any key to start it') el.setAttribute('title', 'Music');
    }
  }

  _toggleMusic() {
    this.musicActive = !this.musicActive;
    // When toggling on from muted volume, bump to Low so audio is audible
    if (this.musicActive && this.musicVolume === 0) {
      this.musicVolume = 0.10;
      localStorage.setItem('tandemonium_music_volume', 0.10);
      if (this.onVolumeChanged) this.onVolumeChanged(0.10);
      this._updateVolumeUI();
    }
    this._setToggleActive('music', this.musicActive);
    if (this.musicActive) {
      localStorage.removeItem('tandemonium_music');
    } else {
      localStorage.setItem('tandemonium_music', 'off');
    }
    if (this.onMusicChanged) this.onMusicChanged(this.musicActive);
  }

  _showVolumePicker() {
    this._updateVolumeUI();
    this._volumePicker.classList.add('visible');
  }

  _hideVolumePicker() {
    this._volumePicker.classList.remove('visible');
  }

  _updateVolumeUI() {
    for (const btn of this._volBtns) {
      const vol = parseFloat(btn.dataset.vol);
      btn.classList.toggle('active', vol === this.musicVolume);
    }
  }

  /**
   * Help, a kit <uf-sheet> since #459 (item 11): B / Esc / the scrim / its
   * Close all close it; the pad's View button and the Help pill open it (item
   * 18). `section` scrolls to an id inside (the footer's © → attributions).
   * @param {{ section?: string | null }} [opts]
   */
  _openHelp({ section = null } = {}) {
    this.helpModal.show();
    this._scrollHelpTo(section);
    this._gpPrevView = true;   // the press that opened it must not close it
  }

  _closeHelp() {
    this.helpModal.close();
  }

  /** Scroll the Help sheet's body to a section id, or the top. */
  _scrollHelpTo(id) {
    const body = this.helpModal && this.helpModal.body;
    if (!body) return;
    requestAnimationFrame(() => {
      const el = id ? document.getElementById(id) : null;
      if (el) body.scrollTop = Math.max(0, el.offsetTop - body.offsetTop - 8);
      else body.scrollTop = 0;
    });
  }

  _closeLeaderboard() {
    if (this._leaderboardSheet.open) this._leaderboardSheet.close();
    else this._onLeaderboardClosed();
  }

  /** The sheet closed (B, Esc, the scrim, its Close, or _closeLeaderboard). */
  _onLeaderboardClosed() {
    this._lbClearFocus();
  }

  _lbClearFocus() {
    document.querySelectorAll('#leaderboard-modal .gamepad-focus').forEach(el => el.classList.remove('gamepad-focus'));
  }

  // Tabs (main + sub) + the sheet's Close — the leaderboard's spatial focusable set.
  _lbFocusables() {
    return [
      ...document.querySelectorAll('#lb-main-tabs .lb-tab'),
      ...document.querySelectorAll('#lb-sub-tabs .lb-tab'),
      this._leaderboardSheet.querySelector('.uf-sheet__close'),
    ].filter(Boolean);
  }

  // ── #540 · Achievements: its own sheet, a sibling of the Leaderboard ──
  // Reached from the bar's Achievements pill (TV / desktop) or the round ⭐
  // toggle (phone). The badges + the sheet's Close are the pad's focus set.
  _achFocusables() {
    return [
      ...document.querySelectorAll('#lb-achievements .uag-item'),
      this._achievementsSheet.querySelector('.uf-sheet__close'),
    ].filter(Boolean);
  }

  _openAchievements() {
    this._renderAchievements();
    this._achievementsSheet.show();
    // #634: <uf-achievement-grid> renders on a microtask; this one runs after it.
    queueMicrotask(() => {
      if (!this._achievementsSheet.open) return;
      if (this._achievementsSheet.body) this._achievementsSheet.body.scrollTop = 0;
      this._achResetFocus();
    });
  }

  _achResetFocus(initial = null) {
    this._activeModal = 'achievements';
    this._modalBack = () => this._closeAchievements();
    this._modalFocus.setSpatial(this._achFocusables(), initial || document.querySelector('#lb-achievements .uag-item'));
  }

  /**
   * LB / RB over the Achievements sheet: the focus jumps to the first badge of
   * the previous / next section, with that section's heading at the top.
   * LB inside a section goes to its own first badge first.
   * @param {-1|1} dir
   */
  _achJumpSection(dir) {
    const secs = Array.from(document.querySelectorAll('#lb-achievements .uag-section'))
      .filter((sec) => sec.querySelector('.uag-item'));
    if (!secs.length) return;
    const f = this._modalFocus.focused;
    const cur = f ? secs.findIndex((sec) => sec.contains(f)) : -1;
    let i;
    if (cur < 0) i = dir > 0 ? 0 : secs.length - 1;   // on Close (or nothing): RB → top, LB → last section
    else if (dir < 0 && f !== secs[cur].querySelector('.uag-item')) i = cur;
    else i = Math.max(0, Math.min(secs.length - 1, cur + dir));
    const first = /** @type {HTMLElement} */ (secs[i].querySelector('.uag-item'));
    this._modalFocus.focusElement(first);
    secs[i].scrollIntoView({ block: 'start', inline: 'nearest' });
  }

  _closeAchievements() {
    if (this._achievementsSheet.open) this._achievementsSheet.close();
    else this._onAchievementsClosed();
  }

  /** The sheet closed (B, Esc, the scrim, its Close): the detail card goes with it. */
  _onAchievementsClosed() {
    document.querySelectorAll('#achievements-modal .gamepad-focus').forEach(el => el.classList.remove('gamepad-focus'));
    if (this._achievementDetailOpen()) this._achDetailSheet.close();
    this._clearAchievementDim();
  }

  _lbResetFocus() {
    // Set up spatial focus over the tabs + close, defaulting to the active main
    // tab. The leaderboard branch in _pollGamepadNav drives it (#318).
    this._activeModal = 'leaderboard';
    this._modalBack = () => this._closeLeaderboard();
    this._modalFocus.setSpatial(this._lbFocusables(), document.querySelector('#lb-main-tabs .lb-tab.active'));
  }

  /**
   * lab #146 · what the shared elements show, which is the game's to say: the Steam build
   * offers Steam first on the signed-out card and has no Sign out (its account is the Steam
   * one, #332); a login line for Steam shows when it is linked or this is the Steam build.
   * @param {Record<string, any>} [ids] the signed-in account's logins
   */
  _syncProfileElements(ids) {
    const card = /** @type {any} */ (document.getElementById('profile-popup-card'));
    const signin = /** @type {any} */ (document.getElementById('profile-popup-providers'));
    if (signin) {
      const want = this._isSteam ? 'steam discord' : 'discord';
      if (signin.getAttribute('providers') !== want) { signin.setAttribute('providers', want); if (signin.requestUpdate) signin.requestUpdate(); }
    }
    if (card) {
      const had = card.hasAttribute('signout');
      if (this._isSteam) card.removeAttribute('signout'); else card.setAttribute('signout', 'danger');
      const known = ids || (card.user && card.user.identities) || {};
      const want = (known.steam || this._isSteam) ? 'discord steam' : 'discord';
      const changed = card.getAttribute('providers') !== want;
      if (changed) card.setAttribute('providers', want);
      if ((changed || had !== card.hasAttribute('signout')) && card.requestUpdate) card.requestUpdate();
    }
  }

  /** A shared element's button: the sign-in button, the Link button or Sign out (null when it is not showing). */
  _profileButton(which, provider) {
    // (the elements' own way to their buttons, lab #152; null until the element has rendered)
    const signin = /** @type {any} */ (document.getElementById('profile-popup-providers'));
    const card = /** @type {any} */ (document.getElementById('profile-popup-card'));
    const el = which === 'signin' ? signin && signin.button && signin.button(provider)
      : card && card.button && card.button(which, provider);
    return /** @type {HTMLElement|null} */ (el || null);
  }

  /** The popup's pad-focusable buttons, top to bottom (hidden ones skipped, #332). */
  _profileItems() {
    const byId = (id) => document.getElementById(id);
    const items = this.auth.isLoggedIn()
      ? [byId('profile-popup-notice-undo'), byId('profile-popup-notice-ok'), this._profileButton('link', 'discord'), this._profileButton('signout'), byId('profile-popup-back')]
      : [this._profileButton('signin', 'steam'), this._profileButton('signin', 'discord'), byId('profile-popup-signin-back')];
    // The QR's OPEN ON THIS COMPUTER sits just above CLOSE while the code is showing.
    const box = byId('profile-popup-device');
    if (box && !box.hidden) items.splice(items.length - 1, 0, byId('profile-popup-open-browser'));
    return items.filter((el) => el && !el.hidden && el.style.display !== 'none');
  }

  /**
   * #612 · a sign-in was linked to this account, or another account combined
   * into it, in the last 7 days and the player hasn't said "that was me" yet: the
   * Profile card says so, with undo. A Steam-only player hears it only here (Steam
   * can't message them); a Discord player also gets a direct message.
   */
  async _checkAccountNotices() {
    const box = document.getElementById('profile-popup-notice');
    if (!box || !this.auth.isLoggedIn()) return;
    const notices = await this.auth.fetchNotices();
    const n = notices.find((x) => !x.seen);
    this._accountNotice = n || null;
    const undoBtn = document.getElementById('profile-popup-notice-undo');
    const okBtn = document.getElementById('profile-popup-notice-ok');
    const show = (on) => { box.hidden = !on; undoBtn.hidden = !on; okBtn.hidden = !on; };
    if (!n) { show(false); return; }
    // Pete, 2026-11-15: always name the provider — "the Discord account …", never just "the account".
    const name = (p) => (p === 'discord' ? 'Discord' : p === 'steam' ? 'Steam' : 'Google');
    const day = (s) => new Date(s * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const what = n.kind === 'combine'
      ? `The ${name(n.provider)} account “${n.from_name || n.login_name || ''}” was combined into this one on ${day(n.created_at)}.`
      : `The ${name(n.provider)} account “${n.login_name || ''}” was linked to this account on ${day(n.created_at)}.`;
    document.getElementById('profile-popup-notice-text').textContent = `${what} Not you? You can undo it until ${day(n.undo_until)}.`;
    undoBtn.textContent = n.kind === 'combine' ? 'SEPARATE THEM' : 'NOT ME, REMOVE IT';
    undoBtn.disabled = false;
    show(true);
    // The player who just linked it here already knows: the card shows it, no toast.
    const justHere = this._justLinkedAt && n.created_at * 1000 >= this._justLinkedAt - 120000;
    if (this._noticeToasted !== n.id && !justHere) {
      this._noticeToasted = n.id;
      showInfoToast('🔗', n.kind === 'combine' ? 'Accounts combined' : `${name(n.provider)} linked`, 'Open your profile to check it was you');
    }
    if (this._activeModal === 'profile' && this._modalFocus) this._modalFocus.setItems(this._profileItems(), 0);
  }

  /** The notice's two buttons: "that was me" (seen) and undo. */
  _bindAccountNotice(updateUI) {
    const undoBtn = document.getElementById('profile-popup-notice-undo');
    const okBtn = document.getElementById('profile-popup-notice-ok');
    if (!undoBtn || !okBtn) return;
    okBtn.addEventListener('click', async () => {
      const n = this._accountNotice;
      if (!n) return;
      await this.auth.markNoticeSeen(n.id);
      this._checkAccountNotices();
    });
    undoBtn.addEventListener('click', async () => {
      const n = this._accountNotice;
      if (!n || undoBtn.disabled) return;
      undoBtn.disabled = true;
      const res = await this.auth.undoNotice(n.id);
      if (res.error) {
        undoBtn.disabled = false;
        document.getElementById('profile-popup-notice-text').textContent = res.error;
        return;
      }
      showInfoToast('↩️', n.kind === 'combine' ? 'Accounts separated' : 'Sign-in removed',
        n.kind === 'combine' ? 'Each account has its own rides and badges again' : 'It no longer opens this account');
      if (res.signed_out || n.kind === 'combine') {
        // This device holds the combined account's badges: start clean, never push them back.
        await this._signOut({ sync: false });
        if (this._isSteam) await this.auth.loginWithSteam();
        return;
      }
      const u = await this.auth.refreshProfile();
      if (u) updateUI(u);
      this._checkAccountNotices();
    });
  }

  /** A phone link the server refused because that Discord has its own account. */
  _hasAccountMessage() {
    return 'That Discord already has its own account. To combine them, go to housetandem.com/account.html, sign in with Discord, then choose Link Steam.';
  }

  /**
   * #612 · after a ride on Steam, a Player 1 without Discord linked gets the Profile card once
   * with a short reason and LINK DISCORD focused; NOT NOW closes it. At most once a week.
   */
  maybePromptLinkDiscord() {
    if (!this._linkPromptDue) return false;
    this._linkPromptDue = false;
    if (!this._isSteam || !this.auth.isLoggedIn() || this.auth.hasIdentity('discord')) return false;
    if (this.profilePopup.classList.contains('visible') || this._room) return false;
    let until = 0;
    try { until = Number(localStorage.getItem(LINK_PROMPT_SNOOZE_KEY) || 0); } catch (e) {}
    if (until > Date.now()) return false;
    try { localStorage.setItem(LINK_PROMPT_SNOOZE_KEY, String(Date.now() + LINK_PROMPT_SNOOZE_MS)); } catch (e) {}
    const pill = document.getElementById('bar-profile');
    if (pill && this._tvQuery && this._tvQuery.matches) this._anchorPopup(this.profilePopup, pill);
    this._linkPrompt = true;
    this._toggleProfile();
    return true;
  }

  _toggleProfile() {
    const signedIn = this.auth.isLoggedIn();
    const asPrompt = !!this._linkPrompt;   // opened by maybePromptLinkDiscord, this once
    this._linkPrompt = false;
    document.querySelector('.profile-popup-content').style.display = signedIn ? '' : 'none';
    document.getElementById('profile-popup-signin').style.display = signedIn ? 'none' : '';
    this.profilePopup.classList.toggle('visible');
    const open = this.profilePopup.classList.contains('visible');
    this._profileDiag(open ? 'opened' : 'closed by toggle');
    this._showProfileError('');
    // #612: on Steam without Discord, say why linking helps; the prompt's back button is NOT NOW.
    const promptEl = document.getElementById('profile-popup-prompt');
    if (promptEl) promptEl.hidden = !(signedIn && this._isSteam && !this.auth.hasIdentity('discord'));
    const backEl = document.getElementById('profile-popup-back');
    if (backEl) backEl.textContent = open && asPrompt ? 'NOT NOW' : 'CLOSE';   // (Pete: it only ever closed the popup; was RETURN TO LOBBY)
    // #612: a TV or the desktop app shows the QR steps as soon as the popup
    // opens (a phone is the easy way to type a Discord password). A phone or a
    // laptop browser just uses the button.
    if (open && !signedIn && ((this._tvQuery && this._tvQuery.matches) || navigator.userAgent.includes('Electron'))) {
      this._showProfileDevice();
    } else {
      this._hideProfileDevice(false);
    }
    // Reset gamepad focus for profile popup. Default focus is a non-closing
    // action (sign-in / log out) so opening with A then a stray A press
    // can't immediately dismiss the popup via the only focusable item. (#325)
    const items = this._profileItems();
    this.profilePopup.querySelectorAll('.gamepad-focus').forEach(el => el.classList.remove('gamepad-focus'));
    if (open && items[0]) items[0].classList.add('gamepad-focus');
    if (this._activeModal === 'profile') this._activeModal = null;   // rebuild the pad's list
  }

  /** One line in %USERPROFILE%\\tandemonium-diag.log (Steam build) / the console. */
  _profileDiag(msg) {
    try {
      if (window.electronApp && window.electronApp.diag) window.electronApp.diag('[profile] ' + msg);
      else console.debug('[profile]', msg);
    } catch (e) { /* no diag */ }
  }

  _setProfileDeviceStatus(text) {
    const el = document.getElementById('profile-popup-device-status');
    if (el) el.textContent = text;
  }

  /** A sign-in problem, shown under the heading of whichever section is open. */
  _showProfileError(text) {
    let el = document.getElementById('profile-popup-error');
    if (!el) {
      if (!text) return;
      el = document.createElement('div');
      el.id = 'profile-popup-error';
      el.className = 'profile-popup-device-status';
      el.setAttribute('role', 'alert');
    }
    const section = this.auth.isLoggedIn()
      ? document.querySelector('.profile-popup-content')
      : document.getElementById('profile-popup-signin');
    const back = section.querySelector('.profile-popup-back');
    if (el.parentNode !== section) section.insertBefore(el, back);
    el.textContent = text;
    el.hidden = !text;
  }

  /**
   * #612 · Show the device-code steps (QR + code) in the open section and
   * start polling. Signed in, the Discord sign-in is linked to this account.
   * Resolves the request ({ url, code }) or null when Discord is unavailable.
   */
  async _showProfileDevice() {
    const box = document.getElementById('profile-popup-device');
    if (!box) return null;
    this._profileDevUrl = null;
    const openBtn = document.getElementById('profile-popup-open-browser');
    if (openBtn) openBtn.style.display = 'none';
    // The QR replaces the button that asked for it (LINK DISCORD / SIGN IN WITH DISCORD).
    this._setDiscordTriggersHidden(true);
    const section = this.auth.isLoggedIn()
      ? document.querySelector('.profile-popup-content')
      : document.getElementById('profile-popup-signin');
    const back = section.querySelector('.profile-popup-back');
    if (box.parentNode !== section) section.insertBefore(box, back);
    box.hidden = false;
    this._showProfileError('');
    this._setProfileDeviceStatus('Getting a sign-in code…');
    let dev;
    try {
      dev = await this.auth.startDiscordDevice({
        onStatus: (s) => this._setProfileDeviceStatus(s === 'confirming' ? 'Type the code on your phone…' : 'Waiting for Discord…'),
        onDone: (user, info) => {
          if (user) {
            if (info && info.linked) this._justLinkedAt = Date.now();
            if (info && info.linked) showInfoToast('🔗', 'Discord linked', info.merged ? 'Your Discord and Steam accounts are now one' : 'Discord and Steam are one House Tandem account');
            if (this._profileUpdateUI) this._profileUpdateUI(user);
            // Linked from the account page: the QR has done its job. The card stays open on both logins.
            if (info && info.linked) {
              this._hideProfileDevice();
              if (this._activeModal === 'profile') this._modalFocus.setItems(this._profileItems(), 0);
            }
            return;
          }
          const err = info && info.error;
          if (!this.profilePopup.classList.contains('visible')) { this._hideProfileDevice(false); return; }
          if (err === 'has_account') {
            // #612 · only from a server before the phone's Combine page (the phone now combines).
            this._hideProfileDevice();
            this._showProfileError(this._hasAccountMessage());
            return;
          }
          // Expired or cancelled while the popup is still open: a fresh code.
          if (this.auth.isLoggedIn()) { this._hideProfileDevice(); return; }   // the wait for a link ran out: the button is back
          this._setProfileDeviceStatus(err === 'cancelled' ? 'Cancelled. Scan again to sign in.' : 'That code expired. Here is a new one.');
          setTimeout(() => { if (this.profilePopup.classList.contains('visible')) this._showProfileDevice(); }, 1500);
        },
      });
    } catch (e) {
      box.hidden = true;
      this._showProfileError(e.message || 'Discord sign-in is unavailable');
      return null;
    }
    const qrEl = document.getElementById('profile-popup-qr');
    try {
      const qr = qrcode(0, 'M');
      qr.addData(dev.url);
      qr.make();
      qrEl.innerHTML = qr.createSvgTag({ cellSize: 3, margin: 1 });
    } catch (_) { qrEl.innerHTML = ''; }
    // Adding Discord to an account is done on the account page: other steps, no code.
    const steps = box.querySelector('.profile-popup-steps');
    if (steps) {
      if (!this._profileDeviceSteps) this._profileDeviceSteps = steps.innerHTML;
      steps.innerHTML = dev.linkPage
        ? '<li>Scan with your phone&rsquo;s camera</li><li>Sign in with Steam</li><li>Choose <b>Link Discord</b></li>'
        : this._profileDeviceSteps;
    }
    const codeEl = document.getElementById('profile-popup-code');
    if (codeEl) codeEl.textContent = dev.code || '';
    this._setProfileDeviceStatus(dev.linkPage ? 'This screen updates when Discord is linked.' : 'Waiting for Discord…');
    this._profileDevUrl = dev.url;
    if (openBtn && this._hasDesktopBrowser()) openBtn.style.display = '';
    // The pad list loses the hidden trigger and gains OPEN ON THIS COMPUTER; focus lands
    // on it (A opens the browser, B closes).
    if (this._activeModal === 'profile') {
      const items = this._profileItems();
      this._modalFocus.setItems(items, Math.max(0, items.indexOf(openBtn)));
    }
    return dev;
  }

  /**
   * Ask the analytics question (index.html #consent-prompt). → 'accept' | 'decline'.
   * With no prompt on the page the answer is 'decline': nothing is collected on a guess.
   */
  askAnalyticsConsent() {
    const el = document.getElementById('consent-prompt');
    const yes = document.getElementById('consent-accept');
    const no = document.getElementById('consent-decline');
    if (!el || !yes || !no) return Promise.resolve('decline');
    return new Promise((resolve) => {
      const keys = (e) => e.stopPropagation();   // the lobby behind does not hear the keyboard
      const pick = (choice) => {
        el.classList.remove('visible');
        el.removeEventListener('keydown', keys);
        yes.onclick = null;
        no.onclick = null;
        if (this._activeModal === 'consent') { this._modalFocus.clear(); this._activeModal = null; this._modalBack = null; }
        resolve(choice);
      };
      yes.onclick = () => pick('accept');
      no.onclick = () => pick('decline');
      el.addEventListener('keydown', keys);
      el.classList.add('visible');
      try { yes.focus({ preventScroll: true }); } catch (e) { /* no focus here */ }
    });
  }

  /** Hide (or bring back) the Discord buttons while the QR stands in for them. */
  _setDiscordTriggersHidden(hide) {
    for (const el of [this._profileButton('signin', 'discord'), this._profileButton('link', 'discord')]) {
      if (el) el.hidden = hide;
    }
  }

  /** A popup button's name for the diag log (the shared elements' buttons have no id). */
  _profileItemName(el) {
    return el.id || [el.dataset.act || 'signin', el.dataset.provider].filter(Boolean).join(':');
  }

  /** The desktop app can open this computer's browser on a sign-in page. */
  _hasDesktopBrowser() {
    return !!(window.electronApp && window.electronApp.openSignIn);
  }

  /** Hide the QR steps. Stop (the default) also stops polling. */
  _hideProfileDevice(stop = true) {
    const box = document.getElementById('profile-popup-device');
    if (box) box.hidden = true;
    this._setDiscordTriggersHidden(false);
    // Closing the popup keeps the code alive: the player may be mid-sign-in on
    // their phone. It is stopped on success, logout or expiry.
    if (stop) this.auth.cancelDiscordDevice();
  }

  _buildLeaderboardTabs() {
    const mainContainer = document.getElementById('lb-main-tabs');
    const tabs = [
      // #576: say what each list is — every rider's rides vs only yours.
      { id: 'solo', label: 'All Solo Rides' },
      { id: 'together', label: 'All Together Rides' },
      { id: 'you', label: 'My Rides' },   // #576: was "You", which read like a third board next to Solo
      { id: 'partners', label: 'Partners' }
    ];
    tabs.forEach(tab => {
      const btn = document.createElement('button');
      btn.className = 'lb-tab' + (tab.id === this._lbMainTab ? ' active' : '');
      btn.textContent = tab.label;
      btn.dataset.tabId = tab.id;
      btn.addEventListener('click', () => {
        mainContainer.querySelectorAll('.lb-tab').forEach(t => t.classList.remove('active'));
        btn.classList.add('active');
        this._lbMainTab = tab.id;
        this._buildSubTabs();
        this._renderLeaderboardContent();
      });
      mainContainer.appendChild(btn);
    });
  }

  _buildSubTabs() {
    const container = document.getElementById('lb-sub-tabs');
    container.innerHTML = '';
    // #576: no Grandma's-house clip over the board any more (it popped in and out between filters).
    if (this._lbMainTab === 'partners') return;
    LEVELS.forEach(level => {
      const btn = document.createElement('button');
      btn.className = 'lb-tab' + (level.id === this._lbSubLevel ? ' active' : '');
      btn.textContent = level.icon + ' ' + level.name;
      btn.dataset.levelId = level.id;
      btn.addEventListener('click', () => {
        container.querySelectorAll('.lb-tab').forEach(t => t.classList.remove('active'));
        btn.classList.add('active');
        this._lbSubLevel = level.id;
        this._renderLeaderboardContent();
      });
      container.appendChild(btn);
    });
  }

  async _openLeaderboard() {
    this._lbSubLevel = this.selectedLevel ? this.selectedLevel.id : 'grandma';

    // Reset main tabs active state
    const mainTabs = document.getElementById('lb-main-tabs');
    mainTabs.querySelectorAll('.lb-tab').forEach(t => {
      t.classList.toggle('active', t.dataset.tabId === this._lbMainTab);
    });

    this._buildSubTabs();

    const level = LEVELS.find(l => l.id === this._lbSubLevel) || LEVELS[0];
    this._leaderboardSheet.heading = 'Leaderboard';

    this._leaderboardSheet.show();
    if (this._leaderboardSheet.body) this._leaderboardSheet.body.scrollTop = 0;
    this._renderLeaderboardContent();
    this._lbResetFocus();
  }

  async _renderLeaderboardContent() {
    const list = document.getElementById('leaderboard-list');
    const levelId = this._lbSubLevel;
    const level = LEVELS.find(l => l.id === levelId) || LEVELS[0];

    // #611 · the Daily Ride's board is the day's board (worker /daily: you and
    // the people you have ridden with), for the day the game is on — the warped
    // day in time warp. Its rows carry the ⏳ mark for rides from a time warp.
    // (The general /leaderboard never holds Daily rides: the worker takes only
    // Grandma's there.)
    if (level.isDaily && this._lbMainTab !== 'partners') {
      await this._renderDailyBoard(list);
      return;
    }

    if (this._lbMainTab === 'you') {
      // Personal rides (#540: the badges moved to their own Achievements sheet)
      this._leaderboardSheet.heading = 'My Rides';
      list.innerHTML = '<div class="lb-no-data">Loading...</div>';

      try {
        const myId = this.auth.user ? this.auth.user.serverId : null;
        if (!myId) {
          list.innerHTML = '<div class="lb-no-data">Sign in to see your rides</div>';
          return;
        }

        const data = await this.auth.getLeaderboard(levelId, null, null, { userId: 'me' });
        const entries = data.entries || [];

        if (entries.length === 0) {
          list.innerHTML = '<div class="lb-no-data">No rides yet</div>';
          return;
        }

        await this._cacheAvatarUrls(entries.map(e => e.avatar_url));
        list.innerHTML = this._renderEntries(entries, level, myId, { mine: true });
      } catch (e) {
        list.innerHTML = '<div class="lb-no-data">Could not load rides</div>';
      }
    } else if (this._lbMainTab === 'partners') {
      this._leaderboardSheet.heading = 'Partners';
      list.innerHTML = '<div class="lb-no-data">Loading...</div>';

      try {
        if (!this.auth.user) {
          list.innerHTML = '<div class="lb-no-data">Sign in to see partners</div>';
          return;
        }
        const data = await this.auth.getPartners();
        const partners = data.partners || [];

        if (partners.length === 0) {
          list.innerHTML = '<div class="lb-no-data">Play together to find partners!</div>';
          return;
        }

        await this._cacheAvatarUrls(partners.map(p => p.avatar_url));
        list.innerHTML = this._renderPartners(partners);
      } catch (e) {
        list.innerHTML = '<div class="lb-no-data">Could not load partners</div>';
      }
    } else {
      // SOLO or TOGETHER — every rider's rides, fastest first
      this._leaderboardSheet.heading = this._lbMainTab === 'solo' ? 'All Solo Rides' : 'All Together Rides';
      list.innerHTML = '<div class="lb-no-data">Loading...</div>';

      try {
        const mode = this._lbMainTab === 'solo' ? 'solo' : 'together';
        const data = await this.auth.getLeaderboard(levelId, null, null, { mode });
        const entries = data.entries || [];
        // A row names its rider by public id, so "you" is found by the player's own.
        const myId = await this.auth.publicId();

        if (entries.length === 0) {
          list.innerHTML = '<div class="lb-no-data">No scores yet</div>';
          return;
        }

        await this._cacheAvatarUrls(entries.map(e => e.avatar_url));
        list.innerHTML = this._renderEntries(entries, level, myId);
      } catch (e) {
        list.innerHTML = '<div class="lb-no-data">Could not load leaderboard</div>';
      }
    }
  }

  /** #611 · the Daily Ride board for the day the game is on (solo / together / mine), ⏳ on time-warp rows. */
  async _renderDailyBoard(list) {
    const key = playDayKey();
    const tab = this._lbMainTab;
    this._leaderboardSheet.heading = 'Daily Ride \u00B7 ' + formatDayLabel(key) + (warpDays() > 0 ? ' \u23F3' : '');
    if (!this.auth || !this.auth.user) {
      list.innerHTML = '<div class="lb-no-data">Sign in to see the Daily Ride board</div>';
      return;
    }
    list.innerHTML = '<div class="lb-no-data">Loading...</div>';
    try {
      const data = await this.auth.fetchDailyBoard(key);
      const myId = await this.auth.publicId();
      const rows = ((data && data.results) || []).filter(r =>
        tab === 'you' ? this._isMyRow(r, myId)
          : tab === 'together' ? r.mode === 'pair' : r.mode === 'solo');
      if (rows.length === 0) {
        list.innerHTML = '<div class="lb-no-data">No rides on this road yet</div>';
        return;
      }
      await this._cacheAvatarUrls(rows.map(r => r.avatar_url));
      list.innerHTML = this._renderDailyRows(rows, myId, { mine: tab === 'you' });
    } catch (e) {
      list.innerHTML = '<div class="lb-no-data">Could not load the Daily Ride board</div>';
    }
  }

  /**
   * Is this board row the signed-in player's? Rows name their rider by public id (`pid`).
   * The Daily board also puts the account number on the player's own rows (only theirs).
   */
  _isMyRow(row, myPid) {
    if (!row) return false;
    if (myPid && row.pid === myPid) return true;
    const mine = this.auth && this.auth.user ? this.auth.user.serverId : null;
    return row.user_id != null && mine != null && String(row.user_id) === String(mine);
  }

  /** Rows from worker /daily: rank, rider, Solo/Pair, ⏳ when ridden in time warp, time. */
  _renderDailyRows(rows, myId, { mine = false } = {}) {
    return rows.map((r, i) => {
      const isYou = !mine && this._isMyRow(r, myId);
      const avatarSrc = r.avatar_url ? (this._avatarCache.get(r.avatar_url) || r.avatar_url) : '';
      const avatar = avatarSrc
        ? '<img class="lb-avatar" src="' + this._escapeHtml(avatarSrc) + '" alt="" referrerpolicy="no-referrer">' : '';
      const modeHtml = r.mode === 'pair'
        ? '<span class="lb-mode lb-mode-captain">Pair</span>' : '<span class="lb-mode lb-mode-solo">Solo</span>';
      const warpHtml = r.warp ? '<span class="lb-warp" title="Ridden in time warp">\u23F3</span>' : '';
      return '<div class="lb-entry' + (isYou ? ' lb-you' : '') + (r.warp ? ' lb-warped' : '') + '">' +
        (mine ? '' : '<span class="lb-rank">' + (i + 1) + '</span>') +
        avatar +
        '<span class="lb-name">' + this._escapeHtml((r.display_name || 'Player').split(' ')[0]) +
          (isYou ? '<span class="lb-you-tag">You</span>' : '') + '</span>' +
        modeHtml + warpHtml +
        // Number(): another player's row; an old one may hold text the server once let through.
        (r.collectibles != null ? '<span class="lb-collectibles">\uD83C\uDF81' + (Math.max(0, Math.round(Number(r.collectibles))) || 0) + '</span>' : '') +
        '<span class="lb-time">' + (r.dnf ? 'DNF' : this._formatTime(r.time_ms)) + '</span>' +
      '</div>';
    }).join('');
  }

  /** `mine`: the My Rides list — every row is you, so no You tag and no rank (#576). */
  _renderEntries(entries, level, myId, { mine = false } = {}) {
    const collectibleEmoji = '\uD83C\uDF81';

    return entries.map((e, i) => {
      const isYou = !mine && !!myId && e.pid === myId;
      const diffHtml = DIFF_LABEL[e.difficulty] ? '<span class="lb-diff">' + DIFF_LABEL[e.difficulty] + '</span>' : '';
      const youClass = isYou ? ' lb-you' : '';
      const youTag = isYou ? '<span class="lb-you-tag">You</span>' : '';

      const avatarSrc = e.avatar_url ? (this._avatarCache.get(e.avatar_url) || e.avatar_url) : '';
      const avatar = avatarSrc
        ? '<img class="lb-avatar" src="' + this._escapeHtml(avatarSrc) + '" alt="" referrerpolicy="no-referrer">'
        : '';

      let modeHtml = '';
      if (e.mode) {
        const modeClass = e.mode === 'captain' ? 'lb-mode-captain'
                        : e.mode === 'stoker'  ? 'lb-mode-stoker'
                        : 'lb-mode-solo';
        const modeLabel = e.mode === 'captain' ? 'Capt'
                        : e.mode === 'stoker'  ? 'Stoke'
                        : 'Solo';
        modeHtml = '<span class="lb-mode ' + modeClass + '">' + modeLabel + '</span>';
      }

      let collectHtml = '';
      if (e.collectibles_found != null) {
        collectHtml = '<span class="lb-collectibles">' + collectibleEmoji + e.collectibles_found + '</span>';
      }

      const dateHtml = e.created_at
        ? '<span class="lb-date">' + this._relativeDate(e.created_at) + '</span>'
        : '';

      return '<div class="lb-entry' + youClass + '">' +
        (mine ? '' : '<span class="lb-rank">' + (i + 1) + '</span>') +
        avatar +
        '<span class="lb-name">' + this._escapeHtml((e.display_name || 'Player').split(' ')[0]) + youTag + '</span>' +
        modeHtml +
        diffHtml +
        collectHtml +
        '<span class="lb-time">' + this._formatTime(e.time_ms) + '</span>' +
        dateHtml +
      '</div>';
    }).join('');
  }

  _renderPartners(partners) {
    return partners.map(p => {
      const avatarSrc = p.avatar_url ? (this._avatarCache.get(p.avatar_url) || p.avatar_url) : '';
      const avatar = avatarSrc
        ? '<img class="lb-avatar" src="' + this._escapeHtml(avatarSrc) + '" alt="" referrerpolicy="no-referrer">'
        : '';
      const name = (p.display_name || 'Player').split(' ')[0];
      const rideLabel = p.rides_together === 1 ? '1 ride' : p.rides_together + ' rides';
      const dateHtml = p.last_ride
        ? '<span class="lb-date">' + this._relativeDate(p.last_ride) + '</span>'
        : '';
      return '<div class="lb-entry">' +
        avatar +
        '<span class="lb-name">' + this._escapeHtml(name) + '</span>' +
        '<span class="lb-rides">' + rideLabel + '</span>' +
        dateHtml +
      '</div>';
    }).join('');
  }

  /**
   * #401 · the badge screen: all 100 achievements grouped by section,
   * counters with their progress (3/7 days), hidden ones as ??? until earned.
   * #634: rendered by the kit's <uf-achievement-grid> (#ach-grid).
   */
  _renderAchievements() {
    const grid = /** @type {any} */ (document.getElementById('ach-grid'));
    if (!grid) return;
    const sections = this._achievements.getSections();
    grid.sections = sections.map(sec => ({ id: sec.id, title: sec.title }));
    grid.achievements = sections.flatMap(sec => sec.items).map(d => this._achItem(d));
    if (!grid.dataset.achClicks) {
      grid.dataset.achClicks = '1';
      // a tap, Enter, or the pad's A (the focus controller clicks) opens the detail card
      grid.addEventListener('uf-achievement-grid:select', (e) => this._openAchievementDetail(e.detail.id));
    }
  }

  /**
   * One of getAllDefinitions() as the kit's AchievementItem (#634). Hidden ones
   * already carry ??? / ❔; full-game-only ones read "Full game" in the demo.
   */
  _achItem(d) {
    return {
      id: d.id, name: d.name, description: d.desc, icon: d.icon, section: d.section,
      earned: d.earned, earnedAt: d.earnedAt, progress: d.progress, unit: d.unit, secret: d.secret,
      unavailable: d.demoLocked ? 'Full game' : '', unavailableNote: 'Unlocks in the full game',
      // #666: earned with a friend in a full-game room; the full game puts it on Steam.
      ...(d.earned && d.held ? {
        kicker: 'Earned with a friend',
        status: (d.earnedAt ? 'Unlocked ' + this._longDate(d.earnedAt) : 'Unlocked') + ' · get the full game to claim it',
      } : {}),
    };
  }

  // ── #540 · one achievement's detail card ──
  // The badge lifts off the grid toward the camera (the grid behind dims), then
  // the card shows: the badge large, name, what to do, unlocked with its date
  // or locked (with a counter's progress), and its number. Hidden Chaos ones
  // keep their "?" until earned. B / Esc / Close go back to the grid with the
  // pad focus on the same badge.
  _achievementDetailOpen() {
    return !!(this._achDetailSheet && this._achDetailSheet.open);
  }

  _openAchievementDetail(id) {
    if (!id || this._achievementDetailOpen()) return;
    const d = this._achievements.getAllDefinitions().find(a => a.id === id);
    if (!d) return;
    this._achDetailId = id;
    this._renderAchievementDetail(d);
    const tile = /** @type {HTMLElement|null} */ (document.querySelector('#lb-achievements .uag-item[data-ach="' + id + '"]'));
    const show = () => {
      this._achDetailSheet.heading = this._achievementSectionTitle(d.section);
      this._achDetailSheet.show();
      this._activeModal = 'achievement';
      this._modalBack = () => this._closeAchievementDetail();
      const close = this._achDetailSheet.querySelector('.uf-sheet__close');
      this._modalFocus.setSpatial([close].filter(Boolean), close);
    };
    this._liftBadge(tile, show);
  }

  _closeAchievementDetail() {
    if (this._achievementDetailOpen()) this._achDetailSheet.close();
  }

  /** The card closed (B, Esc, the scrim, its Close): back to the grid, focus on the same badge. */
  _onAchievementDetailClosed() {
    this._clearAchievementDim();
    const lift = document.getElementById('ach-lift-host');
    if (lift) lift.remove();
    document.querySelectorAll('#lb-achievements .uag-item.lifting').forEach(el => el.classList.remove('lifting'));
    const id = this._achDetailId;
    this._achDetailId = null;
    if (!this._achievementsSheet.open) return;
    const tile = /** @type {HTMLElement|null} */ (id ? document.querySelector('#lb-achievements .uag-item[data-ach="' + id + '"]') : null);
    this._achResetFocus(tile);
    if (tile) tile.focus({ preventScroll: true });
  }

  /** #576: undim the grid (the card closed, or the grid has the pad with no card and no lift on the way). */
  _clearAchievementDim() {
    const body = this._achievementsSheet && this._achievementsSheet.body;
    if (!body) return;
    body.getAnimations().forEach(a => a.cancel());
    body.style.filter = '';
    body.classList.remove('ach-dim');
  }

  _achievementSectionTitle(sectionId) {
    const sec = this._achievements.getSections().find(s => s.id === sectionId);
    return sec ? sec.title : 'Achievement';
  }

  /**
   * #634: the card is the kit's <uf-achievement-detail> (#ach-detail-card): it
   * works out the kicker, the status and the progress bar. The game adds its
   * own lines: the medal times (extraHtml, under the description) and where +
   * when a best-so-far was set (footHtml, under the bar).
   */
  _renderAchievementDetail(d) {
    const card = /** @type {any} */ (document.getElementById('ach-detail-card'));
    if (!card) return;
    let bestLine = '';
    // Pete 2026-11-07: the ride and the date + time the best was set ("Best: Daily Ride · November 7, 2026, 3:12 PM")
    if (!d.secret && !d.demoLocked && d.bestAt && d.bestAt.at && (d.bestAt.partner || (!d.earned && d.progress && d.progress[0] > 0))) {
      const lv = d.bestAt.level && LEVELS.find(l => l.id === d.bestAt.level);
      const when = this._longDate(d.bestAt.at) + ', ' + new Date(d.bestAt.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      bestLine = (d.bestAt.partner ? 'Best with ' + d.bestAt.partner + ': ' : 'Best: ') + (lv ? lv.name + ' · ' : '') + when;
    }
    card.achievement = this._achItem(d);
    card.number = d.n;
    card.total = this._achievements.getAllDefinitions().length;
    card.extraHtml = this._medalTimesHtml(d) + this._achChecklistHtml(d);
    card.footHtml = bestLine ? '<div class="ach-detail-best">' + this._escapeHtml(bestLine) + '</div>' : '';
  }

  /**
   * #769: an "all of these" badge (Rainbow Gold, Full House) lists every item by name: ✓ done, ○ still
   * to do, 🔒 a bike that can't be ridden yet, with what unlocks it ("65 achievements"). '' for the rest.
   */
  _achChecklistHtml(d) {
    if (!d.checklist || !d.checklist.length || d.secret || d.demoLocked) return '';
    const bikes = d.checklistKind === 'bikes';
    const rows = d.checklist.map(item => {
      const label = bikes ? (BIKE_NAMES[item.key] || item.key) : (item.label || item.key);
      let mark = '○', state = 'todo', note = '';
      if (item.done) { mark = '✓'; state = 'done'; }
      else if (bikes && !this._bikeRideable(item.key)) {
        mark = '🔒'; state = 'locked';
        note = earnedLine(item.key) || 'Full game';
      }
      return '<li class="ach-check ach-check--' + state + '" data-key="' + this._escapeHtml(item.key) + '">'
        + '<span class="ach-check-mark">' + mark + '</span>' + this._escapeHtml(label)
        + (note ? ' <span class="ach-check-note">' + this._escapeHtml(note) + '</span>' : '') + '</li>';
    });
    return '<ul class="ach-checklist">' + rows.join('') + '</ul>';
  }

  /**
   * A medal achievement's live times, one per difficulty — what "gold on
   * Grandma's" means in seconds (race-config.js getMedals, so a retune shows
   * here too). '' for everything else.
   */
  _medalTimesHtml(d) {
    if (!d.medal || d.secret) return '';
    const level = LEVELS.find(l => l.id === d.medal.level);
    if (!level) return '';
    const parts = [['chill', 'Chill'], ['adventurous', 'Adventurous'], ['daredevil', 'Daredevil']].map(([key, label]) => {
      const m = getMedals(level.id, key);
      return m ? '<span class="ach-detail-time"><b>' + label + '</b> ' + records.formatTime(m[d.medal.rank]) + '</span>' : '';
    }).filter(Boolean);
    if (!parts.length) return '';
    const rank = d.medal.rank.charAt(0).toUpperCase() + d.medal.rank.slice(1);
    return '<div class="ach-detail-times">' + records.MEDAL_ICON[d.medal.rank] + ' ' + rank + ' time on ' + this._escapeHtml(level.name) + ': ' + parts.join(' · ') + '</div>';
  }

  /** "November 1, 2026" from ms since epoch, or the server's SQLite "2026-11-01 15:00:00" (UTC). */
  _longDate(when) {
    try {
      let v = when;
      if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(v)) v = v.replace(' ', 'T') + 'Z';
      const d = new Date(v);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    } catch (e) { return ''; }
  }

  /**
   * The reels' lead-in (#506), live: a copy of the badge lifts toward the
   * camera while the grid dims, then `done` opens the card. No motion (or no
   * tile on screen) → the card opens at once.
   */
  _liftBadge(tile, done) {
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const r = tile ? tile.getBoundingClientRect() : null;
    if (!tile || !r || !r.width || reduce || typeof tile.animate !== 'function') { done(); return; }
    const old = document.getElementById('ach-lift-host');
    if (old) old.remove();
    const c = /** @type {HTMLElement} */ (tile.cloneNode(true));
    c.id = 'ach-lift';
    c.classList.remove('gamepad-focus');
    c.style.left = r.left + 'px'; c.style.top = r.top + 'px'; c.style.width = r.width + 'px'; c.style.height = r.height + 'px';
    // #634: the copy sits in a .uag-host so the kit's badge styles reach it outside the grid
    const host = document.createElement('div');
    host.id = 'ach-lift-host';
    host.className = 'uag-host';
    host.appendChild(c);
    document.body.appendChild(host);
    tile.classList.add('lifting');
    const W = window.innerWidth, H = window.innerHeight;
    const S = Math.min(0.6 * W / r.width, 0.45 * H / r.height);
    const dx = W / 2 - (r.left + r.width / 2), dy = H / 2 - (r.top + r.height / 2);
    const body = this._achievementsSheet.body;
    const anim = c.animate([
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      { transform: 'translate(' + dx + 'px, ' + dy + 'px) scale(' + S + ')', opacity: 0.35 },
    ], { duration: 420, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', fill: 'forwards' });
    if (body) body.classList.add('ach-dim');
    this._achLifting = true;
    let fired = false;
    const finish = () => { if (fired) return; fired = true; this._achLifting = false; host.remove(); tile.classList.remove('lifting'); done(); };
    anim.finished.then(finish, finish);
    setTimeout(finish, 700);   // a dropped animation never leaves the badge in limbo
  }

  /** Text made safe for HTML, between tags or inside a quoted attribute (quotes are escaped too). */
  _escapeHtml(str) {
    return escapeHtml(str);
  }

  /** Fetch an avatar URL once, convert to blob URL, and cache it. */
  async _cacheAvatarUrl(url) {
    if (!url || this._avatarCache.has(url)) return;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(res.status);
      const blob = await res.blob();
      this._avatarCache.set(url, URL.createObjectURL(blob));
    } catch (_) {
      // Cache the original URL so we don't retry on failure
      this._avatarCache.set(url, url);
    }
  }

  /** Batch-cache an array of avatar URLs in parallel. */
  async _cacheAvatarUrls(urls) {
    const unique = [...new Set(urls.filter(u => u && !this._avatarCache.has(u)))];
    if (unique.length === 0) return;
    await Promise.all(unique.map(u => this._cacheAvatarUrl(u)));
  }

  _formatTime(ms) {
    if (!ms) return '--:--';
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    const frac = Math.floor((ms % 1000) / 100);
    return min + ':' + String(sec).padStart(2, '0') + '.' + frac;
  }

  _relativeDate(isoStr) {
    if (!isoStr) return '';
    const diff = Date.now() - new Date(isoStr).getTime();
    const sec = Math.floor(diff / 1000);
    if (sec < 60) return 'just now';
    const min = Math.floor(sec / 60);
    if (min < 60) return min + 'm ago';
    const hr = Math.floor(min / 60);
    if (hr < 24) return hr + 'h ago';
    const days = Math.floor(hr / 24);
    if (days < 7) return days + 'd ago';
    const d = new Date(isoStr);
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return months[d.getMonth()] + ' ' + d.getDate();
  }

  _checkPermissionStates() {
    // Only auto-enable on first load; don't override user's toggle choice on re-entry
    if (this._permissionsChecked) return;
    this._permissionsChecked = true;

    // Motion — only show the toggle when a real sensor source exists.
    // Hidden by default (display:none in HTML).
    if (this.input && (this.input.motionEnabled || this.input.gyroConnected)) {
      this._showMotionToggle();
      this._motionPermitted = true;
      this.motionActive = true;
      this._setToggleActive('motion', true);
    } else if (this.input && this.input.needsMotionPermission) {
      // iOS: permission needed — show button, leave tappable but inactive
      this._showMotionToggle();
    } else if (typeof DeviceMotionEvent !== 'undefined') {
      // Desktop/Android: API exists but no data yet.
      // Listen for first real motion event to reveal + auto-enable.
      const onFirstMotion = () => {
        if (this.input && this.input.motionEnabled) {
          this._showMotionToggle();
          this._motionPermitted = true;
          this.motionActive = true;
          this._setToggleActive('motion', true);
          this._updateTutorialButton();
        }
        window.removeEventListener('devicemotion', onFirstMotion);
      };
      window.addEventListener('devicemotion', onFirstMotion);
    }
    // else: no DeviceMotionEvent API at all — toggle stays hidden

    // When motion sensor data starts flowing, ensure toggle shows green
    // and re-detect input method so analytics is accurate
    if (this.input) {
      this.input.onMotionEnabled = () => {
        if (!this.motionActive) {
          this._showMotionToggle();
          this._motionPermitted = true;
          this.motionActive = true;
          this._setToggleActive('motion', true);
          this._updateTutorialButton();
        }
        this._detectAndSetInputMethod();
      };
    }

    // Show motion toggle if a gyro-capable gamepad connects later
    window.addEventListener('gamepadconnected', () => {
      // Cancel pending disconnect handler (rapid reconnect debounce)
      clearTimeout(this._gamepadDisconnectTimer);
      // Hide fixed back button when gamepad takes over
      this._fixedBackBtn.style.visibility = 'hidden';
      // Re-prime edge-detect flags so a held button from connection
      // doesn't immediately fire a click in _pollGamepadNav.
      if (this.menuInput && this.menuInput.gamepadConnected) {
        const gp = this.menuInput.getGamepadState();
        if (gp) {
          const btns = this._gpButtons(gp);
          this._gpPrevA = btns.a;
          this._gpPrevB = btns.b;
          this._gpPrevUp = (gp.buttons[12] && gp.buttons[12].pressed) || gp.axes[1] < -0.5;
          this._gpPrevDown = (gp.buttons[13] && gp.buttons[13].pressed) || gp.axes[1] > 0.5;
          this._gpPrevLeft = (gp.buttons[14] && gp.buttons[14].pressed) || gp.axes[0] < -0.5;
          this._gpPrevRight = (gp.buttons[15] && gp.buttons[15].pressed) || gp.axes[0] > 0.5;
          this._gpPrevLB = gp.buttons[4] && gp.buttons[4].pressed;
          this._gpPrevRB = gp.buttons[5] && gp.buttons[5].pressed;
        }
      }
      // Defer so input-manager's gamepadconnected handler has set gamepadConnected
      setTimeout(() => this._updateBackHint(this._currentStep), 0);
      // Set up spatial step focus now that a gamepad is present (#318).
      this._applyStepSpatialFocus(this._currentStep);
      // Switch to spinners if currently on join step
      if (this._currentStep === this.joinStep) {
        if (this._lastFailedCode) {
          this._setSpinnerValuesFromCode(this._lastFailedCode);
          this._spinnerReshow = true;
        }
        this._showSpinners(true);
      }
      // Show joystick toggle for any gamepad
      if (this.input && this.input.gamepadConnected) {
        this.toggleJoystick.style.display = '';
        try {
          const saved = localStorage.getItem('tandemonium_joystick');
          if (saved === 'off') {
            this.joystickActive = false;
            this.input.suppressGamepadLean = true;
          }
        } catch {}
        this._setToggleActive('joystick', this.joystickActive);
      }
    });

    // Desktop/Electron startup claim-on-pad-presence is handled by
    // _runDesktopGamepadDetection (binds place P1 to the first clean pad).
    window.addEventListener('gamepaddisconnected', () => {
      // Debounce rapid disconnect/reconnect (e.g. brief USB glitch)
      clearTimeout(this._gamepadDisconnectTimer);
      this._gamepadDisconnectTimer = setTimeout(() => {
        // If a gamepad reconnected during the debounce window, bail out
        if (this.input && this.input.gamepadConnected) return;

        this._updateBackHint(this._currentStep);
        // Show fixed back button when gamepad disconnects
        const hasBack = this._stepBack.get(this._currentStep);
        if (hasBack) {
          this._fixedBackBtn.textContent = '\u2190 Back';
          this._fixedBackBtn.style.visibility = 'visible';
        }
        // Switch back to text input if on join step
        if (this._currentStep === this.joinStep) {
          this._showSpinners(false);
          this._spinnerStopRepeat();
        }
        // Hide joystick toggle when gamepad disconnects
        this.toggleJoystick.style.display = 'none';
        // Hide motion/gyro toggle too (unless phone tilt is active)
        if (!(this.input && this.input.motionEnabled)) {
          this.toggleMotion.style.display = 'none';
        }
      }, 300);
    });
  }

  /**
   * C-2 · `?daily=YYYY-MM-DD` opens the lobby on Today's Road.
   *
   * The date in the link is only used to decide whether the link has expired:
   * a road is only playable on its own day (everyone rides the same one, and a
   * result on yesterday's road is not comparable with anyone's). An expired
   * link lands on today's road with a toast saying so, rather than an error.
   */
  _checkDailyLink() {
    let param = null;
    try { param = new URLSearchParams(window.location.search).get('daily'); } catch { return; }
    if (!param) return;

    const today = dailyKey();
    const expired = param !== today;
    const level = LEVELS.find(l => l.isDaily);
    if (!level) return;

    this._pendingMode = 'solo';
    this.selectedLevel = this.resolveRoadLevel(level, { key: today });
    this._updateDifficultyVisibility('daily');
    this._showStep(this.levelStep);
    this._refreshRecordLines();
    const card = document.querySelector('.level-card[data-level-id="daily"]');
    if (card) {
      document.querySelectorAll('.level-card').forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');
      const startBtn = document.getElementById('btn-start-ride');
      if (startBtn) startBtn.disabled = false;
    }
    if (expired) {
      showInfoToast('📅', 'That road has expired', 'Here’s today’s Daily Ride instead.');
    }
    analytics.trackEvent('daily_link', { key: param, expired });
  }

  async _checkAutoJoin() {
    const fullCode = RoomSession.autoJoinCode(window.location.search);
    if (!fullCode) { this._checkDailyLink(); return; }

    // B4a: drop ?room= but keep demo so a reload stays in this edition.
    history.replaceState(null, '', window.location.pathname + carriedQuery(window.location.search));

    try { await this._requestMotion(); } catch (_) {}
    // Dismiss tap-to-start overlay — user already acted by navigating via URL
    if (this._tapOverlay) this._dismissTapOverlay();

    // No login required to join an invite. The relay accepts unauthenticated
    // connections (worker/relay.js — auth is optional), and the manual join
    // paths (btn-stoker / btn-join) never gated on login either. Sign-in stays
    // available via the profile toggle for achievements/leaderboards, but it
    // must not block joining a room from a QR/shared link. (Issue #312)
    this._showStep(this.joinStep);
    // Put the last 4 chars in the text input and pre-set for spinners
    const suffix = fullCode.slice(-4);
    document.getElementById('room-code-input').value = suffix;
    this._lastFailedCode = fullCode;
    this._joinRoom(fullCode);
  }

  /** Captain: open a new online room (js/lobby/room-session.js). */
  _createRoom() {
    return this._roomSession.create();
  }

  /** Stoker: join the online room `code` (js/lobby/room-session.js). */
  _joinRoom(code) {
    const viaUrl = new URLSearchParams(window.location.search).has('room');
    return this._roomSession.join(code, { viaUrl });
  }

  /**
   * The lobby side of RoomSession (#346): what the room lifecycle shows and asks.
   * Every method is small and DOM-only; the lifecycle itself is in js/lobby/room-session.js.
   */
  _roomSessionHost() {
    const el = (id) => document.getElementById(id);
    return {
      replaceNet: () => this._replaceNet(),
      newRoom: (kind) => {
        this._roomPartnerName = null; this._resetPartnerLook();   // a new room: no partner yet (the room bar, the host seat)
        // #563: set once the relay has us in the room. #694 (Pete): a rejoin matches create.
        if (kind === 'create' || kind === 'rejoin') this._hostRoomCode = null;
        // PR #397 M1: a new partner, not heard from yet. #694: a rejoin too (Pete: clear the
        // previous partner's edition; whoever comes back says theirs again).
        this._partnerRoom = null; this._refusedLevelId = null;
        this._partnerIdle.reset();
      },
      status: (seat, text, cls) => {
        const s = el(seat === 'host' ? 'host-status' : 'join-status');
        if (!s) return;
        s.textContent = text;
        if (cls !== undefined) s.className = cls ? 'conn-status ' + cls : 'conn-status';
      },
      showCode: (text) => { const c = el('room-code-display'); if (c) c.textContent = text; },
      // #694 (Pete): a rejoin as captain matches create: the host step's room code, the
      // "Scan to join" QR (a local player can still join online by phone) and the room QR.
      roomOpen: (code) => {
        el('room-code-display').textContent = code;
        this._hostRoomCode = code;   // #563: the room is open (a phone may be waiting for it)
        this._syncHostJoinQr();
        this._updateCardHeader(this._currentStep);
        // Generate the join QR + shareable URL (with long-press-to-copy).
        renderRoomQR(code);
      },
      partnerHere: (role) => { if (role === 'stoker') this._lastFailedCode = null; },
      // #694 · the relay named the partner: the seats say it until their profile arrives (which wins).
      partnerNamed: (name) => { if (!this._roomPartnerName && name) { this._roomPartnerName = name; this._refreshHostNext(); } },
      partnerConnected: (role) => this._showRoomStep(role),
      connectFailed: (role, code) => {
        // Sync the error into the spinner status area
        const statusEl = el('join-status');
        const spinnerStatus = el('spinner-status');
        if (spinnerStatus && statusEl) {
          spinnerStatus.textContent = statusEl.textContent;
          spinnerStatus.className = statusEl.className;
          spinnerStatus.style.display = '';
        }
        if (this._currentStep === this.joinStep) this._lastFailedCode = code;
      },
      onStep: (name) => this._currentStep === (name === 'host' ? this.hostStep : this.joinStep),
      wait: (seat, view) => this._renderRoomWait(seat, view),
      myName: () => { const u = this.auth && this.auth.isLoggedIn() && this.auth.getUser(); return (u && u.name) || null; },
    };
  }

  // ── Waiting in an online room (#694) ─────────────────────────
  // RoomSession's RoomWait decides what the line says (js/lobby/room-wait.js, views A–E); this
  // only draws it: the seat's status line, and a row of buttons under it once a way out is due.
  // The row's buttons join the step's pad focus, which starts on the waiting choice.

  /** The wait's button row for a seat, made on first use (just after the seat's status line). */
  _roomWaitRow(seat) {
    const id = seat === 'host' ? 'host-wait-actions' : 'join-wait-actions';
    let row = document.getElementById(id);
    if (row) return row;
    const status = document.getElementById(seat === 'host' ? 'host-status' : 'join-status');
    if (!status || !status.parentNode) return null;
    row = document.createElement('div');
    row.id = id;
    row.className = 'room-wait-actions';
    row.hidden = true;
    status.parentNode.insertBefore(row, status.nextSibling);
    return row;
  }

  /** The wait's buttons on screen for `step` (empty when none). */
  _roomWaitButtons(step) {
    const id = step === this.hostStep ? 'host-wait-actions' : step === this.joinStep ? 'join-wait-actions' : null;
    const row = id && document.getElementById(id);
    return row && !row.hidden ? Array.from(row.querySelectorAll('uf-button')) : [];
  }

  /** @param {'host'|'join'} seat @param {import('./lobby/room-wait.js').WaitView|null} view */
  _renderRoomWait(seat, view) {
    const status = document.getElementById(seat === 'host' ? 'host-status' : 'join-status');
    const row = this._roomWaitRow(seat);
    if (status && view) {
      if (status.textContent !== view.text) status.textContent = view.text;
      const cls = view.cls ? 'conn-status ' + view.cls : 'conn-status';
      if (status.className !== cls) status.className = cls;
      if (status.dataset.wait !== view.kind) status.dataset.wait = view.kind;
    } else if (status) {
      delete status.dataset.wait;
    }
    if (seat === 'join') {
      // The pad's code spinners have their own status line: mirror it there.
      const sp = document.getElementById('spinner-status');
      if (sp && sp.style.display !== 'none' && status) { sp.textContent = status.textContent; sp.className = status.className; }
    }
    // Joined and waiting: the code entry has done its job, so the wait (and its buttons) take
    // its place instead of sitting under the keypad, behind the bar on a TV.
    let waitingChanged = false;
    if (seat === 'join' && this.joinStep) {
      const was = this.joinStep.classList.contains('room-waiting');
      this.joinStep.classList.toggle('room-waiting', !!view);
      waitingChanged = was !== !!view;
    }
    if (!row) return;
    const ids = view ? view.actions.map((a) => a.id) : [];
    const had = Array.from(row.querySelectorAll('uf-button')).map((b) => /** @type {HTMLElement} */ (b).dataset.wait);
    if (ids.join(',') === had.join(',')) {   // same buttons: leave the pad's focus alone
      if (waitingChanged && this._currentStep === this.joinStep) this._applyStepSpatialFocus(this.joinStep);
      return;
    }
    row.textContent = '';
    row.hidden = ids.length === 0;
    for (const a of view ? view.actions : []) {
      const b = /** @type {any} */ (document.createElement('uf-button'));
      b.id = `btn-wait-${seat}-${a.id}`;
      b.dataset.wait = a.id;
      b.setAttribute('variant', a.id === view.focus ? 'accent' : 'ghost');
      b.setAttribute('size', 'sm');
      b.textContent = a.label;
      b.addEventListener('click', () => this._roomWaitAction(seat, a.id));
      row.appendChild(b);
    }
    // New buttons: hand them to the pad, focused on the waiting choice (never the way out).
    const step = seat === 'host' ? this.hostStep : this.joinStep;
    if (this._currentStep === step) this._applyStepSpatialFocus(step);
  }

  /** A wait button: keep waiting, a fresh room, another code, retry, or back. */
  _roomWaitAction(seat, id) {
    const rs = this._roomSession;
    if (id === 'keep') return;   // the waiting choice: nothing to undo
    if (id === 'retry') { rs.wait.retryNow(); return; }
    if (id === 'back') {
      const back = document.getElementById(seat === 'host' ? 'btn-back-role-host' : 'btn-back-role-join');
      if (back) back.click();
      return;
    }
    if (id === 'new-room') {
      // Pete: a REAL fresh room, same seat (it used to drop to the role screen).
      this._roomPartnerName = null; this._resetPartnerLook();
      if (this._currentStep !== this.hostStep) this._showStep(this.hostStep);
      rs.newRoom();
      return;
    }
    if (id === 'other-code') {
      // Back to the code: the room that never filled is forgotten (a wrong code isn't a recent ride).
      rs.leave({ forget: true });
      const status = document.getElementById('join-status');
      if (status) { status.textContent = ''; status.className = 'conn-status'; }
      if (this._currentStep !== this.joinStep) this._showStep(this.joinStep);
      const input = /** @type {HTMLInputElement|null} */ (document.getElementById('room-code-input'));
      if (input) input.value = '';
      if (this.input && this.input.gamepadConnected) this._showSpinners(true);
      else if (input) input.focus();
      this._renderRejoinCards();
      this._applyStepSpatialFocus(this.joinStep);
    }
  }

  /** On a room screen (host step or the room's level step) with the partner connected? */
  _inOnlineRoomScreen() {
    return !!(this.net && this.net.connected && this._pendingMode === 'multiplayer' && this._roomRole &&
      this.lobbyEl && this.lobbyEl.style.display !== 'none' &&
      (this._currentStep === this.hostStep || this._currentStep === this.levelStep));
  }

  /** Any button or stick on the host's pad moved this frame (F: this player is active; lab #196: the host's). */
  _padActive() {
    try {
      const mi = this.menuInput || this.input;
      const gp = mi && mi.gamepadConnected && mi.getGamepadState();
      if (!gp) return false;
      return gp.buttons.some((b) => b && b.pressed) || gp.axes.some((v) => Math.abs(v) > 0.5);
    } catch (e) { return false; }
  }

  /**
   * #694 F, twice a second: send this side's activity ping when due, and say when the partner
   * hasn't moved for a while ("Your Captain (Pete) hasn't moved for 0:30", +5 s steps). Only
   * once the partner's build has sent a ping: an old build never shows "hasn't moved".
   */
  _tickRoomActivity() {
    const on = this._inOnlineRoomScreen();
    if (on) {
      if (this._padActive()) this._activity.mark();
      this._activity.pump();
    }
    const name = this._roomPartnerName && this._roomPartnerName !== 'LEFT' ? this._roomPartnerName : null;
    const text = on ? this._partnerIdle.text({ name, role: otherRole(this._roomRole) }) : '';
    let note = document.getElementById('room-idle-note');
    if (!note && !text) return;
    if (!note) {
      note = document.createElement('p');
      note.id = 'room-idle-note';
      note.className = 'conn-status room-idle-note';
    }
    // Under the seat's own status: the host step's, or the room level screen's wait line.
    const anchor = this._currentStep === this.hostStep ? document.getElementById('host-status') : document.getElementById('level-wait-text');
    if (text && anchor && anchor.parentNode && note.previousSibling !== anchor) anchor.parentNode.insertBefore(note, anchor.nextSibling);
    note.hidden = !text;
    if (note.textContent !== text) note.textContent = text;
  }

  // ── HOST INSTEAD (#667) ──────────────────────────────────────
  // A full-game guest in a demo host's room moves the room to a new code with itself as host;
  // the demo host (and its phones, whose pad room never moves) follows. The sequence, and why
  // nobody is stranded, is in js/lobby/room-move.js.

  /** Offer HOST INSTEAD here? A full-game stoker, a demo captain whose build follows a move. */
  _hostInsteadOffered() {
    return !!(this.net && this.net.connected && this._pendingMode === 'multiplayer') &&
      canHostInstead(getEditionRules(), this._partnerRoom || null, this._roomRole);
  }

  /** Still on a room screen (a move stops when a ride starts or the room is left). */
  _onRoomScreen() {
    return !!(this.lobbyEl && this.lobbyEl.style.display !== 'none' && this._pendingMode === 'multiplayer' && this._roomRole &&
      (this._currentStep === this.levelStep || this._currentStep === this.hostStep));
  }

  /** The room bar's HOST INSTEAD row: '' hidden, 'offer' the line + button, 'moving' a status line. */
  _syncHostInsteadRow(state) {
    const row = document.getElementById('level-room-rehost');
    if (!row) return;
    const line = document.getElementById('level-room-rehost-line');
    const btn = /** @type {any} */ (document.getElementById('btn-host-instead'));
    const was = !row.hidden && btn && !btn.hidden;
    row.hidden = !state;
    if (!state) return;
    const lead = !this._roomMove || this._roomMove.side === 'lead';
    if (line) {
      line.textContent = state === 'moving'
        ? (lead ? 'Opening your room… your friend will follow.' : 'Your friend is hosting now. Moving to their room…')
        : 'Your friend has the demo. Host the room yourself to unlock every level and Versus. They can still join free.';
    }
    if (btn) btn.hidden = state !== 'offer';
    // The button just appeared: on a pad, it is this screen's one action for the guest.
    if (state === 'offer' && !was && this._currentStep === this.levelStep) this._applyStepSpatialFocus(this.levelStep);
  }

  /** A transport into the new room, beside the old one (RoomMove's openNet). */
  async _openMoveNet(code, role) {
    const net = new NetworkManager();
    net._fallbackUrl = RELAY_URL;
    const moveNet = watchMoveNet(net);
    try { const t = await this.auth.getRelayToken(code, role); if (t) net._relayToken = t; } catch (e) { /* the relay takes no token */ }
    net.enterRoom(code, wireRoleOf(role));   // the game's 'captain' / 'stoker' → the wire's role
    return moveNet;
  }

  /** G · the full-game guest pressed HOST INSTEAD: open a new room as its captain, then tell the host. */
  async _hostInstead() {
    if (this._roomMove || !this._hostInsteadOffered() || !this._onRoomScreen()) return;
    const old = this.net;
    const code = old.generateRoomCode();
    analytics.trackEvent('room_rehost', { from: old.roomCode, to: code });
    const move = new RoomMove({
      side: 'lead', old, code,
      openNet: (c, r) => this._openMoveNet(c, r),
      sendMoved: () => { if (old.connected) old.sendProfile(RoomProtocol.roomMoved(code)); },
      live: () => this._roomMove === move && this.net === old && this._onRoomScreen(),
    });
    this._roomMove = move;
    this._levelRoomKey = null;   // the row says "Opening your room…"
    await this._runRoomMove(move);
  }

  /** H · the partner opened `code` and hosts it now: follow as the stoker. */
  async _followRoomMove(code) {
    if (!isRoomCode(code) || this._roomMove || this._roomRole !== 'captain' || !this.net || !this._onRoomScreen()) return;
    const old = this.net;
    if (code === old.roomCode) return;
    showInfoToast('🏠', 'Moving to your friend’s room', 'Room ' + code.slice(-4) + '…');
    const move = new RoomMove({
      side: 'follow', old, code,
      openNet: (c, r) => this._openMoveNet(c, r),
      live: () => this._roomMove === move && this.net === old && this._onRoomScreen(),
    });
    this._roomMove = move;
    this._levelRoomKey = null;
    await this._runRoomMove(move);
  }

  /** Run a move; on success make the new room this lobby's room, else stay in the old one. */
  async _runRoomMove(move) {
    let res;
    try { res = await move.run(); } catch (e) { console.warn('LOBBY: room move failed', e); res = { ok: false, reason: 'error' }; }
    if (this._roomMove === move) this._roomMove = null;
    this._levelRoomKey = null;
    if (!res.ok) {
      if (move.moveNet) closeQuietly(move.moveNet.net);
      // Still in the old room (both sides kept it). Say so, unless the move stopped for a ride.
      if (res.reason !== 'cancelled' && this.net === move.old && this._onRoomScreen()) {
        showInfoToast('⚠️', 'The room didn’t move', 'Still in room ' + String(move.oldCode || '').slice(-4) + '. Try HOST INSTEAD again.');
      }
      this._lastRoomMove = { ok: false, reason: res.reason, from: move.oldCode, to: move.code };   // read by smoke:host-instead
      return;
    }
    const { net, queue } = res.moveNet;
    const role = move.role;
    this._netSession.adopt(net);   // closes the old room quietly: the partner is here already
    net.onConnected = null;
    net.onRoomJoined = null;
    this._roomStore.clear(move.oldCode);
    this._roomStore.save(move.code, role, this._roomPartnerName && this._roomPartnerName !== 'LEFT' ? this._roomPartnerName : null);
    // The new captain's host step shows the new code and QR (a phone's "Play on this phone" gets it too).
    this._hostRoomCode = role === 'captain' ? move.code : null;
    if (role === 'captain') {
      const codeEl = document.getElementById('room-code-display');
      if (codeEl) codeEl.textContent = move.code;
      const statusEl = document.getElementById('host-status');
      if (statusEl) { statusEl.textContent = 'Partner connected!'; statusEl.className = 'conn-status connected'; }
      try { renderRoomQR(move.code); this._syncHostJoinQr(); } catch (e) { /* QR is cosmetic */ }
    }
    // Same partner, same seats: keep their name, look and edition; replay what they sent early.
    this._roomSession.queueProfiles(queue);
    this._partnerProfileSeen = false;
    this._showRoomStep(role);
    if (role === 'captain') {
      // Both were on level select: stay there, with the new host picking.
      net.sendProfile(RoomProtocol.playGame());
      net.sendProfile(RoomProtocol.difficultySync(this.selectedDifficulty));
      this._showRoomLevelsStep();
    }
    this._lastRoomMove = { ok: true, from: move.oldCode, to: move.code, role };   // read by smoke:host-instead
    showInfoToast('🏠', role === 'captain' ? 'You’re hosting now' : 'Your friend is hosting now',
      'Room ' + move.code.slice(-4) + ' · ' + roomBadge(this.roomRules()));
  }

  // ── NetworkManager lifecycle ─────────────────────────────────

  // `this.net` is the live room NetworkManager, owned by `_netSession`. Kept as
  // a getter/setter so existing `this.net.*` reads and `this.net = …` writes
  // (teardown to null, return-from-game re-attach) are unchanged. (#318 Step 3)
  get net() { return this._netSession.net; }
  set net(v) { this._netSession.net = v; }

  // Tear down the current NetworkManager (if any) and create a fresh one,
  // bumping the session epoch so in-flight callbacks captured by closures on
  // the prior instance early-return instead of clobbering UI for the new room.
  // Callers capture `this._netSession.epoch` right after and guard their
  // callback bodies with `this._netSession.isCurrent(epoch)`.
  _replaceNet() {
    return this._netSession.replace();
  }

  // ── Room Persistence ─────────────────────────────────────────
  // Recent-room localStorage now lives in js/lobby/room-store.js
  // (this._roomStore: .save() / .clear() / .getRecent()). (#318 Step 3)

  /**
   * JOIN A RIDE's "Rejoin a recent ride" row (#547): one kit card per room
   * from the last 5 minutes (front seat or back seat), newest first. A pick
   * rejoins in the seat you had (_rejoinRoom). No recent rooms, no row.
   * Returns the cards so the step's focus scope can lead with them.
   */
  _renderRejoinCards() {
    const wrap = document.getElementById('join-rejoin');
    const list = document.getElementById('join-rejoin-cards');
    if (!wrap || !list) return [];
    const rooms = this._roomStore.getRecent()
      .slice().sort((x, y) => y.timestamp - x.timestamp).slice(0, 3);
    list.textContent = '';
    wrap.hidden = rooms.length === 0;
    const now = Date.now();
    return rooms.map((r) => {
      const code = String(r.roomCode || '').replace(/^TNDM-/, '');
      const mins = Math.floor((now - r.timestamp) / 60000);
      const card = /** @type {any} */ (document.createElement('uf-card'));
      card.className = 'join-rejoin-card';
      card.dataset.room = r.roomCode;
      card.setAttribute('heading', 'Rejoin ' + code);
      card.setAttribute('description', r.partnerName ? 'with ' + r.partnerName : (r.role === 'captain' ? 'Your room' : 'Your partner’s room'));
      card.setAttribute('footer', (r.role === 'captain' ? 'Front seat' : 'Back seat') + ' · ' + (mins < 1 ? 'just now' : mins + ' min ago'));
      card.addEventListener('click', () => this._rejoinRoom(r));
      list.appendChild(card);
      return card;
    });
  }

  /** The Rejoin cards currently shown on JOIN A RIDE (#547). */
  _rejoinCards() {
    const wrap = document.getElementById('join-rejoin');
    if (!wrap || wrap.hidden) return [];
    return Array.from(wrap.querySelectorAll('.join-rejoin-card'));
  }

  /** Rejoin a recent room in the seat you had (#547; was _handleRejoinCheck). */
  async _rejoinRoom(saved) {
    if (!saved || this._rejoining) return true;
    this._rejoining = true;
    setTimeout(() => { this._rejoining = false; }, 1500);
    // Rejoin: skip role selection, go straight to connection
    await this._requestMotion();
    this._pendingMode = 'multiplayer';

    if (saved.role === 'captain') {
      this._showStep(this.hostStep);
    } else {
      this._showStep(this.joinStep);
      // #547: already on JOIN A RIDE; show the status line, not the row or spinners.
      const row = document.getElementById('join-rejoin');
      if (row) row.hidden = true;
      if (this._spinnerActive) this._showSpinners(false);
      this._applyStepSpatialFocus(this.joinStep);
    }
    await this._roomSession.rejoin(saved);
    return true;
  }

  // ── Room Step (shared multiplayer lobby) ─────────────────────

  /**
   * The partner connected: set up the room session. There is no room step any
   * more (Pete, 2026-10-23): the captain stays on the host step, which now
   * shows the partner and enables Online CHOOSE LEVEL; the stoker goes
   * straight to level select, waiting for the captain.
   */
  _showRoomStep(role) {
    this._roomRole = role;
    this._pendingMode = 'multiplayer';
    this._partnerIdle.reset(); this._activity.mark();   // #694 F: a fresh baseline, and say we're here

    this._syncRoomSeats(role);

    if (role === 'captain') {
      if (this._currentStep !== this.hostStep) this._showStep(this.hostStep);
      this._refreshHostNext();
    } else {
      this._showRoomLevelsStep();
    }

    // Register room message handler
    this.net.onProfileReceived = (profile) => this._handleRoomMessage(profile);

    // Replay any messages buffered during the rejoin delay
    for (const msg of this._roomSession.takeQueued()) this._handleRoomMessage(msg);

    // Send current bike preset to partner
    this.net.sendProfile(RoomProtocol.bikeSync(this.selectedPresetKey));

    // Send profile with avatar + achievements so partner sees them in room
    this._sendRoomProfile();

    this._sendNoCamera();

    // Handle partner disconnect while in room or levels
    const roomNet = this._watchRoomDrop();
  }

  /**
   * Transition to the multiplayer level selection step. Configures the shared
   * #lobby-level step for multiplayer mode: START RIDE button (captain) vs
   * waiting text (stoker), builds level cards, sets difficulty interactivity.
   */
  _showRoomLevelsStep() {
    const role = this._roomRole;

    // Show multiplayer-specific elements, hide solo-only elements
    const startBtn = document.getElementById('btn-start-ride');
    const waitText = document.getElementById('level-wait-text');
    const prompt = document.getElementById('level-prompt');
    if (prompt) prompt.style.display = 'none';
    if (role === 'captain') {
      startBtn.style.display = '';
      startBtn.disabled = true;
      if (waitText) waitText.style.display = 'none';
    } else {
      startBtn.style.display = 'none';
      if (waitText) { waitText.style.display = ''; waitText.textContent = this._stokerWaitText(); }
    }

    // Build level cards into the shared container BEFORE _showStep
    this._buildRoomLevelCards(role === 'captain');

    // Stoker can see difficulty but not interact
    const diffSel = document.getElementById('difficulty-selector');
    if (diffSel) {
      diffSel.style.opacity = (role === 'captain') ? '' : '0.7';
      diffSel.style.pointerEvents = (role === 'captain') ? '' : 'none';
    }

    this._showStep(this.levelStep);

    // Reset gamepad edge flags so held A/B from room step don't immediately
    // fire on the level step (A = confirm, B = back to room)
    this._gpPrevA = true;
    this._gpPrevB = true;
  }

  /** What the stoker's level screen says it is waiting for. */
  _stokerWaitText() {
    if (this._captainTouristPick) return 'The captain picked ' + this._captainTouristPick + '. Starting…';
    if (this._captainChoosingTourist) return 'The captain is choosing a place on the map…';
    return 'Waiting for captain...';
  }

  /** Stoker: the captain opened the Map Tourist places, or left them (or picked a place, or a level). */
  _setCaptainTourist(choosing, pick = null) {
    this._captainChoosingTourist = !!choosing;
    this._captainTouristPick = choosing ? pick : null;
    const container = document.getElementById('level-cards');
    if (container && choosing) container.querySelectorAll('.level-card').forEach((c) => c.classList.toggle('selected', c.dataset.levelId === 'tourist'));
    else if (container) { const t = container.querySelector('.level-card[data-level-id="tourist"]'); if (t) t.classList.remove('selected'); }
    const waitText = document.getElementById('level-wait-text');
    if (waitText && this._roomRole !== 'captain') waitText.textContent = this._stokerWaitText();
    // (on a phone the list runs under the fold: bring the card into view)
    if (choosing && container) { const t = container.querySelector('.level-card[data-level-id="tourist"]'); if (t && t.scrollIntoView) { try { t.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (_) {} } }
  }

  /** In an online room (hosting or joined): its level step lists what the room can ride. */
  _inOnlineRoom() {
    return !!(this.net && this._pendingMode === 'multiplayer' && this._roomRole);
  }

  /** Rebuild the room's level list in place, keeping the pick (the stoker's is the captain's). */
  _rebuildRoomLevelCards() {
    this._showRoomLevelsStep();
    if (this._roomRole !== 'captain' && this.selectedLevel) {
      const card = document.querySelector('#level-cards .level-card[data-level-id="' + this.selectedLevel.id + '"]');
      if (card) card.classList.add('selected');
    }
  }

  /**
   * Build multiplayer-path level cards. Thin wrapper around _buildLevelCardsShared().
   * @param {boolean} isClickable — true for captain, false for stoker
   */
  _buildRoomLevelCards(isClickable) {
    leaveWarp();   // #611: an online room rides on the real date (the partner's game is there)
    this._buildLevelCardsShared({
      container: document.getElementById('level-cards'),
      isClickable,
      mode: 'multiplayer',
      showTutorial: true, // Both captain and stoker see tutorial card
      startBtn: document.getElementById('btn-start-ride'),
      backBtn: document.getElementById('btn-back-level'),
      step: this.levelStep
    });
  }

  /**
   * Builds from before the room camera was removed (2026-11-20) wait for this message before
   * they stop expecting a partner video: without it their partner circle comes back mid-ride.
   */
  _sendNoCamera() {
    const user = this.auth && this.auth.isLoggedIn() && this.auth.getUser();
    this.net.sendProfile(RoomProtocol.cameraToggle(false, user && user.avatar));
  }

  /** Online room: leave level select, resetting its multiplayer bits. The
   *  captain goes back to the host step (partner still shown); the stoker's
   *  level screen is its room, so it stays there, waiting. */
  _levelsToRoom() {
    const startBtn = document.getElementById('btn-start-ride');
    const waitText = document.getElementById('level-wait-text');
    const prompt = document.getElementById('level-prompt');
    if (startBtn) startBtn.style.display = 'none';
    if (waitText) waitText.style.display = 'none';
    if (prompt) prompt.style.display = 'none';
    // Reset difficulty selector interactivity
    const diffSel = document.getElementById('difficulty-selector');
    if (diffSel) { diffSel.style.opacity = ''; diffSel.style.pointerEvents = ''; }
    if (this._roomRole === 'captain') {
      this._showStep(this.hostStep);
      this._refreshHostNext();
    } else {
      this._showRoomLevelsStep();
    }
  }

  /** The stoker backs out of the ride: leave the room for the role screen. */
  _leaveRoomAsStoker() {
    this._captainChoosingTourist = false;
    this._captainTouristPick = null;
    this._roomSession.leave();
    const waitText = document.getElementById('level-wait-text');
    if (waitText) waitText.style.display = 'none';
    this._showStep(this.roleStep);
  }

  /**
   * The host step's two CHOOSE LEVEL buttons and the stoker seat, from state:
   * Online is enabled once the partner on their own device is connected,
   * Local once a second controller sits in the stoker seat. Whichever side
   * has the stoker dims the other (Pete, 2026-10-23).
   */
  _refreshHostNext() {
    const step = this.hostStep;
    const onBtn = /** @type {any} */ (document.getElementById('btn-host-online-next'));
    const locBtn = /** @type {any} */ (document.getElementById('btn-host-local-next'));
    const back = document.getElementById('btn-back-role-host');
    if (!step || !onBtn || !locBtn) return;
    const online = !!(this.net && this.net.connected && this._roomRole === 'captain');
    const local = !online && !!(this._localSeatedOnHost && this._localP2InputManager);
    // Pete, 2026-11-09 · one controller seated, player bots earned: the Back seat picker; a bot there can ride
    const botOn = !online && !local && this._hostBotAvailable();
    const botRide = botOn && this._hostBotPicked();
    this._syncHostBotRow(botOn);
    onBtn.disabled = !online;
    locBtn.disabled = !(local || botRide);
    step.classList.toggle('host-online-on', online);
    step.classList.toggle('host-local-on', local);
    // (Pete, 2026-11-18: "Definitely need the experiences to match" — a phone's room offers the bot too)
    step.classList.toggle('host-bot-on', botOn);
    locBtn.textContent = botRide && !local ? 'RIDE WITH ' + BOTS[this._hostBot].name.toUpperCase() : 'CHOOSE LEVEL';
    const sto = /** @type {any} */ (document.getElementById('host-seat-stoker'));
    if (sto) {
      if (!sto._openHint) sto._openHint = sto.hint;
      if (online) Object.assign(sto, { who: this._roomPartnerName || 'Partner', dev: 'Online', state: 'joined', hint: this._roomSeatHint('Online', this._partnerLook, !!this._partnerDressing), ...this._partnerSeatPic() });
      else if (local) Object.assign(sto, { dev: '', state: 'joined', hint: '' }, this._seatWho(2, this._localP2NameBeforeAccount || this._localP2Name || 'Player 2'));
      else if (botRide) Object.assign(sto, { who: BOTS[this._hostBot].name, dev: 'Player bot', state: 'joined', hint: 'a robot goose; counts as your partner', pic: '', source: '' });
      else Object.assign(sto, { who: 'Waiting for partner…', dev: '', state: 'open', hint: sto._openHint || '', pic: '', source: '' });
      // P2 in the corner once someone sits there, like the captain's P1.
      sto.badge = online || local ? 'P2' : (botRide ? 'BOT' : '');
    }
    const cands = this._currentStep === step && this._detectLocalJoinCandidates ? (this._detectLocalJoinCandidates() || []) : [];
    this._renderHostSeats(cands);
    const status = document.getElementById('host-status');
    if (status && local) { status.textContent = 'Online room closed: riding on this screen'; status.className = 'conn-status'; }
    // #563: the "Scan to join" QR while the stoker seat is open, and the room
    // code button until the online room is open.
    this._syncHostJoinQr();
    const codeBtn = !isMobile && !this._hostRoomCode && !online && !local ? document.getElementById('btn-host-room-code') : null;
    const steamBtn = this._steamInviteOn() && !online && !local ? document.getElementById('btn-host-steam-invite') : null;
    const items = [...(botOn ? (this._hostBotButtons || []) : []), online && onBtn, (local || botRide) && locBtn, codeBtn, steamBtn, back].filter(Boolean);
    this._stepItems.set(step, items);
    this._stepCenterItems.set(step, items);
    this._stepDefaultFocus.set(step, 0);
    if (this._currentStep === step) this._applyStepSpatialFocus(step);
  }

  /**
   * #563 · the host step's one "Scan to join" QR (desktop / TV). Each phone
   * that scans it chooses: Control the TV (a phone seat on the shared pad
   * room, #562) or Play on this phone (the online partner: the RIDE TOGETHER
   * room opens only then, openRoomForPhone). Up while the partner seat is
   * free; the seats it offers close when it goes. Cheap to call often.
   */
  _syncHostJoinQr() {
    if (isMobile) return;
    const step = this.hostStep;
    if (!step) return;
    const online = !!(this.net && this.net.connected && this._roomRole === 'captain');
    const local = !online && !!(this._localSeatedOnHost && this._localP2InputManager);
    const on = this._currentStep === step && !online && !local;
    const pool = this.phonePool;
    if (this.padRoom) this.padRoom.allowPlay = on;
    // Only the offer this step made is withdrawn (versus has its own panel).
    // #848 · co-op is two riders: one phone seat for Player 2 (Player 1's phone pairs from the main menu)
    if (pool && on && !this._hostOffering) { this._hostOffering = true; pool.setOffering(true, { last: 2 }); }
    else if (pool && !on && this._hostOffering) { this._hostOffering = false; pool.setOffering(false); }
    const qr = /** @type {any} */ (document.getElementById('host-join-qr'));
    if (qr) {
      const link = on && pool ? (pool.joinLink({ play: true }) || '') : '';
      if (qr.value !== link) qr.value = link;
      const caption = !on ? ''
        : !link ? (pool && pool.joinedEntries().length && !pool.pending ? 'The partner seat has a phone: press OK on it' : 'Opening…')
        : this._hostRoomCode ? 'Scan with your phone, or type this code on another device:' : 'Scan with your phone';
      if (qr.caption !== caption) qr.caption = caption;
    }
    step.classList.toggle('host-join-off', !on);
    step.classList.toggle('host-room-open', !!this._hostRoomCode);
    const codeBtn = document.getElementById('btn-host-room-code');
    if (codeBtn) codeBtn.style.display = on && !this._hostRoomCode ? '' : 'none';
    const steamBtn = document.getElementById('btn-host-steam-invite');
    if (steamBtn) steamBtn.hidden = !(on && this._steamInviteOn());
  }

  // ── Steam Join Game / invites (#694 E5; js/steam-join.js) ─────────────
  // The Steam build only. While the captain's room has a free seat, Steam friends see Join
  // Game; the host step's "Invite a Steam friend" opens Steam's picker. A friend's join comes
  // back through the game (game.js _onSteamJoin: mid-ride it goes through the pause menu)
  // to offerSteamJoin / joinFromSteam here, which join it like a ?room= link.

  /** Start the Steam side (game.js, once its handler is wired). `onJoin` gets { code, friendName, via }. */
  startSteamJoin(onJoin) {
    if (this._steamJoin) return;
    this._steamJoin = new SteamJoin({
      steam: typeof window !== 'undefined' ? /** @type {any} */ (window).steam : null,
      // Join Game only while we're the captain of an open room with the partner seat free.
      roomState: () => ({
        code: this.net && this._hostRoomCode ? this._hostRoomCode : null,
        role: this._hostRoomCode ? 'captain' : this._roomRole,
        partner: !!(this.net && this.net.connected),
      }),
      onJoin,
      // Steam answered (it's running): the host step's Invite button can show.
      onReady: () => { this._syncHostJoinQr(); if (this._currentStep === this.hostStep) this._refreshHostNext(); },
    });
    this._steamJoin.start();
  }

  /** The host step offers "Invite a Steam friend" (the Steam build's bridge is there). */
  _steamInviteOn() {
    return !isMobile && !!(this._steamJoin && this._steamJoin.available);
  }

  /** "Invite a Steam friend": the room's code (opening the room first if needed), then Steam's picker. */
  async _inviteSteamFriend() {
    if (!this._steamInviteOn()) return;
    const room = this._hostRoomCode ? { code: this._hostRoomCode } : await this.openRoomForPhone();
    if (!room || !room.code) { showInfoToast('⚠️', 'The room didn\'t open', 'Try the invite again in a moment.'); return; }
    const ok = await this._steamJoin.invite(room.code);
    analytics.trackEvent('steam_invite', { code: room.code, ok: !!ok });
    if (!ok) showInfoToast('⚠️', 'Steam\'s invite window didn\'t open', `Your friend can type code ${room.code.slice(5)} instead.`);
  }

  /**
   * A Steam friend's room, heard in the menus: join it. Already in a room with a partner,
   * joining leaves them, so ask first (the steam-join sheet; JOIN is focused).
   * @param {{ code: string, friendName: string|null, via: string }} req
   */
  offerSteamJoin(req) {
    if (this.net && this.net.roomCode === req.code) return;   // already in that room
    const partnerHere = !!(this.net && this.net.connected) || !!this._localSeatedOnHost;
    const sheet = /** @type {any} */ (document.getElementById('steam-join-sheet'));
    if (!partnerHere || !sheet) { this.joinFromSteam(req); return; }
    if (!this._steamJoinSheetWired) {
      this._steamJoinSheetWired = true;
      sheet.attachFocus(this._stepFocus);
      document.getElementById('steam-join-cancel')?.addEventListener('click', () => { this._steamJoinPending = null; sheet.close(); });
      document.getElementById('steam-join-confirm')?.addEventListener('click', () => {
        const r = this._steamJoinPending;
        this._steamJoinPending = null;
        sheet.close();
        if (r) this.joinFromSteam(r);
      });
    }
    this._steamJoinPending = req;
    const who = req.friendName || 'your friend';
    const partner = this.net && this.net.connected ? (this._roomPartnerName || 'your partner') : 'Player 2';
    const text = document.getElementById('steam-join-text');
    if (text) text.textContent = `Join ${who}'s room ${req.code.slice(5)}? You'll leave ${partner}.`;
    sheet.show();
  }

  /**
   * Join a Steam friend's room: whatever room this screen is in is left, then the join step
   * joins `code` the way a ?room= link does (every #694 wait and drop message applies).
   * @param {{ code: string, friendName: string|null, via: string }} req
   */
  joinFromSteam(req) {
    const code = req && req.code;
    if (!code) return;
    if (this.net && this.net.roomCode === code && this.net.connected) return;
    if (this._tapOverlay) this._dismissTapOverlay();
    this._roomSession.leave();
    if (this._localSeatedOnHost) this._leaveLocalP2('joining a Steam friend');
    this._hostRoomCode = null;
    this._showStep(this.joinStep);
    const input = /** @type {any} */ (document.getElementById('room-code-input'));
    if (input) input.value = code.slice(-4);
    this._lastFailedCode = code;
    this._joinRoom(code);
    showInfoToast('🚲', req.friendName ? `Joining ${req.friendName}'s ride` : 'Joining your friend\'s ride', `Room ${code.slice(5)}`);
    analytics.trackEvent('steam_join', { code, via: req.via || 'steam' });
  }

  /**
   * #563 · a phone on the host step's QR chose "Play on this phone": open the
   * RIDE TOGETHER room now (or reuse the one already open) and hand back its
   * code and join link. Null when that isn't on offer any more (another
   * screen, the partner seat taken) or the room didn't open in time.
   * @returns {Promise<{code: string, url: string}|null>}
   */
  async openRoomForPhone() {
    const allowed = () => !isMobile && this._currentStep === this.hostStep
      && !(this.net && this.net.connected) && !this._localSeatedOnHost;
    if (!allowed()) return null;
    if (!this._hostRoomCode && !this.net) this._createRoom();
    for (const t0 = Date.now(); !this._hostRoomCode && Date.now() - t0 < 15000;) {
      await new Promise((r) => setTimeout(r, 150));
      if (!allowed() || !this.net) return null;
    }
    const code = this._hostRoomCode;
    return code ? { code, url: joinUrl(code) } : null;
  }

  _handleRoomMessage(profile) {
    // #694 F: anything from the partner means they're there; the ping says their build sends them.
    if (profile) this._partnerIdle.heard(profile.type === ROOM_MSG.ACTIVITY);
    if (profile && profile.type === ROOM_MSG.ACTIVITY) { this._tickRoomActivity(); return; }
    if (!profile || !profile.type) {
      // Profile message (avatar, name, achievements)
      if (profile) this._setPartnerPerson(partnerPersonFromProfile(profile));   // #708
      if (profile && profile.name) {
        this._setRoomSeat('partner', { who: profile.name, state: 'joined' });
        // Save partner name for recent rooms display
        if (this.net && this.net.roomCode && this._roomRole) {
          this._roomStore.save(this.net.roomCode, this._roomRole, profile.name);
        }
      }
      // The partner's picture, for their circle and their player card
      if (profile && profile.avatar) {
        this._partnerAvatarUrl = this._avatarCache.get(profile.avatar) || profile.avatar;
      }
      // The partner's achievements, for their player card
      if (profile && profile.achievements) {
        this._partnerAchievements = profile.achievements;
        this._renderRoomPlayers();
      }
      if (profile) this._notePartnerRoom(profile);   // PR #397 M1
      if (profile && profile.look) this._setPartnerLook(profile.look);   // #672
      // #672: both sides send their profile as their room opens, and one that opens first can send
      // before the other listens (the stoker then showed "Partner" and no look). The first profile
      // heard from the partner is answered once with this side's own.
      if (profile && !this._partnerProfileSeen) { this._partnerProfileSeen = true; this._sendRoomProfile(); }
      if (profile && typeof profile.dressing === 'boolean') this._setPartnerDressing(profile.dressing);
      return;
    }

    if (profile.type === ROOM_MSG.DRESSING) {
      this._setPartnerDressing(!!profile.open);   // #672
    } else if (profile.type === ROOM_MSG.ROOM_MOVED) {
      this._followRoomMove(profile.code);   // #667 · the partner hosts now: follow to the new code
    } else if (profile.type === ROOM_MSG.BIKE_SYNC) {
      // The captain's bike: the stoker's room row shows it and the ride rides it (Pete, 2026-11-09)
      this._roomBikeKey = typeof profile.presetKey === 'string' && this._presetKeys.includes(profile.presetKey) ? profile.presetKey : null;
      this._syncRoomBikeRows();
    } else if (profile.type === ROOM_MSG.TOURIST_CHOOSING) {
      this._setCaptainTourist(!!profile.open);
    } else if (profile.type === ROOM_MSG.LEVEL_SYNC) {
      // Stoker: highlight captain's level selection
      if (this._captainChoosingTourist) this._setCaptainTourist(false);   // (a level, not the map)
      const picked = LEVELS.find(l => l.id === profile.levelId);
      // PR #397 m17: a level (or a Today's Road) this side's edition does not
      // offer is refused — the captain hears why, this side stays on the list.
      const verdict = levelSyncVerdict(this.roomRules(), picked, profile);   // #666: the host's edition sets the room
      if (!verdict.ok) {
        this._refusedLevelId = profile.levelId;
        this._refusedReason = verdict.reason;
        if (this.net && this.net.connected) this.net.sendProfile(RoomProtocol.levelRefused(profile.levelId, verdict.reason));
        return;
      }
      this._refusedLevelId = null;
      // C-2: for Today's Road, take the captain's key and seed rather than
      // reading this device's clock — otherwise a stoker on the far side of
      // the 09:00 UTC rollover would ride a different road with the same name.
      this.selectedLevel = picked && picked.isDaily
        ? resolveDailyLevel(picked, { key: profile.key || dailyKey(), seed: typeof profile.seed === 'number' ? profile.seed : dailySeed() })
        : (picked || this.selectedLevel);
      // Track if captain selected tutorial — stoker needs _forceWizard too
      this._forceWizard = (profile.levelId === 'tutorial');
      const container = document.getElementById('level-cards');
      container.querySelectorAll('.level-card').forEach(c => {
        c.classList.toggle('selected', c.dataset.levelId === profile.levelId);
      });
      // Update difficulty selector (disable harder options for tutorial)
      this._updateDifficultyVisibility(profile.levelId);
      // PR #397 M1: the captain's effective difficulty wins over the one this
      // side would force (e.g. a full stoker on a demo captain's road).
      if (typeof profile.difficulty === 'string' && profile.difficulty) this._adoptDifficulty(profile.difficulty);
    } else if (profile.type === ROOM_MSG.CAMERA_TOGGLE) {
      // An older build's camera on/off: there is no room camera any more, nothing to do.
    } else if (profile.type === ROOM_MSG.DIFFICULTY_SYNC) {
      // Stoker: update difficulty selection to match captain's choice
      this._adoptDifficulty(profile.difficulty);
    } else if (profile.type === ROOM_MSG.LEVEL_REFUSED) {
      // PR #397 m17 · Captain: the stoker's edition can't ride that level.
      this._onLevelRefused(profile);
    } else if (profile.type === ROOM_MSG.BACK_TO_ROOM) {
      // #167 · Stoker: the captain went back from level select; follow them.
      if (this._currentStep === this.levelStep) this._levelsToRoom();
    } else if (profile.type === ROOM_MSG.PLAY_GAME) {
      // Stoker: captain pressed CHOOSE LEVEL. A new stoker is already on level
      // select; this re-syncs it (and moves an older build off its room step).
      this._showRoomLevelsStep();
    } else if (profile.type === ROOM_MSG.TOURIST_PLAN) {
      // The plan is the captain's to send: a captain takes none from its stoker.
      if (this._roomRole === 'captain') return;
      // Its words come from the partner's copy of the game: plain, short text only (js/remote-safe.js).
      profile = { ...profile, from: cleanPlace(profile.from), to: cleanPlace(profile.to),
        title: typeof profile.title === 'string' ? cleanText(profile.title, 80) : undefined };
      // #400 · Stoker: the captain planned a Tourist route. Rebuild the same
      // plan from the two end points (pure, deterministic); held until the
      // flagged START_RIDE that follows.
      // A null `to` is an open-world ride around `from` (#400).
      this._stokerTouristPlan = !isValidPoint(profile.from) ? null
        : isValidPoint(profile.to) ? planRoute(profile.from, profile.to)
        : profile.to == null ? planExplore(profile.from) : null;
      // PR #397 m16: the captain's anchor height, when it sent one.
      if (this._stokerTouristPlan && profile.anchor && Number.isFinite(profile.anchor.height)) {
        this._stokerTouristPlan.anchor = { height: profile.anchor.height, anchored: !!profile.anchor.anchored };
      }
      // a long ride's far end (after its skip), and the kind of ride (a scenic one words its finish differently)
      if (this._stokerTouristPlan && profile.style === 'illustrated' && typeof profile.city === 'string' && /^[a-z0-9-]{1,32}$/.test(profile.city)) {
        this._stokerTouristPlan.style = 'illustrated';   // #913: the same illustrated city as the captain
        this._stokerTouristPlan.city = profile.city;
      }
      if (this._stokerTouristPlan && profile.toAnchor && Number.isFinite(profile.toAnchor.height)) {
        this._stokerTouristPlan.toAnchor = { height: profile.toAnchor.height, anchored: !!profile.toAnchor.anchored };
      }
      if (this._stokerTouristPlan) {
        const p = this._stokerTouristPlan;
        const where = (profile.kind === 'scenic' && typeof profile.title === 'string' && profile.title) ? profile.title.slice(0, 80)
          : (p.to ? shortPlace(p.to.label) : shortPlace(p.from && p.from.label));
        this._setCaptainTourist(true, where || 'a place');
      }
      if (this._stokerTouristPlan && (profile.kind === 'scenic' || profile.kind === 'yours')) {
        this._stokerTouristPlan.kind = profile.kind;
        if (profile.kind === 'scenic' && typeof profile.title === 'string' && profile.title) {
          this._stokerTouristPlan.title = profile.title.slice(0, 80);
          this._stokerTouristPlan.headline = this._stokerTouristPlan.to
            ? profile.title.slice(0, 80) + ' · ' + formatDistance(this._stokerTouristPlan.route.ridableM) : profile.title.slice(0, 80);
        }
      }
    } else if (profile.type === ROOM_MSG.START_RIDE) {
      // PR #397 m17: never ride a level this edition refused — stay on the list
      // and say so again (an old captain ignores it and rides alone).
      if (this._refusedLevelId && !profile.tourist) {
        if (this.net && this.net.connected) this.net.sendProfile(RoomProtocol.levelRefused(this._refusedLevelId, this._refusedReason));
        return;
      }
      // #400: a Tourist ride carries its route; any other ride clears it.
      // A flagged start without a usable route still goes to the barrier (as
      // a plan that cannot load), so the pair returns to the room together.
      this._roomTouristPlan = profile.tourist ? (this._stokerTouristPlan || { unusable: true }) : null;
      this._stokerTouristPlan = null;
      this._captainChoosingTourist = false;   // (back from the ride, the list waits for the next pick)
      this._captainTouristPick = null;
      // Stoker: captain started the ride. Take the captain's placement salt and
      // world seed — they are authoritative for what the road contains (B-4).
      this._placementSalt = profile.placementSalt || 0;
      if (typeof profile.worldSeed === 'number' && this.selectedLevel) {
        this.selectedLevel = { ...this.selectedLevel, seed: profile.worldSeed };
      }
      // #623: ride the captain's difficulty, whatever this screen last had.
      if (typeof profile.difficulty === 'string' && profile.difficulty) this._adoptDifficulty(profile.difficulty);
      this._transitionToGame();
    }
  }

  /**
   * #672 · the partner's goose look arrived (their room or ride profile): kept here so the room
   * screen shows it and the next ride starts with it; the game's bike follows (onPartnerLook).
   * @param {any} wire
   */
  _setPartnerLook(wire) {
    const look = lookFromWire(wire);
    if (!look) return;
    const key = JSON.stringify(look);
    if (key === this._partnerLookKey) return;
    this._partnerLook = look;
    this._partnerLookKey = key;
    if (this.onPartnerLook) { try { this.onPartnerLook(look); } catch (e) {} }
    if (this._roomRole === 'captain' && this._currentStep === this.hostStep) this._refreshHostNext();
  }

  /** #672 · a new room (or none): no partner look, not dressing, no profile heard yet. */
  _resetPartnerLook() {
    this._partnerLook = null;
    this._partnerLookKey = '';
    this._partnerDressing = false;
    this._partnerProfileSeen = false;
    this._partnerPerson = null;   // #708
    this._partnerPersonKey = '';
  }

  /**
   * #708 · the partner's picture + Discord/Steam badge for their seat (null: the name alone).
   * @param {{ name: string, pic: string, source: string }|null} person
   */
  _setPartnerPerson(person) {
    const key = person ? [person.name, person.pic, person.source].join(',') : '';
    if (key === (this._partnerPersonKey || '')) return;
    this._partnerPerson = person;
    this._partnerPersonKey = key;
    // The seats redraw from their keys (room bar, host seat, controller strip).
    this._levelRoomKey = null;
    this._hostSeatsKey = null;
    this._syncLevelRoomBar();
    if (this._roomRole === 'captain' && this._currentStep === this.hostStep) this._refreshHostNext();
  }

  /** #708 · the partner's seat fields: { pic, source } from their room profile, or blank. */
  _partnerSeatPic() {
    const p = this._partnerPerson;
    return p ? { pic: (p.pic && this._avatarCache.get(p.pic)) || p.pic, source: p.source } : { pic: '', source: '' };
  }

  /** #672 · the partner's Wardrobe opened or closed. @param {boolean} open */
  _setPartnerDressing(open) {
    if (!!this._partnerDressing === open) return;
    this._partnerDressing = open;
    if (this._roomRole === 'captain' && this._currentStep === this.hostStep) this._refreshHostNext();
  }

  /** #672 · tell the partner my Wardrobe opened / closed (no-op outside an online room). */
  _sendDressing(open) {
    if (!this.net || !this.net.connected || !this._roomRole) return;
    try { this.net.sendProfile(RoomProtocol.dressing(open)); } catch (e) {}
  }

  /** Stoker: show and keep the captain's difficulty. */
  _adoptDifficulty(difficulty) {
    this.selectedDifficulty = difficulty;
    document.querySelectorAll('.difficulty-btn').forEach(b => b.classList.remove('selected'));
    document.querySelectorAll('.difficulty-btn[data-difficulty="' + difficulty + '"]')
      .forEach(b => b.classList.add('selected'));
  }

  /**
   * PR #397 M1 · the partner's { edition, caps } arrived (in its untyped room
   * profile). The room's rules may have changed: a captain on the level list
   * rebuilds it (and re-syncs the selection) so both sides ride the same road.
   */
  _notePartnerRoom(profile) {
    const next = partnerFromProfile(profile);
    const prev = this._partnerRoom || null;
    this._partnerRoom = next;
    const same = prev && prev.edition === next.edition &&
      JSON.stringify(prev.caps) === JSON.stringify(next.caps);
    if (same) return;
    if (this._pendingMode === 'multiplayer' && this._currentStep === this.levelStep) {
      this._buildRoomLevelCards(this._roomRole === 'captain');
    }
  }

  /** PR #397 m17 · Captain: the stoker refused the level; stay on the list. */
  _onLevelRefused(profile) {
    if (this._roomRole !== 'captain') return;
    this._lastLevelRefused = profile.levelId || '';   // read by smoke:tourist
    if (profile.reason === 'demo') {
      showInfoToast('🔒', 'Your partner is on the demo',
        'They can ride the Tutorial, Grandma’s House and the Daily Ride with you.');
    } else {
      showInfoToast('🔒', 'Your partner can’t ride that one', 'Pick another level to ride together.');
    }
    const startBtn = document.getElementById('btn-start-ride');
    if (startBtn && this._pendingMode === 'multiplayer') startBtn.disabled = true;
    document.querySelectorAll('#level-cards .level-card.selected').forEach(c => c.classList.remove('selected'));
  }

  _sendRoomProfile() {
    if (!this.net || !this.net.connected) return;
    const profile = { achievements: this._achievements.getEarned() };
    const user = this.auth && this.auth.isLoggedIn() ? this.auth.getUser() : null;
    if (user) {
      if (user.avatar) profile.avatar = user.avatar;
      if (user.name) profile.name = user.name;
    }
    // Anonymous players (joined via invite without signing in) have no name —
    // give the partner a friendly label instead of a blank. (Issue #312)
    if (!profile.name) profile.name = GUEST_NAME;
    // #708 · the partner shows my seat's own picture + badge (Steam first in the Steam app);
    // an older build reads `avatar`, so it gets the same picture.
    const me = user ? personToWire(this.seatPerson(1)) : null;
    if (me) { profile.person = me; if (me.pic) profile.avatar = me.pic; }
    Object.assign(profile, this.roomProfileFields());   // PR #397 M1: { edition, caps }
    profile.look = lookToWire(getP1Look());   // #672: my goose, for the partner's room screen
    profile.dressing = !!this._room;          // #672: a resent profile restores the "dressing…" tag
    this.net.sendProfile(profile);
  }

  _transitionToGame() {
    // #672: the captain started while this side was still dressing; every pick is already saved.
    if (this._room) this._room.close('ride');
    // Detect input method before hiding lobby
    this._detectAndSetInputMethod();
    // Hide lobby
    this._hideLobby();
    // Fire multiplayer ready
    this.onMultiplayerReady(this.net, this._roomRole);
  }

  // ============================================================
  // LOCAL MULTIPLAYER — JOIN RIDE on host page (same-screen co-op)
  // ============================================================

  /**
   * Start the RAF loop that watches for a second input source while the
   * captain is on the host room-code page. Each frame we detect whether
   * a P2 path exists (second gamepad, or keyboard when P1 is on a gamepad)
   * and show/hide the two JOIN RIDE buttons independently — one per P2
   * device option, with the gamepad button labeled with the pad's name.
   * Also polls the unclaimed gamepad's A button so P2 can fire JOIN RIDE
   * with their own controller.
   */
  _startLocalJoinMonitor() {
    if (isMobile) return; // Local MP is desktop-only.
    const btnGp = document.getElementById('btn-local-join-gp');
    const btnKb = document.getElementById('btn-local-join-kb');
    const btnConnect = document.getElementById('btn-local-connect-hid');
    const gpNameEl = document.getElementById('btn-local-join-gp-name');
    const gpHintEl = document.getElementById('btn-local-join-gp-hint');
    const joinSection = document.getElementById('local-join-section');
    const detectedEl = document.getElementById('local-join-detected');
    const capLabel = document.getElementById('local-join-captain-label');
    const capNameEl = document.getElementById('local-join-captain-name');
    const hint = document.getElementById('host-local-hint');
    if (!btnGp || !btnKb) return;
    this._localP2APrev = false;
    this._localP2AnyPrev = false;
    this._localP2FlashTimer = null;
    // Re-render on entry rather than trusting the cached key from last time:
    // the buttons' visibility is DOM state that survives leaving the page.
    this._localLastJoinState = null;

    // Briefly flash btnGp's border so the second player gets visual
    // confirmation that the system sees their button press. Covers the
    // "which controller is P2?" UX ask from #204.
    const flashP2Button = () => {
      btnGp.classList.remove('p2-flash');
      // Force a reflow so the animation re-runs if it was already playing.
      void btnGp.offsetWidth;
      btnGp.classList.add('p2-flash');
      if (this._localP2FlashTimer) clearTimeout(this._localP2FlashTimer);
      this._localP2FlashTimer = setTimeout(() => {
        btnGp.classList.remove('p2-flash');
        this._localP2FlashTimer = null;
      }, 500);
    };

    // Seed HID cache immediately on monitor start
    if (navigator.hid) {
      navigator.hid.getDevices().then(devices => {
        this._cachedHIDDevices = devices;
        this._hidCacheTime = performance.now();
      }).catch(() => {});
    }

    const tick = () => {
      if (this._currentStep !== this.hostStep) {
        this._localJoinMonitorRAF = null;
        return;
      }
      // Refresh HID device cache every 2 seconds
      if (navigator.hid && performance.now() - this._hidCacheTime > 2000) {
        this._hidCacheTime = performance.now();
        navigator.hid.getDevices().then(devices => {
          this._cachedHIDDevices = devices;
        }).catch(() => {});
      }
      const state = this._detectLocalP2State();
      // Every CONNECTED controller that could be Player 2 (same detector as
      // versus; owner = Player 1). One JOIN button each; any button on that
      // pad joins. The single legacy button only shows when this list is empty.
      const candidates = this._detectLocalJoinCandidates();
      this._renderLocalJoinCandidates(candidates);
      this._renderHostSeats(candidates);
      this._pollSeatedP2Wardrobe();
      // #578 · a seated local Player 2 presses B on their own pad to get up.
      // Primed true on the seat's first frame so the press that joined (if it
      // was B) doesn't unseat them straight away. #548: while the Dressing Room
      // is open their B belongs to their card (and the close re-primes this).
      if (this._room) {
        this._localP2PrevB = true;
      } else if (this._localSeatedOnHost && this._localP2Type === 'gamepad' && this._localP2InputManager) {
        const im = this._localP2InputManager;
        if (typeof im.pollGamepad === 'function') im.pollGamepad();
        const p2gp = im.getGamepadState ? im.getGamepadState() : null;
        const bIdx = im._gpSwapAB ? 0 : 1;
        const bDown = !!(p2gp && p2gp.buttons && p2gp.buttons[bIdx] && p2gp.buttons[bIdx].pressed);
        const prevB = this._localP2PrevB === undefined ? true : this._localP2PrevB;
        this._localP2PrevB = bDown;
        if (bDown && !prevB) {
          this._localP2PrevB = undefined;
          // Remember which controller stood up: no press joins until it has let
          // go of every button. The B is still down, and the manager can hand
          // the same body straight back on a new slot; with only a flag, one
          // frame polling another pad cleared it and the held B re-seated the
          // player ("press B twice to stand up", TV playtest 2026-11-06).
          this._standUpHold = { device: (im._slot && im._slot.hidDevice) || null, gpIndex: im._slot ? im._slot.gamepadIndex : null, at: performance.now() };
          this._leaveLocalP2('stood up (B)');
          // The B is still down: no pad joins again until it lets go.
          this._localP2APrev = true;
          for (const k of this._versusPrevButtons.keys()) if (k.startsWith('local:')) this._versusPrevButtons.set(k, { any: true });
          this._refreshHostNext();
          this._localJoinMonitorRAF = requestAnimationFrame(tick);
          return;
        }
      } else {
        this._localP2PrevB = undefined;
      }
      // The stoker seat is taken (online partner, or a local Player 2): presses don't join.
      // Nor while the controller that just stood up still holds a button.
      const standingUp = this._standUpStillHeld();
      const seatOpen = !(this.net && this.net.connected) && !this._localSeatedOnHost && !standingUp;
      for (const c of candidates) {
        const gp = c.pollGp;
        if (!gp || !gp.buttons) continue;
        const key = 'local:' + c.key;
        const prev = this._versusPrevButtons.get(key) || { any: true };
        let any = false;
        for (let i = 0; i < gp.buttons.length; i++) if (gp.buttons[i] && gp.buttons[i].pressed) { any = true; break; }
        // Any button joins except B (stand up). Edge on "any" so a held B
        // followed by A still needs a fresh press.
        const joins = isJoinPress(gp, this._padSwapsAB(gp, c.name));
        if (seatOpen && joins && !prev.any) {
          this._versusPrevButtons.set(key, { any });
          this._diag(`[local] join press on ${c.name} (${c.kind})`, 'join-press');
          this._onLocalJoinClick('gamepad', c.gpIndex ?? null, c.device || null, { slotId: c.slotId, name: c.name, phone: c.entry });
          // Desktop/TV: still on this step with Player 2 seated; keep watching.
          if (this._currentStep === this.hostStep) this._localJoinMonitorRAF = requestAnimationFrame(tick);
          return;
        }
        this._versusPrevButtons.set(key, { any });
      }
      const listed = candidates.length > 0;

      // Dirty-check the visible state before touching the DOM (avoids layout
      // churn every frame when nothing has changed).
      // No second pad visible yet, but WebHID could still pair one — offer it.
      // This is the state a Steam-launched session lands in with a Puck + a
      // DualSense: only one of them has ever been granted.
      // Offer pairing unless Player 2 is ALREADY on a live WebHID pad. Gating
      // it on "no pad found" or "the pad looks dead" made the one route that
      // works in the awkward cases appear only after a timeout, or not at all
      // — you cannot find a button that is conditional on the diagnosis being
      // right. A Gamepad-API pad is never the finished article anyway: gyro
      // steering needs WebHID, so pairing is a real upgrade even when the
      // buttons do work.
      const p2OnWebHid = !!(state.hidLive && state.hidLive.streaming);
      const canPairHid = !!navigator.hid && !p2OnWebHid && !navigator.userAgent.includes('Electron');   // browser-only fallback
      const stateKey = `${state.hasGamepad}|${state.hasKeyboard}|${state.gpIndex}|${!!state.hidDevice}|${state.slotId || ''}|${state.gpName}|${state.p1GpName}|${!!state.hintVisible}|${canPairHid}|${!!state.gpSilent}`;
      if (stateKey !== this._localLastJoinState) {
        this._localLastJoinState = stateKey;
        // Show/hide the entire join section based on whether any P2 path exists
        if (joinSection) {
          joinSection.style.display = (state.available || canPairHid) ? '' : 'none';
        }
        if (btnConnect) btnConnect.style.display = canPairHid ? '' : 'none';
        btnGp.style.display = (state.hasGamepad && !listed) ? '' : 'none';
        btnKb.style.display = state.hasKeyboard ? '' : 'none';
        if (state.hasGamepad && gpNameEl) {
          gpNameEl.textContent = state.gpName || 'CONTROLLER';
        }
        // Controller-specific action button hint. A pad that is paired but has
        // never sent a report can't answer a button press, so say that instead
        // of telling the player to press something that cannot work.
        if (state.hasGamepad && gpHintEl) {
          const actionBtn = this._getActionButtonLabel(state.gpRawId);
          const silent = state.gpSilent || (state.hidLive && !state.hidLive.streaming);
          if (silent) {
            gpHintEl.innerHTML = 'No input from this controller yet — click here to join';
          } else {
            gpHintEl.innerHTML = 'Press <strong>' + actionBtn + '</strong> (or any button) to join, or click here';
          }
        }

        // One line per state change, into tandemonium-diag.log: which source
        // found the pad and whether it is actually sending.
        const live = state.hidLive;
        this._diag('[local] P2 candidate: ' + (state.hasGamepad
          ? `${state.gpName} via ${state.via || 'gamepad-api'} gpIndex=${state.gpIndex}` +
            ` slot=${state.slotId || '-'}` +
            (live ? ` streaming=${live.streaming} everPressed=${live.everPressed} lastReport=${live.msSinceReport ?? 'never'}ms` : ' (no hid entry)')
          : `none (keyboard=${state.hasKeyboard}, p1=${state.p1GpName || '-'})`) +
          ` | silent=${!!state.gpSilent} pairButton=${canPairHid ? 'shown' : 'hidden'}`, 'candidate');
        // "2nd controller detected!" label
        if (detectedEl) {
          detectedEl.style.display = state.hasGamepad ? '' : 'none';
        }
        // Captain label: show whenever at least one P2 path is available,
        // so the user can verify which physical controller is captain vs
        // which one will be P2.
        if (capLabel && capNameEl) {
          if (state.available && (state.p1GpName || state.hasKeyboard)) {
            capNameEl.textContent = state.p1GpName || 'KEYBOARD';
          }
        }
        if (hint) {
          // Hint only appears when neither button is visible AND local MP
          // is blocked (e.g. captain on keyboard, no gamepad attached).
          hint.style.display = (!state.hasGamepad && !state.hasKeyboard && state.hintVisible) ? '' : 'none';
        }
      }

      // Poll the unclaimed gamepad's buttons so P2 can fire the 🎮 button
      // with their own controller (not P1's — which is still driving menu
      // navigation). No analogous poll for the ⌨️ button: browsers already
      // fire click on Enter/Space when it's focused.
      //
      // Two separate checks on the unclaimed pad:
      //   1. A button (index 0) → commits to JOIN RIDE
      //   2. Any button at all → triggers a brief visual flash on btnGp
      //      so the second player gets confirmation their controller is
      //      seen as P2 before they commit
      // Source the pad to poll: real Gamepad API entry when the browser
      // sees one, else the ControllerManager's P2 slot synthetic
      // (populated from HID reports for BT-silent DualSense).
      let gp = null;
      if (state.hasGamepad) {
        const pads = navigator.getGamepads ? navigator.getGamepads() : [];
        if (state.gpIndex !== null) {
          gp = pads[state.gpIndex] || null;
        }
        // Found in a manager seat: read that seat (HID synthetic or its pad).
        if (!gp && state.slotId && this.controllerManager) {
          const seat = slotIn(this.controllerManager, state.slotId);
          gp = (seat && (seat.effectiveGamepad(pads) || seat.synthetic)) || null;
        }
        // Found over WebHID: read THAT device's own synthetic, populated from
        // its parsed reports even before any slot claims it. Match by identity
        // first, then by vid:pid — navigator.hid.getDevices() can hand back a
        // different handle object for the same physical device.
        if (!gp && state.hidDevice && this.controllerManager) {
          const want = state.hidDevice;
          let entry = this.controllerManager.hidEntryWithoutPlayerControllerSlot(want);
          if (!entry) {
            for (const e of this.controllerManager.hidEntriesWithoutPlayerControllerSlot()) {
              if (e.device.vendorId === want.vendorId && e.device.productId === want.productId) { entry = e; break; }
            }
          }
          gp = entry ? entry.synthetic : null;
        }
        // Last resort: the P2 slot's synthetic. Deliberately AFTER the detected
        // device — P2 can be holding a different controller entirely, and
        // reading it here would poll the wrong pad forever.
        if (!gp && this.controllerManager) {
          gp = slotIn(this.controllerManager, 'P2')?.synthetic || null;
        }
      }
      if (gp) {
          // Any-button flash (includes A, so flashing fires before the
          // commit action but that's fine — commit still happens).
          let anyPressed = false;
          if (gp.buttons) {
            for (let i = 0; i < gp.buttons.length; i++) {
              if (gp.buttons[i] && gp.buttons[i].pressed) { anyPressed = true; break; }
            }
          }
          if (anyPressed && !this._localP2AnyPrev) {
            flashP2Button();
            console.log('P2 button press detected on slot', state.gpIndex);
          }
          this._localP2AnyPrev = anyPressed;

          // Commit on any button but B. ✕ is index 0 only under Chromium's
          // standard mapping; a pad it doesn't recognise reports raw HID
          // order, where ✕ can be index 1, so there any button joins. On a
          // standard pad B is "stand up" and never seats (isJoinPress).
          const aPressed = isJoinPress(gp, this._padSwapsAB(gp, state.gpName));
          if (aPressed) {
            const pressed = [];
            for (let i = 0; i < gp.buttons.length; i++) if (gp.buttons[i] && gp.buttons[i].pressed) pressed.push(i);
            this._diag(`[local] P2 poll: pressed=[${pressed.join(',')}] mapping=${gp.mapping || '(non-standard)'} → joining`, 'poll');
          }
          if (aPressed && !this._localP2APrev && !standingUp) {
            console.log('P2 action button pressed — joining as gamepad', state.gpIndex, state.slotId || '');
            this._localP2APrev = true;
            this._onLocalJoinClick('gamepad', state.gpIndex, state.hidDevice || null,
              { slotId: state.slotId });
            // #578: desktop/TV stays on this step with Player 2 seated; keep
            // watching (their B stands them up). This path used to stop the loop.
            if (this._currentStep === this.hostStep) this._localJoinMonitorRAF = requestAnimationFrame(tick);
            return;
          }
          if (!anyPressed) this._localP2APrev = false;
      }

      this._localJoinMonitorRAF = requestAnimationFrame(tick);
    };
    this._localJoinMonitorRAF = requestAnimationFrame(tick);
  }

  /**
   * Does this pad report Nintendo-order A/B (the Cyclone quirk)? Looked up by
   * its Gamepad id, else its display name, the way InputManager sets _gpSwapAB.
   * @param {{ id?: string }|null|undefined} gp @param {string} [name]
   */
  _padSwapsAB(gp, name) {
    const key = (gp && gp.id) || name || '';
    return !!(key && ControllerRegistry.getGamepadQuirks(key).swapAB);
  }

  /**
   * Is the controller that just stood up (B) still holding any button? Read
   * from wherever it is now: a slot that holds its HID device or pad, the
   * pool, or the Gamepad API. Clears once it reads released (or after 3 s, so
   * a missed release can never lock joining).
   */
  _standUpStillHeld() {
    const hold = this._standUpHold;
    if (!hold) return false;
    if (performance.now() - hold.at > 3000) { this._standUpHold = null; return false; }
    const down = (gp) => !!(gp && gp.buttons && gp.buttons.some((b) => b && b.pressed));
    const m = this.controllerManager;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let held = false;
    if (hold.device && m) {
      // The controller itself, in a slot or not: its WebHID source's own buttons.
      for (const s of m.playerControllerSlots) if (s.hidDevice === hold.device && down(s.synthetic)) held = true;
      for (const u of m.controllers()) if (u.entry && u.entry.device === hold.device && down(u.entry.synthetic)) held = true;
    }
    if (hold.gpIndex != null && down(pads[hold.gpIndex])) held = true;
    if (!held) this._standUpHold = null;
    return held;
  }

  _stopLocalJoinMonitor() {
    if (this._room) this._room.close('left');
    if (this._localJoinMonitorRAF !== null) {
      cancelAnimationFrame(this._localJoinMonitorRAF);
      this._localJoinMonitorRAF = null;
    }
    if (this._localP2FlashTimer) {
      clearTimeout(this._localP2FlashTimer);
      this._localP2FlashTimer = null;
    }
    const btnGp = document.getElementById('btn-local-join-gp');
    if (btnGp) btnGp.classList.remove('p2-flash');
    this._localLastJoinState = null;
    this._localP2APrev = false;
    this._localP2AnyPrev = false;
  }

  /**
   * Determine whether a P2 input path exists right now, and what to label the
   * gamepad button with when one is available.
   * @returns {{available: boolean, hasGamepad: boolean, hasKeyboard: boolean, gpIndex: number|null, gpName: string|null, p1GpName?: string|null, hintVisible?: boolean}}
   */
  _detectLocalP2State() {
    // Force P1 to claim a gamepad slot if it hasn't already, before we
    // compute what's "unclaimed" for P2. Without this, if two gamepads
    // were plugged in before launch (so neither triggered a
    // gamepadconnected event) and the user clicks JOIN RIDE inside the
    // ~1 second desktop gamepad poll window, this.input.gamepadIndex is
    // still null — and the "first unclaimed" loop below picks slot 0 as
    // P2. Then P1's pollGamepad later claims slot 0 too, and both
    // InputManagers read the same physical controller while the second
    // gamepad is completely ignored. Calling pollGamepad() synchronously
    // runs P1's "first available" fallback so p1GpIndex is populated
    // before the comparison. See #204 for the full repro.
    const gamepads = (navigator.getGamepads ? navigator.getGamepads() : []) || [];
    // Force P1 to claim a gamepad slot if it hasn't already. Without this,
    // the "first unclaimed" loop below would pick slot 0 as P2 on the
    // frame the user arrives at the host page (ControllerManager only
    // auto-claims on user input), and pressing A on what the UI labels
    // "P2" would end up claiming P1 instead. See #204 repro.
    // #908 · never while a phone controller holds place P1 (bindIn refuses a taken place too).
    // Lab #196 · never while the host prompt is up: taking Player 1 then is explicit (A / ✕).
    if (this.input && this.input.gamepadIndex === null && !this.input.phoneSlot && this.controllerManager && !this.controllerManager.hostPrompt) {
      bindFirstAvailableGamepadIn(this.controllerManager, 'P1', gamepads);
    }

    // ControllerManager owns orphan recovery + HID pool reattach, so the
    // stale-Gamepad-API-slot recovery that used to live here is no longer
    // needed — the P1 slot's state tracks the physical controller via
    // stable ID, not via a potentially-shifting navigator.getGamepads index.
    const p1GpIndex = this.input.gamepadIndex;

    // Find the first attached gamepad that isn't P1's (note: the array can be
    // sparse with holes at un-activated slots, so filter for truthy entries).
    // Prefer a pad that is actually DELIVERING INPUT. The first non-P1 entry
    // is not good enough: Chromium keeps stale post-reconnect ghosts, and a
    // pad Steam has taken for its Desktop layout reports the right name while
    // its buttons go to the mouse instead of to us. Both show the right name
    // and never report a press, so the join can never fire.
    const now = performance.now();
    this._trackPadActivity(gamepads, now);
    let unclaimedGpIndex = null;
    let unclaimedGpName = null;
    let bestRank = 99;
    for (let i = 0; i < gamepads.length; i++) {
      const gp = gamepads[i];
      if (!gp || i === p1GpIndex) continue;
      // Steam's XInput twin of a WebHID controller is the same physical pad
      // (#362) — never offer it as a second player (controller-core units).
      if (this.controllerManager && this.controllerManager.isTwinPad(gp)) continue;
      const stickMag = Math.max(
        Math.abs(gp.axes[0] || 0), Math.abs(gp.axes[1] || 0),
        Math.abs(gp.axes[2] || 0), Math.abs(gp.axes[3] || 0));
      // 0 = has delivered input; 1 = quiet but plausible; 2 = quiet AND sticks
      // pinned off-centre, the classic ghost signature.
      const rank = this._padHasInput(i) ? 0 : (stickMag > 0.5 ? 2 : 1);
      if (rank < bestRank) {
        bestRank = rank;
        unclaimedGpIndex = i;
        unclaimedGpName = this._prettyGamepadName(gp.id);
        if (rank === 0) break;
      }
    }
    this._diag('[local] pads: ' + this._padTable(gamepads), 'pads');
    // Debug: log gamepad state once when it changes (avoids per-frame spam)
    const debugKey = `p1=${p1GpIndex} unclaimed=${unclaimedGpIndex} slots=${gamepads.length}`;
    if (debugKey !== this._lastGpDebugKey) {
      this._lastGpDebugKey = debugKey;
      const slotInfo = [];
      for (let i = 0; i < gamepads.length; i++) {
        if (gamepads[i]) slotInfo.push(`[${i}] ${gamepads[i].id}`);
      }
      console.log('Local MP gamepad detection:', debugKey, slotInfo.join(' | '));
    }
    const p1IsGamepad = p1GpIndex !== null;
    // Keyboard is only a valid P2 input if P1 isn't using it (we block kb+kb
    // because a single physical keyboard can't serve two players without key
    // collisions on arrows / A / D).
    const keyboardAvailable = p1IsGamepad;

    // Captain's controller name for the UI label. If P1 is on a real
    // gamepad, read the pretty name from this.input._gpName; otherwise
    // it'll render as "Keyboard" (or just stay hidden if neither side
    // has any input at all).
    const p1GpName = (p1IsGamepad && this.input && this.input._gpName)
      ? this._prettyGamepadName(this.input._gpName)
      : null;

    // A Gamepad-API candidate that has delivered input wins outright. One that
    // has not is held back until the WebHID/Steam sources have had their turn —
    // a pad we can actually read beats one that only looks right — and is
    // returned at the end if nothing better exists, flagged as silent so the
    // page offers pairing instead of a button that cannot answer.
    const gpCandidate = unclaimedGpIndex === null ? null : {
      available: true,
      hasGamepad: true,
      hasKeyboard: keyboardAvailable,
      gpIndex: unclaimedGpIndex,
      gpName: unclaimedGpName,
      gpRawId: gamepads[unclaimedGpIndex] ? gamepads[unclaimedGpIndex].id : null,
      via: 'gamepad-api',
      gpSilent: !this._padHasInput(unclaimedGpIndex) && this._padSilentFor(unclaimedGpIndex, now) > 3000,
      p1GpName,
    };
    if (gpCandidate && !gpCandidate.gpSilent) return gpCandidate;

    // The second pad may not be on the Gamepad API at all, and P1 may not be
    // on WebHID — a DualSense that Steam re-emits as an XInput pad can hold
    // P1 while the Steam Controller (vendor HID via the Puck, invisible to the
    // Gamepad API) is the one wanting to join. So look everywhere the manager
    // can see a pad, regardless of what P1 is on:
    const mgr = this.controllerManager;
    const p1Slot = (this.input && this.input._slot) || null;
    if (mgr) {
      // 1. A seat the manager already claimed for it (HID-activity claims land
      //    in the next empty slot even in the lobby). Idle Puck receiver
      //    siblings are not controllers (see isHidEntryAvailable).
      for (const s of mgr.playerControllerSlots) {
        if (s === p1Slot) continue;
        if (slotIsPhone(s)) continue;   // #908 · a phone joins through the phone list, not as a pad
        if (s.gamepadIndex != null && s.gamepadIndex === p1GpIndex) continue;
        // The slot's WebHID source (the controller's entry), when it has one.
        const hid = (s.hidDevice && s.controller && s.controller.entry) || null;
        if (hid && !isHidEntryAvailable(hid)) continue;
        if (this._isP1HidEntry(hid, p1Slot)) continue;
        const reg = hid ? ControllerRegistry.getEntry(hid.device.vendorId, hid.device.productId) : null;
        const raw = hid ? (hid.device.productName || (reg && reg.name) || 'Controller') : (s.controllerLabel || 'Controller');
        return {
          available: true,
          hasGamepad: true,
          hasKeyboard: keyboardAvailable,
          gpIndex: s.gamepadIndex ?? null,
          slotId: s.id,
          hidDevice: hid ? hid.device : null,
          hidLive: this._hidLiveness(hid),
          via: 'seat',
          gpName: hid ? prettyHidName(hid.device, raw) : this._prettyGamepadName(raw),
          gpRawId: s.controllerLabel || raw,
          p1GpName,
        };
      }
      // 2. A live, unclaimed WebHID pad still in the pool.
      const pooled = mgr.availableHidEntriesWithoutPlayerControllerSlot().find((e) => !this._isP1HidEntry(e, p1Slot));
      if (pooled) {
        const d = pooled.device;
        const reg = ControllerRegistry.getEntry(d.vendorId, d.productId);
        return {
          available: true,
          hasGamepad: true,
          hasKeyboard: keyboardAvailable,
          gpIndex: null,
          hidDevice: d,
          hidLive: this._hidLiveness(pooled),
          via: 'pool',
          gpName: prettyHidName(d, (reg && reg.name) || 'Controller'),
          gpRawId: d.productName || '',
          p1GpName,
        };
      }
    }
    // 3. WebHID fallback: approved HID devices the pool hasn't picked up
    //    (BT DualSense + Steam on Windows). Uses a cached device list refreshed
    //    every 2 seconds to avoid async calls in the per-frame monitor loop.
    if (this._cachedHIDDevices) {
      for (const d of this._cachedHIDDevices) {
        if (this.input && d === this.input.gyroDevice) continue; // skip P1
        const entry = ControllerRegistry.getEntry(d.vendorId, d.productId);
        if (!entry) continue;
        if (mgr) {
          // Already seated (any slot) → not a second controller.
          if (mgr.playerControllerSlots.some((sl) => sl.hidDevice === d)) continue;
          // A Steam Puck exposes several same-vid:pid interfaces and only the
          // one a body streams on is a controller. When P1 rides the Puck, the
          // idle sibling receivers are still "approved devices" here — offering
          // one as P2 seats a phantom whose fusion never integrates (no gyro,
          // and the seat labelled as a second Steam Controller). Same filter
          // the controller lists use.
          const pooled = mgr.hidEntryWithoutPlayerControllerSlot(d);
          if (pooled && !isHidEntryAvailable(pooled)) continue;
        }
        const name = prettyHidName(d, entry.name);
        return {
          available: true,
          hasGamepad: true,
          hasKeyboard: keyboardAvailable,
          gpIndex: null,
          hidDevice: d,
          hidLive: this._hidLiveness(mgr ? mgr.hidEntryWithoutPlayerControllerSlot(d) : null),
          via: 'approved-hid',
          gpName: name,
          gpRawId: d.productName || '',
          p1GpName,
        };
      }
    }
    // Nothing better turned up — offer the silent pad, honestly labelled.
    if (gpCandidate) return gpCandidate;
    if (keyboardAvailable) {
      return {
        available: true,
        hasGamepad: false,
        hasKeyboard: true,
        gpIndex: null,
        gpName: null,
        p1GpName,
      };
    }
    // P1 is on keyboard with no second gamepad → local MP blocked.
    // Show a hint encouraging the captain to plug a controller in.
    return {
      available: false,
      hasGamepad: false,
      hasKeyboard: false,
      gpIndex: null,
      gpName: null,
      p1GpName,
      hintVisible: true,
    };
  }

  /**
   * Resolve a raw `navigator.getGamepads()[i].id` string to a short display
   * name for the JOIN RIDE button. Prefers the known-driver name from
   * ControllerRegistry (e.g. "DualSense", "Switch Pro", "Xbox") and falls
   * back to stripping the "(STANDARD GAMEPAD Vendor: xxxx Product: yyyy)"
   * suffix browsers add to generic ids.
   */
  _prettyGamepadName(rawId) {
    // #458: a pattern-only match names the family, not one variant (js/lobby/controller-labels.js).
    return prettyGamepadName(rawId);
  }

  /**
   * Return the platform-appropriate label for the "confirm" face button
   * so the join hint reads "Press ✕ to join" / "Press A to join" etc.
   */
  _getActionButtonLabel(rawGamepadId) {
    if (!rawGamepadId) return 'A';
    const info = ControllerRegistry.identifyFromGamepadId(rawGamepadId);
    if (info) {
      const proto = info.protocol;
      if (proto === 'dualsense') return '\u2715'; // ✕
      if (proto === 'switch-pro') return 'B'; // Bottom face button on Nintendo layout
    }
    return 'A'; // Xbox / generic
  }

  /**
   * Handle a JOIN RIDE click. Tears down any in-flight online MP session,
   * constructs the P2 InputManager, and routes the captain directly to the
   * level-select screen with _pendingMode='local'. The actual game-side
   * setup happens on START RIDE via onLocalReady.
   *
   * @param {'gamepad'|'keyboard'} sourceType
   * @param {number|null} gamepadSlot — gamepad index when sourceType is 'gamepad'
   * @param {HIDDevice|null} [hidDevice] — WebHID device when Gamepad API is blind
   */
  /**
   * Tell the Electron WebHID picker which devices we ALREADY hold (pooled or
   * seated), so a requestDevice() meant to pair a second controller doesn't
   * hand back the one we have. The manager answers what it holds; main runs
   * the core's pickNewHidDevice over it. No-op outside Electron. Call
   * immediately before any connectHidDevice() that may prompt.
   */
  _publishHeldHidDevices() {
    const api = (typeof window !== 'undefined' && window.electronApp) || null;
    if (!api || typeof api.setHeldHidDevices !== 'function') return;
    const mgr = this.controllerManager;
    if (!mgr || typeof mgr.heldHidDescriptors !== 'function') return;
    try { api.setHeldHidDevices(mgr.heldHidDescriptors()); } catch (e) { /* not fatal */ }
  }

  /**
   * Watch every Gamepad-API pad for signs of life. Chromium keeps stale
   * entries after a Bluetooth reconnect that are indistinguishable from a live
   * pad at rest — same id, same button count, buttons that never move. The
   * ControllerManager already refuses to claim those blind (stuck-stick skip,
   * activity-based claim); the host page's "first pad that isn't P1" rule had
   * no such guard and would happily offer a dead entry as Player 2, which
   * looks exactly like a join button that ignores you.
   *
   * What counts is INPUT — a button pressed, or a stick that actually moved.
   * `timestamp` alone does not: Chromium bumps it whenever it refreshes a pad,
   * so a controller Steam has taken for its Desktop layout (buttons translated
   * to mouse clicks and never delivered as gamepad buttons) ticks along
   * happily while reporting nothing usable. Judging liveness by timestamp
   * called that pad healthy and hid the WebHID pairing route that would have
   * fixed it. Stick MAGNITUDE doesn't count either — a ghost's axes are pinned
   * but constant, so only a CHANGE is evidence.
   *
   * The converse still isn't true — an untouched live pad shows nothing — so
   * this ranks candidates and offers alternatives, never excludes.
   */
  _trackPadActivity(gamepads, now) {
    if (!this._padWatch) this._padWatch = new Map();
    const AXIS_DELTA = 0.15; // past stick jitter and drift
    const seen = new Set();
    for (let i = 0; i < gamepads.length; i++) {
      const gp = gamepads[i];
      if (!gp) continue;
      seen.add(i);
      let pressed = '';
      for (let b = 0; b < gp.buttons.length; b++) if (gp.buttons[b] && gp.buttons[b].pressed) pressed += b + ',';
      const axes = (gp.axes || []).map((a) => a || 0);
      let rec = this._padWatch.get(i);
      if (!rec) {
        rec = { ts: gp.timestamp, pressed, axes, since: now, inputAt: 0, tickedAt: 0 };
        this._padWatch.set(i, rec);
      }
      if (rec.ts !== gp.timestamp) { rec.ts = gp.timestamp; rec.tickedAt = now; }
      let moved = pressed !== '' || pressed !== rec.pressed;
      if (!moved) {
        for (let a = 0; a < axes.length; a++) {
          if (Math.abs(axes[a] - (rec.axes[a] || 0)) > AXIS_DELTA) { moved = true; break; }
        }
      }
      rec.pressed = pressed;
      rec.axes = axes;
      if (moved) rec.inputAt = now;
    }
    for (const i of [...this._padWatch.keys()]) if (!seen.has(i)) this._padWatch.delete(i);
  }

  /** Has this pad delivered any real input (button or stick) since we started? */
  _padHasInput(index) {
    const rec = this._padWatch && this._padWatch.get(index);
    return !!(rec && rec.inputAt > 0);
  }

  /** How long we have watched this pad without a single usable input (ms). */
  _padSilentFor(index, now) {
    const rec = this._padWatch && this._padWatch.get(index);
    if (!rec) return 0;
    return now - (rec.inputAt || rec.since);
  }

  /** Compact pad table for the diag log — what Chromium actually reports. */
  _padTable(gamepads) {
    const parts = [];
    for (let i = 0; i < gamepads.length; i++) {
      const gp = gamepads[i];
      if (!gp) continue;
      const rec = this._padWatch && this._padWatch.get(i);
      // input: real button/stick activity. ticking: Chromium is refreshing the
      // pad. ticking without input is the signature of a pad something else
      // (Steam's Desktop layout) has taken over.
      parts.push(`[${i}] ${this._prettyGamepadName(gp.id)} input=${this._padHasInput(i)}` +
        ` ticking=${!!(rec && rec.tickedAt)} pressed=[${rec ? rec.pressed.replace(/,$/, '') : ''}]`);
    }
    return parts.length ? parts.join(' | ') : '(no pads)';
  }

  /**
   * Is a pooled/seated HID entry actually SENDING? A device can be granted,
   * pooled and correctly named from its vid:pid while never streaming a single
   * input report — it then shows up as a detected controller whose buttons
   * never change, which looks exactly like "the join button is broken".
   */
  _hidLiveness(entry) {
    if (!entry) return null;
    return {
      streaming: (entry.hidActiveSince || 0) > 0,
      everPressed: !!entry._everPressed,
      msSinceReport: entry.lastRawReportAt ? Math.round(performance.now() - entry.lastRawReportAt) : null,
    };
  }

  /**
   * One line into tandemonium-diag.log (Electron only). Repeats are suppressed
   * PER KIND, so two lines that alternate — a per-frame state line and an
   * occasional event line — don't keep re-triggering each other.
   */
  _diag(msg, kind = msg) {
    if (!this._lastDiagLine) this._lastDiagLine = new Map();
    if (this._lastDiagLine.get(kind) === msg) return;
    this._lastDiagLine.set(kind, msg);
    console.log(msg);
    const api = (typeof window !== 'undefined' && window.electronApp) || null;
    if (api && typeof api.diag === 'function') { try { api.diag(msg); } catch (e) { /* not fatal */ } }
  }

  /**
   * Undo a local co-op join: release Player 2's seat back to the pool and drop
   * the InputManager built for it.
   *
   * Joining had no reverse. Backing out of level select dropped to the mode
   * screen with the seat still claimed, `_localP2InputManager` still set and
   * `_pendingMode` still 'local' — invisible state that then made a second
   * join behave differently from the first, with nothing on screen to explain
   * why. Versus already does this per seat (its slot is unbound on leave); local
   * co-op is the same idea for its single guest seat.
   */
  _leaveLocalP2(reason) {
    const im = this._localP2InputManager;
    const placeId = im ? im.slotId : null;
    this._releasePhone(im);   // #562: a phone goes back to the join list
    if (placeId && placeId !== 'P1' && this.controllerManager) {
      leavePlace(this.controllerManager, placeId);
    }
    if (im) this._diag(`[local] P2 left (${reason}): released ${placeId || 'no slot'}`, 'leave');
    this._localP2InputManager = null;
    this._localP2Type = null;
    this._localSeatedOnHost = false;
    this._localP2Name = null;
    this._localP2NameBeforeAccount = null;
    // #612: the seat is empty, so no account sits on it (the controller still remembers it).
    try { this.seatAccounts.bindSeat(2, null); } catch (e) {}
    if (this._pendingMode === 'local') this._pendingMode = null;
    // Force the host page to re-render its join UI next time it is shown.
    this._localLastJoinState = null;
  }

  /** Is Player 1 riding a Steam Controller (the Puck's fan-out family)? */
  _p1IsSteamPad() {
    const p1 = this.input;
    const proto = (p1 && p1._slot && p1._slot.driver && p1._slot.driver.entry && p1._slot.driver.entry.protocol) || '';
    return proto === 'steam-controller';
  }

  /**
   * Does this pooled HID entry belong to the controller Player 1 is riding?
   *
   * Comparing entry objects is not enough. When P1 steers through Steam Input
   * its ControllerManager slot holds no HID entry at all, so the Steam
   * Controller's own streaming Puck interface sits in the pool looking
   * unclaimed — and gets offered as Player 2. Worse, it IS a live WebHID
   * device, so the page concludes P2 is sorted and hides the pairing button
   * that would have fixed things. That is the "it appeared and then went away
   * after a couple of seconds" report: before the silence threshold the
   * Gamepad-API pad answered, after it this did.
   *
   * When P1 DOES hold a slot entry, only that exact device is excluded — a
   * second body streaming on another interface of the same Puck is a genuine
   * second controller and must stay available.
   */
  _isP1HidEntry(entry, p1Slot) {
    if (!entry) return false;
    const p1Device = p1Slot && p1Slot.hidDevice;
    if (p1Device) return entry.device === p1Device;
    // No slot entry to compare against: attribute a fan-out (multi-receiver)
    // interface to P1 when P1 is riding that family of pad.
    const fanout = !!(entry.driver && entry.driver.constructor && entry.driver.constructor.needsSiblingFanout);
    return fanout && this._p1IsSteamPad();
  }

  /**
   * @param {'gamepad'|'keyboard'} sourceType
   * @param {number|null} gamepadSlot  Gamepad API index of the joining pad, if any
   * @param {HIDDevice|null} [hidDevice]  its WebHID device, if that is how we found it
   * @param {{slotId?: string}} [opts]  the manager seat that already holds it
   */
  _onLocalJoinClick(sourceType, gamepadSlot, hidDevice = null, opts = {}) {
    this._diag(`[local] JOIN fired: type=${sourceType} gpIndex=${gamepadSlot} ` +
      `hid=${hidDevice ? (hidDevice.productName || 'device') : '-'} slot=${opts.slotId || '-'}`, 'join-fired');
    // Guard: if the monitor hasn't seen a P2 path, bail.
    if (sourceType !== 'gamepad' && sourceType !== 'keyboard') return;
    // #909 review · Player 1's phone-or-controller prompt is up: a press takes Player 1, it seats nobody.
    if (this.seatHold && this.seatHold()) { this._diag('[local] JOIN held: the phone-or-controller prompt is up', 'join-held'); return; }
    // The stoker seat is taken: by the online partner, or by a local Player 2.
    if (this.net && this.net.connected) return;
    if (this._localSeatedOnHost && this._localP2InputManager) return;
    // Record that local JOIN RIDE won the race vs. any pending online stoker.
    analytics.trackEvent('room_local_claimed', {
      p2_source: sourceType,
      had_net: !!this.net,
    });
    // Tear down the online MP attempt so the TNDM-XXXX room stops accepting
    // remote stokers. Any in-flight online connection gets rejected.
    //
    // Drop it from Recent Rooms too. The room is gone the moment local co-op
    // claims it, so leaving it there means the next RIDE TOGETHER opens the
    // rejoin prompt offering a room that cannot be rejoined — and, since that
    // prompt is modal, it looks like RIDE TOGETHER stopped going to the
    // join/room screen at all.
    this._roomSession.leave({ forget: true });
    if (sourceType === 'gamepad' && opts.phone) {
      // #562 · a phone: its own InputManager is Player 2's. It is "connected"
      // while the phone is, so the drop pause treats it like a pad.
      // #908 · its phone controller is bound in place P2, so no press takes that place.
      this._localP2InputManager = opts.phone.attach('Player 2', 'P2');
      this._localP2Type = 'gamepad';
    } else if (sourceType === 'gamepad') {
      // Seat the pad now, in the slot the detection found it in (a manager
      // claim may already have put it in P2..P4), else P2. Seating explicitly
      // — rather than waiting for the slot to claim on first input — means a
      // WebHID-found pad has its gyro fusion from the first frame of the ride.
      const mgr = this.controllerManager;
      let placeId = (mgr && opts.slotId) ? opts.slotId : null;
      if (!placeId && mgr) {
        placeId = 'P2';
        if (!slotIn(mgr, 'P2')) {
          if (hidDevice) bindHidDeviceIn(mgr, 'P2', hidDevice);
          else if (gamepadSlot != null) {
            const pads = navigator.getGamepads ? navigator.getGamepads() : [];
            if (pads[gamepadSlot]) bindGamepadIn(mgr, 'P2', pads[gamepadSlot], pads);
          }
        }
      }
      // ControllerManager slot owns HID pool + fusion. InputManager consumes
      // the slot; HID pre-connect / gyro calibration happens automatically
      // when the slot claims.
      this._localP2InputManager = new InputManager({
        manager: mgr || null,
        slotId: placeId,
        enableKeyboard: false,
        enableMotion: false,
        enableTouch: false,
      });
      this._localP2Type = 'gamepad';

      // Mirror P1's input toggles
      this._localP2InputManager.suppressGamepadLean = !this.joystickActive;

      // Arm motion so the tilt pipeline in pollGamepad applies gyro lean
      // as soon as the slot's fusion finishes calibrating.
      if (this.motionActive || hidDevice) {
        this._localP2InputManager.motionEnabled = true;
      }
      // #646: then P2's own controller's settings (stick / gyro / feel) on top.
      this.applySeatControllerSettings({ n: 2, input: this._localP2InputManager, type: 'gamepad', slotId: placeId });

    } else {
      // Keyboard P2: no slot needed.
      this._localP2InputManager = new InputManager({
        enableKeyboard: true,
        enableMotion: false,
        enableTouch: false,
      });
      this._localP2Type = 'keyboard';
    }
    this._pendingMode = 'local';
    this._diag(`[local] JOIN seated: P2 on ${this._localP2Type}` +
      (this._localP2InputManager && this._localP2InputManager.slotId ? ` slot=${this._localP2InputManager.slotId}` : ' slot=none') +
      ' — advancing to level select', 'join-seated');
    // Desktop/TV: Player 2 sits in the stoker seat and the captain presses
    // Local CHOOSE LEVEL (Pete, 2026-10-23). The narrow layout has no seats,
    // so it still goes straight to level select.
    if (window.matchMedia('(min-width: 1024px)').matches && this._currentStep === this.hostStep) {
      this._localSeatedOnHost = true;
      // The seat card names the pad (#581: a join through the legacy P2 poll
      // carries no name and the card read "Player 2").
      const p2Slot = this._localP2InputManager && this._localP2InputManager._slot;
      const mgr = this.controllerManager;
      const slotName = (sourceType !== 'keyboard' && slotHasController(p2Slot) && mgr && mgr.playerControllerSlotIdentity)
        ? slotIdentityHidFirst(p2Slot, (sl) => mgr.playerControllerSlotIdentity(sl)).shortName : null;
      this._localP2Name = opts.name || slotName || (sourceType === 'keyboard' ? 'Keyboard' : 'Player 2');
      this._localP2NameBeforeAccount = null;
      // #612: a controller that remembers its player (Steam: by serial) sits down signed in.
      try {
        const key = this._lookKeyFor({ n: 2, input: this._localP2InputManager, type: sourceType === 'keyboard' ? 'keyboard' : 'gamepad', slotId: this._localP2InputManager ? this._localP2InputManager.slotId : null });
        this.seatAccounts.bindSeat(2, key);
        this._refreshSeatNames();
      } catch (e) {}
      this._refreshHostNext();
      return;
    }
    this._showStep(this.levelStep);
  }

  // ============================================================
  // VERSUS — local split-screen team racing (2-4 players, issue #351)
  // ============================================================

  /**
   * Enter the versus team-setup screen. P1 (the lobby's own InputManager)
   * auto-joins Team A; everyone else joins from the monitor loop by
   * pressing A on an unclaimed pad, or via the keyboard button.
   */
  /**
   * Describe P1's current physical source. gamepadIndex is USELESS for
   * this — HID pseudo-pad claims (BT DualSense in 0x31 mode, the normal
   * state in Electron) leave it null. gamepadConnected covers Gamepad API,
   * and HID-slot bindings.
   */
  _versusP1Descriptor() {
    const inp = this.input;
    if (!inp) return { type: 'keyboard', name: 'KEYBOARD' };
    if (this.padRoom && this.padRoom.connected) return { type: 'gamepad', name: 'Phone 1' };   // #848
    if (inp.gamepadConnected) {
      const slot = inp._slot;
      if (slot?.hidDevice) return { type: 'gamepad', name: prettyHidName(slot.hidDevice, inp._gpName || slot.controllerLabel) };
      const raw = inp._gpName || slot?.controllerLabel;
      return { type: 'gamepad', name: this._prettyGamepadName(raw) };
    }
    return { type: 'keyboard', name: 'KEYBOARD' };
  }

  /**
   * Wire a PAIR A CONTROLLER button: requestDevice() from the click (user
   * activation), pool the device, report in the hint line.
   * @param {string} btnId @param {string} hintId @param {string} tag log prefix
   */
  _wireHidPairButton(btnId, hintId, tag) {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    // Desktop builds grant every HID device in main (setDevicePermissionHandler)
    // and pool them at boot — the button is a browser-only fallback.
    if (navigator.userAgent.includes('Electron')) { btn.style.display = 'none'; return; }
    // No WebHID to pair with: a TV's browser (Google TV has none) or any browser
    // without navigator.hid. A dead-end link is worse than none.
    if (isTV || !navigator.hid) { btn.style.display = 'none'; return; }
    btn.addEventListener('click', async () => {
      const hintEl = document.getElementById(hintId);
      const say = (t) => { if (hintEl) { hintEl.textContent = t; hintEl.style.display = t ? '' : 'none'; } };
      if (!this.controllerManager || !navigator.hid) { say('WebHID is not available in this browser'); return; }
      if (btn.hasAttribute('disabled')) return;
      btn.setAttribute('disabled', '');
      say('Pick the controller in the browser prompt…');
      this._publishHeldHidDevices();
      try {
        const device = await this.controllerManager.connectHidDevice({ prompt: true });
        say(device
          ? `Connected ${device.productName || 'controller'} — press a button on it`
          : 'No new controller found — turn it on, then try again');
        console.log(`[${tag}] HID pair →`, device ? (device.productName || 'device') : 'nothing new');
      } catch (err) {
        console.warn(`[${tag}] HID pair failed:`, err);
        say('Couldn’t connect — try again');
      } finally {
        btn.removeAttribute('disabled');
      }
    });
  }

  _enterVersusStep() {
    // Tear down any in-flight online session — versus is purely local.
    this._roomSession.leave();
    this._pendingMode = 'versus';
    this._versusPlayers = [];
    this._versusPrevButtons.clear();
    this._versusLastCardsKey = null;
    this._versusCandidates = [];

    // While this screen is open, the join monitor is the ONLY one binding
    // PlayerControllerSlots. Without this, a joiner's first button press would
    // bind the first free slot — P1's — hijacking a keyboard-driven P1. A press
    // binds a slot again from _leaveVersus and on START RIDE (game._onVersusReady).
    if (this.controllerManager) this.controllerManager.bindPlayerControllerSlotOnPress = false;
    // Two teams of up to two in the lab, with nobody on them but Player 1.
    this._beginVersusTeams();

    // Give P1 one last chance to bind a visible pad BEFORE suspending
    // auto-claim (pads plugged in pre-launch never fire gamepadconnected;
    // same rationale as _detectLocalP2State's forced claim).
    // #908 · never while a phone controller holds place P1 (bindIn refuses a taken place too).
    if (this.input && this.input.gamepadIndex === null && !this.input.phoneSlot && this.controllerManager && !this.controllerManager.hostPrompt) {   // lab #196
      const pads = (navigator.getGamepads ? navigator.getGamepads() : []) || [];
      bindFirstAvailableGamepadIn(this.controllerManager, 'P1', pads);
    }

    // Seed the WebHID device cache (same pattern as the co-op monitor) so
    // hid candidates can be labeled before their first report arrives.
    if (navigator.hid) {
      navigator.hid.getDevices().then(devices => {
        this._cachedHIDDevices = devices;
        this._hidCacheTime = performance.now();
      }).catch(() => {});
    }

    // P1 auto-joins Team A.
    const p1 = this._versusP1Descriptor();
    this._versusPlayers.push(this._versusAttach({
      n: 1,
      type: p1.type,
      gpIndex: this.input ? this.input.gamepadIndex : null,
      slotId: 'P1',
      name: p1.name,
      input: this.input,
    }, 'A'));

    // Debug: ?versusbot=1 fills Team B with a synthetic rider so split-
    // screen, streaming separation, and the finish flow are testable with
    // one human. The game drives its taps at a fixed cadence (_stepTeam).
    // m19: local servers / ?dev=1 only (js/versus/versus-bot.js).
    if (versusBotAllowed(window.location.search, window.location.hostname, window.location.protocol)) {
      this._versusPlayers.push(this._versusAttach({
        n: 2,
        type: 'bot',
        gpIndex: null,
        slotId: null,
        name: 'BOT',
        input: new InputManager({
          enableKeyboard: false,
          enableMotion: false,
          enableTouch: false,
        }),
      }, 'B'));
    }

    this._showStep(this.versusStep); // starts the monitor
  }

  /**
   * A joined pad leaves its seat (B): the slot goes back to the pool so the
   * pad is a CONNECTED candidate again and can rejoin with A. Never the host.
   */
  _versusUnseat(p) {
    if (!p || p.slotId === 'P1' || p.input === this.input) return;
    this._versusPlayers = this._versusPlayers.filter(x => x !== p);
    this._releasePhone(p.input);   // #562
    if (p.type === 'gamepad' && p.slotId) leavePlace(this.controllerManager, p.slotId);
    // … and the player leaves its lab team: the players after it move up.
    if (p.player && this.controllerManager) this.controllerManager.removePlayer(p.player, { reason: 'left' });
    p._teamLetter = p.team; p.player = null;
    this._versusPrevButtons.delete('member:' + p.n);
    this._versusLastCardsKey = null;
    this._diag(`[versus] P${p.n} left their seat (${p.name})`);
    analytics.trackEvent('versus_player_left', { source: p.type, players: this._versusPlayers.length });
  }

  /** CONNECTED controllers that could be Player 2: everything but what Player 1 holds. */
  _detectLocalJoinCandidates() {
    const pads = (navigator.getGamepads ? navigator.getGamepads() : []) || [];
    const owned = { devices: new Set(), indices: new Set(), placeIds: new Set(['P1']) };
    if (this.input) {
      if (this.input.gamepadIndex !== null) owned.indices.add(this.input.gamepadIndex);
      if (this.input._slot?.hidDevice) owned.devices.add(this.input._slot.hidDevice);
    }
    return this._detectJoinCandidates(pads, owned);
  }

  /**
   * Desktop/TV captain's room (#428 round 5): the co-op <uf-team> (captain
   * seated, stoker waiting for any controller — the first one to press
   * joins, via the monitor's edge poll) and a <uf-controller-roster> strip of
   * every controller that could take the back seat. Dirty-checked; the phone
   * layout keeps its JOIN AS PLAYER 2 buttons.
   */
  _renderHostSeats(candidates) {
    const strip = document.getElementById('host-roster');
    const cap = document.getElementById('host-seat-captain');
    if (!strip || !cap) return;
    const p1 = this._p1Identity() || (this.input && this.input.gamepadIndex == null ? KEYBOARD_IDENTITY : null);
    // Who holds the stoker seat: the online partner, or a local Player 2 (2026-10-23).
    const online = !!(this.net && this.net.connected && this._roomRole === 'captain');
    const p2Im = this._localSeatedOnHost ? this._localP2InputManager : null;
    const p2Slot = p2Im ? p2Im.slotId : null;
    const stokerSeat = { team: 'coop', role: 'stoker', label: 'Stoker', tone: 'second' };
    const key = (p1 ? p1.shortName : '') + '§' + candidates.map(c => c.key).join('|') +
      '§' + (online ? 'online:' + (this._roomPartnerName || '') + ',' + (this._partnerPersonKey || '') : '') + (p2Im ? 'p2:' + (p2Slot || this._localP2Type) : '') +
      '§' + this._personKey(1) + '§' + (p2Im ? this._personKey(2) : '') + '§' + (online ? playerLooks.version : '');
    if (key === this._hostSeatsKey) return;
    this._hostSeatsKey = key;
    Object.assign(cap, { dev: '' }, this._seatWho(1, p1 ? p1.shortName : 'You'));
    // #672 · online, each seat shows its goose (the partner's in _refreshHostNext).
    cap.hint = online ? this._roomSeatHint(cap.dev || '', getP1Look(), false) : '';
    const rows = [];
    if (p1) rows.push({ key: 'p1', name: p1.name, shortName: p1.shortName, glyphFamily: p1.glyphFamily, swapAB: p1.swapAB, slotted: true, player: 1, person: this.seatPerson(1), position: { team: 'coop', role: 'captain', label: 'Captain', tone: 'first' } });
    let p2Listed = false;
    for (const c of candidates) {
      const id = this._versusIdentity(c);
      const isP2 = !!p2Slot && c.slotId === p2Slot;
      if (isP2) p2Listed = true;
      rows.push({ key: c.key, name: id.name, shortName: id.shortName, glyphFamily: id.glyphFamily, swapAB: id.swapAB,
        slotted: isP2, player: isP2 ? 2 : null, position: isP2 ? stokerSeat : null, person: isP2 ? this.seatPerson(2) : null });
    }
    if (p2Im && !p2Listed) {
      // A seated pad drops out of the join candidates; name and glyph come from
      // its own slot so a Switch Pro shows Nintendo prompts, not generic (#472).
      const mgr = this.controllerManager;
      const p2SlotObj = slotHasController(p2Im._slot) ? p2Im._slot : null;
      const pid = this._localP2Type !== 'keyboard' && p2SlotObj && mgr ? slotIdentityHidFirst(p2SlotObj, (s) => mgr.playerControllerSlotIdentity(s)) : null;
      const p2 = this.seatPerson(2);
      const own = p2 ? this._localP2NameBeforeAccount : this._localP2Name;   // the seat's own name, not the account's
      const n = own || (this._localP2Type === 'keyboard' ? 'Keyboard' : (pid ? pid.shortName : 'Player 2'));
      rows.push({ key: 'p2', name: own || (pid ? pid.name : n), shortName: n, person: p2,
        glyphFamily: this._localP2Type === 'keyboard' ? 'keyboard' : (pid ? pid.glyphFamily : 'generic'),
        swapAB: pid ? !!pid.swapAB : false, slotted: true, player: 2, position: stokerSeat });
    }
    if (online) {
      const n = this._roomPartnerName || 'Partner';
      const pp = this._partnerPerson;   // #708 · their picture + badge before "(online)"
      rows.push({ key: 'online', name: n + ' (online)', shortName: n, glyphFamily: 'generic', swapAB: false, slotted: true, player: 2, position: stokerSeat,
        person: pp ? { name: n, ...this._partnerSeatPic() } : null });
    }
    strip.labels = ROSTER_LABELS;   // ui 0.8: "seats", not the kit's default "slots"
    strip.rows = rows;
    // #548 · WARDROBE for Player 1 and, once seated locally, Player 2. An online partner dresses on
    // their own screen (#672: the level screen's WARDROBE, on both sides); their look shows on their seat.
    const wardrobePlayers = [{ n: 1, input: this.input, type: this.input && this.input.gamepadConnected ? 'gamepad' : 'keyboard', slotId: 'P1' }];
    if (p2Im) wardrobePlayers.push({ n: 2, input: p2Im, type: this._localP2Type || 'gamepad', slotId: p2Slot });
    this._renderWardrobeButtons('host-wardrobe', wardrobePlayers, this.hostStep);
    // A mouse user can still seat someone: clicking the open seat joins the first candidate.
    const sto = document.getElementById('host-seat-stoker');
    if (sto && !sto._wired) {
      sto._wired = true;
      sto.addEventListener('click', () => {
        const c = (this._detectLocalJoinCandidates() || [])[0];
        if (c) this._onLocalJoinClick('gamepad', c.gpIndex ?? null, c.device || null, { slotId: c.slotId, name: c.name, phone: c.entry });
      });
    }
  }

  /** One JOIN AS PLAYER 2 button per candidate, in the host step (dirty-checked). */
  _renderLocalJoinCandidates(candidates) {
    const wrap = document.getElementById('local-join-candidates');
    if (!wrap) return;
    const key = candidates.map(c => c.key + ':' + c.name).join('|');
    if (key === this._localCandidatesKey) return;
    this._localCandidatesKey = key;
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
    wrap.innerHTML = '';
    for (const c of candidates) {
      const b = document.createElement('uf-button');
      b.className = 'lobby-btn-p2-gp';
      b.setAttribute('data-key', c.key);
      b.innerHTML = `<span class="btn-local-join-main">JOIN AS PLAYER 2</span><span class="btn-local-join-padname">${esc(c.name)}</span><span class="btn-local-join-hint">CONNECTED · press any button on it, or click</span>`;
      b.addEventListener('click', () => this._onLocalJoinClick('gamepad', c.gpIndex ?? null, c.device || null, { slotId: c.slotId, name: c.name, phone: c.entry }));
      wrap.appendChild(b);
    }
    const detectedEl = document.getElementById('local-join-detected');
    if (detectedEl && candidates.length) detectedEl.style.display = '';
    const joinSection = document.getElementById('local-join-section');
    if (joinSection && candidates.length) joinSection.style.display = '';
  }

  /** Leave versus setup: release joined slots (not P1's) and clear state. */
  _leaveVersus() {
    if (this._room) this._room.close('left');
    this._stopVersusMonitor();
    for (const p of this._versusPlayers) {
      this._releasePhone(p.input);   // #562
      if (p.slotId === 'P1' || p.type !== 'gamepad' || !p.slotId) continue;
      // Return HID entries to the pool cleanly so re-entering the screen
      // (or co-op) can claim them again.
      leavePlace(this.controllerManager, p.slotId);
    }
    this._endVersusTeams();
    if (this.controllerManager) this.controllerManager.bindPlayerControllerSlotOnPress = true;
    this._versusPlayers = [];
    this._versusCandidates = [];
    this._versusLastCardsKey = null;
    this._pendingMode = null;
  }

  _startVersusMonitor() {
    if (isMobile) return;
    if (this._versusMonitorRAF !== null) return;

    // Keyboard team-switch: arrows move the keyboard-typed player (P1 when
    // P1 is on keyboard, else the keyboard joiner). Gamepad players use
    // their own d-pad/stick, polled in the tick below.
    this._versusKeyHandler = (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const kbPlayer = this._versusPlayers.find(p => p.type === 'keyboard');
      if (!kbPlayer) return;
      // Same rule as the pad: a keyboard Player 1 walking the bottom bar
      // with the arrows isn't switching team (#581).
      if (kbPlayer.input === this.input && this._versusFocusInBar()) return;
      this._versusSwitchTeam(kbPlayer, e.key === 'ArrowLeft' ? 'A' : 'B');
    };
    window.addEventListener('keydown', this._versusKeyHandler);

    const tick = () => {
      if (this._currentStep !== this.versusStep) {
        this._versusMonitorRAF = null;
        return;
      }
      const pads = (navigator.getGamepads ? navigator.getGamepads() : []) || [];

      // Refresh the WebHID device cache every 2s (hot-plug labeling).
      if (navigator.hid && performance.now() - this._hidCacheTime > 2000) {
        this._hidCacheTime = performance.now();
        navigator.hid.getDevices().then(devices => {
          this._cachedHIDDevices = devices;
        }).catch(() => {});
      }

      // Re-sync P1's live source. gamepadConnected-based: covers Gamepad
      // API pads, HID-claimed slots (gamepadIndex null!), and Steam Input.
      const p1 = this._versusPlayers[0];
      if (p1) {
        const d = this._versusP1Descriptor();
        if (p1.type !== d.type || p1.name !== d.name) {
          p1.type = d.type;
          p1.name = d.name;
        }
        p1.gpIndex = this.input ? this.input.gamepadIndex : null;
      }

      // 1) Detect joinable controllers from all sources (Gamepad API,
      //    HID pool/slots, Steam Input) and poll each for a join press.
      this._versusCandidates = this._detectVersusCandidates(pads);
      for (const c of this._versusCandidates) {
        const gp = c.pollGp;
        if (!gp || !gp.buttons) continue;
        const prev = this._versusPrevButtons.get(c.key) || { a: false, left: false, right: false };
        // Lab #196 · while the host prompt is up this screen seats nobody (seatHold) and the lab binds
        // no slot on a press here (bindPlayerControllerSlotOnPress is off): a free controller's
        // confirm button (A; ✕; Nintendo order) takes the host through the game instead.
        if (this.seatHold && this.seatHold() && this.onHostConfirm && c.kind !== 'phone') {
          const mgr = this.controllerManager;
          const ctl = c.unit || (mgr && c.gpIndex != null ? mgr.controllerForGamepad(c.gpIndex) : null);
          const ci = ctl && ctl.confirmButton != null ? ctl.confirmButton : 0;
          const ok = !!(gp.buttons[ci] && gp.buttons[ci].pressed);
          if (ok && !prev.a && ctl) this.onHostConfirm(ctl);
          prev.a = ok;
          this._versusPrevButtons.set(c.key, prev);
          continue;
        }
        const a = !!(gp.buttons[0] && gp.buttons[0].pressed);
        if (a && !prev.a) {
          // _versusJoinCandidate enforces seats itself — including the
          // keyboard-P1 takeover when the roster is otherwise full.
          this._diag(`[versus] join press on ${c.name} (${c.kind}${c.gpIndex != null ? ', gp ' + c.gpIndex : ''}${c.device ? ', hid ' + (c.device.productName || 'device') : ''}${c.slotId ? ', slot ' + c.slotId : ''})`, 'versus-join-press');
          this._versusJoinCandidate(c);
        }
        prev.a = a;
        this._versusPrevButtons.set(c.key, prev);
      }

      // 2) Joined pad players: d-pad/stick left/right edge → pick team.
      //    getGamepadState() unifies the sources (real pad and HID synthetic
      //    both expose buttons 14/15 + axes[0]).
      //    Joiner InputManagers aren't in the game loop's poll set until
      //    the race starts, so poll them here.
      for (const p of this._versusPlayers) {
        if (!p.input || p.input === this.input || p.type === 'keyboard' || p.type === 'bot') continue;
        p.input.pollGamepad();
        p.input.consumeTaps();
      }
      for (const p of this._versusPlayers) {
        if (p.type !== 'gamepad' || !p.input) continue;
        const gp = p.input.getGamepadState();
        if (!gp || !gp.buttons) continue;
        const key = 'member:' + p.n;
        const prev = this._versusPrevButtons.get(key) || { a: false, b: true, left: false, right: false, y: true, lb: true, rb: true };
        const left = !!(gp.buttons[14] && gp.buttons[14].pressed) || (gp.axes[0] || 0) < -0.6;
        const right = !!(gp.buttons[15] && gp.buttons[15].pressed) || (gp.axes[0] || 0) > 0.6;
        const y = !!(gp.buttons[3] && gp.buttons[3].pressed);
        // #548 · the Dressing Room is open: every seated pad belongs to its card; keep the edge
        // state current so the press that closes it can't fire "leave seat" or a team switch.
        if (this._room) {
          const bi = p.input._gpSwapAB ? 0 : 1;
          this._versusPrevButtons.set(key, { a: !!(gp.buttons[0] && gp.buttons[0].pressed), b: !!(gp.buttons[bi] && gp.buttons[bi].pressed), left, right, y });
          continue;
        }
        if (y && !prev.y && p.slotId !== 'P1' && p.input !== this.input) {
          prev.y = y; prev.left = left; prev.right = right;
          this._versusPrevButtons.set(key, prev);
          this._openDressingRoom(p.n);
          continue;
        }
        prev.y = y;
        // Pete, 2026-11-09 · a team's captain (its first player) picks the team's bike with LB / RB. P1's pad goes
        // through the lobby's own bumper handler (_bikePrev / _bikeNext), which does the same for P1's team.
        const lb = !!(gp.buttons[4] && gp.buttons[4].pressed), rb = !!(gp.buttons[5] && gp.buttons[5].pressed);
        if (p.input !== this.input && p.slotId !== 'P1' && this._versusCaptain(p.team) === p) {
          if (lb && !prev.lb) this._cycleVersusBike(p.team, -1);
          if (rb && !prev.rb) this._cycleVersusBike(p.team, 1);
        }
        prev.lb = lb; prev.rb = rb;
        // B on a joined pad = leave your seat (back to CONNECTED). Not the host:
        // P1's B is "back" through the step's FocusController. `b` primes true
        // so a B held from before the join can't fire on the first frame.
        const bIdx = p.input._gpSwapAB ? 0 : 1;
        const b = !!(gp.buttons[bIdx] && gp.buttons[bIdx].pressed);
        // Player 1's pad also drives the step's focus (#581): while the
        // highlight sits on the bottom bar (Back / Help / Profile …), left and
        // right walk the pills — they don't move Player 1's team.
        if (!(p.input === this.input && this._versusFocusInBar())) {
          if (left && !prev.left) this._versusSwitchTeam(p, 'A');
          if (right && !prev.right) this._versusSwitchTeam(p, 'B');
        }
        if (b && !prev.b && p.input !== this.input && p.slotId !== 'P1') { prev.b = b; this._versusPrevButtons.set(key, prev); this._versusUnseat(p); continue; }
        prev.b = b;
        prev.left = left;
        prev.right = right;
        this._versusPrevButtons.set(key, prev);
      }

      // 3) Keyboard join button: visible only when no keyboard player yet.
      //    (One physical keyboard can't serve two players — same rule as co-op.)
      const kbBtn = document.getElementById('btn-versus-join-kb');
      if (kbBtn) {
        const hasKb = this._versusPlayers.some(p => p.type === 'keyboard');
        const show = !hasKb && this._versusPlayers.length < 4;
        const disp = show ? '' : 'none';
        if (kbBtn.style.display !== disp) kbBtn.style.display = disp;
      }

      // 4) Continue button + cards.
      const contBtn = document.getElementById('btn-versus-continue');
      if (contBtn) contBtn.disabled = !this._versusTeamsValid();
      this._renderVersusCards();

      this._versusMonitorRAF = requestAnimationFrame(tick);
    };
    this._versusMonitorRAF = requestAnimationFrame(tick);
  }

  /**
   * Enumerate joinable controllers, one candidate per physical pad:
   * - gamepad: unclaimed navigator.getGamepads() pads (Xbox/Switch/USB).
   * - hid: ControllerManager pool entries + claimed-but-unowned slots.
   *   This is the PRIMARY path in Electron: the PlayStation driver flips
   *   BT DualSenses to 0x31 full-report mode at boot, which removes them
   *   from the Gamepad API entirely — their synthetics are the only
   *   button source.
   */
  /** Stable id for a HIDDevice (distinguishes identical pads). */
  _deviceKeyId(device) {
    let id = this._versusDeviceIds.get(device);
    if (!id) {
      id = this._versusNextDeviceId++;
      this._versusDeviceIds.set(device, id);
    }
    return id;
  }

  _detectVersusCandidates(pads) {
    // Even with all four seats filled, a pad can still TAKE OVER a
    // keyboard-typed P1 seat (see _versusJoinCandidate), so keep
    // detecting while that escape hatch applies.
    const p1 = this._versusPlayers[0];
    const canConvertP1 = !!(p1 && p1.type === 'keyboard');
    if (this._versusPlayers.length >= 4 && !canConvertP1) return [];
    const owned = { devices: new Set(), indices: new Set(), placeIds: new Set() };
    for (const p of this._versusPlayers) {
      if (p.type !== 'gamepad' || !p.input) continue;
      const slot = p.input._slot;
      if (slot?.hidDevice) owned.devices.add(slot.hidDevice);
      if (p.input.slotId) owned.placeIds.add(p.input.slotId);
      if (p.input.gamepadIndex !== null) owned.indices.add(p.input.gamepadIndex);
    }
    return this._detectJoinCandidates(pads, owned);
  }

  /**
   * The CONNECTED controllers that could join: live Gamepad-API pads, pooled
   * WebHID devices that are streaming, claimed-but-unowned HID slots — minus
   * everything `owned` already seats. Shared by
   * the versus step (owners = its players) and the RIDE TOGETHER host step
   * (owner = Player 1). Each candidate carries `pollGp` for a join press.
   * @param {Gamepad[]} pads
   * @param {{ devices: Set<any>, indices: Set<number>, placeIds: Set<string> }} owned
   */
  _detectJoinCandidates(pads, owned) {
    const out = [];
    const mgr = this.controllerManager;
    // #562 · joined phones that aren't seated: controllers like any other.
    // The entry carries a standard-mapping synthetic, so the screens poll it
    // exactly as they poll a pad.
    for (const entry of this.phonePool ? this.phonePool.presentableEntries() : []) {
      out.push({ kind: 'phone', key: 'phone:' + entry.n, entry, name: entry.identity.name, pollGp: entry.synthetic });
    }
    const ownedDevices = owned.devices;
    const ownedIndices = owned.indices;
    const ownedSlotIds = owned.placeIds;
    if (mgr) {
      // One candidate per physical controller (controller-core units, #607):
      // a pad's WebHID source, its live or frozen Gamepad entry and Steam's
      // XInput twin are ONE unit, so a DualSense switched on after launch is one
      // card whose poll reads a press on either source (#581), a seated pad's
      // frozen entry is no second card, and a Steam twin is never a card.
      const now = performance.now();
      for (const u of mgr.controllers()) {
        if (mgr.playerControllerSlotOf(u)) continue;   // in a PlayerControllerSlot: listed through its slot below
        const gp = u.padIndex != null ? pads[u.padIndex] : null;
        if (u.entry) {
          if (ownedDevices.has(u.entry.device)) continue;
          if (u.padIndex != null && ownedIndices.has(u.padIndex)) continue;
          // A pad that hasn't reported for a while (asleep, switched off) shows
          // again the moment a press wakes it, which matches the join hint.
          if (!u.lastReportAt || now - u.lastReportAt > 5000) continue;
          const pollGp = u.frame(pads);
          if (gp) {
            // The join claims the pad and the manager attaches this WebHID source.
            out.push({ kind: 'gamepad', key: 'gp:' + gp.index, gpIndex: gp.index, gp, device: u.entry.device, name: prettyHidName(u.entry.device), pollGp, unit: u });
          } else {
            out.push({ kind: 'hid', key: 'hid:' + this._deviceKeyId(u.entry.device), device: u.entry.device, name: prettyHidName(u.entry.device), pollGp, unit: u });
          }
          continue;
        }
        if (!gp || ownedIndices.has(gp.index)) continue;
        // Gamepad API pads. A controller Steam has captured and we can't read
        // over WebHID arrives here too, as Steam's virtual XInput pad.
        out.push({ kind: 'gamepad', key: 'gp:' + gp.index, gpIndex: gp.index, gp, name: this._prettyGamepadName(gp.id), pollGp: gp, unit: u });
      }
    } else {
      for (const gp of pads) {
        if (!gp || ownedIndices.has(gp.index)) continue;
        out.push({ kind: 'gamepad', key: 'gp:' + gp.index, gpIndex: gp.index, gp, name: this._prettyGamepadName(gp.id), pollGp: gp });
      }
    }

    if (mgr) {
      // Claimed slots holding a device no member owns — a pad that
      // activity-claimed a slot while navigating menus BEFORE this screen
      // suspended auto-claim. Joining adopts that slot.
      for (const s of mgr.playerControllerSlots) {
        if (!slotHasController(s) || !s.hidDevice) continue;
        if (ownedSlotIds.has(s.id) || ownedDevices.has(s.hidDevice)) continue;
        out.push({
          kind: 'hid',
          key: 'hidslot:' + s.id,
          device: s.hidDevice,
          slotId: s.id,
          name: prettyHidName(s.hidDevice, s.controllerLabel),
          // Its unit's input: a press on any of its sources counts.
          pollGp: s.controller ? s.controller.frame(pads) : s.synthetic,
        });
      }
    }
    return out; // all live candidates — join-time logic enforces seats
  }

  /**
   * #581 · a PlayerControllerSlot was unbound (it held a Steam Controller's
   * XInput twin, or its Steam Controller was switched off): whoever the lobby
   * seated with it gets up. Player 1 stays bound to slot P1 and falls back to the keyboard
   * until a pad claims it again.
   */
  _dropPlayerOfSlot(slotId, why = 'released') {
    this._diag(`[seat] ${slotId} ${why}: released`, 'drop-seat:' + slotId);   // log text and key kept (diag-log readers)
    const im = this._localP2InputManager;
    if (im && im.slotId === slotId) this._leaveLocalP2('Steam XInput twin');
    const p = (this._versusPlayers || []).find((x) => x.slotId === slotId && x.input !== this.input);
    if (p) this._versusUnseat(p);
  }

  /** Is the step's highlight on the bottom bar (the Help / Profile / Quit pills)? */
  _versusFocusInBar() {
    const el = this._stepFocus && this._stepFocus.focusedEl;
    return !!(el && typeof el.closest === 'function' && el.closest('#lobby-bar'));
  }

  _stopVersusMonitor() {
    if (this._versusMonitorRAF !== null) {
      cancelAnimationFrame(this._versusMonitorRAF);
      this._versusMonitorRAF = null;
    }
    if (this._versusKeyHandler) {
      window.removeEventListener('keydown', this._versusKeyHandler);
      this._versusKeyHandler = null;
    }
    this._versusPrevButtons.clear();
  }

  /**
   * Join a detected candidate as the next player. Handles all three
   * sources: Gamepad API pads (explicit slot claim), WebHID devices
   * (explicit HID claim or adopting the slot a pre-screen activity-claim
   * landed on), and Steam Input controllers (handle-bound InputManager,
   * no slot involved).
   */
  _versusJoinCandidate(c) {
    // #909 review · Player 1's phone-or-controller prompt is up: a press takes Player 1, it seats nobody.
    if (this.seatHold && this.seatHold()) return;
    const mgr = this.controllerManager;
    const p1 = this._versusPlayers[0];
    const seatsLeft = this._versusPlayers.length < 4;
    // Escape hatch: a keyboard-typed P1 is a placeholder seat. When no
    // regular seat/slot is available, a joining pad TAKES OVER P1 —
    // P1's InputManager is permanently bound to slot P1, so claiming the
    // pad there makes it Player 1's controller directly. This is how
    // "keyboard + 4 pads" resolves to a full 4-pad roster.
    const canConvertP1 = !!(p1 && p1.type === 'keyboard' && mgr);
    if (!seatsLeft && !canConvertP1) {
      this._diag(`[versus] join ignored (roster full): ${c.name}`);
      return;
    }

    const convertP1 = (claimFn) => {
      // Pad may sit on another slot from a pre-screen activity claim —
      // move it home to P1.
      if (c.slotId && c.slotId !== 'P1') leavePlace(mgr, c.slotId);
      if (slotIn(mgr, 'P1')) return false;
      if (!claimFn()) return false;
      p1.type = 'gamepad';
      p1.name = c.name;
      p1.gpIndex = this.input.gamepadIndex;
      if (c.kind === 'hid') {
        this.input.motionEnabled = true;
        this.input.startTiltCalibration();
      }
      this._diag(`[versus] keyboard P1 seat taken over by ${c.name}`);
      analytics.trackEvent('versus_player_joined', { source: c.kind, players: this._versusPlayers.length, p1_takeover: true });
      return true;
    };

    // #458 item 2: an empty P1 (keyboard placeholder) is the first seat a pad
    // fills, not the last one.
    const seat = versusJoinSeat(this._versusPlayers, {
      p1SlotEmpty: !!(mgr && !slotIn(mgr, 'P1')),
      kind: c.kind,
    });
    if (seat.takeP1 && canConvertP1) {
      const took = c.kind === 'hid'
        ? convertP1(() => bindHidDeviceIn(mgr, 'P1', c.device))
        : (c.gp ? convertP1(() => bindGamepadIn(mgr, 'P1', c.gp)) : false);
      if (took) return;
    }

    const usedSlots = new Set(this._versusPlayers.map(p => p.slotId).filter(Boolean));
    usedSlots.add('P1'); // regular joiners never take P1's slot (see convertP1)
    let input = null;
    let slotId = null;
    let gpIndex = null;

    if (c.kind === 'phone') {
      // #562 · a phone brings its own InputManager; no slot. It never takes
      // over a keyboard Player 1 (that seat is bound to slot P1).
      if (!seatsLeft) { this._diag(`[versus] join ignored (roster full): ${c.name}`); return; }
      // #908 · its phone controller takes a place like a pad's (never P1, as regular joiners).
      input = c.entry.attach(undefined, ['P2', 'P3', 'P4'].filter((id) => !usedSlots.has(id)));
    } else if (c.kind === 'hid') {
      let slot = null;
      if (seatsLeft) {
        if (c.slotId && !usedSlots.has(c.slotId)) {
          // Adopt the slot ingestFrame claimed before this screen opened
          // (still claimed: a failed P1 takeover releases it).
          slot = mgr ? slotIn(mgr, c.slotId) : null;
          if (!slotHasController(slot)) slot = null;
        }
        if (!slot && mgr) {
          for (const id of ['P2', 'P3', 'P4']) {
            if (usedSlots.has(id)) continue;
            slot = bindHidDeviceIn(mgr, id, c.device);
            if (slot) break;
          }
        }
      }
      if (!slot) {
        if (canConvertP1 && convertP1(() => bindHidDeviceIn(mgr, 'P1', c.device))) return;
        this._diag(`[versus] join ignored (no free slot): ${c.name}`);
        return;
      }
      slotId = slot.id;
      input = new InputManager({
        manager: mgr,
        slotId,
        enableKeyboard: false,
        enableMotion: false,
        enableTouch: false,
      });
      // HID pads carry gyro (that's why they're in 0x31 mode) — arm it.
      input.motionEnabled = true;
      input.startTiltCalibration();
    } else { // 'gamepad'
      if (seatsLeft) {
        for (const s of (mgr ? mgr.playerControllerSlots : [])) {
          if (s.gamepadIndex === c.gpIndex && !usedSlots.has(s.id)) { slotId = s.id; break; }
        }
        if (!slotId && mgr) {
          for (const id of ['P2', 'P3', 'P4']) {
            if (usedSlots.has(id)) continue;
            if (bindGamepadIn(mgr, id, c.gp)) { slotId = id; break; }
          }
        }
      }
      if (!slotId) {
        if (canConvertP1 && convertP1(() => bindGamepadIn(mgr, 'P1', c.gp))) return;
        this._diag(`[versus] join ignored (no free slot): ${c.name}`);
        return;
      }
      gpIndex = c.gpIndex;
      const gpSlot = slotIn(mgr, slotId);
      input = new InputManager({
        manager: mgr,
        slotId,
        enableKeyboard: false,
        enableMotion: false,
        enableTouch: false,
      });
      // The pad's WebHID entry rode along (the bind attached it): it
      // carries the gyro, so arm it as a HID join would (#581).
      if (gpSlot && gpSlot.hidDevice) {
        input.motionEnabled = true;
        input.startTiltCalibration();
      } else if (this.motionActive) input.motionEnabled = true;
    }

    input.suppressGamepadLean = !this.joystickActive;
    // #646: the joiner's own controller's settings (stick / gyro / feel) on top.
    if (c.kind !== 'phone') this.applySeatControllerSettings({ n: seat.n ?? this._versusPlayers.length + 1, input, type: 'gamepad', slotId });

    const n = seat.n ?? this._versusPlayers.length + 1;
    this._versusPlayers.push(this._versusAttach({
      n,
      type: 'gamepad',
      gpIndex,
      slotId,
      name: c.name,
      input,
    }));
    this._versusPlayers.sort((a, b) => a.n - b.n);
    this._orderLabTeams();
    if (c.kind === 'phone') c.entry.host.setLabel('Player ' + n);
    this._diag(`[versus] ${c.name} joined as player ${n} (${c.kind}${slotId ? ', slot ' + slotId : ''})`);
    analytics.trackEvent('versus_player_joined', {
      source: c.kind,
      players: this._versusPlayers.length,
    });
  }

  /** Join the (single) keyboard player. */
  _versusJoinKeyboard() {
    if (this._versusPlayers.length >= 4) return;
    if (this._versusPlayers.some(p => p.type === 'keyboard')) return;
    const input = new InputManager({
      enableKeyboard: true,
      enableMotion: false,
      enableTouch: false,
    });
    this._versusPlayers.push(this._versusAttach({
      n: lowestFreePlayerNumber(this._versusPlayers) ?? this._versusPlayers.length + 1,
      type: 'keyboard',
      gpIndex: null,
      slotId: null,
      name: 'KEYBOARD',
      input,
    }));
    this._versusPlayers.sort((a, b) => a.n - b.n);
    this._orderLabTeams();
    analytics.trackEvent('versus_player_joined', {
      source: 'keyboard',
      players: this._versusPlayers.length,
    });
  }

  /** Move a player to `team` if that side has room. */
  _versusSwitchTeam(player, team) {
    if (player.team === team) return;
    const mgr = this.controllerManager;
    const labTeam = this._versusLabTeam(team);
    if (mgr && labTeam && player.player) {
      // The lab holds the limit: a full team takes nobody.
      if (!mgr.movePlayerToTeam(player.player, labTeam)) return;
      player._teamLetter = team;
      this._orderLabTeams();
      return;
    }
    const size = this._versusPlayers.filter(p => p.team === team).length;
    if (size >= 2) return;
    player._teamLetter = team;
  }

  // ── Versus teams live in the lab (controller-core 0.12 Teams, lab #176) ──
  //
  // Team A is the lab's first team (T1) and Team B its second (T2). Every rider
  // on the versus roster has a lab Player on one of them, and a rider's `team`
  // ('A' | 'B') is read from that player. A rider with a controller in a place
  // (P1–P4) is the player of that PlayerControllerSlot; a keyboard, a phone, a
  // Steam Input controller and a bot have no slot, so the game adds a player
  // for them (`addPlayer`). Order in a team is the lab's too: the lowest
  // player number first (the Captain), kept by _orderLabTeams.
  //
  // The lab is one team of two outside Versus (game.js). Entering the versus
  // step makes it two teams of two; leaving the step, or coming back from the
  // race, makes it one of two again. Lowering the limit removes nobody: a
  // controller that rode on the second team keeps its slot.

  /** The lab team behind 'A' / 'B' (null with no manager, or outside Versus). */
  _versusLabTeam(letter) {
    const mgr = this.controllerManager;
    if (!mgr || !this._versusLab) return null;
    const number = letter === 'B' ? 2 : 1;
    return mgr.teams.find((t) => t.number === number) || null;
  }

  /** The roster member a lab player is, or null. */
  _versusMemberOf(player) {
    return (player && this._versusPlayers.find((p) => p.player === player)) || null;
  }

  /** A team's first player (its Captain): the lab team's order 0. */
  _versusCaptain(letter) {
    const t = this._versusLabTeam(letter);
    const first = t ? t.players.map((pl) => this._versusMemberOf(pl)).find(Boolean) : null;
    return first || this._versusPlayers.find((q) => q.team === letter) || null;
  }

  /** Entering the versus step: two teams of up to two, and nobody on them yet. */
  _beginVersusTeams() {
    const mgr = this.controllerManager;
    this._endVersusTeams();
    if (!mgr || !mgr.configureTeams) return;
    // A controller that took a place other than P1 before this screen is not on
    // the roster: its slot is unbound, so it is Available and joins with a press
    // like every other controller here (and the lab's teams hold only riders).
    for (const s of mgr.playerControllerSlots) if (s.id !== 'P1') mgr.unbindPlayerControllerSlot(s, { reason: 'game' });
    // A rider whose controller goes keeps their place on the team (Player 1 on
    // the keyboard has no slot at all).
    mgr.removePlayerWhenLastPlayerControllerSlotUnbound = false;
    mgr.configureTeams({ maxTeams: 2, maxPlayersPerTeam: 2 });
    this._versusLab = true;
  }

  /**
   * Leaving Versus (Back out of the step, or back from the race): one team of
   * up to two again. Nobody is unbound: the lab keeps the second team while it
   * has players. The players the game added for riders with no slot go.
   */
  _endVersusTeams() {
    if (!this._versusLab) return;
    const mgr = this.controllerManager;
    // What the roster said, kept for anything that still reads it.
    for (const p of this._versusPlayers) { p._teamLetter = p.team; p.player = null; }
    this._versusLab = false;
    if (!mgr) return;
    for (const pl of mgr.players) if (!pl.playerControllerSlots.length) mgr.removePlayer(pl);
    mgr.removePlayerWhenLastPlayerControllerSlotUnbound = true;
    // One team of up to two, with Player 1's controller first on it. With Player 1 on the
    // keyboard the team keeps a place free, so the controller Player 1 picks up next still
    // has a team with room. The rest stay on the second team with their slots (they
    // watch); the lab drops that team once it is empty.
    backToOneTeam(mgr);
    this._orderLabTeams();
  }

  /**
   * Give a roster member its lab Player and its `team`. `letter` names the
   * team ('A' | 'B'); without it the lab's placement rule picks (the first
   * empty team, else the one with fewer players that has room: the rule this
   * screen always had).
   */
  _versusAttach(member, letter = null) {
    const mgr = this.controllerManager;
    const sizeA = this._versusPlayers.filter(p => p.team === 'A').length;
    const sizeB = this._versusPlayers.filter(p => p.team === 'B').length;
    member._teamLetter = letter || (sizeB < sizeA ? 'B' : 'A');   // read only when there is no lab player
    member.player = null;
    Object.defineProperty(member, 'team', {
      enumerable: true, configurable: true,
      get() { const t = this.player && this.player.team; return t ? (t.number === 2 ? 'B' : 'A') : this._teamLetter; },
    });
    if (!mgr || !this._versusLab) return member;
    // #908 · a phone rider's player is its phone controller's slot's (the member keeps no slotId).
    const phoneEntry = !member.slotId && member.input && member.input.phoneOnly && this.phonePool ? this.phonePool.entryForInput(member.input) : null;
    const phonePlace = phoneEntry ? phoneEntry.placeId : null;
    const slot = member.slotId ? slotIn(mgr, member.slotId) : (phonePlace ? slotIn(mgr, phonePlace) : null);
    const team = letter ? this._versusLabTeam(letter) : null;
    let player = slot ? slot.player : null;
    if (!player) {
      // No slot: Player 1 on the keyboard keeps number 1 (a controller bound in
      // place P1 later is this player's); the rest get numbers no place has.
      player = member.slotId === 'P1'
        ? mgr.addPlayer({ number: 1, ...(team ? { team } : {}) })
        : mgr.addPlayer({ id: 'V' + member.n, number: 100 + member.n, ...(team ? { team } : {}) });
    } else if (team && player.team !== team) {
      mgr.movePlayerToTeam(player, team);
    }
    member.player = player || null;
    return member;
  }

  /**
   * Keep each lab team in the game's order: the lowest player number first.
   * In Versus that is the roster's number; outside it, the place's (P1 before
   * P2, so Player 1's controller is first on the co-op team).
   */
  _orderLabTeams() {
    const mgr = this.controllerManager;
    if (!mgr || !mgr.teams || this._orderingTeams) return;
    this._orderingTeams = true;
    try {
      const key = (pl) => {
        const m = this._versusLab ? this._versusMemberOf(pl) : null;
        return m ? m.n : (this._versusLab ? 1000 : 0) + pl.number;
      };
      for (const t of mgr.teams) {
        const want = t.players.slice().sort((a, b) => key(a) - key(b));
        want.forEach((pl, i) => { if (t.players[i] !== pl) mgr.movePlayerToTeam(pl, t, { order: i }); });
      }
    } finally { this._orderingTeams = false; }
  }

  /**
   * A press bound a slot for a player the roster does not know (the race is
   * on, and a press binds again). When the place is a rider's whose own
   * controller went, that controller is the rider's now: as before, the
   * rider's input follows the place.
   */
  _versusOnSlotBound(slot) {
    const mgr = this.controllerManager;
    if (!this._versusLab || !mgr || !slot || !slot.player) return;
    if (this._versusMemberOf(slot.player)) return;
    const m = this._versusPlayers.find((p) => p.slotId === slot.id && p.player && !p.player.playerControllerSlots.length);
    if (!m) return;
    const team = m.player.team;
    mgr.removePlayer(m.player);
    m.player = slot.player;
    if (team && slot.player.team !== team) mgr.movePlayerToTeam(slot.player, team);
    this._orderLabTeams();
  }

  /**
   * Every team is full, so the lab refused a press. During the race that press
   * is a rider picking a controller up (Player 1 leaving the keyboard, or a
   * rider whose controller went): bind it for the first such rider, in place
   * order, which is the place the press took before teams.
   */
  _versusOnRefused(controller) {
    const mgr = this.controllerManager;
    if (!this._versusLab || !mgr || !controller || !mgr.bindPlayerControllerSlotOnPress) return;
    const waiting = this._versusPlayers
      .filter((p) => p.slotId && p.player && !p.player.playerControllerSlots.length && !slotIn(mgr, p.slotId))
      .sort((a, b) => placeNumber(a.slotId) - placeNumber(b.slotId));
    if (waiting[0]) mgr.bindPlayerControllerSlot(waiting[0].player, controller, { how: 'press' });
  }

  _versusTeamsValid() {
    const a = this._versusPlayers.filter(p => p.team === 'A').length;
    const b = this._versusPlayers.filter(p => p.team === 'B').length;
    return a >= 1 && a <= 2 && b >= 1 && b <= 2;
  }

  /** Teams payload for onVersusReady: two entries, A then B. */
  _versusTeams() {
    const member = (p) => ({
      n: p.n,   // #548: the player number keys their look (js/player-look.js)
      input: p.input,
      type: p.type,
      slotId: p.slotId,
      name: p.name,
      // The seat card's own name ("Steam Controller"), for messages in sentences.
      label: (() => { try { return this._versusIdentity(p).shortName || null; } catch { return null; } })(),
      isP1: p.slotId === 'P1',
    });
    // Who rides which bike, and in which order: the lab's teams (order 0 is the Captain).
    const riders = (letter) => {
      const t = this._versusLabTeam(letter);
      const fromRoster = this._versusPlayers.filter(p => p.team === letter);
      const fromLab = t ? t.players.map((pl) => this._versusMemberOf(pl)).filter(Boolean) : null;
      return fromLab && fromLab.length === fromRoster.length ? fromLab : fromRoster;
    };
    return [
      { id: 'A', bike: this._versusBikes.A, members: riders('A').map(member) },
      { id: 'B', bike: this._versusBikes.B, members: riders('B').map(member) },
    ];
  }

  /**
   * Re-render the versus seats when membership/teams/candidates change
   * (dirty-checked). #428: two kit <uf-team>s of <uf-player-controller>s — seated players,
   * then joinable controllers offered for the open seats ("press ✕ to join",
   * clickable; their own A press also joins via the monitor's edge poll),
   * then open seats — and a <uf-controller-roster> strip under them listing
   * EVERY controller the step can see (a fifth one used to appear nowhere).
   */
  _renderVersusCards() {
    const candidates = this._versusCandidates || [];
    const key = this._versusPlayers.map(p => `${p.n}:${p.team}:${p.name}:${p.slotId || ''}:${p.type === 'bot' ? '' : this._personKey(p.n)}`).join('|')
      + '§' + candidates.map(c => `${c.key}:${c.name}`).join('|');
    if (key === this._versusLastCardsKey) return;
    this._versusLastCardsKey = key;
    // tandemonium-diag.log: what the screen offers (the TV has no console).
    this._diag('[versus] seats: ' + (this._versusPlayers.map(p => `P${p.n}=${p.name}(${p.type}${p.slotId ? ',' + p.slotId : ''})`).join(' ') || '-')
      + ' | joinable: ' + (candidates.map(c => `${c.name}(${c.kind}${c.gpIndex != null ? ',gp' + c.gpIndex : ''}${c.device ? ',hid:' + (c.device.productName || '?') : ''}${c.slotId ? ',' + c.slotId : ''})`).join(' ') || '-'), 'versus-seats');

    // Offer joinable controllers to the emptier team first (mirrors the team
    // auto-assignment a join will actually make).
    const roomIn = (team) => 2 - this._versusPlayers.filter(p => p.team === team).length;
    const joinFor = { A: [], B: [] };
    let roomA = roomIn('A'), roomB = roomIn('B');
    for (const c of candidates) {
      const sizeA = this._versusPlayers.filter(p => p.team === 'A').length + joinFor.A.length;
      const sizeB = this._versusPlayers.filter(p => p.team === 'B').length + joinFor.B.length;
      if (roomB > 0 && (sizeB < sizeA || roomA <= 0)) { joinFor.B.push(c); roomB--; }
      else if (roomA > 0) { joinFor.A.push(c); roomA--; }
    }

    const glyph = (id) => `<uf-controller-glyph size="sm" button="confirm" family="${id.glyphFamily}"${id.swapAB ? ' swap' : ''}></uf-controller-glyph>`;
    for (const team of ['A', 'B']) {
      const box = document.getElementById(`versus-team-${team.toLowerCase()}`);
      if (!box) continue;
      const tone = team === 'A' ? 'team-a' : 'team-b';
      const seats = [];
      for (const p of this._versusPlayers.filter(pl => pl.team === team)) {
        const id = this._versusIdentity(p);
        const seat = document.createElement('uf-player-controller');
        Object.assign(seat, { position: `Player ${p.n}`, tone, state: 'joined', badge: `P${p.n}` }, p.type === 'bot' ? { who: id.shortName } : this._seatWho(p.n, id.shortName));
        seats.push(seat);
      }
      for (const c of joinFor[team]) {
        const id = this._versusIdentity(c);
        const seat = document.createElement('uf-player-controller');
        Object.assign(seat, { position: team === 'A' ? 'Join team blue' : 'Join team red', tone, who: id.shortName, state: 'candidate', hint: `press ${glyph(id)} to join` });
        seat.addEventListener('click', () => this._versusJoinCandidate(c));
        seats.push(seat);
      }
      while (seats.length < 2) {
        const seat = document.createElement('uf-player-controller');
        Object.assign(seat, { position: 'Open seat', tone, who: 'Open', state: 'open', hint: 'press <uf-controller-glyph size="sm" button="confirm"></uf-controller-glyph> on any controller' });
        seats.push(seat);
      }
      box.querySelectorAll(':scope > uf-player-controller').forEach((el) => el.remove());
      box.append(...seats);
    }
    this._renderVersusControllers(candidates);
    this._renderWardrobeButtons('versus-wardrobe', this._versusPlayers.filter((p) => p.type !== 'bot'), this.versusStep);
  }

  /**
   * What to call a versus player or candidate, and which prompts to draw for
   * it — core's identity (shortName, glyphFamily, swapAB), from whatever the
   * versus detection knows about it: a manager slot, a Gamepad-API pad, a
   * WebHID device, or the keyboard.
   */
  /** #562 · a seat gave its phone back: it is a free controller again. */
  _releasePhone(input) {
    const e = this.phonePool && input && input.phoneOnly ? this.phonePool.entryForInput(input) : null;
    if (e) e.release();
  }

  _versusIdentity(x) {
    if (x.type === 'keyboard') return KEYBOARD_IDENTITY;
    // #562 · a phone (a candidate, or a seat riding with one): generic prompts.
    const phone = x.kind === 'phone' ? x.entry : (x.input && x.input.phoneOnly && this.phonePool ? this.phonePool.entryForInput(x.input) : null);
    if (phone) return identityOf(null, phone.identity.name);
    if (x.type === 'bot') return identityOf(null, 'Bot');
    if (x.kind === 'gamepad' && x.gp) return identifyGamepadId(x.gp.id);
    if (x.kind === 'hid' && x.device) return hidDeviceIdentity(x.device) || identifyHidDevice(x.device);
    if (x.slotId === 'P1' && x.input === this.input) {
      const p1 = this._p1Identity();
      if (p1 && (p1.entry || p1.glyphFamily !== 'generic')) return p1;
    }
    const mgr = this.controllerManager;
    if (x.slotId && mgr && mgr.playerControllerSlotIdentity) {
      const id = slotIdentityHidFirst(slotIn(mgr, x.slotId), (s) => mgr.playerControllerSlotIdentity(s));
      if (id.entry || id.glyphFamily !== 'generic') return id;
    }
    const pads = (navigator.getGamepads && navigator.getGamepads()) || [];
    const pad = x.gpIndex != null ? pads[x.gpIndex] : null;
    if (pad) return identifyGamepadId(pad.id);
    return identityOf(null, x.name ? x.name.charAt(0) + x.name.slice(1).toLowerCase() : 'Controller');
  }

  /**
   * The versus controller strip: every controller this step can see — seated
   * players (badge P1–P4 in team colour) and every joinable controller
   * ("press ✕ to join", or "seats full" once four are seated). Rows use the
   * shape core's controllerRoster() returns, built from versus's own
   * detection.
   */
  _renderVersusControllers(candidates) {
    const strip = document.getElementById('versus-roster');
    if (!strip) return;
    const connection = (x) => (x.type === 'keyboard' ? 'keyboard'
      : (x.kind === 'hid' || (x.input && x.input._slot && x.input._slot.hidDevice)) ? 'webhid' : 'gamepad');
    const rows = [];
    for (const p of this._versusPlayers) {
      const id = this._versusIdentity(p);
      rows.push({
        key: 'p' + p.n, name: id.name, shortName: id.shortName, glyphFamily: id.glyphFamily, swapAB: id.swapAB,
        slotted: true, player: p.n, connection: connection(p), person: p.type === 'bot' ? null : this.seatPerson(p.n),
        position: { team: p.team === 'A' ? 'a' : 'b', role: 'player', label: `P${p.n}`, tone: p.team === 'A' ? 'team-a' : 'team-b' },
      });
    }
    for (const c of candidates) {
      const id = this._versusIdentity(c);
      rows.push({ key: c.key, name: id.name, shortName: id.shortName, glyphFamily: id.glyphFamily, swapAB: id.swapAB, slotted: false, player: null, position: null, connection: connection(c) });
    }
    strip.labels = ROSTER_LABELS;   // ui 0.8: "seats", not the kit's default "slots"
    strip.rows = rows;
  }

  /**
   * The room screen's handler for the partner (or this seat) dropping for good: say why, then
   * back to the role screen. Shared by the room step and the return from a ride. Returns the
   * transport it watches.
   */
  _watchRoomDrop() {
    const roomNet = this.net;
    roomNet.onDisconnected = (reason) => {
      if (this.net !== roomNet) return;   // a newer room already replaced this one
      const waitText = document.getElementById('level-wait-text');
      const hostStatus = document.getElementById('host-status');
      // This device lost its seat (the room was opened somewhere else): say that, not "partner".
      const why = roomNet._evicted ? (reason || 'This room was opened somewhere else')
        : reason === PARTNER_LEFT_REASON ? reason : 'Partner disconnected';
      if (waitText) { waitText.textContent = why; waitText.style.display = ''; }
      if (hostStatus) { hostStatus.textContent = why; hostStatus.className = 'conn-status error'; }
      document.getElementById('btn-start-ride').style.display = 'none';
      this._setRoomSeat('partner', { who: 'LEFT', dev: 'disconnected', state: 'open' });
      setTimeout(() => {
        // Only this room's transport, and only if the lobby is still on it (not a fresh room).
        if (!this._roomSession.dropIfCurrent(roomNet)) return;
        this._showStep(this.roleStep);
      }, 2000);
    };
    return roomNet;
  }

  showRoom(net, role) {
    // Called by game.js _returnToRoom() after a ride together: back to level select
    this.net = net;
    this._roomRole = role;
    this._pendingMode = 'multiplayer';
    this._partnerIdle.heard(); this._activity.mark();   // #694 F: they just rode with us

    this.lobbyEl.style.display = '';
    if (this._previewModel) this._startPreviewLoop();

    this._syncRoomSeats(role);

    // After a ride together both land on level select (Pete, 2026-10-23): the
    // captain picks the next level, the stoker waits. The captain also sends
    // PLAY_GAME so a stoker on an older build leaves its room step.
    this._showRoomLevelsStep();
    if (role === 'captain' && this.net && this.net.connected) {
      this.net.sendProfile(RoomProtocol.playGame());
      this.net.sendProfile(RoomProtocol.difficultySync(this.selectedDifficulty));
    }

    // Delay gamepad init to let held buttons from game controls release
    setTimeout(() => this._startGamepadNav(), 500);

    // Refresh achievements and bike unlock state earned during the ride
    if (this._achievements) this._achievements.reload();
    this._renderAchievements();
    this._applyPresetToPreview();

    // Ensure game overlays don't block room UI on mobile
    const victoryEl = document.getElementById('victory-overlay');
    if (victoryEl) victoryEl.classList.remove('visible');
    const gameoverEl = document.getElementById('game-over-overlay');
    if (gameoverEl) gameoverEl.style.display = 'none';
    // Re-sync toggle button states after returning from ride
    this._checkPermissionStates();

    // Re-register the room handler (game.js replaced it during gameplay)
    this.net.onProfileReceived = (profile) => this._handleRoomMessage(profile);

    // Replay any messages buffered during the rejoin delay
    for (const msg of this._roomSession.takeQueued()) this._handleRoomMessage(msg);

    // Send current bike preset and profile to partner on re-entry
    if (this.net.connected) {
      this.net.sendProfile(RoomProtocol.bikeSync(this.selectedPresetKey));
      this._sendRoomProfile();
      this._sendNoCamera();
    }

    // Re-register disconnect handler for room
    const roomNet = this._watchRoomDrop();

    // Back from a ride whose transport already gave up or lost its seat: its onDisconnected
    // has fired (into the game) and will not fire again, so this room would sit on
    // "Reconnecting…" for good. Lost the seat: say so and leave. Gave up: try once more —
    // a fresh reconnect cycle that ends in this handler if it fails again.
    if (!roomNet.connected) {
      if (roomNet._evicted) roomNet.onDisconnected(`This room was opened somewhere else`);
      else if (roomNet._gaveUp) roomNet.retryConnection();
    }

    // Refresh carousel visual on re-entry
    this._applyPresetToPreview();
  }

  // ── Gamepad code spinners ─────────────────────────────────────

  _showSpinners(show) {
    const spinnerWrap = document.getElementById('gamepad-code-spinners');
    const inputWrap = document.querySelector('.room-code-join-wrap');
    if (!spinnerWrap || !inputWrap) return;
    // Desktop/TV (#428): the kit keypad replaces the spinners. The step's
    // spatial focus drives its keys (_applyStepSpatialFocus); Done joins.
    const tvJoin = document.getElementById('join-tv');
    if (tvJoin && this._tvQuery && this._tvQuery.matches) {
      this._spinnerActive = false;
      spinnerWrap.style.display = 'none';
      inputWrap.style.display = show ? 'none' : '';
      tvJoin.classList.toggle('on', show);
      const joinBtn = document.getElementById('btn-join');
      if (joinBtn) joinBtn.style.display = show ? 'none' : '';
      if (show) {
        const code = /** @type {any} */ (document.getElementById('join-code-tv'));
        if (code) code.clear();
        this._applyStepSpatialFocus(this.joinStep);
      }
      return;
    }
    if (tvJoin) tvJoin.classList.remove('on');
    this._spinnerActive = show;
    spinnerWrap.style.display = show ? '' : 'none';
    inputWrap.style.display = show ? 'none' : '';
    // Hide JOIN button, status, back button when spinners are active
    const joinBtn = document.getElementById('btn-join');
    if (joinBtn) joinBtn.style.display = show ? 'none' : '';
    const joinStatus = document.getElementById('join-status');
    if (joinStatus) joinStatus.style.display = show ? 'none' : '';
    const backBtn = document.getElementById('btn-back-role-join');
    if (backBtn) backBtn.style.display = show ? 'none' : '';
    const backHint = document.getElementById('gamepad-back-hint');
    if (backHint) backHint.style.visibility = show ? 'hidden' : '';
    // Set controller-appropriate button icons (PS: ✕/◯, Xbox: A/B)
    if (show) {
      const submitIcon = document.getElementById('spinner-submit-icon');
      const backIcon = document.getElementById('spinner-back-icon');
      if (submitIcon && backIcon && this.input) {
        const gpId = this.input._gpName || '';
        const info = ControllerRegistry.identifyFromGamepadId(gpId);
        const isPS = info && info.protocol === 'dualsense';
        const isXbox = info && info.protocol === 'xbox';
        if (isPS) {
          submitIcon.innerHTML = '\u2715';
          submitIcon.style.color = '#4a9df8';
          submitIcon.style.borderColor = '#4a9df8';
          submitIcon.style.borderRadius = '50%';
          backIcon.innerHTML = '\u25EF';
          backIcon.style.color = '#ff6b81';
          backIcon.style.borderColor = '#ff6b81';
          backIcon.style.borderRadius = '50%';
        } else if (isXbox) {
          submitIcon.innerHTML = 'A';
          backIcon.innerHTML = 'B';
        } else {
          // Diamond indicator: always bottom=confirm, right=back
          // The button swap already remaps indices so bottom press = confirm on all controllers
          submitIcon.innerHTML = this._makeDiamondHTML('bottom');
          submitIcon.style.border = 'none';
          backIcon.innerHTML = this._makeDiamondHTML('right');
          backIcon.style.border = 'none';
        }
      }
      // Copy status from main join-status into spinner status area
      const mainStatus = document.getElementById('join-status');
      const spinnerStatus = document.getElementById('spinner-status');
      if (mainStatus && spinnerStatus) {
        spinnerStatus.textContent = mainStatus.textContent;
        spinnerStatus.className = mainStatus.className;
        spinnerStatus.style.display = mainStatus.textContent ? '' : 'none';
      }
    }
    if (show) {
      if (!this._spinnerReshow) {
        this._spinnerSlot = 0;
        this._spinnerValues = [0, 0, 0, 0];
      }
      this._spinnerReshow = false;
      this._updateSpinnerDisplay();
      this._applySpinnerFocus();
    }
  }

  _updateSpinnerDisplay() {
    const slots = document.querySelectorAll('#gamepad-code-spinners .code-spinner');
    slots.forEach((slot, i) => {
      const charEl = slot.querySelector('.spinner-char');
      charEl.textContent = this._spinnerChars[this._spinnerValues[i]];
      slot.classList.toggle('active', this._spinnerActive && i === this._spinnerSlot);
    });
    // Always highlight JOIN when spinners are active (A submits from anywhere)
    const joinBtn = document.getElementById('btn-join');
    joinBtn.classList.toggle('gamepad-focus', this._spinnerActive);
  }

  _applySpinnerFocus() {
    this._clearFocusHighlight();
    this._updateSpinnerDisplay();
  }

  _spinnerCycleChar(dir) {
    const len = this._spinnerChars.length;
    this._spinnerValues[this._spinnerSlot] = (this._spinnerValues[this._spinnerSlot] + dir + len) % len;
    this._updateSpinnerDisplay();
  }

  _spinnerStartRepeat(dir) {
    this._spinnerStopRepeat();
    this._spinnerCycleChar(dir);
    this._spinnerRepeatTimer = setTimeout(() => {
      this._spinnerRepeatInterval = setInterval(() => this._spinnerCycleChar(dir), 120);
    }, 250);
  }

  _spinnerStopRepeat() {
    if (this._spinnerRepeatTimer) { clearTimeout(this._spinnerRepeatTimer); this._spinnerRepeatTimer = null; }
    if (this._spinnerRepeatInterval) { clearInterval(this._spinnerRepeatInterval); this._spinnerRepeatInterval = null; }
  }

  _spinnerSubmit() {
    const code = 'TNDM-' + this._spinnerValues.map(i => this._spinnerChars[i]).join('');
    // Show connecting status in spinner area
    const spinnerStatus = document.getElementById('spinner-status');
    if (spinnerStatus) {
      spinnerStatus.textContent = 'Connecting...';
      spinnerStatus.className = 'conn-status';
      spinnerStatus.style.display = '';
    }
    this._joinRoom(code);
  }

  _setSpinnerValuesFromCode(code) {
    // Parse last 4 chars into spinner indices
    const suffix = code.slice(-4);
    for (let i = 0; i < 4; i++) {
      const ch = suffix[i] ? suffix[i].toUpperCase() : 'A';
      const idx = this._spinnerChars.indexOf(ch);
      this._spinnerValues[i] = idx >= 0 ? idx : 0;
    }
  }

  // ── Gamepad navigation ──────────────────────────────────────

  _startGamepadNav() {
    // Prime edge-detect flags from current gamepad state so held buttons
    // from a previous screen don't fire, but fresh presses work immediately.
    this._gpPrevUp = false;
    this._gpPrevDown = false;
    this._gpPrevA = false;
    this._gpPrevB = false;
    this._gpPrevLeft = false;
    this._gpPrevRight = false;
    this._gpPrevLB = false;
    this._gpPrevRB = false;
    if (this.menuInput && this.menuInput.gamepadConnected) {
      const gp = this.menuInput.getGamepadState();
      if (gp) {
        this._gpPrevUp = (gp.buttons[12] && gp.buttons[12].pressed) || gp.axes[1] < -0.5;
        this._gpPrevDown = (gp.buttons[13] && gp.buttons[13].pressed) || gp.axes[1] > 0.5;
        this._gpPrevLB = gp.buttons[4] && gp.buttons[4].pressed;
        this._gpPrevRB = gp.buttons[5] && gp.buttons[5].pressed;
        const btns = this._gpButtons(gp);
        this._gpPrevA = btns.a;
        this._gpPrevB = btns.b;
        this._gpPrevLeft = (gp.buttons[14] && gp.buttons[14].pressed) || gp.axes[0] < -0.5;
        this._gpPrevRight = (gp.buttons[15] && gp.buttons[15].pressed) || gp.axes[0] > 0.5;
      }
    }
    // Set up the spatial step focus for the current step on (re)start — initial
    // load and show() set _currentStep directly without going through
    // _showStep, so the highlight + d-pad/stick nav need seeding here too (#318).
    this._applyStepSpatialFocus(this._currentStep);
    // Singleton RAF loop: _startGamepadNav runs again on every re-entry from
    // gameplay (show()), so cancel any prior loop first. Otherwise the loops
    // accumulate and each frame polls the pad N times, double-firing confirms
    // (e.g. opening the profile popup AND advancing the step in one press). (#332)
    if (this._pollRafId) cancelAnimationFrame(this._pollRafId);
    this._pollGamepadNav();
  }

  _updateBackHint(step) {
    const hint = document.getElementById('gamepad-back-hint');
    if (!hint) return;
    const hasBack = this._stepBack.get(step);
    const hasGamepad = this.input && this.input.gamepadConnected;

    if (hasBack && hasGamepad) {
      const icon = document.getElementById('gamepad-back-icon');
      const gpId = this.input._gpName || '';
      const info = ControllerRegistry.identifyFromGamepadId(gpId);
      const isPS = info && info.protocol === 'dualsense';
      const isXbox = info && info.protocol === 'xbox';
      if (isPS) {
        icon.innerHTML = '\u25EF';
        icon.style.color = '#ff6b81';
      } else if (isXbox) {
        icon.innerHTML = 'B';
        icon.style.color = '#ff4444';
      } else {
        // Universal 4-dot diamond for Switch Pro, GameSir, and generic controllers
        // Always right=back — the button swap remaps indices so this is correct for all
        icon.innerHTML = this._makeDiamondHTML('right');
      }

      hint.style.visibility = 'visible';
    } else {
      hint.style.visibility = 'hidden';
    }
  }

  _updateCardHeader(step) {
    const header = document.getElementById('lobby-card-header');
    if (!header) return;
    const codeEl = document.getElementById('room-code-display');
    const code = codeEl ? codeEl.textContent : '';
    if ((step === this.hostStep || (step === this.levelStep && this._pendingMode === 'multiplayer')) && code && code !== '----') {
      header.textContent = code;
    } else {
      header.textContent = '';
    }
  }

  /**
   * Generate HTML for a 4-dot diamond face button indicator.
   * @param {'top'|'bottom'|'left'|'right'} active — which dot is filled
   */
  _makeDiamondHTML(active) {
    const dot = (pos) => `<span class="dot dot-${pos}${pos === active ? ' active' : ''}"></span>`;
    return `<span class="btn-diamond">${dot('top')}${dot('right')}${dot('bottom')}${dot('left')}</span>`;
  }

  /**
   * Detect if the connected gamepad has swapped A/B buttons.
   * The GameSir Cyclone reports as "Gamepad" with Switch Pro vendor/product
   * (057e:2009) but uses Nintendo-style button layout where the right face
   * button is confirm and bottom is cancel — opposite of the standard mapping.
   * @returns {boolean} true if buttons[0] and buttons[1] should be swapped
   */
  /** Get the confirm (A) and cancel (B) button indices, accounting for swap */
  _gpButtons(gp) {
    const swap = this.input._gpSwapAB;
    const aIdx = swap ? 1 : 0;
    const bIdx = swap ? 0 : 1;
    return {
      a: gp.buttons[aIdx] && gp.buttons[aIdx].pressed,
      b: gp.buttons[bIdx] && gp.buttons[bIdx].pressed,
    };
  }

  /**
   * Progressively hide secondary text on the level step when vertical space is tight.
   * Measures the lobby card's available height vs its scroll height and applies
   * compact classes: 1 = hide diff descriptions, 2 = also hide locked card desc,
   * 3 = hide all descriptions.
   */
  /**
   * Progressively hide secondary text on the level step based on viewport height.
   * Compact 1: hide difficulty descriptions only.
   * Compact 2: also hide locked level card descriptions.
   * Compact 3: hide all level card descriptions.
   */
  _adjustLevelCompact() {
    const card = document.querySelector('.lobby-card');
    if (!card) return;
    card.classList.remove('lobby-compact-1', 'lobby-compact-2', 'lobby-compact-3');

    // Use viewport height ratio to decide compactness
    // --ls ranges from 1.8px (1080px) to 4px (2400px+), card height is 150*ls
    // At 1080px: card = 270px, at 2400px: card = 600px
    // Content with descriptions needs roughly 180*ls, without ~120*ls
    const vh = window.innerHeight;
    if (vh >= 800) return;          // desktop/TV/laptop — show everything
    if (vh >= 700) {                // compact — hide difficulty descs
      card.classList.add('lobby-compact-1');
    } else if (vh >= 600) {         // smaller — also hide locked card desc
      card.classList.add('lobby-compact-2');
    } else {                        // tight (small mobile) — hide all descriptions
      card.classList.add('lobby-compact-3');
    }
  }

  _flashBumper(el) {
    if (!el) return;
    el.style.boxShadow = '0 0 12px 4px rgba(68,255,102,0.8)';
    el.style.borderColor = 'rgba(68,255,102,0.9)';
    setTimeout(() => {
      el.style.boxShadow = '';
      el.style.borderColor = '';
    }, 200);
  }

  _stopGamepadNav() {
    if (this._pollRafId) {
      cancelAnimationFrame(this._pollRafId);
      this._pollRafId = null;
    }
    this._clearFocusHighlight();
  }

  /**
   * RAF-based gamepad polling loop. Handles the modal branches (profile/
   * leaderboard/help/rejoin/spinner) and LB/RB bike-color bumpers inline, then
   * delegates step navigation to the spatial FocusController (_stepFocus.poll()
   * — up/down/left/right move to the nearest on-screen focusable, A confirms,
   * B backs out). (#318)
   */
  /**
   * Lab #196 · the menus follow the host's controller: the step and modal FocusControllers and
   * the pad poll read `input` (Game.menuInput) in place of Player 1's InputManager.
   * @param {any} input
   */
  setMenuInput(input) {
    this.menuInput = input || this.input;
    if (this._stepFocus) this._stepFocus.input = this.menuInput;
    if (this._modalFocus) this._modalFocus.input = this.menuInput;
  }

  _pollGamepadNav() {
    // Bar label / glyph family / an open Controls sheet: a few times a second is plenty.
    const nowSync = performance.now();
    if (!this._lastBarSync || nowSync - this._lastBarSync > (this._players && this._players.open ? 200 : 1000)) {
      this._lastBarSync = nowSync;
      this._syncSystemBar();
      // #576: a gyro that shows up late (Steam Input, a later HID grant) still turns the stick default off.
      if (this.joystickActive && this.input && this.input.gyroConnected) this._joystickOffForGyro();
    }
    this._pollRafId = requestAnimationFrame(() => this._pollGamepadNav());
    this._syncLevelRoomBar();

    // Whether the step-nav section ran last frame. Reset each frame; set true
    // only when we reach it, so a modal frame (early return) flips it false and
    // the next step frame re-primes the spatial controller's edges (#318).
    const ranLast = this._stepNavRanLastFrame;
    this._stepNavRanLastFrame = false;

    // #548 · the Dressing Room is open: it polls every seated pad itself (P1's included),
    // so this runs before the P1 gate below. Step nav re-primes when it returns.
    if (this._room) { this._room.poll(); return; }
    // A seated local Player 2's △ / Y opens theirs (polled here, every frame, whether or not
    // Player 1 is on a pad: the host join monitor does not tick on after the seat fills).
    if (this._currentStep === this.hostStep) this._pollSeatedP2Wardrobe();

    // Lab #196 · only the host's controller drives the menus (Player 1's, unless the host is elsewhere).
    const menu = this.menuInput || this.input;
    if (!menu || !menu.gamepadConnected) return;

    // ...or while the phone QR panel is on top (it takes B / Start itself);
    // the next frame here re-primes, so the closing press isn't reused.
    if (document.querySelector('.phone-qr-panel.open')) return;

    // Don't process lobby navigation while options overlay is open
    const optOverlay = document.getElementById('options-overlay');
    if (optOverlay && optOverlay.classList.contains('visible')) return;

    // Auto-switch to spinners on join step when gamepad is active and join failed
    if (this._currentStep === this.joinStep && !this._spinnerActive && this._lastFailedCode) {
      this._setSpinnerValuesFromCode(this._lastFailedCode);
      this._spinnerReshow = true;
      this._showSpinners(true);
    }

    const gp = menu.getGamepadState();
    if (!gp) return;

    // D-pad up (button 12) or left stick up (axis 1 < -0.5)
    const up = (gp.buttons[12] && gp.buttons[12].pressed) || gp.axes[1] < -0.5;
    // D-pad down (button 13) or left stick down (axis 1 > 0.5)
    const down = (gp.buttons[13] && gp.buttons[13].pressed) || gp.axes[1] > 0.5;
    // A/B buttons (swapped for GameSir Cyclone)
    const btns = this._gpButtons(gp);
    const a = btns.a;
    const b = btns.b;

    // D-pad left/right (buttons 14/15 or left stick axis 0)
    const left = (gp.buttons[14] && gp.buttons[14].pressed) || gp.axes[0] < -0.5;
    const right = (gp.buttons[15] && gp.buttons[15].pressed) || gp.axes[0] > 0.5;

    // #548 · △ / Y on the seat screens: Player 1 opens the Dressing Room (their card in Edit).
    const y = !!(gp.buttons[3] && gp.buttons[3].pressed);
    if (y && !this._gpPrevY && !this._activeModal && (this._currentStep === this.hostStep || this._currentStep === this.versusStep
      || this._inOnlineRoom())) {   // #672: both online players dress on the room's level screen
      this._gpPrevY = y;
      this._openDressingRoom(1);
      return;
    }
    this._gpPrevY = y;

    // The analytics question (js/consent.js): the pad moves between its two answers and A
    // picks one. B does nothing: it is answered, not dismissed.
    const ask = document.getElementById('consent-prompt');
    if (ask && ask.classList.contains('visible')) {
      if (this._activeModal !== 'consent') {
        this._activeModal = 'consent';
        this._modalBack = () => {};
        const btns = [document.getElementById('consent-decline'), document.getElementById('consent-accept')].filter(Boolean);
        this._modalFocus.setSpatial(btns, btns[btns.length - 1]);
      }
      this._modalFocus.poll();
      return;
    }

    // LB/RB bumpers (buttons 4/5) — cycle bike color; over the Achievements
    // sheet they jump a section instead (and leave the bike alone).
    const lb = gp.buttons[4] && gp.buttons[4].pressed;
    const rb = gp.buttons[5] && gp.buttons[5].pressed;
    if (this._achievementsSheet && this._achievementsSheet.open) {
      if (!this._achievementDetailOpen() && this._activeModal === 'achievements') {
        if (lb && !this._gpPrevLB) this._achJumpSection(-1);
        if (rb && !this._gpPrevRB) this._achJumpSection(1);
      }
    } else if (lb && !this._gpPrevLB && this._bikePrev) {
      this._bikePrev();
      this._flashBumper(document.getElementById('bike-prev'));
    }
    if (rb && !this._gpPrevRB && this._bikeNext && !(this._achievementsSheet && this._achievementsSheet.open)) {
      this._bikeNext();
      this._flashBumper(document.getElementById('bike-next'));
    }
    this._gpPrevLB = lb;
    this._gpPrevRB = rb;

    // If profile popup is open, navigate between logout and back (skip the
    // logout button when it's hidden — Electron/Steam — so gamepad focus can't
    // land on or confirm an invisible control). (#332)
    if (this.profilePopup.classList.contains('visible')) {
      const items = this._profileItems();
      if (this._activeModal !== 'profile') {
        this._activeModal = 'profile';
        this._modalBack = () => { this._profileDiag('closed by B'); this.profilePopup.classList.remove('visible'); };
        this._modalFocus.setItems(items);
        this._profileDiag('pad list: ' + items.map((el) => this._profileItemName(el)).join(', '));
      }
      // Steam playtest (2026-11-07): RETURN TO LOBBY "did nothing" on the TV.
      // Log what the pad sends while the popup is open, to the diag file.
      if ((a && !this._profPrevA) || (b && !this._profPrevB)) {
        const f = items.find((el) => el.classList.contains('gamepad-focus'));
        this._profileDiag((a ? 'A' : 'B') + ' down · focus ' + (f ? this._profileItemName(f) : 'none') + ' · pad ' + (gp.id || '?'));
      }
      this._profPrevA = a; this._profPrevB = b;
      this._modalFocus.poll();
      return;
    }
    // #517 · the Music pill's volume picker (High / Med / Low / Mute): the pad
    // moves along it and A picks (which closes it); B closes it. Focus goes
    // back to the Music pill either way.
    if (this._volumePicker && this._volumePicker.classList.contains('visible')) {
      if (this._activeModal !== 'volume') {
        this._activeModal = 'volume';
        this._modalBack = () => this._hideVolumePicker();
        const btns = Array.from(this._volBtns || []);
        this._modalFocus.setSpatial(btns, btns.find((b) => b.classList.contains('active')) || btns[0]);
      }
      this._modalFocus.poll();
      return;
    }

    // #540: an achievement's detail card over the leaderboard — only its Close
    // to focus; B closes it and the grid gets the pad back (uf-sheet:close).
    if (this._achievementDetailOpen()) {
      if (this._activeModal !== 'achievement') {
        this._activeModal = 'achievement';
        this._modalBack = () => this._closeAchievementDetail();
        const close = this._achDetailSheet.querySelector('.uf-sheet__close');
        this._modalFocus.setSpatial([close].filter(Boolean), close);
      }
      this._modalFocus.poll();
      return;
    }
    // #540: the Achievements sheet — the badges and Close form the spatial
    // set; the right stick scrolls, d-pad past the last row scrolls (onEdge).
    if (this._achievementsSheet && this._achievementsSheet.open) {
      scrollWithStick(this._achievementsSheet.body, gp.axes[3]);
      // #576: no card open and no badge lifting, so nothing should dim the grid.
      if (!this._achLifting && this._achievementsSheet.body.classList.contains('ach-dim')) this._clearAchievementDim();
      if (this._activeModal !== 'achievements') this._achResetFocus();
      else this._modalFocus.refreshSpatial(this._achFocusables());
      this._modalFocus.poll();
      return;
    }
    // Leaderboard (#517: a kit sheet, like Help)
    if (this._leaderboardSheet && this._leaderboardSheet.open) {
      // Right stick (axis 3) scrolls the sheet (focus nav is over the tabs and
      // Close); d-pad up / down past the last row scrolls too (onEdge).
      scrollWithStick(this._leaderboardSheet.body, gp.axes[3]);
      // Tabs (main + sub) + close form a small spatial grid (#318). Sub-tabs
      // rebuild on main-tab change, so refresh the set each frame; B closes.
      if (this._activeModal !== 'leaderboard') {
        this._activeModal = 'leaderboard';
        this._modalBack = () => this._closeLeaderboard();
        this._modalFocus.setSpatial(this._lbFocusables(), document.querySelector('#lb-main-tabs .lb-tab.active'));
      } else {
        this._modalFocus.refreshSpatial(this._lbFocusables());
      }
      this._modalFocus.poll();
      return;
    }
    if (this.helpModal.open) {
      // Right stick Y scrolls the help content (the kit sheet's body scrolls);
      // #517: so do d-pad / left stick up and down — Help has nothing to focus.
      scrollWithStick(this.helpModal.body, gp.axes[3]);
      if (up && !this._gpPrevUp) scrollPage(this.helpModal.body, 'up');
      if (down && !this._gpPrevDown) scrollPage(this.helpModal.body, 'down');
      // B closes (#459: as does the sheet's own Esc / scrim / Close); View again too.
      const viewNow = !!(gp.buttons[8] && gp.buttons[8].pressed);
      if ((b && !this._gpPrevB) || (viewNow && !this._gpPrevView)) {
        this._closeHelp();
      }
      this._gpPrevView = viewNow;
      this._gpPrevUp = up; this._gpPrevDown = down;
      this._gpPrevLeft = left; this._gpPrevRight = right;
      this._gpPrevA = a; this._gpPrevB = b;
      return;
    }

    // If "Tap to Start" overlay is showing, any button dismisses it
    if (this._tapOverlay) {
      if ((a && !this._gpPrevA) || (b && !this._gpPrevB)) {
        this._dismissTapOverlay();
      }
      this._gpPrevUp = up; this._gpPrevDown = down;
      this._gpPrevLeft = left; this._gpPrevRight = right;
      this._gpPrevA = a; this._gpPrevB = b;
      return;
    }

    // Gamepad code spinner navigation
    if (this._spinnerActive) {
      // Up/down cycles characters (with hold-to-repeat)
      if (up && !this._gpPrevUp) this._spinnerStartRepeat(-1);
      if (down && !this._gpPrevDown) this._spinnerStartRepeat(1);
      if (!up && this._gpPrevUp) this._spinnerStopRepeat();
      if (!down && this._gpPrevDown) this._spinnerStopRepeat();
      // Left/right moves between slots
      if (left && !this._gpPrevLeft) {
        this._spinnerSlot = Math.max(0, this._spinnerSlot - 1);
        this._applySpinnerFocus();
      }
      if (right && !this._gpPrevRight) {
        this._spinnerSlot = Math.min(3, this._spinnerSlot + 1);
        this._applySpinnerFocus();
      }
      // A button submits directly
      if (a && !this._gpPrevA) this._spinnerSubmit();
      if (b && !this._gpPrevB) this._goBack();
      this._gpPrevUp = up; this._gpPrevDown = down;
      this._gpPrevLeft = left; this._gpPrevRight = right;
      this._gpPrevA = a; this._gpPrevB = b;
      return;
    }

    // Reaching here means no modal is open — release a linear modal controller
    // (profile/rejoin) if one was active, clearing its highlight.
    if (this._activeModal) { this._modalFocus.clear(); this._activeModal = null; this._modalBack = null; }

    // #459 item 18 · the pad's View / Share / Create button (buttons[8]) opens
    // Help on every step, the same glyph the Help pill and the pause menu show.
    const view = !!(gp.buttons[8] && gp.buttons[8].pressed);
    if (view && !this._gpPrevView) { this._gpPrevView = view; this._openHelp(); return; }
    this._gpPrevView = view;

    // Step navigation: delegated to the spatial FocusController (#318).
    // Lazily seed the scope the first time we run with a gamepad — covers
    // controllers that connect async without a 'gamepadconnected' event (e.g.
    // a WebHID DualSense), which otherwise left the mode screen un-navigable
    // until the first _showStep.
    if (this._stepFocus.items.length === 0 && !this._sheetHoldsFocus()) this._applyStepSpatialFocus(this._currentStep);
    // Re-prime edges when returning from a modal (ranLast captured at the top
    // of this poll) so a held button across the transition isn't read as a
    // fresh press.
    if (!ranLast) this._stepFocus.reprime();
    this._stepNavRanLastFrame = true;
    // #646: in Players, the focused Steering feel slider (one per controller) takes left/right.
    if (this._players && this._players.open) {
      const f = this._stepFocus.focusedEl;
      const want = f && f.tagName === 'INPUT' && f.type === 'range' ? f : null;
      if (this._stepFocus._slider !== want) this._stepFocus.setSlider(want);
    }
    this._stepFocus.poll();

    // _gpPrev* are still maintained for the LB/RB bumpers + the modal branches.
    this._gpPrevUp = up;
    this._gpPrevDown = down;
    this._gpPrevLeft = left;
    this._gpPrevRight = right;
    this._gpPrevA = a;
    this._gpPrevB = b;
  }

  _goBack() {
    const backBtn = this._stepBack.get(this._currentStep);
    if (backBtn) backBtn.click();
  }

  _clearFocusHighlight() {
    const prev = this.lobbyEl.querySelector('.gamepad-focus');
    if (prev) prev.classList.remove('gamepad-focus');
  }

  /**
   * Every step focusable, center column first and the help / leaderboard /
   * profile column last. Spatial nav moves by geometry, so the order only
   * decides the fallback when the wanted element isn't visible: it is never
   * Help (#458 item 10).
   */
  _stepNavItems() {
    const [left = [], center = [], ...rest] = this._modeColumns;
    return [...center, ...rest.flat(), ...left];
  }

  /**
   * Where a step's focus starts: its primary action (#458 item 10). Versus
   * starts on CHOOSE LEVEL even while it waits for a second team (joiners
   * press on their own pads; P1's confirm used to open Help). Otherwise the
   * step's registered default when it is visible and enabled, else the first
   * visible, enabled center item. The host step's CHOOSE LEVEL buttons come
   * and go through _refreshHostNext.
   */
  _stepPrimaryFocus(step, centerItems) {
    const shown = (el) => !!el && el.getBoundingClientRect().width > 0;
    const usable = (el) => shown(el) && !el.disabled && !el.hasAttribute('disabled');
    if (step === this.versusStep) {
      const cont = document.getElementById('btn-versus-continue');
      if (shown(cont)) return cont;
    }
    // #667: HOST INSTEAD, while offered, is the guest's one action on the room's level screen.
    if (step === this.levelStep) {
      const hi = document.getElementById('btn-host-instead');
      if (hi && !hi.hidden && usable(hi)) return hi;
    }
    const preferred = centerItems[this._stepDefaultFocus.get(step) || 0] || null;
    if (usable(preferred)) return preferred;
    return centerItems.find(usable) || preferred;
  }

  /**
   * The center column a step hands the spatial FocusController.
   * @param {HTMLElement} step @returns {{centerItems: HTMLElement[], waitBtns: HTMLElement[]}}
   */
  _stepSpatialCenterItems(step) {
    // Desktop join step: the keypad's keys + Delete / Join are the scope.
    const tvJoin = step === this.joinStep && document.getElementById('join-tv');
    const keypad = tvJoin && tvJoin.classList.contains('on') ? /** @type {any} */ (document.getElementById('join-keypad-tv')) : null;
    let centerItems = (keypad && keypad.focusables()) || this._stepCenterItems.get(step) || [];
    // Map Tourist: its places, or its address form and on-screen keyboard, whichever is showing
    if (step === this.touristStep) { this._syncTouristOsk(); this._wireTouristNav(); centerItems = this._touristFocusables(); }
    // #547: JOIN A RIDE's Rejoin cards come first, and focus starts on the newest.
    if (step === this.joinStep) centerItems = [...this._rejoinCards(), ...centerItems];
    // #694: a waiting room's buttons lead, and focus starts on the waiting choice (accent).
    // Joined and waiting, the code entry is hidden: only the wait's buttons.
    const waitBtns = this._roomWaitButtons(step);
    if (step === this.joinStep && step.classList.contains('room-waiting')) centerItems = waitBtns;
    else if (waitBtns.length) centerItems = [...waitBtns, ...centerItems.filter((e) => !waitBtns.includes(e))];
    return { centerItems, waitBtns };
  }

  /**
   * The keypad's JOIN is disabled (and so left out of the pad scope) until the
   * code is complete. Rebuild the scope on every code change so the pad can
   * reach JOIN once it enables, keeping focus where it is — or on Delete when
   * a backspace disables JOIN under it.
   */
  _refreshJoinKeypadFocus() {
    if (this._currentStep !== this.joinStep || !document.getElementById('join-tv')?.classList.contains('on')) return;
    if (!this.menuInput || !this.menuInput.gamepadConnected) return;
    const { centerItems } = this._stepSpatialCenterItems(this.joinStep);
    this._modeColumns[1] = centerItems;
    const items = this._stepNavItems();
    const cur = this._stepFocus.focused;
    if (cur && items.indexOf(cur) < 0 && cur.closest('#join-keypad-tv')) {
      this._stepFocus.setSpatial(items, /** @type {HTMLElement|null} */ (document.querySelector('#join-keypad-tv uf-button[data-key="Delete"]')));
    } else {
      this._stepFocus.refreshSpatial(items);
    }
  }

  /**
   * Hand the current step's full focusable set (all toggle columns + the
   * active step's center items) to the spatial FocusController, focusing the
   * step's primary action. Only highlights when a gamepad is connected
   * (matching the old _applyFocusHighlight gate). Called from _showStep and on
   * gamepad hot-connect. (#318)
   */
  /** A kit sheet is up (result sheets stay [open] inside hidden screens): its focus is not the step's to take back. */
  _sheetHoldsFocus() {
    return [...document.querySelectorAll('uf-sheet[open]')].some((el) => el.getClientRects().length > 0);
  }

  _applyStepSpatialFocus(step) {
    if (!step) return;
    if (this.menuInput && this.menuInput.gamepadConnected) {
      const { centerItems, waitBtns } = this._stepSpatialCenterItems(step);
      this._modeColumns[1] = centerItems;
      const waitFocus = waitBtns.find((b) => b.getAttribute('variant') === 'accent');
      const defaultEl = waitFocus || this._stepPrimaryFocus(step, centerItems);
      this._stepFocus.setSpatial(this._stepNavItems(), defaultEl);
    } else {
      this._stepFocus.clear();
    }
  }

  // ============================================================
  // DRESSING ROOM (#548) — every seated player dresses their goose at once
  // ============================================================
  //
  // Opened from a WARDROBE button under the seats (mouse / P1's pad) or △ / Y on any seated pad.
  // The room (js/dressing-room.js) shows one card per seated player and polls every seated pad
  // itself: each card is driven only by its own controller. While it is open _pollGamepadNav
  // hands every frame to it, the versus member loop and the host step's #578 stand-up B wait,
  // and the close re-primes their edge state. Picks save at once (js/player-look.js); the geese
  // follow on the next frame (game._syncRiderLooks) and the pad light as soon as it is picked.

  /**
   * The controller-identity key a player's look is saved under (#241): the HID
   * serial when the host exposes one, else vendor:product + the slot.
   * @param {{type?: string, input?: any, slotId?: string|null, n?: number}} p
   */
  _lookKeyFor(p) {
    if (!p || p.type === 'keyboard') return 'keyboard';
    const input = p.input;
    const slot = input && input._slot;
    const dev = slot && slot.hidDevice;
    if (dev) return padKeyFor({ serial: dev.serialNumber || null, vendorId: dev.vendorId, productId: dev.productId, slotId: slot.id });
    const pads = (navigator.getGamepads ? navigator.getGamepads() : []) || [];
    const gp = input && input.gamepadIndex != null ? pads[input.gamepadIndex] : null;
    const vp = gp ? vidPidFromGamepadId(gp.id) : null;
    if (vp) return padKeyFor({ ...vp, slotId: (slot && slot.id) || p.slotId || null });
    if (gp) return padKeyFor({ name: gp.id, slotId: (slot && slot.id) || p.slotId || null });   // XInput pads carry no vendor:product
    if (input && input.steamInputHandle != null) return padKeyFor({ kind: 'steam', slotId: p.slotId || (p.n ? 'P' + p.n : null) });
    return null;
  }

  /**
   * Binds the seated players' pads to their looks, and under the co-op seats says
   * "Press Y for wardrobe" (each seated pad's △ / Y opens its own card). No buttons
   * (TV playtest 2026-11-06): versus says it in its join hint already. A mouse can
   * still click the line to open Player 1's card.
   * @param {string} rowId @param {Array<{n: number, input?: any, type?: string, slotId?: string|null}>} players @param {HTMLElement} step
   */
  _renderWardrobeButtons(rowId, players, step) {
    const row = document.getElementById(rowId);
    if (!row) return;
    for (const p of players) playerLooks.bindPad(p.n, this._lookKeyFor(p));
    if (step === this.versusStep || row._wardrobeHint) return;
    row._wardrobeHint = true;
    const hint = document.createElement('p');
    hint.className = 'versus-join-hint wardrobe-hint';
    hint.id = rowId + '-hint';
    hint.innerHTML = 'Press <uf-controller-glyph button="north" size="sm"></uf-controller-glyph> for wardrobe';
    hint.addEventListener('click', () => this._openDressingRoom(1));
    row.appendChild(hint);
  }

  /**
   * The seated players for the Dressing Room, read every frame: {n, input, type, label, team, seat}.
   * Versus: each team's first member is its captain, the second its stoker. Co-op: P1 captain,
   * a locally seated P2 stoker (an online partner dresses on their own screen, #672).
   */
  _roomPlayers() {
    const out = [];
    if (this._currentStep === this.versusStep) {
      for (const team of ['A', 'B']) {
        const members = this._versusPlayers.filter((p) => p.team === team && p.type !== 'bot');
        members.forEach((p, i) => {
          let label = p.name || `Player ${p.n}`;
          try { label = this._versusIdentity(p).shortName || label; } catch (e) {}
          out.push({ n: p.n, input: p.input, type: p.type, slotId: p.slotId || null, label, team, seat: i === 0 ? 'Captain' : 'Stoker' });
        });
      }
      return out.sort((a, b) => a.n - b.n);
    }
    const id = this._p1Identity();
    const onPad = !!(this.input && this.input.gamepadConnected);
    out.push({ n: 1, input: this.input, type: onPad ? 'gamepad' : 'keyboard', slotId: 'P1', label: id ? id.shortName : (onPad ? 'Controller' : 'Keyboard'), team: null, seat: 'Captain' });
    if (this._localSeatedOnHost && this._localP2InputManager) {
      const im = this._localP2InputManager;
      out.push({ n: 2, input: im, type: this._localP2Type || 'gamepad', slotId: im.slotId, label: this._localP2Name || 'Player 2', team: null, seat: 'Stoker' });
    }
    return out;
  }

  /** #612 · players 2–4's own House Tandem sign-ins (js/seat-accounts.js), made on first use. */
  get seatAccounts() {
    if (!this._seatAccounts) {
      let store = null;
      try { store = window.localStorage; } catch (e) {}
      this._seatAccounts = new SeatAccounts({ store });
      // A seat that signs in or out renames its seat cards (P2's "Player 2" becomes their name),
      // and a newly signed-in account's earned achievements come down so none is awarded twice.
      this._seatSynced = new Set();
      this._seatAccounts.onChange((n) => {
        try { this._refreshSeatNames(); } catch (e) {}
        const a = this._seatAccounts.get(n);
        if (a && !this._seatSynced.has(a.user.id)) {
          this._seatSynced.add(a.user.id);
          fetch(`${API_BASE}/me`, { headers: { Authorization: `Bearer ${a.token}` } })
            .then((r) => (r.ok ? r.json() : null))
            .then((me) => { if (me && me.achievements) this.seatAchievements.mergeEarned(a.user.id, me.achievements.map((x) => x.achievement_id)); })
            .catch(() => { this._seatSynced.delete(a.user.id); });
        }
      });
    }
    return this._seatAccounts;
  }

  /** #612 · a signed-in seat's own achievements (js/seat-achievements.js). */
  get seatAchievements() {
    if (!this._seatAchievements) {
      let store = null;
      try { store = window.localStorage; } catch (e) {}
      this._seatAchievements = new SeatAchievements({ store });
    }
    return this._seatAchievements;
  }

  /**
   * #612 · who sits in seat n, for the picture and name next to their controller: Player 1 is
   * the game's own account (its Steam sign-in first in the Steam app, else Discord), seats 2–4
   * their own Discord sign-ins. The name is the account's (what the rest of the game calls them).
   * { name, pic, source } or null when nobody is signed in.
   */
  seatPerson(n) {
    let user = null;
    if (n === 1) user = this.auth && this.auth.isLoggedIn() ? this.auth.getUser() : null;
    else { try { const a = this.seatAccounts.get(n); user = a && a.user; } catch (e) {} }
    if (!user) return null;
    const ids = user.identities || {};
    const order = n === 1 && this._isSteam ? ['steam', 'discord'] : ['discord', 'steam'];
    for (const p of order) {
      if (ids[p] && (ids[p].avatar || ids[p].name)) return { name: user.name || ids[p].name || 'Player ' + n, pic: ids[p].avatar || '', source: p };
    }
    const src = user.provider === 'steam' || user.provider === 'discord' ? user.provider : '';
    return { name: user.name || 'Player ' + n, pic: user.avatar || '', source: src };
  }

  /** A seat card's fields for seat n: the person's name and picture over their controller, else the controller. */
  _seatWho(n, controllerName) {
    const p = this.seatPerson(n);
    return p ? { who: p.name, pic: p.pic, source: p.source, dev: controllerName || '' } : { who: controllerName, pic: '', source: '' };
  }

  _personKey(n) { const p = this.seatPerson(n); return p ? [p.name, p.pic, p.source].join(',') : ''; }

  /** The signed-in name for seat n (2–4), or null. */
  seatAccountName(n) {
    const a = n > 1 ? this.seatAccounts.get(n) : null;
    return a && a.user ? a.user.name : null;
  }

  /** Seat names follow their sign-ins: local Player 2's seat card and the versus names. */
  _refreshSeatNames() {
    const name = this.seatAccountName(2);
    if (this._localSeatedOnHost) {
      if (name) { if (!this._localP2NameBeforeAccount) this._localP2NameBeforeAccount = this._localP2Name || 'Player 2'; this._localP2Name = name; }
      else if (this._localP2NameBeforeAccount) { this._localP2Name = this._localP2NameBeforeAccount; this._localP2NameBeforeAccount = null; }
    }
    try { this._refreshHostNext(); } catch (e) {}
  }

  /**
   * #612 · the Wardrobe's account row for each card. Player 1 is the game's own account (sign
   * in, or Link Discord on Steam); seats 2–4 are SeatAccounts. A device code shows as a QR
   * on the card; the desktop app also opens the system browser on it.
   */
  _wardrobeAccounts() {
    const listeners = new Set();
    const emit = (n) => { for (const fn of listeners) { try { fn(n); } catch (e) {} } };
    const seats = this.seatAccounts;
    const offSeats = seats.onChange(emit);
    void offSeats;
    const openBrowser = (url) => { if (url && window.electronApp && window.electronApp.openSignIn) window.electronApp.openSignIn(url); };
    const p1 = () => {
      const dev = this.auth._device;
      if (dev && !dev.stopped) return { state: 'pending', code: dev.code, url: dev.url, status: this._p1DeviceStatus || 'pending' };
      if (this.auth.isLoggedIn()) {
        const u = this.auth.getUser();
        return {
          state: 'signed-in', name: u.name, pics: identityPictures(u), person: this.seatPerson(1),
          linkable: !this.auth.hasIdentity('discord'), canSignOut: false,
        };
      }
      return { state: 'signed-out', error: this._p1DeviceError || null };
    };
    // Pete, 2026-11-06: one QR on the TV at a time. While one seat's code is open, every
    // other Sign in waits (greyed, "Waiting for P2 to sign in…"); Hide frees it.
    const openSeat = () => {
      const dev = this.auth._device;
      if (dev && !dev.stopped) return 1;
      for (const n of [2, 3, 4]) if (seats.pending(n)) return n;
      return null;
    };
    const withWait = (n, v) => {
      const busy = openSeat();
      if (busy && busy !== n && v.state !== 'pending') v.blockedBy = busy;
      return v;
    };
    return {
      view: (n) => {
        if (n === 1) return withWait(1, p1());
        const dev = seats.pending(n);
        if (dev) return { state: 'pending', code: dev.code, url: dev.url, status: dev.status };
        const a = seats.get(n);
        if (a) return withWait(n, { state: 'signed-in', name: a.user.name, pics: identityPictures(a.user), person: this.seatPerson(n), canSignOut: true });
        const err = seats.lastError && seats.lastError.n === n ? seats.lastError.error : null;
        return withWait(n, { state: 'signed-out', error: err === 'cancelled' ? 'Cancelled.' : err === 'expired' ? 'That code expired. Try again.' : err });
      },
      bind: (n, padKey) => { if (n > 1) seats.bindSeat(n, padKey); },
      signIn: async (n) => {
        const busy = openSeat();
        if (busy && busy !== n) return;   // someone else's QR is open
        if (n === 1) {
          this._p1DeviceError = null;
          try {
            const dev = await this.auth.startDiscordDevice({
              onStatus: (s) => { this._p1DeviceStatus = s; emit(1); },
              // (Signed in already, this is the account page's address and no code: see auth.js.)
              onDone: (user, info) => {
                this._p1DeviceStatus = null;
                if (user) {
                  if (info && info.linked) this._justLinkedAt = Date.now();
                  if (info && info.linked) showInfoToast('🔗', 'Discord linked', info.merged ? 'Your Discord and Steam accounts are now one' : 'Discord and Steam are one House Tandem account');
                  if (this._profileUpdateUI) this._profileUpdateUI(user);
                } else {
                  const err = info && info.error;
                  this._p1DeviceError = err === 'has_account' ? this._hasAccountMessage() : err === 'cancelled' ? 'Cancelled.' : 'That code expired. Try again.';
                }
                emit(1);
              },
            });
            emit(1);
            openBrowser(dev && dev.url);
          } catch (e) { this._p1DeviceError = e.message || 'Discord sign-in is unavailable'; emit(1); }
          return;
        }
        if (seats.lastError && seats.lastError.n === n) seats.lastError = null;
        try {
          // Seats 2–4 use the QR only (Pete, 2026-11-07). This PC's browser is signed in to
          // P1's Discord, so opening it here would sign P2's seat in as P1.
          await seats.startSignIn(n);
        } catch (e) { seats.lastError = { n, error: e.message || 'Discord sign-in is unavailable' }; emit(n); }
      },
      signOut: (n) => { if (n > 1) seats.signOut(n); },
      cancel: (n) => {
        if (n === 1) { this.auth.cancelDiscordDevice(); this._p1DeviceStatus = null; emit(1); return; }
        seats.cancel(n);
      },
      onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    };
  }

  /**
   * The bike the Dressing Room seats the geese on: the chooser's pick (Pete, 2026-11-09). A paint preset = the
   * goose tandem in that paint; the Time Warp / Gold Standard / Solo Flight = their own models (Solo Flight rides
   * solo with a bot and co-op with two players, so it is always the Penny-Farthing here).
   */
  _dressingRoomBike() {
    const key = this.rideBikeKey() || 'default';
    return { path: bikeModelPathFor(true, key, GOOSE_BIKE_MODEL_PATH, 'local'), preset: (this._presetData && this._presetData[key]) || null };
  }

  /** Open the Dressing Room with player n's card in Edit (everyone else Ready). */
  _openDressingRoom(n) {
    if (!this._roomSheet || this._room) return;
    if (!this._roomPlayers().some((p) => p.n === n)) return;
    // Low tier (TV): cards without the 3D preview, so the lobby's polling never stalls.
    const lowTier = getCurrentTier() === 'low';
    this._room = new DressingRoom({
      sheet: this._roomSheet,
      roster: () => this._roomPlayers(),
      padKeyFor: (p) => this._lookKeyFor(p),
      controllerManager: this.controllerManager,
      makePreview: lowTier ? null : () => new DressingRoomPreview({ bike: this._dressingRoomBike() }),
      onLookChanged: (who, kind, val) => window.dispatchEvent(new CustomEvent('tandemonium:look-changed', { detail: { n: who, kind, val } })),
      onClose: () => this._onRoomClosed(),
      // #611: reward outfits (the robot) stay locked until this device's achievements earn them
      lockedOutfits: () => lockedOutfits(GOOSE_OUTFITS, this._achievements ? this._achievements.getEarnedIds() : []),
      lockHint: (k) => outfitLockHint(GOOSE_OUTFITS[k], this._achievements ? this._achievements.getEarnedIds() : []),
      accounts: this._wardrobeAccounts(),
    });
    this._room.show(n);
    if (n === 1) this._sendDressing(true);   // #672: the partner's screen tags my card "dressing…"
  }

  /** The room closed: every seated pad goes back to its screen with its edges primed. */
  _onRoomClosed() {
    const room = this._room;
    this._room = null;
    // The press that closed it (B, or A on BACK TO SEATS) is still down: the versus member loop,
    // #578's stand-up B and the Y handlers must see it as already pressed.
    for (const p of this._versusPlayers) this._versusPrevButtons.set('member:' + p.n, { a: true, b: true, left: true, right: true, y: true });
    this._p2PrevY = true;
    this._localP2PrevB = true;
    this._gpPrevY = true;
    if (room) for (const n of room.cards.keys()) window.dispatchEvent(new CustomEvent('tandemonium:look-changed', { detail: { n, closed: true } }));
    this._sendDressing(false);   // #672
  }

  /** Host step: a seated local Player 2's △ / Y opens the Dressing Room with their card in Edit. */
  _pollSeatedP2Wardrobe() {
    const im = this._localSeatedOnHost ? this._localP2InputManager : null;
    if (!im || this._localP2Type === 'keyboard') { this._p2PrevY = true; return; }
    const gp = im.getGamepadState ? im.getGamepadState() : null;
    const y = !!(gp && gp.buttons && gp.buttons[3] && gp.buttons[3].pressed);
    if (y && !this._p2PrevY && !this._room && !this._activeModal) this._openDressingRoom(2);
    this._p2PrevY = y;
  }

  // ============================================================
  // BIKE CAROUSEL
  // ============================================================

  async _initBikeCarousel() {
    // Load presets
    try {
      const resp = await fetch('tandem-3d/bike-presets.json');
      this._presetData = await resp.json();
    } catch (e) {
      console.warn('Failed to load bike presets:', e);
    }
    try {
      const holidayResp = await fetch('tandem-3d/bike-presets-holidays.json');
      if (holidayResp.ok) {
        const holidayData = await holidayResp.json();
        Object.assign(this._presetData, holidayData);
      }
    } catch (e) {
      console.warn('Failed to load holiday bike presets:', e);
    }
    this._presetKeys = ['default', ...Object.keys(this._presetData), ...SPECIAL_BIKE_KEYS];
    if (this._currentStep === this.modeStep) this._scheduleMenuBikeCheck();   // #736 · the first menu (the demo → full game welcome)
    // Pete, 2026-11-09: remember the bike between sessions (a holiday bike that has gone, or none saved: the default)
    try {
      const saved = localStorage.getItem(BIKE_PICK_KEY);
      seedKeptBikes(saved);   // #736 · the colour bike they ride now stays theirs (recorded once)
      const i = saved ? this._presetKeys.indexOf(saved) : -1;
      if (i > 0) this._presetIndex = i;
    } catch (e) { /* storage off */ }

    // Setup mini 3D preview
    const canvas = document.getElementById('bike-preview-canvas');
    const w = canvas.clientWidth || 220;
    const h = canvas.clientHeight || 132;

    // Low quality tier: no anti-aliasing (fixed at creation), 1x resolution,
    // no shadows and a slower redraw (setQualityTier).
    const lowTier = getCurrentTier() === 'low';
    this._previewRenderer = new THREE.WebGLRenderer({
      canvas, antialias: !lowTier
    });
    this._previewRenderer.setSize(w, h);
    this._previewRenderer.setClearColor(0x8b7355, 1);
    this._previewRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    this._previewRenderer.toneMappingExposure = 1.2;
    this._previewRenderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.setQualityTier(getCurrentTier());

    this._previewScene = new THREE.Scene();
    this._previewScene.fog = new THREE.Fog(0x8b7355, 6, 14);
    this._previewCamera = new THREE.PerspectiveCamera(previewFov(w / h), w / h, 0.1, 100);
    this._previewCamera.position.set(0, 1.4, 4.2);
    this._previewCamera.lookAt(0, 0.5, 0);

    // Follow the canvas's CSS box (#428): the renderer used to be sized once
    // here, so a window or TV-size change (or the desktop layout giving the
    // preview a different box) stretched it. setSize(…, false) leaves the CSS
    // size to the stylesheet.
    if (typeof ResizeObserver !== 'undefined') {
      this._previewResize = new ResizeObserver(() => {
        const cw = canvas.clientWidth, ch = canvas.clientHeight;
        if (!cw || !ch || !this._previewRenderer) return;
        this._previewRenderer.setSize(cw, ch, false);
        this._previewCamera.aspect = cw / ch;
        this._previewCamera.fov = previewFov(cw / ch);   // #521: a taller box shows more ground, not less bike
        this._previewCamera.updateProjectionMatrix();
      });
      this._previewResize.observe(canvas);
    }

    // Lights · Pete, 2026-11-10 (option 2, "stage light"): a warm spotlight pooling on the bike, a softer
    // fill, and a cool rim light that lifts the bike and its geese off the backdrop, so they read as one lit
    // scene; the backdrop stays the lobby's warm tan
    this._previewScene.add(new THREE.AmbientLight(0xffffff, 0.25));
    this._previewScene.add(new THREE.HemisphereLight(0xfff1dc, 0x2a2018, 0.55));
    const dir = new THREE.DirectionalLight(0xffffff, 0.45);   // the soft key
    dir.position.set(2, 6, 6);
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024, 1024);
    dir.shadow.camera.near = 0.5;
    dir.shadow.camera.far = 20;
    dir.shadow.camera.left = -3;
    dir.shadow.camera.right = 3;
    dir.shadow.camera.top = 3;
    dir.shadow.camera.bottom = -3;
    dir.shadow.bias = -0.002;
    this._previewScene.add(dir);
    const spot = new THREE.SpotLight(0xffe2b0, 40, 12, 0.5, 0.65, 1.6);   // the warm pool on the bike
    spot.position.set(0.6, 5.5, 3.2);
    spot.target.position.set(0, 0.2, 0.2);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.bias = -0.0015;
    this._previewScene.add(spot, spot.target);
    const rim = new THREE.DirectionalLight(0xd8e4ff, 1.6);     // edges off the backdrop
    rim.position.set(-2, 3.5, -5);
    this._previewScene.add(rim);

    // Ground plane
    const groundGeo = new THREE.CircleGeometry(3, 32);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x7a6548, roughness: 0.9, metalness: 0.0
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.01;
    ground.receiveShadow = true;
    this._previewScene.add(ground);

    // Load bike model — the chooser shows the original recolorable frame so the
    // color presets apply here (the in-game bike is the fused riders model).
    const loader = new GLTFLoader();
    loader.load(CHOOSER_MODEL_PATH, (gltf) => {
      this._previewModel = gltf.scene;

      // Scale to fit preview
      const box = new THREE.Box3().setFromObject(this._previewModel);
      const size = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z);
      const scale = 3.0 / maxDim;
      this._previewModel.scale.setScalar(scale);

      // Center horizontally/depth, sit on ground
      this._previewModel.updateMatrixWorld(true);
      const b2 = new THREE.Box3().setFromObject(this._previewModel);
      const center = b2.getCenter(new THREE.Vector3());
      this._previewModel.position.x -= center.x;
      this._previewModel.position.z -= center.z;
      this._previewModel.position.y -= b2.min.y;

      // Clone all materials and store originals
      this._previewOriginalMats = new Map();
      this._previewModel.traverse(child => {
        if (child.isMesh) {
          child.material = child.material.clone();
          child.castShadow = true;
          this._previewOriginalMats.set(child.name, child.material.clone());
        }
      });

      // Add to rotating pivot
      this._previewPivot = new THREE.Group();
      this._previewPivot.add(this._previewModel);
      this._previewScene.add(this._previewPivot);

      this._startPreviewLoop();
      this._applyPresetToPreview();
    });

    // Arrow navigation
    const prevBtn = document.getElementById('bike-prev');
    const nextBtn = document.getElementById('bike-next');
    this._bikePrev = () => {
      if (this._currentStep === this.versusStep) { this._cycleVersusBike(this._versusP1Team(), -1); return; }   // P1's team's bike
      if (this._roomBikeReadonly()) return;   // the online stoker rides the captain's pick
      this._stopChooserAttract();
      this._presetIndex = this._nextBikeIndex(-1);
      this._applyPresetToPreview();
      this._saveBikePick();
      this._sendBikeSyncIfInRoom();
    };
    this._bikeNext = () => {
      if (this._currentStep === this.versusStep) { this._cycleVersusBike(this._versusP1Team(), 1); return; }
      if (this._roomBikeReadonly()) return;
      this._stopChooserAttract();
      this._presetIndex = this._nextBikeIndex(1);
      this._applyPresetToPreview();
      this._saveBikePick();
      this._sendBikeSyncIfInRoom();
    };
    // the rooms' bike rows: the same pick, its arrows clickable
    for (const row of document.querySelectorAll('.room-bike-row')) {
      for (const b of row.querySelectorAll('.room-bike-nav')) {
        b.addEventListener('click', () => {
          const dir = b.dataset.dir === '-1' ? -1 : 1;
          if (row.dataset.team) this._cycleVersusBike(row.dataset.team, dir);
          else if (dir < 0) this._bikePrev(); else this._bikeNext();
        });
      }
    }
    // a click or tap on the preview itself is the player taking the chooser too
    document.getElementById('bike-preview-wrap').addEventListener('pointerdown', () => this._stopChooserAttract());
    this._startChooserAttract();
    prevBtn.addEventListener('click', this._bikePrev);
    nextBtn.addEventListener('click', this._bikeNext);
    prevBtn.addEventListener('touchend', (e) => { e.preventDefault(); this._bikePrev(); });
    nextBtn.addEventListener('touchend', (e) => { e.preventDefault(); this._bikeNext(); });

    // Touch swipe on canvas
    let touchStartX = 0;
    const previewWrap = document.getElementById('bike-preview-wrap');
    previewWrap.addEventListener('touchstart', (e) => {
      touchStartX = e.touches[0].clientX;
    }, { passive: true });
    previewWrap.addEventListener('touchend', (e) => {
      const dx = e.changedTouches[0].clientX - touchStartX;
      if (Math.abs(dx) > 30) {
        if (dx < 0) this._bikeNext();
        else this._bikePrev();
      }
    }, { passive: true });
  }

  /**
   * Pete, 2026-11-09: the bike chooser shows itself off. On the mode screen it moves to the next bike every
   * CHOOSER_ATTRACT_MS until Player 1 takes it: LB / RB, clicking or tapping the arrows or the preview, a swipe,
   * or the controller's focus landing on the arrows. Then it stops for the session and the bike showing is theirs.
   * Leaving the mode screen while it still runs puts their own pick back (so a ride never takes a passing bike).
   * Off under automation unless localStorage tandemonium_chooser_attract = 'on' (the smokes set bikes directly).
   */
  _startChooserAttract() {
    if (this._attractTimer) return;
    let mode = null;
    try { mode = localStorage.getItem('tandemonium_chooser_attract'); } catch (e) { /* storage off */ }
    if (mode === 'off' || (navigator.webdriver && mode !== 'on')) return;
    this._attractStopped = false;
    this._attractPick = this._presetKeys[this._presetIndex] || 'default';   // the player's own bike
    this._attractShown = this._presetIndex;
    this._attractElapsed = 0;
    const TICK = 250;
    this._attractTimer = setInterval(() => {
      if (this._attractStopped) return;
      if (this._presetIndex !== this._attractShown) { this._stopChooserAttract(); return; }   // moved by something else
      const onMode = this._currentStep === this.modeStep && !this._activeModal && !document.hidden;
      if (!onMode) {
        if (this._currentStep !== this.modeStep) this._restoreAttractPick();
        this._attractElapsed = 0;
        return;
      }
      const f = this._stepFocus && this._stepFocus.focused;
      if (f && (f.id === 'bike-prev' || f.id === 'bike-next')) { this._stopChooserAttract(); return; }
      this._attractElapsed += TICK;
      if (this._attractElapsed < CHOOSER_ATTRACT_MS || !this._previewModel) return;
      this._attractElapsed = 0;
      this._presetIndex = (this._presetIndex + 1) % this._presetKeys.length;
      this._attractShown = this._presetIndex;
      this._attractTurning = true;            // (not a player's pick: no bike_color_change event)
      try { this._applyPresetToPreview(); } finally { this._attractTurning = false; }
    }, TICK);
  }

  /** Is this a room where the players are seated (couch co-op seats, or the online room's level list)? */
  _inSeatRoom() {
    return this._currentStep === this.hostStep || (this._currentStep === this.levelStep && this._pendingMode === 'multiplayer');
  }

  /** The online stoker's room: the captain picks the tandem's bike. */
  _roomBikeReadonly() {
    return !!(this.net && this._pendingMode === 'multiplayer' && this._roomRole === 'stoker' && this._currentStep === this.levelStep);
  }

  /** Can this bike be ridden now: allowed by the edition and earned (#736 colour counts, holiday finishes, reward bikes)? */
  _bikeRideable(key) {
    return bikeUnlocked(key, this._earnedAchievementIds(), getEditionRules());
  }

  /** The chooser's next index that way; in a seat room it skips bikes that can't be ridden yet (no locked picks there). */
  _nextBikeIndex(dir) {
    const n = this._presetKeys.length;
    let i = this._presetIndex;
    for (let k = 0; k < n; k++) {
      i = (i + dir + n) % n;
      if (!this._inSeatRoom() || this._bikeRideable(this._presetKeys[i])) return i;
    }
    return this._presetIndex;
  }

  /** The bike the ride uses: the chooser's pick, or (the online stoker) the captain's. */
  rideBikeKey() {
    if (this.net && this._roomRole === 'stoker' && this._pendingMode === 'multiplayer' && this._roomBikeKey) return this._roomBikeKey;
    return this.selectedPresetKey;
  }

  /** The ride bike's paint preset (null for the default or a special bike). */
  rideBikePreset() {
    const key = this.rideBikeKey();
    if (key === this.selectedPresetKey) return this.selectedPreset;
    return isSpecialBike(key) ? null : ((this._presetData && this._presetData[key]) || null);
  }

  /** The bike's display name with its reward icon (the rooms' rows). */
  _bikeLabel(key) {
    if (isSpecialBike(key)) return SPECIAL_BIKES[key].icon + ' ' + SPECIAL_BIKES[key].name;
    return BIKE_NAMES[key] || key;
  }

  /** Redraw the rooms' bike rows (host seats, online room): the ride's bike; read-only for the online stoker. */
  _syncRoomBikeRows() {
    const host = document.getElementById('host-bike-row');
    const online = document.getElementById('level-room-bike-row');
    const inOnline = !!(this.net && this._pendingMode === 'multiplayer' && this._roomRole && this._currentStep === this.levelStep);
    const rows = [[host, this._currentStep === this.hostStep], [online, inOnline]];
    for (const t of ['A', 'B']) {   // versus: a row per team
      const vr = document.getElementById('versus-bike-' + t.toLowerCase());
      if (!vr) continue;
      vr.hidden = this._currentStep !== this.versusStep;
      if (!vr.hidden) vr.querySelector('.room-bike-name').textContent = this._bikeLabel(this._versusBikes[t] || 'default');
    }
    for (const [row, on] of rows) {
      if (!row) continue;
      row.hidden = !on;
      if (!on) continue;
      const ro = row === online && this._roomBikeReadonly();
      const key = ro ? (this._roomBikeKey || 'default') : this.selectedPresetKey;
      row.classList.toggle('readonly', ro);
      row.querySelector('.room-bike-name').textContent = this._bikeLabel(key || 'default');
      row.querySelector('.room-bike-note').textContent = ro ? "Captain's pick" : '';
    }
  }

  /** Player bots earned (any 80 of the 81 solo achievements): a bot can take a room's empty back seat. */
  _hostBotAvailable() {
    return playerBotsProgress(this._earnedAchievementIds()).unlocked;
  }

  /** Is a bot picked for the couch room's back seat? (Its default: a bot while multiplayer achievements remain.) */
  _hostBotPicked() {
    if (this._hostBot == null) {
      const earned = new Set(this._earnedAchievementIds());
      const allMp = ACHIEVEMENTS.filter(isMultiplayerAchievement).every((d) => earned.has(d.id));
      const saved = loadBotChoice();
      this._hostBot = allMp ? NO_BOT : (saved && saved !== NO_BOT ? saved : BOT_IDS[0]);
    }
    return this._hostBotAvailable() && this._hostBot !== NO_BOT && !!BOTS[this._hostBot];
  }

  /** The couch room's Back seat row: Bolt / Rivet / Sprocket / Wait for a player (built once). */
  _syncHostBotRow(on) {
    const row = document.getElementById('host-bot-row');
    if (!row) return;
    row.hidden = !on;
    if (!on) return;
    const picks = row.querySelector('.host-bot-picks');
    if (!this._hostBotButtons) {
      this._hostBotButtons = [...BOT_IDS, NO_BOT].map((id) => {
        const b = document.createElement('button');
        b.className = 'bot-pick';
        b.type = 'button';
        b.dataset.bot = id;
        b.setAttribute('role', 'radio');
        const bot = BOTS[id];
        b.style.setProperty('--bot-color', bot ? bot.color : 'rgba(255,255,255,0.6)');
        b.innerHTML = `<span class="bot-dot"></span>${bot ? bot.name : 'Wait for a player'}`;
        b.title = bot ? `${bot.name} rides the back seat (a robot goose; counts as your partner)` : 'No bot: wait for a second controller';
        b.addEventListener('click', (e) => { e.stopPropagation(); this._hostBot = id; this._refreshHostNext(); });
        picks.appendChild(b);
        return b;
      });
    }
    this._hostBotPicked();   // (fills the default)
    this._prefetchBot(this._hostBot);
    for (const b of this._hostBotButtons) {
      const on_ = b.dataset.bot === this._hostBot;
      b.classList.toggle('active', on_);
      b.setAttribute('aria-checked', on_ ? 'true' : 'false');
    }
  }

  /** Player 1's versus team (the keyboard / P1 pad), 'A' until seated. */
  _versusP1Team() {
    const p = this._versusPlayers.find((q) => q.slotId === 'P1' || q.input === this.input);
    return (p && p.team) || 'A';
  }

  /** The next rideable bike that way for a versus team (reward bikes once earned; never a locked one). */
  _cycleVersusBike(team, dir) {
    const keys = this._presetKeys, n = keys.length;
    let i = Math.max(0, keys.indexOf(this._versusBikes[team]));
    for (let k = 0; k < n; k++) {
      i = (i + dir + n) % n;
      if (this._bikeRideable(keys[i])) break;
    }
    this._versusBikes[team] = keys[i];
    this._syncRoomBikeRows();
  }

  /** Player 1 took the chooser: no more turning; the bike showing is now theirs. */
  _stopChooserAttract() {
    if (this._attractStopped) return;
    this._attractStopped = true;
    if (this._attractTimer) { clearInterval(this._attractTimer); this._attractTimer = null; }
    this._saveBikePick();
  }

  /**
   * #736 · put bike `key` in the chooser (the "Ride it now" pick): shown, saved, and sent to a room.
   * @returns {boolean} false when it can't be ridden (or the chooser isn't up yet)
   */
  pickBike(key) {
    const i = this._presetKeys ? this._presetKeys.indexOf(key) : -1;
    if (i < 0 || !this._bikeRideable(key)) return false;
    this._presetIndex = i;
    this._attractPick = key;
    this._attractShown = i;
    this._applyPresetToPreview();
    this._saveBikePick();
    this._sendBikeSyncIfInRoom();
    return this.selectedPresetKey === key;
  }

  /**
   * #736 · celebrate any bike that unlocked since last time (the game calls this on its end screens).
   * @param {{signIn?: boolean, focus?: object, onRide?: ((key: string) => void) | null, onClose?: () => void}} [opts]
   */
  checkNewBikes(opts = {}) {
    if (!this._presetKeys) return null;   // the chooser isn't loaded yet: the next calm moment shows it
    return this.bikeCelebration.check({ earnedIds: this._earnedAchievementIds(), rules: getEditionRules(), ...opts });
  }

  /** #736 · a sheet is up on screen (an open sheet inside a hidden overlay does not count). */
  _sheetShowing() {
    return [...document.querySelectorAll('uf-sheet[open]')].some((el) => el.getBoundingClientRect().width > 0);
  }

  /** #736 · on the main menu (after the screen settles, and not over another sheet): new bikes, and Ride it now = SOLO RIDE on it. */
  _scheduleMenuBikeCheck() {
    clearTimeout(this._menuBikeTimer);
    this._menuBikeTimer = setTimeout(() => {
      if (this._currentStep !== this.modeStep || this._sheetShowing()) return;
      this.checkNewBikes({
        focus: this._stepFocus,
        onRide: (key) => { if (this.pickBike(key)) document.getElementById('btn-solo')?.click(); },
      });
    }, 700);
  }

  /** Remember the player's bike for next time (only one they can ride: a locked reward bike keeps the last one). */
  _saveBikePick() {
    const key = this._presetKeys[this._presetIndex];
    if (!key || this.selectedPresetKey !== key) return;
    try { localStorage.setItem(BIKE_PICK_KEY, key); } catch (e) { /* storage off */ }
  }

  /** Off the mode screen mid-show: the player's own bike again (and the show starts over when they come back). */
  _restoreAttractPick() {
    const i = this._presetKeys.indexOf(this._attractPick);
    if (i < 0 || i === this._presetIndex) return;
    this._presetIndex = i;
    this._attractShown = i;
    this._attractTurning = true;
    try { this._applyPresetToPreview(); } finally { this._attractTurning = false; }
  }

  /** Earned achievement ids (the AchievementManager when the lobby has it, else its store). */
  _earnedAchievementIds() {
    if (this._achievements) return this._achievements.getEarnedIds();
    try {
      const raw = localStorage.getItem('tandemonium_achievements');
      return raw ? JSON.parse(raw).map(a => a.id) : [];
    } catch { return []; }
  }

  /**
   * #611 · a special bike's own model in the chooser, loaded the first time it is shown: sized like the
   * tandem preview, its own loop (the Time Warp's TimeWarpFX) on a mixer, materials kept so a locked
   * silhouette can be undone. Pete, 2026-11-10: the holiday bikes load here too (the goose tandem in their
   * paint), and a bike that brings an outfit (the holiday bikes, Solo Flight's Robot) has its geese riding
   * it in that outfit, pedalling once it is earned.
   */
  _loadSpecialPreview(key, onReady) {
    this._specialPreviews = this._specialPreviews || {};
    const have = this._specialPreviews[key];
    // still loading: this caller is told too when it is ready (only the first one was)
    if (have) { if (have.model) onReady(have); else have.waiting.push(onReady); return; }
    const def = SPECIAL_BIKES[key];
    const name = def ? def.name : (BIKE_NAMES[key] || key);
    const sp = this._specialPreviews[key] = { model: null, waiting: [onReady] };
    // its outfit geese start loading now, beside the bike (they used to start once the bike was up)
    const giftNow = giftOutfit(key);
    if (giftNow) prefetchOutfitGeese(giftNow, this._chooserGeeseLooks(true), getChooserGeese() === 'stand');
    showcaseLoader.loadAsync(def ? def.model : GOOSE_BIKE_MODEL_PATH).then(async (gltf) => {
      const model = gltf.scene;
      if (!def) {
        // each part its own material first: the goose tandem's parts share materials, and painting a shared
        // one painted them all (the Christmas Cruiser came out all red, its seats' colour)
        model.traverse((o) => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone(); });
        applyPresetMaterials(model, this._presetData && this._presetData[key]);
      }
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const outfit = giftOutfit(key);
      const geeseMode = outfit ? getChooserGeese() : null;   // Pete, 2026-11-10: a setting, on the bike (default) or beside it
      // (room for the geese: their heads on the bike, or the geese either side)
      model.scale.setScalar((outfit ? (geeseMode === 'stand' ? 1.9 : 2.4) : 3.0) / Math.max(size.x, size.y, size.z));
      model.updateMatrixWorld(true);
      const b2 = new THREE.Box3().setFromObject(model);
      const c = b2.getCenter(new THREE.Vector3());
      model.position.set(-c.x, -b2.min.y, -c.z);
      const mats = [];
      const seen = new Set();
      const env = def && def.mirror ? mirrorEnvTexture() : null;   // mirror metal needs something to reflect, or it reads black
      const own = (m) => {
        const mm = m.clone();
        if (env && isMirrorMaterial(mm)) {
          // the chooser's brighter exposure washes mirror gold to champagne: a deeper gold, softer reflections
          mm.envMap = env;
          mm.color.multiply(PREVIEW_GOLD_WARM);
          mm.envMapIntensity = PREVIEW_GOLD_ENV;
        }
        mats.push([mm, mm.clone()]);
        return mm;
      };
      // geese: the root is a goose (a seated rider or a standing actor), so nothing in it casts a shadow
      const track = (root, geese = false) => root.traverse((o) => {
        if (!o.isMesh || seen.has(o)) return;
        seen.add(o);
        o.material = Array.isArray(o.material) ? o.material.map(own) : own(o.material);
        // the geese cast no shadow here: a skinned shadow needs shaders three can't build ahead, and building
        // them on the first frame froze the chooser ~120 ms; the bike's shadow stays. Every goose mesh, not just
        // the skinned ones: the eyes ride the head bone unskinned, and alone they cast two floating shadows (#768)
        o.castShadow = !geese && !o.isSkinnedMesh;
        if (o.isSkinnedMesh) o.frustumCulled = false;
      });
      track(model);
      if (geeseMode === 'stand') this._addPedestal(model, Math.max(size.x, size.z) * model.scale.x / 2);
      const mixer = new THREE.AnimationMixer(model);
      const clip = def && def.fx && gltf.animations.find(x => x.name === def.fx);
      let fx = null;
      if (clip) {
        const cut = clip.clone();
        const keep = boneFilterFor(def.fx);
        cut.tracks = cut.tracks.filter(t => keep(trackBone(t.name)));
        fx = mixer.clipAction(cut);
        fx.play();
        fx.paused = true;
      }
      const sparkle = def && def.sparkle ? addBikeSparkle(model, { size: 0.11 }) : null;   // #697 (off while locked)
      model.visible = false;
      if (this._previewPivot) this._previewPivot.add(model);
      // its textures and shaders ready before it shows (the first draw used to freeze the chooser)
      await warmUp(this._previewRenderer, model, this._previewCamera, this._previewScene, { queue: this._previewWarm() });
      Object.assign(sp, { model, mats, mixer, fx, sparkle, dark: false, outfit, riders: null, crank: 0, geeseMode, gen: 0 });
      for (const fn of sp.waiting.splice(0)) { try { fn(sp); } catch (e) { console.warn(e); } }
      if (!outfit) return;
      const looks = this._chooserGeeseLooks();
      sp.geeseBodies = looks ? { Captain: looks.Captain.body, Stoker: looks.Stoker.body } : null;   // (smokes)
      if (geeseMode === 'stand') { this._standOutfitGeese(sp, looks, track, Math.max(size.x, size.z) * model.scale.x / 2); return; }
      seatOutfitRiders(model, gltf.animations, outfit, looks).then(async (riders) => {
        const roots = Object.values(riders.riders).filter(Boolean).map((r) => r.root);
        for (const r of roots) r.visible = false;   // (seated hidden until warmed up)
        for (const r of roots) track(r, true);   // the geese join the silhouette (no shadows, #768)
        track(model);
        const dark = sp.dark;
        sp.dark = null;
        this._setSpecialDark(sp, dark);
        for (const r of roots) await warmUp(this._previewRenderer, r, this._previewCamera, this._previewScene, { queue: this._previewWarm() });
        for (const r of roots) r.visible = true;
        sp.riders = riders;
      }).catch((err) => console.warn(name + ' outfit geese failed to load:', err));
    }).catch((err) => console.warn(name + ' preview failed to load:', err));
  }

  /**
   * The chooser's outfit pair: a gander and a goose, the captain in the player's body and the stoker in the
   * other (solo's mirrored stoker is always the goose, so a player who rides as a goose got two; Pete,
   * 2026-11-11). bodiesOnly: just { Captain, Stoker } as 'm' | 'f'. null: the outfit's own bodies.
   */
  _chooserGeeseLooks(bodiesOnly = false) {
    try {
      const solo = getSeatLooks('solo');
      const cap = solo.Captain.body === 'f' ? 'f' : 'm';
      const other = cap === 'f' ? 'm' : 'f';
      return bodiesOnly ? { Captain: cap, Stoker: other } : { Captain: { ...solo.Captain, body: cap }, Stoker: { ...solo.Stoker, body: other } };
    } catch (e) { return null; }
  }

  /**
   * Pete, 2026-11-10 (setting "Bike Chooser Geese: Beside the bike"): the outfit geese stand either side of the
   * turning bike, facing you and turned in a little, idle, now and then a wave, a bow, a hat tip or a curtsy.
   * They stay put while the bike turns between them (so its frame and seats all show).
   * @param {object} sp the bike's chooser preview
   * @param {object|null} looks getSeatLooks (their bodies)
   * @param {(root: THREE.Object3D, geese?: boolean) => void} track joins a model to the bike's materials (its silhouette)
   * @param {number} bikeHalf half the bike's length in the chooser
   */
  _standOutfitGeese(sp, looks, track, bikeHalf) {
    const stand = new THREE.Group();
    stand.visible = false;
    this._previewScene.add(stand);
    sp.stand = stand;
    sp.actors = [];
    const gen = sp.gen;
    const s = sp.model.scale.x;   // the geese at the bike's scale
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const MOVES = { m: ['wave', 'bow', 'hat_tip', 'admire'], f: ['wave', 'bow', 'curtsy', 'admire'] };
    ['Captain', 'Stoker'].forEach(async (seat, i) => {
      try {
        const body = looks && looks[seat] && looks[seat].body ? looks[seat].body : (seat === 'Captain' ? 'm' : 'f');
        const actor = await loadStudioGoose(studioGooseFor({ outfit: sp.outfit, body }));
        if (sp.gen !== gen) return;
        try { actor.setColourway('default'); } catch (e) { /* the outfit's own colours */ }
        const dir = i === 0 ? -1 : 1;                  // the captain on the left
        actor.root.scale.multiplyScalar(s);
        // a little in front of the bike, clear of it as it turns, and inside the frame
        actor.root.position.set(dir * Math.min(0.92, bikeHalf * 0.97), 0, 0.85);
        actor.setHeading(-dir * 0.4);                  // facing you, turned in toward the bike
        track(actor.root, true);
        const dark = sp.dark;
        sp.dark = null;
        this._setSpecialDark(sp, dark);                // (a silhouette for a locked reward bike)
        await warmUp(this._previewRenderer, actor.root, this._previewCamera, this._previewScene, { queue: this._previewWarm() });
        if (sp.gen !== gen) return;
        stand.add(actor.root);
        // a soft contact shadow at its feet: it stands on the floor, in the scene's light (a real skinned
        // shadow would bring back the first-draw freeze, and barely shows from this camera)
        const blob = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 0.55), this._contactShadowMaterial());
        blob.rotation.x = -Math.PI / 2;
        blob.position.set(actor.root.position.x, 0.004, actor.root.position.z);
        blob.renderOrder = -1;
        await warmUp(this._previewRenderer, blob, this._previewCamera, this._previewScene, { queue: this._previewWarm() });
        if (sp.gen !== gen) return;
        stand.add(blob);
        sp.actors.push(actor);
        await wait(900 + i * 1100 + Math.random() * 1200);
        const moves = MOVES[body === 'f' ? 'f' : 'm'];
        let last = '';
        while (sp.gen === gen) {
          if (stand.visible && !sp.dark) {
            const pick = moves.filter((m) => m !== last && actor.clips[m]);
            last = pick[Math.floor(Math.random() * pick.length)] || '';
            if (last) await actor.play(last);
          }
          await wait(2500 + Math.random() * 3500);
        }
      } catch (err) { console.warn('Chooser goose failed to load:', seat, err); }
    });
  }

  /**
   * Pete, 2026-11-10: beside its standing geese, the smaller bike stands on a pedestal that turns with it (js/bike-pedestal.js).
   * A child of the bike (it shows, hides and turns with it) and not part of its silhouette.
   */
  _addPedestal(model, bikeHalf) {
    const PEDESTAL_H = 0.2;
    const s = model.scale.x, p = model.position;
    p.y += PEDESTAL_H;                                   // the bike stands on its top
    const ped = makePedestal(bikeHalf * 0.98, PEDESTAL_H);
    ped.scale.setScalar(1 / s);                          // (in the chooser's units, under the scaled bike)
    ped.position.set(-p.x / s, -p.y / s, -p.z / s);      // centred under the turning pivot, on the ground
    model.add(ped);
  }

  /** The chooser's contact shadow (a soft dark disc, made once and shared). */
  _contactShadowMaterial() {
    if (!this._contactShadowMat) {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 4, 64, 64, 64);
      gr.addColorStop(0, 'rgba(0,0,0,0.7)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
      this._contactShadowMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false });
    }
    return this._contactShadowMat;
  }

  /** The Bike Chooser Geese setting changed: the bikes with outfit geese build again, the new way. */
  chooserGeeseChanged() {
    for (const [k, sp] of Object.entries(this._specialPreviews || {})) {
      if (!sp.outfit || !sp.model) continue;
      sp.gen++;                                        // (its greeting loops stop)
      if (sp.model.parent) sp.model.parent.remove(sp.model);
      if (sp.stand && sp.stand.parent) sp.stand.parent.remove(sp.stand);
      delete this._specialPreviews[k];
    }
    if (this._presetKeys && this._presetKeys.length > 1) this._applyPresetToPreview();
  }

  /** The chooser's first-draw queue (js/gpu-warmup.js): the preview loop draws one new mesh a frame. */
  _previewWarm() {
    if (!this._warmQueue) this._warmQueue = new WarmQueue();
    return this._warmQueue;
  }

  /** Dark silhouette (locked) or its own colours (unlocked). */
  _setSpecialDark(sp, dark) {
    if (!sp || !sp.model || sp.dark === dark) return;
    sp.dark = dark;
    for (const [m, orig] of sp.mats) {
      if (dark) {
        if (m.color) m.color.set(0x050505);
        if (m.emissive) m.emissive.set(0x000000);
        // black without changing the shader (no new compile, no freeze): the near-black colour darkens its
        // texture, and reflections go to nothing
        if ('envMapIntensity' in m) m.envMapIntensity = 0;
        m.metalness = 0; m.roughness = 1;
      } else {
        m.copy(orig);
      }
      m.needsUpdate = true;
    }
    if (dark && sp.fx) { sp.fx.time = 0; sp.mixer.update(0); }   // (the orange pops tucked away)
    if (sp.sparkle) sp.sparkle.setVisible(!dark);                  // a silhouette doesn't sparkle
    if (dark && sp.riders) { sp.riders.setCrank(0); sp.riders.update(); }   // (a silhouette sits still)
  }

  /** Hide every special bike's preview model (a paint preset or another special bike is showing). */
  _hideSpecialPreviews(exceptKey = null) {
    for (const [k, sp] of Object.entries(this._specialPreviews || {})) if (k !== exceptKey && sp.model) sp.model.visible = false;
  }

  /**
   * #611 · a special bike in the chooser: its own model; locked = a dark silhouette with "n of N" over it;
   * earned = its colours (and its loop); a bike not rideable yet says so and leaves the ride on the default.
   */
  _applySpecialToPreview(key, nameEl) {
    const def = SPECIAL_BIKES[key];
    const prog = rewardProgress(def.reward, this._earnedAchievementIds());
    const demoShut = !bikeAllowed(getEditionRules(), key);   // #926: shut in the demo even when earned
    const locked = demoShut || !prog.unlocked;
    if (this._previewModel) this._previewModel.visible = false;
    this._hideSpecialPreviews(key);
    this._loadSpecialPreview(key, (sp) => {
      if (this._presetKeys[this._presetIndex] !== key) return;   // moved on while it loaded
      sp.model.visible = true;
      this._setSpecialDark(sp, locked);
    });
    const hintEl = this._bikeHintEl(nameEl);
    this.selectedPreset = null;
    hintEl.dataset.special = key;
    hintEl.classList.add('bike-hint-low');   // (Pete, 2026-11-10: every bike's line at the bottom, below the bike and its geese)
    if (locked) {
      this.selectedPresetKey = 'default';
      nameEl.style.color = '';                       // the logo-coloured name (index.html #bike-name), parchment while locked
      nameEl.classList.add('locked');
      nameEl.textContent = '\uD83D\uDD12 ' + def.icon + ' ' + def.name;   // the lock, then its own icon
      hintEl.innerHTML = `<span class="bike-count" style="font-size:1.3em;font-weight:700;color:rgba(255,255,255,0.9)">${Math.min(prog.have, prog.need)} of ${prog.need}</span>`
        + `<br><span style="color:rgba(255,255,255,0.55)">${def.unit}${demoShut ? (prog.unlocked ? '<br>Yours in the full game' : '<br>Keep going in the full game') : ''}</span>` + this._outfitLine(key);
      hintEl.title = def.reward === 'timeWarp'
        ? `${def.name}: any ${prog.need} of the ${prog.total} achievements that don't need real days`
        : def.reward === 'goldStandard'
          ? `${def.name}: all ${prog.total} achievements`
          : `${def.name}: any ${prog.need} of the ${prog.total} solo achievements (player bots)`;
      hintEl.style.display = '';
      return;
    }
    nameEl.style.color = '';
    nameEl.classList.remove('locked');
    nameEl.textContent = def.icon + ' ' + def.name;
    if (!def.rideable) {
      this.selectedPresetKey = 'default';
      hintEl.innerHTML = '<span style="font-size:1.3em;font-weight:700;color:rgba(255,255,255,0.9)">Coming soon</span>';
      hintEl.title = `${def.name} is earned; riding it comes in a later update`;
      hintEl.style.display = '';
      return;
    }
    this.selectedPresetKey = key;
    hintEl.style.display = 'none';
    hintEl.title = '';
    delete hintEl.dataset.special;
    if (!this._attractTurning) analytics.trackEvent('bike_color_change', { preset_key: key });   // not the chooser's own show
  }

  // ── VERSUS BOTS (Pete, 2026-11-18) ───────────────────────────
  // "A bot race is a versus race. ... let's call it 'versus bots' on mobile." The bot race used to be the Race row
  // on the Solo Flight's card under SOLO; it is now its own entry beside VERSUS, the same on a phone and on a TV
  // (Pete chose: one button on both, the Solo Flight only, shown from the start and shut until player bots are earned).

  /** Is VERSUS BOTS open to this player? { ok, why } */
  _versusBotsGate() {
    if (!getEditionRules().versus) return { ok: false, why: 'In the full game' };
    const p = playerBotsProgress(this._earnedAchievementIds());
    if (!p.unlocked) {
      const left = Math.max(1, p.need - p.have);
      return { ok: false, why: left + ' more solo achievement' + (left === 1 ? '' : 's'), progress: p };
    }
    return { ok: true, why: '' };
  }

  _syncVersusBotsButton() {
    const btn = document.getElementById('btn-versus-bots');
    if (!btn) return;
    const gate = this._versusBotsGate();
    btn.classList.toggle('lobby-role-locked', !gate.ok);
    btn.style.opacity = gate.ok ? '' : '0.55';
    const desc = document.getElementById('versus-bots-desc');
    if (desc) desc.textContent = gate.ok ? 'Race a robot tandem' : '🔒 ' + gate.why;
  }

  _initVersusBots() {
    const btn = document.getElementById('btn-versus-bots');
    if (!btn || !this.versusBotsStep) return;
    this._syncVersusBotsButton();
    btn.addEventListener('click', () => this._openVersusBots());
    document.getElementById('btn-back-versus-bots')?.addEventListener('click', () => {
      this._leaveVersusBots();
      this._showStep(this.roleStep);
    });
    document.getElementById('btn-versus-bots-next')?.addEventListener('click', () => {
      this._pendingMode = 'versusBots';
      this._showStep(this.levelStep);
    });
  }

  _openVersusBots() {
    const gate = this._versusBotsGate();
    if (!gate.ok) {
      const p = gate.progress;
      showInfoToast('🔒', 'Versus bots', gate.why === 'In the full game'
        ? 'Race a robot tandem in the full game. Wishlist Tandemonium on Steam.'
        : `Unlocks with the player bots: any ${p.need} of the ${p.total} solo achievements (you have ${p.have}).`);
      try { analytics.trackEvent('versus_bots_locked', { why: gate.why }); } catch { /* offline */ }
      return;
    }
    this._buildVersusBotsRows();
    // the race is always on here: a choice of Off means Easy
    if (!RACE_TIERS[this.selectedRace]) this.pickRace('easy');
    // the Solo Flight, for this race (the player's own bike comes back on Back)
    this._vbPrevMode = this._pendingMode;
    if (this.selectedPresetKey !== SOLO_FLIGHT_BIKE_KEY) {
      this._vbPrevBike = this.selectedPresetKey;
      this.pickBike(SOLO_FLIGHT_BIKE_KEY);
    }
    this._syncVersusBots();
    const items = [...this._vbSeatButtons, ...this._vbRaceButtons,
      document.getElementById('btn-versus-bots-next'), document.getElementById('btn-back-versus-bots')].filter(Boolean);
    this._stepItems.set(this.versusBotsStep, items);
    this._stepCenterItems.set(this.versusBotsStep, items);
    this._stepDefaultFocus.set(this.versusBotsStep, items.length - 2);   // (CHOOSE LEVEL)
    try { analytics.trackEvent('versus_bots_opened', {}); } catch { /* offline */ }
    this._showStep(this.versusBotsStep);
  }

  _leaveVersusBots() {
    if (this._vbPrevBike) { this.pickBike(this._vbPrevBike); this._vbPrevBike = null; }
    if (this._vbPrevMode) { this._pendingMode = this._vbPrevMode; this._vbPrevMode = null; }
  }

  /** The screen's two rows: who rides your back seat, and how fast the robot tandem is. Built once. */
  _buildVersusBotsRows() {
    if (this._vbSeatButtons) return;
    const make = (parent, label, color, title, onPick, data) => {
      const b = document.createElement('button');
      b.className = 'bot-pick';
      b.type = 'button';
      b.setAttribute('role', 'radio');
      Object.assign(b.dataset, data);
      b.style.setProperty('--bot-color', color);
      b.innerHTML = '<span class="bot-dot"></span>' + label;
      b.title = title;
      b.addEventListener('click', (e) => { e.stopPropagation(); onPick(); this._syncVersusBots(); });
      parent.appendChild(b);
      return b;
    };
    const seats = document.getElementById('vb-seat-picks');
    this._vbSeatButtons = [...BOT_IDS, NO_BOT].map((id) => {
      const bot = BOTS[id];
      return make(seats, bot ? bot.name : 'Nobody', bot ? bot.color : 'rgba(255,255,255,0.6)',
        bot ? `${bot.name} rides your back seat` : 'Nobody: race them on your own', () => this.pickBot(id), { bot: id });
    });
    const races = document.getElementById('vb-race-picks');
    this._vbRaceButtons = Object.values(RACE_TIERS).map((t) => make(races, t.name, '#ffc83d',
      `They finish on ${t.medal} medal time`, () => this.pickRace(t.id), { race: t.id }));
  }

  _syncVersusBots() {
    for (const b of this._vbSeatButtons || []) { const on = b.dataset.bot === this.selectedBot; b.classList.toggle('active', on); b.setAttribute('aria-checked', String(on)); }
    for (const b of this._vbRaceButtons || []) { const on = b.dataset.race === this.selectedRace; b.classList.toggle('active', on); b.setAttribute('aria-checked', String(on)); }
    this._showVbBot();
    const line = document.getElementById('vb-race-line');
    const tier = RACE_TIERS[this.selectedRace];
    if (line) line.textContent = tier
      ? `Racing ${botTeamName(botTeamFor(this.selectedBot))}: they finish on ${tier.medal} time` + (this.selectedRace === 'easy' ? ' (earns versus achievements, except House Champion)' : '')
      : '';
  }

  /**
   * The bot on your back seat, in 3D on the Solo Flight, in its own colours, with its name (Pete, 2026-11-18: "show
   * the bot 3d model and the color/name selected as it is changed"). "Nobody" shows an empty seat's words instead.
   */
  _showVbBot() {
    const canvas = /** @type {HTMLCanvasElement|null} */ (document.getElementById('vb-bot-canvas'));
    const nameEl = document.getElementById('vb-bot-name');
    if (!canvas || !nameEl) return;
    const bot = BOTS[this.selectedBot];
    nameEl.textContent = bot ? bot.name : 'Nobody: you ride alone';
    nameEl.style.color = bot ? bot.color : 'rgba(255,255,255,0.7)';
    canvas.classList.toggle('vb-empty', !bot);
    if (!bot) return;
    if (!this._vbPreview) {
      const def = SPECIAL_BIKES[SOLO_FLIGHT_BIKE_KEY];
      this._vbPreview = new DressingRoomPreview({ bike: { path: def.model, preset: null } });
    }
    this._vbPreview.show('vb', canvas, 'Stoker', { ...botStokerLook(bot.id), bot: bot.id });
    this._runVbPreview();
  }

  /** Draw the preview while the VERSUS BOTS screen is up (it stops by itself when it is not). */
  _runVbPreview() {
    if (this._vbPreviewRaf || !this._vbPreview) return;
    const step = (now) => {
      if (this._currentStep !== this.versusBotsStep || !this._vbPreview) { this._vbPreviewRaf = 0; return; }
      try { this._vbPreview.tick(now); } catch (e) { /* the next frame tries again */ }
      this._vbPreviewRaf = requestAnimationFrame(step);
    };
    this._vbPreviewRaf = requestAnimationFrame(step);
  }

  /** The race this ride has: VERSUS BOTS' tier, and none from anywhere else. */
  rideRaceTier() {
    return this._pendingMode === 'versusBots' && RACE_TIERS[this.selectedRace] ? this.selectedRace : 'off';
  }

  /** VERSUS BOTS' two teams: you (with the back seat's bot, if any) against the other two bots, all on the Solo Flight. */
  _versusBotTeams() {
    this._vbInputs = this._vbInputs || {};
    const bot = (id) => {
      this._vbInputs[id] = this._vbInputs[id] || new InputManager({ enableKeyboard: false, enableMotion: false, enableTouch: false });
      return { n: null, botId: id, input: this._vbInputs[id], type: 'bot', slotId: null, name: BOTS[id].name, label: BOTS[id].name, isP1: false };
    };
    const p1 = this._versusP1Descriptor();
    const you = [{ n: 1, input: this.input, type: p1.type, slotId: 'P1', name: p1.name, label: null, isP1: true }];
    if (BOTS[this.selectedBot]) you.push(bot(this.selectedBot));
    return [
      { id: 'A', bike: SOLO_FLIGHT_BIKE_KEY, members: you },
      { id: 'B', bike: SOLO_FLIGHT_BIKE_KEY, members: botTeamFor(this.selectedBot).map(bot) },
    ];
  }

  /** Pick the bot race tier for VERSUS BOTS (saved on this device). */
  pickRace(id) {
    this.selectedRace = saveRaceChoice(typeof localStorage !== 'undefined' ? localStorage : null, id);
    try { analytics.trackEvent('bot_race_pick', { race: this.selectedRace }); } catch { /* offline */ }
  }

  /** Pick the bot for the VERSUS BOTS back seat (saved on this device). */
  pickBot(id) {
    this.selectedBot = saveBotChoice(typeof localStorage !== 'undefined' ? localStorage : null, id);
    this._prefetchBot(this.selectedBot);
    try { analytics.trackEvent('player_bot_pick', { bot: this.selectedBot }); } catch { /* offline */ }
  }

  /**
   * Fetch a bot's rider file as soon as it is picked, so the ride does not wait for it (Pete, 2026-11-18:
   * "hesitation from the bot appearing"). Into the browser's cache only; once a bot.
   */
  _prefetchBot(id) {
    if (!id || !BOTS[id]) return;
    this._botFetched = this._botFetched || new Set();
    if (this._botFetched.has(id)) return;
    this._botFetched.add(id);
    try {
      const look = botStokerLook(id);
      const path = resolveRider('Stoker', look.outfit, look.body).path;
      if (path && typeof fetch === 'function') fetch(path, { cache: 'force-cache' }).catch(() => { this._botFetched.delete(id); });
    } catch (e) { this._botFetched.delete(id); }
  }

  _applyPresetToPreview() {
    try { this._applyPresetToPreviewInner(); } finally { this._syncRoomBikeRows(); }
  }

  _applyPresetToPreviewInner() {
    const key = this._presetKeys[this._presetIndex];
    const nameEl = document.getElementById('bike-name');
    // #611: the reward bikes (their own models) lock by their own achievement counts; the demo keeps them shut (#926)
    if (isSpecialBike(key)) { this._applySpecialToPreview(key, nameEl); return; }
    if (this._previewModel) this._previewModel.visible = true;
    this._hideSpecialPreviews();
    { const h = document.getElementById('bike-hint'); if (h) delete h.dataset.special; }
    // #641: the demo rides Grandma's Classic and Marmalade Express; the other
    // colours show, shut, as the full game's.
    const demoLocked = !bikeAllowed(getEditionRules(), key);
    // #736 · Jungle, Banana and Ocean are earned at 35 / 50 / 65 achievements
    const countProg = demoLocked ? null : countBikeProgress(key, this._earnedAchievementIds());
    const holiday = !!HOLIDAY_BIKES[key];
    const locked = demoLocked || (countProg ? !countProg.unlocked : (holiday && !this._isHolidayUnlocked(key)));
    nameEl.style.color = '';                         // every name in the logo's colours (index.html #bike-name)
    nameEl.classList.toggle('locked', !!locked);
    this.selectedPresetKey = locked ? 'default' : key;
    this.selectedPreset = locked || key === 'default' ? null : this._presetData[key];
    if (!locked && !this._attractTurning) analytics.trackEvent('bike_color_change', { preset_key: key });

    // Pete, 2026-11-10: a locked bike here shows its paint with a lock on its name (only the three reward
    // bikes are silhouettes); a holiday bike has the outfit it brings riding it, fully lit, locked or not
    if (holiday) {
      if (this._previewModel) this._previewModel.visible = false;
      this._hideSpecialPreviews(key);
      this._loadSpecialPreview(key, (sp) => {
        if (this._presetKeys[this._presetIndex] !== key) return;   // moved on while it loaded
        sp.model.visible = true;
        this._setSpecialDark(sp, false);   // Pete, 2026-11-10: lit even while locked (the lock is on its name)
      });
    } else {
      if (this._previewModel) this._previewModel.visible = true;
      this._hideSpecialPreviews();
      this._paintPreview(key);
    }

    const hintEl = this._bikeHintEl(nameEl);
    hintEl.title = '';
    hintEl.classList.add('bike-hint-low');   // (Pete, 2026-11-10: every bike's line at the bottom, below the bike and its geese)
    if (!locked) {
      nameEl.textContent = (holiday ? '🏆 ' : '') + (BIKE_NAMES[key] || key);
      if (holiday) { hintEl.innerHTML = this._outfitLine(key, true); hintEl.style.display = ''; }
      else hintEl.style.display = 'none';
      return;
    }
    nameEl.textContent = '🔒 ' + (BIKE_NAMES[key] || key);
    hintEl.style.display = '';
    if (demoLocked) {
      hintEl.innerHTML = 'In the full game' + this._outfitLine(key);
    } else if (countProg) {
      hintEl.innerHTML = `<span class="bike-count" style="font-size:1.3em;font-weight:700;color:rgba(255,255,255,0.9)">${countProg.have} of ${countProg.need}</span>`
        + '<br><span style="color:rgba(255,255,255,0.55)">achievements</span>';
      hintEl.title = `${BIKE_NAMES[key] || key}: earn any ${countProg.need} achievements`;
    } else {
      // per-bike progress, ✓ won / ✗ not yet, as short chips that wrap (Pete, 2026-11-10: a list one per line
      // hid the bike), then the outfit it brings; the full names in the tooltip
      const earnedIds = this._earnedAchievementIds();
      const reqs = HOLIDAY_BIKES[key].requires.map(k => {
        const achId = BIKE_ACHIEVEMENT_MAP[k];
        return { name: BIKE_NAMES[k] || k, done: !!(achId && earnedIds.includes(achId)) };
      });
      hintEl.innerHTML = '<span class="bike-reqs">' + reqs.map(r => `<span class="bike-req${r.done ? ' done' : ''}">${r.done ? '✓' : '✗'} ${r.name.split(' ')[0]}</span>`).join('') + '</span>'
        + this._outfitLine(key, true);
      hintEl.title = `${BIKE_NAMES[key] || key}: finish Grandma's on ` + reqs.map(r => r.name + (r.done ? ' ✓' : '')).join(', ');
    }
  }

  /** The line under the bike's name (made the first time). */
  _bikeHintEl(nameEl) {
    let hintEl = document.getElementById('bike-hint');
    if (!hintEl) {
      hintEl = document.createElement('div');
      hintEl.id = 'bike-hint';
      hintEl.style.cssText = 'font-size:10px;color:rgba(255,255,255,0.5);margin-top:2px;text-align:center;';
      nameEl.parentNode.insertBefore(hintEl, nameEl.nextSibling);
    }
    return hintEl;
  }

  /** Pete, 2026-11-10: "+ 🚴 Cyclists outfit" for a bike that brings one ('' for none); first = no line break before it. */
  _outfitLine(key, first = false) {
    const id = giftOutfit(key);
    const o = id && GOOSE_OUTFITS[id];
    return o ? (first ? '' : '<br>') + `<span class="bike-gift" data-outfit="${id}" style="color:rgba(255,236,170,0.85)">+ ${o.icon} ${o.label} outfit</span>` : '';
  }

  /** The chooser's frame in a colour bike's paint (its own colours for Grandma's Classic). */
  _paintPreview(key) {
    if (!this._previewModel || !this._previewOriginalMats) return;
    this._previewModel.traverse(child => {
      if (!child.isMesh) return;
      const orig = this._previewOriginalMats.get(child.name);
      if (!orig) return;
      child.material.copy(orig);
      child.material.needsUpdate = true;
    });
    const preset = key !== 'default' && this._presetData ? this._presetData[key] : null;
    if (!preset) return;
    this._previewModel.traverse(child => {
      if (!child.isMesh) return;
      const entry = preset[child.name];
      if (!entry) return;
      const mat = child.material;
      if (entry.color && mat.color) mat.color.set(entry.color);
      if (entry.emissive && mat.emissive) mat.emissive.set(entry.emissive);
      if (entry.metalness !== undefined) mat.metalness = entry.metalness;
      if (entry.roughness !== undefined) mat.roughness = entry.roughness;
      if (entry.opacity !== undefined) {
        mat.opacity = entry.opacity;
        mat.transparent = entry.opacity < 1;
      }
      if (entry.wireframe !== undefined) mat.wireframe = entry.wireframe;
      if (entry.side !== undefined) mat.side = entry.side;
      if (entry.disabledTextures) {
        for (const tk of entry.disabledTextures) mat[tk] = null;
        mat.needsUpdate = true;
      }
    });
  }

  _sendBikeSyncIfInRoom() {
    if ((this._currentStep === this.hostStep || (this._currentStep === this.levelStep && this._pendingMode === 'multiplayer')) && this.net && this.net.connected) {
      this.net.sendProfile(RoomProtocol.bikeSync(this.selectedPresetKey));
    }
  }

  /** Quality tier, live: Low drops the bike preview's shadows, resolution and frame rate. @param {'low'|'medium'|'high'} tier */
  setQualityTier(tier) {
    this._previewLow = tier === 'low';
    const r = this._previewRenderer;
    if (!r) return;
    r.setPixelRatio(this._previewLow ? 1 : Math.min(window.devicePixelRatio, 2));
    if (r.shadowMap.enabled === this._previewLow) {
      r.shadowMap.enabled = !this._previewLow;
      if (this._previewScene) this._previewScene.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
    }
  }

  _startPreviewLoop() {
    if (this._previewRafId) return;
    let frame = 0;
    const animate = () => {
      this._previewRafId = requestAnimationFrame(animate);
      // Low: every third frame (~20 fps), turning three steps at a time.
      const step = this._previewLow ? 3 : 1;
      if (frame++ % step !== 0) return;
      if (this._previewPivot) {
        this._previewPivot.rotation.y += 0.008 * step;
      }
      // #611 · the Time Warp's clock and flames run in the chooser too (not while it's a locked silhouette)
      const now = performance.now(), dt = Math.min(0.1, (now - (this._previewLast || now)) / 1000);
      this._previewLast = now;
      for (const sp of Object.values(this._specialPreviews || {})) {
        if (sp.stand) {                // the geese beside the bike: shown with it, idle and greeting
          sp.stand.visible = !!(sp.model && sp.model.visible);
          if (sp.stand.visible) for (const a of sp.actors) a.update(dt);
        }
        if (sp.riders && sp.model && sp.model.visible && !sp.dark) {   // Pete, 2026-11-10: the outfit geese pedal an earned bike
          sp.crank += 0.06 * step;
          sp.riders.setCrank(sp.crank);
          sp.riders.setDistance(sp.crank * 0.5);
          sp.riders.update();
        }
        if (!sp.model || !sp.model.visible || !sp.fx || sp.dark) continue;
        sp.fx.time = (performance.now() / 1000) % sp.fx.getClip().duration;
        sp.mixer.update(0);
      }
      if (this._warmQueue) this._warmQueue.step();   // a new model's first draw (this render paints over it)
      this._previewRenderer.render(this._previewScene, this._previewCamera);
    };
    animate();
  }

  _stopPreviewLoop() {
    if (this._previewRafId) {
      cancelAnimationFrame(this._previewRafId);
      this._previewRafId = null;
    }
  }

  /** Dispose preview renderer and scene to free GPU/CPU memory. */
  _disposePreview() {
    this._stopPreviewLoop();
    if (this._previewScene) {
      this._previewScene.traverse(child => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          if (Array.isArray(child.material)) {
            child.material.forEach(m => m.dispose());
          } else {
            child.material.dispose();
          }
        }
      });
      this._previewScene = null;
    }
    if (this._previewRenderer) {
      this._previewRenderer.dispose();
      this._previewRenderer.forceContextLoss();   // free the context now, not at GC
      this._previewRenderer = null;
    }
    this._previewCamera = null;
    this._previewOriginalMats = null;
  }

  _isHolidayUnlocked(bikeKey) {
    return holidayUnlocked(bikeKey, this._earnedAchievementIds());
  }
}
