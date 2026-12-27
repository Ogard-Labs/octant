import { createContext, useContext, useCallback, useEffect, useMemo, useState } from "react";
import {
  MobileInboxFailure,
  readMobileThreadViews,
  saveMobileThreadViews,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { MobileThreadViews } from "@octant/contracts";
import { usePolledResource } from "../runtime/usePolledResource";
import { useMobileSession } from "../session/MobileSessionContext";
import { useMobileThreadActions } from "./MobileThreadsContext";
import { useThreadCollections } from "./useThreadCollections";
import { useFocusProfiles } from "./useFocusProfiles";
import { t } from "../language/translate";

const EMPTY: MobileThreadViews = { filters: [], hidden: { activity: [], projects: [] } };

/** A saved filter only names Projects on the computer that owns it. */
export type SavedThreadFilter = MobileThreadViews["filters"][number];

export const ThreadViewsContext = createContext<
  ReturnType<typeof usePairedThreadViews> | undefined
>(undefined);

export function useThreadViews() {
  const views = useContext(ThreadViewsContext);
  if (views === undefined) throw new Error("Thread views need the mobile session");
  return views;
}

export function usePairedThreadViews() {
  const { transports, hosts, health, environment } = useMobileSession();
  const { lastStanding } = useMobileThreadActions();
  const demo = environment.kind === "mock" && environment.offlineDemo;
  const [confirmed, setConfirmed] = useState<ReadonlyMap<MobileRemoteTransport, MobileThreadViews>>(
    new Map(),
  );
  // A new pairing can have the same host ID but different rights. Only use
  // answers from the transport that is still paired and acts as its person.
  const key = transports
    .filter(({ hostId }) => {
      const standing = lastStanding(hostId);
      return (
        demo ||
        (standing?.actsAsHostPerson === true &&
          standing.accessLevel !== "read-only" &&
          health.some((entry) => entry.hostId === hostId && entry.kind === "ready"))
      );
    })
    .map((t) => t.hostId)
    .join(",");
  // Keep the polling callback stable when unrelated session data changes.
  const eligible = useMemo(() => {
    const ids = new Set(key.split(","));
    return transports.filter((t) => ids.has(t.hostId));
  }, [transports, key]);
  const load = useCallback(
    () =>
      Promise.all(
        eligible.map(async (transport) => {
          try {
            return { transport, views: await readMobileThreadViews(transport) };
          } catch (error) {
            // A temporary outage must not widen an active Project filter. A
            // refused or incompatible answer invalidates this pairing's copy.
            const clear =
              error instanceof MobileInboxFailure &&
              (error.category === "rejected" || error.category === "incompatible");
            return { transport, views: clear ? null : undefined };
          }
        }),
      ),
    [eligible],
  );
  const { value, reload } = usePolledResource(load, {
    enabled: !demo && eligible.length > 0,
    intervalMs: 60_000,
  });
  useEffect(() => {
    setConfirmed((current) => {
      const next = new Map(current);
      for (const transport of current.keys())
        if (!eligible.includes(transport)) next.delete(transport);
      for (const { transport, views } of value ?? []) {
        if (!eligible.includes(transport)) continue;
        if (views === null) next.delete(transport);
        else if (views !== undefined) next.set(transport, views);
      }
      return next;
    });
  }, [value, eligible]);
  const byHost = useMemo(() => {
    const views = new Map<string, MobileThreadViews>();
    for (const transport of eligible) {
      const answer = confirmed.get(transport) ?? (demo ? EMPTY : undefined);
      if (answer) views.set(transport.hostId, answer);
    }
    return views;
  }, [demo, eligible, confirmed]);
  const sources = eligible.map((transport) => ({
    transport,
    label: hosts.find((h) => h.hostId === transport.hostId)?.label ?? t("Computer"),
    views: byHost.get(transport.hostId),
  }));
  async function save(
    transport: MobileRemoteTransport,
    previous: MobileThreadViews,
    next: MobileThreadViews,
  ) {
    try {
      const saved = demo ? next : await saveMobileThreadViews(transport, previous, next);
      setConfirmed((current) => new Map(current).set(transport, saved));
    } finally {
      if (!demo) void reload();
    }
  }
  const collections = useThreadCollections();
  const focus = useFocusProfiles(collections.collections, byHost);
  return {
    focus,
    ...collections,
    sources,
    byHost,
    save,
    reload,
    demo,
    loading: !demo && value === undefined,
  };
}
