import { describe, expect, it } from "vitest";
import {
  ActorId,
  AggregateVersion,
  CorrelationId,
  EventId,
  UtcTimestamp,
} from "@octant/contracts/events";
import {
  DEFAULT_THREAD_FOLDER_COLOUR,
  DEFAULT_THREAD_FOLDER_ICON,
  decodeThreadFolderId,
} from "@octant/contracts/thread-folders";
import { Schema } from "effect";
import { Journal } from "./journal";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { catchUpProjection, rebuildProjection } from "./projection";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { openSqlite } from "./sqlitePort";
import {
  readThreadFolderState,
  THREAD_FOLDER_AGGREGATE_TYPE,
  THREAD_FOLDER_STATE_REPLACED_EVENT,
  threadFolderAggregateId,
} from "./threadFolderProjection";

const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

const NOW = decodeTimestamp("2026-12-12T12:00:00.000Z");
const LATER = decodeTimestamp("2026-12-12T12:05:00.000Z");
const ACTOR_ID = decodeActorId("00000000-0000-4000-8000-000000000002");
const FOLDER_A = decodeThreadFolderId("11111111-1111-4111-8111-111111111111");
const FOLDER_B = decodeThreadFolderId("22222222-2222-4222-8222-222222222222");

describe("thread folder projection", () => {
  it("projects per-mode folder state idempotently and rebuilds cleanly from the journal", () => {
    const connection = openSqlite(":memory:");
    try {
      applyMigrations(connection, MIGRATIONS, () => NOW);
      const { events, projections } = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: events,
        projections,
        clock: () => NOW,
      });

      const initialCode = readThreadFolderState(connection, "code");
      expect(initialCode.folders).toEqual([]);
      expect(initialCode.version).toBe(0);

      journal.append({
        aggregate: {
          aggregateType: THREAD_FOLDER_AGGREGATE_TYPE,
          aggregateId: threadFolderAggregateId("code"),
        },
        expectedVersion: decodeAggregateVersion(0),
        events: [
          {
            eventId: decodeEventId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
            eventName: THREAD_FOLDER_STATE_REPLACED_EVENT,
            eventVersion: 1,
            correlationId: decodeCorrelationId("cccccccc-cccc-4ccc-8ccc-cccccccccccc"),
            occurredAt: NOW,
            actor: { kind: "local-user", actorId: ACTOR_ID },
            payload: {
              mode: "code",
              folders: [
                {
                  id: FOLDER_A,
                  mode: "code",
                  name: "Release",
                  icon: DEFAULT_THREAD_FOLDER_ICON,
                  colour: DEFAULT_THREAD_FOLDER_COLOUR,
                  pinned: true,
                  order: 0,
                  createdAt: NOW,
                  updatedAt: NOW,
                },
              ],
              memberships: [
                {
                  threadId: "thread-code-1",
                  folderId: FOLDER_A,
                  assignedBy: "manual",
                  assignedAt: NOW,
                },
              ],
            },
          },
        ],
      });

      journal.append({
        aggregate: {
          aggregateType: THREAD_FOLDER_AGGREGATE_TYPE,
          aggregateId: threadFolderAggregateId("work"),
        },
        expectedVersion: decodeAggregateVersion(0),
        events: [
          {
            eventId: decodeEventId("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
            eventName: THREAD_FOLDER_STATE_REPLACED_EVENT,
            eventVersion: 1,
            correlationId: decodeCorrelationId("dddddddd-dddd-4ddd-8ddd-dddddddddddd"),
            occurredAt: LATER,
            actor: { kind: "local-user", actorId: ACTOR_ID },
            payload: {
              mode: "work",
              folders: [
                {
                  id: FOLDER_B,
                  mode: "work",
                  name: "Ops",
                  icon: { kind: "emoji", emoji: "🛠️" },
                  colour: "orange",
                  pinned: false,
                  order: 0,
                  createdAt: LATER,
                  updatedAt: LATER,
                },
              ],
              memberships: [],
            },
          },
        ],
      });

      const projection = projections.get("thread-folders");
      expect(projection).toBeDefined();
      if (projection === undefined) return;

      catchUpProjection({ connection, journal, projection, clock: () => NOW });
      // Catching up twice is idempotent.
      catchUpProjection({ connection, journal, projection, clock: () => NOW });

      const codeState = readThreadFolderState(connection, "code");
      const workState = readThreadFolderState(connection, "work");
      expect(codeState.version).toBe(1);
      expect(codeState.folders).toHaveLength(1);
      expect(codeState.memberships).toHaveLength(1);
      expect(workState.version).toBe(1);
      expect(workState.folders[0]?.name).toBe("Ops");

      // Rebuilding from scratch reproduces the exact projected state.
      rebuildProjection({ connection, journal, projection, clock: () => NOW });
      expect(readThreadFolderState(connection, "code")).toEqual(codeState);
      expect(readThreadFolderState(connection, "work")).toEqual(workState);
    } finally {
      connection.close();
    }
  });
});
