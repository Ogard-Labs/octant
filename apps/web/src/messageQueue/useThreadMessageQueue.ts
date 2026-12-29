import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { samePollingData } from "../polling/samePollingData";
import {
  decodeMentionableThreadId,
  decodeThreadMessageQueueCommand,
  type ThreadMessageQueueCommand,
  type ThreadMessageQueuePayload,
  type ThreadMessageQueueResult,
  type ThreadMessageQueueScope,
  type ThreadMessageQueueSnapshot,
} from "@octant/contracts";
import {
  createThreadMessageQueueClient,
  type ThreadMessageQueueClient,
} from "./threadMessageQueueClient";

import { documentIsVisible } from "../polling/documentVisibility";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import {
  queueDraftDigest,
  readQueueReceipts,
  saveQueueReceipt,
  removeQueueReceipt,
  type QueueReceipt,
} from "./threadMessageQueueReceipts";

interface QueueDraft {
  readonly text: string;
  readonly revision: number;
}
interface LiveQueueDraft extends QueueDraft {
  readonly clear: () => void;
}

type QueueChange =
  | { readonly kind: "dismiss-question"; readonly questionId: string }
  | {
      readonly kind: "enqueue";
      readonly questionId: string;
      readonly messageId: string;
      readonly payload: ThreadMessageQueuePayload;
    }
  | {
      readonly kind: "edit";
      readonly messageId: string;
      readonly prompt: string;
      /** The person's own typing left this text, as the same claim a send makes. */
      readonly typedByPerson?: true;
      readonly expectedVersion?: ThreadMessageQueueSnapshot["version"];
    }
  | { readonly kind: "remove" | "send-now"; readonly messageId: string }
  | { readonly kind: "reorder"; readonly messageIds: ReadonlyArray<string> }
  | { readonly kind: "pause" | "resume" };
export type QueueAcknowledgment = "accepted" | "refused" | "unknown";
interface PendingCommand {
  readonly receipt: QueueReceipt;
  readonly accepted?: () => void;
  readonly onRefused?: () => void | Promise<void>;
  readonly draft?: QueueDraft;
  readonly recoveredRevision?: number;
}
interface ReceiptSettlement {
  readonly ack: QueueAcknowledgment;
  readonly receipt: QueueReceipt;
  readonly result?: ThreadMessageQueueResult | undefined;
  readonly notice?: string | undefined;
  readonly keepUncertain: boolean;
  readonly receiptRemoved: boolean;
  readonly draftCleared: boolean;
  readonly alreadyRefused: boolean;
}
interface LiveSubmitterOwner {
  readonly onAccepted?: () => void;
  readonly onRefused?: () => void | Promise<void>;
  readonly onSettled: (settlement: ReceiptSettlement) => void;
}

const MAX_TRACKED_RECEIPTS = 500;
// Coordinates receipt settlement across concurrently mounted queue consumers
// for the same host, scope, and request identity so retries serialize rather
// than issuing duplicate executions or duplicate/erroneous refusal cleanups.
const inFlightSettlements = new Map<string, Promise<ReceiptSettlement>>();
const refusalCleanupClaimed = new Set<string>();
const settledReceipts = new Map<string, QueueAcknowledgment>();
// Tracks mounted submitter owners by receipt identity so any consumer settling
// a receipt releases the live owner's local claim (or runs its acceptance
// callback) instead of invoking orphan host-side attachment discard.
const liveSubmitters = new Map<string, LiveSubmitterOwner>();

function receiptIdentity(receipt: QueueReceipt): string {
  const { mode, threadId } = receipt.command.scope;
  return `${encodeURIComponent(receipt.host)}:${mode}:${String(threadId)}:${String(receipt.command.requestId)}`;
}

function registerLiveSubmitter(id: string, owner: LiveSubmitterOwner): void {
  if (liveSubmitters.size >= MAX_TRACKED_RECEIPTS && !liveSubmitters.has(id)) {
    const oldest = liveSubmitters.keys().next().value;
    if (oldest !== undefined) liveSubmitters.delete(oldest);
  }
  liveSubmitters.set(id, owner);
}

