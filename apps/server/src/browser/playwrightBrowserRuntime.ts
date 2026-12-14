import {
  BROWSER_RECORDING_ENCODER_PAGE,
  BROWSER_RECORDING_ENCODER_URL,
  BrowserPairedControl,
  BrowserRecordingVideo,
  dispatchPairedInputEvent,
  type PairedControlPage,
  captureBrowserFeedbackPoint,
  pickReadsAddress,
  startBrowserRecordingEncoder,
  releasesPickHold,
  normalizeNavigationUrl,
  onThisComputerOrNetwork,
  refusesPageNavigation,
} from "@octant/host-runtime";
import { createHash, randomUUID } from "node:crypto";
import {
  awaitQuietPage,
  BrowserRecordingFrames,
  browserRecordingFrameKept,
  browserRecordingFrameSize,
  browserRecordingLimits,
  answerBrowserDialog,
  BROWSER_SETTLE_CAP_MS,
  BROWSER_SHADOW_HOP,
  browserFrameAdmitted,
  BROWSER_SETTLE_QUIET_MS,
  browserPageConditions,
  browserRefStillMatches,
  describeUnmetWait,
  dialogType,
  formatBrowserPageSnapshot,
  isBrowserCredentialFieldAttributes,
  readFramedBrowserSnapshot,
  splitBrowserFrameTarget,
  waitSatisfied,
  MAX_BROWSER_SNAPSHOT_NODES,
  MAX_BROWSER_SNAPSHOT_REFS,
  admitTypedSite,
  originAllowed,
  parseBrowserKeyChord,
  readBrowserPage,
  readBrowserPageTools,
  BROWSER_PAGE_TOOLS_LIST_REQUEST,
  browserPageToolCallRequest,
  type BrowserPageToolsResult,
  redactedBrowserUrl,
  browserPageCounters,
  MAX_BROWSER_AUDIT_ELEMENTS,
  MAX_BROWSER_AUDIT_TIMELINE_ENTRIES,
  type BrowserPageCounters,
} from "@octant/domain";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type {
  BrowserContextId,
  BrowserContextPolicy,
  BrowserDialogAnswer,
  BrowserDialogReport,
  BrowserEmulationReport,
  BrowserRecordingTruncation,
} from "@octant/contracts/browser-automation";
import {
  DEFAULT_BROWSER_PAGE_SCRIPT_TIMEOUT_MS,
  MAX_BROWSER_PAGE_SCRIPT_RESULT_BYTES,
  MAX_BROWSER_PAGE_SCRIPT_SOURCE_BYTES,
  MAX_BROWSER_PAGE_SCRIPT_TIMEOUT_MS,
  decodeBrowserPageScriptPlanId,
  type BrowserPageScriptNativeCommand,
  type BrowserPageScriptPlanId,
  type BrowserPageScriptPreparation,
  type BrowserPageScriptReceipt,
} from "@octant/contracts/browser-page-script";
import {
  DEFAULT_BROWSER_WAIT_MS,
  MAX_BROWSER_AUDIT_FINDINGS_PER_RULE,
  DEFAULT_BROWSER_RECORDING_FRAME_RATE,
  MAX_BROWSER_SCREENSHOT_DATA_URL_CHARACTERS,
} from "@octant/contracts/browser-automation";
import {
  MAX_BROWSER_DIAGNOSTIC_ENTRIES,
  MAX_BROWSER_DIAGNOSTIC_TEXT_CHARACTERS,
} from "@octant/contracts/browser-automation";
import { browserDownloadHoldRoot, prepareBrowserDownloadHoldRoot } from "@octant/host-runtime";
import {
  MAX_PAIRED_BROWSER_FRAME_HEIGHT,
  MAX_PAIRED_BROWSER_FRAME_BYTES,
  MAX_PAIRED_BROWSER_FRAME_WIDTH,
  PairedBrowserDocumentVersion,
  type PairedBrowserNativeCommand,
  type PairedBrowserNativeResult,
} from "@octant/contracts/paired-browser-control";
import {
  DownloadFolderWatch,
  PlaywrightDownloadHold,
  type PlaywrightDownloadPort,
} from "./playwrightDownloadHold";
import {
  BrowserNavigationBlockedError,
  BrowserProfileUnavailableError,
  BrowserRecordingUnavailableError,
  BrowserTargetStaleError,
  BrowserWaitTimedOutError,
  type BrowserPickRead,
  type BrowserPointObservation,
  type BrowserRecordingHandOff,
  type BrowserRuntimeRecording,
  type BrowserRuntimeWatchFrame,
  type BrowserRuntimeObservation,
  type BrowserRuntimePort,
  type BrowserRuntimeAction,
  type BrowserSecretTargetCheckRequest,
  type BrowserSecretTargetCheckResult,
  type BrowserSecretTypeRequest,
  type BrowserSecretTypeResult,
  type BrowserTargetInspection,
  type BrowserRecordingEndedListener,
} from "./browserRuntimePort";
import {
  persistProcessReceipt,
  reconcileProcessReceipts,
  type OwnedProcessReceiptHandle,
} from "../process/nodeOwnedProcessReceipt";
import type { ProviderProcessStartedListener } from "../providers/providerRuntimeRegistry";

export interface PlaywrightPagePort {
  goto(url: string): Promise<unknown>;
  click(
    selector: string,
    options?: {
      readonly button?: "left" | "right" | "middle";
      readonly clickCount?: number;
    },
  ): Promise<unknown>;
  fill(selector: string, value: string): Promise<unknown>;
  hover(selector: string): Promise<unknown>;
  selectOption(selector: string, value: string | ReadonlyArray<string>): Promise<unknown>;
  dragAndDrop(source: string, target: string): Promise<unknown>;
  setInputFiles(selector: string, files: ReadonlyArray<string>): Promise<unknown>;
  readonly mouse: {
    click(
      x: number,
      y: number,
      options?: {
        readonly button?: "left" | "right" | "middle";
        readonly clickCount?: number;
      },
    ): Promise<unknown>;
    wheel(deltaX: number, deltaY: number): Promise<unknown>;
  };
  readonly keyboard: {
    insertText(value: string): Promise<unknown>;
    press(key: string): Promise<unknown>;
  };
  evaluate<T, Argument = void>(
    expression: (argument: Argument) => T,
    argument?: Argument,
  ): Promise<T>;
  frames(): ReadonlyArray<PlaywrightFramePort>;
  /**
   * What the page reported while the agent was driving it. Both are optional
   * because a test double need not model them, and a runtime without them
   * simply yields no diagnostics rather than failing the action.
   */
  on?(event: "console", listener: (message: { type(): string; text(): string }) => void): void;
  on?(
    event: "dialog",
    listener: (dialog: {
      type(): string;
      message(): string;
      accept(promptText?: string): Promise<void>;
      dismiss(): Promise<void>;
    }) => void,
  ): void;
  on?(
    event: "response",
    listener: (response: {
      status(): number;
      url(): string;
      request(): {
        method(): string;
        isNavigationRequest?(): boolean;
        frame?(): unknown;
      };
    }) => void,
  ): void;
  /** A frame committed a document; the page's own frame is `mainFrame()`. */
  on?(event: "framenavigated", listener: (frame: { url(): string }) => void): void;
  on?(
    event: "request",
    listener: (request: {
      url(): string;
      isNavigationRequest?(): boolean;
      frame?(): unknown;
    }) => void,
  ): void;
  /** Optional, like the event listeners: a test double need not model frames. */
  mainFrame?(): unknown;
  on?(
    event: "requestfailed",
    listener: (request: {
      url(): string;
      method(): string;
      failure(): { errorText: string } | null;
      isNavigationRequest?(): boolean;
      frame?(): unknown;
    }) => void,
  ): void;
  /**
   * A download the page started. Optional like the other listeners; the
   * context accepts downloads by default, and the runtime cancels every one it
   * is not holding for an agent action.
   */
  on?(event: "download", listener: (download: PlaywrightDownloadPort) => void): void;
  /** The page closed; the navigation guard's protocol session ends with it. */
  on?(event: "close", listener: () => void): void;
  /**
   * A file chooser opened. Only a paired device's hold listens: while it
   * does, the page's choosers wait for the device's file.
   */
  on?(event: "filechooser", listener: (chooser: PlaywrightFileChooserPort) => void): void;
  off?(event: "filechooser", listener: (chooser: PlaywrightFileChooserPort) => void): void;
  locator(selector: string): {
    evaluate<T, Argument = void>(
      expression: (element: Element, argument: Argument) => T,
      argument?: Argument,
    ): Promise<T>;
    waitFor(options?: { readonly timeout: number }): Promise<void>;
  };
  /** Optional, like the event listeners: a test double need not model loading. */
  waitForLoadState?(
    state: "load" | "domcontentloaded",
    options: { readonly timeout: number },
  ): Promise<void>;
  screenshot(options: {
    readonly type: "jpeg";
    readonly quality: number;
    readonly scale: "css";
    /** Cut one region out of the page, in CSS pixels. */
    readonly clip?: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };
  }): Promise<Uint8Array>;
  setViewportSize(size: { readonly width: number; readonly height: number }): Promise<void>;
  /**
   * Optional, like the event listeners: a test double need not model device
   * emulation, and a resize on one that does not fails with its own message.
   */
  emulateMedia?(options: { readonly colorScheme: "light" | "dark" | null }): Promise<void>;
  context?(): {
    /** A frame in another process has a session of its own; one in the page's refuses. */
    newCDPSession(
      target: PlaywrightPagePort | PlaywrightFramePort,
    ): Promise<PlaywrightProtocolSessionPort>;
  };
  title(): Promise<string>;
  url(): string;
  viewportSize(): { readonly width: number; readonly height: number } | null;
  textContent(selector: string): Promise<string | null>;
  close(): Promise<void>;
  /**
   * The element a selector names, for stepping into the frame it holds.
   * Optional: a test double need not model frames.
   */
  $?(selector: string): Promise<PlaywrightElementPort | null>;
}

/** One document of a page: the page's own, or a frame's. Playwright's frames answer the same calls. */
export type PlaywrightDocumentPort = Pick<
  PlaywrightPagePort,
  | "click"
  | "fill"
  | "hover"
  | "selectOption"
  | "dragAndDrop"
  | "setInputFiles"
  | "evaluate"
  | "locator"
  | "textContent"
  | "url"
  | "$"
>;

export interface PlaywrightFileChooserPort {
  isMultiple(): boolean;
  setFiles(files: ReadonlyArray<string>): Promise<void>;
  element(): { getAttribute(name: string): Promise<string | null> };
}

export interface PlaywrightElementPort {
  contentFrame(): Promise<PlaywrightDocumentPort | null>;
}

/** A DevTools protocol session on one page, which the runtime owns and drops with the page. */
export interface PlaywrightProtocolSessionPort {
  send(method: string, parameters?: Record<string, unknown>): Promise<unknown>;
  /** Only the owner of a dedicated session detaches it. */
  /** Protocol events; optional because only a recording and the navigation guard listen, and a double need not. */
  on?(
    event: "Page.screencastFrame" | "Page.frameNavigated" | "Fetch.requestPaused",
    listener: (parameters: unknown) => void,
  ): unknown;
  detach?(): Promise<void>;
}

export interface PlaywrightFramePort {
  evaluate<T>(expression: () => T): Promise<T>;
  locator(selector: string): {
    evaluate<T>(expression: (element: Element) => T): Promise<T>;
  };
}

export interface PlaywrightContextPort {
  route(
    pattern: string,
    handler: (route: {
      abort(): Promise<unknown>;
      continue(): Promise<unknown>;
      /** Only the recording encoder's own page is ever answered this way. */
      fulfill?(response: {
        readonly status: number;
        readonly contentType: string;
        readonly body: string;
      }): Promise<unknown>;
      request(): {
        url(): string;
        isNavigationRequest(): boolean;
        /** Throws for a request that owns no page; an unguarded one is treated as a popup's. */
        frame?(): { page(): PlaywrightPagePort; parentFrame?(): unknown };
      };
    }) => Promise<void>,
  ): Promise<unknown>;
  routeWebSocket(
    pattern: string,
    handler: (route: {
      url(): string;
      close(options: { readonly code: number; readonly reason: string }): Promise<unknown>;
      connectToServer(): unknown;
    }) => Promise<void>,
  ): Promise<unknown>;
  on(event: "page", listener: (page: PlaywrightPagePort) => void): void;
  newPage(): Promise<PlaywrightPagePort>;
  close(): Promise<void>;
}

export interface PlaywrightBrowserPort {
  newContext(options?: {
    readonly ignoreHTTPSErrors?: true;
    /** The recording encoder's context: no network at all. */
    readonly offline?: true;
  }): Promise<PlaywrightContextPort>;
  /**
   * A browser-scoped protocol session: the only channel that sees an
   * out-of-process frame's or a popup's redirect hops, which neither a page
   * session nor `context.route` reports.
   */
  newBrowserCDPSession?(): Promise<PlaywrightProtocolSessionPort>;
  close(): Promise<void>;
  on(event: "disconnected", listener: () => void): void;
  readonly pid?: number;
}

export interface PlaywrightBrowserRuntimeOptions {
  readonly executableCandidates: ReadonlyArray<string>;
  readonly executable: (path: string) => Promise<boolean>;
  readonly launch: (
    executablePath: string,
    onProcessStarted?: ProviderProcessStartedListener,
  ) => Promise<PlaywrightBrowserPort>;
  readonly receiptDirectory?: string;
  readonly processIdentity?: (pid: number) => Promise<string | undefined>;
  readonly processGroupExists?: (pid: number) => Promise<boolean> | boolean;
  readonly killProcessGroup?: (pid: number, signal: NodeJS.Signals) => void;
  readonly shutdownTimeoutMs?: number;
  /** Where the browser writes a download as it arrives; see `PlaywrightDownloadHold`. */
  readonly downloadFolder?: string;
  /**
   * How long an action waits for a navigation it started to become a page or
   * a download; two seconds when absent. A test lengthens it to prove that a
   * navigation's own outcome, not the bound, ended the wait.
   */
  readonly downloadNavigationWaitMs?: number;
}

/**
 * One tab's navigation authority on the headless Browser. The tab's own
 * protocol session pauses every document request and redirect hop before it
 * is sent, and these fields decide it the way the desktop tab's do.
 */
interface HeadlessTabNavigation {
  /**
   * The one load the host itself named on this tab — the agent's `navigate`,
   * or `tab-open` with a target. Its first request claims it by `networkId`;
   * only that chain may follow it onto this computer or its network.
   */
  namedLoad?: { readonly url: string; networkId?: string | undefined } | undefined;
  /** Exact local origin acquired by a committed named load in this live tab. */
  openedLocalOrigin?: string | undefined;
  /** The redirect chain continuing the opened local page, by its stable networkId. */
  continuingChain?: string | undefined;
  /** The frame id Fetch reports for the tab's top document. */
  mainFrameId?: string | undefined;
  /** Incremented on every top-frame navigation commit so prepared scripts cannot execute across same-URL reloads. */
  documentGeneration: number;
  /** Settled once the tab's document guard is live; every goto on it waits on it. */
  guardReady: Promise<void>;
}

/** One tab of a context: the page, the id the agent knows it by, and its navigation guard state. */
interface OwnedBrowserTab {
  readonly tabId: string;
  readonly page: PlaywrightPagePort;
  readonly navigation: HeadlessTabNavigation;
}

interface OwnedRuntimeContext {
  readonly context: PlaywrightContextPort;
  /** Grows only by a site the person typed; see the navigate action. */
  allowedOrigins: ReadonlyArray<string>;
  readonly acceptsLocalCertificate: boolean;
  readonly protectCredentials: boolean;
  readonly maxTabs: number;
  /** The tab in front, the one every action but a tab action acts on. */
  page: PlaywrightPagePort | undefined;
  /** Every tab the agent opened, in order, with the id it knows each by. */
  tabs: OwnedBrowserTab[];
  nextTabOrdinal: number;
  /**
   * Set while the agent's own new tab is opening. The context reports every
   * new page, and any page the agent did not open (a popup) is closed; this is
   * how the one it did open is told apart.
   */
  openingTab: boolean;
  /** Last top-level navigation the allowlist refused during the current action. */
  blockedNavigationUrl: string | undefined;
  /**
   * The Chromium browser context every guarded tab of this context lives in,
   * read off the first tab's own target. The browser-wide guard judges hops
   * by it: a frame resolving to another context, or to none it knows, gets no
   * allowance this context earned.
   */
  browserContextId?: string;
  /**
   * What the page reported since the last diagnostics read. Bounded on write,
   * not on read: a page that logs in a loop must not grow this without limit
   * while the agent is looking elsewhere.
   */
  consoleErrors: Array<{ text: string; url?: string; seq: number }>;
  consoleWarnings: Array<{ text: string; url?: string; seq: number }>;
  httpErrors: Array<{ url: string; method?: string; status: number; seq: number }>;
  /** The last diagnostic entry's number; every kind shares the count. */
  diagnosticSeq: number;
  /** The pages' own dialogs since the last action, and how each was answered. */
  dialogs: BrowserDialogReport[];
  /**
   * The agent's answer for the first dialog the running action raises. Taken
   * by that dialog and cleared when the action ends, so it never reaches a
   * dialog of a later action.
   */
  dialogAnswer: BrowserDialogAnswer | undefined;
  /** One-shot dialog answer pre-armed by an explicit `dialog` action. */
  armedDialogAnswer: BrowserDialogAnswer | undefined;
  failedRequests: Array<{ url: string; method?: string; failure: string; seq: number }>;
  /**
   * Pages already carrying diagnostic listeners.
   *
   * The context reports a page before `newPage()` resolves, so a replacement
   * page reaches the `page` handler while `owned.page` is still undefined and
   * again when `#page` adopts it. Without this, both calls attach, every entry
   * is recorded twice, and a full buffer holds half as many distinct events as
   * it claims.
   */
  instrumentedPages: WeakSet<PlaywrightPagePort>;
  /** The files the agent's actions made this context hold; see the class. */
  readonly downloads: PlaywrightDownloadHold;
  /** The agent's recording of the tab in front, between `record-start` and `record-stop`. */
  recording?: PlaywrightRecording | undefined;
  /**
   * A `record-start` still being answered. A hand-off that begins meanwhile
   * marks it, and the start, once answered, ends the recording at once with
   * that hand-off and gives it to `answer`, so no frame the page paints once
   * it is the person's is kept and no screencast runs on through the hand-off.
   */
  startingRecording?: StartingRecording | undefined;
}

interface StartingRecording {
  handOff?: BrowserRecordingHandOff;
  answer?: (recording: Promise<BrowserRuntimeRecording>) => void;
}

/** A device's hold and its watchers share one picture of the page for this long: 30 a second. */
const PAIRED_FRAME_REUSE_MS = 1_000 / 30;
/** The origin and policy version of a page whose origin cannot be told. */
const UNKNOWN_PAIRED_ORIGIN = "unknown";

/** How long starting a recording waits for the page's first frame. */
const FIRST_FRAME_WAIT_MS = 2_000;

/**
 * One recording: the page's own screencast on a protocol session of its own,
 * the frames it took, and the encoder page that turns them into a video.
 */
interface PlaywrightRecording {
  /** The tab the recording started on, and the only one it shows. */
  readonly page: PlaywrightPagePort;
  /** When frame collection stopped, if it has; see `endCollection`. */
  readonly ended: () => RecordingEnd | undefined;
  /**
   * Note that frame collection stopped, for whatever reason: a bound, another
   * tab in front, a resize, or the call's own stop. The recorded tab's address
   * and title are read now, so a recording cut short is not labelled with a
   * page the tab moved to after its last frame. The first end wins.
   */
  readonly endCollection: (atMs: number, reason?: RecordingCut) => RecordingEnd;
  readonly frames: BrowserRecordingFrames;
  readonly video: BrowserRecordingVideo;
  /** Closes the encoder page's own context. */
  readonly closeEncoder: () => Promise<void>;
  readonly session: PlaywrightProtocolSessionPort;
  /** Settles once every frame that arrived so far has been looked at. */
  readonly settled: () => Promise<void>;
  /** Take no further frame from the screencast; those already received still finish. */
  readonly stopReceiving: () => void;
  /** Tells listeners the recording stopped on its own, before its stop. */
  readonly endedEarly: (reason: BrowserRecordingTruncation) => void;
}

/**
 * Why the runtime itself cut a recording short. A resize is one: the frames
 * would see it only in a frame of the new size, which the page may paint only
 * after the call moved on to another page, or never before the stop.
 */
type RecordingCut = "tab-changed" | "viewport-changed" | BrowserRecordingHandOff;

interface RecordingEnd {
  readonly atMs: number;
  /** A reason only the runtime can see; a bound's own reason is already in the frames. */
  readonly reason?: RecordingCut;
  readonly facts: Promise<RecordedTabFacts>;
}

export const DEFAULT_BROWSER_EXECUTABLE_CANDIDATES = [
  ...(process.env.OCTANT_BROWSER_EXECUTABLE === undefined
    ? []
    : [process.env.OCTANT_BROWSER_EXECUTABLE]),
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
] as const;

