import { describe, expect, it, vi } from "vitest";
import type { AgentRun, ProviderRuntimeEvent } from "@octant/contracts";
import { effectiveAgentRunExecutionTarget } from "@octant/domain";
import { createAgentRunInteractions } from "./agentRunInteractions";
import type { NativeHarnessApprovalStore } from "../harness/nativeHarnessApprovals";
import type { NativeHarnessQuestionStore } from "../harness/nativeHarnessQuestions";

const run: AgentRun = {
  id: "11111111-1111-4111-8111-111111111111" as never,
  requestId: "22222222-2222-4222-8222-222222222222" as never,
  parentThreadId: "33333333-3333-4333-8333-333333333333" as never,
  depth: 0,
  role: "implementation",
  task: "Run the focused tests",
  creationPosture: "automatic",
  executionKind: "octant-managed",
  lifecycleStatus: "running",
  authority: {
    filesystem: true,
    shell: true,
    git: true,
    network: false,
    tools: true,
    subagents: false,
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
  },
  routingReceipt: {
    executionResolution: {
      providerInstanceId: "55555555-5555-4555-8555-555555555555" as never,
      modelId: "worker-model" as never,
      hostId: "local" as never,
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      effectivePermissions: {
        filesystem: true,
        shell: true,
        git: true,
        network: false,
        tools: true,
        subagents: false,
      },
      source: "project-default",
      fallbackChain: ["project-default"],
      downgradeReasons: [],
    },
    selectedExecutionKind: "octant-managed",
    attemptedExecutionKind: "octant-managed",
    selectedProviderInstanceId: "55555555-5555-4555-8555-555555555555" as never,
    selectedModelId: "worker-model" as never,
    fallbackCandidates: [],
    capabilityDegradations: [],
    contextSnapshotId: "66666666-6666-4666-8666-666666666666" as never,
    effectiveAuthorityDigest: "bounded-child",
    usageQuality: "unavailable",
    hostId: "local" as never,
    mode: "code",
  },
  workspaceReceipt: {
    kind: "code-worktree",
    mode: "code",
    projectId: "77777777-7777-4777-8777-777777777777" as never,
    checkoutRoot: "/parent",
    worktreeRoot: "/child",
    verified: true,
  },
  resultAcknowledgement: { required: false, acknowledged: false },
  version: 2 as never,
  createdAt: "2026-10-03T00:00:00.000Z" as never,
  updatedAt: "2026-10-03T00:00:00.000Z" as never,
};
const eventFacts = {
  instanceId: run.routingReceipt.selectedProviderInstanceId,
  sessionId: "99999999-9999-4999-8999-999999999999" as never,
  sequence: 1,
  correlationId: "88888888-8888-4888-8888-888888888888" as never,
  occurredAt: run.createdAt,
};
const event: Extract<ProviderRuntimeEvent, { kind: "approval-request" }> = {
  ...eventFacts,
  kind: "approval-request",
  requestId: "approval-1",
  action: "shell",
  description: "bun run test",
};
const parentLead = () => ({
  hostId: run.routingReceipt.hostId,
  providerInstanceId: run.routingReceipt.selectedProviderInstanceId,
  modelId: run.routingReceipt.selectedModelId,
});

