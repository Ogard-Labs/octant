import {
  formatUsageDay,
  usageHistoryProviderDriverKind,
} from "@octant/domain/usage-history-presentation";
import { providerHistoryColorForKind } from "@octant/theme";
import { interfaceLocale } from "../theme/interfaceLocale";

export {
  compactTokenCount as compactTokens,
  usageAxisValue as axisValue,
  usageDollars as dollars,
  usageHistoryProviderDriverKind as historyProviderDriverKind,
  usageHistoryProviderName as historyProviderName,
} from "@octant/domain/usage-history-presentation";
export type {
  UsageHistoryCostBasis as HistoryCostBasis,
  UsageHistoryMetric as HistoryMetric,
} from "@octant/domain/usage-history-presentation";

export function formatDay(day: string): string {
  return formatUsageDay(day, interfaceLocale);
}

/**
 * The providers that keep a history on a computer, in the order their parts of
 * a day stack from the baseline. The order is fixed, and so is each one's
 * colour, so neither a period nor a provider that is missing from it moves or
 * repaints the rest.
 */
const HISTORY_SERIES = ["codex", "claude-code", "opencode", "oh-my-pi", "pi"] as const;

/** Every part a day's bar can have; providers without a colour of their own share `other`. */
export const HISTORY_SERIES_ORDER = [...HISTORY_SERIES, "other"] as const;
export type HistorySeries = (typeof HISTORY_SERIES_ORDER)[number];

export function historySeries(providerKey: string): HistorySeries {
  return HISTORY_SERIES.find((key) => key === providerKey) ?? "other";
}

/** A part's own hue, from the theme package; `other` has none, and is drawn in the quiet ink. */
export function historySeriesHue(part: HistorySeries): string | undefined {
  return providerHistoryColorForKind(usageHistoryProviderDriverKind(part));
}
