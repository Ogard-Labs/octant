import type { CanvasId } from "@octant/contracts/canvas";
import {
  CANVAS_EXPORT_HISTORY_LIMIT,
  type CanvasExportHistory,
  type CanvasExportHistoryEntry,
  type CanvasExportIntentRecorded,
  type CanvasExportRecorded,
} from "@octant/contracts/canvas-export";
import type { UtcTimestamp } from "@octant/contracts/events";
import { FOLDER_EXPORT_TARGET_ID } from "./folderExportTarget";

type Entries = ReadonlyArray<CanvasExportHistoryEntry>;

function outcomeOf(
  record: CanvasExportIntentRecorded | CanvasExportRecorded,
): CanvasExportHistoryEntry["outcome"] {
  if (record.kind === "canvas-export-intent") return { kind: "unconfirmed" };
  if (record.outcome.kind === "unconfirmed") return { kind: "unconfirmed", interrupted: true };
  if (record.outcome.kind === "refused") return record.outcome;
  const { receipt } = record.outcome;
  return record.targetId === FOLDER_EXPORT_TARGET_ID && receipt.kind === "path"
    ? { kind: "saved", path: receipt.path }
    : { kind: "exported" };
}

/** Order by journal append, even if the host clock moves back. An outcome replaces its intent. */
function recent(previous: Entries, entry: CanvasExportHistoryEntry): Entries {
  const entries = [entry, ...previous.filter((item) => item.exportId !== entry.exportId)];
  const receipt = entries.findIndex(
    ({ outcome }) => outcome.kind === "saved" || outcome.kind === "exported",
  );
  return entries.filter((_, index) => index < CANVAS_EXPORT_HISTORY_LIMIT || index === receipt);
}

/** Rebuilt from the existing journal. A run of publishes cannot crowd out the folder's history. */
export class CanvasExportHistoryProjection {
  readonly #all = new Map<CanvasId, Entries>();
  readonly #folder = new Map<CanvasId, Entries>();

  entries(canvasId: CanvasId, scope: CanvasExportHistory["scope"]): Entries {
    return (scope === "folder" ? this.#folder : this.#all).get(canvasId) ?? [];
  }

  apply(record: CanvasExportIntentRecorded | CanvasExportRecorded, recordedAt: UtcTimestamp): void {
    const {
      canvasId,
      exportId,
      approvalId,
      versionId,
      sequence,
      targetId,
      destinationLabel,
      format,
    } = record;
    const entry: CanvasExportHistoryEntry = {
      exportId,
      approvalId,
      versionId,
      sequence,
      targetId,
      destinationLabel,
      format,
      recordedAt,
      ...(record.frames === undefined ? {} : { frameCount: record.frames.frameIds.length }),
      outcome: outcomeOf(record),
    };
    this.#all.set(canvasId, recent(this.entries(canvasId, "all"), entry));
    if (targetId === FOLDER_EXPORT_TARGET_ID) {
      this.#folder.set(canvasId, recent(this.entries(canvasId, "folder"), entry));
    }
  }
}
