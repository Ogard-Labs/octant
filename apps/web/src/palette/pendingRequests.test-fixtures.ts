import {
  decodeThreadPendingRequest,
  type ThreadPendingRequest,
} from "@octant/contracts/pending-requests";
import type { ApprovalPendingRequest } from "./needsYouCommands";

export const pendingIds = {
  project: "22222222-2222-4222-8222-222222222222",
  folderThread: "33333333-3333-4333-8333-333333333333",
  workRequest: "11111111-1111-4111-8111-111111111111",
  checkoutThread: "44444444-4444-4444-8444-444444444444",
  checkout: "55555555-5555-4555-8555-555555555555",
  approval: "66666666-6666-4666-8666-666666666666",
  folderlessThread: "77777777-7777-4777-8777-777777777777",
  turn: "88888888-8888-4888-8888-888888888888",
  attempt: "99999999-9999-4999-8999-999999999999",
} as const;

export function workApproval(): ApprovalPendingRequest {
  return decodeThreadPendingRequest({
    mode: "work",
    kind: "approval",
    projectId: pendingIds.project,
    threadId: pendingIds.folderThread,
    threadTitle: "Quarterly report",
    text: "Run `bun install`.",
    approves: "tool-call",
    requestedAt: "2026-10-06T08:00:00.000Z",
    answer: { requestId: pendingIds.workRequest, expectedVersion: 3 },
  }) as ApprovalPendingRequest;
}

export function codeApproval(): ApprovalPendingRequest {
  return decodeThreadPendingRequest({
    mode: "code",
    kind: "approval",
    projectId: pendingIds.project,
    threadId: pendingIds.checkoutThread,
    threadTitle: "Fix the parser",
    text: "Allow `bun test`?",
    approves: "tool-call",
    requestedAt: "2026-10-06T08:01:00.000Z",
    answer: {
      threadId: pendingIds.checkoutThread,
      checkoutId: pendingIds.checkout,
      approvalId: pendingIds.approval,
    },
  }) as ApprovalPendingRequest;
}

export function codeQuestion(): ThreadPendingRequest {
  return decodeThreadPendingRequest({
    mode: "code",
    kind: "question",
    projectId: pendingIds.project,
    threadId: pendingIds.checkoutThread,
    threadTitle: "Fix the parser",
    text: "Which branch should I base this on?",
    options: [{ label: "main" }, { label: "release" }],
    requestedAt: "2026-10-06T08:02:00.000Z",
    answer: {
      threadId: pendingIds.checkoutThread,
      checkoutId: pendingIds.checkout,
      requestId: "question-1",
    },
  });
}

export function folderlessQuestion(): ThreadPendingRequest {
  return decodeThreadPendingRequest({
    mode: "chat",
    kind: "question",
    threadId: pendingIds.folderlessThread,
    threadTitle: "Trip plan",
    text: "How should I proceed?",
    options: [{ label: "Yes", description: "Book it now." }, { label: "No" }],
    requestedAt: "2026-10-06T08:03:00.000Z",
    answer: {
      threadId: pendingIds.folderlessThread,
      expectedVersion: 4,
      turnId: pendingIds.turn,
      attemptId: pendingIds.attempt,
      requestId: "q-first",
    },
  });
}

export const decisionIds = {
  operation: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  folderTurn: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  binding: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  provider: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
} as const;

/** A finished checkout turn that closed by asking; its recommended option is listed second. */
export function codeDecision(): ThreadPendingRequest {
  return decodeThreadPendingRequest({
    mode: "code",
    kind: "decision",
    projectId: pendingIds.project,
    threadId: pendingIds.checkoutThread,
    threadTitle: "Fix the parser",
    text: "The fix is ready. Should I open the pull request now?",
    options: [
      { label: "Wait for review", recommended: false },
      { label: "Open it", recommended: true },
    ],
    requestedAt: "2026-10-06T08:04:00.000Z",
    answer: {
      threadId: pendingIds.checkoutThread,
      checkoutId: pendingIds.checkout,
      operationId: decisionIds.operation,
    },
  });
}

export function workDecision(): ThreadPendingRequest {
  return decodeThreadPendingRequest({
    mode: "work",
    kind: "decision",
    projectId: pendingIds.project,
    threadId: pendingIds.folderThread,
    threadTitle: "Quarterly report",
    text: "Which chart should lead the summary?",
    options: [
      { label: "Revenue", recommended: true },
      { label: "Headcount", recommended: false },
    ],
    requestedAt: "2026-10-06T08:05:00.000Z",
    answer: {
      threadId: pendingIds.folderThread,
      turnId: decisionIds.folderTurn,
      authority: {
        hostId: "local",
        projectId: pendingIds.project,
        bindingRevisionId: decisionIds.binding,
        workingDirectory: ".",
        confinementPosture: "project-root-confined",
        providerInstanceId: decisionIds.provider,
        modelId: "model-a",
      },
    },
  });
}

export const childRunId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

/** A research subagent of a folder thread, waiting on an approval. */
export function workChildApproval(): ThreadPendingRequest {
  return decodeThreadPendingRequest({
    mode: "work",
    kind: "child-approval",
    projectId: pendingIds.project,
    threadId: pendingIds.folderThread,
    threadTitle: "Quarterly report",
    child: {
      runId: childRunId,
      role: "research",
      task: "Collect last quarter's figures.",
      providerName: "Local model",
      modelId: "model-a",
    },
    text: "shell: bun run collect",
    requestedAt: "2026-10-06T08:06:00.000Z",
  });
}

/** A review subagent of a checkout thread, waiting on a question. */
export function codeChildQuestion(): ThreadPendingRequest {
  return decodeThreadPendingRequest({
    mode: "code",
    kind: "child-question",
    projectId: pendingIds.project,
    threadId: pendingIds.checkoutThread,
    threadTitle: "Fix the parser",
    child: { runId: childRunId, role: "review", task: "Review the parser change." },
    text: "Which fixture should I compare against?",
    requestedAt: "2026-10-06T08:07:00.000Z",
  });
}

/** The agent's own harness approval, found from anywhere and answered in the thread. */
export function workLeadApproval(lostInRestart = false): ThreadPendingRequest {
  return decodeThreadPendingRequest({
    mode: "work",
    kind: "lead-approval",
    projectId: pendingIds.project,
    threadId: pendingIds.folderThread,
    threadTitle: "Quarterly report",
    text: "edit: summary.md",
    ...(lostInRestart ? { lostInRestart: true } : {}),
    requestedAt: "2026-10-06T08:07:00.000Z",
  });
}

/** A folder thread's agent waiting on its own question, found from anywhere and answered in the thread. */
export function workLeadQuestion(): ThreadPendingRequest {
  return decodeThreadPendingRequest({
    mode: "work",
    kind: "lead-question",
    projectId: pendingIds.project,
    threadId: pendingIds.folderThread,
    threadTitle: "Quarterly report",
    text: "Which quarter should the summary cover?",
    requestedAt: "2026-10-06T08:07:00.000Z",
  });
}
