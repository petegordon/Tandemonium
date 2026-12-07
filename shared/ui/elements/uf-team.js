// @ts-check
// ============================================================
// <uf-team> — the team box: a titled, tinted frame around its players.
// ============================================================
//
//   <uf-team tone="team-a" heading="TEAM BLUE"> <uf-player-controller …></uf-player-controller> <uf-player-controller …></uf-player-controller> </uf-team>
//   <uf-team tone="coop" heading="YOUR TANDEM"> <uf-player-controller position="First" tone="first" …> <uf-player-controller position="Second" tone="second" …> </uf-team>
//
// Keeps its authored children (the <uf-player-controller>s the app renders;
// the deprecated <uf-seat> tag is laid out the same) and adds a title row.
// `layout` row lays them side by side (TV), column stacks them (narrow), auto
// picks row unless the box is narrower than ~2 of them.
// Versus uses two (with a "VS" between them, from the parent layout); local
// co-op uses one.
//
// From a lab Team (docs/CONTROLLERS-AND-PLAYERS.md, *Team*). Set `team` (a
// controller-core Team, or anything with an ordered `players` list) and the
// box renders one <uf-player-controller> per player, in the team's order,
// then `capacity` − players open places. The lab has no names for the places:
// the game passes its own through `labels`.
//
//   teamEl.team = mgr.teams[0];
//   teamEl.capacity = mgr.maxPlayersPerTeam;
//   teamEl.labels = { places: ['First', 'Second'], tones: ['first', 'second'] };   // the game's words for order 0 and 1
//   teamEl.describePlayer = (player, order) => ({ who: player.name, state: player.ready ? 'ready' : 'joined' });   // optional
//
// A team or player past the game's current limits (core's team.withinTeamLimit
// / player.withinPlayerLimit are false after the game lowered a limit) gets
// `data-beyond-limit` on its <uf-player-controller>, and `labels.beyondLimit`
// as its line when the game gives one ('watching'). The kit says nothing by
// default: whether such a player plays is the game's decision.
//
// Without `team` (the default) the box keeps the children the app rendered,
// as before.
//
// Replaces: the game's .versus-team / .versus-team-title / .versus-team-slots
// and the lab lobby's .team / .team-title / .team-slots / .tandem /
// .tandem-title / .tandem-seats (docs/UI-KIT-TV-COMPONENTS.md §6).

import { UfElement, prop } from '../uf-element.js';
import './uf-player-controller.js';   // the places it renders from a lab Team

/**
 * A team as the kit reads it: controller-core's Team has these.
 * @typedef {{ players: any[], withinTeamLimit?: boolean }} TeamLike
 */
/**
 * The game's words for a team's places (the lab has none).
 * @typedef {object} TeamLabels
 * @property {string[]} [places]  the word for each order: ['First', 'Second']. Default: '1', '2', …
 * @property {string[]} [tones]   the tone for each order ('first' | 'second' | 'team-a' | 'team-b'). Default: the box's team tone, else 'first'
 * @property {string} [open]      the name line of an open place ('OPEN')
 * @property {string} [openHint]  authored HTML under an open place (may hold a <uf-controller-glyph>)
 * @property {string} [unavailable]  the controller line while the player's controller is Unavailable ('Unavailable')
 * @property {string} [beyondLimit]  the line under a player past the game's current limits (its team past maxTeams, or its order past maxPlayersPerTeam): Tandemonium leaving Versus, 'watching'. None by default
 */
/**
 * What one <uf-player-controller> shows (its props).
 * @typedef {{ who?: string, dev?: string, hint?: string, state?: 'open' | 'candidate' | 'joined' | 'ready' | 'locked', tone?: 'first' | 'second' | 'team-a' | 'team-b' | 'captain' | 'stoker', badge?: string, pic?: string, source?: string, position?: string }} PlayerControllerView
 */

// 'captain' / 'stoker': deprecated tone names (kit ≤ 0.8), the same colours as 'first' / 'second'.
const PLAYER_TONES = ['first', 'second', 'team-a', 'team-b', 'captain', 'stoker'];

/**
 * The default view of a lab player: its name (else P<number>), its first
 * controller's short name, joined (ready when the game set `ready` on it).
 * @param {any} player @param {TeamLabels} labels @returns {PlayerControllerView}
 */
