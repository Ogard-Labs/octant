import { act, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OctantHostBridge } from "../shell/hostBridge";
import type * as Guard from "./filesCloseGuard";
import type * as Hook from "./useDesktopFilesClose";

type FilesCloseRequest = { requestId: number; kind: "check" | "check-frontend" | "release" };

let guard: typeof Guard;
let useDesktopFilesClose: typeof Hook.useDesktopFilesClose;

// The registry is module state the hook reaches through its own import; a
// single reset keeps the test and the hook on one copy.
beforeEach(async () => {
  vi.resetModules();
  guard = await import("./filesCloseGuard");
  ({ useDesktopFilesClose } = await import("./useDesktopFilesClose"));
  document.body.inert = false;
});

function bridge() {
  let listener: ((request: FilesCloseRequest) => void) | undefined;
  const replies: Array<{ requestId: number; answer: string }> = [];
  const host = {
    subscribeFilesCloseRequest: (receive: (request: FilesCloseRequest) => void) => {
      listener = receive;
      return () => {
        listener = undefined;
      };
    },
    replyFilesClose: vi.fn(
      async (
        requestId: number,
        answer: "checking" | "prompting" | "allow" | "allow-with-drafts" | "cancel",
      ) => {
        replies.push({ requestId, answer });
        return true;
      },
    ),
  };
  return {
    host: host as unknown as OctantHostBridge,
    send: (request: FilesCloseRequest) => listener?.(request),
    replies,
  };
}

function dirtyFile() {
  const state = { dirty: true };
  guard.registerFilesCloseEntry({
    scope: guard.filesCloseScope(undefined, "thread"),
    key: "octant-code://checkout/file",
    name: "notes.md",
    isDirty: () => state.dirty,
    save: async () => {
      state.dirty = false;
      return true;
    },
    discard: () => {
      state.dirty = false;
    },
  });
}

async function prompt(): Promise<Guard.FilesClosePrompt> {
  await waitFor(() => expect(guard.filesClosePromptSnapshot()).toBeDefined());
  return guard.filesClosePromptSnapshot() as Guard.FilesClosePrompt;
}

const lineDraft = {
  id: "comment",
  headSha: "a".repeat(40),
  path: "src/refresh.ts",
  side: "RIGHT" as const,
  line: 12,
  excerpt: "const next = 1;",
  body: "Keep the old name.",
};

