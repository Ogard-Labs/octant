import type {
  LocalUsageHistoryCostTotals,
  LocalUsageHistoryResponse,
  LocalUsageHistoryTokenTotals,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  availableCostBasis,
  compactTokenCount,
  inputCacheHitRate,
  rankedUsageModels,
  usageAxisValue,
  usageCalendarDays,
  usageChartTicks,
  usageDayStacks,
  usageDollars,
  usageHistoryReadState,
  usageHistoryWindow,
} from "./usageHistoryPresentation";

function totals(
  totalTokens: number,
  extra: Partial<LocalUsageHistoryTokenTotals> = {},
): LocalUsageHistoryTokenTotals {
  const measured = { measured: 1, total: 1 };
  return {
    inputTokens: totalTokens,
    outputTokens: 0,
    totalTokens,
    componentCoverage: {
      cacheRead: measured,
      cacheWrite: measured,
      cacheWrite5m: measured,
      cacheWrite1h: measured,
      reasoning: measured,
    },
    requestCount: 1,
    sessionCount: 1,
    ...extra,
  } as LocalUsageHistoryTokenTotals;
}

function cost(apiEstimateUsd?: number): LocalUsageHistoryCostTotals {
  return {
    ...(apiEstimateUsd === undefined ? {} : { apiEstimateUsd }),
    unpricedRecordCount: apiEstimateUsd === undefined ? 1 : 0,
  } as LocalUsageHistoryCostTotals;
}

function history(change: Partial<LocalUsageHistoryResponse> = {}): LocalUsageHistoryResponse {
  return {
    source: "local-provider-history",
    from: "2026-12-24T09:00:00.000Z",
    to: "2026-12-26T09:00:00.000Z",
    timeZone: "UTC",
    queryAt: "2026-12-26T09:00:00.000Z",
    totals: totals(30),
    cost: cost(3),
    providers: [
      { key: "codex", label: "codex", providerKey: "codex", totals: totals(10), cost: cost(1) },
      { key: "pi", label: "pi", providerKey: "pi", totals: totals(20), cost: cost() },
    ],
    models: [],
    days: [
      { day: "2026-12-24", providerKey: "codex", totals: totals(10), cost: cost(1) },
      { day: "2026-12-24", providerKey: "pi", totals: totals(5), cost: cost() },
      { day: "2026-12-26", providerKey: "pi", totals: totals(15), cost: cost() },
    ],
    dailyTotals: [],
    coverage: [],
    ...change,
  } as LocalUsageHistoryResponse;
}

describe("usage history figures", () => {
  it("asks for the rolling period that ends now", () => {
    expect(usageHistoryWindow("7d", Date.parse("2026-12-26T09:00:00.000Z"))).toEqual({
      from: "2026-12-19T09:00:00.000Z",
      to: "2026-12-26T09:00:00.000Z",
    });
  });

  it("writes tokens and dollars so a small cost is never read as free", () => {
    expect([999, 41_200, 1_250_000, 2_000_000_000].map(compactTokenCount)).toEqual([
      "999",
      "41.2K",
      "1.3M",
      "2B",
    ]);
    expect([0, 0.0042, 12.5].map(usageDollars)).toEqual(["$0.00", "$0.0042", "$12.50"]);
    expect([5, 0.25, 0.005].map((value) => usageAxisValue(value, "cost"))).toEqual([
      "$5",
      "$0.25",
      "$0.005",
    ]);
  });

  it("ends the axis on the first round value that covers the tallest day", () => {
    expect(usageChartTicks(7)).toEqual([0, 2.5, 5, 7.5]);
    expect(usageChartTicks(0)).toEqual([0, 1]);
  });

  it("counts the days of the asked time zone, not of this device", () => {
    expect(
      usageCalendarDays({
        from: "2026-12-24T23:30:00.000Z",
        to: "2026-12-26T09:00:00.000Z",
        timeZone: "Europe/Oslo",
      }),
    ).toEqual(["2026-12-25", "2026-12-26"]);
  });

  it("keeps a day without a report and a day without a price apart from zero", () => {
    const stacks = usageDayStacks(history(), "cost", "apiEstimateUsd");
    expect(stacks.map(({ day, reported, total }) => ({ day, reported, total }))).toEqual([
      { day: "2026-12-24", reported: true, total: 1 },
      { day: "2026-12-25", reported: false, total: undefined },
      { day: "2026-12-26", reported: true, total: undefined },
    ]);
    expect(usageDayStacks(history(), "tokens", "apiEstimateUsd")[0]?.parts).toEqual([
      { providerKey: "codex", reported: true, value: 10 },
      { providerKey: "pi", reported: true, value: 5 },
    ]);
  });

  it("falls back to the cost source that has a figure", () => {
    expect(availableCostBasis(cost(1), "providerRecordedUsd")).toBe("apiEstimateUsd");
    expect(availableCostBasis(cost(), "providerRecordedUsd")).toBe("providerRecordedUsd");
  });

  it("ranks unpriced models last", () => {
    const model = (key: string, usd?: number) => ({
      key,
      label: key,
      providerKey: "codex",
      totals: totals(1),
      cost: cost(usd),
    });
    expect(
      rankedUsageModels([model("a"), model("b", 1), model("c", 5)], "cost", "apiEstimateUsd").map(
        (entry) => entry.key,
      ),
    ).toEqual(["c", "b", "a"]);
  });

  it("gives a cache hit rate only when every request measured it", () => {
    const partly = totals(100, { cacheReadInputTokens: 40, requestCount: 2 });
    expect(inputCacheHitRate(partly)).toBeUndefined();
    expect(inputCacheHitRate(totals(100, { cacheReadInputTokens: 40 }))).toBe(0.4);
  });
});

describe("where a usage history read stands", () => {
  const source = (status: "ready" | "partial", hasMore = false) =>
    ({ status, hasMore }) as LocalUsageHistoryResponse["coverage"][number];

  it.each([
    [undefined, "reading"],
    [{ busy: true, failed: false }, "reading"],
    [{ busy: true, failed: false, data: history({ fromLastRead: true }) }, "reading-over-last"],
    [{ busy: false, failed: true }, "unreadable"],
    [
      { busy: false, failed: true, data: history({ coverage: [source("ready")] }) },
      "refresh-failed",
    ],
    [
      { busy: false, failed: true, data: history({ coverage: [source("ready", true)] }) },
      "import-failed",
    ],
    [{ busy: false, failed: false, paused: true, data: history() }, "paused"],
    [
      { busy: false, failed: false, data: history({ coverage: [source("partial")] }) },
      "incomplete",
    ],
    [{ busy: false, failed: false, data: history({ coverage: [source("ready")] }) }, "complete"],
  ] as const)("reads %#", (reading, state) => {
    expect(usageHistoryReadState(reading)).toBe(state);
  });
});
