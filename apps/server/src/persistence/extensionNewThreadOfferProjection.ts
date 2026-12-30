import type { EventEnvelope } from "@octant/contracts/events";
import {
  EXTENSION_NEW_THREAD_OFFER_AGGREGATE,
  EXTENSION_NEW_THREAD_OFFER_EVENT_NAMES,
  decodeExtensionNewThreadOfferChanged,
} from "@octant/contracts/extension-events";
import { readExtensionOfferCutoffSequences } from "./extensionProjection";
import type { Projection } from "./projection";
import type { SqliteConnection } from "./sqlitePort";

export const EXTENSION_NEW_THREAD_OFFER_PROJECTION = "extension-new-thread-offers";

/**
 * Which connectors are marked to be offered in every new thread, rebuilt from
 * the mark events. A later event for the same connector replaces the earlier
 * one; taking a mark away keeps its row with `offered = 0` so a replay lands
 * on the same answer whichever event it reaches last.
 */
export class ExtensionNewThreadOfferProjection implements Projection {
  readonly name = EXTENSION_NEW_THREAD_OFFER_PROJECTION;
  readonly dependencies: ReadonlyArray<string> = ["aggregate-heads"];
  readonly aggregateTypes: ReadonlyArray<string> = [EXTENSION_NEW_THREAD_OFFER_AGGREGATE];

  reset(connection: SqliteConnection): void {
    connection.exec("DELETE FROM extension_new_thread_offer_projection;");
  }

  apply(connection: SqliteConnection, event: EventEnvelope): void {
    if (event.eventVersion !== 1 || event.aggregateType !== EXTENSION_NEW_THREAD_OFFER_AGGREGATE)
      return;
    if (event.eventName !== EXTENSION_NEW_THREAD_OFFER_EVENT_NAMES.changed) return;
    const change = decodeExtensionNewThreadOfferChanged(event.payload);
    if (String(change.extensionId) !== String(event.aggregateId)) {
      throw new Error("A new-thread offer does not match its connector.");
    }
    connection
      .prepare(
        `INSERT INTO extension_new_thread_offer_projection (
          extension_id, offered, aggregate_version, last_sequence
        ) VALUES (?, ?, ?, ?)
        ON CONFLICT (extension_id) DO UPDATE SET
          offered = excluded.offered,
          aggregate_version = excluded.aggregate_version,
          last_sequence = excluded.last_sequence
        WHERE excluded.aggregate_version > extension_new_thread_offer_projection.aggregate_version`,
      )
      .run(
        String(change.extensionId),
        change.offered ? 1 : 0,
        event.aggregateVersion,
        event.globalSequence,
      );
  }
}

/**
 * The active connectors marked to be offered in every new thread, by extension id.
 * Marks recorded before an extension's latest uninstall/reinstall are expired.
 */
export function readExtensionNewThreadOffers(connection: SqliteConnection): ReadonlyArray<string> {
  const rows = connection
    .prepare(
      `SELECT extension_id, last_sequence FROM extension_new_thread_offer_projection
       WHERE offered = 1 ORDER BY extension_id`,
    )
    .all() as Array<{ readonly extension_id: string; readonly last_sequence: number }>;
  if (rows.length === 0) return [];
  const cutoffs = readExtensionOfferCutoffSequences(connection);
  return rows
    .filter((row) => {
      const cutoff = cutoffs.get(row.extension_id);
      return cutoff === undefined || row.last_sequence >= cutoff;
    })
    .map((row) => row.extension_id);
}

/**
 * Unfiltered stored marks (`offered = 1`), used when uninstalling so explicit
 * `offered: false` cleanup events are still journaled for auditability.
 */
export function readRawExtensionNewThreadOffers(
  connection: SqliteConnection,
): ReadonlyArray<string> {
  const rows = connection
    .prepare(
      `SELECT extension_id FROM extension_new_thread_offer_projection
       WHERE offered = 1 ORDER BY extension_id`,
    )
    .all() as Array<{ readonly extension_id: string }>;
  return rows.map((row) => row.extension_id);
}
