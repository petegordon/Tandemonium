# Steam Input — how Tandemonium uses it

The whole model in one page. `steam-input-design.md` is the history (the
hardware session that settled this); it is not the plan.

## The rule

**A controller Steam captures is just a gamepad the Gamepad API sees. Everything
else is WebHID.**

- **WebHID first.** Our drivers (`shared/drivers/`) open the pad over USB or
  Bluetooth, read buttons and the raw IMU, and run our own sensor fusion: our
  steering feel, our drift handling, our recenter (L3 / R3). This is the path
  for the DualSense, DualShock 4, Switch Pro and GameSir — and for the Steam
  Controller whenever Steam is not holding it.
- **Steam's virtual pad as the fallback.** When Steam *captures* a controller
  it takes the HID device exclusively (our driver can no longer open it) and
  re-emits it as a virtual Xbox 360 XInput pad. The game reads that pad through
  the ordinary Gamepad API. Its gyro, if any, is Steam's: the player's layout
  maps gyro onto the left stick, with Steam's processing and Steam's recenter.
  The game controls that feel only through the official layout.

Launching through Steam changes nothing by itself. Capture does, and capture is
decided by Steam's controller settings per type (PlayStation / Xbox / Switch /
generic support, plus the per-game override). The Steam Controller is always
captured under a Steam launch — it is the one pad with no choice.

## Emulation mode, on purpose

Steam runs a game in one of two modes, decided by whether an action manifest
(the IGA, `game_actions_<appid>.vdf`) is present:

| | API mode | **Emulation mode (ours)** |
|---|---|---|
| Action manifest shipped | yes | **no** |
| Captured pads reach the game as | Steamworks actions only | a virtual XInput pad |
| `getConnectedControllers()` | the captured pads | **`[]` all session** |
| Who maps the physical inputs | our per-type binding files | the player's layout |

**On trial in the demo (2026-12-30):** `steam/demo_input/` is an action manifest with **no actions**, only
the official Steam Controller layout, copied into the demo's depots by `build-demo.yml`. The "no manifest"
rule below was only ever checked with a manifest that declares actions. If the virtual pad goes away with
this one, take it out and publish the layout another way.

`forge.config.js` ships no `controller_config/` at all. Shipping the IGA would
switch Steam to API mode and take the virtual pad away, which is the path that
actually works on hardware. The old layout exports (`steam/controller_ps5.vdf`,
`steam/controller_neptune.vdf`) and IGAs stay in `steam/` as reference only.

What the game keeps from Steam Input (`electron/main.js`):

