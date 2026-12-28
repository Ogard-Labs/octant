import { describe, expect, it } from "vitest";
import { threadConnectionNotice } from "./threadConnectionNotice";

const open = {
  health: "ready",
  phoneOffline: false,
  behind: undefined,
  settling: false,
  computer: "Studio",
  saved: undefined,
  sendsWait: false,
  readOnly: false,
  mayRetry: true,
} as const;

describe("thread connection notice", () => {
  it("says nothing while the computer answers", () => {
    expect(threadConnectionNotice(open)).toBeUndefined();
  });

  it("holds the same words through an attempt between two failures", () => {
    const lost = { ...open, sendsWait: true, saved: "1 min ago" };
    const failed = threadConnectionNotice({ ...lost, health: "unavailable" });

    expect(failed).toEqual({
      title: "Can't reach Studio",
      detail: "Saved 1 min ago. Last loaded page only. What you send waits on this phone.",
      retry: true,
    });
    expect(threadConnectionNotice({ ...lost, health: "connecting" })).toEqual(failed);
    expect(threadConnectionNotice({ ...lost, health: "stale" })).toEqual(failed);
  });

  it("never says read-only over a composer that keeps the message", () => {
    expect(
      threadConnectionNotice({ ...open, health: "unavailable", sendsWait: true })?.detail,
    ).toBe("What you send waits on this phone.");
    expect(threadConnectionNotice({ ...open, health: "unavailable" })?.detail).toBe(
      "Read-only until it answers.",
    );
  });

  it("promises no sending and no retry on a page that offers neither", () => {
    const page = { ...open, health: "unavailable", saved: "3 min ago", mayRetry: false } as const;

    expect(threadConnectionNotice(page)).toEqual({
      title: "Can't reach Studio",
      detail: "Saved 3 min ago. Last loaded page only. Read-only until it answers.",
      retry: false,
    });
    expect(threadConnectionNotice({ ...page, readOnly: true })?.detail).toBe(
      "Saved 3 min ago. Last loaded page only.",
    );
  });

  it("waits out a first connection, unless a saved page already stands on screen", () => {
    const first = { ...open, health: "connecting", settling: true } as const;

    expect(threadConnectionNotice(first)).toBeUndefined();
    expect(threadConnectionNotice({ ...first, settling: false })?.title).toBe("Can't reach Studio");
    expect(threadConnectionNotice({ ...first, saved: "1 min ago" })?.title).toBe(
      "Can't reach Studio",
    );
  });

  it("names the phone's own lost network, with nothing to retry", () => {
    expect(
      threadConnectionNotice({
        ...open,
        health: "unavailable",
        phoneOffline: true,
        sendsWait: true,
      }),
    ).toEqual({
      title: "This phone is offline",
      detail: "What you send waits on this phone.",
      retry: false,
    });
    expect(threadConnectionNotice({ ...open, phoneOffline: true })?.detail).toBeUndefined();
  });

  it("says a reply may be behind while only its stream is lost", () => {
    expect(threadConnectionNotice({ ...open, behind: "reply" })).toEqual({
      title: "Reconnecting",
      detail: "The reply may be behind.",
      retry: false,
    });
    expect(threadConnectionNotice({ ...open, behind: "session" })?.detail).toBeUndefined();
  });

  it("names a computer that refuses this phone or runs another version", () => {
    expect(threadConnectionNotice({ ...open, health: "unauthorized" })).toEqual({
      title: "Studio does not accept this phone",
      detail: "Read-only until you pair it again.",
      retry: false,
    });
    expect(threadConnectionNotice({ ...open, health: "incompatible", saved: "1 h ago" })).toEqual({
      title: "Studio runs another version of Octant",
      detail: "Saved 1 h ago. Last loaded page only. Read-only until both are updated.",
      retry: false,
    });
  });
});