describe("a child under a parent Octant Shield reviews", () => {
  const shieldDecision = (verdict: "allow" | "ask" | "deny") => ({
    reviewer: "octant-shield" as const,
    verdict,
    stage: "model" as const,
    reason: `Shield said ${verdict}.`,
    latencyMs: 1,
    decidedAt: "2026-10-31T00:00:00.000Z" as never,
  });
  const interactionsWith = (verdict: "allow" | "ask" | "deny" | undefined, tainted = false) => {
    const ask = vi.fn<NativeHarnessApprovalStore["ask"]>(async () => "approved");
    const recordReviewed = vi.fn();
    const review = vi.fn(async () => (verdict === undefined ? undefined : shieldDecision(verdict)));
    const shown = vi.fn();
    const interactions = createAgentRunInteractions({
      parentLead,
      parentAuthority: () => run.authority,
      getById: () => run,
      approvals: { ask, recordReviewed },
      questions: { ask: vi.fn() },
      shield: () => ({ review, recordOnTranscript: shown }),
      childTainted: () => tainted,
      childWatcherLabels: () => (tainted ? ["hidden-text" as const] : []),
    });
    return { interactions, ask, recordReviewed, review, shown };
  };
  const toolCall = {
    toolName: "bash" as const,
    summary: "bash: bun run test",
    approvalClass: "shell-commands",
    freshConfirmation: false,
    callId: "call-1",
    arguments: { command: "bun run test" },
  };

  it("inherits the parent's reviewer for its own tools, judged in its own worktree", async () => {
    const { interactions, ask, recordReviewed, review, shown } = interactionsWith("allow", true);
    const signal = new AbortController().signal;
    expect(await interactions.toolsFor(run).approvals?.({ ...toolCall, signal })).toBe("approved");
    expect(review).toHaveBeenCalledWith({
      threadId: String(run.parentThreadId),
      boundRoot: "/child",
      call: expect.objectContaining({ command: "bun run test", workingDirectory: "/child" }),
      alsoTainted: true,
      alsoWatcherLabels: ["hidden-text"],
      runtime: effectiveAgentRunExecutionTarget(run.routingReceipt),
      signal,
    });
    expect(ask).not.toHaveBeenCalled();
    expect(recordReviewed).toHaveBeenCalledWith(
      expect.objectContaining({ source: expect.objectContaining({ runId: run.id }) }),
      expect.objectContaining({ verdict: "allow" }),
    );
    expect(shown).toHaveBeenCalledOnce();
  });

  it("takes the reviewer's allow of a child's provider prompt as an allow of that action", async () => {
    const reviewed = interactionsWith("allow");
    const signal = new AbortController().signal;
    expect(await reviewed.interactions.approve({ run, event, signal })).toBe(true);
    expect(reviewed.ask).not.toHaveBeenCalled();

    const asked = interactionsWith("ask");
    expect(await asked.interactions.approve({ run, event, signal })).toBe(true);
    expect(asked.ask).toHaveBeenCalledOnce();
  });

  it("refuses a child's provider prompt Shield denies, without asking the person", async () => {
    const { interactions, ask } = interactionsWith("deny");
    expect(await interactions.approve({ run, event, signal: new AbortController().signal })).toBe(
      false,
    );
    expect(ask).not.toHaveBeenCalled();
  });

  it.each([
    ["an ask its runtime marks as the person's alone", { requiresUser: true }],
    ["a change of level", { levelChange: { kind: "exit-plan" as const, plan: "Do the work." } }],
  ])("puts %s to the person, whatever a reviewer would say", async (_name, marked) => {
    for (const verdict of ["allow", "deny"] as const) {
      const { interactions, ask, recordReviewed, review } = interactionsWith(verdict);
      const signal = new AbortController().signal;
      expect(
        await interactions.approve({ run, event: { ...event, ...marked }, strict: true, signal }),
      ).toBe(true);
      expect(review).not.toHaveBeenCalled();
      expect(recordReviewed).not.toHaveBeenCalled();
      expect(ask).toHaveBeenCalledOnce();
      expect(ask.mock.calls[0]?.[0]).not.toHaveProperty("shield");
    }
  });

  it("hands what Shield escalates to the person on the parent thread", async () => {
    const { interactions, ask } = interactionsWith("ask");
    await interactions
      .toolsFor(run)
      .approvals?.({ ...toolCall, signal: new AbortController().signal });
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: run.parentThreadId,
        shield: expect.objectContaining({ verdict: "ask" }),
      }),
    );
  });
});

