import type { ContextClient } from "@octant/client-runtime/context-client";
import { ContextClientFailure } from "@octant/client-runtime/context-client";
import type { ContextCommand } from "@octant/contracts";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  compactionStateFixture,
  contextFixture,
  contextReconnectFixture,
  contextReplayFixture,
} from "./contextFixtures";
import { useContextController } from "./useContextController";

const subject = contextFixture().subject;

describe("useContextController", () => {
  it("stays idle without an active subject and loads when pane focus supplies one", async () => {
    const inspect = vi.fn<ContextClient["inspect"]>(async () => contextFixture());
    const client = fakeClient({ inspect });
    const { rerender, result } = renderHook(
      ({ activeSubject }) => useContextController({ client, subject: activeSubject }),
      { initialProps: { activeSubject: undefined as typeof subject | undefined } },
    );
    expect(result.current.status).toBe("idle");
    expect(inspect).not.toHaveBeenCalled();

    rerender({ activeSubject: subject });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(inspect).toHaveBeenCalledWith({ subject }, expect.any(AbortSignal));
  });

  it("asks again when the subject's own turns have moved on", async () => {
    // The snapshot is a measurement of a conversation that keeps growing. Loading
    // it once per subject left the meter reporting the turn the thread was opened
    // on, so the number a reader consulted before sending was stale by every turn
    // they had sent since.
    const inspect = vi.fn<ContextClient["inspect"]>(async () => contextFixture());
    const client = fakeClient({ inspect });
    const { rerender, result } = renderHook(
      ({ revision }) => useContextController({ client, revision, subject }),
      { initialProps: { revision: 1 } },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(inspect).toHaveBeenCalledTimes(1);

    rerender({ revision: 2 });
    await waitFor(() => expect(inspect).toHaveBeenCalledTimes(2));
  });

  it("loads the first context plan when a previously unplanned thread advances", async () => {
    const inspect = vi
      .fn<ContextClient["inspect"]>()
      .mockRejectedValueOnce(new ContextClientFailure("not-planned", "No plan yet."))
      .mockResolvedValue(contextFixture());
    const client = fakeClient({ inspect });
    const { rerender, result } = renderHook(
      ({ revision }) => useContextController({ client, revision, subject }),
      { initialProps: { revision: 1 } },
    );
    await waitFor(() => expect(result.current.status).toBe("not-planned"));
    rerender({ revision: 2 });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(inspect).toHaveBeenLastCalledWith({ subject }, expect.any(AbortSignal));
    expect(inspect).toHaveBeenCalledTimes(2);
  });

  it("does not ask again while the subject and its turns are unchanged", async () => {
    const inspect = vi.fn<ContextClient["inspect"]>(async () => contextFixture());
    const client = fakeClient({ inspect });
    const { rerender, result } = renderHook(
      ({ revision }) => useContextController({ client, revision, subject }),
      { initialProps: { revision: 1 } },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    rerender({ revision: 1 });
    rerender({ revision: 1 });
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it("asks for a turn that arrived while the first reading was still in flight", async () => {
    // The opening request carries no `afterSequence`, so it can answer with a
    // reading taken before that turn existed. Treating the turn as observed
    // while nothing was on screen yet dropped it: no later change would ask
    // again, and the meter stayed a turn behind for the rest of the session.
    let release: (() => void) | undefined;
    const opening = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inspect = vi.fn<ContextClient["inspect"]>(async (request) => {
      if (request.afterSequence === undefined) await opening;
      return contextFixture();
    });
    const client = fakeClient({ inspect });
    const { rerender, result } = renderHook(
      ({ revision }) => useContextController({ client, revision, subject }),
      { initialProps: { revision: 1 } },
    );
    await waitFor(() => expect(inspect).toHaveBeenCalledTimes(1));

    rerender({ revision: 2 });
    await act(async () => {
      release?.();
      await opening;
    });

    await waitFor(() => expect(inspect).toHaveBeenCalledTimes(2));
    expect(result.current.status).toBe("ready");
  });

  it("does not ask a newly opened subject for the previous subject's sequence", async () => {
    // Subject and turn move together when the reader switches threads. The
    // subject effect clears the reading first, but this render still holds the
    // one it cleared, and a thread opened behind the one left behind would have
    // its answer refused as stale.
    const other = {
      aggregateType: subject.aggregateType,
      aggregateId: "10000000-0000-4000-8000-000000000002",
    } as typeof subject;
    const inspect = vi.fn<ContextClient["inspect"]>(async (request) =>
      contextFixture({
        sequence: String(request.subject.aggregateId) === String(subject.aggregateId) ? 40 : 8,
      }),
    );
    const client = fakeClient({ inspect });
    const { rerender, result } = renderHook(
      ({ activeSubject, revision }) =>
        useContextController({ client, revision, subject: activeSubject }),
      { initialProps: { activeSubject: subject, revision: 1 } },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    rerender({ activeSubject: other, revision: 2 });
    await waitFor(() => expect(result.current.snapshot?.sequence).toBe(8));

    const askedOther = inspect.mock.calls.filter(
      ([request]) => String(request.subject.aggregateId) === String(other.aggregateId),
    );
    expect(askedOther.length).toBeGreaterThan(0);
    for (const [request] of askedOther) {
      expect(request.afterSequence ?? 0).toBeLessThanOrEqual(8);
    }
  });

  it("asks once for a subject that reports no turns of its own", async () => {
    // Folder threads own their controller elsewhere and pass no revision. The
    // mark left by the thread before them still held a number, which read as a
    // turn they had never taken and bought them a second reading.
    const work = {
      aggregateType: subject.aggregateType,
      aggregateId: "10000000-0000-4000-8000-000000000003",
    } as typeof subject;
    const inspect = vi.fn<ContextClient["inspect"]>(async () => contextFixture());
    const client = fakeClient({ inspect });
    const { rerender, result } = renderHook(
      ({
        activeSubject,
        revision,
      }: {
        activeSubject: typeof subject;
        revision: number | undefined;
      }) =>
        useContextController({
          client,
          subject: activeSubject,
          ...(revision === undefined ? {} : { revision }),
        }),
      { initialProps: { activeSubject: subject, revision: 1 as number | undefined } },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(inspect).toHaveBeenCalledTimes(1);

    rerender({ activeSubject: work, revision: undefined });
    await waitFor(() => expect(result.current.status).toBe("ready"));

    expect(inspect).toHaveBeenCalledTimes(2);
  });

  it("loads a replay-aware snapshot and aborts the request on disposal", async () => {
    let signal: AbortSignal | undefined;
    const client = fakeClient({
      inspect: vi.fn(async (_request, requestSignal) => {
        signal = requestSignal;
        return contextFixture({ sequence: 9 });
      }),
    });
    const { result, unmount } = renderHook(() => useContextController({ client, subject }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(client.inspect).toHaveBeenCalledWith({ subject }, expect.any(AbortSignal));
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it("sends turn-scoped pin/exclude commands with the expected manifest identity", async () => {
    const snapshot = contextFixture();
    const execute = vi.fn(async (command: ContextCommand) => ({
      kind: "context-updated" as const,
      snapshot: {
        ...snapshot,
        next: {
          ...snapshot.next,
          manifest: {
            ...snapshot.next.manifest,
            overrides:
              command.kind === "update-context-overrides"
                ? command.overrides
                : snapshot.next.manifest.overrides,
          },
        },
      },
    }));
    const client = fakeClient({ execute });
    const { result } = renderHook(() => useContextController({ client, subject }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const entryId = snapshot.next.manifest.entries[1]!.id;
    await act(() => result.current.setPinned(entryId, true));
    expect(execute).toHaveBeenLastCalledWith(
      {
        kind: "update-context-overrides",
        subject,
        expectedManifestId: snapshot.next.manifest.id,
        overrides: { pinnedEntryIds: [entryId], excludedEntryIds: [] },
      },
      expect.any(AbortSignal),
    );
    await act(() => result.current.setPinned(entryId, false));
    await act(() => result.current.setExcluded(entryId, true));
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "update-context-overrides",
        overrides: { pinnedEntryIds: [], excludedEntryIds: [entryId] },
      }),
      expect.any(AbortSignal),
    );
  });

  it("never publishes the old snapshot to the next project during a covered switch", async () => {
    const client = fakeClient();
    const cached = vi.fn();
    const { rerender, result } = renderHook(
      ({ activeSubject, paused }) => {
        const controller = useContextController({ client, subject: activeSubject, paused });
        useEffect(() => {
          if (controller.snapshot !== undefined) cached(activeSubject, controller.snapshot);
        }, [activeSubject, controller.snapshot]);
        return controller;
      },
      { initialProps: { activeSubject: subject, paused: false } },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const other = {
      ...subject,
      aggregateId: "10000000-0000-4000-8000-000000000002",
    } as typeof subject;
    rerender({ activeSubject: other, paused: true });
    expect(cached).toHaveBeenCalledOnce();
    expect(result.current.snapshot).toBeUndefined();
    expect(client.inspect).toHaveBeenCalledOnce();
  });

  it.each([true, false])(
    "defers inspection during a command, still covered at completion: %s",
    async (stillCovered) => {
      const pending = Promise.withResolvers<Awaited<ReturnType<ContextClient["execute"]>>>();
      const execute = vi.fn<ContextClient["execute"]>(() => pending.promise);
      const inspect = vi
        .fn<ContextClient["inspect"]>()
        .mockResolvedValueOnce(contextFixture())
        .mockResolvedValue(contextReconnectFixture());
      const client = fakeClient({ execute, inspect });
      const { result, rerender } = renderHook(
        (paused) => useContextController({ client, subject, paused }),
        { initialProps: false },
      );
      await waitFor(() => expect(result.current.status).toBe("ready"));
      let command: Promise<void> | undefined;
      act(() => {
        command = result.current.rebuild();
      });
      rerender(true);
      rerender(false);
      // A compaction settled during the edit, just as the pane came back.
      await act(() => result.current.retry());
      expect(execute.mock.calls[0]?.[1]?.aborted).toBe(false);
      expect(inspect).toHaveBeenCalledOnce();
      rerender(stillCovered);
      await act(async () => {
        pending.resolve({ kind: "context-rebuilt", snapshot: contextReplayFixture() });
        await command;
      });
      if (stillCovered) {
        expect(inspect).toHaveBeenCalledOnce();
        expect(result.current.snapshot?.sequence).toBe(10);
        rerender(false);
      }
      await waitFor(() => expect(result.current.snapshot?.sequence).toBe(12));
      expect(inspect).toHaveBeenCalledTimes(2);
      expect(inspect).toHaveBeenLastCalledWith(
        { subject, afterSequence: 10 },
        expect.any(AbortSignal),
      );
    },
  );

  it("reloads authoritative state after a stale command", async () => {
    const inspect = vi
      .fn<ContextClient["inspect"]>()
      .mockResolvedValueOnce(contextFixture({ sequence: 8 }))
      .mockResolvedValueOnce(contextReplayFixture());
    const client = fakeClient({
      inspect,
      execute: vi.fn(async () => {
        throw new ContextClientFailure("stale", "Reload context.");
      }),
    });
    const { result } = renderHook(() => useContextController({ client, subject }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(() => result.current.rebuild());
    await waitFor(() => expect(result.current.snapshot?.sequence).toBe(10));
    expect(inspect).toHaveBeenLastCalledWith(
      { subject, afterSequence: 8 },
      expect.any(AbortSignal),
    );
  });

  it("classifies interruption separately and does not retain raw failures", async () => {
    const client = fakeClient({
      inspect: vi.fn(async () => {
        throw new ContextClientFailure("unavailable", "token=secret");
      }),
    });
    const { result } = renderHook(() => useContextController({ client, subject }));
    await waitFor(() => expect(result.current.status).toBe("disconnected"));
    expect(result.current.errorMessage).toBe("Context is unavailable. Retry the local connection.");
    expect(result.current.errorMessage).not.toContain("secret");
  });

  /**
   * The renderer asks for context while the local service may still be coming
   * up. One refusal used to leave the pane reading "Context is unavailable"
   * for the rest of the session on a host that answered a moment later.
   */
  it("keeps asking for context after an unreachable host, without a manual retry", async () => {
    const inspect = vi
      .fn<ContextClient["inspect"]>()
      .mockRejectedValueOnce(new ContextClientFailure("unavailable", "unreachable"))
      .mockResolvedValue(contextFixture());
    const client = fakeClient({ inspect });
    const { result, unmount } = renderHook(() => useContextController({ client, subject }));

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(inspect.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(result.current.errorMessage).toBeUndefined();
    unmount();
  });

  it("says a thread has no context plan yet rather than reporting a broken connection", async () => {
    const client = fakeClient({
      inspect: vi.fn(async () => {
        throw new ContextClientFailure("not-planned", "This thread has no context plan yet.");
      }),
    });
    const { result } = renderHook(() => useContextController({ client, subject }));
    await waitFor(() => expect(result.current.status).toBe("not-planned"));
    // Nothing to retry and nothing broke, so the panel carries no error at all.
    expect(result.current.errorMessage).toBeUndefined();
  });

  it("replays from the accepted sequence and recovers a reconnected snapshot", async () => {
    const inspect = vi
      .fn<ContextClient["inspect"]>()
      .mockResolvedValueOnce(contextFixture({ sequence: 8 }))
      .mockRejectedValueOnce(new ContextClientFailure("unavailable", "Disconnected."))
      .mockResolvedValueOnce(contextReconnectFixture());
    const client = fakeClient({ inspect });
    const { result, unmount } = renderHook(() => useContextController({ client, subject }));
    await waitFor(() => expect(result.current.snapshot?.sequence).toBe(8));

    // Every attempt after the first resumes from the sequence already accepted,
    // so a recovered pane continues its history rather than restarting it.
    await act(() => result.current.retry());
    await waitFor(() => expect(result.current.snapshot?.sequence).toBe(12));
    expect(result.current.status).toBe("ready");
    expect(inspect).toHaveBeenLastCalledWith(
      { subject, afterSequence: 8 },
      expect.any(AbortSignal),
    );
    unmount();
  });

  it("does not restart loading when an equivalent subject object is rerendered", async () => {
    const inspect = vi.fn<ContextClient["inspect"]>(async () => contextFixture());
    const client = fakeClient({ inspect });
    const { rerender, result } = renderHook(
      ({ activeSubject }) => useContextController({ client, subject: activeSubject }),
      { initialProps: { activeSubject: { ...subject } } },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    rerender({ activeSubject: { ...subject } });
    await Promise.resolve();
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it("refreshes on a bounded cadence instead of starving during continuous 200ms revision ticks", async () => {
    vi.useFakeTimers();
    try {
      let sequence = 1;
      const inspect = vi.fn<ContextClient["inspect"]>(async () =>
        contextFixture({ sequence: sequence++ }),
      );
      const client = fakeClient({ inspect });
      const { rerender, result } = renderHook(
        ({ revision }) => useContextController({ client, revision, subject }),
        { initialProps: { revision: 1 } },
      );
      await act(async () => {
        await Promise.resolve();
      });
      expect(result.current.status).toBe("ready");
      expect(inspect).toHaveBeenCalledTimes(1);

      // Simulate continuous 200ms host-wide streaming revision ticks for 1 second.
      for (let rev = 2; rev <= 6; rev += 1) {
        await act(async () => {
          rerender({ revision: rev });
          await Promise.resolve();
          await vi.advanceTimersByTimeAsync(200);
        });
      }

      // Bounded throttle refreshes repeatedly instead of starving until ticks stop,
      // while coalescing below one inspect per 200ms tick.
      expect(inspect.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(inspect.mock.calls.length).toBeLessThan(6);
    } finally {
      vi.useRealTimers();
    }
  });
});

function fakeClient(overrides: Partial<ContextClient> = {}): ContextClient {
  return {
    inspect: vi.fn(async () => contextFixture()),
    execute: vi.fn(async () => ({ kind: "context-rebuilt" as const, snapshot: contextFixture() })),
    readCompaction: vi.fn(async (subject) => compactionStateFixture(subject)),
    externalContentAvailable: false,
    readExternalContent: vi.fn(),
    clearExternalContent: vi.fn(),
    ...overrides,
  };
}
