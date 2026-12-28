import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { constants } from "node:fs";
import { open, realpath, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import type { ProjectId, WindowId } from "@octant/contracts";
import type { ProjectService } from "./projectService";

/** An icon larger than this is a picture, not a favicon; the lookup moves on. */
export const MAX_PROJECT_ICON_BYTES = 262_144;

/**
 * The only places the host looks for a Project's icon, in order, first valid
 * hit wins. A fixed list keeps the read bounded and predictable: the host never
 * walks the folder or expands a pattern, so a large repository costs a handful
 * of failed opens.
 */
export const PROJECT_ICON_CANDIDATES: ReadonlyArray<string> = [
  "favicon.svg",
  "favicon.png",
  "favicon.ico",
  "public/favicon.svg",
  "public/favicon.png",
  "public/favicon.ico",
  "static/favicon.svg",
  "static/favicon.png",
  "static/favicon.ico",
  "app/icon.svg",
  "app/icon.png",
  "app/favicon.ico",
  "src/app/icon.svg",
  "src/app/icon.png",
  "src/app/favicon.ico",
  "assets/icon.svg",
  "assets/icon.png",
  "docs/public/favicon.svg",
  "docs/public/favicon.png",
  "docs/public/favicon.ico",
  "icon.svg",
  "icon.png",
  "logo.svg",
  ...workspaceIconCandidates(),
];

/**
 * A monorepo keeps its favicon in one of its apps, not at the root: two real
 * Projects had theirs only at `apps/web/public/favicon.svg` and
 * `packages/web/public/favicon.svg` and showed letters. The likely app folders
 * are named, not listed from disk, so the lookup stays a fixed list and never
 * walks the folder. They come after every root path, so a root icon wins.
 */
function workspaceIconCandidates(): ReadonlyArray<string> {
  const parents = ["apps", "packages"];
  const apps = ["web", "app", "site", "www", "docs", "frontend", "desktop"];
  const files = ["public/favicon.svg", "public/favicon.png", "public/favicon.ico"];
  return parents.flatMap((parent) =>
    apps.flatMap((app) => files.map((file) => `${parent}/${app}/${file}`)),
  );
}

export type ProjectIconMediaType = "image/svg+xml" | "image/png" | "image/x-icon";

const PROJECT_ICON_MEDIA_TYPES: ReadonlyArray<ProjectIconMediaType> = [
  "image/svg+xml",
  "image/png",
  "image/x-icon",
];

/**
 * The icon types an asker draws, as its `Accept` header names them. A window's
 * renderer draws all three and its request says so (any type, any image, or
 * no header at all). A phone names PNG, and ICO where its system reads one: it
 * never draws an SVG, and a Project whose first icon was `favicon.svg` showed
 * letters there although `favicon.png` lay beside it. Quality values are not
 * weighed, since the candidate order already decides between two accepted
 * types; a range refused with `q=0` is left out.
 */
export function projectIconTypesAccepted(accept: string | null): ReadonlySet<ProjectIconMediaType> {
  if (accept === null || accept.trim() === "") return new Set(PROJECT_ICON_MEDIA_TYPES);
  const named = new Set<ProjectIconMediaType>();
  const refused = new Set<ProjectIconMediaType>();
  let any = false;
  for (const range of accept.split(",")) {
    const [name = "", ...parameters] = range.split(";").map((part) => part.trim().toLowerCase());
    const refuses = parameters.some((parameter) => /^q=0(\.0*)?$/.test(parameter));
    if (name === "*/*" || name === "image/*") {
      if (!refuses) any = true;
      continue;
    }
    // The registered name for an ICO; the host serves it under the older one.
    const type = name === "image/vnd.microsoft.icon" ? "image/x-icon" : name;
    const known = PROJECT_ICON_MEDIA_TYPES.find((candidate) => candidate === type);
    if (known !== undefined) (refuses ? refused : named).add(known);
  }
  // A type refused by name stays refused beside a range that takes any type:
  // the more specific range decides, wherever it stands in the header.
  return new Set(
    PROJECT_ICON_MEDIA_TYPES.filter((type) => !refused.has(type) && (any || named.has(type))),
  );
}

export type ProjectIconLookup =
  | {
      readonly status: "found";
      readonly bytes: Uint8Array<ArrayBuffer>;
      readonly mediaType: ProjectIconMediaType;
      /** Size and modification time: enough to notice an edited file without hashing it. */
      readonly etag: string;
      /** Where it came from; absent means the folder's own icon. */
      readonly source?: "custom" | "found";
      /** For a custom icon: whether the folder also has one, so the page can offer to use it. */
      readonly foundAvailable?: boolean;
    }
  | { readonly status: "none" };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// An icon directory: reserved zero, then type 1 (icon).
const ICO_SIGNATURE = [0x00, 0x00, 0x01, 0x00];
function startsWithAt(text: string, at: number, lowerCaseToken: string): boolean {
  return text.slice(at, at + lowerCaseToken.length).toLowerCase() === lowerCaseToken;
}

/**
 * Whether the text opens as an SVG document: any XML declaration, comments and
 * doctype, then the `<svg` root. It is read in one pass by position, and every
 * search starts where the last one ended. One pattern for the same grammar
 * backtracked exponentially on a file of repeated comment or doctype openers,
 * and this text comes from a Project's folder.
 */
function startsAsSvgDocument(text: string): boolean {
  let at = 0;
  for (;;) {
    while (at < text.length && /\s/.test(text.charAt(at))) at += 1;
    if (startsWithAt(text, at, "<?xml")) {
      const end = text.indexOf("?>", at + 5);
      if (end < 0) return false;
      at = end + 2;
    } else if (startsWithAt(text, at, "<!--")) {
      const end = text.indexOf("-->", at + 4);
      if (end < 0) return false;
      at = end + 3;
    } else if (startsWithAt(text, at, "<!doctype")) {
      // A doctype ends at its ">", unless an internal subset in brackets comes
      // first: the subset may hold ">" of its own.
      let mark = at + 9;
      while (mark < text.length && text.charAt(mark) !== ">" && text.charAt(mark) !== "[") {
        mark += 1;
      }
      if (mark >= text.length) return false;
      if (text.charAt(mark) === "[") {
        const subsetEnd = text.indexOf("]", mark + 1);
        if (subsetEnd < 0) return false;
        mark = text.indexOf(">", subsetEnd + 1);
        if (mark < 0) return false;
      }
      at = mark + 1;
    } else {
      break;
    }
  }
  if (!startsWithAt(text, at, "<svg")) return false;
  const next = text.charAt(at + 4);
  return next === ">" || next === "/" || /\s/.test(next);
}

function startsWith(bytes: Uint8Array, signature: ReadonlyArray<number>): boolean {
  return signature.every((value, index) => bytes[index] === value);
}

export function mediaTypeFor(candidate: string): ProjectIconMediaType | undefined {
  if (candidate.endsWith(".svg")) return "image/svg+xml";
  if (candidate.endsWith(".png")) return "image/png";
  if (candidate.endsWith(".ico")) return "image/x-icon";
  return undefined;
}

/** The extension names the type; the first bytes must agree, or the file is not an icon. */
export function bytesMatch(mediaType: ProjectIconMediaType, bytes: Uint8Array): boolean {
  if (mediaType === "image/png") return startsWith(bytes, PNG_SIGNATURE);
  if (mediaType === "image/x-icon") return startsWith(bytes, ICO_SIGNATURE);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
  } catch {
    return false;
  }
  return startsAsSvgDocument(text);
}