export class PlaywrightBrowserRuntime implements BrowserRuntimePort {
  readonly #options: PlaywrightBrowserRuntimeOptions;
  readonly #contexts = new Map<BrowserContextId, OwnedRuntimeContext>();
  readonly #preparedScripts = new Map<
    BrowserPageScriptPlanId,
    {
      readonly contextId: BrowserContextId;
      readonly ownerKey: string;
      readonly page: PlaywrightPagePort;
      readonly expectedUrl: string;
      readonly frameId: string;
      readonly loaderId: string;
      readonly documentGeneration: number;
      readonly source: string;
      readonly mainWorld: boolean;
      readonly awaitPromise: boolean;
      readonly timeoutMs: number;
      readonly expiresAt: number;
      readonly timer: ReturnType<typeof setTimeout>;
    }
  >();
  readonly #runningScripts = new Map<
    BrowserPageScriptPlanId,
    {
      readonly ownerKey: string;
      readonly abort: AbortController;
      readonly terminate: () => void;
      dispatched: boolean;
    }
  >();
  readonly #activeScriptPages = new WeakSet<PlaywrightPagePort>();
  readonly #quarantinedScriptPages = new WeakSet<PlaywrightPagePort>();
  /** Measures the browser's one download folder for every context; see the class. */
  readonly #downloadWatch: DownloadFolderWatch;
  readonly #emulation = new WeakMap<PlaywrightPagePort, PageEmulation>();
  readonly #processExitListeners = new Set<() => void>();
  readonly #recordingEndedListeners = new Set<BrowserRecordingEndedListener>();
  /** A paired device's hold on a headless page; see `pairedControl`. */
  readonly #paired = new BrowserPairedControl({ page: (command) => this.#pairedPage(command) });
  readonly #pairedSessions = new WeakMap<
    PlaywrightPagePort,
    Promise<PlaywrightProtocolSessionPort>
  >();
  /**
   * The device's own inputs and file choices on a page. The engine counts
   * them on the lease too, and a page whose count runs ahead of the lease's
   * was used by someone else: the server takes a headless page back for a
   * window's action, so only the device moves this one. They are kept per
   * context, as the lease is: a tab the page opens then reads as a page
   * outside the held document, not as a lease that silently stopped.
   */
  readonly #pairedInputs = new WeakMap<OwnedRuntimeContext, number>();
  /** One picture of a page at a time, shared by a device's hold and its watchers. */
  readonly #pairedFrames = new WeakMap<
    PlaywrightPagePort,
    { readonly at: number; readonly bytes: Promise<Uint8Array> }
  >();
  #browser: PlaywrightBrowserPort | undefined;
  #launching: Promise<PlaywrightBrowserPort> | undefined;
  #launchGeneration = 0;
  #executablePath: string | undefined;
  #browserPid: number | undefined;
  #receipt: OwnedProcessReceiptHandle = { ready: Promise.resolve(), remove: async () => undefined };
  #receiptReady: Promise<void> = Promise.resolve();

  constructor(options: PlaywrightBrowserRuntimeOptions) {
    this.#options = options;
    this.#downloadWatch = new DownloadFolderWatch(options.downloadFolder);
  }

  async available(): Promise<boolean> {
    return (await this.#resolveExecutable()) !== undefined;
  }

  async createContext(
    contextId: BrowserContextId,
    policy: BrowserContextPolicy,
    signal: AbortSignal,
  ): Promise<"headless"> {
    throwIfAborted(signal);
    if (policy.profileMode !== "isolated") {
      throw new Error("Only host-owned isolated browser contexts are supported.");
    }
    // A second, headless copy of a stored profile would hold different cookies
    // from the desktop app's copy, so a headless page is always Private.
    if (policy.profile !== undefined && policy.profile.kind !== "private") {
      throw new BrowserProfileUnavailableError();
    }
    if (this.#contexts.has(contextId)) throw new Error("Browser context already exists.");
    const browser = await this.#ensureBrowser();
    throwIfAborted(signal);
    // Certificate acceptance belongs to this one context. The host has already
    // refused the flag unless every allowed origin is a loopback HTTPS origin
    // and Playwright can only relax verification for a whole context,
    // never for one origin. The guards below are what make acceptance
    // origin-exact: this context cannot reach any origin outside its allowlist,
    // so a neighbouring self-signed service on another port of the same loopback
    // host is never contacted and no trust root is installed anywhere.
    const context =
      policy.acceptsLocalCertificate === true
        ? await browser.newContext({ ignoreHTTPSErrors: true })
        : await browser.newContext();
    const owned: OwnedRuntimeContext = {
      context,
      allowedOrigins: policy.allowedOrigins,
      acceptsLocalCertificate: policy.acceptsLocalCertificate === true,
      protectCredentials: policy.credentialFieldProtection,
      maxTabs: policy.maxConcurrentTabs,
      page: undefined,
      tabs: [],
      nextTabOrdinal: 1,
      openingTab: false,
      blockedNavigationUrl: undefined,
      consoleErrors: [],
      consoleWarnings: [],
      httpErrors: [],
      diagnosticSeq: 0,
      dialogs: [],
      dialogAnswer: undefined,
      armedDialogAnswer: undefined,
      failedRequests: [],
      instrumentedPages: new WeakSet(),
      downloads: new PlaywrightDownloadHold(
        this.#downloadWatch,
        this.#options.downloadNavigationWaitMs,
      ),
    };
    try {
      // Every request, not only navigations: a subresource reaches the network
      // exactly as a navigation does, and the allowlist is this context's whole
      // authority.
      await context.route("**/*", async (route) => {
        const request = route.request();
        if (!originAllowed(request.url(), owned.allowedOrigins)) {
          // Only a refused top-level navigation explains a failed action to the
          // user; blocked subresources are the allowlist working as intended.
          if (request.isNavigationRequest()) owned.blockedNavigationUrl = request.url();
          await route.abort();
          return;
        }
        // An adopted tab's own protocol guard judges its main-frame document
        // hops before they are sent, and the browser-wide session judges the
        // hops no tab's guard reaches. A hop still refused here carries the
        // same verdict: subframes and popups never earn the named or
        // exact-origin continuation.
        if (
          request.isNavigationRequest() &&
          refusesPageNavigation(request.url(), owned.allowedOrigins)
        ) {
          let unguarded = true;
          try {
            const frame = request.frame?.();
            if (frame !== undefined) {
              const page = frame.page();
              unguarded = !(
                frame.parentFrame?.() === null && owned.tabs.some((tab) => tab.page === page)
              );
            }
          } catch {
            unguarded = true;
          }
          if (unguarded) {
            await route.abort();
            return;
          }
        }
        await route.continue();
      });
      // A WebSocket handshake never reaches the request guard above: Playwright
      // routes WebSockets through their own interceptor, so the allowlist has to
      // be attached there as well or the origin bound would stop at HTTP while
      // relaxed verification kept covering the whole context. The same predicate
      // decides both, on the http(s) origin a wss:// connection belongs to. What
      // this does not reach is a WebSocket opened from a worker: Playwright
      // intercepts by replacing the document's WebSocket constructor, and that
      // init script never runs in a worker scope.
      await context.routeWebSocket("**/*", async (route) => {
        if (!originAllowed(httpUrlForWebSocket(route.url()), owned.allowedOrigins)) {
          await route.close({
            code: 1008,
            reason: "This origin is outside the context allowlist.",
          });
          return;
        }
        route.connectToServer();
      });
      owned.page = await context.newPage();
      const firstTab = this.#adoptTab(owned, owned.page);
      this.#collectDiagnostics(owned, owned.page);
      context.on("page", (candidate) => {
        // Listen before adopting or closing: a popup can log an error or fail
        // a request while it is briefly open, and closing it discards the
        // listeners that would have recorded that. This is the one place a
        // later page passes through, which is what makes the diagnostics
        // answer cover the popup too instead of only the first page.
        //
        // No comparison against owned.page here: a context reports a page
        // before newPage() resolves, so that comparison is false for the very
        // case it looks like it handles. The collection refuses a page it has
        // already instrumented, which is the property that actually matters.
        this.#collectDiagnostics(owned, candidate);
        // Playwright reports a new tab only once its first document has
        // committed, so that commit's `framenavigated` reached no listener.
        // Report it here, or a new tab that shows a page would keep its
        // action waiting for a download until the bound.
        owned.downloads.navigationCommitted(candidate, candidate.url());
        if (owned.openingTab) return;
        if (owned.page === undefined) {
          owned.page = candidate;
          this.#adoptTab(owned, candidate);
          return;
        }
        if (candidate !== owned.page) {
          if (owned.tabs.length < owned.maxTabs) {
            this.#adoptTab(owned, candidate);
            owned.page = candidate;
            return;
          }
          void candidate.close().catch(() => undefined);
        }
      });
      // The document guard must be live before the page may be driven; a
      // context whose first tab cannot be guarded is no context.
      await firstTab.navigation.guardReady;
      throwIfAborted(signal);
      this.#contexts.set(contextId, owned);
      return "headless";
    } catch (error) {
      await context.close().catch(() => undefined);
      throw error;
    }
  }

  async runPageScript(
    command: BrowserPageScriptNativeCommand,
    signal: AbortSignal,
  ): Promise<BrowserPageScriptPreparation> {
    const ownerKey = JSON.stringify([
      command.contextId,
      command.owner.windowId,
      command.owner.threadId,
    ]);
    if (command.operation === "cancel") {
      const plan = this.#preparedScripts.get(command.planId);
      if (plan?.ownerKey === ownerKey) {
        clearTimeout(plan.timer);
        this.#preparedScripts.delete(command.planId);
        return { status: "cancelled", effect: "none" };
      }
      const running = this.#runningScripts.get(command.planId);
      if (running?.ownerKey === ownerKey) {
        running.abort.abort();
        running.terminate();
        return { status: "cancelled", effect: running.dispatched ? "possible" : "none" };
      }
      return { status: "refused", effect: "none" };
    }
    const owned = this.#contexts.get(command.contextId);
    const page = owned?.page;
    if (
      owned === undefined ||
      page === undefined ||
      signal.aborted ||
      this.#activeScriptPages.has(page) ||
      this.#quarantinedScriptPages.has(page)
    ) {
      return { status: "refused", effect: "none", reason: "stale" };
    }
    const currentUrl =
      page.url() === "" || page.url() === "about:blank"
        ? "about:blank"
        : bounded(redactedBrowserUrl(page.url()), 4096);
    if (!originAllowed(page.url(), owned.allowedOrigins)) {
      return { status: "refused", effect: "none", reason: "stale" };
    }
    const currentGeneration = () =>
      owned.tabs.find((entry) => entry.page === page)?.navigation.documentGeneration ?? 0;
    if (command.operation === "prepare") {
      if (
        currentUrl !== command.expectedUrl ||
        Buffer.byteLength(command.source, "utf8") > MAX_BROWSER_PAGE_SCRIPT_SOURCE_BYTES ||
        this.#preparedScripts.size + this.#runningScripts.size >= 32
      ) {
        return { status: "refused", effect: "none", reason: "stale" };
      }
      const rawExpectedUrl = page.url();
      const preparedGeneration = currentGeneration();
      const inspected = await prepareHeadlessScriptDocument(
        page,
        signal,
        command.requiresClearPage === true,
      );
      if (inspected.status !== "ready") {
        return { status: "refused", effect: "none", reason: inspected.reason };
      }
      if (
        signal.aborted ||
        owned.page !== page ||
        page.url() !== rawExpectedUrl ||
        currentGeneration() !== preparedGeneration
      ) {
        return { status: "refused", effect: "none", reason: "stale" };
      }
      const planId = decodeBrowserPageScriptPlanId(randomUUID());
      const timer = setTimeout(() => this.#preparedScripts.delete(planId), 5_000);
      timer.unref();
      const timeoutMs =
        command.timeoutMs === undefined
          ? DEFAULT_BROWSER_PAGE_SCRIPT_TIMEOUT_MS
          : Math.max(50, Math.min(MAX_BROWSER_PAGE_SCRIPT_TIMEOUT_MS, command.timeoutMs));
      this.#preparedScripts.set(planId, {
        contextId: command.contextId,
        ownerKey,
        page,
        expectedUrl: rawExpectedUrl,
        frameId: inspected.frameId,
        loaderId: inspected.loaderId,
        documentGeneration: preparedGeneration,
        source: command.source,
        mainWorld: command.mainWorld === true && command.requiresClearPage !== true,
        awaitPromise: command.awaitPromise !== false,
        timeoutMs,
        expiresAt: performance.now() + 5_000,
        timer,
      });
      return { status: "prepared", planId };
    }
    const plan = this.#preparedScripts.get(command.planId);
    if (
      plan === undefined ||
      plan.ownerKey !== ownerKey ||
      plan.contextId !== command.contextId ||
      plan.page !== page ||
      plan.expectedUrl !== page.url() ||
      plan.documentGeneration !== currentGeneration() ||
      performance.now() >= plan.expiresAt
    ) {
      if (plan !== undefined) {
        clearTimeout(plan.timer);
        this.#preparedScripts.delete(command.planId);
      }
      return { status: "refused", effect: "none", reason: "stale" };
    }
    clearTimeout(plan.timer);
    this.#preparedScripts.delete(command.planId);
    const openCdp = page.context?.();
    if (openCdp === undefined) {
      return {
        status: "refused",
        effect: "none",
        ...(command.requiresClearPage === true
          ? { reason: "credential-or-frame-protected" as const }
          : {}),
      };
    }
    let cdp: PlaywrightProtocolSessionPort;
    try {
      cdp = await openCdp.newCDPSession(page);
    } catch {
      return {
        status: "refused",
        effect: "none",
        ...(command.requiresClearPage === true
          ? { reason: "credential-or-frame-protected" as const }
          : {}),
      };
    }
    const wantsMainWorld = plan.mainWorld && command.requiresClearPage !== true;
    const cancelAbort = new AbortController();
    const combinedSignal = AbortSignal.any([signal, cancelAbort.signal]);
    const terminate = (): void => {
      void cdp.send("Runtime.terminateExecution").catch(() => undefined);
    };
    const runRecord = {
      ownerKey,
      abort: cancelAbort,
      terminate,
      dispatched: false,
    };
    this.#activeScriptPages.add(page);
    this.#runningScripts.set(command.planId, runRecord);
    const onAbort = (): void => {
      if (runRecord.dispatched) terminate();
    };
    combinedSignal.addEventListener("abort", onAbort, { once: true });

    let quarantined = false;
    let safetyTimer: ReturnType<typeof setTimeout> | undefined;
    const executeNative = async (): Promise<BrowserPageScriptReceipt> => {
      try {
        if (combinedSignal.aborted) return { status: "cancelled", effect: "none" };
        if (command.requiresClearPage === true) {
          if (page.frames().length > 1) {
            return { status: "refused", effect: "none", reason: "credential-or-frame-protected" };
          }
          const document = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
          if (
            combinedSignal.aborted ||
            !cdpDocumentIsClearForScript(document) ||
            (await sensitiveDocument(page))
          ) {
            return { status: "refused", effect: "none", reason: "credential-or-frame-protected" };
          }
        }
        const tree = await cdp.send("Page.getFrameTree");
        const currentDoc = extractTopFrameIdentity(tree);
        if (
          currentDoc === undefined ||
          currentDoc.frameId !== plan.frameId ||
          currentDoc.loaderId !== plan.loaderId
        ) {
          return { status: "refused", effect: "none", reason: "stale" };
        }
        let executionContextId: number | undefined;
        if (!wantsMainWorld) {
          const world = await cdp.send("Page.createIsolatedWorld", {
            frameId: currentDoc.frameId,
            worldName: `octant-page-script-${String(command.planId)}`,
            grantUniveralAccess: false,
          });
          executionContextId = extractExecutionContextId(world);
          if (executionContextId === undefined) return { status: "refused", effect: "none" };
          // Confirm the document did not reload at the same URL while creating the isolated world.
          const afterWorld = extractTopFrameIdentity(await cdp.send("Page.getFrameTree"));
          if (
            afterWorld === undefined ||
            afterWorld.frameId !== plan.frameId ||
            afterWorld.loaderId !== plan.loaderId
          ) {
            return { status: "refused", effect: "none", reason: "stale" };
          }
        }
        if (combinedSignal.aborted) return { status: "cancelled", effect: "none" };
        if (page.url() !== plan.expectedUrl || currentGeneration() !== plan.documentGeneration) {
          return { status: "refused", effect: "none", reason: "stale" };
        }
        const expression = buildHeadlessPageScriptExpression(
          plan.source,
          plan.awaitPromise,
          plan.timeoutMs,
        );
        const startedAt = performance.now();
        runRecord.dispatched = true;
        // Run synchronous evaluation with `awaitPromise: false` so Chromium's
        // native V8 timeout always rejects with "Execution was terminated" on
        // synchronous infinite loops (rather than wrapping it as "Internal error").
        const syncAnswer = await cdp.send("Runtime.evaluate", {
          ...(executionContextId === undefined ? {} : { contextId: executionContextId }),
          expression,
          returnByValue: true,
          awaitPromise: false,
          timeout: plan.timeoutMs,
          userGesture: false,
          allowUnsafeEvalBlockedByCSP: false,
        });
        if (combinedSignal.aborted) return { status: "cancelled", effect: "possible" };
        if (isAwaitPendingEvaluateAnswer(syncAnswer)) {
          const remainingMs = Math.max(
            50,
            Math.ceil(plan.timeoutMs - (performance.now() - startedAt)),
          );
          const asyncAnswer = await cdp.send("Runtime.evaluate", {
            ...(executionContextId === undefined ? {} : { contextId: executionContextId }),
            expression: AWAIT_PENDING_HEADLESS_SCRIPT_EXPRESSION,
            returnByValue: true,
            awaitPromise: true,
            timeout: remainingMs,
            userGesture: false,
            allowUnsafeEvalBlockedByCSP: false,
          });
          if (combinedSignal.aborted) return { status: "cancelled", effect: "possible" };
          return decodeHeadlessScriptEvaluateAnswer(asyncAnswer);
        }
        return decodeHeadlessScriptEvaluateAnswer(syncAnswer);
      } catch (error) {
        // Chromium's native Runtime.evaluate timeout (or Runtime.terminateExecution)
        // rejects with "Execution was terminated", confirming V8 stopped executing.
        if (runRecord.dispatched && isExecutionTerminatedError(error)) {
          return {
            status: combinedSignal.aborted ? "cancelled" : "timed-out",
            effect: "possible",
          };
        }
        if (runRecord.dispatched) {
          quarantined = true;
          this.#quarantinedScriptPages.add(page);
        }
        return {
          status: "execution-uncertain",
          effect: runRecord.dispatched ? "possible" : "none",
        };
      } finally {
        combinedSignal.removeEventListener("abort", onAbort);
        this.#runningScripts.delete(command.planId);
        if (!quarantined) {
          this.#activeScriptPages.delete(page);
        }
        await cdp.detach?.().catch(() => undefined);
      }
    };

    try {
      // Returning execution-uncertain keeps custody quarantined until Chromium
      // actually reports completion or the page is replaced/closed.
      return await Promise.race([
        executeNative(),
        new Promise<BrowserPageScriptReceipt>((resolve) => {
          safetyTimer = setTimeout(() => {
            if (runRecord.dispatched) {
              quarantined = true;
              this.#quarantinedScriptPages.add(page);
              terminate();
            }
            resolve({
              status: "execution-uncertain",
              effect: runRecord.dispatched ? "possible" : "none",
            });
          }, plan.timeoutMs + 2_000);
          safetyTimer.unref();
        }),
      ]);
    } finally {
      if (safetyTimer !== undefined) clearTimeout(safetyTimer);
    }
  }

  /**
   * A person-paired device's hold on a headless page: the page's picture and
   * the device's touch, scroll, key, text and composition input, through the
   * same engine and debugger commands as the desktop's native page. The
   * server decides who holds the page; this only serves the lease it names.
   */
  pairedControl = async (
    command: PairedBrowserNativeCommand,
    signal: AbortSignal,
  ): Promise<PairedBrowserNativeResult> => {
    // A page whose origin cannot be told (the browser's own error page) is
    // never offered or held; a lease already held reads it as outside its
    // document.
    if (
      (command.operation === "inspect" || command.operation === "claim") &&
      this.#pairedPageOf(command.contextId)?.target.origin === UNKNOWN_PAIRED_ORIGIN
    ) {
      return { status: "refused" };
    }
    return this.#paired.execute(command, signal);
  };

  #pairedPage(command: PairedBrowserNativeCommand): PairedControlPage | undefined {
    return this.#pairedPageOf(command.contextId);
  }

