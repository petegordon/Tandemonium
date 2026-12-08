#!/usr/bin/env node
// smoke:versus · local split-screen versus with fake pads (docs/test-script.md
// VS-01 … VS-04, VS-06, VS-07).
//
// Pads are fake Gamepad API pads (scripts/lib/fake-gamepads.mjs) going through
// the real ControllerManager and the real versus join screen: a pad joins by
// pressing A, the keyboard joins with its button, CHOOSE LEVEL → START RIDE.
//
//   seats     P1 + three joiners fill P1–P4 in join order, teams alternate
//             (balance), each seat names its own pad and glyph family; a fifth
//             pad is refused (VS-01, VS-04)
//   keyboard  P1 is a keyboard placeholder: the first pad takes P1 (#467), then
//             the keyboard joins as its own player (VS-01, VS-03)
//   races     1v1, 1v2 (keyboard on a duo) and 2v2 each start; two split
//             views per frame, members per rig as seated (VS-02)
//   finish    team red is moved past the finish line (a real ride to the line
//             takes minutes under software WebGL); red wins, the results card
//             names it (VS-06)
//   overlays  rider cameras and pedal bars leave for the fly-around and results
//             and return on rematch, with no pedal stuck down (#878)
//   drop      unplugging a pad mid-race freezes BOTH teams with versus's own
//             notice — not the co-op 20 s take-over — and replugging resumes
//             (VS-07)
//   bikes     each team rides its own bike: its paint to start, its captain's LB / RB, reward bikes once earned (VB-01..03)
//   looks     the two teams' geese wear different outfits, each in its team's
//             colourway; back in the lobby the bike has its saved colours (VS-09)
import { startHarness, sleep, clickId } from './lib/smoke-harness.mjs';
import { installFakeGamepads, fakePads } from './lib/fake-gamepads.mjs';

const h = await startHarness({ port: 8963, outDir: 'tandemonium-versus' });
const { check } = h;
// Show Riders on, so the teams' geese (outfit + colour) are checked too.
const STORAGE = { tandemonium_tutorial_done: 'smoke', tandemonium_show_riders: 'on' };

/** Open the game and go TOGETHER → VERSUS. `atBoot` pads exist before load. */
async function openVersus(atBoot, viewport = { width: 1600, height: 900 }) {
  const page = await h.gamePage({ viewport, storage: STORAGE, before: (p) => installFakeGamepads(p, { atBoot }) });
  await sleep(1500);
  await clickId(page, 'btn-together');
  await sleep(800);
  await clickId(page, 'btn-versus');
  await page.waitForFunction(() => window._game.lobby._currentStep === window._game.lobby.versusStep, { timeout: 20000 });
  await sleep(600);
  return { page, pads: fakePads(page) };
}

/** Plug a pad and press A so the versus monitor seats it. */
async function join(pads, model, index) {
  const i = await pads.plug(model, index);
  await sleep(500);
  await pads.tap(i, 'A', 200);
  await sleep(500);
  return i;
}

const roster = (page) => page.evaluate(() => {
  const l = window._game.lobby;
  const seats = (team) => Array.from(document.querySelectorAll(`#versus-team-${team} > uf-player-controller`))
    .filter((s) => s.state === 'joined').map((s) => ({ badge: s.badge, who: s.who }));
  const strip = document.getElementById('versus-roster');
  return {
    players: l._versusPlayers.map((p) => ({ n: p.n, team: p.team, type: p.type, slotId: p.slotId })),
    seatsA: seats('a'), seatsB: seats('b'),
    rows: (strip && strip.rows ? strip.rows : []).filter((r) => r.slotted && r.position).map((r) => ({ player: r.player, glyph: r.glyphFamily, short: r.shortName })),
    kbShown: document.getElementById('btn-versus-join-kb').style.display !== 'none',
    canContinue: !document.getElementById('btn-versus-continue').disabled,
    p1Slot: window.__controllerManager.playerControllerSlots.some((s) => s.id === 'P1') ? 'claimed' : 'empty',
    lab: labTeams(),
  };

  // The lab's teams (controller-core 0.12): its limits, and each team's players in order, as
  // roster numbers (null: a lab player that is on no roster).
  function labTeams() {
    const m = window.__controllerManager;
    return { limits: [m.maxTeams, m.maxPlayersPerTeam],
      teams: m.teams.map((t) => t.players.map((pl) => { const p = l._versusPlayers.find((x) => x.player === pl); return p ? p.n : null; })) };
  }
});
const labNow = (page) => page.evaluate(() => { const m = window.__controllerManager; return { limits: [m.maxTeams, m.maxPlayersPerTeam], sizes: m.teams.map((t) => t.players.length), slots: m.playerControllerSlots.map((s) => s.id).sort() }; });

