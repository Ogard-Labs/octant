import { formatUsageDay } from "@octant/domain/usage-history-presentation";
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
 * colour (providerUsageHistory.css), so neither a period nor a provider that
 * is missing from it repaints the rest; neighbours in this order stay apart
 * under every kind of colour vision.
 */
const HISTORY_SERIES = ["codex", "claude-code", "opencode", "oh-my-pi", "pi"] as const;

/** Every part a day's bar can have; providers without a colour share `other`. */
export const HISTORY_SERIES_ORDER = [...HISTORY_SERIES, "other"] as const;
export type HistorySeries = (typeof HISTORY_SERIES_ORDER)[number];

export function historySeries(providerKey: string): HistorySeries {
  return HISTORY_SERIES.find((key) => key === providerKey) ?? "other";
}
