import { closeSync, constants, fstatSync, lstatSync, readSync, realpathSync } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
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
import { openConfinedPathSync } from "../confinedPathOpen";
import { plainFolderCheckoutIdentity } from "./codeCheckoutRootResolver";
import { runHostGit } from "./hostGitReads";
import { sameHostPath } from "./hostPaths";
import type { ManagedWorktreeRepositoryPort } from "./managedWorktreeService";
import {
  deriveExistingWorktreeCheckoutId,
  opaqueRepositoryId,
  parseWorktreePorcelain,
  type ParsedGitWorktree,
} from "./repositoryIdentity";

export interface ThreadRepositoryIdentity {
  readonly plainFolder?: true;
  readonly canonicalRoot: string;
  readonly device: string;
  readonly inode: string;
  readonly checkoutId: CodeCheckoutId;
  readonly worktreeOf?: CodeCheckoutId;
  readonly repositoryId: CodeRepositoryId;
  readonly head: CodeCheckoutHead;
}

/** Detect Git checkout markers, linked worktrees and bare repositories. */
export function hasGitMarker(directory: string): boolean {
  const exists = (name: string) =>
    lstatSync(join(directory, name), { throwIfNoEntry: false }) !== undefined;
  return exists(".git") || (exists("HEAD") && exists("objects"));
}

function outsideGit(root: string): boolean {
  for (let path = root; ; path = dirname(path)) {
    if (hasGitMarker(path)) return false;
    if (path === dirname(path)) return true;
  }
}

/** An explicit folder choice never falls back to Git discovery or the reverse. */
export function observeThreadFolder(
  thread: { readonly projectId: ProjectId; readonly bindingRevisionId: BindingRevisionId },
  canonicalRoot: string,
): ThreadRepositoryIdentity | undefined {
  try {
    if (realpathSync(canonicalRoot) !== canonicalRoot) return undefined;
    const folder = lstatSync(canonicalRoot, { bigint: true });
    if (!folder.isDirectory() || !outsideGit(canonicalRoot)) return undefined;
    return {
      ...plainFolderCheckoutIdentity({
        projectId: thread.projectId,
        bindingRevisionId: thread.bindingRevisionId,
        canonicalRoot,
      }),
      plainFolder: true,
      canonicalRoot,
      device: String(folder.dev),
      inode: String(folder.ino),
      head: { kind: "none" },
    };
  } catch {
    return undefined;
  }
}

// Read only single-line pointers through a handle confined to the expected
// path. A swapped ancestor must not redirect this read outside the selection.
function readPointer(path: string): string | undefined {
  const fd = openConfinedPathSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size < 1 || stat.size > 4096) return undefined;
    const bytes = Buffer.alloc(stat.size + 1);
    if (readSync(fd, bytes, 0, bytes.length, 0) !== stat.size) return undefined;
    const line = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
      .decode(bytes.subarray(0, stat.size))
      .replace(/\r?\n$/, "");
    return line.includes("\0") || /[\r\n]/.test(line) ? undefined : line;
  } finally {
    closeSync(fd);
  }
}

// Compare Git's absolute or relative spelling without ever resolving a
// user-controlled pointer on disk. In particular, do not collapse link/../.
function pointsTo(value: string | undefined, from: string, target: string) {
  return value === target || value === relative(from, target);
}

