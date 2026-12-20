import {
  dismissBrowserCard,
  useBrowserCardDismissed,
  useBrowserCardRestoreRevision,
} from "./browserCardActivity";
import {
  browserPageDrawn,
  BrowserPictureInPictureCard,
  NO_DESKTOP_PICTURE,
  startDesktopPictures,
  type DesktopPageCapture,
  type DesktopPicture,
  type SharedBrowserCardPlace,
  type ThreadActivityPictureInPictureProps,
  type ThreadBrowserPage,
} from "./ThreadActivityPictureInPicture";
import { useBrowserThreadRead } from "./useBrowserThreadSnapshot";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { BrowserThreadId } from "@octant/contracts/browser-automation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  browserTabPageOf,
  cleanPageTitle,
  pageHost,
  useBrowserTabPages,
} from "../browser/browserTabPages";
import { useEnvironmentPictureSlot } from "../shell/environmentPictureSlot";
import { useComposerClearance } from "../shell/useComposerClearance";
import "./thread-browser-cards.css";

/** How often the host is asked for one page's picture where the window has none of its own. */
const SERVER_PICTURE_INTERVAL_MS = 1_000;
/** How often the host is asked to look again at a page that has nothing to show. */
const BLANK_PAGE_LOOK_INTERVAL_MS = 5_000;

const NONE: ReadonlySet<string> = new Set();
const NO_PAGES: ReadonlyArray<ThreadBrowserPage> = [];

export interface ThreadBrowserCardsProps {
  /** Whether the Computer Use card stands in the floating stack as well. */
  readonly computerUse: boolean;
  /**
   * What the thread's frame was given: the Browser client, the pages the side
   * panel is not showing, how to bring one up, and the pace of the reads.
   */
  readonly frame: ThreadActivityPictureInPictureProps;
  /** Says where the thread's own card stands, so the thread's frame draws it once or not at all. */
  readonly onSharedCardPlace: (place: SharedBrowserCardPlace) => void;
  /** The context the thread's session lives in, as the thread's own read last found it. */
  readonly sessionContext: string | undefined;
  /** The card of the thread's own session, or null where it has none. */
  readonly sharedCard: ReactNode;
  /** The floating stack at the thread's trailing top corner, which these cards stand in. */
  readonly stack: HTMLElement | null;
}

/**
 * The cards of a thread's Browser beyond the one its frame has always drawn:
 * one for each page that lives in a context of its own, after the thread's own
 * card and in the order of the page row. They float in the thread's stack, and
 * stand at the foot of the Environment card instead while that card is pinned
 * as a column of this thread's pane. Loaded with the first Browser card, so a
 * thread without a Browser pays nothing for it.
 */
