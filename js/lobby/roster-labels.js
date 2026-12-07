// @ts-check
// ============================================================
// roster-labels — the words Tandemonium's controller lists print
// ============================================================
//
// @usersfirst/ui 0.8 (lab #176) made <uf-controller-roster> say slot words by
// default ("2 of 4 slots taken", SLOTTED, AVAILABLE). Tandemonium has seats on
// the bike (Captain, Stoker; P1-P4 in versus), so it passes its own words and
// every list reads as it did with ui 0.6:
//   strip  "1 of 2 seats taken", "seats full", "press ✕ to join"
//   list   CONNECTED on a controller with no player (the Players sheet's
//          Available controllers)
// `takePosition` also tells the roster that a place counts once its player
// has a seat on the bike, as 0.6 counted.

// `places` are the game's words for the lab's order in a team (0, 1), for a row that
// carries `orderInTeam` and no position of the game's own (none does today).

/** @type {{ slots: string, slotted: string, available: string, positioned: string, takePosition: string, places: string[] }} */
export const ROSTER_LABELS = Object.freeze({
  slots: 'seats',
  slotted: 'JOINED',
  available: 'CONNECTED',
  positioned: 'SEATED',
  takePosition: 'take a seat',
  places: ['Captain', 'Stoker'],
});
