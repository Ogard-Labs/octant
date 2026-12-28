import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import type {
  ArchivedWorktree,
  ArchivedWorktreeRefusalReason,
  CodeCheckoutId,
  CodeCheckoutIdentity,
  ThreadWithCheckout,
  ThreadId,
  ProjectId,
  RemoveArchivedWorktreeResult,
} from "@octant/contracts";
import type { CodeWorktreeIgnoredFilesPolicy } from "@octant/contracts/checkout-threads";
import type { ManagedWorktreeReceipt } from "./managedWorktreeReceiptStore";
import type { ManagedWorktreeService } from "./managedWorktreeService";
import type { LoadedManagedWorktreeSet } from "./managedWorktreeSetReceiptStore";
import type { ManagedWorktreeSetCleanupResult } from "./managedWorktreeSetService";

/** The entries one folder's size walk reads before it reports a partial size. */
const MAX_SIZE_ENTRIES = 200_000;
const MAX_LISTED = 1_000;

export interface ArchivedWorktreesDependencies {
  readonly readThreadsWithCheckout: () => ReadonlyArray<ThreadWithCheckout>;
  readonly readThreadWithCheckout: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  readonly readCodeCheckout: (checkoutId: CodeCheckoutId) => CodeCheckoutIdentity | undefined;
  readonly loadReceipt: (receiptId: string) => Promise<ManagedWorktreeReceipt | undefined>;
  /** Loads a multi-repository worktree set for a thread, when present. */
  readonly loadSetForThread?: (threadId: string) => Promise<LoadedManagedWorktreeSet | undefined>;
  /**
   * The cleanup, run when the receipt is free. `stillIdle` is asked once more
   * after the wait for the receipt, inside it: a turn, a shell or a debug
   * session may have started while this waited behind a restore or another
   * cleanup, and the checks made before the wait do not cover it.
   */
  readonly cleanup: (
    input: Parameters<ManagedWorktreeService["cleanup"]>[0],
    signal: AbortSignal,
    stillIdle?: () => boolean,
  ) => ReturnType<ManagedWorktreeService["cleanup"]>;
  /**
   * All-or-nothing cleanup across a worktree set, locking member receipts in
   * deterministic receipt order.
   */
  readonly cleanupSet?: (
    input: Readonly<{
      setId: string;
      memberReceiptIds: ReadonlyArray<string>;
      confirmedByLocalUser: boolean;
      onArchive?: true;
      ignoredFiles?: CodeWorktreeIgnoredFilesPolicy | undefined;
    }>,
    signal: AbortSignal,
    stillIdle?: () => boolean,
  ) => Promise<ManagedWorktreeSetCleanupResult>;
  /**
   * Whether a turn on the thread is starting, running, or waiting on the
   * person. Archiving does not stop one, and its commands still use the
   * worktree, so neither removal touches the folder while it does.
   */
  readonly turnInProgress: (threadId: ThreadId) => boolean;
  /**
   * Whether anything else the host tracks (a child run, a debug session, a
   * waiting message or wake-up) may still be working in the thread's folder;
   * the same check the reclaim path makes. Only removal on archive asks, and
   * a shell somewhere in the Project does not count, as before. Absent counts
   * nothing.
   */
  readonly workGoing?: (threadId: ThreadId) => boolean;
  /**
   * Whether archiving a thread removes its clean, delivered worktree. Absent is
   * on: a person turns it off in Settings › Worktrees (globally or per Project).
   */
  readonly cleanupOnArchive?: (projectId?: ProjectId) => boolean;
  /**
   * How archive cleanup handles ignored files (`.env`, `node_modules`). Absent
   * is `"keep"`, matching automatic sweep cleanup.
   */
  readonly ignoredFiles?: (projectId?: ProjectId) => CodeWorktreeIgnoredFilesPolicy | undefined;
  /** Override for tests; production walks the folder. */
  readonly measure?: (path: string) => Promise<FolderSize | undefined>;
}

