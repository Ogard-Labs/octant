import type { TodoListHostClient } from "@octant/client-runtime/todo-client";
import {
  composerStashRecoveryKey,
  hasComposerStashContent,
  type ComposerStashLocation,
} from "./composerStashDraft";
import {
  notifyDraftChange,
  withFirstSendDrafts,
  type ComposerDraftRecovery,
} from "./composerStashStore";
import type { FirstSendIdentity, FirstSendReceipt } from "./firstSend";
import { canRecoverFirstSend, holdFirstSend } from "./firstSendLock";
import { newThreadDraftScope, type NewTaskDrafts } from "./useNewTaskPrompt";

export class FirstSendPaused extends Error {}
export const FIRST_SEND_STORAGE_ERROR =
  "Send paused to avoid a duplicate message. This device couldn’t save recovery details. Check local storage and try again.";
const MAX_PENDING = 16;
const claims = new WeakMap<NewTaskDrafts, Map<string, number>>();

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
}

export function newFirstSendThreadId(_mode: FirstSendIdentity["mode"]): string {
  return crypto.randomUUID();
}

function key(receipt: FirstSendReceipt) {
  return `first-send:${receipt.threadId}`;
}

function sameAttempt(saved: FirstSendIdentity, expected: FirstSendIdentity) {
  switch (saved.mode) {
    case "chat":
      return expected.mode === "chat" && saved.submissionId === expected.submissionId;
    case "code":
      return expected.mode === "code" && saved.operationId === expected.operationId;
    case "work":
      return (
        expected.mode === "work" &&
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

export async function beginFirstSend(input: {
  readonly source: FirstSendSource;
  readonly identity: FirstSendIdentity;
  readonly host: () => Promise<string>;
  readonly onWriteFailure?: () => void;
  readonly providerInstanceId: string | undefined;
  readonly projectId: string | undefined;
  readonly binding?: string;
  readonly scratch?: boolean;
  readonly threadId?: string | undefined;
}) {
  const { source, identity } = input;
  const { drafts, scope, generation } = source;
  const threadId = input.threadId ?? newFirstSendThreadId(identity.mode);
  const claimed = claims.get(drafts) ?? new Map<string, number>();
  claims.set(drafts, claimed);
  const current = () => source.background || generation === drafts.generation(scope);
  const hostId = await input.host().catch(() => undefined);
  if (!hostId)
    throw new FirstSendPaused("Send paused. Reconnect to the original computer and try again.");
  const origin: ComposerStashLocation = {
    mode: identity.mode,
    host: "local",
    composerId: scope,
    threadId: null,
    windowId: drafts.windowId,
    projectId: input.projectId ?? null,
  };
  const originKey = composerStashRecoveryKey(origin);
  await drafts.pendingDiscard(scope);
  if (!source.background) {
    if (claimed.get(scope) === generation)
      throw new FirstSendPaused("This draft is already sending.");
    claimed.set(scope, generation);
  }
  let unlock: (() => void) | undefined;
  const release = () => {
    unlock?.();
    if (!source.background && claimed.get(scope) === generation) claimed.delete(scope);
  };
  let receipt: FirstSendReceipt;
  try {
    unlock = await holdFirstSend(threadId);
    if (!unlock) throw new FirstSendPaused("This draft is already sending.");
    receipt = await withFirstSendDrafts(async (records) => {
      const pending = await records.pending();
      if (pending.length >= MAX_PENDING)
        throw new FirstSendPaused(
          "Send paused. Resolve an interrupted first message before starting another.",
        );
      const originRecord = source.background ? undefined : await records.read(originKey);
      const previous =
        scope === identity.mode && originRecord?.location.projectId !== origin.projectId
          ? undefined
          : originRecord;
      if (!current())
        throw new FirstSendPaused("Send paused. Review your latest edits and try again.");
      // A write still catching up with typing belongs to an earlier revision.
      // Freeze the exact submitted snapshot, including any staged files.
      const matches =
        previous?.draft.text.trim() === source.prompt &&
        previous.draft.files.length === (source.images?.length ?? 0);
      const revision = matches ? previous.revision : crypto.randomUUID();
      const firstSend: FirstSendReceipt = {
        ...identity,
        hostId,
        threadId,
        providerInstanceId: input.providerInstanceId,
        projectId: origin.projectId,
        ...(input.binding === undefined ? {} : { binding: input.binding }),
        revision,
        phase: input.scratch ? "preparing" : "creating",
      };
      if (
        pending.some(
          (record) => record.revision === revision || record.firstSend?.threadId === threadId,
        )
      )
        throw new FirstSendPaused("This draft is already sending.");
      const draft = {
        text: source.prompt,
        caret: source.prompt.length,
        files: source.images ?? [],
        context: matches ? previous.draft.context.filter((part) => part.kind === "thread") : [],
        ...(source.typedByPerson ? { typed: true as const } : {}),
      };
      // Move this exact revision, so closing during creation cannot also
      // publish it as a new, independently sendable draft.
      if (previous) records.remove(originKey);
      records.put(key(firstSend), {
        revision,
        updatedAt: Date.now(),
        beforeText: "",
        draft,
        firstSend,
        location: { ...origin, composerId: "first-send", threadId },
      });
      return firstSend;
    });
  } catch (error) {
    release();
    throw error;
  }
  let resolved = false;
  async function advance(
    phase: FirstSendReceipt["phase"],
    projectId = receipt.projectId,
    binding = receipt.binding,
  ) {
    const previous = receipt;
    const next = { ...previous, phase, projectId, ...(binding === undefined ? {} : { binding }) };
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
  return {
    threadId,
    preparing: (projectId: string) => advance("preparing", projectId),
    creating: (projectId: string, binding?: string) => advance("creating", projectId, binding),
    created: async (id: string, binding?: string) => {
      if (id !== threadId || (receipt.binding !== undefined && receipt.binding !== binding))
        throw new Error(
          "The host returned a different thread or folder. The message was not sent.",
        );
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
      if (
        receipt.phase !== "preparing" &&
        !(receipt.mode === "chat" && receipt.phase === "created")
      )
        return false;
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
        draft: record.draft,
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
