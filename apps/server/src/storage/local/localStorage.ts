import { lstatSync } from "node:fs";
import { join } from "node:path";
import { CLOUD_DOCUMENT_MAX_BYTES } from "@octant/contracts/cloud-documents";
import { MAX_VIDEO_CLIP_BYTES } from "@octant/contracts/video-generation";
import { statConfinedPath } from "../../confinedPathOpen";
import { liveWorkFilesystem } from "../../folder/workFilesystemPort";
import {
  check,
  current,
  descend,
  guarded,
  identity,
  inspect,
  localOnly,
  LocalStorageError,
  pin,
  requireAccess,
  requireCurrent,
  segments,
  usableName,
  visible,
  requireVisible,
  type Allowed,
  type LocalRoot,
  type LocalRevision,
  type LocalFile,
} from "./localAccess";

export {
  LocalStorageError,
  type LocalRoot,
  type LocalRevision,
  type LocalFile,
} from "./localAccess";
export { writeLocal } from "./localWrite";

export const pinLocalRoot = (path: string) => guarded(() => pin(path));
export const pinLocalChild = (root: LocalRoot, folder: string, allowed: Allowed) =>
  guarded(() => descend(root, folder === "" ? [] : segments(folder), allowed));

interface LocalItem {
  readonly name: string;
  readonly path: string;
  readonly kind: "folder" | "file";
  readonly identity: string;
  readonly size: number;
}

const pageSize = 100;
const pageLimit = 16;

export function listLocal(
  root: LocalRoot,
  folder: string,
  query: string,
  page: number,
  allowed: Allowed,
) {
  return guarded(async () => {
    if (!Number.isInteger(page) || page < 0 || page >= pageLimit)
      throw new LocalStorageError("denied");
    const parent = await pinLocalChild(root, folder, allowed);
    const held = await liveWorkFilesystem.openDirectory(parent.path);
    const items: LocalItem[] = [];
    let more = false;
    try {
      const opened = await held.stat();
      const named = lstatSync(parent.path, { bigint: true });
      check(opened.inode === String(named.ino) && opened.device === String(named.dev));
      requireCurrent(parent, allowed);
      const needle = query.toLowerCase();
      const entries = await held.read(pageSize * pageLimit + 1);
      const names = entries
        .map((e) => e.name)
        .filter((n) => usableName(n) && n.toLowerCase().includes(needle))
        .sort();
      const start = page * pageSize;
      more = start + pageSize < names.length && page + 1 < pageLimit;
      for (const name of names.slice(start, start + pageSize)) {
        requireCurrent(root, allowed);
        requireCurrent(parent, allowed);
        const path = join(parent.path, name);
        if (!visible(path)) continue;
        try {
          const entry = lstatSync(path, { bigint: true });
          if (
            entry.dev !== named.dev ||
            (!entry.isDirectory() && (!entry.isFile() || entry.nlink !== 1n))
          )
            continue;
          // Check the dataless bit before any descriptor open.
          await localOnly(path);
          requireAccess(allowed);
          const info = await statConfinedPath(path);
          if (info.ino !== entry.ino || info.dev !== entry.dev) continue;
          items.push({
            name,
            path: folder ? `${folder}/${name}` : name,
            kind: info.isDirectory() ? "folder" : "file",
            identity: identity(info),
            size: info.isDirectory() ? 0 : Number(info.size),
          });
        } catch {
          // An unreadable, moved or unavailable child conveys no capability.
          requireAccess(allowed);
        }
      }
    } finally {
      await held.close();
    }
    requireCurrent(root, allowed);
    requireCurrent(parent, allowed);
    requireVisible(parent.path);
    return { items: items.filter((item) => visible(join(parent.path, item.name))), more };
  });
}

function openLocal(
  root: LocalRoot,
  path: string,
  allowed: Allowed,
  contents: boolean,
  expected?: LocalRevision,
) {
  return guarded(async () => {
    const parts = segments(path);
    const name = parts.pop();
    check(name);
    const parent = await descend(root, parts, allowed);
    const result = await inspect(
      parent,
      name,
      () => allowed() && current(root),
      contents ? CLOUD_DOCUMENT_MAX_BYTES : MAX_VIDEO_CLIP_BYTES,
      { expected, contents },
    );
    requireCurrent(root, allowed);
    requireCurrent(parent, allowed);
    requireVisible(join(parent.path, name));
    return result;
  });
}

export async function readLocal(
  root: LocalRoot,
  path: string,
  allowed: Allowed,
  expected?: LocalRevision,
): Promise<LocalFile> {
  const { revision, bytes } = await openLocal(root, path, allowed, true, expected);
  requireAccess(allowed);
  return { ...revision, bytes };
}

/** Verify an artifact receipt without materializing a video in memory. */
export async function statLocal(
  root: LocalRoot,
  path: string,
  allowed: Allowed,
): Promise<LocalRevision> {
  const { revision } = await openLocal(root, path, allowed, false);
  requireAccess(allowed);
  return revision;
}