export function ThreadBrowserCards(props: ThreadBrowserCardsProps) {
  const { frame, onSharedCardPlace, stack } = props;
  const threadKey = String(frame.threadId);
  const listed = frame.browserPages ?? NO_PAGES;
  const capture = frame.hostBridge?.captureBrowserSurfacePreview;
  // The pages the person folded to a pill, by context. Kept here, above the
  // cards, so a card keeps its fold when it moves between the thread and the
  // Environment column.
  const [collapsedPages, setCollapsedPages] = useState(NONE);
  // The pages that draw no card: the person dismissed it, the host says the
  // page's context has ended, or the page has nothing to show. They take no
  // share of the pictures and no room in the stack.
  const [absentPages, setAbsentPages] = useState(NONE);
  const restoreRevision = useBrowserCardRestoreRevision(threadKey);
  useEffect(() => setCollapsedPages(NONE), [restoreRevision]);

  // The pinned Environment column of this thread's own pane takes the Browser
  // cards. A column standing in another pane describes another thread.
  const slot = useEnvironmentPictureSlot();
  const pane = stack?.closest(".workspace-pane") ?? null;
  const dock = pane !== null && slot?.closest(".workspace-pane") === pane ? slot : null;

  // The thread's session can live in a page the side panel holds as a tab of
  // its own. That page has its own card, read by its own context, so the
  // thread's own card would repeat it.
  const sessionContext = props.sessionContext;
  const sessionHasPage =
    sessionContext !== undefined && listed.some((page) => page.contextId === sessionContext);
  const sharedCardPlace = sessionHasPage ? "none" : dock === null ? undefined : "dock";
  useLayoutEffect(() => {
    onSharedCardPlace(sharedCardPlace);
    return () => onSharedCardPlace(undefined);
  }, [onSharedCardPlace, sharedCardPlace]);

  const reportAbsent = useCallback(
    (contextId: string, absent: boolean) =>
      setAbsentPages((current) => withMember(current, contextId, absent)),
    [],
  );
  const showPage = frame.onShowBrowserPage;
  // A tab still waiting for an address has no page yet, and the page that
  // holds the thread's session is on screen wherever that Browser is.
  const pages = listed.filter(
    (page) =>
      page.contextId !== undefined &&
      !(frame.browserVisible === true && page.contextId === sessionContext),
  );
  const pageCount = pages.length - absentPages.size;
  // Shared between the cards that take pictures (a folded one takes none), so
  // the host takes about one picture a second for all of them.
  const picturing = pages.filter(
    (page) =>
      page.contextId !== undefined &&
      !absentPages.has(page.contextId) &&
      !collapsedPages.has(page.contextId),
  ).length;
  const serverPictureIntervalMs = Math.max(1, picturing) * SERVER_PICTURE_INTERVAL_MS;
  const cards = pages.flatMap((page) => {
    const contextId = page.contextId;
    if (contextId === undefined) return [];
    return [
      <BrowserPagePicture
        capture={capture}
        client={frame.browserClient}
        collapsed={collapsedPages.has(contextId)}
        contextId={contextId}
        key={contextId}
        onCollapsedChange={(collapsed) =>
          setCollapsedPages((current) => withMember(current, contextId, collapsed))
        }
        onAbsent={reportAbsent}
        {...(showPage === undefined ? {} : { onOpen: () => showPage(page.tabId) })}
        pollIntervalMs={frame.pollIntervalMs}
        previewIntervalMs={frame.previewIntervalMs}
        serverPictureIntervalMs={serverPictureIntervalMs}
        tabId={page.tabId}
        threadId={frame.threadId}
      />,
    ];
  });

  // Two cards or more can reach the composer; one never has. The stack is the
  // frame's own element, so its room above the composer, and above the cards
  // that ask over it, is handed to it as a custom property its stylesheet reads.
  const floating =
    (props.computerUse ? 1 : 0) +
    (dock === null ? (props.sharedCard === null ? 0 : 1) + pageCount : 0);
  const stackRef = useMemo(() => ({ current: stack }), [stack]);
  const clearance = useComposerClearance(stackRef, floating > 1, frameOf, THREAD_FOOT);
  useLayoutEffect(() => {
    if (stack === null || clearance === 0) return;
    stack.style.setProperty("--thread-activity-pip-clearance", `${clearance}px`);
    return () => {
      stack.style.removeProperty("--thread-activity-pip-clearance");
    };
  }, [clearance, stack]);

  // Moving between the thread and the column builds the cards anew (a portal
  // is another place in the tree), so each reads its page once more as it
  // arrives. The folds are kept above for that reason; a pin is a rare press.
  if (dock === null) return cards;
  return createPortal(
    <div aria-label="Browser pages" className="thread-activity-pip-dock" role="group">
      {props.sharedCard}
      {cards}
    </div>,
    dock,
  );
}

/** The thread pane's own frame: the layer whose foot the floating stack stops above. */
const frameOf = (stack: HTMLElement): Element | null => stack.closest(".thread-activity-frame");

/**
 * What a floating stack of cards ends above: the composer and the cards that
 * ask above it. Ending above the composer alone, it lay on those cards'
 * answers wherever the thread's column reached under it, as in a narrower window.
 */
const THREAD_FOOT = ".thread-composer, .ask-stack";

/** The set with one member added or taken away; the same set where that changes nothing. */
function withMember(set: ReadonlySet<string>, member: string, present: boolean) {
  if (set.has(member) === present) return set;
  const next = new Set(set);
  if (present) next.add(member);
  else next.delete(member);
  return next;
}

/**
 * The card of one page of the thread's Browser that lives in a context of its
 * own. It is read by that context, as its pane reads it: the thread's own read
 * leaves such a page out. It reads nothing once dismissed or once the host
 * says the context has ended, and takes no pictures while folded to its pill.
 * A page with nothing to show (the last action on it failed, as a load that
 * did not finish, or it is still blank) draws no card and has no share of the
 * pictures. Its context is still running, so it is read on and the card comes
 * with the page.
 */
