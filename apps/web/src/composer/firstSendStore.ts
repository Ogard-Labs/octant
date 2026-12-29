import { defaultDraftScope } from "./threadDraftScopes";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { TodoListHostClient } from "@octant/client-runtime/todo-client";
import {
  composerStashRecoveryKey,
  emptyComposerStashDraft,
  hasComposerStashContent,
  type ComposerStashLocation,
} from "./composerStashDraft";
import {
  notifyDraftChange,
  withFirstSendDrafts,
  type ComposerDraftRecovery,
} from "./composerStashStore";
import {
  folderlessBeforeDispatch,
  type FirstSendIdentity,
  type FirstSendReceipt,
} from "./firstSend";
import { canRecoverFirstSend, holdFirstSend } from "./firstSendLock";
import { newThreadDraftScope, type NewTaskDrafts } from "./useNewTaskPrompt";

export class FirstSendPaused extends Error {}
export const FIRST_SEND_STORAGE_ERROR =
  "Send paused to avoid a duplicate message. This device couldn’t save recovery details. Check local storage and try again.";
const MAX_PENDING = 16;
const claims = new WeakMap<NewTaskDrafts, Set<string>>();

// The local alias and loopback port are not stable across launches. This is
// the same authenticated machine id the window uses for cross-host links.
export async function firstSendHost(client: TodoListHostClient): Promise<string> {
  return (await client.readListHost()).thisHostId;
}

export async function pendingFirstSends(): Promise<ReadonlyArray<FirstSendReceipt>> {
  const pending = await withFirstSendDrafts(async (records) =>
    (await records.pending()).flatMap(({ firstSend }) => (firstSend ? [firstSend] : [])),
  );
  // Web Locks run outside the IndexedDB transaction, which can settle between tasks.
  const available = await Promise.all(
    pending.map(({ threadId }) => canRecoverFirstSend(threadId).catch(() => false)),
  );
  return pending.filter((_, index) => available[index]);
}

export interface FirstSendSource {
  readonly drafts: NewTaskDrafts;
  readonly scope: string;
  readonly generation: number;
  readonly prompt: string;
  readonly images?: ReadonlyArray<File> | undefined;
  readonly typedByPerson?: true;
  readonly background: boolean;
  readonly queued?: FirstSendReceipt | undefined;
}

export function newFirstSendThreadId(_mode: FirstSendIdentity["mode"]): string {
  return crypto.randomUUID();
}

function key(receipt: FirstSendReceipt) {
  return `first-send:${receipt.threadId}`;
}

function sameAttempt(saved: FirstSendIdentity, expected: FirstSendIdentity) {
  switch (saved.mode) {
    case THREAD_ROUTE.text:
      return expected.mode === THREAD_ROUTE.text && saved.submissionId === expected.submissionId;
    case THREAD_ROUTE.checkout:
      return expected.mode === THREAD_ROUTE.checkout && saved.operationId === expected.operationId;
    case THREAD_ROUTE.folder:
      return (
        expected.mode === THREAD_ROUTE.folder &&
        saved.authorityHostId === expected.authorityHostId &&
        saved.requestId === expected.requestId &&
        saved.turnId === expected.turnId
      );
  }
}

function owns(
  record: ComposerDraftRecovery | undefined,
  receipt: FirstSendReceipt,
): record is ComposerDraftRecovery {
  return (
    record?.revision === receipt.revision &&
    record.firstSend?.phase === receipt.phase &&
    record.firstSend.hostId === receipt.hostId &&
    sameAttempt(record.firstSend, receipt) &&
    record.firstSend.threadId === receipt.threadId &&
    record.firstSend.projectId === receipt.projectId &&
    record.firstSend.binding === receipt.binding &&
    record.firstSend.providerInstanceId === receipt.providerInstanceId
  );
}

interface FirstSendTarget {
  readonly threadId: string;
  readonly identity: FirstSendIdentity;
  readonly providerInstanceId: string | undefined;
}

