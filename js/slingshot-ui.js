// @ts-check
// ============================================================
// SLINGSHOT UI — garage, results, in-ride strip and pull meter
// ============================================================
//
// DOM only; every number comes from js/slingshot.js. Each render returns the
// buttons in focus order so game.js can hand them to the overlay FocusController.

import { UPGRADES, upgradeCost, stageGoal, upgradeGain } from './slingshot.js';
import { coinMultiplier, canRebuild, REBUILD_BONUS, REBUILD_CAP } from './wallet.js';

const $ = id => document.getElementById(id);
const fmt = n => Math.floor(n).toLocaleString('en-US');
export const COIN = '🪙';

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}

// A kit button (shared/ui uf-button): the host element is the button, so the
// click wiring, textContent writes and focus-controller handling below are unchanged.
function btn(variant, html, cls) {
  const b = el('uf-button', cls, html);
  b.setAttribute('variant', variant);
  return b;
}

/**
 * The garage — one for every mode (#400 D4): the wallet every ride pays into,
 * the upgrades it buys, and (from the Slingshot) the next launch.
 *
 * save:   the Slingshot save (stage, best)        wallet: js/wallet.js
 * opts: {
 *   standalone   opened from the lobby: no stage LAUNCH, BACK instead of LOBBY
 *   lock         js/slingshot.js · stageLock() for the current stage, or null
 *   todays       { best, runs, warp? } when the Daily Launch is offered, else null (warp: #611 days ahead)
 *   canWishlist  show the WISHLIST button on the demo's end
 *   replay       at the demo's end: the stage LAUNCH replays (m9), else null
 *   rebuildOffered  false hides Rebuild (the demo, m9)
 *   onBuy(id) onLaunch() onLobby() onToday() onRebuild() onGoRide(levelId) onWishlist()
 * }
 * Returns buttons in focus order: launch (or the lock's action), Today's
 * Launch, upgrades, rebuild, lobby. Upgrade buttons carry data-up="<id>".
 */
