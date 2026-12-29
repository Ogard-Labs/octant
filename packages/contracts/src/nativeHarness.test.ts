import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  MAX_NATIVE_HARNESS_FOLLOW_UPS,
  NATIVE_HARNESS_TOOL_NAMES,
  decodeActivateNativeHarnessFollowUp,
  decodeDecideNativeHarnessApproval,
  decodeNativeHarnessApproval,
  decodeNativeHarnessAdvisorIntervention,
  decodeNativeHarnessCarriedNote,
  decodeNativeHarnessContextReduction,
  decodeNativeHarnessContextRemaining,
  decodeNativeHarnessFollowUpPreview,
  decodeNativeHarnessFollowUpSet,
  decodeNativeHarnessToolArguments,
  decodeNativeHarnessSession,
  decodeNativeHarnessSessionCommand,
  decodeNativeHarnessToolResultBounds,
  decodeNativeHarnessTurnRecord,
  NativeHarnessChildRequestsView,
  NativeHarnessSessionView,
} from "./nativeHarness";
import { decodeHostAnswer } from "./hostAnswer";
import { decodeNativeHarnessTranscriptCompacted } from "./nativeHarnessTranscript";

const at = "2026-09-05T10:00:00.000Z";
const later = "2026-09-05T10:00:05.000Z";
const session = "00000000-0000-4000-8000-000000000010";
const turn = "00000000-0000-4000-8000-000000000011";
const lead = {
  hostId: "00000000-0000-4000-8000-0000000000aa",
  providerInstanceId: "00000000-0000-4000-8000-000000000001",
  modelId: "frontier-large",
};

describe("native harness tools", () => {
  it("requires an explicit opt-in to continue a restart-interrupted session", () => {
    const command = {
      kind: "resume-native-harness-session",
      sessionId: session,
      expectedVersion: 4,
    };
    expect(decodeNativeHarnessSessionCommand(command)).toEqual(command);
    expect(decodeNativeHarnessSessionCommand({ ...command, continueInterrupted: true })).toEqual({
      ...command,
      continueInterrupted: true,
    });
    expect(() =>
      decodeNativeHarnessSessionCommand({ ...command, continueInterrupted: false }),
    ).toThrow();
  });

  it("offers the nine working tools, the three harness reads, the question, the goal tools, skills, and diagnostics", () => {
    expect(NATIVE_HARNESS_TOOL_NAMES.length).toBe(17);
    expect(NATIVE_HARNESS_TOOL_NAMES).toContain("journal-lookup");
    // A lookup names only a message number; it can never point at another thread.
    expect(() =>
      decodeNativeHarnessToolArguments("journal-lookup", { from: 0, threadId: "other" }),
    ).toThrow();
    expect(NATIVE_HARNESS_TOOL_NAMES).toContain("goal-check");
    // A check command must fit whole in the approval a person reads.
    expect(() =>
      decodeNativeHarnessToolArguments("goal", {
        operation: "set-criteria",
        criteria: [{ text: "Long", check: "x".repeat(201) }],
      }),
    ).toThrow();
    expect(NATIVE_HARNESS_TOOL_NAMES).toContain("edit");
    expect(NATIVE_HARNESS_TOOL_NAMES).toContain("context-remaining");
    // A skill call only names a skill to read; it has no way to ask for more.
    expect(() =>
      decodeNativeHarnessToolArguments("skill", { operation: "load", name: "x", enable: true }),
    ).toThrow();
    expect(() => decodeNativeHarnessToolArguments("skill", { operation: "install" })).toThrow();
  });

  it("a truncated tool result always says how much was omitted and where to continue", () => {
    expect(
      decodeNativeHarnessToolResultBounds({
        truncated: true,
        returnedBytes: 4096,
        omittedBytes: 12000,
        nextOffset: 4096,
      }).truncated,
    ).toBe(true);
    expect(() =>
      decodeNativeHarnessToolResultBounds({ truncated: true, returnedBytes: 4096 }),
    ).toThrow();
    expect(() =>
      decodeNativeHarnessToolResultBounds({
        truncated: false,
        returnedBytes: 4096,
        omittedBytes: 1,
        nextOffset: 4096,
      }),
    ).toThrow();
  });

  it("context remaining is what the planner measured, never more than the budget", () => {
    const remaining = decodeNativeHarnessContextRemaining({
      safeInputBudgetTokens: 150_000,
      usedTokens: 90_000,
      remainingTokens: 60_000,
      confidence: "high",
      source: "capacity-planner",
      measuredAt: at,
    });
    expect(remaining.remainingTokens).toBe(60_000);
    expect(() =>
      decodeNativeHarnessContextRemaining({
        safeInputBudgetTokens: 150_000,
        usedTokens: 160_000,
        remainingTokens: 0,
        confidence: "high",
        source: "capacity-planner",
        measuredAt: at,
      }),
    ).toThrow();
    expect(() =>
      decodeNativeHarnessContextRemaining({
        safeInputBudgetTokens: 150_000,
        usedTokens: 90_000,
        remainingTokens: 70_000,
        confidence: "high",
        source: "capacity-planner",
        measuredAt: at,
      }),
    ).toThrow();
  });
});