  #pairedPageOf(contextId: BrowserContextId): PairedControlPage | undefined {
    const owned = this.#contexts.get(contextId);
    const page = owned?.page;
    const tab = owned?.tabs.find((entry) => entry.page === page);
    if (owned === undefined || page === undefined || tab === undefined) return undefined;
    let origin: string;
    try {
      origin = new URL(page.url()).origin;
    } catch {
      origin = UNKNOWN_PAIRED_ORIGIN;
    }
    if (origin === "null") origin = UNKNOWN_PAIRED_ORIGIN;
    const size = page.viewportSize() ?? { width: 1280, height: 720 };
    const viewport = {
      width: Math.min(MAX_PAIRED_BROWSER_FRAME_WIDTH, Math.max(1, Math.round(size.width))),
      height: Math.min(MAX_PAIRED_BROWSER_FRAME_HEIGHT, Math.max(1, Math.round(size.height))),
    };
    const digest = (value: string) => createHash("sha256").update(value).digest("hex");
    return {
      identity: owned,
      contextId: String(contextId),
      target: {
        tabId: tab.tabId,
        documentVersion: PairedBrowserDocumentVersion.make(
          digest(`${tab.tabId}\n${tab.navigation.documentGeneration}\n${page.url()}`),
        ),
        origin,
        // No real policy version equals the unknown one, so the engine
        // withholds such a page as outside the held document.
        originPolicyVersion:
          origin === UNKNOWN_PAIRED_ORIGIN
            ? UNKNOWN_PAIRED_ORIGIN
            : digest([...owned.allowedOrigins].sort().join("\n")).slice(0, 32),
        viewport,
        devicePixelRatio: 1,
      },
      inputViewport: viewport,
      personInputs: this.#pairedInputs.get(owned) ?? 0,
      privateCustody: this.#activeScriptPages.has(page),
      nativePromptOpen: false,
      capture: async () => {
        const bytes = await this.#pairedFrame(page);
        return {
          isEmpty: () => bytes.byteLength === 0,
          toJPEG: () => bytes,
          getSize: () => browserRecordingFrameSize(bytes) ?? { width: 0, height: 0 },
        };
      },
      input: async (events, width, height, canContinue) => {
        this.#pairedInputs.set(owned, (this.#pairedInputs.get(owned) ?? 0) + 1);
        const session = await this.#pairedSession(page);
        const send = (method: string, parameters?: Record<string, unknown>) =>
          session.send(method, parameters);
        const toPoint = (nx: number, ny: number) => ({
          x: Math.min(width - 1, Math.max(0, Math.floor(nx * width))),
          y: Math.min(height - 1, Math.max(0, Math.floor(ny * height))),
        });
        try {
          for (const event of events) {
            if (!canContinue()) throw new Error("Paired Browser hold changed during input.");
            await dispatchPairedInputEvent(send, undefined, event, toPoint, canContinue, "mouse");
          }
          // A picture taken before the input may already be labelled with the
          // document the input led to; the next frame is taken afresh.
          this.#pairedFrames.delete(page);
        } catch (error) {
          await send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] }).catch(
            () => undefined,
          );
          throw error;
        }
      },
      observe: () => () => {
        if (this.#activeScriptPages.has(page)) throw new Error("A page script holds the page.");
      },
      startFileChooserInterception: (onChooser) => {
        if (page.on === undefined || page.off === undefined) return () => undefined;
        const listener = (chooser: PlaywrightFileChooserPort) => {
          void chooser
            .element()
            .getAttribute("accept")
            .catch(() => null)
            .then((accept) =>
              onChooser({
                accept: (accept ?? "")
                  .split(",")
                  .map((entry) => entry.trim().slice(0, 128))
                  .filter((entry) => entry.length > 0),
                multiple: chooser.isMultiple(),
                resolve: async (paths) => {
                  await chooser.setFiles(chooser.isMultiple() ? paths : paths.slice(0, 1));
                  // Counted only once the files landed: the engine counts a
                  // file choice only when it succeeds, and the two counts
                  // must stay in step for the lease to stay live.
                  this.#pairedInputs.set(owned, (this.#pairedInputs.get(owned) ?? 0) + 1);
                  return true;
                },
              }),
            );
        };
        page.on("filechooser", listener);
        return () => page.off?.("filechooser", listener);
      },
    };
  }

  /**
   * The headless page's picture for a view-only watcher. It reads the same
   * shared picture a device's hold reads, so watchers and a lease cost one
   * capture per frame interval, and it neither claims the page nor counts as
   * a person's input.
   */
  watchFrame = async (
    contextId: BrowserContextId,
    input: { readonly protectCredentials: boolean },
    signal: AbortSignal,
  ): Promise<BrowserRuntimeWatchFrame> => {
    const target = this.#pairedPageOf(contextId);
    const page = this.#contexts.get(contextId)?.page;
    if (
      target === undefined ||
      page === undefined ||
      target.target.origin === UNKNOWN_PAIRED_ORIGIN
    ) {
      return { status: "unavailable" };
    }
    const custody = () =>
      this.#activeScriptPages.has(page) || this.#quarantinedScriptPages.has(page);
    if (custody()) return { status: "withheld", reason: "private-custody" };
    // Under Strict a credential field stays off every screen but the window's
    // own; outside Strict the watcher sees what the window shows.
    if (input.protectCredentials && (await sensitiveDocument(page).catch(() => true))) {
      return { status: "withheld", reason: "private-custody" };
    }
    let bytes: Uint8Array;
    try {
      bytes = await this.#pairedFrame(page);
    } catch {
      return { status: "unavailable" };
    }
    if (signal.aborted || bytes.byteLength === 0) return { status: "unavailable" };
    if (custody()) return { status: "withheld", reason: "private-custody" };
    // The page may have moved on while the picture was taken: a picture is
    // sent only of the document both checks saw, and, under Strict, only when
    // that document still holds no credential field after it, so a sign-in
    // page reached between the first check and the capture is never sent.
    const after = this.#pairedPageOf(contextId);
    if (
      after === undefined ||
      after.target.documentVersion !== target.target.documentVersion ||
      after.target.originPolicyVersion !== target.target.originPolicyVersion
    ) {
      return { status: "withheld", reason: "outside-document" };
    }
    if (input.protectCredentials && (await sensitiveDocument(page).catch(() => true))) {
      return { status: "withheld", reason: "private-custody" };
    }
    if (custody()) return { status: "withheld", reason: "private-custody" };
    if (bytes.byteLength > MAX_PAIRED_BROWSER_FRAME_BYTES) return { status: "unavailable" };
    return {
      status: "frame",
      frame: {
        documentVersion: target.target.documentVersion,
        viewport: target.target.viewport,
        devicePixelRatio: target.target.devicePixelRatio,
        jpegBase64: Buffer.from(bytes).toString("base64"),
      },
    };
  };

  /** The page's JPEG picture, taken at most once per frame interval however many read it. */
  #pairedFrame(page: PlaywrightPagePort): Promise<Uint8Array> {
    const now = performance.now();
    const cached = this.#pairedFrames.get(page);
    if (cached !== undefined && now - cached.at < PAIRED_FRAME_REUSE_MS) return cached.bytes;
    const bytes = page.screenshot({ type: "jpeg", quality: 70, scale: "css" });
    this.#pairedFrames.set(page, { at: now, bytes });
    return bytes;
  }

  #pairedSession(page: PlaywrightPagePort): Promise<PlaywrightProtocolSessionPort> {
    const existing = this.#pairedSessions.get(page);
    if (existing !== undefined) return existing;
    const opening = page.context?.().newCDPSession(page);
    if (opening === undefined) return Promise.reject(new Error("No protocol session."));
    const kept = opening
      .then(async (session) => {
        return session;
      })
      .catch((error: unknown) => {
        this.#pairedSessions.delete(page);
        throw error;
      });
    this.#pairedSessions.set(page, kept);
    return kept;
  }

  async inspectTarget(
    contextId: BrowserContextId,
    selector: string,
    signal: AbortSignal,
  ): Promise<BrowserTargetInspection> {
    const page = await this.#page(contextId, signal);
    // A field inside a frame is checked in that frame; one that cannot be
    // reached is treated as sensitive, as an unreadable field always was.
    const target =
      selector === ":focus"
        ? undefined
        : await targetDocument(
            page,
            selector,
            this.#contexts.get(contextId)?.allowedOrigins ?? [],
          ).catch(() => null);
    const sensitive =
      target === null
        ? true
        : target === undefined
          ? await sensitiveTarget(page, selector)
          : await sensitiveTarget(target.document, target.selector);
    throwIfAborted(signal);
    return { sensitive };
  }

  /** A dedicated CDP session shares the native capture's bounded privacy rules. */
  async describePoint(
    contextId: BrowserContextId,
    point: { readonly x: number; readonly y: number },
    signal: AbortSignal,
    _selectionId?: string,
    withMarkup?: boolean,
    pick?: BrowserPickRead,
  ): Promise<BrowserPointObservation> {
    const page = await this.#page(contextId, signal);
    const owned = this.#contexts.get(contextId);
    // The element picker reads any http or https page; a note keeps the origin check.
    const admits = (url: string) =>
      withMarkup === true
        ? pickReadsAddress(url)
        : owned !== undefined && originAllowed(url, owned.allowedOrigins);
    const current = () =>
      !signal.aborted &&
      owned !== undefined &&
      this.#contexts.get(contextId) === owned &&
      owned.page === page &&
      admits(page.url());
    if (!current()) return { status: "unavailable", reason: "page-changed" };
    const opening = page.context?.().newCDPSession(page);
    if (opening === undefined) return { status: "unavailable", reason: "capture-unavailable" };
    let session: PlaywrightProtocolSessionPort | undefined;
    let finished = false;
    const release = (value: PlaywrightProtocolSessionPort) => {
      void value.detach?.().catch(() => undefined);
    };
    // A port ignoring abort may finish opening later; it never gains a reader
    // and its dedicated session is still released. No shared debugger is touched.
    const opened = opening.then((value) => {
      if (finished || !current()) release(value);
      else session = value;
      return value;
    });
    // Sessions of child frames in another process, opened for this pick only.
    const frameSessions = new Map<string, PlaywrightProtocolSessionPort>();
    const frameSession = async (frameId: string): Promise<string | undefined> => {
      const context = page.context?.();
      if (context === undefined) return undefined;
      // The first frame is the page's own, already reached through its session.
      for (const frame of page.frames().slice(1)) {
        let candidate: PlaywrightProtocolSessionPort;
        try {
          candidate = await context.newCDPSession(frame);
        } catch {
          continue;
        }
        if (finished || !current()) {
          release(candidate);
          return undefined;
        }
        // A frame that stops answering must not hold its session past the
        // pick: the pick's own end wins the race and releases it below.
        const tree = await new Promise<unknown>((resolve) => {
          const ended = () => resolve(undefined);
          if (signal.aborted) return ended();
          signal.addEventListener("abort", ended, { once: true });
          void candidate
            .send("Page.getFrameTree")
            .then(resolve, ended)
            .finally(() => signal.removeEventListener("abort", ended));
        });
        // The pick may have ended while the frame answered; its cleanup has run.
        if (finished || !current()) {
          release(candidate);
          return undefined;
        }
        if (frameTreeRootId(tree) === frameId) {
          const key = `frame-${String(frameSessions.size + 1)}`;
          frameSessions.set(key, candidate);
          return key;
        }
        release(candidate);
      }
      return undefined;
    };
    try {
      return await captureBrowserFeedbackPoint(
        {
          send: async (method, parameters, frame) => {
            // A release is sent at once, before the pick's own cleanup detaches
            // the session, and even after the pick was cut off.
            const value =
              frame === undefined ? (session ?? (await opened)) : frameSessions.get(frame);
            if (value === undefined || (!current() && !releasesPickHold(method, parameters)))
              throw new Error("Feedback page changed.");
            return value.send(method, parameters);
          },
          current,
          admits,
          sensitive:
            withMarkup === true && pick?.readsSignInPages === true
              ? async () => false
              : () => sensitiveDocument(page),
          ...(withMarkup === true ? { frameSession } : {}),
          digest: (value) => createHash("sha256").update(value).digest("hex"),
        },
        point,
        signal,
        withMarkup === true,
        withMarkup === true ? pick?.componentRead : undefined,
      );
    } finally {
      finished = true;
      if (session !== undefined) release(session);
      for (const frame of frameSessions.values()) release(frame);
      // Attach a rejection handler even if credential protection refused
      // before the capture needed its protocol session.
      void opened.catch(() => undefined);
    }
  }

  async peek(contextId: BrowserContextId, signal: AbortSignal): Promise<BrowserRuntimeObservation> {
    const page = await this.#page(contextId, signal);
    const owned = this.#contexts.get(contextId);
    return this.#observe(page, owned?.protectCredentials ?? true, owned?.allowedOrigins ?? [], {
      text: false,
      screenshot: true,
      snapshot: false,
    });
  }

  async act(
    contextId: BrowserContextId,
    request: BrowserRuntimeAction,
    signal: AbortSignal,
  ): Promise<BrowserRuntimeObservation> {
    const owned = this.#contexts.get(contextId);
    // A download is held only while an agent action that was allowed to
    // download runs; at any other time the context cancels it.
    if (request.downloads === "hold") owned?.downloads.begin(request.downloadLimits);
    if (owned !== undefined) {
      owned.dialogAnswer =
        request.dialog ?? (request.kind === "dialog" ? undefined : owned.armedDialogAnswer);
    }
    // Marked before the call's first wait (for the tab's navigation guard, a
    // stale-target check): a hand-off that came during those found no start
    // and no recording, and the start went on to record the person's page.
    const starting: StartingRecording | undefined =
      request.kind === "record-start" && owned !== undefined ? {} : undefined;
    if (owned !== undefined && starting !== undefined) owned.startingRecording = starting;
    let observed: BrowserRuntimeObservation;
    try {
      observed = await this.#act(contextId, request, signal);
    } finally {
      if (owned !== undefined && starting !== undefined) this.#settleStart(owned, starting);
      if (owned !== undefined) {
        if (request.kind !== "dialog" && owned.dialogAnswer === undefined) {
          owned.armedDialogAnswer = undefined;
        }
        owned.dialogAnswer = undefined;
      }
      // The reports wait for the next answer if this action failed.
      if (request.downloads === "hold") await owned?.downloads.finish(signal);
    }
    // Every dialog the page raised since the last action is reported once,
    // with how it was answered.
    const dialogs = owned?.dialogs.splice(0) ?? [];
    const downloads = owned?.downloads.takeReports() ?? [];
    return {
      ...observed,
      ...(dialogs.length === 0 ? {} : { dialogs }),
      ...(downloads.length === 0 ? {} : { downloads }),
    };
  }

  /**
   * Verify that the live page and target field can accept `type-secret` without
   * typing or spending the secret handle.
   */
  async inspectSecretTarget(
    contextId: BrowserContextId,
    request: BrowserSecretTargetCheckRequest,
    signal: AbortSignal,
  ): Promise<BrowserSecretTargetCheckResult> {
    const verified = await this.#verifySecretTarget(contextId, request, signal);
    return verified.status === "ready" ? { status: "ready" } : verified;
  }

  /**
   * Type a redeemed thread secret into one verified editable field. Never
   * returns screenshots, page text, or the secret value.
   */
  async typeSecret(
    contextId: BrowserContextId,
    request: BrowserSecretTypeRequest,
    signal: AbortSignal,
  ): Promise<BrowserSecretTypeResult> {
    const verified = await this.#verifySecretTarget(contextId, request, signal);
    if (verified.status !== "ready") return verified;
    const { page, target, allowedOrigins, frameUrl } = verified;
    const requireCredentialField = request.requireCredentialField !== false;
    const recheckOrigin = (): BrowserSecretTypeResult | undefined => {
      const topRefusal = secretTargetOriginRefusal(
        page.url(),
        allowedOrigins,
        request.expectedOrigin,
      );
      if (topRefusal !== undefined) return topRefusal;
      if (
        request.expectedOrigin !== undefined &&
        frameUrl !== undefined &&
        !isSameOriginSecretFrame(frameUrl(), request.expectedOrigin)
      ) {
        return {
          status: "refused",
          reason: "unapproved-page",
          message: "The target frame does not match the secret's approved site.",
        };
      }
      return undefined;
    };
    try {
      if (request.clear === false) {
        await target.document.click(target.selector);
        await moveCaretToEnd(target.document, target.selector, page);
        const postClickRefusal = recheckOrigin();
        if (postClickRefusal !== undefined) return postClickRefusal;
        const postClickEditable = await editableSecretTarget(
          target.document,
          target.selector,
          requireCredentialField,
          request.expectedOrigin,
        );
        if (postClickEditable !== "editable") {
          return postClickEditable === "wrong-origin"
            ? {
                status: "refused",
                reason: "unapproved-page",
                message: "The target frame does not match the secret's approved site.",
              }
            : {
                status: "refused",
                reason: postClickEditable === "not-editable" ? "not-editable" : "not-found",
                message: "The target element changed before typing the secret.",
              };
        }
        await page.keyboard.insertText(request.value);
      } else {
        const preFillRefusal = recheckOrigin();
        if (preFillRefusal !== undefined) return preFillRefusal;
        await target.document.fill(target.selector, request.value);
      }
    } catch {
      return {
        status: "refused",
        reason: "unavailable",
        message: "Could not type the secret into that field.",
      };
    }
    const url = page.url();
    const title = await page.title().catch(() => "");
    return {
      status: "typed",
      ...(url === "" || url === "about:blank"
        ? {}
        : { url: bounded(redactedBrowserUrl(url), 4096) }),
      ...(title.trim() === "" ? {} : { title: bounded(title, 1024) }),
    };
  }

  async #verifySecretTarget(
    contextId: BrowserContextId,
    request: BrowserSecretTargetCheckRequest,
    signal: AbortSignal,
  ): Promise<
    | {
        readonly status: "ready";
        readonly page: PlaywrightPagePort;
        readonly target: { readonly document: PlaywrightDocumentPort; readonly selector: string };
        readonly allowedOrigins: ReadonlyArray<string>;
        readonly frameUrl?: (() => string) | undefined;
      }
    | Extract<BrowserSecretTargetCheckResult, { readonly status: "refused" }>
  > {
    if (signal.aborted) {
      return {
        status: "refused",
        reason: "unavailable",
        message: "Typing the secret was cancelled.",
      };
    }
    const page = await this.#page(contextId, signal);
    const owned = this.#contexts.get(contextId);
    const allowedOrigins = owned?.allowedOrigins ?? [];
    const pageRefusal = secretTargetOriginRefusal(
      page.url(),
      allowedOrigins,
      request.expectedOrigin,
    );
    if (pageRefusal !== undefined) return pageRefusal;
    try {
      await refuseStaleTarget(page, request.target, request.expected, allowedOrigins);
    } catch (error) {
      if (error instanceof BrowserTargetStaleError) {
        return {
          status: "refused",
          reason: "stale-target",
          message: error.message,
        };
      }
      return {
        status: "refused",
        reason: "not-found",
        message: "The target element could not be verified.",
      };
    }
    let target: {
      readonly document: PlaywrightDocumentPort;
      readonly selector: string;
      readonly frameUrl?: (() => string) | undefined;
    };
    try {
      target = await targetDocument(page, request.target, allowedOrigins, request.expectedOrigin);
    } catch (error) {
      if (error instanceof BrowserSecretOriginError) {
        return {
          status: "refused",
          reason: "unapproved-page",
          message: error.message,
        };
      }
      return {
        status: "refused",
        reason: "not-found",
        message: "The target element could not be found.",
      };
    }
    const requireCredentialField = request.requireCredentialField !== false;
    const editable = await editableSecretTarget(
      target.document,
      target.selector,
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
    if (editable === "not-found") {
      return {
        status: "refused",
        reason: "not-found",
        message: "The target element could not be found.",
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
    if (signal.aborted) {
      return {
        status: "refused",
        reason: "unavailable",
        message: "Typing the secret was cancelled.",
      };
    }
    // Re-check origin after async DOM probes so an in-flight redirect cannot swap the site.
    const postProbeRefusal = secretTargetOriginRefusal(
      page.url(),
      allowedOrigins,
      request.expectedOrigin,
    );
    if (postProbeRefusal !== undefined) return postProbeRefusal;
    if (
      request.expectedOrigin !== undefined &&
      target.frameUrl !== undefined &&
      !isSameOriginSecretFrame(target.frameUrl(), request.expectedOrigin)
    ) {
      return {
        status: "refused",
        reason: "unapproved-page",
        message: "The target frame does not match the secret's approved site.",
      };
    }
    return { status: "ready", page, target, allowedOrigins, frameUrl: target.frameUrl };
  }

  /** The held file for a download the agent asked to save, if this context still holds it. */
  claimDownload(contextId: BrowserContextId, downloadId: string): Promise<string | undefined> {
    return Promise.resolve(this.#contexts.get(contextId)?.downloads.claim(downloadId));
  }

  async discardDownload(contextId: BrowserContextId, downloadId: string): Promise<void> {
    await this.#contexts.get(contextId)?.downloads.discard(downloadId);
  }

  async #act(
    contextId: BrowserContextId,
    request: BrowserRuntimeAction,
    signal: AbortSignal,
  ): Promise<BrowserRuntimeObservation> {
    const page = await this.#page(contextId, signal);
    const owned = this.#contexts.get(contextId);
    if (owned !== undefined) owned.blockedNavigationUrl = undefined;
    // The recorded tab closed on its own and another took its place.
    await this.#leaveRecordedTab(owned, page);
    const allowedOrigins = owned?.allowedOrigins ?? [];
    await refuseStaleTarget(page, request.target, request.expected, allowedOrigins);
    await refuseStaleTarget(page, request.destination, request.destinationExpected, allowedOrigins);
    // The document an element target sits in, a frame's when its ref stepped
    // into one, and the selector inside it.
    const at = (target: string | undefined, message: string) =>
      targetDocument(page, required(target, message), allowedOrigins);
    let recording: BrowserRuntimeRecording | undefined;
    let pageToolCall: BrowserPageToolsResult | undefined;
    switch (request.kind) {
      case "navigate": {
        // A site the person typed joins this page's allowed sites, as the
        // server added it to its own record before marking the navigation as
        // the person's (maintainer decision, 2026-12-04). A site a redirect
        // reaches is not added, so the guards below still refuse it.
        if (owned !== undefined && request.startedBy === "person" && request.target !== undefined) {
          // A page accepting a local server's certificate ignores certificate
          // errors for every site it loads, so it gains none.
          const admission = admitTypedSite(
            { allowedOrigins: owned.allowedOrigins },
            request.target,
            owned.acceptsLocalCertificate,
          );
          if (admission.kind === "admitted") owned.allowedOrigins = admission.policy.allowedOrigins;
        }
        const tab = owned?.tabs.find((candidate) => candidate.page === page);
        await tab?.navigation.guardReady;
        const named: NonNullable<HeadlessTabNavigation["namedLoad"]> = {
          url: required(request.target, "Navigate actions require a URL."),
        };
        if (tab !== undefined) tab.navigation.namedLoad = named;
        try {
          await page.goto(named.url);
        } catch (error) {
          const blocked = this.#contexts.get(contextId)?.blockedNavigationUrl;
          throw blocked === undefined ? error : new BrowserNavigationBlockedError(blocked);
        } finally {
          if (tab !== undefined && tab.navigation.namedLoad === named)
            tab.navigation.namedLoad = undefined;
        }
        break;
      }
      case "click": {
        const isOrdinaryLeftClick =
          (request.button === undefined || request.button === "left") &&
          (request.clickCount === undefined || request.clickCount === 1);
        const clickOptions =
          request.button !== undefined || request.clickCount !== undefined
            ? {
                ...(request.button === undefined ? {} : { button: request.button }),
                ...(request.clickCount === undefined ? {} : { clickCount: request.clickCount }),
              }
            : undefined;
        if (
          this.#emulation.get(page)?.touch === true &&
          isOrdinaryLeftClick &&
          (request.pixelPoint !== undefined ||
            request.point !== undefined ||
            splitBrowserFrameTarget(request.target ?? "").frames.length === 0)
        ) {
          // A touch device is tapped, not clicked: the page gets touch events
          // and the click a tap ends in, as it would from a finger. An element
          // inside a frame is still clicked: the tap's point is the page's.
          await this.#tap(page, request);
        } else if (request.pixelPoint !== undefined) {
          await (clickOptions === undefined
            ? page.mouse.click(request.pixelPoint.x, request.pixelPoint.y)
            : page.mouse.click(request.pixelPoint.x, request.pixelPoint.y, clickOptions));
        } else if (request.point === undefined) {
          const target = await at(request.target, "Click actions require a selector or point.");
          await (clickOptions === undefined
            ? target.document.click(target.selector)
            : target.document.click(target.selector, clickOptions));
        } else {
          const point = viewportPoint(page, request.point);
          await (clickOptions === undefined
            ? page.mouse.click(point.x, point.y)
            : page.mouse.click(point.x, point.y, clickOptions));
        }
        break;
      }
      case "type": {
        const value = required(request.value, "Type actions require a value.");
        if (request.target === undefined) {
          if (await sensitiveTarget(page, ":focus")) {
            throw new Error("Octant will not type into a sensitive or credential field.");
          }
          await page.keyboard.insertText(value);
          break;
        }
        // The credential check runs in the field's own frame, whichever it is.
        const target = await at(request.target, "Type actions require a selector.");
        if (await sensitiveTarget(target.document, target.selector)) {
          throw new Error("Octant will not type into a sensitive or credential field.");
        }
        if (request.clear === false) {
          await target.document.click(target.selector);
          await moveCaretToEnd(target.document, target.selector, page);
          await page.keyboard.insertText(value);
        } else {
          await target.document.fill(target.selector, value);
        }
        break;
      }
      case "press":
        if (await sensitiveTarget(page, ":focus")) {
          throw new Error("Octant will not type into a sensitive or credential field.");
        }
        await page.keyboard.press(
          playwrightKey(required(request.value, "Press actions require a key.")),
        );
        break;
      case "scroll":
        if (request.target !== undefined) {
          const target = await at(request.target, "Scroll actions require a valid selector.");
          const deltaX = request.deltaX ?? 0;
          const deltaY = request.deltaY ?? 500;
          await target.document.locator(target.selector).evaluate(
            (element, delta) => {
              element.scrollBy({ left: delta.x, top: delta.y, behavior: "instant" });
            },
            { x: deltaX, y: deltaY },
          );
        } else {
          await page.mouse.wheel(request.deltaX ?? 0, request.deltaY ?? 500);
        }
        break;
      case "dialog":
        if (owned !== undefined) owned.armedDialogAnswer = request.dialog;
        return {
          ...(page.url() === "about:blank" ? {} : { url: bounded(page.url(), 4096) }),
          ...((await page.title().catch(() => "")).trim() === ""
            ? {}
            : { title: bounded(await page.title().catch(() => ""), 1024) }),
        };
      case "screenshot":
        break;
      case "extract-text":
        break;
      case "snapshot":
        break;
      case "record-start":
        await this.#startRecording(
          required(owned, "Browser context is unavailable."),
          page,
          request,
          (reason) => {
            for (const listener of this.#recordingEndedListeners)
              listener(contextId, reason, request.recording?.id);
          },
        );
        break;
      case "record-stop":
        recording = await this.#stopRecording(required(owned, "Browser context is unavailable."));
        break;
      case "observe-diagnostics":
        return readDiagnostics(required(owned, "Browser context is unavailable."), request);
      case "audit":
        break;
      case "page-tools": {
        // A read like an audit: the page's declared forms, nothing filled.
        const title = await page.title();
        return {
          ...(page.url() === "about:blank" ? {} : { url: bounded(page.url(), 4096) }),
          ...(title.trim() === "" ? {} : { title: bounded(title, 1024) }),
          pageTools: await page.evaluate(readBrowserPageTools, BROWSER_PAGE_TOOLS_LIST_REQUEST),
        };
      }
      case "page-tool-call":
        pageToolCall = await page.evaluate(
          readBrowserPageTools,
          browserPageToolCallRequest(
            required(request.pageTool, "A page tool call names the tool it calls."),
          ),
        );
        break;
      case "wait":
        if (request.waitFor !== undefined) {
          await waitForConditions(page, request.waitFor, signal, allowedOrigins);
        } else {
          try {
            const target = await at(request.target, "Wait actions require a selector.");
            await target.document
              .locator(target.selector)
              .waitFor({ timeout: DEFAULT_BROWSER_WAIT_MS });
          } catch {
            throw new BrowserWaitTimedOutError(
              `The wait timed out after ${String(DEFAULT_BROWSER_WAIT_MS)} ms: the element never appeared.`,
            );
          }
        }
        break;
      case "resize":
        // A size change ends the recording before the page takes the new
        // size, under the page it shows now.
        await this.#emulate(page, request, () => this.#cutRecording(owned, "viewport-changed"));
        break;
      case "hover": {
        const target = await at(request.target, "Hover actions require an element.");
        await target.document.hover(target.selector);
        break;
      }
      case "select": {
        const { document, selector } = await at(
          request.target,
          "Select actions require an element.",
        );
        const choices =
          request.values ??
          (request.value === undefined
            ? undefined
            : [required(request.value, "Select actions require an option.")]);
        if (choices === undefined || choices.length === 0) {
          throw new Error("Select actions require an option.");
        }
        // Playwright waits for a missing option until its timeout; a page with
        // no such option is the agent's mistake to hear about now.
        const exists = await document
          .locator(selector)
          .evaluate((element) =>
            element instanceof HTMLSelectElement
              ? Array.from(element.options).map((option) => [option.value, option.label])
              : [],
          );
        const resolvedValues: string[] = [];
        for (const choice of choices) {
          const matched = exists.find((pair) => pair.includes(choice));
          if (matched === undefined) {
            throw new Error("The list has no option with that value or label.");
          }
          resolvedValues.push(matched[0] ?? choice);
        }
        await document.selectOption(
          selector,
          resolvedValues.length === 1 ? (resolvedValues[0] ?? choices[0] ?? "") : resolvedValues,
        );
        break;
      }
      case "drag": {
        const from = await at(request.target, "Drag actions require an element.");
        const to = await at(request.destination, "Drag actions require where to drop.");
        if (from.document !== to.document) {
          throw new Error("A drag starts and ends in the same frame.");
        }
        await from.document.dragAndDrop(from.selector, to.selector);
        break;
      }
      case "upload": {
        const target = await at(request.target, "Upload actions require a file field.");
        await target.document.setInputFiles(target.selector, request.files ?? []);
        break;
      }
      case "tab-list":
        return this.#tabsObservation(required(owned, "Browser context is unavailable."));
      case "tab-open": {
        const tabs = required(owned, "Browser context is unavailable.");
        if (tabs.tabs.length >= tabs.maxTabs) {
          throw new Error("This browser context is at its tab limit.");
        }
        tabs.openingTab = true;
        let opened: PlaywrightPagePort;
        try {
          opened = await tabs.context.newPage();
        } finally {
          tabs.openingTab = false;
        }
        this.#collectDiagnostics(tabs, opened);
        const adopted = this.#adoptTab(tabs, opened);
        // The new tab is never driven unguarded: a guard that cannot attach
        // has already closed it and rejects here.
        await adopted.navigation.guardReady;
        await this.#leaveRecordedTab(tabs, opened);
        tabs.page = opened;
        if (request.target !== undefined) {
          const named: NonNullable<HeadlessTabNavigation["namedLoad"]> = { url: request.target };
          adopted.navigation.namedLoad = named;
          try {
            await opened.goto(request.target);
          } catch (error) {
            const blocked = tabs.blockedNavigationUrl;
            throw blocked === undefined ? error : new BrowserNavigationBlockedError(blocked);
          } finally {
            if (adopted.navigation.namedLoad === named) adopted.navigation.namedLoad = undefined;
          }
        }
        await leaveUnapprovedLanding(opened, tabs.allowedOrigins);
        return this.#tabsObservation(tabs);
      }
      case "tab-select": {
        const tabs = required(owned, "Browser context is unavailable.");
        const chosen = tabs.tabs.find((tab) => tab.tabId === request.tabId);
        if (chosen === undefined) throw new Error("This browser context has no such tab.");
        await this.#leaveRecordedTab(tabs, chosen.page);
        tabs.page = chosen.page;
        await leaveUnapprovedLanding(chosen.page, tabs.allowedOrigins);
        return this.#tabsObservation(tabs);
      }
      case "tab-close": {
        const tabs = required(owned, "Browser context is unavailable.");
        const index = tabs.tabs.findIndex((tab) => tab.tabId === request.tabId);
        const closing = tabs.tabs[index];
        if (closing === undefined) throw new Error("This browser context has no such tab.");
        if (tabs.tabs.length === 1) throw new Error("A browser context keeps its last tab.");
        if (closing.page === tabs.recording?.page) await this.#leaveRecordedTab(tabs, undefined);
        tabs.tabs.splice(index, 1);
        await closing.page.close();
        if (tabs.page === closing.page) {
          tabs.page = tabs.tabs[Math.min(index, tabs.tabs.length - 1)]?.page;
        }
        return this.#tabsObservation(tabs);
      }
      case "close-tab": {
        await this.#leaveRecordedTab(owned, undefined);
        await page.close();
        const tabs = this.#contexts.get(contextId);
        if (tabs !== undefined) {
          tabs.tabs = tabs.tabs.filter((tab) => tab.page !== page);
          tabs.page = tabs.tabs.at(-1)?.page;
        }
        return {};
      }
    }
    let activePage = owned?.page ?? page;
    const syncAdoptedActivePage = async (): Promise<void> => {
      if (owned === undefined || owned.page === undefined || owned.page === activePage) return;
      activePage = owned.page;
      const adoptedTab = owned.tabs.find((tab) => tab.page === activePage);
      await adoptedTab?.navigation.guardReady.catch(() => undefined);
      await this.#leaveRecordedTab(owned, activePage);
    };
    if (activePage !== page) {
      const adoptedTab = owned?.tabs.find((tab) => tab.page === activePage);
      await adoptedTab?.navigation.guardReady.catch(() => undefined);
      await this.#leaveRecordedTab(owned, activePage);
    }
    if (SETTLING_ACTIONS.has(request.kind)) {
      await settle(activePage);
      const beforeSettle = activePage;
      await syncAdoptedActivePage();
      if (activePage !== beforeSettle) await settle(activePage);
    } else {
      await syncAdoptedActivePage();
    }
    const tabChanged = activePage !== page;
    if (owned !== undefined) await leaveUnapprovedLanding(activePage, owned.allowedOrigins);
    throwIfAborted(signal);
    if (request.kind === "snapshot") {
      const snap = await this.#snapshot(
        activePage,
        owned?.protectCredentials ?? true,
        allowedOrigins,
      );
      const includeParts = new Set(request.include ?? []);
      if (!includeParts.has("screenshot") && !includeParts.has("text")) {
        return tabChanged ? { ...snap, tabChanged: true } : snap;
      }
      const extra = await this.#observe(
        activePage,
        owned?.protectCredentials ?? true,
        allowedOrigins,
        {
          text: includeParts.has("text"),
          screenshot: includeParts.has("screenshot"),
          snapshot: false,
        },
        undefined,
      );
      return {
        ...snap,
        ...(extra.screenshotDataUrl === undefined
          ? {}
          : { screenshotDataUrl: extra.screenshotDataUrl }),
        ...(extra.extractedText === undefined ? {} : { extractedText: extra.extractedText }),
        ...(extra.viewport === undefined ? {} : { viewport: extra.viewport }),
        ...(tabChanged ? { tabChanged: true } : {}),
      };
    }
    if (request.kind === "audit") {
      const audited = await this.#audit(activePage, request);
      return tabChanged ? { ...audited, tabChanged: true } : audited;
    }
    const include = new Set(request.include ?? []);
    const observed = await this.#observe(
      activePage,
      owned?.protectCredentials ?? true,
      allowedOrigins,
      {
        text: request.kind === "extract-text" || include.has("text"),
        screenshot: request.kind === "screenshot" || include.has("screenshot"),
        snapshot: include.has("snapshot"),
      },
      request.kind === "extract-text" ? request.target : undefined,
    );
    const withTabChange = tabChanged ? { ...observed, tabChanged: true } : observed;
    if (recording !== undefined) return { ...withTabChange, recording };
    if (pageToolCall !== undefined) return { ...withTabChange, pageToolCall };
    if (request.kind !== "resize") return withTabChange;
    const emulation = await measureEmulation(activePage);
    return emulation === undefined ? withTabChange : { ...withTabChange, emulation };
  }

  /**
   * Start recording the tab in front through its own screencast, at the
   * page's own size, into a video the Browser's own encoder makes in a blank
   * page of Octant's. A recording already running is dropped first: only the
   * call that started it ever stops it. Each frame is looked at before the
   * next is asked for. Under Strict a frame of a page that holds a credential
   * field, or of an origin the thread did not approve, is left out, as a
   * screenshot of it would be withheld; outside Strict every frame of the
   * recorded tab is kept. A Browser that encodes neither VP9 nor VP8 refuses.
   */
  /**
   * The start's call ended. A hand-off came while it was answered: what began
   * is ended with it now, and one that never began answers that nothing was
   * kept.
   */
  #settleStart(owned: OwnedRuntimeContext, starting: StartingRecording): void {
    if (owned.startingRecording === starting) owned.startingRecording = undefined;
    if (starting.answer === undefined) return;
    const begun = owned.recording;
    if (begun !== undefined && starting.handOff !== undefined) {
      owned.recording = undefined;
      if (begun.ended() === undefined) {
        begun.endCollection(performance.now(), starting.handOff);
        begun.stopReceiving();
        void begun.session.send("Page.stopScreencast").catch(() => undefined);
      }
      starting.answer(this.#finishRecording(begun));
    } else {
      starting.answer(Promise.resolve({ status: "empty" }));
    }
  }

  async #startRecording(
    owned: OwnedRuntimeContext,
    page: PlaywrightPagePort,
    request: BrowserRuntimeAction,
    endedEarly: (reason: BrowserRecordingTruncation) => void,
  ): Promise<void> {
    const starting = owned.startingRecording ?? {};
    // Handed to the person before the start got here: nothing is recorded.
    if (starting.handOff !== undefined) return;
    await this.#dropRecording(owned);
    const frameRate = request.recording?.frameRate ?? DEFAULT_BROWSER_RECORDING_FRAME_RATE;
    // Absent reads as Strict, so a caller that did not say keeps the check.
    const checksFrames = request.recording?.checksFrames ?? true;
    const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
    const encoderPage = await this.#openRecordingEncoder();
    if (encoderPage === undefined) throw new BrowserRecordingUnavailableError();
    const encoder = await startBrowserRecordingEncoder(encoderPage.session, {
      ...viewport,
      frameRate,
    }).catch(() => undefined);
    if (encoder === undefined) {
      await encoderPage.close();
      throw new BrowserRecordingUnavailableError();
    }
    const session = await page
      .context?.()
      .newCDPSession(page)
      .catch(() => undefined);
    if (session?.on === undefined) {
      await session?.detach?.().catch(() => undefined);
      await encoderPage.close();
      throw new BrowserRecordingUnavailableError();
    }
    const frames = new BrowserRecordingFrames(
      performance.now(),
      browserRecordingLimits(frameRate, request.recording?.maxBytes),
    );
    const video = new BrowserRecordingVideo(frames, encoder, "image/jpeg");
    let tail: Promise<void> = Promise.resolve();
    let receiving = true;
    let ended: RecordingEnd | undefined;
    let firstFrameLooked = (): void => undefined;
    const firstFrame = new Promise<void>((resolve) => {
      firstFrameLooked = resolve;
    });
    // The facts of the last frame kept, read once for each address it showed,
    // and again while that address has no title yet (a page may set its
    // title only after its first frame).
    let lastShown: { readonly address: string; readonly facts: RecordedTabFacts } | undefined;
    const endCollection = (
      atMs: number,
      reason?: RecordingCut,
      facts?: Promise<RecordedTabFacts>,
    ): RecordingEnd => {
      ended ??= {
        atMs,
        ...(reason === undefined ? {} : { reason }),
        facts: facts ?? recordedTabFacts(page).catch(() => ({})),
      };
      return ended;
    };
    // Handed to the person while the encoder was opened: the screencast is
    // never started on a page that is now theirs.
    if (starting.handOff !== undefined) {
      await session.detach?.().catch(() => undefined);
      await encoderPage.close();
      return;
    }
    session.on("Page.screencastFrame", (parameters) => {
      // A frame that arrives once a hand-off began is the person's page.
      if (!receiving || starting.handOff !== undefined) return;
      const frame = parameters as { readonly data?: unknown; readonly sessionId?: unknown };
      tail = tail.then(async () => {
        try {
          if (!frames.recording || typeof frame.data !== "string") return;
          // Under Strict the page's address is read as the frame arrives and
          // again after the credential check, so a frame is kept only if the
          // page stayed on an approved origin throughout. The credential
          // check fails closed: a page between documents counts as one that
          // holds a field.
          const shown = page.url();
          if (checksFrames) {
            const admitted = (credentialField: boolean) =>
              browserRecordingFrameKept({
                pageUrl: shown,
                allowedOrigins: owned.allowedOrigins,
                credentialField,
              });
            if (
              !admitted(false) ||
              !admitted(owned.protectCredentials && (await sensitiveDocument(page))) ||
              page.url() !== shown
            ) {
              frames.leaveOut();
              return;
            }
          }
          const offer = await video.offer(frame.data, performance.now());
          if (
            offer !== "stopped" &&
            (lastShown?.address !== shown || lastShown.facts.title === undefined)
          ) {
            lastShown = {
              address: shown,
              facts: await recordedTabFacts(page, shown).catch(() => ({})),
            };
          }
          // A bound this frame met stopped the frames without keeping this
          // frame, which may have been looked at only after the tab moved to
          // another page; label the recording with the last page kept.
          if (!frames.recording) {
            const first = ended === undefined;
            endCollection(
              performance.now(),
              undefined,
              lastShown === undefined ? undefined : Promise.resolve(lastShown.facts),
            );
            if (first && frames.truncated !== undefined) endedEarly(frames.truncated);
            // No later frame can be kept, so the page stops sending them now
            // rather than at the stop, which a recording has no clock to force.
            receiving = false;
            void session.send("Page.stopScreencast").catch(() => undefined);
          }
        } catch {
          frames.leaveOut();
        } finally {
          firstFrameLooked();
          // Acknowledged after it was looked at and encoded: the page sends
          // the next frame only then, so a busy page cannot queue frames
          // without bound.
          await session
            .send("Page.screencastFrameAck", { sessionId: frame.sessionId })
            .catch(() => undefined);
        }
      });
    });
    try {
      // No size bound: the frames are the page's own size.
      await session.send("Page.startScreencast", {
        format: "jpeg",
        quality: 90,
        everyNthFrame: 1,
      });
    } catch {
      await session.detach?.().catch(() => undefined);
      await encoderPage.close();
      throw new BrowserRecordingUnavailableError();
    }
    // Registered before the wait below, so a tab change, a drop, or a closing
    // context during it ends the screencast like any other recording.
    owned.recording = {
      page,
      ended: () => ended,
      endCollection,
      frames,
      video,
      closeEncoder: encoderPage.close,
      session,
      settled: () => tail,
      stopReceiving: () => {
        receiving = false;
        // A recording that is ending has no first frame to wait for.
        firstFrameLooked();
      },
      endedEarly,
    };
    // Handed to the person while the screencast started: the start answers at
    // once, and the call's end stops the screencast with the hand-off.
    if (starting.handOff !== undefined) return;
    // A page that does not repaint sends one frame at the start, and looking
    // at it takes a credential check. Starting returns once it was looked at,
    // so a click in the first step cannot move the page on before the
    // recording holds the page it started on (a slow runner lost that frame
    // and kept an empty recording). A page that sends none does not hold the
    // call beyond the bound.
    let boundTimer: ReturnType<typeof setTimeout> | undefined;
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
    }
  }

  /**
   * The recording encoder's blank page, in a context of its own with no
   * network: its one address is answered here and every other request is
   * refused, so nothing the recorded page holds ever reaches it but the
   * frames handed to its fixed script.
   */
  async #openRecordingEncoder(): Promise<
    | {
        readonly session: PlaywrightProtocolSessionPort;
        readonly close: () => Promise<void>;
      }
    | undefined
  > {
    let context: PlaywrightContextPort | undefined;
    try {
      const browser = await this.#ensureBrowser();
      context = await browser.newContext({ offline: true });
      await context.route("**/*", async (route) => {
        if (route.request().url() === BROWSER_RECORDING_ENCODER_URL && route.fulfill) {
          await route.fulfill({
            status: 200,
            contentType: "text/html",
            body: BROWSER_RECORDING_ENCODER_PAGE,
          });
          return;
        }
        await route.abort();
      });
      const encoderPage = await context.newPage();
      await encoderPage.goto(BROWSER_RECORDING_ENCODER_URL);
      const session = await encoderPage.context?.().newCDPSession(encoderPage);
      if (session === undefined) throw new Error("The encoder page has no protocol session.");
      const opened = context;
      return { session, close: () => opened.close().catch(() => undefined) };
    } catch {
      await context?.close().catch(() => undefined);
      return undefined;
    }
  }

  /** End the context's recording and write its video; nothing running is empty. */
  async #stopRecording(owned: OwnedRuntimeContext): Promise<BrowserRuntimeRecording> {
    const recording = owned.recording;
    if (recording === undefined) return { status: "empty" };
    owned.recording = undefined;
    return this.#finishRecording(recording);
  }

  /**
   * End the agent's recording because its page is being handed to the person.
   * Frames stop being taken before this returns, so no frame the page paints
   * once it is the person's is in the video; the video is then built from the
   * frames already received, without reading or touching the page.
   */
  handOffRecording(
    contextId: BrowserContextId,
    reason: BrowserRecordingHandOff,
  ): Promise<BrowserRuntimeRecording> | undefined {
    const owned = this.#contexts.get(contextId);
    // A start still being answered is told of the hand-off, so it begins no
    // screencast, or ends the one it began once the call ends. With no
    // earlier recording to cut here, the start's end answers this hand-off.
    const starting = owned?.startingRecording;
    if (starting !== undefined && starting.handOff === undefined) {
      starting.handOff = reason;
    }
    if (owned?.recording === undefined && starting !== undefined && starting.answer === undefined) {
      return new Promise((resolve) => {
        starting.answer = (recording) => {
          void recording.then(resolve, () => resolve({ status: "empty" }));
        };
      });
    }
    const recording = owned?.recording;
    if (owned === undefined || recording === undefined) return undefined;
    owned.recording = undefined;
    if (recording.ended() === undefined) {
      recording.endCollection(performance.now(), reason);
      recording.stopReceiving();
      void recording.session.send("Page.stopScreencast").catch(() => undefined);
    }
    return this.#finishRecording(recording);
  }

  async #finishRecording(recording: PlaywrightRecording): Promise<BrowserRuntimeRecording> {
    // The frames are stopped only once the screencast has ended and the frames
    // it already sent were checked: stopped first, a frame whose credential
    // check was still running when the stop came would be refused as late,
    // and the recording would lose the page's last state.
    // Still collecting at the stop, the recording's last frame is of the page
    // in the tab now; cut short earlier, it is labelled as it was then.
    const ended = recording.ended() ?? recording.endCollection(performance.now());
    const facts = await ended.facts;
    await this.#endScreencast(recording);
    recording.frames.stop(ended.atMs, ended.reason);
    let result: Awaited<ReturnType<BrowserRecordingVideo["finish"]>>;
    try {
      result = await recording.video.finish(performance.now());
    } finally {
      await recording.closeEncoder();
    }
    if (result.status !== "recorded") return result;
    return {
      status: "recorded",
      dataUrl: `data:video/webm;base64,${Buffer.from(result.bytes).toString("base64")}`,
      frames: result.frames,
      durationMs: result.durationMs,
      ...(result.truncated === undefined ? {} : { truncated: result.truncated }),
      ...(facts.url === undefined ? {} : { url: facts.url }),
      ...(facts.title === undefined ? {} : { title: facts.title }),
      ...(result.poster === undefined
        ? {}
        : { poster: `data:image/jpeg;base64,${Buffer.from(result.poster).toString("base64")}` }),
    };
  }

  /**
   * The recorded tab stops being the one in front: another opens or is chosen
   * (`front`), or the recorded one closes (`front` undefined). A recording
   * belongs to the tab it started on, so it ends here, as a resize ends it,
   * under what that tab showed; the stop still looks at the frames already
   * received. Without this the screencast went on with a tab behind the one
   * the agent drove, and the stop saved it under the front tab's address.
   */
  async #leaveRecordedTab(
    owned: OwnedRuntimeContext | undefined,
    front: PlaywrightPagePort | undefined,
  ): Promise<void> {
    if (front === owned?.recording?.page) return;
    await this.#cutRecording(owned, "tab-changed");
  }

  /**
   * Stop collecting frames now, under what the recorded tab shows now; the
   * stop still looks at the frames already received.
   */
  async #cutRecording(owned: OwnedRuntimeContext | undefined, reason: RecordingCut): Promise<void> {
    const recording = owned?.recording;
    if (recording === undefined || recording.ended() !== undefined) return;
    const ended = recording.endCollection(performance.now(), reason);
    recording.stopReceiving();
    void recording.session.send("Page.stopScreencast").catch(() => undefined);
    recording.endedEarly(reason);
    // Read before the caller closes the tab or resizes it: a closed tab has
    // no title, and the call's next step may take the tab to another page.
    await ended.facts;
  }

  /** Drop a recording without building it: its page or context is going away. */
  async #dropRecording(owned: OwnedRuntimeContext): Promise<void> {
    const recording = owned.recording;
    if (recording === undefined) return;
    owned.recording = undefined;
    recording.frames.withhold(performance.now());
    await this.#endScreencast(recording);
    await recording.closeEncoder();
  }

  async #endScreencast(recording: PlaywrightRecording): Promise<void> {
    recording.stopReceiving();
    await recording.session.send("Page.stopScreencast").catch(() => undefined);
    // A page stuck in its own script would hold the credential check of the
    // last frame; the recording ends without that frame rather than waiting.
    await Promise.race([
      recording.settled(),
      new Promise((resolve) => setTimeout(resolve, 1_000).unref?.()),
    ]);
    await recording.session.detach?.().catch(() => undefined);
  }

  /**
   * Make the agent's page look like another device, on this page only: the
   * context and the browser stay as they were. Each field changes what it
   * names; a call naming none restores size, touch, and color scheme together.
   * `beforeSizeChange` runs once nothing can refuse the call any more and only
   * when the page's size changes, or may change: the scale an override set is
   * not kept, so a page under one counts as changing.
   */
  async #emulate(
    page: PlaywrightPagePort,
    request: BrowserRuntimeAction,
    beforeSizeChange: () => Promise<void>,
  ): Promise<void> {
    const restoring = emulationRestore(request);
    const state = this.#emulation.get(page) ?? {
      deviceOverride: false,
      touch: false,
    };
    this.#emulation.set(page, state);
    const session = async (): Promise<PlaywrightProtocolSessionPort> => {
      if (state.session !== undefined) return state.session;
      const opened = await page.context?.().newCDPSession(page);
      if (opened === undefined) throw new Error("This Browser cannot emulate a device.");
      state.session = opened;
      return opened;
    };
    const sizing = request.viewport !== undefined || restoring;
    const size = request.viewport ?? DEFAULT_VIEWPORT;
    const scale = request.deviceScaleFactor ?? 1;
    const mobile = request.mobile ?? false;
    const touch = restoring ? false : request.touch;
    const colorScheme = restoring ? "default" : request.colorScheme;
    // Nothing was overridden yet, so there is nothing for "default" to undo.
    const schemeChange =
      colorScheme !== undefined &&
      !(colorScheme === "default" && state.baselineScheme === undefined);
    // What can refuse the call is found out before the page changes at all,
    // so a refused call leaves the page, and a recording of it, as they were.
    if (
      (sizing && (state.deviceOverride || scale !== 1 || mobile)) ||
      (touch !== undefined && touch !== state.touch)
    ) {
      await session();
    }
    if (schemeChange && page.emulateMedia === undefined) {
      throw new Error("This Browser cannot emulate a device.");
    }
    if (sizing) {
      const held = page.viewportSize();
      if (
        state.deviceOverride ||
        scale !== 1 ||
        mobile ||
        held === null ||
        held.width !== size.width ||
        held.height !== size.height
      ) {
        await beforeSizeChange();
      }
      // The protocol override replaces the viewport's own, so it is cleared
      // before the viewport is set again and set last when a device needs it.
      if (state.deviceOverride) {
        await (await session()).send("Emulation.clearDeviceMetricsOverride");
        state.deviceOverride = false;
        // Playwright sends nothing for a size it already holds, and the clear
        // just took its own override away, so a different size goes first.
        const held = page.viewportSize();
        if (held?.width === size.width && held.height === size.height) {
          await page.setViewportSize({
            width: size.width,
            height: size.height + 1,
          });
        }
      }
      await page.setViewportSize(size);
      if (scale !== 1 || mobile) {
        await (
          await session()
        ).send("Emulation.setDeviceMetricsOverride", {
          width: size.width,
          height: size.height,
          deviceScaleFactor: scale,
          mobile,
        });
        state.deviceOverride = true;
      }
    }
    if (touch !== undefined && touch !== state.touch) {
      await (
        await session()
      ).send("Emulation.setTouchEmulationEnabled", {
        enabled: touch,
        maxTouchPoints: 1,
      });
      state.touch = touch;
    }
    if (schemeChange && page.emulateMedia !== undefined) {
      if (state.baselineScheme === undefined) {
        const before = await measureEmulation(page);
        if (before !== undefined) state.baselineScheme = before.colorScheme;
      }
      await page.emulateMedia({
        colorScheme: colorScheme === "default" ? (state.baselineScheme ?? null) : colorScheme,
      });
    }
  }

  /** A click on a touch-emulated page: one finger down and up on the target. */
  async #tap(page: PlaywrightPagePort, request: BrowserRuntimeAction): Promise<void> {
    let x: number;
    let y: number;
    if (request.pixelPoint !== undefined) {
      ({ x, y } = request.pixelPoint);
    } else if (request.point !== undefined) {
      ({ x, y } = viewportPoint(page, request.point));
    } else {
      const selector = required(request.target, "Click actions require a selector or point.");
      const center = await page.locator(playwrightSelector(selector)).evaluate((element) => {
        // Instant, so a page with smooth scrolling is measured where it ends.
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        const rect = element.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        // The topmost element at the point, looked for inside open shadow
        // roots too, and whether it sits in the target, across shadow hosts.
        let hit = document.elementFromPoint(cx, cy);
        while (hit?.shadowRoot) {
          const inner = hit.shadowRoot.elementFromPoint(cx, cy);
          if (inner === null || inner === hit) break;
          hit = inner;
        }
        let node: Node | null = hit;
        while (node !== null && node !== element) {
          node = node.parentNode instanceof ShadowRoot ? node.parentNode.host : node.parentNode;
        }
        return {
          x: cx,
          y: cy,
          reachable: rect.width >= 1 && rect.height >= 1 && hit !== null && node === element,
        };
      });
      // Playwright's own click waits for the element to be reachable; a tap
      // sent to a covered point would land on whatever covers it.
      if (!center.reachable) throw new Error("Browser target is not visible or is covered.");
      ({ x, y } = center);
    }
    const session = this.#emulation.get(page)?.session;
    if (session === undefined) throw new Error("Touch emulation is not active on this page.");
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  }

  async closeContext(contextId: BrowserContextId): Promise<void> {
    const owned = this.#contexts.get(contextId);
    if (owned === undefined) return;
    this.#contexts.delete(contextId);
    await this.#dropRecording(owned);
    await owned.downloads.dispose();
    await owned.context.close();
  }

  async closeAll(): Promise<void> {
    this.#launchGeneration += 1;
    const contexts = [...this.#contexts.values()];
    this.#contexts.clear();
    await Promise.allSettled(
      contexts.map(async (owned) => {
        await this.#dropRecording(owned);
        await owned.downloads.dispose();
        await owned.context.close();
      }),
    );
    const launching = this.#launching;
    let browser = this.#browser;
    this.#browser = undefined;
    this.#launching = undefined;
    if (browser === undefined && launching !== undefined) {
      browser = await launching.catch(() => undefined);
    }
    if (browser !== undefined) {
      await browser.close();
    }
    await this.#receiptReady.catch(() => undefined);
    if (await this.#waitForProcessGroupExit(this.#browserPid)) {
      await this.#receipt.remove();
      this.#browserPid = undefined;
    }
  }

  async reconcile(): Promise<void> {
    await reconcileProcessReceipts({
      supervisor: "browser",
      ...(this.#options.receiptDirectory === undefined
        ? {}
        : { receiptDirectory: this.#options.receiptDirectory }),
      ...(this.#options.processIdentity === undefined
        ? {}
        : { processIdentity: this.#options.processIdentity }),
      ...(this.#options.processGroupExists === undefined
        ? {}
        : { processGroupExists: this.#options.processGroupExists }),
      ...(this.#options.killProcessGroup === undefined
        ? {}
        : { killProcessGroup: this.#options.killProcessGroup }),
      ...(this.#options.shutdownTimeoutMs === undefined
        ? {}
        : { shutdownTimeoutMs: this.#options.shutdownTimeoutMs }),
    });
  }

  onRecordingEnded(listener: BrowserRecordingEndedListener): () => void {
    this.#recordingEndedListeners.add(listener);
    return () => this.#recordingEndedListeners.delete(listener);
  }

  onProcessExit(listener: () => void): () => void {
    this.#processExitListeners.add(listener);
    return () => this.#processExitListeners.delete(listener);
  }

  async #ensureBrowser(): Promise<PlaywrightBrowserPort> {
    if (this.#browser !== undefined) return this.#browser;
    if (this.#launching !== undefined) return this.#launching;
    const generation = this.#launchGeneration;
    const executablePath = await this.#resolveExecutable();
    if (executablePath === undefined)
      throw new Error("No supported Chromium executable was found.");
    if (this.#launchGeneration !== generation) {
      throw new Error("Browser runtime was closed during launch.");
    }
    this.#launching = this.#options
      .launch(executablePath, (process) => this.#persistBrowserProcess(process))
      .then(async (browser) => {
        if (this.#launchGeneration !== generation) {
          await browser.close().catch(() => undefined);
          throw new Error("Browser runtime was closed during launch.");
        }
        try {
          await this.#armBrowserNavigationGuard(browser);
        } catch (error) {
          // A browser whose out-of-process hops cannot be judged is unowned:
          // close it so no context ever runs under a missing guard.
          await browser.close().catch(() => undefined);
          throw error;
        }
        if (this.#launchGeneration !== generation) {
          await browser.close().catch(() => undefined);
          throw new Error("Browser runtime was closed during launch.");
        }
        this.#browser = browser;
        browser.on("disconnected", () => {
          if (this.#browser !== browser) return;
          this.#browser = undefined;
          this.#launching = undefined;
          const dropped = [...this.#contexts.values()];
          this.#contexts.clear();
          for (const owned of dropped) {
            void this.#dropRecording(owned).catch(() => undefined);
            void owned.downloads.dispose().catch(() => undefined);
          }
          for (const listener of this.#processExitListeners) listener();
        });
        return browser;
      });
    const launching = this.#launching;
    try {
      return await launching;
    } catch (error) {
      const receipt = this.#receipt;
      const pid = this.#browserPid;
      await this.#receiptReady.catch(() => undefined);
      if (await this.#waitForProcessGroupExit(pid)) {
        await receipt.remove();
        if (this.#receipt === receipt) {
          this.#receipt = { ready: Promise.resolve(), remove: async () => undefined };
          this.#receiptReady = Promise.resolve();
          this.#browserPid = undefined;
        }
      }
      if (this.#launching === launching) this.#launching = undefined;
      throw error;
    }
  }

  async #resolveExecutable(): Promise<string | undefined> {
    if (this.#executablePath !== undefined) return this.#executablePath;
    for (const candidate of this.#options.executableCandidates) {
      if (!isAbsolute(candidate) || !(await this.#options.executable(candidate))) continue;
      this.#executablePath = candidate;
      return candidate;
    }
    return undefined;
  }

  async #page(contextId: BrowserContextId, signal: AbortSignal): Promise<PlaywrightPagePort> {
    throwIfAborted(signal);
    const owned = this.#contexts.get(contextId);
    if (owned === undefined) throw new Error("Browser context is unavailable.");
    if (owned.page === undefined) {
      const created = await owned.context.newPage();
      const tab = this.#adoptTab(owned, created);
      owned.page = created;
      this.#collectDiagnostics(owned, created);
      try {
        await tab.navigation.guardReady;
      } catch (error) {
        if (owned.page === created) owned.page = undefined;
        throw error;
      }
    }
    // A tab the context's page event adopted waits on its guard here too.
    await owned.tabs.find((tab) => tab.page === owned.page)?.navigation.guardReady;
    throwIfAborted(signal);
    const page = owned.page;
    if (page === undefined) throw new Error("Browser context is unavailable.");
    if (this.#activeScriptPages.has(page) || this.#quarantinedScriptPages.has(page)) {
      throw new Error(
        "This browser page is occupied by an active or unterminated script. Close or replace the tab before continuing.",
      );
    }
    return page;
  }

  /**
   * Keep what the page reports, bounded as it arrives.
   *
   * The listeners are attached where pages are created — the one place both
   * the initial page and any later one pass through — so an agent that asks for
   * diagnostics gets what happened on this page rather than only what happened
   * since it started listening. Both arrays drop their oldest entry once they
   * are full: the last errors before a failure are the ones worth reading.
   */
  #collectDiagnostics(owned: OwnedRuntimeContext, page: PlaywrightPagePort): void {
    // Attaching twice would record every entry twice, so a full buffer would
    // hold half as many distinct events as its limit claims. Callers cannot
    // deduplicate this themselves: a replacement page arrives from the context
    // while owned.page is still undefined, and again when it is adopted.
    if (owned.instrumentedPages.has(page)) return;
    owned.instrumentedPages.add(page);
    page.on?.("console", (message) => {
      const type = message.type();
      if (type !== "error" && type !== "warning") return;
      const text = bounded(message.text(), MAX_BROWSER_DIAGNOSTIC_TEXT_CHARACTERS);
      if (text === "") return;
      const url =
        page.url() === "about:blank" ? undefined : bounded(redactedBrowserUrl(page.url()), 4096);
      keepDiagnostic(owned, type === "error" ? owned.consoleErrors : owned.consoleWarnings, {
        text,
        ...(url === undefined ? {} : { url }),
      });
    });
    // A completed request's status, never its headers or body: the response
    // object is read for its status and address and let go.
    page.on?.("response", (response) => {
      const status = response.status();
      if (status < 400 || status > 599) return;
      const url = bounded(redactedBrowserUrl(response.url()), 4096);
      if (url === "") return;
      const method = bounded(response.request().method(), 16);
      keepDiagnostic(owned, owned.httpErrors, {
        url,
        ...(method === "" ? {} : { method }),
        status,
      });
    });
    // A navigation the action started on the front page may end as a
    // download rather than a page; the hold keeps accepting its download
    // until one of them happens. A No Content answer (how a refused hop is
    // answered) and a failure other than the abort a download causes end it
    // with neither.
    // Only the front page starts a wait; whatever ends one counts on any page,
    // since a click may bring another tab to the front meanwhile. An abort
    // (`window.stop()`, a detached frame) ends none: it is also how a
    // navigation that became a download ends.
    const mainFrameNavigation = (request: {
      isNavigationRequest?(): boolean;
      frame?(): unknown;
    }): boolean => {
      if (request.isNavigationRequest?.() !== true) return false;
      try {
        return request.frame?.() === page.mainFrame?.();
      } catch {
        // A request that owns no frame belongs to no page's navigation.
        return false;
      }
    };
    page.on?.("request", (request) => {
      if (mainFrameNavigation(request))
        owned.downloads.navigationStarted(page, request.url(), owned.page === page);
    });
    page.on?.("response", (response) => {
      const status = response.status();
      if ((status === 204 || status === 205) && mainFrameNavigation(response.request()))
        owned.downloads.navigationEnded(page);
    });
    page.on?.("requestfailed", (request) => {
      if (request.failure()?.errorText !== "net::ERR_ABORTED" && mainFrameNavigation(request))
        owned.downloads.navigationEnded(page);
    });
    page.on?.("framenavigated", (frame) => {
      if (frame === page.mainFrame?.()) owned.downloads.navigationCommitted(page, frame.url());
    });
    page.on?.("close", () => owned.downloads.pageClosed(page));
    page.on?.("download", (download) => owned.downloads.onDownload(download, page));
    page.on?.("dialog", (dialog) => {
      const type = dialogType(dialog.type());
      const message = dialog.message();
      const { promptText, ...decision } = answerBrowserDialog(type, message, owned.dialogAnswer);
      owned.dialogAnswer = undefined;
      if (owned.dialogs.length >= 8) owned.dialogs.shift();
      owned.dialogs.push({ type, message: bounded(message, 512), ...decision });
      void (decision.answer === "accepted" ? dialog.accept(promptText) : dialog.dismiss()).catch(
        () => undefined,
      );
    });
    page.on?.("requestfailed", (request) => {
      const url = bounded(redactedBrowserUrl(request.url()), 4096);
      if (url === "") return;
      const method = bounded(request.method(), 16);
      const failure = bounded(
        request.failure()?.errorText ?? "The request did not complete.",
        MAX_BROWSER_DIAGNOSTIC_TEXT_CHARACTERS,
      );
      keepDiagnostic(owned, owned.failedRequests, {
        url,
        ...(method === "" ? {} : { method }),
        failure: failure === "" ? "The request did not complete." : failure,
      });
    });
  }

  async #waitForProcessGroupExit(pid: number | undefined): Promise<boolean> {
    if (this.#options.receiptDirectory === undefined || pid === undefined) return true;
    const timeoutMs = this.#options.shutdownTimeoutMs ?? 2_000;
    const processGroupExists =
      this.#options.processGroupExists ??
      ((groupPid: number) => {
        try {
          process.kill(process.platform === "win32" ? groupPid : -groupPid, 0);
          return true;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === "ESRCH") return false;
          if (code === "EPERM") return true;
          throw error;
        }
      });
    const deadline = Date.now() + timeoutMs;
    while (await processGroupExists(pid)) {
      if (Date.now() >= deadline) return false;
      await new Promise((resolveWait) => setTimeout(resolveWait, 10));
    }
    return true;
  }

  async #persistBrowserProcess(
    process: Parameters<ProviderProcessStartedListener>[0],
  ): Promise<OwnedProcessReceiptHandle> {
    this.#browserPid = process.pid;
    try {
      const receipt = await persistProcessReceipt(
        {
          supervisor: "browser",
          ...(this.#options.receiptDirectory === undefined
            ? {}
            : { receiptDirectory: this.#options.receiptDirectory }),
          ...(this.#options.processIdentity === undefined
            ? {}
            : { processIdentity: this.#options.processIdentity }),
        },
        "browser",
        process.pid,
      );
      this.#receipt = receipt;
      this.#receiptReady = receipt.ready;
      await receipt.ready;
      return receipt;
    } catch (error) {
      this.#browserPid = undefined;
      throw error;
    }
  }

  /**
   * Give a page the agent will act on an id it can name it by, and start
   * arming its navigation guard: a protocol session of the tab's own pauses
   * every document hop before it is sent.
   */
  #adoptTab(owned: OwnedRuntimeContext, page: PlaywrightPagePort): OwnedBrowserTab {
    // The context reports a page before newPage() resolves, so the same page
    // can arrive here twice; it is one tab.
    const known = owned.tabs.find((tab) => tab.page === page);
    if (known !== undefined) return known;
    const tab: OwnedBrowserTab = {
      tabId: `t${String(owned.nextTabOrdinal)}`,
      page,
      navigation: { documentGeneration: 0, guardReady: Promise.resolve() },
    };
    owned.tabs.push(tab);
    owned.nextTabOrdinal += 1;
    // A tab can close by itself: a link that opens its file in a new tab
    // closes the tab once the navigation becomes a download. Left in front,
    // the closed tab was what the click went on to read, so the click failed
    // and its download was reported to no one (seen on a hosted Linux runner,
    // 2026-12-14). The tab that remains last comes to the front, as after
    // `close-tab`.
    page.on?.("close", () => {
      owned.tabs = owned.tabs.filter((candidate) => candidate !== tab);
      if (owned.page === page) owned.page = owned.tabs.at(-1)?.page;
    });
    // The attach runs with the adopting call's await points, which are before
    // every goto the tab drives; the handler below also closes a tab the
    // guard could not arm, so one is never left live and unguarded.
    tab.navigation.guardReady = this.#attachNavigationGuard(owned, tab).then(
      () => undefined,
      async (error: unknown) => {
        owned.tabs = owned.tabs.filter((candidate) => candidate !== tab);
        if (owned.page === page) owned.page = undefined;
        await page.close().catch(() => undefined);
        throw error;
      },
    );
    void tab.navigation.guardReady.catch(() => undefined);
    return tab;
  }

  /**
   * The headless page-started-navigation guard: a CDP session of the tab's
   * own that pauses every document request and redirect hop before it is
   * sent, since `context.route` never sees the hops inside a redirect. It is
   * judged by the address text with the desktop host's rules: a load the
   * host itself named follows its own top-level chain, a local document
   * committed by an explicit open may continue only inside its exact origin,
   * and every other page-started hop onto this computer or its network is
   * refused before the request leaves. Every paused event is answered, and a
   * failure while judging is a refusal.
   */
  async #attachNavigationGuard(owned: OwnedRuntimeContext, tab: OwnedBrowserTab): Promise<void> {
    const page = tab.page;
    const nav = tab.navigation;
    const opening = page.context?.().newCDPSession(page);
    if (opening === undefined) throw new Error("Browser navigation guard is unavailable.");
    const session = await opening;
    if (session.on === undefined) {
      await session.detach?.().catch(() => undefined);
      throw new Error("Browser navigation guard is unavailable.");
    }
    page.on?.("close", () => {
      void session.detach?.().catch(() => undefined);
    });
    session.on("Fetch.requestPaused", (parameters) => {
      const paused = (parameters ?? {}) as PausedDocumentRequest;
      const requestId = paused.requestId;
      let admitted = true;
      try {
        admitted = admitPausedDocument(owned, nav, paused);
      } catch {
        admitted = false;
      }
      if (requestId === undefined) return;
      // A refused hop answered No Content cancels the navigation and keeps the
      // document it started from — the page a refused move leaves on desktop —
      // where a failed request would trade it for a Chromium error page. A
      // paused hop that cannot be answered still fails closed.
      void session
        .send(
          admitted ? "Fetch.continueRequest" : "Fetch.fulfillRequest",
          admitted ? { requestId } : { requestId, responseCode: 204 },
        )
        .catch(() =>
          session
            .send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" })
            .catch(() => undefined),
        );
    });
    session.on("Page.frameNavigated", (parameters) => {
      const frame = (parameters as FrameNavigatedEvent).frame;
      if (
        frame === undefined ||
        frame.parentId !== undefined ||
        frame.id !== nav.mainFrameId ||
        typeof frame.url !== "string"
      ) {
        return;
      }
      const committed = navigationOriginOf(frame.url);
      const namedHere =
        nav.namedLoad?.networkId !== undefined &&
        navigationOriginOf(nav.namedLoad.url) === committed;
      nav.openedLocalOrigin =
        committed !== undefined &&
        (committed === nav.openedLocalOrigin || (namedHere && onThisComputerOrNetwork(committed)))
          ? committed
          : undefined;
      nav.namedLoad = undefined;
      nav.continuingChain = undefined;
      nav.documentGeneration += 1;
      for (const [planId, plan] of this.#preparedScripts) {
        if (plan.page === tab.page) {
          clearTimeout(plan.timer);
          this.#preparedScripts.delete(planId);
        }
      }
    });
    await session.send("Page.enable");
    const tree = (await session.send("Page.getFrameTree")) as
      | { frameTree?: { frame?: { id?: unknown } } }
      | undefined;
    const mainFrameId = tree?.frameTree?.frame?.id;
    if (typeof mainFrameId !== "string") {
      await session.detach?.().catch(() => undefined);
      throw new Error("Browser navigation guard is unavailable.");
    }
    nav.mainFrameId = mainFrameId;
    // The browser-wide guard maps a paused frame to a Chromium browser context,
    // so this tab's context must carry the id and every tab in it must agree.
    const self = (await session.send("Target.getTargetInfo")) as
      | { targetInfo?: { browserContextId?: unknown } }
      | undefined;
    const browserContextId = self?.targetInfo?.browserContextId;
    if (
      typeof browserContextId !== "string" ||
      (owned.browserContextId !== undefined && owned.browserContextId !== browserContextId)
    ) {
      await session.detach?.().catch(() => undefined);
      throw new Error("Browser navigation guard is unavailable.");
    }
    owned.browserContextId = browserContextId;
    await session.send("Fetch.enable", {
      patterns: [{ urlPattern: "*", resourceType: "Document", requestStage: "Request" }],
    });
  }

  /**
   * The browser-wide session that judges the document hops a tab's own page
   * session never sees: an out-of-process frame's hops — including its
   * redirect hops, which neither a page session nor `context.route` reports —
   * and a popup's. Installed before any context opens; an unavailable or
   * refused session leaves the browser unlaunched rather than unguarded.
   */
  async #armBrowserNavigationGuard(browser: PlaywrightBrowserPort): Promise<void> {
    const opening = browser.newBrowserCDPSession?.();
    if (opening === undefined) throw new Error("Browser navigation guard is unavailable.");
    const session = await opening;
    if (session.on === undefined) {
      await session.detach?.().catch(() => undefined);
      throw new Error("Browser navigation guard is unavailable.");
    }
    session.on("Fetch.requestPaused", (parameters) => {
      void this.#answerBrowserPausedDocument(session, parameters);
    });
    await session.send("Fetch.enable", {
      patterns: [{ urlPattern: "*", resourceType: "Document", requestStage: "Request" }],
    });
  }

  /** Every browser-wide pause is answered; a failure while judging refuses. */
  async #answerBrowserPausedDocument(
    session: PlaywrightProtocolSessionPort,
    parameters: unknown,
  ): Promise<void> {
    const paused = (parameters ?? {}) as PausedDocumentRequest;
    const requestId = paused.requestId;
    if (requestId === undefined) return;
    // Told before the first question to the browser: an action that holds
    // downloads must not answer while this hop, perhaps a new tab's file, is
    // still being judged.
    const judged = [...this.#contexts.values()]
      .filter((owned) => owned.downloads.holding)
      .map((owned) => owned.downloads.hopBeingJudged());
    let admitted = true;
    try {
      admitted = await this.#admitBrowserDocumentHop(session, paused);
    } catch {
      admitted = false;
    }
    try {
      if (admitted) await this.#awaitNewTabNavigation(session, paused).catch(() => undefined);
    } finally {
      for (const over of judged) over();
    }
    await session
      .send(
        admitted ? "Fetch.continueRequest" : "Fetch.fulfillRequest",
        admitted ? { requestId } : { requestId, responseCode: 204 },
      )
      .catch(() =>
        session
          .send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" })
          .catch(() => undefined),
      );
  }

  /**
   * Judges a document hop the browser-wide session paused. A guarded tab's own
   * main frame defers to the tab's guard; an in-process subframe is already
   * judged there. Everything else — an out-of-process frame, a popup, a page
   * in a context this runtime does not own — is judged by the plain address
   * rule, with no named-load exception and no same-origin continuation: it
   * never inherited them. `blockedNavigationUrl` stays unset: these hops are
   * not the front tab's main frame.
   */
  async #admitBrowserDocumentHop(
    session: PlaywrightProtocolSessionPort,
    paused: PausedDocumentRequest,
  ): Promise<boolean> {
    const target = paused.request?.url;
    if (typeof target !== "string" || !/^https?:/i.test(target)) return true;
    const frameId = paused.frameId;
    if (frameId !== undefined && this.#guardedMainFrame(frameId)) return true;
    let browserContextId: string | undefined;
    try {
      const info = (await session.send("Target.getTargetInfo", { targetId: frameId })) as
        | { targetInfo?: { browserContextId?: unknown } }
        | undefined;
      const resolved = info?.targetInfo?.browserContextId;
      browserContextId = typeof resolved === "string" ? resolved : undefined;
    } catch {
      // A frame id that is not a target of its own is an in-process subframe,
      // which the tab's page session already judges. Let it through.
      return true;
    }
    const owned =
      browserContextId === undefined
        ? undefined
        : [...this.#contexts.values()].find(
            (candidate) =>
              candidate.browserContextId === browserContextId && candidate.tabs.length > 0,
          );
    if (owned === undefined) return !onThisComputerOrNetwork(target);
    return !refusesPageNavigation(target, owned.allowedOrigins);
  }

  /**
   * A new tab's document hop during an agent action that holds downloads. A
   * link that opens its file in a new tab is reported to Playwright only
   * after its navigation is over, and its download on the opener, so the
   * hop is recorded here, before it is let through, and the action waits
   * for that download. Asked only while some action holds downloads.
   */
  async #awaitNewTabNavigation(
    session: PlaywrightProtocolSessionPort,
    paused: PausedDocumentRequest,
  ): Promise<void> {
    const target = paused.request?.url;
    const frameId = paused.frameId;
    if (typeof target !== "string" || frameId === undefined) return;
    const holding = [...this.#contexts.values()].filter((owned) => owned.downloads.holding);
    if (holding.length === 0 || this.#guardedMainFrame(frameId)) return;
    const info = (await session.send("Target.getTargetInfo", { targetId: frameId })) as
      | {
          targetInfo?: { type?: unknown; browserContextId?: unknown; openerId?: unknown };
        }
      | undefined;
    const targetInfo = info?.targetInfo;
    if (targetInfo?.type !== "page") return;
    const owned = holding.find(
      (candidate) => candidate.browserContextId === targetInfo.browserContextId,
    );
    if (owned === undefined) return;
    const opener = owned.tabs.find(
      (tab) =>
        typeof targetInfo.openerId === "string" &&
        tab.navigation.mainFrameId === targetInfo.openerId,
    )?.page;
    owned.downloads.newTabNavigationStarted(frameId, target, opener);
  }

  /** Whether `frameId` is the main frame of a tab whose own guard is armed. */
  #guardedMainFrame(frameId: string): boolean {
    for (const owned of this.#contexts.values())
      for (const tab of owned.tabs) if (tab.navigation.mainFrameId === frameId) return true;
    return false;
  }

  /** The tabs as they now stand, after a tab action, with the one in front. */
  async #tabsObservation(owned: OwnedRuntimeContext): Promise<BrowserRuntimeObservation> {
    const tabs = await Promise.all(
      owned.tabs.map(async (tab) => {
        // A tab can follow a redirect off the allowed origins after its own
        // action ended; it is sent to a blank page before anything of it is
        // read, as the tab in front is after every action.
        await leaveUnapprovedLanding(tab.page, owned.allowedOrigins).catch(() => undefined);
        const title = await tab.page.title().catch(() => "");
        const url = tab.page.url();
        return {
          tabId: tab.tabId,
          ...(url === "about:blank" ? {} : { url: bounded(url, 4096) }),
          ...(title.trim() === "" ? {} : { title: bounded(title, 1024) }),
          active: tab.page === owned.page,
        };
      }),
    );
    const front = owned.page;
    if (front === undefined) return { tabs };
    const title = await front.title();
    return {
      ...(front.url() === "about:blank" ? {} : { url: bounded(front.url(), 4096) }),
      ...(title.trim() === "" ? {} : { title: bounded(title, 1024) }),
      tabs,
    };
  }

  /**
   * The page as an outline with refs. No picture and no page text: the outline
   * is the whole answer, and a credential field in it is named, never valued.
   */
  async #snapshot(
    page: PlaywrightPagePort,
    protectCredentials: boolean,
    allowedOrigins: ReadonlyArray<string>,
  ): Promise<BrowserRuntimeObservation> {
    // A credential field in any frame withholds every value in every frame.
    const withholdValues = protectCredentials && (await sensitiveDocument(page));
    const snapshot = await readFramedBrowserSnapshot<PlaywrightDocumentPort>(
      page,
      {
        read: async (document, limits) => {
          const read = await document.evaluate(readBrowserPage, {
            mode: "snapshot",
            ...limits,
            protectCredentials,
            withholdValues,
          });
          if (read.mode !== "snapshot") throw new Error("Browser snapshot is unavailable.");
          return read.snapshot;
        },
        child: async (document, selector) => {
          const owner = await document.$?.(playwrightSelector(selector));
          const frame = await owner?.contentFrame();
          if (frame === null || frame === undefined) return { status: "excluded" };
          if (!browserFrameAdmitted(frame.url(), { allowedOrigins, signedIn: false })) {
            return { status: "excluded", ...frameOrigin(frame.url()) };
          }
          return { status: "included", frame };
        },
      },
      { maxRefs: MAX_BROWSER_SNAPSHOT_REFS, maxNodes: MAX_BROWSER_SNAPSHOT_NODES },
    );
    const title = await page.title();
    const viewport = page.viewportSize();
    return {
      ...(page.url() === "about:blank" ? {} : { url: bounded(page.url(), 4096) }),
      ...(title.trim() === "" ? {} : { title: bounded(title, 1024) }),
      snapshot: formatBrowserPageSnapshot(snapshot),
      snapshotRefs: snapshot.refs,
      ...(viewport === null ? {} : { viewport }),
    };
  }

  /**
   * Audit the page as it stands, with the fixed reader: nothing is navigated,
   * reloaded, or changed. The address and title come back too, so the refs of
   * a snapshot of this same page stay good and name the findings.
   */
  async #audit(
    page: PlaywrightPagePort,
    request: BrowserRuntimeAction,
  ): Promise<BrowserRuntimeObservation> {
    const title = await page.title();
    const located = {
      ...(page.url() === "about:blank" ? {} : { url: bounded(page.url(), 4096) }),
      ...(title.trim() === "" ? {} : { title: bounded(title, 1024) }),
    };
    if (request.auditKind === "accessibility") {
      const read = await page.evaluate(readBrowserPage, {
        mode: "accessibility",
        maxElements: MAX_BROWSER_AUDIT_ELEMENTS,
        maxPerRule: MAX_BROWSER_AUDIT_FINDINGS_PER_RULE,
      });
      if (read.mode !== "accessibility") throw new Error("Browser audit is unavailable.");
      return { ...located, audit: { kind: "accessibility", reading: read.reading } };
    }
    const read = await page.evaluate(readBrowserPage, {
      mode: "performance",
      maxEntries: MAX_BROWSER_AUDIT_TIMELINE_ENTRIES,
    });
    if (read.mode !== "performance") throw new Error("Browser audit is unavailable.");
    return {
      ...located,
      audit: {
        kind: "performance",
        reading: read.reading,
        counters: await this.#pageCounters(page),
      },
    };
  }

  /**
   * The browser's own counters for the page: its live DOM nodes, script heap,
   * and event listeners. The protocol's duration counters start when its
   * Performance domain is enabled, so only these present-tense counts are read,
   * and the domain is turned off again so the page is left as it was.
   */
  async #pageCounters(page: PlaywrightPagePort): Promise<BrowserPageCounters> {
    try {
      const state = this.#emulation.get(page) ?? { deviceOverride: false, touch: false };
      this.#emulation.set(page, state);
      const session = state.session ?? (await page.context?.().newCDPSession(page));
      if (session === undefined) {
        return { status: "unavailable", reason: "This Browser cannot read its own counters." };
      }
      state.session = session;
      await session.send("Performance.enable");
      try {
        return browserPageCounters(await session.send("Performance.getMetrics"));
      } finally {
        await session.send("Performance.disable").catch(() => undefined);
      }
    } catch {
      return { status: "unavailable", reason: "The browser's counters could not be read." };
    }
  }

  /**
   * The page after an action: its address, title, and a hash of its text, so
   * the server can say what changed. The text itself, a picture, and an
   * outline cost the model tokens and the host a capture, so each comes back
   * only when asked for.
   */
  async #observe(
    page: PlaywrightPagePort,
    protectCredentials: boolean,
    allowedOrigins: ReadonlyArray<string>,
    parts: { readonly text: boolean; readonly screenshot: boolean; readonly snapshot: boolean },
    selector?: string,
  ): Promise<BrowserRuntimeObservation> {
    const outline = parts.snapshot
      ? await this.#snapshot(page, protectCredentials, allowedOrigins)
      : {};
    if (protectCredentials && (await sensitiveDocument(page))) {
      const title = await page.title();
      const viewport = page.viewportSize();
      return {
        ...outline,
        ...(page.url() === "about:blank" ? {} : { url: bounded(page.url(), 4096) }),
        ...(title.trim() === "" ? {} : { title: bounded(title, 1024) }),
        ...(viewport === null ? {} : { viewport }),
      };
    }
    const [title, text, selected, screenshotDataUrl] = await Promise.all([
      page.title(),
      page.textContent("body"),
      parts.text && selector !== undefined
        ? targetDocument(page, selector, allowedOrigins).then((target) =>
            target.document.textContent(target.selector),
          )
        : Promise.resolve(null),
      parts.screenshot ? boundedScreenshotDataUrl(page) : Promise.resolve(undefined),
    ]);
    const boundedText = bounded(text ?? "", 65_536);
    const viewport = page.viewportSize();
    return {
      ...outline,
      ...(page.url() === "about:blank" ? {} : { url: bounded(page.url(), 4096) }),
      ...(title.trim() === "" ? {} : { title: bounded(title, 1024) }),
      contentHash: createHash("sha256").update(boundedText).digest("hex"),
      ...(parts.text
        ? { extractedText: selector === undefined ? boundedText : bounded(selected ?? "", 65_536) }
        : {}),
      ...(screenshotDataUrl === undefined ? {} : { screenshotDataUrl }),
      ...(viewport === null ? {} : { viewport }),
    };
  }
}

/** A `resize` naming none of its fields restores the page's own size, touch, and color scheme. */
function emulationRestore(request: BrowserRuntimeAction): boolean {
  return (
    request.viewport === undefined &&
    request.touch === undefined &&
    request.colorScheme === undefined
  );
}

/**
 * What the page itself reports about its device, read by a fixed script, so
 * the answer states what the page sees rather than what was asked for.
 */
async function measureEmulation(
  page: PlaywrightPagePort,
): Promise<BrowserEmulationReport | undefined> {
  try {
    const seen = await page.evaluate(() => ({
      width: Math.round(window.innerWidth),
      height: Math.round(window.innerHeight),
      deviceScaleFactor: window.devicePixelRatio,
      touch: navigator.maxTouchPoints > 0 && window.matchMedia("(pointer: coarse)").matches,
      dark: window.matchMedia("(prefers-color-scheme: dark)").matches,
    }));
    return {
      width: seen.width,
      height: seen.height,
      deviceScaleFactor: seen.deviceScaleFactor,
      touch: seen.touch,
      colorScheme: seen.dark ? "dark" : "light",
    };
  } catch {
    return undefined;
  }
}

class BrowserSecretOriginError extends Error {}

function isSameOriginSecretFrame(url: string, expectedOrigin: string): boolean {
  return url === "about:blank" || url === "about:srcdoc" || exactHttpOrigin(url) === expectedOrigin;
}

function exactHttpOrigin(value: string): string | undefined {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

function secretTargetOriginRefusal(
  pageUrl: string,
  allowedOrigins: ReadonlyArray<string>,
  expectedOrigin: string | undefined,
): Extract<BrowserSecretTargetCheckResult, { readonly status: "refused" }> | undefined {
  if (pageUrl === "" || !originAllowed(pageUrl, allowedOrigins)) {
    return {
      status: "refused",
      reason: "unapproved-page",
      message: "The current page is outside this Browser's approved origins.",
    };
  }
  if (expectedOrigin !== undefined && exactHttpOrigin(pageUrl) !== expectedOrigin) {
    return {
      status: "refused",
      reason: "unapproved-page",
      message: "The page moved to another site before typing the secret.",
    };
  }
  return undefined;
}

async function editableSecretTarget(
  document: PlaywrightDocumentPort,
  selector: string,
  requireCredentialField = true,
  expectedOrigin?: string,
): Promise<"editable" | "not-editable" | "not-found" | "wrong-origin"> {
  try {
    const locator = document.locator(selector);
    const evaluated = await (
      locator as {
        readonly evaluate: <T>(fn: (el: Element) => T) => Promise<T>;
      }
    ).evaluate(
      (
        element: Element,
      ): {
        readonly kind: "credential" | "input" | "not-editable";
        readonly origin?: string | undefined;
      } => {
        // `defaultView.origin` (`self.origin`) returns the inherited origin for
        // same-origin `about:blank`/`about:srcdoc` frames and `"null"` for
        // opaque/sandboxed frames, whereas `location.origin` is `"null"` for all `about:` URLs.
        const view = element.ownerDocument?.defaultView;
        const origin = view?.origin || view?.location?.origin;
        const tag = element.tagName.toLowerCase();
        if (
          tag !== "input" ||
          element.hasAttribute("disabled") ||
          element.hasAttribute("readonly")
        ) {
          return { kind: "not-editable", origin };
        }
        const nonTextTypes = new Set([
          "hidden",
          "submit",
          "button",
          "reset",
          "image",
          "checkbox",
          "radio",
          "range",
          "file",
          "color",
        ]);
        const type = (element.getAttribute("type") ?? "").toLowerCase();
        const normalizedType = type === "" ? "text" : type;
        if (nonTextTypes.has(normalizedType)) return { kind: "not-editable", origin };
        if (normalizedType === "password") return { kind: "credential", origin };
        const credentialAutocomplete = new Set([
          "current-password",
          "new-password",
          "one-time-code",
          "cc-number",
          "cc-csc",
        ]);
        const tokens = (element.getAttribute("autocomplete") ?? "")
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean);
        if (
          (normalizedType === "text" || normalizedType === "tel" || normalizedType === "number") &&
          tokens.some((token) => credentialAutocomplete.has(token))
        ) {
          return { kind: "credential", origin };
        }
        return { kind: "input", origin };
      },
    );
    if (
      expectedOrigin !== undefined &&
      evaluated.origin !== undefined &&
      evaluated.origin !== expectedOrigin
    ) {
      return "wrong-origin";
    }
    if (evaluated.kind === "credential") return "editable";
    if (evaluated.kind === "input" && !requireCredentialField) return "editable";
    return "not-editable";
  } catch {
    return "not-found";
  }
}

async function sensitiveTarget(
  page: PlaywrightDocumentPort & Partial<Pick<PlaywrightPagePort, "frames">>,
  selector: string,
): Promise<boolean> {
  const frames = selector === ":focus" && page.frames !== undefined ? page.frames() : [page];
  for (const frame of frames) {
    try {
      const locator = frame.locator(selector);
      const hit = await (
        locator as { readonly evaluate: <T>(fn: (el: Element) => T) => Promise<T> }
      ).evaluate(isSensitiveElement);
      if (hit) return true;
    } catch {
      if (selector !== ":focus") return true;
    }
  }
  return false;
}

function isSensitiveElement(element: Element): boolean {
  const tag = element.tagName.toLowerCase();
  const nonTextTypes = new Set([
    "hidden",
    "submit",
    "button",
    "reset",
    "image",
    "checkbox",
    "radio",
    "range",
    "file",
    "color",
  ]);
  const type = (element.getAttribute("type") ?? "").toLowerCase();
  const contentEditable = (element.getAttribute("contenteditable") ?? "false").toLowerCase();
  const editable =
    tag === "input"
      ? !nonTextTypes.has(type === "" ? "text" : type)
      : tag === "textarea" || contentEditable !== "false";
  if (!editable) return false;
  if (tag === "input" && type === "password") return true;
  const autocomplete = (element.getAttribute("autocomplete") ?? "").toLowerCase();
  const name = (element.getAttribute("name") ?? "").toLowerCase();
  const id = (element.getAttribute("id") ?? "").toLowerCase();
  const ariaLabel = (element.getAttribute("aria-label") ?? "").toLowerCase();
  const hint = `${type} ${autocomplete} ${name} ${id} ${ariaLabel}`;
  return /(?:password|passcode|one-time-code|(?<![a-z])otp(?![a-z])|webauthn|cc-|credit|(?<![a-z])cards?(?![a-z])|(?<![a-z])ssn(?![a-z])|(?<![a-z])secret(?![a-z])|(?<![a-z])token(?![a-z])|api.?key)/.test(
    hint,
  );
}

interface RecordedTabFacts {
  readonly url?: string;
  readonly title?: string;
}

/**
 * The recorded tab's address and title, read as an observation reads them.
 * The title takes a round trip, so it counts only if the tab still shows the
 * same address after it: one read while the tab moved on would pair this
 * page's address with the next page's title, a page the recording never
 * showed and may have been refused to show.
 */
async function recordedTabFacts(
  page: PlaywrightPagePort,
  url = page.url(),
): Promise<RecordedTabFacts> {
  // A closed tab still reports the address it last showed, but not its title.
  const read = await page.title().catch(() => "");
  const title = page.url() === url ? read : "";
  return {
    ...(url === "" || url === "about:blank" ? {} : { url: bounded(url, 4096) }),
    ...(title.trim() === "" ? {} : { title: bounded(title, 1024) }),
  };
}

async function moveCaretToEnd(
  document: PlaywrightDocumentPort,
  selector: string,
  page: PlaywrightPagePort,
): Promise<void> {
  const moved = await document
    .locator(selector)
    .evaluate((element) => {
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        element.focus();
        const end = element.value.length;
        try {
          element.setSelectionRange(end, end);
          return element.selectionStart === end && element.selectionEnd === end;
        } catch {
          // Input types like email or number reject setSelectionRange.
          return false;
        }
      }
      if (element instanceof HTMLElement && element.isContentEditable) {
        element.focus();
        const selection = element.ownerDocument.getSelection();
        if (selection === null) return false;
        const range = element.ownerDocument.createRange();
        range.selectNodeContents(element);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
        return true;
      }
      return false;
    })
    .catch(() => false);
  if (!moved) {
    if (process.platform === "darwin") {
      await page.keyboard.press("Meta+ArrowDown");
      await page.keyboard.press("Meta+ArrowRight");
    } else {
      await page.keyboard.press("Control+End");
      await page.keyboard.press("End");
    }
  }
}

async function prepareHeadlessScriptDocument(
  page: PlaywrightPagePort,
  signal: AbortSignal,
  requiresClearPage: boolean,
): Promise<
  | { readonly status: "ready"; readonly frameId: string; readonly loaderId: string }
  | { readonly status: "refused"; readonly reason: "stale" | "credential-or-frame-protected" }
> {
  if (signal.aborted) return { status: "refused", reason: "stale" };
  if (requiresClearPage && page.frames().length > 1) {
    return { status: "refused", reason: "credential-or-frame-protected" };
  }
  const opening = page.context?.().newCDPSession(page);
  if (opening === undefined) {
    return {
      status: "refused",
      reason: requiresClearPage ? "credential-or-frame-protected" : "stale",
    };
  }
  let session: PlaywrightProtocolSessionPort | undefined;
  let finished = false;
  const release = (value: PlaywrightProtocolSessionPort) => {
    void value.detach?.().catch(() => undefined);
  };
  const opened = opening.then((value) => {
    if (finished || signal.aborted) release(value);
    else session = value;
    return value;
  });
  try {
    const active = await opened;
    if (signal.aborted) return { status: "refused", reason: "stale" };
    if (requiresClearPage) {
      const document = await active.send("DOM.getDocument", { depth: -1, pierce: true });
      if (signal.aborted) return { status: "refused", reason: "stale" };
      if (!cdpDocumentIsClearForScript(document) || (await sensitiveDocument(page))) {
        return { status: "refused", reason: "credential-or-frame-protected" };
      }
    }
    const tree = await active.send("Page.getFrameTree");
    if (signal.aborted) return { status: "refused", reason: "stale" };
    const identity = extractTopFrameIdentity(tree);
    if (identity === undefined) return { status: "refused", reason: "stale" };
    return { status: "ready", frameId: identity.frameId, loaderId: identity.loaderId };
  } catch {
    return {
      status: "refused",
      reason: requiresClearPage ? "credential-or-frame-protected" : "stale",
    };
  } finally {
    finished = true;
    const active = session;
    session = undefined;
    if (active !== undefined) release(active);
  }
}

function isProtocolRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractTopFrameIdentity(
  tree: unknown,
): { readonly frameId: string; readonly loaderId: string } | undefined {
  if (!isProtocolRecord(tree) || !isProtocolRecord(tree.frameTree)) return undefined;
  const frame = tree.frameTree.frame;
  if (
    !isProtocolRecord(frame) ||
    typeof frame.id !== "string" ||
    frame.id === "" ||
    typeof frame.loaderId !== "string" ||
    frame.loaderId === ""
  ) {
    return undefined;
  }
  return { frameId: frame.id, loaderId: frame.loaderId };
}

function extractExecutionContextId(world: unknown): number | undefined {
  if (!isProtocolRecord(world) || typeof world.executionContextId !== "number") {
    return undefined;
  }
  return world.executionContextId;
}

function isExecutionTerminatedError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : isProtocolRecord(error) && typeof error.message === "string"
        ? error.message
        : typeof error === "string"
          ? error
          : "";
  return /Execution was terminated/i.test(message);
}

function isAwaitPendingEvaluateAnswer(answer: unknown): boolean {
  return (
    isProtocolRecord(answer) &&
    answer.exceptionDetails === undefined &&
    isProtocolRecord(answer.result) &&
    answer.result.value === '{"status":"await-pending"}'
  );
}

function decodeHeadlessScriptEvaluateAnswer(answer: unknown): BrowserPageScriptReceipt {
  if (!isProtocolRecord(answer)) return { status: "execution-uncertain", effect: "possible" };
  if (answer.exceptionDetails !== undefined) return { status: "script-failed", effect: "possible" };
  if (
    !isProtocolRecord(answer.result) ||
    typeof answer.result.value !== "string" ||
    Buffer.byteLength(answer.result.value, "utf8") > MAX_BROWSER_PAGE_SCRIPT_RESULT_BYTES
  ) {
    return { status: "truncated", effect: "possible" };
  }
  try {
    const parsed: unknown = JSON.parse(answer.result.value);
    if (!isProtocolRecord(parsed)) return { status: "unsupported-result", effect: "possible" };
    const status = parsed.status;
    if (status === "timed-out") return { status: "timed-out", effect: "possible" };
    if (status === "script-failed") return { status: "script-failed", effect: "possible" };
    if (status !== "completed" && status !== "truncated" && status !== "unsupported-result") {
      return { status: "unsupported-result", effect: "possible" };
    }
    const valueJson = parsed.value === undefined ? undefined : JSON.stringify(parsed.value);
    return {
      status,
      effect: "possible",
      ...(valueJson === undefined ? {} : { valueJson }),
    };
  } catch {
    return { status: "unsupported-result", effect: "possible" };
  }
}

const AWAIT_PENDING_HEADLESS_SCRIPT_EXPRESSION =
  "(() => { const p = globalThis.__octantPendingScript; delete globalThis.__octantPendingScript; return p; })()";

function serializeJsStringLiteral(value: string): string {
  return JSON.stringify(value)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Self-contained bounded evaluation expression evaluated inside Chromium's
 * isolated world (or main world only when explicitly requested at Full access).
 * Captures JavaScript intrinsics before evaluating user source, bounds the
 * serialized result, and enforces an in-realm deadline for awaited promises.
 */
function buildHeadlessPageScriptExpression(
  source: string,
  awaitPromise: boolean,
  timeoutMs: number,
): string {
  return `((source, awaitPromise, timeoutMs, maxBytes) => {
  const stringify = JSON.stringify, keys = Object.keys;
  const descriptor = Object.getOwnPropertyDescriptor, prototype = Object.getPrototypeOf;
  const create = Object.create, define = Object.defineProperty;
  const finite = Number.isFinite, min = Math.min, Weak = WeakSet;
  const objectPrototype = Object.prototype, arrayPrototype = Array.prototype;
  const isArray = Array.isArray, evaluate = (0, eval);
  const PromiseCtor = Promise, resolvePromise = Promise.resolve.bind(Promise);
  const setTimer = setTimeout.bind(globalThis), clearTimer = clearTimeout.bind(globalThis);
  const slice = Function.call.bind(String.prototype.slice);
  const has = Function.call.bind(Object.prototype.hasOwnProperty);
  const seenHas = Function.call.bind(WeakSet.prototype.has);
  const seenAdd = Function.call.bind(WeakSet.prototype.add);
  const encode = Function.call.bind(TextEncoder.prototype.encode, new TextEncoder());
  const serialize = (value) => {
    const seen = new Weak();
    let remaining = 56000, nodes = 0, truncated = false, unsupported = false;
    function visit(current, depth) {
      if (++nodes > 1024 || depth > 8) { truncated = true; return '[limit]'; }
      if (current === undefined) return undefined;
      if (current === null || typeof current === 'boolean') return current;
      if (typeof current === 'number') return finite(current) ? current : '[nonfinite]';
      if (typeof current === 'string') {
        const text = slice(current, 0, min(remaining, 32768));
        remaining -= text.length;
        if (text.length !== current.length) truncated = true;
        return text;
      }
      if (typeof current !== 'object') { unsupported = true; return '[unsupported]'; }
      const proto = prototype(current);
      if (proto !== objectPrototype && proto !== arrayPrototype && proto !== null) {
        unsupported = true; return '[unsupported-object]';
      }
      if (seenHas(seen, current)) return '[cycle]';
      seenAdd(seen, current);
      if (isArray(current)) {
        const out = [];
        for (let i = 0; i < current.length && i < 256 && remaining > 0; i++) {
          const field = descriptor(current, String(i));
          if (field === undefined) { out.push(null); continue; }
          if (has(field, 'value')) {
            const item = visit(field.value, depth + 1);
            out.push(item === undefined ? null : item);
          } else { unsupported = true; out.push('[accessor]'); }
        }
        if (current.length > 256 || remaining <= 0) truncated = true;
        return out;
      }
      const names = keys(current), output = create(null);
      for (let i = 0; i < names.length && i < 128 && remaining > 0; i++) {
        const key = names[i], shortKey = slice(key, 0, min(remaining, 256));
        remaining -= shortKey.length;
        if (shortKey.length !== key.length) truncated = true;
        if (has(output, shortKey)) { truncated = true; continue; }
        const field = descriptor(current, key);
        if (field === undefined) continue;
        if (has(field, 'value')) {
          const item = visit(field.value, depth + 1);
          if (item !== undefined) output[shortKey] = item;
        } else { unsupported = true; output[shortKey] = '[accessor]'; }
      }
      if (names.length > 128 || remaining <= 0) truncated = true;
      return output;
    }
    try {
      const envelope = create(null);
      const serialized = visit(value, 0);
      if (serialized !== undefined) envelope.value = serialized;
      envelope.status = unsupported ? 'unsupported-result' : truncated ? 'truncated' : 'completed';
      const result = stringify(envelope);
      return encode(result).length <= maxBytes ? result : '{"status":"truncated"}';
    } catch { return '{"status":"unsupported-result"}'; }
  };
  let value;
  try { value = evaluate(source); }
  catch { return '{"status":"script-failed"}'; }
  if (awaitPromise === true && value !== null && (typeof value === 'object' || typeof value === 'function')) {
    let thenFn;
    try {
      const proto = prototype(value);
      const field = descriptor(value, 'then') ?? (proto !== null ? descriptor(proto, 'then') : undefined);
      if (field !== undefined && has(field, 'value') && typeof field.value === 'function') {
        thenFn = field.value;
      }
    } catch { return '{"status":"script-failed"}'; }
    if (thenFn !== undefined) {
      const pending = new PromiseCtor((resolve) => {
        let settled = false;
        const timer = setTimer(() => {
          if (settled) return;
          settled = true;
          resolve('{"status":"timed-out"}');
        }, timeoutMs);
        resolvePromise(value).then(
          (resolved) => {
            if (settled) return;
            settled = true;
            clearTimer(timer);
            resolve(serialize(resolved));
          },
          () => {
            if (settled) return;
            settled = true;
            clearTimer(timer);
            resolve('{"status":"script-failed"}');
          },
        );
      });
      define(globalThis, '__octantPendingScript', { value: pending, configurable: true, enumerable: false });
      return '{"status":"await-pending"}';
    }
  }
  return serialize(value);
})(${serializeJsStringLiteral(source)}, ${awaitPromise ? "true" : "false"}, ${String(timeoutMs)}, ${String(MAX_BROWSER_PAGE_SCRIPT_RESULT_BYTES)})`;
}

/**
 * Inspect native DOM structure via CDP for scoped headless scripts. Missing
 * protocol coverage, closed shadow roots, embedded plugins/frames, or
 * credential fields refuse closed rather than guessing.
 */
function cdpDocumentIsClearForScript(value: unknown): boolean {
  if (!isProtocolRecord(value) || !isProtocolRecord(value.root)) return false;
  const pending: unknown[] = [value.root];
  let count = 0;
  while (pending.length > 0) {
    const node = pending.pop();
    if (++count > 20_000 || !isProtocolRecord(node) || typeof node.nodeName !== "string") {
      return false;
    }
    const upperTag = node.nodeName.toUpperCase();
    if (
      upperTag === "IFRAME" ||
      upperTag === "FRAME" ||
      upperTag === "EMBED" ||
      upperTag === "OBJECT" ||
      node.shadowRootType === "closed"
    ) {
      return false;
    }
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
            ) {
              return attrValue;
            }
          }
          return null;
        })()
      : null;
    const editable = rawContentEditable !== null && rawContentEditable.toLowerCase() !== "false";
    if (upperTag === "INPUT" || upperTag === "TEXTAREA" || editable) {
      if (
        !Array.isArray(attributes) ||
        attributes.some((entry) => typeof entry !== "string") ||
        attributes.length % 2 !== 0
      ) {
        return false;
      }
      const attr = (wanted: string): string | null => {
        for (let index = 0; index + 1 < attributes.length; index += 2) {
          const attrName: unknown = attributes[index];
          const attrValue: unknown = attributes[index + 1];
          if (
            typeof attrName === "string" &&
            attrName.toLowerCase() === wanted &&
            typeof attrValue === "string"
          ) {
            return attrValue;
          }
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
      ) {
        return false;
      }
    }
    for (const field of ["children", "shadowRoots"] as const) {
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

function frameTreeRootId(tree: unknown): string | undefined {
  if (typeof tree !== "object" || tree === null || !("frameTree" in tree)) return undefined;
  const root = tree.frameTree;
  if (typeof root !== "object" || root === null || !("frame" in root)) return undefined;
  const frame = root.frame;
  return typeof frame === "object" &&
    frame !== null &&
    "id" in frame &&
    typeof frame.id === "string"
    ? frame.id
    : undefined;
}

async function sensitiveDocument(page: PlaywrightPagePort): Promise<boolean> {
  for (const frame of page.frames()) {
    try {
      const sensitive = await frame.evaluate(() => {
        const nonTextTypes = new Set([
          "hidden",
          "submit",
          "button",
          "reset",
          "image",
          "checkbox",
          "radio",
          "range",
          "file",
          "color",
        ]);
        const pattern =
          /(?:password|passcode|one-time-code|(?<![a-z])otp(?![a-z])|webauthn|cc-|credit|(?<![a-z])cards?(?![a-z])|(?<![a-z])ssn(?![a-z])|(?<![a-z])secret(?![a-z])|(?<![a-z])token(?![a-z])|api.?key)/;
        const roots: Array<Document | ShadowRoot> = [document];
        for (let index = 0; index < roots.length; index += 1) {
          const root = roots[index];
          if (root === undefined) continue;
          for (const element of root.querySelectorAll("*")) {
            if (element.shadowRoot !== null) roots.push(element.shadowRoot);
          }
        }
        return roots.some((root) =>
          Array.from(root.querySelectorAll("input, textarea, [contenteditable]")).some(
            (element) => {
              const tag = element.tagName.toLowerCase();
              const inputType = (element.getAttribute("type") ?? "text").toLowerCase();
              const editable =
                tag === "input"
                  ? !nonTextTypes.has(inputType)
                  : tag === "textarea" ||
                    (element.getAttribute("contenteditable") ?? "false").toLowerCase() !== "false";
              if (!editable) return false;
              if (tag === "input" && inputType === "password") return true;
              const hint = [
                element.getAttribute("type"),
                element.getAttribute("autocomplete"),
                element.getAttribute("name"),
                element.id,
                element.getAttribute("aria-label"),
              ]
                .join(" ")
                .toLowerCase();
              return pattern.test(hint);
            },
          ),
        );
      });
      if (sensitive) return true;
    } catch {
      return true;
    }
  }
  return false;
}

/**
 * The chord as Playwright reads it. A letter is the key a keyboard sends: lower
 * case, or upper case only with Shift held, so `Control+B` reaches the page as
 * `b` with Control, as it does from a person's keyboard and the desktop Browser.
 */
function playwrightKey(value: string): string {
  const chord = parseBrowserKeyChord(value);
  if (chord === undefined) return value;
  const key =
    chord.key === "Space"
      ? "Space"
      : /^[A-Za-z]$/.test(chord.key)
        ? chord.modifiers.includes("Shift")
          ? chord.key.toUpperCase()
          : chord.key.toLowerCase()
        : chord.key;
  return [...chord.modifiers, key].join("+");
}

const DEFAULT_VIEWPORT = { width: 1280, height: 720 } as const;

/**
 * What a page's device emulation needs to remember between calls: the protocol
 * session that holds it (a session's overrides end with the session, so it is
 * kept for the page's life), whether a device override is set and so must be
 * cleared before the next size, and whether touch is on, which decides how a
 * click reaches the page.
 */
interface PageEmulation {
  session?: PlaywrightProtocolSessionPort;
  deviceOverride: boolean;
  touch: boolean;
  /**
   * The color scheme the page had before the first override, read from the
   * page. Playwright's own reset goes to the machine's scheme, not to the one
   * this Browser's pages started with, so a restore returns to this instead.
   */
  baselineScheme?: "light" | "dark";
}

/** Number one diagnostic entry and keep it, dropping the oldest of its kind past the bound. */
function keepDiagnostic<T extends { seq: number }>(
  owned: { diagnosticSeq: number },
  list: T[],
  entry: Omit<T, "seq">,
): void {
  owned.diagnosticSeq += 1;
  if (list.length >= MAX_BROWSER_DIAGNOSTIC_ENTRIES) list.shift();
  list.push({ ...entry, seq: owned.diagnosticSeq } as T);
}

/**
 * What the page reported after the reader's cursor. Nothing is cleared: two
 * readers (the agent, a person's pane) each keep their own place, and the
 * answer's cursor is where the next read starts.
 */
function readDiagnostics(
  owned: Pick<
    OwnedRuntimeContext,
    "consoleErrors" | "consoleWarnings" | "failedRequests" | "httpErrors" | "diagnosticSeq"
  >,
  request: BrowserRuntimeAction,
): BrowserRuntimeObservation {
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

/** The actions after which the page is given a moment to settle before it is read. */
const SETTLING_ACTIONS: ReadonlySet<BrowserRuntimeAction["kind"]> = new Set([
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

/**
 * The document a target sits in and the selector Playwright resolves inside
 * it. A ref that stepped into frames is followed hop by hop, and a frame is
 * entered only when its origin is one the context's allowlist admits, so a
 * frame outside the approval stays as unreadable as a page outside it.
 */
async function targetDocument(
  page: PlaywrightPagePort,
  target: string,
  allowedOrigins: ReadonlyArray<string>,
  expectedOrigin?: string,
): Promise<{
  readonly document: PlaywrightDocumentPort;
  /** For Playwright: shadow hops become its own chained selectors, which pierce shadow roots. */
  readonly selector: string;
  /** For the page reader, which takes shadow hops itself. */
  readonly element: string;
  readonly frameUrl?: (() => string) | undefined;
}> {
  const { frames, element } = splitBrowserFrameTarget(target);
  let document: PlaywrightDocumentPort = page;
  let frameUrl: (() => string) | undefined;
  for (const frameSelector of frames) {
    const owner = await document.$?.(playwrightSelector(frameSelector));
    const frame = await owner?.contentFrame();
    if (frame === null || frame === undefined) throw new Error("Browser target was not found.");
    if (!browserFrameAdmitted(frame.url(), { allowedOrigins, signedIn: false })) {
      throw new Error("That frame's site is outside the sites approved for this page.");
    }
    if (expectedOrigin !== undefined && !isSameOriginSecretFrame(frame.url(), expectedOrigin)) {
      throw new BrowserSecretOriginError(
        "The target frame does not match the secret's approved site.",
      );
    }
    document = frame;
    frameUrl = () => frame.url();
  }
  return { document, selector: playwrightSelector(element), element, frameUrl };
}

/**
 * A shadow hop becomes Playwright's own chain, whose CSS reaches into the
 * host's shadow root. `:scope >` keeps each part to the root's own children
 * first, as the page reader resolves it, rather than any descendant; a part
 * that starts at an id, unique in its root, needs no anchor.
 */
function playwrightSelector(selector: string): string {
  const [first = "", ...inside] = selector.split(BROWSER_SHADOW_HOP);
  return [first, ...inside.map((part) => (part.startsWith("#") ? part : `:scope > ${part}`))].join(
    " >> ",
  );
}

function frameOrigin(url: string): { readonly origin?: string } {
  try {
    const origin = new URL(url).origin;
    return origin === "null" ? {} : { origin };
  } catch {
    return {};
  }
}

/**
 * Let the page finish what the action started: its load, then a short window in
 * which the document stops changing. Bounded either way, so a page that never
 * settles costs the cap and the action still answers.
 */
async function settle(page: PlaywrightPagePort): Promise<void> {
  await page.waitForLoadState?.("load", { timeout: BROWSER_SETTLE_CAP_MS }).catch(() => undefined);
  await page
    .evaluate(awaitQuietPage, { quietMs: BROWSER_SETTLE_QUIET_MS, capMs: BROWSER_SETTLE_CAP_MS })
    .catch(() => undefined);
}

/**
 * Check a wait's conditions until they hold or its time runs out. Outside
 * Strict there is no wait ceiling; Strict threads are bounded before reaching
 * the runtime.
 */
async function waitForConditions(
  page: PlaywrightPagePort,
  waitFor: NonNullable<BrowserRuntimeAction["waitFor"]>,
  signal: AbortSignal,
  allowedOrigins: ReadonlyArray<string>,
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
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      const checked = await Promise.race([
        checkConditions(page, conditions, allowedOrigins),
        new Promise<undefined>((resolve) => {
          timeoutHandle = setTimeout(
            () => resolve(undefined),
            Math.min(2_147_483_647, Math.max(0, deadline - Date.now())),
          );
        }),
      ]).finally(() => {
        if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
      });
      if (checked?.mode === "check") met = checked.met;
    } catch {
      // A page between documents cannot be read; the next check will be.
    }
    if (waitSatisfied(waitFor.match, met)) return;
    if (Date.now() >= deadline) {
      throw new BrowserWaitTimedOutError(describeUnmetWait(timeoutMs, conditions, met));
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
}

/**
 * Check wait conditions where each one lives: the page's in one read, and an
 * element a ref found inside a frame in that frame. A frame that is gone holds
 * no element, so its condition reads as an element that is not there.
 */
async function checkConditions(
  page: PlaywrightPagePort,
  conditions: ReturnType<typeof browserPageConditions>,
  allowedOrigins: ReadonlyArray<string>,
): Promise<{ readonly mode: "check"; readonly met: ReadonlyArray<boolean> }> {
  const inFrame = (condition: (typeof conditions)[number]) =>
    condition.kind === "element" && splitBrowserFrameTarget(condition.target).frames.length > 0;
  const pageRead = await page.evaluate(readBrowserPage, {
    mode: "check",
    conditions: conditions.map((condition) =>
      inFrame(condition) ? { ...condition, target: ":not(*)" } : condition,
    ),
  });
  const met = pageRead.mode === "check" ? [...pageRead.met] : conditions.map(() => false);
  for (const [index, condition] of conditions.entries()) {
    if (condition.kind !== "element" || !inFrame(condition)) continue;
    const target = await targetDocument(page, condition.target, allowedOrigins).catch(
      () => undefined,
    );
    if (target === undefined) continue;
    const read = await target.document.evaluate(readBrowserPage, {
      mode: "check",
      conditions: [{ ...condition, target: target.element }],
    });
    if (read.mode === "check") met[index] = read.met[0] === true;
  }
  return { mode: "check", met };
}

/** A Fetch.requestPaused event's fields the document guard reads. */
interface PausedDocumentRequest {
  readonly requestId?: string;
  readonly frameId?: string;
  readonly networkId?: string;
  readonly redirectedRequestId?: string;
  readonly request?: { readonly url?: string };
}

/** A Page.frameNavigated event's fields the document guard reads. */
interface FrameNavigatedEvent {
  readonly frame?: {
    readonly id?: string;
    readonly parentId?: string;
    readonly url?: string;
  };
}

/** The exact origin — scheme, host, port — of an http(s) address text. */
function navigationOriginOf(target: string): string | undefined {
  try {
    return new URL(normalizeNavigationUrl(target)).origin;
  } catch {
    return undefined;
  }
}

/**
 * The load this tab was asked to open is the request Chromium reports,
 * spelling aside — and fragment aside: a fragment never reaches the wire, so
 * the reported request's address has none while the asked one may carry it.
 */
function sameNamedNavigationTarget(observed: string, named: string): boolean {
  try {
    const seen = new URL(normalizeNavigationUrl(observed));
    const asked = new URL(normalizeNavigationUrl(named));
    seen.hash = "";
    asked.hash = "";
    return seen.toString() === asked.toString();
  } catch {
    return false;
  }
}

/**
 * Decide one paused document hop on a guarded tab. Only the load the host
 * itself named may go anywhere its own top-level redirect chain goes; a local
 * document it committed keeps page-started hops on its exact origin within the
 * same chain; every other page-started hop — subframe hops included — onto
 * this computer or its network is refused before the request leaves. Headless
 * cannot see which frame started a main-frame move, so the exact-origin
 * continuation is admitted whichever frame started it.
 */
function admitPausedDocument(
  owned: OwnedRuntimeContext,
  nav: HeadlessTabNavigation,
  paused: PausedDocumentRequest,
): boolean {
  const target = paused.request?.url;
  if (typeof target !== "string" || !/^https?:/i.test(target)) return true;
  const main = paused.frameId !== undefined && paused.frameId === nav.mainFrameId;
  if (main && paused.redirectedRequestId === undefined) {
    // A new top-level start supersedes the redirect chain that was in flight.
    nav.continuingChain = undefined;
    const named = nav.namedLoad;
    if (
      named !== undefined &&
      named.networkId === undefined &&
      sameNamedNavigationTarget(target, named.url)
    ) {
      named.networkId = paused.networkId;
      return true;
    }
    const continues =
      nav.openedLocalOrigin !== undefined && navigationOriginOf(target) === nav.openedLocalOrigin;
    if (refusesPageNavigation(target, owned.allowedOrigins) && !continues) {
      owned.blockedNavigationUrl = target;
      return false;
    }
    // An admitted page-started main start supersedes the named load still in
    // flight; a refused one does not.
    nav.namedLoad = undefined;
    nav.continuingChain = continues ? paused.networkId : undefined;
    return true;
  }
  if (main) {
    // The named load's own chain follows its redirects wherever they go.
    if (paused.networkId !== undefined && paused.networkId === nav.namedLoad?.networkId) {
      return true;
    }
    if (paused.networkId !== undefined && paused.networkId === nav.continuingChain) {
      if (navigationOriginOf(target) === nav.openedLocalOrigin) return true;
      // A chain that left the exact origin cannot return to a local address.
      nav.continuingChain = undefined;
    }
    if (refusesPageNavigation(target, owned.allowedOrigins)) {
      owned.blockedNavigationUrl = target;
      return false;
    }
    return true;
  }
  // A subframe hop never inherits the named load or the continuation.
  return !refusesPageNavigation(target, owned.allowedOrigins);
}

/**
 * Chromium follows a redirect inside the routed request, so a top-level
 * document can land on an origin the request guard never saw. The allowlist is
 * the context's whole authority: leave the page rather than observe, script,
 * or screenshot an origin outside it. Every tab is held to it, a new one too.
 */
async function leaveUnapprovedLanding(
  page: PlaywrightPagePort,
  allowedOrigins: ReadonlyArray<string>,
): Promise<void> {
  const landed = page.url();
  if (/^https?:/i.test(landed) && !originAllowed(landed, allowedOrigins)) {
    await page.goto("about:blank").catch(() => undefined);
    throw new BrowserNavigationBlockedError(landed);
  }
}

/** Refuse a ref whose page moved on or whose element is no longer the one named. */
async function refuseStaleTarget(
  page: PlaywrightPagePort,
  selector: string | undefined,
  expected: BrowserRuntimeAction["expected"],
  allowedOrigins: ReadonlyArray<string>,
): Promise<void> {
  if (expected === undefined || selector === undefined) return;
  const target = await targetDocument(page, selector, allowedOrigins).catch(() => undefined);
  if (target === undefined) throw new BrowserTargetStaleError();
  const found = await target.document.evaluate(readBrowserPage, {
    mode: "verify",
    selector: target.element,
  });
  const pageUrl = page.url() === "about:blank" ? "about:blank" : bounded(page.url(), 4096);
  if (found.mode !== "verify" || !browserRefStillMatches(expected, found.element, pageUrl)) {
    throw new BrowserTargetStaleError();
  }
}

function viewportPoint(
  page: PlaywrightPagePort,
  point: { readonly x: number; readonly y: number },
): { readonly x: number; readonly y: number } {
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error("Browser viewport is unavailable.");
  return { x: point.x * viewport.width, y: point.y * viewport.height };
}

async function boundedScreenshotDataUrl(page: PlaywrightPagePort): Promise<string | undefined> {
  for (const quality of [85, 65, 40] as const) {
    const candidate = jpegDataUrl(await page.screenshot({ type: "jpeg", quality, scale: "css" }));
    if (candidate.length <= MAX_BROWSER_SCREENSHOT_DATA_URL_CHARACTERS) return candidate;
  }

  const originalViewport = page.viewportSize();
  if (originalViewport === null) return undefined;
  let resized = false;
  try {
    for (const scale of [0.75, 0.5, 0.375]) {
      resized = true;
      await page.setViewportSize({
        width: Math.max(320, Math.floor(originalViewport.width * scale)),
        height: Math.max(200, Math.floor(originalViewport.height * scale)),
      });
      const resizedUrl = jpegDataUrl(
        await page.screenshot({ type: "jpeg", quality: 40, scale: "css" }),
      );
      if (resizedUrl.length <= MAX_BROWSER_SCREENSHOT_DATA_URL_CHARACTERS) {
        return resizedUrl;
      }
    }
    return undefined;
  } finally {
    if (resized) await page.setViewportSize(originalViewport).catch(() => undefined);
  }
}

function jpegDataUrl(bytes: Uint8Array): string {
  return `data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`;
}

/**
 * The production headless launch. `chromiumArgs` exists for tests that need a
 * Chromium switch — the local-navigation smoke maps a public-looking name
 * onto this computer with it; production callers get none.
 */
export function headlessBrowserLaunch(
  dataDirectory: string,
  chromiumArgs: ReadonlyArray<string> = [],
): PlaywrightBrowserRuntimeOptions["launch"] {
  return async (executablePath, onProcessStarted) => {
    const downloadsPath = await prepareBrowserDownloadHoldRoot("headless", dataDirectory);
    // Loaded at first launch: evaluating it costs boot time a host that never
    // opens a browser should not pay.
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      downloadsPath,
      args: [...chromiumArgs],
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
    try {
      const pid = launchedBrowserPid(browser);
      if (pid === undefined) throw new Error("Owned browser process identity is unavailable.");
      const exited = new Promise<void>((resolveExit) => {
        browser.on("disconnected", () => resolveExit());
      });
      await onProcessStarted?.({ pid, exited });
      const ownedBrowser = browser as unknown as PlaywrightBrowserPort & { pid?: number };
      Object.defineProperty(ownedBrowser, "pid", { value: pid });
      return ownedBrowser;
    } catch (error) {
      await browser.close().catch(() => undefined);
      throw error;
    }
  };
}

export function createPlaywrightBrowserRuntime(
  dataDirectory: string,
  overrides: Partial<
    Pick<
      PlaywrightBrowserRuntimeOptions,
      | "launch"
      | "receiptDirectory"
      | "processIdentity"
      | "processGroupExists"
      | "killProcessGroup"
      | "shutdownTimeoutMs"
      | "downloadNavigationWaitMs"
    >
  > = {},
): PlaywrightBrowserRuntime {
  return new PlaywrightBrowserRuntime({
    executableCandidates: DEFAULT_BROWSER_EXECUTABLE_CANDIDATES,
    executable: async (path) => {
      try {
        await access(path, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    },
    // Downloads arrive here, in a private folder that is emptied when the
    // browser starts, and the runtime watches it to stop a file at the cap.
    downloadFolder: browserDownloadHoldRoot("headless", dataDirectory),
    launch: headlessBrowserLaunch(dataDirectory),
    ...overrides,
  });
}

function launchedBrowserPid(browser: unknown): number | undefined {
  try {
    const candidate = browser as {
      readonly _connection?: {
        toImpl?: (value: unknown) => {
          readonly options?: {
            readonly browserProcess?: { readonly process?: { readonly pid?: unknown } };
          };
        };
      };
    };
    const pid = candidate._connection?.toImpl?.(browser)?.options?.browserProcess?.process?.pid;
    return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 ? pid : undefined;
  } catch {
    return undefined;
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException("Browser action was interrupted.", "AbortError");
}

function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}

function bounded(value: string, maximum: number): string {
  return value.length <= maximum ? value : value.slice(0, maximum);
}

// A wss:// connection belongs to the https:// origin that opened it, so the one
// allowlist rule can judge it once the scheme is mapped back. An unparsable URL
// is left alone and the rule refuses it.
function httpUrlForWebSocket(target: string): string {
  try {
    const url = new URL(target);
    if (url.protocol !== "ws:" && url.protocol !== "wss:") return target;
    url.protocol = url.protocol === "wss:" ? "https:" : "http:";
    return url.href;
  } catch {
    return target;
  }
}