function unregisterLiveSubmitter(id: string, owner: LiveSubmitterOwner): void {
  if (liveSubmitters.get(id) === owner) {
    liveSubmitters.delete(id);
  }
}

function recordRefusalCleanup(id: string): void {
  if (refusalCleanupClaimed.size >= MAX_TRACKED_RECEIPTS && !refusalCleanupClaimed.has(id)) {
    const oldest = refusalCleanupClaimed.values().next().value;
    if (oldest !== undefined) refusalCleanupClaimed.delete(oldest);
  }
  refusalCleanupClaimed.add(id);
}

function recordSettledReceipt(id: string, ack: QueueAcknowledgment): void {
  if (settledReceipts.size >= MAX_TRACKED_RECEIPTS && !settledReceipts.has(id)) {
    const oldest = settledReceipts.keys().next().value;
    if (oldest !== undefined) settledReceipts.delete(oldest);
  }
  settledReceipts.set(id, ack);
}

async function runRefusalCleanupOnce(
  id: string,
  callback: (() => void | Promise<void>) | undefined,
): Promise<void> {
  if (callback === undefined || refusalCleanupClaimed.has(id)) return;
  recordRefusalCleanup(id);
  await callback();
}

function notifyAccepted(id: string, fallbackAccepted: (() => void) | undefined): void {
  const liveOwner = liveSubmitters.get(id);
  if (liveOwner !== undefined) {
    liveOwner.onAccepted?.();
    return;
  }
  fallbackAccepted?.();
}

async function settleRefusal(
  id: string,
  fallbackOnRefused: (() => void | Promise<void>) | undefined,
): Promise<void> {
  const liveOwner = liveSubmitters.get(id);
  if (liveOwner !== undefined) {
    if (liveOwner.onRefused !== undefined) {
      await runRefusalCleanupOnce(id, liveOwner.onRefused);
    } else {
      recordRefusalCleanup(id);
    }
    return;
  }
  await runRefusalCleanupOnce(id, fallbackOnRefused);
}

function settlementNotice(
  command: ThreadMessageQueueCommand,
  result: ThreadMessageQueueResult | undefined,
): string | undefined {
  if (result?.status === "refused") {
    return (
      result.message ??
      `This computer refused this queue change: ${result.reason.replaceAll("-", " ")}.`
    );
  }
  if (result?.status === "conflict") {
    return "The queue changed in another window. Review it and try again; your draft is kept.";
  }
  if (
    result?.status === "applied" &&
    command.kind === "enqueue" &&
    command.timing === "next-turn" &&
    result.snapshot.items.some(
      (item) =>
        String(item.messageId) === String(command.messageId) && item.waitsForNextTurn !== true,
    )
  ) {
    return "This computer cannot keep a message for the next turn, so this one may steer the running turn.";
  }
  return undefined;
}
export interface ThreadMessageQueue {
  readonly client?: ThreadMessageQueueClient | undefined;
  readonly snapshot: ThreadMessageQueueSnapshot | undefined;
  readonly available: boolean;
  readonly busy: boolean;
  readonly uncertain: boolean;
  readonly message: string | undefined;
  readonly enqueue: (
    payload: ThreadMessageQueuePayload,
    accepted?: (messageId: string) => void,
    onRefused?: () => void | Promise<void>,
    draft?: QueueDraft,
    /** `next-turn`: the person chose Queue, so it never steers the running turn. */
    timing?: "next-turn",
  ) => Promise<QueueAcknowledgment>;
  readonly change: (change: QueueChange) => Promise<QueueAcknowledgment>;
  readonly refresh: () => Promise<void>;
  readonly retry: () => Promise<void>;
}