describe("native harness context reduction", () => {
  it("a carried note must anchor to a plan step, evidence, artifact, or file hash", () => {
    expect(
      decodeNativeHarnessCarriedNote({
        claim: "Auth middleware now rejects expired tokens.",
        anchor: {
          kind: "file-hash",
          path: "apps/server/src/auth.ts",
          sha256: "a".repeat(64),
        },
      }).anchor.kind,
    ).toBe("file-hash");
    expect(() => decodeNativeHarnessCarriedNote({ claim: "We fixed auth." })).toThrow();
    expect(() =>
      decodeNativeHarnessCarriedNote({
        claim: "We fixed auth.",
        anchor: { kind: "file-hash", path: "x.ts", sha256: "not-a-hash" },
      }),
    ).toThrow();
  });

  it("a cutover always names its boundary and admits the cache prefix it invalidated", () => {
    const cut = {
      turnId: turn,
      requiredTokens: 210_000,
      windowTokens: 200_000,
      freedTokens: 80_000,
      reducedAt: at,
      kind: "cutover",
      droppedTurns: 12,
      boundary: "tool-call-group",
      cachePrefixInvalidated: true,
      carriedNotes: [],
    };
    expect(decodeNativeHarnessContextReduction(cut).kind).toBe("cutover");
    expect(() =>
      decodeNativeHarnessContextReduction({ ...cut, cachePrefixInvalidated: false }),
    ).toThrow();
  });

  it("a last-resort summary records the slot it ran on and where its text lives", () => {
    const summary = decodeNativeHarnessContextReduction({
      turnId: turn,
      requiredTokens: 210_000,
      windowTokens: 200_000,
      freedTokens: 50_000,
      reducedAt: at,
      kind: "summary",
      summarizedTurns: 30,
      slotId: "smol",
      reference: "content-store://summary/1",
    });
    expect(summary.kind === "summary" && summary.slotId).toBe("smol");
  });
});

