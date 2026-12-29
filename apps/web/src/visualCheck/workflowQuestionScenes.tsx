import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeUtcTimestamp } from "@octant/contracts";
import type { ReactNode } from "react";
import type { PendingRequestAnswerClients } from "../pendingRequests/pendingRequests";
import { workflowRunNotice } from "../automation/workflows/workflowRunNotice";
import {
  WorkflowRunsContext,
  type WorkflowRunsAccess,
} from "../automation/workflows/workflowRunsAccess";
import { workflowQuestionFixture } from "../automation/workflows/workflowTestFixtures";
import { ComposerNoticePill } from "../composer/ComposerNoticePill";
import { InboxView, type InboxDecisionSource } from "../inbox/InboxView";
import { usageLimitStripNotice } from "../transcript/usageLimitStrip";
import { VISUAL_NOW } from "./fixtures";

const noop = (): void => undefined;

const ACCESS: WorkflowRunsAccess = {
  readTurnOwner: async () => ({ status: "not-owned" }),
  answerQuestion: async () => ({ status: "answered" }),
  openRun: noop,
};

const QUESTION = workflowQuestionFixture({
  requestedAt: decodeUtcTimestamp(new Date(Date.parse(VISUAL_NOW) - 12 * 60_000).toISOString()),
});

/** The window's pending-request source, holding one workflow question and nothing else. */
const INBOX_SOURCE: InboxDecisionSource = {
  pendingRequestClient: {
    list: async () => ({ requests: [QUESTION], truncated: false }),
  },
  // Only a workflow question is listed, and it is answered through the run's
  // access, so no thread client is ever called here.
  answerClients: {} as PendingRequestAnswerClients,
  feedRevision: 0,
  settings: undefined,
  workspace: undefined,
  modes: [THREAD_ROUTE.folder],
  now: Date.parse(VISUAL_NOW),
  projectNames: new Map([[String(QUESTION.projectId), "Mail triage"]]),
  onOpenThread: noop,
};

function WorkflowQuestionInboxScene() {
  return (
    <WorkflowRunsContext.Provider value={ACCESS}>
      <div className="visual-check__pane">
        <InboxView attentionItems={[]} decisions={INBOX_SOURCE} onOpenThread={noop} />
      </div>
    </WorkflowRunsContext.Provider>
  );
}

/** What sits above the composer of a folder thread whose latest turn a run owns. */
function WorkflowThreadOpenRunScene() {
  const limited = usageLimitStripNotice({
    limit: {
      kind: "exhausted",
      resetsAt: decodeUtcTimestamp(new Date(Date.parse(VISUAL_NOW) + 42 * 60_000).toISOString()),
    },
    provider: "Claude",
    now: Date.parse(VISUAL_NOW),
    workflow: "triage",
    onOpenRun: noop,
  });
  const cutOff = workflowRunNotice({ workflow: "triage", onOpenRun: noop });
  return (
    <div className="visual-check__pane visual-check__pane--padded">
      <ComposerNoticePill alone idPrefix="workflow-thread" notices={[limited, cutOff]} />
    </div>
  );
}

export const WORKFLOW_QUESTION_RENDERERS: ReadonlyArray<{
  readonly id: string;
  readonly render: () => ReactNode;
}> = [
  { id: "workflow-question-inbox", render: () => <WorkflowQuestionInboxScene /> },
  { id: "workflow-thread-open-run", render: () => <WorkflowThreadOpenRunScene /> },
];
