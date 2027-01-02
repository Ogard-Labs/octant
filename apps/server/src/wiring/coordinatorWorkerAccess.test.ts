import { decodeWindowId, type Project, type ThreadId, type WindowId } from "@octant/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { createCheckoutThreadRouteHandler } from "../checkoutThreadRoutes";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import {
  acrossProjects,
  AWAY,
  AWAY_REMOVED,
  AWAY_WORKER,
  checkoutThread,
  codeProject,
  COORDINATOR,
  ELSEWHERE,
  HOME,
  HOME_WORKER,
  NOW,
  PROVIDER,
  windowId,
  type AcrossProjectsHarness,
} from "../coordinator/coordinatorAcrossProjects.test-support";
import { createCoordinatorWorkerAccess, queuedSenderStands } from "./coordinatorWorkerAccess";

const opened: AcrossProjectsHarness[] = [];
afterEach(() => {
  for (const host of opened.splice(0)) host.close();
});
const host = (scope?: unknown) => {
  const made = scope === undefined ? acrossProjects() : acrossProjects(scope);
  opened.push(made);
  return made;
};
const change = (h: AcrossProjectsHarness, id: string, fields: Record<string, unknown>) =>
  h.threads.set(id, { ...h.threads.get(id), ...fields } as never);
const OTHER_WINDOW = decodeWindowId("10000000-0000-4000-8000-000000000002");

describe("who may read a coordinator's worker in another Project", () => {
  const access = (h: AcrossProjectsHarness, shown: ReadonlyArray<string> = [HOME]) =>
    createCoordinatorWorkerAccess({
      coordinator: h.service,
      liveWindowIds: () => [windowId],
      projectActive: (id) => h.projects.get(String(id))?.lifecycle === "active",
      canAccessProject: (_window, id) => shown.includes(String(id)),
      readThread: (id: ThreadId) => h.threads.get(String(id)),
    });
  const reads = (h: AcrossProjectsHarness, id: string, window: WindowId = windowId) =>
    access(h).readableBy(COORDINATOR, id, window);

  it("lets the host's person read the coordinator's own worker, and nothing else there", () => {
    const h = host();
    const stranger = "20000000-0000-4000-8000-000000000009";
    h.threads.set(stranger, checkoutThread(stranger, { projectId: AWAY }));
    expect(reads(h, AWAY_WORKER)).toBe(true);
    expect(reads(h, stranger)).toBe(false);
    expect(reads(h, AWAY_WORKER, OTHER_WINDOW)).toBe(false);
    h.projects.set(AWAY, codeProject(AWAY, { lifecycle: "archived" }));
    expect(reads(h, AWAY_WORKER)).toBe(false);
  });

  it("lets any window that shows the Project read it, while the scope covers the worker", () => {
    const h = host();
    const shows = () => access(h, [HOME, AWAY]).readableBy(COORDINATOR, AWAY_WORKER, OTHER_WINDOW);
    expect(shows()).toBe(true);
    change(h, AWAY_WORKER, { projectId: ELSEWHERE });
    expect(shows()).toBe(false);
  });
});

describe("a coordinator's workspace graph at the route", () => {
  const read = async (shown: ReadonlyArray<string>, reads: WindowId) => {
    const h = host();
    h.threads.set(AWAY_WORKER, { ...h.threads.get(AWAY_WORKER), title: "Away work" } as never);
    const stranger = "20000000-0000-4000-8000-000000000009";
    h.threads.set(stranger, checkoutThread(stranger, { projectId: AWAY, title: "Someone's work" }));
    const authority = new WindowAuthorityStore();
    const capability = `${"B".repeat(42)}A`;
    authority.register({ windowId: reads, capability, now: Date.now() });
    const { graph } = createCoordinatorWorkerAccess({
      coordinator: h.service,
      liveWindowIds: () => [windowId],
      projectActive: (id) => h.projects.get(String(id))?.lifecycle === "active",
      canAccessProject: (_window, id) => shown.includes(String(id)),
      readThread: (id: ThreadId) => h.threads.get(String(id)),
    });
    const route = createCheckoutThreadRouteHandler({
      windowAuthorityStore: authority,
      service: { readCoordinatorGraph: graph } as never,
    });
    const answer = await route(
      new Request(
        `http://127.0.0.1/api/code/coordinator/graph?coordinatorThreadId=${COORDINATOR}`,
        { headers: { "x-octant-window-capability": capability } },
      ),
    );
    return { status: answer?.status, text: (await answer?.text()) ?? "" };
  };

  it("shows the host's person its workers in every Project in scope, and no other thread there", async () => {
    const { status, text } = await read([HOME], windowId);
    expect(status).toBe(200);
    expect(text).toContain("Away work");
    expect(text).toContain("Project 2");
    expect(text).not.toContain("Someone's work");
  });

  it("names nothing of a Project to a window that neither shows it nor is the person's", async () => {
    const { status, text } = await read([HOME], OTHER_WINDOW);
    expect(status).toBe(200);
    expect(text).not.toContain("Away work");
    expect(text).not.toContain("Project 2");
  });

  it("is refused to a window that does not show the coordinator's own Project", async () => {
    expect((await read([AWAY], windowId)).status).not.toBe(200);
  });
});

