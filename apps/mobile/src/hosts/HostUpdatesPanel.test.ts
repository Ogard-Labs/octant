import { describe, expect, it } from "vitest";
import { createHostUpdateRequestStore } from "./hostUpdateRequestStore";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: async (key: string) => map.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      map.set(key, value);
    },
    deleteItem: async (key: string) => {
      map.delete(key);
    },
  };
}

describe("createHostUpdateRequestStore", () => {
  it("persists, reads, and clears in-flight update request ids per host without storing secrets", async () => {
    const store = createHostUpdateRequestStore(memoryStorage());
    expect(await store.read("host-1")).toBeUndefined();
    await store.save({
      requestId: "11111111-1111-4111-8111-111111111111",
      hostId: "host-1",
      targetVersion: "0.3.0",
      startedAt: "2026-12-18T12:00:00.000Z",
    });
    expect(await store.read("host-1")).toEqual({
      requestId: "11111111-1111-4111-8111-111111111111",
      hostId: "host-1",
      targetVersion: "0.3.0",
      startedAt: "2026-12-18T12:00:00.000Z",
    });
    expect(await store.read("host-2")).toBeUndefined();
    await store.clear("host-1", "11111111-1111-4111-8111-111111111111");
    expect(await store.read("host-1")).toBeUndefined();
  });

  it("ignores malformed persisted data safely", async () => {
    const storage = memoryStorage();
    await storage.setItem("octant.mobile.host-update-requests.v1", "{bad-json");
    const store = createHostUpdateRequestStore(storage);
    expect(await store.read("host-1")).toBeUndefined();
  });
});

it("serializes fleet saves and ignores a late clear from an earlier request", async () => {
  const store = createHostUpdateRequestStore(memoryStorage());
  const first = {
    hostId: "first",
    requestId: "11111111-1111-4111-8111-111111111111",
    targetVersion: "0.3.0",
    startedAt: "2026-12-18T12:00:00.000Z",
  };
  const second = { ...first, hostId: "second", requestId: "22222222-2222-4222-8222-222222222222" };
  expect(await Promise.all([store.save(first), store.save(second), store.save(first)])).toEqual([
    true,
    true,
    false,
  ]);
  await Promise.all([
    store.clear(first.hostId, second.requestId),
    store.clear(second.hostId, second.requestId),
  ]);
  expect(await store.read(first.hostId)).toEqual(first);
  expect(await store.read(second.hostId)).toBeUndefined();
});
