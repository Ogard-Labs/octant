import { decodeAutomationTrigger, decodeUtcTimestamp } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  automationTotalsLine,
  compactSpan,
  nextRunCell,
  runStripCells,
  runStripSummary,
} from "./automationTable";

const NOW = "2026-11-17T12:00:00.000Z";
const at = (hoursAgo: number) =>
  decodeUtcTimestamp(new Date(Date.parse(NOW) - hoursAgo * 3_600_000).toISOString());
const weekly = decodeAutomationTrigger({
  kind: "weekly-local",
  weekdays: [1],
  localTime: "09:00",
  timeZone: "UTC",
});

describe("the run strip", () => {
  it("draws only the runs there were, newest last, at most seven", () => {
    // Seven outlined empty cells on a routine that never ran read as a
    // loading skeleton on every row.
    const cells = runStripCells([
      { lifecycle: "failed", at: at(48) },
      { lifecycle: "completed", at: at(24) },
    ]);
    expect(cells.map((cell) => cell.tone)).toEqual(["negative", "positive"]);
    expect(runStripCells(undefined)).toEqual([]);
    expect(
      runStripCells(
        Array.from({ length: 9 }, (_, index) => ({ lifecycle: "completed", at: at(index) })),
      ),
    ).toHaveLength(7);
  });

  it("says what the cells show in words", () => {
    expect(runStripSummary(undefined)).toBe("Run history unavailable");
    expect(runStripSummary([])).toBe("No runs yet");
    expect(
      runStripSummary([
        { lifecycle: "completed", at: at(3) },
        { lifecycle: "interrupted", at: at(2) },
        { lifecycle: "completed", at: at(1) },
      ]),
    ).toBe("Last 3 runs: 2 finished, 1 interrupted");
  });
});

describe("the next run cell", () => {
  it("names the day and time of a scheduled run and how far off it is", () => {
    const cell = nextRunCell(
      {
        lifecycle: "enabled",
        trigger: weekly,
        nextDueAt: decodeUtcTimestamp("2026-11-18T09:55:00.000Z"),
      },
      NOW,
      { timeZone: "UTC" },
    );
    expect(cell.state).toBe("Enabled");
    expect(cell.time).toBe("Wed 09:55");
    expect(cell.secondary).toBe("in 21h 55m");
  });

  it("identifies a paused schedule separately from an enabled one with no due date", () => {
    const cell = nextRunCell(
      {
        lifecycle: "paused",
        trigger: weekly,
        nextDueAt: null,
        recentRuns: [{ lifecycle: "completed", at: at(50 * 24) }],
      },
      NOW,
    );
    expect(cell).toMatchObject({
      state: "Paused",
      secondary: "last 50d ago",
      tone: "paused",
      mark: { tone: "neutral", glyph: "pause" },
    });
    const unscheduled = nextRunCell(
      { lifecycle: "enabled", trigger: weekly, nextDueAt: null },
      NOW,
    );
    expect(unscheduled.state).toBe("Not scheduled");
    expect(unscheduled.time).toBeUndefined();
  });
});

describe("a finished one-time routine", () => {
  it("says Done and when it last ran", () => {
    const cell = nextRunCell(
      {
        lifecycle: "enabled",
        trigger: { kind: "once", scheduledAt: at(72) } as never,
        nextDueAt: null,
        recentRuns: [{ lifecycle: "completed", at: at(72) }],
      },
      NOW,
    );
    expect(cell).toEqual({ state: "Done", secondary: "last 3d ago", tone: "quiet" });
  });
});

describe("the totals line", () => {
  it("reads enabled, runs and the share that succeeded", () => {
    expect(
      automationTotalsLine({
        automations: 100,
        enabled: 25,
        windowDays: 30,
        runs: 299,
        succeeded: 149,
      }),
    ).toBe("25 of 100 enabled · 299 runs in 30 days · 49.8% succeeded");
  });

  it("leaves out the share when nothing ran", () => {
    expect(
      automationTotalsLine({ automations: 2, enabled: 1, windowDays: 30, runs: 0, succeeded: 0 }),
    ).toBe("1 of 2 enabled · 0 runs in 30 days");
  });

  it("writes short spans the way a table cell has room for", () => {
    expect(compactSpan(30_000)).toBe("now");
    expect(compactSpan(12 * 60_000)).toBe("12m");
    expect(compactSpan((2 * 24 + 8) * 3_600_000)).toBe("2d 8h");
  });
});
