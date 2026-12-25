import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ReplayCursor } from "@octant/contracts";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AggregateHeadsProjection } from "./aggregateHeadsProjection";
import { EventRegistry } from "./eventRegistry";
import {
  ConcurrencyConflict,
  DuplicateEventIdentity,
  EventPayloadInvalid,
  JournalInputInvalid,
  JournalWriteFailed,
  ThreadIdInUse,
  UnknownEventName,
  UnsupportedEventVersion,
} from "./journalErrors";
import { Journal } from "./journal";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { ProjectionRegistry } from "./projection";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { SHELL_SETTINGS_AGGREGATE_ID } from "./shellProjection";
import { openSqlite, type SqliteConnection, type SqliteStatement } from "./sqlitePort";

const directories: Array<string> = [];
const fixturePayload = Schema.Struct({
  value: Schema.String,
  threadId: Schema.optional(Schema.String),
});
const replayCursor = Schema.decodeUnknownSync(ReplayCursor);

const ids = {
  aggregate: "00000000-0000-4000-8000-000000000001",
  actor: "00000000-0000-4000-8000-000000000002",
  correlation: "00000000-0000-4000-8000-000000000003",
  event1: "00000000-0000-4000-8000-000000000004",
  event2: "00000000-0000-4000-8000-000000000005",
  event3: "00000000-0000-4000-8000-000000000006",
} as const;

function openMigratedConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-journal-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => "2026-07-13T10:00:00.000Z");
  return connection;
}

function pendingEvent(
  eventId: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    eventId,
    eventName: "fixture.recorded",
    eventVersion: 1,
    correlationId: ids.correlation,
    actor: { kind: "system", actorId: ids.actor },
    occurredAt: "2026-07-13T10:00:00.000Z",
    payload: { value: eventId },
    ...overrides,
  };
}

function appendRequest(events: ReadonlyArray<Record<string, unknown>>, expectedVersion = 0) {
  return {
    aggregate: { aggregateType: "fixture", aggregateId: ids.aggregate },
    expectedVersion,
    events,
  };
}

function createJournal(
  connection: SqliteConnection,
  onCommitted?: ConstructorParameters<typeof Journal>[0]["onCommitted"],
) {
  const registry = new EventRegistry().register("fixture.recorded", 1, fixturePayload);
  return new Journal({
    connection,
    registry,
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => "2026-07-13T10:00:00.000Z",
    ...(onCommitted === undefined ? {} : { onCommitted }),
  });
}

