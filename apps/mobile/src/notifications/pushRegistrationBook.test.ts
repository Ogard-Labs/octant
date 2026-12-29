import { describe, expect, it } from "vitest";
import { createPushRegistrationBook, digestPlatformToken } from "./pushRegistrationBook";

function storage(initial?: string) {
  const values = new Map<string, string>();
  if (initial !== undefined) values.set("octant.mobile.push-registrations.v2", initial);
  return {
    values,
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => void values.set(key, value),
    deleteItem: async (key: string) => void values.delete(key),
  };
}

const record = (hostId: string, tokenDigest = "a".repeat(64)) => ({
  hostId,
  deviceId: "device",
  tokenDigest,
});

describe("the record of computers this phone registered notifications with", () => {
  it("keeps one record per computer, replaces it when the token or preferences change, and drops it on removal", async () => {
    const store = storage();
    const book = createPushRegistrationBook(store);
    await book.record(record("one"));
    await book.record({ ...record("two"), threadTitles: true as const });
    await book.record(record("one", "b".repeat(64)));
    expect(await book.list()).toEqual([
      { ...record("two"), threadTitles: true },
      record("one", "b".repeat(64)),
    ]);
    await book.remove("one");
    await book.remove("two");
    expect(await book.list()).toEqual([]);
    expect(store.values.size).toBe(0);
  });

  it("remembers a Not now until notifications come on for a computer", async () => {
    const book = createPushRegistrationBook(storage());
    await book.record(record("one"));
    expect(await book.declined()).toBe(false);
    await book.decline();
    // A new token for a computer they were on for is no change of mind.
    await book.record(record("one", "b".repeat(64)));
    expect(await book.declined()).toBe(true);
    await book.record(record("two"));
    expect(await book.declined()).toBe(false);
  });

  it("does not lose a record when changes overlap", async () => {
    const book = createPushRegistrationBook(storage());
    await Promise.all(["a", "b", "c", "d"].map((hostId) => book.record(record(hostId))));
    expect((await book.list()).map((entry) => entry.hostId).sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("reads a damaged record as empty rather than rotating on a guess", async () => {
    for (const damaged of ["not json", "{}", JSON.stringify([{ hostId: "one" }])]) {
      expect(await createPushRegistrationBook(storage(damaged)).list()).toEqual([]);
    }
  });

  it("digests a token without keeping it", async () => {
    const digest = await digestPlatformToken("secret-token");
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).not.toContain("secret");
    expect(await digestPlatformToken("secret-token")).toBe(digest);
    expect(await digestPlatformToken("other-token")).not.toBe(digest);
  });

  it("notifies subscribers when registrations are added, marked pending, or removed", async () => {
    const book = createPushRegistrationBook(storage());
    let notifications = 0;
    const unsubscribe = book.subscribe(() => {
      notifications += 1;
    });
    await book.record(record("one"));
    await book.record({ ...record("one"), forgetPending: true });
    await book.remove("missing");
    expect(notifications).toBe(2);
    await book.remove("one");
    expect(notifications).toBe(3);
    unsubscribe();
    await book.record(record("two"));
    expect(notifications).toBe(3);
  });

  it("tracks hosts being removed and watches lifecycle cancellations across async gaps", async () => {
    const book = createPushRegistrationBook(storage());
    const events: Array<{ readonly kind: string; readonly hostId: string } | undefined> = [];
    const unsubscribe = book.subscribe((change) => {
      events.push(change);
    });

    const cancelled = book.lifecycle.watch?.("one");
    expect(cancelled?.()).toBe(false);
    book.lifecycle.cancel("one");
    expect(cancelled?.()).toBe(true);

    expect(book.isHostRemoving?.("one")).toBe(false);
    book.markHostRemoving?.("one");
    expect(book.isHostRemoving?.("one")).toBe(true);
    expect([...(book.removingHosts?.() ?? [])]).toEqual(["one"]);

    // Recording a new non-pending registration clears the removal guard.
    await book.record(record("one"));
    expect(book.isHostRemoving?.("one")).toBe(false);

    book.markHostRemoving?.("two");
    book.clearHostRemoving?.("two");
    expect(book.isHostRemoving?.("two")).toBe(false);
    expect(events).toEqual([
      { kind: "removing", hostId: "one" },
      { kind: "book", hostId: "one" },
      { kind: "removing", hostId: "two" },
      { kind: "removing", hostId: "two" },
    ]);
    unsubscribe();
  });
});
