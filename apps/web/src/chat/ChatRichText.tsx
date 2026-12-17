import { Fragment, memo, useCallback, type ReactNode } from "react";
import {
  renderTextWithPullRequestReferences,
  usePullRequestCatalog,
  usePullRequestThreadScope,
} from "../code/PullRequestReferenceCatalog";
import { Markdown } from "../markdown/Markdown";
import { useTrackerReferenceResolutions } from "../tracker/TrackerReferenceContext";
import { splitPlainTextWithTrackerReferences } from "../tracker/TrackerReferenceText";

export interface ChatRichTextProps {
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
export const ChatRichText = memo(function ChatRichText(props: ChatRichTextProps) {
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
  return <Markdown body={props.body} className="chat-rich-text" transformText={transformText} />;
});

// A pair of whole counts in prose, such as "+112/−23" or "+4,088 -174".
// Require both signs and word separation from paths, units and decimal fractions.
const DIFF_COUNTS =
  /(?<=^|[\s([{])(\+\d+(?:,\d{3})*)([ \t]*\/[ \t]*|[ \t]+)([−-]\d+(?:,\d{3})*)(?=[.,;:!?]?(?:$|[\s)\]}]))/gu;

function renderDiffCounts(text: string): ReactNode {
  if (!text.includes("+")) return text;
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(DIFF_COUNTS)) {
    const [pair, added, separator, removed] = match;
    parts.push(
      <Fragment key={match.index}>
        {text.slice(cursor, match.index)}
        <span data-diff-kind="addition">{added}</span>
        {separator}
        <span data-diff-kind="deletion">{removed}</span>
      </Fragment>,
    );
    cursor = match.index + pair.length;
  }
  if (cursor === 0) return text;
  parts.push(text.slice(cursor));
  return parts;
}
