import {
  BrowserPairedControl,
  BrowserRecordingVideo,
  captureBrowserFeedbackPoint,
  dispatchPairedInputEvent,
  navigationOriginAllowed,
  startBrowserRecordingEncoder,
  type BrowserRecordingEncoderProtocol,
  normalizeNavigationUrl as normalizeUrl,
  onThisComputerOrNetwork,
  refusesPageNavigation,
  pickReadsAddress,
  type BrowserFeedbackPointObservation,
  type BrowserPickRead,
} from "@octant/host-runtime";
import { createPersistentBrowserOwner, type BrowserExecutionOwner } from "./persistentBrowserOwner";
import { BrowserPageScript, type PageScriptTarget } from "./browserPageScript";
import {
  PairedBrowserDocumentVersion,
  type PairedBrowserNativeCommand,
  type PairedBrowserNativeResult,
} from "@octant/contracts/paired-browser-control";
import { Schema } from "effect";
import type {
  BrowserPageScriptNativeCommand,
  BrowserPageScriptPreparation,
} from "@octant/contracts/browser-page-script";
import { isBrowserSurfaceFaviconDataUrl } from "@octant/contracts/browser-automation";
import { BrowserPageEditMenu } from "./browserPageEditMenu";
import { BrowserTextComposition, type BrowserTextSource } from "./browserTextComposition";
import {
  readBrowserEditableInFrame,
  readBrowserEditableTarget,
  sameBrowserEditableTarget,
  type BrowserEditableTarget,
} from "./browserEditableTarget";
import { humanFrameReach, mapHumanFramePoint, type HumanFrameScope } from "./browserHumanFrames";
import { BrowserPresentation, type HumanBrowserSource } from "./browserPresentation";
import { BrowserPagePopups } from "./browserPagePopups";
import { nextBrowserZoom, type BrowserZoomStep } from "./browserPageZoom";
import {
  actOnBrowserAccessibilityNode,
  BrowserAccessibilityWatch,
  readBrowserAccessibility,
} from "./browserAccessibilityMirror";
import {
  answerBrowserHeldSelect,
  dismissBrowserHeldSelect,
  readBrowserHeldSelect,
} from "./browserSelectPopup";
import { lstat } from "node:fs/promises";
import {
  decodeBrowserEditMenuId,
  MAX_BROWSER_DIALOG_TEXT,
  MAX_HUMAN_FRAME_HEIGHT,
  MAX_HUMAN_FRAME_WIDTH,
  type BrowserEditMenuId,
  type HumanBrowserEditor,
  type HumanBrowserPopupAnswer,
  type HumanBrowserRequest,
  type HumanBrowserResult,
} from "@octant/contracts/browser-presentation";
import { createHash, randomUUID } from "node:crypto";
import { BrowserCredentialFill } from "./browserCredentialFill";
import type {
  BrowserSurfaceFindRequest,
  BrowserSurfacePointSelection,
} from "@octant/contracts/desktop-bridge";
import {
  browserProfileKey,
  browserProfilePartition,
  awaitQuietPage,
  BrowserRecordingFrames,
  browserRecordingFrameKept,
  browserRecordingLimits,
  answerBrowserDialog,
  BROWSER_DIALOG_POLICY,
  BROWSER_SETTLE_CAP_MS,
  BROWSER_SETTLE_QUIET_MS,
  browserFrameAdmitted,
  browserPageConditions,
  browserRefStillMatches,
  describeUnmetWait,
  dialogType,
  parseBrowserKeyChord,
  waitSatisfied,
  formatBrowserPageSnapshot,
  MAX_BROWSER_SNAPSHOT_NODES,
  MAX_BROWSER_SNAPSHOT_REFS,
  readBrowserPage,
  readBrowserPageTools,
  BROWSER_PAGE_TOOLS_LIST_REQUEST,
  browserPageToolCallRequest,
  type BrowserPageToolsRequest,
  type BrowserPageToolsResult,
  readFramedBrowserSnapshot,
  resolveBrowserElement,
  splitBrowserFrameTarget,
  admitTypedSite,
  BROWSER_CREDENTIAL_HINT_SOURCE,
  BROWSER_NON_TEXT_INPUT_TYPES,
  isBrowserCredentialFieldAttributes,
  type BrowserPageReadRequest,
  type BrowserPageReadResult,
  type BrowserPageSnapshotRef,
  browserPageCounters,
  MAX_BROWSER_AUDIT_ELEMENTS,
  MAX_BROWSER_AUDIT_TIMELINE_ENTRIES,
  type BrowserPageAuditReading,
  type BrowserPageCounters,
  type BrowserTransferLimits,
} from "@octant/domain";
import { DESKTOP_IPC_CHANNELS } from "./ipcChannels";
import { DesktopDownloadHold, type DesktopDownloadItemPort } from "./browserDownloadHold";
import type { PasskeyPage } from "./browserPasskeyCeremony";
import {
  FAVICON_MIN_INTERVAL_MS,
  fetchFaviconDataUrl,
  firstHttpIcon,
  type FaviconSession,
} from "./browserFavicon";
import {
  autoAttachSurfaceFrames,
  scriptString,
  surfaceFrames,
  watchSurfaceFrameTargets,
  type SurfaceFrame,
  type SurfaceFrameTargets,
  type SurfaceFrames,
  type SurfaceProtocolListener,
  type SurfaceProtocolSend,
} from "./browserSurfaceFrames";
import {
  DEFAULT_BROWSER_WAIT_MS,
  MAX_BROWSER_AUDIT_FINDINGS_PER_RULE,
  MAX_BROWSER_DIAGNOSTIC_ENTRIES,
  DEFAULT_BROWSER_RECORDING_FRAME_RATE,
  MAX_BROWSER_SCREENSHOT_DATA_URL_CHARACTERS,
  MAX_BROWSER_DIAGNOSTIC_TEXT_CHARACTERS,
  type BrowserActionRequest,
  type BrowserContextId,
  type BrowserContextPolicy,
  type BrowserDialogAnswer,
  type BrowserDialogReport,
  type BrowserDownloadReport,
  type BrowserEmulationReport,
  type BrowserRecordingFrameRate,
  type BrowserRecordingTruncation,
  type BrowserThreadId,
} from "@octant/contracts";

export interface BrowserSurfaceBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type BrowserSurfaceOwner =
  | {
      readonly kind?: "window";
      readonly windowId: string;
      readonly threadId: BrowserThreadId | string;
    }
  | (BrowserExecutionOwner & { readonly windowId?: never });

/** One tab as the rail shows it. */
export interface BrowserSurfaceTabState {
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
}

export interface BrowserSurfaceState {
  readonly pointSelection?: BrowserSurfacePointSelection;
  readonly contextId: string;
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly control: "idle" | "user" | "agent";
  readonly tabs: ReadonlyArray<BrowserSurfaceTabState>;
  readonly activeTabId: string;
  /** The page in front's zoom; absent for a page drawn through a presentation. */
  readonly zoomFactor?: number;
}

/** The revision of an icon the person's window already holds. */
export interface BrowserSurfaceTabIconRef {
  readonly tabId: string;
  readonly revision: number;
}

/**
 * One tab's icon as the person's own window reads it. The image crosses only
 * the window's own IPC to its owning window's renderer: it is never part of an
 * observation, a tool result, or anything the server or an agent can see.
 */
export interface BrowserSurfaceTabIcon {
  readonly tabId: string;
  readonly revision: number;
  readonly active: boolean;
  /** The changed image; absent while the page has declared none or unchanged. */
  readonly dataUrl?: string;
}

/** What the person asked of the tab rail. */
export type BrowserSurfaceTabCommand =
  | { readonly kind: "open" }
  | { readonly kind: "select"; readonly tabId: string }
  | { readonly kind: "close"; readonly tabId: string };

export interface BrowserSurfaceShellWindowPort {
  readonly contentView: {
    addChildView(view: BrowserSurfaceViewPort): void;
    removeChildView(view: BrowserSurfaceViewPort): void;
  };
  readonly isDestroyed: () => boolean;
  readonly isVisible?: () => boolean;
  readonly webContents: {
    readonly send: (channel: string, payload: unknown) => void;
    readonly focus?: () => void;
  };
}

/**
 * The window shortcuts a focused page must not swallow, at their default
 * chords: the command palette (⌘K), sidebar (⌘\), the terminal (⌘J), the next
 * waiting thread (⌘⇧J), the side panel (⌘⇧B), and focusing the composer
 * (Ctrl+Escape). The
 * page stands in the side panel, so without the side panel's chord a person
 * reading a page could not hide the panel from the keyboard. ⌘ is Ctrl off macOS. Settings (⌘,) is an
 * application-menu accelerator, which already fires while a page has focus.
 * Zen's ⌘⌥E stays with the page, as the renderer leaves it to a focused text
 * field.
 */
export function appShortcutOf(
  input: unknown,
  platform: NodeJS.Platform = process.platform,
):
  | {
      readonly key: string;
      readonly code: string;
      readonly meta: boolean;
      readonly control: boolean;
      readonly shift: boolean;
      readonly alt: boolean;
    }
  | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const value = input as Record<string, unknown>;
  if (value.type !== "keyDown" || typeof value.key !== "string") return undefined;
  const meta = value.meta === true;
  const control = value.control === true;
  const shift = value.shift === true;
  const alt = value.alt === true;
  const key = value.key.length === 1 ? value.key.toLowerCase() : value.key;
  const primary = platform === "darwin" ? meta && !control : control && !meta;
  const matches =
    (key === "Escape" && control && !meta && !shift && !alt) ||
    (primary && !alt && !shift && (key === "k" || key === "\\" || key === "j")) ||
    (primary && !alt && shift && (key === "j" || key === "b"));
  if (!matches) return undefined;
  return {
    key: value.key,
    code: typeof value.code === "string" ? value.code : "",
    meta,
    control,
    shift,
    alt,
  };
}

/**
 * The page-view chords Octant takes from a focused page in a window: Find,
 * and zoom in, out and back to 100%. A page's own use of them never fires:
 * Find opens the Browser's find row and zoom zooms this page, not the window,
 * whose View menu zooms Octant itself while the page is not focused.
 */
export function pageViewShortcutOf(
  input: unknown,
  platform: NodeJS.Platform = process.platform,
): "find" | "zoom-in" | "zoom-out" | "zoom-reset" | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const value = input as Record<string, unknown>;
  if (value.type !== "keyDown" || typeof value.key !== "string") return undefined;
  const command =
    platform === "darwin"
      ? value.meta === true && value.control !== true
      : value.control === true && value.meta !== true;
  if (!command || value.alt === true) return undefined;
  const key = value.key;
  if (key.toLowerCase() === "f") return value.shift === true ? undefined : "find";
  if (key === "=" || key === "+") return "zoom-in";
  // Shift stays allowed for zoom: some layouts (French, Czech) need it to type
  // the minus or the zero.
  if (key === "-") return "zoom-out";
  if (key === "0") return "zoom-reset";
  return undefined;
}

interface BrowserSurfaceSessionPort {
  /** Electron's session fetch: the page's own network rules, used for its icon. */
  readonly fetch?: FaviconSession["fetch"];
  /**
   * Electron reports the download item and the page that started it. A
   * download is held only for a context's agent action; see `DesktopDownloadHold`.
   */
  on(
    event: "will-download",
    listener: (
      event: { preventDefault?: () => void },
      item?: DesktopDownloadItemPort,
      contents?: { readonly id?: number },
    ) => void,
  ): void;
  /**
   * Electron's per-session certificate override. Octant declines it: the
   * request it reports carries only `hostname`, which cannot be bounded to the
   * one origin a surface opened (see `createContext`). It stays on this port so
   * that guarantee remains observable.
   */
  setCertificateVerifyProc?(
    handler: (
      request: { readonly hostname: string },
      callback: (verificationResult: number) => void,
    ) => void,
  ): void;
  setDevicePermissionHandler(handler: () => boolean): void;
  setDisplayMediaRequestHandler(
    handler: (request: unknown, callback: (streams: Record<string, never>) => void) => void,
  ): void;
  setPermissionCheckHandler(handler: () => boolean): void;
  setPermissionRequestHandler(
    handler: (
      webContents: unknown,
      permission: string,
      callback: (allowed: boolean) => void,
    ) => void,
  ): void;
  /**
   * Where Electron reports a request that did not complete. One listener per
   * session, which is why a context installs the same one for every tab.
   */
  readonly webRequest?: {
    onErrorOccurred(
      listener:
        | ((details: {
            readonly url: string;
            readonly method?: string;
            readonly error?: string;
            readonly webContentsId?: number;
          }) => void)
        | null,
    ): void;
    /** Where Electron reports a completed request; read for its status only. */
    onCompleted?(
      listener:
        | ((details: {
            readonly url: string;
            readonly method?: string;
            readonly statusCode?: number;
            readonly webContentsId?: number;
          }) => void)
        | null,
    ): void;
  };
}

/** The part of a captured frame the host uses: emptiness, encoding, and scaling. */
export interface BrowserSurfaceImage {
  isEmpty(): boolean;
  toJPEG(quality: number): Uint8Array;
  getSize?(): { readonly width: number; readonly height: number };
  resize?(options: { readonly width: number }): BrowserSurfaceImage;
}

export interface BrowserSurfaceViewPort {
  readonly human?: HumanBrowserSource;
  readonly close?: () => void;
  setBounds(bounds: BrowserSurfaceBounds): void;
  setVisible(visible: boolean): void;
  readonly webContents: {
    /** Electron's id for the page; the key a session-wide request report names. */
    readonly id?: number;
    capturePage(): Promise<BrowserSurfaceImage>;
    insertText?(text: string): Promise<void>;
    close(): void;
    readonly debugger: {
      attach(protocolVersion?: string): void;
      detach(): void;
      isAttached(): boolean;
      /** A session id sends to a frame on another site, attached as its own target. */
      sendCommand(
        method: string,
        commandParams?: Record<string, unknown>,
        sessionId?: string,
      ): Promise<unknown>;
      /**
       * Protocol events, such as a page's dialog opening; Electron's debugger
       * emits them, with the session of the frame target that sent one.
       */
      on?(event: "message", listener: SurfaceProtocolListener): void;
      removeListener?(event: "message", listener: SurfaceProtocolListener): void;
    };
    /** Electron's device emulation, which sizes the page without moving the view. */
    enableDeviceEmulation?(parameters: {
      readonly screenPosition: "desktop" | "mobile";
      readonly screenSize: { readonly width: number; readonly height: number };
      readonly viewPosition: { readonly x: number; readonly y: number };
      readonly deviceScaleFactor: number;
      readonly viewSize: { readonly width: number; readonly height: number };
      readonly scale: number;
    }): void;
    disableDeviceEmulation?(): void;
    executeJavaScriptInIsolatedWorld(
      worldId: number,
      scripts: ReadonlyArray<{ readonly code: string }>,
      userGesture?: boolean,
    ): Promise<unknown>;
    getTitle(): string;
    getURL(): string;
    isDestroyed(): boolean;
    isLoading(): boolean;
    loadURL(url: string): Promise<unknown>;
    readonly mainFrame: {
      readonly framesInSubtree: ReadonlyArray<{
        executeJavaScript(code: string): Promise<unknown>;
      }>;
    };
    readonly navigationHistory: {
      canGoBack(): boolean;
      canGoForward(): boolean;
      goBack(): void;
      goForward(): void;
    };
    on(event: string, listener: (...args: readonly unknown[]) => void): void;
    /** Electron's find on page; answers a request id its `found-in-page` reports name. */
    findInPage?(
      text: string,
      options: { readonly forward: boolean; readonly findNext: boolean },
    ): number;
    stopFindInPage?(action: "clearSelection"): void;
    /** Electron's page zoom; `isolated` keeps a factor to this one page. */
    setZoomMode?(mode: "isolated"): void;
    setZoomFactor?(factor: number): void;
    getZoomFactor?(): number;
    /** Electron copies the image under a page point to the system clipboard. */
    copyImageAt?(x: number, y: number): void;
    undo?(): void;
    redo?(): void;
    cut?(): void;
    copy?(): void;
    paste?(): void;
    selectAll?(): void;
    reload(): void;
    readonly session: BrowserSurfaceSessionPort;
    setWindowOpenHandler(handler: (details: { readonly url: string }) => { action: "deny" }): void;
    stop(): void;
  };
}

export interface BrowserSurfaceHostOptions {
  /**
   * The host's private folder for files held for the agent, emptied at start.
   * Absent, no download is held for an agent.
   */
  readonly downloadRoot?: string;
  /**
   * The person's Downloads folder, where a download they start in the pane is
   * saved at every access level. Absent, their download is refused.
   */
  readonly personDownloadsFolder?: string;
  readonly createView: (options: {
    readonly owner: BrowserSurfaceOwner;
    readonly partition: string;
    readonly webPreferences: {
      readonly allowRunningInsecureContent: false;
      readonly contextIsolation: true;
      readonly nodeIntegration: false;
      readonly sandbox: true;
      readonly webSecurity: true;
    };
  }) => BrowserSurfaceViewPort;
  readonly isEmbeddedOwner?: (windowId: string) => boolean;
  /**
   * Called once for each Browser partition's session, beside the download
   * block, with that partition's name. On macOS it puts the passkey account
   * choice on the session; absent, a session gets none and a discoverable
   * passkey sign-in is cancelled.
   */
  readonly guardPasskeySession?: (partition: string) => void;
  /** Stable's system clipboard, for a person's Copy Link or Copy Image Address. */
  readonly clipboard?: { readonly writeText: (text: string) => Promise<void> };
  readonly stateChannel?: string;
  readonly isOwnerWindowAvailable?: (windowId: string) => boolean;
  /** When a background execution page with nothing in flight gives up its renderer. */
  readonly hibernation?: { readonly idleMs?: number; readonly hotLimit?: number };
  /**
   * Opens a blank page of Octant's at `BROWSER_RECORDING_ENCODER_URL`, on a
   * session of its own with no network, for one recording's video encoder.
   * Absent, recording is refused.
   */
  readonly openRecordingEncoder?: () => Promise<
    | {
        readonly protocol: BrowserRecordingEncoderProtocol;
        readonly close: () => void;
      }
    | undefined
  >;
}

/**
 * How long a background execution context may sit with nothing in flight
 * before its pages give up their renderers, and how many such contexts stay
 * live at once. See the Browser hibernation rule in the workspace specification.
 */
const HIBERNATE_IDLE_MS = 5 * 60_000;
const HIBERNATE_HOT_LIMIT = 4;

/** How long a named load waits for the page it stops to report stopping. */
const STOP_LOADING_WAIT_MS = 2_000;

/**
 * How many remembered revisions one icon read may carry. A context's tab count
 * is bounded by policy, so this bounds only a window that is asking about tabs
 * it does not have — extra entries are ignored, not an error.
 */
const TAB_ICONS_KNOWN_LIMIT = 128;

/** What a hibernated tab keeps so the page can be opened again where it was. */
interface HibernatedTab {
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  /**
   * The last icon the page declared, so a sleeping tab's tile and rail still
   * show it without reopening the page. Reading icons never wakes a context.
   */
  readonly favicon?: OwnedTab["favicon"];
  readonly iconRevision: number;
}

/**
 * The one load the host itself named on this tab: an explicit `navigate`, or
 * the agent's `tab-open` with a target. Only its own top-level redirect chain
 * may inherit its admission onto this computer or its network — the agent's
 * follows any of them, the person's only the origin they typed. A renderer
 * start or a subframe never carries it.
 */
interface NamedBrowserLoad {
  readonly kind: "agent" | "person";
  /** Exact origin of the address the host was asked to open. */
  readonly origin: string | undefined;
  readonly url: string;
  started: boolean;
  refusedUrl?: string;
}

/** One page of a context. Tabs share the context's session and its guards. */
interface OwnedTab {
  readonly tabId: string;
  /**
   * The host-named load in flight on this tab, set and cleared around its
   * `loadURL`, ended early when a renderer-started navigation is admitted or
   * the main document commits.
   */
  namedLoad?: NamedBrowserLoad | undefined;
  /**
   * Set while a named load waits for this tab's previous page to stop, and
   * called when it has stopped or the tab is gone. The named load supersedes
   * that page, so a top-level move the page starts meanwhile is refused and
   * grants no site: no host load is pending yet to pre-empt it, and a
   * person's navigate has already handed them control.
   */
  stoppedLoading?: (() => void) | undefined;
  /** Exact local origin acquired by a committed named load in this live tab. */
  openedLocalOrigin?: string | undefined;
  /** Local renderer load that has not left its starting origin. */
  pageLocalRedirectOrigin?: string | undefined;
  /**
   * Where the main page's load in flight is going, from its start or last
   * redirect until it commits or fails; empty when the address could not be
   * read. A recording that starts meanwhile is held to it, since the address
   * still reads as the page before until the load commits.
   */
  mainLoadTarget?: string | undefined;
  /** In-flight popup load started by a page's `window.open`; never grants `namedLoad`. */
  pendingPopupLoad?: Promise<void> | undefined;
  /**
   * The page's declared icon and the address it came from, in memory only. An
   * address already fetched is not fetched again; a failed fetch keeps the
   * address with no image, so the globe stands and the page is not asked twice.
   */
  favicon?:
    | { readonly url: string; readonly pageOrigin: string; readonly dataUrl: string | undefined }
    | undefined;
  /**
   * The icon fetch in flight and when it began. A page chooses its icon's
   * address, so it could ask for a new one in a loop: one fetch runs per tab,
   * a newer declaration ends the older fetch, and a declaration that arrives
   * inside the minimum interval is not fetched.
   */
  faviconFetch?: { readonly controller: AbortController; readonly startedAt: number } | undefined;
  readonly view: BrowserSurfaceViewPort;
  documentRevision: number;
  /**
   * Bumped from the context's own counter each time the tab's icon state
   * changes, so the person's icon read can return only what changed.
   */
  iconRevision: number;
  /** Electron may remove the view getter before the WebContents destroyed callback. */
  readonly contents: BrowserSurfaceViewPort["webContents"];
  readonly contentsId: number | undefined;
  /** The page popup this tab captured for the person's presentation. */
  readonly popups: BrowserPagePopups;
  /**
   * The person's find on this page in flight: the request id of their latest
   * search, whose final count alone reaches their window. Cleared when the
   * search ends, so a late count from an ended search is dropped.
   */
  findRequestId?: number | undefined;
  /** The person's zoom for this tab, kept until it closes. */
  zoomFactor?: number | undefined;
  /** Ends the main-only page popup watch on this tab's debugger. */
  releasePopups: () => void;
}

interface KeyboardEditingMenu {
  readonly id: BrowserEditMenuId;
  readonly keyCode: "F10" | "ContextMenu";
  readonly target: BrowserEditableTarget;
  readonly view: BrowserSurfaceViewPort;
  readonly current: () => boolean;
  phase: "pressed" | "released" | "activating" | "opened";
}
interface OwnedSurface {
  readonly lifetime: AbortController;
  pointSelection:
    | {
        state: BrowserSurfacePointSelection;
        readonly tabId: string;
        readonly documentRevision: number;
        readonly expiresAt: number;
        readonly shellWindow: BrowserSurfaceShellWindowPort;
        readonly viewportBounds: { readonly width: number; readonly height: number };
        /** Armed for the element picker, which reads any http or https page. */
        readonly forPick: boolean;
        personInputs: number | undefined;
        /**
         * The armed page's own hover outline: one read in flight, whether one
         * shows, and the debugger the outline attached, released with the selection.
         */
        highlight: {
          reading: boolean;
          shown: boolean;
          domainsEnabled: boolean;
          attached: BrowserSurfaceViewPort["webContents"]["debugger"] | undefined;
        };
      }
    | undefined;
  pointSelectionTimer: ReturnType<typeof setTimeout> | undefined;
  selectionRelease:
    | {
        readonly tabId: string;
        readonly documentRevision: number;
        readonly shellWindow: BrowserSurfaceShellWindowPort;
      }
    | undefined;
  keyboardMenu: KeyboardEditingMenu | undefined;
  readonly pageEditMenu: BrowserPageEditMenu;
  readonly presentation: BrowserPresentation;
  readonly textComposition: BrowserTextComposition;
  readonly owner: BrowserSurfaceOwner;
  /** Replaced only to add a site the person typed; see the navigate action. */
  policy: BrowserContextPolicy;
  /** Every open tab, in the order the person opened them. */
  tabs: OwnedTab[];
  activeTabId: string;
  /**
   * Counter for tab icon revisions, shared across the context's tabs so one
   * tab's change can never collide with another's.
   */
  nextIconRevision: number;
  /**
   * Ordinal for the next tab this context opens.
   *
   * Monotonic rather than derived from the open tabs, so closing the second of
   * three tabs cannot hand a later tab an identifier the renderer still holds.
   */
  nextTabOrdinal: number;
  /**
   * Bounds the surface was last placed at, so a tab brought to the front lands
   * where the outgoing one sat. Native views are positioned in window
   * coordinates, and a tab that is only made visible has no bounds of its own.
   */
  lastBounds: BrowserSurfaceBounds | undefined;
  /**
   * Origins the person reached for themselves, kept apart from the policy's
   * allowlist. The policy says what the agent may act on and grows only by
   * approval; this grows as the person browses and is never consulted when an
   * action is authorized.
   */
  userGrantedOrigins: string[];
  credentialSubmitOrigins:
    | {
        readonly planId: string;
        readonly view: BrowserSurfaceViewPort;
        readonly origins: ReadonlyArray<string>;
        readonly expires: number;
      }
    | undefined;
  /**
   * Page loads an extension asked for that are still under way. A redirect during
   * one must not grant its destination as the person's own browsing would: the
   * extension is not the person, whoever last touched the surface.
   */
  extensionLoads: number;
  actionTail: Promise<void>;
  /** When the owning window's card last asked for a picture, and whether one is being taken. */
  previewTakenAt: number;
  previewPending: boolean;
  /** Serialized snapshot last sent to `lastPublishedWindow`, to drop redundant IPC updates. */
  lastPublishedJson: string | undefined;
  lastPublishedWindow: BrowserSurfaceShellWindowPort | undefined;
  /**
   * The person's embedded input in arrival order. It is separate from the
   * agent's action queue so the person's keys and releases never wait behind
   * an agent action.
   */
  humanInputTail: Promise<void>;
  control: BrowserSurfaceState["control"];
  /** The page holding the person's keyboard, if one of this context's does. */
  focusedContents?: object | undefined;
  /**
   * True while a navigation the person started from the address bar loads.
   * What it may download and what its answer may report follow this; which
   * hops its load may follow is the tab's `namedLoad`, kept with the tab so
   * no page-started move can borrow it.
   */
  personNavigation: boolean;
  /** Remote owner input never turns delayed page navigation into a local person's origin grant. */
  ownerNavigationRestricted: boolean;
  shellWindow: BrowserSurfaceShellWindowPort | undefined;
  /**
   * What the context's pages reported since the last diagnostics read. Bounded
   * on write, oldest first out, so a page that logs in a loop cannot grow this
   * while the agent looks elsewhere.
   */
  /** Dialogs answered during an action that then failed, owed to the next answer. */
  unreportedDialogs: DialogReport[];
  /** One-shot dialog answer armed by an explicit `dialog` action for the next dialog. */
  armedDialogAnswer: BrowserDialogAnswer | undefined;
  consoleErrors: Array<{ text: string; url?: string; seq: number }>;
  consoleWarnings: Array<{ text: string; url?: string; seq: number }>;
  failedRequests: Array<{ url: string; method?: string; failure: string; seq: number }>;
  httpErrors: Array<{ url: string; method?: string; status: number; seq: number }>;
  /** The last diagnostic entry's number; every kind shares the count. */
  diagnosticSeq: number;
  /** The files this context's agent actions made it hold. */
  readonly downloads: DesktopDownloadHold;
  /** How many keys and clicks the person put into the page. */
  personInputs: number;
  /** `personInputs` as of the start of the agent's last snapshot or navigation. */
  snapshotPersonInputs: number;
  /**
   * When the person's presentation last delivered a key or button press. A
   * select list or link menu is offered only right after one, so an agent's
   * click never opens a menu in front of the person.
   */
  lastHumanPress: number;
  /** Queued or direct actions running on this context right now. */
  inFlight: number;
  /** When the last action on this context ended, for idle hibernation. */
  lastUsedAt: number;
  /** The tabs of a context whose renderers were given up, until it is used again. */
  hibernated: ReadonlyArray<HibernatedTab> | undefined;
  /** The reopening of a hibernated context, shared by callers that arrive together. */
  waking: Promise<void> | undefined;
  /** The agent's recording of one tab, between `record-start` and `record-stop`. */
  recording?: SurfaceRecording | undefined;
  /** A recording between `record-start` and its registration as `recording`. */
  recordingStart?: RecordingStart | undefined;
}

/**
 * A recording still starting: the encoder and the screencast are being set up
 * and nothing is registered yet, so a load that leaves the approval is noted
 * here and applied the moment it is.
 */
interface RecordingStart {
  readonly tab: OwnedTab;
  readonly checksFrames: boolean;
  leftApproval: boolean;
}

/**
 * One recording: the tab's own screencast, read on the agent's debugger
 * attachment, which the recording keeps between actions as an emulation does.
 */
interface SurfaceRecording {
  /** The tab the recording started on, and the only one it shows. */
  readonly tab: OwnedTab;
  /** When frame collection stopped, if it has; see `endCollection`. */
  readonly ended: () => RecordingEnd | undefined;
  /**
   * Note that frame collection stopped, for whatever reason: a bound, another
   * tab in front, a resize, or the call's own stop. The recorded tab's address
   * and title are read now, so a recording cut short is not labelled with a
   * page the tab moved to after its last frame. The first end wins.
   */
  readonly endCollection: (atMs: number, reason?: RecordingCut) => RecordingEnd;
  readonly client: BrowserSurfaceViewPort["webContents"]["debugger"];
  readonly frames: BrowserRecordingFrames;
  readonly video: BrowserRecordingVideo;
  /** Closes the encoder page. */
  readonly closeEncoder: () => void;
  readonly listener: SurfaceProtocolListener;
  /** Settles once every frame that arrived so far has been looked at. */
  readonly settled: () => Promise<void>;
  /** Stop waiting for a first frame: the recording is ending. */
  readonly stopWaiting: () => void;
  /** Tells the host the recording stopped on its own, before its stop. */
  readonly endedEarly: (reason: BrowserRecordingTruncation) => void;
  /** Started under Strict: each frame is checked, and leaving the approval ends it. */
  readonly checksFrames: boolean;
}

/** How long starting a recording waits for the page's first frame. */
const FIRST_FRAME_WAIT_MS = 2_000;

/**
 * Why the host itself cut a recording short. A resize is one: the frames would
 * see it only in a frame of the new size, which the page may paint only after
 * the call moved on to another page, or never before the stop.
 */
type RecordingCut = "tab-changed" | "viewport-changed" | "unapproved-page";

interface RecordingEnd extends RecordedTabFacts {
  readonly atMs: number;
  /** A reason only the host can see; a bound's own reason is already in the frames. */
  readonly reason?: RecordingCut;
}

/**
 * The page tried to move to an origin outside the context allowlist, typically
 * a redirect such as example.com → www.example.com. Carries the refused URL so
 * the broker can report it instead of a generic operation failure.
 */
export class BrowserNavigationBlockedError extends Error {
  readonly url: string;
  constructor(url: string) {
    super(`Navigation to ${url} is outside the browser context allowlist.`);
    this.name = "BrowserNavigationBlockedError";
    this.url = url;
  }
}

/**
 * The element a snapshot ref named is gone or is no longer the element the
 * snapshot described, so the action was refused before it touched the page.
 */
/** A wait ran out its time; the message names the conditions that never held. */
export class BrowserWaitTimedOutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrowserWaitTimedOutError";
  }
}

export class BrowserTargetStaleError extends Error {
  constructor() {
    super("The element behind that ref changed since the snapshot.");
    this.name = "BrowserTargetStaleError";
  }
}

/**
 * The page cannot be recorded: its debugger is someone else's (developer
 * tools), or the view offers no protocol events to take frames from.
 */
export class BrowserRecordingUnavailableError extends Error {
  constructor() {
    super("This Browser cannot record the page.");
    this.name = "BrowserRecordingUnavailableError";
  }
}

/** The actions after which the page is given a moment to settle before it is read. */
const SETTLING_ACTIONS: ReadonlySet<string> = new Set([
  "navigate",
  "click",
  "type",
  "press",
  "scroll",
  "hover",
  "select",
  "drag",
  "upload",
  "resize",
  "page-tool-call",
]);

/** What the server asks a page to do; it carries no authority of its own. */
export type BrowserSurfaceAction = Pick<BrowserActionRequest, "kind"> &
  Partial<
    Pick<
      BrowserActionRequest,
      | "target"
      | "value"
      | "point"
      | "deltaX"
      | "deltaY"
      | "include"
      | "destination"
      | "files"
      | "tabId"
      | "waitFor"
      | "viewport"
      | "deviceScaleFactor"
      | "mobile"
      | "touch"
      | "colorScheme"
      | "diagnosticsSince"
      | "diagnosticsWarnings"
      | "auditKind"
      | "dialog"
      | "pageTool"
      | "button"
      | "clickCount"
      | "pixelPoint"
      | "clear"
      | "values"
    >
  > & {
    /**
     * Set by the server for an action of the agent tool while the person's
     * "Let agents download files" switch is on: a download the page starts
     * while the action runs is held for the agent.
     */
    readonly downloads?: "hold";
    /** The person's limits for the downloads this action holds; absent, the defaults. */
    readonly downloadLimits?: BrowserTransferLimits;
    /** The role and name a snapshot ref recorded; the target must still match. */
    readonly expected?: { readonly role: string; readonly name: string; readonly url: string };
    /** The same for a drag's drop target. */
    readonly destinationExpected?: {
      readonly role: string;
      readonly name: string;
      readonly url: string;
    };
    /**
     * Set by the server only on a `navigate` a person started from the address
     * bar of a window of this computer. It is the person's browsing, as a link
     * they click is: its redirects are followed, and a site it reaches outside
     * the allowlist is one only the person's view shows. Typing an address
     * that moved to another site stopped on a refusal written for the agent
     * until 2026-11-17.
     */
    readonly startedBy?: "person";
    /**
     * Set by the server only on a `record-start`: the frame rate the person
     * set, and whether the thread is under Strict, where each frame is
     * checked for a credential field and an approved origin.
     */
    readonly recording?: {
      readonly frameRate: BrowserRecordingFrameRate;
      readonly maxBytes?: number;
      readonly checksFrames: boolean;
      /** Names this recording in the report that it stopped on its own. */
      readonly id?: string;
    };
  };

export interface BrowserSurfaceRuntimeObservation {
  readonly url?: string;
  readonly title?: string;
  readonly contentHash?: string;
  readonly extractedText?: string;
  /** Only a snapshot read fills these: the outline, and what each ref names. */
  readonly snapshot?: string;
  readonly snapshotRefs?: ReadonlyArray<BrowserPageSnapshotRef>;
  readonly dialogs?: ReadonlyArray<DialogReport>;
  /** Downloads the page started during an action that allowed them. */
  readonly downloads?: ReadonlyArray<BrowserDownloadReport>;
  /** Only a tab action fills this, with the ids the agent knows tabs by. */
  readonly tabs?: ReadonlyArray<{
    readonly tabId: string;
    readonly url?: string;
    readonly title?: string;
    readonly active: boolean;
  }>;
  /** True when the action switched the context's active tab (for example, adopting a popup). */
  readonly tabChanged?: boolean;
  readonly screenshotDataUrl?: string;
  /** Only a peek fills this: the page's icon, for the person's tab strip, never an agent. */
  readonly faviconDataUrl?: string;
  readonly viewport?: { readonly width: number; readonly height: number };
  /** Only a resize fills this: what the page reports about its device now. */
  readonly emulation?: BrowserEmulationReport;
  /** Only an observe-diagnostics read fills these, after the read's cursor. */
  readonly consoleErrors?: ReadonlyArray<{
    readonly text: string;
    readonly url?: string;
    readonly seq?: number;
  }>;
  readonly consoleWarnings?: ReadonlyArray<{
    readonly text: string;
    readonly url?: string;
    readonly seq?: number;
  }>;
  readonly httpErrors?: ReadonlyArray<{
    readonly url: string;
    readonly method?: string;
    readonly status: number;
    readonly seq?: number;
  }>;
  readonly diagnosticsCursor?: number;
  readonly failedRequests?: ReadonlyArray<{
    readonly url: string;
    readonly method?: string;
    readonly failure: string;
  }>;
  /** Only an audit fills this: what the fixed reader measured; the server shapes it. */
  readonly audit?: BrowserPageAuditReading;
  /** Only a `page-tools` read fills this: the page's declaration; the server bounds it. */
  readonly pageTools?: unknown;
  /** Only a `page-tool-call` fills this: what the call did in the page. */
  readonly pageToolCall?: BrowserPageToolsResult;
  /** Only a `record-stop` fills this: the recording that ended, as the server reads it. */
  readonly recording?:
    | {
        readonly status: "recorded";
        readonly dataUrl: string;
        readonly frames: number;
        readonly durationMs: number;
        readonly truncated?: BrowserRecordingTruncation;
        /** The recorded tab's address and title when the recording stopped. */
        readonly url?: string;
        readonly title?: string;
        /** A `data:image/jpeg` thumbnail of the first frame kept, when one was drawn. */
        readonly poster?: string;
      }
    | { readonly status: "withheld" }
    | { readonly status: "empty" };
}

