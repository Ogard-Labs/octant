import type {
  MobileCheckoutConversationTurn,
  MobileUntracedThreadsRead,
} from "@octant/client-runtime";
import { describe, expect, it } from "vitest";
import {
  KEPT_PAGE_MAX_BYTES,
  parseKeptPagesIndex,
  sealablePage,
  type KeptPullRequestPage,
  type KeptThreadPage,
} from "./keptPages";
import { KeptPagesStore } from "./keptPagesStore";

const studio = { hostId: "host-1", hostKeyFingerprint: "key-1", keyId: "device-1" };

const turn = (id: string, text: string): MobileCheckoutConversationTurn => ({
  operationId: id,
  status: "completed",
  prompt: "Plan",
  reply: text,
  steps: [],
  stepsTruncated: false,
  routines: [],
  startedAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:05:00.000Z",
});
const page = (text: string): KeptThreadPage => ({
  mode: "code",
  conversation: {
    turns: [turn("t1", text)],
    hasEarlier: false,
    hasLater: false,
    text: new Map(),
  },
});

/** The phone's files and keys, as the store sees them: what is removed is recorded. */
function phone(
  untraced: () => MobileUntracedThreadsRead = () => ({ status: "read", threads: new Set() }),
) {
  const files = new Map<string, string>();
  const removed: string[] = [];
  const port = (name: string) => ({
    load: async () => files.get(name) ?? null,
    keep: async (text: string | undefined) => {
      if (text === undefined) {
        if (files.delete(name)) removed.push(name);
      } else files.set(name, text);
    },
  });
  let now = Date.parse("2026-12-10T10:00:00.000Z");
  const store = new KeptPagesStore({
    index: port("index"),
    slot: (kind, slot) => port(`${kind}-${String(slot)}`),
    untraced: async () => untraced(),
    now: () => now,
  });
  store.setPairings([studio]);
  return {
    store,
    files,
    removed,
    tick: () => (now += 60_000),
    slotFiles: () => [...files.keys()].filter((name) => name !== "index"),
  };
}

