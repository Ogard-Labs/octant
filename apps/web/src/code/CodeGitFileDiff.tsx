import type { CodeClient } from "@octant/client-runtime/code-client";
import type { CodeThreadId } from "@octant/contracts/code";
import type { CodeEvidenceReference, CodeOperationId } from "@octant/contracts/code-operations";
import { useEffect, useMemo, useRef, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { parseUnifiedDiff } from "./unifiedDiff";
import { useDiffDisplay } from "./diffDisplayMask";
import { UnifiedDiffList } from "./UnifiedDiffList";

type Content =
  | { readonly kind: "loading"; readonly contentId: string }
  | { readonly kind: "ready"; readonly contentId: string; readonly text: string }
  | { readonly kind: "unavailable"; readonly contentId: string };

/**
 * One changed file's lines under the Git pane's list, drawn by the Review
 * tool's diff view from the same Git observation the list came from, so a
 * person reads what they are about to commit without leaving the pane.
 */
export function CodeGitFileDiff(props: {
  readonly read: CodeClient["operationContent"];
  readonly threadId: CodeThreadId;
  readonly operationId: CodeOperationId;
  readonly evidence: CodeEvidenceReference;
  readonly path: string;
  /** A file Git does not track is never in its diff. */
  readonly untracked: boolean;
}) {
  const contentId = String(props.evidence.contentId);
  const [content, setContent] = useState<Content>({ kind: "loading", contentId });
  const scroller = useRef<HTMLDivElement>(null);
  const read = props.read;
  useEffect(() => {
    const abort = new AbortController();
    setContent({ kind: "loading", contentId });
    void read(props.threadId, props.operationId, props.evidence.contentId, abort.signal)
      .then((bytes) => {
        if (abort.signal.aborted) return;
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        setContent({ kind: "ready", contentId, text });
      })
      .catch(() => {
        if (!abort.signal.aborted) setContent({ kind: "unavailable", contentId });
      });
    return () => abort.abort();
  }, [read, props.threadId, props.operationId, props.evidence.contentId, contentId]);
  const text = content.kind === "ready" && content.contentId === contentId ? content.text : "";
  const files = useMemo(() => (text === "" ? [] : parseUnifiedDiff(text)), [text]);
  const file = files.find((entry) => entry.path === props.path);
  // The host keeps a bounded part of a large diff. A file past the cut is not
  // a file without changes, and a file at the cut may show only its start.
  const cut = props.evidence.truncated === true;
  const display = useDiffDisplay();
  const path = display.text(props.path);
  const name = path.slice(path.lastIndexOf("/") + 1);

  return (
    <div
      aria-label={`Changes in ${path}`}
      className="code-git-pane__diff"
      ref={scroller}
      role="region"
    >
      {content.kind === "loading" || content.contentId !== contentId ? (
        <OctantEmpty state="loading" title="Loading diff" />
      ) : content.kind === "unavailable" ? (
        <OctantEmpty
          message="Git's record of these changes could not be read."
          state="warning"
          title="Diff can't be read"
        />
      ) : file === undefined ? (
        <OctantEmpty
          detail={
            props.untracked
              ? `${name} is new and Git does not track it yet, so it has no lines to compare.`
              : cut
                ? `The diff is too large to keep whole, and it was cut before ${name}.`
                : `Git's diff holds no lines for ${name}.`
          }
          layout="line"
          title={
            cut && !props.untracked ? "This file's diff is not shown" : "No diff for this file"
          }
        />
      ) : (
        <>
          {cut ? (
            <OctantAlert layout="row" tone="warning">
              <strong>This diff is truncated and is not complete.</strong>
            </OctantAlert>
          ) : null}
          <UnifiedDiffList files={[file]} getScrollElement={() => scroller.current} />
        </>
      )}
    </div>
  );
}
