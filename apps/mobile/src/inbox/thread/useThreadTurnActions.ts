import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  MOBILE_REWIND_NO_FILES_IN_THIS_MODE,
  buildMobileCodeRewindCommand,
  composerAfterRewind,
  forkMobileFolderlessThread,
  forkMobileCheckoutThread,
  forkMobileFolderThread,
  mobileCodeRewindFilesOffer,
  previewMobileCodeRewind,
  rewindMobileFolderlessThread,
  rewindMobileCheckoutThread,
  rewindMobileFolderThread,
  type MobileInboxRow,
  type MobileRemoteTransport,
  type MobileRewindScope,
  type RewindFileScope,
  type MobileTurnTargets,
} from "@octant/client-runtime";
import type {
  FolderlessThreadView,
  CodeOperationCommand,
  ThreadWithCheckout,
  ThreadWithFolderGrant,
} from "@octant/contracts";
import { decidesCodeEffectsByApproval } from "@octant/domain";
import { MOBILE_COPY } from "../../copy";
import type { MessageActionItem } from "../../ui/MessageActions";
import type { RewindSheetProps } from "../../ui/RewindSheet";
import { failureMessage, runMutation } from "./runMutation";
import type { SelectedThreadGuard } from "./selectedThreadGuard";
import type { MutationGate, ThreadTarget, ThreadUi } from "./threadTypes";
import { t } from "../../language/translate";

interface OpenRewind {
  readonly fromId: string;
  /** The person's message that returns to the composer; absent where there is none. */
  readonly prompt: string | undefined;
  readonly removedTurns: number | undefined;
  readonly files: RewindSheetProps["files"];
  readonly rollback?: "native" | "handoff";
  readonly busy: boolean;
  /** The Chat version the sheet was opened on; a rewind confirms only against it. */
  readonly folderlessThreadVersion?: number;
  readonly message?: string;
}

export interface ThreadTurnActionsInput {
  readonly transport: MobileRemoteTransport | undefined;
  readonly target: ThreadTarget | undefined;
  readonly guard: SelectedThreadGuard;
  readonly ui: ThreadUi;
  readonly gate: MutationGate;
  readonly prompt: string;
  readonly setPrompt: (prompt: string) => void;
  /** True while a turn of the thread starts, runs, or waits: nothing is offered then. */
  readonly turnLive: boolean;
  readonly refresh: () => Promise<unknown>;
  /** Opens the thread a fork made. */
  readonly onOpenThread: (row: MobileInboxRow) => void;
  readonly folderlessThread: FolderlessThreadView["thread"] | undefined;
  readonly folderThread: ThreadWithFolderGrant | undefined;
  readonly checkoutThread: ThreadWithCheckout | undefined;
  /**
   * Confirms a Code operation (such as an in-place file rewind below Full
   * access) on this phone. Absent on Read only and hub-introduced sessions.
   */
  readonly confirmCodeOperation?:
    | ((command: CodeOperationCommand) => Promise<string | undefined>)
    | undefined;
}

/**
 * Fork from here and Rewind to here on one message. The host decides every
 * effect and refuses what it will not do; the phone only names the point,
 * asks once with the host's preview, and puts the removed message back in the
 * composer. While a turn runs, or the host is stale, nothing is offered.
 */