export function renderGarage(save, wallet, opts = {}) {
  const { standalone = false, lock = null, todays = null, canWishlist = false, replay = null, rebuildOffered = true } = opts;
  // The kit sheet (#428) draws the card and headline; content goes in its body.
  const shell = $('sling-garage');
  const root = $('sling-garage-body') || shell;
  root.innerHTML = '';
  const mult = coinMultiplier(wallet);
  const rebuilt = wallet.rebuilds ? ` <span class="sling-badge sling-rebuilds" title="Bike rebuilds">🔧×${wallet.rebuilds}</span>` : '';
  const gSheet = /** @type {any} */ ($('sling-garage-sheet'));
  if (gSheet) {
    gSheet.heading = '🛠️ Garage';
    // #459: a dismissible sheet (B / Esc / Close = BACK) is opened here and
    // closed by hideGarage(), never left `open` in the markup — an open
    // dismissible sheet, even in a hidden wrapper, would take every Esc.
    gSheet.open = true;
    if (rebuilt) root.appendChild(el('div', null, rebuilt.trim()));   // the rebuild badge, under the headline
  } else root.appendChild(el('h2', null, `🛠️ GARAGE${rebuilt}`));
  root.appendChild(el('div', 'sling-wallet', `${COIN} ${fmt(wallet.coins)} Tandem Tokens`));
  const multLine = `Slingshot pays ×${mult.toFixed(2)}`;
  root.appendChild(el('div', 'sling-sub', standalone
    ? `${multLine}.<br>Ride anything to earn Tandem Tokens; spend them here on the Slingshot.`
    : `Stage ${save.stage}: reach <b>${fmt(stageGoal(save.stage))} m</b>` +
      ` · best ${fmt(save.best)} m · ${multLine}<br>` +
      'Touch and drag back (or pull the left stick back) to stretch the slingshot, ' +
      'left or right to aim, and let go. ' +
      'Then steer: sweep the Tandem Tokens, do not crash, and reset any time to go ' +
      'back to the slingshot.'));

  const buttons = [];
  const top = el('div', 'sling-buttons');
  if (!standalone && lock) {
    top.appendChild(el('div', 'sling-lock', `🔒 Stage ${save.stage}: ${lock.label}`));
    if (lock.kind === 'demo') {
      if (canWishlist) {
        const w = btn('accent', '&#9829; WISHLIST ON STEAM', 'cta-btn');
        w.addEventListener('click', () => opts.onWishlist && opts.onWishlist());
        top.appendChild(w);
        buttons.push(w);
      }
      if (replay) {
        const again = btn('primary', `LAUNCH · REPLAY STAGE ${replay}`);
        again.addEventListener('click', () => opts.onLaunch && opts.onLaunch());
        top.appendChild(again);
        buttons.push(again);
      }
    } else if (lock.level) {
      const go = btn('accent', `${lock.kind === 'daily' ? 'TAKE THE DAILY RIDE' : "RIDE GRANDMA'S"} →`);
      go.addEventListener('click', () => opts.onGoRide && opts.onGoRide(lock.level));
      top.appendChild(go);
      buttons.push(go);
    }
  } else if (!standalone) {
    const launch = btn('accent', 'LAUNCH!');
    launch.addEventListener('click', () => opts.onLaunch && opts.onLaunch());
    top.appendChild(launch);
    buttons.push(launch);
  }
  if (todays) {
    const t = btn('primary', `📅 DAILY LAUNCH${todays.warp > 0 ? ` ⏳ +${todays.warp}` : ''}${todays.best ? ` · best ${fmt(todays.best)} m` : ''}`);
    t.addEventListener('click', () => opts.onToday && opts.onToday());
    top.appendChild(t);
    buttons.push(t);
    if (todays.warpOffered) {   // #840 · Launch Week: the day can be warped from here too
      const fwd = btn('primary', todays.warpMore ? '⏩ Warp to tomorrow' : `⏳ Limit: ${todays.warpMax} days ahead`);
      fwd.dataset.warp = 'forward';
      fwd.setAttribute('aria-disabled', todays.warpMore ? 'false' : 'true');
      fwd.addEventListener('click', () => opts.onWarp && opts.onWarp(true));
      top.appendChild(fwd);
      buttons.push(fwd);
      if (todays.warp > 0) {
        const back = btn('primary', '↩ Back to today');
        back.dataset.warp = 'back';
        back.addEventListener('click', () => opts.onWarp && opts.onWarp(false));
        top.appendChild(back);
        buttons.push(back);
      }
    }
  }
  if (top.childNodes.length) root.appendChild(top);

  const list = el('div', 'sling-list');
  for (const u of UPGRADES) {
    const lvl = wallet.lv[u.id] || 0;
    const maxed = lvl >= u.max;
    const price = maxed ? 0 : upgradeCost(u, lvl);
    // What the next level actually does, so a purchase visibly helps (D5).
    const gain = maxed ? '' : (u.id === 'magnet'
      ? '+0.25× Slingshot pay'
      : `+${fmt(upgradeGain(wallet.lv, u.id))} m`);
    // A kit row card (shared/ui uf-card layout=row, #428): icon | name, what it
    // does, level pips | price and gain. `locked` = maxed or not affordable.
    const b = /** @type {any} */ (document.createElement('uf-card'));
    b.className = 'sling-up';
    Object.assign(b, {
      layout: 'row', icon: u.icon, heading: u.name, description: u.desc, level: lvl, levelMax: u.max,
      meta: maxed ? 'MAX' : `${COIN} ${fmt(price)}`, metaDetail: gain,
      locked: maxed || wallet.coins < price,
    });
    b.dataset.up = u.id;
    b.addEventListener('click', () => opts.onBuy && opts.onBuy(u.id));
    list.appendChild(b);
    buttons.push(b);
  }
  root.appendChild(list);

  // Prestige (D11c): only once everything is maxed. Two presses — it resets.
  if (rebuildOffered && canRebuild(wallet)) {
    // B5: the bonus stops growing at REBUILD_CAP rebuilds — say so rather than hide the button.
    const capped = (wallet.rebuilds || 0) >= REBUILD_CAP;
    const label = capped
      ? `🔧 REBUILD THE BIKE · bonus maxed at +${Math.round(REBUILD_BONUS * REBUILD_CAP * 100)}%, adds nothing more`
      : `🔧 REBUILD THE BIKE · +${Math.round(REBUILD_BONUS * 100)}% Slingshot pay forever`;
    const r = btn('primary', label, 'sling-rebuild');
    let armed = false;
    r.addEventListener('click', () => {
      if (!armed) { armed = true; r.textContent = 'PRESS AGAIN: upgrades back to 0 except the Token multiplier; tokens + stages kept'; return; }
      opts.onRebuild && opts.onRebuild();
    });
    const box = el('div', 'sling-buttons');
    box.appendChild(r);
    root.appendChild(box);
    buttons.push(r);
  }

  const lobby = btn('primary', standalone ? '← BACK' : 'LOBBY');
  lobby.addEventListener('click', () => opts.onLobby && opts.onLobby());
  const bottom = el('div', 'sling-buttons');
  bottom.appendChild(lobby);
  root.appendChild(bottom);
  buttons.push(lobby);

  shell.classList.add('visible');
  return buttons;
}

