// @ts-check
// ============================================================
// phone-pad-ui — "Phone as controller" panel on the game screen (#421)
// ============================================================
//
// A button on the mode screen opens a panel with a QR for Player 1's phone
// controller and its live status. If a connected phone drops, the panel comes back
// as "Phone disconnected" (the game pauses, see game.js) and closes itself
// when the phone returns. The phone-first flow (D4) is Phase 3.
// ============================================================

import { PhonePadHost } from './phone-pad-host.js';
import qrcode from '../../shared/ui/third_party/qrcode-generator.js';   // #424: vendored, no CDN
import { HOST_PROMPT_AFTER_UNAVAILABLE_MS } from '../../shared/manager.js';

const STATUS_TEXT = {
  idle: '',
  connecting: 'Opening a connection…',
  waiting: 'Scan the code with your phone’s camera.',
  connected: 'Phone connected. Tilt to steer, tap LEFT / RIGHT to pedal.',
  error: 'Can’t reach the phone relay. Retrying…',
};

const CSS = `
#phone-pad-panel { position: fixed; inset: 0; z-index: 9000; display: none;
  align-items: center; justify-content: center; background: var(--uf-color-scrim, rgba(0,0,0,.6)); }
#phone-pad-panel.open { display: flex; }
#phone-pad-panel .ppp-card { background: var(--uf-color-surface, #1a1a2e); color: var(--uf-color-fg, #fff);
  border: 1px solid var(--uf-color-line-soft, rgba(255,255,255,.16)); border-radius: 16px;
  padding: 22px 26px; width: min(92vw, 380px); text-align: center; display: flex; flex-direction: column; gap: 12px; }
#phone-pad-panel h2 { font-size: 20px; letter-spacing: 1px; }
#phone-pad-panel .ppp-qr { background: #fff; border-radius: 10px; padding: 10px; align-self: center; line-height: 0; }
#phone-pad-panel .ppp-qr svg { width: 220px; height: 220px; }
#phone-pad-panel .ppp-link { font-size: 11px; color: var(--uf-color-fg-muted, #8a93a6); word-break: break-all; user-select: all; }
#phone-pad-panel .ppp-status { font-size: 15px; min-height: 2.6em; color: var(--uf-color-fg-muted, #8a93a6); }
#phone-pad-panel .ppp-status.ok { color: var(--uf-color-accent, #44ff66); }
#phone-pad-panel .ppp-row { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; }
/* Lab #196 · the "left" prompt has no DONE: it stays until someone takes the host. */
#phone-pad-panel.prompt-left #btn-ppp-done { display: none; }
#btn-mode-phone.phone-on { color: var(--uf-color-accent, #44ff66); }
#phone-pad-note { position: fixed; left: 50%; top: 18px; transform: translateX(-50%); z-index: 9001;
  max-width: calc(100vw - 32px); padding: 10px 16px; border-radius: 10px; font-size: 15px;
  background: var(--uf-color-surface, #1a1a2e); color: var(--uf-color-fg, #fff);
  border: 1px solid var(--uf-color-line-soft, rgba(255,255,255,.16)); display: none; }
#phone-pad-note.on { display: block; }
/* #909 · a short screen (a phone held sideways): the panel fits, the QR shrinks, the card scrolls if it must. */
@media (max-height: 520px) {
  #phone-pad-panel .ppp-card { max-height: calc(100vh - 16px); overflow-y: auto; padding: 12px 18px; gap: 8px; }
  #phone-pad-panel h2 { font-size: 16px; }
  #phone-pad-panel .ppp-qr { padding: 6px; }
  #phone-pad-panel .ppp-qr svg { width: min(150px, 34vh); height: min(150px, 34vh); }
  #phone-pad-panel .ppp-status { font-size: 13px; min-height: 0; }
}
`;

/** How long the "another phone took over" note stays up. */
const NOTE_MS = 4000;

/**
 * #909 · how long Player 1's phone may be away before the panel asks for a phone or a
 * controller (a controller's press then takes Player 1, see game.js _takePlayerOne).
 * Until then nothing changes: the phone's slot is kept and a press binds the next place.
 * Lab #196: this is the lab's host prompt, so the time is the lab's one constant and the
 * lab decides when (game.js _syncHostPrompt calls showHostPrompt / endHostPrompt).
 */
