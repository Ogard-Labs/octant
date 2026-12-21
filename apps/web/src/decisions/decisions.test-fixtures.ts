import { decodeProjectId, decodeUtcTimestamp } from "@octant/contracts";
import {
  decodeThreadPendingRequest,
  type DecisionSuggestion,
} from "@octant/contracts/pending-requests";
import {
  codeDecision,
  pendingIds,
  workChildApproval,
  workDecision,
} from "../palette/pendingRequests.test-fixtures";
import type { PendingRequestRead } from "../pendingRequests/usePendingRequests";
import type { DecisionsViewProps } from "./DecisionsView";

export const suggestion: DecisionSuggestion = {
  mode: "code",
  projectId: decodeProjectId(pendingIds.project),
  threadId: pendingIds.codeThread,
  threadTitle: "Fix the parser",
  sourceTurnId: pendingIds.turn,
  sourceOffset: 42,
  text: "Should we keep support for the old format?",
  excerpt: "Two saved examples still use that format. Should we keep support for the old format?",
  deferralKey: "c".repeat(64),
  requestedAt: decodeUtcTimestamp("2026-10-06T08:01:00.000Z"),
};

export const decision = decodeThreadPendingRequest({
  ...codeDecision(),
  deferralKey: "a".repeat(64),
  why: "All parser tests pass and the release branch closes tomorrow.",
  options: [
    { label: "Wait for review", recommended: false, detail: "Keep the change local for now." },
    { label: "Open it", recommended: true, detail: "Review can start today." },
  ],
});

export function decisionsFixture(
  overrides: Partial<Extract<PendingRequestRead, { status: "ready" }>> = {},
): DecisionsViewProps {
  const later = decodeThreadPendingRequest({
    ...workDecision(),
    deferralKey: "b".repeat(64),
    deferredUntil: "2026-10-06T12:00:00.000Z",
  });
  return {
    decisions: {
      pendingRequestClient: {
        list: async () => ({ requests: [], truncated: false }),
        resolveDecision: async () => true,
        defer: async () => true,
      },
      shared: {
        read: {
          status: "ready",
          read: 1,
          requests: [decision, later, workChildApproval()],
          asks: [],
          workflowQuestions: [],
          lostOfferModes: new Set(),
          suggestions: [suggestion],
          ...overrides,
        },
        refresh: () => undefined,
      },
      answerClients: {
        codeClient: {
          putEvidence: async () => ({ evidenceId: "evidence-1" }),
          executeOperation: async () => ({ kind: "provider-turn-state", state: "running" }),
        },
      } as unknown as DecisionsViewProps["decisions"]["answerClients"],
      feedRevision: 0,
      settings: undefined,
      workspace: undefined,
      modes: ["chat", "work", "code"],
      now: Date.parse("2026-10-06T08:10:00.000Z"),
      projectNames: new Map([[pendingIds.project, "Octant"]]),
      onOpenThread: () => undefined,
      onOpenAsk: () => undefined,
    },
    onOpenSource: () => undefined,
    onClose: () => undefined,
  };
}
