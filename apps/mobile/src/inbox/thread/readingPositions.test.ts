import { describe, expect, it } from "vitest";
import { changedRows, createReadingPositions, readingKey } from "./readingPositions";

describe("where a reader left each thread", () => {
  it("keeps the top row and how far past it the reader was, per thread", () => {
    const positions = createReadingPositions();
    positions.keep("mac:chat:a", { rowKey: "chat:m3", offset: 40 });
    positions.keep("mac:chat:b", { rowKey: "chat:m9", offset: 0 });
    expect(positions.read("mac:chat:a")).toEqual({ rowKey: "chat:m3", offset: 40 });
    expect(positions.read("mac:chat:b")).toEqual({ rowKey: "chat:m9", offset: 0 });
    expect(positions.read("mac:chat:c")).toBeUndefined();
  });

  it("forgets a thread whose reader went back to its newest turn", () => {
    const positions = createReadingPositions();
    positions.keep("mac:work:a", { rowKey: "work:t1", offset: 12 });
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
    const before = { key: "work:b", status: "running" };
    const rows = [
      { key: "earlier" },
      { key: "work:a", mark: { status: "failed" } },
      { key: "work:b", mark: { status: "completed", files: 3 } },
    ];
    expect(changedRows(rows, before)).toEqual([rows[2]]);
    expect(changedRows(rows, { ...before, status: "completed", files: 3 })).toEqual([]);
    expect(changedRows(rows, { ...before, key: "work:rewound" })).toEqual([]);
    expect(changedRows([], before)).toEqual([]);
  });

  it("separates a prior empty visit from a first visit and excludes transcript furniture", () => {
    const first = { key: "chat:u", mark: { status: "message" } };
    expect(changedRows([{ key: "chat-head" }, first, { key: "chat-trailing" }], null)).toEqual([
      first,
    ]);
    expect(changedRows([first], undefined)).toEqual([]);
  });

  it("forgets a revoked pairing even when another phone key uses the same computer id", () => {
    const positions = createReadingPositions();
    const host = { hostId: "one", keyId: "old", hostKeyFingerprint: "fingerprint" };
    const key = readingKey(host, { mode: "work", threadId: "thread" });
    positions.keep(key, { rowKey: "work:a", offset: 10 });
    positions.note(key, { key: "work:b", status: "completed" });
    positions.setPairings([{ ...host, keyId: "new" }]);
    expect(positions.read(key)).toBeUndefined();
    expect(positions.latest(key)).toBeUndefined();
  });
});
