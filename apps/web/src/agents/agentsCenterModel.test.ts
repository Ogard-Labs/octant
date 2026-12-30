import { describe, expect, it } from "vitest";
import { decodeAgentRunCenterSummary } from "@octant/contracts";
import {
  agentRunCenterThreadTarget,
  agentRunCommandFailureMessage,
  agentRunAuthoritySummary,
  agentRunRecoveryLabel,
  agentRunWaitingLine,
  agentRunWaitTakesResume,
  agentRunWorkspaceLabel,
  filterAgentsCenterRows,
} from "./agentsCenterModel";

const summary = decodeAgentRunCenterSummary({
  runId: "11111111-1111-4111-8111-111111111111",
  requestId: "22222222-2222-4222-8222-222222222222",
  parentThreadId: "33333333-3333-4333-8333-333333333333",
  parentThreadTitle: "Design chat",
  mode: "chat",
  role: "research",
  task: "Summarize the design",
  lifecycleStatus: "running",
  executionKind: "octant-managed",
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
  workspaceKind: "chat-virtual",
  usageQuality: "provider-reported",
  route: {
    requestedProviderInstanceId: "44444444-4444-4444-8444-444444444444",
    requestedModelId: "gpt-4o",
    executionProviderInstanceId: "44444444-4444-4444-8444-444444444444",
    executionModelId: "gpt-4o",
    poolDerived: false,
  },
  resultAcknowledgement: { required: false, acknowledged: false },
  version: 2,
  createdAt: "2026-08-01T10:00:00.000Z",
  updatedAt: "2026-08-01T10:01:00.000Z",
});

describe("agentsCenterModel", () => {
  it("says what a waiting run waits for and that it starts by itself", () => {
    const held = {
      lifecycleStatus: "waiting",
      recoveryReason: "provider-capacity-saturated",
      heldBeforeStart: true,
    } as const;
    expect(agentRunWaitingLine({ ...held, startsByItself: true })).toBe(
      "Waiting for a free place. It starts by itself.",
    );
    expect(agentRunWaitTakesResume({ ...held, startsByItself: true })).toBe(false);
    // Held until a person releases it, as after a restart.
    expect(agentRunWaitingLine(held)).toBe(
      "Waiting for a free place. It is on hold until you resume it.",
    );
    expect(agentRunWaitTakesResume(held)).toBe(true);
    expect(agentRunWaitingLine({ lifecycleStatus: "running" })).toBeUndefined();
  });

  it("puts the host's codes in words and leaves ids out", () => {
    expect(agentRunRecoveryLabel("tools-unsupported")).toMatch(/^Its provider could not run/);
    expect(agentRunRecoveryLabel("provider-process-death: The provider closed.")).toBe(
      "The provider closed.",
    );
    expect(agentRunRecoveryLabel("dependency-failed: 11111111-1111-4111-8111-111111111111")).toBe(
      "An agent it came after failed, so it did not run.",
    );
    expect(agentRunRecoveryLabel("some-new-code")).toBe("Some new code.");
    expect(agentRunRecoveryLabel("The provider said no.")).toBe("The provider said no.");
  });

  it("names Octant Shield as the reviewer of a helper started at Auto, and only there", () => {
    const reviewed = { ...summary.authority, reviewer: "octant-shield" as const };
    expect(agentRunAuthoritySummary({ ...reviewed, executionPolicy: "approval-gated" })).toMatch(
      /^Auto · Octant Shield reviews · /,
    );
    expect(
      agentRunAuthoritySummary({ ...summary.authority, executionPolicy: "auto-accept-edits" }),
    ).toMatch(/^Accept edits · /);
    expect(
      agentRunAuthoritySummary({ ...summary.authority, executionPolicy: "approval-gated" }),
    ).toMatch(/^Ask first · /);
  });

  // The record always names one value, while the computer's setting, Strict and
  // the provider decide it, and nothing asks at Plan or Full access.
  it("does not say how long an approval lasts, which the record cannot know", () => {
    for (const permissionPersistence of ["current-session", "project-default"] as const) {
      expect(agentRunAuthoritySummary({ ...summary.authority, permissionPersistence })).toBe(
        "Plan · read-only · network, tools",
      );
    }
  });

  it("calls the agents an agent may start agents", () => {
    expect(agentRunAuthoritySummary({ ...summary.authority, subagents: true })).toBe(
      "Plan · read-only · network, tools, agents",
    );
  });

  it("describes the agent's access without requiring a thread type", () => {
    expect(agentRunWorkspaceLabel("chat-virtual")).toBe("No folder access");
    expect(agentRunWorkspaceLabel("work-root")).toBe("Project folder");
    expect(agentRunWorkspaceLabel("code-worktree")).toBe("Agent worktree");
  });

  it("filters rows client-side without changing server authority", () => {
    const rows = filterAgentsCenterRows([summary], {
      status: "active",
      mode: "chat",
      search: "summarize",
    });
    expect(rows).toHaveLength(1);
    expect(
      filterAgentsCenterRows([summary], {
        status: "history",
        mode: "chat",
        search: "",
      }),
    ).toHaveLength(0);
  });

  it("navigates Code child runs to the derived child thread", () => {
    expect(
      agentRunCenterThreadTarget({
        ...summary,
        mode: "code",
        childThreadId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
      }),
    ).toEqual({
      mode: "code",
      threadId: String(summary.parentThreadId),
      childThreadId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });
  });

  it("surfaces stale-version refusal copy", () => {
    expect(agentRunCommandFailureMessage({ reason: "stale-version" })).toContain("Refresh");
  });
});
