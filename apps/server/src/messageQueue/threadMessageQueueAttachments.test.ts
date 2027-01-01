import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeFolderlessAttachment,
  decodeFolderlessAttachmentId,
  decodeThreadId,
  decodeCheckoutAttachmentId,
  decodeThreadMessageQueuePayload,
  decodeThreadMessageQueueScope,
  decodeThreadQueueMessageId,
  decodeFolderAttachmentId,
  type FolderlessAttachment,
} from "@octant/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FolderlessAttachmentStore } from "../folderless/folderlessAttachmentStore";
import { CheckoutAttachmentStore } from "../checkout/checkoutAttachmentStore";
import { FolderAttachmentStore } from "../folder/folderAttachmentStore";
import {
  createThreadMessageQueueAttachments,
  type ThreadMessageQueueAttachmentOptions,
} from "./threadMessageQueueAttachments";
import {
  MAX_THREAD_MESSAGE_QUEUE_PRIVATE_CONTEXT_BYTES,
  type ThreadMessageQueueResource,
} from "./threadMessageQueuePort";

const thread = "40000000-0000-4000-8000-000000000001";
const attachment = "50000000-0000-4000-8000-000000000001";
const messageId = decodeThreadQueueMessageId("60000000-0000-4000-8000-000000000001");
const modes = ["chat", "work", "code"] as const;
type Mode = (typeof modes)[number];
let root: string;
let chatMetadata: FolderlessAttachment[];
let turnOwned: boolean;
let failTurnLookup: boolean;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "octant-queue-attachments-"));
  chatMetadata = [];
  turnOwned = false;
  failTurnLookup = false;
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

type Cleanup = Pick<
  ThreadMessageQueueAttachmentOptions,
  "discardFolderlessAttachment" | "releaseQueuedLinks"
>;
function stores(options?: Cleanup) {
  const folderlessThreadStore = new FolderlessAttachmentStore(root);
  const workStore = new FolderAttachmentStore(root);
  const codeStore = new CheckoutAttachmentStore(root);
  const adapter = createThreadMessageQueueAttachments({
    ...options,
    folderlessThreadStore,
    codeStore,
    workStore,
    readFolderlessAttachment: (threadId, attachmentId) =>
      chatMetadata.find(
        (ref) =>
          String(ref.threadId) === String(threadId) && String(ref.id) === String(attachmentId),
      ),
    isTurnOwned: () => {
      if (failTurnLookup) throw new Error("Turn projection unavailable.");
      return turnOwned;
    },
  });
  return { folderlessThreadStore, codeStore, workStore, adapter };
}

function resource(mode: Mode): ThreadMessageQueueResource {
  return {
    scope: decodeThreadMessageQueueScope({ mode, threadId: thread }),
    messageId,
    payload: decodeThreadMessageQueuePayload({
      mode,
      prompt: "Inspect the attached bytes",
      attachmentIds: [attachment],
    }),
  };
}

async function staged(mode: Mode, options?: Cleanup) {
  const current = stores(options);
  const bytes = new Uint8Array([1, 2, 3]);
  const input = resource(mode);
  const reference =
    mode === "chat"
      ? await current.folderlessThreadStore.finalize(
          await current.folderlessThreadStore.stage({
            folderlessThreadId: decodeThreadId(thread),
            folderlessAttachmentId: decodeFolderlessAttachmentId(attachment),
            displayName: "queued.txt",
            bytes,
          }),
        )
      : mode === "code"
        ? await current.codeStore.stage({
            threadId: decodeThreadId(thread),
            attachmentId: decodeCheckoutAttachmentId(attachment),
            displayName: "queued.png",
            mediaType: "image/png",
            bytes,
          })
        : await current.workStore.stage({
            threadId: decodeThreadId(thread),
            attachmentId: decodeFolderAttachmentId(attachment),
            displayName: "queued.png",
            mediaType: "image/png",
            bytes,
          });
  if ("folderlessAttachmentId" in reference) {
    chatMetadata.push(
      decodeFolderlessAttachment({
        id: reference.folderlessAttachmentId,
        threadId: reference.folderlessThreadId,
        displayName: reference.displayName,
        mediaType: "text/plain",
        byteLength: reference.size,
        digest: reference.hash,
        status: "finalized",
        createdAt: reference.finalizedAt,
      }),
    );
  }
  const bytesPath = join(
    root,
    mode === "chat" ? "threads" : `${mode}-threads`,
    thread,
    attachment,
    "finalized.bin",
  );
  const retained = current.adapter.retain({ ...input, reason: "enqueue" });
  expect(retained.status).toBe("retained");
  if (retained.status !== "retained" || retained.privateContextJson === undefined)
    throw new Error("Expected retained attachment context.");
  return {
    ...current,
    reference,
    bytesPath,
    input: { ...input, privateContextJson: retained.privateContextJson },
  };
}

