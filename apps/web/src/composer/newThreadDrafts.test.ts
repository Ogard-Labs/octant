import {
  composerTextWasTyped,
  forgetTypedComposerText,
  noteTypedComposerText,
} from "@octant/client-runtime/typed-composer-text";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepNewThreadDraft, loadNewThreadDraftStore } from "./newThreadDrafts";
import {
  createNewTaskDrafts,
  discardNewThreadDraft,
  newThreadDraftScope,
} from "./useNewTaskPrompt";

const kept = vi.hoisted(() => ({
  drafts: [] as Array<{ readonly text: string; readonly typed?: true }>,
  discarded: [] as string[],
  tracked: [] as Array<{ readonly text: string; readonly typed?: true }>,
  pending: undefined as
    | {
        readonly resolve: (entry: {
          readonly id: string;
          readonly source: unknown;
          readonly savedAt: number;
          readonly draft: { readonly text: string; readonly typed?: true };
        }) => void;
      }
    | undefined,
  holdNextKeep: false,
  respectStillCurrent: false,
}));

vi.mock("./composerStashStore", () => ({
  createComposerStashStore: () => ({
    keep: async (
      source: unknown,
      draft: { readonly text: string },
      stillCurrent?: () => boolean,
    ) => {
      if (kept.holdNextKeep) {
        kept.holdNextKeep = false;
        return new Promise((resolve) => {
          kept.pending = {
            resolve: (entry) => {
              if (kept.respectStillCurrent && stillCurrent !== undefined && !stillCurrent()) {
                resolve(undefined);
                return;
              }
              kept.drafts.push(entry.draft);
              resolve(entry);
            },
          };
        });
      }
      if (kept.respectStillCurrent && stillCurrent !== undefined && !stillCurrent()) {
        return undefined;
      }
      kept.drafts.push(draft);
      return { id: "kept", source, savedAt: 0, draft };
    },
    discard: async (id: string) => {
      kept.discarded.push(id);
    },
    track: async (_location: unknown, draft: { readonly text: string }) => {
      kept.tracked.push(draft);
      return undefined;
    },
  }),
}));

afterEach(() => {
  forgetTypedComposerText();
  kept.drafts.length = 0;
  kept.discarded.length = 0;
  kept.tracked.length = 0;
  kept.pending = undefined;
  kept.holdNextKeep = false;
  kept.respectStillCurrent = false;
  vi.unstubAllGlobals();
});

describe("keeping New thread's draft", () => {
  it("starts the next draft in the press's own turn once the store has loaded, so a key typed straight after lands there", async () => {
    vi.stubGlobal("indexedDB", {});
    // The window's draft composer loads the store when it mounts.
    await loadNewThreadDraftStore();
    const drafts = createNewTaskDrafts("window");
    const scope = newThreadDraftScope("code");
    drafts.write(scope, "Fix the parser");

    const keeping = keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear: () => discardNewThreadDraft(drafts, "code"),
    });
    // A key is a task of its own, so anything awaited before this point would
    // let one land in the draft being kept, and leave the next one without it.
    expect(drafts.read(scope)).toBe("");
    drafts.write(scope, "T");

    await expect(keeping).resolves.toMatchObject({ status: "kept" });
    expect(kept.drafts.map(({ text }) => text)).toEqual(["Fix the parser"]);
    expect(drafts.read(scope)).toBe("T");
  });

  it("preserves edits typed while a deferred keep is pending and skips clearing the composer", async () => {
    vi.stubGlobal("indexedDB", {});
    await loadNewThreadDraftStore();
    const drafts = createNewTaskDrafts("window");
    const scope = newThreadDraftScope("code");
    drafts.write(scope, "Fix the parser");
    const clear = vi.fn(() => discardNewThreadDraft(drafts, "code"));
    kept.holdNextKeep = true;

    const keeping = keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear,
      deferClear: true,
    });
    expect(clear).not.toHaveBeenCalled();

    // The person keeps typing while the keep transaction is still settling.
    drafts.write(scope, "Fix the parser and tests");
    kept.pending?.resolve({
      id: "stale-keep",
      source: { host: "local", mode: "code", projectId: null, composerId: scope, threadId: null },
      savedAt: 0,
      draft: { text: "Fix the parser" },
    });

    await expect(keeping).resolves.toMatchObject({ status: "changed", retracked: true });
    expect(clear).not.toHaveBeenCalled();
    expect(drafts.read(scope)).toBe("Fix the parser and tests");
    expect(kept.discarded).toEqual(["stale-keep"]);
    expect(kept.tracked.map(({ text }) => text)).toEqual(["Fix the parser and tests"]);
  });

  it("aborts a deferred keep cleanly when the store detects the draft changed before writing", async () => {
    vi.stubGlobal("indexedDB", {});
    await loadNewThreadDraftStore();
    const drafts = createNewTaskDrafts("window");
    const scope = newThreadDraftScope("code");
    drafts.write(scope, "Fix the parser");
    const clear = vi.fn(() => discardNewThreadDraft(drafts, "code"));
    kept.holdNextKeep = true;
    kept.respectStillCurrent = true;

    const keeping = keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear,
      deferClear: true,
    });

    drafts.write(scope, "Fix the parser and tests");
    kept.pending?.resolve({
      id: "never-written",
      source: { host: "local", mode: "code", projectId: null, composerId: scope, threadId: null },
      savedAt: 0,
      draft: { text: "Fix the parser" },
    });

    await expect(keeping).resolves.toEqual({ status: "changed", retracked: false });
    expect(clear).not.toHaveBeenCalled();
    expect(drafts.read(scope)).toBe("Fix the parser and tests");
    expect(kept.drafts).toEqual([]);
    expect(kept.discarded).toEqual([]);
  });

  it("preserves typed provenance when automatically keeping a draft and drops it for untyped text", async () => {
    vi.stubGlobal("indexedDB", {});
    await loadNewThreadDraftStore();
    const drafts = createNewTaskDrafts("window");
    const scope = newThreadDraftScope("code");
    drafts.write(scope, "I prefer tabs");
    noteTypedComposerText(`new-task:${scope}`, "I prefer tabs");

    await keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear: () => discardNewThreadDraft(drafts, "code"),
      deferClear: true,
    });
    expect(kept.drafts).toEqual([expect.objectContaining({ text: "I prefer tabs", typed: true })]);
    expect(composerTextWasTyped(`new-task:${scope}`, "I prefer tabs")).toBe(false);

    // A draft seeded by a button carries no typed claim when kept.
    drafts.write(scope, "Seeded by a button");
    await keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear: () => discardNewThreadDraft(drafts, "code"),
      deferClear: true,
    });
    expect(kept.drafts[1]?.typed).toBeUndefined();
  });
});
