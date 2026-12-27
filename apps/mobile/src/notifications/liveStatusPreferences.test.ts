import { describe, expect, it, vi } from "vitest";
import type { MobilePushStatusResult } from "@octant/client-runtime";
import {
  createLiveStatusPreferencesStore,
  followsLiveStatus,
  hostSendsLiveStatus,
} from "./liveStatusPreferences";

const hostA = "11111111-1111-4111-8111-111111111111";
const hostB = "22222222-2222-4222-8222-222222222222";
const hostC = "33333333-3333-4333-8333-333333333333";

const CURRENT_KEY = "octant.mobile.live-status-preferences.v2";
const EARLIER_KEY = "octant.mobile.live-status-preferences.v1";

function memoryStorage(initial: Readonly<Record<string, string>> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: async (key: string) => map.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      map.set(key, value);
    },
    deleteItem: async (key: string) => {
      map.delete(key);
    },
  };
}

describe("whether the phone follows a computer's live status", () => {
  it("goes by the person's choice, and by what the computer can send when they made none", () => {
    expect(followsLiveStatus(undefined, undefined)).toBeUndefined();
    expect(followsLiveStatus({}, undefined)).toBeUndefined();
    expect(followsLiveStatus(undefined, true)).toBe(true);
    expect(followsLiveStatus({}, true)).toBe(true);
    expect(followsLiveStatus(undefined, false)).toBe(false);
    // A choice stands whatever the computer can do, and before it has answered.
    expect(followsLiveStatus({ liveStatus: true }, false)).toBe(true);
    expect(followsLiveStatus({ liveStatus: true }, undefined)).toBe(true);
    expect(followsLiveStatus({ liveStatus: false }, true)).toBe(false);
    expect(followsLiveStatus({ liveStatus: false }, undefined)).toBe(false);
  });

  it("reads what a computer can send from its answer about phone notifications", () => {
    const available = (platforms?: { readonly ios: boolean; readonly android: boolean }) =>
      ({
        status: "ready",
        push: { status: "available", ...(platforms === undefined ? {} : { platforms }) },
      }) satisfies MobilePushStatusResult;

    // Out of reach says nothing either way.
    expect(hostSendsLiveStatus({ status: "unavailable" }, "ios")).toBeUndefined();
    expect(hostSendsLiveStatus({ status: "rejected" }, "ios")).toBe(false);
    expect(hostSendsLiveStatus({ status: "update-host" }, "android")).toBe(false);
    for (const reason of ["off", "no-credentials"] as const) {
      expect(
        hostSendsLiveStatus({ status: "ready", push: { status: "unavailable", reason } }, "ios"),
      ).toBe(false);
    }
    // A notification service that did not answer may the next time.
    expect(
      hostSendsLiveStatus(
        { status: "ready", push: { status: "unavailable", reason: "service-unreachable" } },
        "ios",
      ),
    ).toBeUndefined();
    // A computer that leaves delivery to its hub names no platforms.
    expect(hostSendsLiveStatus(available(), "ios")).toBe(true);
    expect(hostSendsLiveStatus(available(), "android")).toBe(true);
    expect(hostSendsLiveStatus(available({ ios: true, android: false }), "ios")).toBe(true);
    expect(hostSendsLiveStatus(available({ ios: true, android: false }), "android")).toBe(false);
    expect(hostSendsLiveStatus(available({ ios: false, android: true }), "ios")).toBe(false);

    // A computer that sends this phone its alerts may still follow no live status for it.
    const alertsOnly = {
      status: "ready",
      push: { status: "available", platforms: { ios: true, android: true }, liveStatus: false },
    } satisfies MobilePushStatusResult;
    expect(hostSendsLiveStatus(alertsOnly, "ios")).toBe(false);
    expect(hostSendsLiveStatus(alertsOnly, "android")).toBe(false);
    expect(
      hostSendsLiveStatus({ ...alertsOnly, push: { ...alertsOnly.push, liveStatus: true } }, "ios"),
    ).toBe(true);
  });
});