export const PHONE_ONE_PROMPT_MS = HOST_PROMPT_AFTER_UNAVAILABLE_MS;

/** #909 · what the panel says once that time is up. */
export const PHONE_ONE_PROMPT_TEXT = 'Player 1’s phone disconnected. Connect your phone again, or press a button on a controller to play as Player 1.';

/**
 * Wire the mode-screen button to a phone controller for `input` (Player 1).
 * @param {import('../input-manager.js').InputManager} input
 * @param {{onDrop?: () => void, onReturn?: () => void, onPause?: () => void, onTakeover?: () => void,
 *   onStatus?: (s: string) => void, openInstead?: () => boolean, onDismiss?: () => void,
 *   promptAfterDisconnect?: () => boolean,
 *   promptWords?: (reason: 'unavailable'|'left') => ({ title: string, status: string }|null)}} [hooks]
 *   promptWords: lab #196 · the prompt's words for its case (game.js: hostPromptText).
 *   onDismiss: lab #196 · the player closed the panel (DONE, Escape, B / Start, a click outside)
 *   while the phone was away or the prompt showed, or the game closed it during the prompt:
 *   the game dismisses the lab's host prompt (no press takes Player 1 after that).
 *   promptAfterDisconnect: #909 · asked after Disconnect: true when the prompt should show
 *   (a controller is in another place and may move up to Player 1).
 *   onStatus: the phone controller's status, after the panel's own handling.
 *   openInstead: #908 · asked when the button is pressed; true when the game opened something
 *   else instead (Player 1 already has a controller: a phone joins as the next player).
 * @returns {PhonePadHost}
 */
