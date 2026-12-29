import {
  dismissBrowserCard,
  reportBrowserActivity,
  useBrowserCardDismissed,
  useBrowserCardRestoreRevision,
  useLiveBrowserCardDismissed,
} from "./browserCardActivity";
import { useBrowserThreadSnapshot } from "./useBrowserThreadSnapshot";
import { ThreadActivityPreviewContext } from "./ThreadActivityEnvironment";
import type { ThreadBrowserCardsProps } from "./ThreadBrowserCards";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { ComputerUseClient } from "@octant/client-runtime/computer-use-client";
import type { BrowserThreadId } from "@octant/contracts/browser-automation";
import type { BrowserAutomationSnapshot } from "@octant/contracts/browser-automation-rpc";
import type { ComputerUseSessionView } from "@octant/contracts/computer-use";
import { Eye, EyeOff, Globe, Minus, Monitor, PanelRight, Stop, X } from "../ui/icons";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { lazyOr } from "../lib/lazyOr";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { samePollingData } from "../polling/samePollingData";
import type { OctantHostBridge } from "../shell/hostBridge";
import { IconButton } from "../shell/IconButton";
import { PageFavicon } from "../shell/PageFavicon";
import { ApprovalOutsideContentNote } from "../composer/ApprovalOutsideContentNote";
import { onFirstPress } from "../ui/base/AskAnswer";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { computerUseApproveLabel } from "../computerUse/computerUseApprovalCopy";

/** How often the desktop app's own picture of the page is refreshed while the Browser PiP shows. */
const DESKTOP_PREVIEW_INTERVAL_MS = 3_000;
/** Refusals in a row after which the Browser PiP stops asking its window for a native picture. */
const PREVIEW_REFUSALS_BEFORE_STOP = 3;

/** One page of this thread's Browser in the side panel, in the order of its page row. */
export interface ThreadBrowserPage {
  /** The side panel tab that shows the page. */
  readonly tabId: string;
  /**
   * The Browser context the page lives in. Absent for a tab still waiting for
   * an address, and for the thread's own tab, whose page is the thread's
   * session.
   */
  readonly contextId?: string | undefined;
  /** The page the side panel showed last, where it holds more than one. */
  readonly viewed?: true;
}

/**
 * The Browser cards' stack: the thread's own card and one for each other page,
 * one of them in front, and the place they stand in. It loads with the first
 * Browser card. Until then, and for good where it cannot load, the thread's
 * own card floats alone.
 */
const ThreadBrowserCards = lazyOr<ThreadBrowserCardsProps>(
  () => import("./ThreadBrowserCards").then((module) => module.ThreadBrowserCards),
  ({ controls, sharedCard }) =>
    sharedCard === undefined ? null : <BrowserPictureInPictureCard {...sharedCard} {...controls} />,
);

export type DesktopPageCapture = NonNullable<OctantHostBridge["captureBrowserSurfacePreview"]>;

/** The window's own picture of a page, and whether the window has answered at all. */
export interface DesktopPicture {
  readonly picture: string | undefined;
  readonly answered: boolean;
}

export const NO_DESKTOP_PICTURE: DesktopPicture = { picture: undefined, answered: false };

export interface ThreadActivityPictureInPictureProps {
  /**
   * Whether this thread's Browser is already within reach on screen: shown by a
   * pane or the bottom panel, or a tab of the open side panel. A
   * picture-in-picture card would repeat it, so none is rendered and no
   * pictures are polled while this is true.
   */
  readonly browserVisible?: boolean;
  /**
   * The pages of this thread's Browser in the side panel, while that panel is
   * hidden. Each page that lives in a context of its own has a card in
   * the stack. Absent while the panel is on screen, where they are a press away.
   */
  readonly browserPages?: ReadonlyArray<ThreadBrowserPage>;
  readonly browserClient?: BrowserAutomationClient;
  readonly children: ReactNode;
  readonly computerUseClient?: ComputerUseClient;
  readonly enabled?: boolean;
  /** Desktop host bridge for display-only native page previews when available. */
  readonly hostBridge?: Pick<OctantHostBridge, "captureBrowserSurfacePreview">;
  readonly onComputerUseSessionChange?: (
    threadId: string,
    sessionId: string,
    represented: boolean,
  ) => void;
  /**
   * Asks the window shell to reveal this thread's Browser surface. The payload
   * names the live session so the shell, not this pane instance, can remember
   * a dismissal across remounts.
   */
  readonly onOpenBrowser?: (activity: { readonly sessionIds: ReadonlyArray<string> }) => void;
  /** Restores or opens this thread's Browser in the side panel on demand or sign-in hand-off. */
  readonly onShowBrowser?: () => void;
  /** Shows one page of this thread's Browser in the side panel. */
  readonly onShowBrowserPage?: (tabId: string) => void;
  readonly pollIntervalMs?: number;
  readonly previewIntervalMs?: number;
  readonly threadId: BrowserThreadId;
}

