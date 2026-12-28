import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelMobileThreadWorkItem,
  completeMobileFolderlessFollowUp,
  completeMobileThreadWorkItem,
  decodeMobileModelOptionId,
  keepDeclaredModelOptionValues,
  interruptMobileFolderlessTurn,
  latestActiveFolderlessAttempt,
  latestRetryableFolderlessAttempt,
  latestUsageLimitedFolderlessAttempt,
  loadMobileFolderlessTail,
  loadMobileEarlierFolderlessTurns,
  MobileInboxFailure,
  prependFolderlessPage,
  retryMobileFolderlessTurn,
  sendMobileFolderlessTurn,
  type MobileFolderlessTail,
  type MobileModelOption,
} from "@octant/client-runtime";
import type {
  FolderlessThreadView,
  ProviderModelOptionValues,
  ThreadFollowUp,
  ThreadWorkItem,
} from "@octant/contracts";
import { folderlessSettingsToSend } from "../modelSettings";
import { runFolderlessEventLoop } from "./folderlessEventLoop";
import { modelOptionForThread } from "./pendingAttachments";
import { runLoad, runMutation, sendThenReload } from "./runMutation";
import type { RefreshOptions, ThreadHookInput } from "./threadTypes";
import { useRecentThread } from "./useRecentThread";
import { useThreadAttachments } from "./useThreadAttachments";
import { t } from "../../language/translate";

export interface FolderlessModelChoice {
  readonly selectedId: string;
  readonly values: ProviderModelOptionValues | undefined;
}

/**
 * The selected text thread. `focusTurnId` is a message search hit's turn: when
 * it is older than the newest window, earlier pages are read until it is held,
 * so the screen lands on it as it did when the phone read the whole thread.
 */
