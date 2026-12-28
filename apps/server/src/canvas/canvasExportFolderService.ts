import { AggregateVersion, type EventActor, type UtcTimestamp } from "@octant/contracts";
import {
  CanvasExportFolder,
  MAX_CANVAS_EXPORT_FOLDER_OVERRIDES,
  CANVAS_EXPORT_FOLDER_AGGREGATE_TYPE,
  CANVAS_EXPORT_FOLDER_CHANGED,
  decodeCanvasExportFolderResult,
  decodeCanvasExportFolderSettings,
  type CanvasExportFolderRefusalReason,
  type CanvasExportFolderResult,
  type CanvasExportFolderScope,
  type CanvasExportFolderSettings,
} from "@octant/contracts/canvas-export-folder";
import {
  canvasExportFolderRefusalText,
  judgeCanvasExportFolder,
  resolveCanvasExportFolder,
} from "@octant/domain";
import { Schema } from "effect";
import type { Journal } from "../persistence/journal";
import { ConcurrencyConflict } from "../persistence/journalErrors";
import {
  CANVAS_EXPORT_FOLDER_AGGREGATE_ID,
  CanvasExportFolderChanged,
} from "./canvasExportFolderEventStore";
import { isInsideHomeDirectory } from "./artifactMirrorFilePort";
import type { FolderExportAvailability } from "./folderExportTarget";
import type { CanvasExportFilePort } from "./canvasExportFilePort";

const JOURNAL_REPLAY_BATCH_SIZE = 1_000;
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeFolderChanged = Schema.decodeUnknownSync(CanvasExportFolderChanged);

type JournalPort = Pick<Journal, "append" | "replayAggregate">;

export interface CanvasExportFolderServiceDependencies {
  readonly journal: JournalPort;
  readonly uuid: () => string;
  readonly actor: EventActor;
  readonly clock: () => UtcTimestamp;
  readonly files: Pick<CanvasExportFilePort, "writableFolderIdentity" | "availableLocally">;
  readonly home: string;
  /**
   * The standing access-outside-project grant. The host has no surface to give
   * it yet, so it is false and an outside-home folder is refused.
   */
  readonly standingOutsideApproval: boolean;
}

/**
 * Where each Project's exports go.
 *
 * A choice is journaled and rebuilt on restart, so a folder a person picked
 * survives one, and the folder is judged before it is stored: a folder outside
 * home without the standing grant, or a folder that cannot be written, is
 * refused here rather than discovered during a write.
 */
export class CanvasExportFolderService {
  readonly #dependencies: CanvasExportFolderServiceDependencies;
  #settings: CanvasExportFolderSettings;
  // Identity lasts for this host process. The journal still stores only
  // canonical paths, so bind a replayed choice on its first successful check.
  readonly #identities = new Map<string | undefined, string>();

