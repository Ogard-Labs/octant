import type {
  MobileAttachmentHold,
  MobileRemoteTransport,
  MobileSendResult,
  MobileWaitingThreadResult,
} from "@octant/client-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryShelf } from "../dev/mobileMockWaitingFiles";
import type { Pairing, WaitingMessage } from "./outbox";
import { OutboxStore, type FileToWait, type OutboxPorts, type OutboxTarget } from "./outboxStore";
import { SealedFiles } from "./sealedFiles";
import { WAITING_FILES_COPY } from "./waitingFilesCopy";

const MIB = 1024 * 1024;
const pairing: Pairing = { hostKeyFingerprint: "studio-key", keyId: "phone-1" };
const transport: MobileRemoteTransport = {
  hostId: "studio",
  authenticatedFetch: async () => Response.json({}),
};
const target: OutboxTarget = { hostId: "studio", pairing, transport };
const message = (id: string, fields: Partial<WaitingMessage> = {}): WaitingMessage => ({
  id,
  hostId: "studio",
  mode: "code",
  threadId: `thread-${id}`,
  text: `Message ${id}`,
  pairing,
  writtenAt: new Date().toISOString(),
  ...fields,
});
const file = (id: string, size = 8): FileToWait => ({
  id,
  displayName: `${id}.txt`,
  mediaType: "text/plain",
  copy: { bytes: new Uint8Array(size).fill(7) },
});
const settle = async () => {
  for (let turn = 0; turn < 30; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};
const queued = { status: "queued", snapshot: {} } as unknown as MobileSendResult;
const gone: MobileSendResult = {
  status: "refused",
  message: "The computer no longer has this message's files.",
  reason: "content-unavailable",
};

/** A phone and the computer it writes to, which both outlive the app. */
function world() {
  const shelf = createMemoryShelf();
  const held = { list: null as string | null, keeps: true };
  const log: string[] = [];
  const computer = {
    upload: [] as MobileAttachmentHold[],
    start: [] as MobileWaitingThreadResult[],
    send: [] as MobileSendResult[],
    onUpload: undefined as (() => void) | undefined,
  };
  const open = () => {
    const ports: OutboxPorts = {
      load: async () => held.list,
      keep: async (text) => {
        if (!held.keeps) throw new Error("ENOSPC");
        held.list = text ?? null;
      },
      reasons: { tooOld: "old", otherComputer: "other", pairedAgain: "again" },
      now: () => new Date(),
      send: async ({ message: entry, stillWanted }) => {
        if (!stillWanted()) return { status: "withdrawn" };
        log.push(`send ${entry.id} ${entry.mode} [${(entry.files ?? []).map((one) => one.id)}]`);
        return computer.send.shift() ?? queued;
      },
      files: {
        sealed: new SealedFiles({ shelf, crypto: globalThis.crypto }),
        upload: async ({ bytes, file: one }) => {
          log.push(`upload ${one.id} ${bytes.byteLength}`);
          computer.onUpload?.();
          return computer.upload.shift() ?? { status: "held" };
        },
        start: async ({ message: entry }) => {
          log.push(`start ${entry.threadId}`);
          return computer.start.shift() ?? { status: "open", mode: entry.mode };
        },
      },
    };
    const store = new OutboxStore(ports);
    return { store, close: store.attach() };
  };
  return { computer, held, log, open, shelf };
}
const only = (store: OutboxStore) => store.read().outbox.messages[0];

afterEach(() => vi.useRealTimers());

describe("files that wait with their message", () => {
  it("retains the sealed file for Undo and releases it only after the deletion expires", async () => {
    const at = world();
    const { store, close } = at.open();
    await settle();
    await store.keepWithFiles(message("1"), [file("a")]);
    const entry = only(store);
    if (!entry) throw new Error("Expected the queued message");
    vi.useFakeTimers();
    store.discard(entry);
    await vi.advanceTimersByTimeAsync(5000);
    expect(at.shelf.names()).toEqual(["a.sealed"]);
    store.undoDiscard(entry.id);
    await vi.advanceTimersByTimeAsync(2000);
    expect(only(store)).toEqual(entry);
    expect(at.shelf.names()).toEqual(["a.sealed"]);
    store.discard(entry);
    await vi.advanceTimersByTimeAsync(6100);
    expect(only(store)).toBeUndefined();
    expect(at.shelf.names()).toEqual([]);
    expect(at.log).toEqual([]);
    close();
  });

  it("replaces only the refused file, keeps the message and order across restart, and waits for Send again", async () => {
    const at = world();
    const { store, close } = at.open();
    await settle();
    await store.keepWithFiles(message("1"), [file("bad"), file("good")]);
    store.keep(message("2", { threadId: "thread-1" }));
    at.computer.upload = [{ status: "refused", message: "Unreadable." }];
    store.setTargets([target], () => undefined);
    await settle();
    const current = only(store);
    const bad = current?.files?.[0];
    if (!current || !bad) throw new Error("Missing blocked message");
    const replacement = {
      displayName: "new.txt",
      mediaType: "text/plain",
      copy: { bytes: Uint8Array.of(3) },
    };
    expect(await store.repairFile(current, bad, replacement, () => true)).toBeUndefined();
    expect(await store.repairFile(current, bad, undefined, () => true)).toBe(
      WAITING_FILES_COPY.noLongerHeld,
    );
    expect(at.shelf.names()).not.toContain("bad.sealed");
    const fresh = only(store)?.files?.[0]?.id;
    expect(fresh).toBeTruthy();
    expect(fresh).not.toBe("bad");
    close();
    const second = at.open();
    await settle();
    second.store.setTargets([target], () => undefined);
    await settle();
    expect(at.log).toEqual(["upload bad 8"]);
    expect(only(second.store)).toMatchObject({
      id: "1",
      threadId: "thread-1",
      text: "Message 1",
      pairing,
      files: [{ id: fresh, displayName: "new.txt" }, { id: "good" }],
      refused: WAITING_FILES_COPY.changed,
    });
    second.store.tryAgain("1", pairing);
    await settle();
    expect(at.log).toEqual([
      "upload bad 8",
      `upload ${fresh} 1`,
      "upload good 8",
      `send 1 code [${fresh},good]`,
      "send 2 code []",
    ]);
    expect(at.shelf.names()).toEqual([]);
    second.close();
  });

  it("retains a message after removing the last attachment, including a missing copy", async () => {
    const at = world();
    const { store } = at.open();
    await settle();
    await store.keepWithFiles(message("1"), [file("a")]);
    at.shelf.remove("a.sealed");
    store.setTargets([target], () => undefined);
    await settle();
    const current = only(store);
    const missing = current?.files?.[0];
    if (!current || !missing) throw new Error("Missing blocked message");
    expect(await store.repairFile(current, missing, undefined, () => true)).toBeUndefined();
    expect(only(store)?.files).toBeUndefined();
    expect(at.log).toEqual([]);
    store.tryAgain("1", pairing);
    await settle();
    expect(at.log).toEqual(["send 1 code []"]);
  });

  it("leaves the original intact on a failed choice, possible delivery or app lock while picking", async () => {
    const at = world();
    const { store, close } = at.open();
    await settle();
    await store.keepWithFiles(message("1", { refused: "blocked" }), [file("a")]);
    await store.keepWithFiles(message("2", { attempted: true, refused: "blocked" }), [file("b")]);
    const current = only(store);
    const original = current?.files?.[0];
    const uncertain = store.read().outbox.messages[1];
    const sent = uncertain?.files?.[0];
    if (!current || !original || !uncertain || !sent) throw new Error("Missing test message");
    expect(await store.repairFile(uncertain, sent, undefined, () => true)).toBe(
      WAITING_FILES_COPY.noLongerHeld,
    );
    expect(await store.repairFile(current, original, undefined, () => false)).toBe(
      WAITING_FILES_COPY.noLongerHeld,
    );
    const replacement = {
      displayName: "file",
      mediaType: "text/plain",
      copy: { bytes: new Uint8Array() },
    };
    expect(await store.repairFile(current, original, replacement, () => true)).toBe(
      WAITING_FILES_COPY.empty("file"),
    );
    const pending = store.repairFile(
      current,
      original,
      { ...replacement, copy: { bytes: Uint8Array.of(5) } },
      () => true,
    );
    close();
    expect(await pending).toBe(WAITING_FILES_COPY.noLongerHeld);
    expect(only(store)).toBe(current);
    expect([...at.shelf.names()].sort()).toEqual(["a.sealed", "b.sealed"]);
  });

  it("go up under the ids they were given, then the message, and leave the phone", async () => {
    const at = world();
    const { store } = at.open();
    await settle();
    expect(await store.keepWithFiles(message("1"), [file("a"), file("b", 3)])).toEqual({
      status: "added",
    });
    expect([...at.shelf.names()].sort()).toEqual(["a.sealed", "b.sealed"]);
    expect(at.held.list).not.toContain("Bwc");
    store.setTargets([target], () => undefined);
    await settle();
    expect(at.log).toEqual(["upload a 8", "upload b 3", "send 1 code [a,b]"]);
    expect(store.read().outbox.messages).toEqual([]);
    expect(at.shelf.names()).toEqual([]);
  });

  it("go on where they were cut off, after a lost connection and a restart", async () => {
    const at = world();
    const first = at.open();
    await settle();
    await first.store.keepWithFiles(message("1"), [file("a"), file("b")]);
    at.computer.upload = [{ status: "held" }, { status: "unreachable" }];
    first.store.setTargets([target], () => undefined);
    await settle();
    expect(only(first.store)?.attempted).toBeUndefined();
    first.close();
    const second = at.open();
    await settle();
    second.store.setTargets([target], () => undefined);
    await settle();
    expect(at.log).toEqual(["upload a 8", "upload b 8", "upload b 8", "send 1 code [a,b]"]);
    second.close();
  });

  it("asks about a message that may have arrived before it uploads anything again", async () => {
    const at = world();
    const first = at.open();
    await settle();
    await first.store.keepWithFiles(message("1"), [file("a")]);
    at.computer.send = [{ status: "unreachable" }];
    first.store.setTargets([target], () => undefined);
    await settle();
    expect(only(first.store)?.attempted).toBe(true);
    first.close();
    const second = at.open();
    await settle();
    second.store.setTargets([target], () => undefined);
    await settle();
    expect(at.log).toEqual(["upload a 8", "send 1 code [a]", "send 1 code [a]"]);
    second.close();
  });

  it("uploads again when the computer lost them, once, and then says so", async () => {
    const at = world();
    const { store } = at.open();
    await settle();
    at.computer.send = [gone, gone];
    await store.keepWithFiles(message("1"), [file("a")]);
    store.setTargets([target], () => undefined);
    await settle();
    expect(at.log).toEqual(["upload a 8", "send 1 code [a]", "upload a 8", "send 1 code [a]"]);
    // Not taken, so it may be changed.
    expect(only(store)).toMatchObject({
      refused: "The computer no longer has this message's files.",
    });
    expect(only(store)?.attempted).toBeUndefined();
    expect(at.shelf.names()).toEqual(["a.sealed"]);
  });

  it("settles an unclear upload with the message, as an older computer needs", async () => {
    const at = world();
    const { store } = at.open();
    await settle();
    at.computer.upload = [{ status: "unclear" }];
    await store.keepWithFiles(message("1"), [file("a")]);
    store.setTargets([target], () => undefined);
    await settle();
    expect(at.log).toEqual(["upload a 8", "send 1 code [a]"]);
    expect(store.read().outbox.messages).toEqual([]);
  });

  it("comes back with the reason and its files when the computer refuses one", async () => {
    const at = world();
    const { store } = at.open();
    await settle();
    at.computer.upload = [{ status: "refused", message: "Not that kind." }];
    await store.keepWithFiles(message("1"), [file("a"), file("b")]);
    store.setTargets([target], () => undefined);
    await settle();
    expect(only(store)).toMatchObject({ refused: "a.txt: Not that kind." });
    expect(at.log).toEqual(["upload a 8"]);
    const taken = await store.takeBack("1");
    expect(taken?.files.map((one) => one.id)).toEqual(["a", "b"]);
    expect(taken?.gone).toEqual([]);
    expect(at.shelf.names()).toEqual([]);
    expect(store.read().outbox.messages).toEqual([]);
  });

  it("says which file was lost, and gives back the rest", async () => {
    const at = world();
    const { store } = at.open();
    await settle();
    await store.keepWithFiles(message("1"), [file("a"), file("b")]);
    at.shelf.remove("a.sealed");
    store.setTargets([target], () => undefined);
    await settle();
    expect(only(store)?.refused).toBe(WAITING_FILES_COPY.lost("a.txt"));
    expect(await store.takeBack("1")).toMatchObject({ files: [{ id: "b" }], gone: ["a.txt"] });
  });

  it("stays when the app closes while its files are opened for a page", async () => {
    const at = world();
    const { store, close } = at.open();
    await settle();
    await store.keepWithFiles(message("1"), [file("a")]);
    const taking = store.takeBack("1");
    close();
    expect(await taking).toBeUndefined();
    expect(only(store)?.id).toBe("1");
    expect(at.shelf.names()).toEqual(["a.sealed"]);
    store.attach();
    expect((await store.takeBack("1"))?.files.map((one) => one.id)).toEqual(["a"]);
  });

  it("does not leave while it is being taken back, nor come back once it may have left", async () => {
    const at = world();
    const { store } = at.open();
    await settle();
    await store.keepWithFiles(message("1"), [file("a")]);
    const taking = store.takeBack("1");
    store.setTargets([target], () => undefined);
    expect((await taking)?.message.id).toBe("1");
    await settle();
    expect(at.log.filter((line) => line.startsWith("send"))).toEqual([]);

    at.computer.send = [{ status: "unreachable" }];
    await store.keepWithFiles(message("2"), [file("b")]);
    await settle();
    expect(await store.takeBack("2")).toBeUndefined();
    expect(at.shelf.names()).toEqual(["b.sealed"]);
  });

  it("stops when it is deleted in the middle of its files", async () => {
    const at = world();
    const { store } = at.open();
    await settle();
    await store.keepWithFiles(message("1"), [file("a"), file("b")]);
    at.computer.onUpload = () => store.remove("1");
    store.setTargets([target], () => undefined);
    await settle();
    expect(at.log).toEqual(["upload a 8"]);
    expect(at.shelf.names()).toEqual([]);
  });

  it("goes with its computer, and with what a crash left behind", async () => {
    const at = world();
    const first = at.open();
    await settle();
    await first.store.keepWithFiles(message("1"), [file("a")]);
    await first.store.keepWithFiles(message("2", { hostId: "laptop" }), [file("b")]);
    await at.shelf.create("orphan.sealed").write(new Uint8Array(3));
    first.store.keepHosts(new Set(["laptop"]));
    await settle();
    expect([...at.shelf.names()].sort()).toEqual(["b.sealed", "orphan.sealed"]);
    first.close();
    at.open();
    await settle();
    expect(at.shelf.names()).toEqual(["b.sealed"]);
  });

  it("waits for the person under a new pairing, then goes up afresh", async () => {
    const at = world();
    const { store } = at.open();
    await settle();
    await store.keepWithFiles(message("1"), [file("a")]);
    at.computer.send = [{ status: "refused", message: "Queue full." }];
    store.setTargets([target], () => undefined);
    await settle();
    const again = { ...target, pairing: { ...pairing, keyId: "phone-2" } };
    store.setTargets([again], () => undefined);
    await settle();
    expect(at.log).toHaveLength(2);
    store.tryAgain("1", again.pairing);
    await settle();
    expect(only(store)).toBeUndefined();
  });

  it("refuses what cannot wait before it is on the list, and keeps no part of it", async () => {
    const at = world();
    const { store } = at.open();
    await settle();
    const why = async (files: ReadonlyArray<FileToWait>) => {
      const result = await store.keepWithFiles(message("1"), files);
      return result.status === "refused" ? result.why : undefined;
    };
    expect(await why([file("a"), file("big", 10 * MIB + 1)])).toBe(
      WAITING_FILES_COPY.tooLarge("big.txt"),
    );
    expect(await why([file("a"), file("none", 0)])).toBe(WAITING_FILES_COPY.empty("none.txt"));
    expect(await why([{ id: "x", displayName: "x.txt", mediaType: "text/plain" }])).toBe(
      WAITING_FILES_COPY.noCopy("x.txt"),
    );
    expect(await why(Array.from({ length: 21 }, (_, index) => file(`f${index}`)))).toBe(
      WAITING_FILES_COPY.tooMany(20),
    );
    expect(at.shelf.names()).toEqual([]);
    expect(store.read().outbox.messages).toEqual([]);
  });

  it("takes no more than 200 MB of the phone in all", async () => {
    const at = world();
    const full = message("full", {
      hostId: "laptop",
      files: Array.from({ length: 20 }, (_, index) => ({
        id: `held-${index}`,
        displayName: "held",
        mediaType: "text/plain",
        byteLength: 10 * MIB,
        key: "k",
      })),
    });
    at.held.list = JSON.stringify({ messages: [full] });
    const { store } = at.open();
    await settle();
    expect(await store.keepWithFiles(message("1"), [file("a")])).toEqual({
      status: "refused",
      why: WAITING_FILES_COPY.phoneFull("a.txt"),
    });
  });
});

describe("a thread that waits to be made", () => {
  it("is made once under its own id, then gets its files and its words", async () => {
    const at = world();
    const first = at.open();
    await settle();
    await first.store.keepWithFiles(
      message("1", { start: { ownFolder: true, projectId: "folder" } }),
      [file("a")],
    );
    at.computer.start = [{ status: "unreachable" }, { status: "open", mode: "work" }];
    at.computer.upload = [{ status: "unreachable" }];
    first.store.setTargets([target], () => undefined);
    await settle();
    first.close();
    const second = at.open();
    await settle();
    second.store.setTargets([target], () => undefined);
    await settle();
    // Made, and an ordinary follow-up in the kind the computer gave it.
    expect(only(second.store)).toMatchObject({ mode: "work" });
    expect(only(second.store)?.start).toBeUndefined();
    second.close();
    const third = at.open();
    await settle();
    third.store.setTargets([target], () => undefined);
    await settle();
    expect(at.log).toEqual([
      "start thread-1",
      "start thread-1",
      "upload a 8",
      "upload a 8",
      "send 1 work [a]",
    ]);
    third.close();
  });

  it("waits for the person when the computer refuses it", async () => {
    const at = world();
    const { store } = at.open();
    await settle();
    at.computer.start = [{ status: "refused", message: "That Project is not available." }];
    await store.keepWithFiles(message("1", { start: { projectId: "p" } }), []);
    store.setTargets([target], () => undefined);
    await settle();
    expect(only(store)).toMatchObject({
      refused: "That Project is not available.",
      start: { projectId: "p" },
    });
    expect(at.log).toEqual(["start thread-1"]);
  });
});
