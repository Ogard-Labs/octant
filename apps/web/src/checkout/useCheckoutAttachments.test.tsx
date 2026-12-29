import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  THREAD_ROUTE,
  type CheckoutAttachmentId,
  type CheckoutAttachmentReference,
  type ThreadId,
  type ThreadMessageQueueResult,
} from "@octant/contracts";
import { createRecoveredRefusalCleanup } from "../messageQueue/followUpPolicy";
import { queueTestHost } from "../messageQueue/queueTestHost.test-fixture";
import { useThreadMessageQueue } from "../messageQueue/useThreadMessageQueue";
import { useCheckoutAttachments } from "./useCheckoutAttachments";

const threadId = "10000000-0000-4000-8000-000000000001" as never;

describe("Checkout composer attachment ownership", () => {
  it("detaches accepted images and restores them when the waiting send is refused", async () => {
    const reference: CheckoutAttachmentReference = {
      attachmentId: "40000000-0000-4000-8000-000000000001" as never,
      displayName: "pasted.png",
      mediaType: "image/png",
      byteLength: 3,
      digest: "a".repeat(64) as never,
    };
    const putAttachment = vi.fn(async () => reference);
    const discardAttachment = vi.fn(async () => undefined);
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pasted");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    try {
      const { result, unmount } = renderHook(() =>
        useCheckoutAttachments({
          client: { putAttachment, discardAttachment },
          threadId,
        }),
      );
      await act(async () => {
        await result.current.attach([
          new File([new Uint8Array([137, 80, 78])], "pasted.png", { type: "image/png" }),
        ]);
      });

      let detached = [] as ReturnType<typeof result.current.detachForSend>;
      act(() => {
        detached = result.current.detachForSend();
      });
      expect(detached).toHaveLength(1);
      expect(result.current.staged).toEqual([]);

      act(() => {
        result.current.restoreDetached(detached);
      });
      expect(result.current.staged).toHaveLength(1);
      expect(discardAttachment).not.toHaveBeenCalled();
      unmount();
      expect(discardAttachment).not.toHaveBeenCalled();
    } finally {
      createObjectURL.mockRestore();
      revokeObjectURL.mockRestore();
    }
  });

  it("attaches a file of any type under its own media type, with a name chip and no thumbnail", async () => {
    const putAttachment = vi.fn(async (input: { mediaType: string; displayName: string }) => ({
      attachmentId: "40000000-0000-4000-8000-0000000000f1" as never,
      displayName: input.displayName,
      mediaType: input.mediaType,
      byteLength: 3,
      digest: "b".repeat(64) as never,
    }));
    const createObjectURL = vi.spyOn(URL, "createObjectURL");
    const { result } = renderHook(() =>
      useCheckoutAttachments({
        client: { putAttachment, discardAttachment: vi.fn(async () => undefined) },
        threadId,
      }),
    );
    await act(async () => {
      await result.current.attach([
        new File([new Uint8Array([1, 2, 3])], "report.pdf", { type: "application/pdf" }),
        new File([new Uint8Array([1, 2, 3])], "data.bin", { type: "" }),
      ]);
    });
    expect(putAttachment.mock.calls.map(([input]) => input.mediaType)).toEqual([
      "application/pdf",
      "application/octet-stream",
    ]);
    expect(result.current.staged.map((entry) => entry.previewUrl)).toEqual(["", ""]);
    expect(createObjectURL).not.toHaveBeenCalled();
    createObjectURL.mockRestore();
  });

  it("counts a file still uploading when another paste is judged against the message's total", async () => {
    // A file that reports `mebibytes` without holding them.
    const sized = (name: string, mebibytes: number) => {
      const file = new File([new Uint8Array([1])], name, { type: "application/pdf" });
      Object.defineProperty(file, "size", { value: mebibytes * 1_048_576 });
      return file;
    };
    const waiting: Array<() => void> = [];
    let hold = false;
    const putAttachment = vi.fn(
      (input: { displayName: string }) =>
        new Promise<CheckoutAttachmentReference>((resolve) => {
          const answer = () =>
            resolve({
              attachmentId: globalThis.crypto.randomUUID() as never,
              displayName: input.displayName,
              mediaType: "application/pdf",
              byteLength: 1,
              digest: "c".repeat(64) as never,
            });
          if (hold) waiting.push(answer);
          else answer();
        }),
    );
    const { result } = renderHook(() =>
      useCheckoutAttachments({
        client: { putAttachment, discardAttachment: vi.fn(async () => undefined) },
        threadId,
      }),
    );
    await act(async () => {
      await result.current.attach(
        Array.from({ length: 5 }, (_, index) => sized(`held-${String(index)}.pdf`, 9)),
      );
    });

    // 45 MiB held: the first 4 MiB still uploading leaves room for no second.
    hold = true;
    let first: Promise<string | undefined> = Promise.resolve(undefined);
    let second: Promise<string | undefined> = Promise.resolve(undefined);
    await act(async () => {
      first = result.current.attach([sized("first.pdf", 4)]);
      second = result.current.attach([sized("second.pdf", 4)]);
      await Promise.resolve();
    });
    await act(async () => {
      await expect(second).resolves.toMatch(/^second\.pdf would take this message past 50 MB/);
      for (const answer of waiting) answer();
      await expect(first).resolves.toBeUndefined();
    });
    expect(result.current.staged.map((entry) => entry.file.name)).toEqual([
      "held-0.pdf",
      "held-1.pdf",
      "held-2.pdf",
      "held-3.pdf",
      "held-4.pdf",
      "first.pdf",
    ]);
  });

  it("discards detached host bytes when a refused message has been superseded", async () => {
    const reference: CheckoutAttachmentReference = {
      attachmentId: "40000000-0000-4000-8000-000000000002" as never,
      displayName: "superseded.png",
      mediaType: "image/png",
      byteLength: 3,
      digest: "b".repeat(64) as never,
    };
    const putAttachment = vi.fn(async () => reference);
    const discardAttachment = vi.fn(async () => undefined);
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:superseded");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    try {
      const { result, unmount } = renderHook(() =>
        useCheckoutAttachments({
          client: { putAttachment, discardAttachment },
          threadId,
        }),
      );
      await act(async () => {
        await result.current.attach([
          new File([new Uint8Array([1, 2, 3])], "superseded.png", { type: "image/png" }),
        ]);
      });

      let detached = [] as ReturnType<typeof result.current.detachForSend>;
      act(() => {
        detached = result.current.detachForSend();
        result.current.discardDetached(detached);
      });
      expect(result.current.staged).toEqual([]);
      expect(discardAttachment).toHaveBeenCalledWith(threadId, reference.attachmentId);
      unmount();
      expect(discardAttachment).toHaveBeenCalledOnce();
    } finally {
      createObjectURL.mockRestore();
      revokeObjectURL.mockRestore();
    }
  });

  it("discards detached host bytes and revokes previews on unmount", async () => {
    const reference: CheckoutAttachmentReference = {
      attachmentId: "40000000-0000-4000-8000-000000000003" as never,
      displayName: "unmounted.png",
      mediaType: "image/png",
      byteLength: 3,
      digest: "c".repeat(64) as never,
    };
    const putAttachment = vi.fn(async () => reference);
    const discardAttachment = vi.fn(async () => undefined);
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unmounted");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    try {
      const { result, unmount } = renderHook(() =>
        useCheckoutAttachments({
          client: { putAttachment, discardAttachment },
          threadId,
        }),
      );
      await act(async () => {
        await result.current.attach([
          new File([new Uint8Array([1, 2, 3])], "unmounted.png", { type: "image/png" }),
        ]);
      });
      act(() => {
        result.current.detachForSend();
      });

      unmount();

      expect(discardAttachment).toHaveBeenCalledOnce();
      expect(discardAttachment).toHaveBeenCalledWith(threadId, reference.attachmentId);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:unmounted");
    } finally {
      createObjectURL.mockRestore();
      revokeObjectURL.mockRestore();
    }
  });

  it("keeps an in-flight detached image until the send commits after unmount", async () => {
    const reference: CheckoutAttachmentReference = {
      attachmentId: "40000000-0000-4000-8000-000000000004" as never,
      displayName: "in-flight.png",
      mediaType: "image/png",
      byteLength: 3,
      digest: "d".repeat(64) as never,
    };
    const putAttachment = vi.fn(async () => reference);
    const discardAttachment = vi.fn(async () => undefined);
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:in-flight");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    try {
      const { result, unmount } = renderHook(() =>
        useCheckoutAttachments({
          client: { putAttachment, discardAttachment },
          threadId,
        }),
      );
      await act(async () => {
        await result.current.attach([
          new File([new Uint8Array([1, 2, 3])], "in-flight.png", { type: "image/png" }),
        ]);
      });
      const detached = result.current.detachForSend();
      result.current.markDetachedInFlight(detached);
      const commit = result.current.commitDetached;

      unmount();
      expect(discardAttachment).not.toHaveBeenCalled();
      commit(detached);
      expect(discardAttachment).not.toHaveBeenCalled();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:in-flight");
    } finally {
      createObjectURL.mockRestore();
      revokeObjectURL.mockRestore();
    }
  });

  it.each(["refused", "threw"] as const)(
    "discards an in-flight detached image exactly once when the send %s after unmount",
    async () => {
      const reference: CheckoutAttachmentReference = {
        attachmentId: "40000000-0000-4000-8000-000000000005" as never,
        displayName: "failed-in-flight.png",
        mediaType: "image/png",
        byteLength: 3,
        digest: "e".repeat(64) as never,
      };
      const putAttachment = vi.fn(async () => reference);
      const discardAttachment = vi.fn(async () => undefined);
      const createObjectURL = vi
        .spyOn(URL, "createObjectURL")
        .mockReturnValue("blob:failed-in-flight");
      const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
      try {
        const { result, unmount } = renderHook(() =>
          useCheckoutAttachments({
            client: { putAttachment, discardAttachment },
            threadId,
          }),
        );
        await act(async () => {
          await result.current.attach([
            new File([new Uint8Array([1, 2, 3])], "failed-in-flight.png", { type: "image/png" }),
          ]);
        });
        const detached = result.current.detachForSend();
        result.current.markDetachedInFlight(detached);
        const discard = result.current.discardDetached;

        unmount();
        expect(discardAttachment).not.toHaveBeenCalled();
        discard(detached);
        expect(discardAttachment).toHaveBeenCalledOnce();
        expect(discardAttachment).toHaveBeenCalledWith(threadId, reference.attachmentId);
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:failed-in-flight");
      } finally {
        createObjectURL.mockRestore();
        revokeObjectURL.mockRestore();
      }
    },
  );

  it("stays busy across overlapping uploads until the last file finishes", async () => {
    const resolvers = new Map<string, () => void>();
    const putAttachment = vi.fn(
      (input: { displayName: string }) =>
        new Promise<CheckoutAttachmentReference>((resolve) => {
          resolvers.set(input.displayName, () =>
            resolve({
              attachmentId: globalThis.crypto.randomUUID() as never,
              displayName: input.displayName,
              mediaType: "text/plain",
              byteLength: 3,
              digest: "f".repeat(64) as never,
            }),
          );
        }),
    );
    const { result } = renderHook(() =>
      useCheckoutAttachments({
        client: { putAttachment, discardAttachment: vi.fn(async () => undefined) },
        threadId,
      }),
    );

    let firstUpload: Promise<string | undefined> = Promise.resolve(undefined);
    let secondUpload: Promise<string | undefined> = Promise.resolve(undefined);
    await act(async () => {
      firstUpload = result.current.attach([new File(["one"], "first.txt", { type: "text/plain" })]);
      secondUpload = result.current.attach([
        new File(["two"], "second.txt", { type: "text/plain" }),
      ]);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.busy).toBe(true);

    // Completing only the first upload must not clear busy while the second is still in flight.
    await act(async () => {
      resolvers.get("first.txt")?.();
      await firstUpload;
    });
    expect(result.current.busy).toBe(true);
    expect(result.current.staged.map((entry) => entry.file.name)).toEqual(["first.txt"]);

    await act(async () => {
      resolvers.get("second.txt")?.();
      await secondUpload;
    });
    expect(result.current.busy).toBe(false);
    expect(result.current.staged.map((entry) => entry.file.name)).toEqual([
      "first.txt",
      "second.txt",
    ]);
  });

  it("discards a late host-A upload on host A's client and keeps host B clean when thread IDs collide", async () => {
    const uploadDeferred = Promise.withResolvers<CheckoutAttachmentReference>();
    const referenceA: CheckoutAttachmentReference = {
      attachmentId: "40000000-0000-4000-8000-0000000000a1" as never,
      displayName: "host-a.png",
      mediaType: "image/png",
      byteLength: 3,
      digest: "a".repeat(64) as never,
    };
    const clientA = {
      putAttachment: vi.fn(() => uploadDeferred.promise),
      discardAttachment: vi.fn(async () => undefined),
    };
    const clientB = {
      putAttachment: vi.fn(async () => ({
        attachmentId: "40000000-0000-4000-8000-0000000000b1" as never,
        displayName: "host-b.png",
        mediaType: "image/png",
        byteLength: 3,
        digest: "b".repeat(64) as never,
      })),
      discardAttachment: vi.fn(async () => undefined),
    };
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:host-a");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    try {
      const view = renderHook(
        (props: { readonly hostId: string; readonly client: typeof clientA }) =>
          useCheckoutAttachments({
            client: props.client,
            hostId: props.hostId,
            threadId,
          }),
        { initialProps: { hostId: "host-a", client: clientA } },
      );

      let uploadPromise: Promise<string | undefined> = Promise.resolve(undefined);
      await act(async () => {
        uploadPromise = view.result.current.attach([
          new File([new Uint8Array([1, 2, 3])], "host-a.png", { type: "image/png" }),
        ]);
        await Promise.resolve();
      });
      expect(clientA.putAttachment).toHaveBeenCalledOnce();
      expect(view.result.current.busy).toBe(true);

      // Switch to host B using the exact same threadId while host A's upload is still in flight.
      view.rerender({ hostId: "host-b", client: clientB });
      expect(view.result.current.staged).toEqual([]);
      expect(view.result.current.busy).toBe(false);
      expect(view.result.current.message).toBeUndefined();

      await act(async () => {
        uploadDeferred.resolve(referenceA);
        await uploadPromise;
      });

      expect(view.result.current.staged).toEqual([]);
      expect(view.result.current.busy).toBe(false);
      expect(view.result.current.message).toBeUndefined();
      expect(clientA.discardAttachment).toHaveBeenCalledOnce();
      expect(clientA.discardAttachment).toHaveBeenCalledWith(threadId, referenceA.attachmentId);
      expect(clientB.discardAttachment).not.toHaveBeenCalled();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:host-a");
    } finally {
      createObjectURL.mockRestore();
      revokeObjectURL.mockRestore();
    }
  });

  it("ignores a failed host-A upload after switching to host B with the same thread ID", async () => {
    const uploadDeferred = Promise.withResolvers<CheckoutAttachmentReference>();
    const clientA = {
      putAttachment: vi.fn(() => uploadDeferred.promise),
      discardAttachment: vi.fn(async () => undefined),
    };
    const clientB = {
      putAttachment: vi.fn(),
      discardAttachment: vi.fn(async () => undefined),
    };
    const view = renderHook(
      (props: { readonly hostId: string; readonly client: typeof clientA }) =>
        useCheckoutAttachments({
          client: props.client,
          hostId: props.hostId,
          threadId,
        }),
      { initialProps: { hostId: "host-a", client: clientA } },
    );

    let uploadPromise: Promise<string | undefined> = Promise.resolve(undefined);
    await act(async () => {
      uploadPromise = view.result.current.attach([
        new File(["notes"], "host-a.txt", { type: "text/plain" }),
      ]);
      await Promise.resolve();
    });
    expect(clientA.putAttachment).toHaveBeenCalledOnce();

    view.rerender({ hostId: "host-b", client: clientB });
    await act(async () => {
      uploadDeferred.reject(new Error("host-a failed"));
      await uploadPromise;
    });

    expect(view.result.current.staged).toEqual([]);
    expect(view.result.current.message).toBeUndefined();
    expect(view.result.current.busy).toBe(false);
    expect(clientB.discardAttachment).not.toHaveBeenCalled();
  });

  it.each(["recoverer-first-concurrent", "recoverer-first-alone", "owner-first"] as const)(
    "releases the mounted composer's attachment claim without discarding on host when %s hits queue-full",
    async (order) => {
      const reference: CheckoutAttachmentReference = {
        attachmentId: "40000000-0000-4000-8000-0000000000c1" as never,
        displayName: "queued.png",
        mediaType: "image/png",
        byteLength: 3,
        digest: "a".repeat(64) as never,
      };
      const putAttachment = vi.fn(async () => reference);
      const discardAttachment = vi.fn(
        async (_threadId: ThreadId, _attachmentId: CheckoutAttachmentId) => undefined,
      );
      const attachmentClient = { putAttachment, discardAttachment };
      const queueHost = queueTestHost();
      queueHost.execute.mockRejectedValueOnce(new Error("offline"));
      const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:queued");
      const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
      try {
        const composerA = renderHook(() => {
          const attachments = useCheckoutAttachments({
            client: attachmentClient,
            hostId: "local",
            threadId,
          });
          const queue = useThreadMessageQueue({
            hostId: "local",
            mode: THREAD_ROUTE.checkout,
            threadId: String(threadId),
            client: queueHost,
            onRecoveredRefused: createRecoveredRefusalCleanup({
              mode: THREAD_ROUTE.checkout,
              discardAttachment: (id, attachmentId) =>
                attachmentClient.discardAttachment(id, attachmentId),
            }),
          });
          return { attachments, queue };
        });
        await waitFor(() => expect(composerA.result.current.queue.available).toBe(true));

        await act(async () => {
          await composerA.result.current.attachments.attach([
            new File([new Uint8Array([137, 80, 78])], "queued.png", { type: "image/png" }),
          ]);
        });
        expect(composerA.result.current.attachments.staged).toHaveLength(1);

        await act(async () => {
          const captured = composerA.result.current.attachments.claimForQueue();
          expect(
            await composerA.result.current.queue.enqueue(
              {
                mode: THREAD_ROUTE.checkout,
                prompt: "Follow-up with image",
                attachmentIds: captured.map((entry) => entry.reference.attachmentId),
              },
              () => composerA.result.current.attachments.acceptQueueClaim(captured),
              () => composerA.result.current.attachments.releaseQueueClaim(captured),
            ),
          ).toBe("unknown");
        });
        const command = queueHost.execute.mock.calls[0]?.[0];
        if (command === undefined) throw new Error("Expected enqueue command");
        expect(composerA.result.current.queue.uncertain).toBe(true);

        // While the receipt is uncertain, removing the claimed chip in A is blocked.
        act(() => {
          composerA.result.current.attachments.remove(reference.attachmentId);
        });
        expect(composerA.result.current.attachments.staged).toHaveLength(1);
        expect(discardAttachment).not.toHaveBeenCalled();

        // Consumer B mounts and recovers the receipt while Composer A remains mounted.
        const consumerB = renderHook(() =>
          useThreadMessageQueue({
            hostId: "local",
            mode: THREAD_ROUTE.checkout,
            threadId: String(threadId),
            client: queueHost,
            onRecoveredRefused: createRecoveredRefusalCleanup({
              mode: THREAD_ROUTE.checkout,
              discardAttachment: (id, attachmentId) =>
                attachmentClient.discardAttachment(id, attachmentId),
            }),
          }),
        );
        await waitFor(() => expect(consumerB.result.current.uncertain).toBe(true));

        const response = Promise.withResolvers<ThreadMessageQueueResult>();
        queueHost.execute.mockImplementationOnce(() => response.promise);
        let firstRetry = Promise.resolve();
        let secondRetry = Promise.resolve();
        act(() => {
          if (order === "owner-first") {
            firstRetry = composerA.result.current.queue.retry();
            secondRetry = consumerB.result.current.retry();
          } else if (order === "recoverer-first-concurrent") {
            firstRetry = consumerB.result.current.retry();
            secondRetry = composerA.result.current.queue.retry();
          } else {
            firstRetry = consumerB.result.current.retry();
          }
        });
        await waitFor(() => expect(queueHost.execute).toHaveBeenCalledTimes(2));

        await act(async () => {
          response.resolve({
            status: "refused",
            requestId: command.requestId,
            reason: "queue-full",
          });
          await Promise.all([firstRetry, secondRetry]);
        });

        expect(discardAttachment).not.toHaveBeenCalled();
        expect(composerA.result.current.queue.uncertain).toBe(false);
        expect(consumerB.result.current.uncertain).toBe(false);
        expect(composerA.result.current.attachments.staged).toHaveLength(1);

        // Local claim is released, so pressing Remove in Composer A cleanly removes and discards.
        act(() => {
          composerA.result.current.attachments.remove(reference.attachmentId);
        });
        expect(composerA.result.current.attachments.staged).toEqual([]);
        expect(discardAttachment).toHaveBeenCalledOnce();
        expect(discardAttachment).toHaveBeenCalledWith(threadId, reference.attachmentId);
      } finally {
        createObjectURL.mockRestore();
        revokeObjectURL.mockRestore();
      }
    },
  );

  it("discards an orphaned attachment strictly once when the submitting composer unmounts before recovery hits queue-full", async () => {
    const reference: CheckoutAttachmentReference = {
      attachmentId: "40000000-0000-4000-8000-0000000000c2" as never,
      displayName: "orphan.png",
      mediaType: "image/png",
      byteLength: 3,
      digest: "b".repeat(64) as never,
    };
    const putAttachment = vi.fn(async () => reference);
    const discardAttachment = vi.fn(
      async (_threadId: ThreadId, _attachmentId: CheckoutAttachmentId) => undefined,
    );
    const attachmentClient = { putAttachment, discardAttachment };
    const queueHost = queueTestHost();
    queueHost.execute.mockRejectedValueOnce(new Error("offline"));
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:orphan");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    try {
      const composerA = renderHook(() => {
        const attachments = useCheckoutAttachments({
          client: attachmentClient,
          hostId: "local",
          threadId,
        });
        const queue = useThreadMessageQueue({
          hostId: "local",
          mode: THREAD_ROUTE.checkout,
          threadId: String(threadId),
          client: queueHost,
        });
        return { attachments, queue };
      });
      await waitFor(() => expect(composerA.result.current.queue.available).toBe(true));

      await act(async () => {
        await composerA.result.current.attachments.attach([
          new File([new Uint8Array([137, 80, 78])], "orphan.png", { type: "image/png" }),
        ]);
      });
      await act(async () => {
        const captured = composerA.result.current.attachments.claimForQueue();
        expect(
          await composerA.result.current.queue.enqueue(
            {
              mode: THREAD_ROUTE.checkout,
              prompt: "Orphaned attachment",
              attachmentIds: captured.map((entry) => entry.reference.attachmentId),
            },
            () => composerA.result.current.attachments.acceptQueueClaim(captured),
            () => composerA.result.current.attachments.releaseQueueClaim(captured),
          ),
        ).toBe("unknown");
      });
      const command = queueHost.execute.mock.calls[0]?.[0];
      if (command === undefined) throw new Error("Expected enqueue command");

      // Unmount Composer A before any retry starts; attachment is now truly orphaned.
      composerA.unmount();
      expect(discardAttachment).not.toHaveBeenCalled();

      const cleanup = createRecoveredRefusalCleanup({
        mode: THREAD_ROUTE.checkout,
        discardAttachment: (id, attachmentId) =>
          attachmentClient.discardAttachment(id, attachmentId),
      });
      const consumerB = renderHook(() =>
        useThreadMessageQueue({
          hostId: "local",
          mode: THREAD_ROUTE.checkout,
          threadId: String(threadId),
          client: queueHost,
          onRecoveredRefused: cleanup,
        }),
      );
      const consumerC = renderHook(() =>
        useThreadMessageQueue({
          hostId: "local",
          mode: THREAD_ROUTE.checkout,
          threadId: String(threadId),
          client: queueHost,
          onRecoveredRefused: cleanup,
        }),
      );
      await waitFor(() =>
        expect(consumerB.result.current.uncertain && consumerC.result.current.uncertain).toBe(true),
      );

      const response = Promise.withResolvers<ThreadMessageQueueResult>();
      queueHost.execute.mockImplementationOnce(() => response.promise);
      let retryB = Promise.resolve();
      let retryC = Promise.resolve();
      act(() => {
        retryB = consumerB.result.current.retry();
        retryC = consumerC.result.current.retry();
      });
      await waitFor(() => expect(queueHost.execute).toHaveBeenCalledTimes(2));

      await act(async () => {
        response.resolve({
          status: "refused",
          requestId: command.requestId,
          reason: "queue-full",
        });
        await Promise.all([retryB, retryC]);
      });

      expect(discardAttachment).toHaveBeenCalledOnce();
      expect(discardAttachment).toHaveBeenCalledWith(threadId, reference.attachmentId);
      expect(consumerB.result.current.uncertain).toBe(false);
      expect(consumerC.result.current.uncertain).toBe(false);
    } finally {
      createObjectURL.mockRestore();
      revokeObjectURL.mockRestore();
    }
  });

  it("consumes the mounted composer's staged attachment cleanly when a recovering consumer settles acceptance first", async () => {
    const reference: CheckoutAttachmentReference = {
      attachmentId: "40000000-0000-4000-8000-0000000000c3" as never,
      displayName: "accepted.png",
      mediaType: "image/png",
      byteLength: 3,
      digest: "c".repeat(64) as never,
    };
    const putAttachment = vi.fn(async () => reference);
    const discardAttachment = vi.fn(
      async (_threadId: ThreadId, _attachmentId: CheckoutAttachmentId) => undefined,
    );
    const attachmentClient = { putAttachment, discardAttachment };
    const queueHost = queueTestHost();
    queueHost.execute.mockImplementationOnce(async (command) => {
      queueHost.apply(command);
      throw new Error("lost response");
    });
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:accepted");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    try {
      const composerA = renderHook(() => {
        const attachments = useCheckoutAttachments({
          client: attachmentClient,
          hostId: "local",
          threadId,
        });
        const queue = useThreadMessageQueue({
          hostId: "local",
          mode: THREAD_ROUTE.checkout,
          threadId: String(threadId),
          client: queueHost,
          onRecoveredRefused: createRecoveredRefusalCleanup({
            mode: THREAD_ROUTE.checkout,
            discardAttachment: (id, attachmentId) =>
              attachmentClient.discardAttachment(id, attachmentId),
          }),
        });
        return { attachments, queue };
      });
      await waitFor(() => expect(composerA.result.current.queue.available).toBe(true));

      await act(async () => {
        await composerA.result.current.attachments.attach([
          new File([new Uint8Array([137, 80, 78])], "accepted.png", { type: "image/png" }),
        ]);
      });
      await act(async () => {
        const captured = composerA.result.current.attachments.claimForQueue();
        expect(
          await composerA.result.current.queue.enqueue(
            {
              mode: THREAD_ROUTE.checkout,
              prompt: "Accepted by recovering consumer",
              attachmentIds: captured.map((entry) => entry.reference.attachmentId),
            },
            () => composerA.result.current.attachments.acceptQueueClaim(captured),
            () => composerA.result.current.attachments.releaseQueueClaim(captured),
          ),
        ).toBe("unknown");
      });
      expect(composerA.result.current.queue.uncertain).toBe(true);
      expect(composerA.result.current.attachments.staged).toHaveLength(1);

      const consumerB = renderHook(() =>
        useThreadMessageQueue({
          hostId: "local",
          mode: THREAD_ROUTE.checkout,
          threadId: String(threadId),
          client: queueHost,
          onRecoveredRefused: createRecoveredRefusalCleanup({
            mode: THREAD_ROUTE.checkout,
            discardAttachment: (id, attachmentId) =>
              attachmentClient.discardAttachment(id, attachmentId),
          }),
        }),
      );
      await waitFor(() => expect(consumerB.result.current.uncertain).toBe(true));

      await act(async () => {
        await consumerB.result.current.retry();
      });

      expect(discardAttachment).not.toHaveBeenCalled();
      expect(composerA.result.current.attachments.staged).toEqual([]);
      expect(composerA.result.current.queue.uncertain).toBe(false);
      expect(consumerB.result.current.uncertain).toBe(false);
      expect(composerA.result.current.queue.snapshot?.items).toHaveLength(1);
    } finally {
      createObjectURL.mockRestore();
      revokeObjectURL.mockRestore();
    }
  });

  it("keeps mounted submitter ownership across queue client replacement for both recovered refusal and acceptance", async () => {
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:replaced");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    try {
      for (const outcome of ["refused", "accepted"] as const) {
        const reference: CheckoutAttachmentReference = {
          attachmentId: (outcome === "refused"
            ? "40000000-0000-4000-8000-0000000000d1"
            : "40000000-0000-4000-8000-0000000000d2") as never,
          displayName: `${outcome}.png`,
          mediaType: "image/png",
          byteLength: 3,
          digest: (outcome === "refused" ? "d" : "e").repeat(64) as never,
        };
        const putAttachment = vi.fn(async () => reference);
        const discardAttachment = vi.fn(
          async (_threadId: ThreadId, _attachmentId: CheckoutAttachmentId) => undefined,
        );
        const attachmentClient = { putAttachment, discardAttachment };
        const queueHost = queueTestHost();
        if (outcome === "refused") {
          queueHost.execute
            .mockRejectedValueOnce(new Error("connection dropped"))
            .mockResolvedValueOnce({
              status: "refused",
              requestId: "ignored" as never,
              reason: "queue-full",
            });
        } else {
          queueHost.execute.mockImplementationOnce(async (command) => {
            queueHost.apply(command);
            throw new Error("lost response");
          });
        }
        const replacementClient = {
          read: queueHost.read,
          execute: queueHost.execute,
        };

        const composerA = renderHook(
          ({ client }) => {
            const attachments = useCheckoutAttachments({
              client: attachmentClient,
              hostId: "local",
              threadId,
            });
            const queue = useThreadMessageQueue({
              hostId: "local",
              mode: THREAD_ROUTE.checkout,
              threadId: String(threadId),
              client,
              onRecoveredRefused: createRecoveredRefusalCleanup({
                mode: THREAD_ROUTE.checkout,
                discardAttachment: (id, attachmentId) =>
                  attachmentClient.discardAttachment(id, attachmentId),
              }),
            });
            return { attachments, queue };
          },
          { initialProps: { client: queueHost as typeof replacementClient } },
        );
        await waitFor(() => expect(composerA.result.current.queue.available).toBe(true));

        await act(async () => {
          await composerA.result.current.attachments.attach([
            new File([new Uint8Array([137, 80, 78])], `${outcome}.png`, { type: "image/png" }),
          ]);
        });
        await act(async () => {
          const captured = composerA.result.current.attachments.claimForQueue();
          expect(
            await composerA.result.current.queue.enqueue(
              {
                mode: THREAD_ROUTE.checkout,
                prompt: `Client replaced (${outcome})`,
                attachmentIds: captured.map((entry) => entry.reference.attachmentId),
              },
              () => composerA.result.current.attachments.acceptQueueClaim(captured),
              () => composerA.result.current.attachments.releaseQueueClaim(captured),
            ),
          ).toBe("unknown");
        });
        expect(composerA.result.current.queue.uncertain).toBe(true);

        // Replace the queue client instance while keeping the same scope and mounted composer.
        composerA.rerender({ client: replacementClient });

        const consumerB = renderHook(() =>
          useThreadMessageQueue({
            hostId: "local",
            mode: THREAD_ROUTE.checkout,
            threadId: String(threadId),
            client: replacementClient,
            onRecoveredRefused: createRecoveredRefusalCleanup({
              mode: THREAD_ROUTE.checkout,
              discardAttachment: (id, attachmentId) =>
                attachmentClient.discardAttachment(id, attachmentId),
            }),
          }),
        );
        await waitFor(() => expect(consumerB.result.current.uncertain).toBe(true));

        await act(async () => {
          await consumerB.result.current.retry();
        });

        expect(discardAttachment).not.toHaveBeenCalled();
        expect(composerA.result.current.queue.uncertain).toBe(false);
        expect(consumerB.result.current.uncertain).toBe(false);
        if (outcome === "refused") {
          expect(composerA.result.current.attachments.staged).toHaveLength(1);
          await act(async () => {
            await composerA.result.current.attachments.remove(reference.attachmentId);
          });
          expect(composerA.result.current.attachments.staged).toEqual([]);
          expect(discardAttachment).toHaveBeenCalledOnce();
        } else {
          expect(composerA.result.current.attachments.staged).toEqual([]);
        }
        consumerB.unmount();
        composerA.unmount();
      }
    } finally {
      createObjectURL.mockRestore();
      revokeObjectURL.mockRestore();
    }
  });
});
