import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeCheckoutSettingsUpdated } from "@octant/contracts";
import { Effect, Result } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { CHECKOUT_SETTINGS_AGGREGATE_ID } from "./checkoutThreadProjection";
import { makePersistenceLive, Persistence, type PersistenceService } from "./persistenceService";
import { openSqlite } from "./sqlitePort";

const settingsAggregate = {
  aggregateType: "checkout-settings",
  aggregateId: String(CHECKOUT_SETTINGS_AGGREGATE_ID),
};
const whileOnByDefault = "2026-11-20T09:00:00.000Z";
const sinceOffByDefault = "2026-12-10T09:00:00.000Z";
const startedAt = "2026-12-23T09:00:00.000Z";

const directories: Array<string> = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-git-requirement-"));
  directories.push(directory);
  return directory;
}

/** One host start: opens the store, runs `use` on it and closes it again. */
function start<A>(directory: string, use: (store: PersistenceService) => A) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.map(Persistence, use).pipe(
        Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => startedAt })),
        Effect.result,
      ),
    ),
  );
}

async function started<A>(directory: string, use: (store: PersistenceService) => A): Promise<A> {
  const result = await start(directory, use);
  if (Result.isFailure(result)) throw result.failure;
  return result.success;
}

function save(store: PersistenceService, occurredAt: string, requireGitRepository: boolean): void {
  const version = store.readCheckoutSettings()?.aggregateVersion ?? 0;
  store.journal.append({
    aggregate: settingsAggregate,
    expectedVersion: version,
    events: [
      {
        eventId: randomUUID(),
        eventName: "checkout.settings-updated@1",
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        occurredAt,
        payload: {
          kind: "settings-updated",
          settings: {
            defaultExecutionPolicy: "auto-accept-edits",
            defaultPermissionPersistence: "current-session",
            requireGitRepository,
            defaultDiffLayout: "side-by-side",
            restartContinuation: false,
            version: version + 1,
            updatedAt: occurredAt,
          },
        },
      },
    ],
  });
}

const history = (store: PersistenceService) =>
  store.journal
    .replayAggregate({ ...settingsAggregate, afterVersion: 0, limit: 100 })
    .map(({ actor, payload }) => ({
      by: actor.kind,
      required: decodeCheckoutSettingsUpdated(payload).settings.requireGitRepository,
    }));

describe("a Git requirement stored while it was on by default", () => {
  it("is turned off once at start, as an event that keeps every other setting", async () => {
    const directory = temporaryDirectory();
    const saved = await started(directory, (store) => {
      save(store, whileOnByDefault, true);
      // A later save of something else carried the same value along.
      save(store, sinceOffByDefault, true);
      return store.readCheckoutSettings()?.settings;
    });

    const corrected = await started(directory, (store) => {
      expect(store.status().state).toBe("current");
      expect(store.status().journalHead).toBe(store.journal.headSequence());
      expect(history(store)).toEqual([
        { by: "local-user", required: true },
        { by: "local-user", required: true },
        { by: "system", required: false },
      ]);
      return store.readCheckoutSettings()?.settings;
    });
    expect(corrected).toEqual({
      ...saved,
      requireGitRepository: false,
      version: 3,
      updatedAt: startedAt,
    });

    await started(directory, (store) => {
      expect(history(store)).toHaveLength(3);
      expect(store.readCheckoutSettings()?.settings).toEqual(corrected);
    });
  });

  it("stays on when the person turns it on again after the correction", async () => {
    const directory = temporaryDirectory();
    await started(directory, (store) => save(store, whileOnByDefault, true));
    await started(directory, (store) => save(store, startedAt, true));

    await started(directory, (store) => {
      expect(history(store)).toHaveLength(3);
      expect(store.readCheckoutSettings()?.settings.requireGitRepository).toBe(true);
    });
  });

  it.each([
    [
      "turned off and on again while it was on by default",
      [
        [whileOnByDefault, true],
        [whileOnByDefault, false],
        [whileOnByDefault, true],
      ],
    ],
    ["first turned on after it stopped being the default", [[sinceOffByDefault, true]]],
  ] as const)("is kept when it was %s", async (_name, saves) => {
    const directory = temporaryDirectory();
    await started(directory, (store) => {
      for (const [at, required] of saves) save(store, at, required);
    });

    await started(directory, (store) => {
      expect(history(store)).toHaveLength(saves.length);
      expect(store.readCheckoutSettings()?.settings.requireGitRepository).toBe(true);
    });
  });

  it("is turned off when the first save predates the setting itself", async () => {
    const directory = temporaryDirectory();
    await started(directory, (store) => {
      save(store, "2026-09-01T09:00:00.000Z", true);
      save(store, whileOnByDefault, true);
    });
    const stored = openSqlite(join(directory, "octant.sqlite3"));
    stored
      .prepare(
        `UPDATE event_journal
         SET payload_json = json_remove(payload_json, '$.settings.requireGitRepository')
         WHERE stream = 'checkout-settings' AND aggregate_version = 1`,
      )
      .run();
    stored.close();

    await started(directory, (store) => {
      expect(store.readCheckoutSettings()?.settings.requireGitRepository).toBe(false);
    });
  });

  it("is left alone in a store the start refuses", async () => {
    const directory = temporaryDirectory();
    await started(directory, (store) => save(store, whileOnByDefault, true));
    const path = join(directory, "octant.sqlite3");
    const damaged = openSqlite(path);
    // A version gap inside one aggregate is damage to the journal itself.
    damaged.prepare("UPDATE event_journal SET aggregate_version = 2").run();
    const before = damaged.prepare("SELECT * FROM event_journal").all();
    damaged.close();

    expect(Result.isFailure(await start(directory, () => undefined))).toBe(true);

    const inspected = openSqlite(path);
    expect(inspected.prepare("SELECT * FROM event_journal").all()).toEqual(before);
    inspected.close();
  });
});
