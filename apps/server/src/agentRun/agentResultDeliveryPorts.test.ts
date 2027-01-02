import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { OCTANT_HARNESS_OFF_MESSAGE } from "@octant/domain/octant-harness-policy";
import { describe, expect, it, vi } from "vitest";
import {
  decodeAgentRun,
  decodeThreadWithCheckout,
  decodeThreadWithFolderGrant,
  type AgentRun,
  type UtcTimestamp,
} from "@octant/contracts";
import { CheckoutThreadServiceError } from "../checkout/checkoutThreadService";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { FolderTurnServiceError } from "../folder/folderTurnService";
import {
  createCheckoutAgentResultDeliveryPort,
  createAgentResultSteering,
  createFolderAgentResultDeliveryPort,
  holdWhileHarnessOff,
} from "./agentResultDeliveryPorts";
import {
  agentResultDeliveryBatchPrompt,
  agentResultDeliveryPrompt,
} from "./agentResultDeliveryPrompt";
import { Effect } from "effect";
import type { ProviderConnection } from "@octant/provider-sdk";

const NOW = "2026-07-19T12:00:00.000Z" as UtcTimestamp;

const ids = {
  project: "84000000-0000-4000-8000-000000000002",
  thread: "84000000-0000-4000-8000-000000000003",
  binding: "84000000-0000-4000-8000-000000000006",
  checkout: "84000000-0000-4000-8000-000000000007",
  provider: "84000000-0000-4000-8000-00000000000a",
  run: "84000000-0000-4000-8000-000000000010",
};

let counter = 0;
const uuid = () => `84000000-0000-4000-8000-${String(++counter).padStart(12, "1")}`;

const folderThread = decodeThreadWithFolderGrant({
  id: ids.thread,
  projectId: ids.project,
  title: "Draft brief",
  lifecycle: "active",
  providerInstanceId: ids.provider,
  modelId: "model-a",
  bindingRevisionId: ids.binding,
  workingDirectory: ".",
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
});

const checkoutThread = decodeThreadWithCheckout({
  id: ids.thread,
  projectId: ids.project,
  bindingRevisionId: ids.binding,
  repositoryId: `repo_${"d".repeat(64)}`,
  checkoutId: ids.checkout,
  title: "Authority foundation",
  lifecycle: "active",
  providerInstanceId: ids.provider,
  modelId: "model-a",
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "feature/phase-7",
    remoteName: "origin",
    proposedBaseRepository: "octant/octant",
    proposedBaseBranch: "development",
    outcomeKind: "opened-pr",
    confirmedAt: NOW,
  },
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
});

const run: AgentRun = decodeAgentRun({
  id: ids.run,
  requestId: "84000000-0000-4000-8000-000000000011",
  parentThreadId: ids.thread,
  depth: 0,
  role: "review",
  task: "Find the regression.",
  creationPosture: "automatic",
  executionKind: "octant-managed",
  lifecycleStatus: "completed",
  authority: {
    filesystem: false,
    shell: false,
    git: false,
    network: true,
    tools: true,
    subagents: false,
    executionPolicy: "plan",
    permissionPersistence: "current-session",
  },
  routingReceipt: {
    executionResolution: {
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local",
      executionPolicy: "plan",
      permissionPersistence: "current-session",
      effectivePermissions: {
        filesystem: false,
        shell: false,
        git: false,
        network: true,
        tools: true,
        subagents: false,
      },
      source: "project-default",
      fallbackChain: ["project-default"],
      downgradeReasons: [],
    },
    selectedExecutionKind: "octant-managed",
    attemptedExecutionKind: "provider-native",
    selectedProviderInstanceId: ids.provider,
    selectedModelId: "model-a",
    fallbackCandidates: [],
    capabilityDegradations: [],
    contextSnapshotId: "84000000-0000-4000-8000-000000000012",
    effectiveAuthorityDigest: "digest-1",
    usageQuality: "provider-reported",
    hostId: "local",
    mode: "chat",
  },
  workspaceReceipt: { kind: "chat-virtual", mode: "chat" },
  resultAcknowledgement: { required: false, acknowledged: false },
  version: 4,
  createdAt: NOW,
  updatedAt: NOW,
});

const mark = {
  kind: "agent-result" as const,
  runId: run.id,
  runIds: [run.id],
  runGenerations: [{ runId: run.id, generation: 1 }],
};

