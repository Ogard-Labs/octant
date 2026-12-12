import { describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { executeMobileThreadPlanCommand, readMobileThreadPlan } from "./mobilePlanClient";

const ids = {
  plan: "00000000-0000-4000-8000-000000000301",
  revision: "00000000-0000-4000-8000-000000000302",
  thread: "00000000-0000-4000-8000-000000000303",
  step: "00000000-0000-4000-8000-000000000304",
} as const;

const now = "2026-12-12T10:00:00.000Z";

describe("mobile thread plan client", () => {
  it("reads a thread plan and approves a revision over the paired transport", async () => {
    const plan = {
      id: ids.plan,
      threadId: ids.thread,
      revisionId: ids.revision,
      title: "Migrate mobile surfaces",
      status: "proposed" as const,
      steps: [{ stepId: ids.step, position: 0, title: "Wire plans", status: "pending" as const }],
      proposedAt: now,
      updatedAt: now,
      version: 1,
    };
    const requests: Array<{ method: string; path: string; query?: string }> = [];
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: vi.fn(async ({ method, path, query }) => {
        requests.push({ method, path, ...(query === undefined ? {} : { query }) });
        if (method === "GET") {
          return Response.json({ plan, history: [] });
        }
        return Response.json({
          plan: {
            ...plan,
            status: "approved",
            approvedRevisionId: ids.revision,
            approvedAt: now,
            version: 2,
          },
          history: [],
        });
      }),
    };

    const read = await readMobileThreadPlan(transport, ids.thread);
    expect(read.status).toBe("ready");
    if (read.status === "ready") {
      expect(read.projection.plan?.title).toBe("Migrate mobile surfaces");
    }

    const updated = await executeMobileThreadPlanCommand(transport, {
      kind: "approve-thread-plan",
      threadId: ids.thread as never,
      expectedVersion: 1 as never,
      planId: ids.plan as never,
      revisionId: ids.revision as never,
    });
    expect(updated.status).toBe("updated");
    if (updated.status === "updated") {
      expect(updated.projection.plan.status).toBe("approved");
    }
    expect(requests).toEqual([
      { method: "GET", path: "/api/plans", query: `?threadId=${ids.thread}` },
      { method: "POST", path: "/api/plans/commands" },
    ]);
  });

  it("returns a typed refusal when a narrow device tries to mutate a plan", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: async () =>
        Response.json(
          { error: "Plan changes require the host's person on a Full device." },
          { status: 403 },
        ),
    };

    const outcome = await executeMobileThreadPlanCommand(transport, {
      kind: "withdraw-thread-plan",
      threadId: ids.thread as never,
      expectedVersion: 1 as never,
      planId: ids.plan as never,
    });
    expect(outcome).toEqual({
      status: "refused",
      message: "Plan changes require the host's person on a Full device.",
    });
  });
});
