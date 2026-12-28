import { describe, expect, it } from "vitest";
import { changedRows, createReadingPositions, readingKey } from "./readingPositions";

describe("where a reader left each thread", () => {
  it("keeps the top row and how far past it the reader was, per thread", () => {
    const positions = createReadingPositions();
    positions.keep("mac:chat:a", { rowKey: "thread.text:m3", offset: 40 });
    positions.keep("mac:chat:b", { rowKey: "thread.text:m9", offset: 0 });
    expect(positions.read("mac:chat:a")).toEqual({ rowKey: "thread.text:m3", offset: 40 });
    expect(positions.read("mac:chat:b")).toEqual({ rowKey: "thread.text:m9", offset: 0 });
    expect(positions.read("mac:chat:c")).toBeUndefined();
  });

  it("forgets a thread whose reader went back to its newest turn", () => {
    const positions = createReadingPositions();
    positions.keep("mac:work:a", { rowKey: "thread.folder:t1", offset: 12 });
    positions.keep("mac:work:a", undefined);
    expect(positions.read("mac:work:a")).toBeUndefined();
  });

  it("holds only the threads read most recently", () => {
    const positions = createReadingPositions(2);
    positions.keep("one", { rowKey: "r1", offset: 0 });
    positions.keep("two", { rowKey: "r2", offset: 0 });
    // Reading on in the first makes it the most recent again.
    positions.keep("one", { rowKey: "r1", offset: 80 });
    positions.keep("three", { rowKey: "r3", offset: 0 });
    expect(positions.read("two")).toBeUndefined();
    expect(positions.read("one")).toEqual({ rowKey: "r1", offset: 80 });
    expect(positions.read("three")).toEqual({ rowKey: "r3", offset: 0 });
  });
});

describe("returning to a transcript", () => {
  it("recognizes a turn that finished in place, without reporting an earlier page as new", () => {
    const before = { key: "thread.folder:b", status: "running" };
    const rows = [
      { key: "earlier" },
      { key: "thread.folder:a", mark: { status: "failed" } },
      { key: "thread.folder:b", mark: { status: "completed", files: 3 } },
    ];
    expect(changedRows(rows, before)).toEqual([rows[2]]);
    expect(changedRows(rows, { ...before, status: "completed", files: 3 })).toEqual([]);
    expect(changedRows(rows, { ...before, key: "thread.folder:rewound" })).toEqual([]);
    expect(changedRows([], before)).toEqual([]);
  });

  it("separates a prior empty visit from a first visit and excludes transcript furniture", () => {
    const first = { key: "thread.text:u", mark: { status: "message" } };
    expect(
      changedRows([{ key: "thread.text.head" }, first, { key: "thread.text.trailing" }], null),
    ).toEqual([first]);
    expect(changedRows([first], undefined)).toEqual([]);
  });

  it("forgets a revoked pairing even when another phone key uses the same computer id", () => {
    const positions = createReadingPositions();
    const host = { hostId: "one", keyId: "old", hostKeyFingerprint: "fingerprint" };
    const key = readingKey(host, { mode: "work", threadId: "thread" });
    positions.keep(key, { rowKey: "thread.folder:a", offset: 10 });
    positions.note(key, { key: "thread.folder:b", status: "completed" });
    positions.setPairings([{ ...host, keyId: "new" }]);
    expect(positions.read(key)).toBeUndefined();
    expect(positions.latest(key)).toBeUndefined();
  });
});

describe("resuming after the phone restarts", () => {
  const host = { hostId: "studio", keyId: "phone", hostKeyFingerprint: "fp" };
  const thread = readingKey(host, { mode: "work", threadId: "thread" });
  const other = readingKey(host, { mode: "chat", threadId: "thread" });
  const anchor = { rowKey: "thread.folder:first", offset: 23, oldest: "thread.folder:start" };
  const latest = {
    key: "thread.folder:last",
    status: "running",
    files: 2,
    oldest: "thread.folder:start",
  };

  function file() {
    let text: string | null = null;
    return {
      load: async () => text,
      keep: async (saved: string | undefined) => {
        text = saved ?? null;
      },
    };
  }

  it.each([
    ["chat", "chat:body", "chat-attempt:answer", "thread.text:body", "thread.text.attempt:answer"],
    ["work", "work:first", "work:last", "thread.folder:first", "thread.folder:last"],
    ["code", "code:first", "code:last", "thread.checkout:first", "thread.checkout:last"],
  ] as const)(
    "upgrades saved %s anchors while keeping the host's visit identity",
    async (mode, first, last, start, end) => {
      const sealed = file();
      const id = readingKey(host, { mode, threadId: "thread" });
      await sealed.keep(
        JSON.stringify([
          {
            thread: id,
            position: { rowKey: last, offset: 17, oldest: first },
            latest: { key: last, status: "running", oldest: first },
          },
        ]),
      );
      for (let i = 0; i < 2; i += 1) {
        const restored = createReadingPositions(50, sealed);
        restored.setPairings([host]);
        await restored.restoring();
        expect(restored.read(id)).toEqual({ rowKey: end, offset: 17, oldest: start });
        expect(restored.latest(id)).toEqual({ key: end, status: "running", oldest: start });
        expect(restored.recent()).toEqual([id]);
        expect(JSON.parse((await sealed.load()) ?? "[]")).toEqual([
          { thread: id, position: restored.read(id), latest: restored.latest(id) },
        ]);
      }
    },
  );

  it("keeps only the visible row and the last turn facts, then drops both on revocation", async () => {
    const sealed = file();
    const first = createReadingPositions(50, sealed);
    first.setPairings([host]);
    await first.restoring();
    const row = { ...anchor, body: "private words" };
    const turn = { ...latest, prompt: "private prompt" };
    first.keep(thread, row);
    first.note(thread, turn);
    first.note(other, null);
    await first.flush();
    expect(await sealed.load()).toBeNull();
    expect(first.recent()).toEqual([]);
    first.noteUntraced(host.hostId, { status: "read", threads: new Set(["chat:thread"]) });
    await first.flush();
    expect(await sealed.load()).not.toContain("private");
    expect(first.recent()).toEqual([thread]);

    const next = createReadingPositions(50, sealed);
    next.setPairings([host]);
    await next.restoring();
    expect(next.read(thread)).toEqual(anchor);
    expect(next.latest(thread)).toEqual(latest);
    expect(next.latest(other)).toBeUndefined();
    expect(next.recent()).toEqual([thread]);
    next.setPairings(undefined);
    expect(next.read(thread)).toEqual(anchor);
    next.setPairings([]);
    await next.flush();
    expect(next.read(thread)).toBeUndefined();
    expect(next.recent()).toEqual([]);
    expect(await sealed.load()).toBeNull();
  });

  it("checks the current pairing after a slow read and refuses to carry an old permission across it", async () => {
    const sealed = file();
    const first = createReadingPositions(50, sealed);
    first.setPairings([host]);
    await first.restoring();
    first.noteUntraced(host.hostId, { status: "read", threads: new Set() });
    first.keep(thread, anchor);
    await first.flush();
    expect(await sealed.load()).toContain(anchor.rowKey);
    const next = createReadingPositions(50, sealed);
    const replacement = { ...host, keyId: "other" };
    next.setPairings([host]);
    next.noteUntraced(host.hostId, { status: "read", threads: new Set() });
    next.setPairings([replacement]);
    await next.restoring();
    expect(next.read(thread)).toBeUndefined();
    next.keep(readingKey(replacement, { mode: "work", threadId: "thread" }), anchor);
    await next.flush();
    expect(await sealed.load()).toBeNull();
  });
});