describe("native harness turns and sessions", () => {
  const route = {
    job: "lead",
    decidedAt: at,
    rejected: [],
    kind: "primary",
    slotId: "default",
    candidate: lead,
  };

  it("a turn record ends after it starts", () => {
    const record = {
      turnId: turn,
      sessionId: session,
      sequence: 1,
      job: "lead",
      route,
      toolCalls: 3,
      stopReason: "end-of-turn",
      usage: { inputTokens: 1200, outputTokens: 300, cacheReadInputTokens: 1000 },
      startedAt: at,
      endedAt: later,
    };
    expect(decodeNativeHarnessTurnRecord(record).stopReason).toBe("end-of-turn");
    expect(() =>
      decodeNativeHarnessTurnRecord({ ...record, startedAt: later, endedAt: at }),
    ).toThrow();
  });

  it("still reads a turn record and an approval that name the retired delegate tool", () => {
    // `octant_agents` is now the one child-run tool, so the harness offers no
    // `delegate`; what a journal recorded of it must still replay.
    expect(NATIVE_HARNESS_TOOL_NAMES).not.toContain("delegate");
    const call = { name: "delegate", summary: "delegate: start", status: "ok", durationMs: 4, at };
    const record = {
      turnId: turn,
      sessionId: session,
      sequence: 1,
      job: "lead",
      route,
      toolCalls: 1,
      tools: [call],
      stopReason: "end-of-turn",
      usage: { inputTokens: 1, outputTokens: 1 },
      startedAt: at,
      endedAt: later,
    };
    expect(decodeNativeHarnessTurnRecord(record).tools?.[0]?.name).toBe("delegate");
    expect(
      decodeNativeHarnessApproval({
        id: "00000000-0000-4000-8000-000000000031",
        toolName: "delegate",
        summary: "delegate: start",
        approvalClass: "child-agent-creation",
        status: "expired",
        askedAt: at,
        settledAt: later,
      }).toolName,
    ).toBe("delegate");
  });

  it("a running session has nothing to explain and a paused one always does", () => {
    const running = {
      id: session,
      threadId: "00000000-0000-4000-8000-000000000020",
      mode: "code",
      leadSlotId: "default",
      lead,
      status: "running",
      turnsRun: 2,
      cutovers: 0,
      startedAt: at,
      updatedAt: later,
      version: 3,
    };
    expect(decodeNativeHarnessSession(running).status).toBe("running");
    expect(() =>
      decodeNativeHarnessSession({ ...running, detail: "why would it say this" }),
    ).toThrow();
    expect(() => decodeNativeHarnessSession({ ...running, status: "paused-by-advisor" })).toThrow();
    expect(
      decodeNativeHarnessSession({
        ...running,
        status: "paused-by-advisor",
        detail: "Advisor paused the run: the diff touches the release script.",
      }).status,
    ).toBe("paused-by-advisor");
  });
});

describe("native harness command confirmations", () => {
  const pending = {
    id: "00000000-0000-4000-8000-000000000030",
    toolName: "bash",
    summary: "bash: npm install",
    approvalClass: "shell-exec",
    status: "pending",
    askedAt: at,
  };
  const listed = { host: "registry.npmjs.org", port: 443, from: "thread-rule", preselected: true };

  it("lists hosts only on a single-use confirmation, and only in rule form", () => {
    expect(
      decodeNativeHarnessApproval({ ...pending, singleUse: true, commandHosts: [listed] })
        .commandHosts,
    ).toEqual([listed]);
    expect(() => decodeNativeHarnessApproval({ ...pending, commandHosts: [listed] })).toThrow();
    for (const host of ["127.0.0.1", "localhost", "Registry.NPMJS.org", "*.com"]) {
      expect(() =>
        decodeNativeHarnessApproval({
          ...pending,
          singleUse: true,
          commandHosts: [{ ...listed, host }],
        }),
      ).toThrow();
    }
  });

  it("takes confirmed hosts only with a one-time approval", () => {
    const approvalId = pending.id;
    const commandHosts = [{ host: "registry.npmjs.org", port: 443 }];
    expect(
      decodeDecideNativeHarnessApproval({ approvalId, decision: "approve", commandHosts })
        .commandHosts,
    ).toEqual(commandHosts);
    expect(() =>
      decodeDecideNativeHarnessApproval({ approvalId, decision: "approve-always", commandHosts }),
    ).toThrow();
    expect(() =>
      decodeDecideNativeHarnessApproval({ approvalId, decision: "deny", commandHosts }),
    ).toThrow();
    expect(() =>
      decodeDecideNativeHarnessApproval({
        approvalId,
        decision: "approve",
        commandHosts: [{ host: "registry.npmjs.org", port: 0 }],
      }),
    ).toThrow();
  });
});

