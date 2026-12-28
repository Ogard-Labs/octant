import { decodeTodoListView } from "@octant/contracts/todos";
import { decodeHostId } from "@octant/contracts/host";
import { act, renderHook, waitFor } from "@testing-library/react";
import type {
  FederatedHostTransportSlot,
  HostFederationTransports,
  RemoteSessionBridge,
} from "@octant/client-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { todoThreadKey, todoThreadStates } from "./todoThreadModel";
import { useRemoteTodoProjects } from "./useRemoteTodoProjects";

const remoteReads = vi.hoisted(() => ({
  projectBootstrap: vi.fn(),
  folderlessThreadNavigation: vi.fn(),
  checkoutThreadNavigation: vi.fn(),
  folderThreadNavigation: vi.fn(),
  isCurrent: vi.fn(() => true),
  readerFor: vi.fn(),
}));

vi.mock("../host/pairedComputerNavigation", () => {
  const reader = {
    isCurrent: remoteReads.isCurrent,
    invalidate: vi.fn(),
    listProjects: remoteReads.projectBootstrap,
    chat: { navigation: remoteReads.folderlessThreadNavigation },
    forTodos: remoteReads.checkoutThreadNavigation,
    folderThread: { navigation: remoteReads.folderThreadNavigation },
  };
  return {
    pairedComputerNavigation: (target: RemoteSessionBridge) =>
      remoteReads.readerFor(target) ?? reader,
  };
});

const hostId = decodeHostId("22222222-2222-4222-8222-222222222222");
const bridge = {} as unknown as RemoteSessionBridge;
const slot: FederatedHostTransportSlot = {
  hostId,
  kind: "remote",
  displayName: "Studio",
  state: { kind: "ready", hostId, displayName: "Studio" },
  bridge,
};
const transports: HostFederationTransports = {
  syncEnabledHosts: async () => undefined,
  list: () => [slot],
  get: () => slot,
  remoteTransportFor: () => undefined,
  disconnectHost: async () => undefined,
  fanOut: async () => [],
  subscribe: () => () => undefined,
  disconnectAll: () => undefined,
};

function otherComputer(prefix: string): FederatedHostTransportSlot {
  const id = decodeHostId(prefix + String(hostId).slice(1));
  return {
    ...slot,
    hostId: id,
    state: { kind: "ready", hostId: id, displayName: slot.displayName },
    bridge: { ...bridge },
  };
}

function pairedComputers(hosts: FederatedHostTransportSlot[]): HostFederationTransports {
  return {
    ...transports,
    list: () => hosts,
    get: (id) => hosts.find((host) => host.hostId === id),
  };
}

const linkedTodos = decodeTodoListView({
  kind: "todo-list",
  hostId,
  todos: ["chat", "code"].map((mode, i) => ({
    id: "55555555-5555-4555-8555-55555555555" + String(i),
    title: "Check status",
    notes: "",
    projects: [],
    tags: [],
    state: "open",
    threads: [
      { hostId, mode: "work", threadId: "10000000-0000-4000-8000-000000000100" },
      { hostId, mode, threadId: "10000000-0000-4000-8000-000000000101" },
    ],
    rank: i,
    version: 1,
    createdAt: "2026-11-16T10:00:00.000Z",
    updatedAt: "2026-11-16T10:00:00.000Z",
  })),
}).todos;

