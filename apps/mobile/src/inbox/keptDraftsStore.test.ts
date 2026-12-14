import type { MobileUntracedThreadsRead } from "@octant/client-runtime";
import { describe, expect, it } from "vitest";
import { restoreKeptDrafts } from "./keptDrafts";
import { createKeptDraftsStore } from "./keptDraftsStore";
import { createThreadDrafts } from "./threadDrafts";

const NOW = 1_800_000_000_000;
const studio = { hostId: "host-1", hostKeyFingerprint: "key-1", keyId: "device-1" };
const thread = (id: string) => `${studio.hostKeyFingerprint}:${studio.hostId}:work:${id}`;

/** The phone's sealed file, kept in memory: what was written last is what a restart reads. */
function phoneFile(initial: string | null = null) {
  let text = initial;
  return {
    sealed: {
      load: async () => text,
      keep: async (next: string | undefined) => {
        text = next ?? null;
      },
    },
    text: () => text,
  };
}

/** What a restart would bring back from the file. */
const keptWords = (text: string | null, pairing = studio) =>
  restoreKeptDrafts(text, [pairing], NOW).map((entry) => `${entry.thread} ${entry.text}`);

async function started(options: {
  readonly file: ReturnType<typeof phoneFile>;
  readonly untraced?: (hostId: string) => Promise<MobileUntracedThreadsRead>;
}) {
  const drafts = createThreadDrafts(() => NOW);
  const store = createKeptDraftsStore({
    sealed: options.file.sealed,
    drafts,
    now: () => NOW,
    writeDelayMs: 60_000,
    ...(options.untraced === undefined ? {} : { untraced: options.untraced }),
  });
  store.setPairings([studio]);
  await store.restored;
  return { drafts, store };
}

describe("the phone's kept drafts", () => {
  it("writes no new draft for a computer whose Leave no trace list this run could not read, and keeps the ones already kept", async () => {
    const earlier = phoneFile();
    const first = await started({ file: earlier });
    first.drafts.keep(thread("kept"), "kept before");
    await first.store.flush();

    // After a restart the computer cannot be asked.
    const file = phoneFile(earlier.text());
    const { drafts, store } = await started({
      file,
      untraced: async () => ({ status: "unavailable" }),
    });
    drafts.keep(thread("secret-plan"), "words of a thread that may leave no trace");
    drafts.keep(thread("kept"), "kept before, and more");
    await store.flush();
    expect(keptWords(file.text())).toEqual([`${thread("kept")} kept before, and more`]);
    expect(drafts.read(thread("secret-plan"))).toBe("words of a thread that may leave no trace");
  });

  it("keeps the newest words when an earlier write is still waiting on the Leave no trace list", async () => {
    const file = phoneFile();
    const answers: Array<(read: MobileUntracedThreadsRead) => void> = [];
    const { drafts, store } = await started({
      file,
      untraced: () =>
        new Promise<MobileUntracedThreadsRead>((resolve) => {
          answers.push(resolve);
        }),
    });
    drafts.keep(thread("a"), "older words");
    const older = store.flush();
    drafts.keep(thread("a"), "newer words");
    const newer = store.flush();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    // The second ask is answered first.
    answers[1]?.({ status: "read", threads: new Set() });
    await newer;
    answers[0]?.({ status: "read", threads: new Set() });
    await older;
    expect(keptWords(file.text())).toEqual([`${thread("a")} newer words`]);
  });

  it("drops the drafts of a computer paired again under the same key but a new device key", async () => {
    const file = phoneFile();
    const { drafts, store } = await started({ file });
    drafts.keep(thread("a"), "written under the old pairing");
    const again = { ...studio, keyId: "device-2" };
    store.setPairings([again]);
    await store.flush();
    expect(drafts.read(thread("a"))).toBe("");
    expect(keptWords(file.text(), again)).toEqual([]);
  });
});