export function installPhonePadUI(input, hooks = {}) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const panel = document.createElement('div');
  panel.id = 'phone-pad-panel';
  panel.className = 'phone-qr-panel';   // #562: lobby checks for any phone QR panel
  panel.innerHTML = `
    <div class="ppp-card" role="dialog" aria-label="Phone as controller">
      <h2 id="ppp-title">&#128241; PHONE AS CONTROLLER</h2>
      <div class="ppp-qr" id="ppp-qr"></div>
      <div class="ppp-link" id="ppp-link"></div>
      <div class="ppp-status" id="ppp-status"></div>
      <div class="ppp-row">
        <uf-button variant="accent" id="btn-ppp-done">DONE</uf-button>
        <uf-button variant="ghost" size="sm" id="btn-ppp-stop" title="Disconnect phone" aria-label="Disconnect phone">Disconnect</uf-button>
      </div>
    </div>`;
  document.body.appendChild(panel);

  // #454: a short note when another phone takes Player 1 over with the QR.
  const note = document.createElement('div');
  note.id = 'phone-pad-note';
  note.setAttribute('role', 'status');
  document.body.appendChild(note);
  let noteTimer = 0;
  const showNote = (text) => {
    note.textContent = text;
    note.classList.add('on');
    clearTimeout(noteTimer);
    noteTimer = window.setTimeout(() => note.classList.remove('on'), NOTE_MS);
  };

  const btn = document.getElementById('btn-mode-phone');
  const statusEl = /** @type {HTMLElement} */ (panel.querySelector('#ppp-status'));

  const titleEl = /** @type {HTMLElement} */ (panel.querySelector('#ppp-title'));
  let dropped = false;
  const DROP_TEXT = 'Open the controller page on your phone again (it reconnects by itself), or scan the code.';
  // #909 · the phone-or-controller prompt. Lab #196: it is the lab's host prompt; the game
  // shows and ends it (showHostPrompt / endHostPrompt) when the lab says.
  let prompt = false;
  /** Lab #196 · the prompt's case: 'left' has no DONE (only someone taking the host ends it). */
  let promptReason = /** @type {'unavailable'|'left'} */ ('unavailable');
  let promptText = PHONE_ONE_PROMPT_TEXT;
  /** @param {'unavailable'|'left'} reason */
  const sayPrompt = (reason) => {
    promptReason = reason;
    const w = hooks.promptWords ? hooks.promptWords(reason) : null;
    promptText = (w && w.status) || PHONE_ONE_PROMPT_TEXT;
    titleEl.textContent = (w && w.title) || '📱 PHONE DISCONNECTED';
    statusEl.textContent = promptText;
    panel.classList.toggle('prompt-left', reason === 'left');
  };
  const endPrompt = () => {
    if (!prompt) return;
    prompt = false;
    panel.classList.remove('prompt', 'prompt-left');
    // #909 review · ended without the phone back (DONE): the panel says what is true again, the
    // plain drop message (a press no longer takes Player 1). After Disconnect, the plain panel.
    if (dropped) {
      titleEl.textContent = '📱 PHONE DISCONNECTED';
      statusEl.textContent = DROP_TEXT;
    } else {
      titleEl.textContent = '📱 PHONE AS CONTROLLER';
      statusEl.textContent = STATUS_TEXT[host.status] || '';
    }
  };
  /** @param {boolean} [now]  right after Disconnect (no phone away, no timer) (#909) */
  const showPrompt = (now = false, reason = /** @type {'unavailable'|'left'} */ ('unavailable')) => {
    if (prompt) { sayPrompt(reason); return; }   // the case changed (or the words did)
    if (!dropped && !now) return;
    prompt = true;
    panel.classList.add('prompt');
    open();
    sayPrompt(reason);
  };
  const host = new PhonePadHost({
    input,
    number: 1,
    onPause: hooks.onPause,
    onDrop: () => {
      dropped = true;
      titleEl.textContent = '📱 PHONE DISCONNECTED';
      open();
      statusEl.textContent = DROP_TEXT;
      hooks.onDrop?.();
    },
    onReturn: () => {
      dropped = false;
      endPrompt();
      titleEl.textContent = '📱 PHONE AS CONTROLLER';
      hooks.onReturn?.();
    },
    onStatus: (s) => {
      hooks.onStatus?.(s);   // #908 · the game's phone controller follows the phone
      if (s === 'idle') {   // #909 · let go (Disconnect, or a controller took Player 1)
        endPrompt();
        if (dropped) { dropped = false; titleEl.textContent = '📱 PHONE AS CONTROLLER'; }
      }
      if (s === 'connected') endPrompt();   // #909 · a phone is Player 1 again
      if ((dropped || prompt) && s !== 'connected') return;   // keep the disconnected message / the prompt
      statusEl.textContent = STATUS_TEXT[s] || '';
      statusEl.classList.toggle('ok', s === 'connected');
      if (btn) {
        btn.classList.toggle('phone-on', s === 'connected');
        btn.textContent = s === 'connected' ? '\u{1F4F1} Phone connected' : '\u{1F4F1} Phone as controller';
      }
      // Close the panel a moment after the phone connects: the player is
      // looking at the phone by then, and the menu needs the screen.
      if (s === 'connected') setTimeout(() => close(), 1500);
    },
    // #424: the relay refused our room and the host moved to a new code. The
    // old QR is dead, so redraw it (shown now if the panel is open, else next open).
    // #454: the QR is single-use, so it is also redrawn after a phone gets its own key.
    onLink: (link) => drawLink(link),
    onTakeover: () => {
      showNote('\u{1F4F1} Another phone (or tab) took over Player 1.');
      hooks.onTakeover?.();
    },
  });

  /** Draw the QR + link for `link` (no-op if it's already shown). @param {string} link */
  const drawLink = (link) => {
    const qrEl = /** @type {HTMLElement} */ (panel.querySelector('#ppp-qr'));
    const linkEl = /** @type {HTMLElement} */ (panel.querySelector('#ppp-link'));
    if (qrEl.dataset.link === link) return;
    let qrOk = false;
    try {
      const qr = qrcode(0, 'M');
      qr.addData(link);
      qr.make();
      qrEl.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0 });
      qrOk = true;
    } catch { /* QR generation failed: fall back to the plain link */ }
    qrEl.style.display = qrOk ? '' : 'none';
    qrEl.dataset.link = link;
    // Without a QR the full link (with its secret) is the only way in.
    linkEl.textContent = qrOk ? link.split('#')[0] : link;
  };

  const open = async () => {
    panel.classList.add('open');
    host.panelOpen = true;
    const link = await host.open();
    if (!link) return;   // stopped while opening
    drawLink(link);
    if (prompt) statusEl.textContent = promptText;
    else if (!dropped) statusEl.textContent = STATUS_TEXT[host.status] || '';
    watchPadClose();
  };
  // #909 (owner): closing the panel (DONE, or the game) ends the prompt if it is showing: a later
  // press no longer takes Player 1, P1 stays kept for the phone, and the prompt comes back only
  // after the phone connects and drops again.
  const close = () => {
    panel.classList.remove('open'); host.panelOpen = false;
    if (prompt) { endPrompt(); hooks.onDismiss?.(); }
  };
  // #909 (owner): the player closing the panel (DONE, Escape, B/Start, a click outside) also
  // cancels the prompt still to come: in the first 10 s after the drop the timer is cleared,
  // so no prompt pops up later (nor over the pause menu). P1 stays kept for the phone.
  const dismiss = () => {
    if (prompt && promptReason === 'left') return;   // lab #196 · no DONE on "left"
    const wasPrompt = prompt;
    close();
    if (!wasPrompt && dropped) hooks.onDismiss?.();   // in the first 10 s: the lab's prompt to come is cancelled
  };

  // A gamepad (or a TV remote) has no Escape key: B or Start closes the
  // panel. The game and lobby skip their own pad polling while it's open
  // (host.panelOpen), so the press doesn't also act on the menu underneath.
  let padPoll = 0;
  const watchPadClose = () => {
    if (padPoll) return;
    let held = true;   // ignore whatever was held as the panel opened
    padPoll = window.setInterval(() => {
      if (!panel.classList.contains('open')) { clearInterval(padPoll); padPoll = 0; return; }
      const gp = input.gamepadConnected ? input.getGamepadState() : null;
      const bIdx = /** @type {any} */ (input)._gpSwapAB ? 0 : 1;
      const down = !!gp && !!(gp.buttons[bIdx]?.pressed || gp.buttons[9]?.pressed);
      if (down && !held) dismiss();   // lab #196 · B / Start close it, the "unavailable" prompt too (never "left")
      held = down;
    }, 50);
  };

  btn?.addEventListener('click', () => {
    // #908 · Player 1 already has a controller and no phone is on it: the game shows the
    // join QR instead, so the phone joins as the next player rather than sharing Player 1.
    if (!host.connected && !dropped && hooks.openInstead && hooks.openInstead()) return;
    open();
  });
  panel.querySelector('#btn-ppp-done')?.addEventListener('click', dismiss);
  panel.querySelector('#btn-ppp-stop')?.addEventListener('click', () => {
    host.close();
    dropped = false;
    titleEl.textContent = '📱 PHONE AS CONTROLLER';
    const qrEl = /** @type {HTMLElement} */ (panel.querySelector('#ppp-qr'));
    qrEl.dataset.link = '';
    // #909 · Player 1 is free now, but a controller waits in another place (it pressed while the
    // phone was Player 1): the same prompt, with a fresh code for a phone, and that controller's
    // press moves it up to Player 1.
    if (hooks.promptAfterDisconnect && hooks.promptAfterDisconnect()) {
      showPrompt(true, 'left');
      return;
    }
    close();
  });
  panel.addEventListener('click', (e) => { if (e.target === panel) dismiss(); });
  window.addEventListener('keydown', (e) => {
    // Lab #196 · Escape closes it like DONE, the "unavailable" prompt too; "left" has no DONE.
    if (e.key === 'Escape' && panel.classList.contains('open')) dismiss();
  });

  /** @type {any} */ (window).__phonePad = host;   // smoke-test hook
  /** #908 · close the panel (the game shows the join QR in its place). */
  /** @type {any} */ (host).closePanel = close;
  /** Lab #196 · the lab's host prompt shows for Player 1's phone: the panel says so (with the phone's QR). */
  /** @type {any} */ (host).showHostPrompt = (/** @type {'unavailable'|'left'} */ reason = 'unavailable') => showPrompt(true, reason);
  /** Lab #196 · DONE, as a pad's back / Start does it (game.js). */
  /** @type {any} */ (host).dismissPanel = dismiss;
  Object.defineProperty(host, 'promptReason', { get: () => (prompt ? promptReason : null) });
  /** Lab #196 · the lab's host prompt ended (the phone back, a press took the role, DONE). */
  /** @type {any} */ (host).endHostPrompt = endPrompt;
  /** #909 · the phone-or-controller prompt is up (smoke-test hook too). */
  Object.defineProperty(host, 'promptShown', { get: () => prompt && panel.classList.contains('open') });
  /** #909 · the prompt is in force (the join screens seat nobody meanwhile). */
  Object.defineProperty(host, 'promptActive', { get: () => prompt });
  return host;
}