const ISOLATED_WORLD_ID = 1_001;

/**
 * How many origins one context remembers the person having visited.
 *
 * A research session wanders; the oldest grant is given up rather than letting
 * the set grow without end. Nothing here reaches the agent, so the bound costs
 * a re-grant on revisit and nothing else.
 */
const MAX_USER_GRANTED_ORIGINS = 128;

/** The actions that put a key or a click into the page; see the server's guard. */
const PERSON_GUARDED_ACTIONS: ReadonlySet<string> = new Set([
  "click",
  "type",
  "press",
  "hover",
  "select",
  "drag",
  "upload",
]);

/**
 * Whether an input event is a key or a click that can change a field or press
 * a control. A pointer moving over the page, a key coming up, and the page
 * scrolling change nothing the agent's refs name.
 */
function isPersonInput(input: unknown): boolean {
  if (typeof input !== "object" || input === null || !("type" in input)) return true;
  return input.type === "keyDown" || input.type === "char" || input.type === "mouseDown";
}

export function createBrowserSurfaceHost(options: BrowserSurfaceHostOptions) {
  const surfaces = new Map<string, OwnedSurface>();
  const surfaceByWebContents = new Map<number, OwnedSurface>();
  const guardedSessions = new WeakSet<object>();
  const forgetWebContents = (tab: OwnedTab): void => {
    const id = tab.contentsId;
    if (id !== undefined) surfaceByWebContents.delete(id);
  };
  const goneListeners = new Set<(contextId: string) => void>();
  const personInputListeners = new Set<(contextId: string) => void>();
  const pairedControlReclaimedListeners = new Set<(contextId: string) => void>();
  const recordingEndedListeners = new Set<
    (contextId: string, reason: BrowserRecordingTruncation, recordingId: string | undefined) => void
  >();
  const recordingEnded = (
    contextId: string,
    reason: BrowserRecordingTruncation,
    recordingId: string | undefined,
  ) => {
    for (const listener of recordingEndedListeners) {
      try {
        listener(contextId, reason, recordingId);
      } catch {
        /* The recording stays ended if one observer fails. */
      }
    }
  };
  const pairedDialogsOpen = new WeakSet<BrowserSurfaceViewPort>();
  const stateChannel = options.stateChannel ?? DESKTOP_IPC_CHANNELS.browserSurfaceState;
  const persistentOwner = createPersistentBrowserOwner({
    exists: (contextId) => surfaces.has(contextId),
    open: async (contextId, policy, owner) => createContext({ contextId, policy, owner }),
    close: async (contextId) => {
      await closeContext(contextId);
      for (const listener of goneListeners) listener(String(contextId));
    },
    afterSweep: () => hibernateIdle(),
  });
  const embeddedOwner = (owner: BrowserSurfaceOwner) =>
    owner.kind !== "execution" && options.isEmbeddedOwner?.(owner.windowId) === true;
  const ownerAvailable = (owner: BrowserSurfaceOwner) =>
    owner.kind === "execution"
      ? persistentOwner.admits(owner)
      : options.isOwnerWindowAvailable?.(owner.windowId) !== false;

  const pageScripts = new BrowserPageScript();
  const scriptHolds = new WeakMap<OwnedSurface, object>();
  const scriptEpochs = new WeakMap<OwnedSurface, number>();
  const scriptGenerations = new WeakMap<BrowserSurfaceViewPort, number>();
  const scriptWorlds = new WeakMap<
    BrowserSurfaceViewPort,
    {
      readonly contexts: Map<number, { readonly uniqueId: string; readonly document: object }>;
      readonly mainWorlds: Map<string, { readonly uniqueId: string; readonly document: object }>;
      readonly worlds: Map<string, { readonly uniqueId: string; readonly document: object }>;
      readonly contents: BrowserSurfaceViewPort["webContents"];
      readonly client: BrowserSurfaceViewPort["webContents"]["debugger"];
      readonly listener: SurfaceProtocolListener;
    }
  >();
  const scriptPlanMainWorld = new Map<string, boolean>();
  const pairedControls = new BrowserPairedControl({
    onReclaim: (contextId) => {
      for (const listener of pairedControlReclaimedListeners) {
        try {
          listener(contextId);
        } catch {
          /* Reclaim stays recorded if one observer fails. */
        }
      }
    },
    page: (command) => {
      const owned = surfaces.get(command.contextId);
      if (
        owned === undefined ||
        owned.owner.windowId !== command.owner.windowId ||
        String(owned.owner.threadId) !== String(command.owner.threadId) ||
        owned.tabs.length === 0
      )
        return undefined;
      const view = contentsView(owned);
      const tab = owned.tabs.find((entry) => entry.view === view);
      const contents = tab?.contents;
      if (contents === undefined || contents.isDestroyed()) return undefined;
      const origin = originOf(contents.getURL());
      if (origin === undefined || !originAllowed(contents.getURL(), owned.policy.allowedOrigins))
        return undefined;
      const actualWidth = Math.max(1, Math.round(owned.lastBounds?.width ?? 1280));
      const actualHeight = Math.max(1, Math.round(owned.lastBounds?.height ?? 800));
      const width = Math.min(1920, actualWidth);
      const height = Math.min(1200, actualHeight);
      const documentRevision = scriptGenerations.get(view) ?? 0;
      const originPolicyVersion = createHash("sha256")
        .update(JSON.stringify(owned.policy.allowedOrigins))
        .digest("hex")
        .slice(0, 32);
      const documentVersion = Schema.decodeUnknownSync(PairedBrowserDocumentVersion)(
        createHash("sha256")
          .update(
            JSON.stringify([
              command.contextId,
              owned.activeTabId,
              contents.id,
              documentRevision,
              contents.getURL(),
            ]),
          )
          .digest("hex"),
      );
      let privateCustody = scriptHolds.has(owned);
      if (!privateCustody) {
        try {
          credentialFill.observation(owned)();
        } catch {
          privateCustody = true;
        }
      }
      const nativePromptOpen = pairedDialogsOpen.has(view);
      return {
        identity: owned,
        contextId: String(command.contextId),
        target: {
          tabId: owned.activeTabId,
          documentVersion,
          origin,
          originPolicyVersion,
          viewport: { width, height },
          devicePixelRatio: 1,
        },
        inputViewport: { width: actualWidth, height: actualHeight },
        personInputs: owned.personInputs,
        privateCustody,
        nativePromptOpen,
        capture: () => contents.capturePage(),
        observe: () => privateObservation(owned),
        startFileChooserInterception: (onChooser) => {
          const client = contents.debugger;
          if (contents.isDestroyed()) return () => undefined;
          let attachedByUs = false;
          if (!client.isAttached()) {
            try {
              client.attach("1.3");
              agentDebuggers.add(client);
              attachedByUs = true;
            } catch {
              return () => undefined;
            }
          }
          const listener: SurfaceProtocolListener = (_event, method, params, sessionId) => {
            if (method === "Page.javascriptDialogOpening") {
              pairedDialogsOpen.add(view);
              return;
            }
            if (method === "Page.javascriptDialogClosed") {
              pairedDialogsOpen.delete(view);
              return;
            }
            if (method !== "Page.fileChooserOpened") return;
            const opened = (params ?? {}) as {
              readonly mode?: unknown;
              readonly backendNodeId?: unknown;
              readonly accept?: unknown;
            };
            const node = opened.backendNodeId;
            if (typeof node !== "number" || !Number.isInteger(node)) return;
            const accept = Array.isArray(opened.accept)
              ? opened.accept.filter((item): item is string => typeof item === "string")
              : [];
            onChooser({
              accept,
              multiple: opened.mode === "selectMultiple",
              resolve: async (paths) => {
                if (contents.isDestroyed() || surfaces.get(command.contextId) !== owned) {
                  return false;
                }
                await client.sendCommand(
                  "DOM.setFileInputFiles",
                  { files: [...paths], backendNodeId: node },
                  sessionId,
                );
                owned.personInputs += 1;
                owned.control = "user";
                return true;
              },
            });
          };
          client.on?.("message", listener);
          void client.sendCommand("Page.enable").catch(() => undefined);
          void client
            .sendCommand("Page.setInterceptFileChooserDialog", { enabled: true })
            .catch(() => undefined);
          return () => {
            client.removeListener?.("message", listener);
            pairedDialogsOpen.delete(view);
            if (!contents.isDestroyed() && !humanDebuggers.has(client) && client.isAttached()) {
              void client
                .sendCommand("Page.setInterceptFileChooserDialog", { enabled: false })
                .catch(() => undefined);
              if (
                attachedByUs &&
                !emulationOf(client).held &&
                (agentDialogGuards.get(client) ?? 0) === 0
              ) {
                detachAgentDebugger(client);
              }
            }
          };
        },
        input: async (events, viewportWidth, viewportHeight, canContinue) => {
          const check = privateObservation(owned);
          const current = () => {
            check();
            if (
              surfaces.get(command.contextId) !== owned ||
              owned.tabs.length === 0 ||
              contentsView(owned) !== view ||
              contents.isDestroyed() ||
              !pairedControls.active(owned)
            )
              throw new Error("Paired Browser target changed before input.");
          };
          await withDebugger(view, async (send) => {
            current();
            owned.personInputs += 1;
            for (const listener of personInputListeners) listener(String(command.contextId));
            owned.control = "user";
            const cancelTouch = async () => {
              const client = contents.debugger;
              if (!contents.isDestroyed() && client.isAttached() && agentDebuggers.has(client))
                await send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
            };
            const toPoint = (nx: number, ny: number) => ({
              x: Math.min(viewportWidth - 1, Math.max(0, Math.floor(nx * viewportWidth))),
              y: Math.min(viewportHeight - 1, Math.max(0, Math.floor(ny * viewportHeight))),
            });
            try {
              for (const event of events) {
                current();
                if (!canContinue()) throw new Error("Paired Browser hold changed during input.");
                await dispatchPairedInputEvent(
                  send,
                  contents.insertText === undefined
                    ? undefined
                    : (text) => contents.insertText?.(text) ?? Promise.resolve(),
                  event,
                  toPoint,
                  canContinue,
                );
              }
            } catch (error) {
              await cancelTouch().catch(() => undefined);
              throw error;
            }
          });
        },
      };
    },
  });
  const retireScriptView = (view: BrowserSurfaceViewPort) => {
    const state = scriptWorlds.get(view);
    if (state === undefined || !state.contents.isDestroyed()) return;
    state.client.removeListener?.("message", state.listener);
    for (const world of state.worlds.values()) pageScripts.documentDestroyed(world.document);
    scriptWorlds.delete(view);
  };
  const watchScriptWorld = (view: BrowserSurfaceViewPort) => {
    let state = scriptWorlds.get(view);
    if (state !== undefined) return state;
    const contexts = new Map<number, { readonly uniqueId: string; readonly document: object }>();
    const mainWorlds = new Map<string, { readonly uniqueId: string; readonly document: object }>();
    const worlds = new Map<string, { readonly uniqueId: string; readonly document: object }>();
    const listener: SurfaceProtocolListener = (_event, method, params) => {
      if (!scriptRecord(params)) return;
      if (method === "Runtime.executionContextCreated" && scriptRecord(params.context)) {
        const context = params.context;
        if (typeof context.id !== "number" || typeof context.uniqueId !== "string") return;
        const aux = scriptRecord(context.auxData) ? context.auxData : undefined;
        const isMain = aux?.isDefault === true && typeof aux.frameId === "string";
        if (context.name !== "octant-page-scripts" && !isMain) return;
        const known = worlds.get(context.uniqueId);
        if (known === undefined && worlds.size >= 32) return;
        const world = known ?? { uniqueId: context.uniqueId, document: {} };
        worlds.set(context.uniqueId, world);
        for (const [id, previous] of contexts) if (previous === world) contexts.delete(id);
        contexts.set(context.id, world);
        if (isMain && typeof aux.frameId === "string") mainWorlds.set(aux.frameId, world);
      }
      if (
        method === "Runtime.executionContextDestroyed" &&
        typeof params.executionContextUniqueId === "string"
      ) {
        const world = worlds.get(params.executionContextUniqueId);
        if (world === undefined) return;
        pageScripts.documentDestroyed(world.document);
        worlds.delete(world.uniqueId);
        for (const [id, known] of contexts) if (known === world) contexts.delete(id);
        for (const [frameId, known] of mainWorlds) if (known === world) mainWorlds.delete(frameId);
      }
    };
    const contents = view.webContents;
    state = { contexts, mainWorlds, worlds, listener, contents, client: contents.debugger };
    scriptWorlds.set(view, state);
    state.client.on?.("message", listener);
    return state;
  };
  const credentialFill = new BrowserCredentialFill({
    page: (contextId, owner) => {
      const owned = surfaces.get(contextId);
      if (
        owned === undefined ||
        scriptHolds.has(owned) ||
        owned.owner.windowId !== owner.windowId ||
        String(owned.owner.threadId) !== String(owner.threadId) ||
        !ownerAvailable(owner) ||
        owned.tabs.length === 0
      )
        return undefined;
      return {
        identity: owned,
        generation: owned.personInputs,
        owner: owned.owner,
        profile: owned.policy.profile ?? { kind: "private" },
        view: contentsView(owned),
      };
    },
    execute: (view, code) => execute(view, code, true),
  });

  const privateObservation = (owned: OwnedSurface) => {
    const fill = credentialFill.observation(owned);
    const epoch = scriptEpochs.get(owned) ?? 0;
    const check = () => {
      fill();
      if (scriptHolds.has(owned) || (scriptEpochs.get(owned) ?? 0) !== epoch)
        throw new Error("Browser page script holds agent observations.");
    };
    check();
    return check;
  };
  const observation = (owned: OwnedSurface) => {
    if (owned.owner.kind === "execution" && !persistentOwner.admits(owned.owner))
      throw new Error("Browser execution owner is no longer available.");
    const privateCheck = privateObservation(owned);
    const pairedCheck = pairedControls.observation(owned);
    return () => {
      if (owned.owner.kind === "execution" && !persistentOwner.admits(owned.owner))
        throw new Error("Browser execution owner is no longer available.");
      privateCheck();
      pairedCheck();
    };
  };
  const scriptOwnerKey = (command: BrowserPageScriptNativeCommand) =>
    JSON.stringify([command.contextId, command.owner.windowId, command.owner.threadId]);
  const runPageScript = async (
    command: BrowserPageScriptNativeCommand,
    signal: AbortSignal,
  ): Promise<BrowserPageScriptPreparation> => {
    const ownerKey = scriptOwnerKey(command);
    if (command.operation === "cancel") {
      scriptPlanMainWorld.delete(String(command.planId));
      return pageScripts.cancel(command.planId, ownerKey);
    }
    const owned = surfaces.get(command.contextId);
    if (
      owned === undefined ||
      owned.owner.windowId !== command.owner.windowId ||
      String(owned.owner.threadId) !== String(command.owner.threadId) ||
      !ownerAvailable(owned.owner)
    )
      return { status: "refused", effect: "none", reason: "stale" };
    return queueSurfaceAction(owned, async () => {
      const view = contentsView(owned);
      const contents = owned.tabs.find((tab) => tab.view === view)?.contents;
      if (contents === undefined) return { status: "refused", effect: "none", reason: "stale" };
      const inputs = owned.personInputs;
      const generation = scriptGenerations.get(view) ?? 0;
      // The server's expected address comes from an observation, which drops the
      // fragment and redacts sensitive query values; comparing it to the raw address
      // refused every hash-routed page. Compare like with like, then hold the raw
      // address so any later change still refuses the script.
      if (command.operation === "prepare" && observedUrl(contents) !== command.expectedUrl)
        return { status: "refused", effect: "none", reason: "stale" };
      const expectedUrl = contents.getURL();
      const current = () =>
        surfaces.get(command.contextId) === owned &&
        ownerAvailable(owned.owner) &&
        !contents.isDestroyed() &&
        contentsView(owned) === view &&
        (scriptGenerations.get(view) ?? 0) === generation &&
        owned.personInputs === inputs &&
        owned.personInputs <= owned.snapshotPersonInputs &&
        contents.getURL() === expectedUrl &&
        originAllowed(expectedUrl, owned.policy.allowedOrigins) &&
        !signal.aborted;
      if (!current()) return { status: "refused", effect: "none", reason: "stale" };
      return withDebugger(view, async (send) => {
        if (view.webContents.debugger.on === undefined)
          return { status: "refused", effect: "none", reason: "unavailable" };
        const state = watchScriptWorld(view);
        await send("Runtime.enable");
        // Detachment may hide destruction events. Keep unknown old worlds and refuse at the cap.
        if (state.worlds.size >= 32)
          return { status: "refused", effect: "none", reason: "unavailable" };
        if (command.requiresClearPage === true) {
          const document = await send("DOM.getDocument", { depth: -1, pierce: true });
          if (!scriptPageIsClear(document) || !current())
            return { status: "refused", effect: "none", reason: "credential-or-frame-protected" };
        }
        const tree = await send("Page.getFrameTree");
        if (
          !scriptRecord(tree) ||
          !scriptRecord(tree.frameTree) ||
          !scriptRecord(tree.frameTree.frame) ||
          typeof tree.frameTree.frame.id !== "string" ||
          !current()
        )
          return { status: "refused", effect: "none", reason: "stale" };
        const wantsMainWorld =
          command.operation === "prepare"
            ? command.mainWorld === true && command.requiresClearPage !== true
            : scriptPlanMainWorld.get(String(command.planId)) === true &&
              command.requiresClearPage !== true;
        const frameId = tree.frameTree.frame.id;
        let world: { readonly uniqueId: string; readonly document: object } | undefined;
        if (wantsMainWorld) {
          world = state.mainWorlds.get(frameId);
          if (world === undefined) {
            await send("Runtime.disable").catch(() => undefined);
            await send("Runtime.enable");
            world = state.mainWorlds.get(frameId);
          }
        } else {
          const created = await send("Page.createIsolatedWorld", {
            frameId,
            worldName: "octant-page-scripts",
            grantUniveralAccess: false,
          });
          world =
            scriptRecord(created) && typeof created.executionContextId === "number"
              ? state.contexts.get(created.executionContextId)
              : undefined;
        }
        if (world === undefined || !current())
          return { status: "refused", effect: "none", reason: "stale" };
        const target: PageScriptTarget = {
          document: world.document,
          uniqueContextId: world.uniqueId,
          send,
          current: () => current() && state.worlds.get(world.uniqueId) === world,
          reserve: () => {
            try {
              credentialFill.observation(owned)();
            } catch {
              return undefined;
            }
            if (!current() || scriptHolds.has(owned) || pairedControls.holdsPage(owned))
              return undefined;
            const hold = {};
            scriptHolds.set(owned, hold);
            scriptEpochs.set(owned, (scriptEpochs.get(owned) ?? 0) + 1);
            owned.control = "agent";
            publish(command.contextId, owned);
            return () => {
              if (scriptHolds.get(owned) !== hold) return;
              scriptHolds.delete(owned);
              if (owned.control === "agent") owned.control = "idle";
              if (
                !contents.isDestroyed() &&
                surfaces.get(command.contextId) === owned &&
                owned.tabs.length > 0
              )
                publish(command.contextId, owned);
            };
          },
        };
        if (command.operation === "prepare") {
          const prepared = await pageScripts.prepare(target, command.source, ownerKey, signal, {
            ...(command.awaitPromise === undefined ? {} : { awaitPromise: command.awaitPromise }),
            ...(command.timeoutMs === undefined ? {} : { timeoutMs: command.timeoutMs }),
          });
          if (prepared.status === "prepared" && wantsMainWorld) {
            scriptPlanMainWorld.set(String(prepared.planId), true);
          }
          return prepared;
        }
        scriptPlanMainWorld.delete(String(command.planId));
        return pageScripts.execute(command.planId, target, ownerKey, signal);
      });
    });
  };

  const clearPointSelection = (owned: OwnedSurface): boolean => {
    if (owned.pointSelectionTimer !== undefined) clearTimeout(owned.pointSelectionTimer);
    owned.pointSelectionTimer = undefined;
    const ended = owned.pointSelection;
    owned.pointSelection = undefined;
    const attached = ended?.highlight.attached;
    // Detaching drops the outline with the attachment. It waits behind any
    // surface action, so a read or agent step reusing it is never cut off.
    if (attached !== undefined)
      void queueSurfaceAction(owned, async () => {
        if (owned.pointSelection?.highlight.attached !== attached) detachAgentDebugger(attached);
      }).catch(() => undefined);
    else if (ended?.highlight.shown === true) {
      const client = owned.tabs.find((tab) => tab.tabId === ended.tabId)?.contents.debugger;
      if (client?.isAttached() === true && agentDebuggers.has(client))
        void client.sendCommand("Overlay.hideHighlight").catch(() => undefined);
    }
    return ended !== undefined;
  };

  // While pointing is armed the person sees which element a click would pick:
  // the page's own inspector outline follows the pointer. It is drawn by the
  // browser over the page, never injected into it, and only on a debugger the
  // host holds; one someone else attached (developer tools) gets no outline.
  // One read is in flight at a time, so a fast pointer costs at most one
  // lookup per protocol round trip.
  const highlightPointed = (
    owned: OwnedSurface,
    view: BrowserSurfaceViewPort,
    x: number,
    y: number,
  ): void => {
    const selection = owned.pointSelection;
    const client = view.webContents.debugger;
    if (
      selection?.state.status !== "armed" ||
      selection.highlight.reading ||
      view.webContents.isDestroyed() ||
      (client.isAttached() && !agentDebuggers.has(client))
    )
      return;
    if (!client.isAttached()) {
      try {
        client.attach("1.3");
      } catch {
        return;
      }
      agentDebuggers.add(client);
      selection.highlight.attached = client;
      selection.highlight.domainsEnabled = false;
    }
    selection.highlight.reading = true;
    const armed = () => owned.pointSelection === selection && selection.state.status === "armed";
    void (async () => {
      try {
        if (!selection.highlight.domainsEnabled) {
          await client.sendCommand("DOM.enable");
          await client.sendCommand("Overlay.enable");
          selection.highlight.domainsEnabled = true;
        }
        const point = pagePointOf(view, x, y);
        const hit = await client.sendCommand("DOM.getNodeForLocation", {
          x: Math.floor(point.x),
          y: Math.floor(point.y),
          includeUserAgentShadowDOM: false,
          ignorePointerEventsNone: false,
        });
        const backendNodeId =
          typeof hit === "object" && hit !== null && "backendNodeId" in hit
            ? hit.backendNodeId
            : undefined;
        if (!armed() || typeof backendNodeId !== "number") return;
        await client.sendCommand("Overlay.highlightNode", {
          backendNodeId,
          highlightConfig: {
            showInfo: true,
            contentColor: { r: 64, g: 132, b: 255, a: 0.22 },
            borderColor: { r: 64, g: 132, b: 255, a: 0.9 },
          },
        });
        if (armed()) selection.highlight.shown = true;
        else void client.sendCommand("Overlay.hideHighlight").catch(() => undefined);
      } catch {
        selection.highlight.domainsEnabled = false;
        /* The outline is a courtesy; picking still works without it. */
      } finally {
        selection.highlight.reading = false;
      }
    })();
  };

  const surface = (contextId: string): OwnedSurface => {
    const owned = surfaces.get(contextId);
    if (owned === undefined) throw new Error("Octant Browser context is unknown.");
    return owned;
  };

  const publish = (contextId: string, owned: OwnedSurface): void => {
    if (owned.shellWindow === undefined || owned.shellWindow.isDestroyed()) return;
    const state = readState(contextId, owned);
    const serialized = JSON.stringify(state);
    if (owned.lastPublishedWindow === owned.shellWindow && owned.lastPublishedJson === serialized) {
      return;
    }
    owned.lastPublishedWindow = owned.shellWindow;
    owned.lastPublishedJson = serialized;
    owned.shellWindow.webContents.send(stateChannel, state);
  };

  /**
   * Step the zoom of the page in front. It waits its turn behind an agent
   * action in flight, so an action never measures a page at one zoom and
   * acts on it at another; the agent then sees and acts on the zoomed page.
   */
  const zoomPage = (contextId: string, owned: OwnedSurface, step: BrowserZoomStep) =>
    queueSurfaceAction(owned, async () => {
      if (surfaces.get(contextId) !== owned || owned.hibernated !== undefined) return;
      const tab = activeTab(owned);
      const contents = tab.contents;
      if (tab.view.human !== undefined || contents.isDestroyed()) return;
      tab.zoomFactor = nextBrowserZoom(contents.getZoomFactor?.() ?? 1, step);
      contents.setZoomFactor?.(tab.zoomFactor);
      publish(contextId, owned);
    });

  const closeEditingMenu = (owned: OwnedSurface): void => {
    owned.keyboardMenu = undefined;
    owned.pageEditMenu.close();
  };

  const markGone = (contextId: string, owned: OwnedSurface): void => {
    if (surfaces.get(contextId) !== owned) return;
    clearPointSelection(owned);
    owned.lifetime.abort();
    pairedControls.reclaim(owned);
    credentialFill.forget(owned);
    surfaces.delete(contextId);
    void owned.textComposition.close();
    closeEditingMenu(owned);
    owned.presentation.close();
    dropRecording(owned);
    // Emptied before anything is closed: closing a page can report the page
    // gone, and a report that arrives while this list is still being walked
    // would take a tab out from under the walk.
    const closing = owned.tabs;
    owned.tabs = [];
    for (const tab of closing) {
      tab.faviconFetch?.controller.abort();
      tab.faviconFetch = undefined;
      tab.view.setVisible(false);
      owned.shellWindow?.contentView.removeChildView(tab.view);
      tab.releasePopups();
      forgetWebContents(tab);
      closeSurfaceView(tab.view, tab.contents);
    }
    owned.shellWindow = undefined;
    void owned.downloads.dispose();
    // The server forgets its lease mapping when it learns the context is gone,
    // so the native reservation must end here or it outlives the page until
    // grant expiry and refuses a replacement for the same execution.
    persistentOwner.contextEnded(contextId);
    for (const listener of goneListeners) {
      try {
        listener(contextId);
      } catch {
        /* Cleanup must reach every owner. */
      }
    }
  };

  // The host alone decides when a search ends, so the window's count can
  // never outlive it: the window is told whenever the tab in front loses one.
  const endPersonFind = (owned: OwnedSurface, tab: OwnedTab): void => {
    if (
      !endFind(tab) ||
      tab.tabId !== owned.activeTabId ||
      owned.owner.kind === "execution" ||
      owned.shellWindow === undefined ||
      owned.shellWindow.isDestroyed()
    )
      return;
    const contextId = [...surfaces].find(([, candidate]) => candidate === owned)?.[0];
    if (contextId === undefined) return;
    owned.shellWindow.webContents.send(DESKTOP_IPC_CHANNELS.browserSurfaceFindEvent, {
      contextId,
      kind: "ended",
    });
  };

  /**
   * Bring one tab to the front of its context.
   *
   * Native views are siblings placed by absolute window bounds, so the ones
   * behind are not merely hidden but taken out of the window: an invisible
   * child view still occupies the same rectangle and still receives the
   * window's attention. The incoming tab is given the bounds the outgoing one
   * held, because a view that has only ever been created has none.
   */
  const showTab = (owned: OwnedSurface, incoming: OwnedTab): void => {
    clearPointSelection(owned);
    leaveRecordedTab(owned, incoming);
    for (const tab of owned.tabs) {
      if (tab === incoming) continue;
      endPersonFind(owned, tab);
      tab.view.setVisible(false);
      owned.shellWindow?.contentView.removeChildView(tab.view);
    }
    void owned.textComposition.close();
    closeEditingMenu(owned);
    owned.presentation.close();
    owned.activeTabId = incoming.tabId;
    if (owned.shellWindow === undefined || owned.shellWindow.isDestroyed()) return;
    owned.shellWindow.contentView.addChildView(incoming.view);
    if (owned.lastBounds !== undefined) incoming.view.setBounds(owned.lastBounds);
    incoming.view.setVisible(true);
  };

  /**
   * Take one tab out of its context, whether the person closed it or its
   * renderer went away on its own.
   *
   * Only the last tab standing ends the context. Before tabs, one destroyed
   * view was the whole surface, and carrying that forward would let a crash in
   * one research page throw away the session in the others. A tab already
   * taken out is absent here and reports nothing, so a close a caller asked
   * for does not come back around as a second, involuntary one.
   */
  const forgetTab = (contextId: string, owned: OwnedSurface, tab: OwnedTab): void => {
    tab.stoppedLoading?.();
    const index = owned.tabs.indexOf(tab);
    if (index === -1) return;
    if (tab === owned.recording?.tab) leaveRecordedTab(owned, undefined);
    owned.tabs.splice(index, 1);
    tab.faviconFetch?.controller.abort();
    tab.faviconFetch = undefined;
    tab.view.setVisible(false);
    owned.shellWindow?.contentView.removeChildView(tab.view);
    tab.releasePopups();
    forgetWebContents(tab);
    closeSurfaceView(tab.view, tab.contents);
    if (owned.tabs.length === 0) return markGone(contextId, owned);
    const successor = owned.tabs[Math.min(index, owned.tabs.length - 1)];
    if (owned.activeTabId === tab.tabId && successor !== undefined) showTab(owned, successor);
    publish(contextId, owned);
  };

  const hibernateIdleMs = options.hibernation?.idleMs ?? HIBERNATE_IDLE_MS;
  const hibernateHotLimit = options.hibernation?.hotLimit ?? HIBERNATE_HOT_LIMIT;

  /**
   * Whether a context may give up its renderers now. Only a background
   * execution context qualifies: it is never in a window, and its lease alone
   * keeps it. Anything an agent or the person is in the middle of, or that
   * holds the page between actions, keeps it live.
   */
  function mayHibernate(owned: OwnedSurface): boolean {
    return (
      owned.owner.kind === "execution" &&
      persistentOwner.admits(owned.owner) &&
      owned.hibernated === undefined &&
      owned.waking === undefined &&
      owned.inFlight === 0 &&
      owned.control !== "agent" &&
      owned.recording === undefined &&
      owned.tabs.length > 0 &&
      !scriptHolds.has(owned) &&
      !pairedControls.holdsPage(owned)
    );
  }

  /**
   * Close a context's pages but keep the context: its session partition (and
   * so its cookies and storage), its lease, its diagnostics, and each tab's id,
   * address and title. The next action reopens them.
   */
  function hibernate(owned: OwnedSurface): void {
    owned.hibernated = owned.tabs.map((tab) => ({
      tabId: tab.tabId,
      url: tab.contents.isDestroyed() ? "" : tab.contents.getURL(),
      title: tab.contents.isDestroyed() ? "" : tab.contents.getTitle(),
      iconRevision: tab.iconRevision,
      ...(tab.favicon === undefined ? {} : { favicon: tab.favicon }),
    }));
    clearPointSelection(owned);
    closeEditingMenu(owned);
    owned.presentation.close();
    // Emptied first so the pages' own destroyed reports find no tab to forget
    // and do not end the context.
    const closing = owned.tabs;
    owned.tabs = [];
    for (const tab of closing) {
      tab.faviconFetch?.controller.abort();
      tab.faviconFetch = undefined;
      tab.view.setVisible(false);
      tab.releasePopups();
      forgetWebContents(tab);
      closeSurfaceView(tab.view, tab.contents);
    }
  }

  /** Hibernate idle background contexts, then the least recently used past the cap. */
  function hibernateIdle(): void {
    const now = Date.now();
    for (const owned of surfaces.values())
      if (mayHibernate(owned) && now - owned.lastUsedAt >= hibernateIdleMs) hibernate(owned);
    const hot = [...surfaces.values()].filter(
      (owned) => owned.owner.kind === "execution" && owned.hibernated === undefined,
    );
    let excess = hot.length - hibernateHotLimit;
    for (const owned of hot.sort((a, b) => a.lastUsedAt - b.lastUsedAt)) {
      if (excess <= 0) break;
      if (!mayHibernate(owned)) continue;
      hibernate(owned);
      excess -= 1;
    }
  }

  /** Reopen a hibernated context's tabs at their last addresses before it is used. */
  async function wake(contextId: BrowserContextId | string, owned: OwnedSurface): Promise<void> {
    owned.lastUsedAt = Date.now();
    if (owned.waking !== undefined) return owned.waking;
    const sleeping = owned.hibernated;
    if (sleeping === undefined) return;
    owned.hibernated = undefined;
    owned.waking = (async () => {
      const reopened = sleeping.map((row) => {
        const tab = openTabView(contextId, owned, row.tabId);
        // The icon the tab went to sleep with stands until the live page
        // declares its own, so a reopened tile never blinks to the globe.
        tab.favicon = row.favicon;
        tab.iconRevision = row.iconRevision;
        return { row, tab };
      });
      // The address passes the same navigation guard as any other load; one
      // the policy no longer admits leaves that tab blank.
      await Promise.all(
        reopened.map(({ row, tab }) =>
          row.url === "" || row.url === "about:blank"
            ? tab.contents.loadURL("about:blank").catch(() => undefined)
            : tab.contents.loadURL(row.url).catch(() => undefined),
        ),
      );
    })().finally(() => {
      owned.waking = undefined;
      owned.lastUsedAt = Date.now();
    });
    await owned.waking;
    hibernateIdle();
  }

  /** Run a direct (unqueued) read with the context awake and counted as in flight. */
  async function awake<T>(
    contextId: BrowserContextId | string,
    owned: OwnedSurface,
    read: () => Promise<T>,
  ): Promise<T> {
    owned.inFlight += 1;
    try {
      await wake(contextId, owned);
      return await read();
    } finally {
      owned.inFlight -= 1;
      owned.lastUsedAt = Date.now();
    }
  }

  /**
   * Open one more page inside a context, wired to that context's own guards.
   *
   * Every tab of a context is built here, so a second tab is protected by the
   * same permission refusals, download block, popup denial, navigation
   * admission, and input gate as the first. A tab that skipped any of them
   * would be a hole in the context rather than a page in it.
   */
  const openTabView = (
    contextId: BrowserContextId | string,
    owned: OwnedSurface,
    tabId: string,
  ): OwnedTab => {
    // A Private page keeps a partition of its own context; a stored profile
    // keeps one persistent partition that every page of the profile shares,
    // which is what makes a sign-in carry from one page to the next.
    const partition = browserProfilePartition(owned.policy.profile, contextId);
    const view = options.createView({
      owner: owned.owner,
      partition,
      webPreferences: {
        allowRunningInsecureContent: false,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });
    const execution = owned.owner;
    if (execution.kind === "execution")
      executionViewCurrent.set(
        view,
        () => surfaces.get(contextId) === owned && persistentOwner.admits(execution),
      );
    view.setVisible(false);
    // A window's page keeps its own zoom until its tab closes. Chromium's
    // default keeps one zoom per site for the whole profile, which would reach
    // the site's other pages, an agent's included, and outlive the tab.
    if (execution.kind !== "execution" && view.human === undefined)
      view.webContents.setZoomMode?.("isolated");
    const popups = new BrowserPagePopups();
    const tab: OwnedTab = {
      documentRevision: 0,
      iconRevision: 0,
      tabId,
      view,
      contents: view.webContents,
      contentsId: view.webContents.id,
      popups,
      releasePopups: () => popups.close(),
    };

    view.webContents.session.setPermissionCheckHandler(() => false);
    view.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false),
    );
    view.webContents.session.setDevicePermissionHandler(() => false);
    view.webContents.session.setDisplayMediaRequestHandler((_request, callback) => callback({}));
    // A profile's session outlives every context in it, so the download block is
    // installed once per session rather than once per tab.
    if (!guardedSessions.has(view.webContents.session)) {
      guardedSessions.add(view.webContents.session);
      // The page that started a download decides who may hold it: the agent's
      // context while one of its actions runs. Otherwise it is the person's own
      // when they were the last to drive the pane (`control` is "user" from
      // their key or click until an agent action begins), and nobody's when a
      // page starts one on its own after an agent action.
      view.webContents.session.on("will-download", (event, item, contents) => {
        const target =
          contents?.id === undefined ? undefined : surfaceByWebContents.get(contents.id);
        if (target === undefined || item === undefined) return event.preventDefault?.();
        target.downloads.accept(
          event,
          item,
          // A typed address is not a click on a download: while it loads, a
          // page it was redirected to starts none in the person's name.
          target.control === "user" && !target.personNavigation
            ? options.personDownloadsFolder
            : undefined,
        );
      });
      options.guardPasskeySession?.(partition);
    }
    // `policy.acceptsLocalCertificate` relaxes nothing here. That acceptance
    // is bounded to the one origin this surface opened, and Electron's
    // certificate verify proc reports only `request.hostname` — no scheme, no
    // port, no URL — because Chromium verifies a certificate against a host
    // and caches the verdict in the network service. Accepting by hostname
    // would also trust a different self-signed service on another port of the
    // same loopback host, including for subresource requests that never reach
    // the navigation guard below, so this surface leaves Chromium's own
    // verification in force and installs no trust root.
    view.webContents.setWindowOpenHandler((details) => {
      const targetUrl = typeof details?.url === "string" ? details.url : "";
      // Page-created popups never earn the named-load exception or exact-origin
      // local continuation: apply `refusesPageNavigation` up front and load via
      // plain `loadURL` without setting `namedLoad` so redirects stay guarded.
      if (
        targetUrl !== "" &&
        originAllowed(targetUrl, owned.policy.allowedOrigins) &&
        !refusesPageNavigation(targetUrl, owned.policy.allowedOrigins) &&
        owned.tabs.length < owned.policy.maxConcurrentTabs &&
        surfaces.get(contextId) === owned
      ) {
        const nextTabId = `${String(contextId)}:${owned.nextTabOrdinal}`;
        owned.nextTabOrdinal += 1;
        const opened = openTabView(contextId, owned, nextTabId);
        showTab(owned, opened);
        const load: Promise<void> = opened.view.webContents
          .loadURL(targetUrl)
          .then(
            () => undefined,
            () => undefined,
          )
          .finally(() => {
            if (opened.pendingPopupLoad === load) opened.pendingPopupLoad = undefined;
          });
        opened.pendingPopupLoad = load;
      }
      return { action: "deny" };
    });
    for (const event of [
      "did-start-loading",
      "did-stop-loading",
      "did-navigate",
      "did-navigate-in-page",
      "page-title-updated",
    ]) {
      view.webContents.on(event, (_event, url) => {
        if (
          event === "did-start-loading" ||
          event === "did-navigate" ||
          event === "did-navigate-in-page"
        ) {
          tab.documentRevision += 1;
          if (owned.pointSelection?.tabId === tabId) clearPointSelection(owned);
        }
        // Committed: the named load this document belongs to names no further hops.
        if (event === "did-navigate") {
          // Matches belong to the document they were found in, even after a
          // reload at the same address. A change within the page keeps them.
          endPersonFind(owned, tab);
          // A tab keeps its zoom until it closes; the engine may start a new
          // document at its default level, so the tab's own level is restored.
          if (
            tab.zoomFactor !== undefined &&
            !tab.contents.isDestroyed() &&
            tab.contents.getZoomFactor?.() !== tab.zoomFactor
          )
            tab.contents.setZoomFactor?.(tab.zoomFactor);
          const committed = typeof url === "string" ? originOf(url) : undefined;
          const named = tab.namedLoad;
          const namedHere = named?.started === true && named.origin === committed;
          // A pending load says nothing about the document actually on screen.
          tab.openedLocalOrigin =
            committed !== undefined &&
            (committed === tab.openedLocalOrigin ||
              (namedHere && onThisComputerOrNetwork(committed)))
              ? committed
              : undefined;
          tab.namedLoad = undefined;
          tab.pageLocalRedirectOrigin = undefined;
          // A new document gets no icon until it declares one, even when it is on
          // the same site: keeping the previous page's image would show one
          // site's icon for a page that never chose it.
          tab.faviconFetch?.controller.abort();
          tab.faviconFetch = undefined;
          if (tab.favicon !== undefined) {
            tab.favicon = undefined;
            tab.iconRevision = owned.nextIconRevision++;
          }
        }
        if (event === "did-stop-loading") tab.stoppedLoading?.();
        // A displayed frame belongs to this document, not its navigation successor.
        if (event === "did-start-loading") {
          void owned.textComposition.close();
          closeEditingMenu(owned);
          owned.presentation.close();
          popups.close();
        }
        publish(contextId, owned);
      });
    }
    // The page's declared icon, fetched once through its own session and only
    // from a site the context admits for the page itself.
    view.webContents.on("page-favicon-updated", (...args: readonly unknown[]) => {
      const declared = args.find(Array.isArray) as readonly unknown[] | undefined;
      const iconUrl = firstHttpIcon(declared ?? []);
      if (iconUrl === undefined) {
        tab.faviconFetch?.controller.abort();
        tab.faviconFetch = undefined;
        if (tab.favicon !== undefined) {
          tab.favicon = undefined;
          tab.iconRevision = owned.nextIconRevision++;
          publish(contextId, owned);
        }
        return;
      }
      if (view.webContents.isDestroyed()) return;
      const pageOrigin = originOf(view.webContents.getURL()) ?? "";
      // The same address declared by the same site is not fetched again. A
      // different site declaring it is a new page: its icon is fetched for it,
      // so the earlier site's image is never kept for the tab's next page.
      if (tab.favicon?.url === iconUrl && tab.favicon.pageOrigin === pageOrigin) return;
      const session = view.webContents.session;
      if (session.fetch === undefined || !originAllowed(iconUrl, owned.policy.allowedOrigins)) {
        tab.faviconFetch?.controller.abort();
        tab.faviconFetch = undefined;
        if (tab.favicon !== undefined) {
          tab.favicon = undefined;
          tab.iconRevision = owned.nextIconRevision++;
        }
        return;
      }
      const now = Date.now();
      if (
        tab.faviconFetch !== undefined &&
        now - tab.faviconFetch.startedAt < FAVICON_MIN_INTERVAL_MS
      ) {
        return;
      }
      tab.faviconFetch?.controller.abort();
      const controller = new AbortController();
      tab.faviconFetch = { controller, startedAt: now };
      // The icon that belonged to the previous declaration is not shown while
      // this one loads: its revision moves, and the tile falls to the globe.
      tab.favicon = { url: iconUrl, pageOrigin, dataUrl: undefined };
      tab.iconRevision = owned.nextIconRevision++;
      void fetchFaviconDataUrl({ fetch: session.fetch.bind(session) }, iconUrl, {
        signal: controller.signal,
      }).then((dataUrl) => {
        if (
          controller.signal.aborted ||
          tab.favicon?.url !== iconUrl ||
          tab.favicon.pageOrigin !== pageOrigin ||
          dataUrl === undefined
        ) {
          return;
        }
        tab.favicon = { url: iconUrl, pageOrigin, dataUrl };
        tab.iconRevision = owned.nextIconRevision++;
        publish(contextId, owned);
      });
    });
    /**
     * Whether the committed local document's own main frame started this hop
     * on its exact origin. A local page the host explicitly opened keeps its
     * own links: the origin was acquired by the commit, not borrowed from a
     * named load, so it is compared exactly — scheme, host, and port — and a
     * move another frame started, or one with no initiator at all, is not it.
     */
    const continuesOpenedLocalPage = (event: unknown, target: string): boolean =>
      tab.openedLocalOrigin !== undefined &&
      typeof event === "object" &&
      event !== null &&
      "initiator" in event &&
      event.initiator === view.webContents.mainFrame &&
      originOf(target) === tab.openedLocalOrigin;
    /**
     * May this hop proceed? The shared local guard answers first for every
     * http(s) navigation, before any allowlist or temporary grant — except
     * the redirect chain of the one load the host itself named on this tab:
     * the agent's named load follows its own top-level redirects (its target
     * already passed the allowlist), and the person's follows only the
     * origin they typed. The other exception is the committed document's
     * own continuation: a local page the host explicitly opened lets its
     * main frame move within its exact origin. Renderer-started moves and
     * subframes never inherit the name, and neither does a tab the person
     * has moved off the front.
     */
    const admitPageNavigation = (
      target: string,
      top: boolean,
      named?: NamedBrowserLoad,
      continuesLocalPage = false,
    ): boolean => {
      if (named?.kind === "person") {
        // A typed load's local redirects depend on what the person typed,
        // not on the ordinary page-navigation exception for a one-site context.
        if (
          onThisComputerOrNetwork(target) &&
          (named.origin === undefined || originOf(target) !== named.origin)
        ) {
          return false;
        }
      } else if (
        !continuesLocalPage &&
        !(named?.kind === "agent" && owned.activeTabId === tab.tabId) &&
        refusesPageNavigation(target, owned.policy.allowedOrigins)
      ) {
        return false;
      }
      return owned.ownerNavigationRestricted || pairedControls.holdsPage(owned)
        ? originAllowed(target, owned.policy.allowedOrigins)
        : admitNavigation(
            owned,
            target,
            top ? view : undefined,
            // Continuing a local page is not a person reaching a new site.
            !continuesLocalPage && !scriptHolds.has(owned),
          );
    };
    const refusePageNavigation = (event: unknown): void => {
      (event as { preventDefault?: () => void }).preventDefault?.();
    };
    // These two events emit only for renderer-started navigations, never for
    // the loadURL a `navigate` or `tab-open` drives.
    const guardStartedNavigation =
      (knownMainFrame: boolean) =>
      (event: unknown, ...details: readonly unknown[]) => {
        const target = navigationUrl(event, details);
        const top = navigationMainFrame(event, details, knownMainFrame);
        if (top && tab.stoppedLoading !== undefined) return refusePageNavigation(event);
        const continuesLocalPage =
          top && typeof target === "string" && continuesOpenedLocalPage(event, target);
        if (top) tab.pageLocalRedirectOrigin = undefined;
        if (
          typeof target === "string" &&
          admitPageNavigation(target, top, undefined, continuesLocalPage)
        ) {
          // A page-started main navigation that is admitted supersedes the
          // host-named load still in flight: its own later redirects may not
          // borrow that load's admission.
          if (top) tab.namedLoad = undefined;
          if (continuesLocalPage) tab.pageLocalRedirectOrigin = tab.openedLocalOrigin;
          return;
        }
        refusePageNavigation(event);
      };
    const guardRedirect = (event: unknown, ...details: readonly unknown[]) => {
      const target = navigationUrl(event, details);
      const top = navigationMainFrame(event, details, false);
      if (top && tab.stoppedLoading !== undefined) return refusePageNavigation(event);
      const named =
        top && tab.namedLoad?.started === true && !navigationHasInitiator(event)
          ? tab.namedLoad
          : undefined;
      const continuesLocalPage =
        top &&
        named === undefined &&
        tab.pageLocalRedirectOrigin !== undefined &&
        typeof target === "string" &&
        originOf(target) === tab.pageLocalRedirectOrigin &&
        continuesOpenedLocalPage(event, target);
      if (top && !continuesLocalPage) tab.pageLocalRedirectOrigin = undefined;
      if (typeof target === "string" && admitPageNavigation(target, top, named, continuesLocalPage))
        return;
      if (named !== undefined && typeof target === "string") named.refusedUrl = target;
      if (top) tab.pageLocalRedirectOrigin = undefined;
      refusePageNavigation(event);
    };
    // Electron emits will-frame-navigate for the main frame too. Redirects can be subframes.
    view.webContents.on("will-navigate", guardStartedNavigation(true));
    view.webContents.on("will-redirect", guardRedirect);
    view.webContents.on("will-frame-navigate", guardStartedNavigation(false));
    view.webContents.on("login", (event: unknown, ...details: readonly unknown[]) => {
      (event as { preventDefault?: () => void }).preventDefault?.();
      const callback = details.find((detail): detail is () => void => typeof detail === "function");
      callback?.();
    });
    view.webContents.on(
      "select-client-certificate",
      (event: unknown, ...details: readonly unknown[]) => {
        (event as { preventDefault?: () => void }).preventDefault?.();
        const callback = details.find(
          (detail): detail is () => void => typeof detail === "function",
        );
        callback?.();
      },
    );
    view.webContents.on("console-message", (...args: readonly unknown[]) => {
      if (!diagnosable(owned, view.webContents.getURL())) return;
      recordConsoleError(owned, view.webContents.getURL(), args);
    });
    // Electron keeps one failed-request listener per session, and the pages of a
    // stored profile share a session across contexts. The listener each new tab
    // installs therefore routes by the page that failed, not by the context that
    // installed it last.
    const webContentsId = tab.contentsId;
    if (webContentsId !== undefined) surfaceByWebContents.set(webContentsId, owned);
    const diagnosticRequestContext = (id: number | undefined): OwnedSurface | undefined => {
      // Stored profiles share one Electron session across contexts, so an unattributed
      // event cannot safely be pinned to whichever context attached a listener last.
      if (
        id === undefined &&
        owned.policy.profile !== undefined &&
        owned.policy.profile.kind !== "private"
      ) {
        return undefined;
      }
      const surface =
        id === undefined
          ? surfaces.get(contextId) === owned
            ? owned
            : undefined
          : surfaceByWebContents.get(id);
      const page = surface?.tabs.find((entry) =>
        id === undefined ? entry === tab : entry.contentsId === id,
      );
      // Closing a page can deliver a final request callback after Electron has
      // torn down its WebContents, including when a Nightly lease is revoked.
      if (surface === undefined || page === undefined || page.contents.isDestroyed()) return;
      if (diagnosable(surface, page.contents.getURL())) return surface;
    };
    tab.contents.session.webRequest?.onErrorOccurred((details) => {
      const target = diagnosticRequestContext(details.webContentsId);
      if (target !== undefined) recordFailedRequest(target, details);
    });
    tab.contents.session.webRequest?.onCompleted?.((details) => {
      const target = diagnosticRequestContext(details.webContentsId);
      if (target !== undefined) recordHttpError(target, details);
    });
    view.webContents.on("context-menu", (_event: unknown, raw?: unknown) => {
      if (
        contentsView(owned) === view &&
        typeof raw === "object" &&
        raw !== null &&
        (!("isEditable" in raw) || raw.isEditable !== true)
      ) {
        offerLinkMenu(contextId, owned, view, popups, raw);
        return;
      }
      // The menu event may come from a nested frame. The armed field is read
      // again from whichever frame holds focus before the menu is offered.
      if (
        contentsView(owned) !== view ||
        typeof raw !== "object" ||
        raw === null ||
        !("frame" in raw) ||
        typeof raw.frame !== "object" ||
        raw.frame === null ||
        !("isEditable" in raw) ||
        raw.isEditable !== true ||
        !("editFlags" in raw) ||
        typeof raw.editFlags !== "object" ||
        raw.editFlags === null
      )
        return;
      const flags = raw.editFlags;
      owned.pageEditMenu.offer({
        undo: "canUndo" in flags && flags.canUndo === true,
        redo: "canRedo" in flags && flags.canRedo === true,
        cut: "canCut" in flags && flags.canCut === true,
        copy: "canCopy" in flags && flags.canCopy === true,
        paste: "canPaste" in flags && flags.canPaste === true,
        selectAll: "canSelectAll" in flags && flags.canSelectAll === true,
      });
    });
    view.webContents.on("focus", () => {
      owned.control = "user";
      owned.focusedContents = view.webContents;
      publish(contextId, owned);
    });
    view.webContents.on("blur", () => {
      // Another page of this context can take the keyboard before this one
      // reports that it lost it.
      if (owned.focusedContents !== view.webContents) return;
      owned.focusedContents = undefined;
      publish(contextId, owned);
    });
    // Everything that reaches these handlers is the person's: the agent drives
    // the page through the debugger, which does not pass through them. The
    // person's input is delivered, never dropped, while the agent works; the
    // server learns of it so the agent's snapshot is not trusted afterwards.
    const gateUserInput = (event: unknown, input?: unknown) => {
      const priorSelection = owned.pointSelection;
      const prevent = () => {
        if (
          typeof event === "object" &&
          event !== null &&
          "preventDefault" in event &&
          typeof event.preventDefault === "function"
        )
          event.preventDefault();
      };
      if (typeof input === "object" && input !== null && "type" in input) {
        // A missed up outside this view cannot own the next physical gesture.
        if (input.type === "mouseDown") owned.selectionRelease = undefined;
        if (input.type === "mouseUp") {
          const release = owned.selectionRelease;
          owned.selectionRelease = undefined;
          if (
            release !== undefined &&
            "button" in input &&
            input.button === "left" &&
            release.tabId === tabId &&
            owned.activeTabId === tabId &&
            release.documentRevision === tab.documentRevision &&
            owned.shellWindow === release.shellWindow &&
            !release.shellWindow.isDestroyed()
          ) {
            prevent();
            return;
          }
        }
        const selection = owned.pointSelection;
        if (selection !== undefined && selection.expiresAt <= Date.now())
          clearPointSelection(owned);
        if (selection?.state.status === "armed" && owned.pointSelection === selection) {
          if (
            input.type === "mouseMove" &&
            "x" in input &&
            "y" in input &&
            typeof input.x === "number" &&
            typeof input.y === "number" &&
            Number.isFinite(input.x) &&
            Number.isFinite(input.y) &&
            selection.tabId === tabId
          )
            highlightPointed(owned, view, input.x, input.y);
          if (input.type === "keyDown" && "key" in input && input.key === "Escape") {
            clearPointSelection(owned);
            prevent();
            publish(contextId, owned);
            return;
          }
          if (
            input.type === "mouseDown" &&
            "button" in input &&
            input.button === "left" &&
            "x" in input &&
            "y" in input &&
            typeof input.x === "number" &&
            typeof input.y === "number" &&
            Number.isFinite(input.x) &&
            Number.isFinite(input.y)
          ) {
            const bounds = owned.lastBounds;
            if (
              bounds !== undefined &&
              selection.tabId === owned.activeTabId &&
              selection.tabId === tabId &&
              selection.documentRevision === tab.documentRevision &&
              (selection.forPick
                ? pickReadsAddress(view.webContents.getURL())
                : originAllowed(view.webContents.getURL(), owned.policy.allowedOrigins)) &&
              input.x >= 0 &&
              input.y >= 0 &&
              input.x <= bounds.width &&
              input.y <= bounds.height
            ) {
              selection.state = {
                status: "selected",
                selectionId: selection.state.selectionId,
                requestId: selection.state.requestId,
                point: { x: input.x / bounds.width, y: input.y / bounds.height },
              };
              selection.personInputs = owned.personInputs + 1;
              // The outline must not be in the picture the read crops next.
              if (selection.highlight.shown) {
                selection.highlight.shown = false;
                void view.webContents.debugger
                  .sendCommand("Overlay.hideHighlight")
                  .catch(() => undefined);
              }
              owned.selectionRelease = {
                tabId,
                documentRevision: tab.documentRevision,
                shellWindow: selection.shellWindow,
              };
              prevent();
            } else clearPointSelection(owned);
          }
        }
      }
      if (isPersonInput(input)) {
        pairedControls.reclaim(owned);
        owned.ownerNavigationRestricted = false;
        owned.personInputs += 1;
        if (
          owned.pointSelection?.state.status === "selected" &&
          owned.pointSelection.personInputs !== owned.personInputs
        )
          clearPointSelection(owned);
        for (const listener of personInputListeners) {
          try {
            listener(contextId);
          } catch {
            /* Input remains recorded if one observer fails. */
          }
        }
      }
      // An action in flight keeps the surface until it ends; its end hands it back.
      const selectionChanged =
        priorSelection !== owned.pointSelection ||
        owned.pointSelection?.state.status === "selected";
      if (owned.control === "agent") {
        if (selectionChanged) {
          publish(contextId, owned);
        }
        return;
      }
      const controlChanged = owned.control !== "user";
      owned.control = "user";
      if (controlChanged || selectionChanged) {
        publish(contextId, owned);
      }
    };
    view.webContents.on("before-input-event", gateUserInput);
    // App shortcuts belong to the window, not the page: with the page focused
    // the renderer never sees them, so they are held back and handed to it.
    view.webContents.on("before-input-event", (event: unknown, input?: unknown) => {
      const pageChord =
        owned.owner.kind === "execution" || view.human !== undefined
          ? undefined
          : pageViewShortcutOf(input);
      if (pageChord !== undefined) {
        (event as { preventDefault?: () => void }).preventDefault?.();
        if (pageChord !== "find") {
          const step = pageChord === "zoom-in" ? "in" : pageChord === "zoom-out" ? "out" : "reset";
          void zoomPage(String(contextId), owned, step).catch(() => undefined);
          return;
        }
        // Not replayed as a key in the window, where thread Find would take it.
        if (owned.shellWindow === undefined || owned.shellWindow.isDestroyed()) return;
        owned.shellWindow.webContents.focus?.();
        owned.shellWindow.webContents.send(DESKTOP_IPC_CHANNELS.browserSurfaceFindEvent, {
          contextId: String(contextId),
          kind: "open",
        });
        return;
      }
      const chord = appShortcutOf(input);
      if (chord === undefined || owned.shellWindow === undefined) return;
      if (owned.shellWindow.isDestroyed()) return;
      (event as { preventDefault?: () => void }).preventDefault?.();
      owned.shellWindow.webContents.focus?.();
      owned.shellWindow.webContents.send(DESKTOP_IPC_CHANNELS.browserAppShortcut, chord);
    });
    view.webContents.on("before-mouse-event", gateUserInput);
    // Only the final count of the person's latest search on the tab in front
    // reaches their window; find counts never reach an agent or the server.
    view.webContents.on("found-in-page", (_event, result) => {
      if (typeof result !== "object" || result === null) return;
      const found = result as Record<string, unknown>;
      if (
        found.finalUpdate !== true ||
        found.requestId !== tab.findRequestId ||
        tab.tabId !== owned.activeTabId ||
        owned.owner.kind === "execution" ||
        owned.shellWindow === undefined ||
        owned.shellWindow.isDestroyed()
      )
        return;
      const total = typeof found.matches === "number" ? Math.max(0, found.matches) : 0;
      const ordinal = typeof found.activeMatchOrdinal === "number" ? found.activeMatchOrdinal : 0;
      owned.shellWindow.webContents.send(DESKTOP_IPC_CHANNELS.browserSurfaceFindEvent, {
        contextId: String(contextId),
        kind: "matches",
        active: total === 0 ? 0 : Math.min(Math.max(ordinal, 0), total),
        total,
      });
    });
    // Only Stable's hidden window for a native client presents through
    // human frames; its page popups have no visible window of their own.
    if (view.human !== undefined)
      tab.releasePopups = watchHumanPagePopups(contextId, owned, view, popups);
    owned.tabs.push(tab);
    view.webContents.on("render-process-gone", () => {
      forgetAppliedViewport(view.webContents);
      forgetTab(String(contextId), owned, tab);
    });
    // Electron's `did-navigate` is a main-frame, cross-document commit; a
    // change within the page keeps its document, renderer, and emulation.
    view.webContents.on("did-navigate", (event, ...details) => {
      forgetAppliedViewport(view.webContents);
      followMainLoad(owned, tab, "commit", event, details);
    });
    view.webContents.on("did-redirect-navigation", (event, ...details) =>
      followMainLoad(owned, tab, "redirect", event, details),
    );
    for (const failed of ["did-fail-load", "did-fail-provisional-load"])
      view.webContents.on(failed, (event, ...details) =>
        followMainLoad(owned, tab, "failed", event, details),
      );
    view.webContents.on("did-start-navigation", (event, ...details) => {
      followMainLoad(owned, tab, "start", event, details);
      scriptGenerations.set(view, (scriptGenerations.get(view) ?? 0) + 1);
      if (!navigationMainFrame(event, details, false)) return;
      if (
        typeof event === "object" &&
        event !== null &&
        "isSameDocument" in event &&
        event.isSameDocument === true
      )
        return;
      // Every new main start supersedes the old redirect chain — the named
      // load's and a continued local page's alike, whether the page, the
      // browser UI, or an extension started it.
      tab.pageLocalRedirectOrigin = undefined;
      const named = tab.namedLoad;
      if (named === undefined) return;
      const target = navigationUrl(event, details);
      // A pending redirect from the previous document must not spend the
      // next load's admission before Chromium reports the named start.
      if (
        !named.started &&
        typeof target === "string" &&
        sameNamedNavigationUrl(target, named.url) &&
        !navigationHasInitiator(event)
      ) {
        named.started = true;
      } else {
        tab.namedLoad = undefined;
      }
    });
    view.webContents.on("destroyed", () => {
      retireScriptView(view);
      forgetTab(String(contextId), owned, tab);
    });
    return tab;
  };

  /** The person pressed in their presentation just now, and no agent action holds the page. */
  const humanPressRecent = (owned: OwnedSurface): boolean =>
    Date.now() - owned.lastHumanPress < HUMAN_POPUP_PRESS_MS &&
    owned.control !== "agent" &&
    owned.presentation.visible &&
    embeddedOwner(owned.owner);

  const openLinkInTab = (
    contextId: BrowserContextId | string,
    owned: OwnedSurface,
    url: string,
  ): Promise<boolean> =>
    queueSurfaceAction(owned, async () => {
      if (surfaces.get(contextId) !== owned || owned.control === "agent") return false;
      if (owned.tabs.length >= owned.policy.maxConcurrentTabs) return false;
      // The link came from the page, even though the person chose the menu action.
      if (refusesPageNavigation(url, owned.policy.allowedOrigins)) return false;
      // A person's chosen link is their own browsing, as following it would be.
      owned.control = "user";
      if (!admitNavigation(owned, url)) return false;
      const opened = openTabView(
        contextId,
        owned,
        `${String(contextId)}:${owned.nextTabOrdinal++}`,
      );
      showTab(owned, opened);
      publish(String(contextId), owned);
      await opened.view.webContents.loadURL(url).catch(() => undefined);
      return true;
    });

  /**
   * A person's right-click on a link or image in Stable's hidden window opens
   * no menu there; its menu is offered to the person's presentation. The page
   * addresses stay in Stable, which performs the chosen action itself.
   */
  const offerLinkMenu = (
    contextId: BrowserContextId | string,
    owned: OwnedSurface,
    view: BrowserSurfaceViewPort,
    popups: BrowserPagePopups,
    raw: object,
  ): void => {
    if (view.human === undefined || !humanPressRecent(owned)) return;
    const field = (name: string): unknown =>
      name in raw ? (raw as Record<string, unknown>)[name] : undefined;
    const link = webAddress(field("linkURL"));
    const isImage = field("mediaType") === "image";
    const imageAddress = isImage ? webAddress(field("srcURL")) : undefined;
    const x = field("x");
    const y = field("y");
    const point =
      typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y)
        ? { x: Math.round(x), y: Math.round(y) }
        : undefined;
    const image = isImage && (imageAddress !== undefined || point !== undefined);
    if (link === undefined && !image) return;
    const generation = scriptGenerations.get(view);
    popups.offer(
      { kind: "context", link: link !== undefined, image },
      {
        current: () =>
          surfaces.get(contextId) === owned &&
          contentsView(owned) === view &&
          !view.webContents.isDestroyed() &&
          scriptGenerations.get(view) === generation,
        dismiss: () => undefined,
        answer: async (answer: HumanBrowserPopupAnswer) => {
          if (answer.kind !== "context") return false;
          if (answer.action === "open-link")
            return link !== undefined && openLinkInTab(contextId, owned, link);
          if (answer.action === "copy-image") {
            if (point === undefined || view.webContents.copyImageAt === undefined) return false;
            view.webContents.copyImageAt(point.x, point.y);
            return true;
          }
          const text = answer.action === "copy-link" ? link : imageAddress;
          if (text === undefined || options.clipboard === undefined) return false;
          return options.clipboard.writeText(text).then(
            () => true,
            () => false,
          );
        },
      },
    );
  };

  /**
   * Hold the hidden window's page dialogs and file choosers for the person.
   * The watch shares Octant's own protocol attachment with agent actions: while
   * an agent action runs, its fixed dialog policy answers instead, and a
   * debugger someone else attached leaves the page's dialogs theirs.
   */
  const watchHumanPagePopups = (
    contextId: BrowserContextId | string,
    owned: OwnedSurface,
    view: BrowserSurfaceViewPort,
    popups: BrowserPagePopups,
  ): (() => void) => {
    const client = view.webContents.debugger;
    const unwatched = () => popups.close();
    if (client.on === undefined || view.webContents.isDestroyed()) return unwatched;
    if (client.isAttached() && !agentDebuggers.has(client)) return unwatched;
    try {
      if (!client.isAttached()) {
        client.attach("1.3");
        agentDebuggers.add(client);
      }
    } catch {
      return unwatched;
    }
    humanDebuggers.add(client);
    const send: SurfaceProtocolSend = (method, parameters, sessionId) =>
      client.sendCommand(method, parameters, sessionId);
    const targets = frameTargetsOf(client);
    // A frame on another site is its own target: its file chooser is held in
    // its own session, and the person's focus is followed into it.
    const frameSessions = new Set<string>();
    const watchFrame = (sessionId: string) => {
      if (frameSessions.size >= 64) return;
      frameSessions.add(sessionId);
      void send("Page.enable", undefined, sessionId).catch(() => undefined);
      void send("Page.setInterceptFileChooserDialog", { enabled: true }, sessionId).catch(
        () => undefined,
      );
      void autoAttachSurfaceFrames(send, targets, sessionId).catch(() => undefined);
    };
    const reach = humanFrameReach({
      send,
      listen: (listener) => {
        client.on?.("message", listener);
        return () => client.removeListener?.("message", listener);
      },
      targets,
      frameSession: watchFrame,
    });
    humanFrameReaches.set(view, reach);
    const live = () =>
      surfaces.get(contextId) === owned &&
      !view.webContents.isDestroyed() &&
      client.isAttached() &&
      humanDebuggers.has(client);
    let heldDialog:
      | {
          readonly type: DialogReport["type"];
          readonly message: string;
          readonly handle: (accept: boolean) => Promise<boolean>;
        }
      | undefined;
    // `answering` latches for the rest of the document load: a page that waits
    // out the window must not earn its sheets back.
    let dialogLoad: { generation: number | undefined; times: number[]; answering: boolean } = {
      generation: undefined,
      times: [],
      answering: false,
    };
    humanDialogHandoffs.set(client, (reports) => {
      const held = heldDialog;
      heldDialog = undefined;
      if (held === undefined || popups.read()?.kind !== "dialog") return;
      const answer = BROWSER_DIALOG_POLICY[held.type];
      if (reports.length < 8) {
        reports.push({
          type: held.type,
          message: held.message.slice(0, 512),
          answer,
          answeredBy: "rule",
        });
      }
      popups.retire("dialog");
      void held.handle(answer === "accepted");
    });
    const listener: SurfaceProtocolListener = (_event, method, params, sessionId) => {
      if (method === "Target.detachedFromTarget") {
        const ended = (params ?? {}) as { readonly sessionId?: unknown };
        if (typeof ended.sessionId === "string") frameSessions.delete(ended.sessionId);
        return;
      }
      // Chromium reports a dialog from any frame, on either site, to the page
      // itself; a frame target reports only its own file chooser.
      if (sessionId !== undefined && method !== "Page.fileChooserOpened") return;
      if (method === "Page.javascriptDialogClosed") {
        heldDialog = undefined;
        return popups.retire("dialog");
      }
      if ((agentDialogGuards.get(client) ?? 0) > 0) return;
      const opened = (params ?? {}) as {
        readonly type?: unknown;
        readonly message?: unknown;
        readonly mode?: unknown;
        readonly backendNodeId?: unknown;
      };
      if (method === "Page.javascriptDialogOpening") {
        const type = dialogType(typeof opened.type === "string" ? opened.type : "alert");
        let settled = false;
        const handle = async (accept: boolean): Promise<boolean> => {
          if (settled) return false;
          settled = true;
          return client.sendCommand("Page.handleJavaScriptDialog", { accept }).then(
            () => true,
            () => false,
          );
        };
        // Electron offers no page prompt, so Stable's own Browser answers none.
        if (type === "prompt") return void handle(false);
        // A page that opens dialog after dialog would hold the person's window
        // in sheets; past the burst, this load's dialogs get the fixed policy
        // and the person is told once, without a modal.
        const generation = scriptGenerations.get(view);
        if (dialogLoad.generation !== generation)
          dialogLoad = { generation, times: [], answering: false };
        const now = Date.now();
        dialogLoad.times = [
          ...dialogLoad.times.filter((at) => now - at < HUMAN_DIALOG_BURST_MS),
          now,
        ];
        if (dialogLoad.answering || dialogLoad.times.length > HUMAN_DIALOG_BURST) {
          void handle(BROWSER_DIALOG_POLICY[type] === "accepted");
          if (!dialogLoad.answering) {
            dialogLoad.answering = true;
            popups.offer(
              { kind: "notice", notice: "dialogs-answered" },
              {
                current: () => live() && scriptGenerations.get(view) === generation,
                answer: async () => false,
                dismiss: () => undefined,
              },
            );
          }
          return;
        }
        const message = boundedPageText(
          typeof opened.message === "string" ? opened.message : "",
          MAX_BROWSER_DIALOG_TEXT,
        );
        const offered = popups.offer(
          { kind: "dialog", dialog: type, message },
          {
            current: live,
            answer: async (answer) => answer.kind === "dialog" && handle(answer.accept),
            dismiss: () => void handle(false),
          },
        );
        if (offered !== undefined) heldDialog = { type, message, handle };
        return;
      }
      if (method !== "Page.fileChooserOpened") return;
      const node = opened.backendNodeId;
      if (typeof node !== "number" || !Number.isInteger(node) || !humanPressRecent(owned)) return;
      const generation = scriptGenerations.get(view);
      popups.offer(
        { kind: "file", multiple: opened.mode === "selectMultiple" },
        {
          current: () =>
            live() && contentsView(owned) === view && scriptGenerations.get(view) === generation,
          dismiss: () => undefined,
          answer: async (answer) => {
            if (answer.kind !== "file") return false;
            // Only existing regular files the person picked reach the page.
            for (const path of answer.paths) {
              const info = await lstat(path).catch(() => undefined);
              if (info?.isFile() !== true) return false;
            }
            // Behind any agent action, and never into a page an agent holds.
            return queueSurfaceAction(owned, async () => {
              if (
                !live() ||
                scriptGenerations.get(view) !== generation ||
                owned.control === "agent" ||
                (agentDialogGuards.get(client) ?? 0) > 0
              )
                return false;
              owned.control = "user";
              owned.personInputs += 1;
              await client.sendCommand(
                "DOM.setFileInputFiles",
                { files: [...answer.paths], backendNodeId: node },
                sessionId,
              );
              return true;
            });
          },
        },
      );
    };
    client.on("message", listener);
    void client.sendCommand("Page.enable").catch(() => undefined);
    // Chromium opens no file panel for this hidden window while intercepted.
    void client
      .sendCommand("Page.setInterceptFileChooserDialog", { enabled: true })
      .catch(() => undefined);
    void autoAttachSurfaceFrames(send, targets, undefined).catch(() => undefined);
    return () => {
      popups.close();
      client.removeListener?.("message", listener);
      reach.stop();
      if (humanFrameReaches.get(view) === reach) humanFrameReaches.delete(view);
      humanDialogHandoffs.delete(client);
      if (!humanDebuggers.delete(client) || view.webContents.isDestroyed()) return;
      void client
        .sendCommand("Page.setInterceptFileChooserDialog", { enabled: false })
        .catch(() => undefined);
      // An attachment an agent keeps would otherwise swallow a frame's chooser.
      for (const sessionId of frameSessions)
        void client
          .sendCommand("Page.setInterceptFileChooserDialog", { enabled: false }, sessionId)
          .catch(() => undefined);
      if (!emulationOf(client).held && (agentDialogGuards.get(client) ?? 0) === 0)
        detachAgentDebugger(client);
    };
  };

  /**
   * Each tab's accessibility mirror, made on Nightly's first ask and kept on
   * Stable's own protocol attachment for the presentation. The page's
   * accessibility events stay on only while Nightly keeps asking.
   */
  const accessibilityWatches = new WeakMap<OwnedTab, BrowserAccessibilityWatch>();
  const accessibilityOf = (tab: OwnedTab): BrowserAccessibilityWatch | undefined => {
    const known = accessibilityWatches.get(tab);
    if (known !== undefined) return known;
    const view = tab.view;
    const client = view.webContents.debugger;
    if (!humanDebuggers.has(client) || client.on === undefined || view.webContents.isDestroyed())
      return undefined;
    const send: SurfaceProtocolSend = (method, parameters, sessionId) =>
      client.sendCommand(method, parameters, sessionId);
    const targets = frameTargetsOf(client);
    const enabled = new Map<string, string | undefined>();
    const disable = () => {
      for (const sessionId of enabled.values())
        void send("Accessibility.disable", undefined, sessionId).catch(() => undefined);
      enabled.clear();
    };
    let generation = scriptGenerations.get(view);
    const watch = new BrowserAccessibilityWatch({
      read: (ordinal) =>
        readBrowserAccessibility({
          send,
          targets,
          ordinal,
          enable: async (sessionId) => {
            const key = sessionId ?? "";
            if (enabled.has(key) || enabled.size >= 64) return;
            enabled.set(key, sessionId);
            await send("Accessibility.enable", undefined, sessionId).catch(() => {
              enabled.delete(key);
            });
          },
        }),
      idle: disable,
    });
    const listener: SurfaceProtocolListener = (_event, method) => {
      if (scriptGenerations.get(view) !== generation) {
        generation = scriptGenerations.get(view);
        watch.replaced();
        return;
      }
      if (
        method === "Accessibility.nodesUpdated" ||
        method === "Accessibility.loadComplete" ||
        method === "DOM.documentUpdated" ||
        method === "Page.frameNavigated"
      )
        watch.changed();
    };
    client.on("message", listener);
    accessibilityWatches.set(tab, watch);
    const release = tab.releasePopups;
    tab.releasePopups = () => {
      watch.close();
      client.removeListener?.("message", listener);
      if (accessibilityWatches.get(tab) === watch) accessibilityWatches.delete(tab);
      if (humanDebuggers.has(client) && !view.webContents.isDestroyed()) disable();
      release();
    };
    return watch;
  };

  const heldSelectTokens = new WeakMap<BrowserPagePopups, string>();
  /** Read the select list a person's press held, and offer it once. */
  const offerHeldSelect = async (
    contextId: BrowserContextId | string,
    owned: OwnedSurface,
    view: BrowserSurfaceViewPort,
    popups: BrowserPagePopups,
  ): Promise<void> => {
    // A newer press holds a newer list; a pending dialog or menu is left alone.
    const pending = () => {
      const popup = popups.read();
      return popup !== undefined && popup.kind !== "select";
    };
    if (view.human === undefined || pending() || !humanPressRecent(owned)) return;
    // A held list sits in the frame its press focused, on any site.
    const scope = await humanScope(view);
    if (scope === undefined) return;
    const evaluate = scope.evaluate;
    const held = await readBrowserHeldSelect(evaluate);
    if (
      held === undefined ||
      pending() ||
      contentsView(owned) !== view ||
      (popups.read() !== undefined && heldSelectTokens.get(popups) === held.token)
    )
      return;
    if (held.status === "too-many") return void dismissBrowserHeldSelect(evaluate, held.token);
    // The hold must come from the person's own recent press: none older than
    // that press, and none made while or before an agent action held the page.
    const client = view.webContents.debugger;
    const heldAt = Date.now() - held.age;
    if (
      held.age > HUMAN_POPUP_PRESS_MS ||
      heldAt < owned.lastHumanPress - HUMAN_PRESS_SLACK_MS ||
      (agentDialogGuards.get(client) ?? 0) > 0 ||
      (agentGuardEnded.get(client) ?? 0) >= heldAt
    )
      return void dismissBrowserHeldSelect(evaluate, held.token);
    const generation = scriptGenerations.get(view);
    const { status: _status, token, age: _age, anchor: local, ...popup } = held;
    const anchor = mapHumanFramePoint(scope.offset, local);
    if (
      Math.abs(anchor.x) > MAX_HUMAN_FRAME_WIDTH ||
      Math.abs(anchor.y) > MAX_HUMAN_FRAME_HEIGHT ||
      anchor.width > MAX_HUMAN_FRAME_WIDTH * 2 ||
      anchor.height > MAX_HUMAN_FRAME_HEIGHT * 2
    )
      return void dismissBrowserHeldSelect(evaluate, token);
    heldSelectTokens.set(popups, token);
    popups.offer(
      { kind: "select", anchor, ...popup },
      {
        current: () =>
          contentsView(owned) === view &&
          !view.webContents.isDestroyed() &&
          scriptGenerations.get(view) === generation,
        answer: async (answer) => {
          if (answer.kind !== "select" || owned.control === "agent") return false;
          const applied = await answerBrowserHeldSelect(evaluate, token, answer.index);
          if (applied) {
            owned.control = "user";
            owned.personInputs += 1;
            for (const listener of personInputListeners) {
              try {
                listener(String(contextId));
              } catch {
                /* Isolate observers. */
              }
            }
          }
          return applied;
        },
        dismiss: () => void dismissBrowserHeldSelect(evaluate, token),
      },
    );
  };

  return Object.freeze({
    available: (): boolean => true,
    /**
     * The Browser page a passkey ceremony came from, or undefined when the
     * contents are not a live Browser page. Who drives the page is not part of
     * it: any page may start a ceremony, and the macOS prompt is the consent.
     */
    passkeyPageOf: (webContentsId: number): PasskeyPage | undefined => {
      const owned = surfaceByWebContents.get(webContentsId);
      if (owned === undefined) return undefined;
      const owner = owned.owner;
      if (owner.kind === "execution") return { owner: "execution", embedded: false };
      const embedded = embeddedOwner(owner);
      return embedded
        ? { owner: "window", embedded }
        : { owner: "window", embedded, windowId: owner.windowId };
    },
    /** Whether `webContentsId` is the currently visible active tab of a human-owned Browser pane. */
    isPasskeyPageVisible: (webContentsId: number): boolean => {
      const owned = surfaceByWebContents.get(webContentsId);
      if (owned === undefined || owned.owner.kind === "execution") return false;
      const active = owned.tabs.find((tab) => tab.tabId === owned.activeTabId);
      if (active?.contentsId !== webContentsId) return false;
      return (
        owned.shellWindow !== undefined ||
        (embeddedOwner(owned.owner) && owned.presentation.visible)
      );
    },
    /** The held file for a download the agent asked to save, or undefined. */
    claimDownload: (contextId: BrowserContextId | string, downloadId: string): string | undefined =>
      surfaces.get(contextId)?.downloads.claim(downloadId),
    discardDownload: async (
      contextId: BrowserContextId | string,
      downloadId: string,
    ): Promise<void> => {
      await surfaces.get(contextId)?.downloads.discard(downloadId);
    },
    /** The person typed or clicked in a page of this host. */
    onPersonInput: (listener: (contextId: string) => void): (() => void) => {
      personInputListeners.add(listener);
      return () => personInputListeners.delete(listener);
    },
    onPairedControlReclaimed: (listener: (contextId: string) => void): (() => void) => {
      pairedControlReclaimedListeners.add(listener);
      return () => pairedControlReclaimedListeners.delete(listener);
    },
    /** A recording stopped taking frames on its own: a bound, a resize or another tab. */
    onRecordingEnded: (
      listener: (
        contextId: string,
        reason: BrowserRecordingTruncation,
        recordingId: string | undefined,
      ) => void,
    ): (() => void) => {
      recordingEndedListeners.add(listener);
      return () => recordingEndedListeners.delete(listener);
    },
    onContextGone: (listener: (contextId: string) => void): (() => void) => {
      goneListeners.add(listener);
      return () => goneListeners.delete(listener);
    },
    createContext,
    persistentOwner,
    setPointSelection: (
      contextId: BrowserContextId | string,
      owner: BrowserSurfaceOwner,
      enabled: boolean,
      requestId: string,
      /**
       * Armed for the element picker: any http or https page may be pointed at.
       * The flag grants nothing alone; only the server's pick asks for markup,
       * and the read admits an unapproved page only when both are present.
       */
      forPick = false,
    ): BrowserSurfaceState => {
      const owned = surface(contextId);
      if (owned.owner.windowId !== owner.windowId || owned.owner.threadId !== owner.threadId) {
        throw new Error("Octant Browser selection does not own this context.");
      }
      if (
        typeof requestId !== "string" ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requestId)
      )
        throw new Error("Octant Browser selection request identity is invalid.");
      if (!enabled && owned.pointSelection?.state.requestId !== requestId)
        return readState(String(contextId), owned);
      if (enabled && owned.pointSelection?.state.requestId === requestId)
        return readState(String(contextId), owned);
      clearPointSelection(owned);
      if (enabled) {
        const tab = owned.tabs.find((candidate) => candidate.tabId === owned.activeTabId);
        if (
          tab === undefined ||
          owned.shellWindow === undefined ||
          owned.shellWindow.isDestroyed() ||
          owned.lastBounds === undefined ||
          !(forPick
            ? pickReadsAddress(tab.view.webContents.getURL())
            : originAllowed(tab.view.webContents.getURL(), owned.policy.allowedOrigins))
        ) {
          throw new Error("Octant Browser selection is unavailable on this page.");
        }
        owned.pointSelection = {
          state: { status: "armed", requestId, selectionId: randomUUID() },
          forPick: forPick === true,
          tabId: tab.tabId,
          documentRevision: tab.documentRevision,
          expiresAt: Date.now() + 60_000,
          personInputs: undefined,
          highlight: { reading: false, shown: false, domainsEnabled: false, attached: undefined },
          shellWindow: owned.shellWindow,
          viewportBounds: { width: owned.lastBounds.width, height: owned.lastBounds.height },
        };
        owned.pointSelectionTimer = setTimeout(() => {
          clearPointSelection(owned);
          if (surfaces.get(String(contextId)) === owned) publish(String(contextId), owned);
        }, 60_000);
        owned.pointSelectionTimer.unref?.();
      }
      publish(String(contextId), owned);
      return readState(String(contextId), owned);
    },
    humanPresentation: async (
      request: HumanBrowserRequest,
      windowId: string,
      signal?: AbortSignal,
    ): Promise<HumanBrowserResult> => {
      const owned = surfaces.get(request.contextId);
      const current = () =>
        owned !== undefined &&
        surfaces.get(request.contextId) === owned &&
        owned.owner.windowId === windowId &&
        String(owned.owner.threadId) === String(request.threadId) &&
        options.isEmbeddedOwner?.(windowId) === true;
      if (owned === undefined || !current() || signal?.aborted) return { status: "refused" };
      const view = contentsView(owned);
      const human = view.human;
      if (human === undefined) return { status: "refused" };
      if (request.kind === "attach") {
        closeEditingMenu(owned);
        await owned.textComposition.close();
        if (!current() || contentsView(owned) !== view || signal?.aborted)
          return { status: "refused" };
        const presentationId = owned.presentation.attach(
          {
            ...human,
            input: (input) => {
              if (isPersonInput(input)) {
                owned.personInputs += 1;
                for (const listener of personInputListeners) {
                  try {
                    listener(request.contextId);
                  } catch {
                    /* Isolate observers. */
                  }
                }
              }
              // As with a native view's input, an agent action in flight keeps
              // the surface until it ends; the person's input is still delivered.
              if (owned.control !== "agent") owned.control = "user";
              human.input(input);
            },
          },
          () => current() && contentsView(owned) === view && !view.webContents.isDestroyed(),
        );
        return { status: "attached", presentationId };
      }
      if (request.kind === "detach") {
        if (!owned.presentation.current(request.presentationId)) return { status: "refused" };
        closeEditingMenu(owned);
        await owned.textComposition.close();
        return {
          status: owned.presentation.detach(request.presentationId) ? "accepted" : "refused",
        };
      }
      if (!owned.presentation.current(request.presentationId)) return { status: "refused" };
      if (request.kind === "accessibility") {
        const tab = activeTab(owned);
        const watch = owned.presentation.visible ? accessibilityOf(tab) : undefined;
        if (watch === undefined) return { status: "refused" };
        const live = () =>
          current() &&
          !signal?.aborted &&
          activeTab(owned) === tab &&
          owned.presentation.visible &&
          owned.presentation.current(request.presentationId);
        const next = await watch.next(request.revision, signal, live);
        if (!live() || next === "refused") return { status: "refused" };
        return next === "idle" ? { status: "idle" } : { status: "accessibility", update: next };
      }
      if (request.kind === "accessibility-action") {
        // The mirror's actions are the person's own operations on the page,
        // refused like a popup answer or composition while an agent holds it.
        if (owned.control === "agent") return { status: "refused" };
        const tab = activeTab(owned);
        const found = accessibilityWatches.get(tab)?.address(request.revision, request.nodeId);
        if (found === undefined) return { status: "refused" };
        const view = tab.view;
        const client = view.webContents.debugger;
        const generation = scriptGenerations.get(view);
        const live = () =>
          current() &&
          !signal?.aborted &&
          activeTab(owned) === tab &&
          owned.presentation.current(request.presentationId) &&
          owned.control !== "agent" &&
          (agentDialogGuards.get(client) ?? 0) === 0 &&
          humanDebuggers.has(client) &&
          scriptGenerations.get(view) === generation;
        const counted = () => {
          owned.control = "user";
          owned.personInputs += 1;
          for (const listener of personInputListeners) {
            try {
              listener(String(request.contextId));
            } catch {
              /* Isolate observers. */
            }
          }
        };
        const applied = await queueSurfaceAction(
          owned,
          async () => {
            if (!live()) return false;
            closeEditingMenu(owned);
            await owned.textComposition.close();
            if (!live()) return false;
            const done = await actOnBrowserAccessibilityNode(
              {
                send: (method, parameters, sessionId) =>
                  client.sendCommand(method, parameters, sessionId),
                press: (point) => {
                  const pressed = owned.presentation.pressAt(request.presentationId, point, live);
                  // A press from the mirror opens a select list or dialog as the person's would.
                  if (pressed) owned.lastHumanPress = Date.now();
                  return pressed;
                },
                key: (keyCode) =>
                  owned.presentation.keyPress(request.presentationId, keyCode, live),
                insertText: async (text) => {
                  if (!live()) return false;
                  await client.sendCommand("Input.insertText", { text });
                  return live();
                },
              },
              found,
              request.action,
              live,
            );
            if (done) counted();
            return done;
          },
          "humanInputTail",
        );
        return { status: applied && live() ? "accepted" : "refused" };
      }
      if (
        request.kind === "popup" ||
        request.kind === "popup-answer" ||
        request.kind === "popup-dismiss" ||
        request.kind === "popup-watch"
      ) {
        const tab = activeTab(owned);
        const stillCurrent = () =>
          current() &&
          !signal?.aborted &&
          activeTab(owned) === tab &&
          owned.presentation.current(request.presentationId);
        if (request.kind === "popup-dismiss")
          return { status: tab.popups.dismiss(request.popupId) ? "accepted" : "refused" };
        if (request.kind === "popup-watch") {
          const pending = await tab.popups.watch(request.popupId, signal, 1_000);
          return { status: pending && stillCurrent() ? "accepted" : "refused" };
        }
        if (request.kind === "popup-answer") {
          if (owned.control === "agent") return { status: "refused" };
          const applied = await tab.popups.answer(
            request.popupId,
            request.answer,
            () => stillCurrent() && owned.control !== "agent",
          );
          return { status: applied && stillCurrent() ? "accepted" : "refused" };
        }
        await offerHeldSelect(request.contextId, owned, tab.view, tab.popups);
        const deadline = Date.now() + 1_000;
        let next = await tab.popups.next(signal, 100);
        // A held select is read from the page, so it is sampled while the press is recent.
        while (next.status === "idle" && Date.now() < deadline && stillCurrent()) {
          await offerHeldSelect(request.contextId, owned, tab.view, tab.popups);
          next = await tab.popups.next(signal, humanPressRecent(owned) ? 100 : 400);
        }
        return stillCurrent() ? next : { status: "refused" };
      }
      if (request.kind === "edit-menu") {
        const menu = await owned.pageEditMenu.read();
        return current() && !signal?.aborted && owned.presentation.current(request.presentationId)
          ? menu
          : { status: "refused" };
      }
      if (request.kind === "edit-menu-watch") {
        const live = await owned.pageEditMenu.watch(request.menuId, signal);
        return { status: live && current() && !signal?.aborted ? "accepted" : "refused" };
      }
      if (request.kind === "edit-menu-dismiss") {
        if (owned.keyboardMenu?.id === request.menuId) {
          closeEditingMenu(owned);
          return { status: "accepted" };
        }
        return { status: owned.pageEditMenu.dismiss(request.menuId) ? "accepted" : "refused" };
      }
      if (request.kind === "edit-menu-keyboard") {
        const pending = owned.keyboardMenu;
        if (pending?.id !== request.menuId || pending.phase !== "released")
          return { status: "refused" };
        pending.phase = "activating";
        const live = () =>
          owned.keyboardMenu === pending &&
          pending.phase === "activating" &&
          pending.current() &&
          current() &&
          !signal?.aborted &&
          owned.control !== "agent";
        const applied = await queueSurfaceAction(owned, async () => {
          if (!live()) return false;
          const existing = await owned.pageEditMenu.read();
          if (!live()) return false;
          const editor = await humanEditor(pending.view);
          if (
            editor?.caret === undefined ||
            !sameBrowserEditableTarget(editor.target, pending.target) ||
            !live()
          )
            return false;
          const target = editor.target;
          const selected =
            target.kind === "text" || target.kind === "secure"
              ? target.selectionEnd > target.selectionStart
              : target.kind === "rich" && !target.collapsed;
          const x = Math.floor(editor.caret.x + (selected ? 1 : 0));
          const y = Math.floor(editor.caret.y + editor.caret.height / 2);
          if (existing.status === "edit-menu") return true;
          return owned.presentation.contextMenuAtCaret(request.presentationId, { x, y }, live);
        });
        const accepted = applied && live();
        if (owned.keyboardMenu === pending) {
          if (accepted) pending.phase = "opened";
          else closeEditingMenu(owned);
        }
        return { status: accepted ? "accepted" : "refused" };
      }
      if (request.kind === "edit-menu-action") {
        const applied = await queueSurfaceAction(owned, async () => {
          if (!current() || signal?.aborted || owned.control === "agent") return false;
          return owned.pageEditMenu.act(
            request.menuId,
            request.action,
            () => current() && !signal?.aborted && owned.control !== "agent",
          );
        });
        return { status: applied ? "accepted" : "refused" };
      }
      if (request.kind === "editor") {
        const editor = await owned.textComposition.editor();
        if (!current() || signal?.aborted || !owned.presentation.current(request.presentationId))
          return { status: "refused" };
        return editor === undefined
          ? { status: "editor-unavailable" }
          : { status: "editor", editor };
      }
      if (request.kind === "composition") {
        if (owned.control === "agent") return { status: "refused" };
        const result = await owned.textComposition.execute(
          request.composition,
          () => current() && !signal?.aborted && owned.presentation.current(request.presentationId),
        );
        if (!current() || signal?.aborted || !owned.presentation.current(request.presentationId))
          return { status: "refused" };
        return result;
      }
      if (request.kind === "layout") {
        closeEditingMenu(owned);
        await owned.textComposition.close();
        if (!current() || signal?.aborted) return { status: "refused" };
        return {
          status: owned.presentation.layout(request.presentationId, request.layout)
            ? "accepted"
            : "refused",
        };
      }
      if (request.kind === "frame")
        return owned.presentation.frame(request.presentationId, request.acknowledgement);
      // The person's embedded input is delivered, never dropped, while the
      // agent works, so it does not wait behind the agent's action queue:
      // refusing or stalling a release would strand a key held in the page,
      // and the person-input count above already makes the agent re-read it.
      if (request.kind === "input") {
        let armed: BrowserEditMenuId | undefined;
        const accepted = await queueSurfaceAction(
          owned,
          async () => {
            if (!current() || signal?.aborted) return false;
            const dispatch = owned.presentation.reserveInput(
              request.presentationId,
              request.input,
              request.frameSequence,
            );
            if (dispatch === undefined) return false;
            const scope = owned.presentation.guard(request.presentationId);
            const keyboard =
              request.input.type === "keyDown" &&
              (request.input.keyCode === "ContextMenu" ||
                (request.input.keyCode === "F10" && request.input.modifiers?.includes("shift")));
            if (request.input.type === "mouseDown" || keyboard) {
              closeEditingMenu(owned);
              const target =
                keyboard || (request.input.type === "mouseDown" && request.input.button === "right")
                  ? await humanTarget(view)
                  : undefined;
              await owned.textComposition.close();
              if (!current() || signal?.aborted || contentsView(owned) !== view || !scope())
                return false;
              if (target !== undefined) {
                if (
                  keyboard &&
                  request.input.type === "keyDown" &&
                  (request.input.keyCode === "F10" || request.input.keyCode === "ContextMenu")
                ) {
                  const pending: KeyboardEditingMenu = {
                    id: decodeBrowserEditMenuId(randomUUID()),
                    keyCode: request.input.keyCode,
                    target,
                    view,
                    current: () => current() && contentsView(owned) === view && scope(),
                    phase: "pressed",
                  };
                  owned.keyboardMenu = pending;
                  armed = pending.id;
                }
                owned.pageEditMenu.arm(target.id, {
                  current: () => current() && contentsView(owned) === view && scope(),
                  editor: async () => (await humanTarget(view))?.id,
                  apply: (action) => {
                    const edit = view.webContents[action];
                    if (edit === undefined) throw new Error("Native editing command unavailable.");
                    owned.personInputs++;
                    owned.control = "user";
                    for (const listener of personInputListeners) {
                      try {
                        listener(request.contextId);
                      } catch {
                        /* Isolate input observers. */
                      }
                    }
                    edit.call(view.webContents);
                  },
                });
              }
            }
            if (!current() || signal?.aborted || contentsView(owned) !== view) return false;
            const delivered = dispatch();
            if (
              delivered &&
              (request.input.type === "mouseDown" || request.input.type === "keyDown")
            )
              owned.lastHumanPress = Date.now();
            if (
              delivered &&
              request.input.type === "keyUp" &&
              owned.keyboardMenu?.keyCode === request.input.keyCode &&
              owned.keyboardMenu.phase === "pressed"
            )
              owned.keyboardMenu.phase = "released";
            if (!delivered && armed !== undefined && owned.keyboardMenu?.id === armed)
              closeEditingMenu(owned);
            return delivered;
          },
          "humanInputTail",
        );
        return accepted && armed !== undefined && owned.keyboardMenu?.id === armed
          ? { status: "edit-menu-pending", menuId: armed }
          : { status: accepted ? "accepted" : "refused" };
      }
      if (request.kind === "command" || request.kind === "tab") {
        closeEditingMenu(owned);
        await owned.textComposition.close();
        const applied = await queueSurfaceAction(owned, async () => {
          if (signal?.aborted || !current() || !owned.presentation.current(request.presentationId))
            return false;
          owned.control = "user";
          const contents = contentsView(owned).webContents;
          if (request.kind === "command") {
            if (request.command === "back" && contents.navigationHistory.canGoBack())
              contents.navigationHistory.goBack();
            else if (request.command === "forward" && contents.navigationHistory.canGoForward())
              contents.navigationHistory.goForward();
            else if (request.command === "reload") contents.reload();
            else if (request.command === "stop") contents.stop();
          } else {
            const command = request.command;
            if (command.kind === "open") {
              if (owned.tabs.length >= owned.policy.maxConcurrentTabs) return false;
              const tabId = `${String(request.contextId)}:${owned.nextTabOrdinal++}`;
              const opened = openTabView(request.contextId, owned, tabId);
              await opened.view.webContents.loadURL("about:blank");
              if (!current()) return false;
              showTab(owned, opened);
            } else {
              const tab = owned.tabs.find((item) => item.tabId === command.tabId);
              if (tab === undefined) return false;
              if (command.kind === "select") showTab(owned, tab);
              else if (owned.tabs.length > 1) forgetTab(String(request.contextId), owned, tab);
            }
          }
          return true;
        });
        if (!applied) return { status: "refused" };
      }
      return !signal?.aborted && current()
        ? { status: "state", state: readState(request.contextId, owned) }
        : { status: "refused" };
    },
    attach: (
      contextId: BrowserContextId | string,
      owner: BrowserSurfaceOwner,
      shellWindow: BrowserSurfaceShellWindowPort,
      bounds: BrowserSurfaceBounds,
    ): BrowserSurfaceState => {
      const owned = surface(contextId);
      if (contentsView(owned).human !== undefined)
        throw new Error("Octant Browser requires embedded presentation.");
      if (owned.owner.windowId !== owner.windowId || owned.owner.threadId !== owner.threadId) {
        throw new Error("Octant Browser can attach only to its owning Project window.");
      }
      if (owned.shellWindow !== undefined && owned.shellWindow !== shellWindow) {
        clearPointSelection(owned);
        for (const tab of owned.tabs) owned.shellWindow.contentView.removeChildView(tab.view);
      }
      owned.shellWindow = shellWindow;
      owned.lastPublishedJson = undefined;
      owned.lastPublishedWindow = undefined;
      owned.lastBounds = normalizeBounds(bounds);
      shellWindow.contentView.addChildView(contentsView(owned));
      contentsView(owned).setBounds(owned.lastBounds);
      contentsView(owned).setVisible(true);
      const state = readState(contextId, owned);
      publish(contextId, owned);
      return state;
    },
    updateBounds: (
      contextId: BrowserContextId | string,
      owner: BrowserSurfaceOwner,
      bounds: BrowserSurfaceBounds,
    ): void => {
      const owned = surface(contextId);
      if (owned.owner.windowId !== owner.windowId || owned.owner.threadId !== owner.threadId) {
        throw new Error("Octant Browser can resize only inside its owning Project window.");
      }
      const next = normalizeBounds(bounds);
      const previous = owned.lastBounds;
      if (
        previous !== undefined &&
        previous.x === next.x &&
        previous.y === next.y &&
        previous.width === next.width &&
        previous.height === next.height
      ) {
        return;
      }
      if (previous?.width !== next.width || previous.height !== next.height) {
        if (clearPointSelection(owned)) {
          publish(String(contextId), owned);
        }
      }
      owned.lastBounds = next;
      contentsView(owned).setBounds(next);
    },
    detach: (contextId: BrowserContextId | string, owner: BrowserSurfaceOwner): void => {
      const owned = surface(contextId);
      if (owned.owner.windowId !== owner.windowId || owned.owner.threadId !== owner.threadId) {
        throw new Error("Octant Browser can detach only from its owning Project window.");
      }
      clearPointSelection(owned);
      for (const tab of owned.tabs) {
        tab.view.setVisible(false);
        owned.shellWindow?.contentView.removeChildView(tab.view);
      }
      owned.shellWindow = undefined;
    },
    describePoint: async (
      contextId: BrowserContextId | string,
      point: { readonly x: number; readonly y: number },
      signal: AbortSignal,
      selectionId: string,
      withMarkup = false,
      pick?: BrowserPickRead,
    ): Promise<BrowserFeedbackPointObservation> => {
      const owned = surface(contextId);
      let checkObservation: () => void;
      try {
        checkObservation = observation(owned);
      } catch {
        return { status: "unavailable", reason: "observation-paused" };
      }
      const selection = owned.pointSelection;
      const tab = owned.tabs.find((candidate) => candidate.tabId === owned.activeTabId);
      // A selection armed for the picker, read with the server's markup request.
      const picking = withMarkup && selection?.forPick === true;
      const admits = (url: string) =>
        picking ? pickReadsAddress(url) : originAllowed(url, owned.policy.allowedOrigins);
      const current = () => {
        try {
          checkObservation();
        } catch {
          return false;
        }
        return (
          surfaces.get(String(contextId)) === owned &&
          !signal.aborted &&
          !owned.lifetime.signal.aborted &&
          selection !== undefined &&
          owned.pointSelection === selection &&
          selection.expiresAt > Date.now() &&
          selection.state.status === "selected" &&
          selection.state.selectionId === selectionId &&
          selection.state.point.x === point.x &&
          selection.state.point.y === point.y &&
          owned.personInputs === selection.personInputs &&
          tab !== undefined &&
          owned.activeTabId === tab.tabId &&
          selection.tabId === tab.tabId &&
          selection.documentRevision === tab.documentRevision &&
          !tab.view.webContents.isDestroyed() &&
          !tab.view.webContents.isLoading() &&
          owned.shellWindow === selection.shellWindow &&
          owned.lastBounds?.width === selection.viewportBounds.width &&
          owned.lastBounds.height === selection.viewportBounds.height &&
          owned.shellWindow !== undefined &&
          !owned.shellWindow.isDestroyed() &&
          admits(tab.view.webContents.getURL())
        );
      };
      if (tab === undefined || !current()) return { status: "unavailable", reason: "page-changed" };
      const captureSignal = AbortSignal.any([signal, owned.lifetime.signal]);
      return queueSurfaceAction<BrowserFeedbackPointObservation>(owned, async () => {
        try {
          if (!current()) return { status: "unavailable", reason: "page-changed" };
          return await withDebugger(tab.view, (send) =>
            captureBrowserFeedbackPoint(
              {
                send,
                current,
                admits,
                sensitive:
                  withMarkup && pick?.readsSignInPages === true
                    ? async () => false
                    : () => hasSensitiveDocument(tab.view, true),
                ...(withMarkup
                  ? {
                      frameSession: async (frameId: string, parent: string | undefined) =>
                        (
                          await autoAttachSurfaceFrames(
                            send,
                            frameTargetsOf(tab.view.webContents.debugger),
                            parent,
                          )
                        ).get(frameId)?.sessionId,
                    }
                  : {}),
                digest: (value) => createHash("sha256").update(value).digest("hex"),
              },
              point,
              captureSignal,
              withMarkup,
              withMarkup ? pick?.componentRead : undefined,
            ),
          );
        } finally {
          if (owned.pointSelection === selection) {
            clearPointSelection(owned);
            if (surfaces.get(String(contextId)) === owned) publish(String(contextId), owned);
          }
        }
      });
    },
    runPageScript,
    pairedControl: async (
      command: PairedBrowserNativeCommand,
      signal?: AbortSignal,
    ): Promise<PairedBrowserNativeResult> => {
      const owned = surfaces.get(command.contextId);
      if (
        (command.operation === "claim" ||
          command.operation === "input" ||
          command.operation === "file-choice") &&
        owned !== undefined
      )
        return queueSurfaceAction(owned, async () => {
          const result = await pairedControls.execute(command, signal);
          if (result.status === "claimed") owned.ownerNavigationRestricted = true;
          return result;
        });
      return pairedControls.execute(command, signal);
    },
    prepareCredentialFill: (contextId: string, owner: BrowserSurfaceOwner, origin: string) =>
      credentialFill.prepare(contextId, owner, origin),
    reserveCredentialFill: (
      contextId: string,
      owner: BrowserSurfaceOwner,
      planId: string,
      websiteOrigins: ReadonlyArray<string>,
    ) => credentialFill.reserve(contextId, owner, planId, websiteOrigins),
    validateCredentialFill: (contextId: string, owner: BrowserSurfaceOwner, planId: string) =>
      credentialFill.valid(contextId, owner, planId),
    commitCredentialFill: (
      contextId: string,
      owner: BrowserSurfaceOwner,
      planId: string,
      values: { readonly username: string; readonly password: string },
      canCommit?: () => boolean,
      onCommitStart?: () => void,
    ) => credentialFill.commit(contextId, owner, planId, values, canCommit, onCommitStart),
    submitCredentialFill: async (
      contextId: string,
      owner: BrowserSurfaceOwner,
      planId: string,
      expiresAt: string,
    ) => {
      const owned = surface(contextId);
      let previous = owned.credentialSubmitOrigins;
      const result = await credentialFill.submit(
        contextId,
        owner,
        planId,
        Date.parse(expiresAt),
        (origins, view) => {
          previous = owned.credentialSubmitOrigins;
          owned.control = "idle";
          owned.credentialSubmitOrigins = {
            planId,
            view,
            origins,
            expires: Date.now() + 10 * 60_000,
          };
        },
      );
      // A final DOM refusal grants nothing. Restore only this attempt's temporary admission.
      if (result.effect === "none" && owned.credentialSubmitOrigins?.planId === planId)
        owned.credentialSubmitOrigins = previous;
      return result;
    },
    cancelCredentialFill: (contextId: string, owner: BrowserSurfaceOwner, planId: string) =>
      credentialFill.cancel(contextId, owner, planId),
    inspectTarget: async (contextId: BrowserContextId | string, selector: string) => {
      const owned = surface(contextId);
      const checkObservation = observation(owned);
      // A field the host cannot reach, in a frame or out of one, counts as
      // sensitive: the check fails closed.
      const result = await awake(contextId, owned, () =>
        inTargetDocument(contentsView(owned), owned.policy, selector, (target) =>
          target.run(`(() => {
        const element = ${elementExpression(target.element)};
        if (!(element instanceof HTMLInputElement)) return false;
        const hint = [element.type, element.autocomplete, element.name, element.id].join(" ").toLowerCase();
        return element.type === "password" || /(?:password|passcode|one-time-code|otp|webauthn|cc-|credit|card|ssn|secret|token)/.test(hint);
      })()`),
        ),
      ).catch(() => true);
      checkObservation();
      return { sensitive: result === true };
    },
    act: async (
      contextId: BrowserContextId | string,
      request: BrowserSurfaceAction,
      signal?: AbortSignal,
    ): Promise<BrowserSurfaceRuntimeObservation> => {
      const owned = surface(contextId);
      if (
        owned.owner.kind === "execution" &&
        (request.kind === "upload" || request.downloads !== undefined)
      )
        throw new Error("Browser execution does not grant file transfers.");
      const checkObservation = observation(owned);
      return queueSurfaceAction(owned, async () => {
        checkObservation();
        throwIfAborted(signal);
        await wake(contextId, owned);
        checkObservation();
        throwIfAborted(signal);
        // The check the server's poll cannot make in time: the person's key
        // is known here the moment it lands. An action that sends a key or a
        // click does not run until the agent has read the page since.
        if (
          PERSON_GUARDED_ACTIONS.has(request.kind) &&
          owned.personInputs > owned.snapshotPersonInputs
        ) {
          throw new BrowserTargetStaleError();
        }
        const inputsAtStart = owned.personInputs;
        // The address bar reaches the page through this route too. A navigation
        // the server marks as the person's is driven by them, not by the agent.
        const personNavigation = request.kind === "navigate" && request.startedBy === "person";
        // Set together: the person's control without the mark would let the
        // page already open start a download in their name, or move to this
        // computer's network, while the dialog guard below is still attaching.
        owned.control = personNavigation ? "user" : "agent";
        owned.personNavigation = personNavigation;
        publish(contextId, owned);
        // Dialogs an earlier action answered before it failed come first.
        const dialogs: DialogReport[] = owned.unreportedDialogs.splice(0);
        // Those came from earlier actions; the rest are this action's page's.
        const carriedDialogs = dialogs.length;
        const diagnosticsAtStart = owned.diagnosticSeq;
        let withheld = false;
        const usingArmedAnswer =
          request.dialog === undefined &&
          request.kind !== "dialog" &&
          owned.armedDialogAnswer !== undefined;
        const dialogAnswer =
          request.dialog ?? (request.kind === "dialog" ? undefined : owned.armedDialogAnswer);
        let releaseDialogs: () => Promise<void>;
        try {
          releaseDialogs = await guardDialogs(
            contentsView(owned),
            dialogs,
            dialogAnswer,
            usingArmedAnswer
              ? () => {
                  owned.armedDialogAnswer = undefined;
                }
              : undefined,
          );
        } catch (error) {
          // The action never began, so the `finally` below never runs: nothing
          // may be left reading the next hops as the person's.
          owned.personNavigation = false;
          owned.control = "idle";
          publish(contextId, owned);
          throw error;
        }
        if (request.downloads === "hold") owned.downloads.begin(request.downloadLimits);
        try {
          checkObservation();
          throwIfAborted(signal);
          const observed = await (async (): Promise<BrowserSurfaceRuntimeObservation> => {
            const contents = contentsView(owned).webContents;
            // Ended before any check that can refuse, so a stop that is refused
            // still ends the screencast and lets its attachment go; a refused
            // stop's animation is never handed back.
            const recording =
              request.kind === "record-stop" ? await finishRecording(owned) : undefined;
            let pageToolCall: BrowserPageToolsResult | undefined;
            // Reading or driving a page is authorized by the origin approval put
            // on this context, and the page in front is not always one approval
            // covered: the person can take their own view somewhere else, and
            // tabs of a context share its session. Navigating is exempt because
            // it reads nothing — its own target check is the guard — but its
            // result is checked below, so a navigation that fails cannot leave
            // the agent extracting the page it did not manage to leave.
            // A tab action reads no page: it names tabs and moves between them,
            // so a front tab the person took elsewhere does not strand the agent.
            if (request.kind !== "navigate" && !request.kind.startsWith("tab-")) {
              refuseUnapprovedPage(owned, contents);
            }
            await refuseStaleTarget(
              contentsView(owned),
              owned.policy,
              request.target,
              request.expected,
            );
            await refuseStaleTarget(
              contentsView(owned),
              owned.policy,
              request.destination,
              request.destinationExpected,
            );
            checkObservation();
            throwIfAborted(signal);
            switch (request.kind) {
              case "navigate": {
                // A site the person typed joins this page's allowed sites. The
                // server marks a navigation as the person's only after it has
                // checked the page's window, thread and authority and added the
                // same site to its own record (maintainer decision, 2026-12-04).
                // A site a redirect reaches is not added.
                if (personNavigation && request.target !== undefined) {
                  // This Browser relaxes no certificate check, so a local
                  // server's page admits a typed site like any page.
                  const admission = admitTypedSite(owned.policy, request.target, false);
                  if (admission.kind === "admitted") owned.policy = admission.policy;
                }
                if (
                  request.target === undefined ||
                  !originAllowed(request.target, owned.policy.allowedOrigins)
                ) {
                  throw new Error("Navigation target origin is not in the allowlist.");
                }
                await loadNamedBrowserUrl(
                  owned,
                  activeTab(owned),
                  request.target,
                  personNavigation ? "person" : "agent",
                  () => {
                    checkObservation();
                    throwIfAborted(signal);
                  },
                );
                break;
              }
              case "click":
                await clickTarget(
                  contentsView(owned),
                  owned.policy,
                  request.target,
                  request.point,
                  request.pixelPoint,
                  request.button,
                  request.clickCount,
                );
                break;
              case "type":
                await typeIntoTarget(
                  contentsView(owned),
                  owned.policy,
                  request.target,
                  request.value,
                  owned.policy.credentialFieldProtection,
                  request.clear !== false,
                );
                break;
              case "press":
                await pressFocusedTarget(
                  contentsView(owned),
                  request.value,
                  owned.policy.credentialFieldProtection,
                );
                break;
              case "scroll":
                if (request.target !== undefined) {
                  await scrollTarget(
                    contentsView(owned),
                    owned.policy,
                    request.target,
                    request.deltaX ?? 0,
                    request.deltaY ?? 500,
                  );
                } else {
                  await execute(
                    contentsView(owned),
                    `window.scrollBy({ left: ${request.deltaX ?? 0}, top: ${request.deltaY ?? 500}, behavior: 'instant' });`,
                    true,
                  );
                }
                break;
              case "dialog":
                owned.armedDialogAnswer = request.dialog;
                return {
                  ...(contents.getURL() === ""
                    ? {}
                    : { url: redactedObservationUrl(contents.getURL()).slice(0, 4_096) }),
                  ...(contents.getTitle() === ""
                    ? {}
                    : { title: contents.getTitle().slice(0, 1_024) }),
                };
              case "extract-text":
                break;
              case "wait":
                if (request.waitFor === undefined) {
                  await waitForSelector(contentsView(owned), owned.policy, request.target);
                } else {
                  await waitForConditions(
                    contentsView(owned),
                    owned.policy,
                    request.waitFor,
                    signal,
                  );
                }
                break;
              case "resize":
                // A size change ends the recording before the page takes the
                // new size, under the page it shows now.
                await emulateDevice(contentsView(owned), request, () =>
                  cutRecording(owned, "viewport-changed"),
                );
                break;
              case "hover":
                await hoverTarget(contentsView(owned), owned.policy, request.target);
                break;
              case "select":
                await selectOption(
                  contentsView(owned),
                  owned.policy,
                  request.target,
                  request.values ?? (request.value === undefined ? undefined : [request.value]),
                );
                break;
              case "drag":
                await dragTarget(
                  contentsView(owned),
                  owned.policy,
                  request.target,
                  request.destination,
                );
                break;
              case "upload":
                await uploadFiles(contentsView(owned), owned.policy, request.target, request.files);
                break;
              case "tab-list":
                return agentTabs(owned);
              case "tab-open": {
                // The agent's own new tab: the same guards as every tab, and its
                // page is reached through the same navigation admission, while
                // the agent drives so nothing it reaches is granted as browsing.
                if (owned.tabs.length >= owned.policy.maxConcurrentTabs) {
                  throw new Error("Octant Browser context is already at its tab limit.");
                }
                if (
                  request.target !== undefined &&
                  !originAllowed(request.target, owned.policy.allowedOrigins)
                ) {
                  throw new Error("Navigation target origin is not in the allowlist.");
                }
                const tabId = `${String(contextId)}:${owned.nextTabOrdinal}`;
                owned.nextTabOrdinal += 1;
                const opened = openTabView(contextId, owned, tabId);
                showTab(owned, opened);
                // The new tab's own load can raise a dialog too.
                const releaseTabDialogs = await guardDialogs(opened.view, dialogs);
                try {
                  checkObservation();
                  throwIfAborted(signal);
                  if (request.target === undefined) {
                    await opened.view.webContents.loadURL("about:blank");
                  } else {
                    await loadNamedBrowserUrl(owned, opened, request.target, "agent", () => {
                      checkObservation();
                      throwIfAborted(signal);
                    });
                  }
                } finally {
                  await releaseTabDialogs().catch(() => undefined);
                }
                refuseUnapprovedPage(owned, opened.view.webContents);
                return agentTabs(owned);
              }
              case "tab-select": {
                const chosen = owned.tabs.find((tab) => agentTabId(tab.tabId) === request.tabId);
                if (chosen === undefined) throw new Error("Octant Browser tab is unknown.");
                // The person's tab on a site no approval covers stays theirs.
                refuseUnapprovedPage(owned, chosen.view.webContents);
                showTab(owned, chosen);
                return agentTabs(owned);
              }
              case "tab-close": {
                const chosen = owned.tabs.find((tab) => agentTabId(tab.tabId) === request.tabId);
                if (chosen === undefined) throw new Error("Octant Browser tab is unknown.");
                if (owned.tabs.length === 1) {
                  throw new Error("Octant Browser cannot close a context's only tab.");
                }
                forgetTab(String(contextId), owned, chosen);
                return agentTabs(owned);
              }
              case "screenshot":
                break;
              case "record-start":
                await startRecording(
                  owned,
                  activeTab(owned),
                  request,
                  options.openRecordingEncoder,
                  signal,
                  (reason) => recordingEnded(String(contextId), reason, request.recording?.id),
                );
                break;
              case "record-stop":
                break;
              case "snapshot": {
                refuseUnapprovedPage(owned, contents);
                const includeParts = new Set(request.include ?? []);
                const wantsPicture = includeParts.has("screenshot");
                const wantsText = includeParts.has("text");
                const sensitive =
                  wantsPicture || wantsText
                    ? await hasSensitiveDocument(
                        contentsView(owned),
                        owned.policy.credentialFieldProtection,
                      )
                    : false;
                const screenshotDataUrl =
                  wantsPicture && !sensitive
                    ? await captureScreenshot(contentsView(owned))
                    : undefined;
                const bodyText =
                  wantsText && !sensitive
                    ? await execute(
                        contentsView(owned),
                        "document.body?.innerText?.slice(0, 65536) ?? ''",
                      )
                    : undefined;
                return {
                  ...(contents.getURL() === ""
                    ? {}
                    : { url: redactedObservationUrl(contents.getURL()).slice(0, 4_096) }),
                  ...(contents.getTitle() === ""
                    ? {}
                    : { title: contents.getTitle().slice(0, 1_024) }),
                  ...(await snapshotOf(owned)),
                  ...(screenshotDataUrl === undefined ? {} : { screenshotDataUrl }),
                  ...(typeof bodyText === "string" ? { extractedText: bodyText } : {}),
                };
              }
              case "observe-diagnostics":
                // Handed over and cleared before any renderer work: a page that
                // never committed has no document to evaluate, and that is when
                // the failed request is the whole answer. The next read answers
                // what happened since this one.
                return readDiagnostics(owned, request);
              case "audit":
                // A read like a snapshot: nothing is navigated, reloaded, or
                // changed, and the address and title keep a snapshot's refs good.
                refuseUnapprovedPage(owned, contents);
                return {
                  ...(contents.getURL() === ""
                    ? {}
                    : { url: redactedObservationUrl(contents.getURL()).slice(0, 4_096) }),
                  ...(contents.getTitle() === ""
                    ? {}
                    : { title: contents.getTitle().slice(0, 1_024) }),
                  audit: await auditOf(contentsView(owned), request.auditKind),
                };
              case "page-tools":
                // A read like an audit: the page's declared forms, nothing filled.
                refuseUnapprovedPage(owned, contents);
                return {
                  ...(contents.getURL() === ""
                    ? {}
                    : { url: redactedObservationUrl(contents.getURL()).slice(0, 4_096) }),
                  ...(contents.getTitle() === ""
                    ? {}
                    : { title: contents.getTitle().slice(0, 1_024) }),
                  pageTools: await readPageTools(
                    contentsView(owned),
                    BROWSER_PAGE_TOOLS_LIST_REQUEST,
                  ),
                };
              case "page-tool-call": {
                if (request.pageTool === undefined) {
                  throw new Error("A page tool call names the tool it calls.");
                }
                const called = await readPageTools(
                  contentsView(owned),
                  browserPageToolCallRequest(request.pageTool),
                );
                pageToolCall = called.mode === "call" ? called : undefined;
                break;
              }
              case "close-tab":
                await contents.loadURL("about:blank");
                break;
            }
            if (activeTab(owned).pendingPopupLoad !== undefined) {
              await activeTab(owned).pendingPopupLoad;
              throwIfAborted(signal);
            }
            if (SETTLING_ACTIONS.has(request.kind)) {
              const beforeSettle = activeTab(owned);
              await settlePage(beforeSettle.view);
              if (activeTab(owned) !== beforeSettle) {
                if (activeTab(owned).pendingPopupLoad !== undefined) {
                  await activeTab(owned).pendingPopupLoad;
                  throwIfAborted(signal);
                }
                await settlePage(contentsView(owned));
              }
            }
            // Rebind to the currently active tab in case the action adopted a popup
            // via `showTab`, so URL, title, content, and snapshot come from one tab.
            const activeView = contentsView(owned);
            const activeContents = activeView.webContents;
            const tabChanged = activeContents !== contents;
            // The typed address has loaded. What the page does from here on is
            // nobody's action, so a move it makes during the reads below
            // grants no site.
            if (personNavigation) owned.control = "idle";
            // The person's own navigation may end on a site only their view
            // shows. Nothing of that page goes into the answer, which the
            // server keeps as the observation an agent's results are built
            // from: no address, title, text, hash or picture.
            if (
              personNavigation &&
              !originAllowed(activeContents.getURL(), owned.policy.allowedOrigins)
            ) {
              withheld = true;
              return {};
            }
            refuseUnapprovedPage(owned, activeContents);
            const include = new Set(request.include ?? []);
            const wantsText = request.kind === "extract-text" || include.has("text");
            // The body's text is always read, for the hash the server compares to
            // say what changed; it is returned only when asked for.
            const bodyText = await execute(
              activeView,
              "document.body?.innerText?.slice(0, 65536) ?? ''",
            );
            const text = typeof bodyText === "string" ? bodyText : "";
            const selectedText =
              wantsText && request.kind === "extract-text" && request.target !== undefined
                ? await inTargetDocument(activeView, owned.policy, request.target, (target) =>
                    target.run(
                      `${elementExpression(target.element)}?.innerText?.slice(0, 65536) ?? ''`,
                    ),
                  )
                : text;
            const measuredViewport = await execute(
              activeView,
              "({ width: Math.round(window.innerWidth), height: Math.round(window.innerHeight) })",
            );
            const viewport = viewportSize(measuredViewport);
            const emulation =
              request.kind === "resize" ? await measureEmulation(activeView) : undefined;
            const sensitiveDocument = await hasSensitiveDocument(
              activeView,
              owned.policy.credentialFieldProtection,
            );
            // A picture only when one is asked for. The person's activity
            // preview takes its own through peek, so an agent's click no longer
            // pays for a capture nobody reads.
            const screenshotDataUrl =
              sensitiveDocument || (request.kind !== "screenshot" && !include.has("screenshot"))
                ? undefined
                : await captureScreenshot(activeView);
            const outline = include.has("snapshot") ? await snapshotOf(owned) : {};
            // The reads above await, and a page can move itself meanwhile to a
            // site only the person's view may show (one they reached before).
            // What was read may describe that page, so none of it goes back.
            if (!originAllowed(activeContents.getURL(), owned.policy.allowedOrigins)) {
              if (personNavigation) {
                withheld = true;
                return {};
              }
              refuseUnapprovedPage(owned, activeContents);
            }
            return {
              ...outline,
              ...(activeContents.getURL() === ""
                ? {}
                : { url: redactedObservationUrl(activeContents.getURL()).slice(0, 4_096) }),
              ...(activeContents.getTitle() === ""
                ? {}
                : { title: activeContents.getTitle().slice(0, 1_024) }),
              ...(sensitiveDocument
                ? {}
                : { contentHash: createHash("sha256").update(text, "utf8").digest("hex") }),
              ...(!sensitiveDocument && wantsText
                ? { extractedText: typeof selectedText === "string" ? selectedText : "" }
                : {}),
              ...(screenshotDataUrl === undefined ? {} : { screenshotDataUrl }),
              ...(viewport === undefined ? {} : { viewport }),
              ...(emulation === undefined ? {} : { emulation }),
              ...(recording === undefined ? {} : { recording }),
              ...(pageToolCall === undefined ? {} : { pageToolCall }),
              ...(tabChanged ? { tabChanged: true } : {}),
            };
          })();
          // A dialog's text is the page's own words, so none this load raised
          // goes back either, and the agent has not read this page.
          if (withheld) {
            owned.unreportedDialogs.push(...dialogs.slice(0, carriedDialogs));
            dropDiagnosticsAfter(owned, diagnosticsAtStart);
            return {};
          }
          if (
            request.kind === "snapshot" ||
            request.kind === "navigate" ||
            request.include?.includes("snapshot") === true
          ) {
            owned.snapshotPersonInputs = inputsAtStart;
          }
          // Every dialog the page raised during the action is reported once,
          // with how the fixed policy answered it; so is every download.
          if (request.downloads === "hold") await owned.downloads.finish();
          const downloads = owned.downloads.takeReports();
          checkObservation();
          return {
            ...observed,
            ...(dialogs.length === 0 ? {} : { dialogs: dialogs.slice(0, 8) }),
            ...(downloads.length === 0 ? {} : { downloads }),
          };
        } catch (error) {
          // The action failed after the page raised a dialog: the answer the
          // policy gave is reported with the next action that succeeds.
          // The person's navigation may have failed on a page approval never
          // covered, so its dialogs are not kept for the agent's next answer.
          owned.unreportedDialogs.push(
            ...(personNavigation ? dialogs.slice(0, carriedDialogs) : dialogs).slice(-8),
          );
          if (personNavigation) dropDiagnosticsAfter(owned, diagnosticsAtStart);
          throw error;
        } finally {
          if (request.kind !== "dialog" && dialogs.length > carriedDialogs) {
            owned.armedDialogAnswer = undefined;
          }
          // Released before the surface is handed back, whatever the action did;
          // a page that went away with its tab has nothing left to detach.
          await releaseDialogs().catch(() => undefined);
          // A failed action stops holding too; its reports wait for the next answer.
          if (request.downloads === "hold") await owned.downloads.finish().catch(() => undefined);
          owned.personNavigation = false;
          owned.control = "idle";
          publish(contextId, owned);
        }
      });
    },
    inspectSecretTarget: async (
      contextId: BrowserContextId | string,
      request: {
        readonly target: string;
        readonly expected?: { readonly role: string; readonly name: string; readonly url: string };
        readonly expectedOrigin?: string;
        readonly requireCredentialField?: boolean;
      },
      signal?: AbortSignal,
    ): Promise<
      | { readonly status: "ready" }
      | {
          readonly status: "refused";
          readonly reason:
            | "not-editable"
            | "not-found"
            | "stale-target"
            | "unapproved-page"
            | "unavailable";
          readonly message: string;
        }
    > => {
      const owned = surface(contextId);
      const checkObservation = observation(owned);
      return queueSurfaceAction(owned, async () => {
        checkObservation();
        throwIfAborted(signal);
        await wake(contextId, owned);
        checkObservation();
        throwIfAborted(signal);
        if (owned.personInputs > owned.snapshotPersonInputs) {
          return {
            status: "refused",
            reason: "stale-target",
            message: "The person interacted with the page; read it again before typing.",
          };
        }
        const pageRefusal = secretSurfaceOriginRefusal(
          owned,
          contentsView(owned).webContents,
          request.expectedOrigin,
        );
        if (pageRefusal !== undefined) return pageRefusal;
        try {
          await refuseStaleTarget(
            contentsView(owned),
            owned.policy,
            request.target,
            request.expected,
          );
        } catch (error) {
          if (error instanceof BrowserTargetStaleError) {
            return { status: "refused", reason: "stale-target", message: error.message };
          }
          return {
            status: "refused",
            reason: "not-found",
            message: "The target element could not be verified.",
          };
        }
        const requireCredentialField = request.requireCredentialField !== false;
        const editable = await inspectSecretField(
          contentsView(owned),
          owned.policy,
          request.target,
          requireCredentialField,
          request.expectedOrigin,
        );
        if (editable === "wrong-origin") {
          return {
            status: "refused",
            reason: "unapproved-page",
            message: "The target frame does not match the secret's approved site.",
          };
        }
        if (editable === "not-editable") {
          return {
            status: "refused",
            reason: "not-editable",
            message: requireCredentialField
              ? "The target is not a password or credential input field. Masked Browser handles (including any 1Password, remembered, or multi-line value, even in a secret: false field) only fill password or credential-autocomplete inputs; request a pasted single-line token with fields: [{ ..., secret: false }] for visible fields like email, or ask the person to take over the page (or use 1Password sign-in) instead."
              : "The target is not an editable input field.",
          };
        }
        if (editable === "not-found") {
          return {
            status: "refused",
            reason: "not-found",
            message: "The target element could not be found or is not visible.",
          };
        }
        checkObservation();
        throwIfAborted(signal);
        const postProbeRefusal = secretSurfaceOriginRefusal(
          owned,
          contentsView(owned).webContents,
          request.expectedOrigin,
        );
        if (postProbeRefusal !== undefined) return postProbeRefusal;
        return { status: "ready" };
      });
    },
    typeSecret: async (
      contextId: BrowserContextId | string,
      request: {
        readonly target: string;
        readonly value: string;
        readonly clear?: boolean;
        readonly expected?: { readonly role: string; readonly name: string; readonly url: string };
        readonly expectedOrigin?: string;
        readonly requireCredentialField?: boolean;
      },
      signal?: AbortSignal,
    ): Promise<
      | { readonly status: "typed"; readonly url?: string; readonly title?: string }
      | {
          readonly status: "refused";
          readonly reason:
            | "not-editable"
            | "not-found"
            | "stale-target"
            | "unapproved-page"
            | "unavailable";
          readonly message: string;
        }
    > => {
      const owned = surface(contextId);
      const checkObservation = observation(owned);
      return queueSurfaceAction(owned, async () => {
        checkObservation();
        throwIfAborted(signal);
        await wake(contextId, owned);
        checkObservation();
        throwIfAborted(signal);
        if (owned.personInputs > owned.snapshotPersonInputs) {
          return {
            status: "refused",
            reason: "stale-target",
            message: "The person interacted with the page; read it again before typing.",
          };
        }
        owned.control = "agent";
        owned.personNavigation = false;
        publish(contextId, owned);
        try {
          const pageRefusal = secretSurfaceOriginRefusal(
            owned,
            contentsView(owned).webContents,
            request.expectedOrigin,
          );
          if (pageRefusal !== undefined) return pageRefusal;
          try {
            await refuseStaleTarget(
              contentsView(owned),
              owned.policy,
              request.target,
              request.expected,
            );
          } catch (error) {
            if (error instanceof BrowserTargetStaleError) {
              return { status: "refused", reason: "stale-target", message: error.message };
            }
            return {
              status: "refused",
              reason: "not-found",
              message: "The target element could not be verified.",
            };
          }
          const requireCredentialField = request.requireCredentialField !== false;
          const editable = await inspectSecretField(
            contentsView(owned),
            owned.policy,
            request.target,
            requireCredentialField,
            request.expectedOrigin,
          );
          if (editable === "wrong-origin") {
            return {
              status: "refused",
              reason: "unapproved-page",
              message: "The target frame does not match the secret's approved site.",
            };
          }
          if (editable === "not-editable") {
            return {
              status: "refused",
              reason: "not-editable",
              message: requireCredentialField
                ? "The target is not a password or credential input field. Masked Browser handles (including any 1Password, remembered, or multi-line value, even in a secret: false field) only fill password or credential-autocomplete inputs; request a pasted single-line token with fields: [{ ..., secret: false }] for visible fields like email, or ask the person to take over the page (or use 1Password sign-in) instead."
                : "The target is not an editable input field.",
            };
          }
          if (editable === "not-found") {
            return {
              status: "refused",
              reason: "not-found",
              message: "The target element could not be found or is not visible.",
            };
          }
          checkObservation();
          throwIfAborted(signal);
          const postProbeRefusal = secretSurfaceOriginRefusal(
            owned,
            contentsView(owned).webContents,
            request.expectedOrigin,
          );
          if (postProbeRefusal !== undefined) return postProbeRefusal;
          try {
            await typeIntoTarget(
              contentsView(owned),
              owned.policy,
              request.target,
              request.value,
              false,
              request.clear !== false,
              request.expectedOrigin,
            );
          } catch (error) {
            const detail = error instanceof Error ? error.message : "";
            if (error instanceof BrowserSecretOriginError || detail.includes("origin changed")) {
              return {
                status: "refused",
                reason: "unapproved-page",
                message:
                  error instanceof BrowserSecretOriginError
                    ? error.message
                    : "The page moved to another site before typing the secret.",
              };
            }
            if (detail.includes("not editable")) {
              return {
                status: "refused",
                reason: "not-editable",
                message: "The target is not an editable text or credential field.",
              };
            }
            if (detail.includes("not found") || detail.includes("not visible")) {
              return {
                status: "refused",
                reason: "not-found",
                message: "The target element could not be found or is not visible.",
              };
            }
            return {
              status: "refused",
              reason: "unavailable",
              message: "Could not type the secret into that field.",
            };
          }
          const activeContents = contentsView(owned).webContents;
          const url = activeContents.getURL();
          const title = activeContents.getTitle();
          return {
            status: "typed",
            ...(url === "" || url === "about:blank"
              ? {}
              : { url: redactedObservationUrl(url).slice(0, 4_096) }),
            ...(title === "" ? {} : { title: title.slice(0, 1_024) }),
          };
        } finally {
          owned.personNavigation = false;
          owned.control = "idle";
          publish(contextId, owned);
        }
      });
    },
    /**
     * The page as it stands, without taking the surface from the person: the
     * address, the title, and a picture unless the document holds a credential
     * field. Nothing here is an action, so nothing is queued or journaled.
     */
    peek: async (
      contextId: BrowserContextId | string,
    ): Promise<BrowserSurfaceRuntimeObservation> => {
      const owned = surface(contextId);
      const checkObservation = observation(owned);
      return awake(contextId, owned, async () => {
        const contents = contentsView(owned).webContents;
        // A context that has not navigated yet has no document to inspect and
        // no painted frame to capture; both probes below would never resolve.
        if (contents.getURL() === "") return {};
        // A page only the person's view shows is not described to the server,
        // whose observation an agent's results are built from. The address,
        // title and picture of a page the person had browsed to reached it
        // through the preview's poll.
        if (!originAllowed(contents.getURL(), owned.policy.allowedOrigins)) return {};
        const sensitiveDocument = await hasSensitiveDocument(
          contentsView(owned),
          owned.policy.credentialFieldProtection,
          (read) => queueSurfaceAction(owned, read),
        );
        const screenshotDataUrl = sensitiveDocument
          ? undefined
          : await captureScreenshot(contentsView(owned));
        checkObservation();
        const favicon = activeFavicon(owned);
        return {
          ...(contents.getURL() === ""
            ? {}
            : { url: redactedObservationUrl(contents.getURL()).slice(0, 4_096) }),
          ...(contents.getTitle() === "" ? {} : { title: contents.getTitle().slice(0, 1_024) }),
          ...(screenshotDataUrl === undefined ? {} : { screenshotDataUrl }),
          ...(favicon === undefined ? {} : { faviconDataUrl: favicon }),
        };
      });
    },
    /**
     * A picture of the page for the owning window to draw in the page's place
     * while a menu or dialog over it holds the live page out of the window, or
     * nothing when the page has not committed a document or a picture was
     * taken too recently.
     *
     * Unlike `peek`, this skips the credential-field check: on a news front
     * page that check almost always withholds the picture (hidden token inputs,
     * dozens of ad frames it cannot read), which left an empty box where the
     * page had been. It captures the page as it is now, not as the person last
     * saw it. It is refused to any owner but the window and thread that own the
     * context (a context an agent's execution owns has no window), and the
     * picture is display-only: the window draws it as an image, and it never
     * passes through the server or becomes part of an observation.
     */
    previewPicture: async (
      contextId: BrowserContextId | string,
      owner: BrowserSurfaceOwner,
    ): Promise<string | undefined> => {
      const owned = surface(contextId);
      if (owned.owner.windowId !== owner.windowId || owned.owner.threadId !== owner.threadId) {
        throw new Error("Octant Browser preview does not own this context.");
      }
      const now = Date.now();
      if (owned.previewPending || now - owned.previewTakenAt < PREVIEW_INTERVAL_MS)
        return undefined;
      owned.previewPending = true;
      owned.previewTakenAt = now;
      try {
        // Queued: a detached view is captured through the debugger, which
        // must not attach in the middle of an agent action or another read.
        return await queueSurfaceAction(owned, () =>
          awake(contextId, owned, async () => {
            const view = contentsView(owned);
            if (view.webContents.getURL() === "") return undefined;
            return captureScreenshot(view, PREVIEW_PICTURE);
          }),
        );
      } finally {
        owned.previewPending = false;
      }
    },
    /**
     * Every tab's icon for the owning window's own tab strip, as a delta
     * against the revisions the window already holds.
     *
     * Person-only like the preview picture: the read checks the window and
     * thread own the context, and it only reads what the host already holds —
     * it never wakes a hibernated context, never fetches an icon for the read,
     * and its rows never join an observation or a tool result.
     */
    tabIcons: (
      contextId: BrowserContextId | string,
      owner: BrowserSurfaceOwner,
      known: ReadonlyArray<BrowserSurfaceTabIconRef>,
    ): ReadonlyArray<BrowserSurfaceTabIcon> => {
      const owned = surface(contextId);
      // Person-only in both directions: an agent's own context answers nobody,
      // and no owner of agent kind ever reads any context's images.
      if (
        owned.owner.kind === "execution" ||
        owner.kind === "execution" ||
        owned.owner.windowId !== owner.windowId ||
        owned.owner.threadId !== owner.threadId
      ) {
        throw new Error("Octant Browser tab icons do not own this context.");
      }
      const remembered = new Map<string, number>();
      for (const entry of known.slice(0, TAB_ICONS_KNOWN_LIMIT)) {
        remembered.set(entry.tabId, entry.revision);
      }
      const rows: BrowserSurfaceTabIcon[] = [];
      const add = (
        tabId: string,
        revision: number,
        dataUrl: string | undefined,
        sleeping: boolean,
      ): void => {
        const changed = remembered.get(tabId) !== revision;
        // An unaccepted image — a declared SVG is fetched, but person-facing
        // surfaces take raster only — is withheld here too, so its bytes never
        // transport; the row still rides so the revision is acknowledged once
        // rather than resent on every poll.
        const image =
          changed && dataUrl !== undefined && isBrowserSurfaceFaviconDataUrl(dataUrl)
            ? dataUrl
            : undefined;
        rows.push({
          tabId,
          revision,
          active: tabId === owned.activeTabId,
          ...(image === undefined ? {} : { dataUrl: image }),
          ...(sleeping ? { sleeping } : {}),
        });
      };
      // A sleeping context still names its tabs and their last icons; the
      // read leaves it asleep rather than reopening pages to answer.
      if (owned.hibernated !== undefined) {
        for (const tab of owned.hibernated)
          add(tab.tabId, tab.iconRevision, tab.favicon?.dataUrl, true);
      } else {
        for (const tab of owned.tabs) add(tab.tabId, tab.iconRevision, tab.favicon?.dataUrl, false);
      }
      return rows;
    },
    /**
     * Find on the page in front of the owning window. Person-only like the tab
     * icons: an agent's context answers nobody and no agent owner may search.
     * It runs beside the action queue, so an agent's wait never stalls the
     * person's typing, and it is no input to the page: control stays as it was.
     */
    find: async (
      contextId: BrowserContextId | string,
      owner: BrowserSurfaceOwner,
      request: BrowserSurfaceFindRequest,
    ): Promise<void> => {
      const owned = surface(contextId);
      if (
        owned.owner.kind === "execution" ||
        owner.kind === "execution" ||
        owned.owner.windowId !== owner.windowId ||
        owned.owner.threadId !== owner.threadId
      ) {
        throw new Error("Octant Browser find does not own this context.");
      }
      if (owned.hibernated !== undefined) return;
      const tab = activeTab(owned);
      if (tab.view.human !== undefined || tab.contents.isDestroyed()) return;
      if (request.kind === "stop") {
        tab.findRequestId = undefined;
        tab.contents.stopFindInPage?.("clearSelection");
        return;
      }
      // Electron's `findNext` starts a new session when true; `next` steps
      // within the one already started, and a step with none starts one.
      tab.findRequestId = tab.contents.findInPage?.(request.text, {
        forward: request.forward,
        findNext: !request.next || tab.findRequestId === undefined,
      });
    },
    /**
     * Zoom the page in front of the owning window. Person-only like find, and
     * no input to the page: control stays as it was.
     */
    zoom: async (
      contextId: BrowserContextId | string,
      owner: BrowserSurfaceOwner,
      step: BrowserZoomStep,
    ): Promise<void> => {
      const owned = surface(contextId);
      if (
        owned.owner.kind === "execution" ||
        owner.kind === "execution" ||
        owned.owner.windowId !== owner.windowId ||
        owned.owner.threadId !== owner.threadId
      ) {
        throw new Error("Octant Browser zoom does not own this context.");
      }
      await zoomPage(String(contextId), owned, step);
    },
    command: async (
      contextId: BrowserContextId | string,
      owner: BrowserSurfaceOwner,
      command: "back" | "forward" | "reload" | "stop",
    ): Promise<void> => {
      const owned = surface(contextId);
      if (owned.owner.windowId !== owner.windowId || owned.owner.threadId !== owner.threadId) {
        throw new Error("Octant Browser command does not own this context.");
      }
      await queueSurfaceAction(owned, async () => {
        await wake(contextId, owned);
        owned.control = "user";
        const contents = contentsView(owned).webContents;
        if (command === "back" && contents.navigationHistory.canGoBack()) {
          contents.navigationHistory.goBack();
        } else if (command === "forward" && contents.navigationHistory.canGoForward()) {
          contents.navigationHistory.goForward();
        } else if (command === "reload") {
          contents.reload();
        } else if (command === "stop") {
          contents.stop();
        }
        publish(contextId, owned);
      });
    },
    tabCommand: async (
      contextId: BrowserContextId | string,
      owner: BrowserSurfaceOwner,
      command: BrowserSurfaceTabCommand,
    ): Promise<BrowserSurfaceState> => {
      const owned = surface(contextId);
      if (owned.owner.windowId !== owner.windowId || owned.owner.threadId !== owner.threadId) {
        throw new Error("Octant Browser tab command does not own this context.");
      }
      return queueSurfaceAction(owned, async () => {
        await wake(contextId, owned);
        // Opening, selecting, and closing a tab are all the person acting on
        // their own view, so the surface is theirs to drive afterwards. It
        // grants no origin on its own: a new tab starts blank and reaches an
        // origin only through the navigation guard.
        owned.control = "user";
        if (command.kind === "open") {
          if (owned.tabs.length >= owned.policy.maxConcurrentTabs) {
            throw new Error("Octant Browser context is already at its tab limit.");
          }
          const tabId = `${String(contextId)}:${owned.nextTabOrdinal}`;
          owned.nextTabOrdinal += 1;
          const opened = openTabView(contextId, owned, tabId);
          await opened.view.webContents.loadURL("about:blank");
          showTab(owned, opened);
        } else {
          const index = owned.tabs.findIndex((tab) => tab.tabId === command.tabId);
          const tab = owned.tabs[index];
          if (tab === undefined) throw new Error("Octant Browser tab is unknown.");
          if (command.kind === "select") {
            showTab(owned, tab);
          } else {
            // The context is the tab: closing the only page would leave a
            // surface with nothing to show, which is a context close and the
            // caller's decision, not this command's.
            if (owned.tabs.length === 1) {
              throw new Error("Octant Browser cannot close a context's only tab.");
            }
            forgetTab(String(contextId), owned, tab);
          }
        }
        const state = readState(contextId, owned);
        publish(contextId, owned);
        return state;
      });
    },
    /**
     * The pages of one stored profile in one window, for an extension in that
     * profile. A Private page has no profile key a stored profile shares, so it
     * is never listed, and a page of another window or profile is not either.
     */
    profileTabs: (
      profile: BrowserContextPolicy["profile"],
      windowId: string,
    ): ReadonlyArray<ProfileTab> => profileTabsOf(profile, windowId),
    /**
     * Open a page in the window's shown context of a profile, for an extension.
     * Only an origin that context already admits is reachable: an extension is
     * not the person browsing, so it can neither widen what the agent may act
     * on nor grant itself an origin.
     */
    openProfileTab: async (
      profile: BrowserContextPolicy["profile"],
      windowId: string,
      url: string | undefined,
    ): Promise<ProfileTabResult> => {
      const shown = shownSurface(profile, windowId);
      if (shown === undefined) return { status: "no-page" };
      const [contextId, owned] = shown;
      if (url !== undefined && !extensionMayReach(owned, url)) return { status: "origin-refused" };
      return queueSurfaceAction(owned, async (): Promise<ProfileTabResult> => {
        if (owned.tabs.length >= owned.policy.maxConcurrentTabs) return { status: "tab-limit" };
        const tabId = `${contextId}:${owned.nextTabOrdinal}`;
        owned.nextTabOrdinal += 1;
        const opened = openTabView(contextId, owned, tabId);
        showTab(owned, opened);
        owned.extensionLoads += 1;
        try {
          await opened.view.webContents.loadURL(url ?? "about:blank");
        } catch {
          // A page that fails to load is still a page the person can see.
        } finally {
          owned.extensionLoads -= 1;
        }
        publish(contextId, owned);
        const tab = profileTabsOf(profile, windowId).find((entry) => entry.tabId === tabId);
        return tab === undefined ? { status: "no-page" } : { status: "tab", tab };
      });
    },
    /** Navigate or select one profile page by its numeric id, under the same rule as opening. */
    updateProfileTab: async (
      profile: BrowserContextPolicy["profile"],
      windowId: string,
      id: number,
      change: { readonly url?: string; readonly active?: boolean },
    ): Promise<ProfileTabResult> => {
      for (const [contextId, owned] of surfaces) {
        if (owned.owner.windowId !== windowId) continue;
        if (browserProfileKey(owned.policy.profile) !== browserProfileKey(profile)) continue;
        const tab = owned.tabs.find((entry) => entry.view.webContents.id === id);
        if (tab === undefined) continue;
        if (change.url !== undefined && !extensionMayReach(owned, change.url)) {
          return { status: "origin-refused" };
        }
        return queueSurfaceAction(owned, async (): Promise<ProfileTabResult> => {
          if (change.active === true) showTab(owned, tab);
          if (change.url !== undefined) {
            owned.extensionLoads += 1;
            try {
              await tab.view.webContents.loadURL(change.url);
            } catch {
              // The address is the person's to see failing in the page.
            } finally {
              owned.extensionLoads -= 1;
            }
          }
          publish(contextId, owned);
          const updated = profileTabsOf(profile, windowId).find((entry) => entry.id === id);
          return updated === undefined ? { status: "no-page" } : { status: "tab", tab: updated };
        });
      }
      return { status: "no-page" };
    },
    state: (contextId: BrowserContextId | string): BrowserSurfaceState =>
      readState(contextId, surface(contextId)),
    closeContext,
    hasOwnerContexts: (windowId: string): boolean =>
      [...surfaces.values()].some((owned) => owned.owner.windowId === windowId),
    closeOwnerContexts: async (windowId: string): Promise<void> => {
      const ownedIds = [...surfaces.entries()]
        .filter(([, owned]) => owned.owner.windowId === windowId)
        .map(([contextId]) => contextId);
      await Promise.all(
        ownedIds.map(async (contextId) => {
          await closeContext(contextId);
          for (const listener of goneListeners) {
            try {
              listener(contextId);
            } catch {
              /* Cleanup must reach every owner. */
            }
          }
        }),
      );
    },
    closeAll: async (): Promise<void> => {
      await persistentOwner.restart();
      await Promise.all([...surfaces.keys()].map(closeContext));
    },
    /**
     * Close every page that lives in one stored profile, and tell the server
     * each one is gone. Clearing a profile's storage under an open page would
     * leave the page signed in until its next request, so the pages go first.
     */
    closeProfileContexts: async (profile: BrowserContextPolicy["profile"]): Promise<void> => {
      const key = browserProfileKey(profile);
      const ownedIds = [...surfaces.entries()]
        .filter(([, owned]) => browserProfileKey(owned.policy.profile) === key)
        .map(([contextId]) => contextId);
      await Promise.all(
        ownedIds.map(async (contextId) => {
          await closeContext(contextId);
          for (const listener of goneListeners) {
            try {
              listener(contextId);
            } catch {
              /* Cleanup must reach every owner. */
            }
          }
        }),
      );
    },
  });

  /** The context of a profile that is on screen in a window; the page a popup acts on. */
  function shownSurface(
    profile: BrowserContextPolicy["profile"],
    windowId: string,
  ): [string, OwnedSurface] | undefined {
    const key = browserProfileKey(profile);
    for (const [contextId, owned] of surfaces) {
      if (owned.owner.windowId !== windowId) continue;
      if (browserProfileKey(owned.policy.profile) !== key) continue;
      if (
        (owned.shellWindow === undefined || owned.shellWindow.isDestroyed()) &&
        !(options.isEmbeddedOwner?.(windowId) === true && owned.presentation.visible)
      )
        continue;
      return [contextId, owned];
    }
    return undefined;
  }

  function profileTabsOf(
    profile: BrowserContextPolicy["profile"],
    windowId: string,
  ): ReadonlyArray<ProfileTab> {
    const key = browserProfileKey(profile);
    const tabs: ProfileTab[] = [];
    for (const [contextId, owned] of surfaces) {
      if (owned.owner.windowId !== windowId) continue;
      if (browserProfileKey(owned.policy.profile) !== key) continue;
      const shown =
        (owned.shellWindow !== undefined && !owned.shellWindow.isDestroyed()) ||
        (options.isEmbeddedOwner?.(windowId) === true && owned.presentation.visible);
      for (const tab of owned.tabs) {
        const id = tab.contentsId;
        if (id === undefined) continue;
        tabs.push({
          id,
          contextId,
          tabId: tab.tabId,
          url: tab.view.webContents.getURL(),
          title: tab.view.webContents.getTitle(),
          active: shown && tab.tabId === owned.activeTabId,
        });
      }
    }
    return tabs;
  }

  async function createContext(input: {
    readonly contextId: BrowserContextId | string;
    readonly owner: BrowserSurfaceOwner;
    readonly policy: BrowserContextPolicy;
  }): Promise<void> {
    if (input.policy.profileMode !== "isolated") {
      throw new Error("Octant Browser supports isolated profiles only.");
    }
    if (surfaces.has(input.contextId)) throw new Error("Browser context already exists.");
    if (
      !ownerAvailable(input.owner) ||
      (input.owner.kind !== "execution" && persistentOwner.reserves(String(input.contextId)))
    ) {
      throw new Error("Octant Browser owner is not a native Project window.");
    }
    const firstTabId = `${String(input.contextId)}:1`;
    const owned: OwnedSurface = {
      pointSelection: undefined,
      lifetime: new AbortController(),
      pointSelectionTimer: undefined,
      selectionRelease: undefined,
      keyboardMenu: undefined,
      pageEditMenu: new BrowserPageEditMenu(),
      presentation: new BrowserPresentation(),
      textComposition: new BrowserTextComposition({
        current: () =>
          surfaces.get(input.contextId) === owned &&
          embeddedOwner(owned.owner) &&
          owned.presentation.visible,
        source: () => {
          const view = contentsView(owned);
          const source: BrowserTextSource = {
            editor: async () => {
              const observed = await humanEditor(view);
              return observed === undefined ? undefined : presentedEditor(observed);
            },
            apply: async (editorId, edit, authorized) => {
              if (view.webContents.isDestroyed()) return false;
              // A password field never composes: its candidate would pass
              // through a local input context the secure field must not use.
              const editable = (target: BrowserEditableTarget | undefined) =>
                target !== undefined &&
                String(target.id) === String(editorId) &&
                target.kind !== "secure";
              const target = await humanTarget(view);
              if (!editable(target) || view.webContents.isDestroyed() || !authorized())
                return false;
              // Input commands go to the page, which delivers them to its
              // focused frame, on the same site or another.
              return withDebugger(view, async (send) => {
                const latest = await humanTarget(view);
                if (!editable(latest) || view.webContents.isDestroyed() || !authorized())
                  return false;
                // Only cancellation may outlive visibility. The captured view
                // and document-start field incarnation still have to match.
                // An agent action that began while this edit awaited its field
                // owns the surface now; only cancellation still reaches it.
                if (
                  edit.phase !== "cancel" &&
                  (owned.control === "agent" ||
                    surfaces.get(input.contextId) !== owned ||
                    !owned.presentation.visible ||
                    !embeddedOwner(owned.owner) ||
                    contentsView(owned) !== view)
                )
                  return false;
                if (edit.phase !== "cancel") {
                  owned.control = "user";
                  owned.personInputs++;
                  for (const listener of personInputListeners) {
                    try {
                      listener(input.contextId);
                    } catch {
                      /* Isolate observers. */
                    }
                  }
                }
                if (edit.phase === "update")
                  await send("Input.imeSetComposition", {
                    text: edit.text,
                    selectionStart: edit.selectionStart,
                    selectionEnd: edit.selectionEnd,
                  });
                else if (edit.phase === "commit")
                  await send("Input.insertText", { text: edit.text });
                else
                  await send("Input.imeSetComposition", {
                    text: "",
                    selectionStart: 0,
                    selectionEnd: 0,
                  });
                return true;
              });
            },
          };
          return source;
        },
      }),
      owner: input.owner,
      policy: input.policy,
      tabs: [],
      activeTabId: firstTabId,
      nextIconRevision: 1,
      nextTabOrdinal: 2,
      lastBounds: undefined,
      userGrantedOrigins: [],
      credentialSubmitOrigins: undefined,
      extensionLoads: 0,
      actionTail: Promise.resolve(),
      humanInputTail: Promise.resolve(),
      control: "idle",
      personNavigation: false,
      ownerNavigationRestricted: false,
      shellWindow: undefined,
      unreportedDialogs: [],
      armedDialogAnswer: undefined,
      consoleErrors: [],
      consoleWarnings: [],
      failedRequests: [],
      httpErrors: [],
      diagnosticSeq: 0,
      downloads: new DesktopDownloadHold(options.downloadRoot),
      personInputs: 0,
      snapshotPersonInputs: 0,
      lastHumanPress: 0,
      inFlight: 0,
      lastUsedAt: Date.now(),
      hibernated: undefined,
      waking: undefined,
      previewTakenAt: 0,
      previewPending: false,
      lastPublishedJson: undefined,
      lastPublishedWindow: undefined,
    };
    openTabView(input.contextId, owned, firstTabId);
    surfaces.set(input.contextId, owned);
  }

  async function closeContext(contextId: BrowserContextId | string): Promise<void> {
    const owned = surfaces.get(contextId);
    if (owned === undefined) return;
    clearPointSelection(owned);
    owned.lifetime.abort();
    pairedControls.reclaim(owned);
    credentialFill.forget(owned);
    surfaces.delete(contextId);
    void owned.textComposition.close();
    closeEditingMenu(owned);
    owned.presentation.close();
    dropRecording(owned);
    const closing = owned.tabs;
    owned.tabs = [];
    for (const tab of closing) {
      tab.faviconFetch?.controller.abort();
      tab.faviconFetch = undefined;
      tab.view.setVisible(false);
      owned.shellWindow?.contentView.removeChildView(tab.view);
      tab.releasePopups();
      forgetWebContents(tab);
      closeSurfaceView(tab.view, tab.contents);
    }
    await owned.downloads.dispose();
    persistentOwner.contextEnded(String(contextId));
  }
}

