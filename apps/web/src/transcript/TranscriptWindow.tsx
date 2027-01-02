import { ResultSourceNotice, useResultQuoteScope } from "./ResultQuoteScope";
import { WorkspaceViewStateContext } from "../shell/workspaceViewState";
import type { ContextSubjectRef } from "@octant/contracts/context";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  useCallback,
  useContext,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import {
  CompactionDivider,
  placeCompactions,
  useCompactionReceipts,
} from "../context/CompactionDivider";
import { TranscriptOutputLimitNote } from "./outputLimitNote";
import { useTranscriptFindIndex } from "./useTranscriptFindIndex";
import { TranscriptFindBar } from "./TranscriptFindBar";
import { RevealHiddenStepsContext } from "./revealHiddenSteps";
import { TranscriptFindSeedContext } from "./transcriptFindSeed";
import { ThreadFindContext, useHostTurnMatches, type ThreadFindMode } from "./threadFind";
import { watchShortThread } from "./shortThread";
import { TranscriptOutline, type TranscriptOutlinePreview } from "./TranscriptOutline";
import { ArrowDown } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { transcriptScrollMemory } from "./transcriptScrollMemory";
import {
  clearTranscriptMatches,
  findTranscriptMatches,
  matchTarget,
  paintTranscriptMatches,
  revealTranscriptMatch,
} from "./transcriptFind";

/**
 * Windowed transcript rows.
 *
 * `content-visibility` still mounts every React row, so a long thread's memory
 * grows with scrollback. A hand-rolled variable-height virtualizer is a known
 * source of jump and overlap bugs. TanStack Virtual is MIT-licensed, measures
 * each row, and now owns the chat scroll contract (`anchorTo: "end"` plus
 * `followOnAppend`) so streaming sticks to the bottom until the reader scrolls
 * up.
 */
export interface TranscriptWindowProps<T> {
  readonly items: ReadonlyArray<T>;
  readonly itemKey: (item: T, index: number) => string;
  readonly renderItem: (item: T, index: number) => ReactNode;
  /**
   * What the thread places after a row inside the same measured row, such as
   * a Canvas the turn ending there wrote. Kept apart from `renderItem` so each
   * transcript's own row rendering stays as it is.
   */
  readonly afterItem?: (item: T, index: number) => ReactNode;
  /**
   * When a row happened. A transcript that passes it shows a divider where the
   * thread's session was compacted, from the host's journaled receipts.
   */
  readonly itemAt?: (item: T) => string | undefined;
  /** The thread whose compactions the dividers show; with `itemAt`, it turns them on. */
  readonly compactionSubject?: ContextSubjectRef;
  /** Identifies the thread so leaving and returning restores this scroll offset. */
  readonly restoreKey: string;
  /** The visible page is from a previous visit while the opening read runs. */
  readonly awaitingRefresh?: boolean;
  /** Identifies readable content in the trail before the thread has a first turn. */
  readonly emptyContentKey?: string;
  readonly estimateSize?: number;
  readonly overscan?: number;
  readonly gap?: number;
  readonly className?: string;
  readonly listClassName?: string;
  readonly listLabel?: string;
  readonly listRole?: "list";
  readonly listTag?: "div" | "ol";
  readonly itemTag?: "div" | "li";
  /** Bring a quoted delivery back into the loaded history. False means the source is unavailable. */
  readonly loadResultRow?: ((key: string) => boolean | Promise<boolean>) | undefined;
  readonly revealKey?: string;
  /**
   * The thread this list shows and the turns it holds, so Find can also count
   * the matches the host's index reports in turns that are not loaded and
   * bring one into view. Absent, or against a host that cannot answer, Find
   * counts only the rows this list holds.
   */
  readonly hostFind?: {
    readonly mode: ThreadFindMode;
    readonly threadId: string;
    /** The turn ids, as a search hit names them, of the turns whose rows are loaded. */
    readonly loadedTurns: ReadonlySet<string>;
  };
  /**
   * Called once the `revealKey` row has been brought into view, so the owner
   * can drop a one-time jump target instead of passing it on to a list that
   * mounts again later and would jump back to it.
   */
  readonly onRevealed?: (key: string) => void;
  /**
   * Keys that must stay mounted even when they leave the window. Chat uses this
   * for the turn being edited so the draft is not discarded by recycling.
   */
  readonly pinnedKeys?: ReadonlyArray<string>;
  /**
   * Chat, Work, and Code open at the end and follow new output there. `start`
   * opens a nonempty list at the top and stays there until the reader scrolls.
   */
  readonly align?: "start" | "end";
  /**
   * Whether an end-aligned list follows new output at the bottom. A run of
   * earlier rows the reader jumped to does not end at the newest output, so a
   * page arriving below it must not carry the reader to its end.
   */
  readonly followOutput?: boolean;
  /** Where to keep the reading position when extra status rows follow the reply. */
  readonly isMessage?: (item: T) => boolean;
  readonly role?: "log" | "region";
  readonly ariaLabel?: string;
  readonly lead?: ReactNode;
  readonly trail?: ReactNode;
  readonly style?: CSSProperties;
  /** Accessible name for a newly appended row, announced only on append. */
  readonly announceItem?: (item: T, index: number) => string;
  /**
   * Whether a row opens a turn. With `outlinePreview`, it draws the turn rail
   * beside the transcript: one mark per such row, which previews the turn and
   * jumps to it. Keep it stable; every row is asked again when it changes.
   */
  readonly outlineMarks?: (item: T) => boolean;
  /** What the mark on the row at `index` previews; read only while it shows. */
  readonly outlinePreview?: (items: ReadonlyArray<T>, index: number) => TranscriptOutlinePreview;
}

/** Frames a restored offset is applied for while the rows lay out before it can hold. */
const RESTORE_ATTEMPT_FRAMES = 30;

/** How close to the end still counts as following new output. Matches Chat's previous threshold. */
const FOLLOW_THRESHOLD_PX = 72;

const DEFAULT_ESTIMATE_SIZE = 96;
/**
 * The gutter beside the thread column the turn rail needs: its 12px inset, its
 * 24px widest mark and 12px clear before the text. In a narrower gutter the
 * rail would crowd or cover the first letters of every line, so it is left out.
 */
const OUTLINE_GUTTER_PX = 48;
/** How far below the frame's top a turn may start and still be the one being read. */
const OUTLINE_CURRENT_SLACK_PX = 32;
const DEFAULT_OVERSCAN = 8;

const ROW_FOCUSABLE =
  "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1'])";

