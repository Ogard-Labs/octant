import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { decodeProviderInstance } from "@octant/contracts";
import {
  AWAY,
  AWAY_SCOPE,
  AWAY_WORKER,
  checkoutThread,
  codeProject,
  COORDINATOR,
  HOME,
  HOME_WORKER,
  NOW,
  PROVIDER,
} from "./coordinator/coordinatorAcrossProjects.test-support";
import type { ThreadModelRule } from "./threadModelRule";
import { wiredHost } from "./wiredHost.test-support";

const { recording, wired } = await vi.hoisted(() => import("./recordedWiring.test-support"));

vi.mock("./wiring/foundations", recording("wireFoundations"));
vi.mock("./wiring/harness", recording("wireHarness"));
vi.mock("./automaticModels/threadTitle", recording("createThreadTitleGenerator"));
vi.mock("./wiring/imageDescriber", recording("createHostImageDescriber"));
vi.mock("./lessons/repoLessonModel", recording("createRepoLessonModel"));
vi.mock("./personMemory/personMemorySweep", recording("PersonMemorySweep"));
vi.mock("./turnDecisions/decisionReviews", recording("DecisionReviews"));
vi.mock("./context/sessionCompaction", recording("SessionCompactionService"));
vi.mock("./shield/hostShield", recording("createHostShield"));
vi.mock("./harness/nativeHarnessComposition", recording("createNativeHarnessComposition"));
vi.mock("./harness/nativeHarnessSecondOpinion", recording("createNativeHarnessSecondOpinionPort"));
vi.mock("./harness/nativeHarnessTurnObserver", recording("NativeHarnessTurnObserver"));
vi.mock("./harness/nativeHarnessLeadFallback", recording("NativeHarnessLeadFallbackService"));
vi.mock("./agentRun/agentRunSessionRuntime", recording("createAgentRunSessionRuntime"));
vi.mock("./checkout/codeOperationRuntime", recording("createCodeOperationRuntime"));
vi.mock("./checkout/checkoutThreadService", recording("CheckoutThreadService"));
vi.mock("./threadHandOffService", recording("ThreadHandOffService"));
vi.mock("./environment/personalThreadMoves", recording("PersonalThreadMoves"));
vi.mock(
  "./pullRequestReviewers/pullRequestReviewHostRuntime",
  recording("createPullRequestReviewHostRuntime"),
);

const OTHER = "60000000-0000-4000-8000-000000000002";
const provider = (id: string) =>
  decodeProviderInstance({
    id,
    displayName: id === PROVIDER ? "Shared" : "Home only",
    driverKind: "codex",
    configuration: { kind: "codex-cli", binaryPath: "/missing/codex" },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  });
const allowed = {
  providerInstanceId: PROVIDER,
  modelId: "model-a",
} as never as Parameters<ThreadModelRule>[1];
const refusedAway = {
  providerInstanceId: OTHER,
  modelId: "model-a",
} as never as Parameters<ThreadModelRule>[1];

const host = wiredHost(wired);
beforeAll(() =>
  host.start({
    threads: [
      checkoutThread(COORDINATOR, { coordinator: true, coordinatorScope: AWAY_SCOPE }),
      checkoutThread(HOME_WORKER, { coordinatorThreadId: COORDINATOR }),
      checkoutThread(AWAY_WORKER, { coordinatorThreadId: COORDINATOR, projectId: AWAY }),
    ],
    projects: [
      codeProject(HOME),
      codeProject(AWAY, {
        providerPolicy: { mode: "whitelist", providerInstanceIds: [PROVIDER] },
      }),
    ],
    readProvider: (id) => ([PROVIDER, OTHER].includes(id) ? provider(id) : undefined),
  }),
);
afterAll(host.end);

describe("every path that sends a coordinator's text to a model, as the host wires it", () => {
  const paths: ReadonlyArray<
    readonly [string, (threadId: string, model: typeof allowed) => unknown]
  > = [
    ...(
      [
        ["a turn", "createCodeOperationRuntime"],
        // The Code runtime drafts them itself, under the rule it is given.
        ["the draft of a commit or pull request", "createCodeOperationRuntime"],
        ["a change of the model", "CheckoutThreadService"],
        ["compaction", "SessionCompactionService"],
        ["the title", "createThreadTitleGenerator"],
        ["a repository lesson", "createRepoLessonModel"],
        ["Shield's Judge", "createHostShield"],
        ["the advisor that reads a reply", "NativeHarnessTurnObserver"],
        ["the model a harness turn falls back to", "NativeHarnessLeadFallbackService"],
        ["the reviewer of its pull request", "createPullRequestReviewHostRuntime"],
      ] as const
    ).map(
      ([name, part]) =>
        [
          name,
          (threadId: string, model: typeof allowed) =>
            wired.inputs.get(part).modelRule(threadId, model) === undefined,
        ] as const,
    ),
    [
      "a hand-off document",
      (threadId, model) =>
        wired.inputs.get("ThreadHandOffService").provider.modelRule(threadId, model) === undefined,
    ],
    [
      "the summary of a move",
      (threadId, model) =>
        wired.inputs.get("PersonalThreadMoves").threadHandOffProvider.modelRule(threadId, model) ===
        undefined,
    ],
    [
      "an image description",
      (threadId, model) =>
        wired.inputs.get("createHostImageDescriber").threadModelRule(threadId, model) === undefined,
    ],
    [
      "a second opinion",
      (threadId, model) => {
        wired.inputs
          .get("createNativeHarnessComposition")
          .secondOpinion({ threadId, mode: "code", lead: allowed });
        return (
          wired.inputs.get("createNativeHarnessSecondOpinionPort").modelRule(threadId, model) ===
          undefined
        );
      },
    ],
    [
      "the person's memory",
      (threadId, model) =>
        wired.inputs
          .get("PersonMemorySweep")
          .model.projectAllows({ projectId: HOME, threadId, model }),
    ],
    [
      "the review of a decision",
      (threadId, model) =>
        wired.inputs.get("DecisionReviews").projectAllows({ projectId: HOME, threadId, ...model }),
    ],
    [
      "the guess at the next message",
      (threadId, model) =>
        wired.results
          .get("wireHarness")
          .nativeHarnessHooks.predictionFor(
            { threadId, mode: "code", projectId: HOME, ...model },
            new AbortController().signal,
          ) !== undefined,
    ],
    [
      "a helper",
      (threadId, model) =>
        wired.inputs.get("createAgentRunSessionRuntime").isTargetAllowedByProjectPolicy({
          run: {
            parentThreadId: threadId,
            workspaceReceipt: { kind: "code-worktree", mode: "code", projectId: HOME },
          },
          ...model,
        }),
    ],
  ];

  it.each(paths)("asks for %s whether every Project in scope allows it", (_name, allows) => {
    for (const threadId of [COORDINATOR, HOME_WORKER]) {
      expect(allows(threadId, allowed)).toBe(true);
      expect(allows(threadId, refusedAway)).toBe(false);
    }
  });
});