export type ReturnTypeOfBrowserSurfaceHost = ReturnType<typeof createBrowserSurfaceHost>;

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw signal.reason ?? new Error("Browser action was interrupted.");
}

async function queueSurfaceAction<T>(
  owned: OwnedSurface,
  action: () => Promise<T>,
  lane: "actionTail" | "humanInputTail" = "actionTail",
): Promise<T> {
  const previous = owned[lane];
  let release!: () => void;
  const completed = new Promise<void>((resolve) => {
    release = resolve;
  });
  owned[lane] = previous.catch(() => undefined).then(() => completed);
  owned.inFlight += 1;
  try {
    await previous.catch(() => undefined);
    return await action();
  } finally {
    owned.inFlight -= 1;
    owned.lastUsedAt = Date.now();
    release();
  }
}

/**
 * End the person's search on a tab, clearing its highlight. True when a live
 * search ended, so the window that shows its count can be told.
 */
function endFind(tab: OwnedTab): boolean {
  if (tab.findRequestId === undefined) return false;
  tab.findRequestId = undefined;
  if (!tab.contents.isDestroyed()) tab.contents.stopFindInPage?.("clearSelection");
  return true;
}

/**
 * A point in the view's own coordinates, as its input events report it, in
 * the page's CSS pixels, which is what a hit test reads. The view's points do
 * not change with page zoom; the page's pixels do, so off 100% the raw point
 * names a different element than the one under the pointer.
 */
