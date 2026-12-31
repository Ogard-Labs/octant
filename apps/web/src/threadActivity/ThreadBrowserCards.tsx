import { dismissBrowserCard, useBrowserCardDismissed } from "./browserCardActivity";
import {
  browserPageDrawn,
  BrowserPictureInPictureCard,
  NO_DESKTOP_PICTURE,
  startDesktopPictures,
  type BrowserCardControls,
  type BrowserPictureInPictureCardProps,
  type DesktopPageCapture,
  type DesktopPicture,
  type SharedBrowserCard,
  type ThreadActivityPictureInPictureProps,
  type ThreadBrowserPage,
} from "./ThreadActivityPictureInPicture";
import { useBrowserThreadRead } from "./useBrowserThreadSnapshot";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { BrowserThreadId } from "@octant/contracts/browser-automation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  browserTabPageOf,
  cleanPageTitle,
  pageHost,
  useBrowserTabPages,
} from "../browser/browserTabPages";
import { useEnvironmentPictureSlot } from "../shell/environmentPictureSlot";
import { environmentWidths } from "../shell/rightUtilityDockModel";
import { useComposerClearance } from "../shell/useComposerClearance";
import { useTypographyProjection } from "../theme/TypographyProvider";
import "./thread-browser-cards.css";

/** How often the host is asked for the front page's picture where the window has none of its own. */
const SERVER_PICTURE_INTERVAL_MS = 1_000;
/** How often the host is asked to look again at a page that has nothing to show. */
const BLANK_PAGE_LOOK_INTERVAL_MS = 5_000;

const NONE: ReadonlySet<string> = new Set();
const NO_PAGES: ReadonlyArray<ThreadBrowserPage> = [];

export interface ThreadBrowserCardsProps {
  /** Whether the Computer Use card stands in the floating stack as well. */
  readonly computerUse: boolean;
  /** Whether the cards are folded to a pill, and what folds and dismisses them. */
  readonly controls: BrowserCardControls;
  /**
   * What the thread's frame was given: the Browser client, the pages of the
   * hidden side panel, how to bring one up, and the pace of the reads.
   */
  readonly frame: ThreadActivityPictureInPictureProps;
  /** Says whether the thread's own card is in front, so its read takes pictures only then. */
  readonly onSharedCardDrawn: (drawn: boolean) => void;
  /** The context the thread's session lives in, as the thread's own read last found it. */
  readonly sessionContext: string | undefined;
  /** The card of the thread's own session, where it has one. */
  readonly sharedCard: SharedBrowserCard | undefined;
  /** The floating stack on the thread's trailing edge, which the front card stands in. */
  readonly stack: HTMLElement | null;
}

/**
 * A thread's Browser cards: the thread's own, then one for each page that
 * lives in a context of its own, in the order of the page row. One is in
 * front, the page the person looked at last or chose here, else the page of the
 * thread's session, and the rest wait behind it: a card each took the thread's whole side. Only
 * the front page is pictured. The card stands at the foot of Environment's
 * column while it is beside this thread, and floats in the thread's stack
 * otherwise, on the same edge and at the same width: at the thread's foot
 * where the margin beside the composer holds it, and in the top corner where
 * it does not. Loaded with the first Browser card, so a thread without a
 * Browser pays nothing for it.
 */