describe("saved thread pages", () => {
  it("drops a saved page whose shape the app no longer reads", async () => {
    const kept = phone();
    await kept.store.noteThreadPage("host-1", "work", "old", {
      mode: "work",
      turns: [{ turnId: "from-an-older-build" }],
    } as unknown as KeptThreadPage);
    expect(await kept.store.threadPage("host-1", "work", "old")).toBeUndefined();
  });

  it("forgets a pull request page once its computer answers and refuses", async () => {
    const kept = phone();
    await kept.store.notePullRequestPage("host-1", "p:acme/octant#7", {
      view: {},
    } as unknown as KeptPullRequestPage);
    await kept.store.forgetPullRequestPage("host-1", "p:acme/octant#7");
    expect(kept.slotFiles()).toEqual([]);
  });

  it("never keeps a thread its computer lists as Leave no trace, and drops one marked later", async () => {
    let untraced = new Set<string>(["code:secret"]);
    const kept = phone(() => ({ status: "read", threads: untraced }));
    await kept.store.noteThreadPage("host-1", "code", "secret", page("private"));
    await kept.store.noteThreadPage("host-1", "code", "open", page("shared"));
    expect(await kept.store.threadPage("host-1", "code", "secret")).toBeUndefined();
    expect((await kept.store.threadPage("host-1", "code", "open"))?.page).toEqual(page("shared"));

    untraced = new Set(["code:open"]);
    await kept.store.noteUntraced("host-1", { status: "read", threads: untraced });
    expect(await kept.store.threadPage("host-1", "code", "open")).toBeUndefined();
    expect(kept.slotFiles()).toEqual([]);
  });

  it("keeps no thread pages from a computer whose Leave no trace list could not be read", async () => {
    for (const status of ["refused", "unavailable"] as const) {
      const kept = phone(() => ({ status }));
      await kept.store.noteThreadPage("host-1", "code", "t", page("words"));
      expect(await kept.store.threadPage("host-1", "code", "t")).toBeUndefined();
      expect(kept.slotFiles()).toEqual([]);
    }
    // A page kept earlier stays while the computer is out of reach, and goes once it refuses.
    const kept = phone();
    await kept.store.noteThreadPage("host-1", "code", "t", page("words"));
    await kept.store.noteUntraced("host-1", { status: "unavailable" });
    expect(await kept.store.threadPage("host-1", "code", "t")).toBeDefined();
    await kept.store.noteUntraced("host-1", { status: "refused" });
    expect(await kept.store.threadPage("host-1", "code", "t")).toBeUndefined();
  });

  it("shares an answer that arrived while the index was still being read", async () => {
    const kept = phone(() => ({ status: "unavailable" }));
    const noted = kept.store.noteUntraced("host-1", { status: "read", threads: new Set() });
    await kept.store.noteThreadPage("host-1", "code", "t", page("words"));
    await noted;
    expect((await kept.store.threadPage("host-1", "code", "t"))?.page).toEqual(page("words"));
  });

  it("replaces secret-shaped text before a page is sealed", async () => {
    const key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH";
    const kept = phone();
    await kept.store.noteThreadPage(
      "host-1",
      "code",
      "t",
      page(`Authorization: Bearer ${key} and ${key}`),
    );
    const sealed = kept
      .slotFiles()
      .map((name) => kept.files.get(name) ?? "")
      .join("");
    expect(sealed).not.toContain(key);
    expect(sealed).toContain("[redacted secret]");
  });

  it("keeps only the thirty most recently read threads and pull requests, deleting the oldest page and its key", async () => {
    const kept = phone();
    for (let index = 0; index < 31; index += 1) {
      kept.tick();
      await kept.store.noteThreadPage(
        "host-1",
        "code",
        `t${String(index)}`,
        page(`page ${String(index)}`),
      );
    }
    expect(kept.slotFiles()).toHaveLength(30);
    expect(await kept.store.threadPage("host-1", "code", "t0")).toBeUndefined();
    expect((await kept.store.threadPage("host-1", "code", "t30"))?.page).toEqual(page("page 30"));
    // The evicted page's slot was deleted before the new page took it.
    expect(kept.removed).toContain("thread-0");

    // Reading a thread again keeps it ahead of the others.
    kept.tick();
    await kept.store.noteThreadPage("host-1", "code", "t1", page("again"));
    kept.tick();
    await kept.store.noteThreadPage("host-1", "code", "t31", page("newest"));
    expect(await kept.store.threadPage("host-1", "code", "t1")).toBeDefined();
    expect(await kept.store.threadPage("host-1", "code", "t2")).toBeUndefined();
  });

  it("does not keep a page larger than 2 MiB, and drops its earlier copy", async () => {
    const kept = phone();
    await kept.store.noteThreadPage("host-1", "code", "t", page("small"));
    expect(await kept.store.threadPage("host-1", "code", "t")).toBeDefined();
    const huge = page("x".repeat(KEPT_PAGE_MAX_BYTES));
    expect(sealablePage(huge).status).toBe("too-large");
    await kept.store.noteThreadPage("host-1", "code", "t", huge);
    expect(await kept.store.threadPage("host-1", "code", "t")).toBeUndefined();
    expect(kept.slotFiles()).toEqual([]);
  });

  it("drops a saved thread page when its computer answers a list without the thread", async () => {
    const kept = phone();
    await kept.store.noteThreadPage("host-1", "code", "gone", page("a"));
    await kept.store.noteThreadPage("host-1", "code", "here", page("b"));
    await kept.store.forgetThreadsNotListed("host-1", new Set(["code:here"]));
    expect(await kept.store.threadPage("host-1", "code", "gone")).toBeUndefined();
    expect(await kept.store.threadPage("host-1", "code", "here")).toBeDefined();
  });

  it("is not shown for a computer paired again under another key", async () => {
    const kept = phone();
    await kept.store.noteThreadPage("host-1", "code", "t", page("a"));
    const index = kept.files.get("index") ?? null;
    expect(parseKeptPagesIndex(index, [studio])).toHaveLength(1);
    expect(parseKeptPagesIndex(index, [{ ...studio, hostKeyFingerprint: "key-2" }])).toEqual([]);
    expect(parseKeptPagesIndex(index, [{ ...studio, keyId: "device-2" }])).toEqual([]);
    expect(parseKeptPagesIndex(index, [])).toEqual([]);
    kept.store.setPairings([]);
    await kept.store.noteUntraced("host-1", { status: "unavailable" });
    expect(await kept.store.threadPage("host-1", "code", "t")).toBeUndefined();
    expect(kept.slotFiles()).toEqual([]);
  });
});
