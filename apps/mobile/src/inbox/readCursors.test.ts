import type { MobileInboxRow } from "@octant/client-runtime";
import { describe, expect, it } from "vitest";
import {
  forgetHosts,
  isUnread,
  markRead,
  markUnread,
  NO_READ_CURSORS,
  type ReadCursors,
  parseReadCursors,
  pruneReadCursors,
  seedRead,
} from "./readCursors";

const row = (
  threadId: string,
  lastSequence?: number,
  hostId = "studio",
  host: { readonly readThrough?: number; readonly markedUnread?: true } = {},
): MobileInboxRow => ({
  hostId,
  mode: "code",
  threadId,
  title: threadId,
  status: "active",
  freshness: "2026-11-25T08:00:00.000Z",
  ...(lastSequence === undefined ? {} : { lastSequence }),
  ...(host.readThrough === undefined ? {} : { hostReadThrough: host.readThrough }),
  ...(host.markedUnread === undefined ? {} : { hostMarkedUnread: true as const }),
});

describe("what this phone has read", () => {
  it("stops counting the computer's Mark unread once this phone has read the thread since", () => {
    const seeded = seedRead(NO_READ_CURSORS, [row("a", 4)]);
    const marked = row("a", 4, "studio", { readThrough: 4, markedUnread: true });
    expect(isUnread(seeded, marked)).toBe(true);
    expect(isUnread(seeded, marked, true)).toBe(false);
  });
  it("counts everything a newly paired computer already finished as read", () => {
    const seeded = seedRead(NO_READ_CURSORS, [row("a", 4), row("b", 9)]);
    expect(isUnread(seeded, row("a", 4))).toBe(false);
    expect(isUnread(seeded, row("b", 9))).toBe(false);
    expect(isUnread(seeded, row("a", 12))).toBe(true);
  });

  it("is read again once the thread is opened, until it moves on", () => {
    const seeded = seedRead(NO_READ_CURSORS, [row("a", 4)]);
    const opened = markRead(seeded, row("a", 12));
    expect(isUnread(opened, row("a", 12))).toBe(false);
    expect(isUnread(opened, row("a", 13))).toBe(true);
    // An older read never takes back a newer one.
    expect(isUnread(markRead(opened, row("a", 6)), row("a", 12))).toBe(false);
  });

  it("reads a thread another device of the person read as read, though this phone never opened it", () => {
    const seeded = seedRead(NO_READ_CURSORS, [row("a", 4)]);
    expect(isUnread(seeded, row("a", 12))).toBe(true);
    expect(isUnread(seeded, row("a", 12, "studio", { readThrough: 12 }))).toBe(false);
    // The computer's position is behind the thread's latest turn.
    expect(isUnread(seeded, row("a", 13, "studio", { readThrough: 12 }))).toBe(true);
  });

  it("reads a thread marked unread on the computer as unread though this phone read it", () => {
    const seeded = seedRead(NO_READ_CURSORS, [row("a", 4)]);
    const opened = markRead(seeded, row("a", 12));
    expect(isUnread(opened, row("a", 12))).toBe(false);
    expect(isUnread(opened, row("a", 12, "studio", { readThrough: 12, markedUnread: true }))).toBe(
      true,
    );
  });

  it("leaves this phone's own cursors in charge of a computer that sends no read state", () => {
    const seeded = seedRead(NO_READ_CURSORS, [row("a", 4)]);
    expect(isUnread(seeded, row("a", 12))).toBe(true);
    expect(isUnread(markRead(seeded, row("a", 12)), row("a", 12))).toBe(false);
  });

  it("keeps one computer's threads apart from another's", () => {
    const seeded = seedRead(NO_READ_CURSORS, [row("a", 4)]);
    expect(isUnread(seeded, row("a", 4, "laptop"))).toBe(false);
    const both = seedRead(seeded, [row("a", 2, "laptop")]);
    expect(isUnread(both, row("a", 3, "laptop"))).toBe(true);
    expect(isUnread(both, row("a", 3))).toBe(false);
  });

  it("starts each mode from where that mode stood, however late it answers", () => {
    const codeOnly = seedRead(NO_READ_CURSORS, [row("a", 4)]);
    const chat = { ...row("c", 90), mode: "chat" as const };
    expect(isUnread(codeOnly, chat)).toBe(false);
    expect(isUnread(seedRead(codeOnly, [row("a", 4), chat]), chat)).toBe(false);
  });

  it("forgets a computer that was taken off the phone", () => {
    const both = seedRead(NO_READ_CURSORS, [row("a", 4), row("b", 4, "laptop")]);
    expect(Object.keys(forgetHosts(both, new Set(["laptop"])))).toEqual(["laptop:code"]);
    expect(forgetHosts(both, new Set(["laptop", "studio"]))).toBe(both);
  });

  it("says nothing of a thread whose computer reports no position", () => {
    expect(isUnread(seedRead(NO_READ_CURSORS, [row("a")]), row("a"))).toBe(false);
  });

  it("survives a restart, and starts over from a file it cannot read", () => {
    const opened = markRead(seedRead(NO_READ_CURSORS, [row("a", 4)]), row("a", 12));
    expect(parseReadCursors(JSON.stringify(opened))).toEqual(opened);
    expect(parseReadCursors("not json")).toEqual(NO_READ_CURSORS);
    expect(parseReadCursors('{"studio:code":{"baseline":"4"}}')).toEqual(NO_READ_CURSORS);
    expect(parseReadCursors(null)).toEqual(NO_READ_CURSORS);
  });

  it("keeps a thread read however many others are opened after it, while it is listed", () => {
    let cursors = seedRead(NO_READ_CURSORS, [row("a", 1)]);
    cursors = markRead(cursors, row("first", 5));
    for (let index = 0; index < 600; index += 1)
      cursors = markRead(cursors, row(`thread-${index}`, 10 + index));
    expect(isUnread(cursors, row("first", 5))).toBe(false);
    expect(isUnread(cursors, row("thread-599", 609))).toBe(false);
    expect(isUnread(cursors, row("thread-0", 10))).toBe(false);
  });

  it("forgets, past a cap of 5,000 per computer and mode, the threads read longest ago", () => {
    const full: ReadCursors = {
      "studio:code": {
        baseline: 1,
        read: Object.fromEntries(
          Array.from({ length: 5_000 }, (_, index) => [`thread-${index}`, 10 + index]),
        ),
      },
    };
    const cursors = markRead(markRead(full, row("thread-5000", 5_010)), row("thread-5001", 5_011));
    const read = cursors["studio:code"]?.read ?? {};
    expect(Object.keys(read)).toHaveLength(5_000);
    expect(read["thread-0"]).toBeUndefined();
    expect(read["thread-5001"]).toBe(5_011);
  });
});

