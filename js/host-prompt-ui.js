// @ts-check
// ============================================================
// host-prompt-ui — the host prompt for a controller that is not Player 1's phone (lab #196)
// ============================================================
//
// The lab decides when the host prompt shows (controller-core 0.16:
// 'host-prompt-changed', mgr.hostPrompt): the host's controller has been
// Unavailable for 10 s (HOST_PROMPT_AFTER_UNAVAILABLE_MS), or the host left, and
// only while another controller that could take the role is here. When the host
// was on Player 1's phone, Player 1's phone panel shows it with the phone's QR
// (phone-pad-ui, as in #909). For every other controller (a DualSense that
// disconnects, a Steam Controller switched off) this panel says so.
//
// Taking the role is explicit (owner): the confirm button (A; ✕ on PlayStation)
// on another controller, or "Become host" on a phone controller. The words name
// that button for the controllers present (hostPromptText).
//
// It is a `.phone-qr-panel` so the lobby and the game skip their own pad polling
// while it is up. On the "unavailable" prompt DONE has the focus, and DONE, Escape
// (and a pad's back or Start, game.js) close it. The "left" prompt has no DONE: it
// stays until someone takes the role. Mid-ride (`low`) the card sits low on the
// screen so the disconnect pause above it still reads. Sized for a TV (1920x1080)
// and a phone held sideways (844x390).
// ============================================================

const CSS = `
#host-prompt-panel { position: fixed; inset: 0; z-index: 9000; display: none;
  align-items: center; justify-content: center; background: var(--uf-color-scrim, rgba(0,0,0,.6)); }
#host-prompt-panel.open { display: flex; }
/* One focus only: while the card is up the screen under it (the disconnect pause, a menu) shows no pad focus ring. */
body:has(#host-prompt-panel.open) .gamepad-focus:not(#host-prompt-panel *) { outline: none !important; box-shadow: none !important; }
#host-prompt-panel.low { align-items: flex-end; padding-bottom: 3vh; background: transparent; pointer-events: none; }
#host-prompt-panel.low .hpp-card { pointer-events: auto; box-shadow: 0 0 0 2px var(--uf-color-accent, #44ff66), 0 10px 40px rgba(0,0,0,.6); }
#host-prompt-panel .hpp-card { background: var(--uf-color-surface, #1a1a2e); color: var(--uf-color-fg, #fff);
  border: 1px solid var(--uf-color-line-soft, rgba(255,255,255,.16)); border-radius: 16px;
  padding: 22px 26px; width: min(92vw, 460px); text-align: center; display: flex; flex-direction: column; gap: 14px; }
#host-prompt-panel .hpp-text { display: flex; flex-direction: column; gap: 8px; }
#host-prompt-panel h2 { font-size: 20px; letter-spacing: 1px; margin: 0; }
#host-prompt-panel .hpp-status { font-size: 16px; line-height: 1.4; color: var(--uf-color-fg-muted, #8a93a6); }
#host-prompt-panel .hpp-status b { color: var(--uf-color-fg, #fff); }
#host-prompt-panel .hpp-row { display: flex; gap: 10px; justify-content: center; }
#host-prompt-panel .hpp-row[hidden] { display: none; }
@media (min-height: 900px) and (min-width: 1400px) {
  #host-prompt-panel .hpp-card { width: min(60vw, 720px); padding: 34px 40px; gap: 22px; }
  #host-prompt-panel h2 { font-size: 30px; }
  #host-prompt-panel .hpp-status { font-size: 24px; }
  #host-prompt-panel.low .hpp-card { width: min(70vw, 900px); padding: 22px 34px; gap: 14px; }
}
@media (max-height: 520px) {
  #host-prompt-panel .hpp-card { max-height: calc(100vh - 16px); overflow-y: auto; padding: 12px 18px; gap: 8px; }
  #host-prompt-panel h2 { font-size: 16px; }
  #host-prompt-panel .hpp-status { font-size: 13px; }
  #host-prompt-panel.low { padding-bottom: 6px; }
  /* Mid-ride on a phone: one low strip (words left, DONE right) under the disconnect pause's buttons. */
  #host-prompt-panel.low .hpp-card { width: min(96vw, 780px); padding: 6px 12px; gap: 12px; max-height: 30vh;
    flex-direction: row; align-items: center; text-align: left; }
  #host-prompt-panel.low .hpp-text { gap: 2px; flex: 1; }
  #host-prompt-panel.low h2 { font-size: 14px; }
  #host-prompt-panel.low .hpp-status { font-size: 12px; line-height: 1.3; }
}
`;

/**
 * The confirm button's label for the controllers that could take the role: ✕ for PlayStation,
 * A for every other family. Both when both are here. (Same rule as the lab UI kit's confirmLabelFor.)
 * @param {string[]} families  glyph families (controller.identity.glyphFamily)
 */
