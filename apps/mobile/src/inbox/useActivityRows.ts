import { useMemo } from "react";
import { useMobileSession } from "../session/MobileSessionContext";
import { useMobileThreads } from "./MobileThreadsContext";
import { collectionRows, memberView } from "./threadCollections";
import { useThreadViews } from "./useThreadViews";

export function useActivityRows(collectionId: string | undefined) {
  const { transports, health } = useMobileSession();
  const { rows, currentLists } = useMobileThreads();
  const { byHost, collections } = useThreadViews();
  const collection = collections.find((c) => c.id === collectionId);
  const members = collection?.members;
  const current = useMemo(
    () =>
      new Set(
        transports
          .filter(
            (t) =>
              currentLists.has(t) &&
              health.some((h) => h.hostId === t.hostId && h.kind === "ready") &&
              (collectionId === undefined ||
                members?.some((m) => m.hostId === t.hostId && memberView(m, byHost))),
          )
          .map((t) => t.hostId),
      ),
    [transports, currentLists, health, collectionId, members, byHost],
  );
  const scoped = useMemo(
    () => (collectionId === undefined ? rows : collectionRows(rows, collection, byHost)),
    [collectionId, rows, collection, byHost],
  );
  return { rows: scoped, current, collection };
}
