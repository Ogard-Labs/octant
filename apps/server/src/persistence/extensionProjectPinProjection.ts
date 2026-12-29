import type { EventEnvelope } from "@octant/contracts/events";
import {
  EXTENSION_PROJECT_PIN_AGGREGATE,
  EXTENSION_PROJECT_PIN_EVENT_NAMES,
  decodeExtensionProjectOfferChanged,
  decodeExtensionProjectPinChanged,
  type ExtensionProjectOfferMode,
} from "@octant/contracts/extension-events";
import type { Projection } from "./projection";
import type { SqliteConnection } from "./sqlitePort";

export const EXTENSION_PROJECT_PIN_PROJECTION = "extension-project-pins";

interface PinRow {
  readonly project_id: string;
  readonly extension_id: string;
}

interface OverrideRow {
  readonly project_id: string;
  readonly extension_id: string;
  readonly mode: "pin" | "suppress";
}

interface ModeRow {
  readonly mode: ExtensionProjectOfferMode;
}

/**
 * Per-Project automatic offer overrides (`inherit`, `pin`, `suppress`), rebuilt
 * from both frozen legacy `extension.project-pin-changed@1` events and
 * `extension.project-offer-changed@1` events. A later event for the same Project
 * and extension replaces the earlier one; `inherit` keeps its row with
 * `pinned = 0, mode = 'inherit'` so replay lands on the same answer regardless
 * of event order.
 */
export class ExtensionProjectPinProjection implements Projection {
  readonly name = EXTENSION_PROJECT_PIN_PROJECTION;
  readonly dependencies: ReadonlyArray<string> = ["aggregate-heads"];
  readonly aggregateTypes: ReadonlyArray<string> = [EXTENSION_PROJECT_PIN_AGGREGATE];

  reset(connection: SqliteConnection): void {
    connection.exec("DELETE FROM extension_project_pin_projection;");
  }

  apply(connection: SqliteConnection, event: EventEnvelope): void {
    if (event.eventVersion !== 1 || event.aggregateType !== EXTENSION_PROJECT_PIN_AGGREGATE) return;
    let projectId: string;
    let extensionId: string;
    let mode: ExtensionProjectOfferMode;
    if (event.eventName === EXTENSION_PROJECT_PIN_EVENT_NAMES.changed) {
      const change = decodeExtensionProjectPinChanged(event.payload);
      projectId = String(change.projectId);
      extensionId = String(change.extensionId);
      mode = change.pinned ? "pin" : "inherit";
    } else if (event.eventName === EXTENSION_PROJECT_PIN_EVENT_NAMES.offerChanged) {
      const change = decodeExtensionProjectOfferChanged(event.payload);
      projectId = String(change.projectId);
      extensionId = String(change.extensionId);
      mode = change.mode;
    } else {
      return;
    }
    if (projectId !== String(event.aggregateId)) {
      throw new Error("Extension Project pin does not match its Project.");
    }
    connection
      .prepare(
        `INSERT INTO extension_project_pin_projection (
          project_id, extension_id, pinned, mode, aggregate_version, last_sequence
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (project_id, extension_id) DO UPDATE SET
          pinned = excluded.pinned,
          mode = excluded.mode,
          aggregate_version = excluded.aggregate_version,
          last_sequence = excluded.last_sequence
        WHERE excluded.aggregate_version > extension_project_pin_projection.aggregate_version`,
      )
      .run(
        projectId,
        extensionId,
        mode === "pin" ? 1 : 0,
        mode,
        event.aggregateVersion,
        event.globalSequence,
      );
  }
}

/** The pinned plugins of one Project, or of every Project when none is named. */
export function readExtensionProjectPins(
  connection: SqliteConnection,
  projectId?: string,
): ReadonlyArray<{ readonly projectId: string; readonly extensionId: string }> {
  const rows = (
    projectId === undefined
      ? connection
          .prepare(
            `SELECT project_id, extension_id FROM extension_project_pin_projection
             WHERE mode = 'pin' ORDER BY project_id, extension_id`,
          )
          .all()
      : connection
          .prepare(
            `SELECT project_id, extension_id FROM extension_project_pin_projection
             WHERE mode = 'pin' AND project_id = ? ORDER BY extension_id`,
          )
          .all(projectId)
  ) as PinRow[];
  return rows.map((row) => ({ projectId: row.project_id, extensionId: row.extension_id }));
}

/** Non-default Project offer overrides (`pin` or `suppress`). */
export function readExtensionProjectOverrides(
  connection: SqliteConnection,
  projectId?: string,
): ReadonlyArray<{
  readonly projectId: string;
  readonly extensionId: string;
  readonly mode: "pin" | "suppress";
}> {
  const rows = (
    projectId === undefined
      ? connection
          .prepare(
            `SELECT project_id, extension_id, mode FROM extension_project_pin_projection
             WHERE mode IN ('pin', 'suppress') ORDER BY project_id, extension_id`,
          )
          .all()
      : connection
          .prepare(
            `SELECT project_id, extension_id, mode FROM extension_project_pin_projection
             WHERE mode IN ('pin', 'suppress') AND project_id = ? ORDER BY extension_id`,
          )
          .all(projectId)
  ) as OverrideRow[];
  return rows.map((row) => ({
    projectId: row.project_id,
    extensionId: row.extension_id,
    mode: row.mode,
  }));
}

/** Current automatic offer mode for one Project and extension (`inherit` when absent). */
export function readExtensionProjectOfferMode(
  connection: SqliteConnection,
  projectId: string,
  extensionId: string,
): ExtensionProjectOfferMode {
  const row = connection
    .prepare(
      `SELECT mode FROM extension_project_pin_projection
       WHERE project_id = ? AND extension_id = ?`,
    )
    .get(projectId, extensionId) as ModeRow | undefined;
  return row?.mode ?? "inherit";
}