export function ThreadBrowserCards(props: ThreadBrowserCardsProps) {
  const { frame, onSharedCardDrawn, sessionContext, stack } = props;
  const threadKey = String(frame.threadId);
  const listed = frame.browserPages ?? NO_PAGES;
  // The pages with something to show: read, live, not blank and not dismissed.
  const [shownPages, setShownPages] = useState(NONE);
  const [chosen, setChosen] = useState<string>();
  // The page the person looked at last, before the panel that showed it was
  // hidden. The thread's own tab names no context: its page is the session.
  const viewedPage = listed.find((page) => page.viewed === true);
  const viewed = viewedPage === undefined ? undefined : (viewedPage.contextId ?? sessionContext);
  // A session after another is the page the agent went on to, so it comes to
  // the front. The first one found is where the thread already was.
  const lastSession = useRef(sessionContext);
  useEffect(() => {
    if (sessionContext === lastSession.current) return;
    if (lastSession.current !== undefined && sessionContext !== undefined) {
      setChosen(sessionContext);
    }
    lastSession.current = sessionContext;
  }, [sessionContext]);

  // Environment's column in this thread's own pane takes the Browser cards. A
  // column standing in another pane describes another thread.
  const slot = useEnvironmentPictureSlot();
  const pane = stack?.closest(".workspace-pane") ?? null;
  const dock = pane !== null && slot?.closest(".workspace-pane") === pane ? slot : null;

  // The thread's session can live in a page the side panel holds as a tab of
  // its own. That page has its own card, read by its own context, so the
  // thread's own card would repeat it.
  const sharedCard = listed.some((page) => page.contextId === sessionContext)
    ? undefined
    : props.sharedCard;
  // A tab still waiting for an address has no page yet, and the page that
  // holds the thread's session is on screen wherever that Browser is.
  const pages = listed.flatMap(({ contextId, tabId }) =>
    contextId === undefined || (frame.browserVisible === true && contextId === sessionContext)
      ? []
      : [{ contextId, tabId }],
  );
  const deck = [
    ...(sharedCard === undefined || sessionContext === undefined ? [] : [sessionContext]),
    ...pages.map((page) => page.contextId).filter((contextId) => shownPages.has(contextId)),
  ];
  const front =
    [chosen, viewed, sessionContext].find(
      (context) => context !== undefined && deck.includes(context),
    ) ?? deck[0];
  const sharedCardFront = sharedCard !== undefined && front === sessionContext;
  useLayoutEffect(() => {
    onSharedCardDrawn(sharedCardFront);
    return () => onSharedCardDrawn(true);
  }, [onSharedCardDrawn, sharedCardFront]);

  const reportShown = useCallback(
    (contextId: string, shown: boolean) =>
      setShownPages((current) => withMember(current, contextId, shown)),
    [],
  );

  // The next card has a button of its own, so the keyboard goes along with it.
  const follow = useRef(false);
  useLayoutEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    (dock ?? stack)
      ?.querySelector<HTMLElement>(".thread-activity-pip__next")
      ?.focus({ preventScroll: true });
  }, [dock, front, stack]);
  const position = front === undefined ? 0 : deck.indexOf(front) + 1;
  const card = {
    ...props.controls,
    deck:
      deck.length < 2
        ? undefined
        : {
            count: deck.length,
            onNext: () => {
              follow.current = true;
              setChosen(deck[position % deck.length]);
            },
            position,
          },
    // One card on screen, so its X takes them all away.
    onDismiss: () => {
      for (const contextId of deck) dismissBrowserCard(threadKey, contextId);
    },
  };

  const showPage = frame.onShowBrowserPage;
  const cards = (
    <>
      {sharedCard !== undefined && sharedCardFront ? (
        <BrowserPictureInPictureCard {...sharedCard} {...card} />
      ) : null}
      {pages.map(({ contextId, tabId }) => (
        <BrowserPagePicture
          capture={frame.hostBridge?.captureBrowserSurfacePreview}
          card={card}
          client={frame.browserClient}
          contextId={contextId}
          front={contextId === front}
          key={contextId}
          onShown={reportShown}
          {...(showPage === undefined ? {} : { onOpen: () => showPage(tabId) })}
          pollIntervalMs={frame.pollIntervalMs}
          previewIntervalMs={frame.previewIntervalMs}
          tabId={tabId}
          threadId={frame.threadId}
        />
      ))}
    </>
  );

  // The stack is the frame's own element, so its room above the composer, and
  // above the cards that ask over it, is handed to it as a custom property its
  // stylesheet reads. No such room taken means that the margin beside the
  // composer holds the card, and it stands at the thread's foot in it.
  // Computer Use asks for answers, so its card keeps the stack in the corner.
  const floating = dock === null && front !== undefined;
  const stackRef = useMemo(() => ({ current: stack }), [stack]);
  const clearance = useComposerClearance(stackRef, floating, frameOf);
  const atFoot = floating && !props.computerUse && clearance === 0;
  const { card: cardWidth } = environmentWidths(useTypographyProjection("ui").fontSize);
  useLayoutEffect(() => {
    if (stack === null) return;
    stack.style.setProperty("--thread-activity-pip-width", `${cardWidth}px`);
    stack.style.setProperty("--thread-activity-pip-clearance", `${clearance}px`);
    stack.toggleAttribute("data-at-foot", atFoot);
    // The Computer Use card can outlast these cards, and stands in the corner.
    return () => stack.removeAttribute("data-at-foot");
  }, [atFoot, cardWidth, clearance, stack]);

  // Moving between the thread and the column builds the cards anew (a portal
  // is another place in the tree), so each reads its page once more as it
  // arrives.
  return dock === null
    ? cards
    : createPortal(<div className="thread-activity-pip-dock">{cards}</div>, dock);
}

