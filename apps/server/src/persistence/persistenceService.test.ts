import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeUtcTimestamp,
  decodeWindowId,
  NATIVE_HARNESS_TRANSCRIPT_AGGREGATE_TYPE,
  NATIVE_HARNESS_TRANSCRIPT_EVENT_NAMES,
} from "@octant/contracts";
import { THREAD_RETENTION_EVENT_NAMES } from "@octant/contracts/thread-retention";
import { readHostStartProgressToken } from "@octant/host-runtime";
import { randomUUID } from "node:crypto";
import { Effect, Result } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserPageSessions } from "../browser/browserPageSessions";
import { PersonMemoryStore } from "../personMemory/personMemoryStore";
import { EventRegistry } from "./eventRegistry";
import { Journal } from "./journal";
import { rebuildAll } from "./recovery";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import {
  THREAD_RETENTION_AGGREGATE,
  THREAD_RETENTION_AGGREGATE_ID,
} from "./threadRetentionProjection";
import { OCTANT_LOCAL_ACTOR_ID, ShellService } from "../shellService";
import { applyMigrations, MIGRATIONS, type Migration } from "./migrations";
import { openSqlite, type SqliteConnection } from "./sqlitePort";
import {
  Persistence,
  PersistenceStartupFailed,
  makePersistenceLive,
  type PersistenceService,
} from "./persistenceService";
import { SHELL_SETTINGS_AGGREGATE_ID } from "./shellProjection";
import { verifyStoreBackup } from "./storeBackup";
import { decodePersistedShellSettings } from "./shellPersistenceSchema";