function pagePointOf(
  view: BrowserSurfaceViewPort,
  x: number,
  y: number,
): { readonly x: number; readonly y: number } {
  const factor = view.webContents.getZoomFactor?.() ?? 1;
  const zoom = Number.isFinite(factor) && factor > 0 ? factor : 1;
  return { x: x / zoom, y: y / zoom };
}

function contentsView(owned: OwnedSurface): BrowserSurfaceViewPort {
  return activeTab(owned).view;
}

function activeTab(owned: OwnedSurface): OwnedTab {
  const tab = owned.tabs.find((candidate) => candidate.tabId === owned.activeTabId);
  if (tab === undefined) throw new Error("Octant Browser context has no open tab.");
  return tab;
}

/** A page of a stored profile as an extension in that profile sees it. */
export interface ProfileTab {
  /** The page's Electron id, which is also the id the extension uses. */
  readonly id: number;
  readonly contextId: string;
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  readonly active: boolean;
}

export type ProfileTabResult =
  | { readonly status: "tab"; readonly tab: ProfileTab }
  | { readonly status: "no-page" | "origin-refused" | "tab-limit" };

/** An extension reaches only an address the context already admits, or a blank page. */
function extensionMayReach(owned: OwnedSurface, target: string): boolean {
  if (target === "about:blank") return true;
  return (
    originAllowed(target, owned.policy.allowedOrigins) ||
    originAllowed(target, owned.userGrantedOrigins)
  );
}