function pinned(current: ReturnType<typeof stores>, mode: Mode): boolean {
  return mode === "chat"
    ? current.folderlessThreadStore.isQueued(
        decodeThreadId(thread),
        decodeFolderlessAttachmentId(attachment),
      )
    : mode === "code"
      ? current.codeStore.isQueued(decodeThreadId(thread), decodeCheckoutAttachmentId(attachment))
      : current.workStore.isQueued(decodeThreadId(thread), decodeFolderAttachmentId(attachment));
}

async function discard(current: ReturnType<typeof stores>, mode: Mode) {
  if (mode === "chat")
    await current.folderlessThreadStore.remove(
      decodeThreadId(thread),
      decodeFolderlessAttachmentId(attachment),
    );
  else if (mode === "code")
    await current.codeStore.discard(decodeThreadId(thread), decodeCheckoutAttachmentId(attachment));
  else
    await current.workStore.discard(decodeThreadId(thread), decodeFolderAttachmentId(attachment));
}

describe.each(modes)("queued %s attachments", (mode) => {
  it("retries retiring a cancelled message's links and rechecks ownership before unlinking", async () => {
    const releaseQueuedLinks = vi
      .fn<NonNullable<Cleanup["releaseQueuedLinks"]>>()
      .mockRejectedValueOnce(new Error("Storage busy"))
      .mockResolvedValue(undefined);
    const initial = await staged(mode, { releaseQueuedLinks });
    initial.adapter.commit(initial.input);
    const remove = () => initial.adapter.release({ ...initial.input, reason: "removed" });
    expect(await remove()).toEqual({ status: "refused" });
    expect(releaseQueuedLinks).toHaveBeenCalledWith(thread, [attachment], expect.any(Function));
    expect(releaseQueuedLinks.mock.calls[0]?.[2](attachment)).toBe(false);
    turnOwned = true;
    expect(await remove()).toEqual({ status: "released" });
    expect(releaseQueuedLinks.mock.calls[1]?.[2](attachment)).toBe(true);
  });

  it.each(["rollback", "accepted", "purged"] as const)(
    "does not discard links during %s cleanup",
    async (reason) => {
      const releaseQueuedLinks = vi.fn<NonNullable<Cleanup["releaseQueuedLinks"]>>();
      const initial = await staged(mode, { releaseQueuedLinks });
      if (reason !== "rollback") initial.adapter.commit(initial.input);
      expect(await initial.adapter.release({ ...initial.input, reason })).toEqual({
        status: "released",
      });
      expect(releaseQueuedLinks).not.toHaveBeenCalled();
    },
  );

  it("retains before acknowledgement, restores after restart, and deletes only after queue removal", async () => {
    const initial = await staged(mode);
    expect(pinned(initial, mode)).toBe(true);
    await expect(discard(initial, mode)).rejects.toThrow("queued");
    initial.adapter.commit(initial.input);
    const restarted = stores();
    expect(restarted.adapter.retain({ ...initial.input, reason: "restore" })).toMatchObject({
      status: "retained",
    });
    expect(restarted.adapter.retain({ ...initial.input, reason: "restore" })).toMatchObject({
      status: "retained",
    });
    await restarted.folderlessThreadStore.recover({ isFinalizedAttachmentReferenced: () => false });
    await restarted.codeStore.recover();
    await restarted.workStore.recover();
    await expect(discard(restarted, mode)).rejects.toThrow("queued");
    expect(await restarted.adapter.prepare(initial.input)).toBe(true);
    expect(await restarted.adapter.release({ ...initial.input, reason: "removed" })).toEqual({
      status: "released",
    });
    expect(await restarted.adapter.release({ ...initial.input, reason: "removed" })).toEqual({
      status: "released",
    });
    expect(pinned(restarted, mode)).toBe(false);
    await expect(access(initial.bytesPath)).rejects.toThrow();
  });

  it("returns an unacknowledged reservation to the draft without deleting its bytes", async () => {
    const initial = await staged(mode);
    expect(await initial.adapter.release({ ...initial.input, reason: "rollback" })).toEqual({
      status: "released",
    });
    expect(pinned(initial, mode)).toBe(false);
    await expect(access(initial.bytesPath)).resolves.toBeUndefined();
    await discard(initial, mode);
    await expect(access(initial.bytesPath)).rejects.toThrow();
  });

  it.each(["accepted", "removed", "purged"] as const)(
    "preserves turn-owned bytes when the queue item is %s",
    async (reason) => {
      const initial = await staged(mode);
      initial.adapter.commit(initial.input);
      expect(await initial.adapter.prepare(initial.input)).toBe(true);
      turnOwned = true;
      expect(await initial.adapter.release({ ...initial.input, reason })).toEqual({
        status: "released",
      });
      expect(pinned(initial, mode)).toBe(false);
      await expect(access(initial.bytesPath)).resolves.toBeUndefined();
    },
  );

  it("holds a recovered corrupt attachment and keeps cleanup retryable", async () => {
    const initial = await staged(mode);
    initial.adapter.commit(initial.input);
    const restarted = stores();
    expect(restarted.adapter.retain({ ...initial.input, reason: "restore" })).toMatchObject({
      status: "retained",
    });
    await writeFile(initial.bytesPath, new Uint8Array([8, 8, 8]));
    expect(await restarted.adapter.prepare(initial.input)).toBe(false);
    expect(pinned(restarted, mode)).toBe(true);
    failTurnLookup = true;
    expect(await restarted.adapter.release({ ...initial.input, reason: "removed" })).toEqual({
      status: "refused",
    });
    expect(pinned(restarted, mode)).toBe(true);
    failTurnLookup = false;
    expect(await restarted.adapter.release({ ...initial.input, reason: "removed" })).toEqual({
      status: "released",
    });
    expect(pinned(restarted, mode)).toBe(false);
    await expect(access(initial.bytesPath)).rejects.toThrow();
  });
});