/**
 * Companion for a thread-owned Browser or Computer Use session.
 * It never creates or rebinds authority: every action goes back through the
 * existing exact-thread clients, while Browser actions route through the
 * shell's reveal callbacks.
 *
 * When a thread has a live Browser session and its side panel is hidden,
 * a compact floating picture-in-picture card shows a live preview with open,
 * collapse, and dismiss controls. Every other page of the thread's Browser has
 * a card behind it, a press away. Computer
 * Use keeps its approval and live status card in the same floating stack
 * without overlapping Browser previews. Where Environment stands beside the
 * thread in this pane, the Browser cards stand at the foot of its column.
 */
export function ThreadActivityPictureInPicture(props: ThreadActivityPictureInPictureProps) {
  const [computerSession, setComputerSession] = useState<ComputerUseSessionView>();
  const [collapsed, setCollapsed] = useState(false);
  const [browserCollapsed, setBrowserCollapsed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [desktopPicture, setDesktopPicture] = useState<DesktopPicture>(NO_DESKTOP_PICTURE);
  const [stack, setStack] = useState<HTMLDivElement | null>(null);
  // Whether the thread's own card is the one in front of the Browser cards.
  const [sharedCardDrawn, setSharedCardDrawn] = useState(true);
  const activityGeneration = useRef(0);
  const threadKey = String(props.threadId);
  const browserInSight = props.browserVisible === true;
  const liveBrowserDismissed = useLiveBrowserCardDismissed(threadKey);
  const browserRestoreRevision = useBrowserCardRestoreRevision(threadKey);

  // Behind another page's card nothing shows its picture, so none is taken.
  const wantsBrowserPicture =
    !browserInSight &&
    sharedCardDrawn &&
    !browserCollapsed &&
    !liveBrowserDismissed &&
    desktopPicture.picture === undefined;

  const browserSnapshot = useBrowserThreadSnapshot({
    client: props.browserClient,
    enabled: props.enabled !== false,
    liveOnly: true,
    picture: wantsBrowserPicture,
    ...(props.pollIntervalMs === undefined ? {} : { pollIntervalMs: props.pollIntervalMs }),
    threadId: props.threadId,
  });

  const browserPreviewKey =
    browserSnapshot?.context === undefined
      ? undefined
      : `${threadKey}:${String(browserSnapshot.context.contextId)}`;
  // The agent handed the page to the person to sign in: bring the Browser
  // forward once for that hand-off, wherever the person is in the thread. A
  // take-over is the person's own click in the Browser, so it needs no pull.
  const waitingForPerson =
    browserSnapshot?.waitingForPerson === "sign-in" ? browserSnapshot.waitingForPerson : undefined;
  const broughtForward = useRef<string | undefined>(undefined);
  const showBrowser = props.onShowBrowser;
  useEffect(() => {
    if (waitingForPerson === undefined) {
      broughtForward.current = undefined;
      return;
    }
    const handOff = browserPreviewKey ?? threadKey;
    if (broughtForward.current === handOff || showBrowser === undefined) return;
    broughtForward.current = handOff;
    showBrowser();
  }, [browserPreviewKey, showBrowser, threadKey, waitingForPerson]);
  const pollIntervalMs =
    props.pollIntervalMs ??
    (computerSession !== undefined && isComputerUseActivity(computerSession) ? 1_000 : 5_000);

  const loadComputerUse = useCallback(
    async (signal?: AbortSignal) => {
      const generation = activityGeneration.current;
      if (props.computerUseClient === undefined) {
        setComputerSession(undefined);
        return;
      }
      try {
        const sessions = await props.computerUseClient.list(signal);
        if (signal?.aborted === true || generation !== activityGeneration.current) return;
        const next = sessions
          .filter(
            (candidate) =>
              String(candidate.threadId) === threadKey && isComputerUseActivity(candidate),
          )
          .sort((left, right) => right.sequence - left.sequence)[0];
        setComputerSession((current) => (samePollingData(current, next) ? current : next));
      } catch (error) {
        if (signal?.aborted === true || isAbortError(error)) return;
        if (generation !== activityGeneration.current) return;
        setComputerSession(undefined);
      }
    },
    [props.computerUseClient, threadKey],
  );

  useEffect(() => {
    if (props.enabled === false) {
      activityGeneration.current += 1;
      setComputerSession(undefined);
      return;
    }
    const controller = new AbortController();
    let computerInFlight = false;
    const refreshComputer = async () => {
      if (computerInFlight) return;
      computerInFlight = true;
      await loadComputerUse(controller.signal).finally(() => {
        computerInFlight = false;
      });
    };
    // Paused while the window is hidden: nobody can see a card then.
    const stop = scheduleVisibleInterval(() => void refreshComputer(), pollIntervalMs, {
      runImmediately: true,
    });
    return () => {
      controller.abort();
      stop();
    };
  }, [loadComputerUse, pollIntervalMs, props.enabled]);

  const currentBrowserSnapshot = browserSnapshot;
  const currentComputerSession =
    props.enabled !== false &&
    computerSession !== undefined &&
    String(computerSession.threadId) === threadKey
      ? computerSession
      : undefined;

  const browserSessionIds =
    currentBrowserSnapshot === undefined ? [] : browserActivitySessionIds(currentBrowserSnapshot);
  const browserSessionKey = browserSessionIds.join("\0");
  const announcedBrowserSessionKey = useRef("");
  useEffect(() => {
    // The shell owns whether this session has already been offered. This
    // effect only reports a change in the live session set; a remount starts
    // with an empty ref and reports again, which is what lets the window
    // remember a dismissal the pane itself cannot.
    if (browserSessionKey === "" || browserSessionKey === announcedBrowserSessionKey.current) {
      announcedBrowserSessionKey.current = browserSessionKey;
      return;
    }
    announcedBrowserSessionKey.current = browserSessionKey;
    props.onOpenBrowser?.({ sessionIds: browserSessionIds });
  }, [browserSessionIds, browserSessionKey, props.onOpenBrowser]);

  const browserSessionContext = browserSessionIds[0];
  useEffect(
    () =>
      reportBrowserActivity(threadKey, {
        contextId: browserSessionContext,
        inSight: browserInSight,
      }),
    [browserInSight, browserSessionContext, threadKey],
  );

  const browserDismissed = useBrowserCardDismissed(threadKey, browserSessionContext);
  const hasLiveBrowser =
    props.enabled !== false &&
    currentBrowserSnapshot !== undefined &&
    browserSessionContext !== undefined;
  const browserCardAvailable =
    hasLiveBrowser &&
    !browserInSight &&
    !browserDismissed &&
    currentBrowserSnapshot !== undefined &&
    browserPageDrawn(currentBrowserSnapshot);
  const showBrowserPreview = browserCardAvailable && sharedCardDrawn;

  const previousBrowserKey = useRef(
    browserSessionContext === undefined ? undefined : `${threadKey}:${browserSessionContext}`,
  );
  const previousRestoreRevision = useRef(browserRestoreRevision);
  useEffect(() => {
    const nextKey =
      browserSessionContext === undefined ? undefined : `${threadKey}:${browserSessionContext}`;
    if (nextKey !== previousBrowserKey.current) {
      previousBrowserKey.current = nextKey;
      setBrowserCollapsed(false);
    }
    if (browserRestoreRevision !== previousRestoreRevision.current) {
      previousRestoreRevision.current = browserRestoreRevision;
      setBrowserCollapsed(false);
    }
  }, [browserRestoreRevision, browserSessionContext, threadKey]);

  const capture = props.hostBridge?.captureBrowserSurfacePreview;
  const previewIntervalMs = props.previewIntervalMs;
  // A card that comes to the front again shows its last picture until the next.
  useEffect(
    () => setDesktopPicture(NO_DESKTOP_PICTURE),
    [browserCardAvailable, browserSessionContext, capture, threadKey],
  );
  useEffect(() => {
    if (
      !showBrowserPreview ||
      browserCollapsed ||
      capture === undefined ||
      browserSessionContext === undefined
    ) {
      return;
    }
    return startDesktopPictures({
      capture,
      intervalMs: previewIntervalMs,
      report: setDesktopPicture,
      request: { contextId: browserSessionContext, threadId: threadKey },
    });
  }, [
    browserCollapsed,
    browserSessionContext,
    capture,
    previewIntervalMs,
    showBrowserPreview,
    threadKey,
  ]);

  const representedComputerUseSessionId = currentComputerSession?.sessionId;
  useEffect(() => {
    if (representedComputerUseSessionId === undefined) return;
    const sessionId = String(representedComputerUseSessionId);
    props.onComputerUseSessionChange?.(threadKey, sessionId, true);
    return () => props.onComputerUseSessionChange?.(threadKey, sessionId, false);
  }, [props.onComputerUseSessionChange, representedComputerUseSessionId, threadKey]);

  const previousComputerSessionId = useRef(currentComputerSession?.sessionId);
  useEffect(() => {
    if (currentComputerSession?.sessionId !== previousComputerSessionId.current) {
      previousComputerSessionId.current = currentComputerSession?.sessionId;
      setCollapsed(false);
    }
  }, [currentComputerSession?.sessionId]);

  function dismissBrowserPreview() {
    if (browserSessionContext === undefined) return;
    dismissBrowserCard(threadKey, browserSessionContext);
  }

  async function decideComputerUse(decision: "approved" | "denied", rememberForProject?: boolean) {
    const pending = currentComputerSession?.pendingApproval;
    if (
      pending === undefined ||
      currentComputerSession === undefined ||
      props.computerUseClient === undefined ||
      busy
    ) {
      return;
    }
    activityGeneration.current += 1;
    setBusy(true);
    try {
      const next = await props.computerUseClient.decide({
        sessionId: currentComputerSession.sessionId,
        threadId: currentComputerSession.threadId,
        authority: currentComputerSession.authority,
        actionId: pending.actionId,
        approvalId: pending.approvalId,
        decision,
        ...(rememberForProject === true ? { rememberForProject: true } : {}),
      });
      setComputerSession(isComputerUseActivity(next) ? next : undefined);
    } catch {
      setComputerSession(undefined);
    } finally {
      setBusy(false);
    }
  }

  async function stopComputerUse() {
    if (currentComputerSession === undefined || props.computerUseClient === undefined || busy)
      return;
    activityGeneration.current += 1;
    setBusy(true);
    try {
      const next = await props.computerUseClient.stop({
        sessionId: currentComputerSession.sessionId,
        threadId: currentComputerSession.threadId,
        authority: currentComputerSession.authority,
      });
      setComputerSession(isComputerUseActivity(next) ? next : undefined);
    } catch {
      setComputerSession(undefined);
    } finally {
      setBusy(false);
    }
  }

  const hasComputerUse = currentComputerSession !== undefined;

  const computerUsePreview = !hasComputerUse ? null : collapsed ? (
    <div className="thread-activity-pip-group">
      <OctantButton
        aria-label="Show Computer Use activity preview"
        className="thread-activity-pip-trigger window-no-drag"
        onClick={() => setCollapsed(false)}
        type="button"
        variant="secondary"
      >
        <span className="thread-activity-pip__pulse" />
        <Monitor aria-hidden="true" size={16} />
        <span>Computer Use active</span>
        <Eye aria-hidden="true" size={16} />
      </OctantButton>
      <div className="thread-activity-pip__collapsed-controls">
        {currentComputerSession.pendingApproval === undefined ? null : (
          <>
            {/* A strip has no room for the sources that marked the thread, so
                Approve there would be answered unseen. It opens the full
                prompt, which lists them above the controls. */}
            {currentComputerSession.pendingApproval.outsideContent === undefined ? (
              <OctantButton
                disabled={busy}
                onClick={onFirstPress(() => void decideComputerUse("approved"))}
                size="sm"
                type="button"
              >
                {computerUseApproveLabel(currentComputerSession.pendingApproval)}
              </OctantButton>
            ) : (
              <OctantButton
                disabled={busy}
                onClick={() => setCollapsed(false)}
                size="sm"
                type="button"
              >
                Review before approving
              </OctantButton>
            )}
            <OctantButton
              disabled={busy}
              onClick={onFirstPress(() => void decideComputerUse("denied"))}
              size="sm"
              type="button"
              variant="secondary"
            >
              Deny
            </OctantButton>
          </>
        )}
        {/* It moves up to where Approve stood once that is answered. */}
        <OctantButton
          disabled={busy}
          onClick={onFirstPress(() => void stopComputerUse())}
          size="sm"
          type="button"
          variant="secondary"
        >
          Stop Computer Use
        </OctantButton>
      </div>
    </div>
  ) : (
    <aside
      aria-label="Thread activity preview"
      className="thread-activity-pip"
      data-activity-kind="computer-use"
      data-approval={currentComputerSession.pendingApproval !== undefined ? "pending" : undefined}
    >
      <section
        aria-label="Computer Use activity"
        className="thread-activity-pip__card"
        data-kind="computer-use"
      >
        <ComputerUseActivityPreview
          busy={busy}
          onApprove={() => void decideComputerUse("approved")}
          onRememberForProject={() => void decideComputerUse("approved", true)}
          onDeny={() => void decideComputerUse("denied")}
          session={currentComputerSession}
        />
        {/* Name, status, and controls ride the picture's top edge and show
            under the pointer; a card with nothing to cover keeps them out in
            the open. */}
        <div className="thread-activity-pip__controls">
          <span className="thread-activity-pip__identity">
            {currentComputerSession.pendingApproval === undefined ? (
              <span className="thread-activity-pip__pulse" />
            ) : null}
            <Monitor aria-hidden="true" size={16} />
            <strong>Computer Use</strong>
            {currentComputerSession.pendingApproval === undefined ? (
              <span>
                {currentComputerSession.state === "waiting-for-approval"
                  ? "Approval needed"
                  : "Live"}
              </span>
            ) : null}
          </span>
          <span className="thread-activity-pip__header-actions">
            <IconButton
              icon={EyeOff}
              label="Hide activity preview"
              onClick={() => setCollapsed(true)}
            />
            <IconButton
              disabled={busy}
              icon={Stop}
              label="Stop Computer Use"
              onClick={onFirstPress(() => void stopComputerUse())}
            />
          </span>
        </div>
      </section>
    </aside>
  );

  const sharedCard =
    !browserCardAvailable || currentBrowserSnapshot === undefined
      ? undefined
      : {
          desktopAnswered: capture === undefined || desktopPicture.answered,
          desktopPicture: desktopPicture.picture,
          ...(props.onShowBrowser === undefined ? {} : { onOpen: props.onShowBrowser }),
          snapshot: currentBrowserSnapshot,
        };
  const browserCards =
    sharedCard !== undefined || (props.enabled !== false && props.browserPages !== undefined);

  const presentation = useMemo(
    () => ({
      available: hasComputerUse,
      hidden: collapsed,
      setHidden: setCollapsed,
    }),
    [hasComputerUse, collapsed],
  );
  return (
    <ThreadActivityPreviewContext.Provider value={presentation}>
      <div className="thread-activity-frame">
        <div className="thread-activity-frame__content">{props.children}</div>
        {hasComputerUse || browserCards ? (
          <div className="thread-activity-pip-stack" ref={setStack}>
            {computerUsePreview}
            {browserCards ? (
              <ThreadBrowserCards
                computerUse={hasComputerUse}
                controls={{
                  collapsed: browserCollapsed,
                  onCollapse: () => setBrowserCollapsed(true),
                  onDismiss: dismissBrowserPreview,
                  onExpand: () => setBrowserCollapsed(false),
                }}
                frame={props}
                onSharedCardDrawn={setSharedCardDrawn}
                sessionContext={browserSessionContext}
                sharedCard={sharedCard}
                stack={stack}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    </ThreadActivityPreviewContext.Provider>
  );
}

/**
 * Asks the desktop window for a page's picture now and at each interval while
 * the window is visible, and reports each answer. Returns the stop.
 */
export function startDesktopPictures(options: {
  readonly capture: DesktopPageCapture;
  /** How long between two pictures; the usual pace where none is given. */
  readonly intervalMs: number | undefined;
  readonly report: Dispatch<SetStateAction<DesktopPicture>>;
  readonly request: { readonly contextId: string; readonly threadId: string };
}): () => void {
  const { capture, report, request } = options;
  let stopped = false;
  let inFlight = false;
  let refusals = 0;
  let missedCaptures = 0;
  let stopSchedule: (() => void) | undefined;
  const stop = () => {
    stopped = true;
    stopSchedule?.();
  };
  const take = () => {
    if (stopped || inFlight) return;
    inFlight = true;
    capture(request).then(
      (picture) => {
        inFlight = false;
        refusals = 0;
        if (stopped) return;
        if (picture !== undefined && picture.length > 0) {
          missedCaptures = 0;
          report({ picture, answered: true });
          return;
        }
        missedCaptures += 1;
        report((last) => ({
          // After repeated empty native captures, clear the stale frame so
          // server screenshot polling resumes instead of freezing on it.
          picture: missedCaptures >= PREVIEW_REFUSALS_BEFORE_STOP ? undefined : last.picture,
          answered: true,
        }));
      },
      () => {
        inFlight = false;
        if (stopped) return;
        refusals += 1;
        missedCaptures += 1;
        if (refusals >= PREVIEW_REFUSALS_BEFORE_STOP) {
          stop();
          // Native capture stopped answering; clear the stale native frame so
          // server screenshot polling resumes instead of freezing the preview.
          report({ picture: undefined, answered: true });
          return;
        }
        report((last) => ({
          picture: missedCaptures >= PREVIEW_REFUSALS_BEFORE_STOP ? undefined : last.picture,
          answered: true,
        }));
      },
    );
  };
  stopSchedule = scheduleVisibleInterval(take, options.intervalMs ?? DESKTOP_PREVIEW_INTERVAL_MS, {
    runImmediately: true,
  });
  if (stopped) stopSchedule();
  return stop;
}

/**
 * Whether a Browser page has something to show. A page whose load failed
 * is blank: floated over the thread it was an empty white card, white in dark
 * too, over the controls under it. The Browser tool says what went wrong.
 */
export function browserPageDrawn(snapshot: BrowserAutomationSnapshot): boolean {
  if (snapshot.status === "failed") return false;
  const url =
    snapshot.observation?.url ??
    snapshot.contexts?.find((entry) => isActiveBrowserContextState(entry.context.state))
      ?.observation?.url;
  return url === undefined || !/^(?:about:blank|chrome-error:)/.test(url);
}

/** What folds and dismisses the Browser cards: the one in front answers for them all. */
export interface BrowserCardControls {
  readonly collapsed: boolean;
  readonly onCollapse: () => void;
  readonly onDismiss: () => void;
  readonly onExpand: () => void;
}

/** What the thread's own Browser card shows. */
export interface SharedBrowserCard {
  readonly desktopAnswered: boolean;
  readonly desktopPicture: string | undefined;
  readonly onOpen?: () => void;
  readonly snapshot: BrowserAutomationSnapshot;
}

export interface BrowserPictureInPictureCardProps extends BrowserCardControls, SharedBrowserCard {
  /** Which of several cards this is, and what brings the next one to the front. */
  readonly deck?:
    | { readonly count: number; readonly onNext: () => void; readonly position: number }
    | undefined;
  /**
   * A page of the side panel's Browser, as its pane last named it. The person
   * browses a native page without the host seeing the new title or address,
   * so the pane's report names the card before the host's read does. With it
   * the card is one of several and is named for its page.
   */
  readonly page?: { readonly host: string | undefined; readonly title: string | undefined };
}

export function BrowserPictureInPictureCard(props: BrowserPictureInPictureCardProps) {
  const deck = props.deck;
  const activeListedContext = props.snapshot.contexts?.find((entry) =>
    isActiveBrowserContextState(entry.context.state),
  );
  const observation = props.snapshot.observation ?? activeListedContext?.observation;
  const host = props.page?.host ?? browserHostOf(observation?.url);
  const rawTitle = props.page?.title ?? observation?.title?.trim();
  const title = rawTitle !== undefined && rawTitle !== "" ? rawTitle : (host ?? "Browser");
  const label = props.page === undefined ? "Browser preview" : `Browser preview: ${title}`;
  const profile = profileNameOf(
    props.snapshot.context?.policy.profile ?? activeListedContext?.context.policy.profile,
  );
  const pages = props.snapshot.contexts?.length ?? 1;
  const agentDriving = isBrowserAgentDriving(props.snapshot);
  const detail = [
    host !== undefined && host !== title ? host : undefined,
    profile,
    pages > 1 ? `${pages} pages` : undefined,
    props.snapshot.waitingForPerson === "take-over" ? "Taking over" : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(" · ");

  if (props.collapsed) {
    return (
      <div
        aria-label={label}
        className="thread-activity-pip thread-activity-pip--browser-pill"
        data-activity-kind="browser"
        data-collapsed="true"
        role="group"
      >
        <div
          className="thread-activity-pip__card thread-activity-pip__browser-pill"
          data-kind="browser"
        >
          <OctantButton
            aria-label={`Expand Browser preview: ${title}`}
            className="thread-activity-pip__pill-expand"
            onClick={props.onExpand}
            type="button"
            variant="bare"
          >
            <span
              aria-hidden="true"
              className="thread-activity-pip__pulse"
              data-live={agentDriving ? "true" : undefined}
            />
            <PageFavicon src={observation?.faviconDataUrl} />
            <span className="thread-activity-pip__pill-label">{title}</span>
            {deck === undefined ? null : (
              <span className="thread-activity-pip__browser-meta">+{deck.count - 1}</span>
            )}
            <Eye aria-hidden="true" className="thread-activity-pip__pill-icon" size={16} />
          </OctantButton>
          <span className="thread-activity-pip__header-actions">
            {props.onOpen === undefined ? null : (
              <IconButton icon={PanelRight} label="Open in side panel" onClick={props.onOpen} />
            )}
            <IconButton icon={X} label="Dismiss Browser preview" onClick={props.onDismiss} />
          </span>
        </div>
      </div>
    );
  }

  const serverPicture = observation?.stale === false ? observation.screenshotDataUrl : undefined;
  const picture = props.desktopPicture ?? serverPicture;
  const waitingForPicture = !props.desktopAnswered || observation === undefined;
  const openLabel = `${title === "Browser" ? "Open Browser in side panel" : `Open Browser in side panel: ${title}`}${
    profile === undefined ? "" : `, ${profile} profile`
  }`;

  const visual =
    picture !== undefined ? (
      <img alt="" className="thread-activity-pip__browser-image" draggable={false} src={picture} />
    ) : waitingForPicture ? (
      <span className="thread-activity-pip__browser-placeholder">
        <span aria-hidden="true" className="skeleton thread-activity-pip__browser-skeleton" />
        <span className="thread-activity-pip__browser-placeholder-copy">
          <Globe aria-hidden="true" size={16} />
          <span>Loading preview</span>
        </span>
      </span>
    ) : (
      <span className="thread-activity-pip__browser-placeholder">
        <span className="thread-activity-pip__browser-placeholder-copy">
          <PageFavicon src={observation.faviconDataUrl} />
          <span>{host ?? title}</span>
          <span className="thread-activity-pip__browser-placeholder-note">Live session active</span>
        </span>
      </span>
    );

  return (
    <div
      aria-label={label}
      className="thread-activity-pip thread-activity-pip--browser"
      data-activity-kind="browser"
      data-deck={deck === undefined ? undefined : Math.min(deck.count, 3)}
      role="group"
    >
      <section
        className="thread-activity-pip__card thread-activity-pip__browser-card"
        data-kind="browser"
      >
        <header className="thread-activity-pip__browser-header">
          <span className="thread-activity-pip__identity">
            <span
              aria-hidden="true"
              className="thread-activity-pip__pulse"
              data-live={agentDriving ? "true" : undefined}
            />
            <PageFavicon src={observation?.faviconDataUrl} />
            <span className="thread-activity-pip__browser-heading">
              <strong>{title}</strong>
              {detail === "" ? null : (
                <span className="thread-activity-pip__browser-meta">{detail}</span>
              )}
            </span>
          </span>
          <span className="thread-activity-pip__header-actions">
            {deck === undefined ? null : (
              <OctantTooltip label="Next page">
                <OctantButton
                  aria-label={`Next page, ${deck.position} of ${deck.count} is in front`}
                  className="thread-activity-pip__next"
                  onClick={deck.onNext}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {deck.position}/{deck.count}
                </OctantButton>
              </OctantTooltip>
            )}
            {props.onOpen === undefined ? null : (
              <IconButton icon={PanelRight} label="Open in side panel" onClick={props.onOpen} />
            )}
            <IconButton icon={Minus} label="Collapse Browser preview" onClick={props.onCollapse} />
            <IconButton icon={X} label="Dismiss Browser preview" onClick={props.onDismiss} />
          </span>
        </header>
        {props.onOpen === undefined ? (
          <div className="thread-activity-pip__browser-stage">{visual}</div>
        ) : (
          <OctantButton
            aria-label={openLabel}
            className="thread-activity-pip__browser-open"
            onClick={props.onOpen}
            type="button"
            variant="bare"
          >
            {visual}
          </OctantButton>
        )}
      </section>
    </div>
  );
}

function ComputerUseActivityPreview(props: {
  readonly busy: boolean;
  readonly onApprove: () => void;
  readonly onRememberForProject: () => void;
  readonly onDeny: () => void;
  readonly session: ComputerUseSessionView;
}) {
  if (props.session.pendingApproval !== undefined) {
    return (
      <div className="thread-activity-pip__permission">
        <div className="thread-activity-pip__permission-title">
          <Monitor aria-hidden="true" size={16} />
          <h3>Allow computer access?</h3>
        </div>
        <p>{props.session.pendingApproval.summary}</p>
        {props.session.pendingApproval.outsideContent === undefined ? null : (
          <ApprovalOutsideContentNote
            outsideContent={props.session.pendingApproval.outsideContent}
          />
        )}
        <div className="thread-activity-pip__permission-actions">
          <OctantButton
            disabled={props.busy}
            onClick={onFirstPress(props.onDeny)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Deny
          </OctantButton>
          {props.session.pendingApproval.canRememberForProject === true ? (
            <OctantButton
              disabled={props.busy}
              onClick={onFirstPress(props.onRememberForProject)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Remember for this Project
            </OctantButton>
          ) : null}
          <OctantButton
            disabled={props.busy}
            onClick={onFirstPress(props.onApprove)}
            size="sm"
            type="button"
          >
            {computerUseApproveLabel(props.session.pendingApproval)}
          </OctantButton>
        </div>
      </div>
    );
  }
  return (
    <div className="thread-activity-pip__visual thread-activity-pip__empty">
      <Monitor aria-hidden="true" size={24} />
      <strong>{computerUseState(props.session.state)}</strong>
      <span>The screen itself stays on this computer; activity and approvals remain visible.</span>
    </div>
  );
}

function browserActivitySessionIds(snapshot: BrowserAutomationSnapshot): ReadonlyArray<string> {
  const ids: string[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (id === "" || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };
  if (snapshot.context !== undefined) add(String(snapshot.context.contextId));
  if (snapshot.contexts !== undefined) {
    for (const entry of snapshot.contexts) add(String(entry.context.contextId));
  }
  return ids;
}

function isComputerUseActivity(session: ComputerUseSessionView): boolean {
  return (
    session.state === "requesting-approval" ||
    session.state === "active" ||
    session.state === "waiting-for-approval" ||
    session.state === "running" ||
    session.state === "stopping"
  );
}

function computerUseState(state: ComputerUseSessionView["state"]): string {
  return state === "waiting-for-approval" || state === "requesting-approval"
    ? "Approval needed"
    : state === "stopping"
      ? "Computer Use stopping"
      : "Computer Use running";
}

function isActiveBrowserContextState(state: string | undefined): boolean {
  return state === "creating" || state === "active" || state === "stopping" || state === "failed";
}

function isBrowserAgentDriving(snapshot: BrowserAutomationSnapshot): boolean {
  if (snapshot.waitingForPerson !== undefined) return false;
  const driving = (state: string | undefined) => state === "creating" || state === "active";
  if (snapshot.contexts !== undefined && snapshot.contexts.length > 0) {
    return snapshot.contexts.some((entry) => driving(entry.context.state));
  }
  return driving(snapshot.context?.state);
}

function browserHostOf(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  try {
    const host = new URL(url).host;
    return host === "" ? undefined : host;
  } catch {
    return undefined;
  }
}

/** The name of the stored profile a page lives in; a Private page has none worth naming. */
function profileNameOf(
  profile: NonNullable<BrowserAutomationSnapshot["context"]>["policy"]["profile"],
): string | undefined {
  if (profile === undefined || profile.kind === "private") return undefined;
  return profile.kind === "personal" ? "Personal" : "Project";
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "name" in error && error.name === "AbortError"
  );
}
