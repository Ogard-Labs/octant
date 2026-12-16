import type { EventEnvelope } from "@octant/contracts/events";
import {
  BUNDLED_PLUGIN_SWITCH_AGGREGATE,
  BUNDLED_PLUGIN_SWITCH_EVENT_NAMES,
  decodeBundledPluginSwitched,
} from "@octant/contracts/extension-events";
import type { Projection } from "./projection";
import type { SqliteConnection } from "./sqlitePort";

export const BUNDLED_PLUGIN_SWITCH_PROJECTION = "bundled-plugin-switches";

/**
 * The switch a person last set for each plugin built into Octant, rebuilt
 * from the switch events. A later event for the same plugin replaces the
 * earlier one, so a replay lands on the same answer.
 */
export class BundledPluginSwitchProjection implements Projection {
  readonly name = BUNDLED_PLUGIN_SWITCH_PROJECTION;
  readonly dependencies: ReadonlyArray<string> = ["aggregate-heads"];
  readonly aggregateTypes: ReadonlyArray<string> = [BUNDLED_PLUGIN_SWITCH_AGGREGATE];

  reset(connection: SqliteConnection): void {
    connection.exec("DELETE FROM bundled_plugin_switch_projection;");
  }

  apply(connection: SqliteConnection, event: EventEnvelope): void {
    if (event.eventVersion !== 1 || event.aggregateType !== BUNDLED_PLUGIN_SWITCH_AGGREGATE) return;
    if (event.eventName !== BUNDLED_PLUGIN_SWITCH_EVENT_NAMES.switched) return;
    const change = decodeBundledPluginSwitched(event.payload);
    if (String(change.extensionId) !== String(event.aggregateId)) {
      throw new Error("Bundled plugin switch does not match its plugin.");
    }
    connection
      .prepare(
        `INSERT INTO bundled_plugin_switch_projection (
          extension_id, desired, aggregate_version, last_sequence
        ) VALUES (?, ?, ?, ?)
        ON CONFLICT (extension_id) DO UPDATE SET
          desired = excluded.desired,
          aggregate_version = excluded.aggregate_version,
          last_sequence = excluded.last_sequence
        WHERE excluded.aggregate_version > bundled_plugin_switch_projection.aggregate_version`,
      )
      .run(
        String(change.extensionId),
        change.desired ? 1 : 0,
        event.aggregateVersion,
        event.globalSequence,
      );
  }
}

export interface BundledPluginSwitch {
  readonly desired: boolean;
  readonly stateVersion: number;
}

/** A plugin nobody switched is on at version 0. */
export const UNSWITCHED_BUNDLED_PLUGIN: BundledPluginSwitch = { desired: true, stateVersion: 0 };

function switchOf(row: {
  readonly desired: number;
  readonly aggregate_version: number;
}): BundledPluginSwitch {
  return { desired: row.desired === 1, stateVersion: row.aggregate_version };
}

/** The switch for one bundled plugin and the version a change must name. */
export function readBundledPluginSwitch(
  connection: SqliteConnection,
  extensionId: string,
): BundledPluginSwitch {
  const row = connection
    .prepare(
      `SELECT desired, aggregate_version FROM bundled_plugin_switch_projection
       WHERE extension_id = ?`,
    )
    .get(extensionId) as
    | { readonly desired: number; readonly aggregate_version: number }
    | undefined;
  return row === undefined ? UNSWITCHED_BUNDLED_PLUGIN : switchOf(row);
}

/**
 * Every switch a person has set, by extension id, in one statement. The
 * extension snapshot behind every thread list needs them all, and reading
 * them one plugin at a time added a statement to each list read for every
 * bundled plugin that shipped. The table holds at most one row per bundled
 * plugin.
 */
export function readBundledPluginSwitches(
  connection: SqliteConnection,
): ReadonlyMap<string, BundledPluginSwitch> {
  const rows = connection
    .prepare(
      `SELECT extension_id, desired, aggregate_version FROM bundled_plugin_switch_projection`,
    )
    .all() as ReadonlyArray<{
    readonly extension_id: string;
    readonly desired: number;
    readonly aggregate_version: number;
  }>;
  return new Map(rows.map((row) => [row.extension_id, switchOf(row)] as const));
}
