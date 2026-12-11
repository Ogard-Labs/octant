import { ProviderUsageLimitsSnapshot, decodeHostAnswer } from "@octant/contracts";
import type { ProviderInstance, ProviderUsageLimitsEntry } from "@octant/contracts";
import { decodeHostId, LOCAL_HOST_ID, type HostId } from "@octant/contracts/host";
import { isEnvironmentSelected, type EnvironmentSelection } from "./environmentSelection";
import {
  freshnessFromTransportState,
  type FederatedHostReadFreshness,
} from "./hostFederationMergedReads";
import type { ClientHostRegistry } from "./hostFederationRegistry";
import type {
  FederatedRemoteTransport,
  HostFederationTransports,
} from "./hostFederationTransports";
import { MobileInboxFailure } from "./mobileInboxClient";
import { fetchMobileProviderCatalog } from "./mobileProviderClient";
import { RemoteConnectionError } from "./remoteConnection";

export interface ProviderLimitAccount {
  readonly key: string;
  readonly hostId: HostId;
  readonly displayName: string;
  readonly driverKind: ProviderInstance["driverKind"];
  readonly entry: ProviderUsageLimitsEntry;
  readonly stale: boolean;
}

export interface PairedProviderLimits {
  readonly hostId: HostId;
  readonly hostDisplayName: string;
  readonly freshness: FederatedHostReadFreshness;
  readonly accounts: ReadonlyArray<ProviderLimitAccount>;
  /** Present when this computer's reading comes from a hub membership rather than direct pairing. */
  readonly through?: "hub";
}

export interface HubMemberUsageProviderSummary {
  readonly id: string;
  readonly displayName: string;
  readonly driverKind: ProviderInstance["driverKind"];
}

export interface HubMemberUsageSnapshotReading {
  readonly memberId: string;
  readonly name: string;
  readonly freshness: "ready" | "stale" | "refused" | "unavailable";
  readonly limits?: ProviderUsageLimitsSnapshot;
  readonly providers?: ReadonlyArray<HubMemberUsageProviderSummary>;
}

/** One view of the selected computers, with accounts still keyed by their owning computer. */
export function mergeProviderLimitAccounts(
  local: ReadonlyArray<ProviderLimitAccount>,
  paired: ReadonlyArray<PairedProviderLimits>,
  selection: EnvironmentSelection,
) {
  const localSelected =
    paired.length === 0 || isEnvironmentSelected(selection, String(LOCAL_HOST_ID));
  const shownHosts = paired.filter((host) => isEnvironmentSelected(selection, String(host.hostId)));
  return {
    localSelected,
    shownHosts,
    accounts: [...(localSelected ? local : []), ...shownHosts.flatMap((host) => host.accounts)],
  };
}

/** Instance IDs only identify an account on the computer that reported it. */
export function providerLimitAccounts(
  hostId: HostId,
  snapshot: ProviderUsageLimitsSnapshot | undefined,
  instances: ReadonlyArray<{
    readonly id: string;
    readonly displayName: string;
    readonly driverKind: ProviderInstance["driverKind"];
  }>,
  hostDisplayName?: string,
): ReadonlyArray<ProviderLimitAccount> {
  const names = new Map(instances.map((instance) => [String(instance.id), instance]));
  return (snapshot?.entries ?? []).flatMap((entry) => {
    const id = String(entry.providerInstanceId);
    const instance = names.get(id);
    return instance === undefined
      ? []
      : [
          {
            key: JSON.stringify([hostId, id]),
            hostId,
            displayName:
              hostDisplayName === undefined
                ? instance.displayName
                : `${instance.displayName} · ${hostDisplayName}`,
            driverKind: instance.driverKind,
            entry,
            stale: false,
          },
        ];
  });
}

async function readHostLimits(host: FederatedRemoteTransport) {
  const signal = AbortSignal.timeout(10_000);
  const transport: FederatedRemoteTransport = {
    hostId: host.hostId,
    authenticatedFetch: (request) => host.authenticatedFetch({ ...request, signal }),
  };
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: "/api/provider-usage-limits",
  });
  if (response.status === 401 || response.status === 403) return { status: "refused" } as const;
  if (!response.ok) return { status: "unavailable" } as const;
  const snapshot = decodeHostAnswer(ProviderUsageLimitsSnapshot)(await response.json());
  const instances =
    snapshot.entries.length === 0 ? [] : (await fetchMobileProviderCatalog(transport)).instances;
  return { status: "read", snapshot, instances } as const;
}

/**
 * Read each paired computer and connected hub member using its own authority
 * and keep stale readings only for the same pairing. When this computer is the
 * hub, `readHubMembersUsage` also reads spokes that granted Usage, and any
 * computer present in both sources is deduplicated cleanly by host id.
 */
