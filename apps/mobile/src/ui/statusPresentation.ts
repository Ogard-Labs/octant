import type { ThreadBoardPullRequestState } from "@octant/contracts";
import {
  STATUS_TONE_ROLE,
  type StatusGlyph,
  type StatusTone,
  type StatusToneRole,
} from "@octant/theme/status-presentation";
import type { ThemeColors } from "../../design-system/tokens";
import type { MobileIconName } from "./symbols";

/**
 * The phone's side of the shared status table: which of its colours draws a
 * tone, and which of its icons draws a glyph. The phone once chose its own
 * colours per screen, so a thread waiting on an approval and a pull request
 * whose checks were running were both amber, and an approved review was
 * purple; the desktop reads the same states from one table.
 */

/** Each theme role the table names, as the phone's colour of that role. */
const ROLE_COLOR: Readonly<Record<StatusToneRole, keyof ThemeColors>> = {
  "warning-text": "warning",
  "palette-blue": "paletteBlue",
  "success-text": "success",
  "danger-text": "danger",
  // The meta ink, which the phone holds at 4.5:1 on its own cards.
  "text-muted": "textTertiary",
};

/** The ink a state's glyph and word are drawn in. */
export function statusInk(tone: StatusTone, colors: ThemeColors): string {
  return colors[ROLE_COLOR[STATUS_TONE_ROLE[tone]]];
}

/**
 * A chip's word: only a positive or negative state keeps its colour, since a
 * chip never carries amber and a held, running or neutral chip reads in the
 * secondary ink (DESIGN.md, OctantStatusChip).
 */
export function statusChipInk(tone: StatusTone, colors: ThemeColors): string {
  return tone === "positive" || tone === "negative"
    ? statusInk(tone, colors)
    : colors.textSecondary;
}

/**
 * A pull request's own colour, for its state alone. The table's tone would
 * draw a merged request green like an open one; the desktop draws it in the
 * host's purple, which the phone has as `merged`.
 */
export function pullRequestStateInk(
  state: ThreadBoardPullRequestState,
  colors: ThemeColors,
): string {
  switch (state) {
    case "open":
      return statusInk("positive", colors);
    case "draft":
    case "unknown":
      return statusInk("neutral", colors);
    case "merged":
      return colors.merged;
    case "closed":
      return statusInk("negative", colors);
  }
}

/** Every status glyph but the spinner, which turns and so is no still icon. */
export type StillStatusGlyph = Exclude<StatusGlyph, "spinner">;

/**
 * Each status glyph as the phone's icon; `Icon.ios` draws the system symbol
 * `symbols.ts` names for it. A spinning state draws the system's activity
 * indicator instead. Ionicons has no draft or closed pull request: both draw
 * the pull request, and the row says which in a word.
 */
export const STATUS_GLYPH_ICONS: Readonly<Record<StillStatusGlyph, MobileIconName>> = {
  shield: "shield-outline",
  question: "help-circle-outline",
  alert: "alert-circle-outline",
  clock: "time-outline",
  "clock-fading": "hourglass-outline",
  check: "checkmark",
  "check-circle": "checkmark-circle-outline",
  cross: "close-circle-outline",
  "x-circle": "close-circle-outline",
  pause: "pause-circle-outline",
  dot: "ellipse-outline",
  "pull-request": "git-pull-request-outline",
  "pull-request-draft": "git-pull-request-outline",
  "pull-request-merged": "git-merge-outline",
  "pull-request-closed": "git-pull-request-outline",
  "pull-request-queued": "git-pull-request-outline",
  plus: "add",
  minus: "remove",
  "arrow-right": "arrow-forward",
};