describe.each(["bundled", "preview"])("changing the %s frontend", (profile) => {
  function checkFrontend() {
    const { host, send, replies } = bridge();
    const api = profile === "preview" ? { ...host, worktreeFrontendReady: vi.fn() } : host;
    renderHook(() => useDesktopFilesClose(api));
    let id = 0;
    return async (answer: "allow" | "allow-with-drafts") => {
      const requestId = ++id;
      act(() => send({ requestId, kind: "check-frontend" }));
      await waitFor(() => expect(replies).toContainEqual({ requestId, answer }));
      act(() => send({ requestId, kind: "release" }));
    };
  }

  it.each(["owner/repo", "gitlab:gitlab.example/team/repo"])(
    "protects comments on %s after leaving the review, including an earlier head",
    async (repo) => {
      const { pullRequestLineDraftsKey, usePullRequestLineDrafts } =
        await import("./pullRequestLineDrafts");
      const key = pullRequestLineDraftsKey(repo, 12);
      const check = checkFrontend();
      try {
        const review = renderHook(() => usePullRequestLineDrafts(key));
        act(() => review.result.current.add(lineDraft));
        review.unmount();
        await check("allow-with-drafts");
        const reopened = renderHook(() => usePullRequestLineDrafts(key));
        expect(reopened.result.current.drafts).toEqual([lineDraft]);
        act(() => reopened.result.current.removeSent([lineDraft.id]));
        await check("allow");
      } finally {
        sessionStorage.removeItem(key);
      }
    },
  );

  it("uses the live review when session storage is blocked", async () => {
    const { pullRequestLineDraftsKey, usePullRequestLineDrafts } =
      await import("./pullRequestLineDrafts");
    vi.stubGlobal("sessionStorage", undefined);
    try {
      const check = checkFrontend();
      const review = renderHook(() =>
        usePullRequestLineDrafts(pullRequestLineDraftsKey("owner/repo", 7)),
      );
      act(() => review.result.current.add(lineDraft));
      await check("allow-with-drafts");
      act(() => review.result.current.remove(lineDraft.id));
      await check("allow");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("protects notes not saved yet where closing takes the storage they are in", async () => {
    const { NOTE_DRAFTS_STORAGE } = await import("../todos/noteDraftStorage");
    const key = `${NOTE_DRAFTS_STORAGE}list:note`;
    const check = checkFrontend();
    try {
      localStorage.setItem(key, "{}");
      await check(profile === "preview" ? "allow-with-drafts" : "allow");
    } finally {
      localStorage.removeItem(key);
    }
  });

  it("ignores unrelated storage, malformed reviews and empty draft lists", async () => {
    const { pullRequestLineDraftsKey } = await import("./pullRequestLineDrafts");
    const empty = pullRequestLineDraftsKey("owner/repo", 7);
    const invalid = pullRequestLineDraftsKey("owner/repo", 9);
    const unrelated = "example.unrelated";
    const check = checkFrontend();
    try {
      sessionStorage.setItem(empty, "[]");
      sessionStorage.setItem(invalid, "{");
      sessionStorage.setItem(unrelated, JSON.stringify([lineDraft]));
      await check("allow");
    } finally {
      for (const key of [empty, invalid, unrelated]) sessionStorage.removeItem(key);
    }
  });

  it.each(["selection", "answer", "comment", "file"])(
    "protects a questionnaire %s in an inactive scope and ignores empty forms",
    async (field) => {
      const { QuestionnaireDraftsProvider, useQuestionnaireDraft } =
        await import("../transcript/questionnaireDrafts");
      const check = checkFrontend();
      const form = {
        questions: [
          {
            id: "format",
            prompt: "Which format?",
            selection: "single" as const,
            options: [
              { id: "md", label: "Markdown" },
              { id: "pdf", label: "PDF" },
            ],
          },
        ],
      };
      const entry = renderHook(
        (scope: string) => useQuestionnaireDraft({ scope, requestId: "request" }, "Format", form),
        {
          initialProps: "chat:first",
          wrapper: ({ children }: { children: ReactNode }) => (
            <QuestionnaireDraftsProvider serverUrl="local" windowId="test">
              {children}
            </QuestionnaireDraftsProvider>
          ),
        },
      );
      const initial = entry.result.current;
      act(() =>
        initial.setDraft((draft) => ({
          ...draft,
          answers: [
            {
              questionId: "format",
              selectedOptionIds: field === "selection" ? ["md"] : [],
              ...(field === "answer" ? { customAnswer: "Plain text" } : {}),
            },
          ],
          comment: field === "comment" ? "Keep the original." : "",
          files:
            field === "file"
              ? [
                  {
                    id: "file",
                    questionId: "format",
                    file: new File(["x"], "note.txt"),
                    name: "note.txt",
                  },
                ]
              : [],
        })),
      );
      entry.rerender("chat:second");
      await check("allow-with-drafts");
      entry.rerender("chat:first");
      act(() =>
        entry.result.current.setDraft(() => ({
          answers: initial.answers,
          files: [],
          comment: "  ",
        })),
      );
      await check("allow");
    },
  );
});

describe("useDesktopFilesClose", () => {
  it("protects a local-only composer without a stash and ignores a fixed read-only prompt", async () => {
    const { host, send, replies } = bridge();
    const { ComposerInput } = await import("../composer/ComposerInput");
    const editor = render(<ComposerInput value="Unsent note" onChange={vi.fn()} />);
    renderHook(() => useDesktopFilesClose(host));
    act(() => send({ requestId: 1, kind: "check-frontend" }));
    await waitFor(() =>
      expect(replies).toContainEqual({ requestId: 1, answer: "allow-with-drafts" }),
    );
    act(() => send({ requestId: 1, kind: "release" }));
    editor.rerender(<ComposerInput readOnly value="Fixed text" onChange={vi.fn()} />);
    act(() => send({ requestId: 2, kind: "check-frontend" }));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 2, answer: "allow" }));
  });

  it("reports work recovered into a private composer while the storage check settles", async () => {
    const { host, send, replies } = bridge();
    const { createNewTaskDrafts } = await import("../composer/useNewTaskPrompt");
    const drafts = createNewTaskDrafts();
    const store = await import("../composer/composerStashStore");
    vi.spyOn(store, "hasStoredComposerDrafts").mockImplementation(async () => {
      drafts.write("restored", "Unsent");
      return false;
    });
    const preview = { ...host, worktreeFrontendReady: vi.fn() };
    renderHook(() => useDesktopFilesClose(preview, undefined, drafts));
    act(() => send({ requestId: 1, kind: "check-frontend" }));
    await waitFor(() =>
      expect(replies).toContainEqual({ requestId: 1, answer: "allow-with-drafts" }),
    );
  });

  it("refuses a move that begins during a preview's private storage check", async () => {
    const { host, send, replies } = bridge();
    const store = await import("../composer/composerStashStore");
    const hold = { current: false };
    vi.spyOn(store, "hasStoredComposerDrafts").mockImplementation(async () => {
      hold.current = true;
      return false;
    });
    const preview = { ...host, worktreeFrontendReady: vi.fn() };
    renderHook(() => useDesktopFilesClose(preview, hold));
    act(() => send({ requestId: 1, kind: "check-frontend" }));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 1, answer: "cancel" }));
    expect(document.body.inert).toBe(false);
  });

  it("includes an open follow-up with just a staged attachment, before any storage write", async () => {
    const { host, send, replies } = bridge();
    const { ComposerStashControls } = await import("../composer/ComposerStashControls");
    const binding = {
      target: {
        location: {
          mode: "code" as const,
          host: "local",
          projectId: null,
          threadId: "thread",
          composerId: "follow-up",
        },
        readsImages: true,
        context: [],
        attachmentLimit: 1,
        attachmentByteLimit: 256,
      },
      draft: { text: "", caret: 0, files: [new File(["draft"], "draft.png")], context: [] },
      prepare: vi.fn(),
    };
    const composer = render(
      <ComposerStashControls binding={binding} surface={{ current: null }} />,
    );
    renderHook(() => useDesktopFilesClose(host));
    act(() => send({ requestId: 1, kind: "check-frontend" }));
    await waitFor(() =>
      expect(replies).toContainEqual({ requestId: 1, answer: "allow-with-drafts" }),
    );
    act(() => send({ requestId: 1, kind: "release" }));
    composer.unmount();
    act(() => send({ requestId: 2, kind: "check-frontend" }));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 2, answer: "allow" }));
  });

  it("reports an unsent new-thread attachment only for frontend changes, after Files consent", async () => {
    const { host, send, replies } = bridge();
    const { createNewTaskDrafts } = await import("../composer/useNewTaskPrompt");
    const drafts = createNewTaskDrafts();
    const attachment = new File(["draft"], "draft.png");
    drafts.writeImages("inactive-pane", [attachment]);
    dirtyFile();
    renderHook(() => useDesktopFilesClose(host, undefined, drafts));
    act(() => send({ requestId: 1, kind: "check-frontend" }));
    const question = await prompt();
    expect(replies.map(({ answer }) => answer)).toEqual(["checking", "prompting"]);
    await act(async () => question.answer("save"));
    await waitFor(() =>
      expect(replies).toContainEqual({ requestId: 1, answer: "allow-with-drafts" }),
    );
    expect(document.body.inert).toBe(true);
    act(() => send({ requestId: 1, kind: "release" }));
    expect(document.body.inert).toBe(false);
    expect(drafts.readImages("inactive-pane")).toEqual([attachment]);
    act(() => send({ requestId: 2, kind: "check" }));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 2, answer: "allow" }));
    act(() => send({ requestId: 2, kind: "release" }));
    drafts.writeImages("inactive-pane", []);
    act(() => send({ requestId: 3, kind: "check-frontend" }));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 3, answer: "allow" }));
  });

  it("reports a follow-up draft after leaving its thread and forgets it after send", async () => {
    const { host, send, replies } = bridge();
    const { composerThreadDrafts } = await import("../composer/composerThreadDraftStore");
    const thread = "00000000-0000-4000-8000-000000000804";
    composerThreadDrafts.write("code", thread, {
      text: "unsent",
      caretIndex: 6,
      stagedDropped: false,
    });
    renderHook(() => useDesktopFilesClose(host));
    act(() => send({ requestId: 1, kind: "check-frontend" }));
    await waitFor(() =>
      expect(replies).toContainEqual({ requestId: 1, answer: "allow-with-drafts" }),
    );
    act(() => send({ requestId: 1, kind: "release" }));
    composerThreadDrafts.clear("code", thread);
    act(() => send({ requestId: 2, kind: "check-frontend" }));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 2, answer: "allow" }));
  });

  it("keeps the preview inert while checking private storage and ignores a late result on release", async () => {
    const { host, send, replies } = bridge();
    const store = await import("../composer/composerStashStore");
    let finish!: (value: boolean) => void;
    const saved = vi
      .spyOn(store, "hasStoredComposerDrafts")
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValue(true);
    const preview = { ...host, worktreeFrontendReady: vi.fn() };
    renderHook(() => useDesktopFilesClose(preview));
    act(() => send({ requestId: 1, kind: "check-frontend" }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(document.body.inert).toBe(true);
    act(() => send({ requestId: 1, kind: "release" }));
    expect(document.body.inert).toBe(false);
    await act(async () => finish(true));
    expect(replies).toEqual([{ requestId: 1, answer: "checking" }]);
    act(() => send({ requestId: 2, kind: "check-frontend" }));
    await waitFor(() =>
      expect(replies).toContainEqual({ requestId: 2, answer: "allow-with-drafts" }),
    );
  });

  it("never silently discards preview drafts if their private store cannot be read", async () => {
    const { host, send, replies } = bridge();
    const store = await import("../composer/composerStashStore");
    vi.spyOn(store, "hasStoredComposerDrafts").mockRejectedValue(new Error("Storage unavailable"));
    const preview = { ...host, worktreeFrontendReady: vi.fn() };
    renderHook(() => useDesktopFilesClose(preview));
    act(() => send({ requestId: 1, kind: "check-frontend" }));
    await waitFor(() =>
      expect(replies).toContainEqual({ requestId: 1, answer: "allow-with-drafts" }),
    );
  });

  it("bounds an unresponsive private store after Files consent and still asks before discard", async () => {
    const { host, send, replies } = bridge();
    const store = await import("../composer/composerStashStore");
    vi.spyOn(store, "hasStoredComposerDrafts").mockReturnValue(new Promise<boolean>(() => {}));
    const preview = { ...host, worktreeFrontendReady: vi.fn() };
    dirtyFile();
    renderHook(() => useDesktopFilesClose(preview));
    act(() => send({ requestId: 1, kind: "check-frontend" }));
    const question = await prompt();
    vi.useFakeTimers();
    try {
      await vi.advanceTimersByTimeAsync(60_000);
      expect(replies.map(({ answer }) => answer)).toEqual(["checking", "prompting"]);
      await act(async () => question.answer("save"));
      await vi.advanceTimersByTimeAsync(2_500);
      expect(replies).toContainEqual({ requestId: 1, answer: "allow-with-drafts" });
      act(() => send({ requestId: 1, kind: "release" }));
      expect(document.body.inert).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses to close during an unconfirmed batch and allows another check once settled", async () => {
    const { host, send, replies } = bridge();
    const hold = { current: true };
    renderHook(() => useDesktopFilesClose(host, hold));
    act(() => send({ requestId: 23, kind: "check" }));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 23, answer: "cancel" }));
    expect(document.body.inert).toBe(false);
    hold.current = false;
    act(() => send({ requestId: 24, kind: "check" }));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 24, answer: "allow" }));
    act(() => send({ requestId: 24, kind: "release" }));
  });

  it("acknowledges a check, locks the document before allowing, and unlocks on release", async () => {
    const { host, send, replies } = bridge();
    dirtyFile();
    renderHook(() => useDesktopFilesClose(host));
    act(() => send({ requestId: 7, kind: "check" }));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 7, answer: "checking" }));
    const question = await prompt();
    expect(document.body.inert).toBe(false);
    await act(async () => question.answer("save"));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 7, answer: "allow" }));
    expect(document.body.inert).toBe(true);
    act(() => send({ requestId: 7, kind: "release" }));
    expect(document.body.inert).toBe(false);
  });

  it("announces prompting only when its question actually reaches the screen", async () => {
    const { host, send, replies } = bridge();
    dirtyFile();
    renderHook(() => useDesktopFilesClose(host));
    act(() => send({ requestId: 7, kind: "check" }));
    const question = await prompt();
    // The acknowledgement went first; the prompt announcement follows it
    // once the question is visible — the desktop raises the window then.
    await waitFor(() => expect(replies).toContainEqual({ requestId: 7, answer: "prompting" }));
    const order = replies.map((reply) => reply.answer);
    expect(order.indexOf("checking")).toBe(0);
    expect(order.indexOf("prompting")).toBeGreaterThan(order.indexOf("checking"));
    await act(async () => question.answer("discard"));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 7, answer: "allow" }));
  });

  it("never announces prompting when the window has nothing to ask", async () => {
    const { host, send, replies } = bridge();
    renderHook(() => useDesktopFilesClose(host));
    act(() => send({ requestId: 3, kind: "check" }));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 3, answer: "allow" }));
    expect(replies.some((reply) => reply.answer === "prompting")).toBe(false);
  });

  it("answers a refused prompt with cancel and never locks the document", async () => {
    const { host, send, replies } = bridge();
    dirtyFile();
    renderHook(() => useDesktopFilesClose(host));
    act(() => send({ requestId: 2, kind: "check" }));
    const question = await prompt();
    await act(async () => question.answer("cancel"));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 2, answer: "cancel" }));
    expect(replies.some((reply) => reply.answer === "allow")).toBe(false);
    expect(document.body.inert).toBe(false);
  });

  it("answers a second check while one is active with cancel", async () => {
    const { host, send, replies } = bridge();
    dirtyFile();
    renderHook(() => useDesktopFilesClose(host));
    act(() => send({ requestId: 1, kind: "check" }));
    await prompt();
    act(() => send({ requestId: 2, kind: "check" }));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 2, answer: "cancel" }));
    // The first request still owns the open prompt.
    expect(guard.filesClosePromptSnapshot()?.name).toBe("notes.md");
  });

  it("answers a desktop check while this page is already asking with prompting then cancel", async () => {
    const { host, send, replies } = bridge();
    dirtyFile();
    renderHook(() => useDesktopFilesClose(host));
    // An in-page close — a pane or file tab — already holds a question open.
    const inPage = guard.confirmFilesClose();
    const question = await prompt();
    act(() => send({ requestId: 4, kind: "check" }));
    await waitFor(() =>
      expect(replies.filter((reply) => reply.requestId === 4).map((reply) => reply.answer)).toEqual(
        ["checking", "prompting", "cancel"],
      ),
    );
    // The in-page question keeps its consent; the document never went inert.
    expect(guard.filesClosePromptSnapshot()?.name).toBe("notes.md");
    expect(document.body.inert).toBe(false);
    await act(async () => question.answer("cancel"));
    expect(await inPage).toBe(false);
  });

  it("answers a released prompt cancel so nothing can allow or freeze afterward", async () => {
    const { host, send, replies } = bridge();
    dirtyFile();
    renderHook(() => useDesktopFilesClose(host));
    act(() => send({ requestId: 5, kind: "check" }));
    await prompt();
    act(() => send({ requestId: 5, kind: "release" }));
    await waitFor(() => expect(guard.filesClosePromptSnapshot()).toBeUndefined());
    expect(document.body.inert).toBe(false);
    // A release for a different request id does not touch the next check.
    act(() => send({ requestId: 9, kind: "release" }));
    act(() => send({ requestId: 9, kind: "check" }));
    const question = await prompt();
    await act(async () => question.answer("discard"));
    await waitFor(() => expect(replies).toContainEqual({ requestId: 9, answer: "allow" }));
    expect(document.body.inert).toBe(true);
  });
});
