import * as pairedReads from "@octant/client-runtime/paired-computer-reads";
import type { RemoteSessionBridge } from "@octant/client-runtime";
import { createHostReadModelCache } from "@octant/client-runtime/host-federation-merged-reads";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import { decodeTodoListView } from "@octant/contracts/todos";
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useRemoteTodoProjects } from "../todos/useRemoteTodoProjects";
import { createPairedComputerCheckoutThreadClients } from "./pairedComputerCheckoutThreadClients";
import { pairedComputerNavigation } from "./pairedComputerNavigation";
import { createRefreshTicks, usePairedComputerReads } from "./usePairedComputerReads";

const threadId = "60000000-0000-4000-8000-000000000001";

function navigation(title: string, awaitingInput = false) {
  const now = "2026-11-20T09:00:00.000Z";
  return Response.json(
    {
      runtime: awaitingInput ? [{ threadId, executing: false, awaitingInput: true }] : [],
      threads: [
        {
          id: threadId,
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

const approval = () =>
  Response.json({
    requests: [],
    truncated: false,
    asks: [
      {
        kind: "browser-approval",
        mode: "code",
        askId: "80000000-0000-4000-8000-000000000001",
        threadId,
        projectId: "20000000-0000-4000-8000-000000000001",
        threadTitle: "Original title",
        requestedAt: "2026-11-20T09:00:00.000Z",
        text: "Open https://example.com?",
      },
    ],
  });

function computer(number: number) {
  const hostId = `00000000-0000-4000-8000-000000000a0${number}`;
  const state = { kind: "ready" };
  const read = vi.fn(async (_query?: string) => navigation(`Computer ${number}`));
  const pending = vi.fn(async (query?: string) =>
    // An older computer's remote listener answers 404 to any query on this path.
    query
      ? Response.json({ code: "invalid", message: "No." }, { status: 404 })
      : Response.json({ requests: [], truncated: false }),
  );
  const projects = vi.fn(async () =>
    Response.json({ active: [], archived: [], availability: [], memory: [] }),
  );
  const connection = {
    session: vi.fn().mockReturnValue({}),
    renewIfSpent: async () => undefined,
    authenticatedFetch: async ({ path, query }: { path: string; query?: string }) => {
      if (path === "/api/projects/bootstrap") return projects();
      if (path === "/api/code/navigation") return read(query);
      if (path === "/api/pending-requests") return pending(query);
      throw new Error("Unexpected read " + path);
    },
  };
  const bridge = { connection: () => connection } as unknown as RemoteSessionBridge;
  return {
    hostId,
    kind: "remote",
    state,
    displayName: "Computer",
    bridge,
    connection,
    projects,
    read,
    pending,
  };
}

function mount(...slots: ReturnType<typeof computer>[]) {
  return mountWithCache(createHostReadModelCache(), ...slots);
}

function mountWithCache(
  cache: ReturnType<typeof createHostReadModelCache>,
  ...slots: ReturnType<typeof computer>[]
) {
  const ticks = createRefreshTicks();
  const listeners = new Set<() => void>();
  const transports = {
    list: () => slots,
    get: (id: string) => slots.find((slot) => slot.hostId === id),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as HostFederationTransports;
  const hook = renderHook(() =>
    usePairedComputerReads({ transports, cache, onRefreshStarted: ticks.tick }),
  );
  return {
    ...hook,
    cache,
    ticks,
    changed: () => act(() => listeners.forEach((listener) => listener())),
    listeners,
    remove: () => slots.pop(),
  };
}

const advance = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("shares the navigation cursor until reconnect and remembers an older computer's refusal of workflow questions", async () => {
  vi.useFakeTimers();
  const slot = computer(1);
  const { result, changed } = mount(slot);
  await advance();
  expect(result.current.items[0]?.title).toBe("Computer 1");
  expect(slot.pending).toHaveBeenCalledTimes(2);
  await advance(15_000);
  expect(slot.pending).toHaveBeenCalledTimes(3);
  expect(slot.read.mock.calls).toEqual([[undefined], ["?changes=start"]]);
  slot.connection.session.mockReturnValue({});
  changed();
  await advance();
  expect(slot.read).toHaveBeenLastCalledWith(undefined);
  expect(slot.pending).toHaveBeenCalledTimes(4);
});

it("only shares concurrent project discovery reads, keeping command refreshes independent", async () => {
  const host = computer(1);
  const reader = pairedComputerNavigation(host.bridge);
  const surface = createPairedComputerCheckoutThreadClients(host.bridge);
  const bootstrap = vi.spyOn(surface.project, "bootstrap").mockRejectedValue(new Error("offline"));
  const first = reader.listProjects();
  expect(pairedComputerNavigation(host.bridge).listProjects()).toBe(first);
  await expect(surface.project.bootstrap()).rejects.toThrow("offline");
  await expect(first).rejects.toThrow("offline");
  await expect(reader.listProjects()).rejects.toThrow("offline");
  expect(bootstrap).toHaveBeenCalledTimes(3);
});

it("does not reuse a pending Project read after reconnect when only the project list is mounted", async () => {
  vi.useFakeTimers();
  const host = computer(1);
  const transports = { list: () => [host], get: () => host } as unknown as HostFederationTransports;
  const surface = createPairedComputerCheckoutThreadClients(host.bridge);
  const delayed = Promise.withResolvers<Response>();
  host.projects.mockImplementationOnce(() => delayed.promise);
  const { rerender } = renderHook(
    (revision) => useRemoteTodoProjects(transports, revision, undefined),
    { initialProps: 0 },
  );
  await advance();
  expect(host.projects).toHaveBeenCalledOnce();
  host.state.kind = "stale";
  rerender(1);
  host.state.kind = "ready";
  rerender(2);
  await advance();
  expect(host.projects).toHaveBeenCalledTimes(2);
  delayed.resolve(Response.json({ active: [], archived: [], availability: [], memory: [] }));
  await advance();
  await surface.project.bootstrap();
  expect(host.projects).toHaveBeenCalledTimes(3);
  await surface.code.navigation();
  await pairedComputerNavigation(host.bridge).forTodos();
  expect(host.read).toHaveBeenCalledOnce();
});

it("shares one navigation read between To-dos and the sidebar in either order for one session", async () => {
  vi.useFakeTimers();
  const host = computer(1);
  const reader = pairedComputerNavigation(host.bridge);
  await Promise.all([reader.forTodos(), reader.forSidebar()]);
  expect(host.read).toHaveBeenCalledTimes(1);
  expect(host.pending).toHaveBeenCalledTimes(2);
  await reader.forSidebar();
  await reader.forTodos();
  expect(host.read).toHaveBeenCalledTimes(2);
  expect(host.pending).toHaveBeenCalledTimes(3);
  await reader.refresh();
  await Promise.all([reader.forTodos(), reader.forSidebar()]);
  expect(host.read).toHaveBeenCalledTimes(3);
  await reader.refresh();
  await advance(5_001);
  await reader.forTodos();
  expect(host.read).toHaveBeenCalledTimes(5);
  host.connection.session.mockReturnValue({});
  await pairedComputerNavigation(host.bridge).forSidebar();
  expect(host.read).toHaveBeenCalledTimes(6);
  expect(host.read).toHaveBeenLastCalledWith(undefined);
});

it.each([4_999, 5_000, 5_001])(
  "shares a Code result with both consumers at age %i ms only while fresh",
  async (age) => {
    vi.useFakeTimers();
    const host = computer(1);
    host.pending.mockImplementation(async () => Response.json({ requests: [], truncated: false }));
    host.read.mockResolvedValueOnce(navigation("Open in Code"));
    host.read.mockImplementation(async () => navigation("Refreshed"));
    const reader = pairedComputerNavigation(host.bridge);
    await createPairedComputerCheckoutThreadClients(host.bridge).code.navigation();
    await advance(age);
    const [sidebar, todos] = await Promise.all([reader.forSidebar(), reader.forTodos()]);
    const fresh = age <= 5_000;
    expect(host.read).toHaveBeenCalledTimes(fresh ? 1 : 2);
    expect(host.pending).toHaveBeenCalledOnce();
    expect(sidebar.navigation.threads[0]?.title).toBe(fresh ? "Open in Code" : "Refreshed");
    expect(todos.threads).toEqual(sidebar.navigation.threads);
    await reader.refresh();
    expect(host.read).toHaveBeenCalledTimes(fresh ? 2 : 3);
  },
);

it("the sidebar can join a paired Code read but command refreshes always reach the host", async () => {
  vi.useFakeTimers();
  const host = computer(1);
  const { result } = mount(host);
  const surface = createPairedComputerCheckoutThreadClients(host.bridge);
  await advance(14_000);
  const active = Promise.withResolvers<Response>();
  host.read.mockImplementationOnce(() => active.promise);
  const read = surface.code.navigation();
  await advance(1_000);
  expect(host.read).toHaveBeenCalledTimes(2);
  expect(host.pending).toHaveBeenCalledTimes(3);
  active.resolve(navigation("Updated"));
  await read;
  await advance();
  expect(result.current.items[0]?.title).toBe("Updated");

  await advance(14_000);
  await surface.code.navigation();
  host.read.mockResolvedValueOnce(navigation("After a command"));
  await surface.code.navigation();
  await advance(1_000);
  expect(host.read).toHaveBeenCalledTimes(4);
  expect(result.current.items[0]?.title).toBe("After a command");

  await surface.code.navigation();
  await advance(15_000);
  expect(host.read).toHaveBeenCalledTimes(6);
});

it("keeps healthy computers and live work current during a slow read and ignores the replaced session's answer", async () => {
  vi.useFakeTimers();
  const slow = computer(1);
  const other = computer(2);
  const delayed = Promise.withResolvers<Response>();
  slow.read.mockImplementationOnce(() => delayed.promise);
  const { result, ticks, changed, unmount, listeners } = mount(slow, other);
  await advance(30_000);
  expect(ticks.read()).toBe(3);
  expect(other.read).toHaveBeenCalledTimes(3);
  expect(slow.read).toHaveBeenCalledOnce();
  expect(result.current.items.map((item) => item.title)).toEqual(["Computer 2"]);

  slow.connection.session.mockReturnValue({});
  changed();
  await advance();
  expect(slow.read).toHaveBeenCalledTimes(2);
  expect(other.read).toHaveBeenCalledTimes(3);
  delayed.resolve(navigation("Old session"));
  await advance();
  expect(result.current.items.map((item) => item.title)).toEqual(["Computer 1", "Computer 2"]);

  slow.state.kind = "stale";
  changed();
  expect(result.current.items.map((item) => item.readOnly)).toEqual([true, false]);
  await advance(15_000);
  expect(other.read).toHaveBeenCalledTimes(4);
  expect(slow.read).toHaveBeenCalledTimes(2);
  unmount();
  expect(listeners.size).toBe(0);
});

it("reads again on reconnect and rejects a late Inbox answer even when the same session resumes", async () => {
  vi.useFakeTimers();
  const host = computer(1);
  const { result, changed } = mount(host);
  await advance();
  const before = pairedComputerNavigation(host.bridge);
  const delayed = Promise.withResolvers<Response>();
  host.pending.mockImplementationOnce(() => delayed.promise);
  await advance(15_000);
  host.state.kind = "stale";
  changed();
  expect(result.current.items[0]?.readOnly).toBe(true);
  host.state.kind = "ready";
  host.read.mockResolvedValueOnce(navigation("Reconnected"));
  changed();
  await advance();
  expect(pairedComputerNavigation(host.bridge)).not.toBe(before);
  expect(host.read).toHaveBeenCalledTimes(3);
  expect(host.read).toHaveBeenLastCalledWith(undefined);
  expect(result.current.items[0]).toMatchObject({ title: "Reconnected", readOnly: false });
  delayed.resolve(approval());
  await advance();
  expect(result.current.items).toMatchObject([{ kind: "thread", title: "Reconnected" }]);
});

it("drops a removed pairing immediately and never republishes a late response", async () => {
  vi.useFakeTimers();
  const host = computer(1);
  const { result, changed, remove } = mount(host);
  await advance();
  expect(result.current.items).toHaveLength(1);
  const delayed = Promise.withResolvers<Response>();
  host.read.mockImplementationOnce(() => delayed.promise);
  await advance(15_000);
  remove();
  changed();
  expect(result.current.items).toEqual([]);
  delayed.resolve(navigation("Removed"));
  await advance();
  expect(result.current.items).toEqual([]);
});

it("recovers from failed surface reads and stale sidebar rows independently", async () => {
  vi.useFakeTimers();
  const host = computer(1);
  const { result } = mount(host);
  await advance(14_000);
  const surface = createPairedComputerCheckoutThreadClients(host.bridge);
  host.read.mockRejectedValueOnce(new Error("offline"));
  await expect(surface.code.navigation()).rejects.toThrow();
  await advance(1_000);
  expect(host.read).toHaveBeenCalledTimes(3);
  expect(result.current.items[0]?.readOnly).toBe(false);

  host.read.mockRejectedValueOnce(new Error("offline"));
  await advance(15_000);
  expect(result.current.items[0]?.readOnly).toBe(true);
  await advance(15_000);
  expect(result.current.items[0]?.readOnly).toBe(false);
});

it("keeps live navigation and read-only request titles until the failed computer answers again", async () => {
  vi.useFakeTimers();
  const host = computer(1);
  const healthy = computer(2);
  host.pending.mockResolvedValueOnce(approval());
  const { result, cache } = mount(host, healthy);
  await advance();
  const ask = () => result.current.items.find((item) => item.kind === "approval");
  expect(ask()).toMatchObject({ title: "Original title", readOnly: false });

  host.read.mockImplementation(async () => navigation("New title", true));
  host.pending.mockImplementation(async () => Response.json({}, { status: 503 }));
  await advance(30_000);
  expect(result.current.failures).toEqual([{ hostId: host.hostId, computer: host.displayName }]);
  expect(result.current.items.find((item) => item.title === "New title")).toMatchObject({
    payload: { state: "needs-you" },
    readOnly: false,
  });
  expect(ask()).toMatchObject({ title: "Original title", freshness: "stale", readOnly: true });
  expect(cache.get(host.hostId)?.items.find((item) => item.kind === "approval")?.readOnly).toBe(
    true,
  );
  expect(result.current.items.find((item) => item.title === "Computer 2")?.readOnly).toBe(false);

  host.pending.mockResolvedValueOnce(approval());
  act(() => result.current.retry(host.hostId));
  await advance();
  expect(healthy.read).toHaveBeenCalledTimes(3);
  expect(result.current.failures).toEqual([]);
  expect(ask()).toMatchObject({ freshness: "ready", readOnly: false });
  host.pending.mockResolvedValueOnce(Response.json({ requests: [], truncated: false }));
  await advance(15_000);
  expect(ask()).toBeUndefined();
  expect(result.current.failures).toEqual([]);
});

it.each([401, 403])(
  "clears requests without retry or a fallback wait when access is denied (%s)",
  async (status) => {
    vi.useFakeTimers();
    const host = computer(1);
    host.read.mockImplementation(async () => navigation("Readable", true));
    host.pending.mockResolvedValueOnce(approval());
    const { result, cache } = mount(host);
    await advance();
    expect(result.current.items.some((row) => row.kind === "approval")).toBe(true);

    host.pending.mockResolvedValueOnce(Response.json({}, { status: 503 }));
    await advance(15_000);
    expect(result.current.failures).toHaveLength(1);
    host.pending.mockResolvedValueOnce(new Response(null, { status }));
    act(() => result.current.retry(host.hostId));
    await advance();
    // Only live waits on computers with transient failures are fallback destinations.
    expect(result.current.failures).toEqual([]);
    expect(result.current.items).toMatchObject([
      { kind: "thread", title: "Readable", readOnly: false, payload: { state: "needs-you" } },
    ]);
    expect(cache.get(host.hostId)?.items).toHaveLength(1);
    act(() => result.current.retry(host.hostId));
    expect(host.pending).toHaveBeenCalledTimes(3);

    // A grant can change while the session and transport stay the same.
    host.pending.mockResolvedValueOnce(approval());
    await advance(15_000);
    expect(result.current.items.some((row) => row.kind === "approval" && !row.readOnly)).toBe(true);
  },
);

it("binds a silently renewed session on retry and invalidates old rows until it answers", async () => {
  vi.useFakeTimers();
  const host = computer(1);
  const healthy = computer(2);
  host.pending.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  const { result } = mount(host, healthy);
  await advance();
  expect(result.current.failures).toHaveLength(1);
  const delayed = Promise.withResolvers<Response>();
  host.connection.session.mockReturnValue({});
  host.pending.mockImplementationOnce(() => delayed.promise);
  act(() => result.current.retry(host.hostId));
  expect(result.current.items.find((row) => row.ref.hostId === host.hostId)?.readOnly).toBe(true);
  expect(result.current.failures).toHaveLength(1);
  await advance();
  expect(host.read).toHaveBeenCalledTimes(2);
  expect(host.read).toHaveBeenLastCalledWith(undefined);
  expect(healthy.read).toHaveBeenCalledOnce();
  delayed.resolve(approval());
  await advance();
  expect(result.current.failures).toEqual([]);
  expect(result.current.items.some((row) => row.kind === "approval" && !row.readOnly)).toBe(true);
});

it("rebinds when authentication renews during the retry itself", async () => {
  vi.useFakeTimers();
  const host = computer(1);
  host.pending.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  const { result } = mount(host);
  await advance();
  host.pending.mockImplementationOnce(async () => {
    host.connection.session.mockReturnValue({});
    return approval();
  });
  host.pending.mockResolvedValueOnce(Response.json({ requests: [], truncated: false }));
  act(() => result.current.retry(host.hostId));
  await advance();
  expect(host.read).toHaveBeenCalledTimes(3);
  expect(result.current.failures).toEqual([]);
  expect(result.current.items).toMatchObject([{ kind: "thread", readOnly: false }]);
});

it("reports an unavailable first request read and clears it on a successful empty result", async () => {
  vi.useFakeTimers();
  const host = computer(1);
  host.pending.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  const { result, changed } = mount(host);
  await advance();
  expect(result.current.failures).toHaveLength(1);
  expect(result.current.items[0]?.readOnly).toBe(false);
  await advance(15_000);
  expect(result.current.failures).toEqual([]);
  host.pending.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  await advance(15_000);
  expect(result.current.failures).toHaveLength(1);
  host.state.kind = "stale";
  changed();
  expect(result.current.failures).toEqual([]);
  expect(result.current.items[0]?.readOnly).toBe(true);
  act(() => result.current.retry(host.hostId));
  expect(host.read).toHaveBeenCalledTimes(3);
});

async function serveUnchangedNavigation(
  slots: ReturnType<typeof computer>[],
  threadsPerHost: number,
) {
  const sample = await navigation("Paired thread").json();
  const value = {
    ...sample,
    threads: Array.from({ length: threadsPerHost }, (_, index) => ({
      ...sample.threads[0],
      id: `60000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    })),
  };
  for (const host of slots) {
    const cursor = host.hostId;
    host.read.mockImplementation(async (query) => {
      if (!query) return Response.json(value, { headers: { "x-octant-list-changes": "1" } });
      return Response.json(
        query === "?changes=start"
          ? { kind: "full", cursor, value }
          : {
              kind: "delta",
              base: cursor,
              cursor,
              value: { threads: [], runtime: [] },
              order: {},
              removed: {},
            },
      );
    });
    host.pending.mockImplementation(async () => Response.json({ requests: [], truncated: false }));
  }
}

it("bounds idle sidebar traffic per computer over visible and hidden minutes", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const hosts = [computer(1), computer(2), computer(3)];
  await serveUnchangedNavigation(hosts, 1);
  const { result } = mount(...hosts);
  await advance();
  expect(result.current.items).toHaveLength(hosts.length);
  const initial = result.current.items;
  for (const host of hosts) {
    expect(host.read).toHaveBeenCalledOnce();
    expect(host.pending).toHaveBeenCalledOnce();
    host.read.mockClear();
    host.pending.mockClear();
  }

  await advance(60_000);
  expect(result.current.items).toBe(initial);
  for (const host of hosts) {
    expect(host.read.mock.calls).toEqual([
      ["?changes=start"],
      ...Array.from({ length: 3 }, () => ["?changes=" + host.hostId]),
    ]);
    expect(host.pending).toHaveBeenCalledTimes(4);
    host.read.mockClear();
    host.pending.mockClear();
  }

  visibility.mockReturnValue("hidden");
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await advance(60_000);
  for (const host of hosts) {
    expect(host.read).not.toHaveBeenCalled();
    expect(host.pending).not.toHaveBeenCalled();
  }
});

it("skips projecting unchanged large lists without missing new asks, activity or a fresh session", async () => {
  vi.useFakeTimers();
  const project = vi.spyOn(pairedReads, "pairedComputerReadItems");
  const slots = [computer(1), computer(2), computer(3)];
  await serveUnchangedNavigation(slots, 2_000);
  const { result, changed } = mount(...slots);
  await advance(15_000);
  expect(result.current.items).toHaveLength(6000);
  expect(project).toHaveBeenCalledTimes(6);
  project.mockClear();
  // The open To-dos page follows the same computers every 30 seconds.
  for (let tick = 0; tick < 2; tick += 1) {
    await advance(30_000);
    await Promise.all(slots.map((host) => pairedComputerNavigation(host.bridge).forTodos()));
  }
  for (const host of slots) {
    expect(host.read).toHaveBeenCalledTimes(6);
    expect(host.pending).toHaveBeenCalledTimes(6);
  }
  expect(project.mock.calls.length).toBe(0);
  const [host] = slots;
  if (!host) throw new Error("Missing computer");
  host.pending.mockImplementation(async () => approval());
  await advance(15_000);
  expect(project).toHaveBeenCalledTimes(1);
  expect(result.current.items.some((entry) => entry.kind === "approval")).toBe(true);

  host.read.mockResolvedValueOnce(
    Response.json({
      kind: "delta",
      base: host.hostId,
      cursor: host.hostId,
      value: { threads: [], runtime: [{ threadId, executing: true }] },
      order: {},
      removed: {},
    }),
  );
  await advance(15_000);
  expect(project).toHaveBeenCalledTimes(2);
  const firstThread = () =>
    result.current.items.find(
      (row) => row.ref.hostId === host.hostId && row.ref.entityId === threadId,
    )?.payload;
  expect(firstThread()).toMatchObject({ state: "working" });

  const lastTurnAt = "2026-11-20T09:30:00.000Z";
  host.read.mockResolvedValueOnce(
    Response.json({
      kind: "delta",
      base: host.hostId,
      cursor: host.hostId,
      value: { threads: [], runtime: [], activity: [{ threadId, lastSequence: 1, lastTurnAt }] },
      order: {},
      removed: {},
    }),
  );
  await advance(15_000);
  expect(project).toHaveBeenCalledTimes(3);
  expect(firstThread()).toMatchObject({ state: "working", updatedAt: lastTurnAt });

  host.connection.session.mockReturnValue({});
  changed();
  await advance();
  expect(project).toHaveBeenCalledTimes(4);
  expect(firstThread()).toMatchObject({ state: "idle" });
});

it("keeps hidden windows quiet and resumes with a fresh read", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const host = computer(1);
  const { changed } = mount(host);
  changed();
  await advance(30_000);
  expect(host.read).not.toHaveBeenCalled();
  visibility.mockReturnValue("visible");
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await advance();
  expect(host.read).toHaveBeenCalledOnce();
});

it("keeps an inherited cache read-only on a disconnected mount", async () => {
  vi.useFakeTimers();
  const host = computer(1);
  const { cache, unmount } = mount(host);
  await advance();
  unmount();
  host.state.kind = "stale";
  const { result } = mountWithCache(cache, host);
  expect(result.current.items[0]?.readOnly).toBe(true);
  expect(host.read).toHaveBeenCalledOnce();
});

it("invalidates an earlier session in a hidden window and waits for visibility to read again", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const host = computer(1);
  const { result, changed } = mount(host);
  await advance();
  const delayed = Promise.withResolvers<Response>();
  host.read.mockImplementationOnce(() => delayed.promise);
  await advance(15_000);
  visibility.mockReturnValue("hidden");
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  host.connection.session.mockReturnValue({});
  changed();
  delayed.resolve(navigation("From first session"));
  await advance();
  expect(result.current.items[0]).toMatchObject({ readOnly: true, title: "Computer 1" });
  expect(host.read).toHaveBeenCalledTimes(2);
  visibility.mockReturnValue("visible");
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await advance();
  expect(host.read).toHaveBeenCalledTimes(3);
  expect(result.current.items[0]?.readOnly).toBe(false);
});

it("uses a newer command refresh that arrives while the sidebar waits for Inbox", async () => {
  vi.useFakeTimers();
  const host = computer(1);
  const { result } = mount(host);
  const surface = createPairedComputerCheckoutThreadClients(host.bridge);
  await advance(14_000);
  await surface.code.navigation();
  const delayed = Promise.withResolvers<Response>();
  host.pending.mockImplementationOnce(() => delayed.promise);
  await advance(1_000);
  host.read.mockResolvedValueOnce(navigation("Updated by command"));
  await surface.code.navigation();
  delayed.resolve(Response.json({ requests: [], truncated: false }));
  await advance();
  expect(result.current.items[0]?.title).toBe("Updated by command");
  expect(host.read).toHaveBeenCalledTimes(3);
});

it("distinguishes optional reads, live monitoring, bytes and reconnect traffic for one vs three simulated computers across visible, covered, hidden and restored states", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);

  async function measureFleet(computerCount: 1 | 3) {
    const hosts = Array.from({ length: computerCount }, (_, index) => computer(index + 1));
    await serveUnchangedNavigation(hosts, 4);
    const counters = new Map<
      string,
      {
        liveMonitoringRequests: number;
        liveMonitoringBytes: number;
        optionalProjectRequests: number;
        optionalProjectBytes: number;
      }
    >();
    const byteLength = async (response: Response): Promise<number> =>
      (await response.clone().arrayBuffer()).byteLength;
    const sumMonitoring = () => ({
      requests: [...counters.values()].reduce((sum, c) => sum + c.liveMonitoringRequests, 0),
      bytes: [...counters.values()].reduce((sum, c) => sum + c.liveMonitoringBytes, 0),
    });
    for (const host of hosts) {
      const entry = {
        liveMonitoringRequests: 0,
        liveMonitoringBytes: 0,
        optionalProjectRequests: 0,
        optionalProjectBytes: 0,
      };
      counters.set(host.hostId, entry);
      const originalFetch = host.connection.authenticatedFetch;
      host.connection.authenticatedFetch = async (input) => {
        const response = await originalFetch(input);
        const bytes = await byteLength(response);
        if (input.path === "/api/projects/bootstrap") {
          entry.optionalProjectRequests += 1;
          entry.optionalProjectBytes += bytes;
        } else {
          entry.liveMonitoringRequests += 1;
          entry.liveMonitoringBytes += bytes;
        }
        return response;
      };
    }

    const { result, changed, unmount } = mount(...hosts);
    await advance();
    expect(result.current.items).toHaveLength(computerCount * 4);

    // 1. Visible foreground idle minute: bounded incremental monitoring, zero optional project reads.
    const beforeVisible = sumMonitoring();
    await advance(60_000);
    const afterVisible = sumMonitoring();
    const visibleIdleRequests = afterVisible.requests - beforeVisible.requests;
    const visibleIdleBytes = afterVisible.bytes - beforeVisible.bytes;
    const visibleOptionalRequests = [...counters.values()].reduce(
      (sum, c) => sum + c.optionalProjectRequests,
      0,
    );

    // 2. Repeated switches + optional To-dos project discovery on the first computer.
    const beforeOptional = [...counters.values()].reduce(
      (sum, c) => sum + c.optionalProjectRequests,
      0,
    );
    const primary = hosts[0];
    if (!primary) throw new Error("Expected at least one simulated computer");
    const reader = pairedComputerNavigation(primary.bridge);
    await reader.listProjects();
    await reader.forSidebar();
    await reader.forTodos();
    const afterOptional = [...counters.values()].reduce(
      (sum, c) => sum + c.optionalProjectRequests,
      0,
    );

    // 3. Covered window (still visible in DOM, but blurred / covered by another window):
    // stays bounded with incremental delta reads and zero optional reads, distinct from hidden.
    focus.mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    const beforeCovered = sumMonitoring();
    const beforeCoveredOptional = [...counters.values()].reduce(
      (sum, c) => sum + c.optionalProjectRequests,
      0,
    );
    await advance(60_000);
    const afterCovered = sumMonitoring();
    const coveredIdleRequests = afterCovered.requests - beforeCovered.requests;
    const coveredIdleBytes = afterCovered.bytes - beforeCovered.bytes;
    const coveredOptionalDelta =
      [...counters.values()].reduce((sum, c) => sum + c.optionalProjectRequests, 0) -
      beforeCoveredOptional;

    // 4. Hidden window (`visibilityState === "hidden"`) for one minute:
    // zero live monitoring requests and zero bytes while hidden.
    const beforeHidden = sumMonitoring();
    visibility.mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance(60_000);
    const afterHidden = sumMonitoring();
    const hiddenRequests = afterHidden.requests - beforeHidden.requests;
    const hiddenBytes = afterHidden.bytes - beforeHidden.bytes;

    // 5. Restored window + reconnect on primary computer: fresh read on reconnect, bounded recovery.
    const beforeRestore = sumMonitoring();
    visibility.mockReturnValue("visible");
    focus.mockReturnValue(true);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    await advance();
    primary.state.kind = "stale";
    changed();
    expect(
      result.current.items
        .filter((row) => row.ref.hostId === primary.hostId)
        .every((row) => row.readOnly),
    ).toBe(true);
    primary.state.kind = "ready";
    primary.connection.session.mockReturnValue({});
    changed();
    await advance();
    expect(
      result.current.items
        .filter((row) => row.ref.hostId === primary.hostId)
        .every((row) => !row.readOnly),
    ).toBe(true);
    const afterRestore = sumMonitoring();
    const restoreAndReconnectRequests = afterRestore.requests - beforeRestore.requests;
    const restoreAndReconnectBytes = afterRestore.bytes - beforeRestore.bytes;

    unmount();
    return {
      computerCount,
      visibleIdleRequests,
      visibleIdleBytes,
      visibleOptionalRequests,
      optionalDelta: afterOptional - beforeOptional,
      coveredIdleRequests,
      coveredIdleBytes,
      coveredOptionalDelta,
      hiddenRequests,
      hiddenBytes,
      restoreAndReconnectRequests,
      restoreAndReconnectBytes,
      perClient: [...counters.entries()].map(([hostId, counts]) => ({ hostId, ...counts })),
    };
  }

  const single = await measureFleet(1);
  const triple = await measureFleet(3);

  // Visible foreground idle monitoring scales linearly with connected computers; optional reads stay zero.
  expect(single.visibleIdleRequests).toBe(8);
  expect(triple.visibleIdleRequests).toBe(24);
  expect(single.visibleOptionalRequests).toBe(0);
  expect(triple.visibleOptionalRequests).toBe(0);
  expect(single.optionalDelta).toBe(1);
  expect(triple.optionalDelta).toBe(1);
  expect(triple.visibleIdleBytes).toBeGreaterThan(single.visibleIdleBytes);

  // Covered (unfocused but still visible) windows remain bounded with incremental polling and zero optional reads.
  expect(single.coveredIdleRequests).toBe(8);
  expect(triple.coveredIdleRequests).toBe(24);
  expect(single.coveredOptionalDelta).toBe(0);
  expect(triple.coveredOptionalDelta).toBe(0);
  expect(single.coveredIdleBytes).toBeGreaterThan(0);
  expect(triple.coveredIdleBytes).toBeGreaterThan(single.coveredIdleBytes);

  // Hidden windows send zero live monitoring requests and zero bytes regardless of fleet size.
  expect(single.hiddenRequests).toBe(0);
  expect(single.hiddenBytes).toBe(0);
  expect(triple.hiddenRequests).toBe(0);
  expect(triple.hiddenBytes).toBe(0);

  // Restoring visibility and reconnecting triggers fresh reads and clears stale markers.
  expect(single.restoreAndReconnectRequests).toBeGreaterThanOrEqual(4);
  expect(triple.restoreAndReconnectRequests).toBeGreaterThan(single.restoreAndReconnectRequests);
  expect(single.restoreAndReconnectBytes).toBeGreaterThan(0);
  expect(triple.restoreAndReconnectBytes).toBeGreaterThan(single.restoreAndReconnectBytes);
  for (const client of triple.perClient) {
    expect(client.liveMonitoringBytes).toBeGreaterThan(0);
  }
});

it("shares one scheduler, transport subscription and eligible reads across sidebar and To-dos in both mount orders over two 30-second cycles", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const runOrder = async (mountTodosFirst: boolean) => {
    const host = computer(1);
    const linked = decodeTodoListView({
      kind: "todo-list",
      hostId: host.hostId,
      todos: [
        {
          id: "55555555-5555-4555-8555-555555555551",
          title: "Track paired code thread",
          notes: "",
          projects: [],
          tags: [],
          state: "open",
          threads: [{ hostId: host.hostId, mode: "code", threadId }],
          rank: 0,
          version: 1,
          createdAt: "2026-12-26T10:00:00.000Z",
          updatedAt: "2026-12-26T10:00:00.000Z",
        },
      ],
    }).todos;
    const cache = createHostReadModelCache();
    const ticks = createRefreshTicks();
    const listeners = new Set<() => void>();
    const transports = {
      list: () => [host],
      get: (id: string) => (id === host.hostId ? host : undefined),
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } as unknown as HostFederationTransports;

    const first = mountTodosFirst
      ? renderHook(() => useRemoteTodoProjects(transports, 0, linked))
      : renderHook(() =>
          usePairedComputerReads({ transports, cache, onRefreshStarted: ticks.tick }),
        );
    const second = mountTodosFirst
      ? renderHook(() =>
          usePairedComputerReads({ transports, cache, onRefreshStarted: ticks.tick }),
        )
      : renderHook(() => useRemoteTodoProjects(transports, 0, linked));
    await advance();

    // Only one transport subscription and one shared interval timer for both consumers.
    expect(listeners.size).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
    // Initial mount shares the single Code navigation read, while sidebar asks for pending requests and To-dos asks for Projects.
    expect(host.read).toHaveBeenCalledTimes(1);
    expect(host.pending).toHaveBeenCalledTimes(2);
    expect(host.projects).toHaveBeenCalledTimes(1);
    expect(ticks.read()).toBe(1);

    // Advance through two 30-second cycles (60s total):
    // Sidebar keeps its 15s schedule (0, 15, 30, 45, 60 = 5 ticks).
    // To-dos keeps its 30s schedule (0, 30, 60 = 3 Project reads) and reuses sidebar's Code nav reads on 0/30/60.
    await advance(60_000);
    expect(ticks.read()).toBe(5);
    expect(host.read).toHaveBeenCalledTimes(5);
    expect(host.projects).toHaveBeenCalledTimes(3);
    expect(host.pending).toHaveBeenCalledTimes(6);

    // Hiding pauses polling completely; resuming refreshes once and shares the resumed Code nav read.
    visibility.mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(vi.getTimerCount()).toBe(0);
    await advance(60_000);
    expect(host.read).toHaveBeenCalledTimes(5);
    expect(host.projects).toHaveBeenCalledTimes(3);

    visibility.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance();
    expect(vi.getTimerCount()).toBe(1);
    expect(host.read).toHaveBeenCalledTimes(6);
    expect(host.projects).toHaveBeenCalledTimes(4);

    // Removing the first consumer preserves the second; removing the last releases all timers and listeners.
    first.unmount();
    expect(listeners.size).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
    await advance(30_000);
    if (mountTodosFirst) {
      // Sidebar remains on 15s schedule; no further Project reads from unmounted To-dos.
      expect(host.read).toHaveBeenCalledTimes(8);
      expect(host.projects).toHaveBeenCalledTimes(4);
    } else {
      // To-dos remains on 30s schedule; no further sidebar pending reads.
      expect(host.projects).toHaveBeenCalledTimes(5);
      expect(host.pending).toHaveBeenCalledTimes(7);
    }

    second.unmount();
    expect(listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    const readsAtUnmount = host.read.mock.calls.length;
    const projectsAtUnmount = host.projects.mock.calls.length;
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await advance(60_000);
    expect(host.read.mock.calls.length).toBe(readsAtUnmount);
    expect(host.projects.mock.calls.length).toBe(projectsAtUnmount);
  };

  await runOrder(false);
  await runOrder(true);
});

it("prevents a slow or failed pre-command navigation result from beating a newer command refresh in sidebar and To-dos", async () => {
  vi.useFakeTimers();
  const host = computer(1);
  const reader = pairedComputerNavigation(host.bridge);
  const slowPreCommand = Promise.withResolvers<Response>();
  host.read
    .mockImplementationOnce(() => slowPreCommand.promise)
    .mockResolvedValueOnce(navigation("After command"));

  const sidebarPromise = reader.forSidebar();
  const todosPromise = reader.forTodos();
  await advance();
  expect(host.read).toHaveBeenCalledTimes(1);

  // Command refresh always hits the host and finishes before the slow pre-command read.
  const commandResult = await reader.refresh();
  expect(commandResult.threads[0]?.title).toBe("After command");
  expect(host.read).toHaveBeenCalledTimes(2);

  // Even when the slow pre-command read rejects last, neither sidebar nor To-dos adopts the stale failure.
  slowPreCommand.reject(new Error("stale pre-command failure"));
  const [sidebarResult, todosResult] = await Promise.all([sidebarPromise, todosPromise]);
  expect(sidebarResult.navigation.threads[0]?.title).toBe("After command");
  expect(todosResult.threads[0]?.title).toBe("After command");
});

it("isolates a slow computer across placement-only and sidebar subscribers and releases work when both unmount", async () => {
  vi.useFakeTimers();
  const slow = computer(1);
  const healthy = computer(2);
  const delayedProjects = Promise.withResolvers<Response>();
  slow.projects.mockImplementationOnce(() => delayedProjects.promise);
  healthy.projects.mockResolvedValue(
    Response.json({
      active: [
        {
          id: "20000000-0000-4000-8000-000000000009",
          name: "Healthy Project",
          type: "code",
          lifecycle: "active",
          pinned: false,
          rank: "0/1",
          version: 1,
          createdAt: "2026-12-26T10:00:00.000Z",
          updatedAt: "2026-12-26T10:00:00.000Z",
          binding: { canonicalRoot: "/tmp/healthy" },
          bindingRevisionId: "30000000-0000-4000-8000-000000000009",
          codeAccessPersistence: "current-session",
        },
      ],
      archived: [],
      availability: [],
      memory: [],
    }),
  );
  const listeners = new Set<() => void>();
  const transports = {
    list: () => [slow, healthy],
    get: (id: string) => (id === slow.hostId ? slow : id === healthy.hostId ? healthy : undefined),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as HostFederationTransports;

  // Placement-only subscriber requests only Projects for linked hosts (zero thread nav reads).
  const placementHosts = new Set<string>([slow.hostId, healthy.hostId]);
  const placement = renderHook(() =>
    useRemoteTodoProjects(transports, 0, undefined, placementHosts),
  );
  await advance();
  expect(placement.result.current.projects.map((entry) => entry.hostId)).toEqual([healthy.hostId]);
  expect(slow.read).not.toHaveBeenCalled();
  expect(healthy.read).not.toHaveBeenCalled();
  expect(listeners.size).toBe(1);
  expect(vi.getTimerCount()).toBe(1);

  // Reconnect slow computer with the SAME session object; late Project answer from before reconnect is dropped.
  slow.state.kind = "stale";
  act(() => listeners.forEach((listener) => listener()));
  slow.state.kind = "ready";
  act(() => listeners.forEach((listener) => listener()));
  await advance();
  expect(slow.projects).toHaveBeenCalledTimes(2);
  delayedProjects.resolve(
    Response.json({
      active: [
        {
          id: "20000000-0000-4000-8000-000000000099",
          name: "Stale Project",
          type: "code",
          lifecycle: "active",
          pinned: false,
          rank: "0/1",
          version: 1,
          createdAt: "2026-12-26T10:00:00.000Z",
          updatedAt: "2026-12-26T10:00:00.000Z",
          binding: { canonicalRoot: "/tmp/stale" },
          bindingRevisionId: "30000000-0000-4000-8000-000000000099",
          codeAccessPersistence: "current-session",
        },
      ],
      archived: [],
      availability: [],
      memory: [],
    }),
  );
  await advance();
  expect(placement.result.current.projects.map((entry) => entry.project.name)).toEqual([
    "Healthy Project",
  ]);

  placement.unmount();
  expect(listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("keeps To-dos on its exact staggered 30-second deadline even when Sidebar mounts earlier or unmounts right before the deadline", async () => {
  vi.useFakeTimers();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const host = computer(1);
  const cache = createHostReadModelCache();
  const ticks = createRefreshTicks();
  const listeners = new Set<() => void>();
  const transports = {
    list: () => [host],
    get: (id: string) => (id === host.hostId ? host : undefined),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as HostFederationTransports;

  // Sidebar mounts at t=0s (15s cadence).
  const sidebar = renderHook(() =>
    usePairedComputerReads({ transports, cache, onRefreshStarted: ticks.tick }),
  );
  await advance(0);
  expect(ticks.read()).toBe(1);

  // To-dos mounts 1s later at t=1s (30s cadence -> next deadline at t=31s).
  await advance(1_000);
  const todos = renderHook(() => useRemoteTodoProjects(transports, 0, []));
  await advance(0);
  expect(host.projects).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(1);

  // Advance to t=30s: Sidebar refreshed at 15s and 30s; To-dos still waits for t=31s.
  await advance(29_000);
  expect(ticks.read()).toBe(3);
  expect(host.projects).toHaveBeenCalledTimes(1);

  // Unmount Sidebar at t=30s, 1s before To-dos' deadline: To-dos still fires at exact t=31s.
  sidebar.unmount();
  expect(vi.getTimerCount()).toBe(1);
  await advance(1_000);
  expect(host.projects).toHaveBeenCalledTimes(2);

  // Subsequent To-dos refresh remains on its 30s cadence (t=61s).
  await advance(30_000);
  expect(host.projects).toHaveBeenCalledTimes(3);

  todos.unmount();
  expect(listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});
