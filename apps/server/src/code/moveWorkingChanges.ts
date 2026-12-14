import { constants } from "node:fs";
import { lstat, mkdtemp, open, realpath, rm, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import {
  PERSONAL_MOVE_CONTENT_BYTES as limit,
  type MovedFile,
} from "@octant/contracts/thread-move-requests";
import {
  isBootstrapSensitiveIgnoredPath,
  isOsJunkIgnoredFile,
  validateBootstrapRelativePath,
} from "@octant/domain/repository-bootstrap-policy";
import { secretGuardRefusal } from "../process/secretGuard";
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

async function eligible(root: string, path: string, read: ReadGit) {
  const relative = validateBootstrapRelativePath(path);
  if (
    !relative.ok ||
    !plain(path) ||
    relative.segments.some(
      (part) => /^(?:\.git.*|\.lfsconfig|.*[. ])$/i.test(part) || part.includes(":"),
    ) ||
    isOsJunkIgnoredFile(path) ||
    isBootstrapSensitiveIgnoredPath(path) ||
    secretGuardRefusal(join(root, path))
  )
    return false;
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

async function readWorkingFile(root: string, path: string, remaining: number) {
  const name = join(root, path);
  if ((await realpath(name)) !== name) return;
  const info = await lstat(name);
  if (!info.isFile() || info.nlink !== 1) return;
  if (info.size > remaining) return tooLarge;
  const fd = await open(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const actual = await fd.stat();
    if (
      !actual.isFile() ||
      actual.nlink !== 1 ||
      actual.ino !== info.ino ||
      actual.dev !== info.dev ||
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

// Porcelain v2 carries distinct modes and object IDs for HEAD and the index.
// Inspect only ordinary changes. New paths require an explicit git add.
export async function readMoveChanges(root: string, changes: readonly string[], read: ReadGit) {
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
      const size = await read("cat-file", "-s", oid);
      if (size.exitCode !== 0 || size.stderr || !/^\d+$/.test(size.stdout.trim())) return;
      if (Number(size.stdout) > remaining) return "size" as const;
      const blob = await read("cat-file", "blob", oid);
      if (
        blob.exitCode !== 0 ||
        blob.stderr ||
        Buffer.byteLength(blob.stdout) !== Number(size.stdout) ||
        !plain(blob.stdout)
      )
        return;
      staged = blob.stdout;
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

function repository(root: string, index?: string) {
  const signal = AbortSignal.timeout(15_000);
  return async (...args: string[]) => {
    const result = await runBoundedGit({
      executable: "git",
      args: ["--no-pager", "-c", "core.hooksPath=" + devNull, "-C", root, ...args],
      env: {
        ...moveEnvironment(),
        ...(index ? { GIT_INDEX_FILE: index } : {}),
      },
      signal,
      timeoutMs: 10_000,
    });
    if (result.timedOut) throw new Error("Checkout operation timed out.");
    return result;
  };
}

// Trust modes only from the local base tree. A file must not shadow a
// directory or descend through a file, including on case-insensitive disks.
export async function moveFileModes(root: string, head: string, files: readonly MovedFile[]) {
  const read = repository(root);
  if (!(await unchangedLineEndings(read))) return;
  const tree = await read("ls-tree", "-rz", head);
  if (tree.exitCode !== 0 || tree.stderr) return;
  const names = new Map<string, string>();
  const directories = new Set<string>();
  const key = (name: string) => name.normalize("NFC").toLowerCase();
  const parents = (name: string) => {
    const paths = [];
    for (let i = name.indexOf("/"); i !== -1; i = name.indexOf("/", i + 1))
      paths.push(name.slice(0, i));
    return paths;
  };
  const modes = new Map<string, string>();
  for (const row of tree.stdout.split("\0")) {
    if (!row) continue;
    const path = row.slice(row.indexOf("\t") + 1);
    const name = key(path);
    if (names.has(name)) return;
    names.set(name, path);
    for (const parent of parents(name)) directories.add(parent);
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
      parents(name).some((parent) => names.has(parent)) ||
      (existing ? !regular(existing) : names.has(name) || typeof staged !== "string") ||
      (staged === undefined && unstaged === undefined) ||
      (staged === null && unstaged !== undefined) ||
      !plain(staged ?? "") ||
      !plain(unstaged ?? "") ||
      !(await eligible(root, path, read))
    )
      return;
    seen.add(name);
    names.set(name, path);
    for (const parent of parents(name)) directories.add(parent);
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
    } else if ((await readWorkingFile(root, file.path, limit)) !== expected) return false;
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
    const read = repository(root, join(temp, "index"));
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
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