describe("paired to-do thread navigation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    remoteReads.readerFor.mockReset();
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("stops reads while closed and skips thread lists for placement-only reads", async () => {
    remoteReads.projectBootstrap.mockResolvedValue({ active: [] });
    const { rerender, unmount } = renderHook(
      ({ enabled, revision }) =>
        useRemoteTodoProjects(enabled ? transports : undefined, revision, undefined),
      { initialProps: { enabled: false, revision: 0 } },
    );
    rerender({ enabled: false, revision: 1 });
    expect(remoteReads.projectBootstrap).not.toHaveBeenCalled();
    rerender({ enabled: true, revision: 2 });
    await waitFor(() => expect(remoteReads.projectBootstrap).toHaveBeenCalledTimes(1));
    rerender({ enabled: false, revision: 3 });
    window.dispatchEvent(new Event("online"));
    expect(remoteReads.projectBootstrap).toHaveBeenCalledTimes(1);
    expect(remoteReads.folderlessThreadNavigation).not.toHaveBeenCalled();
    expect(remoteReads.folderThreadNavigation).not.toHaveBeenCalled();
    expect(remoteReads.checkoutThreadNavigation).not.toHaveBeenCalled();
    unmount();
  });
  it("limits placement to linked hosts and restores all Projects only while choosing links or to-dos", async () => {
    vi.useFakeTimers();
    const second = otherComputer("3");
    const paired = pairedComputers([slot, second]);
    const reader = () => ({
      isCurrent: () => true,
      invalidate: vi.fn(),
      listProjects: vi.fn(async () => ({ active: [{ lifecycle: "active" }] })),
    });
    const linked = reader();
    const other = reader();
    remoteReads.readerFor.mockImplementation((target) => (target === bridge ? linked : other));
    const links = new Set<string>([hostId]);
    const none = new Set<string>();
    const initialProps: {
      readonly hosts?: ReadonlySet<string>;
      readonly todos?: typeof linkedTodos;
    } = { hosts: none };
    const { result, rerender } = renderHook(
      ({ hosts, todos }) => useRemoteTodoProjects(paired, 0, todos, hosts),
      { initialProps },
    );
    const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
    await tick(30_000);
    expect(remoteReads.readerFor).not.toHaveBeenCalled();
    rerender({ hosts: links });
    await tick(30_000);
    expect(linked.listProjects).toHaveBeenCalledTimes(2);
    expect(other.listProjects).not.toHaveBeenCalled();
    rerender({});
    await tick();
    expect(result.current.projects).toHaveLength(2);
    rerender({ hosts: links });
    await tick(30_000);
    expect(result.current.projects.map((p) => p.hostId)).toEqual([hostId]);
    expect(other.listProjects).toHaveBeenCalledOnce();
    expect(other.invalidate).not.toHaveBeenCalled();
    rerender({ hosts: links, todos: [] });
    await tick();
    expect(other.listProjects).toHaveBeenCalledTimes(2);
    rerender({ hosts: none });
    await tick(30_000);
    expect(result.current.projects).toEqual([]);
    expect(linked.listProjects).toHaveBeenCalledTimes(3);
  });

  it("drops replies after the session is replaced on the same bridge", async () => {
    const delayed = Promise.withResolvers<unknown>();
    remoteReads.projectBootstrap.mockReturnValueOnce(delayed.promise);
    remoteReads.folderlessThreadNavigation.mockResolvedValueOnce({ threads: [] });
    remoteReads.checkoutThreadNavigation.mockResolvedValueOnce({ threads: [], runtime: [] });
    const { result, unmount } = renderHook(() => useRemoteTodoProjects(transports, 0, linkedTodos));
    await waitFor(() => expect(remoteReads.projectBootstrap).toHaveBeenCalledOnce());
    remoteReads.isCurrent.mockReturnValue(false);
    await act(async () => {
      delayed.resolve({ active: [{ lifecycle: "active" }] });
    });
    expect(result.current.projects).toEqual([]);
    expect(result.current.threadRows).toEqual([]);
    remoteReads.isCurrent.mockReturnValue(true);
    unmount();
  });

  it("refreshes just the replaced session and ignores edits that leave thread links unchanged", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const paired = pairedComputers([slot, otherComputer("3"), otherComputer("4")]);
    const reader = () => ({
      isCurrent: () => true,
      invalidate: vi.fn(),
      listProjects: vi.fn(async () => ({ active: [{ lifecycle: "active" }] })),
      chat: {
        navigation: vi.fn(async () => ({
          threads: [{ id: "10000000-0000-4000-8000-000000000101", title: "Linked thread" }],
        })),
      },
      forTodos: vi.fn(async () => ({ threads: [], runtime: [] })),
    });
    const original = reader();
    const other = reader();
    let session = original;
    remoteReads.readerFor.mockImplementation((target) => (target === bridge ? session : other));
    const { result, rerender } = renderHook(
      ({ revision, todos }) => useRemoteTodoProjects(paired, revision, todos),
      { initialProps: { revision: 0, todos: linkedTodos } },
    );
    const advance = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
    await advance();
    expect(result.current.projects).toHaveLength(3);
    expect(result.current.threadRows[0]?.chat[0]?.title).toBe("Linked thread");
    const renamed = linkedTodos.map((todo) => ({ ...todo, title: "Different title" }));
    rerender({ revision: 0, todos: renamed });
    await advance();
    rerender({ revision: 1, todos: renamed });
    await advance();
    session = reader();
    rerender({ revision: 2, todos: renamed });
    await advance();
    expect(original.listProjects).toHaveBeenCalledOnce();
    expect(other.listProjects).toHaveBeenCalledTimes(2);
    expect(session.listProjects).toHaveBeenCalledOnce();
    expect(original.chat.navigation).toHaveBeenCalledOnce();
    expect(original.forTodos).toHaveBeenCalledOnce();
    expect(session.chat.navigation).toHaveBeenCalledOnce();
    expect(session.forTodos).toHaveBeenCalledOnce();

    visibility.mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    session = reader();
    rerender({ revision: 3, todos: renamed });
    await advance(60_000);
    expect(result.current.projects).toHaveLength(2);
    expect(result.current.threadRows).toEqual([]);
    expect(session.listProjects).not.toHaveBeenCalled();
    expect(session.chat.navigation).not.toHaveBeenCalled();
    expect(other.listProjects).toHaveBeenCalledTimes(2);
    visibility.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance();
    expect(session.listProjects).toHaveBeenCalledOnce();
    expect(session.chat.navigation).toHaveBeenCalledOnce();
    expect(other.listProjects).toHaveBeenCalledTimes(4);
    expect(result.current.projects).toHaveLength(3);
  });

  it("publishes healthy computers without waiting for a slow computer and drops its late result", async () => {
    const other = otherComputer("3");
    const hosts = [slot, other];
    const paired = pairedComputers(hosts);
    const delayed = Promise.withResolvers<unknown>();
    remoteReads.projectBootstrap
      .mockReturnValueOnce(delayed.promise)
      .mockResolvedValue({ active: [{ lifecycle: "active" }] });
    const { result, rerender } = renderHook(
      (revision) => useRemoteTodoProjects(paired, revision, undefined),
      { initialProps: 0 },
    );
    await waitFor(() =>
      expect(result.current.projects.map((row) => row.hostId)).toEqual([other.hostId]),
    );
    hosts.shift();
    rerender(1);
    await act(async () => {
      delayed.resolve({ active: [{ lifecycle: "active" }] });
    });
    expect(result.current.projects.map((row) => row.hostId)).toEqual([other.hostId]);
    expect(remoteReads.projectBootstrap).toHaveBeenCalledTimes(2);
  });

  it("cancels a removed link without restarting Project discovery on the same session", async () => {
    const pending = Promise.withResolvers<unknown>();
    remoteReads.projectBootstrap.mockResolvedValue({ active: [{ lifecycle: "active" }] });
    remoteReads.folderlessThreadNavigation.mockReturnValueOnce(pending.promise);
    remoteReads.checkoutThreadNavigation.mockResolvedValue({ threads: [], runtime: [] });
    const { result, rerender } = renderHook(
      (todos) => useRemoteTodoProjects(transports, 0, todos),
      { initialProps: linkedTodos },
    );
    await waitFor(() => expect(result.current.projects).toHaveLength(1));
    const signal = remoteReads.folderlessThreadNavigation.mock.calls[0]?.[0];
    expect(signal?.aborted).toBe(false);
    rerender(linkedTodos.slice(1));
    expect(signal.aborted).toBe(true);
    await act(async () => {
      pending.resolve({
        threads: [{ id: "10000000-0000-4000-8000-000000000101", title: "Old link" }],
      });
    });
    expect(result.current.threadRows[0]?.chat).toEqual([]);
    expect(remoteReads.projectBootstrap).toHaveBeenCalledOnce();
    expect(remoteReads.folderlessThreadNavigation).toHaveBeenCalledOnce();
  });

  it("keeps a completed Chat thread when Code navigation fails", async () => {
    const completedAt = "2026-11-14T10:00:00.000Z";
    remoteReads.projectBootstrap.mockResolvedValue({ active: [] });
    remoteReads.folderlessThreadNavigation.mockResolvedValue({
      threads: [
        {
          id: "10000000-0000-4000-8000-000000000101",
          title: "Completed paired chat",
          providerInstanceId: "80000000-0000-4000-8000-0000000000b1",
          updatedAt: completedAt,
          lastSequence: 1,
          followUpOpen: false,
          completedAt,
        },
        {
          id: "10000000-0000-4000-8000-000000000102",
          title: "Unrelated conversation",
          executing: true,
        },
      ],
    });
    remoteReads.checkoutThreadNavigation.mockRejectedValue(
      new Error("Code navigation is unavailable"),
    );
    remoteReads.folderThreadNavigation.mockResolvedValue({ threads: [], runtime: [] });

    const { result, unmount } = renderHook(() => useRemoteTodoProjects(transports, 0, linkedTodos));
    await waitFor(() => expect(result.current.threadRows).toHaveLength(1));
    const hostRows = result.current.threadRows[0];
    if (hostRows === undefined) throw new Error("The authorized host rows were not retained.");
    expect(remoteReads.checkoutThreadNavigation).toHaveBeenCalledTimes(1);
    expect(remoteReads.folderThreadNavigation).not.toHaveBeenCalled();
    expect(hostRows.code).toEqual([]);
    expect(hostRows.chat).toMatchObject([
      { threadId: "10000000-0000-4000-8000-000000000101", completedAt },
    ]);

    const states = todoThreadStates(undefined, [
      { hostId: hostRows.hostId, mode: "chat", rows: hostRows.chat },
    ]);
    expect(
      states.get(
        todoThreadKey({
          hostId: String(hostId),
          mode: "chat",
          threadId: "10000000-0000-4000-8000-000000000101",
        }),
      ),
    ).toMatchObject({ phase: "done", label: "Settled" });

    unmount();
  });
});
