import {
  createPairedProviderUsageLimits,
  type HubMemberUsageProviderSummary,
  type HubMemberUsageSnapshotReading,
  type PairedProviderLimits,
} from "@octant/client-runtime/paired-provider-usage-limits";
import {
  ProviderDriverKind,
  ProviderUsageLimitsSnapshot,
  decodeHostAnswer,
} from "@octant/contracts";
import { Schema } from "effect";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHostFederationStack } from "../host/useHostFederationLifecycle";
import { getInjectedHostBridge, hubAdministrationOf } from "../shell/hostBridge";

const NO_PAIRED_LIMITS: ReadonlyArray<PairedProviderLimits> = [];
const EMPTY_REGISTRY = { list: async () => [] };
const EMPTY_TRANSPORTS = { get: () => undefined, remoteTransportFor: () => undefined };
const decodeSnapshot = decodeHostAnswer(ProviderUsageLimitsSnapshot);
const decodeDriverKind = Schema.decodeUnknownSync(ProviderDriverKind);

function parseHubMembersUsage(body: unknown): ReadonlyArray<HubMemberUsageSnapshotReading> {
  if (typeof body !== "object" || body === null) return [];
  const members = (body as { readonly members?: unknown }).members;
  if (!Array.isArray(members)) return [];
  const parsed: HubMemberUsageSnapshotReading[] = [];
  for (const item of members) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as {
      readonly memberId?: unknown;
      readonly through?: unknown;
      readonly name?: unknown;
      readonly freshness?: unknown;
      readonly limits?: unknown;
      readonly providers?: unknown;
    };
    if (typeof record.memberId !== "string" || typeof record.name !== "string") continue;
    if (
      record.freshness !== "ready" &&
      record.freshness !== "stale" &&
      record.freshness !== "refused" &&
      record.freshness !== "unavailable"
    ) {
      continue;
    }
    let limits: ProviderUsageLimitsSnapshot | undefined;
    if (record.limits !== undefined) {
      try {
        limits = decodeSnapshot(record.limits);
      } catch {
        limits = undefined;
      }
    }
    const providers: HubMemberUsageProviderSummary[] = [];
    if (Array.isArray(record.providers)) {
      for (const candidate of record.providers) {
        if (typeof candidate !== "object" || candidate === null) continue;
        const provider = candidate as {
          readonly id?: unknown;
          readonly displayName?: unknown;
          readonly driverKind?: unknown;
        };
        if (typeof provider.id !== "string" || typeof provider.displayName !== "string") continue;
        try {
          providers.push({
            id: provider.id,
            displayName: provider.displayName,
            driverKind: decodeDriverKind(provider.driverKind),
          });
        } catch {
          continue;
        }
      }
    }
    parsed.push({
      memberId: record.memberId,
      ...(record.through === "direct" ? { through: "direct" as const } : {}),
      name: record.name,
      freshness: record.freshness,
      ...(limits === undefined ? {} : { limits }),
      ...(providers.length === 0 ? {} : { providers }),
    });
  }
  return parsed;
}

export function usePairedProviderLimits(enabled: boolean) {
  const stack = useHostFederationStack();
  const hubAdministrationRequest =
    stack?.hubAdministrationRequest ??
    hubAdministrationOf(getInjectedHostBridge())?.hubAdministrationRequest;
  const read = useMemo(() => {
    if (!enabled || (stack === undefined && hubAdministrationRequest === undefined)) {
      return undefined;
    }
    const readHubMembersUsage =
      hubAdministrationRequest === undefined
        ? undefined
        : async (): Promise<ReadonlyArray<HubMemberUsageSnapshotReading>> => {
            const answer = await hubAdministrationRequest("usage");
            if (answer.status !== 200) return [];
            return parseHubMembersUsage(answer.body);
          };
    return createPairedProviderUsageLimits({
      registry: stack?.registry ?? EMPTY_REGISTRY,
      transports: stack?.transports ?? EMPTY_TRANSPORTS,
      ...(readHubMembersUsage === undefined ? {} : { readHubMembersUsage }),
    });
  }, [enabled, stack, hubAdministrationRequest]);
  const [reading, setReading] = useState<{
    readonly read: NonNullable<typeof read>;
    readonly hosts: ReadonlyArray<PairedProviderLimits>;
  }>();
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    if (read === undefined) return;
    const request = ++sequence.current;
    const hosts = await read().catch(() => []);
    if (request === sequence.current) setReading({ read, hosts });
  }, [read]);

  useEffect(() => {
    if (read === undefined) return;
    const unsubscribe = stack?.transports.subscribe(() => void refresh());
    void refresh();
    return () => {
      unsubscribe?.();
      sequence.current += 1;
    };
  }, [read, refresh, stack]);

  return {
    hosts: reading?.read === read ? (reading?.hosts ?? NO_PAIRED_LIMITS) : NO_PAIRED_LIMITS,
    refresh,
  };
}
