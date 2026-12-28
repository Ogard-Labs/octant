import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, realpath, rm, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import {
  PERSONAL_MOVE_CONTENT_BYTES as limit,
  type MovedCommit,
  type MovedFile,
  type PersonalMoveRecord,
} from "@octant/contracts/thread-move-requests";
import {
  isBootstrapSensitiveIgnoredPath,
  isOsJunkIgnoredFile,
  validateBootstrapRelativePath,
} from "@octant/domain/repository-bootstrap-policy";
import { secretGuardRefusal } from "../process/secretGuard";
import { redactHostSecrets } from "../process/secretRedaction";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import { runBoundedGit } from "./boundedGit";
import { hostGitReadEnvironment, type HostGitResult } from "./hostGitReads";

type ReadGit = (...args: string[]) => Promise<HostGitResult>;
const objectId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const regular = (mode: string) => mode === "100644" || mode === "100755";
const tooLarge = Symbol("too-large");
const plain = (text: string) =>
  !text.includes("\0") &&
  !text.includes("\uFFFD") &&
  Buffer.from(text).toString("utf8") === text &&
  !/^version https:\/\/git-lfs\.github\.com\/spec\/v1/m.test(text);

function eligiblePath(root: string, path: string) {
  const relative = validateBootstrapRelativePath(path);
  return (
    relative.ok &&
    plain(path) &&
    path.trim() === path &&
    !relative.segments.some(
      (part) =>
        /^(?:\.git.*|\.lfsconfig|.*[. ])$/i.test(part) ||
        part.includes(":") ||
        isBootstrapSensitiveIgnoredPath(part),
    ) &&
    !isOsJunkIgnoredFile(path) &&
    !secretGuardRefusal(join(root, path)) &&
    redactHostSecrets(path) === path &&
    redactSecretsAndPrivateKeys(path) === path
  );
}

async function eligible(root: string, path: string, read: ReadGit) {
  if (!eligiblePath(root, path)) return false;
  const ignored = await read("check-ignore", "--no-index", "-q", "--", path);
  if (ignored.exitCode !== 1 || ignored.stderr) return false;
  // A target checkout must not reinterpret a reviewed blob on restore.
  const attrs = await read(
    "check-attr",
    "-z",
    "--cached",
    "filter",
    "working-tree-encoding",
    "ident",
    "eol",
    "crlf",
    "text",
    "--",
    path,
  );
  return (
    attrs.exitCode === 0 &&
    !attrs.stderr &&
    attrs.stdout
      .split("\0")
      .filter((_, i) => i % 3 === 2)
      .every((value) => value === "unspecified")
  );
}

export type NewFileSelection =
  | { readonly paths: readonly string[]; readonly checkpoint?: true }
  | { readonly restored: string }
  | NonNullable<PersonalMoveRecord["newFiles"]>;

function inventoryDigest(paths: readonly string[], eligible: readonly string[]) {
  return createHash("sha256")
    .update(JSON.stringify([paths, eligible]))
    .digest("hex");
}

export function restoredInventory(files: readonly MovedFile[] | undefined) {
  const paths = files
    ?.filter((file) => file.untracked)
    .map((file) => file.path)
    .sort();
  return paths?.length ? inventoryDigest(paths, paths) : undefined;
}

// Never read the body of an unselected file. A retry resolves positions only
// against the identical list, even after a restart or a new file appearing.
export async function selectNewFiles(
  root: string,
  paths: readonly string[],
  choice: NewFileSelection,
) {
  const untracked: string[] = [];
  // Bind a checkpoint to edits under an unchanged name without reading
  // an unselected file. Planned moves keep their existing retry inventory.
  const metadata = "paths" in choice && choice.checkpoint ? createHash("sha256") : undefined;
  for (const path of paths) {
    const selectable = eligiblePath(root, path);
    if (!selectable && !metadata) continue;
    const name = join(root, path);
    const info = await lstat(name);
    metadata?.update([info.size, info.ctimeMs, info.mtimeMs, info.ino].join(":") + "\n");
    if (
      selectable &&
      info.isFile() &&
      info.nlink === 1 &&
      !(info.mode & 0o111) &&
      (await realpath(name)) === name
    )
      untracked.push(path);
  }
  const excludedUntracked = paths.length - untracked.length;
  const names = inventoryDigest(paths, untracked);
  const inventory = metadata ? metadata.update(names).digest("hex") : names;
  let selected: number[];
  if ("restored" in choice) {
    if (excludedUntracked || choice.restored !== inventory) return;
    selected = untracked.map((_, i) => i);
  } else if ("paths" in choice) {
    const requested = new Set(choice.paths);
    selected = untracked.flatMap((path, i) => (requested.has(path) ? [i] : []));
    if (selected.length !== choice.paths.length || requested.size !== selected.length) return;
  } else {
    if (choice.inventory !== inventory) return;
    selected = [...choice.selected];
  }
  const selectedUntracked: string[] = [];
  for (const i of selected) {
    const path = untracked[i];
    if (!path) return;
    selectedUntracked.push(path);
  }
  return {
    resume: { inventory, selected },
    review: { untracked, selectedUntracked, ...(excludedUntracked ? { excludedUntracked } : {}) },
  };
}

