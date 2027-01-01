import { mkdtempSync, rmSync } from "node:fs";
import { createTurnsAnsweredElsewhere, turnArmsWaitUnasked } from "./turnsAnsweredElsewhere";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  automationThreadFinishedTurnPrompt,
  decodeAutomationCommand,
  decodeAutomationId,
  decodeAutomationRunNowRequestId,
  decodeAutomationThreadId,
  decodeRoutineProposalDecisionResult,
  decodeRoutineProposalList,
  decodeWindowId,
  LOCAL_HOST_ID,
  MAX_AUTOMATION_FINISH_WAITS_PER_HOST,
  MAX_AUTOMATION_FINISH_WAITS_PER_THREAD,
  type AutomationCommandResult,
  type AutomationFinishWaitRecord,
  type AutomationMode,
  type AutomationRun,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import { AgentProfile } from "@octant/contracts/agent-profile";
import { EventActor } from "@octant/contracts/events";
import type { ThreadFinishTargetFacts } from "@octant/domain";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite } from "../persistence/sqlitePort";
import { AGENT_ACCESS_ORIGIN, type ClientPrincipal } from "../clientPrincipal";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { AutomationCommandService } from "./automationCommandService";
import { AutomationDispatchService } from "./automationDispatchService";
import { AutomationEventStore, registerAutomationEvents } from "./automationEventStore";
import { AutomationProjection, hydrateAutomationProjection } from "./automationProjection";
import { armFinishWaitAsTurn, createAutomationRouteHandler } from "./automationRoutes";
import {
  listRemoteFinishWaitTargets,
  mergeFinishWaitTargetCandidates,
} from "./automationThreadFinishRemote";
import { AutomationThreadFinishWatcher } from "./automationThreadFinishWatcher";
import { RoutineProposalService } from "./routineProposalService";
import { createRoutineProposalTools } from "./routineProposalTools";
import { readRoutineRunLevels } from "./routineTools";
import {
  buildThreadRoutineDraft,
  type RoutineSourceThread,
  type ThreadRoutineDraftInput,
} from "./threadRoutineDraft";
import {
  AUTOMATION_TEST_IDS,
  automationDefinitionDraftFixture,
  automationWorkflowDefinitionFixture,
} from "./automationTestFixtures";

const NOW = "2026-11-28T12:00:00.000Z" as UtcTimestamp;
const PROJECT = AUTOMATION_TEST_IDS.project;
const TARGET_PROJECT = "bb000000-0000-4000-8000-000000000002";
const BINDING_REVISION = "bb000000-0000-4000-8000-000000000003";
const ORIGIN_THREAD = "bb000000-0000-4000-8000-000000000010";
const TARGET_THREAD = "bb000000-0000-4000-8000-000000000020";
const CHILD_THREAD = "bb000000-0000-4000-8000-000000000021";
const PROFILE = "bb000000-0000-4000-8000-000000000004";
const PROVIDER = "cc000000-0000-4000-8000-0000000000aa";
const ACTOR = "bb000000-0000-4000-8000-000000000007";
const WINDOW_CAPABILITY = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA";
const WINDOW_ID = decodeWindowId("bb000000-0000-4000-8000-000000000101");

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function presentTarget(
  overrides: Partial<Extract<ThreadFinishTargetFacts, { readonly kind: "present" }>> = {},
): Extract<ThreadFinishTargetFacts, { readonly kind: "present" }> {
  return {
    kind: "present",
    threadId: TARGET_THREAD,
    mode: "code",
    projectId: TARGET_PROJECT,
    working: false,
    hasOpenRequest: false,
    hasPendingDecision: false,
    hasQueuedMessage: false,
    done: false,
    ...overrides,
  };
}