export function hideGarage() {
  $('sling-garage').classList.remove('visible');
  const gSheet = /** @type {any} */ ($('sling-garage-sheet'));
  if (gSheet && gSheet.open) gSheet.close('api');   // 'api': the game closed it, not the player (slingshot-mode.js listens)
}

const CAUSE = {
  stall: 'You rolled to a stop',
  crash: 'Chaos! You crashed',
  goal: 'Stage goal reached!',
};

/**
 * One launch's payout. Returns its buttons in focus order.
 * extra: { daily, lock, canWishlist } — `daily` for Today's Launch; `lock` is
 * the NEXT stage's lock (js/slingshot.js · stageLock), shown instead of
 * LAUNCH AGAIN; its kind 'demo' is the demo's end, with the WISHLIST button.
 */
export function renderResults({ cause, score, run, save, wallet, stageCleared, daily = false, lock = null, canWishlist = false, duo = null },
                              { onAgain, onGarage, onLobby, onWishlist, onGoRide }) {
  const shell = $('sling-results');
  const root = $('sling-results-body') || shell;
  root.innerHTML = '';
  const title = daily && cause === 'goal' ? 'Daily Launch: all the way!' : (CAUSE[cause] || CAUSE.stall);
  const rSheet = /** @type {any} */ ($('sling-results-sheet'));
  if (rSheet) rSheet.heading = title; else root.appendChild(el('h2', null, title));
  root.appendChild(el('div', 'sling-big', `${fmt(score.distance)} m`));
  const badges = el('div');
  if (score.isRecord) badges.appendChild(el('span', 'sling-badge', daily ? "TODAY'S BEST" : duo ? 'NEW PAIR BEST' : 'NEW RECORD'));
  if (stageCleared) badges.appendChild(el('span', 'sling-badge', `STAGE ${save.stage - 1} CLEARED`));
  root.appendChild(badges);
  root.appendChild(el('div', 'sling-sub', (daily ? '📅 Daily Launch · ' : '') + `Top speed ${Math.round(run.topSpeed * 3.6)} km/h`));

  if (duo) {   // #931: the reason, and what there is to beat
    const near = !score.isRecord && duo.before ? `Pair best ${fmt(duo.before)} m · ${fmt(duo.before - score.distance)} m short` : '';
    root.appendChild(el('div', 'sling-sub sling-duo-line', [duo.text, near].filter(Boolean).join(' · ')));
  }

  const rows = el('div', 'sling-rows');
  const row = (label, v, cls = 'row') => rows.appendChild(el('div', cls, `<span>${label}</span><span>${v}</span>`));
  row('Distance', `${COIN} ${fmt(score.distPay)}`);
  row(`Tokens (${run.coins})`, `${COIN} ${fmt(score.coinPay)}`);
  if (score.recordPay) row(daily ? "Beat today's best" : 'Record bonus', `${COIN} ${fmt(score.recordPay)}`);
  if (score.stagePay) row('Stage bonus', `${COIN} ${fmt(score.stagePay)}`);
  if (score.potPay) row('Pot of gold', `${COIN} ${fmt(score.potPay)}`);
  if (score.airPay) row(`Big air (${run.bigAirs})`, `${COIN} ${fmt(score.airPay)}`);
  if (score.multiplier !== 1) row('Multiplier', `×${score.multiplier.toFixed(2)}`);
  row('Earned', `${COIN} ${fmt(score.total)}`, 'row total');
  root.appendChild(rows);
  root.appendChild(el('div', 'sling-wallet', `Wallet: ${COIN} ${fmt(wallet.coins)}`));

  const box = el('div', 'sling-buttons');
  const out = [];
  const mk = (label, variant, fn, cls) => { const b = btn(variant, label, cls); b.addEventListener('click', fn); box.appendChild(b); out.push(b); return b; };
  if (lock) {
    box.appendChild(el('div', 'sling-lock', lock.kind === 'demo'
      ? `🎉 ${lock.label}` : `🔒 Next stage: ${lock.label}`));
    if (lock.kind === 'demo') {
      if (canWishlist) mk('&#9829; WISHLIST ON STEAM', 'accent', () => onWishlist && onWishlist(), 'cta-btn');
      mk('LAUNCH AGAIN', 'primary', onAgain);   // m9: the demo replays its last stage
    } else if (lock.level) {
      mk(`${lock.kind === 'daily' ? 'TAKE THE DAILY RIDE' : "RIDE GRANDMA'S"} →`, 'accent', () => onGoRide && onGoRide(lock.level));
    }
  } else {
    mk('LAUNCH AGAIN', 'accent', onAgain);
  }
  mk('GARAGE', 'primary', onGarage);
  mk('LOBBY', 'primary', onLobby);
  root.appendChild(box);
  shell.classList.add('visible');
  // The tap that skipped the tally must not land on LAUNCH AGAIN.
  shell.style.pointerEvents = 'none';
  setTimeout(() => { shell.style.pointerEvents = ''; }, 400);
  return out;
}

