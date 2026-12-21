import { lstatSync, realpathSync } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  decodeCodeCheckoutHead,
  decodeCodeRepositoryId,
  type BindingRevisionId,
  type CodeCheckoutHead,
  type CodeCheckoutId,
  type CodeRepositoryId,
  type CodeSelectedRepository,
  type ProjectId,
} from "@octant/contracts";
import { sameHostPath } from "./hostPaths";
import type { ManagedWorktreeRepositoryPort } from "./managedWorktreeService";
import { deriveExistingWorktreeCheckoutId, opaqueRepositoryId } from "./repositoryIdentity";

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
async function ordinaryWorktree(root: string, expected?: CodeSelectedRepository) {
  if ((await realpath(root)) !== root) return undefined;
  const folder = await lstat(root, { bigint: true });
  if (!folder.isDirectory()) return undefined;
  if (
    expected !== undefined &&
    (expected.canonicalRoot !== root ||
      expected.device !== String(folder.dev) ||
      expected.inode !== String(folder.ino))
  )
    return undefined;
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
  const repositoryId = opaqueRepositoryId(
    { device: String(common.dev), inode: String(common.ino) },
    { device: String(objects.dev), inode: String(objects.ino) },
  );
  if (expected !== undefined && expected.repositoryId !== repositoryId) return undefined;
  return { folder, repositoryId };
}

/** Observe only the exact canonical folder the caller has already approved. */
export async function observeThreadRepository(input: {
  readonly projectId: ProjectId;
  readonly bindingRevisionId: BindingRevisionId;
  readonly canonicalRoot: string;
  readonly expected?: CodeSelectedRepository;
  readonly repository: Pick<ManagedWorktreeRepositoryPort, "observe">;
  readonly signal: AbortSignal;
}): Promise<ThreadRepositoryIdentity | undefined> {
  const { projectId, bindingRevisionId, canonicalRoot, repository, signal } = input;
  try {
    signal.throwIfAborted();
    if (resolve(canonicalRoot) !== canonicalRoot) return undefined;
    const before = await ordinaryWorktree(canonicalRoot, input.expected);
    if (before === undefined) return undefined;
    const checkoutId = deriveExistingWorktreeCheckoutId({
      projectId,
      bindingRevisionId,
      repositoryId: before.repositoryId,
      canonicalRoot,
    });
    if (input.expected !== undefined && checkoutId !== input.expected.checkoutId) return undefined;
    signal.throwIfAborted();
    const observation = await repository.observe(canonicalRoot, signal, "selected-root");
    signal.throwIfAborted();
    if (
      observation.status !== "available" ||
      observation.repositoryId !== before.repositoryId ||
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
    const after = await ordinaryWorktree(canonicalRoot, input.expected);
    signal.throwIfAborted();
    if (
      after === undefined ||
      before.folder.dev !== after.folder.dev ||
      before.folder.ino !== after.folder.ino ||
      before.repositoryId !== after.repositoryId
    ) {
      return undefined;
    }
    const repositoryId = decodeCodeRepositoryId(observation.repositoryId);
    return {
      canonicalRoot,
      device: String(after.folder.dev),
      inode: String(after.folder.ino),
      checkoutId,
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

/** Last non-yielding identity check before each confined helper request. */
export function selectedRootCurrent(selected: CodeSelectedRepository): boolean {
  const root = selected.canonicalRoot;
  try {
    if (realpathSync(root) !== root) return false;
    const folder = lstatSync(root, { bigint: true });
    if (
      !folder.isDirectory() ||
      String(folder.dev) !== selected.device ||
      String(folder.ino) !== selected.inode
    )
      return false;
    const marker = join(root, ".git");
    const common = lstatSync(marker, { bigint: true });
    if (
      !common.isDirectory() ||
      lstatSync(join(marker, "commondir"), { throwIfNoEntry: false }) !== undefined
    )
      return false;
    const objects = lstatSync(join(marker, "objects"), { bigint: true });
    return (
      objects.isDirectory() &&
      lstatSync(join(marker, "HEAD")).isFile() &&
      lstatSync(join(marker, "refs")).isDirectory() &&
      selected.repositoryId ===
        opaqueRepositoryId(
          { device: String(common.dev), inode: String(common.ino) },
          { device: String(objects.dev), inode: String(objects.ino) },
        )
    );
  } catch {
    return false;
  }
}