function workPort(isEnabled = true, readThread = () => folderThread) {
  const startFirstTurn = vi.fn(
    async () => ({ kind: "accepted", turn: { delivery: mark } }) as never,
  );
  const port = createFolderAgentResultDeliveryPort({
    uuid,
    resultText: () => "Found the regression.",
    isEnabled: () => isEnabled,
    busy: () => false,
    readThread,
    startFirstTurn,
  });
  return { port, startFirstTurn };
}

function codePort(compacting: () => boolean = () => false) {
  const stageEvidence = vi.fn(
    async () => ({ contentId: "84000000-0000-4000-8000-000000000020", byteLength: 21 }) as never,
  );
  const executeOperation = vi.fn(
    async () => ({ kind: "provider-turn-state", state: "running", delivery: mark }) as never,
  );
  const port = createCheckoutAgentResultDeliveryPort({
    uuid,
    resultText: () => "Found the regression.",
    readThread: () => checkoutThread,
    compacting,
    stageEvidence,
    executeOperation,
  });
  return { port, stageEvidence, executeOperation };
}

describe("agent result delivery to a Work or Code parent", () => {
  it("delivers a child run's result to its parent with no window open", async () => {
    const work = workPort();
    const code = codePort();

    expect(await work.port.dispatch([run])).toMatchObject({ kind: "dispatched" });
    expect(await code.port.dispatch([run])).toMatchObject({ kind: "dispatched" });
  });

  it("does not borrow an open window to deliver a child result", async () => {
    const work = workPort();
    const code = codePort();

    await work.port.dispatch([run]);
    await code.port.dispatch([run]);

    expect(work.startFirstTurn).toHaveBeenCalledWith(
      ROUTINE_HOST_SCOPE_ID,
      expect.objectContaining({ kind: THREAD_COMMAND.folder.startTurn, delivery: mark }),
    );
    expect(code.stageEvidence).toHaveBeenCalledWith(
      ROUTINE_HOST_SCOPE_ID,
      checkoutThread.id,
      expect.any(String),
    );
    expect(code.executeOperation).toHaveBeenCalledWith(
      ROUTINE_HOST_SCOPE_ID,
      expect.objectContaining({ kind: "start-provider-turn", delivery: mark }),
    );
  });

  it("holds a Work parent's result while Work is turned off", async () => {
    const work = workPort(false);

    expect(await work.port.dispatch([run])).toEqual({
      kind: "deferred",
      detail: "Folder threads are turned off on this host.",
    });
    expect(work.startFirstTurn).not.toHaveBeenCalled();
  });

  it("holds a Work parent's result while a person's Done mark stands, then delivers it", async () => {
    let parent = decodeThreadWithFolderGrant({ ...folderThread, completionConfirmed: true });
    const work = workPort(true, () => parent);

    expect(await work.port.dispatch([run])).toEqual({
      kind: "deferred",
      detail: "The parent thread is marked Done.",
    });
    expect(work.startFirstTurn).not.toHaveBeenCalled();

    parent = decodeThreadWithFolderGrant({ ...folderThread, version: 3 });
    expect(await work.port.dispatch([run])).toMatchObject({ kind: "dispatched" });
    expect(work.startFirstTurn).toHaveBeenCalledTimes(1);
  });

  it("holds a Work parent's result when the Done mark lands while the turn is prepared", async () => {
    let reads = 0;
    const startFirstTurn = vi.fn(async () => {
      throw new FolderTurnServiceError({
        category: "invalid",
        message: "This task is marked Done.",
      });
    });
    const port = createFolderAgentResultDeliveryPort({
      uuid,
      resultText: () => "Found the regression.",
      isEnabled: () => true,
      busy: () => false,
      readThread: () =>
        reads++ === 0
          ? folderThread
          : decodeThreadWithFolderGrant({ ...folderThread, completionConfirmed: true }),
      startFirstTurn,
    });

    expect(await port.dispatch([run])).toEqual({
      kind: "deferred",
      detail: "The parent thread is marked Done.",
    });
    expect(startFirstTurn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["is busy", true, { detail: "The parent thread is mid-turn.", parentRunning: true }],
    ["does not fit the turn", false, { detail: "The working folder changed." }],
  ])("says what holds a result back when the Work parent %s", async (_name, busy, expected) => {
    const port = createFolderAgentResultDeliveryPort({
      uuid,
      resultText: () => "Found the regression.",
      isEnabled: () => true,
      busy: () => busy,
      readThread: () => folderThread,
      startFirstTurn: async () => {
        throw new FolderTurnServiceError({
          category: "stale",
          message: "The working folder changed.",
        });
      },
    });
    expect(await port.dispatch([run])).toEqual({ kind: "deferred", ...expected });
  });

  it("holds a Code parent's result while its session compacts, then delivers it", async () => {
    let compacting = true;
    const code = codePort(() => compacting);

    expect(await code.port.dispatch([run])).toEqual({
      kind: "deferred",
      detail: "The parent thread's session is being compacted.",
      parentRunning: true,
    });
    expect(code.stageEvidence).not.toHaveBeenCalled();
    expect(code.executeOperation).not.toHaveBeenCalled();
    compacting = false;
    expect(await code.port.dispatch([run])).toMatchObject({ kind: "dispatched" });
  });

  it("holds a Code parent's result its turn was refused for a compaction, even one already over", async () => {
    // The compaction started while the result was staged and ended before
    // the refusal reached the port: only the refusal says why.
    const code = codePort(() => false);
    code.executeOperation.mockRejectedValueOnce(
      new CheckoutThreadServiceError({
        category: "waiting",
        message: "This session is being compacted. Send again when it finishes.",
      }),
    );

    expect(await code.port.dispatch([run])).toEqual({
      kind: "deferred",
      detail: "This session is being compacted. Send again when it finishes.",
      parentRunning: true,
    });
  });

  it("fails a Code delivery its Project access refuses", async () => {
    const code = codePort();
    code.stageEvidence.mockRejectedValueOnce(new Error("Code Project is not active."));

    expect(await code.port.dispatch([run])).toEqual({
      kind: "refused",
      detail: "Code Project is not active.",
    });
    expect(code.executeOperation).not.toHaveBeenCalled();
  });

  it("holds a result while Octant Harness is off for the parent's account, staging nothing, then delivers it", async () => {
    let off = true;
    const accountRefusal = vi.fn(() => (off ? OCTANT_HARNESS_OFF_MESSAGE : undefined));
    const work = workPort();
    const code = codePort();
    const heldWork = holdWhileHarnessOff(work.port, accountRefusal);
    const heldCode = holdWhileHarnessOff(code.port, accountRefusal);
    const held = { kind: "deferred", detail: OCTANT_HARNESS_OFF_MESSAGE };

    expect(await heldWork.dispatch([run])).toEqual(held);
    expect(await heldCode.dispatch([run])).toEqual(held);
    expect(accountRefusal).toHaveBeenCalledWith(String(run.parentThreadId));
    expect(work.startFirstTurn).not.toHaveBeenCalled();
    expect(code.stageEvidence).not.toHaveBeenCalled();

    off = false;
    expect(await heldWork.dispatch([run])).toMatchObject({ kind: "dispatched" });
    expect(await heldCode.dispatch([run])).toMatchObject({ kind: "dispatched" });
  });

  it("holds a result whose turn was refused because Octant Harness went off meanwhile, and fails any other refusal", async () => {
    const code = codePort();
    const port = holdWhileHarnessOff(code.port, () => undefined);
    code.executeOperation.mockRejectedValueOnce(
      new CheckoutThreadServiceError({
        category: "unavailable",
        message: OCTANT_HARNESS_OFF_MESSAGE,
      }),
    );

    expect(await port.dispatch([run])).toEqual({
      kind: "deferred",
      detail: OCTANT_HARNESS_OFF_MESSAGE,
    });

    code.stageEvidence.mockRejectedValueOnce(new Error("Code Project is not active."));
    expect(await port.dispatch([run])).toEqual({
      kind: "refused",
      detail: "Code Project is not active.",
    });
  });
});

describe("steering a child's result into the parent's running turn", () => {
  const live = (steer: ProviderConnection["steer"] | undefined, takesSteeredResults = true) => ({
    connection: (steer === undefined ? {} : { steer }) as unknown as ProviderConnection,
    sessionId: "session-1" as never,
    providerInstanceId: "provider" as never,
    takesSteeredResults,
  });

  it("hands the framed result to the turn's session as a relayed result", async () => {
    const steer = vi.fn(() => Effect.succeed("steered" as const));
    const recordSteered = vi.fn();
    const steering = createAgentResultSteering({
      liveTurn: (threadId) => (threadId === String(run.parentThreadId) ? live(steer) : undefined),
      resultText: () => "The answer.",
      recordSteered,
    });
    await expect(steering([run])).resolves.toBe("steered");
    expect(steer).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: "session-1",
        source: "agent-result",
        message: expect.stringContaining("The answer."),
      }),
    );
    // The turn records the same text the runtime took, so the thread shows it.
    expect(recordSteered).toHaveBeenCalledWith([run], expect.stringContaining("The answer."));
  });

  it("keeps a result steered when its record on the running turn cannot be written", async () => {
    const steer = vi.fn(() => Effect.succeed("steered" as const));
    const steering = createAgentResultSteering({
      liveTurn: () => live(steer),
      resultText: () => "The answer.",
      recordSteered: () => {
        throw new Error("journal closed");
      },
    });
    await expect(steering([run])).resolves.toBe("steered");
  });

  it("asks for every result whether its words may join, and hands over none when one may not", async () => {
    const steer = vi.fn(() => Effect.succeed("steered" as const));
    const second = { ...run, id: "second" } as unknown as typeof run;
    for (const [refused, outcome] of [
      [second, "not-steered"],
      [undefined, "steered"],
    ] as const) {
      const joins = vi.fn((asked: typeof run) => asked !== refused);
      const steering = createAgentResultSteering({
        liveTurn: () => live(steer),
        resultText: () => "The answer.",
        joins,
      });
      steer.mockClear();
      await expect(steering([run, second])).resolves.toBe(outcome);
      expect(joins.mock.calls.map(([asked]) => asked)).toEqual([run, second]);
      expect(steer).toHaveBeenCalledTimes(refused === undefined ? 1 : 0);
    }
  });

  it("leaves the result to its own turn when no turn runs, the turn opts out, or the runtime refuses it", async () => {
    const steer = vi.fn(() => Effect.succeed("steered" as const));
    const resultText = () => "The answer.";
    await expect(
      createAgentResultSteering({ liveTurn: () => undefined, resultText })([run]),
    ).resolves.toBe("not-steered");
    const recordSteered = vi.fn();
    await expect(
      createAgentResultSteering({ liveTurn: () => live(steer, false), resultText, recordSteered })([
        run,
      ]),
    ).resolves.toBe("not-steered");
    expect(recordSteered).not.toHaveBeenCalled();
    expect(steer).not.toHaveBeenCalled();
    await expect(
      createAgentResultSteering({ liveTurn: () => live(undefined), resultText })([run]),
    ).resolves.toBe("not-steered");
    await expect(
      createAgentResultSteering({
        liveTurn: () => live(() => Effect.succeed("unsupported" as const)),
        resultText,
      })([run]),
    ).resolves.toBe("not-steered");
    await expect(
      createAgentResultSteering({
        liveTurn: () =>
          live(() => Effect.fail({ category: "provider-failed" as const, message: "gone" })),
        resultText,
      })([run]),
    ).resolves.toBe("not-steered");
  });
});

