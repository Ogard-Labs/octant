import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  decodeMentionableThreadId,
  decodeThreadMessageQueueSnapshot,
  type ThreadMessageQueueResult,
} from "@octant/contracts";
import { useThreadMessageQueue } from "./useThreadMessageQueue";
import { decideFollowUpSubmission } from "./followUpPolicy";
import { ThreadActivityRevisionsContext } from "../polling/ThreadActivityRevisions";
import { createComposerThreadDraftStore } from "../composer/composerThreadDraftStore";
import { readQueueReceipts } from "./threadMessageQueueReceipts";
import { queueTestHost } from "./queueTestHost.test-fixture";

const threadId = "11111111-1111-4111-8111-111111111111";
describe("host-owned follow-up queues", () => {
  it.each(["chat", "work", "code"] as const)(
    "reads the %s queue after reconnect and never dispatches on unmount",
    async (mode) => {
      const host = queueTestHost();
      const first = renderHook(() => useThreadMessageQueue({ mode, threadId, client: host }));
      const second = renderHook(() => useThreadMessageQueue({ mode, threadId, client: host }));
      await waitFor(() =>
        expect(first.result.current.available && second.result.current.available).toBe(true),
      );
      await act(async () => {
        expect(await first.result.current.enqueue({ mode, prompt: "First" })).toBe("accepted");
      });
      await act(async () => {
        window.dispatchEvent(new Event("online"));
      });
      await waitFor(() => expect(second.result.current.snapshot?.items).toHaveLength(1));
      await act(async () => {
        expect(await second.result.current.enqueue({ mode, prompt: "Second" })).toBe("accepted");
      });
      first.unmount();
      second.unmount();
      expect(host.execute).toHaveBeenCalledTimes(2);
      const reopened = renderHook(() => useThreadMessageQueue({ mode, threadId, client: host }));
      await waitFor(() =>
        expect(reopened.result.current.snapshot?.items.map((item) => item.payload?.prompt)).toEqual(
          ["First", "Second"],
        ),
      );
      expect(host.execute).toHaveBeenCalledTimes(2);
    },
  );

  it("refreshes on a version conflict without acknowledging the caller's draft", async () => {
    const host = queueTestHost();
    const first = renderHook(() => useThreadMessageQueue({ mode: "chat", threadId, client: host }));
    const second = renderHook(() =>
      useThreadMessageQueue({ mode: "chat", threadId, client: host }),
    );
    await waitFor(() =>
      expect(first.result.current.available && second.result.current.available).toBe(true),
    );
    await act(async () => {
      await first.result.current.enqueue({ mode: "chat", prompt: "First" });
    });
    const accepted = vi.fn();
    await act(async () => {
      expect(
        await second.result.current.enqueue({ mode: "chat", prompt: "Second" }, accepted),
      ).toBe("refused");
    });
    expect(accepted).not.toHaveBeenCalled();
    expect(second.result.current.snapshot?.items).toHaveLength(1);
    expect(second.result.current.message).toContain("another window");
  });

  it("checks an uncertain acknowledgment with the same identity and transfers ownership only once", async () => {
    const host = queueTestHost();
    host.execute.mockImplementationOnce(async (command) => {
      host.apply(command);
      throw new Error("connection lost");
    });
    const { result } = renderHook(() =>
      useThreadMessageQueue({ mode: "code", threadId, client: host }),
    );
    await waitFor(() => expect(result.current.available).toBe(true));
    const accepted = vi.fn();
    await act(async () => {
      expect(await result.current.enqueue({ mode: "code", prompt: "Keep it" }, accepted)).toBe(
        "unknown",
      );
    });
    expect(accepted).not.toHaveBeenCalled();
    expect(result.current.uncertain).toBe(true);
    await act(async () => {
      expect(await result.current.enqueue({ mode: "code", prompt: "Another" })).toBe("refused");
      await result.current.retry();
    });
    expect(host.execute.mock.calls[1]?.[0]).toEqual(host.execute.mock.calls[0]?.[0]);
    expect(accepted).toHaveBeenCalledOnce();
    expect(result.current.snapshot?.items).toHaveLength(1);
  });

  it("transfers accepted attachment ownership after unmount without dispatching a turn", async () => {
    const host = queueTestHost();
    const response = Promise.withResolvers<ThreadMessageQueueResult>();
    host.execute.mockImplementationOnce(() => response.promise);
    const { result, unmount } = renderHook(() =>
      useThreadMessageQueue({ mode: "work", threadId, client: host }),
    );
    await waitFor(() => expect(result.current.available).toBe(true));
    const accepted = vi.fn();
    let submit = Promise.resolve<unknown>(undefined);
    act(() => {
      submit = result.current.enqueue({ mode: "work", prompt: "Attachment ownership" }, accepted);
    });
    const command = host.execute.mock.calls[0]?.[0];
    if (command === undefined) throw new Error("Expected queue submission");
    unmount();
    response.resolve(host.apply(command));
    await submit;
    expect(accepted).toHaveBeenCalledOnce();
    expect(host.execute).toHaveBeenCalledOnce();
  });

  it.each(["refused", "conflict"] as const)(
    "recovers an uncertain request once after a retried %s even when unmounted",
    async (status) => {
      const host = queueTestHost();
      host.execute.mockRejectedValueOnce(new Error("offline"));
      const response = Promise.withResolvers<ThreadMessageQueueResult>();
      const { result, unmount } = renderHook(() =>
        useThreadMessageQueue({ mode: "chat", threadId, client: host }),
      );
      await waitFor(() => expect(result.current.available).toBe(true));
      const accepted = vi.fn();
      const onRefused = vi.fn();
      await act(async () => {
        expect(
          await result.current.enqueue({ mode: "chat", prompt: "Keep" }, accepted, onRefused),
        ).toBe("unknown");
      });
      expect(onRefused).not.toHaveBeenCalled();
      host.execute.mockImplementationOnce(() => response.promise);
      let retry = Promise.resolve();
      act(() => {
        retry = result.current.retry();
      });
      const command = host.execute.mock.calls[0]?.[0];
      if (command === undefined) throw new Error("Expected enqueue");
      expect(host.execute.mock.calls[1]?.[0]).toEqual(command);
      unmount();
      response.resolve(
        status === "refused"
          ? { status, requestId: command.requestId, reason: "queue-full" }
          : { status, requestId: command.requestId, snapshot: host.snapshot(command.scope) },
      );
      await retry;
      expect(accepted).not.toHaveBeenCalled();
      expect(onRefused).toHaveBeenCalledOnce();
    },
  );

  it("reopens an uncertain submission with its exact receipt even after the host completed it", async () => {
    const host = queueTestHost();
    host.execute.mockImplementationOnce(async (command) => {
      host.apply(command);
      host.publish({ ...host.snapshot(command.scope), items: [] });
      throw new Error("lost response");
    });
    const first = renderHook(() => useThreadMessageQueue({ mode: "code", threadId, client: host }));
    await waitFor(() => expect(first.result.current.available).toBe(true));
    await act(async () => {
      await first.result.current.enqueue({ mode: "code", prompt: "Original" });
    });
    first.unmount();
    const reopened = renderHook(() =>
      useThreadMessageQueue({ mode: "code", threadId, client: host }),
    );
    await waitFor(() => expect(reopened.result.current.available).toBe(true));
    expect(reopened.result.current.uncertain).toBe(true);
    await act(async () => {
      expect(await reopened.result.current.enqueue({ mode: "code", prompt: "New" })).toBe(
        "refused",
      );
      await reopened.result.current.retry();
    });
    expect(host.execute).toHaveBeenCalledTimes(2);
    expect(host.execute.mock.calls[1]?.[0]).toEqual(host.execute.mock.calls[0]?.[0]);
    expect(reopened.result.current.uncertain).toBe(false);
  });

  it("refuses to send if an exact receipt cannot be persisted", async () => {
    const host = queueTestHost();
    const { result } = renderHook(() =>
      useThreadMessageQueue({ mode: "code", threadId, client: host }),
    );
    await waitFor(() => expect(result.current.available).toBe(true));
    const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    const refused = vi.fn();
    try {
      await act(async () => {
        expect(
          await result.current.enqueue({ mode: "code", prompt: "Keep" }, undefined, refused),
        ).toBe("refused");
      });
      expect(host.execute).not.toHaveBeenCalled();
      expect(refused).toHaveBeenCalledOnce();
    } finally {
      storage.mockRestore();
    }
  });

  it.each([
    "unauthorized",
    "authority-revoked",
    "thread-unavailable",
    "not-found",
    "storage-unavailable",
  ] as const)(
    "keeps an uncertain receipt after a retried %s without releasing its attachments",
    async (reason) => {
      const host = queueTestHost();
      host.execute.mockImplementationOnce(async (command) => {
        host.apply(command);
        throw new Error("lost response");
      });
      host.execute.mockImplementationOnce(async (command) => ({
        status: "refused",
        requestId: command.requestId,
        reason,
      }));
      const { result } = renderHook(() =>
        useThreadMessageQueue({ mode: "chat", threadId, client: host }),
      );
      await waitFor(() => expect(result.current.available).toBe(true));
      const accepted = vi.fn();
      const refused = vi.fn();
      await act(async () => {
        await result.current.enqueue({ mode: "chat", prompt: "Original" }, accepted, refused);
      });
      await act(async () => {
        await result.current.retry();
      });
      expect(result.current.uncertain).toBe(true);
      expect(refused).not.toHaveBeenCalled();
      expect(accepted).not.toHaveBeenCalled();
      await act(async () => {
        expect(await result.current.enqueue({ mode: "chat", prompt: "Another" })).toBe("refused");
        await result.current.retry();
      });
      expect(host.execute.mock.calls[1]?.[0]).toEqual(host.execute.mock.calls[0]?.[0]);
      expect(host.execute.mock.calls[2]?.[0]).toEqual(host.execute.mock.calls[0]?.[0]);
      expect(accepted).toHaveBeenCalledOnce();
      expect(refused).not.toHaveBeenCalled();
    },
  );

  it.each([
    "unchanged",
    "caret only",
    "no-op write",
    "newer",
    "edited back",
    "cleared back",
  ] as const)(
    "reconciles a recovered acceptance while preserving a %s draft identity",
    async (scenario) => {
      const host = queueTestHost();
      host.execute.mockImplementationOnce(async (command) => {
        host.apply(command);
        throw new Error("lost response");
      });
      let store = createComposerThreadDraftStore(localStorage);
      const write = (text: string) =>
        store.write("code", threadId, { text, caretIndex: text.length, stagedDropped: false });
      write("Original");
      const draft = { text: "Original", revision: store.revision("code", threadId) };
      const first = renderHook(() =>
        useThreadMessageQueue({
          mode: "code",
          threadId,
          client: host,
          draft: { ...draft, clear: () => store.clear("code", threadId) },
        }),
      );
      await waitFor(() => expect(first.result.current.available).toBe(true));
      await act(async () => {
        await first.result.current.enqueue(
          { mode: "code", prompt: "Original" },
          undefined,
          undefined,
          draft,
        );
      });
      first.unmount();
      store = createComposerThreadDraftStore(localStorage);
      if (scenario === "caret only")
        store.write("code", threadId, { text: "Original", caretIndex: 2, stagedDropped: false });
      if (scenario === "no-op write") write("Original");
      if (scenario === "newer" || scenario === "edited back") write("Newer");
      if (scenario === "cleared back") store.clear("code", threadId);
      if (scenario === "edited back" || scenario === "cleared back") write("Original");
      store = createComposerThreadDraftStore(localStorage);
      const text = store.read("code", threadId)?.text ?? "";
      const clear = vi.fn(() => {
        store.clear("code", threadId);
      });
      const reopened = renderHook(() =>
        useThreadMessageQueue({
          mode: "code",
          threadId,
          client: host,
          draft: { text, revision: store.revision("code", threadId), clear },
        }),
      );
      await waitFor(() => expect(reopened.result.current.available).toBe(true));
      await act(async () => {
        await reopened.result.current.retry();
      });
      if (scenario === "unchanged" || scenario === "caret only" || scenario === "no-op write")
        expect(clear).toHaveBeenCalledOnce();
      else {
        expect(clear).not.toHaveBeenCalled();
        expect(store.read("code", threadId)?.text).toBe(text);
      }
      expect(
        readQueueReceipts("local", { mode: "code", threadId: decodeMentionableThreadId(threadId) }),
      ).toEqual({ status: "ready", receipts: [] });
    },
  );

  it("reconciles an acceptance received after unmount without posting again", async () => {
    const host = queueTestHost();
    const response = Promise.withResolvers<ThreadMessageQueueResult>();
    host.execute.mockImplementationOnce(() => response.promise);
    const clear = vi.fn();
    const draft = { text: "Original", revision: 0, clear };
    const first = renderHook(() =>
      useThreadMessageQueue({ mode: "code", threadId, client: host, draft }),
    );
    await waitFor(() => expect(first.result.current.available).toBe(true));
    let submission = Promise.resolve<unknown>(undefined);
    act(() => {
      submission = first.result.current.enqueue(
        { mode: "code", prompt: "Original" },
        undefined,
        undefined,
        draft,
      );
    });
    await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
    const command = host.execute.mock.calls[0]?.[0];
    if (command === undefined) throw new Error("Expected enqueue");
    first.unmount();
    response.resolve(host.apply(command));
    await submission;
    const reopened = renderHook(() =>
      useThreadMessageQueue({ mode: "code", threadId, client: host, draft }),
    );
    await waitFor(() => expect(reopened.result.current.uncertain).toBe(true));
    await act(async () => {
      await reopened.result.current.retry();
    });
    expect(host.execute).toHaveBeenCalledOnce();
    expect(clear).toHaveBeenCalledOnce();
  });

  it("does not repeat a definitive refusal or its cleanup when receipt removal initially fails", async () => {
    const host = queueTestHost();
    host.execute.mockImplementationOnce(async (command) => ({
      status: "refused",
      requestId: command.requestId,
      reason: "queue-full",
    }));
    const { result } = renderHook(() =>
      useThreadMessageQueue({ mode: "chat", threadId, client: host }),
    );
    await waitFor(() => expect(result.current.available).toBe(true));
    const refused = vi.fn();
    const remove = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      await act(async () => {
        await result.current.enqueue({ mode: "chat", prompt: "Original" }, undefined, refused);
      });
      expect(result.current.uncertain).toBe(true);
    } finally {
      remove.mockRestore();
    }
    await act(async () => {
      await result.current.retry();
    });
    expect(refused).toHaveBeenCalledOnce();
    expect(host.execute).toHaveBeenCalledOnce();
    expect(result.current.uncertain).toBe(false);
  });

  it("does not repeat refusal attachment cleanup after remount when receipt removal initially fails", async () => {
    const host = queueTestHost();
    host.execute.mockImplementationOnce(async (command) => ({
      status: "refused",
      requestId: command.requestId,
      reason: "queue-full",
    }));
    const firstRefused = vi.fn();
    const first = renderHook(() => useThreadMessageQueue({ mode: "code", threadId, client: host }));
    await waitFor(() => expect(first.result.current.available).toBe(true));
    const remove = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      await act(async () => {
        await first.result.current.enqueue(
          { mode: "code", prompt: "Original" },
          undefined,
          firstRefused,
        );
      });
      expect(first.result.current.uncertain).toBe(true);
      expect(firstRefused).toHaveBeenCalledOnce();
    } finally {
      remove.mockRestore();
    }
    first.unmount();

    const recoveredRefused = vi.fn();
    const reopened = renderHook(() =>
      useThreadMessageQueue({
        mode: "code",
        threadId,
        client: host,
        onRecoveredRefused: recoveredRefused,
      }),
    );
    await waitFor(() => expect(reopened.result.current.uncertain).toBe(true));
    await act(async () => {
      await reopened.result.current.retry();
    });
    expect(recoveredRefused).not.toHaveBeenCalled();
    expect(host.execute).toHaveBeenCalledOnce();
    expect(reopened.result.current.uncertain).toBe(false);
  });

  it("invokes refusal cleanup strictly once when two consumers concurrently retry the same refused receipt", async () => {
    const host = queueTestHost();
    host.execute.mockRejectedValueOnce(new Error("offline"));
    const initial = renderHook(() =>
      useThreadMessageQueue({ mode: "code", threadId, client: host }),
    );
    await waitFor(() => expect(initial.result.current.available).toBe(true));
    await act(async () => {
      expect(await initial.result.current.enqueue({ mode: "code", prompt: "Retry once" })).toBe(
        "unknown",
      );
    });
    const command = host.execute.mock.calls[0]?.[0];
    if (command === undefined) throw new Error("Expected enqueue");
    initial.unmount();

    const response = Promise.withResolvers<ThreadMessageQueueResult>();
    host.execute.mockImplementationOnce(() => response.promise);
    const onRefused = vi.fn();
    const consumerA = renderHook(() =>
      useThreadMessageQueue({
        mode: "code",
        threadId,
        client: host,
        onRecoveredRefused: onRefused,
      }),
    );
    const consumerB = renderHook(() =>
      useThreadMessageQueue({
        mode: "code",
        threadId,
        client: host,
        onRecoveredRefused: onRefused,
      }),
    );
    await waitFor(() =>
      expect(consumerA.result.current.uncertain && consumerB.result.current.uncertain).toBe(true),
    );

    let retryA = Promise.resolve();
    let retryB = Promise.resolve();
    act(() => {
      retryA = consumerA.result.current.retry();
      retryB = consumerB.result.current.retry();
    });
    await waitFor(() => expect(host.execute).toHaveBeenCalledTimes(2));

    await act(async () => {
      response.resolve({
        status: "refused",
        requestId: command.requestId,
        reason: "queue-full",
      });
      await Promise.all([retryA, retryB]);
    });

    expect(onRefused).toHaveBeenCalledOnce();
    expect(host.execute).toHaveBeenCalledTimes(2);
    expect(consumerA.result.current.uncertain).toBe(false);
    expect(consumerB.result.current.uncertain).toBe(false);
  });

  it.each(["recoverer-first-concurrent", "recoverer-first-alone", "owner-first"] as const)(
    "runs the mounted submitter's refusal callback instead of orphan cleanup on %s refusal",
    async (order) => {
      const host = queueTestHost();
      host.execute.mockRejectedValueOnce(new Error("offline"));
      const ownerAccepted = vi.fn();
      const ownerRefused = vi.fn();
      const orphanRefused = vi.fn();

      const owner = renderHook(() =>
        useThreadMessageQueue({
          mode: "code",
          threadId,
          client: host,
          onRecoveredRefused: orphanRefused,
        }),
      );
      await waitFor(() => expect(owner.result.current.available).toBe(true));
      await act(async () => {
        expect(
          await owner.result.current.enqueue(
            { mode: "code", prompt: "With attachment" },
            ownerAccepted,
            ownerRefused,
          ),
        ).toBe("unknown");
      });
      const command = host.execute.mock.calls[0]?.[0];
      if (command === undefined) throw new Error("Expected enqueue");
      expect(owner.result.current.uncertain).toBe(true);
      expect(ownerRefused).not.toHaveBeenCalled();

      const recoverer = renderHook(() =>
        useThreadMessageQueue({
          mode: "code",
          threadId,
          client: host,
          onRecoveredRefused: orphanRefused,
        }),
      );
      await waitFor(() => expect(recoverer.result.current.uncertain).toBe(true));

      const response = Promise.withResolvers<ThreadMessageQueueResult>();
      host.execute.mockImplementationOnce(() => response.promise);
      let firstRetry = Promise.resolve();
      let secondRetry = Promise.resolve();
      act(() => {
        if (order === "owner-first") {
          firstRetry = owner.result.current.retry();
          secondRetry = recoverer.result.current.retry();
        } else if (order === "recoverer-first-concurrent") {
          firstRetry = recoverer.result.current.retry();
          secondRetry = owner.result.current.retry();
        } else {
          firstRetry = recoverer.result.current.retry();
        }
      });
      await waitFor(() => expect(host.execute).toHaveBeenCalledTimes(2));

      await act(async () => {
        response.resolve({
          status: "refused",
          requestId: command.requestId,
          reason: "queue-full",
        });
        await Promise.all([firstRetry, secondRetry]);
      });

      expect(ownerRefused).toHaveBeenCalledOnce();
      expect(orphanRefused).not.toHaveBeenCalled();
      expect(ownerAccepted).not.toHaveBeenCalled();
      expect(owner.result.current.uncertain).toBe(false);
      expect(recoverer.result.current.uncertain).toBe(false);
    },
  );

  it("notifies the mounted submitter cleanly when a recovering consumer settles an acceptance first", async () => {
    const host = queueTestHost();
    host.execute.mockImplementationOnce(async (command) => {
      host.apply(command);
      throw new Error("lost response");
    });
    const ownerAccepted = vi.fn();
    const ownerRefused = vi.fn();
    const orphanRefused = vi.fn();

    const owner = renderHook(() =>
      useThreadMessageQueue({
        mode: "code",
        threadId,
        client: host,
        onRecoveredRefused: orphanRefused,
      }),
    );
    await waitFor(() => expect(owner.result.current.available).toBe(true));
    await act(async () => {
      expect(
        await owner.result.current.enqueue(
          { mode: "code", prompt: "Accepted by peer" },
          ownerAccepted,
          ownerRefused,
        ),
      ).toBe("unknown");
    });
    expect(owner.result.current.uncertain).toBe(true);
    expect(ownerAccepted).not.toHaveBeenCalled();

    const recoverer = renderHook(() =>
      useThreadMessageQueue({
        mode: "code",
        threadId,
        client: host,
        onRecoveredRefused: orphanRefused,
      }),
    );
    await waitFor(() => expect(recoverer.result.current.uncertain).toBe(true));

    await act(async () => {
      await recoverer.result.current.retry();
    });

    expect(ownerAccepted).toHaveBeenCalledOnce();
    expect(ownerRefused).not.toHaveBeenCalled();
    expect(orphanRefused).not.toHaveBeenCalled();
    expect(owner.result.current.uncertain).toBe(false);
    expect(recoverer.result.current.uncertain).toBe(false);
    expect(owner.result.current.snapshot?.items).toHaveLength(1);
    expect(recoverer.result.current.snapshot?.items).toHaveLength(1);
  });

  it.each(["concurrent", "sequential"] as const)(
    "never invokes refusal cleanup when another consumer accepts and removes the receipt (%s retry)",
    async (timing) => {
      const host = queueTestHost();
      host.execute.mockImplementationOnce(async (command) => {
        host.apply(command);
        throw new Error("lost response");
      });
      const initial = renderHook(() =>
        useThreadMessageQueue({ mode: "code", threadId, client: host }),
      );
      await waitFor(() => expect(initial.result.current.available).toBe(true));
      await act(async () => {
        expect(
          await initial.result.current.enqueue({ mode: "code", prompt: "Accepted once" }),
        ).toBe("unknown");
      });
      const command = host.execute.mock.calls[0]?.[0];
      if (command === undefined) throw new Error("Expected enqueue");
      initial.unmount();

      const onRefused = vi.fn();
      const consumerA = renderHook(() =>
        useThreadMessageQueue({
          mode: "code",
          threadId,
          client: host,
          onRecoveredRefused: onRefused,
        }),
      );
      const consumerB = renderHook(() =>
        useThreadMessageQueue({
          mode: "code",
          threadId,
          client: host,
          onRecoveredRefused: onRefused,
        }),
      );
      await waitFor(() =>
        expect(consumerA.result.current.uncertain && consumerB.result.current.uncertain).toBe(true),
      );

      if (timing === "concurrent") {
        const response = Promise.withResolvers<ThreadMessageQueueResult>();
        host.execute.mockImplementationOnce(() => response.promise);
        let retryA = Promise.resolve();
        let retryB = Promise.resolve();
        act(() => {
          retryA = consumerA.result.current.retry();
          retryB = consumerB.result.current.retry();
        });
        await waitFor(() => expect(host.execute).toHaveBeenCalledTimes(2));
        await act(async () => {
          response.resolve(host.apply(command));
          await Promise.all([retryA, retryB]);
        });
      } else {
        await act(async () => {
          await consumerA.result.current.retry();
        });
        expect(consumerA.result.current.uncertain).toBe(false);
        // Consumer B still holds its stale pending receipt and retries after A deleted it.
        await act(async () => {
          await consumerB.result.current.retry();
        });
      }

      expect(onRefused).not.toHaveBeenCalled();
      expect(consumerA.result.current.uncertain).toBe(false);
      expect(consumerB.result.current.uncertain).toBe(false);
      expect(consumerB.result.current.snapshot?.items).toHaveLength(1);
    },
  );

  it.each(["thread", "host"] as const)(
    "does not clear the newly active draft when a late acceptance resolves after switching %s",
    async (switchKind) => {
      const host = queueTestHost();
      const response = Promise.withResolvers<ThreadMessageQueueResult>();
      host.execute.mockImplementationOnce(() => response.promise);
      const otherThreadId = "22222222-2222-4222-8222-222222222222";
      const clearFirst = vi.fn();
      const clearSecond = vi.fn();
      const view = renderHook(
        (props: {
          readonly hostId: string;
          readonly activeThreadId: string;
          readonly clear: () => void;
          readonly text: string;
        }) =>
          useThreadMessageQueue({
            hostId: props.hostId,
            mode: "work",
            threadId: props.activeThreadId,
            client: host,
            draft: { text: props.text, revision: 1, clear: props.clear },
          }),
        {
          initialProps: {
            hostId: "local",
            activeThreadId: threadId,
            clear: clearFirst,
            text: "First thread draft",
          },
        },
      );
      await waitFor(() => expect(view.result.current.available).toBe(true));
      let submission = Promise.resolve<unknown>(undefined);
      act(() => {
        submission = view.result.current.enqueue(
          { mode: "work", prompt: "First thread draft" },
          undefined,
          undefined,
          { text: "First thread draft", revision: 1 },
        );
      });
      await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
      const command = host.execute.mock.calls[0]?.[0];
      if (command === undefined) throw new Error("Expected enqueue");

      view.rerender({
        hostId: switchKind === "host" ? "remote-mac" : "local",
        activeThreadId: switchKind === "thread" ? otherThreadId : threadId,
        clear: clearSecond,
        text: "Second destination draft",
      });
      await waitFor(() => expect(view.result.current.available).toBe(true));

      await act(async () => {
        response.resolve(host.apply(command));
        await submission;
      });
      expect(clearFirst).not.toHaveBeenCalled();
      expect(clearSecond).not.toHaveBeenCalled();
    },
  );

  it("keeps the queued item recoverable when Send now is refused", async () => {
    const host = queueTestHost();
    const { result } = renderHook(() =>
      useThreadMessageQueue({ mode: "code", threadId, client: host }),
    );
    await waitFor(() => expect(result.current.available).toBe(true));
    await act(async () => {
      expect(
        await result.current.enqueue(
          { mode: "code", prompt: "Wait for next" },
          undefined,
          undefined,
          undefined,
          "next-turn",
        ),
      ).toBe("accepted");
    });
    const messageId = result.current.snapshot?.items[0]?.messageId;
    if (messageId === undefined) throw new Error("Expected queued item");
    host.execute.mockImplementationOnce(async (command) => ({
      status: "refused",
      requestId: command.requestId,
      reason: "invalid-payload",
      message: "This computer's Octant does not offer Send now yet. Update it to use Send now.",
    }));
    await act(async () => {
      expect(await result.current.change({ kind: "send-now", messageId })).toBe("refused");
    });
    expect(result.current.snapshot?.items).toHaveLength(1);
    expect(result.current.snapshot?.items[0]?.payload?.prompt).toBe("Wait for next");
    expect(result.current.message).toContain("does not offer Send now yet");
    expect(host.execute).toHaveBeenCalledTimes(2);
  });

  it("reports an unavailable host and retains the last authoritative snapshot", async () => {
    const host = queueTestHost();
    const { result } = renderHook(() =>
      useThreadMessageQueue({ mode: "chat", threadId, client: host }),
    );
    await waitFor(() => expect(result.current.available).toBe(true));
    await act(async () => {
      await result.current.enqueue({ mode: "chat", prompt: "Keep" });
    });
    host.read.mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.available).toBe(false);
    expect(result.current.snapshot).toEqual(
      host.snapshot({ mode: "chat", threadId: decodeMentionableThreadId(threadId) }),
    );
    await act(async () => {
      expect(await result.current.enqueue({ mode: "chat", prompt: "No local fallback" })).toBe(
        "refused",
      );
    });
    expect(host.execute).toHaveBeenCalledOnce();
  });

  it("does not read while hidden, then reads once when the window shows again", async () => {
    const host = queueTestHost();
    const scope = { mode: "chat" as const, threadId };
    let queueRevision = 1;
    const wrapper = ({ children }: { readonly children: React.ReactNode }) => (
      <ThreadActivityRevisionsContext.Provider
        value={{
          browserCaptures: 0,
          toolApprovals: 0,
          threadFollowUps: 0,
          threadMessageQueue: queueRevision,
        }}
      >
        {children}
      </ThreadActivityRevisionsContext.Provider>
    );
    const view = renderHook(() => useThreadMessageQueue({ ...scope, client: host }), { wrapper });
    await waitFor(() => expect(view.result.current.available).toBe(true));
    const initial = host.read.mock.calls.length;
    expect(initial).toBeGreaterThan(0);

    const setVisible = (visible: boolean) => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: visible ? "visible" : "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    setVisible(false);
    try {
      queueRevision += 1;
      host.publish(
        decodeThreadMessageQueueSnapshot({
          scope: { mode: "chat", threadId: decodeMentionableThreadId(threadId) },
          version: 9,
          paused: false,
          items: [],
        }),
      );
      view.rerender();
      await new Promise((settle) => setTimeout(settle, 50));
      expect(host.read).toHaveBeenCalledTimes(initial);
      expect(view.result.current.snapshot?.version).not.toBe(9);

      setVisible(true);
      await waitFor(() => {
        expect(host.read).toHaveBeenCalledTimes(initial + 1);
        expect(view.result.current.snapshot?.version).toBe(9);
      });
    } finally {
      setVisible(true);
    }
  });

  it("restores an unchanged paused snapshot after the queue client temporarily disappears so follow-ups still enqueue", async () => {
    const host = queueTestHost();
    host.publish(
      decodeThreadMessageQueueSnapshot({
        scope: { mode: "code", threadId: decodeMentionableThreadId(threadId) },
        version: 3,
        paused: true,
        items: [],
      }),
    );
    const view = renderHook(
      ({ client }: { readonly client: ReturnType<typeof queueTestHost> | undefined }) =>
        useThreadMessageQueue({ mode: "code", threadId, client }),
      { initialProps: { client: host as ReturnType<typeof queueTestHost> | undefined } },
    );
    await waitFor(() => expect(view.result.current.snapshot?.paused).toBe(true));
    expect(
      decideFollowUpSubmission({
        activeTurn: false,
        compactionSend: "none",
        queue: view.result.current,
        turnSendPreference: "queue",
      }),
    ).toEqual({ kind: "enqueue", timing: undefined });

    view.rerender({ client: undefined });
    await waitFor(() => {
      expect(view.result.current.available).toBe(false);
      expect(view.result.current.snapshot).toBeUndefined();
    });

    // Host still has the exact same unchanged snapshot (version 3, paused: true).
    view.rerender({ client: host });
    await waitFor(() => {
      expect(view.result.current.available).toBe(true);
      expect(view.result.current.snapshot?.paused).toBe(true);
    });
    expect(
      decideFollowUpSubmission({
        activeTurn: false,
        compactionSend: "none",
        queue: view.result.current,
        turnSendPreference: "queue",
      }),
    ).toEqual({ kind: "enqueue", timing: undefined });
  });
});
