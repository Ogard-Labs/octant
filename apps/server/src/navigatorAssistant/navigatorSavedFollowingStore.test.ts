import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  LOCAL_HOST_ID,
  NAVIGATOR_ASSISTANT_EVENT_NAMES,
  decodeProjectId,
  decodeThreadId,
  type NavigatorSavedTarget,
} from "@octant/contracts";
import { navigatorSavedSelectionId } from "@octant/domain";
import { afterEach, describe, expect, it } from "vitest";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import {
  JournalNavigatorSavedFollowingStore,
  NAVIGATOR_SAVED_FOLLOWING_AGGREGATE_TYPE,
} from "./navigatorSavedFollowingStore";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function openStoreFile(databasePath: string) {
  const connection = openSqlite(databasePath);
  applyMigrations(connection, MIGRATIONS, () => T1);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => T1,
  });
  return { connection, journal };
}

const PROJECT_A = decodeProjectId("aa000000-0000-4000-8000-000000000001");
const PROJECT_B = decodeProjectId("aa000000-0000-4000-8000-000000000002");
const THREAD_A = decodeThreadId("bb000000-0000-4000-8000-000000000001");
const THREAD_B = decodeThreadId("bb000000-0000-4000-8000-000000000002");
const T1 = "2026-12-29T10:00:00.000Z";
const T2 = "2026-12-29T10:01:00.000Z";
const T3 = "2026-12-29T10:02:00.000Z";

describe("JournalNavigatorSavedFollowingStore", () => {
  it("persists ID-only selections across a full host restart and replays idempotently", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-nav-saved-following-"));
    directories.push(directory);
    const databasePath = join(directory, "octant.sqlite");

    const targetA: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_A,
      threadId: THREAD_A,
    };
    const targetB: NavigatorSavedTarget = {
      kind: "project-conversation",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_B,
    };

    const firstStart = openStoreFile(databasePath);
    try {
      const store = new JournalNavigatorSavedFollowingStore({ journal: firstStart.journal });
      const savedA = store.save({ target: targetA, savedAt: T1 });
      // Saving the same selection again is idempotent and appends no duplicate event.
      expect(store.save({ target: targetA, savedAt: T2 })).toEqual(savedA);
      store.save({ target: targetB, savedAt: T2 });
      expect(store.list()).toHaveLength(2);

      const events = firstStart.journal.replayAggregateType({
        aggregateType: NAVIGATOR_SAVED_FOLLOWING_AGGREGATE_TYPE,
        afterSequence: 0,
        limit: 20,
      });
      expect(events).toHaveLength(2);
      expect(events.map((e) => e.eventName)).toEqual([
        NAVIGATOR_ASSISTANT_EVENT_NAMES.selectionSaved,
        NAVIGATOR_ASSISTANT_EVENT_NAMES.selectionSaved,
      ]);
      // Journal payloads carry only opaque IDs and timestamps — never titles or summaries.
      for (const event of events) {
        const payload = event.payload as Record<string, unknown>;
        expect(payload).not.toHaveProperty("title");
        expect(payload).not.toHaveProperty("projectName");
        expect(payload).not.toHaveProperty("summary");
      }
    } finally {
      firstStart.connection.close();
    }

    // Reopen the SQLite file as a brand-new host start.
    const secondStart = openStoreFile(databasePath);
    try {
      const restored = new JournalNavigatorSavedFollowingStore({ journal: secondStart.journal });
      expect(restored.list().map((item) => item.target)).toEqual([targetA, targetB]);
      expect(restored.has(navigatorSavedSelectionId(targetA))).toBe(true);
      expect(restored.has(navigatorSavedSelectionId(targetB))).toBe(true);

      // Remove one selection and clear after a third start.
      expect(
        restored.remove({ selectionId: navigatorSavedSelectionId(targetA), removedAt: T3 }),
      ).toBe(true);
      expect(
        restored.remove({ selectionId: navigatorSavedSelectionId(targetA), removedAt: T3 }),
      ).toBe(false);
    } finally {
      secondStart.connection.close();
    }

    const thirdStart = openStoreFile(databasePath);
    try {
      const restored = new JournalNavigatorSavedFollowingStore({ journal: thirdStart.journal });
      expect(restored.list().map((item) => item.target)).toEqual([targetB]);
      expect(restored.clear({ clearedAt: "2026-12-29T10:03:00.000Z" })).toBe(true);
      expect(restored.list()).toEqual([]);
    } finally {
      thirdStart.connection.close();
    }
  });

  it("retries cleanly on concurrent writes from two store instances sharing one journal", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-nav-saved-conflict-"));
    directories.push(directory);
    const databasePath = join(directory, "octant.sqlite");

    const host = openStoreFile(databasePath);
    try {
      const storeOne = new JournalNavigatorSavedFollowingStore({ journal: host.journal });
      const storeTwo = new JournalNavigatorSavedFollowingStore({ journal: host.journal });

      storeOne.save({
        target: {
          kind: "thread",
          hostId: LOCAL_HOST_ID,
          mode: "code",
          projectId: PROJECT_A,
          threadId: THREAD_A,
        },
        savedAt: T1,
      });
      // storeTwo still held version 0, hits ConcurrencyConflict, rebuilds, and saves cleanly.
      storeTwo.save({
        target: {
          kind: "thread",
          hostId: LOCAL_HOST_ID,
          mode: "code",
          projectId: PROJECT_B,
          threadId: THREAD_B,
        },
        savedAt: T2,
      });

      const fresh = new JournalNavigatorSavedFollowingStore({ journal: host.journal });
      expect(fresh.list()).toHaveLength(2);
    } finally {
      host.connection.close();
    }
  });
});