/** CHOOSE LEVEL → START RIDE → wait for the race to run. */
async function startRace(page) {
  await clickId(page, 'btn-versus-continue');
  await sleep(800);
  await clickId(page, 'btn-start-ride');
  await page.waitForFunction(() => window._game.state === 'playing' && window._game.mode === 'versus', { timeout: 180000 });
  await sleep(1500);
}

const raceInfo = (page) => page.evaluate(() => {
  const g = window._game;
  // Count the viewports one split-screen frame draws.
  const r = g.renderer; const orig = r.setViewport.bind(r); const vps = [];
  r.setViewport = (x, y, w, hh) => { vps.push([x, w]); return orig(x, y, w, hh); };
  g._renderVersusViews();
  r.setViewport = orig;
  const half = vps.filter(([, w]) => w === Math.floor(window.innerWidth / 2));
  return {
    mode: g.mode, state: g.state, rigs: g.versusRigs ? g.versusRigs.length : 0,
    members: g.versusRigs ? g.versusRigs.map((x) => x.members.length) : [],
    halves: half.length, leftRight: half.map(([x]) => x),
  };
});

// ── VS-01 / VS-04: four pads fill P1–P4 in join order, teams balance ──
console.log('seats');
{
  const { page, pads } = await openVersus(['xbox']);
  let r = await roster(page);
  check(r.players.length === 1 && r.players[0].type === 'gamepad' && r.p1Slot === 'claimed', 'P1 auto-seated on the pad plugged in at boot', r.players);
  check(JSON.stringify(r.lab) === '{"limits":[2,2],"teams":[[1],[]]}', 'lab teams: two teams of up to two in Versus, Player 1 first on team 1', r.lab);
  await join(pads, 'dualsense');
  await join(pads, 'switchpro');
  await join(pads, 'steam');
  r = await roster(page);
  check(JSON.stringify(r.players.map((p) => p.n)) === '[1,2,3,4]', 'joiners take P2, P3, P4 in join order', r.players);
  check(JSON.stringify(r.players.map((p) => p.team)) === '["A","B","A","B"]', 'teams alternate so sizes balance (2 v 2)', r.players.map((p) => p.team));
  check(JSON.stringify(r.lab.teams) === '[[1,3],[2,4]]', 'lab teams hold the roster in order: team 1 = P1, P3; team 2 = P2, P4', r.lab);
  check(JSON.stringify(r.players.map((p) => p.slotId)) === '["P1","P2","P3","P4"]', 'each player holds its own manager slot', r.players.map((p) => p.slotId));
  const glyphs = Object.fromEntries(r.rows.map((x) => [x.player, x.glyph]));
  check(glyphs[1] === 'xbox' && glyphs[2] === 'playstation' && glyphs[3] === 'nintendo' && glyphs[4] === 'steam',
    'each seat shows its own glyph family (Xbox, PlayStation, Nintendo, Steam)', glyphs);
  const names = Object.fromEntries(r.rows.map((x) => [x.player, x.short]));
  check(new Set(Object.values(names)).size === 4 && !Object.values(names).some((n) => /^(Controller|Open)$/.test(n || '')), 'each seat names its own controller', names);
  check(r.seatsA.map((s) => s.badge).join() === 'P1,P3' && r.seatsB.map((s) => s.badge).join() === 'P2,P4', 'seat cards: blue P1+P3, red P2+P4', { a: r.seatsA, b: r.seatsB });
  check(!r.kbShown && r.canContinue, 'roster full: keyboard join hidden, CHOOSE LEVEL enabled', r);
  await join(pads, 'generic', 4);   // fake has 4 free slots; index 4 = a fifth pad
  r = await roster(page);
  check(r.players.length === 4, 'a fifth pad is refused', r.players.length);
  check(JSON.stringify(r.lab.teams) === '[[1,3],[2,4]]', 'lab teams: the fifth pad is on no team', r.lab);
  await h.shot(page, 'seats-2v2');

  // ── VS-02 (2v2) + VS-07 on this roster ──
  console.log('race 2v2 + drop');
  await startRace(page);
  let v = await raceInfo(page);
  check(v.rigs === 2 && v.members.join() === '2,2', '2v2: two rigs, two riders each', v);
  const seats = await page.evaluate(() => window._game._rideSeats(true).map((s) => `${s.seat}${s.team}:${s.controller ? 'pad' : '-'}`).sort());
  check(seats.join() === '1A:pad,2B:pad,3A:pad,4B:pad', '2v2: the ride records all four seats, their teams and controllers', seats);
  check(v.halves === 2 && v.leftRight[0] === 0 && v.leftRight[1] > 0, '2v2: each frame draws two split-screen halves', v);
  await h.shot(page, 'race-2v2');

  // ── VS-09: each team's geese wear their own outfit and colour ──
  const looks = await page.waitForFunction(() => {
    const rigs = window._game.versusRigs;
    // #548: looks are per seat now (bike.seatLooks); the captain's is the team's.
    if (!rigs || !rigs.every((r) => r.bike.goose && r.bike.seatLooks)) return null;
    const out = rigs.map((r) => ({ id: r.id, look: r.bike.seatLooks.Captain, captain: r.bike._gooseRiderPaths && r.bike._gooseRiderPaths.Captain, seated: !!r.bike.goose.riders.Captain }));
    // Team Red's geese are loaded for it: wait until they're the ones riding.
    const b = out[1];
    return b.seated && b.captain && b.captain.includes(b.look.outfit === 'victorian' ? 'goose_captain.glb' : b.look.outfit === 'cyclists' ? 'cyclist' : b.look.outfit) ? out : null;
  }, { timeout: 60000, polling: 250 }).then((hd) => hd.jsonValue()).catch(() => null);
  check(looks && looks[0].look.outfit !== looks[1].look.outfit && looks[0].look.colourway !== looks[1].look.colourway,
    'VS-09 the two teams ride in different outfits and colours', looks);
  await sleep(500);
  await h.shot(page, 'race-2v2-looks');

  // Mid-race drop: P4 (the Steam pad, team red) unplugs.
  const dist = () => page.evaluate(() => window._game.versusRigs.map((x) => x.bike.distanceTraveled));
  await pads.unplug(3);
  await sleep(1200);
  const o = await page.evaluate(() => {
    const shown = (id) => { const e = document.getElementById(id); return !!e && !e.hidden && e.offsetParent !== null; };
    return {
      visible: document.getElementById('disconnect-overlay').style.display !== 'none',
      msg: document.getElementById('disconnect-msg').textContent,
      paused: window._game._versusPaused, drop: window._game._drop,
      alone: shown('btn-ride-alone'), resume: shown('btn-drop-resume'), mode: window._game.mode,
    };
  });
  check(o.visible && o.paused && /disconnected/.test(o.msg) && !/[A-Z]{5,}/.test(o.msg), 'drop: versus freezes with its own notice, naming the pad as its seat card does', o);
  check(o.drop === null && !o.alone && !o.resume && o.mode === 'versus', 'drop: no co-op pause, no 20 s take-over, still versus', o);
  // Count team physics steps: none while frozen, some again after the replug.
  await page.evaluate(() => { const g = window._game; const st = g._stepTeam.bind(g); window.__steps = 0; g._stepTeam = (...a) => { window.__steps++; return st(...a); }; });
  const d0 = await dist(); await sleep(1500); const d1 = await dist();
  const frozenSteps = await page.evaluate(() => window.__steps);
  check(frozenSteps === 0 && d0[0] === d1[0] && d0[1] === d1[1], 'drop: neither team is stepped while frozen', { frozenSteps, d0, d1 });
  await h.shot(page, 'race-2v2-drop');
  await pads.replug(3);
  await pads.tap(3, 'A', 200);
  await sleep(1500);
  const back = await page.evaluate(() => ({ visible: document.getElementById('disconnect-overlay').style.display !== 'none', paused: window._game._versusPaused, state: window._game.state }));
  check(!back.visible && !back.paused && back.state === 'playing', 'drop: replugging resumes the race', back);
  check(await page.evaluate(() => window.__steps) >= 2, 'drop: both teams step again after the replug', await page.evaluate(() => window.__steps));

  // ── #459 item 12: P1's Start pauses the race (both teams); B resumes ──
  await pads.tap(0, 'START');
  const paused = await page.waitForFunction(() => !!window._game._pause, { timeout: 10000, polling: 100 }).then(() => true).catch(() => false);
  check(paused, 'pause: P1\'s Start opens the pause menu mid-race');
  await page.evaluate(() => { window.__steps = 0; });
  await sleep(1500);
  const pz = await page.evaluate(() => ({ steps: window.__steps, clocks: window._game.versusRigs.map((r) => r.raceManager.paused), state: window._game.state }));
  check(pz.steps === 0 && pz.clocks.every(Boolean) && pz.state === 'playing', 'pause: neither team is stepped and both race clocks hold', pz);
  await h.shot(page, 'race-2v2-paused');
  await pads.tap(0, 'B');
  const resumed = await page.waitForFunction(() => !window._game._pause, { timeout: 10000, polling: 100 }).then(() => true).catch(() => false);
  await sleep(1200);
  const rz = await page.evaluate(() => ({ steps: window.__steps, clocks: window._game.versusRigs.map((r) => r.raceManager.paused) }));
  check(resumed && rz.steps >= 2 && !rz.clocks.some(Boolean), 'pause: B resumes the race for both teams', rz);
  await page.close();
}