const directories: Array<string> = [];
const now = "2026-07-13T10:00:00.000Z";

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-persistence-service-"));
  directories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("PersistenceLive", () => {
  it("enters recovery before creating a fresh store beside a staged removal", async () => {
    const directory = temporaryDirectory();
    const databasePath = join(directory, "octant.sqlite3");
    const stagedDirectory = join(directory, ".octant-remove-interrupted");
    const seeded = openSqlite(databasePath);
    applyMigrations(seeded, MIGRATIONS, () => now);
    seeded.close();
    mkdirSync(stagedDirectory);
    renameSync(databasePath, join(stagedDirectory, "octant.sqlite3"));

    const result = await startupResult(directory);

    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) {
      expect(result.failure).toMatchObject({
        category: "recovery-required",
        recovery: "removal-unfinished",
      });
    }
    expect(existsSync(databasePath)).toBe(false);
    expect(existsSync(join(stagedDirectory, "octant.sqlite3"))).toBe(true);
  });

  it("creates a verified, confined online backup on the store worker's connection", async () => {
    const directory = temporaryDirectory();
    const seeded = openSqlite(join(directory, "octant.sqlite3"));
    applyMigrations(seeded, MIGRATIONS, () => now);
    insertFixtureEvent(seeded);
    seeded.close();
    const hostStatements: Array<string> = [];

    const receipt = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          expect(yield* Effect.promise(() => persistence.storeWorker.ready)).toBe(true);
          return yield* Effect.promise(() => persistence.createVerifiedBackup("manual"));
        }).pipe(
          Effect.provide(
            makePersistenceLive({
              dataDirectory: directory,
              clock: () => now,
              openConnection: (opened) => {
                const connection = openSqlite(opened);
                return {
                  ...connection,
                  exec: (sql) => {
                    hostStatements.push(sql);
                    connection.exec(sql);
                  },
                };
              },
            }),
          ),
        ),
      ),
    );

    expect(hostStatements.filter((sql) => sql.includes("VACUUM"))).toEqual([]);
    expect(
      verifyStoreBackup({ dataDirectory: realpathSync(directory), backupPath: receipt.path }),
    ).toEqual({
      migrationVersion: MIGRATIONS.at(-1)!.version,
      journalHead: 1,
    });

    expect(receipt).toMatchObject({
      migrationVersion: MIGRATIONS.at(-1)!.version,
      journalHead: 1,
      path: realpathSync(join(directory, "octant.sqlite3.backup-manual")),
    });
    expect(receipt.byteLength).toBeGreaterThan(0);
    expect(existsSync(join(directory, "octant.sqlite3.backup-manual"))).toBe(true);
  });

  it("finishes two backups asked for at once under one label, each holding the whole store", async () => {
    const directory = temporaryDirectory();
    const seeded = openSqlite(join(directory, "octant.sqlite3"));
    applyMigrations(seeded, MIGRATIONS, () => now);
    insertFixtureEvent(seeded);
    seeded.close();

    const outcomes = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          expect(yield* Effect.promise(() => persistence.storeWorker.ready)).toBe(true);
          // A window and the CLI asking at the same moment share one snapshot path.
          return yield* Effect.promise(() =>
            Promise.allSettled([
              persistence.createVerifiedBackup("manual"),
              persistence.createVerifiedBackup("manual"),
            ]),
          );
        }).pipe(
          Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
        ),
      ),
    );

    expect(
      outcomes.map((outcome) =>
        outcome.status === "fulfilled" ? outcome.value.journalHead : "refused",
      ),
    ).toEqual([1, 1]);
    expect(
      verifyStoreBackup({
        dataDirectory: realpathSync(directory),
        backupPath: join(realpathSync(directory), "octant.sqlite3.backup-manual"),
      }).journalHead,
    ).toBe(1);
  });

  it("gathers planner statistics for the store's indexes when it opens", async () => {
    const directory = temporaryDirectory();
    const seeded = openSqlite(join(directory, "octant.sqlite3"));
    applyMigrations(seeded, MIGRATIONS, () => now);
    insertFixtureEvent(seeded);
    seeded.close();

    const gathered = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          return persistence.connection
            .prepare(
              "SELECT count(*) > 0 AS gathered FROM sqlite_stat1 WHERE tbl = 'event_journal'",
            )
            .get();
        }).pipe(
          Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
        ),
      ),
    );

    expect(gathered).toEqual({ gathered: 1 });
  });

  it("refuses online backup labels that are not confined identifiers", async () => {
    const directory = temporaryDirectory();
    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          return yield* Effect.promise(() =>
            persistence.createVerifiedBackup("../escape").then(
              (receipt) => Result.succeed(receipt),
              (error: unknown) => Result.fail(error),
            ),
          );
        }).pipe(
          Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
        ),
      ),
    );
    expect(Result.isFailure(result)).toBe(true);
    expect(existsSync(join(directory, "escape"))).toBe(false);
  });

  it("answers readiness gates from one inspection and re-inspects only on request", async () => {
    const directory = temporaryDirectory();
    let integrityChecks = 0;
    let clockMs = Date.parse(now);
    const counts = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          const afterStartup = integrityChecks;
          persistence.status();
          // A host stays up for hours; the gates must not fall back to a full
          // inspection once the startup one is a few seconds old.
          clockMs += 60 * 60 * 1000;
          persistence.status();
          const afterGates = integrityChecks;
          persistence.status({ fresh: true });
          return { afterStartup, afterGates, afterFresh: integrityChecks };
        }).pipe(
          Effect.provide(
            makePersistenceLive({
              dataDirectory: directory,
              clock: () => new Date(clockMs).toISOString(),
              openConnection: (path) => {
                const connection = openSqlite(path);
                return new Proxy(connection, {
                  get(target, property, receiver) {
                    if (property === "pragma") {
                      return (...args: Parameters<SqliteConnection["pragma"]>) => {
                        if (args[0] === "integrity_check") integrityChecks += 1;
                        return target.pragma(...args);
                      };
                    }
                    const value: unknown = Reflect.get(target, property, receiver);
                    return typeof value === "function" ? value.bind(target) : value;
                  },
                });
              },
            }),
          ),
        ),
      ),
    );
    // Every service gates its reads on this; a gate must not cost a full
    // integrity check, while a diagnostic asking for a fresh answer gets one.
    expect(counts.afterGates).toBe(counts.afterStartup);
    expect(counts.afterFresh).toBe(counts.afterStartup + 1);
  });

  it("a fresh status, host diagnostics and a verified backup carry on when the search views cannot flush", async () => {
    const directory = temporaryDirectory();
    let refusing = false;
    const outcome = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          refusing = true;
          persistence.journal.append({
            aggregate: { aggregateType: "thread-message-steering", aggregateId: randomUUID() },
            expectedVersion: 0,
            events: [
              {
                eventId: randomUUID(),
                eventName: "thread.message-steered@1",
                eventVersion: 1,
                correlationId: randomUUID(),
                actor: { kind: "system", actorId: randomUUID() },
                occurredAt: now,
                payload: {
                  kind: "thread-message-steered",
                  mode: "code",
                  threadId: randomUUID(),
                  turnKey: randomUUID(),
                  messageId: randomUUID(),
                  body: "not searchable yet",
                  steeredAt: now,
                },
              },
            ],
          });
          const fresh = persistence.status({ fresh: true });
          const inspected = yield* Effect.promise(() => persistence.inspectStatus());
          const backup = yield* Effect.promise(() => persistence.createVerifiedBackup("manual"));
          refusing = false;
          return { fresh, inspected, backup };
        }).pipe(
          Effect.provide(
            makePersistenceLive({
              dataDirectory: directory,
              clock: () => now,
              openConnection: (path) => {
                const connection = openSqlite(path);
                return {
                  ...connection,
                  exec: (sql) => {
                    if (refusing && sql.startsWith("SAVEPOINT octant_batched_view")) {
                      throw Object.assign(new Error("disk I/O error"), { code: "SQLITE_IOERR" });
                    }
                    connection.exec(sql);
                  },
                };
              },
            }),
          ),
        ),
      ),
    );
    // The lag shows as pending views; the next start's catch-up applies it.
    expect(outcome.fresh.pendingDerivedViews).toContain("thread-search");
    expect(outcome.inspected.pendingDerivedViews).toContain("thread-search");
    expect(outcome.backup.journalHead).toBeGreaterThan(0);
  });

  /** Appends one steered message, which the batched thread-search view applies. */
  const steer = (persistence: PersistenceService, body: string) =>
    persistence.journal.append({
      aggregate: { aggregateType: "thread-message-steering", aggregateId: randomUUID() },
      expectedVersion: 0,
      events: [
        {
          eventId: randomUUID(),
          eventName: "thread.message-steered@1",
          eventVersion: 1,
          correlationId: randomUUID(),
          actor: { kind: "system", actorId: randomUUID() },
          occurredAt: now,
          payload: {
            kind: "thread-message-steered",
            mode: "code",
            threadId: randomUUID(),
            turnKey: randomUUID(),
            messageId: randomUUID(),
            body,
            steeredAt: now,
          },
        },
      ],
    });

  it("a fresh status and a verified backup apply a long search backlog a chunk at a time, letting the event loop turn between chunks", async () => {
    const directory = temporaryDirectory();
    const outcome = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          const queueBacklog = () => {
            for (let index = 0; index < 200; index += 1) steer(persistence, `steered ${index}`);
          };
          // Records, on every turn of the event loop, how many events the
          // search views still wait for while the status or backup runs.
          const pendingOnEachTurn = async (body: () => Promise<unknown>) => {
            const seen: Array<number> = [];
            let watching = true;
            const look = () => {
              seen.push(persistence.journal.derivedViewLag().pendingEvents);
              if (watching) setImmediate(look);
            };
            setImmediate(look);
            await body();
            watching = false;
            return { seen, after: persistence.journal.derivedViewLag().pendingEvents };
          };
          queueBacklog();
          const status = yield* Effect.promise(() =>
            pendingOnEachTurn(() => persistence.inspectStatus()),
          );
          queueBacklog();
          const backup = yield* Effect.promise(() =>
            pendingOnEachTurn(() => persistence.createVerifiedBackup("manual")),
          );
          return { status, backup };
        }).pipe(
          Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
        ),
      ),
    );
    // The loop turned while events still waited, and each finished with none.
    expect(outcome.status.seen.some((pending) => pending > 0)).toBe(true);
    expect(outcome.status.after).toBe(0);
    expect(outcome.backup.seen.some((pending) => pending > 0)).toBe(true);
    expect(outcome.backup.after).toBe(0);
  });

  it("an append while a fresh status applies a backlog starts no second flush beside it", async () => {
    const directory = temporaryDirectory();
    const outcome = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          // Plain promises from here, so nothing turns the loop before the status starts.
          return yield* Effect.promise(async () => {
            const seen: Array<number> = [];
            let watching = true;
            const look = () => {
              seen.push(persistence.journal.derivedViewLag().pendingEvents);
              if (seen.length === 1) steer(persistence, "steered while the status applies");
              if (watching) setImmediate(look);
            };
            // Held still while the backlog queues, so no append of it is overdue
            // on a slow machine and starts the chunks before the status does.
            const realNow = Date.now.bind(Date);
            const clock = vi.spyOn(Date, "now").mockReturnValue(realNow());
            try {
              for (let index = 0; index < 200; index += 1) steer(persistence, `steered ${index}`);
              // The first look's append finds the backlog overdue, as an append
              // during a long apply would, so its commit would start the timer's chunks.
              clock.mockImplementation(() => realNow() + 1_000);
              setImmediate(look);
              await persistence.inspectStatus();
            } finally {
              watching = false;
              clock.mockRestore();
            }
            return { seen, after: persistence.journal.derivedViewLag().pendingEvents };
          });
        }).pipe(
          Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
        ),
      ),
    );
    // Between two turns of the loop the views applied one chunk of at most 32
    // events (the first look appended one more); two flushes side by side
    // applied twice that.
    const applied = outcome.seen
      .slice(1)
      .map((pending, turn) => (outcome.seen[turn] ?? 0) + (turn === 0 ? 1 : 0) - pending);
    expect(applied.length).toBeGreaterThan(1);
    expect(Math.max(...applied)).toBeLessThanOrEqual(32);
    expect(outcome.after).toBe(0);
  });

  it("migrates and catches up projections before reporting ready", async () => {
    const directory = temporaryDirectory();
    const seeded = openSqlite(join(directory, "octant.sqlite3"));
    applyMigrations(seeded, MIGRATIONS, () => now);
    insertFixtureEvent(seeded);
    seeded.close();

    const status = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          return persistence.status();
        }).pipe(
          Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
        ),
      ),
    );

    expect(status).toMatchObject({
      migrationVersion: MIGRATIONS.at(-1)!.version,
      journalHead: 1,
      aggregateCount: 1,
      state: "current",
      quarantineCount: 0,
      projections: [
        { name: "aggregate-heads", lastSequence: 1, lag: 0 },
        { name: "projects", lastSequence: 1, lag: 0 },
        { name: "providers", lastSequence: 1, lag: 0 },
        { name: "contexts", lastSequence: 1, lag: 0 },
        { name: "usage", lastSequence: 1, lag: 0 },
        { name: "code-usage", lastSequence: 1, lag: 0 },
        { name: "diagnostics-exports", lastSequence: 1, lag: 0 },
        { name: "shell", lastSequence: 1, lag: 0 },
        { name: "chat", lastSequence: 1, lag: 0 },
        { name: "code", lastSequence: 1, lag: 0 },
        { name: "thread-folder-snapshots", lastSequence: 1, lag: 0 },
        { name: "code-transcript-search", lastSequence: 1, lag: 0 },
        { name: "thread-search", lastSequence: 1, lag: 0 },
        { name: "agent-runs", lastSequence: 1, lag: 0 },
        { name: "canvas", lastSequence: 1, lag: 0 },
        { name: "automations", lastSequence: 1, lag: 0 },
        { name: "github-clones", lastSequence: 1, lag: 0 },
        { name: "image-jobs", lastSequence: 1, lag: 0 },
        { name: "video-jobs", lastSequence: 1, lag: 0 },
        { name: "scripted-workflows", lastSequence: 1, lag: 0 },
        { name: "desktop-leases", lastSequence: 1, lag: 0 },
        { name: "zen", lastSequence: 1, lag: 0 },
        { name: "agent-profiles", lastSequence: 1, lag: 0 },
        { name: "validation-evidence", lastSequence: 1, lag: 0 },
        { name: "theme", lastSequence: 1, lag: 0 },
        { name: "extensions", lastSequence: 1, lag: 0 },
        { name: "extension-tool-grants", lastSequence: 1, lag: 0 },
        { name: "extension-project-pins", lastSequence: 1, lag: 0 },
        { name: "extension-new-thread-offers", lastSequence: 1, lag: 0 },
        { name: "bundled-plugin-switches", lastSequence: 1, lag: 0 },
        { name: "thread-native-setup", lastSequence: 1, lag: 0 },
        { name: "remote-access", lastSequence: 1, lag: 0 },
        { name: "thread-checkpoint", lastSequence: 1, lag: 0 },
        { name: "activity-history", lastSequence: 1, lag: 0 },
        { name: "product-feedback", lastSequence: 1, lag: 0 },
        { name: "project-terminal", lastSequence: 1, lag: 0 },
        { name: "browser-page", lastSequence: 1, lag: 0 },
        { name: "remote-server-grant", lastSequence: 1, lag: 0 },
        { name: "push-delivery-recent", lastSequence: 1, lag: 0 },
        { name: "agent-access", lastSequence: 1, lag: 0 },
        { name: "thread-retention", lastSequence: 1, lag: 0 },
        { name: "host-memory-limits", lastSequence: 1, lag: 0 },
        { name: "web-search-settings", lastSequence: 1, lag: 0 },
        { name: "thread-external-content-taint", lastSequence: 1, lag: 0 },
        { name: "usage-resume", lastSequence: 1, lag: 0 },
        { name: "spend-ceilings", lastSequence: 1, lag: 0 },
        { name: "thread-message-queue", lastSequence: 1, lag: 0 },
        { name: "thread-folders", lastSequence: 1, lag: 0 },
        { name: "thread-read-positions", lastSequence: 1, lag: 0 },
        { name: "replica-membership", lastSequence: 1, lag: 0 },
        { name: "replica-artifacts", lastSequence: 1, lag: 0 },
      ],
    });
  });

  it("erases a resume identity no thread records at the first startup and still reports the store current", async () => {
    const directory = temporaryDirectory();
    const seeded = openSqlite(join(directory, "octant.sqlite3"));
    applyMigrations(seeded, MIGRATIONS, () => now);
    insertFixtureEvent(seeded);
    const singleUseSession = "00000000-0000-4000-8000-000000000911";
    seeded
      .prepare(`
        INSERT INTO event_journal (
          event_id, stream, aggregate_id, aggregate_version,
          event_name, event_version, correlation_id, actor_kind, actor_id,
          occurred_at, payload_json
        ) VALUES (?, 'claude-resume-identity', ?, 1, 'claude.resume-identity-recorded@1', 1, ?,
          'local-user', ?, ?, ?)
      `)
      .run(
        "00000000-0000-4000-8000-000000000914",
        singleUseSession,
        "00000000-0000-4000-8000-000000000913",
        "00000000-0000-4000-8000-000000000902",
        now,
        JSON.stringify({
          providerInstanceId: "00000000-0000-4000-8000-000000000915",
          octantSessionId: singleUseSession,
          sdkSessionId: "00000000-0000-4000-8000-000000000916",
          identity: {
            providerInstanceId: "00000000-0000-4000-8000-000000000915",
            octantSessionId: singleUseSession,
            sdkSessionId: "00000000-0000-4000-8000-000000000916",
            projectRoot: "/private/scratch/hand-off",
            modelId: "claude-sonnet",
            authentication: "subscription",
          },
        }),
      );
    seeded.close();

    const { status, identities } = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          return {
            status: persistence.status(),
            identities: persistence.connection
              .prepare(
                `SELECT count(*) AS events FROM event_journal
                 WHERE stream = 'claude-resume-identity'`,
              )
              .get(),
          };
        }).pipe(
          Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
        ),
      ),
    );

    expect(identities).toEqual({ events: 0 });
    expect(status).toMatchObject({
      journalHead: 1,
      aggregateCount: 1,
      state: "current",
      integrity: "ok",
    });
  });

  it.each([
    { name: "a store in use", appliedThrough: 2 },
    { name: "a store whose projections must be rebuilt first", appliedThrough: 9 },
  ])(
    "erases at the first startup the to-dos an earlier purge left in $name, which no rebuild could replay",
    async ({ appliedThrough }) => {
      const directory = temporaryDirectory();
      const store = join(directory, "octant.sqlite3");
      const purged = "00000000-0000-4000-8000-000000000921";
      const open = () => {
        const connection = openSqlite(store);
        applyMigrations(connection, MIGRATIONS, () => now);
        const { events, projections } = createPhase1RuntimeRegistries();
        const journal = new Journal({
          connection,
          registry: events,
          projections,
          clock: () => now,
        });
        return { connection, journal, projections, clock: () => now };
      };
      const seeded = open();
      seeded.journal.append({
        aggregate: {
          aggregateType: THREAD_RETENTION_AGGREGATE,
          aggregateId: THREAD_RETENTION_AGGREGATE_ID,
        },
        expectedVersion: 0,
        events: [
          {
            eventId: "00000000-0000-4000-8000-000000000922",
            eventName: THREAD_RETENTION_EVENT_NAMES.threadPurged,
            eventVersion: 1,
            correlationId: "00000000-0000-4000-8000-000000000923",
            actor: { kind: "system", actorId: "00000000-0000-4000-8000-000000000902" },
            occurredAt: now,
            payload: { kind: "thread-purged", mode: "chat", threadId: purged, purgedAt: now },
          },
        ],
      });
      seeded.connection
        .prepare(
          `INSERT INTO event_journal (
          event_id, stream, aggregate_id, aggregate_version,
          event_name, event_version, correlation_id, actor_kind, actor_id,
          occurred_at, payload_json
        ) VALUES (?, 'thread-work-list', ?, 1, 'thread.work-updated@1', 1, ?, 'system', ?, ?, ?)`,
        )
        .run(
          "00000000-0000-4000-8000-000000000924",
          purged,
          "00000000-0000-4000-8000-000000000923",
          "00000000-0000-4000-8000-000000000902",
          now,
          JSON.stringify({
            kind: "work-updated",
            workItem: {
              id: "00000000-0000-4000-8000-000000000925",
              threadId: purged,
              title: "Private to-do",
              status: "pending",
              position: 0,
              origin: "user",
              version: 1,
              createdAt: now,
              updatedAt: now,
            },
          }),
        );
      expect(() => rebuildAll(seeded)).toThrow();
      // A store in use has applied them already, before the purge. One whose
      // projections claim events the journal lacks is rebuilt as it starts.
      for (const { name } of seeded.projections.all())
        seeded.connection
          .prepare(
            `INSERT INTO projection_checkpoints (projection_name, last_sequence, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT (projection_name) DO UPDATE SET last_sequence = excluded.last_sequence`,
          )
          .run(name, appliedThrough, now);
      seeded.connection.close();

      const status = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            return (yield* Persistence).status();
          }).pipe(
            Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
          ),
        ),
      );
      expect(status).toMatchObject({ journalHead: 1, state: "current", integrity: "ok" });

      const swept = open();
      expect(swept.connection.prepare(`SELECT stream FROM event_journal`).all()).toEqual([
        { stream: THREAD_RETENTION_AGGREGATE },
      ]);
      expect(() => rebuildAll(swept)).not.toThrow();
      expect(
        swept.connection.prepare(`SELECT thread_id FROM thread_purge_tombstone`).all(),
      ).toEqual([{ thread_id: purged }]);
      swept.connection.close();
    },
  );

  it("erases at the first startup the old checkout text only a purged thread's leftover record mentioned", async () => {
    const directory = temporaryDirectory();
    const purged = "00000000-0000-4000-8000-000000000941";
    const mentioned = "00000000-0000-4000-8000-000000000942";
    const seeded = storeWithPurgedCheckoutThread(directory, purged);
    // The record goes first, so the text it mentioned is then mentioned nowhere.
    const request = randomUUID();
    seeded
      .prepare(
        `INSERT INTO event_journal (
           event_id, stream, aggregate_id, aggregate_version, event_name, event_version,
           correlation_id, actor_kind, actor_id, occurred_at, payload_json
         ) VALUES (?, 'work-request', ?, 1, 'thread.folder.request-recorded@1', 1, ?, 'system', ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        request,
        randomUUID(),
        "00000000-0000-4000-8000-000000000902",
        now,
        JSON.stringify({
          kind: "requested",
          request: {
            requestId: request,
            projectId: "00000000-0000-4000-8000-000000000943",
            threadId: purged,
            providerInstanceId: "00000000-0000-4000-8000-000000000944",
            providerSessionId: "00000000-0000-4000-8000-000000000945",
            providerRequestId: "provider-req-1",
            detail: {
              kind: "approval",
              action: "run-terminal-command",
              description: `Run \`open ${mentioned}\`.`,
            },
            status: "pending",
            requestedAt: now,
            version: 1,
          },
        }),
      );
    seeded
      .prepare(`INSERT INTO checkout_evidence_content_store VALUES (?, 'Private answer', ?, 14, ?)`)
      .run(mentioned, "a".repeat(64), "2000-01-01T00:00:00.000Z");
    seeded.close();

    const { status, texts } = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          return {
            status: persistence.status(),
            texts: persistence.connection
              .prepare(`SELECT content_id FROM checkout_evidence_content_store`)
              .all(),
          };
        }).pipe(
          Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
        ),
      ),
    );
    expect(texts).toEqual([]);
    expect(status).toMatchObject({ state: "current", integrity: "ok" });
  });

  it("erases old checkout text no record mentions on a host whose earlier purges were already cleaned up", async () => {
    const directory = temporaryDirectory();
    const seeded = storeWithPurgedCheckoutThread(directory, "00000000-0000-4000-8000-000000000951");
    seeded.exec(`DELETE FROM pending_session_sweep WHERE sweep = 'purge-leftovers'`);
    seeded
      .prepare(`INSERT INTO checkout_evidence_content_store VALUES (?, 'Private answer', ?, 14, ?)`)
      .run(randomUUID(), "a".repeat(64), "2000-01-01T00:00:00.000Z");
    seeded.close();

    const left = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { connection } = yield* Persistence;
          return {
            texts: connection
              .prepare(`SELECT content_id FROM checkout_evidence_content_store`)
              .all(),
            pending: connection.prepare(`SELECT sweep FROM pending_session_sweep`).all(),
          };
        }).pipe(
          Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
        ),
      ),
    );
    expect(left).toEqual({ texts: [], pending: [] });
  });

  it("erases a session's transcript that only a purged thread's leftover request still named", async () => {
    const directory = temporaryDirectory();
    const store = join(directory, "octant.sqlite3");
    const purged = "00000000-0000-4000-8000-000000000931";
    const request = "00000000-0000-4000-8000-000000000932";
    const session = "00000000-0000-4000-8000-000000000933";
    const provider = "00000000-0000-4000-8000-000000000934";
    const connection = openSqlite(store);
    applyMigrations(connection, MIGRATIONS, () => now);
    const { events, projections } = createPhase1RuntimeRegistries();
    const journal = new Journal({ connection, registry: events, projections, clock: () => now });
    const append = (
      aggregateType: string,
      aggregateId: string,
      eventName: string,
      payload: unknown,
    ) =>
      journal.append({
        aggregate: { aggregateType, aggregateId },
        expectedVersion: 0,
        events: [
          {
            eventId: randomUUID(),
            eventName,
            eventVersion: 1,
            correlationId: randomUUID(),
            actor: { kind: "system", actorId: "00000000-0000-4000-8000-000000000902" },
            occurredAt: now,
            payload,
          },
        ],
      });
    append(
      THREAD_RETENTION_AGGREGATE,
      THREAD_RETENTION_AGGREGATE_ID,
      THREAD_RETENTION_EVENT_NAMES.threadPurged,
      { kind: "thread-purged", mode: "work", threadId: purged, purgedAt: now },
    );
    append(
      NATIVE_HARNESS_TRANSCRIPT_AGGREGATE_TYPE,
      session,
      NATIVE_HARNESS_TRANSCRIPT_EVENT_NAMES.opened,
      {
        sessionId: session,
        binding: {
          instanceId: provider,
          modelId: "model-a",
          projectRoot: "/private/project",
          mode: "work",
        },
      },
    );
    append("work-request", request, "thread.folder.request-recorded@1", {
      kind: "requested",
      request: {
        requestId: request,
        projectId: "00000000-0000-4000-8000-000000000935",
        threadId: purged,
        providerInstanceId: provider,
        providerSessionId: session,
        providerRequestId: "provider-req-1",
        detail: {
          kind: "approval",
          action: "run-terminal-command",
          description: "Run `bun install`.",
        },
        status: "pending",
        requestedAt: now,
        version: 1,
      },
    });
    connection.close();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          expect((yield* Persistence).status()).toMatchObject({ state: "current" });
        }).pipe(
          Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
        ),
      ),
    );

    const swept = openSqlite(store);
    expect(swept.prepare(`SELECT stream FROM event_journal`).all()).toEqual([
      { stream: THREAD_RETENTION_AGGREGATE },
    ]);
    swept.close();
  });

  it("boots from exact legacy shell settings without rewriting persisted v1 data", async () => {
    const directory = temporaryDirectory();
    const seeded = openSqlite(join(directory, "octant.sqlite3"));
    applyMigrations(seeded, MIGRATIONS, () => now);
    const legacySettings = {
      textThreadsEnabled: false,
      folderThreadsEnabled: true,
      sidebarWidth: 320,
      sidebarMaterial: "opaque",
    } as const;
    const legacyPayloadJson = JSON.stringify({ settings: legacySettings });
    const legacySettingsJson = JSON.stringify(legacySettings);
    insertLegacyShellState(seeded, legacyPayloadJson, legacySettingsJson);
    seeded.close();

    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          const service = new ShellService({
            persistence,
            uuid: () => "00000000-0000-4000-8000-000000000915",
            clock: () => now,
            home: "/Users/ada",
          });
          const bootstrap = service.bootstrap(
            decodeWindowId("00000000-0000-4000-8000-000000000916"),
          );
          return {
            bootstrap,
            event: persistence.connection
              .prepare("SELECT payload_json FROM event_journal WHERE global_sequence = 1")
              .get(),
            projection: persistence.connection
              .prepare(
                "SELECT settings_json FROM shell_settings_projection WHERE projection_key = ?",
              )
              .get("shell-settings"),
          };
        }).pipe(
          Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
        ),
      ),
    );

    // The default folder is filled in on read as a host fact; it is not
    // persisted, so a store that never named one follows the host default.
    expect(result.bootstrap.settings).toEqual({
      ...decodePersistedShellSettings(legacySettings),
      defaultFolder: "/Users/ada/Octant",
    });
    // A store written before row properties shipped keeps showing what each
    // view's rows already carried: nothing disappears on the upgrade.
    expect(result.bootstrap.settings.sidebarRowProperties).toEqual({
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
    });
    expect(result.bootstrap.settingsVersion).toBe(1);
    expect(result.event).toEqual({ payload_json: legacyPayloadJson });
    expect(result.projection).toEqual({ settings_json: legacySettingsJson });
  });

  it("closes SQLite when the Effect scope ends", async () => {
    const directory = temporaryDirectory();
    let closed = false;

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* Persistence;
          expect(closed).toBe(false);
        }).pipe(
          Effect.provide(
            makePersistenceLive({
              dataDirectory: directory,
              clock: () => now,
              openConnection: (path) => trackClose(openSqlite(path), () => (closed = true)),
            }),
          ),
        ),
      ),
    );

    expect(closed).toBe(true);
  });

  it("starts the checkpointer after migrations and stops it once the host connection has closed", async () => {
    const directory = temporaryDirectory();
    const order: Array<string> = [];
    let worker: { readonly state: () => string } | undefined;
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          const ready = yield* Effect.promise(() => persistence.storeWorker.ready);
          expect(ready).toBe(true);
          expect(persistence.connection.pragma("wal_autocheckpoint", { simple: true })).toBe(4_000);
          worker = persistence.storeWorker;
        }).pipe(
          Effect.provide(
            makePersistenceLive({
              dataDirectory: directory,
              clock: () => now,
              openConnection: (path) =>
                trackClose(openSqlite(path), () => order.push(`closed:${worker?.state()}`)),
            }),
          ),
        ),
      ),
    );
    expect(worker?.state()).toBe("exited");
    // The host connection closed while the worker still ran: the worker's last
    // step closes its `-shm` handle, which would drop the host's locks on it.
    expect(order.at(-1)).toBe("closed:ready");
  });

  it.each(["valid", "incomplete", "wrong binding", "wrong id", "wrong version"] as const)(
    "verifies the upgraded journal before retiring its backup (%s)",
    async (scenario) => {
      const readable = scenario === "valid";
      const stream = scenario === "wrong binding" ? "chat-thread" : "work-thread";
      const eventName =
        scenario === "wrong binding" ? "chat.thread-created@1" : "work.thread-created@1";
      const directory = temporaryDirectory();
      const databasePath = join(directory, "octant.sqlite3");
      const id = randomUUID();
      const thread = {
        id: scenario === "wrong id" ? randomUUID() : id,
        ...(scenario === "wrong binding" ? { access: "ask-first" } : {}),
        projectId: randomUUID(),
        title: "Upgrade",
        lifecycle: "active",
        providerInstanceId: randomUUID(),
        modelId: "model",
        createdAt: now,
        updatedAt: now,
        version: scenario === "wrong version" ? 2 : 1,
      };
      const seeded = openSqlite(databasePath);
      const payload = JSON.stringify({
        kind: "thread-created",
        thread: scenario === "incomplete" ? { id } : thread,
      });
      try {
        // Start from the last layout before the projections were combined.
        applyMigrations(
          seeded,
          MIGRATIONS.filter(({ version }) => version <= 148),
          () => now,
        );
        seeded
          .prepare(`INSERT INTO event_journal (
          event_id, aggregate_type, aggregate_id, aggregate_version, event_name, event_version,
          correlation_id, actor_kind, actor_id, occurred_at, payload_json, host_id
        ) VALUES (?, ?, ?, 1, ?, 1, ?, 'system', ?, ?, ?, 'local')`)
          .run(randomUUID(), stream, id, eventName, randomUUID(), randomUUID(), now, payload);
      } finally {
        seeded.close();
      }

      const result = await startupResult(directory);
      expect(readHostStartProgressToken(directory)).toBeUndefined();
      if (readable) {
        expect(Result.isSuccess(result)).toBe(true);
        expect(Result.isSuccess(await startupResult(directory))).toBe(true);
      } else {
        expect(Result.isFailure(result) && result.failure.category).toBe("migration-incompatible");
      }
      const inspected = openSqlite(databasePath);
      try {
        expect(
          inspected.prepare("SELECT max(version) AS version FROM schema_migrations").get(),
        ).toEqual({ version: readable ? MIGRATIONS.at(-1)?.version : 148 });
        if (readable) {
          expect(
            inspected
              .prepare("SELECT stream, event_name FROM event_journal WHERE aggregate_id = ?")
              .all(id),
          ).toEqual([{ stream: "thread.folder", event_name: "thread.created@1" }]);
          expect(
            inspected
              .prepare(`SELECT thread_id, json_extract(thread_json, '$.access') AS access
          FROM thread_projection WHERE thread_id = ?`)
              .get(id),
          ).toEqual({ thread_id: id, access: "ask-first" });
        } else {
          expect(
            inspected
              .prepare("SELECT aggregate_type, event_name, payload_json FROM event_journal")
              .all(),
          ).toEqual([
            {
              aggregate_type: stream,
              event_name: eventName,
              payload_json: payload,
            },
          ]);
        }
      } finally {
        inspected.close();
      }
    },
  );

  it("fails closed for a checksum-incompatible store and closes its connection", async () => {
    const directory = temporaryDirectory();
    const connection = openSqlite(join(directory, "octant.sqlite3"));
    connection.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TEXT NOT NULL
      ) STRICT;
      INSERT INTO schema_migrations VALUES (1, 'create_event_store', 'changed', '${now}');
    `);
    connection.close();
    let closed = false;

    const result = await Effect.runPromise(
      Effect.result(
        Effect.scoped(
          Effect.provide(
            Persistence,
            makePersistenceLive({
              dataDirectory: directory,
              clock: () => now,
              openConnection: (path) => trackClose(openSqlite(path), () => (closed = true)),
            }),
          ),
        ),
      ),
    );

    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) {
      expect(result.failure).toBeInstanceOf(PersistenceStartupFailed);
      expect(result.failure).toMatchObject({ category: "migration-incompatible" });
      expect(String(result.failure)).not.toContain(directory);
    }
    expect(closed).toBe(true);
  });

  it("rebuilds projections when a historical quarantine is now decodable", async () => {
    const directory = temporaryDirectory();
    const databasePath = join(directory, "octant.sqlite3");
    const seeded = openSqlite(databasePath);
    applyMigrations(seeded, MIGRATIONS, () => now);
    insertFixtureEvent(seeded);
    seeded
      .prepare(`
        INSERT INTO event_quarantine (
          projection_name, global_sequence, event_id, reason, observed_at
        ) VALUES (?, ?, ?, ?, ?)
      `)
      .run(
        "aggregate-heads",
        1,
        "00000000-0000-4000-8000-000000000904",
        "unsupported-event-version",
        now,
      );
    seeded.close();

    const status = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          return persistence.status();
        }).pipe(
          Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
        ),
      ),
    );

    expect(status).toMatchObject({ state: "current", integrity: "ok", quarantineCount: 0 });
    const inspected = openSqlite(databasePath);
    expect(inspected.prepare("SELECT count(*) AS count FROM event_quarantine").get()).toEqual({
      count: 0,
    });
    inspected.close();
  });

  it("rebuilds projections from the journal when a projection checkpoint is ahead of it", async () => {
    const directory = temporaryDirectory();
    const seeded = openSqlite(join(directory, "octant.sqlite3"));
    applyMigrations(seeded, MIGRATIONS, () => now);
    seeded
      .prepare(
        "INSERT INTO projection_checkpoints (projection_name, last_sequence, updated_at) VALUES (?, ?, ?)",
      )
      .run("aggregate-heads", 1, now);
    seeded.close();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const result = await startupResult(directory);

    expect(Result.isSuccess(result)).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      "Octant rebuilt its projections from the journal at startup.",
    );
    warn.mockRestore();
  });

  it("rebuilds projections from the journal when their state disagrees with it", async () => {
    const directory = temporaryDirectory();
    const seeded = openSqlite(join(directory, "octant.sqlite3"));
    applyMigrations(seeded, MIGRATIONS, () => now);
    insertFixtureEvent(seeded);
    seeded
      .prepare(
        "INSERT INTO aggregate_heads (stream, aggregate_id, aggregate_version, last_sequence) VALUES (?, ?, ?, ?)",
      )
      .run("fixture", "00000000-0000-4000-8000-000000000901", 2, 1);
    seeded
      .prepare(
        "INSERT INTO projection_checkpoints (projection_name, last_sequence, updated_at) VALUES (?, ?, ?)",
      )
      .run("aggregate-heads", 1, now);
    const journalBefore = seeded.prepare("SELECT * FROM event_journal").all();
    seeded.close();

    const result = await startupResult(directory);

    expect(Result.isSuccess(result)).toBe(true);
    const inspected = openSqlite(join(directory, "octant.sqlite3"));
    expect(inspected.prepare("SELECT * FROM event_journal").all()).toEqual(journalBefore);
    expect(
      inspected
        .prepare("SELECT stream, aggregate_id, aggregate_version FROM aggregate_heads")
        .all(),
    ).toEqual([
      {
        stream: "fixture",
        aggregate_id: "00000000-0000-4000-8000-000000001901",
        aggregate_version: 1,
      },
    ]);
    inspected.close();
  });

  it("refuses to start over journal damage a rebuild cannot repair and leaves the journal unchanged", async () => {
    const directory = temporaryDirectory();
    const seeded = openSqlite(join(directory, "octant.sqlite3"));
    applyMigrations(seeded, MIGRATIONS, () => now);
    insertFixtureEvent(seeded);
    // A version gap inside one aggregate is damage to the journal itself.
    seeded.prepare("UPDATE event_journal SET aggregate_version = 2").run();
    const journalBefore = seeded.prepare("SELECT * FROM event_journal").all();
    seeded.close();

    const result = await startupResult(directory);

    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) {
      expect(result.failure).toMatchObject({
        category: "recovery-required",
        recovery: "store-damaged",
      });
    }
    const inspected = openSqlite(join(directory, "octant.sqlite3"));
    expect(inspected.prepare("SELECT * FROM event_journal").all()).toEqual(journalBefore);
    inspected.close();
  });

  it.each([
    [
      "an unsupported future event",
      2,
      JSON.stringify({ value: "private-future" }),
      "unsupported-event-version",
    ],
    ["a malformed registered payload", 1, JSON.stringify({ value: 42 }), "event-payload-invalid"],
  ] as const)(
    "fails closed and quarantines %s even when the projection checkpoint is current",
    async (_name, eventVersion, payloadJson, reason) => {
      const directory = temporaryDirectory();
      const seeded = openSqlite(join(directory, "octant.sqlite3"));
      applyMigrations(seeded, MIGRATIONS, () => now);
      insertFixtureEvent(seeded, { eventVersion, payloadJson });
      seedCurrentAggregateHeadAndCheckpoint(seeded);
      const journalBefore = seeded.prepare("SELECT * FROM event_journal").all();
      seeded.close();

      const result = await startupResult(directory);

      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure).toMatchObject({ category: "recovery-required" });
        expect(String(result.failure)).not.toContain("private-");
        expect(String(result.failure)).not.toContain(directory);
      }

      const inspected = openSqlite(join(directory, "octant.sqlite3"));
      expect(inspected.prepare("SELECT * FROM event_journal").all()).toEqual(journalBefore);
      expect(
        inspected
          .prepare("SELECT projection_name, global_sequence, reason FROM event_quarantine")
          .all(),
      ).toEqual([
        { projection_name: "aggregate-heads", global_sequence: 1, reason },
        { projection_name: "projects", global_sequence: 1, reason },
        { projection_name: "providers", global_sequence: 1, reason },
        { projection_name: "contexts", global_sequence: 1, reason },
        { projection_name: "usage", global_sequence: 1, reason },
        { projection_name: "code-usage", global_sequence: 1, reason },
        { projection_name: "diagnostics-exports", global_sequence: 1, reason },
        { projection_name: "shell", global_sequence: 1, reason },
        { projection_name: "chat", global_sequence: 1, reason },
        { projection_name: "code", global_sequence: 1, reason },
        { projection_name: "thread-folder-snapshots", global_sequence: 1, reason },
        { projection_name: "code-transcript-search", global_sequence: 1, reason },
        { projection_name: "thread-search", global_sequence: 1, reason },
        { projection_name: "agent-runs", global_sequence: 1, reason },
        { projection_name: "canvas", global_sequence: 1, reason },
        { projection_name: "automations", global_sequence: 1, reason },
        { projection_name: "github-clones", global_sequence: 1, reason },
        { projection_name: "image-jobs", global_sequence: 1, reason },
        { projection_name: "video-jobs", global_sequence: 1, reason },
        { projection_name: "scripted-workflows", global_sequence: 1, reason },
        { projection_name: "desktop-leases", global_sequence: 1, reason },
        { projection_name: "zen", global_sequence: 1, reason },
        { projection_name: "agent-profiles", global_sequence: 1, reason },
        { projection_name: "validation-evidence", global_sequence: 1, reason },
        { projection_name: "theme", global_sequence: 1, reason },
        { projection_name: "extensions", global_sequence: 1, reason },
        { projection_name: "extension-tool-grants", global_sequence: 1, reason },
        { projection_name: "extension-project-pins", global_sequence: 1, reason },
        { projection_name: "extension-new-thread-offers", global_sequence: 1, reason },
        { projection_name: "bundled-plugin-switches", global_sequence: 1, reason },
        { projection_name: "thread-native-setup", global_sequence: 1, reason },
        { projection_name: "remote-access", global_sequence: 1, reason },
        { projection_name: "thread-checkpoint", global_sequence: 1, reason },
        { projection_name: "activity-history", global_sequence: 1, reason },
        { projection_name: "product-feedback", global_sequence: 1, reason },
        { projection_name: "project-terminal", global_sequence: 1, reason },
        { projection_name: "browser-page", global_sequence: 1, reason },
        { projection_name: "remote-server-grant", global_sequence: 1, reason },
        { projection_name: "push-delivery-recent", global_sequence: 1, reason },
        { projection_name: "agent-access", global_sequence: 1, reason },
        { projection_name: "thread-retention", global_sequence: 1, reason },
        { projection_name: "host-memory-limits", global_sequence: 1, reason },
        { projection_name: "web-search-settings", global_sequence: 1, reason },
        { projection_name: "thread-external-content-taint", global_sequence: 1, reason },
        { projection_name: "usage-resume", global_sequence: 1, reason },
        { projection_name: "spend-ceilings", global_sequence: 1, reason },
        { projection_name: "thread-message-queue", global_sequence: 1, reason },
        { projection_name: "thread-folders", global_sequence: 1, reason },
        { projection_name: "thread-read-positions", global_sequence: 1, reason },
        { projection_name: "replica-membership", global_sequence: 1, reason },
        { projection_name: "replica-artifacts", global_sequence: 1, reason },
      ]);
      inspected.close();
    },
  );

  describe("journal compatibility watermark", () => {
    function seedVerifiedJournal(directory: string, rows = 3): SqliteConnection {
      const seeded = openSqlite(join(directory, "octant.sqlite3"));
      applyMigrations(seeded, MIGRATIONS, () => now);
      for (let index = 1; index <= rows; index += 1) {
        insertFixtureEvent(seeded, { index });
      }
      return seeded;
    }

    function watermarkRow(directory: string): unknown {
      const inspected = openSqlite(join(directory, "octant.sqlite3"));
      try {
        return inspected
          .prepare("SELECT verified_through, fingerprint FROM journal_verification_watermark")
          .get();
      } finally {
        inspected.close();
      }
    }

    async function startupDecodeCount(
      directory: string,
      build: string | null = "build-a",
    ): Promise<number> {
      const decode = vi.spyOn(EventRegistry.prototype, "decodePersisted");
      try {
        const result = await startupResult(directory, () => build ?? undefined);
        expect(Result.isSuccess(result)).toBe(true);
        return decode.mock.calls.length;
      } finally {
        decode.mockRestore();
      }
    }

    it.each(["unchanged", "rewritten", "advanced"] as const)(
      "only hands off a complete scan of the unchanged journal prefix once (%s)",
      async (change) => {
        const directory = temporaryDirectory();
        seedVerifiedJournal(directory).close();
        await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const store = yield* Persistence;
              if (change === "rewritten") {
                store.connection.exec(
                  "UPDATE event_journal SET payload_json = payload_json WHERE global_sequence = 1",
                );
              }
              if (change === "advanced") insertFixtureEvent(store.connection, { index: 4 });
              expect(store.takeScannedFolderTurns?.()?.throughSequence).toBe(
                change === "rewritten" ? undefined : 3,
              );
              expect(store.takeScannedFolderTurns?.()).toBeUndefined();
            }).pipe(
              Effect.provide(
                makePersistenceLive({
                  dataDirectory: directory,
                  clock: () => now,
                  buildIdentity: () => "build-a",
                }),
              ),
            ),
          ),
        );
      },
    );

    it("decodes no already-verified row on a second start with an unchanged registry", async () => {
      const directory = temporaryDirectory();
      seedVerifiedJournal(directory).close();

      const firstStart = await startupDecodeCount(directory);
      const secondStart = await startupDecodeCount(directory);

      expect(firstStart).toBeGreaterThan(0);
      expect(secondStart).toBe(0);
      expect(watermarkRow(directory)).toMatchObject({ verified_through: 3 });
    });

    it("compacts ended Browser pages at the start, accounts for it in the watermark, and verifies cheaply again after", async () => {
      const directory = temporaryDirectory();
      seedVerifiedJournal(directory).close();
      await startupDecodeCount(directory);
      expect(watermarkRow(directory)).toMatchObject({ verified_through: 3 });

      // A run opens and closes pages; none of that deletes anything.
      const run = openSqlite(join(directory, "octant.sqlite3"));
      const runtime = createPhase1RuntimeRegistries();
      const sessions = new BrowserPageSessions({
        journal: new Journal({
          connection: run,
          registry: runtime.events,
          projections: runtime.projections,
          clock: () => now,
        }),
        connection: run,
        uuid: randomUUID,
        clock: () => now,
        actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      });
      const page = (n: number) => ({
        pageId: `b0000000-0000-4000-8000-00000000000${n}` as never,
        threadId: "b0000000-0000-4000-8000-0000000010a1" as never,
        windowId: "a0000000-0000-4000-8000-0000000000b1" as never,
        mode: "code" as const,
        profileKind: "private" as const,
        projectId: "a0000000-0000-4000-8000-0000000000a1" as never,
      });
      sessions.opened(page(1));
      sessions.ended(String(page(1).pageId), String(page(1).threadId), "closed-by-person");
      sessions.opened(page(2));
      const remaining = () =>
        run.prepare(`SELECT aggregate_id FROM event_journal WHERE stream = 'browser-page'`);
      expect(remaining().all()).toHaveLength(3);
      expect(watermarkRow(directory)).toMatchObject({ verified_through: 3 });
      run.close();

      // The start removes the ended page and records the watermark again at the
      // head that is left, so the very next start decodes nothing.
      await startupDecodeCount(directory);
      expect(watermarkRow(directory)).toMatchObject({ verified_through: 6 });
      const after = openSqlite(join(directory, "octant.sqlite3"));
      expect(
        after.prepare(`SELECT aggregate_id FROM event_journal WHERE stream = 'browser-page'`).all(),
      ).toEqual([{ aggregate_id: String(page(2).pageId) }]);
      after.close();
      expect(await startupDecodeCount(directory)).toBe(0);
    });

    it("compacts superseded person memory at the start, verifies only the tail, and keeps the watermark after", async () => {
      const directory = temporaryDirectory();
      seedVerifiedJournal(directory).close();
      await startupDecodeCount(directory);
      expect(watermarkRow(directory)).toMatchObject({ verified_through: 3 });

      // A run cuts blocks, replaces digests and passes the cap of 200 marks.
      const run = openSqlite(join(directory, "octant.sqlite3"));
      const runtime = createPhase1RuntimeRegistries();
      let tick = 0;
      const clock = () =>
        decodeUtcTimestamp(`2026-11-01T10:00:${String(tick++ % 60).padStart(2, "0")}.000Z`);
      const store = new PersonMemoryStore({
        connection: run,
        journal: new Journal({
          connection: run,
          registry: runtime.events,
          projections: runtime.projections,
          clock,
        }),
        uuid: randomUUID,
        clock,
        actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      });
      const thread = { mode: "chat" as const, threadId: "b0000000-0000-4000-8000-0000000010a1" };
      store.since();
      for (let index = 0; index < 3; index += 1) store.startBlockCut(thread);
      for (let index = 0; index < 203; index += 1) {
        store.markTurnTyped({ ...thread, turnId: `turn-${String(index)}` });
      }
      const rows = () =>
        (
          run
            .prepare(`SELECT count(*) AS n FROM event_journal WHERE stream LIKE 'person-memory-%'`)
            .get() as { readonly n: number }
        ).n;
      expect(rows()).toBe(1 + 3 + 203);
      expect(watermarkRow(directory)).toMatchObject({ verified_through: 3 });
      store.close();
      run.close();

      // The start decodes only the rows after the watermark, compacts to one
      // cut and 200 marks, and records the watermark again at the head left.
      const decoded = await startupDecodeCount(directory);
      expect(decoded).toBeLessThan(3 + 1 + 3 + 203);
      const after = openSqlite(join(directory, "octant.sqlite3"));
      expect(
        after
          .prepare(
            `SELECT event_name, count(*) AS n FROM event_journal
             WHERE stream LIKE 'person-memory-%' GROUP BY event_name ORDER BY event_name`,
          )
          .all(),
      ).toEqual([
        { event_name: "person-memory.block-cut@1", n: 1 },
        { event_name: "person-memory.settings-changed@1", n: 1 },
        { event_name: "person-memory.turn-typed@1", n: 200 },
      ]);
      const head = (
        after.prepare("SELECT max(global_sequence) AS n FROM event_journal").get() as {
          readonly n: number;
        }
      ).n;
      after.close();
      expect(watermarkRow(directory)).toMatchObject({ verified_through: head });
      expect(await startupDecodeCount(directory)).toBe(0);
      expect(watermarkRow(directory)).toMatchObject({ verified_through: head });
    });

    it("scans from the start again on the first start of a different build", async () => {
      const directory = temporaryDirectory();
      seedVerifiedJournal(directory).close();
      await startupDecodeCount(directory, "build-a");

      expect(await startupDecodeCount(directory, "build-b")).toBeGreaterThan(0);
      expect(await startupDecodeCount(directory, "build-b")).toBe(0);
    });

    it("scans everything and writes no watermark when there is no build identity", async () => {
      const directory = temporaryDirectory();
      seedVerifiedJournal(directory).close();

      expect(await startupDecodeCount(directory, null)).toBeGreaterThan(0);
      expect(await startupDecodeCount(directory, null)).toBeGreaterThan(0);
      expect(watermarkRow(directory)).toBeUndefined();
    });

    it("scans from the start again when the verification fingerprint differs", async () => {
      const directory = temporaryDirectory();
      seedVerifiedJournal(directory).close();
      await startupDecodeCount(directory);
      const changed = openSqlite(join(directory, "octant.sqlite3"));
      changed
        .prepare("UPDATE journal_verification_watermark SET fingerprint = 'older-registry'")
        .run();
      changed.close();

      expect(await startupDecodeCount(directory)).toBeGreaterThan(0);
    });

    it("scans from the start again when a migration is applied in this start", async () => {
      const directory = temporaryDirectory();
      seedVerifiedJournal(directory).close();
      await startupDecodeCount(directory);
      const later: Migration = {
        version: 9999,
        name: "fixture_later_migration",
        sql: "CREATE TABLE fixture_later_migration (id INTEGER PRIMARY KEY) STRICT;",
      };
      const migrations = MIGRATIONS as Array<Migration>;
      migrations.push(later);
      try {
        expect(await startupDecodeCount(directory)).toBeGreaterThan(0);
      } finally {
        migrations.splice(migrations.indexOf(later), 1);
      }
    });

    it("reports start progress while it scans and leaves no record once it is ready", async () => {
      const directory = temporaryDirectory();
      seedVerifiedJournal(directory).close();
      const original = EventRegistry.prototype.decodePersisted;
      const seen: Array<string | undefined> = [];
      const decode = vi
        .spyOn(EventRegistry.prototype, "decodePersisted")
        .mockImplementation(function (this: EventRegistry, ...args) {
          seen.push(readHostStartProgressToken(directory));
          return original.apply(this, args);
        });
      try {
        const result = await startupResult(directory, () => "build-progress");
        expect(Result.isSuccess(result)).toBe(true);
      } finally {
        decode.mockRestore();
      }

      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every((token) => token !== undefined)).toBe(true);
      expect(readHostStartProgressToken(directory)).toBeUndefined();
    });

    it("leaves no progress record behind when the start is refused during migration", async () => {
      const directory = temporaryDirectory();
      const seeded = seedVerifiedJournal(directory);
      seeded
        .prepare(
          "INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)",
        )
        .run(999_999, "from_a_newer_build", "0", now);
      seeded.close();

      const result = await startupResult(directory);

      expect(Result.isFailure(result)).toBe(true);
      expect(readHostStartProgressToken(directory)).toBeUndefined();
    });

    it("skips the full scan on the start after a migrating start", async () => {
      const directory = temporaryDirectory();
      seedVerifiedJournal(directory).close();
      await startupDecodeCount(directory);
      const later: Migration = {
        version: 9998,
        name: "fixture_watermark_after_migration",
        sql: "CREATE TABLE fixture_watermark_after_migration (id INTEGER PRIMARY KEY) STRICT;",
      };
      const migrations = MIGRATIONS as Array<Migration>;
      migrations.push(later);
      try {
        expect(await startupDecodeCount(directory)).toBeGreaterThan(0);
        expect(watermarkRow(directory)).toMatchObject({ verified_through: 3 });
        expect(await startupDecodeCount(directory)).toBe(0);
      } finally {
        migrations.splice(migrations.indexOf(later), 1);
      }
    });

    it("finds a bad row appended after the watermark", async () => {
      const directory = temporaryDirectory();
      seedVerifiedJournal(directory).close();
      await startupDecodeCount(directory);
      const appended = openSqlite(join(directory, "octant.sqlite3"));
      insertFixtureEvent(appended, { index: 4, payloadJson: JSON.stringify({ value: 42 }) });
      appended.close();

      const result = await startupResult(directory);

      expect(Result.isFailure(result)).toBe(true);
      expect(watermarkRow(directory)).toBeUndefined();
    });

    it.each([
      [
        "a rewritten row",
        "UPDATE event_journal SET payload_json = '{\"value\":42}' WHERE global_sequence = 2",
      ],
      ["a deleted and replaced row", "DELETE FROM event_journal WHERE global_sequence = 3"],
    ] as const)("scans everything again after %s below the watermark", async (_name, statement) => {
      const directory = temporaryDirectory();
      seedVerifiedJournal(directory).close();
      await startupDecodeCount(directory);
      const edited = openSqlite(join(directory, "octant.sqlite3"));
      edited.exec("PRAGMA foreign_keys = OFF");
      edited.prepare(statement).run();
      if (statement.startsWith("DELETE")) {
        insertFixtureEvent(edited, { index: 3, payloadJson: JSON.stringify({ value: 42 }) });
      }
      edited.close();

      const result = await startupResult(directory);

      expect(Result.isFailure(result)).toBe(true);
    });

    it.each([
      ["a negative value", "-5"],
      ["a value above the journal head", "9999"],
    ] as const)("falls back to a full scan for %s in the watermark", async (_name, value) => {
      const directory = temporaryDirectory();
      seedVerifiedJournal(directory).close();
      await startupDecodeCount(directory);
      const corrupted = openSqlite(join(directory, "octant.sqlite3"));
      corrupted.exec("PRAGMA ignore_check_constraints = ON");
      corrupted
        .prepare(`UPDATE journal_verification_watermark SET verified_through = ${value}`)
        .run();
      corrupted.close();

      expect(await startupDecodeCount(directory)).toBeGreaterThan(0);
    });

    it("still scans every row when a diagnostics call asks for a fresh status", async () => {
      const directory = temporaryDirectory();
      seedVerifiedJournal(directory).close();
      await startupDecodeCount(directory);

      const decodes = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const persistence = yield* Persistence;
            const decode = vi.spyOn(EventRegistry.prototype, "decodePersisted");
            try {
              persistence.status({ fresh: true });
              return decode.mock.calls.length;
            } finally {
              decode.mockRestore();
            }
          }).pipe(
            Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
          ),
        ),
      );

      expect(decodes).toBe(3);
    });

    it("an integrity failure found on the worker still refuses as before", async () => {
      const directory = temporaryDirectory();
      const seeded = seedVerifiedJournal(directory);
      // An index whose entries no longer match its table: `integrity_check`
      // finds it, `quick_check` does not, and no startup read touches it.
      seeded.exec("CREATE TABLE damage_probe (label TEXT NOT NULL)");
      seeded.exec("CREATE INDEX damage_probe_label ON damage_probe(label)");
      const insert = seeded.prepare("INSERT INTO damage_probe (label) VALUES (?)");
      for (let index = 0; index < 20; index += 1)
        insert.run(`probe-${String(index).padStart(4, "0")}`);
      const { rootpage } = seeded
        .prepare("SELECT rootpage FROM sqlite_master WHERE name = 'damage_probe_label'")
        .get() as { readonly rootpage: number };
      const pageSize = Number(seeded.pragma("page_size", { simple: true }));
      seeded.close();
      // A first start records the watermark, so the next one trusts it and
      // runs no integrity check of its own.
      await startupDecodeCount(directory);
      const path = join(directory, "octant.sqlite3");
      const file = readFileSync(path);
      const page = file.subarray((rootpage - 1) * pageSize, rootpage * pageSize);
      const at = page.indexOf("probe-0007");
      expect(at).toBeGreaterThan(0);
      page.write("probe-9999", at);
      writeFileSync(path, file);

      const hostChecks: Array<string> = [];
      const outcome = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const persistence = yield* Persistence;
            expect(persistence.status().integrity).toBe("ok");
            expect(yield* Effect.promise(() => persistence.storeWorker.ready)).toBe(true);
            const inspected = yield* Effect.promise(() => persistence.inspectStatus());
            return { inspected, gate: persistence.status() };
          }).pipe(
            Effect.provide(
              makePersistenceLive({
                dataDirectory: directory,
                clock: () => now,
                buildIdentity: () => "build-a",
                openConnection: (opened) => {
                  const connection = openSqlite(opened);
                  return {
                    ...connection,
                    pragma: (source, options) => {
                      if (/integrity_check|quick_check/.test(source)) hostChecks.push(source);
                      return connection.pragma(source, options);
                    },
                  };
                },
              }),
            ),
          ),
        ),
      );

      expect(outcome.inspected.integrity).toBe("failed");
      // The readiness gates follow what the inspection found.
      expect(outcome.gate.integrity).toBe("failed");
      expect(hostChecks).toEqual([]);
    });
  });

  it.each([
    ["SQLITE_BUSY", "storage-busy"],
    ["SQLITE_CANTOPEN", "storage-unavailable"],
  ] as const)("reports %s startup failures without internal details", async (code, category) => {
    const directory = temporaryDirectory();
    const result = await Effect.runPromise(
      Effect.result(
        Effect.scoped(
          Effect.provide(
            Persistence,
            makePersistenceLive({
              dataDirectory: directory,
              openConnection: () => {
                throw Object.assign(new Error("private database detail"), { code });
              },
            }),
          ),
        ),
      ),
    );

    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) {
      expect(result.failure).toMatchObject({ category });
      expect(String(result.failure)).not.toContain("private database detail");
    }
  });

  it.each([
    ["SQLITE_CANTOPEN", "database file cannot be opened"],
    ["SQLITE_READONLY", "database is read-only"],
    ["EACCES", "not accessible by this user"],
    ["ENOSPC", "disk is full"],
  ] as const)("names the %s cause when storage is unavailable", async (code, phrase) => {
    const result = await Effect.runPromise(
      Effect.result(
        Effect.scoped(
          Effect.provide(
            Persistence,
            makePersistenceLive({
              dataDirectory: temporaryDirectory(),
              openConnection: () => {
                throw Object.assign(new Error("private database detail /secret/path"), { code });
              },
            }),
          ),
        ),
      ),
    );

    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) {
      expect(result.failure).toMatchObject({ category: "storage-unavailable" });
      expect(result.failure.message).toContain(phrase);
      expect(result.failure.message).not.toContain("secret");
    }
  });
});

function startupResult(directory: string, buildIdentity?: () => string | undefined) {
  return Effect.runPromise(
    Effect.result(
      Effect.scoped(
        Effect.provide(
          Persistence,
          makePersistenceLive({
            dataDirectory: directory,
            clock: () => now,
            ...(buildIdentity === undefined ? {} : { buildIdentity }),
          }),
        ),
      ),
    ),
  );
}

/** A store of the newest version whose journal says this checkout thread was purged. */
function storeWithPurgedCheckoutThread(directory: string, purged: string): SqliteConnection {
  const seeded = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(seeded, MIGRATIONS, () => now);
  const { events, projections } = createPhase1RuntimeRegistries();
  new Journal({ connection: seeded, registry: events, projections, clock: () => now }).append({
    aggregate: {
      aggregateType: THREAD_RETENTION_AGGREGATE,
      aggregateId: THREAD_RETENTION_AGGREGATE_ID,
    },
    expectedVersion: 0,
    events: [
      {
        eventId: randomUUID(),
        eventName: THREAD_RETENTION_EVENT_NAMES.threadPurged,
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: { kind: "system", actorId: "00000000-0000-4000-8000-000000000902" },
        occurredAt: now,
        payload: { kind: "thread-purged", mode: "code", threadId: purged, purgedAt: now },
      },
    ],
  });
  return seeded;
}

function trackClose(connection: SqliteConnection, onClose: () => void): SqliteConnection {
  return {
    ...connection,
    close: () => {
      connection.close();
      onClose();
    },
  };
}

function insertFixtureEvent(
  connection: SqliteConnection,
  overrides: {
    readonly eventVersion?: number;
    readonly payloadJson?: string;
    readonly index?: number;
  } = {},
): void {
  connection
    .prepare(`
      INSERT INTO event_journal (
        event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, correlation_id, causation_id,
        actor_kind, actor_id, occurred_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      `00000000-0000-4000-8000-0000000009${String(3 + (overrides.index ?? 1)).padStart(2, "0")}`,
      "fixture",
      `00000000-0000-4000-8000-0000000019${String(overrides.index ?? 1).padStart(2, "0")}`,
      1,
      "fixture.recorded",
      overrides.eventVersion ?? 1,
      "00000000-0000-4000-8000-000000000903",
      null,
      "system",
      "00000000-0000-4000-8000-000000000902",
      now,
      overrides.payloadJson ?? JSON.stringify({ value: "startup" }),
    );
}

