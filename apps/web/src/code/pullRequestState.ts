import {
  PULL_REQUEST_PRESENTATION,
  type PullRequestPresentationState,
  type StatusGlyph,
  type StatusTone,
} from "@octant/theme/status-presentation";
import { STATUS_GLYPH_ICONS } from "../ui/StatusGlyph";
import type { IconComponent } from "../ui/icons";

export type PullRequestStateKind = "open" | "draft" | "merged" | "closed" | "unknown";

/** One state's glyph, words and colour role, shared by every surface that names a pull request. */
export interface PullRequestStateMark<
  Kind extends PullRequestPresentationState = PullRequestStateKind,
> {
  readonly label: string;
  /** Names the `--oct-pr-*` token the `data-pr-state` rule paints with. */
  readonly tone: Kind;
  /** The state's tone and glyph name in the shared presentation table. */
  readonly statusTone: StatusTone;
  readonly glyph: StatusGlyph;
  readonly Icon: IconComponent;
}

function markOf<Kind extends PullRequestPresentationState>(
  state: Kind,
): PullRequestStateMark<Kind> {
  const presentation = PULL_REQUEST_PRESENTATION[state];
  return {
    label: presentation.label,
    tone: state,
    statusTone: presentation.tone,
    glyph: presentation.glyph,
    Icon: STATUS_GLYPH_ICONS[presentation.glyph],
  };
}

const MARKS: { readonly [Kind in PullRequestPresentationState]: PullRequestStateMark<Kind> } = {
  open: markOf("open"),
  draft: markOf("draft"),
  queued: markOf("queued"),
  merged: markOf("merged"),
  closed: markOf("closed"),
  unknown: markOf("unknown"),
};

export function pullRequestStateMark<Kind extends PullRequestPresentationState>(
  state: Kind,
): PullRequestStateMark<Kind> {
  return MARKS[state];
}

/** A list row reports `draft` beside an `open` state; a draft only exists while open. */
export function pullRequestRowStateMark(row: {
  readonly state: PullRequestStateKind;
  readonly draft: boolean;
}): PullRequestStateMark {
  return MARKS[row.state === "open" && row.draft ? "draft" : row.state];
}
