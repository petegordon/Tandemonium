// @ts-check
// ============================================================
// <uf-player-controller> — a player and its controller in the lobby: who is
// playing, on what controller, in which of the game's positions, and whether
// they are ready.
// ============================================================
//
// Owns its DOM (render() returns markup). Pure function of its props, so the
// lab's lobby app and the game's versus / co-op lobbies can both drive it from
// state without touching its internals.
//
//   <uf-player-controller position="First" who="P1" dev="DualSense" state="ready" tone="team-a" badge="P1"></uf-player-controller>
//   <uf-player-controller position="Second" state="open" hint="press <uf-controller-glyph button=confirm></uf-controller-glyph> on any controller"></uf-player-controller>
//   <uf-player-controller position="Second" state="candidate" who="Switch Pro" hint="press <uf-controller-glyph button=confirm family=nintendo></uf-controller-glyph> to join"></uf-player-controller>
//   <uf-player-controller position="Second" state="locked" who="LOCKED" dev="solo"></uf-player-controller>
//
// `position` is the game's own word for the place this player fills (First,
// Second, Player 3, Team A…): the kit prints it and never reads it. `order`
// is the player's order in its lab team (0 first; -1, the default, when the
// page doesn't say): the lab's own fact behind the game's word. It is
// reflected (`order="1"`) for page CSS and tests; <uf-team team> sets both
// from a lab Team and the game's `labels.places`. `who` is
// the player (or, before there is one, the controller on offer); `dev` is the
// controller line. `hint` is authored HTML (so it can hold a
// <uf-controller-glyph>) and replaces `dev` when set.
//
// `state` is how the element looks. In the words of
// docs/CONTROLLERS-AND-PLAYERS.md:
//
//   state      what it shows
//   open       no player here yet: any Available controller with no slot can press to join
//   candidate  no player here yet, and one Available controller with no slot is offered; its press joins
//   joined     a player, with a PlayerControllerSlot
//   ready      the same, and the game's own "ready" flag is set
//   locked     the game has closed this position (solo ride…)
//
// Open and candidate take focus (FocusController picks them up via
// uf-step.focusables()); the rest are read-only. A player has no state of its
// own, so there is none here for "its controller is Unavailable": the slot
// still exists, the element stays `joined`, and the app says so in `dev` or
// `hint` ("Unavailable").
//
// Replaces: the lab's .seat (+ .cap/.sto/.ta/.tb/.open/.joined/.ready/.locked);
// the game's .versus-player-card (+ .vp-join / .vp-empty) and the
// "JOIN AS PLAYER 2" buttons (docs/UI-KIT-TV-COMPONENTS.md §5).

import { UfElement, prop, esc } from '../uf-element.js';
import { personTag } from './uf-person.js';

const HOST = 'uf-player-controller';

export class UfPlayerController extends UfElement {
  /** @override */ static tag = 'uf-player-controller';

  /** @override */ static props = {
    position: prop.string('First'),   // "role" would shadow HTMLElement.role (ARIA)
    who: prop.string('OPEN'),
    dev: prop.string(''),
    hint: prop.string(''),
    state: prop.enum(/** @type {const} */ (['open', 'candidate', 'joined', 'ready', 'locked']), 'open'),
    tone: prop.enum(/** @type {const} */ (['first', 'second', 'team-a', 'team-b']), 'first'),
    badge: prop.string(''),
    pic: prop.string(''),      // the player's picture: `who` then shows as a <uf-person>
    source: prop.string(''),   // where their sign-in came from: 'discord' | 'steam'
    order: prop.number(-1),    // the player's order in its lab team (0 first); -1 = not said
  };