/**
 * May this navigation proceed, and does it grant its origin?
 *
 * A person following a link or typing an address is browsing, so the origin
 * they reach joins the origins their own view may show. Nothing else grants:
 * while the agent drives, or while nobody has touched the surface at all, the
 * allowlist is exactly what approval made it and a page cannot widen it by
 * navigating itself.
 */
function navigationMainFrame(
  event: unknown,
  details: ReadonlyArray<unknown>,
  knownMainFrame: boolean,
): boolean {
  if (
    typeof event === "object" &&
    event !== null &&
    "isMainFrame" in event &&
    typeof event.isMainFrame === "boolean"
  )
    return event.isMainFrame;
  // Deprecated positional fields remain documented for installed Electron versions.
  if (typeof details[2] === "boolean") return details[2];
  return knownMainFrame;
}

function admitNavigation(
  owned: OwnedSurface,
  target: string,
  credentialSubmitView?: BrowserSurfaceViewPort,
  allowPersonOriginGrant = true,
): boolean {
  const temporary = owned.credentialSubmitOrigins;
  if (temporary !== undefined && temporary.expires <= Date.now())
    owned.credentialSubmitOrigins = undefined;
  if (
    credentialSubmitView !== undefined &&
    temporary?.view === credentialSubmitView &&
    temporary.expires > Date.now() &&
    originAllowed(target, temporary.origins)
  )
    return true;
  if (originAllowed(target, owned.policy.allowedOrigins)) return true;
  if (originAllowed(target, owned.userGrantedOrigins)) return true;
  // Only while the person is demonstrably driving. "idle" is nobody's action:
  // a surface nobody has touched must not grant itself an origin because a
  // page redirected on load.
  if (!allowPersonOriginGrant || owned.control !== "user" || owned.extensionLoads > 0) return false;
  const origin = originOf(target);
  if (origin === undefined) return false;
  if (owned.userGrantedOrigins.length >= MAX_USER_GRANTED_ORIGINS) {
    owned.userGrantedOrigins.shift();
  }
  owned.userGrantedOrigins.push(origin);
  return true;
}

