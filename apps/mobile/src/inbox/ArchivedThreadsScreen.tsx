import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { readMobileThreadPage, type MobileInboxRow } from "@octant/client-runtime";
import { MOBILE_COPY } from "../copy";
import { space } from "../../design-system";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { useMobileSession } from "../session/MobileSessionContext";
import { EmptyPlace } from "../ui/EmptyPlace";
import { ListRow } from "../ui/NativeChrome";
import { SkeletonRows } from "../ui/SkeletonRows";
import { useMobileThreadActions } from "./MobileThreadsContext";
import { ThreadGroup } from "./ThreadGroup";

/**
 * The threads each computer has archived, newest first, a page at a time. They
 * are read on request and never kept: the archive is the computer's to hold.
 */
export function ArchivedThreadsScreen(props: {
  readonly onOpenThread: (row: MobileInboxRow) => void;
}) {
  const { transports } = useMobileSession();
  const { lastStanding } = useMobileThreadActions();
  // Only a computer whose session acts as the person lists its archive; a
  // ref so a standing noted later does not read the screen again.
  const standing = useRef(lastStanding);
  useEffect(() => {
    standing.current = lastStanding;
  }, [lastStanding]);
  const [rows, setRows] = useState<ReadonlyArray<MobileInboxRow>>([]);
  // The next page's cursor for each computer that still has one.
  const [cursors, setCursors] = useState<ReadonlyMap<string, string>>(new Map());
  const [loading, setLoading] = useState(true);

  const read = useCallback(
    async (from: ReadonlyMap<string, string> | undefined, signal: AbortSignal) => {
      setLoading(true);
      // The first read asks every person computer; "Load more" asks only the
      // computers that still hold a further page, so one whose archive ended
      // or whose first read failed is not read from the start again.
      const asked = transports.filter((transport) =>
        from === undefined
          ? standing.current(transport.hostId)?.actsAsHostPerson === true
          : from.has(String(transport.hostId)),
      );
      const pages = await Promise.all(
        asked.map(async (transport) => {
          const hostId = String(transport.hostId);
          try {
            const before = from?.get(hostId);
            return {
              hostId,
              page: await readMobileThreadPage(transport, {
                shelf: "archived",
                signal,
                ...(before === undefined ? {} : { before }),
              }),
            };
          } catch {
            // A computer that cannot answer shows nothing here; the others do.
            return undefined;
          }
        }),
      );
      if (signal.aborted) return;
      setRows((current) => {
        const keyOf = (row: MobileInboxRow) => `${row.hostId}:${row.mode}:${row.threadId}`;
        const seen = new Set(current.map(keyOf));
        const loaded = pages
          .flatMap((entry) => entry?.page.rows ?? [])
          .filter((row) => !seen.has(keyOf(row)));
        return [...current, ...loaded].sort((a, b) => (a.freshness < b.freshness ? 1 : -1));
      });
      setCursors((current) => {
        const next = new Map(current);
        for (const entry of pages) {
          if (entry === undefined) continue;
          if (entry.page.next === undefined) next.delete(entry.hostId);
          else next.set(entry.hostId, entry.page.next);
        }
        return next;
      });
      setLoading(false);
    },
    [transports],
  );

  useEffect(() => {
    const controller = new AbortController();
    setRows([]);
    setCursors(new Map());
    void read(undefined, controller.signal);
    return () => controller.abort();
  }, [read]);

  const loadMore = useCallback(() => {
    void read(cursors, new AbortController().signal);
  }, [cursors, read]);

  const styles = useMemo(
    () => StyleSheet.create({ content: { paddingTop: space.sm, paddingBottom: space.xl } }),
    [],
  );
  return (
    <ScreenBody style={{ flex: 1 }} testID="mobile-archived-threads">
      <ScreenHeader title={MOBILE_COPY.archivedThreads} />
      <ScrollView contentContainerStyle={styles.content}>
        {loading && rows.length === 0 ? <SkeletonRows /> : null}
        {!loading && rows.length === 0 ? (
          <EmptyPlace icon="folder-outline" text={MOBILE_COPY.archivedNone} />
        ) : null}
        {rows.length > 0 ? (
          <ThreadGroup onOpen={props.onOpenThread} rows={rows} testID="mobile-archived-list" />
        ) : null}
        {cursors.size > 0 ? (
          <ListRow
            disabled={loading}
            label={MOBILE_COPY.archivedMore}
            last
            onPress={loadMore}
            testID="mobile-archived-more"
          />
        ) : null}
      </ScrollView>
    </ScreenBody>
  );
}