export function useThreadMessageQueue(options: {
  readonly hostId?: string | undefined;
  readonly draft?: LiveQueueDraft;
  readonly onRecoveredRefused?: (command: ThreadMessageQueueCommand) => void | Promise<void>;
  readonly mode: ThreadMessageQueueScope["mode"];
  readonly threadId: string | undefined;
  readonly serverUrl?: string | undefined;
  readonly windowCapability?: string | undefined;
  readonly client?: ThreadMessageQueueClient | undefined;
}): ThreadMessageQueue {
  const { mode, threadId, serverUrl, windowCapability } = options;
  const host = options.hostId ?? "local";
  const live = useRef(options);
  live.current = options;
  const client = useMemo(
    () =>
      options.client ??
      (serverUrl === undefined || windowCapability === undefined
        ? undefined
        : createThreadMessageQueueClient({ serverUrl, windowCapability })),
    [options.client, serverUrl, windowCapability],
  );
  const scope = useMemo(
    (): ThreadMessageQueueScope | undefined =>
      threadId === undefined
        ? undefined
        : {
            mode,
            threadId: decodeMentionableThreadId(threadId),
          },
    [host, mode, threadId],
  );
  const [snapshot, setSnapshot] = useState<ThreadMessageQueueSnapshot>();
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [message, setMessage] = useState<string>();
  const current = useRef<ThreadMessageQueueSnapshot | undefined>(undefined);
  const active = useRef(scope);
  active.current = scope;
  const working = useRef(false);
  const pending = useRef<PendingCommand | undefined>(undefined);
  const ownedReceipts = useRef(new Map<string, LiveSubmitterOwner>());
  const apply = useCallback(
    (next: ThreadMessageQueueSnapshot) => {
      if (
        active.current !== scope ||
        next.scope.mode !== scope?.mode ||
        String(next.scope.threadId) !== String(scope.threadId)
      )
        return;
      if (current.current !== undefined) {
        if (next.version < current.current.version) return;
        if (samePollingData(current.current, next)) return;
      }
      current.current = next;
      setSnapshot(next);
    },
    [scope],
  );
  const recover = useCallback(() => {
    if (scope === undefined || working.current) return;
    const stored = readQueueReceipts(host, scope);
    if (stored.status === "unavailable") {
      setUncertain(true);
      setMessage("Queue recovery storage is unavailable. No new message can be submitted safely.");
      return;
    }
    const first = stored.receipts[0];
    if (first === undefined) {
      if (pending.current !== undefined) {
        const staleId = receiptIdentity(pending.current.receipt);
        const owner = ownedReceipts.current.get(staleId);
        if (owner !== undefined) {
          ownedReceipts.current.delete(staleId);
          unregisterLiveSubmitter(staleId, owner);
        }
      }
      pending.current = undefined;
      setUncertain(false);
      return;
    }
    if (pending.current?.receipt.command.requestId !== first.command.requestId) {
      const onRefused = live.current.onRecoveredRefused;
      let settled = false;
      pending.current = {
        receipt: first,
        ...(live.current.draft === undefined
          ? {}
          : { recoveredRevision: live.current.draft.revision }),
        ...(onRefused === undefined
          ? {}
          : {
              onRefused: async () => {
                if (settled) return;
                settled = true;
                await onRefused(first.command);
              },
            }),
      };
    }
    setUncertain(true);
    setMessage(
      "An earlier queue change needs confirmation. Check queue before adding another message; your draft is kept.",
    );
  }, [host, scope]);
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      if (client === undefined || scope === undefined) return;
      recover();
      try {
        const next = await client.read(scope);
        if (signal?.aborted === true || active.current !== scope) return;
        apply(next);
        setAvailable(true);
      } catch {
        if (signal?.aborted !== true && active.current === scope) setAvailable(false);
      }
    },
    [apply, client, recover, scope],
  );
  useEffect(() => {
    active.current = scope;
    current.current = undefined;
    pending.current = undefined;
    working.current = false;
    setSnapshot(undefined);
    setAvailable(false);
    setBusy(false);
    setUncertain(false);
    setMessage(undefined);
    return () => {
      for (const [id, owner] of ownedReceipts.current) {
        unregisterLiveSubmitter(id, owner);
      }
      ownedReceipts.current.clear();
      if (active.current === scope) active.current = undefined;
    };
  }, [scope]);
  useEffect(() => {
    if (client === undefined) {
      current.current = undefined;
      setSnapshot(undefined);
      setAvailable(false);
      return;
    }
    // Visibility recovery belongs to useVisibleRefresh; focus and storage
    // stay here because they are queue-specific wake sources.
    const reconnect = () => {
      if (documentIsVisible()) void refresh();
    };
    window.addEventListener("focus", reconnect);
    window.addEventListener("storage", reconnect);
    return () => {
      window.removeEventListener("focus", reconnect);
      window.removeEventListener("storage", reconnect);
    };
  }, [client, refresh]);
  const queueRevision = useThreadActivityRevision("threadMessageQueue");
  const refreshWithSignal = useCallback(async (signal: AbortSignal) => refresh(signal), [refresh]);
  useVisibleRefresh(
    refreshWithSignal,
    queueRevision,
    queueRevision === undefined ? 3_000 : THREAD_ACTIVITY_RECOVERY_MS,
  );

  const execute = useCallback(
    async (request: PendingCommand, fresh = false): Promise<QueueAcknowledgment> => {
      if (client === undefined || working.current || scope === undefined) {
        if (fresh) await request.onRefused?.();
        return "refused";
      }
      working.current = true;
      setBusy(true);
      let receipt = request.receipt;
      const keepUncertain = (notice: string, updated: QueueReceipt = receipt) => {
        if (active.current !== scope) return;
        pending.current = { ...request, receipt: updated };
        setUncertain(true);
        setMessage(notice);
      };
      const maybeClearRecoveredDraft = async (settled: QueueReceipt): Promise<boolean> => {
        if (
          active.current !== scope ||
          request.accepted !== undefined ||
          settled.draftDigest === undefined ||
          settled.draftChanged
        ) {
          return false;
        }
        const draft = live.current.draft;
        if (
          draft !== undefined &&
          draft.revision === request.recoveredRevision &&
          (await queueDraftDigest(draft.text)) === settled.draftDigest &&
          active.current === scope &&
          live.current.draft?.revision === draft.revision &&
          live.current.draft.text === draft.text
        ) {
          draft.clear();
          return true;
        }
        return false;
      };
      try {
        if (!fresh) {
          const id = receiptIdentity(receipt);
          const shared = inFlightSettlements.get(id);
          if (shared !== undefined) {
            const settlement = await shared;
            if (settlement.keepUncertain) {
              if (settlement.notice !== undefined) {
                keepUncertain(settlement.notice, settlement.receipt);
              }
              return settlement.ack;
            }
            if (settlement.ack === "accepted") {
              notifyAccepted(id, request.accepted);
              if (active.current !== scope) return "accepted";
              if (!settlement.draftCleared) {
                await maybeClearRecoveredDraft(settlement.receipt);
              }
              if (!settlement.receiptRemoved) {
                if (!removeQueueReceipt(settlement.receipt)) {
                  keepUncertain(
                    "This queue receipt could not be removed. Check queue before submitting another message.",
                    settlement.receipt,
                  );
                  return "unknown";
                }
                recordSettledReceipt(id, "accepted");
                liveSubmitters.get(id)?.onSettled({ ...settlement, receiptRemoved: true });
              }
            } else if (settlement.ack === "refused" && !settlement.alreadyRefused) {
              await settleRefusal(id, request.onRefused);
            }
            if (active.current !== scope) return settlement.ack;
            pending.current = undefined;
            setUncertain(false);
            if (settlement.result !== undefined && settlement.result.status !== "refused") {
              apply(settlement.result.snapshot);
            }
            setMessage(settlement.notice);
            return settlement.ack;
          }
        }
        const stored = readQueueReceipts(host, scope);
        if (stored.status === "unavailable" || (fresh && stored.receipts.length > 0)) {
          keepUncertain(
            "Queue recovery storage needs attention. Check queue before submitting another message.",
          );
          if (fresh) {
            pending.current = undefined;
            await request.onRefused?.();
          }
          return fresh ? "refused" : "unknown";
        }
        if (fresh) {
          if (request.draft !== undefined) {
            try {
              receipt = {
                ...receipt,
                draftDigest: await queueDraftDigest(request.draft.text),
                ...(live.current.draft?.revision !== request.draft.revision
                  ? { draftChanged: true }
                  : {}),
              };
            } catch {
              await request.onRefused?.();
              setMessage("This queue receipt could not be saved. Your draft is kept.");
              return "refused";
            }
          }
          if (!saveQueueReceipt(receipt)) {
            await request.onRefused?.();
            setMessage(
              "This queue receipt could not be saved. Nothing was submitted; your draft is kept.",
            );
            return "refused";
          }
          if (active.current === scope) {
            const ownerId = receiptIdentity(receipt);
            const submittedRequestId = receipt.command.requestId;
            const owner: LiveSubmitterOwner = {
              ...(request.accepted === undefined ? {} : { onAccepted: request.accepted }),
              ...(request.onRefused === undefined ? {} : { onRefused: request.onRefused }),
              onSettled: (settlement) => {
                ownedReceipts.current.delete(ownerId);
                unregisterLiveSubmitter(ownerId, owner);
                if (active.current !== scope) return;
                if (pending.current?.receipt.command.requestId === submittedRequestId) {
                  pending.current = undefined;
                  setUncertain(false);
                }
                if (settlement.result !== undefined && settlement.result.status !== "refused") {
                  apply(settlement.result.snapshot);
                }
                setMessage(settlement.notice);
              },
            };
            const previous = ownedReceipts.current.get(ownerId);
            if (previous !== undefined) unregisterLiveSubmitter(ownerId, previous);
            ownedReceipts.current.set(ownerId, owner);
            registerLiveSubmitter(ownerId, owner);
          }
        } else {
          const id = receiptIdentity(receipt);
          const existing = stored.receipts.find(
            (entry) => entry.command.requestId === receipt.command.requestId,
          );
          if (existing === undefined) {
            // Another consumer or window already settled and removed this
            // receipt; a missing receipt is never proof of refusal.
            const knownOutcome = settledReceipts.get(id);
            if (knownOutcome === "accepted") notifyAccepted(id, request.accepted);
            liveSubmitters.get(id)?.onSettled({
              ack: knownOutcome ?? "unknown",
              receipt,
              keepUncertain: false,
              receiptRemoved: true,
              draftCleared: false,
              alreadyRefused: true,
            });
            if (active.current === scope) {
              pending.current = undefined;
              setUncertain(false);
              setMessage(undefined);
              try {
                const latestSnapshot = await client.read(scope);
                if (active.current === scope) apply(latestSnapshot);
              } catch {
                // Best-effort refresh after another consumer settled the receipt.
              }
            }
            return knownOutcome ?? "unknown";
          }
          receipt = existing;
        }
        const id = receiptIdentity(receipt);
        const initialReceipt = receipt;
        const settle = async (): Promise<ReceiptSettlement> => {
          let currentReceipt = initialReceipt;
          const alreadyRefused = currentReceipt.refused === true || refusalCleanupClaimed.has(id);
          let result: ThreadMessageQueueResult | undefined;
          if (!currentReceipt.accepted && !currentReceipt.refused) {
            try {
              result = await client.execute(currentReceipt.command);
            } catch {
              const notice =
                "This computer has not confirmed this change. Check again before adding another message; your draft is kept.";
              keepUncertain(notice, currentReceipt);
              return {
                ack: "unknown",
                receipt: currentReceipt,
                notice,
                keepUncertain: true,
                receiptRemoved: false,
                draftCleared: false,
                alreadyRefused,
              };
            }
            if (
              !fresh &&
              result.status === "refused" &&
              ![
                "invalid-payload",
                "queue-full",
                "not-editable",
                "invalid-order",
                "artifact-command",
              ].includes(result.reason)
            ) {
              const notice =
                "This computer cannot confirm the earlier submission with current access. Its receipt is kept; restore access and check again.";
              keepUncertain(notice, currentReceipt);
              return {
                ack: "unknown",
                receipt: currentReceipt,
                result,
                notice,
                keepUncertain: true,
                receiptRemoved: false,
                draftCleared: false,
                alreadyRefused,
              };
            }
          }
          const executedAccepted =
            currentReceipt.accepted === true ||
            result?.status === "applied" ||
            result?.status === "duplicate";
          // Re-read edits made during the request before writing its settlement.
          const latest = readQueueReceipts(host, scope);
          if (latest.status === "unavailable") {
            const notice =
              "This computer answered, but recovery storage is unavailable. Check queue before submitting again.";
            keepUncertain(notice, currentReceipt);
            return {
              ack: "unknown",
              receipt: currentReceipt,
              result,
              notice,
              keepUncertain: true,
              receiptRemoved: false,
              draftCleared: false,
              alreadyRefused,
            };
          }
          const retained = latest.receipts.find(
            (entry) => entry.command.requestId === currentReceipt.command.requestId,
          );
          if (retained === undefined) {
            // The receipt was already removed while this request was in flight.
            // Never invoke refusal cleanup without ownership of the receipt.
            const notice = settlementNotice(currentReceipt.command, result);
            if (executedAccepted) {
              recordSettledReceipt(id, "accepted");
              notifyAccepted(id, request.accepted);
              const acceptedSettlement: ReceiptSettlement = {
                ack: "accepted",
                receipt: currentReceipt,
                result,
                notice,
                keepUncertain: false,
                receiptRemoved: true,
                draftCleared: false,
                alreadyRefused,
              };
              liveSubmitters.get(id)?.onSettled(acceptedSettlement);
              if (active.current === scope) {
                pending.current = undefined;
                setUncertain(false);
                if (result !== undefined && result.status !== "refused") apply(result.snapshot);
                setMessage(notice);
              }
              return acceptedSettlement;
            }
            const knownOutcome = settledReceipts.get(id);
            if (knownOutcome === "accepted") notifyAccepted(id, request.accepted);
            const missingSettlement: ReceiptSettlement = {
              ack: knownOutcome ?? "unknown",
              receipt: currentReceipt,
              result,
              notice: knownOutcome === "accepted" ? undefined : notice,
              keepUncertain: false,
              receiptRemoved: true,
              draftCleared: false,
              alreadyRefused: true,
            };
            liveSubmitters.get(id)?.onSettled(missingSettlement);
            if (active.current === scope) {
              pending.current = undefined;
              setUncertain(false);
              if (result !== undefined && result.status !== "refused") apply(result.snapshot);
              setMessage(knownOutcome === "accepted" ? undefined : notice);
            }
            return missingSettlement;
          }
          const accepted = executedAccepted || retained.accepted === true;
          const refusalAlreadyHandled =
            alreadyRefused || retained.refused === true || refusalCleanupClaimed.has(id);
          currentReceipt = { ...retained, ...(accepted ? { accepted: true } : { refused: true }) };
          if (!saveQueueReceipt(currentReceipt)) {
            const notice =
              "This computer answered, but its receipt could not be settled safely. Check queue again.";
            keepUncertain(notice, currentReceipt);
            return {
              ack: "unknown",
              receipt: currentReceipt,
              result,
              notice,
              keepUncertain: true,
              receiptRemoved: false,
              draftCleared: false,
              alreadyRefused: refusalAlreadyHandled,
            };
          }
          const notice = settlementNotice(currentReceipt.command, result);
          let draftCleared = false;
          if (accepted) {
            notifyAccepted(id, request.accepted);
            if (active.current !== scope) {
              return {
                ack: "accepted",
                receipt: currentReceipt,
                result,
                notice,
                keepUncertain: false,
                receiptRemoved: false,
                draftCleared: false,
                alreadyRefused: refusalAlreadyHandled,
              };
            }
            draftCleared = await maybeClearRecoveredDraft(currentReceipt);
          } else if (!refusalAlreadyHandled) {
            await settleRefusal(id, request.onRefused);
          }
          if (!removeQueueReceipt(currentReceipt)) {
            const removeNotice =
              "This queue receipt could not be removed. Check queue before submitting another message.";
            keepUncertain(removeNotice, currentReceipt);
            return {
              ack: "unknown",
              receipt: currentReceipt,
              result,
              notice: removeNotice,
              keepUncertain: true,
              receiptRemoved: false,
              draftCleared,
              alreadyRefused: true,
            };
          }
          recordSettledReceipt(id, accepted ? "accepted" : "refused");
          const settled: ReceiptSettlement = {
            ack: accepted ? "accepted" : "refused",
            receipt: currentReceipt,
            result,
            notice,
            keepUncertain: false,
            receiptRemoved: true,
            draftCleared,
            alreadyRefused: refusalAlreadyHandled || !accepted,
          };
          liveSubmitters.get(id)?.onSettled(settled);
          if (active.current === scope) {
            pending.current = undefined;
            setUncertain(false);
            if (result !== undefined && result.status !== "refused") apply(result.snapshot);
            setMessage(notice);
          }
          return settled;
        };
        const settlementPromise = settle();
        inFlightSettlements.set(id, settlementPromise);
        try {
          const settlement = await settlementPromise;
          return settlement.ack;
        } finally {
          if (inFlightSettlements.get(id) === settlementPromise) {
            inFlightSettlements.delete(id);
          }
        }
      } finally {
        if (active.current === scope) {
          working.current = false;
          setBusy(false);
        }
      }
    },
    [apply, client, host, scope],
  );

  const enqueue = useCallback(
    async (
      payload: ThreadMessageQueuePayload,
      accepted?: (messageId: string) => void,
      onRefused?: () => void | Promise<void>,
      draft?: QueueDraft,
      timing?: "next-turn",
    ): Promise<QueueAcknowledgment> => {
      if (
        !available ||
        scope === undefined ||
        current.current === undefined ||
        pending.current !== undefined ||
        working.current
      ) {
        await onRefused?.();
        return "refused";
      }
      const requestId = crypto.randomUUID();
      const messageId = crypto.randomUUID();
      const command = decodeThreadMessageQueueCommand({
        kind: "enqueue",
        scope,
        expectedVersion: current.current.version,
        requestId,
        messageId,
        payload,
        ...(timing === undefined ? {} : { timing }),
      });
      let settled = false;
      return execute(
        {
          receipt: { host, command },
          ...(draft === undefined ? {} : { draft }),
          accepted: () => {
            if (settled) return;
            settled = true;
            accepted?.(messageId);
          },
          onRefused: async () => {
            if (settled) return;
            settled = true;
            await onRefused?.();
          },
        },
        true,
      );
    },
    [available, execute, host, scope],
  );
  const change = useCallback(
    async (change: QueueChange): Promise<QueueAcknowledgment> => {
      if (
        !available ||
        scope === undefined ||
        current.current === undefined ||
        pending.current !== undefined ||
        working.current
      )
        return "refused";
      return execute(
        {
          receipt: {
            host,
            command: decodeThreadMessageQueueCommand({
              ...change,
              scope,
              expectedVersion:
                "expectedVersion" in change ? change.expectedVersion : current.current.version,
              requestId: crypto.randomUUID(),
            }),
          },
        },
        true,
      );
    },
    [available, execute, host, scope],
  );
  return {
    client,
    snapshot,
    available,
    busy,
    uncertain,
    message,
    enqueue,
    change,
    refresh,
    retry: async () => {
      const request = pending.current;
      if (request !== undefined) await execute(request);
      else await refresh();
    },
  };
}