// ── VS-01 (#467) / VS-03: keyboard P1 placeholder, first pad takes P1, keyboard joins ──
console.log('keyboard');
{
  const { page, pads } = await openVersus([]);
  let r = await roster(page);
  check(r.players.length === 1 && r.players[0].type === 'keyboard' && !r.kbShown, 'no pad at boot: P1 is a keyboard placeholder', r);
  await join(pads, 'xbox');
  r = await roster(page);
  check(r.players.length === 1 && r.players[0].type === 'gamepad' && r.p1Slot === 'claimed', 'the first pad takes P1 (#467), no second seat', r.players);
  check(r.kbShown, 'keyboard join offered once P1 is on a pad', r.kbShown);
  await clickId(page, 'btn-versus-join-kb');
  await sleep(500);
  r = await roster(page);
  check(r.players.length === 2 && r.players[1].type === 'keyboard' && r.players[1].n === 2 && r.players[1].team === 'B', 'keyboard joins as P2 on team red', r.players);
  check(!r.kbShown, 'only one keyboard player', r.kbShown);
  check(r.rows.find((x) => x.player === 2)?.glyph === 'keyboard', 'keyboard seat shows the keyboard glyph', r.rows);
  await join(pads, 'dualsense');
  r = await roster(page);
  check(r.players.length === 3 && r.players[2].n === 3 && r.players[2].team === 'A', 'next pad: P3 on team blue (1v2 → 2v1)', r.players);
  check(JSON.stringify(r.lab.teams) === '[[1,3],[2]]', 'lab teams: the keyboard rider is a lab player with no slot, on team 2', r.lab);
  // A team switch is the lab's move: P3 (the DualSense) steers right to team red, then back.
  await pads.stick(1, 0, 1); await sleep(400); await pads.stick(1, 0, 0); await sleep(300);
  r = await roster(page);
  check(r.players[2].team === 'B' && JSON.stringify(r.lab.teams) === '[[1],[2,3]]', 'team switch: P3 moves to team 2 in the lab, after P2', { players: r.players, lab: r.lab });
  await pads.stick(1, 0, -1); await sleep(400); await pads.stick(1, 0, 0); await sleep(300);
  r = await roster(page);
  check(r.players[2].team === 'A' && JSON.stringify(r.lab.teams) === '[[1,3],[2]]', 'team switch: and back to team 1', { players: r.players, lab: r.lab });

  // ── VS-02 (1v2 with a keyboard rider) ──
  console.log('race 1v2');
  await startRace(page);
  const v = await raceInfo(page);
  check(v.rigs === 2 && v.members.join() === '2,1', '1v2: blue duo vs red solo', v);
  check(v.halves === 2, '1v2: two split-screen halves', v);
  await page.close();
}

