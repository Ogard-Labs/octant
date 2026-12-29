import type { RemoteSessionBridge } from "@octant/client-runtime";
import { describe, expect, it, vi } from "vitest";
import { pairedComputerNavigation } from "./pairedComputerNavigation";

const THREAD_ID = "60000000-0000-4000-8000-000000000001";

function navigationResponse(title: string): Response {
  const now = "2026-11-20T09:00:00.000Z";
  return Response.json(
    {
      runtime: [],
      threads: [
        {
          id: THREAD_ID,
          projectId: "20000000-0000-4000-8000-000000000001",
          bindingRevisionId: "30000000-0000-4000-8000-000000000001",
          repositoryId: `repo_${"a".repeat(64)}`,
          checkoutId: "40000000-0000-4000-8000-000000000001",
          title,
          lifecycle: "active",
          providerInstanceId: "50000000-0000-4000-8000-000000000001",
          modelId: "model-a",
          executionPolicy: "approval-gated",
          permissionPersistence: "current-session",
          deliveryTarget: {
            branchIntent: "main",
            remoteName: "origin",
            proposedBaseRepository: "example/project",
            proposedBaseBranch: "main",
            outcomeKind: "local-implementation",
            confirmedAt: now,
          },
          version: 1,
          createdAt: now,
          updatedAt: now,
        },
      ],
    },
    { headers: { "x-octant-list-changes": "1" } },
  );
}

function createBridgeHarness() {
  const read = vi.fn(async () => navigationResponse("Default"));
  const pending = vi.fn(async () => Response.json({ requests: [], truncated: false }));
  const session = {};
  const connection = {
    session: vi.fn(() => session),
    renewIfSpent: async () => undefined,
    authenticatedFetch: async ({ path }: { path: string }) => {
      if (path === "/api/code/navigation") return read();
      if (path === "/api/pending-requests") return pending();
      throw new Error(`Unexpected path ${path}`);
    },
  };
  const bridge = { connection: () => connection } as unknown as RemoteSessionBridge;
  return { bridge, read, pending };
}

describe("pairedComputerNavigation overlapping command ordering", () => {
  it("never returns older command B over newer command C when passive read A joins B before C finishes first", async () => {
    const { bridge, read } = createBridgeHarness();
    const reader = pairedComputerNavigation(bridge);

    const readA = Promise.withResolvers<Response>();
    const readB = Promise.withResolvers<Response>();
    const readC = Promise.withResolvers<Response>();
    read
      .mockImplementationOnce(() => readA.promise)
      .mockImplementationOnce(() => readB.promise)
      .mockImplementationOnce(() => readC.promise);

    // Passive readers start A, then command B starts.
    const todosPromise = reader.forTodos();
    const sidebarPromise = reader.forSidebar();
    const commandBPromise = reader.refresh();

    // A settles while B is the latest, so passive readers switch to following B.
    readA.resolve(navigationResponse("Passive A"));
    await Promise.resolve();
    await Promise.resolve();

    // Newer command C starts while B is still in flight, and C finishes BEFORE B!
    const commandCPromise = reader.refresh();
    readC.resolve(navigationResponse("Command C"));
    await Promise.resolve();
    await Promise.resolve();

    // Older command B settles last with stale data.
    readB.resolve(navigationResponse("Stale Command B"));

    const [todosResult, sidebarResult, commandBResult, commandCResult] = await Promise.all([
      todosPromise,
      sidebarPromise,
      commandBPromise,
      commandCPromise,
    ]);

    expect(todosResult.threads[0]?.title).toBe("Command C");
    expect(sidebarResult.navigation.threads[0]?.title).toBe("Command C");
    expect(commandBResult.threads[0]?.title).toBe("Command C");
    expect(commandCResult.threads[0]?.title).toBe("Command C");
  });

  it("keeps newer command C when sidebar waits on slow pending requests while B and C overlap out of order", async () => {
    const { bridge, read, pending } = createBridgeHarness();
    const reader = pairedComputerNavigation(bridge);

    const slowInbox = Promise.withResolvers<Response>();
    const readA = Promise.withResolvers<Response>();
    const readB = Promise.withResolvers<Response>();
    const readC = Promise.withResolvers<Response>();
    read
      .mockImplementationOnce(() => readA.promise)
      .mockImplementationOnce(() => readB.promise)
      .mockImplementationOnce(() => readC.promise);
    pending.mockImplementationOnce(() => slowInbox.promise);

    const sidebarPromise = reader.forSidebar();
    readA.resolve(navigationResponse("Passive A"));
    await Promise.resolve();
    await Promise.resolve();

    // While Inbox is still pending, B starts, then C starts and completes before B.
    const commandBPromise = reader.refresh();
    const commandCPromise = reader.refresh();
    readC.resolve(navigationResponse("Command C"));
    slowInbox.resolve(Response.json({ requests: [], truncated: false }));
    await Promise.resolve();
    await Promise.resolve();

    // Older B rejects late after C already succeeded.
    readB.reject(new Error("late failure from B"));

    const [sidebarResult, commandBResult, commandCResult] = await Promise.all([
      sidebarPromise,
      commandBPromise,
      commandCPromise,
    ]);

    expect(sidebarResult.navigation.threads[0]?.title).toBe("Command C");
    expect(commandBResult.threads[0]?.title).toBe("Command C");
    expect(commandCResult.threads[0]?.title).toBe("Command C");
  });

  it("still observes newer settled command C over late older command B even if a subsequent command D rejects", async () => {
    const { bridge, read } = createBridgeHarness();
    const reader = pairedComputerNavigation(bridge);

    const readB = Promise.withResolvers<Response>();
    const readC = Promise.withResolvers<Response>();
    const readD = Promise.withResolvers<Response>();
    read
      .mockImplementationOnce(() => readB.promise)
      .mockImplementationOnce(() => readC.promise)
      .mockImplementationOnce(() => readD.promise);

    const todosPromise = reader.forTodos();
    const commandCPromise = reader.refresh();
    readC.resolve(navigationResponse("Command C"));
    await expect(commandCPromise).resolves.toMatchObject({
      threads: [{ title: "Command C" }],
    });

    // A later command D starts and fails, clearing `latest`, before older B resolves.
    const commandDPromise = reader.refresh();
    readD.reject(new Error("transient D failure"));
    await expect(commandDPromise).rejects.toThrow();

    // Older B resolves last: waiters must receive newer settled C, never stale B.
    readB.resolve(navigationResponse("Stale B"));
    const todosResult = await todosPromise;
    expect(todosResult.threads[0]?.title).toBe("Command C");
  });
});