describe("a message queued between a coordinator and its worker", () => {
  const stands = (
    h: AcrossProjectsHarness,
    from = COORDINATOR,
    to = AWAY_WORKER,
    directionId?: string,
  ) =>
    queuedSenderStands(
      {
        reach: (a, b) => h.service.coordinatorReach(a, b),
        readThread: (id) => h.threads.get(String(id)),
        readProject: (id) => h.projects.get(String(id)) as Project | undefined,
        modelAllowed: (project, providerInstanceId, modelId) =>
          h.ports.isModelAllowed?.(project as never, { providerInstanceId, modelId }) === true,
      },
      { threadId: from, ...(directionId === undefined ? {} : { directionId }) },
      to,
    );

  it("goes while the scope joins them, and not once their models are refused", () => {
    const h = host();
    expect(stands(h)).toBe(true);
    expect(stands(h, AWAY_WORKER, COORDINATOR)).toBe(true);
    h.refusedModels.add(`${AWAY} ${PROVIDER}:model-a`);
    expect(stands(h)).toBe(false);
  });

  it("does not go to a finished worker in a Project the person took out", () => {
    const h = host(AWAY_REMOVED);
    expect(stands(h)).toBe(true);
    change(h, AWAY_WORKER, { completedAt: NOW });
    expect(stands(h)).toBe(false);
  });

  it("follows the ordinary rule between Projects once the coordinator stops", () => {
    const h = host();
    change(h, COORDINATOR, { coordinator: undefined, coordinatorScope: undefined });
    expect(stands(h)).toBe(true);
    expect(stands(h, COORDINATOR, HOME_WORKER)).toBe(true);
    h.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" }));
    expect(stands(h)).toBe(false);
    h.projects.set(AWAY, codeProject(AWAY));
    h.refusedModels.add(`${AWAY} ${PROVIDER}:model-a`);
    expect(stands(h)).toBe(false);
  });

  it("goes under a direction a person chose only while that very one stands", () => {
    const h = host(null);
    const DIRECTED = "20000000-0000-4000-8000-000000000011";
    const under = (directionId: string) => ({
      coordinatorDirection: { directionId, coordinatorThreadId: COORDINATOR, since: NOW },
    });
    const first = "50000000-0000-4000-8000-0000000000a1";
    h.threads.set(DIRECTED, checkoutThread(DIRECTED, under(first)));
    const both = () => [
      stands(h, COORDINATOR, DIRECTED, first),
      stands(h, DIRECTED, COORDINATOR, first),
    ];
    expect(both()).toEqual([true, true]);
    change(h, DIRECTED, under("50000000-0000-4000-8000-0000000000a2"));
    expect(both()).toEqual([false, false]);
    change(h, DIRECTED, { coordinatorDirection: undefined });
    expect(both()).toEqual([false, false]);
    // What either sends after that is an ordinary message.
    expect(stands(h, COORDINATOR, DIRECTED)).toBe(true);
  });

  it("asks nothing of a sender that is no thread here", () => {
    const h = host();
    expect(
      queuedSenderStands(
        {
          reach: () => "closed",
          readThread: () => undefined,
          readProject: () => undefined,
          modelAllowed: () => false,
        },
        {},
        AWAY_WORKER,
      ),
    ).toBe(true);
    expect(h.service.isCoordinator(COORDINATOR)).toBe(true);
  });
});
