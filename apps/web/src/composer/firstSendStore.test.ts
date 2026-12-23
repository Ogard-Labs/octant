import { describe, expect, it, vi } from "vitest";
import { composerStashRecoveryKey } from "./composerStashDraft";
import { withFirstSendDrafts, type SavedComposerDraft } from "./composerStashStore";
import { startBatchCreatedNothing } from "./draftStartStay";
import { useFirstSendDisk } from "./firstSend.test-fixtures";
import {
  beginFirstSend,
  discardFirstSend,
  pendingFirstSends,
  restoreFirstSend,
  subscribeFirstSendRestore,
} from "./firstSendStore";
import { createNewTaskDrafts, newThreadDraftScope } from "./useNewTaskPrompt";

const saved = new Map<string, SavedComposerDraft>();
const disk = useFirstSendDisk(crypto.randomUUID(), crypto.randomUUID(), undefined, saved);
const threadId = crypto.randomUUID();
const projectId = crypto.randomUUID();
const checkoutId = crypto.randomUUID();
const origin = {
  mode: "code",
  host: "local",
  windowId: "window",
  projectId,
  threadId: null,
  composerId: newThreadDraftScope("code"),
} as const;
const destination = { ...origin, threadId, composerId: threadId, binding: checkoutId };
function fixture() {
  const drafts = createNewTaskDrafts(origin.windowId);
  const scope = origin.composerId;
  const prompt = "Private words";
  const images = [new File(["private bytes"], "private.png", { type: "image/png" })];
  drafts.write(scope, prompt);
  drafts.writeImages(scope, images);
  const revision = crypto.randomUUID();
  disk.set(composerStashRecoveryKey(origin), {
    revision,
    location: origin,
    beforeText: "",
    draft: { text: prompt, files: images, caret: prompt.length, context: [] },
  });
  return {
    revision,
    input: {
      threadId,
      projectId,
      providerInstanceId: crypto.randomUUID(),
      host: async () => "host",
      source: {
        drafts,
        scope,
        generation: drafts.generation(scope),
        prompt,
        images,
        typedByPerson: true,
        background: false,
      },
      identity: { mode: "code", operationId: crypto.randomUUID() },
    },
  } as const;
}
describe("private first-send recovery", () => {
  it.each(["native", "missing"])(
    "keeps a live start out of recovery with %s Web Locks",
    async (support) => {
      if (support === "missing") vi.stubGlobal("navigator", {});
      try {
        const { input } = fixture();
        const attempt = await beginFirstSend(input);
        await attempt.created(threadId, checkoutId);
        const record = [...disk.values()][0];
        if (!record?.firstSend) throw new Error("missing receipt");
        expect(await pendingFirstSends()).toEqual([]);
        expect(await restoreFirstSend(record.firstSend, destination, () => true)).toBe(false);
        await discardFirstSend(record.firstSend);
        await attempt.dispatch();
        attempt.finish();
        expect(await pendingFirstSends()).toMatchObject([{ phase: "sending", threadId }]);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
  it("retains an old uncertain send through a lock failure and pauses before moving another draft", async () => {
    const { input } = fixture();
    const attempt = await beginFirstSend(input);
    await attempt.created(threadId, checkoutId);
    await attempt.dispatch();
    attempt.finish();
    const record = [...disk.values()][0];
    if (!record?.firstSend) throw new Error("missing receipt");
    disk.set(composerStashRecoveryKey(record.location), { ...record, updatedAt: 1 });
    const next = fixture();
    vi.stubGlobal("navigator", {
      locks: { request: vi.fn().mockRejectedValue(new Error("blocked")) },
    });
    try {
      expect(await pendingFirstSends()).toEqual([]);
      await expect(discardFirstSend(record.firstSend)).rejects.toThrow("blocked");
      await expect(
        beginFirstSend({ ...next.input, threadId: crypto.randomUUID() }),
      ).rejects.toThrow("blocked");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(await pendingFirstSends()).toEqual([record.firstSend]);
    expect(disk.get(composerStashRecoveryKey(origin))?.revision).toBe(next.revision);
  });
  it("moves the submitted revision before creation, retains its files until restore, and never restores twice", async () => {
    const { revision, input } = fixture();
    const attempt = await beginFirstSend(input);
    expect(disk.has(composerStashRecoveryKey(origin))).toBe(false);
    await attempt.created(threadId, checkoutId);
    attempt.finish();
    const [receipt] = await pendingFirstSends();
    if (!receipt) throw new Error("missing receipt");
    expect(receipt).toMatchObject({
      ...input.identity,
      hostId: "host",
      binding: checkoutId,
      phase: "created",
      threadId,
      revision,
    });
    expect(JSON.stringify(receipt)).not.toMatch(/Private words|private.png|private bytes|window/);
    expect(await restoreFirstSend(receipt, destination, () => false)).toBe(false);
    const live = {
      key: composerStashRecoveryKey(destination),
      empty: () => false,
      reload: vi.fn(),
    };
    const unsubscribe = subscribeFirstSendRestore(live);
    expect(await restoreFirstSend(receipt, destination, () => true)).toBe(false);
    expect(live.reload).not.toHaveBeenCalled();
    unsubscribe();
    expect(
      await restoreFirstSend(receipt, { ...destination, binding: crypto.randomUUID() }, () => true),
    ).toBe(false);
    expect(await restoreFirstSend(receipt, destination, () => true)).toBe(true);
    expect(await restoreFirstSend(receipt, destination, () => true)).toBe(false);
    expect(await pendingFirstSends()).toEqual([]);
    const restored = disk.get(composerStashRecoveryKey(destination));
    expect(restored?.draft.files[0]).toBe(input.source.images[0]);
    expect(restored?.draft.typed).toBe(true);
  });
  it("rejects a second dispatch of the same draft and leaves newer edits in place on acceptance", async () => {
    const { input } = fixture();
    const attempt = await beginFirstSend(input);
    await expect(beginFirstSend({ ...input, threadId: crypto.randomUUID() })).rejects.toThrow(
      "already sending",
    );
    await attempt.created(threadId, checkoutId);
    await attempt.dispatch();
    await expect(attempt.dispatch()).rejects.toThrow("cannot be sent again");
    const newer = fixture();
    await attempt.accept();
    attempt.finish();
    expect(disk.get(composerStashRecoveryKey(origin))?.revision).toBe(newer.revision);
    expect(await pendingFirstSends()).toEqual([]);
  });
  it("pauses on a failed write and cannot dispatch after a purge or discard", async () => {
    const { input } = fixture();
    vi.mocked(withFirstSendDrafts).mockRejectedValueOnce(new Error("quota"));
    await expect(beginFirstSend(input)).rejects.toThrow("quota");
    expect(disk.has(composerStashRecoveryKey(origin))).toBe(true);
    const attempt = await beginFirstSend(input);
    await attempt.created(threadId, checkoutId);
    const record = [...disk.values()][0];
    if (!record?.firstSend) throw new Error("missing receipt");
    // The retention tombstone pass deletes by the receipt's thread location.
    expect(record.location.threadId).toBe(threadId);
    disk.delete(composerStashRecoveryKey(record.location));
    await expect(attempt.dispatch()).rejects.toThrow();
    attempt.finish();
    expect(await pendingFirstSends()).toEqual([]);
    expect(await restoreFirstSend(record.firstSend, destination, () => true)).toBe(false);
  });
  it("keeps a stopped scratch preparation in Saved drafts without replacing a newer composer", async () => {
    const { input } = fixture();
    const attempt = await beginFirstSend({ ...input, projectId: undefined, scratch: true });
    await attempt.preparing(projectId);
    attempt.finish();
    const [pending] = await pendingFirstSends();
    if (!pending) throw new Error("missing receipt");
    const newer = fixture();
    expect(await restoreFirstSend(pending, undefined, () => true)).toBe(true);
    expect([...saved.values()]).toMatchObject([
      {
        source: { projectId, threadId: null },
        draft: { text: input.source.prompt, files: input.source.images },
      },
    ]);
    expect(disk.get(composerStashRecoveryKey(origin))?.revision).toBe(newer.revision);
    expect(await pendingFirstSends()).toEqual([]);
  });
  it("does not seed another copy on a background start already held for recovery", () => {
    const outcome = { status: "refused", reason: "Interrupted" } as const;
    expect(startBatchCreatedNothing([{ outcome }])).toBe(true);
    expect(startBatchCreatedNothing([{ outcome: { ...outcome, pendingRecovery: true } }])).toBe(
      false,
    );
  });
  it("does not dispatch when the second durable write fails", async () => {
    const { input } = fixture();
    const onWriteFailure = vi.fn();
    const attempt = await beginFirstSend({ ...input, onWriteFailure });
    await attempt.created(threadId, checkoutId);
    vi.mocked(withFirstSendDrafts).mockRejectedValueOnce(new Error("quota"));
    await expect(attempt.dispatch()).rejects.toThrow("quota");
    expect(onWriteFailure).toHaveBeenCalledOnce();
    attempt.finish();
    expect(await pendingFirstSends()).toMatchObject([{ phase: "created", binding: checkoutId }]);
  });
  it("bounds outstanding recovery without ever evicting a pending message", async () => {
    const { input } = fixture();
    for (let index = 0; index < 16; index++) {
      const attempt = await beginFirstSend({
        ...input,
        threadId: crypto.randomUUID(),
        identity: { mode: "code", operationId: crypto.randomUUID() },
        source: { ...input.source, background: true },
      });
      attempt.finish();
    }
    await expect(beginFirstSend(input)).rejects.toThrow("Resolve an interrupted first message");
    expect(await pendingFirstSends()).toHaveLength(16);
    expect(disk.has(composerStashRecoveryKey(origin))).toBe(true);
  });
  it("does not allow an old read to restore after dispatch even if a reply is lost", async () => {
    const { input } = fixture();
    const attempt = await beginFirstSend(input);
    await attempt.created(threadId, checkoutId);
    const before = [...disk.values()][0]?.firstSend;
    if (!before) throw new Error("missing receipt");
    await attempt.dispatch();
    attempt.finish();
    await discardFirstSend(before);
    expect(await restoreFirstSend(before, destination, () => true)).toBe(false);
    const [pending] = await pendingFirstSends();
    if (!pending) throw new Error("missing receipt");
    expect(pending.phase).toBe("sending");
    expect(await restoreFirstSend(pending, destination, () => true)).toBe(false);
    await discardFirstSend(pending);
    expect(await pendingFirstSends()).toEqual([]);
  });
});
