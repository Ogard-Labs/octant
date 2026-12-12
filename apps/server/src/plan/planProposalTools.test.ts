import { describe, expect, it, vi } from "vitest";
import { MAX_PROVIDER_PLAN_CHARACTERS } from "@octant/contracts";
import type { ThreadPlanAggregate } from "@octant/domain";
import { PlanService, type PlanStore } from "./planService";
import {
  approveRecordedThreadPlan,
  createPlanProposalTools,
  formatProviderProposedPlan,
  formatProviderProposedPlanChecked,
  isRecordedThreadPlanCurrent,
  PROPOSE_PLAN_TOOL_NAME,
  recordProviderProposedThreadPlan,
} from "./planProposalTools";

function inMemoryPlanService(): PlanService {
  const rows = new Map<string, ThreadPlanAggregate>();
  const store: PlanStore = {
    read: (threadId) => rows.get(threadId) ?? { plan: null, history: [] },
    write: (threadId, aggregate) => {
      rows.set(threadId, aggregate);
    },
  };
  let tick = 0;
  return new PlanService({
    store,
    clock: () => `2026-12-11T12:00:${String(tick++).padStart(2, "0")}.000Z`,
  });
}

function deterministicUuid(): () => string {
  let n = 0;
  return () => `40000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
}

const THREAD_ID = "10000000-0000-4000-8000-000000000001";

describe("provider-proposed thread plan tools", () => {
  it("refuses plan proposals outside Plan mode and on unattended turns", async () => {
    const planService = inMemoryPlanService();
    const askPlanApproval = vi.fn(async () => ({ status: "approved" as const, nextLevel: "auto" }));

    const outsidePlan = createPlanProposalTools({
      threadId: THREAD_ID,
      readPosture: () => "approval-gated",
      planService,
      askPlanApproval,
      uuid: deterministicUuid(),
    });
    const refusedPosture = await outsidePlan.execute({
      name: PROPOSE_PLAN_TOOL_NAME,
      inputJson: JSON.stringify({ title: "Ship feature", steps: [{ title: "Write tests" }] }),
    });
    expect(refusedPosture.isError).toBe(true);
    expect(refusedPosture.result).toMatchObject({ status: "refused" });
    expect(askPlanApproval).not.toHaveBeenCalled();
    expect(planService.read(THREAD_ID).plan).toBeNull();

    const unattended = createPlanProposalTools({
      threadId: THREAD_ID,
      readPosture: () => "plan",
      isUnattended: () => true,
      planService,
      askPlanApproval,
      uuid: deterministicUuid(),
    });
    const refusedRoutine = await unattended.execute({
      name: PROPOSE_PLAN_TOOL_NAME,
      inputJson: JSON.stringify({ title: "Routine plan", steps: [{ title: "Step one" }] }),
    });
    expect(refusedRoutine.isError).toBe(true);
    expect(refusedRoutine.result).toMatchObject({ status: "refused" });
    expect(askPlanApproval).not.toHaveBeenCalled();
    expect(planService.read(THREAD_ID).plan).toBeNull();
  });

  it("rejects malformed proposals without writing a ThreadPlan or opening a card", async () => {
    const planService = inMemoryPlanService();
    const askPlanApproval = vi.fn(async () => ({ status: "declined" as const }));
    const tools = createPlanProposalTools({
      threadId: THREAD_ID,
      readPosture: () => "plan",
      planService,
      askPlanApproval,
      uuid: deterministicUuid(),
    });

    for (const badInput of [
      "{not json",
      JSON.stringify({ title: "Empty steps", steps: [] }),
      JSON.stringify({ title: "Unknown field", steps: [{ title: "One" }], autoApprove: true }),
      JSON.stringify({ title: "   ", steps: [{ title: "One" }] }),
    ]) {
      const outcome = await tools.execute({ name: PROPOSE_PLAN_TOOL_NAME, inputJson: badInput });
      expect(outcome.isError).toBe(true);
      expect(outcome.result).toMatchObject({ status: "invalid" });
    }
    expect(askPlanApproval).not.toHaveBeenCalled();
    expect(planService.read(THREAD_ID).plan).toBeNull();
  });

  it("records a proposed ThreadPlan, redacts secrets, supports revision on feedback, and approves only the reviewed revision", async () => {
    const planService = inMemoryPlanService();
    const uuid = deterministicUuid();
    const calls: Array<{ readonly title: string; readonly formattedPlan: string }> = [];
    let attempt = 0;

    const tools = createPlanProposalTools({
      threadId: THREAD_ID,
      readPosture: () => "plan",
      planService,
      askPlanApproval: async (request) => {
        calls.push({ title: request.title, formattedPlan: request.formattedPlan });
        attempt += 1;
        // While waiting on the person, the recorded ThreadPlan stays proposed, never approved.
        expect(planService.read(THREAD_ID).plan?.status).toBe("proposed");
        if (attempt === 1) {
          return {
            status: "changes-requested",
            feedback: "Add a rollback verification step before deploying.",
          };
        }
        const checked = isRecordedThreadPlanCurrent(planService, request.planRef);
        expect(checked.status).toBe("current");
        const approved = await approveRecordedThreadPlan(planService, request.planRef);
        expect(approved.status).toBe("approved");
        return { status: "approved", nextLevel: "auto-accept-edits" };
      },
      uuid,
    });

    const secretToken = "ghp_1234567890abcdefghijklmnopqrstuvwxyz1234";
    const first = await tools.execute({
      name: PROPOSE_PLAN_TOOL_NAME,
      inputJson: JSON.stringify({
        title: "Migrate passkey cleanup",
        summary: `Uses token ${secretToken} only in tests`,
        steps: [
          {
            title: "Strip partition WebAuthn secret",
            rationale: `Never log ${secretToken}`,
          },
        ],
      }),
    });
    expect(first.isError).toBeUndefined();
    expect(first.result).toMatchObject({
      status: "changes-requested",
      feedback: "Add a rollback verification step before deploying.",
    });
    const afterFirst = planService.read(THREAD_ID).plan;
    expect(afterFirst?.status).toBe("proposed");
    expect(afterFirst?.version).toBe(1);
    expect(JSON.stringify(afterFirst)).not.toContain(secretToken);
    expect(calls[0]?.formattedPlan).not.toContain(secretToken);
    expect(calls[0]?.formattedPlan).toContain("1. Strip partition WebAuthn secret");

    const second = await tools.execute({
      name: PROPOSE_PLAN_TOOL_NAME,
      inputJson: JSON.stringify({
        title: "Migrate passkey cleanup (revised)",
        steps: [
          { title: "Strip partition WebAuthn secret" },
          { title: "Verify rollback and sibling isolation" },
        ],
      }),
    });
    expect(second.isError).toBeUndefined();
    expect(second.result).toMatchObject({
      status: "approved",
      nextLevel: "auto-accept-edits",
    });
    const afterSecond = planService.read(THREAD_ID).plan;
    expect(afterSecond?.status).toBe("approved");
    expect(afterSecond?.id).toBe(afterFirst?.id);
    expect(afterSecond?.steps.map((step) => step.title)).toEqual([
      "Strip partition WebAuthn secret",
      "Verify rollback and sibling isolation",
    ]);
  });

  it("refuses approving a stale revision after the plan changes or is withdrawn", async () => {
    const planService = inMemoryPlanService();
    const uuid = deterministicUuid();
    const first = await recordProviderProposedThreadPlan(planService, {
      threadId: THREAD_ID,
      plan: { title: "First revision", steps: [{ title: "Initial step" }] },
      uuid,
    });
    expect(first.status).toBe("recorded");
    if (first.status !== "recorded") return;

    const revised = await recordProviderProposedThreadPlan(planService, {
      threadId: THREAD_ID,
      plan: { title: "Second revision", steps: [{ title: "Updated step" }] },
      uuid,
    });
    expect(revised.status).toBe("recorded");

    // Approving the first revision must fail closed because the person has not approved the revised text.
    expect(isRecordedThreadPlanCurrent(planService, first.planRef).status).toBe("refused");
    expect((await approveRecordedThreadPlan(planService, first.planRef)).status).toBe("refused");
    expect(planService.read(THREAD_ID).plan?.status).toBe("proposed");
    expect(formatProviderProposedPlan({ title: "T", steps: [{ title: "S" }] })).toBe("T\n\n1. S");
  });

  it("rejects oversized proposals before recording a ThreadPlan or opening an approval card", async () => {
    const planService = inMemoryPlanService();
    const askPlanApproval = vi.fn(async () => ({ status: "approved" as const, nextLevel: "auto" }));
    const tools = createPlanProposalTools({
      threadId: THREAD_ID,
      readPosture: () => "plan",
      planService,
      askPlanApproval,
      uuid: deterministicUuid(),
    });
    const oversizedSteps = Array.from({ length: 40 }, (_, index) => ({
      title: `Step ${String(index + 1)}`,
      rationale: "x".repeat(2_000),
    }));
    const checked = formatProviderProposedPlanChecked({
      title: "Oversized plan",
      steps: oversizedSteps,
    });
    expect(checked.status).toBe("too-large");
    if (checked.status === "too-large") {
      expect(checked.length).toBeGreaterThan(MAX_PROVIDER_PLAN_CHARACTERS);
    }

    const outcome = await tools.execute({
      name: PROPOSE_PLAN_TOOL_NAME,
      inputJson: JSON.stringify({
        title: "Oversized plan",
        steps: oversizedSteps,
      }),
    });
    expect(outcome.isError).toBe(true);
    expect(outcome.result).toMatchObject({
      status: "failed",
      message: expect.stringContaining(String(MAX_PROVIDER_PLAN_CHARACTERS)),
    });
    expect(askPlanApproval).not.toHaveBeenCalled();
    expect(planService.read(THREAD_ID).plan).toBeNull();
  });
});