export function useThreadTurnActions(input: ThreadTurnActionsInput) {
  const { transport, target, guard, ui, gate, turnLive } = input;
  const identity = target?.identity;
  const mode = target?.mode;
  const [open, setOpen] = useState<OpenRewind | undefined>();
  const [forking, setForking] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const promptRef = useRef(input.prompt);
  promptRef.current = input.prompt;

  useEffect(() => {
    setOpen(undefined);
    setForking(false);
    setNotice(undefined);
  }, [identity]);

  const canAct =
    transport !== undefined &&
    identity !== undefined &&
    gate.allowProductMutations &&
    !turnLive &&
    !forking;

  const fork = async (throughId: string) => {
    if (transport === undefined || identity === undefined) return;
    setNotice(undefined);
    setForking(true);
    const outcome = await runMutation({
      guard,
      identity,
      gate,
      ui,
      failure: t("The thread could not be forked. This thread is unchanged."),
      run: async () => {
        if (mode === THREAD_ROUTE.text && input.folderlessThread !== undefined) {
          return forkMobileFolderlessThread({
            transport,
            thread: input.folderlessThread,
            throughTurnId: throughId,
          });
        }
        if (mode === THREAD_ROUTE.folder && input.folderThread !== undefined) {
          return forkMobileFolderThread({
            transport,
            thread: input.folderThread,
            throughRequestId: throughId,
          });
        }
        if (mode === THREAD_ROUTE.checkout && input.checkoutThread !== undefined) {
          return forkMobileCheckoutThread({
            transport,
            sourceThreadId: String(input.checkoutThread.id),
            sourceTitle: input.checkoutThread.title,
            throughOperationId: throughId,
          });
        }
        return undefined;
      },
      onDone: (row) => {
        if (row !== undefined) input.onOpenThread(row);
      },
    });
    if (outcome !== "stale") setForking(false);
  };

  const openRewind = async (targets: MobileTurnTargets) => {
    const fromId = targets.rewindFromId;
    if (transport === undefined || identity === undefined || fromId === undefined) return;
    if (!gate.allowProductMutations) {
      ui.setError(gate.message);
      return;
    }
    setNotice(undefined);
    const base = {
      fromId,
      prompt: targets.rewindPrompt,
      busy: false,
      ...(input.folderlessThread === undefined
        ? {}
        : { folderlessThreadVersion: input.folderlessThread.version }),
    } as const;
    if (mode !== THREAD_ROUTE.checkout || input.checkoutThread === undefined) {
      setOpen({
        ...base,
        removedTurns: targets.removedTurns,
        files: { kind: "unavailable", reason: MOBILE_REWIND_NO_FILES_IN_THIS_MODE },
      });
      return;
    }
    const offer = mobileCodeRewindFilesOffer(input.checkoutThread.executionPolicy, {
      canConfirmOnPhone: input.confirmCodeOperation !== undefined,
    });
    if (offer.kind === "conversation-only") {
      setOpen({
        ...base,
        removedTurns: targets.removedTurns,
        files: { kind: "unavailable", reason: offer.reason },
      });
      return;
    }
    setOpen({ ...base, removedTurns: undefined, files: { kind: "loading" } });
    const checkoutThread = input.checkoutThread;
    const result = await guard.guarded(identity, () =>
      previewMobileCodeRewind(transport, {
        threadId: checkoutThread.id,
        checkoutId: checkoutThread.checkoutId,
        fromOperationId: fromId,
      }),
    );
    if (result.status === "stale") return;
    setOpen((current) => {
      if (current === undefined || current.fromId !== fromId) return current;
      if (result.status === "failed") {
        return {
          ...current,
          files: { kind: "unavailable", reason: t("The files could not be compared.") },
          message: failureMessage(result.cause, t("The rewind could not be previewed. Try again.")),
        };
      }
      return {
        ...current,
        removedTurns: result.value.removedTurns,
        rollback: result.value.rollback,
        files: result.value.files,
      };
    });
  };

  const confirmRewind = async (scope: MobileRewindScope, fileScope: RewindFileScope) => {
    const current = open;
    if (transport === undefined || identity === undefined || current === undefined) return;
    if (!gate.allowProductMutations) {
      setOpen({ ...current, message: gate.message });
      return;
    }
    // The sheet named the turns this rewind removes. If the conversation moved
    // since, the host would take the newer turns out unseen, so ask again.
    if (
      mode === THREAD_ROUTE.text &&
      current.folderlessThreadVersion !== undefined &&
      input.folderlessThread?.version !== current.folderlessThreadVersion
    ) {
      setOpen({
        ...current,
        message: t("The conversation changed while this was open. Close it and try again."),
      });
      return;
    }
    setOpen({ ...current, busy: true });
    const done =
      current.prompt === undefined ? MOBILE_COPY.rewindDone : MOBILE_COPY.rewindDoneReturned;
    const result = await guard.guarded(identity, async () => {
      if (mode === THREAD_ROUTE.text && input.folderlessThread !== undefined) {
        await rewindMobileFolderlessThread({
          transport,
          thread: input.folderlessThread,
          fromTurnId: current.fromId,
        });
        return { notice: done };
      }
      if (mode === THREAD_ROUTE.folder && input.folderThread !== undefined) {
        const rewound = await rewindMobileFolderThread({
          transport,
          threadId: String(input.folderThread.id),
          fromRequestId: current.fromId,
        });
        return { notice: done, prompt: rewound.prompt };
      }
      if (mode === THREAD_ROUTE.checkout && input.checkoutThread !== undefined) {
        const command = buildMobileCodeRewindCommand({
          threadId: input.checkoutThread.id,
          checkoutId: input.checkoutThread.checkoutId,
          fromOperationId: current.fromId,
          scope,
          ...(current.files.kind === "changes"
            ? { previewOperationId: current.files.previewOperationId, fileScope }
            : {}),
        });
        if (
          scope !== "conversation" &&
          decidesCodeEffectsByApproval(input.checkoutThread.executionPolicy)
        ) {
          if (input.confirmCodeOperation === undefined) {
            throw new Error(
              t("Putting files back needs confirmation on a directly paired device."),
            );
          }
          const approved = await input.confirmCodeOperation(command);
          if (approved === undefined) {
            return { cancelled: true as const };
          }
        }
        const rewound = await rewindMobileCheckoutThread(transport, { command });
        return {
          notice:
            rewound.scope === "files"
              ? MOBILE_COPY.rewindDoneFilesOnly
              : rewound.files === "restored"
                ? MOBILE_COPY.rewindDoneFiles
                : done,
        };
      }
      throw new Error("not a thread this phone can rewind");
    });
    if (result.status === "stale") return;
    if (result.status === "failed") {
      setOpen({
        ...current,
        busy: false,
        message: failureMessage(
          result.cause,
          t("The rewind did not report back. Refresh before assuming it did nothing."),
        ),
      });
      // The host may have moved on; read it again so the next try names real turns.
      void input.refresh();
      return;
    }
    if ("cancelled" in result.value) {
      setOpen({ ...current, busy: false, message: t("Nothing was rewound.") });
      return;
    }
    setOpen(undefined);
    setNotice(result.value.notice);
    // A message somebody else wrote is not the person's to edit, so none returns.
    if (scope !== "files" && current.prompt !== undefined) {
      const returned =
        ("prompt" in result.value ? result.value.prompt : undefined) ?? current.prompt;
      input.setPrompt(composerAfterRewind(returned, promptRef.current));
    }
    void input.refresh();
  };

  const forkRef = useRef(fork);
  forkRef.current = fork;
  const openRewindRef = useRef(openRewind);
  openRewindRef.current = openRewind;

  /** The two actions one message offers, or none where they cannot run. */
  const actionsFor = useCallback(
    (targets: MobileTurnTargets | undefined): ReadonlyArray<MessageActionItem> => {
      if (!canAct || targets === undefined) return [];
      const actions: MessageActionItem[] = [];
      const forkThroughId = targets.forkThroughId;
      if (forkThroughId !== undefined) {
        actions.push({
          id: "fork",
          label: MOBILE_COPY.forkFromHere,
          icon: "git-branch-outline",
          onPress: () => forkRef.current(forkThroughId),
        });
      }
      if (targets.rewindFromId !== undefined) {
        actions.push({
          id: "rewind",
          label: MOBILE_COPY.rewindToHere,
          icon: "arrow-undo-outline",
          onPress: () => openRewindRef.current(targets),
        });
      }
      return actions;
    },
    [canAct],
  );

  const sheet: RewindSheetProps = {
    visible: open !== undefined,
    onClose: () => setOpen(undefined),
    removedTurns: open?.removedTurns,
    returnsMessage: open?.prompt !== undefined,
    files: open?.files ?? { kind: "loading" },
    ...(open?.rollback === undefined ? {} : { rollback: open.rollback }),
    busy: open?.busy === true || forking,
    ...(open?.message === undefined ? {} : { message: open.message }),
    onRewind: (scope, fileScope) => void confirmRewind(scope, fileScope),
  };

  return { actionsFor, sheet, notice, forking };
}
