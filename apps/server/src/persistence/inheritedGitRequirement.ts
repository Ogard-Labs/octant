import { randomUUID } from "node:crypto";
import { decodeCheckoutSettingsUpdated } from "@octant/contracts";
import { CHECKOUT_SETTINGS_AGGREGATE_ID } from "./checkoutThreadProjection";
import type { Journal } from "./journal";
import type { SqliteConnection } from "./sqlitePort";

/** When "Require a Git repository" stopped being on by default. */
const OFF_BY_DEFAULT_SINCE = Date.parse("2026-12-08T11:24:29.000Z");

const CHECKOUT_SETTINGS = {
  aggregateType: "checkout-settings",
  aggregateId: String(CHECKOUT_SETTINGS_AGGREGATE_ID),
} as const;

/**
 * Turns off a Git requirement nobody chose, and says whether it did.
 *
 * Code settings are journaled whole, so while the requirement was on by
 * default every save of another setting, first run's included, recorded it as
 * on. Turning it on by hand back then meant turning it off first, and that is
 * on record. A store that never recorded it off, and recorded it on before the
 * default changed, therefore only inherited it.
 *
 * The correction is an event like any other save: a rebuild replays it, a
 * window holding the older settings is refused as stale, and the recorded off
 * keeps this from ever undoing a later choice to turn the requirement on.
 */
export function releaseInheritedGitRequirement(input: {
  readonly connection: SqliteConnection;
  readonly journal: Journal;
  readonly now: string;
}): boolean {
  if (!inheritedGitRequirement(input.connection)) return false;
  const latest = input.journal.latestAggregateEvent(CHECKOUT_SETTINGS);
  if (latest === undefined) return false;
  const { settings } = decodeCheckoutSettingsUpdated(latest.payload);
  input.journal.append({
    aggregate: CHECKOUT_SETTINGS,
    expectedVersion: latest.aggregateVersion,
    events: [
      {
        eventId: randomUUID(),
        eventName: "checkout.settings-updated@1",
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: { kind: "system", actorId: "00000000-0000-4000-8000-000000000021" },
        occurredAt: input.now,
        payload: {
          kind: "settings-updated",
          settings: {
            ...settings,
            requireGitRepository: false,
            version: latest.aggregateVersion + 1,
            updatedAt: input.now,
          },
        },
      },
    ],
  });
  return true;
}

function inheritedGitRequirement(connection: SqliteConnection): boolean {
  // The stored payloads, not decoded events: a save from before the setting
  // existed has no value, and decoding would report that as an off.
  const recorded = connection
    .prepare(`
      SELECT occurred_at, json_extract(payload_json, '$.settings.requireGitRepository') AS required
      FROM event_journal
      WHERE stream = ? AND aggregate_id = ?
        AND json_extract(payload_json, '$.settings.requireGitRepository') IS NOT NULL
      ORDER BY aggregate_version
    `)
    .all(CHECKOUT_SETTINGS.aggregateType, CHECKOUT_SETTINGS.aggregateId) as ReadonlyArray<{
    readonly occurred_at: string;
    readonly required: number;
  }>;
  const first = recorded[0];
  return (
    first !== undefined &&
    Date.parse(first.occurred_at) < OFF_BY_DEFAULT_SINCE &&
    recorded.every(({ required }) => Number(required) === 1)
  );
}
