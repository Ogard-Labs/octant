import { OctantEmpty } from "../ui/base/OctantEmpty";
import { lazy, Suspense, useMemo, useState } from "react";
import { ReviewToolbarSlotContext, ReviewViewShownContext } from "../checkout/reviewToolbarSlot";
import { createGitHistoryClient } from "@octant/client-runtime/git-history-client";
import type { DockReviewToolProps } from "../shell/DockReviewTool";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import { LocalCommitsPanel } from "./LocalCommitsPanel";
import { SavedAgentReview, type AgentResultReviewRequest } from "./SavedAgentReview";
import { useDockBarControls } from "../shell/dockBarControls";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import "./git-history.css";

const WorkingTree = lazy(() =>
  import("../shell/DockReviewTool").then((module) => ({ default: module.DockReviewTool })),
);
const History = lazy(() =>
  import("./GitHistoryPanel").then((module) => ({ default: module.GitHistoryPanel })),
);

/** Review's three views, in the order its switch shows them. */
export const REVIEW_VIEWS = [
  { id: "changes", label: "Working tree" },
  { id: "local", label: "Local commits" },
  { id: "history", label: "History" },
] as const;

export interface ReviewWorkspaceProps extends DockReviewToolProps {
  readonly agentRunClient?: Pick<AgentRunClient, "review">;
  readonly requestedAgentReview?: AgentResultReviewRequest;
  readonly onAgentReviewBack?: () => void;
}

/** Saved child comparisons never mount the live checkout views. */
export function ReviewWorkspace(props: ReviewWorkspaceProps) {
  const request = props.requestedAgentReview;
  if (request !== undefined) {
    return (
      <SavedAgentReview
        key={`${props.threadId}:${request.packet.runId}:${request.packet.generation}:${request.filePath ?? ""}`}
        request={request}
        parentThreadId={String(props.threadId)}
        {...(props.agentRunClient === undefined ? {} : { client: props.agentRunClient })}
        {...(props.onAgentReviewBack === undefined ? {} : { onBack: props.onAgentReviewBack })}
      />
    );
  }
  const checkoutId = props.checkoutId ?? props.view?.checkout.id;
  const target = props.requestedCodeReviewFile;
  const comparison =
    target !== undefined && "sinceOperationId" in target
      ? `since:${target.sinceOperationId}`
      : `${target?.receiptOperationId ?? ""}:${target?.path ?? ""}`;
  return (
    <BoundReview
      key={`${props.threadId}:${checkoutId ?? ""}:${props.serverUrl ?? ""}:${comparison}`}
      {...props}
      {...(checkoutId === undefined ? {} : { checkoutId })}
    />
  );
}

function BoundReview(props: DockReviewToolProps) {
  // A fresh request for the same message also brings its changes to the front.
  const [selection, setSelection] = useState({
    request: props.requestedCodeReviewFile,
    view: "changes",
  });
  const view = selection.request === props.requestedCodeReviewFile ? selection.view : "changes";
  const [openedHistory, setOpenedHistory] = useState(false);
  const [openedLocal, setOpenedLocal] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const reader = useMemo(
    () =>
      props.serverUrl === undefined || props.windowCapability === undefined
        ? undefined
        : createGitHistoryClient({
            baseUrl: props.serverUrl,
            windowCapability: props.windowCapability,
            fetch: globalThis.fetch,
          }),
    [props.serverUrl, props.windowCapability],
  );
  const select = (selected: string) => {
    setSelection({ request: props.requestedCodeReviewFile, view: selected });
    if (selected === "history") setOpenedHistory(true);
    if (selected === "local") setOpenedLocal(true);
  };
  // In a tile the three views are the bar's own controls beside the name; the
  // toolbar row is only drawn where no tile took them (the bottom panel).
  const hosted = useDockBarControls([
    {
      kind: "choice",
      id: "view",
      label: "Review view",
      options: REVIEW_VIEWS,
      value: view,
      onChange: select,
    },
  ]);
  return (
    <ReviewToolbarSlotContext.Provider value={hosted !== undefined ? undefined : slot}>
      <div className="git-history">
        {hosted !== undefined ? null : (
          <div className="git-history__toolbar git-history__toolbar--tab-bar">
            <OctantToggleGroup
              aria-label="Review view"
              value={[view]}
              onValueChange={(values) => {
                const selected = values[0];
                if (selected) select(selected);
              }}
            >
              {REVIEW_VIEWS.map((each) => (
                <OctantToggleGroupItem key={each.id} value={each.id}>
                  {each.label}
                </OctantToggleGroupItem>
              ))}
            </OctantToggleGroup>
            {view === "changes" ? (
              <div className="git-history__toolbar-actions" ref={setSlot} />
            ) : null}
          </div>
        )}
        <div className="git-history__list git-history__list--changes" hidden={view !== "changes"}>
          <Suspense fallback={<OctantEmpty state="loading" title="Loading changes" />}>
            <ReviewViewShownContext.Provider value={view === "changes"}>
              <WorkingTree {...props} />
            </ReviewViewShownContext.Provider>
          </Suspense>
        </div>
        {openedLocal ? (
          <div className="git-history__list" hidden={view !== "local"}>
            {reader === undefined || props.checkoutId === undefined ? (
              <OctantEmpty
                state="neutral"
                title="Local commits are unavailable"
                message="Reconnect to this checkout to see its local commits."
              />
            ) : (
              <ReviewViewShownContext.Provider value={view === "local"}>
                <LocalCommitsPanel
                  reader={reader}
                  threadId={props.threadId}
                  checkoutId={props.checkoutId}
                />
              </ReviewViewShownContext.Provider>
            )}
          </div>
        ) : null}
        {openedHistory ? (
          <div className="git-history__list" hidden={view !== "history"}>
            {reader === undefined || props.checkoutId === undefined ? (
              <OctantEmpty
                state="neutral"
                title="History is unavailable"
                message="Reconnect to this checkout to browse its history."
              />
            ) : (
              <Suspense fallback={<OctantEmpty state="loading" title="Loading history" />}>
                <ReviewViewShownContext.Provider value={view === "history"}>
                  <History
                    reader={reader}
                    threadId={props.threadId}
                    checkoutId={props.checkoutId}
                  />
                </ReviewViewShownContext.Provider>
              </Suspense>
            )}
          </div>
        ) : null}
      </div>
    </ReviewToolbarSlotContext.Provider>
  );
}
