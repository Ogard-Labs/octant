import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { describe, expect, it, vi } from "vitest";
import { AUTOMATION_FOLLOW_UP_TURN_HEADING } from "@octant/contracts";
import type {
  AutomationThreadDefinition,
  AutomationThreadRun,
  ThreadId,
  PermissionMode,
  UtcTimestamp,
  WindowId,
} from "@octant/contracts";
import { createAutomationCheckoutDispatchPort } from "./automationCheckoutDispatchPort";
import { automationPromptDigest } from "./automationAuthorityRevalidation";
import { automationDispatchPromptText } from "./automationFileContext";
import {
  AUTOMATION_TEST_IDS,
  automationDefinitionFixture,
  automationRunForDefinition,
} from "./automationTestFixtures";

const threadId = "aa000000-0000-4000-8000-0000000000f9" as ThreadId;
const scopeId = "automation-host-scope" as WindowId;
const authority = {
  filesystem: true,
  shell: true,
  git: true,
  network: false,
  tools: true,
  subagents: false,
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
} as const;

function codeRun(overrides: Partial<AutomationThreadDefinition> = {}): AutomationThreadRun {
  return automationRunForDefinition(
    automationDefinitionFixture({
      mode: "code",
      binding: {
        kind: "code",
        hostId: "local",
        projectId: AUTOMATION_TEST_IDS.project,
        projectVersion: 1,
        bindingRevisionId: AUTOMATION_TEST_IDS.bindingRevision,
        repositoryId: `repo_${"a".repeat(64)}`,
        checkoutId: "aa000000-0000-4000-8000-0000000000d1",
        worktreeReceiptId: "aa000000-0000-4000-8000-0000000000d2",
      },
      executionProfile: {
        profileId: AUTOMATION_TEST_IDS.executionProfile,
        profileVersion: 1,
        hostId: "local",
        mode: "code",
        projectId: AUTOMATION_TEST_IDS.project,
        providerInstanceId: AUTOMATION_TEST_IDS.providerInstance,
        modelId: "approved-model",
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
      },
      authorityProfile: {
        profileId: AUTOMATION_TEST_IDS.authorityProfile,
        profileVersion: 1,
        requested: authority,
        effective: authority,
        effectiveAuthorityDigest: "automation-authority-digest",
      },
      deliveryTarget: {
        revisionId: AUTOMATION_TEST_IDS.deliveryTargetRevision,
        revision: 1,
        mode: "code",
        summary: "A green build report exists on the checkout.",
        confirmed: true,
        confirmedBy: AUTOMATION_TEST_IDS.actor,
        confirmedAt: "2026-08-10T12:00:00.000Z",
      },
      ...overrides,
    } as never),
  );
}

function port(projectLevel: PermissionMode = "full-access", sourceBranch = "development") {
  const execute = vi.fn(async (_scope: WindowId, _command: unknown) => ({
    kind: "managed-thread-created",
    thread: { id: threadId },
  }));
  const dispatch = createAutomationCheckoutDispatchPort({
    checkoutThreadService: { execute, bootstrap: async () => ({ threads: [] }) },
    operations: { execute: vi.fn() as never },
    evidence: { put: vi.fn() as never },
    clock: () => "2026-08-10T12:00:00.000Z" as UtcTimestamp,
    uuid: () => "aa000000-0000-4000-8000-0000000000fa",
    projectLevel: () => projectLevel,
    sourceBranchForRun: () => ({ kind: "branch", name: sourceBranch }),
  });
  return { dispatch, execute };
}

