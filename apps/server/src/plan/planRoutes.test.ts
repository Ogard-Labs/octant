import { describe, expect, it, vi } from "vitest";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { authorizeThreadPlanAccess, createPlanRouteHandler } from "./planRoutes";
import { PlanService } from "./planService";
import { InMemoryPlanStore } from "./planService.test-support";
import type { WindowAuthorityStore } from "../windowAuthorityStore";

const ids = {
  plan: "00000000-0000-4000-8000-000000000301",
  revision: "00000000-0000-4000-8000-000000000302",
  thread: "00000000-0000-4000-8000-000000000303",
  step: "00000000-0000-4000-8000-000000000304",
} as const;

const capability = "C".repeat(43);

function authStore(): WindowAuthorityStore {
  return {
    authenticateAuthority: vi.fn(() => ({ windowId: "w1" })),
  } as unknown as WindowAuthorityStore;
}

function handler(authorizeThread: () => boolean) {
  return createPlanRouteHandler({
    service: new PlanService({
      store: new InMemoryPlanStore(),
      clock: () => "2026-08-18T09:00:00.000Z",
    }),
    windowAuthorityStore: authStore(),
    authorizeThread,
  });
}

function proposal() {
  return {
    kind: "propose-thread-plan",
    threadId: ids.thread,
    expectedVersion: 0,
    planId: ids.plan,
    revisionId: ids.revision,
    title: "Land the replay fix",
    steps: [{ stepId: ids.step, title: "Reproduce the gap" }],
  };
}

function post(body: unknown): Request {
  return new Request("http://127.0.0.1/api/plans/commands", {
    method: "POST",
    headers: { "content-type": "application/json", "x-octant-window-capability": capability },
    body: JSON.stringify(body),
  });
}