  constructor(dependencies: CanvasExportFolderServiceDependencies) {
    this.#dependencies = dependencies;
    this.#settings = decodeCanvasExportFolderSettings({
      kind: "canvas-export-folder-settings",
      overrides: [],
      version: 0,
      updatedAt: dependencies.clock(),
    });
    this.#hydrate();
  }

  settings(): CanvasExportFolderSettings {
    return this.#settings;
  }

  /** The folder one Project exports to, the host's fallback included. */
  folderFor(projectId: string | undefined): string | undefined {
    return resolveCanvasExportFolder(this.#settings, projectId);
  }

  availabilityFor(projectId: string | undefined): FolderExportAvailability {
    const folder = this.folderFor(projectId);
    if (folder === undefined) return { kind: "not-chosen" };
    const key = this.#settings.overrides.some((item) => item.projectId === projectId)
      ? projectId
      : undefined;
    const measured = measureCanvasExportFolder(this.#dependencies, folder);
    if (measured.kind === "refused") return measured;
    const previous = this.#identities.get(key);
    if (previous !== undefined && previous !== measured.identity) {
      return { kind: "refused", reason: "The export folder changed. Choose the folder again." };
    }
    this.#identities.set(key, measured.identity);
    return measured;
  }

  /**
   * Record the folder a person chose, for one Project or for the host.
   *
   * The path arrives already resolved from the host's own folder browser; this
   * is where it is judged, journaled, and made durable.
   */
  async choose(input: {
    readonly scope: CanvasExportFolderScope;
    /** The Project to remember it for. Required for the project scope. */
    readonly projectId?: string;
    readonly folder: string;
    readonly expectedVersion: number;
  }): Promise<CanvasExportFolderResult> {
    if (input.scope === "project" && input.projectId === undefined) {
      return this.#refused(
        "canvas-unavailable",
        "That artifact has no Project to remember an export folder for.",
      );
    }
    if (input.expectedVersion !== this.#settings.version) {
      return this.#refused("stale-version", "The export folder changed since you read it.");
    }
    const measured = measureCanvasExportFolder(this.#dependencies, input.folder);
    if (measured.kind === "refused") return this.#refused(measured.code, measured.reason);

    // The platform flag read is asynchronous. Recheck the directory and
    // the authority to replace this choice after another window could act.
    if (
      !(await this.#dependencies.files.availableLocally(input.folder)) ||
      measured.identity !== this.#dependencies.files.writableFolderIdentity(input.folder)
    ) {
      return this.#refused("folder-unavailable", "Choose a folder that is available locally.");
    }
    if (input.expectedVersion !== this.#settings.version) {
      return this.#refused("stale-version", "The export folder changed since you read it.");
    }

    const others = this.#settings.overrides.filter(
      (override) => String(override.projectId) !== String(input.projectId ?? ""),
    );
    // The contract holds one choice per Project up to the bound; making room
    // for a new Project drops the oldest override, because old Projects cannot
    // crowd out new ones — a full bound must not wedge every later choice.
    const retained =
      others.length >= MAX_CANVAS_EXPORT_FOLDER_OVERRIDES
        ? others.slice(others.length - MAX_CANVAS_EXPORT_FOLDER_OVERRIDES + 1)
        : others;
    const next = decodeCanvasExportFolderSettings({
      kind: "canvas-export-folder-settings",
      ...(input.scope === "host"
        ? { fallback: input.folder, overrides: this.#settings.overrides }
        : {
            ...(this.#settings.fallback === undefined ? {} : { fallback: this.#settings.fallback }),
            overrides: [...retained, { projectId: input.projectId, folder: input.folder }],
          }),
      version: decodeAggregateVersion(this.#settings.version + 1),
      updatedAt: this.#dependencies.clock(),
    });
    try {
      this.#append(next);
    } catch (error) {
      if (error instanceof ConcurrencyConflict) {
        return this.#refused("stale-version", "The export folder changed since you read it.");
      }
      throw error;
    }
    this.#settings = next;
    this.#identities.set(input.scope === "host" ? undefined : input.projectId, measured.identity);
    for (const key of this.#identities.keys()) {
      if (key !== undefined && !next.overrides.some((item) => item.projectId === key))
        this.#identities.delete(key);
    }
    return decodeCanvasExportFolderResult({
      kind: "canvas-export-folder-settings",
      settings: next,
    });
  }

  #append(settings: CanvasExportFolderSettings): void {
    this.#dependencies.journal.append({
      aggregate: {
        aggregateType: CANVAS_EXPORT_FOLDER_AGGREGATE_TYPE,
        aggregateId: CANVAS_EXPORT_FOLDER_AGGREGATE_ID,
      },
      expectedVersion: this.#settings.version,
      events: [
        {
          eventId: this.#dependencies.uuid(),
          eventName: CANVAS_EXPORT_FOLDER_CHANGED,
          eventVersion: 1,
          correlationId: this.#dependencies.uuid(),
          actor: this.#dependencies.actor,
          occurredAt: this.#dependencies.clock(),
          payload: { settings },
        },
      ],
    });
  }

  /** Rebuild the last stored choice from the journal, oldest frame to newest. */
  #hydrate(): void {
    let afterVersion = 0;
    let latest: CanvasExportFolderSettings | undefined;
    for (;;) {
      const batch = this.#dependencies.journal.replayAggregate({
        aggregateType: CANVAS_EXPORT_FOLDER_AGGREGATE_TYPE,
        aggregateId: CANVAS_EXPORT_FOLDER_AGGREGATE_ID,
        afterVersion,
        limit: JOURNAL_REPLAY_BATCH_SIZE,
      });
      if (batch.length === 0) break;
      for (const envelope of batch) {
        afterVersion = envelope.aggregateVersion;
        if (envelope.eventName !== CANVAS_EXPORT_FOLDER_CHANGED) continue;
        try {
          latest = decodeFolderChanged(envelope.payload).settings;
        } catch {
          // A frame that no longer decodes is not rewritten into a folder
          // nobody chose; the journal stays authoritative.
        }
      }
      if (batch.length < JOURNAL_REPLAY_BATCH_SIZE) break;
    }
    if (latest !== undefined) this.#settings = latest;
  }

  #refused(reason: CanvasExportFolderRefusalReason, message: string): CanvasExportFolderResult {
    return decodeCanvasExportFolderResult({
      kind: "canvas-export-folder-refused",
      reason,
      message,
    });
  }
}

/** The choice, offer and every write share one folder policy. */
export function measureCanvasExportFolder(
  dependencies: Pick<
    CanvasExportFolderServiceDependencies,
    "home" | "files" | "standingOutsideApproval"
  >,
  folder: string,
) {
  const identity = Schema.is(CanvasExportFolder)(folder)
    ? dependencies.files.writableFolderIdentity(folder)
    : undefined;
  const verdict = judgeCanvasExportFolder({
    folder,
    writable: identity !== undefined,
    insideHome: isInsideHomeDirectory(folder, dependencies.home),
    standingOutsideApproval: dependencies.standingOutsideApproval,
  });
  if (verdict.status === "refused" || identity === undefined) {
    const code = verdict.status === "refused" ? verdict.reason : "folder-unavailable";
    return { kind: "refused", code, reason: canvasExportFolderRefusalText(code) } as const;
  }
  return { kind: "ready", folder, identity } as const;
}