// ── VS-02 (1v1) + VS-06 finish ──
console.log('race 1v1 + finish');
{
  const { page, pads } = await openVersus(['xbox']);
  await join(pads, 'dualsense');
  const r = await roster(page);
  check(r.players.length === 2 && r.canContinue, '1v1 roster ready', r.players);
  await startRace(page);
  const slotsInRace = (await labNow(page)).slots;
  const v = await raceInfo(page);
  check(v.rigs === 2 && v.members.join() === '1,1' && v.halves === 2, '1v1: two solo rigs, two halves', v);
  // Fast-forward: put team red just short of the line and let the race step it over.
  // #364: red (anchor 1) is given 3 scattered geese directly, blue none — the
  // results card must show red's own 🪿 stat and no stat at all for blue.
  const red = await page.evaluate(() => {
    const rig = window._game.versusRigs[1];
    const total = rig.raceManager.raceDistance;
    window._game.geeseManager._disrupted[0] = 0;
    window._game.geeseManager._disrupted[1] = 3;
    rig.bike.distanceTraveled = total + 2;
    return { name: rig.color.name, total };
  });
  await page.waitForFunction(() => window._game.state === 'versusResults', { timeout: 120000 }).catch(() => {});
  const res = await page.evaluate(() => {
    const sheet = document.querySelector('#versus-results uf-sheet');
    const row = sheet ? sheet.querySelector('[slot="actions"]') : null;
    const f = sheet ? sheet.querySelector('.gamepad-focus') : null;
    const teams = [...document.querySelectorAll('#versus-results .vr-team')].map((t) => {
      const card = t.querySelector('uf-stat[variant="card"]');
      const geese = t.querySelector('uf-stat[icon="🪿"]');
      return { team: card ? card.getAttribute('label') : null, geese: geese ? geese.getAttribute('value') : null, geeseLabel: geese ? geese.getAttribute('label') : null };
    });
    return { state: window._game.state, heading: sheet ? sheet.getAttribute('heading') : null, winner: window._game._versusWinner?.id, rematch: !!document.getElementById('vr-rematch'), lobby: !!document.getElementById('vr-lobby'),
      headline: !!sheet && sheet.hasAttribute('headline'), actions: row ? Array.from(row.querySelectorAll('uf-button')).map((b) => b.id) : [], focus: f ? f.id : null, teams };
  });
  check(res.state === 'versusResults' && res.winner === 'B', 'finish: the team over the line wins', res);
  check(res.heading && res.heading.toLowerCase() === `${red.name} wins!`.toLowerCase(), 'results card names the winning team', { heading: res.heading, red: red.name });
  check(res.rematch && res.lobby, 'results offer REMATCH and LOBBY', res);
  // #459 item 15: the result-screen shell — REMATCH (the primary) first and focused.
  check(res.headline && res.actions[0] === 'vr-rematch' && res.focus === 'vr-rematch', 'results: headline sheet, REMATCH first and focused', { actions: res.actions, focus: res.focus });
  const redTeam = res.teams.find((t) => t.team === red.name);
  const blueTeam = res.teams.find((t) => t.team !== red.name);
  check(res.teams.length === 2 && redTeam && redTeam.geese === '3' && redTeam.geeseLabel === 'Geese scattered', 'results show the winning team its own geese scattered (#364)', res.teams);
  check(blueTeam && blueTeam.geese === null, 'a team that scattered none gets no geese stat (#364)', res.teams);
  await h.shot(page, 'results');
  await clickId(page, 'vr-lobby');
  await sleep(1200);
  check(await page.evaluate(() => window._game.state === 'lobby' && !window._game.versusRigs), 'LOBBY returns to the lobby and drops the rigs');
  const after = await labNow(page);
  check(after.limits.join() === '1,2' && after.sizes.join() === '2', 'leaving Versus: the lab is one team of up to two again, and it had room for both riders', after);
  check(JSON.stringify(after.slots) === JSON.stringify(slotsInRace), 'leaving Versus unbinds nobody: every controller keeps its slot', { after, slotsInRace });
  await page.close();
}

