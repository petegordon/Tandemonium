# Tandemonium test script

The full pass to run before a Steam push, a demo tag or a playtest. Each check has
an ID, so a run, a bug or an issue can name it (`MC-07 failed on DualSense BT`).

## How to read the tags

Every check carries a **proposed** tag. We settle the final split in the tracking
issue; change the tag here when we do.

| Tag | Meaning |
|---|---|
| **A** | Automated today. The command is in the *Covered by* column. |
| **M→A** | Manual today, but can be automated with mocks (fake pads, fake HID, fake net, fake Steam). The mock plan is in [Automation plan](#automation-plan). |
| **M** | Manual. Needs real hardware, a real network, a person's judgement (feel, readability), or a third-party client (Steam, Google TV, Discord). |

*Covered by* names the unit test (`test/unit/…`) or smoke script (`npm run smoke:…`)
that already checks it, or "—".

## Run sheet

Copy this block into the run's issue comment.

```
Build:        web <commit> / Steam BuildID <n> / branch <dev-private|default>
Date:         YYYY-MM-DD
Tester:
Devices:      (PC + GPU, phones, TV, controllers by model and USB/BT)
Automated:    npm test ✅  typecheck ✅  smokes ✅ (list any skipped)
Failed IDs:
Not run IDs:  (and why)
```

## Test matrix

Run the whole script on the **primary** column. Run the sections marked in each
other column.

| Platform | Primary | Sections |
|---|---|---|
| Steam build, Windows (Electron) | ✅ | all |
| Desktop Chrome (web build) | ✅ | 1–9, 12 |
| iOS Safari (phone) | | 1, 2, 4 (motion, touch), 7, 11 |
| Android Chrome (phone) | | 1, 2, 4 (motion, touch), 7, 11 |
| Google TV / Android TV | | 1, 4 (gamepad), 7, 11 |
| Demo edition (`?demo=1` / demo branch) | | 10 |

Controllers to keep on the bench: keyboard, Xbox (USB), DualSense (USB **and** BT),
DualShock 4, Switch Pro, Steam Controller 2026 via Puck (two bodies), GameSir
Super Nova, a phone for Phone as controller.

---

## 0. Preflight (automated gate)

Run all of these first. A failure here stops the run.

| ID | Check | Tag | Covered by |
|---|---|---|---|
| PF-01 | Unit tests pass | A | `npm test` (CI runs this on every PR and deploy) |
| PF-02 | Typecheck clean | A | `npm run typecheck` |
| PF-03 | Game loads, no console errors at the lobby | A | `npm run smoke`, `npm run audit:first30` |
| PF-04 | Boot failure shows a readable message, not a blank screen | A | `smoke:boot` |
| PF-05 | All smokes pass | A | `npm run smoke:all` (list in `scripts/run-smokes.mjs`); CI: `smokes.yml` |
| PF-06 | UI and controller-core vendored copies match the lab | A | `check:ui`, `check:controller-core` |
| PF-07 | Steam upload log says `Successfully finished AppID 4510250 build` | A | build-windows.yml |

CI: `pr-preview.yml` runs PF-01, PF-06 (UI) and the lobby smokes on every PR.
`smokes.yml` runs every smoke in parallel groups by hand only
(`gh workflow run smokes.yml --ref main`); locally, `npm run smoke:all`.

## 1. Boot and lobby

| ID | Check | Tag | Covered by |
|---|---|---|---|
| BL-01 | Cold start to mode select in under 10 s on the Steam build | M | — |
| BL-02 | Mode select shows SOLO and TOGETHER (VERSUS is on the TOGETHER step); SOLO lists the levels and the Slingshot card | A | `smoke`, `smoke:edition` |
| BL-03 | Build badge: none on a local build; "PR #n · sha" on a preview; a newer deploy offers a reload | A | `smoke:options` |
| BL-04 | Back button and B / Esc go back one step on every lobby step; root has no back | A | `smoke:flows` |
| BL-05 | First-time SOLO lands in the tutorial with SKIP; returning player goes to levels | A | `smoke:tutorial` |
| BL-06 | Level cards show best time and medal for the chosen difficulty | A | `smoke:records` |
| BL-07 | Difficulty selector: Chill / Adventurous / Daredevil change the card text and bests | A | `smoke:records` |
| BL-08 | Options opens and closes from lobby with mouse, pad and Esc | A | `smoke:flows` |
| BL-09 | Pad focus starts on a visible control on every lobby step | A | `smoke:flows` |
| BL-10 | Every lobby step at 390×844, 844×390, 1920×1080 and 4K: every control reachable, none overlapping | A | `smoke:lobby-layout` |
| BL-11 | Sign-in (web) and profile toggle work; signed-out play still works | M | — |
| BL-12 | Quit (#172): the desktop app's mode step has a Quit pill next to Help; the pad reaches it, A opens "Quit Tandemonium?" with QUIT focused, B / Esc / CANCEL close it, QUIT asks Electron to quit once; the web build and phones have no Quit | A | `smoke:flows` (QT-01…07) |
| BL-13 | Modal shell (#459): Help (a kit sheet) opens from the pad's View button, the Help pill and the footer © (at its attributions); B and Esc close it with focus restored and without stepping the lobby back; the Garage closes the same way | A | `smoke:flows` |

## 2. Solo rides

| ID | Check | Tag | Covered by |
|---|---|---|---|
| SR-01 | Tutorial: runway, phase 1 (collect) and phase 2 (collect + dodge) prompts advance; all presents and pylons count; the end screen shows the tally, saves the calibration, the feel slider sets the feel; NEXT offered | A | `smoke:solo-extras` |
| SR-01h | Lean-steering onto the tutorial presents feels learnable | M | — |
| SR-01i | Tutorial: the 3D "TUTORIAL START" board beside the start and the "TUTORIAL END" board past the finish (end-card style, bunting flaps, lettering glints as you pass); no "Your Home" video and no box house on the tutorial; Grandma's unchanged (#503) | A | `smoke:tutorial-board`, `test/unit/tutorial-board` |
| SR-01j | Tutorial: one checkered strip at the finish — the gold phase gate stands at 80 m only, nothing past the 150 m finish line; Grandma's has one finish strip (#543) | A | `smoke:tutorial-board`, `test/unit/race-config` |
| SR-02 | Tutorial: you cannot fall | A | `test/unit/crash-policy` |
| SR-03 | Grandma's: clock is held until the first pedal taps, then runs | A | `smoke:ride` |
| SR-04 | Grandma's: ride to the finish; victory overlay shows time, medal, coins | A | `smoke:economy`, `smoke:achievements` |
| SR-05 | Crash: two crashes in a segment go straight back to riding; the third offers help | A | `smoke:crash` |
| SR-05b | Crash PiP (#559): through a balance and an obstacle crash, on the goose tandem and on Solo Flight, the selfie-cam corner holds its pre-impact picture (never drawn from inside a thrown goose, a flying part or the frame) and is live again, ahead of the bike, after the remount | A | `smoke:pip-crash` |
| SR-05b | Crash: the bike falls once from the lean it crashed at — never pops upright and falls again (#483; Physics FX off shows it) | A | `test/unit/crash-tumble`, `node scripts/reel/crash-probe.mjs --fx off` (manual, GPU) |
| SR-05c | Crash (Physics FX on): both geese are thrown as rag dolls, hats fly, the view slows for a moment with the clock held, then the riders are back in their seats at the checkpoint (#484) | A | `smoke:physics` (crash scene), `test/unit/crash-ragdoll`, `node scripts/reel/crash-probe.mjs` (manual, GPU) |
| SR-05d | SR-05c looks right and is funny: no geese through the floor, no jitter, versus slows only the crashing half | M | `node scripts/reel/crash-review.mjs` (review video) |
| SR-05e | Rag dolls have weight and are not rubbery (#507): no bounce, limbs settle instead of flailing, knees/elbows never fold the wrong way, the neck stays the loose one | A | `npm run sim:ragdoll` (Node, Rapier; `--scene` compares with main), `test/unit/crash-ragdoll` |
| SR-05e | Crash (Physics FX on, goose tandem): the bike comes apart (wheels roll off, bars and saddles fly), nothing sinks, and it is whole again at the checkpoint (#484) | A | `smoke:physics` (bike apart), `test/unit/crash-bike-apart` |
| SR-05f | Versus: a part from one team's crash that reaches the other team wobbles it (once), never crashes it outright; never in online modes (#484) | A | `smoke:physics` (versus hit), `test/unit/crash-bike-apart`, `node scripts/reel/crash-review.mjs versus` (manual, GPU) |
| SR-06 | Helping hand: repeated failure on a checkpoint makes it visibly easier | A | `smoke:helping-hand` |
| SR-07 | Disruptions warn before they act and leave Chill alone | A | `smoke:disruptions` |
| SR-08 | Geese and obstacles appear, collide and react | M | `smoke:geese` (riders only) |
| SR-09 | Game-over buttons: CHECKPOINT RESTART, END RIDE, SAVE CLIP (only while recording) do what they say; no GARAGE outside Slingshot | A | `smoke:flows`, `smoke:economy` |
| SR-09h | SAVE CLIP opens the clip preview after a recorded ride | M | — |
| SR-09i | iPhone: SHARE in the clip preview offers FULL CLIP (20 s) and SHORT CLIP (10 s, FOR MESSAGES); the short one is cut from the same buffer on a keyframe; after the sheet closes a "Save Video, then send it from Photos" hint shows once; pad B steps back out of the choice; desktop unchanged (#408) | A | `smoke:clip-share` |
| SR-10 | Victory buttons: NEXT LEVEL, PLAY AGAIN, END RIDE | A | `smoke:flows` |
| SR-11 | Daily Ride: same road for two players on the same day; difficulty locked | A | `smoke:daily` |
| SR-12 | Daily Ride (#641): no chooser; every ride counts, best kept; help keeps a ride off the board; share strip has the first try and no road spoilers | A | `smoke:daily-best` |
| SR-13 | Expired `?daily=` link lands on today | A | `smoke:daily` |
| SR-14 | Slingshot: garage → buy upgrade → aim → launch → tally | A | `smoke:slingshot` |
| SR-15 | Slingshot aim on phone (portrait and landscape, real touch) | A | `smoke:slingshot-aim` |
| SR-16 | Slingshot ramps and big air feel right | M | — |
| SR-16a | Slingshot pot of gold (#546): from stage 2 a pot of gold sits in its own lane under a half-size POT OF GOLD board; riding through it collects it ("POT OF GOLD! +N" toast), the run goes on, the board over the lane never ends it; the results pay a flat "Pot of gold" row with no ×2; once cashed on a stage (once a day on the Daily Launch) the pot is gone and the board stays | A | `smoke:slingshot`, unit `slingshot`, `tutorial-board` |
| SR-16b | The pot of gold reads as a pot of gold from the chase camera at launch speed, and steering into its lane feels like the skill | M | — |
| SR-17 | Tourist: hidden without Maps key; two addresses plan a route; arrival result shares | A | `smoke:tourist` |
| SR-18 | Tourist on real Google 3D tiles: loads, rides, no holes in the road | M | — |
| SR-19 | Achievements unlock during a ride and appear in the list | A | `smoke:achievements` |
| SR-20 | Tandem Tokens: one wallet across modes; a token on the road is collected on contact (HUD, sparkles, no boost); payout on game-over and victory | A | `smoke:economy` |
| SR-21 | Options → goose outfit and colourway apply to the geese on the bike, chosen in the lobby or live mid-ride; "own colours" restores; saved for the next ride | A | `smoke:solo-extras` |
| SR-22 | (PB ghost removed in #400) old saved ghost tracks are dropped, times kept | A | `test/unit/records` |
| SR-23 | 10-minute ride: no fps decay, no memory climb | M | `probe-memory.mjs` (manual run) |
| SR-24 | Grandma's and Daily Ride finish: Grandma waves at the roadside on the final approach; outhouse, woodpile and a Timber pine by the house (#475) | A | `smoke:grandma`, `test/unit/grandma-finish` |
| SR-24h | SR-24 looks right: scale, placement, wave reads from the chase camera, no frame drop on Low | M | — |
| SR-25 | 3D present, death cone and Grandma's house (no video billboards); presents still collect, cones still crash and get knocked flying; after the finish the ride's presents fly into a pile beside Grandma (#478) | A | `smoke:props`, `test/unit/props-3d`, `test/unit/present-stack` |
| SR-25h | SR-25 looks right: presents and cones read from the chase camera, the pile lands neatly and is seen during the finish swing, no frame drop on Low / phone / Quest | M | `scripts/review-props.mjs`, `scripts/probe-props.mjs` |
| SR-26 | Bike × geese fit (#505): hips HIP_UP over the socket, feet on the pedals through a crank turn, hands at the grips, body on the saddle, bike's rear end clear of the tyre, for every outfit and Show Solo; measured on the in-game assembly | A | `smoke:fit` (KNOWN BUG lines while the assets are being fixed), `test/unit/fit-rules` |
| SR-26h | SR-26 looks right in the fit viewer (`npm run fit-viewer`: orbit, snap views, close-ups, X-ray, section plane, markers, nudges) | M | `tools/fit-viewer`, screenshots in `renders/fit/` |
| SR-27 | Every end screen (game over, victory, tutorial complete, demo end, partner left, versus results) is the result-screen shell: a headline kit sheet, one action row in the shared order, the primary first and focused (#459) | A | `smoke:flows`, `smoke:versus`, `smoke:solo-extras`, `smoke:tutorial`, `smoke:layout` (fits at phone, desktop, TV; screenshots) |
| SR-28 | First-time SOLO shows the tutorial intro before the countdown: START begins the tutorial (SKIP TUTORIAL on screen, Y / △ on a pad), SKIP / B / Esc skip to the level list (#459) | A | `smoke:tutorial`, `smoke:solo-extras` |
| SR-29 | Pause menu (#459): Start / Esc / the quick menu's PAUSE mid-ride opens it and the ride (physics + race clock) stops; B / Start / Esc / RESUME continue; SETTINGS opens Options over it and B returns to the menu; View opens Help over it and B returns; CHECKPOINT RESTART rides again from the last checkpoint; END RIDE returns to the lobby; in versus P1's Start freezes both teams | A | `smoke:flows`, `smoke:versus`, `test/unit/race-manager` |
| SR-30 | Reward bikes (#611): Solo Flight (Penny-Farthing, player bots) then Time Warp close the chooser. Solo Flight: a locked silhouette with "n of N solo achievements"; earned = in colour and the pick (it rides: SR-31). Time Warp: locked it is a dark silhouette with "n of N" over it (N = non-calendar achievements less 5) and the ride stays on the default bike; unlocked it shows in colour with its clock and flames running and is the pick; a solo ride loads `time_warp_tandem.glb` with both geese seated, the TimeWarpFX loop playing and the tandem's size; Show Riders off rides the plain frame; a paint preset rides the goose tandem again | A | `smoke:time-warp`, `test/unit/special-bikes` |
| SR-30h | SR-30 looks right: the silhouette reads as "something to earn", the flames are blue with orange pops now and then, the clock spins fast, the geese sit as on the tandem | M | — |
| SR-31 | Solo Flight with a player bot (#644): earned (any 80 of the 81 solo achievements), the couch room and VERSUS BOTS offer Bolt, Rivet and Sprocket on the back seat (mouse, touch, or pad; saved per device), and a SOLO ride has an empty back seat. A ride with a bot loads `solo_flight_tandem.glb` at the tandem's size with the player's goose up front and the picked bot (a robot goose in its own colour) on the back; both pedal with `Pedal_PF` (the bot backwards), the bot never leans and Show Solo never hides it; the sync row shows the bot's sync (the player's own steady pedalling). The finish credits `bot:<name>` as the partner: The Two of Us, Social Goose after all three, each bot's rides and metres on this device (Regulars, 5K Together), Team Player at the finish only; it pays Tandem Tokens like any ride and posts no Daily board time. Co-op modes with Solo Flight picked ride the goose tandem, no bot | A | `smoke:solo-flight`, `test/unit/player-bots` |
| SR-31h | SR-31 looks right: the three bots read apart at a glance, the geese sit on the saddles with their feet on the hub pedals, the selfie cam frames the captain | M | — |
| SR-32 | VERSUS BOTS (Pete, 2026-11-21): the real couch race in split screen. Pick your back seat (Bolt, Rivet, Sprocket, Nobody) and Easy, Medium or Hard. The other two bots ride their own Solo Flight with real physics, dodging pylons, crashing and remounting, and finish near the tier's medal time (bronze, silver, gold). Any tier's win earns the versus achievements; Easy wins do not count toward House Champion. A back-seat bot counts as your co-op partner. `npm run smoke:bot-race` | A | — |
| SR-32h | SR-32 looks right: both halves read at a glance, the bots ride like riders, and each selfie cam frames its own geese | M | — |

## 3. Ride feel (manual only)

These need a person. Score each 1–5 and write one line.

| ID | Check | Tag |
|---|---|---|
| RF-01 | Pedal rhythm: alternating taps feel like pedaling, not button mashing | M |
| RF-02 | Lean: the bike follows your lean without lag or overshoot | M |
| RF-03 | Wobble warning (Adventurous): you can feel a crash coming | M |
| RF-04 | Camera: chase camera never clips the riders or ground | M |
| RF-05 | Haptics on each pad: pedal beat, crash, checkpoint | M |
| RF-06 | Audio: music, pedal, crash, honk levels balanced; music toggle works | M |
| RF-07 | Goose riders lean and pedal in step with the bike | M |

## 4. Single-controller input

One player, one device. Run each device through the lobby and one Grandma's ride.

| ID | Check | Tag | Covered by |
|---|---|---|---|
| IN-01 | Keyboard: ←/→ pedal, A/D lean; Tab/Enter move and pick in the lobby, Esc backs out (arrows are pedals, not menu keys) | A | `smoke:input` |
| IN-02 | Touch (phone): the on-screen pedal bar pedals (one half per pedal; lifting releases). Phone steering is tilt (IN-03/04) | A | `smoke:input` |
| IN-03 | Phone motion, iOS: permission prompt, calibration, lean by tilt | M | `test/unit/tilt-calibration` |
| IN-04 | Phone motion, Android: same as IN-03 | M | — |
| IN-05 | Xbox pad: triggers and bumpers pedal, left stick leans, D-pad moves menu focus, A picks, B backs | A | `smoke:input` |
| IN-06 | DualSense USB: seat binds the HID device, buttons parse, gyro live, PlayStation prompts | A | `smoke:webhid` |
| IN-06h | IN-06 on a real DualSense: gyro lean feels right | M | — |
| IN-07 | DualSense BT: same as IN-06, including the grant toggle | M | lab `playstation-bt-handshake` |
| IN-08 | DualShock 4 (BT): BT detected, feature read sent, reports parse, gyro live | A | `smoke:webhid` |
| IN-09 | Switch Pro: Switch glyphs on prompts (no A/B swap under Chrome's standard mapping) | A | `smoke:local-coop`, `test/unit/controller-labels` |
| IN-10 | Steam Controller via Puck: lizard-mode handshake, seats on A, "Steam Controller 2026 (via Puck)", Steam glyphs, gyro live | A | `smoke:webhid` |
| IN-10h | IN-10 on a real Puck + controller | M | — |
| IN-11 | GameSir Super Nova: IMU layout, gyro live (WebHID can't tell it from a DS4 v2, so it's named "Sony DualShock 4 v2") | A | `smoke:webhid` |
| IN-11h | IN-11 on a real Super Nova | M | — |
| IN-12 | (retired with the Steam snapshot stack, #581: a Steam-captured pad is Steam's virtual XInput pad — IN-19) | — | — |
| IN-13 | (retired: the DualSense Input Source option is gone — the DualSense stays on WebHID) | — | — |
| IN-14 | Options → gyro Euler / Gravity changes lean feel | M | `test/unit/tuning-save-gyro` |
| IN-15 | Recenter from the quick menu mid-ride (tilt steering): the held tilt becomes the new centre; the ride carries on | A | `smoke:input` |
| IN-16 | Button prompts follow P1's pad (Xbox / PlayStation / Switch / Steam): lobby glyphs, coach card, stopped-bike hint | A | `smoke:input`, `test/unit/controller-labels` |
| IN-17 | Unplug the only pad mid-ride: "Your controller disconnected" pause; replug resumes | A | `smoke:disconnect` |
| IN-18 | IN-17 on real hardware, USB and BT | M | — |
| IN-19 | Two Steam Controllers under Steam Input: tilting the one on the desk doesn't take Player 1; the one you press is P1 and its D-pad moves the menus | A | `smoke:steam-input`, lab `manager-claim-button-only`, lab `units-acceptance` |
| IN-19h | IN-19 in the real Steam client with two Steam Controllers on one Puck | M | — |
| IN-21 | #499: Stick steering Off doesn't zero a Steam-only Steam Controller's lean (Steam routes its gyro onto the left stick); it still zeroes a real Xbox pad's stick | A | `smoke:steam-input` |
| IN-22 | A DualSense Steam Input holds (Steam slot type 13, only a virtual XInput pad): the "Steam Input has your controller" sheet at the main menu before any press, OPEN STEAM SETTINGS opens Steam's controller settings, Player 1's controller reads "DualSense (Steam Input)" with PlayStation prompts, and its Gyro steering row says Steam Input has it | A | `smoke:steam-input`, lab `steam-input` |
| IN-22h | IN-22 on the Steam build: with PlayStation Steam Input enabled for the game, a DualSense brings the sheet; OPEN STEAM SETTINGS lands on the game's controller settings; with "Use Steam Input Translation" turned off it is "Sony DualSense" with gyro on | M | — |
| IN-21h | IN-21 on the Steam build: a Steam Controller with WebHID not granted, Stick steering Off, tilt steers | M | — |
| IN-20 | #522 motion gain per difficulty (Chill/tutorial 0.3, Adventurous 0.6, Daredevil 1.0) on phone tilt AND controller gyro: the same roll steers the same; on Chill a 10° gyro roll asks for under 0.1 lean; gyro "degrees for a full lean" never adapts under 35° | A | `test/unit/motion-gain` |
| IN-20h | IN-20 by hand: Chill feels as calm on a Steam Controller / DualSense as on a phone; Daredevil turns sharply on both | M | — |

## 5. Multi-controller (local co-op and versus)

The main automation target. Every **M→A** row here can run against fake pads; the
real-hardware rows stay manual.

### Local co-op (TOGETHER → this device)

| ID | Check | Tag | Covered by |
|---|---|---|---|
| MC-01 | One pad + keyboard: the pad is always P1 (captain); the keyboard joins as Player 2 in the stoker seat | A | `smoke:local-coop` |
| MC-02 | Two pads: the boot pad is P1; the second pad's first press seats P2; a second press doesn't reseat | A | `smoke:local-coop` |
| MC-04 | P2 joins on keyboard while P1 has a pad; the keyboard pedals only P2 | A | `smoke:local-coop` |
| MC-05 | Each seat's pedals and lean drive only that rider | A | `smoke:local-coop` |
| MC-06 | Captain and stoker geese lean independently by their own input | M | — |
| MC-07 | Unplug P2 mid-ride: pause, 20 s countdown, "Ride on alone" works | A | `smoke:disconnect` |
| MC-08 | Unplug P1 mid-ride: with Player 2 on a pad or a phone controller, the host prompt at 10 s is the take-over (lab #196: no separate "Player 2: take over"); Player 2's A / ✕ (a phone: Become host) plays as Player 1 and the ride ends to the lobby. Player 2 on the keyboard: "Player 2: take over" after 20 s; P2 now rides. After DONE closes the prompt, that drop offers no take-over (reconnect, or Return to Lobby) | A | `smoke:disconnect` |
| MC-09 | Replug within 20 s: ride resumes, same seats | A | `smoke:disconnect` |
| MC-10 | MC-07 to MC-09 with real pads, USB and BT | M | — |
| MC-11 | Two identical pads (two DualSense): each keeps its own seat after one drops and reconnects | A | `smoke:webhid` |
| MC-12 | Two Steam Controller bodies on one Puck: two seats, no cross-wiring; the idle interface takes no seat | A | `smoke:webhid` |
| MC-12h | MC-12 on a real Puck with two controllers | M | — |
| MC-13 | Mixed families (DualSense + Switch Pro): each seat's prompts use its own glyphs | A | `smoke:local-coop` |
| MC-14 | Menu focus: the host's pad (lab #196: the first player to join, nearly always P1) moves focus one step per press; no double moves. P2's pad does not drive menus unless P2 is the host (decided 2026-10-25; lab #196). The keyboard and mouse drive them too | A | `smoke:local-coop`, `smoke:host` |
| MC-14b | Host (lab #196, controller-core 0.16): the first player to join is the host, and only the host's controller drives the lobby, pause, game-over/victory, settings, the Players sheet, the overlays, the Dressing Room's Buzz strip (each player still dresses with their own pad), the pad glyphs, the clip button (Y) and the room's activity ping. The host's controller (a DualSense, a Steam Controller, a phone) Unavailable 10 s (`HOST_PROMPT_AFTER_UNAVAILABLE_MS`): the host prompt, not at 9 s, but only while another controller that could take the role is connected (a pad, bound or free, or a phone controller). Solo with no other controller: no prompt (the disconnect pause alone); a second pad connecting later brings it (owner). Its controller coming back ends it. Owner: taking the role is explicit: only the confirm button (A; ✕ on PlayStation) on another controller, or Become host on a phone controller; pedals, bumpers, sticks, the d-pad and other buttons never take it, and while any prompt shows a free controller joins only with its confirm button (other presses: no join, no seat; outside a prompt joining is unchanged). A co-op ride with Player 2 on a controller or a phone controller has ONE take-over path: the host prompt (a phone Player 2: "Player 2: tap Become host on your phone to play as Player 1"). After DONE that drop offers no take-over. The disconnect pause offers no separate "Player 2: take over" and says "In Ns, Player 2 can press A to play as Player 1 (the ride ends and you go back to the lobby)", then "Player 2: press A to play as Player 1. The ride ends and you go back to the lobby."; the card says the same (Player 2's glyph; a spare controller rides on as Player 1). Player 2 on the keyboard keeps the 20 s take-over button. The words name the glyph of the controllers here and say what happens ("play as Player 1", or "lead the game" when Player 1 is someone else's; in a Versus race a spare controller plays as Player 1 and a rider leads from its bike). The taker moves into Player 1 (MC-15c rules: P2's seat empties, a co-op ride ends to the lobby, Versus riders mid-race keep their bikes, a free controller moves into P1 and rides on). A refused move leaves the host as it was and the prompt up. On "unavailable" DONE has the focus; DONE, Escape and a pad's B / Start close it; it comes back only after the host's controller returns and is lost again. The host leaving while another player stays: the "left" prompt at once, with no DONE (Escape and B don't close it): only someone taking the host (a free pad's A / ✕ joins and takes it; its bumper or trigger does nothing), or the game joining a player itself, ends it. A Steam Controller switched off in the lobby with another player here keeps its slot: the "unavailable" prompt at 10 s, never "left". Steam's XInput twin unbound by core is not the host leaving (SC-05). Mid-ride the card sits under the disconnect pause; both read at TV and phone size, and only the card shows a focus (no focus ring on the pause under it). On the Versus screen (which binds no slot on a press) a free pad's confirm during the prompt still joins, takes the host and Player 1, leaving no player without a controller behind; with all four places seated it moves straight into Player 1; its other buttons do nothing. A Versus team switch keeps the host. Online rooms: only the local host on each screen; HOST INSTEAD unchanged | A | `smoke:host`, `smoke:seat-churn`, `test/unit/host` |
| MC-15 | With a pad on Player 1, the first page's "Phone as controller" shows the join QR (no Player 1 phone controller on it): a phone that scans it joins as the next player (Phone 2, an Available controller that takes a seat on the co-op or versus screen) and never drives Player 1 (#908). With nobody on Player 1 it is Player 1's phone controller: seat 1 of the same pad room the other phones join (#562), no Play choice (controller only). A phone as Player 2 on the co-op screen: MC-16 | A | `smoke:phone-coop`, `smoke:phone-pad` |
| MC-16 | Co-op with a phone as Player 2 (#562, #563): the host step shows one "Scan to join" QR (no online room QR, no room opened yet, a code button instead). Two phones scan the SAME QR, pick Control the TV (the bigger button) and get seats 2 and 3 of one pad room while the QR stays put; each says "watch the TV". OK seats a phone as Player 2; the QR then goes and the unused seat closes. It pedals and steers Player 2 only, and a drop pauses and shows its own seat's code | A | `smoke:phone-multi`, `test/unit/phone-entry` |
| MC-17 | Versus with two phones (#562): the panel's QR is controller only (no question on the phone). Two phones scan the same QR and join; OK takes a seat (own player numbers), D-pad switches team, BACK leaves and OK rejoins, each pedals its own seat in the race | A | `smoke:phone-multi` |
| MC-18 | Play on this phone (#563): a phone on the host step's QR picks Play; only then the TV opens the RIDE TOGETHER room (its code shows, to type elsewhere too) and the phone lands on the game's join link with that code; its phone seat goes back on offer | A | `smoke:phone-multi`, `test/unit/phone-pad` |
| MC-18b | Play when the room can't open: the phone says so and offers Control the TV, which then makes it a controller | A | `smoke:phone-multi` |
| MC-18h | MC-16 to MC-18 with real phones (iOS Safari + Android Chrome) on a TV: two people scan at once, one picks Play and joins as the online partner | M | — |
| MC-19 | One pad room, several seats (#562): free join seats share one QR secret; a phone taking a seat moves that seat to its own secret at once (the next scan lands on the next seat); frames, drops and reconnects are per seat; a closed seat is locked; open-room is answered only for a join seat whose phone is here, while the game allows it | A | `test/unit/phone-pad` |
| MC-15c | Player 1's phone away 10 s (#909, `PHONE_ONE_PROMPT_MS`; lab #196: the lab's host prompt when Player 1 is the host, for a pad too, MC-14b): before that nothing changes (slot kept, a press binds P2; mid-ride the disconnect pause and the phone's QR). Then the same panel says "Player 1’s phone controller disconnected. Connect the phone again (scan the code), or press A on another controller to play as Player 1." (the confirm glyph of the controllers here; "or tap Become host on a phone controller" while one is here) with the phone's QR, in the lobby and mid-ride, TV and phone size. The phone coming back ends it and keeps Player 1. Any controller's confirm press (A / ✕; lab #196: nothing else) takes Player 1 (a fresh one, including the press that wakes it on the mode screen or the host step, or Player 2's, seated or riding): the phone's slot is unbound, the phone is let go, P2's seat empties; the panel closes once the press is let go (no menu action). Meanwhile the host step and the Versus screen seat nobody. In a co-op ride, Player 2 moving up ends the ride to the lobby (as END RIDE). A Versus race keeps its riders (a rider's press does not move it up). Escape and a pad's B / Start close it like DONE (lab #196). DONE ends it at any time: the phone is not let go, P1 stays kept for it, a later press does not take Player 1, and the prompt comes back only after the phone connects and drops again. DONE in the first 10 s cancels the coming prompt (none pops up later, nor over the pause menu); so do Escape, B/Start and a click outside the panel. Reopened, the panel shows the plain drop message. Right after Disconnect, while another controller that could take the host is here, the "PLAYER 1 LEFT" prompt shows at once (a fresh code; no DONE, Escape doesn't close it) and that controller's A moves it up. A phone controller's Become host (MC-15d) | A | `smoke:phone-coop` |
| MC-15d | Lab #196 (owner): a phone controller's Become host. Player 1's phone away 10 s while a second phone is joined (in no place): its page shows BECOME HOST while the prompt is up (not before). The tap makes it the host and Player 1 (Player 1's old phone is let go), the button goes, and it pedals Player 1. If it then drops and a pad's A takes Player 1, it gives Player 1 back: when it returns it is a free phone (its own name, a join candidate) and does not pedal Player 1. Phone and TV the same. An additive pad message (`host-offer` / `become-host`); an older phone page ignores it | A | `smoke:phone-coop` |
| MC-15e | Lab #196: a co-op ride with a pad as Player 1 and a phone as Player 2. Player 1's pad gone 10 s: the phone shows Become host; the pause and the card say "Player 2: tap Become host on your phone …" (no separate take-over button). The tap ends the ride to the lobby exactly as a pad Player 2's confirm does: the phone is Player 1 and the host and pedals Player 1, Player 2's seat is empty | A | `smoke:phone-coop` |
| MC-15f | Lab #196: a Versus race with a phone riding. The host's pad gone 10 s: the riding phone shows Become host; its tap makes it the host from its own place and bike (not moved into Player 1; P1 stays kept for its pad) and the race rides on. While Become host shows, that phone's Pause / Recenter are hidden | A | `smoke:phone-coop` |
| MC-15b | A phone on Player 1 keeps Player 1 (#908): its phone controller holds place P1, so a pad's press binds the next place (P2, a player on the co-op host step, a joiner in Versus) and never takes or shares Player 1; Player 1 is driven by the phone alone and the press does not act on its menu. A phone that drops keeps its place until it returns (a press meanwhile still goes to P2) | A | `smoke:phone-coop`, `test/unit/phone-controller-slot` |
| MC-21 | Seat churn (TV playtest 2026-11-06): with the controller overlay on, Player 2 stands up (B) and sits down (A) 20 times; the game never loses its WebGL context nor reloads, live WebGL contexts stay flat, and one B stands them up for good | A | `smoke:seat-churn` |
| MC-21h | MC-21 on the TV under Steam with two Steam Controllers + a DualSense: hammer B/A on the second Steam Controller for a minute; no reload, one B always stands up. Afterwards `%USERPROFILE%\tandemonium-diag.log` shows each seat/leave and no `[window] page loaded (#2, a RELOAD)` | M | — |

### Versus (split screen)

| ID | Check | Tag | Covered by |
|---|---|---|---|
| VS-01 | Team setup: seats fill in join order; teams alternate and balance; a fifth pad is refused | A | `smoke:versus` |
| VS-01b | Versus teams are the lab's (lab #176): two teams of up to two while the versus step and the race are open; every rider is a lab player on team 1 (blue) or team 2 (red) in player-number order; a team switch moves the lab player; back in the lobby the lab is one team of up to two and no controller lost its slot | A | `smoke:versus` |
| VS-01c | Back from a versus race with no controller in place P1 (Player 1 on the keyboard) and two joiners' controllers bound: the one team keeps a place, so a press on a free controller is Player 1's in place P1, the forced bind of place P1 works, and the joiner kept on the team is the controller offered as the local second player; nobody lost a slot | A | `smoke:versus`, `test/unit/controller-places` |
| VS-02 | 1v1, 1v2, 2v2 all start and render two half-width views | A | `smoke:versus` |
| VS-03 | Keyboard join seats one keyboard player | A | `smoke:versus` |
| VS-03b | P1 is a keyboard placeholder; the first pad takes P1 (#467) | A | `smoke:versus`, `smoke:local-coop` |
| VS-04 | Each seat shows its own controller name and glyph | A | `smoke:versus` |
| VS-05 | Versus bot fills an empty seat | A | `test/unit/versus-bot` |
| VS-06 | Race finishes; results show the winning team; LOBBY returns | A | `smoke:versus` (finish fast-forwarded) |
| VS-07 | Pad unplug in versus freezes both teams with versus's own notice (no co-op 20 s take-over); replug resumes | A | `smoke:versus` |
| VS-09 | Versus: the two teams' geese wear different outfits, each in its team's colourway (blue / red) (#538); the lobby bike keeps its saved colours after | A | `smoke:versus` |
| VS-08 | 2v2 at 1080p holds frame rate on the target PC | M | — |

### Players (#646, replaces Controls)

| ID | Check | Tag | Covered by |
|---|---|---|---|
| PL-01 | The bar's Players pill opens Players: one row per seat on this screen, each with its controller (model, light, Buzz) and that controller's Stick / Gyro / Button prompts; Use your phone instead below | A | `smoke:players` |
| PL-02 | Steering feel on P2's row changes only P2's controller (P1's and TUNE keep theirs); P2's balance controller rides with it; old screen-wide settings migrate as every pad's start | A | `smoke:players`, `test/unit/controller-settings` |
| PL-03 | P2's Stick steering flips only P2's stick | A | `smoke:players` |
| PL-04 | P2 signs in from their row (QR + code), then Sign out: back to Guest | A | `smoke:players` |
| PL-05 | Web: a signed-in P1 can Sign out from Players | A | `smoke:players` |
| PL-06 | TV: P1's pad reaches every row's controls, A toggles, B closes | A | `smoke:players` |
| PL-07 | Versus: an unseated controller under Available controllers becomes Player 3 when selected | A | `smoke:players` |
| PL-08 | Steam build: P1 has no Sign out | A | `smoke:players` |
| PL-09 | On the TV with two real pads (one with a gyro): set P2's Steering feel to Responsive, ride, feel P2 steer quicker while P1 is unchanged; relaunch: each pad keeps its own | M | — |

## 6. Online co-op (TOGETHER → online)

Two devices on different networks for the M rows.

| ID | Check | Tag | Covered by |
|---|---|---|---|
| OC-01 | Captain hosts and gets a room code; the stoker joins with it; both connected over the real relay; the partner shows on the host step | A | `smoke:online` |
| OC-02 | Room step: both players shown, seat labels right, Start enabled for captain | A | `smoke:host-room` |
| OC-03 | No room camera or mic (removed 2026-11-20): nothing asks for one, with or without `?media=1`; an older build's camera message and media call are ignored | A | `smoke:no-media` |
| OC-04 | Ride stays in sync: stoker sees the captain's bike, no rubber-banding | M | `test/unit/remote-bike-state` |
| OC-05 | Stoker lookahead shows road past the captain view; Chill turns it off | A | `smoke:lookahead` |
| OC-06 | Sync sprint and emotes reach the other seat | A | `smoke:ping` |
| OC-07 | A short transport drop (< 2 s) mid-ride redials with no pause on either side | A | `smoke:online` |
| OC-07b | A raw relay socket close (server/network drop) is redialled at once, no pause on either side | A | `smoke:online` |
| OC-08 | Drop > 2 s: both pause with "lost connection"; reconnect resumes | A | `smoke:disconnect` (fake net) |
| OC-09 | Drop > 20 s: captain "Ride on alone", stoker "Take over the bike"; ride becomes solo | A | `smoke:disconnect` |
| OC-10 | OC-07 to OC-09 on two real devices (pull the network on one) | M | — |
| OC-11 | BACK TO ROOM after a ride returns both to level select on the same room, still connected; captain picks, stoker waits | A | `smoke:online` |
| OC-12 | Rejoin after closing the tab | M | — |
| OC-12b | Rejoin from JOIN A RIDE (#547): RIDE TOGETHER goes straight to Choose your seat (no Recent Rooms pop-up); JOIN A RIDE shows one Rejoin card per room from the last 5 minutes (newest first, code · partner · seat · age), pad focus starts on the newest, and a pick rejoins in the seat you had (back seat → connecting on JOIN A RIDE, front seat → host step); no recent rooms, no row; the row and the keypad fit 1080p and 720p above the bar | A | `smoke:rejoin` |
| OC-13 | Co-op tutorial: the stoker waits for the captain's countdown, both ride, it completes on both, both return to the room | A | `smoke:online` |
| OC-14 | Co-op Tourist: both see the same world | A | `smoke:tourist` |
| OC-15 | Steam build ↔ web build in the same room | M | `test/unit/room-edition` |

## 7. Phone as controller

| ID | Check | Tag | Covered by |
|---|---|---|---|
| PR-01 | QR shows from mode select; phone scans and connects | A / M | `smoke:phone-pad` / real phone |
| PR-02 | QR is single-use; a second phone gets refused and the game shows a takeover notice | A | `smoke:phone-pad`, `test/unit/phone-pad` |
| PR-03 | Phone menu pad drives lobby focus | A | `smoke:phone-pad` |
| PR-04 | Phone pedal and lean drive a ride | A | `smoke:phone-pad` |
| PR-05 | Phone drop mid-ride: lean eases to centre over ~300 ms (no snap); reconnect, and the phone drives again | A | `smoke:phone-pad` |
| PR-06 | With a pad, B / Start close the QR panel (the menu stays put); "Disconnect" (title "Disconnect phone") lets the phone go (game stops reading it, the phone is told) | A | `smoke:phone-coop` |
| PR-07 | Before the other side's hello each side uses the older behaviour (`phone-controller-hello {v}` / `hello {v}`); a page, game or link from before lab #188 fails safely (role refused, `/remote/` goes on to `/phone/`, "Link expired") | A | `smoke:phone-pad`, `test/unit/phone-pad` |
| PR-08 | Google TV: PR-01, PR-05, PR-06 (deferred from #454) | M | — |

## 8. Options and quality

| ID | Check | Tag | Covered by |
|---|---|---|---|
| OP-01 | High / Medium / Low boot correctly and switch live | A | `smoke:quality` |
| OP-02 | Auto steps down when slow and back up after steady 50+ fps (#466) | A | `test/unit/quality` |
| OP-03 | A learned tier expires after 3 days | A | `test/unit/quality` |
| OP-04 | FPS readout (live), perf readout, edge smoothing and render lines each apply | A | `smoke:options` |
| OP-05 | Riders on / off, outfits, colours apply without a reload | A | `smoke:options` |
| OP-06 | Physics FX on / off | A | `smoke:physics` |
| OP-07 | Display Testing overrides apply after the self-reload; Reset clears them | A | `smoke:options` |
| OP-08 | Settings survive a restart (web) and are in effect | A | `smoke:options` |
| OP-08h | OP-08 in the Steam build (Electron storage) | M | — |
| OP-09 | Visual check of each tier on the target PC and a weak laptop | M | — |

## 9. Steam build specifics

| ID | Check | Tag | Covered by |
|---|---|---|---|
| ST-01 | Launches from Steam on the dev-private branch | M | — |
| ST-02 | Launches with the network off; three.js and the Draco decoder load locally (#465) | M | `test/unit/local-vendors` |
| ST-03 | Steam overlay (Shift+Tab) opens over the game | M | — |
| ST-04 | Achievements unlock in the Steam client | M | `tandemonium:sync-steam-achievements` (definitions only) |
| ST-05 | Fullscreen / windowed toggle; window size is remembered | M | — |
| ST-06 | Steam Deck / Big Picture: pad-only navigation of every screen | M | — |
| ST-07 | Wishlist CTA opens the store page inside the Steam build | M | — |

## 10. Editions (demo vs full)

| ID | Check | Tag | Covered by |
|---|---|---|---|
| ED-01 | Demo shows Tutorial, Grandma's, Daily Ride, Slingshot; no Tourist; VERSUS and five bike colours shut (#641) | A | `smoke:edition` |
| ED-02 | Demo-gated items show a wishlist hint, not a dead lock | A | `smoke:edition`, `smoke:ctas` |
| ED-03 | Demo Daily Ride: shut until the Tutorial and Grandma's are done, then 3 rides a day, no 4th (#641) | A | `smoke:edition`, `smoke:daily-best` |
| ED-04 | Wishlist and invite buttons fit at 390 px | A | `smoke:ctas` |
| ED-05 | The real demo build on Steam matches ED-01 to ED-03 | M | — |
| ED-06 | Demo, from 35 achievements: "what's waiting" comes up once after a ride (six bikes turning, geese in their outfits), and SEE WHAT'S WAITING opens it again | A | `smoke:demo-waiting` |

## 11. Layout and readability

| ID | Check | Tag | Covered by |
|---|---|---|---|
| LY-01 | Every in-ride overlay at once: no overlap at desktop and phone sizes | A | `smoke:layout` |
| LY-02 | Disconnect overlay in each button set: on screen, in its box, no overlaps, rows aligned and centred | A | `smoke:lobby-layout` |
| LY-03 | TV at 3 m: all text readable, focus ring obvious | M | — |
| LY-04 | Phone portrait and landscape: HUD clear of notches and home bar | M | — |
| LY-05 | A non-gamer can start a ride without help (playtest protocol) | M | `docs/playtests/2026-11-protocol.md` |
| LY-06 | Level step with a pad: ↓ from Chill Ride → START RIDE; ↓ from the far-left / far-right card → the difficulty row, not the system bar (#517) | A | `smoke:tv-nav` |
| LY-07 | Slingshot card selects like a level; START RIDE opens its garage (#517) | A | `smoke:tv-nav` |
| LY-08b | TV music (#567): with autoplay needing activation, the first remote key starts the lobby music (first visit and returning); a phone-controller/pad click alone doesn't, and the Music pill shows it is waiting; a browser that refuses `<audio>` but allows Web Audio plays the music from the AudioContext | A | `smoke:tv-music` |
| LY-08 | Music pill with a pad: the volume picker is navigable, A picks, B closes (#517) | A | `smoke:tv-nav` |
| LY-09 | Settings with a pad: starts at the top, walks shown options only, stays on screen, right stick scrolls (#517). On a desktop/TV (#523): every text at least `--uf-size-sm`, options at least `--uf-size-md`, each choice one row (High \| Medium \| Low \| Auto), sections in two columns; → moves along a row, ↓ to the next row in the same column. Couch check: readable from across the room, lobby and in-ride pause | A | `smoke:tv-nav` |
| LY-10 | Leaderboard is the same sheet as Help (Close, B, Esc, scrim); category headings readable; Quit is the bar's last pill (#517) | A | `smoke:tv-nav` |
| LY-11 | First Grandma's finish at 1080p: every unlock shows; ← / → walk the result buttons (#517) | A | `smoke:tv-nav` |
| LY-12 | Steam build: Help's Profile line says Steam; the Profile pill shows the Steam avatar (#517) | M | — |
| LY-13 | Grandma's finish: Grandma walks round her house to the line, never through it (#517) | A | `smoke:grandma` |
| LY-14 | Desktop/TV bike chooser is 51.5vh tall, clear of the bar, and the whole bike stays in view as it turns (#521, #553) | A | `smoke:lobby-layout` |
| LY-15 | Players sheet (was Controls, #646) on TV: a focused setting row's green ring is whole, not clipped at the sides (#534) | A | `smoke:tv-nav` |
| LY-16 | Leaderboard on TV: a focused tab in the top row shows its whole green ring, not clipped by the sheet (#534) | A | `smoke:tv-nav` |
| LY-17 | Tutorial finish with a pad: ↑/↓ between the Steering Feel slider and the buttons, ←/→ along the buttons, ←/→ move the slider only while it is focused (#544) | A | `smoke:tv-nav` |
| TV-01 | TV (1080p): tutorial coaching — instruction line at `--uf-size-2xl`, phase dots, COLLECT marker, dodge arrow, crash/off-road notes at TV sizes (#541) | A | `smoke:tv-sizes` |
| TV-02 | TV (1080p): Steering feel's Stable / Responsive at `--uf-size-md` with a bigger track + thumb, on the tutorial finish and in each controller's row in Players (#542, #646) | A | `smoke:tv-sizes` |
| TV-03 | TV (1080p) first page: dimmed geese-from-behind art fills the stage, the right panel fades into it, the bike chooser sits low with its top level with RIDE TOGETHER, and its arrows read L1 / R1 (LB / RB …) at TV size with a pad (#553) | A | `smoke:tv-sizes` |
| TV-04 | A TV's built-in browser (Android TV / webOS / Tizen / Fire TV, no touch, 960×540) gets the TV lobby laid out 1920 wide, Phone as controller (Pair hidden: no WebHID on a TV), Auto at Low; on a first visit the boot veil says Press any button to start and a remote key lifts it; the perf readout's display line names the device; a phone is still a phone | A | `smoke:tv-sizes` |
| TV-04h | Same on a real TV browser: TV lobby, Phone as controller connects, no Pair link, Low tier, perf readout shows the TV model | M | — |
| LY-18 | Bike chooser by D-pad (TV layout): ← from RIDE TOGETHER / SOLO RIDE lands on ›, OK changes the bike, → returns; with only a phone controller the chooser shows ‹ › instead of L1 / R1 | A | `smoke:tv-nav` |

## 12. Data and backend

| ID | Check | Tag | Covered by |
|---|---|---|---|
| DB-01 | Dashboard SQL valid against the schema | A | `check:dashboard-sql` |
| DB-02 | A ride's analytics events (`ride_start`, `crash_recover`, `ride_takeover`, …) reach the dashboard | M | — |
| DB-03 | Daily Ride board keeps each player's best clean time of the day (needs DAILY_BOARD_ENABLED) | M | — |
| DB-04 | Pad relay rate limit refuses a scripted room flood (30/min per IP; refused requests never reach a room) | A | `test/unit/pad-relay-ratelimit` |

---

## Automation plan

The mocks, all in `scripts/lib/`:

| Mock | What it fakes | Used by |
|---|---|---|
| `smoke-harness.mjs` | Local server, three.js from node_modules, no network; Chrome with software WebGL | the new smokes |
| `fake-gamepads.mjs` | `navigator.getGamepads()` with real model id strings; plug, unplug, replug, press, stick | `disconnect`, `local-coop`, `versus`, `flows`, `webhid` |
| `fake-webhid.mjs` | `navigator.hid` replaying recorded reports (`scripts/fixtures/hid/`, copied from the controller lab) | `webhid` |
| `fake-steam.mjs` | The Electron preload's `steam`, `electronApp`, `tandemoniumSteam` globals | `steam-input` |
| Fake net | Two pages wired together in place of the room transport | `host-room`, `tourist`, `disconnect` |
| Pad relay | Real `worker/pad-relay.js` under `wrangler dev` (`phone-multi` also runs the RIDE TOGETHER relay, `worker/relay.js`) | `phone-pad`, `phone-multi` |

Run everything with `npm run smoke:all`, or some with
`node scripts/run-smokes.mjs local-coop versus`. CI runs the same runner.

**Known bugs** are printed as `KNOWN BUG` without failing the run, and print
`FIXED` once the game behaves; then turn them into normal checks. Open ones are
listed in #472.

What stays manual for good: ride feel (section 3), real Bluetooth and USB
pairing, phone sensors, the Steam client, Google TV, two real networks, frame
rate on real GPUs, and playtests with people.
