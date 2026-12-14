import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { MobileHostHealth } from "../session/MobileHostSessionHub";
import { readUsageForWidget, type UsageWidgetPublisher } from "./usageWidget";

interface PairedHost {
  readonly hostId: string;
  readonly label: string;
}

/**
 * Refreshes the usage widget when the app comes back to the foreground, and
 * drops a computer's rows as soon as it leaves the phone or revokes it, as the
 * Agent Activity widget does. Both only read: the Usage screen writes on open
 * and on pull to refresh itself.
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
  const seenHostIds = useRef<ReadonlySet<string> | undefined>(undefined);
  const droppedUnauthorized = useRef<ReadonlySet<string>>(new Set());
  const unauthorizedKey = [...unauthorized].sort().join("\n");

  useEffect(() => {
    if (!enabled || !hostsLoaded || !publisher.supported) return;
    const current = new Set(hosts.map((host) => host.hostId));
    const previous = seenHostIds.current;
    seenHostIds.current = current;
    const removed = [...(previous ?? [])].filter((hostId) => !current.has(hostId));
    const { unauthorized: revokedNow } = latest.current;
    const revoked = [...revokedNow].filter((hostId) => !droppedUnauthorized.current.has(hostId));
    droppedUnauthorized.current = revokedNow;
    const gone = [...removed, ...revoked];
    if (gone.length > 0) void publisher.dropHosts(gone);
  }, [enabled, hosts, hostsLoaded, publisher, unauthorizedKey]);

  useEffect(() => {
    if (!enabled || !publisher.supported) return;
    let previous: string | null = AppState.currentState ?? null;
    const subscription = AppState.addEventListener("change", (next) => {
      const cameBack = previous !== "active" && next === "active";
      previous = next;
      if (!cameBack) return;
      void (async () => {
        if (!(await publisher.isOn())) return;
        const { hosts: paired, transportForHost: transport } = latest.current;
        const reads = await readUsageForWidget({ hosts: paired, transportForHost: transport });
        // A computer removed or revoked while the reads were out stays out.
        const { hosts: stillPaired, unauthorized: revoked } = latest.current;
        const hostIds = stillPaired
          .map((host) => host.hostId)
          .filter((hostId) => !revoked.has(hostId));
        await publisher.publish({ hostIds, reads });
      })();
    });
    return () => subscription.remove();
  }, [enabled, publisher]);
}
