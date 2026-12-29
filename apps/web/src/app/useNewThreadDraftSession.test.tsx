import { decodeProjectId } from "@octant/contracts/projects";
import { decodePaneId } from "@octant/contracts/shell";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as newThreadDrafts from "../composer/newThreadDrafts";
import { welcomeDraftScope } from "../composer/threadDraftScopes";
import { newThreadDraftScope } from "../composer/useNewTaskPrompt";
import { useNewThreadDraftSession, type DraftSubmissionOwner } from "./useNewThreadDraftSession";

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

function createSessionHook(initialMode: ThreadRoute = THREAD_ROUTE.text) {
  const openDraftThread = vi.fn(async () => true);
  const closeWorkspaceReaders = vi.fn();
  const clearCodeSelection = vi.fn();
  const clearTodoStart = vi.fn();
  const clearLinkedModel = vi.fn();
  const hook = renderHook(
    ({ activeMode }: { readonly activeMode: ThreadRoute }) =>
      useNewThreadDraftSession({
        serverUrl: "http://127.0.0.1:13773",
        windowId: "window-1",
        activeMode,
        controller: { workspace: undefined, openDraftThread },
        readFirstSendHost: async () => "local",
        closeWorkspaceReaders,
        clearCodeSelection,
        clearTodoStart,
        clearLinkedModel,
      }),
    { initialProps: { activeMode: initialMode } },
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
    const { result, openDraftThread, closeWorkspaceReaders } = createSessionHook(
      THREAD_ROUTE.checkout,
    );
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
    const { result, closeWorkspaceReaders, openDraftThread } = createSessionHook(
      THREAD_ROUTE.checkout,
    );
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
    const { result, clearCodeSelection } = createSessionHook(THREAD_ROUTE.checkout);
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

  it("invalidates earlier submission owners and clears busy state when a draft is discarded or reset", () => {
    const { result } = createSessionHook(THREAD_ROUTE.text);
    let firstSubmit!: DraftSubmissionOwner;
    act(() => {
      firstSubmit = result.current.beginDraftCreate(THREAD_ROUTE.text);
      result.current.setDraftCreating(true, firstSubmit);
    });
    expect(result.current.isDraftCreateCurrent(firstSubmit)).toBe(true);
    expect(result.current.draftCreating).toBe(true);

    act(() => {
      void result.current.resetNewTaskDraft(THREAD_ROUTE.text, undefined, "discarded");
    });
    expect(result.current.isDraftCreateCurrent(firstSubmit)).toBe(false);
    expect(result.current.draftCreating).toBe(false);

    // Late error from the invalidated submission must be ignored.
    act(() => {
      result.current.setDraftError("Late error", firstSubmit);
    });
    expect(result.current.draftError).toBeUndefined();
  });

  it("isolates overlapping Chat and Code submissions when Chat settles before Code after a Code reset", () => {
    const { result, rerender } = createSessionHook(THREAD_ROUTE.text);
    let chatSubmit!: DraftSubmissionOwner;
    let codeSubmit!: DraftSubmissionOwner;

    // Start Chat submission.
    act(() => {
      chatSubmit = result.current.beginDraftCreate(THREAD_ROUTE.text);
      result.current.setDraftCreating(true, chatSubmit);
      result.current.setDraftPendingMessage("Chat prompt", chatSubmit);
    });
    expect(result.current.draftCreating).toBe(true);

    // Switch to Code and reset Code while Chat is still in flight.
    rerender({ activeMode: THREAD_ROUTE.checkout });
    act(() => {
      void result.current.resetNewTaskDraft(THREAD_ROUTE.checkout, undefined, "discarded");
    });
    // Resetting Code must not clear Chat's busy state or invalidate Chat's owner.
    expect(result.current.isDraftCreateCurrent(chatSubmit)).toBe(true);
    expect(result.current.draftPresentationFor(THREAD_ROUTE.text).creating).toBe(true);
    expect(result.current.draftCreating).toBe(false);

    // Start Code submission.
    act(() => {
      codeSubmit = result.current.beginDraftCreate(THREAD_ROUTE.checkout);
      result.current.setDraftCreating(true, codeSubmit);
      result.current.setDraftPendingMessage("Code prompt", codeSubmit);
    });
    expect(result.current.draftCreating).toBe(true);
    expect(result.current.draftPendingMessage).toBe("Code prompt");

    // Chat settles first with an error: must NOT clear Code's busy state or surface Chat's error on Code.
    act(() => {
      result.current.setDraftError("Chat failed", chatSubmit);
      result.current.setDraftCreating(false, chatSubmit);
      result.current.setDraftPendingMessage(undefined, chatSubmit);
    });
    expect(result.current.draftCreating).toBe(true);
    expect(result.current.draftError).toBeUndefined();
    expect(result.current.draftPendingMessage).toBe("Code prompt");

    // Chat owns its own error/busy state when switching back to Chat.
    rerender({ activeMode: THREAD_ROUTE.text });
    expect(result.current.draftCreating).toBe(false);
    expect(result.current.draftError).toBe("Chat failed");
    expect(result.current.draftPendingMessage).toBeUndefined();

    // Code settles later without touching Chat.
    rerender({ activeMode: THREAD_ROUTE.checkout });
    act(() => {
      result.current.setDraftCreating(false, codeSubmit);
      result.current.setDraftPendingMessage(undefined, codeSubmit);
    });
    expect(result.current.draftCreating).toBe(false);
    expect(result.current.draftError).toBeUndefined();
    expect(result.current.draftPresentationFor(THREAD_ROUTE.text).error).toBe("Chat failed");
  });

  it("isolates overlapping Chat and Code submissions when Code settles before Chat and when Chat is reset mid-flight", () => {
    const { result, rerender } = createSessionHook(THREAD_ROUTE.text);
    let chatSubmit!: DraftSubmissionOwner;
    let codeSubmit!: DraftSubmissionOwner;

    act(() => {
      chatSubmit = result.current.beginDraftCreate(THREAD_ROUTE.text);
      result.current.setDraftCreating(true, chatSubmit);
    });
    rerender({ activeMode: THREAD_ROUTE.checkout });
    act(() => {
      codeSubmit = result.current.beginDraftCreate(THREAD_ROUTE.checkout);
      result.current.setDraftCreating(true, codeSubmit);
    });

    // Code settles first with an error while Chat is still running.
    act(() => {
      result.current.setDraftError("Code refused", codeSubmit);
      result.current.setDraftCreating(false, codeSubmit);
    });
    expect(result.current.draftCreating).toBe(false);
    expect(result.current.draftError).toBe("Code refused");
    expect(result.current.draftPresentationFor(THREAD_ROUTE.text).creating).toBe(true);

    // Reset Chat while Chat is in flight: leaves Code's error intact and invalidates Chat's submission.
    act(() => {
      void result.current.resetNewTaskDraft(THREAD_ROUTE.text, undefined, "discarded");
    });
    expect(result.current.draftError).toBe("Code refused");
    expect(result.current.isDraftCreateCurrent(chatSubmit)).toBe(false);

    // Late Chat settlement must not leak error onto either Chat or Code.
    act(() => {
      result.current.setDraftError("Stale chat error", chatSubmit);
      result.current.setDraftCreating(false, chatSubmit);
    });
    expect(result.current.draftError).toBe("Code refused");
    rerender({ activeMode: THREAD_ROUTE.text });
    expect(result.current.draftCreating).toBe(false);
    expect(result.current.draftError).toBeUndefined();
  });

  it("drops stale draft Project binding callbacks when a newer binding or draft replacement supersedes them", async () => {
    const { result } = createSessionHook(THREAD_ROUTE.checkout);
    const firstBind = deferred<boolean>();
    const secondBind = deferred<boolean>();
    const onFirstAccepted = vi.fn();
    const onSecondAccepted = vi.fn();

    let firstPromise!: Promise<void>;
    let secondPromise!: Promise<void>;
    act(() => {
      firstPromise = result.current.bindDraftProject(
        THREAD_ROUTE.checkout,
        () => firstBind.promise,
        onFirstAccepted,
      );
    });

    // Replace the draft while the first Project binding is still pending.
    act(() => {
      void result.current.resetNewTaskDraft(THREAD_ROUTE.checkout, undefined, "discarded");
    });
    await act(async () => {
      firstBind.resolve(true);
      await firstPromise;
    });
    expect(onFirstAccepted).not.toHaveBeenCalled();

    // Start two overlapping Project bindings: only the newer one may apply.
    const thirdBind = deferred<boolean>();
    const onThirdAccepted = vi.fn();
    let thirdPromise!: Promise<void>;
    act(() => {
      secondPromise = result.current.bindDraftProject(
        THREAD_ROUTE.checkout,
        () => secondBind.promise,
        onSecondAccepted,
      );
      thirdPromise = result.current.bindDraftProject(
        THREAD_ROUTE.checkout,
        () => thirdBind.promise,
        onThirdAccepted,
      );
    });
    await act(async () => {
      thirdBind.resolve(true);
      await thirdPromise;
      secondBind.resolve(true);
      await secondPromise;
    });
    expect(onThirdAccepted).toHaveBeenCalledOnce();
    expect(onSecondAccepted).not.toHaveBeenCalled();
  });

  it("stores a cross-mode pending message in the target mode while keeping the active mode clean", () => {
    const { result, rerender } = createSessionHook(THREAD_ROUTE.checkout);

    act(() => {
      result.current.setDraftError("Code error", THREAD_ROUTE.checkout);
    });
    expect(result.current.draftError).toBe("Code error");
    expect(result.current.draftPendingMessage).toBeUndefined();

    // Cross-mode handoff (e.g. opening a pull request question in Chat while Code is active).
    act(() => {
      result.current.setDraftError(undefined, THREAD_ROUTE.text);
      result.current.setDraftPendingMessage(
        "Help me understand pull request #12",
        THREAD_ROUTE.text,
      );
    });

    // Code's presentation state stays clean and untouched.
    expect(result.current.draftPendingMessage).toBeUndefined();
    expect(result.current.draftError).toBe("Code error");
    expect(result.current.draftPresentationFor(THREAD_ROUTE.text)).toEqual({
      creating: false,
      error: undefined,
      pendingMessage: "Help me understand pull request #12",
    });

    // Switching active mode to Chat surfaces the targeted pending message immediately.
    rerender({ activeMode: THREAD_ROUTE.text });
    expect(result.current.draftPendingMessage).toBe("Help me understand pull request #12");
    expect(result.current.draftError).toBeUndefined();
  });

  it("releases busy state when advanceDraftTransition supersedes an active submission without disturbing a newer submission", async () => {
    const { result } = createSessionHook(THREAD_ROUTE.checkout);
    let firstSubmit!: DraftSubmissionOwner;
    act(() => {
      firstSubmit = result.current.beginDraftCreate(THREAD_ROUTE.checkout);
      result.current.setDraftCreating(true, firstSubmit);
    });
    expect(result.current.draftCreating).toBe(true);

    // Simulating a computer switch or Project-binding transition while the submission is in flight.
    act(() => {
      result.current.advanceDraftTransition(THREAD_ROUTE.checkout);
    });
    expect(result.current.isDraftCreateCurrent(firstSubmit)).toBe(false);
    expect(result.current.draftCreating).toBe(false);

    // Late settlement of the superseded submission must leave busy and error clear.
    act(() => {
      result.current.setDraftError("Late error", firstSubmit);
      result.current.setDraftCreating(false, firstSubmit);
    });
    expect(result.current.draftCreating).toBe(false);
    expect(result.current.draftError).toBeUndefined();

    // Starting a fresh submission immediately after transition keeps the new submission busy
    // even when the superseded submission finishes late.
    let secondSubmit!: DraftSubmissionOwner;
    let thirdSubmit!: DraftSubmissionOwner;
    act(() => {
      secondSubmit = result.current.beginDraftCreate(THREAD_ROUTE.checkout);
      result.current.setDraftCreating(true, secondSubmit);
    });
    act(() => {
      result.current.advanceDraftTransition(THREAD_ROUTE.checkout);
      thirdSubmit = result.current.beginDraftCreate(THREAD_ROUTE.checkout);
      result.current.setDraftCreating(true, thirdSubmit);
    });
    expect(result.current.draftCreating).toBe(true);

    act(() => {
      result.current.setDraftCreating(false, secondSubmit);
    });
    expect(result.current.draftCreating).toBe(true);

    act(() => {
      result.current.setDraftCreating(false, thirdSubmit);
    });
    expect(result.current.draftCreating).toBe(false);

    // A Project binding transition also releases any superseded submission's busy state.
    const bindGate = deferred<boolean>();
    let fourthSubmit!: DraftSubmissionOwner;
    act(() => {
      fourthSubmit = result.current.beginDraftCreate(THREAD_ROUTE.checkout);
      result.current.setDraftCreating(true, fourthSubmit);
    });
    let bindPromise!: Promise<void>;
    act(() => {
      bindPromise = result.current.bindDraftProject(
        THREAD_ROUTE.checkout,
        () => bindGate.promise,
        vi.fn(),
      );
    });
    expect(result.current.draftCreating).toBe(false);
    expect(result.current.isDraftCreateCurrent(fourthSubmit)).toBe(false);
    await act(async () => {
      bindGate.resolve(true);
      await bindPromise;
    });
  });

  it("tracks branch and coordinator edit epochs so delayed background creates never wipe newer edits", () => {
    const { result } = createSessionHook(THREAD_ROUTE.checkout);
    act(() => {
      result.current.setPendingDraftBranch("feature/initial");
      result.current.setPendingDraftCoordinator(projectA);
      result.current.setPendingDraftCoordinatorChoices({ workerLevel: "approval-gated" });
    });

    const firstBg = result.current.captureBackgroundDraftCreate(THREAD_ROUTE.checkout);
    expect(result.current.isBackgroundDraftCreateCurrent(firstBg)).toBe(true);
    expect(result.current.isBackgroundDraftCreateCurrent(firstBg, "branch")).toBe(true);
    expect(result.current.isBackgroundDraftCreateCurrent(firstBg, "coordinator")).toBe(true);

    // User edits coordinator choices while the background create is still in flight.
    act(() => {
      result.current.setPendingDraftCoordinatorChoices({
        workerLevel: "full-access",
        bounds: { wakesPerHour: 31 },
      });
    });
    expect(result.current.isBackgroundDraftCreateCurrent(firstBg)).toBe(false);
    expect(result.current.isBackgroundDraftCreateCurrent(firstBg, "coordinator")).toBe(false);
    expect(result.current.isBackgroundDraftCreateCurrent(firstBg, "branch")).toBe(true);

    // Clearing an unchanged branch during completion must not invalidate unchanged coordinator metadata.
    const secondBg = result.current.captureBackgroundDraftCreate(THREAD_ROUTE.checkout);
    act(() => {
      result.current.setPendingDraftBranch(undefined);
    });
    expect(result.current.isBackgroundDraftCreateCurrent(secondBg)).toBe(false);
    expect(result.current.isBackgroundDraftCreateCurrent(secondBg, "branch")).toBe(false);
    expect(result.current.isBackgroundDraftCreateCurrent(secondBg, "coordinator")).toBe(true);

    // Changing pendingDraftCoordinator also advances the coordinator edit epoch.
    act(() => {
      result.current.setPendingDraftCoordinator(undefined);
    });
    expect(result.current.isBackgroundDraftCreateCurrent(secondBg, "coordinator")).toBe(false);
  });
});
