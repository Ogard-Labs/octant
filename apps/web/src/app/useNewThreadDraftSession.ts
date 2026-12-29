import type { RepositoryIssueRow } from "@octant/client-runtime/github-issues-across-repositories";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectId } from "@octant/contracts/projects";
import type { PaneId } from "@octant/contracts/shell";
import { useCallback, useMemo, useRef, useState, type SetStateAction } from "react";
import type { CoordinatorDraftChoices } from "../shell/CoordinatorOption";
import type { SavedComposerDraft } from "../composer/composerStashStore";
import { keepNewThreadDraft, type KeepNewThreadDraftResult } from "../composer/newThreadDrafts";
import {
  createNewTaskDrafts,
  discardNewTaskDraftForPane,
  discardNewThreadDraft,
  newThreadDraftHasContent,
  newThreadDraftScope,
  type NewTaskCreateFromSelection,
} from "../composer/useNewTaskPrompt";
import type { useShellController } from "../shell/useShellController";
import { findWorkspacePane } from "../shell/workspaceTabLifecycle";

interface DraftSession {
  readonly serverUrl: string;
  readonly windowId: string;
  readonly activeMode?: ThreadRoute;
  readonly controller: Pick<ReturnType<typeof useShellController>, "workspace" | "openDraftThread">;
  readonly readFirstSendHost: () => Promise<string>;
  readonly closeWorkspaceReaders: () => void;
  readonly clearCodeSelection: () => void;
  readonly clearTodoStart: () => void;
  readonly clearLinkedModel: (mode: ThreadRoute) => void;
}

export interface DraftSubmissionOwner {
  readonly id: number;
  readonly mode: ThreadRoute;
  readonly scope: string;
  readonly generation: number;
  readonly transitionToken: number;
}

export interface BackgroundDraftCreateOwner {
  readonly mode: ThreadRoute;
  readonly scope: string;
  readonly generation: number;
  readonly transitionToken: number;
  readonly createEpoch: number;
  readonly branchEpoch: number;
  readonly coordinatorEpoch: number;
}

interface DraftModePresentation {
  readonly creating: boolean;
  readonly error: string | undefined;
  readonly pendingMessage: string | undefined;
}

const EMPTY_DRAFT_PRESENTATION: DraftModePresentation = {
  creating: false,
  error: undefined,
  pendingMessage: undefined,
};

type DraftPresentationTarget = ThreadRoute | DraftSubmissionOwner | undefined;

function isDraftSubmissionOwner(target: DraftPresentationTarget): target is DraftSubmissionOwner {
  return typeof target === "object" && target !== undefined;
}