/**
 * How long the host waits after an Archive before it removes the thread's
 * worktree. Archive's Undo is offered for five seconds and sends a Restore,
 * which must reach the host before the removal starts: a worktree removed
 * under an Undo would leave the thread without its folder.
 */
export const ARCHIVE_UNDO_WINDOW_MS = 30_000;

export interface FolderSize {
  readonly bytes: number;
  readonly complete: boolean;
}

/**
 * The managed worktrees archived checkout threads still keep on disk. Archiving
 * removes a thread's worktree only when it is clean and its work is pushed or
 * merged; everything else stays here until a person removes it. Removal goes
 * through the managed-worktree cleanup, which refuses uncommitted changes and
 * keeps the branch, so committed work is never lost.
 */
export function createArchivedWorktrees(dependencies: ArchivedWorktreesDependencies) {
  const measure = dependencies.measure ?? measureFolder;
  // Removals waiting out Archive's Undo, cleared when the host stops: a host
  // that stops in the wait removes nothing, and the worktree stays listed.
  const waiting = new Map<string, ReturnType<typeof setTimeout>>();
  // A removal on archive goes ahead only while the thread is still archived
  // and idle; a Restore that lands before the receipt is locked stops it.
  const stillArchivedAndIdle = (threadId: ThreadId): boolean =>
    dependencies.readThreadWithCheckout(threadId)?.lifecycle === "archived" &&
    !dependencies.turnInProgress(threadId) &&
    dependencies.workGoing?.(threadId) !== true;

  async function ownedReceipt(
    thread: ThreadWithCheckout,
  ): Promise<ManagedWorktreeReceipt | undefined> {
    const checkout = dependencies.readCodeCheckout(thread.checkoutId);
    if (checkout?.kind !== "managed-worktree") return undefined;
    const receipt = await dependencies
      .loadReceipt(String(checkout.ownershipReceiptId))
      .catch(() => undefined);
    return receipt?.state === "ready" || receipt?.state === "cleanup-pending" ? receipt : undefined;
  }

  async function ownedSet(
    thread: ThreadWithCheckout,
  ): Promise<LoadedManagedWorktreeSet | undefined> {
    if (dependencies.loadSetForThread === undefined) return undefined;
    const loaded = await dependencies.loadSetForThread(String(thread.id)).catch(() => undefined);
    if (loaded === undefined) return undefined;
    return loaded.set.state === "ready" || loaded.set.state === "cleanup-pending"
      ? loaded
      : undefined;
  }

  return {
    async list(): Promise<ReadonlyArray<ArchivedWorktree>> {
      const listed: ArchivedWorktree[] = [];
      for (const thread of dependencies.readThreadsWithCheckout()) {
        if (thread.lifecycle !== "archived") continue;
        const receipt = await ownedReceipt(thread);
        if (receipt !== undefined) {
          const size = await measure(receipt.canonicalWorktreePath);
          // A receipt whose folder is gone has nothing left to reclaim.
          if (size === undefined) continue;
          listed.push({
            threadId: thread.id,
            projectId: thread.projectId,
            title: thread.title.slice(0, 512),
            branch: receipt.branchIntent,
            path: receipt.canonicalWorktreePath,
            sizeBytes: size.bytes,
            sizeComplete: size.complete,
          });
        } else {
          const setLoaded = await ownedSet(thread);
          if (setLoaded === undefined || setLoaded.members.length === 0) continue;
          let totalBytes = 0;
          let sizeComplete = true;
          let anyPresent = false;
          const repositories: Array<{ readonly label: string; readonly path: string }> = [];
          for (const member of setLoaded.members) {
            if (member.state === "removed") continue;
            const memberSize = await measure(member.canonicalWorktreePath);
            if (memberSize !== undefined) {
              anyPresent = true;
              totalBytes += memberSize.bytes;
              sizeComplete &&= memberSize.complete;
            }
            repositories.push({ label: member.label, path: member.canonicalWorktreePath });
          }
          const primary = setLoaded.members[0];
          if (!anyPresent || repositories.length === 0 || primary === undefined) continue;
          listed.push({
            threadId: thread.id,
            projectId: thread.projectId,
            title: thread.title.slice(0, 512),
            branch: primary.branchIntent,
            path: setLoaded.set.layoutRoot,
            sizeBytes: totalBytes,
            sizeComplete,
            repositories,
          });
        }
        if (listed.length === MAX_LISTED) break;
      }
      return listed.sort((a, b) => b.sizeBytes - a.sizeBytes);
    },

    async remove(threadId: ThreadId): Promise<RemoveArchivedWorktreeResult> {
      const thread = dependencies.readThreadWithCheckout(threadId);
      if (thread === undefined) return refused("not-found");
      if (thread.lifecycle !== "archived") return refused("not-archived");
      if (dependencies.turnInProgress(threadId)) return refused("turn-running");
      const receipt = await ownedReceipt(thread);
      if (receipt !== undefined) {
        const result = await dependencies.cleanup(
          { receiptId: receipt.receiptId, confirmedByLocalUser: true },
          new AbortController().signal,
          () => !dependencies.turnInProgress(threadId),
        );
        if (result.status === "removed") return { kind: "archived-worktree-removed", threadId };
        if (result.status !== "refused") return refused("busy");
        if (result.reason === "dirty") return refused("dirty");
        if (result.reason === "initialized-submodule") {
          return refused("initialized-submodule", submoduleRefusalMessage(result.submodules));
        }
        if (result.reason === "active-thread") return refused("not-archived");
        if (result.reason === "unowned") return refused("not-found");
        return refused("busy");
      }
      const setLoaded = await ownedSet(thread);
      if (setLoaded === undefined || dependencies.cleanupSet === undefined) {
        return refused("not-found");
      }
      const result = await dependencies.cleanupSet(
        {
          setId: setLoaded.set.setId,
          memberReceiptIds: setLoaded.set.memberReceiptIds,
          confirmedByLocalUser: true,
        },
        new AbortController().signal,
        () => !dependencies.turnInProgress(threadId),
      );
      if (result.status === "removed") return { kind: "archived-worktree-removed", threadId };
      if (result.status !== "refused") return refused("busy");
      if (result.reason === "dirty") return refused("dirty");
      if (result.reason === "initialized-submodule") {
        return refused("initialized-submodule", submoduleRefusalMessage(result.submodules));
      }
      if (result.reason === "active-thread") return refused("not-archived");
      if (result.reason === "unowned") return refused("not-found");
      return refused("busy");
    },

    /**
     * Called once a checkout thread is archived, by a person or the host's timer.
     * The cleanup decides: it removes only a clean worktree whose commit is
     * pushed or merged, and refuses everything else, which then stays listed.
     */
    async reclaimOnArchive(threadId: ThreadId): Promise<void> {
      const thread = dependencies.readThreadWithCheckout(threadId);
      if (thread?.lifecycle !== "archived") return;
      if (dependencies.cleanupOnArchive?.(thread.projectId) === false) return;
      // A turn still running keeps its worktree; it stays listed in Settings.
      if (dependencies.turnInProgress(threadId) || dependencies.workGoing?.(threadId) === true)
        return;
      const receipt = await ownedReceipt(thread);
      if (receipt?.state === "ready") {
        const ignoredFiles = dependencies.ignoredFiles?.(thread.projectId);
        await dependencies
          .cleanup(
            {
              receiptId: receipt.receiptId,
              confirmedByLocalUser: false,
              onArchive: true,
              ...(ignoredFiles === undefined ? {} : { ignoredFiles }),
            },
            new AbortController().signal,
            () => stillArchivedAndIdle(threadId),
          )
          .catch(() => undefined);
        return;
      }
      const setLoaded = await ownedSet(thread);
      if (setLoaded?.set.state === "ready" && dependencies.cleanupSet !== undefined) {
        const ignoredFiles = dependencies.ignoredFiles?.(thread.projectId);
        await dependencies
          .cleanupSet(
            {
              setId: setLoaded.set.setId,
              memberReceiptIds: setLoaded.set.memberReceiptIds,
              confirmedByLocalUser: false,
              onArchive: true,
              ...(ignoredFiles === undefined ? {} : { ignoredFiles }),
            },
            new AbortController().signal,
            () => stillArchivedAndIdle(threadId),
          )
          .catch(() => undefined);
      }
    },

    /**
     * What the host calls once a checkout thread is archived: the removal waits
     * out Archive's Undo, and `reclaimOnArchive` reads the thread again then,
     * so a thread restored meanwhile keeps its worktree as it was. A second
     * Archive of the same thread restarts the wait.
     */
    reclaimAfterUndoWindow(threadId: ThreadId, waitMs = ARCHIVE_UNDO_WINDOW_MS): void {
      const key = String(threadId);
      const earlier = waiting.get(key);
      if (earlier !== undefined) clearTimeout(earlier);
      const timer = setTimeout(() => {
        waiting.delete(key);
        void this.reclaimOnArchive(threadId).catch(() => undefined);
      }, waitMs);
      timer.unref?.();
      waiting.set(key, timer);
    },

    /** Drops every removal still waiting; the host is stopping. */
    close(): void {
      for (const timer of waiting.values()) clearTimeout(timer);
      waiting.clear();
    },
  };
}