/**
 * macOS `O_NOFOLLOW_ANY` (`<sys/fcntl.h>`), absent from `fs.constants`. Unlike
 * `O_NOFOLLOW`, which guards only the last path component, the kernel refuses
 * the open with ELOOP when any component of the path is a symbolic link.
 */
export const O_NOFOLLOW_ANY_DARWIN = 0x20000000;

export type OpenIconFile = (path: string, flags: number) => Promise<FileHandle>;

/** The one-call strategy: the kernel itself refuses a link anywhere in the path. */
export async function openCandidateDarwin(
  root: string,
  candidate: string,
  openFile: OpenIconFile = open,
): Promise<FileHandle> {
  // Non-blocking so a FIFO named like an icon cannot hold the open.
  return openFile(
    join(root, candidate),
    constants.O_RDONLY | constants.O_NONBLOCK | O_NOFOLLOW_ANY_DARWIN,
  );
}

/** A component opened relative to a handle that is already held. */
export function procFdPath(fd: number, name: string): string {
  return `/proc/self/fd/${fd}/${name}`;
}

/**
 * Linux has no whole-path no-follow flag in Node, so the path is walked through
 * handles: the root is opened as a directory without following a link, and each
 * next component is opened relative to the handle just obtained, again without
 * following one. No step can be redirected, because each is anchored to a
 * handle rather than to a name that may have been swapped. Every intermediate
 * handle is closed, also on failure; the caller closes the returned one.
 */
export async function openCandidateLinux(
  root: string,
  candidate: string,
  openFile: OpenIconFile = open,
): Promise<FileHandle> {
  const names = candidate.split("/");
  const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | (constants.O_NOFOLLOW ?? 0);
  let current = await openFile(root, directoryFlags);
  for (const [index, name] of names.entries()) {
    const last = index === names.length - 1;
    try {
      const next = await openFile(
        procFdPath(current.fd, name),
        last
          ? constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK
          : directoryFlags,
      );
      await current.close();
      current = next;
    } catch (error) {
      await current.close();
      throw error;
    }
  }
  return current;
}

