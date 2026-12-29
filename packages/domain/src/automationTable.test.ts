import {
  decodeAutomationTrigger,
  decodeUtcTimestamp,
  type AutomationFileSourceSummary,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  automationTotalsLine,
  compactSpan,
  nextRunCell,
  routineListStatus,
  routineStateCell,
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
    expect(cell).toEqual({ time: "Wed 9:55", due: "in 21h 55m" });
  });

  it("has no time for a routine that is paused, unscheduled or waits for something else", () => {
    const due = decodeUtcTimestamp("2026-11-18T09:55:00.000Z");
    expect(
      nextRunCell({ lifecycle: "paused", trigger: weekly, nextDueAt: due }, NOW),
    ).toBeUndefined();
    expect(
      nextRunCell({ lifecycle: "enabled", trigger: weekly, nextDueAt: null }, NOW),
    ).toBeUndefined();
  });
});

describe("the state cell", () => {
  it("says how the last run went and leaves on and off to the switch", () => {
    const scheduled = {
      trigger: weekly,
      nextDueAt: decodeUtcTimestamp("2026-11-18T09:55:00.000Z"),
    };
    const ran = {
      ...scheduled,
      recentRuns: [
        { lifecycle: "completed" as const, at: at(48) },
        { lifecycle: "failed" as const, at: at(3) },
      ],
    };
    const failed = { state: { label: "Failed", tone: "negative" }, note: "3h ago" };
    expect(routineStateCell({ ...ran, lifecycle: "enabled" }, NOW)).toMatchObject(failed);
    expect(routineStateCell({ ...ran, lifecycle: "paused" }, NOW)).toMatchObject(failed);
    expect(routineStateCell({ ...scheduled, lifecycle: "enabled" }, NOW)).toEqual({});
    expect(routineStateCell({ ...scheduled, lifecycle: "paused" }, NOW)).toEqual({});
  });

  it("says what an enabled routine with no time waits for, or that it has no schedule", () => {
    expect(
      routineStateCell({ lifecycle: "enabled", trigger: weekly, nextDueAt: null }, NOW).state,
    ).toMatchObject({ label: "Not scheduled", tone: "neutral" });
  });
});

describe("a file routine in the list", () => {
  const status = (
    source: Partial<AutomationFileSourceSummary>,
    lifecycle: "enabled" | "paused" = "enabled",
  ) =>
    routineListStatus({
      lifecycle,
      trigger: decodeAutomationTrigger({
        kind: "file-arrival",
        directory: "Inbox",
        includeExtensions: [],
        excludeDirectories: [],
        settleSeconds: 2,
        automaticStartLimit: 8,
      }),
      fileSource: {
        phase: "watching",
        observationRevision: 1,
        remainingStarts: 7,
        coverageGap: false,
        heldFiles: [],
        ...source,
      },
    });

  it("needs attention while its folder cannot be read, also right after a Resume", () => {
    expect(status({ phase: "unavailable", reason: "source-unavailable" })).toBe("needs-attention");
    expect(status({ phase: "arming", reason: "source-unavailable" })).toBe("needs-attention");
    expect(status({ phase: "arming", reason: "source-limit" })).toBe("needs-attention");
    expect(status({ phase: "held" })).toBe("needs-attention");
  });

  it("is only on while it looks at its folder or waits for work to finish", () => {
    expect(status({ phase: "arming" })).toBe("active");
    expect(status({ phase: "arming", reason: "activity-unknown" })).toBe("active");
    expect(status({ phase: "needs-rearm", reason: "known-activity" })).toBe("active");
    expect(status({})).toBe("active");
    expect(status({ phase: "paused", reason: "source-unavailable" }, "paused")).toBe("finished");
  });
});

describe("a finished one-time routine", () => {
  it("says how its one run went and when", () => {
    const cell = routineStateCell(
      {
        lifecycle: "enabled",
        trigger: { kind: "once", scheduledAt: at(72) } as never,
        nextDueAt: null,
        recentRuns: [{ lifecycle: "completed", at: at(72) }],
      },
      NOW,
    );
    expect(cell).toMatchObject({ state: { label: "Finished" }, note: "3d ago" });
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

  it("takes the share of the runs that ended, so one still going does not lower it", () => {
    const totals = { automations: 1, enabled: 1, windowDays: 30, runs: 1, succeeded: 0 };
    expect(automationTotalsLine({ ...totals, ended: 0 })).toBe("1 of 1 enabled · 1 run in 30 days");
    expect(automationTotalsLine({ ...totals, runs: 3, succeeded: 2, ended: 2 })).toBe(
      "1 of 1 enabled · 3 runs in 30 days · 100% succeeded",
    );
  });

  it("leaves out the share when nothing ran", () => {
    expect(
      automationTotalsLine({ automations: 2, enabled: 1, windowDays: 30, runs: 0, succeeded: 0 }),
    ).toBe("1 of 2 enabled · 0 runs in 30 days");
  });

  it("writes short spans the way a table cell has room for", () => {
    expect(compactSpan(30_000)).toBe("now");
    expect(compactSpan(12 * 60_000)).toBe("12m");
    expect(compactSpan(2 * 3_600_000)).toBe("2h");
    expect(compactSpan((21 * 60 + 55) * 60_000)).toBe("21h 55m");
    expect(compactSpan((2 * 24 + 8) * 3_600_000)).toBe("2d 8h");
  });
});