export function hideResults() { $('sling-results').classList.remove('visible'); }

// ---- In-ride ------------------------------------------------

let _hudText = '';
/** A Tandem Token was grabbed: bump the counter and float the payout up from it. */
export function coinPop(amount) {
  const c = document.querySelector('#sling-hud .sling-coins');
  if (c) { c.classList.remove('pop'); void /** @type {HTMLElement} */ (c).offsetWidth; c.classList.add('pop'); }
  const f = document.createElement('div');
  f.className = 'sling-coin-float';
  f.textContent = `+${amount} ${COIN}`;
  document.body.appendChild(f);
  setTimeout(() => f.remove(), 900);
}

/**
 * goal: the stage goal, or null on Today's Launch, where `best` is the day's best.
 * stage / stages: the stage being flown and how many have their own goal ("STAGE 3 / 7"; past the table the last
 * goal repeats, so it reads "STAGE 9"). Pete, Steam playtest 2026-11-07: the stage was hidden.
 */
export function stageLabel(stage, stages) {
  if (!stage) return '';
  return stages && stage <= stages ? `STAGE ${stage} / ${stages}` : `STAGE ${stage}`;
}

export function updateHud({ coins, distance, goal, best = 0, stage = null, stages = 0 }) {
  const hud = $('sling-hud');
  // Built once, then only the text changes — rebuilding the spans would cut
  // the coin counter's pop animation off on the frame it starts.
  if (!hud.querySelector('.sling-coins')) {
    hud.innerHTML = '<span class="sling-stage"></span><span class="sling-coins"></span><span class="sling-togo"></span>'
      + '<span class="sling-goalbar"><i></i></span>';
  }
  const st = goal != null ? stageLabel(stage, stages) : '';
  const text = goal != null
    ? `${COIN} ${coins}|🏁 ${fmt(Math.max(0, goal - distance))} m to go|${st}`
    : `${COIN} ${coins}|📅 ${fmt(distance)} m${best ? ` · best ${fmt(best)} m` : ''}|`;
  if (text !== _hudText) {
    const [c, g, s] = text.split('|');
    hud.querySelector('.sling-coins').textContent = c;
    hud.querySelector('.sling-togo').textContent = g;
    const se = hud.querySelector('.sling-stage');
    se.textContent = s;
    se.hidden = !s;
    _hudText = text;
  }
  const bar = hud.querySelector('.sling-goalbar');
  bar.hidden = goal == null;
  if (goal != null) bar.firstChild.style.width = `${Math.round(100 * Math.min(1, Math.max(0, distance) / goal))}%`;
  hud.classList.add('visible');
}

export function hideHud() {
  $('sling-hud').classList.remove('visible');
  _hudText = '';
}

let _predictText = null;
/** The pull meter, and while pulling, how far this launch should roll. */
export function showPull(pull, { predicted = 0, best = 0 } = {}) {
  const p = $('sling-pull');
  p.classList.add('visible');
  p.classList.toggle('pulling', pull > 0);   // the words are for before you touch it
  p.querySelector('i').style.width = `${Math.round(pull * 100)}%`;
  const text = pull > 0 ? `≈ ${fmt(predicted)} m${best ? ` · best ${fmt(best)} m` : ''}` : '';
  if (text !== _predictText) {
    const el = p.querySelector('.sling-predict');
    if (el) el.textContent = text;
    _predictText = text;
  }
}