/**
 * Refuse to let the agent touch a page approval never covered.
 *
 * Only `policy.allowedOrigins` counts. The origins the person reached for
 * themselves are deliberately not consulted: browsing somewhere is the user's
 * action, and treating it as approval would let any link the user follows hand
 * the agent a page it was never granted.
 */
function refuseUnapprovedPage(
  owned: OwnedSurface,
  contents: BrowserSurfaceViewPort["webContents"],
): void {
  const showing = contents.getURL();
  if (showing === "" || originAllowed(showing, owned.policy.allowedOrigins)) return;
  throw new Error("Octant Browser will not act on a page outside this context's allowed origins.");
}

function originOf(target: string): string | undefined {
  try {
    return new URL(normalizeUrl(target)).origin;
  } catch {
    return undefined;
  }
}

class BrowserSecretOriginError extends Error {}

function isSameOriginSecretFrame(url: string, expectedOrigin: string): boolean {
  return url === "about:blank" || url === "about:srcdoc" || exactHttpOrigin(url) === expectedOrigin;
}

function exactHttpOrigin(target: string): string | undefined {
  try {
    const parsed = new URL(target);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

function secretSurfaceOriginRefusal(
  owned: OwnedSurface,
  contents: BrowserSurfaceViewPort["webContents"],
  expectedOrigin: string | undefined,
):
  | {
      readonly status: "refused";
      readonly reason: "unapproved-page";
      readonly message: string;
    }
  | undefined {
  const showing = contents.getURL();
  if (showing === "" || !originAllowed(showing, owned.policy.allowedOrigins)) {
    return {
      status: "refused",
      reason: "unapproved-page",
      message: "The current page is outside this Browser's approved origins.",
    };
  }
  if (expectedOrigin !== undefined && exactHttpOrigin(showing) !== expectedOrigin) {
    return {
      status: "refused",
      reason: "unapproved-page",
      message: "The page moved to another site before typing the secret.",
    };
  }
  return undefined;
}

/** The active page's icon, only while the page is still on the site that declared it. */
function activeFavicon(owned: OwnedSurface): string | undefined {
  const tab = owned.tabs.find((candidate) => candidate.tabId === owned.activeTabId);
  if (tab === undefined || tab.favicon === undefined) return undefined;
  return originOf(tab.contents.getURL()) === tab.favicon.pageOrigin
    ? tab.favicon.dataUrl
    : undefined;
}

function readState(contextId: string, owned: OwnedSurface): BrowserSurfaceState {
  if (owned.hibernated !== undefined) {
    // Read from what hibernation kept; reading state does not reopen a page.
    const active = owned.hibernated.find((tab) => tab.tabId === owned.activeTabId);
    return {
      ...(owned.pointSelection === undefined ? {} : { pointSelection: owned.pointSelection.state }),
      contextId,
      url: (active?.url ?? "").slice(0, 4_096),
      title: (active?.title ?? "").slice(0, 1_024),
      loading: false,
      canGoBack: false,
      canGoForward: false,
      control: owned.control,
      tabs: owned.hibernated.map((tab) => ({
        tabId: tab.tabId,
        url: tab.url.slice(0, 4_096),
        title: tab.title.slice(0, 1_024),
      })),
      activeTabId: owned.activeTabId,
    };
  }
  const view = contentsView(owned);
  const contents = view.webContents;
  return {
    ...(owned.pointSelection === undefined ? {} : { pointSelection: owned.pointSelection.state }),
    // A presentation's own state carries no zoom; its page is never zoomed.
    ...(view.human === undefined ? { zoomFactor: contents.getZoomFactor?.() ?? 1 } : {}),
    contextId,
    url: contents.getURL().slice(0, 4_096),
    title: contents.getTitle().slice(0, 1_024),
    loading: contents.isLoading(),
    canGoBack: contents.navigationHistory.canGoBack(),
    canGoForward: contents.navigationHistory.canGoForward(),
    control: owned.control,
    ...(owned.focusedContents === contents ? { focused: true } : {}),
    tabs: owned.tabs.map((tab) => ({
      tabId: tab.tabId,
      url: tab.view.webContents.getURL().slice(0, 4_096),
      title: tab.view.webContents.getTitle().slice(0, 1_024),
    })),
    activeTabId: owned.activeTabId,
  };
}

function normalizeBounds(bounds: BrowserSurfaceBounds): BrowserSurfaceBounds {
  if (
    ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
    bounds.x < 0 ||
    bounds.y < 0 ||
    bounds.width < 1 ||
    bounds.height < 1
  ) {
    throw new Error("Octant rejected invalid Browser surface bounds.");
  }
  return {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height),
  };
}

function originAllowed(target: string, allowedOrigins: ReadonlyArray<string>): boolean {
  return target === "about:blank" || navigationOriginAllowed(target, allowedOrigins);
}

/** The load this tab is expecting is the one Chromium reports, spelling aside. */
function sameNamedNavigationUrl(observed: string, named: string): boolean {
  try {
    return normalizeUrl(observed) === named;
  } catch {
    return false;
  }
}

async function loadNamedBrowserUrl(
  owned: OwnedSurface,
  tab: OwnedTab,
  target: string,
  kind: NamedBrowserLoad["kind"],
  /** The act's own checks, repeated after waiting for the old page to stop. */
  beforeLoad: () => void,
): Promise<void> {
  const url = normalizeUrl(target);
  const named: NamedBrowserLoad = {
    kind,
    origin: originOf(url),
    url,
    started: false,
  };
  await stopLoading(tab);
  if (!owned.tabs.includes(tab) || tab.view.webContents.isDestroyed())
    throw new Error("Octant Browser tab closed before its page could open.");
  beforeLoad();
  tab.namedLoad = named;
  try {
    await tab.view.webContents.loadURL(url);
  } catch (error) {
    if (named.refusedUrl !== undefined) throw new BrowserNavigationBlockedError(named.refusedUrl);
    throw error;
  } finally {
    if (tab.namedLoad === named) tab.namedLoad = undefined;
  }
}

/**
 * Stops the page this tab is still loading and waits until it has stopped.
 * Stopping a committed page reports that page's ERR_ABORTED a moment later,
 * and Electron's `loadURL` rejects with any main-frame load failure that
 * arrives while it waits: a navigate started at once failed with the old
 * page's abort, naming the old address, though the new page went on to load.
 * The wait is bounded because a page that never reports stopping must not
 * hold the navigate.
 */
async function stopLoading(tab: OwnedTab): Promise<void> {
  const contents = tab.view.webContents;
  if (!contents.isLoading()) {
    contents.stop();
    return;
  }
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const stopped = new Promise<void>((resolve) => {
    tab.stoppedLoading = resolve;
    deadline = setTimeout(resolve, STOP_LOADING_WAIT_MS);
  });
  try {
    contents.stop();
    await stopped;
  } finally {
    clearTimeout(deadline);
    tab.stoppedLoading = undefined;
  }
}

function navigationHasInitiator(event: unknown): boolean {
  return (
    typeof event === "object" && event !== null && "initiator" in event && event.initiator != null
  );
}

function navigationUrl(event: unknown, details: readonly unknown[]): unknown {
  const eventUrl =
    typeof event === "object" && event !== null && "url" in event
      ? (event as { readonly url?: unknown }).url
      : undefined;
  if (typeof eventUrl === "string") return eventUrl;
  for (const detail of details) {
    if (typeof detail === "string") return detail;
    if (typeof detail === "object" && detail !== null && "url" in detail) {
      const candidate = (detail as { readonly url?: unknown }).url;
      if (typeof candidate === "string") return candidate;
    }
  }
  return undefined;
}

const executionViewCurrent = new WeakMap<BrowserSurfaceViewPort, () => boolean>();
function checkExecutionView(view: BrowserSurfaceViewPort): void {
  if (executionViewCurrent.get(view)?.() === false)
    throw new Error("Browser execution owner is no longer available.");
}

function execute(
  view: BrowserSurfaceViewPort,
  code: string,
  userGesture = false,
): Promise<unknown> {
  if (executionViewCurrent.get(view)?.() === false)
    return Promise.reject(new Error("Browser execution owner is no longer available."));
  // A WebContentsView that has never committed a document queues script
  // evaluations without ever settling them: the call hangs and, because the
  // broker serializes a surface's actions, every later action waits behind it.
  // getURL() is "" exactly while no document exists, so fail the call instead.
  if (view.webContents.getURL() === "") {
    return Promise.reject(new Error("Octant Browser has no page loaded."));
  }
  return view.webContents.executeJavaScriptInIsolatedWorld(
    ISOLATED_WORLD_ID,
    [{ code }],
    userGesture,
  );
}

/**
 * Run the shared page reader in the isolated world. Its source is handed over
 * whole, which is why it keeps no helpers outside its own body.
 */
async function readPage(
  view: BrowserSurfaceViewPort,
  request: BrowserPageReadRequest,
): Promise<BrowserPageReadResult> {
  const result = await execute(view, `(${readBrowserPage.toString()})(${JSON.stringify(request)})`);
  if (typeof result !== "object" || result === null || !("mode" in result)) {
    throw new Error("Browser page read returned nothing.");
  }
  return result as BrowserPageReadResult;
}

/**
 * Read or call the tools the page in front declares, in the isolated world,
 * where a page's own scripts cannot replace the reader. A call fills the
 * form's fields and submits it there, which the page's handlers see as
 * ordinary DOM events.
 */
async function readPageTools(
  view: BrowserSurfaceViewPort,
  request: BrowserPageToolsRequest,
): Promise<BrowserPageToolsResult> {
  const result = await execute(
    view,
    `(${readBrowserPageTools.toString()})(${JSON.stringify(request)})`,
    true,
  );
  if (typeof result !== "object" || result === null || !("mode" in result)) {
    throw new Error("Browser page tools read returned nothing.");
  }
  return result as BrowserPageToolsResult;
}

/** The page outline and what each of its refs names, under the context's protection. */
async function snapshotOf(owned: OwnedSurface): Promise<{
  readonly snapshot: string;
  readonly snapshotRefs: ReadonlyArray<BrowserPageSnapshotRef>;
}> {
  const view = contentsView(owned);
  const reading = {
    mode: "snapshot" as const,
    protectCredentials: owned.policy.credentialFieldProtection,
    // A credential field in any frame withholds every value in every frame.
    withholdValues: await hasSensitiveDocument(view, owned.policy.credentialFieldProtection),
  };
  const limits = { maxRefs: MAX_BROWSER_SNAPSHOT_REFS, maxNodes: MAX_BROWSER_SNAPSHOT_NODES };
  const top = await readPage(view, { ...reading, ...limits });
  if (top.mode !== "snapshot") throw new Error("Browser snapshot is unavailable.");
  // Frames are read through the debugger protocol, so a page without any
  // costs no attachment. A debugger someone else holds leaves them unread.
  const framed = top.snapshot.nodes.some((node) => node.frame !== undefined)
    ? await withFrames(view, owned.policy, (frames) =>
        readFramedBrowserSnapshot<SurfaceFrame | undefined>(
          undefined,
          {
            read: async (frame, budget) => {
              if (frame === undefined) return top.snapshot;
              const read = (await frames.evaluate(
                frame,
                `(${readBrowserPage.toString()})(${JSON.stringify({ ...reading, ...budget })})`,
              )) as BrowserPageReadResult;
              if (read.mode !== "snapshot") throw new Error("Browser snapshot is unavailable.");
              return read.snapshot;
            },
            child: async (frame, selector) => frames.child(frame ?? (await frames.top()), selector),
          },
          limits,
        ),
      ).catch(() =>
        readFramedBrowserSnapshot(
          undefined,
          {
            read: async () => top.snapshot,
            child: async () => ({ status: "excluded" }),
          },
          limits,
        ),
      )
    : top.snapshot;
  return { snapshot: formatBrowserPageSnapshot(framed), snapshotRefs: framed.refs };
}

/**
 * Audit the page in front with the fixed reader, in the isolated world. The
 * performance timeline belongs to the window, so the isolated world reads the
 * entries the page's own scripts would. Frames are not read: the reader counts
 * them, and the answer says they were not audited.
 */
async function auditOf(
  view: BrowserSurfaceViewPort,
  kind: BrowserSurfaceAction["auditKind"],
): Promise<BrowserPageAuditReading> {
  if (kind === "accessibility") {
    const read = await readPage(view, {
      mode: "accessibility",
      maxElements: MAX_BROWSER_AUDIT_ELEMENTS,
      maxPerRule: MAX_BROWSER_AUDIT_FINDINGS_PER_RULE,
    });
    if (read.mode !== "accessibility") throw new Error("Browser audit is unavailable.");
    return { kind: "accessibility", reading: read.reading };
  }
  if (kind !== "performance") throw new Error("An audit names which audit to run.");
  const read = await readPage(view, {
    mode: "performance",
    maxEntries: MAX_BROWSER_AUDIT_TIMELINE_ENTRIES,
  });
  if (read.mode !== "performance") throw new Error("Browser audit is unavailable.");
  return { kind: "performance", reading: read.reading, counters: await pageCounters(view) };
}

/**
 * The browser's own counters for the page, through the debugger protocol.
 * Its duration counters start when the Performance domain is enabled, so only
 * the present-tense counts are read, and the domain is turned off again. While
 * someone else holds the page's developer tools nothing is read.
 */
async function pageCounters(view: BrowserSurfaceViewPort): Promise<BrowserPageCounters> {
  try {
    return await withDebugger(view, async (send) => {
      await send("Performance.enable");
      try {
        return browserPageCounters(await send("Performance.getMetrics"));
      } finally {
        await send("Performance.disable").catch(() => undefined);
      }
    });
  } catch {
    return {
      status: "unavailable",
      reason:
        "The browser's counters could not be read; someone else may hold this page's developer tools.",
    };
  }
}

/** How page code names the element a selector reaches, open shadow roots included. */
function elementExpression(selector: string): string {
  return `(${resolveBrowserElement.toString()})(${scriptString(selector)})`;
}

/**
 * Where a target sits: the document to run page code in, the selector inside
 * it, and where that document starts in the top page's viewport. A target
 * with no frame hop runs in the top document's isolated world, as before; one
 * that steps into frames is followed hop by hop through the debugger
 * protocol, and a frame the context may not enter refuses the action.
 */
interface TargetDocument {
  run(code: string): Promise<unknown>;
  readonly element: string;
  readonly offset: SurfaceFrame["offset"];
  readonly frame?: { readonly frames: SurfaceFrames; readonly frame: SurfaceFrame };
}

async function inTargetDocument<T>(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  target: string,
  use: (document: TargetDocument) => Promise<T>,
  expectedOrigin?: string,
): Promise<T> {
  const { frames: hops, element } = splitBrowserFrameTarget(target);
  if (hops.length === 0) {
    return use({
      run: (code) => execute(view, code),
      element,
      offset: { x: 0, y: 0, scaleX: 1, scaleY: 1 },
    });
  }
  return withFrames(
    view,
    policy,
    async (frames) => {
      let frame = await frames.top();
      for (const hop of hops) {
        const child = await frames.child(frame, hop);
        if (child.status === "excluded") {
          if (expectedOrigin !== undefined) {
            throw new BrowserSecretOriginError(
              "The target frame does not match the secret's approved site.",
            );
          }
          throw new Error(
            "That frame is gone, or its site is outside the sites approved for this page.",
          );
        }
        if (
          expectedOrigin !== undefined &&
          !isSameOriginSecretFrame(child.frame.url, expectedOrigin)
        ) {
          throw new BrowserSecretOriginError(
            "The target frame does not match the secret's approved site.",
          );
        }
        frame = child.frame;
      }
      const reached = frame;
      return use({
        run: (code) => frames.evaluate(reached, code),
        element,
        offset: reached.offset,
        frame: { frames, frame: reached },
      });
    },
    expectedOrigin,
  );
}

function withFrames<T>(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  use: (frames: SurfaceFrames) => Promise<T>,
  expectedOrigin?: string,
): Promise<T> {
  const client = view.webContents.debugger;
  return withDebugger(view, (send) =>
    use(
      surfaceFrames({
        send,
        targets: frameTargetsOf(client),
        admits: (url) =>
          browserFrameAdmitted(url, {
            allowedOrigins: policy.allowedOrigins,
            signedIn: (policy.profile?.kind ?? "private") !== "private",
          }) &&
          (expectedOrigin === undefined || isSameOriginSecretFrame(url, expectedOrigin)),
      }),
    ),
  );
}

async function targetGeometry(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  selector: string | undefined,
  point: { readonly x: number; readonly y: number } | undefined,
  editable: boolean,
  protectCredentials: boolean,
  expectedOrigin?: string,
): Promise<{ readonly x: number; readonly y: number }> {
  const nonTextTypes = JSON.stringify(BROWSER_NON_TEXT_INPUT_TYPES);
  const hintPattern = JSON.stringify(BROWSER_CREDENTIAL_HINT_SOURCE);
  if (point !== undefined) {
    const result = await execute(
      view,
      `(() => {
      const x = ${point.x} * window.innerWidth;
      const y = ${point.y} * window.innerHeight;
      const element = document.elementFromPoint(x, y);
      if (!(element instanceof Element)) throw new Error("Browser target was not found.");
      const tag = element.tagName.toLowerCase();
      const nonText = new Set(${nonTextTypes});
      const inputType = (element.getAttribute("type") ?? "text").toLowerCase();
      const isEditable = tag === "input" ? !nonText.has(inputType) && !element.hasAttribute("disabled") && !element.hasAttribute("readonly") : ((tag === "textarea" && !element.hasAttribute("disabled") && !element.hasAttribute("readonly")) || ((element.getAttribute("contenteditable") ?? "false").toLowerCase() !== "false" && !element.hasAttribute("disabled")));
      if (${editable ? "true" : "false"} && !isEditable) throw new Error("Browser target is not editable.");
      const hint = [element.getAttribute("type"), element.getAttribute("autocomplete"), element.getAttribute("name"), element.id, element.getAttribute("aria-label")].join(" ").toLowerCase();
      if (${protectCredentials ? "true" : "false"} && isEditable && (inputType === "password" || new RegExp(${hintPattern}).test(hint))) throw new Error("Octant will not type into a sensitive or credential field.");
      return { x, y };
    })()`,
    );
    return validPoint(result);
  }
  if (selector === undefined) throw new Error("Browser action requires a selector or point.");
  // The point is found in the target's own frame, credential check included,
  // and moved by where that frame sits in the page.
  return inTargetDocument(
    view,
    policy,
    selector,
    async (target) => {
      const expected = expectedOrigin === undefined ? "undefined" : JSON.stringify(expectedOrigin);
      const point = validPoint(
        await target.run(`(() => {
    const expectedOrigin = ${expected};
    const effectiveOrigin = typeof window !== "undefined" ? (window.origin || (window.location ? window.location.origin : "")) : "";
    if (expectedOrigin !== undefined && effectiveOrigin && effectiveOrigin !== expectedOrigin) {
      throw new Error("Browser secret page origin changed.");
    }
    const element = ${elementExpression(target.element)};
    if (!(element instanceof Element)) throw new Error("Browser target was not found.");
    const tag = element.tagName.toLowerCase();
    const nonText = new Set(${nonTextTypes});
    const inputType = (element.getAttribute("type") ?? "text").toLowerCase();
    const isEditable = tag === "input" ? !nonText.has(inputType) && !element.hasAttribute("disabled") && !element.hasAttribute("readonly") : ((tag === "textarea" && !element.hasAttribute("disabled") && !element.hasAttribute("readonly")) || ((element.getAttribute("contenteditable") ?? "false").toLowerCase() !== "false" && !element.hasAttribute("disabled")));
    if (${editable ? "true" : "false"} && !isEditable) throw new Error("Browser target is not editable.");
    const hint = [element.getAttribute("type"), element.getAttribute("autocomplete"), element.getAttribute("name"), element.id, element.getAttribute("aria-label")].join(" ").toLowerCase();
    if (${protectCredentials ? "true" : "false"} && isEditable && (inputType === "password" || new RegExp(${hintPattern}).test(hint))) {
      throw new Error("Octant will not type into a sensitive or credential field.");
    }
    element.scrollIntoView({ block: "center", inline: "center" });
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) throw new Error("Browser target is not visible.");
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  })()`),
      );
      return {
        x: target.offset.x + target.offset.scaleX * point.x,
        y: target.offset.y + target.offset.scaleY * point.y,
      };
    },
    expectedOrigin,
  );
}

async function clickTarget(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  selector: string | undefined,
  point: { readonly x: number; readonly y: number } | undefined,
  pixelPoint?: { readonly x: number; readonly y: number },
  button: "left" | "right" | "middle" = "left",
  clickCount = 1,
): Promise<void> {
  const target =
    pixelPoint !== undefined
      ? pixelPoint
      : await targetGeometry(view, policy, selector, point, false, false);
  // A touch-emulated page is tapped, as a finger would, not clicked (for ordinary single left clicks).
  const touch = emulationOf(view.webContents.debugger).touch;
  await withDebugger(view, async (send) => {
    if (touch && button === "left" && clickCount === 1) await dispatchTap(send, target);
    else await dispatchTrustedClick(send, target, button, clickCount);
  });
  await waitForPageSettled(view);
}

async function scrollTarget(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  selector: string,
  deltaX: number,
  deltaY: number,
): Promise<void> {
  const scrolled = await inTargetDocument(view, policy, selector, (target) =>
    target.run(`(() => {
    const element = ${elementExpression(target.element)};
    if (!(element instanceof Element)) return "not-found";
    element.scrollBy({ left: ${deltaX}, top: ${deltaY}, behavior: "instant" });
    return "scrolled";
  })()`),
  );
  if (scrolled !== "scrolled") throw new Error("Browser target was not found.");
}

async function inspectSecretField(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  selector: string,
  requireCredentialField = true,
  expectedOrigin?: string,
): Promise<"editable" | "not-editable" | "not-found" | "wrong-origin"> {
  const nonTextTypes = JSON.stringify(BROWSER_NON_TEXT_INPUT_TYPES);
  const credentialAutocomplete = JSON.stringify([
    "current-password",
    "new-password",
    "one-time-code",
    "cc-number",
    "cc-csc",
  ]);
  const credentialOnly = requireCredentialField ? "true" : "false";
  const expected = expectedOrigin === undefined ? "undefined" : JSON.stringify(expectedOrigin);
  try {
    const verdict = await inTargetDocument(
      view,
      policy,
      selector,
      (target) =>
        target.run(`(() => {
        const expectedOrigin = ${expected};
        const effectiveOrigin = typeof window !== "undefined" ? (window.origin || (window.location ? window.location.origin : "")) : "";
        if (expectedOrigin !== undefined && effectiveOrigin && effectiveOrigin !== expectedOrigin) return "wrong-origin";
        const element = ${elementExpression(target.element)};
        if (!(element instanceof Element)) return "not-found";
        const tag = element.tagName.toLowerCase();
        if (tag !== "input" || element.hasAttribute("disabled") || element.hasAttribute("readonly")) return "not-editable";
        const nonText = new Set(${nonTextTypes});
        const inputType = (element.getAttribute("type") ?? "text").toLowerCase();
        if (nonText.has(inputType === "" ? "text" : inputType)) return "not-editable";
        if (${credentialOnly}) {
          const tokens = (element.getAttribute("autocomplete") ?? "").toLowerCase().split(/\\s+/).filter(Boolean);
          const allowedAutocomplete = new Set(${credentialAutocomplete});
          const isCredentialInput =
            inputType === "password" ||
            ((inputType === "" || inputType === "text" || inputType === "tel" || inputType === "number") &&
              tokens.some((token) => allowedAutocomplete.has(token)));
          if (!isCredentialInput) return "not-editable";
        }
        const rect = element.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) return "not-found";
        return "editable";
      })()`),
      expectedOrigin,
    );
    return verdict === "editable" || verdict === "not-editable" || verdict === "wrong-origin"
      ? verdict
      : "not-found";
  } catch (error) {
    if (error instanceof BrowserSecretOriginError) return "wrong-origin";
    return "not-found";
  }
}

async function typeIntoTarget(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  selector: string | undefined,
  value: string | undefined,
  protectCredentials: boolean,
  clear = true,
  expectedOrigin?: string,
): Promise<void> {
  if (value === undefined) throw new Error("Type requires a selector and value.");
  const point = await targetGeometry(
    view,
    policy,
    selector,
    undefined,
    true,
    protectCredentials,
    expectedOrigin,
  );
  if (
    expectedOrigin !== undefined &&
    exactHttpOrigin(view.webContents.getURL()) !== expectedOrigin
  ) {
    throw new Error("Browser secret page origin changed.");
  }
  // On macOS Chromium, Cmd+A only selects all in a text control when CDP
  // carries the `selectAll` editing command; other platforms use Control+A.
  const selectAllModifier =
    process.platform === "darwin" ? MODIFIER_BITS.Meta : MODIFIER_BITS.Control;
  await withDebugger(view, async (send) => {
    if (
      expectedOrigin !== undefined &&
      exactHttpOrigin(view.webContents.getURL()) !== expectedOrigin
    ) {
      throw new Error("Browser secret page origin changed.");
    }
    await dispatchTrustedClick(send, point);
    if (clear) {
      await send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "a",
        code: "KeyA",
        windowsVirtualKeyCode: 65,
        modifiers: selectAllModifier,
        ...(process.platform === "darwin" ? { commands: ["selectAll"] } : {}),
      });
      await send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "a",
        code: "KeyA",
        windowsVirtualKeyCode: 65,
        modifiers: selectAllModifier,
      });
      await send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Backspace",
        code: "Backspace",
        windowsVirtualKeyCode: 8,
      });
      await send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Backspace",
        code: "Backspace",
        windowsVirtualKeyCode: 8,
      });
    } else {
      // Clicking a populated control places the caret at the click point
      // (often the middle of existing text). Move it to the end so append
      // (`clear: false`) always inserts after the existing value.
      const moveEndModifier = process.platform === "darwin" ? 0 : MODIFIER_BITS.Control;
      await send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "End",
        code: "End",
        windowsVirtualKeyCode: 35,
        modifiers: moveEndModifier,
        commands: ["moveToEndOfDocument", "moveToEndOfLine"],
      });
      await send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "End",
        code: "End",
        windowsVirtualKeyCode: 35,
        modifiers: moveEndModifier,
      });
    }
    await send("Input.insertText", { text: value });
  });
}

