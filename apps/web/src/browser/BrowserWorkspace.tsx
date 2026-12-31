import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import "../styles/browser-feedback.css";
import "../styles/browser-workspace.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { useBrowserAccountProfiles } from "./useBrowserAccountProfiles";
import {
  browserProfileChoiceOf,
  browserProfileFromChoice,
  browserProfileKey,
  formatBrowserElementSnapshot,
  originAllowed,
} from "@octant/domain";
import { localServerName } from "@octant/domain/local-server-name";
import { browserProfileLabel } from "./browserProfileCopy";
import { livePageOf, publishBrowserTabPage } from "./browserTabPages";
import { noteBrowserPageStart } from "./browserPageStarts";
import type { BrowserAgentAvailability } from "@octant/contracts";
import { agentAvailabilityNote } from "./BrowserAgentStatus";
import { useElementWidth } from "../lib/useElementWidth";
import { BrowserCredentialBindingControl } from "./BrowserCredentialBindingControl";
import {
  BrowserAutomationClientFailure,
  type BrowserAutomationClient,
} from "@octant/client-runtime/browser-automation-client";
import type {
  BrowserAutomationSnapshot,
  BrowserTaskProfileState,
  BrowserThreadScope,
  BrowserWorkspaceStatus,
} from "@octant/contracts/browser-automation-rpc";
import type {
  BrowserActionKind,
  BrowserActionRequest,
  BrowserCaptureNotKeptReason,
  BrowserRecordingEnding,
  BrowserCaptureId,
  BrowserContextId,
  BrowserProfile,
  BrowserViewportPoint,
} from "@octant/contracts/browser-automation";
import type {
  BrowserProfileSummary,
  StoredBrowserProfile,
} from "@octant/contracts/browser-profiles";
import {
  decodeBrowserProfileChoice,
  type BrowserProfileChoice,
} from "@octant/contracts/project-browser";
import {
  ANY_BROWSER_ORIGIN,
  MAX_BROWSER_TABS_PER_CONTEXT,
} from "@octant/contracts/browser-automation";
import type { ToolActionRequest } from "@octant/contracts/tool-actions";
import { decodeThreadId } from "@octant/contracts/thread-id";
import type { LocalServerOpenTarget, LocalServerSnapshot } from "@octant/contracts";
import type { ProjectId } from "@octant/contracts/projects";
import type { WorkspaceTab } from "@octant/contracts/shell";
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  ColumnsTwo,
  Camera,
  Globe,
  ExternalLink,
  Ellipsis,
  TakeOver,
  KeyRound,
  Monitor,
  Lock,
  LogOut,
  MessageSquarePlus,
  Minus,
  MousePointerClick,
  PanelRight,
  Pencil,
  Plus,
  RefreshCw,
  Square,
  Terminal,
  Type,
  RotateCcw,
  RotateCw,
  Search,
  ShieldCheck,
  Undo2,
  User,
  Video,
  X,
} from "../ui/icons";
import {
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { moveFocusOut } from "../lib/moveFocusOut";
import { isApplePlatform } from "../platform";
import { OctantButton, OctantIconButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { ProductFeedbackPanel } from "./ProductFeedbackPanel";
import { BrowserAnnotateBar, type AnnotateTool } from "./BrowserAnnotateBar";
import type { MarkupTool } from "./BrowserMarkupBar";
import { useProductFeedback, type ProductFeedback } from "./useProductFeedback";
import { composerThreadDrafts } from "../composer/composerThreadDraftStore";
import type { BrowserElementSnapshot } from "@octant/contracts/product-feedback";
import { useBrowserFeedbackPointing } from "./useBrowserFeedbackPointing";
import type { OctantHostBridge } from "../shell/hostBridge";
import { ToolUnavailable } from "../shell/ToolUnavailable";
import { useNativeBrowserSurface } from "./useNativeBrowserSurface";
import { BrowserMarkupStage, type MarkupNotice } from "./BrowserMarkupStage";
import { PairedBrowserHoldStage } from "./PairedBrowserHoldStage";
import { BrowserFindRow } from "./BrowserFindRow";
import { BrowserPageRow } from "../shell/BrowserPageRow";
import { BrowserPagesContext } from "../shell/browserPages";
import {
  MAX_WAITING_OFFERS,
  threadImageOfferKey,
  threadImageOffers,
} from "../composer/threadImageOffers";
import { OctantAlert } from "../ui/base/OctantAlert";
import { useLocalServersController } from "../environment/useLocalServersController";
import { readRecentBrowserPages, recordRecentBrowserPage } from "./recentBrowserPages";
import { recallPageFavicon, rememberPageFavicon } from "./pageFavicons";
import { PageFavicon } from "../shell/PageFavicon";
import { BrowserCookieImportDialog } from "./BrowserCookieImportDialog";
import {
  BrowserProfileControl,
  browserProfileMenuItems,
  importAgainLabel,
} from "./BrowserProfileControl";
import { importBrowserCookies } from "./browserCookieImport";
import {
  cookieImportSourceName,
  rememberedCookieImport,
  useCookieImportMemory,
  type RememberedCookieImport,
} from "./cookieImportMemory";
import {
  BrowserExtensionsButton,
  extensionMenuItems,
  openBrowserExtension,
  useBrowserExtensions,
} from "./BrowserExtensionsButton";
import {
  BROWSER_BUTTON_WIDTH,
  BROWSER_COUNTED_BUTTON_WIDTH,
  foldedTrailing,
  profileNameFits,
  type BrowserToolbarTrailing,
  type BrowserToolbarTrailingItem,
} from "./browserToolbarFold";
import {
  profileChoiceOf,
  readRememberedProfileChoice,
  webHostnameOf,
  writeRememberedProfileChoice,
} from "./browserProfileCopy";
import { BrowserAddressAtRest } from "./BrowserAddressAtRest";
import { makeBrowserToolAction, normalizeBrowserUrl, openingViewport } from "./browserNavigation";
import { RENDERER_OVERLAY_SELECTOR } from "./rendererOverlaySelector";
import { useHeadlessPageWatch } from "./useHeadlessPageWatch";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { OctantStatusDot } from "../ui/base/OctantStatusDot";

const BROWSER_REFRESH_INTERVAL_MS = 500;
const BROWSER_MAX_REFRESH_INTERVAL_MS = 5_000;

export interface BrowserWorkspaceProps {
  readonly client: BrowserAutomationClient;
  readonly onAgentBrowserRecovery?: (
    reason: "no-tool-transport" | "excluded-by-thread-constraints" | "host-lends-no-browser",
  ) => void;
  readonly hostBridge?: OctantHostBridge;
  readonly tab: Extract<WorkspaceTab, { kind: "browser" }>;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  /**
   * The checkout thread's Project. With it, a Browser that has no page yet offers
   * the servers running for that checkout instead of a placeholder address.
   */
  readonly projectId?: ProjectId;
  /**
   * Dock this thread's research browser into the focus zone. Absent when this
   * window has no zone to dock into. The dock shows the same thread's browsing
   * context under the same authority; docking moves where the page is shown
   * and changes nothing about what may reach it.
   */
  readonly onDockResearch?: (request: {
    readonly threadId: string;
    readonly mode: FolderBoundRoute;
  }) => void;
  /** Reports the isolated context created by a repeatable dock tab. */
  readonly onContextCreated?: (contextId: BrowserContextId) => void;
  /** Opens Settings, where browser extensions are managed. */
  readonly onManageExtensions?: () => void;
  /** A newly added Browser tab must not attach to another tab's current context. */
  readonly startFresh?: boolean;
  /**
   * Offer Draw on page. Only where this thread's message is the place a marked-up
   * picture goes: a Browser with no thread composer beside it offers nothing.
   */
  readonly canDrawOnPage?: boolean;
  /**
   * The dock tab this pane is the page of. With it the pane reports its page's
   * live title and address, which name the tab in the dock.
   */
  readonly dockTabId?: string;
}

interface HeldReopen {
  readonly pageId: BrowserContextId;
  readonly choice: BrowserProfileChoice;
}

/**
 * The page a restart took that this window reserved, by thread, so the chosen
 * profile survives a thread switch and one thread's choice never shows in
 * another. Lost on a reload, which is safe: the host still offers the page to
 * this window, and Reopen reserves it again.
 */
const heldReopens = new Map<string, HeldReopen>();
const heldReopenKey = (mode: string, threadId: unknown) => `${mode}:${String(threadId)}`;

/**
 * The address each page last failed to load, by page, with the page the
 * failure was read on. The host's read of a page says only that an action
 * failed, not that it was a load, so a tab shown again after another tool
 * would fall back to the host's bare words and lose the address and Try again.
 * The host keeps a failure on the page as it stood, so the address holds only
 * while a read shows that same page: once the agent has moved the page on, a
 * failure of its own never names the person's old address. Dropped by any read
 * that does not show this failure, or by another action on the page.
 */
const failedLoads = new Map<string, { readonly address: string; readonly page: string }>();

/** Which page a read shows, as far as a failure held on it can tell. */
function failedPageOf(snapshot: BrowserAutomationSnapshot | undefined): string {
  return JSON.stringify([snapshot?.observation?.revision, snapshot?.observation?.url]);
}

/** The page row holds Take over beside two page tabs and New page from this width. */
const PAGE_ROW_ACTION_MIN_WIDTH = 380;

function rememberFailedLoad(
  contextId: BrowserContextId | undefined,
  failed: boolean,
  address: string,
  page: string,
): void {
  if (contextId === undefined) return;
  if (failed) failedLoads.set(String(contextId), { address, page });
  else failedLoads.delete(String(contextId));
}

export function BrowserWorkspace(props: BrowserWorkspaceProps) {
  const [url, setUrl] = useState("");
  const [scope, setScope] = useState<BrowserThreadScope>();
  const [snapshot, setSnapshot] = useState<BrowserAutomationSnapshot>();
  const [pairedLease, setPairedLease] = useState<BrowserAutomationSnapshot["pairedLease"]>();
  // A take-over waits for the agent's running step before the page is held.
  const [takingOver, setTakingOver] = useState(false);
  const [agentRead, setAgentRead] = useState<{
    readonly client: BrowserAutomationClient;
    readonly threadId: string;
    readonly availability: BrowserAgentAvailability | undefined;
  }>();
  const agentAvailability =
    agentRead?.client === props.client && agentRead.threadId === props.tab.threadId
      ? agentRead.availability
      : undefined;

  const [status, setStatus] = useState<BrowserWorkspaceStatus>(
    props.tab.threadId === undefined ? "unavailable" : "ready",
  );
  const [message, setMessage] = useState<string>();
  // The thread this window was refused, by the last read of it. Nothing in the
  // pane can work then, so the refusal is all it shows.
  const [refusedThread, setRefusedThread] = useState<string>();
  // A capture the host declined to keep, and what a cookie import did, are
  // said once, apart from `message`, because every poll of the page rewrites
  // `message`.
  const [captureNotice, setCaptureNotice] = useState<string>();
  // A confirmation is not a warning: "Added to the message" wears the neutral or
  // success treatment, a refused capture the warning one.
  const [captureNoticeTone, setCaptureNoticeTone] = useState<"warning" | "neutral" | "success">(
    "warning",
  );
  // What happened to the picture while it is being drawn on. It is drawn in the
  // stage, above the bar, so it never moves the still.
  const [markupNotice, setMarkupNotice] = useState<MarkupNotice>();
  const [capturing, setCapturing] = useState(false);
  // The person's own kept capture while it is being drawn on; its marks live in
  // the stage and are dropped with it.
  const [markupPicture, setMarkupPicture] = useState<string>();
  // The drawing tool the person chose in the page's toolbar, and whether the
  // list of notes is open above it.
  const [markupTool, setMarkupTool] = useState<MarkupTool>("pen");
  const [notesOpen, setNotesOpen] = useState(false);
  // Each Draw on page press holds a number; leaving the page, changing context,
  // or unmounting moves it on, so a still that arrives late is not opened over a
  // page the person has already left.
  const markupRequest = useRef(0);
  const chrome = useRef<HTMLElement>(null);
  const sideBySideButton = useRef<HTMLButtonElement>(null);
  const moreAnchor = useRef<HTMLSpanElement>(null);
  // Whether Shift was held as a More item was chosen: Shift on Screenshot
  // records instead. Read here, where the menu's events pass through, so the
  // shared menu needs no Browser-only argument.
  const moreShift = useRef(false);
  // The more menu's trigger button, found when focus returns to it.
  const moreTrigger = useMemo(
    () => ({
      get current(): HTMLElement | null {
        return moreAnchor.current?.querySelector("button") ?? null;
      },
    }),
    [],
  );
  const [credentialRequest, setCredentialRequest] = useState(0);
  // The find row: open or not, a count that asks its field to take focus, and
  // where focus goes back to when it closes.
  const [findOpen, setFindOpen] = useState(false);
  const [findFocusRequest, setFindFocusRequest] = useState(0);
  const findField = useRef<HTMLInputElement>(null);
  const findReturnFocus = useRef<HTMLElement | null>(null);
  const findFocused = useRef(false);
  // Find pressed inside a page a paired device held: the row opens once the
  // page is this window's again.
  const findAwaitingReclaim = useRef<{ readonly contextId: string; readonly at: number }>(
    undefined,
  );
  // The page whose zoom has left 100%, so the return to 100% is announced.
  const [zoomLeftDefault, setZoomLeftDefault] = useState<string>();
  const [signOutRequest, setSignOutRequest] = useState(0);
  const [importingCookies, setImportingCookies] = useState(false);
  // The browser a repeated import was refused for without Full Disk Access,
  // while the dialog that explains it is open.
  const [importAccessFor, setImportAccessFor] = useState<RememberedCookieImport["browser"]>();
  // An import repeated from the profile menu, while it runs.
  const [importingAgain, setImportingAgain] = useState(false);
  const importAgainInFlight = useRef(false);
  const focusDrawButton = useRef(false);
  const [starting, setStarting] = useState(false);
  const [ownedContextId, setOwnedContextId] = useState<BrowserContextId | undefined>(
    props.tab.contextId,
  );
  // Which of the thread's pages a Browser tab opened from the tool row shows:
  // the thread's shared page, which the agent's Browser tool uses, or a page
  // of its own. Unknown until the tab opens a page or reads which it holds.
  const [ownPage, setOwnPage] = useState<boolean>();
  // Whether the thread already has its shared page, as the last read saw it.
  const [threadHasSharedPage, setThreadHasSharedPage] = useState(false);
  const [nativeSupported, setNativeSupported] = useState(false);
  const accounts = useBrowserAccountProfiles(props.client, nativeSupported);
  const cookieImportMemory = useCookieImportMemory();
  // Where the next page keeps its site data. A new page opens Private unless the
  // person chose otherwise for this Project, which the control remembers. The
  // Project is the thread's own, asked of the host: not every entry point to a
  // Browser tab knows it, and a preference keyed by anything else would carry one
  // Project's choice into another's.
  const [profileKey, setProfileKey] = useState<string | undefined>(
    props.projectId === undefined ? undefined : String(props.projectId),
  );
  // That Project, by its id: a Private page offers its profile to a cookie
  // import before any page of the thread has started.
  const [threadProjectId, setThreadProjectId] = useState(props.projectId);
  const [profileChoice, setProfileChoice] = useState<BrowserProfileChoice>(() =>
    props.projectId === undefined
      ? "private"
      : readRememberedProfileChoice(String(props.projectId)),
  );
  const [taskProfileReadState, setTaskProfileReadState] = useState<{
    readonly client: BrowserAutomationClient;
    readonly threadId: BrowserTaskProfileState["threadId"];
    readonly mode: BrowserTaskProfileState["mode"];
    readonly status: "pending" | "ready" | "error";
    readonly selection?: BrowserTaskProfileState;
  }>();
  const currentTaskProfileScope = useRef({
    client: props.client,
    threadId: props.tab.threadId,
    mode: props.tab.mode,
  });
  currentTaskProfileScope.current = {
    client: props.client,
    threadId: props.tab.threadId,
    mode: props.tab.mode,
  };
  const scopedTaskProfileRead =
    taskProfileReadState?.client === props.client &&
    taskProfileReadState.threadId === props.tab.threadId &&
    taskProfileReadState.mode === props.tab.mode
      ? taskProfileReadState
      : undefined;
  const taskProfile = scopedTaskProfileRead?.selection;
  const taskProfileRead = scopedTaskProfileRead?.status ?? "pending";
  const [taskProfileRetry, setTaskProfileRetry] = useState(0);
  // The profile a page a restart took was in, after the person chose to reopen
  // it: the start page opens its next page there. It is this thread's choice,
  // kept across a thread switch, and it never changes the task's saved default.
  const reopenKey =
    props.tab.threadId === undefined
      ? undefined
      : heldReopenKey(props.tab.mode, props.tab.threadId);
  const [, setHeldRevision] = useState(0);
  const held = reopenKey === undefined ? undefined : heldReopens.get(reopenKey);
  const reopenChoice = held?.choice;
  const holdReopen = (next: HeldReopen | undefined) => {
    if (reopenKey === undefined) return;
    if (next === undefined) heldReopens.delete(reopenKey);
    else heldReopens.set(reopenKey, next);
    setHeldRevision((revision) => revision + 1);
  };
  const [reopenNoticeRead, setReopenNotice] = useState<{ key: string; text: string }>();
  const reopenNotice = reopenNoticeRead?.key === reopenKey ? reopenNoticeRead?.text : undefined;
  const [reopenBusy, setReopenBusy] = useState(false);
  // The thread whose reserved open just failed: its offer line carries the
  // failure, so the one notice row still shows the offer that is left.
  const [reopenFailedKey, setReopenFailedKey] = useState<string>();
  // The thread's offer, read from the thread (never from the page this pane
  // shows) whenever this pane shows no live page: a saved tab whose page is
  // gone, a tab added fresh, or a pane with no page yet.
  const [offerReadState, setOfferRead] = useState<{
    key: string;
    offer: BrowserAutomationSnapshot["reopenOffer"];
  }>();
  const rememberOffer = (key: string, offer: BrowserAutomationSnapshot["reopenOffer"]) =>
    setOfferRead((previous) =>
      previous?.key === key && JSON.stringify(previous.offer) === JSON.stringify(offer)
        ? previous
        : { key, offer },
    );
  const reopenKeyNow = useRef(reopenKey);
  reopenKeyNow.current = reopenKey;
  const addressInput = useRef<HTMLInputElement>(null);
  const addressTaken = useRef(false);
  // Whichever box the page is, or will be, drawn in; a page opens at its size.
  const pageArea = useRef<HTMLElement | null>(null);
  const holdPageArea = useCallback((element: HTMLElement | null) => {
    if (element !== null) pageArea.current = element;
  }, []);
  const [focusAddress, setFocusAddress] = useState(0);
  useEffect(() => {
    if (focusAddress > 0) addressInput.current?.focus();
  }, [focusAddress]);
  const [pendingTaskProfile, setPendingTaskProfile] = useState<BrowserProfileChoice>();
  const [selectingTaskProfile, setSelectingTaskProfile] = useState(false);
  const taskProfileSupported =
    props.tab.threadId !== undefined &&
    props.client.readTaskProfile !== undefined &&
    props.client.selectTaskProfile !== undefined;
  const taskProfileApplies =
    taskProfileSupported &&
    taskProfileRead === "ready" &&
    !props.startFresh &&
    (snapshot?.context === undefined || snapshot.context.contextId === taskProfile?.contextId);
  useEffect(() => {
    const read = props.client.readTaskProfile;
    const threadId = props.tab.threadId;
    const mode = props.tab.mode;
    if (!taskProfileSupported || read === undefined || threadId === undefined) return;
    const controller = new AbortController();
    const scope = { client: props.client, threadId, mode };
    setTaskProfileReadState({ ...scope, status: "pending" });
    void read
      .call(props.client, { threadId, mode }, controller.signal)
      .then((selection) => {
        if (selection.threadId !== threadId || selection.mode !== mode)
          throw new Error("Thread Browser profile scope changed.");
        if (!controller.signal.aborted) {
          setTaskProfileReadState({ ...scope, status: "ready", selection });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setTaskProfileReadState({ ...scope, status: "error" });
      });
    return () => controller.abort();
  }, [
    props.client,
    props.tab.threadId,
    props.tab.mode,
    snapshot?.context?.contextId,
    taskProfileSupported,
    taskProfileRetry,
  ]);
  useEffect(() => {
    setPendingTaskProfile(undefined);
    setSelectingTaskProfile(false);
  }, [props.client, props.tab.threadId, props.tab.mode]);
  const chosenByPerson = useRef(false);
  // The context a profile switch created for a tab that was bound to another one.
  const [replacementContextId, setReplacementContextId] = useState<BrowserContextId>();
  // Set while this tab's page is replaced by a new one in the same tab: a
  // profile switch, or an address a headless local server page cannot hold.
  const switchingProfile = useRef(false);
  const threadIdForProfile = props.tab.threadId;
  const modeForProfile = props.tab.mode;
  const resolveForProfile = props.client.resolve;
  useEffect(() => {
    if (profileKey !== undefined || threadIdForProfile === undefined) return;
    let current = true;
    Promise.resolve()
      .then(() =>
        resolveForProfile.call(props.client, {
          threadId: threadIdForProfile,
          mode: modeForProfile,
        }),
      )
      .then((resolved) => {
        if (!current) return;
        const key = String(resolved?.authority.projectId ?? "");
        if (key === "") return;
        setThreadProjectId(resolved?.authority.projectId);
        setProfileKey(key);
        if (!chosenByPerson.current) setProfileChoice(readRememberedProfileChoice(key));
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [modeForProfile, profileKey, props.client, resolveForProfile, threadIdForProfile]);
  const [remoteFocused, setRemoteFocused] = useState(false);
  const remoteHintId = useId();
  const startNoteId = useId();
  // Pointing at the page is a separate gesture from using it: while it is on, a
  // click marks a spot to write about instead of clicking through to the page.
  const feedback = useProductFeedback({
    threadId: props.tab.threadId === undefined ? undefined : String(props.tab.threadId),
    mode: props.tab.mode,
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
  });
  const startInFlight = useRef(false);
  const localFailure = useRef(false);
  const localFailureRevision = useRef<string | undefined>(undefined);
  const currentSnapshotRevision = useRef<string | undefined>(undefined);
  const lastPolledRevision = useRef<string | undefined>(undefined);
  const unchangedPolls = useRef(0);
  const currentObservationRevision =
    useRef<BrowserActionRequest["expectedObservationRevision"]>(undefined);
  const remoteActionTail = useRef<Promise<void>>(Promise.resolve());
  const actionScopeGeneration = useRef(0);
  // The page this pane last reported as its own. The dock hands it back as the
  // tab's page while the open that made it is still navigating; that is the
  // same page, not a change of scope, so the navigation's answer is kept.
  const reportedContextId = useRef<string | undefined>(undefined);
  const scopeContext = useRef(props.tab.contextId);
  if (
    props.tab.contextId !== scopeContext.current &&
    (props.tab.contextId === undefined || String(props.tab.contextId) !== reportedContextId.current)
  )
    scopeContext.current = props.tab.contextId;
  const scopeContextId = scopeContext.current;
  useEffect(() => {
    actionScopeGeneration.current += 1;
    startInFlight.current = false;
    setStarting(false);
    remoteActionTail.current = Promise.resolve();
    return () => {
      actionScopeGeneration.current += 1;
    };
  }, [props.client, props.tab.threadId, props.tab.mode, scopeContextId]);
  const sameActionScope = (generation: number): boolean =>
    actionScopeGeneration.current === generation;
  const activeContext = snapshot?.context?.state === "active";
  // The offer the host shows is this thread's: a read that arrived for another
  // thread is not shown here.
  const offerIsThreads = offerReadState?.key === reopenKey;
  const reopenOffer = offerIsThreads ? offerReadState?.offer : undefined;
  const offerRead = offerIsThreads && reopenOffer === undefined;
  useEffect(() => {
    // A page is open, or the host no longer offers the page this window held
    // (it ended another way): the held choice has nothing left to reopen.
    if (reopenKey === undefined || heldReopens.get(reopenKey) === undefined) return;
    if (activeContext || (offerRead && !starting)) {
      heldReopens.delete(reopenKey);
      setHeldRevision((revision) => revision + 1);
    }
  }, [activeContext, offerRead, reopenKey, starting]);
  // A tab that comes back bound to a page (the dock remembers it) did not open
  // that page in this mount, so it asks once which of the thread's pages it is.
  const shownContextId = snapshot?.context?.contextId;
  useEffect(() => {
    const threadId = props.tab.threadId;
    if (
      props.startFresh !== true ||
      threadId === undefined ||
      shownContextId === undefined ||
      ownPage !== undefined
    ) {
      return;
    }
    let current = true;
    void props.client
      .inspectThread({ threadId, freshPicture: false })
      .then((thread) => {
        if (!current) return;
        setOwnPage(
          !(
            sharedPageIsLive(thread) && String(thread.context?.contextId) === String(shownContextId)
          ),
        );
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [ownPage, props.client, props.startFresh, props.tab.threadId, shownContextId]);
  const nativeContext = nativeSupported && snapshot?.context?.presentation !== "headless";
  // A headless page is shown live while the pane is visible; the polled still
  // stands in whenever the watch is refused, withheld or dropped.
  const liveFrame = useHeadlessPageWatch(
    props.client.pairedControl,
    props.tab.threadId,
    snapshot?.context?.contextId === undefined ? undefined : String(snapshot.context.contextId),
    activeContext &&
      snapshot?.context?.presentation === "headless" &&
      pairedLease === undefined &&
      markupPicture === undefined,
  );
  const shownPicture = liveFrame ?? snapshot?.observation?.screenshotDataUrl;
  const nativeSurface = useNativeBrowserSurface({
    ...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge }),
    ...(snapshot?.context?.contextId === undefined
      ? {}
      : { contextId: String(snapshot.context.contextId) }),
    ...(props.tab.threadId === undefined ? {} : { threadId: String(props.tab.threadId) }),
    enabled: nativeContext && activeContext,
    overlaySelector: RENDERER_OVERLAY_SELECTOR,
  });
  const nativeState = nativeSurface.state;
  // While a paired device holds the page remotely, handing it back from another
  // window is refused until local input or this action reclaims it, so Reclaim
  // locally is the action the person needs on desktop; Hand back moves into the
  // more menu.
  const remoteHolds =
    activeContext &&
    snapshot?.remoteHolder !== undefined &&
    pairedLease === undefined &&
    props.client.takeOver !== undefined;
  // Find on page works on this window's own native page alone: never a
  // headless picture, the embedded presentation, or a page a paired device
  // holds, and only where the desktop bridge offers it.
  const findBridge =
    props.hostBridge?.findInBrowserSurface !== undefined &&
    props.hostBridge.subscribeBrowserSurfaceFind !== undefined
      ? {
          find: props.hostBridge.findInBrowserSurface,
          subscribe: props.hostBridge.subscribeBrowserSurfaceFind,
        }
      : undefined;
  const findPage =
    findBridge !== undefined &&
    activeContext &&
    nativeContext &&
    nativeSurface.embedded === undefined &&
    pairedLease === undefined &&
    snapshot?.context !== undefined &&
    props.tab.threadId !== undefined
      ? {
          ...findBridge,
          contextId: String(snapshot.context.contextId),
          threadId: String(props.tab.threadId),
        }
      : undefined;
  const findTarget = remoteHolds ? undefined : findPage;
  const findShown = findOpen && findTarget !== undefined;
  // Zoom follows find's rule; the page's level comes back in its state.
  const zoomPage = findTarget === undefined ? undefined : props.hostBridge?.zoomBrowserSurface;
  const zoomPercent = Math.round((nativeState?.zoomFactor ?? 1) * 100);
  const zoomPageKey =
    zoomPage === undefined
      ? undefined
      : `${findTarget?.contextId}\u0000${nativeState?.activeTabId}`;
  useEffect(() => {
    if (zoomPageKey !== undefined && zoomPercent !== 100) setZoomLeftDefault(zoomPageKey);
  }, [zoomPageKey, zoomPercent]);
  // A page that never left 100% says nothing about zoom; once it has, the
  // return to 100% is a change of text the live region announces.
  const zoomAnnounced =
    zoomPageKey !== undefined && (zoomPercent !== 100 || zoomLeftDefault === zoomPageKey);
  // The find row closes with the page it searched, rather than reopening
  // over a later page. Focus in the row goes to More, not to the window.
  const findAvailable = findTarget !== undefined;
  const findPageContextId = findPage?.contextId;
  useEffect(() => {
    if (findAvailable) {
      const awaiting = findAwaitingReclaim.current;
      findAwaitingReclaim.current = undefined;
      // The pane learns of the reclaim from its poll, at most one slow
      // interval late; a press older than that is not opened under the person.
      if (
        awaiting !== undefined &&
        awaiting.contextId === findPageContextId &&
        Date.now() - awaiting.at <= BROWSER_MAX_REFRESH_INTERVAL_MS + 1_000
      ) {
        findReturnFocus.current = null;
        setFindOpen(true);
        setFindFocusRequest((count) => count + 1);
      }
      return;
    }
    if (!remoteHolds || findAwaitingReclaim.current?.contextId !== findPageContextId)
      findAwaitingReclaim.current = undefined;
    setFindOpen(false);
    findReturnFocus.current = null;
    if (findFocused.current) {
      findFocused.current = false;
      moreTrigger.current?.focus();
    }
  }, [findAvailable, findPageContextId, remoteHolds]);
  // The more menu hands focus back to its trigger a frame or two after it
  // closes, so the field takes focus after that hand-back, not before it.
  useEffect(() => {
    if (findFocusRequest === 0) return;
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => {
        findField.current?.focus();
        findField.current?.select();
      });
    });
    return () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
    };
  }, [findFocusRequest]);
  const findSubscribe = findPage?.subscribe;
  const findHeld = useRef(remoteHolds);
  findHeld.current = remoteHolds;
  // The host asks for the row when Find is pressed inside the page itself.
  // While a paired device holds the page the key reclaims it, so the request
  // waits for that rather than being lost.
  useEffect(() => {
    if (findSubscribe === undefined || findPageContextId === undefined) return;
    return findSubscribe((event) => {
      if (event.kind !== "open" || event.contextId !== findPageContextId) return;
      if (findHeld.current) {
        findAwaitingReclaim.current = { contextId: findPageContextId, at: Date.now() };
        return;
      }
      // Opened from the page: Close returns focus to More, not to a field an
      // earlier search was opened from.
      findReturnFocus.current = null;
      setFindOpen(true);
      setFindFocusRequest((count) => count + 1);
    });
  }, [findPageContextId, findSubscribe]);
  // A page that is gone leaves nothing to draw on.
  useEffect(() => {
    if (!activeContext) leaveMarkup();
  }, [activeContext]);
  const markupContextId = snapshot?.context?.contextId;
  useEffect(() => {
    markupRequest.current += 1;
  }, [markupContextId]);
  useEffect(
    () => () => {
      markupRequest.current += 1;
    },
    [],
  );
  // Close and a picture left waiting for its composer hand focus back to the
  // button that opened drawing, instead of letting it fall to the page body.
  useEffect(() => {
    if (markupPicture !== undefined || !focusDrawButton.current) return;
    focusDrawButton.current = false;
    moreTrigger.current?.focus();
  }, [markupPicture]);
  const feedbackSelectionUnavailable =
    markupPicture !== undefined
      ? "Finish or discard the drawing before choosing an element."
      : !activeContext
        ? "Open a Browser page before choosing an element."
        : snapshot?.waitingForPerson === "sign-in"
          ? "Finish sign-in and Continue before choosing an element."
          : nativeSurface.embedded !== undefined
            ? "Element selection is not available in this embedded Browser presentation yet."
            : nativeContext &&
                (props.hostBridge?.selectBrowserSurfacePoint === undefined ||
                  props.hostBridge.subscribeBrowserSurfaceState === undefined)
              ? "This app build cannot select a native Browser element."
              : !nativeContext && snapshot?.observation?.screenshotDataUrl === undefined
                ? "Refresh the page preview before choosing an element."
                : undefined;
  const feedbackPointing = useBrowserFeedbackPointing({
    contextId:
      snapshot?.context?.contextId === undefined ? undefined : String(snapshot.context.contextId),
    threadId: props.tab.threadId === undefined ? undefined : String(props.tab.threadId),
    native: nativeContext,
    feedback,
    ...(props.hostBridge === undefined ? {} : { bridge: props.hostBridge }),
    ...(feedbackSelectionUnavailable === undefined
      ? {}
      : { unavailableReason: feedbackSelectionUnavailable }),
  });
  // Pick element shares the pointing gesture and its host checks; the picked
  // element goes to this thread's composer instead of becoming a note.
  const pickElement = feedback.pick;
  const addPickedElement = useRef(addElementToMessage);
  addPickedElement.current = addElementToMessage;
  const elementPicker = useMemo<
    Pick<ProductFeedback, "prepare" | "cancelPrepare" | "pauseRefresh">
  >(
    () => ({
      prepare: async (point) => {
        const picked = await pickElement(point);
        if (picked.status === "refused") {
          setCaptureNoticeTone("warning");
          setCaptureNotice(picked.message);
          return false;
        }
        return addPickedElement.current(picked.snapshot);
      },
      cancelPrepare: feedback.cancelPrepare,
      pauseRefresh: feedback.pauseRefresh,
    }),
    [pickElement, feedback.cancelPrepare, feedback.pauseRefresh],
  );
  const elementPicking = useBrowserFeedbackPointing({
    contextId:
      snapshot?.context?.contextId === undefined ? undefined : String(snapshot.context.contextId),
    threadId: props.tab.threadId === undefined ? undefined : String(props.tab.threadId),
    native: nativeContext,
    feedback: elementPicker,
    forPick: true,
    ...(props.hostBridge === undefined ? {} : { bridge: props.hostBridge }),
    ...(feedbackSelectionUnavailable === undefined
      ? {}
      : { unavailableReason: feedbackSelectionUnavailable }),
  });
  const pickingCancel = elementPicking.cancel;
  // Escape ends picking wherever focus is in this window; on a native page the
  // host ends it from the page's own key.
  useEffect(() => {
    if (!elementPicking.pointing) return;
    const onKey = (event: KeyboardEvent) => {
      // Behind Settings or another page the key belongs to what covers it.
      if (event.key !== "Escape" || chrome.current?.closest("[hidden]") != null) return;
      event.preventDefault();
      event.stopPropagation();
      pickingCancel();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [elementPicking.pointing, pickingCancel]);
  const pointingAny = feedbackPointing.pointing || elementPicking.pointing;
  const checkoutThreadId = useMemo(
    () =>
      props.tab.mode === THREAD_ROUTE.checkout && props.tab.threadId !== undefined
        ? decodeThreadId(String(props.tab.threadId))
        : undefined,
    [props.tab.mode, props.tab.threadId],
  );
  // Watched only while no page is open: once one is, the address bar is the
  // person's, and the Environment tab is where servers are watched live.
  const localServers = useLocalServersController({
    enabled: checkoutThreadId !== undefined && !activeContext,
    poll: !activeContext,
    ...(checkoutThreadId === undefined ? {} : { threadId: checkoutThreadId }),
    ...(props.projectId === undefined ? {} : { projectId: props.projectId }),
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
  });
  const serverSuggestions = useMemo(
    () =>
      checkoutThreadId !== undefined &&
      localServers.snapshot !== undefined &&
      String(localServers.snapshot.threadId) === String(checkoutThreadId)
        ? openableServers(localServers.snapshot)
        : [],
    [checkoutThreadId, localServers.snapshot],
  );
  const [recentPages, setRecentPages] = useState(() => readRecentBrowserPages());
  // A running server is already offered under Local; its address is not
  // offered twice.
  const recentSuggestions = useMemo(
    () =>
      recentPages.filter((page) => !serverSuggestions.some((server) => server.url === page.url)),
    [recentPages, serverSuggestions],
  );
  // Before a page opens the address stays empty and the running servers are
  // offered below it: the first server written into the field read as a page
  // already loaded.

  const committedAddress = activeContext
    ? writtenAddress((nativeContext ? nativeState?.url : undefined) ?? snapshot?.observation?.url)
    : undefined;
  // The dock names this tab for the page shown here. A page the person drives
  // natively is known only to the pane, not to the server's last read; title
  // and address come from the same source so a label never pairs one page's
  // title with another's address.
  const livePage = livePageOf({
    activeContext,
    native: nativeContext ? nativeState : undefined,
    observation: snapshot?.observation,
  });
  const liveTitle = livePage?.title;
  const liveAddress = livePage?.url;
  // Every page the Browser commits counts as recent, however it was reached:
  // the address bar, a server row, a conversation link that opened its own
  // context, or a navigation within the open page.
  useEffect(() => {
    if (committedAddress === undefined || !/^https?:/i.test(committedAddress)) return;
    const titleForAddress = committedAddress === liveAddress ? liveTitle : undefined;
    setRecentPages(
      recordRecentBrowserPage(committedAddress, undefined, undefined, titleForAddress),
    );
  }, [committedAddress, liveAddress, liveTitle]);
  const reportThreadId = props.tab.threadId === undefined ? undefined : String(props.tab.threadId);
  useEffect(() => {
    if (props.dockTabId === undefined || reportThreadId === undefined) return;
    publishBrowserTabPage(reportThreadId, props.dockTabId, { title: liveTitle, url: liveAddress });
  }, [liveAddress, liveTitle, props.dockTabId, reportThreadId]);
  const shownFavicon = snapshot?.observation?.faviconDataUrl;
  const faviconContextProfile = storedProfileOf(snapshot?.context?.policy.profile);
  // A private context's partition is its own: two private contexts must never
  // lend one another's icons, and a context without an identity neither
  // writes nor reads the cache.
  const faviconProfile =
    faviconContextProfile !== undefined
      ? browserProfileKey(faviconContextProfile)
      : snapshot?.context?.contextId === undefined
        ? undefined
        : `private:${String(snapshot.context.contextId)}`;
  useEffect(() => {
    if (
      faviconProfile !== undefined &&
      committedAddress !== undefined &&
      shownFavicon !== undefined
    )
      rememberPageFavicon(faviconProfile, committedAddress, shownFavicon);
  }, [committedAddress, faviconProfile, shownFavicon]);
  const secureAddress = committedAddress?.toLocaleLowerCase().startsWith("https:") === true;
  const addressSecurityLabel =
    committedAddress === undefined ? "Address" : secureAddress ? "Secure HTTPS" : "Not secure HTTP";
  // The person holds the page: every agent Browser call on it is refused until
  // they hand it back. The server decides; this only shows it.
  const personHasPage = activeContext && snapshot?.waitingForPerson === "take-over";
  // The person's own recording runs until they stop it; its length shows in
  // words beside the shape of the Stop control, never in colour alone.
  // A recording the Browser took with it when it exited is said to be lost,
  // though the page is no longer live; nothing of it can be saved.
  const recordingLost =
    snapshot?.recording?.by === "person" && snapshot.recording.ended?.reason === "browser-exited";
  const personRecording = (activeContext || recordingLost) && snapshot?.recording?.by === "person";
  // A recording the Browser stopped on its own (its size bound, a resize,
  // another tab) no longer grows: its length stops and the words say why,
  // until Save recording keeps it.
  const recordingEnded = personRecording ? snapshot?.recording?.ended : undefined;
  const recordingElapsed = useRecordingElapsed(
    personRecording ? snapshot?.recording?.startedAt : undefined,
    recordingEnded?.at,
  );
  const recordingEndedWhy =
    recordingEnded === undefined ? undefined : recordingEndedWords(recordingEnded.reason);
  const stopRecordingLabel = recordingEnded === undefined ? "Stop recording" : "Save recording";
  const driverLabel = takingOver
    ? "Taking over after the agent's current step"
    : personHasPage
      ? snapshot?.remoteHolder === undefined
        ? "You have the page"
        : `Held from ${snapshot.remoteHolder.deviceName}`
      : snapshot?.waitingForPerson === "sign-in" && snapshot.remoteHolder !== undefined
        ? `Held from ${snapshot.remoteHolder.deviceName}`
        : !nativeContext
          ? "Preview"
          : nativeSurface.failed
            ? "Live page unavailable"
            : nativeState?.control === "agent"
              ? "Agent active"
              : nativeState?.control === "user"
                ? "You control"
                : "Shared live page";
  // While the agent drives a signed-in page the indicator names the profile, so
  // it is plain whose account the agent is acting as.
  const drivenProfile = storedProfileOf(snapshot?.context?.policy.profile);
  const drivenLabel =
    drivenProfile !== undefined && nativeState?.control === "agent"
      ? `${driverLabel} · ${browserProfileLabel(profileChoiceOf(drivenProfile), accounts)}`
      : driverLabel;
  const controlLabel =
    recordingElapsed === undefined
      ? drivenLabel
      : recordingEndedWhy === undefined
        ? `Recording ${recordingElapsed} · ${drivenLabel}`
        : `Recording ended at ${recordingElapsed}: ${recordingEndedWhy} · ${drivenLabel}`;
  // The polite live region hears that a recording runs, not its length: the
  // length changes every second and would be read out again each time.
  const announcedControlLabel = !personRecording
    ? drivenLabel
    : recordingEndedWhy === undefined
      ? `Recording · ${drivenLabel}`
      : `Recording ended: ${recordingEndedWhy} · ${drivenLabel}`;

  useEffect(() => {
    let active = true;
    void Promise.resolve(props.hostBridge?.getHostCapabilities?.()).then((capabilities) => {
      if (active) setNativeSupported(capabilities?.liveBrowserSupported === true);
    });
    return () => {
      active = false;
    };
  }, [props.hostBridge]);

  useEffect(() => {
    const shown = writtenAddress(nativeState?.url);
    if (shown) setUrl(shown);
  }, [nativeState?.url]);

  useEffect(() => {
    const shown = writtenAddress(snapshot?.observation?.url);
    if (nativeState?.url === undefined && shown) setUrl(shown);
  }, [nativeState?.url, snapshot?.observation?.url]);

  useEffect(() => {
    setPairedLease(undefined);
  }, [props.tab.threadId]);

  useEffect(() => {
    const readThreadId = props.tab.threadId;
    if (readThreadId === undefined) return;
    const offerKey = heldReopenKey(props.tab.mode, readThreadId);
    const contextId = replacementContextId ?? props.tab.contextId ?? ownedContextId;
    const fresh = props.startFresh === true && contextId === undefined;
    const controller = new AbortController();
    let active = true;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    setStatus(fresh ? "ready" : "waiting");
    const refresh = async () => {
      let nextDelay = BROWSER_REFRESH_INTERVAL_MS;
      try {
        // A tab opened for one host-owned context shows that context and no
        // other: asking for the thread's current context instead
        // would move this tab onto whatever was opened last.
        const next =
          contextId === undefined
            ? await props.client.inspectThread(
                { threadId: readThreadId, ...(fresh ? { freshPicture: false } : {}) },
                controller.signal,
              )
            : await props.client.inspect({ contextId, threadId: readThreadId }, controller.signal);
        if (!active || controller.signal.aborted) return;
        setRefusedThread(undefined);
        const availability = next.agentAvailability;
        setAgentRead((previous) =>
          previous?.client === props.client &&
          previous.threadId === String(props.tab.threadId) &&
          JSON.stringify(previous.availability) === JSON.stringify(availability)
            ? previous
            : {
                client: props.client,
                threadId: String(props.tab.threadId),
                availability,
              },
        );
        const revision = fresh ? JSON.stringify(availability) : snapshotRevision(next);
        const changed = revision !== lastPolledRevision.current;
        lastPolledRevision.current = revision;
        unchangedPolls.current = changed ? 0 : unchangedPolls.current + 1;
        nextDelay = browserRefreshDelay(unchangedPolls.current);
        // A fresh tab reads only the thread's admission fact. Its current page
        // belongs to another tab until this one creates its own context.
        if (fresh) {
          rememberOffer(offerKey, next.reopenOffer);
          setThreadHasSharedPage(sharedPageIsLive(next));
          setStatus("ready");
          return;
        }
        // The thread read carries the offer (the host sends none while a page
        // is open); a read of this pane's own page carries none to keep.
        rememberOffer(offerKey, contextId === undefined ? next.reopenOffer : undefined);
        if (changed) {
          currentSnapshotRevision.current = revision;
          currentObservationRevision.current = next.observation?.revision;
          setSnapshot(next);
          setScope(
            next.context === undefined
              ? undefined
              : { threadId: next.threadId, authority: next.context.authority },
          );
        }
        const recovered =
          localFailure.current &&
          next.failure === undefined &&
          revision !== localFailureRevision.current;
        if (!localFailure.current || recovered) {
          if (recovered) {
            localFailure.current = false;
            localFailureRevision.current = undefined;
          }
          if (failedLoadOf(next) === undefined) {
            rememberFailedLoad(next.context?.contextId, false, "", "");
          }
          setStatus(next.status);
          setMessage(
            snapshotFailureNotice(
              next.failure,
              next.observation === undefined || failedLoadOf(next) !== undefined,
            ),
          );
        }
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        setAgentRead(undefined);
        // A refusal is a state, not a reason to ask harder. Without this the
        // loop re-asks a refused context at the base interval and the renderer
        // logs an HTTP error for every attempt; a snapshot that changes still
        // resets the counter and returns to the base interval.
        unchangedPolls.current += 1;
        nextDelay = browserRefreshDelay(unchangedPolls.current);
        // A page this tab held that the host no longer has (Octant restarted,
        // or it was closed elsewhere) is not an error to read: the tab simply
        // has no page, so it shows its start page. The host's wording,
        // "Browser context is stale or no longer owned", meant nothing to the
        // person who had done nothing.
        if (error instanceof BrowserAutomationClientFailure && error.category === "stale") {
          setSnapshot(undefined);
          setStatus("ready");
          setMessage(undefined);
          // With no page, the thread may still offer the one a restart took.
          // Only its offer is kept: another tab's live page is not adopted.
          const thread = await props.client
            .inspectThread({ threadId: readThreadId, freshPicture: false }, controller.signal)
            .catch(() => undefined);
          if (active && !controller.signal.aborted && thread !== undefined)
            rememberOffer(offerKey, thread.reopenOffer);
          return;
        }
        if (refusesThread(error, contextId !== undefined)) {
          setSnapshot(undefined);
          setStatus("unavailable");
          setMessage(undefined);
          setRefusedThread(String(readThreadId));
          return;
        }
        applyFailure(error, setStatus, setMessage);
      } finally {
        if (active && !controller.signal.aborted) {
          refreshTimer = setTimeout(() => void refresh(), nextDelay);
        }
      }
    };
    void refresh();
    return () => {
      active = false;
      controller.abort();
      if (refreshTimer !== undefined) clearTimeout(refreshTimer);
    };
  }, [
    ownedContextId,
    props.client,
    props.startFresh,
    props.tab.contextId,
    props.tab.threadId,
    replacementContextId,
  ]);

  if (props.tab.threadId === undefined) {
    return (
      <section
        aria-label="Browser automation"
        className="browser-workspace browser-workspace--state"
      >
        <ToolUnavailable
          reason="Open it from a thread with folder access. A page is isolated to the thread that owns it."
          title="Browser needs a thread"
          tool="browser"
        />
      </section>
    );
  }
  const activeThreadId = props.tab.threadId;
  async function start(
    address: string = url,
    prepared?: LocalServerOpenTarget,
    choice: BrowserProfileChoice = reopenChoice ??
      (taskProfileApplies ? (taskProfile?.profile ?? "private") : profileChoice),
    explicitPrivate = false,
  ): Promise<void> {
    if (startInFlight.current) return;
    if (
      taskProfileSupported &&
      !props.startFresh &&
      taskProfileRead !== "ready" &&
      !(taskProfileRead === "error" && explicitPrivate && choice === "private")
    ) {
      setMessage(
        taskProfileRead === "error"
          ? "The thread’s default could not be loaded. Retry, or explicitly open a Private page below."
          : "The thread’s Browser profile is loading. Try again shortly.",
      );
      return;
    }
    const generation = actionScopeGeneration.current;
    startInFlight.current = true;
    // The dock waits for this before it opens a tab for the page the host
    // announces while it opens.
    let reportOpened: (contextId: string | undefined) => void = () => undefined;
    noteBrowserPageStart(
      String(activeThreadId),
      new Promise((resolve) => {
        reportOpened = resolve;
      }),
    );
    // The page a restart took, reserved for this window: the open below names
    // it, and the host ends the old record only when this open succeeds.
    const reserved = held;
    let reservedAttempted = false;
    let reservedOpened = false;
    // The page the open made, so a navigation that throws is remembered as a
    // failed load of that page.
    let openedContextId: BrowserContextId | undefined;
    let openedPage = failedPageOf(undefined);
    localFailure.current = false;
    setStarting(true);
    setStatus("waiting");
    setMessage(undefined);
    try {
      const targetUrl = validTargetUrl(address);
      if (targetUrl === undefined) return;
      const origin = prepared?.allowedOrigin ?? new URL(targetUrl).origin;
      setUrl(targetUrl);
      const resolved = await props.client.resolve({
        threadId: activeThreadId,
        mode: props.tab.mode,
      });
      if (!sameActionScope(generation)) return;
      const action = makeAction(resolved);
      const profile = storedProfileFor(choice, resolved.authority.projectId);
      if (choice === "project" && profile === undefined) {
        localFailure.current = true;
        setStatus("failed");
        setMessage("This thread has no Project profile.");
        return;
      }
      reservedAttempted = true;
      const viewport = nativeSupported
        ? undefined
        : openingViewport(pageArea.current, toolRowHeight(pageArea.current, feedback.available));
      const next = await props.client.create({
        threadId: activeThreadId,
        action,
        ...(reserved === undefined ? {} : { reopenPageId: reserved.pageId }),
        ...(viewport === undefined ? {} : { viewport }),
        policy: {
          profileMode: "isolated",
          ...(profile === undefined ? {} : { profile }),
          // A Private page admits every site, for the person and the agent
          // alike; a signed-in profile asks per site, and a local server's
          // own certificate is accepted for its one origin only. The headless
          // Browser cannot keep a typed address's redirect off this computer's
          // network, so there the person's page holds the site they typed.
          allowedOrigins: [
            profile === undefined && prepared?.acceptsLocalCertificate !== true && nativeSupported
              ? ANY_BROWSER_ORIGIN
              : origin,
          ],
          credentialFieldProtection: true,
          maxConcurrentTabs: MAX_BROWSER_TABS_PER_CONTEXT,
          sessionTimeoutMs: 300_000,
          ...(prepared?.acceptsLocalCertificate === true ? { acceptsLocalCertificate: true } : {}),
        },
        // Every Browser tab opened from the tool row starts fresh, the first
        // one too. The first becomes the thread's shared page, which the
        // agent's tool uses; a tab opened while that page is live gets a page
        // of its own. The host decides which as it opens the page: an ordinary
        // Open answers with the shared page, so a second tab that asked the
        // ordinary way showed the first tab's page and was refused its site,
        // and a tab that looked first and then asked could lose a race.
        // A tab bound to one context is replaced by a context of its own, never by
        // whatever shared context the thread already holds.
        ...(props.startFresh === true
          ? { ownPageWhenShared: true }
          : switchingProfile.current
            ? { dedicated: true }
            : {}),
      });
      reservedOpened = next.failure === undefined && next.context?.state === "active";
      openedContextId = next.context?.contextId;
      openedPage = failedPageOf(next);
      if (!sameActionScope(generation)) return;
      // The host chose; the tab asks which page it now holds.
      if (props.startFresh === true) setOwnPage(undefined);
      setScope(resolved);
      update(next);
      // The tab names its page before the page loads. The host announces a
      // page a tab opens as it announces an agent's session, and the dock
      // opens the thread's shared Browser tab for any page no tab holds; told
      // only after the load, the dock had already opened a second tab on this
      // page, and both tabs then followed it.
      if (next.context !== undefined) {
        if (props.startFresh === true) setOwnedContextId(next.context.contextId);
        // The tab now shows the replacement; polling the stopped context would
        // swap the old page back in.
        if (switchingProfile.current) setReplacementContextId(next.context.contextId);
        if (props.startFresh === true || switchingProfile.current) {
          reportedContextId.current = String(next.context.contextId);
          props.onContextCreated?.(next.context.contextId);
        }
        reportOpened(String(next.context.contextId));
      }
      // An ordinary Open answers with the thread's shared page when one is
      // live, whatever profile was asked for: the agent may have opened it
      // since this pane last looked. The typed address would join that page,
      // with its sign-in, so it is not sent to a page in another profile.
      if (
        next.context?.state === "active" &&
        browserProfileKey(next.context.policy.profile) !==
          browserProfileKey(browserProfileFromChoice(choice, resolved.authority.projectId))
      ) {
        localFailure.current = true;
        localFailureRevision.current = snapshotRevision(next);
        setMessage(
          `This thread's page is open in the ${browserProfileLabel(browserProfileChoiceOf(next.context.policy.profile), accounts)} profile, so the address was not opened there.`,
        );
        return;
      }
      if (next.context !== undefined) {
        if (next.context.state === "active") {
          const navigated = await props.client.act({
            actionId: next.context.actionId,
            contextId: next.context.contextId,
            correlationId: next.context.correlationId,
            authority: resolved.authority,
            kind: "navigate",
            target: targetUrl,
          });
          if (!sameActionScope(generation)) return;
          update(navigated, true, targetUrl);
        }
      }
    } catch (error) {
      if (!sameActionScope(generation)) return;
      localFailure.current = true;
      localFailureRevision.current = currentSnapshotRevision.current ?? snapshotRevision(snapshot);
      rememberFailedLoad(openedContextId, true, address, openedPage);
      applyFailure(error, setStatus, setMessage, true);
    } finally {
      reportOpened(undefined);
      if (sameActionScope(generation)) {
        startInFlight.current = false;
        setStarting(false);
      }
      if (reserved !== undefined && reservedAttempted) {
        // An open that failed or was declined gives the reservation back, so
        // the offer stays for another try; one that opened is the reopen.
        if (sameActionScope(generation)) {
          holdReopen(undefined);
          setReopenFailedKey(reservedOpened ? undefined : reopenKey);
        }
        if (!reservedOpened)
          void props.client
            .releasePageOffer?.({
              threadId: activeThreadId,
              mode: props.tab.mode,
              pageId: reserved.pageId,
            })
            .catch(() => undefined);
      }
    }
  }

  async function act(
    kind: BrowserActionKind,
    input: Partial<
      Pick<
        BrowserActionRequest,
        "target" | "value" | "point" | "deltaX" | "deltaY" | "expectedObservationRevision"
      >
    > = {},
  ): Promise<void> {
    if (snapshot?.context === undefined || scope === undefined) return;
    const generation = actionScopeGeneration.current;
    // The page is about to change under the picture: the marks go with it.
    leaveMarkup();
    localFailure.current = false;
    setStatus("waiting");
    setMessage(undefined);
    setCaptureNotice(undefined);
    let target: string | undefined;
    try {
      target = kind === "navigate" ? (input.target ?? normalizeBrowserUrl(url)) : undefined;
      const next = await props.client.act({
        actionId: snapshot.context.actionId,
        contextId: snapshot.context.contextId,
        correlationId: snapshot.context.correlationId,
        authority: scope.authority,
        kind,
        ...input,
        ...(target === undefined ? {} : { target }),
      });
      if (!sameActionScope(generation)) return;
      update(next, kind === "navigate", target);
    } catch (error) {
      if (!sameActionScope(generation)) return;
      localFailure.current = true;
      localFailureRevision.current = currentSnapshotRevision.current ?? snapshotRevision(snapshot);
      rememberFailedLoad(
        snapshot.context.contextId,
        kind === "navigate",
        target ?? url,
        failedPageOf(snapshot),
      );
      applyFailure(error, setStatus, setMessage, kind === "navigate");
    }
  }

  /**
   * The person's Screenshot control: the one pane gesture that keeps a picture
   * with the thread. Refreshing the preview is an ordinary action and keeps none.
   * Answers the kept capture's id, or undefined when none was kept.
   */
  async function keepScreenshot(
    purpose: "screenshot" | "drawing" = "screenshot",
  ): Promise<BrowserCaptureId | undefined> {
    const takeCapture = props.client.takeCapture;
    if (
      snapshot?.context === undefined ||
      scope === undefined ||
      props.tab.threadId === undefined ||
      takeCapture === undefined
    ) {
      return undefined;
    }
    localFailure.current = false;
    setCapturing(true);
    setCaptureNotice(undefined);
    setCaptureNoticeTone("warning");
    setMessage(undefined);
    try {
      const next = await takeCapture.call(props.client, {
        threadId: props.tab.threadId,
        request: {
          actionId: snapshot.context.actionId,
          contextId: snapshot.context.contextId,
          correlationId: snapshot.context.correlationId,
          authority: scope.authority,
          kind: "screenshot",
        },
      });
      update(next);
      const capture = next.observation?.capture;
      if (capture?.status === "not-kept") {
        setCaptureNotice(captureNotKeptNotice(capture.reason, purpose));
      }
      return capture?.status === "kept" ? capture.captureId : undefined;
    } catch (error) {
      localFailure.current = true;
      localFailureRevision.current = currentSnapshotRevision.current ?? snapshotRevision(snapshot);
      applyFailure(error, setStatus, setMessage);
      return undefined;
    } finally {
      setCapturing(false);
    }
  }

  async function takeScreenshot(): Promise<void> {
    await keepScreenshot();
  }

  /**
   * The person's Record and Stop recording: the same route and checks as
   * Screenshot, kept as the person's capture when it stops. Recording the page
   * while the agent records it stops the agent's recording; the host decides.
   */
  async function recordPage(kind: "record-start" | "record-stop"): Promise<void> {
    const takeCapture = props.client.takeCapture;
    if (
      snapshot?.context === undefined ||
      scope === undefined ||
      props.tab.threadId === undefined ||
      takeCapture === undefined
    ) {
      return;
    }
    localFailure.current = false;
    setCapturing(true);
    setCaptureNotice(undefined);
    setCaptureNoticeTone("warning");
    setMessage(undefined);
    try {
      const next = await takeCapture.call(props.client, {
        threadId: props.tab.threadId,
        request: {
          actionId: snapshot.context.actionId,
          contextId: snapshot.context.contextId,
          correlationId: snapshot.context.correlationId,
          authority: scope.authority,
          kind,
        },
      });
      update(next);
      const capture = next.observation?.capture;
      if (kind === "record-stop" && capture?.status === "not-kept") {
        setCaptureNotice(captureNotKeptNotice(capture.reason, "recording"));
      }
    } catch (error) {
      localFailure.current = true;
      localFailureRevision.current = currentSnapshotRevision.current ?? snapshotRevision(snapshot);
      applyFailure(error, setStatus, setMessage);
    } finally {
      setCapturing(false);
    }
  }

  /**
   * Draw on page: keep a screenshot exactly as the Screenshot control does,
   * then draw on that kept picture. No other source of pixels is read, so the
   * credential-field refusal, the journal record and the origin's taint all
   * apply as they do for any capture.
   */
  async function startMarkup(tool: MarkupTool = "pen"): Promise<void> {
    setMarkupTool(tool);
    const readCapture = props.client.readCapture;
    const threadId = props.tab.threadId;
    if (readCapture === undefined || threadId === undefined) return;
    const request = ++markupRequest.current;
    const captureId = await keepScreenshot("drawing");
    if (captureId === undefined || request !== markupRequest.current) return;
    try {
      const image = await readCapture.call(props.client, { threadId, captureId });
      if (request === markupRequest.current) setMarkupPicture(image.dataUrl);
    } catch {
      if (request === markupRequest.current) {
        setCaptureNotice("The kept screenshot could not be opened for drawing.");
      }
    }
  }

  /** Drop the drawing and any still on its way; its marks go with it. */
  function leaveMarkup(): void {
    markupRequest.current += 1;
    setMarkupPicture(undefined);
    setMarkupNotice(undefined);
  }

  function closeMarkup(): void {
    focusDrawButton.current = true;
    leaveMarkup();
  }

  /**
   * Hand the marked-up picture to the thread's composer and say what it made of
   * it. Only a picture the composer attached ends drawing; a refusal leaves the
   * drawing as it is, with the composer's reason.
   */
  async function addMarkupToMessage(file: File): Promise<void> {
    if (props.tab.threadId === undefined) return;
    setMarkupNotice(undefined);
    // The hand-off can outlast this drawing: the checkout composer uploads the
    // picture before it answers. A drawing the person closed meanwhile, or a
    // new one they opened, is not closed or told about the old picture.
    const drawing = markupRequest.current;
    const result = await threadImageOffers.offer(
      threadImageOfferKey(props.tab.mode, String(props.tab.threadId)),
      file,
    );
    if (drawing !== markupRequest.current) return;
    if (result.status === "full") {
      setMarkupNotice({
        tone: "danger",
        text: `This thread already has ${String(MAX_WAITING_OFFERS)} pictures waiting for its message. Open the thread and send or remove one first.`,
      });
      return;
    }
    if (result.status === "refused") {
      setMarkupNotice({
        tone: "danger",
        text: `The picture was not added to the message: ${result.reason}`,
      });
      return;
    }
    // A composer that is open takes focus for its prompt; otherwise it stays here.
    if (result.status === "waiting") focusDrawButton.current = true;
    leaveMarkup();
    setCaptureNoticeTone(result.status === "added" ? "success" : "neutral");
    setCaptureNotice(
      result.status === "added"
        ? "Added to the message"
        : "Added to the message when you open this thread",
    );
  }

  /**
   * Add a picked element to this thread's draft, after any text already there.
   * The host marked the thread as holding outside content before answering;
   * the draft text says the snapshot is page content.
   */
  function addElementToMessage(picked: BrowserElementSnapshot): boolean {
    const threadId = props.tab.threadId === undefined ? undefined : String(props.tab.threadId);
    if (threadId === undefined || String(picked.threadId) !== threadId) return false;
    const text = formatBrowserElementSnapshot(picked);
    const current = composerThreadDrafts.read(props.tab.mode, threadId);
    const next =
      current !== undefined && current.text.length > 0 ? `${current.text}\n\n${text}` : text;
    const saved = composerThreadDrafts.write(props.tab.mode, threadId, {
      ...(current ?? { stagedDropped: false }),
      text: next,
      caretIndex: next.length,
    });
    setCaptureNoticeTone(saved.status === "ok" ? "success" : "warning");
    setCaptureNotice(
      saved.status === "ok"
        ? "Element added to the message"
        : "Element added to the message in this window, but the draft could not be saved",
    );
    return true;
  }

  async function stop(cancel: boolean): Promise<void> {
    if (snapshot?.context === undefined) return;
    const generation = actionScopeGeneration.current;
    localFailure.current = false;
    setStatus("waiting");
    try {
      const next = cancel
        ? await props.client.cancel({
            contextId: snapshot.context.contextId,
            threadId: activeThreadId,
            cancellation: {
              actionId: snapshot.context.actionId,
              correlationId: snapshot.context.correlationId,
              authority: snapshot.context.authority,
              reason: "user-requested",
            },
          })
        : await props.client.stop({
            contextId: snapshot.context.contextId,
            threadId: activeThreadId,
          });
      if (!sameActionScope(generation)) return;
      update(next);
      // The address belonged to the page that has ended.
      if (next.context?.state !== "active") setUrl("");
    } catch (error) {
      if (!sameActionScope(generation)) return;
      localFailure.current = true;
      localFailureRevision.current = currentSnapshotRevision.current ?? snapshotRevision(snapshot);
      applyFailure(error, setStatus, setMessage);
    }
  }

  /**
   * Take the page from the agent, or give it back. The server holds the agent's
   * Browser calls and decides who may; this asks and shows the answer.
   */
  async function holdPage(hold: "take-over" | "hand-back"): Promise<void> {
    const ask = hold === "take-over" ? props.client.takeOver : props.client.handBack;
    if (ask === undefined) return;
    const generation = actionScopeGeneration.current;
    localFailure.current = false;
    if (hold === "take-over") setTakingOver(true);
    try {
      const next = await ask.call(props.client, {
        threadId: activeThreadId,
        ...(hold === "hand-back" && pairedLease !== undefined
          ? { leaseId: pairedLease.leaseId }
          : {}),
      });
      if (!sameActionScope(generation)) return;
      update(next);
      if (hold === "take-over") {
        if (next.pairedLease !== undefined) setPairedLease(next.pairedLease);
      } else {
        setPairedLease(undefined);
      }
    } catch (error) {
      if (!sameActionScope(generation)) return;
      localFailure.current = true;
      localFailureRevision.current = currentSnapshotRevision.current ?? snapshotRevision(snapshot);
      applyFailure(error, setStatus, setMessage);
    } finally {
      if (hold === "take-over") setTakingOver(false);
    }
  }

  /**
   * Take the host's answer to an action as the pane's state. `load` says the
   * action was going to an address. The host answers an action that failed
   * with the page as it stands, so after a load that failed the earlier page
   * is still drawn and only the action tells the two apart.
   */
  function update(next: BrowserAutomationSnapshot, load = false, address = url): void {
    rememberFailedLoad(
      next.context?.contextId,
      load && next.failure !== undefined,
      address,
      failedPageOf(next),
    );
    localFailure.current = next.failure !== undefined;
    currentSnapshotRevision.current = snapshotRevision(next);
    currentObservationRevision.current = next.observation?.revision;
    localFailureRevision.current =
      next.failure === undefined ? undefined : currentSnapshotRevision.current;
    unchangedPolls.current = 0;
    setSnapshot(next);
    setStatus(next.status);
    setMessage(
      snapshotFailureNotice(
        next.failure,
        load || next.observation === undefined || failedLoadOf(next) !== undefined,
      ),
    );
    if (next.context?.state !== "active" || next.waitingForPerson === undefined) {
      setPairedLease(undefined);
    }
  }

  function queueRemoteAction(
    kind: "click" | "type" | "press" | "scroll",
    input: Partial<Pick<BrowserActionRequest, "value" | "point" | "deltaX" | "deltaY">>,
  ): void {
    if (currentObservationRevision.current === undefined) return;
    const generation = actionScopeGeneration.current;
    remoteActionTail.current = remoteActionTail.current
      .catch(() => undefined)
      .then(() => {
        const revision = currentObservationRevision.current;
        if (!sameActionScope(generation) || revision === undefined) return;
        return act(kind, {
          ...input,
          expectedObservationRevision: revision,
        });
      });
  }

  /**
   * Open a suggested server through the host's Open preparation, as Local
   * servers does: an HTTPS dev server's self-signed localhost certificate is
   * accepted only for a target the host prepared, so the raw URL would stop on
   * a certificate error.
   */
  async function openServer(server: LocalServerSnapshot["currentCheckout"][number]): Promise<void> {
    if (startInFlight.current) return;
    const generation = actionScopeGeneration.current;
    setUrl(server.url);
    const target = await localServers.open(server.listenerId);
    if (!sameActionScope(generation)) return;
    if (target === undefined) {
      localFailure.current = true;
      setStatus("failed");
      setMessage("Octant could not prepare this server to open. Check Local servers.");
      return;
    }
    await start(target.url, target);
  }

  /** The address the person left on a suggested server still opens as that server. */
  async function startFromAddress(address: string = url): Promise<void> {
    const server = serverSuggestions.find((suggestion) => suggestion.url === address);
    await (server === undefined ? start(address) : openServer(server));
  }

  async function navigate(address: string = url): Promise<void> {
    if (!activeContext) {
      await startFromAddress(address);
      return;
    }
    const target = validTargetUrl(address);
    if (target === undefined) return;
    const page = snapshot?.context;
    // The headless Browser accepts a local server's own certificate by
    // ignoring certificate errors for that whole page, so the page gains no
    // site: another address replaces it in this tab, as an ordinary page in
    // the same profile, and the relaxed check stays behind with the old page.
    if (
      page !== undefined &&
      page.policy.acceptsLocalCertificate === true &&
      page.presentation !== "native-live" &&
      !originAllowed(target, page.policy.allowedOrigins)
    ) {
      await stop(false);
      switchingProfile.current =
        props.tab.contextId !== undefined || replacementContextId !== undefined;
      try {
        await start(target, undefined, browserProfileChoiceOf(page.policy.profile));
      } finally {
        switchingProfile.current = false;
      }
      return;
    }
    // Any other page loads the address in place, whatever sites it holds: the
    // host adds a typed site the page does not admit to this page alone
    // (maintainer decision, 2026-12-04). Closing the page and opening another
    // here made the host announce a new page, and the dock opened a second
    // tab on it.
    await act("navigate", { target });
  }

  /**
   * Move this page to another profile. A page's store is fixed when it opens, so
   * the same address opens again as a new browsing context in the chosen profile
   * and the old context closes; nothing it held carries over.
   */
  async function selectTaskProfile(choice: BrowserProfileChoice): Promise<void> {
    const select = props.client.selectTaskProfile;
    const selection = taskProfile;
    if (
      select === undefined ||
      selection === undefined ||
      taskProfileRead !== "ready" ||
      selectingTaskProfile
    )
      return;
    const sameScope = () =>
      currentTaskProfileScope.current.client === props.client &&
      currentTaskProfileScope.current.threadId === props.tab.threadId &&
      currentTaskProfileScope.current.mode === props.tab.mode;
    const acceptSelection = (next: BrowserTaskProfileState) => {
      if (!sameScope()) return;
      setTaskProfileReadState({
        client: props.client,
        threadId: next.threadId,
        mode: next.mode,
        status: "ready",
        selection: next,
      });
    };
    setSelectingTaskProfile(true);
    try {
      const address = committedAddress ?? validTargetUrl(url);
      const result = await select.call(props.client, {
        threadId: selection.threadId,
        mode: selection.mode,
        expectedVersion: selection.version,
        profile: choice,
        ...(selection.contextId === undefined ? {} : { expectedContextId: selection.contextId }),
        ...(activeContext && address !== undefined ? { url: address } : {}),
      });
      if (!sameScope()) return;
      acceptSelection(result.selection);
      update(result.browser);
      if (result.browser.context?.state === "active") {
        if (props.startFresh) setOwnedContextId(result.browser.context.contextId);
        if (props.tab.contextId !== undefined)
          setReplacementContextId(result.browser.context.contextId);
        if (props.startFresh || props.tab.contextId !== undefined)
          props.onContextCreated?.(result.browser.context.contextId);
      }
      setMessage(
        "Default Browser profile saved for this thread. Agents still need permission to use a signed-in profile.",
      );
    } catch (error) {
      if (!sameScope()) return;
      localFailure.current = true;
      setMessage(
        error instanceof Error
          ? error.message
          : "The thread’s Browser profile could not be changed. The original page was kept.",
      );
      // A version conflict must be retryable without replacing the held page.
      try {
        const refreshed = await props.client.readTaskProfile?.({
          threadId: selection.threadId,
          mode: selection.mode,
        });
        if (refreshed !== undefined) acceptSelection(refreshed);
      } catch {
        /* Keep the last choice visible while the host is unavailable. */
      }
    } finally {
      if (sameScope()) {
        setSelectingTaskProfile(false);
        setPendingTaskProfile(undefined);
      }
    }
  }

  async function chooseProfile(choice: BrowserProfileChoice): Promise<void> {
    if (held !== undefined && !activeContext) {
      holdReopen({ ...held, choice });
      return;
    }
    if (taskProfileApplies) {
      if (choice === taskProfile?.profile) return;
      if (activeContext) setPendingTaskProfile(choice);
      else await selectTaskProfile(choice);
      return;
    }
    chosenByPerson.current = true;
    if (profileKey !== undefined) writeRememberedProfileChoice(profileKey, choice);
    setProfileChoice(choice);
    if (!activeContext) return;
    const address = committedAddress ?? validTargetUrl(url);
    if (address === undefined) return;
    await stop(false);
    switchingProfile.current =
      props.tab.contextId !== undefined || replacementContextId !== undefined;
    try {
      await start(address, undefined, choice);
    } finally {
      switchingProfile.current = false;
    }
  }

  /**
   * Answer the offer to reopen the page a restart took. Reopen reserves the page
   * for this window and preselects the profile it was in; the address is the
   * person's to give, so the site is asked about as it always is. Nothing ends
   * until the open succeeds, so a failed or declined open leaves the offer.
   * Nothing of the old page is restored.
   */
  async function answerReopenOffer(answer: "claim" | "dismiss"): Promise<void> {
    const offer = reopenOffer;
    const threadId = props.tab.threadId;
    if (offer === undefined || threadId === undefined || reopenKey === undefined) return;
    const input = { threadId, mode: props.tab.mode, pageId: offer.pageId };
    const noticeFor = (text: string | undefined) =>
      setReopenNotice(text === undefined ? undefined : { key: reopenKey, text });
    setReopenBusy(true);
    try {
      const result =
        answer === "claim"
          ? await props.client.claimPageOffer?.(input)
          : await props.client.dismissPageOffer?.(input);
      if (result === undefined) return;
      if (result.status === "claimed") {
        holdReopen({ pageId: offer.pageId, choice: browserProfileChoiceOf(result.profile) });
        setReopenFailedKey(undefined);
        noticeFor(undefined);
        if (reopenKeyNow.current === reopenKey) setFocusAddress((revision) => revision + 1);
        return;
      }
      // The answer may land after a thread switch: only this thread's offer is
      // the one that was answered.
      setOfferRead((previous) =>
        previous?.key === reopenKey ? { key: reopenKey, offer: undefined } : previous,
      );
      if (result.status === "refused") {
        noticeFor(
          result.reason === "not-offered"
            ? "That page was already reopened or dismissed."
            : result.reason === "profile-gone"
              ? "The profile that page was in no longer exists."
              : "This device cannot reopen that page.",
        );
      } else {
        holdReopen(undefined);
        noticeFor(undefined);
      }
      if (reopenKeyNow.current === reopenKey) setFocusAddress((revision) => revision + 1);
    } catch {
      noticeFor("The page could not be reopened. Try again.");
    } finally {
      setReopenBusy(false);
    }
  }

  async function signOutOfProfile(): Promise<void> {
    const stored = storedProfileOf(snapshot?.context?.policy.profile);
    const manage = props.client.manageProfiles;
    if (stored === undefined || manage === undefined) return;
    try {
      const result = await manage.call(props.client, {
        kind: "clear",
        profile: stored,
        scope: "all",
      });
      setMessage(
        result.kind === "browser-profiles-refused"
          ? result.message
          : "Signed out. Every page in this profile closed.",
      );
    } catch {
      setMessage("The profile could not be cleared.");
    }
  }

  function nativeCommand(command: "back" | "forward" | "reload" | "stop"): void {
    if (snapshot?.context === undefined || props.hostBridge?.commandBrowserSurface === undefined)
      return;
    const generation = actionScopeGeneration.current;
    leaveMarkup();
    void props.hostBridge
      .commandBrowserSurface({
        contextId: snapshot.context.contextId,
        threadId: activeThreadId,
        command,
      })
      .catch((error) => {
        if (!sameActionScope(generation)) return;
        localFailure.current = true;
        localFailureRevision.current =
          currentSnapshotRevision.current ?? snapshotRevision(snapshot);
        applyFailure(error, setStatus, setMessage);
      });
  }

  function validTargetUrl(value: string): string | undefined {
    try {
      return normalizeBrowserUrl(value);
    } catch {
      localFailure.current = true;
      setStatus("failed");
      setMessage("Enter a valid HTTP or HTTPS address.");
      return undefined;
    }
  }

  const failedReopen =
    reopenFailedKey !== undefined &&
    reopenFailedKey === reopenKey &&
    reopenOffer !== undefined &&
    held === undefined &&
    !activeContext;
  const loadFailed = message === PAGE_DID_NOT_LOAD;
  // The address the notice names is the one Try again asks for. Shown again
  // after another tool, the field holds the page as the host reads it (the
  // earlier page, or none), not the address that failed.
  const failedAddress = loadFailed ? (failedLoadOf(snapshot) ?? url) : url;
  const notice =
    (failedReopen ? undefined : loadFailed ? pageDidNotLoadNotice(failedAddress) : message) ??
    elementPicking.message ??
    captureNotice;
  // The line about a page a restart took takes the pane's one notice row, so it
  // yields to any other notice and the grid keeps its row count.
  const reopenLine =
    !activeContext && notice === undefined
      ? reopenOffer !== undefined
        ? held?.pageId === reopenOffer.pageId
          ? "held"
          : "offer"
        : reopenNotice !== undefined
          ? "notice"
          : undefined
      : undefined;
  const showFeedback =
    feedback.available &&
    (snapshot?.context !== undefined ||
      feedback.preview !== undefined ||
      feedback.pending.length > 0);
  const feedbackNotice = feedbackPointing.message ?? feedback.message;
  // The page's annotation tools, in one toolbar under the page. Each stands
  // for something the Browser could already do; a tool the page, the thread or
  // this build cannot offer is not drawn.
  const canAnnotate =
    activeContext && props.canDrawOnPage === true && props.tab.threadId !== undefined;
  const canDraw =
    canAnnotate && props.client.takeCapture !== undefined && props.client.readCapture !== undefined;
  const drawing = markupPicture !== undefined;
  const drawHint = pointingAny
    ? "Finish or cancel pointing at an element first"
    : drawing
      ? "A drawing is already open"
      : "On a screenshot kept with this thread";
  const drawTool = (id: MarkupTool, label: string, icon: AnnotateTool["icon"]): AnnotateTool => ({
    id: `draw-${id}`,
    label,
    hint: drawHint,
    icon,
    disabled: capturing || drawing || pointingAny,
    onPress: () => void startMarkup(id),
    group: "draw",
  });
  const annotateTools: ReadonlyArray<AnnotateTool> = [
    ...(canAnnotate && feedback.available
      ? [
          {
            id: "pick",
            label: elementPicking.pointing ? "Stop picking" : "Pick element",
            hint: elementPicking.pointing
              ? "Click an element on the page, or press Escape to stop"
              : (feedbackSelectionUnavailable ??
                (feedbackPointing.pointing
                  ? "Finish or cancel pointing at an element first"
                  : "Adds the element's selector, markup and style to the message")),
            icon: <MousePointerClick aria-hidden="true" size={16} />,
            pressed: elementPicking.pointing,
            disabled:
              !elementPicking.pointing &&
              (feedbackSelectionUnavailable !== undefined || feedbackPointing.pointing),
            onPress: () => {
              setCaptureNotice(undefined);
              elementPicking.toggle();
            },
            group: "point",
          } satisfies AnnotateTool,
        ]
      : []),
    ...(showFeedback
      ? [
          {
            id: "note",
            label: feedbackPointing.pointing
              ? "Cancel pointing"
              : feedback.preview === undefined
                ? "Point at something"
                : "Choose another element",
            hint: feedbackPointing.pointing
              ? "Click the thing you mean. Pointing will not click it or send a message"
              : elementPicking.pointing
                ? "Finish or stop picking an element first"
                : (feedbackSelectionUnavailable ?? "Leaves a note on it for your next message"),
            icon: <MessageSquarePlus aria-hidden="true" size={16} />,
            pressed: feedbackPointing.pointing,
            disabled:
              feedback.busy ||
              (!feedbackPointing.pointing &&
                (feedbackSelectionUnavailable !== undefined || elementPicking.pointing)),
            onPress: feedbackPointing.toggle,
            group: "point",
          } satisfies AnnotateTool,
        ]
      : []),
    ...(canDraw
      ? [
          drawTool("pen", "Draw on page", <Pencil aria-hidden="true" size={16} />),
          drawTool("box", "Box on page", <Square aria-hidden="true" size={16} />),
          drawTool("text", "Text on page", <Type aria-hidden="true" size={16} />),
        ]
      : []),
    ...(showFeedback
      ? [
          {
            id: "refresh",
            label: "Refresh notes",
            icon: <RefreshCw aria-hidden="true" size={16} />,
            disabled: feedback.busy || feedbackPointing.pointing,
            onPress: () => void feedback.refresh(),
            group: "notes",
          } satisfies AnnotateTool,
        ]
      : []),
  ];
  const armed = feedbackPointing.pointing || elementPicking.pointing || drawing;
  const annotateBar: ReadonlyArray<AnnotateTool> =
    annotateTools.length === 0
      ? annotateTools
      : [
          ...annotateTools,
          {
            id: "end",
            label: drawing ? "Discard the drawing" : "Cancel",
            hint: armed ? undefined : "No tool is in use",
            icon: <X aria-hidden="true" size={16} />,
            disabled: !armed,
            onPress: () => {
              if (feedbackPointing.pointing) feedbackPointing.toggle();
              else if (elementPicking.pointing) elementPicking.toggle();
              else if (drawing) closeMarkup();
            },
            group: "end",
          },
        ];
  const annotateStatus = feedbackPointing.pointing
    ? "Click the thing you mean"
    : elementPicking.pointing
      ? "Click an element, or Esc to stop"
      : feedbackNotice;

  const agentDriving = nativeState?.control === "agent";
  const agentNote = agentAvailabilityNote(agentAvailability);
  const idleNote = !activeContext
    ? undefined
    : snapshot?.waitingForPerson !== undefined
      ? "Person hold"
      : snapshot?.staysOpen === true
        ? "open until you close it"
        : `${Math.ceil((snapshot?.context?.policy.sessionTimeoutMs ?? 600_000) / 60_000)}m idle`;
  // A status icon after the address says who may use the page, who holds it and
  // for how long; the words are its name and tooltip, not a row of text. At
  // rest (no page, nothing loading, the agent not blocked) it is not drawn, and
  // the availability sentence is part of the profile icon's tooltip instead.
  const statusTextOf = (label: string) =>
    [
      agentDriving ? undefined : agentNote.message,
      [label, idleNote].filter((part) => part !== undefined).join(" · "),
    ]
      .filter((part) => part !== undefined)
      .join(" ");
  const statusText = statusTextOf(controlLabel);
  // The mark is who the page is with: a person while one holds or drives it, or
  // while the agent cannot use it, and the agent otherwise. An open eye beside
  // the profile's struck-through one read as a pair of switches.
  const HolderIcon =
    agentNote.omission !== undefined ||
    personHasPage ||
    snapshot?.remoteHolder !== undefined ||
    nativeState?.control === "user"
      ? User
      : Bot;
  // Take over and Hand back hold the thread's shared page, the one the agent
  // uses. A tab that shows a page of its own, which no agent reaches, offers
  // neither: asked from there, the host would hold the shared page and answer
  // with that page's picture. A tab that does not yet know which page it
  // holds waits to offer them.
  const holdAction =
    props.startFresh === true && ownPage !== false
      ? undefined
      : remoteHolds
        ? ({
            hold: "reclaim",
            label: "Reclaim locally",
            title: "Stop remote control and keep the page held locally",
          } as const)
        : activeContext &&
            (personHasPage || pairedLease !== undefined) &&
            props.client.handBack !== undefined
          ? ({
              hold: "hand-back",
              label: "Hand back",
              title: "You have the page. Hand it back to let the agent use it again.",
            } as const)
          : activeContext &&
              snapshot?.waitingForPerson === "sign-in" &&
              !nativeContext &&
              pairedLease === undefined &&
              props.client.pairedControl !== undefined &&
              props.client.takeOver !== undefined
            ? ({
                hold: "take-over",
                label: "Sign in here",
                title: "Hold this page from this device to finish signing in",
              } as const)
            : activeContext &&
                snapshot?.waitingForPerson === undefined &&
                props.client.takeOver !== undefined
              ? ({
                  hold: "take-over",
                  label: "Take over",
                  title: "Use the page yourself. The agent can take it back when it needs it",
                } as const)
              : undefined;
  // 16 in the more menu's rows and on the toolbar's buttons alike.
  const holdIcon = (hold: "hand-back" | "take-over" | "reclaim") =>
    hold === "hand-back" ? (
      <Undo2 aria-hidden="true" size={16} />
    ) : hold === "reclaim" ? (
      <Monitor aria-hidden="true" size={16} />
    ) : (
      <TakeOver aria-hidden="true" size={16} />
    );
  const showStatus =
    activeContext ||
    recordingLost ||
    nativeState?.loading === true ||
    agentNote.omission !== undefined;
  const storedProfile = storedProfileOf(snapshot?.context?.policy.profile);
  const extensions = useBrowserExtensions({
    client: props.client,
    profile: nativeContext && activeContext ? storedProfile : undefined,
    refreshKey: snapshot?.context === undefined ? undefined : String(snapshot.context.contextId),
  });
  const browserPages = useContext(BrowserPagesContext);
  const pair = browserPages?.pair;
  const toolbarPlace =
    pair === undefined ? "own" : pair.inFront && pair.head !== null ? "shared" : "none";
  const chromeWidth = useElementWidth(chrome, toolbarPlace);
  // The side panel's Browser draws its page row only with two pages or more,
  // so with one the toolbar holds the way to a second. A page still waiting
  // for an address is the new page already and offers none.
  const newPage =
    browserPages !== undefined &&
    browserPages.pages.length < 2 &&
    browserPages.front !== browserPages.startPage
      ? browserPages.onNew
      : undefined;
  const keyboardInAddress = browserPages?.keyboardInAddress;
  const startPageInFront =
    browserPages !== undefined && browserPages.front === browserPages.startPage;
  useEffect(() => {
    if (keyboardInAddress?.current !== true) return;
    keyboardInAddress.current = false;
    if (startPageInFront) addressInput.current?.focus();
  }, [keyboardInAddress, startPageInFront]);
  // The toolbar moves between the page and the head two pages share, and the
  // button that moved it goes with it: the keyboard follows it there.
  const keyboardInSideBySide = browserPages?.keyboardInSideBySide;
  useEffect(() => {
    if (toolbarPlace === "none" || keyboardInSideBySide?.current !== true) return;
    keyboardInSideBySide.current = false;
    sideBySideButton.current?.focus();
  }, [toolbarPlace, keyboardInSideBySide]);
  // A click in a live page reaches the desktop, never this window: the page
  // that took the keyboard says so, and comes to the front of the two.
  const besideOther = pair !== undefined && !pair.inFront;
  const comeToFront = useEffectEvent(() => {
    if (besideOther && browserPages !== undefined) browserPages.onSelect(browserPages.front);
  });
  const pageFocused = nativeState?.focused === true;
  useEffect(() => {
    if (pageFocused) comeToFront();
  }, [pageFocused]);
  // After the last hook, so a refusal that arrives or lifts keeps their order.
  if (refusedThread === String(activeThreadId)) {
    return (
      <section
        aria-label="Browser automation"
        className="browser-workspace browser-workspace--state"
      >
        <ToolUnavailable
          reason="The thread may have moved to another Project, or this window no longer has access to it."
          failed
          title={WINDOW_REFUSED}
          tool="browser"
        />
      </section>
    );
  }
  // An agent using the page is said once: by its mark on the page's own tab
  // while the row stands, else by a line under the toolbar. Taking the page
  // over stands beside whichever says it; a row too narrow for both leaves
  // that to the toolbar.
  const pageRowDrawn = browserPages !== undefined && browserPages.pages.length > 1;
  const agentLine = agentDriving && !pageRowDrawn;
  const agentProfile =
    drivenProfile === undefined
      ? ""
      : ` with the ${browserProfileLabel(profileChoiceOf(drivenProfile), accounts)} profile`;
  const agentSaid = agentDriving && recordingElapsed === undefined;
  const canTakeOver = agentDriving && holdAction?.hold === "take-over";
  const takeOverInRow =
    canTakeOver &&
    pageRowDrawn &&
    (chromeWidth === undefined || chromeWidth >= PAGE_ROW_ACTION_MIN_WIDTH);
  const takeOverButton = canTakeOver ? (
    <OctantButton
      className="browser-workspace__take-over"
      onClick={() => void holdPage("take-over")}
      size="sm"
      title={holdAction.title}
      type="button"
      variant="secondary"
    >
      {holdAction.label}
    </OctantButton>
  ) : undefined;
  const sideBySide = browserPages?.onSideBySide;
  // One predicate for the more menu's Login permission item and the control that
  // answers it: a live native page or a person-paired device holding a native
  // page in a folder or checkout thread has a review to open. A headless page has no
  // brokered fill, so the host refuses it there.
  const credentialContext =
    (nativeContext ||
      (pairedLease !== undefined && snapshot?.context?.presentation !== "headless")) &&
    activeContext &&
    props.client.manageCredentialUse !== undefined &&
    snapshot?.context !== undefined &&
    (snapshot.context.authority.mode === THREAD_ROUTE.folder ||
      snapshot.context.authority.mode === THREAD_ROUTE.checkout)
      ? {
          contextId: snapshot.context.contextId,
          threadId: snapshot.context.threadId,
          mode: snapshot.context.authority.mode,
        }
      : undefined;
  const baseMoreItems: ReadonlyArray<OctantMenuItem> = [
    ...(remoteHolds && personHasPage && props.client.handBack !== undefined
      ? [{ icon: holdIcon("hand-back"), label: "Hand back", value: "hand-back" }]
      : []),
    ...(activeContext && props.client.takeCapture !== undefined
      ? [
          {
            ...(personRecording ? {} : { description: "Shift-click or Shift+Enter to record" }),
            disabled: capturing,
            icon: <Camera aria-hidden="true" size={16} />,
            label: "Screenshot",
            value: "screenshot",
          },
          personRecording
            ? {
                disabled: capturing,
                icon: <Square aria-hidden="true" size={16} />,
                label: stopRecordingLabel,
                value: "record-stop",
              }
            : {
                disabled: capturing,
                icon: <Video aria-hidden="true" size={16} />,
                label: "Record",
                value: "record-start",
              },
        ]
      : []),
    ...(activeContext &&
    props.canDrawOnPage === true &&
    props.tab.threadId !== undefined &&
    props.client.takeCapture !== undefined &&
    props.client.readCapture !== undefined
      ? [
          {
            description: pointingAny
              ? "Finish or cancel pointing at an element before drawing on the page"
              : markupPicture !== undefined
                ? "A drawing is already open"
                : "Keeps a screenshot with this thread",
            disabled: capturing || markupPicture !== undefined || pointingAny,
            icon: <Pencil aria-hidden="true" size={16} />,
            label: "Draw on page",
            value: "draw",
          },
        ]
      : []),
    ...(activeContext &&
    props.canDrawOnPage === true &&
    props.tab.threadId !== undefined &&
    feedback.available
      ? [
          {
            description: elementPicking.pointing
              ? "Click an element on the page, or press Escape to stop"
              : (feedbackSelectionUnavailable ??
                (feedbackPointing.pointing
                  ? "Finish or cancel pointing at an element first"
                  : "Adds the element's selector, markup and style to the message")),
            disabled:
              !elementPicking.pointing &&
              (feedbackSelectionUnavailable !== undefined || feedbackPointing.pointing),
            icon: <MousePointerClick aria-hidden="true" size={16} />,
            label: elementPicking.pointing ? "Stop picking" : "Pick element",
            value: "pick-element",
          },
        ]
      : []),
    ...(findTarget === undefined
      ? []
      : [{ icon: <Search aria-hidden="true" size={16} />, label: "Find on page", value: "find" }]),
    ...(zoomPage === undefined
      ? []
      : [
          {
            disabled: zoomPercent >= 500,
            icon: <Plus aria-hidden="true" size={16} />,
            label: "Zoom in",
            value: "zoom-in",
          },
          {
            disabled: zoomPercent <= 25,
            icon: <Minus aria-hidden="true" size={16} />,
            label: "Zoom out",
            value: "zoom-out",
          },
          ...(zoomPercent === 100
            ? []
            : [
                {
                  icon: <RotateCcw aria-hidden="true" size={16} />,
                  label: `Reset zoom (${zoomPercent}%)`,
                  value: "zoom-reset",
                },
              ]),
        ]),
    ...(activeContext && props.hostBridge?.openBrowserExternal !== undefined
      ? [
          {
            icon: <ExternalLink aria-hidden="true" size={16} />,
            label: "Open in default browser",
            value: "external",
          },
        ]
      : []),
    ...(credentialContext !== undefined
      ? [
          {
            icon: <KeyRound aria-hidden="true" size={16} />,
            label: "Login permission",
            value: "credential",
          },
        ]
      : []),
    ...(agentNote.omission !== undefined &&
    agentNote.remedy !== undefined &&
    props.onAgentBrowserRecovery !== undefined
      ? [
          {
            description: agentNote.message,
            icon: <Globe aria-hidden="true" size={16} />,
            label: agentNote.remedy,
            value: "recover",
          },
        ]
      : []),
    ...(props.onDockResearch === undefined || props.tab.threadId === undefined
      ? []
      : [
          {
            icon: <PanelRight aria-hidden="true" size={16} />,
            label: "Dock on the Zen desk",
            value: "dock",
          },
        ]),
    ...(activeContext
      ? [
          {
            icon: <X aria-hidden="true" size={16} />,
            label: "Stop this Browser session",
            value: "stop",
          },
        ]
      : []),
  ];
  // Trailing icons that do not fit move into the More menu, from the left of
  // the list. Keep the profile visible until it too would crowd the address.
  const trailing: ReadonlyArray<BrowserToolbarTrailingItem> = [
    ...(personRecording && !recordingLost && props.client.takeCapture !== undefined
      ? [{ id: "recording" as const, width: BROWSER_BUTTON_WIDTH }]
      : []),
    ...(showStatus && !agentSaid ? [{ id: "status" as const, width: BROWSER_BUTTON_WIDTH }] : []),
    ...(holdAction === undefined || takeOverInRow || agentLine
      ? []
      : [{ id: "hold" as const, width: BROWSER_BUTTON_WIDTH }]),
    ...(extensions.length > 0 && storedProfile !== undefined
      ? [
          {
            id: "extensions" as const,
            width: agentDriving ? BROWSER_COUNTED_BUTTON_WIDTH : BROWSER_BUTTON_WIDTH,
          },
        ]
      : []),
    ...(newPage === undefined ? [] : [{ id: "new-page" as const, width: BROWSER_BUTTON_WIDTH }]),
    ...(sideBySide === undefined
      ? []
      : [{ id: "side-by-side" as const, width: BROWSER_BUTTON_WIDTH }]),
    { id: "profile" as const, width: BROWSER_BUTTON_WIDTH },
  ];
  const folded = foldedTrailing({
    rowWidth: chromeWidth,
    visible: trailing,
    moreHasItems: baseMoreItems.length > 0,
  });
  const showsTrailing = (id: BrowserToolbarTrailing) =>
    trailing.some((item) => item.id === id) && !folded.has(id);
  const shownProfile =
    reopenChoice !== undefined && !activeContext
      ? reopenChoice
      : taskProfileApplies
        ? (taskProfile?.profile ?? "private")
        : activeContext
          ? profileChoiceOf(storedProfile)
          : profileChoice;
  // The standalone profile button and the folded profile items share this: no
  // choice or sign-out while a page starts, the task's default is read or a
  // selection is in flight.
  const profileDisabled =
    starting ||
    selectingTaskProfile ||
    (taskProfileSupported && !props.startFresh && taskProfileRead !== "ready");
  const profileInputs = {
    profile: shownProfile,
    accounts,
    projectProfileAvailable: true,
    signedInPagesAvailable: nativeSupported,
  };
  const canSignOut =
    !taskProfileApplies && props.client.manageProfiles !== undefined && shownProfile !== "private";
  const profilesProjectId = scope?.authority.projectId ?? threadProjectId;
  const profileNamed = profileNameFits({
    rowWidth: chromeWidth,
    others: [
      ...trailing
        .filter((item) => item.id !== "profile" && !folded.has(item.id))
        .map((item) => item.width),
      ...(baseMoreItems.length > 0 || folded.size > 0 ? [BROWSER_BUTTON_WIDTH] : []),
    ],
    name: browserProfileLabel(shownProfile, accounts),
  });
  const pageProfile = storedProfile ?? storedProfileFor(shownProfile, profilesProjectId);
  const summaryOf = (profile: StoredBrowserProfile): BrowserProfileSummary => ({
    profile,
    label: browserProfileLabel(profileChoiceOf(profile), accounts),
    sizeBytes: 0,
  });
  // The page's own profile takes imported cookies. A Private page keeps none,
  // so it offers every stored profile instead, Personal first.
  const importProfiles: ReadonlyArray<BrowserProfileSummary> =
    pageProfile !== undefined
      ? [summaryOf(pageProfile)]
      : [
          ...(["personal", "project"] as const).flatMap((choice) => {
            const profile = storedProfileFor(choice, profilesProjectId);
            return profile === undefined ? [] : [summaryOf(profile)];
          }),
          ...accounts.filter((entry) => entry.profile.kind === "account"),
        ];
  const importInto = importProfiles[0];
  const canImportCookies =
    props.client.manageProfiles !== undefined && nativeSupported && importInto !== undefined;
  // One press repeats the last import that took a whole browser profile into
  // the page's own profile. One website's import is not repeated: the site it
  // named is remembered nowhere.
  const lastImport = rememberedCookieImport(pageProfile, cookieImportMemory);
  const importAgain = canImportCookies && lastImport?.whole === true ? lastImport : undefined;
  const activePageHost = webHostnameOf(committedAddress);
  const sideBySideLabel = pair === undefined ? "Show two pages side by side" : "Show one page";
  const moreItems: ReadonlyArray<OctantMenuItem> = [
    ...(folded.has("status")
      ? [
          {
            ...(agentDriving ? {} : { description: agentNote.message }),
            disabled: true,
            icon: <HolderIcon aria-hidden="true" size={16} />,
            label: [controlLabel, idleNote].filter((part) => part !== undefined).join(" · "),
            value: "status",
          },
        ]
      : []),
    ...(holdAction !== undefined && folded.has("hold")
      ? [{ icon: holdIcon(holdAction.hold), label: holdAction.label, value: holdAction.hold }]
      : []),
    ...(folded.has("extensions") ? extensionMenuItems(extensions) : []),
    ...(newPage !== undefined && folded.has("new-page")
      ? [{ icon: <Plus aria-hidden="true" size={16} />, label: "New page", value: "new-page" }]
      : []),
    ...(sideBySide !== undefined && folded.has("side-by-side")
      ? [
          {
            icon: <ColumnsTwo aria-hidden="true" size={16} />,
            label: sideBySideLabel,
            value: "side-by-side",
          },
        ]
      : []),
    ...(folded.has("profile")
      ? [
          ...browserProfileMenuItems(profileInputs).map((item) => ({
            ...item,
            disabled: item.disabled === true || profileDisabled,
            label: `Profile: ${item.label}${item.value === shownProfile ? " (current)" : ""}`,
            value: `profile:${item.value}`,
          })),
          ...(canImportCookies
            ? [
                {
                  disabled: profileDisabled,
                  icon: <KeyRound aria-hidden="true" size={16} />,
                  label: "Import cookies…",
                  value: "profile-import-cookies",
                },
              ]
            : []),
          ...(importAgain === undefined
            ? []
            : [
                {
                  disabled: profileDisabled || importingAgain,
                  icon: <RefreshCw aria-hidden="true" size={16} />,
                  label: importAgainLabel(cookieImportSourceName(importAgain)),
                  value: "profile-import-cookies-again",
                },
              ]),
          ...(canSignOut
            ? [
                {
                  disabled: profileDisabled,
                  icon: <LogOut aria-hidden="true" size={16} />,
                  label: "Sign out of this profile…",
                  value: "profile-sign-out",
                },
              ]
            : []),
        ]
      : []),
    ...baseMoreItems,
  ];
  function openFind(returnFocus: HTMLElement | null): void {
    if (findTarget === undefined) return;
    if (!findOpen) findReturnFocus.current = returnFocus;
    setFindOpen(true);
    setFindFocusRequest((count) => count + 1);
  }
  function closeFind(): void {
    setFindOpen(false);
    findFocused.current = false;
    const target = findReturnFocus.current;
    findReturnFocus.current = null;
    (target?.isConnected === true ? target : moreTrigger.current)?.focus();
  }

  /**
   * Says what a cookie import did in the pane's notice row: where the cookies
   * went and how the page comes to use them, or why nothing was imported.
   */
  function sayImportOutcome(imported: boolean, outcome: string): void {
    setMessage(undefined);
    setCaptureNoticeTone(imported ? "success" : "warning");
    setCaptureNotice(
      !imported
        ? outcome
        : pageProfile === undefined
          ? `${outcome} Switch this page to that profile to use them.`
          : activeContext
            ? `${outcome} Reload the page to use them.`
            : outcome,
    );
  }
  async function importCookiesAgain(): Promise<void> {
    if (importAgain === undefined || importInto === undefined || importAgainInFlight.current) {
      return;
    }
    importAgainInFlight.current = true;
    setImportingAgain(true);
    setMessage(undefined);
    setCaptureNoticeTone("neutral");
    setCaptureNotice(`Importing cookies from ${cookieImportSourceName(importAgain)}…`);
    const attempt = await importBrowserCookies({
      client: props.client,
      into: importInto,
      browser: importAgain.browser,
      browserLabel: importAgain.browserLabel,
      sourceProfile: importAgain.sourceProfile,
      sourceProfileLabel: importAgain.sourceProfileLabel,
    });
    importAgainInFlight.current = false;
    setImportingAgain(false);
    if (attempt.kind === "full-disk-access-required") {
      // The dialog says how to let Octant read that browser's cookies.
      setCaptureNotice(undefined);
      setImportAccessFor(importAgain.browser);
      setImportingCookies(true);
      return;
    }
    sayImportOutcome(attempt.imported, attempt.outcome);
  }

  function runMoreItem(value: string, modifiers?: { readonly shiftKey: boolean }): void {
    if (value.startsWith("popup:") || value.startsWith("options:")) {
      openBrowserExtension({
        value,
        profile: storedProfile,
        hostBridge: props.hostBridge,
        anchor: moreAnchor.current,
      });
      return;
    }
    if (value.startsWith("profile:")) {
      if (profileDisabled) return;
      void chooseProfile(decodeBrowserProfileChoice(value.slice("profile:".length)));
      return;
    }
    switch (value) {
      case "side-by-side":
        sideBySide?.();
        return;
      case "new-page":
        newPage?.();
        return;
      case "profile-import-cookies":
        if (profileDisabled || !canImportCookies) return;
        setImportingCookies(true);
        return;
      case "profile-import-cookies-again":
        if (profileDisabled) return;
        void importCookiesAgain();
        return;
      case "profile-sign-out":
        if (profileDisabled) return;
        setSignOutRequest((count) => count + 1);
        return;
      case "take-over":
      case "hand-back":
      case "reclaim":
        void holdPage(value === "hand-back" ? "hand-back" : "take-over");
        return;
      case "screenshot":
        // Shift on Screenshot records instead, as Record does.
        if (modifiers?.shiftKey === true && !personRecording) void recordPage("record-start");
        else void takeScreenshot();
        return;
      case "record-start":
      case "record-stop":
        void recordPage(value);
        return;
      case "draw":
        void startMarkup();
        return;
      case "pick-element":
        setCaptureNotice(undefined);
        elementPicking.toggle();
        return;
      case "find":
        openFind(moreTrigger.current);
        return;
      case "zoom-in":
      case "zoom-out":
      case "zoom-reset":
        if (findTarget !== undefined)
          void zoomPage?.({
            contextId: findTarget.contextId,
            threadId: findTarget.threadId,
            zoom: value === "zoom-in" ? "in" : value === "zoom-out" ? "out" : "reset",
          }).catch(() => undefined);
        return;
      case "external": {
        const target = validTargetUrl(committedAddress ?? url);
        if (target !== undefined) void props.hostBridge?.openBrowserExternal?.(target);
        return;
      }
      case "credential":
        setCredentialRequest((count) => count + 1);
        return;
      case "recover":
        if (agentNote.omission !== undefined) props.onAgentBrowserRecovery?.(agentNote.omission);
        return;
      case "dock":
        if (props.tab.threadId !== undefined) {
          props.onDockResearch?.({ threadId: String(props.tab.threadId), mode: props.tab.mode });
        }
        return;
      case "stop":
        void stop(false);
        return;
    }
  }

  // Two pages side by side share one toolbar and one row: the page in front
  // draws both in the head over the two, and the other draws neither.
  const toolbar = (
    <div
      className="browser-workspace__head"
      data-find={findShown && pair === undefined ? "open" : undefined}
    >
      <header
        className="browser-workspace__chrome"
        ref={chrome}
        {...(activeContext ? { "data-page": "open" } : {})}
      >
        <div className="browser-workspace__navigation" role="group" aria-label="Page navigation">
          <OctantIconButton
            disabled={!nativeContext || !nativeState?.canGoBack}
            label="Back"
            onClick={() => nativeCommand("back")}
            type="button"
          >
            <ArrowLeft aria-hidden="true" size={16} />
          </OctantIconButton>
          <OctantIconButton
            disabled={!nativeContext || !nativeState?.canGoForward}
            label="Forward"
            onClick={() => nativeCommand("forward")}
            type="button"
          >
            <ArrowRight aria-hidden="true" size={16} />
          </OctantIconButton>
          <OctantIconButton
            disabled={!activeContext}
            label={nativeState?.loading ? "Stop loading" : "Reload"}
            onClick={() => {
              if (nativeContext) {
                nativeCommand(nativeState?.loading ? "stop" : "reload");
              } else if (!nativeState?.loading) {
                // Reload must use the committed page, not an unsubmitted omnibox draft.
                const target = committedAddress ?? validTargetUrl(url);
                if (target !== undefined) {
                  void act("navigate", { target });
                }
              }
            }}
            type="button"
          >
            {nativeState?.loading ? (
              <X aria-hidden="true" size={16} />
            ) : (
              <RotateCw aria-hidden="true" size={16} />
            )}
          </OctantIconButton>
        </div>
        <div className="browser-workspace__field">
          {committedAddress === undefined ? null : (
            <span
              aria-label={addressSecurityLabel}
              className="browser-workspace__mark"
              role="img"
              title={secureAddress ? "Secure HTTPS connection" : "HTTP connection is not secure"}
            >
              {secureAddress ? (
                <Lock aria-hidden="true" size={16} />
              ) : (
                <Globe aria-hidden="true" size={16} />
              )}
            </span>
          )}
          <form
            className="browser-workspace__omnibox"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void navigate();
            }}
          >
            <span className="browser-workspace__address">
              <OctantInput
                aria-label="Browser URL"
                aria-describedby={activeContext ? undefined : startNoteId}
                ref={addressInput}
                onChange={(event) => setUrl(event.target.value)}
                onClick={(event) => {
                  // The address at rest leaves words out, so a caret put by the
                  // first click would stand beside the letter that was pressed.
                  // That click takes the whole address, unless it marked a part.
                  if (!addressTaken.current) return;
                  addressTaken.current = false;
                  const field = event.currentTarget;
                  if (field.selectionStart === field.selectionEnd) field.select();
                }}
                onPointerDown={(event) => {
                  addressTaken.current = document.activeElement !== event.currentTarget;
                }}
                placeholder={
                  chromeWidth !== undefined && chromeWidth < 328 ? "Address" : "Enter an address"
                }
                spellCheck={false}
                type="text"
                unstyled
                value={url}
              />
              <BrowserAddressAtRest committed={url === committedAddress} value={url} />
            </span>
          </form>
        </div>
        {!showsTrailing("recording") ? null : (
          <OctantIconButton
            disabled={capturing}
            label={stopRecordingLabel}
            onClick={() => void recordPage("record-stop")}
            size="icon-sm"
            title={
              recordingEndedWhy !== undefined
                ? `Recording ended at ${recordingElapsed ?? "0:00"}: ${recordingEndedWhy}. Save recording`
                : recordingElapsed === undefined
                  ? "Stop recording"
                  : `Stop recording (${recordingElapsed})`
            }
            type="button"
          >
            <Square aria-hidden="true" size={16} />
          </OctantIconButton>
        )}
        {!showsTrailing("status") ? null : (
          <span
            aria-label={statusText}
            className="browser-workspace__status"
            role="img"
            title={statusText}
          >
            {nativeState?.loading || agentDriving ? (
              <OctantSpinner size={16} />
            ) : (
              <HolderIcon aria-hidden="true" size={16} />
            )}
          </span>
        )}
        {holdAction === undefined || !showsTrailing("hold") ? null : (
          <OctantIconButton
            label={holdAction.label}
            onClick={() =>
              void holdPage(holdAction.hold === "hand-back" ? "hand-back" : "take-over")
            }
            size="icon-sm"
            title={holdAction.title}
            type="button"
          >
            {holdIcon(holdAction.hold)}
          </OctantIconButton>
        )}
        {!showsTrailing("extensions") ? null : (
          <BrowserExtensionsButton
            agentDriving={agentDriving}
            client={props.client}
            extensions={extensions}
            hostBridge={props.hostBridge}
            profile={storedProfile}
            refreshKey={
              snapshot?.context === undefined ? undefined : String(snapshot.context.contextId)
            }
            {...(props.onManageExtensions === undefined
              ? {}
              : { onManage: props.onManageExtensions })}
          />
        )}
        {newPage === undefined || !showsTrailing("new-page") ? null : (
          <OctantIconButton label="New page" onClick={newPage} size="icon-sm" type="button">
            <Plus aria-hidden="true" size={16} />
          </OctantIconButton>
        )}
        <BrowserProfileControl
          accounts={accounts}
          {...(showStatus ? {} : { description: agentNote.message })}
          disabled={profileDisabled}
          folded={folded.has("profile")}
          iconOnly
          named={profileNamed}
          {...(taskProfileApplies ? { label: "Default browser profile for this thread" } : {})}
          onChange={(choice) => void chooseProfile(choice)}
          profile={shownProfile}
          projectProfileAvailable
          signOutRequest={signOutRequest}
          signedInPagesAvailable={nativeSupported}
          {...(canImportCookies ? { onImportCookies: () => setImportingCookies(true) } : {})}
          {...(importAgain === undefined
            ? {}
            : {
                importAgain: {
                  source: cookieImportSourceName(importAgain),
                  disabled: importingAgain,
                  onSelect: () => void importCookiesAgain(),
                },
              })}
          {...(taskProfileApplies || props.client.manageProfiles === undefined
            ? {}
            : { onSignOut: () => signOutOfProfile() })}
        />
        {sideBySide === undefined || !showsTrailing("side-by-side") ? null : (
          <OctantIconButton
            aria-pressed={pair !== undefined}
            label={sideBySideLabel}
            onClick={() => {
              if (keyboardInSideBySide !== undefined) keyboardInSideBySide.current = true;
              sideBySide();
            }}
            ref={sideBySideButton}
            size="icon-sm"
            type="button"
          >
            <ColumnsTwo aria-hidden="true" size={16} />
          </OctantIconButton>
        )}
        {moreItems.length === 0 ? null : (
          <span
            className="browser-workspace__more"
            onClickCapture={(event) => {
              // A click the keyboard made carries no modifier (detail 0), so
              // it keeps the Shift its Enter key reported.
              if (event.detail !== 0) moreShift.current = event.shiftKey;
            }}
            onKeyDownCapture={(event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              // Enter on the trigger opens the menu: its Shift says nothing of
              // the item chosen next, which a screen reader may choose with a
              // click that carries no modifier at all.
              const onTrigger =
                event.target instanceof Element &&
                event.target.closest('[role="menuitem"]') === null;
              moreShift.current = onTrigger ? false : event.shiftKey;
            }}
            ref={moreAnchor}
          >
            <OctantMenu
              items={moreItems}
              onValueChange={(value) => {
                runMoreItem(value, { shiftKey: moreShift.current });
                moreShift.current = false;
              }}
              selectionMode="action"
              trigger={<Ellipsis aria-hidden="true" size={16} />}
              triggerClassName={`${octantButtonClassName({ variant: "ghost", size: "icon-sm" })} shell-icon-button`}
              triggerLabel="More Browser actions"
              triggerTitle="More Browser actions"
              value=""
            />
          </span>
        )}
        {credentialContext === undefined || snapshot?.context === undefined ? null : (
          <BrowserCredentialBindingControl
            key={String(snapshot.context.contextId)}
            client={props.client}
            context={credentialContext}
            held={snapshot.waitingForPerson !== undefined}
            // Typing an item's ids is a fallback at a window; a paired browser
            // holding the page picks from the list alone.
            offersTypedIds={pairedLease === undefined}
            openRequest={credentialRequest}
            profile={snapshot.context.policy.profile ?? { kind: "private" }}
            restoreFocus={moreTrigger}
          />
        )}
        <span aria-live="polite" className="sr-only">
          <span>{statusLabel(status)}</span>
          {snapshot?.observation?.title === undefined ? null : (
            <span>{snapshot.observation.title}</span>
          )}
          {showStatus ? <span>{statusTextOf(announcedControlLabel)}</span> : null}
          {zoomAnnounced ? <span>Page zoom {zoomPercent}%</span> : null}
        </span>
      </header>
      <BrowserPageRow
        agentHere={agentDriving ? `the agent is using it${agentProfile}` : undefined}
        focusAddress={() => addressInput.current?.focus()}
        {...(takeOverInRow ? { action: takeOverButton } : {})}
      />
      {agentLine ? (
        <div className="browser-workspace__agent-line">
          <OctantSpinner size={16} />
          <p>
            The agent is using this page
            {agentProfile}
          </p>
          {takeOverButton}
        </div>
      ) : null}
    </div>
  );

  return (
    <section
      aria-label="Browser automation"
      className="browser-workspace"
      onKeyDown={(event) => {
        // Find with focus in the pane is the page's find, never the thread's.
        // A dialog or menu opened from the pane is portaled elsewhere; its
        // keys still bubble here and are not the pane's.
        if (
          !(event.target instanceof Node) ||
          !(event.currentTarget.contains(event.target) || pair?.head?.contains(event.target)) ||
          findTarget === undefined ||
          !(event.metaKey || event.ctrlKey) ||
          event.altKey ||
          event.shiftKey ||
          event.key.toLowerCase() !== "f"
        )
          return;
        event.preventDefault();
        openFind(document.activeElement instanceof HTMLElement ? document.activeElement : null);
      }}
    >
      <OctantDialogPresence>
        {importingCookies && importInto !== undefined ? (
          <BrowserCookieImportDialog
            client={props.client}
            {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
            fullDiskAccessFor={importAccessFor}
            initialSite={activePageHost}
            onClose={(outcome, imported) => {
              setImportingCookies(false);
              setImportAccessFor(undefined);
              if (outcome !== undefined) sayImportOutcome(imported, outcome);
            }}
            profile={importInto}
            profiles={importProfiles}
          />
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {pendingTaskProfile === undefined ? null : (
          <OctantConfirmDialog
            title="Change this thread’s default Browser profile?"
            confirmLabel="Change profile"
            pending={selectingTaskProfile}
            onCancel={() => setPendingTaskProfile(undefined)}
            onConfirm={() => void selectTaskProfile(pendingTaskProfile)}
          >
            The current address opens in a fresh page in the chosen profile. Unsaved form entries on
            this page will be lost. Your thread, conversation, and message draft stay open. The
            original page stays open if the switch fails.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      {pair === undefined
        ? toolbar
        : pair.inFront && pair.head !== null
          ? createPortal(toolbar, pair.head)
          : null}
      {findShown ? (
        <BrowserFindRow
          contextId={findTarget.contextId}
          find={findTarget.find}
          key={findTarget.contextId}
          onClose={closeFind}
          onFocusWithin={(focused) => {
            findFocused.current = focused;
          }}
          pageKey={nativeState?.activeTabId ?? ""}
          ref={findField}
          subscribe={findTarget.subscribe}
          threadId={findTarget.threadId}
        />
      ) : null}
      {taskProfileSupported && !props.startFresh && taskProfileRead === "error" ? (
        <OctantAlert layout="row" tone="warning">
          The thread’s default could not be loaded. Its saved choice has not changed.
          <OctantButton
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              setTaskProfileReadState(undefined);
              setTaskProfileRetry((value) => value + 1);
            }}
          >
            Retry thread default
          </OctantButton>
          {!activeContext ? (
            <OctantButton
              type="button"
              size="sm"
              variant="secondary"
              disabled={starting || url.trim() === ""}
              onClick={() => void start(url, undefined, "private", true)}
            >
              Open Private page
            </OctantButton>
          ) : null}
        </OctantAlert>
      ) : null}
      {notice === undefined ? null : (
        <OctantAlert
          action={
            message !== undefined && (loadFailed || isExpiredPageNotice(message)) ? (
              <OctantButton
                disabled={starting || failedAddress.trim() === ""}
                onClick={() => {
                  setUrl(failedAddress);
                  void (activeContext ? navigate(failedAddress) : startFromAddress(failedAddress));
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                {loadFailed ? "Try again" : "Open again"}
              </OctantButton>
            ) : undefined
          }
          className="browser-workspace__message"
          layout="row"
          tone={message === undefined ? captureNoticeTone : "warning"}
        >
          {notice}
        </OctantAlert>
      )}
      {(reopenLine === "offer" || reopenLine === "held") && reopenOffer !== undefined ? (
        <OctantAlert
          action={
            <>
              {reopenLine === "offer" && reopenOffer.status !== "profile-gone" ? (
                <OctantButton
                  disabled={reopenBusy}
                  onClick={() => void answerReopenOffer("claim")}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Reopen page
                </OctantButton>
              ) : null}
              <OctantButton
                disabled={reopenBusy}
                onClick={() => void answerReopenOffer("dismiss")}
                size="sm"
                type="button"
                variant="ghost"
              >
                Dismiss
              </OctantButton>
            </>
          }
          className="browser-workspace__message"
          layout="row"
          tone="neutral"
        >
          {reopenLine === "held" && held !== undefined
            ? `Enter an address to open a page in ${browserProfileLabel(held.choice, accounts)}.`
            : failedReopen
              ? `${message ?? "The page could not be opened."} The page you had open can still be reopened.`
              : reopenOffer.status === "offered"
                ? "Octant restarted and closed the page you had open."
                : reopenOffer.status === "profile-unchecked"
                  ? "Octant restarted and closed the page you had open. The profile it was in could not be checked now."
                  : "Octant restarted and closed the page you had open, and the profile it was in no longer exists."}
        </OctantAlert>
      ) : null}
      {reopenLine === "notice" ? (
        <OctantAlert className="browser-workspace__message" layout="row" tone="neutral">
          {reopenNotice}
        </OctantAlert>
      ) : null}
      {!activeContext ? (
        <div className="browser-workspace__start" ref={holdPageArea}>
          {serverSuggestions.length > 0 || recentSuggestions.length > 0 ? (
            <div className="browser-workspace__start-column">
              {recentSuggestions.length > 0 ? (
                <section aria-label="Recent pages" className="browser-workspace__local">
                  <header className="browser-workspace__local-header">
                    <h2>Recently used</h2>
                  </header>
                  <ul aria-label="Recently opened pages" className="browser-workspace__servers">
                    {recentSuggestions.map((page) => {
                      const address = serverAddressLabel(page.url);
                      const host = new URL(page.url).host;
                      const heading =
                        page.title !== undefined && page.title.trim() !== ""
                          ? page.title.trim()
                          : host;
                      const age = formatRecentPageAge(page.openedAt);
                      const showAddress = heading !== address;
                      return (
                        <li className="browser-workspace__server-row" key={page.url}>
                          <OctantButton
                            aria-label={`Open ${address}`}
                            disabled={starting}
                            title={age === undefined ? address : `${address} · ${age}`}
                            onClick={() => void start(page.url)}
                            type="button"
                            variant="ghost"
                          >
                            <span className="browser-workspace__server">
                              <span className="browser-workspace__item-icon" aria-hidden="true">
                                <PageFavicon
                                  fallback={
                                    <Globe
                                      aria-hidden="true"
                                      className="browser-workspace__recent-icon"
                                      size={16}
                                    />
                                  }
                                  src={
                                    faviconProfile === undefined
                                      ? undefined
                                      : recallPageFavicon(faviconProfile, page.url)
                                  }
                                />
                              </span>
                              <span className="browser-workspace__server-text">
                                <span className="browser-workspace__server-name">{heading}</span>
                                {showAddress ? (
                                  <span className="browser-workspace__server-meta">{address}</span>
                                ) : null}
                              </span>
                              {age === undefined ? null : (
                                <span className="browser-workspace__server-age">{age}</span>
                              )}
                            </span>
                          </OctantButton>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : null}
              {serverSuggestions.length > 0 ? (
                <section aria-label="Local servers" className="browser-workspace__local">
                  <header className="browser-workspace__local-header">
                    <h2>Local servers</h2>
                    <OctantButton
                      aria-label="Refresh local servers"
                      onClick={() => void localServers.refresh()}
                      size="icon"
                      type="button"
                      variant="ghost"
                    >
                      <RotateCw aria-hidden="true" size={16} />
                    </OctantButton>
                  </header>
                  <ul aria-label="Running servers" className="browser-workspace__servers">
                    {serverSuggestions.map((server) => {
                      const { name, detail } = serverRow(server, serverSuggestions);
                      const address = serverAddressLabel(server.url);
                      return (
                        <li className="browser-workspace__server-row" key={server.listenerId}>
                          <OctantButton
                            aria-label={
                              detail === address
                                ? `Open ${name} at ${address}`
                                : `Open ${detail} at ${address}`
                            }
                            {...(detail === address ? {} : { title: address })}
                            disabled={starting}
                            onClick={() => void openServer(server)}
                            type="button"
                            variant="ghost"
                          >
                            <span className="browser-workspace__server">
                              <span className="browser-workspace__item-icon" aria-hidden="true">
                                <Terminal
                                  aria-hidden="true"
                                  className="browser-workspace__recent-icon"
                                  size={16}
                                />
                              </span>
                              <span className="browser-workspace__server-text">
                                <span className="browser-workspace__server-name">{name}</span>
                                <span className="browser-workspace__server-meta">{detail}</span>
                              </span>
                              {/* Every listed server answered the host's probe, so the
                                  dot marks it running rather than telling rows apart. */}
                              <OctantStatusDot tone="success" />
                            </span>
                          </OctantButton>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : null}
              <p className="browser-workspace__local-note" id={startNoteId}>
                <ShieldCheck aria-hidden="true" size={16} />
                {startNote(props.startFresh === true && threadHasSharedPage)}
              </p>
            </div>
          ) : (
            // The pane's one empty state, as every tool draws it, its one
            // action the ordinary button every tool's state uses. It can always
            // be pressed: with no address yet it takes the person to the
            // address field, the one thing that helps.
            <OctantEmpty
              action={
                <OctantButton
                  aria-describedby={startNoteId}
                  disabled={starting}
                  onClick={() => {
                    if (url.trim() === "") addressInput.current?.focus();
                    else void startFromAddress();
                  }}
                  type="button"
                  variant="secondary"
                >
                  {starting ? "Starting…" : "Start browser"}
                </OctantButton>
              }
              className="shell-state outline-0 browser-workspace__empty"
              icon={<Globe aria-hidden="true" size={16} />}
              message={
                <span id={startNoteId}>
                  {startNote(props.startFresh === true && threadHasSharedPage)}
                </span>
              }
              title="Enter an address above to start"
            />
          )}
        </div>
      ) : nativeContext ? (
        <div
          aria-label="Live Chromium page"
          className="browser-workspace__native"
          ref={nativeSurface.mount}
        >
          {nativeSurface.embedded}
          {nativeSurface.cover}
          {markupPicture === undefined ? null : (
            <BrowserMarkupStage
              dataUrl={markupPicture}
              initialTool={markupTool}
              notice={markupNotice}
              onAddToThread={addMarkupToMessage}
              onClose={closeMarkup}
            />
          )}
          {nativeSurface.failed ? (
            <OctantAlert
              className="browser-workspace__native-error"
              onRetry={nativeSurface.retry}
              tone="danger"
            >
              <p>The live Chromium page could not attach to this pane.</p>
            </OctantAlert>
          ) : null}
        </div>
      ) : markupPicture !== undefined ? (
        // The headless preview's click-through handlers are not mounted while
        // the picture is drawn on, so a stroke can never click the page.
        <div className="browser-workspace__markup-page">
          <BrowserMarkupStage
            dataUrl={markupPicture}
            initialTool={markupTool}
            notice={markupNotice}
            onAddToThread={addMarkupToMessage}
            onClose={closeMarkup}
          />
        </div>
      ) : pairedLease !== undefined ? (
        <PairedBrowserHoldStage
          {...(props.client.pairedControl === undefined
            ? {}
            : { client: props.client.pairedControl })}
          lease={pairedLease}
          onEnded={(reason) => {
            setPairedLease(undefined);
            if (reason !== undefined) setMessage(reason);
          }}
          onHandBack={() => void holdPage("hand-back")}
        />
      ) : (
        <article
          aria-describedby={remoteHintId}
          aria-label="Interactive headless Browser preview"
          className={`browser-workspace__remote${remoteFocused ? " browser-workspace__remote--focused" : ""}${elementPicking.pointing ? " browser-workspace__remote--picking" : ""}`}
          ref={holdPageArea}
          onBlur={() => setRemoteFocused(false)}
          onFocus={() => setRemoteFocused(true)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setRemoteFocused(false);
              moveFocusOut(event.currentTarget, event.shiftKey ? "previous" : "next");
              return;
            }
            if (!remoteFocused || event.metaKey || event.ctrlKey || event.altKey) return;
            if (event.key.length === 1) {
              event.preventDefault();
              queueRemoteAction("type", { value: event.key });
              return;
            }
            const key = event.shiftKey && event.key === "Tab" ? "Shift+Tab" : event.key;
            if (!SUPPORTED_REMOTE_KEYS.has(key)) return;
            event.preventDefault();
            queueRemoteAction("press", { value: key });
          }}
          onWheel={(event) => {
            event.preventDefault();
            queueRemoteAction("scroll", {
              deltaX: boundedWheelDelta(event.deltaX),
              deltaY: boundedWheelDelta(event.deltaY),
            });
          }}
          role="application"
          tabIndex={0}
        >
          {loadFailed ? (
            // Nothing answered here, so the page before it is not drawn as if
            // it had.
            <div className="browser-workspace__remote-empty" />
          ) : shownPicture === undefined ? (
            <div className="browser-workspace__remote-empty">
              <p>Waiting for this computer to capture this page.</p>
              <OctantButton
                onClick={() => void act("screenshot")}
                type="button"
                variant="secondary"
              >
                Refresh preview
              </OctantButton>
            </div>
          ) : (
            <img
              alt={`${snapshot?.observation?.title ?? "Current page"} browser preview`}
              className="browser-workspace__preview"
              draggable={false}
              onClick={(event) => {
                const point = previewPoint(event.currentTarget, event.clientX, event.clientY);
                if (point === undefined) return;
                if (elementPicking.pointing) {
                  elementPicking.headlessPoint(point, snapshot?.observation?.revision);
                  return;
                }
                if (feedbackPointing.pointing) {
                  feedbackPointing.headlessPoint(point, snapshot?.observation?.revision);
                  return;
                }
                event.currentTarget.parentElement?.focus();
                queueRemoteAction("click", { point });
              }}
              src={shownPicture}
            />
          )}
          <p className="terminal-leave-hint" data-visible={remoteFocused} id={remoteHintId}>
            {isApplePlatform() ? "Cmd+Esc" : "Ctrl+Esc"} leaves the browser preview
          </p>
        </article>
      )}
      {!showFeedback ? null : (
        <ProductFeedbackPanel
          key={`${props.tab.mode}:${props.tab.threadId}`}
          busy={feedback.busy}
          pending={feedback.pending}
          crops={feedback.crops}
          preview={feedback.preview}
          previewExpired={feedback.previewExpired}
          listOpen={notesOpen}
          pointing={feedbackPointing.pointing}
          onCancel={() => {
            feedbackPointing.cancel();
            void feedback.cancel();
          }}
          onSubmit={feedback.commit}
          onUpdate={feedback.update}
          onDiscard={(note) => void feedback.discard(note)}
        />
      )}
      {annotateTools.length === 0 ? null : (
        <BrowserAnnotateBar
          notes={
            showFeedback
              ? {
                  count: feedback.pending.length,
                  included: feedback.pending.filter((note) => note.included !== false).length,
                  open: notesOpen,
                  onToggle: () => setNotesOpen((open) => !open),
                }
              : undefined
          }
          status={annotateStatus}
          tools={annotateBar}
        />
      )}
    </section>
  );
}

const SUPPORTED_REMOTE_KEYS = new Set([
  "Enter",
  "Tab",
  "Shift+Tab",
  "Backspace",
  "Delete",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

function previewPoint(
  image: HTMLImageElement,
  clientX: number,
  clientY: number,
): BrowserViewportPoint | undefined {
  const rect = image.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0 || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
    return undefined;
  }
  const scale = Math.min(rect.width / image.naturalWidth, rect.height / image.naturalHeight);
  const contentWidth = image.naturalWidth * scale;
  const contentHeight = image.naturalHeight * scale;
  const offsetX = (rect.width - contentWidth) / 2;
  const offsetY = 0;
  const x = clientX - rect.left - offsetX;
  const y = clientY - rect.top - offsetY;
  if (x < 0 || y < 0 || x > contentWidth || y > contentHeight) return undefined;
  return { x: x / contentWidth, y: y / contentHeight } as BrowserViewportPoint;
}

function boundedWheelDelta(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-2000, Math.min(2000, Math.round(value)));
}

/**
 * Servers worth opening, this checkout's first. A listener the host could not
 * reach is left out: it would open onto an error page.
 */
function openableServers(snapshot: LocalServerSnapshot): LocalServerSnapshot["currentCheckout"] {
  const seen = new Set<string>();
  return [...snapshot.currentCheckout, ...snapshot.other].filter((server) => {
    if (!server.openAvailable || seen.has(server.url)) return false;
    seen.add(server.url);
    return true;
  });
}

/**
 * A server by what runs it and where: "Vite · web". Named by the folder alone,
 * three servers of one checkout all read "server" and differed only by port.
 */
type ListedServer = LocalServerSnapshot["currentCheckout"][number];

function baseServerName(server: ListedServer): string {
  const kind = localServerName(server);
  const place = server.workspaceLabel ?? server.workingDirectory?.split(/[\\/]/).findLast(Boolean);
  return place === undefined || place === kind ? kind : `${kind} · ${place}`;
}

/**
 * A server's row: its name and the line under it. Two servers of one command
 * in one place were both "bun · server", so a name another row shares takes
 * the folder it runs in (its last two parts). When that is shared too, only
 * the port tells them apart: the port is the name and what runs it is the
 * line under it, where "bun · server on port 47861" over "127.0.0.1:47861"
 * said the port twice.
 */
function serverRow(
  server: ListedServer,
  listed: ReadonlyArray<ListedServer>,
): { readonly name: string; readonly detail: string } {
  const base = baseServerName(server);
  const address = serverAddressLabel(server.url);
  const twins = listed.filter((other) => baseServerName(other) === base);
  if (twins.length < 2) return { name: base, detail: address };
  const folder = (entry: ListedServer) =>
    entry.workingDirectory?.split(/[\\/]/).filter(Boolean).slice(-2).join("/");
  const own = folder(server);
  if (own !== undefined && twins.filter((other) => folder(other) === own).length < 2) {
    return { name: `${localServerName(server)} · ${own}`, detail: address };
  }
  return { name: `Port ${String(server.port)}`, detail: base };
}

function serverAddressLabel(value: string): string {
  const url = new URL(value);
  const path = url.pathname === "/" ? "" : url.pathname;
  return `${url.host}${path}`;
}

function formatRecentPageAge(openedAt: string): string | undefined {
  const timestamp = Date.parse(openedAt);
  if (!Number.isFinite(timestamp)) return undefined;
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1_000));
  if (elapsedSeconds < 60) return "Just now";
  const minutes = Math.floor(elapsedSeconds / 60);
  if (minutes < 60) return `${String(minutes)}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)}h ago`;
  const days = Math.floor(hours / 24);
  return `${String(days)}d ago`;
}

/** The Project or Personal profile a context lives in, if it is in one. */
function storedProfileOf(profile: BrowserProfile | undefined): StoredBrowserProfile | undefined {
  return profile === undefined || profile.kind === "private" ? undefined : profile;
}

function storedProfileFor(
  choice: BrowserProfileChoice,
  projectId: ProjectId | undefined,
): StoredBrowserProfile | undefined {
  return storedProfileOf(browserProfileFromChoice(choice, projectId));
}

function snapshotRevision(snapshot: BrowserAutomationSnapshot | undefined): string {
  if (snapshot === undefined) return "none";
  return JSON.stringify([
    snapshot.status,
    snapshot.agentAvailability,
    snapshot.context?.contextId,
    snapshot.context?.state,
    snapshot.context?.presentation,
    snapshot.waitingForPerson,
    snapshot.remoteHolder?.leaseId,
    snapshot.observation?.revision,
    snapshot.observation?.observedAt,
    snapshot.observation?.contentHash,
    snapshot.observation?.url,
    snapshot.evidence.length,
    snapshot.failure?.category,
    snapshot.failure?.message,
    snapshot.recording?.by,
    snapshot.recording?.startedAt,
    snapshot.recording?.ended?.at,
    snapshot.recording?.ended?.reason,
  ]);
}

function browserRefreshDelay(unchangedCount: number): number {
  return Math.min(
    BROWSER_MAX_REFRESH_INTERVAL_MS,
    BROWSER_REFRESH_INTERVAL_MS * 2 ** Math.min(unchangedCount, 4),
  );
}

function makeAction(scope: BrowserThreadScope): ToolActionRequest {
  return makeBrowserToolAction(
    scope,
    "Open and operate one isolated browser context on this computer.",
  );
}

/** How long the person's recording has run, as m:ss, ticking each second; undefined when none runs. */
/**
 * A running recording's length counts on this client's clock from when this
 * client first read it running, so a device whose clock differs from the
 * host's shows no length the recording does not have. An ended recording's
 * length is the host's own, its end less its start, both on the host's clock.
 */
function useRecordingElapsed(
  startedAt: string | undefined,
  endedAt: string | undefined,
): string | undefined {
  const [now, setNow] = useState(() => Date.now());
  const [seen, setSeen] = useState<{ readonly startedAt: string; readonly at: number }>();
  if (startedAt !== undefined && seen?.startedAt !== startedAt)
    setSeen({ startedAt, at: Date.now() });
  useEffect(() => {
    if (startedAt === undefined || endedAt !== undefined) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [startedAt, endedAt]);
  if (startedAt === undefined) return undefined;
  const elapsedMs =
    endedAt !== undefined
      ? Date.parse(endedAt) - Date.parse(startedAt)
      : now - (seen?.startedAt === startedAt ? seen.at : now);
  const seconds = Math.max(0, Math.floor(elapsedMs / 1_000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function recordingEndedWords(reason: BrowserRecordingEnding): string {
  switch (reason) {
    case "size-limit":
      return "it reached its size limit";
    case "viewport-changed":
      return "the page changed size";
    case "tab-changed":
      return "another tab came to the front";
    case "duration-limit":
    case "frame-limit":
      return "it reached its length limit";
    case "sign-in":
      return "sign-in started";
    case "taken-over":
      return "you took the page over";
    case "turn-ended":
      return "the agent's turn ended";
    case "encoder-failed":
      return "the video encoder failed";
    case "unapproved-page":
      return "the page went to a site this thread hasn't approved";
    case "browser-exited":
      return "the Browser stopped, and nothing of it was kept";
  }
}

function statusLabel(status: BrowserWorkspaceStatus): string {
  return `Browser ${status}`;
}

function captureNotKeptNotice(
  reason: BrowserCaptureNotKeptReason,
  purpose: "screenshot" | "drawing" | "recording" = "screenshot",
): string {
  const why: Record<BrowserCaptureNotKeptReason, string> = {
    "too-large": "the picture is too large",
    "not-an-image": "this computer did not recognise it as an image",
    "no-page-origin": "the page has no web address",
    "no-picture": "the Browser gave no picture of this page",
    unavailable: "this computer could not store it",
    "handed-to-person":
      "the page was handed to you while it was recorded, and this Browser could not stop the recording first",
    "person-recording": "you are recording this page",
    "person-started-recording": "you started recording this page",
  };
  if (purpose === "recording") {
    return reason === "no-picture"
      ? "This recording could not be kept: the Browser gave no picture of this page. A page with a sign-in field is never recorded."
      : `This recording could not be kept: ${why[reason]}.`;
  }
  if (purpose === "drawing") {
    // Draw on page keeps a screenshot to draw on, so the words say what is missing.
    return reason === "no-picture"
      ? "There is nothing to draw on: the Browser gave no picture of this page. A page with a sign-in field is never pictured."
      : `There is nothing to draw on: the screenshot could not be kept, because ${why[reason]}.`;
  }
  return `This screenshot could not be kept: ${why[reason]}.`;
}

/**
 * The address a read's page last failed to load, while the read still shows
 * that failure on the page it was read on.
 */
function failedLoadOf(snapshot: BrowserAutomationSnapshot | undefined): string | undefined {
  if (snapshot?.failure?.category !== "failed" || snapshot.context === undefined) return undefined;
  const failed = failedLoads.get(String(snapshot.context.contextId));
  return failed?.page === failedPageOf(snapshot) ? failed.address : undefined;
}

// The row of page tools appears under the page once it is open, so a page sized
// from the empty pane leaves room for it.
function toolRowHeight(area: HTMLElement | null, toolsFollow: boolean): number {
  if (!toolsFollow || area === null || !area.classList.contains("browser-workspace__start"))
    return 0;
  return Number.parseFloat(getComputedStyle(area).getPropertyValue("--oct-pane-header-h")) || 0;
}

/**
 * The address to show for a page. A Browser that could not load draws its own
 * error page, whose internal address would replace the one the person wrote.
 */
function writtenAddress(url: string | undefined): string | undefined {
  return url?.startsWith("chrome-error:") === true ? undefined : url;
}

/** Whether a read of the thread shows its shared page open or opening. */
function sharedPageIsLive(thread: BrowserAutomationSnapshot): boolean {
  return thread.context?.state === "active" || thread.context?.state === "creating";
}

/**
 * The host words an expired page for the agent that must call navigate again.
 * The person gets one short sentence and an Open again action instead.
 */
function failureNotice(category: string, hostMessage: string, load: boolean): string {
  if (category === "stale") {
    return "That page has closed, for example when Octant restarted. Open it again from Recent or the address bar.";
  }
  if (category === "context-expired") return expiredPageNotice(hostMessage);
  if (category === "failed" && load) return PAGE_DID_NOT_LOAD;
  return hostMessageInWords(hostMessage);
}

/** The title and the notice for a thread whose browser this window may not use. */
const WINDOW_REFUSED = "This window can't use this thread's browser";

/** Whether a read was refused for the thread as a whole, not for one page of it. */
function refusesThread(error: unknown, readOnePage: boolean): boolean {
  return (
    error instanceof BrowserAutomationClientFailure &&
    error.category === "unauthorized" &&
    (!readOnePage || /\bthread is not owned by this window\b/i.test(error.message))
  );
}

/**
 * The host words who may use a page for the agent that asked ("Browser context
 * belongs to another window."). A person reads what it means for the page.
 */
function hostMessageInWords(hostMessage: string): string {
  if (/\bbelongs to another window\b/i.test(hostMessage)) {
    return "This page is open in another window.";
  }
  if (/\bnot owned by this thread\b/i.test(hostMessage)) {
    return "This page belongs to another thread.";
  }
  if (
    /\bnot owned by this window\b/i.test(hostMessage) ||
    /\bauthority (?:is no longer active|is invalid|was revoked)\b/i.test(hostMessage)
  ) {
    return `${WINDOW_REFUSED}.`;
  }
  return hostMessage;
}

/**
 * The host words a page that did not load in one line that names nothing
 * ("The browser action failed."). The pane says it with the address, the
 * likely reason and Try again. Only a load is said so: the host gives the
 * same category to a screenshot, a stop or a click that failed on a page
 * that did load, and Try again there would load the page anew and lose it.
 */
const PAGE_DID_NOT_LOAD = "The page did not load.";

function pageDidNotLoadNotice(address: string): string {
  let host: string | undefined;
  try {
    host = new URL(normalizeBrowserUrl(address)).host;
  } catch {
    host = undefined;
  }
  return host === undefined || host === ""
    ? "The page did not load. Check the address, or that its server is running."
    : `Nothing answered at ${host}. Check the address, or that its server is running.`;
}

/**
 * Who a page opened here is for. A Browser tab opened while the thread's
 * shared page is live opens a page of its own, which the agent's Browser tool
 * never reaches: that tool works on the shared page, the first one opened.
 */
function startNote(ownPage: boolean): string {
  return ownPage
    ? "Only you use this page. The agent keeps to the thread's first Browser page."
    : "You and this thread's agent share the page. Other threads can't reach it.";
}

/**
 * The host words an expired page and a site refusal for the agent that has to
 * recover from it ("Call stop, then navigate…"), and that text was shown in
 * the window as it stood. The person reads what happened and what they can
 * do; the agent keeps its own text in the tool result.
 */
function snapshotFailureNotice(
  failure: BrowserAutomationSnapshot["failure"] | undefined,
  /**
   * Whether a failure here is a page that did not load: the action was going
   * to an address, or no page is drawn yet. A read does not say which action
   * failed, so over a drawn page the host's own words stand.
   */
  load: boolean,
): string | undefined {
  if (failure === undefined) return undefined;
  if (failure.category === "context-expired") return expiredPageNotice(failure.message);
  if (failure.category === "failed" && load) return PAGE_DID_NOT_LOAD;
  if (failure.category !== "policy-denied" || failure.reason !== "origin-not-approved") {
    return hostMessageInWords(failure.message);
  }
  const site = siteOf(failure.refusedOrigin);
  return site === undefined
    ? "This page is open for one site only, so a request for another site was refused. To browse another site here, type its address in the address bar."
    : `This address leads to ${site}, a different site, so it was not opened. To go there, type ${site} in the address bar.`;
}

function siteOf(origin: string | undefined): string | undefined {
  if (origin === undefined) return undefined;
  try {
    return new URL(origin).host;
  } catch {
    return undefined;
  }
}

function expiredPageNotice(hostMessage: string): string {
  if (/\bPrivate profile\b/.test(hostMessage)) return "This Private page expired.";
  if (/\bProject profile\b/.test(hostMessage)) return "This Project page expired.";
  if (/\bPersonal profile\b/.test(hostMessage)) return "This Personal page expired.";
  return "This page expired.";
}

function isExpiredPageNotice(message: string): boolean {
  return /^This (?:Private |Project |Personal )?page expired\.$/.test(message);
}

function applyFailure(
  error: unknown,
  setStatus: (status: BrowserWorkspaceStatus) => void,
  setMessage: (message: string | undefined) => void,
  /** Whether the action that failed was loading a page: opening one or going to an address. */
  load = false,
): void {
  if (error instanceof BrowserAutomationClientFailure) {
    setStatus(
      error.category === "interrupted"
        ? "interrupted"
        : error.category === "unavailable"
          ? "unavailable"
          : error.category === "stale"
            ? "stale"
            : "failed",
    );
    setMessage(failureNotice(error.category, error.message, load));
    return;
  }
  setStatus("failed");
  setMessage("The browser session stopped unexpectedly.");
}
