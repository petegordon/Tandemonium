// @ts-check
// ============================================================
// <uf-controller-roster> — every connected controller, and whether a slot exists for it.
// ============================================================
//
//   <uf-controller-roster variant="strip" capacity="4"></uf-controller-roster>
//   roster.rows = manager.controllerRoster(pads, { seatOf, keyboard: true });
//
// Data in, markup out: set `rows` (core's controllerRoster() rows, or anything
// with the same fields) every frame if you like — it only re-renders when a
// row's identity or state changes and patches the live "in use" dots in place.
//
// A row says these separate things (docs/CONTROLLERS-AND-PLAYERS.md):
//   available  the controller is Available (connected and reporting). Only a
//              controller a slot holds is ever listed while it is not; its row
//              then says "Unavailable".
//   slotted    a PlayerControllerSlot exists for the controller, so it plays
//              for a player.
//   active     input in the last second: the "in use now" dot. A controller
//              with no slot can be active.
//   teamNumber / orderInTeam
//              the slotted player's lab team (1-based) and its order in it
//              (0 first), as controller-core 0.12 sends them. The lab has no
//              words for them: the badge shows `labels.places[orderInTeam]`
//              and the list line `labels.teams[teamNumber - 1]` when the game
//              passes them (e.g. places First, Second), else P<n>.
//   position   a place the game keeps itself, apart from the lab's teams
//              (Tandemonium's seats today), with `label` + `tone` for the
//              badge; it wins over the team words. `ready` on top.
// Rows from an older core carry the same facts as `state`: 'connected' has no
// slot; 'joined', 'seated' and 'ready' are slotted ('seated' / 'ready' also
// have a position). Both shapes are read; `slotted` wins when a row has both.
//
// Wording. The kit knows slots and nothing about a game's positions, so for
// rows in the new shape (a boolean `slotted`, what controller-core 0.11
// sends) it says by default "2 of 4 slots taken", "slots full", SLOTTED and
// AVAILABLE, and a place is taken by every slotted row. Rows in the older
// shape only (`state`, no `slotted`) get exactly the 0.6 words and counting
// by default: "1 of 2 seats taken" (seated and ready rows), "seats full",
// "joined · ✕ take a seat", CONNECTED, JOINED, and JOINED + SEATED / READY,
// so a page that has not moved sees no change. A game with positions passes
// its own words through `labels` (that also replaces the older defaults):
//
//   roster.labels = { slots: 'seats', slotted: 'JOINED', positioned: 'SEATED', takePosition: 'take a seat' };
//
// `takePosition` also says players pick a position after they join: then a
// place is taken by a row that has a position ("2 of 2 seats taken"), and a
// slotted row without one says "joined · ✕ take a seat". `positioned` and
// `takePosition` are for a game that keeps its own positions; a game on the
// lab's teams passes `places` (and `teams`) instead:
//
//   roster.labels = { slots: 'seats', places: ['First', 'Second'], teams: ['Team blue', 'Team red'] };
//
// variant="strip" (lobby screens): one chip per controller. A chip that has
//   taken a place carries its badge in the team / role colour (First, Second,
//   P1–P4); the rest say "press ✕ to join" with the glyph for THAT controller,
//   or "slots full" once `capacity` places are taken. Always visible, wraps to
//   more rows — the #428 review's answer to "with 8 controllers I need to see
//   them all".
// variant="list" (Controls sheet, lab Controllers panel): one row per
//   controller with its connection (USB, Bluetooth, Puck, WebHID, Gamepad),
//   an optional `detail` line, and chips: AVAILABLE or SLOTTED (or the game's
//   word for a player in a position), READY once the player is, UNAVAILABLE
//   while a slotted controller is. With `selectable`,
//   rows are focusable and emit `uf-controller-roster:select` ({ key, row }).
//
// Replaces: the game's "Controllers ▴" list, the lab lobby's .lounge chips and
// its Controllers panel rows (docs/UI-KIT-TV-COMPONENTS.md §7).

import { UfElement, prop, esc } from '../uf-element.js';
import { personTag } from './uf-person.js';

