import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { AppState } from "react-native";
import { changedRows, type ReadingPositions, type MarkedRow } from "./readingPositions";
import type { LoadEarlierState } from "./LoadEarlier";
import type { TranscriptListRef } from "./transcriptListShape";

interface ReadingInput {
  readonly thread: string;
  readonly positions: ReadingPositions;
  readonly rows: ReadonlyArray<MarkedRow>;
  readonly list: RefObject<TranscriptListRef | null>;
  /** What stands over the list's head, which a turn shown from its start must clear. */
  readonly listTop: { readonly current: number };
  readonly earlier: { readonly state: LoadEarlierState; readonly onLoad: () => void } | undefined;
  readonly visible: boolean;
  readonly live: boolean;
  readonly held: boolean;
  readonly focused: boolean;
  /** The person asked for less movement, so a jump lands without travelling. */
  readonly reduceMotion: boolean;
}

/** A search, notification or explicit jump always wins over a pending restore. */
export function useThreadReading(input: ReadingInput) {
  const { thread, positions, rows, list, listTop, earlier, visible, live, focused } = input;
  const open = () => ({
    thread,
    pending: positions.restoring(),
    before: positions.latest(thread),
    place: positions.read(thread),
    previewed: false,
    restored: false,
    changes: [] as ReadonlyArray<MarkedRow>,
    dismissed: focused,
  });
  const [visit, setVisit] = useState(open);
  const [awayFromEnd, setAwayFromEnd] = useState(false);
  const paging = useRef<string | undefined>(undefined);
  const oldest = rows.find((row) => row.mark !== undefined)?.key;
  const keys = useMemo(
    () => new Set(rows.flatMap((row) => (row.mark === undefined ? [] : [row.key]))),
    [rows],
  );
  if (thread !== visit.thread) {
    setVisit(open());
    setAwayFromEnd(false);
  }
  const { before, place, restored, dismissed, pending } = visit;
  // A deep link can reach this screen before the secure store answers.
  // Never let the initial scroll replace the anchor we are still reading.
  useEffect(() => {
    if (!pending) return;
    let closed = false;
    void pending.then(() => {
      if (closed) return;
      setVisit((current) => ({
        ...current,
        pending: undefined,
        before: positions.latest(thread),
        place: positions.read(thread),
      }));
    });
    return () => {
      closed = true;
    };
  }, [pending, positions, thread]);
  const returning = !focused && !dismissed && (place !== undefined || before !== undefined);
  // Held rows may place the reader, but only a live page can establish
  // what changed, request missing pages or advance the reading position.
  const preview = input.held && !visit.previewed && place !== undefined && keys.has(place.rowKey);
  const restoring = !pending && returning && !restored && (live || preview);
  const dismiss = useCallback(() => {
    setVisit((current) => (current.dismissed ? current : { ...current, dismissed: true }));
  }, []);
  useEffect(() => {
    paging.current = undefined;
  }, [thread]);
  useEffect(() => {
    if (focused) dismiss();
  }, [dismiss, focused]);

  useEffect(() => {
    if (!restoring || !visible || !list.current) return;
    const target = place?.rowKey ?? before?.key;
    const found = rows.find((row) => row.key === target);
    if (live && !found && earlier !== undefined && (target !== undefined || before === null)) {
      // Stop if the host sent an empty page, the read failed, or we have
      // passed the old window (a rewind can remove the saved row).
      const priorStart = place?.oldest ?? before?.oldest;
      if (earlier.state === "loading") return;
      if (
        earlier.state === "idle" &&
        oldest !== undefined &&
        paging.current !== oldest &&
        (priorStart === undefined || !keys.has(priorStart))
      ) {
        paging.current = oldest;
        earlier.onLoad();
        return;
      }
    }
    const newRows = live ? changedRows(rows, before) : [];
    if (found && (place !== undefined || newRows.length > 0)) {
      // At the previous end, put the old reply just above the new ones.
      // For a turn that finished in place, reveal its result from the start.
      const atOldEnd = place === undefined && newRows[0]?.key !== found.key;
      if (!visit.previewed)
        void list.current.scrollToKey({
          key: found.key,
          viewPosition: atOldEnd ? 1 : 0,
          viewOffset: place === undefined ? (atOldEnd ? 0 : listTop.current) : -place.offset,
          animated: false,
        });
      setAwayFromEnd(true);
    } else {
      if (live) positions.keep(thread, undefined);
      void list.current.scrollToEnd({ animated: false });
    }
    setVisit((current) => ({
      ...current,
      previewed: !live,
      restored: live,
      changes: newRows.map(({ key, mark }) => ({ key, ...(mark === undefined ? {} : { mark }) })),
    }));
  }, [
    before,
    earlier,
    keys,
    list,
    listTop,
    live,
    oldest,
    place,
    positions,
    restoring,
    rows,
    thread,
    visible,
    visit.previewed,
  ]);

  // A hidden page and a search result have no say in how far the person
  // has read. While reading back, leave arriving turns for the next visit.
  const canRecord = live && visible && !focused && !restoring && !pending;
  useEffect(() => {
    if (!canRecord || awayFromEnd || AppState.currentState === "background") return;
    const latest = rows.findLast((row) => row.mark !== undefined);
    positions.note(
      thread,
      latest?.mark === undefined
        ? null
        : {
            key: latest.key,
            oldest,
            ...latest.mark,
          },
    );
  }, [awayFromEnd, canRecord, oldest, positions, rows, thread]);

  const noteScroll = () => {
    if (!list.current || !visible || restoring) return;
    const following = list.current.getState().isWithinMaintainScrollAtEndThreshold;
    setAwayFromEnd(!following);
    if (!canRecord || AppState.currentState === "background") return;
    if (following) positions.keep(thread, undefined);
    else {
      const anchor = list.current.anchorVisibleContent({ hold: false });
      if (anchor && Number.isFinite(anchor.offset) && keys.has(anchor.key))
        positions.keep(thread, { rowKey: anchor.key, offset: anchor.offset, oldest });
    }
  };
  const latest = () => {
    dismiss();
    setAwayFromEnd(false);
    if (canRecord) positions.keep(thread, undefined);
    void list.current?.scrollToEnd({ animated: !input.reduceMotion });
  };
  return {
    awayFromEnd,
    restoring: restoring || (returning && !restored && rows.length === 0),
    noteScroll,
    latest,
    dismiss,
    changes:
      returning && restored && live && visible
        ? visit.changes.filter((row) => keys.has(row.key))
        : undefined,
  };
}