function linkedRegistration(
  root: string,
  expected: CodeSelectedRepository | undefined,
  candidates: ReadonlyArray<CodeSelectedRepository>,
) {
  if (candidates.length === 0 || (expected !== undefined && expected.worktreeOf === undefined)) {
    return undefined;
  }
  const marker = join(root, ".git");
  const line = readPointer(marker);
  if (!line?.startsWith("gitdir: ")) return undefined;
  const pointer = line.slice("gitdir: ".length);
  const name = basename(pointer);
  if (name === "" || name === "." || name === "..") return undefined;
  const parents = candidates.filter(
    (candidate) =>
      !candidate.plainFolder &&
      candidate.worktreeOf === undefined &&
      pointsTo(pointer, root, join(candidate.canonicalRoot, ".git", "worktrees", name)),
  );
  const parent = parents[0];
  if (
    parents.length !== 1 ||
    parent === undefined ||
    (expected !== undefined &&
      (expected.worktreeOf !== parent.checkoutId ||
        expected.checkoutId === parent.checkoutId ||
        expected.repositoryId !== parent.repositoryId)) ||
    !selectedRootCurrent(parent)
  ) {
    return undefined;
  }
  const common = join(parent.canonicalRoot, ".git");
  const worktrees = join(common, "worktrees");
  const admin = join(worktrees, name);
  if (!lstatSync(worktrees).isDirectory()) return undefined;
  const directory = lstatSync(admin, { bigint: true });
  if (
    !directory.isDirectory() ||
    !pointsTo(readPointer(join(admin, "gitdir")), admin, marker) ||
    !pointsTo(readPointer(join(admin, "commondir")), admin, common) ||
    !lstatSync(join(admin, "HEAD")).isFile() ||
    lstatSync(join(admin, "locked"), { throwIfNoEntry: false }) !== undefined
  ) {
    return undefined;
  }
  return { parent, directory };
}

// Git can walk up from a plain folder or follow a .git file to another checkout.
// Prove the local layout before asking Git, then check it again after the read.
async function worktree(
  root: string,
  expected: CodeSelectedRepository | undefined,
  candidates: ReadonlyArray<CodeSelectedRepository>,
) {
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
  if (common.isFile()) {
    const link = linkedRegistration(root, expected, candidates);
    if (link === undefined) return undefined;
    return { folder, repositoryId: link.parent.repositoryId, link, marker: common };
  }
  if (!common.isDirectory() || expected?.worktreeOf !== undefined) return undefined;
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
  return { folder, repositoryId, link: undefined, marker: common };
}

function checkoutHead(checkout: ParsedGitWorktree): CodeCheckoutHead | undefined {
  if (
    (checkout.detached && checkout.branch !== undefined) ||
    checkout.locked !== undefined ||
    checkout.prunable !== undefined
  ) {
    return undefined;
  }
  return checkout.detached
    ? decodeCodeCheckoutHead({ kind: "detached", oid: checkout.head })
    : checkout.branch?.startsWith("refs/heads/")
      ? decodeCodeCheckoutHead({
          kind: "branch",
          name: checkout.branch.slice("refs/heads/".length),
          oid: checkout.head,
        })
      : undefined;
}

// The selected-root observer intentionally omits every other checkout. Read
// Git's inventory at the approved main root without opening any listed path.
async function linkedHead(mainRoot: string, root: string, signal: AbortSignal) {
  const result = await runHostGit(
    ["-C", mainRoot, "worktree", "list", "--porcelain", "-z"],
    signal,
  );
  if (result.exitCode !== 0) return undefined;
  const matches = parseWorktreePorcelain(result.stdout).filter(
    (entry) => entry.reportedPath === root,
  );
  const match = matches[0];
  if (matches.length !== 1 || match === undefined || /^0+$/.test(match.head)) return undefined;
  return checkoutHead(match);
}

