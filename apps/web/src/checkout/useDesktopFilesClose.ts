import { useEffect } from "react";
import { composerThreadDrafts } from "../composer/composerThreadDraftStore";
import { hasLiveComposerDrafts } from "../composer/liveComposerDrafts";
import type { NewTaskDrafts } from "../composer/useNewTaskPrompt";
import type { OctantHostBridge } from "../shell/hostBridge";
import { hasStoredNoteDrafts } from "../todos/noteDraftStorage";
import { confirmFilesClose, filesCloseAsking } from "./filesCloseGuard";
import { hasStoredPullRequestLineDrafts } from "./pullRequestLineDrafts";

// The desktop stops timing a Files question when the person sees it. Only
// bound the subsequent private storage read, never the person's answer.
const PREVIEW_DRAFT_READ_TIMEOUT_MS = 2_000;

async function frontendHasDrafts(
  preview: boolean,
  drafts: Pick<NewTaskDrafts, "hasContent"> | undefined,
): Promise<boolean> {
  const hasDrafts = () =>
    drafts?.hasContent() ||
    hasLiveComposerDrafts() ||
    hasStoredPullRequestLineDrafts() ||
    (preview
      ? composerThreadDrafts.getSnapshot().size > 0 || hasStoredNoteDrafts()
      : composerThreadDrafts.hasLocalDrafts());
  // Only a preview loses the entire origin, including saved drafts and
  // previously recovered replies. The bundled store can span other windows.
  if (hasDrafts()) return true;
  if (!preview) return false;
  let timer: number | undefined;
  try {
    const stored = import("../composer/composerStashStore").then(({ hasStoredComposerDrafts }) =>
      hasStoredComposerDrafts(),
    );
    const timeout = new Promise<boolean>((resolve) => {
      timer = window.setTimeout(() => resolve(true), PREVIEW_DRAFT_READ_TIMEOUT_MS);
    });
    // A pending restore may have moved work into memory during this read.
    return (await Promise.race([stored, timeout])) || hasDrafts();
  } catch {
    // Storage failure must still require explicit consent to discard.
    return true;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Answers the desktop's Files close checks for this window. A `check` first
 * acknowledges `checking`, then asks the Files close registry about every
 * draft in the window. When the answer is allow, the document goes inert
 * before the reply leaves, so nothing in the page moves again until the
 * window closes or the desktop releases it. A `release` for the active
 * request aborts that request's open prompt — answers it Cancel — and
 * restores the document; a late completion after release can neither allow
 * nor freeze anything. A check that arrives while another is active is
 * answered Cancel rather than sharing the first one's consent.
 */
export function useDesktopFilesClose(
  hostBridge:
    | Pick<
        OctantHostBridge,
        "replyFilesClose" | "subscribeFilesCloseRequest" | "worktreeFrontendReady"
      >
    | undefined,
  moveInProgress?: { readonly current: boolean },
  drafts?: Pick<NewTaskDrafts, "hasContent">,
): void {
  const subscribe = hostBridge?.subscribeFilesCloseRequest;
  const reply = hostBridge?.replyFilesClose;
  const preview = hostBridge?.worktreeFrontendReady !== undefined;
  useEffect(() => {
    if (subscribe === undefined || reply === undefined) return;
    let activeId = 0;
    let controller: AbortController | undefined;
    let priorInert: boolean | undefined;
    const finish = () => {
      if (priorInert !== undefined) {
        document.body.inert = priorInert;
        priorInert = undefined;
      }
      controller = undefined;
      activeId = 0;
    };
    const unsubscribe = subscribe((request) => {
      if (request.kind === "release") {
        if (request.requestId !== activeId) return;
        controller?.abort();
        finish();
        return;
      }
      if (activeId !== 0) {
        void reply(request.requestId, "cancel").catch(() => undefined);
        return;
      }
      const requestId = request.requestId;
      const control = new AbortController();
      activeId = requestId;
      controller = control;
      const current = () => activeId === requestId && !control.signal.aborted;
      void (async () => {
        try {
          // A refused reply means the desktop no longer holds this request;
          // the prompt it belongs to must never produce an allow.
          if (!(await reply(requestId, "checking"))) throw new Error("reply refused");
          if (!current()) return;
          if (filesCloseAsking() || moveInProgress?.current) {
            // This page is already asking the person: the new check steps
            // back after raising this window, and the open question keeps
            // its own consent. Nothing goes inert on this path.
            void reply(requestId, "prompting").catch(() => undefined);
            await reply(requestId, "cancel");
            if (current()) finish();
            return;
          }
          const allowed = await confirmFilesClose(undefined, undefined, control.signal, () => {
            // The prompt is on screen in this window: the desktop raises it
            // now rather than focusing every window it only checked.
            void reply(requestId, "prompting").catch(() => undefined);
          });
          if (!current()) return;
          if (!allowed || moveInProgress?.current) {
            await reply(requestId, "cancel");
            if (current()) finish();
            return;
          }
          // The document locks before the answer leaves: the main process
          // must never see an allow beside a page that still accepts input.
          priorInert = document.body.inert;
          document.body.inert = true;
          const warn =
            request.kind === "check-frontend" && (await frontendHasDrafts(preview, drafts));
          if (!current()) return;
          if (moveInProgress?.current) throw new Error("move in progress");
          if (!(await reply(requestId, warn ? "allow-with-drafts" : "allow")))
            throw new Error("reply refused");
          // The request now stays held: only its release unlocks it.
        } catch {
          if (!current()) return;
          try {
            await reply(requestId, "cancel");
          } catch {
            // The refusal could not be delivered either; the desktop treats
            // an unanswered check as refused on its own.
          }
          if (current()) finish();
        }
      })();
    });
    return () => {
      unsubscribe();
      controller?.abort();
      finish();
    };
  }, [subscribe, reply, moveInProgress, drafts, preview]);
}
