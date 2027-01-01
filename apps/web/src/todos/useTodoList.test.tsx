import { createTodoClient } from "@octant/client-runtime/todo-client";
import { decodeTodoListView, decodeTodoCommand } from "@octant/contracts/todos";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useTodoList } from "./useTodoList";

const view = decodeTodoListView({
  kind: "todo-list",
  hostId: "11111111-1111-4111-8111-111111111111",
  todos: [],
});

describe("a list on another computer", () => {
  it("pauses list and change reads until needed and checks a saved draft on demand", async () => {
    const client = { read: vi.fn(async () => view), change: vi.fn(async () => view) };
    const waitForChange = vi.fn(
      (_cursor: unknown, _signal: AbortSignal) => new Promise<never>(() => {}),
    );
    const { result, rerender, unmount } = renderHook(
      (active: boolean) => useTodoList(client, 0, { key: "other", waitForChange, active }),
      { initialProps: false },
    );
    expect(client.read).not.toHaveBeenCalled();
    expect(waitForChange).not.toHaveBeenCalled();
    await expect(
      result.current.canRestore({ listHostId: view.hostId, todoId: "gone", title: "Draft" }),
    ).resolves.toBe(false);
    expect(client.read).toHaveBeenCalledTimes(1);
    expect(waitForChange).not.toHaveBeenCalled();
    rerender(true);
    await waitFor(() => expect(result.current.read.status).toBe("ready"));
    expect(client.read).toHaveBeenCalledTimes(2);
    expect(waitForChange).toHaveBeenCalledTimes(1);
    rerender(false);
    expect(waitForChange.mock.calls[0]?.[1].aborted).toBe(true);
    window.dispatchEvent(new Event("online"));
    expect(client.read).toHaveBeenCalledTimes(2);
    unmount();
  });

  it("clears a cached list when a saved draft check loses authorization", async () => {
    const client = createTodoClient({
      baseUrl: "http://127.0.0.1",
      windowCapability: "window",
      fetch: vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(Response.json(view))
        .mockResolvedValueOnce(
          Response.json(
            { kind: "todo-refused", reason: "unauthorized", message: "Pair again." },
            { status: 403 },
          ),
        ),
    });
    const { result, rerender } = renderHook(
      (active: boolean) => useTodoList(client, 0, { key: "studio", active }),
      { initialProps: true },
    );
    await waitFor(() => expect(result.current.read.status).toBe("ready"));
    rerender(false);
    await act(async () => {
      expect(
        await result.current.canRestore({
          listHostId: view.hostId,
          todoId: "gone",
          title: "Draft",
        }),
      ).toBe(false);
    });
    expect(result.current.read).toEqual({ status: "failed", message: "Pair again." });
  });

  it("reads again when the other computer reports a change", async () => {
    const read = vi.fn(async () => view);
    let notify:
      | ((result: { changed: boolean; epoch: string; sequence: number }) => void)
      | undefined;
    const waitForChange = vi.fn(
      (_cursor, _signal) =>
        new Promise<{ changed: boolean; epoch: string; sequence: number }>((resolve) => {
          notify = resolve;
        }),
    );
    const client = { read, change: vi.fn(async () => view) };
    const { unmount } = renderHook(() =>
      useTodoList(client, undefined, { key: "other", waitForChange }),
    );
    await waitFor(() => expect(read).toHaveBeenCalled());
    const previous = read.mock.calls.length;
    await act(async () => {
      notify?.({ changed: true, epoch: "host", sequence: 1 });
    });
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(previous));
    unmount();
  });

  it("shows a to-do ticked off once that is answered, though a list without it came first", async () => {
    const todoId = "00000000-0000-4000-8000-000000000401";
    const at = (version: number, state: "open" | "done") =>
      decodeTodoListView({
        ...view,
        todos: [
          {
            id: todoId,
            title: "Call",
            notes: "",
            projects: [],
            tags: [],
            state,
            threads: [],
            rank: 1,
            version,
            createdAt: "2026-11-14T10:00:00.000Z",
            updatedAt: "2026-11-14T10:00:00.000Z",
          },
        ],
      });
    const answer = Promise.withResolvers<ReturnType<typeof at>>();
    const client = { read: vi.fn(async () => at(1, "open")), change: vi.fn(() => answer.promise) };
    const { result, rerender } = renderHook((revision: number) => useTodoList(client, revision), {
      initialProps: 0,
    });
    await waitFor(() => expect(result.current.read.status).toBe("ready"));
    const sent = result.current.change(
      decodeTodoCommand({ kind: "set-todo-state", todoId, state: "done" }),
    );
    rerender(1);
    await act(async () => undefined);
    client.read.mockImplementation(() => new Promise(() => undefined));
    await act(async () => {
      answer.resolve(at(2, "done"));
      await sent;
    });
    expect(result.current.read).toEqual({ status: "ready", view: at(2, "done") });
  });

  it("is in order again once a change is answered, though that brings nothing new", async () => {
    const client = { read: vi.fn(async () => view), change: vi.fn(async () => view) };
    const { result, rerender } = renderHook((revision: number) => useTodoList(client, revision), {
      initialProps: 0,
    });
    await waitFor(() => expect(result.current.read.status).toBe("ready"));
    client.read.mockRejectedValue(new Error("offline"));
    rerender(1);
    await waitFor(() => expect(result.current.read.status).toBe("failed"));
    const todoId = "11111111-1111-4111-8111-111111111111";
    const gone = decodeTodoCommand({ kind: "delete-todo", todoId });
    await act(async () => void (await result.current.change(gone)));
    expect(result.current.read).toEqual({ status: "ready", view });
  });

  it("stays as it is when the list that is read says the same", async () => {
    const read = vi.fn(async () => structuredClone(view));
    const client = { read, change: vi.fn(async () => view) };
    const { result, rerender } = renderHook((revision: number) => useTodoList(client, revision), {
      initialProps: 0,
    });
    await waitFor(() => expect(result.current.read.status).toBe("ready"));
    const first = result.current.read;
    rerender(1);
    await act(async () => undefined);
    expect(read).toHaveBeenCalledTimes(2);
    expect(result.current.read).toBe(first);
  });

  it("keeps a stale list offline and clears it when the host refuses access", async () => {
    const client = createTodoClient({
      baseUrl: "http://127.0.0.1",
      windowCapability: "window",
      fetch: vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(Response.json(view))
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce(
          Response.json(
            { kind: "todo-refused", reason: "unauthorized", message: "Pair again." },
            { status: 403 },
          ),
        ),
    });
    const { result, rerender } = renderHook(
      (revision: number) => useTodoList(client, revision, { key: "studio" }),
      { initialProps: 0 },
    );
    await waitFor(() => expect(result.current.read).toEqual({ status: "ready", view }));
    rerender(1);
    await waitFor(() => expect(result.current.read).toMatchObject({ status: "failed", view }));
    rerender(2);
    await waitFor(() => expect(result.current.read).not.toHaveProperty("view"));
    expect(result.current.read.status).toBe("failed");
  });

  it("discards a pending edit response when the same list's direct pairing is lost", async () => {
    const changed = Promise.withResolvers<typeof view>();
    const client = { read: vi.fn(async () => view), change: vi.fn(() => changed.promise) };
    const { result, rerender } = renderHook(
      (connected: boolean) =>
        useTodoList(
          connected ? client : undefined,
          undefined,
          connected
            ? { key: "studio" }
            : { key: "studio", unreachable: "Pair again.", unpaired: true },
        ),
      { initialProps: true },
    );
    await waitFor(() => expect(result.current.read.status).toBe("ready"));
    const pending = result.current.change(
      decodeTodoCommand({
        kind: "add-todo",
        todoId: "11111111-1111-4111-8111-111111111111",
        title: "Mine",
      }),
    );
    rerender(false);
    await act(async () => {
      changed.resolve(view);
      await pending;
    });
    expect(result.current.read).toEqual({ status: "failed", message: "Pair again." });
  });

  it("keeps the new list when an old host answers after a switch", async () => {
    const other = decodeTodoListView({
      kind: "todo-list",
      hostId: "22222222-2222-4222-8222-222222222222",
      todos: [],
    });
    let resolveOld: ((result: typeof view) => void) | undefined;
    const first = {
      read: vi.fn(
        () =>
          new Promise<typeof view>((resolve) => {
            resolveOld = resolve;
          }),
      ),
      change: vi.fn(async () => view),
    };
    const second = { read: vi.fn(async () => other), change: vi.fn(async () => other) };
    const { result, rerender } = renderHook(
      ({ client, key }) => useTodoList(client, undefined, { key }),
      { initialProps: { client: first, key: "first" } },
    );
    await waitFor(() => expect(first.read).toHaveBeenCalled());
    rerender({ client: second, key: "second" });
    await waitFor(() => expect(result.current.read).toEqual({ status: "ready", view: other }));
    await act(async () => {
      resolveOld?.(view);
    });
    expect(result.current.read).toEqual({ status: "ready", view: other });
  });

  it("refuses a delayed thread link captured before the pairing was removed", async () => {
    const client = { read: vi.fn(async () => view), change: vi.fn(async () => view) };
    const { result, rerender } = renderHook(
      (paired: boolean) =>
        useTodoList(
          paired ? client : undefined,
          undefined,
          paired
            ? { key: "studio" }
            : { key: "studio", unreachable: "Pair again.", unpaired: true },
        ),
      { initialProps: true },
    );
    await waitFor(() => expect(result.current.read.status).toBe("ready"));
    const linkFromEarlier = result.current.change;
    rerender(false);
    const outcome = await linkFromEarlier(
      decodeTodoCommand({
        kind: "link-todo-thread",
        todoId: "11111111-1111-4111-8111-111111111111",
        thread: { hostId: view.hostId, threadId: "thread-1", mode: "code" },
      }),
    );
    expect(outcome.status).toBe("failed");
    expect(client.change).not.toHaveBeenCalled();
    expect(result.current.read).not.toHaveProperty("view");
  });

  it("stops periodic reads while hidden without cancelling an in-flight save and resumes cleanly", async () => {
    vi.useFakeTimers();
    const setVisibility = (state: DocumentVisibilityState) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    try {
      const savedView = decodeTodoListView({
        kind: "todo-list",
        hostId: view.hostId,
        todos: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            title: "Keep saving while hidden",
            notes: "",
            projects: [],
            tags: [],
            state: "open",
            threads: [],
            rank: 1,
            version: 1,
            createdAt: "2026-12-26T10:00:00.000Z",
            updatedAt: "2026-12-26T10:00:00.000Z",
          },
        ],
      });
      const pendingSave = Promise.withResolvers<typeof savedView>();
      const client = {
        read: vi.fn(async () => view),
        change: vi.fn(() => pendingSave.promise),
      };
      const { result, unmount } = renderHook(() => useTodoList(client, 0, { key: "local" }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(client.read).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(1);

      let savePromise: ReturnType<typeof result.current.change> | undefined;
      act(() => {
        savePromise = result.current.change(
          decodeTodoCommand({
            kind: "add-todo",
            todoId: "11111111-1111-4111-8111-111111111111",
            title: "Keep saving while hidden",
          }),
        );
      });

      act(() => setVisibility("hidden"));
      expect(vi.getTimerCount()).toBe(0);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(90_000);
      });
      expect(client.read).toHaveBeenCalledTimes(1);

      await act(async () => {
        pendingSave.resolve(savedView);
        const outcome = await savePromise;
        expect(outcome).toMatchObject({ status: "saved" });
      });
      expect(result.current.read).toEqual({ status: "ready", view: savedView });

      await act(async () => {
        setVisibility("visible");
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(client.read).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(1);

      unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      setVisibility("visible");
      vi.useRealTimers();
    }
  });
});
