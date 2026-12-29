import {
  decodeCodeBoardCard,
  decodeCodeBoardView,
  type CodeBoardCard,
  type CodeBoardQuery,
} from "@octant/contracts/code-operations";
import {
  decodeWorkBoardCard,
  decodeWorkBoardView,
  type WorkBoardCard,
  type WorkBoardQuery,
} from "@octant/contracts/work-board";
import { vi } from "vitest";

export const boardFixtureId = (tail: string) => `00000000-0000-4000-8000-0000000071${tail}`;
export const boardFixtureProject = boardFixtureId("a1");
export const boardFixtureAt = "2026-07-22T10:00:00.000Z";

/** A thread whose latest turn ran to its end and that nobody has settled. */
const shared = {
  projectId: boardFixtureProject,
  status: "waiting",
  statusReason: "delivery-waiting",
  deliverySatisfaction: "waiting",
  providerInstanceId: boardFixtureId("fe"),
  modelId: "model-a",
  executing: false,
  pullRequestSummaries: { items: [], hiddenCount: 0 },
  recovery: { kind: "ok" },
  followUp: false,
  lastMeaningfulActivityAt: boardFixtureAt,
};

export function codeBoardCard(
  tail: string,
  title: string,
  overrides: Record<string, unknown> = {},
): CodeBoardCard {
  return decodeCodeBoardCard({
    ...shared,
    threadId: boardFixtureId(tail),
    title,
    checkoutId: boardFixtureId("c1"),
    checkoutKind: "managed-worktree",
    outcomeKind: "opened-pr",
    worktree: { kind: "unavailable", checkoutId: boardFixtureId("c1") },
    changedFiles: { kind: "unavailable" },
    linkedPullRequest: { kind: "none", freshness: "fresh" },
    checks: { freshness: "fresh", state: "unknown" },
    reviewState: { freshness: "fresh", state: "unknown" },
    childAgents: { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 },
    planProgress: { kind: "none" },
    githubFreshness: "fresh",
    ...overrides,
  });
}

export function workBoardCard(
  tail: string,
  title: string,
  overrides: Record<string, unknown> = {},
): WorkBoardCard {
  return decodeWorkBoardCard({
    ...shared,
    threadId: boardFixtureId(tail),
    title,
    deliveryTarget: title,
    binding: { kind: "bound", workingDirectory: "." },
    activeRequest: { kind: "none" },
    artifacts: { count: 0 },
    citations: { count: 0, staleCount: 0 },
    goal: { kind: "none" },
    childRuns: { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 },
    staleEvidence: false,
    ...overrides,
  });
}

/** One open pull request as a board card carries it. */
export function openPullRequest(number: number, title: string) {
  return {
    identity: {
      projectId: boardFixtureProject,
      repositoryOwner: "octant",
      repositoryName: "octant",
      number,
    },
    title,
    state: "open",
    checks: "passing",
    review: "approved",
    mergeability: "mergeable",
    freshness: "fresh",
    readyToMerge: false,
  };
}

/** Both boards' reads, answering every query with the same cards. */
export function boardSource(
  codeCards: readonly CodeBoardCard[],
  workCards: readonly WorkBoardCard[] = [],
) {
  return {
    loadCheckout: vi.fn(async (query: CodeBoardQuery) =>
      decodeCodeBoardView({
        version: 1,
        query,
        cards: codeCards,
        generatedAt: boardFixtureAt,
      }),
    ),
    loadFolder: vi.fn(async (query: WorkBoardQuery) =>
      decodeWorkBoardView({
        version: 1,
        query,
        cards: workCards,
        generatedAt: boardFixtureAt,
      }),
    ),
  };
}
