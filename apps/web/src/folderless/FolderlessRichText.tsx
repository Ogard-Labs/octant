import { memo, useCallback, type ReactNode } from "react";
import {
  renderTextWithPullRequestReferences,
  usePullRequestCatalog,
  usePullRequestThreadScope,
} from "../checkout/PullRequestReferenceCatalog";
import { Markdown, renderDiffCounts, StaticMarkdown } from "../markdown/Markdown";
import { useTrackerReferenceResolutions } from "../tracker/TrackerReferenceContext";
import { splitPlainTextWithTrackerReferences } from "../tracker/TrackerReferenceText";
import { useTranscriptMarkdown } from "../transcript/displayMask";

export interface FolderlessRichTextProps {
  readonly body: string;
}

/**
 * A reply, rendered as Markdown with tracker references and locally held pull
 * request mentions resolved in its prose.
 *
 * The resolution is why this is a thread surface rather than the shared
 * renderer: tracker references reach the tracker over the network on a
 * debounce, while pull request mentions read only what Octant already holds.
 */
export const FolderlessRichText = memo(function FolderlessRichText(props: FolderlessRichTextProps) {
  const display = useTranscriptMarkdown(props.body);
  // Project before Markdown creates attributes or splits code into tokens.
  // Keep substituted text out of reference resolution and link actions.
  if (display) return <StaticMarkdown tree={display.tree} className="thread-rich-text" />;
  return <ResolvedFolderlessRichText body={props.body} />;
});

function ResolvedFolderlessRichText(props: FolderlessRichTextProps) {
  const { byIdentity } = useTrackerReferenceResolutions(props.body, { computeSpans: false });
  const prCatalog = usePullRequestCatalog();
  const prThreadScope = usePullRequestThreadScope();
  // Stable per resolution set so the memoized renderer below can keep its
  // parse; an inline closure would be a new prop on every render.
  const transformText = useCallback(
    (text: string): ReactNode =>
      renderTextWithPullRequestReferences(text, prCatalog, prThreadScope, (slice) =>
        splitPlainTextWithTrackerReferences(slice, byIdentity, renderDiffCounts),
      ),
    [byIdentity, prCatalog, prThreadScope],
  );
  return <Markdown body={props.body} className="thread-rich-text" transformText={transformText} />;
}