function seedCurrentAggregateHeadAndCheckpoint(connection: SqliteConnection): void {
  connection
    .prepare(
      "INSERT INTO aggregate_heads (stream, aggregate_id, aggregate_version, last_sequence) VALUES (?, ?, ?, ?)",
    )
    .run("fixture", "00000000-0000-4000-8000-000000000901", 1, 1);
  connection
    .prepare(
      "INSERT INTO projection_checkpoints (projection_name, last_sequence, updated_at) VALUES (?, ?, ?)",
    )
    .run("aggregate-heads", 1, now);
}

function insertLegacyShellState(
  connection: SqliteConnection,
  payloadJson: string,
  settingsJson: string,
): void {
  connection
    .prepare(`
      INSERT INTO event_journal (
        event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, correlation_id, causation_id,
        actor_kind, actor_id, occurred_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      "00000000-0000-4000-8000-000000000914",
      "shell-settings",
      SHELL_SETTINGS_AGGREGATE_ID,
      1,
      "shell.settings-replaced",
      1,
      "00000000-0000-4000-8000-000000000913",
      null,
      "system",
      "00000000-0000-4000-8000-000000000912",
      now,
      payloadJson,
    );
  connection
    .prepare(
      "INSERT INTO aggregate_heads (stream, aggregate_id, aggregate_version, last_sequence) VALUES (?, ?, ?, ?)",
    )
    .run("shell-settings", SHELL_SETTINGS_AGGREGATE_ID, 1, 1);
  connection
    .prepare(
      "INSERT INTO shell_settings_projection (projection_key, schema_version, settings_json, aggregate_version) VALUES (?, ?, ?, ?)",
    )
    .run("shell-settings", 1, settingsJson, 1);
  const checkpoint = connection.prepare(
    "INSERT INTO projection_checkpoints (projection_name, last_sequence, updated_at) VALUES (?, ?, ?)",
  );
  for (const projectionName of ["aggregate-heads", "projects", "providers", "contexts", "shell"]) {
    checkpoint.run(projectionName, 1, now);
  }
}
