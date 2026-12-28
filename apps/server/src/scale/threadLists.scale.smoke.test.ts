import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { refreshPlannerStatistics } from "../persistence/plannerStatistics";
import { openSqlite } from "../persistence/sqlitePort";
import { scaleReads, withScaleHost } from "./scaleHarness.test-support";
import { createStatementCounter } from "./statementCounter.test-support";

// Host list reads are held to bytes, SQL statements and query plans on a
// seeded store of 6,000 threads (see scaleFixture.ts). Wall time is never
// asserted: it differs between runners, while all three of these are exact.
// The limits live in scripts/scale-budget.json; only the maintainer raises one.
// OCTANT_SCALE_BUDGET_RECORD=1 rewrites the file from a measured run, for the
// maintainer to review, and OCTANT_SCALE_BUDGET_REPORT=1 prints the statements
// each read repeats most.
//
// Budgets raised since the first recorded values (maintainer decision,
// 2026-12-14: raised to the measured cost of Work read positions and read-state
// sync), each set to exactly its measured value:
// - work-bootstrap bytes: 642,048 -> 714,779 (each folder thread's latest turn
//   position in the bootstrap's activity list).
// - work-bootstrap bytes: 714,779 -> 759,579, and statements 4,216 -> 4,217
//   (the person's read state on each runtime and activity row).
// - statements for the read-position lookup: code-bootstrap 11,234 -> 11,235,
//   code-navigation 9,829 -> 9,830, work-navigation 4,224 -> 4,225 and
//   chat-navigation 10 -> 11; each of these reads also records that lookup's plan.
// - thread-list, first recorded with read state on its rows: 1,445,309 bytes
//   and 41,272 statements.
// - thread-list bytes: 1,445,309 -> 1,501,309 (maintainer decision, 2026-12-21:
//   a checkout thread's last turn on its row, 40 bytes on each of the 1,400 rows
//   that carry one).
// - a folder thread's last turn on its row, the same 40 bytes on 1,400 rows
//   (maintainer decision, 2026-12-21): work-navigation bytes 642,048 ->
//   690,874, work-bootstrap bytes 759,579 -> 815,579 and thread-list bytes
//   1,501,309 -> 1,557,309.
const BUDGET_PATH = join(import.meta.dirname, "../../../../scripts/scale-budget.json");
const RECORD = process.env.OCTANT_SCALE_BUDGET_RECORD === "1";
const BYTE_HEADROOM = 1.1;

interface PlanRecord {
  readonly sql: string;
  readonly without: ReadonlyArray<string>;
  readonly with: ReadonlyArray<string>;
}
interface ReadBudget {
  readonly bytes: number;
  readonly statements: number;
  readonly plans: Readonly<Record<string, PlanRecord>>;
}
interface ScaleBudget {
  readonly reads: Readonly<Record<string, ReadBudget>>;
}

interface Measured {
  readonly bytes: number;
  readonly statements: number;
  readonly plans: Readonly<Record<string, PlanRecord>>;
}

const measurements = new Map<string, Measured>();
const listReads = [
  "chat-bootstrap",
  "code-bootstrap",
  "code-navigation",
  "work-bootstrap",
  "work-navigation",
  "thread-list",
];
const listedThreads = new Map<string, number>();
const directory = mkdtempSync(join(tmpdir(), "octant-scale-budget-"));

function normalized(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}
function planKey(sql: string): string {
  return createHash("sha256").update(normalized(sql)).digest("hex").slice(0, 12);
}

function explain(
  path: string,
  statements: ReadonlySet<string>,
): Record<string, ReadonlyArray<string>> {
  const connection = openSqlite(path);
  try {
    const plans: Record<string, ReadonlyArray<string>> = {};
    for (const sql of statements) {
      // Statements of the schema itself and pragmas have no plan worth keeping.
      if (!/^\s*(SELECT|WITH)/i.test(sql)) continue;
      // The paired device's own session checks run before every read. They are
      // the transport's, not a list's, and their plan flips with a one-row table.
      if (/\bremote_[a-z_]+/.test(sql)) continue;
      // The plan depends on the statement, not the values, so every parameter is NULL.
      const parameters = Array.from({ length: (sql.match(/\?/g) ?? []).length }, () => null);
      plans[planKey(sql)] = (
        connection.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...parameters) as ReadonlyArray<{
          readonly detail: string;
        }>
      ).map((row) => row.detail);
    }
    return plans;
  } finally {
    connection.close();
  }
}

const counter = createStatementCounter();

