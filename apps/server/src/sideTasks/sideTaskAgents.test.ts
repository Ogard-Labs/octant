import type { ThreadRoute } from "@octant/contracts/thread-route";
import { describe, expect, it, vi } from "vitest";
import {
  decodeNativeHarnessSlotCandidate,
  decodeProviderContextBlock,
  decodeSideTaskOffer,
  type AgentRun,
  type AgentRunAuthority,
  type AgentRunCommand,
} from "@octant/contracts";
import { allowedAgentRunRolesForMode } from "@octant/domain";
import type { AgentRunControlAdmissionDependencies } from "../agentRun/agentRunControlAdmission";
import {
  MARKED_DELEGATION_QUESTION,
  startAgentRunDelegation,
} from "../agentRun/agentRunDelegation";
import {
  agentRunDelegationGates,
  type AgentRunDelegationHost,
} from "../agentRun/agentRunDelegationScope";
import { NativeHarnessRouter } from "../harness/nativeHarnessRouter";
import { createSideTaskAgents, sideTaskAgentRefusal } from "./sideTaskAgents";

const threadId = "00000000-0000-4000-8000-000000000020";
const otherThreadId = "00000000-0000-4000-8000-0000000000ff";
const windowId = "00000000-0000-4000-8000-0000000000f0";
const runId = "00000000-0000-4000-8000-000000000061";
const lead = decodeNativeHarnessSlotCandidate({
  hostId: "00000000-0000-4000-8000-0000000000aa",
  providerInstanceId: "00000000-0000-4000-8000-000000000001",
  modelId: "sonnet",
});
const authority: AgentRunAuthority = {
  filesystem: false,
  shell: false,
  git: false,
  network: false,
  tools: true,
  subagents: true,
  executionPolicy: "plan",
  permissionPersistence: "current-session",
};
const offer = decodeSideTaskOffer({
  id: "00000000-0000-4000-8000-0000000000a1",
  threadId,
  mode: "chat",
  suggestedBy: { providerInstanceId: String(lead.providerInstanceId), modelId: "sonnet" },
  title: "Fix stale install docs",
  reason: "The README still names the removed setup script.",
  prompt: "Update README.md so the install steps match scripts/setup.ts.",
  context: "fresh",
  offeredAt: "2026-09-26T12:00:00.000Z",
});
const task = `${offer.title}\n\n${offer.prompt}`;
const TARGETS: ReturnType<AgentRunDelegationHost["targetsFor"]> = {
  targets: [
    {
      providerInstanceId: String(lead.providerInstanceId),
      modelIds: [String(lead.modelId)],
      displayName: "Sonnet",
      driverKind: "claude",
    },
  ],
  unavailable: [],
};
const offerProjectId = "00000000-0000-4000-8000-0000000000b1";
const liveProjectId = "00000000-0000-4000-8000-0000000000b2";

interface ThreadState {
  /** The offering thread's mode, Chat unless named. */
  mode?: ThreadRoute;
  /** The level the thread runs at now. A text thread's grant reads Plan at every level. */
  level?: AgentRunAuthority["executionPolicy"];
  /** The Project the thread is in now. */
  projectId?: string;
  paused?: boolean;
  /** The thread has read outside content at a level that gates its helpers. */
  outsideContent?: boolean;
  /** Its person already answered the outside-content question for the thread. */
  answered?: boolean;
  agentsOff?: boolean;
  windowUnauthorized?: boolean;
}

/**
 * A host that admits whatever passes its gates, with the gates read from
 * `state` the way the wiring reads them from sessions, marks and settings.
 */