/** @typedef {{ team?: string|null, role?: string|null, label?: string, tone?: string }} RosterPosition */
/**
 * @typedef {object} RosterRow  (the fields this element reads; core's RosterEntry has them all)
 * @property {string} key
 * @property {string} [shortName]
 * @property {string} [name]
 * @property {boolean} [slotted]  a PlayerControllerSlot exists for the controller (core's controllerRoster() supplies it); read from `state` when absent
 * @property {boolean} [available]  the controller is Available; only `false` is shown ("Unavailable"), and only on a row that has taken a place
 * @property {'connected' | 'joined' | 'seated' | 'ready'} [state]  the older four steps: connected = no slot; joined / seated / ready = slotted (seated / ready have a position)
 * @property {boolean} [ready]   the slotted player is ready (read when the row has no `state`)
 * @property {number|null} [player]
 * @property {RosterPosition|null} [position]  the game's position for this player, in the app's words; label + tone are shown
 * @property {RosterPosition|null} [seat]  deprecated: the older name of `position`
 * @property {number|null} [teamNumber]  the slotted player's lab team, 1-based (core 0.12)
 * @property {number|null} [orderInTeam]  the slotted player's order in its team, 0 first (core 0.12)
 * @property {boolean|null} [withinLimits]  false when the player is past the game's lowered team limits (core 0.12); shown only with labels.beyondLimit
 * @property {string} [glyphFamily]
 * @property {boolean} [swapAB]
 * @property {string} [connection]
 * @property {boolean} [active]   input in the last second (the "in use now" dot); says nothing about slots
 * @property {string} [detail]   list variant: a second line (ids, vid:pid, serial…)
 * @property {{ name: string, pic?: string, source?: string }|null} [person]  the signed-in player on this controller: shown before the controller's name
 */
/**
 * The words the roster prints. The defaults are slot words; a game with
 * positions passes its own.
 * @typedef {object} RosterLabels
 * @property {string} [slots]  plural noun for the places: "2 of 4 slots taken", "slots full" ('slots')
 * @property {string} [slotted]  list chip of a slotted row ('SLOTTED'); also the strip's word for one that has no position yet
 * @property {string} [available]  list chip of a row with no slot ('AVAILABLE')
 * @property {string} [positioned]  list chip of a row whose player has a position, in place of `slotted` (none by default; a game with seats: 'SEATED')
 * @property {string} [ready]  list chip, and the strip's word, for a ready player ('READY')
 * @property {string} [unavailable]  a slotted row whose controller is Unavailable ('Unavailable')
 * @property {string} [takePosition]  set it when players pick a position after they join ('take a seat'): places are then counted by position
 * @property {string[]} [places]  the game's word for each order in a team (['First', 'Second']): a row's badge, from its `orderInTeam`
 * @property {string[]} [teams]  the game's word for each team (['Team blue', 'Team red']): the list line, from its `teamNumber`
 * @property {string} [beyondLimit]  a chip for a row with `withinLimits: false` (Tandemonium after Versus: 'WATCHING'); none by default
 */

const CONNECTION = { usb: 'USB', bluetooth: 'Bluetooth', puck: 'Puck', webhid: 'WebHID', gamepad: 'Gamepad', keyboard: 'Keys' };
/** @type {Required<RosterLabels>} */
const DEFAULT_LABELS = { slots: 'slots', slotted: 'SLOTTED', available: 'AVAILABLE', positioned: '', ready: 'READY', unavailable: 'Unavailable', takePosition: '', places: [], teams: [], beyondLimit: '' };
/** Labels that are lists of words; the rest are strings. */
const LIST_LABELS = new Set(['places', 'teams']);
/**
 * The 0.6 words, the default for rows in the older shape only (`state` and no
 * boolean `slotted`) while no `labels` are set. Places are counted by
 * position, and the list keeps 0.6's JOINED + SEATED chips.
 * @type {Required<RosterLabels>}
 */
const OLDER_LABELS = { slots: 'seats', slotted: 'JOINED', available: 'CONNECTED', positioned: 'SEATED', ready: 'READY', unavailable: 'Unavailable', takePosition: 'take a seat', places: [], teams: [], beyondLimit: '' };

/** Rows in the older shape only: some carry `state`, none a boolean `slotted`. @param {RosterRow[]} rows */
const olderShape = (rows) => rows.some((r) => !!r.state) && !rows.some((r) => typeof r.slotted === 'boolean');

