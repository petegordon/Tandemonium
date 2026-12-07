# Tandemonium

> **Victorian geese, one wobbly tandem, and Grandma's waiting. Pedal, lean, try not to crash.**
>
> Grab presents, dodge cones, crash spectacularly, and earn Tandem Tokens along the way, alone or with a friend.

![Tandemonium](images/tandemonium_title.png)

![Tandemonium Actions](images/tandemonium_three_actions.png)

A tandem bicycle physics game with real-time P2P multiplayer. Solo or ride together — one screen each, coordinating pedaling and balance over the network.

## Quick Start

Serve the project directory over HTTP (any static server works):

```bash
# Python
python3 -m http.server 8888

# Node
npx serve -l 8888
```

Open `http://localhost:8888` in your browser.

- **Solo**: Click SOLO RIDE — pedal by alternating Left/Right arrows (LB/RB or LT/RT on a gamepad; the two screen halves on touch), lean with A/D (or tilt on mobile)
- **Front view**: A small window in the lower-right shows a front-facing "selfie cam" of the bike as you ride. Toggle it with `V`.
- **Controllers**: Press `C` (or CONTROLLERS in the in-ride quick menu) to see each rider's controller as a live 3D model in a bottom corner — buttons, sticks, triggers and gyro, straight from the same input the game is steering with. One tile lower-right in solo; P1 lower-right / P2 lower-left in local co-op; each team's pads under their own half in versus. See [`docs/controller-overlay.md`](docs/controller-overlay.md).
- **Crash physics**: Crashes tumble, struck pylons go spinning, and a goose clipped on the way up gets thrown properly — an optional Rapier layer that is purely visual and never touches handling. Toggle it under Options → Crash Physics. See [`docs/physics-fx.md`](docs/physics-fx.md).
- **Multiplayer**: Click RIDE TOGETHER — one player creates a room, the other joins with the room code

## Multiplayer

### How It Works

