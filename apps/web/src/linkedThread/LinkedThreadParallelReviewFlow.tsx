import type { ProjectId } from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { LinkedThreadParallelReviewController } from "./useLinkedThreadParallelReview";
import { LinkedThreadAggregateView } from "./LinkedThreadAggregateView";
import { LinkedThreadPreviewDialog } from "./LinkedThreadPreviewDialog";
import { useParallelRunOutcomes } from "./useParallelRunOutcomes";
import { useOpenStartedThread } from "../followUps/FollowUpSuggestionChips";
import { ThreadFoot } from "../transcript/ThreadFoot";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import "./parallel-runs.css";

export interface LinkedThreadParallelReviewFlowProps {
  readonly controller: LinkedThreadParallelReviewController;
  /** The Project of the thread that asked, which the threads it starts share. */
  readonly projectId?: ProjectId;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
}

export function LinkedThreadParallelReviewFlow(props: LinkedThreadParallelReviewFlowProps) {
  const controller = props.controller;
  const openStarted = useOpenStartedThread();
  const runs = useParallelRunOutcomes({
    aggregate: controller.aggregate,
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
  });
  return (
    <>
      <OctantDialogPresence>
        {controller.preview === undefined ? null : (
          <LinkedThreadPreviewDialog
            error={controller.errorMessage}
            notice={controller.notice}
            onClose={controller.close}
            onConfirm={() => {
              void controller.confirm();
            }}
            open={controller.dialogOpen}
            preview={controller.preview}
            skillName={controller.skillName}
            submitting={controller.submitting}
          />
        )}
      </OctantDialogPresence>
      {controller.aggregate === undefined ? null : (
        <ThreadFoot>
          <LinkedThreadAggregateView
            aggregate={controller.aggregate}
            {...(openStarted === undefined
              ? {}
              : {
                  onOpenThread: (threadId: string, title: string) =>
                    openStarted({
                      mode: THREAD_ROUTE.text,
                      threadId,
                      title,
                      ...(props.projectId === undefined ? {} : { projectId: props.projectId }),
                    }),
                })}
            {...(runs.available
              ? {
                  runs: {
                    comparison: runs.comparison,
                    busy: runs.busy,
                    ...(runs.message === undefined ? {} : { message: runs.message }),
                    onBringHome: (threadId: string) => void runs.bringHome(threadId),
                    onRefresh: () => void runs.refresh(),
                  },
                }
              : {})}
          />
        </ThreadFoot>
      )}
    </>
  );
}