function rowCount(connection: SqliteConnection, table: string): number {
  return (connection.prepare(`SELECT count(*) AS count FROM ${table}`).get() as { count: number })
    .count;
}

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe("Journal", () => {
  it("rejects unknown event names and unsupported versions before opening a transaction", () => {
    const connection = openMigratedConnection();
    let transactionCount = 0;
    const tracked: SqliteConnection = {
      ...connection,
      transaction: (body) => {
        transactionCount += 1;
        return connection.transaction(body);
      },
    };
    const journal = createJournal(tracked);

    expect(() =>
      journal.append(appendRequest([pendingEvent(ids.event1, { eventName: "fixture.missing" })])),
    ).toThrow(UnknownEventName);
    expect(() =>
      journal.append(appendRequest([pendingEvent(ids.event1, { eventVersion: 2 })])),
    ).toThrow(UnsupportedEventVersion);
    expect(transactionCount).toBe(0);
    connection.close();
  });

  it("rejects a payload that does not match its registered schema", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);

    expect(() =>
      journal.append(appendRequest([pendingEvent(ids.event1, { payload: { value: 1 } })])),
    ).toThrow(EventPayloadInvalid);
    expect(rowCount(connection, "event_journal")).toBe(0);
    connection.close();
  });

  it("rejects a legacy shell settings payload at the current append boundary", () => {
    const connection = openMigratedConnection();
    const runtime = createPhase1RuntimeRegistries();
    const journal = new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => "2026-07-13T10:00:00.000Z",
    });

    expect(() =>
      journal.append({
        aggregate: { aggregateType: "shell-settings", aggregateId: SHELL_SETTINGS_AGGREGATE_ID },
        expectedVersion: 0,
        events: [
          pendingEvent(ids.event1, {
            eventName: "shell.settings-replaced",
            payload: {
              settings: {
                chatEnabled: true,
                workEnabled: true,
                sidebarWidth: 280,
                sidebarMaterial: "system",
              },
            },
          }),
        ],
      }),
    ).toThrow(EventPayloadInvalid);
    expect(rowCount(connection, "event_journal")).toBe(0);
    expect(rowCount(connection, "aggregate_heads")).toBe(0);
    expect(rowCount(connection, "shell_settings_projection")).toBe(0);
    connection.close();
  });

  it("appends and replays current shell settings values unchanged", () => {
    const connection = openMigratedConnection();
    const runtime = createPhase1RuntimeRegistries();
    const journal = new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => "2026-07-13T10:00:00.000Z",
    });
    const payload = {
      settings: {
        chatEnabled: true,
        workEnabled: true,
        sidebarWidth: 280,
        contextSidebarWidth: 640,
        firstRunOnboarding: "pending",
        automaticUpdateChecks: true,
        quitShortcutNeedsSecondPress: true,
        marketplaceFetchesEnabled: true,
        completedThreadArchiveAfterDays: 7,
        putAwayThreadsWhenDone: true,
        autoCompactOctantWindowPercent: 85,
        autoCompactRuntimeWindowPercent: null,
        autoCompactIdleMinutes: null,
        autoCompactLimitPercent: null,
        stalledTurnLimitMinutes: 30,
        fullAccessStalledTurnLimitMinutes: null,
        providerToolCallPauseLimitMinutes: 120,
        backgroundSessionIdleLimitMinutes: 120,
        providerTelemetry: true,
        providerSelfUpdate: false,
        providerCredentialPassThrough: {},
        threadWakeupsWaitingLimit: 8,
        threadWakeupsRunMissedOnReturn: false,
        messageWakesPerHour: 30,
        messageWakeRounds: 10,
        coordinatorsPerProject: 4,
        pullRequestWatchWakeLimit: 10,
        pullRequestWatchDays: 3,
        autoFixAttemptsPerFailure: 3,
        threadMessagesPerTurn: 3,
        siblingThreadReadsPerTurn: 8,
        siblingThreadWaitsPerTurn: 4,
        browserWaitLimitMinutes: 10,
        browserRecordingFrameRate: 30,
        browserRecordingSizeLimitMegabytes: 50,
        pickComponentPropertyReads: 32,
        pickComponentDepth: 8,
        childRunWaitLimitSeconds: 120,
        siblingThreadWaitLimitSeconds: 120,
        shieldDenialsInARow: 3,
        shieldDenialsPerThread: 20,
        followUpLatenessLimitHours: 24,
        toolingCommandConfirmMinutes: 10,
        agentRoutinesStartActiveAtFullAccess: false,
        agentInThreadRoutinesWaitForCard: false,
        lastContextSurface: "project-memory",
        sidebarMaterial: "system",
        workspaceMaterial: "opaque",
        browserPageToolsEnabled: true,
        cloudMachineProvisioningEnabled: true,
        botsEnabled: false,
        workflowsEnabled: false,
        workflowRunsActiveLimit: 8,
        workflowStepsPerRunLimit: 200,
        workflowAgentTurnsPerRunLimit: 25,
        workflowScriptSeconds: 30,
        modeSwitcherPresentation: "dropdown",
        navigatorAssistant: {},
        voice: {},
        imageGeneration: { customSources: [] },
        videoGeneration: {},
        standaloneSkillActivations: {},
        skillFolders: { providers: [], folders: [] },
        rememberedBrowserOrigins: [],
        rememberedBrowserProfileSites: [],
        computerUse: { enabled: false, automaticUpdates: false, automaticUpdatesChosen: true },
        projectViewSwitcherPresentation: "dropdown",
        transcriptTextSize: "medium",
        transcriptWidth: "narrow",
        usageBars: "smooth",
        replyDetail: "low",
        threadReplyDetail: [],
        showThreadProviderIcons: true,
        showThreadStats: true,
        homeCards: { order: [], visibility: [] },
        sidebarRowProperties: {
          projects: {
            project: false,
            branch: true,
            pullRequest: true,
            lastUpdated: true,
            status: true,
          },
          activity: {
            project: true,
            branch: false,
            pullRequest: false,
            lastUpdated: true,
            status: true,
          },
        },
        openInApplications: ["vscode", "cursor", "zed", "finder", "terminal", "ghostty", "xcode"],
        userProfile: { accent: "indigo", avatar: { kind: "initials" } },
        sidebarBackground: {
          kind: "none",
          overlayColor: "#1a1a1c",
          overlayOpacity: 100,
          vibrancyMode: "off",
        },
        environmentPresentationByMode: { chat: "hidden", work: "floating", code: "floating" },
        sidebarDestinations: { order: [], visibility: [] },
        sidebarPinnedProjects: [],
        sidebarMoreEnabled: true,
        sidebarCountTiles: true,
        threadFoldersEnabled: false,
        threadFoldersAgentProposalsEnabled: true,
        threadFoldersAutoFileEnabled: false,
        spendCeilingShown: false,
        sidebarSearchPresentation: "icon",
        sidebarUsagePresentation: "ring",
        sidebarCollapsedPresentation: "rail",
        agentBrowserDownloads: false,
        browserCapturesPerThread: 200,
        keepToolCallRecords: true,
        toolStepsPerTurn: 64,
        fullAccessToolStepsPerTurn: 0,
        runtimeTurnsPerTurn: 256,
        browserTransferFileLimitMegabytes: 25,
        browserHeldDownloadLimit: 5,
        browserUploadFileCountLimit: 5,
        rememberedBrowserTransfers: [],
        rememberedComputerUseApps: [],
        rememberedDesktopFileTransfers: [],
        persistentBrowserOwner: false,
        pairedDeviceLifetime: "30-days",
      },
    } as const;

    const committed = journal.append({
      aggregate: { aggregateType: "shell-settings", aggregateId: SHELL_SETTINGS_AGGREGATE_ID },
      expectedVersion: 0,
      events: [
        pendingEvent(ids.event1, {
          eventName: "shell.settings-replaced",
          payload,
        }),
      ],
    });

    expect(committed.events[0]?.payload).toEqual(payload);
    expect(journal.replay(replayCursor({ afterSequence: 0, limit: 10 }))[0]?.payload).toEqual(
      payload,
    );
    connection.close();
  });

  it.each([
    [
      "cyclic",
      () => {
        const value: Record<string, unknown> = {};
        value.self = value;
        return value;
      },
    ],
    ["bigint", () => ({ value: 1n })],
    ["undefined", () => ({ value: undefined })],
    ["function", () => ({ value: () => "private" })],
    ["symbol", () => ({ value: Symbol("private") })],
  ])("rejects %s and other non-JSON payloads before opening a transaction", (_name, payload) => {
    const connection = openMigratedConnection();
    let transactionCount = 0;
    const tracked: SqliteConnection = {
      ...connection,
      transaction: (body) => {
        transactionCount += 1;
        return connection.transaction(body);
      },
    };
    const registry = new EventRegistry().register("fixture.any", 1, Schema.Unknown);
    const journal = new Journal({
      connection: tracked,
      registry,
      projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
      clock: () => "2026-07-13T10:00:00.000Z",
    });

    expect(() =>
      journal.append(
        appendRequest([pendingEvent(ids.event1, { eventName: "fixture.any", payload: payload() })]),
      ),
    ).toThrow(EventPayloadInvalid);
    expect(transactionCount).toBe(0);
    connection.close();
  });

  it("appends one event at aggregate version one and global sequence one", () => {
    const connection = openMigratedConnection();
    const published: Array<unknown> = [];
    const journal = createJournal(connection, (append) => published.push(append));

    const committed = journal.append(appendRequest([pendingEvent(ids.event1)]));

    expect(committed.firstSequence).toBe(1);
    expect(committed.lastSequence).toBe(1);
    expect(committed.aggregateVersion).toBe(1);
    expect(committed.events[0]).toMatchObject({
      eventId: ids.event1,
      globalSequence: 1,
      aggregateVersion: 1,
      payload: { value: ids.event1 },
    });
    expect(published).toEqual([committed]);
    expect(rowCount(connection, "aggregate_heads")).toBe(1);
    connection.close();
  });

  it("publishes committed ranges to runtime subscribers until they unsubscribe", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);
    const published: Array<ReturnType<Journal["append"]>> = [];
    const unsubscribe = journal.subscribeCommitted((append) => published.push(append));

    const first = journal.append(appendRequest([pendingEvent(ids.event1)]));
    unsubscribe();
    journal.append(appendRequest([pendingEvent(ids.event2)], 1));

    expect(published).toEqual([first]);
    connection.close();
  });

  it("persists and replays an unlocked owner's member identity", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);
    const memberId = "10000000-0000-4000-8000-000000000010";
    const actor = { kind: "owner-unlock", actorId: ids.actor, memberId } as const;
    journal.append(appendRequest([pendingEvent(ids.event1, { actor })]));
    expect(journal.replay(replayCursor({ afterSequence: 0, limit: 10 }))[0]?.actor).toEqual(actor);
    connection.close();
  });

  it("persists and replays remote-device and agent EventActor attribution", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);
    const deviceId = "10000000-0000-4000-8000-000000000010";
    const providerInstanceId = "10000000-0000-4000-8000-000000000011";
    const threadId = "10000000-0000-4000-8000-000000000012";

    journal.append(
      appendRequest([
        pendingEvent(ids.event1, {
          actor: { kind: "remote-device", actorId: ids.actor, deviceId },
        }),
      ]),
    );
    journal.append(
      appendRequest(
        [
          pendingEvent(ids.event2, {
            actor: {
              kind: "agent",
              actorId: ids.actor,
              providerInstanceId,
              threadId,
            },
          }),
        ],
        1,
      ),
    );

    const replayed = journal.replay(replayCursor({ afterSequence: 0, limit: 10 }));
    expect(replayed[0]?.actor).toEqual({
      kind: "remote-device",
      actorId: ids.actor,
      deviceId,
    });
    expect(replayed[1]?.actor).toEqual({
      kind: "agent",
      actorId: ids.actor,
      providerInstanceId,
      threadId,
    });
    const stored = connection
      .prepare("SELECT actor_kind, actor_json FROM event_journal ORDER BY global_sequence")
      .all() as Array<{ actor_kind: string; actor_json: string }>;
    expect(stored[0]?.actor_kind).toBe("remote-device");
    expect(JSON.parse(stored[0]!.actor_json)).toMatchObject({ deviceId });
    expect(stored[1]?.actor_kind).toBe("agent");
    expect(JSON.parse(stored[1]!.actor_json)).toMatchObject({ providerInstanceId, threadId });
    connection.close();
  });

  it("contains a post-commit notification failure and returns the committed append", () => {
    const connection = openMigratedConnection();
    const privateSentinel = "private-publisher-sentinel";
    const journal = createJournal(connection, () => {
      throw new Error(privateSentinel);
    });

    let committed: ReturnType<Journal["append"]> | undefined;
    expect(() => {
      committed = journal.append(appendRequest([pendingEvent(ids.event1)]));
    }).not.toThrow();

    expect(committed).toMatchObject({ firstSequence: 1, lastSequence: 1, aggregateVersion: 1 });
    expect(journal.replay(replayCursor({ afterSequence: 0, limit: 10 }))).toHaveLength(1);
    expect(rowCount(connection, "event_journal")).toBe(1);
    expect(rowCount(connection, "aggregate_heads")).toBe(1);
    connection.close();
  });

  it("keeps and publishes nothing from a unit whose later append fails", () => {
    const connection = openMigratedConnection();
    const published: Array<unknown> = [];
    const journal = createJournal(connection, (append) => published.push(append));
    const otherAggregate = "00000000-0000-4000-8000-000000000007";

    expect(() =>
      journal.transaction(() => {
        journal.append({
          ...appendRequest([pendingEvent(ids.event1)]),
          aggregate: { aggregateType: "fixture", aggregateId: otherAggregate },
        });
        journal.append(appendRequest([pendingEvent(ids.event2)], 3));
      }),
    ).toThrow(ConcurrencyConflict);

    expect(published).toEqual([]);
    expect(rowCount(connection, "event_journal")).toBe(0);
    expect(rowCount(connection, "aggregate_heads")).toBe(0);
    connection.close();
  });

  it("publishes every append of a unit only after the whole unit commits", () => {
    const connection = openMigratedConnection();
    const published: Array<unknown> = [];
    const journal = createJournal(connection, (append) => published.push(append));
    const otherAggregate = "00000000-0000-4000-8000-000000000007";

    const committed = journal.transaction(() => {
      const first = journal.append({
        ...appendRequest([pendingEvent(ids.event1)]),
        aggregate: { aggregateType: "fixture", aggregateId: otherAggregate },
      });
      expect(published).toEqual([]);
      const second = journal.append(appendRequest([pendingEvent(ids.event2)]));
      expect(published).toEqual([]);
      return [first, second];
    });

    expect(published).toEqual(committed);
    expect(rowCount(connection, "event_journal")).toBe(2);
    connection.close();
  });

  it("appends a same-aggregate batch with contiguous versions and sequences", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);

    const committed = journal.append(
      appendRequest([pendingEvent(ids.event1), pendingEvent(ids.event2)]),
    );

    expect(committed.events.map((event) => event.aggregateVersion)).toEqual([1, 2]);
    expect(committed.events.map((event) => event.globalSequence)).toEqual([1, 2]);
    expect(committed).toMatchObject({ firstSequence: 1, lastSequence: 2, aggregateVersion: 2 });
    expect(journal.headSequence()).toBe(2);
    connection.close();
  });

  it("returns ConcurrencyConflict and writes nothing for a stale expected version", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);
    journal.append(appendRequest([pendingEvent(ids.event1)]));

    expect(() => journal.append(appendRequest([pendingEvent(ids.event2)], 0))).toThrow(
      ConcurrencyConflict,
    );
    expect(rowCount(connection, "event_journal")).toBe(1);
    connection.close();
  });

  it("refuses to start a thread under an id another mode's thread already holds", () => {
    const threadTypes = ["chat-thread", "work-thread", "code-thread"] as const;
    for (const holder of threadTypes) {
      for (const newcomer of threadTypes.filter((type) => type !== holder)) {
        const connection = openMigratedConnection();
        const journal = createJournal(connection);
        const event = () => pendingEvent(randomUUID());
        journal.append({
          aggregate: { aggregateType: holder, aggregateId: ids.aggregate },
          expectedVersion: 0,
          events: [event()],
        });

        expect(() =>
          journal.append({
            aggregate: { aggregateType: newcomer, aggregateId: ids.aggregate },
            expectedVersion: 0,
            events: [event()],
          }),
        ).toThrow(ThreadIdInUse);
        expect(rowCount(connection, "event_journal")).toBe(1);

        // The holder keeps appending, and a thread's own side aggregates
        // keyed by its id are not threads.
        journal.append({
          aggregate: { aggregateType: holder, aggregateId: ids.aggregate },
          expectedVersion: 1,
          events: [event()],
        });
        journal.append({
          aggregate: { aggregateType: "thread-turn-metrics", aggregateId: ids.aggregate },
          expectedVersion: 0,
          events: [event()],
        });
        expect(rowCount(connection, "event_journal")).toBe(3);
        connection.close();
      }
    }
  });

  it("converts an aggregate-version race into ConcurrencyConflict", () => {
    const connection = openMigratedConnection();
    createJournal(connection).append(appendRequest([pendingEvent(ids.event1)]));
    const secondSequence = Number(
      connection
        .prepare(`
          INSERT INTO event_journal (
            event_id, aggregate_type, aggregate_id, aggregate_version,
            event_name, event_version, correlation_id, causation_id,
            actor_kind, actor_id, occurred_at, payload_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          ids.event2,
          "fixture",
          ids.aggregate,
          2,
          "fixture.recorded",
          1,
          ids.correlation,
          null,
          "system",
          ids.actor,
          "2026-07-13T10:00:00.000Z",
          JSON.stringify({ value: ids.event2 }),
        ).lastInsertRowid,
    );
    const raced: SqliteConnection = {
      ...connection,
      transaction: (body) => () => {
        try {
          return connection.transaction(body)();
        } catch (error) {
          connection
            .prepare(`
              UPDATE aggregate_heads
              SET aggregate_version = 2, last_sequence = ?
              WHERE aggregate_type = ? AND aggregate_id = ?
            `)
            .run(secondSequence, "fixture", ids.aggregate);
          throw error;
        }
      },
    };
    const journal = createJournal(raced);

    expect(() => journal.append(appendRequest([pendingEvent(ids.event3)], 1))).toThrow(
      ConcurrencyConflict,
    );
    expect(rowCount(connection, "event_journal")).toBe(2);
    connection.close();
  });

  it("classifies a real two-connection WAL snapshot race as ConcurrencyConflict", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-journal-race-"));
    directories.push(directory);
    const path = join(directory, "events.sqlite3");
    const firstConnection = openSqlite(path);
    applyMigrations(firstConnection, MIGRATIONS, () => "2026-07-13T10:00:00.000Z");
    const secondConnection = openSqlite(path);
    const secondJournal = createJournal(secondConnection);
    let competingAppendStarted = false;
    const racedConnection: SqliteConnection = {
      ...firstConnection,
      prepare: (sql) => {
        const statement = firstConnection.prepare(sql);
        if (!sql.includes("SELECT aggregate_version")) return statement;
        const wrapped: SqliteStatement = {
          run: (...parameters) => statement.run(...parameters),
          all: (...parameters) => statement.all(...parameters),
          get: (...parameters) => {
            const result = statement.get(...parameters);
            if (!competingAppendStarted) {
              competingAppendStarted = true;
              secondJournal.append(appendRequest([pendingEvent(ids.event1)]));
            }
            return result;
          },
        };
        return wrapped;
      },
    };
    const firstJournal = createJournal(racedConnection);

    expect(() => firstJournal.append(appendRequest([pendingEvent(ids.event2)]))).toThrow(
      ConcurrencyConflict,
    );
    expect(firstJournal.headSequence()).toBe(1);
    expect(rowCount(firstConnection, "event_journal")).toBe(1);
    firstConnection.close();
    secondConnection.close();
  });

  it("does not infer duplicate or concurrency failures from state after an unrelated error", () => {
    const connection = openMigratedConnection();
    createJournal(connection).append(appendRequest([pendingEvent(ids.event1)]));
    const unrelatedFailure = Object.assign(new Error("private-storage-sentinel"), {
      code: "SQLITE_IOERR",
    });
    const failed: SqliteConnection = {
      ...connection,
      transaction: () => () => {
        throw unrelatedFailure;
      },
    };
    const journal = createJournal(failed);

    try {
      journal.append(appendRequest([pendingEvent(ids.event1)], 0));
      throw new Error("expected append to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(JournalWriteFailed);
      expect(error).not.toBeInstanceOf(DuplicateEventIdentity);
      expect(error).not.toBeInstanceOf(ConcurrencyConflict);
      expect(String(error)).not.toContain("private-storage-sentinel");
    }
    expect(rowCount(connection, "event_journal")).toBe(1);
    connection.close();
  });

  it("returns DuplicateEventIdentity without duplicating a committed event", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);
    journal.append(appendRequest([pendingEvent(ids.event1)]));

    expect(() => journal.append(appendRequest([pendingEvent(ids.event1)], 1))).toThrow(
      DuplicateEventIdentity,
    );
    expect(rowCount(connection, "event_journal")).toBe(1);
    connection.close();
  });

  it("rolls back the complete batch when any insert fails", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);

    expect(() =>
      journal.append(appendRequest([pendingEvent(ids.event1), pendingEvent(ids.event1)])),
    ).toThrow(DuplicateEventIdentity);
    expect(rowCount(connection, "event_journal")).toBe(0);
    expect(rowCount(connection, "aggregate_heads")).toBe(0);
    connection.close();
  });

  it("replays committed events strictly after the cursor in ascending bounded order", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);
    journal.append(appendRequest([pendingEvent(ids.event1), pendingEvent(ids.event2)]));

    expect(
      journal.replay(replayCursor({ afterSequence: 0, limit: 1 })).map((event) => event.eventId),
    ).toEqual([ids.event1]);
    expect(
      journal.replay(replayCursor({ afterSequence: 1, limit: 10 })).map((event) => event.eventId),
    ).toEqual([ids.event2]);
    connection.close();
  });

  it("replays one aggregate without scanning unrelated global journal rows", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);
    const unrelatedAggregate = "00000000-0000-4000-8000-000000000099";
    journal.append(appendRequest([pendingEvent(ids.event1), pendingEvent(ids.event2)]));
    journal.append({
      aggregate: { aggregateType: "fixture", aggregateId: unrelatedAggregate },
      expectedVersion: 0,
      events: [pendingEvent(ids.event3)],
    });

    expect(
      journal
        .replayAggregate({
          aggregateType: "fixture",
          aggregateId: ids.aggregate,
          afterVersion: 1,
          limit: 10,
        })
        .map((event) => ({ id: event.eventId, version: event.aggregateVersion })),
    ).toEqual([{ id: ids.event2, version: 2 }]);
    connection.close();
  });

  it("replays one aggregate type without scanning unrelated aggregate types", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);
    journal.append(appendRequest([pendingEvent(ids.event1), pendingEvent(ids.event2)]));
    journal.append({
      aggregate: {
        aggregateType: "other-fixture",
        aggregateId: "00000000-0000-4000-8000-000000000099",
      },
      expectedVersion: 0,
      events: [pendingEvent(ids.event3)],
    });

    expect(
      journal
        .replayAggregateType({ aggregateType: "fixture", afterSequence: 0, limit: 10 })
        .map((event) => event.eventId),
    ).toEqual([ids.event1, ids.event2]);
    connection.close();
  });

  it("leaves out rows of an aggregate type by event name or payload prefix, and reports each aggregate's version", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);
    const other = "00000000-0000-4000-8000-000000000099";
    journal.append(
      appendRequest([
        pendingEvent(ids.event1, { payload: { value: "launch:a" } }),
        pendingEvent(ids.event2, { payload: { value: "page:b" } }),
      ]),
    );
    journal.append({
      aggregate: { aggregateType: "fixture", aggregateId: other },
      expectedVersion: 0,
      events: [pendingEvent(ids.event3, { payload: { value: "launch:c" } })],
    });
    const read = (narrowing: object) =>
      journal
        .replayAggregateType({
          aggregateType: "fixture",
          afterSequence: 0,
          limit: 10,
          ...narrowing,
        })
        .map((event) => event.eventId);

    expect(read({ eventName: "fixture.recorded" })).toEqual([ids.event1, ids.event2, ids.event3]);
    expect(read({ exceptEventName: "fixture.recorded" })).toEqual([]);
    expect(read({ payloadPrefix: { path: "value", prefix: "launch:" } })).toEqual([
      ids.event1,
      ids.event3,
    ]);
    expect(read({ payloadPrefix: { path: "missing.key", prefix: "launch:" } })).toEqual([]);
    expect(() => read({ payloadPrefix: { path: "value') OR 1=1 --", prefix: "x" } })).toThrow(
      JournalInputInvalid,
    );
    expect(
      [...journal.aggregateVersions("fixture")].toSorted((left, right) =>
        left.aggregateId.localeCompare(right.aggregateId),
      ),
    ).toEqual([
      { aggregateId: ids.aggregate, aggregateVersion: 2 },
      { aggregateId: other, aggregateVersion: 1 },
    ]);

    // A payload that is not JSON fails its read as the unnarrowed replay does,
    // rather than failing the query or vanishing from it.
    connection.exec("PRAGMA ignore_check_constraints = ON");
    connection
      .prepare("UPDATE event_journal SET payload_json = ? WHERE global_sequence = ?")
      .run("{not-json", 2);
    connection.exec("PRAGMA ignore_check_constraints = OFF");
    expect(() => read({ payloadPrefix: { path: "value", prefix: "launch:" } })).toThrow(
      expect.objectContaining({ _tag: "ReplayEventInvalid", reason: "malformed-json" }),
    );
    expect(() => read({})).toThrow(
      expect.objectContaining({ _tag: "ReplayEventInvalid", reason: "malformed-json" }),
    );
    connection.close();
  });

  it("replays one thread's slice of an aggregate type without other threads' rows", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);
    const threadA = "00000000-0000-4000-8000-0000000000aa";
    const threadB = "00000000-0000-4000-8000-0000000000bb";
    journal.append(
      appendRequest([
        pendingEvent(ids.event1, { payload: { value: "a1", threadId: threadA } }),
        pendingEvent(ids.event2, { payload: { value: "b1", threadId: threadB } }),
        pendingEvent(ids.event3, { payload: { value: "a2", threadId: threadA } }),
      ]),
    );
    // Same thread named in the payload, but a different aggregate type: a
    // thread-scoped read of one stream must not pick it up.
    journal.append({
      aggregate: {
        aggregateType: "other-fixture",
        aggregateId: "00000000-0000-4000-8000-000000000099",
      },
      expectedVersion: 0,
      events: [
        pendingEvent("00000000-0000-4000-8000-000000000007", {
          payload: { value: "a3", threadId: threadA },
        }),
      ],
    });

    const cursor = (afterSequence: number) => ({
      aggregateType: "fixture",
      threadId: threadA,
      afterSequence,
      limit: 10,
    });
    expect(journal.replayAggregateTypeForThread(cursor(0)).map((event) => event.eventId)).toEqual([
      ids.event1,
      ids.event3,
    ]);
    expect(journal.replayAggregateTypeForThread(cursor(1)).map((event) => event.eventId)).toEqual([
      ids.event3,
    ]);
    connection.close();
  });

  it("reads an aggregate type in journal order through its own index, without sorting the type", () => {
    const connection = openMigratedConnection();
    const prepare = vi.spyOn(connection, "prepare");
    createJournal(connection);
    const typeReplays = prepare.mock.calls
      .map(([sql]) => sql)
      .filter(
        (sql) =>
          sql.includes("WHERE aggregate_type = ? AND global_sequence > ?") &&
          !sql.includes("'$.threadId'"),
      );
    prepare.mockRestore();

    // The plain read and the narrowed one; startup rebuilds every store through them.
    expect(typeReplays).toHaveLength(2);
    for (const sql of typeReplays) {
      const parameters = Array.from({ length: sql.split("?").length - 1 }, () => "fixture");
      const plan = JSON.stringify(
        connection.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...parameters),
      );
      expect(plan).toMatch(
        /event_journal_type_sequence \(aggregate_type=\? AND global_sequence>\?\)/,
      );
      expect(plan).not.toMatch(/TEMP B-TREE/);
    }
    connection.close();
  });

  it("finds a thread's rows through the thread index instead of reading every row of the type", () => {
    const connection = openMigratedConnection();
    const prepare = vi.spyOn(connection, "prepare");
    createJournal(connection);
    // The statements the journal itself prepared, not a copy of their text: a
    // copy would keep passing after the journal's own spelling drifted away
    // from the index expression, which is how the thread replay lost it.
    const threadReplays = prepare.mock.calls
      .map(([sql]) => sql)
      .filter(
        (sql) => sql.includes("'$.threadId'") && sql.includes("ORDER BY global_sequence ASC"),
      );
    prepare.mockRestore();

    expect(threadReplays).toHaveLength(2);
    for (const sql of threadReplays) {
      const parameters = Array.from({ length: sql.split("?").length - 1 }, () => "fixture");
      const plan = JSON.stringify(
        connection.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...parameters),
      );
      // Any thread index serves the (type, thread) prefix; which one the
      // planner picks is its call.
      expect(plan).toMatch(
        /event_journal_thread_(?:(?:result_)?kind_)?sequence \(aggregate_type=\? AND <expr>=\?/,
      );
      expect(plan).not.toMatch(/SCAN event_journal\b/);
    }
    connection.close();
  });

  it("reads a thread's whole slice in journal order through its own index, without sorting the thread", () => {
    const connection = openMigratedConnection();
    const prepare = vi.spyOn(connection, "prepare");
    createJournal(connection);
    const wholeThreadReads = prepare.mock.calls
      .map(([sql]) => sql)
      .filter(
        (sql) =>
          sql.includes("'$.threadId'") && !sql.includes("'$.event.") && !sql.includes("json_each"),
      );
    prepare.mockRestore();

    // The batched replay, the size-and-newest-row read that tells a reader
    // whether its remembered history is still the thread's, and the newest rows
    // of the slice read from its other end. The heads of many threads at once
    // sort only the list of threads, and are held to their own plan below.
    expect(wholeThreadReads).toHaveLength(3);
    for (const sql of wholeThreadReads) {
      const parameters = Array.from({ length: sql.split("?").length - 1 }, () => "fixture");
      const plan = JSON.stringify(
        connection.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...parameters),
      );
      expect(plan).toMatch(/event_journal_thread_sequence \(aggregate_type=\? AND <expr>=\?/);
      expect(plan).not.toMatch(/TEMP B-TREE/);
    }
    connection.close();
  });

  it("counts a thread's slice and finds its newest row", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);
    const threadA = "00000000-0000-4000-8000-0000000000aa";
    const threadB = "00000000-0000-4000-8000-0000000000bb";
    const slice = { aggregateType: "fixture", threadId: threadA };
    expect(journal.aggregateTypeThreadHead(slice)).toEqual({ eventCount: 0, lastSequence: 0 });
    journal.append(
      appendRequest([
        pendingEvent(ids.event1, { payload: { value: "a1", threadId: threadA } }),
        pendingEvent(ids.event2, { payload: { value: "a2", threadId: threadA } }),
        pendingEvent(ids.event3, { payload: { value: "b1", threadId: threadB } }),
      ]),
    );

    expect(journal.aggregateTypeThreadHead(slice)).toEqual({ eventCount: 2, lastSequence: 2 });
    connection.close();
  });

  it("answers the slice heads of many threads with one indexed statement", () => {
    const connection = openMigratedConnection();
    const prepare = vi.spyOn(connection, "prepare");
    const journal = createJournal(connection);
    const threadA = "00000000-0000-4000-8000-0000000000aa";
    const threadB = "00000000-0000-4000-8000-0000000000bb";
    const threadC = "00000000-0000-4000-8000-0000000000cc";
    journal.append(
      appendRequest([
        pendingEvent(ids.event1, { payload: { value: "a1", threadId: threadA } }),
        pendingEvent(ids.event2, { payload: { value: "b1", threadId: threadB } }),
        pendingEvent(ids.event3, { payload: { value: "a2", threadId: threadA } }),
      ]),
    );

    const heads = journal.aggregateTypeThreadHeads({
      aggregateType: "fixture",
      threadIds: [threadA, threadB, threadC],
    });
    expect(Object.fromEntries(heads)).toEqual({
      [threadA]: journal.aggregateTypeThreadHead({ aggregateType: "fixture", threadId: threadA }),
      [threadB]: journal.aggregateTypeThreadHead({ aggregateType: "fixture", threadId: threadB }),
      [threadC]: { eventCount: 0, lastSequence: 0 },
    });
    expect(Object.fromEntries(heads)[threadA]).toEqual({ eventCount: 2, lastSequence: 3 });

    const grouped = prepare.mock.calls
      .map(([sql]) => sql)
      .filter((sql) => sql.includes("'$.threadId'") && sql.includes("GROUP BY thread.value"));
    prepare.mockRestore();
    expect(grouped).toHaveLength(1);
    const plan = JSON.stringify(
      connection
        .prepare(`EXPLAIN QUERY PLAN ${grouped[0] ?? ""}`)
        .all(JSON.stringify([threadA]), "fixture"),
    );
    // One probe of the covering thread index per thread, never a walk of the type.
    expect(plan).toMatch(
      /COVERING INDEX event_journal_thread_sequence \(aggregate_type=\? AND <expr>=\?\)/,
    );
    expect(plan).not.toMatch(/SCAN event_journal\b/);
    connection.close();
  });

  it("reads a thread's newest rows and one aggregate's first row of a kind through indexes", () => {
    const connection = openMigratedConnection();
    const prepare = vi.spyOn(connection, "prepare");
    createJournal(connection);
    const sqls = prepare.mock.calls.map(([sql]) => sql);
    prepare.mockRestore();
    const newest = sqls.filter(
      (sql) => sql.includes("'$.threadId'") && sql.includes("ORDER BY global_sequence DESC"),
    );
    const first = sqls.filter((sql) =>
      sql.includes("ORDER BY aggregate_version ASC\n      LIMIT 1"),
    );

    // The newest events of a kind, the newest results of a kind, and the
    // newest rows of a whole thread slice.
    expect(newest).toHaveLength(3);
    expect(first).toHaveLength(1);
    for (const sql of [...newest, ...first]) {
      const parameters = Array.from({ length: sql.split("?").length - 1 }, () => "fixture");
      const plan = JSON.stringify(
        connection.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...parameters),
      );
      expect(plan).toMatch(/USING INDEX/);
      expect(plan).not.toMatch(/SCAN event_journal\b/);
    }
    connection.close();
  });

  it("finds each turn's last report through the thread index, never the aggregate's own index", () => {
    const connection = openMigratedConnection();
    const prepare = vi.spyOn(connection, "prepare");
    createJournal(connection);
    const perTurn = prepare.mock.calls
      .map(([sql]) => sql)
      .filter((sql) => sql.includes("anchor_sequence"));
    prepare.mockRestore();

    expect(perTurn).toHaveLength(1);
    const [sql] = perTurn;
    const parameters = Array.from({ length: (sql ?? "").split("?").length - 1 }, () => "fixture");
    const searches = (
      connection.prepare(`EXPLAIN QUERY PLAN ${sql ?? ""}`).all(...parameters) as Array<{
        readonly detail: string;
      }>
    )
      .map((row) => row.detail)
      .filter((detail) => /\bevent_journal\b/.test(detail));
    // Both groupings, the anchors and the reports: grouping by aggregate made
    // the planner walk every row of the type through the aggregate's index.
    expect(searches).toEqual([
      expect.stringMatching(/^SEARCH event_journal USING INDEX event_journal_thread_kind_sequence/),
      expect.stringMatching(/^SEARCH event_journal USING INDEX event_journal_thread_kind_sequence/),
    ]);
    connection.close();
  });

  it("reads a thread's turn operations and restore results without visiting its other rows", () => {
    const connection = openMigratedConnection();
    const prepare = vi.spyOn(connection, "prepare");
    createJournal(connection);
    const anchored = prepare.mock.calls
      .map(([sql]) => sql)
      .filter((sql) => sql.includes("'$.event.result.kind'") && sql.includes("UNION ALL"));
    prepare.mockRestore();

    expect(anchored).toHaveLength(1);
    const [sql] = anchored;
    const plan = JSON.stringify(
      connection
        .prepare(`EXPLAIN QUERY PLAN ${sql ?? ""}`)
        .all(
          "code-operation",
          "code-operation",
          "thread",
          "conversation-turn-started",
          0,
          "code-operation",
          "thread",
          "git-mutation-state",
          0,
          "thread",
          10,
        ),
    );
    // A thread flooded with terminal attaches is almost all operation-result
    // rows. Walking the thread slice and testing each payload's result kind
    // examined every one of them; each half now reads only its own index. The
    // aggregate half rides the (type, aggregate, sequence) covering index
    // (migration 89).
    expect(plan).toContain(
      "COVERING INDEX event_journal_aggregate_sequence (aggregate_type=? AND aggregate_id=? AND global_sequence>?)",
    );
    expect(plan).toContain(
      "event_journal_thread_result_kind_sequence (aggregate_type=? AND <expr>=? AND <expr>=? AND global_sequence>?)",
    );
    expect(plan).not.toMatch(/SCAN event_journal\b/);
    connection.close();
  });

  it("rolls back content and event writes when beforeEvents fails inside the transaction", () => {
    const connection = openMigratedConnection();
    const runtime = createPhase1RuntimeRegistries();
    const journal = new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => "2026-07-13T10:00:00.000Z",
    });
    const threadId = "81000000-0000-4000-8000-000000000001";
    const contentId = "81000000-0000-4000-8000-000000000002";

    journal.append({
      aggregate: { aggregateType: "chat-thread", aggregateId: threadId },
      expectedVersion: 0,
      events: [
        pendingEvent(ids.event1, {
          eventName: "chat.thread-created@1",
          payload: {
            kind: "thread-created",
            thread: {
              id: threadId,
              title: "Atomic content",
              lifecycle: "active",
              providerInstanceId: "81000000-0000-4000-8000-000000000003",
              modelId: "model-a",
              researchEnabled: false,
              researchRouting: "automatic",
              personalityInstructions: "Be calm.",
              version: 1,
              createdAt: "2026-07-13T10:00:00.000Z",
              updatedAt: "2026-07-13T10:00:00.000Z",
            },
          },
        }),
      ],
    });

    expect(() =>
      journal.append(
        {
          aggregate: { aggregateType: "chat-thread", aggregateId: threadId },
          expectedVersion: 1,
          events: [
            pendingEvent(ids.event2, {
              eventName: "chat.thread-updated@1",
              payload: {
                kind: "thread-updated",
                thread: {
                  id: threadId,
                  title: "Atomic content updated",
                  lifecycle: "active",
                  providerInstanceId: "81000000-0000-4000-8000-000000000003",
                  modelId: "model-a",
                  researchEnabled: false,
                  researchRouting: "automatic",
                  personalityInstructions: "Be calm.",
                  version: 2,
                  createdAt: "2026-07-13T10:00:00.000Z",
                  updatedAt: "2026-07-13T10:05:00.000Z",
                },
              },
            }),
          ],
        },
        {
          beforeEvents(innerConnection) {
            innerConnection
              .prepare(
                "INSERT INTO chat_content_store (content_id, thread_id, content_role, body_text, digest, byte_length) VALUES (?, ?, ?, ?, ?, ?)",
              )
              .run(
                contentId,
                threadId,
                "user",
                "hello",
                "a665a45920422f9d417e4867efdc4fb8a04a1f3fff1fa07e998e86f7f7a27ae3",
                5,
              );
            throw new Error("fixture failure");
          },
        },
      ),
    ).toThrow(JournalWriteFailed);
    expect(String(new JournalWriteFailed({ operation: "append" }))).not.toContain(
      "fixture failure",
    );
    expect(rowCount(connection, "chat_content_store")).toBe(0);
    expect(rowCount(connection, "event_journal")).toBe(1);
    connection.close();
  });
  it("checks persisted actors and legacy actor columns on both compatibility paths", async () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);
    try {
      journal.append(appendRequest([pendingEvent(ids.event1), pendingEvent(ids.event2)]));
      const change = connection.prepare(
        "UPDATE event_journal SET actor_json = ?, actor_kind = ? WHERE global_sequence = 2",
      );
      change.run(null, "system");
      expect(journal.inspectCompatibility(1)).toEqual({ compatible: true });
      for (const actor of [JSON.stringify({ kind: "agent", actorId: ids.actor }), null]) {
        change.run(actor, "unknown");
        const expected = {
          compatible: false,
          issue: { globalSequence: 2, reason: "event-envelope-invalid" },
        };
        expect(journal.inspectCompatibility(1, 1)).toMatchObject(expected);
        expect(await journal.inspectCompatibilityYielding(1, 1)).toMatchObject(expected);
      }
    } finally {
      connection.close();
    }
  });

  it("decodes only the rows after a verified sequence and still finds a bad row there", () => {
    const connection = openMigratedConnection();
    const journal = createJournal(connection);
    journal.append(
      appendRequest([pendingEvent(ids.event1), pendingEvent(ids.event2), pendingEvent(ids.event3)]),
    );
    connection
      .prepare("UPDATE event_journal SET payload_json = '{\"value\":42}' WHERE global_sequence = ?")
      .run(3);

    const skipped = journal.inspectCompatibility(100, 3);
    const fromTheStart = journal.inspectCompatibility();
    const afterTwo = journal.inspectCompatibility(100, 2);

    expect(skipped).toEqual({ compatible: true });
    expect(fromTheStart).toMatchObject({
      compatible: false,
      issue: { globalSequence: 3, reason: "event-payload-invalid" },
    });
    expect(afterTwo).toMatchObject({ compatible: false, issue: { globalSequence: 3 } });
    connection.close();
  });

  it("skips projections whose aggregate types do not match and restores in-memory state when a transaction rolls back", () => {
    const connection = openMigratedConnection();
    const observed: Array<string> = [];
    const seenOther: Array<string> = [];
    const registry = new EventRegistry().register("fixture.recorded", 1, fixturePayload);
    const projections = new ProjectionRegistry()
      .register(new AggregateHeadsProjection())
      .register({
        name: "memory-fixture",
        dependencies: ["aggregate-heads"],
        aggregateTypes: ["fixture"],
        holdsStateInMemory: true,
        reset: () => {
          observed.length = 0;
        },
        apply: (_connection, event) => {
          observed.push(event.eventId);
        },
      })
      .register({
        name: "other-only",
        dependencies: ["aggregate-heads"],
        aggregateTypes: ["other-aggregate"],
        reset: () => {
          seenOther.length = 0;
        },
        apply: (_connection, event) => {
          seenOther.push(event.eventId);
        },
      });
    const journal = new Journal({
      connection,
      registry,
      projections,
      clock: () => "2026-07-13T10:00:00.000Z",
    });
    journal.append(appendRequest([pendingEvent(ids.event1)]));
    expect(observed).toEqual([ids.event1]);
    expect(seenOther).toEqual([]);

    expect(() =>
      journal.transaction(() => {
        journal.append(appendRequest([pendingEvent(ids.event2)], 1));
        expect(observed).toEqual([ids.event1, ids.event2]);
        throw new Error("rollback");
      }),
    ).toThrow("rollback");

    expect(observed).toEqual([ids.event1]);
    connection.close();
  });
});
