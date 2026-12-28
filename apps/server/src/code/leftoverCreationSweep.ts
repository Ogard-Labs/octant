import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeThreadRetentionThreadId } from "@octant/contracts/thread-retention";
import { agentRunChildBranchIntent } from "../agentRun/agentRunChildWorktreePort";
import { readRoutesForThreadId } from "../persistence/threadIdentity";
import { readThreadPurgeTombstone } from "../persistence/threadRetentionProjection";
import type { SqliteConnection } from "../persistence/sqlitePort";
import type { ManagedWorktreeReceiptStore } from "./managedWorktreeReceiptStore";
import type { ManagedWorktreeService } from "./managedWorktreeService";
import type { ManagedWorktreeSetService } from "./managedWorktreeSetService";
import type { ManagedWorktreeSetReceiptStore } from "./managedWorktreeSetReceiptStore";

/** The branch a moved conversation or a Git handover gets on this computer. */
export function movedThreadBranchIntent(threadId: string): string {
  return `octant/move-${threadId.slice(0, 12)}`;
}

/**
 * Whether this host has any record of a checkout thread under this id. The journal
 * covers a thread a projection does not list; the purge record covers one whose
 * history was erased, which would otherwise read as never made.
 */
export function hasThreadRecord(connection: SqliteConnection, threadId: string): boolean {
  return (
    readRoutesForThreadId(connection, threadId).length > 0 ||
    readThreadPurgeTombstone(
      connection,
      THREAD_ROUTE.checkout,
      decodeThreadRetentionThreadId(threadId),
    ) !== undefined
  );
}

const UNFINISHED_STATES: ReadonlySet<string> = new Set(["creating", "ready", "cleanup-pending"]);

/**
 * Rolls back checkouts whose creation never bound a thread. Every other
 * recovery pass walks threads, so nothing else would visit them again.
 *
 * Runs before the host accepts commands, so no creation is in flight; that is
 * also why it can remove claim takeovers a crashed creator abandoned. Some
 * checkouts have no thread on purpose and are kept: a moved conversation
 * waiting to be activated again, and a delegated child's own worktree.
 */
export async function rollBackLeftoverCreations(input: {
  readonly receipts: Pick<ManagedWorktreeReceiptStore, "list" | "removeAbandonedClaimTakeovers">;
  readonly setReceipts: Pick<
    ManagedWorktreeSetReceiptStore,
    "listSets" | "loadSetWithMembers" | "removeAbandonedClaimTakeovers"
  >;
  readonly service: Pick<ManagedWorktreeService, "rollbackCreation">;
  readonly setService: Pick<ManagedWorktreeSetService, "rollbackCreation">;
  readonly threadOnRecord: (threadId: string) => boolean | Promise<boolean>;
  readonly signal: AbortSignal;
  readonly log: (message: string) => void;
}): Promise<void> {
  const heldOnPurpose = (threadId: string, branch: string) =>
    branch === movedThreadBranchIntent(threadId) || branch === agentRunChildBranchIntent(threadId);
  const attempt = async (
    label: string,
    threadId: string,
    rollBack: () => Promise<Readonly<{ status: string }>>,
  ) => {
    if (input.signal.aborted) return;
    try {
      if (await input.threadOnRecord(threadId)) return;
      const { status } = await rollBack();
      if (status !== "removed") input.log(`Leftover ${label} was not removed (${status}).`);
    } catch {
      input.log(`Leftover ${label} could not be checked and was left alone.`);
    }
  };

  // A creator's right to replace a stale folder claim outlives a crash and
  // would refuse every later takeover of that claim; none is held now.
  for (const [label, store] of [
    ["Worktree", input.receipts],
    ["Worktree set", input.setReceipts],
  ] as const) {
    await store.removeAbandonedClaimTakeovers().catch(() => {
      input.log(`${label} claim takeovers a crash left could not be removed.`);
    });
  }

  try {
    const receipts = await input.receipts.list((id) =>
      input.log(`Worktree receipt ${id} could not be read and was skipped.`),
    );
    for (const receipt of receipts) {
      if (
        !UNFINISHED_STATES.has(receipt.state) ||
        receipt.importedFrom !== undefined ||
        receipt.reclaim !== undefined ||
        // Each of these says a thread has used the folder since creation.
        receipt.readyAgainAt !== undefined ||
        receipt.currentBranch !== undefined ||
        receipt.currentHead !== undefined ||
        receipt.seed !== undefined ||
        heldOnPurpose(receipt.threadId, receipt.branchIntent)
      ) {
        continue;
      }
      await attempt(`worktree ${receipt.receiptId}`, receipt.threadId, () =>
        input.service.rollbackCreation(receipt.receiptId, input.signal, { onlyUntouched: true }),
      );
    }
  } catch {
    input.log("Worktree receipts could not be listed; leftovers were left alone.");
  }

  try {
    const sets = await input.setReceipts.listSets((id) =>
      input.log(`Worktree set receipt ${id} could not be read and was skipped.`),
    );
    for (const set of sets) {
      if (!UNFINISHED_STATES.has(set.state)) continue;
      const loaded = await input.setReceipts.loadSetWithMembers(set.setId).catch(() => undefined);
      if (loaded === undefined) {
        input.log(`Worktree set ${set.setId} could not be read and was skipped.`);
        continue;
      }
      const kept = loaded.members.some(
        (member) =>
          member.currentBranch !== undefined ||
          member.currentHead !== undefined ||
          heldOnPurpose(member.threadId, member.branchIntent),
      );
      if (kept) continue;
      await attempt(`worktree set ${set.setId}`, set.threadId, () =>
        input.setService.rollbackCreation(set.setId, input.signal, { onlyUntouched: true }),
      );
    }
  } catch {
    input.log("Worktree set receipts could not be listed; leftovers were left alone.");
  }
}
