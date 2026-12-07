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
- A **team** is the lab's too (controller-core 0.12): an ordered group of players, with limits that count players. Tandemonium is **one team of up to two** (`new ControllerManager({ maxTeams: 1, maxPlayersPerTeam: 2 })` in `js/game.js`) and **two teams of up to two in Versus** (`configureTeams` in the lobby's `_beginVersusTeams` / `_endVersusTeams`: on entering the versus step, on Back out of it and on coming back from the race). Order 0 on a team is the Captain and order 1 the Stoker: those are the game's words, never set on a lab object.
  - **Versus reads its teams from the lab.** Team A is `T1`, Team B is `T2`. Every rider on the versus roster has a lab player: the player of its PlayerControllerSlot, or one the game adds for a rider with no slot (keyboard, phone controller, Steam Input controller, bot). A rider's `team` is its player's team, a team switch is `movePlayerToTeam`, the two-per-team limit is the lab's, and START RIDE builds each bike from the lab team in order. The lab's placement rule (first empty team, else the one with fewer players that has room) is the rule the screen always had. Order is kept as lowest player number first (`_orderLabTeams`).
  - **Limits govern joining, never removal.** Leaving Versus lowers the limit and unbinds nobody: `backToOneTeam` (`js/controller-places.js`) arranges the players before the limit drops: Player 1's controller is first on the one team, which then takes who it has room for; with no controller in place P1 (Player 1 on the keyboard) the team holds one player only (the lowest place), so the controller Player 1 picks up next still has a team with room. A controller left on the second team keeps its slot. With every team full a press binds nothing and the controller stays Available (CONNECTED).
  - **Co-op** keeps its two seats in game code: Player 1 is the Captain's side of the choice and the local Player 2 the other, and a keyboard, a phone controller, a Steam Input controller and the online partner have no lab player. The lab team mirrors it where it can: Player 1's controller is first.
- The game names its controller **places** P1 to P4 (P1 the host's, P2 the local second player's, P2 to P4 the versus joiners'). `js/controller-places.js` is the one file that turns a place into the lab's calls: `slotIn(mgr, 'P2')` is the PlayerControllerSlot in that place now, `bindGamepadIn` / `bindHidDeviceIn` / `bindFirstAvailableGamepadIn` bind a slot there for the lab player with that number, a bind is refused before anything is bound when the place is taken or still waits for its last controller to go idle (`placeAwaitsIdle`), `leavePlace` unbinds it (reason `left`), `slotHasController` is false while a slot is kept for a disconnected controller. `InputManager` follows a place (`new InputManager({ manager, slotId: 'P1' })`): it hears `player-controller-slot-bound` / `-unbound` and `controller-availability-changed`, and the disconnect pause reads the controller (`unavailableBecause`), so it also covers an unplugged WebHID-only controller.
- A **seat** is Tandemonium's own word for a place on the bike: Captain (front) and Stoker (back), and P1–P4 in versus. The lab knows nothing about it; the game passes its words to the UI kit (`js/lobby/roster-labels.js`, `<uf-player-controller position="Captain · front seat">`).
- A phone is a controller: **Phone as controller** is the feature (buttons, headings), a **phone controller** is the thing (status, lists). Players are asked to **connect** a controller; "pair" is only for Bluetooth or Steam Puck radio pairing.
- Names on the wire and in storage keep their older words (the pad relay's `seat`, `pair`, `pad-N`; the `/remote/` page; the room relay's stored `seats`), with a comment where they meet a new name.
- **Rooms wire version 2** (`@usersfirst/rooms` 0.4.1, `@usersfirst/rooms-relay` 0.3.1): an online room's two players are `first` and `second` on the wire (the relay's `role` parameter, the PeerJS ids, a relay token's role, the pair proof's fields, the relay's stored room record). The game still says Captain and Stoker, and everything that outlives a deploy keeps those words: the saved rooms in localStorage (`tandemonium-rooms`), D1 (`scores.mode`, `score_contributions.role`, `daily_rides.mode`), analytics. The two edges that map one to the other are `js/net/wire-role.js` (client: `wireRoleOf` where the transport dials and where `js/auth.js` asks for a relay token, `gameRoleOf` where `js/network-manager.js` reads `net.role`) and `worker/room-proof.js` (API: `partnerFromProofAs`, and `/relay-token` signs the wire role). The web client, the relay Worker and the Steam build must go out in the same release: a client on the older wire cannot enter a room on the new relay.
