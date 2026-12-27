import type {
  LocalUsageHistoryCostTotals,
  LocalUsageHistoryGroup,
  LocalUsageHistoryResponse,
  LocalUsageHistoryTokenTotals,
} from "@octant/contracts";

/*
 * How a provider's local usage history reads, for every surface that shows it:
 * the computer's Usage page and the phone's. Pure figures and names; each
 * surface keeps its own words and marks.
 */

export type UsageHistoryMetric = "tokens" | "cost";
export type UsageHistoryCostBasis = "apiEstimateUsd" | "providerRecordedUsd";
export type UsageHistoryRange = "24h" | "7d" | "30d" | "90d";

export const USAGE_HISTORY_RANGES: ReadonlyArray<{
  readonly value: UsageHistoryRange;
  readonly label: string;
  readonly days: number;
}> = [
  { value: "24h", label: "Last 24 hours", days: 1 },
  { value: "7d", label: "Last 7 days", days: 7 },
  { value: "30d", label: "Last 30 days", days: 30 },
  { value: "90d", label: "Last 90 days", days: 90 },
];

/** The rolling window a period names, ending now. */
export function usageHistoryWindow(
  range: UsageHistoryRange,
  now: number,
): { readonly from: string; readonly to: string } {
  const days = USAGE_HISTORY_RANGES.find((entry) => entry.value === range)?.days ?? 30;
  return {
    from: new Date(now - days * 86_400_000).toISOString(),
    to: new Date(now).toISOString(),
  };
}

/** A token count as every token figure writes it (41.2K), in every locale. */
export function compactTokenCount(value: number): string {
  if (value < 1_000) return String(value);
  if (value < 1_000_000) return `${Number((value / 1_000).toFixed(value >= 100_000 ? 0 : 1))}K`;
  if (value < 1_000_000_000) return `${Number((value / 1_000_000).toFixed(1))}M`;
  return `${Number((value / 1_000_000_000).toFixed(value >= 100_000_000_000 ? 0 : 1))}B`;
}

export function usageDollars(value: number): string {
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    // Under a cent, two decimals would read a real cost as free.
    ...(value !== 0 && Math.abs(value) < 0.01
      ? { maximumSignificantDigits: 2 }
      : { maximumFractionDigits: 2 }),
  }).format(value);
}

/**
 * A chart's tick value: whole dollars carry no cents, and a tick finer than a
 * cent keeps its digits so neighbouring ticks never read alike.
 */
export function usageAxisValue(value: number, metric: UsageHistoryMetric): string {
  return metric === "tokens"
    ? compactTokenCount(value)
    : new Intl.NumberFormat("en", {
        style: "currency",
        currency: "USD",
        currencyDisplay: "narrowSymbol",
        minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
        // Ticks are round already, so the extra places only ever show their own digits.
        maximumFractionDigits: 12,
      }).format(value);
}

const DAY: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", timeZone: "UTC" };
const dayFormat = new Intl.DateTimeFormat(undefined, DAY);

/** A `YYYY-MM-DD` calendar day as "Dec 26", whatever zone this device is in. */
export function formatUsageDay(day: string, locale?: string | undefined): string {
  const format = locale === undefined ? dayFormat : new Intl.DateTimeFormat(locale, DAY);
  return format.format(new Date(`${day}T12:00:00Z`));
}

export function usageHistoryProviderDriverKind(key: string): string {
  return key === "claude-code" ? "claude" : key;
}

export function usageHistoryProviderName(key: string, fallback = key): string {
  return key === "codex"
    ? "Codex"
    : key === "claude-code"
      ? "Claude Code"
      : key === "opencode"
        ? "OpenCode"
        : key === "pi"
          ? "Pi"
          : key === "oh-my-pi"
            ? "Oh My Pi"
            : fallback;
}

/** Round values from zero up to the first one that covers `maximum`. */
export function usageChartTicks(maximum: number, intervals = 3): ReadonlyArray<number> {
  if (!Number.isFinite(maximum) || maximum <= 0) return [0, 1];
  const rough = maximum / intervals;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = power * ([1, 2, 2.5, 5, 10].find((candidate) => candidate * power >= rough) ?? 10);
  const count = Math.max(1, Math.ceil(maximum / step - 1e-9));
  // Rounded to twelve digits so 0.1 + 0.2 never labels a tick.
  return Array.from({ length: count + 1 }, (_, index) => Number((index * step).toPrecision(12)));
}

/** Match the provider's calendar, including the partial days at either end of a rolling range. */
export function usageCalendarDays(range: {
  readonly from: string;
  readonly to: string;
  readonly timeZone: string;
}): ReadonlyArray<string> {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: range.timeZone,
  });
  const dayKey = (timestamp: string) => {
    const parts = new Map(
      formatter.formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]),
    );
    return `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`;
  };
  const first = dayKey(range.from);
  const last = dayKey(range.to);
  const filled: string[] = [];
  for (
    let time = Date.parse(`${first}T00:00:00Z`);
    time <= Date.parse(`${last}T00:00:00Z`) && filled.length < 512;
    time += 86_400_000
  ) {
    filled.push(new Date(time).toISOString().slice(0, 10));
  }
  return filled;
}

