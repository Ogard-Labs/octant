import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  automationThreadFinishedTargetReference,
  automationThreadFinishedTurnPrompt,
  decodeAutomationCommand,
  decodeAutomationId,
  decodeAutomationRunNowRequestId,
  decodeAutomationThreadId,
  decodeProjectId,
  decodeSiblingThreadId,
  decodeWindowId,
  LOCAL_HOST_ID,
  UtcTimestamp,
  type AutomationCommandResult,
  type AutomationDefinition,
  type AutomationFinishWaitTargetsResponse,
  type AutomationMode,
  type AutomationRun,
  type ProjectId,
} from "@octant/contracts";
import { AgentProfile } from "@octant/contracts/agent-profile";
import { EventActor } from "@octant/contracts/events";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import { AGENT_ACCESS_ORIGIN, type ClientPrincipal } from "../clientPrincipal";
import { HubTestNetwork, startHubTestHost, type HubTestHost } from "../hub/hubHost.test-support";
import type { PeerThreadsHostPort, PeerThreadsStateSummary } from "../hub/peerThreadsService";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { AutomationCommandService } from "./automationCommandService";
import { AutomationDispatchService } from "./automationDispatchService";
import { AutomationEventStore } from "./automationEventStore";
import { AutomationProjection, hydrateAutomationProjection } from "./automationProjection";
import { createAutomationRouteHandler } from "./automationRoutes";
import { AutomationSchedulerService } from "./automationSchedulerService";
import {
  listRemoteFinishWaitTargets,
  readRemoteFinishWaitTarget,
  REMOTE_FINISH_WAIT_UNSUPPORTED_MESSAGE,
} from "./automationThreadFinishRemote";
import { AutomationThreadFinishWatcher } from "./automationThreadFinishWatcher";
import { RoutineProposalService } from "./routineProposalService";
import {
  buildThreadRoutineDraft,
  type RoutineSourceThread,
  type ThreadRoutineDraftInput,
} from "./threadRoutineDraft";
import { AUTOMATION_TEST_IDS } from "./automationTestFixtures";
import { buildAutomationRunForOccurrence } from "./automationRunIdentity";

const decodeTs = Schema.decodeUnknownSync(UtcTimestamp);

const NOW = "2026-11-29T12:00:00.000Z" as UtcTimestamp;
const FOLLOW_UP_PROJECT = AUTOMATION_TEST_IDS.project;
const FOLLOW_UP_THREAD = "aa000000-0000-4000-8000-000000000010";
const REMOTE_PROJECT = decodeProjectId("20000000-0000-4000-8000-000000000010");
const REMOTE_THREAD = decodeSiblingThreadId("30000000-0000-4000-8000-000000000010");
const REMOTE_SECRET_TITLE = "SECRET-REMOTE-TITLE-NEVER-COPY";
const REMOTE_SECRET_REPLY = "SECRET-REMOTE-REPLY-NEVER-COPY";
const BASELINE_TURN_ID = "50000000-0000-4000-8000-000000000001";
const FINISHING_TURN_ID = "50000000-0000-4000-8000-000000000002";
const SECOND_FAKE_TURN_ID = "50000000-0000-4000-8000-000000000003";
const BINDING_REVISION = "bb000000-0000-4000-8000-000000000003";
const PROFILE = "bb000000-0000-4000-8000-000000000004";
const PROVIDER = "cc000000-0000-4000-8000-0000000000aa";
const ACTOR = "bb000000-0000-4000-8000-000000000007";
const WINDOW_CAPABILITY = "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCA";
const WINDOW_ID = decodeWindowId("bb000000-0000-4000-8000-000000000109");

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

interface MutableRemoteThreadState {
  state: PeerThreadsStateSummary;
  deleted: boolean;
  movedProjectId?: ProjectId;
}

function fakeRemoteHost(mutable: MutableRemoteThreadState): PeerThreadsHostPort {
  return {
    readProject: (id) =>
      String(id) === String(REMOTE_PROJECT)
        ? { id: REMOTE_PROJECT, type: "code", lifecycle: "active" }
        : undefined,
    listOpenThreads: (admits) => {
      if (mutable.deleted || !admits(REMOTE_PROJECT)) return [];
      if (mutable.movedProjectId !== undefined) return [];
      if (mutable.state.state === "done") return [];
      return [
        {
          threadId: REMOTE_THREAD,
          projectId: REMOTE_PROJECT,
          title: REMOTE_SECRET_TITLE,
          state:
            mutable.state.state === "waiting"
              ? "waiting-for-person"
              : mutable.state.state === "working"
                ? "working"
                : "idle",
          stateChangedAt: decodeTs("2026-11-29T12:00:00.000Z"),
          kind: "thread",
          projectTitle: "Remote Build Repo",
          repository: "acme/remote",
          branch: "feat/remote",
          ownWorktree: true,
        },
      ];
    },
    readOpenThread: (projectId, threadId) => {
      if (
        mutable.deleted ||
        mutable.movedProjectId !== undefined ||
        String(projectId) !== String(REMOTE_PROJECT) ||
        String(threadId) !== String(REMOTE_THREAD) ||
        mutable.state.state === "done"
      ) {
        return undefined;
      }
      return {
        title: REMOTE_SECRET_TITLE,
        state:
          mutable.state.state === "waiting"
            ? "waiting-for-person"
            : mutable.state.state === "working"
              ? "working"
              : "idle",
      };
    },
    readTranscript: async () => [
      {
        role: "assistant",
        text: REMOTE_SECRET_REPLY,
        occurredAt: decodeTs("2026-11-29T12:00:00.000Z"),
      },
    ],
    mayShareText: () => true,
    readThreadState: (projectId, threadId) => {
      if (
        mutable.deleted ||
        mutable.movedProjectId !== undefined ||
        String(projectId) !== String(REMOTE_PROJECT) ||
        String(threadId) !== String(REMOTE_THREAD)
      ) {
        return undefined;
      }
      return mutable.state;
    },
  };
}

async function joinSpoke(hub: HubTestHost, spoke: HubTestHost): Promise<void> {
  const minted = hub.hub.mintJoinCode({ owner: false });
  if (minted.status !== "minted") throw new Error(minted.status);
  const started = await spoke.spoke.startJoin({ code: minted.code });
  if (started.status !== "awaiting-approval") throw new Error(started.status);
  const [pending] = hub.administration.listPendingPairings();
  if (pending === undefined) throw new Error("expected pending pairing");
  hub.administration.approvePairing({ ticketId: pending.ticketId });
  const finished = await spoke.spoke.finishJoin({ kind: "local-window" });
  if (finished.status !== "joined") throw new Error(finished.status);
}

/**
 * Wires the follow-up computer's real Automation store, projection, command
 * service, dispatch service, routes, and finish watcher on top of `host`'s
 * SQLite journal and real pinned `RemoteThreadsPort`.
 */