/** The game's position for the row's player (`seat` is the older field name). @param {RosterRow} r */
const positionOf = (r) => r.position || r.seat || null;
/** Does a PlayerControllerSlot exist for the row's controller? @param {RosterRow} r */
const slottedOf = (r) => {
  if (typeof r.slotted === 'boolean') return r.slotted;
  if (r.state) return r.state !== 'connected';
  return !!positionOf(r);
};
/** The row's player has a position in the game. @param {RosterRow} r */
const hasPosition = (r) => (r.state ? r.state === 'seated' || r.state === 'ready' : slottedOf(r) && !!positionOf(r));
/** @param {RosterRow} r */
const readyOf = (r) => (r.state ? r.state === 'ready' : !!r.ready && slottedOf(r));

// Position words are the app's: the badge prints position.label (else "P<n>",
// else the `positioned` or `slotted` label) and is coloured by position.tone — one of the
// kit's position colours. The roster never reads team or role names (a game
// passes its own vocabulary).
// 'captain' / 'stoker': deprecated tone names (kit ≤ 0.8), the same colours as 'first' / 'second'.
const TONES = ['first', 'second', 'team-a', 'team-b', 'accent', 'info', 'captain', 'stoker'];
/** @param {RosterRow} r */
const positionTone = (r) => { const p = positionOf(r); return p && p.tone && TONES.includes(p.tone) ? p.tone : 'accent'; };
/** "SEATED" → "Seated". @param {string} s */
const sentence = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s);
/** The game's word for the row's order in its lab team, or ''. @param {RosterRow} r @param {Required<RosterLabels>} labels */
const placeWord = (r, labels) => (r.orderInTeam != null && typeof labels.places[r.orderInTeam] === 'string' ? labels.places[r.orderInTeam] : '');
/** The game's word for the row's lab team, or ''. @param {RosterRow} r @param {Required<RosterLabels>} labels */
const teamWord = (r, labels) => (r.teamNumber != null && typeof labels.teams[r.teamNumber - 1] === 'string' ? labels.teams[r.teamNumber - 1] : '');
/** @param {RosterRow} r @param {Required<RosterLabels>} labels */
const positionBadge = (r, labels) => { const p = positionOf(r); return (p && p.label) || placeWord(r, labels) || (r.player != null ? `P${r.player}` : sentence(labels.positioned || labels.slotted)); };

export class UfControllerRoster extends UfElement {
  /** @override */ static tag = 'uf-controller-roster';

  /** @override */ static props = {
    variant: prop.enum(/** @type {const} */ (['strip', 'list']), 'strip'),
    heading: prop.string('Connected controllers'),
    capacity: prop.number(0),
    selectable: prop.boolean(false),
  };