it("refuses private metadata with extra fields, mismatched mode, scope, owner, IDs, or size", async () => {
  const initial = await staged("code");
  const context = { mode: "code", threadId: thread, messageId, attachments: [initial.reference] };
  const badContexts = [
    { ...context, authority: "full-access" },
    { ...context, mode: "work" },
    { ...context, threadId: "40000000-0000-4000-8000-000000000002" },
    { ...context, messageId: "60000000-0000-4000-8000-000000000002" },
    { ...context, attachments: [] },
    {
      ...context,
      attachments: [{ ...initial.reference, attachmentId: "50000000-0000-4000-8000-000000000002" }],
    },
    { ...context, attachments: [{ ...initial.reference, path: "/untrusted" }] },
    { ...context, attachments: [initial.reference, initial.reference] },
  ].map((value) => JSON.stringify(value));
  badContexts.push(
    "{",
    initial.input.privateContextJson + " ".repeat(MAX_THREAD_MESSAGE_QUEUE_PRIVATE_CONTEXT_BYTES),
  );
  for (const privateContextJson of badContexts) {
    const restarted = stores();
    const input = { ...initial.input, privateContextJson };
    expect(restarted.adapter.retain({ ...input, reason: "restore" })).toMatchObject({
      status: "refused",
    });
    expect(await restarted.adapter.prepare(input)).toBe(false);
    expect(await restarted.adapter.release({ ...input, reason: "removed" })).toEqual({
      status: "refused",
    });
    expect(pinned(restarted, "code")).toBe(false);
    await expect(access(initial.bytesPath)).resolves.toBeUndefined();
  }
});

it("refuses Chat references belonging to another thread before acquiring ownership", async () => {
  const initial = await staged("chat");
  const input = {
    ...initial.input,
    privateContextJson: JSON.stringify({
      mode: "chat",
      threadId: thread,
      messageId,
      attachments: [
        { ...initial.reference, folderlessThreadId: "40000000-0000-4000-8000-000000000002" },
      ],
    }),
  };
  const restarted = stores();
  expect(restarted.adapter.retain({ ...input, reason: "restore" })).toMatchObject({
    status: "refused",
  });
  expect(pinned(restarted, "chat")).toBe(false);
});

