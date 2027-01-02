// ============================================================
// GAME — orchestrator + boot (entry point)
// ============================================================

import * as THREE from 'three';
import { WarmQueue, warmScene, warmUp } from './gpu-warmup.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { colourwaysFor } from './goose-colourways.js';
import { PARTNER_LEFT_REASON } from './network-manager.js';
import { bikeModelPathFor, isRigTwin, isSpecialBike, ridesWithBot } from './special-bikes.js';
import { BotSync, botPartnerKey, recordBotRide, NO_BOT, BOTS } from './player-bots.js';
import { botTargetMs } from './bot-race.js';
import { withGrandmaFinished } from './achievement-defs.js';
import { getChooserGeese, setChooserGeese, isMobile, isTV, isLowPower, isDesktopApp, isAndroid, isIOS, EVT_COUNTDOWN, EVT_START, EVT_RESET, EVT_RESET_QUICK, EVT_PAUSE, EVT_RESUME, EVT_GAMEOVER, EVT_CHECKPOINT, EVT_FINISH, EVT_RETURN_ROOM, MSG_PROFILE, TUNE, BALANCE_DEFAULTS, GUEST_NAME, BIKE_MODEL_PATH, CHOOSER_MODEL_PATH, getShowRiders, getRidersLight, getShowSolo, getGooseOutfit, getGooseColourway, setGooseColourway, getSeatLooks, getP1Look, getShowFps, getPhysicsFx, DAILY_BOARD_ENABLED, applyDifficulty, applySteeringFeel, snapshotTuningBase, SITE_URL } from './config.js';
import { TUNING_BASE, setTuningBase, migrateSavedTuning, TUNING_SAVE_BASE_FLAG, tuningBaseFromSave, loadSteeringFeelPref, saveSteeringFeelPref, GYRO_MIN_SENSITIVITY, observedFullLeanDegrees } from './config.js';   // B2: un-feeled calibration base
import { RaceManager, FIRST_SEGMENT_BONUS_S } from './race-manager.js';
import { decideAfterCrash, countCrash } from './crash-policy.js';
import { crashTimeScale, clockHeld } from './crash-slowmo.js';
import * as records from './records.js';
import './build-badge.js';   // preview builds: which commit is on screen
import { installSlingshotMode } from './slingshot-mode.js';
import { installEconomyMode } from './economy-mode.js';
import { installHelpingHandMode, HELP_PROFILE_TYPE } from './helping-hand-mode.js';
import { buildLookahead, seatSeesLookahead, CAPTAIN_VIEW_M, LOOKAHEAD_M } from './lookahead.js';
import { createPingState, callSprint, addEmote, tickPing, syncMultiplier, EMOTES } from './sync-ping.js';
import {
  planDisruptions, disruptionAt, telegraphText, beatWindowFor, KIND, GUST_FORCE,
  gustEnvelope, COBBLES_LENGTH_M, TELEGRAPH_S, DURATION
} from './disruptions.js';
import { BEAT_WINDOW_S } from './pedal-scoring.js';

/** E-2 · what the banner says while an event is actually happening. */
const ACTIVE_TEXT = {
  gust: '💨 HOLD IT',
  cobbles: '🪨 ROUGH ROAD'
};
import { makePlacementSalt } from './daily-seed.js';
import { playDayKey } from './time-warp.js';   // #611 · the day the game is on (warped or real)
import {
  recordDailyFinish, recordRideStart, ridesStarted, firstTry, dailyStatus, recordPartner, computeStreak, computePairStreak, finishedToday,
  buildShareStrip, browserStore
} from './daily-ride.js';
import { buildResultCard, renderResultCard, linkFromStrip, steamSavedMessage } from './result-card.js';   // #657
import {   // #657 parts 2 + 3 · the TV's QR to the phone page, the House Tandem Discord post
  shareSurface, discordPostable, getDiscordAutoPost, setDiscordAutoPost, discordButtonLabel,
  cardUploadBlob, fetchShareConfig, uploadCard, postCardToDiscord,
} from './share-result.js';
import { API_BASE } from './config.js';
import { createPlaytime } from './playtime.js';   // housetandem-web #37 · time in game on the account
import { toast } from './slingshot-ui.js';
import { getLevelById, LEVELS, getInstructions, getMedals, TUTORIAL_PHASES, TUTORIAL_LAST_PHASE } from './race-config.js';
import { markTutorialDone, tutorialStore } from './tutorial-progress.js';
import { ContributionTracker } from './contribution-tracker.js';
import { CollectibleManager } from './collectibles.js';
import { ObstacleManager } from './obstacles.js';
import { GeeseManager } from './geese.js';
import { PhysicsFx } from './physics/physics-fx.js';
import { AchievementManager, showAchievementToast, showInfoToast } from './achievements.js';
import { GOOSE_OUTFITS } from './goose-outfits.js';
import { lockedOutfits, outfitLockHint } from './rewards.js';
import { gyroOnlySteer, lastCheckpointM } from './achievement-defs.js';
import { InputManager, readGyroRollMode, normalizeGyroRollMode, GYRO_MODE_KEY, setControllerManager, steamXInputMap } from './input-manager.js';
import { RowFocusController as FocusController, scrollWithStick, scrollPage } from './row-focus.js';   // #517: nearest-row up/down + scroll-into-view over the kit's controller
import { ROOM_MSG, RoomProtocol } from './lobby/room-protocol.js';
import { ROOM_WAIT_COPY, fmtClock } from './lobby/room-wait.js';   // #694 G: the disconnect pause says who + how long
import { PedalController } from './pedal-controller.js';
import { SharedPedalController } from './shared-pedal-controller.js';
import { BalanceController } from './balance-controller.js';
import { BikeModel } from './bike-model.js';
import { RemoteBikeState } from './remote-bike-state.js';
import { ChaseCamera } from './chase-camera.js';
import { FrontViewCamera } from './front-view-camera.js';
import { MusicTrack } from './music-track.js';
import { ControllerOverlayHud, getControllerOverlayPref } from './controller-overlay-hud.js';
import { playerLooks, lookToWire, lookFromWire, versusSeatLooks } from './player-look.js';   // #548
import { applyPlayerLed } from './player-led.js';   // #548
import { FpsMeter } from './fps-meter.js';
import { FinishCameraAnimation } from './finish-camera-animation.js';
import { ArrivalOrbit } from './tourist-arrival.js';
import { World } from './world.js';
// E-4 · Tourist Mode is NOT imported statically.
//
// js/tourist-world.js pulls 3d-tiles-renderer from a CDN. A static import here
// would make that CDN a boot dependency for every player in every mode — if it
// is blocked or slow, nobody rides, which is precisely the silent dead end A-7
// exists to prevent. It is loaded on demand instead, only when ?mode=tourist
// asks for it, and a failure to load degrades to the normal world with a
// message rather than a blank screen.
import { isTouristMode, getMapsApiKey, resolveTouristOrigin, resolveOriginAt, originFromAnchor, TOURIST_TUNE, TOURIST_MAX_RADIUS_M } from './tourist-config.js';
import { onRidersRight } from './road-side.js';
import { formatDistance, skipLabel, headingForBearing, interpolate, bearing as bearingBetween, CAP_HALF_M, rideLevelM, shortPlace } from './tourist-route.js';
import { TouristOdometer, OPEN_WORLD_PAY_CAP_M } from './tourist-odometer.js';
import { EVT_TOURIST_SKIP } from './config.js';
// #400 · how long a co-op Tourist pair waits for both tiles worlds before
// going back to the room (never an indefinite hang on a loading screen).
const TOURIST_READY_TIMEOUT_MS = 20000;
import { HUD, pedalButtonNames } from './hud.js';
import { GrassParticles } from './grass-particles.js';
import { GustVisual } from './gust-visual.js';
import { CobblesVisual } from './cobbles-visual.js';
import { Lobby } from './lobby.js';
import { GameRecorder, canRecordClips } from './game-recorder.js';
import { QuickMenu } from './quick-menu.js';
import { openModal, focusResult } from './ui-shell.js';   // #459: result screens + modals on the kit sheet
import { ArchIndicator } from './arch-indicator.js';
import { AudioEngine, MOTIF } from './audio-engine.js';
import { hapticCrash, hapticTreeHit, hapticCheckpoint, hapticFinish, hapticOffRoad, hapticBump, hapticPedal, hapticCobbles, setHapticSources } from './haptics.js';
import { DDAManager } from './dda-manager.js';
import * as analytics from './analytics.js';
import { resolveConsent, saveConsent, storedConsent, syncConsent } from './consent.js';
import { couchPair, guestCaptainSubmit, pairStatsForFinish } from './couch-pair.js';   // #609
import { perfProbe } from './perf-probe.js';
import { detectHardware, getCachedProfile, clearHardwareCache } from './hardware-detect.js';
import { PerfReadout } from './perf-readout.js';
import { getDisplayTest, setDisplayTest, clearDisplayTest, resolveDisplayTest, reloadForDisplayTest, displayTestActive } from './quality.js';
import { migrateQualityPref, getQualityPref, setQualityPref, getLearnedAuto, saveLearnedAutoTier, resolveQualityTier, setCurrentTier, tierBelow, autoFloorTier, tierRank, autoStepUpTarget, AutoTierWatcher, clipsOffAtBoot, keepDrawingBuffer, renderPixelRatio } from './quality.js';
import { ControllerRegistry } from '../shared/drivers/controller-registry.js';
import { ControllerManager } from '../shared/manager.js';
import { slotHasController, slotIsPhone, slotIn, bindControllerIn, moveControllerToPlace, placeNumber, slotControllerAvailable } from './controller-places.js';
import { hostMenuInput, hostSlot } from './host-input.js';   // lab #196 · the menus follow the host's controller
import { installHostPromptUI, hostPromptText, confirmLabelFor } from './host-prompt-ui.js';   // lab #196 · the host prompt for a controller
import { TeamRig, TEAM_COLORS } from './versus/team-rig.js';
import { VersusHud } from './versus/versus-hud.js';
import { VersusPedalHud } from './versus/versus-pedal-hud.js';
import { isBotTeam } from './versus/versus-bot.js';
import { botPush, botLean, botWantSpeed } from './versus/bot-pace.js';
import { bikeContact } from './versus/bike-contact.js';

/** #837 · how far each versus team starts from the road's centre (the road is 5 m wide). */
const VERSUS_LANE_M = 1.1;
import { isDemoEdition, getEditionRules, nextAllowedLevel, dailyRideGate, DEMO_NUDGE_AT } from './edition.js';
import { nextBikeGoal, nextBikeGoalText } from './bike-unlocks.js';   // #736
import { mergeRoomRules, partnerFromProfile } from './edition.js'; // PR #397 M1
import { installPhonePadUI } from './phone-controller/phone-pad-ui.js'; // phone controller (#421)
import { installPhonePoolUI } from './phone-controller/phone-pool-ui.js'; // more phones for co-op / versus (#562)
import { cleanRemote } from './remote-safe.js'; // partner data: no markup, real numbers (security)

// #421 · game states where a phone controller shows its pedals (else its menu pad).
const PHONE_RIDE_STATES = new Set(['countdown', 'calibrating', 'playing', 'finishCinematic', 'versusCinematic']);
const PHONE_STATE_CUES = { countdown: 'countdown', playing: 'go', victory: 'finish', versusResults: 'finish' };

// Demo checkpoint limit removed — demo users play the tutorial instead
const TUNING_KEY_PREFIX = 'tandemonium_motion_tuning';

// Grace period before surfacing the "reconnecting" badge / freezing the race.
// A brief partner phone-lock self-heals within ~1-2s (relay close → fast
// reconnect + the partner force-reconnects on unlock), so debouncing the
// presentation avoids a jarring freeze-flash for blips. See #320.
const RECONNECT_GRACE_MS = 2000;

// Disconnect pause (2026-10-23): a dropped controller or partner pauses the
// ride. After this long the player who's still here may ride on without them
// (in co-op the stoker can take over the bike).
export const DROP_TAKEOVER_MS = 20000;
// A pad must stay gone this long before the ride pauses (USB / BT blips).
const DROP_DEBOUNCE_MS = 300;

// Tutorial phase boundaries (TUTORIAL_PHASES, TUTORIAL_LAST_PHASE) live in
// race-config.js so the world's phase gates come from the same table (#543).

// Per-phase item layouts at absolute sequential distances
/** #512 · every tutorial present and pylon as { d, offset }, for the token planner. */
function tutorialLayout() {
  const flat = key => Object.values(TUTORIAL_ITEMS).flatMap(p => p[key]);
  return { presents: flat('collectibles'), obstacles: flat('obstacles') };
}
const TUTORIAL_ITEMS = {
  1: {
    // Same side first, shallow offsets, wide spacing
    collectibles: [
      { d: 38, offset: 1.0 },   // right
      { d: 53, offset: 1.0 },   // right (same side — just repeat the lean)
      { d: 68, offset: -1.0 },  // left (now learn the other direction)
      { d: 78, offset: -1.0 }   // left (same side — confirm you can do it)
    ],
    obstacles: []
  },
  2: {
    // Combines collecting + dodging — alternating sides, wider offsets
    collectibles: [
      { d: 105, offset: 1.8 },
      { d: 120, offset: -1.8 },
      { d: 135, offset: 1.8 }
    ],
    obstacles: [
      { d: 112, offset: -1.0 },
      { d: 127, offset: 1.0 },
      { d: 142, offset: -1.0 }
    ]
  }
};

/** Stoker: on TOO SLOW with no word from the captain for this long, say so. */
const STOKER_TOO_SLOW_STUCK_MS = 12000;
/** A partner's EVT_RETURN_ROOM copies land within ~0.5 s; later ones are not a new request. */
const RETURN_ROOM_DEDUPE_MS = 2000;
/** The same for the captain's EVT_START copies (a ride can't legitimately restart this fast). */
const START_DEDUPE_MS = 1500;

class Game {
  constructor() {
    // Renderer — quality tier (js/quality.js): URL param > Options choice >
    // Auto (what slow rides taught it, else hardware detection).
    migrateQualityPref();
    const _qualityParam = new URLSearchParams(window.location.search).get('quality');
    const _hwCached = getCachedProfile();
    const _learned = getLearnedAuto();
    const _q = resolveQualityTier({
      param: _qualityParam, pref: getQualityPref(), learned: _learned && _learned.tier,
      hwTier: _hwCached && _hwCached.tier, floor: autoFloorTier(isLowPower), tv: isTV,
    });
    /** @type {import('./quality.js').QualityTier} */
    this._quality = _q.tier;
    this._qualityAuto = _q.auto;
    // #456 Q2 · the tier rides proved too slow: Auto won't step back up to it
    // until the learned record expires (AUTO_TIER_DAYS).
    /** @type {import('./quality.js').QualityTier|null} */
    this._autoSlowTier = _learned ? _learned.slow : null;
    // Medium and Low both do everything the old two-tier "Low" did.
    this._lowQuality = this._quality !== 'high';
    setCurrentTier(this._quality);
    // Auto steps down a tier when rides stay slow. Not under automation:
    // headless smoke tests render at ~1 fps and would always step down.
    this._autoWatcher = navigator.webdriver ? null : new AutoTierWatcher();
    this._staticFrame = 0;
    this._ridersPending = false;

    // "Show Riders" (Options; default on for desktop, off on phones) gates the whole riders experience:
    // the goose model + front selfie-cam AND the richer lighting/tone-mapping
    // tuned for them. Off = the base game exactly as before. Read at boot;
    // toggling in Options re-applies everything live (_applyShowRiders).
    this._showRiders = getShowRiders();

    // Display testing for weak screens (a TV): Options → Display Testing, or
    // ?lines=N / ?aa=1|0 / ?debug=perf. Overrides on top of the quality tier:
    // render at N lines (see _pixelRatio), force edge smoothing on/off, and
    // show the perf readout. The URL wins over the saved settings.
    this._displayTest = resolveDisplayTest(new URLSearchParams(window.location.search), getDisplayTest());
    this._linesOverride = this._displayTest.lines;
    const _aa = this._displayTest.aa === 'on' ? true : this._displayTest.aa === 'off' ? false : !isLowPower && !this._lowQuality;
    // #456 · keeping the last frame's buffer costs a full-screen copy per frame
    // on TV / phone GPUs. Only clip recording wants it, so Low drops it when
    // clips are off. A context flag: it holds until the page reloads.
    this._preserveBuffer = keepDrawingBuffer(this._quality,
      clipsOffAtBoot({ search: window.location.search, canRecord: canRecordClips() }));
    this.renderer = new THREE.WebGLRenderer({ antialias: _aa, preserveDrawingBuffer: this._preserveBuffer });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(this._pixelRatio());
    this._initRideWarm();
    this.renderer.shadowMap.enabled = !isLowPower && !this._lowQuality;
    if (!isLowPower && !this._lowQuality) this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if (this._showRiders) {
      // Filmic tone mapping so PBR colors (the riders' brass/silk/coat, and the
      // world) read rich instead of the flat raw output. AgX keeps the Victorian
      // reds/browns true where ACES would desaturate them; exposure is the dial.
      this.renderer.toneMapping = THREE.AgXToneMapping;
      this.renderer.toneMappingExposure = 1.3;
    }
    document.body.prepend(this.renderer.domElement);

    // GPU device-lost recovery. A driver TDR (D3D "device removed") kills
    // the GL context; if it restores we resume, and if it doesn't come
    // back within a few seconds the device is gone for this context —
    // reload the page rather than spin on a dead renderer. (The Steam
    // build runs with in-process-gpu for the overlay, where Chromium
    // can't relaunch the GPU process, so the reload is the only recovery.)
    this._glContextLost = false;
    this._glRestoreTimer = null;
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault(); // signal that we want a restore attempt
      this._glContextLost = true;
      console.warn('WebGL context lost — pausing rendering, waiting for restore');
      this._glRestoreTimer = setTimeout(() => {
        console.warn('WebGL context not restored — reloading');
        try { analytics.trackEvent('gl_context_lost_reload'); } catch (err) {}
        window.location.reload();
      }, 4000);
    });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      if (this._glRestoreTimer) { clearTimeout(this._glRestoreTimer); this._glRestoreTimer = null; }
      this._glContextLost = false;
      console.warn('WebGL context restored — resuming');
      try { analytics.trackEvent('gl_context_restored'); } catch (err) {}
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.renderer.setPixelRatio(this._pixelRatio());
      this._refreshGpuResources();
    });

    // Scene
    this.scene = new THREE.Scene();

    this._riderEnvTex = null; // cached PMREM env, reused when Show Riders re-toggles
    // #456 · 'full' or 'lean' riders lighting (a dev switch, see getRidersLight)
    this._ridersLight = getRidersLight();
    if (this._showRiders) {
      this._ensureRiderEnv();
      this.scene.environment = this._ridersLight === 'lean' ? null : this._riderEnvTex;
    }

    // Sky gradient: rich blue top → soft light blue at horizon
    const skyCanvas = document.createElement('canvas');
    skyCanvas.width = 1;
    skyCanvas.height = 512;
    const ctx = skyCanvas.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0.0, '#1a6abf');   // deep blue (zenith)
    grad.addColorStop(0.3, '#3e9ce0');   // mid blue
    grad.addColorStop(0.6, '#8ecbf0');   // light blue
    grad.addColorStop(0.85, '#c8e4f8');  // pale sky
    grad.addColorStop(1.0, '#e4f0f8');   // near-white horizon
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1, 512);
    const skyTex = new THREE.CanvasTexture(skyCanvas);
    skyTex.magFilter = THREE.LinearFilter;
    this.scene.background = skyTex;

    // Fog matches horizon color for seamless blending
    this.scene.fog = new THREE.FogExp2(0xe4f0f8, 0.006);

    // Camera (FOV 70 for portrait)
    this.camera = new THREE.PerspectiveCamera(
      70, window.innerWidth / window.innerHeight, 0.1, 500
    );

    // Controller manager — owns slot/claim state, HID pool, sensor fusion.
    // P1 = slot[0] … P4 = slot[3]. Shared with the Lobby so join detection
    // in the lobby and in-race input read from the same source of truth.
    // P3/P4 exist for versus mode; solo/co-op paths only ever touch P1/P2.
    // One physical controller is one unit, one seat, whatever it arrives
    // through (WebHID, a frozen Gamepad entry, Steam's XInput twin): core owns
    // that since controller-core 0.7 (#607), fed Steam's slot map each frame.
    // Four PlayerControllerSlots at most (places P1–P4).
    // Every slot is kept while its controller is Unavailable: the lobby unbinds the
    // slot of a controller that stopped reporting itself (the frame loop), and a
    // disconnected controller's slot is kept everywhere, as before.
    this.controllerManager = new ControllerManager({
      maxPlayerControllerSlots: 4,
      unbindPlayerControllerSlotAfterUnavailableMs: Infinity,
      // Teams (controller-core 0.12): one team of up to two. Versus makes it two teams of
      // two while it is open (the lobby's _beginVersusTeams / _endVersusTeams).
      maxTeams: 1,
      maxPlayersPerTeam: 2,
    });
    // Slots core unbound this frame ({ id, reason }), heard through the manager's events.
    this._slotsUnboundThisFrame = [];
    this.controllerManager.on('player-controller-slot-unbound', ({ slot, reason }) => this._slotsUnboundThisFrame.push({ id: slot.id, reason }));
    // Lab #196 · the host (controller-core 0.16): one player leads the game and their controller
    // drives the menus. What the host's last controller was, and where: the host prompt after the
    // host left says it (the lab sends this event before it removes the host).
    this._lastHost = { kind: 'controller', place: 'P1' };
    // Lab #196 final check · a phone routed into Player 1 (Become host) whose place another
    // controller took gives Player 1 back (after the lab has finished: a refused move binds the
    // phone again at once).
    this.controllerManager.on('player-controller-slot-unbound', () => {
      if (this._phoneLetGoQueued) return;
      this._phoneLetGoQueued = true;
      queueMicrotask(() => {
        this._phoneLetGoQueued = false;
        const pool = this.phonePool && this.phonePool.pool;
        if (!pool) return;
        let any = false;
        for (const e of pool.entries.values()) if (e.letGoOfPlace && e.letGoOfPlace()) { any = true; console.log(`[host] ${e.identity.name} gave Player 1 back (another controller took it)`); }
        if (any) pool._changed();
      });
    });
    this.controllerManager.on('player-controller-slot-unbound', ({ slot }) => {
      if (slot.player && slot.player === this.controllerManager.host) this._lastHost = { kind: slotIsPhone({ exists: true, controller: slot.controller }) ? 'phone' : 'controller', place: slot.id };
    });
    /** The menus read this: the host's input (Player 1's unless the host is in another place). */
    this.menuInput = hostMenuInput({ mgr: this.controllerManager, p1: () => this.input, inputs: () => this._localInputs() });
    // InputManager answers Steam-twin / rumble questions from the manager's units.
    setControllerManager(this.controllerManager);
    // #548 · each player's saved controller colour (Wardrobe) is what the manager
    // lights their pad with when it claims it.
    for (let n = 1; n <= 4; n++) applyPlayerLed(this.controllerManager, n, playerLooks.get(n).led);
    // The Wardrobe (lobby) changed a look: Settings' Player 1 rows follow, and an
    // online partner gets the new look. The geese follow on the next frame (_syncRiderLooks).
    window.addEventListener('tandemonium:look-changed', (e) => {
      const n = e && e.detail ? e.detail.n : 0;
      if (n === 1) this._updateOptionsGooseOutfitUI();
      // #672: in the room (before the first ride) the session is the lobby's, not the game's yet.
      const roomNet = this.lobby && this.lobby.net;
      if (n === 1 && this.net && this.net.connected) this._sendProfile();
      else if (n === 1 && roomNet && roomNet.connected && this.lobby._roomRole) this.lobby._sendRoomProfile();
    });
    // Fire-and-forget: pair approved HID devices and listen for hot-plug events.
    this.controllerManager.autoPoolApprovedHid()
      .then(() => this.controllerManager.wireHidHotplug())
      .catch((err) => console.warn('controller manager init failed', err));

    // Components
    this.input = new InputManager({ manager: this.controllerManager, slotId: 'P1' });
    // #421 · a phone on another device can steer + pedal Player 1, and work
    // the menus (its menu pad is a gamepad on this.input). Its Pause button
    // and a dropped phone both pause: the pause menu mid-ride (#459), else
    // the options overlay.
    this.phonePad = installPhonePadUI(this.input, {
      // #908 · Player 1's phone is a lab phone controller bound in place P1 (below).
      onStatus: (s) => this._phoneOneStatus(s),
      // Lab #196 · the phone's panel closed while the phone was away or the prompt showed: DONE.
      onDismiss: () => this.controllerManager.dismissHostPrompt(),
      // Lab #196 · the prompt's words for its case (who, the confirm glyph, where a taker goes).
      promptWords: (reason) => this._hostPromptWords(reason, 'phone'),
      // #908 · Player 1 already has a controller: a phone that scans joins as the next player.
      // #909 · Disconnect with a controller waiting in another place: the prompt, so it can move up.
      // Lab #196 · that is the lab's "host left" prompt: the phone's player was the host, a player
      // stays, and a controller that could take the host is here (a pad, or another phone
      // controller); the lab shows it at the next frame, the panel says it at once.
      promptAfterDisconnect: () => { const m = this.controllerManager; return !slotIn(m, 'P1') && m.players.length > 0 && m.hostTakerConnected(); },
      openInstead: () => {
        if (!this._p1HasOtherController()) return false;
        this.phonePool?.open({ next: true });
        return true;
      },
      onPause: () => { if (!this._optionsOpen && !this._pause) this._pauseOrOptions(); },
      onDrop: () => {
        const local = this.mode === 'solo' || this.mode === 'local' || this.mode === 'versus';
        if (!local || !PHONE_RIDE_STATES.has(this.state) || this._optionsOpen || this._pause) return;
        // #529: the drop opens the phone's own QR panel, which _canPause
        // normally refuses under; the pause menu sits beneath it instead and is
        // still there once the phone is back.
        if (this._canPause({ phonePanel: true })) this._openPause({ phonePanel: true });
        else this._openOptions();
      },
    });
    this._phonePadState = null;
    // #562 · more phones: the co-op host step's "Scan to join" QR and the
    // versus screen's "Use your phone as a controller". They are seats 2..4 of
    // Player 1's pad room (one relay room, one QR for every phone). Each joined
    // phone is a controller with its own InputManager; a seat that takes it
    // rides with it. Its Pause pauses, like Player 1's phone.
    this.phonePool = installPhonePoolUI({
      room: this.phonePad,
      onChange: () => this.lobby?._syncHostJoinQr?.(),
      makeInput: () => new InputManager({ enableKeyboard: false, enableMotion: false, enableTouch: false, phoneOnly: true }),
      p1Input: this.input,
      // #848 · nobody on Player 1. #909 review: by place P1 (a disconnected pad's kept slot is somebody).
      p1Free: () => !slotIn(this.controllerManager, 'P1') && !this.phonePad.connected,
      manager: this.controllerManager,   // #908 · each joined phone is a phone controller
      onPause: () => { if (!this._optionsOpen && !this._pause) this._pauseOrOptions(); },
    });
    // #908 · a controller took place P1 while Player 1's phone QR was up and no phone had
    // scanned it yet: that QR would now share Player 1, so the join QR takes its place.
    // #909 · the prompt is up and every team is full: the refused press is a controller for Player 1.
    // (Lab #196: the lab makes no host of a refused press; Tandemonium's rule moves it into P1.
    // Owner: only the confirm button takes the host, so only a refused confirm press does.)
    this.controllerManager.on('controller-refused', ({ controller }) => {
      const st = this._hostPrompt;
      if (st && !st.taken && !st.pendingTake && controller && controller.kind !== 'phone' && this._confirmHeld(controller) && this._hostTargetPlace() === 'P1') this._takePlayerOne(controller);
    });
    // Lab #196 · the host prompt is the lab's; Tandemonium adds "and move it into Player 1".
    this.hostPromptUI = installHostPromptUI({ onDone: () => this.controllerManager.dismissHostPrompt() });
    this.controllerManager.on('host-prompt-changed', () => this._syncHostPrompt());
    this.controllerManager.on('host-changed', (e) => this._onHostChanged(e));
    // #909 review: whenever a controller takes P1 while Player 1's phone controller is offered
    // and no phone is on it (its panel open or not), that offer is withdrawn, so a phone never
    // shows "Player 1" while driving nobody. When its panel was up, the join QR takes its place.
    this.controllerManager.on('player-controller-slot-bound', ({ slot }) => {
      const pp = this.phonePad;
      // #909 review · the prompt is up and a controller's press bound it in another place (a pad
      // that woke with that press, say): that press takes Player 1. Lab #196: the lab makes that
      // player the host ('host-changed' reason 'prompt', after this event) and _onHostChanged
      // moves it into P1.
      if (slot.id !== 'P1' || slotIsPhone(slot) || !pp || this._takingP1 || pp.connected || pp.status === 'idle') return;
      if (pp.phoneControllerOneOpen) { pp.setPhoneControllerOneOffer(false); return; }   // #848 · the shared QR's Player 1
      // #909 · the prompt after Disconnect (P1 free): a fresh press bound P1 itself. That ends it
      // (the lab makes it the host; the panel closes once its press is let go).
      if (this._hostPrompt) { pp.close(); return; }
      const wasOpen = pp.panelOpen;
      pp.closePanel?.();
      pp.close();
      if (wasOpen) this.phonePool?.open({ next: true });
    });

    // Controller overlay — live 3D tiles of each rider's pad (C, or the quick
    // menu's CONTROLLERS entry). Reads the same slots the InputManagers do; the
    // saved preference is applied here without being re-written.
    this.controllerHud = new ControllerOverlayHud();
    this.controllerHud.setEnabled(getControllerOverlayPref(), { persist: false });
    // Default haptic target: P1's InputManager. Updated in _onLocalReady
    // to include P2's InputManager so both players rumble on shared events.
    setHapticSources([this.input]);
    this.pedalCtrl = new PedalController(this.input);
    this.balanceCtrl = new BalanceController(this.input);
    // Tourist Mode (#333): stream a real-world location from Google
    // Photorealistic 3D Tiles instead of the procedural road. The bike,
    // camera, physics and loop are reused unchanged; only the world source
    // swaps. The bike's roadPath is null so TouristWorld owns vertical
    // placement via ground-following raycasts.
    this.isTourist = isTouristMode();
    this._touristPending = false;
    // Riders model (goose captain + stoker) when Show Riders is on, else the
    // plain frame. Applied in both worlds so Tourist Mode shows the riders too.
    const bikeModelPath = this._showRiders ? BIKE_MODEL_PATH : CHOOSER_MODEL_PATH;
    if (this.isTourist) {
      const apiKey = getMapsApiKey();
      if (!apiKey) {
        console.error('[Tourist Mode] No Google Map Tiles API key found. ' +
          'Run `npm run gen-tourist-key` (reads .env), or pass ?key=YOUR_KEY, ' +
          'or set localStorage "tourist_maps_key".');
      }
      // Start on the procedural world so the game is up and playable, then
      // swap when the tiles module arrives (E-4).
      this.world = new World(this.scene, { lowEnd: this._lowQuality, tier: this._quality, showRiders: this._showRiders, ridersLight: this._ridersLight });
      this.bike = new BikeModel(this.scene, bikeModelPath);
      this.bike.roadPath = this.world.roadPath;
      this._touristPending = true;
      this._loadTouristWorld(apiKey);
    } else {
      this.world = new World(this.scene, { lowEnd: this._lowQuality, tier: this._quality, showRiders: this._showRiders, ridersLight: this._ridersLight });
      this.bike = new BikeModel(this.scene, bikeModelPath);
      this.bike.roadPath = this.world.roadPath;
    }
    this.world.warm = (object) => this._warmModel(object);   // late models (Grandma) are warmed before they show
    this._applyTierView();
    this._applyRidersEnv();
    this.chaseCamera = new ChaseCamera(this.camera);
    // Picture-in-picture front-facing "selfie cam" — only with the riders model
    // (it exists to show off their lean).
    this.frontView = this._showRiders ? new FrontViewCamera(this.camera) : null;
    this.hud = new HUD(this.input);
    // FPS readout (Options → FPS Display) — ticks in _loop, so it reads in
    // every mode and state.
    this.fpsMeter = new FpsMeter();
    this.fpsMeter.setVisible(getShowFps());
    this.perfReadout = this._displayTest.perf ? new PerfReadout(this) : null;
    this.grassParticles = new GrassParticles(this.scene);
    // E-2 · the wind you can see during a gust.
    this.gustVisual = new GustVisual(this.scene);
    // E-2 · cobbled stretches, laid at the start of the ride so you see them coming.
    this.cobblesVisual = new CobblesVisual(this.scene);
    this.archIndicator = new ArchIndicator(this.scene);
    this._partnerBikeColor = null;
    this.recorder = new GameRecorder(this.renderer.domElement, this.menuInput);   // lab #196 · its preview is a menu: the host's controller
    // #daily-ride-clips · the clip preview's POST GIF TO DISCORD, any ride.
    this.recorder.discordClip = {
      apiBase: API_BASE,
      configured: () => fetchShareConfig({ apiBase: API_BASE }).then((c) => c.discord),
      token: () => {
        const auth = this.lobby && this.lobby.auth;
        if (!auth || !auth.getToken || !auth.hasIdentity || !auth.hasIdentity('discord')) return null;
        return auth.getToken() || null;
      },
      caption: () => {
        const level = this.lobby && this.lobby.selectedLevel;
        return level && level.name ? 'Tandemonium · ' + level.name : 'Tandemonium';
      },
    };
    // NOTE: clip recording is NOT gated on the general _lowQuality render flag.
    // The recorder runs its own GPU-readback probe (_detectLowEndDevice) to
    // decide if recording is viable. A coarse/stale hardware-tier
    // classification was wrongly disabling clips on capable desktops even when
    // that probe passed (issue: sup=true at construction, then overridden).
    // Manual "Low" in Options still disables recording (see _setQuality).

    // Mode
    this.mode = 'solo'; // 'solo' | 'captain' | 'stoker' | 'local' | 'versus'
    this.net = null;
    // Versus (issue #351): teams payload from the lobby, set in _onVersusReady.
    this._versusTeams = null;
    this.versusRigs = null; // [TeamRig, TeamRig] while a versus session is live
    this.versusFrontViews = null; // per-rig front-cam PiPs (Show Riders + versus)
    this.versusPedalHuds = null;  // per-rig pedal button + rhythm-arrow visuals
    this.versusHud = null;  // VersusHud instance (created at first versus countdown)
    this._versusPaused = false; // true while a member's pad is disconnected
    this._versusWinner = null;  // winning/losing rigs during cinematic + results
    this._versusLoser = null;
    this.sharedPedal = null;
    this.remoteBikeState = null;
    this.remoteLean = 0;
    // Local multiplayer (same-screen): second InputManager + balance controller for P2.
    // Created in _onLocalReady when P2 clicks JOIN RIDE on the host page; null otherwise.
    this.inputP2 = null;
    this.balanceCtrlP2 = null;
    this._localP2Type = null; // 'gamepad' | 'keyboard'
    this._mpPrevUpP2 = false;
    this._mpPrevDownP2 = false;
    this._localP2Disconnected = false;
    this._partnerHasTilt = undefined; // undefined = unknown, true/false = received
    this._onPartnerTiltStatus = null;
    this._stokerReady = false;        // captain-side: stoker tapped through start prompt
    this._onStokerReady = null;
    this._partnerCanSteer = true;     // captain-side: partner has a working steering input
    this._partnerMethod = null;       // captain-side: partner's chosen input method
    this._chosenInputMethod = null;   // stoker-side: input picked on the start screen
    this._inputChoiceOpen = false;    // stoker-side: input-choice overlay is up
    this._partnerServerId = null;
    this._remoteLastFoot = null;
    this._remoteLastTapTime = 0;
    // Reusable remoteData object (avoid per-frame allocation)
    this._remoteData = { remoteLean: 0, remoteLastFoot: null, remoteLastTapTime: 0 };
    this._stateSendTimer = 0;
    this._stateSendInterval = 1 / 30; // 30Hz
    this._leanSendTimer = 0;
    this._leanSendInterval = 1 / 30; // 30Hz
    this._mpPrevUp = false;
    this._mpPrevDown = false;
    this._stokerWasFallen = false;
    this._stokerTimeoutShown = false;
    this._reconnecting = false;
    this._reconnectGraceTimer = null; // debounce timer for _showReconnecting (#320)
    this._drop = null;          // disconnect pause: { who, since, ... } or null
    this._netLost = false;      // the room transport gave up (onDisconnected)
    this._p1PadSeen = false;    // P1 rode on a pad this ride (so a drop pauses)
    this._p1PadWaived = false;  // P1 chose Resume without their pad
    this._dropCandidate = null; // { who, since } while debouncing
    this._takeoverSaved = null; // P1's input + balance while P2 has taken over

    // Recording partner pedal flash tracking
    this._recLastTapTime = 0;
    this._recLastFoot = null;
    this._recFlashTimer = 0;
    this._recFlashFoot = null;
    this._recFlashWrong = false;

    // Recording checkpoint flash tracking
    this._checkpointFlashTime = 0;

    // Options overlay state
    this._optionsOpen = false;
    this._gpPrevStart = false;
    this._gpPrevB = false;
    this._initOptionsOverlay();
    this._initVersusPedals();

    // Async hardware detection (first visit, no cache, no manual override)
    if (!_hwCached && this._qualityAuto) {
      detectHardware().then(result => {
        // A "low" GPU starts at Medium. Don't disable clip recording here —
        // the recorder's own GPU-readback probe is authoritative; auto
        // render quality shouldn't kill clips on a machine that can record.
        if (result.tier === 'low' && this._qualityAuto && this._quality === 'high') this._setTier('medium');
      });
    }

    // D-pad + face button edge detection for gameplay buttons
    this._dpadPrevUp = false;
    this._dpadPrevDown = false;
    this._dpadPrevLeft = false;
    this._dpadPrevRight = false;
    this._gpPrevY = false;
    this._gpPrevA = false;
    this._gpPrevL3 = false;

    // Tap center of screen to recalibrate tilt (mobile)
    this.renderer.domElement.addEventListener('touchstart', (e) => {
      if (this.state !== 'playing') return;
      if (!this.input.motionEnabled && !this.input.gyroConnected) return;
      this._recalibrateTilt();
    });

    // (WebGL context loss/restore handlers consolidated with the GPU
    // device-lost recovery block registered right after renderer creation.)

    // FPS tracking for analytics
    this._fpsDtSum = 0;        // sum of frame durations this ride (seconds)
    this._fpsFrameCount = 0;   // frames sampled this ride
    this._fpsMinDt = Infinity; // shortest frame time seen during ride
    this._fpsMaxDt = 0;        // longest frame time seen during ride
    this._rideStartTier = null; // #456 · the tier this ride's first sampled frame ran at
    this._rideAutoChanged = false; // #456 · Auto stepped the tier down during this ride
    this._rideAutoUp = false;      // #456 Q2 · Auto stepped the tier up during this ride (at most once)

    // DDA (Dynamic Difficulty Adjustment)
    this.ddaManager = null;

    // Calibration tip (shown once per session)
    this._shownCalibTip = false;

    // Victory overlay input cooldown
    this._overlayCooldownUntil = 0;

    // Safety mode. The starting value now comes from the difficulty preset
    // (A-5): on for tutorial and chill, off for adventurous and daredevil, so
    // the instructions can tell the truth about whether you can fall. Once the
    // player touches the button, their choice sticks for the session.
    this.safetyMode = true;
    this._safetyTouched = false;
    this.safetyBtn = document.getElementById('safety-btn');
    this.safetyBtn.addEventListener('click', () => {
      this.safetyMode = !this.safetyMode;
      this._safetyTouched = true;
      this._updateSafetyBtn();
    });

    // Speed mode (off by default)
    this.autoSpeed = false;
    this.speedBtn = document.getElementById('speed-btn');
    this.speedBtn.addEventListener('click', () => {
      this.autoSpeed = !this.autoSpeed;
      this.speedBtn.className = 'side-btn ' + (this.autoSpeed ? 'speed-on' : 'speed-off');
      this.speedBtn.textContent = this.autoSpeed ? 'ON\nSPEED' : 'SPEED';
    });

    // Reset button
    document.getElementById('reset-btn').addEventListener('click', () => {
      this._resetGame();
    });


    // Lobby / Room button
    this._lobbyBtn = document.getElementById('lobby-btn');
    this._lobbyBtn.addEventListener('click', () => {
      if (this._touristEndOnLeave()) return;   // #802: an open Map Tourist ride gets its end screen
      this._closeRideAnalytics('lobby_button');
      if (this.net) {
        this._returnToRoom();
      } else {
        this._returnToLobby();
      }
    });

    // D6 (#400) · the tutorial's way out, and its one-tap way on.
    this._onTap('btn-tutorial-skip', () => this._skipTutorial());
    this._onTap('btn-tutorial-next', () => this._nextAfterTutorial());

    // #459 item 12 · the pause menu (Start / Esc mid-ride; js/ui-shell.js modal).
    this._pause = null;   // the open modal, or null
    this._onTap('btn-pause-resume', () => this._closePause('resume'));
    this._onTap('btn-pause-steam-join', () => this._acceptSteamJoin());   // #694 E5
    this._onTap('btn-pause-restart', () => { this._closePause('restart'); document.getElementById('reset-btn').click(); });
    this._onTap('btn-pause-settings', () => this._openOptions());   // over the pause; closing it re-focuses the menu
    this._onTap('btn-pause-help', () => this._openHelpModal());
    // #576 · the ride toggles from a pad: they flip the hidden side buttons (the
    // single source of truth) and stay in the menu so the new ON / OFF shows.
    this._onTap('btn-pause-safety', () => { this.safetyBtn.click(); this._syncPauseToggles(); });
    this._onTap('btn-pause-speed', () => { this.speedBtn.click(); this._syncPauseToggles(); });
    this._onTap('btn-pause-clip', () => { this._closePause('clip'); this.recorder.saveClip(); });
    this._onTap('btn-pause-end', () => {
      // END RIDE = the ride's own LOBBY / ROOM button (the ranked-run confirm lives there).
      const wasPaused = !!this._pause;
      this._lobbyBtn.click();
      // Declined the confirm: still riding, still paused.
      if (wasPaused && this._pause && this.state === 'playing') this._pause.refocus();
    });
    // Esc mid-ride opens the pause menu; the open sheet handles its own Esc
    // (closing = Resume) and marks the event, so this never reopens it.
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.repeat) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (this._optionsOpen || this._pause || !this._canPause()) return;
      e.preventDefault();
      this._openPause();
    });
    // #459 item 18 · the pad's View / Share / Create button is Help, here as in the lobby.
    this._gpPrevView = false;
    // Pad glyphs on buttons show while a pad drives the menus (css/shell.css).
    this._syncPadMenus();

    // B-5 · end-screen calls to action (wishlist / send a link).
    this._wireCtaButtons();
    // #400 D4 · the end screens' GARAGE → buttons.
    this._wireEconomyButtons();
    // E-3 · the touch sprint/emote row.
    this._wirePingRow();
    // D-3 · share the day's result.
    for (const which of ['victory', 'gameover']) {
      this._onTap('btn-daily-share-' + which, () => this._shareDailyResult(which));
    }
    this._wireShareSheet();   // #657

    // Try Again from disconnect overlay
    this._onTap('btn-try-reconnect', () => {
      if (this._drop) {
        // Paused mid-ride: stay paused while it reconnects.
        if (this.net) this.net.retryConnection();
        return;
      }
      document.getElementById('disconnect-overlay').style.display = 'none';
      this._clearOverlayButtons();
      if (this.net) this.net.retryConnection();
    });

    // Return to lobby from disconnect overlay
    this._onTap('btn-return-lobby', () => {
      document.getElementById('disconnect-overlay').style.display = 'none';
      this._clearOverlayButtons();
      if (this._drop) this._endDropPause();
      this._drop = null;
      this._returnToLobby();
    });

    // Disconnect pause: keep riding without the controller (solo / P1).
    this._onTap('btn-drop-resume', () => {
      if (!this._drop) return;
      this._p1PadWaived = true;
      this._endDropPause();
    });
    // Disconnect pause, after DROP_TAKEOVER_MS: ride on without them.
    this._onTap('btn-ride-alone', () => this._rideOnAlone());

    // Game Over: save clip
    this._onTap('btn-gameover-clip', () => {
      if (this.recorder) this.recorder.saveClip();
    });

    // Game Over: skip checkpoint (DDA)
    this._onTap('btn-skip-checkpoint', () => {
      analytics.trackRideEvent('dda_assist_accepted', this.bike ? this.bike.distanceTraveled : 0, {
        type: 'checkpoint_skip',
      });
      if (this.ddaManager) {
        this.ddaManager.acceptedCount++;
        this.ddaManager.skipsUsed++;
      }
      this._hideGameOver();
      if (this.raceManager) {
        // #403: the Royal Shortcut — no medal or best for this ride, and the
        // helping hand resets with the count (before the timer is refilled).
        this._helpMarkSkipped();
        this._helpOnCheckpoint();
        // Find next unpassed checkpoint
        let nextCp = this.raceManager.raceDistance;
        for (const cp of this.raceManager.checkpoints) {
          if (!this.raceManager.passedCheckpoints.has(cp)) {
            nextCp = cp;
            break;
          }
        }
        // Mark it as passed with score penalty
        this.raceManager.passedCheckpoints.add(nextCp);
        this.raceManager.resetSegmentTimer(nextCp);
        this.bike.resetToDistance(nextCp);
        if (this.ddaManager) this.ddaManager.onCheckpointPassed(nextCp);
        this._showCheckpointFlash();
      }
      this._resumeCountdown();
    });

    // Game Over: restart
    this._onTap('btn-restart', () => {
      if (this.mode === 'stoker' && this.net) {
        // Stoker requests restart — captain drives the reset
        this._hideGameOver();
        this.net.sendEvent(EVT_RESET);
        const statusEl = document.getElementById('status');
        statusEl.textContent = 'Waiting for captain...';
        statusEl.style.color = '#ffffff';
        statusEl.style.fontSize = '';
        return;
      }
      this._hideGameOver();
      this._resetGame();
    });

    // Game Over: return to room (stay connected)
    this._onTap('btn-gameover-room', () => {
      this._hideGameOver();
      this._returnToRoom();
    });

    // Game Over: quit (full disconnect)
    this._onTap('btn-gameover-lobby', () => {
      this._hideGameOver();
      this._closeRideAnalytics('end_ride');
      this._returnToLobby();
    });


    // Race
    this.raceManager = null;
    this.contributionTracker = null;
    this.collectibleManager = null;
    this.tokenManager = null;        // #512 · the Tandem Token runs (js/token-runs.js)

    // Achievements (persists across sessions)
    this.achievements = new AchievementManager();
    this.achievements.onEarned = (a) => this._onAchievementEarned(a);   // #401: every unlock, any source
    // #666: a demo guest in a full-game host's room earns the full game's achievements (held).
    this.achievements.guestPassSource = () => (this.mode === 'captain' || this.mode === 'stoker') && !!this._roomRules().guestPass;
    this.achievements.listen(window);                                   // #401: economy + Slingshot events
    this._updateBadges();

    // Contribution bar elements
    this._contribBar = document.getElementById('contribution-bar');
    this._contribCaptain = document.getElementById('contrib-captain');
    this._contribStoker = document.getElementById('contrib-stoker');

    // Victory overlay buttons
    this._onTap('btn-play-again', () => {
      analytics.trackConversion('replay_click', this.mode !== 'solo' ? 'mp_results' : 'solo_results');
      if (this.mode === 'stoker' && this.net) {
        // Stoker requests restart — captain drives the reset
        this._hideVictory();
        this.net.sendEvent(EVT_RESET);
        const statusEl = document.getElementById('status');
        statusEl.textContent = 'Waiting for captain...';
        statusEl.style.color = '#ffffff';
        statusEl.style.fontSize = '';
        return;
      }
      this._hideVictory();
      this._resetGame(false, true);
    });
    this._onTap('btn-next-level', () => {
      this._hideVictory();
      // Advance to the next level this edition offers and that is unlocked
      // (#400: never into a locked or demo-excluded level).
      const next = this._nextLevel();
      if (next) {
        this.lobby.selectedLevel = next;
        this.lobby._updateDifficultyVisibility(next.id);   // the road's fixed difficulty
        // PR #397 m11: the captain drives level changes — the stoker adopts
        // this levelSync, then the EVT_RESET below rebuilds its ride on it.
        if (this.mode === 'captain' && this.net && this.net.connected) {
          this.net.sendProfile(RoomProtocol.levelSync(next.id, this.lobby._levelSyncExtra(next)));
        }
        this._resetGame(false, true);
      } else if (this._roomRules().isDemo) {
        this._showDemoEnd();
      } else {
        this._returnToLobby();
      }
    });
    // #400 · the demo's end screen (NEXT LEVEL after its last road).
    this._onTap('btn-wishlist-demo-end', () => {
      try { analytics.trackWishlistClick('demo_end'); } catch {}
      window.open('https://store.steampowered.com/app/4482940/Tandemonium/', '_blank', 'noopener');
    });
    // PR #397 m11: in a room, the demo's end goes back to the room together.
    this._onTap('btn-demo-room', () => {
      this._hideDemoEnd();
      this._returnToRoom();
    });
    this._onTap('btn-demo-lobby', () => {
      this._hideDemoEnd();
      analytics.setPage('lobby');
      this._returnToLobby();
    });
    // #802 · Map Tourist's end screen
    this._onTap('btn-tourist-another', () => this._touristAnotherPlace());
    this._onTap('btn-tourist-explore', () => this._touristKeepExploring());
    this._onTap('btn-tourist-clip', () => this._touristShareClip());
    // Victory: return to room (stay connected)
    this._onTap('btn-victory-room', () => {
      this._hideVictory();
      this._returnToRoom();
    });

    // Victory: quit (full disconnect)
    this._onTap('btn-victory-lobby', () => {
      this._hideVictory();
      analytics.setPage('lobby');
      this._returnToLobby();
    });

    // Overlay gamepad navigation (game-over, victory, disconnect, tutorial-end,
    // options, input-choice) — driven by the shared nav-core FocusController
    // (#318). Vertical button stack + an optional slider (steering-feel), with
    // a confirm cooldown (_overlayCooldownUntil) so a held A / a just-opened
    // victory screen can't be dismissed instantly.
    this._overlayFocus = new FocusController({
      input: this.menuInput,   // lab #196 · the host's controller (Player 1's, unless the host is elsewhere)
      orientation: 'vertical',
      canConfirm: () => performance.now() >= this._overlayCooldownUntil,
      // B on an overlay: whatever the screen registered (#459: the Garage's
      // Close; modals set their own through js/ui-shell.js). Cleared with the
      // buttons, so no screen inherits another's Back.
      onBack: () => { if (this._overlayBack) this._overlayBack(); },
      // #517: up / down past the last row (a result screen's buttons) scrolls
      // what is above them, so a long list of unlocks can be read with the pad.
      onEdge: (dir) => scrollPage(this._overlayScrollBox(), dir),
    });
    this._overlayBack = null;

    // Game state
    this.state = 'lobby'; // 'lobby' | 'instructions' | 'countdown' | 'slingAim' | 'slingTally' | 'playing' | 'finishCinematic' | 'gameover' | 'victory' | 'versusResults' | 'slingGarage' | 'slingResults'
    this._finishCinematic = null;
    this.countdownTimer = 0;
    this._lastCountNum = 3;
    this.instructionsEl = document.getElementById('instructions');
    this.audioEngine = new AudioEngine();
    // Optional real goose recording for the scatter honk (#363). Fire and
    // forget: absent or undecodable, the synthesized honk stays in use, so
    // the build never depends on the asset existing.
    this.audioEngine.loadGooseSample('assets/goose-honk.mp3').then((ok) => {
      if (!ok) return;
      const n = this.audioEngine._gooseOnsets?.length || 0;
      console.log(`Goose honk: recorded sample, ${n} honk onsets detected`);
    });
    this.audioCtx = null; // mirrors audioEngine.ctx once created (recorder API)

    // Lobby
    this.lobby = new Lobby({
      onSolo: () => this._onSolo(),
      onMultiplayerReady: (net, mode) => this._onMultiplayerReady(net, mode),
      onLocalReady: (opts) => this._onLocalReady(opts),
      onVersusReady: (opts) => this._onVersusReady(opts),
      onTouristReady: (opts) => this._onTouristReady(opts),   // E-6
      onSlingshotReady: (opts) => {   // #931: couch co-op brings Player 2
        if (opts && opts.local) this._setupLocalSeats(opts.local);
        if (opts && opts.daily) this._openDailyLaunch();
        else this._openSlingGarage();
      },
      onGarage: () => this._openGarageFromLobby(),   // #400 D4
      input: this.input,
      controllerManager: this.controllerManager,
      achievements: this.achievements,   // one shared list (sign-in merge, sign-out clear, ride unlocks)
    });
    this.lobby.phonePool = this.phonePool.pool;   // #562
    this.lobby.onTouristRefused = (status) => this._touristRefused(status);   // #824
    // #694 E5 · a Steam friend's Join Game / invite (the Steam build; js/steam-join.js)
    this._steamJoinReq = null;
    this._steamJoinRetry = null;
    this.lobby.startSteamJoin((req) => this._onSteamJoin(req));
    // #672 · the partner's look arrived in the room: the bike's partner seat follows on the next frame.
    this.lobby.onPartnerLook = (look) => { this._partnerLook = look; this._partnerLookKey = JSON.stringify(look); };
    // #346: the lobby retired a room transport (left the room, opened another, HOST INSTEAD). Back
    // from a ride, this game still held it: let go of it, and of the remote bike, so nothing here
    // reads or tears down a dead transport later. Only in the lobby; a ride owns its own.
    this.lobby.onRoomNetRetired = (net) => {
      if (this.net !== net || this.state !== 'lobby') return;
      this.net = null;
      this.remoteBikeState = null;
    };
    // #563 · "Play on this phone": a phone on the host step's QR asks for the
    // RIDE TOGETHER room; the lobby opens it then (and says whether it may).
    this.phonePad.onOpenRoom = () => this.lobby.openRoomForPhone();
    this.lobby.padRoom = this.phonePad;
    // #909 review · while the phone-or-controller prompt is up the join screens seat nobody: a
    // press is a controller taking Player 1, not a new Player 2.
    this.lobby.seatHold = () => !!this._hostPrompt;
    // Lab #196 review · the Versus screen binds no slot on a press: a free controller's confirm
    // during the prompt takes the host here (the lab joins it by the free-place rule, then
    // _onHostChanged moves it into Player 1), as the prompt invites.
    this.lobby.onHostConfirm = (c) => {
      const mgr = this.controllerManager;
      const st = this._hostPrompt;
      if (!mgr.hostPrompt || !st || st.taken || st.pendingTake || mgr.playerControllerSlotOf(c)) return;
      const p = mgr.takeHostWithController(c);
      console.log(`[host] Versus screen: ${c.name || 'a controller'}'s confirm ${p ? 'took the host' : 'found no free place: it moves into Player 1'}`);
      // Every place taken (four seated): it cannot join first, so it moves straight into Player 1
      // (the kept slot there goes), as the prompt invites.
      if (!p && this._hostTargetPlace() === 'P1') {
        this._takePlayerOne(c);
        if (st.taken === c && mgr.hostPrompt) mgr.dismissHostPrompt();
      }
    };
    // Lab #196 · the lobby's menus (its FocusControllers and pad poll) follow the host's controller.
    this.lobby.setMenuInput(this.menuInput);
    // housetandem-web #37 · time in game on the House Tandem account (signed in only; a ride counts
    // as active, the lobby after 3 minutes without input doesn't), and the lifetime stats' last delta
    // when the page goes away.
    this.playtime = createPlaytime({
      game: 'tandemonium', apiBase: API_BASE,
      getToken: () => (this.lobby.auth && this.lobby.auth.isLoggedIn() && !this.lobby.auth.isTokenExpired() ? this.lobby.auth.getToken() : null),
      idleMs: 3 * 60 * 1000, watchGamepads: true,
      busy: () => this.state === 'playing',
    });
    this.playtime.start();
    this.lobby.playtime = this.playtime;
    const flushStats = () => { try { this.achievements.flushStatsBeacon(); } catch (e) {} };
    window.addEventListener('pagehide', flushStats);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushStats(); });

    // Background music
    // #567: an <audio> element that falls back to the AudioContext when the
    // browser refuses play() (the Google TV browser plays effects, not music).
    this._musicEl = new MusicTrack('assets/Krampus Workshop.mp3', this.audioEngine, { makeContext: isTV });
    this._musicEl.loop = true;
    this._musicEl.volume = this.lobby.musicVolume;
    this._musicEl.onstate = () => this._updateMusicBtnIcon();
    // In-game music mute button
    this._musicBtn = document.getElementById('music-btn');
    this._updateMusicBtnIcon();
    this._musicBtn.addEventListener('click', () => {
      this.lobby._toggleMusic();
      this._updateMusicBtnIcon();
    });

    // Quick menu — the only ride control left on screen. It proxies the hidden
    // safety/speed/assist/reset/lobby buttons plus the clip and music toggles,
    // so it has to be built after all of them are wired above.
    this.quickMenu = new QuickMenu({
      available: () => this.input.motionEnabled || this.input.gyroConnected,
      run: () => this._recalibrateTilt(),
    }, {
      isOn: () => this.controllerHud.isOn(),
      run: () => this.controllerHud.toggle(),
    }, {
      // #459 item 12: the pause menu for touch players.
      available: () => this._canPause(),
      run: () => this._openPause(),
    });

    // Volume changes from lobby slider
    this.lobby.onVolumeChanged = (vol) => {
      this._musicEl.volume = vol;
    };

    this.lobby.onMusicChanged = (on) => {
      if (on) {
        this.audioEngine.crossfade(this.audioEngine.musicBus, 1.0, 0.3);
        this._musicEl.play().catch(() => {});
      } else {
        // Ramp to silence first, then pause; avoids the old iOS looping
        // artifact without needing to disconnect the source node.
        if (this.audioEngine.musicBus) {
          this.audioEngine.crossfade(this.audioEngine.musicBus, 0, 0.25);
          setTimeout(() => { try { this._musicEl.pause(); } catch (e) {} }, 280);
        } else {
          this._musicEl.pause();
        }
      }
      this._updateMusicBtnIcon();
    };

    // Desktop first-visit: the "Tap to Start" overlay in lobby.js supplies the
    // autoplay-unlock gesture (its dismiss calls onMusicChanged). Everyone else
    // — returning visitors (overlay skipped) AND mobile (the overlay is now a
    // passive "Loading…" veil that auto-dismisses, not a tap gate) — must start
    // music on the first real user interaction instead.
    if (this.lobby.musicActive) {
      this._musicEl.play().catch(() => {});
    }
    // #567: every platform (a first-visit TV too, whose "Press any button"
    // veil doesn't start the music itself), and until the music really plays:
    // a refused try (the phone controller's and the pad's synthetic clicks are no
    // user activation) leaves the listeners for the next key, click or touch.
    // A TV remote's key is a keydown, which Chromium counts as activation.
    const MUSIC_GESTURES = ['pointerdown', 'keydown', 'click', 'touchend'];
    const startMusic = () => {
      if (this._musicEl.playing) {
        for (const ev of MUSIC_GESTURES) document.removeEventListener(ev, startMusic, true);
        return;
      }
      if (this.lobby.musicActive) {
        this.audioEngine.resume();
        this._musicEl.play().then(() => {
          if (!this._musicEl.playing) return;
          for (const ev of MUSIC_GESTURES) document.removeEventListener(ev, startMusic, true);
        }, () => {});
      }
    };
    // Gamepad A button triggers el.click() in lobby — synthetic clicks
    // don't fire pointerdown, so listen for click too.
    for (const ev of MUSIC_GESTURES) document.addEventListener(ev, startMusic, true);

    // Keyboard shortcuts: M = toggle mute, Shift+M = volume slider,
    // C = controller overlay (live 3D tiles of each rider's pad)
    window.addEventListener('keydown', (e) => {
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'KeyC' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
        this.controllerHud.toggle();
        return;
      }
      // E-3 · Space calls a sprint; 1-4 send the four emotes. Chosen because
      // both hands are already on the arrow keys and A/D, and Space is the one
      // key a keyboard player will find without being told.
      if (e.code === 'Space' && !e.repeat) {
        this._callSprint();
        return;
      }
      if (!e.repeat && ['Digit1', 'Digit2', 'Digit3', 'Digit4'].includes(e.code)) {
        this._sendEmote(EMOTES[Number(e.code.slice(-1)) - 1]);
        return;
      }
      if (e.code === 'KeyM') {
        if (e.shiftKey) {
          // Shift+M: toggle volume picker in lobby
          if (this.state === 'lobby') {
            if (this.lobby._volumePicker.classList.contains('visible')) {
              this.lobby._hideVolumePicker();
            } else {
              this.lobby._showVolumePicker();
            }
          }
        } else {
          // M: toggle mute
          this.lobby._toggleMusic();
          this._updateMusicBtnIcon();
        }
      }
    });

    // Resize
    window.addEventListener('resize', () => this._onResize());
    // #885 · a DPR change without a size change (OS scaling changed, window dragged to a screen
    // with another scale) re-runs the same sizing, so the render buffer follows the screen.
    const watchDpr = () => {
      const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      mq.addEventListener('change', () => { this._onResize(); watchDpr(); }, { once: true });
    };
    watchDpr();

    // ---- Analytics session init ----
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    analytics.initSession({
      device_type: isMobile ? 'mobile' : isTV ? 'tv' : 'desktop',
      input_method: null,
      referrer: document.referrer || null,
      is_stoker: !!roomParam,
      joined_via_url: !!roomParam,
      room_code: roomParam ? (roomParam.startsWith('TNDM-') ? roomParam : 'TNDM-' + roomParam) : null,
      account_token: (this.lobby.auth && this.lobby.auth.isLoggedIn() && this.lobby.auth.token) || null,
      platform: window.steam ? 'steam' : (navigator.userAgent.includes('Electron') ? 'electron' : 'browser'),
      screen_width: window.screen.width,
      screen_height: window.screen.height,
    });
    analytics.setPage('landing');
    this._initAnalyticsConsent();

    // Start loop
    this.lastTime = performance.now();
    requestAnimationFrame((t) => this._loop(t));
  }

  // ============================================================
  // LOBBY CALLBACKS
  // ============================================================

  /** True when the player is in demo mode — disabled during playtest. */
  /**
   * B-5 · is this the demo build?
   *
   * Two ways in, both cheap: `?demo=1` (which is what the Steam demo's launch
   * URL and the web demo link carry), or an explicit flag from the Electron
   * preload if the Steam side ever exposes the demo app id. steam/ is not
   * touched here — the plan forbids it, and the query flag is enough.
   */
  get _isDemo() {
    // #400: one source of truth for what the demo restricts — js/edition.js.
    return isDemoEdition();
  }

  /**
   * PR #397 M1 · the rules this ride runs by: in an online room the host's
   * edition (#666: the captain's; an old partner → the most restrictive side,
   * no helping hand); otherwise this edition's.
   */
  _roomRules() {
    const mine = getEditionRules();
    if (this.mode !== 'captain' && this.mode !== 'stoker') return mine;
    return mergeRoomRules(mine, (this.lobby && this.lobby._partnerRoom) || null, this.mode);   // #666: the host (captain) sets it
  }

  /**
   * B-5 · is this a build where wishlisting means anything?
   *
   * The web build and the demo: yes — 68-88% of Next Fest wishlists come from
   * people who never play the demo, and the ones who DO play should be able to
   * act on it from the screen they are already looking at. The full Steam
   * build: no, they already bought it.
   */
  get _canWishlist() {
    if (this._isDemo) return true;
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const isElectron = ua.includes('Electron');
    return !isElectron;    // plain web build
  }

  /**
   * #400 · where NEXT LEVEL goes: the next level in LEVELS order that this
   * edition offers and the lobby shows unlocked, resolved (the shared road gets
   * its day/week key and seed). null when there is none.
   */
  _nextLevel() {
    const cur = this.lobby.selectedLevel;
    if (!cur) return null;
    const locked = this.lobby._lockedLevelIds;
    // #641: the Daily Ride's gate is read live — finishing Grandma's (the ride
    // this NEXT LEVEL follows) is what opens it in the demo, after the lobby's
    // cards last looked.
    const next = nextAllowedLevel(LEVELS, cur.id, this._roomRules(),   // M1: a room's rules
      (l) => (l.isDaily && this.lobby._dailyGate) ? !this.lobby._dailyGate().ok : !!(locked && locked.has(l.id)));
    return next ? this.lobby.resolveRoadLevel(next) : null;
  }

  /** #400 · "That's the demo": wishlist, or back to the lobby. */
  _showDemoEnd() {
    const overlay = document.getElementById('demo-end-overlay');
    if (!overlay) { this._returnToLobby(); return; }
    const wishlist = document.getElementById('btn-wishlist-demo-end');
    if (wishlist) wishlist.style.display = this._canWishlist ? '' : 'none';
    const roomBtn = document.getElementById('btn-demo-room');   // PR #397 m11
    if (roomBtn) roomBtn.style.display = this.net ? '' : 'none';
    overlay.style.display = 'flex';
    focusResult(this._overlayFocus, document.getElementById('demo-end-sheet'));   // #459: WISHLIST (accent) first
    try { analytics.trackEvent('demo_end_shown', { level: this.lobby.selectedLevel && this.lobby.selectedLevel.id }); } catch {}
  }

  _hideDemoEnd() {
    const overlay = document.getElementById('demo-end-overlay');
    if (overlay) overlay.style.display = 'none';
    this._clearOverlayButtons();
  }

  /**
   * B-5 · put the two next actions on an end screen: wishlist, and send your
   * partner a link. The invite is solo-only — in co-op the partner is already
   * here.
   *
   * @returns {HTMLElement[]} the buttons that were shown, for gamepad focus
   */
  _updateCtaButtons(which) {
    this._updateHeldNote(which);   // #666
    const wishlist = document.getElementById('btn-wishlist-' + which);
    const waiting = document.getElementById('btn-waiting-' + which);
    const invite = document.getElementById('btn-invite-' + which);
    const shown = [];

    // D-3: the share button only exists when there is a strip to share.
    const share = document.getElementById('btn-daily-share-' + which);
    if (share) {
      const has = !!this._dailyStripText;
      share.style.display = has ? '' : 'none';
      if (has) shown.push(share);
    }

    if (waiting) {
      const show = !!this._demoNudge();
      waiting.style.display = show ? '' : 'none';
      if (show) shown.push(waiting);
    }
    if (wishlist) {
      const show = this._canWishlist || this._heldNoteShown;
      wishlist.style.display = show ? '' : 'none';
      if (show) shown.push(wishlist);
    }
    if (invite) {
      const show = this.mode === 'solo' && !this._tutorialActive;
      invite.style.display = show ? '' : 'none';
      if (show) shown.push(invite);
    }
    return shown;
  }

  /**
   * #666 · the end-of-ride card for a demo guest in a full host's room: the
   * full-game achievements they hold (earned with a friend, not on the demo's
   * Steam profile yet). "You earned N achievements with your friend. Get the
   * full game to claim them." Hidden everywhere else.
   */
  _updateHeldNote(which) {
    const el = document.getElementById(which + '-held');
    const held = this.achievements && this.achievements.guestPass ? this.achievements.getHeldIds().length : 0;
    const nudge = held ? '' : this._demoNudge();
    this._heldNoteShown = held > 0 || !!nudge;
    if (!el) return;
    if (nudge) { el.hidden = false; el.textContent = nudge; return; }
    el.hidden = held === 0;
    el.textContent = held === 0 ? ''
      : 'You earned ' + held + ' achievement' + (held === 1 ? '' : 's') + ' with your friend. Get the full game to claim ' + (held === 1 ? 'it.' : 'them.');
  }

  /**
   * Pete, 2026-12-30: from DEMO_NUDGE_AT achievements on, the demo's end screens say how many the player
   * has and what the full game adds, beside WISHLIST. '' = nothing to say.
   */
  _demoNudge() {
    if (!this._isDemo || !this.achievements) return '';
    const saved = this.achievements.savedCount();
    const total = this.achievements.earnedCount() + saved;
    if (total < DEMO_NUDGE_AT) return '';
    return "You're flying! You have " + total + ' of all 100 achievements'
      + (saved ? ', and ' + saved + ' of them ' + (saved === 1 ? 'is' : 'are') + ' waiting for you in the full game.' : '.')
      + ' Get the full game to go for the rest.';
  }

  /** The demo's "what's waiting in the full game" screen (js/bike-celebration.js · showWaiting). */
  _showWaiting({ once = false } = {}) {
    if (!this._demoNudge() || !this.lobby || !this.lobby.bikeCelebration) return;
    const saved = this.achievements.savedIds();
    const shown = this.lobby.bikeCelebration.showWaiting({
      earnedIds: [...this.achievements.getEarnedIds(), ...saved], saved: saved.length, once,
      focus: this._overlayFocus, onWishlist: () => this._openStorePage('demo_waiting'),
    });
    if (shown) try { analytics.trackEvent('demo_waiting_shown', { once }); } catch (e) {}
  }

  /** B-5 · the wishlist CTA: the store page, counted. Also the Slingshot demo's end (#400). */
  _openStorePage(which) {
    try { analytics.trackWishlistClick(which); } catch {}
    window.open('https://store.steampowered.com/app/4482940/Tandemonium/', '_blank', 'noopener');
  }

  /** B-5 · one wiring point for both end screens' CTA buttons. */
  _wireCtaButtons() {
    for (const which of ['victory', 'gameover']) {
      this._onTap('btn-wishlist-' + which, () => this._openStorePage(which));
      this._onTap('btn-waiting-' + which, () => this._showWaiting());
      this._onTap('btn-invite-' + which, () => {
        try { analytics.trackInviteClick(which); } catch {}
        // Use the lobby's own room flow — creating a room anywhere else would
        // be a second implementation of the thing most likely to break.
        this._returnToLobby();
        const captainBtn = document.getElementById('btn-captain');
        if (this.lobby && this.lobby._showStep && this.lobby.modeStep) {
          this.lobby._pendingMode = 'multiplayer';
        }
        if (captainBtn) captainBtn.click();
      });
    }
  }

  _onSolo() {
    this.mode = 'solo';
    this.hud.setSeat('captain', false);   // A-4: no sync row when riding alone
    this.isTourist = false;               // E-7: a normal solo ride, not a route
    this._touristRoute = null;
    this._restoreProceduralWorld();       // #400: never on a leftover tiles world
    this._hideTouristGoal();
    this._leaveSlingMode();
    this._applyBikeChoice();
    this._lobbyBtn.textContent = 'LOBBY';

    // Load saved tuning on every solo start
    this._loadSavedTuning();

    // Tutorial: from its level card, or the first SOLO of a new player (D6)
    if (this.lobby._forceWizard) {
      this._startTutorialRide();
      return;
    }

    // D6 (#400): NEXT: GRANDMA'S on the tutorial-complete screen is the tap
    // that starts the ride — no second "tap to start" screen.
    if (this._autoStartNextRide) {
      this._autoStartNextRide = false;
      this._startCountdown();
      return;
    }

    this.state = 'instructions';
    this._updateInstructionsText();
    this.instructionsEl.classList.remove('hidden');
    this._setupStartHandler();
  }

  /**
   * #611 · the chooser's pick for this ride: a paint preset on the goose tandem, or a special bike
   * (its own GLB on the same rig, js/special-bikes.js) swapped in. Swapping is a no-op when it is
   * already loaded; a locked pick never reaches here (the chooser falls back to the default).
   */
  _applyBikeChoice() {
    const key = this.lobby && this.lobby.rideBikeKey();   // the chooser's pick, or (online stoker) the captain's
    if (!this.isTourist) this.bike.swapModel(bikeModelPathFor(this._showRiders, key, undefined, this.mode), !this.versusRigs);
    this.bike.applyPreset(isSpecialBike(key) ? null : this.lobby.rideBikePreset());
    // #644 · Solo Flight on a solo ride: a player bot rides the back seat (it only rides along) and is this ride's
    // partner. The chooser only leaves solo_flight picked once player bots are earned.
    // (not on a Tourist route, in Slingshot or in the tutorial: no partner there)
    const plain = !this.isTourist && !this.isSlingshot && !(this.lobby && this.lobby._forceWizard);
    // Pete, 2026-11-09 · the couch room with one controller and a bot on the back seat: that bot rides along, any bike
    const roomBot = this.mode === 'solo' && this.lobby && this.lobby._hostBotRide && this.lobby._hostBot && this.lobby._hostBot !== NO_BOT
      ? this.lobby._hostBot : null;
    // Pete, 2026-11-21 · a SOLO ride on the Solo Flight rides alone; a bot is picked in VERSUS BOTS or the couch room
    const seat = roomBot || NO_BOT;
    const soloFlight = plain && ridesWithBot(key, this.mode);
    const flight = soloFlight || (plain && !!roomBot);
    this._botRide = flight && seat !== NO_BOT ? seat : null;
    this._botSync = this._botRide ? new BotSync() : null;
    this._bikeWaitS = 0;
    this.bike.setBotStoker(this._botRide);
    this.bike.setEmptySeat(flight && seat === NO_BOT);   // #644 step 2 · "Nobody": the back seat stays empty
    if (this.mode === 'solo' && this.hud) this.hud.setSeat('captain', !!this._botRide);   // the sync row: you and the bot
  }

  /** #644 · the player bot riding this solo ride's back seat ('bolt' | 'rivet' | 'sprocket'), or null. */
  _botRideId() {
    return this.mode === 'solo' && !this.isSlingshot && !this.isTourist && !this._touristRoute ? (this._botRide || null) : null;
  }

  _onMultiplayerReady(net, mode) {
    this.mode = mode;
    this.net = net;
    // #548: set when the partner's profile carries their look; #672: the one they sent in the room
    // (the Wardrobe there) rides from the start.
    this._partnerLook = (this.lobby && this.lobby._partnerLook) || null;
    this._partnerLookKey = this._partnerLook ? JSON.stringify(this._partnerLook) : '';
    this._partnerTouristReady = null;   // #400: this ride's ready barrier starts empty
    this._lobbyBtn.textContent = 'ROOM';
    this._applyBikeChoice();

    // The lobby's InputManager may already hold motion permission (granted via
    // a user gesture in the lobby). Our game InputManager is a separate
    // instance, so proactively attach its motion listeners here — iOS grants
    // permission per page, so no new prompt is needed. This guarantees an
    // invited player gets tilt even if the captain starts before they tap.
    if (this.lobby && this.lobby.input && this.lobby.input.motionReady) {
      this.input.ensureMotionListening();
    }

    // Load saved tuning so multiplayer tilt players get tutorial calibration benefit
    this._loadSavedTuning();

    // Setup shared pedal controller
    this.sharedPedal = new SharedPedalController();

    // A-4: tell the HUD which seat this screen is and that sync applies.
    this.hud.setSeat(mode === 'stoker' ? 'stoker' : 'captain', true);
    this.hud.setPingHint(this._pingHintText());   // E-3
    this.hud.resetCoopCoaching(!this._coopCoachSeen);
    this._coopCoachSeen = true;

    // Setup remote bike state for stoker
    if (mode === 'stoker') {
      this.remoteBikeState = new RemoteBikeState();
    }
    // #346: the partner's input starts from rest. Back in the room this transport kept the last
    // ride's lean / pedal handlers (the lobby re-registers only its own), so a late packet after
    // _returnToRoom's reset could carry a lean or a pedal flash into this ride.
    this.remoteLean = 0;
    this._remoteLastFoot = null;
    this._remoteLastTapTime = 0;

    // Network callbacks
    this.net.onPedalReceived = (source, foot) => {
      // Track remote pedal for HUD flash
      this._remoteLastFoot = foot;
      this._remoteLastTapTime = performance.now();
      // Captain feeds stoker taps into shared pedal physics
      if (this.mode === 'captain' && this.sharedPedal) {
        this.sharedPedal.receiveTap(source, foot);
      }
    };

    this.net.onStateReceived = (state) => {
      if (this.mode === 'stoker' && this.remoteBikeState) {
        // A stale packet (it can arrive late on the unordered fast channel)
        // must not roll the timer or sync bar back either.
        if (!this.remoteBikeState.pushState(state)) return;
        this._heardFromCaptain();
        // The captain sends no state while paused: a fresh one means it is riding again (a
        // RESUME lost to a drop). One sent just before the pause can land just after it.
        if (this._partnerPaused && performance.now() - this._partnerPaused.since > 500) this._endPartnerPause();
        // Use captain's authoritative timer to prevent drift
        if (state.timerRemaining !== undefined && this.raceManager) {
          this.raceManager.segmentTimeRemaining = state.timerRemaining;
          // The captain's clock is running again (it reset the segment): its EVT_RESET is sent
          // once, unreliably — if that copy was lost, this is how the stoker leaves TOO SLOW.
          if (this._stokerTimeoutShown && state.timerRemaining > 1) this._clearStokerTimeout();
        }
        // A-4: the captain owns the sync score; mirror it on this screen.
        if (state.syncScore !== undefined) this.hud.setRemoteSync(state.syncScore);
      }
    };

    this.net.onLeanReceived = (leanValue) => {
      this.remoteLean = leanValue;
    };

    this.net.onEventReceived = (eventType) => {
      if (this.mode === 'stoker') this._heardFromCaptain();
      // Anything else from the partner means they are no longer paused.
      if (eventType !== EVT_PAUSE) {
        this._partnerWantsPause = false;
        if (this._partnerPaused) this._endPartnerPause();
      }
      if (eventType === EVT_PAUSE) {
        // Pete 2026-11-09: either rider's pause stops the ride for both. Both paused at once:
        // each keeps their own menu, and whoever resumes first waits on the other.
        if (this._pause) this._partnerWantsPause = true;
        else this._startPartnerPause();
      } else if (eventType === EVT_RESUME) {
        // (ended above)
      } else if (eventType === EVT_COUNTDOWN) {
        // Tutorial stoker: scene already set up in _startTutorialRide —
        // just resume the countdown from captain's calibration finish
        if (this._tutorialActive && (this.state === 'waiting' || this.state === 'countdown')) {
          this.state = 'countdown';
          this.countdownTimer = 3.0;
          document.getElementById('status').textContent = '';
        } else if (this.mode === 'stoker' && this.state === 'countdown') {
          // The captain's reset already started this countdown (its EVT_RESET comes first). Its
          // countdown message arrives once the captain has built the ride: line the two up
          // instead of building the whole ride a second time (Pete 2026-11-08: after RESTART on
          // TOO SLOW the stoker restarted its countdown a second late).
          this.countdownTimer = this._countdownLen || 3.0;
        } else {
          this._startCountdown();
        }
      } else if (eventType === EVT_START) {
        // Sent reliably (several copies): act on the first. A later copy must not restart the
        // race clock mid-ride, or pull a stoker who has since crashed back into 'playing'.
        if (['playing', 'victory', 'finishCinematic', 'lobby'].includes(this.state)) return;
        if (performance.now() - (this._lastStartAt || 0) < START_DEDUPE_MS) return;
        this._lastStartAt = performance.now();
        // The captain skipped to the next checkpoint from its Game Over screen (or reset):
        // the stoker's own Game Over / TOO SLOW go with it.
        this._hideGameOver();
        this._clearStokerTimeout();
        // Stoker receives GO from captain — clear countdown flavor so "1" doesn't stick
        this.state = 'playing';
        this._commitPhoneCentres();
        if (this.raceManager) this.raceManager.start();
        this.achievements.ride.go();   // #401 False Start
        const flavorNum = document.getElementById('countdown-flavor-num');
        const flavorIcon = document.getElementById('countdown-flavor-icon');
        const flavorText = document.getElementById('countdown-flavor-text');
        if (flavorNum) { flavorNum.textContent = 'GO!'; flavorNum.className = 'tick-go pop'; }
        if (flavorIcon) flavorIcon.textContent = '';
        if (flavorText) flavorText.textContent = '';
        this._playBeep(800, 0.4);
        setTimeout(() => {
          if (this.state === 'playing' && flavorNum) {
            flavorNum.textContent = '';
            flavorNum.className = '';
          }
        }, 1000);
      } else if (eventType === EVT_RESET || eventType === EVT_RESET_QUICK) {
        // After the finish a reset is PLAY AGAIN: a new ride from the start line on both sides.
        // The stoker's race only learns of the finish from the captain, so its own race may not
        // be marked finished; without this it went back to its last checkpoint near Grandma's.
        const again = this.state === 'victory' || this.state === 'finishCinematic' || !!(this.raceManager && this.raceManager.finished);
        if (this.mode === 'captain' && again) {
          // The stoker pressed PLAY AGAIN: the captain runs it as its own press.
          this._hideVictory();
          this._resetGame(false, true);
          return;
        }
        this._quickCountdown = (eventType === EVT_RESET_QUICK);
        this._hideGameOver();
        this._hideVictory();
        // Clear TOO SLOW overlay if showing
        const flash = document.getElementById('timeout-flash');
        if (flash) flash.classList.remove('visible');
        this._stokerTimeoutShown = false;
        // Reset segment timer so countdown restarts from checkpoint
        if (this.raceManager && !again) {
          this.raceManager.resetSegmentTimer(this.bike.distanceTraveled);
        }
        this._resetGame(true, again);
        this._quickCountdown = false;
      } else if (eventType === EVT_GAMEOVER) {
        // Idempotent: captain may retry-send GAMEOVER for reliability.
        // After this side's own TOO SLOW, the captain's sheet is the timeout one.
        if (this.state === 'playing') this._showGameOver(true, { timeout: !!this._stokerTimeoutShown });
      } else if (eventType === EVT_CHECKPOINT) {
        this._clearStokerTimeout();   // PR #397 M1: the captain made it — so did we
        this._showCheckpointFlash();
      } else if (eventType === EVT_FINISH) {
        this._clearStokerTimeout();
        // Idempotent: captain may retry-send FINISH for reliability. A copy that lands after
        // the first was handled must do nothing: after the co-op tutorial the stoker sits on its
        // complete screen ('gameover'), and back in the room ('lobby'); a late copy there used
        // to start the finish cinematic and strand the stoker on VICTORY (smoke:online OC-13).
        if (['victory', 'finishCinematic', 'lobby'].includes(this.state)) return;
        if (this.state === 'gameover' && document.getElementById('tutorial-complete').classList.contains('visible')) return;
        // Tutorial: show completion screen instead of normal victory
        if (this._tutorialActive) {
          this._showStokerTutorialComplete();
        } else {
          this._startFinishCinematic(true);
        }
      } else if (eventType === EVT_TOURIST_SKIP) {
        this._touristSkip(true);   // (sent several times: the first one does it)
      } else if (eventType === EVT_RETURN_ROOM) {
        // Sent reliably (several copies 200 ms apart): act on the first only. The later copies
        // must not pull back a ride the captain has already started again.
        const sinceRoom = performance.now() - (this._roomReturnAt || 0);
        if (this.state !== 'lobby' && sinceRoom > RETURN_ROOM_DEDUPE_MS) this._returnToRoom(true);
      }
    };

    this.net.onReconnecting = (attempt, max) => {
      if (this.state !== 'lobby') {
        this._armReconnectGrace();
      }
    };

    this.net.onConnected = () => {
      this._hideReconnecting();
      this._netLost = false;
      this._waitingForCaptain = false;
      this._lastCaptainAt = performance.now();
      document.getElementById('disconnect-overlay').style.display = 'none';
      // PR #397 M1: profile messages sent while disconnected were dropped —
      // resend this side's room profile and the captain's helping-hand state.
      this._sendProfile();
      if (this.mode === 'captain' && this._help) this._sendHelpState();
      this._partnerWantsPause = false;
      if (this._partnerPaused) this._endPartnerPause();   // re-sent below by the partner if still paused
      if (this._onlineCoop() && this._pause) this.net.sendEvent(EVT_PAUSE);   // a pause the drop hid
      this._resendTouristBarrier();   // PR #397 m15
    };

    // P2P upgrade (the bike state's fast lane): just count it
    this.net.onP2PUpgrade = () => {
      analytics.trackEvent('room_p2p_upgrade', { succeeded: true });
      if (this.net.roomCode) {
        analytics.trackRoomUpdate(this.net.roomCode, { p2p_upgrade_succeeded: 1 });
      }
    };

    // #623 · the partner ended the ride together: stop here too, with a word, and back to the
    // lobby from the sheet (no reconnect wait, no "lost connection" later). Back in the room the
    // lobby's own disconnect handler says it and leaves the room.
    const rideNet = this.net;
    this.net.onPartnerLeft = () => {
      if (this.state === 'lobby' || this.net !== rideNet) { if (rideNet.onDisconnected) rideNet.onDisconnected(PARTNER_LEFT_REASON); return; }
      this._endedByPartner();
    };

    this.net.onDisconnected = (reason) => {
      this._hideReconnecting();
      analytics.trackEvent('room_disconnect', {
        disconnected_role: this.mode === 'captain' ? 'stoker' : 'captain',
        during_ride: this.state === 'playing',
      });
      if (this.net && this.net.roomCode) {
        analytics.trackRoomUpdate(this.net.roomCode, { disconnect_count_increment: 1 });
      }
      this._netLost = true;
      if (this.state === 'playing') {
        // The ride is (or is about to be) on the disconnect pause; it now
        // offers Try Again as well.
        if (this._drop) this._renderDropOverlay();
      } else if (this.state !== 'lobby') {
        this._showDisconnect(reason);
      }
    };

    // Partner profile: avatar + achievements
    this.net.onProfileReceived = (profile) => {
      // Capture authoritative finish stats from captain
      if (profile && profile.type === 'finishStats') {
        // A partner's client may be modified: no markup, real numbers only (remote-safe.js).
        this._remoteFinishStats = cleanRemote(profile);
        return;
      }
      // Handle tilt status from partner (motion availability only — NOT a
      // steering-capability signal; a desktop partner steers without tilt).
      // #403: the captain's helping-hand tier and flags.
      if (profile && profile.type === HELP_PROFILE_TYPE) {
        this._onHelpProfile(profile);
        return;
      }
      // #641: no ranked runs any more. A pre-#641 captain still sends its
      // practice/ranked choice; there is nothing to do with it.
      if (profile && profile.type === 'dailyMode') return;
      // #400: the partner's side of the co-op Tourist ready barrier.
      if (profile && profile.type === ROOM_MSG.TOURIST_READY) {
        this._partnerTouristReady = !!profile.ok;
        this._partnerTouristReason = profile.reason || null;   // #824
        if (this._onPartnerTouristReady) {
          this._onPartnerTouristReady();
        } else if (!profile.ok && this._touristRoute) {
          // Past our barrier already; the partner's side gave up. Their
          // EVT_RETURN_ROOM follows — say why it happened.
          this._lastTouristAbort = 'The streets didn’t load for both of you.';
          showInfoToast('📍', 'Back in the room', this._lastTouristAbort);
        }
        return;
      }
      // E-3: a sprint call or an emote from the other seat.
      if (profile && profile.type === 'ping') {
        this._receivePing(profile);
        return;
      }
      if (profile && profile.type === 'tiltStatus') {
        this._partnerHasTilt = profile.hasTilt;
        if (this._onPartnerTiltStatus) this._onPartnerTiltStatus(profile.hasTilt);
        return;
      }
      // Stoker confirmed they picked an input on their start screen (captain
      // gate). canSteer reflects whether they have ANY working steering input.
      if (profile && profile.type === 'playerReady') {
        this._stokerReady = true;
        this._partnerHasTilt = profile.hasTilt;
        this._partnerCanSteer = (profile.canSteer !== false);
        this._partnerMethod = profile.method || null;
        if (this._onStokerReady) this._onStokerReady();
        return;
      }
      // PR #397 m11: the captain's NEXT LEVEL — adopt its level (and road and
      // difficulty); the EVT_RESET that follows rebuilds the ride on it.
      if (profile && profile.type === ROOM_MSG.LEVEL_SYNC && this.mode === 'stoker') {
        this.lobby._handleRoomMessage(profile);
        return;
      }
      // Ignore room sync messages (bikeSync, levelSync, startRide, playGame, difficultySync, an older build's cameraToggle)
      if (profile && profile.type) return;
      // PR #397 M1: the partner's edition and capabilities (null caps = old build).
      if (this.lobby) this.lobby._partnerRoom = partnerFromProfile(profile);
      // Capture partner server ID for score attribution
      if (profile.serverId) this._partnerServerId = profile.serverId;
      // D-5: and their name, for the pair streak and the share strip.
      if (profile.name) this._partnerName = profile.name;
      // D-9: and their anonymous device id, so a guest partner still builds a
      // shared history with a signed-in rider.
      // (An older partner build also sends its device id; it is never used: device ids stay private.)
      // #548 · the partner's goose look (outfit, colourway, body); an older build sends none,
      // and their goose then mirrors mine (seatLooks).
      if (profile.look) {
        this._partnerLook = lookFromWire(profile.look); this._partnerLookKey = JSON.stringify(this._partnerLook);
        if (this.lobby && this.lobby._setPartnerLook) this.lobby._setPartnerLook(profile.look);   // #672: the room screen keeps it
      }
      // Partner bike color for arch indicator
      if (profile.bikeColor) {
        this._partnerBikeColor = profile.bikeColor;
        this.archIndicator.updatePartnerColor(profile.bikeColor);
      }
    };

    // Store room role for return-to-room
    this._roomRole = mode;

    // Show the partner's pedal indicators immediately
    document.getElementById('partner-pedal-up').style.display = 'flex';
    document.getElementById('partner-pedal-down').style.display = 'flex';

    // Hide side buttons for stoker (only captain/solo control safety/speed/reset)
    if (mode === 'stoker') {
      document.getElementById('side-buttons').style.display = 'none';
    }

    // Show connection badge (suppress gamepad badge to avoid overlap)
    document.getElementById('conn-badge').style.display = 'block';
    const connGp = document.getElementById('conn-gamepad');
    if (connGp) connGp.style.display = this.input.gamepadConnected ? 'inline' : 'none';
    this.input.suppressGamepadBadge = true;
    const gpBadge = document.getElementById('gamepad-badge');
    if (gpBadge) gpBadge.style.display = 'none';

    // #400: co-op Tourist — the captain planned a route and both sides got it.
    const touristPlan = this.lobby.takeRoomTouristPlan();
    if (touristPlan) {
      this._startCoopTourist(touristPlan);
      return;
    }

    // Check for multiplayer tutorial (Learn to Ride together)
    if (this.lobby._forceWizard) {
      this._startTutorialRide();
      return;
    }

    // Show instructions
    this.state = 'instructions';
    this._updateInstructionsText();
    this.instructionsEl.classList.remove('hidden');
    this._setupStartHandler();
  }

  /**
   * Enter local multiplayer mode. Called from the lobby when P2 clicks JOIN RIDE
   * on the host room page. Sets up a second InputManager / BalanceController for P2
   * and transitions to the pre-ride instructions screen.
   *
   * @param {Object} opts
   * @param {InputManager} opts.inputP2 — pre-constructed P2 input manager
   * @param {'gamepad'|'keyboard'} opts.sourceType — how P2 is driving input
   */
  _onLocalReady(opts) {
    this._setupLocalSeats(opts);
    // Show instructions (tap to start)
    this.state = 'instructions';
    this._updateInstructionsText();
    this.instructionsEl.classList.remove('hidden');
    this._setupStartHandler();
  }

  /** Both seats of a couch co-op ride, without the instructions screen (Slingshot has none, #931). */
  _setupLocalSeats({ inputP2, sourceType }) {
    this.mode = 'local';
    this.net = null;
    this.inputP2 = inputP2;
    this._localP2Type = sourceType;
    this.balanceCtrlP2 = new BalanceController(inputP2);
    this._lobbyBtn.textContent = 'LOBBY';
    this._applyBikeChoice();
    this._loadSavedTuning();

    // Shared pedal controller: P1 taps as 'captain', P2 taps as 'stoker'.
    this.sharedPedal = new SharedPedalController();

    // A-4: local co-op shows the sync row too — one screen, both seats.
    this.hud.setSeat('captain', true);
    this.hud.setPingHint(this._pingHintText());   // E-3
    this.hud.resetCoopCoaching(!this._coopCoachSeen);
    this._coopCoachSeen = true;

    // If P2 is keyboard, P1 must release its keyboard subscription so random
    // typing doesn't double-fire into both players.
    if (sourceType === 'keyboard') {
      this.input.keyboardActive = false;
      this.input.keys = {};
    }

    // Reset edge-detect + remote-tap state for both players
    this._mpPrevUp = false;
    this._mpPrevDown = false;
    this._mpPrevUpP2 = false;
    this._mpPrevDownP2 = false;
    this._remoteLastFoot = null;
    this._remoteLastTapTime = 0;
    this.remoteLean = 0;

    // Show P2's pedal indicators (reuses the online MP HUD)
    document.getElementById('partner-pedal-up').style.display = 'flex';
    document.getElementById('partner-pedal-down').style.display = 'flex';

    // Tag the body so local-mode-specific CSS (contribution bar recolor, etc.)
    // can take effect. Cleared in _returnToLobby.
    document.body.classList.add('mode-local');

    // Route haptics to BOTH players in local MP so shared events (crash,
    // checkpoint, off-road, finish) rumble each controller independently.
    setHapticSources([this.input, this.inputP2]);

    // P2's gyro comes in via the ControllerManager's HID pool — the
    // matching entry is already attached to the P2 slot at claim time,
    // and its SensorFusion has been calibrating since the device was
    // paired at boot. Nothing to do here.
    if (sourceType === 'gamepad' && this.inputP2) {
      this.inputP2.motionEnabled = true;
      this.inputP2.startTiltCalibration();
      // #646: then P2's own controller's settings (stick / gyro / steering feel).
      if (this.lobby && this.lobby.applySeatControllerSettings) {
        this.lobby.applySeatControllerSettings({ n: 2, input: this.inputP2, type: 'gamepad', slotId: this.inputP2.slotId });
      }
    }
  }

  /**
   * Versus (local split-screen team racing, issue #351): the lobby hands
   * over both teams with their pre-constructed InputManagers.
   *
   * @param {Object} opts
   * @param {Array<{id: 'A'|'B', members: Array<{input, type, slotId, name, label?: string|null, isP1}>}>} opts.teams
   */
  _onVersusReady({ teams, botTier = null }) {
    this.mode = 'versus';
    this._botVersus = botTier ? { tier: botTier, targetMs: 0 } : null;   // VERSUS BOTS: a real race against a bot team
    this.net = null;
    this._versusTeams = teams;
    this._lobbyBtn.textContent = 'LOBBY';
    // A-4/E-1/E-7: versus has its own HUD. Without clearing these, a co-op or
    // tourist ride earlier in the session would leave the sync row, the
    // look-ahead panel or the distance readout on screen over a versus race.
    this.hud.setSeat('captain', false);
    this.hud.updateLookahead(null);
    this._touristRoute = null;
    this._hideTouristGoal();
    this._restoreProceduralWorld();   // #400
    this._loadSavedTuning();
    // The join screen stopped presses binding slots so it could be the only one
    // binding them; rosters are locked now, so a press binds a slot again (a spare
    // slot taking an idle pad is harmless — nothing reads it in-race).
    this.controllerManager.bindPlayerControllerSlotOnPress = true;
    console.log('[versus] teams ready:',
      teams.map(t => `${t.id}: ${t.members.map(m => `${m.slotId || 'kb'}(${m.type})`).join(' + ')}`).join(' vs '));

    // Build one rig per team: own bike, camera, chase cam, pedal/balance
    // controllers. Bikes stagger ±0.8m laterally so they don't overlap on
    // the start line. Team tint comes from the existing bike presets.
    const presets = this.lobby._presetData || {};
    // #548 · each team's geese wear their riders' own looks; a rider who never picked
    // one gets the team's outfit + colour (js/player-look.js versusSeatLooks, #538).
    const teamLooks = (t) => versusSeatLooks(t.id,
      t.members.map((m) => ({ look: playerLooks.get(m.n || 0), picked: !!m.n && playerLooks.isPicked(m.n) })),
      getGooseOutfit());
    this.versusRigs = teams.map((t, i) => {
      // Pete, 2026-11-09: each team rides its own pick (default: its team paint); a reward bike brings its own model
      const teamBike = t.bike || TEAM_COLORS[t.id].presetKey;
      const special = isSpecialBike(teamBike);
      const rig = new TeamRig({
        id: t.id,
        members: t.members,
        scene: this.scene,
        world: this.world,
        // #837 · each team on the side of its half of the split screen. Facing down the road, +x is the screen's left.
        lateralOffset: i === 0 ? VERSUS_LANE_M : -VERSUS_LANE_M,
        // boot bike's GLB is loaded — clone, don't re-fetch; a special bike (#611) has no team paint, so
        // versus loads the goose tandem fresh instead
        bikeCloneSource: isRigTwin(this.bike._modelPath) ? null : this.bike,
        modelPath: special ? bikeModelPathFor(this._showRiders, teamBike, undefined, 'local') : null,
      });
      rig.bike.applyPreset(special ? null : (presets[teamBike] || null));
      rig.bike.setGooseLook(teamLooks(t));
      const bots = t.members.filter((m) => m.botId).map((m) => m.botId);
      if (bots.length === 2) rig.bike.setGhostBots(bots[0], bots[1]);
      else if (bots.length === 1) rig.bike.setBotStoker(bots[0]);
      rig.camera.aspect = (window.innerWidth / 2) / window.innerHeight;
      rig.camera.updateProjectionMatrix();
      rig.resetForRace();
      return rig;
    });

    // Per-bike front-facing selfie-cam PiP (Show Riders only). One per rig,
    // rendered in that rig's viewport half; each camera enables the team's
    // floor layer so the PiP's ground matches its half.
    if (this._showRiders) {
      this.versusFrontViews = this.versusRigs.map((rig) => {
        const fv = new FrontViewCamera(this.camera);
        fv.camera.layers.enable(rig.id === 'A' ? 1 : 2);
        return fv;
      });
    } else {
      this.versusFrontViews = null;
    }

    // Per-team pedal HUD (buttons = captain, arrows = stoker), one per
    // split-screen half — same visualization as local/remote multiplayer. Solo
    // teams get no stoker arrows (like the arch's stoker needle).
    this.versusPedalHuds = this.versusRigs.map((rig, i) =>
      new VersusPedalHud(
        document.getElementById(i === 0 ? 'versus-pedals-a' : 'versus-pedals-b'),
        rig.sharesPedals
      )
    );

    // Park the singleton bike — versus renders only the rigs' bikes.
    this.bike.group.visible = false;

    // One physical keyboard can't serve two players: if a non-P1 member
    // rides on keyboard, park P1's keyboard subscription (same rule as
    // local co-op).
    const kbJoiner = teams.flatMap((t) => t.members).find((m) => m.type === 'keyboard' && !m.isP1);
    if (kbJoiner) {
      this.input.keyboardActive = false;
      this.input.keys = {};
    }

    // Shared events (countdown, finish) rumble every player's controller.
    setHapticSources(this.versusRigs.flatMap((r) => r.inputs));

    // Gamepad joiners: arm motion so controller gyro steering works once
    // the slot's fusion calibrates (mirrors _onLocalReady's P2 handling).
    // P1's motion stays governed by the lobby's motion toggle, same as solo.
    for (const rig of this.versusRigs) {
      for (const m of rig.members) {
        if (m.type === 'gamepad' && !m.isP1) {
          m.input.motionEnabled = true;
          m.input.startTiltCalibration();
          // #646: then this joiner's own controller's settings (stick / gyro / steering feel).
          if (this.lobby && this.lobby.applySeatControllerSettings) {
            this.lobby.applySeatControllerSettings({ n: m.n, input: m.input, type: 'gamepad', slotId: m.slotId || m.input.slotId });
          }
        }
      }
    }

    document.body.classList.add('mode-versus');
    this.state = 'instructions';
    this._updateInstructionsText();
    this.instructionsEl.classList.remove('hidden');
    this._setupStartHandler();
  }

  // ============================================================
  // START / COUNTDOWN
  // ============================================================

  _setupStartHandler() {
    // Invited player (stoker) in online multiplayer: present an explicit input
    // choice instead of a bare "tap to start". This makes their steering input
    // deliberate, and on mobile the tap on "Tilt" is the user gesture that
    // grants motion permission — fixing the case where the captain's countdown
    // would otherwise start before they ever enabled motion. The choice doubles
    // as the readiness signal the captain waits on.
    if (this.mode === 'stoker') {
      this._stokerChooseInputAndReady();
      return;
    }

    let started = false;
    const doStart = async () => {
      if (this.state !== 'instructions' || started) return;
      started = true;

      // Request iOS motion permission on first tap
      if (this.input.needsMotionPermission) {
        await this.input.requestMotionPermission();
      }

      // On mobile, wait briefly for motion events to arrive
      if (isMobile && !this.input.motionEnabled && !this.input.gyroConnected) {
        await new Promise(r => {
          const check = () => { if (this.input.motionEnabled) return r(); };
          check();
          const iv = setInterval(check, 100);
          setTimeout(() => { clearInterval(iv); r(); }, 1500);
        });
        if (!this.input.motionEnabled) {
          if (this.mode === 'solo') {
            // Solo: block gameplay — tilt is required to steer
            started = false;
            this.instructionsEl.classList.add('hidden');
            const action = await this._showMotionFixOverlay();
            if (action === 'back' || !this.input.motionEnabled) {
              this._returnToRoom();
              return;
            }
            this.instructionsEl.classList.remove('hidden');
          } else {
            // Multiplayer: tell partner we have no tilt, then check if they do
            this.net.sendProfile({ type: 'tiltStatus', hasTilt: false });
            // Wait briefly for partner's tilt status response
            const partnerHasTilt = await new Promise(r => {
              // If we already know partner has tilt, resolve immediately
              if (this._partnerHasTilt) return r(true);
              // Listen for partner's tiltStatus message
              const prev = this._onPartnerTiltStatus;
              this._onPartnerTiltStatus = (has) => { this._onPartnerTiltStatus = prev; r(has); };
              // Timeout: assume partner has tilt if no response (they may be on desktop/keyboard)
              setTimeout(() => r(this._partnerHasTilt !== false), 3000);
            });
            if (partnerHasTilt) {
              const statusEl = document.getElementById('status');
              statusEl.textContent = 'Tilt not available — your partner will steer';
              statusEl.style.color = '#ffaa00';
              await new Promise(r => setTimeout(r, 2000));
              statusEl.textContent = '';
            } else {
              // Neither player has tilt — block gameplay
              started = false;
              this.instructionsEl.classList.add('hidden');
              const action = await this._showMotionFixOverlay();
              if (action === 'back' || !this.input.motionEnabled) {
                this._returnToRoom();
                return;
              }
              this.instructionsEl.classList.remove('hidden');
              // Notify partner we fixed it
              this.net.sendProfile({ type: 'tiltStatus', hasTilt: true });
            }
          }
        }
      }

      // In multiplayer, notify partner of our tilt status
      if (this.net && this.input.motionEnabled) {
        this.net.sendProfile({ type: 'tiltStatus', hasTilt: true });
      }

      // Remove document-level start handlers now that we've started
      document.removeEventListener('touchstart', handler);
      document.removeEventListener('click', handler);

      // In multiplayer, only captain initiates countdown.
      // (Stokers don't reach doStart — they ready up via the input-choice
      // overlay in _stokerChooseInputAndReady. This branch is a safety net.)
      if (this.mode === 'stoker') {
        this.instructionsEl.classList.add('hidden');
        const statusEl = document.getElementById('status');
        statusEl.textContent = 'Waiting for captain...';
        statusEl.style.color = '#ffffff';
        statusEl.style.fontSize = '';
        return;
      }

      // Captain: don't start until the stoker has tapped through their start
      // prompt (so they were given the motion opportunity) and confirmed their
      // status to us. They can still play without motion if they declined —
      // we only gate on them being READY, not on them having tilt. A timeout
      // prevents a backgrounded/AFK partner from hard-locking the start.
      if (this.mode === 'captain' && this.net && this.net.connected) {
        await this._awaitStokerReady();
      }

      this._startCountdown();
    };

    const handler = (e) => {
      e.preventDefault();
      doStart();
    };
    document.addEventListener('touchstart', handler, { passive: false });
    document.addEventListener('click', handler);

    // Gamepad button polling to start
    const pollGamepadStart = () => {
      if (this.state !== 'instructions' || started) return;
      if (this.menuInput.gamepadConnected) {
        const gp = this.menuInput.getGamepadState();
        if (gp) {
          for (let i = 0; i < gp.buttons.length; i++) {
            if (gp.buttons[i].pressed) {
              doStart();
              return;
            }
          }
        }
      }
      requestAnimationFrame(pollGamepadStart);
    };
    requestAnimationFrame(pollGamepadStart);
  }

  // Stoker flow: show the input-choice overlay, then signal readiness to the
  // captain with the chosen method and whether we can steer at all.
  async _stokerChooseInputAndReady() {
    // On reconnect / re-entry within the same session (e.g. the phone locked
    // and reopened), don't re-ask how to steer if we already picked a
    // still-valid input — just re-confirm readiness. Avoids a redundant
    // overlay (and any motion prompt) when we already hold a working handle.
    if (this._chosenInputMethod && this._inputMethodValid(this._chosenInputMethod)) {
      const method = this._chosenInputMethod;
      this._readyWithInput({
        method,
        canSteer: method !== 'none',
        hasTilt: method === 'motion' && !!this.input.motionEnabled,
      });
      return;
    }

    // On mobile, try to silently re-establish motion if permission was granted
    // in a prior session (iOS persists it per origin). requestPermission()
    // resolves 'granted' WITHOUT a prompt when already allowed; a non-gesture
    // call when NOT yet granted just rejects (no prompt). So this either brings
    // motion alive — letting us skip the redundant choice — or harmlessly fails
    // and we fall through to the overlay (whose tap then grants permission).
    if (isMobile && !this.input.motionEnabled) {
      try { await this.input.requestMotionPermission(); } catch (_) {}
      this.input.ensureMotionListening();
      await this._waitForMotion(600);
    }

    // First entry: if the lobby already established a valid steering input
    // (toggles / connected controller / motion granted), don't re-ask — that
    // choice is redundant with the lobby. Only fall through to the overlay when
    // there's no working input yet, which on mobile means motion still needs a
    // tap gesture to grant permission.
    const detected = this._detectStokerInput();
    if (detected) {
      this._chosenInputMethod = detected;
      this._readyWithInput({ method: detected, canSteer: true, hasTilt: detected === 'motion' });
      return;
    }

    const choice = await this._showStokerInputChoice();
    if (!choice) return;   // #165 · cancelled: the ride ended (back to the room) before they picked
    this._chosenInputMethod = choice.method;
    this._readyWithInput(choice);
  }

  // Resolve once motion events are firing, or after `ms` (whichever first).
  _waitForMotion(ms) {
    return new Promise((resolve) => {
      if (this.input.motionEnabled) return resolve();
      const iv = setInterval(() => {
        if (this.input.motionEnabled) { clearInterval(iv); clearTimeout(t); resolve(); }
      }, 50);
      const t = setTimeout(() => { clearInterval(iv); resolve(); }, ms);
    });
  }

  // Best-effort detection of the steering input the invited player already has
  // working (established via the lobby). Returns null only when there's no
  // usable input yet — the case that genuinely needs the choice overlay.
  _detectStokerInput() {
    if (isMobile) {
      if (this.input.motionEnabled) return 'motion';
      if (this.input.gamepadConnected) return 'gamepad';
      if (this.input.gyroConnected) return 'gyro';
      return null; // needs the overlay (grant motion, or "I can't")
    }
    // Desktop always has at least the keyboard, so the overlay is never needed.
    if (this.input.gyroConnected) return 'gyro';
    if (this.input.gamepadConnected) return 'gamepad';
    return 'keyboard';
  }

  // Is the given steering method currently usable (valid handle present)?
  _inputMethodValid(method) {
    switch (method) {
      case 'motion':   return !!this.input.motionEnabled;
      case 'gyro':     return !!this.input.gyroConnected;
      case 'gamepad':  return !!this.input.gamepadConnected;
      case 'keyboard': return true;
      case 'none':     return true; // deliberately not steering
      default:         return false;
    }
  }

  // Tell the captain we're ready (with our chosen method) and wait for the ride.
  _readyWithInput(choice) {
    if (this.net) {
      this.net.sendProfile({ type: 'playerReady', method: choice.method, canSteer: choice.canSteer, hasTilt: choice.hasTilt });
      // Keep legacy tiltStatus so the captain's in-game "partner steers" checks
      // (and any older client) still see our motion availability.
      this.net.sendProfile({ type: 'tiltStatus', hasTilt: choice.hasTilt });
    }
    this.instructionsEl.classList.add('hidden');
    const statusEl = document.getElementById('status');
    if (statusEl) {
      statusEl.textContent = 'Waiting for captain…';
      statusEl.style.color = '#ffffff';
      statusEl.style.fontSize = '';
    }
  }

  // Overlay letting the invited player pick how they steer. Resolves with
  // { method, canSteer, hasTilt }. Reuses the overlay gamepad-nav system so a
  // gamepad-only desktop player can select with the D-pad + A.
  _showStokerInputChoice() {
    const options = [];
    if (isMobile) {
      options.push({ method: 'motion', label: '📱 Tilt to steer', desc: 'Use your phone’s motion' });
      if (this.input.gamepadConnected) options.push({ method: 'gamepad', label: '🎮 Gamepad', desc: 'Steer with the stick' });
      options.push({ method: 'none', label: '🚫 I can’t — partner steers', desc: 'Pedal only' });
    } else {
      options.push({ method: 'keyboard', label: '⌨️ Keyboard', desc: 'A / D or ← →' });
      if (this.input.gamepadConnected) options.push({ method: 'gamepad', label: '🎮 Gamepad', desc: 'Steer with the stick' });
      if (this.input.gyroConnected) options.push({ method: 'gyro', label: '🌀 Controller gyro', desc: 'Tilt your controller' });
    }

    const overlay = document.createElement('div');
    overlay.id = 'input-choice-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;z-index:9999;';
    const btnRows = options.map((o, i) =>
      '<button class="input-choice-btn" data-idx="' + i + '" style="display:block;width:100%;margin:8px 0;padding:14px 18px;border-radius:10px;border:none;background:#2a2a4e;color:#fff;font-family:inherit;font-size:1.05em;font-weight:bold;cursor:pointer;text-align:left;">' +
        o.label + '<div style="font-size:0.75em;font-weight:normal;opacity:0.7;margin-top:2px;">' + o.desc + '</div>' +
      '</button>'
    ).join('');
    overlay.innerHTML =
      '<div style="background:#1a1a2e;border-radius:16px;padding:24px 28px;max-width:340px;width:86%;text-align:center;color:#fff;font-family:inherit;">' +
        '<div style="font-size:1.3em;font-weight:bold;margin-bottom:6px;color:#a6f;">How will you steer?</div>' +
        '<div id="input-choice-note" style="font-size:0.9em;line-height:1.4;margin-bottom:16px;opacity:0.85;">Pick your input to join the ride.</div>' +
        btnRows +
      '</div>';
    document.body.appendChild(overlay);

    this._inputChoiceOpen = true;
    this._overlayCooldownUntil = performance.now() + 350;
    const btnEls = Array.from(overlay.querySelectorAll('.input-choice-btn'));
    this._setOverlayButtons(btnEls);

    return new Promise((resolve) => {
      let done = false;
      const finish = (result) => {
        if (done) return;
        done = true;
        this._inputChoiceOpen = false;
        this._autoWatching = false;
        this._clearOverlayButtons();
        overlay.remove();
        if (this._cancelInputChoice === cancel) this._cancelInputChoice = null;
        resolve(result);
      };
      // #165 · the captain only waits 30 s for this answer, then rides without
      // it. If nobody picks, the overlay (85% black, z-index 9999) used to stay
      // up through the ride and over the room: a black screen that eats taps.
      // Leaving the ride cancels it (resolves null).
      const cancel = () => finish(null);
      this._cancelInputChoice = cancel;
      const noteEl = overlay.querySelector('#input-choice-note');
      btnEls.forEach((btn) => {
        btn.addEventListener('click', async () => {
          const o = options[Number(btn.dataset.idx)];
          if (o.method === 'motion') {
            // Always (re)request from THIS tap — it's a guaranteed user gesture.
            // Don't gate on needsMotionPermission: a prior non-gesture attempt
            // (e.g. the lobby's auto-join) may have failed without prompting,
            // and iOS only honors requestPermission() from a real gesture.
            if (!this.input.motionEnabled) {
              await this.input.requestMotionPermission();
              this.input.ensureMotionListening();
            }
            // Wait briefly for sensor events to confirm motion actually works.
            await this._waitForMotion(1500);
            if (this.input.motionEnabled) {
              finish({ method: 'motion', canSteer: true, hasTilt: true });
            } else if (noteEl) {
              noteEl.textContent = 'Couldn’t enable motion — check browser settings, or pick another option.';
              noteEl.style.color = '#ffaa00';
            }
            return;
          }
          if (o.method === 'none') {
            finish({ method: 'none', canSteer: false, hasTilt: false });
            return;
          }
          // keyboard / gamepad / gyro — steering arbitrates from live input.
          finish({ method: o.method, canSteer: true, hasTilt: false });
        });
      });
    });
  }

  // Captain-side gate: wait for the stoker to confirm they've tapped through
  // their start prompt (and thus had the chance to enable motion). Resolves
  // immediately if they're already ready; otherwise shows a waiting status and
  // falls through after a timeout so an AFK/backgrounded partner can't lock us.
  async _awaitStokerReady() {
    const statusEl = document.getElementById('status');
    if (!this._stokerReady) {
      // Hide the start overlay so the waiting status is visible.
      this.instructionsEl.classList.add('hidden');
      if (statusEl) {
        statusEl.textContent = 'Waiting for partner to be ready…';
        statusEl.style.color = '#ffffff';
        statusEl.style.fontSize = '';
      }
      const STOKER_READY_TIMEOUT_MS = 30000;
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          this._onStokerReady = null;
          resolve();
        };
        this._onStokerReady = finish;
        const timer = setTimeout(finish, STOKER_READY_TIMEOUT_MS);
      });
      // Briefly confirm the partner's readiness to the captain before we go.
      this._showPartnerReadyStatus();
      await new Promise((r) => setTimeout(r, 1000));
    } else {
      this._showPartnerReadyStatus();
    }
  }

  // Show the captain a short confirmation of the partner's readiness and how
  // they steer. Distinguishes "can't steer" (you steer) from a working input.
  _showPartnerReadyStatus() {
    const statusEl = document.getElementById('status');
    if (!statusEl) return;
    if (this._partnerCanSteer === false) {
      statusEl.textContent = 'Partner can’t steer — you steer';
      statusEl.style.color = '#ffaa00';
    } else {
      const labels = { motion: 'Tilt', gyro: 'Gyro', gamepad: 'Gamepad', keyboard: 'Keyboard' };
      const m = labels[this._partnerMethod];
      statusEl.textContent = m ? ('Partner ready — ' + m) : 'Partner ready';
      statusEl.style.color = '#00cc66';
    }
  }

  /**
   * #531 · a phone steering a seat (this device or a phone controller) takes its
   * centre again on the countdown, held the way the player will ride; the
   * centre it took while pairing in the menus may have caught a slant. Not in
   * the tutorial, which runs its own calibration steps.
   */
  _recenterPhonesForRide() {
    if (this._tutorialActive) return;
    for (const im of new Set([this.input, this.inputP2, ...(this.versusRigs || []).flatMap((r) => (r && r.inputs) || [])])) {
      if (im && typeof im.recenterTiltForRide === 'function') im.recenterTiltForRide();
    }
  }

  /** #716 · GO: each phone keeps the centre it took in the riding grip (see recenterTiltForRide). */
  _commitPhoneCentres() {
    for (const im of new Set([this.input, this.inputP2, ...(this.versusRigs || []).flatMap((r) => (r && r.inputs) || [])])) {
      if (im && typeof im.commitTiltCentre === 'function') im.commitTiltCentre();
    }
  }

  _startCountdown() {
    this._touristHeld = false; this._touristWaitS = 0;
    // Versus has its own lean countdown path — no singleton HUD, DDA,
    // recorder, or contribution tracking.
    if (this.mode === 'versus') { this._startVersusCountdown(); return; }

    // #400 D4 / M2: a ride left for a new one still pays its distance. First,
    // before the bike or world is reset (m14). Idempotent through the ledger.
    this._payoutAbandon();
    // #887: and a NEW ride (not a retry of the same one, M2 below) gets a new analytics row.
    // A row still open here belongs to an earlier ride; close it while its numbers are still here.
    if (!this._sameRideNext || !this._rideRef) this._closeRideAnalytics('new_ride');

    // #641 · the demo's three Daily Rides a day: a NEW ride (not a retry of
    // segment 1) on the road can't start once they are used. Every way in —
    // RESTART, PLAY AGAIN, the quick menu — comes through here.
    if (this._dailyRideBlocked()) {
      this._leaveForDailyCap();
      return;
    }

    this.state = 'countdown';
    this.countdownTimer = 3.0;
    this._beginRideWarm();
    this._recenterPhonesForRide();
    this._hideGameOver();
    this._hideVictory();
    this.instructionsEl.classList.add('hidden');
    this._countdownLen = 3.0;

    // Show in-game music button (off-screen; the quick menu proxies it)
    this._musicBtn.style.display = 'block';
    this._updateMusicBtnIcon();
    this.quickMenu.setVisible(true);

    // Apply difficulty preset and create DDA manager
    const difficultyName = this.lobby.selectedDifficulty || 'adventurous';
    applyDifficulty(difficultyName);
    // Every ddaManager call site is null-guarded (grep: `this.ddaManager &&`).
    // #641: the Daily Ride keeps the DDA and the helping hand; a ride that used
    // either posts no board time (_dailyRideClean).
    // #403: a retry of the first segment comes through here too (the bike goes
    // back to the start line). It keeps the DDA, so its failure count — and the
    // helping hand — survive; a new ride starts a fresh one.
    const keepHelp = !!this._helpKeepRide && !!this.ddaManager;
    this._helpKeepRide = false;
    this.ddaManager = !this._rideSystemOn('dda') ? null
      : (keepHelp ? this.ddaManager : new DDAManager(difficultyName));
    if (keepHelp) this.ddaManager.applyInvisibleAdjustments();

    // Apply auto-speed from difficulty preset (Chill/Tutorial cruise automatically)
    if (TUNE.autoSpeed != null) {
      this.autoSpeed = TUNE.autoSpeed;
      this.speedBtn.className = 'side-btn ' + (this.autoSpeed ? 'speed-on' : 'speed-off');
      this.speedBtn.textContent = this.autoSpeed ? 'ON\nSPEED' : 'SPEED';
    }

    // A-5: safety follows the difficulty unless the player has said otherwise.
    this._applySafetyDefault();

    // Reset background adaptation state for fresh ride
    this._adaptState = null;

    // Recenter THEN recapture bias for a new ride. Two layered protections:
    //
    // 1. recenterGyro() clears motionOffset, _gyroRollAccum, _smoothedLean,
    //    motionLean, and calls fusion.reset() (orientation → identity).
    //    Without it, orientation drift accumulated during lobby browsing
    //    can leave motionLean saturated at ±1.0 — joystick input then sums
    //    with the saturated value, clamps to 0, and the player can only
    //    neutralize the pull, not flip past center (#285).
    // 2. calibrateGyro() restarts the slot's gyro-rate bias capture
    //    (~1.5s). The 3s countdown overlaps the window, so the user's
    //    stationary hold gives a clean bias for orientation integration.
    //    Without it, a bias baked during a shaky boot pickup causes rapid
    //    drift → bike oscillates extreme L/R.
    //
    // Note: fusion.startCalibration() does NOT reset orientation — only
    // fusion.reset() does. So step 1 is required to clear saturated state;
    // step 2 alone is not sufficient. _resetGame already runs this same
    // pair (recenter then enter countdown which calibrates); duplicating
    // here is harmless because recenterGyro is idempotent.
    //
    // Skip both if tutorial calibration flow already ran (better data).
    if (this.input.motionEnabled && !this._calibHoldSamples) {
      if (this.input.gyroConnected) {
        this.input.recenterGyro();
        this.input.calibrateGyro();
      }
      this.input.startTiltCalibration();
    }
    if (this.inputP2 && this.inputP2.motionEnabled) {
      if (this.inputP2.gyroConnected) {
        this.inputP2.recenterGyro();
        this.inputP2.calibrateGyro();
      }
      this.inputP2.startTiltCalibration();
    }
    // Prime P2's held-detection stamp so the _updateLocal isActive() gate
    // doesn't zero out their gyro lean on frame 1. The stamp was last set
    // at InputManager construction (JOIN RIDE in the lobby); if >10s of
    // level browsing + instructions elapsed before countdown starts, P2
    // would already be "inactive" and their contribution would hard-gate
    // to 0 until their first trigger press, then snap in and jerk the
    // bike. Re-priming here covers the two-human case without weakening
    // the one-human desk-controller protection — that still self-corrects
    // after 10s of trigger silence.
    if (this.inputP2) this.inputP2._markActive();

    // A-7 (#216) · the first ride pulls, the second is smooth.
    //
    // The calibration above only runs for inputs whose gyro is ALREADY
    // streaming. P2's HID connection is fire-and-forget at claim time, so on
    // the first ride of a session the countdown routinely starts before the
    // slot reports data: gyroConnected is false, calibration is skipped, and
    // the gyro joins mid-ride carrying a bias baked while the pad was being
    // picked up — which is the janky pull. On the second ride the connection
    // is already warm, so it never reproduces for the person testing it.
    //
    // Track who still owes a calibration and do it the moment their gyro
    // starts talking, up to the first few seconds of the ride.
    this._pendingGyroCalib = [];
    for (const src of [this.input, this.inputP2]) {
      if (src && src.motionEnabled && !src.gyroConnected) this._pendingGyroCalib.push(src);
    }
    this._pendingGyroCalibUntil = performance.now() + 8000;

    const statusEl = document.getElementById('status');
    statusEl.textContent = '';
    this._lastCountNum = 3;

    // Create race manager + contribution tracker + collectibles from selected level
    // (a Tourist ride keeps ITS level: the level list is rebuilt when records or sign-in arrive, and its
    // default pick, Grandma's, used to land on a ride that was still loading its streets: presents,
    // pylons and Tandem Tokens piled up at the start of Paris)
    if (this.isTourist && this._touristLevel) this.lobby.selectedLevel = this._touristLevel;
    const level = this.lobby.selectedLevel;

    // B-4 · the world this ride happens in.
    //
    // The seed comes from the level (Today's Road carries one); everything else
    // stays on the legacy world, byte for byte. The placement salt varies WHERE
    // items sit within that world from run to run, so the second lap of
    // Grandma's is not the identical pylon at 88 m — except in the tutorial,
    // which has to stay predictable while someone is learning.
    //
    // In online co-op the captain chose both and sent them with startRide; the
    // lobby has already stored them. Solo and local co-op choose here.
    // Today's Road takes NO placement salt: everyone in the world must meet the
    // same pylons in the same places, or it is not a shared road. The tutorial
    // takes none either — it stays predictable while someone is learning.
    const noSalt = level.isTutorial || level.isDaily;
    if (this.mode !== 'captain' && this.mode !== 'stoker') {
      this._placementSalt = noSalt ? 0 : makePlacementSalt();
    } else {
      this._placementSalt = noSalt ? 0 : (this.lobby._placementSalt || 0);
    }
    if (this.world.reseed(level.seed ?? undefined)) {
      // The road moved under the bike: re-point it and put it back on the line.
      this.bike.roadPath = this.world.roadPath;
      this.bike.fullReset();
    }
    // Show level icon + flavor text + countdown number
    const flavorIcon = document.getElementById('countdown-flavor-icon');
    const flavorText = document.getElementById('countdown-flavor-text');
    const flavorNum = document.getElementById('countdown-flavor-num');
    if (flavorIcon) flavorIcon.textContent = level.icon;
    if (flavorText) flavorText.textContent = level.description;
    if (flavorNum) {
      flavorNum.textContent = '3';
      flavorNum.className = 'tick-3 pop';
    }
    // M2: the payout ledger is keyed by RIDE: start line → finish or abandon,
    // through any checkpoint restarts. A retry of segment 1 is the same ride.
    const newRide = !this._sameRideNext || !this._rideRef;
    if (newRide) this._rideRef = {};
    this._sameRideNext = false;
    // #641 · a new ride on the Daily Ride counts (the demo's cap, the first
    // try) and starts out clean: SAFETY, SPEED, ASSIST, the silent tune or the
    // helping hand at any point make it a ride that posts no board time.
    // #666 · a demo guest in a full host's room rides by the host's rules: its
    // Daily Ride cap is not spent (its full-game achievements: achievements.guestPass).
    const guestPass = !!this._roomRules().guestPass;
    if (newRide) {
      this._rideAided = false;
      this._dailyRideNo = (level.isDaily && level.key && this.mode !== 'versus')
        ? recordRideStart(browserStore(), level.key, { guest: guestPass }) : 0;
    }
    // #802 · Map Tourist, standing up after a crash: the same ride goes on, so its clock, its crash
    // count and its pedalling numbers do too (the end screen shows them).
    const sameTouristRide = !!this._touristStoodUp && !newRide && !!this._touristRoute && !!this.raceManager &&
      !this.raceManager.finished && this.raceManager.level === level && !!this.contributionTracker;
    this._touristStoodUp = false;
    if (!sameTouristRide) this.raceManager = new RaceManager(level);
    this.hud.raceManager = this.raceManager;
    this._helpStartRide(keepHelp);   // #403: before the first budget is shown
    if (!sameTouristRide) {
      this.balanceCtrl.resetSteerFrames();
      if (this.balanceCtrlP2) this.balanceCtrlP2.resetSteerFrames();
      this.contributionTracker = new ContributionTracker(this.mode);
    }
    this._prefetchCouchPair();   // #609
    if (this.collectibleManager) this.collectibleManager.destroy();
    this.collectibleManager = new CollectibleManager(this.scene, this.world.roadPath, level, this.camera, difficultyName, this._placementSalt);
    if (this.obstacleManager) this.obstacleManager.destroy();
    this.obstacleManager = new ObstacleManager(this.scene, this.world.roadPath, level, this.camera, difficultyName, this._placementSalt);
    // Roadside geese (#363) — decorative verge scenery, no collision response.
    if (this.geeseManager) this.geeseManager.dispose();
    this.geeseManager = new GeeseManager(this.scene, this.world.roadPath, level, this.camera, this.audioEngine, this._placementSalt);
    // #512 · the Tandem Token runs, laid around the presents, pylons and geese above.
    this._setupTokens(level, difficultyName, this.camera, level.isTutorial ? tutorialLayout() : null);
    // Optional visual physics (issue #388) — crash tumble, knocked pylons,
    // goose strikes. Starts the WASM fetch here so it overlaps the countdown.
    this._setupPhysicsFx([this.bike]);

    // Wire up collectibles total for analytics
    this.raceManager.setCollectiblesTotal(this.collectibleManager.getTotalItems());

    // Analytics: start ride tracking (only if no ride is already active —
    // _startCountdown is also called on restart-from-beginning after early crashes).
    // Slingshot reports its own launch/result events instead of a ride per launch.
    if (!analytics.getCurrentRideId() && this._rideSystemOn('rideAnalytics')) {
      analytics.setPage('ride');
      analytics.startRide({
        level: level.id,
        role: this.mode,
        room_code: this.net ? this.net.roomCode : null,
        difficulty: difficultyName,
        bike_preset: this.lobby.selectedPresetKey,
        steering_feel: TUNE.steeringFeel,
        seats: this._rideSeats(false),
      });
    }
    this.hud.initProgress(level);
    if (this._touristRoute && this._touristRoute.explore) this.hud.hideProgress();   // #919 · no end to measure to
    this.hud.initTimer();
    // Show initial segment budget during countdown
    const firstTarget = this.raceManager.checkpoints.length > 0 ? this.raceManager.checkpoints[0] : this.raceManager.raceDistance;
    const initialBudget = this.raceManager._segmentBudget(firstTarget) + FIRST_SEGMENT_BONUS_S;
    if (level.timerEnabled !== false) this.hud.updateTimer(initialBudget, initialBudget);   // (no clock to beat on a ride without one)
    this.hud.showCollectibles(level, this.collectibleManager.getTotalItems());
    this.hud.showGeese();
    this.world.setRaceMarkers(level, this.camera);
    if (this.isSlingshot) this._setupSlingRun(level);

    // A-6: name the controls for whoever is holding whatever they are holding.
    if (this._rideSystemOn('coach')) this._maybeShowCoachCard(level);

    // B-3: read this ride's best once, so checkpoint splits have something to
    // compare against without touching localStorage mid-ride.
    this._loadBestForRide();

    // D-3: no stale strip from a previous ride on a different road.
    this._dailyStripText = null;
    // #657: nor a stale result card: its data, the badges this ride unlocks, its payout.
    this._shareCardData = null;
    this._dailyStripInput = null;
    this._rideUnlocks = [];
    this._lastRidePayout = null;
    this._shareSavedToSteam = false;
    this._shareUpload = null;          // #657 · the card uploaded for the QR / Discord (once a ride)
    this._shareUploadUrl = null;
    this._discordPostState = 'idle';

    // E-2: plan what the road is going to do to this pair.
    // Map Tourist has no road line to lay cobbles, gusts or goose crossings
    // along; they would all land at the start (#432).
    if (this._rideSystemOn('disruptions') && !level.isTourist) this._startDisruptions(level, difficultyName);
    else this._disruptions = [];


    // Tutorial: place all items from all phases so they're visible ahead
    if (level.isTutorial && this._tutorialActive) {
      this._initAllTutorialItems();
    }


    // Setup arch tilt indicator (only for motion/gyro input)
    const playerColor = this._getFrameColor(this.lobby.selectedPreset);
    if (this.input.motionEnabled || this.input.gyroConnected) {
      const partnerColor = this._partnerBikeColor || '#888888';
      this.archIndicator.setup(this.mode, playerColor, partnerColor);
    }

    // Hot air balloons in the bike's color
    this.world.setBalloonColor(playerColor);

    // Show contribution bar in multiplayer
    if (this.mode !== 'solo') {
      this._contribBar.style.display = 'block';
    } else {
      this._contribBar.style.display = 'none';
    }

    // Init audio before recording so beeps are captured.
    // Eagerly resume + play silent buffer to warm up iOS audio pipeline
    // (avoids 2-3s delay on first real sound).
    this.audioEngine.ensureContext();
    this.audioEngine.resume();
    this.audioEngine.warmup();
    this.audioCtx = this.audioEngine.ctx; // kept as an alias for the recorder

    // Start recording immediately so the countdown is in the clip.
    // Passing the engine lets startBuffer attach its mix destination directly.
    this.recorder.startBuffer(this.audioCtx, this.audioEngine);

    // Route background music through the shared audio engine so it lands on
    // the music bus (duckable + captured by the recorder automatically).
    this.audioEngine.connectMusicElement(this._musicEl.el);
    // Play music if enabled
    if (this.lobby.musicActive) {
      this._musicEl.play().catch(() => {});
    }
    // St2 — duck music during gameplay vs the lobby.
    this.audioEngine.duckMusic(0.55, 0.8);

    this._playBeep(400, 0.15);

    // Captain notifies stoker (suppressed during tutorial calibration)
    if (this.mode === 'captain' && this.net && !this._suppressCountdownEvent) {
      this.net.sendEvent(EVT_COUNTDOWN);
    }

    // Send profile to partner (avatar + achievements)
    this._sendProfile();

    // Show calibration tip once per session during first countdown
    if (!this._shownCalibTip && (this.input.motionEnabled || this.input.gyroConnected)) {
      this._shownCalibTip = true;
      const tip = document.getElementById('calib-tip');
      if (tip) {
        tip.style.display = 'block';
        setTimeout(() => { tip.style.display = 'none'; }, 4000);
      }
    }
  }

  /**
   * Versus countdown (issue #351): the shared-screen subset of
   * _startCountdown. Builds a RaceManager per rig (progress-only — no
   * segment-timeout eliminations in versus), creates the shared obstacle
   * course, and skips every singleton-bike system: HUD progress/timer,
   * DDA, contribution bar, recorder, arch indicator, finish cinematic.
   */
  _startVersusCountdown() {
    this.state = 'countdown';
    this.countdownTimer = 3.0;
    this._recenterPhonesForRide();
    this._hideGameOver();
    this._hideVictory();
    this.instructionsEl.classList.add('hidden');
    // Back to split-screen presentation (divider + per-half panels)
    document.body.classList.remove('versus-fullframe');
    this._musicBtn.style.display = 'block';
    this._updateMusicBtnIcon();
    this.quickMenu.setVisible(true);

    const difficultyName = this.lobby.selectedDifficulty || 'adventurous';
    applyDifficulty(difficultyName);
    this.ddaManager = null; // no dynamic help in versus — fair race
    if (this._botVersus) {
      const lv = this.lobby.selectedLevel;
      this._botVersus.targetMs = botTargetMs(lv.id, lv.fixedDifficulty || difficultyName, this._botVersus.tier);
    }
    if (TUNE.autoSpeed != null) {
      this.autoSpeed = TUNE.autoSpeed;
      this.speedBtn.className = 'side-btn ' + (this.autoSpeed ? 'speed-on' : 'speed-off');
      this.speedBtn.textContent = this.autoSpeed ? 'ON\nSPEED' : 'SPEED';
    }

    // Motion recenter + bias recapture for every gyro-steering member
    // (same rationale as the solo path — see _startCountdown).
    for (const rig of this.versusRigs) {
      for (const m of rig.members) {
        if (m.input.motionEnabled) {
          if (m.input.gyroConnected) {
            m.input.recenterGyro();
            m.input.calibrateGyro();
          }
          m.input.startTiltCalibration();
        }
        if (m.input._markActive) m.input._markActive();
      }
    }

    const statusEl = document.getElementById('status');
    statusEl.textContent = '';
    this._lastCountNum = 3;

    const level = this.lobby.selectedLevel;
    const flavorIcon = document.getElementById('countdown-flavor-icon');
    const flavorText = document.getElementById('countdown-flavor-text');
    const flavorNum = document.getElementById('countdown-flavor-num');
    if (flavorIcon) flavorIcon.textContent = level.icon;
    if (flavorText) flavorText.textContent = level.description;
    if (flavorNum) {
      flavorNum.textContent = '3';
      flavorNum.className = 'tick-3 pop';
    }

    // Per-team race managers; shared obstacles + collectibles
    // (checkCollision is position-pure so both bikes hit the same pylons;
    // collectibles are first-come-first-served via updateVersus).
    for (const rig of this.versusRigs) {
      rig.resetForRace();
      rig.raceManager = new RaceManager(level);
      for (const bc of rig.balanceCtrls) bc.resetSteerFrames();
    }
    if (!this.versusHud) this.versusHud = new VersusHud(this.versusRigs);
    this.versusHud.initProgress(level, this.versusRigs[0].raceManager.checkpoints);
    this._versusPaused = false;

    // Per-team radial tilt dial over each bike (same gauge as solo/co-op;
    // shown when the team has a motion/gyro steering source). Duo teams
    // get captain + stoker needles; team color for the primary needle,
    // gold for the second (matches the co-op partner convention).
    for (const rig of this.versusRigs) {
      const hasTilt = rig.members.some((m) => m.input.motionEnabled || m.input.gyroConnected);
      if (hasTilt) {
        rig.archIndicator.setup(rig.sharesPedals ? 'local' : 'solo', rig.color.hex, '#ffd24c');
        rig.applyArchLayer();
      } else {
        rig.archIndicator.hide();
      }
    }
    if (this.collectibleManager) this.collectibleManager.destroy();
    this.collectibleManager = new CollectibleManager(this.scene, this.world.roadPath, level, this.versusRigs[0].camera, difficultyName);
    if (this.obstacleManager) this.obstacleManager.destroy();
    this.obstacleManager = new ObstacleManager(this.scene, this.world.roadPath, level, this.versusRigs[0].camera, difficultyName);
    if (this.geeseManager) this.geeseManager.dispose();
    this.geeseManager = new GeeseManager(this.scene, this.world.roadPath, level, this.versusRigs[0].camera, this.audioEngine);
    this._setupTokens(level, difficultyName, this.versusRigs[0].camera, null);   // #512 · contested: first team through takes a run
    this._setupPhysicsFx(this.versusRigs.map((r) => r.bike));
    for (const rig of this.versusRigs) {
      rig.raceManager.setCollectiblesTotal(this.collectibleManager.getTotalItems());
    }

    if (!analytics.getCurrentRideId()) {
      analytics.setPage('ride');
      analytics.startRide({
        level: level.id,
        role: 'versus',
        room_code: null,
        difficulty: difficultyName,
        bike_preset: this.lobby.selectedPresetKey,
        steering_feel: TUNE.steeringFeel,
        seats: this._rideSeats(true),
      });
    }
    this.world.setRaceMarkers(level, this.versusRigs[0].camera);

    // Audio warmup + music duck (same as the solo path, minus the recorder).
    this.audioEngine.ensureContext();
    this.audioEngine.resume();
    this.audioEngine.warmup();
    this.audioCtx = this.audioEngine.ctx;
    this.audioEngine.connectMusicElement(this._musicEl.el);
    if (this.lobby.musicActive) this._musicEl.play().catch(() => {});
    this.audioEngine.duckMusic(0.55, 0.8);
    this._playBeep(400, 0.15);
  }

  _updateCountdown(dt) {
    if (this._warmGate) dt = 0;   // (the picture is held while the ride's models are warmed: its clock waits too)
    // (Pete, 2026-11-18: "There was hesitation from the bot appearing". The Solo Flight and its bot are files of
    // their own, loaded when the ride is set up: the clock waits for them, for as long as 6 s, so the bot is on the
    // bike, and drawn once by the warm-up, before GO.)
    const bikesWaiting = this.mode === 'versus'
      ? !!this._botVersus && !!this.versusRigs && this.versusRigs.some((r) => !r.bike.ridersSettled)
      : !!this.bike && !this.bike.ridersSettled;
    if (bikesWaiting && (this._bikeWaitS || 0) < 6) {
      this._bikeWaitS = (this._bikeWaitS || 0) + dt;
      dt = 0;
    }
    // Map Tourist: the countdown waits for the street under the bike (the first geometry to arrive is
    // coarse and can be far above or below it), for as long as 13 s. The stoker follows the captain's clock.
    if (this.isTourist && !this._touristHeld && this.mode !== 'stoker' && this.world && /** @type {any} */ (this.world).hasGround) {
      const w = /** @type {any} */ (this.world);
      if (!w.hasGround() && (this._touristWaitS || 0) < (w.measuredGround ? 22 : 13)) {
        this._touristWaitS = (this._touristWaitS || 0) + dt;
        if (w.setStatus) w.setStatus('Loading the streets…');
        dt = 0;
      } else {
        // once: a street that never settles does not hold the ride a second time
        if (w.setStatus) w.setStatus('');
        this._touristHeld = true;
      }
    }
    this.countdownTimer -= dt;
    const flavorNum = document.getElementById('countdown-flavor-num');

    if (this.countdownTimer <= 0) {
      this.state = 'playing';
      this._commitPhoneCentres();
      // Show "GO!" in the flavor block
      const flavorIcon = document.getElementById('countdown-flavor-icon');
      const flavorText = document.getElementById('countdown-flavor-text');
      if (flavorIcon) flavorIcon.textContent = '';
      if (flavorText) flavorText.textContent = '';
      if (flavorNum) {
        flavorNum.textContent = 'GO!';
        flavorNum.className = 'tick-go';
        // Re-trigger pop animation synced with beep
        flavorNum.offsetHeight;
        flavorNum.classList.add('pop');
      }
      this._playBeep(800, 0.4);
      if (this.raceManager) this.raceManager.start();
      this.achievements.ride.go();   // #401 False Start
      if (this.mode === 'versus' && this.versusRigs) {
        for (const rig of this.versusRigs) {
          if (rig.raceManager) rig.raceManager.start();
        }
      }

      // Update analytics input method now that motion/gyro has had time to activate
      const steerSrc = this.balanceCtrl.getSteerSource();
      if (steerSrc && steerSrc !== 'none') {
        const methodMap = { keyboard: 'keyboard', gamepad: 'gamepad_stick', motion: 'tilt', 'gamepad-gyro': 'gamepad_gyro' };
        analytics.setInputMethod(methodMap[steerSrc] || steerSrc);
      }

      // Captain sends EVT_START to stoker, reliably: after a checkpoint skip it is the only
      // thing that takes the stoker off its Game Over screen.
      if (this.mode === 'captain' && this.net) {
        this.net.sendEventReliable(EVT_START);
      }

      setTimeout(() => {
        if ((this.state === 'playing' || this.state === 'countdown') && flavorNum) {
          flavorNum.textContent = '';
          flavorNum.className = '';
        }
      }, 1000);
      return;
    }

    const num = Math.ceil(this.countdownTimer);
    if (num !== this._lastCountNum) {
      if (flavorNum) {
        flavorNum.className = 'tick-' + num;
        flavorNum.textContent = '' + num;
        // Re-trigger pop animation synced with beep
        flavorNum.offsetHeight;
        flavorNum.classList.add('pop');
      }
      this._lastCountNum = num;
      this._playBeep(400, 0.15);
    }
  }

  // Thin wrappers over audioEngine so existing call sites keep working. The
  // engine routes everything through the sfx bus and the recorder tap.
  _playBeep(freq, duration) {
    this.audioEngine.tone(freq, duration, { type: 'triangle', gain: 0.14 });
  }

  _playChime(freq, duration) {
    this.audioEngine.chime(freq, duration);
  }

  // Ti1 — noise-based crash impact used for crashes and tree hits.
  /**
   * #822 · tell the dashboard when a controller's motion freezes (Steam took the sensor) and when it is back.
   * The log file that says so stays on the player's own PC. At most 20 a launch.
   */
  _reportFrozenMotion() {
    for (const [seat, im] of [['p1', this.input], ['p2', this.inputP2]]) {
      if (!im) continue;
      const frozen = !!im.motionFrozen, now = performance.now();
      if (frozen === !!im._frozenSince || (this._freezesTold || 0) >= 20) continue;
      if (frozen) {
        im._frozenSince = now;
        this._freezesTold = (this._freezesTold || 0) + 1;
        analytics.trackEvent('motion_frozen', { seat, controller: im._gpName || null, state: this.state });
      } else {
        analytics.trackEvent('motion_back', { seat, ms: Math.round(now - im._frozenSince) });
        im._frozenSince = 0;
      }
    }
  }

  _playCrash(intensity = 1) {
    this.audioEngine.crash(intensity);
    this.phonePad?.cue('crash');
    this.phonePool?.pool.cue('crash');
  }

  /**
   * #421 · keep the phone controller's screen in step with the game: pedals while
   * riding, the menu pad everywhere else (and while paused), plus a cue on the
   * moments a player holding a phone should feel.
   */
  _syncPhonePad() {
    const pp = this.phonePad;
    const pool = this.phonePool?.pool;
    const p1On = !!pp && pp.status !== 'idle';
    if (!p1On && !(pool && pool.entries.size)) return;
    const riding = PHONE_RIDE_STATES.has(this.state) && !this._optionsOpen && !this._pause && !this._inputChoiceOpen;   // #529: the pause menu too
    if (p1On) pp.setMode(riding ? 'ride' : 'menu');
    if (pool && pool.mode !== (riding ? 'ride' : 'menu')) pool.setMode(riding ? 'ride' : 'menu');   // #562
    if (this.state !== this._phonePadState) {
      const cue = PHONE_STATE_CUES[this.state];
      if (cue) { if (p1On) pp.cue(cue); pool?.cue(cue); }
      this._phonePadState = this.state;
    }
  }

  /**
   * #908 · Player 1's phone (phone controller 1 of the pad room) is a lab phone controller
   * (controller-core 0.15). It is made when the phone joins and bound in place P1 when that
   * place is free, so the place is taken: a press binds the next free place, never P1, and
   * Player 1's InputManager follows the phone (one controller per player). It is Unavailable
   * while the phone is away (the slot is kept, as every slot is) and goes when the phone is
   * let go (Disconnect). Another phone taking Player 1 over with the QR (#454) is the same
   * controller.
   * @param {string} s  the phone controller's status
   */
  _phoneOneStatus(s) {
    const mgr = this.controllerManager;
    if (!mgr || !mgr.addPhoneController) return;
    if (s === 'connected') {
      if (!this._phoneOne) this._phoneOne = mgr.addPhoneController({ name: 'Phone 1' });
      else mgr.setPhoneControllerAvailable(this._phoneOne, true);
      if (!mgr.playerControllerSlotOf(this._phoneOne) && !bindControllerIn(mgr, 'P1', this._phoneOne, { how: 'qr' })) {
        // Place P1 was taken in the moment between the QR and the scan. The phone must not show
        // "Player 1" while driving nobody: it is let go (its page says the game stopped using it)
        // and the join QR is shown, so scanning again joins it as the next player (#908).
        console.warn('[phone] Player 1 has a controller: phone 1 let go, the join QR offered');
        setTimeout(() => {
          if (!this.phonePad.connected || slotIsPhone(slotIn(mgr, 'P1'))) return;
          this.phonePad.closePanel?.();
          this.phonePad.close();
          this.phonePool?.open({ next: true });
        }, 0);
      }
    } else if (s === 'idle') {
      if (this._phoneOne) mgr.removePhoneController(this._phoneOne);
      this._phoneOne = null;
    } else if (this._phoneOne) {
      mgr.setPhoneControllerAvailable(this._phoneOne, false);
    }
  }

  /**
   * Lab #196 · the host prompt (controller-core 0.16) is the #909 prompt, for any controller.
   * The lab shows it when the host's controller has been Unavailable for 10 s
   * (HOST_PROMPT_AFTER_UNAVAILABLE_MS), or when the host left while another player stays, and
   * ends it when the host's controller comes back, a press takes the role, or DONE. This keeps
   * the screen in step: a phone host's prompt is Player 1's phone panel with the phone's QR (as
   * in #909); any other controller's is the host prompt panel (host-prompt-ui).
   * While a press that took the role is still held, the prompt stays in force here (the join
   * screens seat nobody, the panel stays up) until it is let go (_pollHostPrompt).
   */
  _syncHostPrompt() {
    if (this._takingP1) return;   // our own move into P1: the result is read when it is done
    const mgr = this.controllerManager;
    const p = mgr.hostPrompt;
    let st = this._hostPrompt;
    if (p) {
      const slot = p.host && p.host.playerControllerSlots[0];
      const kind = slot ? (slotIsPhone(slot) ? 'phone' : 'controller') : this._lastHost.kind;
      const place = slot ? slot.id : this._lastHost.place;
      if (!st || st.taken) { st = this._hostPrompt = { kind, reason: p.reason, place, taken: null, pendingTake: null, previous: null }; this._hostPromptBackHeld = true; }
      st.kind = kind; st.reason = p.reason; st.place = place;
      if (kind === 'phone') { this.hostPromptUI.hide(); this.phonePad.showHostPrompt?.(p.reason); }
      else this.hostPromptUI.show(p.reason, this._hostPromptWords(p.reason, 'controller'), { low: this._rideActive() });
      this._syncHostOffers();
      return;
    }
    if (!st || st.taken || st.pendingTake) return;   // a press took it: the panel goes when it is let go
    this._hostPrompt = null;
    this.phonePad.endHostPrompt?.();
    this.hostPromptUI.hide();
    this._syncHostOffers();
  }

  /**
   * Lab #196 · the place a controller that takes the host moves into: Player 1's, when it is
   * free or its controller is gone (kept for it), or it is the host's; else null (Player 1 is
   * someone else's: the taker leads the game from its own place). The prompt's words follow.
   * @returns {'P1'|null}
   */
  _hostTargetPlace() {
    const mgr = this.controllerManager;
    const s = slotIn(mgr, 'P1');
    if (!s || !slotHasController(s)) return 'P1';
    const h = hostSlot(mgr);
    if (h && h.id === 'P1') return 'P1';
    if (slotIsPhone(s)) return this.phonePad && this.phonePad.connected ? null : 'P1';
    return slotControllerAvailable(s) ? null : 'P1';
  }

  /**
   * Lab #196 · the host prompt's words for its case: who the host was, the confirm glyph of the
   * controllers that could take it (A; ✕ on PlayStation), whether a phone controller is here
   * (its Become host button), where a taker goes (Player 1, or it leads from its own place),
   * and a Versus race (riders keep their bikes).
   * @param {'unavailable'|'left'} reason @param {'controller'|'phone'} device
   */
  _hostPromptWords(reason, device) {
    const mgr = this.controllerManager;
    const st = this._hostPrompt;
    const place = (st && st.place) || this._lastHost.place || 'P1';
    const mine = new Set(mgr.hostControllers());
    /** @type {string[]} */
    const families = [];
    let phones = false;
    for (const c of mgr.controllers()) {
      if (!c || !c.available || mine.has(c)) continue;
      if (c.kind === 'phone') phones = true;
      else families.push((c.identity && c.identity.glyphFamily) || 'generic');
    }
    const target = this._hostTargetPlace();
    const versusRace = !!(this.versusRigs && this.versusRigs.length && this._rideActive());
    // Lab #196 review · a co-op ride: Player 2's confirm plays as Player 1 and ends the ride (the
    // pause says the same); a spare controller's confirm rides on as Player 1.
    const t2 = this.mode === 'local' && this._rideActive() ? this._p2Taker() : null;
    if (t2 && target === 'P1' && device !== 'phone') {
      const spare = [];
      let otherPhones = false;
      for (const c of mgr.controllers()) {
        if (!c || !c.available || mine.has(c) || c === t2.controller) continue;
        if (c.kind === 'phone') { otherPhones = true; continue; }
        spare.push((c.identity && c.identity.glyphFamily) || 'generic');
      }
      const who = `Player ${placeNumber(place) || 1}`;
      const take = reason === 'left'
        ? `${who} left. Player 2: ${t2.act} to play as Player 1. The ride ends and you go back to the lobby.`
        : `${who}’s controller disconnected. Connect it again, or Player 2 ${t2.acts} to play as Player 1 (the ride ends and you go back to the lobby).`;
      const more = spare.length ? ` Or press ${confirmLabelFor(spare)} on a spare controller to ride on as Player 1.` : '';
      const ph = otherPhones ? ' Or tap Become host on a phone controller.' : '';
      return { title: reason === 'left' ? `🎮 ${who.toUpperCase()} LEFT` : '🎮 CONTROLLER DISCONNECTED',
        status: `${take}${more}${ph}` };
    }
    return hostPromptText({
      reason, device, who: `Player ${placeNumber(place) || 1}`,
      target: target ? `Player ${placeNumber(target) || 1}` : null,
      confirm: confirmLabelFor(families), phones, versusRace,
    });
  }

  /**
   * Lab #196 · is the controller's confirm button (A; ✕ on PlayStation) down right now? Only it
   * takes the host (owner): pedals, bumpers, sticks and other buttons never do.
   * @param {any} c
   */
  _confirmHeld(c) {
    const i = c && c.confirmButton;
    if (i == null || typeof c.frame !== 'function') return false;
    const gp = c.frame(navigator.getGamepads ? navigator.getGamepads() : []);
    return !!(gp && gp.buttons && gp.buttons[i] && gp.buttons[i].pressed);
  }

  /**
   * Lab #196 · while the host prompt shows, every phone controller that could take the host gets a
   * "Become host" button on its page (an additive pad message, {type:'host-offer'}); its tap
   * comes back as {type:'become-host'} (_phoneBecomeHost). Phone and TV match: the same take.
   */
  _syncHostOffers() {
    const mgr = this.controllerManager;
    const st = this._hostPrompt;
    const on = !!(mgr.hostPrompt && st && !st.taken && !st.pendingTake);
    const mine = new Set(on ? mgr.hostControllers() : []);
    const offer = (/** @type {any} */ room, /** @type {any} */ c, /** @type {any} */ entry) => {
      if (!room || typeof room.setHostOffer !== 'function') return;
      room.onBecomeHost = () => this._phoneBecomeHost(c, entry);
      room.setHostOffer(on && !!c && c.available && !mine.has(c));
    };
    if (this.phonePad) offer(this.phonePad, this._phoneOne, null);
    const pool = this.phonePool && this.phonePool.pool;
    if (pool && pool.entries) for (const e of pool.entries.values()) offer(e.host, e.controller, e);
  }

  /**
   * Lab #196 · a phone controller's "Become host": its player becomes the host (the lab binds a
   * free phone to a new player first), and Tandemonium moves it into Player 1 (_onHostChanged),
   * where Player 1's input follows that phone.
   * @param {any} c  the phone controller @param {any} entry  its PhoneEntry (null: Player 1's phone)
   */
  _phoneBecomeHost(c, entry) {
    const mgr = this.controllerManager;
    const st = this._hostPrompt;
    if (!c || !mgr.hostPrompt || !st || st.taken || st.pendingTake) return;
    this._hostPhoneEntry = entry || null;
    const p = mgr.takeHostWithController(c);
    console.log(`[host] ${c.name || 'a phone controller'} tapped Become host: ${p ? 'the host now' : 'no player for it'}`);
    this._syncHostOffers();
  }

  /**
   * Lab #196 · the host changed. A press during the host prompt made its controller's player
   * the host ('prompt'): Tandemonium's own rule (#909) moves that controller into Player 1
   * (_takePlayerOne), unless it is already there or it is a Versus rider racing (riders are
   * kept: the rider is the host from its own place).
   * @param {{host: any, previous: any, reason: string, controller?: any}} e
   */
  _onHostChanged({ reason, controller, previous }) {
    if (this._takingP1) return;
    const st = this._hostPrompt;
    if (reason !== 'prompt' || !st || st.taken || st.pendingTake || !controller) return;
    st.previous = previous || null;
    const slot = this.controllerManager.playerControllerSlotOf(controller);
    // Player 1 is someone else's (held by an Available controller): the taker leads from its place.
    if (slot && slot.id !== 'P1' && !this._versusRiding(slot.id) && this._hostTargetPlace() === 'P1') {
      // After the lab has finished this event (it is inside a bind or a frame).
      st.pendingTake = controller;
      queueMicrotask(() => {
        st.pendingTake = null;
        if (this._hostPrompt !== st) return;
        this._takePlayerOne(controller);
        if (!st.taken) this._syncHostPrompt();   // the move was refused: show what the lab says now
      });
      return;
    }
    // Already Player 1 (a fresh press bound P1 after Disconnect), or a Versus rider: no move.
    console.log(`[host] ${slot ? slot.id : 'a controller'} took the host from the prompt${slot && slot.id !== 'P1' ? ' (a Versus rider: stays in its place)' : ''}`);
    this._hostPhoneEntry = null;   // a riding phone leads from its own bike: nothing is routed
    st.taken = controller;
  }

  /**
   * #909 · lab #196: once a press took the host, the prompt's panel closes when that
   * controller's buttons are let go (so the press does not also act on the menu or the pause
   * menu underneath). Who takes the role is the lab's (core reads the presses: a fresh press on
   * any controller that is not a phone; the keyboard never takes it).
   * @param {any[]} pads
   */
  _pollHostPrompt(pads) {
    const st = this._hostPrompt;
    if (!st.taken) { this._pollHostPromptClose(pads); return; }
    const gp = st.taken.frame ? st.taken.frame(pads) : null;
    if (gp && (gp.buttons || []).some((b) => b && b.pressed)) return;
    this._hostPrompt = null;
    this.phonePad.endHostPrompt?.();
    this.phonePad.closePanel?.();
    this.hostPromptUI.hide();
    if (this.controllerManager.hostPrompt) this._syncHostPrompt();   // a new prompt meanwhile
  }

  /**
   * Lab #196 · a pad's back (B; ○ on PlayStation) or Start closes the "unavailable" prompt like
   * DONE (the phone panel's rule too). The "left" prompt has no DONE. What was held as it
   * showed is no press.
   * @param {any[]} pads
   */
  _pollHostPromptClose(pads) {
    const mgr = this.controllerManager;
    const p = mgr.hostPrompt;
    const st = this._hostPrompt;
    if (!p || p.reason !== 'unavailable' || !st) { this._hostPromptBackHeld = true; return; }
    let down = false;
    for (const c of mgr.controllers()) {
      if (!c || !c.available || c.kind === 'phone' || c.backButton == null || typeof c.frame !== 'function') continue;
      const gp = c.frame(pads);
      const b = gp && gp.buttons;
      if (b && ((b[c.backButton] && b[c.backButton].pressed) || (b[9] && b[9].pressed))) down = true;
    }
    if (down && !this._hostPromptBackHeld) {
      console.log('[host] a pad closed the host prompt (back / Start): DONE');
      if (st.kind === 'phone') this.phonePad.dismissPanel?.();
      else this.hostPromptUI.done();
    }
    this._hostPromptBackHeld = down;
  }

  /**
   * #909 · a controller takes Player 1 from the host's controller that went away (a phone, or
   * lab #196 any controller): the host's kept slot in P1 is unbound, the controller's own slot
   * (Player 2's, say) is unbound so the gap closes, and the controller is bound in place P1 and
   * is the host. A phone is then let go (its page says the game stopped using it; scanning
   * again joins it as the next player, #908).
   *
   * Owner, #909 review: ANY controller's press takes Player 1, a seated or riding Player 2's
   * too. Player 2's seat empties (in the lobby: the host step or the Versus screen), and a
   * co-op ride ends to the lobby the way END RIDE does (an abandoned ride: no score posts).
   * A Versus race keeps its riders: a rider's press does not move it up mid-race.
   * If the bind in P1 is refused, both slots are bound back where they were.
   * @param {any} c  the controller
   */
  _takePlayerOne(c) {
    const mgr = this.controllerManager;
    const st = this._hostPrompt;
    if (!st || st.taken || !c) return;
    const from = mgr.playerControllerSlotOf(c);
    const fromId = from ? from.id : null;
    const fromPlayer = from ? from.player : null;
    if (fromId === 'P1') return;
    if (fromId && this._versusRiding(fromId)) return;
    // #909 review · only an active co-op ride (counting down, riding or paused) ends; on the
    // victory, game-over and instructions screens the controller just moves up.
    // Lab #196 review · by place, so a phone Player 2 (its InputManager follows no place) counts.
    const coopRide = !!(fromId && this.inputP2 && this._placeOfInput(this.inputP2) === fromId && this._rideActive());
    // Our own binds: the bound-event and host listeners skip them.
    const onBind = (fn) => { const was = this._takingP1; this._takingP1 = true; try { return fn(); } finally { this._takingP1 = was; } };
    const { slot, restore } = moveControllerToPlace(mgr, c, 'P1', { how: 'press', onBind });
    // Refused: a phone is back in P1 at once; the controller goes back in its place when the
    // lab next allows it (the frame loop calls restore; the lobby seat it held never got up).
    if (restore) this._p1Restore = restore;
    console.log(`[host] a controller took Player 1 from the host's ${st.kind} that went away${fromId ? ` (moved up from ${fromId})` : ''}: ${slot ? 'bound in P1' : 'bind refused, slots restored' + (restore ? ' (its own on the next frame)' : '')}${slot && coopRide ? ', the co-op ride ends' : ''}`);
    if (!slot) {
      // Lab #196 review · the move was refused: the role is not left changed. The host is named
      // back and the prompt shows again for another try (the lab ended it when the role moved).
      const prev = st.previous;
      if (prev && prev !== mgr.host && mgr.players.includes(prev)) {
        onBind(() => mgr.setHost(prev));
        if (!mgr.hostPrompt) mgr.showHostPrompt(st.reason);
      }
      this._hostPhoneEntry = null;
      return;
    }
    // Lab #196 · a phone controller that tapped Become host: Player 1's input follows it now.
    const entry = this._hostPhoneEntry;
    this._hostPhoneEntry = null;
    if (entry && entry.controller === c && typeof entry.routeTo === 'function') entry.routeTo(this.input, 'Player 1');
    // The controller that took the role leads from Player 1 (the lab already made P1's new
    // player the host when it joined; this only makes sure).
    if (mgr.host !== slot.player) onBind(() => mgr.setHost(slot.player));
    // Lab #196 final check · the player it left behind has no controller now. Where the lab keeps
    // such players (the Versus screen) it would hold a team place: it goes.
    if (fromPlayer && fromPlayer !== slot.player && !fromPlayer.playerControllerSlots.length && mgr.players.includes(fromPlayer)) {
      onBind(() => mgr.removePlayer(fromPlayer, { reason: 'game', cooldown: false }));
    }
    // Whoever the lobby seated with the place it left gets up: that seat is empty now.
    if (fromId) this._emptySeatOf(fromId, c);
    st.taken = c;
    if (this.phonePad.status !== 'idle') this.phonePad.close();   // status 'idle': Player 1's phone goes, its prompt ends
    this._hostPrompt = st;   // keep waiting for the press to be let go before the panel closes
    // The co-op ride lost its Player 2 to Player 1's seat: it ends as END RIDE does (an open
    // Map Tourist ride gets its end screen first), back to the lobby. Its ride analytics close
    // with the generic 'lobby' reason (not END RIDE's 'lobby_button': no button was pressed).
    if (coopRide) setTimeout(() => {
      if (!this._rideActive()) return;
      if (this._touristEndOnLeave()) return;
      this._returnToLobby();
    }, 0);
  }

  /** Lab #196 · every local InputManager with a place besides Player 1's (the menus may read the host's). */
  _localInputs() {
    const lb = this.lobby;
    const out = [this.inputP2];
    if (lb) {
      out.push(lb._localP2InputManager);
      for (const p of lb._versusPlayers || []) out.push(p.input);
    }
    for (const rig of this.versusRigs || []) for (const m of rig.members || []) out.push(m.input);
    return out.filter((i) => i && i !== this.input);
  }

  /** #909 · a ride is on: counting down, riding, or paused mid-ride. */
  _rideActive() {
    return this.state === 'playing' || this.state === 'countdown';
  }

  /** #909 · the lobby seat (co-op Player 2, or a Versus seat) held with place `id` gets up. */
  _emptySeatOf(id, c = null) {
    const lb = this.lobby;
    if (!lb) return;
    // A phone seat follows no place: it is matched by its place, or (it has moved already) by
    // the controller that moved.
    const was = (im) => !!im && (this._placeOfInput(im) === id || (!!c && this._phoneControllerOf(im) === c));
    if (lb._localP2InputManager && was(lb._localP2InputManager)) lb._leaveLocalP2('moved up to Player 1');
    const p = (lb._versusPlayers || []).find((x) => (x.slotId === id || (!x.slotId && was(x.input))) && x.input !== lb.input);
    if (p) lb._versusUnseat(p);
  }

  /** #909 · does a Versus rider (racing now) hold the place `id`? */
  _versusRiding(id) {
    for (const rig of this.versusRigs || []) for (const m of rig.members || []) if ((m.slotId || this._placeOfInput(m.input)) === id) return true;
    return false;
  }

  /** Lab #196 review · the phone controller of a phone's own InputManager, or null. @param {any} input */
  _phoneControllerOf(input) {
    const e = input && input.phoneOnly && this.phonePool && this.phonePool.pool ? this.phonePool.pool.entryForInput(input) : null;
    return e ? e.controller : null;
  }

  /**
   * Lab #196 review · the place an InputManager rides with: its own place, or (a phone's own
   * InputManager follows no place) the place its phone controller is bound in.
   * @param {any} input
   */
  _placeOfInput(input) {
    if (!input) return null;
    if (input.slotId) return input.slotId;
    const e = input.phoneOnly && this.phonePool && this.phonePool.pool ? this.phonePool.pool.entryForInput(input) : null;
    return e ? e.placeId : null;
  }

  /** #908 · place P1 holds a controller that is not a phone (here, or kept while it is away). */
  _p1HasOtherController() {
    const slot = slotIn(this.controllerManager, 'P1');
    return !!slot && !slotIsPhone(slot);
  }

  /** A phone QR panel (Player 1's or the join panel, #562) is on top. */
  _phonePanelOpen() {
    return !!((this.phonePad && this.phonePad.panelOpen) || (this.phonePool && this.phonePool.panelOpen) || (this.hostPromptUI && this.hostPromptUI.panelOpen));
  }

  _onTimerExpired() {
    // Analytics: timeout ride event
    if (this.bike && this.raceManager) {
      const cpIdx = this.raceManager.passedCheckpoints.size;
      analytics.trackRideEvent('timeout', this.bike.distanceTraveled, {
        checkpoint_index: cpIdx,
        time_elapsed_ms: this.raceManager.getElapsedMs(),
        input_method: analytics.getInputMethod(),
      });
      analytics.flushRideEvents();
    }

    // DDA: timeout counts as a failure
    let helpNow = null;
    if (this.ddaManager && this.mode !== 'stoker') {
      let checkpointD = 0;
      if (this.raceManager && this.raceManager.passedCheckpoints.size > 0) {
        checkpointD = Math.max(...this.raceManager.passedCheckpoints);
      }
      this.ddaManager.recordFailure(checkpointD);
      // #403: the next attempt's tier, announced on the TOO SLOW screen.
      helpNow = this._helpOnFailure(checkpointD);
    }

    // Dismiss the countdown overlay immediately so "1" doesn't stick
    this.hud.hideTimer();

    // Show "TOO SLOW!" overlay, pause, then reset to last checkpoint
    const flash = document.getElementById('timeout-flash');
    flash.classList.remove('visible');
    void flash.offsetWidth; // force reflow to restart animations
    flash.classList.add('visible');
    this._playCrash(0.9);

    // Freeze gameplay during the pause
    this.state = 'gameover';

    // Pete 2026-11-07: TOO SLOW! and GAME OVER follow one rule: a failure stops on the
    // same sheet (RESTART, RESTART WITH ASSIST, the Royal Shortcut, END RIDE). The snail
    // gets a short beat first; there's no automatic retry any more.
    void helpNow;
    setTimeout(() => {
      flash.classList.remove('visible');
      if (this.state === 'gameover') this._showGameOver(false, { timeout: true });
    }, 1400);
  }

  _showCheckpointFlash() {
    // Animated text overlay
    const el = document.getElementById('checkpoint-flash');
    if (el) {
      el.classList.remove('animate');
      void el.offsetWidth; // force reflow to restart animation
      el.classList.add('animate');
    }
    // Track for recording compositor
    this._checkpointFlashTime = performance.now();
    // Rising chime using the shared Tandemonium motif (Re4)
    this._playChime(MOTIF.C5, 0.25);
    setTimeout(() => this._playChime(MOTIF.E5, 0.25), 100);
    setTimeout(() => this._playChime(MOTIF.G5, 0.35), 200);
  }

  // ============================================================
  // RESET / DISCONNECT / RETURN TO LOBBY
  // ============================================================

  _resetGame(fromRemote = false, fromBeginning = false) {
    this._closePause();   // #459: RESTART from the pause menu, or a partner's reset while paused
    // Slingshot: every reset is back into the slingshot, never to a checkpoint.
    if (this.isSlingshot) { this._resetToSling(); return; }
    // #641: PLAY AGAIN / NEXT LEVEL onto the Daily Ride is a new ride — refuse
    // it here, before the partner is told to reset, when the demo's are used.
    if (fromBeginning && !fromRemote && this._dailyCapReached()) { this._leaveForDailyCap(); return; }
    // M2: pay what the ride has done before the bike goes back (the ledger
    // makes a second payout of the same metres pay nothing).
    this._payoutAbandon();
    // Analytics: track reset/restart
    analytics.trackRideEvent('reset', this.bike ? this.bike.distanceTraveled : 0, {
      from_beginning: fromBeginning,
      checkpoint: this.raceManager ? this.raceManager.passedCheckpoints.size : 0,
    });

    // Resume from last checkpoint if the race was in progress (not finished/victory)
    let checkpointD = 0;
    if (!fromBeginning && this.raceManager &&
        !this.raceManager.finished && this.raceManager.passedCheckpoints.size > 0) {
      checkpointD = Math.max(...this.raceManager.passedCheckpoints);
    }

    // Stand knocked pylons back up and drop their wreckage, together — a
    // retry must face the same road as the attempt that killed you, and a
    // restored cone standing beside its own debris is worse than either.
    if (this.obstacleManager) this.obstacleManager.restoreKnocked();
    if (this.physicsFx) this.physicsFx.clear();

    // #801 · Map Tourist, standing up after a crash: where the bike is, and how far it has come
    const touristCrash = this._touristRoute && this.isTourist && this._quickCountdown && !fromBeginning
      ? { x: this.bike.position.x, z: this.bike.position.z, d: this.bike.distanceTraveled, h: this.bike.heading } : null;

    if (checkpointD > 0) {
      this.bike.resetToDistance(checkpointD);
    } else {
      this.bike.fullReset();
    }
    // Map Tourist: a crash stands the bike up a little way back; anything else is back to the start of
    // the ride (after the skip, that is another place on the globe).
    if (touristCrash) this._touristStandUp(touristCrash);
    else if (this._touristRoute && this.isTourist) this._startTouristLeg(true);

    // Refill the segment clock for whatever segment is about to be ridden.
    //
    // This used to be skipped when checkpointD was 0 — i.e. on every crash and
    // every timeout BEFORE the first checkpoint, which is exactly where a rider
    // who is struggling spends their time. The bike went back to the start line
    // and the clock did not, so a crash at 110 m with nine seconds left put you
    // on the start line with nine seconds to ride 125 m. The second crash was
    // unrecoverable by arithmetic, and the ride could not be finished at all.
    if (this.raceManager) {
      if (checkpointD > 0) this.raceManager.restartCount++;
      this.raceManager.resetSegmentTimer(checkpointD);
    }

    // B-3: splits are indexed by checkpoint, so a restart has to drop the ones
    // that are about to be ridden again. Without this the list keeps growing
    // and every later split is compared against the wrong checkpoint.
    if (this._rideSplits) {
      const passed = this.raceManager ? this.raceManager.passedCheckpoints.size : 0;
      this._rideSplits.length = Math.min(this._rideSplits.length, passed);
    }

    // DDA: apply invisible adjustments on restart
    if (this.ddaManager && this.mode !== 'stoker') {
      this.ddaManager.applyInvisibleAdjustments();
    }

    // Reset collectibles collected after this checkpoint
    if (this.collectibleManager && checkpointD > 0) {
      this.collectibleManager.resetToCheckpoint(checkpointD);
      if (this.raceManager) {
        this.raceManager.collectiblesCount = this.collectibleManager.collected;
      }
      this.hud.updateCollectibles(this.collectibleManager.collected, this.collectibleManager.getTotalItems());
    }
    // #512 · tokens past the checkpoint go back on the road too.
    if (this.tokenManager && checkpointD > 0) {
      this.tokenManager.resetToCheckpoint(checkpointD);
      this._syncTokenTally();
    }

    this.grassParticles.clear();
    if (this.gustVisual) this.gustVisual.clear();
    if (this.cobblesVisual) this.cobblesVisual.clear();
    if (this.bike) this.bike._roughness = 0;
    if (this.geeseManager) this.geeseManager.clear();
    this._stokerWasFallen = false;
    // Don't replay the captain's pre-reset (crashed) snapshots after the
    // countdown — see RemoteBikeState.flush().
    if (this.remoteBikeState) this.remoteBikeState.flush();
    this._remoteFinishStats = null;

    // Clear TOO SLOW overlay if stuck
    const flash = document.getElementById('timeout-flash');
    if (flash) flash.classList.remove('visible');
    this._stokerTimeoutShown = false;

    if (this.mode === 'solo') {
      this.pedalCtrl = new PedalController(this.input);
    } else if (this.sharedPedal) {
      this.sharedPedal = new SharedPedalController();
    }

    this.chaseCamera.initialized = false;

    // Recenter gyro to absorb any orientation drift from the previous game.
    // Without this, quaternion integration errors (especially over BT where
    // report timing is jittery) accumulate across games and cause a persistent
    // pull to one side. Full re-calibration (150 samples, ~1.5s) would
    // conflict with the 3s countdown — recenter is instant and the continuous
    // stillness calibration keeps the bias fresh in the background.
    if (this.input.gyroConnected) {
      this.input.recenterGyro();
    }
    // Local multiplayer: recenter P2's gyro too
    if (this.inputP2 && this.inputP2.gyroConnected) {
      this.inputP2.recenterGyro();
    }
    // Mobile tilt calibration (10 samples, ~167ms)
    if (this.input.motionEnabled) {
      this.input.startTiltCalibration();
    }

    // Refresh HUD so speed/distance reflect the reset state during countdown
    this.hud.update(this.bike, this.input, this.pedalCtrl || this.sharedPedal, 0);
    // Back into a ride — restore the quick menu the result overlays retired.
    this.quickMenu.setVisible(true);

    // Captain always broadcasts reset so stoker also resets.
    // Stoker receiving EVT_RESET calls _resetGame(fromRemote=true) which won't re-send.
    // B-2: the quick variant tells the stoker to use the 1.5 s countdown too, so
    // both riders are back on the road on the same beat.
    if (this.net && this.mode === 'captain') {
      this.net.sendEvent(this._quickCountdown ? EVT_RESET_QUICK : EVT_RESET);
    }

    if (checkpointD > 0) {
      this._resumeCountdown();
    } else {
      this._helpKeepRide = !fromBeginning;   // #403: same ride, same count
      this._sameRideNext = !fromBeginning && !(this.raceManager && this.raceManager.finished);   // M2
      this._startCountdown();
    }
  }

  _resumeCountdown() {
    this.state = 'countdown';
    // B-2: getting back on after a crash is a 1.5 s beat, not another full
    // three-count. A restart the player asked for keeps the 3 s version.
    // 1.2 s here + the 1.2 s the bike spends on its side = 2.4 s from impact to
    // riding, inside the 2.5 s the plan asks for. (The plan's own 1.5 s would
    // have summed to 2.7 s.)
    const quick = !!this._quickCountdown;
    this.countdownTimer = quick ? 1.2 : 3.0;
    this._countdownLen = this.countdownTimer;
    this.instructionsEl.classList.add('hidden');

    const statusEl = document.getElementById('status');
    statusEl.textContent = '';
    statusEl.style.fontSize = '';
    this._lastCountNum = quick ? 2 : 3;

    // Show animated countdown in flavor overlay (same as _startCountdown)
    const flavorNum = document.getElementById('countdown-flavor-num');
    if (flavorNum) {
      flavorNum.textContent = quick ? '2' : '3';
      flavorNum.className = (quick ? 'tick-2' : 'tick-3') + ' pop';
    }

    // Re-show the segment timer (hidden by _onTimerExpired / _showGameOver)
    if (this.raceManager) {
      this.hud.initTimer();
      this._showsSegmentTimer() && this.hud.updateTimer(this.raceManager.segmentTimeRemaining, this.raceManager.segmentTimeTotal, this.raceManager.timerHeld);
    }

    this._playBeep(400, 0.15);

    if (this.mode === 'captain' && this.net) {
      this.net.sendEvent(EVT_COUNTDOWN);
    }
  }

  // Debounce: arm a grace timer that surfaces the reconnecting UI only if the
  // drop hasn't self-healed by then. Brief partner phone-locks recover within
  // the window, so the captain never sees a freeze-flash for them (#320).
  _armReconnectGrace() {
    if (this._reconnecting) return;        // already shown
    if (this._reconnectGraceTimer) return; // already pending
    this._reconnectGraceTimer = setTimeout(() => {
      this._reconnectGraceTimer = null;
      this._showReconnecting();
    }, RECONNECT_GRACE_MS);
  }

  _showReconnecting() {
    this._reconnecting = true;
    document.getElementById('conn-badge').classList.add('reconnecting');
  }

  _hideReconnecting() {
    if (this._reconnectGraceTimer) {
      clearTimeout(this._reconnectGraceTimer);
      this._reconnectGraceTimer = null;
    }
    this._reconnecting = false;
    document.getElementById('conn-badge').classList.remove('reconnecting');
  }

  _showMotionFixOverlay() {
    const overlay = document.createElement('div');
    overlay.id = 'motion-fix-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;z-index:9999;';
    overlay.innerHTML =
      '<div style="background:#1a1a2e;border-radius:16px;padding:24px 28px;max-width:340px;text-align:center;color:#fff;font-family:inherit;">' +
        '<div style="font-size:1.3em;font-weight:bold;margin-bottom:12px;color:#ffaa00;">Tilt Sensor Not Detected</div>' +
        '<div style="font-size:0.95em;line-height:1.5;margin-bottom:16px;">' +
          'This game requires your phone\'s motion sensor to steer.<br><br>' +
          '<b>Try these fixes:</b><br>' +
          '1. Check browser settings &rarr; enable "Motion &amp; Orientation"<br>' +
          '2. Try <b>Safari</b> (iPhone) or <b>Chrome</b> (Android)<br>' +
          '3. Restart your browser and try again' +
        '</div>' +
        '<div style="display:flex;gap:12px;justify-content:center;">' +
          '<button id="btn-motion-retry" style="padding:10px 20px;border-radius:8px;border:none;background:#44ff66;color:#000;font-weight:bold;font-size:1em;cursor:pointer;">Try Again</button>' +
          '<button id="btn-motion-back" style="padding:10px 20px;border-radius:8px;border:none;background:#444;color:#fff;font-size:1em;cursor:pointer;">Back to Lobby</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);

    return new Promise((resolve) => {
      // Auto-detect if motion becomes available (user toggled setting in background)
      const pollIv = setInterval(() => {
        if (this.input.motionEnabled) {
          clearInterval(pollIv);
          overlay.remove();
          resolve('fixed');
        }
      }, 200);

      document.getElementById('btn-motion-retry').addEventListener('click', async () => {
        if (this.input.needsMotionPermission) {
          await this.input.requestMotionPermission();
        }
        // Wait up to 2s for sensor to respond
        await new Promise(r => {
          const iv = setInterval(() => { if (this.input.motionEnabled) { clearInterval(iv); r(); } }, 100);
          setTimeout(() => { clearInterval(iv); r(); }, 2000);
        });
        if (this.input.motionEnabled) {
          clearInterval(pollIv);
          overlay.remove();
          resolve('fixed');
        }
      });

      document.getElementById('btn-motion-back').addEventListener('click', () => {
        clearInterval(pollIv);
        overlay.remove();
        resolve('back');
      });
    });
  }

  _showDisconnect(reason) {
    this._closePause();   // #459: a notice over a paused ride replaces the menu
    this._sheetTone('danger');
    const overlay = document.getElementById('disconnect-overlay');
    const msg = document.getElementById('disconnect-msg');
    overlay.style.display = 'flex';
    msg.textContent = reason || 'Partner disconnected';
    this._setSheetHeading('disconnect-sheet', msg.textContent);
    for (const id of ['disconnect-sub', 'btn-drop-resume', 'btn-ride-alone']) document.getElementById(id).hidden = true;
    const retry = document.getElementById('btn-try-reconnect');
    retry.hidden = !this.net;

    // Register buttons for gamepad navigation (#459: the sheet's row, in order)
    focusResult(this._overlayFocus, document.getElementById('disconnect-sheet'));
  }

  /** The kit sheet's heading, mirrored from the game's text (#459 result shell). */
  _setSheetHeading(id, text) {
    const sh = /** @type {any} */ (document.getElementById(id));
    if (sh) sh.heading = text;
  }

  // ============================================================
  // DISCONNECT PAUSE (2026-10-23)
  // A controller or the online partner drops mid-ride: the ride pauses
  // (physics and the race clock stop) until they come back. After
  // DROP_TAKEOVER_MS the player still here can ride on alone; in co-op that
  // means the remaining rider takes over the bike as a solo ride.
  // ============================================================

  /** Who has dropped out of the ride right now, or null. */
  _dropWho() {
    const p1Pad = this.input.gamepadConnected && !this.input._phoneMenu;
    if (p1Pad) { this._p1PadSeen = true; this._p1PadWaived = false; }
    if (this.mode === 'local' && this._localP2Type === 'gamepad' && this.inputP2 && !this.inputP2.gamepadConnected) return 'p2';
    if ((this.mode === 'solo' || this.mode === 'local') && this._p1PadSeen && !p1Pad && !this._p1PadWaived) return 'p1';
    if ((this.mode === 'captain' || this.mode === 'stoker') && (this._reconnecting || this._netLost)) return 'partner';
    return null;
  }

  /**
   * Run once per playing frame (not versus, which has its own freeze).
   * @returns {boolean} true while the ride is paused (skip the mode update)
   */
  _tickDropPause() {
    let who = this._dropWho();
    // Pads must stay gone a moment (a BT blip shouldn't flash the pause).
    if (who && who !== 'partner' && (!this._drop || this._drop.who !== who)) {
      const now = performance.now();
      if (!this._dropCandidate || this._dropCandidate.who !== who) this._dropCandidate = { who, since: now };
      if (now - this._dropCandidate.since < DROP_DEBOUNCE_MS) who = this._drop ? this._drop.who : null;
    } else if (!who) {
      this._dropCandidate = null;
    }
    if (who && (!this._drop || this._drop.who !== who)) this._startDropPause(who);
    else if (!who && this._drop) this._endDropPause();
    // #459: the pause menu freezes the ride through this same path.
    if (!this._drop && !this._pause && !this._partnerPaused) return false;

    const d = this._drop;
    if (d && d.canTakeover && !d.takeoverReady) {
      const left = Math.max(0, Math.ceil((DROP_TAKEOVER_MS - (performance.now() - d.since)) / 1000));
      if (left === 0) { d.takeoverReady = true; this._renderDropOverlay(); }
    }
    // #694 G: the wait counts up (5 s steps) and the take-over counts down; redraw on change.
    if (d) {
      const sub = document.getElementById('disconnect-sub');
      const text = this._dropSubText(d);
      if (sub && sub.textContent !== text) sub.textContent = text;
    }
    this.input.consumeTaps();
    if (this.inputP2) this.inputP2.consumeTaps();
    this._pollOverlayGamepad();
    this._renderStatic();
    return true;
  }

  _startDropPause(who) {
    const local = this.mode === 'local';
    const d = {
      who, since: performance.now(), takeoverReady: false, shownLeft: null,
      canResume: who === 'p1',
      // Riding on alone needs someone left to ride: not a solo player, and
      // not mid-tutorial (it's scripted for its own seat).
      canTakeover: (who === 'p2' || who === 'partner' || (who === 'p1' && local)) && !this._tutorialActive,
      title: '', waitText: '', takeoverWho: '', takeoverVerb: '', takeoverLabel: '',
    };
    if (who === 'p1' && !local) {
      d.title = 'Your controller disconnected';
      d.waitText = 'Reconnect it to keep riding, or resume without it.';
    } else if (who === 'p1') {
      d.title = "Player 1's controller disconnected";
      d.waitText = 'Reconnect it to keep riding together.';
      d.takeoverWho = 'Player 2'; d.takeoverVerb = 'take over'; d.takeoverLabel = 'Player 2: take over';
      // Lab #196 review · ONE path: with Player 2 on a controller the host prompt is the take-over
      // (Player 2's confirm moves it into Player 1 and the ride ends to the lobby), so the pause
      // offers no separate "Player 2: take over". Player 2 on the keyboard: the old button.
      if (this._p2Taker()) { d.pressToTake = true; d.canTakeover = false; }   // a pad or a phone controller
    } else if (who === 'p2') {
      d.title = "Player 2's controller disconnected";
      d.waitText = 'Reconnect it to keep riding together.';
      d.takeoverWho = 'Player 1'; d.takeoverVerb = 'ride on alone'; d.takeoverLabel = 'Ride on alone';
    } else {
      // #694 G: the partner by name (else "your Captain" / "your Stoker"), and how long it's been.
      const partner = { name: this._partnerDisplayName(), role: this.mode === 'stoker' ? 'captain' : 'stoker' };
      d.title = ROOM_WAIT_COPY.dropTitle(partner);
      d.countUp = true;
      if (this.mode === 'stoker') { d.takeoverWho = 'You'; d.takeoverVerb = 'take over the bike'; d.takeoverLabel = 'Take over the bike'; }
      else { d.takeoverWho = 'You'; d.takeoverVerb = 'ride on alone'; d.takeoverLabel = 'Ride on alone'; }
    }
    this._drop = d;
    this._sheetTone('danger');
    if (this.mode === 'local') { this._localP2Disconnected = who === 'p2'; }
    this._closePause();     // #459: the drop takes over from the pause menu
    this._freezeClock(true);
    // Either local player may press the buttons (P1's pad may be the one gone).
    this._overlayFocus.input = this._dropFocusInput();
    this._renderDropOverlay();
    try { analytics.trackEvent('ride_drop_pause', { who, mode: this.mode }); } catch (e) {}
  }

  _renderDropOverlay() {
    const d = this._drop;
    if (!d) return;
    document.getElementById('disconnect-overlay').style.display = 'flex';
    document.getElementById('disconnect-msg').textContent = d.title;
    this._setSheetHeading('disconnect-sheet', d.title);
    const sub = document.getElementById('disconnect-sub');
    sub.hidden = false;
    sub.textContent = this._dropSubText(d);
    const resume = document.getElementById('btn-drop-resume');
    const alone = document.getElementById('btn-ride-alone');
    const retry = document.getElementById('btn-try-reconnect');
    resume.hidden = !d.canResume;
    alone.hidden = !(d.canTakeover && d.takeoverReady);
    alone.textContent = d.takeoverLabel || 'Ride on alone';
    retry.hidden = !(d.who === 'partner' && this._netLost && this.net);
    focusResult(this._overlayFocus, document.getElementById('disconnect-sheet'));   // #459: DOM order, the first accent focused
  }

  /** The partner's name as the room knows it (signed-in name / Steam persona), or null. */
  _partnerDisplayName() {
    const n = this.lobby && this.lobby._roomPartnerName;
    return n && n !== 'LEFT' && n !== 'Partner' ? n : null;
  }

  /** The disconnect pause's second line: the wait (counting up for a partner) + the take-over countdown. */
  _dropSubText(d) {
    const wait = d.countUp ? ROOM_WAIT_COPY.dropWait(fmtClock(performance.now() - d.since)) : d.waitText;
    // Lab #196 (owner + review): in local co-op Player 2 takes over with the confirm button (A; ✕
    // on PlayStation) once the host prompt shows: it plays as Player 1 and the ride ends to the
    // lobby. The line says so, with Player 2's glyph (the card says the same).
    if (d.pressToTake) {
      const t2 = this._p2Taker();
      const act = t2 ? t2.act : `press ${confirmLabelFor([])}`;
      const can = t2 ? t2.can : act;
      const mgr = this.controllerManager;
      const since = mgr.hostControllerUnavailableSince;
      if (mgr.hostPrompt && !(this._hostPrompt && this._hostPrompt.taken)) return `${wait} Player 2: ${act} to play as Player 1. The ride ends and you go back to the lobby.`;
      const el = since != null ? performance.now() - since : performance.now() - d.since;
      if (el < mgr.hostPromptAfterUnavailableMs && mgr.hostTakerConnected()) {
        const left = Math.max(1, Math.ceil((mgr.hostPromptAfterUnavailableMs - el) / 1000));
        return `${wait} In ${left}s, Player 2 can ${can} to play as Player 1 (the ride ends and you go back to the lobby).`;
      }
      return wait;   // DONE closed the prompt: reconnect, or Return to Lobby
    }
    if (!d.canTakeover) return wait;
    if (d.takeoverReady) return wait;
    const left = Math.max(1, Math.ceil((DROP_TAKEOVER_MS - (performance.now() - d.since)) / 1000));
    return `${wait} ${d.takeoverWho} can ${d.takeoverVerb} in ${left}s.`;
  }

  /**
   * Lab #196 · how co-op Player 2 takes over in the host prompt: its pad's confirm button (A; ✕
   * on PlayStation), or its phone controller's Become host. Null: Player 2 has no controller
   * (the keyboard), so the pause keeps its own take-over button.
   * @returns {{ controller: any, phone: boolean, act: string, acts: string, can: string }|null}
   */
  _p2Taker() {
    const im = this.inputP2;
    if (!im) return null;
    const slot = im._slot;
    if (slotHasController(slot) && !slotIsPhone(slot) && slot.controller.available) {
      const c = slot.controller;
      const g = confirmLabelFor(c && c.identity && c.identity.glyphFamily ? [c.identity.glyphFamily] : []);
      return { controller: c, phone: false, act: `press ${g}`, acts: `presses ${g}`, can: `press ${g}` };
    }
    const e = im.phoneOnly && this.phonePool && this.phonePool.pool ? this.phonePool.pool.entryForInput(im) : null;
    if (e && e.controller && e.controller.available) return { controller: e.controller, phone: true, act: 'tap Become host on your phone', acts: 'taps Become host on their phone', can: 'tap Become host on their phone' };
    return null;
  }

  _endDropPause() {
    this._drop = null;
    this._waitingForCaptain = false;   // a waiting sheet the pause covered is gone with it
    this._lastCaptainAt = performance.now();
    this._dropCandidate = null;
    this._localP2Disconnected = false;
    document.getElementById('disconnect-overlay').style.display = 'none';
    this._clearOverlayButtons();
    this._freezeClock(false);
    this._overlayFocus.input = this.menuInput;
    if (this._partnerPaused) this._showPartnerPause();   // the partner is still paused
    this._overlayFocus.reprime();
    // A button held to resume isn't a pedal stroke.
    this.input.consumeTaps();
    if (this.inputP2) this.inputP2.consumeTaps();
  }

  /** A focus input that reads whichever local pad is still connected. */
  _dropFocusInput() {
    const inputs = [this.input, this.inputP2].filter(Boolean);
    const pick = () => inputs.find((i) => i.gamepadConnected) || this.input;
    return {
      get gamepadConnected() { return inputs.some((i) => i.gamepadConnected); },
      getGamepadState: () => pick().getGamepadState(),
      get _gpSwapAB() { return pick()._gpSwapAB; },
    };
  }

  /**
   * The disconnect pause's "ride on alone" / "take over": the rest of the
   * ride is a solo ride for whoever is still here.
   */
  _rideOnAlone() {
    const d = this._drop;
    if (!d || !d.canTakeover || !d.takeoverReady) return;
    const from = this.mode;
    if (from === 'local') {
      if (d.who === 'p1') {
        // Player 2 takes over the captain's seat. P1's input comes back at
        // the lobby (_returnToLobby).
        this._takeoverSaved = { input: this.input, balanceCtrl: this.balanceCtrl };
        this.input = this.inputP2;
        this.balanceCtrl = this.balanceCtrlP2 || new BalanceController(this.input);
      }
      this.input.keyboardActive = true;   // local co-op may have parked it
      this.inputP2 = null;
      this.balanceCtrlP2 = null;
      this._localP2Type = null;
      this._localP2Disconnected = false;
      document.body.classList.remove('mode-local');
    }
    if (this.net) {
      this.net.destroy();
      this.net = null;
      document.getElementById('conn-badge').style.display = 'none';
    }
    this._hideReconnecting();
    this._netLost = false;
    this.mode = 'solo';
    this.sharedPedal = null;
    this.remoteBikeState = null;
    this.remoteLean = 0;
    this._remoteLastFoot = null;
    this._remoteLastTapTime = 0;
    this._stokerWasFallen = false;
    this._p1PadSeen = false;
    this._p1PadWaived = false;
    this.pedalCtrl = new PedalController(this.input);
    this.hud.setSeat('captain', false);
    setHapticSources([this.input]);
    try { analytics.trackEvent('ride_takeover', { from, who: d.who }); } catch (e) {}
    this._endDropPause();
  }

  _showGameOver(fromRemote = false, opts = {}) {
    this._closePause();   // #459: a partner's crash arrives while this side is paused
    this.state = 'gameover';
    this.hud.hideTimer();
    // The quick menu sits above the result overlays, so retire it with the ride.
    this.quickMenu.setVisible(false);
    // #403: a timeout can end on this screen too (it was already counted).
    if (this.raceManager && !opts.timeout) this.raceManager.crashCount++;
    if (!opts.timeout) hapticCrash();
    const tooSlow = document.getElementById('timeout-flash');
    if (tooSlow) tooSlow.classList.remove('visible');
    const title = document.getElementById('gameover-title');
    if (title) title.textContent = opts.timeout ? 'TOO SLOW!' : 'GAME OVER';
    { const sh = /** @type {any} */ (document.getElementById('gameover-sheet')); if (sh) sh.heading = opts.timeout ? 'Too slow!' : 'Game over'; }   // #428 kit sheet
    { const r = document.getElementById('gameover-reason'); if (r) r.textContent = opts.timeout ? '\u{1F40C} The clock ran out on this stretch' : '\u{1F4A5} Too many crashes on this stretch'; }
    { const u = document.getElementById('gameover-unlocked'); if (u) { u.replaceChildren(); u.hidden = true; u.classList.remove('icons-only'); } }

    // Crash analytics already recorded at impact time in _recordCrash()
    this._lastCrashCause = null;

    // DDA: record failure at current checkpoint
    let checkpointD = 0;
    if (this.raceManager && this.raceManager.passedCheckpoints.size > 0) {
      checkpointD = Math.max(...this.raceManager.passedCheckpoints);
    }
    if (this.ddaManager && this.mode !== 'stoker') {
      if (!opts.timeout) {
        this.ddaManager.recordFailure(checkpointD);
        this._helpOnFailure(checkpointD);   // #403: the next attempt's tier, announced here
        // #716 Did It Myself: three crashes at a checkpoint; finishing with no helping hand or
        // Royal Shortcut earns it.
        this.achievements.ride.stuck = true;
      }
      const ddaResult = this.ddaManager.evaluate(checkpointD);

      // Show skip button if DDA recommends it
      const skipBtn = document.getElementById('btn-skip-checkpoint');
      if (skipBtn) {
        skipBtn.style.display = ddaResult.offerSkip ? '' : 'none';
        if (ddaResult.offerSkip) this.ddaManager.markSkipOffered();
      }

    }

    // Clear HUD status text so "CRASHED! Resetting..." doesn't bleed through
    document.getElementById('status').textContent = '';
    document.getElementById('gameover-overlay').style.display = 'flex';

    // Show clip button only when recording is active
    const clipBtn = document.getElementById('btn-gameover-clip');
    if (clipBtn) {
      clipBtn.style.display = (this.recorder && this.recorder.buffering) ? '' : 'none';
    }

    // Show "Return to Room" in multiplayer
    const roomBtn = document.getElementById('btn-gameover-room');
    if (roomBtn) roomBtn.style.display = this.net ? '' : 'none';

    // Adjust lobby button text for solo vs multiplayer
    const lobbyBtn = document.getElementById('btn-gameover-lobby');
    if (lobbyBtn) lobbyBtn.textContent = this.net ? 'END RIDE TOGETHER' : 'END RIDE';

    const skipBtn = document.getElementById('btn-skip-checkpoint');
    // B-5: wishlist + send-a-link, after the ride buttons.
    this._updateCtaButtons('gameover');
    // #400 D4: a crashed ride still pays for its distance.
    this._showRideCoins('gameover', 'crash');
    this._markSheetScroll('gameover-sheet');   // #512
    // #459 item 15: the sheet's action row in its own order; focus starts on
    // RESTART (the primary — #458 item 10), never on SAVE CLIP.
    const btns = focusResult(this._overlayFocus, document.getElementById('gameover-sheet'), { primary: document.getElementById('btn-restart') });
    this._celebrateNewBikes('gameover');   // #736

    // Input cooldown: on mobile, pedal taps and button taps share the same
    // touch area. On desktop/TV, pedal inputs are separate from selection.
    if (isMobile) {
      this._overlayCooldownUntil = performance.now() + 3000;
      btns.forEach(b => b.style.pointerEvents = 'none');
      setTimeout(() => btns.forEach(b => b.style.pointerEvents = ''), 3000);
    }

    if (!fromRemote && this.net && this.net.connected) {
      // Terminal event — retry a few times so a transient drop doesn't
      // leave the stoker stuck on a "playing" screen.
      this.net.sendEventReliable(EVT_GAMEOVER);
    }
  }

  /**
   * #736 · "New bike!" over the end-of-ride screen, once the finish's own unlocks are in. Ride it now
   * plays the road again on the new bike (solo and couch rides; an online or versus ride just shows it).
   * @param {'victory'|'gameover'} screen
   */
  _celebrateNewBikes(screen) {
    clearTimeout(this._bikeCelebTimer);
    this._bikeCelebTimer = setTimeout(() => {
      if (this.state !== screen || !this.lobby || !this.lobby.checkNewBikes) return;
      this._showBikeGoal(screen);
      const canRide = (this.mode === 'solo' || this.mode === 'local') && !this.net && !this.isTourist && !this.isSlingshot;
      const shown = this.lobby.checkNewBikes({
        focus: this._overlayFocus,
        onRide: canRide ? (key) => this._rideNewBike(key, screen) : null,
      });
      if (!shown) this._showWaiting({ once: true });   // the demo, from DEMO_NUDGE_AT: once by itself
    }, 1400);
  }

  /** #736 · "Next bike: 12 more achievements to Jungle Cruiser", last in the end screen's unlocked list. */
  _showBikeGoal(screen) {
    const list = document.getElementById(screen + '-unlocked');
    if (!list) return;
    list.querySelectorAll('.end-bike-goal').forEach((el) => el.remove());
    const goal = nextBikeGoal(this.achievements.getEarnedIds(), this._roomRules());
    if (!goal) return;
    const p = document.createElement('p');
    p.className = 'end-bike-goal';
    p.textContent = 'Next bike: ' + nextBikeGoalText(goal);
    list.appendChild(p);
    list.hidden = false;
  }

  /** #736 · Ride it now from an end screen: the new bike, the same road from the start. */
  _rideNewBike(key, screen) {
    if (this.state !== screen || !this.lobby.pickBike(key)) return;
    if (screen === 'victory') this._hideVictory(); else this._hideGameOver();
    this._applyBikeChoice();
    this._resetGame(false, true);
  }

  _hideGameOver() {
    this.lobby?.bikeCelebration?.close();   // #736
    document.getElementById('gameover-overlay').style.display = 'none';
    this._clearOverlayButtons();
  }

  /** Dismiss any stray full-screen overlays that sit above the lobby (z-index 60)
   *  and cancel pending timers that would re-show them. */
  _hideAllOverlays() {
    if (this._cancelInputChoice) this._cancelInputChoice();   // #165 · "How will you steer?"
    for (const id of ['stoker-cta-overlay', 'disconnect-overlay']) {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    }
    // Tutorial overlays
    const tutPrompt = document.getElementById('tutorial-prompt');
    if (tutPrompt) tutPrompt.classList.remove('visible');
    const tutCrash = document.getElementById('tutorial-crash');
    if (tutCrash) tutCrash.classList.remove('visible');
    const tutComplete = document.getElementById('tutorial-complete');
    if (tutComplete) tutComplete.classList.remove('visible');
    const tutArrow = document.getElementById('coaching-dodge-arrow');
    if (tutArrow) tutArrow.classList.remove('visible');
    const tutCollect = document.getElementById('coaching-collect-indicator');
    if (tutCollect) tutCollect.classList.remove('visible');
    const offRoadWarn = document.getElementById('coaching-offroad-warning');
    if (offRoadWarn) offRoadWarn.classList.remove('visible');
    const calibOverlay = document.getElementById('calib-flow-overlay');
    if (calibOverlay) calibOverlay.style.display = 'none';
    const tutSkip = document.getElementById('btn-tutorial-skip');
    if (tutSkip) tutSkip.classList.remove('visible');
    if (this._stokerCTATimer) { clearTimeout(this._stokerCTATimer); this._stokerCTATimer = null; }
    this._clearOverlayButtons();
  }


  /** Show Steam Wishlist CTA after riding together as unlicensed stoker. */
  _showStokerCTA() {
    if (window.steam) return; // Steam users already own the game
    const overlay = document.getElementById('stoker-cta-overlay');
    if (!overlay) return;
    overlay.style.display = 'flex';

    const contBtn = document.getElementById('btn-stoker-cta-continue');
    focusResult(this._overlayFocus, document.getElementById('stoker-cta-sheet'));   // #459
    if (contBtn) {
      contBtn.onclick = () => {
        overlay.style.display = 'none';
        this._clearOverlayButtons();
        this._hideVictory();
        if (this.net) {
          this._returnToRoom();
        } else {
          this._returnToLobby();
        }
      };
    }
  }

  /**
   * B-3 · the record block on the victory screen.
   *
   * Writes the run to the local store (that is the side effect; it belongs
   * here because the run is only "done" once the victory screen exists) and
   * returns the HTML for what it meant: a new best, or how far off, plus the
   * medal earned and the next one to chase.
   *
   * The stoker's screen shows the captain's authoritative numbers but does not
   * write a record from them — both sides riding the same bike would otherwise
   * each claim the same time as their own solo best.
   */
  _buildRecordHtml(summary, fromRemote) {
    const k = this._recordKey();
    if (!k || !summary || !summary.timeMs) return '';
    const level = this.lobby.selectedLevel;
    if (level && (level.isTutorial || level.timerEnabled === false)) return '';

    const store = this._recordStore || records.load();
    const previous = records.getBest(store, k);
    let result = { isNewBest: false, delta: previous ? summary.timeMs - previous.timeMs : null };

    // #403: a 🛟 run is recorded flagged; a skipped one is never a best.
    const help = this._helpFlags();
    if (!fromRemote) {
      result = records.recordRun(store, k, {
        timeMs: summary.timeMs,
        splits: this._rideSplits || [],
        collectibles: summary.collectibles,
        crashes: summary.crashes,
        helped: help.helped,
        skipped: help.skipped,
        // M3: the medal this run keeps (🛟 caps it at bronze) — the record keeps the best ever.
        medal: this._helpMedal(summary.timeMs, getMedals(level.id, this.lobby.selectedDifficulty))
      }, {
        medalOf: rec => records.capMedal(records.medalFor(rec.timeMs, getMedals(level.id, this.lobby.selectedDifficulty)), { helped: !!rec.helped })
      });
      records.save(store);
      this._recordStore = store;
    }

    const thresholds = getMedals(level.id, this.lobby.selectedDifficulty);
    const medal = this._helpMedal(summary.timeMs, thresholds);   // #403: 🛟 caps at bronze
    const next = (help.helped || help.skipped) ? null : records.nextMedal(medal);
    const lifebuoy = help.helped && !help.skipped ? records.HELPED_ICON + ' ' : '';

    let html = this._helpVictoryNote();
    if (help.skipped) {
      // No best and no medal line: the shortcut note above says why.
    } else if (result.replacedHelped) {
      html += '<div class="victory-stat victory-perfect">⭐ FIRST FINISH WITHOUT HELP ⭐</div>';
    } else if (result.isNewBest && previous) {
      html += '<div class="victory-stat victory-perfect">' + lifebuoy + '⭐ NEW BEST! ' +
        records.formatDelta(result.delta) + 's ⭐</div>';
    } else if (result.isNewBest) {
      html += '<div class="victory-stat victory-perfect">' + lifebuoy + '⭐ FIRST RIDE ON THIS ROAD ⭐</div>';
    } else if (previous) {
      html += '<div class="victory-stat">🏅 Best <strong>' + records.formatTime(previous.timeMs) +
        '</strong> · you ' + records.formatTime(summary.timeMs) +
        ' (' + records.formatDelta(result.delta) + ')</div>';
    }

    if (thresholds && !help.skipped) {
      const earned = medal ? lifebuoy + records.MEDAL_ICON[medal] + ' ' + medal.toUpperCase() : 'no medal yet';
      const chase = next ? ' · ' + records.MEDAL_ICON[next] + ' at ' + records.formatTime(thresholds[next]) : '';
      html += '<div class="victory-stat">' + earned + chase + '</div>';
    }

    // C-2 / #641 · the Daily Ride counts its own finishes, so the card can say
    // what you have done today and the share strip knows the first try. The
    // stoker's screen shows the captain's numbers but writes nothing from them
    // — except the pair result, which is genuinely both riders'.
    if (level.isDaily && level.key) {
      const store = browserStore();
      const dailyMode = this._dailyRunMode();
      // #512 · the daily habit bonus: was this the first Daily Ride finished
      // today, and how long is the streak once it is written? Read before the
      // record goes in, consumed by the payout (_payoutRide).
      const firstToday = !finishedToday(store, level.key);
      let recorded = false;
      if (!fromRemote && !help.skipped) {
        // #403: a 🛟 finish counts as finishing the road (streaks, Slingshot's
        // gate) but its time is not the day's best; a shortcut is neither.
        recordDailyFinish(store, level.key, {
          timeMs: summary.timeMs, helped: help.helped, skipped: help.skipped, rideNo: this._dailyRideNo
        });
        recorded = true;
      }
      if (recorded) this._dailyBonusInfo = { firstToday, streak: computeStreak(store, level.key).current };
      if (!fromRemote) html += this._dailyVictoryLine();
      if (dailyMode === 'pair' && this._partnerKey()) {
        recordPartner(store, level.key, this._partnerKey());
      }
      try {
        analytics.trackEvent('daily_finish', {
          key: level.key, mode: dailyMode, clean: this._dailyRideClean(), ride_no: this._dailyRideNo || 0,
          time_ms: summary.timeMs, safety: this.safetyMode, crashes: summary.crashes,
          geese_scattered: this.geeseManager ? this.geeseManager.getDisruptedCount() : 0   // #364
        });
      } catch {}
    }

    // #400 D4: the medal and NEW BEST pay coins (js/economy-mode.js · _payoutRide).
    // M3: NEW BEST pays only for a faster run (a first unaided finish slower
    // than a 🛟 best replaces it, but is not paid as a best).
    this._lastRecordOutcome = { medal, isNewBest: !!(result.isNewBest && previous && result.delta < 0) };

    try {
      analytics.trackEvent('run_recorded', {
        key: k, time_ms: summary.timeMs, new_best: result.isNewBest,
        delta_ms: result.delta, medal
      });
    } catch {}

    return html;
  }

  // ── #641 · the Daily Ride: every ride counts, the best clean time posts ──

  /**
   * Did this ride use no help at all? SAFETY or SPEED switched on at any
   * point, the DDA's silent tune, ASSIST, the helping hand or the Royal
   * Shortcut each make it a ride whose time stays off the board.
   */
  _dailyRideClean() {
    const help = this._helpFlags ? this._helpFlags() : { helped: false, skipped: false };
    return !this._rideAided && !help.helped && !help.skipped;
  }

  /** Per frame while riding: note any help the ride is using. */
  _noteRideAided() {
    if (this._rideAided) return;
    if (this.safetyMode || this.autoSpeed || (this.ddaManager && this.ddaManager._adjustmentsActive)) {
      this._rideAided = true;
    }
  }

  /**
   * The edition's gate for starting ANOTHER Daily Ride from this device:
   * {ok, left} or {ok:false, reason:'needs'|'cap'} (edition.dailyRideGate).
   */
  _dailyGate() {
    const level = this.lobby && this.lobby.selectedLevel;
    if (!level || !level.isDaily || !level.key) return { ok: true, left: null };
    // One gate for the lobby and the game (lobby._dailyGate reads the saved list).
    if (this.lobby._dailyGate) return this.lobby._dailyGate();
    const earned = this.achievements ? withGrandmaFinished(this.achievements.getEarnedIds(), this.achievements.getStats()) : [];   // #819
    return dailyRideGate(this._roomRules(), ridesStarted(browserStore(), level.key), earned);
  }

  /**
   * Would the countdown about to run start a NEW Daily Ride the demo has no
   * rides left for? A retry of segment 1 is the same ride, and the stoker
   * never decides (the captain's side counts).
   */
  _dailyRideBlocked() {
    if (this._sameRideNext && this._rideRef) return false;
    return this._dailyCapReached();
  }

  /** Are the demo's Daily Rides for today used up (captain / solo / local side)? */
  _dailyCapReached() {
    const level = this.lobby && this.lobby.selectedLevel;
    if (!level || !level.isDaily || this.mode === 'stoker' || this.mode === 'versus') return false;
    const gate = this._dailyGate();
    return !gate.ok && gate.reason === 'cap';
  }

  /** Out of Daily Rides: back to the room (a room stays together) or the lobby, and say why. */
  _leaveForDailyCap() {
    this._hideVictory();
    this._hideGameOver();
    if (this.net && this.net.connected) this._returnToRoom();
    else this._returnToLobby();
    this._showDailyCapNotice();
  }

  /** The Daily Ride's line on the victory sheet: rides left (demo) and whether the time posts. */
  _dailyVictoryLine() {
    const bits = [];
    const cap = this._roomRules().dailyRideCap;
    if (cap != null && this._dailyRideNo) {
      bits.push('📅 Daily Ride ' + Math.min(this._dailyRideNo, cap) + ' of ' + cap + ' today');
    }
    if (!this._dailyRideClean()) bits.push('🛟 Help used, so this time stays off the board');
    return bits.length ? '<div class="victory-stat">' + bits.join(' · ') + '</div>' : '';
  }

  _showDailyCapNotice() {
    try {
      showInfoToast('📅', 'That’s today’s three Daily Rides',
        'A new road arrives at 09:00 UTC. The full game rides it as often as you like.');
    } catch {}
  }

  // ============================================================
  // E-6 / E-7 · RIDE THE DISTANCE BETWEEN YOU
  // ============================================================
  //
  // Two addresses, a real distance, and a destination to reach. Everything
  // else in this game is a made-up road; this is the one mode that is about
  // something the two players already feel, which is why the plan calls it the
  // post-launch headline.
  //
  // The maths is in js/tourist-route.js (pure, tested). Here: start the ride,
  // keep the distance on screen, and end it when they arrive.

  /**
   * E-6 · the lobby handed over a planned route. Solo, or (#400) couch co-op
   * when `local` carries P2's input: one screen, one tiles world, then the
   * ordinary local co-op setup.
   */
  async _onTouristReady({ plan, local = null }) {
    if (!plan) return;
    if (local) {
      await this._prepareTouristRide(plan);
      this._onLocalReady(local);
      return;
    }
    this.mode = 'solo';
    this.hud.setSeat('captain', false);
    this._lobbyBtn.textContent = 'LOBBY';
    await this._prepareTouristRide(plan);

    this.state = 'instructions';
    this._updateInstructionsText();
    this.instructionsEl.classList.remove('hidden');
    this._setupStartHandler();
  }

  /**
   * #400 · co-op Tourist (online). Both sides load the tiles world for the
   * captain's route, then meet at a ready barrier: each sends TOURIST_READY
   * and waits for the other's. Only when both are up does the ride reach its
   * instructions screen; a failure on either side or no answer within
   * TOURIST_READY_TIMEOUT_MS sends the pair back to the room with a message.
   * "Ready" means the tiles renderer is built for the route with a Maps key;
   * tiles then stream in during the ride as they do solo.
   */
  /** #623 · the partner left the ride on purpose: freeze, say so, offer the lobby. */
  _endedByPartner() {
    if (this._drop) this._endDropPause();
    this._hideReconnecting();
    this._hideGameOver();
    this._hideVictory();
    this._clearStokerTimeout();
    this._waitingForCaptain = false;
    this._netLost = false;
    // The session is over: nothing reconnects, nothing is sent.
    const net = this.net;
    this.net = null;
    if (this.lobby.net === net) this.lobby.net = null;
    if (net) { try { net.destroy(); } catch (e) { /* gone */ } }
    this.state = 'gameover';   // pause the ride under the sheet
    this._showDisconnect(PARTNER_LEFT_REASON);
    document.getElementById('btn-try-reconnect').hidden = true;
  }

  /** Stoker: a message from the captain arrived — note when, and lift a "Waiting for the captain…" sheet. */
  _heardFromCaptain() {
    this._lastCaptainAt = performance.now();
    if (!this._waitingForCaptain) return;
    this._waitingForCaptain = false;
    const overlay = document.getElementById('disconnect-overlay');
    if (overlay && !this._drop) { overlay.style.display = 'none'; this._clearOverlayButtons(); }
  }

  /** PR #397 M1 · stoker: the captain passed a checkpoint / finished — drop TOO SLOW. */
  _clearStokerTimeout() {
    if (!this._stokerTimeoutShown) return;
    this._stokerTimeoutShown = false;
    const flash = document.getElementById('timeout-flash');
    if (flash) flash.classList.remove('visible');
  }

  /**
   * PR #397 m15 · back from a connection blip while a co-op Tourist barrier is
   * pending: profile messages sent meanwhile were dropped, so resend them. The
   * captain resends the plan and the flagged start (a stoker still in the room because they were lost joins now; one already in the game ignores both),
   * and either side resends its touristReady if it had sent one.
   */
  _resendTouristBarrier() {
    const p = this._touristBarrierPending;
    if (!p || p.id !== this._touristBarrierId || !this.net || !this.net.connected) return;
    // Kept past this side's own barrier (the partner may still be waiting on
    // our ready) until the ride starts or the pair leaves (the id moves on).
    if (this.state === 'playing' || this.state === 'countdown') return;
    if (this.mode === 'captain' && p.plan && p.plan.from) {
      this.net.sendProfile(RoomProtocol.touristPlan(p.plan.from, p.plan.explore ? null : p.plan.to, p.plan.anchor, { kind: p.plan.kind, title: p.plan.title, style: p.plan.style, city: p.plan.city }));
      this.net.sendProfile(RoomProtocol.startRide(this.lobby._placementSalt || 0, null, true));
    }
    if (p.readySent) this.net.sendProfile(RoomProtocol.touristReady(true));
  }

  async _startCoopTourist(plan) {
    const id = this._touristBarrierId = (this._touristBarrierId || 0) + 1;
    const isCurrent = () => id === this._touristBarrierId && !!this.net;
    const timeoutMs = this._touristReadyTimeoutMs ?? TOURIST_READY_TIMEOUT_MS;
    const statusEl = document.getElementById('status');
    if (statusEl) statusEl.textContent = 'Loading the streets for you both…';

    let timer = null;
    const deadline = new Promise(r => { timer = setTimeout(() => r('timeout'), timeoutMs); });
    const partner = new Promise(r => {
      if (this._partnerTouristReady !== null) { r(this._partnerTouristReady); return; }
      this._onPartnerTouristReady = () => r(this._partnerTouristReady);
    });
    // A route this side could not rebuild, or a build with Tourist switched
    // off (no Maps key / the demo), cannot load — it fails the barrier at once.
    // #824 · each device pays its own session: a rider who is out of them says so before the ride starts
    const limited = !this.lobby.touristSessionGate().allowed;
    if (limited) { try { analytics.trackEvent('tourist_limit_hit', { kind: 'sessions' }); } catch {} }
    const canLoad = !limited && !!plan.route && this.lobby.roomRules().tourist && (!!getMapsApiKey() || plan.style === 'illustrated');   // #666: the host's edition (#913: an illustrated ride needs no key)
    // PR #397 m15: a partner that fails while this side is still loading ends
    // the wait at once, rather than after this side's own load settles.
    const partnerFailed = partner.then(v => (v === true ? new Promise(() => {}) : 'partner'));
    const pending = this._touristBarrierPending = { id, plan, readySent: false };
    const mine = canLoad
      ? Promise.race([this._prepareTouristRide(plan, isCurrent), deadline, partnerFailed])
      : Promise.resolve(false);
    const ok = await mine;
    if (!isCurrent()) { clearTimeout(timer); this._onPartnerTouristReady = null; return; }
    if (ok === true && this.net.connected) this.net.sendProfile(RoomProtocol.touristReady(true));
    pending.readySent = ok === true;   // resent from onConnected if it was dropped
    let theirs = ok === true ? await Promise.race([partner, deadline]) : false;
    // The partner's ready can be taken back: a captain that timed out sends
    // touristReady(false) after its true. When that lands while this side is
    // still loading, `partner` has already settled on the true (a promise
    // settles once) and its EVT_RETURN_ROOM is ignored here (still 'lobby'),
    // so read the latest word, or this side would sit on instructions alone.
    if (theirs === true && this._partnerTouristReady === false) theirs = false;
    clearTimeout(timer);
    this._onPartnerTouristReady = null;
    if (!isCurrent()) return;

    if (ok !== true || theirs !== true) {
      if (this._touristBarrierPending === pending) this._touristBarrierPending = null;
      const why = limited ? 'You have used today’s map sessions. More tomorrow.'
        : this._partnerTouristReason === 'limit' ? 'Your partner has used today’s map sessions. More tomorrow.'
        : ok === 'partner' ? 'The streets didn’t load for both of you.'
        : ok !== true
        ? (ok === 'timeout' ? 'The streets took too long to load here.' : 'The streets could not load on this device.')
        : (theirs === 'timeout' ? 'Your partner’s streets took too long to load.' : 'The streets didn’t load for both of you.');
      try { analytics.trackEvent('tourist_coop_abort', { mine: String(ok), theirs: String(theirs) }); } catch {}
      // Tell the partner first (so they show the reason, not just a room).
      if (this.net.connected) {
        this.net.sendProfile(RoomProtocol.touristReady(false, limited ? 'limit' : undefined));
        // A partner that already got our ready may be past its barrier, on
        // the instructions screen: bring it back to the room too. (A partner
        // still waiting gives up on its own from the message above.)
        // PR #397 M1: ALWAYS — a partner that never answered (an old build)
        // would otherwise sit on its instructions screen.
        this.net.sendEvent(EVT_RETURN_ROOM);
      }
      if (statusEl) statusEl.textContent = '';
      this._returnToRoom();
      // A load that failed BEFORE the world swapped leaves nothing for
      // _restoreProceduralWorld to undo: clear the tourist state here too.
      this._restoreProceduralWorld(true);
      this.isTourist = false;
      this._touristRoute = null;
      this._touristOdo = null;
      this._hideTouristGoal();
      this._lastTouristAbort = why;   // read by smoke:tourist
      showInfoToast('📍', 'Back in the room', why);
      return;
    }

    if (statusEl) statusEl.textContent = '';
    try { analytics.trackEvent('tourist_coop_ready', { role: this.mode }); } catch {}
    this.state = 'instructions';
    this._updateInstructionsText();
    this.instructionsEl.classList.remove('hidden');
    this._setupStartHandler();
  }

  /**
   * E-6 · everything a tourist ride needs before its instructions screen: the
   * route, the pseudo-level, the goal readout and the tiles world.
   * @param {object} plan  from planRoute()
   * @param {() => boolean} [isCurrent]  false once a co-op load is abandoned
   * @returns {Promise<boolean>} true when the tiles world is up
   */
  async _prepareTouristRide(plan, isCurrent = () => true) {
    this._touristRefusing = false;   // #824
    this._leaveSlingMode();
    this.isTourist = true;
    this._touristRoute = plan;
    this._touristArrived = false;

    // The ride is the ridable part of the route; the REAL distance is what the
    // HUD says, because that number is the entire feature. An open-world ride
    // (#400, one address) has no destination.
    this._touristGoalM = plan.explore ? Infinity : plan.route.ridableM;

    // A tourist ride needs a LEVEL, because every piece of ride machinery —
    // the race manager, the finish, the records, the disruption schedule —
    // reads one. Without this the ride silently inherits whatever was selected
    // last (Grandma's), which means a 250 m finish, a segment timer that times
    // you out on the way to Denver, and a personal best written against the
    // wrong road. It is a pseudo-level: no timer, one checkpoint at the end,
    // and a distance that IS the destination.
    // Open world: a "finish" far past the free-roam radius, so it never comes.
    const rideM = plan.explore ? 100000 : rideLevelM(plan.route.ridableM);
    this.lobby.selectedLevel = this._touristLevel = {
      id: 'tourist',
      name: plan.explore ? 'Tourist' : (plan.to.label || 'Their door'),
      distance: rideM,
      checkpointInterval: rideM,
      collectibles: 'none',
      icon: '📍',
      description: plan.headline,
      isTourist: true,
      // B3: open world pays coins for at most 10 km a ride (no farming circles).
      payCapM: plan.explore ? OPEN_WORLD_PAY_CAP_M : undefined,
      timerEnabled: false,      // there is no losing a ride to someone you love
      // #402 §3: walls and trees in the streamed mesh bump the bike like
      // procedural trees do (TouristWorld.checkTreeCollision).
      treeCollision: true,
      motionAdaptation: false
    };
    this.lobby.selectedDifficulty = 'chill';   // arriving is the point, not the challenge

    const apiKey = getMapsApiKey();
    const illustrated = plan.style === 'illustrated';   // #913: built from map data, no Google requests
    this._touristPending = true;
    this._showTouristGoal();
    // #400: anchor the world at the first address (it used to always be the
    // default Scioto Mile origin, whatever was typed). The elevation lookup has
    // its own timeouts and falls back to a wide ground probe.
    let origin = null;
    // PR #397 m16: co-op — the captain looked the anchor up once and sent it.
    // (a scenic ride's height was measured on its own street, so the ground is known to the metre)
    // (an illustrated ride needs no ground height: its ground is the city's own)
    if (illustrated) origin = { lat: plan.from.lat, lon: plan.from.lon, height: 0, anchored: true, measured: true, name: plan.title || plan.from.label || 'Illustrated' };
    if (!origin && plan.anchor) origin = originFromAnchor(plan.from, plan.kind === 'scenic' ? { ...plan.anchor, measured: true } : plan.anchor);
    if (!origin) { try { origin = await resolveOriginAt(plan.from); } catch { origin = null; } }
    if (!isCurrent()) return false;
    const ready = await this._loadTouristWorld(apiKey, isCurrent, origin, illustrated ? { style: 'illustrated', city: plan.city || 'columbus' } : null);
    if (!ready) return false;
    this._touristOrigin = origin;     // where the ride starts (a restart after the skip comes back here)
    this._touristWaitS = 0;
    this._touristSkipped = false;
    this._touristHold = false;
    // B3: no roadPath here, so the leg's odometer is what moves bike.distanceTraveled
    // (the finish, the goal readout, coins, achievements).
    this._startTouristLeg(false);

    if (this.world && this.world.setRoute) {
      this.world.setRoute(plan);
    } else if (this.world && this.world.setOrigin) {
      // The v1 tiles world rides free-form around one anchor; start at the
      // player's own end of the line, which is the half that means something.
      this.world.setOrigin(plan.from);
    }
    return illustrated || !!apiKey;
  }

  /**
   * Set the ride up at its start: facing the way it goes, a beam of light where it is going, and the
   * odometer that counts the way there.
   *   a place to explore   no destination; distance ridden counts.
   *   a ride with an end   the beam stands at the end and the ride arrives AT it.
   *   a long ride (over 5 km: the first 2.5 km, a skip, the last 2.5 km)
   *                        the beam marks the cut 2.5 km out; crossing it skips to the last stretch
   *                        (_touristSkip), where the beam stands at the destination.
   * again: a restart. After a skip the world is at the far end, so it comes back first.
   */
  _startTouristLeg(again) {
    const plan = this._touristRoute;
    const world = /** @type {any} */ (this.world);
    if (!plan || !world) return;
    if (again && this._touristSkipped && this._touristOrigin && world.reanchor) {
      world.reanchor(this._touristOrigin);
      this.bike.position.x = 0; this.bike.position.z = 0;
    }
    this._touristSkipped = false;
    this._touristHold = false;
    this._touristCrash = null;
    if (again && world.clearTrail) world.clearTrail();   // (the bike is back at the start: its trail is not)
    this._hideTouristSkip();
    if (plan.explore) {
      this.bike.startHeading = 0;                      // open world faces north
      this._touristOdo = new TouristOdometer({});
      this._touristDest = null;
      if (world.setDestination) world.setDestination(null);
    } else {
      const h = headingForBearing(plan.bearing);
      const long = !!plan.route.capped;
      const len = long ? CAP_HALF_M : plan.route.ridableM;
      const at = { x: Math.sin(h) * len, z: Math.cos(h) * len };
      this.bike.startHeading = h;
      this._touristDest = at;
      // a long ride's first leg ends at a line across the way (anywhere along it skips ahead)
      this._touristOdo = long ? new TouristOdometer({ heading: h }) : new TouristOdometer({ target: at, lengthM: len, arriveM: plan.arriveM });
      if (world.setDestination) world.setDestination(at, { color: long ? 0x9fd8ff : 0xffd36b });
    }
    this.bike.heading = this.bike.startHeading;        // in case the bike was reset already
    this._prevTouristGoalText = null;
    this._updateTouristGoal();                         // (a restart after the skip: the whole ride is ahead again)
  }

  /**
   * #801 (Pete, 2026-11-18) · after a crash the bike stands up 5 m back along the way it came, not at the
   * start of the ride and not against the wall it hit. A second crash in the same spot takes it 15 m back,
   * a third 30 m. The ride's distance is kept. The stoker's bike follows the captain's.
   * @param {{x:number, z:number, d:number, h:number}} was  the bike when it fell
   */
  _touristStandUp(was) {
    const b = this.bike;
    const world = /** @type {any} */ (this.world);
    const G = TOURIST_TUNE.ground;
    b.distanceTraveled = was.d;
    if (this.mode === 'stoker' || !world || !world.crashSpot) { b.position.x = was.x; b.position.z = was.z; b.heading = was.h; return; }
    const last = this._touristCrash;
    const again = last && Math.hypot(was.x - last.x, was.z - last.z) < G.recoverRepeatM;
    this._touristCrash = { x: was.x, z: was.z, n: again ? last.n + 1 : 1 };
    this._touristStoodUp = true;
    const spot = world.crashSpot(was.x, was.z, this._touristCrash.n, was.h);
    b.position.x = spot ? spot.x : was.x;
    b.position.z = spot ? spot.z : was.z;
    b.heading = spot ? spot.heading : was.h;
    if (this._touristOdo) this._touristOdo.moved(b.position.x, b.position.z);
    b.position.y = world.getGroundY ? world.getGroundY() : b.position.y;
    b._applyTransform();                               // (the model stands where the bike is through the countdown)
    this._prevTouristGoalText = null;
    this._updateTouristGoal();
  }

  /** #801 · the warning before a wall: beeps that come faster as it gets nearer. */
  _tickTouristWarning(dt) {
    const world = /** @type {any} */ (this.world);
    if (!this.isTourist || !world || this.state !== 'playing') return;
    const d = world.wallAhead;
    this._touristWarnT = Math.max(0, (this._touristWarnT || 0) - dt);
    if (d == null) return;
    if (this._touristWarnT > 0) return;
    this._touristWarnT = Math.max(0.12, Math.min(0.5, d / 20));
    this._playBeep(d < 5 ? 1320 : 990, 0.07);
  }

  /**
   * A long ride reached its cut: skip the middle. The picture goes to a card ("✂️ 6,120 km skipped"),
   * the same tiles are pointed at the place 2.5 km short of the destination, and the ride carries on
   * from there to the door. In a room the captain's side decides when, and tells the partner.
   * @param {boolean} [fromPartner]
   */
  async _touristSkip(fromPartner = false) {
    const plan = this._touristRoute;
    const world = /** @type {any} */ (this.world);
    if (!plan || !plan.route || !plan.route.capped || this._touristSkipped || !this.isTourist || !world || !world.reanchor) return;
    this._touristSkipped = true;
    this._touristHold = true;
    if (this.bike) this.bike.speed = 0;
    this._showTouristSkip(plan);
    if (!fromPartner && this.mode === 'captain' && this.net) this.net.sendEventReliable(EVT_TOURIST_SKIP);
    try { analytics.trackEvent('tourist_skip', { km: Math.round(plan.realM / 1000) }); } catch {}

    // the place 2.5 km before the destination, on the line between the two
    const p2 = interpolate(plan.from, plan.to, 1 - CAP_HALF_M / plan.realM);
    const point = { lat: p2.lat, lon: p2.lon, label: plan.to.label };
    let origin = plan.toAnchor ? originFromAnchor(point, plan.toAnchor) : null;
    if (!origin) { try { origin = await resolveOriginAt(point); } catch { origin = null; } }
    if (this._touristRoute !== plan || !this.isTourist || this.world !== world || !this._touristSkipped) return;   // the ride ended meanwhile
    if (!origin) origin = { name: point.label, lat: point.lat, lon: point.lon, heading: 0, custom: true, height: 1500, anchored: false };

    world.reanchor(origin);
    const h = headingForBearing(bearingBetween(p2, plan.to));
    const at = { x: Math.sin(h) * CAP_HALF_M, z: Math.cos(h) * CAP_HALF_M };
    const b = this.bike;
    b.position.x = 0; b.position.z = 0;
    b.startHeading = h; b.heading = h; b.speed = 0;
    if ('lean' in b) b.lean = 0;
    this._touristDest = at;
    if (world.setDestination) world.setDestination(at);
    if (this.mode !== 'stoker') {
      this._touristOdo = new TouristOdometer({ target: at, lengthM: CAP_HALF_M, startM: CAP_HALF_M, arriveM: plan.arriveM });
      this._touristOdo.rebase(0, 0, CAP_HALF_M);
      b.distanceTraveled = CAP_HALF_M;
    }
    // ride on when there is ground under the bike (or after a while, whatever has loaded)
    const t0 = performance.now();
    await new Promise((resolve) => {
      const check = () => {
        if (this._touristRoute !== plan || !this._touristHold) return resolve(null);
        // (the card stays long enough to be read, however fast the place arrives)
        const waited = performance.now() - t0;
        if ((waited > 2600 && world.hasGround && world.hasGround()) || waited > 15000) return resolve(null);
        setTimeout(check, 120);
      };
      setTimeout(check, 600);
    });
    if (this._touristRoute !== plan) return;
    this._touristHold = false;
    this._hideTouristSkip();
    this._updateTouristGoal();
  }

  /** The skip's card: what was skipped, and what is left. */
  _showTouristSkip(plan) {
    let el = document.getElementById('tourist-skip');
    if (!el) {
      el = document.createElement('div');
      el.id = 'tourist-skip';
      el.setAttribute('role', 'status');
      el.style.cssText = [
        'position:fixed', 'inset:0', 'z-index:70', 'display:flex', 'flex-direction:column', 'align-items:center', 'justify-content:center',
        'gap:10px', 'padding:24px', 'box-sizing:border-box', 'background:#101522', 'color:#fff', 'text-align:center',
        'font:600 clamp(16px,2.4vw,26px)/1.35 system-ui,sans-serif', 'transition:opacity .45s ease', 'pointer-events:none',
      ].join(';');
      document.body.appendChild(el);
    }
    const big = 'font:800 clamp(28px,5.5vw,64px)/1.1 system-ui,sans-serif;color:#ffd36b';
    el.innerHTML = '<div style="' + big + '">' + this._escapeHtml(skipLabel(plan.route)) + '</div>' +
      '<div>Now the last ' + this._escapeHtml(formatDistance(CAP_HALF_M)) + ' to <b>' + this._escapeHtml(plan.to.label || 'their door') + '</b></div>';
    el.style.display = 'flex';
    el.style.opacity = '1';
  }

  _hideTouristSkip() {
    const el = document.getElementById('tourist-skip');
    if (!el || el.style.display === 'none') return;
    el.style.opacity = '0';
    setTimeout(() => { if (el.style.opacity === '0') el.style.display = 'none'; }, 500);
  }

  /** E-7 · the sentence, and how much of it is left. */
  _showTouristGoal() {
    const el = document.getElementById('tourist-goal');
    if (!el || !this._touristRoute) return;
    el.classList.add('visible');
    this._updateTouristGoal();
  }

  /** B3 · the authoritative side (solo / captain) moves the ride's distance. */
  _tickTouristOdometer() {
    const odo = this._touristOdo;
    const b = this.bike;
    if (!odo || !b || !this.isTourist) return;
    this._keepTouristLevel();
    if (this._touristHold) { b.speed = 0; return; }   // the skip's card is up: nobody rides
    b.distanceTraveled = odo.update(b.position.x, b.position.z, b.distanceTraveled);
    const plan = this._touristRoute;
    if (plan && plan.route && plan.route.capped && !this._touristSkipped && b.distanceTraveled >= CAP_HALF_M) {
      b.distanceTraveled = CAP_HALF_M;
      this._touristSkip(false);
    }
  }

  /**
   * A Map Tourist ride keeps its own level. The lobby's level list is rebuilt now and then (an unlock,
   * a sign-in), and a rebuild puts its default pick back: the end screen then paid and reported the ride
   * as Grandma's House (seen live 2026-11-18: "NEXT LEVEL", a gold medal, 250 m).
   */
  _keepTouristLevel() {
    if (this.isTourist && this._touristLevel && this.lobby && this.lobby.selectedLevel !== this._touristLevel) this.lobby.selectedLevel = this._touristLevel;
  }

  _hideTouristGoal() {
    const el = document.getElementById('tourist-goal');
    if (el) el.classList.remove('visible');
    // the ride is over: nothing of its skip stays up
    this._touristHold = false;
    this._hideTouristSkip();
  }

  /**
   * Per frame (cheap, and only while a tourist ride is running): how far there
   * is between the two of them, and how much of the ridable part is left.
   */
  _updateTouristGoal() {
    if (!this._touristRoute) return;
    const el = document.getElementById('tourist-goal');
    if (!el) return;
    const ridden = this.bike ? this.bike.distanceTraveled : 0;
    const left = Math.max(0, this._touristGoalM - ridden);
    const togo = this._touristRoute.explore ? formatDistance(ridden) + ' ridden'
      : (this.raceManager && this.raceManager.finished ? 'you are here!' : formatDistance(left) + ' to go');
    const headline = String(this._touristRoute.headline || '');
    const text = headline + ' · ' + togo;
    if (text !== this._prevTouristGoalText) {
      this._prevTouristGoalText = text;
      // Built as text, never as markup: in a room the headline is made from the partner's plan.
      const arrow = document.createElement('span');
      arrow.className = 'tourist-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '➤';
      const togoEl = document.createElement('span');
      togoEl.className = 'tourist-togo';
      togoEl.textContent = togo;
      el.replaceChildren(arrow, ' ' + headline + ' · ', togoEl);
      this._touristArrowEl = arrow;
    }
    // which way the beam is from where the bike points (no road to follow here)
    const arrow = this._touristArrowEl;
    if (arrow) {
      const d = this._touristDest, b = this.bike;
      if (!d || !b) { arrow.style.display = 'none'; }
      else {
        const dx = d.x - b.position.x, dz = d.z - b.position.z;
        const fwd = dx * Math.sin(b.heading) + dz * Math.cos(b.heading);
        const right = -dx * Math.cos(b.heading) + dz * Math.sin(b.heading);   // (+X is west in the tiles' frame)
        const deg = Math.round(Math.atan2(right, fwd) * 180 / Math.PI - 90);  // the glyph points right at 0
        if (deg !== this._touristArrowDeg) { this._touristArrowDeg = deg; arrow.style.transform = 'rotate(' + deg + 'deg)'; }
        arrow.style.display = '';
      }
    }

    // Arrival is the ordinary finish: the pseudo-level's distance IS the
    // destination, so the race manager fires the normal finish cinematic and
    // victory screen. No parallel win path to keep in step with the real one.
  }

  /**
   * E-7 · they arrived. Called from the ordinary victory screen, which already
   * does the cinematic, the chime and the buttons — this only says what the
   * ride was about and builds the thing they can send to the person it was
   * about. One win path, not two to keep in step.
   *
   * @returns {string} extra HTML for the victory stats block
   */
  _touristVictoryHtml(riddenM) {
    const plan = this._touristRoute;
    if (!plan) return '';

    const title = document.getElementById('victory-title');
    const dest = document.getElementById('victory-destination');
    // "to them" is for a ride between two people's places; a scenic ride just made it;
    // an open ride that was left (#802) arrived nowhere, and was a nice ride
    const leaving = !!this._touristLeaving;
    const toThem = plan.kind !== 'scenic' && !plan.explore;
    const heading = leaving ? 'Nice ride!' : toThem ? 'You made it to them!' : 'You made it!';
    const place = plan.explore ? (plan.exploreFrom || plan.from) : plan.to;
    if (title) title.textContent = heading.toUpperCase();
    { const sh = /** @type {any} */ (document.getElementById('victory-sheet')); if (sh) sh.heading = heading; }
    if (dest) dest.textContent = '📍 ' + ((place && place.label) || 'their door');

    this._dailyStripText = [
      `Tandemonium · ${plan.headline}`,
      plan.to ? `📍 ${plan.from.label} → ${plan.to.label}` : `📍 ${plan.from.label}`,
      `🚴 ${formatDistance(riddenM)} ridden${plan.route.capped ? ' · ' + skipLabel(plan.route) : ''}`,
      (/^https?:/.test(location.origin) ? location.origin : SITE_URL) + '/'
    ].join('\n');

    try {
      analytics.trackEvent(leaving ? 'tourist_left' : 'tourist_arrived', {
        km: Math.round(plan.realM / 1000),
        ridden_m: Math.round(riddenM),
        capped: plan.route.capped
      });
    } catch {}

    return '<div class="victory-stat">' + this._escapeHtml(plan.headline) + '</div>' +
      (plan.route.capped
        ? '<div class="victory-stat">' + this._escapeHtml(skipLabel(plan.route)) + '</div>'
        : '');
  }

  /**
   * #824 · Google refused the tiles (a quota was hit, 403 / 429): end cleanly, never a blank world. Every other
   * mode is unaffected.
   */
  _touristRefused(status) {
    if (this._touristRefusing || (!this.isTourist && !this._touristPending)) return;
    this._touristRefusing = true;
    try { analytics.trackEvent('tourist_quota_refused', { status }); } catch {}
    this._lastTouristAbort = 'Tourist is resting, try again tomorrow';
    if (this.net) {
      if (this.net.connected) {
        this.net.sendProfile(RoomProtocol.touristReady(false));
        this.net.sendEvent(EVT_RETURN_ROOM);
      }
      this._returnToRoom();
    } else {
      this.instructionsEl.classList.add('hidden');
      this._returnToLobby();
    }
    this._restoreProceduralWorld(true);
    this.isTourist = false;
    this._touristPending = false;
    this._touristRoute = null;
    this._touristOdo = null;
    this._hideTouristGoal();
    showInfoToast('📍', 'Tourist is resting', 'Try again tomorrow. Every other ride is open.');
  }

  /**
   * E-4 · load Tourist Mode on demand.
   *
   * The tiles renderer is a CDN module and the tiles themselves are a metered
   * Google service, so neither belongs on the boot path of a game that is
   * usually not in Tourist Mode. If it fails — blocked CDN, missing key, no
   * billing — the player keeps the procedural world and is told why, rather
   * than staring at a blank screen.
   */
  async _loadTouristWorld(apiKey, isCurrent = () => true, origin = null, look = null) {
    // #400: never two tiles worlds at once — a second route rides from the
    // procedural world, not on top of the last route's tiles.
    this._restoreProceduralWorld(true);
    // #913 · the Illustrated style: a city built from map data. ?mode=tourist&tstyle=illustrated boots
    // straight into it (with ?tcity=columbus), for testing.
    if (!look) {
      const q = new URLSearchParams(window.location.search);
      if (q.get('tstyle') === 'illustrated') look = { style: 'illustrated', city: q.get('tcity') || 'columbus' };
    }
    try {
      const { TouristWorld, loadTilesLibrary } = await import('./tourist-world.js');
      let city = null;
      if (look && look.style === 'illustrated') {
        const { loadIllustratedCity } = await import('./tourist-illustrated.js');
        city = await loadIllustratedCity(look.city);
        if (!origin) origin = { lat: city.origin.lat, lon: city.origin.lon, height: 0, anchored: true, measured: true, name: city.name };
      } else {
        await loadTilesLibrary();
      }
      // A co-op load that was abandoned while the module was fetching (the
      // ready barrier timed out, the pair went back to the room) must not
      // swap the world afterwards.
      if (!isCurrent()) return false;
      // TouristWorld retunes the fog and the far plane; keep them to restore.
      this._preTouristView = { fog: this.scene.fog, far: this.camera.far };
      const tourist = new TouristWorld(this.scene, this.camera, this.renderer, city
        ? { origin, style: 'illustrated', city, quality: this._quality }
        : { apiKey, origin });
      // Park (do not dispose) the procedural world before the tiles take over
      // vertical placement, or two grounds fight over the bike. It comes back
      // intact in _restoreProceduralWorld when the tourist ride is over.
      if (this.world && this.world.park) {
        this.world.park();
        this._proceduralWorld = this.world;
      }
      this.world = tourist;
      this.bike.roadPath = null;
      this.world.setBike(this.bike);
      this._touristPending = false;
      try { analytics.trackEvent('tourist_world_ready'); } catch {}
      return true;
    } catch (err) {
      this._touristPending = false;
      this.isTourist = false;
      if (this._preTouristView && !this._proceduralWorld) this._restoreTouristView();
      console.error('[Tourist Mode] could not load the tiles renderer — ' +
        'staying on the procedural world.', err);
      const el = document.getElementById('tourist-credits');
      if (el) el.textContent = 'Tourist Mode unavailable — riding the usual road instead.';
      try { analytics.trackEvent('tourist_world_failed', { message: String(err && err.message).slice(0, 120) }); } catch {}
      return false;
    }
  }

  /**
   * #400 · after a tourist ride, every other ride runs on the procedural world
   * again: the tiles world is disposed (renderer, lights, notices) and the
   * parked World comes back with its own road, chunks, fog and far plane.
   * No-op when no tourist ride swapped the world. The boot-time dev toggle
   * (?mode=tourist) keeps its tiles unless `force` (a new route is loading).
   * @returns {boolean} whether the world was swapped back
   */
  _restoreProceduralWorld(force = false) {
    const proc = this._proceduralWorld;
    if (!proc) return false;
    if (!force && isTouristMode()) return false;
    if (this.world && this.world !== proc && this.world.dispose) this.world.dispose();
    proc.unpark();
    if (proc.setTier) proc.setTier(this._quality);   // the tier may have changed during the tour
    if (proc.setShowRiders) proc.setShowRiders(this._showRiders);   // ...and Show Riders (#456)
    this.world = proc;
    this._proceduralWorld = null;
    if (this.bike) { this.bike.roadPath = proc.roadPath; this.bike.startHeading = 0; }
    this._restoreTouristView();
    this._applyTierView();
    this.isTourist = false;
    this._touristPending = false;
    return true;
  }

  _restoreTouristView() {
    const v = this._preTouristView;
    if (!v) return;
    this.scene.fog = v.fog;
    this.camera.far = v.far;
    this.camera.updateProjectionMatrix();
    this._preTouristView = null;
  }

  // ============================================================
  // E-2 · DISRUPTIONS — the road does something to the pair
  // ============================================================
  //
  // A co-op ride with a steady rhythm and nothing to interrupt it gives two
  // people nothing to coordinate about after the first minute: they find the
  // beat and then hold it in silence. Overcooked splits the kitchen; this
  // splits the rhythm.
  //
  // The schedule is seeded from the road (js/disruptions.js, pure and tested),
  // so both clients plan the identical events with no network traffic — the
  // captain simulates, and the stoker's banner is driven by the distance that
  // already arrives in the state packet.

  /** Plan this ride's disruptions. Called once, at countdown. */
  _startDisruptions(level, difficultyName) {
    this._disruptions = planDisruptions({
      seed: level.seed ?? this.world.roadSeed,
      distance: level.distance,
      difficulty: difficultyName,
      checkpoints: this.raceManager ? this.raceManager.checkpoints : []
    });
    this._disruptions = this._overrideDisruptions(this._disruptions, level);
    this._activeDisruption = null;
    this._disruptionEndsAt = 0;
    if (this.sharedPedal) this.sharedPedal.beatWindow = BEAT_WINDOW_S;
    if (this.hud.updateDisruption) this.hud.updateDisruption(null);
    this._cobbleHapticAt = 0;
    if (this.bike) this.bike._roughness = 0;

    // Lay every cobbled stretch now. They are part of the road for the whole
    // ride, visible from far back — the banner only confirms what you can see.
    if (this.cobblesVisual) {
      this.cobblesVisual.build(this.world && this.world.roadPath,
        this._disruptions
          .filter(e => e.kind === KIND.COBBLES)
          .map(e => ({ startD: e.atM, endD: e.atM + COBBLES_LENGTH_M })));
    }
  }

  /**
   * ?disrupt= — put the disruptions where someone testing them can reach them.
   *
   * A planned ride spaces two events over 500 m and keeps them 40 m clear of
   * every checkpoint, so on Today's Road BOTH always land past the first one.
   * That is right for playing and useless for checking whether the cobbles
   * sound like cobbles: you have to ride a clean 125 m first, every attempt.
   *
   *   ?disrupt=cobbles   one cobbled stretch at 70 m, nothing else
   *   ?disrupt=gust      one gust at 70 m
   *   ?disrupt=all       both, 70 m apart, in that order
   *
   * Off unless the parameter is present, so it cannot reach a player.
   */
  _overrideDisruptions(planned, level) {
    let want;
    try {
      want = new URLSearchParams(window.location.search).get('disrupt');
    } catch { return planned; }
    if (!want) return planned;

    const first = 70;
    const spacing = 70;
    const kinds = want === 'all'
      ? [KIND.COBBLES, KIND.GUST]
      : [want].filter(k => Object.values(KIND).includes(k));
    if (kinds.length === 0) return planned;

    const max = (level && level.distance ? level.distance : 500) - 20;
    return kinds
      .map((kind, i) => ({ kind, atM: first + i * spacing }))
      .filter(e => e.atM < max)
      .map(e => ({
        ...e,
        telegraphM: Math.max(0, e.atM - TELEGRAPH_S * 8),
        duration: DURATION[e.kind]
      }));
  }

  /**
   * Per frame: work out what the road is doing, tell the rider, and apply it.
   * Distance-driven rather than time-driven, so a slow pair and a fast pair
   * meet the same gust at the same tree.
   */
  _updateDisruptions(dt) {
    if (!this._disruptions || this._disruptions.length === 0) { this._clearDisruptionEffects(); return; }
    if (this.state !== 'playing' || !this.bike) { this._clearDisruptionEffects(); return; }

    const d = this.bike.distanceTraveled;
    let active = disruptionAt(this._disruptions, d, (e) => {
      // Cobbles is a piece of road, so its extent is a fixed length in metres.
      // The other two are moments: convert their seconds at the speed they
      // started at, with a floor so a stopped bike does not sit inside a gust
      // for ever.
      if (e.kind === KIND.COBBLES) return e.atM + COBBLES_LENGTH_M;
      const speed = Math.max(3, this._disruptionStartSpeed || this.bike.speed || 6);
      return e.atM + e.duration * speed;
    });
    // #403 · Sir Winston clears the road: no gusts at all on a Tier 2 retry —
    // no banner, no wind, no push.
    const gustScale = this._helpGustScale ?? 1;
    if (active && active.event.kind === KIND.GUST && gustScale <= 0) active = null;

    // Banner
    if (this.hud.updateDisruption) {
      this.hud.updateDisruption(active ? {
        phase: active.phase,
        text: active.phase === 'telegraph'
          ? telegraphText(active.event.kind)
          : ACTIVE_TEXT[active.event.kind] || telegraphText(active.event.kind)
      } : null);
    }

    const started = active && active.phase === 'active' &&
      (!this._activeDisruption || this._activeDisruption.event !== active.event);
    if (started) {
      this._disruptionStartSpeed = this.bike.speed;
      this._onDisruptionStart(active.event);
    }
    if (!active && this._activeDisruption) this._onDisruptionEnd();
    this._activeDisruption = active && active.phase === 'active' ? active : null;

    // Apply whatever is running — but only on the side that owns the physics.
    // The stoker's bike is overwritten by the captain's state every frame, so
    // pushing its lean here would fight the network for no effect. The stoker
    // still sees the banner above; it is the captain's gust that moves them.
    const authoritative = this.mode !== 'stoker';
    if (this._activeDisruption && authoritative) {
      const kind = this._activeDisruption.event.kind;
      if (kind === KIND.GUST) {
        // A crosswind the pair has to correct together: their lean inputs
        // average, so agreeing is the only way out of it. Shaped by the
        // envelope so it arrives and passes rather than switching on.
        const env = gustEnvelope(this._activeDisruption.progress);
        this.bike.leanVelocity += (this._gustDirection || 1) * GUST_FORCE * gustScale * env * dt;   // #403: Lady Victoria halves it
      }
    }

    // E-2 · cobbles is a surface, not a threshold. The stones shake the bike and
    // scrub speed for as long as you are on them — which is the whole mechanic
    // in solo, where the tightened beat window below has no partner to apply to.
    const onCobbles = !!this._activeDisruption &&
      this._activeDisruption.event.kind === KIND.COBBLES;
    this.bike._roughness = onCobbles && authoritative ? 1 : 0;
    if (onCobbles) {
      // The camera rides the surface too — a rattle you can see, not just a
      // number in the physics. Scaled by speed: crawling over stones is not the
      // same as hitting them at pace.
      if (this.chaseCamera && this.chaseCamera.roughRoad) {
        this.chaseCamera.roughRoad(0.45 + Math.min(1, this.bike.speed / 12) * 0.55);
      }
      const now = performance.now();
      if (now - (this._cobbleHapticAt || 0) > 160) {
        this._cobbleHapticAt = now;
        hapticCobbles();
      }
    }

    // The wind you can see. Driven for every seat, including the stoker, whose
    // bike is not simulated here but whose screen should still show the storm.
    if (this.gustVisual) {
      const gusting = this._activeDisruption &&
        this._activeDisruption.event.kind === KIND.GUST;
      this.gustVisual.setWind(
        this._gustDirection || 1,
        gusting ? gustEnvelope(this._activeDisruption.progress) * gustScale : 0
      );
    }

    // Cobbles tighten the beat window; A-2's default returns the moment it ends.
    if (this.sharedPedal) {
      this.sharedPedal.beatWindow = beatWindowFor(this._activeDisruption, BEAT_WINDOW_S);
    }
  }

  _onDisruptionStart(event) {
    // Which way the wind blows is seeded off the position, so both clients
    // agree without sending anything.
    this._gustDirection = (Math.floor(event.atM) % 2 === 0) ? 1 : -1;
    if (this.audioEngine) {
      if (event.kind === KIND.GUST) this.audioEngine.tone(140, 0.6, { type: 'sawtooth', gain: 0.09 });
      else this.audioEngine.tone(90, 0.35, { type: 'square', gain: 0.07 });
    }
    hapticBump();
    try { analytics.trackRideEvent('disruption', event.atM, { kind: event.kind }); } catch {}
    if (event.kind === KIND.GUST) this.achievements.gust(true);   // #401
  }

  _onDisruptionEnd() {
    if (this._activeDisruption && this._activeDisruption.event.kind === KIND.GUST) this.achievements.gust(false);   // #401
    this._clearDisruptionEffects();
  }

  /**
   * Put every ongoing effect back to neutral.
   *
   * Cobbles and the gust act continuously, so leaving one has to actively stop
   * it. The guards at the top of _updateDisruptions bail out before any of that
   * runs — crossing the finish line mid-cobbles used to leave the rumble
   * playing and the bike rough — so they call this on the way out.
   */
  _clearDisruptionEffects() {
    if (this.sharedPedal) this.sharedPedal.beatWindow = BEAT_WINDOW_S;
    if (this.bike) this.bike._roughness = 0;
    if (this.gustVisual) this.gustVisual.setWind(this._gustDirection || 1, 0);
    if (this.hud && this.hud.updateDisruption) this.hud.updateDisruption(null);
  }

  // ============================================================
  // E-3 · SYNC PING — a vocabulary for two people on one bike
  // ============================================================
  //
  // A large share of this game's sessions are a laptop and a phone with no call
  // open, and the two riders may be in different cities. Portal 2 shipped a
  // ping tool for exactly this reason. Here it is one button for "now,
  // together" and four emotes for everything else.
  //
  // The rules live in js/sync-ping.js (pure, tested). This is the wiring:
  // input, the wire, and the two consumers (HUD and the sync bar).

  /** E-3 · touch has no spare button, so the vocabulary gets its own row. */
  _wirePingRow() {
    const row = document.getElementById('ping-row');
    if (!row) return;
    const sprint = document.getElementById('btn-ping-sprint');
    if (sprint) sprint.addEventListener('click', (e) => { e.preventDefault(); this._callSprint(); });
    row.querySelectorAll('[data-emote]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        this._sendEmote(EMOTES[Number(btn.dataset.emote)]);
      });
    });
  }

  /**
   * E-3 · how to tell THIS player about the sprint call.
   *
   * Touch already has a labelled SPRINT button on screen, so it needs no words.
   * Everyone else gets the key they are actually holding — "press Space" is
   * useless to somebody on a controller, and a hint nobody can act on is worse
   * than silence.
   */
  _pingHintText() {
    const method = this._coachInputMethod();
    if (method === 'touch') return null;
    if (method === 'gamepad') return 'Tap X to call a sprint · hold X + d-pad to talk';
    return 'Press SPACE to call a sprint · 1-4 to talk';
  }

  /** Is a ping meaningful right now? Solo has nobody to say it to. */
  _pingActive() {
    return this.state === 'playing' && this.mode !== 'solo' && this.mode !== 'versus';
  }

  /** Which seat is this screen, for attributing a call. */
  _pingSeat() {
    return this.mode === 'stoker' ? 'stoker' : 'captain';
  }

  /** Call a sprint locally and tell the other seat. */
  _callSprint() {
    if (!this._pingActive()) return;
    const next = callSprint(this._pingState, this._pingSeat());
    if (next === this._pingState) return;      // refused: cooling down, or already running
    this._pingState = next;
    this._sendPing({ kind: 'sprint' });
    // Paint on the press rather than on the next frame: a call that appears a
    // frame late feels like a button that did not take.
    this.hud.updatePing(this._pingState);
    this._playBeep(700, 0.08);
    try { analytics.trackEvent('sync_ping', { kind: 'sprint', seat: this._pingSeat() }); } catch {}
  }

  /** Send an emote locally and to the other seat. */
  _sendEmote(emote) {
    if (!this._pingActive()) return;
    const next = addEmote(this._pingState, emote, this._pingSeat());
    if (next === this._pingState) return;
    this._pingState = next;
    this._sendPing({ kind: 'emote', emote });
    this.hud.updatePing(this._pingState);
    try { analytics.trackEvent('sync_ping', { kind: 'emote', emote, seat: this._pingSeat() }); } catch {}
  }

  /**
   * Both directions use the typed profile channel: it already exists, it is
   * reliable, and a ping is a handful of bytes a few times a ride — nothing
   * that belongs on the 60 Hz state path.
   */
  _sendPing(payload) {
    if (!this.net) return;                     // local co-op: one screen, no wire
    try {
      this.net.sendProfile({ type: 'ping', seat: this._pingSeat(), ...payload });
    } catch { /* a missed ping is a missed word, not a broken ride */ }
  }

  /** A ping arrived from the other seat. */
  _receivePing(profile) {
    if (!profile) return;
    const seat = profile.seat === 'stoker' ? 'stoker' : 'captain';
    if (profile.kind === 'sprint') {
      const next = callSprint(this._pingState, seat);
      if (next !== this._pingState) {
        this._pingState = next;
        this._playBeep(700, 0.08);
      }
    } else if (profile.kind === 'emote') {
      this._pingState = addEmote(this._pingState, profile.emote, seat);
    }
    this.hud.updatePing(this._pingState);
  }

  /** Per frame: advance the countdown, beep the numbers, update the HUD. */
  _updatePing(dt) {
    if (!this._pingState) this._pingState = createPingState();
    if (!this._pingActive()) {
      if (this._pingWasOn) {
        this.hud.updatePing(null);
        const row = document.getElementById('ping-row');
        if (row) row.classList.remove('visible');
        this._pingWasOn = false;
      }
      return;
    }
    const { state, started, ended, tick } = tickPing(this._pingState, dt);
    this._pingState = state;

    if (tick !== null) this._playBeep(600, 0.07);
    if (started) {
      this._playBeep(1000, 0.18);
      hapticCheckpoint();
    }
    if (ended) this._playBeep(400, 0.1);

    // The sprint's whole reward: paired beats build the bar twice as fast.
    if (this.sharedPedal) this.sharedPedal.syncMultiplier = syncMultiplier(state);

    this.hud.updatePing(state);
    if (!this._pingWasOn) {
      const row = document.getElementById('ping-row');
      if (row) row.classList.toggle('visible', isMobile);
    }
    this._pingWasOn = true;
  }

  /**
   * E-1 · feed the stoker's road-ahead panel.
   *
   * The stoker builds the same world from the same seed (B-4), so the items are
   * already here — nothing is sent over the wire. Only the distance is remote,
   * and that already arrives in the state packet.
   *
   * Runs at 10 Hz, not per frame: this is a thing to read and say out loud.
   */
  _updateLookahead(dt) {
    if (!seatSeesLookahead(this.mode)) {
      if (this._lookaheadWasOn) { this.hud.updateLookahead(null); this._lookaheadWasOn = false; }
      return;
    }
    this._lookaheadTimer = (this._lookaheadTimer || 0) - dt;
    if (this._lookaheadTimer > 0) return;
    this._lookaheadTimer = 0.1;

    const level = this.lobby.selectedLevel;
    // Off on Chill and in the tutorial: the panel is a job, and neither of
    // those rides is asking the stoker to do a job.
    if (level && level.isTutorial) { this.hud.updateLookahead(null); return; }
    if ((this.lobby.selectedDifficulty || 'adventurous') === 'chill') {
      this.hud.updateLookahead(null);
      this._lookaheadWasOn = false;
      return;
    }

    const from = (this.bike ? this.bike.distanceTraveled : 0) + CAPTAIN_VIEW_M;
    const items = buildLookahead({
      obstacles: this.obstacleManager ? this.obstacleManager._items : null,
      collectibles: this.collectibleManager ? this.collectibleManager._items : null,
      geese: this.geeseManager ? this.geeseManager._items : null
    }, from, LOOKAHEAD_M);
    this.hud.updateLookahead(items);
    this._lookaheadWasOn = true;
  }

  /** Minimal escaping for a partner-supplied display name. */
  _escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * D-8 · "Us" — what these two riders have done together.
   *
   * The persona's job-to-be-done is a ritual with ONE specific person, and
   * until the pairs table existed the software forgot that person the moment
   * the room closed. This is the smallest honest version: rides, distance, the
   * pair's best on this level, and whether the ride that just finished beat it.
   *
   * Guests are included via their device id (D-9), so the friend who never
   * signs in is not invisible — they just cannot see the panel from their own
   * side until they do.
   */
  async _renderPairPanel(summary, submitted = null) {
    const el = document.getElementById('pair-panel');
    if (!el) return;
    el.style.display = 'none';

    let pair = null;
    let name = this._partnerName || 'your partner';
    let previousBest = null;
    const level = this.lobby.selectedLevel;
    const couch = this._couchPair();
    if (couch) {
      // #609 · a couch pair: after this ride is posted, so the panel counts it.
      // "Best" is the pair's best before this ride (the record fetched at the start).
      const before = this._couchPairCache && this._couchPairCache.key === couch.withKey ? this._couchPairCache.pair : null;
      try { await submitted; } catch (e) {}
      pair = await this._fetchCouchPair(couch);
      if (!pair) return;
      this._couchPairCache = { key: couch.withKey, pair };
      name = couch.name;
      previousBest = before && before.best && level ? before.best[level.id] : null;
    } else {
      const auth = this.lobby.auth;
      // A guest partner's pair record is keyed by the guest key the room gave us, not their device id.
      const guest = this.net && this.net.partnerGuestKey;
      const partner = this._partnerServerId || (guest ? 'guest:' + guest : null);
      if (!auth || !auth.isLoggedIn() || !partner || this.mode === 'solo' || this.mode === 'local') return;

      try { pair = await auth.fetchPair(partner); } catch { return; }
      if (!pair) return;
      // F-1 reads these on the next finish (pair_10_rides, pair_100km).
      this._lastPairSummary = pair;
      previousBest = pair.best && level ? pair.best[level.id] : null;
    }

    const beat = previousBest && summary && summary.timeMs < previousBest;
    const km = (pair.distance || 0) / 1000;

    el.innerHTML =
      '<div class="pair-panel-title">You &amp; ' + this._escapeHtml(name) + '</div>' +
      '<div class="pair-panel-line">' +
        (pair.rides || 0) + ' ride' + (pair.rides === 1 ? '' : 's') + ' together' +
        (km >= 0.1 ? ' · ' + km.toFixed(1) + ' km' : '') +
        (previousBest ? ' · best ' + records.formatTime(previousBest) : '') +
        (pair.daily_streak >= 2 ? ' · 🔥 ' + pair.daily_streak : '') +
      '</div>' +
      (beat ? '<div class="pair-panel-best">⭐ NEW PAIR BEST</div>' : '');
    el.style.display = 'block';

    try { analytics.trackEvent('pair_panel_view', { rides: pair.rides, beat: !!beat }); } catch {}
  }

  /**
   * D-6 / #641 · send a finished Daily Ride to the board. Every clean finish
   * goes; the server keeps the account's best time of the day per mode. A
   * helped ride, a DNF and the stoker's copy of the captain's finish never go.
   */
  async _submitDailyBest(summary, fromRemote = false) {
    const level = this.lobby.selectedLevel;
    const auth = this.lobby.auth;
    if (!level || !level.isDaily || !level.key || fromRemote) return;
    if (!summary || summary.dnf || !(summary.timeMs > 0) || !this._dailyRideClean()) return;
    if (!auth || !auth.isLoggedIn()) return;      // a local result is still kept
    if (!DAILY_BOARD_ENABLED) return;
    if (this._botRideId()) return;   // #644 · a Solo Flight ride (a bot on the back) posts no board time

    try {
      const res = await auth.submitDaily({
        dayKey: level.key,
        // #611 · ridden in time warp, ahead of the real date: the server allows
        // a future day only with this flag, and the board marks the row ⏳.
        // A server without the flag rejects the future day; the ride is still kept here.
        ...(level.warp > 0 ? { warp: true } : {}),
        mode: this._dailyRunMode(),
        timeMs: summary.timeMs,
        dnf: false,
        distance: summary.distance,
        collectibles: summary.collectibles,
        crashes: summary.crashes,
        safetyUsed: false,
        syncPct: this.sharedPedal ? Math.round(this.sharedPedal.offsetScore * 100) : null,
        partnerUserId: this._partnerServerId || (this._seatAccount() ? this._seatAccount().user.id : null),
        // 2026-11-17: the server keeps a partner only with proof: the room's (online) or
        // Player 2's own sign-in (couch).
        ...this._partnerProof(),
      });
      if (res && res.success) {
        analytics.trackEvent('daily_submit', { key: level.key, improved: !!res.improved });
      }
    } catch { /* the ride is already recorded locally; the server can wait */ }
  }

  /** D-2 · 'solo' or 'pair' — the two independent board entries per day. */
  _dailyRunMode() {
    return (this.mode === 'solo') ? 'solo' : 'pair';
  }

  /**
   * D-5 · a stable handle for the person on the other seat, for pair streaks.
   * The server user id when both are signed in, otherwise the display name —
   * good enough for a local streak, and D-7/D-9 replace it server-side.
   */
  /** The name to show for this ride's partner: a bot, the couch's Player 2, or the room's partner. */
  _partnerLabel() {
    const bot = this._botRideId();
    if (bot) return BOTS[bot] ? BOTS[bot].name : null;
    if (this.mode === 'local') {
      const acc = this._seatAccount();
      return (acc && acc.user && acc.user.name) || 'Player 2';
    }
    return this._partnerName || null;
  }

  _partnerKey() {
    if (this._botRideId()) return botPartnerKey(this._botRideId());   // #644 · 'bot:bolt'
    if (this._partnerServerId) return String(this._partnerServerId);
    if (this._partnerName) return 'name:' + this._partnerName;
    if (this.mode === 'local') {
      // #612: a signed-in Player 2 is their account, not the anonymous 'local:p2' (#609).
      const acc = this._seatAccount();
      return acc ? String(acc.user.id) : 'local:p2';
    }
    return null;
  }

  /**
   * D-3 · the strip that leaves the game.
   *
   * Wordle's grid says how it went without saying what the answer was, and a
   * daily road has the same thing to protect: a strip that leaked where the
   * obstacles are would spoil the day for whoever it was sent to. Built by a
   * pure, tested function; this method only gathers the numbers.
   */
  _buildDailyStripHtml(summary, level) {
    if (!level.isDaily || !level.key) return '';
    const store = browserStore();
    const mode = this._dailyRunMode();
    // #641 · the day so far: the best clean time and the first try.
    const day = dailyStatus(store, level.key);
    const partnerKey = this._partnerKey();
    const streak = mode === 'pair' && partnerKey
      ? computePairStreak(store, partnerKey, level.key).current
      : computeStreak(store, level.key).current;

    const thresholds = getMedals(level.id, this.lobby.selectedDifficulty);
    const stripInput = {
      key: level.key,
      mode,
      timeMs: summary.timeMs,
      dnf: !!summary.dnf,
      distance: summary.distance,
      raceDistance: summary.raceDistance || level.distance,
      // #641: the strip leads with the day's best, so its medal is the best's.
      medal: day.best && !(summary.timeMs > 0 && summary.timeMs <= day.best)
        ? records.medalFor(day.best, thresholds)
        : this._helpMedal(summary.timeMs, thresholds),   // #403
      collectibles: summary.collectibles,
      collectiblesTotal: summary.collectiblesTotal,
      crashes: summary.crashes,
      sync: this.sharedPedal ? Math.round(this.sharedPedal.offsetScore * 100) : undefined,
      safety: this.safetyMode,
      bestMs: day.best,
      first: firstTry(store, level.key),
      rides: day.started,
      streak,
      warp: level.warp > 0,   // #611
      partnerName: mode === 'pair' ? this._partnerName : null
    };
    this._dailyStripInput = stripInput;   // #657: the result card says the same
    // #657: the desktop app's own origin (tandemonium://app) is no link for anyone else.
    const origin = /^https?:/.test(location.origin) ? location.origin : SITE_URL;
    this._dailyStripText = buildShareStrip(stripInput, { origin });

    const escaped = this._dailyStripText
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `<div id="daily-strip">${escaped}</div>`;
  }

  /**
   * #657 · the result card's data for this finish (the Daily Ride, or a
   * tourist ride): what buildResultCard() takes, less the parts only known
   * later (the payout, the badges, the link — added when it is shared).
   */
  _resultCardData(summary, level) {
    const d = this._dailyStripInput;
    const plan = this._touristRoute;
    return {
      levelName: level.name,
      levelIcon: plan ? '📍' : level.icon,
      headline: plan ? plan.headline : null,
      isDaily: !!level.isDaily,
      dayKey: level.key || null,
      difficulty: plan ? null : this.lobby.selectedDifficulty,
      mode: d ? d.mode : (this.mode === 'solo' ? 'solo' : 'pair'),
      partnerName: d ? d.partnerName : null,
      timeMs: summary.timeMs,
      bestMs: d ? d.bestMs : null,
      dnf: !!summary.dnf,
      distance: summary.distance,
      medal: d ? d.medal : null,
      collectibles: summary.collectibles,
      collectiblesTotal: summary.collectiblesTotal,
      crashes: summary.crashes,
    };
  }

  /** #657 · the card as it is now: the finish, plus this ride's Tandem Tokens and badges. */
  _resultCardModel() {
    if (!this._shareCardData) return null;
    const pay = this._lastRidePayout;
    return buildResultCard({
      ...this._shareCardData,
      tokensEarned: pay && pay.score ? pay.score.total : 0,
      badges: this._rideUnlocks || [],
      link: linkFromStrip(this._dailyStripText),
    });
  }

  /**
   * #657 · the Steam build: render the result card and write it to the
   * player's Steam screenshot library, captioned with the strip's headline.
   * Resolves { ok, error }; null when there is no Steam to save to.
   */
  async _saveResultToSteam() {
    const steam = /** @type {any} */ (window).steam;
    if (!steam || typeof steam.saveScreenshot !== 'function') return null;
    try { if (!(await steam.isAvailable())) return null; } catch { return null; }
    const model = this._resultCardModel();
    if (!model) return { ok: false, error: 'no-card' };
    try {
      const card = await renderResultCard(model);
      const png = new Uint8Array(await (await card.png()).arrayBuffer());
      const res = await steam.saveScreenshot({ png, rgb: card.rgb(), width: card.width, height: card.height, caption: model.caption });
      return res && res.ok ? res : { ok: false, error: (res && res.error) || 'failed' };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  /** Put a message on SHARE RESULT for a while, then its label back. */
  _flashShareButton(where, text, ms) {
    const btn = document.getElementById('btn-daily-share-' + where);
    if (!btn) return;
    btn.textContent = text;
    clearTimeout(this._shareBtnTimer);
    this._shareBtnTimer = setTimeout(() => { btn.textContent = '📋 SHARE RESULT'; }, ms);
  }

  /**
   * D-3 · share the clip if there is one, else the strip. #657: in the Steam
   * build the result card goes to the Steam screenshot library instead (the
   * clipboard is a dead end on a TV with a controller); if that fails, the
   * clipboard, and the button says so.
   */
  async _shareDailyResultDirect(where) {
    const text = this._dailyStripText;
    if (!text) return null;
    let method = 'copy';
    let said = null;   // #657: what happened, for the share sheet's status line
    let steamFailed = false;
    const steam = /** @type {any} */ (window).steam;
    if (steam && typeof steam.saveScreenshot === 'function') {
      const pad = Array.from((navigator.getGamepads && navigator.getGamepads()) || []).some(p => p && p.connected);
      if (this._shareSavedToSteam) {   // already saved this ride: say where it went, do not save twice
        this._flashShareButton(where, steamSavedMessage({ pad }), 6000);
        return steamSavedMessage({ pad });
      }
      if (this._shareSaving) return null;
      this._shareSaving = true;
      this._flashShareButton(where, 'SAVING…', 15000);
      let res = null;
      try { res = await this._saveResultToSteam(); } finally { this._shareSaving = false; }
      if (res && res.ok) {
        this._shareSavedToSteam = true;
        this._flashShareButton(where, steamSavedMessage({ pad }), 6000);
        try { analytics.trackEvent('daily_share', { key: this.lobby.selectedLevel?.key, method: 'steam_screenshot', where }); } catch {}
        if (this.lobby.selectedLevel?.isDaily) this.achievements.record('share');   // #401 Show-Off
        return steamSavedMessage({ pad });
      }
      steamFailed = !!res;   // null: no Steam running, so the ordinary clipboard and no note
      if (res) console.warn('[share] Steam screenshot failed:', res.error);
      else this._flashShareButton(where, '📋 SHARE RESULT', 0);
    }
    try {
      const clip = this.recorder && this.recorder._clipBlob;
      if (!steamFailed && clip && navigator.canShare && navigator.canShare({ files: [new File([clip], 'ride.mp4', { type: clip.type })] })) {
        // The persona's channel is video: offer the clip first, with the strip
        // as its caption.
        await navigator.share({ files: [new File([clip], 'tandemonium.mp4', { type: clip.type })], text });
        method = 'clip';
      } else if (!steamFailed && navigator.share && isMobile) {
        await navigator.share({ text });
        method = 'share';
      } else {
        await navigator.clipboard.writeText(text);
        if (steamFailed) this._flashShareButton(where, "COULDN'T SAVE TO STEAM · COPIED INSTEAD", 4000);
        else this._flashShareButton(where, 'COPIED', 1600);
        if (steamFailed) method = 'copy_after_steam';
        said = steamFailed ? "Couldn't save to Steam · the result is copied instead" : 'Copied the result · paste it anywhere';
      }
      try { analytics.trackEvent('daily_share', { key: this.lobby.selectedLevel?.key, method, where }); } catch {}
      if (this.lobby.selectedLevel?.isDaily) this.achievements.record('share');   // #401 Show-Off
    } catch {
      /* the user dismissed the share sheet; that is not an error */
      if (steamFailed) { this._flashShareButton(where, "COULDN'T SAVE TO STEAM", 4000); said = "Couldn't save to Steam"; }
    }
    return said;
  }

  /**
   * #657 · SHARE RESULT. A desktop browser copies the strip and a phone opens
   * its own share sheet, as before; the Steam build saves the card to its
   * screenshots. Then, where there is no clipboard to paste from (a TV), in
   * the Steam build, or when the House Tandem Discord post is on offer, the
   * share sheet: a QR to the phone page and POST TO DISCORD.
   */
  async _shareDailyResult(where) {
    if (!this._dailyStripText) return;
    const s = await this._shareSurfaceNow();
    let status = null;
    if (s.steam || s.copy || (s.nativeShare && !s.sheet)) status = await this._shareDailyResultDirect(where);
    if (s.sheet) this._openShareSheet(where, s, status);
  }

  /** #657 · what SHARE RESULT does here (js/share-result.js shareSurface). */
  async _shareSurfaceNow() {
    const steam = /** @type {any} */ (window).steam;
    const hasSteam = !!(steam && typeof steam.saveScreenshot === 'function');
    const isDaily = !!(this._shareCardData && this._shareCardData.isDaily);
    const auth = this.lobby && this.lobby.auth;
    let configured = false;
    if (isDaily && auth && auth.isLoggedIn() && auth.hasIdentity('discord')) {
      configured = (await fetchShareConfig({ apiBase: API_BASE })).discord;
    }
    const clipboard = !!(navigator.clipboard && typeof navigator.clipboard.writeText === 'function') && window.isSecureContext !== false;
    return shareSurface({ tv: isTV, steam: hasSteam, mobile: isMobile, clipboard, discord: discordPostable({ isDaily, auth, configured }) });
  }

  /** #657 · the share sheet's buttons. */
  _wireShareSheet() {
    if (!document.getElementById('share-sheet')) return;
    this._onTap('btn-share-done', () => { if (this._shareModal) this._shareModal.close('close'); });
    this._onTap('btn-share-discord', () => this._postResultToDiscord({ where: this._shareWhere }));
    this._onTap('btn-share-native', () => this._shareFromSheetNative());
  }

  /**
   * #657 · open the share sheet over a result screen ('victory' | 'gameover').
   * `status`: what SHARE RESULT already did (saved to Steam, copied), or null.
   */
  _openShareSheet(where, s, status) {
    const sheet = /** @type {any} */ (document.getElementById('share-sheet'));
    if (!sheet || this._shareModal) return;
    this._shareWhere = where;
    const statusEl = document.getElementById('share-status');
    if (statusEl) { statusEl.textContent = status || ''; statusEl.hidden = !status; }
    const phone = document.getElementById('share-phone');
    const qr = /** @type {any} */ (document.getElementById('share-qr'));
    const note = document.getElementById('share-qr-note');
    if (phone) phone.hidden = !s.qr;
    const native = document.getElementById('btn-share-native');
    if (native) native.style.display = s.nativeShare ? '' : 'none';
    const discordBtn = document.getElementById('btn-share-discord');
    if (discordBtn) discordBtn.style.display = s.discord ? '' : 'none';
    const discordNote = document.getElementById('share-discord-note');
    if (discordNote) discordNote.hidden = !s.discord;
    this._setDiscordState(this._discordPostState || 'idle');

    this._shareModal = openModal(sheet, this._overlayFocus, {
      onClose: () => {
        this._shareModal = null;
        // Back to the result screen, on SHARE RESULT.
        const under = document.getElementById(where + '-sheet');
        if (under && this.state === where) focusResult(this._overlayFocus, under, { primary: document.getElementById('btn-daily-share-' + where) });
      },
      primary: s.discord && this._discordPostState === 'idle' ? discordBtn : null,
    });

    if (s.qr && qr) {
      if (!this._shareUploadUrl) { qr.value = ''; if (note) note.textContent = 'Making your link…'; }
      this._ensureShareUpload().then((up) => {
        const first = !this._shareUploadUrl;
        this._shareUploadUrl = up.url;
        qr.value = up.url;
        qr.link = up.url.replace(/^https?:\/\//, '');
        if (note) note.textContent = 'Opens your result card on your phone, ready to share · the link lasts 7 days';
        if (first) { try { analytics.trackEvent('daily_share', { key: this.lobby.selectedLevel?.key, method: 'qr', where }); } catch {} }
      }).catch(() => {
        if (note) note.textContent = "Couldn't make a phone link right now";
      });
    }
  }

  /** #657 · upload this ride's card once (POST /share); the QR and the Discord post share it. */
  _ensureShareUpload() {
    if (this._shareUpload) return this._shareUpload;
    const model = this._resultCardModel();
    if (!model) return Promise.reject(new Error('no-card'));
    const d = this._shareCardData || {};
    const p = (async () => {
      const card = await renderResultCard(model);
      const blob = await cardUploadBlob(card.canvas);
      let deviceId = null;
      try { deviceId = analytics.getDeviceId(); } catch {}
      return uploadCard({ blob, caption: model.caption, link: model.link, dayKey: d.isDaily ? d.dayKey : null, deviceId }, { apiBase: API_BASE });
    })();
    this._shareUpload = p;
    p.catch(() => { if (this._shareUpload === p) this._shareUpload = null; });   // try again next press
    return p;
  }

  /** #657 · the POST TO DISCORD button follows the post. */
  _setDiscordState(state) {
    this._discordPostState = state;
    const b = document.getElementById('btn-share-discord');
    if (!b) return;
    b.textContent = discordButtonLabel(state);
    const done = state === 'posting' || state === 'posted' || state === 'already';
    if (done) b.setAttribute('disabled', ''); else b.removeAttribute('disabled');
  }

  /**
   * #657 · post this Daily Ride's card to #daily-ride on the House Tandem
   * Discord, once (the server holds it to one a day too). `auto`: the
   * Settings option posted it at the finish.
   */
  async _postResultToDiscord({ where = null, auto = false } = {}) {
    if (this._discordPosting || this._discordPostState === 'posted' || this._discordPostState === 'already') return this._discordPostState;
    const auth = this.lobby && this.lobby.auth;
    const token = auth && auth.getToken ? auth.getToken() : null;
    if (!token) { this._setDiscordState('signin'); return 'signin'; }
    this._discordPosting = true;
    this._setDiscordState('posting');
    try {
      const up = await this._ensureShareUpload();
      const res = await postCardToDiscord({ id: up.id, token }, { apiBase: API_BASE });
      this._setDiscordState(res.state);
      if (res.ok) {
        try { analytics.trackEvent('daily_share', { key: this.lobby.selectedLevel?.key, method: auto ? 'discord_auto' : 'discord', where }); } catch {}
        this.achievements.record('share');   // #401 Show-Off
        if (auto) toast('Posted to #daily-ride on the House Tandem Discord');
      }
    } catch {
      this._setDiscordState('error');
    } finally {
      this._discordPosting = false;
    }
    return this._discordPostState;
  }

  /** #657 · a phone with the Discord post on offer: its own share sheet, from the share sheet. */
  async _shareFromSheetNative() {
    const text = this._dailyStripText;
    if (!text || !navigator.share) return;
    try {
      await navigator.share({ text });
      try { analytics.trackEvent('daily_share', { key: this.lobby.selectedLevel?.key, method: 'share', where: this._shareWhere }); } catch {}
      if (this.lobby.selectedLevel?.isDaily) this.achievements.record('share');
    } catch { /* dismissed */ }
  }

  /**
   * #657 · Settings "Post my Daily Ride results to the House Tandem Discord":
   * with it on, a Daily Ride finish posts its card by itself.
   */
  async _maybeAutoPostDiscord() {
    if (!getDiscordAutoPost(globalThis.localStorage)) return;
    const d = this._shareCardData;
    if (!d || !d.isDaily) return;
    const auth = this.lobby && this.lobby.auth;
    if (!auth || !auth.isLoggedIn() || !auth.hasIdentity('discord')) return;
    const { discord } = await fetchShareConfig({ apiBase: API_BASE });
    if (!discordPostable({ isDaily: true, auth, configured: discord })) return;
    await this._postResultToDiscord({ where: 'victory', auto: true });
  }

  /**
   * B-3 · which record does this ride count against? Modes are kept apart
   * because one person steering is a different game from two.
   */
  _recordKey() {
    const level = this.lobby.selectedLevel;
    if (!level) return null;
    const mode = this.mode === 'versus' ? 'versus'
      : (this.mode === 'solo' ? 'solo' : 'coop');
    // C-2: Today's Road is a different road every day, so its record key
    // carries the day — yesterday's best is not a target for today's road.
    return records.key(records.levelRecordId(level), this.lobby.selectedDifficulty || 'adventurous', mode);
  }

  /** The best for this ride's key, read once at the start of the ride. */
  _loadBestForRide() {
    this._recordStore = records.load();
    const k = this._recordKey();
    this._rideBest = k ? records.getBest(this._recordStore, k) : null;
    this._rideSplits = [];
  }

  _handleRaceEvent(raceEvent) {
    if (raceEvent.event === 'checkpoint') {
      this._showCheckpointFlash();
      hapticCheckpoint();

      // B-3 · split against your best. This is the whole point of a second
      // ride on the same road: at every checkpoint you know whether you are
      // ahead of the person you were last time.
      if (this.raceManager) {
        const elapsed = this.raceManager.getElapsedMs();
        const index = this._rideSplits.length;
        this._rideSplits.push(Math.round(elapsed));
        const delta = records.splitDelta(this._rideBest, index, elapsed);
        if (delta !== null) this.hud.showSplitDelta(delta);
      }

      // Analytics: checkpoint ride event
      analytics.trackRideEvent('checkpoint', raceEvent.distance, {
        checkpoint_index: raceEvent.passed,
        speed: this.bike ? this.bike.speed : 0,
      });
      analytics.flushRideEvents();

      // DDA: reset adjustments on checkpoint pass
      if (this.ddaManager) {
        this.ddaManager.onCheckpointPassed(raceEvent.distance);
      }
      this._helpOnCheckpoint();   // #403: the count and the tier reset here

      // Notify stoker
      if (this.mode === 'captain' && this.net) {
        this.net.sendEvent(EVT_CHECKPOINT);
      }
    } else if (raceEvent.event === 'finish') {
      // Tutorial completion is handled by _updateTutorial, not the normal victory flow
      if (this._tutorialActive) return;
      hapticFinish();

      // Kick off the cinematic finish camera; victory overlay reveals
      // when the swing-and-zoom sequence completes.
      this._startFinishCinematic();

      // Send authoritative finish stats to stoker so their side can run
      // its own cinematic in lockstep. FINISH is one-shot and terminal —
      // use the reliable variant so a single dropped packet at the
      // relay/WebRTC boundary doesn't strand the stoker on a frozen
      // race screen.
      if (this.mode === 'captain' && this.net && this.net.connected) {
        this.raceManager.inputSource = this.balanceCtrl.getSteerSource();
        this.net.sendProfile({
          type: 'finishStats',
          raceSummary: this.raceManager.getSummary(this.bike.distanceTraveled),
          contribSummary: this.contributionTracker ? this.contributionTracker.getSummary() : null,
        });
        this.net.sendEventReliable(EVT_FINISH);
      }
    }
  }

  /**
   * #512 · an end sheet that has to scroll says so: data-scroll="yes" on its
   * body draws a fade and "▼ more" (css/end-screens.css) until the body is
   * scrolled to the end. The sheets are laid out to fit a laptop, a Deck and
   * a TV without scrolling; this is for the phone held sideways.
   */
  _markSheetScroll(sheetId) {
    const body = document.querySelector('#' + sheetId + ' .uf-sheet__body');
    if (!body) return;
    const mark = () => {
      const more = body.scrollHeight - body.clientHeight > 4 && body.scrollTop + body.clientHeight < body.scrollHeight - 4;
      body.dataset.scroll = more ? 'yes' : 'no';
    };
    if (!body._scrollMarked) {
      body._scrollMarked = true;
      body.addEventListener('scroll', mark, { passive: true });
      window.addEventListener('resize', mark);
    }
    requestAnimationFrame(mark);
  }

  _onCollect(count) {
    if (this.raceManager) this.raceManager.collectiblesCount += count;
    this.hud.updateCollectibles(this.collectibleManager.collected, this.collectibleManager.getTotalItems());
    // Slingshot: its coins are money, not a boost; the gates are the boost.
    // (#512: on a regular road the presents stay the 3 s boost; the Tandem
    // Tokens pay through _onTokens and never boost.)
    if (this.isSlingshot && this._slingRun) this._onSlingCoin(count);
    else {
      this.bike.boostTimer = 3; // 3-second speed boost
      const level = this.lobby && this.lobby.selectedLevel;
      const streak = level && level.isTutorial ? 0 : this.collectibleManager.collectedRun();   // #819
      this.achievements.record('boost', { count, streak });   // #401
    }
    // B-4: the boost was silent apart from a pickup beep, so it read as "you
    // collected a thing" rather than "you are now faster". Pitch up.
    this._playBeep(1200, 0.1);
    setTimeout(() => this._playBeep(1600, 0.08), 80);
    setTimeout(() => this._playBeep(2000, 0.12), 160);

    // Analytics: collectible ride event
    analytics.trackRideEvent('collectible', this.bike.distanceTraveled, {
      collectible_type: this.lobby.selectedLevel?.collectibles || 'presents',
    });
  }

  _checkAchievements(dt) {
    // One state object, reused every frame (no per-frame allocation here).
    const state = this._achFrameState || (this._achFrameState = {});
    state.distance = this.bike.distanceTraveled;
    state.cumulativeDistance = this.achievements.getCumulativeDistance();
    state.speed = this.bike.speed;
    state.dt = dt;
    const bot = this._botRideId();   // #644 · a player bot counts as the other rider
    state.offsetScore = this.sharedPedal ? this.sharedPedal.offsetScore : (bot && this._botSync ? this._botSync.offsetScore : 0);
    state.collectibles = this.collectibleManager ? this.collectibleManager.collected : 0;
    state.totalCollectibles = this.collectibleManager ? this.collectibleManager.getTotalItems() : 0;
    state.finishedLevel = null;
    state.levelId = this.lobby && this.lobby.selectedLevel ? this.lobby.selectedLevel.id : null;   // where a best was set
    // (a bot ride counts as multiplayer at the finish only: Team Player is the whole ride's safe riding, not the
    // first upright seconds)
    state.isMultiplayer = this.mode !== 'solo';
    state.safePct = 0;
    Object.assign(state, this.achievements.rideFrame(dt, this));   // #401: off-road, centre strip, boost chain, steady hands

    if (this.contributionTracker) {
      const summary = this.contributionTracker.getSummary();
      if (summary.mode === 'solo') {
        state.safePct = summary.solo.safePct;
      } else {
        state.safePct = Math.max(summary.captain.safePct, summary.stoker.safePct);
      }
    }

    this.achievements.check(state);
  }

  /** Every unlock, from any source (a frame, a finish, a payout, a launch): toast + badges. */
  _onAchievementEarned(a) {
    showAchievementToast(a);
    // #657 · the result card shows the badges this ride unlocked.
    if (this._rideUnlocks) this._rideUnlocks.push({ icon: a.icon || '🏅', name: a.name || '' });
    this._updateBadges();
    // #666: a held one earned after the end sheet went up (the finish's own check) updates its count.
    if (this.achievements && this.achievements.guestPass) {
      const vic = document.getElementById('victory-overlay');
      const go = document.getElementById('gameover-overlay');
      if (vic && vic.classList.contains('visible')) this._updateCtaButtons('victory');
      if (go && go.style.display === 'flex') this._updateCtaButtons('gameover');
    }
    try {
      analytics.trackEvent('achievement_earned', {
        achievement_id: a.id,
        ride_id: analytics.getCurrentRideId(),
      });
    } catch {}
  }

  _checkFinishAchievements() {
    const level = this.lobby.selectedLevel;
    const bot = this._botRideId();   // #644 · a Solo Flight ride: the bot is the partner
    // #401: the ride's metres reach the lifetime distance through the payout
    // ('ride' event, js/economy-mode.js), crashed and abandoned rides included.
    const state = {
      distance: this.bike.distanceTraveled,
      cumulativeDistance: this.achievements.getCumulativeDistance(),
      speed: 0,
      dt: 0,
      offsetScore: 0,
      collectibles: this.collectibleManager ? this.collectibleManager.collected : 0,
      totalCollectibles: this.collectibleManager ? this.collectibleManager.getTotalItems() : 0,
      finishedLevel: level.id,
      bikeKey: this.lobby.rideBikeKey(),
      raceDistance: level.distance,
      crashes: this.raceManager ? this.raceManager.crashCount : 0,
      restarts: this.raceManager ? this.raceManager.restartCount : 0,
      isMultiplayer: this.mode !== 'solo' || !!bot,
      safePct: this.contributionTracker ? (() => {
        const s = this.contributionTracker.getSummary();
        if (this.mode === 'solo') return s.solo.safePct;
        return this.mode === 'captain' ? s.captain.safePct : s.stoker.safePct;
      })() : 0,
      syncDuration: 0,
    };

    // F-1 · the loops the plan built. Read from the local stores, so they work
    // signed out; the pair numbers come from the server panel when there is one.
    if (level.isDaily && level.key) {
      const store = browserStore();
      const mode = this._dailyRunMode();
      const partnerKey = this._partnerKey();
      state.dailyStreak = mode === 'pair' && partnerKey
        ? computePairStreak(store, partnerKey, level.key).current
        : computeStreak(store, level.key).current;
    }
    if (bot) {
      // no server partner: the bot's pair stats live on this device (Regulars, 5K Together)
      let pair;
      try { pair = recordBotRide(localStorage, bot, this.bike.distanceTraveled); }
      catch { pair = { rides: 1, distance: this.bike.distanceTraveled || 0 }; }   // storage blocked: this ride only
      state.pairRides = pair.rides;
      state.pairDistanceKm = pair.distance / 1000;
    } else if (this.mode === 'local') {
      // #609 · a couch pair with a signed-in Player 2: the record fetched when the
      // ride started, plus this ride when it is being posted. Unsigned P2: none.
      const couch = this._couchPair();
      const cache = this._couchPairCache;
      if (couch && cache && cache.key === couch.withKey) {
        const rs = this.raceManager ? this.raceManager.getSummary(this.bike.distanceTraveled) : null;
        const willPost = !!rs && rs.timeMs >= 30000 && !!getEditionRules().postScores;
        Object.assign(state, pairStatsForFinish(cache.pair, { willPost, distanceM: rs ? rs.distance : 0 }));
      }
    } else if (this._lastPairSummary) {
      state.pairRides = this._lastPairSummary.rides || 0;
      state.pairDistanceKm = (this._lastPairSummary.distance || 0) / 1000;
    }

    // #401: medal, best, difficulty, co-op partner, Tourist, the pair's weeks.
    const outcome = this._lastRecordOutcome || {};
    const partnerKey = this._partnerKey();
    Object.assign(state, {
      ref: this.raceManager,
      medal: outcome.medal || null,
      newBest: !!outcome.isNewBest,
      difficulty: level.fixedDifficulty || this.lobby.selectedDifficulty,
      isCoop: this.mode === 'captain' || this.mode === 'stoker' || this.mode === 'local' || !!bot,
      partnerKey,
      partnerLabel: this._partnerLabel(),   // shown on Regulars and 5K Together
      touristFinished: !!(this.isTourist || this._touristRoute),
      pairWeekStreak: partnerKey ? computePairStreak(browserStore(), partnerKey, level.key || playDayKey()).current : 0,
    });
    // #500 · Look, No Thumbs: earned by each rider on THIS device who steered the
    // whole ride by controller gyro (local co-op: either seat; online: your own).
    state.gyroOnly = [this.balanceCtrl, this.mode === 'local' ? this.balanceCtrlP2 : null]
      .some(bc => !!bc && gyroOnlySteer(bc.steerFrames));
    this.achievements.finish(state);
    this._seatFinish();
    if (this.lobby) this.lobby._linkPromptDue = true;   // #612: back in the lobby, maybe "Link Discord"
  }

  /**
   * #887 · end the open analytics ride row, if there is one, with what the ride
   * knows so far (distance, checkpoints, crashes, this seat's pedalling). Every
   * way out of a ride other than the finish screen comes through here.
   * reason: the abandon_reason, or null for a finished ride (the tutorial's end).
   * extra: fields that win over the ones read here (duration_ms, ...).
   */
  _closeRideAnalytics(reason, extra = {}) {
    if (!analytics.getCurrentRideId()) return;
    const distance = this.bike ? this.bike.distanceTraveled || 0 : 0;
    const row = reason ? { completed: false, abandon_reason: reason } : { completed: true };
    row.distance = distance;
    try {
      const rm = this.raceManager;
      if (rm && typeof rm.getSummary === 'function') {
        const s = rm.getSummary(distance);
        Object.assign(row, {
          checkpoints_passed: s.checkpointsPassed, checkpoints_total: s.checkpointsTotal,
          collectibles: s.collectibles, collectibles_total: s.collectiblesTotal || 0,
          crash_count: s.crashes, timeout_count: s.timeoutCount || 0, restarts: s.restarts,
        });
      }
      const ct = this.contributionTracker;
      const c = ct && typeof ct.getSummary === 'function' ? ct.getSummary() : null;
      const mine = c ? (c.mode === 'solo' ? c.solo : c[this.mode] || c.captain) : null;
      if (mine) {
        Object.assign(row, {
          pedal_taps: mine.totalTaps, pedal_correct: mine.correctTaps, pedal_wrong: mine.wrongTaps,
          max_speed: c.maxSpeed, avg_speed: c.avgSpeed,
        });
      }
    } catch { /* the row still closes with its distance */ }
    analytics.endRide({ ...row, ...extra });
  }

  /**
   * Everyone on this ride, for analytics (Pete 2026-11-09): seat, role or team,
   * controller, and the seat's own sign-in token (the server reads the account
   * from it). Player 1 is the game's account; seats 2–4 their own sign-ins.
   * An online partner is not a seat: their own game logs their ride.
   */
  _rideSeats(versus) {
    const label = (input) => {
      try {
        const l = input && input._slot && input._slot.controllerLabel;
        if (!l) return null;
        const info = ControllerRegistry.identifyFromGamepadId(l);
        return info ? info.driverName : l;
      } catch (e) { return null; }
    };
    const token = (n) => {
      try {
        if (n === 1) return (this.lobby && this.lobby.auth && this.lobby.auth.isLoggedIn() && this.lobby.auth.token) || undefined;
        const a = this.lobby && this.lobby.seatAccounts && this.lobby.seatAccounts.get(n);
        return (a && a.token) || undefined;
      } catch (e) { return undefined; }
    };
    const seats = [];
    try {
      if (versus && this.versusRigs) {
        for (const rig of this.versusRigs) {
          for (const m of rig.members) {
            const n = m.n || (m.isP1 ? 1 : null);
            if (!n) continue;
            const bot = m.type === 'bot';
            seats.push({ seat: n, role: 'versus', team: rig.id, input_type: m.type || null,
              controller: bot ? null : (label(m.input) || m.label || null), account_token: bot ? undefined : token(n) });
          }
        }
      } else {
        const local = this.mode === 'local';
        seats.push({ seat: 1, role: local ? 'captain' : this.mode, input_type: analytics.getInputMethod() || null,
          controller: label(this.input), account_token: token(1) });
        if (local && this.inputP2) {
          seats.push({ seat: 2, role: 'stoker', input_type: this.inputP2.slotId ? 'gamepad' : null,
            controller: label(this.inputP2), account_token: token(2) });
        }
      }
    } catch (e) { /* analytics only */ }
    return seats;
  }

  /** #612 · the account signed in on local seat 2 (Player 2), or null. */
  _seatAccount() {
    if (this.mode !== 'local' || !this.lobby || !this.lobby.seatAccounts) return null;
    try { return this.lobby.seatAccounts.get(2); } catch (e) { return null; }
  }

  /** #609 · local co-op with a signed-in Player 2 (js/couch-pair.js), or null. */
  _couchPair() {
    const auth = this.lobby && this.lobby.auth;
    const p1 = auth && auth.isLoggedIn() && auth.user ? auth.user.serverId : null;
    let deviceId = null;
    try { deviceId = analytics.getDeviceId(); } catch (e) {}
    return couchPair({ mode: this.mode, seatAccount: this._seatAccount(), p1ServerId: p1, deviceId });
  }

  /** #609 · the couch pair's server record, asked by whoever submits the ride. */
  async _fetchCouchPair(couch) {
    try {
      if (couch.submitAs === 'p1') return await this.lobby.auth.fetchPair(couch.withKey);
      return await this.lobby.seatAccounts.fetchPair(2, couch.withKey);
    } catch (e) { return null; }
  }

  /** #609 · at the ride's start, so the finish's Regulars / 5K Together have the pair's numbers. */
  _prefetchCouchPair() {
    this._couchPairCache = null;
    const couch = this._couchPair();
    if (!couch) return;
    this._fetchCouchPair(couch).then((pair) => {
      if (pair && this._couchPair() && this._couchPair().withKey === couch.withKey) this._couchPairCache = { key: couch.withKey, pair };
    });
  }

  /**
   * #612 · a signed-in Player 2 earns their own achievements from this ride
   * (js/seat-achievements.js): the same finish, their own lifetime stats, their
   * partner is Player 1. They go up with the score submit under P2's sign-in.
   */
  _seatFinish() {
    this._seatNewAchievements = {};
    const acc = this._seatAccount();
    if (!acc || !this.lobby.seatAchievements) return;
    const me = this.lobby.auth && this.lobby.auth.user;
    const s = {
      ...(this.achievements.lastFinishState || {}),
      partnerKey: me && me.serverId ? String(me.serverId) : 'local:p1',
      gyroOnly: !!this.balanceCtrlP2 && gyroOnlySteer(this.balanceCtrlP2.steerFrames),
    };
    const fresh = this.lobby.seatAchievements.finish(acc.user.id, s, { today: playDayKey(), demo: !!this.achievements.demo });
    this._seatNewAchievements[2] = fresh.map((a) => a.id);
    for (const a of fresh) showInfoToast(a.icon, `${acc.user.name} · ${a.name}`, a.desc);
  }

  _updateBadges() {
    this._sendProfile();
  }


  _recalibrateTilt() {
    if (this.input.motionEnabled) {
      this.input.startTiltCalibration();
    }
    if (this.input.gyroConnected) {
      this.input.calibrateGyro();
    }
    // Flash the calibrate overlay briefly
    const flash = document.getElementById('calibrate-flash');
    if (flash) {
      flash.style.display = 'block';
      setTimeout(() => { flash.style.display = 'none'; }, 800);
    }
  }

  _getFrameColor(presetData) {
    if (!presetData) return '#888888';
    const entry = presetData['Cylinder006_cycle_0'];
    return entry?.color || '#888888';
  }

  _sendProfile() {
    if (!this.net || !this.net.connected) return;
    const profile = { achievements: this.achievements.getEarned() };
    if (this.lobby.auth && this.lobby.auth.isLoggedIn()) {
      const user = this.lobby.auth.getUser();
      if (user) {
        if (user.avatar) profile.avatar = user.avatar;
        if (user.name) profile.name = user.name;
        if (user.serverId) profile.serverId = user.serverId;
      }
    }
    // Anonymous players have no name — show a friendly label to the partner. (#312)
    if (!profile.name) profile.name = GUEST_NAME;
    // (2026-11-17: no device id here any more. A guest's pair record is keyed by the guest key
    // the relay gives the partner; device ids open a guest's history, so they stay private.)
    profile.bikeColor = this._getFrameColor(this.lobby.selectedPreset);
    profile.look = lookToWire(getP1Look());   // #548: my goose, for the partner's screen
    if (this.lobby.roomProfileFields) Object.assign(profile, this.lobby.roomProfileFields());   // PR #397 M1
    this.net.sendProfile(profile);
  }

  /**
   * Begin the cinematic finish: a stylized slow-motion swing around the
   * bike that ends on a tight artistic close-up of the front of the
   * frame. The victory overlay is held back until the camera move
   * completes.
   */
  _startFinishCinematic(fromRemote = false) {
    this.state = 'finishCinematic';
    this._syncRideFinished();   // now: this frame is still to be drawn
    this._finishFromRemote = fromRemote;
    this.hud.hideTimer();
    // Briefly damp the chase cam's residual shake so the cinematic
    // starts from a clean pose.
    if (this.chaseCamera) this.chaseCamera.shakeAmount = 0;
    // #478 · Grandma's 3D house stands on the bike's right at the finish: swing
    // round the left so the camera never passes through it.
    this._finishCinematic = new FinishCameraAnimation(this.camera, this.bike, { via: this._finishSwingSide() });
    // #478 · the ride's presents fly off the bike into the pile at Grandma's
    // (Grandma's and Today's Road only; World says no elsewhere).
    if (this.world && this.bike) this.world.startPresentStack(this._presentsForStack(fromRemote), this.bike.position);
    if (this.isTourist && this._touristRoute && !this._touristRoute.explore) this._touristCelebrate();   // #802
  }

  /**
   * #802 (Pete, 2026-11-18: "Need a celebration when you reach the destination"). Confetti from the foot
   * of the beam and from the bike, the beam flaring, the geese honking, a fanfare.
   */
  _touristCelebrate() {
    const world = /** @type {any} */ (this.world);
    if (world && world.celebrate) world.celebrate(this.bike ? this.bike.position : null);
    if (this.recorder && this.recorder.restartBuffer) this.recorder.restartBuffer();   // the clip of the arrival starts here
    if (this.audioEngine) {
      this.audioEngine.honkBurst(4);
      setTimeout(() => { if (this.state === 'finishCinematic' && this.audioEngine) this.audioEngine.honkBurst(3); }, 1200);
    }
    const notes = [MOTIF.C5, MOTIF.E5, MOTIF.G5, MOTIF.C5 * 2, MOTIF.G5, MOTIF.C5 * 2];
    notes.forEach((f, i) => setTimeout(() => this._playChime(f, i === notes.length - 1 ? 0.9 : 0.24), i * 130));
    try { analytics.trackEvent('tourist_celebrate', {}); } catch {}
  }

  /**
   * #802 (Pete: "the pan around the scenic landmark maybe as rising up in the sky from the pan in front
   * of the completion"). When the finish swing has come round to the front of the bike, the camera goes
   * on from there: up into the sky, panning round the place. Any key or a click moves on to the end screen.
   * @returns {boolean} true when the rise has started (a ride with a destination, in a tiles world)
   */
  _startArrivalOrbit() {
    const world = /** @type {any} */ (this.world);
    const plan = this._touristRoute;
    const place = this.isTourist && world ? world.destination : null;
    if (!place || !plan || plan.explore || !this.bike) return false;
    this._arrivalOrbit = new ArrivalOrbit(this.camera, place, this.bike.position, {
      clear: world.viewOpen ? (a, b) => world.viewOpen(a, b) : null,
      view: plan.view || null,
    });
    this._arrivalStill = null;
    this._arrivalSkip = false;
    this._arrivalEnd = this._arrivalOrbit.end;   // (where the rise was sent, and why: read by the live checks)
    const skip = () => { this._arrivalSkip = true; };
    this._arrivalSkipOff = () => { window.removeEventListener('keydown', skip); window.removeEventListener('pointerdown', skip); };
    window.addEventListener('keydown', skip);
    window.addEventListener('pointerdown', skip);
    return true;
  }

  _updateArrivalOrbit(dt) {
    const orbit = this._arrivalOrbit;
    const slowDt = dt * 0.18;
    if (this.bike) {
      const neutralPedal = { crankAngle: this.bike.crankAngle, braking: false, acceleration: 0, wobble: 0 };
      this.bike.update(neutralPedal, { leanInput: 0, gyroActive: false }, slowDt, true, false);
    }
    if (this.world) {
      this.world.update(this.bike.position, this.bike.roadD, slowDt, null, dt);
      this.world.updateFinishFx(dt);
    }
    // (a controller's A moves on too)
    if (orbit.elapsed > 1 && typeof navigator !== 'undefined' && navigator.getGamepads) {
      for (const p of navigator.getGamepads()) if (p && p.buttons && p.buttons[0] && p.buttons[0].pressed) this._arrivalSkip = true;
    }
    const done = orbit.update(dt) || (this._arrivalSkip && orbit.elapsed > 1);
    this.renderer.render(this.scene, this.camera);
    this._recordArrivalFrame();
    if (!done) return;
    this._arrivalStill = this._captureArrivalStill();
    // (the clip is cut here, at the top of the rise: the end screen offers it)
    if (this.recorder && this.recorder.holdClip) this.recorder.holdClip();
    this._arrivalOrbit = null;
    if (this._arrivalSkipOff) { this._arrivalSkipOff(); this._arrivalSkipOff = null; }
    this._arrivalHold = true;          // the camera stays up there behind the end screen
    if (this.chaseCamera) this.chaseCamera.initialized = false;
    this._showVictory(this._finishFromRemote);
  }

  /** #802 · the clip recorder gets the arrival's frames too (it only ever saw the ride). */
  _recordArrivalFrame() {
    if (!this.recorder || !this.recorder.buffering) return;
    try { this.recorder.composite({ ...this._buildRecordState(this.sharedPedal || this.pedalCtrl), plain: true }); } catch { /* a clip is a nicety */ }
  }

  /** SHARE CLIP on the end screen: the arrival's clip, in the same preview as a clip taken mid-ride. */
  _touristShareClip() {
    if (this.state !== 'victory' || !this.recorder || !this.recorder.showHeldClip) return;
    this.recorder.showHeldClip();
  }

  /** The picture on the end screen: the frame just drawn, from the top of the rise. */
  _captureArrivalStill() {
    try {
      const src = this.renderer.domElement;
      if (!src.width || !src.height) return null;
      const w = Math.min(960, src.width), h = Math.max(1, Math.round(w * src.height / src.width));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(src, 0, 0, w, h);
      return c.toDataURL('image/jpeg', 0.82);
    } catch { return null; }
  }

  /** The picture of the place, on top of the end screen's numbers (with who the imagery is from). */
  _touristPostcardHtml() {
    const plan = this._touristRoute;
    if (!plan || !this._arrivalStill || this._touristLeaving) return '';
    const world = /** @type {any} */ (this.world);
    const place = plan.to || plan.from;
    return '<figure class="tourist-postcard"><img alt="" src="' + this._arrivalStill + '">' +
      '<figcaption><b>' + this._escapeHtml(place.label || '') + '</b><span>' + this._escapeHtml((world && world.attribution) || 'Google') + '</span></figcaption></figure>';
  }

  /** The end screen's buttons on a Map Tourist ride: ride it again, another place, keep exploring. */
  _touristEndButtons(playAgainBtn) {
    const on = !!this._touristRoute && this.isTourist;
    const leaving = !!this._touristLeaving;
    if (playAgainBtn) {
      playAgainBtn.textContent = on ? 'RIDE IT AGAIN' : 'PLAY AGAIN';
      playAgainBtn.style.display = leaving ? 'none' : '';
    }
    const another = document.getElementById('btn-tourist-another');
    const explore = document.getElementById('btn-tourist-explore');
    if (another) another.style.display = on && this.mode === 'solo' && !this.net ? '' : 'none';
    const clip = document.getElementById('btn-tourist-clip');
    if (clip) {
      // (it is ready a moment after the end screen opens: the recorder says when)
      const ready = () => { clip.style.display = on && !leaving && this.state === 'victory' && this.recorder && this.recorder.hasHeldClip ? '' : 'none'; };
      ready();
      if (this.recorder) this.recorder.onHeldClip = () => { ready(); if (this._overlayFocus && clip.style.display === '') { try { focusResult(this._overlayFocus, document.getElementById('victory-sheet'), { primary: this._overlayFocus.current || playAgainBtn }); } catch { /* the mouse still reaches it */ } } };
    }
    if (explore) {
      explore.style.display = on && !this.net ? '' : 'none';
      /** @type {any} */ (explore).variant = leaving ? 'accent' : 'primary';
    }
    return leaving ? explore : playAgainBtn;
  }

  /** ANOTHER PLACE: back to the Map Tourist start screen. */
  _touristAnotherPlace() {
    if (this.state !== 'victory' || !this._touristRoute) return;
    this._hideVictory();
    analytics.setPage('lobby');
    this._returnToLobby();
    try { this.lobby._pendingMode = 'solo'; this.lobby._openTouristStep(); } catch (e) { console.warn('[Tourist] another place', e); }
  }

  /**
   * KEEP EXPLORING. After arriving: the ride to the place is done, and from here it is an open ride
   * round it (no beam, no finish, distance ridden counts). From the end screen of an open ride: back
   * on the bike where it was.
   */
  _touristKeepExploring() {
    const plan = this._touristRoute;
    const world = /** @type {any} */ (this.world);
    const b = this.bike;
    if (!plan || !this.isTourist || !world || !b || this.net || this.state !== 'victory') return;
    const arrived = !this._touristLeaving;
    this._hideVictory();
    if (arrived && !plan.explore) {
      this._touristRoute = { ...plan, explore: true, exploreFrom: plan.to, route: { ...plan.route, capped: false }, headline: 'Exploring ' + shortPlace(plan.to && plan.to.label) };
      this._touristGoalM = Infinity;
      this._touristDest = null;
      if (world.setDestination) world.setDestination(null);
      if (world.setMaxRadius) world.setMaxRadius(Math.hypot(b.position.x, b.position.z) + TOURIST_MAX_RADIUS_M);
      this._touristOdo = new TouristOdometer({});
      this._touristOdo.rebase(b.position.x, b.position.z, b.distanceTraveled);
      if (this.raceManager) this.raceManager.finishTime = 0;   // (the clock runs on: the end screen of the exploring shows all of it)
      // (no second finish: a restart from here is an open ride, and it pays like one)
      if (this._touristLevel) Object.assign(this._touristLevel, { distance: 100000, checkpointInterval: 100000, payCapM: b.distanceTraveled + OPEN_WORLD_PAY_CAP_M });
      try { analytics.trackEvent('tourist_keep_exploring', {}); } catch {}
    }
    b.speed = 0;
    this.state = 'playing';
    this.quickMenu.setVisible(true);
    if (this.chaseCamera) this.chaseCamera.initialized = false;
    this._prevTouristGoalText = null;
    this._showTouristGoal();
  }

  /**
   * Leaving an open ride (one place, nowhere to arrive) shows the end screen first: what was ridden,
   * and the same ways on. Rides in a room, and rides that have not gone anywhere, just leave.
   */
  _touristEndOnLeave() {
    const plan = this._touristRoute;
    if (!plan || !plan.explore || !this.isTourist || this.net || this.state !== 'playing' || !this.raceManager || !this.bike) return false;
    if (!(this.bike.distanceTraveled > 20) || this.bike.fallen) return false;
    this._closePause();
    this._touristLeaving = true;
    this._showVictory(false);
    return true;
  }

  /** #478 · the finish swing goes round the left where Grandma's house stands on the right. */
  _finishSwingSide() {
    return this.world && this.world._grandmaFinish ? -1 : 1;
  }

  /**
   * #478 · how many presents go on Grandma's pile: this ride's collected
   * count. The stoker takes the captain's authoritative tally when it has it.
   */
  _presentsForStack(fromRemote = false) {
    const remote = fromRemote && this._remoteFinishStats && this._remoteFinishStats.raceSummary;
    if (remote && typeof remote.collectibles === 'number') return remote.collectibles;
    if (this.raceManager) return this.raceManager.collectiblesCount || 0;
    return this.collectibleManager ? this.collectibleManager.collected : 0;
  }

  /**
   * Drive the finish-line cinematic: slow-mo bike physics, full-rate
   * camera move, then hand off to _showVictory when the sequence ends.
   */
  _updateFinishCinematic(dt) {
    if (this._arrivalOrbit) { this._updateArrivalOrbit(dt); return; }   // #802
    const cinematic = this._finishCinematic;
    if (!cinematic) {
      this._showVictory(this._finishFromRemote);
      return;
    }

    const slowDt = dt * cinematic.getTimeScale();

    // Let the bike roll out under its own friction with neutral input
    // so wheels and pedals keep turning briefly into the slow-motion.
    if (this.bike) {
      const neutralPedal = { crankAngle: this.bike.crankAngle, braking: false, acceleration: 0, wobble: 0 };
      const neutralBalance = { leanInput: 0, gyroActive: false };
      this.bike.update(neutralPedal, neutralBalance, slowDt, true, false);
      this._keepOutOfHouse(this.bike, slowDt);   // #907
    }

    // Keep the world streaming so terrain/scenery don't pop while the
    // bike rolls forward, but at slow-motion pace. Grandma (#475) keeps real
    // time, so she can walk to the finish line before the front view lands.
    if (this.world) {
      this.world.update(this.bike.position, this.bike.roadD, slowDt, null, dt);
    }
    if (this.grassParticles) {
      this.grassParticles.update(this.bike, slowDt);
      if (this.gustVisual) this.gustVisual.update(this.bike, slowDt);
    }

    // Camera moves at real time so the cinematic timing is consistent
    // regardless of the bike's slow-mo wind-down. So does the present pile.
    const done = cinematic.update(dt);
    if (this.world) this.world.updateFinishFx(dt);

    this.renderer.render(this.scene, this.camera);
    if (this.isTourist) this._recordArrivalFrame();   // #802: the arrival is in the clip

    if (done) {
      cinematic.cleanup();
      this._finishCinematic = null;
      // Reset chase cam so a future race doesn't snap from the
      // close-up pose.
      if (this.chaseCamera) this.chaseCamera.initialized = false;
      if (this._startArrivalOrbit()) return;   // #802: Map Tourist goes up for a look at the place first
      this._showVictory(this._finishFromRemote);
    }
  }

  /**
   * #878 · the ride is over: pedals leave for the fly-around and the victory
   * card, in every mode that reaches them. Write-on-change (#390).
   */
  _syncRideFinished() {
    const finished = this.state === 'finishCinematic' || this.state === 'victory';
    if (finished === this._rideFinishedShown) return;
    this._rideFinishedShown = finished;
    document.body.classList.toggle('ride-finished', finished);
  }

  _showVictory(fromRemote = false) {
    // Slingshot: reaching the stage goal pays out on its own results screen.
    if (this.isSlingshot) { this._endSlingRun('goal'); return; }
    this._keepTouristLevel();
    this._closePause();   // #459
    this.state = 'victory';
    this.hud.hideTimer();
    // The quick menu sits above the result overlays, so retire it with the ride.
    this.quickMenu.setVisible(false);
    const overlay = document.getElementById('victory-overlay');
    overlay.classList.add('visible');

    const level = this.lobby.selectedLevel;
    // Victory title includes role in multiplayer
    const victoryTitle = document.getElementById('victory-title');
    if (this.mode === 'local') {
      victoryTitle.textContent = 'YOU BOTH MADE IT!';
    } else if (this.mode === 'captain' || this.mode === 'stoker') {
      victoryTitle.textContent = 'YOU MADE IT ' + this.mode.toUpperCase() + '!';
    } else {
      victoryTitle.textContent = 'YOU MADE IT!';
    }
    document.getElementById('victory-destination').textContent =
      level.icon + ' ' + level.name;

    { const sh = /** @type {any} */ (document.getElementById('victory-sheet')); if (sh) sh.heading = victoryTitle.textContent; }   // #428 kit sheet
    { const u = document.getElementById('victory-unlocked'); if (u) { u.replaceChildren(); u.hidden = true; u.classList.remove('icons-only'); } }

    // Animated chromakey destination video at top of victory screen
    this._startVictoryVideo(level);

    // Build stats
    const statsEl = document.getElementById('victory-stats');
    statsEl.innerHTML = '';

    // Use remote authoritative stats on stoker side, local stats otherwise
    let summary, contribData;
    if (fromRemote && this._remoteFinishStats) {
      summary = this._remoteFinishStats.raceSummary;
      contribData = this._remoteFinishStats.contribSummary;
      // Per-side fix: the captain's raceSummary carries the captain's own
      // inputSource, which the stoker would otherwise display as if it were
      // theirs (#196). Steering source is strictly local — it's never sent
      // over the wire because BalanceController.getSteerSource() only sees
      // the frames accumulated on this side. Overwrite with the stoker's
      // own value here so the victory screen's input-source row matches
      // what this player actually used.
      if (this.mode === 'stoker' && this.balanceCtrl) {
        summary = { ...summary, inputSource: this.balanceCtrl.getSteerSource() };
      }
    } else if (this.raceManager) {
      this.raceManager.inputSource = this.balanceCtrl.getSteerSource();
      summary = this.raceManager.getSummary(this.bike.distanceTraveled);
      contribData = this.contributionTracker ? this.contributionTracker.getSummary() : null;
    }

    if (summary) {
      const collectIcon = '\uD83C\uDF81'; // 🎁
      const distStr = summary.distance >= 1000 ? (summary.distance / 1000).toFixed(2) + ' km' : summary.distance + ' m';

      // Build left and right column stats
      const left = [
        { icon: '\u23F1\uFE0F', value: summary.timeFormatted, label: 'Time' },          // ⏱️ Time
        { icon: '\uD83D\uDEB4', value: distStr, label: 'Distance' },                         // 🚴 Distance
      ];
      const inputSourceEmoji = { keyboard: '\uD83D\uDCBB', gamepad: '\uD83D\uDD79\uFE0F', motion: '\uD83D\uDCF1', 'gamepad-gyro': '\uD83C\uDFAE' };
      const diffNames = { chill: 'Chill', adventurous: 'Adventurous', daredevil: 'Daredevil', tutorial: 'Tutorial' };
      const diffName = diffNames[this.lobby.selectedDifficulty] || this.lobby.selectedDifficulty;
      left.push({ icon: '\u26A1', value: diffName, label: 'Difficulty', words: true }); // ⚡ Difficulty
      const right = [
        { icon: '\u2601\uFE0F', value: summary.checkpointsPassed + '/' + summary.checkpointsTotal, label: 'Checkpoints' }, // ☁️ Checkpoints
      ];
      if (summary.collectibles > 0) {
        right.push({ icon: collectIcon, value: '' + summary.collectibles, label: 'Presents' });
      }
      // #512 · Tandem Tokens taken of the road's total (the tally below pays them).
      if (summary.tokensTotal > 0) {
        right.push({ icon: '\uD83E\uDE99', value: (summary.tokens || 0) + '/' + summary.tokensTotal, label: 'Tokens' });
      }
      // Top grid shows a single input source for solo / online MP. In local
      // mode we skip it here because the contribution breakdown below shows
      // BOTH players' input sources per-column (no need to duplicate P1's).
      if (this.mode !== 'local' && summary.inputSource && summary.inputSource !== 'none') {
        const inputSourceNames = { keyboard: 'Keyboard', gamepad: 'Joystick', motion: 'Phone tilt', 'gamepad-gyro': 'Gyro' };
        right.push({ icon: inputSourceEmoji[summary.inputSource] || '', value: inputSourceNames[summary.inputSource] || summary.inputSource, label: 'Steering', words: true });
      }

      // Solo performance stats
      let soloStats = null;
      if (contribData) {
        if (contribData.mode !== 'multiplayer') {
          const solo = contribData.solo;
          const pedalPct = solo.totalTaps > 0 ? Math.round((solo.correctTaps / solo.totalTaps) * 100) : 0;
          left.push({ icon: '\uD83E\uDDB6', value: pedalPct + '%', label: 'Pedalling' });       // 🦶 Pedal accuracy
          right.push({ icon: '\u2696\uFE0F', value: solo.safePct + '%', label: 'Balance' });   // ⚖️ Balance
        } else {
          soloStats = contribData;
        }
      }

      // A grid of kit <uf-stat>s (#428): icon, value and what it measures.
      // #512: the geese, crash and restart counts sit in the grid too (each
      // used to be a full-width row under it, which pushed the tally off a
      // 1280×800 screen).
      // words: a word, not a number ("Adventurous"): a size that fits its cell on a TV (Steam playtest 2026-11-07)
      // Escaped: the values can come from the captain's client (stoker side).
      const esc = (v) => this._escapeHtml(v);
      const stat = (x) => '<uf-stat icon="' + esc(x.icon) + '" value="' + esc(x.value) + '" label="' + esc(x.label) + '"' + (x.words ? ' data-words' : '') + '></uf-stat>';
      // (a Map Tourist ride has no difficulty and no checkpoints to report)
      const cells = [...left, ...right].filter((x) => !this._touristRoute || (x.label !== 'Difficulty' && x.label !== 'Checkpoints'));
      // Geese scattered (#363). Only shown when some were actually startled,
      // so a rider who kept to the road doesn't get a "0" they can't read.
      const geeseScattered = this.geeseManager ? this.geeseManager.getDisruptedCount() : 0;
      if (geeseScattered > 0) cells.push({ icon: '🪿', value: '' + geeseScattered, label: 'Geese scattered' });
      if (summary.crashes > 0) cells.push({ icon: '\uD83D\uDCA5', value: '' + summary.crashes, label: 'Crashes' });
      if (summary.restarts > 0) cells.push({ icon: '\uD83C\uDFC1', value: '' + summary.restarts, label: 'Restarts' });
      let html = '<div class="victory-stats-grid">' + cells.map(stat).join('') + '</div>';

      // Perfect ride
      if (!(summary.crashes > 0)) {
        html += '<div class="victory-stat victory-perfect">\u2B50 No Crashes! \u2B50</div>';
      }
      // B-3 \u00B7 the ride you just did, measured against the rides you have done
      // before. This is the whole reason to press START RIDE a second time.
      html += this._buildRecordHtml(summary, fromRemote);
      // D-3 · and, on Today's Road, the thing you can send to someone.
      html += this._buildDailyStripHtml(summary, level);
      // E-7 · on a tourist ride, what the ride was about.
      if (this._touristRoute) html += this._touristVictoryHtml(summary.distance);
      // #657 · what the result card will say, if this finish has something to share.
      this._shareCardData = this._dailyStripText ? this._resultCardData(summary, level) : null;

      statsEl.innerHTML = this._touristPostcardHtml() + html;

      // Multiplayer contribution breakdown (online captain/stoker OR local co-op)
      if (soloStats && soloStats.mode === 'multiplayer') {
        const contrib = soloStats;
        const isLocal = this.mode === 'local';
        // In local mode we know both players' input sources because both
        // InputManagers live on this machine; in online mode we only know
        // our own side's, so the partner column is left without an icon.
        const p1SteerSource = this.balanceCtrl ? this.balanceCtrl.getSteerSource() : 'none';
        const p2SteerSource = (isLocal && this.balanceCtrlP2) ? this.balanceCtrlP2.getSteerSource() : 'none';
        const sourceIcon = (src) => {
          if (!src || src === 'none') return '';
          return inputSourceEmoji[src] || '';
        };
        const captainLabel = isLocal ? 'P1 CAPTAIN' : 'CAPTAIN';
        const stokerLabel = isLocal ? 'P2 STOKER' : 'STOKER';
        const p1SourceRow = isLocal && p1SteerSource !== 'none'
          ? '<div>' + sourceIcon(p1SteerSource) + ' <strong>' + p1SteerSource + '</strong></div>'
          : '';
        const p2SourceRow = isLocal && p2SteerSource !== 'none'
          ? '<div>' + sourceIcon(p2SteerSource) + ' <strong>' + p2SteerSource + '</strong></div>'
          : '';
        // Numbers only: on the stoker side these come from the captain's client.
        const num = (v) => { const x = Number(v); return Number.isFinite(x) ? Math.round(x) : 0; };
        const side = (c) => ({ overallPct: num(c && c.overallPct), totalTaps: num(c && c.totalTaps), safePct: num(c && c.safePct), onRoadPct: num(c && c.onRoadPct) });
        const cap = side(contrib.captain), stk = side(contrib.stoker);
        const contribDiv = document.createElement('div');
        contribDiv.className = 'victory-contrib';
        contribDiv.innerHTML =
          '<div class="victory-contrib-header">' +
            '<span class="contrib-label captain-label">' + captainLabel + ' ' + cap.overallPct + '%</span>' +
            '<span class="contrib-label stoker-label">' + stokerLabel + ' ' + stk.overallPct + '%</span>' +
          '</div>' +
          '<div class="victory-contrib-bar">' +
            '<div class="contrib-fill-captain" style="width:' + cap.overallPct + '%"></div>' +
            '<div class="contrib-fill-stoker" style="width:' + stk.overallPct + '%"></div>' +
          '</div>' +
          '<div class="victory-contrib-detail">' +
            '<div class="contrib-col">' +
              p1SourceRow +
              '<div>\uD83E\uDDB6 <strong>' + cap.totalTaps + '</strong></div>' +
              '<div>\u2696\uFE0F <strong>' + cap.safePct + '%</strong></div>' +
              '<div>\uD83D\uDEE3\uFE0F <strong>' + cap.onRoadPct + '%</strong></div>' +
            '</div>' +
            '<div class="contrib-col">' +
              p2SourceRow +
              '<div>\uD83E\uDDB6 <strong>' + stk.totalTaps + '</strong></div>' +
              '<div>\u2696\uFE0F <strong>' + stk.safePct + '%</strong></div>' +
              '<div>\uD83D\uDEE3\uFE0F <strong>' + stk.onRoadPct + '%</strong></div>' +
            '</div>' +
          '</div>';
        statsEl.appendChild(contribDiv);
      }
    }

    // Analytics: end ride with full metrics
    if (summary) {
      const contribStats = contribData
        ? (contribData.mode === 'solo' ? contribData.solo
           : contribData[this.mode] || contribData.captain)
        : {};
      const fpsStats = this._getFpsStats();
      analytics.endRide({
        completed: !this._touristLeaving,
        duration_ms: summary.timeMs,
        distance: summary.distance,
        checkpoints_passed: summary.checkpointsPassed,
        checkpoints_total: summary.checkpointsTotal,
        collectibles: summary.collectibles,
        collectibles_total: summary.collectiblesTotal || 0,
        tokens: summary.tokens || 0,                   // #512
        tokens_total: summary.tokensTotal || 0,
        crash_count: summary.crashes,
        timeout_count: summary.timeoutCount || 0,
        restarts: summary.restarts,
        max_speed: contribData ? contribData.maxSpeed : null,
        avg_speed: contribData ? contribData.avgSpeed : null,
        balance_safe_pct: contribStats.safePct,
        balance_danger_pct: contribStats.dangerPct,
        on_road_pct: contribStats.onRoadPct,
        center_pct: contribStats.centerPct,
        avg_lateral_offset: contribStats.avgLateral,
        lean_input_total: contribStats.leanInputTotal,
        lean_correction_total: contribStats.leanCorrectionTotal,
        pedal_taps: contribStats.totalTaps,
        pedal_correct: contribStats.correctTaps,
        pedal_wrong: contribStats.wrongTaps,
        pedal_power: contribStats.totalPower,
        offset_quality: this.sharedPedal ? this.sharedPedal.offsetScore : null,
        contribution_pct: contribStats.overallPct || null,
        dda_assists_offered: this.ddaManager ? this.ddaManager.offeredCount : 0,
        dda_assists_accepted: this.ddaManager ? this.ddaManager.acceptedCount : 0,
        dda_skips_used: this.ddaManager ? this.ddaManager.skipsUsed : 0,
        safety_used: this.safetyMode ? 1 : 0,
        avg_fps: fpsStats.avg_fps,
        min_fps: fpsStats.min_fps,
      });
      // What was actually on for this ride, so fps reports can be split by
      // cause (issue #390) — the rides table has no columns for these.
      analytics.trackEvent('ride_perf', {
        mode: this.mode,
        avg_fps: fpsStats.avg_fps,
        min_fps: fpsStats.min_fps,
        pixel_ratio: this.renderer.getPixelRatio(),
        low_quality: this._lowQuality ? 1 : 0,
        quality: this._quality,
        quality_auto: this._qualityAuto ? 1 : 0,
        // #456 · this ride's fps is a mix of two tiers: Auto changed tier mid-ride
        // (quality is where it ended, quality_start where it began)
        auto_changed: this._rideAutoChanged || this._rideAutoUp ? 1 : 0,
        // #456 Q2 · which way: 'down', 'up', 'both' (up, then too slow), or null
        auto_step: this._rideAutoUp ? (this._rideAutoChanged ? 'both' : 'up') : (this._rideAutoChanged ? 'down' : null),
        quality_start: this._rideStartTier || this._quality,
        show_riders: this._showRiders ? 1 : 0,
        recording: this.recorder && this.recorder.buffering ? 1 : 0,
        transport: this.net ? this.net.transport : null,
        fast_channel: this.net && this.net._fastPeerSeen ? 1 : 0,
        playout_ms: this.remoteBikeState ? Math.round(this.remoteBikeState.delayMs) : null,
      });
      this._resetFpsStats();
      analytics.setPage(this.mode !== 'solo' ? 'mp_results' : 'solo_results');

      // Send WebRTC quality stats for multiplayer rides
      if (this.net && this.net.roomCode) {
        const quality = this.net.getQualityStats();
        if (quality) {
          analytics.trackRoomUpdate(this.net.roomCode, quality);
        }
      }
    }

    // (#802: the end screen of an open Map Tourist ride that was left is not a finish)
    let submitted;
    if (!this._touristLeaving) {
      // Check finish-specific achievements
      this._checkFinishAchievements();

      // Auto-submit score if logged in
      submitted = this._submitScore();
      // D-6 / D-8 · #641: a clean Daily finish goes to the board (the server keeps
      // the day's best), and what the two of you have done.
      this._submitDailyBest(summary, fromRemote);
    }
    this._renderPairPanel(summary, submitted);

    // Show NEXT LEVEL button if there's a next level. #400: in the demo, after
    // its last level it still shows and opens the demo's end screen.
    const nextBtn = document.getElementById('btn-next-level');
    const playAgainBtn = document.getElementById('btn-play-again');
    const curLevel = this.lobby.selectedLevel;
    const demoEnd = this._roomRules().isDemo && !!curLevel &&
      LEVELS.some(l => l.id === curLevel.id && !l.isTutorial);
    // PR #397 m11: never for the stoker — the captain drives level changes.
    const hasNext = !!nextBtn && this.mode !== 'stoker' && (!!this._nextLevel() || demoEnd);
    if (nextBtn) {
      nextBtn.style.display = hasNext ? '' : 'none';
    }
    // Move accent style to "Next Level" when available
    if (hasNext) {
      playAgainBtn.variant = 'primary';
      nextBtn.variant = 'accent';
    } else {
      playAgainBtn.variant = 'accent';
      if (nextBtn) nextBtn.variant = 'primary';
    }

    // Show "Return to Room" in multiplayer
    const roomBtn = document.getElementById('btn-victory-room');
    if (roomBtn) roomBtn.style.display = this.net ? '' : 'none';

    // Adjust lobby button text for solo vs multiplayer
    const victoryLobbyBtn = document.getElementById('btn-victory-lobby');
    if (victoryLobbyBtn) victoryLobbyBtn.textContent = this.net ? 'END RIDE TOGETHER' : 'END RIDE';
    const touristPrimary = this._touristEndButtons(playAgainBtn);   // #802

    // B-5: wishlist + send-a-link, after the ride buttons.
    this._updateCtaButtons('victory');
    // #400 D4: the ride pays Tandem Tokens — the tally, and GARAGE → to spend them.
    this._showRideCoins('victory', this._touristLeaving ? 'abandon' : 'finish', { summary });
    this._markSheetScroll('victory-sheet');   // #512

    // Gamepad navigation for victory buttons: the sheet's action row in its
    // own order (#459 item 15); NEXT LEVEL when there is one, else PLAY AGAIN.
    focusResult(this._overlayFocus, document.getElementById('victory-sheet'), { primary: hasNext ? nextBtn : (touristPrimary || playAgainBtn) });
    this._celebrateNewBikes('victory');   // #736
    // #657 · Settings' Discord option: a Daily Ride finish posts its card (after this frame's unlocks).
    if (this._shareCardData && this._shareCardData.isDaily) setTimeout(() => { this._maybeAutoPostDiscord().catch(() => {}); }, 800);

    // Re4 — victory uses the same C-E-G motif as the checkpoint chime,
    // giving Tandemonium a recognizable audio signature across cues.
    this._playChime(MOTIF.C5, 0.3);
    setTimeout(() => this._playChime(MOTIF.E5, 0.3), 140);
    setTimeout(() => this._playChime(MOTIF.G5, 0.55), 280);
    setTimeout(() => this._playChime(MOTIF.G5 * 2, 0.6), 420);

    // Input cooldown to prevent accidental taps while pedaling. On mobile,
    // the same touch area is used for pedaling and button taps, so a cooldown
    // prevents misfires. On desktop/TV, pedal inputs (triggers/keys) are
    // separate from selection inputs (A button/mouse), so no cooldown needed.
    if (isMobile) {
      // (the finish slow motion comes first now, so a short guard is enough; its list of buttons went missing in
      // #498, and every finish on a phone stopped here with an error: "victoryBtns is not defined")
      const sheet = document.getElementById('victory-sheet');
      this._overlayCooldownUntil = performance.now() + 1500;
      if (sheet) { sheet.style.pointerEvents = 'none'; setTimeout(() => { sheet.style.pointerEvents = ''; }, 1500); }
    }

    // Show purchase CTA for unlicensed stokers after victory
    if (this.mode === 'stoker' && !this.lobby.license.isLicensed) {
      this._stokerCTATimer = setTimeout(() => {
        this._stokerCTATimer = null;
        if (this.state === 'lobby') return;
        this._showStokerCTA();
      }, 6000);
    }
  }

  /**
   * 2026-11-17 · what proves who rode with us, for the score and Daily posts: online, the
   * room's pair proof (the relay signs who held each seat); on a couch, Player 2's own sign-in.
   */
  _partnerProof() {
    const out = {};
    if (this.net && typeof this.net.pairProof === 'string') out.pairProof = this.net.pairProof;
    if (this.mode === 'local') {
      const acc = this._seatAccount();
      if (acc && acc.token) out.seatToken = acc.token;
    }
    return out;
  }

  async _submitScore() {
    const auth = this.lobby.auth;
    if (!auth || !auth.isLoggedIn()) return this._submitCouchAsP2();
    // Demo mode: don't save scores to leaderboard
    if (!getEditionRules().postScores) return;

    const level = this.lobby.selectedLevel;
    const raceSummary = this.raceManager ? this.raceManager.getSummary(this.bike.distanceTraveled) : null;
    if (!raceSummary) return;

    const difficulty = this.lobby.selectedDifficulty || 'adventurous';
    const data = {
      levelId: level.id,
      distance: raceSummary.distance,
      timeMs: raceSummary.timeMs,
      mode: this.mode,
      collectiblesCount: this.collectibleManager ? this.collectibleManager.collected : 0,
      inputSource: raceSummary.inputSource,
      newAchievements: this.achievements.getNewThisSession().map(a => a.id),
      difficulty,
      safetyUsed: this.safetyMode,
      scoreMultiplier: TUNE.scoreMultiplier || 1.0,
    };

    if (this.contributionTracker) {
      const contrib = this.contributionTracker.getSummary();
      const myServerId = auth.user ? auth.user.serverId : null;
      // Online MP: per-role server-ID split. Only applies when this.mode is
      // 'captain' or 'stoker' (online roles). Local MP runs with
      // this.mode === 'local' and has no server-side role distinction —
      // attribute the contribution as if it were solo.
      const isOnlineMp = contrib.mode === 'multiplayer'
        && (this.mode === 'captain' || this.mode === 'stoker')
        && contrib.captain && contrib.stoker;
      if (isOnlineMp) {
        const myRole = this.mode;
        const partnerRole = myRole === 'captain' ? 'stoker' : 'captain';
        contrib[myRole].userId = myServerId;
        contrib[partnerRole].userId = this._partnerServerId;
        // D-9 / 2026-11-17: the server takes the partner (an account, or a guest's key, so a
        // friend who never signs in still counts) only from the room's pair proof.
        data.contributions = { captain: contrib.captain, stoker: contrib.stoker };
        Object.assign(data, this._partnerProof());
      } else if (this.mode === 'local') {
        // #612 · couch co-op: Player 1 is the captain; Player 2 the stoker. A
        // signed-in Player 2 rides on their own account: the server checks their
        // own sign-in (seats[].token), never an id Player 1's game claims.
        const cap = contrib.captain || contrib.solo || null;
        const sto = contrib.stoker || null;
        data.contributions = {};
        if (cap) data.contributions.captain = { ...cap, userId: myServerId };
        if (sto) data.contributions.stoker = { ...sto, userId: null };
      } else {
        // Solo — attribute to the local user.
        const contribToSubmit = contrib.solo || contrib.captain || contrib.stoker;
        if (contribToSubmit) {
          contribToSubmit.userId = myServerId;
          data.contributions = { solo: contribToSubmit };
        }
      }
    }
    if (this.mode === 'local') {
      const acc = this._seatAccount();
      if (acc) data.seats = [{ role: 'stoker', token: acc.token, newAchievements: (this._seatNewAchievements && this._seatNewAchievements[2]) || [] }];
    }

    try {
      await auth.submitScore(data);
      // Achievements own their server sync now; inject the identity (token
      // provider) so they can authorize it. (#318 Step 4)
      this.achievements.setIdentity(auth);
      const syncResult = await this.achievements.syncToServer();
      if (syncResult && syncResult.achievements) {
        this.achievements.mergeFromServer(
          syncResult.achievements.map(a => ({ id: a.achievement_id, earnedAt: a.earned_at }))
        );
      }
    } catch (e) {}
  }

  /**
   * #609 · Player 1 signed out, Player 2 signed in on their seat: Player 2's own
   * session posts the couch ride (as the stoker), with Player 1 as this device's
   * guest, so the pair record (P2, guest:<device>) grows like an online D-9 pair.
   */
  async _submitCouchAsP2() {
    const couch = this._couchPair();
    if (!couch || couch.submitAs !== 'p2' || !getEditionRules().postScores) return;
    const level = this.lobby.selectedLevel;
    const rs = this.raceManager ? this.raceManager.getSummary(this.bike.distanceTraveled) : null;
    if (!rs || !level) return;
    const contrib = this.contributionTracker ? this.contributionTracker.getSummary() : {};
    const data = {
      levelId: level.id,
      distance: rs.distance,
      timeMs: rs.timeMs,
      collectiblesCount: this.collectibleManager ? this.collectibleManager.collected : 0,
      inputSource: rs.inputSource,
      difficulty: this.lobby.selectedDifficulty || 'adventurous',
      safetyUsed: this.safetyMode,
      scoreMultiplier: TUNE.scoreMultiplier || 1.0,
    };
    const deviceId = couch.withKey.slice('guest:'.length);
    const body = guestCaptainSubmit(data, { captain: contrib.captain || contrib.solo, stoker: contrib.stoker }, couch, deviceId,
      (this._seatNewAchievements && this._seatNewAchievements[2]) || []);
    try { await this.lobby.seatAccounts.submitScore(2, body); } catch (e) {}
  }

  _hideVictory() {
    this.lobby?.bikeCelebration?.close();   // #736
    document.getElementById('victory-overlay').classList.remove('visible');
    // Clear stale pointer-events cooldown on victory buttons
    this._arrivalHold = false;      // #802
    if (this.recorder && this.recorder.dropHeldClip) { this.recorder.onHeldClip = null; this.recorder.dropHeldClip(); }
    { const c = document.getElementById('btn-tourist-clip'); if (c) c.style.display = 'none'; }
    this._arrivalStill = null;
    this._touristLeaving = false;
    for (const id of ['btn-play-again', 'btn-next-level', 'btn-victory-room', 'btn-victory-lobby',
                      'btn-tourist-another', 'btn-tourist-explore', 'btn-tourist-clip',
                      'btn-wishlist-victory', 'btn-invite-victory']) {
      const el = document.getElementById(id);
      if (el) el.style.pointerEvents = '';
    }
    this.hud.hideProgress();
    this.hud.hideTimer();
    this._contribBar.style.display = 'none';
    this._clearOverlayButtons();
    this._stopVictoryVideo();
  }

  _startVictoryVideo(level) {
    // Clean up any existing victory video loop before starting a new one
    this._stopVictoryVideo();

    // Video config per level
    const videoConfigs = {
      grandma: {
        src: 'assets/grandma_house_chromakey.mp4',
        maskSrc: 'assets/grandma_house_chromakey_mask.png',
        trimStart: 0.00, trimEnd: 5.50,
        threshold: -0.02, smoothness: 0.110
      }
    };
    const cfg = videoConfigs[level.id];
    if (!cfg) {
      document.getElementById('victory-video').style.display = 'none';
      return;
    }

    const canvas = document.getElementById('victory-video');
    canvas.style.display = '';
    const ctx = canvas.getContext('2d');

    const video = document.createElement('video');
    video.src = cfg.src;
    video.loop = false;
    video.muted = true;
    video.playsInline = true;
    video.play().catch(() => {});
    video.addEventListener('timeupdate', () => {
      if (video.currentTime > cfg.trimEnd) {
        video.currentTime = cfg.trimStart;
        video.play().catch(() => {});
      }
    });

    // Load mask image for transparency
    let maskCanvas = null;
    let maskData = null;
    if (cfg.maskSrc) {
      const maskImg = new Image();
      maskImg.onload = () => {
        maskCanvas = document.createElement('canvas');
        maskCanvas.width = canvas.width;
        maskCanvas.height = canvas.height;
        const mctx = maskCanvas.getContext('2d');
        mctx.drawImage(maskImg, 0, 0, canvas.width, canvas.height);
        maskData = mctx.getImageData(0, 0, canvas.width, canvas.height).data;
      };
      maskImg.src = cfg.maskSrc;
    }

    // 2D canvas chromakey — avoids creating a second WebGL context
    // which can cause context loss (grey screen crash) on iOS
    const threshold = cfg.threshold;
    const smooth = cfg.smoothness;
    // Store state on this._victoryVideo so _stopVictoryVideo can cancel
    // the current pending frame (animId changes every frame).
    const state = { video, animId: 0 };
    this._victoryVideo = state;
    const animate = () => {
      state.animId = requestAnimationFrame(animate);
      if (video.readyState < 2) return;

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = imageData.data;

      for (let i = 0; i < d.length; i += 4) {
        // Apply mask if loaded
        if (maskData && maskData[i] > 128) {
          d[i + 3] = 0;
          continue;
        }
        // Green-screen removal
        const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
        const greenDom = g - Math.max(r, b);
        let alpha = 1.0 - Math.min(1, Math.max(0, (greenDom - threshold) / smooth));
        if (alpha < 0.03) {
          d[i + 3] = 0;
        } else {
          // Spill suppression
          const spillMax = 0.5 * (r + b) + 0.05;
          if (g > spillMax) d[i + 1] = Math.round(spillMax * 255);
          d[i + 3] = Math.round(alpha * 255);
        }
      }
      ctx.putImageData(imageData, 0, 0);
    };
    animate();
  }

  _stopVictoryVideo() {
    if (!this._victoryVideo) return;
    const v = this._victoryVideo;
    cancelAnimationFrame(v.animId);
    v.video.pause();
    v.video.src = '';
    this._victoryVideo = null;
  }

  _updateMusicBtnIcon() {
    // #567: music on but refused by the browser so far: say so (it starts on the next key, click or touch)
    const blocked = !!(this.lobby.musicActive && this._musicEl && !this._musicEl.playing && this._musicEl.blocked);
    this._musicBtn.classList.toggle('music-blocked', blocked);
    this._musicBtn.title = blocked ? 'Music: press any key to start it' : 'Music';
    if (this.lobby.setMusicBlocked) this.lobby.setMusicBlocked(blocked);
    if (this.lobby.musicActive) {
      this._musicBtn.classList.remove('muted');
      // Show note icon (already in SVG)
      this._musicBtn.querySelector('svg').style.opacity = '';
    } else {
      this._musicBtn.classList.add('muted');
      this._musicBtn.querySelector('svg').style.opacity = '0.35';
    }
  }

  _returnToLobby() {
    if (this._drop) this._endDropPause();
    this._waitingForCaptain = false;
    this._closePause();   // #459
    if (this._intro) this._intro.close();
    if (this._helpSheet) this._helpSheet.close();
    this._netLost = false;
    this._p1PadSeen = false;
    this._p1PadWaived = false;
    if (this._takeoverSaved) {
      // Player 2 had taken over the bike: P1's input goes back in the seat.
      this.input = this._takeoverSaved.input;
      this.balanceCtrl = this._takeoverSaved.balanceCtrl;
      this._takeoverSaved = null;
      this._overlayFocus.input = this.menuInput;
    }
    this._payoutAbandon();   // #400 D4: an abandoned ride still pays its distance
    this._closeRideAnalytics('lobby');   // #887: (a no-op when a button already ended it)
    this._helpEndRide();    // #403
    if (this._coachVisible) this._dismissCoachCard();
    this._hideTouristGoal();   // E-7
    this._touristRoute = null;
    this._touristBarrierId = (this._touristBarrierId || 0) + 1;   // abandon a co-op load
    this._restoreProceduralWorld();   // #400: the next ride is on the real road again
    this._leaveSlingMode();
    this.hud.updateLookahead(null);   // E-1
    this._lookaheadWasOn = false;
    // Clean up tutorial state if active
    if (this._tutorialActive) {
      this._tutorialActive = false;
      this.input.suppressGamepadLean = !this.lobby.joystickActive;
    }
    this._musicBtn.style.display = 'none';
    this.quickMenu.setVisible(false);
    if (!this.lobby.musicActive) {
      this._musicEl.pause();
      this._musicEl.currentTime = 0;
    }
    // Restore music from its gameplay duck (St2).
    this.audioEngine.duckMusic(1.0, 0.8);
    this.audioEngine.detachRecorderDestination();
    this._hideGameOver();
    this._hideVictory();
    this._hideAllOverlays();
    this.raceManager = null;
    this.hud.raceManager = null;
    this.contributionTracker = null;
    if (this.collectibleManager) { this.collectibleManager.destroy(); this.collectibleManager = null; }
    if (this.tokenManager) { this.tokenManager.destroy(); this.tokenManager = null; }   // #512
    if (this.obstacleManager) { this.obstacleManager.destroy(); this.obstacleManager = null; }
    this._teardownPhysicsFx();
    this._contribBar.style.display = 'none';
    this.hud.hideCollectibles();
    this.hud.hideTokens();
    this.hud.hideGeese();
    this.hud.hideTimer();
    this.world.clearRaceMarkers();
    this.recorder.stopBuffer();
    // The lobby holds the same transport: leaving the ride leaves the session there too
    // (the captain kept a dead session and later said "partner lost connection", #623).
    if (this.net) { if (this.lobby.net === this.net) this.lobby.net = null; this.net.destroy(); this.net = null; }
    // Local multiplayer teardown: release P2 InputManager + restore P1 keyboard
    if (this.inputP2) {
      this.inputP2 = null;
      this.balanceCtrlP2 = null;
      this._localP2Type = null;
      this._mpPrevUpP2 = false;
      this._mpPrevDownP2 = false;
      this._localP2Disconnected = false;
      // Re-enable P1 keyboard in case local MP had parked it (P2-keyboard case)
      this.input.keyboardActive = true;
    }
    document.body.classList.remove('mode-local');
    this._teardownVersus();
    // Route haptics back to P1 only now that we're out of local MP.
    setHapticSources([this.input]);
    // Room stays in recent rooms list for 5 min so players can rejoin
    this.mode = 'solo';
    this._lobbyBtn.textContent = 'LOBBY';
    this.sharedPedal = null;
    this.remoteBikeState = null;
    this.remoteLean = 0;
    this._remoteLastFoot = null;
    this._remoteLastTapTime = 0;
    this._mpPrevUp = false;
    this._mpPrevDown = false;
    this._stokerWasFallen = false;
    this._stateSendTimer = 0;
    this._leanSendTimer = 0;
    document.getElementById('conn-badge').style.display = 'none';
    // Restore gamepad badge if controller is still connected
    this.input.suppressGamepadBadge = false;
    const gpBadge = document.getElementById('gamepad-badge');
    if (gpBadge && this.input.gamepadConnected) gpBadge.style.display = 'block';
    document.getElementById('side-buttons').style.display = '';

    this.archIndicator.hide();
    this._partnerBikeColor = null;

    this.bike.fullReset();
    this.chaseCamera.initialized = false;
    this.pedalCtrl = new PedalController(this.input);

    this.state = 'lobby';
    this.lobby.show();
    analytics.setPage('lobby');
    // #612: after a finished ride, a Steam Player 1 without Discord may get the link prompt.
    if (this.lobby.maybePromptLinkDiscord) setTimeout(() => { if (this.state === 'lobby') this.lobby.maybePromptLinkDiscord(); }, 700);
  }


  /**
   * Versus teardown (safe to call from any mode — no-ops when versus was
   * never entered). Disposes both rigs' scene objects, restores the
   * singleton bike + full-frame rendering, and re-enables P1 keyboard.
   */
  _teardownVersus() {
    this._botVersus = null;
    document.body.classList.remove('mode-versus');
    document.body.classList.remove('versus-fullframe');
    // Cinematic may be mid-orbit (options → LOBBY during the fly-around)
    if (this.state === 'versusCinematic' && this._finishCinematic) {
      this._finishCinematic.cleanup();
      this._finishCinematic = null;
    }
    this.camera.layers.disable(1);
    this.camera.layers.disable(2);
    this._versusWinner = null;
    this._versusLoser = null;
    if (this.versusHud) {
      this.versusHud.destroy();
      this.versusHud = null;
    }
    if (this.versusRigs) {
      for (const rig of this.versusRigs) {
        rig.dispose(this.scene);
      }
      this.versusRigs = null;
      this._gpPrevVersusL3 = null;
      // Team Blue's geese share materials with this bike: put the saved colours back.
      if (this.bike) this.bike.applyGooseColours();
      if (this.versusFrontViews) {
        for (const fv of this.versusFrontViews) fv.dispose();
        this.versusFrontViews = null;
      }
      if (this.versusPedalHuds) {
        for (const ph of this.versusPedalHuds) ph.clear();
        this.versusPedalHuds = null;
      }
      this.bike.group.visible = true;
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
      this.input.keyboardActive = true;
    }
    // The versus join screen stopped presses binding slots; make sure a press
    // binds one again however we exited.
    this.controllerManager.bindPlayerControllerSlotOnPress = true;
    this._versusTeams = null;
    this._versusPaused = false;
  }

  /** @param {boolean} [fromPartner] acting on the partner's EVT_RETURN_ROOM: don't send one back */
  _returnToRoom(fromPartner = false) {
    this._roomReturnAt = performance.now();
    // Leave no disconnect pause or lost-link flag behind: the next ride would start paused.
    if (this._drop) this._endDropPause();
    this._netLost = false;
    this._waitingForCaptain = false;
    this._closePause();      // #459
    this._payoutAbandon();   // #400 D4
    // #887: back in the room the ride is over (GAME OVER's ROOM, the partner's return, the
    // tutorial's Continue). Left open, the next ride from the room reused its id and its level.
    this._closeRideAnalytics(fromPartner ? 'partner_room' : 'room');
    this._helpEndRide();    // #403
    // A short ride can end before the first-ride coach card does; don't carry
    // it over the room (_returnToLobby does the same).
    if (this._coachVisible) this._dismissCoachCard();
    this._musicBtn.style.display = 'none';
    this.quickMenu.setVisible(false);
    this.hud.updateLookahead(null);   // E-1 · the stoker's ROAD AHEAD panel stayed up over the room
    this._lookaheadWasOn = false;
    if (!this.net) {
      // Fallback to full lobby return if no connection
      this._returnToLobby();
      return;
    }

    // Notify partner to return to room too (only if we're initiating,
    // not if we received EVT_RETURN_ROOM — prevents infinite loop)
    // Reliably: a lost copy left the partner on the ride's last screen (TV playtest 2026-11-06).
    // Only when this side starts it: an echo of the partner's would come back to them.
    if (!fromPartner && this.state !== 'lobby' && this.net.connected) {
      this.net.sendEventReliable(EVT_RETURN_ROOM);
    }

    if (!this.lobby.musicActive) {
      this._musicEl.pause();
      this._musicEl.currentTime = 0;
    }
    // Restore music from its gameplay duck (St2).
    this.audioEngine.duckMusic(1.0, 0.8);
    this.audioEngine.detachRecorderDestination();
    this._hideGameOver();
    this._hideVictory();
    this._hideAllOverlays();

    // #400: a tourist ride (or its pending load) ends here too.
    this._hideTouristGoal();
    this._touristRoute = null;
    this._touristBarrierId = (this._touristBarrierId || 0) + 1;
    this._restoreProceduralWorld();

    // Partial cleanup: game state only (keep connection + media alive)
    this.countdownTimer = 0;
    this.raceManager = null;
    this.hud.raceManager = null;
    this.contributionTracker = null;
    if (this.collectibleManager) { this.collectibleManager.destroy(); this.collectibleManager = null; }
    if (this.tokenManager) { this.tokenManager.destroy(); this.tokenManager = null; }   // #512
    if (this.obstacleManager) { this.obstacleManager.destroy(); this.obstacleManager = null; }
    this._teardownPhysicsFx();
    this._contribBar.style.display = 'none';
    this.hud.hideCollectibles();
    this.hud.hideTokens();
    this.hud.hideGeese();
    this.hud.hideTimer();
    this.world.clearRaceMarkers();
    this.recorder.stopBuffer();
    this.archIndicator.hide();

    // Reset bike + camera
    this.bike.fullReset();
    this.chaseCamera.initialized = false;

    // Reset pedal state
    this.sharedPedal = null;
    this.remoteBikeState = null;
    this.remoteLean = 0;
    this._remoteLastFoot = null;
    this._remoteLastTapTime = 0;
    this._mpPrevUp = false;
    this._mpPrevDown = false;
    this._stokerWasFallen = false;
    this._stateSendTimer = 0;
    this._leanSendTimer = 0;

    // Hide side buttons for now (lobby will show them if needed)
    document.getElementById('side-buttons').style.display = '';

    // Transition to lobby room step
    this.state = 'lobby';
    this.lobby.showRoom(this.net, this._roomRole);
  }

  _buildRecordState(pedalCtrl, remoteData) {
    const leftPressed = this.input.isPressed('ArrowLeft');
    const rightPressed = this.input.isPressed('ArrowRight');
    const braking = leftPressed && rightPressed;

    let pedalState = 'normal';
    if (braking || pedalCtrl.wasBrake) {
      pedalState = 'brake';
    } else if (pedalCtrl.wasWrong) {
      pedalState = 'wrong';
    }

    // Track partner pedal flash for recording (mirrors HUD logic)
    if (remoteData && remoteData.remoteLastTapTime && remoteData.remoteLastTapTime !== this._recLastTapTime) {
      const isWrong = this._recLastFoot !== null && remoteData.remoteLastFoot === this._recLastFoot;
      this._recLastTapTime = remoteData.remoteLastTapTime;
      this._recLastFoot = remoteData.remoteLastFoot;
      this._recFlashTimer = 0.3;
      this._recFlashFoot = remoteData.remoteLastFoot;
      this._recFlashWrong = isWrong;
    }
    if (this._recFlashTimer > 0) {
      this._recFlashTimer -= (1 / 60); // approximate dt
    }
    const flashing = this._recFlashTimer > 0;

    // Top strip stats, mirroring the HUD's #hud-stats row
    const elapsedText = this.raceManager && this.raceManager.startTime > 0
      ? '\u23F1 ' + this.raceManager.getElapsedFormatted()
      : '';
    const collectibleIcon = this.collectibleManager ? this.hud.collectibleIconChar : '';
    const collectibleText = this.collectibleManager
      ? this.collectibleManager.collected + '/' + this.collectibleManager.getTotalItems()
      : '';
    const geese = this.geeseManager ? this.geeseManager.getDisruptedCount() : null;

    // Checkpoint flash progress (0..1 = animating, -1 = inactive)
    const cpElapsed = (performance.now() - this._checkpointFlashTime) / 1000;
    const cpFlash = this._checkpointFlashTime > 0 && cpElapsed < 1.6 ? cpElapsed / 1.6 : -1;

    // Segment timer
    const timerRemaining = this.raceManager ? this.raceManager.segmentTimeRemaining : -1;
    const timerTotal = this.raceManager ? this.raceManager.segmentTimeTotal : 0;

    // Progress bar
    const raceDistance = this.raceManager ? this.raceManager.raceDistance : 0;
    const checkpointPositions = this.raceManager ? this.raceManager.getCheckpointPositions() : [];
    const levelIcon = this.lobby.selectedLevel ? this.lobby.selectedLevel.icon : '';

    return {
      credit: this.isTourist && this.world && /** @type {any} */ (this.world).attribution ? /** @type {any} */ (this.world).attribution : undefined,   // #802
      speed: this.bike.speed,
      distance: this.bike.distanceTraveled,
      timerRemaining,
      timerTotal,
      raceDistance,
      checkpointPositions,
      levelIcon,
      leftPressed,
      rightPressed,
      pedalState,
      partnerUpFlash: flashing && this._recFlashFoot === 'up',
      partnerDownFlash: flashing && this._recFlashFoot === 'down',
      partnerFlashWrong: flashing && this._recFlashWrong,
      mode: this.mode,
      elapsedText,
      collectibleIcon,
      collectibleText,
      geese,
      hasPartner: !!remoteData,
      checkpointFlash: cpFlash
    };
  }

  // ============================================================
  // OPTIONS OVERLAY
  // ============================================================

  /**
   * Wire the per-team versus pedal controls once. Handlers reference
   * this.versusRigs live, so they no-op outside versus (and the bars are
   * CSS-hidden then anyway). A tap sets the team captain's buffered pedal flag
   * — the same path touch/keys use — so it drives that bike and is cleared by
   * consumeTaps each frame. Team A = left half → rig 0, Team B = right → rig 1.
   */
  _initVersusPedals() {
    const bindBar = (barId, teamIdx) => {
      const bar = document.getElementById(barId);
      if (!bar) return;
      for (const [sel, side] of [['.vp-left', 'left'], ['.vp-right', 'right']]) {
        const btn = bar.querySelector(sel);
        if (!btn) continue;
        const inputOf = () => {
          const rig = this.versusRigs && this.versusRigs[teamIdx];
          return rig ? rig.members[0].input : null;
        };
        const press = (e) => {
          e.preventDefault();
          const input = inputOf();
          if (!input) return;
          if (side === 'left') { input.touchLeft = true; input._leftTapped = true; }
          else { input.touchRight = true; input._rightTapped = true; }
          if (input._markActive) input._markActive();
          // Button visual (.pressed / tap-flash) is driven by VersusPedalHud
          // from the resulting touch/pedal state — same as multiplayer.
        };
        const release = () => {
          const input = inputOf();
          if (input) {
            if (side === 'left') input.touchLeft = false;
            else input.touchRight = false;
          }
        };
        btn.addEventListener('pointerdown', press);
        btn.addEventListener('pointerup', release);
        btn.addEventListener('pointercancel', release);
        btn.addEventListener('pointerleave', release);
      }
    };
    bindBar('versus-pedals-a', 0);
    bindBar('versus-pedals-b', 1);
  }

  _initOptionsOverlay() {
    // E-5 · Tourist Mode's front door. Shown only when a Maps key is present:
    // an entry point that cannot work is worse than none (the #350 lesson).
    const touristBtn = document.getElementById('options-tourist-btn');
    // PR #397 B4b: and only in an edition that has Tourist (hidden in the demo).
    if (touristBtn && getMapsApiKey() && getEditionRules().tourist) {
      for (const id of ['opt-tourist-label', 'options-tourist-btn', 'opt-tourist-note']) {
        const el = document.getElementById(id);
        if (el) el.style.display = '';
      }
      touristBtn.addEventListener('click', () => {
        try { analytics.trackEvent('tourist_open', { from: 'options' }); } catch {}
        // The default origin (Scioto Mile) — no addresses needed, which is the
        // point of this entry: one click to see what the mode even is.
        const url = new URL(location.href);
        url.searchParams.set('mode', 'tourist');
        location.href = url.toString();
      });
    }

    const overlay = document.getElementById('options-overlay');
    const closeBtn = document.getElementById('options-close-btn');
    const highBtn = document.getElementById('opt-high');
    const lowBtn = document.getElementById('opt-low');
    const autoBtn = document.getElementById('opt-auto');
    const perfBtn = document.getElementById('options-perf-btn');
    const perfResult = document.getElementById('options-perf-result');

    if (!overlay) return;

    const devToolsBtn = document.getElementById('options-devtools-btn');
    const browserDevBtn = document.getElementById('options-browserdev-btn');
    const browserDevHint = document.getElementById('options-browserdev-hint');
    const isElectron = !!window.electronApp;

    closeBtn.addEventListener('click', () => this._closeOptions());
    // Esc closes Options (#472). Capture phase, so it runs before the lobby's
    // Esc = Back and marks the event handled: the step under it stays put.
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this._optionsOpen) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this._closeOptions();
    }, true);
    highBtn.addEventListener('click', () => this._setQuality('high'));
    document.getElementById('opt-medium')?.addEventListener('click', () => this._setQuality('medium'));
    lowBtn.addEventListener('click', () => this._setQuality('low'));
    autoBtn.addEventListener('click', () => this._setQuality('auto'));
    devToolsBtn.addEventListener('click', () => { window.location.href = 'test/index.html'; });

    // Lobby gear icon → open settings. Works on every platform (click/tap), so
    // touch and controller users can reach Options without the Start-button combo.
    const settingsBtn = document.getElementById('ctrl-settings-btn');
    if (settingsBtn) {
      settingsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._openOptions();
      });
    }

    const gyroEulerBtn   = document.getElementById('opt-gyro-euler');
    const gyroGravityBtn = document.getElementById('opt-gyro-gravity');
    const gyroZeroBtn = document.getElementById('opt-gyro-zero');
    if (gyroZeroBtn)    gyroZeroBtn.addEventListener('click',    () => this._setGyroRollMode('zero'));
    if (gyroEulerBtn)   gyroEulerBtn.addEventListener('click',   () => this._setGyroRollMode('euler'));
    if (gyroGravityBtn) gyroGravityBtn.addEventListener('click', () => this._setGyroRollMode('gravity'));

    const ridersOnBtn  = document.getElementById('opt-riders-on');
    const ridersOffBtn = document.getElementById('opt-riders-off');
    if (ridersOnBtn)  ridersOnBtn.addEventListener('click',  () => this._setShowRiders(true));
    if (ridersOffBtn) ridersOffBtn.addEventListener('click', () => this._setShowRiders(false));
    const soloOnBtn  = document.getElementById('opt-solo-on');
    const soloOffBtn = document.getElementById('opt-solo-off');
    if (soloOnBtn)  soloOnBtn.addEventListener('click',  () => this._setShowSolo(true));
    if (soloOffBtn) soloOffBtn.addEventListener('click', () => this._setShowSolo(false));
    for (const key of Object.keys(GOOSE_OUTFITS)) {
      const b = document.getElementById('opt-outfit-' + key);
      if (b) b.addEventListener('click', () => this._setGooseOutfit(key));
    }
    for (let i = 0; i < 4; i++) {
      const b = document.getElementById('opt-colour-' + i);
      if (b) b.addEventListener('click', () => this._setGooseColourway(i));
    }
    for (const k of ['m', 'f']) {
      const b = document.getElementById('opt-body-' + k);
      if (b) b.addEventListener('click', () => this._setGooseBody(k));
    }

    // Display testing: save, then reload (edge smoothing is fixed when the
    // renderer is made) without the URL switches so the saved choice applies.
    const dtest = (patch) => {
      if (patch) setDisplayTest(patch); else clearDisplayTest();
      reloadForDisplayTest();
    };
    for (const n of [0, 540, 720, 1080]) {
      document.getElementById('opt-lines-' + n)?.addEventListener('click', () => dtest({ lines: n }));
    }
    for (const a of ['tier', 'on', 'off']) {
      document.getElementById('opt-aa-' + a)?.addEventListener('click', () => dtest({ aa: a }));
    }
    document.getElementById('opt-perfhud-on')?.addEventListener('click', () => dtest({ perf: true }));
    document.getElementById('opt-perfhud-off')?.addEventListener('click', () => dtest({ perf: false }));
    document.getElementById('opt-dtest-reset')?.addEventListener('click', () => dtest(null));

    // Pete, 2026-11-10 · Bike Chooser Geese: on the bike (default) or beside it
    document.getElementById('opt-chooser-geese-ride')?.addEventListener('click', () => this._setChooserGeese('ride'));
    document.getElementById('opt-chooser-geese-stand')?.addEventListener('click', () => this._setChooserGeese('stand'));

    const fpsOnBtn  = document.getElementById('opt-fps-on');
    const fpsOffBtn = document.getElementById('opt-fps-off');
    if (fpsOnBtn)  fpsOnBtn.addEventListener('click',  () => this._setShowFps(true));
    if (fpsOffBtn) fpsOffBtn.addEventListener('click', () => this._setShowFps(false));

    // #657 · post Daily Ride results to the House Tandem Discord (off by default).
    document.getElementById('opt-discord-on')?.addEventListener('click', () => this._setDiscordAutoPostOpt(true));
    document.getElementById('opt-discord-off')?.addEventListener('click', () => this._setDiscordAutoPostOpt(false));

    const physOnBtn  = document.getElementById('opt-physics-on');
    const physOffBtn = document.getElementById('opt-physics-off');
    if (physOnBtn)  physOnBtn.addEventListener('click',  () => this._setPhysicsFx(true));
    if (physOffBtn) physOffBtn.addEventListener('click', () => this._setPhysicsFx(false));

    if (isElectron) {
      browserDevBtn.addEventListener('click', async () => {
        const opened = await window.electronApp.toggleDevTools();
        browserDevBtn.textContent = opened ? 'Close Dev Tools' : 'Open Dev Tools';
      });
    } else {
      browserDevBtn.addEventListener('click', () => {
        browserDevHint.textContent = 'Press F12 to open Dev Tools';
      });
    }

    perfBtn.addEventListener('click', async () => {
      perfBtn.disabled = true;
      perfBtn.textContent = 'Testing...';
      perfResult.textContent = '';
      perfResult.className = '';
      try {
        const result = await perfProbe();
        const gpu = result.gpuRenderer.length > 50 ? result.gpuRenderer.slice(0, 50) + '...' : result.gpuRenderer;
        perfResult.textContent = `GPU: ${gpu} | ${result.finalFps} fps — ${result.lowEnd ? 'LOW-END' : 'OK'}`;
        perfResult.className = result.lowEnd ? 'low' : 'ok';
      } catch (e) {
        perfResult.textContent = 'Error: ' + e.message;
      }
      perfBtn.disabled = false;
      perfBtn.textContent = 'Run Perf Test';
    });

    this._updateOptionsQualityUI();
    this._updateOptionsGyroRollUI();
    this._updateOptionsShowRidersUI();
    this._updateOptionsShowSoloUI();
    this._updateOptionsGooseOutfitUI();
    this._updateOptionsFpsUI();
    this._updateOptionsChooserGeeseUI();
    this._updateOptionsDiscordUI();
    this._updateOptionsPhysicsUI();
  }

  /**
   * Crash Physics toggle (issue #388). Deliberately takes effect on the NEXT
   * ride rather than immediately: the sidecar is built during the countdown
   * and tearing its world down underneath a bike that's mid-tumble would
   * strand the visual group where the solver last left it.
   */
  _setPhysicsFx(on) {
    try { localStorage.setItem('tandemonium_physics_fx', on ? 'on' : 'off'); } catch (e) {}
    this._updateOptionsPhysicsUI();
  }

  _updateOptionsPhysicsUI() {
    const on = getPhysicsFx(this._lowQuality);
    const onBtn  = document.getElementById('opt-physics-on');
    const offBtn = document.getElementById('opt-physics-off');
    if (!onBtn) return;
    onBtn.classList.toggle('active', on);
    offBtn.classList.toggle('active', !on);
  }

  _setShowFps(on) {
    try { localStorage.setItem('tandemonium_show_fps', on ? 'on' : 'off'); } catch (e) {}
    this.fpsMeter.setVisible(on);
    this._updateOptionsFpsUI();
    this._updateOptionsChooserGeeseUI();
  }

  /** Display Testing rows show what's in effect now (URL switches included). */
  _updateOptionsDisplayTestUI() {
    const t = this._displayTest;
    if (!t) return;
    for (const n of [0, 540, 720, 1080]) document.getElementById('opt-lines-' + n)?.classList.toggle('active', t.lines === n);
    for (const a of ['tier', 'on', 'off']) document.getElementById('opt-aa-' + a)?.classList.toggle('active', t.aa === a);
    document.getElementById('opt-perfhud-on')?.classList.toggle('active', t.perf);
    document.getElementById('opt-perfhud-off')?.classList.toggle('active', !t.perf);
    const active = displayTestActive(t);
    const parts = [];
    if (t.lines) parts.push(t.lines + ' lines');
    if (t.aa !== 'tier') parts.push('edge smoothing ' + t.aa);
    if (t.perf) parts.push('perf readout');
    const note = document.getElementById('opt-dtest-note');
    if (note) note.textContent = active ? 'In effect: ' + parts.join(', ') : 'None: Graphics Quality decides everything.';
    // Say it under Graphics Quality too, so a tier never looks like it's ignored.
    const qNote = document.getElementById('opt-quality-note');
    if (qNote) qNote.textContent = active && (t.lines || t.aa !== 'tier')
      ? 'Display Testing overrides are on (' + parts.filter((p) => p !== 'perf readout').join(', ') + '); see below'
      : 'Some changes take effect on next restart';
  }

  /** #657 · Settings: the Discord option. */
  _setDiscordAutoPostOpt(on) {
    const onBtn = document.getElementById('opt-discord-on');
    if (on && onBtn && onBtn.hasAttribute('disabled')) return;
    setDiscordAutoPost(globalThis.localStorage, on);
    this._updateOptionsDiscordUI();
  }

  /**
   * #657 · the Discord option shows what it needs: the Worker's #daily-ride
   * webhook (otherwise "not available", On is off) and a sign-in with Discord
   * linked (otherwise it says so; the choice is kept for then).
   */
  _updateOptionsDiscordUI() {
    const onBtn = document.getElementById('opt-discord-on');
    const offBtn = document.getElementById('opt-discord-off');
    const note = document.getElementById('opt-discord-note');
    if (!onBtn || !offBtn) return;
    const paint = (configured) => {
      const on = configured && getDiscordAutoPost(globalThis.localStorage);
      onBtn.classList.toggle('active', on);
      offBtn.classList.toggle('active', !on);
      if (configured) onBtn.removeAttribute('disabled'); else onBtn.setAttribute('disabled', '');
      const auth = this.lobby && this.lobby.auth;
      const linked = !!(auth && auth.isLoggedIn() && auth.hasIdentity('discord'));
      if (note) note.textContent = !configured
        ? 'Posting to the House Tandem Discord is not available right now'
        : linked ? 'Post my Daily Ride results to the House Tandem Discord'
          : 'Post my Daily Ride results to the House Tandem Discord · sign in with Discord first';
    };
    paint(this._shareDiscordConfigured === true);
    fetchShareConfig({ apiBase: API_BASE }).then(({ discord }) => { this._shareDiscordConfigured = discord; paint(discord); });
  }

  _setChooserGeese(mode) {
    if (mode === getChooserGeese()) return;
    setChooserGeese(mode);
    this._updateOptionsChooserGeeseUI();
    if (this.lobby && this.lobby.chooserGeeseChanged) this.lobby.chooserGeeseChanged();
  }

  _updateOptionsChooserGeeseUI() {
    const mode = getChooserGeese();
    document.getElementById('opt-chooser-geese-ride')?.classList.toggle('active', mode === 'ride');
    document.getElementById('opt-chooser-geese-stand')?.classList.toggle('active', mode === 'stand');
  }

  _updateOptionsFpsUI() {
    const on = getShowFps();
    const onBtn  = document.getElementById('opt-fps-on');
    const offBtn = document.getElementById('opt-fps-off');
    if (!onBtn) return;
    onBtn.classList.toggle('active', on);
    offBtn.classList.toggle('active', !on);
  }

  _setShowRiders(on) {
    try { localStorage.setItem('tandemonium_show_riders', on ? 'on' : 'off'); } catch (e) {}
    this._updateOptionsShowRidersUI();
    // Swapping the bike model mid-ride can stop the bike and end the ride.
    // It's a debug option, so mid-ride it waits for the lobby (the next ride).
    if (this.state !== 'lobby') { this._ridersPending = true; return; }
    this._applyShowRiders(on);
  }

  /**
   * Apply Show Riders at runtime — everything the boot path gates on the flag:
   * tone mapping + env map + world lighting, the bike GLB, and the front PiP.
   * The riders GLB loads async (~7MB), so the model itself pops in a moment
   * after the lighting shifts. A live versus session keeps its already-cloned
   * rigs (and their shared geometry is left undisposed); the next race picks
   * up the new setting.
   */
  _applyShowRiders(on) {
    on = !!on;
    if (on === this._showRiders) return;
    this._showRiders = on;

    this.renderer.toneMapping = on ? THREE.AgXToneMapping : THREE.NoToneMapping;
    this.renderer.toneMappingExposure = on ? 1.3 : 1.0;

    if (on) this._ensureRiderEnv();
    this._applyRidersEnv();

    // #456 · the world's lights, including a procedural world parked for a
    // tour (it gets them when it comes back, in _restoreProceduralWorld); the
    // tiles world has no riders lighting of its own.
    if (this.world.setShowRiders) this.world.setShowRiders(on);

    // No material needs a manual recompile here, unlike the shadows in
    // _setTier: three.js compares each material's tone mapping and
    // environment map with the renderer's every time it draws it, and the
    // fill light changes the lights state. So everything recompiles when it
    // is next drawn, including what's off-screen or parked right now (the
    // smoke:quality check audits every drawn material after a mid-ride switch).

    this.bike.swapModel(
      bikeModelPathFor(on, this.lobby && this.lobby.rideBikeKey(), undefined, this.mode),   // #611: a special bike stays itself
      !this.versusRigs // live versus clones share the old model's geometry
    );

    if (on && !this.frontView) {
      this.frontView = new FrontViewCamera(this.camera);
    } else if (!on && this.frontView) {
      this.frontView.dispose();
      this.frontView = null;
    }
  }

  /**
   * Soft image-based lighting for Show Riders: PBR materials expect an
   * environment to reflect; without one they read muddy. RoomEnvironment is
   * generated procedurally (no asset files), so brass, silk, and the coat pick
   * up gentle reflections and their colors pop. Made once, kept.
   */
  _ensureRiderEnv() {
    if (this._riderEnvTex) return this._riderEnvTex;
    const _pmrem = new THREE.PMREMGenerator(this.renderer);
    this._riderEnvTex = _pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this._riderEnvTex.userData.riderEnv = true;   // shared: a geese swap must not dispose it
    _pmrem.dispose();
    return this._riderEnvTex;
  }

  /**
   * #456 · where the riders' reflections go: on every PBR material in the
   * scene ('full', as before), or only on the bike and geese ('lean').
   */
  _applyRidersEnv() {
    const env = this._showRiders ? this._riderEnvTex : null;
    const lean = this._ridersLight === 'lean';
    this.scene.environment = lean ? null : env;
    if (this.bike) this.bike.setEnvMap(lean ? env : null);
  }

  /** #456 · switch riders lighting live ('full' | 'lean'); saved for the next boot. */
  _setRidersLight(mode) {
    mode = mode === 'lean' ? 'lean' : 'full';
    try { localStorage.setItem('tandemonium_riders_light', mode); } catch (e) {}
    this._ridersLight = mode;
    for (const w of [this.world, this._proceduralWorld]) if (w && w.setRidersLight) w.setRidersLight(mode);
    this._applyRidersEnv();
  }

  _setShowSolo(on) {
    try { localStorage.setItem('tandemonium_show_solo', on ? 'on' : 'off'); } catch (e) {}
    this._showSolo = !!on;
    this._updateOptionsShowSoloUI();
  }

  /**
   * #548 · the seats follow the players' looks (Wardrobe / Settings / an online partner's
   * profile). Called every frame; only a changed look, mode or partner touches the bike.
   * Versus rigs dress themselves in _onVersusReady.
   */
  _syncRiderLooks(force = false) {
    if (!this.bike || this.mode === 'versus') return;
    const key = `${this.mode}|${playerLooks.version}|${this._partnerLook ? this._partnerLookKey : ''}`;
    if (!force && key === this._riderLooksKey) return;
    this._riderLooksKey = key;
    this.bike.setSeatLooks(getSeatLooks(this.mode, this._partnerLook), !this.versusRigs);
  }

  /** Player 1's outfit (Settings): saved to their look, then the geese follow on the next frame. */
  /** #611 · reward outfits this device has not earned yet (the robot: the Time Warp reward). */
  _lockedOutfits() {
    return lockedOutfits(GOOSE_OUTFITS, this.achievements ? this.achievements.getEarnedIds() : []);
  }

  _setGooseOutfit(key) {
    if (this._lockedOutfits().has(key)) {
      const note = document.getElementById('opt-outfit-note');
      if (note) note.textContent = 'Locked: ' + outfitLockHint(GOOSE_OUTFITS[key], this.achievements ? this.achievements.getEarnedIds() : []);
      return;
    }
    playerLooks.update(1, { outfit: key });
    this._updateOptionsGooseOutfitUI();
    this._syncRiderLooks(true);
  }

  /** Player 1's goose body (Settings): gander or goose. */
  _setGooseBody(body) {
    playerLooks.update(1, { body });
    this._updateOptionsGooseOutfitUI();
    this._syncRiderLooks(true);
  }

  _updateOptionsGooseOutfitUI() {
    const cur = getGooseOutfit();
    const locked = this._lockedOutfits();
    const earned = this.achievements ? this.achievements.getEarnedIds() : [];
    for (const key of Object.keys(GOOSE_OUTFITS)) {
      const b = document.getElementById('opt-outfit-' + key);
      if (!b) continue;
      b.classList.toggle('active', key === cur);
      if (locked.has(key)) { b.dataset.locked = '1'; b.title = outfitLockHint(GOOSE_OUTFITS[key], earned); }
      else { delete b.dataset.locked; b.removeAttribute('title'); }
    }
    const body = playerLooks.get(1).body;
    for (const k of ['m', 'f']) {
      const b = document.getElementById('opt-body-' + k);
      if (b) b.classList.toggle('active', k === body);
    }
    this._updateOptionsGooseColourUI();
  }

  /** Goose Colours: the i-th colourway of the current outfit pair (0 = its own colours), saved per pair. */
  _setGooseColourway(i) {
    const outfit = getGooseOutfit();
    const way = colourwaysFor(outfit)[i];
    if (!way) return;
    setGooseColourway(outfit, way.key);
    this._updateOptionsGooseColourUI();
    this._syncRiderLooks(true);
  }

  _updateOptionsGooseColourUI() {
    const outfit = getGooseOutfit();
    const ways = colourwaysFor(outfit);
    const cur = getGooseColourway(outfit);
    for (let i = 0; i < 4; i++) {
      const b = document.getElementById('opt-colour-' + i);
      if (!b) continue;
      const w = ways[i];
      b.style.display = w ? '' : 'none';
      if (w) b.textContent = w.label;
      b.classList.toggle('active', !!w && w.key === cur);
    }
  }

  /**
   * Analytics consent (js/consent.js). Players in the EEA, the UK and Switzerland are asked
   * once, before anything is sent; everyone else is counted as before. Until the answer is
   * in, analytics hold what they have and send nothing.
   */
  _initAnalyticsConsent() {
    if (analytics.analyticsDisabled()) return;
    const auth = this.lobby && this.lobby.auth;
    const getToken = () => (auth && auth.isLoggedIn() && auth.token) || null;
    const force = new URLSearchParams(window.location.search).has('ask-consent');
    // Settings shows the answer and changes it, once there is one (or one is owed).
    let wired = false;
    const showSwitch = () => {
      for (const id of ['opt-analytics-label', 'opt-analytics-row', 'opt-analytics-note']) {
        const el = document.getElementById(id);
        if (el) el.style.display = '';
      }
      this._updateOptionsAnalyticsUI();
      if (wired) return;
      wired = true;
      const set = (on) => {
        const now = storedConsent();
        if (now && (now.choice === 'accept') === on) return;
        const answer = saveConsent(on ? 'accept' : 'decline', { token: getToken() });
        analytics.setAnalyticsAllowed(on, on ? answer.version : null);
        this._updateOptionsAnalyticsUI();
      };
      document.getElementById('opt-analytics-on')?.addEventListener('click', () => set(true));
      document.getElementById('opt-analytics-off')?.addEventListener('click', () => set(false));
    };
    const apply = (r) => {
      analytics.setAnalyticsAllowed(r.allowed, r.mark);
      if (r.required || r.answered) showSwitch();
    };
    resolveConsent({ ask: () => this.lobby.askAnalyticsConsent(), getToken, force }).then(apply)
      .catch(() => analytics.setAnalyticsAllowed(false));
    // The answer is the account's: after a sign-in, the account's answer is the one that counts
    // (given in any House Tandem game), and one given here before signing in joins the account.
    if (auth && auth.identity && auth.identity.onChange) {
      auth.identity.onChange((user, reason) => {
        if (!user || reason !== 'signin') return;
        syncConsent({ getToken }).then((r) => { if (r) apply(r); }).catch(() => {});
      });
    }
  }

  _updateOptionsAnalyticsUI() {
    const a = storedConsent();
    const on = !!(a && a.choice === 'accept');
    document.getElementById('opt-analytics-on')?.classList.toggle('active', on);
    document.getElementById('opt-analytics-off')?.classList.toggle('active', !on);
  }

  _updateOptionsShowSoloUI() {
    const on = getShowSolo();
    const onBtn  = document.getElementById('opt-solo-on');
    const offBtn = document.getElementById('opt-solo-off');
    if (!onBtn) return;
    onBtn.classList.toggle('active', on);
    offBtn.classList.toggle('active', !on);
  }

  _updateOptionsShowRidersUI() {
    const on = getShowRiders();
    const onBtn  = document.getElementById('opt-riders-on');
    const offBtn = document.getElementById('opt-riders-off');
    if (!onBtn) return;
    onBtn.classList.toggle('active', on);
    offBtn.classList.toggle('active', !on);
  }

  _setGyroRollMode(mode) {
    const m = normalizeGyroRollMode(mode);
    try { localStorage.setItem(GYRO_MODE_KEY, m); } catch(e) {}
    // Apply live to every seat's input manager so it can be felt immediately.
    if (this.input) this.input.setGyroRollMode(m);
    if (this.inputP2) this.inputP2.setGyroRollMode(m);
    for (const rig of this.versusRigs || []) for (const mem of rig.members || []) { if (mem.input && mem.input.setGyroRollMode) mem.input.setGyroRollMode(m); }
    this._updateOptionsGyroRollUI();
  }

  _updateOptionsGyroRollUI() {
    const mode = readGyroRollMode();
    const eulerBtn   = document.getElementById('opt-gyro-euler');
    const gravityBtn = document.getElementById('opt-gyro-gravity');
    if (!eulerBtn) return;
    const zeroBtn = document.getElementById('opt-gyro-zero');
    if (zeroBtn) zeroBtn.classList.toggle('active', mode === 'zero');
    eulerBtn.classList.toggle('active',   mode === 'euler');
    gravityBtn.classList.toggle('active', mode === 'gravity');
  }

  _updateOptionsQualityUI() {
    const pref = getQualityPref();
    const highBtn = document.getElementById('opt-high');
    const autoBtn = document.getElementById('opt-auto');
    if (!highBtn) return;
    for (const t of ['high', 'medium', 'low']) {
      document.getElementById('opt-' + t)?.classList.toggle('active', pref === t);
    }
    autoBtn.classList.toggle('active', pref === 'auto');
    // Say what Auto picked, so a slow device's choice isn't a mystery.
    const name = { high: 'High', medium: 'Medium', low: 'Low' }[this._quality];
    autoBtn.textContent = pref === 'auto' ? `Auto (${name})` : 'Auto';
  }

  _setQuality(level) {
    setQualityPref(level);
    if (level === 'auto') {
      clearHardwareCache();   // re-detect on next load; slow rides step it down
      this._qualityAuto = true;
      this._autoSlowTier = null;   // setQualityPref('auto') forgot what rides taught it
      if (this._autoWatcher) this._autoWatcher.reset();
      this._updateOptionsQualityUI();
      return;
    }
    if (level !== 'high') {
      // A manual Medium/Low also turns clip recording off (as the old Low did).
      this.recorder.supported = false;
      if (this.recorder.shareBtn) this.recorder.shareBtn.style.display = 'none';
    }
    this._setTier(level, { auto: false });
  }

  /** Render resolution per tier: fixed physical lines in the desktop app (#885), DPR-based on the web (js/quality.js). */
  _pixelRatio() {
    return renderPixelRatio({ tier: this._quality, dpr: window.devicePixelRatio || 1, innerHeight: window.innerHeight,
      desktopApp: isDesktopApp, linesOverride: this._linesOverride });
  }

  /** Low draws less far: closer fog and far plane (trees stop at the fog). Tourist Mode owns these while it runs. */
  _applyTierView() {
    if (this._preTouristView || !this.scene.fog) return;
    const low = this._quality === 'low';
    if (this.scene.fog.isFogExp2) this.scene.fog.density = low ? 0.012 : 0.006;
    this.camera.far = low ? 220 : 500;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Switch quality tier live. Resolution, shadows, view distance, trees and
   * the lobby preview change now; the riders model (Low defaults it off,
   * an explicit Show Riders choice wins) swaps the next time the lobby is up,
   * since that loads a different bike.
   * @param {import('./quality.js').QualityTier} tier
   */
  _setTier(tier, { auto = this._qualityAuto } = {}) {
    this._quality = tier;
    this._qualityAuto = auto;
    this._lowQuality = tier !== 'high';
    setCurrentTier(tier);
    this.renderer.setPixelRatio(this._pixelRatio());
    this._staticFrame = 0;   // setPixelRatio cleared the canvas: draw the next frame
    const shadows = !isLowPower && !this._lowQuality;
    if (this.renderer.shadowMap.enabled !== shadows) {
      this.renderer.shadowMap.enabled = shadows;
      if (shadows) this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;   // as at a High boot
      // Compiled shaders keep their shadow code until the lights change;
      // without this a mid-ride switch leaves the last shadow stamped on the
      // road. Flipping the sun's castShadow changes the lights state, so
      // every lit material recompiles, including a world parked for a tour.
      for (const w of [this.world, this._proceduralWorld]) if (w && w.sun) w.sun.castShadow = shadows;
    }
    if (this.world && this.world.setTier) this.world.setTier(tier);
    this._applyTierView();
    if (this.lobby && this.lobby.setQualityTier) this.lobby.setQualityTier(tier);
    this._ridersPending = true;
    if (this._autoWatcher) this._autoWatcher.reset();
    this._updateOptionsQualityUI();
  }

  /** The scene behind the lobby / pause menu barely moves; on Low redraw it a few times a second (the canvas keeps its last frame). */
  _renderStatic() {
    if (this._quality === 'low' && (this._staticFrame++ % 15) !== 0) return;
    this.renderer.render(this.scene, this.camera);
  }

  _openOptions() {
    const overlay = document.getElementById('options-overlay');
    if (!overlay) return;
    overlay.classList.add('visible');
    this._optionsOpen = true;
    this._updateOptionsQualityUI();

    // Set up gamepad navigation for overlay buttons
    const btns = [
      document.getElementById('opt-high'),
      document.getElementById('opt-medium'),
      document.getElementById('opt-low'),
      document.getElementById('opt-auto'),
      document.getElementById('opt-gyro-euler'),
      document.getElementById('opt-gyro-gravity'),
      document.getElementById('opt-riders-on'),
      document.getElementById('opt-riders-off'),
      document.getElementById('opt-solo-on'),
      document.getElementById('opt-solo-off'),
      document.getElementById('opt-chooser-geese-ride'),
      document.getElementById('opt-chooser-geese-stand'),
      document.getElementById('opt-body-m'),
      document.getElementById('opt-body-f'),
      document.getElementById('opt-outfit-victorian'),
      document.getElementById('opt-outfit-cyclists'),
      document.getElementById('opt-outfit-fancy'),
      document.getElementById('opt-outfit-georgian'),
      document.getElementById('opt-outfit-robot'),
      document.getElementById('opt-colour-0'),
      document.getElementById('opt-colour-1'),
      document.getElementById('opt-colour-2'),
      document.getElementById('opt-colour-3'),
      document.getElementById('opt-fps-on'),
      document.getElementById('opt-fps-off'),
      document.getElementById('opt-discord-on'),
      document.getElementById('opt-discord-off'),
      document.getElementById('opt-physics-on'),
      document.getElementById('opt-physics-off'),
      document.getElementById('opt-lines-0'),
      document.getElementById('opt-lines-540'),
      document.getElementById('opt-lines-720'),
      document.getElementById('opt-lines-1080'),
      document.getElementById('opt-aa-tier'),
      document.getElementById('opt-aa-on'),
      document.getElementById('opt-aa-off'),
      document.getElementById('opt-perfhud-on'),
      document.getElementById('opt-perfhud-off'),
      document.getElementById('opt-dtest-reset'),
      document.getElementById('options-perf-btn'),
      document.getElementById('options-devtools-btn'),
      document.getElementById('options-browserdev-btn'),
      document.getElementById('options-close-btn'),
    ].filter(Boolean);
    this._updateOptionsGyroRollUI();
    this._updateOptionsShowRidersUI();
    this._updateOptionsShowSoloUI();
    this._updateOptionsGooseOutfitUI();
    this._updateOptionsFpsUI();
    this._updateOptionsChooserGeeseUI();
    this._updateOptionsDiscordUI();
    this._updateOptionsPhysicsUI();
    this._updateOptionsDisplayTestUI();
    // #517: the pad moves by what is on screen (rows hidden for this build or
    // controller are skipped, and a row that appears later joins), the focused
    // option scrolls into view, and focus starts at the top of the card (it
    // started on Close, below the fold on a TV). B closes it (_pollStartButton).
    this._overlayBack = null;
    this._overlayFocus.setSpatial(btns, btns.find((b) => b.getBoundingClientRect().width > 0) || null);
    const card = document.querySelector('#options-overlay .options-card');
    if (card) card.scrollTop = 0;
  }

  _closeOptions() {
    const overlay = document.getElementById('options-overlay');
    if (!overlay) return;
    overlay.classList.remove('visible');
    this._optionsOpen = false;
    this._autoWatching = false;   // resuming (or a riders swap) hitches: a fresh Auto grace
    this._clearOverlayButtons();
    // #459: Settings opened from the pause menu — the menu takes the pad back.
    if (this._pause) this._pause.refocus();
  }

  _pollStartButton() {
    // Lab #196 · Start / View (pause, the clip) are the game's: the host's controller.
    if (!this.menuInput.gamepadConnected) return;
    const gp = this.menuInput.getGamepadState();
    if (!gp) return;

    const start = gp.buttons[9] && gp.buttons[9].pressed;
    const view = gp.buttons[8] && gp.buttons[8].pressed;
    const bIdx = this.input._gpSwapAB ? 0 : 1;
    const b = gp.buttons[bIdx] && gp.buttons[bIdx].pressed;
    // The phone QR panel is on top and takes B / Start itself.
    if (this._phonePanelOpen()) { this._gpPrevStart = start; this._gpPrevB = b; this._gpPrevView = view; return; }

    if (start && !this._gpPrevStart) {
      if (this._optionsOpen) this._closeOptions();
      else if (this._pause) this._closePause('resume');   // #459: Start again resumes
      else this._pauseOrOptions();
    }
    if (b && !this._gpPrevB && this._optionsOpen) {
      this._closeOptions();
    }
    // #459 item 18 · View / Share / Create: Help, from the pause menu (the lobby
    // handles its own steps in lobby.js).
    if (view && !this._gpPrevView && this._pause && !this._optionsOpen && !this._helpSheet) this._openHelpModal();

    this._gpPrevStart = start;
    this._gpPrevB = b;
    this._gpPrevView = view;
  }

  // ============================================================
  // PAUSE MENU (#459 item 12)
  // Start / Options / Esc mid-ride: Resume · Restart · Settings · End ride.
  // The ride freezes exactly as the disconnect pause freezes it
  // (_tickDropPause skips the mode update and holds the race clock); in
  // versus, _updateVersus has the same early return. Only P1's pad drives it.
  // Online co-op: either rider's pause stops the ride on both screens
  // (EVT_PAUSE / EVT_RESUME); the other sees who paused it (_startPartnerPause).
  // ============================================================

  /** A ride is on and nothing else owns the screen. `phonePanel`: the phone's QR panel may be open (a dropped phone, #529). */
  _canPause({ phonePanel = false } = {}) {
    if (this.state !== 'playing' || this._drop || this._partnerPaused || this._inputChoiceOpen) return false;
    if (this.mode === 'versus' && this._versusPaused) return false;
    if (!phonePanel && this._phonePanelOpen()) return false;
    if (this.recorder && this.recorder._previewPollId) return false;
    return true;
  }

  /** Start / the phone's Pause: the pause menu mid-ride, Options anywhere else. */
  _pauseOrOptions() {
    if (this._canPause()) this._openPause();
    else this._openOptions();
  }

  _openPause(opts) {
    if (this._pause || !this._canPause(opts)) return;
    const sheet = /** @type {any} */ (document.getElementById('pause-sheet'));
    if (!sheet) { this._openOptions(); return; }
    this.quickMenu.close();
    const level = this.lobby.selectedLevel;
    const sub = document.getElementById('pause-sub');
    if (sub) sub.textContent = this._tutorialActive ? 'Tutorial · the clock is stopped' : `${level ? level.name : 'Ride'} · the clock is stopped`;
    // RESTART is the ride's reset (checkpoint restart); a stoker has no ride
    // controls, so no RESTART there either (quick-menu.js mirrors the same rule).
    const restart = document.getElementById('btn-pause-restart');
    const resetBtn = document.getElementById('reset-btn');
    const sideButtons = document.getElementById('side-buttons');
    if (restart) restart.hidden = !(resetBtn && sideButtons && sideButtons.style.display !== 'none' && !this.isSlingshot);
    const end = document.getElementById('btn-pause-end');
    if (end) end.textContent = this.net ? 'END RIDE TOGETHER' : 'END RIDE';
    this._syncPauseToggles();
    this._freezeClock(true);
    this.input.consumeTaps();
    if (this.inputP2) this.inputP2.consumeTaps();
    this._pause = openModal(sheet, this._overlayFocus, {
      onClose: (reason) => {
        this._pause = null;
        if (this._helpSheet) this._helpSheet.close();
        // #694 E5: closed without joining the Steam friend's ride: that offer is over.
        if (this._steamJoinReq && reason !== 'steamjoin') { this._steamJoinReq = null; this._syncSteamJoinButton(); }
        // Dismissed (B, Esc, the scrim, Close, RESUME): back to the ride.
        this._freezeClock(false);
        this.input.consumeTaps();
        if (this.inputP2) this.inputP2.consumeTaps();
        this._autoWatching = false;   // resuming hitches: a fresh Auto grace
        if (this._onlineCoop() && this.net.connected) this.net.sendEvent(EVT_RESUME);
        // The partner paused too while this menu was open: wait on them now.
        if (this._partnerWantsPause && reason !== 'end' && reason !== 'restart') {
          this._partnerWantsPause = false;
          this._startPartnerPause();
        }
        try { analytics.trackEvent('ride_pause_end', { reason, mode: this.mode }); } catch (e) {}
      },
    });
    // Online co-op: the partner's ride stops too, and their screen says who paused it.
    if (this._onlineCoop() && this.net.connected) this.net.sendEvent(EVT_PAUSE);
    this._overlayCooldownUntil = performance.now() + 250;
    try { analytics.trackEvent('ride_pause', { mode: this.mode, state: this.state }); } catch (e) {}
  }

  /**
   * #576 · show / label the pause menu's ride toggles. Same rules as the quick
   * menu: only the rider who owns the ride controls (not a stoker), SAFETY and
   * SPEED are gone on a ranked run (their buttons are disabled), SAVE CLIP only
   * while a clip is buffering.
   */
  _syncPauseToggles() {
    const sideButtons = document.getElementById('side-buttons');
    const rideControls = !!sideButtons && sideButtons.style.display !== 'none' && !this.isSlingshot && this.mode !== 'versus';
    const set = (id, show, on) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.hidden = !show;
      const st = el.querySelector('.pause-state');
      if (st && on !== undefined) st.textContent = on ? 'ON' : 'OFF';
      el.classList.toggle('pause-on', !!on);
    };
    const usable = (b) => !!b && !b.hasAttribute('disabled');
    set('btn-pause-safety', rideControls && usable(this.safetyBtn), !!this.safetyMode);
    set('btn-pause-speed', rideControls && usable(this.speedBtn), !!this.autoSpeed);
    const share = document.getElementById('share-btn');
    set('btn-pause-clip', !!share && share.style.display !== 'none');
    const box = document.getElementById('pause-toggles');
    if (box) box.hidden = !box.querySelector('uf-button:not([hidden])');
  }

  /** An online co-op ride (captain or stoker, with a connection). */
  _onlineCoop() {
    return !!this.net && (this.mode === 'captain' || this.mode === 'stoker');
  }

  // The partner's pause, on this screen (Pete 2026-11-08 captain → stoker; 2026-11-09 both ways):
  // the ride freezes the same way (_tickDropPause) and a sheet says who paused it. Return to
  // Lobby stays the way out.
  _startPartnerPause() {
    if (this._partnerPaused || this.state !== 'playing') return;
    this._closePause();
    this._partnerPaused = { since: performance.now() };
    this._freezeClock(true);
    this._showPartnerPause();
  }

  _showPartnerPause() {
    if (this._drop) return;   // the drop's sheet wins; this comes back when it ends
    const who = this._partnerDisplayName() || (this.mode === 'stoker' ? 'Your captain' : 'Your stoker');
    const title = who + ' paused the ride';
    document.getElementById('disconnect-overlay').style.display = 'flex';
    document.getElementById('disconnect-msg').textContent = title;
    this._setSheetHeading('disconnect-sheet', title);
    this._sheetTone('neutral');
    const sub = document.getElementById('disconnect-sub');
    sub.hidden = false;
    sub.textContent = 'The ride carries on when they resume.';
    for (const id of ['btn-drop-resume', 'btn-ride-alone', 'btn-try-reconnect']) document.getElementById(id).hidden = true;
    focusResult(this._overlayFocus, document.getElementById('disconnect-sheet'));
  }

  _endPartnerPause() {
    if (!this._partnerPaused) return;
    this._partnerPaused = null;
    this._lastCaptainAt = performance.now();
    if (this._drop) return;   // the drop's sheet and freeze stay
    document.getElementById('disconnect-overlay').style.display = 'none';
    this._sheetTone('danger');
    this._clearOverlayButtons();
    if (!this._pause) this._freezeClock(false);
    this.input.consumeTaps();
  }

  /** The notice sheet's colour: danger for a drop, neutral for a pause. */
  _sheetTone(tone) {
    const sh = /** @type {any} */ (document.getElementById('disconnect-sheet'));
    if (sh) sh.tone = tone;
  }

  /** Close the pause menu. `reason` is for analytics ('resume', 'restart', 'end', 'api'). */
  _closePause(reason = 'api') {
    if (!this._pause) return;
    this._pause.close(reason);
  }

  // ── Steam Join Game / invites (#694 E5) ─────────────────────────
  // The player clicked Join Game on a Steam friend (or accepted their invite). In the menus the
  // lobby joins it (asking first if that leaves a partner); mid-ride the pause menu opens with
  // JOIN <FRIEND>'S RIDE on top; on an end screen it goes straight back to the lobby and joins.
  // Anything else (a countdown, a cinematic, a dropped partner) waits until one of those applies.

  /** @param {{ code: string, friendName: string|null, via: string }} req */
  _onSteamJoin(req, tries = 0) {
    clearTimeout(this._steamJoinRetry);
    this._steamJoinRetry = null;
    this._steamJoinReq = req;
    const st = this.state;
    if (st === 'lobby') {
      this._steamJoinReq = null;
      this.lobby.offerSteamJoin(req);
      return;
    }
    if (this._pause) { this._syncSteamJoinButton(); this._pause.refocus && this._pause.refocus(); return; }
    if (this._canPause()) {
      this._syncSteamJoinButton();   // before it opens: the menu's focus list includes it
      this._openPause();
      return;
    }
    if (['gameover', 'victory', 'versusResults', 'slingResults', 'slingGarage'].includes(st)) {
      this._acceptSteamJoin();
      return;
    }
    if (tries < 240) this._steamJoinRetry = setTimeout(() => this._onSteamJoin(req, tries + 1), 500);
    else this._steamJoinReq = null;
  }

  /** The pause menu's JOIN <FRIEND>'S RIDE, shown while a Steam friend's join is on offer. */
  _syncSteamJoinButton() {
    const b = document.getElementById('btn-pause-steam-join');
    if (!b) return;
    const req = this._steamJoinReq;
    b.hidden = !req;
    if (req) b.textContent = req.friendName ? `JOIN ${req.friendName.toUpperCase()}'S RIDE` : "JOIN YOUR FRIEND'S RIDE";
  }

  /** Leave this ride for the Steam friend's room. */
  _acceptSteamJoin() {
    const req = this._steamJoinReq;
    this._steamJoinReq = null;
    clearTimeout(this._steamJoinRetry);
    this._steamJoinRetry = null;
    this._syncSteamJoinButton();
    if (!req) return;
    this._closeRideAnalytics('steam_join');
    if (this._pause) this._closePause('steamjoin');
    if (this.state !== 'lobby') this._returnToLobby();
    this.lobby.joinFromSteam(req);
  }

  /** The race clock(s) hold while the ride is frozen (pause menu or disconnect pause). */
  _freezeClock(on) {
    const rms = [this.raceManager, ...(this.versusRigs ? this.versusRigs.map((r) => r.raceManager) : [])].filter(Boolean);
    for (const rm of rms) { if (on) rm.pause(); else rm.resume(); }
  }

  /** The Help sheet (the lobby's) as a modal over the pause menu (#459 item 18). */
  _openHelpModal() {
    const sheet = /** @type {any} */ (document.getElementById('help-modal'));
    if (!sheet || this._helpSheet) return;
    const under = this._pause;
    this._helpSheet = openModal(sheet, this._overlayFocus, {
      onClose: () => {
        this._helpSheet = null;
        if (under && under.open) under.refocus();
      },
    });
    if (this.lobby && this.lobby._scrollHelpTo) this.lobby._scrollHelpTo(null);
  }

  /**
   * body.pad-menus: a pad drives the menus, so buttons show their pad glyph (css/shell.css).
   * body.phone-menus: only the phone controller does; it has no shoulder buttons, so the
   * bike chooser keeps its ‹ › arrows instead of L1 / R1.
   */
  _syncPadMenus() {
    // Lab #196 · the host's controller drives the menus: its glyphs (Player 1's when it is the host).
    const mi = this.menuInput && this.menuInput.target;
    const im = mi && mi._slot !== undefined ? mi : this.input;
    const on = !!(this.menuInput ? this.menuInput.gamepadConnected : (this.input && this.input.gamepadConnected));
    if (on !== this._padMenusOn) {
      this._padMenusOn = on;
      document.body.classList.toggle('pad-menus', on);
    }
    // #908 · a phone controller's slot in place P1 is the phone's, not a pad's.
    const padInSlot = im ? slotHasController(im._slot) && !slotIsPhone(im._slot) : on;
    const phoneOnly = on && !!(im && im._phoneMenu) && !padInSlot;
    if (phoneOnly !== this._phoneMenusOn) {
      this._phoneMenusOn = phoneOnly;
      document.body.classList.toggle('phone-menus', phoneOnly);
    }
  }

  _pollDpad() {
    // Lab #196 · Y saves a clip from the host's controller when the host is not Player 1 (riding
    // controls, the d-pad and A / L3 stay Player 1's own: they are its bike's).
    const mi = this.menuInput && this.menuInput.target;
    /** @type {boolean|null} */
    let hostY = null;
    if (mi && mi !== this.input && this.menuInput.gamepadConnected && !this.recorder._previewPollId && this.state !== 'calibrating') {
      const hg = this.menuInput.getGamepadState();
      hostY = !!(hg && hg.buttons[3] && hg.buttons[3].pressed);
      if (hostY && !this._hostPrevY) this.recorder.saveClip();
      this._hostPrevY = hostY;
    }
    if (!this.input.gamepadConnected) return;
    // Don't process gameplay D-pad while clip preview modal is open
    if (this.recorder._previewPollId) return;
    // Don't process D-pad during calibration (tutorial)
    if (this.state === 'calibrating') return;
    const gp = this.input.getGamepadState();
    if (!gp) return;

    const up = (gp.buttons[12] && gp.buttons[12].pressed) || false;
    const down = (gp.buttons[13] && gp.buttons[13].pressed) || false;
    const left = (gp.buttons[14] && gp.buttons[14].pressed) || false;
    const right = (gp.buttons[15] && gp.buttons[15].pressed) || false;

    // Y button (button 3) — save clip
    const y = gp.buttons[3] && gp.buttons[3].pressed;
    // A button — recalibrate tilt (swapped for GameSir Cyclone)
    const aIdx = this.input._gpSwapAB ? 1 : 0;
    const a = gp.buttons[aIdx] && gp.buttons[aIdx].pressed;
    // L3 (button 10) — quick gyro recenter
    // #578: either stick click (or both together) recenters the gyro.
    const l3 = !!((gp.buttons[10] && gp.buttons[10].pressed) || (gp.buttons[11] && gp.buttons[11].pressed));

    // E-3 · X is the talk button: tap it to call a sprint, or hold it and flick
    // the d-pad to send an emote. The d-pad's normal jobs (safety, speed) are
    // untouched — they simply do not fire while X is held,
    // so one spare button buys the whole vocabulary with no conflicts.
    const x = gp.buttons[2] && gp.buttons[2].pressed;
    if (x && !this._gpPrevX) this._emoteSentThisHold = false;   // fresh press
    if (x) {
      const emote = (up && !this._dpadPrevUp) ? EMOTES[0]
        : (down && !this._dpadPrevDown) ? EMOTES[1]
        : (left && !this._dpadPrevLeft) ? EMOTES[2]
        : (right && !this._dpadPrevRight) ? EMOTES[3] : null;
      if (emote) { this._sendEmote(emote); this._emoteSentThisHold = true; }
      this._gpPrevX = x;
      this._dpadPrevUp = up; this._dpadPrevDown = down;
      this._dpadPrevLeft = left; this._dpadPrevRight = right;
      return;
    }
    // Released without having sent an emote: that was a sprint call.
    if (this._gpPrevX && !this._emoteSentThisHold) this._callSprint();
    this._gpPrevX = x;

    if (up && !this._dpadPrevUp) this.safetyBtn.click();
    if (down && !this._dpadPrevDown) this.speedBtn.click();
    // #881: ← ended the ride and → restarted it from the checkpoint, on one press with no confirm, right beside
    // the stick people steer with. Both are in the pause menu (END RIDE, CHECKPOINT RESTART) and nowhere else.
    // #459 item 6: in a solo tutorial Y / △ is SKIP TUTORIAL (the on-screen button's glyph).
    if (y && !this._gpPrevY && hostY === null) {
      const skip = document.getElementById('btn-tutorial-skip');
      if (this._tutorialActive && skip && skip.classList.contains('visible')) this._skipTutorial('pad_y');
      else this.recorder.saveClip();
    }
    if (a && !this._gpPrevA && (this.input.motionEnabled || this.input.gyroConnected)) {
      this._recalibrateTilt();
    }
    if (l3 && !this._gpPrevL3 && this.input.gyroConnected) {
      this.input.recenterGyro();
      const flash = document.getElementById('calibrate-flash');
      if (flash) { flash.style.display = 'block'; setTimeout(() => { flash.style.display = 'none'; }, 400); }
    }

    this._dpadPrevUp = up;
    this._dpadPrevDown = down;
    this._dpadPrevLeft = left;
    this._dpadPrevRight = right;
    this._gpPrevY = y;
    this._gpPrevA = a;
    this._gpPrevL3 = l3;
  }

  /**
   * #578 · local co-op: the stoker's own pad recenters their gyro with a stick
   * click (L3, R3 or both), the same as the captain's. P2 had no binding, so a
   * stoker could not recalibrate at all.
   */
  _pollP2Recenter() {
    const im = this.inputP2;
    if (this.mode !== 'local' || !im || !im.gamepadConnected) { this._gpPrevP2L3 = false; return; }
    const gp = im.getGamepadState();
    if (!gp || !gp.buttons) return;
    const click = !!((gp.buttons[10] && gp.buttons[10].pressed) || (gp.buttons[11] && gp.buttons[11].pressed));
    if (click && !this._gpPrevP2L3) {
      if (im.gyroConnected) { im.recenterGyro(); im.calibrateGyro(); }
      if (im.motionEnabled) im.startTiltCalibration();
      const flash = document.getElementById('calibrate-flash');
      if (flash) { flash.style.display = 'block'; setTimeout(() => { flash.style.display = 'none'; }, 400); }
      try { analytics.trackEvent('recenter', { seat: 'p2' }); } catch {}
    }
    this._gpPrevP2L3 = click;
  }

  /**
   * #581 · versus: every seated pad recenters its own gyro with a stick click
   * (L3, R3 or both) — the captain's L3 in solo, the stoker's in co-op (#578).
   * _pollDpad / _pollP2Recenter are skipped in versus, so no versus player
   * had the binding, P1 included.
   */
  _pollVersusRecenter() {
    if (!this.versusRigs) return;
    if (!this._gpPrevVersusL3) this._gpPrevVersusL3 = new Map();
    let recentered = false;
    for (const rig of this.versusRigs) {
      for (const m of rig.members) {
        const im = m.input;
        if (!im || m.type === 'bot' || !im.gamepadConnected) { this._gpPrevVersusL3.set(im, false); continue; }
        const gp = im.getGamepadState();
        if (!gp || !gp.buttons) continue;
        const click = !!((gp.buttons[10] && gp.buttons[10].pressed) || (gp.buttons[11] && gp.buttons[11].pressed));
        if (click && !this._gpPrevVersusL3.get(im)) {
          if (im.gyroConnected) { im.recenterGyro(); im.calibrateGyro(); }
          if (im.motionEnabled) im.startTiltCalibration();
          recentered = true;
          try { analytics.trackEvent('recenter', { seat: 'versus', team: rig.id }); } catch {}
        }
        this._gpPrevVersusL3.set(im, click);
      }
    }
    if (recentered) {
      const flash = document.getElementById('calibrate-flash');
      if (flash) { flash.style.display = 'block'; setTimeout(() => { flash.style.display = 'none'; }, 400); }
    }
  }

  _updateConnBadge() {
    if (!this.net) return;
    const typeEl = document.getElementById('conn-type');
    const pingEl = document.getElementById('conn-ping');
    const transport = this.net.transport === 'relay' ? 'RELAY' : 'P2P';
    if (typeEl) typeEl.textContent = transport;
    if (pingEl) pingEl.textContent = Math.round(this.net.pingMs) + 'ms';
  }

  // ============================================================
  // OVERLAY BUTTON TAP HELPER (touch + click for mobile)
  // ============================================================

  _onTap(id, handler) {
    const el = document.getElementById(id);
    // touchend fires reliably on mobile even when click doesn't
    // (body touch-action:none can suppress click synthesis in some browsers)
    el.addEventListener('touchend', (e) => {
      e.preventDefault();  // prevent subsequent click from double-firing
      handler();
    });
    el.addEventListener('click', handler);
  }

  // ============================================================
  // OVERLAY GAMEPAD NAVIGATION (game-over & victory)
  // ============================================================

  // Overlay gamepad nav now delegates to the shared FocusController (#318).
  // These wrappers keep the existing call sites unchanged.
  _setOverlayButtons(buttons, initialFocus = 0) {
    this._overlayBack = null;
    this._overlayFocus.setItems(buttons, initialFocus);
  }

  _clearOverlayButtons() {
    this._overlayBack = null;
    this._overlayFocus.clear();
  }

  _pollOverlayGamepad() {
    // The phone QR panel is on top; when it closes, a button still held
    // from closing it is not a fresh press here.
    if (this._phonePanelOpen()) { this._overlayAfterPanel = true; return; }
    if (this._overlayAfterPanel) { this._overlayAfterPanel = false; this._overlayFocus.reprime(); }
    // #517: the right stick scrolls whatever is open (Settings, a long result screen).
    const gp = this.menuInput.gamepadConnected ? this.menuInput.getGamepadState() : null;
    if (gp) scrollWithStick(this._overlayScrollBox(), gp.axes[3]);
    this._overlayFocus.poll();
  }

  /**
   * #517 · the box the pad scrolls on the open overlay: Settings' card, else
   * the body of the topmost open sheet that overflows.
   * @returns {HTMLElement | null}
   */
  _overlayScrollBox() {
    if (this._optionsOpen) return document.querySelector('#options-overlay .options-card');
    const sheets = /** @type {any[]} */ (Array.from(document.querySelectorAll('uf-sheet[open]')))
      .filter((s) => s.getBoundingClientRect().width > 0 && s.body && s.body.scrollHeight > s.body.clientHeight + 1);
    return sheets.length ? sheets[sheets.length - 1].body : null;
  }

  // ============================================================
  // TREE COLLISION
  // ============================================================

  _getFpsStats() {
    if (this._fpsFrameCount === 0) return { avg_fps: null, min_fps: null };
    const avgDt = this._fpsDtSum / this._fpsFrameCount;
    return {
      avg_fps: Math.round(1 / avgDt),
      min_fps: this._fpsMaxDt > 0 ? Math.round(1 / this._fpsMaxDt) : null,
    };
  }

  _resetFpsStats() {
    this._fpsDtSum = 0;
    this._fpsFrameCount = 0;
    this._fpsMinDt = Infinity;
    this._fpsMaxDt = 0;
    this._rideStartTier = null;
    this._rideAutoChanged = false;
    this._rideAutoUp = false;
  }

  // ============================================================
  // B-2 · CRASH IS A BEAT, NOT A MENU
  // ============================================================
  //
  // A crash used to cost 6-9 seconds: 2 s on the ground, a modal to read and
  // click through, then a full 3 s countdown. That is a punishment for a game
  // whose comedy IS the falling over. Now: tumble, honks, ~1.2 s down, then a
  // 1.5 s countdown straight back onto the road. No modal.
  //
  // The modal is still the right answer when the ride is actually over or the
  // player is actually stuck, so it is kept for:
  //   - the timer running out, or the player pressing END RIDE
  //   - a ranked run (Phase D), where a crash ends the attempt
  //   - the THIRD crash in the same segment: at that point the player is stuck,
  //     not unlucky, and the existing DDA assist offer is worth showing.

  /**
   * Called the frame the bike finishes falling. The rule itself lives in
   * js/crash-policy.js so it can be tested; this method is the wiring.
   */
  _onCrashRecovered() {
    const segmentKey = this.raceManager ? this.raceManager.passedCheckpoints.size : 0;
    this._crashState = countCrash(this._crashState || { segmentKey: -1, crashes: 0 }, segmentKey);
    // (Map Tourist has one "segment", the whole ride, and nothing to be stuck on: the bike is moved clear instead)
    const decision = decideAfterCrash({
      crashesThisSegment: this.isTourist ? 1 : this._crashState.crashes
    });

    if (decision.action === 'modal') {
      this._showGameOver();
      return;
    }

    // Quick recovery. _resetGame already handles checkpoint restore, DDA,
    // collectibles and the EVT_RESET message to the stoker; the only change is
    // the shorter countdown it lands in.
    if (this._crashRecoverStartedAt) {
      const ms = performance.now() - this._crashRecoverStartedAt;
      try { analytics.trackCrashRecover(ms, this._lastCrashCauseForStats || 'balance'); } catch {}
      this._crashRecoverStartedAt = 0;
    }
    if (this.raceManager) this.raceManager.crashCount++;
    this._quickCountdown = true;
    this._resetGame();
    this._quickCountdown = false;
  }

  /** So Close: where this ride's last checkpoint sits (0 = none; the tracker falls back to the last 10 m). */
  _lastCheckpointM() {
    const rm = this.mode === 'versus' ? null : this.raceManager;
    if (rm && Array.isArray(rm.checkpoints)) return rm.checkpoints.length ? lastCheckpointM(rm.raceDistance, rm.checkpointInterval) : 0;
    const lvl = this.lobby && this.lobby.selectedLevel;
    return lvl ? lastCheckpointM(lvl.distance, lvl.checkpointInterval) : 0;
  }

  _recordCrash(cause, bike = this.bike) {
    // B-2: start the clock on the recovery the moment of impact, so
    // crash_recover measures what the player actually waits through, and let
    // the geese enjoy themselves.
    this._crashRecoverStartedAt = performance.now();
    this._lastCrashCauseForStats = cause;
    if (this.audioEngine) {
      // Balance crashes have no impact sound of their own (tree and obstacle hits
      // play one at the collision site), so give this one a thump too.
      if (cause === 'balance') this._playCrash(0.9);
      this.audioEngine.honkBurst(2 + (Math.random() < 0.35 ? 1 : 0));
    }

    // Capture crash data at the moment of impact (speed/lean are still valid)
    this._lastCrashCause = cause;
    if (bike && !bike.fallen) bike._crashCause = cause;   // #484: read by the crash scene's throw (onFall)
    // #401: a Slingshot crash is not a ride crash (no Goose Down, So Close, False Start).
    if (this._rideSystemOn('achievements')) this.achievements.crash(cause, {   // #401
      ref: this.mode === 'versus' ? null : this.raceManager,
      distance: bike ? bike.distanceTraveled : 0,
      raceDistance: (this.mode === 'versus'
        ? (this.lobby.selectedLevel && this.lobby.selectedLevel.distance)
        : (this.raceManager && this.raceManager.raceDistance)) || 0,
      lastCheckpoint: this._lastCheckpointM(),   // So Close: past the last checkpoint
    });
    if (bike) {
      analytics.trackRideEvent('crash', bike.distanceTraveled, {
        lean_angle: bike.lean,
        speed: bike.speed,
        cause,
        input_method: analytics.getInputMethod(),
      });
      analytics.flushRideEvents();
    }
  }

  // Default args keep the solo/co-op call sites byte-identical in behavior;
  // versus passes each rig's bike/camera plus that team's inputs so only
  // the crashing team's controllers rumble.
  /**
   * Stand up the optional physics sidecar for this ride (issue #388).
   *
   * Purely visual — crash tumbles, knocked pylons, goose strikes. Nothing it
   * produces is read back into handling or written to the wire, so a player
   * running with it on and a partner running with it off stay in perfect sync.
   *
   * @param {BikeModel[]} bikes every bike whose crash should tumble
   */
  _setupPhysicsFx(bikes) {
    this._teardownPhysicsFx();
    if (!getPhysicsFx(this._lowQuality) || !this.world || !this.world.roadPath) return;

    this.physicsFx = new PhysicsFx(this.scene, this.world.roadPath);
    // Start the ~1MB WASM fetch now, during the countdown, so the first crash
    // of a session isn't the thing waiting on it. If it hasn't landed by then,
    // that crash simply uses the canned fall.
    this.physicsFx.warm();
    if (this.geeseManager) this.geeseManager.physicsFx = this.physicsFx;

    this._physicsBikes = bikes.filter(Boolean);
    for (const bike of this._physicsBikes) {
      // #484: the crash scene (rag dolls, hats); slow-mo where the view is ours to slow (not online co-op,
      // where the captain's frame pacing feeds the stoker)
      bike.onFall = (b) => {
        if (!this.physicsFx) return;
        // #484 versus: the parts can hit the other team (a wobble); never in online modes
        const others = this.mode === 'versus' ? this._physicsBikes.filter(x => x !== b) : [];
        this.physicsFx.crashTumble(b, { cause: b._crashCause || 'balance', slowMo: this._crashSlowMoMode(), others });
      };
      bike.onReset = (b) => { if (this.physicsFx) this.physicsFx.releaseCrash(b); };
    }
  }

  /** #484: modes whose crashing view may slow down (the slow-mo moment). */
  _crashSlowMoMode() {
    return this.mode === 'solo' || this.mode === 'local' || this.mode === 'versus';
  }

  /** #484: the time scale of this bike's view (1 unless it is in a crash's slow-mo moment). */
  _crashScale(bike) {
    if (!bike || !bike.fallen || !bike._slowMoStart) return 1;
    return crashTimeScale((performance.now() - bike._slowMoStart) / 1000);
  }

  /** #484: the race clock is held while this bike's view is slowed. */
  _crashClockHeld(bike) {
    return !!(bike && bike.fallen && bike._slowMoStart && clockHeld((performance.now() - bike._slowMoStart) / 1000));
  }

  /** Tear the sidecar down and give every bike its own transform back. */
  _teardownPhysicsFx() {
    for (const bike of this._physicsBikes || []) {
      bike.onFall = null;
      bike.onReset = null;
      bike.transformOverride = false;
      bike._tumbleHandle = null;
    }
    this._physicsBikes = [];
    if (this.geeseManager) this.geeseManager.physicsFx = null;
    if (this.physicsFx) {
      this.physicsFx.dispose();
      this.physicsFx = null;
    }
  }

  /**
   * Send a struck pylon tumbling. Must run BEFORE bike._fall(), which zeroes
   * the speed the launch is scaled from.
   *
   * No-ops unless the sidecar is live — the pylon is only retired from its pool
   * when there is something to replace it with, so with physics off it stays
   * standing exactly as it does today.
   */
  _knockPylon(item, bike) {
    if (!this.physicsFx || !this.physicsFx.ready || !this.obstacleManager) return;
    const mesh = this.obstacleManager.knockOut(item);
    if (!mesh) return;
    this.physicsFx.knockProp(
      mesh,
      { x: item._worldX, y: item._worldY, z: item._worldZ },
      bike.heading, bike.speed, item.roadD,
    );
  }

  /**
   * #907 · Grandma's house is solid: a bike that reaches it is held at the wall and slides along it, losing
   * speed, through the finish slow motion too.
   */
  _keepOutOfHouse(bike, dt) {
    const push = bike && this.world && this.world.housePush ? this.world.housePush(bike) : null;
    if (!push) return;
    bike.position.x += push.x;
    bike.position.z += push.z;
    bike.speed *= Math.pow(0.5, dt / 0.25);
    bike._applyTransform();
  }

  _checkTreeCollision(bike = this.bike, chaseCam = this.chaseCamera, hapticTargets = null) {
    if (bike.fallen || bike.speed < 0.5) return;
    // Skip tree collision when level config disables it — only pylons matter
    const level = this.lobby.selectedLevel;
    if (level && level.treeCollision === false) {
      // Still check pylon collision
      const pylon = this.obstacleManager && this.obstacleManager.checkCollision(bike);
      if (pylon) this._collide('obstacle', bike, chaseCam, hapticTargets, pylon);
      return;
    }
    const result = this.world.checkTreeCollision(
      bike.position, bike.roadD, bike.heading
    );
    if (result.hit) {
      this._collide('tree', bike, chaseCam, hapticTargets);
      return;
    }
    // Pylon obstacle collision
    const pylon = this.obstacleManager && this.obstacleManager.checkCollision(bike);
    if (pylon) this._collide('obstacle', bike, chaseCam, hapticTargets, pylon);
  }

  /**
   * The tutorial's big banner (#tutorial-crash) for a bump (#883): "Bump!" and a hint,
   * then gone. The ride goes on.
   */
  _showTutorialBump(hint) {
    const el = document.getElementById('tutorial-crash');
    const textEl = document.getElementById('tutorial-crash-text');
    const hintEl = document.getElementById('tutorial-crash-hint');
    if (!el || !textEl || !hintEl) return;
    textEl.textContent = 'Bump!';
    hintEl.textContent = hint;
    el.classList.add('visible');
    clearTimeout(this._tutBumpTimer);
    this._tutBumpTimer = setTimeout(() => {
      el.classList.remove('visible');
      textEl.textContent = 'Oops! Try again';   // the crash banner's own words, for a real tutorial crash
    }, 1500);
  }

  /**
   * A tree or a pylon hit: the geese fall off. In the tutorial they can't (#883): the
   * preset already keeps the balance from tipping over (safetyDefault), and a collision
   * there is a bump instead (Pete, 2026-11-26): a big "Bump!" banner with a hint and the
   * controller's haptic, the pylon still knocked flat and a small camera shake, but no
   * fall, no restart, no crash on the record and no crash sound. The tutorial's own
   * coaching ("Weave to the other side of the pylon!") still answers a wrong-side pass.
   */
  _collide(cause, bike, chaseCam, hapticTargets, pylon = null) {
    if (this._tutorialActive) {
      const now = performance.now();
      if (pylon) this._knockPylon(pylon, bike);
      else if (now - (this._tutBumpAt || 0) < 600) return;   // a tree stays touching for a while
      this._tutBumpAt = now;
      chaseCam.shakeAmount = 0.12;
      hapticTreeHit(hapticTargets);
      this._showTutorialBump(pylon ? 'Steer around the cones!' : 'Stay on the road!');
      return;
    }
    this._recordCrash(cause, bike);
    if (pylon) this._knockPylon(pylon, bike);
    bike._fall();
    chaseCam.shakeAmount = cause === 'tree' ? 0.2 : 0.25;
    this._playCrash(cause === 'tree' ? 0.85 : 1.0);
    hapticTreeHit(hapticTargets);
  }

  _hapticOffRoadCheck() {
    if (this.bike.fallen || this.bike.speed < 1) return;
    const frontOff = Math.max(0, Math.abs(this.bike._frontWheelOffset) - 2.5);
    const rearOff = Math.max(0, Math.abs(this.bike._rearWheelOffset) - 2.5);
    const intensity = Math.min(Math.max(frontOff, rearOff) / 3, 1);
    if (intensity > 0) hapticOffRoad(intensity);
  }

  // ============================================================
  // RIDE WARM-UP (js/gpu-warmup.js)
  // ============================================================
  //
  // Measured 2026-11-17 on a first solo ride: the countdown's first frame took ~400 ms and Grandma's
  // arrival another ~450 ms, and the ride's first second had five frames of 40 to 90 ms. All of it was the
  // graphics driver linking shaders at the first draw of things built for the ride (its bike, presents,
  // cones, tokens and their effects, then Grandma, her house, the woodpile). So:
  //   - as the countdown starts, the picture holds for a moment (no render) while everything not yet
  //     drawn is compiled in the background and given its first draw off-screen; the countdown's clock
  //     waits with it. Then the ride shows, whole.
  //   - during the ride, the scene is checked a few times a second for things built since and not yet in
  //     view, and they get the same treatment before they come into view.
  //   - a model loaded later (Grandma) is warmed before it joins the scene (world.warm).

  _initRideWarm() {
    this._rideWarm = new WarmQueue();
    this._warmGate = false;        // true: the game's own renders of the scene are skipped (the picture holds)
    this._warmGateUntil = 0;
    this._warmDrawing = false;
    this._rideWarming = false;
    this._rideWarmStart = 0;
    this._rideWarmFrame = 0;
    const draw = this.renderer.render.bind(this.renderer);
    this.renderer.render = (scene, camera) => {
      if (this._warmGate && !this._warmDrawing && scene === this.scene) {
        if (performance.now() < this._warmGateUntil) return;
        this._warmGate = false;    // (it never holds longer than its limit, whatever the warm-up is doing)
      }
      draw(scene, camera);
    };
  }

  /** A ride's countdown is starting: hold the picture while what was built for it is warmed. */
  _beginRideWarm() {
    if (!this._rideWarm) return;
    this._warmGate = true;
    this._warmGateUntil = performance.now() + 1500;
    this._rideWarmStart = 2;       // (the countdown's first update builds the road's props: start after it)
    this._recorderPrimed = false;
  }

  /** Each frame of a countdown or a ride: start or repeat the scan, and run the queued first draws. */
  _tickRideWarm() {
    if (this._rideWarmStart) {
      if (--this._rideWarmStart === 0) this._warmRideScene(true);
    } else if (!this._rideWarming && (++this._rideWarmFrame % 20) === 0) {
      this._warmRideScene(false);
    }
    this._warmDrawing = true;
    try { this._rideWarm.step(); } finally { this._warmDrawing = false; }
    // the clip recorder's own first paints, in the countdown too (asked again until it is recording)
    if (!this._recorderPrimed && this.state === 'countdown' && this.recorder && this.recorder.prime) {
      try { this._recorderPrimed = this.recorder.prime(this._buildRecordState(this.sharedPedal || this.pedalCtrl)); }
      catch (e) { this._recorderPrimed = true; }
    }
  }

  async _warmRideScene(held) {
    if (this._rideWarming) return;
    this._rideWarming = true;
    try { await warmScene(this.renderer, this.scene, this.camera, { queue: this._rideWarm }); }
    catch (e) { /* drawn for real as before */ }
    finally {
      this._rideWarming = false;
      if (held) this._warmGate = false;
    }
  }

  /** A model loaded mid-ride (Grandma): warmed off-screen before it joins the scene. */
  _warmModel(object) {
    if (!this._rideWarm || !(this.state === 'countdown' || this.state === 'playing')) return Promise.resolve();
    return warmUp(this.renderer, object, this.camera, this.scene, { queue: this._rideWarm, offscreen: true }).catch(() => {});
  }

  // ============================================================
  // MAIN LOOP
  // ============================================================

  _loop(timestamp) {
    requestAnimationFrame((t) => this._loop(t));

    // GL context lost (GPU driver reset): skip all work until the
    // restore event — or the reload fallback — fires. Rendering into a
    // dead context just floods the log with context-creation errors.
    if (this._glContextLost) {
      this.lastTime = timestamp;
      return;
    }

    this.fpsMeter.tick(timestamp);
    if (this.perfReadout) this.perfReadout.tick(timestamp);
    // new models' first draws, before this frame's own render (js/gpu-warmup.js)
    if (this.state === 'countdown' || this.state === 'playing') this._tickRideWarm();
    else if (this._rideWarm && (this._rideWarm.size || this._warmGate)) { this._rideWarm.flush(); this._warmGate = false; }
    // Each ride starts the Auto watcher's grace period afresh (closing
    // Options or the input choice does too, see _closeOptions).
    if (this.state !== 'playing') this._autoWatching = false;
    this._syncRideFinished();

    // A tier change that moves the riders default waits for the lobby (it
    // loads a different bike). Options may be open over the lobby, so here.
    if (this._ridersPending && this.state === 'lobby') {
      this._ridersPending = false;
      this._applyShowRiders(getShowRiders());
      this._updateOptionsShowRidersUI();
    }

    // Advance the controller manager once per frame: it binds a slot on a press
    // (Gamepad API or the WebHID pool), unbinds one on the leave gesture, and
    // keeps a slot whose controller disconnected. Must run before any input reads.
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const mgr = this.controllerManager;
    // Steam's XInput slots (null off Steam): core tells Steam's virtual twin of a
    // controller from a real pad with them (#581, controller-core 0.7).
    mgr.setSteamInputMap(steamXInputMap());
    // A Steam Controller switched off (it stops reporting for 4 s; the Puck stays
    // connected) frees its seat on the lobby screens, so another pad can take it and
    // the lists stop showing it. Mid-ride its PlayerControllerSlot is kept: the
    // disconnect pause reads its controller's availability (InputManager.gamepadConnected), and its first report back resumes.
    // A disconnected controller's slot is kept everywhere (it comes straight back).
    // So the manager keeps every slot (Infinity, set at construction) and the lobby
    // unbinds the slot of a controller that stopped reporting, below.
    this._slotsUnboundThisFrame.length = 0;
    mgr.ingestFrame(pads, performance.now());
    if (this._p1Restore && this._p1Restore()) this._p1Restore = null;   // #909 · a refused move up, undone
    if (this._hostPrompt) this._pollHostPrompt(pads);   // #909, lab #196
    // Lab #196 · a phone controller's Become host follows the prompt (phones that join meanwhile
    // too), and the prompt's words follow the controllers here (twice a second).
    this._syncHostOffers();
    if (this._hostPrompt && !this._hostPrompt.taken && (this._hostWordsTick = ((this._hostWordsTick || 0) + 1) % 30) === 0) this._syncHostPrompt();
    if (this.state === 'lobby') {
      // Lab #196 review · the host's switched-off Steam Controller keeps its slot while another
      // player is here: it is Unavailable, so the lab's "unavailable" prompt follows in 10 s
      // (unbinding it would make the host leave: the "left" prompt after 4 s).
      const others = mgr.players.some((p) => p !== mgr.host);
      for (const slot of mgr.playerControllerSlots) {
        const c = slot.controller;
        if (others && c && mgr.isHostController(c)) continue;
        if (slot.hidDevice && c && !c.available && c.unavailableBecause === 'stopped-reporting') {
          mgr.unbindPlayerControllerSlot(slot, { reason: 'unavailable' });
          console.log(`[manager] ${slot.id}: its controller stopped reporting (switched off); slot unbound`);
        }
      }
    }
    // Core unbound a slot (its controller stopped reporting, or it held Steam's
    // twin): whoever the lobby seated with it gets up.
    if (this.state === 'lobby' && this.lobby && this.lobby._dropPlayerOfSlot) {
      for (const { id, reason } of this._slotsUnboundThisFrame) {
        if (reason === 'unavailable') this.lobby._dropPlayerOfSlot(id, 'its controller went quiet (switched off)');
        else if (reason === 'duplicate') this.lobby._dropPlayerOfSlot(id, "held Steam's XInput twin of a seated controller");
      }
    }

    // Poll gamepad every frame before reading any input
    this.input.pollGamepad();
    if (this.inputP2) this.inputP2.pollGamepad();
    this._reportFrozenMotion();
    if (this.versusRigs) {
      for (const rig of this.versusRigs) {
        for (const m of rig.members) {
          if (m.input !== this.input) m.input.pollGamepad();
        }
      }
    }

    this._syncPhonePad();
    this._syncPadMenus();

    // Start button → the pause menu mid-ride, the options overlay elsewhere
    this._pollStartButton();
    // Help over the pause menu: only its navigation runs (the ride stays frozen underneath).
    if (this._helpSheet) {
      this._pollOverlayGamepad();
      this.input.consumeTaps();
      if (this.mode === 'versus' && this.versusRigs) this._renderVersusViews();
      else this._renderStatic();
      return;
    }
    // If options overlay is open, only poll overlay navigation — skip game updates
    if (this._optionsOpen) {
      this._pollOverlayGamepad();
      this.input.consumeTaps(); // drain buffered input so it doesn't fire when overlay closes
      if (this.mode === 'versus' && this.versusRigs) this._renderVersusViews();
      else this._renderStatic();
      if (this.frontView) this.frontView.hide();
      return;
    }
    // Stoker input-choice overlay: allow gamepad selection while it's up.
    if (this._inputChoiceOpen) {
      this._pollOverlayGamepad();
      this.input.consumeTaps();
      this.renderer.render(this.scene, this.camera);
      if (this.frontView) this.frontView.hide();
      return;
    }

    const rawDt = (timestamp - this.lastTime) / 1000;
    const dt = Math.min(rawDt, 0.05);
    this.lastTime = timestamp;

    const roadPath = this.world.roadPath;

    if (this.state === 'playing') {
      // FPS sampling — track frame times during gameplay only. Uses the
      // unclamped frame time (the 0.05 physics clamp capped reported fps at
      // ≥20, hiding the worst phone lag — #390); gaps over 1s are tab/app
      // pauses, not frames.
      if (rawDt > 0 && rawDt < 1) {
        if (this._fpsFrameCount === 0) this._rideStartTier = this._quality;
        this._fpsDtSum += rawDt;
        this._fpsFrameCount++;
        if (rawDt < this._fpsMinDt) this._fpsMinDt = rawDt;
        if (rawDt > this._fpsMaxDt) this._fpsMaxDt = rawDt;
      }
      // Auto: a ride that stays slow steps the quality down a tier, and
      // remembers it for next time (and that the tier it left was too slow).
      // A ride that stays well above target for about a minute steps up one
      // tier (#456 Q2): once per ride, and never back to a tier rides proved
      // too slow while that's remembered (AUTO_TIER_DAYS in js/quality.js).
      // Versus (2+ views) and Tourist (streamed 3D tiles) are heavier than
      // a normal ride; they don't teach Auto anything about normal rides.
      // On a desktop Auto stops at Medium: Low hides the riders, so it stays
      // a manual choice there (phones and TVs already ride without riders).
      const autoFloor = autoFloorTier(isLowPower);
      const canDown = tierRank(this._quality) > tierRank(autoFloor);
      const autoUp = this._rideAutoUp ? null : autoStepUpTarget({ tier: this._quality, slow: this._autoSlowTier });
      const autoWatch = this._autoWatcher && this._qualityAuto && (canDown || autoUp) &&
        this.mode !== 'versus' && !this.isTourist && !this._proceduralWorld;
      if (autoWatch && !this._autoWatching) { this._autoWatcher.reset(); this._autoWatching = true; }
      const autoStep = autoWatch ? this._autoWatcher.sample(rawDt, { canDown, canUp: !!autoUp }) : null;
      if (autoStep === 'down') {
        const next = tierBelow(this._quality);
        console.log(`[QUALITY] rides are slow — Auto steps down to ${next}`);
        this._autoSlowTier = this._quality;
        saveLearnedAutoTier(next, undefined, undefined, this._autoSlowTier);
        this._setTier(next);
        this._rideAutoChanged = true;
        try { analytics.trackEvent('quality_auto_down', { tier: next }); } catch (e) {}
      } else if (autoStep === 'up' && autoUp) {
        console.log(`[QUALITY] rides are fast — Auto tries ${autoUp}`);
        saveLearnedAutoTier(autoUp, undefined, undefined, this._autoSlowTier);
        this._setTier(autoUp);
        this._rideAutoUp = true;
        try { analytics.trackEvent('quality_auto_up', { tier: autoUp }); } catch (e) {}
      }

      // D-pad actions (safety/speed) — singleton-bike shortcuts,
      // skipped in versus (reset/safety would only act on the parked bike).
      // Disconnect pause: a dropped controller / partner freezes the ride.
      if (this.mode !== 'versus' && this._tickDropPause()) {
        // paused — nothing else runs this frame
      } else {
      if (this.mode === 'versus') this._pollVersusRecenter();
      else { this._pollDpad(); this._pollP2Recenter(); }

      // #641: any help the ride uses keeps a Daily time off the board.
      if (this.mode !== 'versus' && this.mode !== 'stoker') this._noteRideAided();
      // Playing state — dispatch by mode
      if (this.mode === 'solo' || (this.isSlingshot && this.mode === 'local')) {   // #931: one coasting bike, two leans
        this._updateSolo(dt * this._crashScale(this.bike));   // #484 slow-mo
      } else if (this.mode === 'captain') {
        this._updateCaptain(dt);
      } else if (this.mode === 'stoker') {
        this._updateStoker(dt);
      } else if (this.mode === 'local') {
        this._updateLocal(dt * this._crashScale(this.bike));  // #484 slow-mo
      } else if (this.mode === 'versus') {
        this._updateVersus(dt);
      }
      }
    } else if (this.state === 'finishCinematic') {
      // Cinematic finish camera owns its own world/bike updates and
      // render — bypass the chase cam so it doesn't fight the swing.
      this._updateFinishCinematic(dt);
    } else if (this.state === 'versusCinematic') {
      // Versus winner fly-around — full-frame orbit of the winning bike.
      this._updateVersusFinishCinematic(dt);
    } else {
      // Lobby / countdown / instructions / victory / gameover: render static scene
      if (this.state === 'countdown') this._updateCountdown(dt);
      // #931: a co-op pull needs both controllers, so a dropped one pauses the aim too.
      if (this.state === 'slingAim' && !(this._slingDuo() && this._tickDropPause())) this._updateSlingAimState(dt);
      if (this.state === 'slingTally') this._updateSlingTally(dt);
      if (this.state === 'gameover' || this.state === 'victory' || this.state === 'versusResults' ||
          this.state === 'slingGarage' || this.state === 'slingResults' || this._intro ||
          document.getElementById('disconnect-overlay').style.display !== 'none') this._pollOverlayGamepad();
      if (this.state === 'slingResults') this._pollSlingP2Again();   // #931
      if (this.mode === 'versus' && this.versusRigs) {
        // Versus non-playing states (instructions/countdown/results) still
        // render split so both teams see their own start line.
        const [a, b] = this.versusRigs;
        this.world.update(a.bike.position, a.bike.roadD, dt, { pos: b.bike.position, d: b.bike.roadD });
        for (const rig of this.versusRigs) {
          rig.chaseCamera.update(rig.bike, dt, roadPath);
          if (rig.archIndicator._visible) {
            rig.archIndicator.update(rig.bike, 0, 0);
            rig.applyArchLayer();
          }
        }
        // Keep the team panels current outside 'playing' too — without
        // this the rematch countdown showed the PREVIOUS race's distances
        // until GO (panels only refreshed inside _updateVersus).
        if (this.versusHud) this.versusHud.update();
        this._renderVersusViews();
      } else {
        this.world.update(this.bike.position, this.bike.roadD, dt);
        this.world.updateFinishFx(dt);   // #478 · a pile still landing when the victory screen opens
        if (this.state === 'slingAim') this._placeSlingCamera();
        else if (!(this._arrivalHold && this.state === 'victory')) this.chaseCamera.update(this.bike, dt, roadPath);   // (#802: held over the place)
        if (this.archIndicator._visible) this.archIndicator.update(this.bike, 0, 0);

        if (this.state === 'lobby') this._renderStatic();
        else this.renderer.render(this.scene, this.camera);
      }
    }


    // Show Solo: a solo ride shows only the captain goose (cached; the Options
    // toggle and a mode change both apply on the next frame).
    if (this._showSolo === undefined) this._showSolo = getShowSolo();
    if (this.bike && this.bike.goose) this.bike.setSoloRider(this.mode === 'solo' && this._showSolo);
    this._syncRiderLooks();

    // Front-view PiP — composite a front-facing "selfie cam" of the bike
    // into the lower-right corner, on top of whatever was just rendered.
    // Only while a ride is on screen (not during the cinematic, which runs
    // its own camera choreography).
    if (this.frontView && this.frontView.enabled && this.bike &&
        this.mode !== 'versus' && this._quality !== 'low' &&
        (this.state === 'playing' || this.state === 'countdown')) {
      this.frontView.update(this.bike, dt);
      this.frontView.render(this.renderer, this.scene);
    } else if (this.frontView) {
      // Not shown in Versus (split-screen) — that integration is a follow-up.
      this.frontView.hide();
      this.frontView.reset();
    }

    // Controller overlay tiles — fed the same slots the riders just steered
    // from. After the front view, so the tiles can dodge wherever it landed.
    if (this.controllerHud.enabled) {
      this.controllerHud.update({
        state: this.state,
        mode: this.mode,
        manager: this.controllerManager,
        versusRigs: this.versusRigs,
        input: this.input,
        inputP2: this.inputP2,
        localP2Type: this._localP2Type,
        pads,
      });
    }

    // Clear buffered tap flags after all input has been read this frame
    this.input.consumeTaps();
    if (this.inputP2) this.inputP2.consumeTaps();
    if (this.versusRigs) {
      for (const rig of this.versusRigs) {
        for (const m of rig.members) {
          if (m.input !== this.input) m.input.consumeTaps();
        }
      }
    }
  }

  // ============================================================
  // SOLO UPDATE
  // ============================================================

  _updateSolo(dt) {
    // Feed bike speed to input manager for velocity-dependent sensitivity
    this.input.bikeSpeed = this.bike.speed;
    this.input.bikeMaxSpeed = TUNE.maxSpeed || 19;

    let pedalResult = this._calibSuppressPedals
      ? { acceleration: 0, braking: false, wobble: 0, crankAngle: this.pedalCtrl.crankAngle || 0 }
      : this.pedalCtrl.update(dt);
    if (this.isSlingshot) pedalResult = this._slingPedal(pedalResult);
    else this._playPedalTaps(this.pedalCtrl);
    // #644 · the bot answers the player's strokes: its sync is the player's own steadiness (js/player-bots.js)
    if (this._botSync && this._botRideId()) {
      this._botSync.feed(this.pedalCtrl.tapEvents);
      this._botSync.update(dt);
      this.hud.setRemoteSync(this._botSync.offsetScore);
    }
    const balanceResult = this.balanceCtrl.update(this.bike, 0, this.collectibleManager, this.obstacleManager);
    // #931 · co-op Slingshot: the two leans average, as on the road (_updateCaptain).
    let lean2 = 0;
    const lean1 = balanceResult.leanInput;
    if (this.isSlingshot && this._slingDuo()) {
      this.inputP2.bikeSpeed = this.bike.speed;
      this.inputP2.bikeMaxSpeed = TUNE.maxSpeed || 19;
      const b2 = this.balanceCtrlP2.update(this.bike, 0, this.collectibleManager, this.obstacleManager);
      lean2 = this.remoteLean = b2.leanInput;   // no idle check: they pulled the band a moment ago
      balanceResult.captainLean = balanceResult.visualLean != null ? balanceResult.visualLean : lean1;
      balanceResult.stokerLean = b2.visualLean != null ? b2.visualLean : lean2;
      balanceResult.leanInput = Math.max(-1, Math.min(1, (lean1 + lean2) * 0.5));
    }
    if (this.isSlingshot) this._slingLean = balanceResult.leanInput;   // #401 Straight Shooter

    // Sync balance assist to bike model
    this.bike._balanceAssist = 0;

    const wasFallen = this.bike.fallen;
    this.bike.update(pedalResult, balanceResult, dt, this.safetyMode, this._rideSystemOn('cruise') ? this.autoSpeed : false);
    this._keepOutOfHouse(this.bike, dt);   // #907
    this._checkTreeCollision();

    this._recordBalanceCrashIfNew(wasFallen);
    if (this._touristRoute) { this._tickTouristOdometer(); this._tickTouristWarning(dt); }   // B3, #801

    // Race progress + contribution tracking
    if (this.raceManager) {
      // Tourist Mode (#333): free-roam — no race timer / timeout.
      const timerEnabled = !this.isTourist &&
        (!this.lobby.selectedLevel || this.lobby.selectedLevel.timerEnabled !== false);
      // #484: the clock is held through a crash's slow-mo moment
      const raceEvent = this.raceManager.update(this.bike.distanceTraveled, timerEnabled && !this._crashClockHeld(this.bike) ? dt : 0);
      if (raceEvent) {
        if (raceEvent.event === 'timeout' && timerEnabled) { this._onTimerExpired(); return; }
        this._handleRaceEvent(raceEvent);
      }
      this.hud.updateProgress(this.bike.distanceTraveled, this.raceManager.raceDistance, this.raceManager.passedCheckpoints);
      this._showsSegmentTimer() && this.hud.updateTimer(this.raceManager.segmentTimeRemaining, this.raceManager.segmentTimeTotal, this.raceManager.timerHeld);
    }
    if (this.contributionTracker) {
      this.contributionTracker.update(dt, this.bike, lean1, lean2, this.pedalCtrl.stats);
    }

    this._updateItems(dt);
    if (this.isSlingshot && this.state === 'playing' && this._updateSlingRun(dt)) return;

    // Achievements
    if (this._rideSystemOn('achievements')) this._checkAchievements(dt);
    this._updateCoachCard(dt);
    this._drainPendingGyroCalibration();
    this._updatePing(dt);         // E-3
    this._updateDisruptions(dt);  // E-2
    if (this._touristRoute) this._updateTouristGoal();   // E-7

    // Background motion adaptation (skip when level config disables it)
    const adaptLevel = this.lobby.selectedLevel;
    if ((!adaptLevel || adaptLevel.motionAdaptation !== false) && (this.input.motionEnabled || this.input.gyroConnected)) {
      this._updateMotionAdaptation(dt);
    }

    // Tutorial: handle crash/completion internally instead of game-over screen
    if (this._tutorialActive) {
      this._updateTutorial(dt);
      // Skip normal game-over on crash during tutorial
    } else {
      // Slingshot: the tumble is the end of the launch.
      if (this.isSlingshot && wasFallen && !this.bike.fallen) { this._endSlingRun('crash'); return; }
      // B-2: a crash is a beat, not a menu — see _onCrashRecovered.
      if (wasFallen && !this.bike.fallen) { this._onCrashRecovered(); return; }
    }

    this.grassParticles.update(this.bike, dt);
    if (this.gustVisual) this.gustVisual.update(this.bike, dt);
    this._hapticOffRoadCheck();
    this._updateWorldAndCamera(dt);

    this.hud.update(this.bike, this.input, this.pedalCtrl, dt);
    this.archIndicator.update(this.bike, lean1, lean2);
    this.renderer.render(this.scene, this.camera);
    this.recorder.composite(this._buildRecordState(this.pedalCtrl));
  }

  // ============================================================
  // CAPTAIN UPDATE — runs physics, sends state
  // ============================================================

  _updateCaptain(dt) {
    // Feed bike speed to input manager for velocity-dependent sensitivity
    this.input.bikeSpeed = this.bike.speed;
    this.input.bikeMaxSpeed = TUNE.maxSpeed || 19;

    // Edge-detect pedals → shared pedal controller + send to stoker
    const upHeld = this.input.isPressed('ArrowLeft');
    const downHeld = this.input.isPressed('ArrowRight');
    if (upHeld && !this._mpPrevUp) {
      this.sharedPedal.receiveTap('captain', 'up');
      if (this.net) this.net.sendPedal('up');
    }
    if (downHeld && !this._mpPrevDown) {
      this.sharedPedal.receiveTap('captain', 'down');
      if (this.net) this.net.sendPedal('down');
    }
    this._mpPrevUp = upHeld;
    this._mpPrevDown = downHeld;

    // Use shared pedal controller
    const pedalResult = this.sharedPedal.update(dt);
    this._playPedalTaps(this.sharedPedal);
    const balanceResult = this.balanceCtrl.update(this.bike, 0, this.collectibleManager, this.obstacleManager);
    this.bike._balanceAssist = 0;

    // Capture captain's own lean before merging
    const captainLean = balanceResult.leanInput;

    // Merge lean: captain + stoker averaged
    balanceResult.leanInput = Math.max(-1, Math.min(1,
      (balanceResult.leanInput + this.remoteLean) * 0.5
    ));

    // Independent rider torsos: captain leans by his own gyro, stoker by hers,
    // while the bike tilts by the merged aggregate above (leanInput).
    // (The captain's own torso uses the look-only lean, before the tilt gain.)
    balanceResult.captainLean = balanceResult.visualLean != null ? balanceResult.visualLean : captainLean;
    balanceResult.stokerLean = this.remoteLean;

    const wasFallen = this.bike.fallen;
    this.bike.update(pedalResult, balanceResult, dt, this.safetyMode, this.autoSpeed);
    this._keepOutOfHouse(this.bike, dt);   // #907
    this._checkTreeCollision();

    this._recordBalanceCrashIfNew(wasFallen);
    if (this._touristRoute) { this._tickTouristOdometer(); this._tickTouristWarning(dt); }   // B3, #801

    // Race progress + contribution tracking (captain is authoritative).
    // The race clock keeps running during a partner reconnect (#316): a brief
    // phone-lock shouldn't pause the timer for both players. (#321 already
    // debounces the reconnect UI so quick blips don't even show.)
    if (this.raceManager) {
      const raceEvent = this.raceManager.update(this.bike.distanceTraveled, this._crashClockHeld(this.bike) ? 0 : dt);   // #484
      if (raceEvent) {
        if (raceEvent.event === 'timeout') { this._onTimerExpired(); return; }
        this._handleRaceEvent(raceEvent);
      }
      this.hud.updateProgress(this.bike.distanceTraveled, this.raceManager.raceDistance, this.raceManager.passedCheckpoints);
      this._showsSegmentTimer() && this.hud.updateTimer(this.raceManager.segmentTimeRemaining, this.raceManager.segmentTimeTotal, this.raceManager.timerHeld);
    }
    if (this.contributionTracker) {
      this.contributionTracker.update(dt, this.bike, captainLean, this.remoteLean, this.sharedPedal.stats);
      // Update contribution bar
      const summary = this.contributionTracker.getSummary();
      if (summary.mode === 'multiplayer') {
        this._contribCaptain.style.width = summary.captain.overallPct + '%';
        this._contribStoker.style.width = summary.stoker.overallPct + '%';
      }
    }

    this._updateItems(dt);

    // Achievements
    this._checkAchievements(dt);
    this._updateCoachCard(dt);
    this._drainPendingGyroCalibration();
    this._updatePing(dt);         // E-3
    this._updateDisruptions(dt);  // E-2
    if (this._touristRoute) this._updateTouristGoal();   // E-7

    // Tutorial: handle crash/completion internally instead of game-over screen
    if (this._tutorialActive) {
      this._updateTutorial(dt);
    } else {
      // B-2: a crash is a beat, not a menu — see _onCrashRecovered.
      if (wasFallen && !this.bike.fallen) { this._onCrashRecovered(); return; }
    }

    this.grassParticles.update(this.bike, dt);
    if (this.gustVisual) this.gustVisual.update(this.bike, dt);
    this._hapticOffRoadCheck();

    // Send state + lean to stoker at 30Hz. Carry the remainder rather than
    // zeroing it, so the stoker gets an even cadence instead of an irregular
    // every-2-or-3-frames one (its interpolation turns that into hitching);
    // drop any backlog after a stall instead of bursting to catch up.
    this._stateSendTimer += dt;
    if (this._stateSendTimer >= this._stateSendInterval && this.net && this.net.connected) {
      this._stateSendTimer -= this._stateSendInterval;
      if (this._stateSendTimer >= this._stateSendInterval) this._stateSendTimer = 0;
      const timerRemaining = this.raceManager ? this.raceManager.segmentTimeRemaining : -1;
      // A-4: ship the captain's authoritative sync score so the stoker's bar
      // shows the same number (one byte on the 60 Hz path).
      this.net.sendState(this.bike, timerRemaining, this.sharedPedal ? this.sharedPedal.offsetScore : -1);
      this.net.sendLean(captainLean);
    }

    this._updateWorldAndCamera(dt);

    this._updateConnBadge();
    const remoteData = this._remoteData;
    remoteData.remoteLean = this.remoteLean;
    remoteData.remoteLastFoot = this._remoteLastFoot;
    remoteData.remoteLastTapTime = this._remoteLastTapTime;
    this.hud.update(this.bike, this.input, this.sharedPedal, dt, remoteData);
    this.archIndicator.update(this.bike, captainLean, this.remoteLean);
    this.renderer.render(this.scene, this.camera);
    this.recorder.composite(this._buildRecordState(this.sharedPedal, remoteData));
  }

  // ============================================================
  // LOCAL UPDATE — same-screen co-op, no network
  // P1 drives `this.input`; P2 drives `this.inputP2`.
  // Reuses _updateCaptain for all physics/race/HUD logic by
  // pre-populating `this.remoteLean` and the _remoteLastFoot/Time
  // fields from P2's local inputs, so the captain path (which
  // already averages captain + remote lean and feeds stoker taps
  // into the shared pedal controller) works unchanged.
  // ============================================================

  _updateLocal(dt) {
    // (The disconnect pause in the main loop handles a dropped pad — see
    // _tickDropPause — so this only runs while both seats are here.)

    // Feed bike speed to P2 input for velocity-dependent sensitivity
    this.inputP2.bikeSpeed = this.bike.speed;
    this.inputP2.bikeMaxSpeed = TUNE.maxSpeed || 19;

    // Compute P2's lean via their own balance controller. The captain path
    // will average (captainLean + this.remoteLean) * 0.5, so stashing P2's
    // lean into this.remoteLean makes the existing math Just Work. Pass the
    // same assist + item managers as the captain path so stoker gets
    // identical auto-steer when assist is engaged — without this, the back
    // seat felt "looser" than the front seat because DDA assist only
    // corrected captain's half of the merge.
    const balanceResultP2 = this.balanceCtrlP2.update(this.bike, 0, this.collectibleManager, this.obstacleManager);
    // One-human local MP: if P2's controller is idle on the desk, its gyro
    // drifts (and gets rumble-shaken) and dragging that into the 50/50 lean
    // merge makes steering feel loose. Zero the contribution until the
    // player actually picks P2 up.
    this.remoteLean = this.inputP2.isActive() ? balanceResultP2.leanInput : 0;

    // Edge-detect P2 pedals → feed as the 'stoker' source into the shared
    // pedal controller. The captain path does the same for its own ('captain')
    // inputs, so offset pedaling emerges naturally.
    const upHeld2 = this.inputP2.isPressed('ArrowLeft');
    const downHeld2 = this.inputP2.isPressed('ArrowRight');
    const now = performance.now();
    if (upHeld2 && !this._mpPrevUpP2) {
      this.sharedPedal.receiveTap('stoker', 'up');
      this._remoteLastFoot = 'up';
      this._remoteLastTapTime = now;
    }
    if (downHeld2 && !this._mpPrevDownP2) {
      this.sharedPedal.receiveTap('stoker', 'down');
      this._remoteLastFoot = 'down';
      this._remoteLastTapTime = now;
    }
    this._mpPrevUpP2 = upHeld2;
    this._mpPrevDownP2 = downHeld2;

    // Delegate to the captain update path. It reads `this.input` for P1 pedals
    // + own lean, and `this.remoteLean` / `this._remoteLastFoot` / `this._remoteLastTapTime`
    // for P2's contribution (already populated above). All network sends in
    // _updateCaptain are guarded by `if (this.net)` which is null in local mode,
    // so they no-op safely.
    this._updateCaptain(dt);
  }

  // ============================================================
  // SHARED RIDE HELPERS
  // Extracted from _updateSolo / _updateCaptain to keep a single
  // source of truth for logic that both paths run identically.
  // ============================================================

  /** Record a balance-caused crash (fell from lean, not from collision). */
  /**
   * A-5 · write the pre-ride instructions for the difficulty about to be
   * ridden. Every preset used to claim you could crash, including the two
   * where the safety clamp makes that impossible.
   */
  _updateInstructionsText() {
    if (!this.instructionsEl) return;
    const name = (this.lobby && this.lobby.selectedDifficulty) || 'adventurous';
    const text = getInstructions(this.mode === 'versus' ? 'adventurous' : name);
    const paras = this.instructionsEl.querySelectorAll('p:not(.tap-hint)');
    for (let i = 0; i < paras.length; i++) {
      const line = text.lines[i];
      if (line) { paras[i].textContent = line; paras[i].style.display = ''; }
      else paras[i].style.display = 'none';
    }
  }

  /**
   * A-7 (#216) · calibrate a gyro that only started streaming after the
   * countdown began. Cheap: an empty array after the first second or two of a
   * ride, and it stops looking entirely once the window closes.
   */
  _drainPendingGyroCalibration() {
    const pending = this._pendingGyroCalib;
    if (!pending || pending.length === 0) return;
    if (performance.now() > this._pendingGyroCalibUntil) { this._pendingGyroCalib = []; return; }
    for (let i = pending.length - 1; i >= 0; i--) {
      const src = pending[i];
      if (!src || !src.gyroConnected) continue;
      src.recenterGyro();
      src.calibrateGyro();
      src.startTiltCalibration();
      pending.splice(i, 1);
      try { analytics.trackEvent('late_gyro_calibration', { seat: src === this.input ? 'p1' : 'p2' }); } catch {}
    }
  }

  /** A-5 · reflect this.safetyMode on the SAFETY button (and the quick menu). */
  _updateSafetyBtn() {
    if (!this.safetyBtn) return;
    this.safetyBtn.className = 'side-btn ' + (this.safetyMode ? 'safety-on' : 'safety-off');
    this.safetyBtn.textContent = 'SAFETY\n' + (this.safetyMode ? 'ON' : 'OFF');
    if (this.quickMenu && this.quickMenu.sync) this.quickMenu.sync();
  }

  /**
   * A-5 · safety starts where the chosen difficulty says it should.
   *
   * Tutorial and Chill keep the ±1.0 lean clamp so a first-timer cannot fall
   * off the bike; Adventurous and Daredevil start with it off, which is what
   * makes their instruction text ("lean too far and you'll go down") true.
   * A player who has pressed SAFETY this session keeps their own choice.
   */
  _applySafetyDefault() {
    if (this._safetyTouched) { this._updateSafetyBtn(); return; }
    if (TUNE.safetyDefault != null) this.safetyMode = !!TUNE.safetyDefault;
    this._updateSafetyBtn();
  }



  _recordBalanceCrashIfNew(wasFallen) {
    if (!wasFallen && this.bike.fallen && !this._lastCrashCause) {
      this._recordCrash('balance');
    }
  }

  /**
   * A-3 · one call site for how a pedal stroke lands: sound, rumble, camera.
   * Both pedal controllers publish `tapEvents` for the frame with the same
   * shape, so solo, online co-op and local co-op all come through here.
   * The crank itself is driven by crankAngle inside BikeModel.
   *
   * Kept out of hud.js on purpose — the HUD does its own edge detection for
   * pixels; audio should not depend on a HUD frame having run.
   */
  _playPedalTaps(ctrl) {
    const events = ctrl && ctrl.tapEvents;
    if (!events || events.length === 0) return;

    for (const ev of events) {
      // A-6: the first real stroke releases the first-segment clock and feeds
      // the coach card's dot meter.
      if (ev.kind !== 'wrong' && ev.kind !== 'fight') {
        if (this.raceManager && this.raceManager.timerHeld) this.raceManager.noteFirstPedal();
        this._coachGoodTaps = (this._coachGoodTaps || 0) + 1;
        this.achievements.notePedal();   // #401 Kick Off
      } else {
        this._coachWrongFlash = true;
      }

      // A gap under 50 ms is a fast roll, not a bad reading. This used to fall
      // back to cadence 1 — the middle of the range — so tapping FASTER made
      // the pitch drop. Hand the real rate over and let tapPitch() clamp it, so
      // the curve only ever rises. A gap of 4 s+ is a first stroke or a return
      // from coasting, where there is no rate to report yet.
      const cadence = ev.gap > 0 && ev.gap < 4 ? 1 / ev.gap : 1;
      if (this.audioEngine) this.audioEngine.pedalTap(ev.kind, cadence);

      // Rumble only the seat that tapped when the seats have their own pads.
      let sources = null;
      if (this.inputP2 && ev.seat === 'stoker') sources = [this.inputP2];
      else if (this.inputP2 && ev.seat === 'captain') sources = [this.input];
      hapticPedal(ev.kind, sources);

      if (this.chaseCamera && this.chaseCamera.pedalBob) {
        this.chaseCamera.pedalBob(ev.kind === 'wrong' || ev.kind === 'fight' ? 2 : 1);
      }
    }
    // Do NOT clear: the HUD reads the same list later in this frame. The
    // controllers clear it at the top of their next update().
  }

  /** Advance collectibles + obstacles; trigger _onCollect for any picked up this frame. */
  _updateItems(dt) {
    // Step the sidecar first: the geese read their struck birds' transforms
    // back off the meshes it drives. Then re-face its billboard debris, or a
    // knocked pylon hangs at a frozen orientation and turns edge-on as you
    // ride past it.
    if (this.physicsFx) {
      this.physicsFx.update(dt);
      this.physicsFx.faceCamera(this.camera);
    }
    if (this.collectibleManager) {
      const collected = this.collectibleManager.update(dt, this.bike.distanceTraveled, this.bike.position);
      if (collected.length > 0) {
        this._onCollect(collected.length);
      }
    }
    this._updateTokens(dt);   // #512
    if (this.obstacleManager) {
      this.obstacleManager.update(dt, this.bike.distanceTraveled, this.bike.position);
    }
    if (this.geeseManager) {
      this.geeseManager.update(dt, this.bike.distanceTraveled, [this.bike.position]);
      this.hud.updateGeese(this.geeseManager.getDisruptedCount());
    }
  }

  /**
   * Force-refresh every GPU texture after a GL context restore. three.js
   * re-creates programs and most resources automatically, but already-
   * uploaded canvas textures can come back BLACK (observed as a black
   * road after a mid-session driver reset — the road surface is a
   * procedural CanvasTexture). Marking everything dirty re-uploads on the
   * next frame; it's a one-time cost.
   */
  _refreshGpuResources() {
    const bumpMaterial = (m) => {
      if (!m) return;
      for (const k of ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'alphaMap', 'aoMap', 'lightMap']) {
        if (m[k] && m[k].isTexture) m[k].needsUpdate = true;
      }
      if (m.uniforms) { // ShaderMaterial (chromakey billboards)
        for (const u of Object.values(m.uniforms)) {
          if (u && u.value && u.value.isTexture) u.value.needsUpdate = true;
        }
      }
      m.needsUpdate = true;
    };
    this.scene.traverse((o) => {
      if (!o.material) return;
      if (Array.isArray(o.material)) o.material.forEach(bumpMaterial);
      else bumpMaterial(o.material);
    });
    if (this.scene.background && this.scene.background.isTexture) {
      this.scene.background.needsUpdate = true;
    }
  }

  /** Advance the world streaming, chase camera, and apply crash-recovery camera shake. */
  _updateWorldAndCamera(dt) {
    this.world.update(this.bike.position, this.bike.roadD, dt);
    this.chaseCamera.update(this.bike, dt, this.world.roadPath);
    // B-2: the shake belongs to the impact, so key it off time SINCE the fall
    // rather than a threshold on the (now shorter) countdown to standing up.
    if (this.bike.fallen && this.bike.fallElapsed < 0.35) {
      this.chaseCamera.shakeAmount = 0.35;
    }
  }

  // ============================================================
  // VERSUS UPDATE — local split-screen team racing (issue #351)
  // Two TeamRigs step independently; the world streams around both
  // bikes; each rig renders to its own viewport half.
  // ============================================================

  _updateVersus(dt) {
    const rigs = this.versusRigs;
    if (!rigs) return;

    // #459: the pause menu freezes the race the same way a dropped pad does.
    if (this._pause) {
      for (const r of rigs) for (const m of r.members) if (m.input && m.input.consumeTaps) m.input.consumeTaps();
      this._pollOverlayGamepad();
      this._renderVersusViews();
      return;
    }

    // Mid-race pad drop: freeze the whole race (both teams) until the pad
    // returns — same freeze pattern as local co-op's P2 disconnect, but
    // any physical-pad member of either team can trigger it.
    // gamepadConnected covers Gamepad API slots and HID-claimed slots alike.
    const dropped = rigs.flatMap((r) => r.members)
      // (#848: Player 1's phone is a gamepad only in the menus; while riding, the pad room says it's here)
      .find((m) => m.type !== 'keyboard' && m.type !== 'bot' && !m.input.gamepadConnected
        && !(m.input === this.input && this.phonePad && this.phonePad.connected));
    if (dropped) {
      if (!this._versusPaused) {
        this._versusPaused = true;
        // The seat card's name ("Steam Controller"), not the shouted HUD label (#472).
        const who = dropped.label || dropped.name;
        this._showDisconnect(who ? `${who} disconnected` : 'A controller disconnected');
      }
      this._renderVersusViews();
      return;
    }
    if (this._versusPaused) {
      this._versusPaused = false;
      document.getElementById('disconnect-overlay').style.display = 'none';
      this._clearOverlayButtons();
    }

    // #484: a crashing team's half slows for its slow-mo moment; the other team races on
    for (const rig of rigs) { rig._dt = dt * this._crashScale(rig.bike); this._stepTeam(rig, rig._dt); }
    this.achievements.ride.frame(dt, { ref: null, playing: true });   // #401 False Start: the clock since GO runs in versus too
    // m19: a race against the ?versusbot=1 rider earns no achievements.
    if (this._botVersus || !rigs.some(isBotTeam)) this.achievements.versusFrame(rigs, this.lobby.selectedLevel ? this.lobby.selectedLevel.distance : 0);   // #401 comeback

    // Bike-vs-bike contact: bumping knocks both around a little.
    this._resolveVersusBikeContact(dt);

    // Items: FCFS collectibles + multi-anchor obstacle pooling
    if (this.collectibleManager) {
      const counts = this.collectibleManager.updateVersus(
        dt,
        rigs.map((r) => ({ d: r.bike.distanceTraveled, position: r.bike.position }))
      );
      for (let i = 0; i < counts.length; i++) {
        if (counts[i] > 0) this._onVersusCollect(rigs[i], counts[i]);
      }
    }
    if (this.tokenManager) {   // #512 · contested: whichever team rides through first takes them
      this.tokenManager.updateVersus(dt, rigs.map((r) => ({ d: r.bike.distanceTraveled, position: r.bike.position })));
      const taken = this.tokenManager.lastCollected;
      for (let i = 0; i < taken.length; i++) if (taken[i].length) this._onTokens(taken[i], rigs[i]);
      if (this._tokenFx) this._tokenFx.update(dt);
    }
    if (this.physicsFx) this.physicsFx.update(dt);
    if (this.obstacleManager) {
      this.obstacleManager.updateVersus(dt, rigs.map((r) => r.bike.distanceTraveled));
    }
    if (this.geeseManager) {
      this.geeseManager.updateVersus(dt, rigs.map((r) => r.bike.distanceTraveled),
        rigs.map((r) => r.bike.position));
    }

    // World: multi-anchor streaming around both bikes
    const [a, b] = rigs;
    this.world.update(a.bike.position, a.bike.roadD, dt, { pos: b.bike.position, d: b.bike.roadD });

    for (const rig of rigs) {
      rig.chaseCamera.update(rig.bike, rig._dt != null ? rig._dt : dt, this.world.roadPath);
      if (rig.bike.fallen && rig.bike.fallElapsed < 0.35) {
        rig.chaseCamera.shakeAmount = 0.15;
      }
      rig.grassParticles.update(rig.bike, dt);
      if (rig.archIndicator._visible) {
        rig.archIndicator.update(rig.bike, rig.hudLeans[0], rig.hudLeans[1]);
        rig.applyArchLayer();
      }
    }

    // Per-team pedal visuals: captain (member 0) drives the buttons, stoker
    // (member 1, duo only) drives the arrows — same split as multiplayer.
    if (this.versusPedalHuds) {
      for (let i = 0; i < rigs.length; i++) {
        const rig = rigs[i];
        const cap = rig.members[0].input;
        const sto = rig.members[1] ? rig.members[1].input : null;
        this.versusPedalHuds[i].update(
          cap.isPressed('ArrowLeft'), cap.isPressed('ArrowRight'),
          sto ? sto.isPressed('ArrowLeft') : false,
          sto ? sto.isPressed('ArrowRight') : false,
          rig.pedalCtrl, rig.bike.speed, dt
        );
      }
    }

    if (this.versusHud) this.versusHud.update();
    this._renderVersusViews();
  }

  /**
   * One team's physics step — the versus counterpart of _updateSolo's core.
   * Duo teams feed edge-detected taps into a SharedPedalController
   * (captain = first member) and average both members' lean; solo teams
   * run a plain PedalController. Crashes cost the built-in ~2s remount
   * (bike._fall/_reset) with NO game-over screen — the race rides on.
   */
  _stepTeam(rig, dt) {
    const bike = rig.bike;

    // Velocity-dependent input sensitivity per member; bot members
    // (?versusbot=1 debug rider) tap alternate feet at a fixed cadence
    // via the buffered-tap flags isPressed() honors.
    for (const m of rig.members) {
      m.input.bikeSpeed = bike.speed;
      m.input.bikeMaxSpeed = TUNE.maxSpeed || 19;
      if (m.type === 'bot' && !m.botId) {
        m.botTimer = (m.botTimer || 0) + dt;
        if (m.botTimer >= 0.45) {
          m.botTimer = 0;
          m.botFoot = m.botFoot === 'left' ? 'right' : 'left';
          if (m.botFoot === 'left') m.input._leftTapped = true;
          else m.input._rightTapped = true;
        }
      }
    }

    // Pedals: duo teams edge-detect taps into the shared controller
    if (rig.sharesPedals) {
      const roles = ['captain', 'stoker'];
      for (let i = 0; i < rig.members.length; i++) {
        const m = rig.members[i];
        const up = m.input.isPressed('ArrowLeft');
        const down = m.input.isPressed('ArrowRight');
        if (up && !m.prevUp) rig.pedalCtrl.receiveTap(roles[i], 'up');
        if (down && !m.prevDown) rig.pedalCtrl.receiveTap(roles[i], 'down');
        m.prevUp = up;
        m.prevDown = down;
      }
    }
    let pedalResult;
    if (rig.isBotRiders && this._botVersus) {
      rig.botCrank = (rig.botCrank || 0) + bike.speed * dt * (Math.PI / 4);
      rig.botClockMs += dt * 1000;   // the game's own clock: a pause or a slow machine holds the bots too
      pedalResult = { wobble: 0, braking: false, crankAngle: rig.botCrank,
        acceleration: botPush({ elapsedMs: rig.botClockMs, targetMs: this._botVersus.targetMs,
          distance: bike.distanceTraveled, raceDistance: rig.raceManager ? rig.raceManager.raceDistance : 0, speed: bike.speed, dt }) };
    } else {
      pedalResult = rig.pedalCtrl.update(dt);
    }

    // Lean: average all members (same merge rule as co-op captain+stoker).
    // Bot teams ride with full balance assist — no human is steering them.
    // Per-member (pre-merge) leans are stashed for the HUD tilt gauge.
    const assist = rig.members.every((m) => m.type === 'bot') ? 1 : 0;   // (a bot on your back seat doesn't steer for you)
    const balanceResult = rig.balanceCtrls[0].update(bike, assist, this.collectibleManager, this.obstacleManager);
    if (rig.isBotRiders && this._botVersus) {
      const lean = botLean(bike, TUNE, this.obstacleManager ? this.obstacleManager._items : [], rig.lateralOffset);
      balanceResult.leanInput = lean;
      balanceResult.visualLean = lean;
    }
    // #581: the geese lean by the look-only lean (visualLean: the rider's own
    // tilt before TUNE.motionGain), as the solo captain and the co-op riders
    // do. By the steering lean (gain 0.3, then the assist blend) they barely
    // moved while the bike tilted.
    const riderLeanOf = (r) => (r.visualLean != null ? r.visualLean : r.leanInput);
    const riderLeans = [riderLeanOf(balanceResult), 0];
    rig.hudLeans[0] = balanceResult.leanInput;
    rig.hudLeans[1] = 0;
    if (rig.sharesPedals) {
      const second = rig.balanceCtrls[1].update(bike, assist, this.collectibleManager, this.obstacleManager);
      rig.hudLeans[1] = second.leanInput;
      riderLeans[1] = riderLeanOf(second);
      balanceResult.leanInput = Math.max(-1, Math.min(1,
        (balanceResult.leanInput + second.leanInput) * 0.5
      ));
    }
    // Per-bike rider lean (Show Riders): captain leans by member[0], stoker by
    // member[1] — solo teams keep the stoker upright. Each rig's bike has its
    // own skeleton + mixer (skinned clone), so the geese lean independently per
    // team. No-op on the plain frame model (no riderMixer).
    balanceResult.captainLean = riderLeans[0];
    balanceResult.stokerLean = rig.isDuo ? riderLeans[1] : 0;
    bike._balanceAssist = assist;

    const wasFallen = bike.fallen;
    bike.update(pedalResult, balanceResult, dt, this.safetyMode, this.autoSpeed);
    if (rig.isBotRiders && this._botVersus && rig.raceManager) {
      const cap = botWantSpeed({ elapsedMs: rig.botClockMs, targetMs: this._botVersus.targetMs,
        distance: bike.distanceTraveled, raceDistance: rig.raceManager.raceDistance }) * 1.06;
      if (bike.speed > cap) bike.speed = Math.max(cap, bike.speed - 5 * dt);
    }
    this._keepOutOfHouse(bike, dt);   // #907
    this._checkTreeCollision(bike, rig.chaseCamera, rig.inputs);

    // Any new fall (balance or collision) counts against the team. Crash
    // haptic targets this team only (collision falls already rumbled
    // inside _checkTreeCollision with the same targets).
    if (!wasFallen && bike.fallen) {
      rig.crashCount++;
      hapticCrash(rig.inputs);
    }

    // Remount recovery: relocate a few meters back and re-center on the
    // road. Versus remounts in place (no game-over/checkpoint restart
    // like solo), and remounting against the tree you just hit re-fired
    // the collision the instant speed passed 0.5 — an inescapable crash
    // loop. roadD (not distanceTraveled) is the geometric truth for
    // placement; the small extra progress penalty from weaving drift is
    // part of the crash cost.
    if (wasFallen && !bike.fallen) {
      bike.resetToDistance(Math.max(0, bike.roadD - 6));
      rig._applyStartOffset();   // #837 · back on the team's side
    }

    // Off-road scrape haptic for this team's controllers only
    if (!bike.fallen && bike.speed >= 1) {
      const frontOff = Math.max(0, Math.abs(bike._frontWheelOffset) - 2.5);
      const rearOff = Math.max(0, Math.abs(bike._rearWheelOffset) - 2.5);
      const intensity = Math.min(Math.max(frontOff, rearOff) / 3, 1);
      if (intensity > 0) hapticOffRoad(intensity, rig.inputs);
    }

    // Progress (checkpoints + finish; updateProgressOnly never decrements
    // the segment timer, so versus can't hit timeout eliminations)
    if (rig.raceManager && !rig.finished) {
      const raceEvent = rig.raceManager.updateProgressOnly(bike.distanceTraveled);
      if (raceEvent) this._handleVersusRaceEvent(rig, raceEvent);
    }
  }

  /**
   * Bike-vs-bike contact (versus, with or without bots). Each bike is a capsule
   * as long as its model (js/versus/bike-contact.js); on
   * overlap the bikes are pushed apart, destabilized with a lean-velocity
   * impulse away from the contact, and scrubbed of some speed — enough to
   * "knock each other around a little" without instant crashes. Fresh
   * contacts (0.35s cooldown) also thud + rumble both teams' pads.
   */
  _resolveVersusBikeContact(dt) {
    this._versusBumpCd = Math.max(0, (this._versusBumpCd || 0) - dt);
    const [ra, rb] = this.versusRigs;
    const a = ra.bike;
    const b = rb.bike;
    if (a.fallen || b.fallen) return;

    const fax = Math.sin(a.heading), faz = Math.cos(a.heading);
    const fbx = Math.sin(b.heading), fbz = Math.cos(b.heading);
    const contact = bikeContact(a, b);
    if (!contact.touching) return;
    const bnx = contact.nx, bnz = contact.nz;

    // Push apart, half each (n points from B toward A)
    const push = contact.overlap * 0.5;
    a.position.x += bnx * push;
    a.position.z += bnz * push;
    b.position.x -= bnx * push;
    b.position.z -= bnz * push;

    // Fresh contact: wobble + speed scrub + thud + rumble. Continuous
    // grinding only keeps them separated — no repeated impulses.
    if (this._versusBumpCd <= 0) {
      this._versusBumpCd = 0.35;
      // Closing speed along the contact normal scales the effect
      const cvx = fbx * b.speed - fax * a.speed;
      const cvz = fbz * b.speed - faz * a.speed;
      const closing = Math.max(0, cvx * bnx + cvz * bnz);
      const bump = Math.min(1, closing / 6);
      // Lean impulse away from the contact: sign from the opponent's side
      // relative to each bike's right vector (right = cos h, -sin h).
      const impulse = 0.35 + bump * 0.75;
      const sideA = ((-bnx) * Math.cos(a.heading) + (-bnz) * -Math.sin(a.heading)) >= 0 ? -1 : 1;
      const sideB = (bnx * Math.cos(b.heading) + bnz * -Math.sin(b.heading)) >= 0 ? -1 : 1;
      a.leanVelocity += sideA * impulse;
      b.leanVelocity += sideB * impulse;
      const scrub = 1 - (0.06 + 0.12 * bump);
      a.speed *= scrub;
      b.speed *= scrub;
      this._playCrash(0.3 + bump * 0.25);
      hapticBump(ra.inputs);
      hapticBump(rb.inputs);
    }
  }

  /** VERSUS BOTS: the bot on your back seat rode this race with you, so it counts as your co-op partner. */
  _creditVersusBot() {
    const rig = this.versusRigs.find((r) => !r.isBotRiders);
    const id = rig && rig.members.find((m) => m.botId)?.botId;
    if (!id) return;
    const metres = Math.min(rig.bike.distanceTraveled, rig.raceManager.raceDistance);
    let pair;
    try { pair = recordBotRide(localStorage, id, metres); } catch { pair = { rides: 1, distance: metres }; }   // storage blocked
    this.achievements.botPartner(botPartnerKey(id), pair, BOTS[id] ? BOTS[id].name : null);
  }

  /** #843 · a ride with no clock (Tourist) shows no countdown, and clears one left on the HUD. */
  _showsSegmentTimer() {
    const level = this.lobby && this.lobby.selectedLevel;
    if (!this.isTourist && !(level && level.timerEnabled === false)) return true;
    if (this.hud.timerEl.textContent) this.hud.timerEl.textContent = '';
    return false;
  }

  /** A team grabbed collectible(s): count + 3s boost, FCFS attribution. */
  _onVersusCollect(rig, count) {
    rig.collectibles += count;
    if (rig.raceManager) rig.raceManager.collectiblesCount += count;
    rig.bike.boostTimer = 3;
    this.achievements.record('boost', { count });   // #401
    this._playBeep(1200, 0.1);
    setTimeout(() => this._playBeep(1600, 0.08), 80);
    hapticCheckpoint(rig.inputs);
    analytics.trackRideEvent('collectible', rig.bike.distanceTraveled, {
      collectible_type: this.lobby.selectedLevel?.collectibles || 'presents',
      team: rig.id,
    });
  }

  /** Checkpoint/finish events for one team. */
  _handleVersusRaceEvent(rig, raceEvent) {
    if (raceEvent.event === 'checkpoint') {
      this._playBeep(600, 0.12);
      hapticCheckpoint(rig.inputs);
    } else if (raceEvent.event === 'finish') {
      rig.finished = true;
      rig.finishMs = rig.raceManager.getElapsedMs();
      this._finishVersusRace(rig);
    }
  }

  /**
   * First team across the line wins. Both rigs freeze, the screen goes
   * FULL-FRAME for a fly-around cinematic of the winner's bike (banner
   * overlaid), then the results overlay with REMATCH / LOBBY. The loser
   * is scored as DNF-with-distance — no second-place finish riding.
   */
  _finishVersusRace(winner) {
    const loser = this.versusRigs.find((r) => r !== winner);
    if (this._botVersus || (!isBotTeam(winner) && !isBotTeam(loser))) this.achievements.versusFinish(winner, loser, winner.raceManager.raceDistance, { easy: this._botVersus?.tier === 'easy' });
    if (this._botVersus) this._creditVersusBot();   // #401 (m19: not vs the bot)
    this._versusWinner = winner;
    this._versusLoser = loser;
    this.state = 'versusCinematic';
    // #478 · versus: the winners deliver to Grandma — their presents fly into
    // her pile. The losers' don't (they never reach the house).
    this.world.startPresentStack(winner.collectibles || 0, winner.bike.position);
    hapticFinish(); // everyone feels the finish
    this._playBeep(800, 0.3);
    setTimeout(() => this._playBeep(1000, 0.3), 150);
    setTimeout(() => this._playBeep(1200, 0.45), 300);
    this.audioEngine.duckMusic(1.0, 0.8);

    const summary = winner.raceManager.getSummary(winner.bike.distanceTraveled);
    analytics.trackEvent('versus_finish', {
      winner: winner.id,
      winner_players: winner.members.length,
      loser_players: loser.members.length,
      winner_time_ms: summary.timeMs,
      loser_distance: Math.floor(loser.bike.distanceTraveled),
      winner_crashes: winner.crashCount,
      loser_crashes: loser.crashCount,
      // #364: per-team geese (free-form event payload; the rides table has no column)
      winner_geese: this.geeseManager ? this.geeseManager.getDisruptedCount(this.versusRigs.indexOf(winner)) : 0,
      loser_geese: this.geeseManager ? this.geeseManager.getDisruptedCount(this.versusRigs.indexOf(loser)) : 0,
    });
    analytics.endRide({
      completed: true,
      duration_ms: summary.timeMs,
      distance: summary.distance,
      checkpoints_passed: summary.checkpointsPassed,
      checkpoints_total: summary.checkpointsTotal,
      crash_count: winner.crashCount + loser.crashCount,
      timeout_count: 0,
      restarts: 0,
      tokens: (winner.tokens || 0) + (loser.tokens || 0),            // #512
      tokens_total: this.tokenManager ? this.tokenManager.getTotalItems() : 0,
    });

    // Full-frame cinematic around the winner's bike. The singleton camera
    // renders it (full window aspect, maintained by _onResize); it must be
    // granted the winner's floor layer or the ground disappears (floors
    // are layer-split per team in versus). Arches would photobomb the
    // orbit — hide them; the rematch countdown re-arms them. The front-cam
    // PiP frames are DOM — nothing re-renders them during the cinematic, so
    // they'd linger over the fly-around unless hidden here.
    for (const rig of this.versusRigs) rig.archIndicator.hide();
    if (this.versusFrontViews) {
      for (const fv of this.versusFrontViews) fv.hide();
    }
    this.camera.layers.enable(winner.id === 'A' ? 1 : 2);
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
    // Full-frame phase: hide the split-screen divider + per-half panels
    // (CSS keys off this class). Cleared at rematch countdown / teardown.
    document.body.classList.add('versus-fullframe');
    this._finishCinematic = new FinishCameraAnimation(this.camera, winner.bike, { via: this._finishSwingSide() });

    this.versusHud.showBanner(`${winner.color.name} WINS!`, winner.color.hex);
  }

  /**
   * Drive the versus winner fly-around: slow-mo roll-out for both bikes,
   * full-rate camera orbit of the winner, then the results overlay.
   */
  _updateVersusFinishCinematic(dt) {
    const cinematic = this._finishCinematic;
    if (!cinematic) { this._showVersusResultsPanel(); return; }

    const slowDt = dt * cinematic.getTimeScale();
    const winner = this._versusWinner;
    const loser = this._versusLoser;

    // Both bikes roll out under friction with neutral input so wheels
    // keep turning into the slow-motion (same trick as the solo finish).
    for (const rig of [winner, loser]) {
      const bike = rig.bike;
      if (bike.fallen) continue;
      const neutralPedal = { crankAngle: bike.crankAngle, braking: false, acceleration: 0, wobble: 0 };
      const neutralBalance = { leanInput: 0, gyroActive: false };
      bike.update(neutralPedal, neutralBalance, slowDt, true, false);
      this._keepOutOfHouse(bike, slowDt);   // #907
    }

    this.world.update(
      winner.bike.position, winner.bike.roadD, slowDt,
      { pos: loser.bike.position, d: loser.bike.roadD }
    );
    winner.grassParticles.update(winner.bike, slowDt);

    // Camera orbits at real time for consistent cinematic pacing; the
    // winners' presents fly into Grandma's pile in real time too (#478).
    const done = cinematic.update(dt);
    this.world.updateFinishFx(dt);
    this.renderer.render(this.scene, this.camera);

    if (done) {
      cinematic.cleanup();
      this._finishCinematic = null;
      winner.chaseCamera.initialized = false;
      this._showVersusResultsPanel();
    }
  }

  /** Banner down, results card up (REMATCH / LOBBY, gamepad-navigable). */
  _showVersusResultsPanel() {
    const winner = this._versusWinner;
    const loser = this._versusLoser;
    this.state = 'versusResults';
    this.camera.layers.disable(1);
    this.camera.layers.disable(2);
    if (!winner || !loser || !this.versusHud) return;
    this.versusHud.hideBanner();
    // #364: each team's own geese. GeeseManager tallies per anchor index, and
    // _updateVersus passes the anchors as rigs.map(...) — so anchor i is
    // this.versusRigs[i] (A = 0, B = 1), whichever of them won.
    const geese = this.geeseManager
      ? (rig) => this.geeseManager.getDisruptedCount(this.versusRigs.indexOf(rig))
      : null;
    const { rematchBtn, lobbyBtn } = this.versusHud.showResults(winner, loser, { geese });
    this._showVersusCoins();   // #400 D4: one payout per race
    rematchBtn.addEventListener('click', () => this._rematchVersus());
    lobbyBtn.addEventListener('click', () => {
      this._clearOverlayButtons();
      this._returnToLobby();
    });
    focusResult(this._overlayFocus, this.versusHud.resultsEl, { primary: rematchBtn });   // #459: REMATCH first
    this._overlayCooldownUntil = performance.now() + 1000;
  }

  /** Reset both rigs and rerun the versus countdown on the same level. */
  _rematchVersus() {
    this._clearOverlayButtons();
    this._versusWinner = null;
    this._versusLoser = null;
    if (this.versusHud) this.versusHud.hideResults();
    analytics.trackEvent('versus_rematch', {
      level: this.lobby.selectedLevel ? this.lobby.selectedLevel.id : null,
    });
    // _startVersusCountdown rebuilds race managers, resets rigs (position,
    // pedal controllers, crash counts), and re-inits the HUD progress bars.
    this._startVersusCountdown();
  }

  /**
   * Split-screen render: left half = team A, right half = team B, each
   * through its own chase camera. The sun (and its shadow frustum) is
   * repositioned per pass so shadows center on whichever bike that
   * viewport follows; billboarded race markers face the pass's camera.
   */
  _renderVersusViews() {
    const rigs = this.versusRigs;
    if (!rigs) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const halfW = Math.floor(w / 2);

    this.renderer.setScissorTest(true);
    for (let i = 0; i < rigs.length; i++) {
      const rig = rigs[i];
      const x = i === 0 ? 0 : w - halfW;
      this.renderer.setViewport(x, 0, halfW, h);
      this.renderer.setScissor(x, 0, halfW, h);

      // Sun + shadow frustum follow this viewport's bike
      const bp = rig.bike.position;
      this.world.sun.position.set(bp.x + 30, bp.y + 40, bp.z + 20);
      this.world.sun.target.position.copy(bp);
      this.world.sun.target.updateMatrixWorld();

      // Billboards (race markers, collectibles, pylons) face the camera
      // used for this pass (sprites auto-face; these are quaternion-copied)
      this.world._camera = rig.camera;
      if (this.world._raceMarkers.length > 0) {
        this.world._updateRaceMarkerHeights(rig.bike.roadD);
      }
      if (this.collectibleManager) this.collectibleManager.faceCamera(rig.camera);
      if (this.obstacleManager) this.obstacleManager.faceCamera(rig.camera);
      if (this.geeseManager) this.geeseManager.faceCamera(rig.camera);
      if (this.physicsFx) this.physicsFx.faceCamera(rig.camera);

      this.renderer.render(this.scene, rig.camera);
    }
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);

    // Per-bike front-facing PiP (Show Riders): one in the lower-right of each
    // half. Done after the split loop — each renderInHalf owns its own scissor.
    // Skipped once the race is decided (renderInHalf re-shows the DOM frame
    // every call, which would undo the finish's hide: the finish happens inside
    // _updateVersus, which renders here in that same frame, #878); the rematch
    // countdown brings them back.
    if (this.versusFrontViews && this.state !== 'versusCinematic' && this.state !== 'versusResults') {
      for (let i = 0; i < rigs.length; i++) {
        const fx = i === 0 ? 0 : w - halfW;
        this.versusFrontViews[i].renderInHalf(this.renderer, this.scene, rigs[i].bike, 1 / 60, fx, halfW);
      }
    }
  }

  // ============================================================
  // STOKER UPDATE — receives state, interpolates, renders
  // ============================================================

  _updateStoker(dt) {
    // Edge-detect pedals → send over network
    const upHeld = this.input.isPressed('ArrowLeft');
    const downHeld = this.input.isPressed('ArrowRight');
    if (upHeld && !this._mpPrevUp && this.net) {
      this.net.sendPedal('up');
    }
    if (downHeld && !this._mpPrevDown && this.net) {
      this.net.sendPedal('down');
    }
    this._mpPrevUp = upHeld;
    this._mpPrevDown = downHeld;

    // Update local pedal controller for HUD button feedback only
    // (physics are handled by captain's shared pedal controller)
    this.pedalCtrl.update(dt);

    // Interpolate remote state
    const state = this.remoteBikeState ? this.remoteBikeState.getInterpolated() : null;
    if (state) {
      this.bike.applyRemoteState(state);
    }
    // m7: the stoker's own ride tracker sees the crash too. The cause isn't
    // sent, so it's 'unknown' (counts against No Trees, to be safe).
    if (this.bike.fallen && !this._stokerWasFallen && this.state === 'playing') {
      this.achievements.crash('unknown', {
        ref: this.raceManager,
        distance: this.bike.distanceTraveled,
        raceDistance: (this.raceManager && this.raceManager.raceDistance) || 0,
        lastCheckpoint: this._lastCheckpointM(),
      });
    }

    // Detect crash recovery (backup for EVT_GAMEOVER)
    if (this._stokerWasFallen && !this.bike.fallen) {
      this._stokerWasFallen = false;
      if (this.state === 'playing') this._showGameOver(true); // captain already sent EVT_GAMEOVER
      return;
    }
    this._stokerWasFallen = this.bike.fallen;

    this.grassParticles.update(this.bike, dt);
    if (this.gustVisual) this.gustVisual.update(this.bike, dt);
    this._hapticOffRoadCheck();

    // Send lean to captain at 30Hz (even cadence — see the captain's state send)
    this._leanSendTimer += dt;
    if (this._leanSendTimer >= this._leanSendInterval && this.net && this.net.connected) {
      this._leanSendTimer -= this._leanSendInterval;
      if (this._leanSendTimer >= this._leanSendInterval) this._leanSendTimer = 0;
      const balanceResult = this.balanceCtrl.update();
      this.net.sendLean(balanceResult.leanInput);
    }

    this.world.update(this.bike.position, this.bike.roadD, dt);
    this.chaseCamera.update(this.bike, dt, this.world.roadPath);

    // Race progress — display-only (captain is authoritative for timer + events)
    // Timer value is synced from captain via onStateReceived; stoker only
    // decrements locally between network updates to keep display smooth.
    if (this.raceManager) {
      // Keep the displayed clock ticking during reconnect (#316); captain's
      // authoritative timer resyncs it on the next state update.
      const raceDt = dt;
      // Local decrement for smooth display between 20Hz state updates
      if (raceDt > 0 && this.raceManager.segmentTimeRemaining > 0) {
        this.raceManager.segmentTimeRemaining -= raceDt;
      }
      // Update distance-based progress (checkpoints) without touching timer
      this.raceManager.updateProgressOnly(this.bike.distanceTraveled);
      if (this.raceManager.segmentTimeRemaining <= 0 && !this._stokerTimeoutShown && !this._reconnecting) {
        // Show TOO SLOW visual once — captain sends EVT_RESET to clear it
        this._stokerTimeoutShown = true;
        this._stokerTimeoutAt = performance.now();
        const flash = document.getElementById('timeout-flash');
        flash.classList.remove('visible');
        void flash.offsetWidth;
        flash.classList.add('visible');
        this._playBeep(200, 0.3);
        setTimeout(() => this._playBeep(150, 0.2), 300);
      }
      // On TOO SLOW the stoker waits for the captain (its reset, game over or room). When nothing
      // at all has come from the captain for this long (TV playtest 2026-11-06: the phone sat on
      // TOO SLOW for good), say so and offer Try again / Return to Lobby. The sheet goes away by
      // itself the moment the captain is heard from again (a paused captain, a slow link).
      if (this._stokerTimeoutShown && this.state === 'playing' && !this._reconnecting && !this._drop && !this._waitingForCaptain
          && performance.now() - Math.max(this._stokerTimeoutAt || 0, this._lastCaptainAt || 0) > STOKER_TOO_SLOW_STUCK_MS
          && document.getElementById('disconnect-overlay').style.display !== 'flex') {
        console.warn('[online] stoker: no word from the captain for ' + (STOKER_TOO_SLOW_STUCK_MS / 1000) + ' s on TOO SLOW');
        this._waitingForCaptain = true;
        this._showDisconnect('Waiting for the captain…');
        // The link itself is up: Try again would tear it down (and drop the captain's ride too).
        // Return to Lobby is the way out; the sheet lifts by itself when the captain is heard.
        if (this.net && this.net.connected) document.getElementById('btn-try-reconnect').hidden = true;
      }
      this.hud.updateProgress(this.bike.distanceTraveled, this.raceManager.raceDistance, this.raceManager.passedCheckpoints);
      this._showsSegmentTimer() && this.hud.updateTimer(this.raceManager.segmentTimeRemaining, this.raceManager.segmentTimeTotal, this.raceManager.timerHeld);
    }

    // Tutorial coaching UI for stoker (phase prompts, dodge arrows, collect indicators)
    if (this._tutorialActive) {
      this._updateStokerTutorialUI(dt);
    }

    // Collectibles (visual only — captain handles collection)
    if (this.collectibleManager) {
      this.collectibleManager.update(dt, this.bike.distanceTraveled, this.bike.position);
    }
    // #512 · tokens: the stoker keeps its own tally for the HUD and a crash
    // payout; the finish takes the captain's numbers from finishStats.
    this._updateTokens(dt);

    // Obstacles
    if (this.obstacleManager) {
      this.obstacleManager.update(dt, this.bike.distanceTraveled, this.bike.position);
    }
    if (this.geeseManager) {
      this.geeseManager.update(dt, this.bike.distanceTraveled, [this.bike.position]);
      this.hud.updateGeese(this.geeseManager.getDisruptedCount());
    }

    if (this.bike.speed > 8) {
      this.chaseCamera.shakeAmount = Math.max(
        this.chaseCamera.shakeAmount, (this.bike.speed - 8) * 0.008);
    }
    if (this.bike.fallen) this.chaseCamera.shakeAmount = 0.15;

    this._updateConnBadge();
    const remoteData = this._remoteData;
    remoteData.remoteLean = this.remoteLean;
    remoteData.remoteLastFoot = this._remoteLastFoot;
    remoteData.remoteLastTapTime = this._remoteLastTapTime;
    this.hud.update(this.bike, this.input, this.pedalCtrl, dt, remoteData);
    this._updateLookahead(dt);    // E-1 · the road only the stoker can see
    this._checkAchievements(dt);  // m7: the ride tracker + frame checks run for the stoker too
    this._updatePing(dt);         // E-3
    this._updateDisruptions(dt);  // E-2 · the stoker sees the same banner
    if (this._touristRoute) this._updateTouristGoal();   // B3 · the captain's odometer, synced
    const stokerBalance = this.balanceCtrl.update();
    const stokerLean = stokerBalance.leanInput;
    this.archIndicator.update(this.bike, stokerLean, this.remoteLean);
    // Independent rider torsos on the stoker's screen too: captain leans by the
    // lean he broadcasts (this.remoteLean), the stoker by her own local lean.
    // applyRemoteState() poses the riders from these targets next frame.
    this.bike.setRiderLeans(this.remoteLean, stokerBalance.visualLean != null ? stokerBalance.visualLean : stokerLean);
    this.renderer.render(this.scene, this.camera);
    this.recorder.composite(this._buildRecordState(this.pedalCtrl, remoteData));
  }

  // ============================================================
  // BACKGROUND MOTION ADAPTATION — refines tuning during gameplay
  // ============================================================

  _updateMotionAdaptation(dt) {
    // Initialize adaptation state on first call
    if (!this._adaptState) {
      this._adaptState = {
        timer: 0,
        samples: [],        // raw relative tilt values
        interval: 30,       // seconds between adaptation updates
        blend: 0.08,        // conservative blend factor (8%)
        firstMinute: true,  // more aggressive during first minute
        elapsed: 0,
      };
    }
    const a = this._adaptState;
    a.elapsed += dt;
    a.timer += dt;

    // More aggressive adaptation during first 60s (20% blend, 10s interval)
    if (a.firstMinute && a.elapsed > 60) {
      a.firstMinute = false;
      a.blend = 0.08;
      a.interval = 30;
    }
    const blend = a.firstMinute ? 0.20 : a.blend;
    const interval = a.firstMinute ? 10 : a.interval;

    // Collect samples only when actively riding (not crashed, not stopped)
    if (!this.bike.fallen && this.bike.speed > 1) {
      const rel = this.input.motionRawRelative;
      if (rel !== undefined) a.samples.push(rel);
    }

    if (a.timer < interval || a.samples.length < 30) return;
    a.timer = 0;

    const isGyro = this.input.gyroConnected;
    const samples = a.samples;
    a.samples = [];

    // Compute observed parameters from this window
    const absSamples = samples.map(s => Math.abs(s));
    absSamples.sort((x, y) => x - y);

    // Observed noise floor (lower quartile when not steering)
    const lowQ = absSamples[Math.floor(absSamples.length * 0.1)];
    const observedDeadzone = Math.min(8, Math.max(2, Math.ceil(lowQ * 2)));

    // Observed max range (95th percentile, avoid outliers)
    const p95 = absSamples[Math.floor(absSamples.length * 0.95)];
    // #522: gyro never adapts under GYRO_MIN_SENSITIVITY — small rolls made it
    // twitchier, which made the player roll less still (a loop down to 15°).
    const observedSensitivity = observedFullLeanDegrees(p95, isGyro);

    // Observed median lean for response curve
    const medianLean = absSamples[Math.floor(absSamples.length * 0.5)];

    // Blend the un-feeled calibration BASE toward the observed values (B2):
    // the observations are physical degrees, like the base; TUNE is the base
    // with the steering feel applied, derived once below.
    const B = TUNING_BASE;
    if (isGyro) {
      B.gyroDeadzone += (observedDeadzone - B.gyroDeadzone) * blend;
      B.gyroSensitivity += (observedSensitivity - B.gyroSensitivity) * blend;
      const targetCurve = Math.min(2.0, Math.max(1.0, 1.0 + (medianLean / observedSensitivity) * 0.5));
      B.gyroResponseCurve += (targetCurve - B.gyroResponseCurve) * blend;
    } else {
      B.deadzone += (observedDeadzone - B.deadzone) * blend;
      B.sensitivity += (observedSensitivity - B.sensitivity) * blend;
      const targetCurve = Math.min(2.5, Math.max(1.2, 1.5 + medianLean / observedSensitivity));
      B.responseCurve += (targetCurve - B.responseCurve) * blend;
    }

    // Ride the new base at the current feel — once, from the base.
    applySteeringFeel(TUNE.steeringFeel != null ? TUNE.steeringFeel : BALANCE_DEFAULTS.steeringFeel);

    // Persist updated values (throttled — only save every 30s)
    this._saveAdaptedTuning(isGyro);
  }

  _saveAdaptedTuning(isGyro) {
    try {
      const existing = localStorage.getItem(this._tuningKey());
      const data = existing ? JSON.parse(existing) : { version: 1 };
      data.inputType = isGyro ? 'gyro' : 'phone';
      data.platform = isAndroid ? 'android' : isIOS ? 'ios' : 'desktop';
      data.timestamp = Date.now();
      // B2: persist the un-feeled base, never the feel-scaled TUNE.
      if (isGyro) {
        data.sensitivity = Math.round(TUNING_BASE.gyroSensitivity * 10) / 10;
        data.deadzone = Math.round(TUNING_BASE.gyroDeadzone * 10) / 10;
        data.responseCurve = Math.round(TUNING_BASE.gyroResponseCurve * 100) / 100;
      } else {
        data.sensitivity = Math.round(TUNING_BASE.sensitivity * 10) / 10;
        data.deadzone = Math.round(TUNING_BASE.deadzone * 10) / 10;
        data.responseCurve = Math.round(TUNING_BASE.responseCurve * 100) / 100;
      }
      data[TUNING_SAVE_BASE_FLAG] = true;
      // Preserve steeringFeel if set
      localStorage.setItem(this._tuningKey(), JSON.stringify(data));
    } catch {}
  }

  // ============================================================
  // TUTORIAL — motion learning ride
  // ============================================================

  /** Returns the per-user localStorage key for motion tuning. */
  _tuningKey() {
    const auth = this.lobby && this.lobby.auth;
    const userId = auth && auth.isLoggedIn() && auth.getUser() ? auth.getUser().id : null;
    return userId ? TUNING_KEY_PREFIX + '_' + userId : TUNING_KEY_PREFIX;
  }

  // ============================================================
  // A-6 · FIRST-RIDE COACH CARD (non-motion inputs)
  // ============================================================
  //
  // Motion players get the tilt tutorial (_shouldRunTutorial below). Keyboard,
  // gamepad and touch players got nothing at all — they were dropped onto a
  // bike with a running clock and left to work out that the two arrow keys
  // alternate. This card names the controls for whatever they are actually
  // holding and shows a five-dot meter that fills as they get it right.
  //
  // Shown on the first ride of a session on Tutorial and Grandma's, dismissed
  // after five good taps or twenty seconds, and remembered per input method so
  // it never appears twice for the same hands.

  _coachKeyFor(method) {
    return 'tandemonium_coach_seen_' + (method || 'keyboard');
  }

  _coachInputMethod() {
    // Prefer what the player is actually using right now over the analytics
    // session-level value, which may still say 'keyboard' on a pad.
    if (isMobile) return 'touch';
    if (this.input && this.input.gamepadConnected) return 'gamepad';
    const m = analytics.getInputMethod && analytics.getInputMethod();
    return m === 'motion' ? 'motion' : (m || 'keyboard');
  }

  _maybeShowCoachCard(level) {
    this._coachEl = this._coachEl || document.getElementById('coach-card');
    this._coachDots = this._coachDots || Array.from(document.querySelectorAll('.coach-dot'));
    this._coachGoodTaps = 0;
    this._coachWrongFlash = false;
    this._coachTimer = 0;
    this._coachVisible = false;
    if (!this._coachEl) return;
    this._coachEl.classList.remove('show');

    if (this.mode === 'versus') return;
    const levelId = level && level.id;
    if (levelId !== 'tutorial' && levelId !== 'grandma') return;

    const method = this._coachInputMethod();
    if (method === 'motion') return;              // the tilt tutorial covers these
    try {
      if (localStorage.getItem(this._coachKeyFor(method))) return;
    } catch { /* private mode: show it, it is only 20 seconds */ }

    // The pad's own shoulder-button names (L1/R1, L/R…), not always Xbox's (#472).
    const pb = method === 'gamepad' ? pedalButtonNames() : null;
    const pedal = {
      keyboard: 'Pedal: alternate <b>&#8592;</b> and <b>&#8594;</b>',
      gamepad:  pb ? `Pedal: alternate <b>${pb.lb}</b> and <b>${pb.rb}</b> (or <b>${pb.lt}</b>/<b>${pb.rt}</b>)` : '',
      touch:    'Pedal: tap the <b>left</b> and <b>right</b> halves in turn'
    }[method] || 'Pedal: alternate <b>&#8592;</b> and <b>&#8594;</b>';
    const steer = {
      keyboard: 'Steer: <b>A</b> / <b>D</b>',
      gamepad:  'Steer: left stick, or tilt the pad',
      touch:    'Steer: tilt your phone'
    }[method] || 'Steer: <b>A</b> / <b>D</b>';

    const pedalEl = document.getElementById('coach-pedal-line');
    const steerEl = document.getElementById('coach-steer-line');
    if (pedalEl) pedalEl.innerHTML = pedal;
    if (steerEl) steerEl.innerHTML = steer;
    for (const d of this._coachDots) d.className = 'coach-dot';

    this._coachEl.classList.add('show');
    this._coachVisible = true;
    this._coachMethod = method;
    try { analytics.trackEvent('coach_card_shown', { method, level: levelId }); } catch {}
  }

  /** Per-frame: fill the dots, and put the card away once it has done its job. */
  _updateCoachCard(dt) {
    if (!this._coachVisible) return;
    this._coachTimer += dt;

    const filled = Math.min(5, this._coachGoodTaps || 0);
    for (let i = 0; i < this._coachDots.length; i++) {
      const d = this._coachDots[i];
      const want = i < filled ? 'coach-dot filled' : 'coach-dot';
      if (d.className !== want) d.className = want;
    }
    if (this._coachWrongFlash) {
      this._coachWrongFlash = false;
      const next = this._coachDots[filled] || this._coachDots[4];
      if (next) {
        next.className = 'coach-dot wrong';
        setTimeout(() => { if (next.className === 'coach-dot wrong') next.className = 'coach-dot'; }, 250);
      }
    }

    if (filled >= 5 || this._coachTimer >= 20) this._dismissCoachCard();
  }

  _dismissCoachCard() {
    if (!this._coachVisible) return;
    this._coachVisible = false;
    if (this._coachEl) this._coachEl.classList.remove('show');
    try { localStorage.setItem(this._coachKeyFor(this._coachMethod), '1'); } catch {}
    try {
      analytics.trackEvent('coach_card_done', {
        method: this._coachMethod,
        taps: this._coachGoodTaps || 0,
        seconds: Math.round(this._coachTimer)
      });
    } catch {}
  }

  _shouldRunTutorial() {
    // Only for solo mode with motion input
    if (this.mode !== 'solo') return false;
    if (!this.input.motionEnabled && !this.input.gyroConnected) return false;
    if (this.lobby._forceWizard) return true;
    try {
      const saved = localStorage.getItem(this._tuningKey());
      if (!saved) return true;
      const data = JSON.parse(saved);
      // Re-run if platform changed (e.g., iPhone → Android)
      const curPlatform = isAndroid ? 'android' : isIOS ? 'ios' : 'desktop';
      if (data.platform && data.platform !== curPlatform) return true;
      // Re-run if input type changed
      const curType = this.input.gyroConnected ? 'gyro' : 'phone';
      return data.inputType !== curType;
    } catch { return true; }
  }

  _loadSavedTuning() {
    try {
      const saved = localStorage.getItem(this._tuningKey());
      if (!saved) return false;
      const data = JSON.parse(saved);
      if (data.version !== 1) return false;
      const curType = this.input.gyroConnected ? 'gyro' : 'phone';
      if (data.inputType !== curType) return false;
      // B2: the save holds the un-feeled calibration base. Saves from before
      // the fix stored feel-scaled values; migrateSavedTuning divides that
      // back out (or falls back to defaults) and the save is rewritten once.
      const { values, migrated } = migrateSavedTuning(data);
      setTuningBase(tuningBaseFromSave(data, values));
      // #430: the player's own choice wins over the copy inside the calibration save.
      // #646: and that choice is Player 1's controller's (js/controller-settings.js).
      const padFeel = this.lobby && this.lobby.p1SteeringFeel ? this.lobby.p1SteeringFeel() : null;
      const pref = padFeel != null ? padFeel : loadSteeringFeelPref();
      applySteeringFeel(pref != null ? pref : Number.isFinite(data.steeringFeel) ? data.steeringFeel
        : TUNE.steeringFeel != null ? TUNE.steeringFeel : BALANCE_DEFAULTS.steeringFeel);
      if (migrated) {
        try {
          localStorage.setItem(this._tuningKey(), JSON.stringify({ ...data, ...values, [TUNING_SAVE_BASE_FLAG]: true }));
        } catch {}
      }
      return true;
    } catch { return false; }
  }

  /**
   * Interactive tutorial teaching flow run before the tutorial countdown.
   * Walks the player through tilt-left / center / tilt-right so they get
   * a feel for steering before the actual ride begins.
   *
   * NOTE: This flow used to start with two explicit "hold still" rounds
   * that collected ~180 samples to set motionOffset + measure a deadzone.
   * Those were removed once PR #202 shipped sensor fusion and continuous
   * stillness calibration in InputManager — the welcome screen now just
   * kicks off the tilt pipeline's own warmup auto-calibration, which
   * completes invisibly within ~0.25 seconds (5 warmup frames + 10
   * TUNE.calibSamples frames at 60Hz) during the 2-second welcome pause.
   * Final tuning values (deadzone, sensitivity, response curve) are
   * computed later by _computeTuningParams from _tutPhase1/2/3 samples
   * collected during the actual tutorial ride, so the hold-still phase's
   * ephemeral TUNE.gyroDeadzone assignment wasn't serving any purpose.
   *
   * The game loop runs throughout (autoSpeed on, pedaling suppressed).
   * Returns a Promise that resolves when all phases complete.
   */
  async _runCalibrationFlow() {
    // Enable auto-speed so bike rolls forward during calibration
    const prevAutoSpeed = this.autoSpeed;
    this.autoSpeed = true;
    this._calibSuppressPedals = true;

    const isGyro = this.input.gyroConnected;
    const device = isGyro ? 'controller' : 'phone';
    const verb = isGyro ? 'Lean' : 'Tilt';
    const overlay = document.getElementById('calib-flow-overlay');
    const gauge = document.getElementById('calib-flow-gauge');
    const label = document.getElementById('calib-flow-label');
    const icon = document.getElementById('calib-flow-icon');
    // D6: SKIP TUTORIAL ends the tutorial mid-flow; every wait below then
    // resolves at once so the flow unwinds within a frame instead of
    // finishing invisibly over the next ~30 s.
    const skipped = () => !this._tutorialActive;
    const wait = (ms) => new Promise(r => {
      const t0 = performance.now();
      const tick = () => (skipped() || performance.now() - t0 >= ms) ? r() : setTimeout(tick, 50);
      tick();
    });

    // Helper: wait for player to hit a lean target
    const waitForLean = (dir, threshold) => new Promise((resolve) => {
      let resolved = false;
      const check = () => {
        if (resolved) return;
        if (skipped()) { resolved = true; resolve(); return; }
        // Ungained lean (B1, PR #397 review): phone tilt steers at
        // TUNE.motionGain (0.3 in the tutorial), so the gained getMotionLean()
        // tops out near the ±0.25 targets. Calibrate on what the player is
        // physically doing — phone tilt and controller gyro alike (#522).
        const lean = this.input.getMotionLeanVisual();
        const raw = isGyro ? -this.input._gyroRollAccum : this.input.rawGamma;
        const offset = this.input.motionOffset || 0;
        this._calibTiltSamples.push(raw - offset);

        let hit = false;
        if (dir === 'left') hit = lean < threshold;
        else if (dir === 'right') hit = lean > threshold;
        else if (dir === 'center') hit = Math.abs(lean) < 0.1;

        if (hit) { resolved = true; resolve(); }
        else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
      // Safety timeout
      setTimeout(() => { if (!resolved) { resolved = true; resolve(); } }, 8000);
    });

    overlay.style.display = 'flex';
    this._calibTiltSamples = [];

    // Kick off the tilt pipeline's auto-calibration explicitly so it
    // completes during the welcome pause rather than when the user
    // starts the first lean. startTiltCalibration() flips _calibrating
    // and skips the 5-frame warmup counter, so _applyTilt will start
    // accumulating samples into _calibBuf on the very next report.
    // TUNE.calibSamples (10) at 60Hz → ~0.17s to complete; 2s welcome
    // gives a huge margin.
    if (this.input.motionEnabled || this.input.gyroConnected) {
      this.input.startTiltCalibration();
    }

    // ── Step 1: Welcome ──
    icon.textContent = isGyro ? '\uD83C\uDFAE' : '\uD83D\uDCF1';
    label.textContent = 'Let\'s set up your ' + device + '!';
    gauge.style.width = '0%';
    await wait(2000);

    // ── Step 2: Tilt Left ──
    icon.textContent = '\u2B05\uFE0F';
    label.textContent = verb + ' left...';
    gauge.style.width = '33%';
    await waitForLean('left', -0.25);
    label.textContent = '\u2713 Nice!';
    await wait(800);

    // ── Step 3: Return to Center ──
    icon.textContent = '\u2195\uFE0F';
    label.textContent = 'Back to center...';
    gauge.style.width = '44%';
    await waitForLean('center', 0);
    label.textContent = '\u2713 Centered!';
    await wait(800);

    // ── Step 4: Tilt Right ──
    icon.textContent = '\u27A1\uFE0F';
    label.textContent = verb + ' right...';
    gauge.style.width = '55%';
    await waitForLean('right', 0.25);
    label.textContent = '\u2713 Great!';
    await wait(800);

    // ── Step 5: Return to Center ──
    icon.textContent = '\u2195\uFE0F';
    label.textContent = 'Back to center...';
    gauge.style.width = '66%';
    await waitForLean('center', 0);
    await wait(600);

    // ── Step 6: Second round — faster ──
    label.textContent = 'Once more! ' + verb + ' left...';
    icon.textContent = '\u2B05\uFE0F';
    gauge.style.width = '72%';
    await waitForLean('left', -0.25);
    await wait(400);

    label.textContent = 'And right...';
    icon.textContent = '\u27A1\uFE0F';
    gauge.style.width = '83%';
    await waitForLean('right', 0.25);
    await wait(400);

    label.textContent = 'Back to center...';
    icon.textContent = '\u2195\uFE0F';
    gauge.style.width = '90%';
    await waitForLean('center', 0);
    await wait(400);

    // ── Step 7: Recalibrate practice ──
    icon.textContent = '\uD83D\uDCA1'; // 💡
    if (isGyro) {
      label.textContent = 'Press L3 (joystick click) to recalibrate \u2014 try it now!';
    } else {
      label.textContent = 'Tap the screen to recalibrate \u2014 try it now!';
    }
    gauge.style.width = '95%';
    // Wait for player to actually perform the recalibrate action
    await new Promise((resolve) => {
      let resolved = false;
      if (isGyro) {
        // Poll for L3 press (button 10)
        const pollL3 = () => {
          if (resolved) return;
          const gp = this.input.getGamepadState();
          if (gp && ((gp.buttons[10] && gp.buttons[10].pressed) || (gp.buttons[11] && gp.buttons[11].pressed))) {   // #578: L3 or R3
            resolved = true;
            this._recalibrateTilt();
            resolve();
          } else {
            requestAnimationFrame(pollL3);
          }
        };
        requestAnimationFrame(pollL3);
      } else {
        // Listen for screen tap
        const onTap = () => {
          if (resolved) return;
          resolved = true;
          this._recalibrateTilt();
          overlay.removeEventListener('pointerdown', onTap);
          resolve();
        };
        // Temporarily enable pointer events on overlay for this step
        overlay.style.pointerEvents = 'auto';
        overlay.addEventListener('pointerdown', onTap);
      }
      // Safety timeout
      setTimeout(() => { if (!resolved) { resolved = true; resolve(); } }, 10000);
      // D6: SKIP TUTORIAL ends this step too
      const skipIv = setInterval(() => {
        if (!resolved && skipped()) { resolved = true; resolve(); }
        if (resolved) clearInterval(skipIv);
      }, 50);
    });
    // Restore pointer-events
    overlay.style.pointerEvents = 'none';
    label.textContent = '\u2713 Recalibrated! You can do this anytime during a ride.';
    await wait(2000);

    // ── Step 8: Done ──
    icon.textContent = '\uD83C\uDF89';
    label.textContent = 'You\'re ready to ride!';
    gauge.style.width = '100%';
    await wait(1500);

    overlay.style.display = 'none';

    // Restore state
    this.autoSpeed = prevAutoSpeed;
    this._calibSuppressPedals = false;
  }

  /**
   * #459 item 6 · the tutorial intro: a kit sheet (js/ui-shell.js modal) with
   * two lines fitted to the input in hand, START (A) and SKIP TUTORIAL (B).
   * Resolves 'start' | 'skip' | 'cancel' (the game closed it).
   */
  _showTutorialIntro() {
    const sheet = /** @type {any} */ (document.getElementById('tutorial-intro'));
    const start = document.getElementById('btn-tutorial-intro-start');
    const skip = document.getElementById('btn-tutorial-intro-skip');
    if (!sheet || !start || !skip) return Promise.resolve('start');
    const pad = !!this.input.gamepadConnected;
    const gyro = !!this.input.gyroConnected;
    const tilt = !!this.input.motionEnabled;
    const glyph = (b) => `<uf-controller-glyph button="${b}" size="sm"></uf-controller-glyph>`;
    const pedal = document.getElementById('tutorial-intro-pedal');
    const steer = document.getElementById('tutorial-intro-steer');
    if (pedal) pedal.innerHTML = pad
      ? `Pedal: tap ${glyph('lb')} and ${glyph('rb')} in turn to build speed.`
      : (tilt || isMobile) ? 'Pedal: tap the left and right pedals in turn to build speed.'
      : 'Pedal: tap <b>&larr;</b> and <b>&rarr;</b> in turn to build speed.';
    if (steer) steer.innerHTML = (gyro ? 'Steer: lean the controller.'
      : tilt ? 'Steer: tilt your phone.'
      : pad ? `Steer: ${glyph('ls')} left stick.`
      : 'Steer: <b>A</b> and <b>D</b>.') + ' Scoop up the presents and dodge the cones.';
    // #896: a Steam player's intro closed as SKIP 0.1 s after SOLO opened it, so
    // they never saw how to pedal. Nothing a person does that fast is a choice:
    // for the first INTRO_GRACE_MS, SKIP TUTORIAL, B and Esc do nothing, and the
    // sheet comes back if something closed it. START still works at once.
    const INTRO_GRACE_MS = 600;
    const openedAt = performance.now();
    const settled = () => performance.now() - openedAt >= INTRO_GRACE_MS;
    this._introSkipVia = null;
    return new Promise((resolve) => {
      let choice = null;
      let reopens = 0;
      const onStart = () => { choice = 'start'; if (this._intro) this._intro.close(); };
      const onSkip = () => {
        if (!settled()) return;
        choice = 'skip';
        if (this._intro) this._intro.close();
      };
      start.addEventListener('click', onStart);
      skip.addEventListener('click', onSkip);
      const show = () => {
        this._intro = openModal(sheet, this._overlayFocus, {
          primary: start,
          onClose: (reason) => {
            this._intro = null;
            // B / Esc (or anything but the game) closed it before a person could
            // have read it: show it again rather than skip (twice at most).
            if (!choice && reason !== 'api' && !settled() && reopens < 2) {
              reopens++;
              show();
              return;
            }
            start.removeEventListener('click', onStart);
            skip.removeEventListener('click', onSkip);
            // B / Esc = SKIP; closed by the game = cancel.
            const result = choice || (reason === 'api' ? 'cancel' : 'skip');
            if (result === 'skip') {
              // tutorial_skip says how, so a skip like #896's names its trigger.
              this._introSkipVia = { via: choice ? 'intro_button' : `intro_${reason}`, intro_ms: Math.round(performance.now() - openedAt), reopens };
            }
            resolve(result);
          },
        });
        this._overlayCooldownUntil = performance.now() + 300;
      };
      show();
    });
  }

  /**
   * D6 (#400) · SKIP TUTORIAL: counts as done, back to the solo level list.
   * @param {string} [via] what skipped it, for tutorial_skip (#896): 'button'
   *   (the ride's SKIP), 'pad_y', or the intro's own record (_introSkipVia).
   */
  _skipTutorial(via = 'button') {
    if (!this._tutorialActive) return;
    markTutorialDone(tutorialStore(), 'skip');
    const durationSec = this._tutorialStartTime ? (performance.now() - this._tutorialStartTime) / 1000 : 0;
    const intro = via === 'intro' ? (this._introSkipVia || { via: 'intro' }) : { via };
    this._introSkipVia = null;
    analytics.trackEvent('tutorial_skip', {
      phase: this._tutTargetPhase, duration_sec: Math.round(durationSec), ...intro
    });
    this._closeRideAnalytics('tutorial_skip');
    if (this.net) { this._endTutorialRide(); return; }   // co-op: back to the room
    // The level list should offer the first real ride, not the tutorial again.
    this.lobby.selectedLevel = LEVELS.find(l => !l.isTutorial) || this.lobby.selectedLevel;
    this.lobby.selectedDifficulty = 'chill';
    this._returnToLobby();
    this.lobby._pendingMode = 'solo';
    this.lobby._showStep(this.lobby.levelStep);
  }

  /**
   * D6 (#400) · NEXT: GRANDMA'S — one tap from the tutorial-complete screen
   * into the first real level (solo). Saves the steering feel exactly like the
   * LOBBY button, then starts the ride without the "tap to start" screen.
   */
  _nextAfterTutorial() {
    const next = LEVELS.find(l => l.id === 'grandma') || LEVELS.find(l => !l.isTutorial);
    this._finishTutorial();   // saves feel; solo → lobby level list
    if (this.net || !next || this.state !== 'lobby') return;
    this.lobby.selectedLevel = next;
    this.lobby._forceWizard = false;
    this.lobby._pendingMode = 'solo';
    this.lobby._updateDifficultyVisibility(next.id);
    analytics.trackEvent('tutorial_next', { level: next.id });
    this._autoStartNextRide = true;
    this.lobby._startRide();
  }

  async _startTutorialRide() {
    this.lobby._forceWizard = false;
    this._tutorialActive = true;
    this._tutorialPhase = -1; // will show runway prompt on first update
    this._tutCompletedPhases = new Set(); // phases successfully passed
    this._tutFiredCheckpoints = new Set(); // phases that already showed checkpoint flash
    this._tutTargetPhase = 1; // which phase the player is working on
    this._tutorialAttempts = 0;
    this._tutorialCollected = 0;

    // Measurement buffers (cumulative across attempts)
    this._tutPhase1Samples = [];
    this._tutPhase2Samples = [];
    this._tutPhase2Speeds = [];
    this._tutPhase3Recovery = [];
    this._tutPrevTilt = null;
    this._tutPrevTiltTime = null;
    this._tutPeakLean = 0;
    this._tutPeakTime = 0;
    this._tutLastSign = 0;
    this._tutCrashPending = false;
    this._tutRetryPending = false;
    this._tutHoldStillShown = false;
    this._tutOffRoadTime = 0;

    // Per-phase auto-correction strength ramp
    this._tutPhaseAutoCorrectionStrengths = {
      1: 6.0,   // very strong self-righting
      2: 4.5    // moderate (the combined finale; was a third phase at 3.0)
    };

    // Use tutorial level with dedicated tutorial difficulty
    const tutLevel = getLevelById('tutorial');
    this.lobby.selectedLevel = tutLevel;
    this.lobby.selectedDifficulty = 'tutorial';

    // Request iOS motion permission if needed
    if (this.input.needsMotionPermission) {
      await this.input.requestMotionPermission();
    }
    // Wait briefly for motion events on mobile
    if (isMobile && !this.input.motionEnabled && !this.input.gyroConnected) {
      await new Promise(r => {
        const check = () => { if (this.input.motionEnabled) return r(); };
        check();
        const iv = setInterval(check, 100);
        setTimeout(() => { clearInterval(iv); r(); }, 1500);
      });
    }

    // Suppress joystick steering so player must use gyro/tilt
    // (only when motion/gyro is active — joystick-only players keep joystick)
    if (this.input.motionEnabled || this.input.gyroConnected) {
      this.input.suppressGamepadLean = true;
    }

    // #459 item 6 · one screen before the first countdown: what the tutorial
    // is, START, SKIP TUTORIAL (solo only; co-op keeps the pair together).
    this._tutorialStartTime = performance.now();
    if (this.mode === 'solo' && !this.net) {
      const choice = await this._showTutorialIntro();
      if (choice === 'skip') { this._skipTutorial('intro'); return; }
      if (choice !== 'start') return;   // the game closed it (a return to the lobby)
    }

    // Show tutorial UI
    document.getElementById('btn-tutorial-continue').onclick = () => this._finishTutorial();
    // D6: SKIP is always on screen in a solo tutorial (co-op keeps the pair together)
    const skipBtn = document.getElementById('btn-tutorial-skip');
    if (skipBtn) skipBtn.classList.toggle('visible', this.mode === 'solo');

    // Analytics: tutorial start
    analytics.setPage('tutorial');
    analytics.trackEvent('tutorial_start', { input_method: analytics.getInputMethod() });

    // Flag to prevent _startCountdown from running its own tilt calibration
    // (the tutorial calibration flow will handle it)
    this._calibHoldSamples = true;

    // In multiplayer tutorial, defer EVT_COUNTDOWN to stoker until after
    // captain's calibration — otherwise stoker's countdown runs while captain
    // is still calibrating and the stoker starts riding too early.
    const isMPCaptain = this.mode === 'captain' && this.net;
    const isMPStoker = this.mode === 'stoker' && this.net;
    if (isMPCaptain) this._suppressCountdownEvent = true;

    // Start the ride setup (creates scene, collectibles, etc.)
    this._startCountdown();
    // Reset flag so actual calibration data replaces it
    this._calibHoldSamples = null;

    if (isMPCaptain) this._suppressCountdownEvent = false;

    // Stoker: pause countdown and show waiting message until captain
    // finishes calibration and sends EVT_COUNTDOWN
    if (isMPStoker) {
      this.state = 'waiting';
      const statusEl = document.getElementById('status');
      if (statusEl) statusEl.textContent = 'Waiting for captain...';
    }

    // Widen collection hitbox during tutorial (collectible manager exists after _startCountdown)
    if (this.collectibleManager) {
      this.collectibleManager._tutorialRadius = 2.8;
    }

    // Run calibration flow if player is using motion controls
    // Both captain and stoker calibrate — stoker's lean affects steering too
    if (this.input.motionEnabled || this.input.gyroConnected) {
      // Pause countdown during calibration — set state to 'calibrating' so
      // _updateCountdown doesn't tick, then run the interactive calibration flow.
      // Hide countdown number so it doesn't show through the calibration overlay.
      this.state = 'calibrating';
      const flavorNum = document.getElementById('countdown-flavor-num');
      if (flavorNum) flavorNum.style.visibility = 'hidden';
      await this._runCalibrationFlow();
      if (!this._tutorialActive) return;   // D6: skipped during calibration

      // Resume countdown from 3 seconds (captain starts immediately, stoker waits for EVT_COUNTDOWN)
      if (flavorNum) flavorNum.style.visibility = '';
      if (!isMPStoker) {
        this.state = 'countdown';
        this.countdownTimer = 3.0;
      } else {
        // Stoker done calibrating — wait for captain's EVT_COUNTDOWN
        this.state = 'waiting';
        const statusEl = document.getElementById('status');
        if (statusEl) statusEl.textContent = 'Waiting for captain...';
      }
    }

    // Now notify stoker to start countdown (after calibration is done)
    if (isMPCaptain) {
      this.net.sendEvent(EVT_COUNTDOWN);
    }

    // Hide timer (no time pressure in tutorial)
    this.hud.hideTimer();
  }

  _updateTutorial(dt) {
    if (!this._tutorialActive) return;
    if (this._tutRetryPending || this._tutCrashPending) return; // wait for restart

    const dist = this.bike.distanceTraveled;
    const isGyro = this.input.gyroConnected;
    const tp = this._tutTargetPhase;
    const pi = TUTORIAL_PHASES[tp];

    // Ramp auto-correction strength based on current target phase
    const acStrength = this._tutPhaseAutoCorrectionStrengths
      ? this._tutPhaseAutoCorrectionStrengths[tp] || 3.0
      : 3.0;
    TUNE.autoCorrectionStrength = acStrength;

    // Determine current phase: runway (before content) or active content
    const phase = dist < pi.contentStart ? 0 : tp;

    // Runway → Phase transition: show phase prompt when entering content zone
    if (phase > 0 && phase !== this._tutorialPhase) {
      this._tutorialPhase = phase;
      this._showTutorialPhase(phase);
    }
    // Show runway prompt when in the warmup zone
    if (phase === 0 && this._tutorialPhase !== 0) {
      this._tutorialPhase = 0;
      this._showTutorialPhase(0);
    }

    // Collect raw tilt sample
    const rawTilt = isGyro ? -this.input._gyroRollAccum : this.input.rawGamma;
    const now = performance.now();

    // Measurement collection based on target phase
    if (phase === 0 && tp === 1) {
      // First runway only: collect noise floor samples while pedaling
      if (rawTilt !== 0 || this._tutPhase1Samples.length > 0) {
        this._tutPhase1Samples.push(rawTilt);
      }
    } else if (tp === 1 && phase > 0) {
      // Phase 1: collect steering range samples
      const offset = this.input.motionOffset || 0;
      const relative = rawTilt - offset;
      this._tutPhase2Samples.push(relative);

      // Track tilt speed
      if (this._tutPrevTilt !== null && this._tutPrevTiltTime !== null) {
        const dtMs = now - this._tutPrevTiltTime;
        if (dtMs > 0) {
          this._tutPhase2Speeds.push(Math.abs(relative - this._tutPrevTilt) / (dtMs / 1000));
        }
      }
      this._tutPrevTilt = relative;
      this._tutPrevTiltTime = now;
    } else if (tp === 2 && phase > 0) {
      // Phase 2: detect direction changes and measure recovery
      const offset = this.input.motionOffset || 0;
      const relative = rawTilt - offset;
      const deadzone = isGyro ? TUNE.gyroDeadzone : TUNE.deadzone;
      const sign = relative > deadzone ? 1 : relative < -deadzone ? -1 : 0;

      if (sign !== 0 && Math.abs(relative) > Math.abs(this._tutPeakLean)) {
        this._tutPeakLean = relative;
        this._tutPeakTime = now;
      }

      if (sign !== 0 && this._tutLastSign !== 0 && sign !== this._tutLastSign) {
        if (this._tutPeakTime > 0) {
          const recoveryMs = now - this._tutPeakTime;
          if (recoveryMs > 50 && recoveryMs < 2000) {
            this._tutPhase3Recovery.push(recoveryMs);
          }
        }
        this._tutPeakLean = 0;
        this._tutPeakTime = now;
      }

      if (sign !== 0) this._tutLastSign = sign;
    }

    // Pylon tracking + dodge arrow
    // Show dodge arrow during Phase 2 runway too so player sees it early
    const showDodgeArrow = phase > 0 || (tp === 2 && phase === 0);
    if (this.obstacleManager && showDodgeArrow) {
      if (phase > 0) {
        const passResult = this.obstacleManager.updatePassTracking(dist, this.bike._lateralOffset);
        if (passResult) {
          if (!passResult.correct) {
            this._tutorialPhaseRetry(tp, this._dodgeWords(passResult.pylonOffset) + ' around the cone!');
            return;
          } else {
            this._showPylonSuccess();
          }
        }
      }
      this._updateDodgeArrow(dist);
    } else {
      const arrow = document.getElementById('coaching-dodge-arrow');
      if (arrow) arrow.classList.remove('visible');
    }

    // Collect indicator
    if (this.collectibleManager && phase > 0) {
      this._updateCollectIndicator(dist);
    } else {
      const indicator = document.getElementById('coaching-collect-indicator');
      if (indicator) indicator.classList.remove('visible');
    }

    // Missed collectible check (only in current phase's content zone)
    if (this.collectibleManager && phase > 0 && TUTORIAL_ITEMS[tp].collectibles.length > 0) {
      if (dist > pi.contentStart && this.collectibleManager.hasMissedItem(dist, pi.contentStart, pi.contentEnd, 8)) {
        this._tutorialPhaseRetry(tp, 'Missed a present! Collect them all!');
        return;
      }
    }

    // Off-road check — wide tolerance during tutorial with countdown warning
    const tutOffRoadThreshold = 5.0;
    const tutOffRoadLimit = 6.0; // 1s grace + 5s countdown
    const offDist = Math.abs(this.bike._lateralOffset) - tutOffRoadThreshold;
    if (offDist > 0 && this.bike.speed > 0.5) {
      const depthWeight = Math.min(offDist / 2.0, 2.0);
      this._tutOffRoadTime += dt * depthWeight;

      // Show countdown warning after 1.0s off-road
      const warningEl = document.getElementById('coaching-offroad-warning');
      if (this._tutOffRoadTime > 1.0 && warningEl) {
        const remaining = Math.ceil(tutOffRoadLimit - this._tutOffRoadTime);
        warningEl.textContent = '\u2190 Stay on the road! ' + remaining + ' \u2192';
        if (!warningEl.classList.contains('visible')) {
          warningEl.classList.add('visible');
        }
      }

      // Force retry at limit
      if (this._tutOffRoadTime > tutOffRoadLimit) {
        this._tutOffRoadTime = 0;
        if (warningEl) {
          warningEl.classList.remove('visible');
          warningEl.textContent = '\u2190 Stay on the road! \u2192';
        }
        this._tutorialPhaseRetry(tp, 'Stay on the road!');
        return;
      }
    } else {
      this._tutOffRoadTime = Math.max(0, this._tutOffRoadTime - dt * 2);
      // Hide warning when back on road
      const warningEl = document.getElementById('coaching-offroad-warning');
      if (warningEl && warningEl.classList.contains('visible')) {
        warningEl.classList.remove('visible');
        warningEl.textContent = '\u2190 Stay on the road! \u2192';
      }
    }

    // Crash check
    // B-2: fires on the frame the fall starts (fallTimer is 1.2 s now).
    if (this.bike.fallen && this.bike.fallElapsed < 0.2 && !this._tutCrashPending) {
      this._tutCrashPending = true;
      this._tutorialCrash(tp);
      return;
    }

    // Phase completion check at contentEnd
    if (dist >= pi.contentEnd && !this.bike.fallen) {
      // Verify collectibles if this phase has them
      const phaseCollectibles = TUTORIAL_ITEMS[tp].collectibles;
      if (phaseCollectibles.length > 0 && this.collectibleManager) {
        const collected = this.collectibleManager.countCollectedInRange(pi.contentStart, pi.contentEnd);
        const total = this.collectibleManager.countTotalInRange(pi.contentStart, pi.contentEnd);
        if (collected < total) {
          this._tutorialPhaseRetry(tp, 'Collect all the presents! (' + collected + '/' + total + ')');
          return;
        }
      }

      // Verify pylons if this phase has them
      const phaseObstacles = TUTORIAL_ITEMS[tp].obstacles;
      if (phaseObstacles.length > 0 && this.obstacleManager) {
        const pylonResult = this.obstacleManager.getPassResults(pi.contentStart, pi.contentEnd);
        if (pylonResult.wrongSide > 0 || pylonResult.passed < phaseObstacles.length) {
          const hint = pylonResult.wrongSide > 0
            ? 'Go round each cone on the side it shows!'
            : 'Ride past all the cones!';
          this._tutorialPhaseRetry(tp, hint);
          return;
        }
      }

      // #895: the last phase is done, but the tutorial ends at its finish line (it used to end here, 5 m short).
      const line = this.raceManager ? this.raceManager.raceDistance : pi.contentEnd;
      if (tp === TUTORIAL_LAST_PHASE && dist < line) return;

      // Phase passed! Checkpoint flash + chime
      this._showCheckpointFlash();
      hapticCheckpoint();

      // Reset DDA adjustments for the next phase
      if (this.ddaManager) {
        this.ddaManager.onCheckpointPassed(tp);
      }

      // Accumulate collected presents
      if (this.collectibleManager) {
        this._tutorialCollected += this.collectibleManager.countCollectedInRange(pi.contentStart, pi.contentEnd);
      }
      this._tutCompletedPhases.add(tp);
      if (tp < TUTORIAL_LAST_PHASE) {
        // Advance to next phase — keep riding forward
        this._tutTargetPhase = tp + 1;
        this._tutorialPhase = -1; // will show runway prompt
        this._tutOffRoadTime = 0;
      } else {
        // All phases done
        this._tutorialComplete();
      }
    }
  }

  // Lightweight tutorial UI for stoker — shows prompts, dodge arrows, collect indicators
  // without running calibration, physics checks, or phase completion logic (captain handles those).
  _updateStokerTutorialUI(dt) {
    if (!this._tutorialActive) return;

    const dist = this.bike.distanceTraveled;
    const tp = this._tutTargetPhase;
    const pi = TUTORIAL_PHASES[tp];

    // Determine current phase based on distance
    const phase = dist < pi.contentStart ? 0 : tp;

    // Show phase prompt on transitions
    if (phase > 0 && phase !== this._tutorialPhase) {
      this._tutorialPhase = phase;
      this._showTutorialPhase(phase);
    }
    if (phase === 0 && this._tutorialPhase !== 0) {
      this._tutorialPhase = 0;
      this._showTutorialPhase(0);
    }

    // Dodge arrow (visual feedback only — captain checks pass results)
    const showDodgeArrow = phase > 0 || (tp === 2 && phase === 0);
    if (this.obstacleManager && showDodgeArrow) {
      this._updateDodgeArrow(dist);
    } else {
      const arrow = document.getElementById('coaching-dodge-arrow');
      if (arrow) arrow.classList.remove('visible');
    }

    // Collect indicator
    if (this.collectibleManager && phase > 0) {
      this._updateCollectIndicator(dist);
    } else {
      const indicator = document.getElementById('coaching-collect-indicator');
      if (indicator) indicator.classList.remove('visible');
    }
  }

  _showTutorialPhase(phase) {
    const prompt = document.getElementById('tutorial-prompt');
    const text = document.getElementById('tutorial-prompt-text');
    const dots = document.querySelectorAll('.tutorial-dot');

    const hasMotion = this.input.motionEnabled || this.input.gyroConnected;
    const steerVerb = this.input.gyroConnected ? 'Lean' : hasMotion ? 'Tilt' : 'Steer';
    const isCaptain = this.mode === 'captain';
    const isStoker = this.mode === 'stoker';
    let prompts;
    if (isCaptain) {
      prompts = {
        0: 'Pedal together to build speed!',
        1: 'Captain, ' + steerVerb.toLowerCase() + ' to collect the presents!',
        2: 'Put it all together! Collect and dodge!'
      };
    } else if (isStoker) {
      prompts = {
        0: 'Pedal together to build speed!',
        1: 'Keep pedaling — captain is steering!',
        2: 'Great teamwork! Keep the rhythm going!'
      };
    } else {
      prompts = {
        0: 'Pedal to build speed!',
        1: steerVerb + ' to collect the presents!',
        2: 'Put it all together! Collect and dodge!'
      };
    }
    text.textContent = prompts[phase] || '';
    prompt.classList.add('visible');

    // Phase dots only show for content phases (1-3), not runway
    dots.forEach(d => {
      const p = parseInt(d.dataset.phase);
      d.classList.toggle('active', p === this._tutTargetPhase);
      d.classList.toggle('done', this._tutCompletedPhases && this._tutCompletedPhases.has(p));
    });
  }

  _initAllTutorialItems() {
    // Combine items from all phases into a single set so everything is visible ahead
    const allCollectibles = [];
    const allObstacles = [];
    for (let p = 1; p <= TUTORIAL_LAST_PHASE; p++) {
      allCollectibles.push(...TUTORIAL_ITEMS[p].collectibles);
      allObstacles.push(...TUTORIAL_ITEMS[p].obstacles);
    }
    if (this.collectibleManager) this.collectibleManager.replaceItems(allCollectibles);
    if (this.obstacleManager) this.obstacleManager.replaceItems(allObstacles);
  }

  _updateCollectIndicator(dist) {
    const indicator = document.getElementById('coaching-collect-indicator');
    if (!indicator || !this.collectibleManager) {
      if (indicator) indicator.classList.remove('visible');
      return;
    }

    // Find the next upcoming uncollected present
    let next = null;
    let aheadDist = Infinity;
    for (const item of this.collectibleManager._items) {
      if (item.collected) continue;
      const ahead = item.absoluteD - dist;
      if (ahead > 1 && ahead < aheadDist) {
        aheadDist = ahead;
        next = item;
      }
    }

    // Show indicator when present is within 15m ahead, hide within 2m
    if (next && aheadDist <= 15 && aheadDist > 2) {
      indicator.classList.add('visible');
      // On the present's own side of the screen
      indicator.classList.toggle('collect-right', onRidersRight(next.lateralOffset));
      indicator.classList.toggle('collect-left', !onRidersRight(next.lateralOffset));
    } else {
      indicator.classList.remove('visible');
    }
  }

  _updateDodgeArrow(dist) {
    const arrow = document.getElementById('coaching-dodge-arrow');
    if (!arrow || !this.obstacleManager) { if (arrow) arrow.classList.remove('visible'); return; }

    // Find the next upcoming pylon (not hidden, ahead of bike)
    let next = null;
    let aheadDist = Infinity;
    for (const item of this.obstacleManager._items) {
      if (item._hidden) continue;
      const ahead = item.absoluteD - dist;
      if (ahead > 1 && ahead < aheadDist) {
        aheadDist = ahead;
        next = item;
      }
    }

    // Show arrow when pylon is within range ahead, hide within 2m (already dodging)
    // Use longer range (25m) during tutorial for more reaction time
    const arrowRange = this._tutorialActive ? 25 : 15;
    const near = !!next && aheadDist <= arrowRange && aheadDist > 2;
    if (near) arrow.classList.add('visible');   // (shown first: its size is needed to place it)
    if (near && this._pinBesideCone(arrow, next)) {
      // Cone on the left → go past it on the right; cone on the right → on the left
      arrow.classList.toggle('arrow-right', !onRidersRight(next.lateralOffset));
      const words = this._dodgeWords(next.lateralOffset);
      const text = document.getElementById('coaching-dodge-text');
      if (text && text.textContent !== words) text.textContent = words;
    } else {
      arrow.classList.remove('visible');
    }
  }

  /**
   * #917 · what to do about a cone, in the words of what this player is holding.
   * @param {number} coneOffset  the cone's place across the road (js/road-side.js)
   */
  _dodgeWords(coneOffset) {
    const tilt = this.input.gyroConnected || this.input.motionEnabled || this.input.phonePresent || this.input._phoneTilt;
    return (tilt ? 'Tilt ' : 'Steer ') + (onRidersRight(coneOffset) ? 'left' : 'right');
  }

  /**
   * #917 · put the dodge words beside the cone they are about, on the side to ride to (they used to sit in
   * the middle of the screen, over the road). False when the cone isn't in view.
   * @param {HTMLElement} el @param {any} item
   */
  _pinBesideCone(el, item) {
    if (item._worldX === undefined || !this.camera) return false;
    const v = this._dodgeV || (this._dodgeV = new THREE.Vector3());
    const w = window.innerWidth, h = window.innerHeight;
    v.set(item._worldX, item._worldY + 0.8, item._worldZ);
    const away = Math.max(1, v.distanceTo(this.camera.position));
    v.project(this.camera);
    if (v.z > 1 || Math.abs(v.x) > 1.1) return false;
    const cx = (v.x * 0.5 + 0.5) * w, cy = (0.5 - v.y * 0.5) * h;
    // the cone with its skulls is about 1.8 m across; that many pixels at this distance
    const coneHalf = 0.9 * this.camera.projectionMatrix.elements[5] * h / 2 / away;
    const ew = el.offsetWidth || 160, eh = el.offsetHeight || 60;
    const right = !onRidersRight(item.lateralOffset);
    let x = right ? cx + coneHalf + 8 : cx - coneHalf - 8 - ew;
    x = Math.max(6, Math.min(w - ew - 6, x));
    let y = cy - eh / 2;
    // never under the instruction line or the SKIP button
    for (const id of ['tutorial-prompt', 'btn-tutorial-skip']) {
      const r = document.getElementById(id)?.getBoundingClientRect();
      if (r && r.height && x < r.right + 6 && x + ew > r.left - 6) y = Math.max(y, r.bottom + 8);
    }
    el.style.left = Math.round(x) + 'px';
    el.style.top = Math.round(Math.min(y, h * 0.7)) + 'px';
    return true;
  }

  _showPylonSuccess() {
    const el = document.getElementById('coaching-pylon-success');
    if (!el) return;
    el.classList.add('visible');
    clearTimeout(this._pylonSuccessTimer);
    this._pylonSuccessTimer = setTimeout(() => el.classList.remove('visible'), 800);
  }

  _tutorialPhaseRetry(phase, hint) {
    // Guard against being called multiple frames in a row
    if (this._tutRetryPending) return;
    this._tutRetryPending = true;
    // m3 (PR #397 review): a phase retry (off-road, missed present/pylon) is
    // an attempt like a crash, so "Natural" (tutorial_clean) needs none of them.
    this._tutorialAttempts++;

    // Feed failure to DDA manager
    if (this.ddaManager) {
      this.ddaManager.recordFailure(this._tutTargetPhase);
      this.ddaManager.applyInvisibleAdjustments();
    }

    // Clear off-road warning
    const warningEl = document.getElementById('coaching-offroad-warning');
    if (warningEl) warningEl.classList.remove('visible');

    // Stop the bike immediately so player doesn't keep moving
    this.bike.speed = 0;

    // Hide pylon success indicator if showing
    clearTimeout(this._pylonSuccessTimer);
    const successEl = document.getElementById('coaching-pylon-success');
    if (successEl) successEl.classList.remove('visible');

    // Show a brief message and restart the phase
    const crashEl = document.getElementById('tutorial-crash');
    const hintEl = document.getElementById('tutorial-crash-hint');
    document.getElementById('tutorial-crash-text').textContent = 'Not quite!';
    hintEl.textContent = hint;
    crashEl.classList.add('visible');

    const pi = TUTORIAL_PHASES[phase];
    setTimeout(() => {
      crashEl.classList.remove('visible');
      document.getElementById('tutorial-crash-text').textContent = 'Oops! Try again';
      if (!this._tutorialActive) return;   // D6: skipped meanwhile
      // Reset bike to start of this phase's runway
      this.bike.resetToDistance(pi.runwayStart);
      this.bike.distanceTraveled = pi.runwayStart;
      this.bike.speed = 0;
      // Reset input lean so bike doesn't inherit pre-crash tilt
      this.input.resetLeanState();
      // Reset this phase's collectibles (preserve earlier phases)
      if (this.collectibleManager) this.collectibleManager.resetInRange(pi.contentStart, pi.contentEnd);
      // Reset pylon tracking for retry
      if (this.obstacleManager) this.obstacleManager.resetPassTracking();
      // Reset phase state
      this._tutorialPhase = -1;
      this._tutOffRoadTime = 0;
      this._tutRetryPending = false;
      this._tutCrashPending = false;
    }, 1200);
  }

  _tutorialCrash(phase) {
    this._tutorialAttempts++;

    // Feed failure to DDA manager
    if (this.ddaManager) {
      this.ddaManager.recordFailure(this._tutTargetPhase);
      this.ddaManager.applyInvisibleAdjustments();
    }

    // After 3+ crashes on the same phase, the bike rights itself a little harder. (It also
    // blended in ASSIST's auto-steer, removed in #716: it steered wildly.)
    const phaseCrashes = this.ddaManager ? this.ddaManager.getFailureCount(this._tutTargetPhase) : 0;
    if (phaseCrashes >= 3) {
      if (this._tutPhaseAutoCorrectionStrengths) {
        this._tutPhaseAutoCorrectionStrengths[this._tutTargetPhase] = Math.min(8.0,
          (this._tutPhaseAutoCorrectionStrengths[this._tutTargetPhase] || 3.0) + 0.5);
      }
    }

    // Clear off-road warning
    const warningEl = document.getElementById('coaching-offroad-warning');
    if (warningEl) warningEl.classList.remove('visible');

    // Show crash hint
    const crashEl = document.getElementById('tutorial-crash');
    const hintEl = document.getElementById('tutorial-crash-hint');

    // Determine crash cause
    const absLean = Math.abs(this.bike.lean);
    if (absLean > 1.0) {
      const hasMotion = this.input.motionEnabled || this.input.gyroConnected;
      const action = this.input.gyroConnected ? 'leans' : hasMotion ? 'tilts' : 'moves';
      hintEl.textContent = 'Try smaller ' + action + ' \u2014 gentle corrections!';
    } else if (phase === TUTORIAL_LAST_PHASE) {
      hintEl.textContent = 'Watch ahead and steer early!';
    } else {
      hintEl.textContent = 'Keep pedaling to stay stable!';
    }
    crashEl.classList.add('visible');

    // Hide gameover overlay if it would show
    document.getElementById('gameover-overlay').style.display = 'none';

    const pi = TUTORIAL_PHASES[phase];
    setTimeout(() => {
      crashEl.classList.remove('visible');
      if (!this._tutorialActive) return;   // D6: skipped meanwhile
      // Reset bike to start of this phase's runway
      this.bike.resetToDistance(pi.runwayStart);
      this.bike.distanceTraveled = pi.runwayStart;
      this.bike.speed = 0;
      this.state = 'playing';
      // Reset input lean so bike doesn't inherit pre-crash tilt
      this.input.resetLeanState();
      // Reset this phase's collectibles
      if (this.collectibleManager) this.collectibleManager.resetInRange(pi.contentStart, pi.contentEnd);
      // Reset pylon tracking
      if (this.obstacleManager) this.obstacleManager.resetPassTracking();
      this._tutorialPhase = -1;
      this._tutOffRoadTime = 0;
      this._tutCrashPending = false;
      this._tutRetryPending = false;
      this._tutPeakLean = 0;
      this._tutPeakTime = 0;
      this._tutLastSign = 0;
    }, 1200);
  }

  _tutorialComplete() {
    this._tutorialAttempts++;
    this.achievements.record('tutorial', { clean: this._tutorialAttempts === 1 });   // #401

    // Analytics: tutorial complete
    const durationSec = this._tutorialStartTime ? (performance.now() - this._tutorialStartTime) / 1000 : 0;
    analytics.trackEvent('tutorial_complete', {
      duration_sec: Math.round(durationSec),
      total_attempts: this._tutorialAttempts,
    });
    this._closeRideAnalytics(null, { duration_ms: Math.round(durationSec * 1000) });

    // Compute tuning parameters from measurements
    const isGyro = this.input.gyroConnected;
    const params = this._computeTuningParams(isGyro);

    // The calibration is the un-feeled base (B2); ride it at the default feel
    // (#399: 0.3, the stable end) until the player moves the slider on the
    // completion screen.
    if (isGyro) {
      setTuningBase({
        gyroSensitivity: params.sensitivity, gyroDeadzone: params.deadzone,
        gyroOutputSmoothing: params.outputSmoothing, gyroResponseCurve: params.responseCurve,
      });
    } else {
      setTuningBase(params);
    }
    applySteeringFeel(BALANCE_DEFAULTS.steeringFeel);

    // Save to localStorage
    const saveData = {
      version: 1,
      inputType: isGyro ? 'gyro' : 'phone',
      platform: isAndroid ? 'android' : isIOS ? 'ios' : 'desktop',
      sensitivity: params.sensitivity,
      deadzone: params.deadzone,
      outputSmoothing: params.outputSmoothing,
      responseCurve: params.responseCurve,
      steeringFeel: BALANCE_DEFAULTS.steeringFeel,
      [TUNING_SAVE_BASE_FLAG]: true,   // B2: these are the un-feeled base
      timestamp: Date.now()
    };
    try { localStorage.setItem(this._tuningKey(), JSON.stringify(saveData)); } catch {}

    // Notify stoker that tutorial is complete (multiplayer)
    if (this.mode === 'captain' && this.net && this.net.connected) {
      this.net.sendEventReliable(EVT_FINISH);
    }

    // Stop the game loop for this ride
    this.state = 'gameover'; // pause updates

    // Hide tutorial prompt, show completion screen
    document.getElementById('tutorial-prompt').classList.remove('visible');
    const statsEl = document.getElementById('tutorial-complete-stats');
    let html = '';
    if (this._tutorialAttempts > 1) {
      html += 'Attempts: ' + this._tutorialAttempts + ' \u2014 Practice makes perfect!<br>';
    }
    const totalPresents = Object.values(TUTORIAL_ITEMS).reduce((n, p) => n + p.collectibles.length, 0);
    html += 'Presents collected: ' + this._tutorialCollected + '/' + totalPresents + '<br>';
    if (this.tokenManager && this.tokenManager.getTotalItems() > 0) {
      html += 'Tandem Tokens: ' + this.tokenManager.collected + '/' + this.tokenManager.getTotalItems() + '<br>';   // #512
    }
    html += '<span class="calibrated">Steering calibrated to your style!</span>';
    statsEl.innerHTML = html;
    this._showRideCoins('tutorial', 'finish', { tutorial: true, pickups: this._tutorialCollected });   // #400 D4

    // Set up steering feel slider
    const slider = document.getElementById('steering-feel-slider');
    slider.value = Math.round(BALANCE_DEFAULTS.steeringFeel * 100);
    slider.oninput = () => {
      const feel = slider.value / 100;
      applySteeringFeel(feel);
    };

    // Show Steam Wishlist widget (hide if user already owns via Steam)
    const steamCta = document.getElementById('steam-cta');
    if (steamCta && !window.steam) {
      steamCta.style.display = '';
    }

    // D6 (#400): finished — never auto-sent here again — and no SKIP now.
    markTutorialDone(tutorialStore(), 'complete');
    const skipBtn = document.getElementById('btn-tutorial-skip');
    if (skipBtn) skipBtn.classList.remove('visible');

    // Solo: NEXT: GRANDMA'S is the primary, LOBBY the secondary. Co-op keeps
    // the single "Let's RIDE!" back to the room.
    const nextBtn = document.getElementById('btn-tutorial-next');
    const continueBtn = document.getElementById('btn-tutorial-continue');
    const soloNext = !this.net && !!nextBtn;
    if (nextBtn) nextBtn.style.display = soloNext ? '' : 'none';
    continueBtn.textContent = soloNext ? 'LOBBY' : "Let's RIDE!";
    continueBtn.variant = soloNext ? 'primary' : 'accent';

    document.getElementById('tutorial-complete').classList.add('visible');

    // Register buttons for gamepad navigation: the sheet's action row (NEXT:
    // GRANDMA'S first and focused, #459 item 15), the Steam Store link, and
    // the Steering Feel slider. #544: by position — ↑ / ↓ between the slider
    // and the buttons, ← / → along the buttons, and ← / → move the slider
    // only while it is focused.
    const steamStoreBtn = document.getElementById('btn-steam-store');
    const overlayBtns = focusResult(this._overlayFocus, document.getElementById('tutorial-complete-sheet'),
      { primary: soloNext ? nextBtn : continueBtn, extra: [slider, steamStoreBtn].filter(Boolean) });
    this._overlayFocus.setSlider(slider);

    if (isMobile) {
      this._overlayCooldownUntil = performance.now() + 3000;
      overlayBtns.forEach(b => b.style.pointerEvents = 'none');
      setTimeout(() => overlayBtns.forEach(b => b.style.pointerEvents = ''), 3000);
    }
  }

  _showStokerTutorialComplete() {
    this._tutorialActive = false;
    this.achievements.record('tutorial', { clean: false });   // #401 (the stoker's retries aren't counted here)
    // #887: the stoker's tutorial row ends here too, finished, like the captain's (_tutorialComplete).
    const durationSec = this._tutorialStartTime ? (performance.now() - this._tutorialStartTime) / 1000 : 0;
    this._closeRideAnalytics(null, { duration_ms: Math.round(durationSec * 1000) });
    this.state = 'gameover'; // pause updates

    // Reuse tutorial-complete overlay with stoker-appropriate content
    document.getElementById('tutorial-prompt').classList.remove('visible');
    const statsEl = document.getElementById('tutorial-complete-stats');
    statsEl.innerHTML = '<span class="calibrated">Great teamwork! Steering calibrated.</span>';
    this._showRideCoins('tutorial', 'finish', { tutorial: true });   // #400 D4: each device pays its own wallet

    // Show steering feel slider for stoker too (their lean input matters)
    const slider = document.getElementById('steering-feel-slider');
    slider.value = Math.round(BALANCE_DEFAULTS.steeringFeel * 100);
    slider.oninput = () => {
      const feel = slider.value / 100;
      applySteeringFeel(feel);
    };

    // Hide Steam CTA (captain handles that)
    const steamCta = document.getElementById('steam-cta');
    if (steamCta) steamCta.style.display = 'none';

    // Change button to return to room (captain controls next action)
    markTutorialDone(tutorialStore(), 'complete');   // D6
    const nextBtn = document.getElementById('btn-tutorial-next');
    if (nextBtn) nextBtn.style.display = 'none';
    const continueBtn = document.getElementById('btn-tutorial-continue');
    continueBtn.variant = 'accent';
    continueBtn.textContent = 'Continue';
    continueBtn.onclick = () => {
      document.getElementById('tutorial-complete').classList.remove('visible');
      continueBtn.textContent = "Let's RIDE!"; // restore for next time
      this._endTutorialRide();
    };

    document.getElementById('tutorial-complete').classList.add('visible');

    const overlayBtns = focusResult(this._overlayFocus, document.getElementById('tutorial-complete-sheet'), { primary: continueBtn, extra: [slider] });   // #459; #544: the slider is a focus stop, ← / → move it while focused
    this._overlayFocus.setSlider(slider);

    if (isMobile) {
      this._overlayCooldownUntil = performance.now() + 3000;
      overlayBtns.forEach(b => b.style.pointerEvents = 'none');
      setTimeout(() => overlayBtns.forEach(b => b.style.pointerEvents = ''), 3000);
    }
  }

  _computeTuningParams(isGyro) {
    const defaults = BALANCE_DEFAULTS;

    // Phase 1 → Deadzone + rest offset
    let deadzone, restOffset;
    if (this._tutPhase1Samples.length >= 5) {
      const samples = this._tutPhase1Samples;
      const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
      const variance = samples.reduce((a, b) => a + (b - mean) ** 2, 0) / samples.length;
      const stdDev = Math.sqrt(variance);
      deadzone = Math.min(8, Math.max(2, Math.ceil(stdDev * 3)));
      restOffset = mean;
      // Update input manager offset
      this.input.motionOffset = restOffset;
    } else {
      deadzone = isGyro ? defaults.gyroDeadzone : defaults.deadzone;
    }

    // Phase 2 → Sensitivity
    let sensitivity;
    if (this._tutPhase2Samples.length >= 5) {
      const samples = this._tutPhase2Samples;
      let tiltMin = Infinity, tiltMax = -Infinity;
      for (const s of samples) {
        if (s < tiltMin) tiltMin = s;
        if (s > tiltMax) tiltMax = s;
      }
      const maxRange = Math.max(Math.abs(tiltMin), Math.abs(tiltMax));
      sensitivity = Math.min(60, Math.max(isGyro ? GYRO_MIN_SENSITIVITY : 15, maxRange * 0.85));   // #522 gyro floor
    } else {
      sensitivity = isGyro ? defaults.gyroSensitivity : defaults.sensitivity;
    }

    // Phase 3 → Smoothing
    let outputSmoothing;
    if (this._tutPhase3Recovery.length >= 1) {
      const recoveries = this._tutPhase3Recovery;
      const avgRecovery = recoveries.reduce((a, b) => a + b, 0) / recoveries.length;
      const t = Math.min(1, Math.max(0, (avgRecovery - 200) / 400));
      outputSmoothing = 0.6 + (0.25 - 0.6) * t; // lerp(0.6, 0.25, t)
    } else {
      outputSmoothing = isGyro ? defaults.gyroOutputSmoothing : defaults.outputSmoothing;
    }

    // Response curve from Phase 2 lean distribution
    let responseCurve;
    if (this._tutPhase2Samples.length >= 5 && sensitivity > deadzone) {
      const absSamples = this._tutPhase2Samples.map(s => Math.abs(s));
      absSamples.sort((a, b) => a - b);
      const medianLean = absSamples[Math.floor(absSamples.length / 2)] / sensitivity;
      if (isGyro) {
        responseCurve = Math.min(2.0, Math.max(1.0, 1.0 + medianLean * 0.5));
      } else {
        responseCurve = Math.min(2.5, Math.max(1.2, 1.5 + medianLean));
      }
    } else {
      responseCurve = isGyro ? defaults.gyroResponseCurve : defaults.responseCurve;
    }

    return { sensitivity, deadzone, outputSmoothing, responseCurve };
  }

  _finishTutorial() {
    // Save the final steering feel value
    const slider = document.getElementById('steering-feel-slider');
    const feel = (slider ? slider.value : BALANCE_DEFAULTS.steeringFeel * 100) / 100;
    saveSteeringFeelPref(feel);   // #430: the same choice Players shows
    try { if (this.lobby && this.lobby._rememberP1Steering) this.lobby._rememberP1Steering({ feel }); } catch {}   // #646: P1's controller's
    try {
      const saved = localStorage.getItem(this._tuningKey());
      if (saved) {
        const data = JSON.parse(saved);
        data.steeringFeel = feel;
        localStorage.setItem(this._tuningKey(), JSON.stringify(data));
      }
    } catch {}

    document.getElementById('tutorial-complete').classList.remove('visible');
    this._endTutorialRide();
  }

  _endTutorialRide() {
    this._tutorialActive = false;
    this._calibHoldSamples = null;

    // Reset tutorial collection radius
    if (this.collectibleManager) {
      this.collectibleManager._tutorialRadius = null;
    }

    // Hide off-road warning
    const warningEl = document.getElementById('coaching-offroad-warning');
    if (warningEl) warningEl.classList.remove('visible');

    // Hide all tutorial UI
    document.getElementById('tutorial-prompt').classList.remove('visible');
    document.getElementById('tutorial-crash').classList.remove('visible');
    document.getElementById('tutorial-complete').classList.remove('visible');

    // Restore difficulty to lobby default (tutorial may have overridden it)
    this.lobby.selectedDifficulty = 'chill';

    // Restore joystick steering to lobby toggle state
    this.input.suppressGamepadLean = !this.lobby.joystickActive;

    // Multiplayer: return to room (keep connection alive for second ride)
    if (this.net) {
      this._returnToRoom();
      return;
    }

    // Solo: full cleanup and return to lobby
    this._musicBtn.style.display = 'none';
    this.quickMenu.setVisible(false);
    this._hideGameOver();
    this._hideVictory();
    this._hideAllOverlays();
    if (this.collectibleManager) { this.collectibleManager.destroy(); this.collectibleManager = null; }
    if (this.tokenManager) { this.tokenManager.destroy(); this.tokenManager = null; }   // #512
    if (this.obstacleManager) { this.obstacleManager.destroy(); this.obstacleManager = null; }
    this.raceManager = null;
    this.hud.raceManager = null;
    this.hud.hideCollectibles();
    this.hud.hideTokens();
    this.hud.hideGeese();
    this.hud.hideTimer();
    this.world.clearRaceMarkers();
    this.archIndicator.hide();

    // Reset bike
    this.bike.fullReset();
    this.chaseCamera.initialized = false;
    this.pedalCtrl = new PedalController(this.input);

    // Return to lobby
    this.state = 'lobby';
    this.lobby.show();
    if (this._isDemo) {
      this.lobby._showStep(this.lobby.modeStep);
    } else {
      this.lobby._pendingMode = 'solo';
      this.lobby._showStep(this.lobby.levelStep);
    }
  }

  // ============================================================
  // RESIZE
  // ============================================================

  _onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    if (this.versusRigs) {
      // Split-screen: each half is (w/2)/h — conveniently portrait-ish on
      // a landscape desktop window, matching the portrait-tuned camera.
      const halfAspect = (window.innerWidth / 2) / window.innerHeight;
      for (const rig of this.versusRigs) {
        rig.camera.aspect = halfAspect;
        rig.camera.updateProjectionMatrix();
      }
    }
    this.renderer.setPixelRatio(this._pixelRatio());   // Low and ?lines= depend on window height
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this._staticFrame = 0;
  }
}

// ============================================================
// BOOT
// ============================================================
// Tourist Mode with a ?lat/?lon location needs its anchor height resolved from
// the ground elevation BEFORE the world is built (the ReorientationPlugin takes
// the anchor at construction). Gated on isTouristMode() so the normal boot path
// stays fully synchronous — top-level await would otherwise defer it a tick.
if (isTouristMode()) await resolveTouristOrigin();

installSlingshotMode(Game);   // js/slingshot-mode.js
installEconomyMode(Game);     // js/economy-mode.js — every ride pays Tandem Tokens (#400 D4)
installHelpingHandMode(Game); // js/helping-hand-mode.js — retries get easier, visibly (#403)
const game = new Game();
window._game = game;
window.perfProbe = perfProbe;