export function confirmLabelFor(families = []) {
  /** @type {string[]} */
  const labels = [];
  for (const f of families) {
    if (f === 'keyboard') continue;
    const l = f === 'playstation' ? '✕' : 'A';
    if (!labels.includes(l)) labels.push(l);
  }
  return labels.length ? labels.join(' or ') : 'A';
}

/**
 * The prompt's words, per case (owner: they must say what happens).
 * @param {{ reason?: 'unavailable'|'left', who?: string, device?: 'controller'|'phone',
 *   target?: string|null, confirm?: string, phones?: boolean, versusRace?: boolean }} o
 *   who: the host ('Player 1'); device: what it was on; target: the place a taker moves into
 *   ('Player 1'), or null (it leads from its own place); confirm: the confirm label (A, ✕);
 *   phones: a phone controller is here (it has a Become host button); versusRace: riders keep
 *   their bikes (a rider leads from its own place, a spare controller takes the target)
 * @returns {{ title: string, status: string }}
 */
export function hostPromptText({ reason = 'unavailable', who = 'Player 1', device = 'controller', target = 'Player 1', confirm = 'A', phones = false, versusRace = false } = {}) {
  const phone = phones ? ', or tap Become host on a phone controller' : '';
  let take;
  if (versusRace && target) take = `press ${confirm} on a spare controller to play as ${target}, or on a rider’s controller to lead the game${phone}`;
  else if (target) take = `press ${confirm} on ${reason === 'left' ? 'a' : 'another'} controller to play as ${target}${phone}`;
  else take = `press ${confirm} on ${reason === 'left' ? 'a' : 'another'} controller to lead the game${phone}`;
  if (reason === 'left') {
    const scan = device === 'phone' ? ' Or scan the code to use your phone as a controller.' : '';
    return { title: `🎮 ${who.toUpperCase()} LEFT`, status: `${who} left. ${take.charAt(0).toUpperCase()}${take.slice(1)}.${scan}` };
  }
  const what = device === 'phone' ? 'phone controller' : 'controller';
  const again = device === 'phone' ? 'Connect the phone again (scan the code)' : 'Connect it again';
  return { title: device === 'phone' ? '📱 PHONE DISCONNECTED' : '🎮 CONTROLLER DISCONNECTED', status: `${who}’s ${what} disconnected. ${again}, or ${take}.` };
}

/**
 * @param {{ onDone?: () => void }} [hooks]  onDone: DONE / Escape on the "unavailable" prompt
 */
export function installHostPromptUI(hooks = {}) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const panel = document.createElement('div');
  panel.id = 'host-prompt-panel';
  panel.className = 'phone-qr-panel';   // the lobby and the game skip their pad polling while it is open
  panel.innerHTML = `
    <div class="hpp-card" role="alertdialog" aria-modal="true" aria-labelledby="hpp-title">
      <div class="hpp-text">
        <h2 id="hpp-title"></h2>
        <div class="hpp-status" id="hpp-status"></div>
      </div>
      <div class="hpp-row" id="hpp-row"><uf-button variant="accent" id="btn-hpp-done">DONE</uf-button></div>
    </div>`;
  document.body.appendChild(panel);
  const titleEl = /** @type {HTMLElement} */ (panel.querySelector('#hpp-title'));
  const statusEl = /** @type {HTMLElement} */ (panel.querySelector('#hpp-status'));
  const rowEl = /** @type {HTMLElement} */ (panel.querySelector('#hpp-row'));
  const doneEl = /** @type {HTMLElement} */ (panel.querySelector('#btn-hpp-done'));
  let reasonShown = /** @type {string|null} */ (null);
  const done = () => { if (reasonShown !== 'unavailable') return; api.hide(); hooks.onDone?.(); };
  const api = {
    /**
     * @param {'unavailable'|'left'} reason
     * @param {{ title: string, status: string }} text
     * @param {{ low?: boolean }} [opts]  low: mid-ride, under the disconnect pause
     */
    show(reason, text, { low = false } = {}) {
      const was = reasonShown;
      titleEl.textContent = text.title;
      statusEl.textContent = text.status;
      reasonShown = reason;
      rowEl.hidden = reason !== 'unavailable';
      panel.classList.toggle('low', !!low);
      panel.classList.add('open');
      if (reason === 'unavailable' && was !== 'unavailable') queueMicrotask(() => { try { doneEl.focus(); } catch { /* not yet */ } });
    },
    hide() { reasonShown = null; panel.classList.remove('open', 'low'); },
    get shown() { return panel.classList.contains('open'); },
    get reason() { return reasonShown; },
    get panelOpen() { return panel.classList.contains('open'); },
    /** DONE, as a pad's back / Start does it (game.js). */
    done,
  };
  doneEl.addEventListener('click', done);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && api.shown && reasonShown === 'unavailable') { e.preventDefault(); done(); }
  });
  return api;
}