async function pressFocusedTarget(
  view: BrowserSurfaceViewPort,
  key: string | undefined,
  protectCredentials: boolean,
): Promise<void> {
  if (key === undefined) throw new Error("Press requires a key.");
  const chord = parseBrowserKeyChord(key);
  if (chord === undefined) throw new Error("Press requires a supported key.");
  // A key goes to whatever has focus, a field or the page itself; only a
  // focused credential field refuses it.
  if (protectCredentials) {
    // Focus can sit inside a shadow root, or in a frame: then every frame's
    // focused element is checked, and a frame that cannot be read refuses.
    const focusedProbe = `(() => {
      let element = document.activeElement;
      while (element instanceof HTMLElement && element.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
      if (element instanceof HTMLIFrameElement || element instanceof HTMLFrameElement) return "frame";
      if (!(element instanceof Element) || element === document.body) return false;
      const tag = element.tagName.toLowerCase();
      const nonText = new Set(${JSON.stringify(BROWSER_NON_TEXT_INPUT_TYPES)});
      const inputType = (element.getAttribute("type") ?? "text").toLowerCase();
      const editable = tag === "input" ? !nonText.has(inputType) : (tag === "textarea" || (element.getAttribute("contenteditable") ?? "false").toLowerCase() !== "false");
      if (!editable) return false;
      if (tag === "input" && inputType === "password") return true;
      const hint = [element.getAttribute("type"), element.getAttribute("autocomplete"), element.getAttribute("name"), element.id, element.getAttribute("aria-label")].join(" ").toLowerCase();
      return new RegExp(${JSON.stringify(BROWSER_CREDENTIAL_HINT_SOURCE)}).test(hint);
    })()`;
    let sensitive = await execute(view, focusedProbe);
    if (sensitive === "frame") {
      sensitive = false;
      for (const frame of view.webContents.mainFrame.framesInSubtree) {
        const focused = await frame.executeJavaScript(focusedProbe).catch(() => true);
        if (focused === true) sensitive = true;
      }
    }
    if (sensitive === true) {
      throw new Error("Octant will not type into a sensitive or credential field.");
    }
  }
  const event = keyEvent(chord);
  // On macOS the editing shortcuts are the system's, not the page's: a Command
  // chord reaches a text field as the editing command it stands for.
  const command =
    process.platform === "darwin" && chord.modifiers.includes("Meta")
      ? MAC_EDITING_COMMANDS[
          `${chord.modifiers.includes("Shift") ? "Shift+" : ""}${chord.key.toLowerCase()}`
        ]
      : undefined;
  await withDebugger(view, async (send) => {
    await send("Input.dispatchKeyEvent", {
      type: "keyDown",
      ...event,
      ...(command === undefined ? {} : { commands: [command] }),
    });
    const { text: _text, ...released } = event;
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...released });
  });
}

const MODIFIER_BITS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 } as const;
const MAC_EDITING_COMMANDS: Readonly<Record<string, string>> = {
  a: "selectAll",
  c: "copy",
  x: "cut",
  v: "paste",
  z: "undo",
  "Shift+z": "redo",
};
const NAMED_KEYS: Readonly<Record<string, { code: string; keyCode: number; text?: string }>> = {
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Tab: { code: "Tab", keyCode: 9 },
  Backspace: { code: "Backspace", keyCode: 8 },
  Delete: { code: "Delete", keyCode: 46 },
  Escape: { code: "Escape", keyCode: 27 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  Home: { code: "Home", keyCode: 36 },
  End: { code: "End", keyCode: 35 },
  PageUp: { code: "PageUp", keyCode: 33 },
  PageDown: { code: "PageDown", keyCode: 34 },
  Space: { code: "Space", keyCode: 32, text: " " },
};

/**
 * What Chromium's input protocol needs to deliver one key as a real keyboard
 * would: the key, its physical code, the legacy key code pages still read, the
 * modifier bits, and the text it types when no command modifier is held.
 */
function keyEvent(chord: {
  readonly modifiers: ReadonlyArray<keyof typeof MODIFIER_BITS>;
  readonly key: string;
}): {
  readonly key: string;
  readonly code: string;
  readonly windowsVirtualKeyCode: number;
  readonly modifiers: number;
  readonly text?: string;
} {
  const modifiers = chord.modifiers.reduce((bits, modifier) => bits | MODIFIER_BITS[modifier], 0);
  const commanded = chord.modifiers.some((modifier) => modifier !== "Shift");
  const named = NAMED_KEYS[chord.key];
  if (named !== undefined) {
    return {
      key: chord.key === "Space" ? " " : chord.key,
      code: named.code,
      windowsVirtualKeyCode: named.keyCode,
      modifiers,
      ...(named.text === undefined || commanded ? {} : { text: named.text }),
    };
  }
  const fn = /^F([1-9]|1[0-2])$/.exec(chord.key);
  if (fn?.[1] !== undefined) {
    return {
      key: chord.key,
      code: chord.key,
      windowsVirtualKeyCode: 111 + Number(fn[1]),
      modifiers,
    };
  }
  const upper = chord.key.toUpperCase();
  const shifted = chord.modifiers.includes("Shift");
  const key = /[A-Z]/.test(upper) ? (shifted ? upper : chord.key.toLowerCase()) : chord.key;
  return {
    key,
    code: /[0-9]/.test(chord.key) ? `Digit${chord.key}` : `Key${upper}`,
    windowsVirtualKeyCode: upper.charCodeAt(0),
    modifiers,
    ...(commanded ? {} : { text: key }),
  };
}

async function hoverTarget(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  selector: string | undefined,
) {
  const point = await targetGeometry(view, policy, selector, undefined, false, false);
  await withDebugger(view, async (send) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
  });
}

/**
 * Choose one option of a list by its value or its label, and tell the page the
 * way a person's choice would. The option is set in the isolated world, which
 * shares the document with the page; the events are what a page listens for.
 */
async function selectOption(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  selector: string | undefined,
  choices: ReadonlyArray<string> | undefined,
) {
  if (selector === undefined || choices === undefined || choices.length === 0) {
    throw new Error("Select requires a list and an option.");
  }
  const chosen = await inTargetDocument(view, policy, selector, (target) =>
    target.run(`(() => {
    const element = ${elementExpression(target.element)};
    if (!(element instanceof HTMLSelectElement)) return "not-a-list";
    const wanted = ${JSON.stringify(choices)};
    const options = Array.from(element.options);
    const matched = wanted.map((choice) =>
      options.find((candidate) => candidate.value === choice || candidate.label === choice)
    );
    if (matched.some((option) => option === undefined)) return "no-option";
    if (element.multiple) {
      const selectedSet = new Set(matched);
      for (const option of options) option.selected = selectedSet.has(option);
    } else {
      const first = matched[0];
      if (first === undefined) return "no-option";
      element.value = first.value;
    }
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return "chosen";
  })()`),
  );
  if (chosen === "not-a-list") throw new Error("Browser target is not a list.");
  if (chosen !== "chosen") throw new Error("The list has no option with that value or label.");
}

/**
 * Press on one element, move in steps, and release on another: the pointer
 * path a person's drag takes, so a page that follows pointer or mouse events
 * sees a drag.
 */
async function dragTarget(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  source: string | undefined,
  destination: string | undefined,
) {
  const from = await targetGeometry(view, policy, source, undefined, false, false);
  const to = await targetGeometry(view, policy, destination, undefined, false, false);
  await withDebugger(view, async (send) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x, y: from.y });
    await send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      button: "left",
      buttons: 1,
      clickCount: 1,
      x: from.x,
      y: from.y,
    });
    for (let step = 1; step <= 10; step += 1) {
      await send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        button: "left",
        buttons: 1,
        x: from.x + ((to.x - from.x) * step) / 10,
        y: from.y + ((to.y - from.y) * step) / 10,
      });
    }
    await send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      button: "left",
      buttons: 0,
      clickCount: 1,
      x: to.x,
      y: to.y,
    });
  });
  await waitForPageSettled(view);
}

/**
 * Put files into one file field through Chromium's own file chooser path. The
 * field is found as the page object the protocol hands files to, in its own
 * frame's session, so a field in a frame or a shadow root takes them too.
 */
async function uploadFiles(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  selector: string | undefined,
  files: ReadonlyArray<string> | undefined,
) {
  if (selector === undefined || files === undefined || files.length === 0) {
    throw new Error("Upload requires a file field and files.");
  }
  const { frames: hops, element } = splitBrowserFrameTarget(selector);
  await withFrames(view, policy, async (frames) => {
    let frame = await frames.top();
    for (const hop of hops) {
      const child = await frames.child(frame, hop);
      if (child.status === "excluded") throw new Error("Browser target was not found.");
      frame = child.frame;
    }
    const isFileField = await frames.evaluate(
      frame,
      `(() => { const element = ${elementExpression(element)}; return element instanceof HTMLInputElement && element.type === "file"; })()`,
    );
    if (isFileField !== true) throw new Error("Browser target is not a file field.");
    const field = await frames.objectId(frame, elementExpression(element));
    if (field === undefined) throw new Error("Browser target was not found.");
    await view.webContents.debugger.sendCommand(
      "DOM.setFileInputFiles",
      { files: [...files], objectId: field },
      frame.sessionId,
    );
  });
}

/** The id the agent knows a tab by: `t` and the tab's ordinal in its context. */
function agentTabId(tabId: string): string {
  return `t${tabId.slice(tabId.lastIndexOf(":") + 1)}`;
}

/** The context's tabs as the agent sees them, after a tab action. */
function agentTabs(owned: OwnedSurface): BrowserSurfaceRuntimeObservation {
  const front = contentsView(owned).webContents;
  const frontShown =
    front.getURL() !== "" &&
    front.getURL() !== "about:blank" &&
    originAllowed(front.getURL(), owned.policy.allowedOrigins);
  return {
    ...(frontShown ? { url: redactedObservationUrl(front.getURL()).slice(0, 4_096) } : {}),
    ...(frontShown && front.getTitle() !== "" ? { title: front.getTitle().slice(0, 1_024) } : {}),
    tabs: owned.tabs.map((tab) => {
      const url = tab.view.webContents.getURL();
      // A tab the person took to a site approval never covered is theirs:
      // the agent learns that it exists, not where it is or what it shows.
      const shown =
        url !== "" && url !== "about:blank" && originAllowed(url, owned.policy.allowedOrigins);
      const title = tab.view.webContents.getTitle();
      return {
        tabId: agentTabId(tab.tabId),
        ...(shown ? { url: redactedObservationUrl(url).slice(0, 4_096) } : {}),
        ...(shown && title !== "" ? { title: title.slice(0, 1_024) } : {}),
        active: tab.tabId === owned.activeTabId,
      };
    }),
  };
}

/** Refuse a ref whose page moved on or whose element is no longer the one named. */
async function refuseStaleTarget(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  selector: string | undefined,
  expected: BrowserSurfaceAction["expected"],
): Promise<void> {
  if (expected === undefined || selector === undefined) return;
  // A ref whose frame is gone, or no longer one the agent may enter, is stale.
  const found = await inTargetDocument(view, policy, selector, async (target) =>
    target.frame === undefined
      ? readPage(view, { mode: "verify", selector: target.element })
      : ((await target.run(
          `(${readBrowserPage.toString()})(${JSON.stringify({ mode: "verify", selector: target.element })})`,
        )) as BrowserPageReadResult),
  ).catch(() => undefined);
  if (found === undefined) throw new BrowserTargetStaleError();
  if (
    found.mode !== "verify" ||
    !browserRefStillMatches(expected, found.element, observedUrl(view.webContents))
  ) {
    throw new BrowserTargetStaleError();
  }
}

function validPoint(value: unknown): { readonly x: number; readonly y: number } {
  if (
    typeof value !== "object" ||
    value === null ||
    !("x" in value) ||
    !("y" in value) ||
    typeof value.x !== "number" ||
    typeof value.y !== "number" ||
    !Number.isFinite(value.x) ||
    !Number.isFinite(value.y)
  ) {
    throw new Error("Browser target geometry is invalid.");
  }
  return { x: value.x, y: value.y };
}

function viewportSize(
  value: unknown,
): { readonly width: number; readonly height: number } | undefined {
  if (
    typeof value !== "object" ||
    value === null ||
    !("width" in value) ||
    !("height" in value) ||
    typeof value.width !== "number" ||
    typeof value.height !== "number" ||
    !Number.isInteger(value.width) ||
    !Number.isInteger(value.height) ||
    value.width < 1 ||
    value.height < 1 ||
    value.width > 8192 ||
    value.height > 8192
  ) {
    return undefined;
  }
  return { width: value.width, height: value.height };
}

async function dispatchTrustedClick(
  send: (method: string, parameters?: Record<string, unknown>) => Promise<unknown>,
  point: { readonly x: number; readonly y: number },
  button: "left" | "right" | "middle" = "left",
  clickCount = 1,
): Promise<void> {
  const buttons = button === "right" ? 2 : button === "middle" ? 4 : 1;
  for (let count = 1; count <= clickCount; count += 1) {
    await send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      button,
      buttons,
      clickCount: count,
      x: point.x,
      y: point.y,
    });
    await send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      button,
      buttons: 0,
      clickCount: count,
      x: point.x,
      y: point.y,
    });
  }
}

async function dispatchTap(
  send: (method: string, parameters?: Record<string, unknown>) => Promise<unknown>,
  point: { readonly x: number; readonly y: number },
): Promise<void> {
  await send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [point],
  });
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/**
 * The protocol overrides of a page's device emulation end when the debugger
 * detaches, so a page that is touch or color-scheme emulated keeps the agent's
 * attachment between actions. `held` marks that attachment as the emulation's.
 */
interface DeviceEmulationState {
  touch: boolean;
  colorScheme: "light" | "dark" | "default";
  held: boolean;
}
const deviceEmulations = new WeakMap<object, DeviceEmulationState>();

/** The size, scale and screen kind a `resize` gave a view, until a restore. */
interface AppliedViewport {
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
  readonly mobile: boolean;
}
/**
 * Electron reports no device emulation back, so what was applied is kept per
 * page; it lives in the view, not the debugger, and outlasts an attachment.
 * A new document may be drawn by a new renderer, and Electron does not say
 * the emulation follows it, so after a main-frame navigation or a renderer
 * that is gone the size is `unknown`: something may still be applied, but
 * not necessarily what was recorded.
 */
const appliedViewports = new WeakMap<object, AppliedViewport | "unknown">();

function forgetAppliedViewport(contents: object): void {
  if (appliedViewports.has(contents)) appliedViewports.set(contents, "unknown");
}

/**
 * The emulation a page's debugger holds. The protocol overrides end when the
 * attachment does, whoever ended it (developer tools opening on the view
 * replace it), so state kept for an attachment that is gone is dropped.
 */
function emulationOf(
  client: BrowserSurfaceViewPort["webContents"]["debugger"],
): DeviceEmulationState {
  const known = deviceEmulations.get(client);
  if (known !== undefined && known.held && !client.isAttached()) {
    known.touch = false;
    known.colorScheme = "default";
    known.held = false;
  }
  if (known !== undefined) return known;
  const fresh: DeviceEmulationState = { touch: false, colorScheme: "default", held: false };
  deviceEmulations.set(client, fresh);
  return fresh;
}

/**
 * Make the agent's page look like another device, on that page's view only:
 * Electron's device emulation sizes it without moving or restyling the
 * person's window, and the protocol sets touch and color scheme for this page
 * alone. A page whose developer tools someone else attached is left alone. Each
 * field changes what it names; a call naming none restores all of them.
 * `beforeSizeChange` runs once nothing can refuse the call any more and only
 * when the page's size changes, or may change: a size set on a page this host
 * has not sized since its last main-frame navigation may be the one it
 * already has, and that is not known.
 */
async function emulateDevice(
  view: BrowserSurfaceViewPort,
  request: BrowserSurfaceAction,
  beforeSizeChange: () => void,
): Promise<void> {
  checkExecutionView(view);
  const contents = view.webContents;
  const client = contents.debugger;
  const restoring = emulationRestore(request);
  const state = emulationOf(client);
  const touch = restoring ? false : (request.touch ?? state.touch);
  const colorScheme = restoring ? "default" : (request.colorScheme ?? state.colorScheme);
  const protocolChange = touch !== state.touch || colorScheme !== state.colorScheme;
  // The action's own dialog guard usually holds the attachment already; when
  // it could not, this attaches. A debugger someone else holds is theirs, and
  // that is found out before the size changes, so a refused call changes
  // nothing. A call that fails while it is being applied (the page closing)
  // may have changed some of it.
  let attachedHere = false;
  if (protocolChange) {
    if (!client.isAttached()) {
      client.attach("1.3");
      agentDebuggers.add(client);
      attachedHere = true;
    } else if (!agentDebuggers.has(client)) {
      throw new Error("Browser automation control is already in use.");
    }
  }
  const applied = appliedViewports.get(contents);
  if (request.viewport !== undefined) {
    const next: AppliedViewport = {
      ...request.viewport,
      deviceScaleFactor: request.deviceScaleFactor ?? 0,
      mobile: request.mobile === true,
    };
    if (
      applied === undefined ||
      applied === "unknown" ||
      applied.width !== next.width ||
      applied.height !== next.height ||
      applied.deviceScaleFactor !== next.deviceScaleFactor ||
      applied.mobile !== next.mobile
    ) {
      beforeSizeChange();
    }
    appliedViewports.set(contents, next);
    contents.enableDeviceEmulation?.({
      screenPosition: request.mobile === true ? "mobile" : "desktop",
      screenSize: request.viewport,
      viewPosition: { x: 0, y: 0 },
      // 0 keeps the screen's own ratio, as a plain size always has.
      deviceScaleFactor: request.deviceScaleFactor ?? 0,
      viewSize: request.viewport,
      scale: 1,
    });
  } else if (restoring && applied !== undefined) {
    // Only this call sizes a view, so one it never sized has nothing to undo.
    beforeSizeChange();
    appliedViewports.delete(contents);
    contents.disableDeviceEmulation?.();
  }
  if (!protocolChange) return;
  deviceEmulations.set(client, state);
  state.held = true;
  try {
    if (touch !== state.touch) {
      checkExecutionView(view);
      await client.sendCommand("Emulation.setTouchEmulationEnabled", {
        enabled: touch,
        maxTouchPoints: 1,
      });
      state.touch = touch;
    }
    if (colorScheme !== state.colorScheme) {
      checkExecutionView(view);
      await client.sendCommand("Emulation.setEmulatedMedia", {
        features: [
          {
            name: "prefers-color-scheme",
            value: colorScheme === "default" ? "" : colorScheme,
          },
        ],
      });
      state.colorScheme = colorScheme;
    }
  } finally {
    // With nothing left to hold, the attachment goes back to the action's
    // guard, which lets it go when the action ends.
    state.held = state.touch || state.colorScheme !== "default";
    if (!state.held && attachedHere) detachAgentDebugger(client);
  }
}

/** A `resize` naming none of its fields restores the page's own size, touch, and color scheme. */
function emulationRestore(request: BrowserSurfaceAction): boolean {
  return (
    request.viewport === undefined &&
    request.touch === undefined &&
    request.colorScheme === undefined
  );
}

/** What the page itself reports about its device, read by a fixed script. */
async function measureEmulation(
  view: BrowserSurfaceViewPort,
): Promise<BrowserEmulationReport | undefined> {
  try {
    const seen = await execute(
      view,
      `({
        width: Math.round(window.innerWidth),
        height: Math.round(window.innerHeight),
        deviceScaleFactor: window.devicePixelRatio,
        touch: navigator.maxTouchPoints > 0 && window.matchMedia("(pointer: coarse)").matches,
        dark: window.matchMedia("(prefers-color-scheme: dark)").matches,
      })`,
    );
    const size = viewportSize(seen);
    if (size === undefined || typeof seen !== "object" || seen === null) return undefined;
    const report = seen as {
      deviceScaleFactor?: unknown;
      touch?: unknown;
      dark?: unknown;
    };
    if (
      typeof report.deviceScaleFactor !== "number" ||
      !(report.deviceScaleFactor > 0 && report.deviceScaleFactor <= 8) ||
      typeof report.touch !== "boolean" ||
      typeof report.dark !== "boolean"
    ) {
      return undefined;
    }
    return {
      ...size,
      deviceScaleFactor: report.deviceScaleFactor,
      touch: report.touch,
      colorScheme: report.dark ? "dark" : "light",
    };
  } catch {
    return undefined;
  }
}

/**
 * Debuggers the agent's own action attached to, so the action's input and
 * capture reuse the attachment instead of mistaking it for someone else's.
 */
const agentDebuggers = new WeakSet<object>();

/**
 * Octant's own attachments a person's page popup watch also holds. Agent
 * actions reuse them; ending an action leaves them attached for the watch.
 */
const humanDebuggers = new WeakSet<object>();
/** Agent actions whose fixed dialog policy is answering on an attachment now. */
const agentDialogGuards = new WeakMap<object, number>();
/** When the last agent action on an attachment ended, so an older page hold is not the person's. */
const agentGuardEnded = new WeakMap<object, number>();
/**
 * Hands a dialog held for the person to an agent action that starts while it is
 * open: the page is blocked behind it, so the action's fixed policy answers it.
 */
const humanDialogHandoffs = new WeakMap<object, (reports: DialogReport[]) => void>();
/** A page that opens more dialogs than this within the window has the rest answered by policy. */
const HUMAN_DIALOG_BURST = 3;
const HUMAN_DIALOG_BURST_MS = 10_000;
/** How soon after a person's press a select list, link menu or file chooser counts as theirs. */
const HUMAN_POPUP_PRESS_MS = 1_500;
/** The page records a press a moment before or after Stable notes dispatching it. */
const HUMAN_PRESS_SLACK_MS = 250;

function webAddress(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 8_192 || !URL.canParse(value)) return undefined;
  const protocol = new URL(value).protocol;
  return protocol === "https:" || protocol === "http:" ? value : undefined;
}

/** Bound page text by UTF16 units without splitting a surrogate pair. */
function boundedPageText(text: string, maximum: number): string {
  const whole = text.toWellFormed();
  if (whole.length <= maximum) return whole;
  let end = maximum - 1;
  if (/[\uD800-\uDBFF]/.test(whole[end - 1] ?? "")) end -= 1;
  return `${whole.slice(0, end)}\u2026`;
}

/** The frame targets each of the agent's attachments has been told of. */
const frameTargets = new WeakMap<object, SurfaceFrameTargets>();

function frameTargetsOf(client: BrowserSurfaceViewPort["webContents"]["debugger"]) {
  const known = frameTargets.get(client);
  if (known !== undefined) return known;
  const watched = watchSurfaceFrameTargets((listener) => {
    client.on?.("message", listener);
    return () => client.removeListener?.("message", listener);
  });
  frameTargets.set(client, watched);
  return watched;
}

/** The person's presentation reaches into the focused nested frame of its hidden window. */
const humanFrameReaches = new WeakMap<BrowserSurfaceViewPort, ReturnType<typeof humanFrameReach>>();

/** The document that holds the person's focus, top or nested; undefined refuses. */
async function humanScope(view: BrowserSurfaceViewPort): Promise<HumanFrameScope | undefined> {
  const top = (world: number, scripts: ReadonlyArray<{ readonly code: string }>) =>
    view.webContents.executeJavaScriptInIsolatedWorld(world, scripts);
  const reach = humanFrameReaches.get(view);
  if (reach !== undefined) return reach.focused(top);
  return (await readBrowserEditableInFrame(top))
    ? undefined
    : { evaluate: top, offset: { x: 0, y: 0, scaleX: 1, scaleY: 1 }, nested: false };
}

/** The focused field, with a page-computed caret moved to where its frame sits in the page. */
async function humanTarget(
  view: BrowserSurfaceViewPort,
): Promise<BrowserEditableTarget | undefined> {
  const scope = await humanScope(view);
  if (scope === undefined) return undefined;
  const target = await readBrowserEditableTarget(scope.evaluate);
  if (target === undefined || target.kind === "text" || target.kind === "secure") return target;
  const caret = mapHumanFramePoint(scope.offset, target.caret);
  return { ...target, caret: { ...caret, width: 0 } };
}