/**
 * #931 · co-op: each player's own pull, side by side. null hides it.
 * @param {number[]|null} pulls  @param {boolean[]} [released]
 */
export function showDuo(pulls, released = [false, false]) {
  const box = $('sling-duo');
  if (!box) return;
  $('sling-pull').classList.toggle('duo', !!pulls);
  box.hidden = !pulls;
  if (!pulls) return;
  box.querySelectorAll('.sling-duo-side').forEach((s, i) => {
    s.querySelector('i').style.width = `${Math.round(pulls[i] * 100)}%`;
    s.classList.toggle('released', !!released[i]);
  });
}

export function hidePull() { $('sling-pull').classList.remove('visible'); }

/** Power readout floating ~90 px above the dragging finger, out from under the thumb. */
export function showFinger(x, y, pull, predicted) {
  const f = $('sling-finger');
  if (!f) return;
  f.textContent = `${Math.round(pull * 100)}% · ≈ ${fmt(predicted)} m`;
  f.style.left = `${Math.round(x)}px`;
  f.style.top = `${Math.round(Math.max(8, y - 90))}px`;
  f.classList.add('visible');
}

export function hideFinger() { const f = $('sling-finger'); if (f) f.classList.remove('visible'); }

/** After the first launch the words go; the meter stays. */
export function markLearned() { $('sling-pull').classList.add('learned'); }

let _toastTimer = null;
/** A short centred message (e.g. a cancelled pull). */
export function toast(text) {
  const t = $('sling-toast');
  if (!t) return;
  t.textContent = text;
  t.classList.add('visible');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => t.classList.remove('visible'), 1100);
}

// ---- End of the ride: the distance, then the coins it earns ---------------

let _tally = null;

/**
 * The end-of-ride signal: the metres count up, then turn into the Chaos
 * Coins they pay. `onTick(kind)` fires as the numbers roll ('m' / 'coin') for
 * sound; `onDone` fires once, after ~2.5 s or on a tap/click/key.
 */
export function showTally({ distance, coins, label = '' }, { onTick = (/** @type {string} */ _kind) => {}, onDone = () => {} } = {}) {
  hideTally();
  const root = $('sling-tally');
  root.innerHTML =
    (label ? `<div class="tally-label">${label}</div>` : '') +
    '<div class="tally-dist"><span class="tally-m">0</span> m</div>' +
    `<div class="tally-coins">+<span class="tally-c">0</span> ${COIN}</div>` +
    '<div class="tally-skip">tap to continue</div>';
  root.classList.add('visible');
  const mEl = root.querySelector('.tally-m'), cEl = root.querySelector('.tally-c'), coinRow = root.querySelector('.tally-coins');
  const DIST_S = 1.1, COIN_S = 0.7, HOLD_S = 0.7;
  const t0 = performance.now();
  let lastM = -1, lastC = -1, done = false, raf = 0;
  const finish = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    window.removeEventListener('pointerdown', finish, true);
    window.removeEventListener('keydown', finish, true);
    onDone();
  };
  const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
  const frame = () => {
    const t = (performance.now() - t0) / 1000;
    const m = Math.round(distance * ease(t / DIST_S));
    if (m !== lastM) { mEl.textContent = fmt(m); if (Math.floor(m / 25) !== Math.floor(lastM / 25)) onTick('m'); lastM = m; }
    if (t >= DIST_S) {
      coinRow.classList.add('shown');
      const c = Math.round(coins * ease((t - DIST_S) / COIN_S));
      if (c !== lastC) { cEl.textContent = fmt(c); if (Math.floor(c / 10) !== Math.floor(lastC / 10)) onTick('coin'); lastC = c; }
    }
    if (t >= DIST_S + COIN_S + HOLD_S) { finish(); return; }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  // A tap skips to the results, which carry the same totals (and more).
  setTimeout(() => {
    window.addEventListener('pointerdown', finish, true);
    window.addEventListener('keydown', finish, true);
  }, 300);
  _tally = { finish };
}

export function hideTally() {
  const root = $('sling-tally');
  if (root) root.classList.remove('visible');
  _tally = null;
}
