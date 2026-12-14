import { describe, expect, it } from "vitest";
import {
  ActorId,
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventId,
  UtcTimestamp,
} from "@octant/contracts/events";
import {
  THREAD_READ_POSITION_AGGREGATE_TYPE,
  THREAD_READ_POSITION_EVENT_NAMES,
} from "@octant/contracts/thread-read-positions";
import { Schema } from "effect";
import { Journal } from "./journal";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { catchUpProjection, rebuildProjection } from "./projection";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { openSqlite } from "./sqlitePort";
import { readThreadReadPositions } from "./threadReadPositionProjection";

const NOW = Schema.decodeUnknownSync(UtcTimestamp)("2026-12-12T12:00:00.000Z");
const ACTOR = Schema.decodeUnknownSync(ActorId)("00000000-0000-4000-8000-000000000002");
const THREAD_A = "11111111-1111-4111-8111-111111111111";
const THREAD_B = "22222222-2222-4222-8222-222222222222";

describe("thread read position projection", () => {
  it("restores every read position and mark when projections are rebuilt from the journal", () => {
    const connection = openSqlite(":memory:");
    try {
      applyMigrations(connection, MIGRATIONS, () => NOW);
      const { events, projections } = createPhase1RuntimeRegistries();
      const journal = new Journal({ connection, registry: events, projections, clock: () => NOW });
      let counter = 0;
      const id = (): string => {
        counter += 1;
        return `aaaaaaaa-aaaa-4aaa-8aaa-${String(counter).padStart(12, "0")}`;
      };
      const append = (
        threadId: string,
        version: number,
        eventName: string,
        payload: Record<string, unknown>,
      ): void => {
        journal.append({
          aggregate: {
            aggregateType: THREAD_READ_POSITION_AGGREGATE_TYPE,
            aggregateId: Schema.decodeUnknownSync(AggregateId)(threadId),
          },
          expectedVersion: Schema.decodeUnknownSync(AggregateVersion)(version),
          events: [
            {
              eventId: Schema.decodeUnknownSync(EventId)(id()),
              eventName,
              eventVersion: 1,
              correlationId: Schema.decodeUnknownSync(CorrelationId)(id()),
              occurredAt: NOW,
              actor: { kind: "local-user", actorId: ACTOR },
              payload,
            },
          ],
        });
      };
      append(THREAD_A, 0, THREAD_READ_POSITION_EVENT_NAMES.readThrough, {
        mode: "code",
        threadId: THREAD_A,
        sequence: 40,
      });
      append(THREAD_A, 1, THREAD_READ_POSITION_EVENT_NAMES.readThrough, {
        mode: "code",
        threadId: THREAD_A,
        sequence: 10,
      });
      append(THREAD_B, 0, THREAD_READ_POSITION_EVENT_NAMES.readThrough, {
        mode: "chat",
        threadId: THREAD_B,
        sequence: 7,
      });
      append(THREAD_B, 1, THREAD_READ_POSITION_EVENT_NAMES.markedUnread, {
        mode: "chat",
        threadId: THREAD_B,
      });

      const projection = projections.get("thread-read-positions");
      expect(projection).toBeDefined();
      if (projection === undefined) return;
      catchUpProjection({ connection, journal, projection, clock: () => NOW });
      catchUpProjection({ connection, journal, projection, clock: () => NOW });

      const code = readThreadReadPositions(connection, "code");
      expect(code.get(THREAD_A)).toEqual({ readThrough: 40, markedUnread: false });
      const chat = readThreadReadPositions(connection, "chat");
      expect(chat.get(THREAD_B)).toEqual({ readThrough: 7, markedUnread: true });
      expect(chat.has(THREAD_A)).toBe(false);

      rebuildProjection({ connection, journal, projection, clock: () => NOW });
      expect(readThreadReadPositions(connection, "code")).toEqual(code);
      expect(readThreadReadPositions(connection, "chat")).toEqual(chat);
    } finally {
      connection.close();
    }
  });
});
