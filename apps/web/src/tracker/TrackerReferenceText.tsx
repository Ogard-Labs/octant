import { Fragment, type ReactNode } from "react";
import type { TrackerReferenceResolution } from "@octant/contracts";
import { recognizeTrackerReferences, type TrackerReferenceSpan } from "@octant/domain";
import {
  renderTextWithPullRequestReferences,
  usePullRequestCatalog,
  usePullRequestThreadScope,
} from "../code/PullRequestReferenceCatalog";
import { pullRequestStateMark } from "../code/pullRequestState";
import { TrackerMentionIcon } from "../trackerMentions/trackerMentionPresentation";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { INLINE_REFERENCE_CLASS, InlineReferenceFace } from "../ui/InlineReference";
import { useTrackerReferenceResolutions } from "./TrackerReferenceContext";
import { trackerReferenceIdentity } from "./trackerReferenceResolve";

export interface TrackerReferenceTextProps {
  readonly text: string;
  /** When true, wrap the result in a paragraph. Default is an inline span. */
  readonly asParagraph?: boolean;
  /** Optional formatter for unmatched plain text segments (e.g. inline prompt chips). */
  readonly renderPlainText?: (slice: string) => ReactNode;
}

/**
 * Render a text run with recognized tracker tags replaced by title/status
 * chips when resolution succeeds. Unclaimed, unavailable, and not-found tags
 * stay as ordinary text (fail closed).
 */
export function TrackerReferenceText(props: TrackerReferenceTextProps) {
  const { spans, byIdentity } = useTrackerReferenceResolutions(props.text);
  const prCatalog = usePullRequestCatalog();
  const prThreadScope = usePullRequestThreadScope();
  const content =
    prCatalog === undefined
      ? renderWithTrackerReferences(props.text, spans, byIdentity, props.renderPlainText)
      : renderTextWithPullRequestReferences(props.text, prCatalog, prThreadScope, (slice) =>
          splitPlainTextWithTrackerReferences(slice, byIdentity, props.renderPlainText),
        );
  if (props.asParagraph === true) {
    return <p className="tracker-reference-text">{content}</p>;
  }
  return <span className="tracker-reference-text">{content}</span>;
}

export function renderWithTrackerReferences(
  text: string,
  spans: ReadonlyArray<TrackerReferenceSpan>,
  byIdentity: ReadonlyMap<string, TrackerReferenceResolution>,
  renderPlainText?: (slice: string) => ReactNode,
): ReactNode {
  const plain = (slice: string): ReactNode =>
    renderPlainText === undefined ? slice : renderPlainText(slice);
  if (spans.length === 0) return plain(text);
  const parts: ReactNode[] = [];
  let cursor = 0;
  spans.forEach((span, index) => {
    if (span.start > cursor) {
      parts.push(<Fragment key={`t-${cursor}`}>{plain(text.slice(cursor, span.start))}</Fragment>);
    }
    const resolution = byIdentity.get(trackerReferenceIdentity(span.reference));
    if (resolution?.status === "resolved") {
      parts.push(<TrackerReferenceChip key={`r-${span.start}-${index}`} resolution={resolution} />);
    } else {
      parts.push(<Fragment key={`r-${span.start}-${index}`}>{plain(span.reference.raw)}</Fragment>);
    }
    cursor = span.end;
  });
  if (cursor < text.length) {
    parts.push(<Fragment key={`t-${cursor}`}>{plain(text.slice(cursor))}</Fragment>);
  }
  return parts;
}

/**
 * Inline reference for a resolved tracker tag. The tooltip carries title and
 * status; the visible label stays the typed raw token so the transcript does
 * not invent a different identity than the journal text.
 */
export function TrackerReferenceChip(props: {
  readonly resolution: Extract<TrackerReferenceResolution, { readonly status: "resolved" }>;
}) {
  const { resolution } = props;
  const stateLabel = chipStateLabel(resolution);
  const label = (
    <span className="tracker-reference-chip__tooltip">
      <span className="tracker-reference-chip__title">{resolution.title}</span>
      <span className="tracker-reference-chip__state">{stateLabel}</span>
    </span>
  );
  return (
    <OctantTooltip label={label} side="top">
      <a
        aria-label={`${resolution.reference.raw}: ${resolution.title} (${stateLabel})`}
        className={INLINE_REFERENCE_CLASS}
        href={resolution.url}
        rel="noreferrer"
        target="_blank"
      >
        <InlineReferenceFace
          glyph={chipGlyph(resolution)}
          label={resolution.reference.raw}
          meta={stateLabel}
          {...(resolution.kind === "pull-request" ? { pullRequestState: resolution.state } : {})}
        />
      </a>
    </OctantTooltip>
  );
}

/** A pull request's state glyph; an issue's tracker glyph, its state in the word beside it. */
function chipGlyph(
  resolution: Extract<TrackerReferenceResolution, { readonly status: "resolved" }>,
): ReactNode {
  if (resolution.kind === "pull-request") {
    const { Icon } = pullRequestStateMark(resolution.state);
    return <Icon size={16} />;
  }
  return (
    <TrackerMentionIcon
      kind={resolution.reference.patternKind === "tracker-key" ? "linear-issue" : "github-issue"}
    />
  );
}

function chipStateLabel(
  resolution: Extract<TrackerReferenceResolution, { readonly status: "resolved" }>,
): string {
  if (resolution.kind === "pull-request") {
    if (resolution.state === "draft") return "Draft";
    if (resolution.state === "merged") return "Merged";
    if (resolution.state === "closed") return "Closed";
    return "Open";
  }
  return resolution.state === "closed" ? "Closed" : "Open";
}

/** Split used by ChatRichText plain tokens. */
export function splitPlainTextWithTrackerReferences(
  text: string,
  byIdentity: ReadonlyMap<string, TrackerReferenceResolution>,
  renderPlainText?: (slice: string) => ReactNode,
): ReactNode {
  if (text.length === 0) return text;
  if (byIdentity.size === 0) {
    return renderPlainText === undefined ? text : renderPlainText(text);
  }
  const spans = recognizeTrackerReferences(text);
  return renderWithTrackerReferences(text, spans, byIdentity, renderPlainText);
}
