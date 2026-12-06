import { afterEach, describe, expect, it, vi } from "vitest";
import { keepNewThreadDraft, loadNewThreadDraftStore } from "./newThreadDrafts";
import {
  createNewTaskDrafts,
  discardNewThreadDraft,
  newThreadDraftScope,
} from "./useNewTaskPrompt";

const kept = vi.hoisted(() => ({ drafts: [] as Array<{ readonly text: string }> }));

vi.mock("./composerStashStore", () => ({
  createComposerStashStore: () => ({
    keep: async (source: unknown, draft: { readonly text: string }) => {
      kept.drafts.push(draft);
      return { id: "kept", source, savedAt: 0, draft };
    },
  }),
}));

afterEach(() => {
  kept.drafts.length = 0;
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
});
