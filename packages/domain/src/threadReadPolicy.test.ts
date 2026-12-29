import { describe, expect, it } from "vitest";
import {
  NO_THREAD_READ,
  applyThreadMarkedUnread,
  applyThreadReadThrough,
  readableActivitySequence,
  threadReadsUnread,
} from "./threadReadPolicy";

describe("thread read policy", () => {
  it("never moves a read position backwards", () => {
    expect(applyThreadReadThrough({ readThrough: 10, markedUnread: false }, 4)).toBe("unchanged");
    expect(applyThreadReadThrough({ readThrough: 10, markedUnread: false }, 10)).toBe("unchanged");
    expect(applyThreadReadThrough(NO_THREAD_READ, 7)).toEqual({
      readThrough: 7,
      markedUnread: false,
    });
  });

  it("clears a mark unread with a read through whatever its sequence", () => {
    expect(applyThreadReadThrough({ readThrough: 10, markedUnread: true }, 3)).toEqual({
      readThrough: 10,
      markedUnread: false,
    });
    expect(applyThreadMarkedUnread({ readThrough: 10, markedUnread: false })).toEqual({
      readThrough: 10,
      markedUnread: true,
    });
    expect(applyThreadMarkedUnread({ readThrough: 10, markedUnread: true })).toBe("unchanged");
  });

  it("reads a thread another device read as read here", () => {
    expect(
      threadReadsUnread({
        lastSequence: 20,
        local: { readThrough: 5, markedUnread: false },
        host: { readThrough: 20, markedUnread: false },
      }),
    ).toBe(false);
  });

  it("reads a thread marked unread on another device as unread though this device read it", () => {
    expect(
      threadReadsUnread({
        lastSequence: 20,
        local: { readThrough: 20, markedUnread: false },
        host: { readThrough: 20, markedUnread: true },
      }),
    ).toBe(true);
  });

  it("keeps a thread unread until the host reports the mark this device just sent", () => {
    expect(
      threadReadsUnread({
        lastSequence: 20,
        local: { readThrough: 20, markedUnread: false },
        host: { readThrough: 20, markedUnread: false },
        pendingMarkedUnread: true,
      }),
    ).toBe(true);
  });

  it("decides by this device alone with a host that does not share read state", () => {
    expect(
      threadReadsUnread({ lastSequence: 20, local: { readThrough: 5, markedUnread: false } }),
    ).toBe(true);
    expect(
      threadReadsUnread({ lastSequence: 20, local: { readThrough: 20, markedUnread: false } }),
    ).toBe(false);
    expect(
      threadReadsUnread({ lastSequence: 20, local: { readThrough: 20, markedUnread: true } }),
    ).toBe(true);
  });

  it("reads a thread with no activity position as read", () => {
    expect(
      threadReadsUnread({
        lastSequence: undefined,
        local: NO_THREAD_READ,
        host: { readThrough: 0, markedUnread: true },
      }),
    ).toBe(false);
  });

  it("preserves unread non-routine replies when a routine background turn completes later", () => {
    const afterRoutine = readableActivitySequence({
      lastSequence: 6,
      routineBackgroundOnly: true,
      notableLastSequence: 5,
    });
    expect(afterRoutine).toBe(5);
    expect(
      threadReadsUnread({
        lastSequence: afterRoutine,
        local: { readThrough: 4, markedUnread: false },
      }),
    ).toBe(true);
    expect(
      threadReadsUnread({
        lastSequence: afterRoutine,
        local: { readThrough: 5, markedUnread: false },
      }),
    ).toBe(false);

    // When every turn so far was routine, activity alone stays read while explicit marks still win.
    const routineOnly = readableActivitySequence({
      lastSequence: 6,
      routineBackgroundOnly: true,
    });
    expect(routineOnly).toBe(0);
    expect(
      threadReadsUnread({
        lastSequence: routineOnly,
        local: { readThrough: 0, markedUnread: false },
      }),
    ).toBe(false);
    expect(
      threadReadsUnread({
        lastSequence: routineOnly,
        local: { readThrough: 4, markedUnread: true },
      }),
    ).toBe(true);
  });
});
