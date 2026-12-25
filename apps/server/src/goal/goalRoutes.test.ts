import { describe, expect, it, vi } from "vitest";
import { createGoalRouteHandler } from "./goalRoutes";
import { GoalService } from "./goalService";
import { InMemoryGoalStore } from "./goalService.test-support";
import type { WindowAuthorityStore } from "../windowAuthorityStore";

const ids = {
  goal: "00000000-0000-4000-8000-000000000206",
  revision: "00000000-0000-4000-8000-000000000207",
  thread: "00000000-0000-4000-8000-000000000208",
} as const;

// Local principals use the authenticated authority record, including its window identity.
function authStore(): WindowAuthorityStore {
  return {
    authenticateAuthority: vi.fn(() => ({ windowId: "w1" })),
  } as unknown as WindowAuthorityStore;
}

describe("goal routes", () => {
  it("reads and executes goal commands for local authenticated windows", async () => {
    const service = new GoalService({
      store: new InMemoryGoalStore(),
      clock: () => "2026-08-01T00:00:00.000Z",
    });
    const handle = createGoalRouteHandler({
      service,
      windowAuthorityStore: authStore(),
      authorizeThread: () => true,
    });
    const create = await handle(
      new Request("http://127.0.0.1/api/goals/commands", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": "C".repeat(43),
        },
        body: JSON.stringify({
          kind: "create-thread-goal",
          threadId: ids.thread,
          expectedVersion: 0,
          goalId: ids.goal,
          revisionId: ids.revision,
          objective: "Ship Goal API",
          budget: {},
        }),
      }),
    );
    expect(create?.status).toBe(200);
    const read = await handle(
      new Request(`http://127.0.0.1/api/goals?threadId=${ids.thread}`, {
        headers: { "x-octant-window-capability": "C".repeat(43) },
      }),
    );
    expect(read?.status).toBe(200);
    const body = (await read!.json()) as { goal: { status: string } };
    expect(body.goal.status).toBe("active");
  });

  it("refuses to read a thread the window is not authorized for", async () => {
    const service = new GoalService({ store: new InMemoryGoalStore() });
    const authorizeThread = vi.fn(() => false);
    const handle = createGoalRouteHandler({
      service,
      windowAuthorityStore: authStore(),
      authorizeThread,
    });

    const read = await handle(
      new Request(`http://127.0.0.1/api/goals?threadId=${ids.thread}`, {
        headers: { "x-octant-window-capability": "C".repeat(43) },
      }),
    );

    // A window capability proves the caller is a renderer of this host, not
    // that it may see this thread.
    expect(read?.status).toBe(403);
    expect(authorizeThread).toHaveBeenCalledWith({
      threadId: ids.thread,
      windowId: "w1",
    });
  });

  it("allows a person's confirmation but refuses to substitute a window for a Code check", async () => {
    const store = new InMemoryGoalStore();
    store.codeFileChangeSequence = () => 0;
    const service = new GoalService({ store });
    const handle = createGoalRouteHandler({
      service,
      windowAuthorityStore: authStore(),
      authorizeThread: () => true,
    });
    const command = (input: Record<string, unknown>) =>
      handle(
        new Request("http://127.0.0.1/api/goals/commands", {
          method: "POST",
          headers: { "x-octant-window-capability": "C".repeat(43) },
          body: JSON.stringify({ ...input, threadId: ids.thread, goalId: ids.goal }),
        }),
      );
    expect(
      (
        await command({
          kind: "create-thread-goal",
          expectedVersion: 0,
          revisionId: ids.revision,
          objective: "Parser",
          budget: {},
          criteria: [{ text: "Reviewed" }, { text: "Tests pass", check: "test" }],
        })
      )?.status,
    ).toBe(200);
    const evidence = {
      kind: "user-confirmation",
      referenceId: "review",
      summary: "Reviewed",
      observedAt: "2026-08-01T00:00:00.000Z",
    };
    const check = { kind: "record-thread-goal-check", outcome: "met", evidence };
    expect((await command({ ...check, criterionId: "c1", expectedVersion: 1 }))?.status).toBe(200);
    for (const kind of ["test", "user-confirmation"]) {
      expect(
        (
          await command({
            ...check,
            criterionId: "c2",
            expectedVersion: 2,
            evidence: { ...evidence, kind },
          })
        )?.status,
      ).toBe(409);
    }
    expect((await command({ kind: "complete-thread-goal", expectedVersion: 2 }))?.status).toBe(409);
    expect(service.read(ids.thread).goal).toMatchObject({
      status: "active",
      version: 2,
      criteria: [{ status: "met" }, { status: "unmet" }],
    });
  });

  it("journals nothing for a command naming a thread the window may not touch", async () => {
    const store = new InMemoryGoalStore();
    const service = new GoalService({ store });
    const execute = vi.spyOn(service, "execute");
    const handle = createGoalRouteHandler({
      service,
      windowAuthorityStore: authStore(),
      authorizeThread: () => false,
    });

    const denied = await handle(
      new Request("http://127.0.0.1/api/goals/commands", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": "C".repeat(43),
        },
        body: JSON.stringify({
          kind: "create-thread-goal",
          threadId: ids.thread,
          expectedVersion: 0,
          goalId: ids.goal,
          revisionId: ids.revision,
          objective: "Someone else's goal",
          budget: {},
        }),
      }),
    );

    expect(denied?.status).toBe(403);
    // The refusal happens before the service runs, so no state exists for a
    // thread the caller was never entitled to.
    expect(execute).not.toHaveBeenCalled();
    expect(store.read(ids.thread)).toEqual({ goal: null, history: [] });
  });

  it("rejects a command body that names no thread rather than guessing one", async () => {
    const handle = createGoalRouteHandler({
      service: new GoalService({ store: new InMemoryGoalStore() }),
      windowAuthorityStore: authStore(),
      authorizeThread: () => true,
    });

    const response = await handle(
      new Request("http://127.0.0.1/api/goals/commands", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": "C".repeat(43),
        },
        body: JSON.stringify({ kind: "create-thread-goal", objective: "No thread" }),
      }),
    );

    expect(response?.status).toBe(400);
  });
});
