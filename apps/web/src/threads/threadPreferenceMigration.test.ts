import { describe, expect, it, vi } from "vitest";
import { createReadCursorStore } from "./readCursorStore";
import {
  THREAD_READ_KEYS,
  forgetThreadPreference,
  readThreadPreference,
} from "./threadPreferenceMigration";

function memoryStore() {
  const entries = new Map<string, string>();
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => {
      entries.set(key, value);
    }),
    removeItem: (key: string) => {
      entries.delete(key);
    },
  };
}

describe("browser thread preferences after an upgrade", () => {
  it.each([
    ["text", "chat"],
    ["folder", "work"],
    ["checkout", "code"],
  ] as const)(
    "keeps %s read positions, manual unread marks and other hosts separate",
    (binding, previous) => {
      const storage = memoryStore();
      const original = JSON.stringify({
        version: 3,
        hosts: {
          local: { baseline: 11, read: { shared: 21 }, markedUnread: ["marked"] },
          remote: { baseline: 30, read: { shared: 40 } },
        },
      });
      storage.setItem(`octant.${previous}.readCursors.v2`, original);
      storage.setItem(
        `octant.${previous}.readCursors.v1`,
        JSON.stringify({ version: 2, cursors: { shared: 12 } }),
      );
      const options = { ...THREAD_READ_KEYS[binding], storage };
      const local = createReadCursorStore<string>(options);
      expect(local.getSnapshot().get("shared")).toBe(21);
      expect(local.getMarkedUnread().has("marked")).toBe(true);
      expect(local.getBaseline()).toBe(11);
      expect(storage.getItem(options.storageKey)).toBe(original);
      const other = binding === "text" ? "checkout" : "text";
      expect(
        createReadCursorStore<string>({ ...THREAD_READ_KEYS[other], storage }).getSnapshot().size,
      ).toBe(0);
      local.mark("shared", 24);
      expect(createReadCursorStore<string>(options).getSnapshot().get("shared")).toBe(24);
      expect(
        createReadCursorStore<string>({ ...options, hostId: "remote" })
          .getSnapshot()
          .get("shared"),
      ).toBe(40);
    },
  );

  it("keeps the earlier unscoped cursors when the browser skipped the scoped release", () => {
    const storage = memoryStore();
    storage.setItem(
      "octant.chat.readCursors.v1",
      JSON.stringify({ version: 2, cursors: { a: 15, b: 23 } }),
    );
    const options = { ...THREAD_READ_KEYS.text, storage };
    expect(createReadCursorStore<string>(options).getBaseline()).toBe(15);
    expect(createReadCursorStore<string>(options).getSnapshot().get("b")).toBe(23);
  });

  it.each([
    ["octant.code.project-destination.P", "octant.thread.checkout.project-destination.P"],
    ["octant.code.board.layout", "octant.thread.checkout.board.layout"],
    ["octant.work.project-view-preferences.v1", "octant.thread.folder.project-view-preferences.v1"],
    ["octant.code.diff-layout.v1", "octant.thread.checkout.diff-layout.v1"],
  ])(
    "upgrades %s once, without rewriting the contents or replacing a newer value",
    (previous, key) => {
      const storage = memoryStore();
      const value = "saved title mentioning octant.code. and octant.work.";
      storage.setItem(previous, value);
      storage.setItem.mockClear();
      expect(readThreadPreference(storage, key)).toBe(value);
      expect(readThreadPreference(storage, key)).toBe(value);
      expect(storage.setItem).toHaveBeenCalledTimes(1);
      expect(storage.getItem(key)).toBe(value);
      storage.setItem(key, "");
      expect(readThreadPreference(storage, key)).toBe("");
    },
  );

  it("keeps the old value readable if a write fails and retries it on the next read", () => {
    const storage = memoryStore();
    const key = "octant.thread.folder.board.grouping";
    storage.setItem("octant.work.board.grouping", "status");
    storage.setItem.mockImplementationOnce(() => {
      throw new Error("Storage full");
    });
    expect(readThreadPreference(storage, key)).toBe("status");
    expect(storage.getItem(key)).toBeNull();
    expect(readThreadPreference(storage, key)).toBe("status");
    expect(storage.getItem(key)).toBe("status");
  });

  it("reattaches only the same tab and does not restore a closed shell", () => {
    const storage = memoryStore();
    const suffix = "project\0thread\0tab";
    const key = "octant.thread.folder.dock-shell.v1:" + suffix;
    storage.setItem("octant.work-dock-shell.v1:" + suffix, "shell");
    expect(readThreadPreference(storage, key + "2")).toBeNull();
    expect(readThreadPreference(storage, key)).toBe("shell");
    forgetThreadPreference(storage, key);
    expect(readThreadPreference(storage, key)).toBeNull();
  });
});
