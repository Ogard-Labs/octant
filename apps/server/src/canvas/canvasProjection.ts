import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  CANVAS_AGGREGATE_TYPE,
  decodeCanvasCreated,
  decodeCanvasId,
  decodeCanvasVersion,
  decodeCanvasVersionAppended,
  decodeCanvasVersionId,
  type CanvasCreated,
  type CanvasId,
  type CanvasVersion,
  type CanvasVersionId,
  type EventEnvelope,
  type ProjectId,
  type UtcTimestamp,
} from "@octant/contracts";
import type { Projection } from "../persistence/projection";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { CANVAS_CREATED, CANVAS_VERSION_APPENDED } from "./canvasEventStore";

/**
 * Current projected state of a single Canvas. The latest immutable version
 * envelope is preserved alongside the full immutable history and provenance-
 * derived indexes so consumers can list, restore, and compare versions without
 * re-replaying the journal.
 */
export interface CanvasProjectionEntry {
  readonly canvasId: CanvasId;
  readonly currentVersion: CanvasVersion;
  readonly versions: ReadonlyArray<CanvasVersion>;
  readonly versionCount: number;
  readonly visualTurnId?: string | null;
  readonly updatedAt: UtcTimestamp;
}

export interface CanvasProvenanceKey {
  /** The Canvas's Project, or null for a Chat Canvas that belongs to its thread alone. */
  readonly projectId: ProjectId | null;
  readonly threadId: string;
  readonly mode: ThreadRoute;
}

/**
 * Rebuildable in-memory Canvas projection. Replays journaled Canvas lifecycle
 * events into current Canvas state plus Project/thread provenance indexes.
 * Idempotent: duplicate or out-of-order older versions never roll state back.
 * A `reset` followed by replay rebuilds the projection identically from the
 * authoritative journal.
 */
export class CanvasProjection implements Projection {
  readonly name = "canvas";
  readonly dependencies: ReadonlyArray<string> = [];
  // Canvases live only in these maps, so every host start must replay them
  // all: resuming from the stored checkpoint left a restarted host with none.
  readonly holdsStateInMemory = true as const;
  readonly aggregateTypes: ReadonlyArray<string> = [CANVAS_AGGREGATE_TYPE];
  readonly #byId = new Map<CanvasId, CanvasProjectionEntry>();
  readonly #byProject = new Map<string, Set<CanvasId>>();
  readonly #byThread = new Map<string, Set<CanvasId>>();

  reset(_connection: SqliteConnection): void {
    this.clear();
  }

  apply(_connection: SqliteConnection, event: EventEnvelope): void {
    if (event.eventVersion !== 1) return;
    if (event.eventName === CANVAS_CREATED) {
      this.applyCreated(decodeCanvasCreated(event.payload));
      return;
    }
    if (event.eventName === CANVAS_VERSION_APPENDED) {
      this.applyVersionAppended(decodeCanvasVersionAppended(event.payload));
    }
  }

  applyCreated(payload: CanvasCreated): void {
    const canvasId = decodeCanvasId(payload.canvasId);
    const version = decodeCanvasVersion(payload.version);
    const existing = this.#byId.get(canvasId);
    if (existing !== undefined && existing.currentVersion.sequence >= version.sequence) {
      return;
    }
    // Earlier hosts published the same inline HTML block with or without a
    // measured snapshot. Both remain Artifacts without a guessed location.
    const first = version.definition.blocks[0];
    const visual =
      payload.renderedText !== undefined ||
      (first?.kind === "design" && first.blockId === "inline-visual" && first.size === "document");
    const turn = payload.visualTurnId === undefined && visual ? null : payload.visualTurnId;
    this.#index(canvasId, version, existing, version.createdAt, turn);
  }

  applyVersionAppended(payload: {
    readonly canvasId: CanvasId;
    readonly version: CanvasVersion;
  }): void {
    const canvasId = decodeCanvasId(payload.canvasId);
    const version = decodeCanvasVersion(payload.version);
    const existing = this.#byId.get(canvasId);
    if (existing === undefined) return;
    if (existing.currentVersion.sequence >= version.sequence) return;
    this.#index(canvasId, version, existing, version.createdAt);
  }

  /**
   * Apply a decoded version envelope directly. Used by replay paths that
   * rebuild from a CanvasReplay event batch. Idempotent against stale or
   * duplicate versions.
   */
  applyVersion(canvasId: CanvasId, version: CanvasVersion): void {
    const id = decodeCanvasId(canvasId);
    const existing = this.#byId.get(id);
    if (existing !== undefined && existing.currentVersion.sequence >= version.sequence) {
      return;
    }
    this.#index(id, version, existing, version.createdAt);
  }

