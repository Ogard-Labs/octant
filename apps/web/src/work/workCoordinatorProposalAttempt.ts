import { decodeWorkThreadId, type WorkCoordinatorView, type WorkThreadId } from "@octant/contracts";

export type WorkCoordinatorProposalEntry = WorkCoordinatorView["proposals"][number];

export interface WorkCoordinatorAttemptStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly removeItem: (key: string) => void;
}

type Attempt = { readonly threadId: WorkThreadId; readonly expectedVersion: number };

export type WorkCoordinatorAttemptState =
  | { readonly status: "none" }
  | { readonly status: "blocked"; readonly threadId: WorkThreadId }
  | { readonly status: "unavailable" };

export function workCoordinatorAttemptStorage(): WorkCoordinatorAttemptStorage | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}

const storageKey = (entry: WorkCoordinatorProposalEntry) =>
  `octant:work-coordinator-attempt:${String(entry.proposal.projectId)}:${String(entry.proposal.id)}`;

function readStored(
  entry: WorkCoordinatorProposalEntry,
  storage: WorkCoordinatorAttemptStorage | undefined,
): Attempt | "unavailable" | undefined {
  if (storage === undefined) return "unavailable";
  try {
    const raw = storage.getItem(storageKey(entry));
    if (raw === null) return undefined;
    const value: unknown = JSON.parse(raw);
    if (
      typeof value !== "object" ||
      value === null ||
      !("threadId" in value) ||
      !("expectedVersion" in value) ||
      typeof value.expectedVersion !== "number" ||
      !Number.isSafeInteger(value.expectedVersion) ||
      value.expectedVersion < 0
    ) {
      return "unavailable";
    }
    return {
      threadId: decodeWorkThreadId(value.threadId),
      expectedVersion: value.expectedVersion,
    };
  } catch {
    return "unavailable";
  }
}

/** Pending or declined never proves an earlier create attempt did not land. */
export function settleWorkCoordinatorAttempt(
  entry: WorkCoordinatorProposalEntry,
  storage = workCoordinatorAttemptStorage(),
): void {
  const attempt = readStored(entry, storage);
  if (attempt === undefined || attempt === "unavailable") return;
  if (
    entry.proposal.status !== "confirmed" &&
    !(
      entry.proposal.creationAttempt?.status === "failed" &&
      Number(entry.proposalVersion) > attempt.expectedVersion
    )
  ) {
    return;
  }
  try {
    storage?.removeItem(storageKey(entry));
  } catch {
    // Keeping the marker fails closed.
  }
}

export function readWorkCoordinatorAttempt(
  entry: WorkCoordinatorProposalEntry,
  storage = workCoordinatorAttemptStorage(),
): WorkCoordinatorAttemptState {
  if (
    entry.proposal.creationAttempt?.status === "creating" &&
    entry.proposal.status === "pending"
  ) {
    return { status: "blocked", threadId: entry.proposal.creationAttempt.threadId };
  }
  const attempt = readStored(entry, storage);
  return attempt === "unavailable"
    ? { status: "unavailable" }
    : attempt === undefined
      ? { status: "none" }
      : { status: "blocked", threadId: attempt.threadId };
}

/** Write and read back before dispatch so reload cannot replace an unresolved attempt. */
export function reserveWorkCoordinatorAttempt(
  entry: WorkCoordinatorProposalEntry,
  threadId: WorkThreadId,
  storage = workCoordinatorAttemptStorage(),
): WorkCoordinatorAttemptState {
  settleWorkCoordinatorAttempt(entry, storage);
  const current = readWorkCoordinatorAttempt(entry, storage);
  if (current.status !== "none") return current;
  if (storage === undefined) return { status: "unavailable" };
  try {
    const value = JSON.stringify({ threadId, expectedVersion: Number(entry.proposalVersion) });
    storage.setItem(storageKey(entry), value);
    if (storage.getItem(storageKey(entry)) !== value) return { status: "unavailable" };
    return { status: "none" };
  } catch {
    return { status: "unavailable" };
  }
}

export function finishWorkCoordinatorAttempt(
  entry: WorkCoordinatorProposalEntry,
  storage = workCoordinatorAttemptStorage(),
): void {
  try {
    storage?.removeItem(storageKey(entry));
  } catch {
    // A confirmed proposal remains inspectable.
  }
}