describe("what a child's card says its provider wants to do", () => {
  const says = async (
    asked: Pick<typeof event, "action" | "description" | "levelChange">,
    call?: { readonly tool: string; readonly input: string },
  ) => {
    const ask = vi.fn<NativeHarnessApprovalStore["ask"]>(async () => "approved");
    await createAgentRunInteractions({
      parentLead,
      parentAuthority: () => run.authority,
      getById: () => run,
      approvals: { ask },
      questions: { ask: vi.fn() },
    }).approve({
      run,
      event: { ...event, ...asked },
      ...(call === undefined ? {} : { call }),
      signal: new AbortController().signal,
    });
    const { summary, approvalClass } = ask.mock.calls[0]?.[0] ?? {};
    return { summary, kind: approvalClass };
  };
  const command = JSON.stringify({ command: "rm -rf dist && ls /child/src" });

  it.each([
    [
      "Codex",
      { action: "command", description: "Approval is required for this action." },
      { tool: "command", input: command },
      "Command · rm -rf dist && ls …/child/src",
      "child-command",
    ],
    [
      "Codex, on files",
      { action: "file change", description: "Approval is required for this action." },
      {
        tool: "file change",
        input: JSON.stringify({ paths: ["/child/src/app.ts", "/child/src/old.ts"] }),
      },
      "File change · src/app.ts, src/old.ts",
      "child-file-change",
    ],
    [
      "Claude Code",
      { action: "Bash", description: "Claude requests permission to use Bash." },
      { tool: "Bash", input: command },
      "Bash · rm -rf dist && ls …/child/src",
      "child-command",
    ],
    [
      "Claude Code, on a file",
      { action: "Write", description: "Claude requests permission to use Write." },
      { tool: "Write", input: JSON.stringify({ file_path: "/child/src/app.ts" }) },
      "Write · src/app.ts",
      "child-file-change",
    ],
  ])(
    "names the whole call %s asks about, and what kind of act it is",
    async (_provider, asked, call, summary, kind) => {
      expect(await says(asked, call)).toEqual({ summary, kind });
    },
  );

  it("keeps the provider's own sentence where the call names nothing, and says when a long call was cut", async () => {
    const plain = { action: "file change", description: "Approval is required for this action." };
    expect(await says(plain)).toEqual({
      summary: "file change: Approval is required for this action.",
      kind: "child-file-change",
    });
    const long = JSON.stringify({ command: `echo ${"a".repeat(9_000)}` });
    const { summary: cut } = await says(
      { ...plain, action: "command" },
      { tool: "command", input: long },
    );
    expect(cut).toHaveLength(2_000);
    expect(cut?.endsWith(" [truncated]")).toBe(true);
  });

  it("tells a change of access level from a call", async () => {
    const asked = { action: "ExitPlanMode", description: "Claude asks to leave Plan." };
    expect(await says({ ...asked, levelChange: { kind: "exit-plan" } })).toEqual({
      summary: "Claude asks to leave Plan.",
      kind: "child-level-change",
    });
  });
});