- `steam.input.init(true)` + `runFrame()` each tick, so that
- `getControllerForGamepadIndex(i)` / `getInputTypeForHandle` can say which
  physical controller sits behind each virtual XInput pad (#362). The renderer
  feeds that map (`window.steam.input.getXInputMap()`) to the ControllerManager
  each frame (`setSteamInputMap`). Since controller-core 0.7 (#607) core folds a
  virtual pad into the controller it echoes (one unit, one seat; the twin is
  never listed or seated), names a virtual pad by its real type in the
  controller overlay (`unit.steamSlot`), and tells the game when a seat's stick
  is a Steam-only Steam Controller's gyro (#499: Stick steering Off keeps it).
  See the lab's `docs/controller-units.md`.
- A heartbeat in `tandemonium-diag.log`: `[SteamInput diag] heartbeat: N
  captured pad(s)`. In emulation mode N is normally **0** even while virtual
  pads exist. Non-zero means Steam is treating the game as an API-mode game —
  look for a stray `game_actions_<appid>.vdf` in `<Steam>/controller_config/`.

Everything else that once read Steam Input (the per-frame snapshot, digital
actions, `getMotionData` fusion, the DualSense Input Source option, Steam join
candidates and handle pinning in the lobby) was deleted in #581.

## Steamworks settings (the part that is not code)

1. **Official layout.** Author a layout in Big Picture against the real Steam
   Controller with **Gyro Behavior = Gyro To Joystick Deflection** (left stick),
   and publish it as the game's official layout. This is what gives every Steam
   Controller player tilt steering; the July 2026 session found the official
   layout had gyro off and only Pete's personal layout worked. Layouts apply on
   the next launch and are per appid, not per depot branch.
2. **Per-type Steam Input defaults** (Steamworks → Application → Steam Input):
   PlayStation, Switch and Any Future Devices **unticked** under "Opt Controllers into Steam
   Input" (the playtest had all three ticked until 2027-01-01, so Steam took every DualSense and
   its gyro was lost) so those pads stay on
   WebHID and keep our gyro. Xbox either way (no gyro); off means fewer virtual
   twins to dedupe.
3. Players can still override per game. A DualSense with PlayStation support
   turned on is captured, loses our gyro, and plays as a virtual pad with
   whatever gyro the layout gives it.

## When Steam holds a DualSense anyway (the Steam Input check)

Seen in the December 2026 playtest: a DualSense showed up as "Xbox Wireless (BT)"
with Gyro steering "not available on this controller". Steam Input was holding
it, so the game only ever saw Steam's virtual pad, and the pad's id
(`Xbox 360 Controller (XInput STANDARD GAMEPAD)`, no vid:pid) fell through to
the first Xbox entry in the device list.

**The game cannot switch Steam Input off.** Steam has no call for it. What
decides capture is, in order: the player's per-game override, the player's
global setting for that controller type, and the game's Steamworks defaults
(above). Those defaults are **per app id**: the playtest (4510250) and the main
game (4482940) are set separately, so check both.

What the game does instead (controller-core 0.17, `shared/steam-input.js`,
`js/steam-input-notice.js`):

- **It knows at launch.** Steam's slot map lists a PS4 / PS5 / Switch Pro type
  that WebHID does not read: that controller is held (`mgr.steamInputCheck()`,
  verdict `steam-holds-gyro`). No press is needed.
- **It says so, once per launch,** on the main menu: the "Steam Input has your
  controller" sheet, with the three steps and OPEN STEAM SETTINGS
  (`steam://controllerconfig/<appid>`, opened by `electron/main.js`). The
  player turns off "Use Steam Input Translation" there; the controller comes
  back as a Sony DualSense with gyro on.
  "Don't show this again" is for a player who wants Steam's remapping.
- **The controller has its real name:** `DualSense (Steam Input)` with
  PlayStation prompts. Its Players row says "Steam Input has this controller:
  no tilt steering" with a How to fix button that opens the same sheet.
- **The log has the evidence.** `tandemonium-diag.log` gets
  `[SteamInput check] …` (verdict, Steam's slots, each controller and its
  sources) and `[SteamInput] launch: EnableConfiguratorSupport=…`, the mask of
  controller types Steam Input is on for in this launch (1 PlayStation, 2 Xbox,
  4 generic, 8 Switch; undocumented by Valve, so evidence only).

To look at it without Steam: `__steamInputNotice('held')` in DevTools shows the
sheet for the playtest case, `__steamInputCheck()` returns the live report, and
the controller lab's **Steam Input check** window (tray menu, or
`overlay/steam-input.html?show=held` on the lab site) replays every case.
`smoke:steam-input` IN-22 covers it.

Confirmed on the Steam playtest build, 2026-12-11: with "Use Steam Input
Translation" on, a DualSense is "Xbox Wireless (BT)" with no gyro (WebHID does
not see it at all, so there is no reading it behind Steam's back); with it off,
"Sony DualSense" with gyro. Steam's own page gives the reason it was on: "This
game has built in controller support for some controllers, but not yours. So
we're using Steam Input to translate button presses for you." Steam turns
translation on by default for any controller type the app does not declare
support for, so the lasting fix is to declare PlayStation (and Switch) controller
support for the app in Steamworks. Steam's default layout for it is "Gamepad with
Mouse and Gyro": while held, tilting the pad moves the mouse pointer.

Not yet checked on hardware: that `steam://controllerconfig/<appid>` lands on
that page, and what `EnableConfiguratorSupport` reads on a real launch.

## Known gap

On the virtual-pad fallback the game cannot tell a gyro-driven left stick from
a thumb on a stick, so **Stick steering: Off** silently kills gyro steering for
a captured pad. The XInput-slot map already says when a pad is a Steam twin;
that case should count as gyro, not stick (#499).

## Diagnosing a Steam launch

| Symptom | Look at |
|---|---|
| A pad is missing from the lobby | `__whyNotHid()` in DevTools: which WebHID Steam Controllers are live, so whether the twin filter fired |
| Gyro dead on a Steam Controller | the heartbeat (0 expected); then the active layout's Gyro Behavior; then whether Stick steering is Off |
| Gyro dead on a DualSense, or it is named "DualSense (Steam Input)" | Steam Input holds it: the `[SteamInput check]` line in the log, then Steam's PlayStation support for this game and this app id (it should be off) |
| `[SteamInput diag] XInput slots:` | which virtual pad is which physical controller |

## References

- Steam Input overview: https://partner.steamgames.com/doc/features/steam_controller
- Steamworks Steam Input settings: https://partner.steamgames.com/doc/features/steam_controller/getting_started_for_devs