/** Observe only the exact canonical folder the caller has already approved. */
export async function observeThreadRepository(input: {
  readonly projectId: ProjectId;
  readonly bindingRevisionId: BindingRevisionId;
  readonly canonicalRoot: string;
  readonly expected?: CodeSelectedRepository;
  readonly candidates?: ReadonlyArray<CodeSelectedRepository>;
  readonly repository: Pick<ManagedWorktreeRepositoryPort, "observe">;
  readonly signal: AbortSignal;
}): Promise<ThreadRepositoryIdentity | undefined> {
  const { projectId, bindingRevisionId, canonicalRoot, repository, signal } = input;
  try {
    signal.throwIfAborted();
    if (resolve(canonicalRoot) !== canonicalRoot) return undefined;
    const candidates = input.candidates ?? [];
    const before = await worktree(canonicalRoot, input.expected, candidates);
    if (before === undefined) return undefined;
    const parent = before.link?.parent;
    const mainRoot = parent?.canonicalRoot ?? canonicalRoot;
    const checkoutIdFor = (root: string) =>
      deriveExistingWorktreeCheckoutId({
        projectId,
        bindingRevisionId,
        repositoryId: before.repositoryId,
        canonicalRoot: root,
      });
    if (parent !== undefined && parent.checkoutId !== checkoutIdFor(mainRoot)) return undefined;
    const checkoutId = checkoutIdFor(canonicalRoot);
    if (input.expected !== undefined && checkoutId !== input.expected.checkoutId) return undefined;
    signal.throwIfAborted();
    const observation = await repository.observe(mainRoot, signal, "selected-root");
    signal.throwIfAborted();
    if (
      observation.status !== "available" ||
      observation.repositoryId !== before.repositoryId ||
      observation.repositoryRoot !== mainRoot ||
      observation.commonDirectory !== join(mainRoot, ".git") ||
      observation.objectDirectory !== join(mainRoot, ".git", "objects")
    ) {
      return undefined;
    }
    const { checkout } = observation;
    if (checkout.canonicalPath !== mainRoot || !sameHostPath(checkout.reportedPath, mainRoot)) {
      return undefined;
    }
    const identity = {
      canonicalRoot,
      device: String(before.folder.dev),
      inode: String(before.folder.ino),
      checkoutId,
      ...(parent === undefined ? {} : { worktreeOf: parent.checkoutId }),
      repositoryId: decodeCodeRepositoryId(observation.repositoryId),
    };
    let head = checkoutHead(checkout);
    if (head === undefined) return undefined;
    if (parent !== undefined) {
      if (!selectedRootCurrent(identity, candidates)) return undefined;
      head = await linkedHead(mainRoot, canonicalRoot, signal);
      signal.throwIfAborted();
      if (head === undefined) return undefined;
    }
    const after = await worktree(canonicalRoot, input.expected, candidates);
    signal.throwIfAborted();
    if (
      after === undefined ||
      before.folder.dev !== after.folder.dev ||
      before.folder.ino !== after.folder.ino ||
      before.marker.dev !== after.marker.dev ||
      before.marker.ino !== after.marker.ino ||
      parent?.checkoutId !== after.link?.parent.checkoutId ||
      before.link?.directory.dev !== after.link?.directory.dev ||
      before.link?.directory.ino !== after.link?.directory.ino ||
      before.repositoryId !== after.repositoryId
    ) {
      return undefined;
    }
    return { ...identity, head };
  } catch {
    return undefined;
  }
}

/** HEAD may move while the thread remains bound to the same physical checkout. */
export function threadRepositoryIdentityMatches(
  expected: CodeSelectedRepository,
  current: ThreadRepositoryIdentity | undefined,
): boolean {
  return (
    current !== undefined &&
    expected.plainFolder === current.plainFolder &&
    expected.canonicalRoot === current.canonicalRoot &&
    expected.device === current.device &&
    expected.inode === current.inode &&
    expected.checkoutId === current.checkoutId &&
    expected.worktreeOf === current.worktreeOf &&
    expected.repositoryId === current.repositoryId
  );
}

/** Last non-yielding identity check before each confined helper request. */
export function selectedRootCurrent(
  selected: CodeSelectedRepository,
  candidates: ReadonlyArray<CodeSelectedRepository> = [],
): boolean {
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
    if (selected.plainFolder) return selected.worktreeOf === undefined && outsideGit(root);
    const marker = join(root, ".git");
    const common = lstatSync(marker, { bigint: true });
    if (selected.worktreeOf !== undefined) {
      return common.isFile() && linkedRegistration(root, selected, candidates) !== undefined;
    }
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