describe("a child whose runtime can keep an answer for its session", () => {
  const onlyAlways = { ...event, sessionAnswer: "only" as const };
  const offered = {
    ...event,
    sessionAnswer: "offered" as const,
    sessionDescription: "Change a file. A longer yes holds.",
  };
  const interactionsWith = (options: {
    readonly keepsAnswers?: () => boolean;
    readonly forSession?: true;
    readonly verdict?: "allow" | "deny";
  }) => {
    const ask = vi.fn<NativeHarnessApprovalStore["ask"]>(async () => "approved");
    const askAgentAction = vi.fn<NativeHarnessApprovalStore["askAgentAction"]>(async () => ({
      outcome: "approved",
      ...(options.forSession === undefined ? {} : { forSession: true }),
    }));
    const recordReviewed = vi.fn();
    const recordOnTranscript = vi.fn();
    const { verdict } = options;
    const review = vi.fn(async () =>
      verdict === undefined
        ? undefined
        : {
            reviewer: "octant-shield" as const,
            verdict,
            stage: "model" as const,
            reason: `Shield said ${verdict}.`,
            latencyMs: 1,
            decidedAt: "2026-10-31T00:00:00.000Z" as never,
          },
    );
    const interactions = createAgentRunInteractions({
      parentLead,
      parentAuthority: () => run.authority,
      getById: () => run,
      approvals: { ask, askAgentAction, recordReviewed },
      questions: { ask: vi.fn() },
      shield: () => ({ review, recordOnTranscript }),
      childTainted: () => false,
      ...(options.keepsAnswers === undefined ? {} : { keepsAnswers: options.keepsAnswers }),
    });
    const approve = (strict?: boolean, asked: typeof onlyAlways | typeof offered = onlyAlways) =>
      interactions.approve({
        run,
        event: asked,
        ...(strict === undefined ? {} : { strict }),
        signal: new AbortController().signal,
      });
    return { approve, ask, askAgentAction, recordReviewed, recordOnTranscript, review };
  };
  const unreadable = (): boolean => {
    throw new Error("settings unavailable");
  };

  const oneAction: ReadonlyArray<
    readonly [string, boolean | undefined, (() => boolean) | undefined]
  > = [
    ["the session runs under Strict", true, () => true],
    ["nobody says how the session runs", undefined, () => true],
    ["answers cover one action at a time", false, () => false],
    ["nobody says how long answers last", false, undefined],
    ["the setting cannot be read", false, unreadable],
  ];
  it.each(oneAction)("asks nobody where %s", async (_name, strict, keepsAnswers) => {
    const child = interactionsWith({
      verdict: "allow",
      ...(keepsAnswers === undefined ? {} : { keepsAnswers }),
    });
    expect(await child.approve(strict)).toBe("only-for-session");
    expect(child.review).not.toHaveBeenCalled();
    expect(child.recordReviewed).not.toHaveBeenCalled();
    expect(child.ask).not.toHaveBeenCalled();
    expect(child.askAgentAction).not.toHaveBeenCalled();
  });

  it("asks for the longer answer where one can be kept, and says when the person chose it", async () => {
    let keeps = true;
    const child = interactionsWith({ keepsAnswers: () => keeps, forSession: true });
    expect(await child.approve(false)).toBe("for-session");
    expect(child.ask).not.toHaveBeenCalled();
    const asked = child.askAgentAction.mock.calls[0]?.[0].sessionAnswer;
    expect(asked?.offer).toBe("only");
    // Read again at the answer, since the setting can change while it waits.
    expect(asked?.kept()).toBe(true);
    keeps = false;
    expect(asked?.kept()).toBe(false);
  });

  it("offers the longer answer beside Allow once, and says what it adds only while it can be kept", async () => {
    let keeps = true;
    const child = interactionsWith({ keepsAnswers: () => keeps, forSession: true });
    expect(await child.approve(false, offered)).toBe("for-session");
    const asked = child.askAgentAction.mock.calls[0]?.[0];
    expect(asked?.sessionAnswer.offer).toBe("offered");
    expect(asked?.summary).toBe(`${event.action}: ${offered.sessionDescription}`);
    expect(asked?.sessionAnswer.kept()).toBe(true);
    keeps = false;
    expect(asked?.sessionAnswer.kept()).toBe(false);
  });

  it.each([
    ["Strict", true, true],
    ["One action at a time", false, false],
  ] as const)(
    "asks about the one action, with no longer answer, at %s",
    async (_where, strict, keeps) => {
      const child = interactionsWith({ keepsAnswers: () => keeps });
      expect(await child.approve(strict, offered)).toBe(true);
      expect(child.askAgentAction).not.toHaveBeenCalled();
      expect(child.ask).toHaveBeenCalledWith(
        expect.objectContaining({ summary: `${event.action}: ${event.description}` }),
      );
      expect(child.ask.mock.calls[0]?.[0]).not.toHaveProperty("sessionAnswer");
    },
  );

  it("takes a reviewer's allow of an ask with a one-call allow as that one action", async () => {
    const child = interactionsWith({ keepsAnswers: () => true, verdict: "allow" });
    expect(await child.approve(false, offered)).toBe(true);
    expect(child.recordReviewed).toHaveBeenCalledOnce();
    expect(child.askAgentAction).not.toHaveBeenCalled();
  });

  it("hands a reviewer's allow, which covers one call, to the person, and keeps a reviewer's deny", async () => {
    const allowed = interactionsWith({ keepsAnswers: () => true, verdict: "allow" });
    await allowed.approve(false);
    expect(allowed.recordReviewed).not.toHaveBeenCalled();
    expect(allowed.recordOnTranscript).not.toHaveBeenCalled();
    expect(allowed.askAgentAction).toHaveBeenCalledOnce();
    expect(allowed.askAgentAction.mock.calls[0]?.[0]).not.toHaveProperty("shield");

    const denied = interactionsWith({ keepsAnswers: () => true, verdict: "deny" });
    expect(await denied.approve(false)).toBe(false);
    expect(denied.recordOnTranscript).toHaveBeenCalledOnce();
    expect(denied.askAgentAction).not.toHaveBeenCalled();
  });
});

