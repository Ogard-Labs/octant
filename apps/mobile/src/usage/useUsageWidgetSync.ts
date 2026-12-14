import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { readUsageForWidget, type UsageWidgetPublisher } from "./usageWidget";

interface PairedHost {
  readonly hostId: string;
  readonly label: string;
}

/**
 * Refreshes the usage widget when the app comes back to the foreground, and
 * drops a computer's rows as soon as it leaves the phone. Both only read: the
 * Usage screen writes on open and on pull to refresh itself.
 */
export function useUsageWidgetSync(input: {
  readonly enabled: boolean;
  readonly hosts: ReadonlyArray<PairedHost>;
  readonly hostsLoaded: boolean;
  readonly transportForHost: (hostId: string) => MobileRemoteTransport | undefined;
  readonly publisher: UsageWidgetPublisher;
}): void {
  const { enabled, hosts, hostsLoaded, publisher, transportForHost } = input;
  const latest = useRef({ hosts, transportForHost });
  latest.current = { hosts, transportForHost };
  const seenHostIds = useRef<ReadonlySet<string> | undefined>(undefined);

  useEffect(() => {
    if (!enabled || !hostsLoaded || !publisher.supported) return;
    const current = new Set(hosts.map((host) => host.hostId));
    const previous = seenHostIds.current;
    seenHostIds.current = current;
    if (previous === undefined) return;
    const removed = [...previous].filter((hostId) => !current.has(hostId));
    if (removed.length > 0) void publisher.dropHosts(removed);
  }, [enabled, hosts, hostsLoaded, publisher]);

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
        await publisher.publish({ hostIds: paired.map((host) => host.hostId), reads });
      })();
    });
    return () => subscription.remove();
  }, [enabled, publisher]);
}