  /** @override */ static styles = `
    ${HOST} {
      --_tone: var(--uf-color-first);
      position: relative; box-sizing: border-box; min-height: calc(var(--uf-size-lg) * 3.6); border-radius: var(--uf-radius-md); padding: var(--uf-space-2) var(--uf-space-3);
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; text-align: center;
      background: var(--uf-color-surface-3); border: 1.5px solid var(--uf-color-line-soft); color: var(--uf-color-fg);
      font-family: var(--uf-font-ui); transition: border-color var(--uf-motion-base), box-shadow var(--uf-motion-base), opacity var(--uf-motion-base);
    }
    ${HOST}[tone="second"] { --_tone: var(--uf-color-second); }
    ${HOST}[tone="team-a"] { --_tone: var(--uf-color-team-a); }
    ${HOST}[tone="team-b"] { --_tone: var(--uf-color-team-b); }
    ${HOST}[state="joined"], ${HOST}[state="ready"] { border-color: var(--_tone); }
    ${HOST}[state="joined"] { animation: uf-player-controller-pop .34s cubic-bezier(.2,1.5,.4,1); }
    ${HOST}[state="ready"] { box-shadow: 0 0 18px -4px var(--_tone); animation: uf-player-controller-bob 1.9s ease-in-out infinite; }
    ${HOST}[state="open"] { border-style: dashed; border-color: color-mix(in srgb, var(--_tone) 55%, transparent); background: color-mix(in srgb, var(--_tone) 5%, transparent); cursor: pointer; }
    ${HOST}[state="open"] .uf-player-controller__who { color: var(--uf-color-fg-muted); }
    ${HOST}[state="candidate"] { border-color: color-mix(in srgb, var(--_tone) 70%, transparent); background: color-mix(in srgb, var(--_tone) 14%, transparent); cursor: pointer; }
    ${HOST}[state="locked"] { opacity: .3; border-style: dashed; background: repeating-linear-gradient(45deg, var(--uf-color-surface-3) 0 6px, transparent 6px 12px); }
    ${HOST} .uf-player-controller__position { font: 700 var(--uf-size-xs)/1.3 var(--uf-font-mono); letter-spacing: 1.4px; color: var(--_tone); text-transform: uppercase; }
    ${HOST} .uf-player-controller__who { font: 700 var(--uf-size-lg)/1.2 var(--uf-font-ui); letter-spacing: .3px; }
    ${HOST}[state="joined"] .uf-player-controller__who, ${HOST}[state="ready"] .uf-player-controller__who { color: var(--_tone); }
    ${HOST} .uf-player-controller__who uf-person { max-width: 100%; }
    ${HOST} .uf-player-controller__dev { font: var(--uf-size-sm)/1.3 var(--uf-font-ui); color: var(--uf-color-fg-muted); }
    ${HOST} .uf-player-controller__dev uf-controller-glyph { margin: 0 .15em; }
    ${HOST} .uf-player-controller__badge { position: absolute; top: 6px; right: 8px; font: 800 var(--uf-size-xs)/1 var(--uf-font-mono); padding: 3px 6px; border-radius: var(--uf-radius-sm); background: var(--_tone); color: var(--uf-color-bg); }
    ${HOST} .uf-player-controller__check { font: 800 var(--uf-size-xs)/1 var(--uf-font-mono); letter-spacing: 1px; color: var(--uf-color-accent); margin-bottom: 1px; }
    ${HOST}.gamepad-focus, ${HOST}:focus-visible { outline: none; box-shadow: var(--uf-focus-ring); }
    @keyframes uf-player-controller-pop { 0% { transform: scale(.86); } 60% { transform: scale(1.04); } 100% { transform: scale(1); } }
    @keyframes uf-player-controller-bob { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
    @media (prefers-reduced-motion: reduce) { ${HOST} { animation: none !important; } }
  `;

  /** The game's word for the place this player fills (First, Player 3…). @returns {string} */
  get position() { return this.get('position'); }
  /** @param {string} v */ set position(v) { this.set('position', v); }

  /** @returns {string} */ get who() { return this.get('who'); }
  /** @param {string} v */ set who(v) { this.set('who', v); }

  /** @returns {string} */ get dev() { return this.get('dev'); }
  /** @param {string} v */ set dev(v) { this.set('dev', v); }

  /** Authored HTML under the name (may hold a uf-controller-glyph); wins over `dev`. @returns {string} */
  get hint() { return this.get('hint'); }
  /** @param {string} v */ set hint(v) { this.set('hint', v); }

  /** @returns {'open' | 'candidate' | 'joined' | 'ready' | 'locked'} */ get state() { return this.get('state'); }
  /** @param {'open' | 'candidate' | 'joined' | 'ready' | 'locked'} v */ set state(v) { this.set('state', v); }

  /** @returns {'first' | 'second' | 'team-a' | 'team-b'} */ get tone() { return this.get('tone'); }
  /** @param {'first' | 'second' | 'team-a' | 'team-b'} v */ set tone(v) { this.set('tone', v); }

  /** @returns {string} */ get badge() { return this.get('badge'); }
  /** @param {string} v */ set badge(v) { this.set('badge', v); }

  /** The signed-in player's picture URL. @returns {string} */ get pic() { return this.get('pic'); }
  /** @param {string} v */ set pic(v) { this.set('pic', v); }

  /** 'discord' | 'steam' | '' @returns {string} */ get source() { return this.get('source'); }
  /** @param {string} v */ set source(v) { this.set('source', v); }

  /** The player's order in its lab team (0 first), or -1. The game's word for it is `position`. @returns {number} */
  get order() { return this.get('order'); }
  /** @param {number} v */ set order(v) { this.set('order', v); }

  /** Open and candidate take focus; the rest are read-only. */
  #syncFocusable() {
    const focusable = this.state === 'open' || this.state === 'candidate';
    this.toggleAttribute('data-focusable', focusable);
    if (focusable) this.setAttribute('tabindex', '0'); else this.removeAttribute('tabindex');
    this.setAttribute('role', focusable ? 'button' : 'group');
    this.setAttribute('aria-label', `${this.position}: ${this.who}`);
  }

  /** `uf-player-controller__<part>`. @param {string} part */
  #cls(part) { return `uf-player-controller__${part}`; }

  /** @override */
  render() {
    const sub = this.hint
      ? `<span class="${this.#cls('dev')}">${this.hint}</span>`
      : (this.dev ? `<span class="${this.#cls('dev')}">${esc(this.dev)}</span>` : '');
    return (this.badge ? `<span class="${this.#cls('badge')}">${esc(this.badge)}</span>` : '') +
      (this.state === 'ready' ? `<span class="${this.#cls('check')}">✓ READY</span>` : '') +
      `<span class="${this.#cls('position')}">${esc(this.position)}</span>` +
      `<span class="${this.#cls('who')}">${this.pic || this.source ? personTag({ name: this.who, pic: this.pic, source: this.source }) : esc(this.who)}</span>` + sub;
  }

  /** @override @param {Set<string>} _changed */
  afterRender(_changed) { this.#syncFocusable(); }
}

UfPlayerController.define();
