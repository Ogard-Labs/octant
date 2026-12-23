import { describe, expect, it, vi } from "vitest";
import { composerStashRecoveryKey } from "./composerStashDraft";
import { withFirstSendDrafts, type SavedComposerDraft } from "./composerStashStore";
import { startBatchCreatedNothing } from "./draftStartStay";
import { useFirstSendDisk } from "./firstSend.test-fixtures";
import { holdFirstSend } from "./firstSendLock";
import {
  beginFirstSend,
  discardFirstSend,
  pendingFirstSends,
  queueFirstSends,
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
  it("keeps a newer revision written before a delayed Code submission reaches storage", async () => {
    const { input } = fixture();
    const { drafts, scope } = input.source;
    const newer = "Keep these edits";
    drafts.write(scope, newer);
    const next = fixture();
    const originKey = composerStashRecoveryKey(origin);
    const replacement = disk.get(originKey);
    if (!replacement) throw new Error("missing source");
    disk.set(originKey, { ...replacement, draft: { ...replacement.draft, text: newer } });
    const attempt = await beginFirstSend(input);
    const record = disk.get(`first-send:${threadId}`);
    expect(record?.draft.text).toBe(input.source.prompt);
    expect(record?.revision).not.toBe(next.revision);
    await attempt.created(threadId, checkoutId);
    await attempt.dispatch();
    await attempt.accept();
    attempt.finish();
    expect(disk.get(originKey)).toMatchObject({ revision: next.revision, draft: { text: newer } });
  });

  it("keeps a queued Code attachment accessible if adoption fails after another edit", async () => {
    const { input, revision } = fixture();
    const source = { ...input.source, background: true };
    const batch = await queueFirstSends({ ...input, source }, [input]);
    const [queued] = batch.receipts;
    expect(queued).toMatchObject({ revision, phase: "preparing", ...input.identity });
    expect(await pendingFirstSends()).toEqual([]);
    expect(disk.get(composerStashRecoveryKey(origin))?.draft).toMatchObject({
      text: "",
      files: [],
    });
    source.drafts.write(source.scope, "Another draft");
    const next = fixture();
    vi.mocked(withFirstSendDrafts).mockRejectedValueOnce(new Error("quota"));
    const start = () => beginFirstSend({ ...input, source: { ...source, queued } });
    await expect(start()).rejects.toThrow("quota");
    batch.finish();
    await expect(start()).rejects.toThrow("Send paused");
    expect(await pendingFirstSends()).toEqual([queued]);
    if (!queued) throw new Error("missing receipt");
    expect(await restoreFirstSend(queued, undefined, () => true)).toBe(true);
    expect([...saved.values()]).toMatchObject([
      { draft: { text: source.prompt, files: source.images } },
    ]);
    expect(disk.get(composerStashRecoveryKey(origin))?.revision).toBe(next.revision);
  });

  it("releases the earlier locks and keeps the draft if one model cannot be reserved", async () => {
    const { input, revision } = fixture();
    const other = {
      ...input,
      threadId: crypto.randomUUID(),
      identity: { ...input.identity, operationId: crypto.randomUUID() },
    };
    const queue = () =>
      queueFirstSends({ ...input, source: { ...input.source, background: true } }, [input, other]);
    const release = await holdFirstSend(other.threadId);
    if (!release) throw new Error("expected an available thread");
    try {
      await expect(queue()).rejects.toThrow("already sending");
      expect(disk.size).toBe(1);
      expect(disk.get(composerStashRecoveryKey(origin))?.revision).toBe(revision);
    } finally {
      release();
    }
    const batch = await queue();
    batch.finish();
    expect(await pendingFirstSends()).toHaveLength(2);
  });

  it("reserves each model before queueing and adopts each operation only once", async () => {
    const { input } = fixture();
    const source = { ...input.source, background: true };
    const other = {
      ...input,
      threadId: crypto.randomUUID(),
      identity: { ...input.identity, operationId: crypto.randomUUID() },
    };
    const batch = await queueFirstSends({ ...input, source }, [input, other]);
    const [first, second] = batch.receipts;
    expect(first?.revision).not.toBe(second?.revision);
    expect(disk.get(`first-send:${other.threadId}`)?.draft.files).toEqual(source.images);
    const start = () =>
      beginFirstSend({ ...input, source: { ...source, queued: first }, binding: checkoutId });
    const attempt = await start();
    await expect(start()).rejects.toThrow("Send paused");
    batch.finish();
    expect(await pendingFirstSends()).toEqual([second]);
    await expect(
      beginFirstSend({ ...other, source: { ...source, queued: second } }),
    ).rejects.toThrow("Send paused");
    await attempt.created(threadId, checkoutId);
    await attempt.dispatch();
    await attempt.accept();
    attempt.finish();
    expect(await pendingFirstSends()).toEqual([second]);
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
  it("can save the original Chat after creation succeeded but its reply was lost", async () => {
    const { input } = fixture();
    const attempt = await beginFirstSend({
      ...input,
      source: { ...input.source, scope: newThreadDraftScope("chat") },
      identity: { mode: "chat", submissionId: crypto.randomUUID() },
    });
    attempt.finish();
    const [pending] = await pendingFirstSends();
    if (!pending) throw new Error("missing receipt");
    expect(pending.phase).toBe("creating");
    expect(await restoreFirstSend(pending, undefined, () => true)).toBe(true);
    expect([...saved.values()]).toMatchObject([
      { draft: { text: input.source.prompt, files: input.source.images } },
    ]);
    expect(await pendingFirstSends()).toEqual([]);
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
