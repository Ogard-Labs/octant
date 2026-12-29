import {
  composerTextReplaced,
  composerTextWasTyped,
  forgetTypedComposerText,
  noteTypedComposerText,
} from "@octant/client-runtime/typed-composer-text";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createRef, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadMentionChip } from "../folderless/ThreadMentionPicker";
import type { ComposerStashDraft, ComposerStashLocation } from "./composerStashDraft";
import type { ComposerDraftRecovery, SavedComposerDraft } from "./composerStashStore";
import { useComposerStash } from "./useComposerStash";
import { useNewTaskComposerStash } from "./useNewTaskComposerStash";
import { NewThreadDraftContext } from "./newThreadDrafts";
import {
  NewTaskDraftScopeContext,
  newThreadDraftScope,
  useNewTaskTypedScope,
} from "./useNewTaskPrompt";

const saved = vi.hoisted(() => ({
  draft: undefined as unknown,
  recovery: undefined as unknown,
  revised: undefined as unknown,
  revisedLocation: undefined as ComposerStashLocation | undefined,
  revision: 1,
  // The first write of a New thread draft's record, answered when a test says so.
  tracking: [] as Array<{ readonly draft: unknown; readonly answer: (record: unknown) => void }>,
}));
const storeLoads = vi.hoisted(() => ({ count: 0 }));
vi.mock("./newThreadDrafts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./newThreadDrafts")>();
  return {
    ...actual,
    loadNewThreadDraftStore: () => {
      storeLoads.count += 1;
      return actual.loadNewThreadDraftStore();
    },
  };
});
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
    revise: async (
      previous: ComposerDraftRecovery,
      draft: ComposerStashDraft,
      beforeText: string,
      location = previous.location,
    ) => {
      saved.revised = draft;
      saved.revisedLocation = location;
      saved.revision += 1;
      return {
        ...previous,
        location,
        revision: String(saved.revision),
        beforeText,
        draft,
      } satisfies ComposerDraftRecovery;
    },
    track: (_location: unknown, draft: unknown) =>
      new Promise((answer) => {
        saved.tracking.push({ draft, answer });
      }),
  }),
}));

