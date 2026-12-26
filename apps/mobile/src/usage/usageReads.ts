import {
  fetchMobileProviderCatalog,
  mobileUsageAccounts,
  normalizeMobileProviderDirectory,
  readMobileHubMembersUsage,
  readMobileProviderUsageLimits,
  type MobileRemoteTransport,
  type MobileUsageAccount,
} from "@octant/client-runtime";
import { MOBILE_COPY } from "../copy";
import { t } from "../language/translate";

/** `providerInstanceId` → the label the person typed and the account's driver kind. */
export type UsageAccountNames = ReadonlyMap<
  string,
  { readonly displayName: string; readonly driverKind?: string }
>;

export type ComputerUsage =
  | { readonly status: "loading" }
  | {
      readonly status: "read";
      readonly accounts: ReadonlyArray<MobileUsageAccount>;
      readonly names: UsageAccountNames;
      /** When the computer last read these figures from its providers. */
      readonly refreshedAt?: string;
    }
  | { readonly status: "refused" }
  | { readonly status: "unavailable"; readonly message: string };

export interface HubSpokeUsageEntry {
  readonly memberId: string;
  readonly label: string;
  readonly viaLabel: string;
  readonly stale: boolean;
  readonly usage: ComputerUsage;
}

/** What one paired computer answered, with the hub members it reported. */
export interface PairedComputerUsageRead {
  readonly usage: ComputerUsage;
  /** Undefined when the computer is not a hub or could not say. */
  readonly spokes?: ReadonlyArray<HubSpokeUsageEntry>;
}

/**
 * Reads one paired computer's plan usage and account names. `refresh` asks the
 * computer to look again first, which starts provider processes there, so only
 * the person's pull to refresh passes it.
 */
export async function readComputerUsage(
  transport: MobileRemoteTransport,
  refresh: boolean,
): Promise<ComputerUsage> {
  const [usage, directory] = await Promise.all([
    readMobileProviderUsageLimits(transport, { refresh }),
    // Names are a nicety: without them an account keeps a neutral label.
    fetchMobileProviderCatalog(transport)
      .then(normalizeMobileProviderDirectory)
      .catch(() => []),
  ]);
  if (usage.status !== "read") return usage;
  return {
    status: "read",
    accounts: mobileUsageAccounts(usage.snapshot, Date.now()),
    refreshedAt: usage.snapshot.refreshedAt,
    names: new Map(
      directory.map((entry) => [
        entry.providerInstanceId,
        { displayName: entry.displayName, driverKind: entry.driverKind },
      ]),
    ),
  };
}

/**
 * Reads one paired computer and, when it is the acting hub, its connected
 * members. Members in `skipMemberIds` (paired with the phone directly) are
 * left out, as are ones an earlier computer already reported.
 */
export async function readPairedComputerUsage(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly hostLabel: string;
  readonly refresh: boolean;
  readonly skipMemberIds: ReadonlySet<string>;
}): Promise<PairedComputerUsageRead> {
  if (input.transport === undefined) {
    return { usage: { status: "unavailable", message: MOBILE_COPY.usageUnreachable } };
  }
  const [usage, hubRead] = await Promise.all([
    readComputerUsage(input.transport, input.refresh),
    readMobileHubMembersUsage(input.transport).catch(() => undefined),
  ]);
  if (hubRead?.status !== "read") return { usage };
  const now = Date.now();
  const spokes: HubSpokeUsageEntry[] = [];
  for (const member of hubRead.members) {
    if (input.skipMemberIds.has(member.memberId)) continue;
    const spokeUsage: ComputerUsage =
      member.freshness === "refused"
        ? { status: "refused" }
        : member.limits === undefined
          ? { status: "unavailable", message: MOBILE_COPY.usageUnreachable }
          : {
              status: "read",
              accounts: mobileUsageAccounts(member.limits, now),
              refreshedAt: member.limits.refreshedAt,
              names: new Map(
                (member.providers ?? []).map((provider) => [
                  provider.id,
                  { displayName: provider.displayName, driverKind: provider.driverKind },
                ]),
              ),
            };
    spokes.push({
      memberId: member.memberId,
      label: member.name,
      viaLabel: input.hostLabel,
      stale: member.freshness === "stale",
      usage: spokeUsage,
    });
  }
  return { usage, spokes };
}

/** A hub member's section title on the Usage screen and in the widget. */
export function hubSpokeLabel(spoke: Pick<HubSpokeUsageEntry, "label" | "viaLabel">): string {
  return t`${spoke.label} · via ${spoke.viaLabel}`;
}
