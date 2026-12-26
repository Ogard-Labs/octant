import { listMobileAutomations } from "@octant/client-runtime/mobile-automations-client";
import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { useMobileSession } from "../session/MobileSessionContext";
import type { MobileAutomation } from "./automationsPresentation";
import { hostAutomationsAfter, type HostAutomations } from "./automationReads";

/** The host's change feed does not carry automations; the page reads while it is in front. */
const REREAD_MS = 20_000;

/** Every connected computer's automations, read together and kept apart. */
export function useAutomationList() {
  const { hosts, transports } = useMobileSession();
  const [byHost, setByHost] = useState<ReadonlyMap<string, HostAutomations>>(() => new Map());
  const [refreshing, setRefreshing] = useState(false);
  const [settled, setSettled] = useState(false);
  // Only the newest read lands, so a slow one cannot undo a refresh.
  const reads = useRef(0);

  const load = useCallback(async () => {
    const read = (reads.current += 1);
    await Promise.all(
      transports.map(async (transport) => {
        const answer = await listMobileAutomations(transport);
        if (read !== reads.current) return;
        // A slow computer does not hold back one that has answered.
        setByHost((previous) => {
          const next = new Map(previous);
          next.set(
            transport.hostId,
            hostAutomationsAfter(transport.hostId, previous.get(transport.hostId), answer),
          );
          return next;
        });
      }),
    );
    if (read === reads.current) setSettled(true);
  }, [transports]);

  useFocusEffect(
    useCallback(() => {
      void load();
      const timer = setInterval(() => {
        if (AppState.currentState === "active") void load();
      }, REREAD_MS);
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") void load();
      });
      return () => {
        clearInterval(timer);
        subscription.remove();
      };
    }, [load]),
  );

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const connected = useMemo(
    () => new Set(transports.map((transport) => transport.hostId)),
    [transports],
  );
  const paired = useMemo(
    () => (hosts.length > 0 ? hosts.map((host) => String(host.hostId)) : [...connected]),
    [connected, hosts],
  );
  // A computer that was unpaired takes its automations with it.
  const answered = useMemo(
    () => [...byHost.values()].filter((host) => paired.includes(host.hostId)),
    [byHost, paired],
  );
  const automations = useMemo<ReadonlyArray<MobileAutomation>>(
    () => answered.flatMap(({ hostId, items }) => items.map((summary) => ({ hostId, summary }))),
    [answered],
  );
  return {
    automations,
    hosts: answered,
    /** Paired computers with no connection now. */
    away: paired.filter((hostId) => !connected.has(hostId)),
    paired,
    /** Nothing has been read yet, so an empty list says nothing. */
    loading: transports.length > 0 && !settled && answered.length === 0,
    refreshing,
    refresh,
    reload: load,
  };
}
