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

    // Recording a non-pending registration while a host is being removed MUST
    // NOT clear the removal guard or write an ordinary registration.
    const turnedOn: string[] = [];
    book.onTurnedOn((id) => turnedOn.push(id));
    await book.record(record("one"));
    expect(book.isHostRemoving?.("one")).toBe(true);
    expect(await book.list()).toEqual([]);
    expect(turnedOn).toEqual([]);

    // Explicit clearHostRemoving or markHostPaired clears the removal guard.
    book.markHostRemoving?.("two");
    book.clearHostRemoving?.("two");
    expect(book.isHostRemoving?.("two")).toBe(false);
    expect(book.getHostGeneration?.("two")).toBe(0);

    book.markHostPaired?.("one");
    expect(book.isHostRemoving?.("one")).toBe(false);
    expect(book.getHostGeneration?.("one")).toBe(1);
    expect(events).toEqual([
      { kind: "removing", hostId: "one" },
      { kind: "removing", hostId: "two" },
      { kind: "removing", hostId: "two" },
      { kind: "paired", hostId: "one" },
    ]);
    unsubscribe();
  });

  it("reverts a delayed initial ordinary registration write if removal starts while storage.setItem is pending", async () => {
    const values = new Map<string, string>();
    const pendingSet = Promise.withResolvers<void>();
    let setStarted!: () => void;
    const setEntered = new Promise<void>((resolve) => {
      setStarted = resolve;
    });
    let delayedOnce = false;
    const book = createPushRegistrationBook({
      getItem: async (key) => values.get(key) ?? null,
      setItem: async (key, value) => {
        if (!delayedOnce) {
          delayedOnce = true;
          setStarted();
          await pendingSet.promise;
        }
        values.set(key, value);
      },
      deleteItem: async (key) => void values.delete(key),
    });

    const turnedOn: string[] = [];
    const events: Array<{ readonly kind: string; readonly hostId: string } | undefined> = [];
    book.onTurnedOn((id) => turnedOn.push(id));
    book.subscribe((change) => events.push(change));

    const writePromise = book.record(record("one"));
    await setEntered;

    // Removal begins while the initial registration write is still pending.
    book.markHostRemoving?.("one");
    pendingSet.resolve();
    await writePromise;

    expect(book.isHostRemoving?.("one")).toBe(true);
    expect(await book.list()).toEqual([]);
    expect(turnedOn).toEqual([]);
    expect(events).toEqual([{ kind: "removing", hostId: "one" }]);
  });

  it("persists failed native forgets across restart and discards them when a new pairing generation takes ownership", async () => {
    const store = storage();
    const book = createPushRegistrationBook(store);
    const generation = book.getHostGeneration?.("one") ?? 0;
    expect(await book.markPendingNativeForget?.("one", generation)).toBe(true);
    expect(await book.listPendingNativeForgets?.()).toEqual([{ hostId: "one", generation: 0 }]);

    // Survives app restart on a fresh book backed by the same storage.
    const restarted = createPushRegistrationBook(store);
    expect(await restarted.listPendingNativeForgets?.()).toEqual([
      { hostId: "one", generation: 0 },
    ]);

    // A genuine new pairing advances generation and discards the stale pending forget.
    restarted.markHostPaired?.("one");
    expect(restarted.getHostGeneration?.("one")).toBe(1);
    expect(await restarted.listPendingNativeForgets?.()).toEqual([]);
    // A late rollback failure from the older generation is rejected.
    expect(await restarted.markPendingNativeForget?.("one", 0)).toBe(false);
    expect(await restarted.listPendingNativeForgets?.()).toEqual([]);
  });

  it("propagates storage read and corruption errors for pending native forgets and preserves in-memory markers when clearing fails", async () => {
    const values = new Map<string, string>();
    let failRead = false;
    let failWrite = false;
    const flakyStorage = {
      getItem: async (key: string) => {
        if (failRead && key === "octant.mobile.pending-native-forgets.v1") {
          throw new Error("storage locked");
        }
        return values.get(key) ?? null;
      },
      setItem: async (key: string, value: string) => {
        if (failWrite && key === "octant.mobile.pending-native-forgets.v1") {
          throw new Error("storage write failed");
        }
        values.set(key, value);
      },
      deleteItem: async (key: string) => {
        if (failWrite && key === "octant.mobile.pending-native-forgets.v1") {
          throw new Error("storage delete failed");
        }
        values.delete(key);
      },
    };

    const book = createPushRegistrationBook(flakyStorage);
    expect(await book.markPendingNativeForget?.("one", 0)).toBe(true);

    const restarted = createPushRegistrationBook(flakyStorage);
    failRead = true;
    await expect(restarted.listPendingNativeForgets?.()).rejects.toThrow("storage locked");

    failRead = false;
    for (const corrupted of [
      "",
      "   ",
      "not json",
      "{}",
      JSON.stringify([""]),
      JSON.stringify([123]),
    ]) {
      values.set("octant.mobile.pending-native-forgets.v1", corrupted);
      await expect(restarted.listPendingNativeForgets?.()).rejects.toThrow();
    }

    values.set("octant.mobile.pending-native-forgets.v1", JSON.stringify(["one"]));
    expect(await restarted.listPendingNativeForgets?.()).toEqual([
      { hostId: "one", generation: 0 },
    ]);

    // If clearing storage fails, the marker must stay intact for future retries.
    failWrite = true;
    await expect(restarted.clearPendingNativeForget?.("one", 0)).rejects.toThrow(
      "storage delete failed",
    );
    failWrite = false;
    expect(await restarted.listPendingNativeForgets?.()).toEqual([
      { hostId: "one", generation: 0 },
    ]);
  });

  it("rejects zero-length persisted pending native-forget storage after restart while treating null as absent", async () => {
    const values = new Map<string, string>();
    const book = createPushRegistrationBook({
      getItem: async (key) => values.get(key) ?? null,
      setItem: async (key, value) => void values.set(key, value),
      deleteItem: async (key) => void values.delete(key),
    });

    // Absent key (null) means no pending native forgets.
    expect(await book.listPendingNativeForgets?.()).toEqual([]);

    // Zero-length or whitespace-only persisted value after restart must fail closed.
    values.set("octant.mobile.pending-native-forgets.v1", "");
    const restartedEmpty = createPushRegistrationBook({
      getItem: async (key) => values.get(key) ?? null,
      setItem: async (key, value) => void values.set(key, value),
      deleteItem: async (key) => void values.delete(key),
    });
    await expect(restartedEmpty.listPendingNativeForgets?.()).rejects.toThrow();

    values.set("octant.mobile.pending-native-forgets.v1", "   ");
    await expect(restartedEmpty.listPendingNativeForgets?.()).rejects.toThrow();
  });

  it("advances host generation on markHostOptedIn without clearing removal guards or epochs", async () => {
    const book = createPushRegistrationBook(storage());
    expect(book.getHostGeneration?.("one")).toBe(0);
    expect(book.markHostOptedIn?.("one")).toBe(1);
    expect(book.getHostGeneration?.("one")).toBe(1);

    // While a host is being removed, markHostOptedIn refuses and leaves removal state untouched.
    book.markHostRemoving?.("one");
    expect(book.isHostRemoving?.("one")).toBe(true);
    expect(book.markHostOptedIn?.("one")).toBeUndefined();
    expect(book.isHostRemoving?.("one")).toBe(true);
    expect(book.getHostGeneration?.("one")).toBe(1);
  });
});
