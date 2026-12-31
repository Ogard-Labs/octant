import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { CheckoutThreadView } from "@octant/contracts/checkout-threads";
import type { CodeChangesSinceMessageResult } from "@octant/contracts/code-changes-since-message";
import { useEffect, useMemo, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { UnifiedDiffList } from "./UnifiedDiffList";
import type { CodeMessageReviewRequest } from "./codeReviewNavigation";
import { parseUnifiedDiff } from "./unifiedDiff";
import { absoluteTimeFormatter } from "../lib/relativeTime";

interface Props {
  readonly client: Pick<CheckoutThreadClient, "readChangesSinceMessage">;
  readonly view: {
    readonly thread: Pick<CheckoutThreadView["thread"], "id" | "executionPolicy" | "checkoutId">;
    readonly checkout: Pick<CheckoutThreadView["checkout"], "id">;
  };
  readonly request: CodeMessageReviewRequest;
  readonly onFullReview: () => void;
}

export function CodeMessageReview({ client, view, request, onFullReview }: Props) {
  const { checkoutId, sinceOperationId } = request;
  const { id: threadId } = view.thread;
  const unavailable =
    checkoutId === undefined
      ? "This message has no recorded checkout. Its starting point is unknown."
      : checkoutId !== view.checkout.id || checkoutId !== view.thread.checkoutId
        ? "This message belongs to a different checkout. Its checkpoint cannot be compared here."
        : view.thread.executionPolicy === "plan"
          ? "Plan access cannot capture a new checkout snapshot. You can still review saved turn captures."
          : client.readChangesSinceMessage === undefined
            ? "This version of Octant cannot show changes since a message."
            : undefined;
  // Reopening the same message asks for a new snapshot. Never display a prior
  // response during a switch, even for the frame before the effect runs.
  const scope = useMemo(
    () => ({ request, threadId, client, unavailable }),
    [request, threadId, client, unavailable],
  );
  const [answer, setAnswer] = useState<{
    scope: typeof scope;
    result: CodeChangesSinceMessageResult;
  }>();
  useEffect(() => {
    if (unavailable !== undefined || checkoutId === undefined || !client.readChangesSinceMessage)
      return;
    const controller = new AbortController();
    const receive = (result: CodeChangesSinceMessageResult) => {
      if (!controller.signal.aborted) setAnswer({ scope, result });
    };
    void client
      .readChangesSinceMessage(
        { threadId, checkoutId, turnOperationId: sinceOperationId },
        controller.signal,
      )
      .then(receive, () =>
        receive({
          status: "unavailable",
          explanation:
            "Could not compare this checkout. Check your access and connection, then reopen the message review.",
        }),
      );
    return () => controller.abort();
  }, [scope, threadId, checkoutId, sinceOperationId, client, unavailable]);
  const result = answer?.scope === scope ? answer.result : undefined;
  const reason = unavailable ?? (result?.status === "unavailable" ? result.explanation : undefined);
  return (
    <section className="code-diff-pane" aria-label="Changes since this message">
      <header className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <h1>Changes since this message</h1>
        <OctantButton size="sm" variant="secondary" type="button" onClick={onFullReview}>
          Full review
        </OctantButton>
      </header>
      {reason !== undefined ? (
        <OctantEmpty state="warning" title="Comparison unavailable" message={reason} />
      ) : result?.status === "ready" ? (
        <Snapshot key={sinceOperationId} result={result} />
      ) : (
        <OctantEmpty state="loading" title="Comparing changes" />
      )}
    </section>
  );
}

function Snapshot({
  result,
}: {
  readonly result: Extract<CodeChangesSinceMessageResult, { status: "ready" }>;
}) {
  const files = useMemo(() => parseUnifiedDiff(result.diff.text), [result.diff.text]);
  const partial = result.changedFiles.truncated || result.diff.truncated;
  return (
    <>
      <p role="status">
        <span>
          Before this message <code>{result.baseline.slice(0, 8)}</code>
        </span>
        {" → "}
        <span>
          Snapshot <code>{result.tree.slice(0, 8)}</code> at{" "}
          <time dateTime={result.capturedAt}>
            {absoluteTimeFormatter.format(result.capturedAt)}
          </time>
        </span>
        <br />
        Changes may include edits by other people or agents.
      </p>
      {partial ? (
        <OctantAlert layout="row" tone="warning">
          <p>Partial comparison. Some paths or changes were omitted.</p>
        </OctantAlert>
      ) : null}
      {files.length > 0 ? (
        <div className="code-diff-pane__stack">
          <UnifiedDiffList files={files} />
        </div>
      ) : !partial && result.changedFiles.total === 0 && result.diff.text === "" ? (
        <OctantEmpty state="neutral" title="No changes since this message" />
      ) : (
        <OctantEmpty
          message="Files changed since this message, but the comparison could not be drawn."
          state="warning"
          title="Changes can't be shown"
        />
      )}
    </>
  );
}
