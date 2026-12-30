import type { TurnMetricsRecord } from "@octant/contracts";
import { buildTurnDiagnosticsReport } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { diagnosticsDashboard } from "./diagnosticsDashboard";
import { formatDay } from "./usageHistoryPresentation";

function turn(minute: number, overrides: Record<string, unknown> = {}): TurnMetricsRecord {
  const start = new Date(Date.UTC(2026, 10, 7, 10, minute)).toISOString();
  return {
    threadId: "66000000-0000-4000-8000-0000000000a1",
    mode: "code",
    providerInstanceId: "66000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    stopReason: "end-of-turn",
    usage: { inputTokens: 1_000, outputTokens: 100, costUsd: 0.5 },
    metrics: {
      precision: "exact",
      wallMs: 4_000,
      timeToFirstTokenMs: 800,
      decodeOutputTokens: 100,
      decodeMs: 2_000,
      toolMs: 0,
      modelCalls: 1,
    },
    diagnostics: { toolCalls: 4, toolFailures: 1 },
    startedAt: start,
    endedAt: start,
    ...overrides,
  } as TurnMetricsRecord;
}

const options = {
  generatedAt: "2026-11-07T12:00:00.000Z",
  bucket: "hour",
  timeZone: "UTC",
} as const;

describe("the Diagnostics dashboard", () => {
  it("states each headline's change against the span before, toned by which way is good", () => {
    const now = buildTurnDiagnosticsReport(
      [turn(0), turn(10, { stopReason: "failed" }), turn(70)],
      options,
    );
    const before = buildTurnDiagnosticsReport([turn(0)], options);

    const dashboard = diagnosticsDashboard(now, before, "vs the 7 days before");

    const failed = dashboard.headline.find((block) => block.label === "Failed turns");
    expect(failed).toMatchObject({ value: 1, delta: 1, goodDirection: "down" });
    expect(failed?.caption).toBe("vs the 7 days before");
    const cost = dashboard.more.find((block) => block.label === "Provider-reported cost");
    expect(cost).toMatchObject({ value: 1.5, delta: 1, unit: "USD" });
    expect(dashboard.more.find((block) => block.label === "Turns")?.sparkline).toEqual([2, 1]);
    expect(dashboard.turnsOverTime?.series.map((series) => series.seriesId)).toEqual([
      "finished",
      "stopped",
      "failed",
    ]);
    expect(dashboard.turnsOverTime?.series[0]?.points.map((point) => point.x)).toEqual([
      `${formatDay("2026-11-07")} 10h`,
      `${formatDay("2026-11-07")} 11h`,
    ]);
    expect(dashboard.troubledShareOverTime?.series[0]?.points.map((point) => point.y)).toEqual([
      50, 0,
    ]);
  });

  it("leaves out a headline or chart nothing measured, instead of drawing zero", () => {
    const report = buildTurnDiagnosticsReport(
      [
        turn(0, {
          usage: undefined,
          metrics: { precision: "unavailable", wallMs: 1_000 },
          diagnostics: { toolCalls: 0, toolFailures: 0 },
        }),
      ],
      options,
    );

    const dashboard = diagnosticsDashboard(report, undefined, undefined);
    const figures = [...dashboard.headline, ...dashboard.more];
    const labels = figures.map((block) => block.label);

    expect(labels).not.toContain("Speed, typical");
    expect(labels).not.toContain("Tool failure rate");
    expect(labels).not.toContain("Provider-reported cost");
    expect(figures.every((block) => block.delta === undefined)).toBe(true);
    expect(dashboard.speedOverTime).toBeUndefined();
    // Nothing failed or stopped, so there is no share to draw.
    expect(dashboard.troubledShareOverTime).toBeUndefined();
    expect(dashboard.speedByModel).toBeUndefined();
    expect(dashboard.toolFailures).toBeUndefined();
  });

  it("keeps a small cost and a sub-second wait instead of rounding them to zero", () => {
    const report = buildTurnDiagnosticsReport(
      [
        turn(0, {
          usage: { inputTokens: 100, outputTokens: 10, costUsd: 0.04 },
          metrics: {
            precision: "exact",
            wallMs: 2_000,
            timeToFirstTokenMs: 40,
            decodeOutputTokens: 10,
            decodeMs: 1_000,
            toolMs: 0,
            modelCalls: 1,
          },
        }),
      ],
      options,
    );

    const dashboard = diagnosticsDashboard(report, undefined, undefined);
    const value = (label: string) =>
      [...dashboard.headline, ...dashboard.more].find((block) => block.label === label)?.value;

    expect(value("Provider-reported cost")).toBe(0.04);
    expect(value("First token, typical")).toBe(0.04);
  });

  it("counts only end-of-turn and max-tokens turns as finished in the chart and sparkline, and shows the rest apart", () => {
    const at = (minute: number, stopReason: string) => turn(minute, { stopReason });
    const report = buildTurnDiagnosticsReport(
      [at(0, "end-of-turn"), at(1, "max-tokens"), at(2, "waiting")],
      { ...options, bucket: "day" },
    );

    const dashboard = diagnosticsDashboard(report, undefined, undefined);
    const chartSeries = dashboard.turnsOverTime?.series ?? [];
    const total = (id: string) =>
      chartSeries
        .find((entry) => entry.seriesId === id)
        ?.points.reduce((sum, point) => sum + point.y, 0);

    expect(total("finished")).toBe(2);
    expect(total("other")).toBe(1);
    expect(dashboard.headline.find((block) => block.label === "Finished")?.value).toBeCloseTo(
      0.667,
      2,
    );
  });

  it("names a model in words on its bar, and by its id when two models read alike", () => {
    const report = buildTurnDiagnosticsReport(
      [
        turn(0, { modelId: "atlas-large" }),
        turn(1, { modelId: "north/atlas-small" }),
        turn(2, { modelId: "south/atlas-small" }),
      ],
      options,
    );

    const dashboard = diagnosticsDashboard(report, undefined, undefined);
    const names = new Set(["Atlas Large", "north/atlas-small", "south/atlas-small"]);

    expect(new Set(dashboard.firstTokenByModel?.rows.map((row) => row.label))).toEqual(names);
    expect(new Set(dashboard.speedByModel?.rows.map((row) => row.label))).toEqual(names);
  });

  it("keeps the year on day labels when the trend crosses a year, so the chart is not refused", () => {
    const day = (iso: string) => turn(0, { startedAt: iso, endedAt: iso });
    const report = buildTurnDiagnosticsReport(
      [day("2025-11-07T10:00:00.000Z"), day("2026-11-07T10:00:00.000Z")],
      { ...options, bucket: "day" },
    );

    const dashboard = diagnosticsDashboard(report, undefined, undefined);

    expect(dashboard.turnsOverTime?.series[0]?.points.map((point) => point.x)).toEqual([
      "2025-11-07",
      "2026-11-07",
    ]);
  });
});