describe("a helper that recorded Octant Shield as its reviewer", () => {
  const reviewedRun: AgentRun = {
    ...run,
    authority: { ...run.authority, reviewer: "octant-shield" },
  };
  const interactionsUnder = (parentAuthority: AgentRun["authority"], shieldAnswers = true) => {
    const ask = vi.fn<NativeHarnessApprovalStore["ask"]>(async () => "approved");
    const review = vi.fn(async () => ({
      reviewer: "octant-shield" as const,
      verdict: "allow" as const,
      stage: "model" as const,
      reason: "Shield said allow.",
      latencyMs: 1,
      decidedAt: "2026-10-31T00:00:00.000Z" as never,
    }));
    const interactions = createAgentRunInteractions({
      parentLead,
      parentAuthority: () => parentAuthority,
      getById: () => reviewedRun,
      approvals: { ask, recordReviewed: vi.fn() },
      questions: { ask: vi.fn() },
      shield: () => ({
        review,
        recordOnTranscript: vi.fn(),
        reviewsAsAuto: () => shieldAnswers,
      }),
      childTainted: () => false,
      childWatcherLabels: () => [],
    });
    return { interactions, ask, review };
  };

  it("is reviewed by Shield as at Auto under a parent at Full access", async () => {
    const { interactions, ask, review } = interactionsUnder({
      ...run.authority,
      executionPolicy: "full-access",
    });
    expect(
      await interactions.approve({
        run: reviewedRun,
        event,
        signal: new AbortController().signal,
      }),
    ).toBe(true);
    // Shield is judged on the helper's own runtime, not the parent's.
    expect(review).toHaveBeenCalledWith(
      expect.objectContaining({
        asAuto: true,
        runtime: effectiveAgentRunExecutionTarget(reviewedRun.routingReceipt),
      }),
    );
    expect(ask).not.toHaveBeenCalled();
  });

  it("is neither reviewed nor asked about once its parent ranks below Auto", async () => {
    const { interactions, ask, review } = interactionsUnder(run.authority);
    expect(
      await interactions.approve({
        run: reviewedRun,
        event,
        signal: new AbortController().signal,
      }),
    ).toBe(false);
    expect(interactions.isCurrent(reviewedRun)).toBe(false);
    expect(review).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  });

  it("stops, rather than asking its person, once Shield would no longer answer for its parent", async () => {
    // The person chose the provider's own reviewer, or Shield cannot run.
    const { interactions, ask, review } = interactionsUnder(
      { ...run.authority, executionPolicy: "full-access" },
      false,
    );
    expect(
      await interactions.approve({
        run: reviewedRun,
        event,
        signal: new AbortController().signal,
      }),
    ).toBe(false);
    expect(interactions.isCurrent(reviewedRun)).toBe(false);
    expect(review).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("managed child interactions", () => {
  it("allows reviewing a waiting child's session without allowing that child to execute", () => {
    let live: AgentRun = { ...run, lifecycleStatus: "waiting" };
    const interactions = createAgentRunInteractions({
      parentLead,
      parentAuthority: () => run.authority,
      getById: () => live,
      approvals: { ask: vi.fn() },
      questions: { ask: vi.fn() },
    });
    expect(interactions.canReviewSession(run)).toBe(true);
    expect(interactions.isCurrent(run)).toBe(false);
    live = { ...live, lifecycleStatus: "completed" };
    expect(interactions.canReviewSession(run)).toBe(false);
  });
  it.each(["provider", "octant"])(
    "refuses a pending %s approval after the parent changes to Plan",
    async (harness) => {
      let parentAuthority = run.authority;
      const ask = vi.fn<NativeHarnessApprovalStore["ask"]>(async () => {
        parentAuthority = { ...run.authority, executionPolicy: "plan", shell: false, git: false };
        return "approved";
      });
      const interactions = createAgentRunInteractions({
        parentLead,
        parentAuthority: () => parentAuthority,
        getById: () => run,
        approvals: { ask },
        questions: { ask: vi.fn() },
      });
      const signal = new AbortController().signal;
      const approve = () =>
        harness === "provider"
          ? interactions.approve({ run, event, signal })
          : interactions.toolsFor(run).approvals?.({
              toolName: "bash",
              summary: "bun run test",
              approvalClass: "shell-commands",
              freshConfirmation: false,
              callId: "call-1",
              signal,
            });
      expect(await approve()).toBe(harness === "provider" ? false : "cancelled");
      expect(interactions.isCurrent(run)).toBe(false);
      await approve();
      expect(ask).toHaveBeenCalledOnce();
    },
  );

  it("attributes provider and Octant tool approvals to the same parent without widening the grant", async () => {
    const approval = vi.fn<NativeHarnessApprovalStore["ask"]>(async () => "approved");
    const interactions = createAgentRunInteractions({
      parentLead,
      parentAuthority: () => run.authority,
      getById: () => run,
      approvals: { ask: approval },
      questions: { ask: vi.fn() },
      providerName: () => "Configured provider",
    });
    const signal = new AbortController().signal;
    expect(await interactions.approve({ run, event, signal })).toBe(true);
    expect(
      await interactions.toolsFor(run).approvals?.({
        toolName: "bash",
        summary: "bun run test",
        approvalClass: "shell-commands",
        freshConfirmation: false,
        callId: "call-1",
        signal,
      }),
    ).toBe("approved");
    for (const call of approval.mock.calls) {
      expect(call[0]).toMatchObject({
        threadId: run.parentThreadId,
        mode: "code",
        source: {
          runId: run.id,
          providerInstanceId: run.routingReceipt.selectedProviderInstanceId,
          modelId: "worker-model",
        },
        signal,
      });
    }
    expect(approval).toHaveBeenCalledTimes(2);
  });

  it("refuses Plan prompts and does not deliver a decision after cancellation or an authority change", async () => {
    let live: AgentRun | undefined = run;
    const controller = new AbortController();
    const approval = vi.fn(async () => {
      live = { ...run, lifecycleStatus: "cancelled" };
      return "approved" as const;
    });
    const interactions = createAgentRunInteractions({
      parentLead,
      parentAuthority: () => run.authority,
      getById: () => live,
      approvals: { ask: approval },
      questions: { ask: vi.fn() },
    });
    expect(await interactions.approve({ run, event, signal: controller.signal })).toBe(false);
    expect(approval).toHaveBeenCalledTimes(1);
    live = { ...run, authority: { ...run.authority, executionPolicy: "plan" } };
    expect(await interactions.approve({ run: live, event, signal: controller.signal })).toBe(false);
    expect(await interactions.approve({ run, event, signal: controller.signal })).toBe(false);
    controller.abort();
    live = run;
    expect(await interactions.approve({ run, event, signal: controller.signal })).toBe(false);
    expect(approval).toHaveBeenCalledTimes(1);
  });

  it("forwards a child's question and drops an answer when that child no longer runs", async () => {
    let live: AgentRun | undefined = run;
    const question = vi.fn<NativeHarnessQuestionStore["ask"]>(async () => ({
      status: "answered",
      answer: "SQLite",
      questionId: "77777777-7777-4777-8777-777777777778" as never,
    }));
    const interactions = createAgentRunInteractions({
      parentLead,
      parentAuthority: () => run.authority,
      getById: () => live,
      approvals: { ask: vi.fn() },
      questions: { ask: question },
    });
    const input = {
      run,
      signal: new AbortController().signal,
      event: {
        ...eventFacts,
        kind: "user-input-request",
        requestId: "question-1",
        prompt: "Which database?",
        options: [{ label: "SQLite" }],
      } satisfies Extract<ProviderRuntimeEvent, { kind: "user-input-request" }>,
    };
    expect(await interactions.askUser(input)).toBe("SQLite");
    expect(question).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: run.parentThreadId,
        prompt: "Which database?",
        options: ["SQLite"],
      }),
    );
    question.mockImplementationOnce(async () => {
      live = undefined;
      return {
        status: "answered",
        answer: "SQLite",
        questionId: "77777777-7777-4777-8777-777777777778" as never,
      };
    });
    expect(await interactions.askUser(input)).toBeUndefined();
  });

  it("asks a provider child's whole question set on its parent as one questionnaire", async () => {
    const response = JSON.stringify({
      version: 1,
      answers: [
        { questionId: "q0", selectedOptionIds: ["o0"] },
        { questionId: "q1", selectedOptionIds: ["o0", "o1"] },
      ],
    });
    const question = vi.fn<NativeHarnessQuestionStore["ask"]>(async () => ({
      status: "answered",
      answer: response,
      questionId: "77777777-7777-4777-8777-777777777780" as never,
    }));
    const interactions = createAgentRunInteractions({
      parentLead,
      parentAuthority: () => run.authority,
      getById: () => run,
      approvals: { ask: vi.fn() },
      questions: { ask: question },
    });
    const questionnaire = {
      allowComment: false,
      questions: [
        {
          id: "q0",
          header: "Store",
          prompt: "Which database?",
          selection: "single" as const,
          options: [{ id: "o0", label: "SQLite", description: "One file", recommended: true }],
        },
        {
          id: "q1",
          header: "Checks",
          prompt: "Which checks?",
          selection: "multiple" as const,
          options: [
            { id: "o0", label: "Unit" },
            { id: "o1", label: "Smoke" },
          ],
        },
      ],
    };
    const answer = await interactions.askUser({
      run,
      signal: new AbortController().signal,
      event: {
        ...eventFacts,
        kind: "user-input-request",
        requestId: "question-set",
        prompt: "Store · Checks",
        options: [],
        questionnaire,
      },
    });
    expect(answer).toBe(response);
    expect(question).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: "Store · Checks", questionnaire, options: [] }),
    );
  });

  it("asks a child's secret question on its parent as one, so its answer is never journaled", async () => {
    const question = vi.fn<NativeHarnessQuestionStore["ask"]>(async () => ({
      status: "answered",
      answer: "hunter2",
      questionId: "77777777-7777-4777-8777-777777777779" as never,
    }));
    const interactions = createAgentRunInteractions({
      parentLead,
      parentAuthority: () => run.authority,
      getById: () => run,
      approvals: { ask: vi.fn() },
      questions: { ask: question },
    });
    const answer = await interactions.askUser({
      run,
      signal: new AbortController().signal,
      event: {
        ...eventFacts,
        kind: "user-input-request",
        requestId: "question-2",
        prompt: "Database credential?",
        options: [],
        secret: true,
      },
    });
    expect(answer).toBe("hunter2");
    expect(question).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: "Database credential?", secret: true }),
    );
  });
});

it("binds a phone response to the child execution's own admitting scope and current authority", () => {
  let authority: AgentRun["authority"] | undefined = run.authority;
  const interactions = createAgentRunInteractions({
    getById: () => run,
    parentAuthority: () => authority,
    parentLead,
    requestOwner: () => "phone-a",
    approvals: { ask: vi.fn() },
    questions: { ask: vi.fn() },
  });
  const input = {
    runId: String(run.id),
    parentThreadId: String(run.parentThreadId),
    deviceId: "phone-a",
  };
  expect(interactions.mayAnswerFromDevice(input)).toBe(true);
  expect(interactions.mayAnswerFromDevice({ ...input, deviceId: "phone-b" })).toBe(false);
  expect(interactions.mayAnswerFromDevice({ ...input, parentThreadId: "another-parent" })).toBe(
    false,
  );
  authority = undefined;
  expect(interactions.mayAnswerFromDevice(input)).toBe(false);
});