it("keeps removed Chat metadata cleanup retryable across restart without deleting bytes ahead of the journal", async () => {
  let refuse = true;
  let cleanupStore: FolderlessAttachmentStore | undefined;
  const discardFolderlessAttachment = vi.fn(async () => {
    if (cleanupStore === undefined) throw new Error("Expected active Chat store.");
    expect(
      cleanupStore.isQueued(decodeThreadId(thread), decodeFolderlessAttachmentId(attachment)),
    ).toBe(false);
    await expect(access(initial.bytesPath)).resolves.toBeUndefined();
    if (refuse) throw new Error("Chat journal unavailable");
    chatMetadata = chatMetadata.map((ref) =>
      decodeFolderlessAttachment({ ...ref, status: "purged" }),
    );
    await cleanupStore.remove(decodeThreadId(thread), decodeFolderlessAttachmentId(attachment));
  });
  const initial = await staged("chat", { discardFolderlessAttachment });
  cleanupStore = initial.folderlessThreadStore;
  expect(await initial.adapter.release({ ...initial.input, reason: "removed" })).toEqual({
    status: "refused",
  });
  expect(discardFolderlessAttachment).toHaveBeenCalledExactlyOnceWith(
    decodeThreadId(thread),
    decodeFolderlessAttachmentId(attachment),
  );
  expect(chatMetadata[0]?.status).toBe("finalized");
  const restarted = stores({ discardFolderlessAttachment });
  cleanupStore = restarted.folderlessThreadStore;
  expect(restarted.adapter.retain({ ...initial.input, reason: "restore" })).toMatchObject({
    status: "retained",
  });
  refuse = false;
  expect(await restarted.adapter.release({ ...initial.input, reason: "removed" })).toEqual({
    status: "released",
  });
  expect(chatMetadata[0]?.status).toBe("purged");
  await expect(access(initial.bytesPath)).rejects.toThrow();
  expect(await restarted.adapter.release({ ...initial.input, reason: "removed" })).toEqual({
    status: "released",
  });
  expect(discardFolderlessAttachment).toHaveBeenCalledTimes(2);
});

it.each(["accepted", "purged", "rollback"] as const)(
  "leaves Chat metadata to its lifecycle owner when released as %s",
  async (reason) => {
    const discardFolderlessAttachment = vi.fn(async () => {});
    const initial = await staged("chat", { discardFolderlessAttachment });
    expect(await initial.adapter.release({ ...initial.input, reason })).toEqual({
      status: "released",
    });
    expect(discardFolderlessAttachment).not.toHaveBeenCalled();
  },
);

it("leaves turn-owned Chat metadata and bytes intact when a queued item is removed", async () => {
  const discardFolderlessAttachment = vi.fn(async () => {});
  const initial = await staged("chat", { discardFolderlessAttachment });
  turnOwned = true;
  expect(await initial.adapter.release({ ...initial.input, reason: "removed" })).toEqual({
    status: "released",
  });
  expect(discardFolderlessAttachment).not.toHaveBeenCalled();
  expect(chatMetadata[0]?.status).toBe("finalized");
  await expect(access(initial.bytesPath)).resolves.toBeUndefined();
});

it("does not discard Chat metadata claimed by a later queue message during a cleanup retry", async () => {
  const discardFolderlessAttachment = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error("Journal unavailable"));
  const initial = await staged("chat", { discardFolderlessAttachment });
  expect(await initial.adapter.release({ ...initial.input, reason: "removed" })).toEqual({
    status: "refused",
  });
  expect(
    initial.adapter.retain({
      ...resource("chat"),
      messageId: decodeThreadQueueMessageId("60000000-0000-4000-8000-000000000002"),
      reason: "enqueue",
    }),
  ).toMatchObject({ status: "retained" });
  expect(await initial.adapter.release({ ...initial.input, reason: "removed" })).toEqual({
    status: "released",
  });
  expect(discardFolderlessAttachment).toHaveBeenCalledTimes(1);
  expect(pinned(initial, "chat")).toBe(true);
  await expect(access(initial.bytesPath)).resolves.toBeUndefined();
});
