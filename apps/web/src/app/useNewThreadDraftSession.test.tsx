import { decodeProjectId } from "@octant/contracts/projects";
import { decodePaneId } from "@octant/contracts/shell";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as newThreadDrafts from "../composer/newThreadDrafts";
import { welcomeDraftScope } from "../composer/threadDraftScopes";
import { newThreadDraftScope } from "../composer/useNewTaskPrompt";
import { useNewThreadDraftSession } from "./useNewThreadDraftSession";

const projectA = decodeProjectId("10000000-0000-4000-8000-000000000001");
const paneA = decodePaneId("20000000-0000-4000-8000-000000000001");

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
});

function createSessionHook() {
  const openDraftThread = vi.fn(async () => true);
  const closeWorkspaceReaders = vi.fn();
  const clearCodeSelection = vi.fn();
  const clearTodoStart = vi.fn();
  const clearLinkedModel = vi.fn();
  const hook = renderHook(() =>
    useNewThreadDraftSession({
      serverUrl: "http://127.0.0.1:13773",
      windowId: "window-1",
      controller: { workspace: undefined, openDraftThread },
      readFirstSendHost: async () => "local",
      closeWorkspaceReaders,
      clearCodeSelection,
      clearTodoStart,
      clearLinkedModel,
    }),
  );
  return {
    ...hook,
    openDraftThread,
    closeWorkspaceReaders,
    clearCodeSelection,
    clearTodoStart,
    clearLinkedModel,
  };
}

describe("useNewThreadDraftSession", () => {
  it("refuses to keep a Tools off draft as an ordinary prompt and leaves its text intact", () => {
    const { result, openDraftThread, closeWorkspaceReaders } = createSessionHook();
    const scope = newThreadDraftScope(THREAD_ROUTE.checkout);
    act(() => {
      result.current.newTaskDrafts.writeToolsOff(scope, {});
      result.current.newTaskDrafts.write(scope, "Isolated prompt");
    });

    let outcome: unknown;
    act(() => {
      outcome = result.current.resetNewTaskDraft(THREAD_ROUTE.checkout);
    });

    expect(outcome).toEqual({ status: "unavailable" });
    expect(result.current.newTaskDrafts.read(scope)).toBe("Isolated prompt");
    expect(result.current.newTaskDrafts.readToolsOff(scope)).toEqual({});
    expect(result.current.draftError).toMatch(/Tools off/);
    expect(closeWorkspaceReaders).toHaveBeenCalledOnce();
    expect(openDraftThread).toHaveBeenCalledWith(THREAD_ROUTE.checkout);
  });

  it("ignores a superseded delayed keep without surfacing a stale error or clearing the newer draft", async () => {
    const { result, closeWorkspaceReaders, openDraftThread } = createSessionHook();
    const scope = newThreadDraftScope(THREAD_ROUTE.checkout);
    const gate = deferred<newThreadDrafts.KeepNewThreadDraftResult>();
    vi.spyOn(newThreadDrafts, "keepNewThreadDraft").mockReturnValueOnce(gate.promise);

    act(() => {
      result.current.newTaskDrafts.write(scope, "First draft");
    });

    let firstPromise: Promise<newThreadDrafts.KeepNewThreadDraftResult> | undefined;
    act(() => {
      const outcome = result.current.resetNewTaskDraft(THREAD_ROUTE.checkout);
      if ("then" in outcome) firstPromise = outcome;
    });
    const firstToken = result.current.currentDraftTransitionToken(THREAD_ROUTE.checkout);

    // A computer switch or newer transition supersedes the delayed keep.
    act(() => {
      result.current.advanceDraftTransition(THREAD_ROUTE.checkout);
      result.current.newTaskDrafts.write(scope, "Second draft on another computer");
    });
    expect(result.current.isDraftTransitionCurrent(THREAD_ROUTE.checkout, firstToken)).toBe(false);

    // Even if the older keep failed late, it must not clobber the newer draft or show an error.
    await act(async () => {
      gate.resolve({ status: "failed" });
      expect(await firstPromise).toEqual({ status: "superseded" });
    });
    expect(result.current.newTaskDrafts.read(scope)).toBe("Second draft on another computer");
    expect(result.current.draftError).toBeUndefined();
    expect(closeWorkspaceReaders).not.toHaveBeenCalled();
    expect(openDraftThread).not.toHaveBeenCalled();
  });

  it("clears stale branch, coordinator, prompt, issue and create-from handoff state on reset while keeping Chat welcome text in another pane", () => {
    const { result, clearCodeSelection } = createSessionHook();
    const welcomeScope = welcomeDraftScope(paneA);
    act(() => {
      result.current.newTaskDrafts.write(welcomeScope, "Chat pane welcome words");
      result.current.setPendingDraftBranch("feature/old-fix");
      result.current.setPendingDraftCoordinator(projectA);
      result.current.setPendingDraftPrompt("Old handoff prompt");
      result.current.setDraftStartFrom({ projectId: String(projectA) });
    });

    // Discarding the window's Chat New thread draft leaves pane-specific Chat welcome intact.
    act(() => {
      void result.current.resetNewTaskDraft(THREAD_ROUTE.text, undefined, "discarded");
    });
    expect(result.current.newTaskDrafts.read(welcomeScope)).toBe("Chat pane welcome words");

    // Starting a clean Code draft clears all stale Code handoff metadata atomically.
    act(() => {
      void result.current.resetNewTaskDraft(THREAD_ROUTE.checkout);
    });
    expect(result.current.pendingDraftBranch).toBeUndefined();
    expect(result.current.pendingDraftCoordinator).toBeUndefined();
    expect(result.current.pendingDraftCoordinatorChoices).toEqual({});
    expect(result.current.pendingDraftPrompt).toBeUndefined();
    expect(result.current.pendingIssue).toBeUndefined();
    expect(result.current.pendingCreateFrom).toBeUndefined();
    expect(result.current.draftStartFrom).toBeUndefined();
    expect(clearCodeSelection).toHaveBeenCalled();
  });

  it("invalidates earlier submission tokens and clears busy state when a draft is discarded or reset", () => {
    const { result } = createSessionHook();
    let firstSubmit = 0;
    act(() => {
      firstSubmit = result.current.beginDraftCreate(THREAD_ROUTE.text);
      result.current.setDraftCreating(true);
    });
    expect(result.current.isDraftCreateCurrent(THREAD_ROUTE.text, firstSubmit)).toBe(true);
    expect(result.current.draftCreating).toBe(true);

    act(() => {
      void result.current.resetNewTaskDraft(THREAD_ROUTE.text, undefined, "discarded");
    });
    expect(result.current.isDraftCreateCurrent(THREAD_ROUTE.text, firstSubmit)).toBe(false);
    expect(result.current.draftCreating).toBe(false);
  });
});