function defaultView(player, labels) {
  const slot = player && Array.isArray(player.playerControllerSlots) ? player.playerControllerSlots[0] : null;
  const c = slot ? slot.controller : null;
  const dev = !c ? '' : (c.available === false ? (labels.unavailable ?? 'Unavailable') : (c.identity?.shortName || c.shortName || c.name || ''));
  return {
    who: (player && (player.name || (player.number != null ? `P${player.number}` : player.id))) || '',
    dev,
    state: player && player.ready ? 'ready' : 'joined',
    badge: player && player.number != null ? `P${player.number}` : '',
  };
}

export class UfTeam extends UfElement {
  /** @override */ static tag = 'uf-team';

  /** @override */ static props = {
    // "heading", not "title": a `title` property would shadow HTMLElement.title (the tooltip).
    heading: prop.string(''),
    tone: prop.enum(/** @type {const} */ (['team-a', 'team-b', 'coop']), 'coop'),
    layout: prop.enum(/** @type {const} */ (['auto', 'row', 'column']), 'auto'),
    capacity: prop.number(0),   // with `team`: how many places to show (open ones after the players); 0 = just the players
  };

  /** @override */ static styles = `
    uf-team {
      --_tone: var(--uf-color-first);
      box-sizing: border-box; display: flex; flex-wrap: wrap; gap: var(--uf-space-3); align-content: flex-start; align-items: stretch; min-width: 0;
      padding: var(--uf-space-3); border-radius: var(--uf-radius-lg);
      border: 2px solid color-mix(in srgb, var(--_tone) 50%, transparent);
      background: color-mix(in srgb, var(--_tone) 8%, transparent);
    }
    uf-team[tone="team-a"] { --_tone: var(--uf-color-team-a); }
    uf-team[tone="team-b"] { --_tone: var(--uf-color-team-b); }
    /* The title takes its own line; the players share the next. auto wraps them below ~9 lines of text wide. */
    uf-team > .uf-team__title { flex: 1 0 100%; text-align: center; font: 800 var(--uf-size-sm)/1.1 var(--uf-font-mono); letter-spacing: .16em; text-transform: uppercase; color: var(--_tone); }
    uf-team > :is(uf-player-controller, uf-seat) { flex: 1 1 calc(var(--uf-size-lg) * 9); min-width: 0; }
    /* row: basis 0 keeps every player on the one line after the title. */
    uf-team[layout="row"] > :is(uf-player-controller, uf-seat) { flex: 1 1 0; }
    uf-team[layout="column"] > :is(uf-player-controller, uf-seat) { flex-basis: 100%; }
  `;

  /** @returns {string} */ get heading() { return this.get('heading'); }
  /** @param {string} v */ set heading(v) { this.set('heading', v); }

  /** @returns {'team-a' | 'team-b' | 'coop'} */ get tone() { return this.get('tone'); }
  /** @param {'team-a' | 'team-b' | 'coop'} v */ set tone(v) { this.set('tone', v); }

  /** @returns {'auto' | 'row' | 'column'} */ get layout() { return this.get('layout'); }
  /** @param {'auto' | 'row' | 'column'} v */ set layout(v) { this.set('layout', v); }

  /** With `team`: how many places to show; the ones past the players are open. @returns {number} */
  get capacity() { return this.get('capacity'); }
  /** @param {number} v */ set capacity(v) { this.set('capacity', v); }

  /** @type {TeamLike|null} */ #team = null;
  /** @type {TeamLabels} */ #labels = {};
  /** @type {((player: any, order: number) => PlayerControllerView|null|undefined)|null} */ #describe = null;
  #teamSig = '';