describe("pruning what this phone has read", () => {
  const opened = () => {
    let cursors = seedRead(NO_READ_CURSORS, [row("a", 5)]);
    cursors = markRead(cursors, row("listed", 20));
    cursors = markRead(cursors, row("gone", 21));
    return cursors;
  };

  it("drops the entry of a thread no longer listed and keeps a listed one", () => {
    const pruned = pruneReadCursors(opened(), new Map([["studio:code", new Set(["listed", "a"])]]));
    expect(Object.keys(pruned["studio:code"]?.read ?? {})).toEqual(["listed"]);
    expect(isUnread(pruned, row("listed", 20))).toBe(false);
  });

  it("drops an entry at or below the baseline, which says read already", () => {
    const lowered: ReadCursors = {
      "studio:code": { baseline: 30, read: { behind: 25, ahead: 40 } },
    };
    const pruned = pruneReadCursors(
      lowered,
      new Map([["studio:code", new Set(["behind", "ahead"])]]),
    );
    expect(Object.keys(pruned["studio:code"]?.read ?? {})).toEqual(["ahead"]);
  });

  it("leaves a computer and mode it has no complete list for as it was", () => {
    const cursors = opened();
    expect(pruneReadCursors(cursors, new Map())).toBe(cursors);
    expect(pruneReadCursors(cursors, new Map([["studio:code", new Set(["listed", "gone"])]]))).toBe(
      cursors,
    );
  });

  it("reads an opened thread as Finished again once it is marked unread, until it is opened", () => {
    const seeded = seedRead(NO_READ_CURSORS, [row("a", 4)]);
    // At the baseline there is nothing below it to step back to, yet it still counts.
    const marked = markUnread(seeded, row("a", 4));
    expect(isUnread(marked, row("a", 4))).toBe(true);
    expect(isUnread(markRead(marked, row("a", 4)), row("a", 4))).toBe(false);
    const opened = markRead(seeded, row("a", 12));
    expect(isUnread(markUnread(opened, row("a", 12)), row("a", 12))).toBe(true);
  });

  it("keeps a thread marked unread through a save and load, and drops the mark with the thread", () => {
    const marked = markUnread(seedRead(NO_READ_CURSORS, [row("a", 4)]), row("a", 4));
    expect(isUnread(parseReadCursors(JSON.stringify(marked)), row("a", 4))).toBe(true);
    const pruned = pruneReadCursors(marked, new Map([["studio:code", new Set<string>()]]));
    expect(isUnread(pruned, row("a", 4))).toBe(false);
  });

  it("does not mark a coordinator unread for a routine background exchange alone", () => {
    const cursors = seedRead(NO_READ_CURSORS, [row("coord", 4)]);
    const routineRow = { ...row("coord", 5), routineBackgroundOnly: true as const };
    expect(isUnread(cursors, routineRow)).toBe(false);
    // An explicit unread mark still wins over routineBackgroundOnly.
    const explicit = markUnread(cursors, routineRow);
    expect(isUnread(explicit, routineRow)).toBe(true);
  });

  it("preserves an unread non-routine reply when a routine background turn finishes afterward", () => {
    const cursors = seedRead(NO_READ_CURSORS, [row("coord", 4)]);
    // A user-initiated reply landed at seq 5, then a routine background turn finished at seq 6.
    const afterRoutine = {
      ...row("coord", 6),
      routineBackgroundOnly: true as const,
      notableLastSequence: 5,
    };
    // Read cursor is still 4: the earlier unread reply at seq 5 stays unread.
    expect(isUnread(cursors, afterRoutine)).toBe(true);
    // Once read through seq 5 (e.g. from the host or this phone), the later routine turn at seq 6 stays read.
    expect(
      isUnread(cursors, {
        ...row("coord", 6, "studio", { readThrough: 5 }),
        routineBackgroundOnly: true as const,
        notableLastSequence: 5,
      }),
    ).toBe(false);
    // Opening the thread marks it read through seq 6.
    const opened = markRead(cursors, afterRoutine);
    expect(isUnread(opened, afterRoutine)).toBe(false);
  });
});
