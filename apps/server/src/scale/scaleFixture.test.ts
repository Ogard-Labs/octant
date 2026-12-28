import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, expect, it } from "vitest";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import { seedScaleStore, type ScaleFixtureOptions } from "./scaleFixture";

const small: ScaleFixtureOptions = {
  threadsPerMode: 40,
  sampledPerMode: 4,
  projectsPerType: 2,
  liveRunsPerMode: 2,
};
const directories: Array<string> = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function seededDigest() {
  const directory = mkdtempSync(join(tmpdir(), "octant-scale-fixture-"));
  directories.push(directory);
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const persistence = yield* Persistence;
        const summary = seedScaleStore(persistence, small);
        const rows = persistence.connection
          .prepare(
            "SELECT event_id, stream, aggregate_id, event_name, occurred_at, payload_json FROM event_journal ORDER BY global_sequence",
          )
          .all();
        // The one thing a run chooses is where its data folder is, and Projects bind to it.
        const digest = createHash("sha256")
          .update(JSON.stringify(rows).replaceAll(persistence.dataDirectory, "<data>"))
          .digest("hex");
        const threads = persistence.connection
          .prepare(
            "SELECT count(*) AS count FROM thread_projection WHERE stream = 'thread.checkout'",
          )
          .get() as { readonly count: number };
        return { summary, digest, checkoutThreads: threads.count };
      }),
    ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
  );
}

it("seeds the same journal head and the same rows on every run", async () => {
  const first = await seededDigest();
  const second = await seededDigest();

  expect(first.summary.journalHead).toBeGreaterThan(small.threadsPerMode * 3);
  expect(second.summary).toEqual(first.summary);
  expect(second.digest).toBe(first.digest);
  expect(first.checkoutThreads).toBe(small.threadsPerMode);
  expect(first.summary.liveRuns).toBe(small.liveRunsPerMode * 2);
});