async function readWorkingFile(root: string, path: string, remaining: number, untracked = false) {
  const name = join(root, path);
  if ((await realpath(name)) !== name) return;
  const info = await lstat(name);
  if (!info.isFile() || info.nlink !== 1 || (untracked && info.mode & 0o111)) return;
  if (info.size > remaining) return tooLarge;
  const fd = await open(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const actual = await fd.stat();
    if (
      !actual.isFile() ||
      actual.nlink !== 1 ||
      actual.ino !== info.ino ||
      actual.dev !== info.dev ||
      actual.mode !== info.mode ||
      actual.size !== info.size ||
      (await realpath(name)) !== name
    )
      return;
    const bytes = Buffer.alloc(info.size + 1);
    const result = await fd.read(bytes, 0, bytes.length, 0);
    if (result.bytesRead === info.size) return bytes.toString("utf8", 0, info.size);
  } finally {
    await fd.close();
  }
}

// Read raw objects only. A filtered or lossy text conversion would produce a
// different tree or commit on the other computer.
async function textObject(read: ReadGit, type: "commit" | "blob", oid: string, remaining: number) {
  const size = await read("cat-file", "-s", oid);
  if (size.exitCode !== 0 || size.stderr || !/^\d+$/.test(size.stdout.trim())) return;
  if (Number(size.stdout) > remaining) return tooLarge;
  const result = await read("cat-file", type, oid);
  if (
    result.exitCode !== 0 ||
    result.stderr ||
    Buffer.byteLength(result.stdout) !== Number(size.stdout) ||
    !plain(result.stdout)
  )
    return;
  return result.stdout;
}

// Porcelain v2 carries distinct modes and object IDs for HEAD and the index.
export async function readMoveChanges(
  root: string,
  changes: readonly string[],
  read: ReadGit,
  selected: readonly string[],
) {
  if (!(await unchangedLineEndings(read))) return;
  const files: MovedFile[] = [];
  let remaining = limit;
  for (const row of changes) {
    const [kind, xy, sub, base, index, work, , oid, ...rest] = row.split(" ");
    const path = rest.join(" ");
    if (
      kind !== "1" ||
      !xy ||
      !/^(?:[.M]M|[.M]D|[MAD]\.|A[MD])$/.test(xy) ||
      sub !== "N..." ||
      !base ||
      !index ||
      !work ||
      !oid ||
      !objectId.test(oid) ||
      !(await eligible(root, path, read))
    )
      return;
    const mode = xy[0] === "A" ? "100644" : base;
    if (
      !regular(mode) ||
      (xy[0] === "A" && base !== "000000") ||
      index !== (xy[0] === "D" ? "000000" : mode) ||
      work !== (xy[1] === "D" ? "000000" : index)
    )
      return;
    let staged: string | null | undefined;
    if (xy[0] === "D") staged = null;
    else if (xy[0] !== ".") {
      const blob = await textObject(read, "blob", oid, remaining);
      if (blob === tooLarge) return "size" as const;
      if (blob === undefined) return;
      staged = blob;
      remaining -= Buffer.byteLength(staged);
    }
    let unstaged: string | null | undefined;
    if (xy[1] === "D") unstaged = null;
    else if (xy[1] === "M") {
      const working = await readWorkingFile(root, path, remaining);
      if (working === tooLarge) return "size" as const;
      unstaged = working;
      if (unstaged === undefined || !plain(unstaged)) return;
      remaining -= Buffer.byteLength(unstaged);
    }
    files.push({
      path,
      ...(staged !== undefined ? { staged } : {}),
      ...(unstaged !== undefined ? { unstaged } : {}),
    });
  }
  for (const path of selected) {
    if (!(await eligible(root, path, read))) return;
    const unstaged = await readWorkingFile(root, path, remaining, true);
    if (unstaged === tooLarge) return "size" as const;
    if (unstaged === undefined || !plain(unstaged)) return;
    remaining -= Buffer.byteLength(unstaged);
    files.push({ path, unstaged, untracked: true });
  }
  return files;
}

