import { StrictMode, createElement, useLayoutEffect, type ReactNode } from "react";
import { act, render, renderHook } from "@testing-library/react";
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

  it("keeps undo and redo history across local auto-save commits and resets on external revisions", async () => {
    const onCommit = vi.fn(async (_draft: string, expectedSequence: number) => ({
      kind: "accepted" as const,
      nextSequence: expectedSequence + 1,
    }));

    const { result, rerender } = renderHook(
      (props: { baseValue: string; baseSequence: number }) =>
        useCanvasEditSession({
          baseValue: props.baseValue,
          baseSequence: props.baseSequence,
          editable: true,
          onCommit,
          settleMs: 1_000,
        }),
      { initialProps: { baseValue: "v1", baseSequence: 1 } },
    );

    act(() => {
      result.current.edit("v2-local");
    });

    // Auto-save commits v2-local as sequence 2, then parent echoes baseSequence=2 / baseValue="v2-local".
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_100);
    });
    expect(onCommit).toHaveBeenCalledWith("v2-local", 1);
    expect(result.current.dirty).toBe(false);

    rerender({ baseValue: "v2-local", baseSequence: 2 });

    // Local commit echo must NOT wipe undo history.
    expect(result.current.canUndo).toBe(true);
    act(() => {
      result.current.undo();
    });
    expect(result.current.draft).toBe("v1");
    expect(result.current.dirty).toBe(true);
    expect(result.current.canRedo).toBe(true);

    // Flushing the undone state saves against sequence 2 -> sequence 3, keeping redo intact.
    await act(async () => {
      expect(await result.current.flush()).toBe(true);
    });
    expect(onCommit).toHaveBeenLastCalledWith("v1", 2);
    rerender({ baseValue: "v1", baseSequence: 3 });
    expect(result.current.canRedo).toBe(true);

    // An external revision (sequence 4, not our local commit) resets undo/redo and adopts the new base.
    rerender({ baseValue: "agent-v4", baseSequence: 4 });
    expect(result.current.draft).toBe("agent-v4");
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
  });

  it("performs clean single-step undo and redo under React StrictMode", () => {
    const onCommit = vi.fn(async (_draft: string, expectedSequence: number) => ({
      kind: "accepted" as const,
      nextSequence: expectedSequence + 1,
    }));

    const wrapper = ({ children }: { readonly children: ReactNode }) =>
      createElement(StrictMode, null, children);

    const { result } = renderHook(
      () =>
        useCanvasEditSession({
          baseValue: "step-0",
          baseSequence: 1,
          editable: true,
          onCommit,
          settleMs: 0,
        }),
      { wrapper },
    );

    act(() => {
      result.current.edit("step-1");
    });
    act(() => {
      result.current.edit("step-2");
    });

    act(() => {
      result.current.undo();
    });
    expect(result.current.draft).toBe("step-1");
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(true);

    act(() => {
      result.current.redo();
    });
    expect(result.current.draft).toBe("step-2");
    expect(result.current.canRedo).toBe(false);
  });

  it("keeps a redo dirty while an undone snapshot is still saving and flushes the redone state after it completes", async () => {
    let resolveUndoSave: ((value: { kind: "accepted"; nextSequence: number }) => void) | undefined;
    const onCommit = vi.fn((draft: string, expectedSequence: number) => {
      if (draft === "A" && expectedSequence === 2) {
        return new Promise<{ kind: "accepted"; nextSequence: number }>((resolve) => {
          resolveUndoSave = resolve;
        });
      }
      return Promise.resolve({ kind: "accepted" as const, nextSequence: expectedSequence + 1 });
    });

    const { result, rerender } = renderHook(
      (props: { baseValue: string; baseSequence: number }) =>
        useCanvasEditSession({
          baseValue: props.baseValue,
          baseSequence: props.baseSequence,
          editable: true,
          onCommit,
          settleMs: 1_000,
        }),
      { initialProps: { baseValue: "A", baseSequence: 1 } },
    );

    // Edit A -> B and commit B as sequence 2.
    act(() => {
      result.current.edit("B");
    });
    await act(async () => {
      expect(await result.current.flush()).toBe(true);
    });
    expect(onCommit).toHaveBeenLastCalledWith("B", 1);
    expect(result.current.dirty).toBe(false);
    rerender({ baseValue: "B", baseSequence: 2 });

    // Undo back to A and let auto-save begin committing A (stays in flight).
    act(() => {
      result.current.undo();
    });
    expect(result.current.draft).toBe("A");
    expect(result.current.dirty).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_050);
    });
    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(onCommit).toHaveBeenLastCalledWith("A", 2);
    expect(result.current.saving).toBe(true);

    // Redo back to B while A is still saving: B must stay dirty because A is about to land.
    act(() => {
      result.current.redo();
    });
    expect(result.current.draft).toBe("B");
    expect(result.current.dirty).toBe(true);

    // Complete A's in-flight save -> server now holds A at sequence 3, so B must flush next.
    await act(async () => {
      resolveUndoSave?.({ kind: "accepted", nextSequence: 3 });
      await Promise.resolve();
    });
    expect(result.current.dirty).toBe(true);

    // Follow-up settle commits B against sequence 3 -> sequence 4.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_050);
    });
    expect(onCommit).toHaveBeenCalledTimes(3);
    expect(onCommit).toHaveBeenLastCalledWith("B", 3);
    expect(result.current.dirty).toBe(false);
  });

  it("keeps an undo dirty while a newer snapshot is still saving and flushes the undone state after it completes", async () => {
    let resolveEditSave: ((value: { kind: "accepted"; nextSequence: number }) => void) | undefined;
    const onCommit = vi.fn((draft: string, expectedSequence: number) => {
      if (draft === "B" && expectedSequence === 1) {
        return new Promise<{ kind: "accepted"; nextSequence: number }>((resolve) => {
          resolveEditSave = resolve;
        });
      }
      return Promise.resolve({ kind: "accepted" as const, nextSequence: expectedSequence + 1 });
    });

    const { result } = renderHook(() =>
      useCanvasEditSession({
        baseValue: "A",
        baseSequence: 1,
        editable: true,
        onCommit,
        settleMs: 1_000,
      }),
    );

    act(() => {
      result.current.edit("B");
    });

    let firstFlush: Promise<boolean> | undefined;
    act(() => {
      firstFlush = result.current.flush();
    });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenLastCalledWith("B", 1);

    // Undo back to A while B's commit is still in flight.
    act(() => {
      result.current.undo();
    });
    expect(result.current.draft).toBe("A");
    expect(result.current.dirty).toBe(true);

    // Resolve B's save -> server holds B at sequence 2, so A must flush next.
    await act(async () => {
      resolveEditSave?.({ kind: "accepted", nextSequence: 2 });
      await firstFlush;
      await Promise.resolve();
    });
    expect(result.current.dirty).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_050);
    });
    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(onCommit).toHaveBeenLastCalledWith("A", 2);
    expect(result.current.dirty).toBe(false);
  });

  it("keeps an undone draft dirty when an external revision arrived while editing so explicit Save still flushes", async () => {
    const onCommit = vi.fn(async (_draft: string, expectedSequence: number) => ({
      kind: "accepted" as const,
      nextSequence: expectedSequence + 1,
    }));

    const { result, rerender } = renderHook(
      (props: { baseValue: string; baseSequence: number }) =>
        useCanvasEditSession({
          baseValue: props.baseValue,
          baseSequence: props.baseSequence,
          editable: true,
          onCommit,
          settleMs: 0,
        }),
      { initialProps: { baseValue: "A", baseSequence: 1 } },
    );

    act(() => {
      result.current.edit("B");
    });
    expect(result.current.draft).toBe("B");
    expect(result.current.dirty).toBe(true);

    // An external revision lands on the server while the local edit is dirty.
    rerender({ baseValue: "C", baseSequence: 2 });

    // Undoing back to A must stay dirty because the server now holds C, not A.
    act(() => {
      result.current.undo();
    });
    expect(result.current.draft).toBe("A");
    expect(result.current.dirty).toBe(true);

    // Redoing and undoing again still keeps A dirty against the external revision.
    act(() => {
      result.current.redo();
    });
    expect(result.current.draft).toBe("B");
    expect(result.current.dirty).toBe(true);
    act(() => {
      result.current.undo();
    });
    expect(result.current.draft).toBe("A");
    expect(result.current.dirty).toBe(true);

    // Explicit Save must flush A instead of skipping a falsely clean draft.
    await act(async () => {
      expect(await result.current.flush()).toBe(true);
    });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith("A", 1);
    expect(result.current.dirty).toBe(false);

    // Once A is accepted, further edit + undo back to A returns cleanly to A.
    act(() => {
      result.current.edit("D");
    });
    expect(result.current.dirty).toBe(true);
    act(() => {
      result.current.undo();
    });
    expect(result.current.draft).toBe("A");
    expect(result.current.dirty).toBe(false);
  });

  it("surfaces a stale conflict when flushing an undone draft behind an external revision and cleans up on discard", async () => {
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
      { initialProps: { baseValue: "A", baseSequence: 1 } },
    );

    act(() => {
      result.current.edit("B");
    });
    rerender({ baseValue: "C", baseSequence: 2 });

    // Undoing back to A stays dirty and attempting to save surfaces the conflict.
    act(() => {
      result.current.undo();
    });
    expect(result.current.draft).toBe("A");
    expect(result.current.dirty).toBe(true);

    await act(async () => {
      expect(await result.current.flush()).toBe(false);
    });
    expect(onCommit).toHaveBeenCalledWith("A", 1);
    expect(result.current.staleConflict).toBe("Head moved to v2.");
    expect(result.current.dirty).toBe(true);

    // Editing to match C while still pinned to sequence 1 stays dirty until discarded.
    act(() => {
      result.current.edit("C");
    });
    expect(result.current.dirty).toBe(true);
    act(() => {
      result.current.undo();
    });
    expect(result.current.draft).toBe("A");
    expect(result.current.dirty).toBe(true);

    // Discarding adopts C at sequence 2 so subsequent edit + undo clears dirty cleanly.
    act(() => {
      result.current.discard();
    });
    expect(result.current.draft).toBe("C");
    expect(result.current.dirty).toBe(false);
    expect(result.current.staleConflict).toBeUndefined();

    act(() => {
      result.current.edit("D");
    });
    act(() => {
      result.current.undo();
    });
    expect(result.current.draft).toBe("C");
    expect(result.current.dirty).toBe(false);
  });

  it("keeps a saved draft clean before the parent echoes its commit and treats an external revision on redo as dirty", async () => {
    const onCommit = vi.fn(async (_draft: string, expectedSequence: number) => ({
      kind: "accepted" as const,
      nextSequence: expectedSequence + 1,
    }));

    const { result, rerender } = renderHook(
      (props: { baseValue: string; baseSequence: number }) =>
        useCanvasEditSession({
          baseValue: props.baseValue,
          baseSequence: props.baseSequence,
          editable: true,
          onCommit,
          settleMs: 0,
        }),
      { initialProps: { baseValue: "A", baseSequence: 1 } },
    );

    // Edit A -> B and save B while parent props still hold stale (A, 1).
    act(() => {
      result.current.edit("B");
    });
    await act(async () => {
      expect(await result.current.flush()).toBe(true);
    });
    expect(result.current.draft).toBe("B");
    expect(result.current.dirty).toBe(false);

    // Undo to A (dirty) and redo back to B (clean again) before the echo arrives.
    act(() => {
      result.current.undo();
    });
    expect(result.current.draft).toBe("A");
    expect(result.current.dirty).toBe(true);
    act(() => {
      result.current.redo();
    });
    expect(result.current.draft).toBe("B");
    expect(result.current.dirty).toBe(false);

    // Undo to A, receive an external revision (C, 3), then redo back to B:
    // B must stay dirty because the server now holds C at sequence 3.
    act(() => {
      result.current.undo();
    });
    rerender({ baseValue: "C", baseSequence: 3 });
    act(() => {
      result.current.redo();
    });
    expect(result.current.draft).toBe("B");
    expect(result.current.dirty).toBe(true);
  });

  it("treats a freshly deserialized echo loaded during an in-flight commit as our own commit rather than an external revision", async () => {
    const initial = { title: "A" };
    const edited = { title: "B" };
    const nextEdit = { title: "C" };
    let resolveCommit: ((value: { kind: "accepted"; nextSequence: number }) => void) | undefined;

    const onCommit = vi.fn(
      () =>
        new Promise<{ kind: "accepted"; nextSequence: number }>((resolve) => {
          resolveCommit = resolve;
        }),
    );

    const { result, rerender } = renderHook(
      (props: { baseValue: { title: string }; baseSequence: number }) =>
        useCanvasEditSession({
          baseValue: props.baseValue,
          baseSequence: props.baseSequence,
          editable: true,
          onCommit,
          settleMs: 0,
        }),
      { initialProps: { baseValue: initial, baseSequence: 1 } },
    );

    act(() => {
      result.current.edit(edited);
    });

    let flushPromise: Promise<boolean> | undefined;
    act(() => {
      flushPromise = result.current.flush();
    });

    // Mirror CanvasWorkspaceTab loading a freshly parsed object at sequence 2
    // before onCommit returns.
    rerender({ baseValue: { title: "B" }, baseSequence: 2 });

    await act(async () => {
      resolveCommit?.({ kind: "accepted", nextSequence: 2 });
      expect(await flushPromise).toBe(true);
    });
    expect(result.current.draft).toStrictEqual(edited);
    expect(result.current.dirty).toBe(false);

    // Edit B -> C then undo back to B: must clear dirty cleanly because the seq 2
    // echo was our own commit, not an external revision.
    act(() => {
      result.current.edit(nextEdit);
    });
    expect(result.current.dirty).toBe(true);
    act(() => {
      result.current.undo();
    });
    expect(result.current.draft).toStrictEqual(edited);
    expect(result.current.dirty).toBe(false);
  });

  it("applies an edit synchronously right after baseValue loads before passive sync effects run", async () => {
    const onCommit = vi.fn(
      async (_draft: { readonly title: string } | undefined, expectedSequence: number) => ({
        kind: "accepted" as const,
        nextSequence: expectedSequence + 1,
      }),
    );

    let firedBeforePassiveEffect = false;
    let latestDraft: { readonly title: string } | undefined;
    let latestDirty = false;
    function Probe(props: {
      readonly baseValue: { readonly title: string } | undefined;
      readonly baseSequence: number;
    }) {
      const session = useCanvasEditSession<{ readonly title: string } | undefined>({
        baseValue: props.baseValue,
        baseSequence: props.baseSequence,
        editable: props.baseValue !== undefined,
        onCommit,
        settleMs: 0,
      });
      latestDraft = session.draft;
      latestDirty = session.dirty;
      useLayoutEffect(() => {
        if (props.baseValue !== undefined && !firedBeforePassiveEffect) {
          firedBeforePassiveEffect = true;
          session.edit((current) =>
            current === undefined ? current : { title: `${current.title} Edited` },
          );
          void session.flush();
        }
      }, [props.baseValue, session]);
      return null;
    }

    const { rerender } = render(<Probe baseSequence={0} baseValue={undefined} />);
    await act(async () => {
      rerender(<Probe baseSequence={3} baseValue={{ title: "Loaded" }} />);
    });

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith({ title: "Loaded Edited" }, 3);
    expect(latestDraft).toEqual({ title: "Loaded Edited" });
    expect(latestDirty).toBe(false);
  });

  it("keeps what stood before the host's own-click version one Undo away", () => {
    const { result, rerender } = renderHook(
      (base: { readonly value: string; readonly sequence: number }) =>
        useCanvasEditSession({
          baseValue: base.value,
          baseSequence: base.sequence,
          editable: true,
          onCommit: async (_draft: string, expectedSequence: number) => ({
            kind: "accepted" as const,
            nextSequence: expectedSequence + 1,
          }),
        }),
      { initialProps: { value: "Figures", sequence: 1 } },
    );
    act(() => result.current.takeOwnStep(2));
    rerender({ value: "Slides", sequence: 2 });
    expect(result.current.draft).toBe("Slides");
    expect(result.current.canUndo).toBe(true);
    act(() => result.current.undo());
    expect(result.current.draft).toBe("Figures");
    expect(result.current.dirty).toBe(true);

    // Anyone else's version still clears the steps, since they are not the person's.
    act(() => result.current.discard());
    rerender({ value: "Someone else's", sequence: 3 });
    expect(result.current.canUndo).toBe(false);
  });

  it("drains follow-up edits made during an in-flight save when flush({ drain: true }) is awaited", async () => {
    let resolveFirst: ((value: { kind: "accepted"; nextSequence: number }) => void) | undefined;
    let resolveSecond:
      | ((
          value: { kind: "accepted"; nextSequence: number } | { kind: "denied"; message: string },
        ) => void)
      | undefined;
    const onCommit = vi.fn((draft: string, expectedSequence: number) => {
      if (draft === "First" && expectedSequence === 1) {
        return new Promise<{ kind: "accepted"; nextSequence: number }>((resolve) => {
          resolveFirst = resolve;
        });
      }
      if (draft === "Second" && expectedSequence === 2) {
        return new Promise<
          { kind: "accepted"; nextSequence: number } | { kind: "denied"; message: string }
        >((resolve) => {
          resolveSecond = resolve;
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
      result.current.edit("First");
    });
    let drainPromise: Promise<boolean> | undefined;
    act(() => {
      drainPromise = result.current.flush({ drain: true });
    });
    expect(onCommit).toHaveBeenCalledTimes(1);

    // Edit again while the first save is still in flight.
    act(() => {
      result.current.edit("Second");
    });

    // Accept the first save: drainPromise MUST wait for "Second" rather than resolving true early!
    let settled = false;
    let drainResult: boolean | undefined;
    void drainPromise?.then((ok) => {
      settled = true;
      drainResult = ok;
    });

    await act(async () => {
      resolveFirst?.({ kind: "accepted", nextSequence: 2 });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(settled).toBe(false);
    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(onCommit).toHaveBeenLastCalledWith("Second", 2);

    // Reject the second save: drainPromise must resolve false and keep the edit dirty with error.
    await act(async () => {
      resolveSecond?.({ kind: "denied", message: "Second save failed." });
      await drainPromise;
    });
    expect(settled).toBe(true);
    expect(drainResult).toBe(false);
    expect(result.current.dirty).toBe(true);
    expect(result.current.errorMessage).toBe("Second save failed.");
  });

  it("discardIfUnchanged only clears the buffer when the draft has not changed", () => {
    const onCommit = vi.fn(async (_draft: string, expectedSequence: number) => ({
      kind: "accepted" as const,
      nextSequence: expectedSequence + 1,
    }));
    const { result } = renderHook(() =>
      useCanvasEditSession({
        baseValue: "Base",
        baseSequence: 1,
        editable: true,
        onCommit,
        settleMs: 1_000,
      }),
    );

    act(() => {
      result.current.edit("Draft 1");
    });
    const firstSnapshot = result.current.getDraft();
    act(() => {
      result.current.edit("Draft 2");
    });

    // Stale snapshot must NOT clear newer "Draft 2".
    let cleared = true;
    act(() => {
      cleared = result.current.discardIfUnchanged(firstSnapshot);
    });
    expect(cleared).toBe(false);
    expect(result.current.draft).toBe("Draft 2");
    expect(result.current.dirty).toBe(true);

    // Matching snapshot clears cleanly.
    const latestSnapshot = result.current.getDraft();
    act(() => {
      cleared = result.current.discardIfUnchanged(latestSnapshot);
    });
    expect(cleared).toBe(true);
    expect(result.current.draft).toBe("Base");
    expect(result.current.dirty).toBe(false);
  });

  it("discardIfUnchanged adopts the latest authoritative base and sequence even when captured before a head update", async () => {
    const onCommit = vi.fn(async (_draft: string, expectedSequence: number) => ({
      kind: "accepted" as const,
      nextSequence: expectedSequence + 1,
    }));
    const { result, rerender } = renderHook(
      (props: { readonly baseValue: string; readonly baseSequence: number }) =>
        useCanvasEditSession({
          baseValue: props.baseValue,
          baseSequence: props.baseSequence,
          editable: true,
          onCommit,
          settleMs: 1_000,
        }),
      { initialProps: { baseValue: "Owner v2", baseSequence: 2 } },
    );

    act(() => {
      result.current.edit("Guest draft");
    });
    const capturedSnapshot = result.current.getDraft();
    const capturedDiscard = result.current.discardIfUnchanged;

    // Owner advances head to sequence 3 while the guest draft is still dirty.
    rerender({ baseValue: "Owner v3", baseSequence: 3 });

    // Calling the previously captured `discardIfUnchanged` MUST adopt "Owner v3" at sequence 3!
    act(() => {
      expect(capturedDiscard(capturedSnapshot)).toBe(true);
    });
    expect(result.current.draft).toBe("Owner v3");
    expect(result.current.dirty).toBe(false);
    expect(result.current.getBaseSequence()).toBe(3);

    // Next edit submits expectedSequence 3, not obsolete 2.
    act(() => {
      result.current.edit("Guest edit on v3");
    });
    await act(async () => {
      expect(await result.current.flush()).toBe(true);
    });
    expect(onCommit).toHaveBeenCalledWith("Guest edit on v3", 3);
  });
});