interface FirstSendInput {
  readonly source: FirstSendSource;
  readonly host: () => Promise<string>;
  readonly projectId: string | undefined;
  readonly binding?: string;
  readonly scratch?: boolean;
}

// A batch takes ownership in one transaction. Even the last model in a
// fan-out must be recoverable before the first model starts.
async function reserveDrafts(
  input: FirstSendInput,
  targets: readonly [FirstSendTarget, ...FirstSendTarget[]],
  enqueue: boolean,
) {
  const { source } = input;
  const { drafts, scope, generation } = source;
  const mode = targets[0].identity.mode;
  const access = drafts.readAccessMode(scope);
  const claimed = claims.get(drafts) ?? new Set<string>();
  claims.set(drafts, claimed);
  const claim = JSON.stringify([scope, generation]);
  if (claimed.has(claim)) throw new FirstSendPaused("This draft is already sending.");
  claimed.add(claim);
  const release = () => claimed.delete(claim);
  const locks = new Map<string, () => void>();
  const unlock = (threadId: string) => {
    locks.get(threadId)?.();
    locks.delete(threadId);
  };
  try {
    const hostId = await readHost(input.host);
    const origin: ComposerStashLocation = {
      mode,
      host: "local",
      composerId: scope,
      threadId: null,
      windowId: drafts.windowId,
      projectId: input.projectId ?? null,
    };
    const originKey = composerStashRecoveryKey(origin);
    await drafts.pendingDiscard(scope);
    // Acquire every lock before opening the transaction. Another window must
    // never see a queued draft as interrupted while its sender is still live.
    for (const { threadId } of targets) {
      const held = await holdFirstSend(threadId);
      if (!held) throw new FirstSendPaused("This draft is already sending.");
      locks.set(threadId, held);
    }
    const receipts = await withFirstSendDrafts(async (records) => {
      const pending = await records.pending();
      if (pending.length + targets.length > MAX_PENDING)
        throw new FirstSendPaused(
          "Send paused. Resolve an interrupted first message before starting another.",
        );
      const originRecord = await records.read(originKey);
      // Branch naming, mention resolution and even the host read can leave
      // time for another edit. That revision belongs to the next draft.
      const previous =
        generation !== drafts.generation(scope) ||
        (scope === defaultDraftScope(mode) && originRecord?.location.projectId !== origin.projectId)
          ? undefined
          : originRecord;
      const matches =
        previous?.draft.text.trim() === source.prompt &&
        previous.draft.files.length === (source.images?.length ?? 0) &&
        previous.draft.files.every((file, index) => {
          const submitted = source.images?.[index];
          return (
            file.name === submitted?.name &&
            file.type === submitted.type &&
            file.size === submitted.size &&
            file.lastModified === submitted.lastModified
          );
        });
      const draft = {
        text: source.prompt,
        caret: source.prompt.length,
        files: source.images ?? [],
        context: matches ? previous.draft.context.filter((part) => part.kind === "thread") : [],
        access,
        ...(source.typedByPerson ? { typed: true as const } : {}),
      };
      const batch = targets.map(
        ({ identity, threadId, providerInstanceId }, index): FirstSendReceipt => ({
          ...identity,
          hostId,
          threadId,
          providerInstanceId,
          projectId: origin.projectId,
          ...(input.binding === undefined ? {} : { binding: input.binding }),
          revision: index === 0 && matches ? previous.revision : crypto.randomUUID(),
          phase: enqueue || input.scratch ? "preparing" : "creating",
        }),
      );
      if (
        batch.some(({ revision, threadId }) =>
          pending.some(
            (record) => record.revision === revision || record.firstSend?.threadId === threadId,
          ),
        )
      )
        throw new FirstSendPaused("This draft is already sending.");
      if (previous && matches) {
        // A composer that stays mounted continues to revise this marker
        // by its old revision. No private content stays in the marker.
        if (source.background)
          records.put(originKey, { ...previous, draft: emptyComposerStashDraft(), beforeText: "" });
        else records.remove(originKey);
      }
      for (const firstSend of batch) {
        records.put(key(firstSend), {
          revision: firstSend.revision,
          updatedAt: Date.now(),
          beforeText: "",
          draft,
          firstSend,
          location: { ...origin, composerId: "first-send", threadId: firstSend.threadId },
        });
      }
      return batch;
    });
    return { receipts, release, unlock };
  } catch (error) {
    for (const held of locks.values()) held();
    release();
    throw error;
  }
}

