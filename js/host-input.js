// @ts-check
// ============================================================
// host-input — the menus follow the host's controller (lab #196)
// ============================================================
//
// One player, the host, leads the game: their controller drives its menus
// (controller-core 0.16, `mgr.host`; docs in the lab's
// docs/CONTROLLERS-AND-PLAYERS.md, *Host*). The first player to join is the
// host, and Tandemonium moves a controller that takes the role from the host
// prompt into Player 1's place, so the host is almost always Player 1 and the
// menus read Player 1's InputManager exactly as before. When the host is in
// another place (a Versus rider who took the role mid-race), the menus read
// that place's InputManager instead.
//
// `hostMenuInput()` is one stable object with the input shape a menu reads
// (`gamepadConnected`, `getGamepadState()`, `_gpSwapAB`): FocusControllers and
// the lobby's and game's menu polls take it in place of Player 1's input. The
// keyboard and mouse are not lab controllers and drive the menus as before.
// Nothing here keeps state: each read asks the manager who the host is.
// ============================================================

/**
 * The host's first slot, or null (no host, or a host with no controller).
 * @param {any} mgr
 */
export function hostSlot(mgr) {
  const h = mgr && mgr.host;
  return (h && h.playerControllerSlots && h.playerControllerSlots[0]) || null;
}

/**
 * Is the host in place `id`? With no host, or a host with no slot, Player 1's
 * place counts as the host's (the menus read Player 1's input, as they always did).
 * @param {any} mgr @param {string} id
 */
export function hostInPlace(mgr, id) {
  const s = hostSlot(mgr);
  return s ? s.id === id : id === 'P1';
}

/**
 * The input the host drives the menus with.
 * @param {{ mgr: any, p1: () => any, inputs: () => any[] }} deps
 *   p1: Player 1's InputManager (read each time: a takeover swaps it);
 *   inputs: every other local InputManager with a place (`slotId`).
 * @returns {any}
 */
export function hostInputFor({ mgr, p1, inputs }) {
  const s = hostSlot(mgr);
  if (!s || s.id === 'P1') return p1();
  const im = (inputs() || []).find((i) => i && i.slotId === s.id);
  if (im) return im;
  // A place no InputManager reads (a controller bound but not seated): read the controller itself.
  const c = s.controller;
  return {
    get gamepadConnected() { return !!(s.exists && c && c.available); },
    getGamepadState() {
      if (!s.exists || !c || !c.available || typeof c.frame !== 'function') return null;
      const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
      return c.frame(pads);
    },
    _gpSwapAB: false,
  };
}

/**
 * One stable input object for the menus, following the host.
 * @param {{ mgr: any, p1: () => any, inputs: () => any[] }} deps
 */
export function hostMenuInput(deps) {
  const target = () => hostInputFor(deps) || deps.p1();
  return {
    get gamepadConnected() { const t = target(); return !!(t && t.gamepadConnected); },
    getGamepadState() { const t = target(); return t && t.getGamepadState ? t.getGamepadState() : null; },
    get _gpSwapAB() { const t = target(); return !!(t && t._gpSwapAB); },
    /** The InputManager (or reader) the menus read right now. */
    get target() { return target(); },
  };
}
