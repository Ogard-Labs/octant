import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AggregateId,
  AggregateVersion,
  EventActor,
  EventId,
  EventName,
  UtcTimestamp,
} from "@octant/contracts";
import {
  EXTENSION_PROJECT_PIN_AGGREGATE,
  EXTENSION_PROJECT_PIN_EVENT_NAMES,
} from "@octant/contracts/extension-events";
import { Schema } from "effect";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ExtensionProjectPinProjection } from "../persistence/extensionProjectPinProjection";
import { rebuildProjection } from "../persistence/projection";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { ExtensionProjectPinStore } from "./extensionProjectPinStore";

const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeEventName = Schema.decodeUnknownSync(EventName);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

const actorId = "70000000-0000-4000-8000-000000000001";
const deviceActorId = "70000000-0000-4000-8000-000000000009";
const docs = "71000000-0000-4000-8000-000000000001";
const tracker = "71000000-0000-4000-8000-000000000002";
const projectA = "72000000-0000-4000-8000-00000000000a";
const projectB = "72000000-0000-4000-8000-00000000000b";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function store() {
  const directory = mkdtempSync(join(tmpdir(), "octant-project-pins-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => "2026-10-20T12:00:00.000Z");
  const registries = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: registries.events,
    projections: registries.projections,
    clock: () => "2026-10-20T12:00:00.000Z",
  });
  let counter = 0;
  return {
    connection,
    journal,
    pins: new ExtensionProjectPinStore({
      journal,
      connection,
      uuid: () => `73000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
      clock: () => "2026-10-20T12:00:00.000Z",
      actor: { kind: "local-user", actorId } as never,
    }),
  };
}

describe("plugins pinned to a Project", () => {
  it("records a pin per Project, lists it, and takes it back", () => {
    const { pins } = store();
    expect(pins.set(projectA, docs, true)).toBe("recorded");
    expect(pins.set(projectA, tracker, true)).toBe("recorded");
    expect(pins.set(projectB, docs, true)).toBe("recorded");
    expect(pins.list(projectA)).toEqual([docs, tracker]);
    expect(pins.list(projectB)).toEqual([docs]);
    expect(pins.set(projectA, docs, false)).toBe("recorded");
    expect(pins.list(projectA)).toEqual([tracker]);
    expect(pins.listAll()).toEqual([
      { projectId: projectA, extensionId: tracker },
      { projectId: projectB, extensionId: docs },
    ]);
  });

  it("does nothing for a pin that already stands, and refuses an id that is not one", () => {
    const { pins, connection } = store();
    expect(pins.set(projectA, docs, true)).toBe("recorded");
    const before = (
      connection.prepare("SELECT count(*) AS n FROM event_journal").get() as { n: number }
    ).n;
    expect(pins.set(projectA, docs, true)).toBe("recorded");
    expect(
      (connection.prepare("SELECT count(*) AS n FROM event_journal").get() as { n: number }).n,
    ).toBe(before);
    expect(pins.set(projectA, "not-a-plugin", true)).toBe("refused");
  });

  it("forgets a plugin everywhere once it is gone, and the projection rebuilds to the same answer", () => {
    const { pins, connection, journal } = store();
    pins.set(projectA, docs, true);
    pins.set(projectB, docs, true);
    pins.set(projectB, tracker, true);
    pins.forgetExtension(docs);
    expect(pins.listAll()).toEqual([{ projectId: projectB, extensionId: tracker }]);
    rebuildProjection({
      connection,
      journal,
      projection: new ExtensionProjectPinProjection(),
      clock: () => "2026-10-20T12:00:00.000Z",
    });
    expect(pins.listAll()).toEqual([{ projectId: projectB, extensionId: tracker }]);
  });

  it("replays legacy project-pin-changed events with pinned=false as inherit rather than suppress", () => {
    const { pins, connection, journal } = store();
    const actor = decodeActor({ kind: "local-user", actorId });
    journal.append({
      aggregate: {
        aggregateType: EXTENSION_PROJECT_PIN_AGGREGATE,
        aggregateId: decodeAggregateId(projectA),
      },
      expectedVersion: decodeAggregateVersion(0),
      events: [
        {
          eventId: decodeEventId("73000000-0000-4000-8000-000000000101"),
          eventName: decodeEventName(EXTENSION_PROJECT_PIN_EVENT_NAMES.changed),
          eventVersion: 1,
          correlationId: decodeEventId("73000000-0000-4000-8000-000000000101"),
          actor,
          occurredAt: decodeTimestamp("2026-10-20T12:00:00.000Z"),
          payload: { projectId: projectA, extensionId: docs, pinned: true },
        },
        {
          eventId: decodeEventId("73000000-0000-4000-8000-000000000102"),
          eventName: decodeEventName(EXTENSION_PROJECT_PIN_EVENT_NAMES.changed),
          eventVersion: 1,
          correlationId: decodeEventId("73000000-0000-4000-8000-000000000102"),
          actor,
          occurredAt: decodeTimestamp("2026-10-20T12:00:01.000Z"),
          payload: { projectId: projectA, extensionId: docs, pinned: false },
        },
        {
          eventId: decodeEventId("73000000-0000-4000-8000-000000000103"),
          eventName: decodeEventName(EXTENSION_PROJECT_PIN_EVENT_NAMES.changed),
          eventVersion: 1,
          correlationId: decodeEventId("73000000-0000-4000-8000-000000000103"),
          actor,
          occurredAt: decodeTimestamp("2026-10-20T12:00:02.000Z"),
          payload: { projectId: projectA, extensionId: tracker, pinned: true },
        },
      ],
    });
    expect(pins.modeFor(projectA, docs)).toBe("inherit");
    expect(pins.modeFor(projectA, tracker)).toBe("pin");
    expect(pins.list(projectA)).toEqual([tracker]);
    expect(pins.listSuppressed(projectA)).toEqual([]);
    expect(pins.listOverrides(projectA)).toEqual([
      { projectId: projectA, extensionId: tracker, mode: "pin" },
    ]);

    rebuildProjection({
      connection,
      journal,
      projection: new ExtensionProjectPinProjection(),
      clock: () => "2026-10-20T12:00:05.000Z",
    });
    expect(pins.modeFor(projectA, docs)).toBe("inherit");
    expect(pins.modeFor(projectA, tracker)).toBe("pin");
    expect(pins.listOverrides(projectA)).toEqual([
      { projectId: projectA, extensionId: tracker, mode: "pin" },
    ]);
  });

  it("backfills mode from pinned in Migration 155", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-project-pins-m155-"));
    directories.push(directory);
    const connection = openSqlite(join(directory, "octant.sqlite3"));
    const before155 = MIGRATIONS.filter((migration) => migration.version <= 154);
    applyMigrations(connection, before155, () => "2026-10-20T12:00:00.000Z");
    connection
      .prepare(
        `INSERT INTO extension_project_pin_projection (
           project_id, extension_id, pinned, aggregate_version, last_sequence
         ) VALUES (?, ?, 1, 1, 1), (?, ?, 0, 2, 2)`,
      )
      .run(projectA, docs, projectA, tracker);

    applyMigrations(connection, MIGRATIONS, () => "2026-10-20T12:00:01.000Z");
    const rows = connection
      .prepare(
        `SELECT extension_id, pinned, mode FROM extension_project_pin_projection ORDER BY extension_id`,
      )
      .all();
    expect(rows).toEqual([
      { extension_id: docs, pinned: 1, mode: "pin" },
      { extension_id: tracker, pinned: 0, mode: "inherit" },
    ]);
  });

  it("supports tri-state modes, keeps legacy set(false) from overwriting suppress, and clears both pin and suppress on uninstall", () => {
    const { pins, connection, journal } = store();
    expect(pins.setMode(projectA, docs, "suppress")).toBe("recorded");
    expect(pins.setMode(projectA, tracker, "pin")).toBe("recorded");
    expect(pins.modeFor(projectA, docs)).toBe("suppress");
    expect(pins.list(projectA)).toEqual([tracker]);
    expect(pins.listSuppressed(projectA)).toEqual([docs]);
    expect(pins.listOverrides(projectA)).toEqual([
      { projectId: projectA, extensionId: docs, mode: "suppress" },
      { projectId: projectA, extensionId: tracker, mode: "pin" },
    ]);

    // Idempotent repeat appends zero events.
    const countEvents = () =>
      (connection.prepare("SELECT count(*) AS n FROM event_journal").get() as { n: number }).n;
    const beforeRepeat = countEvents();
    expect(pins.setMode(projectA, docs, "suppress")).toBe("recorded");
    expect(countEvents()).toBe(beforeRepeat);

    // Legacy boolean unpin preserves suppress without appending any event.
    expect(pins.set(projectA, docs, false)).toBe("recorded");
    expect(pins.modeFor(projectA, docs)).toBe("suppress");
    expect(countEvents()).toBe(beforeRepeat);

    // Legacy boolean unpin still clears a pin back to inherit.
    expect(pins.set(projectA, tracker, false)).toBe("recorded");
    expect(pins.modeFor(projectA, tracker)).toBe("inherit");

    // Re-pin docs on projectB while keeping it suppressed on projectA, then uninstall.
    expect(pins.setMode(projectB, docs, "pin")).toBe("recorded");
    pins.forgetExtension(docs);
    expect(pins.modeFor(projectA, docs)).toBe("inherit");
    expect(pins.modeFor(projectB, docs)).toBe("inherit");
    expect(pins.listAllOverrides()).toEqual([]);

    rebuildProjection({
      connection,
      journal,
      projection: new ExtensionProjectPinProjection(),
      clock: () => "2026-10-20T12:00:05.000Z",
    });
    expect(pins.listAllOverrides()).toEqual([]);
  });

  it("commits reviewed batches conditionally against exact aggregate version and rejects change-away-and-back", () => {
    const { pins, connection } = store();
    const deviceActor = decodeActor({
      kind: "remote-device",
      actorId: deviceActorId,
      deviceId: deviceActorId,
    });
    expect(pins.aggregateVersion(projectA)).toBe(0);
    expect(
      pins.applyReviewedBatch({
        projectId: projectA,
        expectedAggregateVersion: 0,
        changes: [
          { extensionId: docs, mode: "suppress" },
          { extensionId: tracker, mode: "pin" },
        ],
        actor: deviceActor,
      }),
    ).toBe("recorded");
    expect(pins.aggregateVersion(projectA)).toBe(2);
    expect(pins.modeFor(projectA, docs)).toBe("suppress");
    expect(pins.modeFor(projectA, tracker)).toBe("pin");

    // Capture version 2, then change docs away and back (version advances to 4).
    const reviewedVersion = pins.aggregateVersion(projectA);
    expect(pins.setMode(projectA, docs, "inherit")).toBe("recorded");
    expect(pins.setMode(projectA, docs, "suppress")).toBe("recorded");
    expect(pins.aggregateVersion(projectA)).toBe(4);

    const eventsBefore = (
      connection.prepare("SELECT count(*) AS n FROM event_journal").get() as { n: number }
    ).n;
    expect(
      pins.applyReviewedBatch({
        projectId: projectA,
        expectedAggregateVersion: reviewedVersion,
        changes: [{ extensionId: tracker, mode: "inherit" }],
        actor: deviceActor,
      }),
    ).toBe("stale");
    const eventsAfter = (
      connection.prepare("SELECT count(*) AS n FROM event_journal").get() as { n: number }
    ).n;
    expect(eventsAfter).toBe(eventsBefore);
    expect(pins.modeFor(projectA, tracker)).toBe("pin");
  });
});