describe("the phone's live status choices", () => {
  it("keeps no choice until the person makes one, and takes it back on request", async () => {
    const storage = memoryStorage();
    const store = createLiveStatusPreferencesStore(storage);

    await expect(store.get(hostA)).resolves.toEqual({ hostId: hostA, threadTitles: false });
    await expect(store.list()).resolves.toEqual([]);

    await expect(store.set(hostA, { liveStatus: false })).resolves.toEqual({
      hostId: hostA,
      liveStatus: false,
      threadTitles: false,
    });
    // Off is a choice of its own: it is stored even with nothing else to keep.
    await expect(store.list()).resolves.toEqual([
      { hostId: hostA, liveStatus: false, threadTitles: false },
    ]);

    await expect(store.set(hostA, { threadTitles: true })).resolves.toEqual({
      hostId: hostA,
      liveStatus: false,
      threadTitles: true,
    });
    await expect(store.set(hostA, { liveStatus: true })).resolves.toEqual({
      hostId: hostA,
      liveStatus: true,
      threadTitles: true,
    });

    // Null takes the choice back and leaves the names setting alone.
    await expect(store.set(hostA, { liveStatus: null })).resolves.toEqual({
      hostId: hostA,
      threadTitles: true,
    });
    await expect(store.get(hostA)).resolves.toEqual({ hostId: hostA, threadTitles: true });

    // An entry that says nothing is not kept, and an empty list leaves no key.
    await expect(store.set(hostA, { threadTitles: false })).resolves.toEqual({
      hostId: hostA,
      threadTitles: false,
    });
    await expect(store.list()).resolves.toEqual([]);
    expect([...storage.map.keys()]).toEqual([]);
  });

  it("marks an off that went with the notifications until the switch or a new choice replaces it", async () => {
    const storage = memoryStorage();
    const store = createLiveStatusPreferencesStore(storage);
    const markedOff = {
      hostId: hostA,
      liveStatus: false,
      offWithNotifications: true,
      threadTitles: false,
    };

    await expect(
      store.set(hostA, { liveStatus: false, offWithNotifications: true, threadTitles: false }),
    ).resolves.toEqual(markedOff);
    // Other changes keep the mark, and so does a restart.
    await expect(store.set(hostA, { threadTitles: true })).resolves.toEqual({
      ...markedOff,
      threadTitles: true,
    });
    await expect(createLiveStatusPreferencesStore(storage).get(hostA)).resolves.toEqual({
      ...markedOff,
      threadTitles: true,
    });

    // The switch makes the off the person's own.
    await expect(store.set(hostA, { liveStatus: false })).resolves.toEqual({
      hostId: hostA,
      liveStatus: false,
      threadTitles: true,
    });

    // Taking the choice back takes the mark with it.
    await store.set(hostB, { liveStatus: false, offWithNotifications: true });
    await expect(store.set(hostB, { liveStatus: null })).resolves.toEqual({
      hostId: hostB,
      threadTitles: false,
    });

    // The mark only ever stands beside an off.
    await expect(
      store.set(hostB, { liveStatus: true, offWithNotifications: true }),
    ).resolves.toEqual({ hostId: hostB, liveStatus: true, threadTitles: false });
    await expect(
      store.set(hostC, { offWithNotifications: true, threadTitles: true }),
    ).resolves.toEqual({ hostId: hostC, threadTitles: true });
  });

  it("writes nothing and tells no one for a change that changes nothing", async () => {
    const storage = memoryStorage();
    const setItem = vi.spyOn(storage, "setItem");
    const deleteItem = vi.spyOn(storage, "deleteItem");
    const store = createLiveStatusPreferencesStore(storage);
    const heard = vi.fn();
    store.subscribe(heard);

    await store.set(hostA, { liveStatus: false, threadTitles: true });
    expect(heard).toHaveBeenCalledTimes(1);
    const writes = setItem.mock.calls.length + deleteItem.mock.calls.length;

    await store.set(hostA, { liveStatus: false });
    await store.set(hostA, { threadTitles: true, offWithNotifications: false });
    await store.set(hostB, { threadTitles: false });
    await store.set(hostB, { liveStatus: null });

    expect(heard).toHaveBeenCalledTimes(1);
    expect(setItem.mock.calls.length + deleteItem.mock.calls.length).toBe(writes);
    await expect(store.list()).resolves.toEqual([
      { hostId: hostA, liveStatus: false, threadTitles: true },
    ]);
  });

  it("keeps each computer's choice apart and forgets one computer alone", async () => {
    const store = createLiveStatusPreferencesStore(memoryStorage());
    await store.set(hostA, { liveStatus: true });
    await store.set(hostB, { liveStatus: false, threadTitles: true });

    await store.remove(hostA);

    await expect(store.get(hostA)).resolves.toEqual({ hostId: hostA, threadTitles: false });
    await expect(store.list()).resolves.toEqual([
      { hostId: hostB, liveStatus: false, threadTitles: true },
    ]);
  });

  it("carries the earlier list over, keeping only a live status that was turned on as a choice", async () => {
    const storage = memoryStorage({
      [EARLIER_KEY]: JSON.stringify([
        { hostId: hostA, liveStatus: true, threadTitles: false },
        // Off in the earlier list never told a choice from an untouched switch.
        { hostId: hostB, liveStatus: false, threadTitles: true },
        { hostId: hostC, liveStatus: false, threadTitles: false },
      ]),
    });
    const store = createLiveStatusPreferencesStore(storage);

    await expect(store.list()).resolves.toEqual([
      { hostId: hostA, liveStatus: true, threadTitles: false },
      { hostId: hostB, threadTitles: true },
    ]);
    // Reading alone moves nothing.
    expect([...storage.map.keys()]).toEqual([EARLIER_KEY]);

    await store.set(hostC, { liveStatus: false });

    // The first write retires the earlier list and keeps what it carried.
    expect([...storage.map.keys()]).toEqual([CURRENT_KEY]);
    await expect(store.list()).resolves.toEqual([
      { hostId: hostA, liveStatus: true, threadTitles: false },
      { hostId: hostB, threadTitles: true },
      { hostId: hostC, liveStatus: false, threadTitles: false },
    ]);
    await expect(createLiveStatusPreferencesStore(storage).list()).resolves.toEqual([
      { hostId: hostA, liveStatus: true, threadTitles: false },
      { hostId: hostB, threadTitles: true },
      { hostId: hostC, liveStatus: false, threadTitles: false },
    ]);
  });

  it("retires the earlier list even when the first write leaves nothing to keep", async () => {
    const storage = memoryStorage({
      [EARLIER_KEY]: JSON.stringify([{ hostId: hostA, liveStatus: true, threadTitles: false }]),
    });
    const store = createLiveStatusPreferencesStore(storage);

    await store.remove(hostA);

    expect([...storage.map.keys()]).toEqual([]);
    await expect(store.list()).resolves.toEqual([]);
  });

  it("reads a damaged list as no choices and never falls back to the earlier one", async () => {
    for (const damaged of [
      "not json",
      JSON.stringify({ hostId: hostA }),
      JSON.stringify([{ hostId: hostA, liveStatus: "yes", threadTitles: false }]),
      JSON.stringify([{ hostId: "", threadTitles: false }]),
      JSON.stringify([{ hostId: hostA }]),
      JSON.stringify([
        { hostId: hostA, liveStatus: false, offWithNotifications: false, threadTitles: false },
      ]),
    ]) {
      const store = createLiveStatusPreferencesStore(
        memoryStorage({
          [CURRENT_KEY]: damaged,
          [EARLIER_KEY]: JSON.stringify([{ hostId: hostB, liveStatus: true, threadTitles: true }]),
        }),
      );
      await expect(store.list()).resolves.toEqual([]);
      await expect(store.get(hostB)).resolves.toEqual({ hostId: hostB, threadTitles: false });
    }
  });

  it("tells subscribers of each change and of nothing that changed nothing", async () => {
    const store = createLiveStatusPreferencesStore(memoryStorage());
    const heard = vi.fn();
    const failing = vi.fn(() => {
      throw new Error("subscriber failure");
    });
    const unsubscribe = store.subscribe(heard);
    store.subscribe(failing);

    await store.set(hostA, { liveStatus: false });
    expect(heard).toHaveBeenCalledTimes(1);
    await store.remove(hostB);
    expect(heard).toHaveBeenCalledTimes(1);
    await store.remove(hostA);
    expect(heard).toHaveBeenCalledTimes(2);
    // One subscriber failing never stops the write or the others.
    expect(failing).toHaveBeenCalledTimes(2);

    unsubscribe();
    await store.set(hostA, { liveStatus: true });
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