export function TranscriptWindow<T>(props: TranscriptWindowProps<T>) {
  const estimateSize = props.estimateSize ?? DEFAULT_ESTIMATE_SIZE;
  const overscan = props.overscan ?? DEFAULT_OVERSCAN;
  const gap = props.gap ?? 0;
  const align = props.align ?? "end";
  const follows = align === "end" && props.followOutput !== false;
  const ListTag = props.listTag ?? "div";
  const ItemTag = props.itemTag ?? "div";
  const { itemAt } = props;
  // A turn already listed keeps its place while it moves on (a later attempt, a
  // status change), so the count alone would miss a compaction journaled in it.
  const rowsRevision = useMemo(() => {
    let latest = "";
    if (itemAt !== undefined) {
      for (const item of props.items) {
        const at = itemAt(item);
        if (at !== undefined && at > latest) latest = at;
      }
    }
    return `${props.items.length}:${latest}`;
  }, [itemAt, props.items]);
  const compactionReceipts = useCompactionReceipts(props.compactionSubject, rowsRevision);
  const compactionPlacement = useMemo(
    () =>
      itemAt === undefined || compactionReceipts.length === 0
        ? undefined
        : placeCompactions(props.items, compactionReceipts, itemAt),
    [compactionReceipts, itemAt, props.items],
  );
  const scrollElementRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLElement | null>(null);
  const findAnchorRef = useRef<HTMLDivElement>(null);
  const leadRef = useRef<HTMLDivElement>(null);
  const trailRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const [trailSize, setTrailSize] = useState(0);
  const [findActive, setFindActive] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  // Hold the chosen visual by id until the matching card has mounted. Its
  // position among the row's text and visual hits is only known then.
  const [findIndex, setFindIndex] = useState<number | { readonly visualId: string }>();
  const targetVisual = typeof findIndex === "object" ? findIndex.visualId : undefined;
  const [findRevealRequest, setFindRevealRequest] = useState(0);
  const measuredRowsRef = useRef(new WeakSet<HTMLElement>());
  const initiallyOpenDisclosuresRef = useRef(new WeakSet<HTMLDetailsElement>());
  const manuallyOpenDisclosuresRef = useRef(new WeakSet<HTMLDetailsElement>());
  const findInputRef = useRef<HTMLInputElement>(null);
  const revealAfterQueryRef = useRef(false);
  const revealedVisualRef = useRef<string | undefined>(undefined);
  const seed = useContext(TranscriptFindSeedContext);
  const findSeed = seed?.findText;
  const focusVisualId = seed?.focusVisualId;
  // The revealed row and seed last opened Find, so a render that repeats them
  // does not reopen a bar the person closed.
  const appliedFindSeedRef = useRef<string | undefined>(undefined);
  // The row a seeded Find starts from once its index is ready.
  const seedFromRowRef = useRef<number | undefined>(undefined);
  // Rows kept mounted for focus or an open disclosure, held by item key: an
  // index would name a different row once older history is prepended above it.
  const [stickyKeys, setStickyKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [liveMessage, setLiveMessage] = useState("");
  const liveCountRef = useRef(0);
  const lastScrollTopRef = useRef(0);
  // The frame's size when it was last laid out for: one that differs has been
  // resized and its rows not measured yet.
  const frameSizeRef = useRef("");
  const userDetachedRef = useRef(false);
  const programmaticScrollTargetRef = useRef<number | null>(null);
  const programmaticScrollRafRef = useRef<number | undefined>(undefined);
  const highlightsPaintedRef = useRef(false);
  // True while a following list has been scrolled away from its end; the
  // floating Jump to latest control shows only then.
  const [awayFromEnd, setAwayFromEnd] = useState(false);
  const [, drawAgain] = useReducer((count: number) => count + 1, 0);
  /** The line a press just opened or closed, held where it stood while the rows settle. */
  const pressHoldRef = useRef<PressHold | undefined>(undefined);
  // What had focus when Find opened, so closing the bar returns there.
  const findReturnFocusRef = useRef<HTMLElement | null>(null);
  const items = props.items;
  const itemKey = props.itemKey;
  const { outlineMarks, outlinePreview } = props;
  // The rows that open a turn, oldest first: the turn rail's marks.
  const outlineRows = useMemo(() => {
    if (outlineMarks === undefined || outlinePreview === undefined) return [];
    const rows: number[] = [];
    items.forEach((item, index) => {
      if (outlineMarks(item)) rows.push(index);
    });
    return rows;
  }, [items, outlineMarks, outlinePreview]);
  const outlineRowsRef = useRef(outlineRows);
  outlineRowsRef.current = outlineRows;
  const [outlineCurrent, setOutlineCurrent] = useState(0);
  // Whether the rail has a gutter to stand in and a thread longer than the
  // frame to move through; a thread that fits on screen needs no rail.
  const [outlineFits, setOutlineFits] = useState(false);
  const outlineSettleRef = useRef<RevealSettling | undefined>(undefined);
  // Matches the host's index reports in turns this list does not hold, oldest
  // turn first. Those before the loaded run's first match are older and come
  // first; those after its last match are newer and come last; stepping to one
  // brings its turn in. With no loaded match to place them by, they are older.
  const threadFindHost = useContext(ThreadFindContext);
  const hostFind = props.hostFind;
  const hostTurns = useHostTurnMatches(
    threadFindHost,
    hostFind,
    findQuery,
    findActive && findQuery !== "" && hostFind !== undefined,
  );
  const find = useTranscriptFindIndex(
    items,
    itemKey,
    findActive && findQuery !== "",
    findQuery,
    hostTurns.visuals,
    scrollElementRef,
  );
  const { olderHostTurns, newerHostTurns } = useMemo(() => {
    const loaded = (turn: string) => hostFind?.loadedTurns.has(turn) === true;
    const lastLoaded = hostTurns.turns.findLastIndex(loaded);
    return {
      olderHostTurns: hostTurns.turns.filter(
        (turn, index) => !loaded(turn) && (lastLoaded < 0 || index < lastLoaded),
      ),
      newerHostTurns: hostTurns.turns.filter(
        (turn, index) => !loaded(turn) && lastLoaded >= 0 && index > lastLoaded,
      ),
    };
  }, [hostFind?.loadedTurns, hostTurns.turns]);
  const hostMatchCount = olderHostTurns.length;
  const findPending = find.pending || hostTurns.pending;
  const findCount = hostMatchCount + find.matches.total + newerHostTurns.length;
  // Untouched, the current match is the first in the loaded run, which is the
  // one on screen; with none there, the first match in the thread.
  const currentFindIndex = Math.min(
    typeof findIndex === "number" ? findIndex : find.matches.total > 0 ? hostMatchCount : 0,
    Math.max(0, findCount - 1),
  );
  // The current match among the loaded rows; outside the loaded rows while it is a host one.
  const loadedFindIndex = currentFindIndex - hostMatchCount;
  const findRow = find.matches.rows.find((row) =>
    targetVisual !== undefined
      ? row.canvasIds.includes(targetVisual)
      : loadedFindIndex >= row.first && loadedFindIndex < row.first + row.count,
  );

  const restoreKey = props.restoreKey;
  const viewStore = useContext(WorkspaceViewStateContext) ?? transcriptScrollMemory;
  const viewKey = `transcript:${restoreKey}`;
  const resultQuote = useResultQuoteScope();
  const resultRevealKey = resultQuote?.revealRow;
  const contentKey = items[0] === undefined ? props.emptyContentKey : itemKey(items[0], 0);
  const loaded = contentKey !== undefined;
  const endIndex = props.isMessage ? items.findLastIndex(props.isMessage) : items.length - 1;
  const endKey = keyAt(endIndex);
  // Read once on entry, even when that takes a page load. A prepend or a
  // write during a stream must never restart restoration.
  const restored = useMemo(() => {
    const view = loaded ? viewStore.read(viewKey) : undefined;
    return view?.kind === "transcript" ? view : undefined;
  }, [viewKey, viewStore, loaded]);
  const settledRef = useRef<typeof restored>(undefined);
  const awaitingRefresh = restored !== undefined && props.awaitingRefresh === true;
  const restoreRef = useRef<{ readonly stop: () => void; readonly place: () => void } | undefined>(
    undefined,
  );
  const followingRef = useRef(follows && loaded && restored === undefined);
  const appliedRevealKeyRef = useRef<string | undefined>(undefined);
  const pendingFocusRef = useRef<
    { readonly index: number; readonly edge: "start" | "end" } | undefined
  >(undefined);
  const lastKeyRef = useRef(lastKeyOf(items, itemKey));
  const countRef = useRef(items.length);
  // One index map per item list: the reveal target and every pinned key resolve
  // from it instead of an O(items) findIndex each. Streaming transcripts change
  // `items` per delta, so the scans this replaces were the hot path.
  const keyIndex = useMemo(() => {
    const index = new Map<string, number>();
    items.forEach((item, itemIndex) => {
      index.set(itemKey(item, itemIndex), itemIndex);
    });
    return index;
  }, [items, itemKey]);
  const keyIndexRef = useRef(keyIndex);
  keyIndexRef.current = keyIndex;
  const missingResultRow =
    resultRevealKey !== undefined && !keyIndex.has(resultRevealKey) ? resultRevealKey : undefined;
  const revealKey =
    missingResultRow === undefined ? (resultRevealKey ?? props.revealKey) : props.revealKey;
  const revealIndex = revealKey === undefined ? -1 : (keyIndex.get(revealKey) ?? -1);
  const pinnedFromKeys = new Set<number>();
  // Measure a saved row even if the new page opens far from it. Only this
  // one extra row is needed, regardless of the length of the history.
  const canRestore = revealKey === undefined && props.followOutput !== false;
  if (canRestore && restored?.anchor !== undefined && settledRef.current !== restored) {
    const index = keyIndex.get(restored.anchor.key);
    if (index !== undefined) pinnedFromKeys.add(index);
  }
  if (props.pinnedKeys !== undefined) {
    for (const key of props.pinnedKeys) {
      const index = keyIndex.get(key);
      if (index !== undefined) pinnedFromKeys.add(index);
    }
  }

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollElementRef.current,
    estimateSize: () => estimateSize,
    overscan,
    gap,
    scrollMargin,
    // The virtual distance excludes the lead and clamps at zero. Even zero
    // would follow a streaming resize there. Keep the prepend anchor only.
    scrollEndThreshold: followingRef.current ? FOLLOW_THRESHOLD_PX : -1,
    // Follow appended rows only while this list is following. The virtualizer
    // on its own follows whenever the view sits at the end, which carried a
    // reader at the bottom of a jumped-to run to the newest message when the
    // run joined the newest turns, past the page they had just loaded.
    ...(align === "end"
      ? { anchorTo: "end" as const, followOnAppend: follows && followingRef.current }
      : {}),
    useFlushSync: false,
    getItemKey: (index) => {
      const item = items[index];
      return item === undefined ? String(index) : itemKey(item, index);
    },
    rangeExtractor: (range) => {
      const extracted = defaultRangeExtractor(range);
      const extra = new Set<number>();
      if (findActive) {
        for (const i of find.batch) extra.add(i);
        if (!find.pending && findRow !== undefined) extra.add(findRow.row);
      }
      if (revealIndex >= 0) extra.add(revealIndex);
      const pending = pendingFocusRef.current?.index;
      if (pending !== undefined) extra.add(pending);
      for (const key of stickyKeys) {
        const index = keyIndex.get(key);
        if (index !== undefined) extra.add(index);
      }
      for (const index of pinnedFromKeys) extra.add(index);
      if (extra.size === 0) return extracted;
      const merged = new Set(extracted);
      for (const index of extra) {
        if (index >= 0 && index < range.count) merged.add(index);
      }
      return [...merged].sort((left, right) => left - right);
    },
    initialOffset: canRestore && restored && !restored.following ? restored.offset : 0,
    scrollToFn: scrollTranscriptTo,
  });

  const hasLead = props.lead !== undefined && props.lead !== null && props.lead !== false;
  const hasTrail = props.trail !== undefined && props.trail !== null && props.trail !== false;
  const virtualizerRef = useRef(virtualizer);
  virtualizerRef.current = virtualizer;
  const measureRow = useCallback((node: HTMLElement | null) => {
    if (node !== null && !measuredRowsRef.current.has(node)) {
      measuredRowsRef.current.add(node);
      for (const details of node.querySelectorAll<HTMLDetailsElement>("details[open]"))
        initiallyOpenDisclosuresRef.current.add(details);
    }
    virtualizerRef.current.measureElement(node);
  }, []);

  const clearProgrammaticScroll = (): void => {
    programmaticScrollTargetRef.current = null;
    if (programmaticScrollRafRef.current !== undefined) {
      cancelAnimationFrame(programmaticScrollRafRef.current);
      programmaticScrollRafRef.current = undefined;
    }
  };

  useLayoutEffect(() => clearProgrammaticScroll, []);

  const gutterFitsRef = useRef<boolean | undefined>(undefined);

  // Reads refs alone, so the resize observer set up once still sees the
  // latest rows and measurements. Gutter width only changes when the viewport
  // or list resizes, so scroll and streaming height ticks reuse the cached
  // width check instead of forcing a synchronous `list.offsetWidth` layout.
  function refreshOutline(remeasureGutter = false): void {
    if (remeasureGutter) gutterFitsRef.current = undefined;
    const scroll = scrollElementRef.current;
    const rows = outlineRowsRef.current;
    if (scroll === null || rows.length < 2) {
      setOutlineFits(false);
      return;
    }
    if (gutterFitsRef.current === undefined) {
      const list = listRef.current;
      const gutter = list === null ? 0 : (scroll.clientWidth - list.offsetWidth) / 2;
      gutterFitsRef.current = gutter >= OUTLINE_GUTTER_PX;
    }
    setOutlineFits(gutterFitsRef.current && scroll.scrollHeight > scroll.clientHeight + 1);
    setOutlineCurrent(currentOutlineMark(scroll, rows, virtualizerRef.current.measurementsCache));
  }

  useLayoutEffect(
    () => () => {
      outlineSettleRef.current?.stop("keep");
      clearTimeout(pressHoldRef.current?.timer);
    },
    [],
  );

  /**
   * Rows changed size under a reader who is not following. With the end in
   * view there is nothing to jump to, and with nothing to scroll the list
   * follows again: neither tells the frame by a scroll of its own.
   */
  function settleAway(scroll: HTMLElement): void {
    if (!follows || followingRef.current || pressHoldRef.current !== undefined) return;
    if (scroll.scrollHeight - scroll.clientHeight <= 4) {
      followingRef.current = true;
      userDetachedRef.current = false;
    }
    setAwayFromEnd(!isAtContentEnd(scroll));
  }

  /**
   * A press that opens or closes something in the transcript is about that
   * line, so the line stays where it is: a list that followed its end scrolled
   * the pressed line off the top. If the end is still in view once the rows
   * have settled, the list follows as before.
   */
  function onClickCapture(event: { readonly target: EventTarget }): void {
    const scroll = scrollElementRef.current;
    if (scroll === null || !followingRef.current || !(event.target instanceof Element)) return;
    const pressed = event.target.closest("summary, [aria-expanded]:not([aria-haspopup])");
    if (pressed === null || listRef.current?.contains(pressed) !== true) return;
    clearProgrammaticScroll();
    followingRef.current = false;
    userDetachedRef.current = true;
    // The virtualizer reads whether it follows when it draws.
    drawAgain();
    clearTimeout(pressHoldRef.current?.timer);
    const timer = setTimeout(() => {
      pressHoldRef.current = undefined;
      if (followingRef.current) return;
      if (isAtTrueEnd(scroll)) {
        followingRef.current = true;
        userDetachedRef.current = false;
      }
      setAwayFromEnd(!isAtContentEnd(scroll));
    }, PRESS_SETTLE_MS);
    pressHoldRef.current = { line: pressed, timer, top: pressed.getBoundingClientRect().top };
  }

  /** Puts the held line back where it was pressed; false when none is held. */
  function holdPressedLine(scroll: HTMLElement): boolean {
    const hold = pressHoldRef.current;
    if (hold === undefined) return false;
    if (hold.line.isConnected) {
      const moved = hold.line.getBoundingClientRect().top - hold.top;
      if (Math.abs(moved) > 1) scroll.scrollTop += moved;
    }
    lastScrollTopRef.current = scroll.scrollTop;
    return true;
  }

  const scrollEnd = (scroll: HTMLElement): void => {
    const beforeTop = scroll.scrollTop;
    scrollToContentEnd(scroll);
    const afterTop = scroll.scrollTop;
    lastScrollTopRef.current = afterTop;
    // The DOM scroll event for a programmatic `scrollTop` write fires
    // asynchronously; remember our target until that event or the next frame
    // arrives so `onScroll` does not mistake it for a user scroll-up or
    // detach auto-follow if content grows before the event fires.
    if (Math.abs(afterTop - beforeTop) > 0.5) {
      clearProgrammaticScroll();
      programmaticScrollTargetRef.current = afterTop;
      if (typeof requestAnimationFrame === "function") {
        programmaticScrollRafRef.current = requestAnimationFrame(() => {
          programmaticScrollTargetRef.current = null;
          programmaticScrollRafRef.current = undefined;
        });
      }
    }
  };

  useLayoutEffect(() => {
    const list = listRef.current;
    const scroll = scrollElementRef.current;
    if (list === null || scroll === null) return;
    const updateChrome = () => {
      frameSizeRef.current = frameSize(scroll);
      setScrollMargin(computeScrollMargin(scroll, findAnchorRef.current, leadRef.current));
      refreshOutline(true);
      const trail = trailRef.current;
      setTrailSize(trail === null ? 0 : trail.offsetHeight);
      // The frame itself can shrink under a following list, as when the
      // composer below it grows; the list stays at its end.
      if (restoreRef.current) restoreRef.current.place();
      else if (followingRef.current && align === "end") scrollEnd(scroll);
      else settleAway(scroll);
    };
    updateChrome();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      // Only recompute scrollMargin (`getComputedStyle` + `offsetHeight`) and
      // `trailSize` when the viewport, lead, or trail actually resized; list
      // growth during streaming only needs to keep a following viewport pinned.
      let chromeResized = false;
      for (const entry of entries) {
        if (entry.target !== list) {
          chromeResized = true;
          break;
        }
      }
      if (chromeResized) {
        updateChrome();
      } else {
        if (followingRef.current && align === "end") scrollEnd(scroll);
        else if (!restoreRef.current && !holdPressedLine(scroll)) settleAway(scroll);
        refreshOutline(false);
      }
    });
    observer.observe(list);
    observer.observe(scroll);
    if (leadRef.current !== null) observer.observe(leadRef.current);
    if (trailRef.current !== null) observer.observe(trailRef.current);
    return () => observer.disconnect();
  }, [align, findActive, hasLead, hasTrail]);

  useLayoutEffect(() => {
    const scroll = scrollElementRef.current;
    return scroll === null
      ? undefined
      : watchShortThread(scroll, [leadRef.current, listRef.current, trailRef.current]);
  }, [hasLead, hasTrail]);

  function rememberPosition(scroll: HTMLElement): void {
    if (
      contentKey === undefined ||
      scroll.clientHeight === 0 ||
      scroll.clientWidth === 0 ||
      (awaitingRefresh && restoreRef.current !== undefined) ||
      props.followOutput === false
    )
      return;
    const following = followingRef.current;
    const offset = scroll.scrollTop;
    const row = following
      ? virtualizer.measurementsCache[endIndex]
      : virtualizer.getVirtualItemForOffset(offset);
    viewStore.write(viewKey, {
      kind: "transcript",
      offset,
      following,
      firstKey: contentKey,
      width: scroll.clientWidth,
      ...(row === undefined || (!following && offset < row.start)
        ? {}
        : { anchor: { key: String(row.key), offset: following ? row.size : offset - row.start } }),
    });
  }

  useLayoutEffect(() => {
    settledRef.current = undefined;
    appliedRevealKeyRef.current = undefined;
    setStickyKeys(new Set());
    setLiveMessage("");
    lastKeyRef.current = lastKeyOf(items, itemKey);
    countRef.current = items.length;
  }, [restoreKey, viewStore]);

  // A pane can receive more messages while hidden. Take its unread range
  // on first visible placement, then keep the keys fixed as rows measure.
  const unreadRange = useEffectEvent((key: string) => {
    let next = (keyIndex.get(key) ?? -1) + 1;
    while (next < endIndex && props.isMessage) {
      const item = items[next];
      if (item === undefined || props.isMessage(item)) break;
      next++;
    }
    return { next: keyAt(next), end: endKey };
  });

  // The first layout has estimates. Keep the same passage in place while
  // the row and the rows above it measure, until the reader chooses a place.
  useLayoutEffect(() => {
    if (restored !== undefined && settledRef.current === restored) return;
    const scroll = scrollElementRef.current;
    followingRef.current = follows && loaded;
    userDetachedRef.current = false;
    setAwayFromEnd(false);
    if (scroll === null || restored === undefined) return;
    // A reveal or a missing row also consumes the initial position. Never
    // pin it later if that reveal clears or an older page brings it back.
    settledRef.current = restored;
    if (props.followOutput === false) {
      // Chat remounts the newest run on Jump to latest. A detached search
      // result must not leave a position there for that command to restore.
      viewStore.write(viewKey, { ...restored, following: true, anchor: undefined });
      return;
    }
    if (revealKey !== undefined) return;
    const { anchor, following } = restored;
    if (anchor === undefined && (following || restored.firstKey !== contentKey)) return;
    if (
      anchor &&
      !keyIndex.has(anchor.key) &&
      !awaitingRefresh &&
      scroll.clientHeight > 0 &&
      scroll.clientWidth > 0
    )
      return;
    settledRef.current = undefined;

    let range: ReturnType<typeof unreadRange> | undefined;
    const measurement = (key: string | undefined) => {
      const index = key === undefined ? undefined : keyIndexRef.current.get(key);
      return index === undefined ? undefined : virtualizer.measurementsCache[index];
    };
    const target = () => {
      if (Math.abs(restored.width - scroll.clientWidth) > 1) return;
      if (!anchor) return restored.offset;
      const row = measurement(anchor.key);
      if (row === undefined) return;
      if (!following) return row.start + anchor.offset;
      range ??= unreadRange(anchor.key);
      // The reply may have grown in place. Otherwise skip the gap and
      // resume at the first appended message, clear of the top fade.
      const start =
        row.size > anchor.offset ? row.start + anchor.offset : measurement(range.next)?.start;
      const end = measurement(range.end);
      if (start !== undefined && end !== undefined && end.end - start > scroll.clientHeight)
        return Math.max(0, start - 16);
    };

    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    let handle: number | undefined;
    let attempts = 0;
    let stable = 0;
    let lastOffset: number | undefined;
    const cancel = () => {
      if (handle !== undefined) cancelAnimationFrame(handle);
      restoreRef.current = undefined;
      for (const type of inputs) scroll.removeEventListener(type, stop);
    };
    const stop = () => {
      cancel();
      settledRef.current = restored;
    };
    const place = () => {
      // The frame observer resumes placement once a hidden pane has size.
      if (scroll.clientHeight === 0 || scroll.clientWidth === 0) return;
      const offset = target();
      if (offset !== undefined || !follows) scroll.scrollTop = offset ?? 0;
      // A place that is the end is no place to jump back from.
      const away = offset !== undefined && !isAtTrueEnd(scroll);
      followingRef.current = follows && !away;
      userDetachedRef.current = away;
      setAwayFromEnd(follows && away);
      if (followingRef.current) scrollEnd(scroll);
      // Position the cached page, but leave the mark for the first fresh
      // read. A reader's own movement still spends it immediately.
      if (awaitingRefresh || handle !== undefined) return;
      stable = lastOffset === scroll.scrollTop ? stable + 1 : 0;
      lastOffset = scroll.scrollTop;
      if (
        ++attempts >= RESTORE_ATTEMPT_FRAMES ||
        stable >= REVEAL_STABLE_FRAMES ||
        typeof requestAnimationFrame !== "function"
      )
        stop();
      else
        handle = requestAnimationFrame(() => {
          handle = undefined;
          place();
        });
    };
    restoreRef.current = { stop, place };
    for (const type of inputs) scroll.addEventListener(type, stop, { passive: true });
    place();
    return cancel;
  }, [viewKey, viewStore, loaded, restored, awaitingRefresh]);

  // Rows measure taller than their estimate once they mount, which moves the
  // end of the list after it was scrolled there. Following the total size
  // keeps a following list at its end within the same commit; reacting later
  // let the scroll event from the first placement see the list short of its
  // end and stop following, and a long text thread opened about two thousand
  // pixels above its newest message.
  const totalSize = virtualizer.getTotalSize();
  useLayoutEffect(() => {
    const scroll = scrollElementRef.current;
    if (scroll === null) return;
    if (restoreRef.current) restoreRef.current.place();
    else if (align === "end" && followingRef.current) scrollEnd(scroll);
    else holdPressedLine(scroll);
    if (!followingRef.current && !restoreRef.current) return;
    // A short thread can fit entirely in the frame and never emit a scroll.
    rememberPosition(scroll);
  }, [
    align,
    items.length,
    restoreKey,
    trailSize,
    scrollMargin,
    totalSize,
    virtualizer,
    viewStore,
    endKey,
  ]);

  useLayoutEffect(refreshOutline, [outlineRows, totalSize, scrollMargin]);

  const onRevealedRef = useRef(props.onRevealed);
  onRevealedRef.current = (key) => {
    if (key === resultRevealKey) {
      scrollElementRef.current
        ?.querySelector<HTMLElement>("[data-result-quote-target]")
        ?.focus({ preventScroll: true });
      resultQuote?.revealed();
    } else {
      props.onRevealed?.(key);
    }
  };
  const settleRevealRef = useRef<RevealSettling | undefined>(undefined);
  // A list that goes away while a reveal settles (the reader left the thread,
  // or the run holding the row was let go) has done what it could with the
  // target: it is spent, so a later list does not jump back to it. The spend
  // waits a tick and a remount cancels it, because development mode unmounts
  // and remounts every list once on mount; spending then stopped the reveal
  // before it had moved anything.
  const unmountSpendRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLayoutEffect(() => {
    if (unmountSpendRef.current !== undefined) {
      clearTimeout(unmountSpendRef.current);
      unmountSpendRef.current = undefined;
    }
    return () => {
      const settling = settleRevealRef.current;
      if (settling === undefined) return;
      unmountSpendRef.current = setTimeout(() => settling.stop("spend"), 0);
    };
  }, []);

  useLayoutEffect(() => {
    if (revealKey === undefined) {
      // The owner dropped the target, so the same row asked for again later
      // is a new request rather than one this list already applied.
      appliedRevealKeyRef.current = undefined;
      settleRevealRef.current?.stop("keep");
      settleRevealRef.current = undefined;
      return;
    }
    restoreRef.current?.stop();
    if (revealKey === appliedRevealKeyRef.current) return;
    const index = items.findIndex((item, itemIndex) => itemKey(item, itemIndex) === revealKey);
    if (index < 0) return;
    virtualizer.scrollToIndex(index, { align: "center" });
    appliedRevealKeyRef.current = revealKey;
    const key = revealKey;
    const scroll = scrollElementRef.current;
    settleRevealRef.current?.stop("keep");
    settleRevealRef.current =
      scroll === null
        ? undefined
        : settleReveal(
            scroll,
            () => keyIndexRef.current.get(key),
            // Through the virtualizer, so its own correction for the jump
            // aims where this one does instead of pulling the row back.
            (offset) => virtualizer.scrollToOffset(offset, { align: "start" }),
            () => {
              settleRevealRef.current = undefined;
              onRevealedRef.current?.(key);
            },
            key === resultRevealKey ? "result" : "center",
          );
    if (settleRevealRef.current === undefined) onRevealedRef.current?.(key);
  }, [itemKey, items, resultRevealKey, revealKey, virtualizer]);

  // Only a row added at the end is news. Earlier rows loaded above, a row that
  // grows while it streams, and an older row exposed when the last one is
  // removed change the list without saying anything new.
  useLayoutEffect(() => {
    const previous = lastKeyRef.current;
    const previousCount = countRef.current;
    const next = lastKeyOf(items, itemKey);
    lastKeyRef.current = next;
    countRef.current = items.length;
    if (next === undefined || previous === undefined || next === previous) return;
    if (items.length <= previousCount) return;
    const appended = items[items.length - 1];
    if (appended === undefined) return;
    const baseText =
      props.announceItem === undefined
        ? "New message"
        : props.announceItem(appended, items.length - 1);
    // Alternate a zero-width space on repeated identical strings so polite live
    // regions announce consecutive messages instead of silently dropping updates.
    liveCountRef.current += 1;
    setLiveMessage(liveCountRef.current % 2 === 0 ? `${baseText}\u200B` : baseText);
  }, [itemKey, items, props.announceItem]);

  useLayoutEffect(() => {
    function onFindShortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "f") return;
      if (event.altKey || event.shiftKey) return;
      const root = scrollElementRef.current;
      if (root === null || root.closest("[hidden], [inert]") !== null) return;
      const target = event.target;
      if (target instanceof Element) {
        // The code editor, terminal and Browser pane have their own find.
        if (target.closest(".monaco-editor, .xterm, .browser-workspace") !== null) return;
        // Only the thread the person is in: its transcript and composer sit in
        // the same workspace section (the transcript's parent can be a column
        // that leaves the composer outside).
        const owner = root.closest("section") ?? root.parentElement;
        // Choosing a thread in the sidebar leaves focus on its row; Find still
        // belongs to the thread that opened, the one in the active pane.
        const fromSidebar = target.closest(".sidebar-navigation") !== null;
        const pane = root.closest<HTMLElement>(".workspace-pane");
        const inActivePane = pane === null || pane.dataset.active === "true";
        if (fromSidebar) {
          if (!inActivePane) return;
        } else if (target !== document.body && owner !== null && !owner.contains(target)) return;
      }
      event.preventDefault();
      if (
        document.activeElement instanceof HTMLElement &&
        document.activeElement !== findInputRef.current
      ) {
        findReturnFocusRef.current = document.activeElement;
      }
      showFind(true);
      findInputRef.current?.focus();
      findInputRef.current?.select();
    }
    window.addEventListener("keydown", onFindShortcut, true);
    return () => window.removeEventListener("keydown", onFindShortcut, true);
  }, []);

  const virtualItems = virtualizer.getVirtualItems();
  const virtualItemsKey = virtualItems
    .map((entry) => `${String(entry.index)}:${String(entry.start)}:${String(entry.size)}`)
    .join(",");

  // A jump can reach a turn before its independently loaded Canvas cards.
  // Refresh only the affected rows when the caller gives us their contents.
  useLayoutEffect(() => {
    const root = scrollElementRef.current;
    if (root === null || hostTurns.visuals.size === 0) return;
    for (const frame of root.querySelectorAll<HTMLElement>("[data-transcript-canvas]")) {
      if (!hostTurns.visuals.has(frame.dataset.transcriptCanvas ?? "")) continue;
      const index = rowIndexFromTarget(frame);
      const row = frame.closest("[data-transcript-row]");
      if (index !== undefined && row !== null) find.refreshRow(index, row);
    }
  }, [find.refreshRow, hostTurns.visuals, props.renderItem, props.afterItem]);

  useLayoutEffect(() => {
    if (!findActive || findPending) {
      revealedVisualRef.current = undefined;
      if (highlightsPaintedRef.current) {
        highlightsPaintedRef.current = false;
        clearTranscriptMatches(scrollElementRef.current);
      }
      return;
    }
    const root = scrollElementRef.current;
    if (root === null) return;
    clearTranscriptMatches(root);
    const ranges = findTranscriptMatches(root, findQuery, hostTurns.visuals);
    const currentRanges =
      findRow === undefined
        ? []
        : ranges.filter(
            (range) =>
              matchTarget(range)?.closest("[data-transcript-row]")?.getAttribute("data-index") ===
              String(findRow.row),
          );
    const active =
      targetVisual !== undefined
        ? currentRanges.find(
            (match) =>
              match instanceof HTMLElement && match.dataset.transcriptCanvas === targetVisual,
          )
        : findRow === undefined
          ? undefined
          : currentRanges[loadedFindIndex - findRow.first];
    if (targetVisual !== undefined && active !== undefined && findRow !== undefined) {
      setFindIndex(hostMatchCount + findRow.first + currentRanges.indexOf(active));
    }
    paintTranscriptMatches(ranges, active === undefined ? -1 : ranges.indexOf(active));
    highlightsPaintedRef.current = true;
    // A jump to a turn can leave the visual below a long list of steps.
    // Center the matching frame once, even if its card arrived after the jump.
    const visual = active instanceof HTMLElement ? active.dataset.transcriptCanvas : undefined;
    const newVisual =
      visual !== undefined &&
      visual !== revealedVisualRef.current &&
      findRow !== undefined &&
      findRow.row >= (seedFromRowRef.current ?? 0);
    revealedVisualRef.current = visual;
    if ((revealAfterQueryRef.current || newVisual) && findRow !== undefined) {
      restoreRef.current?.stop();
      revealAfterQueryRef.current = false;
      followingRef.current = false;
      virtualizer.scrollToIndex(findRow.row, { align: "center" });
      revealTranscriptMatch(active);
    }
    return () => {
      highlightsPaintedRef.current = false;
      clearTranscriptMatches(root);
    };
  }, [
    findActive,
    findPending,
    hostTurns.visuals,
    hostMatchCount,
    targetVisual,
    findQuery,
    loadedFindIndex,
    findRevealRequest,
    findRow,
    items,
    virtualItemsKey,
  ]);

  /**
   * The bar has a line of its own over the first turn, so nothing there is
   * under it. Further down, what is read stays where it is when the line comes
   * and goes. Only the bar mounts synchronously; row indexing yields between
   * batches.
   */
  function showFind(shown: boolean): void {
    const scroll = scrollElementRef.current;
    const top = scroll?.scrollTop ?? 0;
    const line = findAnchorRef.current?.offsetHeight ?? 0;
    flushSync(() => setFindActive(shown));
    const moved = (findAnchorRef.current?.offsetHeight ?? 0) - line;
    if (scroll !== null && top > 0 && moved !== 0) scroll.scrollTop = Math.max(0, top + moved);
  }

  function closeFind(): void {
    const returnTo = findReturnFocusRef.current;
    findReturnFocusRef.current = null;
    showFind(false);
    setFindIndex(undefined);
    // Back to what the person was on; the transcript itself when that is gone.
    if (returnTo !== null && returnTo.isConnected && returnTo !== document.body) {
      returnTo.focus();
    } else {
      scrollElementRef.current?.focus();
    }
  }

  function jumpToLatest(): void {
    restoreRef.current?.stop();
    const scroll = scrollElementRef.current;
    if (scroll === null) return;
    userDetachedRef.current = false;
    followingRef.current = follows;
    setAwayFromEnd(false);
    if (items.length > 0) virtualizer.scrollToIndex(items.length - 1, { align: "end" });
    scrollEnd(scroll);
    rememberPosition(scroll);
  }

  // A turn's mark puts the top of its row under the frame's top fade. The
  // reader has left the end on purpose, so the list stops following, unless
  // the turn's top cannot reach the frame's top and the jump ends at the very
  // end: that is the latest output, and the list follows it as it would after
  // any scroll that ends there. Without this, the same mark left following on
  // or off depending on where the reader started.
  function jumpToOutlineMark(mark: number): void {
    restoreRef.current?.stop();
    const index = outlineRows[mark];
    const scroll = scrollElementRef.current;
    const key = index === undefined ? undefined : keyAt(index);
    if (index === undefined || key === undefined || scroll === null) return;
    clearProgrammaticScroll();
    userDetachedRef.current = true;
    followingRef.current = false;
    setAwayFromEnd(follows);
    setOutlineCurrent(mark);
    virtualizer.scrollToIndex(index, { align: "start" });
    outlineSettleRef.current?.stop("keep");
    outlineSettleRef.current = settleReveal(
      scroll,
      () => keyIndexRef.current.get(key),
      (offset) => virtualizer.scrollToOffset(offset, { align: "start" }),
      () => {
        outlineSettleRef.current = undefined;
        if (!isAtTrueEnd(scroll)) return;
        userDetachedRef.current = false;
        followingRef.current = follows;
        setAwayFromEnd(false);
      },
      "start",
    );
  }

  function stepFind(direction: 1 | -1): void {
    if (findPending || findCount === 0) return;
    const next = (currentFindIndex + direction + findCount) % findCount;
    const hostTurn =
      next < hostMatchCount
        ? olderHostTurns[next]
        : newerHostTurns[next - hostMatchCount - find.matches.total];
    if (hostTurn !== undefined && hostFind !== undefined) {
      // The turn is not loaded: the shell shows the run that ends with it and
      // opens Find on these words there, which counts its matches as rows.
      setFindIndex(next);
      threadFindHost?.reveal(hostFind.mode, hostFind.threadId, hostTurn, findQuery);
      return;
    }
    revealAfterQueryRef.current = true;
    setFindIndex(next);
    setFindRevealRequest((request) => request + 1);
  }

  useLayoutEffect(() => {
    setFindActive(false);
    setFindIndex(undefined);
  }, [restoreKey]);

  // A search hit that opens this thread at a turn also asks Find for the words
  // it matched. Find opens on them once the turn's row is loaded, without
  // taking focus from the search the person is still in, and without moving
  // the reader: the current match is the first one from that row on.
  const seedRowIndex = props.revealKey === undefined ? -1 : (keyIndex.get(props.revealKey) ?? -1);
  useLayoutEffect(() => {
    if (props.revealKey === undefined) {
      // The owner spent the jump, so the same result opened again later is a
      // new request and reopens a Find the person closed.
      appliedFindSeedRef.current = undefined;
      return;
    }
    if (findSeed === undefined || findSeed.trim() === "") return;
    if (seedRowIndex < 0) return;
    const request = `${props.revealKey}\u0000${findSeed}\u0000${focusVisualId ?? ""}`;
    if (appliedFindSeedRef.current === request) return;
    appliedFindSeedRef.current = request;
    seedFromRowRef.current = focusVisualId === undefined ? seedRowIndex : undefined;
    setFindQuery(findSeed);
    setFindIndex(focusVisualId === undefined ? undefined : { visualId: focusVisualId });
    setFindActive(true);
  }, [findSeed, focusVisualId, props.revealKey, seedRowIndex]);
  useLayoutEffect(() => {
    const from = seedFromRowRef.current;
    if (from === undefined || !findActive || findPending) return;
    seedFromRowRef.current = undefined;
    const first = find.matches.rows.find((entry) => entry.row >= from);
    if (first !== undefined) setFindIndex(hostMatchCount + first.first);
  }, [find.matches, findPending, findActive, hostMatchCount]);

  useLayoutEffect(() => {
    const scroll = scrollElementRef.current;
    if (scroll === null) return;
    function onToggle(event: Event): void {
      if (!(event.target instanceof HTMLDetailsElement)) return;
      const index = rowIndexFromTarget(event.target);
      if (index === undefined) return;
      const row = event.target.closest("[data-transcript-row]");
      const initiallyOpen = initiallyOpenDisclosuresRef.current.delete(event.target);
      if (row !== null && (!initiallyOpen || !event.target.open)) find.refreshRow(index, row);
      if (event.target.open) {
        // Mounting High-detail rows emits toggle too. Only a later disclosure
        // choice, not initialization during indexing, keeps a row mounted.
        if (!initiallyOpen) {
          manuallyOpenDisclosuresRef.current.add(event.target);
          pinIndex(index);
        }
        return;
      }
      manuallyOpenDisclosuresRef.current.delete(event.target);
      if (row instanceof HTMLElement && hasManuallyOpenDisclosure(row)) return;
      if (row instanceof HTMLElement && row.contains(document.activeElement)) return;
      unpinIndex(index);
    }
    scroll.addEventListener("toggle", onToggle, true);
    return () => scroll.removeEventListener("toggle", onToggle, true);
  }, [find.refreshRow]);

  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;
    if (pending === undefined) return;
    const scroll = scrollElementRef.current;
    if (scroll === null) return;
    const row = scroll.querySelector(
      `[data-transcript-row][data-index="${String(pending.index)}"]`,
    );
    if (!(row instanceof HTMLElement)) return;
    const focusable = row.querySelectorAll<HTMLElement>(ROW_FOCUSABLE);
    const target = pending.edge === "start" ? focusable[0] : focusable[focusable.length - 1];
    pendingFocusRef.current = undefined;
    target?.focus();
  }, [virtualItemsKey]);

  function hasManuallyOpenDisclosure(row: HTMLElement): boolean {
    return [...row.querySelectorAll<HTMLDetailsElement>("details[open]")].some((details) =>
      manuallyOpenDisclosuresRef.current.has(details),
    );
  }

  function keyAt(index: number): string | undefined {
    const item = items[index];
    return item === undefined ? undefined : itemKey(item, index);
  }

  function pinIndex(index: number): void {
    const key = keyAt(index);
    if (key === undefined) return;
    setStickyKeys((current) => {
      if (current.has(key)) return current;
      const next = new Set(current);
      next.add(key);
      return next;
    });
  }

  function unpinIndex(index: number): void {
    const key = keyAt(index);
    if (key === undefined) return;
    setStickyKeys((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  }

  // A pinned row that left the list holds nothing up; drop its key.
  useLayoutEffect(() => {
    setStickyKeys((current) => {
      if ([...current].every((key) => keyIndex.has(key))) return current;
      return new Set([...current].filter((key) => keyIndex.has(key)));
    });
  }, [keyIndex]);

  function rowIndexFromTarget(target: EventTarget | null): number | undefined {
    if (!(target instanceof Element)) return undefined;
    const row = target.closest("[data-transcript-row]");
    if (!(row instanceof HTMLElement)) return undefined;
    const index = Number(row.dataset.index);
    return Number.isInteger(index) ? index : undefined;
  }

  function onFocusIn(event: { readonly target: EventTarget | null }): void {
    const index = rowIndexFromTarget(event.target);
    if (index === undefined) return;
    pinIndex(index);
  }

  function onFocusOut(event: {
    readonly target: EventTarget | null;
    readonly relatedTarget: EventTarget | null;
  }): void {
    const index = rowIndexFromTarget(event.target);
    if (index === undefined) return;
    const next = event.relatedTarget;
    if (next instanceof Element && rowIndexFromTarget(next) === index) return;
    const scroll = scrollElementRef.current;
    const row =
      scroll === null
        ? null
        : scroll.querySelector(`[data-transcript-row][data-index="${String(index)}"]`);
    if (row instanceof HTMLElement && hasManuallyOpenDisclosure(row)) return;
    unpinIndex(index);
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (event.key !== "Tab" || event.defaultPrevented) return;
    const scroll = scrollElementRef.current;
    if (scroll === null) return;
    const index = rowIndexFromTarget(event.target);
    if (index === undefined) return;
    const row = scroll.querySelector(`[data-transcript-row][data-index="${String(index)}"]`);
    if (!(row instanceof HTMLElement)) return;
    const focusable = [...row.querySelectorAll<HTMLElement>(ROW_FOCUSABLE)];
    const active = event.target;
    if (!(active instanceof HTMLElement)) return;
    const mounted = virtualizer.getVirtualItems();
    if (mounted.length === 0) return;
    if (!event.shiftKey) {
      if (focusable[focusable.length - 1] !== active) return;
      const lastMounted = mounted[mounted.length - 1]?.index;
      if (lastMounted === undefined || index !== lastMounted || index >= items.length - 1) return;
      event.preventDefault();
      pendingFocusRef.current = { index: index + 1, edge: "start" };
      pinIndex(index + 1);
      virtualizer.scrollToIndex(index + 1);
      return;
    }
    if (focusable[0] !== active) return;
    const firstMounted = mounted[0]?.index;
    if (firstMounted === undefined || index !== firstMounted || index <= 0) return;
    event.preventDefault();
    pendingFocusRef.current = { index: index - 1, edge: "end" };
    pinIndex(index - 1);
    virtualizer.scrollToIndex(index - 1);
  }

  function onWheel(event: { readonly deltaY: number }): void {
    clearProgrammaticScroll();
    clearTimeout(pressHoldRef.current?.timer);
    pressHoldRef.current = undefined;
    if (!follows) return;
    if (event.deltaY < 0) {
      // Nothing above to go to: a thread that fits its frame, or its top.
      if ((scrollElementRef.current?.scrollTop ?? 0) <= 0) return;
      userDetachedRef.current = true;
      if (followingRef.current) {
        followingRef.current = false;
        setAwayFromEnd(true);
      }
    } else if (event.deltaY > 0) {
      userDetachedRef.current = false;
    }
  }

  function onScroll(): void {
    const scroll = scrollElementRef.current;
    if (scroll === null) return;
    refreshOutline();
    if (holdPressedLine(scroll)) return;
    const programmaticTarget = programmaticScrollTargetRef.current;
    if (programmaticTarget !== null && Math.abs(scroll.scrollTop - programmaticTarget) <= 2) {
      clearProgrammaticScroll();
      lastScrollTopRef.current = scroll.scrollTop;
      if (follows && followingRef.current && !userDetachedRef.current && !isAtContentEnd(scroll)) {
        scrollEnd(scroll);
      }
      return;
    }
    clearProgrammaticScroll();
    // A frame that has just changed size (a side panel, the window) moves its
    // own text before the rows are measured again. That is not the reader
    // leaving the end: a following list goes back to it.
    if (
      followingRef.current &&
      !userDetachedRef.current &&
      frameSizeRef.current !== frameSize(scroll)
    ) {
      frameSizeRef.current = frameSize(scroll);
      scrollEnd(scroll);
      return;
    }
    const distanceFromEnd = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight;
    if (distanceFromEnd <= 4) {
      userDetachedRef.current = false;
    } else if (scroll.scrollTop < lastScrollTopRef.current - 1) {
      userDetachedRef.current = true;
    }
    lastScrollTopRef.current = scroll.scrollTop;
    followingRef.current = follows && !userDetachedRef.current && isAtContentEnd(scroll);
    setAwayFromEnd(follows && !followingRef.current);
    rememberPosition(scroll);
  }

  const list = (
    <ListTag
      {...(props.listLabel === undefined ? {} : { "aria-label": props.listLabel })}
      className={props.listClassName}
      ref={(node: HTMLElement | null) => {
        listRef.current = node;
      }}
      data-transcript-list=""
      {...(props.listRole === undefined ? {} : { role: props.listRole })}
      style={{
        height: virtualizer.getTotalSize(),
        position: "relative",
      }}
    >
      {virtualizer.getVirtualItems().map((virtualItem) => {
        const item = items[virtualItem.index];
        if (item === undefined) return null;
        return (
          <ItemTag
            data-index={virtualItem.index}
            data-transcript-row=""
            key={virtualItem.key}
            ref={measureRow}
            style={{
              contain: "layout style",
              left: 0,
              position: "absolute",
              top: 0,
              transform: `translateY(${String(virtualItem.start - scrollMargin)}px)`,
              width: "100%",
            }}
          >
            {(compactionPlacement?.before.get(virtualItem.index) ?? []).map((receipt) => (
              <CompactionDivider key={String(receipt.compactionId)} receipt={receipt} />
            ))}
            {props.renderItem(item, virtualItem.index)}
            {props.afterItem?.(item, virtualItem.index)}
          </ItemTag>
        );
      })}
    </ListTag>
  );

  return (
    <RevealHiddenStepsContext.Provider value={findActive}>
      <div
        className={props.className}
        data-transcript-scroll-margin={String(scrollMargin)}
        data-transcript-window=""
        onBlur={onFocusOut}
        onClickCapture={onClickCapture}
        onFocus={onFocusIn}
        onKeyDown={onKeyDown}
        onPointerDown={clearProgrammaticScroll}
        onScroll={onScroll}
        onTouchStart={clearProgrammaticScroll}
        onWheel={onWheel}
        ref={scrollElementRef}
        tabIndex={-1}
        {...(props.ariaLabel === undefined ? {} : { "aria-label": props.ariaLabel })}
        {...(props.role === undefined ? {} : { role: props.role })}
        style={props.style}
      >
        {findActive ? (
          <div className="transcript-find-anchor" ref={findAnchorRef}>
            <TranscriptFindBar
              count={findCount}
              current={currentFindIndex}
              pending={findPending}
              onClose={closeFind}
              onQueryChange={(query) => {
                revealAfterQueryRef.current = true;
                setFindQuery(query);
                setFindIndex(undefined);
              }}
              onStep={stepFind}
              ref={findInputRef}
              query={findQuery}
            />
          </div>
        ) : null}
        {outlineFits && outlineRows.length > 1 && outlinePreview !== undefined ? (
          <div className="transcript-outline-anchor">
            <TranscriptOutline
              count={outlineRows.length}
              current={Math.min(outlineCurrent, outlineRows.length - 1)}
              onJump={jumpToOutlineMark}
              preview={(mark) => {
                const index = outlineRows[mark];
                return index === undefined ? { prompt: "" } : outlinePreview(items, index);
              }}
            />
          </div>
        ) : null}
        <div data-transcript-lead="" ref={leadRef}>
          {props.lead}
        </div>
        {list}
        <div data-transcript-trail="" ref={trailRef}>
          {compactionPlacement === undefined || compactionPlacement.trailing.length === 0 ? null : (
            <div className={props.listClassName}>
              {compactionPlacement.trailing.map((receipt) => (
                <CompactionDivider key={String(receipt.compactionId)} receipt={receipt} />
              ))}
            </div>
          )}
          {props.trail}
          <TranscriptOutputLimitNote restoreKey={props.restoreKey} />
        </div>
        <ResultSourceNotice
          missing={missingResultRow !== undefined}
          loadRow={props.loadResultRow}
        />
        <div aria-live="polite" className="sr-only" data-transcript-live="">
          {liveMessage}
        </div>
      </div>
      {/* Beside the frame, not in it: the frame's edge fade and clip would
          dim and cut the control in the gap above the composer. */}
      {awayFromEnd ? (
        <div className="transcript-jump-anchor">
          <OctantButton
            aria-label="Jump to latest"
            className="transcript-jump"
            onClick={jumpToLatest}
            size="icon"
            title="Jump to latest"
            variant="secondary"
          >
            <ArrowDown aria-hidden="true" />
          </OctantButton>
        </div>
      ) : null}
    </RevealHiddenStepsContext.Provider>
  );
}

interface RevealSettling {
  /** Ends the settling; `spend` reports the reveal done, `keep` does not. */
  readonly stop: (outcome: "spend" | "keep") => void;
}

interface PressHold {
  readonly line: Element;
  /** Where the line stood in the window when it was pressed. */
  readonly top: number;
  readonly timer: ReturnType<typeof setTimeout>;
}

/** How long the rows have to settle after a press that opens or closes one. */
const PRESS_SETTLE_MS = 300;

/** How long a reveal keeps correcting against the rendered rows. */
const REVEAL_SETTLE_MS = 1_500;
/**
 * Frames the revealed row and the list's height must hold still, and the time
 * that must pass, before the reveal counts as done. Rows measure a few frames
 * after they mount; counting still frames from before that let the reveal end
 * while rows above the target were still growing and pushing it down.
 */
const REVEAL_STABLE_FRAMES = 6;
const REVEAL_MIN_SETTLE_MS = 250;

/**
 * Centres a revealed row against the rendered rows, frame by frame, until it
 * stays put (or, for `start`, puts its top under the frame's top fade). The virtualizer scrolls to the row from estimated heights; rows
 * then measure taller as they mount, and its own correction can stop short,
 * which left a search hit far back in a jumped-to run a thousand pixels below
 * the view. It reports the reveal done once the row holds still, once the row
 * is no longer in the list, or as soon as the reader scrolls by hand. A frame
 * with no size yet (not laid out) is not a reveal: if the frame never gets one
 * within the time allowed, the reveal is left unspent. Answers undefined where
 * frames are unavailable.
 */
function settleReveal(
  scroll: HTMLElement,
  indexOfTarget: () => number | undefined,
  scrollTo: (offset: number) => void,
  done: () => void,
  place: "center" | "start" | "result",
): RevealSettling | undefined {
  if (typeof requestAnimationFrame !== "function") return undefined;
  const startedAt = performance.now();
  const inputs = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
  let stable = 0;
  let lastHeight = -1;
  let handle: number | undefined;
  let finished = false;
  const stop = (outcome: "spend" | "keep") => {
    if (finished) return;
    finished = true;
    if (handle !== undefined) cancelAnimationFrame(handle);
    for (const type of inputs) scroll.removeEventListener(type, onInput);
    if (outcome === "spend") done();
  };
  const onInput = () => stop("spend");
  for (const type of inputs) scroll.addEventListener(type, onInput, { passive: true });
  const step = () => {
    handle = undefined;
    const outOfTime = performance.now() - startedAt >= REVEAL_SETTLE_MS;
    const index = indexOfTarget();
    if (index === undefined) {
      stop("spend");
      return;
    }
    if (scroll.clientHeight === 0) {
      if (outOfTime) stop("keep");
      else handle = requestAnimationFrame(step);
      return;
    }
    const row = scroll.querySelector(`[data-transcript-row][data-index="${String(index)}"]`);
    if (row instanceof HTMLElement) {
      const frameRect = scroll.getBoundingClientRect();
      const result = place === "result" ? row.querySelector("[data-result-quote-target]") : null;
      const rect = (result ?? row).getBoundingClientRect();
      // A row placed at the start stands 16px down, clear of the frame's top fade.
      const offset =
        rect.top -
        frameRect.top +
        (result === null && place === "center" ? (rect.height - frameRect.height) / 2 : -16);
      const height = scroll.scrollHeight;
      const max = height - scroll.clientHeight;
      const target = Math.max(0, Math.min(max, scroll.scrollTop + offset));
      if (Math.abs(target - scroll.scrollTop) > 1) {
        scrollTo(target);
        stable = 0;
      } else if (height !== lastHeight) {
        stable = 0;
      } else {
        stable += 1;
      }
      lastHeight = height;
    }
    const settled =
      stable >= REVEAL_STABLE_FRAMES && performance.now() - startedAt >= REVEAL_MIN_SETTLE_MS;
    if (settled || outOfTime) stop("spend");
    else handle = requestAnimationFrame(step);
  };
  handle = requestAnimationFrame(step);
  return { stop };
}

/**
 * The turn the reader is on: the last whose row starts at the top of the
 * frame, within the 16px a jump leaves under the top fade and a little more,
 * or the newest once the frame is at its very end (a short last turn never
 * reaches the top). A line a third of the way down named the turn after the
 * one a jump had just shown whenever that turn was short, and the 72px follow
 * margin as the end named the newest turn while the one before it filled the
 * frame.
 */
function currentOutlineMark(
  scroll: HTMLElement,
  rows: ReadonlyArray<number>,
  measurements: ReadonlyArray<{ readonly start: number } | undefined>,
): number {
  if (isAtTrueEnd(scroll)) return Math.max(0, rows.length - 1);
  const line = scroll.scrollTop + OUTLINE_CURRENT_SLACK_PX;
  let current = 0;
  for (const [mark, row] of rows.entries()) {
    const start = measurements[row]?.start;
    if (start === undefined || start > line) break;
    current = mark;
  }
  return current;
}

function lastKeyOf<T>(
  items: ReadonlyArray<T>,
  itemKey: (item: T, index: number) => string,
): string | undefined {
  const last = items[items.length - 1];
  return last === undefined ? undefined : itemKey(last, items.length - 1);
}

function scrollTranscriptTo(
  offset: number,
  options: { readonly adjustments?: number },
  instance: { readonly scrollElement: Element | Window | null },
): void {
  const element = instance.scrollElement;
  if (!(element instanceof HTMLElement)) return;
  element.scrollTop = Math.max(0, offset + (options.adjustments ?? 0));
}

function scrollToContentEnd(element: HTMLElement): void {
  element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
}

function frameSize(element: HTMLElement): string {
  return `${String(element.clientWidth)}x${String(element.clientHeight)}`;
}

/** At the very end, as a scroll that ends there resumes following. */
function isAtTrueEnd(element: HTMLElement): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= 4;
}

function isAtContentEnd(element: HTMLElement): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= FOLLOW_THRESHOLD_PX;
}

function computeScrollMargin(
  scrollParent: HTMLElement,
  ...above: ReadonlyArray<HTMLElement | null>
): number {
  const paddingTop = Number.parseFloat(getComputedStyle(scrollParent).paddingTop);
  const heights = above.map((part) => part?.offsetHeight ?? 0);
  return heights.reduce(
    (sum, height) => sum + height,
    Number.isFinite(paddingTop) ? paddingTop : 0,
  );
}