Two players connect via [PeerJS](https://peerjs.com/) (WebRTC data channels) for low-latency P2P communication. If WebRTC fails (~20% of connections due to NAT/firewall), an optional Cloudflare Worker relay provides fallback transport.

**Roles:**
- **Captain** (front seat): Runs physics simulation, sends bike state at 20Hz
- **Stoker** (back seat): Sends pedal taps and lean input, receives and interpolates bike state

### Offset Pedaling

Both players use the same two-button pedaling as solo mode. The coordination challenge is **offset pedaling** — a real tandem bicycle has a shared crank with pedals 180° apart. When the front rider's right foot goes down, the back rider's left foot goes up.

The rule, in one line: **match your partner's beat with the opposite foot.** Scoring
is a 250 ms beat window (`js/pedal-scoring.js`, unit tested):

| Outcome | Condition | Effect |
|---------|-----------|--------|
| Perfect | Partner tapped the opposite foot within 250 ms | Max power + offset bonus, for BOTH taps |
| Solo | No partner tap in the window | Full base power, no offset bonus |
| Wrong foot | You repeated your own last foot | Wobble + power penalty |
| Crank fight | Both press the same foot inside the window | Brake-like, big wobble |

A pair on the beat is strictly faster than one rider carrying the other, and
riding alone is never punished.

### Network Protocol

All messages are binary (`Uint8Array`) over the PeerJS data channel:

| Message | Byte 0 | Payload | Direction |
|---------|--------|---------|-----------|
| `MSG_PEDAL` (0x01) | 0x01 | byte 1: `0x00`=up, `0x01`=down | Stoker → Captain |
| `MSG_STATE` (0x02) | 0x02 | 37 bytes: position, heading, lean, speed, crank, distance, flags | Captain → Stoker |
| `MSG_EVENT` (0x03) | 0x03 | byte 1: event type (countdown, start, crash, reset) | Captain → Stoker |
| `MSG_HEARTBEAT` (0x04) | 0x04 | byte 1: `0x00`=ping, `0x01`=pong | Both |
| `MSG_LEAN` (0x05) | 0x05 | 4 bytes: float32 lean value | Stoker → Captain |

### PeerJS Setup

The game uses the **free PeerJS cloud signaling server** (`0.peerjs.com`) by default — no configuration needed. PeerJS handles:

1. **Signaling**: Exchanging WebRTC connection offers/answers via the PeerJS broker
2. **ICE/STUN**: Using Google's public STUN server (`stun:stun.l.google.com:19302`) for NAT traversal
3. **Data channel**: Binary unreliable data channel for low-latency game state

The room code (e.g., `TNDM-A3X7`) is used directly as the PeerJS peer ID. The captain registers with this ID; the stoker connects to it.

**To self-host the PeerJS signaling server** (optional, for reliability):

```bash
npm install peer
npx peerjs --port 9000
```

Then update the `new Peer()` calls in `main.js`:

```js
this.peer = new Peer(this.roomCode, {
    host: 'your-server.com',
    port: 9000,
    path: '/',
    config: {
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
    }
});
```

## Cloudflare Relay (Optional Fallback)

When WebRTC P2P fails (corporate firewalls, symmetric NAT), the game can fall back to a Cloudflare Worker WebSocket relay. This is **optional** — P2P works for most connections.

### Architecture

```
Captain ←→ Cloudflare Worker (Durable Object) ←→ Stoker
              WebSocket relay by room code
```

The relay is a Cloudflare Worker using **Durable Objects** — each room code maps to a `TandemRoom` instance that holds two WebSocket connections and relays binary messages between them.

### Deploying the Relay

Prerequisites:
- [Cloudflare account](https://dash.cloudflare.com/sign-up) (free tier works)
- [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/install-and-update/)

```bash
# Install wrangler
npm install -g wrangler

# Login to Cloudflare
wrangler login

# Deploy from the worker/ directory
cd worker
wrangler deploy
```

This deploys `relay.js` as a Worker with a Durable Object binding. Wrangler outputs the Worker URL (e.g., `https://tandemonium-relay.<your-subdomain>.workers.dev`).

### Connecting the Game to the Relay

Set the `_fallbackUrl` property on `NetworkManager` in `main.js`:

```js
this.net = new NetworkManager();
this.net._fallbackUrl = 'wss://tandemonium-relay.<your-subdomain>.workers.dev';
```

The game will attempt P2P first. If the PeerJS connection doesn't establish within 10 seconds, it automatically falls back to the relay WebSocket.

### Worker Configuration

`worker/wrangler.toml`:

```toml
name = "tandemonium-relay"
main = "relay.js"
compatibility_date = "2024-01-01"

[durable_objects]
bindings = [
    { name = "TANDEM_ROOM", class_name = "TandemRoom" }
]

[[migrations]]
tag = "v1"
new_sqlite_classes = ["TandemRoom"]
```

### Cloudflare Costs

The free tier includes:
- **Workers**: 100,000 requests/day
- **Durable Objects**: 1 million requests/month, 1 GB stored (relay uses no storage)

This is more than enough for casual use. Each multiplayer session uses ~20 WebSocket messages/second per player.

## Roadmap

See [`docs/value-and-appeal-plan.md`](docs/value-and-appeal-plan.md) — the demo is
cut 2026-11-30, Steam Next Fest is February 2027. **A surface freeze is in effect
for its duration:** no new bike colours, achievements, controller drivers or
ambient scenery until the demo is tagged. Tracking issue: #386.

## Testing

```bash
npm test                     # unit tests (node --test)
npm run smoke                # does the game still load? (headless Chrome)
npm run smoke:boot           # the unsupported-browser and stuck-boot screens
npm run smoke:ride           # a real first ride: grace, coach card, movement
npm run smoke:crash          # crash beat: resume twice, help on the third
npm run smoke:records        # personal bests reach the level card
npm run smoke:seed           # world reseeding is deterministic and leak-free
npm run smoke:daily          # the Daily Ride is the same road for everyone
npm run smoke:ctas           # end-screen wishlist / invite visibility rules
npm run smoke:daily-best     # every Daily ride counts; the demo stops at 3 a day
npm run smoke:lookahead      # the stoker sees road the captain cannot
npm run smoke:ping           # sprint call, sync multiplier, emotes
npm run smoke:disruptions    # warned before it acts, released after
npm run smoke:tourist        # two addresses -> a ride, odometer + arrival; co-op Tourist (no Google needed)
npm run smoke:layout         # every HUD overlay at once, no overlaps; end screens fit landscape phones
npm run smoke:tutorial       # first SOLO lands in the tutorial; SKIP and returning players don't
npm run smoke:slingshot      # Slingshot end to end: garage, aim, launch, reset, results
npm run smoke:slingshot-aim  # the Slingshot aim on phones (portrait + landscape touch)
npm run smoke:edition        # what the demo and the full game each offer in the menus
npm run smoke:quality        # High / Medium / Low tiers: what each boots with, live switching
npm run smoke:phone-pad      # phone as controller end to end (wrangler dev relay + two browsers)
npm run smoke:economy        # one Tandem Token wallet: tokens on the road, ride payouts, garage, stage gates
npm run smoke:achievements   # achievements wired end to end, badge screen
npm run smoke:helping-hand   # repeated checkpoint failures get easier, visibly
npm run smoke:no-media       # no room camera/mic: nothing asks for one, with or without ?media=1
npm run smoke:preview        # a PR preview holds only the heavy files the PR changed; the rest come from the live game (#760)
npm run smoke:clip-share     # iPhone clip share: full / short (10 s) choice, Save Video hint (#408)
npm run smoke:physics        # the Rapier physics sidecar
npm run smoke:controller-overlay  # the controller overlay HUD scenarios
npm run check:dashboard-sql  # the dashboard SQL, against a real SQLite
npm run audit:first30        # cold-load numbers per device profile (#263)
```

Multiplayer demo and test scripts are in `test_multiplayer/`. They use [Puppeteer](https://pptr.dev/) to automate two browser windows.

```bash
# Install dependencies
npm install

# Start a local server (in another terminal)
python3 -m http.server 8888

# Run the interactive demo (opens two browser windows)
node test_multiplayer/demo-multiplayer.js

# Run the automated test
node test_multiplayer/test-multiplayer.js
```

The demo opens two Chrome windows in mobile device emulation (landscape) with DevTools, creates a room, connects, and demonstrates offset pedaling with speed building.

## Physics Parameters

Tunable balance constants live in `BALANCE_DEFAULTS` in [`js/config.js`](js/config.js) — the single source of truth shared by the game and the test harness ([`test/input.html`](test/input.html)). The test page generates tuning sliders from a `SLIDER_CONFIG` array whose defaults should match.

### Mobile Tilt Input

On mobile, steering reads the **device orientation sensor**, not the screen buttons. The primary source is the `deviceorientation` event (the browser's fused left/right `gamma` angle); raw `devicemotion` (accelerometer) is only a fallback for the rare devices that don't emit orientation events. iOS requires a user-gesture-gated `DeviceMotionEvent.requestPermission()` (the first tap on the start screen); Android needs no prompt. On the first ride the phone's rest angle is captured into a recenter offset (`motionOffset`), with slow drift compensation afterward — so "neutral" is wherever you're holding the phone, not dead-flat.

Tilt defaults are **platform-specific** (`PLATFORM_TILT_DEFAULTS` in [`js/config.js`](js/config.js)) because Android and iOS report tilt with different scale and noise:

| Parameter | iOS | Android | Description |
|-----------|-----|---------|-------------|
| `sensitivity` | `23°` | `32°` | Degrees of tilt past the dead zone for full lean (±1). Android gamma reads ~30–50% higher, so it needs a wider range |
| `deadzone` | `4°` | `5°` | Tilt under this angle is ignored (rest noise: iOS ±1–2°, Android ±2–4°) |
| `lowPassK` | `0.1` | `0.08` | Low-pass on raw gamma, applied frame-rate-independently: `k = 1 - (1 - lowPassK)^(dt·60)` per event. Lower = smoother but laggier |
| `responseCurve` | `2.0` | `2.2` | Exponent applied beyond a small linear zone — higher = gentler near center, sharper near full lean |
| `outputSmoothing` | `0.38` | `0.50` | EMA smoothing on the final lean output. Higher = smoother but laggier |

Per-event pipeline: `relative = gamma − motionOffset` → dead-zone gate → piecewise response curve (linear near the dead-zone edge, then `pow(curved, responseCurve)`) → velocity-dependent attenuation (less lean at high speed) → output-smoothing EMA → `motionLean` (clamped to ±1). Implemented in [`js/input-manager.js`](js/input-manager.js).

### Controller Gyro (WebHID)

Controllers with a gyroscope (DualSense, Switch Pro / Joy-Con) can steer by tilting the pad. This path replaces mobile tilt when an HID gyro is active and uses its **own platform-independent** parameter set (hardware is consistent across devices):

| Parameter | Default | Description |
|-----------|---------|-------------|
| `gyroSensitivity` | `40°` | Rotation past the dead zone for full lean |
| `gyroDeadzone` | `4°` | Rotation at rest that is ignored |
| `gyroResponseCurve` | `1.5` | Response exponent (gentler than mobile tilt) |
| `gyroOutputSmoothing` | `0.5` | EMA smoothing on output |
| `gyroAccelCorrection` | `0.02` | Accelerometer-based drift correction toward gravity |

Both the tilt and controller-gyro defaults are scaled by the **Stable ↔ Responsive** "steering feel" setting (`applySteeringFeel`) and can be live-tuned with the sliders in [`test/input.html`](test/input.html).

### Balance Forces

All forces accumulate into `leanVelocity` each frame: `leanVel += (sum of forces) * dt; lean += leanVel * dt`

| Parameter | Default | Formula | Description |
|-----------|---------|---------|-------------|
| `leanForce` | `12` | `leanInput * leanForce` | Player tilt input force. Higher = snappier steering response |
| `gravityForce` | `2.5` | `sin(lean) * gravityForce` | Toppling force that pulls toward a fall. Lower = wider safe lean range |
| `damping` | `4.0` | `-leanVelocity * damping` | Resists lean velocity changes. Higher = more controlled, less runaway |
| gyro (self-righting) | — | `-lean * min(speed * 0.8, 6.0)` | Speed-dependent self-righting force (not tunable). Named for the gyroscopic effect of spinning wheels — **unrelated** to the device/controller gyroscope sensors above |
| pedalWobble | — | `wobble * (random() - 0.5) * 2` | Random wobble on wrong-foot pedal |
| lowSpeedWobble | — | `max(0, 1 - speed*0.3) * (sin(t*2.7)*0.3 + sin(t*4.3)*0.15)` | Sine-wave wobble that fades with speed |
| pedalLeanKick | — | `(random() - 0.5) * 0.2` | Random lean impulse per pedal stroke |
| dangerWobble | — | ramps from 55–100% of crash threshold | Progressive shake as lean approaches crash |
| grassWobble | — | scales with off-road distance and speed | Rough terrain wobble when off the dirt path |

### Steering

| Parameter | Default | Formula | Description |
|-----------|---------|---------|-------------|
| `turnRate` | `0.50` | `heading += -lean * speed * turnRate * dt` | How much lean angle steers the bike. Higher = tighter turns without needing extreme lean |

### Fall & Recovery

| Parameter | Value | Formula | Description |
|-----------|-------|---------|-------------|
| crash threshold | `1.35 rad` (77°) | `if (abs(lean) > 1.35) → crash` | Lean angle that triggers a crash |
| fall timer | `2.0 s` | seconds before auto-reset | Recovery time after crash |
| safety clamp | `±1.0 rad` (57°) | `lean = clamp(lean, -1.0, 1.0)` | Max lean in safety mode (can't crash) |

### Speed

| Parameter | Value | Formula | Description |
|-----------|-------|---------|-------------|
| friction | `0.15–0.6` | ramped: `frictionMin + (base - min) * min(1, speed/4)` | Low friction at startup, full friction above ~14 km/h |
| center-strip bonus | `0.3` | `speed *= (1 + 0.3 * (1 - dist/0.5) * dt)` within 0.5m of center | Compacted dirt in the middle of the road is faster |
| edge drag | `0.8` | `speed *= (1 - edgeFrac * 0.8 * dt)` from 0.5–2.5m off center | Drifting toward road edges slows you |
| grass drag | `1.5` | `speed *= (1 - intensity * 1.5 * dt)` beyond 2.5m off center | Off-road surface drag, ramps over 3 units |
| maxSpeed | `16` | `speed = clamp(speed, 0, 16)` | Speed cap (m/s) |
| brakeRate | `2.5` | `speed *= (1 - 2.5 * dt)` | Brake decay rate per second |
| brakeStop | `0.05` | `if (speed < 0.05) speed = 0` | Speed snaps to zero below this |