async function readHost(host: () => Promise<string>) {
  const hostId = await host().catch(() => undefined);
  if (!hostId)
    throw new FirstSendPaused("Send paused. Reconnect to the original computer and try again.");
  return hostId;
}

const waiting = new WeakMap<FirstSendReceipt, () => void>();

export type QueuedFirstSends = Awaited<ReturnType<typeof queueFirstSends>>;

export async function queueFirstSends(
  input: FirstSendInput,
  targets: readonly [FirstSendTarget, ...FirstSendTarget[]],
) {
  const { receipts, release, unlock } = await reserveDrafts(input, targets, true);
  for (const receipt of receipts) waiting.set(receipt, () => unlock(receipt.threadId));
  return {
    receipts,
    finish() {
      release();
      let interrupted = false;
      for (const receipt of receipts) {
        // An adopted attempt owns its own lifetime. An interrupted queue
        // leaves a definitively unsent message for explicit recovery.
        if (waiting.delete(receipt)) {
          unlock(receipt.threadId);
          interrupted = true;
        }
      }
      if (interrupted) notifyDraftChange();
    },
  };
}

export async function beginFirstSend(
  input: FirstSendInput & {
    readonly identity: FirstSendIdentity;
    readonly onWriteFailure?: () => void;
    readonly providerInstanceId: string | undefined;
    readonly threadId?: string | undefined;
  },
) {
  const { source, identity } = input;
  const queued = source.queued;
  const threadId = input.threadId ?? newFirstSendThreadId(identity.mode);
  let receipt: FirstSendReceipt;
  let release: () => void;
  if (queued) {
    if (
      !source.background ||
      queued.threadId !== threadId ||
      !sameAttempt(queued, identity) ||
      queued.hostId !== (await readHost(input.host)) ||
      (queued.projectId !== null && queued.projectId !== input.projectId) ||
      (queued.providerInstanceId !== undefined &&
        queued.providerInstanceId !== input.providerInstanceId)
    )
      throw new FirstSendPaused("Send paused. Review the original message before starting again.");
    const held = waiting.get(queued);
    if (!held) throw new FirstSendPaused("Send paused. This draft is no longer queued.");
    waiting.delete(queued);
    receipt = queued;
    release = held;
  } else {
    const reserved = await reserveDrafts(
      input,
      [{ identity, threadId, providerInstanceId: input.providerInstanceId }],
      false,
    );
    const [first] = reserved.receipts;
    if (!first) throw new FirstSendPaused(FIRST_SEND_STORAGE_ERROR);
    receipt = first;
    release = () => {
      reserved.unlock(threadId);
      reserved.release();
    };
  }
  let resolved = false;
  async function advance(
    phase: FirstSendReceipt["phase"],
    projectId = receipt.projectId,
    binding = receipt.binding,
  ) {
    const previous = receipt;
    const next = {
      ...previous,
      phase,
      providerInstanceId: input.providerInstanceId,
      projectId,
      ...(binding === undefined ? {} : { binding }),
    };
    await withFirstSendDrafts(async (records) => {
      const record = await records.read(key(previous));
      if (!owns(record, previous)) throw new Error(FIRST_SEND_STORAGE_ERROR);
      records.put(key(previous), {
        ...record,
        location: { ...record.location, projectId },
        firstSend: next,
      });
    }).catch((error) => {
      input.onWriteFailure?.();
      throw error;
    });
    receipt = next;
  }
  if (queued) {
    try {
      await advance(
        input.scratch ? "preparing" : "creating",
        input.projectId ?? null,
        input.binding,
      );
    } catch (error) {
      release();
      notifyDraftChange();
      throw error;
    }
  }
  return {
    threadId,
    preparing: (projectId: string) => advance("preparing", projectId),
    creating: (projectId: string, binding?: string) => advance("creating", projectId, binding),
    created: async (id: string, binding?: string) => {
      if (id !== threadId || (receipt.binding !== undefined && receipt.binding !== binding))
        throw new Error("Your message wasn’t sent because the thread or folder didn’t match.");
      await advance("created", receipt.projectId, binding);
    },
    dispatch: async () => {
      if (receipt.phase !== "created")
        throw new FirstSendPaused("This draft cannot be sent again.");
      await advance("sending");
    },
    notCreated: async () => {
      if (receipt.phase === "creating") await advance("preparing");
    },
    refused: async () => {
      if (receipt.phase === "sending") await advance("refused");
    },
    accept: async () => {
      await removeFirstSend(receipt);
      resolved = true;
    },
    finish: () => {
      release();
      if (!resolved) notifyDraftChange();
    },
  };
}
export type FirstSendAttempt = Awaited<ReturnType<typeof beginFirstSend>>;

