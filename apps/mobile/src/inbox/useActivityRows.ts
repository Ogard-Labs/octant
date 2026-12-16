import { useMemo } from "react";
import { useMobileSession } from "../session/MobileSessionContext";
import { useMobileThreads } from "./MobileThreadsContext";
import { activityViews, collectionRows } from "./threadCollections";
import { useThreadViews } from "./useThreadViews";

export function useActivityRows(collectionId: string | undefined) {
  const { transports, health, hosts } = useMobileSession();
  const { currentLists } = useMobileThreads();
  const { byHost, collections, focus } = useThreadViews();
  const choices = useMemo(() => activityViews(byHost, collections), [byHost, collections]);
  const collection = choices.find((c) => c.id === collectionId);
  const computers = useMemo(() => {
    const profile = focus.collection;
    return hosts.filter(
      (h) =>
        focus.ready &&
        (!focus.collectionId || profile?.members.some((m) => m.hostId === h.hostId)) &&
        (collectionId === undefined || collection?.members.some((m) => m.hostId === h.hostId)),
    );
  }, [hosts, focus.ready, focus.collectionId, focus.collection, collectionId, collection]);
  const current = useMemo(
    () =>
      new Set(
        transports
          .filter(
            (t) =>
              currentLists.has(t) &&
              health.some((h) => h.hostId === t.hostId && h.kind === "ready") &&
              computers.some((h) => h.hostId === t.hostId),
          )
          .map((t) => t.hostId),
      ),
    [transports, currentLists, health, computers],
  );
  const scoped = useMemo(
    () =>
      collectionId === undefined ? focus.rows : collectionRows(focus.rows, collection, byHost),
    [collectionId, focus.rows, collection, byHost],
  );
  return { rows: scoped, current, collection, choices, computers };
}