type ObservedEditor = {
  readonly target: BrowserEditableTarget;
  /** In the presentation's CSS pixels; a password field may have none. */
  readonly caret:
    | { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
    | undefined;
};

/**
 * The focused field and its caret. A text control's caret comes from the
 * native text input lookup at its observed offsets, checked against the same
 * field and selection after the lookup; an email or number field and a rich
 * editor give theirs from the page's own layout.
 */
async function humanEditor(view: BrowserSurfaceViewPort): Promise<ObservedEditor | undefined> {
  const target = await humanTarget(view);
  if (target === undefined) return undefined;
  let caret:
    | { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
    | undefined;
  if (target.kind === "text" || target.kind === "secure") {
    caret = view.human?.caret?.(target.selectionStart, target.selectionEnd);
    if (caret === undefined && target.kind === "text") return undefined;
    if (caret !== undefined && !sameBrowserEditableTarget(target, await humanTarget(view)))
      return undefined;
  } else caret = target.caret;
  const shown =
    caret !== undefined &&
    caret.x >= 0 &&
    caret.y >= 0 &&
    caret.x <= MAX_HUMAN_FRAME_WIDTH &&
    caret.y <= MAX_HUMAN_FRAME_HEIGHT &&
    caret.height > 0 &&
    caret.height <= MAX_HUMAN_FRAME_HEIGHT &&
    caret.width >= 0 &&
    caret.width <= MAX_HUMAN_FRAME_WIDTH
      ? caret
      : undefined;
  if (shown === undefined && target.kind !== "secure") return undefined;
  return { target, caret: shown };
}

/** What Nightly may know of the field: never a password field's offsets or caret. */
function presentedEditor(observed: ObservedEditor): HumanBrowserEditor | undefined {
  const { target, caret } = observed;
  if (target.kind === "secure") return { id: target.id, secure: true };
  if (caret === undefined) return undefined;
  return target.kind === "text"
    ? {
        id: target.id,
        selectionStart: target.selectionStart,
        selectionEnd: target.selectionEnd,
        caret,
      }
    : { id: target.id, caret };
}

/** Detach the agent's attachment, forgetting the frame sessions that ended with it. */
function detachAgentDebugger(client: BrowserSurfaceViewPort["webContents"]["debugger"]): void {
  if (humanDebuggers.has(client)) return;
  agentDebuggers.delete(client);
  frameTargets.get(client)?.stop();
  frameTargets.delete(client);
  if (client.isAttached()) client.detach();
}

/** Debuggers a recording is reading frames on; each keeps its attachment between actions. */
const recordingDebuggers = new WeakSet<object>();

/**
 * Whether the agent's attachment must outlive the action that holds it: a
 * page's touch or color-scheme emulation lives on it, and so does a recording.
 */
function attachmentHeld(client: BrowserSurfaceViewPort["webContents"]["debugger"]): boolean {
  return emulationOf(client).held || (client.isAttached() && recordingDebuggers.has(client));
}

/**
 * Start recording the tab in front through its own screencast, at the page's
 * own size, on the agent's attachment, into a video the Browser's own encoder
 * makes in a blank page of Octant's. A recording already running is dropped
 * first: only the call that started one stops it. Each frame is looked at
 * before the next is asked for. Under Strict a frame of a page that holds a
 * credential field, or of an origin the thread did not approve, is left out,
 * as a screenshot of it would be withheld; outside Strict every frame of the
 * recorded tab is kept. A Browser that encodes neither VP9 nor VP8 refuses,
 * and so does a host with no encoder page. A debugger someone else holds is
 * theirs.
 */
async function startRecording(
  owned: OwnedSurface,
  tab: OwnedTab,
  request: BrowserSurfaceAction,
  openEncoder: BrowserSurfaceHostOptions["openRecordingEncoder"],
  signal: AbortSignal | undefined,
  endedEarly: (reason: BrowserRecordingTruncation) => void,
): Promise<void> {
  dropRecording(owned);
  // Absent reads as Strict, so a caller that did not say keeps the check.
  const checksFrames = request.recording?.checksFrames ?? true;
  // Armed before the first wait: a load the person starts while the encoder
  // and screencast are set up must end the recording too, and so must one
  // already in flight, whose page the address does not show yet.
  const starting: RecordingStart = {
    tab,
    checksFrames,
    leftApproval:
      checksFrames && tab.mainLoadTarget !== undefined && !approvedPage(owned, tab.mainLoadTarget),
  };
  owned.recordingStart = starting;
  try {
    await startArmedRecording(owned, tab, request, openEncoder, signal, endedEarly, starting);
  } finally {
    if (owned.recordingStart === starting) owned.recordingStart = undefined;
  }
}

async function startArmedRecording(
  owned: OwnedSurface,
  tab: OwnedTab,
  request: BrowserSurfaceAction,
  openEncoder: BrowserSurfaceHostOptions["openRecordingEncoder"],
  signal: AbortSignal | undefined,
  endedEarly: (reason: BrowserRecordingTruncation) => void,
  starting: RecordingStart,
): Promise<void> {
  const frameRate = request.recording?.frameRate ?? DEFAULT_BROWSER_RECORDING_FRAME_RATE;
  const { checksFrames } = starting;
  const { view } = tab;
  const client = view.webContents.debugger;
  if (client.on === undefined || openEncoder === undefined) {
    throw new BrowserRecordingUnavailableError();
  }
  const encoderPage = await openEncoder().catch(() => undefined);
  if (encoderPage === undefined) throw new BrowserRecordingUnavailableError();
  const bounds = owned.lastBounds;
  const encoder = await startBrowserRecordingEncoder(encoderPage.protocol, {
    width: Math.max(1, Math.round(bounds?.width ?? 1280)),
    height: Math.max(1, Math.round(bounds?.height ?? 720)),
    frameRate,
  }).catch(() => undefined);
  if (encoder === undefined) {
    encoderPage.close();
    throw new BrowserRecordingUnavailableError();
  }
  let attachedHere = false;
  if (!client.isAttached()) {
    try {
      client.attach("1.3");
    } catch {
      encoderPage.close();
      throw new BrowserRecordingUnavailableError();
    }
    agentDebuggers.add(client);
    attachedHere = true;
  } else if (!agentDebuggers.has(client)) {
    encoderPage.close();
    throw new BrowserRecordingUnavailableError();
  }
  const frames = new BrowserRecordingFrames(
    performance.now(),
    browserRecordingLimits(frameRate, request.recording?.maxBytes),
  );
  const video = new BrowserRecordingVideo(frames, encoder, "image/jpeg");
  let tail: Promise<void> = Promise.resolve();
  let ended: RecordingEnd | undefined;
  let lastShownFacts: RecordedTabFacts | undefined;
  let firstFrameLooked = (): void => undefined;
  const firstFrame = new Promise<void>((resolve) => {
    firstFrameLooked = resolve;
  });
  const endCollection = (
    atMs: number,
    reason?: RecordingCut,
    facts?: RecordedTabFacts,
  ): RecordingEnd => {
    ended ??= {
      atMs,
      ...(reason === undefined ? {} : { reason }),
      ...(facts ?? recordedTabFacts(tab)),
    };
    return ended;
  };
  const listener: SurfaceProtocolListener = (_event, method, params) => {
    if (method !== "Page.screencastFrame") return;
    const frame = (params ?? {}) as { readonly data?: unknown; readonly sessionId?: unknown };
    // Read as it arrives: a frame that arrived after the tab left the
    // approval during the start may show the page it left for.
    const afterLeaving = starting.leftApproval;
    tail = tail.then(async () => {
      try {
        if (!frames.recording || typeof frame.data !== "string") return;
        if (checksFrames && afterLeaving) {
          frames.leaveOut();
          return;
        }
        // Under Strict the view's address is read as the frame arrives and
        // again after the credential check, so a frame is kept only if the
        // page stayed on an approved origin throughout: the person can take
        // this view anywhere, and the approval covers only these origins.
        // The credential check fails closed: a page between documents counts
        // as one with a field.
        if (checksFrames) {
          const shown = view.webContents.getURL();
          const admitted = (credentialField: boolean) =>
            browserRecordingFrameKept({
              pageUrl: shown,
              allowedOrigins: owned.policy.allowedOrigins,
              credentialField,
            });
          if (
            !admitted(false) ||
            !admitted(await hasSensitiveDocument(view, owned.policy.credentialFieldProtection)) ||
            view.webContents.getURL() !== shown
          ) {
            frames.leaveOut();
            return;
          }
        }
        const offer = await video.offer(frame.data, performance.now());
        if (offer !== "stopped") lastShownFacts = recordedTabFacts(tab);
        // A bound this frame met stopped the frames without keeping this frame
        // (for example, a frame of a new size painted only after navigation);
        // label the recording with the last page actually kept.
        if (!frames.recording) {
          const first = ended === undefined;
          endCollection(performance.now(), undefined, lastShownFacts);
          if (first && frames.truncated !== undefined) endedEarly(frames.truncated);
          // No later frame can be kept, so the screencast ends and the
          // debugger is let go now rather than at the stop, which a recording
          // has no clock to force.
          const running = owned.recording;
          if (running?.frames === frames) endScreencast(owned, running);
        }
      } catch {
        frames.leaveOut();
      } finally {
        firstFrameLooked();
        // Acknowledged after it was looked at and encoded: the page sends the
        // next frame only then, so a busy page cannot queue frames without
        // bound.
        await client
          .sendCommand("Page.screencastFrameAck", { sessionId: frame.sessionId })
          .catch(() => undefined);
      }
    });
  };
  client.on("message", listener);
  recordingDebuggers.add(client);
  try {
    // No size bound: the frames are the page's own size.
    await client.sendCommand("Page.startScreencast", {
      format: "jpeg",
      quality: 90,
      everyNthFrame: 1,
    });
  } catch {
    client.removeListener?.("message", listener);
    recordingDebuggers.delete(client);
    if (attachedHere && !emulationOf(client).held) detachAgentDebugger(client);
    encoderPage.close();
    throw new BrowserRecordingUnavailableError();
  }
  const recording: SurfaceRecording = {
    tab,
    ended: () => ended,
    endCollection,
    client,
    frames,
    video,
    closeEncoder: encoderPage.close,
    listener,
    settled: () => tail,
    stopWaiting: firstFrameLooked,
    endedEarly,
    checksFrames,
  };
  owned.recording = recording;
  if (owned.recordingStart === starting) owned.recordingStart = undefined;
  // A tab that left the approval while the recording started, or that already
  // shows a page it does not cover, ends the recording now. No committed page
  // at all shows nothing to leave out.
  const shown = view.webContents.getURL();
  if (checksFrames && (starting.leftApproval || (shown !== "" && !approvedPage(owned, shown)))) {
    cutRecording(owned, "unapproved-page");
  }
  // A page that does not repaint sends one frame at the start. Starting
  // returns once it was looked at, as on the headless Browser, so the call's
  // first step (a resize, a click that moves the page on) cannot end the
  // recording before it holds the page it started on. A page that sends none
  // does not hold the call beyond the bound, and a cancelled call not at all.
  let boundTimer: ReturnType<typeof setTimeout> | undefined;
  signal?.addEventListener("abort", firstFrameLooked, { once: true });
  if (signal?.aborted === true) firstFrameLooked();
  try {
    await Promise.race([
      firstFrame,
      new Promise((resolve) => {
        boundTimer = setTimeout(resolve, FIRST_FRAME_WAIT_MS);
        boundTimer.unref?.();
      }),
    ]);
  } finally {
    clearTimeout(boundTimer);
    signal?.removeEventListener("abort", firstFrameLooked);
  }
}

/**
 * Stop the screencast and stop holding the attachment for it. While an agent
 * action runs on that page, the action's dialog guard lets the attachment go
 * when it ends; otherwise (another tab, or no action running) it is let go
 * here, unless an emulation still holds it.
 */
function endScreencast(owned: OwnedSurface, recording: SurfaceRecording): void {
  recording.stopWaiting();
  const { client } = recording;
  try {
    client.removeListener?.("message", recording.listener);
    recordingDebuggers.delete(client);
    void client.sendCommand("Page.stopScreencast").catch(() => undefined);
    const guarded =
      owned.control === "agent" && client === contentsView(owned).webContents.debugger;
    if (!guarded && !emulationOf(client).held && agentDebuggers.has(client)) {
      detachAgentDebugger(client);
    }
  } catch {
    // A page that went away with its tab has nothing left to stop or detach.
  }
}

/** End the context's recording and write its video; nothing running is empty. */
async function finishRecording(
  owned: OwnedSurface,
): Promise<NonNullable<BrowserSurfaceRuntimeObservation["recording"]>> {
  const recording = owned.recording;
  if (recording === undefined) return { status: "empty" };
  owned.recording = undefined;
  // The screencast ends first and the frames it already sent are checked
  // before the frames stop: stopped first, a frame whose credential check was
  // still running when the stop came would be refused as late, and the
  // recording would lose the page's last state.
  // Still collecting at the stop, the recording's last frame is of the page in
  // the tab now; cut short earlier, it is labelled as it was then.
  const ended = recording.ended() ?? recording.endCollection(performance.now());
  endScreencast(owned, recording);
  // A page stuck in its own script would hold the credential check of the last
  // frame; the recording ends without that frame rather than waiting.
  await Promise.race([
    recording.settled(),
    new Promise((resolve) => setTimeout(resolve, 1_000).unref?.()),
  ]);
  recording.frames.stop(ended.atMs, ended.reason);
  let result: Awaited<ReturnType<BrowserRecordingVideo["finish"]>>;
  try {
    result = await recording.video.finish(performance.now());
  } finally {
    recording.closeEncoder();
  }
  if (result.status !== "recorded") return result;
  return {
    status: "recorded",
    // A view over the encoder's bytes, not a copy: a copy here held another
    // 200 MiB in the main process, beside the video and its base64 string.
    dataUrl: `data:video/webm;base64,${Buffer.from(
      result.bytes.buffer,
      result.bytes.byteOffset,
      result.bytes.byteLength,
    ).toString("base64")}`,
    frames: result.frames,
    durationMs: result.durationMs,
    ...(result.truncated === undefined ? {} : { truncated: result.truncated }),
    ...(ended.url === undefined ? {} : { url: ended.url }),
    ...(ended.title === undefined ? {} : { title: ended.title }),
    ...(result.poster === undefined
      ? {}
      : { poster: `data:image/jpeg;base64,${Buffer.from(result.poster).toString("base64")}` }),
  };
}

/**
 * The recorded tab stops being the one in front: another is shown (`front`),
 * by the agent or by the person, or the recorded one closes (`front`
 * undefined). A recording belongs to the tab it started on, so it ends here,
 * as a resize ends it, under what that tab showed; the stop still looks at the
 * frames already received. Without this the screencast went on with a tab
 * behind the one in front, and the stop saved it under the front tab's address.
 */
function leaveRecordedTab(owned: OwnedSurface, front: OwnedTab | undefined): void {
  if (front === owned.recording?.tab) return;
  cutRecording(owned, "tab-changed");
}

/** Whether the approval covers this address; a page with no web origin is not covered. */
function approvedPage(owned: OwnedSurface, url: string | undefined): boolean {
  return browserRecordingFrameKept({
    pageUrl: url,
    allowedOrigins: owned.policy.allowedOrigins,
    credentialField: false,
  });
}

/**
 * Follow the tab's main-page load: where it is going from its start through
 * each redirect, until it commits or fails. A load to a page the approval
 * does not cover ends a Strict recording of the tab, and so does such a
 * commit, as a backstop for a start that was not seen.
 */
function followMainLoad(
  owned: OwnedSurface,
  tab: OwnedTab,
  step: "start" | "redirect" | "commit" | "failed",
  event: unknown,
  details: ReadonlyArray<unknown>,
): void {
  if (step === "failed") {
    // Electron's (event, errorCode, errorDescription, validatedURL, isMainFrame).
    if (details[3] === true) tab.mainLoadTarget = undefined;
    return;
  }
  // `did-navigate` is the main page's own commit.
  if (!navigationMainFrame(event, details, step === "commit")) return;
  if (
    typeof event === "object" &&
    event !== null &&
    "isSameDocument" in event &&
    event.isSameDocument === true
  )
    return;
  const target = navigationUrl(event, details);
  const url = typeof target === "string" ? target : undefined;
  tab.mainLoadTarget = step === "commit" ? undefined : (url ?? "");
  if (!approvedPage(owned, url)) leaveApprovedPages(owned, tab);
}

/**
 * Under Strict, the recorded tab's page starts to load, is redirected to, or
 * commits a page the approval does not cover: the recording ends there and
 * keeps the frames before it. Leaving those frames out instead was not
 * enough: a frame of the other site could reach its check after the view had
 * come back to an approved page, and was then kept under that page's address
 * (seen in CI). Nothing of a page is painted before its load starts, and a
 * start is seen here whether the recording runs, is still starting, or begins
 * while the load is in flight; a starting recording keeps no frame once its
 * tab left the approval, so every frame kept before the end was painted while
 * the tab's page, and any load in flight, were approved.
 */
function leaveApprovedPages(owned: OwnedSurface, tab: OwnedTab): void {
  const starting = owned.recordingStart;
  if (starting?.tab === tab && starting.checksFrames) starting.leftApproval = true;
  const recording = owned.recording;
  if (recording === undefined || recording.tab !== tab || !recording.checksFrames) return;
  cutRecording(owned, "unapproved-page");
}

/**
 * Stop collecting frames now, under what the recorded tab shows now; the stop
 * still looks at the frames already received.
 */
function cutRecording(owned: OwnedSurface, reason: RecordingCut): void {
  const recording = owned.recording;
  if (recording === undefined || recording.ended() !== undefined) return;
  recording.endCollection(performance.now(), reason);
  endScreencast(owned, recording);
  recording.endedEarly(reason);
}

interface RecordedTabFacts {
  readonly url?: string;
  readonly title?: string;
}

/** The recorded tab's address and title, read as an observation reads them. */
function recordedTabFacts(tab: OwnedTab): RecordedTabFacts {
  try {
    const contents = tab.view.webContents;
    const url = contents.getURL();
    const title = contents.getTitle();
    return {
      ...(url === "" ? {} : { url: redactedObservationUrl(url).slice(0, 4_096) }),
      ...(title === "" ? {} : { title: title.slice(0, 1_024) }),
    };
  } catch {
    // A page that went away with its tab has nothing left to read.
    return {};
  }
}

/** Drop a recording without building it: its context is closing or a new one starts. */
function dropRecording(owned: OwnedSurface): void {
  const recording = owned.recording;
  if (recording === undefined) return;
  owned.recording = undefined;
  recording.frames.withhold(performance.now());
  endScreencast(owned, recording);
  recording.closeEncoder();
}

type DialogReport = BrowserDialogReport;

/**
 * Answer the page's own dialogs for as long as an agent's action runs, and
 * record each one: the first by the answer the agent stated with the action,
 * every other by the fixed policy. A dialog left open would hold the page, and
 * the agent behind it, until a person found it. A debugger someone else
 * attached (developer tools) is left alone and the page's dialogs stay theirs.
 */
async function guardDialogs(
  view: BrowserSurfaceViewPort,
  reports: DialogReport[],
  agentAnswer?: BrowserDialogAnswer,
  onAnswerConsumed?: () => void,
): Promise<() => Promise<void>> {
  let stated = agentAnswer;
  const client = view.webContents.debugger;
  // A page that has not loaded yet is guarded too: its first load is when a
  // dialog most often opens.
  // An attachment the device emulation or a recording holds is the agent's
  // own, and one the person's popup watch holds is theirs: the guard listens on
  // it and leaves it attached when the action ends.
  // Read first: it drops what an attachment that is gone used to hold.
  const held = attachmentHeld(client) || humanDebuggers.has(client);
  const reused = client.isAttached() && held;
  if ((client.isAttached() && !reused) || client.on === undefined) return async () => undefined;
  if (!reused) {
    try {
      client.attach("1.3");
    } catch {
      return async () => undefined;
    }
    agentDebuggers.add(client);
  }
  const listener = (_event: unknown, method: string, params: unknown) => {
    if (method !== "Page.javascriptDialogOpening") return;
    const opened = (params ?? {}) as {
      readonly type?: unknown;
      readonly message?: unknown;
    };
    const type = dialogType(typeof opened.type === "string" ? opened.type : "alert");
    const message = typeof opened.message === "string" ? opened.message : "";
    const { promptText, ...decision } = answerBrowserDialog(type, message, stated);
    const consumedStated = stated !== undefined;
    stated = undefined;
    if (consumedStated) onAnswerConsumed?.();
    if (reports.length < 8) reports.push({ type, message: message.slice(0, 512), ...decision });
    void client
      .sendCommand("Page.handleJavaScriptDialog", {
        accept: decision.answer === "accepted",
        ...(promptText === undefined ? {} : { promptText }),
      })
      .catch(() => undefined);
  };
  client.on("message", listener);
  agentDialogGuards.set(client, (agentDialogGuards.get(client) ?? 0) + 1);
  humanDialogHandoffs.get(client)?.(reports);
  // Bounded: a view with no document yet may answer late, and the guard must
  // never hold the action it exists to keep moving.
  await Promise.race([
    client.sendCommand("Page.enable").catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, 1_000)),
  ]);
  return async () => {
    client.removeListener?.("message", listener);
    agentDialogGuards.set(client, Math.max(0, (agentDialogGuards.get(client) ?? 1) - 1));
    agentGuardEnded.set(client, Date.now());
    // The attachment holds the page's touch, color scheme, or recording, or the
    // person's popup watch: it outlives the action.
    if (attachmentHeld(client) || humanDebuggers.has(client)) return;
    detachAgentDebugger(client);
  };
}

/**
 * Check a wait's conditions until they hold or its time runs out. Outside
 * Strict there is no wait ceiling; Strict threads are bounded before reaching
 * the surface host.
 */
async function waitForConditions(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  waitFor: NonNullable<BrowserSurfaceAction["waitFor"]>,
  signal: AbortSignal | undefined,
): Promise<void> {
  const conditions = browserPageConditions(waitFor);
  const timeoutMs = waitFor.timeoutMs ?? DEFAULT_BROWSER_WAIT_MS;
  const deadline = Date.now() + timeoutMs;
  let met: ReadonlyArray<boolean> = conditions.map(() => false);
  while (true) {
    throwIfAborted(signal);
    try {
      // One check never outlives the wait: a page stuck in its own script
      // would otherwise hold the loop past its deadline.
      const checked = await Promise.race([
        checkConditions(view, policy, conditions),
        new Promise<undefined>((resolve) =>
          setTimeout(
            () => resolve(undefined),
            Math.min(2_147_483_647, Math.max(0, deadline - Date.now())),
          ),
        ),
      ]);
      if (checked?.mode === "check") met = checked.met;
    } catch {
      // A page between documents cannot be read; the next check will be.
    }
    if (waitSatisfied(waitFor.match, met)) return;
    if (Date.now() >= deadline) {
      throw new BrowserWaitTimedOutError(describeUnmetWait(timeoutMs, conditions, met));
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * Check wait conditions where each one lives: the page's in one read, and an
 * element a ref found inside a frame in that frame. A frame that is gone holds
 * no element, so its condition reads as an element that is not there.
 */
async function checkConditions(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  conditions: ReturnType<typeof browserPageConditions>,
): Promise<{ readonly mode: "check"; readonly met: ReadonlyArray<boolean> }> {
  const inFrame = (condition: (typeof conditions)[number]) =>
    condition.kind === "element" && splitBrowserFrameTarget(condition.target).frames.length > 0;
  const pageRead = await readPage(view, {
    mode: "check",
    conditions: conditions.map((condition) =>
      inFrame(condition) ? { ...condition, target: ":not(*)" } : condition,
    ),
  });
  const met = pageRead.mode === "check" ? [...pageRead.met] : conditions.map(() => false);
  for (const [index, condition] of conditions.entries()) {
    if (condition.kind !== "element" || !inFrame(condition)) continue;
    const read = await inTargetDocument(
      view,
      policy,
      condition.target,
      async (target) =>
        (await target.run(
          `(${readBrowserPage.toString()})(${JSON.stringify({
            mode: "check",
            conditions: [{ ...condition, target: target.element }],
          })})`,
        )) as BrowserPageReadResult,
    ).catch(() => undefined);
    if (read?.mode === "check") met[index] = read.met[0] === true;
  }
  return { mode: "check", met };
}

/**
 * Give the page a moment to finish what an action started: its load, then a
 * short window in which the document stops changing, bounded either way.
 */
async function settlePage(view: BrowserSurfaceViewPort): Promise<void> {
  await waitForPageSettled(view);
  await execute(
    view,
    `(${awaitQuietPage.toString()})(${JSON.stringify({
      quietMs: BROWSER_SETTLE_QUIET_MS,
      capMs: BROWSER_SETTLE_CAP_MS,
    })})`,
  ).catch(() => undefined);
}

async function withDebugger<T>(
  view: BrowserSurfaceViewPort,
  action: (send: SurfaceProtocolSend) => Promise<T>,
): Promise<T> {
  checkExecutionView(view);
  const client = view.webContents.debugger;
  const send: SurfaceProtocolSend = (method, parameters, sessionId) => {
    checkExecutionView(view);
    return sessionId === undefined
      ? client.sendCommand(method, parameters)
      : client.sendCommand(method, parameters, sessionId);
  };
  if (client.isAttached() && agentDebuggers.has(client)) return action(send);
  if (client.isAttached()) throw new Error("Browser automation control is already in use.");
  client.attach("1.3");
  // Ours while it is attached, so a step inside the action that needs the
  // debugger too reuses it instead of mistaking it for someone else's.
  agentDebuggers.add(client);
  try {
    return await action(send);
  } finally {
    detachAgentDebugger(client);
  }
}

async function waitForPageSettled(view: BrowserSurfaceViewPort): Promise<void> {
  const deadline = Date.now() + BROWSER_SETTLE_CAP_MS;
  while (view.webContents.isLoading() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function hasSensitiveDocument(
  view: BrowserSurfaceViewPort,
  protectCredentials: boolean,
  /**
   * Where the debugger's DOM read runs when a frame refuses the probe. A caller
   * outside the surface's queue passes the queue, so no agent action can adopt
   * the read's attachment and lose it when the read detaches.
   */
  domRead: (read: () => Promise<boolean>) => Promise<boolean> = (read) => read(),
): Promise<boolean> {
  if (!protectCredentials) return false;
  // No committed document means no credential fields and no frame whose
  // script evaluation would settle (see execute).
  if (view.webContents.getURL() === "") return false;
  const probe = `(() => {
    const nonText = new Set(${JSON.stringify(BROWSER_NON_TEXT_INPUT_TYPES)});
    const pattern = new RegExp(${JSON.stringify(BROWSER_CREDENTIAL_HINT_SOURCE)});
    const roots = [document];
    for (let index = 0; index < roots.length; index += 1) {
      for (const element of roots[index].querySelectorAll("*")) {
        if (element.shadowRoot) roots.push(element.shadowRoot);
      }
    }
    return roots.some((root) =>
      Array.from(root.querySelectorAll("input, textarea, [contenteditable]")).some((element) => {
        const tag = element.tagName.toLowerCase();
        const inputType = (element.getAttribute("type") ?? "text").toLowerCase();
        const editable = tag === "input" ? !nonText.has(inputType) : (tag === "textarea" || (element.getAttribute("contenteditable") ?? "false").toLowerCase() !== "false");
        if (!editable) return false;
        if (tag === "input" && inputType === "password") return true;
        const hint = [element.getAttribute("type"), element.getAttribute("autocomplete"), element.getAttribute("name"), element.id, element.getAttribute("aria-label")].join(" ").toLowerCase();
        return pattern.test(hint);
      })
    );
  })()`;
  const frames = view.webContents.mainFrame.framesInSubtree;
  try {
    if (frames.length === 0) return (await execute(view, probe)) === true;
    for (const frame of frames) {
      if ((await frame.executeJavaScript(probe)) === true) return true;
    }
    return false;
  } catch {
    // A frame its page sandboxed without scripts refuses the probe ("Script
    // not run"), and news and shopping pages carry such frames for their ads:
    // failing closed on them withheld every picture of those pages. The
    // debugger reads the DOM whatever a frame's script settings, so the page
    // is checked there, and any frame it cannot read still fails closed.
    return await domRead(() => domHoldsCredentialField(view)).catch(() => true);
  }
}

/** Frame sessions the DOM check follows before it gives up and fails closed. */
const MAX_CREDENTIAL_CHECK_FRAME_SESSIONS = 64;
/** How long one protocol answer of the DOM check may take; a busy frame fails closed. */
const CREDENTIAL_CHECK_SEND_MS = 2_000;
/** How long the whole DOM check may hold its attachment. */
const CREDENTIAL_CHECK_MS = 5_000;

/**
 * Whether any document of the page, read from the debugger's DOM, holds a
 * credential field. A frame on another site is its own target and is read
 * through its own session; a frame element whose document it cannot reach
 * counts as holding one.
 *
 * The read uses only an attachment it makes itself: reading through one an
 * agent's recording, emulation, or popup watch holds would leave the DOM
 * domain on for the rest of it. A debugger already attached fails closed, as
 * every such page did before this read existed.
 */
async function domHoldsCredentialField(view: BrowserSurfaceViewPort): Promise<boolean> {
  checkExecutionView(view);
  const client = view.webContents.debugger;
  if (client.isAttached()) return true;
  client.attach("1.3");
  // Marked as Octant's own, so a popup watch or point selection that starts
  // meanwhile shares it instead of taking it for someone else's.
  agentDebuggers.add(client);
  try {
    const targets = frameTargetsOf(client);
    const deadline = Date.now() + CREDENTIAL_CHECK_MS;
    const send = (
      method: string,
      parameters?: Record<string, unknown>,
      sessionId?: string,
    ): Promise<unknown> => {
      checkExecutionView(view);
      const answer =
        sessionId === undefined
          ? client.sendCommand(method, parameters)
          : client.sendCommand(method, parameters, sessionId);
      // A busy frame can leave a command unanswered; the check fails closed
      // at the bound instead of holding the peek and the surface's queue.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const bound = Math.max(0, Math.min(CREDENTIAL_CHECK_SEND_MS, deadline - Date.now()));
      return Promise.race([
        answer,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error("Browser frame did not answer.")), bound);
        }),
      ]).finally(() => clearTimeout(timer));
    };
    const pending: Array<string | undefined> = [undefined];
    const read = new Set<string>();
    while (pending.length > 0) {
      const sessionId = pending.pop();
      const document = await send("DOM.getDocument", { depth: -1, pierce: true }, sessionId);
      const scan = credentialFieldScan(document);
      if (scan.status !== "clear") return true;
      if (scan.remoteFrameIds.length === 0) continue;
      const attached = await autoAttachSurfaceFrames(send, targets, sessionId);
      for (const frameId of scan.remoteFrameIds) {
        const remote = attached.get(frameId);
        if (remote === undefined) return true;
        if (read.has(remote.sessionId)) continue;
        if (read.size >= MAX_CREDENTIAL_CHECK_FRAME_SESSIONS) return true;
        read.add(remote.sessionId);
        pending.push(remote.sessionId);
      }
    }
    return false;
  } finally {
    // A recording or emulation that adopted the attachment keeps it.
    if (!attachmentHeld(client)) detachAgentDebugger(client);
  }
}

/**
 * One session's DOM, as `DOM.getDocument` with `pierce` returns it: its
 * shadow roots and the documents of frames in its own process are inside it,
 * and a frame on another site appears only as a frame element with an id.
 */
function credentialFieldScan(
  value: unknown,
):
  | { readonly status: "clear"; readonly remoteFrameIds: ReadonlyArray<string> }
  | { readonly status: "holds" | "unreadable" } {
  if (!scriptRecord(value) || !scriptRecord(value.root)) return { status: "unreadable" };
  const pending: unknown[] = [value.root];
  const remoteFrameIds: string[] = [];
  let count = 0;
  while (pending.length > 0) {
    const node = pending.pop();
    if (++count > 50_000 || !scriptRecord(node) || typeof node.nodeName !== "string")
      return { status: "unreadable" };
    const name = node.nodeName.toUpperCase();
    const attributes = Array.isArray(node.attributes) ? node.attributes : [];
    const attribute = (wanted: string): string | undefined => {
      for (let index = 0; index + 1 < attributes.length; index += 2) {
        const key: unknown = attributes[index];
        const text: unknown = attributes[index + 1];
        if (typeof key === "string" && key.toLowerCase() === wanted && typeof text === "string")
          return text;
      }
      return undefined;
    };
    if (
      isBrowserCredentialFieldAttributes({
        tagName: name,
        type: attribute("type") ?? null,
        autocomplete: attribute("autocomplete") ?? null,
        name: attribute("name") ?? null,
        id: attribute("id") ?? null,
        ariaLabel: attribute("aria-label") ?? null,
        contentEditable: attribute("contenteditable") ?? null,
      })
    )
      return { status: "holds" };
    // Any element that owns a frame, whatever its tag, is followed into it.
    if (scriptRecord(node.contentDocument)) pending.push(node.contentDocument);
    else if (node.nodeType === 1 && typeof node.frameId === "string")
      remoteFrameIds.push(node.frameId);
    for (const field of ["children", "shadowRoots"]) {
      const children = node[field];
      if (children === undefined) continue;
      if (!Array.isArray(children)) return { status: "unreadable" };
      pending.push(...children);
    }
  }
  return { status: "clear", remoteFrameIds };
}

function boundedText(value: string, limit: number): string {
  return value.trim().slice(0, limit);
}

/**
 * Keep one console error. Electron 43 reports the message as fields of the
 * event; an older shape passes level and message positionally, so both are read
 * and a malformed report is dropped rather than recorded as an empty error.
 */
function recordConsoleError(owned: OwnedSurface, pageUrl: string, args: readonly unknown[]): void {
  const [first, level, message] = args;
  const fromEvent =
    typeof first === "object" && first !== null
      ? (first as { level?: unknown; message?: unknown })
      : {};
  const severity = fromEvent.level ?? level;
  const rawText = fromEvent.message ?? message;
  const error = severity === "error" || severity === 3;
  const warning = severity === "warning" || severity === 2;
  if (!error && !warning) return;
  if (typeof rawText !== "string") return;
  const text = boundedText(rawText, MAX_BROWSER_DIAGNOSTIC_TEXT_CHARACTERS);
  if (text === "") return;
  const url =
    pageUrl === "" || pageUrl === "about:blank" ? undefined : redactedObservationUrl(pageUrl);
  keepDiagnostic(owned, error ? owned.consoleErrors : owned.consoleWarnings, {
    text,
    ...(url === undefined ? {} : { url: url.slice(0, 4_096) }),
  });
}

/**
 * What the page reported after the reader's cursor. Nothing is cleared: the
 * agent and anyone else reading keep their own place, and the answer's cursor
 * is where the next read starts.
 */
function readDiagnostics(
  owned: OwnedSurface,
  request: BrowserSurfaceAction,
): BrowserSurfaceRuntimeObservation {
  const since = request.diagnosticsSince ?? 0;
  const after = <T extends { readonly seq: number }>(list: ReadonlyArray<T>) =>
    list.filter((entry) => entry.seq > since);
  return {
    consoleErrors: after(owned.consoleErrors),
    failedRequests: after(owned.failedRequests),
    httpErrors: after(owned.httpErrors),
    ...(request.diagnosticsWarnings === true
      ? { consoleWarnings: after(owned.consoleWarnings) }
      : {}),
    diagnosticsCursor: owned.diagnosticSeq,
  };
}

/** A completed request with a 4xx or 5xx status: its address, method, and status only. */
function recordHttpError(
  owned: OwnedSurface,
  details: { readonly url: string; readonly method?: string; readonly statusCode?: number },
): void {
  const status = details.statusCode;
  if (status === undefined || status < 400 || status > 599) return;
  const url = boundedText(redactedObservationUrl(details.url), 4_096);
  if (url === "" || url === "about:blank") return;
  const method = boundedText(details.method ?? "", 16);
  keepDiagnostic(owned, owned.httpErrors, {
    url,
    ...(method === "" ? {} : { method }),
    status,
  });
}

/** Number one diagnostic entry and keep it, dropping the oldest of its kind past the bound. */
/**
 * Whether what a page logs or fails to load is kept for the agent's
 * diagnostics read. A page outside the approved origins is one only the
 * person's view shows: its console text is its own words, and its requests
 * name where the person went.
 */
function diagnosable(owned: OwnedSurface, pageUrl: string): boolean {
  return pageUrl === "" || originAllowed(pageUrl, owned.policy.allowedOrigins);
}

/**
 * Forget what was recorded after `seq`: the hops of a person's navigation that
 * ended outside the approved origins, logged while the approved page was still
 * the one in front. The cursor is left alone, so a reader's `since` still holds.
 */
function dropDiagnosticsAfter(owned: OwnedSurface, seq: number): void {
  for (const list of [
    owned.consoleErrors,
    owned.consoleWarnings,
    owned.failedRequests,
    owned.httpErrors,
  ] as ReadonlyArray<Array<{ seq: number }>>) {
    list.splice(0, list.length, ...list.filter((entry) => entry.seq <= seq));
  }
}

function keepDiagnostic<T extends { seq: number }>(
  owned: OwnedSurface,
  list: T[],
  entry: Omit<T, "seq">,
): void {
  owned.diagnosticSeq += 1;
  if (list.length >= MAX_BROWSER_DIAGNOSTIC_ENTRIES) list.shift();
  list.push({ ...entry, seq: owned.diagnosticSeq } as T);
}

function recordFailedRequest(
  owned: OwnedSurface,
  details: { readonly url: string; readonly method?: string; readonly error?: string },
): void {
  const url = boundedText(redactedObservationUrl(details.url), 4_096);
  if (url === "" || url === "about:blank") return;
  const method = boundedText(details.method ?? "", 16);
  const failure = boundedText(
    details.error ?? "The request did not complete.",
    MAX_BROWSER_DIAGNOSTIC_TEXT_CHARACTERS,
  );
  keepDiagnostic(owned, owned.failedRequests, {
    url,
    ...(method === "" ? {} : { method }),
    failure: failure === "" ? "The request did not complete." : failure,
  });
}

/** The page's address as an observation reports it, so a snapshot's can be compared. */
function observedUrl(contents: BrowserSurfaceViewPort["webContents"]): string {
  const url = contents.getURL();
  return url === "" ? "about:blank" : redactedObservationUrl(url).slice(0, 4_096);
}

function redactedObservationUrl(value: string): string {
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    for (const key of url.searchParams.keys()) {
      if (/(?:token|secret|password|passcode|code|key|credential|auth)/i.test(key)) {
        url.searchParams.set(key, "redacted");
      }
    }
    url.hash = "";
    return url.toString();
  } catch {
    return "about:blank";
  }
}

async function waitForSelector(
  view: BrowserSurfaceViewPort,
  policy: BrowserContextPolicy,
  selector: string | undefined,
): Promise<void> {
  if (selector === undefined) throw new Error("Wait requires a selector.");
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const found = await inTargetDocument(view, policy, selector, (target) =>
      target.run(`${elementExpression(target.element)} !== null`),
    ).catch(() => false);
    if (found === true) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new BrowserWaitTimedOutError(
    "The wait timed out after 10000 ms: the element never appeared.",
  );
}

/** What the observation contract carries for a picture, data URL included. */
const MAX_SCREENSHOT_DATA_URL = MAX_BROWSER_SCREENSHOT_DATA_URL_CHARACTERS;
/** The widths a picture steps down through, unscaled when absent, and its size limit. */
interface PictureSize {
  readonly widths: ReadonlyArray<number | undefined>;
  readonly maxDataUrl: number;
}
/**
 * The steps a picture is shrunk through to fit. High-quality frames fit
 * directly inside the observation envelope, stepping down only when an
 * unusually large or Retina frame exceeds the budget.
 */
const SCREENSHOT_QUALITIES = [90, 75, 60] as const;
const OBSERVATION_PICTURE: PictureSize = {
  widths: [undefined, 1_920, 1_440, 1_280, 960, 720],
  maxDataUrl: MAX_SCREENSHOT_DATA_URL,
};

/**
 * The picture drawn in the page's place while a menu or dialog holds the page
 * out of the window. It stands in only for that moment, under the menu, so a
 * 640px frame keeps the page recognisable without sending a full page each time.
 */
const PREVIEW_PICTURE: PictureSize = { widths: [640, 480, 320], maxDataUrl: 96 * 1_024 };
/** The window asks again as overlays come and go; more often than this costs the page for nothing. */
const PREVIEW_INTERVAL_MS = 2_000;

function jpegDataUrl(bytes: Uint8Array | string): string {
  const base64 = typeof bytes === "string" ? bytes : Buffer.from(bytes).toString("base64");
  return `data:image/jpeg;base64,${base64}`;
}

function fitImage(image: BrowserSurfaceImage, size: PictureSize): string | undefined {
  const width = image.getSize?.().width;
  // A frame already no wider than a step is encoded unscaled, once.
  let triedUnscaled = false;
  for (const target of size.widths) {
    const shrinks =
      target !== undefined && image.resize !== undefined && width !== undefined && width > target;
    if (!shrinks) {
      if (triedUnscaled) continue;
      triedUnscaled = true;
    }
    const sized = shrinks && image.resize !== undefined ? image.resize({ width: target }) : image;
    for (const quality of SCREENSHOT_QUALITIES) {
      const dataUrl = jpegDataUrl(sized.toJPEG(quality));
      if (dataUrl.length <= size.maxDataUrl) return dataUrl;
    }
  }
  return undefined;
}

async function captureScreenshot(
  view: BrowserSurfaceViewPort,
  size: PictureSize = OBSERVATION_PICTURE,
): Promise<string | undefined> {
  const image = await view.webContents.capturePage();
  // A detached surface paints nothing, and Chromium reports that as an empty
  // image rather than an error; an empty JPEG is not a page snapshot.
  if (!image.isEmpty()) return fitImage(image, size);
  // A surface that is not in a window still has a live renderer: the debugger
  // captures its view directly instead of a compositor surface it does not
  // have.
  const client = view.webContents.debugger;
  const ours = agentDebuggers.has(client);
  if (client.isAttached() && !ours) return undefined;
  try {
    if (!ours) client.attach("1.3");
    const metrics = (await client.sendCommand("Page.getLayoutMetrics")) as
      | {
          readonly cssLayoutViewport?: {
            readonly clientWidth?: number;
            readonly clientHeight?: number;
          };
        }
      | undefined;
    const viewportWidth = metrics?.cssLayoutViewport?.clientWidth;
    const viewportHeight = metrics?.cssLayoutViewport?.clientHeight;
    let triedUnscaled = false;
    for (const target of size.widths) {
      const scale =
        target === undefined || viewportWidth === undefined || viewportWidth <= target
          ? undefined
          : target / viewportWidth;
      if (scale === undefined) {
        if (triedUnscaled) continue;
        triedUnscaled = true;
      }
      for (const quality of SCREENSHOT_QUALITIES) {
        const result = (await client.sendCommand("Page.captureScreenshot", {
          format: "jpeg",
          quality,
          fromSurface: false,
          ...(scale === undefined || viewportWidth === undefined || viewportHeight === undefined
            ? {}
            : { clip: { x: 0, y: 0, width: viewportWidth, height: viewportHeight, scale } }),
        })) as { readonly data?: string };
        const data = typeof result.data === "string" ? result.data : "";
        if (data === "") return undefined;
        const dataUrl = jpegDataUrl(data);
        if (dataUrl.length <= size.maxDataUrl) return dataUrl;
      }
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    if (!ours && client.isAttached()) client.detach();
  }
}

function scriptRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function closeSurfaceView(
  view: BrowserSurfaceViewPort,
  contents: BrowserSurfaceViewPort["webContents"],
): void {
  if (view.close !== undefined) view.close();
  else if (!contents.isDestroyed()) contents.close();
}

/** Inspect native DOM structure only; missing coverage refuses rather than guessing sign-in state. */
function scriptPageIsClear(value: unknown): boolean {
  if (!scriptRecord(value) || !scriptRecord(value.root)) return false;
  const pending: unknown[] = [value.root];
  let count = 0;
  while (pending.length > 0) {
    const node = pending.pop();
    if (++count > 20_000 || !scriptRecord(node) || typeof node.nodeName !== "string") return false;
    if (
      ["IFRAME", "FRAME", "EMBED", "OBJECT"].includes(node.nodeName.toUpperCase()) ||
      node.shadowRootType === "closed"
    )
      return false;
    const attributes = node.attributes;
    const rawContentEditable = Array.isArray(attributes)
      ? (() => {
          for (let index = 0; index + 1 < attributes.length; index += 2) {
            const attrName: unknown = attributes[index];
            const attrValue: unknown = attributes[index + 1];
            if (
              typeof attrName === "string" &&
              attrName.toLowerCase() === "contenteditable" &&
              typeof attrValue === "string"
            )
              return attrValue;
          }
          return null;
        })()
      : null;
    const editable = rawContentEditable !== null && rawContentEditable.toLowerCase() !== "false";
    if (["INPUT", "TEXTAREA"].includes(node.nodeName.toUpperCase()) || editable) {
      if (
        !Array.isArray(attributes) ||
        attributes.some((entry) => typeof entry !== "string") ||
        attributes.length % 2 !== 0
      )
        return false;
      const attr = (wanted: string): string | null => {
        for (let index = 0; index + 1 < attributes.length; index += 2) {
          const attrName: unknown = attributes[index];
          const attrValue: unknown = attributes[index + 1];
          if (
            typeof attrName === "string" &&
            attrName.toLowerCase() === wanted &&
            typeof attrValue === "string"
          )
            return attrValue;
        }
        return null;
      };
      if (
        isBrowserCredentialFieldAttributes({
          tagName: node.nodeName,
          type: attr("type"),
          autocomplete: attr("autocomplete"),
          name: attr("name"),
          id: attr("id"),
          ariaLabel: attr("aria-label"),
          contentEditable: rawContentEditable,
        })
      )
        return false;
    }
    for (const field of ["children", "shadowRoots"]) {
      const children = node[field];
      if (children !== undefined) {
        if (!Array.isArray(children)) return false;
        pending.push(...children);
      }
    }
    if (node.contentDocument !== undefined) return false;
  }
  return true;
}
