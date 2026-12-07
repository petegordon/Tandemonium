// @ts-check
// ============================================================
// host-prompt-ui — the host prompt for a controller that is not a phone (lab #196)
// ============================================================
//
// The lab decides when the host prompt shows (controller-core 0.16:
// 'host-prompt-changed', mgr.hostPrompt): the host's controller has been
// Unavailable for 10 s (HOST_PROMPT_AFTER_UNAVAILABLE_MS), or the host left
// while another player stays. When the host was on a phone, Player 1's phone
// panel shows it with the phone's QR (phone-pad-ui, as in #909). For every
// other controller (a DualSense that disconnects, a Steam Controller switched
// off) this panel says so: connect it again, or press a button on a controller
// (the lab makes that player the host, and the game moves it into Player 1).
//
// It is a `.phone-qr-panel` so the lobby and the game skip their own pad
// polling while it is up (a press here is the host's, not a menu press). No key
// and no pad button closes it; DONE does (the game calls mgr.dismissHostPrompt()).
// Sized for a TV (1920x1080) and a phone held sideways (844x390).
// ============================================================

const CSS = `
#host-prompt-panel { position: fixed; inset: 0; z-index: 9000; display: none;
  align-items: center; justify-content: center; background: var(--uf-color-scrim, rgba(0,0,0,.6)); }
#host-prompt-panel.open { display: flex; }
#host-prompt-panel .hpp-card { background: var(--uf-color-surface, #1a1a2e); color: var(--uf-color-fg, #fff);
  border: 1px solid var(--uf-color-line-soft, rgba(255,255,255,.16)); border-radius: 16px;
  padding: 22px 26px; width: min(92vw, 420px); text-align: center; display: flex; flex-direction: column; gap: 14px; }
#host-prompt-panel h2 { font-size: 20px; letter-spacing: 1px; margin: 0; }
#host-prompt-panel .hpp-status { font-size: 16px; line-height: 1.4; color: var(--uf-color-fg-muted, #8a93a6); }
#host-prompt-panel .hpp-row { display: flex; gap: 10px; justify-content: center; }
@media (min-height: 900px) and (min-width: 1400px) {
  #host-prompt-panel .hpp-card { width: min(60vw, 680px); padding: 34px 40px; gap: 22px; }
  #host-prompt-panel h2 { font-size: 30px; }
  #host-prompt-panel .hpp-status { font-size: 24px; }
}
@media (max-height: 520px) {
  #host-prompt-panel .hpp-card { max-height: calc(100vh - 16px); overflow-y: auto; padding: 12px 18px; gap: 8px; }
  #host-prompt-panel h2 { font-size: 16px; }
  #host-prompt-panel .hpp-status { font-size: 13px; }
}
`;

/**
 * The prompt's words. `who` is the host's player label ('Player 1').
 * @param {'unavailable'|'left'} reason @param {string} [who]
 */
export function hostPromptText(reason, who = 'Player 1') {
  if (reason === 'left') {
    return { title: `🎮 ${who.toUpperCase()} LEFT`, status: `${who} left. Press a button on a controller to play as Player 1.` };
  }
  return { title: '🎮 CONTROLLER DISCONNECTED', status: `${who}’s controller disconnected. Connect it again, or press a button on a controller to play as Player 1.` };
}

/**
 * @param {{ onDone?: () => void }} [hooks]  onDone: DONE was pressed (the game dismisses the lab's prompt)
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
      <h2 id="hpp-title"></h2>
      <div class="hpp-status" id="hpp-status"></div>
      <div class="hpp-row"><uf-button variant="accent" id="btn-hpp-done">DONE</uf-button></div>
    </div>`;
  document.body.appendChild(panel);
  const titleEl = /** @type {HTMLElement} */ (panel.querySelector('#hpp-title'));
  const statusEl = /** @type {HTMLElement} */ (panel.querySelector('#hpp-status'));
  let reasonShown = /** @type {string|null} */ (null);
  const api = {
    /** @param {'unavailable'|'left'} reason @param {string} [who] */
    show(reason, who) {
      const t = hostPromptText(reason, who);
      titleEl.textContent = t.title;
      statusEl.textContent = t.status;
      reasonShown = reason;
      panel.classList.add('open');
    },
    hide() { reasonShown = null; panel.classList.remove('open'); },
    get shown() { return panel.classList.contains('open'); },
    get reason() { return reasonShown; },
    get panelOpen() { return panel.classList.contains('open'); },
  };
  panel.querySelector('#btn-hpp-done')?.addEventListener('click', () => { api.hide(); hooks.onDone?.(); });
  return api;
}
