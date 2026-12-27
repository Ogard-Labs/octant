import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet } from "react-native";
import {
  askRemoteSessionStanding,
  readMobileThreadPage,
  type MobileInboxRow,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { MOBILE_COPY } from "../copy";
import { space } from "../../design-system";
import { PageScroll } from "../navigation/pageScroll";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { useMobileSession } from "../session/MobileSessionContext";
import { EmptyPlace } from "../ui/EmptyPlace";
import { ListRow } from "../ui/NativeChrome";
import { SkeletonRows } from "../ui/SkeletonRows";
import { useMobileThreadActions } from "./MobileThreadsContext";
import { ThreadGroup } from "./ThreadGroup";
import { runsOnSeveralComputers } from "./threadRowPresentation";
import { visibleThreadRows } from "./threadRowReuse";

/** Whether a computer's archive is this phone's to read, as far as it has said. */
type ArchiveReach =
  | { readonly kind: "person"; readonly transport: MobileRemoteTransport }
  | { readonly kind: "narrower" }
  | { readonly kind: "unanswered" };

/**
 * The threads each computer has archived, newest first, a page at a time. They
 * are read on request and never kept: the archive is the computer's to hold.
 */
export function ArchivedThreadsScreen(props: {
  readonly onOpenThread: (row: MobileInboxRow) => void;
}) {
  const { transports } = useMobileSession();
  const { lastStanding, noteStanding, knownToolsOff } = useMobileThreadActions();
  // Only a computer whose session acts as the person lists its archive; a
  // ref so a standing noted later does not read the screen again.
  const standing = useRef(lastStanding);
  useEffect(() => {
    standing.current = lastStanding;
  }, [lastStanding]);
  const [loadedRows, setRows] = useState<ReadonlyArray<MobileInboxRow>>([]);
  // A narrower session must stop showing a private title even if the same
  // archive stays on screen with no further request to the computer.
  const rows = visibleThreadRows(
    loadedRows,
    knownToolsOff,
    (hostId) => lastStanding(hostId)?.actsAsHostPerson === true,
  );
  // The next page's cursor for each computer that still has one.
  const [cursors, setCursors] = useState<ReadonlyMap<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  // A computer that could not be read; with no rows, the screen says so
  // instead of saying nothing is archived.
  const [unread, setUnread] = useState(false);

  // A computer the phone has not heard from, such as one just paired, says
  // here whether the phone acts as its person; until then it showed an empty
  // archive. One that does not answer could not be read: skipping it said
  // nothing was archived and offered no Try again.
  const reachOf = useCallback(
    async (transport: MobileRemoteTransport): Promise<ArchiveReach> => {
      const known = standing.current(transport.hostId);
      if (known !== undefined) {
        return known.actsAsHostPerson ? { kind: "person", transport } : { kind: "narrower" };
      }
      const answer = await askRemoteSessionStanding(transport);
      if (!answer.answered) return { kind: "unanswered" };
      noteStanding(transport.hostId, answer.standing);
      return answer.standing.actsAsHostPerson
        ? { kind: "person", transport }
        : { kind: "narrower" };
    },
    [noteStanding],
  );

  const read = useCallback(
    async (from: ReadonlyMap<string, string> | undefined, signal: AbortSignal) => {
      setLoading(true);
      // The first read asks every person computer; "Load more" asks only the
      // computers that still hold a further page, so one whose archive ended
      // or whose first read failed is not read from the start again.
      const reaches = from === undefined ? await Promise.all(transports.map(reachOf)) : [];
      const asked =
        from === undefined
          ? reaches.flatMap((reach) => (reach.kind === "person" ? [reach.transport] : []))
          : transports.filter((transport) => from.has(String(transport.hostId)));
      if (signal.aborted) return;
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
      setUnread(
        reaches.some((reach) => reach.kind === "unanswered") ||
          pages.some((entry) => entry === undefined),
      );
      // A first page starts the list over; a further page adds to it.
      setRows((current) => {
        const keyOf = (row: MobileInboxRow) => `${row.hostId}:${row.mode}:${row.threadId}`;
        const seen = new Set(from === undefined ? [] : current.map(keyOf));
        const loaded = pages
          .flatMap((entry) => entry?.page.rows ?? [])
          .filter((row) => !seen.has(keyOf(row)));
        return [...(from === undefined ? [] : current), ...loaded].sort((a, b) =>
          a.freshness < b.freshness ? 1 : a.freshness > b.freshness ? -1 : 0,
        );
      });
      setCursors((current) => {
        const next = new Map(from === undefined ? [] : current);
        for (const entry of pages) {
          if (entry === undefined) continue;
          if (entry.page.next === undefined) next.delete(entry.hostId);
          else next.set(entry.hostId, entry.page.next);
        }
        return next;
      });
      setLoading(false);
    },
    [reachOf, transports],
  );

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setRows([]);
    setCursors(new Map());
    setUnread(false);
    void read(undefined, controller.signal);
    return () => controller.abort();
  }, [attempt, read]);

  const loadMore = useCallback(() => {
    void read(cursors, new AbortController().signal);
  }, [cursors, read]);
  // A row's action changed what the computer archives (Unarchive took a thread
  // out, Rename gave one a new title and version), so the archive is read
  // again from its newest page; the rows shown stay until it answers.
  const readAgain = useCallback(() => {
    void read(undefined, new AbortController().signal);
  }, [read]);

  const styles = useMemo(
    () => StyleSheet.create({ content: { paddingTop: space.sm, paddingBottom: space.xl } }),
    [],
  );
  return (
    <ScreenBody style={{ flex: 1 }} testID="mobile-archived-threads">
      <ScreenHeader title={MOBILE_COPY.archivedThreads} />
      <PageScroll contentContainerStyle={styles.content}>
        {loading && rows.length === 0 ? <SkeletonRows /> : null}
        {!loading && rows.length === 0 && !unread ? (
          <EmptyPlace icon="folder-outline" text={MOBILE_COPY.archivedNone} />
        ) : null}
        {!loading && rows.length === 0 && unread ? (
          <>
            <EmptyPlace icon="alert-circle-outline" text={MOBILE_COPY.archivedUnread} />
            <ListRow
              icon="refresh-outline"
              label={MOBILE_COPY.archivedTryAgain}
              last
              onPress={() => setAttempt((count) => count + 1)}
              testID="mobile-archived-try-again"
            />
          </>
        ) : null}
        {rows.length > 0 ? (
          <ThreadGroup
            namesComputer={runsOnSeveralComputers(rows)}
            onChanged={readAgain}
            onOpen={props.onOpenThread}
            rows={rows}
            testID="mobile-archived-list"
          />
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
      </PageScroll>
    </ScreenBody>
  );
}
