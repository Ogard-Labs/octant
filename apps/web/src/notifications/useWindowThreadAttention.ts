import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useMemo } from "react";
import { decisionWakeTimes, windowWaitingThreads } from "../decisions/decisionAccess";
import type { OtherComputerAsk } from "../home/sections/reads/sources";
import type { PendingRequestRead } from "../pendingRequests/usePendingRequests";
import { useSnoozeClock } from "../polling/useSnoozeClock";
import {
  collectThreadAttention,
  indexThreadAttention,
  type ThreadAttentionSources,
} from "./collectThreadAttention";
import { nextWaitingThread, waitingThreadKey, type PairedWaitingRow } from "./nextWaitingThread";
import { inboxThreadKey, type ThreadAttentionSignal } from "./threadAttention";
import {
  useThreadAttentionNotifications,
  type ThreadAttentionNotificationsInput,
} from "./useThreadAttentionNotifications";

interface WindowAttentionInput extends ThreadAttentionSources {
  readonly hostBridge: ThreadAttentionNotificationsInput["hostBridge"];
  readonly pending: PendingRequestRead;
  readonly paired: readonly OtherComputerAsk[];
  readonly pairedWaitsWithoutDetails?: readonly PairedWaitingRow[];
  readonly loadedSources: readonly ThreadAttentionSignal["source"][];
  readonly currentThreadKey: string | undefined;
  readonly currentPaired?:
    | {
        readonly hostId: string;
        readonly threadId: string;
        readonly covered: boolean;
      }
    | undefined;
  readonly visible:
    | { readonly mode: ThreadAttentionSignal["source"]; readonly threadId: string }
    | undefined;
}

/** The current thread sets the keyboard position. Only a thread actually
 * visible in the window can answer its own notifications. */
export function useWindowThreadAttention(input: WindowAttentionInput) {
  const {
    folderlessThreads,
    folderThreads,
    checkoutThreads,
    checkoutProviderRequestsByThreadId,
    pending,
    paired,
    pairedWaitsWithoutDetails,
    currentThreadKey,
    currentPaired,
  } = input;
  const index = useMemo(
    () =>
      indexThreadAttention({
        folderlessThreads,
        folderThreads,
        checkoutThreads,
        ...(checkoutProviderRequestsByThreadId === undefined
          ? {}
          : { checkoutProviderRequestsByThreadId }),
      }),
    [folderlessThreads, folderThreads, checkoutThreads, checkoutProviderRequestsByThreadId],
  );

  const wakeTimes = useMemo(
    () => [...index.wakeTimes, ...decisionWakeTimes(pending, paired)],
    [index, pending, paired],
  );
  const snoozeClockNow = useSnoozeClock(wakeTimes);
  const { signals, stops, failed } = useMemo(
    () => collectThreadAttention(index, snoozeClockNow.getTime()),
    [index, snoozeClockNow],
  );
  const cursor = currentPaired
    ? waitingThreadKey({ ...currentPaired, source: THREAD_ROUTE.checkout })
    : currentThreadKey;
  const visibleKey = currentPaired
    ? currentPaired.covered
      ? undefined
      : cursor
    : input.visible && inboxThreadKey(input.visible);
  const waiting = useMemo(
    () =>
      windowWaitingThreads(
        pending,
        signals,
        snoozeClockNow.getTime(),
        paired,
        visibleKey,
        pairedWaitsWithoutDetails,
      ),
    [pending, signals, snoozeClockNow, paired, visibleKey, pairedWaitsWithoutDetails],
  );
  const nextWaiting = useMemo(
    () =>
      nextWaitingThread(waiting.signals, cursor, failed, waiting.pairedTargets, {
        requestTimes: waiting.requestTimes,
        activityTimes: index.activityTimes,
      }),
    [waiting, cursor, failed, index.activityTimes],
  );
  const attentionNotifications = useThreadAttentionNotifications({
    ...(input.hostBridge === undefined ? {} : { hostBridge: input.hostBridge }),
    signals: waiting.notificationSignals,
    stops,
    waitingThreads: waiting,
    ...(visibleKey === undefined ? {} : { watchedThreadKey: visibleKey }),
    loadedSources: input.loadedSources,
  });
  return {
    attentionSignals: waiting.notificationSignals,
    attentionNotifications,
    waitingCount: attentionNotifications.badgeCount,
    pairedWaiting: waiting.pairedWaiting,
    unlistedWaiting: waiting.unlistedWaiting,
    nextWaiting:
      nextWaiting && waitingThreadKey(nextWaiting) === visibleKey ? undefined : nextWaiting,
    snoozeClockNow,
  };
}
