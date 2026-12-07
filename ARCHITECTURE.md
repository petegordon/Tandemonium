# Tandemonium Architecture

20 top-level domains of responsibility in the codebase.

| # | Domain | Key Concern | Key Files |
|---|--------|-------------|-----------|
| 1 | Bike Physics & Balance | Tilt, lean, gravity, pedaling, crank, camera | `bike-model.js`, `balance-controller.js`, `pedal-controller.js`, `chase-camera.js`, `front-view-camera.js` |
| 1b | Visual Physics (optional) | Rapier sidecar: crash tumble, prop debris, goose strikes — never touches handling | `js/physics/*`, [`docs/physics-fx.md`](docs/physics-fx.md) |
| 2 | Race Management | Checkpoints, timers, scoring, finish | `race-manager.js` |
| 3 | Levels & Routes | Road generation, level configs, terrain | `race-config.js`, `road-path.js`, `road-chunks.js` |
| 4 | World Content | Obstacles, collectibles, billboards, scenery, trees, particles, audio | `world.js`, `obstacles.js`, `collectibles.js`, `grass-particles.js`, `assets/*.mp3` |
| 5 | Onboarding & Accessibility | Tutorial phases, DDA | `game.js` (tutorial), `dda-manager.js` |
| 6 | Input Systems | Keyboard, touch, gyro, gamepad API | `input-manager.js` |
| 7 | Controller Drivers | WebHID (DualSense, Switch Pro, Xbox, Steam Controller), vendor-specific; vendored from the controller lab | `shared/drivers/*.js`, `shared/manager.js`, `shared/visualizer/` (3D renderer + GLBs), `scripts/sync-controller-core.js` |
| 8 | Player Feedback | HUD, quick menu, haptics, balance gauge, crash overlay, in-game controller overlay | `hud.js`, `quick-menu.js`, `haptics.js`, `arch-indicator.js`, `controller-overlay-hud.js` |
| 9 | Multiplayer Networking | Rooms, relay, PeerJS, remote state, sync tracking | `network-manager.js`, `remote-bike-state.js`, `contribution-tracker.js`, `shared-pedal-controller.js` |
| 10 | Video/PiP | Camera streams, recording, partner video | `game-recorder.js` |
| 11 | Cloudflare Workers API | REST routes, rate limiting, relay tokens | `worker/leaderboard.js`, `worker/relay.js` |
| 12 | D1 Database | Schema, migrations | `worker/schema.sql`, `worker/migrations/` |
| 13 | Monetization | Store, Stripe, licensing, promo codes | `worker/store/*`, `js/license.js` |
| 14 | Auth & Identity | Google Sign-In, Steam auth, JWT | `js/auth.js` |
| 15 | Analytics & Leaderboards | Event tracking, dashboard, rankings | `js/analytics.js`, `dashboard/index.html` |
| 16 | Achievements & Progression | Unlocks, bike selection, customization | `js/achievements.js`, `js/lobby.js`, `bike-presets.json` |
| 17 | Steam Distribution | Steamworks, playtest, demo, achievements sync | `steam/*.vdf`, `steamworks.js`, `electron/` |
| 18 | Desktop/Electron & TV Mode | Large-screen build, gamepad-first UX | `desktop/index.html`, `electron/main.js` |
| 19 | CI/CD & Deployment | GitHub Actions, Pages, Workers deploy, Steam upload | `.github/workflows/*` |
| 20 | Test & Diagnostic Pages | Controller testing, relay testing, chromakey testing | `test/*.html`, `controller/*.html` |

## Players, controllers and seats

The controller lab's model (`docs/CONTROLLERS-AND-PLAYERS.md` in the lab, lab #176) is the vocabulary for who plays with what:

- A **controller** is Available or Unavailable. A **PlayerControllerSlot** binds one controller to one player; it exists from bind to unbind. A **player** has zero or more slots. `shared/manager.js` keeps all three (`mgr.playerControllerSlots`, `mgr.on('player-controller-slot-unbound', …)`, `bindPlayerControllerSlotOnPress`, `unbindPlayerControllerSlotAfterUnavailableMs`).
- A **seat** is Tandemonium's own word for a place on the bike: Captain (front) and Stoker (back), and P1–P4 in versus. The lab knows nothing about it; the game passes its words to the UI kit (`js/lobby/roster-labels.js`, `<uf-player-controller position="Captain · front seat">`).
- A phone is a controller: **Phone as controller** is the feature (buttons, headings), a **phone controller** is the thing (status, lists). Players are asked to **connect** a controller; "pair" is only for Bluetooth or Steam Puck radio pairing.
- Names on the wire and in storage keep their older words (the pad relay's `seat`, `pair`, `pad-N`; the `/remote/` page; the room relay's stored `seats`), with a comment where they meet a new name.
- **Rooms wire version 2** (`@usersfirst/rooms` 0.4, `@usersfirst/rooms-relay` 0.3): an online room's two players are `first` and `second` on the wire (the relay's `role` parameter, the PeerJS ids, a relay token's role, the pair proof's fields, the relay's stored room record). The game still says Captain and Stoker, and everything that outlives a deploy keeps those words: the saved rooms in localStorage (`tandemonium-rooms`), D1 (`scores.mode`, `score_contributions.role`, `daily_rides.mode`), analytics. The two edges that map one to the other are `js/net/wire-role.js` (client: `wireRoleOf` where the transport dials and where `js/auth.js` asks for a relay token, `gameRoleOf` where `js/network-manager.js` reads `net.role`) and `worker/room-proof.js` (API: `partnerFromProofAs`, and `/relay-token` signs the wire role). The web client, the relay Worker and the Steam build must go out in the same release: a client on the older wire cannot enter a room on the new relay.
