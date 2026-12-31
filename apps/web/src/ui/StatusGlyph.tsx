import type { StatusGlyph as StatusGlyphName } from "@octant/theme/status-presentation";
import { OctantSpinner } from "./base/OctantSpinner";
import {
  ArrowRight,
  Check,
  GitMerge,
  GitMergeQueue,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Minus,
  Plus,
  StateFailed,
  StateFinished,
  StateIdle,
  StateLater,
  StateLimited,
  StateNeedsYou,
  StatePaused,
  StateWaiting,
  StateWorking,
  X,
  type IconComponent,
} from "./icons";

/**
 * The one place a status glyph name from the shared presentation table becomes
 * an icon, so the sidebar, Home and Environment cannot draw one state with
 * two different glyphs. The state work is in is a mark of dots, and so is a
 * request: whatever it asks for, it waits for the same person, and the words
 * and buttons beside it say what it wants. The facts of a pull request keep the
 * family's icons.
 */
export const STATUS_GLYPH_ICONS: Readonly<Record<StatusGlyphName, IconComponent>> = {
  spinner: StateWorking,
  "needs-you": StateNeedsYou,
  shield: StateNeedsYou,
  question: StateNeedsYou,
  alert: StateLimited,
  clock: StateLater,
  "clock-fading": StateWaiting,
  check: Check,
  "check-circle": StateFinished,
  cross: X,
  "x-circle": StateFailed,
  pause: StatePaused,
  dot: StateIdle,
  "pull-request": GitPullRequest,
  "pull-request-draft": GitPullRequestDraft,
  "pull-request-merged": GitMerge,
  "pull-request-closed": GitPullRequestClosed,
  "pull-request-queued": GitMergeQueue,
  plus: Plus,
  minus: Minus,
  "arrow-right": ArrowRight,
};

/**
 * A status glyph, decorative: the word or the name beside it says the state.
 * The spinner turns, as every running mark in the app does.
 */
export function StatusGlyph(props: {
  readonly glyph: StatusGlyphName;
  /** 16 beside a row's text, in a chip and in a header. Not every state glyph is drawn at 12. */
  readonly size: 16;
}) {
  if (props.glyph === "spinner") return <OctantSpinner size={props.size} />;
  const Icon = STATUS_GLYPH_ICONS[props.glyph];
  return <Icon aria-hidden="true" size={props.size} />;
}