describe("native harness advisor", () => {
  const fields = {
    id: "00000000-0000-4000-8000-000000000030",
    sessionId: session,
    route: lead,
    occurredAt: at,
  };

  it("can cancel, redirect, pause, or answer, and nothing else", () => {
    expect(
      decodeNativeHarnessAdvisorIntervention({
        ...fields,
        kind: "redirect",
        instruction: "Stop editing the migration; the failing test is in the fixture.",
      }).kind,
    ).toBe("redirect");
    expect(() =>
      decodeNativeHarnessAdvisorIntervention({
        ...fields,
        kind: "run-tool",
        tool: "bash",
      }),
    ).toThrow();
  });

  it("an intervention has no room for a tool call, an edit, or an approval", () => {
    expect(() =>
      decodeNativeHarnessAdvisorIntervention({
        ...fields,
        kind: "cancel-turn",
        turnId: turn,
        reason: "Looping on the same failing command.",
        toolCalls: [{ name: "bash", command: "rm -rf build" }],
      }),
    ).toThrow();
    expect(() =>
      decodeNativeHarnessAdvisorIntervention({
        ...fields,
        kind: "pause-run",
        reason: "Needs a person.",
        approve: true,
      }),
    ).toThrow();
  });
});

describe("native harness follow-up suggestions", () => {
  const suggestion = (n: number, target = "new-thread") => ({
    id: `00000000-0000-4000-8000-0000000000${n}0`,
    title: `Follow-up ${n}`,
    prompt: `Do the thing ${n} on its own.`,
    target,
  });

  it("allows at most three suggestions per turn, each with its own id", () => {
    expect(MAX_NATIVE_HARNESS_FOLLOW_UPS).toBe(3);
    expect(decodeNativeHarnessFollowUpSet({ turnId: turn, suggestions: [] }).suggestions).toEqual(
      [],
    );
    expect(() =>
      decodeNativeHarnessFollowUpSet({
        turnId: turn,
        suggestions: [suggestion(1), suggestion(2), suggestion(3), suggestion(4)],
      }),
    ).toThrow();
    expect(() =>
      decodeNativeHarnessFollowUpSet({
        turnId: turn,
        suggestions: [suggestion(1), suggestion(1)],
      }),
    ).toThrow();
  });

  it("a preview must create the kind of thing the suggestion targets", () => {
    expect(
      decodeNativeHarnessFollowUpPreview({
        suggestion: suggestion(1, "new-worktree"),
        wouldCreate: {
          kind: "new-worktree",
          mode: "code",
          projectId: "00000000-0000-4000-8000-0000000000cc",
          title: "Follow-up 1",
        },
      }).wouldCreate.kind,
    ).toBe("new-worktree");
    expect(() =>
      decodeNativeHarnessFollowUpPreview({
        suggestion: suggestion(1, "same-thread"),
        wouldCreate: { kind: "new-thread", mode: "chat", title: "Follow-up 1" },
      }),
    ).toThrow();
  });

  it("a worktree follow-up can only preview a checkout thread", () => {
    expect(() =>
      decodeNativeHarnessFollowUpPreview({
        suggestion: suggestion(1, "new-worktree"),
        wouldCreate: {
          kind: "new-worktree",
          mode: "work",
          projectId: "00000000-0000-4000-8000-0000000000cc",
          title: "Follow-up 1",
        },
      }),
    ).toThrow();
  });

  it("activation requires an explicit confirmation and never defaults to one", () => {
    expect(
      decodeActivateNativeHarnessFollowUp({
        turnId: turn,
        suggestionId: suggestion(1).id,
        confirmed: true,
      }).confirmed,
    ).toBe(true);
    expect(() =>
      decodeActivateNativeHarnessFollowUp({ turnId: turn, suggestionId: suggestion(1).id }),
    ).toThrow();
    expect(() =>
      decodeActivateNativeHarnessFollowUp({
        turnId: turn,
        suggestionId: suggestion(1).id,
        confirmed: false,
      }),
    ).toThrow();
  });
});

