import type { ThreadBoardPullRequestState } from "@octant/contracts";
import type { TrackerMentionCandidate } from "@octant/contracts/tracker-mention-search";
import type { IssueStateMark } from "../issues/issuePresentation";
import {
  STATUS_TONE_ROLE,
  type StatusGlyph,
  type StatusTone,
  type StatusToneRole,
} from "@octant/theme/status-presentation";
import type { ThemeColors } from "../../design-system/tokens";
import type { DrawnIconName, MobileIconName } from "./symbols";

/**
 * The phone's side of the shared status table: which of its colours draws a
 * tone, and which of its icons draws a glyph. The phone once chose its own
 * colours per screen, so a thread waiting on an approval and a pull request
 * whose checks were running were both amber, and an approved review was
 * purple; the desktop reads the same states from one table.
 */

/** Each theme role the table names, as the phone's colour for that state. */
const ROLE_COLOR: Readonly<Record<StatusToneRole, keyof ThemeColors>> = {
  "warning-text": "warning",
  // The phone has no colour of its own for work under way: ink.
  "progress-text": "textSecondary",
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
 * The ink of a state's word. It takes the mark's colour only where something
 * waits for the person or went wrong; every other word keeps the ink of its
 * line, so a list of running and finished work stays quiet.
 */
export function stateWordInk(tone: StatusTone, colors: ThemeColors): string {
  return tone === "held" || tone === "negative" ? statusInk(tone, colors) : colors.textSecondary;
}

export type ForgeStatusTone = StatusTone | "queued";

export function forgeStatusInk(tone: ForgeStatusTone, colors: ThemeColors): string {
  switch (tone) {
    case "positive":
      return colors.forgeOpen;
    case "negative":
      return colors.forgeClosed;
    case "neutral":
      return colors.forgeMuted;
    case "progress":
      return colors.forgeProgress;
    case "queued":
      return colors.forgeQueued;
    case "held":
      return statusInk(tone, colors);
  }
}

/** `stateWordInk` for the states a pull request or an issue is in at its host. */
export function forgeWordInk(tone: ForgeStatusTone, colors: ThemeColors): string {
  return tone === "held" || tone === "negative"
    ? forgeStatusInk(tone, colors)
    : colors.textSecondary;
}

/** The request's lifecycle stays independent of its checks and reviews. */
export function pullRequestStateInk(
  state: ThreadBoardPullRequestState,
  colors: ThemeColors,
): string {
  switch (state) {
    case "open":
      return colors.forgeOpen;
    case "draft":
    case "unknown":
      return colors.forgeMuted;
    case "merged":
      return colors.forgeMerged;
    case "closed":
      return colors.forgeClosed;
  }
}

const STATE_ICONS: Readonly<Record<IssueStateMark["look"], MobileIconName>> = {
  waiting: "ellipse-outline",
  open: "radio-button-on",
  progress: "radio-button-on",
  done: "checkmark-circle-outline",
  dropped: "remove-circle-outline",
  closed: "checkmark-circle-outline",
};

export function issueStateIcon(state: IssueStateMark): MobileIconName {
  return STATE_ICONS[state.look];
}

/** Use the same lifecycle colours for tracker references, badges and icons. */
export function issueStateInk(state: Pick<IssueStateMark, "look">, colors: ThemeColors): string {
  switch (state.look) {
    case "open":
    case "closed":
      return pullRequestStateInk(state.look, colors);
    case "progress":
      return colors.forgeOpen;
    case "done":
      return colors.forgeMerged;
    case "waiting":
    case "dropped":
      return colors.forgeMuted;
  }
}

/** The # menu gets a display name, not a Linear workflow type or GitHub close reason. */
export function trackerMentionInk(
  candidate: Pick<TrackerMentionCandidate, "kind" | "state">,
  colors: ThemeColors,
): string {
  const state = candidate.state.trim().toLowerCase();
  if (candidate.kind === "pull-request") {
    return pullRequestStateInk(
      state === "open" || state === "merged" || state === "draft" || state === "closed"
        ? state
        : "unknown",
      colors,
    );
  }
  switch (state) {
    case "open":
      return issueStateInk({ look: "open" }, colors);
    case "started":
    case "in progress":
    case "in review":
      return issueStateInk({ look: "progress" }, colors);
    case "done":
    case "completed":
      return issueStateInk({ look: "done" }, colors);
    case "closed":
      return issueStateInk({ look: "closed" }, colors);
    default:
      return colors.forgeMuted;
  }
}

/** Every status glyph but the spinner, which turns and so is no still icon. */
export type StillStatusGlyph = Exclude<StatusGlyph, "spinner">;

/**
 * Each status glyph as the phone draws it: the state work is in is a mark of
 * dots, the desktop's own, and the facts of a pull request keep their icons.
 * What spins is `DotSpinner`. Ionicons has no draft or closed pull request:
 * both draw the pull request, and the row says which in a word.
 */
export const STATUS_GLYPH_ICONS: Readonly<Record<StillStatusGlyph, DrawnIconName>> = {
  "needs-you": "state-needs-you",
  shield: "state-needs-you",
  question: "state-needs-you",
  alert: "state-limited",
  clock: "state-later",
  "clock-fading": "state-waiting",
  check: "checkmark",
  "check-circle": "state-finished",
  cross: "close",
  "x-circle": "state-failed",
  pause: "state-paused",
  dot: "state-idle",
  "pull-request": "git-pull-request-outline",
  "pull-request-draft": "git-pull-request-outline",
  "pull-request-merged": "git-merge-outline",
  "pull-request-closed": "git-pull-request-outline",
  "pull-request-queued": "git-pull-request-outline",
  plus: "add",
  minus: "remove",
  "arrow-right": "arrow-forward",
};
