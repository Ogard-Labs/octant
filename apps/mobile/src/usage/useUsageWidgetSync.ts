import { useCallback, useEffect, useRef } from "react";
import { AppState } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { MobileHostRegistration } from "../hosts/HostRegistry";
import type { MobileHostHealth } from "../session/MobileHostSessionHub";
import { readUsageForWidget, type UsageWidgetPublisher } from "./usageWidget";

type PairedHost = Pick<MobileHostRegistration, "hostId" | "label" | "keyId" | "hostKeyFingerprint">;

function samePairing(a: PairedHost, b: PairedHost | undefined): boolean {
  return (
    b !== undefined &&
    a.hostId === b.hostId &&
    a.keyId === b.keyId &&
    a.hostKeyFingerprint === b.hostKeyFingerprint
  );
}

/**
 * Refreshes the usage widget when the app comes back to the foreground or is
 * unlocked, and drops a computer's rows as soon as it leaves the phone or
 * revokes it, as the Agent Activity widget does. Both only read: the Usage
 * screen writes on open and on pull to refresh itself.
 */
export function useUsageWidgetSync(input: {
  readonly enabled: boolean;
  readonly hosts: ReadonlyArray<PairedHost>;
  readonly hostsLoaded: boolean;
  readonly health: ReadonlyArray<Pick<MobileHostHealth, "hostId" | "kind">>;
  readonly transportForHost: (hostId: string) => MobileRemoteTransport | undefined;
  readonly publisher: UsageWidgetPublisher;
}): void {
  const { enabled, health, hosts, hostsLoaded, publisher, transportForHost } = input;
  const unauthorized = new Set(
    health.filter((entry) => entry.kind === "unauthorized").map((entry) => entry.hostId),
  );
  const latest = useRef({ hosts, transportForHost, unauthorized });
  latest.current = { hosts, transportForHost, unauthorized };
  const seenHosts = useRef<ReadonlyArray<PairedHost>>([]);
  const generation = useRef(0);
  const droppedUnauthorized = useRef<ReadonlySet<string>>(new Set());
  const unauthorizedKey = [...unauthorized].sort().join("\n");

  useEffect(() => {
    if (!enabled || !hostsLoaded || !publisher.supported) return;
    const current = new Map(hosts.map((host) => [host.hostId, host]));
    const removed = seenHosts.current
      .filter((host) => !samePairing(host, current.get(host.hostId)))
      .map((host) => host.hostId);
    seenHosts.current = hosts;
    const { unauthorized: revokedNow } = latest.current;
    const revoked = [...revokedNow].filter((hostId) => !droppedUnauthorized.current.has(hostId));
    droppedUnauthorized.current = revokedNow;
    const gone = [...removed, ...revoked];
    if (gone.length > 0) void publisher.dropHosts(gone);
  }, [enabled, hosts, hostsLoaded, publisher, unauthorizedKey]);

  const readAndPublish = useCallback(async () => {
    const read = ++generation.current;
    if (!(await publisher.isOn()) || generation.current !== read) return;
    const { hosts: paired, transportForHost: transport, unauthorized } = latest.current;
    const allowed = paired.filter((host) => !unauthorized.has(host.hostId));
    const reads = await readUsageForWidget({ hosts: allowed, transportForHost: transport });
    if (generation.current !== read) return;
    // A computer removed or revoked while the reads were out stays out.
    const { hosts: stillPaired, unauthorized: revoked } = latest.current;
    const originals = new Map(allowed.map((host) => [host.hostId, host]));
    const hostIds = stillPaired
      .filter((host) => !revoked.has(host.hostId) && samePairing(host, originals.get(host.hostId)))
      .map((host) => host.hostId);
    await publisher.publish({ hostIds, reads });
  }, [publisher]);

  useEffect(() => {
    if (!enabled || !publisher.supported) return;
    let previous: string | null = AppState.currentState ?? null;
    const subscription = AppState.addEventListener("change", (next) => {
      const cameBack = previous !== "active" && next === "active";
      previous = next;
      if (cameBack) void readAndPublish();
    });
    return () => {
      generation.current += 1;
      subscription.remove();
    };
  }, [enabled, publisher, readAndPublish]);

  // The vault unmounts this bridge whenever the app leaves the foreground and
  // mounts it again after unlock with the app already active, so the
  // transition above never fires for that return and the widget kept its old
  // figures. Each mount reads once instead, after every paired computer's
  // connection attempt has settled: one still connecting has no transport yet
  // and would be read as out of reach.
  const readSinceMount = useRef(false);
  useEffect(() => {
    if (readSinceMount.current) return;
    if (!enabled || !hostsLoaded || !publisher.supported || hosts.length === 0) return;
    if (AppState.currentState !== "active") return;
    const kinds = new Map(health.map((entry) => [entry.hostId, entry.kind]));
    const settled = hosts.every((host) => {
      const kind = kinds.get(host.hostId);
      return kind !== undefined && kind !== "idle" && kind !== "connecting";
    });
    if (!settled) return;
    readSinceMount.current = true;
    void readAndPublish();
  }, [enabled, health, hosts, hostsLoaded, publisher, readAndPublish]);
}