function hostFor(state: ThreadState = {}) {
  const commands: Array<Extract<AgentRunCommand, { readonly kind: "request-agent-run" }>> = [];
  const runs = new Map<string, AgentRun>();
  const mode = state.mode ?? "chat";
  const live: AgentRunAuthority = { ...authority, executionPolicy: state.level ?? "plan" };
  /** The Projects the host was asked for targets in. */
  const targetProjects: Array<string | undefined> = [];
  const record = vi.fn<AgentRunDelegationHost["standingAnswers"]["record"]>(() => {
    state.answered = true;
  });
  const start = vi.fn((id: AgentRun["id"]) => {
    const run = [...runs.values()].find((candidate) => candidate.id === id);
    if (run === undefined) throw new Error("Started a run that was never admitted.");
    return { kind: "run-updated" as const, run: { ...run, lifecycleStatus: "starting" as const } };
  });
  const admission: AgentRunControlAdmissionDependencies = {
    persistence: { getByRequestId: (requestId) => runs.get(String(requestId)) },
    orchestration: {
      admit: (input) => {
        commands.push(input.command);
        const run = {
          id: runId,
          requestId: input.command.requestId,
          parentThreadId: threadId,
          lifecycleStatus: "queued",
          version: 1,
          task: input.command.task,
          routingReceipt: input.command.routingReceipt,
        } as unknown as AgentRun;
        runs.set(String(input.command.requestId), run);
        return { kind: "run-accepted", run };
      },
    },
    settings: {
      current: () => ({ creationPosture: state.agentsOff === true ? "off" : "automatic" }),
    },
    providerReadiness: { isReady: () => true },
    uuid: () => "00000000-0000-4000-8000-000000000099",
    authorizeCreation: () =>
      state.windowUnauthorized === true
        ? undefined
        : {
            parentMode: mode,
            parentAuthority: live,
            liveAuthority: live,
            workspaceParent: { threadId, mode },
            parentRoute: {
              providerInstanceId: lead.providerInstanceId,
              modelId: lead.modelId,
              ...(state.projectId === undefined ? {} : { projectId: state.projectId }),
            },
          },
    nativeEvidence: () => ({
      claimedNativeSupport: "unsupported",
      workspace: false,
      authority: false,
      observability: false,
      cancellation: false,
      steering: false,
      recovery: false,
    }),
    parentContext: {
      resolve: () => [decodeProviderContextBlock({ kind: "user-message", text: "What was said." })],
    },
  };
  const host: AgentRunDelegationHost = {
    admission,
    targetsFor: (projectId) => {
      targetProjects.push(projectId === undefined ? undefined : String(projectId));
      return TARGETS;
    },
    shieldReviewsAsAuto: () => false,
    router: new NativeHarnessRouter({
      store: {
        host: () =>
          ({
            configuration: {
              slots: [{ id: "default", candidates: [lead] }],
              jobSlots: [{ job: "researcher", slotId: "default" }],
            },
            version: 1,
            updatedAt: "2026-10-03T10:00:00.000Z",
          }) as never,
        projectOverride: () => undefined,
      },
      isReady: () => true,
      now: () => Date.parse("2026-10-03T10:00:00.000Z"),
    }),
    coordinatorModelRoles: () => undefined,
    unnamedHelperModel: () => ({ kind: "thread-model" }),
    modelRoles: () => [],
    recordRouteDecision: () => undefined,
    parentPaused: () => state.paused === true,
    outsideContentGatesHelpers: () => state.outsideContent === true,
    standingAnswers: { covers: () => state.answered === true, record },
  };
  const orchestration = { start } as never;
  const persistence = {
    getById: (id: unknown) => [...runs.values()].find((run) => String(run.id) === String(id)),
    getByRequestId: (requestId: string) => runs.get(requestId),
  };
  const agents = createSideTaskAgents({
    admission,
    gatesFor: (scope) => agentRunDelegationGates(host, scope),
    orchestration,
    runs: persistence,
  });
  const startFromCard = (
    input: {
      readonly allowOutsideContent?: boolean;
      readonly includeConversation?: boolean;
      /** The Project the offer was made in, which the thread may have left since. */
      readonly offeredInProject?: string;
    } = {},
  ) =>
    agents.startAgent({
      windowId,
      offer: decodeSideTaskOffer({
        ...offer,
        mode,
        ...(input.offeredInProject === undefined ? {} : { projectId: input.offeredInProject }),
      }),
      task,
      includeConversation: input.includeConversation === true,
      allowOutsideContent: input.allowOutsideContent === true,
    });
  /** The same thread's own agent delegating, with no way to ask its person. */
  const delegateAsThreadAgent = () =>
    startAgentRunDelegation(
      {
        ...agentRunDelegationGates(host, { windowId, parentThreadId: threadId, mode }),
        orchestration,
        persistence,
        uuid: () => "00000000-0000-4000-8000-000000000098",
      },
      { task: "Look into it" },
    );
  return {
    agents,
    commands,
    runs,
    record,
    start,
    targetProjects,
    startFromCard,
    delegateAsThreadAgent,
  };
}