/** Starts one run of an in-thread Code routine and returns the turn command it sent. */
async function startInThread(overrides: Partial<AutomationThreadDefinition>) {
  const operations = {
    execute: vi.fn(async () => ({ kind: "provider-turn-state", state: "running" })),
  };
  const put = vi.fn((text: string) => ({ contentId: "c", digest: text, byteLength: 1 }));
  const dispatch = createAutomationCheckoutDispatchPort({
    checkoutThreadService: {
      execute: vi.fn() as never,
      bootstrap: async () => ({
        threads: [
          { id: threadId, checkoutId: "checkout-1", executionPolicy: "approval-gated" as const },
        ],
      }),
    },
    operations: operations as never,
    evidence: { put: put as never },
    clock: () => "2026-08-10T12:00:00.000Z" as UtcTimestamp,
    uuid: () => "aa000000-0000-4000-8000-0000000000fa",
    projectLevel: () => "ask-first",
  });
  const run = codeRun({
    targetPolicy: "same-thread",
    originThreadId: threadId as never,
    trigger: {
      kind: "interval",
      anchorAt: "2026-08-10T12:00:00.000Z",
      intervalMinutes: 60,
    } as never,
    nextDueAt: "2026-08-10T12:00:00.000Z" as never,
    ...overrides,
  });
  await dispatch.startOrRecoverFirstTurn({
    run,
    threadId,
    firstTurnRequestId: run.firstTurnRequestId,
    promptDigest: automationPromptDigest(automationDispatchPromptText(run)),
    scopeId,
  });
  const [, command, options] = operations.execute.mock.calls[0] as unknown as [
    unknown,
    { executionPolicy?: string; freshContext?: boolean },
    { routineRun?: { autoApprove?: true } },
  ];
  return {
    executionPolicy: command.executionPolicy,
    autoApprove: options.routineRun?.autoApprove,
    freshContext: command.freshContext,
    prompt: put.mock.calls[0]?.[0],
  };
}

