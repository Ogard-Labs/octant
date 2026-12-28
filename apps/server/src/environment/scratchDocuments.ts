import type { BigIntStats } from "node:fs";
import { lstat, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import {
  PERSONAL_MOVE_CONTENT_BYTES,
  type MovedFile,
} from "@octant/contracts/thread-move-requests";
import {
  isBootstrapSensitiveIgnoredPath,
  validateBootstrapRelativePath,
} from "@octant/domain/repository-bootstrap-policy";
import { secretGuardRefusal } from "../process/secretGuard";
import { readConfinedWorkFile } from "../folder/workConfinedRead";
import { writeConfinedWorkFile } from "../folder/workConfinedWrite";
import { liveWorkFilesystem as filesystem } from "../folder/workFilesystemPort";
import { portableText } from "./movePreflight";

function allowed(root: string, path: string) {
  const parsed = validateBootstrapRelativePath(path);
  return (
    parsed.ok &&
    portableText(path) &&
    !secretGuardRefusal(join(root, path)) &&
    parsed.segments.every(
      (part) =>
        part === part.trim() &&
        !part.startsWith(".") &&
        !part.endsWith(".") &&
        !/[<>:"|?*\uFFFD]/.test(part) &&
        !/^(?:aux|con|nul|prn|com\d|lpt\d)(?:\.|$)/i.test(part) &&
        !isBootstrapSensitiveIgnoredPath(part) &&
        Buffer.byteLength(part) <= 255,
    )
  );
}

function document(root: string, path: string, text: string) {
  return (
    allowed(root, path) &&
    /\.(?:txt|md|markdown|rst|csv|tsv)$/i.test(path) &&
    !/(?:^|\/)(?:agents?|claude|gemini|instructions?|skills?|copilot-instructions)\.md$/i.test(
      path,
    ) &&
    !text.includes("\0") &&
    Buffer.from(text).toString("utf8") === text &&
    portableText(text) &&
    !/^version https:\/\/git-lfs\.github\.com\/spec\/v1/m.test(text)
  );
}

// Reject names that alias one another on the destination, including a file
// that would need to become a directory on a case-insensitive volume.
export function validScratchDocuments(root: string, files: ReadonlyArray<MovedFile>) {
  const names = new Map<string, string>();
  for (const file of files) {
    if (
      !file.untracked ||
      file.staged !== undefined ||
      typeof file.unstaged !== "string" ||
      !document(root, file.path, file.unstaged)
    )
      return false;
    let prefix = "";
    for (const part of file.path.split("/")) {
      prefix += part;
      const key = prefix.normalize("NFC").toUpperCase();
      const name = prefix === file.path ? prefix : prefix + "/";
      const previous = names.get(key);
      if (previous !== undefined && (previous !== name || prefix === file.path)) return false;
      names.set(key, name);
      prefix += "/";
    }
  }
  return true;
}

export function scratchDocuments(root: string) {
  return scanDocuments(root);
}

const identityAndChanges = (info: BigIntStats) =>
  [info.dev, info.ino, info.mode, info.nlink, info.size, info.ctimeNs, info.mtimeNs].join(":");

async function scanDocuments(root: string, preparedFolders?: ReadonlySet<string>) {
  const files: MovedFile[] = [];
  const inspected = new Map<string, string>();
  let bytes = 0;
  async function scan(folder: string): Promise<boolean> {
    const directory = join(root, folder);
    if ((await realpath(directory)) !== directory) return false;
    const entries = await readdir(directory);
    if (folder && !entries.length && !preparedFolders?.has(folder)) return false;
    for (const entry of entries.sort()) {
      const path = folder ? folder + "/" + entry : entry;
      if (!allowed(root, path)) return false;
      const canonicalPath = join(root, path);
      const info = await lstat(canonicalPath, { bigint: true });
      inspected.set(canonicalPath, identityAndChanges(info));
      if (info.isDirectory()) {
        if (!(await scan(path))) return false;
        continue;
      }
      if (!info.isFile() || info.nlink !== 1n || (info.mode & 0o111n) !== 0n) return false;
      const data = await readConfinedWorkFile({
        filesystem,
        canonicalPath,
        expected: { device: String(info.dev), inode: String(info.ino) },
        unchangedSince: info.ctimeNs,
        maximumBytes: PERSONAL_MOVE_CONTENT_BYTES - bytes,
      });
      if (!data) return false;
      bytes += data.byteLength;
      const unstaged = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
      files.push({ path, untracked: true, unstaged });
    }
    return true;
  }
  try {
    const initial = await lstat(root, { bigint: true });
    if (!initial.isDirectory()) return;
    inspected.set(root, identityAndChanges(initial));
    if (!(await scan("")) || !validScratchDocuments(root, files)) return;
    // A confined read protects a single open file. While reading later files,
    // an earlier document can change or a new entry can appear in any folder.
    if ((await realpath(root)) !== root) return;
    for (const [path, before] of inspected) {
      if (identityAndChanges(await lstat(path, { bigint: true })) !== before) return;
    }
    return { files, bytes };
  } catch {
    // An unreadable file is required content. Never silently omit it.
  }
  return undefined;
}

// Activation can resume after a lost reply or a crash between two writes.
// Only recognize exact copies of prepared documents. Never replace any file.
export async function restoreScratchDocuments(
  root: string,
  files: ReadonlyArray<MovedFile>,
  current: () => boolean,
) {
  const identity = filesystem.currentDirectoryIdentity?.(root);
  if (identity?.canonicalPath !== root || !validScratchDocuments(root, files)) return false;
  const expected = new Map(files.map((file) => [file.path, file.unstaged]));
  const matches = (file: MovedFile) => expected.get(file.path) === file.unstaged;
  // An interrupted exclusive create may have made only the parent directories.
  // Only recovery can accept them. The final inventory must still be complete.
  const preparedFolders = new Set<string>();
  for (const { path } of files) {
    for (let slash = path.indexOf("/"); slash >= 0; slash = path.indexOf("/", slash + 1))
      preparedFolders.add(path.slice(0, slash));
  }
  const before = await scanDocuments(root, preparedFolders);
  if (!before?.files.every(matches)) return false;
  const copied = new Set(before.files.map((file) => file.path));
  for (const file of files) {
    if (copied.has(file.path)) continue;
    if (
      typeof file.unstaged !== "string" ||
      !current() ||
      !(await writeConfinedWorkFile({
        filesystem,
        current,
        allowCreate: true,
        canonicalPath: join(root, file.path),
        parent: { absolutePath: root, identity, remaining: file.path.split("/") },
        bytes: Buffer.from(file.unstaged),
      }))
    )
      return false;
  }
  const after = await scratchDocuments(root);
  return current() && after?.files.length === files.length && after.files.every(matches);
}