  /**
   * A lab Team (controller-core's, or anything with an ordered `players`
   * list). Set it and the box renders its players in order; set it again
   * after the team changes (or every frame: it re-renders only on a change).
   * null (the default) keeps the children the app rendered.
   * @returns {TeamLike|null}
   */
  get team() { return this.#team; }
  /** @param {TeamLike & { withinTeamLimit?: boolean } | null} v */
  set team(v) { this.#team = v && Array.isArray(v.players) ? v : null; this.requestUpdate(); this.#renderTeam(); }

  /** The game's words for the places (see TeamLabels). @returns {TeamLabels} */
  get labels() { return { ...this.#labels }; }
  /** @param {TeamLabels|null|undefined} v */
  set labels(v) { this.#labels = v ? { ...v } : {}; this.#renderTeam(); }

  /**
   * Optional: the game's own view of a player, merged over the default (name,
   * first controller, joined / ready, P<number> badge).
   * @returns {((player: any, order: number) => PlayerControllerView|null|undefined)|null}
   */
  get describePlayer() { return this.#describe; }
  /** @param {((player: any, order: number) => PlayerControllerView|null|undefined)|null} fn */
  set describePlayer(fn) { this.#describe = typeof fn === 'function' ? fn : null; this.#renderTeam(); }

  /** The view of each place: the players in order, then the open places. @returns {(PlayerControllerView & { order: number, beyond: boolean })[]} */
  #views() {
    const team = this.#team;
    if (!team) return [];
    const L = this.#labels;
    const players = team.players;
    const n = Math.max(players.length, this.capacity || 0);
    const boxTone = this.tone === 'team-a' || this.tone === 'team-b' ? this.tone : 'first';
    /** @type {(PlayerControllerView & { order: number, beyond: boolean })[]} */ const out = [];
    for (let order = 0; order < n; order++) {
      const tone = /** @type {PlayerControllerView['tone']} */ (L.tones && PLAYER_TONES.includes(L.tones[order]) ? L.tones[order] : boxTone);
      const position = L.places && typeof L.places[order] === 'string' ? L.places[order] : String(order + 1);
      if (order < players.length) {
        const p = players[order];
        // Past a lowered limit (worked out by core, never stored): the game's word, if it gave one.
        const beyond = team.withinTeamLimit === false || (p && p.withinPlayerLimit === false);
        out.push({ position, tone, ...defaultView(p, L), ...(beyond && L.beyondLimit ? { hint: L.beyondLimit } : {}), ...(this.#describe ? this.#describe(p, order) || {} : {}), order, beyond });
      } else {
        out.push({ position, tone, who: L.open ?? 'OPEN', dev: '', hint: L.openHint || '', state: 'open', badge: '', order, beyond: false });
      }
    }
    return out;
  }

  /** Render the team's places, when the team or the words changed. */
  #renderTeam() {
    if (!this.#team) {
      if (this.#teamSig) { this.#teamSig = ''; this.playerControllers().forEach((e) => e.remove()); }
      return;
    }
    const views = this.#views();
    const sig = JSON.stringify(views);
    if (sig === this.#teamSig && this.playerControllers().length === views.length) return;
    this.#teamSig = sig;
    this.playerControllers().forEach((e) => e.remove());
    for (const v of views) {
      const pc = /** @type {any} */ (document.createElement('uf-player-controller'));
      for (const k of ['position', 'who', 'dev', 'hint', 'state', 'tone', 'badge', 'pic', 'source', 'order']) {
        const val = /** @type {any} */ (v)[k];
        if (val !== undefined && val !== null) pc[k] = val;
      }
      pc.toggleAttribute('data-beyond-limit', v.beyond);   // for page CSS (dim it)

      this.appendChild(pc);
    }
  }

  /** The players in this box (uf-player-controller, and the deprecated uf-seat), in order. @returns {HTMLElement[]} */
  playerControllers() { return /** @type {HTMLElement[]} */ (Array.from(this.querySelectorAll(':scope > uf-player-controller, :scope > uf-seat'))); }

  /** @deprecated Use `playerControllers()`. @returns {HTMLElement[]} */
  seats() { return this.playerControllers(); }

  /** @type {MutationObserver|null} */ #mo = null;

  /** An app that rewrites the players (innerHTML) must not lose the title row. @override */
  onConnect() {
    if (this.#mo || typeof MutationObserver === 'undefined') return;
    this.#mo = new MutationObserver(() => { if (this.heading && !this.querySelector(':scope > .uf-team__title')) this.afterRender(new Set()); });
    this.#mo.observe(this, { childList: true });
  }

  /** @override */
  onDisconnect() { this.#mo?.disconnect(); this.#mo = null; }

  /** @override */
  render() { return null; }   // keep the children the app rendered

  /** @override @param {Set<string>} _changed */
  update(_changed) { return false; }

  /** Keep one title row first. @override @param {Set<string>} _changed */
  afterRender(_changed) {
    if (this.#team) this.#renderTeam();
    let t = /** @type {HTMLElement|null} */ (this.querySelector(':scope > .uf-team__title'));
    if (!this.heading) { t?.remove(); return; }
    if (!t) { t = document.createElement('div'); t.className = 'uf-team__title'; }
    if (t.textContent !== this.heading) t.textContent = this.heading;
    if (this.firstElementChild !== t) this.prepend(t);
    this.setAttribute('role', 'group');
    this.setAttribute('aria-label', this.heading);
  }
}

UfTeam.define();
