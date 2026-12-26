import { compactTokenCount } from "../context/contextInspectorModel";
import { providerUsageColorForKind } from "@octant/theme";
import { hasProviderLogo } from "../providers/ProviderGlyph";
import { readableModelId } from "../providers/providerModelLabel";

export type HistoryMetric = "tokens" | "cost";
export type HistoryCostBasis = "apiEstimateUsd" | "providerRecordedUsd";

/** Check both the original label and the words formed by splitting an id. */
export function usageModelName(id: string, label: (text: string) => string): string {
  return label(readableModelId(label(id)));
}

export function compactTokens(value: number): string {
  return compactTokenCount(value);
}
export function dollars(value: number): string {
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
export function axisValue(value: number, metric: HistoryMetric): string {
  return metric === "tokens"
    ? compactTokens(value)
    : new Intl.NumberFormat("en", {
        style: "currency",
        currency: "USD",
        currencyDisplay: "narrowSymbol",
        minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
        // Ticks are round already, so the extra places only ever show their own digits.
        maximumFractionDigits: 12,
      }).format(value);
}
const dayFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
export function formatDay(day: string): string {
  return dayFormat.format(new Date(`${day}T12:00:00Z`));
}

export function historyProviderDriverKind(key: string): string {
  return key === "claude-code" ? "claude" : key;
}

export function historyProviderName(key: string, fallback = key): string {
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

/** The provider's own colour whenever its driver identity is known. */
export function historyProviderColor(key: string): string | undefined {
  const driver = historyProviderDriverKind(key);
  return hasProviderLogo(driver) ? providerUsageColorForKind(driver) : undefined;
}