export function moveEnvironment() {
  return {
    ...hostGitReadEnvironment(process.env),
    GIT_ALLOW_PROTOCOL: "",
    GIT_NO_LAZY_FETCH: "1",
    GIT_NO_REPLACE_OBJECTS: "1",
    LC_ALL: "C",
  };
}

function repository(
  root: string,
  index?: string,
  quarantine?: { readonly objects: string; readonly alternate: string },
) {
  const signal = AbortSignal.timeout(15_000);
  return async (...args: string[]) => {
    const result = await runBoundedGit({
      executable: "git",
      args: [
        "--no-pager",
        "-c",
        "core.hooksPath=" + devNull,
        "-c",
        "core.splitIndex=false",
        "-C",
        root,
        ...args,
      ],
      env: {
        ...moveEnvironment(),
        ...(index ? { GIT_INDEX_FILE: index } : {}),
        ...(quarantine
          ? {
              GIT_OBJECT_DIRECTORY: quarantine.objects,
              GIT_ALTERNATE_OBJECT_DIRECTORIES: quarantine.alternate,
            }
          : {}),
      },
      signal,
      timeoutMs: 10_000,
      ...(args[0] === "cat-file" ? { maxBuffer: limit } : {}),
    });
    if (result.timedOut) throw new Error("Checkout operation timed out.");
    return result;
  };
}

// Trust modes only from the local base tree. A file must not shadow a
// directory or descend through a file, including on case-insensitive disks.
export async function moveFileModes(
  root: string,
  head: string,
  files: readonly MovedFile[],
  read: ReadGit = repository(root),
) {
  if (!(await unchangedLineEndings(read))) return;
  const tree = await read("ls-tree", "-rz", head);
  if (tree.exitCode !== 0 || tree.stderr) return;
  const names = new Set<string>();
  const directories = new Map<string, string>();
  const key = (name: string) => name.normalize("NFC").toLowerCase();
  const addParents = (path: string) => {
    for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1)) {
      const parent = path.slice(0, i);
      const name = key(parent);
      const existing = directories.get(name);
      if (names.has(name) || (existing !== undefined && existing !== parent)) return false;
      directories.set(name, parent);
    }
    return true;
  };
  const modes = new Map<string, string>();
  for (const row of tree.stdout.split("\0")) {
    if (!row) continue;
    const path = row.slice(row.indexOf("\t") + 1);
    const name = key(path);
    if (names.has(name) || directories.has(name) || !addParents(path)) return;
    names.add(name);
    modes.set(path, row.slice(0, 6));
  }
  const seen = new Set<string>();
  for (const file of files) {
    const { path, staged, unstaged } = file;
    const name = key(path);
    const existing = modes.get(path);
    if (
      seen.has(name) ||
      directories.has(name) ||
      !addParents(path) ||
      (file.untracked
        ? names.has(name) || staged !== undefined || typeof unstaged !== "string"
        : existing
          ? !regular(existing)
          : names.has(name) || typeof staged !== "string") ||
      (staged === undefined && unstaged === undefined) ||
      (staged === null && unstaged !== undefined) ||
      !plain(staged ?? "") ||
      !plain(unstaged ?? "") ||
      !(await eligible(root, path, read))
    )
      return;
    seen.add(name);
    names.add(name);
    if (!existing) modes.set(path, "100644");
  }
  return modes;
}

async function unchangedLineEndings(read: ReadGit) {
  const value = await read("config", "--get", "core.autocrlf");
  return (
    !value.stderr &&
    (value.exitCode === 1 ||
      (value.exitCode === 0 && /^(?:false|0|off|no)$/i.test(value.stdout.trim())))
  );
}

