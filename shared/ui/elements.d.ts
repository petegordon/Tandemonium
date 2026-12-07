// Tag-name → class map so DOM lookups are typed without a build step:
//   const b = document.createElement('uf-button');   // UfButton
//   document.querySelector('uf-button')?.variant;     // 'primary' | …
// Maintained by tools/ui-kit/new-element.mjs — one entry per element.

// uf:elements-imports
import type { UfAchievementSheet } from './elements/uf-achievement-sheet.js';
import type { UfAchievementDetail } from './elements/uf-achievement-detail.js';
import type { UfAchievementGrid } from './elements/uf-achievement-grid.js';
import type { UfPips } from './elements/uf-pips.js';
import type { UfPlayerCard } from './elements/uf-player-card.js';
import type { UfAchievement } from './elements/uf-achievement.js';
import type { UfLedger } from './elements/uf-ledger.js';
import type { UfStat } from './elements/uf-stat.js';
import type { UfQr } from './elements/uf-qr.js';
import type { UfKeypad } from './elements/uf-keypad.js';
import type { UfJoinCode } from './elements/uf-join-code.js';
import type { UfCard } from './elements/uf-card.js';
import type { UfSetting } from './elements/uf-setting.js';
import type { UfSystemBar } from './elements/uf-system-bar.js';
import type { UfSheet } from './elements/uf-sheet.js';
import type { UfControllerRoster } from './elements/uf-controller-roster.js';
import type { UfTeam } from './elements/uf-team.js';
import type { UfControllerGlyph } from './elements/uf-controller-glyph.js';
import type { UfChip } from './elements/uf-chip.js';
import type { UfPlayerController } from './elements/uf-player-controller.js';
import type { UfSeat } from './elements/uf-seat.js';
import type { UfPerson } from './elements/uf-person.js';
import type { UfFlow } from './elements/uf-flow.js';
import type { UfStep } from './elements/uf-step.js';
import type { UfButton } from './elements/uf-button.js';

declare global {
  interface HTMLElementTagNameMap {
    // uf:elements-map
    'uf-achievement-sheet': UfAchievementSheet;
    'uf-achievement-detail': UfAchievementDetail;
    'uf-achievement-grid': UfAchievementGrid;
    'uf-pips': UfPips;
    'uf-player-card': UfPlayerCard;
    'uf-achievement': UfAchievement;
    'uf-ledger': UfLedger;
    'uf-stat': UfStat;
    'uf-qr': UfQr;
    'uf-keypad': UfKeypad;
    'uf-join-code': UfJoinCode;
    'uf-card': UfCard;
    'uf-setting': UfSetting;
    'uf-system-bar': UfSystemBar;
    'uf-sheet': UfSheet;
    'uf-controller-roster': UfControllerRoster;
    'uf-team': UfTeam;
    'uf-controller-glyph': UfControllerGlyph;
    'uf-chip': UfChip;
    'uf-player-controller': UfPlayerController;
    /** @deprecated Use 'uf-player-controller'. */
    'uf-seat': UfSeat;
    'uf-person': UfPerson;
    'uf-flow': UfFlow;
    'uf-step': UfStep;
    'uf-button': UfButton;
  }
}

export {};