describe("plan routes", () => {
  it("proposes and then reads back the thread's own plan", async () => {
    const handle = handler(() => true);

    expect((await handle(post(proposal())))?.status).toBe(200);
    const read = await handle(
      new Request(`http://127.0.0.1/api/plans?threadId=${ids.thread}`, {
        headers: { "x-octant-window-capability": capability },
      }),
    );

    expect(read?.status).toBe(200);
    const body = (await read!.json()) as {
      plan: { status: string; steps: ReadonlyArray<unknown> };
    };
    expect(body.plan.status).toBe("proposed");
    expect(body.plan.steps).toHaveLength(1);
  });

  it("refuses a thread this window may not act on", async () => {
    const handle = handler(() => false);

    expect((await handle(post(proposal())))?.status).toBe(403);
    expect(
      (
        await handle(
          new Request(`http://127.0.0.1/api/plans?threadId=${ids.thread}`, {
            headers: { "x-octant-window-capability": capability },
          }),
        )
      )?.status,
    ).toBe(403);
  });

  it("reports an approval of wording the plan no longer has as a conflict", async () => {
    const handle = handler(() => true);
    await handle(post(proposal()));

    const stale = await handle(
      post({
        kind: "approve-thread-plan",
        threadId: ids.thread,
        expectedVersion: 1,
        planId: ids.plan,
        revisionId: "00000000-0000-4000-8000-0000000003ff",
      }),
    );

    expect(stale?.status).toBe(409);
    expect(((await stale!.json()) as { error: string }).error).toMatch(/revision/i);
  });

  it("reads a thread with no plan as a plan of nothing, not a failure", async () => {
    const handle = handler(() => true);

    const read = await handle(
      new Request(`http://127.0.0.1/api/plans?threadId=${ids.thread}`, {
        headers: { "x-octant-window-capability": capability },
      }),
    );

    expect(read?.status).toBe(200);
    expect(await read!.json()).toEqual({ plan: null, history: [] });
  });

  it("refuses plan mutations to read-only, approve-and-steer, and hub-introduced devices, and refuses all plan access to agent grants", async () => {
    const handle = handler(() => true);
    const scopeId = "00000000-0000-4000-8000-000000000399";
    const readWith = (principal: object) => {
      const req = new Request(`http://127.0.0.1/api/plans?threadId=${ids.thread}`);
      bindPrincipalRouteContext(req, { principal: principal as never, scopeId: scopeId as never });
      return handle(req);
    };
    const mutateWith = (principal: object) => {
      const req = new Request("http://127.0.0.1/api/plans/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(proposal()),
      });
      bindPrincipalRouteContext(req, { principal: principal as never, scopeId: scopeId as never });
      return handle(req);
    };

    const deviceId = "00000000-0000-4000-8000-000000000398";
    const readOnly = {
      kind: "remote-device",
      deviceId,
      admittedBy: "host-person",
      accessLevel: "read-only",
    };
    const steer = {
      kind: "remote-device",
      deviceId,
      admittedBy: "host-person",
      accessLevel: "approve-and-steer",
    };
    const hubGuest = { kind: "remote-device", deviceId, admittedBy: "hub-roster" };
    const agentGrant = { kind: "remote-device", deviceId, origin: "octant-agent-access" };
    const fullPaired = { kind: "remote-device", deviceId, admittedBy: "host-person" };

    expect((await readWith(readOnly))?.status).toBe(200);
    expect((await readWith(steer))?.status).toBe(200);
    expect((await readWith(hubGuest))?.status).toBe(200);
    expect((await readWith(agentGrant))?.status).toBe(403);

    expect((await mutateWith(readOnly))?.status).toBe(403);
    expect((await mutateWith(steer))?.status).toBe(403);
    expect((await mutateWith(hubGuest))?.status).toBe(403);
    expect((await mutateWith(agentGrant))?.status).toBe(403);
    expect((await mutateWith(fullPaired))?.status).toBe(200);
  });

  it("authorizes paired devices against active threads and projects without requiring a persisted window workspace", async () => {
    const activeProject = "00000000-0000-4000-8000-000000000401";
    const archivedProject = "00000000-0000-4000-8000-000000000402";
    const activeCheckoutThread = ids.thread;
    const archivedCheckoutThread = "00000000-0000-4000-8000-000000000309";
    const inactiveProjectThread = "00000000-0000-4000-8000-000000000310";
    const unknownThread = "00000000-0000-4000-8000-000000000311";

    const handle = createPlanRouteHandler({
      service: new PlanService({
        store: new InMemoryPlanStore(),
        clock: () => "2026-08-18T09:00:00.000Z",
      }),
      windowAuthorityStore: authStore(),
      authorizeThread: (input) =>
        authorizeThreadPlanAccess(
          {
            readThreadWithFolderGrant: () => undefined,
            readThreadWithCheckout: (threadId) => {
              if (threadId === activeCheckoutThread) {
                return { projectId: activeProject, lifecycle: "active" };
              }
              if (threadId === archivedCheckoutThread) {
                return { projectId: activeProject, lifecycle: "archived" };
              }
              if (threadId === inactiveProjectThread) {
                return { projectId: archivedProject, lifecycle: "active" };
              }
              return undefined;
            },
            projectIsActive: (projectId) => projectId === activeProject,
            windowHoldsWorkProject: () => false,
            windowHoldsCodeProject: (windowId, projectId) =>
              String(windowId) === "w1" && projectId === activeProject,
          },
          input,
        ),
    });

    const deviceScope = "00000000-0000-4000-8000-000000000399";
    const fullPaired = { kind: "remote-device", deviceId: deviceScope, admittedBy: "host-person" };
    const remoteMutate = (threadId: string) => {
      const req = new Request("http://127.0.0.1/api/plans/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...proposal(), threadId }),
      });
      bindPrincipalRouteContext(req, {
        principal: fullPaired as never,
        scopeId: deviceScope as never,
      });
      return handle(req);
    };
    const remoteRead = (threadId: string) => {
      const req = new Request(`http://127.0.0.1/api/plans?threadId=${threadId}`);
      bindPrincipalRouteContext(req, {
        principal: fullPaired as never,
        scopeId: deviceScope as never,
      });
      return handle(req);
    };

    // Full paired device (no window workspace) succeeds on active thread in active project
    expect((await remoteMutate(activeCheckoutThread))?.status).toBe(200);
    expect((await remoteRead(activeCheckoutThread))?.status).toBe(200);

    // Fails closed for archived thread, inactive project, or unknown thread
    expect((await remoteRead(archivedCheckoutThread))?.status).toBe(403);
    expect((await remoteRead(inactiveProjectThread))?.status).toBe(403);
    expect((await remoteRead(unknownThread))?.status).toBe(403);
    expect((await remoteMutate(archivedCheckoutThread))?.status).toBe(403);
    expect((await remoteMutate(inactiveProjectThread))?.status).toBe(403);

    // Local window still enforces workspace holding
    const otherWindowReq = new Request(
      `http://127.0.0.1/api/plans?threadId=${activeCheckoutThread}`,
    );
    bindPrincipalRouteContext(otherWindowReq, {
      principal: { kind: "local-window", windowId: "w-other" } as never,
      scopeId: "w-other" as never,
    });
    expect((await handle(otherWindowReq))?.status).toBe(403);
  });

  it("authorizes folder threads for both paired devices and holding local windows while rejecting archived folder threads and non-holding windows", async () => {
    const activeWorkProject = "00000000-0000-4000-8000-000000000411";
    const activeFolderThread = "00000000-0000-4000-8000-000000000412";
    const archivedFolderThread = "00000000-0000-4000-8000-000000000413";

    const handle = createPlanRouteHandler({
      service: new PlanService({
        store: new InMemoryPlanStore(),
        clock: () => "2026-08-18T09:00:00.000Z",
      }),
      windowAuthorityStore: authStore(),
      authorizeThread: (input) =>
        authorizeThreadPlanAccess(
          {
            readThreadWithFolderGrant: (threadId) => {
              if (threadId === activeFolderThread) {
                return { projectId: activeWorkProject, lifecycle: "active" };
              }
              if (threadId === archivedFolderThread) {
                return { projectId: activeWorkProject, lifecycle: "archived" };
              }
              return undefined;
            },
            readThreadWithCheckout: () => undefined,
            projectIsActive: (projectId) => projectId === activeWorkProject,
            windowHoldsWorkProject: (windowId, projectId) =>
              String(windowId) === "w-work" && projectId === activeWorkProject,
            windowHoldsCodeProject: () => false,
          },
          input,
        ),
    });

    const fullPaired = {
      kind: "remote-device",
      deviceId: "00000000-0000-4000-8000-000000000399",
      admittedBy: "host-person",
    };
    const workReadRemote = new Request(`http://127.0.0.1/api/plans?threadId=${activeFolderThread}`);
    bindPrincipalRouteContext(workReadRemote, {
      principal: fullPaired as never,
      scopeId: "00000000-0000-4000-8000-000000000399" as never,
    });
    expect((await handle(workReadRemote))?.status).toBe(200);

    const archivedWorkRemote = new Request(
      `http://127.0.0.1/api/plans?threadId=${archivedFolderThread}`,
    );
    bindPrincipalRouteContext(archivedWorkRemote, {
      principal: fullPaired as never,
      scopeId: "00000000-0000-4000-8000-000000000399" as never,
    });
    expect((await handle(archivedWorkRemote))?.status).toBe(403);

    const holdingWindowReq = new Request(
      `http://127.0.0.1/api/plans?threadId=${activeFolderThread}`,
    );
    bindPrincipalRouteContext(holdingWindowReq, {
      principal: { kind: "local-window", windowId: "w-work" } as never,
      scopeId: "w-work" as never,
    });
    expect((await handle(holdingWindowReq))?.status).toBe(200);

    const otherWindowReq = new Request(`http://127.0.0.1/api/plans?threadId=${activeFolderThread}`);
    bindPrincipalRouteContext(otherWindowReq, {
      principal: { kind: "local-window", windowId: "w-other" } as never,
      scopeId: "w-other" as never,
    });
    expect((await handle(otherWindowReq))?.status).toBe(403);
  });

  it("attributes paired-device plan mutations to the device actor and local-window mutations to the local person", async () => {
    const store = new InMemoryPlanStore();
    const handle = createPlanRouteHandler({
      service: new PlanService({
        store,
        clock: () => "2026-08-18T09:00:00.000Z",
      }),
      windowAuthorityStore: authStore(),
      authorizeThread: () => true,
    });

    const deviceId = "00000000-0000-4000-8000-000000000377";
    const remoteReq = new Request("http://127.0.0.1/api/plans/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(proposal()),
    });
    bindPrincipalRouteContext(remoteReq, {
      principal: { kind: "remote-device", deviceId, admittedBy: "host-person" } as never,
      scopeId: deviceId as never,
    });
    expect((await handle(remoteReq))?.status).toBe(200);
    expect(store.lastActor).toEqual({
      kind: "remote-device",
      actorId: deviceId,
      deviceId,
    });

    const approveReq = post({
      kind: "approve-thread-plan",
      threadId: ids.thread,
      expectedVersion: 1,
      planId: ids.plan,
      revisionId: ids.revision,
    });
    expect((await handle(approveReq))?.status).toBe(200);
    expect(store.lastActor?.kind).toBe("local-user");
  });
});
