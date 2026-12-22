import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { decodeUtcTimestamp } from "@octant/contracts";
import { DecisionResolved, PendingQuestionDeferral } from "@octant/contracts/pending-requests";
import { pendingQuestionDeferrals } from "./pendingQuestionDeferrals";
import { Journal } from "./persistence/journal";
import { EventRegistry } from "./persistence/eventRegistry";
import { ProjectionRegistry } from "./persistence/projection";
import { AggregateHeadsProjection } from "./persistence/aggregateHeadsProjection";
import { openSqlite } from "./persistence/sqlitePort";
import { applyMigrations, MIGRATIONS } from "./persistence/migrations";

it("replays wake times and resolved decisions by key without storing any question or answer text", () => {
  const folder = mkdtempSync(join(tmpdir(), "octant-question-deferral-"));
  const connection = openSqlite(join(folder, "journal.sqlite"));
  try {
    applyMigrations(connection, MIGRATIONS, () => new Date().toISOString());
    const journal = new Journal({
      connection,
      registry: new EventRegistry()
        .register("pending-question.deferred@1", 1, PendingQuestionDeferral)
        .register("decision.resolved@1", 1, DecisionResolved),
      projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
      clock: () => new Date().toISOString(),
    });
    const key = "a".repeat(64);
    const until = decodeUtcTimestamp(new Date(Date.now() + 3600000).toISOString());
    pendingQuestionDeferrals(journal, connection).record({ key, until });
    const restarted = pendingQuestionDeferrals(journal, connection);
    expect(restarted.read(key)).toBe(until);
    restarted.record({ key, until: null });
    expect(pendingQuestionDeferrals(journal, connection).read(key)).toBeUndefined();
    const other = "b".repeat(64);
    restarted.record({ key: other, until });
    restarted.resolve({ key: other, outcome: "dismissed" });
    const replayed = pendingQuestionDeferrals(journal, connection);
    expect(replayed.read(other)).toBeUndefined();
    expect(replayed.resolved(key)).toBe(false);
    expect(replayed.resolved(other)).toBe(true);
    expect(
      journal
        .replayAggregateType({
          aggregateType: "pending-question-deferral",
          afterSequence: 0,
          limit: 10,
        })
        .map((event) => event.payload),
    ).toEqual([
      { key, until },
      { key, until: null },
      { key: other, until },
      { key: other, outcome: "dismissed" },
    ]);
  } finally {
    connection.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