// ── #878: rider cameras and pedal bars leave at the finish, return on rematch ──
for (const [label, viewport] of [['desktop', { width: 1600, height: 900 }], ['phone portrait', { width: 390, height: 844 }]]) {
  console.log(`finish overlays: ${label}`);
  const { page, pads } = await openVersus(['xbox'], viewport);
  await join(pads, 'dualsense');
  await startRace(page);
  const overlays = () => page.evaluate(() => {
    const shown = (sel) => [...document.querySelectorAll(sel)].filter((e) => getComputedStyle(e).display !== 'none').length;
    return { frames: shown('.front-view-frame'), bars: shown('.versus-pedals') };
  });
  const racing = await overlays();
  check(racing.frames === 2 && racing.bars === 2, `${label}: both rider cameras and pedal bars show while racing`, racing);
  // Sample every animation frame, so a single frame's flash back on is caught.
  await page.evaluate(() => {
    const seen = window.__finishSeen = { versusCinematic: { n: 0, frames: 0, bars: 0 }, versusResults: { n: 0, frames: 0, bars: 0 } };
    const shown = (sel) => [...document.querySelectorAll(sel)].filter((e) => getComputedStyle(e).display !== 'none').length;
    const tick = () => {
      const row = seen[window._game.state];
      if (row) { row.n++; row.frames += shown('.front-view-frame'); row.bars += shown('.versus-pedals'); }
      if (!window.__finishSeenStop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  // Hold a pedal over the line: the bar hides under the pointer, and must not stay pressed.
  const btn = await page.evaluate(() => { const r = document.querySelector('#versus-pedals-b .vp-left').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.move(btn.x, btn.y);
  await page.mouse.down();
  await page.evaluate(() => { const rig = window._game.versusRigs[1]; rig.bike.distanceTraveled = rig.raceManager.raceDistance + 2; });
  await page.waitForFunction(() => window._game.state === 'versusCinematic', { timeout: 120000, polling: 50 });
  await sleep(300);
  await page.mouse.up();
  await page.waitForFunction(() => window._game.state === 'versusResults', { timeout: 120000, polling: 50 });
  await sleep(600);
  const seen = await page.evaluate(() => { window.__finishSeenStop = true; return window.__finishSeen; });
  for (const [state, name] of [['versusCinematic', 'fly-around'], ['versusResults', 'results']]) {
    check(seen[state].n > 0 && seen[state].frames === 0, `${label}: no rider-camera frame on the ${name}`, seen[state]);
    check(seen[state].n > 0 && seen[state].bars === 0, `${label}: no pedal bars on the ${name}`, seen[state]);
  }
  await clickId(page, 'vr-rematch');
  await page.waitForFunction(() => window._game.state === 'playing', { timeout: 90000, polling: 100 });
  await sleep(1000);
  const back = await overlays();
  check(back.frames === 2 && back.bars === 2, `${label}: rematch brings the rider cameras and pedal bars back`, back);
  const held = await page.evaluate(() => {
    const input = window._game.versusRigs[1].members[0].input;
    return { left: input.isPressed('ArrowLeft'), lit: document.querySelector('#versus-pedals-b .vp-left').classList.contains('pressed') };
  });
  check(!held.left && !held.lit, `${label}: a pedal held over the line is not stuck in the rematch`, held);
  await page.close();
}

check(h.errors.length === 0, 'no page errors', h.errors);
// ── VS-01c · back from a race with no controller in place P1, Player 1 can still pick one up ──
// Player 1's controller goes during the race (here its slot is unbound, as when it is switched
// off), so back in the lobby Player 1 is on the keyboard with two joiners' controllers bound.
// The one team must keep a place for Player 1: one team of two, full of joiners, would refuse
// the press and the forced bind of place P1.
console.log('after the race: Player 1 picks a controller up');
{
  const { page, pads } = await openVersus(['xbox']);
  await join(pads, 'dualsense');
  await join(pads, 'switchpro');
  await startRace(page);
  await page.evaluate(() => { const m = window.__controllerManager; m.unbindPlayerControllerSlot(m.playerControllerSlots.find((s) => s.id === 'P1'), { reason: 'unavailable' }); });
  await sleep(300);
  await page.evaluate(() => window._game._returnToLobby());
  await page.waitForFunction(() => window._game.state === 'lobby', { timeout: 30000 });
  await sleep(1200);
  const labTeams = () => page.evaluate(() => { const m = window.__controllerManager; return { limits: [m.maxTeams, m.maxPlayersPerTeam], teams: m.teams.map((t) => t.players.map((p) => p.playerControllerSlots.map((s) => s.id).join('+'))), slots: m.playerControllerSlots.map((s) => s.id).sort() }; });
  let lab = await labTeams();
  check(lab.limits.join() === '1,2' && JSON.stringify(lab.slots) === '["P2","P3"]', 'VS-01c back in the lobby: one team of two, and both joiners kept their slots', lab);
  check(JSON.stringify(lab.teams) === '[["P2"],["P3"]]', 'VS-01c the one team holds one joiner and keeps a place for Player 1; the other stays on team 2', lab);
  // (a) a press on a free controller is Player 1's, in place P1
  // Lab #196 (owner): Player 1 left, so the "left" prompt is up: only the confirm button joins.
  await pads.tap(0, 'A', 200);
  await page.waitForFunction(() => window.__controllerManager.playerControllerSlots.some((s) => s.id === 'P1'), { timeout: 8000 }).catch(() => {});
  lab = await labTeams();
  const p1Pad = await page.evaluate(() => ({ index: window._game.input.gamepadIndex, connected: window._game.input.gamepadConnected }));
  check(lab.slots.includes('P1') && p1Pad.index === 0 && p1Pad.connected, 'VS-01c (a) a press on a free controller binds it for Player 1 in place P1', { lab, p1Pad });
  check(JSON.stringify(lab.teams[0]) === '["P1","P2"]', 'VS-01c Player 1 is first on the one team, with the joiner it kept', lab);
  // (b) the lobby's forced bind of place P1 (the local second player's detection runs it).
  // Lab #196 (owner): Player 1 (the host) leaving shows the "left" prompt, and taking Player 1
  // then is explicit: the forced bind waits; the free controller's A takes the host and P1.
  await page.evaluate(() => { const m = window.__controllerManager; m.unbindPlayerControllerSlot(m.playerControllerSlots.find((s) => s.id === 'P1'), { reason: 'game' }); });
  await sleep(300);
  const waits = await page.evaluate(() => { const m = window.__controllerManager; window._game.lobby._detectLocalP2State(); return { prompt: m.hostPrompt && m.hostPrompt.reason, p1: m.playerControllerSlots.some((s) => s.id === 'P1') }; });
  check(waits.prompt === 'left' && !waits.p1, 'VS-01c (b) Player 1 left: the "left" prompt, and the forced bind of place P1 waits (lab #196: taking it is explicit)', waits);
  await pads.tap(0, 'A', 200);
  await page.waitForFunction(() => window.__controllerManager.playerControllerSlots.some((s) => s.id === 'P1'), { timeout: 8000 }).catch(() => {});
  await sleep(600);
  const forced = await page.evaluate(() => {
    const l = window._game.lobby, m = window.__controllerManager;
    const st = l._detectLocalP2State();
    const p1 = m.playerControllerSlots.find((s) => s.id === 'P1');
    const kept = m.teams[0].players.map((p) => p.playerControllerSlots[0]).find((s) => s && s.id !== 'P1');
    return { p1: p1 ? p1.gamepadIndex : null, kept: kept ? { place: kept.id, pad: kept.gamepadIndex } : null,
      second: st ? { available: st.available, pad: st.gpIndex ?? null, via: st.via || null } : null };
  });
  check(forced.p1 === 0, 'VS-01c (b) the free controller’s A puts it in place P1', forced);
  // (c) the joiner kept on the team is the controller offered as the local second player
  check(forced.second && forced.second.available && forced.kept && forced.kept.place === 'P2' && forced.second.pad === forced.kept.pad, 'VS-01c (c) the joiner kept on the one team (place P2) is the controller offered as the local second player', forced);
  lab = await labTeams();
  check(JSON.stringify(lab.teams) === '[["P1","P2"],["P3"]]' && JSON.stringify(lab.slots) === '["P1","P2","P3"]', 'VS-01c the team is Player 1 and that joiner; the third controller still has its slot on team 2', lab);
  await page.close();
}

// ── VB-01..03 each team rides its own bike (Pete, 2026-11-09) ──
console.log('team bikes');
{
  const { page, pads } = await openVersus(['xbox']);
  const second = await join(pads, 'dualsense');
  const bikes = () => page.evaluate(() => ({
    a: document.querySelector('#versus-bike-a .room-bike-name').textContent, b: document.querySelector('#versus-bike-b .room-bike-name').textContent,
    shown: !document.getElementById('versus-bike-a').hidden && !document.getElementById('versus-bike-b').hidden,
    keys: { ...window._game.lobby._versusBikes }, teams: window._game.lobby._versusPlayers.map((p) => p.team) }));
  const b0 = await bikes();
  check(b0.shown && b0.a === 'Ocean Breeze' && b0.b === 'Cherry Bomb', 'VB-01: each team shows its bike, its team paint to start', b0);
  await page.evaluate(() => window._game.lobby._bikeNext());   // P1's RB (the lobby's bumper handler)
  const b1 = await bikes();
  check(b1.keys.A !== 'bike_blue' && b1.keys.B === 'bike_red', "VB-02: P1's RB changes P1's team's bike only", b1);
  await pads.tap(second, 'RB');
  const b2 = await bikes();
  check(b2.keys.B !== 'bike_red' && b2.keys.A === b1.keys.A, "VB-02: the other team's captain changes their team's bike with their own RB", b2);
  const walk = await page.evaluate(() => { const l = window._game.lobby; const seen = []; for (let k = 0; k < l._presetKeys.length; k++) { l._cycleVersusBike('A', 1); seen.push(l._versusBikes.A); } return seen; });
  check(!walk.includes('gold_standard') && !walk.includes('time_warp'), 'VB-02: reward bikes not earned are skipped', walk);
  await page.evaluate(async () => {
    const { ACHIEVEMENTS } = await import('/js/achievement-defs.js');
    const a = window._game.lobby._achievements; for (const d of ACHIEVEMENTS) a._earned.set(d.id, { id: d.id, earnedAt: 1 });
    const l = window._game.lobby; let k = 0; while (l._versusBikes.A !== 'gold_standard' && k++ < 40) l._cycleVersusBike('A', 1);
    l._versusBikes.B = 'bike_green'; l._syncRoomBikeRows();
  });
  const b3 = await bikes();
  check(b3.keys.A === 'gold_standard' && /Gold Standard/.test(b3.a), 'VB-02: earned, a team can pick a reward bike', b3);
  await startRace(page);
  const rigs = await page.evaluate(() => window._game.versusRigs.map((r) => ({ path: r.bike._modelPath, tag: !!r.bike.group.getObjectByName('teamTag'),
    frame: (() => { let c = null; r.bike.group.traverse((o) => { if (!c && o.isMesh && o.material && o.material.color && /frame|Cylinder/i.test(o.name)) c = o.material.color.getHexString(); }); return c; })() })));
  check(/gold_standard_tandem\.glb$/.test(rigs[0].path) && /goose_tandem\.glb$/.test(rigs[1].path), 'VB-03: team A races the Gold Standard, team B its painted tandem', rigs);
  check(rigs.every((r) => r.tag), 'VB-03: each bike carries its team-colour tag', rigs);
  await h.shot(page, 'vb03-race');
  await page.close();
}

await h.finish();
