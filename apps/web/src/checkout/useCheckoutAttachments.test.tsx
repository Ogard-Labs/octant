import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CheckoutAttachmentReference } from "@octant/contracts";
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
});
