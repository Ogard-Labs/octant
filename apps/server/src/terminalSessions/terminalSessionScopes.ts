import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  CodeCheckoutIdentity,
  ThreadWithCheckout,
  ThreadId,
  Project,
} from "@octant/contracts";
import { resolveCodeCheckoutRoot } from "../checkout/codeCheckoutRootResolver";
import type { ExternalLinkedWorktreeBinding } from "../checkout/externalLinkedWorktreeStore";
import type { ManagedWorktreeReceipt } from "../checkout/managedWorktreeReceiptStore";
import type { LoadedManagedWorktreeSet } from "../checkout/managedWorktreeSetReceiptStore";
import type { RepositoryIdentityObservation } from "../checkout/repositoryIdentity";

/** A source folder comes from the Project and its current verified checkouts, never a client path. */
export async function eligibleTerminalSessionFolders(input: {
  readonly project: Project | undefined;
  readonly projectFolder: string;
  readonly threads: ReadonlyArray<ThreadWithCheckout>;
  readonly readCheckout: (threadId: ThreadId) => CodeCheckoutIdentity | undefined;
  readonly loadReceipt: (receiptId: string) => Promise<ManagedWorktreeReceipt | undefined>;
  readonly loadManagedSetForThread?: (
    threadId: string,
  ) => Promise<LoadedManagedWorktreeSet | undefined>;
  readonly loadExternalLinkedWorktree?: (
    checkoutId: string,
  ) => Promise<ExternalLinkedWorktreeBinding | undefined>;
  readonly observeRepository?: (
    repositoryRoot: string,
    signal: AbortSignal,
  ) => Promise<RepositoryIdentityObservation>;
}): Promise<ReadonlyArray<string>> {
  const project = input.project;
  if (
    project?.type !== THREAD_ROUTE.checkout ||
    project.lifecycle !== "active" ||
    project.binding.canonicalRoot !== input.projectFolder
  )
    return [];
  const revision = project.bindingHistory.at(-1)?.revisionId;
  if (revision === undefined) return [];
  const folders = new Set<string>();
  for (const thread of input.threads
    .filter(
      (item) =>
        String(item.projectId) === String(project.id) && item.bindingRevisionId === revision,
    )
    .slice(0, 64)) {
    const checkout = input.readCheckout(thread.id);
    if (checkout === undefined || checkout.availability !== "available") continue;
    const resolved = await resolveCodeCheckoutRoot({
      thread: {
        id: thread.id,
        projectId: thread.projectId,
        bindingRevisionId: thread.bindingRevisionId,
        repositoryId: thread.repositoryId,
        checkoutId: checkout.id,
      },
      checkout,
      project,
      loadManagedReceipt: input.loadReceipt,
      ...(input.loadManagedSetForThread === undefined
        ? {}
        : { loadManagedSetForThread: input.loadManagedSetForThread }),
      ...(input.loadExternalLinkedWorktree === undefined
        ? {}
        : { loadExternalLinkedWorktree: input.loadExternalLinkedWorktree }),
      ...(input.observeRepository === undefined
        ? {}
        : { observeRepository: input.observeRepository }),
    });
    if (
      resolved !== undefined &&
      (resolved.kind === "managed-worktree" || resolved.kind === "external-linked-worktree") &&
      resolved.rootPath !== input.projectFolder
    ) {
      folders.add(resolved.rootPath);
    }
  }
  return [...folders];
}
