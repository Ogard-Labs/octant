// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useMenuBarThread } from "./useMenuBarThread";
import type {
  MenuBarNavigatorStatus,
  MenuBarOpenThread,
  MenuBarTask,
  OctantHostBridge,
} from "./hostBridge";

const loaded = { chat: false, work: false, code: false };

it("listens before it reports the open thread, opens what the menu bar picks, and clears on unmount", () => {
  const calls: string[] = [];
  let select: ((target: MenuBarTask) => void) | undefined;
  const setMenuBarOpenThread = vi.fn(async (thread: MenuBarOpenThread | null) => {
    calls.push(`report:${thread === null ? "none" : thread.threadId}`);
  });
  const unsubscribe = vi.fn();
  const bridge = {
    setMenuBarOpenThread,
    subscribeMenuBarTask: (listener: (target: MenuBarTask) => void) => {
      calls.push("listen");
      select = listener;
      return unsubscribe;
    },
  } satisfies Partial<OctantHostBridge>;
  const onSelect = vi.fn();
  const initialProps: { readonly ready: boolean; readonly open: MenuBarOpenThread | undefined } = {
    ready: false,
    open: undefined,
  };
  const { rerender, unmount } = renderHook(
    (props: typeof initialProps) =>
      useMenuBarThread({ bridge, ready: props.ready, loading: loaded, open: props.open, onSelect }),
    { initialProps },
  );
  // Nothing is reported until the window can open a thread it is asked for.
  expect(setMenuBarOpenThread).not.toHaveBeenCalled();
  rerender({ ready: true, open: undefined });
  expect(calls).toEqual(["listen", "report:none"]);
  rerender({ ready: true, open: { mode: "code", threadId: "b" } });
  expect(setMenuBarOpenThread).toHaveBeenLastCalledWith({ mode: "code", threadId: "b" });
  act(() => select?.({ mode: "work", threadId: "w" }));
  expect(onSelect).toHaveBeenCalledWith({ mode: "work", threadId: "w" });
  unmount();
  expect(setMenuBarOpenThread).toHaveBeenLastCalledWith(null);
  expect(unsubscribe).toHaveBeenCalled();
});

it("keeps a pick that arrives while the window cannot open threads, and opens it once it can", () => {
  let select: ((target: MenuBarTask) => void) | undefined;
  const bridge = {
    setMenuBarOpenThread: vi.fn(async () => {}),
    subscribeMenuBarTask: (listener: (target: MenuBarTask) => void) => {
      select = listener;
      return () => {};
    },
  } satisfies Partial<OctantHostBridge>;
  const onSelect = vi.fn();
  const initialProps = { ready: true, codeLoading: false };
  const { rerender } = renderHook(
    (props: typeof initialProps) =>
      useMenuBarThread({
        bridge,
        ready: props.ready,
        loading: { ...loaded, code: props.codeLoading },
        open: undefined,
        onSelect,
      }),
    { initialProps },
  );
  // The host connection dropped without a reload: the pick must wait, not vanish.
  rerender({ ready: false, codeLoading: true });
  act(() => select?.({ mode: "code", threadId: "late" }));
  expect(onSelect).not.toHaveBeenCalled();
  rerender({ ready: true, codeLoading: true });
  expect(onSelect).not.toHaveBeenCalled();
  rerender({ ready: true, codeLoading: false });
  expect(onSelect).toHaveBeenCalledExactlyOnceWith({ mode: "code", threadId: "late" });

  // A destination waits for the shell but needs no thread list.
  onSelect.mockClear();
  rerender({ ready: false, codeLoading: true });
  act(() => select?.({ destination: "inbox" }));
  expect(onSelect).not.toHaveBeenCalled();
  rerender({ ready: true, codeLoading: true });
  rerender({ ready: true, codeLoading: false });
  expect(onSelect).toHaveBeenCalledExactlyOnceWith({ destination: "inbox" });
});

