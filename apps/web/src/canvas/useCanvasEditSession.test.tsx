import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCanvasEditSession } from "./useCanvasEditSession";

describe("useCanvasEditSession", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("coalesces rapid edits within 600ms, supports Cmd+Z undo/redo, and commits after idle settle", async () => {
    let clock = 1_000;
    const onCommit = vi.fn(async (_draft: string, expectedSequence: number) => ({
      kind: "accepted" as const,
      nextSequence: expectedSequence + 1,
    }));

    const { result } = renderHook(() =>
      useCanvasEditSession({
        baseValue: "Hello",
        baseSequence: 1,
        editable: true,
        onCommit,
        now: () => clock,
      }),
    );

    act(() => {
      result.current.edit("Hello w", "para-1");
      clock += 200;
      result.current.edit("Hello world", "para-1");
    });
    expect(result.current.draft).toBe("Hello world");
    expect(result.current.dirty).toBe(true);
    expect(result.current.canUndo).toBe(true);

    // One undo reverts the coalesced typing burst back to "Hello".
    act(() => {
      result.current.handleKeyDown({
        key: "z",
        metaKey: true,
        ctrlKey: false,
        shiftKey: false,
        preventDefault: () => undefined,
      });
    });
    expect(result.current.draft).toBe("Hello");
    expect(result.current.canRedo).toBe(true);

    // Shift+Cmd+Z redoes back to "Hello world".
    act(() => {
      result.current.handleKeyDown({
        key: "z",
        metaKey: true,
        ctrlKey: false,
        shiftKey: true,
        preventDefault: () => undefined,
      });
    });
    expect(result.current.draft).toBe("Hello world");

    // Idle settle commits once after 2.5s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_600);
    });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith("Hello world", 1);
    expect(result.current.dirty).toBe(false);
  });

  it("preserves unsaved local edits when the host refuses a stale version", async () => {
    const onCommit = vi.fn(async () => ({
      kind: "stale" as const,
      message: "Head moved to v2 while editing.",
    }));

    const { result } = renderHook(() =>
      useCanvasEditSession({
        baseValue: "Draft A",
        baseSequence: 1,
        editable: true,
        onCommit,
        settleMs: 0,
      }),
    );

    act(() => {
      result.current.edit("Draft A edited");
    });

    await act(async () => {
      const ok = await result.current.flush();
      expect(ok).toBe(false);
    });

    expect(result.current.draft).toBe("Draft A edited");
    expect(result.current.dirty).toBe(true);
    expect(result.current.staleConflict).toBe("Head moved to v2 while editing.");
  });

  it("keeps a dirty draft pinned to its original base sequence until discarded", async () => {
    const onCommit = vi.fn(async (_draft: string, expectedSequence: number) =>
      expectedSequence < 2
        ? { kind: "stale" as const, message: "Head moved to v2." }
        : { kind: "accepted" as const, nextSequence: expectedSequence + 1 },
    );

    const { result, rerender } = renderHook(
      (props: { baseValue: string; baseSequence: number }) =>
        useCanvasEditSession({
          baseValue: props.baseValue,
          baseSequence: props.baseSequence,
          editable: true,
          onCommit,
          settleMs: 0,
        }),
      { initialProps: { baseValue: "Head v1", baseSequence: 1 } },
    );

    act(() => {
      result.current.edit("Head v1 local draft");
    });

    // Authoritative head advances (e.g. version restore or spreadsheet import)
    // while local edits are still dirty.
    rerender({ baseValue: "Restored v2", baseSequence: 2 });

    await act(async () => {
      const ok = await result.current.flush();
      expect(ok).toBe(false);
    });
    expect(onCommit).toHaveBeenCalledWith("Head v1 local draft", 1);
    expect(result.current.staleConflict).toBe("Head moved to v2.");

    // Discarding rebases both the draft and its pinned sequence onto v2.
    act(() => {
      result.current.discard();
    });
    expect(result.current.draft).toBe("Restored v2");
    expect(result.current.dirty).toBe(false);

    act(() => {
      result.current.edit("Restored v2 edited");
    });
    await act(async () => {
      const ok = await result.current.flush();
      expect(ok).toBe(true);
    });
    expect(onCommit).toHaveBeenLastCalledWith("Restored v2 edited", 2);
  });

  it("flushes edits made during a slow in-flight save once that save completes", async () => {
    let resolveFirst: ((value: { kind: "accepted"; nextSequence: number }) => void) | undefined;
    const onCommit = vi.fn((draft: string, expectedSequence: number) => {
      if (draft === "First edit") {
        return new Promise<{ kind: "accepted"; nextSequence: number }>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve({ kind: "accepted" as const, nextSequence: expectedSequence + 1 });
    });

    const { result } = renderHook(() =>
      useCanvasEditSession({
        baseValue: "Start",
        baseSequence: 1,
        editable: true,
        onCommit,
        settleMs: 1_000,
      }),
    );

    act(() => {
      result.current.edit("First edit");
    });

    // Kick off save #1 (stays in flight).
    let firstFlushPromise: Promise<boolean> | undefined;
    act(() => {
      firstFlushPromise = result.current.flush();
    });
    expect(onCommit).toHaveBeenCalledTimes(1);

    // Edit again while save #1 is still in flight and advance past the settle window.
    act(() => {
      result.current.edit("Second edit");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_200);
    });
    expect(onCommit).toHaveBeenCalledTimes(1);

    // Complete save #1 -> queued follow-up flush commits "Second edit" against sequence 2.
    await act(async () => {
      resolveFirst?.({ kind: "accepted", nextSequence: 2 });
      await firstFlushPromise;
      await Promise.resolve();
    });

    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(onCommit).toHaveBeenLastCalledWith("Second edit", 2);
    expect(result.current.dirty).toBe(false);
  });

  it("flushes dirty edits on unmount before the idle settle timer fires", () => {
    const onCommit = vi.fn(async (_draft: string, expectedSequence: number) => ({
      kind: "accepted" as const,
      nextSequence: expectedSequence + 1,
    }));

    const { result, unmount } = renderHook(() =>
      useCanvasEditSession({
        baseValue: "Initial",
        baseSequence: 3,
        editable: true,
        onCommit,
        settleMs: 2_500,
      }),
    );

    act(() => {
      result.current.edit("Edited before unmount");
    });
    expect(onCommit).not.toHaveBeenCalled();

    unmount();
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith("Edited before unmount", 3);
  });

  it("awaits an in-flight save when flush is called concurrently and propagates its failure", async () => {
    let resolveSave:
      | ((
          value: { kind: "accepted"; nextSequence: number } | { kind: "denied"; message: string },
        ) => void)
      | undefined;
    const onCommit = vi.fn(
      () =>
        new Promise<
          { kind: "accepted"; nextSequence: number } | { kind: "denied"; message: string }
        >((resolve) => {
          resolveSave = resolve;
        }),
    );

    const { result } = renderHook(() =>
      useCanvasEditSession({
        baseValue: "Start",
        baseSequence: 1,
        editable: true,
        onCommit,
        settleMs: 2_500,
      }),
    );

    act(() => {
      result.current.edit("Updated");
    });

    let blurFlush!: Promise<boolean>;
    let exportFlush!: Promise<boolean>;
    let exportSettled = false;
    act(() => {
      blurFlush = result.current.flush();
      exportFlush = result.current.flush().then((ok) => {
        exportSettled = true;
        return ok;
      });
    });

    await act(async () => {
      await Promise.resolve();
    });
    expect(exportSettled).toBe(false);

    await act(async () => {
      resolveSave?.({ kind: "accepted", nextSequence: 2 });
      expect(await blurFlush).toBe(true);
      expect(await exportFlush).toBe(true);
    });
    expect(exportSettled).toBe(true);
    expect(onCommit).toHaveBeenCalledTimes(1);

    // A failing in-flight save returns false to the awaiting caller as well.
    act(() => {
      result.current.edit("Will fail");
    });
    act(() => {
      blurFlush = result.current.flush();
      exportFlush = result.current.flush();
    });
    await act(async () => {
      resolveSave?.({ kind: "denied", message: "Refused" });
      expect(await blurFlush).toBe(false);
      expect(await exportFlush).toBe(false);
    });
  });
});