export async function restoredMoveFiles(root: string, files: readonly MovedFile[], index: string) {
  const tree = await repository(root)("write-tree");
  if (tree.exitCode !== 0 || tree.stdout.trim() !== index) return false;
  for (const file of files) {
    const expected = file.unstaged === undefined ? file.staged : file.unstaged;
    if (expected === null) {
      try {
        await lstat(join(root, file.path));
        return false;
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) return false;
      }
    } else if ((await readWorkingFile(root, file.path, limit, file.untracked)) !== expected)
      return false;
  }
  return true;
}

// Build the two trees with an isolated index. The Project's own index, branch
// and working directory stay untouched. Only a new managed checkout uses them.
export async function moveFileTrees(root: string, head: string, files: readonly MovedFile[]) {
  const modes = await moveFileModes(root, head, files);
  if (!modes) throw new Error("The reviewed files are no longer eligible.");
  const temp = await mkdtemp(join(tmpdir(), "octant-move-"));
  try {
    return await buildTrees(repository(root, join(temp, "index")), temp, head, files, modes);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function buildTrees(
  read: ReadGit,
  temp: string,
  head: string,
  files: readonly MovedFile[],
  modes: ReadonlyMap<string, string>,
) {
  const git = async (...args: string[]) => {
    const result = await read(...args);
    if (result.exitCode !== 0 || result.stderr)
      throw new Error("Could not prepare the reviewed changes.");
    return result.stdout.trim();
  };
  const object = async (...args: string[]) => {
    const id = await git(...args);
    if (!objectId.test(id)) throw new Error("Git did not return an object.");
    return id;
  };
  await git("read-tree", head);
  const layer = async (which: "staged" | "unstaged") => {
    for (const file of files) {
      const value = file[which];
      if (value === undefined) continue;
      if (value === null) await git("update-index", "--force-remove", "--", file.path);
      else {
        const blob = join(temp, "blob");
        await writeFile(blob, value, { mode: 0o600 });
        const id = await object("hash-object", "-w", "--no-filters", "--", blob);
        await git(
          "update-index",
          "--add",
          "--cacheinfo",
          modes.get(file.path) + "," + id + "," + file.path,
        );
      }
    }
    return object("write-tree");
  };
  return { index: await layer("staged"), worktree: await layer("unstaged") };
}

// Only a single-parent commit with ordinary identity headers can be replayed
// exactly. In particular, never drop a signature or rewrite a merge as a patch.
function commitTree(raw: string, parent: string) {
  const separator = raw.indexOf("\n\n");
  if (separator < 0 || !plain(raw)) return;
  const fields = raw.slice(0, separator).split("\n");
  const [tree, previous, author, committer] = fields;
  const identity = /^[^<>\r\n]+ <[^<>\r\n]+> \d+ [+-]\d{4}$/;
  if (
    fields.length !== 4 ||
    !tree?.startsWith("tree ") ||
    !objectId.test(tree.slice(5)) ||
    previous !== "parent " + parent ||
    !author?.startsWith("author ") ||
    !identity.test(author.slice(7)) ||
    !committer?.startsWith("committer ") ||
    !identity.test(committer.slice(10))
  )
    return;
  return tree.slice(5);
}

export async function readMoveCommits(
  root: string,
  base: string,
  head: string,
): Promise<readonly MovedCommit[] | undefined> {
  if (!objectId.test(base) || !objectId.test(head) || base === head) return;
  const read = repository(root);
  try {
    if (!(await unchangedLineEndings(read))) return;
    const range = await read(
      "rev-list",
      "--reverse",
      "--first-parent",
      "--ancestry-path",
      base + ".." + head,
      "--",
    );
    if (range.exitCode !== 0 || range.stderr) return;
    let remaining = limit;
    const commits: MovedCommit[] = [];
    let parent = base;
    for (const oid of range.stdout.trim().split("\n")) {
      if (!objectId.test(oid)) return;
      const raw = await textObject(read, "commit", oid, remaining);
      if (typeof raw !== "string" || !commitTree(raw, parent)) return;
      remaining -= Buffer.byteLength(JSON.stringify(raw));
      if (remaining < 0) return;
      const diff = await read(
        "diff-tree",
        "-r",
        "--raw",
        "--no-abbrev",
        "--no-commit-id",
        "--no-renames",
        "--no-ext-diff",
        "--no-textconv",
        "--ignore-submodules=none",
        "-z",
        parent,
        oid,
        "--",
      );
      if (diff.exitCode !== 0 || diff.stderr) return;
      const rows = diff.stdout.split("\0");
      if (rows.pop() !== "" || rows.length % 2) return;
      const files: MovedFile[] = [];
      for (let i = 0; i < rows.length; i += 2) {
        const row = rows[i];
        const path = rows[i + 1];
        if (!row || !path || !(await eligible(root, path, read))) return;
        const [mode, next, , id, kind] = row.slice(1).split(" ");
        if (!row.startsWith(":") || !mode || !next || !id || !objectId.test(id)) return;
        if (
          !(kind === "A" && mode === "000000" && next === "100644") &&
          !(kind === "M" && regular(mode) && mode === next) &&
          !(kind === "D" && regular(mode) && next === "000000")
        )
          return;
        const staged = kind === "D" ? null : await textObject(read, "blob", id, remaining);
        if (staged === undefined || staged === tooLarge) return;
        const file = { path, staged };
        remaining -= Buffer.byteLength(JSON.stringify(file));
        if (remaining < 0) return;
        files.push(file);
      }
      commits.push({ raw, files });
      parent = oid;
    }
    if (parent === head && Buffer.byteLength(JSON.stringify(commits)) <= limit) return commits;
  } catch {
    return;
  }
}

// Rebuild the chain in an isolated object directory first. The destination's
// existing objects are read-only inputs. A refused move leaves no new objects
// in the repository, including when its final working files fail validation.
export async function restoreMoveCommits(
  root: string,
  base: string,
  head: string,
  commits: readonly MovedCommit[],
  files: readonly MovedFile[] | undefined,
  install: boolean,
): Promise<boolean> {
  if (
    !objectId.test(base) ||
    !objectId.test(head) ||
    base === head ||
    !commits.length ||
    Buffer.byteLength(JSON.stringify(commits)) +
      (files ? Buffer.byteLength(JSON.stringify(files)) : 0) >
      limit
  )
    return false;
  let temp: string | undefined;
  try {
    const read = repository(root);
    const location = await read("rev-parse", "--path-format=absolute", "--git-path", "objects");
    const alternate = location.stdout.trimEnd();
    if (
      location.exitCode !== 0 ||
      location.stderr ||
      !isAbsolute(alternate) ||
      alternate.includes(delimiter) ||
      /[\r\n]/.test(alternate)
    )
      return false;
    const folder = await mkdtemp(join(tmpdir(), "octant-commits-"));
    temp = folder;
    const objects = join(folder, "objects");
    await mkdir(objects);
    const rebuild = async (isolated: boolean) => {
      const quarantine = isolated ? { objects, alternate } : undefined;
      const inspect = repository(root, undefined, quarantine);
      const write = repository(
        root,
        join(folder, isolated ? "check-index" : "install-index"),
        quarantine,
      );
      let parent = base;
      const commit = join(folder, "commit");
      for (const item of commits) {
        const expectedTree = commitTree(item.raw, parent);
        if (
          !expectedTree ||
          item.files.some(
            (file) => file.staged === undefined || file.unstaged !== undefined || file.untracked,
          )
        )
          return false;
        const modes = await moveFileModes(root, parent, item.files, inspect);
        if (!modes) return false;
        const trees = await buildTrees(write, folder, parent, item.files, modes);
        if (trees.index !== expectedTree) return false;
        await writeFile(commit, item.raw, { mode: 0o600 });
        const result = await write(
          "hash-object",
          "-t",
          "commit",
          "-w",
          "--no-filters",
          "--",
          commit,
        );
        const oid = result.stdout.trim();
        if (result.exitCode !== 0 || result.stderr || !objectId.test(oid)) return false;
        parent = oid;
      }
      return parent === head && (!files || !!(await moveFileModes(root, head, files, inspect)));
    };
    return (await rebuild(true)) && (!install || (await rebuild(false)));
  } catch {
    return false;
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true });
  }
}