function BrowserPagePicture(props: {
  readonly capture: DesktopPageCapture | undefined;
  readonly client: BrowserAutomationClient | undefined;
  readonly collapsed: boolean;
  readonly contextId: string;
  readonly onCollapsedChange: (collapsed: boolean) => void;
  /** Says that this page draws no card (dismissed, ended or blank), and takes it back when it does again. */
  readonly onAbsent: (contextId: string, absent: boolean) => void;
  readonly onOpen?: () => void;
  readonly pollIntervalMs: number | undefined;
  readonly previewIntervalMs: number | undefined;
  readonly serverPictureIntervalMs: number;
  readonly tabId: string;
  readonly threadId: BrowserThreadId;
}) {
  const { capture, contextId, onAbsent, previewIntervalMs } = props;
  const threadKey = String(props.threadId);
  const dismissed = useBrowserCardDismissed(threadKey, contextId);
  const reported = browserTabPageOf(useBrowserTabPages(), threadKey, props.tabId);
  const [desktopPicture, setDesktopPicture] = useState<DesktopPicture>(NO_DESKTOP_PICTURE);
  // A context the host says has ended does not come back: its page starts
  // again in a new one, which is another card. Asking again would only cost.
  const [ended, setEnded] = useState(false);
  // Whether the last read found the page blank. Kept as state because the
  // read itself is told whether to take a picture.
  const [blank, setBlank] = useState(false);
  const expanded = !dismissed && !blank && !props.collapsed;
  // The window's own picture comes first. The host is asked for one only where
  // there is no window to ask, or once the window has answered with nothing.
  const wantsHostPicture =
    expanded &&
    desktopPicture.picture === undefined &&
    (capture === undefined || desktopPicture.answered);
  // A blank page has no card to take a picture for, yet the host is asked to
  // look at it now and then, as the thread's own read asks. A page the person
  // drives records no action, so only a look tells the host that it has gone
  // somewhere. A folded card asks for nothing, blank or not.
  const looksAgain = blank && !dismissed && !props.collapsed;
  const read = useBrowserThreadRead({
    client: props.client,
    contextId,
    enabled: !dismissed && !ended,
    liveOnly: true,
    picture: wantsHostPicture || looksAgain,
    ...(props.pollIntervalMs !== undefined
      ? { pollIntervalMs: props.pollIntervalMs }
      : looksAgain
        ? { pollIntervalMs: BLANK_PAGE_LOOK_INTERVAL_MS }
        : wantsHostPicture
          ? { pollIntervalMs: props.serverPictureIntervalMs }
          : {}),
    threadId: props.threadId,
  });
  useEffect(() => {
    if (read.ended) setEnded(true);
  }, [read.ended]);
  const snapshot = read.snapshot;
  const pageBlank = snapshot !== undefined && !browserPageDrawn(snapshot);
  useEffect(() => setBlank(pageBlank), [pageBlank]);
  const absent = dismissed || ended || blank;
  useEffect(() => {
    if (!absent) return;
    onAbsent(contextId, true);
    return () => onAbsent(contextId, false);
  }, [absent, contextId, onAbsent]);
  const live = snapshot !== undefined;
  useEffect(() => {
    setDesktopPicture(NO_DESKTOP_PICTURE);
    // The read that finds a page blank is drawn before the state above says
    // so, and the window is asked for no picture of a blank page even once.
    if (!live || !expanded || pageBlank || capture === undefined) return;
    return startDesktopPictures({
      capture,
      intervalMs: previewIntervalMs,
      report: setDesktopPicture,
      request: { contextId, threadId: threadKey },
    });
  }, [capture, contextId, expanded, live, pageBlank, previewIntervalMs, threadKey]);
  if (snapshot === undefined || pageBlank) return null;
  return (
    <BrowserPictureInPictureCard
      collapsed={props.collapsed}
      desktopAnswered={capture === undefined || desktopPicture.answered}
      desktopPicture={desktopPicture.picture}
      onCollapse={() => props.onCollapsedChange(true)}
      onDismiss={() => dismissBrowserCard(threadKey, contextId)}
      onExpand={() => props.onCollapsedChange(false)}
      {...(props.onOpen === undefined ? {} : { onOpen: props.onOpen })}
      page={{ host: pageHost(reported?.url), title: cleanPageTitle(reported?.title) }}
      snapshot={snapshot}
    />
  );
}