async function run(): Promise<void> {
  await withScaleHost({
    directory,
    counter,
    body: async ({ persistence, summary, databasePath, get, withClockHeld }) => {
      const reads = scaleReads(summary);
      // Plans without planner statistics first, then as a long-lived host holds them.
      const sqlByRead = new Map<string, ReadonlySet<string>>();
      const sized = new Map<string, { bytes: number; statements: number }>();
      for (const read of reads) {
        const { result, statements, sql, runs } = await withClockHeld(async () => {
          // The first read warms caches the host keeps between refreshes.
          await (await get(read.path)).arrayBuffer();
          return counter.measure(async () => {
            const response = await get(read.path);
            if (response.status !== 200) {
              throw new Error(`${read.name} answered ${response.status}`);
            }
            return response.text();
          });
        });
        const bytes = Buffer.byteLength(result);
        if (listReads.includes(read.name)) {
          const body = JSON.parse(result);
          listedThreads.set(
            read.name,
            read.name === "thread-list" ? body.rows.length : body.threads.length,
          );
        }
        if (process.env.OCTANT_SCALE_BUDGET_REPORT === "1") {
          const top = [...runs].sort((a, b) => b[1] - a[1]).slice(0, 4);
          console.log(
            read.name,
            statements,
            { bytes, listed: listedThreads.get(read.name) },
            top.map(([text, count]) => `${count}x ${normalized(text).slice(0, 110)}`),
          );
        }
        sized.set(read.name, { bytes, statements });
        sqlByRead.set(read.name, sql);
      }
      persistence.connection.exec("DELETE FROM sqlite_stat1");
      const without = new Map(
        [...sqlByRead].map(([name, sql]) => [name, explain(databasePath, sql)] as const),
      );
      refreshPlannerStatistics(persistence.connection, { initial: true });
      for (const read of reads) {
        const sql = sqlByRead.get(read.name) ?? new Set<string>();
        const withStatistics = explain(databasePath, sql);
        const plans: Record<string, PlanRecord> = {};
        for (const [key, plan] of Object.entries(without.get(read.name) ?? {})) {
          const text = [...sql].find((candidate) => planKey(candidate) === key) ?? "";
          plans[key] = {
            sql: normalized(text).slice(0, 96),
            without: plan,
            with: withStatistics[key] ?? [],
          };
        }
        const size = sized.get(read.name);
        if (size === undefined) throw new Error(`Missing measurement for ${read.name}`);
        measurements.set(read.name, { ...size, plans });
      }
    },
  });
}

// Keep the measurement keys stable across upgrades so reports stay comparable.
const LABELS: Readonly<Record<string, string>> = {
  "code-bootstrap": "A checkout bootstrap read",
  "code-navigation": "A checkout navigation read",
  "work-navigation": "A folder navigation read",
  "chat-navigation": "Navigation for threads without a folder",
  "code-archived-page": "The first archived page for threads with checkouts",
  "work-archived-page": "The first archived page for threads with folders",
  "thread.checkout": "The phone's read of one thread with a checkout",
  "code-conversation-window": "The phone's recent turns in a long thread with a checkout",
  "code-operation-events": "The phone's frames for an active checkout operation",
  "thread.folder": "The phone's read of one thread with a folder",
  "work-turns-window": "The phone's recent turns in a thread with a folder",
  "chat-bootstrap": "The phone's inbox for threads without a folder",
  "work-bootstrap": "The phone's inbox for threads with a folder",
  "thread-list": "The phone's one-read list of a computer's current threads",
  "thread.text": "The phone's read of one thread without a folder",
  "chat-window": "The phone's recent turns in a thread without a folder",
};

function recordBudget(): void {
  const reads: Record<string, ReadBudget> = {};
  for (const name of [...measurements.keys()].sort()) {
    const measured = measurements.get(name);
    if (measured === undefined) continue;
    reads[name] = {
      bytes: Math.ceil((measured.bytes * BYTE_HEADROOM) / 1024) * 1024,
      statements: measured.statements,
      plans: Object.fromEntries(
        Object.entries(measured.plans).sort(([a], [b]) => a.localeCompare(b)),
      ),
    };
  }
  writeFileSync(BUDGET_PATH, `${JSON.stringify({ reads }, null, 2)}\n`);
}

function recordedBudget(name: string): ReadBudget {
  const budget = (JSON.parse(readFileSync(BUDGET_PATH, "utf8")) as ScaleBudget).reads[name];
  if (budget === undefined) {
    throw new Error(
      `scripts/scale-budget.json has no budget for ${name}. A maintainer records one with OCTANT_SCALE_BUDGET_RECORD=1.`,
    );
  }
  return budget;
}

function measuredRead(name: string): Measured {
  const measured = measurements.get(name);
  if (measured === undefined) throw new Error(`${name} was not measured`);
  return measured;
}

describe("host reads over the seeded 6,000-thread store", () => {
  beforeAll(async () => {
    await run();
    if (RECORD) recordBudget();
  }, 900_000);
  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  const names = Object.keys(LABELS);

  it.each(names)("%s stays within its recorded payload byte budget", (name) => {
    expect(measuredRead(name).bytes).toBeLessThanOrEqual(recordedBudget(name).bytes);
  });

  it.each(names)("%s executes no more SQL statements than recorded", (name) => {
    expect(measuredRead(name).statements).toBeLessThanOrEqual(recordedBudget(name).statements);
  });

  // A statement run once per listed thread grows the read with the list: at
  // 6,000 threads the Code lists ran 11,234 and 9,829 statements, 8,400 of them
  // Project, journal-head and cross-mode lookups repeated for each thread.
  // Chat bootstrap now reads 1,400 visible rows and their heads in 10 statements.
  it.each(listReads)("%s runs fewer statements than it lists threads", (name) => {
    const count = listedThreads.get(name) ?? 0;
    expect(count).toBeGreaterThan(1_000);
    expect(measuredRead(name).statements).toBeLessThan(count);
  });

  it.each(names)(
    "%s runs only statements whose query plans are recorded, with and without planner statistics",
    (name) => {
      const recorded = recordedBudget(name).plans;
      const measured = measuredRead(name).plans;
      for (const [key, plan] of Object.entries(measured)) {
        expect(
          recorded[key],
          `${name} runs a statement with no recorded plan: ${plan.sql}`,
        ).toBeDefined();
        expect(plan.without, `${name} without statistics: ${plan.sql}`).toEqual(
          recorded[key]?.without,
        );
        expect(plan.with, `${name} with statistics: ${plan.sql}`).toEqual(recorded[key]?.with);
      }
    },
  );
});