describe("Code routine threads", () => {
  it("creates a managed run from the bound Project's current branch", async () => {
    const subject = port("ask-first", "main");
    await subject.dispatch.createApprovalGatedThread({
      run: codeRun(),
      threadId,
      title: "Check completed CI",
      scopeId,
    });
    expect(subject.execute.mock.calls[0]?.[1]).toMatchObject({
      sourceBranch: "main",
      deliveryTarget: { proposedBaseBranch: "main" },
    });
  });
  it("creates no thread and says why when the Project's server cannot be reached", async () => {
    const execute = vi.fn();
    const dispatch = createAutomationCheckoutDispatchPort({
      checkoutThreadService: { execute, bootstrap: async () => ({ threads: [] }) },
      operations: { execute: vi.fn() as never },
      evidence: { put: vi.fn() as never },
      clock: () => "2026-08-10T12:00:00.000Z" as UtcTimestamp,
      uuid: () => "aa000000-0000-4000-8000-0000000000fa",
      sourceBranchForRun: async () => ({
        kind: "unavailable",
        message: "web1 could not be reached, so this routine ran nothing.",
      }),
    });
    expect(
      await dispatch.createApprovalGatedThread({
        run: codeRun(),
        threadId,
        title: "Nightly build check",
        scopeId,
      }),
    ).toEqual({
      kind: "failed",
      reason: "unavailable",
      message: "web1 could not be reached, so this routine ran nothing.",
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("creates a routine's thread asking first unless the person opted it into its Project's level", async () => {
    const asked = port();
    await asked.dispatch.createApprovalGatedThread({
      run: codeRun(),
      threadId,
      title: "Nightly build check",
      scopeId,
    });
    expect(asked.execute.mock.calls[0]?.[1]).toMatchObject({
      kind: THREAD_COMMAND.checkout.createManaged,
      executionPolicy: "approval-gated",
    });

    const optedIn = port();
    await optedIn.dispatch.createApprovalGatedThread({
      run: codeRun({ projectLevel: "opted-in" }),
      threadId,
      title: "Nightly build check",
      scopeId,
    });
    expect(optedIn.execute.mock.calls[0]?.[1]).toMatchObject({
      kind: THREAD_COMMAND.checkout.createManaged,
      executionPolicy: "full-access",
    });
  });

  it("caps a follow-up turn at the level picked on the routine", async () => {
    const start = async (runLevel: "ask-first" | "auto-accept-edits" | "full-access") => {
      const operations = {
        execute: vi.fn(async () => ({ kind: "provider-turn-state", state: "running" })),
      };
      const dispatch = createAutomationCheckoutDispatchPort({
        checkoutThreadService: {
          execute: vi.fn() as never,
          bootstrap: async () => ({
            threads: [
              {
                id: threadId,
                checkoutId: "checkout-1",
                executionPolicy: "approval-gated" as const,
              },
            ],
          }),
        },
        operations: operations as never,
        evidence: { put: () => ({ contentId: "c", digest: "d", byteLength: 1 }) as never },
        clock: () => "2026-08-10T12:00:00.000Z" as UtcTimestamp,
        uuid: () => "aa000000-0000-4000-8000-0000000000fa",
        projectLevel: () => "full-access",
      });
      const base = codeRun();
      const run: AutomationThreadRun = {
        ...base,
        definitionSnapshot: { ...base.definitionSnapshot, runLevel, targetPolicy: "same-thread" },
      };
      await dispatch.startOrRecoverFirstTurn({
        run,
        threadId,
        firstTurnRequestId: run.firstTurnRequestId,
        promptDigest: automationPromptDigest(automationDispatchPromptText(run)),
        scopeId,
      });
      return (
        operations.execute.mock.calls[0] as unknown as [unknown, { executionPolicy?: string }]
      )[1].executionPolicy;
    };

    expect(await start("ask-first")).toBe("approval-gated");
    expect(await start("auto-accept-edits")).toBe("auto-accept-edits");
    expect(await start("full-access")).toBe("full-access");
  });

  it("sends a follow-up into a Full access checkout thread at the thread's level", async () => {
    const operations = {
      execute: vi.fn(async () => ({ kind: "provider-turn-state", state: "running" })),
    };
    const dispatch = createAutomationCheckoutDispatchPort({
      checkoutThreadService: {
        execute: vi.fn() as never,
        bootstrap: async () => ({
          threads: [{ id: threadId, checkoutId: "checkout-1", executionPolicy: "full-access" }],
        }),
      },
      operations: operations as never,
      evidence: { put: () => ({ contentId: "c", digest: "d", byteLength: 1 }) as never },
      clock: () => "2026-08-10T12:00:00.000Z" as UtcTimestamp,
      uuid: () => "aa000000-0000-4000-8000-0000000000fb",
      projectLevel: () => "full-access",
    });
    const base = codeRun();
    const run: AutomationThreadRun = {
      ...base,
      definitionSnapshot: { ...base.definitionSnapshot, targetPolicy: "same-thread" },
    };
    await expect(
      dispatch.startOrRecoverFirstTurn({
        run,
        threadId,
        firstTurnRequestId: run.firstTurnRequestId,
        promptDigest: automationPromptDigest(automationDispatchPromptText(run)),
        scopeId,
      }),
    ).resolves.toMatchObject({ kind: "accepted" });
    // No level named, so the turn takes the Full access the person gave the thread.
    const command = (
      operations.execute.mock.calls[0] as unknown as [unknown, { executionPolicy?: string }]
    )[1];
    expect(command.executionPolicy).toBeUndefined();
  });

  it("runs a person's in-thread routine at its thread's current level, and one at the level the person picked", async () => {
    const start = startInThread;
    const following = await start({});
    expect(following.executionPolicy).toBeUndefined();
    expect(following.prompt?.startsWith(AUTOMATION_FOLLOW_UP_TURN_HEADING)).toBe(true);
    expect((await start({ runLevel: "full-access" })).executionPolicy).toBe("full-access");
    // Auto and Ask first share a posture, so the run carries which one it was given.
    expect(await start({ runLevel: "auto" })).toMatchObject({
      executionPolicy: "approval-gated",
      autoApprove: true,
    });
    expect(await start({ runLevel: "ask-first" })).toMatchObject({
      executionPolicy: "approval-gated",
      autoApprove: undefined,
    });
    expect(
      (
        await start({
          trigger: {
            kind: "integration-event",
            integrationId: "octant.webhooks",
            sourceId: "endpoint",
            filters: { endpoint: "AAAAAAAAAAAAAAAAAAAAAA" },
            sourceIdentity: "a".repeat(64),
            sourceLabel: "Webhook",
            pollMinutes: 1,
            automaticStartLimit: 8,
          } as never,
          nextDueAt: null,
        })
      ).executionPolicy,
    ).toBeUndefined();
  });

  it("a routine that names a playbook starts a run in its coordinator thread and sends its turn, once per routine run", async () => {
    const started = new Map<string, string>();
    const startPlaybookRun = vi.fn(
      (input: { readonly name: string; readonly automationRunId: string }) => {
        if (input.name !== "Nightly triage") {
          return { status: "refused" as const, message: "No playbook is named that." };
        }
        const playbookRunId = started.get(input.automationRunId) ?? "pb-run-1";
        started.set(input.automationRunId, playbookRunId);
        return { status: "started" as const, playbookRunId, steps: 3 };
      },
    );
    const stopPlaybookRun = vi.fn();
    let threadPolicy: "approval-gated" | "plan" = "approval-gated";
    const operations = {
      execute: vi.fn<() => Promise<unknown>>(async () => ({
        kind: "provider-turn-state",
        state: "running",
      })),
    };
    const put = vi.fn((text: string) => ({ contentId: "c", digest: text, byteLength: 1 }));
    const dispatch = createAutomationCheckoutDispatchPort({
      checkoutThreadService: {
        execute: vi.fn() as never,
        bootstrap: async () => ({
          threads: [{ id: threadId, checkoutId: "checkout-1", executionPolicy: threadPolicy }],
        }),
      },
      operations: operations as never,
      evidence: { put: put as never },
      clock: () => "2026-08-10T12:00:00.000Z" as UtcTimestamp,
      uuid: () => "aa000000-0000-4000-8000-0000000000fa",
      projectLevel: () => "ask-first",
      startPlaybookRun,
      stopPlaybookRun,
    });
    const launch = (playbookName: string, extra: Partial<AutomationThreadDefinition> = {}) => {
      const run = codeRun({
        targetPolicy: "same-thread",
        originThreadId: threadId as never,
        trigger: {
          kind: "interval",
          anchorAt: "2026-08-10T12:00:00.000Z",
          intervalMinutes: 60,
        } as never,
        nextDueAt: "2026-08-10T12:00:00.000Z" as never,
        playbookName,
        ...extra,
      });
      return dispatch.startOrRecoverFirstTurn({
        run,
        threadId,
        firstTurnRequestId: run.firstTurnRequestId,
        promptDigest: automationPromptDigest(automationDispatchPromptText(run)),
        scopeId,
      });
    };

    await expect(launch("Nightly triage")).resolves.toMatchObject({ kind: "accepted" });
    expect(startPlaybookRun).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: String(threadId), name: "Nightly triage" }),
    );
    // The turn names the run by its id and size, never by the playbook's name.
    expect(put.mock.calls[0]?.[0]).toContain("started playbook run pb-run-1 (3 steps)");
    expect(put.mock.calls[0]?.[0]).not.toContain("Nightly triage");
    // A recovered dispatch of the same routine run starts no second run.
    await launch("Nightly triage");
    expect(new Set(started.values()).size).toBe(1);

    // A playbook that cannot start sends no turn, and says why.
    operations.execute.mockClear();
    await expect(launch("Gone")).resolves.toMatchObject({
      kind: "failed",
      reason: "playbook-not-started",
      sentNothing: true,
    });
    expect(operations.execute).not.toHaveBeenCalled();

    // A turn the provider does not accept stops the run it was to drive.
    expect(stopPlaybookRun).not.toHaveBeenCalled();
    operations.execute.mockResolvedValueOnce({
      kind: "operation-failed",
      failure: { message: "The provider is not signed in." },
    });
    await expect(launch("Nightly triage")).resolves.toMatchObject({
      kind: "failed",
      reason: "provider-launch-failed",
    });
    operations.execute.mockRejectedValueOnce(new Error("lost"));
    await expect(launch("Nightly triage")).resolves.toMatchObject({ reason: "recovery-failed" });
    expect(stopPlaybookRun).toHaveBeenCalledTimes(2);
    expect(stopPlaybookRun).toHaveBeenCalledWith({
      threadId: String(threadId),
      automationRunId: expect.any(String),
    });

    // A thread in Plan is read-only: no run starts and no turn is sent, even
    // for a routine that stored its own level, since Plan on the thread wins.
    threadPolicy = "plan";
    for (const extra of [{}, { runLevel: "ask-first" as const }]) {
      startPlaybookRun.mockClear();
      operations.execute.mockClear();
      await expect(launch("Nightly triage", extra)).resolves.toMatchObject({
        kind: "failed",
        reason: "playbook-not-started",
        message: expect.stringContaining("Plan"),
        sentNothing: true,
      });
      expect(startPlaybookRun).not.toHaveBeenCalled();
      expect(operations.execute).not.toHaveBeenCalled();
    }
  });

  it("recovers the turn of a dispatch whose thread entered Plan after its playbook run started, and leaves the run as it is", async () => {
    const started = new Map<string, { playbookRunId: string; steps: number }>();
    const startPlaybookRun = vi.fn((input: { readonly automationRunId: string }) => {
      const run = { playbookRunId: "pb-run-1", steps: 3 };
      started.set(input.automationRunId, run);
      return { status: "started" as const, ...run };
    });
    const stopPlaybookRun = vi.fn();
    let threadPolicy: "approval-gated" | "plan" = "approval-gated";
    const operations = {
      execute: vi.fn(async () => ({ kind: "provider-turn-state", state: "running" })),
    };
    const dispatch = createAutomationCheckoutDispatchPort({
      checkoutThreadService: {
        execute: vi.fn() as never,
        bootstrap: async () => ({
          threads: [{ id: threadId, checkoutId: "checkout-1", executionPolicy: threadPolicy }],
        }),
      },
      operations: operations as never,
      evidence: { put: (() => ({ contentId: "c", digest: "d", byteLength: 1 })) as never },
      clock: () => "2026-08-10T12:00:00.000Z" as UtcTimestamp,
      uuid: () => "aa000000-0000-4000-8000-0000000000fc",
      projectLevel: () => "ask-first",
      startPlaybookRun,
      startedPlaybookRun: (input) => started.get(input.automationRunId),
      stopPlaybookRun,
    });
    const run = codeRun({
      targetPolicy: "same-thread",
      originThreadId: threadId as never,
      trigger: {
        kind: "interval",
        anchorAt: "2026-08-10T12:00:00.000Z",
        intervalMinutes: 60,
      } as never,
      nextDueAt: "2026-08-10T12:00:00.000Z" as never,
      playbookName: "Nightly triage",
    });
    const launch = () =>
      dispatch.startOrRecoverFirstTurn({
        run,
        threadId,
        firstTurnRequestId: run.firstTurnRequestId,
        promptDigest: automationPromptDigest(automationDispatchPromptText(run)),
        scopeId,
      });

    await expect(launch()).resolves.toMatchObject({ kind: "accepted" });
    // The person switches the thread to Plan; the host then recovers the dispatch.
    threadPolicy = "plan";
    await expect(launch()).resolves.toMatchObject({ kind: "accepted" });
    expect(operations.execute).toHaveBeenCalledTimes(2);
    expect(startPlaybookRun).toHaveBeenCalledTimes(1);
    expect(stopPlaybookRun).not.toHaveBeenCalled();
  });

  it.each([
    { state: "completed", title: "keeps the playbook run of a recovered turn that completed" },
    {
      state: "interrupted",
      title: "keeps the playbook run of a recovered turn the person interrupted",
    },
  ] as const)("$title", async ({ state }) => {
    const startPlaybookRun = vi.fn(() => ({
      status: "started" as const,
      playbookRunId: "pb-run-1",
      steps: 3,
    }));
    const stopPlaybookRun = vi.fn();
    const dispatch = createAutomationCheckoutDispatchPort({
      checkoutThreadService: {
        execute: vi.fn() as never,
        bootstrap: async () => ({
          threads: [{ id: threadId, checkoutId: "checkout-1", executionPolicy: "approval-gated" }],
        }),
      },
      operations: {
        execute: vi.fn(async () => ({ kind: "provider-turn-state", state })),
      } as never,
      evidence: { put: (() => ({ contentId: "c", digest: "d", byteLength: 1 })) as never },
      clock: () => "2026-08-10T12:00:00.000Z" as UtcTimestamp,
      uuid: () => "aa000000-0000-4000-8000-0000000000fb",
      projectLevel: () => "ask-first",
      startPlaybookRun,
      stopPlaybookRun,
    });
    const run = codeRun({
      targetPolicy: "same-thread",
      originThreadId: threadId as never,
      trigger: {
        kind: "interval",
        anchorAt: "2026-08-10T12:00:00.000Z",
        intervalMinutes: 60,
      } as never,
      nextDueAt: "2026-08-10T12:00:00.000Z" as never,
      playbookName: "Nightly triage",
    });
    await dispatch.startOrRecoverFirstTurn({
      run,
      threadId,
      firstTurnRequestId: run.firstTurnRequestId,
      promptDigest: automationPromptDigest(automationDispatchPromptText(run)),
      scopeId,
    });
    // The turn ran, so it may have begun steps: the run stays for the person.
    expect(startPlaybookRun).toHaveBeenCalledTimes(1);
    expect(stopPlaybookRun).not.toHaveBeenCalled();
  });

  it("fills a webhook task's placeholders in its thread, leaving none raw", async () => {
    const { prompt } = await startInThread({
      taskPrompt: "Review pull request {{body.number}}.",
      trigger: {
        kind: "integration-event",
        integrationId: "octant.webhooks",
        sourceId: "endpoint",
        filters: { endpoint: "AAAAAAAAAAAAAAAAAAAAAA" },
        sourceIdentity: "a".repeat(64),
        sourceLabel: "Webhook",
        pollMinutes: 1,
        automaticStartLimit: 8,
      } as never,
      nextDueAt: null,
    });
    // A run with no delivery fills nothing, and says so after the task.
    expect(prompt).toBe(
      `${AUTOMATION_FOLLOW_UP_TURN_HEADING}\n\nReview pull request .\n\nThis run was started by hand, with no webhook delivery, so these placeholders have no value: {{body.number}}.`,
    );
  });

  it("starts each fresh-session run on a clean provider session", async () => {
    expect((await startInThread({ sessionPolicy: "fresh-each-run" })).freshContext).toBe(true);
    expect((await startInThread({})).freshContext).toBeUndefined();
  });

  it("hands the run's identity to the turn it starts beside the command, never inside it", async () => {
    const operations = {
      execute: vi.fn(async () => ({ kind: "provider-turn-state", state: "running" })),
    };
    const dispatch = createAutomationCheckoutDispatchPort({
      checkoutThreadService: {
        execute: vi.fn() as never,
        bootstrap: async () => ({
          threads: [
            { id: threadId, checkoutId: "checkout-1", executionPolicy: "approval-gated" as const },
          ],
        }),
      },
      operations: operations as never,
      evidence: { put: () => ({ contentId: "c", digest: "d", byteLength: 1 }) as never },
      clock: () => "2026-08-10T12:00:00.000Z" as UtcTimestamp,
      uuid: () => "aa000000-0000-4000-8000-0000000000fb",
    });
    const run = codeRun();
    await dispatch.startOrRecoverFirstTurn({
      run,
      threadId,
      firstTurnRequestId: run.firstTurnRequestId,
      promptDigest: automationPromptDigest(automationDispatchPromptText(run)),
      scopeId,
    });
    const [, command, options] = operations.execute.mock.calls[0] as unknown as [
      unknown,
      Record<string, unknown>,
      unknown,
    ];
    expect(options).toEqual({
      routineRun: { automationId: run.automationId, runId: run.id },
      sender: { kind: "automation", name: run.definitionSnapshot.displayName },
    });
    expect(command).not.toHaveProperty("routineRun");
    const refused = await dispatch.startOrRecoverFirstTurn({
      run,
      threadId,
      firstTurnRequestId: run.firstTurnRequestId,
      promptDigest: automationPromptDigest("different retained input"),
      scopeId,
    });
    expect(refused).toMatchObject({ kind: "failed", reason: "recovery-failed" });
    expect(operations.execute).toHaveBeenCalledOnce();
  });

  it("runs a routine at the level it was given above its Project's and its thread's level", async () => {
    const created = async (
      projectLevel: PermissionMode,
      runLevel: "ask-first" | "auto-accept-edits" | "full-access",
    ) => {
      const subject = port(projectLevel);
      await subject.dispatch.createApprovalGatedThread({
        run: codeRun({ runLevel }),
        threadId,
        title: "Nightly build check",
        scopeId,
      });
      return subject.execute.mock.calls[0]?.[1];
    };

    // The Project's new threads start at Full access, so each pick holds.
    expect(await created("full-access", "auto-accept-edits")).toMatchObject({
      executionPolicy: "auto-accept-edits",
    });
    expect(await created("full-access", "full-access")).toMatchObject({
      executionPolicy: "full-access",
    });
    expect(await created("full-access", "ask-first")).toMatchObject({
      executionPolicy: "approval-gated",
      autoApprove: false,
    });
    // A Project that starts at Ask first does not lower a pick of Full access.
    expect(await created("ask-first", "full-access")).toMatchObject({
      executionPolicy: "full-access",
    });
  });
});