type Measured = Pick<LocalUsageHistoryGroup, "totals" | "cost">;

/** A row's figure in the chosen measure; undefined when no price is known, or it is hidden. */
export function usageMetricValue(
  row: Measured,
  metric: UsageHistoryMetric,
  basis: UsageHistoryCostBasis | undefined,
): number | undefined {
  return metric === "tokens"
    ? row.totals.totalTokens
    : basis === undefined
      ? undefined
      : row.cost[basis];
}

export function usageShareOf(
  value: number | undefined,
  total: number | undefined,
): number | undefined {
  return value === undefined || total === undefined || total === 0 ? undefined : value / total;
}

/** The chosen cost source, or the other one when only that has a figure. */
export function availableCostBasis(
  cost: LocalUsageHistoryCostTotals | undefined,
  chosen: UsageHistoryCostBasis,
): UsageHistoryCostBasis {
  const other = chosen === "apiEstimateUsd" ? "providerRecordedUsd" : "apiEstimateUsd";
  return cost?.[chosen] === undefined && cost?.[other] !== undefined ? other : chosen;
}

/** Whether any provider's history on the computer could be read at all. */
export function hasUsageHistorySource(data: LocalUsageHistoryResponse): boolean {
  return (
    data.totals.requestCount > 0 ||
    data.coverage.some((source) => source.status === "ready" || source.status === "partial")
  );
}

/** Cache reads over total input, only when every request measured both. */
export function inputCacheHitRate(totals: LocalUsageHistoryTokenTotals): number | undefined {
  const { measured, total } = totals.componentCoverage.cacheRead;
  return totals.requestCount > 0 &&
    totals.inputTokens > 0 &&
    totals.cacheReadInputTokens !== undefined &&
    totals.cacheReadInputTokens <= totals.inputTokens &&
    measured === totals.requestCount &&
    total === totals.requestCount
    ? totals.cacheReadInputTokens / totals.inputTokens
    : undefined;
}

/** The models from most to least used in the chosen measure; unpriced ones last. */
export function rankedUsageModels(
  models: ReadonlyArray<LocalUsageHistoryGroup>,
  metric: UsageHistoryMetric,
  basis: UsageHistoryCostBasis | undefined,
): ReadonlyArray<LocalUsageHistoryGroup> {
  return [...models].sort(
    (a, b) =>
      (usageMetricValue(b, metric, basis) ?? -1) - (usageMetricValue(a, metric, basis) ?? -1) ||
      a.key.localeCompare(b.key),
  );
}

export interface UsageHistoryReading {
  readonly data?: LocalUsageHistoryResponse;
  readonly busy: boolean;
  readonly failed: boolean;
  readonly paused?: boolean;
}

export type UsageHistoryReadState =
  | "import-failed"
  | "refresh-failed"
  | "unreadable"
  | "paused"
  | "reading"
  | "reading-over-last"
  | "incomplete"
  | "complete";

/** Where the read stands, and what the figures on screen are meanwhile. */
export function usageHistoryReadState(
  reading: UsageHistoryReading | undefined,
): UsageHistoryReadState {
  const data = reading?.data;
  if (reading?.failed === true) {
    if (data === undefined) return "unreadable";
    return data.coverage.some((source) => source.status !== "ready" || source.hasMore)
      ? "import-failed"
      : "refresh-failed";
  }
  if (reading?.paused === true) return "paused";
  if (reading === undefined || reading.busy) {
    return data?.fromLastRead === true ? "reading-over-last" : "reading";
  }
  return data?.coverage.some((source) => source.status !== "ready") === true
    ? "incomplete"
    : "complete";
}

export interface UsageHistoryDayStack {
  readonly day: string;
  /** Whether any provider reported this day; a day without a report is not a zero. */
  readonly reported: boolean;
  /** One entry per provider, in the providers' own order; undefined with no report or no price. */
  readonly parts: ReadonlyArray<{
    readonly providerKey: string;
    readonly reported: boolean;
    readonly value: number | undefined;
  }>;
  /** The known parts together; undefined when none is known. */
  readonly total: number | undefined;
}

/** Every calendar day of the period, with each provider's share of it, for a stacked chart. */
export function usageDayStacks(
  data: LocalUsageHistoryResponse,
  metric: UsageHistoryMetric,
  basis: UsageHistoryCostBasis,
  providerKeys: ReadonlyArray<string> = data.providers.map((provider) => provider.key),
): ReadonlyArray<UsageHistoryDayStack> {
  const rows = new Map(data.days.map((row) => [`${row.day}/${row.providerKey}`, row]));
  return usageCalendarDays(data).map((day) => {
    const parts = providerKeys.map((providerKey) => {
      const row = rows.get(`${day}/${providerKey}`);
      return {
        providerKey,
        reported: row !== undefined,
        value: row === undefined ? undefined : usageMetricValue(row, metric, basis),
      };
    });
    const known = parts.flatMap((part) => (part.value === undefined ? [] : [part.value]));
    return {
      day,
      reported: parts.some((part) => part.reported),
      parts,
      total: known.length === 0 ? undefined : known.reduce((sum, value) => sum + value, 0),
    };
  });
}