  /** @override */ static styles = `
    uf-controller-roster { display: grid; gap: var(--uf-space-2); font-family: var(--uf-font-ui); color: var(--uf-color-fg); min-width: 0; }
    uf-controller-roster .ucr-head { display: flex; justify-content: space-between; align-items: baseline; gap: var(--uf-space-3); font-size: var(--uf-size-sm); }
    uf-controller-roster .ucr-head b { font-weight: 700; }
    uf-controller-roster .ucr-head span { color: var(--uf-color-fg-muted); }
    uf-controller-roster .ucr-chips { display: flex; flex-wrap: wrap; gap: var(--uf-space-2); }
    uf-controller-roster .ucr-chip { display: inline-flex; align-items: center; gap: var(--uf-space-2); padding: .35em .8em; border-radius: 999px; font-size: var(--uf-size-sm);
      background: var(--uf-color-surface-3); border: 1px solid var(--uf-color-line-soft); white-space: nowrap; }
    uf-controller-roster .ucr-chip em { font-style: normal; font-size: .82em; color: var(--uf-color-fg-muted); display: inline-flex; align-items: center; gap: .3em; }
    uf-controller-roster .ucr-dot { width: .5em; height: .5em; border-radius: 50%; background: var(--uf-color-info); flex: none; }
    uf-controller-roster .ucr-dot.on { background: var(--uf-color-accent); box-shadow: 0 0 8px var(--uf-color-accent); }
    uf-controller-roster .ucr-badge { font: 800 .72em/1 var(--uf-font-mono); padding: .3em .5em; border-radius: 6px; color: var(--uf-color-bg); background: var(--_tone); }
    uf-controller-roster .ucr-chip[data-tone] { border-color: color-mix(in srgb, var(--_tone) 60%, transparent); }
    uf-controller-roster [data-tone="first"], uf-controller-roster [data-tone="captain"] { --_tone: var(--uf-color-first); }
    uf-controller-roster [data-tone="second"], uf-controller-roster [data-tone="stoker"] { --_tone: var(--uf-color-second); }
    uf-controller-roster [data-tone="team-a"]  { --_tone: var(--uf-color-team-a); }
    uf-controller-roster [data-tone="team-b"]  { --_tone: var(--uf-color-team-b); }
    uf-controller-roster [data-tone="accent"]  { --_tone: var(--uf-color-accent); }
    uf-controller-roster [data-tone="info"]    { --_tone: var(--uf-color-info); }
    uf-controller-roster .ucr-rows { display: grid; gap: var(--uf-space-1); }
    uf-controller-roster .ucr-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: center; gap: var(--uf-space-3);
      padding: var(--uf-space-2) var(--uf-space-3); border-radius: var(--uf-radius-sm); background: var(--uf-color-surface-3); border: 2px solid transparent; }
    uf-controller-roster .ucr-row b { font-size: var(--uf-size-md); font-weight: 700; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    uf-controller-roster .ucr-row small { display: block; font: var(--uf-size-xs)/1.35 var(--uf-font-mono); color: var(--uf-color-fg-muted); overflow-wrap: anywhere; }
    uf-controller-roster .ucr-conn { font: 500 var(--uf-size-xs) var(--uf-font-mono); color: var(--uf-color-fg-muted); }
    uf-controller-roster .ucr-tags { display: flex; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
    uf-controller-roster .ucr-row[data-focusable] { cursor: pointer; }
    uf-controller-roster .ucr-row.gamepad-focus, uf-controller-roster .ucr-row:focus-visible { outline: none; border-color: var(--uf-color-accent); box-shadow: var(--uf-glow-accent); }
    uf-controller-roster .ucr-empty { color: var(--uf-color-fg-muted); font-size: var(--uf-size-sm); }
    uf-controller-roster .ucr-unavailable { opacity: .6; border-style: dashed; }
    uf-controller-roster .ucr-chip em.ucr-off { color: var(--uf-color-danger); font-weight: 700; }
  `;

  /** @type {RosterRow[]} */ #rows = [];
  /** @type {Required<RosterLabels>} */ #labels = { ...DEFAULT_LABELS };
  /** Did the page set `labels`? Until it does, the defaults follow the rows' shape. */
  #labelsSet = false;
  /** The last non-empty rows were in the older shape only (kept while the list is empty). */
  #older = false;
  #sig = '';
  #wired = false;

  /** @returns {'strip' | 'list'} */ get variant() { return this.get('variant'); }
  /** @param {'strip' | 'list'} v */ set variant(v) { this.set('variant', v); }

  /** @returns {string} */ get heading() { return this.get('heading'); }
  /** @param {string} v */ set heading(v) { this.set('heading', v); }

  /** How many places there are: the game's slot limit, or its positions on this screen (0 = don't show the count). @returns {number} */
  get capacity() { return this.get('capacity'); }
  /** @param {number} v */ set capacity(v) { this.set('capacity', v); }

  /** @returns {boolean} */ get selectable() { return this.get('selectable'); }
  /** @param {boolean} v */ set selectable(v) { this.set('selectable', v); }

