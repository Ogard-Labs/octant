import { describe, expect, it } from "vitest";
import type { HostResourceSnapshot } from "@octant/contracts/host-resources";
import {
  appendVitalsSample,
  formatBytes,
  formatRate,
  historySpanLabel,
  rateCeiling,
  sparklinePoints,
  VITALS_HISTORY_LIMIT,
} from "./vitalsModel";

function sample(second: number): HostResourceSnapshot {
  return {
    cores: 8,
    cpuPercent: 10,
    memory: { usedBytes: 1, totalBytes: 2 },
    sampledAt: `2026-11-09T12:00:${String(second % 60).padStart(2, "0")}.000Z` as never,
  };
}

describe("vitals history", () => {
  it("adds no point when the host answers with a sample it already gave", () => {
    const one = appendVitalsSample([], sample(1));
    expect(appendVitalsSample(one, sample(1))).toHaveLength(1);
  });

  it("keeps only the newest window of samples", () => {
    let history: ReadonlyArray<HostResourceSnapshot> = [];
    for (let second = 0; second < VITALS_HISTORY_LIMIT + 5; second += 1) {
      history = appendVitalsSample(history, {
        ...sample(0),
        sampledAt: new Date(Date.UTC(2026, 10, 9, 12, 0, second)).toISOString() as never,
      });
    }
    expect(history).toHaveLength(VITALS_HISTORY_LIMIT);
  });

  it("lets samples older than five minutes go after a break in reading", () => {
    const at = (minute: number) => ({
      ...sample(0),
      sampledAt: new Date(Date.UTC(2026, 10, 9, 12, minute)).toISOString() as never,
    });
    const before = appendVitalsSample(appendVitalsSample([], at(0)), at(3));
    expect(appendVitalsSample(before, at(7)).map((entry) => entry.sampledAt)).toEqual([
      at(3).sampledAt,
      at(7).sampledAt,
    ]);
  });

  it("formats rates and bytes with decimal units", () => {
    expect(formatBytes(12_100_000_000)).toBe("12.1 GB");
    expect(formatBytes(172_400_000_000)).toBe("172 GB");
    expect(formatRate(843_000)).toBe("843 KB/s");
    expect(formatRate(5_000_000)).toBe("5 MB/s");
  });

  it("tops a rate's scale with a round figure and never magnifies an idle machine", () => {
    expect(rateCeiling([])).toBe(100_000);
    expect(rateCeiling([12])).toBe(100_000);
    expect(rateCeiling([2_400_000, 300_000])).toBe(5_000_000);
    expect(rateCeiling([10_000_000])).toBe(10_000_000);
    expect(rateCeiling([61_000_000])).toBe(100_000_000);
  });

  it("says how far back the first sample lies", () => {
    expect(
      historySpanLabel("2026-11-09T12:00:00.000Z", "2026-11-09T12:00:00.000Z"),
    ).toBeUndefined();
    expect(historySpanLabel("2026-11-09T12:00:00.000Z", "2026-11-09T12:00:35.000Z")).toBe(
      "35 sec ago",
    );
    expect(historySpanLabel("2026-11-09T12:00:00.000Z", "2026-11-09T12:04:55.000Z")).toBe(
      "5 min ago",
    );
  });

  it("draws the newest sample at the right edge and the maximum at the top", () => {
    expect(sparklinePoints([100], 100, 59, 10)).toBe("59.0,0.0");
    expect(sparklinePoints([], 100, 59, 10)).toBe("");
  });

  it("spreads a short history across the whole width instead of a stub at its end", () => {
    expect(sparklinePoints([0, 100], 100, 240, 20)).toBe("0.0,20.0 240.0,0.0");
  });
});
