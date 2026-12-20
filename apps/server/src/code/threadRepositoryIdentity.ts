import { lstat, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  decodeCodeCheckoutHead,
  decodeCodeRepositoryId,
  type BindingRevisionId,
  type CodeCheckoutHead,
  type CodeCheckoutId,
  type CodeRepositoryId,
  type ProjectId,
} from "@octant/contracts";
import { sameHostPath } from "./hostPaths";
import type { ManagedWorktreeRepositoryPort } from "./managedWorktreeService";
import { deriveExistingWorktreeCheckoutId } from "./repositoryIdentity";

export interface ThreadRepositoryIdentity {
  readonly canonicalRoot: string;
  readonly device: string;
  readonly inode: string;
  readonly checkoutId: CodeCheckoutId;
  readonly repositoryId: CodeRepositoryId;
  readonly head: CodeCheckoutHead;
}

// Git can walk up from a plain folder or follow a .git file to another checkout.
// Require the ordinary local layout before asking Git, then verify that neither
// the folder nor the directories behind its repository id changed during the read.
async function ordinaryWorktree(root: string) {
  if ((await realpath(root)) !== root) return undefined;
  const folder = await lstat(root, { bigint: true });
  if (!folder.isDirectory()) return undefined;
  const marker = join(root, ".git");
  const common = await lstat(marker, { bigint: true });
  if (!common.isDirectory()) return undefined;
  const [objects, refs, head, pointer] = await Promise.all([
    lstat(join(marker, "objects"), { bigint: true }),
    lstat(join(marker, "refs")),
    lstat(join(marker, "HEAD")),
    // A commondir file redirects Git even when .git itself is a directory.
    lstat(join(marker, "commondir")).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    }),
  ]);
  if (pointer !== undefined || !objects.isDirectory() || !refs.isDirectory() || !head.isFile()) {
    return undefined;
  }
  return { folder, common, objects };
}

/** Observe only the exact canonical folder the caller has already approved. */
export async function observeThreadRepository(input: {
  readonly projectId: ProjectId;
  readonly bindingRevisionId: BindingRevisionId;
  readonly canonicalRoot: string;
  readonly repository: Pick<ManagedWorktreeRepositoryPort, "observe">;
  readonly signal: AbortSignal;
}): Promise<ThreadRepositoryIdentity | undefined> {
  const { projectId, bindingRevisionId, canonicalRoot, repository, signal } = input;
  try {
    signal.throwIfAborted();
    if (resolve(canonicalRoot) !== canonicalRoot) return undefined;
    const before = await ordinaryWorktree(canonicalRoot);
    if (before === undefined) return undefined;
    signal.throwIfAborted();
    const observation = await repository.observe(canonicalRoot, signal);
    signal.throwIfAborted();
    if (
      observation.status !== "available" ||
      observation.repositoryRoot !== canonicalRoot ||
      observation.commonDirectory !== join(canonicalRoot, ".git") ||
      observation.objectDirectory !== join(canonicalRoot, ".git", "objects")
    ) {
      return undefined;
    }
    const { checkout } = observation;
    if (
      checkout.canonicalPath !== canonicalRoot ||
      !sameHostPath(checkout.reportedPath, canonicalRoot) ||
      (checkout.detached && checkout.branch !== undefined) ||
      checkout.locked !== undefined ||
      checkout.prunable !== undefined
    ) {
      return undefined;
    }
    const head = checkout.detached
      ? decodeCodeCheckoutHead({ kind: "detached", oid: checkout.head })
      : checkout.branch?.startsWith("refs/heads/")
        ? decodeCodeCheckoutHead({
            kind: "branch",
            name: checkout.branch.slice("refs/heads/".length),
            oid: checkout.head,
          })
        : undefined;
    if (head === undefined) return undefined;
    const after = await ordinaryWorktree(canonicalRoot);
    signal.throwIfAborted();
    if (
      after === undefined ||
      before.folder.dev !== after.folder.dev ||
      before.folder.ino !== after.folder.ino ||
      before.common.dev !== after.common.dev ||
      before.common.ino !== after.common.ino ||
      before.objects.dev !== after.objects.dev ||
      before.objects.ino !== after.objects.ino
    ) {
      return undefined;
    }
    const repositoryId = decodeCodeRepositoryId(observation.repositoryId);
    return {
      canonicalRoot,
      device: String(after.folder.dev),
      inode: String(after.folder.ino),
      checkoutId: deriveExistingWorktreeCheckoutId({
        projectId,
        bindingRevisionId,
        repositoryId,
        canonicalRoot,
      }),
      repositoryId,
      head,
    };
  } catch {
    return undefined;
  }
}

/** HEAD may move while the thread remains bound to the same physical checkout. */
export function threadRepositoryIdentityMatches(
  expected: Omit<ThreadRepositoryIdentity, "head">,
  current: ThreadRepositoryIdentity | undefined,
): boolean {
  return (
    current !== undefined &&
    expected.canonicalRoot === current.canonicalRoot &&
    expected.device === current.device &&
    expected.inode === current.inode &&
    expected.checkoutId === current.checkoutId &&
    expected.repositoryId === current.repositoryId
  );
}