  /** @returns {RosterRow[]} */ get rows() { return this.#rows; }
  /** @param {RosterRow[]} v */
  set rows(v) {
    this.#rows = Array.isArray(v) ? v : [];
    if (this.#rows.length) this.#older = olderShape(this.#rows);
    const sig = (this.#older ? 'older~' : '') + this.#rows.map((r) => [r.key, r.shortName || r.name, slottedOf(r), r.available !== false, hasPosition(r), readyOf(r), r.player, r.teamNumber, r.orderInTeam, r.withinLimits, positionOf(r)?.label, positionOf(r)?.tone, positionOf(r)?.team, positionOf(r)?.role, r.glyphFamily, r.swapAB, r.connection, r.detail, r.person && [r.person.name, r.person.pic, r.person.source].join(',')].join('|')).join('~');
    if (sig !== this.#sig) { this.#sig = sig; this.requestUpdate(); }
    else this.#patchDots();
  }

  /**
   * The words in effect (see RosterLabels). Set the ones that differ; the rest
   * keep the slot words. Until a page sets them, rows in the older shape only
   * get the 0.6 words (OLDER_LABELS). `null` goes back to those defaults. A
   * game with seats:
   * `{ slots: 'seats', slotted: 'JOINED', positioned: 'SEATED', takePosition: 'take a seat' }`.
   * @returns {Required<RosterLabels>}
   */
  get labels() { return { ...this.#words() }; }
  /** @param {RosterLabels|null|undefined} v */
  set labels(v) {
    const set = !!v;
    /** @type {Record<string, string | string[]>} */ const next = { ...DEFAULT_LABELS };
    for (const k of Object.keys(DEFAULT_LABELS)) {
      const s = v && /** @type {Record<string, unknown>} */ (v)[k];
      if (LIST_LABELS.has(k)) { if (Array.isArray(s)) next[k] = s.map((w) => String(w ?? '')); }
      else if (typeof s === 'string') next[k] = s;
    }
    const same = (/** @type {string} */ k) => JSON.stringify(next[k]) === JSON.stringify(/** @type {Record<string, unknown>} */ (this.#labels)[k]);
    if (set === this.#labelsSet && Object.keys(next).every(same)) return;
    this.#labelsSet = set;
    this.#labels = /** @type {Required<RosterLabels>} */ (next);
    this.requestUpdate();
  }

  /** The 0.6 wording and counting are in effect: no labels set, and rows in the older shape only. */
  #isLegacy() { return !this.#labelsSet && this.#older; }

  /** @returns {Required<RosterLabels>} */
  #words() { return this.#isLegacy() ? OLDER_LABELS : this.#labels; }

  /** Has this row taken a place? Every slotted row has; with labels.takePosition, only one that has a position. @param {RosterRow} r */
  #placed(r) { return this.#words().takePosition ? hasPosition(r) : slottedOf(r); }

  /** Places taken: slotted rows (with labels.takePosition: rows whose player has a position). */
  get taken() { return this.#rows.filter((r) => this.#placed(r)).length; }
  /** True once every place is taken. */
  get full() { return this.capacity > 0 && this.taken >= this.capacity; }

  /** Focusable rows (list + selectable), for a FocusController scope. @returns {HTMLElement[]} */
  focusables() { return /** @type {HTMLElement[]} */ (Array.from(this.querySelectorAll('[data-focusable]'))); }

  /** @override */
  onConnect() {
    if (this.#wired) return;
    this.#wired = true;
    const pick = (/** @type {Event} */ e) => {
      const el = /** @type {HTMLElement|null} */ ((/** @type {HTMLElement} */ (e.target)).closest('.ucr-row[data-focusable]'));
      if (!el) return;
      const row = this.#rows.find((r) => r.key === el.dataset.key);
      if (row) this.emit('uf-controller-roster:select', { key: row.key, row });
    };
    this.addEventListener('click', pick);
    this.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(e); } });
  }

  #patchDots() {
    for (const r of this.#rows) {
      const d = this.querySelector(`.ucr-dot[data-key="${CSS.escape(r.key)}"]`);
      if (d) d.classList.toggle('on', !!r.active);
    }
  }

  /** @override */
  render() {
    const rows = this.#rows;
    const head = `<div class="ucr-head"><b>${esc(this.heading)} · ${rows.length}</b>` +
      (this.capacity > 0 ? `<span>${this.taken} of ${this.capacity} ${esc(this.#words().slots)} taken</span>` : '') + `</div>`;
    if (!rows.length) return head + `<div class="ucr-empty">No controllers yet: press a button on one, or connect it.</div>`;
    return head + (this.variant === 'list' ? this.#list(rows) : this.#strip(rows));
  }

  /** @param {RosterRow[]} rows */
  #strip(rows) {
    const full = this.full, L = this.#words();
    const ordered = [...rows].sort((a, b) => (this.#placed(a) ? 0 : 1) - (this.#placed(b) ? 0 : 1) || (a.player ?? 99) - (b.player ?? 99));
    const chips = ordered.map((r) => {
      const name = esc(r.shortName || r.name || 'Controller');
      if (this.#placed(r)) {
        const who = r.person ? personTag(r.person, 'sm') + `<em>${name}</em>` : name;
        return `<span class="ucr-chip${r.available === false ? ' ucr-unavailable' : ''}" data-tone="${positionTone(r)}"><span class="ucr-badge">${esc(positionBadge(r, L))}</span>${who}` +
          (r.available === false ? `<em class="ucr-off">${esc(L.unavailable)}</em>` : (r.withinLimits === false && L.beyondLimit ? `<em>${esc(L.beyondLimit.toLowerCase())}</em>` : readyOf(r) ? `<em>${esc(L.ready.toLowerCase())}</em>` : '')) + `</span>`;
      }
      const glyph = `<uf-controller-glyph size="sm" button="confirm" family="${esc(r.glyphFamily || 'generic')}"${r.swapAB ? ' swap' : ''}></uf-controller-glyph>`;
      // Slotted with no position yet (only with labels.takePosition): it picks a place next.
      const hint = full ? `${esc(L.slots)} full` : (slottedOf(r) ? `${esc(L.slotted.toLowerCase())} · ${glyph} ${esc(L.takePosition)}` : `press ${glyph} to join`);
      return `<span class="ucr-chip"><i class="ucr-dot${r.active ? ' on' : ''}" data-key="${esc(r.key)}"></i>${name}<em>${hint}</em></span>`;
    }).join('');
    return `<div class="ucr-chips">${chips}</div>`;
  }

  /** @param {RosterRow[]} rows */
  #list(rows) {
    const focus = this.selectable ? ' data-focusable tabindex="0" role="button"' : '';
    const L = this.#words(), legacy = this.#isLegacy();
    const items = rows.map((r) => {
      const slotted = slottedOf(r);
      /** @type {string[]} */ let tags;
      if (legacy) {
        // 0.6: CONNECTED or JOINED, then SEATED or READY for a player in a seat.
        tags = [slotted ? `<uf-chip tone="warn">${esc(L.slotted)}</uf-chip>` : `<uf-chip tone="info">${esc(L.available)}</uf-chip>`];
        if (hasPosition(r)) tags.push(readyOf(r) ? `<uf-chip tone="accent">${esc(L.ready)}</uf-chip>` : `<uf-chip tone="neutral">${esc(L.positioned)}</uf-chip>`);
      } else {
        tags = [!slotted ? `<uf-chip tone="info">${esc(L.available)}</uf-chip>`
          : (L.positioned && hasPosition(r) ? `<uf-chip tone="neutral">${esc(L.positioned)}</uf-chip>` : `<uf-chip tone="warn">${esc(L.slotted)}</uf-chip>`)];
        if (readyOf(r)) tags.push(`<uf-chip tone="accent">${esc(L.ready)}</uf-chip>`);
      }
      if (slotted && r.withinLimits === false && L.beyondLimit) tags.push(`<uf-chip tone="neutral">${esc(L.beyondLimit)}</uf-chip>`);
      if (slotted && r.available === false) tags.push(`<uf-chip tone="danger">${esc(L.unavailable.toUpperCase())}</uf-chip>`);
      const team = slotted && !hasPosition(r) ? teamWord(r, L) : '';
      const place = hasPosition(r) ? `${positionBadge(r, L)} · `
        : (slotted && (placeWord(r, L) || r.player != null) ? `${team ? team + ' · ' : ''}${placeWord(r, L) || `P${r.player}`} · ` : (team ? `${team} · ` : ''));
      return `<div class="ucr-row${slotted && r.available === false ? ' ucr-unavailable' : ''}" data-key="${esc(r.key)}"${focus}>` +
        `<i class="ucr-dot${r.active ? ' on' : ''}" data-key="${esc(r.key)}"></i>` +
        `<div><b>${r.person ? personTag(r.person, 'sm') + ' · ' : ''}${esc(r.name || r.shortName || 'Controller')}</b>${r.detail ? `<small>${esc(place)}${esc(r.detail)}</small>` : (place ? `<small>${esc(place.replace(/ · $/, ''))}</small>` : '')}</div>` +
        `<span class="ucr-conn">${esc(CONNECTION[/** @type {keyof typeof CONNECTION} */ (r.connection)] || r.connection || '')}</span>` +
        `<span class="ucr-tags">${tags.join('')}</span></div>`;
    }).join('');
    return `<div class="ucr-rows">${items}</div>`;
  }
}

UfControllerRoster.define();