describe("a compacted harness transcript", () => {
  const compacted = {
    sessionId: "00000000-0000-4000-8000-0000000000c1",
    summary: "Chose the queue design.",
    turns: 2,
    afterTurns: 3,
  };

  it("names the turns its summary stands for and how many had run", () => {
    expect(decodeNativeHarnessTranscriptCompacted(compacted)).toEqual(compacted);
  });

  it.each([
    ["covers a turn its first reader had not run before", { ...compacted, turns: 4 }],
    ["has no summary", { ...compacted, summary: "" }],
    ["covers no turn", { ...compacted, turns: 0 }],
  ])("refuses a compaction that %s", (_, value) => {
    expect(() => decodeNativeHarnessTranscriptCompacted(value)).toThrow();
  });
});

describe("a harness approval on a marked thread", () => {
  const pending = {
    id: "00000000-0000-4000-8000-000000000020",
    toolName: "bash",
    summary: "bash: git push",
    approvalClass: "shell-commands",
    status: "pending",
    askedAt: at,
  };
  const outsideContent = {
    sources: [{ sourceLabel: "web-fetch", ingestionCount: 1, lastIngestedAt: at }],
    sourceCount: 1,
  };

  it("names the sources that marked the thread on a single-use approval", () => {
    expect(
      decodeNativeHarnessApproval({ ...pending, singleUse: true, outsideContent }).outsideContent,
    ).toEqual(outsideContent);
  });

  it("refuses sources on an approval that may still be remembered", () => {
    expect(() => decodeNativeHarnessApproval({ ...pending, outsideContent })).toThrow();
  });

  it("still reads an approval journaled before sources were recorded", () => {
    expect(decodeNativeHarnessApproval({ ...pending, singleUse: true }).outsideContent).toBe(
      undefined,
    );
  });
});

describe("the longer answers a child's approvals can take", () => {
  const approval = {
    id: "00000000-0000-4000-8000-000000000020",
    toolName: "provider-action",
    summary: "edit: src/app.ts",
    approvalClass: "child-provider-action",
    status: "pending",
    askedAt: at,
  };
  const approvalAnswers = [{ approvalId: approval.id, session: "only" }];
  const view = { kind: "child-requests", approvals: [approval], questions: [], approvalAnswers };

  it("stand beside the asks, where a client that predates them drops them", () => {
    expect(decodeHostAnswer(NativeHarnessChildRequestsView)(view)).toEqual(view);
    const { approvalAnswers: _later, ...fields } = NativeHarnessChildRequestsView.fields;
    expect(decodeHostAnswer(Schema.Struct(fields))(view)).toEqual({
      kind: "child-requests",
      approvals: [approval],
      questions: [],
    });
  });

  it("mark, for a paired device alone, an ask it can deny and not allow", () => {
    const hostOnly = [{ approvalId: approval.id, session: "host-only" }];
    expect(
      decodeHostAnswer(NativeHarnessChildRequestsView)({ ...view, approvalAnswers: hostOnly }),
    ).toMatchObject({ approvalAnswers: hostOnly });
    expect(() =>
      decodeHostAnswer(NativeHarnessSessionView.fields.approvalAnswers)(hostOnly),
    ).toThrow();
  });

  it("are refused inside an ask, which a person decides on", () => {
    expect(() =>
      decodeHostAnswer(NativeHarnessChildRequestsView)({
        ...view,
        approvals: [{ ...approval, session: "only" }],
      }),
    ).toThrow();
  });
});
