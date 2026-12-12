import { typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  loadMobileCodeConversation,
  loadMobileCodeThread,
  MobileInboxFailure,
  readMobileCodeNewestTurn,
  sendMobileCodeTurn,
  type MobileCodeConversation,
} from "@octant/client-runtime";
import type { CodeThread, ComputerUseDestinationSelection } from "@octant/contracts";
import { parkedStopReleased } from "@octant/domain";
import {
  loadCodeConversationPage,
  looksForTurnStartedElsewhere,
  refreshesForNewestTurn,
  rereadsCodeThread,
} from "./codeConversationPage";
import { runLoad, runMutation, sendThenReload } from "./runMutation";
import type { RefreshOptions, ThreadHookInput } from "./threadTypes";
import { useThreadAttachments } from "./useThreadAttachments";

/**
 * The selected Code thread. `focusOperationId` is a message search hit's
 * provider turn: when it is older than the newest page, the thread opens on
 * the page ending with it, anchored there across refreshes until the reader
 * jumps to the latest turns or sends a follow-up.
 */
export function useCodeThread(
  input: ThreadHookInput,
  focusOperationId?: string,
  focusNonce?: number,
) {
  const { transport, target, guard, ui, gate, prompt, setPrompt } = input;
  const identity = target?.identity;
  const threadId = target?.threadId;
  const enabled = target?.mode === "code";
  const [policy, setPolicy] = useState<string | undefined>();
  const [codeThread, setCodeThread] = useState<CodeThread | undefined>();
  const [conversation, setConversation] = useState<MobileCodeConversation | undefined>();
  const [toolsChanged, setToolsChanged] = useState(false);
  const [threadModel, setThreadModel] = useState<
    { readonly providerInstanceId: string; readonly modelId: string } | undefined
  >();
  const attachments = useThreadAttachments("code", input);
  // The provider turn the shown page ends with, while it is not the newest.
  const anchor = useRef<string | undefined>(undefined);
  // Bumped whenever the reader leaves a page (Jump to latest, a follow-up). The
  // selected-thread guard lets reads of one thread overlap, so a read of the
  // page left behind could otherwise land last and put it back.
  const pageGeneration = useRef(0);
  // A search hit is looked for on the next load: the thread's first, or the
  // one a new hit in the open thread asks for. The screen stays mounted for a
  // second hit in it (an iPad's column), so its draft and files stay too.
  const focus = useRef(focusOperationId);
  focus.current = focusOperationId;
  const pendingFocus = useRef<string | undefined>(focusOperationId);

  useEffect(() => {
    setPolicy(undefined);
    setCodeThread(undefined);
    setConversation(undefined);
    setToolsChanged(false);
    setThreadModel(undefined);
    anchor.current = undefined;
    pendingFocus.current = focus.current;
    pageGeneration.current += 1;
  }, [identity]);

  const refresh = useCallback(
    async (options?: RefreshOptions) => {
      if (!enabled || transport === undefined || identity === undefined || threadId === undefined) {
        return;
      }
      const generation = pageGeneration.current;
      await runLoad({
        guard,
        identity,
        quiet: options?.quiet === true,
        ui,
        failure: "Could not load the Code thread.",
        load: () =>
          Promise.all([
            loadMobileCodeThread(transport, threadId),
            loadCodeConversationPage(transport, threadId, anchor.current, pendingFocus.current),
          ]),
        onLoaded: ([thread, { loaded, anchoredAt }]) => {
          setPolicy(thread.executionPolicy);
          setCodeThread(thread);
          setThreadModel({
            providerInstanceId: String(thread.providerInstanceId),
            modelId: String(thread.modelId),
          });
          if (generation !== pageGeneration.current) return;
          pendingFocus.current = undefined;
          anchor.current = anchoredAt;
          setConversation(loaded);
        },
        onFailed: () => {
          setPolicy(undefined);
          setCodeThread(undefined);
          setConversation(undefined);
        },
      });
    },
    [enabled, guard, identity, threadId, transport, ui],
  );

  // A new hit (or the same hit tapped again) loads its page; the thread opened
  // again with no hit (its row tapped) leaves an older page for the newest, as
  // a fresh open does.
  const lookedFor = useRef(focusOperationId);
  const lookedForNonce = useRef(focusNonce);
  useEffect(() => {
    const focusChanged = focusOperationId !== lookedFor.current;
    const retapped = focusNonce !== undefined && focusNonce !== lookedForNonce.current;
    if (!focusChanged && !retapped) return;
    lookedFor.current = focusOperationId;
    lookedForNonce.current = focusNonce;
    pendingFocus.current = focusOperationId;
    anchor.current = undefined;
    pageGeneration.current += 1;
    void refresh({ quiet: true });
  }, [focusNonce, focusOperationId, refresh]);

  const sendFollowUp = async (options?: {
    readonly toolCatalogHandoff?: boolean;
    readonly computerUseDestination?: ComputerUseDestinationSelection;
  }) => {
    const typedClaim = typedClaimFor(input.typedScope, prompt);
    if (!enabled || transport === undefined || identity === undefined || threadId === undefined) {
      return;
    }
    setToolsChanged(false);
    return runMutation({
      guard,
      identity,
      gate,
      ui,
      failure: "Follow-up failed.",
      run: async () => {
        try {
          return await sendThenReload({
            send: () =>
              sendMobileCodeTurn({
                transport,
                threadId,
                prompt,
                ...typedClaim,
                attachmentIds: attachments.pending.map((attachment) => attachment.id),
                ...(input.fileMentionPaths === undefined || input.fileMentionPaths.length === 0
                  ? {}
                  : { fileMentionPaths: input.fileMentionPaths }),
                ...(options?.toolCatalogHandoff === true ? { toolCatalogHandoff: true } : {}),
                ...(options?.computerUseDestination === undefined
                  ? {}
                  : { computerUseDestination: options.computerUseDestination }),
              }),
            onSent: () => {
              if (!guard.isSelected(identity)) return;
              setPrompt("");
              setToolsChanged(false);
              attachments.sent();
              // The reply arrives at the newest turns, so the reader goes there.
              anchor.current = undefined;
              pageGeneration.current += 1;
            },
            reload: () => loadMobileCodeConversation(transport, threadId),
          });
        } catch (cause) {
          if (cause instanceof MobileInboxFailure && cause.category === "tools-changed") {
            setToolsChanged(true);
            return undefined;
          }
          throw cause;
        }
      },
      onDone: (loaded) => {
        if (loaded !== undefined) setConversation(loaded);
      },
    });
  };

  // Read by the light look below without restarting its timer on every page.
  const shown = useRef(conversation);
  shown.current = conversation;
  /**
   * One light look at the newest turn; a turn the shown page does not have,
   * even one that already finished, brings one refresh, after which a running
   * turn's page re-reads itself.
   */
  const noticeTurnStartedElsewhere = useCallback(async () => {
    if (!enabled || transport === undefined || identity === undefined || threadId === undefined) {
      return;
    }
    const newest = await readMobileCodeNewestTurn(transport, threadId).catch(() => undefined);
    const page = shown.current;
    if (
      page !== undefined &&
      refreshesForNewestTurn(page, newest) &&
      guard.isSelected(identity) &&
      anchor.current === undefined
    ) {
      await refresh({ quiet: true });
    }
  }, [enabled, guard, identity, refresh, threadId, transport]);

  const jumpToLatest = useCallback(async () => {
    anchor.current = undefined;
    pendingFocus.current = undefined;
    pageGeneration.current += 1;
    await refresh();
  }, [refresh]);

  const turns = conversation?.turns;
  return {
    policy,
    thread: codeThread,
    conversation,
    turns,
    toolsChanged,
    live: (turns ?? []).some(
      (turn) =>
        turn.status === "waiting" &&
        !(turn.usageLimit !== undefined && parkedStopReleased(codeThread ?? {}, turn.operationId)),
    ),
    rereads: rereadsCodeThread(turns ?? []),
    looksForNewTurn: looksForTurnStartedElsewhere(conversation),
    noticeTurnStartedElsewhere,
    refresh,
    jumpToLatest,
    sendFollowUp,
    threadModel,
    pendingAttachments: attachments.pending,
    attach: attachments.attach,
    pasteImage: attachments.pasteImage,
    receiveStagedAttachments: attachments.receiveStaged,
    removeAttachment: attachments.remove,
    attachmentsSent: attachments.sent,
  };
}
