import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CodeEvidenceReference, CodeOperationId } from "@octant/contracts/code-operations";
import { useEffect, useMemo, useRef, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { parseUnifiedDiff, type ParsedDiffFile } from "./unifiedDiff";
import { useDiffDisplay } from "./diffDisplayMask";
import { UnifiedDiffList } from "./UnifiedDiffList";

/** The checkout's whole diff, as the Git observation kept it. */
export interface GitDiffReading {
  readonly kind: "loading" | "ready" | "unavailable";
  readonly files: ReadonlyArray<ParsedDiffFile>;
  /** The host keeps a bounded part of a large diff; the rest is not in it. */
  readonly cut: boolean;
}

type Content =
  | { readonly kind: "ready"; readonly contentId: string; readonly text: string }
  | { readonly kind: "unavailable"; readonly contentId: string };

/** Reads the diff an observation names once, for its lines and every row's counts. */
export function useGitDiff(props: {
  readonly read: CheckoutThreadClient["operationContent"] | undefined;
  readonly threadId: ThreadId;
  readonly operationId: CodeOperationId;
  readonly evidence: CodeEvidenceReference;
}): GitDiffReading {
  const contentId = String(props.evidence.contentId);
  const [content, setContent] = useState<Content>();
  const { evidence, operationId, read, threadId } = props;
  useEffect(() => {
    if (read === undefined) return;
    const abort = new AbortController();
    void read(threadId, operationId, evidence.contentId, abort.signal)
      .then((bytes) => {
        if (abort.signal.aborted) return;
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        setContent({ kind: "ready", contentId, text });
      })
      .catch(() => {
        if (!abort.signal.aborted) setContent({ kind: "unavailable", contentId });
      });
    return () => abort.abort();
  }, [read, threadId, operationId, evidence.contentId, contentId]);
  const current = content?.contentId === contentId ? content : undefined;
  const text = current?.kind === "ready" ? current.text : "";
  const files = useMemo(() => (text === "" ? [] : parseUnifiedDiff(text)), [text]);
  return { kind: current?.kind ?? "loading", files, cut: evidence.truncated === true };
}

/**
 * One changed file's lines under the Git pane's list, drawn by the Review
 * tool's diff view from the same Git observation the list came from, so a
 * person reads what they are about to commit without leaving the pane.
 */
export function CodeGitFileDiff(props: {
  readonly diff: GitDiffReading;
  readonly path: string;
  /** A file Git does not track is never in its diff. */
  readonly untracked: boolean;
}) {
  const { cut, files, kind } = props.diff;
  const scroller = useRef<HTMLDivElement>(null);
  const file = files.find((entry) => entry.path === props.path);
  // A file past the cut is not a file without changes, and a file at the cut
  // may show only its start.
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
      {kind === "loading" ? (
        <OctantEmpty state="loading" title="Loading diff" />
      ) : kind === "unavailable" ? (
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
