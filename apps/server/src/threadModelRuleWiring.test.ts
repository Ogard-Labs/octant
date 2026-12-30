import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { decodeProviderInstance } from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain/shell-policy";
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
import { makePersistenceLive, Persistence } from "./persistence/persistenceService";
import { startOctantServer } from "./server";
import type { ThreadModelRule } from "./threadModelRule";

/** What the running host handed each part that sends a thread's text to a model. */
const wired = vi.hoisted(() => ({
  inputs: new Map<string, any>(),
  results: new Map<string, any>(),
}));

const recording = vi.hoisted(
  () =>
    (...names: ReadonlyArray<string>) =>
    async (original: () => Promise<Record<string, any>>) => {
      const module = await original();
      return {
        ...module,
        ...Object.fromEntries(
          names.map((name) => [
            name,
            /^[A-Z]/.test(name)
              ? class extends module[name] {
                  constructor(input: unknown) {
                    super(input);
                    wired.inputs.set(name, input);
                  }
                }
              : (...input: ReadonlyArray<unknown>) => {
                  wired.inputs.set(name, input[0]);
                  const result = module[name](...input);
                  wired.results.set(name, result);
                  return result;
                },
          ]),
        ),
      };
    },
);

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

let stop: () => void = () => undefined;
let running: Promise<unknown> = Promise.resolve();
const directory = mkdtempSync(join(tmpdir(), "octant-thread-model-rule-"));

beforeAll(async () => {
  const ended = new Promise<void>((resolve) => (stop = resolve));
  await new Promise<void>((ready, failed) => {
    running = Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            serve: () => ({ url: new URL("http://127.0.0.1:13773"), stop: () => undefined }),
          });
          const persistence = yield* Persistence;
          const threads = [
            checkoutThread(COORDINATOR, { coordinator: true, coordinatorScope: AWAY_SCOPE }),
            checkoutThread(HOME_WORKER, { coordinatorThreadId: COORDINATOR }),
            checkoutThread(AWAY_WORKER, { coordinatorThreadId: COORDINATOR, projectId: AWAY }),
          ];
          const projects = [
            codeProject(HOME),
            codeProject(AWAY, {
              providerPolicy: { mode: "whitelist", providerInstanceIds: [PROVIDER] },
            }),
          ];
          const readThread = (id: unknown) => threads.find((thread) => String(thread.id) === id);
          vi.spyOn(persistence, "readThread").mockImplementation(readThread);
          vi.spyOn(persistence, "readThreadWithCheckout").mockImplementation(readThread);
          vi.spyOn(persistence, "readCheckoutCoordinatorThreads").mockReturnValue(threads);
          vi.spyOn(persistence, "readProject").mockImplementation((id) =>
            projects.find((project) => project.id === id),
          );
          vi.spyOn(persistence, "readProviderInstance").mockImplementation((id) =>
            [PROVIDER, OTHER].includes(String(id)) ? provider(String(id)) : undefined,
          );
          vi.spyOn(persistence, "readShellSettings").mockReturnValue({
            settings: {
              ...defaultShellSettings(),
              nextMessageSuggestions: { enabled: true, modes: ["code"], native: true },
            },
            aggregateVersion: 1,
          } as never);
          vi.spyOn(
            wired.results.get("wireFoundations").providerRuntimeRegistry,
            "observedState",
          ).mockReturnValue({ readiness: "ready", models: [], capabilities: {} } as never);
          ready();
          yield* Effect.promise(() => ended);
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
    running.catch(failed);
  });
});

afterAll(async () => {
  stop();
  await running;
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

describe("every path that sends a coordinator's text to a model, as the host wires it", () => {
  const paths: ReadonlyArray<
    readonly [string, (threadId: string, model: typeof allowed) => unknown]
  > = [
    ...(
      [
        ["a turn", "createCodeOperationRuntime"],
        ["a change of the model", "CheckoutThreadService"],
        ["compaction", "SessionCompactionService"],
        ["the title", "createThreadTitleGenerator"],
        ["a repository lesson", "createRepoLessonModel"],
        ["Shield's Judge", "createHostShield"],
        ["the advisor that reads a reply", "NativeHarnessTurnObserver"],
        ["the model a harness turn falls back to", "NativeHarnessLeadFallbackService"],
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
