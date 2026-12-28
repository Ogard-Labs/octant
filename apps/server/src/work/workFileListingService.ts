import {
  MAX_WORK_FILE_LISTING_DEPTH,
  MAX_WORK_FILE_LISTING_ENTRIES,
  decodeWorkFileListing,
  type WorkFileListing,
  type WorkFileListingArtifact,
  type WorkFileListingEntry,
  type WorkFileListingResult,
  type WorkFilePrintedPathResult,
  type ThreadId,
  type FolderProject,
} from "@octant/contracts";
import type { PreviewHostId } from "@octant/contracts/previews";
import type { ProjectId } from "@octant/contracts/projects";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { canonicalizeWorkRelativePath, WorkConfinementRejected } from "@octant/domain";
import type { WorkArtifactEntry } from "./workArtifactProjection";
import type { WorkFilesystemPort } from "./workFilesystemPort";
import type { WorkFilePreviewTarget } from "./workFilePreviewRefs";
import {
  compareWorkPathNames,
  joinWorkPath,
  readContainedWorkDirectoryNames,
  resolveContainedWorkPath,
} from "./workPathConfinement";

/**
 * A Work folder is a person's documents directory, so the entries the platform
 * hides are the entries a person expects to be hidden. Skipping them is what
 * keeps `.DS_Store` and editor state out of a panel that exists to show the
 * work, and it is a display decision only: nothing here changes what Work may
 * read or write.
 */
function isHiddenName(name: string): boolean {
  return name.startsWith(".");
}

export interface WorkFileListingRequest {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly project?: FolderProject;
  /** Canonical host path of the folder this thread's Project is bound to. */
  readonly rootPath: string;
  /**
   * Subdirectory to list, relative to the bound folder, or the absolute path of
   * an extra folder (or a directory in one). Absent lists the root.
   */
  readonly directory?: string | undefined;
  /**
   * The Project's extra folders. The root listing offers each as a directory
   * named by its absolute path, and everything listed inside one is named the
   * same way; a relative path is always the main folder's.
   */
  readonly extraFolders?: ReadonlyArray<string> | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface WorkFileListingServiceOptions {
  readonly filesystem: WorkFilesystemPort;
  /**
   * Current artifacts for a Project, which is how a listed file learns it was
   * written by Work rather than merely found in the folder.
   */
  readonly artifactsForProject: (projectId: ProjectId) => ReadonlyArray<WorkArtifactEntry>;
  /**
   * Paths the Project's own turns observed changing in the bound folder. A
   * provider writes with its own tools and never calls the mutation service, so
   * without this most real output would list as a file the folder happened to
   * hold. These carry no artifact facts: watching sees a path change, never a
   * format or a version.
   */
  readonly pathsWrittenByTurns?: (projectId: ProjectId) => ReadonlyArray<string>;
  /**
   * Mints the path-free token a listed file is opened by. Absent on a host that
   * serves no preview, which lists files without making them openable.
   */
  readonly previewRefs?: {
    readonly hostId: PreviewHostId;
    mint(
      projectId: ProjectId,
      relativePath: string,
      project?: FolderProject,
    ): WorkFilePreviewTarget | undefined;
  };
  readonly clock?: () => string;
  readonly maxEntries?: number;
  readonly maxDepth?: number;
}

interface PendingDirectory {
  /** The canonical folder this directory is confined to. */
  readonly root: string;
  /** The extra folder's path its entries are named under; absent for the main folder. */
  readonly prefix: string | undefined;
  readonly absolute: string;
  readonly relative: string;
  readonly depth: number;
}

/**
 * Bounded, read-only listing of the folder bound to a folder thread's Project.
 *
 * Every path this service touches runs the shared Work confinement sequence,
 * and every directory is enumerated through a handle whose identity must match
 * the object confinement resolved, so a symlink planted inside the folder can
 * never make the panel enumerate the rest of the host. Names come out of that
 * enumeration and are then re-resolved individually, which is what keeps an
 * entry from a directory swapped in mid-walk out of the result.
 *
 * The result never carries a host absolute path. Entries are relative to the
 * bound folder, which is the only location identity the renderer is entitled
 * to.
 *
 * Files Work wrote are ordered ahead of the rest of the folder, because the
 * question the panel answers first is "what did this produce". Within each
 * group the order is the walk's own stable name order, so a listing is
 * reproducible.
 */
export class WorkFileListingService {
  readonly #filesystem: WorkFilesystemPort;
  readonly #artifactsForProject: (projectId: ProjectId) => ReadonlyArray<WorkArtifactEntry>;
  readonly #pathsWrittenByTurns: ((projectId: ProjectId) => ReadonlyArray<string>) | undefined;
  readonly #previewRefs: WorkFileListingServiceOptions["previewRefs"];
  readonly #clock: () => string;
  readonly #maxEntries: number;
  readonly #maxDepth: number;

