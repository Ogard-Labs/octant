import type { ProjectId } from "@octant/contracts/projects";
import {
  decodePreviewOpaqueRef,
  decodePreviewTargetId,
  type PreviewHostId,
  type PreviewOpaqueRef,
  type PreviewTargetId,
  type PreviewTarget,
} from "@octant/contracts/previews";

export interface FilePreviewTarget {
  readonly targetId: PreviewTargetId;
  readonly opaqueRef: PreviewOpaqueRef;
}

/**
 * How many files one Project may hold preview references for at once. A listing
 * is already bounded, so this only has to outlast a few listings of the same
 * folder; past it the oldest reference is forgotten and the next listing mints
 * it again.
 */
const MAX_REFS_PER_PROJECT = 4_000;

export interface FilePreviewRefsOptions {
  readonly hostId: PreviewHostId;
  readonly uuid: () => string;
  readonly maxRefsPerProject?: number;
}

/**
 * The renderer-facing token for a file in a bound folder or checkout, and
 * the server-private path it stands for.
 *
 * Preview targets are path-free by contract: the renderer holds a token and the
 * host holds the mapping, so a client can never name a path and have it opened.
 * Work needs that for ordinary files too, not only for recorded artifacts,
 * because the Files tool lists the whole folder.
 *
 * A token is minted when the listing observes a path and reused for as long as
 * that Project remembers it, so reopening the same file selects the tab it
 * already has rather than opening a second one. Forgetting a token is safe: the
 * next listing mints another, and a token the host does not recognise resolves
 * to nothing rather than to a guess.
 *
 * Nothing here decides authority. A resolved path is still confined to the
 * Project root by the preview service, and the preview route still requires the
 * window's active Project to be the one the target names.
 */
export class FilePreviewRefs<Source> {
  /** The preview host these targets belong to, carried on every listing. */
  readonly hostId: PreviewHostId;
  readonly #uuid: () => string;
  readonly #maxPerProject: number;
  /** Project → relative path → target, so one path keeps one identity. */
  readonly #byPath = new Map<string, Map<string, FilePreviewTarget>>();

  readonly #byRef = new Map<
    string,
    { readonly projectId: string; readonly targetId: PreviewTargetId; readonly source: Source }
  >();

  constructor(options: FilePreviewRefsOptions) {
    this.hostId = options.hostId;
    this.#uuid = options.uuid;
    this.#maxPerProject = options.maxRefsPerProject ?? MAX_REFS_PER_PROJECT;
  }

  /**
   * The target for this path, minted on first sight and stable after it.
   *
   * Stability is what makes reopening a file select the tab it already has:
   * preview tabs are the same surface when their target ids match, so a fresh
   * id per click would stack a second tab on every open.
   */
  remember(projectId: ProjectId, source: Source): FilePreviewTarget {
    const key = JSON.stringify(source);
    const project = String(projectId);
    let paths = this.#byPath.get(project);
    if (paths === undefined) {
      paths = new Map();
      this.#byPath.set(project, paths);
    }
    const existing = paths.get(key);
    if (existing !== undefined) return existing;

    if (paths.size >= this.#maxPerProject) {
      // Insertion order is the eviction order: the oldest path this Project
      // remembers is the one least likely to be on screen.
      const oldest = paths.keys().next();
      if (!oldest.done) {
        const evicted = paths.get(oldest.value);
        paths.delete(oldest.value);
        if (evicted !== undefined) this.#byRef.delete(String(evicted.opaqueRef));
      }
    }
    const target: FilePreviewTarget = {
      targetId: decodePreviewTargetId(this.#uuid()),
      opaqueRef: decodePreviewOpaqueRef(this.#uuid()),
    };
    paths.set(key, target);
    this.#byRef.set(String(target.opaqueRef), {
      projectId: project,
      targetId: target.targetId,
      source,
    });
    return target;
  }

  lookup(
    target: Pick<PreviewTarget, "projectId" | "opaqueRef" | "targetId" | "hostId">,
  ): Source | undefined {
    const record = this.#byRef.get(target.opaqueRef);
    return target.hostId === this.hostId &&
      record?.projectId === target.projectId &&
      record.targetId === target.targetId
      ? record.source
      : undefined;
  }
}