export function useFolderlessThread(
  input: ThreadHookInput & {
    readonly modelOptions: ReadonlyArray<MobileModelOption>;
    readonly modelSession?: string | undefined;
    readonly toolsOff?: boolean;
    readonly focusTurnId?: string;
  },
) {
  const { transport, target, guard, ui, gate, prompt, setPrompt, modelOptions, typedScope } = input;
  const { focusTurnId, sideChatReturns } = input;
  const identity = target?.identity;
  const threadId = target?.threadId;
  const enabled = target?.mode === THREAD_ROUTE.text;
  const [loaded, setLoaded] = useState<
    { readonly identity: string; readonly view: FolderlessThreadView } | undefined
  >();
  // The reset effect runs after render. Another computer can have the same
  // thread ID without sharing either this history or its Tools off choice.
  const liveView =
    loaded !== undefined &&
    loaded.identity === identity &&
    String(loaded.view.thread.id) === threadId
      ? loaded.view
      : undefined;
  const [liveHasEarlier, setHasEarlierState] = useState(false);
  const recent = useRecentThread(
    input,
    liveView && { mode: THREAD_ROUTE.text, view: liveView, hasEarlier: liveHasEarlier },
  );
  const held = recent?.mode === THREAD_ROUTE.text ? recent : undefined;
  const view = liveView ?? held?.view;
  const hasEarlier = held?.hasEarlier ?? liveHasEarlier;
  const toolsOff = input.toolsOff === true || view?.thread.toolsOff === true;
  const viewRef = useRef(view);
  viewRef.current = view;
  // Whether the thread holds turns before the oldest one on the phone, and how
  // a Load earlier is going. A host without the window read answers the whole
  // thread, which has none.
  const hasEarlierRef = useRef(hasEarlier);
  hasEarlierRef.current = hasEarlier;
  // Set at once, like the view, so a read that lands before the next render
  // joins against what the phone holds now.
  const setHasEarlier = useCallback((next: boolean) => {
    hasEarlierRef.current = next;
    setHasEarlierState(next);
  }, []);
  const [earlier, setEarlier] = useState<"idle" | "loading" | "failed">("idle");
  // The last event the view on the screen holds, once the computer has answered.
  const liveSequence = useRef<number | undefined>(undefined);
  // The loop reads the view back through the ref, so a change sets it at once
  // instead of waiting for the next render.
  const showView = useCallback(
    (next: FolderlessThreadView) => {
      if (identity === undefined) return;
      viewRef.current = next;
      liveSequence.current = next.lastSequence;
      setLoaded({ identity, view: next });
    },
    [identity],
  );
  const applyTail = useCallback(
    (tail: MobileFolderlessTail) => {
      // Frames that came while the window was on its way are already shown, and
      // the stream will not bring them again. A window that lacks them is old.
      const shown = liveSequence.current;
      if (shown !== undefined && tail.view.lastSequence < shown) return;
      showView(tail.view);
      setHasEarlier(tail.hasEarlier);
    },
    [setHasEarlier, showView],
  );
  // What the phone holds when a newest window arrives: a Load earlier or a
  // frame may have changed it since the window was asked for.
  const heldNow = useCallback(() => {
    const current = viewRef.current;
    return current === undefined ? undefined : { view: current, hasEarlier: hasEarlierRef.current };
  }, []);
  // The newest window, joined onto the earlier pages already loaded.
  const readTail = useCallback(() => {
    if (transport === undefined || threadId === undefined) {
      return Promise.reject(new Error("No thread selected."));
    }
    return loadMobileFolderlessTail(transport, threadId, heldNow);
  }, [heldNow, threadId, transport]);
  const [toolsChanged, setToolsChanged] = useState(false);
  const attachments = useThreadAttachments(THREAD_ROUTE.text, {
    ...input,
    target: toolsOff ? undefined : target,
    // Until the Chat is read, whether it takes files is not known; what waits
    // on the phone is checked when the computer is back.
    unread: !liveView,
  });
  const pendingAttachments = attachments.pending;
  const [modelOptionId, setModelOptionIdState] = useState<string | undefined>();
  // The person's own choice of the model's settings; absent, the thread's own apply.
  const [chosenValues, setChosenValues] = useState<ProviderModelOptionValues | undefined>();
  const [reconnecting, setReconnecting] = useState(false);
  const hasView = liveView !== undefined;

  const activeAttempt = view === undefined ? undefined : latestActiveFolderlessAttempt(view);
  const retryableAttempt = view === undefined ? undefined : latestRetryableFolderlessAttempt(view);
  const usageLimitedAttempt =
    view === undefined ? undefined : latestUsageLimitedFolderlessAttempt(view);

  useEffect(() => {
    liveSequence.current = undefined;
    setLoaded(undefined);
    setHasEarlier(held?.hasEarlier ?? false);
    setEarlier("idle");
    setToolsChanged(false);
    setReconnecting(false);
  }, [identity]);

  useEffect(() => {
    setModelOptionIdState(undefined);
    setChosenValues(undefined);
  }, [identity, transport, input.modelSession]);

  // Matching the thread's model is its own step, not part of the reload: a
  // reload keyed on the model list wiped a just-picked attachment.
  const loadedProvider = view === undefined ? undefined : String(view.thread.providerInstanceId);
  const loadedModel = view === undefined ? undefined : String(view.thread.modelId);
  useEffect(() => {
    if (loadedProvider === undefined || loadedModel === undefined) return;
    const match = modelOptionForThread(modelOptions, {
      providerInstanceId: loadedProvider,
      modelId: loadedModel,
    });
    if (match !== undefined) setModelOptionIdState(match.id);
  }, [loadedModel, loadedProvider, modelOptions, transport, input.modelSession]);

  // A value the newly chosen model does not declare would make the host refuse
  // the change, so choosing a model drops what it does not offer.
  const selectedSettings = modelOptions.find((option) => option.id === modelOptionId)?.settings;
  const modelOptionValues = keepDeclaredModelOptionValues(
    selectedSettings,
    chosenValues ?? view?.thread.modelOptionValues,
  );
  const setModelOptionId = (id: string) => {
    if (toolsOff) return;
    setModelOptionIdState(id);
    const next = modelOptions.find((option) => option.id === id);
    setChosenValues((previous) =>
      previous === undefined ? undefined : keepDeclaredModelOptionValues(next?.settings, previous),
    );
  };
  const setModelOptionValue = (optionId: string, value: string | undefined) => {
    if (toolsOff) return;
    const rest = Object.fromEntries(
      Object.entries(modelOptionValues).filter(([id]) => id !== optionId),
    );
    setChosenValues(value === undefined ? rest : { ...rest, [optionId]: value });
  };

  const refresh = useCallback(
    async (options?: RefreshOptions) => {
      if (!enabled || transport === undefined || identity === undefined || threadId === undefined) {
        return;
      }
      const result = await runLoad({
        guard,
        identity,
        quiet: options?.quiet === true,
        ui,
        failure: t("Could not load the thread."),
        load: readTail,
        onLoaded: applyTail,
        onFailed: () => undefined,
      });
      if (result === "failed") return "failed" as const;
    },
    [applyTail, enabled, guard, identity, readTail, threadId, transport, ui],
  );

  // A quiet thread's streams are opened ever less often, so a reply that starts
  // during that wait ends it: its first words would otherwise wait it out.
  const wakeLoop = useRef<() => void>(undefined);
  const runningKey =
    activeAttempt === undefined || activeAttempt.usageLimit !== undefined
      ? undefined
      : `${String(activeAttempt.id)}:${activeAttempt.outcome}`;
  useEffect(() => {
    if (runningKey !== undefined) wakeLoop.current?.();
  }, [runningKey]);

  // The loop starts once the view exists, so it needs no polling timer to wait for it.
  useEffect(() => {
    const start = viewRef.current;
    if (!enabled || !hasView || start === undefined) return;
    if (transport === undefined || identity === undefined || threadId === undefined) return;
    const controller = new AbortController();
    void runFolderlessEventLoop({
      transport,
      threadId,
      view: () => viewRef.current ?? start,
      reread: async () => {
        const tail = await loadMobileFolderlessTail(transport, threadId, heldNow);
        if (guard.isSelected(identity)) {
          setHasEarlier(tail.hasEarlier);
          ui.setLoadError?.(undefined);
        }
        return tail.view;
      },
      signal: controller.signal,
      onView: (next) => {
        if (guard.isSelected(identity)) showView(next);
      },
      onReconnecting: (value) => {
        if (guard.isSelected(identity)) setReconnecting(value);
      },
      onRest: (wake) => {
        wakeLoop.current = wake;
        return () => {
          if (wakeLoop.current === wake) wakeLoop.current = undefined;
        };
      },
    });
    return () => controller.abort();
  }, [
    enabled,
    guard,
    hasView,
    heldNow,
    identity,
    setHasEarlier,
    showView,
    threadId,
    transport,
    ui,
  ]);

  const mutateView = (failure: string, run: () => Promise<unknown>) => {
    if (
      toolsOff ||
      held !== undefined ||
      !enabled ||
      transport === undefined ||
      view === undefined ||
      identity === undefined
    ) {
      return Promise.resolve(undefined);
    }
    return runMutation({
      guard,
      identity,
      gate,
      ui,
      failure,
      run: async () => {
        await run();
        return readTail();
      },
      onDone: applyTail,
    });
  };

  // The model and settings the person chose that the thread does not run yet:
  // they go with the next message sent, never with one that waits in the queue.
  const chosenChange = (() => {
    if (toolsOff || held || view === undefined) return undefined;
    const decoded =
      modelOptionId === undefined ? undefined : decodeMobileModelOptionId(modelOptionId);
    const needsChange =
      decoded !== undefined &&
      (decoded.providerInstanceId !== String(view.thread.providerInstanceId) ||
        decoded.modelId !== String(view.thread.modelId));
    const settingsToSend = folderlessSettingsToSend({
      settings: selectedSettings,
      chosen: chosenValues,
      thread: view.thread.modelOptionValues,
    });
    return { decoded, needsChange, settingsToSend };
  })();
  const choiceWaits =
    chosenChange !== undefined &&
    (chosenChange.needsChange || chosenChange.settingsToSend !== undefined);

  // Carry only what the person chose. Restoring the host's old settings as a
  // local edit would undo a change made on another device on the next send.
  const modelChoice =
    choiceWaits && modelOptionId !== undefined
      ? { selectedId: modelOptionId, values: chosenValues }
      : undefined;
  const restoreModelChoice = (choice: FolderlessModelChoice) => {
    if (toolsOff) return;
    const model = modelOptions.find((option) => option.id === choice.selectedId);
    if (!model) return;
    setModelOptionIdState(model.id);
    setChosenValues(
      choice.values === undefined
        ? undefined
        : keepDeclaredModelOptionValues(model.settings, choice.values),
    );
  };

  const send = async (options?: { readonly toolCatalogHandoff?: boolean }) => {
    // Read now, before anything is awaited: the claim is of the text being sent.
    const typedClaim = typedClaimFor(typedScope, prompt);
    if (
      !enabled ||
      transport === undefined ||
      view === undefined ||
      identity === undefined ||
      chosenChange === undefined
    )
      return;
    const { decoded, needsChange, settingsToSend } = chosenChange;
    const valuesChanged = settingsToSend !== undefined;
    setToolsChanged(false);
    return runMutation({
      guard,
      identity,
      gate,
      ui,
      failure: t("Follow-up failed."),
      run: async () => {
        try {
          return await sendThenReload({
            send: () =>
              sendMobileFolderlessTurn({
                transport,
                threadId: view.thread.id,
                expectedVersion: view.thread.version,
                prompt,
                ...typedClaim,
                ...(pendingAttachments.length > 0
                  ? { attachmentIds: pendingAttachments.map((item) => item.id) }
                  : {}),
                ...(sideChatReturns === undefined ? {} : { sideChatReturns }),
                ...((needsChange || valuesChanged) && decoded !== undefined
                  ? { providerInstanceId: decoded.providerInstanceId, modelId: decoded.modelId }
                  : {}),
                ...(settingsToSend !== undefined && decoded !== undefined
                  ? { modelOptionValues: settingsToSend }
                  : {}),
                ...(options?.toolCatalogHandoff === true ? { toolCatalogHandoff: true } : {}),
              }),
            onSent: () => {
              if (!guard.isSelected(identity)) return;
              setPrompt("");
              setToolsChanged(false);
              attachments.sent();
              // The host has the choice now; from here its values are the thread's.
              setChosenValues(undefined);
            },
            reload: readTail,
          });
        } catch (cause) {
          if (cause instanceof MobileInboxFailure && cause.category === "tools-changed") {
            setToolsChanged(true);
            return undefined;
          }
          throw cause;
        }
      },
      onDone: (next) => {
        // The sent turn stays on screen until the reload shows it.
        if (next !== undefined) applyTail(next);
      },
    });
  };

  const stop = async () => {
    if (transport === undefined || view === undefined || activeAttempt === undefined) return;
    await mutateView(t("Stop failed."), () =>
      interruptMobileFolderlessTurn({
        transport,
        threadId: view.thread.id,
        expectedVersion: view.thread.version,
        turnId: String(activeAttempt.turnId),
        attemptId: String(activeAttempt.id),
      }),
    );
  };

  const retry = async () => {
    if (transport === undefined || view === undefined || retryableAttempt === undefined) return;
    await mutateView(t("Retry failed."), () =>
      retryMobileFolderlessTurn({
        transport,
        threadId: view.thread.id,
        expectedVersion: view.thread.version,
        turnId: String(retryableAttempt.turnId),
        attemptId: String(retryableAttempt.id),
      }),
    );
  };

  const completeWorkItem = (item: ThreadWorkItem) => {
    if (transport === undefined || view === undefined) return;
    void mutateView(t("Could not complete the work item."), () =>
      completeMobileThreadWorkItem({
        transport,
        threadId: String(view.thread.id),
        expectedVersion: view.workListVersion,
        itemId: String(item.id),
      }),
    );
  };

  const cancelWorkItem = (item: ThreadWorkItem) => {
    if (transport === undefined || view === undefined) return;
    void mutateView(t("Could not cancel the work item."), () =>
      cancelMobileThreadWorkItem({
        transport,
        threadId: String(view.thread.id),
        expectedVersion: view.workListVersion,
        itemId: String(item.id),
      }),
    );
  };

  /** Put the page before the oldest turn on the phone above the turns it holds. */
  const loadEarlier = async () => {
    const oldest = view?.turns[0];
    if (!enabled || transport === undefined || identity === undefined || oldest === undefined)
      return;
    if (threadId === undefined || earlier === "loading") return;
    setEarlier("loading");
    try {
      const loadedPage = await loadMobileEarlierFolderlessTurns(
        transport,
        threadId,
        String(oldest.id),
      );
      if (!guard.isSelected(identity)) return;
      const current = viewRef.current;
      // A newest read that replaced this run while the page loaded makes the page foreign.
      if (current === undefined || String(current.turns[0]?.id ?? "") !== String(oldest.id)) {
        setEarlier("idle");
        return;
      }
      showView(prependFolderlessPage(current, loadedPage.page));
      setHasEarlier(loadedPage.hasEarlier);
      setEarlier("idle");
    } catch {
      if (guard.isSelected(identity)) setEarlier("failed");
    }
  };

  // Each page that lands changes the view, which asks for the next page until
  // the hit's turn is held, the thread has no earlier turns, a read fails, or
  // a page brings no turns. Without that last stop, a host that answered an
  // empty page while still reporting earlier turns would be asked forever.
  const loadEarlierRef = useRef(loadEarlier);
  loadEarlierRef.current = loadEarlier;
  const focusPagedAtRef = useRef<{ readonly key: string; readonly held: number } | undefined>(
    undefined,
  );
  useEffect(() => {
    if (!hasView || focusTurnId === undefined || view === undefined || !hasEarlier) return;
    if (earlier !== "idle") return;
    if (view.turns.some((turn) => String(turn.id) === focusTurnId)) {
      focusPagedAtRef.current = undefined;
      return;
    }
    const key = `${String(threadId)}:${focusTurnId}`;
    const pagedAt = focusPagedAtRef.current;
    if (pagedAt !== undefined && pagedAt.key === key && view.turns.length <= pagedAt.held) return;
    focusPagedAtRef.current = { key, held: view.turns.length };
    void loadEarlierRef.current();
  }, [earlier, focusTurnId, hasEarlier, hasView, threadId, view]);

  const completeFollowUp = (followUp: ThreadFollowUp) => {
    if (transport === undefined || view === undefined) return;
    void mutateView(t("Could not complete the follow-up."), () =>
      completeMobileFolderlessFollowUp({
        transport,
        threadId: String(view.thread.id),
        expectedVersion: view.followUpVersion,
        acknowledgedThroughSequence: followUp.triggerSequence,
      }),
    );
  };

  return {
    view,
    fromMemory: held !== undefined,
    activeAttempt,
    retryableAttempt,
    usageLimitedAttempt,
    toolsChanged,
    pendingAttachments,
    modelOptionId,
    modelChoice,
    restoreModelChoice,
    setModelOptionId,
    modelOptionValues,
    setModelOptionValue,
    choiceWaits,
    reconnecting,
    hasEarlier,
    earlier,
    loadEarlier,
    refresh,
    attach: attachments.attach,
    pasteImage: attachments.pasteImage,
    receiveStagedAttachments: attachments.receiveStaged,
    removeAttachment: attachments.remove,
    attachmentsSent: attachments.sent,
    whileFilesKept: attachments.whileKept,
    send,
    stop,
    retry,
    completeWorkItem,
    cancelWorkItem,
    completeFollowUp,
  };
}
