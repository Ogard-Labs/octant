import type { LocalUsageHistoryCheckpointStore } from "./localUsageHistoryReader";
import { LOCAL_PRICING_REVISION } from "@octant/domain/local-usage-pricing";
import { providerAccountProfile } from "@octant/domain";
import type { ProviderLocalUsageHistorySource } from "@octant/provider-sdk";
import type {
  ProviderDriverKind,
  ProviderInstance,
  ProviderInstanceId,
  UsageHistoryDriver,
} from "@octant/contracts";
import { join } from "node:path";
import { stableUsageId } from "./localUsageHistoryReader";
import { createClaudeLocalUsageHistorySource } from "./claudeUsageHistory";
import { createCodexLocalUsageHistorySource } from "./codexUsageHistory";
import { createOpenCodeLocalUsageHistorySource } from "./openCodeUsageHistory";
import { createPiLocalUsageHistorySource } from "./piUsageHistory";

export { createClaudeLocalUsageHistorySource } from "./claudeUsageHistory";
export { createCodexLocalUsageHistorySource } from "./codexUsageHistory";
export { createOpenCodeLocalUsageHistorySource } from "./openCodeUsageHistory";
export { createPiLocalUsageHistorySource } from "./piUsageHistory";

/**
 * Multi-account drivers keep one source per instance. Deduping only by
 * `sourceKind` would drop every extra Codex or Claude home after the first.
 */
export function localUsageHistorySourceKey(input: {
  readonly driverKind: ProviderDriverKind;
  readonly instanceId: ProviderInstanceId;
  readonly sourceKind: string;
}): string {
  return providerAccountProfile(input.driverKind)?.supportsMultipleAccounts === true
    ? `${input.sourceKind}:${String(input.instanceId)}`
    : input.sourceKind;
}

/** The host's cache identity stays out of provider records and route answers. */
export type UsageHistorySource = ProviderLocalUsageHistorySource & { readonly cacheKey?: string };

export function configuredUsageHistorySources(
  instances: ReadonlyArray<ProviderInstance>,
  disabled: ReadonlyArray<UsageHistoryDriver> | undefined,
  sourceFor: (instance: ProviderInstance) => ProviderLocalUsageHistorySource | undefined,
): ReadonlyArray<UsageHistorySource> {
  const excluded = new Set<string>(disabled);
  const seen = new Set<string>();
  const sources: UsageHistorySource[] = [];
  for (const instance of instances) {
    if (!instance.enabled || excluded.has(instance.driverKind)) continue;
    let source: ProviderLocalUsageHistorySource | undefined;
    try {
      source = sourceFor(instance);
    } catch {
      continue;
    }
    if (source === undefined) continue;
    const key = localUsageHistorySourceKey({
      driverKind: instance.driverKind,
      instanceId: instance.id,
      sourceKind: source.sourceKind,
    });
    if (seen.has(key)) continue;
    seen.add(key);
    // A changed account directory keeps its instance id but advances its version.
    sources.push({
      ...source,
      cacheKey: stableUsageId(key, instance.id, String(instance.version)),
    });
  }
  return sources;
}

/**
 * Maps a configured built-in driver to its documented local accounting source.
 * Provider payload parsing remains inside the driver-owned adapter modules;
 * unsupported providers return undefined and are not advertised.
 */
export function createLocalUsageHistorySourceForDriver(input: {
  readonly driverKind: ProviderDriverKind;
  readonly home: string;
  readonly claudeConfigDirectory?: string;
  readonly codexHome?: string;
  /** The selected Pi runtime's own session folder and Octant-managed homes. */
  readonly piRoots?: ReadonlyArray<string>;
  readonly openCodeDataDirectory?: string;
  readonly checkpointStore?: LocalUsageHistoryCheckpointStore;
}): ProviderLocalUsageHistorySource | undefined {
  if (input.driverKind === "codex") {
    return createCodexLocalUsageHistorySource({
      root: input.codexHome ?? join(input.home, ".codex"),
      ...(input.checkpointStore === undefined
        ? {}
        : { checkpointStore: input.checkpointStore, checkpointRevision: LOCAL_PRICING_REVISION }),
      allowedRelativeRoots: ["sessions", "archived_sessions"],
    });
  }
  if (input.driverKind === "claude") {
    return createClaudeLocalUsageHistorySource({
      root: join(input.claudeConfigDirectory ?? join(input.home, ".claude"), "projects"),
      ...(input.checkpointStore === undefined
        ? {}
        : { checkpointStore: input.checkpointStore, checkpointRevision: LOCAL_PRICING_REVISION }),
    });
  }
  if (
    (input.driverKind === "pi" || input.driverKind === "oh-my-pi") &&
    input.piRoots !== undefined
  ) {
    return createPiLocalUsageHistorySource({
      driverKind: input.driverKind,
      roots: input.piRoots,
      ...(input.checkpointStore === undefined
        ? {}
        : { checkpointStore: input.checkpointStore, checkpointRevision: LOCAL_PRICING_REVISION }),
    });
  }
  if (input.driverKind === "opencode" && input.openCodeDataDirectory !== undefined) {
    return createOpenCodeLocalUsageHistorySource({ dataDirectory: input.openCodeDataDirectory });
  }
  return undefined;
}