export type ArchivedWorktrees = ReturnType<typeof createArchivedWorktrees>;

const REFUSALS: Record<ArchivedWorktreeRefusalReason, string> = {
  malformed: "That worktree request is not valid.",
  unauthorized: "Worktrees can be removed only from a window on this computer.",
  "not-archived": "Archive the thread before removing its worktree.",
  "not-found": "That worktree is already gone.",
  dirty:
    "The worktree has uncommitted changes. Commit or discard them in the thread first, or keep it.",
  "initialized-submodule":
    "This worktree has an initialized submodule that may hold unpushed commits, so it was kept.",
  "turn-running": "A turn is still running in this thread. Stop it or let it finish first.",
  busy: "The worktree could not be removed right now. Try again in a moment.",
};

function submoduleRefusalMessage(submodules?: ReadonlyArray<string>): string {
  if (submodules === undefined || submodules.length === 0) {
    return REFUSALS["initialized-submodule"];
  }
  const names = submodules.slice(0, 4).join(", ");
  const more = submodules.length > 4 ? ` and ${submodules.length - 4} more` : "";
  return `This worktree has an initialized submodule (${names}${more}) that may hold unpushed commits, so it was kept. Erase the thread if you want to delete everything.`;
}

export function refused(
  reason: ArchivedWorktreeRefusalReason,
  message?: string,
): RemoveArchivedWorktreeResult {
  const specific = message !== undefined && message.length <= 512 ? message : undefined;
  return { kind: "archived-worktree-refused", reason, message: specific ?? REFUSALS[reason] };
}

/**
 * The folder's size without following links, or undefined when it is not
 * there. A worktree with dependencies installed can hold hundreds of thousands
 * of files, so the walk stops after a bound and says the size is partial.
 */
export async function measureFolder(
  root: string,
  maxEntries: number = MAX_SIZE_ENTRIES,
): Promise<FolderSize | undefined> {
  try {
    if (!(await lstat(root)).isDirectory()) return undefined;
  } catch {
    return undefined;
  }
  let bytes = 0;
  let entries = 0;
  const pending = [root];
  while (pending.length > 0) {
    const folder = pending.pop();
    if (folder === undefined) break;
    let names: ReadonlyArray<string>;
    try {
      names = await readdir(folder);
    } catch {
      continue;
    }
    for (const name of names) {
      entries += 1;
      if (entries > maxEntries) return { bytes, complete: false };
      const path = join(folder, name);
      try {
        const status = await lstat(path);
        if (status.isDirectory()) pending.push(path);
        else bytes += status.size;
      } catch {
        // Gone between the read and the stat; it no longer takes space.
      }
    }
  }
  return { bytes, complete: true };
}
