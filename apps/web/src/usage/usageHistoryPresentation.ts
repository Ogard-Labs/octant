import { usageHistoryProviderDriverKind } from "@octant/domain/usage-history-presentation";
import { providerUsageColorForKind } from "@octant/theme";
import { hasProviderLogo } from "../providers/ProviderGlyph";

export {
  compactTokenCount as compactTokens,
  formatUsageDay as formatDay,
  usageAxisValue as axisValue,
  usageDollars as dollars,
  usageHistoryProviderDriverKind as historyProviderDriverKind,
  usageHistoryProviderName as historyProviderName,
} from "@octant/domain/usage-history-presentation";
export type {
  UsageHistoryCostBasis as HistoryCostBasis,
  UsageHistoryMetric as HistoryMetric,
} from "@octant/domain/usage-history-presentation";

/** The provider's own colour whenever its driver identity is known. */
export function historyProviderColor(key: string): string | undefined {
  const driver = usageHistoryProviderDriverKind(key);
  return hasProviderLogo(driver) ? providerUsageColorForKind(driver) : undefined;
}