/** The thread pane's own frame: the layer whose foot the floating stack stops above. */
const frameOf = (stack: HTMLElement): Element | null => stack.closest(".thread-activity-frame");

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
 * says the context has ended, and takes no pictures behind another card or
 * folded to its pill. A page with nothing to show (the last action on it
 * failed, as a load that did not finish, or it is still blank) has no card.
 * Its context is still running, so it is read on and the card comes with the
 * page.
 */
function BrowserPagePicture(props: {
  readonly capture: DesktopPageCapture | undefined;
  readonly card: BrowserCardControls & Pick<BrowserPictureInPictureCardProps, "deck">;
  readonly client: BrowserAutomationClient | undefined;
  readonly contextId: string;
  readonly front: boolean;
  /** Says whether this page has something to show, and so a card. */
  readonly onShown: (contextId: string, shown: boolean) => void;
  readonly onOpen?: () => void;
  readonly pollIntervalMs: number | undefined;
  readonly previewIntervalMs: number | undefined;
  readonly tabId: string;
  readonly threadId: BrowserThreadId;
}) {
  const { capture, contextId, front, onShown, previewIntervalMs } = props;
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
  const pictured = front && !dismissed && !blank && !props.card.collapsed;
  // The window's own picture comes first. The host is asked for one only where
  // there is no window to ask, or once the window has answered with nothing.
  const wantsHostPicture =
    pictured &&
    desktopPicture.picture === undefined &&
    (capture === undefined || desktopPicture.answered);
  // A blank page has no card to take a picture for, yet the host is asked to
  // look at it now and then, as the thread's own read asks. A page the person
  // drives records no action, so only a look tells the host that it has gone
  // somewhere. Folded cards ask for nothing, blank or not.
  const looksAgain = blank && !dismissed && !props.card.collapsed;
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
          ? { pollIntervalMs: SERVER_PICTURE_INTERVAL_MS }
          : {}),
    threadId: props.threadId,
  });
  useEffect(() => {
    if (read.ended) setEnded(true);
  }, [read.ended]);
  const snapshot = read.snapshot;
  const live = snapshot !== undefined;
  const pageBlank = snapshot !== undefined && !browserPageDrawn(snapshot);
  useEffect(() => setBlank(pageBlank), [pageBlank]);
  const shown = live && !pageBlank && !dismissed && !ended;
  useLayoutEffect(() => {
    if (!shown) return;
    onShown(contextId, true);
    return () => onShown(contextId, false);
  }, [contextId, onShown, shown]);
  // A page that comes to the front again shows its last picture until the next.
  useEffect(() => {
    if (!shown) setDesktopPicture(NO_DESKTOP_PICTURE);
  }, [shown]);
  useEffect(() => {
    // The read that finds a page blank is drawn before the state above says
    // so, and the window is asked for no picture of a blank page even once.
    if (!shown || !pictured || capture === undefined) return;
    return startDesktopPictures({
      capture,
      intervalMs: previewIntervalMs,
      report: setDesktopPicture,
      request: { contextId, threadId: threadKey },
    });
  }, [capture, contextId, pictured, previewIntervalMs, shown, threadKey]);
  if (!front || snapshot === undefined || !shown) return null;
  return (
    <BrowserPictureInPictureCard
      {...props.card}
      desktopAnswered={capture === undefined || desktopPicture.answered}
      desktopPicture={desktopPicture.picture}
      {...(props.onOpen === undefined ? {} : { onOpen: props.onOpen })}
      page={{ host: pageHost(reported?.url), title: cleanPageTitle(reported?.title) }}
      snapshot={snapshot}
    />
  );
}
