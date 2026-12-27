import type { StatusGlyph as StatusGlyphName } from "@octant/theme/status-presentation";
import { OctantSpinner } from "./base/OctantSpinner";
import {
  ArrowRight,
  Check,
  CircleAlert,
  CircleX,
  CircleCheck,
  Issue,
  CircleHelp,
  CirclePause,
  Clock,
  ClockFading,
  GitMerge,
  GitMergeQueue,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  LoaderCircle,
  Minus,
  Plus,
  Shield,
  X,
  type IconComponent,
} from "./icons";

/**
 * The one place a status glyph name from the shared presentation table becomes
 * an icon, so the sidebar, Home and Environment cannot draw one state with
 * two different glyphs.
 */
export const STATUS_GLYPH_ICONS: Readonly<Record<StatusGlyphName, IconComponent>> = {
  spinner: LoaderCircle,
  shield: Shield,
  question: CircleHelp,
  alert: CircleAlert,
  clock: Clock,
  "clock-fading": ClockFading,
  check: Check,
  "check-circle": CircleCheck,
  cross: X,
  "x-circle": CircleX,
  pause: CirclePause,
  dot: Issue,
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