// Project choices, handoff metadata and the unsent draft survive a composer
// unmount. Only the window that owns this session may replace its current
// revision or binding, and a newer transition supersedes any older in-flight
// keep or submission.
export function useNewThreadDraftSession({
  serverUrl,
  windowId,
  activeMode: explicitActiveMode,
  controller,
  readFirstSendHost,
  closeWorkspaceReaders,
  clearCodeSelection,
  clearTodoStart,
  clearLinkedModel,
}: DraftSession) {
  const activeMode = explicitActiveMode ?? controller.workspace?.activeMode ?? THREAD_ROUTE.text;
  const activeModeRef = useRef(activeMode);
  activeModeRef.current = activeMode;
  const [presentationByMode, setPresentationByMode] = useState<
    Partial<Readonly<Record<ThreadRoute, DraftModePresentation>>>
  >({});
  const activePresentation = presentationByMode[activeMode] ?? EMPTY_DRAFT_PRESENTATION;
  const draftCreating = activePresentation.creating;
  const draftError = activePresentation.error;
  const draftPendingMessage = activePresentation.pendingMessage;
  const [draftResetRevisions, setDraftResetRevisions] = useState<Readonly<Record<string, number>>>(
    {},
  );
  const [pendingIssue, setPendingIssue] = useState<RepositoryIssueRow>();
  // A Linear issue a row on Home handed to New thread with its words.
  const [pendingCreateFrom, setPendingCreateFrom] = useState<NewTaskCreateFromSelection>();
  // A Canvas plan task or to-do handed to a new thread: the draft opens with
  // it written in, and the person sends it like any new thread.
  const [pendingDraftPrompt, setPendingDraftPrompt] = useState<string>();
  const [pendingDraftBranch, setPendingDraftBranchState] = useState<string>();
  const [draftStartFrom, setDraftStartFrom] = useState<{ readonly projectId: string } | undefined>(
    undefined,
  );
  // A checkout draft whose thread becomes a coordinator before its first message
  // is sent, by the Project it starts in. New coordinator opens the draft with
  // it on; the draft's own option turns it on and off. It follows the draft
  // into another Project of this computer, and is dropped with the Project.
  const [pendingDraftCoordinator, setPendingDraftCoordinatorState] = useState<ProjectId>();
  // What the person chose for that coordinator in the draft: a fixed level
  // for its workers and its own bounds. Nothing chosen leaves the defaults.
  const [pendingDraftCoordinatorChoices, setPendingDraftCoordinatorChoicesState] =
    useState<CoordinatorDraftChoices>({});
  // Separate edit epochs for branch and coordinator draft metadata so a delayed
  // background start-and-stay create clears only unchanged metadata from its
  // own capture and never wipes subsequent branch or coordinator edits.
  const branchEditEpoch = useRef(0);
  const coordinatorEditEpoch = useRef(0);
  const setPendingDraftBranch = useCallback((value: SetStateAction<string | undefined>): void => {
    branchEditEpoch.current += 1;
    setPendingDraftBranchState(value);
  }, []);
  const setPendingDraftCoordinator = useCallback(
    (value: SetStateAction<ProjectId | undefined>): void => {
      coordinatorEditEpoch.current += 1;
      setPendingDraftCoordinatorState(value);
    },
    [],
  );
  const setPendingDraftCoordinatorChoices = useCallback(
    (value: SetStateAction<CoordinatorDraftChoices>): void => {
      coordinatorEditEpoch.current += 1;
      setPendingDraftCoordinatorChoicesState(value);
    },
    [],
  );
  const firstSendHostRef = useRef(readFirstSendHost);
  firstSendHostRef.current = readFirstSendHost;
  const newTaskDrafts = useMemo(
    () => ({
      ...createNewTaskDrafts(String(windowId)),
      firstSendHost: () => firstSendHostRef.current(),
    }),
    [serverUrl, windowId],
  );
  /**
   * Per-mode in-flight round trip that records a chosen Project on the draft
   * surface. Sending is what asks the host for a checkout, and the host only
   * authorizes one for a Project the window's persisted workspace already
   * names — so a send that overtakes this binding asks for a checkout the
   * window is not yet allowed to have, which is the refusal this whole path
   * exists to remove.
   */
  const draftProjectBindings = useRef(new Map<ThreadRoute, Promise<void>>());
  // Explicit per-mode submission ownership so overlapping submissions across
  // modes (e.g. Chat and Code) never clear each other's busy indicator or leak
  // stale errors, and background start-and-stay creates never wipe a newer draft.
  const nextSubmissionId = useRef(0);
  const createEpochs = useRef(new Map<ThreadRoute, number>());
  const activeSubmissions = useRef(new Map<ThreadRoute, DraftSubmissionOwner>());
  const bumpCreateEpoch = useCallback((mode: ThreadRoute): number => {
    const next = (createEpochs.current.get(mode) ?? 0) + 1;
    createEpochs.current.set(mode, next);
    return next;
  }, []);
  const updateModePresentation = useCallback(
    (mode: ThreadRoute, updater: (current: DraftModePresentation) => DraftModePresentation) => {
      setPresentationByMode((all) => {
        const current = all[mode] ?? EMPTY_DRAFT_PRESENTATION;
        const next = updater(current);
        if (
          next.creating === current.creating &&
          next.error === current.error &&
          next.pendingMessage === current.pendingMessage
        ) {
          return all;
        }
        return { ...all, [mode]: next };
      });
    },
    [],
  );
  // Per-mode monotonic token incremented whenever a draft transition starts.
  // A delayed keep, Project binding or handoff from an earlier transition
  // checks this token and drops itself cleanly instead of mutating a newer draft.
  // Invalidating an active submission owner here also releases its busy flag
  // immediately because its guarded finally block will skip clearing creating.
  const transitionTokens = useRef(new Map<ThreadRoute, number>());
  const advanceDraftTransition = useCallback(
    (mode: ThreadRoute): number => {
      const next = (transitionTokens.current.get(mode) ?? 0) + 1;
      transitionTokens.current.set(mode, next);
      draftProjectBindings.current.delete(mode);
      if (activeSubmissions.current.delete(mode)) {
        updateModePresentation(mode, (current) => ({ ...current, creating: false }));
      }
      return next;
    },
    [updateModePresentation],
  );
  const isDraftTransitionCurrent = useCallback(
    (mode: ThreadRoute, token: number): boolean =>
      (transitionTokens.current.get(mode) ?? 0) === token,
    [],
  );
  const beginDraftCreate = useCallback(
    (mode: ThreadRoute, scope?: string, generation?: number): DraftSubmissionOwner => {
      const resolvedScope = scope ?? newThreadDraftScope(mode);
      const resolvedGeneration = generation ?? newTaskDrafts.generation(resolvedScope);
      bumpCreateEpoch(mode);
      const owner: DraftSubmissionOwner = {
        id: ++nextSubmissionId.current,
        mode,
        scope: resolvedScope,
        generation: resolvedGeneration,
        transitionToken: transitionTokens.current.get(mode) ?? 0,
      };
      activeSubmissions.current.set(mode, owner);
      return owner;
    },
    [bumpCreateEpoch, newTaskDrafts],
  );
  const isDraftCreateCurrent = useCallback((owner: DraftSubmissionOwner): boolean => {
    const current = activeSubmissions.current.get(owner.mode);
    return (
      current !== undefined &&
      current.id === owner.id &&
      current.scope === owner.scope &&
      current.generation === owner.generation &&
      (transitionTokens.current.get(owner.mode) ?? 0) === owner.transitionToken
    );
  }, []);
  const captureBackgroundDraftCreate = useCallback(
    (mode: ThreadRoute, scope?: string, generation?: number): BackgroundDraftCreateOwner => {
      const resolvedScope = scope ?? newThreadDraftScope(mode);
      return {
        mode,
        scope: resolvedScope,
        generation: generation ?? newTaskDrafts.generation(resolvedScope),
        transitionToken: transitionTokens.current.get(mode) ?? 0,
        createEpoch: createEpochs.current.get(mode) ?? 0,
        branchEpoch: branchEditEpoch.current,
        coordinatorEpoch: coordinatorEditEpoch.current,
      };
    },
    [newTaskDrafts],
  );
  const isBackgroundDraftCreateCurrent = useCallback(
    (owner: BackgroundDraftCreateOwner, part?: "branch" | "coordinator"): boolean => {
      if (
        (transitionTokens.current.get(owner.mode) ?? 0) !== owner.transitionToken ||
        (createEpochs.current.get(owner.mode) ?? 0) !== owner.createEpoch ||
        newTaskDrafts.generation(owner.scope) !== owner.generation
      ) {
        return false;
      }
      if (part === "branch") return branchEditEpoch.current === owner.branchEpoch;
      if (part === "coordinator") return coordinatorEditEpoch.current === owner.coordinatorEpoch;
      return (
        branchEditEpoch.current === owner.branchEpoch &&
        coordinatorEditEpoch.current === owner.coordinatorEpoch
      );
    },
    [newTaskDrafts],
  );
  const invalidateDraftCreate = useCallback(
    (mode: ThreadRoute): void => {
      bumpCreateEpoch(mode);
      activeSubmissions.current.delete(mode);
      updateModePresentation(mode, (current) => ({ ...current, creating: false }));
    },
    [bumpCreateEpoch, updateModePresentation],
  );
  const setDraftCreating = useCallback(
    (value: boolean | ((current: boolean) => boolean), target?: DraftPresentationTarget): void => {
      if (isDraftSubmissionOwner(target)) {
        if (!isDraftCreateCurrent(target)) return;
        updateModePresentation(target.mode, (current) => ({
          ...current,
          creating: typeof value === "function" ? value(current.creating) : value,
        }));
        return;
      }
      const mode = target ?? activeModeRef.current;
      updateModePresentation(mode, (current) => ({
        ...current,
        creating: typeof value === "function" ? value(current.creating) : value,
      }));
    },
    [isDraftCreateCurrent, updateModePresentation],
  );
  const setDraftError = useCallback(
    (
      value: string | undefined | ((current: string | undefined) => string | undefined),
      target?: DraftPresentationTarget,
    ): void => {
      if (isDraftSubmissionOwner(target)) {
        if (!isDraftCreateCurrent(target)) return;
        updateModePresentation(target.mode, (current) => ({
          ...current,
          error: typeof value === "function" ? value(current.error) : value,
        }));
        return;
      }
      const mode = target ?? activeModeRef.current;
      updateModePresentation(mode, (current) => ({
        ...current,
        error: typeof value === "function" ? value(current.error) : value,
      }));
    },
    [isDraftCreateCurrent, updateModePresentation],
  );
  const setDraftPendingMessage = useCallback(
    (
      value: string | undefined | ((current: string | undefined) => string | undefined),
      target?: DraftPresentationTarget,
    ): void => {
      if (isDraftSubmissionOwner(target)) {
        if (!isDraftCreateCurrent(target)) return;
        updateModePresentation(target.mode, (current) => ({
          ...current,
          pendingMessage: typeof value === "function" ? value(current.pendingMessage) : value,
        }));
        return;
      }
      const mode = target ?? activeModeRef.current;
      updateModePresentation(mode, (current) => ({
        ...current,
        pendingMessage: typeof value === "function" ? value(current.pendingMessage) : value,
      }));
    },
    [isDraftCreateCurrent, updateModePresentation],
  );
  const bindDraftProject = useCallback(
    (mode: ThreadRoute, bind: () => Promise<boolean>, onAccepted: () => void): Promise<void> => {
      const token = advanceDraftTransition(mode);
      const binding = bind().then((accepted) => {
        if (!accepted || !isDraftTransitionCurrent(mode, token)) return;
        onAccepted();
      });
      draftProjectBindings.current.set(mode, binding);
      void binding.catch(() => undefined);
      return binding;
    },
    [advanceDraftTransition, isDraftTransitionCurrent],
  );
  const awaitDraftProjectBinding = useCallback(async (mode: ThreadRoute): Promise<void> => {
    await draftProjectBindings.current.get(mode);
  }, []);

  const clearDraftHandoffState = useCallback(
    (mode: ThreadRoute) => {
      setDraftError(undefined, mode);
      setDraftPendingMessage(undefined, mode);
      setPendingIssue(undefined);
      setPendingCreateFrom(undefined);
      setPendingDraftPrompt(undefined);
      setDraftStartFrom(undefined);
      if (mode === THREAD_ROUTE.checkout) {
        setPendingDraftBranch(undefined);
        setPendingDraftCoordinator(undefined);
        setPendingDraftCoordinatorChoices({});
        clearCodeSelection();
      }
    },
    [
      clearCodeSelection,
      setDraftError,
      setDraftPendingMessage,
      setPendingDraftBranch,
      setPendingDraftCoordinator,
      setPendingDraftCoordinatorChoices,
    ],
  );

  /**
   * Start the mode's New thread draft over. A draft that holds words is kept
   * among the sidebar's Saved drafts first, since a draft stays until it is sent or
   * discarded (maintainer decision, 2026-12-05); `discarded` drops it, and
   * `sent` does when `paneId` is the New thread pane that sent it.
   * `takeIn` is a kept draft for the composer that starts over to take in.
   */
  function resetNewTaskDraft(
    mode: ThreadRoute,
    paneId?: PaneId,
    outcome: "keep" | "sent" | "discarded" = "keep",
    takeIn?: SavedComposerDraft,
    expectedGeneration?: number,
  ): KeepNewThreadDraftResult | Promise<KeepNewThreadDraftResult> {
    const scope = newThreadDraftScope(mode);
    const token = advanceDraftTransition(mode);
    if (outcome !== "sent") {
      // Superseding an in-flight submission stops its guarded finally block
      // from clearing busy state, so release ONLY this mode's busy state here.
      invalidateDraftCreate(mode);
    }
    const clear = () => {
      clearTodoStart();
      // Chat's welcome keeps its own text per pane, and only the pane that sent
      // or started over loses it. The draft is the window's, so the active pane
      // says nothing about it: discarding the draft from its Drafts row while a
      // welcome was active emptied that welcome.
      if (paneId !== undefined) discardNewTaskDraftForPane(newTaskDrafts, mode, String(paneId));
      // Save draft leaves an empty revision for the next move. A separate
      // deletion can race the new composer's read or erase its restored text.
      discardNewThreadDraft(newTaskDrafts, mode, takeIn === undefined ? "discard" : "replace");
      resetComposer(scope);
      // Handed over with the clear, the kept draft reaches only the composer
      // that starts over. Handed over at once, it reached the one being left
      // while its words were still being kept, and landed under them.
      setPendingSavedDraft(takeIn);
      clearDraftHandoffState(mode);
      clearLinkedModel(mode);
    };
    if (outcome === "keep") {
      // Kept drafts predate isolated conversations. Saving these words as a
      // normal Code prompt would silently restore them with tools available.
      if (newTaskDrafts.readToolsOff(scope) && newTaskDrafts.read(scope).trim()) {
        closeWorkspaceReaders();
        setDraftError("Send or discard your Tools off draft before starting another thread.", mode);
        void controller.openDraftThread(mode);
        return { status: "unavailable" };
      }
      if (!newThreadDraftHasContent(newTaskDrafts, mode)) {
        clear();
        return { status: "nothing" };
      }
      // Wait for the saved copy to commit before clearing so a failed or
      // unavailable keep never overwrites an open draft with a handover seed.
      return keepNewThreadDraft({
        drafts: newTaskDrafts,
        mode,
        host: String(LOCAL_HOST_ID),
        projectId: draftProjectSelectionRef.current[mode] ?? null,
        clear,
        deferClear: true,
        isCurrent: () => isDraftTransitionCurrent(mode, token),
      }).then((result) => {
        if (result.status === "superseded" || !isDraftTransitionCurrent(mode, token)) {
          return { status: "superseded" as const };
        }
        if (result.status === "unavailable" || result.status === "failed") {
          closeWorkspaceReaders();
          setDraftError(
            result.status === "unavailable"
              ? "This browser profile cannot keep drafts. Send or discard your open draft first."
              : "Your open draft could not be saved on this client. Send or discard it before starting another.",
            mode,
          );
          void controller.openDraftThread(mode, draftProjectSelectionRef.current[mode]);
        } else if (result.status === "changed") {
          if (result.retracked) {
            resetComposer(scope);
          }
          setDraftError(
            "Your open draft changed while it was being saved, so it was kept open.",
            mode,
          );
        }
        return result;
      });
    }
    // Only New thread's own composer sends the window's draft. A welcome sends
    // its own words: clearing the draft then deleted one written in a New
    // thread pane closed before, with its record. When a newer draft replaced
    // the submitted one while creation was in flight, leave that newer draft
    // and its to-do link intact.
    const sentDraft =
      paneId !== undefined &&
      controller.workspace !== undefined &&
      findWorkspacePane(controller.workspace.layouts[mode], paneId)?.surface.kind ===
        "draft-thread";
    const draftStillCurrent =
      expectedGeneration === undefined || newTaskDrafts.generation(scope) === expectedGeneration;
    if (outcome === "discarded" || (sentDraft && draftStillCurrent)) {
      clear();
    } else if (!sentDraft) {
      clearTodoStart();
      if (paneId !== undefined) discardNewTaskDraftForPane(newTaskDrafts, mode, String(paneId));
      if (mode === THREAD_ROUTE.checkout) clearCodeSelection();
    }
    return { status: "nothing" };
  }
  const [draftProjectSelection, setDraftProjectSelection] = useState<
    Partial<Readonly<Record<ThreadRoute, ProjectId>>>
  >({});
  const draftProjectSelectionRef = useRef(draftProjectSelection);
  draftProjectSelectionRef.current = draftProjectSelection;
  // New thread's list of Projects, open for this mode.
  const [newThreadProjectList, setNewThreadProjectList] = useState<{
    readonly mode: ThreadRoute;
    readonly coordinator: boolean;
  }>();
  // A Draft row's saved draft, waiting for New thread's composer to take it in.
  const [pendingSavedDraft, setPendingSavedDraft] = useState<SavedComposerDraft>();
  const settlePendingSavedDraft = useCallback(() => setPendingSavedDraft(undefined), []);
  const pendingSavedDraftProp = useMemo(
    () =>
      pendingSavedDraft === undefined
        ? undefined
        : {
            entry: pendingSavedDraft,
            onSettled: settlePendingSavedDraft,
          },
    [pendingSavedDraft, settlePendingSavedDraft],
  );

  function resetComposer(scope: string) {
    setDraftResetRevisions((current) => ({ ...current, [scope]: (current[scope] ?? 0) + 1 }));
  }

  return {
    draftCreating,
    setDraftCreating,
    draftError,
    setDraftError,
    draftResetRevisions,
    resetComposer,
    newTaskDrafts,
    resetNewTaskDraft,
    bindDraftProject,
    awaitDraftProjectBinding,
    draftProjectSelection,
    setDraftProjectSelection,
    newThreadProjectList,
    setNewThreadProjectList,
    pendingSavedDraftProp,
    draftPendingMessage,
    setDraftPendingMessage,
    draftPresentationFor: (mode: ThreadRoute): DraftModePresentation =>
      presentationByMode[mode] ?? EMPTY_DRAFT_PRESENTATION,
    pendingIssue,
    setPendingIssue,
    pendingCreateFrom,
    setPendingCreateFrom,
    pendingDraftPrompt,
    setPendingDraftPrompt,
    pendingDraftBranch,
    setPendingDraftBranch,
    draftStartFrom,
    setDraftStartFrom,
    pendingDraftCoordinator,
    setPendingDraftCoordinator,
    pendingDraftCoordinatorChoices,
    setPendingDraftCoordinatorChoices,
    currentDraftTransitionToken: (mode: ThreadRoute) => transitionTokens.current.get(mode) ?? 0,
    advanceDraftTransition,
    isDraftTransitionCurrent,
    beginDraftCreate,
    isDraftCreateCurrent,
    captureBackgroundDraftCreate,
    isBackgroundDraftCreateCurrent,
  };
}