  getById(canvasId: CanvasId): CanvasProjectionEntry | undefined {
    return this.#byId.get(decodeCanvasId(canvasId));
  }

  getVersion(canvasId: CanvasId, versionId: CanvasVersionId): CanvasVersion | undefined {
    const entry = this.getById(canvasId);
    if (entry === undefined) return undefined;
    const id = String(decodeCanvasVersionId(versionId));
    return entry.versions.find((version) => String(version.versionId) === id);
  }

  byProject(projectId: ProjectId): ReadonlyArray<CanvasProjectionEntry> {
    const ids = this.#byProject.get(String(projectId));
    if (ids === undefined) return [];
    return this.#entriesFor(ids).sort((left, right) =>
      left.updatedAt < right.updatedAt ? -1 : left.updatedAt > right.updatedAt ? 1 : 0,
    );
  }

  byThread(key: CanvasProvenanceKey): ReadonlyArray<CanvasProjectionEntry> {
    const ids = this.#byThread.get(threadKey(key));
    if (ids === undefined) return [];
    return this.#entriesFor(ids).sort((left, right) =>
      left.updatedAt < right.updatedAt ? -1 : left.updatedAt > right.updatedAt ? 1 : 0,
    );
  }

  snapshot(): ReadonlyMap<CanvasId, CanvasProjectionEntry> {
    return new Map(this.#byId);
  }

  /**
   * Drop erased Canvases from every index. A purge removes their journal
   * history, but this projection lives in memory and would keep serving them
   * until the next restart.
   */
  evict(canvasIds: ReadonlyArray<string>): void {
    const evicted = new Set(canvasIds);
    for (const id of Array.from(this.#byId.keys())) {
      if (evicted.has(String(id))) this.#byId.delete(id);
    }
    for (const index of [this.#byProject, this.#byThread]) {
      for (const [key, ids] of index) {
        for (const id of Array.from(ids)) {
          if (evicted.has(String(id))) ids.delete(id);
        }
        if (ids.size === 0) index.delete(key);
      }
    }
  }

  clear(): void {
    this.#byId.clear();
    this.#byProject.clear();
    this.#byThread.clear();
  }

  #index(
    canvasId: CanvasId,
    version: CanvasVersion,
    existing: CanvasProjectionEntry | undefined,
    updatedAt: UtcTimestamp,
    visualTurnId = existing?.visualTurnId,
  ): void {
    const versions = mergeVersions(existing?.versions ?? [], version);
    this.#byId.set(canvasId, {
      canvasId,
      currentVersion: version,
      versions,
      versionCount: versions.length,
      ...(visualTurnId === undefined ? {} : { visualTurnId }),
      updatedAt,
    });
    // A Canvas owned by its thread belongs to no Project, so no Project
    // inventory lists it; its thread index is the only way to it.
    const projectId = version.definition.provenance.projectId;
    if (projectId !== null) {
      const projectSet = this.#byProject.get(String(projectId)) ?? new Set<CanvasId>();
      projectSet.add(canvasId);
      this.#byProject.set(String(projectId), projectSet);
    }
    const tk = threadKey(toProvenanceKey(version));
    const threadSet = this.#byThread.get(tk) ?? new Set<CanvasId>();
    threadSet.add(canvasId);
    this.#byThread.set(tk, threadSet);
  }

  #entriesFor(ids: Set<CanvasId>): CanvasProjectionEntry[] {
    const entries: CanvasProjectionEntry[] = [];
    for (const id of ids) {
      const entry = this.#byId.get(id);
      if (entry !== undefined) entries.push(entry);
    }
    return entries;
  }
}

function mergeVersions(
  existing: ReadonlyArray<CanvasVersion>,
  version: CanvasVersion,
): ReadonlyArray<CanvasVersion> {
  const bySequence = new Map<number, CanvasVersion>();
  for (const candidate of existing) bySequence.set(candidate.sequence, candidate);
  bySequence.set(version.sequence, version);
  return [...bySequence.values()].sort((left, right) => left.sequence - right.sequence);
}

function toProvenanceKey(version: CanvasVersion): CanvasProvenanceKey {
  const provenance = version.definition.provenance;
  return {
    projectId: provenance.projectId,
    threadId: String(provenance.threadId),
    mode: provenance.mode,
  };
}

function threadKey(key: CanvasProvenanceKey): string {
  return `${key.mode}:${key.projectId === null ? "thread" : String(key.projectId)}:${key.threadId}`;
}