  constructor(options: WorkFileListingServiceOptions) {
    this.#filesystem = options.filesystem;
    this.#artifactsForProject = options.artifactsForProject;
    this.#pathsWrittenByTurns = options.pathsWrittenByTurns;
    this.#previewRefs = options.previewRefs;
    this.#clock = options.clock ?? (() => new Date().toISOString());
    this.#maxEntries = options.maxEntries ?? MAX_WORK_FILE_LISTING_ENTRIES;
    this.#maxDepth = options.maxDepth ?? MAX_WORK_FILE_LISTING_DEPTH;
  }

  /**
   * The preview a click on a path a Project terminal printed opens: a path
   * relative to the bound folder, absolute, or under `~/`, resolved through
   * the same confinement a listing walks, so a path that leaves the folder or
   * a link out of it is refused rather than opened. The answer carries the
   * same path-free token a listing would have minted for the file.
   */
  async resolvePrinted(request: {
    readonly projectId: ProjectId;
    readonly project?: FolderProject;
    /** Canonical host path of the folder the Project is bound to. */
    readonly rootPath: string;
    /**
     * The folder the terminal that printed the path started in, which a
     * relative path is read from. The Project's folder when absent.
     */
    readonly startedIn?: string;
    readonly homeDirectory: string;
    readonly path: string;
  }): Promise<WorkFilePrintedPathResult> {
    if (this.#previewRefs === undefined) return { status: "refused", reason: "no-preview" };
    const printed = request.path;
    if (printed.includes("\u0000")) return { status: "refused", reason: "missing" };
    const absolute = printed.startsWith("~/")
      ? resolve(request.homeDirectory, printed.slice(2))
      : resolve(request.startedIn ?? request.rootPath, printed);
    const inside = relative(request.rootPath, absolute);
    if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      return { status: "refused", reason: "outside-folder" };
    }
    const contained = await resolveContainedWorkPath(this.#filesystem, request.rootPath, absolute);
    if (contained === undefined || !contained.stat.isFile) {
      return { status: "refused", reason: "missing" };
    }
    const path = relative(request.rootPath, contained.canonical).split(sep).join("/");
    const preview = this.#previewRefs.mint(request.projectId, path, request.project);
    if (preview === undefined) return { status: "refused", reason: "no-preview" };
    return {
      status: "resolved",
      path,
      preview: { targetId: preview.targetId, opaqueRef: preview.opaqueRef },
      previewHostId: this.#previewRefs.hostId,
    };
  }

  async list(request: WorkFileListingRequest): Promise<WorkFileListingResult> {
    let relativeDirectory: string | undefined;
    // The folder being listed and the prefix its entries carry: the main
    // folder's entries are relative, an extra folder's are absolute.
    let rootPath = request.rootPath;
    let namePrefix: string | undefined;
    let requested = request.directory;
    if (requested?.startsWith("/") === true) {
      const folder = (request.extraFolders ?? []).find(
        (candidate) => requested === candidate || requested?.startsWith(`${candidate}/`) === true,
      );
      if (folder === undefined) {
        return failed("invalid", "That folder is not inside this Project's folders.");
      }
      rootPath = folder;
      namePrefix = folder;
      requested = requested.slice(folder.length + 1);
    }
    if (requested !== undefined && requested !== "" && requested !== ".") {
      try {
        relativeDirectory = canonicalizeWorkRelativePath(requested);
      } catch (error) {
        if (error instanceof WorkConfinementRejected) {
          return failed("invalid", "That folder is not inside this Project's folder.");
        }
        throw error;
      }
    }

    const canonicalRoot = await this.#canonicalRoot(rootPath);
    if (canonicalRoot === undefined) {
      return failed("unavailable", "This Project's folder could not be read.");
    }

    const startAbsolute =
      relativeDirectory === undefined
        ? canonicalRoot
        : joinWorkPath(canonicalRoot, relativeDirectory);
    const start = await resolveContainedWorkPath(this.#filesystem, canonicalRoot, startAbsolute);
    if (start === undefined || !start.stat.isDirectory) {
      return failed("not-found", "That folder is not inside this Project's folder.");
    }

    const artifacts = this.#artifactIndex(request.projectId);
    const writtenByTurns = new Set(this.#pathsWrittenByTurns?.(request.projectId) ?? []);
    const named = (prefix: string | undefined, relative: string): string =>
      prefix === undefined ? relative : `${prefix}/${relative}`;
    const entries: WorkFileListingEntry[] = [];
    const queue: PendingDirectory[] = [
      {
        root: canonicalRoot,
        prefix: namePrefix,
        absolute: start.canonical,
        relative: relativeDirectory ?? "",
        depth: 0,
      },
    ];
    // The whole-folder listing also walks each extra folder, which the panel
    // shows named by absolute path. A folder that cannot be read is left out,
    // as it is from a runtime's profile, rather than failing the main folder.
    if (namePrefix === undefined && relativeDirectory === undefined) {
      for (const folder of request.extraFolders ?? []) {
        const extraRoot = await this.#canonicalRoot(folder);
        const extraStart =
          extraRoot === undefined
            ? undefined
            : await resolveContainedWorkPath(this.#filesystem, extraRoot, extraRoot);
        if (extraRoot === undefined || extraStart === undefined) continue;
        entries.push({ kind: "directory", path: folder });
        queue.push({
          root: extraRoot,
          prefix: folder,
          absolute: extraStart.canonical,
          relative: "",
          depth: 0,
        });
      }
    }
    let truncated = false;

    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined) break;
      if (request.signal?.aborted === true)
        return failed("unavailable", "The listing was stopped.");
      if (entries.length >= this.#maxEntries) {
        truncated = true;
        break;
      }

      const identity = await resolveContainedWorkPath(
        this.#filesystem,
        current.root,
        current.absolute,
      );
      // A directory that cannot be re-resolved is dropped from the walk, so the
      // listing is missing a subtree. Reporting it as complete would tell the
      // panel there is nothing more to show.
      if (identity === undefined || !identity.stat.isDirectory) {
        truncated = true;
        continue;
      }

      // One more than the remaining budget, so a directory that overflows is
      // reported as truncated rather than silently cut at the boundary.
      const remaining = this.#maxEntries - entries.length;
      const names = await readContainedWorkDirectoryNames(
        this.#filesystem,
        identity.canonical,
        identity.stat,
        remaining + 1,
      );
      if (names === undefined) {
        truncated = true;
        continue;
      }
      if (names.length > remaining) truncated = true;

      for (const name of names.slice(0, remaining)) {
        if (isHiddenName(name)) continue;
        const childAbsolute = joinWorkPath(identity.canonical, name);
        const childRelative = current.relative === "" ? name : `${current.relative}/${name}`;
        const child = await resolveContainedWorkPath(this.#filesystem, current.root, childAbsolute);
        if (child === undefined) continue;

        if (child.stat.isDirectory) {
          entries.push({ kind: "directory", path: named(current.prefix, childRelative) });
          if (current.depth + 1 < this.#maxDepth) {
            queue.push({
              root: current.root,
              prefix: current.prefix,
              absolute: child.canonical,
              relative: childRelative,
              depth: current.depth + 1,
            });
          } else {
            truncated = true;
          }
          continue;
        }
        if (!child.stat.isFile) continue;

        const childName = named(current.prefix, childRelative);
        const artifact = artifacts.get(childName);
        const authored = artifact !== undefined || writtenByTurns.has(childName);
        const preview = this.#previewRefs?.mint(request.projectId, childName, request.project);
        entries.push({
          kind: "file",
          path: childName,
          byteLength: child.stat.size,
          origin: authored ? "authored" : "untouched",
          ...(artifact === undefined ? {} : { artifact }),
          ...(preview === undefined ? {} : { preview }),
        });
      }
    }

    const listing: WorkFileListing = decodeWorkFileListing({
      kind: "work-file-listing",
      threadId: request.threadId,
      projectId: request.projectId,
      ...(relativeDirectory === undefined
        ? namePrefix === undefined
          ? {}
          : { directory: namePrefix }
        : { directory: named(namePrefix, relativeDirectory) }),
      entries: orderWorkFirst(entries),
      ...(this.#previewRefs === undefined ? {} : { previewHostId: this.#previewRefs.hostId }),
      truncated,
      observedAt: this.#clock(),
    });
    return { status: "listed", listing };
  }

  async #canonicalRoot(rootPath: string): Promise<string | undefined> {
    try {
      const canonical = await this.#filesystem.realpath(rootPath);
      const stat = await this.#filesystem.stat(canonical);
      return stat.isDirectory ? canonical : undefined;
    } catch {
      return undefined;
    }
  }

  #artifactIndex(projectId: ProjectId): ReadonlyMap<string, WorkFileListingArtifact> {
    const index = new Map<string, WorkFileListingArtifact>();
    for (const artifact of this.#artifactsForProject(projectId)) {
      // A deleted artifact's path may since have been taken by an unrelated
      // file, so claiming Work wrote it would be a guess.
      if (artifact.deleted) continue;
      index.set(artifact.relativePath, {
        artifactId: artifact.artifactId,
        format: artifact.format,
        sequence: artifact.sequence,
      });
    }
    return index;
  }
}

/**
 * Files Work wrote, then everything else, each in the walk's stable name order.
 * Directories keep their place among the untouched entries: a folder is where
 * the rest of the work lives, not itself an output.
 */
function orderWorkFirst(
  entries: ReadonlyArray<WorkFileListingEntry>,
): ReadonlyArray<WorkFileListingEntry> {
  const authored = entries.filter((entry) => entry.kind === "file" && entry.origin === "authored");
  const rest = entries.filter((entry) => entry.kind !== "file" || entry.origin !== "authored");
  return [
    ...[...authored].sort((left, right) => compareWorkPathNames(left.path, right.path)),
    ...rest,
  ];
}

function failed(
  category: "invalid" | "unauthorized" | "unavailable" | "not-found",
  message: string,
): WorkFileListingResult {
  return { status: "failed", failure: { category, message } };
}