export function createPairedProviderUsageLimits(options: {
  readonly registry: Pick<ClientHostRegistry, "list">;
  readonly transports: Pick<HostFederationTransports, "get" | "remoteTransportFor">;
  /** Optional hub-role reader (`GET /api/desktop/hub/usage`) for spokes that granted Usage. */
  readonly readHubMembersUsage?: () => Promise<ReadonlyArray<HubMemberUsageSnapshotReading>>;
}): () => Promise<ReadonlyArray<PairedProviderLimits>> {
  type CachedReading = {
    readonly pairing: string;
    readonly snapshot: ProviderUsageLimitsSnapshot;
    readonly instances: ReadonlyArray<Pick<ProviderInstance, "id" | "displayName" | "driverKind">>;
  };
  let cache = new Map<string, CachedReading>();
  let sequence = 0;
  return async () => {
    const request = ++sequence;
    const previous = cache;
    const next = new Map<string, CachedReading>();
    const registrations = (await options.registry.list()).filter(
      (host) => host.kind === "remote" && host.enabled,
    );
    const [directReadings, hubMemberReadings] = await Promise.all([
      Promise.all(
        registrations.map(async (registration): Promise<PairedProviderLimits> => {
          const { hostId, displayName: hostDisplayName, credential, through } = registration;
          const throughField = through === undefined ? {} : { through };
          const key = String(hostId);
          const pairing = JSON.stringify([
            registration.origin,
            credential?.keyId,
            credential?.credentialGeneration,
            credential?.hostKeyFingerprint,
          ]);
          const cached = previous.get(key);
          const slot = options.transports.get(hostId);
          let freshness =
            slot === undefined ? "unavailable" : freshnessFromTransportState(slot.state);
          const transport = options.transports.remoteTransportFor(hostId);
          if (transport !== undefined) {
            const observation = await readHostLimits(transport).catch((error: unknown) => ({
              status:
                (error instanceof RemoteConnectionError &&
                  (error.category === "unauthorized" || error.category === "host-changed")) ||
                (error instanceof MobileInboxFailure && error.category === "rejected")
                  ? ("refused" as const)
                  : ("unavailable" as const),
            }));
            if (observation.status === "read") {
              const { snapshot, instances } = observation;
              next.set(key, { pairing, snapshot, instances });
              return {
                hostId,
                hostDisplayName,
                freshness: "ready",
                accounts: providerLimitAccounts(hostId, snapshot, instances, hostDisplayName),
                ...throughField,
              };
            }
            freshness = observation.status === "refused" ? "unauthorized" : "unavailable";
          }
          if (freshness === "ready") freshness = "unavailable";
          if (
            freshness === "unauthorized" ||
            freshness === "incompatible" ||
            cached?.pairing !== pairing
          ) {
            return { hostId, hostDisplayName, freshness, accounts: [], ...throughField };
          }
          next.set(key, cached);
          return {
            hostId,
            hostDisplayName,
            freshness: "stale",
            accounts: providerLimitAccounts(
              hostId,
              cached.snapshot,
              cached.instances,
              hostDisplayName,
            ).map((account) => ({ ...account, stale: true })),
            ...throughField,
          };
        }),
      ),
      options.readHubMembersUsage === undefined
        ? Promise.resolve<ReadonlyArray<HubMemberUsageSnapshotReading>>([])
        : options.readHubMembersUsage().catch(() => []),
    ]);
    if (request === sequence) cache = next;
    const hubLimits: ReadonlyArray<PairedProviderLimits> = hubMemberReadings.map((member) => {
      const hostId = decodeHostId(member.memberId);
      const freshness: FederatedHostReadFreshness =
        member.freshness === "refused" ? "unauthorized" : member.freshness;
      const accounts =
        (freshness === "ready" || freshness === "stale") && member.limits !== undefined
          ? providerLimitAccounts(hostId, member.limits, member.providers ?? [], member.name).map(
              (account) => (freshness === "stale" ? { ...account, stale: true } : account),
            )
          : [];
      return {
        hostId,
        hostDisplayName: member.name,
        freshness,
        accounts,
        through: "hub",
      };
    });
    return deduplicateHostReadings(directReadings, hubLimits);
  };
}

function freshnessRank(host: PairedProviderLimits): number {
  switch (host.freshness) {
    case "ready":
      return 4;
    case "stale":
      return 3;
    case "connecting":
      return 2;
    case "unavailable":
      return 1;
    case "unauthorized":
    case "incompatible":
      return 0;
  }
}

/**
 * Combines directly paired / federated host readings with hub-role spoke
 * readings so a computer reachable through both appears once, preferring the
 * live reading over a refusal or stale fallback.
 */
function deduplicateHostReadings(
  federated: ReadonlyArray<PairedProviderLimits>,
  hubMembers: ReadonlyArray<PairedProviderLimits>,
): ReadonlyArray<PairedProviderLimits> {
  if (hubMembers.length === 0) return federated;
  const merged = new Map<string, PairedProviderLimits>();
  const order: string[] = [];
  const consider = (candidate: PairedProviderLimits) => {
    const key = String(candidate.hostId);
    const existing = merged.get(key);
    if (existing === undefined) {
      merged.set(key, candidate);
      order.push(key);
      return;
    }
    const existingRank = freshnessRank(existing);
    const candidateRank = freshnessRank(candidate);
    if (
      candidateRank > existingRank ||
      (candidateRank === existingRank && candidate.accounts.length > existing.accounts.length)
    ) {
      merged.set(key, candidate);
    }
  };
  for (const host of federated) consider(host);
  for (const host of hubMembers) consider(host);
  return order.flatMap((key) => {
    const entry = merged.get(key);
    return entry === undefined ? [] : [entry];
  });
}
