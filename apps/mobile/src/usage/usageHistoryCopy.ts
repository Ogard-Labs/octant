import type { UsageHistoryReadState } from "@octant/domain/usage-history-presentation";
import { t, tNumber } from "../language/translate";

const count = (value: number): string => tNumber(value);

/** Every word the phone's usage history says, in the computer's own terms. */
export const USAGE_HISTORY_COPY = {
  viewLimits: t("Limits"),
  viewCost: t("Cost"),
  viewTokens: t("Tokens"),
  period: t("Usage period"),
  computer: t("Computer"),
  periods: {
    "24h": t("Last 24 hours"),
    "7d": t("Last 7 days"),
    "30d": t("Last 30 days"),
    "90d": t("Last 90 days"),
  },
  noComputer: t("Connect to a computer to see its usage history."),
  readStates: {
    "import-failed": t("Import failed. Partial readings are shown; see source coverage."),
    "refresh-failed": t("Refresh failed. Last successful readings are shown."),
    unreadable: "",
    paused: t("Import paused. Refresh to continue reading history."),
    "reading-over-last": t("Reading local provider history… The last reading is shown."),
    reading: t("Reading local provider history…"),
    incomplete: t("Some sources are incomplete or unavailable. See source coverage."),
    complete: "",
  } satisfies Readonly<Record<UsageHistoryReadState, string>>,
  failures: {
    refused: t(
      "This computer does not share its usage history with this phone. It shares it with a phone its own person paired at Full access.",
    ),
    outdated: t("Octant on this computer needs an update before this phone can read its history."),
    unreachable: t("This computer cannot be reached."),
    failed: t("History could not be read."),
  },
  tryAgain: t("Try again"),
  keepReading: t("Keep reading"),
  overview: t("Overview"),
  noUsage: t("No usage in this period."),
  noUsageNoSource: t("Usage shows here once a provider keeps a local history on this computer."),
  noUsageLonger: t("Try a longer period, or check the source coverage below."),
  collecting: t("Collecting usage"),
  sessions: (value: number): string =>
    `${count(value)} ${value === 1 ? t("session") : t("sessions")}`,
  sessionsSoFar: (value: number): string =>
    value === 1 ? t`${count(value)} session so far` : t`${count(value)} sessions so far`,
  apiEstimate: t("API-equivalent estimate"),
  recordedCost: t("Provider-recorded cost"),
  processedTokens: t("processed tokens"),
  tokens: (value: string): string => t`${value} tokens`,
  costSource: t("Cost source"),
  costSourceEstimate: t("API estimate"),
  costSourceRecorded: t("Recorded cost"),
  priced: (priced: number, total: number): string =>
    t`${count(priced)} of ${count(total)} requests priced in this view.`,
  unpriced: (value: number): string =>
    value === 1
      ? t`${count(value)} request without pricing.`
      : t`${count(value)} requests without pricing.`,
  costNote: t("Costs are in USD and reflect the selected source, not a subscription invoice."),
  dailyCost: t("Daily cost"),
  dailyTokens: t("Daily processed tokens"),
  chartCost: t("Cost by provider and day"),
  chartTokens: t("Token usage by provider and day"),
  chartHint: t("Touch a day for its figures."),
  chartWholePeriod: t("Whole period"),
  chartNextDay: t("Next day"),
  chartPreviousDay: t("Previous day"),
  daysReported: (days: number, first: string, last: string): string =>
    days === 1
      ? t`1 day reported · ${first}`
      : t`${count(days)} days reported · ${first} – ${last}`,
  daysMissing: t("The marks along the bottom are days without a report."),
  noReport: t("No report"),
  noFigure: t("Unavailable"),
  noPricedActivity: t("No priced activity in this period"),
  noRecordedActivity: t("No recorded activity in this period"),
  share: (percent: number, measure: "tokens" | "cost"): string => t`${percent}% of ${measure}`,
  shareUnavailable: t("Share unavailable"),
  totals: t("Totals"),
  totalProcessed: t("Processed tokens"),
  totalCached: t("Cached input"),
  totalUncached: t("Uncached input"),
  totalOutput: t("Output"),
  totalHitRate: t("Input cache hit rate"),
  totalHitRateDetail: t("Cache reads / total input"),
  totalSavings: t("Cache savings"),
  totalSavingsDetail: t("Estimate"),
  measured: (measured: number, total: number): string =>
    t`${count(measured)} of ${count(total)} requests measured`,
  breakdown: t("Breakdown"),
  breakdownModel: t("Model"),
  breakdownDay: t("Day"),
  showAll: (value: number): string => t`Show all ${count(value)}`,
  showFewer: t("Show fewer"),
  coverage: t("Source coverage"),
  coverageStatus: {
    ready: t("Ready"),
    partial: t("Partial"),
    unavailable: t("Unavailable"),
    failed: t("Failed"),
  },
  coverageNote: t(
    "API estimates use the recorded standard rates. Cache savings compare priced input with the same input uncached; negative savings mean cache-write overhead.",
  ),
  rates: (source: string, revision: string): string => t`${source} · rates ${revision}`,
  readAt: (time: string): string => t`Read ${time}.`,
  about: (computer: string): string =>
    t`Local provider history on ${computer}. Activity recorded by provider tools on this computer can include Octant sessions. It is not added to Octant’s own ledger.`,
} as const;