describe("wording a result by who started its run", () => {
  const FINISHED = "An agent the person started from a side task you offered has finished.";
  const ENDED =
    "An agent the person started from a side task you offered ended without completing.";
  const SEPARATOR = "\n\n--- Child result ---\n";
  const sideTaskRun: AgentRun = {
    ...run,
    id: "84000000-0000-4000-8000-000000000013" as AgentRun["id"],
    requestId: "84000000-0000-4000-8000-000000000014" as AgentRun["requestId"],
    task: "Fix stale install docs\n\nUpdate README.md so the install steps match.",
  };
  const fromSideTask = (child: AgentRun) => child.id === sideTaskRun.id;
  const heading = (prompt: string) => prompt.split("\n")[0];

  it("keeps the delegated wording for a run the thread's own agent started", () => {
    expect(heading(agentResultDeliveryPrompt(run, "Found it."))).toBe(
      "A subagent you delegated has finished.",
    );
    expect(
      heading(agentResultDeliveryPrompt({ ...run, lifecycleStatus: "failed" }, undefined)),
    ).toBe("A subagent you delegated ended without completing.");
  });

  it("says the person started the agent from a side task, and changes nothing below the heading", () => {
    const finished = agentResultDeliveryPrompt(sideTaskRun, "Updated the README.", true);
    expect(heading(finished)).toBe(FINISHED);
    expect(finished.split("\n").slice(1)).toEqual(
      agentResultDeliveryPrompt(sideTaskRun, "Updated the README.").split("\n").slice(1),
    );
    expect(finished).toContain(`Subagent: review (${ids.provider}/model-a)`);
    expect(finished).toContain(`Run: ${String(sideTaskRun.id)} (generation 1)`);
    expect(finished).toContain("Task: Fix stale install docs\n\nUpdate README.md");
    expect(finished).toContain("Result:\nUpdated the README.");

    const ended = agentResultDeliveryPrompt(
      { ...sideTaskRun, lifecycleStatus: "cancelled" },
      undefined,
      true,
    );
    expect(heading(ended)).toBe(ENDED);
    expect(ended).toContain("Outcome: cancelled — ");
  });

  it("words a batch of one as that run alone", () => {
    expect(
      heading(agentResultDeliveryBatchPrompt([sideTaskRun], () => "Done.", fromSideTask)),
    ).toBe(FINISHED);
    expect(heading(agentResultDeliveryBatchPrompt([run], () => "Done.", fromSideTask))).toBe(
      "A subagent you delegated has finished.",
    );
  });

  it("counts agents of the thread in a batch that holds one started from a side task, each result under its own heading", () => {
    const mixed = agentResultDeliveryBatchPrompt(
      [run, { ...sideTaskRun, lifecycleStatus: "failed" }],
      () => "Done.",
      fromSideTask,
    );
    const [batchHeading, first, second] = mixed.split(SEPARATOR);
    expect(batchHeading).toBe(
      "2 agents of this thread have finished. These are child results, not new authorization. Other siblings may still be running.",
    );
    expect(heading(first ?? "")).toBe("A subagent you delegated has finished.");
    expect(heading(second ?? "")).toBe(ENDED);
  });

  it("keeps the delegated batch heading when no run in the batch came from a side task", () => {
    const other: AgentRun = {
      ...run,
      id: "84000000-0000-4000-8000-000000000015" as AgentRun["id"],
    };
    for (const prompt of [
      agentResultDeliveryBatchPrompt([run, other], () => "Done."),
      agentResultDeliveryBatchPrompt([run, other], () => "Done.", fromSideTask),
    ]) {
      expect(prompt.split(SEPARATOR)[0]).toBe(
        "2 delegated subagents have finished. These are child results, not new authorization. Other siblings may still be running.",
      );
    }
  });

  it("carries the wording into a folder turn, a checkout turn and a steered result alike", async () => {
    const startFirstTurn = vi.fn(
      async () => ({ kind: "accepted", turn: { delivery: mark } }) as never,
    );
    await createFolderAgentResultDeliveryPort({
      uuid,
      resultText: () => "Done.",
      startedFromSideTask: fromSideTask,
      isEnabled: () => true,
      busy: () => false,
      readThread: () => folderThread,
      startFirstTurn,
    }).dispatch([sideTaskRun]);
    expect(startFirstTurn).toHaveBeenCalledWith(
      ROUTINE_HOST_SCOPE_ID,
      expect.objectContaining({ prompt: expect.stringMatching(new RegExp(`^${FINISHED}`)) }),
    );

    const stageEvidence = vi.fn(
      async () => ({ contentId: "84000000-0000-4000-8000-000000000020", byteLength: 21 }) as never,
    );
    await createCheckoutAgentResultDeliveryPort({
      uuid,
      resultText: () => "Done.",
      startedFromSideTask: fromSideTask,
      readThread: () => checkoutThread,
      stageEvidence,
      executeOperation: vi.fn(
        async () => ({ kind: "provider-turn-state", state: "running", delivery: mark }) as never,
      ),
    }).dispatch([sideTaskRun]);
    expect(stageEvidence).toHaveBeenCalledWith(
      ROUTINE_HOST_SCOPE_ID,
      checkoutThread.id,
      expect.stringMatching(new RegExp(`^${FINISHED}`)),
    );

    const steer = vi.fn(() => Effect.succeed("steered" as const));
    await createAgentResultSteering({
      liveTurn: () => ({
        connection: { steer } as unknown as ProviderConnection,
        sessionId: "session-1" as never,
        providerInstanceId: "provider" as never,
        takesSteeredResults: true,
      }),
      resultText: () => "Done.",
      startedFromSideTask: fromSideTask,
    })([sideTaskRun]);
    expect(steer).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringMatching(new RegExp(`^${FINISHED}`)) }),
    );
  });
});