function createHarness(options?: {
  readonly mode?: AutomationMode;
  readonly principalOverride?: ClientPrincipal;
  readonly targetFacts?: Map<string, ThreadFinishTargetFacts>;
  readonly childThreads?: ReadonlyMap<string, ReadonlySet<string>>;
  readonly authorAuthorized?: () => boolean;
  readonly coordinatorLimit?: number;
}) {
  const dir = mkdtempSync(join(tmpdir(), "octant-finish-wait-"));
  const connection = openSqlite(join(dir, "octant.sqlite"));
  applyMigrations(connection, MIGRATIONS, () => NOW);
  cleanups.push(() => {
    connection.close();
    rmSync(dir, { recursive: true, force: true });
  });

  let clockIso: UtcTimestamp = NOW;
  let counter = 0;
  const uuid = () => {
    counter += 1;
    return `ee000000-0000-4000-8000-${String(counter).padStart(12, "0")}`;
  };

  const registry = registerAutomationEvents(new EventRegistry());
  const projection = new AutomationProjection();
  const journal = new Journal({
    connection,
    registry,
    projections: new ProjectionRegistry()
      .register(new AggregateHeadsProjection())
      .register(projection),
    clock: () => clockIso,
  });
  const actor = Schema.decodeUnknownSync(EventActor)({ kind: "system", actorId: ACTOR });
  const store = new AutomationEventStore({ journal, actor, uuid });

  const mode = options?.mode ?? "work";
  const targetFacts =
    options?.targetFacts ??
    new Map<string, ThreadFinishTargetFacts>([[TARGET_THREAD, presentTarget({ working: true })]]);

  const commands = new AutomationCommandService({
    store,
    projection,
    hostId: String(LOCAL_HOST_ID),
    clock: () => clockIso,
    isTargetThreadAvailable: (target) =>
      targetFacts.get(String(target.threadId))?.kind === "present",
    isChildThreadOf: (parentId, candidateId) =>
      options?.childThreads?.get(parentId)?.has(candidateId) === true,
  });

  const dispatched: Array<{ readonly runId: string; readonly prompt: string }> = [];
  const startedRuns: Array<AutomationRun> = [];
  const pendingDispatches: Array<Promise<void>> = [];
  let wakes = 0;
  const coordinatorLimit = options?.coordinatorLimit ?? 10;

  const dispatchService = new AutomationDispatchService({
    store,
    projection,
    now: () => clockIso,
    schedule: (work) => {
      pendingDispatches.push(work());
    },
    resolveFacts: () => ({
      hostId: String(LOCAL_HOST_ID),
      project: {
        id: PROJECT as never,
        name: "Reports",
        type: mode,
        lifecycle: "active",
        pinned: false,
        rank: "0/1" as never,
        version: 1 as never,
        createdAt: NOW,
        updatedAt: NOW,
      } as never,
      providerInstance: {
        id: PROVIDER as never,
        driverId: "openai",
        displayName: "OpenAI",
        enabled: true,
        availability: "available",
        authKind: "api-key",
        lifecycle: "active",
        status: "configured",
        version: 1 as never,
        createdAt: NOW,
        updatedAt: NOW,
      } as never,
      providerSupportsModel: true,
      executionProfileMatches: true,
      authorityDigestMatches: true,
      extensionTrustMatches: true,
      codeBindingMatches: true,
      workBindingMatches: true,
      authorAuthorized: options?.authorAuthorized?.() ?? true,
    }),
    readFollowUpThread: ({ mode: targetMode }) => ({
      kind: "present",
      mode: targetMode,
      projectId: PROJECT,
      archived: false,
      done: false,
      busy: false,
      providerInstanceId: PROVIDER,
      modelId: "model-small",
      executionPolicy: "approval-gated",
    }),
    admitCoordinatorWake: () => {
      if (wakes >= coordinatorLimit) {
        return {
          allowed: false,
          message: "The coordinator reached its hourly wake bound, so the follow-up did not start.",
        };
      }
      wakes += 1;
      return { allowed: true };
    },
    capacity: {
      admit: () => ({ kind: "admitted", release: () => undefined }),
    },
    code: {
      createApprovalGatedThread: async ({ threadId }) => ({
        kind: "created",
        threadId: decodeAutomationThreadId(String(threadId)),
        createdAt: clockIso,
      }),
      startOrRecoverFirstTurn: async ({ run }) => {
        startedRuns.push(run);
        const prompt =
          run.occurrence.kind === "thread-finished"
            ? automationThreadFinishedTurnPrompt(
                run.definitionSnapshot.taskPrompt,
                String(run.occurrence.targetThreadId),
              )
            : run.definitionSnapshot.taskPrompt;
        dispatched.push({ runId: String(run.id), prompt });
        return { kind: "accepted", runtimeReceipt: "receipt-code", acceptedAt: clockIso };
      },
    },
    work: {
      available: true,
      unavailableReason: undefined,
      createThread: async ({ threadId }) => ({
        kind: "created",
        threadId: decodeAutomationThreadId(String(threadId)),
        createdAt: clockIso,
      }),
      startOrRecoverFirstTurn: async ({ run }) => {
        startedRuns.push(run);
        const prompt =
          run.occurrence.kind === "thread-finished"
            ? automationThreadFinishedTurnPrompt(
                run.definitionSnapshot.taskPrompt,
                String(run.occurrence.targetThreadId),
              )
            : run.definitionSnapshot.taskPrompt;
        dispatched.push({ runId: String(run.id), prompt });
        return { kind: "accepted", runtimeReceipt: "receipt-work", acceptedAt: clockIso };
      },
    },
  });

  const watcher = new AutomationThreadFinishWatcher({
    store,
    projection,
    dispatch: dispatchService,
    readTarget: (input) =>
      targetFacts.get(input.threadId) ?? { kind: "unavailable", reason: "missing" },
    now: () => clockIso,
  });

  const authority = new WindowAuthorityStore();
  // Registered at the real clock: arming re-reads the window's authority as of
  // now, and a capability issued at the fixed test time would have expired.
  authority.register({ windowId: WINDOW_ID, capability: WINDOW_CAPABILITY, now: Date.now() });
  const proposals = new RoutineProposalService({
    uuid,
    now: () => Date.parse(clockIso),
    isWorkflowBinding: (id) => projection.getDefinition(id)?.targetPolicy === "workflow-run",
  });
  const profile = Schema.decodeUnknownSync(AgentProfile)({
    id: PROFILE,
    displayName: "Ask first",
    approvedSkillIds: [],
    toolConstraints: [],
    modelConstraints: [],
    defaultExecutionPolicy: "approval-gated",
    defaultPermissionPersistence: "project-default",
    compatibleModes: ["chat", "work", "code"],
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  });
  const sourceThread: RoutineSourceThread = {
    projectId: PROJECT,
    active: true,
    providerInstanceId: PROVIDER,
    modelId: "model-small",
  };
  const draft = (input: ThreadRoutineDraftInput) =>
    buildThreadRoutineDraft(
      {
        hostId: String(LOCAL_HOST_ID),
        actorId: ACTOR,
        readThread: () => sourceThread,
        readProject: () => ({
          name: "Reports",
          mode,
          active: true,
          version: 1,
          bindingRevisionId: mode === "chat" ? undefined : BINDING_REVISION,
        }),
        checkoutAvailable: () => true,
        profiles: () => [profile],
        uuid,
        clock: () => clockIso,
      },
      input,
    );

  const routeDependencies: Parameters<typeof createAutomationRouteHandler>[0] = {
    windowAuthorityStore: authority,
    commands,
    projection,
    projects: {
      bootstrap: async () => ({
        active: [
          {
            id: PROJECT,
            name: "Reports",
            type: mode,
            binding: null as never,
            bindingRevisionId: BINDING_REVISION as never,
            lifecycle: "active" as const,
            pinned: false,
            rank: "0/1" as never,
            version: 1 as never,
            createdAt: NOW as never,
            updatedAt: NOW as never,
          } as never,
          {
            id: TARGET_PROJECT,
            name: "Target Project",
            type: "code",
            binding: null as never,
            bindingRevisionId: BINDING_REVISION as never,
            lifecycle: "active" as const,
            pinned: false,
            rank: "0/2" as never,
            version: 1 as never,
            createdAt: NOW as never,
            updatedAt: NOW as never,
          } as never,
        ],
        archived: [],
        availability: [],
        memory: [],
      }),
    },
    hostId: String(LOCAL_HOST_ID),
    now: () => Date.parse(clockIso),
    uuid,
    proposals: { service: proposals, draft },
    personPairedDeviceCurrent: () => true,
    readFinishWaitTarget: (input) =>
      targetFacts.get(input.threadId) ?? { kind: "unavailable", reason: "missing" },
    listFinishWaitTargets: () => [
      {
        threadId: TARGET_THREAD,
        mode: "code",
        projectId: TARGET_PROJECT as never,
        projectName: "Target Project",
        title: "Secret title that must never enter prompts",
        status: "working",
        alreadyTurnFinished: false,
        alreadyDone: false,
        hostId: LOCAL_HOST_ID,
      },
    ],
  };
  const handler = createAutomationRouteHandler(routeDependencies);
  // The origin thread's running turn, and the paired-device answers it took.
  let runningTurn = "turn-1";
  const turnsAnsweredElsewhere = createTurnsAnsweredElsewhere((threadId) =>
    threadId === String(ORIGIN_THREAD) ? runningTurn : undefined,
  );
  let steeredFromDevice = false;
  // A turn in the harness's window acts as that window and one from the device
  // the person paired at Full access as that device; any other scope has no
  // principal to arm as.
  const turnPrincipal = (windowId: WindowId): ClientPrincipal | undefined => {
    if (String(windowId) === String(WINDOW_ID))
      return { kind: "local-window", windowId: String(WINDOW_ID), capabilityGeneration: 0 };
    return String(windowId) === FULL_DEVICE
      ? remotePrincipal({ admittedBy: "host-person" })
      : undefined;
  };
  proposals.bindFinishWaitArmer(
    async ({ windowId, ...input }) => {
      const principal = turnPrincipal(windowId);
      if (principal === undefined) return { status: "not-created", message: "No principal." };
      const armed = await armFinishWaitAsTurn(routeDependencies, {
        ...input,
        principal,
        scopeId: windowId,
      });
      return armed.kind === "automation-created" || armed.kind === "automation-updated"
        ? { status: "confirmed", automationId: armed.automation.id }
        : { status: "not-created", message: "The wait was not set up." };
    },
    ({ windowId, threadId, fullAccess }) =>
      turnArmsWaitUnasked(
        { threadId, fullAccess, principal: turnPrincipal(windowId) },
        { ...turnsAnsweredElsewhere, heldToDevice: () => steeredFromDevice },
      ),
  );

  const tools = (
    fullAccess = false,
    strict = true,
    windowId: string = String(WINDOW_ID),
    levels: Pick<
      Parameters<typeof createRoutineProposalTools>[0],
      "readLevel" | "readRoutineRun"
    > = {},
  ) =>
    createRoutineProposalTools({
      ...levels,
      windowId: windowId as WindowId,
      thread: { id: ORIGIN_THREAD, mode, projectId: PROJECT },
      isAutomationOrigin: false,
      proposals,
      readPosture: () => (fullAccess ? "full-access" : "approval-gated"),
      startsActiveAtFullAccess: () => fullAccess,
      readStrict: () => strict,
      readOutsideContent: () => false,
      now: () => Date.parse(clockIso),
    });

  async function requestJson(
    path: string,
    init: { readonly method?: "GET" | "POST"; readonly body?: unknown } = {},
  ) {
    const req = new Request(`http://127.0.0.1${path}`, {
      method: init.method ?? "GET",
      headers: {
        ...(options?.principalOverride === undefined
          ? { "x-octant-window-capability": WINDOW_CAPABILITY }
          : {}),
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    if (options?.principalOverride !== undefined) {
      bindPrincipalRouteContext(req, {
        principal: options.principalOverride,
        scopeId: WINDOW_ID,
      });
    }
    const response = await handler(req);
    return { status: response?.status ?? 0, body: (await response?.json()) as unknown };
  }

  async function flushDispatches() {
    while (pendingDispatches.length > 0) {
      const next = pendingDispatches.splice(0, pendingDispatches.length);
      await Promise.all(next);
    }
  }

  return {
    store,
    projection,
    commands,
    dispatchService,
    watcher,
    proposals,
    handler,
    tools,
    targetFacts,
    dispatched,
    startedRuns,
    requestJson,
    flushDispatches,
    setClock: (next: string) => {
      clockIso = next as UtcTimestamp;
    },
    answerFromPairedDevice: (answerer?: "host-person") =>
      turnsAnsweredElsewhere.mark(String(ORIGIN_THREAD), answerer),
    steerFromPairedDevice: () => {
      steeredFromDevice = true;
    },
    startNextTurn: () => {
      runningTurn = `${runningTurn}+`;
    },
    uuid,
  };
}

/** The scope of the device the person paired at Full access. */
const FULL_DEVICE = "dd000000-0000-4000-8000-000000000001";

function remotePrincipal(overrides: {
  readonly admittedBy?: "host-person" | "hub-roster";
  readonly accessLevel?: "approve-and-steer" | "read-only";
  readonly origin?: string;
}): ClientPrincipal {
  return {
    kind: "remote-device",
    hostId: LOCAL_HOST_ID as never,
    deviceId: FULL_DEVICE as never,
    credentialGeneration: 1,
    origin: overrides.origin ?? "https://app.example.test",
    protocolVersion: 1,
    capabilityDigest: "digest-1",
    sessionId: "dd000000-0000-4000-8000-000000000002" as never,
    ...(overrides.admittedBy === undefined ? {} : { admittedBy: overrides.admittedBy }),
    ...(overrides.accessLevel === undefined ? {} : { accessLevel: overrides.accessLevel }),
  };
}

describe("thread-finished follow-ups and routine waits", () => {
  it("arms all three actions from a local window and refuses unproved, narrower paired, and agent-grant principals", async () => {
    const h = createHarness();

    // Action 1: same-thread follow-up when target finishes.
    const sameThread = (await h.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: ORIGIN_THREAD,
        mode: "work",
        projectId: PROJECT,
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
        taskPrompt: "Check the completed build.",
      },
    })) as { readonly status: number; readonly body: AutomationCommandResult };
    expect(sameThread.status).toBe(200);
    expect(sameThread.body.kind).toBe("automation-created");

    // Action 2: start a new thread in this Project when target is marked done.
    const newThread = (await h.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "new-thread",
        threadId: ORIGIN_THREAD,
        mode: "work",
        projectId: PROJECT,
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "done",
        taskPrompt: "Open a fresh follow-up thread.",
      },
    })) as { readonly status: number; readonly body: AutomationCommandResult };
    expect(newThread.status).toBe(200);
    expect(newThread.body.kind).toBe("automation-created");

    // Action 3: attach a one-shot finish wait to an existing scheduled routine.
    const existingId = decodeAutomationId(h.uuid());
    const scheduled = h.commands.execute(
      decodeAutomationCommand({
        kind: "create-automation",
        automationId: existingId,
        expectedVersion: 0,
        principal: { kind: "local-window", windowId: String(WINDOW_ID), capabilityGeneration: 0 },
        origin: { kind: "interactive" },
        definition: automationDefinitionDraftFixture({
          projectId: PROJECT as never,
          trigger: { kind: "once", scheduledAt: "2026-12-01T09:00:00.000Z" as UtcTimestamp },
        }),
      }),
    );
    expect(scheduled.kind).toBe("automation-created");

    const attached = (await h.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-routine-finish-wait",
        automationId: existingId,
        expectedVersion: 1,
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
      },
    })) as { readonly status: number; readonly body: AutomationCommandResult };
    expect(attached.status).toBe(200);
    expect(attached.body.kind).toBe("automation-updated");
    expect(h.projection.getFinishWait(existingId)?.state).toBe("armed");

    // Unproved device, narrower paired device, and agent grant are all refused.
    const refusedPrincipals: ReadonlyArray<ClientPrincipal> = [
      remotePrincipal({ admittedBy: "hub-roster" }),
      remotePrincipal({ admittedBy: "host-person", accessLevel: "approve-and-steer" }),
      remotePrincipal({ admittedBy: "host-person", accessLevel: "read-only" }),
      remotePrincipal({ origin: AGENT_ACCESS_ORIGIN }),
    ];
    for (const principal of refusedPrincipals) {
      const restricted = createHarness({ principalOverride: principal });
      const res = (await restricted.requestJson("/api/automations/follow-ups", {
        method: "POST",
        body: {
          kind: "arm-thread-finish-follow-up",
          action: "same-thread",
          threadId: ORIGIN_THREAD,
          mode: "work",
          projectId: PROJECT,
          targetThreadId: TARGET_THREAD,
          targetMode: "code",
          targetProjectId: TARGET_PROJECT,
          condition: "turn-finished",
          taskPrompt: "Should be refused.",
        },
      })) as { readonly body: AutomationCommandResult };
      expect(res.body.kind).toBe("automation-command-failed");
    }

    // Full-access person-paired device is allowed.
    const fullPaired = createHarness({
      principalOverride: remotePrincipal({ admittedBy: "host-person" }),
    });
    const allowed = (await fullPaired.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: ORIGIN_THREAD,
        mode: "work",
        projectId: PROJECT,
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
        taskPrompt: "Paired owner phone wait.",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(allowed.body.kind).toBe("automation-created");
  });

  it("refuses a wait on a scheduled automation that runs in its own thread, and says which can have one", async () => {
    const h = createHarness();
    const wait = async (targetPolicy: "same-thread" | "new-thread") => {
      const created = (await h.requestJson("/api/automations/thread-routines", {
        method: "POST",
        body: {
          kind: "create-thread-routine",
          threadId: ORIGIN_THREAD,
          mode: "work",
          projectId: PROJECT,
          displayName: "Hourly check",
          taskPrompt: "Check the open work.",
          trigger: { kind: "interval", anchorAt: NOW, intervalMinutes: 60 },
          missedRunPolicy: "skip",
          targetPolicy,
        },
      })) as { readonly body: AutomationCommandResult };
      if (created.body.kind !== "automation-created") throw new Error("expected created");
      expect(created.body.automation.targetPolicy).toBe(targetPolicy);
      const { body } = (await h.requestJson("/api/automations/follow-ups", {
        method: "POST",
        body: {
          kind: "arm-routine-finish-wait",
          automationId: created.body.automation.id,
          expectedVersion: created.body.automation.version,
          targetThreadId: TARGET_THREAD,
          targetMode: "code",
          targetProjectId: TARGET_PROJECT,
          condition: "turn-finished",
        },
      })) as { readonly body: AutomationCommandResult };
      return body;
    };
    expect(await wait("same-thread")).toMatchObject({
      kind: "automation-command-failed",
      reason: "unsupported",
      message:
        "Only an automation that starts on a schedule, from files or from events, and in a new thread each time, can also wait for another thread.",
    });
    expect(await wait("new-thread")).toMatchObject({ kind: "automation-updated" });
  });

  it("refuses self-waits, child-run waits, and waits beyond the per-thread and per-host bounds", async () => {
    const targetFacts = new Map<string, ThreadFinishTargetFacts>([
      [
        ORIGIN_THREAD,
        presentTarget({ threadId: ORIGIN_THREAD, mode: "work", projectId: PROJECT, working: true }),
      ],
      [CHILD_THREAD, presentTarget({ threadId: CHILD_THREAD, working: true })],
      [TARGET_THREAD, presentTarget({ working: true })],
    ]);
    const h = createHarness({
      targetFacts,
      childThreads: new Map([[ORIGIN_THREAD, new Set([CHILD_THREAD])]]),
    });

    const selfWait = (await h.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: ORIGIN_THREAD,
        mode: "work",
        projectId: PROJECT,
        targetThreadId: ORIGIN_THREAD,
        targetMode: "work",
        targetProjectId: PROJECT,
        condition: "turn-finished",
        taskPrompt: "Wait on self.",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(selfWait.body.kind).toBe("automation-command-failed");

    const childWait = (await h.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: ORIGIN_THREAD,
        mode: "work",
        projectId: PROJECT,
        targetThreadId: CHILD_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
        taskPrompt: "Wait on child.",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(childWait.body.kind).toBe("automation-command-failed");

    // 8 waits on one thread succeed; the 9th is refused.
    for (let i = 0; i < MAX_AUTOMATION_FINISH_WAITS_PER_THREAD; i += 1) {
      const ok = (await h.requestJson("/api/automations/follow-ups", {
        method: "POST",
        body: {
          kind: "arm-thread-finish-follow-up",
          action: "same-thread",
          threadId: ORIGIN_THREAD,
          mode: "work",
          projectId: PROJECT,
          targetThreadId: TARGET_THREAD,
          targetMode: "code",
          targetProjectId: TARGET_PROJECT,
          condition: "turn-finished",
          taskPrompt: `Wait ${String(i + 1)}`,
        },
      })) as { readonly body: AutomationCommandResult };
      expect(ok.body.kind).toBe("automation-created");
    }
    const ninth = (await h.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: ORIGIN_THREAD,
        mode: "work",
        projectId: PROJECT,
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
        taskPrompt: "Wait 9",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(ninth.body.kind).toBe("automation-command-failed");

    // Across distinct origin threads, the host caps armed waits at 32.
    const hostCap = createHarness({ targetFacts });
    for (let i = 0; i < MAX_AUTOMATION_FINISH_WAITS_PER_HOST; i += 1) {
      const res = hostCap.commands.execute(
        decodeAutomationCommand({
          kind: "create-automation",
          automationId: decodeAutomationId(hostCap.uuid()),
          expectedVersion: 0,
          principal: { kind: "local-window", windowId: String(WINDOW_ID), capabilityGeneration: 0 },
          origin: { kind: "interactive" },
          definition: automationDefinitionDraftFixture({
            projectId: PROJECT as never,
            trigger: {
              kind: "thread-finished",
              targetThreadId: decodeAutomationThreadId(TARGET_THREAD),
              targetMode: "code",
              targetProjectId: TARGET_PROJECT as never,
              condition: "turn-finished",
              armedAt: NOW,
              expiresAt: "2026-12-05T12:00:00.000Z" as UtcTimestamp,
            },
            missedRunPolicy: "run-once",
          }),
        }),
        {
          originThreadId: decodeAutomationThreadId(
            `dd000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
          ),
        },
      );
      expect(res.kind).toBe("automation-created");
    }
    const thirtyThird = hostCap.commands.execute(
      decodeAutomationCommand({
        kind: "create-automation",
        automationId: decodeAutomationId(hostCap.uuid()),
        expectedVersion: 0,
        principal: { kind: "local-window", windowId: String(WINDOW_ID), capabilityGeneration: 0 },
        origin: { kind: "interactive" },
        definition: automationDefinitionDraftFixture({
          projectId: PROJECT as never,
          trigger: {
            kind: "thread-finished",
            targetThreadId: decodeAutomationThreadId(TARGET_THREAD),
            targetMode: "code",
            targetProjectId: TARGET_PROJECT as never,
            condition: "turn-finished",
            armedAt: NOW,
            expiresAt: "2026-12-05T12:00:00.000Z" as UtcTimestamp,
          },
          missedRunPolicy: "run-once",
        }),
      }),
      { originThreadId: decodeAutomationThreadId("dd000000-0000-4000-8000-000000000999") },
    );
    expect(thirtyThird.kind).toBe("automation-command-failed");
  });

  it("arms an agent's thread-finished wait with no card at Ask first when Strict is off, as the turn's window", async () => {
    const h = createHarness();
    const result = await h.tools(false, false).execute({
      name: "octant_propose_routine",
      inputJson: JSON.stringify({
        name: "Follow up after build",
        trigger: "thread-finished",
        action: "same-thread",
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
        prompt: "Inspect the test report.",
      }),
    });
    expect(result).toMatchObject({ result: { status: "created" } });
    const listed = await h.requestJson("/api/automations/proposals?reads=thread-finished");
    expect(decodeRoutineProposalList(listed.body).proposals).toEqual([]);
    expect(h.projection.listArmedFinishWaits()).toHaveLength(1);
  });

  it("refuses a workflow binding before asking for a finish wait or looking up its target", async () => {
    const h = createHarness();
    const bound = automationWorkflowDefinitionFixture();
    h.store.appendDefinitionCreated({ automation: bound });
    const target = {
      targetThreadId: TARGET_THREAD,
      targetMode: "code",
      targetProjectId: TARGET_PROJECT,
      condition: "turn-finished",
    };
    const proposal = h.tools().execute({
      name: "octant_propose_routine",
      inputJson: JSON.stringify({
        name: "Run the workflow",
        trigger: "thread-finished",
        action: "run-routine",
        targetRoutineId: bound.id,
        ...target,
      }),
    });
    const listed = await h.requestJson("/api/automations/proposals?reads=thread-finished");
    expect(decodeRoutineProposalList(listed.body).proposals).toEqual([]);
    expect(await proposal).toMatchObject({ isError: true });
    const lookup = vi.spyOn(h.targetFacts, "get");
    const result = await h.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-routine-finish-wait",
        automationId: bound.id,
        expectedVersion: 1,
        ...target,
      },
    });
    expect(result.body).toMatchObject({ kind: "automation-command-failed", reason: "blocked" });
    expect(lookup).not.toHaveBeenCalled();
  });

  it("keeps the card when an Ask first turn arms a routine whose runs take Full access, and arms nothing when declined", async () => {
    const h = createHarness();
    const existingId = decodeAutomationId(h.uuid());
    expect(
      h.commands.execute(
        decodeAutomationCommand({
          kind: "create-automation",
          automationId: existingId,
          expectedVersion: 0,
          principal: { kind: "local-window", windowId: String(WINDOW_ID), capabilityGeneration: 0 },
          origin: { kind: "interactive" },
          definition: automationDefinitionDraftFixture({
            projectId: PROJECT as never,
            trigger: { kind: "once", scheduledAt: "2026-12-01T09:00:00.000Z" as UtcTimestamp },
          }),
        }),
      ).kind,
    ).toBe("automation-created");
    const call = h
      .tools(false, false, String(WINDOW_ID), {
        readLevel: () => "ask-first",
        readRoutineRun: () => ({ projectId: PROJECT, levels: ["full-access"] }),
      })
      .execute({
        name: "octant_propose_routine",
        inputJson: JSON.stringify({
          name: "Run the release routine",
          trigger: "thread-finished",
          action: "run-routine",
          targetRoutineId: existingId,
          targetThreadId: TARGET_THREAD,
          targetMode: "code",
          targetProjectId: TARGET_PROJECT,
          condition: "turn-finished",
        }),
      });
    const listed = await h.requestJson("/api/automations/proposals?reads=thread-finished");
    const card = decodeRoutineProposalList(listed.body).proposals;
    expect(card).toHaveLength(1);
    await h.requestJson("/api/automations/proposals/decide", {
      method: "POST",
      body: { proposalId: card[0]?.proposalId, decision: "decline" },
    });
    expect(await call).toMatchObject({ result: { status: "declined" } });
    expect(h.projection.getFinishWait(existingId)).toBeUndefined();
  });

  it("keeps the card for a wait that would run an automation in another Project", async () => {
    const h = createHarness();
    const existingId = decodeAutomationId(h.uuid());
    h.commands.execute(
      decodeAutomationCommand({
        kind: "create-automation",
        automationId: existingId,
        expectedVersion: 0,
        principal: { kind: "local-window", windowId: String(WINDOW_ID), capabilityGeneration: 0 },
        origin: { kind: "interactive" },
        definition: automationDefinitionDraftFixture({
          projectId: PROJECT as never,
          trigger: { kind: "once", scheduledAt: "2026-12-01T09:00:00.000Z" as UtcTimestamp },
        }),
      }),
    );
    void h
      .tools(false, false, String(WINDOW_ID), {
        readLevel: () => "full-access",
        readRoutineRun: () => ({ projectId: TARGET_PROJECT, levels: ["ask-first"] }),
      })
      .execute({
        name: "octant_propose_routine",
        inputJson: JSON.stringify({
          name: "Run the release routine",
          trigger: "thread-finished",
          action: "run-routine",
          targetRoutineId: existingId,
          targetThreadId: TARGET_THREAD,
          targetMode: "code",
          targetProjectId: TARGET_PROJECT,
          condition: "turn-finished",
        }),
      });
    await vi.waitFor(async () => {
      const listed = await h.requestJson("/api/automations/proposals?reads=thread-finished");
      expect(decodeRoutineProposalList(listed.body).proposals).toHaveLength(1);
    });
    expect(h.projection.getFinishWait(existingId)).toBeUndefined();
  });

  it("arms a routine whose runs take the turn's own level or less with no card when Strict is off", async () => {
    const h = createHarness();
    const existingId = decodeAutomationId(h.uuid());
    h.commands.execute(
      decodeAutomationCommand({
        kind: "create-automation",
        automationId: existingId,
        expectedVersion: 0,
        principal: { kind: "local-window", windowId: String(WINDOW_ID), capabilityGeneration: 0 },
        origin: { kind: "interactive" },
        definition: automationDefinitionDraftFixture({
          projectId: PROJECT as never,
          trigger: { kind: "once", scheduledAt: "2026-12-01T09:00:00.000Z" as UtcTimestamp },
        }),
      }),
    );
    const result = await h
      .tools(false, false, String(WINDOW_ID), {
        readLevel: () => "auto-accept-edits",
        readRoutineRun: () => ({ projectId: PROJECT, levels: ["ask-first", "auto-accept-edits"] }),
      })
      .execute({
        name: "octant_propose_routine",
        inputJson: JSON.stringify({
          name: "Run the release routine",
          trigger: "thread-finished",
          action: "run-routine",
          targetRoutineId: existingId,
          targetThreadId: TARGET_THREAD,
          targetMode: "code",
          targetProjectId: TARGET_PROJECT,
          condition: "turn-finished",
        }),
      });
    expect(result).toMatchObject({ result: { status: "created" } });
    const listed = await h.requestJson("/api/automations/proposals?reads=thread-finished");
    expect(decodeRoutineProposalList(listed.body).proposals).toEqual([]);
    expect(h.projection.getFinishWait(existingId)?.state).toBe("armed");
  });

  it("keeps an Ask first turn's no-card follow-up at Ask first after its thread is raised, and a Full access turn's at Full access", async () => {
    const h = createHarness();
    const askFirst = await h
      .tools(false, false, String(WINDOW_ID), {
        readLevel: () => "ask-first",
      })
      .execute({
        name: "octant_propose_routine",
        inputJson: JSON.stringify({
          name: "Follow up after build",
          trigger: "thread-finished",
          action: "same-thread",
          targetThreadId: TARGET_THREAD,
          targetMode: "code",
          targetProjectId: TARGET_PROJECT,
          condition: "turn-finished",
          prompt: "Inspect the test report.",
        }),
      });
    expect(askFirst).toMatchObject({ result: { status: "created" } });
    const askFirstId = decodeAutomationId(
      (askFirst.result as { readonly routineId: string }).routineId,
    );
    const askFirstRoutine = h.projection.getDefinition(askFirstId);
    expect(askFirstRoutine?.runLevel).toBe("ask-first");
    // The thread is raised to Full access after the wait was armed: its runs
    // keep the level of the turn that set it up.
    expect(
      askFirstRoutine === undefined
        ? undefined
        : readRoutineRunLevels(askFirstRoutine, { readThreadLevel: () => "full-access" }),
    ).toEqual(["ask-first"]);

    const fullAccess = await h.tools(true, false).execute({
      name: "octant_propose_routine",
      inputJson: JSON.stringify({
        name: "Start a release thread",
        trigger: "thread-finished",
        action: "new-thread",
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "done",
        prompt: "Draft the release notes.",
      }),
    });
    expect(fullAccess).toMatchObject({ result: { status: "created" } });
    const fullAccessId = decodeAutomationId(
      (fullAccess.result as { readonly routineId: string }).routineId,
    );
    expect(h.projection.getDefinition(fullAccessId)?.runLevel).toBe("full-access");
  });

  it("keeps the card below Full access for a turn from a paired device, even when Strict is off", async () => {
    const h = createHarness();
    const call = h.tools(false, false, "ee000000-0000-4000-8000-000000000001").execute({
      name: "octant_propose_routine",
      inputJson: JSON.stringify({
        name: "Follow up after build",
        trigger: "thread-finished",
        action: "same-thread",
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
        prompt: "Inspect the test report.",
      }),
    });
    const settled = await Promise.race([
      call.then(() => "settled" as const),
      new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 50)),
    ]);
    if (settled === "settled") {
      expect(await call).not.toMatchObject({ result: { status: "created" } });
    }
    expect(h.projection.listArmedFinishWaits()).toHaveLength(0);
  });

  it("keeps the card below Full access for a window's turn a paired device answered, even when Strict is off, and arms with no card in the next turn", async () => {
    const h = createHarness();
    const propose = () =>
      h.tools(false, false).execute({
        name: "octant_propose_routine",
        inputJson: JSON.stringify({
          name: "Follow up after build",
          trigger: "thread-finished",
          action: "same-thread",
          targetThreadId: TARGET_THREAD,
          targetMode: "code",
          targetProjectId: TARGET_PROJECT,
          condition: "turn-finished",
          prompt: "Inspect the test report.",
        }),
      });
    h.answerFromPairedDevice();
    const call = propose();
    const settled = await Promise.race([
      call.then(() => "settled" as const),
      new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 50)),
    ]);
    if (settled === "settled") {
      expect(await call).not.toMatchObject({ result: { status: "created" } });
    }
    expect(h.projection.listArmedFinishWaits()).toHaveLength(0);
    const listed = await h.requestJson("/api/automations/proposals?reads=thread-finished");
    expect(decodeRoutineProposalList(listed.body).proposals).toHaveLength(1);

    h.startNextTurn();
    expect(await propose()).toMatchObject({ result: { status: "created" } });
    expect(h.projection.listArmedFinishWaits()).toHaveLength(1);
  });

  const followUp = (action: object = { action: "same-thread", prompt: "Inspect the report." }) => ({
    name: "octant_propose_routine",
    inputJson: JSON.stringify({
      name: "Follow up after build",
      trigger: "thread-finished",
      targetThreadId: TARGET_THREAD,
      targetMode: "code",
      targetProjectId: TARGET_PROJECT,
      condition: "turn-finished",
      ...action,
    }),
  });

  it("arms with no card at Full access for a turn the person sent from a device paired at Full access, as that device", async () => {
    const h = createHarness();
    const result = await h.tools(true, false, FULL_DEVICE).execute(followUp());
    expect(result).toMatchObject({ result: { status: "created" } });
    const [armed] = h.projection.listArmedFinishWaits();
    expect(armed?.wait.armedBy).toMatchObject({ kind: "remote-device", deviceId: FULL_DEVICE });
    const listed = await h.requestJson("/api/automations/proposals?reads=thread-finished");
    expect(decodeRoutineProposalList(listed.body).proposals).toEqual([]);
  });

  it("arms with no card at Full access for a window's turn the person answered or steered from their phone", async () => {
    const h = createHarness();
    h.answerFromPairedDevice("host-person");
    h.steerFromPairedDevice();
    expect(await h.tools(true, false).execute(followUp())).toMatchObject({
      result: { status: "created" },
    });
    expect(h.projection.listArmedFinishWaits()).toHaveLength(1);
  });

  it.each([
    ["the thread runs below Full access", { fullAccess: false }],
    ["the device is paired below Full access", { scope: "ee000000-0000-4000-8000-000000000001" }],
    ["Strict is on", { strict: true }],
    ["someone else answered in the turn", { answered: true }],
    ["the routine it runs is in another Project", { otherProject: true }],
  ] as ReadonlyArray<
    readonly [
      string,
      {
        readonly fullAccess?: boolean;
        readonly scope?: string;
        readonly strict?: boolean;
        readonly answered?: boolean;
        readonly otherProject?: boolean;
      },
    ]
  >)("keeps a device's wait on the card when %s", async (_case, change) => {
    const h = createHarness();
    if (change.answered === true) h.answerFromPairedDevice();
    const routineId = h.uuid();
    void h
      .tools(change.fullAccess ?? true, change.strict ?? false, change.scope ?? FULL_DEVICE, {
        readLevel: () => "full-access",
        readRoutineRun: () => ({ projectId: TARGET_PROJECT, levels: ["ask-first"] }),
      })
      .execute(
        change.otherProject === true
          ? followUp({ action: "run-routine", targetRoutineId: routineId })
          : followUp(),
      );
    await vi.waitFor(() =>
      expect(h.proposals.list(decodeWindowId(change.scope ?? FULL_DEVICE))).toHaveLength(1),
    );
    expect(h.projection.listArmedFinishWaits()).toHaveLength(0);
  });

  it("holds agent-proposed thread-finished waits on the person's card under Strict even at Full access and arms only on confirm", async () => {
    const h = createHarness();
    const agentTools = h.tools(true);
    const pendingCall = agentTools.execute({
      name: "octant_propose_routine",
      inputJson: JSON.stringify({
        name: "Follow up after build",
        trigger: "thread-finished",
        action: "same-thread",
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
        prompt: "Inspect the test report.",
        requestedByPerson: true,
      }),
    });

    // Older clients without ?reads=thread-finished do not see the finish-wait proposal.
    const hidden = await h.requestJson("/api/automations/proposals");
    expect(decodeRoutineProposalList(hidden.body).proposals).toEqual([]);

    // Newer clients passing ?reads=thread-finished see the proposal waiting on the card.
    const listed = await h.requestJson("/api/automations/proposals?reads=thread-finished");
    const proposals = decodeRoutineProposalList(listed.body).proposals;
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      kind: "routine-finish-wait-proposal",
      targetThreadId: TARGET_THREAD,
      condition: "turn-finished",
    });
    expect(h.projection.listArmedFinishWaits()).toHaveLength(0);

    // Confirming arms the wait and resolves the tool call.
    const decision = await h.requestJson("/api/automations/proposals/decide", {
      method: "POST",
      body: { proposalId: proposals[0]?.proposalId, decision: "confirm" },
    });
    expect(decodeRoutineProposalDecisionResult(decision.body).kind).toBe(
      "routine-proposal-confirmed",
    );
    const toolResult = await pendingCall;
    expect(toolResult.isError).toBeFalsy();
    expect(h.projection.listArmedFinishWaits()).toHaveLength(1);
  });

  it("wakes a Done wait on the committed thread snapshot, before the next poll", async () => {
    const h = createHarness();
    const armed = await h.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: ORIGIN_THREAD,
        mode: "work",
        projectId: PROJECT,
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "done",
        taskPrompt: "Check the completed build.",
      },
    });
    expect(armed.status).toBe(200);
    const doneAt = "2026-11-28T12:06:00.000Z" as UtcTimestamp;
    h.setClock(doneAt);
    h.targetFacts.set(TARGET_THREAD, presentTarget({ done: true, doneAt }));
    const snapshot = (id: string) => ({
      eventName: "thread.updated@1",
      aggregateId: id,
      payload: { kind: "thread-updated", thread: { id } },
    });
    h.watcher.onCommittedAppend({ events: [snapshot(CHILD_THREAD)] });
    await h.flushDispatches();
    expect(h.dispatched).toHaveLength(0);
    h.watcher.onCommittedAppend({ events: [snapshot(TARGET_THREAD)] });
    h.watcher.onCommittedAppend({ events: [snapshot(TARGET_THREAD)] });
    await h.flushDispatches();
    expect(h.dispatched).toHaveLength(1);
  });

  it("fires once on completion, survives duplicate facts and replay, and leaks no target title or reply", async () => {
    const h = createHarness();
    const armed = (await h.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: ORIGIN_THREAD,
        mode: "work",
        projectId: PROJECT,
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
        taskPrompt: "Continue the review.",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(armed.body.kind).toBe("automation-created");
    if (armed.body.kind !== "automation-created") return;
    const automationId = armed.body.automation.id;

    // Still working, open request, pending decision, queued message, or pre-arming baseline turns never fire.
    const nonFiringStates: ReadonlyArray<ThreadFinishTargetFacts> = [
      presentTarget({ working: true }),
      presentTarget({
        hasOpenRequest: true,
        latestCompletedTurn: {
          turnId: "turn-1",
          completedAt: "2026-11-28T12:05:00.000Z" as UtcTimestamp,
        },
      }),
      presentTarget({
        hasPendingDecision: true,
        latestCompletedTurn: {
          turnId: "turn-1",
          completedAt: "2026-11-28T12:05:00.000Z" as UtcTimestamp,
        },
      }),
      presentTarget({
        hasQueuedMessage: true,
        latestCompletedTurn: {
          turnId: "turn-1",
          completedAt: "2026-11-28T12:05:00.000Z" as UtcTimestamp,
        },
      }),
      presentTarget({
        latestCompletedTurn: {
          turnId: "turn-0",
          completedAt: "2026-11-28T11:55:00.000Z" as UtcTimestamp,
        },
      }),
    ];
    for (const facts of nonFiringStates) {
      h.targetFacts.set(TARGET_THREAD, facts);
      const summary = h.watcher.reconcile();
      expect(summary.firedRunIds).toEqual([]);
    }
    await h.flushDispatches();
    expect(h.dispatched).toHaveLength(0);

    // Target completes a post-arming turn cleanly -> fires once.
    h.setClock("2026-11-28T12:06:00.000Z");
    h.targetFacts.set(
      TARGET_THREAD,
      presentTarget({
        latestCompletedTurn: {
          turnId: "turn-post-arm",
          completedAt: "2026-11-28T12:06:00.000Z" as UtcTimestamp,
        },
      }),
    );
    const fired = h.watcher.reconcile();
    await h.flushDispatches();
    expect(fired.firedRunIds).toHaveLength(1);
    expect(h.dispatched).toHaveLength(1);
    expect(h.dispatched[0]?.prompt).toContain(TARGET_THREAD);
    expect(h.dispatched[0]?.prompt).toContain("Continue the review.");
    expect(h.dispatched[0]?.prompt).not.toContain("Secret title");

    // Re-running reconcile and replaying into a fresh projection never fires a second run.
    const secondPass = h.watcher.reconcile();
    expect(secondPass.firedRunIds).toEqual([]);
    const replayed = new AutomationProjection();
    hydrateAutomationProjection({ store: h.store, projection: replayed });
    expect(replayed.getFinishWait(automationId)?.state).toBe("fired");
    expect(replayed.listRuns({ automationId, limit: 10 }).runs).toHaveLength(1);
  });

  it("handles missed waits with Run now, expiry, unavailable targets, revoked arming devices, coordinator wake bounds, and older-client filtering", async () => {
    // 1. Late finish transitions to missed; does not auto-fire; Run now runs once.
    const h = createHarness();
    const armed = (await h.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: ORIGIN_THREAD,
        mode: "work",
        projectId: PROJECT,
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
        taskPrompt: "Late check.",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(armed.body.kind).toBe("automation-created");
    if (armed.body.kind !== "automation-created") return;
    const automationId = armed.body.automation.id;

    // Older clients without ?reads=thread-finished do not see this routine.
    const oldList = (await h.requestJson("/api/automations/list?mode=all")) as {
      readonly body: { readonly items: ReadonlyArray<unknown> };
    };
    expect(oldList.body.items).toHaveLength(0);
    const newList = (await h.requestJson(
      "/api/automations/list?mode=all&reads=thread-finished",
    )) as {
      readonly body: {
        readonly items: ReadonlyArray<{ readonly finishWait?: AutomationFinishWaitRecord }>;
      };
    };
    expect(newList.body.items).toHaveLength(1);
    expect(newList.body.items[0]?.finishWait?.state).toBe("armed");

    // Finish occurred 25 hours before host noticed it -> missed, no auto-dispatch.
    h.setClock("2026-11-30T14:00:00.000Z");
    h.targetFacts.set(
      TARGET_THREAD,
      presentTarget({
        latestCompletedTurn: {
          turnId: "turn-late",
          completedAt: "2026-11-29T12:00:00.000Z" as UtcTimestamp,
        },
      }),
    );
    const missed = h.watcher.reconcile();
    await h.flushDispatches();
    expect(missed.missedAutomationIds).toEqual([automationId]);
    expect(h.dispatched).toHaveLength(0);
    const wait = h.projection.getFinishWait(automationId);
    expect(wait?.state).toBe("missed");

    // Person chooses Run now on the missed wait -> dispatches once.
    const runMissed = h.commands.execute(
      decodeAutomationCommand({
        kind: "run-missed-finish-wait",
        automationId,
        expectedVersion: h.projection.getDefinition(automationId)!.version,
        waitId: wait!.waitId,
        runNowRequestId: decodeAutomationRunNowRequestId(h.uuid()),
        principal: { kind: "local-window", windowId: String(WINDOW_ID), capabilityGeneration: 0 },
        origin: { kind: "interactive" },
      }),
    );
    expect(runMissed.kind).toBe("automation-run-accepted");
    if (runMissed.kind === "automation-run-accepted") {
      await h.dispatchService.dispatchNow(automationId, runMissed.run.id);
      expect(h.dispatched).toHaveLength(1);
    }
    for (const [choice, message] of [
      [
        {
          kind: "run-missed-finish-wait",
          runNowRequestId: decodeAutomationRunNowRequestId(h.uuid()),
        },
        "Only a missed wait can be run now.",
      ],
      [{ kind: "cancel-finish-wait" }, "That wait is already over."],
    ] as const) {
      const late = h.commands.execute(
        decodeAutomationCommand({
          ...choice,
          automationId,
          expectedVersion: h.projection.getDefinition(automationId)!.version,
          waitId: wait!.waitId,
          principal: { kind: "local-window", windowId: String(WINDOW_ID), capabilityGeneration: 0 },
          origin: { kind: "interactive" },
        }),
      );
      expect(late).toMatchObject({ kind: "automation-command-failed", message });
    }

    // 2. Expired wait transitions to expired after 7 days and never fires.
    const hExpired = createHarness();
    const expRes = (await hExpired.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: ORIGIN_THREAD,
        mode: "work",
        projectId: PROJECT,
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
        taskPrompt: "Expires in 7 days.",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(expRes.body.kind).toBe("automation-created");
    hExpired.setClock("2026-12-06T12:00:00.000Z");
    const expiredSummary = hExpired.watcher.reconcile();
    await hExpired.flushDispatches();
    expect(expiredSummary.expiredAutomationIds).toHaveLength(1);
    expect(hExpired.dispatched).toHaveLength(0);

    // 3. Missing/archived target transitions to unavailable and never fires.
    const hMissing = createHarness();
    await hMissing.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: ORIGIN_THREAD,
        mode: "work",
        projectId: PROJECT,
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
        taskPrompt: "Missing target.",
      },
    });
    hMissing.targetFacts.set(TARGET_THREAD, { kind: "unavailable", reason: "archived" });
    const missingSummary = hMissing.watcher.reconcile();
    await hMissing.flushDispatches();
    expect(missingSummary.unavailableAutomationIds).toHaveLength(1);
    expect(hMissing.dispatched).toHaveLength(0);

    // 4. Revoked arming paired device fails authority revalidation and does not dispatch.
    let deviceStillValid = true;
    const hRevoked = createHarness({
      principalOverride: remotePrincipal({ admittedBy: "host-person" }),
      authorAuthorized: () => deviceStillValid,
    });
    const revRes = (await hRevoked.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: ORIGIN_THREAD,
        mode: "work",
        projectId: PROJECT,
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
        taskPrompt: "Paired wait.",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(revRes.body.kind).toBe("automation-created");
    deviceStillValid = false;
    hRevoked.setClock("2026-11-28T12:10:00.000Z");
    hRevoked.targetFacts.set(
      TARGET_THREAD,
      presentTarget({
        latestCompletedTurn: {
          turnId: "turn-after-revoke",
          completedAt: "2026-11-28T12:10:00.000Z" as UtcTimestamp,
        },
      }),
    );
    hRevoked.watcher.reconcile();
    await hRevoked.flushDispatches();
    expect(hRevoked.dispatched).toHaveLength(0);
    if (revRes.body.kind === "automation-created") {
      const runs = hRevoked.projection.listRuns({
        automationId: revRes.body.automation.id,
        limit: 10,
      }).runs;
      expect(runs[0]?.lifecycle).toBe("failed");
      expect(runs[0]?.failure?.reason).toBe("authority-mismatch");
    }

    // 5. Coordinator wake bound blocks same-thread dispatch when the hourly wake bound is hit.
    const hCoord = createHarness({ coordinatorLimit: 0 });
    const coordRes = (await hCoord.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: ORIGIN_THREAD,
        mode: "work",
        projectId: PROJECT,
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
        taskPrompt: "Wake coordinator.",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(coordRes.body.kind).toBe("automation-created");
    hCoord.setClock("2026-11-28T12:10:00.000Z");
    hCoord.targetFacts.set(
      TARGET_THREAD,
      presentTarget({
        latestCompletedTurn: {
          turnId: "turn-coord",
          completedAt: "2026-11-28T12:10:00.000Z" as UtcTimestamp,
        },
      }),
    );
    hCoord.watcher.reconcile();
    await hCoord.flushDispatches();
    expect(hCoord.dispatched).toHaveLength(0);
  });

  it("revalidates the arming device on attached waits, runs one at its captured auto-accept-edits Work authority, and hides attached finish-wait runs from legacy detail/history responses", async () => {
    let deviceStillValid = true;
    const h = createHarness({
      principalOverride: remotePrincipal({ admittedBy: "host-person" }),
      authorAuthorized: () => deviceStillValid,
    });

    // Locally-authored scheduled routine, wait attached by a paired device.
    const routineId = decodeAutomationId(h.uuid());
    const created = h.commands.execute(
      decodeAutomationCommand({
        kind: "create-automation",
        automationId: routineId,
        expectedVersion: 0,
        principal: { kind: "local-window", windowId: String(WINDOW_ID), capabilityGeneration: 0 },
        origin: { kind: "interactive" },
        definition: automationDefinitionDraftFixture({
          projectId: PROJECT as never,
          trigger: { kind: "once", scheduledAt: "2026-12-01T09:00:00.000Z" as UtcTimestamp },
        }),
      }),
    );
    expect(created.kind).toBe("automation-created");

    const attached = (await h.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-routine-finish-wait",
        automationId: routineId,
        expectedVersion: 1,
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
      },
    })) as { readonly status: number; readonly body: AutomationCommandResult };
    expect(attached.status).toBe(200);
    expect(attached.body.kind).toBe("automation-updated");

    // Revoking the arming paired device must block the attached wait even though
    // the routine itself was originally saved by a local window.
    deviceStillValid = false;
    h.setClock("2026-11-28T12:15:00.000Z");
    h.targetFacts.set(
      TARGET_THREAD,
      presentTarget({
        latestCompletedTurn: {
          turnId: "turn-attached-revoked",
          completedAt: "2026-11-28T12:15:00.000Z" as UtcTimestamp,
        },
      }),
    );
    h.watcher.reconcile();
    await h.flushDispatches();
    expect(h.dispatched).toHaveLength(0);
    const allRuns = h.projection.listRuns({ automationId: routineId, limit: 10 }).runs;
    expect(allRuns).toHaveLength(1);
    expect(allRuns[0]?.lifecycle).toBe("failed");
    expect(allRuns[0]?.failure?.reason).toBe("authority-mismatch");

    // Legacy detail & history requests omit ?reads=thread-finished and must not
    // receive thread-finished occurrence runs that older decoders cannot parse.
    const oldDetail = (await h.requestJson(
      `/api/automations/get?automationId=${String(routineId)}`,
    )) as { readonly body: { readonly runs: ReadonlyArray<unknown> } };
    expect(oldDetail.body.runs).toHaveLength(0);
    const oldHistory = (await h.requestJson(
      `/api/automations/history?automationId=${String(routineId)}`,
    )) as { readonly body: { readonly runs: ReadonlyArray<unknown> } };
    expect(oldHistory.body.runs).toHaveLength(0);

    const newDetail = (await h.requestJson(
      `/api/automations/get?automationId=${String(routineId)}&reads=thread-finished`,
    )) as { readonly body: { readonly runs: ReadonlyArray<unknown> } };
    expect(newDetail.body.runs).toHaveLength(1);
    const newHistory = (await h.requestJson(
      `/api/automations/history?automationId=${String(routineId)}&reads=thread-finished`,
    )) as { readonly body: { readonly runs: ReadonlyArray<unknown> } };
    expect(newHistory.body.runs).toHaveLength(1);

    // A Work routine whose captured authority is auto-accept-edits runs at
    // the level it was given when the thread it waits on finishes.
    const hAutoAccept = createHarness();
    const autoAcceptId = decodeAutomationId(hAutoAccept.uuid());
    const baseDraft = automationDefinitionDraftFixture({
      projectId: PROJECT as never,
      trigger: { kind: "once", scheduledAt: "2026-12-01T09:00:00.000Z" as UtcTimestamp },
    });
    const autoAcceptCreated = hAutoAccept.commands.execute(
      decodeAutomationCommand({
        kind: "create-automation",
        automationId: autoAcceptId,
        expectedVersion: 0,
        principal: { kind: "local-window", windowId: String(WINDOW_ID), capabilityGeneration: 0 },
        origin: { kind: "interactive" },
        definition: {
          ...baseDraft,
          executionProfile: {
            ...baseDraft.executionProfile,
            executionPolicy: "auto-accept-edits",
          },
          authorityProfile: {
            ...baseDraft.authorityProfile,
            requested: {
              ...baseDraft.authorityProfile.requested,
              executionPolicy: "auto-accept-edits",
            },
            effective: {
              ...baseDraft.authorityProfile.effective,
              executionPolicy: "auto-accept-edits",
            },
          },
        },
      }),
    );
    expect(autoAcceptCreated.kind).toBe("automation-created");
    const autoAcceptAttached = (await hAutoAccept.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-routine-finish-wait",
        automationId: autoAcceptId,
        expectedVersion: 1,
        targetThreadId: TARGET_THREAD,
        targetMode: "code",
        targetProjectId: TARGET_PROJECT,
        condition: "turn-finished",
      },
    })) as { readonly status: number; readonly body: AutomationCommandResult };
    expect(autoAcceptAttached.status).toBe(200);
    hAutoAccept.setClock("2026-11-28T12:15:00.000Z");
    hAutoAccept.targetFacts.set(
      TARGET_THREAD,
      presentTarget({
        latestCompletedTurn: {
          turnId: "turn-auto-accept",
          completedAt: "2026-11-28T12:15:00.000Z" as UtcTimestamp,
        },
      }),
    );
    hAutoAccept.watcher.reconcile();
    await hAutoAccept.flushDispatches();
    const autoRuns = hAutoAccept.projection.listRuns({
      automationId: autoAcceptId,
      limit: 10,
    }).runs;
    // Its level no longer refuses it; this harness's provider facts do.
    expect(autoRuns[0]?.failure?.reason).not.toBe("full-access-ineligible");
  });

  it("enforces host-person authority and baseline stripping on create-automation and holds thread-finished triggers immutable on update-automation", async () => {
    const h = createHarness({
      targetFacts: new Map<string, ThreadFinishTargetFacts>([
        [
          TARGET_THREAD,
          presentTarget({
            working: true,
            latestCompletedTurn: {
              turnId: "host-verified-turn-1",
              completedAt: "2026-11-28T11:50:00.000Z" as UtcTimestamp,
            },
          }),
        ],
      ]),
    });

    const threadFinishedTrigger = {
      kind: "thread-finished" as const,
      targetThreadId: decodeAutomationThreadId(TARGET_THREAD),
      targetMode: "code" as const,
      targetProjectId: TARGET_PROJECT as never,
      condition: "turn-finished" as const,
      armedAt: NOW as UtcTimestamp,
      expiresAt: "2026-11-29T12:00:00.000Z" as UtcTimestamp,
      baselineTurnId: "spoofed-client-baseline" as never,
      baselineDone: true,
    };

    // 1. Direct create-automation with a local thread-finished trigger strips
    // client-supplied baseline fields and writes the host-verified baseline.
    const directId = decodeAutomationId(h.uuid());
    const directCreate = (await h.requestJson("/api/automations/commands", {
      method: "POST",
      body: {
        kind: "create-automation",
        automationId: directId,
        expectedVersion: 0,
        definition: automationDefinitionDraftFixture({
          projectId: PROJECT as never,
          trigger: threadFinishedTrigger,
        }),
      },
    })) as { readonly status: number; readonly body: AutomationCommandResult };
    expect(directCreate.status).toBe(200);
    expect(directCreate.body.kind).toBe("automation-created");
    if (directCreate.body.kind !== "automation-created") return;
    expect(directCreate.body.automation.trigger).toMatchObject({
      kind: "thread-finished",
      baselineTurnId: "host-verified-turn-1",
    });
    expect(
      directCreate.body.automation.trigger.kind === "thread-finished"
        ? directCreate.body.automation.trigger.baselineDone
        : true,
    ).toBeUndefined();

    // 2. Updating a thread-finished routine to alter its trigger or remove it is refused.
    const saved = directCreate.body.automation;
    const baseUpdateDraft = automationDefinitionDraftFixture({
      projectId: PROJECT as never,
      trigger: saved.trigger,
    });
    const mutateTarget = (await h.requestJson("/api/automations/commands", {
      method: "POST",
      body: {
        kind: "update-automation",
        automationId: saved.id,
        expectedVersion: saved.version,
        definition: {
          ...baseUpdateDraft,
          trigger: {
            ...saved.trigger,
            condition: "done",
          },
        },
      },
    })) as { readonly body: AutomationCommandResult };
    expect(mutateTarget.body).toMatchObject({
      kind: "automation-command-failed",
      reason: "invalid",
    });

    const removeTrigger = (await h.requestJson("/api/automations/commands", {
      method: "POST",
      body: {
        kind: "update-automation",
        automationId: saved.id,
        expectedVersion: saved.version,
        definition: automationDefinitionDraftFixture({
          projectId: PROJECT as never,
          trigger: { kind: "once", scheduledAt: "2026-12-01T09:00:00.000Z" as UtcTimestamp },
        }),
      },
    })) as { readonly body: AutomationCommandResult };
    expect(removeTrigger.body).toMatchObject({
      kind: "automation-command-failed",
      reason: "invalid",
    });

    // 3. Updating a benign field (title) while keeping the exact trigger succeeds for host person.
    const renameResult = (await h.requestJson("/api/automations/commands", {
      method: "POST",
      body: {
        kind: "update-automation",
        automationId: saved.id,
        expectedVersion: saved.version,
        definition: {
          ...baseUpdateDraft,
          displayName: "Renamed follow-up",
        },
      },
    })) as { readonly body: AutomationCommandResult };
    expect(renameResult.body.kind).toBe("automation-updated");

    // 4. Turning an existing scheduled routine into a thread-finished routine is refused.
    const scheduledId = decodeAutomationId(h.uuid());
    const createdScheduled = (await h.requestJson("/api/automations/commands", {
      method: "POST",
      body: {
        kind: "create-automation",
        automationId: scheduledId,
        expectedVersion: 0,
        definition: automationDefinitionDraftFixture({
          projectId: PROJECT as never,
          trigger: { kind: "once", scheduledAt: "2026-12-01T09:00:00.000Z" as UtcTimestamp },
        }),
      },
    })) as { readonly body: AutomationCommandResult };
    expect(createdScheduled.body.kind).toBe("automation-created");
    const addTrigger = (await h.requestJson("/api/automations/commands", {
      method: "POST",
      body: {
        kind: "update-automation",
        automationId: scheduledId,
        expectedVersion: 1,
        definition: automationDefinitionDraftFixture({
          projectId: PROJECT as never,
          trigger: threadFinishedTrigger,
        }),
      },
    })) as { readonly body: AutomationCommandResult };
    expect(addTrigger.body).toMatchObject({
      kind: "automation-command-failed",
      reason: "invalid",
    });

    // 5. An unproved remote principal cannot create or update a thread-finished routine.
    const hubHarness = createHarness({
      principalOverride: remotePrincipal({ admittedBy: "hub-roster" }),
    });
    const hubCreate = (await hubHarness.requestJson("/api/automations/commands", {
      method: "POST",
      body: {
        kind: "create-automation",
        automationId: decodeAutomationId(hubHarness.uuid()),
        expectedVersion: 0,
        definition: automationDefinitionDraftFixture({
          projectId: PROJECT as never,
          trigger: threadFinishedTrigger,
        }),
      },
    })) as { readonly body: AutomationCommandResult };
    expect(hubCreate.body).toMatchObject({
      kind: "automation-command-failed",
      reason: "unauthorized",
    });

    const hubScheduledId = decodeAutomationId(hubHarness.uuid());
    expect(
      hubHarness.commands.execute(
        decodeAutomationCommand({
          kind: "create-automation",
          automationId: hubScheduledId,
          expectedVersion: 0,
          principal: { kind: "local-window", windowId: String(WINDOW_ID), capabilityGeneration: 0 },
          origin: { kind: "interactive" },
          definition: automationDefinitionDraftFixture({
            projectId: PROJECT as never,
            trigger: { kind: "once", scheduledAt: "2026-12-01T09:00:00.000Z" as UtcTimestamp },
          }),
        }),
      ).kind,
    ).toBe("automation-created");
    const hubUpdateAdd = (await hubHarness.requestJson("/api/automations/commands", {
      method: "POST",
      body: {
        kind: "update-automation",
        automationId: hubScheduledId,
        expectedVersion: 1,
        definition: automationDefinitionDraftFixture({
          projectId: PROJECT as never,
          trigger: threadFinishedTrigger,
        }),
      },
    })) as { readonly body: AutomationCommandResult };
    expect(hubUpdateAdd.body).toMatchObject({
      kind: "automation-command-failed",
      reason: "unauthorized",
    });

    const {
      baselineTurnId: _dropId,
      baselineDone: _dropDone,
      ...cleanThreadFinishedTrigger
    } = threadFinishedTrigger;
    const hubThreadFinishedId = decodeAutomationId(hubHarness.uuid());
    const hubThreadFinishedCreated = hubHarness.commands.execute(
      decodeAutomationCommand({
        kind: "create-automation",
        automationId: hubThreadFinishedId,
        expectedVersion: 0,
        principal: { kind: "local-window", windowId: String(WINDOW_ID), capabilityGeneration: 0 },
        origin: { kind: "interactive" },
        definition: automationDefinitionDraftFixture({
          projectId: PROJECT as never,
          trigger: cleanThreadFinishedTrigger,
        }),
      }),
    );
    expect(hubThreadFinishedCreated.kind).toBe("automation-created");
    const hubUpdateExisting = (await hubHarness.requestJson("/api/automations/commands", {
      method: "POST",
      body: {
        kind: "update-automation",
        automationId: hubThreadFinishedId,
        expectedVersion: 1,
        definition: automationDefinitionDraftFixture({
          projectId: PROJECT as never,
          displayName: "Hub rename attempt",
          trigger: cleanThreadFinishedTrigger,
        }),
      },
    })) as { readonly body: AutomationCommandResult };
    expect(hubUpdateExisting.body).toMatchObject({
      kind: "automation-command-failed",
      reason: "unauthorized",
    });
  });

  it("lets only the host's own person move a thread-finished routine", async () => {
    const h = createHarness({
      targetFacts: new Map<string, ThreadFinishTargetFacts>([
        [TARGET_THREAD, presentTarget({ working: true })],
      ]),
    });
    const trigger = {
      kind: "thread-finished" as const,
      targetThreadId: decodeAutomationThreadId(TARGET_THREAD),
      targetMode: "code" as const,
      targetProjectId: TARGET_PROJECT as never,
      condition: "turn-finished" as const,
      armedAt: NOW as UtcTimestamp,
      expiresAt: "2026-11-29T12:00:00.000Z" as UtcTimestamp,
    };
    const created = (await h.requestJson("/api/automations/commands", {
      method: "POST",
      body: {
        kind: "create-automation",
        automationId: decodeAutomationId(h.uuid()),
        expectedVersion: 0,
        definition: automationDefinitionDraftFixture({ projectId: PROJECT as never, trigger }),
      },
    })) as { readonly body: AutomationCommandResult };
    if (created.body.kind !== "automation-created") throw new Error("expected the routine");
    const saved = created.body.automation;
    expect(saved.targetPolicy).toBe("new-thread");
    // The host checked the thread; only who moves it is in question here.
    const moveIn = (principal: ClientPrincipal) =>
      h.commands.execute(
        {
          kind: "update-automation",
          automationId: saved.id,
          expectedVersion: saved.version,
          principal,
          origin: { kind: "interactive" },
          targetThreadId: ORIGIN_THREAD,
          definition: automationDefinitionDraftFixture({
            projectId: PROJECT as never,
            trigger: saved.trigger,
            targetPolicy: "same-thread",
          }),
        } as never,
        undefined,
        undefined,
        undefined,
        undefined,
        { threadId: decodeAutomationThreadId(ORIGIN_THREAD) },
      );
    expect(moveIn(remotePrincipal({ admittedBy: "hub-roster" }))).toMatchObject({
      kind: "automation-command-failed",
      reason: "unauthorized",
    });
    expect(
      moveIn({
        kind: "local-window",
        windowId: String(WINDOW_ID),
        capabilityGeneration: 0,
      } as never),
    ).toMatchObject({
      kind: "automation-updated",
      automation: { targetPolicy: "same-thread", originThreadId: ORIGIN_THREAD },
    });
  });

  it("reserves local finish-wait picker slots and preserves peer mode and hasCompletedTurn accuracy", async () => {
    const makeCandidate = (index: number, memberId?: string) => ({
      threadId: `thread-${index}`,
      mode: "code" as const,
      projectId: PROJECT as never,
      projectName: "Project",
      title: `Thread ${index}`,
      status: "working" as const,
      alreadyTurnFinished: false,
      alreadyDone: false,
      hostId: (memberId ?? String(LOCAL_HOST_ID)) as never,
      ...(memberId === undefined ? {} : { memberId: memberId as never, memberName: "Peer" }),
    });
    const local = Array.from({ length: 120 }, (_, i) => makeCandidate(i));
    const remote = Array.from({ length: 250 }, (_, i) => makeCandidate(i, "member-peer"));
    const merged = mergeFinishWaitTargetCandidates(local, remote);
    expect(merged).toHaveLength(200);
    expect(merged.filter((item) => item.memberId === undefined)).toHaveLength(100);
    expect(merged.filter((item) => item.memberId !== undefined)).toHaveLength(100);

    // When remote has fewer than 100 targets, local fills the remaining capacity up to 200.
    const mergedSmallRemote = mergeFinishWaitTargetCandidates(local, remote.slice(0, 20));
    expect(mergedSmallRemote).toHaveLength(140);
    expect(mergedSmallRemote.filter((item) => item.memberId === undefined)).toHaveLength(120);
    expect(mergedSmallRemote.filter((item) => item.memberId !== undefined)).toHaveLength(20);

    // Plain-folder (non-Git) checkout thread keeps mode="code", and brand-new idle
    // thread with hasCompletedTurn=false is not falsely marked alreadyTurnFinished.
    const memberId = "d0000000-0000-4000-8000-000000000009";
    const listed = await listRemoteFinishWaitTargets({
      members: () => [{ memberId: memberId as never, name: "Workstation" }],
      captureLink: () => () => true,
      reachable: async () => true,
      grant: async () => ({ status: "refused", kind: "unsupported" }),
      list: async () => ({
        status: "listed",
        response: {
          truncated: false,
          threads: [
            {
              reference:
                `c0000000-0000-4000-8000-000000000011@${TARGET_PROJECT}@${memberId}` as never,
              title: "Plain folder Code thread",
              state: "idle",
              stateChangedAt: NOW as UtcTimestamp,
              mode: "code",
              hasCompletedTurn: false,
            },
            {
              reference:
                `c0000000-0000-4000-8000-000000000012@${TARGET_PROJECT}@${memberId}` as never,
              title: "Finished Work thread",
              state: "idle",
              stateChangedAt: NOW as UtcTimestamp,
              mode: "work",
              hasCompletedTurn: true,
            },
          ],
        },
      }),
      read: async () => ({ status: "refused", kind: "unavailable" }),
      state: async () => ({ status: "refused", kind: "unavailable" }),
      act: async () => ({ status: "refused", kind: "unavailable" }),
    });
    expect(listed.targets).toHaveLength(2);
    expect(listed.targets[0]).toMatchObject({
      mode: "code",
      status: "idle",
      alreadyTurnFinished: false,
    });
    expect(listed.targets[1]).toMatchObject({
      mode: "work",
      status: "idle",
      alreadyTurnFinished: true,
    });
  });
});