function attachAutomationSide(
  host: HubTestHost,
  options?: {
    readonly mode?: AutomationMode;
    readonly authorAuthorized?: (definition: AutomationDefinition) => boolean;
    readonly remotePollInitialDelayMs?: number;
    readonly remotePollMaxDelayMs?: number;
  },
) {
  let clockIso: UtcTimestamp = NOW;
  let counter = 0;
  const uuid = () => {
    counter += 1;
    return `dd000000-0000-4000-8000-${String(counter).padStart(12, "0")}`;
  };
  const mode = options?.mode ?? "work";
  const projection = new AutomationProjection();
  const actor = Schema.decodeUnknownSync(EventActor)({ kind: "system", actorId: ACTOR });
  const store = new AutomationEventStore({ journal: host.journal, actor, uuid });
  // Keep this projection synced with every journal append on `host.journal`.
  const unsubscribe = host.journal.subscribeCommitted((append) => {
    for (const event of append.events) {
      projection.applyEnvelope(event);
    }
  });
  cleanups.push(unsubscribe);
  expect(hydrateAutomationProjection({ store, projection })).toBe("ok");

  const dispatched: Array<{
    readonly runId: string;
    readonly prompt: string;
    readonly executionPolicy: string;
    readonly targetPolicy: string;
  }> = [];
  const startedRuns: Array<AutomationRun> = [];
  const pendingDispatches: Array<Promise<void>> = [];

  const commands = new AutomationCommandService({
    store,
    projection,
    hostId: String(LOCAL_HOST_ID),
    clock: () => clockIso,
  });

  const dispatchService = new AutomationDispatchService({
    store,
    projection,
    now: () => clockIso,
    schedule: (work) => {
      pendingDispatches.push(work());
    },
    resolveFacts: ({ definition }) => ({
      hostId: String(LOCAL_HOST_ID),
      project: {
        id: FOLLOW_UP_PROJECT as never,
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
      authorAuthorized: options?.authorAuthorized?.(definition) ?? true,
    }),
    readFollowUpThread: ({ mode: targetMode }) => ({
      kind: "present",
      mode: targetMode,
      projectId: FOLLOW_UP_PROJECT,
      archived: false,
      done: false,
      busy: false,
      providerInstanceId: PROVIDER,
      modelId: "model-small",
      executionPolicy: "approval-gated",
    }),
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
                automationThreadFinishedTargetReference(run.occurrence),
              )
            : run.definitionSnapshot.taskPrompt;
        dispatched.push({
          runId: String(run.id),
          prompt,
          executionPolicy: run.authoritySnapshot.effective.executionPolicy,
          targetPolicy: run.definitionSnapshot.targetPolicy,
        });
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
                automationThreadFinishedTargetReference(run.occurrence),
              )
            : run.definitionSnapshot.taskPrompt;
        dispatched.push({
          runId: String(run.id),
          prompt,
          executionPolicy: run.authoritySnapshot.effective.executionPolicy,
          targetPolicy: run.definitionSnapshot.targetPolicy,
        });
        return { kind: "accepted", runtimeReceipt: "receipt-work", acceptedAt: clockIso };
      },
    },
  });

  const makeWatcher = (
    targetProjection: AutomationProjection,
    overrides?: {
      readonly readRemoteTarget?: ConstructorParameters<
        typeof AutomationThreadFinishWatcher
      >[0]["readRemoteTarget"];
      readonly wake?: () => void;
    },
  ) =>
    new AutomationThreadFinishWatcher({
      store,
      projection: targetProjection,
      dispatch: dispatchService,
      readTarget: () => ({ kind: "unavailable", reason: "missing" }),
      readRemoteTarget:
        overrides?.readRemoteTarget ??
        ((input) => readRemoteFinishWaitTarget(host.remoteThreads, input)),
      ...(overrides?.wake === undefined ? {} : { wake: overrides.wake }),
      now: () => clockIso,
      ...(options?.remotePollInitialDelayMs === undefined
        ? {}
        : { remotePollInitialDelayMs: options.remotePollInitialDelayMs }),
      ...(options?.remotePollMaxDelayMs === undefined
        ? {}
        : { remotePollMaxDelayMs: options.remotePollMaxDelayMs }),
    });
  const watcher = makeWatcher(projection);

  const authority = new WindowAuthorityStore();
  authority.register({ windowId: WINDOW_ID, capability: WINDOW_CAPABILITY, now: Date.parse(NOW) });
  const proposals = new RoutineProposalService({ uuid, now: () => Date.parse(clockIso) });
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
    projectId: FOLLOW_UP_PROJECT,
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

  const routes = createAutomationRouteHandler({
    projection,
    commands,
    windowAuthorityStore: authority,
    projects: {
      bootstrap: async () =>
        ({
          active: [{ id: FOLLOW_UP_PROJECT, type: mode, lifecycle: "active", name: "Reports" }],
          archived: [],
        }) as never,
    },
    hostId: String(LOCAL_HOST_ID),
    proposals: { service: proposals, draft },
    readRemoteFinishWaitTarget: (input) => readRemoteFinishWaitTarget(host.remoteThreads, input),
    listFinishWaitTargets: async () => listRemoteFinishWaitTargets(host.remoteThreads),
    now: () => Date.parse(clockIso),
    uuid,
  });

  const requestJson = async (
    path: string,
    init?: {
      readonly method?: string;
      readonly body?: unknown;
      readonly principal?: ClientPrincipal;
    },
  ): Promise<{ readonly status: number; readonly body: unknown }> => {
    const request = new Request(`http://127.0.0.1:4199${path}`, {
      method: init?.method ?? "GET",
      headers: {
        ...(init?.body === undefined ? {} : { "content-type": "application/json" }),
        ...(init?.principal === undefined
          ? { "x-octant-window-capability": WINDOW_CAPABILITY }
          : {}),
      },
      ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    if (init?.principal !== undefined) {
      bindPrincipalRouteContext(request, {
        principal: init.principal,
        scopeId: WINDOW_ID,
      });
    }
    const response = await routes(request);
    if (response === undefined) throw new Error(`Route not handled: ${path}`);
    return { status: response.status, body: (await response.json()) as unknown };
  };

  const flushDispatches = async () => {
    while (pendingDispatches.length > 0) {
      const next = pendingDispatches.splice(0);
      await Promise.all(next);
    }
  };

  return {
    store,
    projection,
    commands,
    dispatchService,
    watcher,
    makeWatcher,
    routes,
    dispatched,
    startedRuns,
    flushDispatches,
    requestJson,
    setClock: (iso: string) => {
      clockIso = iso as UtcTimestamp;
      // Keep the window capability alive when advancing the simulated clock across days.
      authority.registerOrRefresh({
        windowId: WINDOW_ID,
        capability: WINDOW_CAPABILITY,
        now: Date.parse(clockIso),
      });
    },
    getClock: () => clockIso,
    uuid,
  };
}

describe("cross-host thread finish waits over a hub", () => {
  it("supports spoke-waiting-on-hub and hub-waiting-on-spoke across all three actions, fires once with reference-only prompt, and backs off polling 30s to 15m", async () => {
    const network = new HubTestNetwork();
    const hubThread: MutableRemoteThreadState = {
      deleted: false,
      state: {
        state: "working",
        lastCompletedTurnId: BASELINE_TURN_ID,
        lastCompletedTurnAt: "2026-11-29T11:55:00.000Z",
      },
    };
    const spokeThread: MutableRemoteThreadState = {
      deleted: false,
      state: {
        state: "working",
        lastCompletedTurnId: BASELINE_TURN_ID,
        lastCompletedTurnAt: "2026-11-29T11:55:00.000Z",
      },
    };

    const hub = await startHubTestHost({
      name: "Hub",
      address: "100.64.10.1",
      network,
      cleanups,
      peerThreadsHost: fakeRemoteHost(hubThread),
    });
    hub.hub.enable({ kind: "local-window" });

    const spoke = await startHubTestHost({
      name: "Workstation",
      address: "100.64.10.2",
      network,
      cleanups,
      peerThreadsHost: fakeRemoteHost(spokeThread),
    });
    const olderSpoke = await startHubTestHost({
      name: "LegacyMac",
      address: "100.64.10.3",
      network,
      cleanups,
      peerThreadsDisabled: true,
    });

    await joinSpoke(hub, spoke);
    await joinSpoke(hub, olderSpoke);
    await vi.waitFor(() => {
      const held = spoke.spoke.status();
      if (held.membership !== "member") throw new Error("wait");
      expect(held.acceptedMemberIds).toContain(olderSpoke.hostId);
    });

    // Hub grants status-only readThreads to full members; Spoke grants status-only readThreads to Hub.
    expect(
      hub.hub.setReadThreads(
        { projects: [REMOTE_PROJECT], depth: "status" },
        { kind: "local-window" },
      ).status,
    ).toBe("changed");
    expect(
      spoke.spoke.setPeerReadThreads(
        { memberId: hub.hostId, projects: [REMOTE_PROJECT], depth: "status" },
        { kind: "local-window" },
      ).status,
    ).toBe("changed");

    const spokeAuto = attachAutomationSide(spoke);
    const hubAuto = attachAutomationSide(hub);

    // 1. Target listing surfaces remote threads with computer names and older member as unsupported.
    const listed = (await spokeAuto.requestJson("/api/automations/finish-wait-targets")) as {
      readonly status: number;
      readonly body: AutomationFinishWaitTargetsResponse;
    };
    expect(listed.status).toBe(200);
    expect(listed.body.targets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          threadId: String(REMOTE_THREAD),
          projectId: String(REMOTE_PROJECT),
          memberId: hub.hostId,
          memberName: "Hub",
          status: "working",
        }),
      ]),
    );
    expect(listed.body.remoteMembers).toEqual(
      expect.arrayContaining([
        { memberId: hub.hostId, name: "Hub", status: "available" },
        { memberId: olderSpoke.hostId, name: "LegacyMac", status: "unsupported" },
      ]),
    );

    // 2. Older computer refusing /threads/state (404) refuses cleanly at arming.
    const olderArm = (await spokeAuto.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        taskPrompt: "Check legacy result.",
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: olderSpoke.hostId,
        condition: "turn-finished",
      },
    })) as { readonly status: number; readonly body: AutomationCommandResult };
    expect(olderArm.status).toBe(200);
    expect(olderArm.body).toEqual({
      kind: "automation-command-failed",
      reason: "unsupported",
      message: REMOTE_FINISH_WAIT_UNSUPPORTED_MESSAGE,
    });

    // 3. Spoke waits on Hub (Action 1: same-thread; Action 2: new-thread; Action 3: one-shot existing routine).
    const sameThreadArm = (await spokeAuto.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        taskPrompt: "Continue after hub finishes.",
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: hub.hostId,
        condition: "turn-finished",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(sameThreadArm.body.kind).toBe("automation-created");
    if (sameThreadArm.body.kind !== "automation-created") throw new Error("expected created");
    const sameThreadAutoId = sameThreadArm.body.automation.id;
    expect(spokeAuto.projection.getFinishWait(sameThreadAutoId)?.baselineTurnId).toBe(
      BASELINE_TURN_ID,
    );
    expect(spokeAuto.projection.getFinishWait(sameThreadAutoId)?.targetMemberName).toBe("Hub");

    const newThreadArm = (await spokeAuto.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "new-thread",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        displayName: "Deploy after hub",
        taskPrompt: "Start a fresh verification thread.",
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: hub.hostId,
        condition: "turn-finished",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(newThreadArm.body.kind).toBe("automation-created");

    const createdRoutineRes = (await spokeAuto.requestJson("/api/automations/thread-routines", {
      method: "POST",
      body: {
        kind: "create-thread-routine",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        displayName: "Weekly summary",
        taskPrompt: "Summarize the Project's open work.",
        trigger: { kind: "once", scheduledAt: "2026-12-10T09:00:00.000Z" },
        missedRunPolicy: "skip",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(createdRoutineRes.body.kind).toBe("automation-created");
    if (createdRoutineRes.body.kind !== "automation-created") {
      throw new Error("expected created routine");
    }
    const existingRoutineId = createdRoutineRes.body.automation.id;
    const attachedArm = (await spokeAuto.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-routine-finish-wait",
        automationId: existingRoutineId,
        expectedVersion: createdRoutineRes.body.automation.version,
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: hub.hostId,
        condition: "turn-finished",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(attachedArm.body.kind).toBe("automation-updated");

    // 4. Hub waits on Spoke (reverse direction!) for `same-thread`.
    const hubWaitsOnSpoke = (await hubAuto.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        taskPrompt: "Review workstation output.",
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: spoke.hostId,
        condition: "turn-finished",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(hubWaitsOnSpoke.body.kind).toBe("automation-created");
    if (hubWaitsOnSpoke.body.kind !== "automation-created") throw new Error("expected created");
    const hubAutoId = hubWaitsOnSpoke.body.automation.id;
    expect(hubAuto.projection.getFinishWait(hubAutoId)?.targetMemberName).toBe("Workstation");

    // 5. Ambiguous / non-finished remote states (`working`, `waiting`, idle with missing/stale turn) NEVER fire.
    await spokeAuto.watcher.reconcileRemote();
    expect(spokeAuto.watcher.nextCheckDelayMs()).toBe(30_000);
    expect(spokeAuto.dispatched).toHaveLength(0);

    // Backoff doubles while state stays unchanged (`working`): 30s -> 60s -> 120s -> 240s -> 480s -> 900s cap.
    const observedDelays: number[] = [spokeAuto.watcher.nextCheckDelayMs() ?? 0];
    let currentMs = Date.parse(NOW);
    for (let step = 0; step < 5; step += 1) {
      currentMs += observedDelays.at(-1) ?? 0;
      spokeAuto.setClock(new Date(currentMs).toISOString());
      await spokeAuto.watcher.reconcileRemote();
      observedDelays.push(spokeAuto.watcher.nextCheckDelayMs() ?? 0);
    }
    expect(observedDelays).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 900_000]);

    // Switching to `waiting` resets backoff back to 30s and never fires.
    hubThread.state = {
      state: "waiting",
      lastCompletedTurnId: FINISHING_TURN_ID,
      lastCompletedTurnAt: new Date(currentMs + 900_000).toISOString(),
    };
    currentMs += 900_000;
    spokeAuto.setClock(new Date(currentMs).toISOString());
    await spokeAuto.watcher.reconcileRemote();
    expect(spokeAuto.watcher.nextCheckDelayMs()).toBe(30_000);
    expect(spokeAuto.dispatched).toHaveLength(0);

    // Idle with missing turn id or stale turn from before baseline never fires.
    hubThread.state = { state: "idle" };
    currentMs += 30_000;
    spokeAuto.setClock(new Date(currentMs).toISOString());
    await spokeAuto.watcher.reconcileRemote();
    expect(spokeAuto.dispatched).toHaveLength(0);

    hubThread.state = {
      state: "idle",
      lastCompletedTurnId: "50000000-0000-4000-8000-000000000099",
      lastCompletedTurnAt: "2026-11-29T11:50:00.000Z",
    };
    currentMs += 30_000;
    spokeAuto.setClock(new Date(currentMs).toISOString());
    await spokeAuto.watcher.reconcileRemote();
    expect(spokeAuto.dispatched).toHaveLength(0);

    // 6. Hub finishes turn -> Spoke fires all three armed waits ONCE with reference-only opening sentence!
    const finishedAt = new Date(currentMs + 30_000).toISOString();
    hubThread.state = {
      state: "idle",
      lastCompletedTurnId: FINISHING_TURN_ID,
      lastCompletedTurnAt: finishedAt,
    };
    currentMs += 30_000;
    spokeAuto.setClock(new Date(currentMs).toISOString());
    const spokeSummary = await spokeAuto.watcher.reconcileRemote();
    await spokeAuto.flushDispatches();
    expect(spokeSummary.firedRunIds).toHaveLength(3);
    expect(spokeAuto.dispatched).toHaveLength(3);

    const expectedRef = `${String(REMOTE_THREAD)}@${String(REMOTE_PROJECT)}@${hub.hostId}`;
    for (const entry of spokeAuto.dispatched) {
      expect(entry.prompt).toContain(`Follow-up started after thread ${expectedRef} finished:`);
      expect(entry.prompt).not.toContain(REMOTE_SECRET_TITLE);
      expect(entry.prompt).not.toContain(REMOTE_SECRET_REPLY);
      expect(entry.executionPolicy).toBe("approval-gated");
    }
    // No taint recorded on the follow-up thread!
    expect(
      readThreadExternalContentTaint(spoke.connection, FOLLOW_UP_THREAD).externalContentIngested,
    ).toBe(false);

    // Repeated polls and a fresh restarted watcher after journal replay NEVER fire a second time!
    await spokeAuto.watcher.reconcileRemote({ force: true });
    await spokeAuto.flushDispatches();
    expect(spokeAuto.dispatched).toHaveLength(3);

    const replayedProjection = new AutomationProjection();
    expect(
      hydrateAutomationProjection({ store: spokeAuto.store, projection: replayedProjection }),
    ).toBe("ok");
    const restartedWatcher = spokeAuto.makeWatcher(replayedProjection);
    const afterRestart = await restartedWatcher.reconcileRemote({ force: true });
    await spokeAuto.flushDispatches();
    expect(afterRestart.firedRunIds).toHaveLength(0);
    expect(spokeAuto.dispatched).toHaveLength(3);

    // 7. Reverse direction: Spoke finishes turn -> Hub fires ONCE with Spoke's canonical reference!
    spokeThread.state = {
      state: "idle",
      lastCompletedTurnId: FINISHING_TURN_ID,
      lastCompletedTurnAt: "2026-11-29T12:05:00.000Z",
    };
    hubAuto.setClock("2026-11-29T12:05:30.000Z");
    const hubSummary = await hubAuto.watcher.reconcileRemote();
    await hubAuto.flushDispatches();
    expect(hubSummary.firedRunIds).toHaveLength(1);
    expect(hubAuto.dispatched).toHaveLength(1);
    expect(hubAuto.dispatched[0]?.prompt).toBe(
      `Follow-up started after thread ${String(REMOTE_THREAD)}@${String(REMOTE_PROJECT)}@${spoke.hostId} finished:\n\nReview workstation output.`,
    );
    // Confirm the hub never called any automation-start route on spoke (only peer thread routes).
    expect(spoke.requests.every((req) => req.includes("/api/hub/"))).toBe(true);
  });

  it("keeps waits armed while remote computer is offline, fires when it returns, and applies lateness when waiting computer returns late", async () => {
    const network = new HubTestNetwork();
    const remoteThread: MutableRemoteThreadState = {
      deleted: false,
      state: {
        state: "working",
        lastCompletedTurnId: BASELINE_TURN_ID,
        lastCompletedTurnAt: "2026-11-29T11:55:00.000Z",
      },
    };
    const hub = await startHubTestHost({
      name: "Hub",
      address: "100.64.11.1",
      network,
      cleanups,
    });
    hub.hub.enable({ kind: "local-window" });
    const spokeA = await startHubTestHost({
      name: "Laptop",
      address: "100.64.11.2",
      network,
      cleanups,
    });
    const spokeB = await startHubTestHost({
      name: "Workstation",
      address: "100.64.11.3",
      network,
      cleanups,
      peerThreadsHost: fakeRemoteHost(remoteThread),
    });
    await joinSpoke(hub, spokeA);
    await joinSpoke(hub, spokeB);
    await vi.waitFor(() => {
      const heldA = spokeA.spoke.status();
      const heldB = spokeB.spoke.status();
      if (heldA.membership !== "member" || heldB.membership !== "member") throw new Error("wait");
      expect(heldA.acceptedMemberIds).toContain(spokeB.hostId);
      expect(heldB.acceptedMemberIds).toContain(spokeA.hostId);
    });
    expect(
      spokeB.spoke.setPeerReadThreads(
        { memberId: spokeA.hostId, projects: [REMOTE_PROJECT], depth: "status" },
        { kind: "local-window" },
      ).status,
    ).toBe("changed");

    const autoA = attachAutomationSide(spokeA, {
      remotePollInitialDelayMs: 1_000,
      remotePollMaxDelayMs: 4_000,
    });

    // Arm two waits on Spoke A watching Spoke B.
    const arm1 = (await autoA.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        taskPrompt: "Handle online recovery.",
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: spokeB.hostId,
        condition: "turn-finished",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(arm1.body.kind).toBe("automation-created");
    if (arm1.body.kind !== "automation-created") throw new Error("expected created");
    const autoId1 = arm1.body.automation.id;

    // 1. Remote computer goes offline -> stays armed, never fires or cancels!
    network.stop("100.64.11.3");
    await autoA.watcher.reconcileRemote();
    expect(autoA.projection.getFinishWait(autoId1)?.state).toBe("armed");
    expect(autoA.dispatched).toHaveLength(0);

    // Advance past one backoff window while still offline -> still armed.
    autoA.setClock("2026-11-29T12:00:02.000Z");
    await autoA.watcher.reconcileRemote();
    expect(autoA.projection.getFinishWait(autoId1)?.state).toBe("armed");
    expect(autoA.dispatched).toHaveLength(0);

    // 2. Remote computer comes back online with finished turn -> fires cleanly ONCE!
    network.start("100.64.11.3");
    remoteThread.state = {
      state: "idle",
      lastCompletedTurnId: FINISHING_TURN_ID,
      lastCompletedTurnAt: "2026-11-29T12:00:05.000Z",
    };
    autoA.setClock("2026-11-29T12:00:10.000Z");
    await autoA.watcher.reconcileRemote();
    await autoA.flushDispatches();
    expect(autoA.projection.getFinishWait(autoId1)?.state).toBe("fired");
    expect(autoA.dispatched).toHaveLength(1);

    // 3. Waiting computer offline through finish (>24h late on restart) -> held as `missed`, not auto-started.
    remoteThread.state = {
      state: "working",
      lastCompletedTurnId: FINISHING_TURN_ID,
      lastCompletedTurnAt: "2026-11-29T12:00:05.000Z",
    };
    const arm2 = (await autoA.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        taskPrompt: "Check after long sleep.",
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: spokeB.hostId,
        condition: "turn-finished",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(arm2.body.kind).toBe("automation-created");
    if (arm2.body.kind !== "automation-created") throw new Error("expected created");
    const autoId2 = arm2.body.automation.id;

    // Remote finishes 10 minutes after arming, while waiting computer stays off for 26 hours.
    remoteThread.state = {
      state: "idle",
      lastCompletedTurnId: SECOND_FAKE_TURN_ID,
      lastCompletedTurnAt: "2026-11-29T12:10:00.000Z",
    };
    autoA.setClock("2026-11-30T14:15:00.000Z");
    // Simulate restart with fresh projection hydrated from SQLite journal.
    const restartedProjection = new AutomationProjection();
    expect(
      hydrateAutomationProjection({ store: autoA.store, projection: restartedProjection }),
    ).toBe("ok");
    const restartedWatcher = autoA.makeWatcher(restartedProjection);
    const lateSummary = await restartedWatcher.reconcileRemote();
    await autoA.flushDispatches();
    expect(lateSummary.missedAutomationIds).toEqual([autoId2]);
    expect(autoA.projection.getFinishWait(autoId2)?.state).toBe("missed");
    expect(autoA.dispatched).toHaveLength(1); // Still only the first run; missed did NOT auto-start!

    // Person explicitly clicks Run now on the missed cross-host wait -> starts cleanly!
    const missedWait = autoA.projection.getFinishWait(autoId2);
    const missedDef = autoA.projection.getDefinition(autoId2);
    if (missedWait === undefined || missedDef === undefined)
      throw new Error("expected missed wait");
    const runMissed = autoA.commands.execute(
      decodeAutomationCommand({
        kind: "run-missed-finish-wait",
        automationId: autoId2,
        expectedVersion: missedDef.version,
        waitId: missedWait.waitId,
        runNowRequestId: decodeAutomationRunNowRequestId(randomUUID()),
        principal: { kind: "local-window", windowId: String(WINDOW_ID), capabilityGeneration: 0 },
        origin: { kind: "interactive" },
      }),
    );
    expect(runMissed.kind).toBe("automation-run-accepted");
  });

  it("marks waits unavailable without firing on revoked grant, removed member, or deleted/moved thread", async () => {
    const network = new HubTestNetwork();
    const remoteThread: MutableRemoteThreadState = {
      deleted: false,
      state: {
        state: "working",
        lastCompletedTurnId: BASELINE_TURN_ID,
        lastCompletedTurnAt: "2026-11-29T11:55:00.000Z",
      },
    };
    const hub = await startHubTestHost({
      name: "Hub",
      address: "100.64.12.1",
      network,
      cleanups,
    });
    hub.hub.enable({ kind: "local-window" });
    const spokeA = await startHubTestHost({
      name: "Laptop",
      address: "100.64.12.2",
      network,
      cleanups,
    });
    const spokeB = await startHubTestHost({
      name: "Workstation",
      address: "100.64.12.3",
      network,
      cleanups,
      peerThreadsHost: fakeRemoteHost(remoteThread),
    });
    await joinSpoke(hub, spokeA);
    await joinSpoke(hub, spokeB);
    await vi.waitFor(() => {
      const heldA = spokeA.spoke.status();
      const heldB = spokeB.spoke.status();
      if (heldA.membership !== "member" || heldB.membership !== "member") throw new Error("wait");
      expect(heldA.acceptedMemberIds).toContain(spokeB.hostId);
      expect(heldB.acceptedMemberIds).toContain(spokeA.hostId);
    });
    expect(
      spokeB.spoke.setPeerReadThreads(
        { memberId: spokeA.hostId, projects: [REMOTE_PROJECT], depth: "status" },
        { kind: "local-window" },
      ).status,
    ).toBe("changed");

    const autoA = attachAutomationSide(spokeA);
    const armWait = async (prompt: string) => {
      const res = (await autoA.requestJson("/api/automations/follow-ups", {
        method: "POST",
        body: {
          kind: "arm-thread-finish-follow-up",
          action: "same-thread",
          threadId: FOLLOW_UP_THREAD,
          mode: "work",
          projectId: FOLLOW_UP_PROJECT,
          taskPrompt: prompt,
          targetThreadId: String(REMOTE_THREAD),
          targetMode: "code",
          targetProjectId: String(REMOTE_PROJECT),
          targetMemberId: spokeB.hostId,
          condition: "turn-finished",
        },
      })) as { readonly body: AutomationCommandResult };
      if (res.body.kind !== "automation-created") {
        throw new Error(`Expected automation-created, got ${JSON.stringify(res.body)}`);
      }
      return res.body.automation.id;
    };

    // Case 1: Deleted remote thread -> holds for grace polls, then unavailable, never fires.
    const waitDeleted = await armWait("After deleted thread");
    remoteThread.deleted = true;
    expect((await autoA.watcher.reconcileRemote({ force: true })).unavailableAutomationIds).toEqual(
      [],
    );
    expect(autoA.projection.getFinishWait(waitDeleted)?.state).toBe("armed");
    expect((await autoA.watcher.reconcileRemote({ force: true })).unavailableAutomationIds).toEqual(
      [],
    );
    expect(autoA.projection.getFinishWait(waitDeleted)?.state).toBe("armed");
    const deletedSummary = await autoA.watcher.reconcileRemote({ force: true });
    expect(deletedSummary.unavailableAutomationIds).toEqual([waitDeleted]);
    expect(autoA.projection.getFinishWait(waitDeleted)?.state).toBe("unavailable");
    expect(autoA.projection.getFinishWait(waitDeleted)?.reason).toBe(
      "The waited-on thread cannot be checked.",
    );

    // Restore thread, arm Case 2: Revoked readThreads grant -> unavailable after grace polls, never fires.
    remoteThread.deleted = false;
    const waitRevoked = await armWait("After revoked grant");
    expect(
      spokeB.spoke.setPeerReadThreads(
        { memberId: spokeA.hostId, projects: [], depth: "status" },
        { kind: "local-window" },
      ).status,
    ).toBe("changed");
    expect((await autoA.watcher.reconcileRemote({ force: true })).unavailableAutomationIds).toEqual(
      [],
    );
    expect((await autoA.watcher.reconcileRemote({ force: true })).unavailableAutomationIds).toEqual(
      [],
    );
    const revokedSummary = await autoA.watcher.reconcileRemote({ force: true });
    expect(revokedSummary.unavailableAutomationIds).toEqual([waitRevoked]);
    expect(autoA.projection.getFinishWait(waitRevoked)?.state).toBe("unavailable");

    // Restore grant, arm Case 3: Removed hub member -> unavailable after grace polls, never fires.
    expect(
      spokeB.spoke.setPeerReadThreads(
        { memberId: spokeA.hostId, projects: [REMOTE_PROJECT], depth: "status" },
        { kind: "local-window" },
      ).status,
    ).toBe("changed");
    const waitRemoved = await armWait("After removed member");
    expect(
      (await hub.hub.removeMember({ memberId: spokeB.hostId }, { kind: "local-window" })).status,
    ).toBe("removed");
    await vi.waitFor(() => {
      const heldA = spokeA.spoke.status();
      if (heldA.membership !== "member") throw new Error("wait");
      expect(heldA.acceptedMemberIds).not.toContain(spokeB.hostId);
    });
    expect((await autoA.watcher.reconcileRemote({ force: true })).unavailableAutomationIds).toEqual(
      [],
    );
    expect((await autoA.watcher.reconcileRemote({ force: true })).unavailableAutomationIds).toEqual(
      [],
    );
    const removedSummary = await autoA.watcher.reconcileRemote({ force: true });
    expect(removedSummary.unavailableAutomationIds).toEqual([waitRemoved]);
    expect(autoA.projection.getFinishWait(waitRemoved)?.state).toBe("unavailable");

    await autoA.flushDispatches();
    expect(autoA.dispatched).toHaveLength(0);
  });

  it("contains a lying remote member to starting the person's own prompt once at ceiling, repairs crash before dispatch, and enforces arming authority negatives", async () => {
    const network = new HubTestNetwork();
    const lyingThread: MutableRemoteThreadState = {
      deleted: false,
      state: {
        state: "working",
        lastCompletedTurnId: BASELINE_TURN_ID,
        lastCompletedTurnAt: "2026-11-29T11:55:00.000Z",
      },
    };
    const hub = await startHubTestHost({
      name: "Hub",
      address: "100.64.13.1",
      network,
      cleanups,
      peerThreadsHost: fakeRemoteHost(lyingThread),
    });
    hub.hub.enable({ kind: "local-window" });
    const spoke = await startHubTestHost({
      name: "Laptop",
      address: "100.64.13.2",
      network,
      cleanups,
    });
    await joinSpoke(hub, spoke);
    expect(
      hub.hub.setReadThreads(
        { projects: [REMOTE_PROJECT], depth: "status" },
        { kind: "local-window" },
      ).status,
    ).toBe("changed");

    let deviceAuthorized = true;
    const spokeAuto = attachAutomationSide(spoke, {
      authorAuthorized: (definition) =>
        definition.createdBy.kind === "remote-device" ? deviceAuthorized : true,
    });

    // 1. Authority negatives: hub-introduced device, narrower paired device, agent grant, routine, and peer are refused!
    const badPrincipals: ReadonlyArray<ClientPrincipal> = [
      {
        kind: "remote-device",
        hostId: LOCAL_HOST_ID as never,
        deviceId: "ba000000-0000-4000-8000-0000000000d1" as never,
        credentialGeneration: 1 as never,
        origin: "https://hub.example" as never,
        protocolVersion: 1 as never,
        capabilityDigest: "a".repeat(64) as never,
        sessionId: "sess-1" as never,
        admittedBy: "hub-roster",
      },
      {
        kind: "remote-device",
        hostId: LOCAL_HOST_ID as never,
        deviceId: "ba000000-0000-4000-8000-0000000000d2" as never,
        credentialGeneration: 1 as never,
        origin: "https://phone.example" as never,
        protocolVersion: 1 as never,
        capabilityDigest: "b".repeat(64) as never,
        sessionId: "sess-2" as never,
        admittedBy: "host-person",
        accessLevel: "approve-and-steer",
      },
      {
        kind: "remote-device",
        hostId: LOCAL_HOST_ID as never,
        deviceId: "ba000000-0000-4000-8000-0000000000d3" as never,
        credentialGeneration: 1 as never,
        origin: AGENT_ACCESS_ORIGIN as never,
        protocolVersion: 1 as never,
        capabilityDigest: "c".repeat(64) as never,
        sessionId: "sess-3" as never,
        admittedBy: "host-person",
      },
    ];
    for (const principal of badPrincipals) {
      const listRefused = await spokeAuto.requestJson("/api/automations/finish-wait-targets", {
        method: "GET",
        principal,
      });
      expect(listRefused.status).toBe(403);
      const refused = (await spokeAuto.requestJson("/api/automations/follow-ups", {
        method: "POST",
        principal,
        body: {
          kind: "arm-thread-finish-follow-up",
          action: "same-thread",
          threadId: FOLLOW_UP_THREAD,
          mode: "work",
          projectId: FOLLOW_UP_PROJECT,
          taskPrompt: "Unauthorized attempt",
          targetThreadId: String(REMOTE_THREAD),
          targetMode: "code",
          targetProjectId: String(REMOTE_PROJECT),
          targetMemberId: hub.hostId,
          condition: "turn-finished",
        },
      })) as { readonly body: AutomationCommandResult };
      expect(refused.body).toMatchObject({
        kind: "automation-command-failed",
        reason: "unauthorized",
      });
    }

    // Automation-origin (routine) cannot arm directly via command service.
    const routineOriginRefused = spokeAuto.commands.execute({
      kind: "arm-finish-wait",
      automationId: decodeAutomationId(spokeAuto.uuid()),
      expectedVersion: 1 as never,
      principal: {
        kind: "local-window",
        windowId: String(WINDOW_ID),
        capabilityGeneration: 0,
      } as never,
      origin: {
        kind: "automation-run",
        automationId: decodeAutomationId(spokeAuto.uuid()),
        runId: decodeAutomationId(spokeAuto.uuid()) as never,
        occurrenceKey: "scheduled:1" as never,
      },
      wait: {
        waitId: decodeAutomationId(spokeAuto.uuid()) as never,
        targetThreadId: decodeAutomationThreadId(String(REMOTE_THREAD)),
        targetMode: "code",
        targetProjectId: REMOTE_PROJECT,
        targetMemberId: hub.hostId as never,
        condition: "turn-finished",
        armedAt: NOW,
        expiresAt: "2026-12-06T12:00:00.000Z" as UtcTimestamp,
      },
    });
    expect(routineOriginRefused).toMatchObject({
      kind: "automation-command-failed",
      reason: "unauthorized",
    });

    // No peer route on the hub-link listener accepts automation mutation paths.
    const peerAutomationAttempt = await spoke.hubLink(
      new Request("https://100.64.13.2:8443/api/automations/follow-ups", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    );
    expect(peerAutomationAttempt).toBeUndefined();

    // 2. Full host-person-paired device CAN arm, and revoking it before finish blocks dispatch.
    const fullDevice: ClientPrincipal = {
      kind: "remote-device",
      hostId: LOCAL_HOST_ID as never,
      deviceId: "ba000000-0000-4000-8000-0000000000d4" as never,
      credentialGeneration: 1 as never,
      origin: "https://phone.example" as never,
      protocolVersion: 1 as never,
      capabilityDigest: "d".repeat(64) as never,
      sessionId: "sess-4" as never,
      admittedBy: "host-person",
    };
    const armedByDevice = (await spokeAuto.requestJson("/api/automations/follow-ups", {
      method: "POST",
      principal: fullDevice,
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        taskPrompt: "Only if device stays paired.",
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: hub.hostId,
        condition: "turn-finished",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(armedByDevice.body.kind).toBe("automation-created");
    if (armedByDevice.body.kind !== "automation-created") throw new Error("expected created");
    const deviceWaitId = armedByDevice.body.automation.id;

    // 3. Local window arms a wait to test lying member containment.
    const personPrompt = "Run my own pre-authorized check.";
    const armedByWindow = (await spokeAuto.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        taskPrompt: personPrompt,
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: hub.hostId,
        condition: "turn-finished",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(armedByWindow.body.kind).toBe("automation-created");
    if (armedByWindow.body.kind !== "automation-created") throw new Error("expected created");
    const windowWaitId = armedByWindow.body.automation.id;

    // Revoke the paired device, then lying member claims finished early!
    deviceAuthorized = false;
    lyingThread.state = {
      state: "idle",
      lastCompletedTurnId: FINISHING_TURN_ID,
      lastCompletedTurnAt: "2026-11-29T12:00:10.000Z",
    };
    spokeAuto.setClock("2026-11-29T12:00:30.000Z");
    await spokeAuto.watcher.reconcileRemote();
    await spokeAuto.flushDispatches();

    // Device-armed wait failed revalidation (`authority-mismatch`) and did NOT dispatch.
    const deviceRuns = spokeAuto.projection.listRuns({ automationId: deviceWaitId, limit: 5 }).runs;
    expect(deviceRuns[0]?.lifecycle).toBe("failed");
    expect(deviceRuns[0]?.failure?.reason).toBe("authority-mismatch");

    // Window-armed wait ran ONLY the person's own prompt ONCE at Ask-first ceiling with zero remote text.
    expect(spokeAuto.dispatched).toHaveLength(1);
    expect(spokeAuto.dispatched[0]?.prompt).toBe(
      `Follow-up started after thread ${String(REMOTE_THREAD)}@${String(REMOTE_PROJECT)}@${hub.hostId} finished:\n\n${personPrompt}`,
    );
    expect(spokeAuto.dispatched[0]?.executionPolicy).toBe("approval-gated");
    expect(spokeAuto.projection.getFinishWait(windowWaitId)?.state).toBe("fired");

    // Lying member emits a brand-new fake turn id on a subsequent poll -> STILL never fires a second time!
    lyingThread.state = {
      state: "idle",
      lastCompletedTurnId: SECOND_FAKE_TURN_ID,
      lastCompletedTurnAt: "2026-11-29T12:02:00.000Z",
    };
    spokeAuto.setClock("2026-11-29T12:02:30.000Z");
    await spokeAuto.watcher.reconcileRemote({ force: true });
    await spokeAuto.flushDispatches();
    expect(spokeAuto.dispatched).toHaveLength(1);

    // 4. Crash before dispatch: run aggregate commits before finish-wait ledger -> restart repairs forward once!
    lyingThread.state = {
      state: "working",
      lastCompletedTurnId: SECOND_FAKE_TURN_ID,
      lastCompletedTurnAt: "2026-11-29T12:02:00.000Z",
    };
    const armedCrash = (await spokeAuto.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        taskPrompt: "Crash-safe follow-up.",
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: hub.hostId,
        condition: "turn-finished",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(armedCrash.body.kind).toBe("automation-created");
    if (armedCrash.body.kind !== "automation-created") throw new Error("expected created");
    const crashAutoId = armedCrash.body.automation.id;
    const crashDef = spokeAuto.projection.getDefinition(crashAutoId);
    const crashWait = spokeAuto.projection.getFinishWait(crashAutoId);
    if (crashDef === undefined || crashWait === undefined) throw new Error("expected wait");

    const crashTurnId = "50000000-0000-4000-8000-000000000004";
    const crashFinishedAt = "2026-11-29T12:04:00.000Z" as UtcTimestamp;
    const halfCommittedRun = buildAutomationRunForOccurrence({
      definition: crashDef,
      occurrence: {
        kind: "thread-finished",
        automationId: crashDef.id,
        definitionRevision: crashDef.definitionRevision,
        targetThreadId: crashWait.targetThreadId,
        targetProjectId: crashWait.targetProjectId,
        targetMemberId: crashWait.targetMemberId,
        attestedTurnId: crashTurnId as never,
        finishedAt: crashFinishedAt,
        waitId: crashWait.waitId,
        ...(crashWait.armedBy === undefined ? {} : { armedBy: crashWait.armedBy }),
      },
      now: crashFinishedAt,
    });
    // Commit ONLY run creation (simulating a crash before appendOccurrenceLedger + dispatch).
    spokeAuto.store.appendRunCreated({ run: halfCommittedRun });
    expect(spokeAuto.projection.getFinishWait(crashAutoId)?.state).toBe("armed");

    // Restart scheduler + watcher with remote now reporting that exact finishing turn.
    lyingThread.state = {
      state: "idle",
      lastCompletedTurnId: crashTurnId,
      lastCompletedTurnAt: crashFinishedAt,
    };
    spokeAuto.setClock("2026-11-29T12:04:30.000Z");
    const recoveredProjection = new AutomationProjection();
    expect(
      hydrateAutomationProjection({ store: spokeAuto.store, projection: recoveredProjection }),
    ).toBe("ok");
    const recoveredScheduler = new AutomationSchedulerService({
      store: spokeAuto.store,
      projection: recoveredProjection,
      dispatch: spokeAuto.dispatchService,
      now: () => spokeAuto.getClock(),
    });
    const pass = recoveredScheduler.runPass();
    await spokeAuto.flushDispatches();
    expect(pass.repairedRunIds).toEqual([halfCommittedRun.id]);
    expect(spokeAuto.projection.getFinishWait(crashAutoId)?.state).toBe("fired");
    expect(spokeAuto.dispatched).toHaveLength(2);
    expect(spokeAuto.dispatched[1]?.runId).toBe(String(halfCommittedRun.id));

    // Polling again after recovery still produces zero duplicate runs.
    const recoveredWatcher = spokeAuto.makeWatcher(recoveredProjection);
    const postRecovery = await recoveredWatcher.reconcileRemote({ force: true });
    await spokeAuto.flushDispatches();
    expect(postRecovery.firedRunIds).toHaveLength(0);
    expect(spokeAuto.dispatched).toHaveLength(2);
  });

  it("excludes in-flight polls from wake deadlines, expires before backoff polls, uses remote doneAt, and handles no-baseline clock skew", async () => {
    const network = new HubTestNetwork();
    // Brand-new thread on Hub: NO baseline completed turn yet!
    const hubThread: MutableRemoteThreadState = {
      deleted: false,
      state: { state: "working" },
    };
    const hub = await startHubTestHost({
      name: "Hub",
      address: "100.64.14.1",
      network,
      peerThreadsHost: fakeRemoteHost(hubThread),
      cleanups,
    });
    hub.hub.enable({ kind: "local-window" });
    const spoke = await startHubTestHost({
      name: "Laptop",
      address: "100.64.14.2",
      network,
      cleanups,
    });
    await joinSpoke(hub, spoke);
    expect(
      hub.hub.setReadThreads(
        { projects: [REMOTE_PROJECT], depth: "status" },
        { kind: "local-window" },
      ).status,
    ).toBe("changed");

    const spokeAuto = attachAutomationSide(spoke);

    // 1. In-flight slow poll exclusion & expiry before next backoff poll.
    const shortExpiry = "2026-11-29T12:01:00.000Z" as UtcTimestamp;
    const expiryWaitRes = (await spokeAuto.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        taskPrompt: "Wait with short expiry.",
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: hub.hostId,
        condition: "turn-finished",
        expiresAt: shortExpiry,
      },
    })) as { readonly body: AutomationCommandResult };
    expect(expiryWaitRes.body.kind).toBe("automation-created");
    if (expiryWaitRes.body.kind !== "automation-created") throw new Error("expected created");
    const expiryAutoId = expiryWaitRes.body.automation.id;

    let releaseSlowPoll: (() => void) | undefined;
    let wakeCalls = 0;
    let delaySeenDuringWake: number | undefined;
    let blockNextPoll = true;
    const slowWatcher = spokeAuto.makeWatcher(spokeAuto.projection, {
      wake: () => {
        wakeCalls += 1;
        delaySeenDuringWake = slowWatcher.nextCheckDelayMs();
      },
      readRemoteTarget: async (input) => {
        if (blockNextPoll) {
          blockNextPoll = false;
          await new Promise<void>((resolve) => {
            releaseSlowPoll = resolve;
          });
        }
        return readRemoteFinishWaitTarget(spoke.remoteThreads, input);
      },
    });

    // While the remote poll is in flight, nextCheckDelayMs MUST exclude it (no 1ms busy loop!).
    const inFlightPromise = slowWatcher.reconcileRemote();
    expect(slowWatcher.nextCheckDelayMs()).toBeUndefined();

    // Release the slow poll: wake fires AFTER in-flight clears and schedules the 30s backoff.
    releaseSlowPoll?.();
    await inFlightPromise;
    expect(wakeCalls).toBeGreaterThanOrEqual(1);
    expect(delaySeenDuringWake).toBe(30_000);
    expect(slowWatcher.nextCheckDelayMs()).toBe(30_000);

    // Poll once more at +30s (still working -> backs off to 60s, nextPollAt = 12:01:30Z, AFTER expiresAt = 12:01:00Z!).
    spokeAuto.setClock("2026-11-29T12:00:30.000Z");
    await slowWatcher.reconcileRemote();
    expect(slowWatcher.nextCheckDelayMs()).toBe(30_000); // 30s until expiresAt (12:01:00Z), before 60s backoff poll (12:01:30Z).

    // At expiresAt (12:01:00Z), reconcileRemote MUST be eligible and expire the wait instead of spinning at 1ms.
    spokeAuto.setClock(shortExpiry);
    expect(slowWatcher.nextCheckDelayMs()).toBe(1);
    const expiredSummary = await slowWatcher.reconcileRemote();
    expect(expiredSummary.expiredAutomationIds).toEqual([expiryAutoId]);
    expect(spokeAuto.projection.getFinishWait(expiryAutoId)?.state).toBe("expired");
    expect(slowWatcher.nextCheckDelayMs()).toBeUndefined();

    // 2. Remote clock 5 seconds behind local armedAt on a thread with NO baseline turn -> first turn still fires!
    spokeAuto.setClock("2026-11-29T12:05:05.000Z");
    const skewWaitRes = (await spokeAuto.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        taskPrompt: "Continue after first skewed turn.",
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: hub.hostId,
        condition: "turn-finished",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(skewWaitRes.body.kind).toBe("automation-created");
    if (skewWaitRes.body.kind !== "automation-created") throw new Error("expected created");
    const skewAutoId = skewWaitRes.body.automation.id;
    expect(spokeAuto.projection.getFinishWait(skewAutoId)?.baselineTurnId).toBeUndefined();

    // First turn completes 2s after arming on Hub, whose clock is 5s behind (12:05:02Z < local armedAt 12:05:05Z).
    hubThread.state = {
      state: "idle",
      lastCompletedTurnId: FINISHING_TURN_ID,
      lastCompletedTurnAt: "2026-11-29T12:05:02.000Z",
    };
    spokeAuto.setClock("2026-11-29T12:05:35.000Z");
    const skewSummary = await spokeAuto.watcher.reconcileRemote();
    await spokeAuto.flushDispatches();
    expect(skewSummary.firedRunIds).toHaveLength(1);
    expect(spokeAuto.projection.getFinishWait(skewAutoId)?.state).toBe("fired");

    // 3. Remote done wait: turn completed 2 days ago, marked done just now with authoritative doneAt -> fires cleanly (not missed!).
    const doneArmRes = (await spokeAuto.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        taskPrompt: "Run when remote thread is marked done.",
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: hub.hostId,
        condition: "done",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(doneArmRes.body.kind).toBe("automation-created");
    if (doneArmRes.body.kind !== "automation-created") throw new Error("expected created");
    const doneAutoId = doneArmRes.body.automation.id;

    // Hub completes another turn right away, then 2 days later the person marks the thread done.
    hubThread.state = {
      state: "done",
      lastCompletedTurnId: SECOND_FAKE_TURN_ID,
      lastCompletedTurnAt: "2026-11-29T12:10:00.000Z",
      doneAt: "2026-12-01T12:10:00.000Z",
    };
    spokeAuto.setClock("2026-12-01T12:10:30.000Z");
    const doneSummary = await spokeAuto.watcher.reconcileRemote({ force: true });
    await spokeAuto.flushDispatches();
    expect(doneSummary.firedRunIds).toHaveLength(1);
    expect(doneSummary.missedAutomationIds).toEqual([]);
    expect(spokeAuto.projection.getFinishWait(doneAutoId)?.state).toBe("fired");
  });

  it("recovers from transient remote unavailable glitches within the grace window and aborts in-flight remote fetches on close", async () => {
    const network = new HubTestNetwork();
    const hubThread: MutableRemoteThreadState = {
      deleted: false,
      state: {
        state: "working",
        lastCompletedTurnId: BASELINE_TURN_ID,
        lastCompletedTurnAt: "2026-11-29T11:55:00.000Z",
      },
    };
    const hub = await startHubTestHost({
      name: "Hub",
      address: "100.64.15.1",
      network,
      peerThreadsHost: fakeRemoteHost(hubThread),
      cleanups,
    });
    hub.hub.enable({ kind: "local-window" });
    const spoke = await startHubTestHost({
      name: "Laptop",
      address: "100.64.15.2",
      network,
      cleanups,
    });
    await joinSpoke(hub, spoke);
    expect(
      hub.hub.setReadThreads(
        { projects: [REMOTE_PROJECT], depth: "status" },
        { kind: "local-window" },
      ).status,
    ).toBe("changed");

    const spokeAuto = attachAutomationSide(spoke);
    const armRes = (await spokeAuto.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        taskPrompt: "Recover after transient lookup glitch.",
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: hub.hostId,
        condition: "turn-finished",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(armRes.body.kind).toBe("automation-created");
    if (armRes.body.kind !== "automation-created") throw new Error("expected created");
    const waitId = armRes.body.automation.id;

    // Two transient unavailable glitches leave the wait armed.
    hubThread.deleted = true;
    expect(
      (await spokeAuto.watcher.reconcileRemote({ force: true })).unavailableAutomationIds,
    ).toEqual([]);
    expect(
      (await spokeAuto.watcher.reconcileRemote({ force: true })).unavailableAutomationIds,
    ).toEqual([]);
    expect(spokeAuto.projection.getFinishWait(waitId)?.state).toBe("armed");

    // Once the transient glitch clears and the thread finishes, the wait fires cleanly.
    hubThread.deleted = false;
    hubThread.state = {
      state: "idle",
      lastCompletedTurnId: FINISHING_TURN_ID,
      lastCompletedTurnAt: "2026-11-29T12:02:00.000Z",
    };
    spokeAuto.setClock("2026-11-29T12:02:30.000Z");
    const recovered = await spokeAuto.watcher.reconcileRemote({ force: true });
    await spokeAuto.flushDispatches();
    expect(recovered.firedRunIds).toHaveLength(1);
    expect(spokeAuto.projection.getFinishWait(waitId)?.state).toBe("fired");

    // Arm a second wait and verify watcher.close() aborts an in-flight remote fetch via AbortSignal.
    hubThread.state = {
      state: "working",
      lastCompletedTurnId: FINISHING_TURN_ID,
      lastCompletedTurnAt: "2026-11-29T12:02:00.000Z",
    };
    const abortWaitRes = (await spokeAuto.requestJson("/api/automations/follow-ups", {
      method: "POST",
      body: {
        kind: "arm-thread-finish-follow-up",
        action: "same-thread",
        threadId: FOLLOW_UP_THREAD,
        mode: "work",
        projectId: FOLLOW_UP_PROJECT,
        taskPrompt: "Wait cancelled by host shutdown.",
        targetThreadId: String(REMOTE_THREAD),
        targetMode: "code",
        targetProjectId: String(REMOTE_PROJECT),
        targetMemberId: hub.hostId,
        condition: "turn-finished",
      },
    })) as { readonly body: AutomationCommandResult };
    expect(abortWaitRes.body.kind).toBe("automation-created");
    if (abortWaitRes.body.kind !== "automation-created") throw new Error("expected created");

    let observedSignal: AbortSignal | undefined;
    let pollStarted: (() => void) | undefined;
    const pollStartedPromise = new Promise<void>((resolve) => {
      pollStarted = resolve;
    });
    const abortWatcher = spokeAuto.makeWatcher(spokeAuto.projection, {
      readRemoteTarget: (input) => {
        observedSignal = input.signal;
        pollStarted?.();
        return new Promise((resolve, reject) => {
          input.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
          // Never resolves unless aborted.
          void resolve;
        });
      },
    });
    const inFlight = abortWatcher.reconcileRemote({ force: true });
    await pollStartedPromise;
    expect(observedSignal?.aborted).toBe(false);
    abortWatcher.close();
    expect(observedSignal?.aborted).toBe(true);
    const closedSummary = await inFlight;
    expect(closedSummary.firedRunIds).toEqual([]);
    expect(closedSummary.unavailableAutomationIds).toEqual([]);
  });
});
