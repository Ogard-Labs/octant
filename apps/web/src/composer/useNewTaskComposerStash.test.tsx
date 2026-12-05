import {
  composerTextReplaced,
  composerTextWasTyped,
  forgetTypedComposerText,
  noteTypedComposerText,
} from "@octant/client-runtime/typed-composer-text";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createRef, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadMentionChip } from "../chat/ThreadMentionPicker";
import type { ComposerStashDraft, ComposerStashLocation } from "./composerStashDraft";
import type { ComposerDraftRecovery, SavedComposerDraft } from "./composerStashStore";
import { useComposerStash } from "./useComposerStash";
import { useNewTaskComposerStash } from "./useNewTaskComposerStash";
import { NewTaskDraftScopeContext, useNewTaskTypedScope } from "./useNewTaskPrompt";

const saved = vi.hoisted(() => ({
  draft: undefined as unknown,
  recovery: undefined as unknown,
  revised: undefined as unknown,
}));
vi.mock("./composerStashStore", () => ({
  createComposerStashStore: () => ({
    readRecovery: async () => saved.recovery,
    stash: async (move: { location: unknown; beforeText: string }, draft: unknown) => {
      saved.draft = draft;
      return { ...move, draft: { text: "", caret: 0, files: [], context: [] }, revision: "1" };
    },
    restore: async (_id: string, move: object, draft: unknown) => ({
      ...move,
      draft,
      revision: "2",
    }),
    revise: async (_previous: unknown, draft: unknown) => {
      saved.revised = draft;
      return undefined;
    },
  }),
}));

beforeEach(() => {
  vi.stubGlobal("indexedDB", {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetTypedComposerText();
  saved.recovery = undefined;
  saved.revised = undefined;
});

describe("a new-task composer's stash", () => {
  function composer(text: string) {
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <NewTaskDraftScopeContext.Provider value="scope-1">
        {children}
      </NewTaskDraftScopeContext.Provider>
    );
    return renderHook(
      () => {
        const [prompt, setPrompt] = useState(text);
        const scope = useNewTaskTypedScope();
        const binding = useNewTaskComposerStash({
          mode: "chat",
          host: undefined,
          projectId: undefined,
          prompt,
          textarea: createRef(),
          setPrompt: (next) => {
            // What the composer's input does when its value is replaced.
            composerTextReplaced(scope, next);
            setPrompt(next);
          },
          busy: false,
        });
        return { prompt, scope, binding, stash: useComposerStash(binding) };
      },
      { wrapper },
    ).result;
  }

  async function stashAndRestore(result: ReturnType<typeof composer>) {
    await act(async () => result.current.stash.move());
    expect(result.current.prompt).toBe("");
    expect(composerTextWasTyped(result.current.scope, "I prefer tabs")).toBe(false);
    const entry: SavedComposerDraft = {
      id: "saved-1",
      source: result.current.binding.target.location,
      savedAt: 1,
      draft: saved.draft as ComposerStashDraft,
    };
    await act(async () => result.current.stash.move(entry));
    expect(result.current.prompt).toBe("I prefer tabs");
  }

  it("keeps the claim of a draft the person typed through a stash and a restore", async () => {
    const result = composer("I prefer tabs");
    noteTypedComposerText(result.current.scope, "I prefer tabs");
    await stashAndRestore(result);
    expect(composerTextWasTyped(result.current.scope, result.current.prompt)).toBe(true);
  });

  it("gives a draft a button wrote no claim when it is restored", async () => {
    const result = composer("I prefer tabs");
    await stashAndRestore(result);
    expect(composerTextWasTyped(result.current.scope, result.current.prompt)).toBe(false);
  });
});

describe("New thread's draft after its composer mounts again", () => {
  it("keeps following a draft that names a thread after the window moves it to another Project", async () => {
    const location = (projectId: string): ComposerStashLocation => ({
      host: "local",
      mode: "work",
      projectId,
      composerId: "work:new-thread",
      threadId: null,
      windowId: "window-1",
    });
    const draft: ComposerStashDraft = {
      text: "Pick up where this left off",
      caret: 27,
      files: [],
      context: [
        {
          kind: "thread",
          value: {
            threadId: "thread-1" as ThreadMentionChip["threadId"],
            title: "Parser",
            mode: "work",
            placementLabel: "Planning",
          },
        },
      ],
    };
    const recovery: ComposerDraftRecovery = {
      location: location("project-a"),
      revision: "1",
      updatedAt: 1,
      beforeText: "",
      draft,
    };
    saved.recovery = recovery;
    // The draft and its record are the window's: the composer that mounts in
    // the next Project holds exactly what the record does.
    const { result, rerender } = renderHook(
      ({ current }: { readonly current: ComposerStashDraft }) =>
        useComposerStash({
          target: {
            location: location("project-b"),
            attachmentLimit: 10,
            attachmentByteLimit: 1_000_000,
            readsImages: true,
            context: ["thread"],
          },
          draft: current,
          prepare: () => ({ kind: "ready", apply: () => undefined }),
        }),
      { initialProps: { current: draft } },
    );
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.notice).toBeUndefined();

    // What the person types next is kept on this client, as before the move.
    rerender({ current: { ...draft, text: `${draft.text}, then ship it` } });
    await waitFor(() =>
      expect(saved.revised).toMatchObject({ text: `${draft.text}, then ship it` }),
    );
  });
});
