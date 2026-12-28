import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectId } from "@octant/contracts/projects";
import type { PaneId } from "@octant/contracts/shell";
import { useCallback, useMemo, useRef, useState } from "react";
import type { SavedComposerDraft } from "../composer/composerStashStore";
import { keepNewThreadDraft, type KeepNewThreadDraftResult } from "../composer/newThreadDrafts";
import {
  createNewTaskDrafts,
  discardNewTaskDraftForPane,
  discardNewThreadDraft,
  newThreadDraftHasContent,
  newThreadDraftScope,
} from "../composer/useNewTaskPrompt";
import type { useShellController } from "../shell/useShellController";
import { findWorkspacePane } from "../shell/workspaceTabLifecycle";

interface DraftSession {
  readonly serverUrl: string;
  readonly windowId: string;
  readonly controller: Pick<ReturnType<typeof useShellController>, "workspace" | "openDraftThread">;
  readonly readFirstSendHost: () => Promise<string>;
  readonly closeWorkspaceReaders: () => void;
  readonly clearCodeSelection: () => void;
  readonly clearTodoStart: () => void;
  readonly clearLinkedModel: (mode: ThreadRoute) => void;
}

// Project choices and the unsent draft survive a composer unmount. Only the
// window that owns this session may replace its current revision or binding.
export function useNewThreadDraftSession({
  serverUrl,
  windowId,
  controller,
  readFirstSendHost,
  closeWorkspaceReaders,
  clearCodeSelection,
  clearTodoStart,
  clearLinkedModel,
}: DraftSession) {
  const [draftCreating, setDraftCreating] = useState(false);
  const [draftError, setDraftError] = useState<string>();
  const [draftResetRevisions, setDraftResetRevisions] = useState<Readonly<Record<string, number>>>(
    {},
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
      if (mode === THREAD_ROUTE.checkout) clearCodeSelection();
      clearLinkedModel(mode);
    };
    if (outcome === "keep") {
      // Kept drafts predate isolated conversations. Saving these words as a
      // normal Code prompt would silently restore them with tools available.
      if (newTaskDrafts.readToolsOff(scope) && newTaskDrafts.read(scope).trim()) {
        closeWorkspaceReaders();
        setDraftError("Send or discard your Tools off draft before starting another thread.");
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
      }).then((result) => {
        if (result.status === "unavailable" || result.status === "failed") {
          closeWorkspaceReaders();
          setDraftError(
            result.status === "unavailable"
              ? "This browser profile cannot keep drafts. Send or discard your open draft first."
              : "Your open draft could not be saved on this client. Send or discard it before starting another.",
          );
          void controller.openDraftThread(mode, draftProjectSelectionRef.current[mode]);
        } else if (result.status === "changed") {
          if (result.retracked) {
            resetComposer(scope);
          }
          setDraftError("Your open draft changed while it was being saved, so it was kept open.");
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
  /**
   * The in-flight round trip that records a chosen Project on the draft
   * surface. Sending is what asks the host for a checkout, and the host only
   * authorizes one for a Project the window's persisted workspace already
   * names — so a send that overtakes this binding asks for a checkout the
   * window is not yet allowed to have, which is the refusal this whole path
   * exists to remove.
   */
  const draftProjectBinding = useRef<Promise<void> | undefined>(undefined);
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
  const [draftPendingMessage, setDraftPendingMessage] = useState<string>();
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
    draftProjectBinding,
    draftProjectSelection,
    setDraftProjectSelection,
    newThreadProjectList,
    setNewThreadProjectList,
    pendingSavedDraftProp,
    draftPendingMessage,
    setDraftPendingMessage,
  };
}