describe("the agent a person starts from a side task", () => {
  it("is the offering thread's own delegation: the side task's id as request id, and no role, model or level named", async () => {
    const host = hostFor();

    expect(await host.startFromCard()).toEqual({ kind: "started", runId });
    expect(host.commands).toHaveLength(1);
    expect(host.commands[0]).toMatchObject({
      requestId: offer.id,
      parentThreadId: threadId,
      role: allowedAgentRunRolesForMode("chat")[0],
      task,
    });
    // The route is the one the thread's agent would get: its own lead.
    expect(host.commands[0]?.routingReceipt).toMatchObject({
      selectedProviderInstanceId: lead.providerInstanceId,
      selectedModelId: lead.modelId,
    });
    expect(host.start).toHaveBeenCalledExactlyOnceWith(
      runId,
      1,
      authority,
      expect.objectContaining({ ownerWindowId: windowId }),
    );
  });

  it("finds its run again by the side task's id, under the offering thread only", async () => {
    const fresh = hostFor();
    await fresh.startFromCard();
    expect(fresh.agents.startedAgent({ threadId, sideTaskId: String(offer.id) })).toEqual({
      runId,
      startedWith: "fresh",
    });
    expect(
      fresh.agents.startedAgent({ threadId: otherThreadId, sideTaskId: String(offer.id) }),
    ).toBeUndefined();
    expect(
      fresh.agents.startedAgent({
        threadId,
        sideTaskId: "00000000-0000-4000-8000-0000000000a2",
      }),
    ).toBeUndefined();

    const withConversation = hostFor();
    await withConversation.startFromCard({ includeConversation: true });
    expect(
      withConversation.agents.startedAgent({ threadId, sideTaskId: String(offer.id) }),
    ).toEqual({ runId, startedWith: "fork" });
  });

  it("reads the run's state for its card, and nothing for another thread or a run the host no longer holds", async () => {
    const host = hostFor();
    await host.startFromCard();
    const held = host.runs.get(String(offer.id));
    if (held === undefined) throw new Error("Expected an admitted run.");

    expect(host.agents.agentState({ threadId, runId: held.id })).toEqual({ status: "queued" });
    host.runs.set(String(offer.id), {
      ...held,
      lifecycleStatus: "completed",
      resultDelivery: { outcome: "delivered", settledAt: "2026-09-26T12:05:00.000Z" as never },
    });
    expect(host.agents.agentState({ threadId, runId: held.id })).toEqual({
      status: "completed",
      resultDelivery: "delivered",
    });
    expect(host.agents.agentState({ threadId: otherThreadId, runId: held.id })).toBeUndefined();
    host.runs.clear();
    expect(host.agents.agentState({ threadId, runId: held.id })).toBeUndefined();
  });

  describe("passes the gates the thread's own agent meets", () => {
    it("starts nothing while the thread is paused, as its agent could not", async () => {
      const host = hostFor({ paused: true });

      expect(await host.delegateAsThreadAgent()).toMatchObject({
        status: "refused",
        reason: "session-paused",
      });
      expect(await host.startFromCard({ allowOutsideContent: true })).toEqual({
        kind: "refused",
        reason: "unavailable",
        message: "This thread is paused, so it starts no agent. Resume it, then start again.",
      });
      expect(host.commands).toEqual([]);
      expect(host.record).not.toHaveBeenCalled();
    });

    it("starts nothing while Agents is turned off", async () => {
      const host = hostFor({ agentsOff: true });

      expect(await host.delegateAsThreadAgent()).toMatchObject({
        status: "refused",
        reason: "creation-posture-off",
      });
      expect(await host.startFromCard()).toEqual({
        kind: "refused",
        reason: "unavailable",
        message:
          "Agents are turned off. Turn them on in Settings → Agents & limits → Agents, or do it here.",
      });
      expect(host.commands).toEqual([]);
    });

    it("starts nothing for a window the thread does not authorize", async () => {
      const host = hostFor({ windowUnauthorized: true });

      expect(await host.startFromCard()).toMatchObject({
        kind: "refused",
        reason: "unavailable",
        message: expect.stringContaining("This window cannot start an agent for this thread"),
      });
      expect(host.commands).toEqual([]);
    });

    it("answers a thread that read outside content with its agent's own question, and keeps no answer", async () => {
      const host = hostFor({ outsideContent: true });

      expect(await host.delegateAsThreadAgent()).toMatchObject({
        status: "refused",
        reason: "delegate-tainted",
      });
      expect(await host.startFromCard()).toEqual({
        kind: "refused",
        reason: "outside-content",
        message: MARKED_DELEGATION_QUESTION,
      });
      expect(host.commands).toEqual([]);
      expect(host.record).not.toHaveBeenCalled();
    });

    it("keeps the person's yes as the thread's standing answer, which then covers its own agent too", async () => {
      const host = hostFor({ outsideContent: true });

      expect(await host.startFromCard({ allowOutsideContent: true })).toEqual({
        kind: "started",
        runId,
      });
      expect(host.record).toHaveBeenCalledExactlyOnceWith(threadId, "delegation", true);
      expect(await host.delegateAsThreadAgent()).toMatchObject({ status: "accepted" });
    });

    it("keeps no answer from a yes on a thread the question does not apply to", async () => {
      for (const state of [{}, { outsideContent: true, answered: true }]) {
        const host = hostFor(state);
        expect(await host.startFromCard({ allowOutsideContent: true })).toEqual({
          kind: "started",
          runId,
        });
        expect(host.record).not.toHaveBeenCalled();
      }
    });

    it.each(["work", "code"] as const)(
      "offers no yes on a %s thread in Plan, whose own agent asks nobody",
      async (mode) => {
        const host = hostFor({ mode, level: "plan", outsideContent: true });
        const refused = {
          kind: "refused",
          reason: "unavailable",
          message:
            "This thread has read outside content, and in Plan it cannot be allowed to start agents. Clear it from the Outside content row in Environment, or do it here.",
        };

        expect(await host.delegateAsThreadAgent()).toMatchObject({
          status: "refused",
          reason: "delegate-tainted",
        });
        expect(await host.startFromCard()).toEqual(refused);
        // A yes sent anyway is not taken: nothing is kept and nothing starts.
        expect(await host.startFromCard({ allowOutsideContent: true })).toEqual(refused);
        expect(host.record).not.toHaveBeenCalled();
        expect(host.commands).toEqual([]);
      },
    );

    it.each(["work", "code"] as const)(
      "asks the person of a %s thread above Plan, as its own agent would",
      async (mode) => {
        const host = hostFor({ mode, level: "approval-gated", outsideContent: true });

        expect(await host.startFromCard()).toEqual({
          kind: "refused",
          reason: "outside-content",
          message: MARKED_DELEGATION_QUESTION,
        });
        expect(host.record).not.toHaveBeenCalled();

        await host.startFromCard({ allowOutsideContent: true });
        expect(host.record).toHaveBeenCalledExactlyOnceWith(threadId, "delegation", true);
      },
    );

    it("takes no yes from a window the thread does not authorize", async () => {
      const host = hostFor({ windowUnauthorized: true, outsideContent: true });

      expect(await host.startFromCard({ allowOutsideContent: true })).toMatchObject({
        kind: "refused",
        reason: "unavailable",
        message: expect.stringContaining("This window cannot start an agent for this thread"),
      });
      expect(host.record).not.toHaveBeenCalled();
      expect(host.commands).toEqual([]);
    });

    it("looks for the agent's model in the Project the thread is in now, not the one it was offered in", async () => {
      const moved = hostFor({ projectId: liveProjectId });
      expect(await moved.startFromCard({ offeredInProject: offerProjectId })).toEqual({
        kind: "started",
        runId,
      });
      expect(moved.targetProjects.length).toBeGreaterThan(0);
      expect(new Set(moved.targetProjects)).toEqual(new Set([liveProjectId]));

      const left = hostFor();
      expect(await left.startFromCard({ offeredInProject: offerProjectId })).toEqual({
        kind: "started",
        runId,
      });
      expect(left.targetProjects.length).toBeGreaterThan(0);
      expect(new Set(left.targetProjects)).toEqual(new Set([undefined]));
    });
  });
});