async function openCandidate(
  root: string,
  candidate: string,
  platform: NodeJS.Platform,
  openFile: OpenIconFile,
): Promise<FileHandle | undefined> {
  if (platform === "darwin") return openCandidateDarwin(root, candidate, openFile);
  if (platform === "linux") return openCandidateLinux(root, candidate, openFile);
  // No other platform offers a no-follow open this code can rely on, and an
  // icon is never worth reading through a path that might be redirected.
  return undefined;
}

export async function readCandidate(
  root: string,
  candidate: string,
  platform: NodeJS.Platform,
  openFile: OpenIconFile,
): Promise<Extract<ProjectIconLookup, { status: "found" }> | undefined> {
  const mediaType = mediaTypeFor(candidate);
  if (mediaType === undefined) return undefined;
  try {
    const handle = await openCandidate(root, candidate, platform, openFile);
    if (handle === undefined) return undefined;
    try {
      const details = await handle.stat();
      if (!details.isFile() || details.size > MAX_PROJECT_ICON_BYTES || details.size === 0) {
        return undefined;
      }
      const buffer = new Uint8Array(new ArrayBuffer(MAX_PROJECT_ICON_BYTES + 1));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      // The file may have grown since the stat.
      if (bytesRead > MAX_PROJECT_ICON_BYTES) return undefined;
      const bytes = buffer.slice(0, bytesRead);
      if (!bytesMatch(mediaType, bytes)) return undefined;
      return {
        status: "found",
        bytes,
        mediaType,
        etag: `"${details.size.toString(16)}-${Math.trunc(details.mtimeMs).toString(16)}"`,
      };
    } finally {
      await handle.close();
    }
  } catch {
    // A missing, unreadable, refused or vanished file is simply not this Project's icon.
    return undefined;
  }
}

/**
 * Find the icon inside one Project folder. Reads only the folder it is given.
 * With `accepted`, a candidate of another type is passed over unopened, so the
 * first file the asker can draw wins.
 */
export async function findProjectIcon(
  canonicalRoot: string,
  platform: NodeJS.Platform = process.platform,
  openFile: OpenIconFile = open,
  accepted?: ReadonlySet<ProjectIconMediaType>,
): Promise<ProjectIconLookup> {
  let root: string;
  try {
    root = await realpath(canonicalRoot);
  } catch {
    return { status: "none" };
  }
  for (const candidate of PROJECT_ICON_CANDIDATES) {
    const mediaType = mediaTypeFor(candidate);
    if (accepted !== undefined && (mediaType === undefined || !accepted.has(mediaType))) continue;
    const found = await readCandidate(root, candidate, platform, openFile);
    if (found !== undefined) return found;
  }
  return { status: "none" };
}

export interface ProjectIconReader {
  /** `accepted` names the types the asker draws; without it every type is served. */
  readonly read: (
    windowId: WindowId,
    projectId: ProjectId,
    accepted?: ReadonlySet<ProjectIconMediaType>,
  ) => Promise<ProjectIconLookup>;
}

/** The icon a person chose for a Project, kept in the host's own data folder. */
export interface ProjectCustomIconLookup {
  readonly read: (projectId: ProjectId) => Promise<ProjectIconLookup>;
}

/**
 * Reads the icon for a Project this window can reach: the one the person chose
 * first, then the favicon found in the Project's folder. A Project that is not
 * active or is unknown to this window has no icon. A memory Project has no
 * folder, so only a chosen icon can show there. An asker that cannot draw the
 * chosen icon gets none: the folder's icon is the one the person put aside,
 * so it does not come back on the devices that cannot draw its replacement.
 */
export function createProjectIconReader(dependencies: {
  readonly projects: Pick<ProjectService, "bootstrap">;
  readonly find?: (
    canonicalRoot: string,
    accepted?: ReadonlySet<ProjectIconMediaType>,
  ) => Promise<ProjectIconLookup>;
  readonly custom?: ProjectCustomIconLookup;
}): ProjectIconReader {
  const find =
    dependencies.find ??
    ((canonicalRoot, accepted) => findProjectIcon(canonicalRoot, process.platform, open, accepted));
  return {
    read: async (windowId, projectId, accepted) => {
      const bootstrap = await dependencies.projects.bootstrap(windowId);
      const project = bootstrap.active.find((candidate) => candidate.id === projectId);
      if (project === undefined) return { status: "none" };
      const found: ProjectIconLookup =
        project.type === THREAD_ROUTE.text
          ? { status: "none" }
          : await find(project.binding.canonicalRoot, accepted);
      const chosen = (await dependencies.custom?.read(projectId)) ?? { status: "none" };
      if (chosen.status === "found") {
        if (accepted !== undefined && !accepted.has(chosen.mediaType)) return { status: "none" };
        return { ...chosen, source: "custom", foundAvailable: found.status === "found" };
      }
      return found;
    },
  };
}