beforeEach(() => {
  vi.stubGlobal("indexedDB", {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetTypedComposerText();
  saved.draft = undefined;
  saved.recovery = undefined;
  saved.revised = undefined;
  saved.revisedLocation = undefined;
  saved.revision = 1;
  saved.tracking.length = 0;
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

  it("keeps a large picture in the composer until its resized file can be restored", async () => {
    const { result, rerender } = renderHook(
      (file: File) => {
        const binding = useNewTaskComposerStash({
          mode: "work",
          host: undefined,
          projectId: undefined,
          prompt: "Review the screenshot",
          textarea: createRef(),
          setPrompt: vi.fn(),
          busy: false,
          files: {
            current: [file],
            change: vi.fn(),
            attachmentByteLimit: 8,
            attachmentLimit: 2,
            readsImages: true,
          },
        });
        return useComposerStash(binding);
      },
      { initialProps: new File(["large image"], "test.png", { type: "image/png" }) },
    );
    await act(async () => result.current.move());
    expect(saved.draft).toBeUndefined();
    const scaled = new File(["image"], "test.png", { type: "image/png" });
    rerender(scaled);
    await act(async () => result.current.move());
    expect(saved.draft).toMatchObject({ files: [scaled] });
  });

  it("keeps the claim of a draft the person typed through a stash and a restore", async () => {
    const result = composer("I prefer tabs");
    noteTypedComposerText(result.current.scope, "I prefer tabs");
    await stashAndRestore(result);
    expect(composerTextWasTyped(result.current.scope, result.current.prompt)).toBe(true);
  });

  it("says a draft was saved for a moment, not over the next message", async () => {
    vi.useFakeTimers();
    try {
      const result = composer("I prefer tabs");
      await act(async () => vi.advanceTimersByTimeAsync(0));
      await act(async () => result.current.stash.move());
      expect(result.current.stash.notice?.text).toBe("Draft saved");
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(result.current.stash.notice).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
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
      composerId: "thread.folder:new-thread",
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

  it("rebinds recovery to the new Project so Save draft succeeds after moving a draft that names a thread", async () => {
    const location = (projectId: string): ComposerStashLocation => ({
      host: "local",
      mode: "work",
      projectId,
      composerId: "thread.folder:new-thread",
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
    saved.recovery = {
      location: location("project-a"),
      revision: "1",
      updatedAt: 1,
      beforeText: "",
      draft,
    } satisfies ComposerDraftRecovery;

    const { result } = renderHook(() =>
      useComposerStash({
        target: {
          location: location("project-b"),
          attachmentLimit: 10,
          attachmentByteLimit: 1_000_000,
          readsImages: true,
          context: ["thread"],
        },
        draft,
        newThreadDraft: { onDiscard: () => undefined },
        prepare: () => ({ kind: "ready", apply: () => undefined }),
      }),
    );
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(saved.revisedLocation?.projectId).toBe("project-b");

    await act(async () => result.current.move());
    expect(result.current.notice).toMatchObject({ tone: "success" });
    expect(saved.draft).toMatchObject({ text: "Pick up where this left off" });
  });
});

describe("New thread's draft from its first words", () => {
  it("keeps the words typed while its record is first written", async () => {
    const location: ComposerStashLocation = {
      host: "local",
      mode: "chat",
      projectId: null,
      composerId: "thread.text:new-thread",
      threadId: null,
      windowId: "window-1",
    };
    const typed = (text: string): ComposerStashDraft => ({
      text,
      caret: text.length,
      files: [],
      context: [],
    });
    const { result, rerender } = renderHook(
      ({ current }: { readonly current: ComposerStashDraft }) =>
        useComposerStash({
          target: {
            location,
            attachmentLimit: 0,
            attachmentByteLimit: 0,
            readsImages: false,
            context: [],
          },
          draft: current,
          newThreadDraft: { onDiscard: () => undefined },
          prepare: () => ({ kind: "ready", apply: () => undefined }),
        }),
      { initialProps: { current: typed("") } },
    );
    await waitFor(() => expect(result.current.busy).toBe(false));

    rerender({ current: typed("P") });
    await waitFor(() => expect(saved.tracking).toHaveLength(1));
    // The next key lands before the host has written the first one's record.
    rerender({ current: typed("Pl") });
    await act(async () => {
      saved.tracking[0]?.answer({
        location,
        revision: "1",
        updatedAt: 1,
        beforeText: "",
        draft: typed("P"),
      } satisfies ComposerDraftRecovery);
    });

    await waitFor(() => expect(saved.revised).toMatchObject({ text: "Pl" }));
    expect(saved.tracking).toHaveLength(1);
  });

  it("clears the record when the draft is emptied while its first write is in flight", async () => {
    const location: ComposerStashLocation = {
      host: "local",
      mode: "chat",
      projectId: null,
      composerId: "thread.text:new-thread",
      threadId: null,
      windowId: "window-1",
    };
    const typed = (text: string): ComposerStashDraft => ({
      text,
      caret: text.length,
      files: [],
      context: [],
    });
    const { result, rerender } = renderHook(
      ({ current }: { readonly current: ComposerStashDraft }) =>
        useComposerStash({
          target: {
            location,
            attachmentLimit: 0,
            attachmentByteLimit: 0,
            readsImages: false,
            context: [],
          },
          draft: current,
          newThreadDraft: { onDiscard: () => undefined },
          prepare: () => ({ kind: "ready", apply: () => undefined }),
        }),
      { initialProps: { current: typed("") } },
    );
    await waitFor(() => expect(result.current.busy).toBe(false));

    rerender({ current: typed("P") });
    await waitFor(() => expect(saved.tracking).toHaveLength(1));
    // Backspace empties the composer before the first write settles.
    rerender({ current: typed("") });
    await act(async () => {
      saved.tracking[0]?.answer({
        location,
        revision: "1",
        updatedAt: 1,
        beforeText: "",
        draft: typed("P"),
      } satisfies ComposerDraftRecovery);
    });

    await waitFor(() => expect(saved.revised).toMatchObject({ text: "" }));
  });

  it("keeps a single paste made after the open draft was cleared", async () => {
    const location: ComposerStashLocation = {
      host: "local",
      mode: "chat",
      projectId: null,
      composerId: "thread.text:new-thread",
      threadId: null,
      windowId: "window-1",
    };
    const typed = (text: string): ComposerStashDraft => ({
      text,
      caret: text.length,
      files: [],
      context: [],
    });
    const { result, rerender } = renderHook(
      ({ current }: { readonly current: ComposerStashDraft }) =>
        useComposerStash({
          target: {
            location,
            attachmentLimit: 0,
            attachmentByteLimit: 0,
            readsImages: false,
            context: [],
          },
          draft: current,
          newThreadDraft: { onDiscard: () => undefined },
          prepare: () => ({ kind: "ready", apply: () => undefined }),
        }),
      { initialProps: { current: typed("") } },
    );
    await waitFor(() => expect(result.current.busy).toBe(false));

    rerender({ current: typed("P") });
    await waitFor(() => expect(saved.tracking).toHaveLength(1));
    await act(async () => {
      saved.tracking[0]?.answer({
        location,
        revision: "1",
        updatedAt: 1,
        beforeText: "",
        draft: typed("P"),
      } satisfies ComposerDraftRecovery);
    });

    // Clearing leaves the record empty with the cleared text in beforeText.
    rerender({ current: typed("") });
    await waitFor(() => expect(saved.revised).toMatchObject({ text: "" }));

    // A single paste after clearing must still be kept on this client.
    rerender({ current: typed("Fix the login bug") });
    await waitFor(() => expect(saved.revised).toMatchObject({ text: "Fix the login bug" }));
  });
});

describe("the window's draft composer", () => {
  function mount(scope: string) {
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <NewThreadDraftContext.Provider value={{ onDiscard: () => undefined }}>
        <NewTaskDraftScopeContext.Provider value={scope}>
          {children}
        </NewTaskDraftScopeContext.Provider>
      </NewThreadDraftContext.Provider>
    );
    renderHook(
      () =>
        useNewTaskComposerStash({
          mode: "code",
          host: undefined,
          projectId: undefined,
          prompt: "",
          textarea: createRef(),
          setPrompt: () => undefined,
          busy: false,
        }),
      { wrapper },
    );
  }

  it("loads the draft store as it mounts, so keeping its draft clears it in the press's own turn", async () => {
    storeLoads.count = 0;
    mount(newThreadDraftScope("code"));
    await waitFor(() => expect(storeLoads.count).toBe(1));
  });

  it("leaves the draft store unloaded for a composer that is not New thread's own draft", async () => {
    storeLoads.count = 0;
    mount("project-page");
    await act(async () => undefined);
    expect(storeLoads.count).toBe(0);
  });
});

describe("a restored draft's caret", () => {
  it("goes back where the draft had it when nothing was typed before the next frame", async () => {
    // A browser runs the placement at its next paint; holding the frames lets
    // the test run them after the restore has written the text.
    const frames: FrameRequestCallback[] = [];
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    try {
      const input = document.createElement("textarea");
      input.value = "I prefer tabs";
      input.setSelectionRange(3, 3);
      const wrapper = ({ children }: { readonly children: ReactNode }) => (
        <NewTaskDraftScopeContext.Provider value="scope-1">
          {children}
        </NewTaskDraftScopeContext.Provider>
      );
      const { result } = renderHook(
        () => {
          const [prompt, setPrompt] = useState("I prefer tabs");
          const binding = useNewTaskComposerStash({
            mode: "chat",
            host: undefined,
            projectId: undefined,
            prompt,
            textarea: { current: input },
            setPrompt: (next) => {
              input.value = next;
              setPrompt(next);
            },
            busy: false,
          });
          return { prompt, binding, stash: useComposerStash(binding) };
        },
        { wrapper },
      );
      await act(async () => result.current.stash.move());
      expect(result.current.prompt).toBe("");
      const entry: SavedComposerDraft = {
        id: "saved-1",
        source: result.current.binding.target.location,
        savedAt: 1,
        draft: saved.draft as ComposerStashDraft,
      };
      await act(async () => result.current.stash.move(entry));
      expect(input.value).toBe("I prefer tabs");
      input.setSelectionRange(input.value.length, input.value.length);

      for (const callback of frames.splice(0)) callback(0);

      expect(input.selectionStart).toBe(3);
    } finally {
      frame.mockRestore();
    }
  });
});