export async function discardFirstSend(receipt: FirstSendReceipt) {
  if (await canRecoverFirstSend(receipt.threadId)) await removeFirstSend(receipt);
}

async function removeFirstSend(receipt: FirstSendReceipt) {
  await withFirstSendDrafts(async (records) => {
    if (owns(await records.read(key(receipt)), receipt)) records.remove(key(receipt));
  });
  notifyDraftChange();
}

interface OpenComposer {
  readonly key: string;
  readonly empty: () => boolean;
  readonly reload: () => void;
}
const restoredListeners = new Set<OpenComposer>();
export function subscribeFirstSendRestore(listener: OpenComposer) {
  restoredListeners.add(listener);
  return () => {
    restoredListeners.delete(listener);
  };
}

/** One atomic transfer. An explicit restore may not race a live dispatch,
 * another recovery, a purge, or an edit in the destination composer. */
export async function restoreFirstSend(
  receipt: FirstSendReceipt,
  destination: ComposerStashLocation | undefined,
  empty: () => boolean,
) {
  if (!(await canRecoverFirstSend(receipt.threadId))) return false;
  const moved = await withFirstSendDrafts(async (records) => {
    const record = await records.read(key(receipt));
    if (!owns(record, receipt) || receipt.phase === "sending") return false;
    if (destination === undefined) {
      if (receipt.phase !== "preparing" && !folderlessBeforeDispatch(receipt)) return false;
      records.save({
        id: crypto.randomUUID(),
        source: {
          ...record.location,
          threadId: null,
          composerId: newThreadDraftScope(receipt.mode),
        },
        savedAt: Date.now(),
        draft: record.draft,
      });
    } else {
      if (
        receipt.phase === "preparing" ||
        destination.host !== record.location.host ||
        destination.mode !== receipt.mode ||
        destination.threadId !== receipt.threadId ||
        destination.composerId !== receipt.threadId ||
        destination.projectId !== receipt.projectId ||
        (receipt.binding !== undefined && receipt.binding !== destination.binding)
      )
        return false;
      const target = composerStashRecoveryKey(destination);
      const existing = await records.read(target);
      // The thread's text store cannot see files or chips staged in a live pane.
      if (!empty() || (existing && hasComposerStashContent(existing.draft))) return false;
      for (const composer of restoredListeners) {
        if (composer.key === target && !composer.empty()) return false;
      }
      records.put(target, {
        location: destination,
        revision: crypto.randomUUID(),
        updatedAt: Date.now(),
        // The thread was created at its level; its composer picks none.
        draft: { ...record.draft, access: undefined },
        beforeText: "",
      });
    }
    records.remove(key(receipt));
    return true;
  });
  if (moved) {
    notifyDraftChange();
    if (destination) {
      const target = composerStashRecoveryKey(destination);
      for (const composer of restoredListeners) {
        if (composer.key === target && composer.empty()) composer.reload();
      }
    }
  }
  return moved;
}