describe("a refused start, in words for the person at the card", () => {
  const asks = { personAnswersOutsideContent: true };
  const refusedFor = (
    reason: string,
    message?: string,
    includeConversation = false,
    ...standing: [Parameters<typeof sideTaskAgentRefusal>[2]?]
  ) =>
    sideTaskAgentRefusal(
      { status: "refused", reason, ...(message === undefined ? {} : { message }) },
      includeConversation,
      standing.length === 0 ? asks : standing[0],
    );

  it.each([
    "creation-posture-off",
    "session-paused",
    "helper-runs-refused",
    "invalid-delegation",
    "delegate-target-unavailable",
    "delegate-picked-model-unavailable",
    "level-above-parent",
    "reviewer-unavailable",
    "unsupported",
    "dependency-not-found",
    "delegate-routing-unavailable",
    "delegate-route-no-eligible-candidate",
    "delegate-route-slot-empty",
    "delegate-route-circuit-open",
    "delegate-route-approval-required",
    "delegate-route-fallback-disabled",
    "unauthorized",
    "unavailable",
    "stale",
    "expired",
    "foreign-thread",
    "foreign-project",
    "parent-checkout",
    "wider-than-parent",
    "unconfirmed",
    "invalid",
    "stale-version",
    "limit-reached",
    "unsupported-transition",
    "posture-rejected",
    "authority-widening",
    "fallback-forbidden",
  ])("writes its own sentence for %s, never the wording meant for the thread's agent", (reason) => {
    const modelFacing = "Subagents are turned off in Settings → Agents & limits → Agents.";
    for (const refusal of [refusedFor(reason), refusedFor(reason, " "), refusedFor(reason, "")]) {
      expect(refusal.reason).toBe("unavailable");
      expect(refusal.message.trim()).toBe(refusal.message);
      expect(refusal.message.length).toBeGreaterThan(0);
      expect(refusal.message.length).toBeLessThanOrEqual(512);
      expect(refusal.message).not.toMatch(/subagent/i);
    }
    if (reason !== "helper-runs-refused" && reason !== "unavailable") {
      expect(refusedFor(reason, modelFacing).message).toBe(refusedFor(reason).message);
    }
  });

  it("passes on the sentence the host already wrote for a person", () => {
    expect(
      refusedFor("helper-runs-refused", "This thread’s profile does not allow starting agents."),
    ).toEqual({
      kind: "refused",
      reason: "unavailable",
      message: "This thread’s profile does not allow starting agents.",
    });
    expect(
      refusedFor("unavailable", "This computer is about to update. Try again in a few minutes.")
        .message,
    ).toBe("This computer is about to update. Try again in a few minutes.");
  });

  it("says the conversation could not be included when that is what was asked", () => {
    expect(refusedFor("invalid-delegation", "The selected parent inputs exceed…", true)).toEqual({
      kind: "refused",
      reason: "unavailable",
      message:
        "This conversation could not be included for the agent. Start it without the conversation, or do it here.",
    });
    expect(refusedFor("invalid-delegation").message).toBe(
      "An agent could not be started for this side task. Try again, or do it here.",
    );
  });

  it("answers outside content with the one question, whatever the delegation said", () => {
    expect(refusedFor("delegate-tainted", "This thread has taken in outside content…")).toEqual({
      kind: "refused",
      reason: "outside-content",
      message: MARKED_DELEGATION_QUESTION,
    });
  });

  it("puts no question where the thread's own agent could ask nobody", () => {
    const inPlan = refusedFor(
      "delegate-tainted",
      "This thread has taken in outside content…",
      false,
      {
        personAnswersOutsideContent: false,
      },
    );
    expect(inPlan.reason).toBe("unavailable");
    expect(inPlan.message).toMatch(/^This thread has read outside content, and in Plan/);
    expect(inPlan.message).not.toBe(MARKED_DELEGATION_QUESTION);

    const noWindow = refusedFor("delegate-tainted", undefined, false, undefined);
    expect(noWindow.reason).toBe("unavailable");
    expect(noWindow.message).toMatch(/^This window cannot start an agent for this thread/);
  });
});