it("reports Navigator changes once and opens both Navigator destinations without a thread list", () => {
  const report = vi.fn(async () => {});
  let select: ((target: MenuBarTask) => void) | undefined;
  const bridge = {
    setMenuBarOpenThread: report,
    subscribeMenuBarTask: (listener: (target: MenuBarTask) => void) => {
      select = listener;
      return () => {};
    },
  } satisfies Partial<OctantHostBridge>;
  const onSelect = vi.fn();
  const initialProps: { navigatorStatus: MenuBarNavigatorStatus; recents: boolean } = {
    navigatorStatus: "idle",
    recents: false,
  };
  const { rerender } = renderHook(
    ({ navigatorStatus, recents }: typeof initialProps) =>
      useMenuBarThread({
        bridge,
        ready: true,
        open: undefined,
        loading: { chat: true, work: true, code: true },
        navigatorStatus,
        ...(recents ? { recents: { focused: true, threads: [], projectNames: new Map() } } : {}),
        onSelect,
      }),
    { initialProps },
  );
  expect(report).toHaveBeenCalledExactlyOnceWith(null, undefined, "idle");
  rerender({ navigatorStatus: "working", recents: false });
  expect(report).toHaveBeenLastCalledWith(null, undefined, "working");
  rerender({ navigatorStatus: "working", recents: true });
  rerender({ navigatorStatus: "working", recents: true });
  expect(report).toHaveBeenLastCalledWith(null, [], "working");
  rerender({ navigatorStatus: "needs-you", recents: true });
  expect(report).toHaveBeenLastCalledWith(null, [], "needs-you");
  for (const destination of ["navigator", "quick-navigator"] as const) {
    act(() => select?.({ destination }));
    expect(onSelect).toHaveBeenLastCalledWith({ destination });
  }
  expect(onSelect).toHaveBeenCalledTimes(2);
  expect(report).toHaveBeenCalledTimes(4);
});

it("prefers focused visits to local activity and rechecks eligibility and titles before reporting", () => {
  const report = vi.fn(async () => {});
  const bridge = { setMenuBarOpenThread: report };
  const projectNames = new Map([["project", "Reports"]]);
  const row = (threadId: string, updatedAt: string) => ({
    mode: "code" as const,
    thread: { threadId, title: threadId, projectId: "project", updatedAt },
  });
  const first = row("a", "2026-12-01");
  const second = row("b", "2026-12-02");
  const third = row("c", "2026-12-03");
  const initialProps = { focused: true, current: "", threads: [first, second, third] };
  const { rerender } = renderHook(
    ({ focused, current, threads }: typeof initialProps) =>
      useMenuBarThread({
        bridge,
        ready: true,
        loading: loaded,
        open: current ? { mode: "code", threadId: current } : undefined,
        recents: { focused, threads, projectNames },
        onSelect: vi.fn(),
      }),
    { initialProps },
  );
  const hint = (threadId: string) => ({
    mode: "code",
    threadId,
    title: threadId,
    projectName: "Reports",
  });
  expect(report).toHaveBeenLastCalledWith(null, [hint("c"), hint("b")]);
  rerender({ ...initialProps, threads: [...initialProps.threads] });
  expect(report).toHaveBeenCalledTimes(1);
  rerender({ ...initialProps, current: "a" });
  rerender({ ...initialProps, current: "b" });
  rerender({ ...initialProps, focused: false, current: "c" });
  expect(report).toHaveBeenLastCalledWith({ mode: "code", threadId: "c" }, [hint("b"), hint("a")]);
  rerender(initialProps);
  expect(report).toHaveBeenLastCalledWith(null, [hint("b"), hint("a")]);
  const snoozed = { ...second, thread: { ...second.thread, shelf: "snoozed" as const } };
  const archived = { ...third, thread: { ...third.thread, projectId: "archived" } };
  const renamed = { ...first, thread: { ...first.thread, title: "Renamed" } };
  rerender({ ...initialProps, threads: [renamed, snoozed, archived] });
  expect(report).toHaveBeenLastCalledWith(null, [{ ...hint("a"), title: "Renamed" }]);
  rerender({ ...initialProps, threads: [] });
  expect(report).toHaveBeenLastCalledWith(null, []);
});
