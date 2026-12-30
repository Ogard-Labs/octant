import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { BrowserComponentReadBudget } from "@octant/host-runtime";
import type {
  BrowserDownloadDestination,
  BrowserDownloadSaveDecision,
} from "./browserDownloadSave";
import {
  MAX_BROWSER_DOWNLOAD_FILE_BYTES,
  type BrowserDownloadDestinationReceipt,
} from "@octant/contracts/browser-download";
import {
  decodePairedBrowserTarget,
  MAX_PAIRED_BROWSER_FPS,
  type PairedBrowserLeaseId,
  type PairedBrowserNativeCommand,
  type PairedBrowserProfileKind,
  type PairedBrowserStreamEvent,
  type PairedBrowserTarget,
  type PairedBrowserWithheldReason,
} from "@octant/contracts/paired-browser-control";
import type { BrowserPageCloseReason, EventActor, UtcTimestamp } from "@octant/contracts";
import {
  DEFAULT_BROWSER_RECORDING_FRAME_RATE,
  DEFAULT_BROWSER_RECORDING_SIZE_LIMIT_MEGABYTES,
  isBrowserFaviconDataUrl,
  type BrowserRecordingFrameRate,
  type BrowserViewportSize,
} from "@octant/contracts/browser-automation";
import type { PersistentBrowserLeaseBinding } from "@octant/contracts/persistent-browser-owner";
import type { PairedBrowserHost } from "./pairedBrowserControl";
import {
  MAX_BROWSER_PAGE_SCRIPT_SOURCE_BYTES,
  type BrowserPageScriptReceipt,
  type BrowserPageScriptRefusalReason,
} from "@octant/contracts/browser-page-script";
import type { ProviderExecutionPolicy } from "@octant/contracts";
import { clampTurnAccessPosture, evaluateBrowserPageScriptPolicy } from "@octant/domain";
import type {
  BrowserActionRequest,
  BrowserProfile,
  BrowserAutomationFailure,
  BrowserDownloadRefusalReason,
  BrowserDownloadReport,
  BrowserAutomationSnapshot,
  BrowserCaptureOutcome,
  BrowserContextId,
  BrowserContextObservation,
  BrowserContextPolicy,
  BrowserContextRecord,
  BrowserObservation,
  BrowserRecordingEnding,
  BrowserRecordingTruncation,
  BrowserThreadId,
  BrowserWorkspaceStatus,
  StoredBrowserProfile,
  ProjectAgentPage,
  ThreadExternalContentTaint,
  ToolActionAuthority,
  ToolActionCancellation,
  ToolActionRequest,
  ToolEvidence,
  WindowId,
} from "@octant/contracts";
import {
  decodeBrowserCredentialTarget,
  type BrowserCredentialCommand,
  type BrowserCredentialTarget,
} from "@octant/contracts/browser-credential-use";
import {
  browserCredentialRefusal,
  type BrowserCredentialCurrentTarget,
  type BrowserCredentialFillLease,
} from "./browserCredentialUseService";
import {
  DEFAULT_BROWSER_WAIT_MS,
  MAX_BROWSER_HELD_DOWNLOADS,
  MAX_BROWSER_WAIT_MS,
  ANY_BROWSER_ORIGIN,
  MAX_BROWSER_TABS_PER_CONTEXT,
  MAX_BROWSER_THREAD_CONTEXTS,
  MAX_PROJECT_AGENT_PAGES,
  sameToolActionAuthority,
} from "@octant/contracts";
import {
  authorizeToolAction,
  browserCaptureTaker,
  browserPageProfileFacts,
  isRecordedBrowserSession,
  browserPageAuditResult,
  boundBrowserPageTools,
  canRequestToolCancellation,
  browserProfileKey,
  browserContextExpiresAt,
  decideBrowserWaitLimit,
  isContextExpired,
  admitTypedSite,
  evaluateBrowserAction,
  evaluateBrowserProfileUse,
  storedBrowserProfile,
  originAllowed,
  type BrowserCaptureTaker,
  type BrowserPageSnapshotRef,
  type BrowserProfileCaller,
  type BrowserTransferLimits,
} from "@octant/domain";
import type {
  ExternalContentIngestionResult,
  RecordExternalContentIngestionInput,
} from "../context/externalContentIngestionStore";
import { browserExpiryFailure, browserOriginRefusal } from "./browserRecoveryMessages";
import { isBrowserPageTool } from "./browserToolDefinition";
import { ToolCallAuthorityService } from "../toolCallAuthorityService";
import type { KeepBrowserCaptureInput, RecordBrowserStepInput } from "./browserCaptureService";
import type { BrowserDownloadRecorder } from "./browserDownloadJournal";
import type { BrowserPageSessions } from "./browserPageSessions";
import { saveBrowserDownload, type BrowserDownloadFacts } from "./browserDownloadSave";
import {
  BrowserNavigationBlockedError,
  BrowserProfileUnavailableError,
  BrowserRecordingUnavailableError,
  BrowserTargetStaleError,
  BrowserWaitTimedOutError,
  type BrowserPointObservation,
  type BrowserRuntimeAction,
  type BrowserRuntimePort,
  type BrowserRecordingHandOff,
  type BrowserRuntimeRecording,
} from "./browserRuntimePort";

export interface BrowserAuthorityResolver {
  resolve(
    threadId: BrowserThreadId,
    mode: ToolActionAuthority["mode"],
  ): ToolActionAuthority | undefined;
  canAccessWindow(
    windowId: WindowId,
    threadId: BrowserThreadId,
    mode: ToolActionAuthority["mode"],
  ): boolean;
}

export type BrowserTaskProfileCommit =
  | { readonly status: "saved" }
  | { readonly status: "refused"; readonly failure: BrowserAutomationFailure };

export interface BrowserTaskProfileSwitchInput {
  readonly windowId: WindowId;
  readonly threadId: BrowserThreadId;
  readonly action: ToolActionRequest;
  readonly profile: BrowserProfile;
  readonly expectedContextId?: BrowserContextId;
  readonly url?: string;
  /** The actor of the request, for the Browser session record the switch writes. */
  readonly actor?: EventActor;
  readonly isCurrent: () => boolean;
  readonly save: (commit: (persist: () => void) => boolean) => Promise<BrowserTaskProfileCommit>;
  /** Registers an identity-only pending binding before the shared page is exposed. */
  readonly bind: (contextId: BrowserContextId, authority: ToolActionAuthority) => void;
}

export type BrowserTaskProfileSwitchResult =
  | { readonly status: "changed"; readonly browser: BrowserAutomationSnapshot }
  | { readonly status: "refused"; readonly failure: BrowserAutomationFailure };

export interface BrowserPageScriptInput {
  readonly windowId: WindowId;
  readonly threadId: BrowserThreadId;
  readonly contextId: BrowserContextId;
  readonly source: string;
  readonly expectedObservationRevision?: number;
  readonly awaitPromise?: boolean;
  readonly timeoutMs?: number;
  readonly mainWorld?: boolean;
  readonly turnExecutionPolicy: ProviderExecutionPolicy;
  /** A server-owned turn/model binding check; it may only narrow persisted authority. */
  readonly callerIsCurrent: () => boolean;
  /** One server-owned exact-source permission, rechecked through native preparation. */
  readonly scriptPermissionIsCurrent?: () => boolean;
  readonly signal?: AbortSignal;
}

export interface BrowserAutomationServiceOptions {
  /** This host's data directory, which names its held downloads; none are saved without it. */
  readonly dataDirectory?: string;
  /**
   * Private host execution service. Its window key records the actual local
   * review's provenance only; it never owns or routes the native page.
   */
  readonly executionOwner?: {
    readonly kind: "execution";
    readonly binding: PersistentBrowserLeaseBinding;
    readonly isCurrent: () => boolean;
  };
  /** A delegated owner closes its own contexts without shutting down the shared engine. */
  readonly sharedRuntime?: boolean;
  /** Host-owned exact caller/profile/site permission, never supplied by an RPC command. */
  readonly delegatedProfileIsCurrent?: (input: {
    readonly windowId: WindowId;
    readonly threadId: BrowserThreadId;
    readonly authority: ToolActionAuthority;
    readonly profile: StoredBrowserProfile;
    readonly origins: ReadonlyArray<string>;
  }) => boolean;
  /** Resolves current local-person thread posture; absent/unknown fails closed. */
  readonly pageScriptPolicy?: (
    windowId: WindowId,
    threadId: BrowserThreadId,
    mode: ToolActionAuthority["mode"],
  ) => ProviderExecutionPolicy | undefined;
  readonly runtime: BrowserRuntimePort;
  readonly authority: BrowserAuthorityResolver;
  /** Optional override; when omitted, a choke-point service wraps `authority`. */
  readonly toolCallAuthority?: ToolCallAuthorityService;
  readonly recordExternalContentIngestion?: (
    input: RecordExternalContentIngestionInput,
  ) => ExternalContentIngestionResult;
  /**
   * Keeps an explicit screenshot as a thread capture. Absent on a host that
   * keeps none, and never reached for the thread-less Project browser.
   */
  readonly captures?: {
    readonly keep: (input: KeepBrowserCaptureInput) => Promise<BrowserCaptureOutcome>;
    /**
     * Records one step of the agent's Browser check, for the thread's proof.
     * Called only for an action the agent tool named itself as the caller of.
     */
    readonly recordStep?: (input: RecordBrowserStepInput) => void;
  };
  /**
   * Whether a scope is the host acting for a routine, a goal loop, or another
   * unattended host turn. Nobody sits there, so such a scope never opens a
   * signed-in page. Coordinator threads and their workers are interactive
   * host-started turns whose cards appear in the worker, Needs you, and the
   * coordinator's Worker requests stack, so `threadId` lets the host admit them.
   */
  readonly isUnattendedScope?: (windowId: WindowId, threadId?: BrowserThreadId) => boolean;
  /**
   * Whether the person's "Let agents download files" switch is on. Absent, off:
   * no download is ever held.
   */
  readonly agentDownloadsEnabled?: () => boolean;
  /** The host's experimental Browser page tools switch, read again at dispatch. */
  readonly pageToolsEnabled?: () => boolean;
  /**
   * The person's size and held-file limits for an agent's downloads, read each
   * time. Absent, the defaults.
   */
  readonly transferLimits?: () => BrowserTransferLimits;
  /** The longest one wait may last under Strict, in milliseconds, from Settings; absent is ten minutes. */
  readonly waitLimitMs?: () => number;
  /** Whether Strict is on for the thread now; absent reads as Strict. */
  readonly strict?: (threadId: string) => boolean;
  /** Frames a second a recording takes, from Settings; absent is the default. */
  readonly recordingFrameRate?: () => BrowserRecordingFrameRate;
  /** The person's recording size limit, in MiB. */
  readonly recordingSizeLimitMegabytes?: () => number;
  /** Where a saved, refused, or denied download is journaled. */
  readonly downloads?: BrowserDownloadRecorder;
  /**
   * Where the person's open pages are recorded, so a restart can offer one
   * back. Absent on a host that records none.
   */
  readonly pageSessions?: Pick<BrowserPageSessions, "opened" | "ended" | "hold">;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly now: () => number;
  readonly schedule?: (delayMs: number, callback: () => void) => () => void;
}

/** How long a picture of a page stays current before a preview may ask for another. */
const PEEK_INTERVAL_MS = 1_500;
/** Node timers clamp delays past 32-bit signed max to 1ms; re-schedule in chunks instead. */
const MAX_SAFE_TIMER_MS = 2_147_483_647;
// Like the tool's model-binding cache, retain only a bounded recovery hint,
// never the expired page's observations, content, pictures, or evidence.
const MAX_BROWSER_EXPIRY_RECEIPTS = 256;
/**
 * How long after its last action an agent still counts as driving a page. An
 * agent's turns pause between actions to think, so the mark would otherwise
 * flicker off between every step.
 */
const AGENT_ACTIVE_LINGER_MS = 15_000;

/**
 * The agent's recording, from its `record-start` until its stop.
 */
interface AgentRecording {
  /**
   * Set once the page was handed to the person while it recorded: why, and
   * the recording as the runtime finished it at that moment. Without
   * `finished` the runtime could not stop taking frames before the page was
   * the person's, so nothing of it is kept.
   */
  handOff?: {
    readonly reason: BrowserRecordingHandOff;
    readonly finished: Promise<BrowserRuntimeRecording> | undefined;
  };
  /**
   * The agent's stop was answered while the page was still the person's, and
   * the runtime still takes frames; it is stopped, and its frames discarded,
   * once the page is handed back.
   */
  stopWhenHandedBack?: true;
}

interface OwnedContext {
  readonly windowId: WindowId;
  readonly threadId: BrowserThreadId;
  /** The agent's running recording, if any; see `AgentRecording`. */
  agentRecording: AgentRecording | undefined;
  /**
   * The running recording was started outside Strict, so its frames were
   * kept unchecked. Stopped once the thread is under Strict, it keeps nothing.
   */
  recordingFramesUnchecked: boolean;
  /** The id the latest recording start carried, so a late report of an older one is ignored. */
  recordingId: string | undefined;
  /**
   * The page's one running recording. The person's recording wins: an agent's
   * recording asked for while the person records runs nothing, and the
   * person's Record stops the agent's without keeping it.
   */
  recording:
    | {
        readonly by: BrowserCaptureTaker;
        readonly startedAt: string;
        readonly ended?: { readonly at: string; readonly reason: BrowserRecordingEnding };
      }
    | undefined;
  /** Why the agent's current recording will not be kept, told on its stop. */
  agentRecordingNotKept:
    | "person-recording"
    | "person-started-recording"
    | "handed-to-person"
    | undefined;
  /** The page's start is in the journal and its end is not yet. */
  pageRecorded: boolean;
  /**
   * A reserved reopen records its page only once its first navigation succeeds,
   * so an open that fails before any address loads leaves the offer it was for.
   */
  recordPage?: (() => void) | undefined;
  /**
   * A context created for one Open of its own rather than as the thread's
   * shared Browser context. It is deliberately invisible to
   * `#current`, so the Browser surface still reattaches to the thread's own
   * context and a second Local servers Open neither reuses nor replaces the
   * first server's session.
   */
  dedicated: boolean;
  /** The person opened the page at a window of this computer. See `staysOpen`. */
  openedByPerson: boolean;
  readonly action: ToolActionRequest;
  readonly abort: AbortController;
  actionTail: Promise<void>;
  cancelExpiry: (() => void) | undefined;
  /** Last admitted Browser operation or meaningful person input, never a preview. */
  lastActivityAt: number;
  record: BrowserContextRecord;
  status: BrowserWorkspaceStatus;
  observation: BrowserObservation | undefined;
  observationRevision: number;
  /**
   * What each ref of the latest snapshot names, and the page it was read on.
   * Refs live here, on the server, so an action can name only an element the
   * snapshot listed; a new snapshot replaces them and leaving the page drops
   * them.
   */
  refs:
    | { readonly url: string | undefined; readonly byRef: Map<string, BrowserPageSnapshotRef> }
    | undefined;
  /**
   * The page's text hash as last seen, kept apart from the observation: a
   * snapshot or a credential page carries none, and the next action still
   * needs it to say whether the page changed.
   */
  contentHash: string | undefined;
  /** When a preview last asked the runtime for a picture of the page. */
  peekedAt: number | undefined;
  /** Agent actions queued or running on this page. */
  agentActions: number;
  /** Called once each when `agentActions` next reaches zero: a take-over waiting for the agent's step. */
  agentIdle: Array<() => void>;
  credentialEpoch: number;
  credentialFill:
    | {
        readonly planId: string;
        readonly target: BrowserCredentialTarget;
        readonly abort: AbortController;
        pendingPersonRelease: (() => void) | undefined;
      }
    | undefined;
  /** When an agent's action on this page last finished. */
  agentActedAt: number | undefined;
  /**
   * The page is the person's and every agent call on it is held: the agent
   * asked them to sign in, or they took it over.
   */
  waitingForPerson: "sign-in" | "take-over" | undefined;
  /**
   * Upload and download questions waiting on the person about this page. A
   * question has no expiry, so the page it is about has none while one waits.
   */
  waitingAsks: number;
  /** Ends a take-over (Hand back). Absent for a sign-in, which only its card ends. */
  releaseTakeOver: (() => void) | undefined;
  remoteHolder:
    | {
        readonly deviceId: string;
        readonly deviceName: string;
        readonly leaseId: PairedBrowserLeaseId;
        readonly expiresAt: UtcTimestamp;
      }
    | undefined;
  /**
   * How many times the person used the page (typed, clicked, or took it over
   * and handed it back). The agent's refs are good only while this has not
   * moved past the count at its last snapshot.
   */
  personInputs: number;
  /** `personInputs` as of the start of the agent's last snapshot. */
  snapshotPersonInputs: number;
  /** `personInputs` as of the last agent answer that said the person used the page. */
  announcedPersonInputs: number;
  /** The person handed the page back and the agent has not looked since. */
  handedBack: boolean;
  /** A hand-off keeps the page open past its session limit until this time. */
  keptUntil: number | undefined;
  readonly evidence: ToolEvidence[];
  failure: BrowserAutomationFailure | undefined;
  creation?: Promise<void>;
  /**
   * The downloads the runtime holds for the agent, as an action reported them.
   * The server saves only one of these, by the id the runtime gave, and holds
   * the same bound the runtime does (the oldest goes first).
   */
  readonly heldDownloads: Map<string, BrowserDownloadFacts & { readonly origin: string }>;
}

const hostPolicy: BrowserContextPolicy = {
  profileMode: "isolated",
  allowedOrigins: [],
  credentialFieldProtection: true,
  maxConcurrentTabs: MAX_BROWSER_TABS_PER_CONTEXT,
  sessionTimeoutMs: 600_000,
};
const MAX_RETAINED_BROWSER_EVIDENCE = 32;
/**
 * How long past a wait's own limit its page is kept. A wait may last up to the
 * Browser wait maximum, and without this the page would expire at the instant
 * the wait answers. Enough for the last check and the settled answer.
 */
const WAIT_KEEP_MARGIN_MS = 30_000;
/**
 * How long a take-over keeps the page without person input. A sign-in ask has
 * no such window: its card waits until the person answers, and the page waits
 * with it.
 */
const HAND_OFF_KEEP_MS = 11 * 60_000;
/** After the hand-off ends, the agent has this long to read the page. */
const AFTER_HAND_OFF_KEEP_MS = 2 * 60_000;
/** How many uploads' copies one context keeps for forms not yet sent. */
const MAX_STAGED_UPLOADS = 8;
/** The actions that name one element, and so may name it by a snapshot ref. */
const REF_ACTIONS: ReadonlySet<BrowserActionRequest["kind"]> = new Set([
  "click",
  "type",
  "wait",
  "extract-text",
  "hover",
  "select",
  "drag",
  "upload",
  "scroll",
]);
/**
 * The actions that put a key or a click into the page, which may be a field
 * the person is typing in. After the person used the page they are refused
 * until the agent has taken a snapshot; reading, waiting, scrolling, and
 * navigating are not.
 */
const PERSON_GUARDED_ACTIONS: ReadonlySet<BrowserActionRequest["kind"]> = new Set([
  "click",
  "type",
  "press",
  "hover",
  "select",
  "drag",
  "upload",
  // A declared tool's call fills the page's fields and may submit them.
  "page-tool-call",
]);
/**
 * The actions that start and end an agent's recording. They read the page as
 * a screenshot does and change nothing on it, so they leave the observation
 * revision where it was: a call recorded around a batch must not make the
 * batch's first step stale, nor the revision the batch answered with.
 */
const RECORDING_ACTIONS: ReadonlySet<BrowserActionRequest["kind"]> = new Set([
  "record-start",
  "record-stop",
]);
/** The person's pane actions that change what the page shows or holds. */
const PERSON_PAGE_ACTIONS: ReadonlySet<BrowserActionRequest["kind"]> = new Set([
  "navigate",
  "click",
  "type",
  "press",
  "hover",
  "select",
  "drag",
  "upload",
  "tab-open",
  "tab-select",
  "tab-close",
  "close-tab",
]);
const personUsedPageFailure: BrowserAutomationFailure = {
  category: "stale",
  message:
    "The person used the page since your last snapshot, so this was not run. Take a fresh snapshot, then act on its refs.",
};
const staleRefFailure: BrowserAutomationFailure = {
  category: "stale",
  message:
    "That ref is not on the page's latest snapshot, or the page changed since. Take a new snapshot and use its refs.",
};

/** Host-only custody for one reviewed fixed replay. Never accepted from a wire command. */
export interface BrowserFlowCustody {
  readonly permits: (requiresApprovedPage?: boolean) => boolean;
  readonly release: () => void;
}

/**
 * A device's hold on a page ended because the person acted on it elsewhere:
 * at this computer, or from another device they paired.
 */
export type PairedLeaseReclaimedListener = (
  contextId: BrowserContextId,
  by: "this-computer" | "another-device",
) => void;

export class BrowserAutomationService {
  readonly pageToolsEnabled: () => boolean;
  readonly #executionOwner: BrowserAutomationServiceOptions["executionOwner"];
  readonly #sharedRuntime: boolean;
  readonly #dataDirectory: string | undefined;
  readonly #delegatedProfileIsCurrent: BrowserAutomationServiceOptions["delegatedProfileIsCurrent"];
  readonly #runtime: BrowserRuntimePort;
  readonly #pageScriptPolicy: BrowserAutomationServiceOptions["pageScriptPolicy"];
  readonly #authority: BrowserAuthorityResolver;
  readonly #toolCalls: ToolCallAuthorityService;
  readonly #recordExternalContentIngestion:
    | ((input: RecordExternalContentIngestionInput) => ExternalContentIngestionResult)
    | undefined;
  readonly #captures: BrowserAutomationServiceOptions["captures"];
  readonly #isUnattendedScope: (windowId: WindowId, threadId?: BrowserThreadId) => boolean;
  readonly #agentDownloadsEnabled: () => boolean;
  readonly #transferLimits: () => BrowserTransferLimits;
  readonly #waitLimitMs: () => number;
  readonly #strict: (threadId: string) => boolean;
  readonly #recordingFrameRate: () => BrowserRecordingFrameRate;
  readonly #recordingSizeLimitMegabytes: () => number;
  readonly #downloads: BrowserDownloadRecorder | undefined;
  readonly #pageSessions: BrowserAutomationServiceOptions["pageSessions"];
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #now: () => number;
  readonly #schedule: (delayMs: number, callback: () => void) => () => void;
  readonly #contexts = new Map<BrowserContextId, OwnedContext>();
  readonly #taskProfileSwitches = new Set<string>();
  readonly #flowRuns = new Map<string, BrowserFlowCustody>();
  readonly #pairedLeases = new Map<
    BrowserContextId,
    {
      readonly id: PairedBrowserLeaseId;
      readonly deviceId: string;
      readonly target: PairedBrowserTarget;
    }
  >();
  readonly #pairedReclaimed = new Set<PairedLeaseReclaimedListener>();
  readonly #pairedPageEnded = new Set<(contextId: BrowserContextId) => void>();
  readonly #pairedSignInSettled = new Set<(contextId: BrowserContextId) => void>();
  readonly #removePairedReclaimedListener: (() => void) | undefined;
  readonly #removeRecordingEndedListener: (() => void) | undefined;
  readonly #expiredContexts = new Map<
    BrowserContextId,
    {
      readonly windowId: WindowId;
      readonly context: BrowserContextRecord;
    }
  >();
  /** Each context's staged upload copies, deleted when the context closes. */
  readonly #uploadAdmissions = new Map<BrowserContextId, Set<() => boolean>>();
  readonly #downloadPermissions = new Map<BrowserContextId, Map<AbortSignal, () => void>>();
  readonly #stagedUploads = new Map<BrowserContextId, Array<() => Promise<void>>>();
  readonly #removeProcessExitListener: (() => void) | undefined;
  readonly #removePersonInputListener: (() => void) | undefined;

  constructor(options: BrowserAutomationServiceOptions) {
    this.#executionOwner = options.executionOwner;
    this.#sharedRuntime = options.sharedRuntime === true;
    this.#dataDirectory = options.dataDirectory;
    this.#delegatedProfileIsCurrent = options.delegatedProfileIsCurrent;
    this.#runtime = options.runtime;
    this.#pageScriptPolicy = options.pageScriptPolicy;
    this.#authority = options.authority;
    this.#toolCalls =
      options.toolCallAuthority ??
      createBrowserToolCallAuthorityService(options.authority, options.clock);
    this.#recordExternalContentIngestion = options.recordExternalContentIngestion;
    this.#captures = options.captures;
    this.#isUnattendedScope =
      options.executionOwner === undefined
        ? (options.isUnattendedScope ?? (() => false))
        : () => true;
    this.#agentDownloadsEnabled = options.agentDownloadsEnabled ?? (() => false);
    this.pageToolsEnabled = options.pageToolsEnabled ?? (() => false);
    this.#transferLimits =
      options.transferLimits ??
      (() => ({
        maxFileBytes: MAX_BROWSER_DOWNLOAD_FILE_BYTES,
        maxHeldDownloads: MAX_BROWSER_HELD_DOWNLOADS,
      }));
    this.#waitLimitMs = options.waitLimitMs ?? (() => MAX_BROWSER_WAIT_MS);
    this.#strict = options.strict ?? (() => true);
    this.#recordingFrameRate =
      options.recordingFrameRate ?? (() => DEFAULT_BROWSER_RECORDING_FRAME_RATE);
    this.#recordingSizeLimitMegabytes =
      options.recordingSizeLimitMegabytes ?? (() => DEFAULT_BROWSER_RECORDING_SIZE_LIMIT_MEGABYTES);
    this.#downloads = options.downloads;
    this.#pageSessions = options.pageSessions;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    this.#now = options.now;
    this.#schedule = options.schedule ?? defaultSchedule;
    this.#removePersonInputListener = this.#runtime.onPersonInput?.((contextId) => {
      const owned = this.#contexts.get(contextId);
      if (owned !== undefined) this.#notePersonInput(owned);
    });
    // A recording that stopped on its own says so until its stop keeps it, so
    // the pane stops counting a length the recording no longer has.
    this.#removeRecordingEndedListener = this.#runtime.onRecordingEnded?.(
      (contextId, reason, recordingId) => {
        const owned = this.#contexts.get(contextId);
        if (owned?.recording === undefined || owned.recording.ended !== undefined) return;
        // The desktop report is polled, so it can name a recording that was
        // stopped since and replaced; it never marks the newer one.
        if (recordingId !== owned.recordingId) return;
        owned.recording = { ...owned.recording, ended: { at: this.#clock(), reason } };
      },
    );
    this.#removePairedReclaimedListener = this.#runtime.onPairedControlReclaimed?.((contextId) => {
      this.#reclaimPairedLease(contextId);
    });
    this.#removeProcessExitListener = this.#runtime.onProcessExit?.((contextIds) => {
      const affected = contextIds === undefined ? undefined : new Set(contextIds);
      for (const [contextId, owned] of this.#contexts) {
        if (affected !== undefined && !affected.has(contextId)) continue;
        if (owned.record.state !== "active" && owned.record.state !== "creating") continue;
        this.#notePageEnded(owned, "runtime-lost");
        // Its recording went with the Browser, and nothing of it is kept.
        if (owned.recording !== undefined && owned.recording.ended === undefined)
          owned.recording = {
            ...owned.recording,
            ended: { at: this.#clock(), reason: "browser-exited" },
          };
        owned.agentRecording = undefined;
        owned.abort.abort();
        owned.cancelExpiry?.();
        owned.cancelExpiry = undefined;
        owned.status = "stale";
        owned.failure = {
          category: "stale",
          message: "The owned browser process exited and this context is no longer usable.",
        };
        if (owned.observation !== undefined) {
          owned.observation = { ...owned.observation, stale: true };
        }
        owned.evidence.splice(0);
        owned.record = stoppedRecord(owned.record, this.#clock(), "error", "failed");
        this.#releaseDownloadPermissions(contextId);
        this.#notifyPairedPageEnded(contextId);
        this.#releaseUploads(contextId);
      }
    });
  }

  claimFlowRun(input: {
    readonly windowId: WindowId;
    readonly threadId: BrowserThreadId;
    readonly mode: FolderBoundRoute;
    readonly current: (requiresApprovedPage?: boolean) => boolean;
  }): BrowserFlowCustody | undefined {
    const key = String(input.threadId);
    if (
      this.#flowRuns.has(key) ||
      this.#isUnattendedScope(input.windowId) ||
      !this.#authority.canAccessWindow(input.windowId, input.threadId, input.mode) ||
      !input.current()
    )
      return undefined;
    for (const owned of this.#contexts.values()) {
      if (
        String(owned.threadId) === key &&
        (owned.agentActions > 0 ||
          owned.record.state === "creating" ||
          owned.credentialFill !== undefined)
      )
        return undefined;
    }
    const custody: BrowserFlowCustody = {
      permits: input.current,
      release: () => {
        if (this.#flowRuns.get(key) === custody) this.#flowRuns.delete(key);
      },
    };
    this.#flowRuns.set(key, custody);
    return custody;
  }

  #flowRunAllows(
    threadId: BrowserThreadId,
    custody?: BrowserFlowCustody,
    requiresApprovedPage = false,
  ): boolean {
    const owner = this.#flowRuns.get(String(threadId));
    return owner === undefined
      ? custody === undefined
      : owner === custody && owner.permits(requiresApprovedPage);
  }

  async create(input: {
    readonly windowId: WindowId;
    readonly flowRun?: BrowserFlowCustody;
    readonly threadId: BrowserThreadId;
    readonly action: ToolActionRequest;
    readonly policy: BrowserContextPolicy;
    /** True when this Open needs a context of its own. See `OwnedContext`. */
    readonly dedicated?: boolean | undefined;
    /**
     * True when this Open is the thread's shared context if there is none, and
     * a context of its own if there is one. See the create command.
     */
    readonly ownPageWhenShared?: boolean | undefined;
    /**
     * Who is behind the request, for a page in a stored profile. A paired device
     * and a terminal grant name themselves; anything else is the person at a
     * local window unless the scope is the host acting alone.
     */
    readonly profileCaller?: Extract<
      BrowserProfileCaller,
      "person-paired-device" | "remote-device" | "terminal-grant"
    >;
    /**
     * True only from the person's own open route. An agent, a subagent, a
     * routine, a saved flow, a terminal grant and the host's own run open
     * pages in the same context and never say so, so their pages are never
     * recorded as the person's.
     */
    readonly openedByPerson?: boolean | undefined;
    /** Who asked, for the journal; the host's own actor when the request names none. */
    readonly actor?: EventActor | undefined;
    /** The page a restart took that this Open reopens; the route checked the reservation. */
    readonly reopensPageId?: string | undefined;
    /** The size of the pane that will show a headless page; see the create command. */
    readonly viewport?: BrowserViewportSize | undefined;
  }): Promise<BrowserAutomationSnapshot> {
    if (!this.#flowRunAllows(input.threadId, input.flowRun))
      return failedSnapshot(
        input.threadId,
        {
          category: "unavailable",
          message: "A reviewed flow owns this task's Browser, or its authority changed.",
        },
        "failed",
      );
    const current = this.#current(input.windowId, input.threadId);
    if (
      !this.#authority.canAccessWindow(input.windowId, input.threadId, input.action.authority.mode)
    ) {
      if (current !== undefined) this.#revokeAuthority(current);
      return failedSnapshot(
        input.threadId,
        { category: "unauthorized", message: "Browser thread is not owned by this window." },
        "failed",
      );
    }
    const denied = this.#authorizeCreate(input.action, input.policy, input.threadId);
    if (denied !== undefined) {
      if (current !== undefined && !this.#authorityIsActive(current)) {
        this.#revokeAuthority(current);
      }
      return failedSnapshot(input.threadId, denied, "failed");
    }
    const profileDenial = await this.#authorizeProfile(input);
    if (profileDenial !== undefined) return failedSnapshot(input.threadId, profileDenial, "failed");
    if (!this.#flowRunAllows(input.threadId, input.flowRun))
      return failedSnapshot(
        input.threadId,
        { category: "stale", message: "Browser flow custody changed before opening the page." },
        "failed",
      );
    // An Open that takes a page of its own only when the shared one is live is
    // judged here, against the thread as it stands now: nothing below awaits
    // before the new context is registered, so of two such Opens that arrive
    // together exactly one becomes the shared page. Read earlier, both saw no
    // shared page and the second was handed the first's.
    const shared =
      input.ownPageWhenShared === true ? this.#current(input.windowId, input.threadId) : current;
    const dedicated =
      input.dedicated === true || (input.ownPageWhenShared === true && shared !== undefined);
    // A dedicated Open never reconciles against the thread's shared context: it
    // must neither inherit that context's origin nor stop it to take the slot.
    if (!dedicated && shared !== undefined) {
      if (!this.#authorityIsActive(shared)) {
        this.#revokeAuthority(shared);
        return failedSnapshot(
          input.threadId,
          { category: "unauthorized", message: "Browser context authority is no longer active." },
          "failed",
        );
      }
      if (shared.record.state === "creating") await shared.creation;
      if (!this.#authorityIsActive(shared)) {
        this.#revokeAuthority(shared);
        return failedSnapshot(
          input.threadId,
          { category: "unauthorized", message: "Browser context authority is no longer active." },
          "failed",
        );
      }
      return snapshot(shared);
    }
    if (!dedicated) this.#forgetExpiry(input.windowId, input.threadId);
    const contextId = this.#uuid() as BrowserContextId;
    const record: BrowserContextRecord = {
      contextId,
      threadId: input.threadId,
      actionId: input.action.actionId,
      correlationId: input.action.correlationId,
      authority: input.action.authority,
      policy: input.policy,
      state: "creating",
      createdAt: this.#clock() as BrowserContextRecord["createdAt"],
    };
    const owned: OwnedContext = {
      windowId: input.windowId,
      threadId: input.threadId,
      agentRecording: undefined,
      recordingFramesUnchecked: false,
      recordingId: undefined,
      recording: undefined,
      agentRecordingNotKept: undefined,
      pageRecorded: false,
      dedicated,
      openedByPerson:
        input.openedByPerson === true &&
        input.profileCaller === undefined &&
        this.#executionOwner === undefined &&
        !this.#isUnattendedScope(input.windowId, input.threadId),
      action: input.action,
      abort: new AbortController(),
      actionTail: Promise.resolve(),
      cancelExpiry: undefined,
      lastActivityAt: Date.parse(record.createdAt),
      record,
      status: "waiting",
      observation: undefined,
      observationRevision: 0,
      refs: undefined,
      contentHash: undefined,
      peekedAt: undefined,
      agentActions: 0,
      agentIdle: [],
      credentialEpoch: 0,
      credentialFill: undefined,
      agentActedAt: undefined,
      waitingForPerson: undefined,
      waitingAsks: 0,
      releaseTakeOver: undefined,
      remoteHolder: undefined,
      personInputs: 0,
      snapshotPersonInputs: 0,
      announcedPersonInputs: 0,
      handedBack: false,
      keptUntil: undefined,
      evidence: [],
      failure: undefined,
      heldDownloads: new Map(),
    };
    this.#contexts.set(contextId, owned);
    this.#scheduleExpiry(owned);
    const creation = (async () => {
      try {
        if (!(await this.#runtime.available())) {
          owned.status = "unavailable";
          owned.failure = {
            category: "unavailable",
            message: "No supported host browser runtime is available.",
          };
          owned.record = stoppedRecord(owned.record, this.#clock(), "error", "failed");
          return;
        }
        if (owned.abort.signal.aborted || owned.record.state !== "creating") {
          await this.#safeClose(contextId);
          return;
        }
        if (this.#expired(owned)) {
          await this.#expireContext(owned);
          return;
        }
        if (!this.#authorityIsActive(owned)) {
          this.#revokeAuthority(owned);
          return;
        }
        if (!this.#flowRunAllows(input.threadId, input.flowRun)) {
          owned.record = stoppedRecord(owned.record, this.#clock(), "authority-revoked", "failed");
          owned.status = "failed";
          owned.failure = {
            category: "stale",
            message: "Browser flow custody changed before dispatch.",
          };
          return;
        }
        const refreshedDenial = this.#authorizeCreate(input.action, input.policy, input.threadId);
        if (refreshedDenial !== undefined) {
          owned.status = "failed";
          owned.failure = refreshedDenial;
          owned.record = stoppedRecord(owned.record, this.#clock(), "authority-revoked", "failed");
          return;
        }
        let presentation: "native-live" | "headless" | void;
        if (this.#executionOwner !== undefined) {
          const result = await this.#runtime.persistentOwner?.createContext(
            contextId,
            input.policy,
            owned.abort.signal,
            this.#executionOwner.binding,
          );
          if (result?.status !== "created" || !this.#executionOwner.isCurrent())
            throw new BrowserProfileUnavailableError();
          presentation = "native-live";
        } else {
          presentation = await this.#runtime.createContext(
            contextId,
            input.policy,
            owned.abort.signal,
            { windowId: input.windowId, threadId: input.threadId },
            { viewport: input.viewport },
          );
        }
        if (owned.abort.signal.aborted || owned.record.state !== "creating") {
          await this.#safeClose(contextId);
          return;
        }
        if (this.#expired(owned)) {
          await this.#expireContext(owned);
          return;
        }
        owned.record = {
          ...record,
          ...(presentation === undefined ? {} : { presentation }),
          state: "active",
        };
        owned.status = "running";
        owned.lastActivityAt = this.#now();
        this.#scheduleExpiry(owned);
        this.#notePageOpened(owned, input);
      } catch (error) {
        if (owned.record.state === "creating") {
          owned.status = owned.abort.signal.aborted ? "interrupted" : "failed";
          owned.failure =
            error instanceof BrowserProfileUnavailableError
              ? { category: "unavailable", reason: "profile-unavailable", message: error.message }
              : {
                  category: owned.abort.signal.aborted ? "interrupted" : "failed",
                  message: "The host could not create the isolated browser context.",
                };
          owned.record = stoppedRecord(
            owned.record,
            this.#clock(),
            "error",
            owned.abort.signal.aborted ? "stopped" : "failed",
          );
        }
        await this.#safeClose(contextId);
      }
    })();
    owned.creation = waitForBrowserRuntime(creation, owned.abort.signal).then(() => undefined);
    await owned.creation;
    const created = snapshot(owned);
    if (owned.record.state !== "active" && owned.record.state !== "creating") {
      owned.cancelExpiry?.();
      owned.cancelExpiry = undefined;
      this.#contexts.delete(contextId);
    }
    return created;
  }

  /** The person's task default replaces a shared page only after staging and saving succeed. */
  async switchTaskProfile(
    input: BrowserTaskProfileSwitchInput,
  ): Promise<BrowserTaskProfileSwitchResult> {
    const key = JSON.stringify([input.windowId, input.threadId]);
    if (this.#taskProfileSwitches.has(key))
      return {
        status: "refused",
        failure: {
          category: "unavailable",
          message: "A Browser profile switch is already in progress for this task.",
        },
      };
    this.#taskProfileSwitches.add(key);
    try {
      return await this.#switchTaskProfile(input);
    } finally {
      this.#taskProfileSwitches.delete(key);
    }
  }

  async #switchTaskProfile(
    input: BrowserTaskProfileSwitchInput,
  ): Promise<BrowserTaskProfileSwitchResult> {
    const refused = (message: string): BrowserTaskProfileSwitchResult => ({
      status: "refused",
      failure: { category: "stale", message },
    });
    if (this.#isUnattendedScope(input.windowId))
      return {
        status: "refused",
        failure: {
          category: "unauthorized",
          message: "Only a person on this computer can choose a task's default Browser profile.",
        },
      };
    const granted = this.#authority.resolve(input.threadId, input.action.authority.mode);
    if (
      !this.#authority.canAccessWindow(
        input.windowId,
        input.threadId,
        input.action.authority.mode,
      ) ||
      granted === undefined ||
      authorizeToolAction(input.action, granted).kind !== "allowed"
    )
      return {
        status: "refused",
        failure: {
          category: "unauthorized",
          message: "This window cannot change the task's Browser profile.",
        },
      };
    const previous = this.#current(input.windowId, input.threadId);
    if (previous?.record.contextId !== input.expectedContextId || !input.isCurrent())
      return refused("This task or its Browser changed. Reload before choosing a profile.");
    if (
      previous !== undefined &&
      (previous.record.state !== "active" || !this.#authorityIsActive(previous))
    )
      return refused("The task's Browser authority changed. Reload before choosing a profile.");
    if (previous?.waitingForPerson !== undefined)
      return {
        status: "refused",
        failure: {
          category: "unavailable",
          message: "Finish the Browser handoff before changing this task's default profile.",
        },
      };
    const target = previous === undefined ? undefined : (input.url ?? previous.observation?.url);
    let origin: string | undefined;
    if (target !== undefined) {
      origin = originOfUrl(target);
      if (origin === undefined)
        return {
          status: "refused",
          failure: {
            category: "invalid",
            message: "A Browser profile switch needs an HTTP or HTTPS page.",
          },
        };
    }
    const policy: BrowserContextPolicy = {
      ...hostPolicy,
      ...(input.profile.kind === "private" ? {} : { profile: input.profile }),
      allowedOrigins:
        origin === undefined ? (previous?.record.policy.allowedOrigins ?? []) : [origin],
    };
    const profileFailure = await this.#authorizeProfile({
      windowId: input.windowId,
      action: input.action,
      policy,
    });
    if (profileFailure !== undefined) return { status: "refused", failure: profileFailure };
    if (
      previous === undefined ||
      browserProfileKey(previous.record.policy.profile) === browserProfileKey(input.profile)
    ) {
      if (
        !input.isCurrent() ||
        this.#current(input.windowId, input.threadId) !== previous ||
        (previous !== undefined &&
          (!this.#authorityIsActive(previous) || previous.waitingForPerson !== undefined))
      )
        return refused("The task changed before its Browser choice was saved.");
      let committed = false;
      const saved = await input.save((persist) => {
        const live = this.#authority.resolve(input.threadId, input.action.authority.mode);
        if (
          !input.isCurrent() ||
          this.#current(input.windowId, input.threadId) !== previous ||
          live === undefined ||
          authorizeToolAction(input.action, live).kind !== "allowed" ||
          !this.#authority.canAccessWindow(
            input.windowId,
            input.threadId,
            input.action.authority.mode,
          ) ||
          (previous !== undefined &&
            (!this.#authorityIsActive(previous) || previous.waitingForPerson !== undefined))
        )
          return false;
        persist();
        committed = true;
        return true;
      });
      if (committed)
        return { status: "changed", browser: this.inspectThread(input.windowId, input.threadId) };
      return saved.status === "refused"
        ? saved
        : refused("The task changed before its Browser choice was saved.");
    }
    const revision = previous.observationRevision;
    const personInputs = previous.personInputs;
    let staged: OwnedContext | undefined;
    let committed = false;
    try {
      const created = await this.create({
        windowId: input.windowId,
        threadId: input.threadId,
        action: input.action,
        policy,
        dedicated: true,
      });
      if (created.context !== undefined) staged = this.#contexts.get(created.context.contextId);
      if (created.failure !== undefined) return { status: "refused", failure: created.failure };
      if (staged === undefined || staged.record.state !== "active")
        return {
          status: "refused",
          failure: {
            category: "unavailable",
            message: "The replacement Browser page could not open.",
          },
        };
      if (target !== undefined) {
        const navigated = await this.act({
          windowId: input.windowId,
          threadId: input.threadId,
          request: {
            actionId: staged.record.actionId,
            contextId: staged.record.contextId,
            correlationId: staged.record.correlationId,
            authority: staged.record.authority,
            kind: "navigate",
            target,
          },
        });
        if (navigated.failure !== undefined)
          return { status: "refused", failure: navigated.failure };
      }
      const replacement = staged;
      if (!input.isCurrent()) return refused("The task changed while its replacement was opening.");
      return await this.#queueAction(previous, async () => {
        let retired: Promise<void> | undefined;
        const saved = await input.save((persist) => {
          if (
            this.#current(input.windowId, input.threadId) !== previous ||
            previous.record.state !== "active" ||
            replacement.record.state !== "active" ||
            previous.waitingForPerson !== undefined ||
            previous.observationRevision !== revision ||
            previous.personInputs !== personInputs ||
            !this.#authorityIsActive(previous) ||
            !this.#authorityIsActive(replacement) ||
            !input.isCurrent()
          )
            return false;
          // Final CAS, durable write, binding and exposure cannot yield. Native
          // teardown starts synchronously, then finishes after this commit.
          persist();
          input.bind(replacement.record.contextId, replacement.record.authority);
          replacement.dedicated = false;
          replacement.openedByPerson = previous.openedByPerson;
          // A page the person opened is still the person's open page in the new
          // profile: record the replacement and end the old record, which the
          // switch superseded rather than the person closing.
          if (previous.pageRecorded)
            this.#notePageOpened(replacement, {
              openedByPerson: true,
              ...(input.actor === undefined ? {} : { actor: input.actor }),
            });
          retired = this.#destroy(previous, "user-requested", "ready", "superseded", input.actor);
          committed = true;
          return true;
        });
        if (saved.status === "refused" && !committed) return saved;
        if (!committed)
          return refused(
            "The task or page changed while its replacement was opening. The page was not replaced.",
          );
        await retired;
        return { status: "changed", browser: snapshot(replacement) };
      });
    } finally {
      if (!committed && staged !== undefined)
        await this.#destroy(staged, "user-requested", "ready");
    }
  }

  async runScript(input: BrowserPageScriptInput): Promise<BrowserPageScriptReceipt> {
    if (this.#executionOwner !== undefined)
      return { status: "refused", effect: "none", reason: "unavailable" };
    const owned = this.#contexts.get(input.contextId);
    const native = this.#runtime.runPageScript?.bind(this.#runtime);
    const refused = (reason: BrowserPageScriptRefusalReason): BrowserPageScriptReceipt => ({
      status: "refused",
      effect: "none",
      reason,
    });
    if (
      owned === undefined ||
      owned.windowId !== input.windowId ||
      String(owned.threadId) !== String(input.threadId)
    )
      return refused("stale");
    if (
      native === undefined ||
      Buffer.byteLength(input.source, "utf8") > MAX_BROWSER_PAGE_SCRIPT_SOURCE_BYTES
    )
      return refused("unavailable");
    const epoch = owned.credentialEpoch;
    const pinnedRevision = input.expectedObservationRevision ?? owned.observation?.revision;
    const current = (): BrowserPageScriptReceipt | undefined => {
      if (
        !input.callerIsCurrent() ||
        input.signal?.aborted ||
        owned.abort.signal.aborted ||
        owned.record.state !== "active" ||
        !this.#authorityIsActive(owned) ||
        this.#expired(owned) ||
        owned.observation?.stale !== false ||
        pinnedRevision === undefined ||
        owned.observation?.revision !== pinnedRevision ||
        owned.personInputs > owned.snapshotPersonInputs
      )
        return refused("stale");
      if (
        !this.#flowRunAllows(owned.threadId) ||
        owned.waitingForPerson !== undefined ||
        owned.credentialFill !== undefined ||
        epoch !== owned.credentialEpoch
      )
        return refused("held");
      const policy = this.#pageScriptPolicy?.(
        input.windowId,
        input.threadId,
        owned.record.authority.mode,
      );
      if (policy === undefined) return refused("unavailable");
      const decision = evaluateBrowserPageScriptPolicy({
        executionPolicy: clampTurnAccessPosture({
          requested: input.turnExecutionPolicy,
          thread: policy,
        }),
        caller: this.#isUnattendedScope(input.windowId) ? "unattended" : "person",
        scopedPermission: input.scriptPermissionIsCurrent?.() === true,
      });
      if (decision.status === "refused") return refused(decision.reason);
      const call = this.#toolCalls.authorize({
        threadId: String(input.threadId),
        request: owned.action,
        arguments: owned.record.policy,
        turnExecutionPolicy: input.turnExecutionPolicy,
      });
      return call.kind === "allow" ? undefined : refused("unavailable");
    };
    const initial = current();
    if (initial !== undefined) return initial;
    owned.agentActions++;
    let dispatched = false;
    let needsObservation = false;
    try {
      return await this.#queueAction(owned, async () => {
        const before = current();
        if (before !== undefined) return before;
        const expectedUrl = owned.observation?.url;
        if (expectedUrl === undefined) return refused("stale");
        const signal =
          input.signal === undefined
            ? owned.abort.signal
            : AbortSignal.any([owned.abort.signal, input.signal]);
        const owner = { windowId: input.windowId, threadId: input.threadId };
        const prepared = await native(
          {
            operation: "prepare",
            contextId: input.contextId,
            owner,
            source: input.source,
            expectedUrl,
            ...(input.scriptPermissionIsCurrent === undefined ? {} : { requiresClearPage: true }),
            ...(input.awaitPromise === undefined ? {} : { awaitPromise: input.awaitPromise }),
            ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
            ...(input.mainWorld === true && input.scriptPermissionIsCurrent === undefined
              ? { mainWorld: true }
              : {}),
          },
          signal,
        );
        if (prepared.status !== "prepared") return prepared;
        const after = current();
        if (after !== undefined) {
          await native(
            { operation: "cancel", contextId: input.contextId, owner, planId: prepared.planId },
            owned.abort.signal,
          ).catch(() => undefined);
          return after;
        }
        // The source is already pinned in the native one-use preparation. No new source travels at commit.
        dispatched = true;
        needsObservation = true;
        const result = await native(
          {
            operation: "execute",
            contextId: input.contextId,
            owner,
            planId: prepared.planId,
            ...(input.scriptPermissionIsCurrent === undefined ? {} : { requiresClearPage: true }),
          },
          signal,
        );
        if (result.status !== "prepared" && result.effect === "none") needsObservation = false;
        if (result.status === "prepared")
          return { status: "execution-uncertain", effect: "possible" };
        const publication = current();
        if (publication !== undefined) return { ...publication, effect: result.effect };
        if ("valueJson" in result && result.valueJson !== undefined) {
          const ingested = this.#recordExternalContentIngestion?.({
            threadId: owned.threadId,
            provenance: { origin: "tool-result", sourceLabel: "browser-page-script" },
            contentReference: `browser-page-script-${this.#uuid()}`,
            correlationId: owned.action.correlationId,
            authorized: true,
          });
          if (ingested?.kind === "refused")
            return { status: "refused", effect: result.effect, reason: "unavailable" };
        }
        return result;
      });
    } catch {
      return { status: "execution-uncertain", effect: dispatched ? "possible" : "none" };
    } finally {
      if (needsObservation) {
        owned.refs = undefined;
        owned.contentHash = undefined;
        if (owned.observation !== undefined)
          owned.observation = {
            ...owned.observation,
            revision: ++owned.observationRevision,
            stale: true,
          };
      }
      this.#agentActionEnded(owned);
    }
  }

  async act(input: {
    readonly windowId: WindowId;
    readonly flowRun?: BrowserFlowCustody;
    /**
     * The thread the caller drives for. Two threads of one Project hold the
     * same authority, so the request's authority alone cannot tell their pages
     * apart; a caller that acts for a thread (the agent tool) names it and the
     * context must be that thread's. The person's pane names no thread: it
     * acts in the window, on a context it holds the id of.
     */
    readonly threadId?: BrowserThreadId;
    readonly request: BrowserActionRequest;
    /**
     * Who asked. A screenshot is kept as a thread capture only when the caller
     * names the agent tool or the person's pane; an unnamed caller keeps none.
     */
    readonly capturedBy?: BrowserCaptureTaker;
    /** Who took a person's capture, as the route resolved them; the capture is journaled as theirs. */
    readonly capturedByActor?: EventActor;
    /** Who asked for the action, as the route resolved them. */
    readonly actor?: EventActor;
    /** Trusted caller attribution for admission/idle only; never keeps a capture. */
    readonly activityBy?: BrowserCaptureTaker;
    /**
     * For an upload: the absolute paths of the files the request names, as the
     * agent tool resolved them inside the thread's workspace after the person
     * approved. Nothing else supplies a path to a runtime.
     */
    readonly uploadFiles?: ReadonlyArray<string>;
    /** Host-issued transfer revocation; wire commands cannot supply it. */
    readonly uploadSignal?: AbortSignal;
    readonly uploadIsCurrent?: () => boolean;
    /**
     * Deletes the copies `uploadFiles` names. The service owns it from here:
     * a page reads an attached file when its form is sent, often in a later
     * action, so the copies stay until the context closes.
     */
    readonly releaseUpload?: () => Promise<void>;
    /**
     * Refuse an action whose expected revision is out of date as `stale`,
     * rather than answering with the page unchanged. The agent tool asks for
     * this; the person's pane does not.
     */
    readonly refuseStaleRevision?: boolean;
    /**
     * Set by the agent tool when this turn may have downloads held for it. The
     * runtime holds them only if the person's switch is also on, or the turn
     * runs at Full access.
     */
    readonly holdDownloads?: boolean;
    /** Set by the agent tool for a turn at Full access; no route can name it. */
    readonly fullAccess?: true;
    /**
     * Set only by the Work and Code agent tools, for their own calls: this call
     * takes back a page the person took over. A replayed flow step, a terminal
     * grant and a route never set it, so their calls keep waiting for Hand back.
     */
    readonly takesBack?: true;
    /**
     * Set only by the action route, for a window of this computer: the person
     * typed the address. A `navigate` so marked is their browsing, as a link
     * they click on the page is, and the desktop Browser follows its redirects
     * to a site only their view shows. The typed site itself joins this
     * page's approved origins, and no other page's, so the agent may then act
     * there (maintainer decision, 2026-12-04); a site a redirect reaches is
     * never added, and the agent stays off it.
     */
    readonly startedBy?: "person";
    /**
     * Set only by the action route, for a relayed action: a window of this
     * computer, or the paired device it came from, and whether that device is
     * the host's person (paired by them at Full). On a headless page a device
     * holds, a window's action takes the page back and another device that is
     * the person takes it over; any other device's action is refused while
     * the hold lasts, since a phone or web client never exceeds what the
     * person allowed on the host.
     */
    readonly relayedBy?:
      | { readonly kind: "local-window" }
      | { readonly kind: "device"; readonly deviceId: string; readonly asPerson: boolean };
  }): Promise<BrowserAutomationSnapshot> {
    const owned = this.#contexts.get(input.request.contextId);
    const foreign =
      owned !== undefined &&
      (owned.windowId !== input.windowId ||
        (input.threadId !== undefined && String(owned.threadId) !== String(input.threadId)));
    if (owned === undefined || foreign) {
      if (input.releaseUpload !== undefined) void input.releaseUpload().catch(() => undefined);
    }
    if (owned === undefined) {
      throw new Error("Browser context is stale or unknown.");
    }
    if (owned.windowId !== input.windowId) {
      return failedSnapshot(
        owned.threadId,
        { category: "unauthorized", message: "Browser context belongs to another window." },
        "failed",
      );
    }
    if (foreign) {
      // Name the caller's thread, never the page's: the refusal discloses
      // nothing about the thread that owns the context.
      return failedSnapshot(
        input.threadId ?? owned.threadId,
        { category: "unauthorized", message: "Browser context is not owned by this thread." },
        "failed",
      );
    }
    const heldBy = this.#pairedLeases.get(owned.record.contextId);
    if (
      heldBy !== undefined &&
      input.relayedBy !== undefined &&
      owned.record.presentation !== "native-live"
    ) {
      // A native page's own input gate reclaims it; a headless page has none,
      // so the window's relayed action is the person taking the page back.
      if (input.relayedBy.kind === "local-window") {
        this.#reclaimPairedLease(owned.record.contextId, "this-computer");
      } else if (input.relayedBy.deviceId !== heldBy.deviceId) {
        if (!input.relayedBy.asPerson) {
          if (input.releaseUpload !== undefined) void input.releaseUpload().catch(() => undefined);
          // Answer the caller alone: the refusal is not the page's failure.
          return failedSnapshot(
            owned.threadId,
            {
              category: "unavailable",
              message: "Another paired device holds this page, so this action did not run.",
            },
            owned.status,
          );
        }
        this.#reclaimPairedLease(owned.record.contextId, "another-device");
      }
    }
    let releaseUpload = input.releaseUpload;
    if (
      input.request.kind === "upload" &&
      input.uploadFiles !== undefined &&
      input.releaseUpload !== undefined &&
      input.uploadSignal !== undefined &&
      input.uploadIsCurrent !== undefined
    ) {
      const signal = input.uploadSignal;
      const current = input.uploadIsCurrent;
      const admissions =
        this.#uploadAdmissions.get(owned.record.contextId) ?? new Set<() => boolean>();
      admissions.add(current);
      this.#uploadAdmissions.set(owned.record.contextId, admissions);
      const revoked = () => this.#revokeAuthority(owned);
      signal.addEventListener("abort", revoked, { once: true });
      const release = releaseUpload;
      releaseUpload = async () => {
        signal.removeEventListener("abort", revoked);
        admissions.delete(current);
        if (admissions.size === 0) this.#uploadAdmissions.delete(owned.record.contextId);
        await release?.();
      };
      if (signal.aborted || !current()) revoked();
    }
    const credentialEpoch = owned.credentialEpoch;
    const byAgent = (input.activityBy ?? input.capturedBy) === "agent";
    if (byAgent) owned.agentActions += 1;
    try {
      const answered = await this.#queueAction(owned, async () => {
        if (byAgent && !this.#flowRunAllows(owned.threadId, input.flowRun, true)) {
          await input.releaseUpload?.();
          return this.#failure(
            owned,
            {
              category: "unavailable",
              message: "A reviewed flow owns this task's Browser, or its authority changed.",
            },
            owned.status,
          );
        }
        // Read before the action: it may replace the snapshot the ref names.
        const element = this.#elementOf(owned, input.request);
        const before = {
          url: owned.observation?.url,
          title: owned.observation?.title,
          contentHash: owned.contentHash,
        };
        if (owned.credentialFill !== undefined || credentialEpoch !== owned.credentialEpoch)
          return this.#failure(
            owned,
            {
              category: "unavailable",
              message: "The login fill holds Browser actions and observations.",
            },
            owned.status,
          );
        const result = await this.#actOwned(owned, input);
        // Starting and stopping a recording are not steps of the check: the
        // recording is a capture, and the proof shows it after the steps it
        // covered, as it shows a screenshot no step names.
        if (input.capturedBy === "agent" && !RECORDING_ACTIONS.has(input.request.kind)) {
          this.#recordStep(owned, input.request, element, before, result);
        }
        return result;
      });
      return byAgent ? this.#withPersonNotice(owned, answered) : answered;
    } finally {
      if (byAgent) {
        this.#agentActionEnded(owned);
      }
      if (releaseUpload !== undefined) this.#keepUpload(owned, releaseUpload);
    }
  }

  /**
   * Non-consuming preflight for `type-secret`: validates context state,
   * authority, observation revision, approved origin, ref freshness, and
   * editable target without typing or spending the secret handle.
   */
  async inspectSecretTarget(input: {
    readonly windowId: WindowId;
    readonly threadId: BrowserThreadId;
    readonly contextId: BrowserContextId;
    readonly ref?: string;
    readonly selector?: string;
    readonly expectedOrigin?: string;
    readonly requireCredentialField?: boolean;
    readonly expectedObservationRevision?: number;
    readonly signal?: AbortSignal;
  }): Promise<
    | { readonly status: "ready" }
    | {
        readonly status: "refused";
        readonly reason:
          | "unauthorized"
          | "unavailable"
          | "stale-target"
          | "not-editable"
          | "not-found"
          | "unapproved-page"
          | "cancelled";
        readonly message: string;
      }
  > {
    if (input.signal?.aborted) {
      return {
        status: "refused",
        reason: "cancelled",
        message: "Typing the secret was cancelled.",
      };
    }
    const owned = this.#contexts.get(input.contextId);
    if (owned === undefined) {
      return {
        status: "refused",
        reason: "unavailable",
        message: "Browser context is stale or unknown.",
      };
    }
    if (owned.windowId !== input.windowId || String(owned.threadId) !== String(input.threadId)) {
      return {
        status: "refused",
        reason: "unauthorized",
        message: "Browser context is not owned by this thread.",
      };
    }
    if (this.#runtime.typeSecret === undefined) {
      return {
        status: "refused",
        reason: "unavailable",
        message: "Typing a thread secret is unavailable in this Browser runtime.",
      };
    }
    const credentialEpoch = owned.credentialEpoch;
    return this.#queueAction(owned, async () => {
      const prepared = await this.#prepareSecretTarget(owned, credentialEpoch, input, false);
      if (prepared.status !== "ready") return prepared;
      if (this.#runtime.inspectSecretTarget === undefined) {
        return { status: "ready" as const };
      }
      return this.#runtime.inspectSecretTarget(
        owned.record.contextId,
        {
          target: prepared.target,
          ...(prepared.expected === undefined ? {} : { expected: prepared.expected }),
          ...(input.expectedOrigin === undefined ? {} : { expectedOrigin: input.expectedOrigin }),
          ...(input.requireCredentialField === undefined
            ? {}
            : { requireCredentialField: input.requireCredentialField }),
        },
        prepared.combinedSignal,
      );
    });
  }

  /**
   * Type a redeemed thread secret into one verified editable field on this
   * thread's active page. Never journals the value, records a step, captures a
   * screenshot, or returns page text.
   */
  async typeSecret(input: {
    readonly windowId: WindowId;
    readonly threadId: BrowserThreadId;
    readonly contextId: BrowserContextId;
    readonly ref?: string;
    readonly selector?: string;
    readonly value: string;
    readonly clear?: boolean;
    readonly expectedOrigin?: string;
    readonly requireCredentialField?: boolean;
    readonly expectedObservationRevision?: number;
    readonly takesBack?: true;
    readonly admit?: () => boolean;
    readonly signal?: AbortSignal;
  }): Promise<
    | {
        readonly status: "typed";
        readonly url?: string;
        readonly title?: string;
        readonly observationRevision?: number;
      }
    | {
        readonly status: "refused";
        readonly reason:
          | "unauthorized"
          | "unavailable"
          | "stale-target"
          | "not-editable"
          | "not-found"
          | "unapproved-page"
          | "approval-required"
          | "cancelled";
        readonly message: string;
      }
  > {
    if (input.signal?.aborted) {
      return {
        status: "refused",
        reason: "cancelled",
        message: "Typing the secret was cancelled.",
      };
    }
    const owned = this.#contexts.get(input.contextId);
    if (owned === undefined) {
      return {
        status: "refused",
        reason: "unavailable",
        message: "Browser context is stale or unknown.",
      };
    }
    if (owned.windowId !== input.windowId || String(owned.threadId) !== String(input.threadId)) {
      return {
        status: "refused",
        reason: "unauthorized",
        message: "Browser context is not owned by this thread.",
      };
    }
    if (this.#runtime.typeSecret === undefined) {
      return {
        status: "refused",
        reason: "unavailable",
        message: "Typing a thread secret is unavailable in this Browser runtime.",
      };
    }
    const credentialEpoch = owned.credentialEpoch;
    owned.agentActions += 1;
    try {
      return await this.#queueAction(owned, async () => {
        const prepared = await this.#prepareSecretTarget(owned, credentialEpoch, input, true);
        if (prepared.status !== "ready") return prepared;
        if (input.admit !== undefined && !input.admit()) {
          return {
            status: "refused" as const,
            reason: "approval-required" as const,
            message: "Approval rules changed before typing the secret.",
          };
        }
        if (this.#runtime.typeSecret === undefined) {
          return {
            status: "refused" as const,
            reason: "unavailable" as const,
            message: "Typing a thread secret is unavailable in this Browser runtime.",
          };
        }
        const result = await this.#runtime.typeSecret(
          owned.record.contextId,
          {
            target: prepared.target,
            value: input.value,
            ...(input.clear === undefined ? {} : { clear: input.clear }),
            ...(prepared.expected === undefined ? {} : { expected: prepared.expected }),
            ...(input.expectedOrigin === undefined ? {} : { expectedOrigin: input.expectedOrigin }),
            ...(input.requireCredentialField === undefined
              ? {}
              : { requireCredentialField: input.requireCredentialField }),
          },
          prepared.combinedSignal,
        );
        if (result.status !== "typed") return result;
        owned.lastActivityAt = this.#now();
        this.#scheduleExpiry(owned);
        return {
          status: "typed" as const,
          ...(result.url === undefined ? {} : { url: result.url }),
          ...(result.title === undefined ? {} : { title: result.title }),
          ...(owned.observation?.revision === undefined
            ? {}
            : { observationRevision: owned.observation.revision }),
        };
      });
    } finally {
      this.#agentActionEnded(owned);
    }
  }

  async #prepareSecretTarget(
    owned: OwnedContext,
    credentialEpoch: number,
    input: {
      readonly ref?: string;
      readonly selector?: string;
      readonly expectedOrigin?: string;
      readonly expectedObservationRevision?: number;
      readonly takesBack?: true;
      readonly signal?: AbortSignal;
    },
    allowTakeBack: boolean,
  ): Promise<
    | {
        readonly status: "ready";
        readonly target: string;
        readonly expected?: { readonly role: string; readonly name: string; readonly url: string };
        readonly combinedSignal: AbortSignal;
      }
    | {
        readonly status: "refused";
        readonly reason:
          | "unauthorized"
          | "unavailable"
          | "stale-target"
          | "not-found"
          | "unapproved-page"
          | "cancelled";
        readonly message: string;
      }
  > {
    if (input.signal?.aborted) {
      return {
        status: "refused",
        reason: "cancelled",
        message: "Typing the secret was cancelled.",
      };
    }
    if (!this.#flowRunAllows(owned.threadId, undefined, true)) {
      return {
        status: "refused",
        reason: "unavailable",
        message: "A reviewed flow owns this task's Browser, or its authority changed.",
      };
    }
    if (owned.credentialFill !== undefined || credentialEpoch !== owned.credentialEpoch) {
      return {
        status: "refused",
        reason: "unavailable",
        message: "The login fill holds Browser actions and observations.",
      };
    }
    if (owned.abort.signal.aborted || owned.record.state !== "active") {
      return {
        status: "refused",
        reason: "unavailable",
        message: "The browser context is no longer active.",
      };
    }
    if (allowTakeBack && input.takesBack === true && owned.waitingForPerson === "take-over") {
      this.#takeBack(owned);
    }
    if (owned.waitingForPerson !== undefined) {
      return {
        status: "refused",
        reason: "unavailable",
        message: "The page is waiting for the person, so this call did not run.",
      };
    }
    const granted = this.#authority.resolve(owned.threadId, modeOf(owned.action.authority));
    if (
      !this.#authority.canAccessWindow(
        owned.windowId,
        owned.threadId,
        modeOf(owned.action.authority),
      ) ||
      granted === undefined ||
      authorizeToolAction(owned.action, granted).kind !== "allowed"
    ) {
      owned.abort.abort();
      await this.#destroy(owned, "authority-revoked", "interrupted");
      return {
        status: "refused",
        reason: "unauthorized",
        message: "Browser action authority is no longer active.",
      };
    }
    if (this.#expired(owned)) {
      await this.#expireContext(owned);
      return {
        status: "refused",
        reason: "unavailable",
        message: "The browser context expired.",
      };
    }
    if (
      input.expectedObservationRevision !== undefined &&
      input.expectedObservationRevision !== owned.observation?.revision
    ) {
      return {
        status: "refused",
        reason: "stale-target",
        message: `The page changed since revision ${String(input.expectedObservationRevision)}; read it again before acting.`,
      };
    }
    if (owned.personInputs > owned.snapshotPersonInputs) {
      return {
        status: "refused",
        reason: "stale-target",
        message: personUsedPageFailure.message,
      };
    }
    if (
      input.expectedOrigin !== undefined &&
      owned.observation?.url !== undefined &&
      originOfUrl(owned.observation.url) !== input.expectedOrigin
    ) {
      return {
        status: "refused",
        reason: "unapproved-page",
        message: "The page moved to another site before typing the secret.",
      };
    }
    let target: string;
    let expected:
      | { readonly role: string; readonly name: string; readonly url: string }
      | undefined;
    if (input.ref !== undefined) {
      const entry = owned.refs?.byRef.get(input.ref);
      if (entry === undefined) {
        return {
          status: "refused",
          reason: "stale-target",
          message: staleRefFailure.message,
        };
      }
      target = entry.selector;
      expected = {
        role: entry.role,
        name: entry.name,
        url: owned.refs?.url ?? "about:blank",
      };
    } else if (input.selector !== undefined) {
      target = input.selector;
    } else {
      return {
        status: "refused",
        reason: "not-found",
        message: "type-secret requires a ref or selector.",
      };
    }
    const combinedSignal =
      input.signal === undefined
        ? owned.abort.signal
        : AbortSignal.any([owned.abort.signal, input.signal]);
    return {
      status: "ready",
      target,
      ...(expected === undefined ? {} : { expected }),
      combinedSignal,
    };
  }

  /**
   * Hold an upload's copies for as long as its context lives, so a later
   * action can still send the form they were attached to. A context that is
   * already closing releases them at once; past the bound, the oldest go.
   */
  #keepUpload(owned: OwnedContext, release: () => Promise<void>): void {
    const contextId = owned.record.contextId;
    if (owned.record.state !== "active" || !this.#contexts.has(contextId)) {
      void release().catch(() => undefined);
      return;
    }
    const kept = this.#stagedUploads.get(contextId) ?? [];
    kept.push(release);
    while (kept.length > MAX_STAGED_UPLOADS)
      void kept
        .shift()?.()
        .catch(() => undefined);
    this.#stagedUploads.set(contextId, kept);
  }

  #releaseUploads(contextId: BrowserContextId): void {
    const kept = this.#stagedUploads.get(contextId);
    this.#stagedUploads.delete(contextId);
    for (const release of kept ?? []) void release().catch(() => undefined);
  }

  async #actOwned(
    owned: OwnedContext,
    input: {
      readonly windowId: WindowId;
      readonly flowRun?: BrowserFlowCustody;
      readonly request: BrowserActionRequest;
      readonly capturedBy?: BrowserCaptureTaker;
      readonly capturedByActor?: EventActor;
      readonly actor?: EventActor;
      readonly activityBy?: BrowserCaptureTaker;
      readonly uploadFiles?: ReadonlyArray<string>;
      readonly refuseStaleRevision?: boolean;
      readonly holdDownloads?: boolean;
      readonly fullAccess?: true;
      readonly takesBack?: true;
      readonly startedBy?: "person";
    },
  ): Promise<BrowserAutomationSnapshot> {
    const activityBy = input.activityBy ?? input.capturedBy;
    // Never an agent's call or a flow's, whatever else the caller passed.
    const personNavigation =
      input.startedBy === "person" &&
      input.request.kind === "navigate" &&
      activityBy !== "agent" &&
      input.flowRun === undefined;
    if (owned.abort.signal.aborted || owned.record.state !== "active") {
      return this.#failure(
        owned,
        { category: "interrupted", message: "The browser context is no longer active." },
        "interrupted",
      );
    }
    // Check again after queueing, before taking a page back. Only the agent
    // tool asks for the approvals a page-declared action may need.
    if (isBrowserPageTool(input.request.kind)) {
      if (input.capturedBy !== "agent" || !this.pageToolsEnabled()) {
        return failedSnapshot(
          owned.threadId,
          {
            category: "policy-denied",
            message:
              input.capturedBy !== "agent"
                ? "Only the agent's own call reads or calls the tools a page declares."
                : "Browser page tools are off in Settings › Experimental.",
          },
          "failed",
        );
      }
    }
    // The tool checked the hold before it queued this call, but the person may
    // have taken the page while it waited behind another action. Checked again
    // here, after dequeuing: the agent tool's own call takes back a page the
    // person took over, and any other hold, or another caller, is refused.
    // A reviewed flow run holds the page under its own custody and waits for
    // the person, whoever's port carried its step.
    if (
      input.takesBack === true &&
      input.flowRun === undefined &&
      owned.waitingForPerson === "take-over"
    ) {
      this.#takeBack(owned);
    }
    // A hand-off already ended this recording; its stop is answered without
    // the page, which may still be the person's.
    if (
      input.request.kind === "record-stop" &&
      activityBy === "agent" &&
      owned.agentRecording?.handOff !== undefined
    ) {
      const answered = await this.#stopHandedOffRecording(owned, input);
      if (answered !== undefined) return answered;
    }
    // The agent's stop of a recording that is not running, because the
    // person's replaced it, is answered with why even while the page is
    // theirs, as a hand-off's is.
    if (input.request.kind === "record-stop" && input.capturedBy === "agent") {
      const settled = this.#arbitrateRecording(owned, input.request, input.capturedBy);
      if (settled !== undefined) return settled;
    }
    if (activityBy === "agent" && owned.waitingForPerson !== undefined) {
      return this.#failure(
        owned,
        {
          category: "unavailable",
          message:
            owned.waitingForPerson === "take-over"
              ? "The person took over the page, so this call did not run."
              : "The page is waiting for the person, so this call did not run.",
        },
        owned.status,
      );
    }
    const granted = this.#authority.resolve(owned.threadId, modeOf(owned.action.authority));
    if (
      !this.#authority.canAccessWindow(
        owned.windowId,
        owned.threadId,
        modeOf(owned.action.authority),
      ) ||
      granted === undefined ||
      authorizeToolAction(owned.action, granted).kind !== "allowed"
    ) {
      owned.abort.abort();
      await this.#destroy(owned, "authority-revoked", "interrupted");
      return failedSnapshot(
        owned.threadId,
        { category: "unauthorized", message: "Browser action authority is no longer active." },
        "failed",
      );
    }
    if (
      input.request.actionId !== owned.record.actionId ||
      input.request.correlationId !== owned.record.correlationId ||
      !sameToolActionAuthority(input.request.authority, owned.record.authority)
    ) {
      return failedSnapshot(
        owned.threadId,
        { category: "unauthorized", message: "Browser action does not own this context." },
        "failed",
      );
    }
    if (this.#expired(owned)) {
      await this.#expireContext(owned);
      return expiredSnapshot(owned.threadId, owned.record);
    }
    if (
      input.request.expectedObservationRevision !== undefined &&
      input.request.expectedObservationRevision !== owned.observation?.revision
    ) {
      // The pane re-polls and tries again; the agent is told, so a batch
      // stops instead of carrying on as if the skipped step had run.
      if (input.refuseStaleRevision !== true) return snapshot(owned);
      return this.#failure(
        owned,
        {
          category: "stale",
          message: `The page changed since revision ${String(input.request.expectedObservationRevision)}; read it again before acting.`,
        },
        owned.status,
      );
    }
    // The person used the page since the agent last looked, so a key or click
    // could land in a field they are typing in, and a ref may name an element
    // that moved. The action in flight when they started finished; this one
    // does not run until the agent has read the page again. After a hand-back
    // the agent is answered with that reading instead of an error.
    if (
      activityBy === "agent" &&
      PERSON_GUARDED_ACTIONS.has(input.request.kind) &&
      owned.personInputs > owned.snapshotPersonInputs
    ) {
      if (owned.handedBack) {
        const { actionId, contextId, correlationId, authority } = input.request;
        const fresh = await this.#actOwned(owned, {
          ...input,
          request: { actionId, contextId, correlationId, authority, kind: "snapshot" },
        });
        // Said in the answer, so the agent knows its call did not run.
        owned.announcedPersonInputs = owned.personInputs;
        return fresh.failure === undefined ? { ...fresh, personUsedPage: "handed-back" } : fresh;
      }
      return this.#failure(owned, personUsedPageFailure, owned.status);
    }
    const inputsAtStart = owned.personInputs;
    if (input.request.kind === "wait") {
      const waitDecision = decideBrowserWaitLimit({
        timeoutMs: input.request.waitFor?.timeoutMs,
        strict: this.#strict(String(owned.threadId)),
        limitMs: this.#waitLimitMs(),
      });
      if (waitDecision.status === "refused") {
        return this.#failure(
          owned,
          { category: "policy-denied", message: waitDecision.message },
          "failed",
        );
      }
    }
    const resolved = this.#resolveRef(owned, input.request);
    if (resolved.kind === "refused") return this.#failure(owned, resolved.failure, "failed");
    // An upload reads files off this computer, so only the agent tool, which
    // resolved them inside the thread's workspace and asked the person, can
    // hand them over. A route's request names no file a runtime would read.
    if (input.request.kind === "upload" && input.uploadFiles === undefined) {
      return this.#failure(
        owned,
        { category: "policy-denied", message: "An upload needs the agent's approved files." },
        "failed",
      );
    }
    // A recording happens because the agent tool asked for one around a call
    // of its own, or the person pressed Record through the capture route. The
    // ordinary action route names no one, so it never records.
    if (
      RECORDING_ACTIONS.has(input.request.kind) &&
      input.capturedBy !== "agent" &&
      input.capturedBy !== "person"
    ) {
      return this.#failure(
        owned,
        { category: "policy-denied", message: "Only the agent's own call can record the page." },
        "failed",
      );
    }
    if (RECORDING_ACTIONS.has(input.request.kind)) {
      const settled = this.#arbitrateRecording(owned, input.request, input.capturedBy);
      if (settled !== undefined) return settled;
    }
    // An address the person typed loads in this page: its site joins this
    // page's own allowed sites, and no other page's (maintainer decision,
    // 2026-12-04). Only a person navigation reaches here, after the page's
    // window, thread and authority were checked above; a redirect's final site
    // is the runtime's to report and is never added.
    let typedSitePolicy: BrowserContextPolicy | undefined;
    if (personNavigation && input.request.target !== undefined) {
      // Only the headless Browser relaxes certificate checks, and for the
      // whole page; a page whose Browser is not known is treated as headless.
      const admission = admitTypedSite(
        owned.record.policy,
        input.request.target,
        owned.record.policy.acceptsLocalCertificate === true &&
          owned.record.presentation !== "native-live",
      );
      if (admission.kind === "refused") {
        return this.#failure(
          owned,
          {
            category: "policy-denied",
            message:
              "This page accepts a local server's own certificate, so it holds that one site. The address was not opened.",
          },
          "failed",
        );
      }
      if (admission.kind === "admitted") typedSitePolicy = admission.policy;
    }
    const decision = evaluateBrowserAction(
      resolved.request,
      typedSitePolicy === undefined ? owned.record : { ...owned.record, policy: typedSitePolicy },
      granted,
    );
    if (decision.kind === "denied") {
      return this.#failure(
        owned,
        (input.request.kind === "navigate" || input.request.kind === "tab-open") &&
          input.request.target !== undefined &&
          !originAllowed(input.request.target, owned.record.policy.allowedOrigins)
          ? browserOriginRefusal()
          : { category: "policy-denied", message: decision.reason },
        "failed",
      );
    }
    if (
      (input.request.kind === "type" || input.request.kind === "press") &&
      owned.record.policy.credentialFieldProtection
    ) {
      try {
        const inspected = await waitForBrowserRuntime(
          this.#runtime.inspectTarget(
            owned.record.contextId,
            resolved.request.target ?? ":focus",
            owned.abort.signal,
          ),
          owned.abort.signal,
        );
        if (inspected.kind === "interrupted") return this.#interruptedAction(owned);
        if (this.#expired(owned)) {
          void this.#expireContext(owned);
          return snapshot(owned);
        }
        if (!this.#authorityIsActive(owned)) {
          this.#revokeAuthority(owned);
          return snapshot(owned);
        }
        if (inspected.value.sensitive) {
          return this.#failure(
            owned,
            {
              category: "credential-protected",
              message: "Octant will not type into a sensitive or credential field.",
            },
            "failed",
          );
        }
      } catch {
        return this.#failure(
          owned,
          { category: "failed", message: "Target inspection failed." },
          "failed",
        );
      }
    }
    if (activityBy === "agent" && !this.#flowRunAllows(owned.threadId, input.flowRun, true))
      return this.#failure(
        owned,
        {
          category: "stale",
          message: "Browser flow authority changed before dispatch; this call did not run.",
        },
        owned.status,
      );
    const meaningful = activityBy !== undefined || PERSON_PAGE_ACTIONS.has(input.request.kind);
    if (meaningful && !this.#renewActivity(owned, activityBy !== "agent")) return snapshot(owned);
    if (meaningful) this.#keepThroughWait(owned, resolved.request);
    let sitesBeforeTyping: BrowserContextPolicy | undefined;
    let startingRecording: AgentRecording | undefined;
    let stoppingRecording: AgentRecording | undefined;
    let pendingRecording: OwnedContext["recording"];
    const forgetFailedStart = () => {
      if (startingRecording !== undefined && owned.agentRecording === startingRecording)
        owned.agentRecording = undefined;
      // An end reported, or a hand-off, while the start was awaited replaced
      // the pending recording with an ended copy of it: that copy goes too.
      if (
        pendingRecording !== undefined &&
        owned.recording?.by === pendingRecording.by &&
        owned.recording.startedAt === pendingRecording.startedAt
      )
        owned.recording = undefined;
    };
    try {
      const credentialEpoch = owned.credentialEpoch;
      if (owned.credentialFill !== undefined)
        return this.#failure(
          owned,
          {
            category: "unavailable",
            message: "The login fill holds Browser actions and observations.",
          },
          owned.status,
        );
      // The typed site joins the page only as the navigation reaches the
      // Browser, which adds the same site when it sees the person's mark; a
      // call refused before this point leaves the page's sites as they were,
      // and so does a Browser that fails before it took the site (below).
      if (typedSitePolicy !== undefined) {
        sitesBeforeTyping = owned.record.policy;
        owned.record = { ...owned.record, policy: typedSitePolicy };
      }
      const agentRecording = owned.agentRecording;
      if (
        input.request.kind === "record-start" &&
        input.capturedBy === "person" &&
        agentRecording?.handOff?.finished === undefined &&
        (agentRecording !== undefined || owned.recording?.by === "agent")
      ) {
        // No second screencast on a page: the agent's recording ends here,
        // once nothing can refuse the person's start, and nothing of it is
        // kept. One a hand-off already ended, whose stop the agent has not
        // had answered, says so; one whose video the hand-off finished is
        // left for the agent's stop to keep (the branch does not run).
        // Forgetting the agent's recording also keeps the hand-back from
        // stopping the person's in its place.
        owned.agentRecordingNotKept =
          agentRecording?.stopWhenHandedBack === true
            ? undefined
            : agentRecording?.handOff !== undefined
              ? "handed-to-person"
              : "person-started-recording";
        owned.recording = undefined;
        owned.agentRecording = undefined;
        owned.recordingFramesUnchecked = false;
        await this.#runtime
          .act(
            owned.record.contextId,
            { ...input.request, kind: "record-stop" },
            owned.abort.signal,
          )
          .catch(() => undefined);
      }
      const { files: _named, ...action } = resolved.request;
      // Known as running before the runtime is asked, so a hand-off while it
      // starts still ends it; forgotten again if the start fails.
      if (input.request.kind === "record-start" && input.capturedBy === "agent") {
        startingRecording = {};
        owned.agentRecording = startingRecording;
      }
      if (input.request.kind === "record-stop" && input.capturedBy === "agent") {
        stoppingRecording = owned.agentRecording;
        owned.agentRecording = undefined;
      }
      // The page's recording is known before the runtime is asked, under the
      // id its start carries: a report that it ended which arrives while the
      // start is awaited marks it, and a second start, the agent's or the
      // person's, finds it already running. Forgotten if the start fails.
      if (
        input.request.kind === "record-start" &&
        (input.capturedBy === "agent" || input.capturedBy === "person")
      ) {
        pendingRecording = { by: input.capturedBy, startedAt: this.#clock() };
        owned.recording = pendingRecording;
      }
      const effect = await waitForBrowserRuntime(
        this.#runtime.act(
          owned.record.contextId,
          {
            ...action,
            ...(resolved.expected === undefined ? {} : { expected: resolved.expected }),
            ...(resolved.destinationExpected === undefined
              ? {}
              : { destinationExpected: resolved.destinationExpected }),
            // Only the files the agent tool resolved and the person approved.
            ...(input.request.kind === "upload" && input.uploadFiles !== undefined
              ? { files: input.uploadFiles }
              : {}),
            // Only an agent action, and below Full access only while the
            // person's switch is on.
            ...(input.holdDownloads === true &&
            input.capturedBy === "agent" &&
            (input.fullAccess === true || this.#agentDownloadsEnabled())
              ? { downloads: "hold" as const, downloadLimits: this.#transferLimits() }
              : {}),
            ...(personNavigation ? { startedBy: "person" as const } : {}),
            // Under Strict each frame of a recording is checked; outside it
            // every frame of the recorded tab is kept.
            ...(input.request.kind === "record-start"
              ? {
                  recording: this.#recordingStart(owned),
                }
              : {}),
          },
          owned.abort.signal,
        ),
        owned.abort.signal,
      );
      if (effect.kind === "interrupted") {
        forgetFailedStart();
        return this.#interruptedAction(owned);
      }
      const observed = effect.value;
      if (input.request.kind === "record-stop") owned.recording = undefined;
      if (activityBy === "agent" && !this.#flowRunAllows(owned.threadId, input.flowRun, true))
        return this.#failure(
          owned,
          {
            category: "stale",
            message:
              "Browser flow authority changed after dispatch; its observation was withheld and the operation may have acted.",
          },
          owned.status,
        );
      if (owned.record.state === "active" && this.#expired(owned)) {
        await this.#expireContext(owned);
        return snapshot(owned);
      }
      if (owned.credentialFill !== undefined || credentialEpoch !== owned.credentialEpoch)
        return this.#failure(
          owned,
          {
            category: "unavailable",
            message: "The login fill withheld an overlapping observation.",
          },
          owned.status,
        );
      if (owned.abort.signal.aborted || owned.record.state !== "active") {
        return this.#failure(
          owned,
          { category: "interrupted", message: "The browser action was interrupted." },
          "interrupted",
        );
      }
      if (!this.#authorityIsActive(owned)) {
        await this.#destroy(owned, "authority-revoked", "interrupted");
        return failedSnapshot(
          owned.threadId,
          { category: "unauthorized", message: "Browser action authority was revoked." },
          "interrupted",
        );
      }
      // A runtime that cannot audit (an older desktop app's Browser) answers
      // the action without one; that is a refusal, not a clean page.
      if (input.request.kind === "audit" && observed.audit === undefined) {
        return this.#failure(
          owned,
          { category: "unavailable", message: "This Browser cannot audit pages." },
          owned.status,
        );
      }
      // The declaration is the page's word: it is bounded here, whichever
      // Browser read it, and a reading of the wrong shape reads as none.
      const pageTools =
        input.request.kind === "page-tools" ? boundBrowserPageTools(observed.pageTools) : undefined;
      if (input.request.kind === "page-tools" && pageTools === undefined) {
        return this.#failure(
          owned,
          {
            category: "unavailable",
            message: "This Browser cannot read the tools a page declares.",
          },
          owned.status,
        );
      }
      const pageToolCall = observed.pageToolCall;
      if (input.request.kind === "page-tool-call") {
        if (pageToolCall?.mode !== "call" || input.request.pageTool === undefined) {
          return this.#failure(
            owned,
            {
              category: "unavailable",
              message: "This Browser cannot call the tools a page declares.",
            },
            owned.status,
          );
        }
        if (pageToolCall.status === "refused") {
          return this.#failure(
            owned,
            pageToolCall.reason === "credential-field"
              ? {
                  category: "credential-protected",
                  message: "Octant will not call a page tool whose form holds a credential field.",
                }
              : {
                  category: "failed",
                  message: `The page tool call did not run: ${pageToolCall.reason}.`,
                },
            "failed",
          );
        }
      }
      // The desktop Browser answers the person's own navigation with nothing
      // of a page that ended outside the approved origins. Compared as a
      // page, that reads as a blank one holding a credential field.
      const change =
        personNavigation && observed.url === undefined
          ? "The person took this page to a site outside its approved origins. Nothing of that page was read."
          : describeChange(
              input.request.kind,
              {
                url: owned.observation?.url,
                title: owned.observation?.title,
                contentHash: owned.contentHash,
              },
              observed,
            );
      const observation: BrowserObservation = {
        contextId: owned.record.contextId,
        actionId: owned.record.actionId,
        correlationId: owned.record.correlationId,
        authority: owned.record.authority,
        ...(observed.url === undefined ? {} : { url: observed.url }),
        ...(observed.title === undefined ? {} : { title: observed.title }),
        ...(observed.contentHash === undefined ? {} : { contentHash: observed.contentHash }),
        ...(observed.extractedText === undefined ? {} : { extractedText: observed.extractedText }),
        ...(observed.snapshot === undefined ? {} : { snapshot: observed.snapshot }),
        ...(change === undefined ? {} : { change }),
        ...(observed.screenshotDataUrl === undefined
          ? {}
          : { screenshotDataUrl: observed.screenshotDataUrl }),
        ...(observed.viewport === undefined ? {} : { viewport: observed.viewport }),
        ...(observed.emulation === undefined ? {} : { emulation: observed.emulation }),
        ...(observed.tabs === undefined ? {} : { tabs: observed.tabs }),
        ...(observed.dialogs === undefined || observed.dialogs.length === 0
          ? {}
          : { dialogs: observed.dialogs.slice(0, 8) }),
        ...(observed.downloads === undefined || observed.downloads.length === 0
          ? {}
          : { downloads: this.#noteDownloads(owned, observed.downloads) }),
        // Only the observe-diagnostics action collects these, and it reports
        // them as absent rather than empty when the runtime did not supply
        // them: an empty array would claim the page logged nothing, which is a
        // different statement from the runtime not being asked to look.
        ...(observed.consoleErrors === undefined ? {} : { consoleErrors: observed.consoleErrors }),
        ...(observed.failedRequests === undefined
          ? {}
          : { failedRequests: observed.failedRequests }),
        ...(observed.consoleWarnings === undefined
          ? {}
          : { consoleWarnings: observed.consoleWarnings }),
        ...(observed.httpErrors === undefined ? {} : { httpErrors: observed.httpErrors }),
        ...(observed.diagnosticsCursor === undefined
          ? {}
          : { diagnosticsCursor: observed.diagnosticsCursor }),
        // Shaped here, so both Browsers answer with the same bounds and words,
        // and a finding is named by the ref the latest snapshot of this page
        // gave its element.
        ...(observed.audit === undefined
          ? {}
          : {
              audit: browserPageAuditResult(
                observed.audit,
                new Map(
                  owned.refs !== undefined && owned.refs.url === observed.url
                    ? [...owned.refs.byRef.values()].map((entry) => [entry.selector, entry.ref])
                    : [],
                ),
              ),
            }),
        ...(pageTools === undefined ? {} : { pageTools }),
        ...(input.request.kind === "page-tool-call" &&
        input.request.pageTool !== undefined &&
        pageToolCall?.mode === "call" &&
        pageToolCall.status !== "refused"
          ? { pageToolCall: { name: input.request.pageTool.name, outcome: pageToolCall.status } }
          : {}),
        // Reading what a page declares or listing tabs changes nothing on the
        // page itself, so a call can inspect them before acting without making
        // the agent's revision stale unless the tab or URL moved on.
        revision:
          RECORDING_ACTIONS.has(input.request.kind) ||
          input.request.kind === "page-tools" ||
          (input.request.kind === "tab-list" &&
            observed.tabChanged !== true &&
            (owned.observation === undefined || observed.url === owned.observation.url))
            ? owned.observationRevision
            : ++owned.observationRevision,
        observedAt: this.#clock() as BrowserObservation["observedAt"],
        stale: false,
      };
      const evidence: ToolEvidence = {
        evidenceId: this.#uuid() as ToolEvidence["evidenceId"],
        actionId: owned.action.actionId,
        correlationId: owned.action.correlationId,
        authority: owned.action.authority,
        kind: "observation",
        reference: `browser-observation-${this.#uuid()}`,
        origin: "tool-result",
      };
      const ingested = this.#recordExternalContentIngestion?.({
        threadId: owned.threadId,
        provenance: { origin: "tool-result", sourceLabel: "browser-observation" },
        contentReference: evidence.reference,
        correlationId: owned.action.correlationId,
        authorized: true,
      });
      // The tools a page declares are its own words for an agent, so they mark
      // the thread under the page's source as well as the observation's.
      const declared =
        pageTools === undefined
          ? undefined
          : this.#recordExternalContentIngestion?.({
              threadId: owned.threadId,
              provenance: { origin: "tool-result", sourceLabel: "browser-page" },
              contentReference: `browser-page-tools-${this.#uuid()}`,
              correlationId: owned.action.correlationId,
              authorized: true,
            });
      if (ingested?.kind === "refused" || declared?.kind === "refused") {
        return this.#failure(
          owned,
          { category: "failed", message: "The browser action failed." },
          "failed",
        );
      }
      // After the ingestion above: the thread's taint is recorded before any
      // picture of that page is kept.
      const kept = await waitForBrowserRuntime(
        this.#keepCapture(
          owned,
          input,
          observed,
          // Taken while the page was the person's by a runtime that could
          // not stop first: none of it is kept.
          stoppingRecording?.handOff !== undefined ? { dropped: true } : {},
        ),
        owned.abort.signal,
      );
      if (
        kept.kind === "interrupted" ||
        owned.abort.signal.aborted ||
        owned.record.state !== "active"
      )
        return this.#interruptedAction(owned);
      if (this.#expired(owned)) {
        void this.#expireContext(owned);
        return snapshot(owned);
      }
      if (!this.#authorityIsActive(owned)) {
        this.#revokeAuthority(owned);
        return snapshot(owned);
      }
      const capture = kept.value;
      owned.observation = capture === undefined ? observation : { ...observation, capture };
      if (observed.contentHash !== undefined) owned.contentHash = observed.contentHash;
      if (observed.snapshotRefs !== undefined) {
        owned.refs = {
          url: observed.url,
          byRef: new Map((observed.snapshotRefs ?? []).map((entry) => [entry.ref, entry])),
        };
        // This reading is current for the person's input up to the moment it
        // began; input that arrived while it ran leaves the refs stale.
        owned.snapshotPersonInputs = inputsAtStart;
        if (inputsAtStart === owned.personInputs) owned.handedBack = false;
      } else if (
        owned.refs !== undefined &&
        (input.request.kind === "navigate" ||
          (input.request.kind.startsWith("tab-") && input.request.kind !== "tab-list") ||
          observed.tabChanged === true ||
          observed.url !== owned.refs.url)
      ) {
        owned.refs = undefined;
      }
      if (input.request.kind === "navigate") {
        // A new page: nothing the person did on the old one is the agent's to
        // worry about.
        owned.snapshotPersonInputs = inputsAtStart;
        if (inputsAtStart === owned.personInputs) owned.handedBack = false;
      }
      if (activityBy !== "agent" && PERSON_PAGE_ACTIONS.has(input.request.kind)) {
        this.#notePersonInput(owned);
      }
      owned.evidence.push(evidence);
      if (owned.evidence.length > MAX_RETAINED_BROWSER_EVIDENCE) {
        owned.evidence.splice(0, owned.evidence.length - MAX_RETAINED_BROWSER_EVIDENCE);
      }
      if (meaningful && !this.#renewActivity(owned, activityBy !== "agent")) return snapshot(owned);
      if (input.request.kind === "navigate") owned.recordPage?.();
      owned.failure = undefined;
      owned.status = "running";
      return snapshot(owned);
    } catch (error) {
      forgetFailedStart();
      // A refused redirect hop comes after the Browser took the typed site and
      // loaded it; any other failure may come before, so the site goes again.
      if (
        sitesBeforeTyping !== undefined &&
        owned.record.policy === typedSitePolicy &&
        !(error instanceof BrowserNavigationBlockedError)
      )
        owned.record = { ...owned.record, policy: sitesBeforeTyping };
      const interrupted = owned.abort.signal.aborted;
      if (!interrupted && error instanceof BrowserWaitTimedOutError) {
        return this.#failure(
          owned,
          { category: "failed", message: error.message.slice(0, 1024) },
          "failed",
        );
      }
      if (!interrupted && error instanceof BrowserTargetStaleError) {
        return this.#failure(owned, staleRefFailure, "failed");
      }
      if (!interrupted && error instanceof BrowserNavigationBlockedError) {
        return this.#failure(owned, browserOriginRefusal(new URL(error.url).origin), "failed");
      }
      if (!interrupted && error instanceof BrowserRecordingUnavailableError) {
        return this.#failure(owned, { category: "unavailable", message: error.message }, "failed");
      }
      return this.#failure(
        owned,
        {
          category: interrupted ? "interrupted" : "failed",
          message: "The browser action failed.",
        },
        interrupted ? "interrupted" : "failed",
      );
    }
  }

  /**
   * Turn a ref into the selector the snapshot recorded for it, with the role
   * and name the runtime must still find there. A ref the latest snapshot did
   * not list, or one from before the page changed, is refused here, before
   * any runtime is asked.
   */
  #resolveRef(
    owned: OwnedContext,
    request: BrowserActionRequest,
  ):
    | {
        readonly kind: "resolved";
        readonly request: BrowserActionRequest;
        readonly expected?: NonNullable<BrowserRuntimeAction["expected"]>;
        readonly destinationExpected?: NonNullable<BrowserRuntimeAction["expected"]>;
      }
    | { readonly kind: "refused"; readonly failure: BrowserAutomationFailure } {
    const waitRefs = (request.waitFor?.conditions ?? []).flatMap((condition) =>
      condition.kind === "element" && condition.ref !== undefined ? [condition] : [],
    );
    if (waitRefs.some((condition) => condition.target !== undefined)) {
      return {
        kind: "refused",
        failure: {
          category: "invalid",
          message: "Name the element with a ref or a selector, not both.",
        },
      };
    }
    if (waitRefs.some((condition) => owned.refs?.byRef.get(condition.ref ?? "") === undefined)) {
      return { kind: "refused", failure: staleRefFailure };
    }
    // A wait names an element to watch, not one to act on, so its ref becomes
    // the snapshot's selector without the identity check an action makes:
    // waiting for an element to change or go is the point.
    if (waitRefs.length > 0 && request.waitFor !== undefined) {
      request = {
        ...request,
        waitFor: {
          ...request.waitFor,
          conditions: request.waitFor.conditions.map((condition) => {
            if (condition.kind !== "element" || condition.ref === undefined) return condition;
            const { ref, ...rest } = condition;
            return { ...rest, target: owned.refs?.byRef.get(ref)?.selector ?? "" };
          }),
        },
      };
    }
    if (request.ref === undefined && request.destinationRef === undefined) {
      return { kind: "resolved", request };
    }
    if (
      (request.ref !== undefined &&
        (request.target !== undefined ||
          request.point !== undefined ||
          request.pixelPoint !== undefined)) ||
      (request.destinationRef !== undefined && request.destination !== undefined)
    ) {
      return {
        kind: "refused",
        failure: {
          category: "invalid",
          message: "Name the element with a ref or a selector, not both.",
        },
      };
    }
    if (
      (request.ref !== undefined && !REF_ACTIONS.has(request.kind)) ||
      (request.destinationRef !== undefined && request.kind !== "drag")
    ) {
      return {
        kind: "refused",
        failure: { category: "invalid", message: `A ${request.kind} action takes no ref.` },
      };
    }
    const url = owned.refs?.url ?? "about:blank";
    const entry = request.ref === undefined ? undefined : owned.refs?.byRef.get(request.ref);
    const drop =
      request.destinationRef === undefined
        ? undefined
        : owned.refs?.byRef.get(request.destinationRef);
    if (
      (request.ref !== undefined && entry === undefined) ||
      (request.destinationRef !== undefined && drop === undefined)
    ) {
      return { kind: "refused", failure: staleRefFailure };
    }
    const { ref: _ref, destinationRef: _destinationRef, ...rest } = request;
    return {
      kind: "resolved",
      request: {
        ...rest,
        ...(entry === undefined ? {} : { target: entry.selector }),
        ...(drop === undefined ? {} : { destination: drop.selector }),
      },
      ...(entry === undefined ? {} : { expected: { role: entry.role, name: entry.name, url } }),
      ...(drop === undefined
        ? {}
        : { destinationExpected: { role: drop.role, name: drop.name, url } }),
    };
  }

  /**
   * Keep the screenshot an explicit `screenshot` action just took. The action
   * has already succeeded, so a copy that cannot be kept is reported on the
   * observation instead of failing the action.
   */
  /** The role and accessible name of the element a ref names, never a selector or a value. */
  #elementOf(
    owned: OwnedContext,
    request: BrowserActionRequest,
  ): { readonly role: string; readonly name: string } | undefined {
    if (request.ref === undefined) return undefined;
    const entry = owned.refs?.byRef.get(request.ref);
    return entry === undefined ? undefined : { role: entry.role, name: entry.name };
  }

  /**
   * Add the action to the thread's proof. Facts are copied out of the result
   * here, one by one: the request, which holds what was typed, is never handed
   * on, so a value cannot reach the record by accident.
   */
  #recordStep(
    owned: OwnedContext,
    request: BrowserActionRequest,
    element: { readonly role: string; readonly name: string } | undefined,
    before: {
      readonly url: string | undefined;
      readonly title: string | undefined;
      readonly contentHash: string | undefined;
    },
    result: BrowserAutomationSnapshot,
  ): void {
    const captures = this.#captures;
    if (captures?.recordStep === undefined) return;
    const failed = result.failure !== undefined;
    const observation = result.observation;
    const profile = storedBrowserProfile(owned.record.policy.profile);
    try {
      captures.recordStep({
        threadId: owned.threadId,
        facts: {
          operation: request.kind,
          element,
          url: observation?.url,
          // A failed step has no result of its own: the observation on a
          // failure is the previous action's. The record compares the two
          // page states and never copies a title or text.
          change:
            failed || observation === undefined
              ? undefined
              : {
                  before,
                  after: {
                    url: observation.url,
                    title: observation.title,
                    contentHash: observation.contentHash,
                  },
                },
          failure: result.failure?.category,
          captureId:
            observation?.capture?.status === "kept" && !failed
              ? observation.capture.captureId
              : undefined,
          profile,
        },
        providerInstanceId: owned.record.authority.providerInstanceId,
        correlationId: owned.action.correlationId,
      });
    } catch {
      // Proof is best effort beside the action.
    }
  }

  async #keepCapture(
    owned: OwnedContext,
    input: {
      readonly request: Pick<BrowserActionRequest, "kind">;
      readonly capturedBy?: BrowserCaptureTaker;
      readonly capturedByActor?: EventActor;
      readonly actor?: EventActor;
    },
    observed: {
      readonly screenshotDataUrl?: string;
      readonly recording?: BrowserRuntimeRecording;
      readonly url?: string;
      readonly title?: string;
    },
    /**
     * How a recording ended when the runtime could not say: `dropped` keeps
     * nothing of it, `truncated` names an ending the runtime did not see.
     */
    ending: {
      readonly dropped?: true;
      readonly truncated?: BrowserRecordingTruncation;
    } = {},
  ): Promise<BrowserCaptureOutcome | undefined> {
    const takenBy = browserCaptureTaker(input.request.kind, input.capturedBy);
    if (takenBy === undefined || this.#captures === undefined) return undefined;
    const stopping = input.request.kind === "record-stop";
    if (stopping && ending.dropped === true) {
      owned.recordingFramesUnchecked = false;
      return { status: "not-kept", reason: "handed-to-person" };
    }
    // Frames kept unchecked outside Strict are not kept once the thread is
    // under Strict: under it no frame of a credential page or an unapproved
    // origin may be kept, and these were never looked at.
    const uncheckedUnderStrict =
      stopping && owned.recordingFramesUnchecked === true && this.#strict(String(owned.threadId));
    if (stopping) owned.recordingFramesUnchecked = false;
    const recording =
      stopping && observed.recording?.status === "recorded" && !uncheckedUnderStrict
        ? observed.recording
        : undefined;
    const dataUrl = stopping ? recording?.dataUrl : observed.screenshotDataUrl;
    // Someone asked for a capture and the runtime withheld the picture (or a
    // recording's page painted nothing, or showed a credential field). Saying
    // nothing here left the pane looking as if the capture had been kept.
    if (dataUrl === undefined) {
      return { status: "not-kept", reason: "no-picture" };
    }
    try {
      return await this.#captures.keep({
        threadId: owned.threadId,
        dataUrl,
        ...(recording !== undefined
          ? {
              recording: {
                frames: recording.frames,
                durationMs: recording.durationMs,
                ...((recording.truncated ?? ending.truncated) === undefined
                  ? {}
                  : { truncated: recording.truncated ?? ending.truncated }),
              },
            }
          : {}),
        // The poster goes only with a recording that is kept: one dropped at a
        // hand-off or by a switch to Strict drops its poster with it.
        ...(recording?.poster === undefined ? {} : { poster: recording.poster }),
        // A recording is of the tab it started on, which need not be the tab
        // the call left in front: it is kept under that tab's address only.
        url: stopping ? recording?.url : observed.url,
        title: stopping ? recording?.title : observed.title,
        takenBy,
        ...((input.capturedByActor ?? input.actor) === undefined
          ? {}
          : { takenByActor: input.capturedByActor ?? input.actor }),
        ...(storedBrowserProfile(owned.record.policy.profile) === undefined
          ? {}
          : { profile: storedBrowserProfile(owned.record.policy.profile) }),
        providerInstanceId: owned.record.authority.providerInstanceId,
        correlationId: owned.action.correlationId,
      });
    } catch {
      return { status: "not-kept", reason: "unavailable" };
    }
  }

  /**
   * The page is being handed to the person, to sign in or because they took
   * it over, so the agent's running recording ends now, before the page is
   * theirs (maintainer decision, 2026-12-09). It protects the hard line that
   * Octant never journals a secret value, so it holds with Strict off: the
   * person may type one while the page is theirs, the host cannot tell when,
   * and a kept recording would put it in the thread's captures. A runtime that
   * stops taking frames before this returns finishes the video from the
   * frames before the hand-off, and it is kept with the hand-off as its
   * ending. One that cannot (the desktop app's Browser answers over a
   * connection) keeps nothing of it, and the stop says it was dropped.
   */
  #handOffRecording(owned: OwnedContext, reason: BrowserRecordingHandOff): void {
    const recording = owned.agentRecording;
    if (recording === undefined || recording.handOff !== undefined) return;
    let finished: Promise<BrowserRuntimeRecording> | undefined;
    try {
      finished = this.#runtime.handOffRecording?.(owned.record.contextId, reason);
    } catch {
      finished = undefined;
    }
    // Read by the stop, which may never come; a failure reads as no video.
    const settled = finished?.catch((): BrowserRuntimeRecording => ({ status: "empty" }));
    recording.handOff = { reason, finished: settled };
    if (owned.recording?.by === "agent" && owned.recording.ended === undefined)
      owned.recording = { ...owned.recording, ended: { at: this.#clock(), reason } };
  }

  /**
   * The agent's stop of a recording a hand-off already ended. A video the
   * runtime finished at the hand-off is kept now. One it could not stop in
   * time is answered as dropped while the page is still the person's, and
   * stopped once they hand it back; after that, undefined lets the stop run
   * through the runtime as usual, and its frames are dropped as they return.
   */
  async #stopHandedOffRecording(
    owned: OwnedContext,
    input: {
      readonly request: BrowserActionRequest;
      readonly capturedBy?: BrowserCaptureTaker;
      readonly capturedByActor?: EventActor;
      readonly actor?: EventActor;
    },
  ): Promise<BrowserAutomationSnapshot | undefined> {
    const recording = owned.agentRecording;
    const handOff = recording?.handOff;
    if (recording === undefined || handOff === undefined) return undefined;
    let capture: BrowserCaptureOutcome | undefined;
    if (owned.recording?.by === "agent") owned.recording = undefined;
    if (handOff.finished !== undefined) {
      owned.agentRecording = undefined;
      capture = await this.#keepCapture(owned, input, { recording: await handOff.finished });
    } else {
      if (owned.waitingForPerson === undefined) return undefined;
      recording.stopWhenHandedBack = true;
      owned.recordingFramesUnchecked = false;
      capture = { status: "not-kept", reason: "handed-to-person" };
    }
    if (capture !== undefined && owned.observation !== undefined)
      owned.observation = { ...owned.observation, capture };
    return snapshot(owned);
  }

  /**
   * Stop a recording none of which is kept, so the runtime lets go of its
   * screencast and the frames it holds. Queued behind the page's other
   * actions; a recording started since is the runtime's to replace.
   */
  #discardRecording(owned: OwnedContext): void {
    owned.agentRecording = undefined;
    if (owned.recording?.by === "agent") owned.recording = undefined;
    owned.recordingFramesUnchecked = false;
    void this.#queueAction(owned, async () => {
      if (owned.agentRecording !== undefined || owned.record.state !== "active") return;
      await this.#runtime.act(owned.record.contextId, { kind: "record-stop" }, owned.abort.signal);
    }).catch(() => undefined);
  }

  /**
   * The agent's turn on a thread ended. A recording it started and did not
   * stop ends with the turn, so none outlives it: what was recorded is kept,
   * with the turn's end as its ending, as the agent's own capture. A turn
   * no window ran names none, and the thread's pages in every window end.
   */
  endAgentRecordings(windowId: WindowId | undefined, threadId: BrowserThreadId): void {
    for (const owned of this.#contexts.values()) {
      if (
        (windowId !== undefined && owned.windowId !== windowId) ||
        String(owned.threadId) !== String(threadId) ||
        owned.agentRecording === undefined
      )
        continue;
      const recording = owned.agentRecording;
      void this.#queueAction(owned, () => this.#stopAtTurnEnd(owned, recording)).catch(
        () => undefined,
      );
    }
  }

  async #stopAtTurnEnd(owned: OwnedContext, recording: AgentRecording): Promise<void> {
    // The agent's own stop, queued first, already ended it.
    if (owned.agentRecording !== recording || owned.record.state !== "active") return;
    if (owned.recording?.by === "agent") owned.recording = undefined;
    const handOff = recording.handOff;
    const agent = { request: { kind: "record-stop" as const }, capturedBy: "agent" as const };
    if (handOff?.finished !== undefined) {
      owned.agentRecording = undefined;
      await this.#keepCapture(owned, agent, { recording: await handOff.finished });
      return;
    }
    if (handOff !== undefined) {
      // The page may still be the person's; it stops when they hand it back.
      if (owned.waitingForPerson !== undefined) {
        recording.stopWhenHandedBack = true;
        return;
      }
      owned.agentRecording = undefined;
      owned.recordingFramesUnchecked = false;
      await this.#runtime.act(owned.record.contextId, { kind: "record-stop" }, owned.abort.signal);
      return;
    }
    owned.agentRecording = undefined;
    const observed = await this.#runtime.act(
      owned.record.contextId,
      { kind: "record-stop" },
      owned.abort.signal,
    );
    await this.#keepCapture(
      owned,
      agent,
      observed.recording === undefined ? {} : { recording: observed.recording },
      { truncated: "turn-ended" },
    );
  }

  /**
   * One recording a page, and the person's wins (maintainer decision,
   * 2026-12-08). Answers the call itself when it must not reach the runtime;
   * otherwise clears the way for it and returns nothing.
   * - The agent's start while the person records runs nothing, and its stop
   *   says the recording was not kept because the person is recording.
   * - The person's start while the agent records stops the agent's
   *   recording without keeping it, just before the person's start reaches
   *   the runtime; the agent's stop then says why.
   * - The person stops only their own recording.
   */
  #arbitrateRecording(
    owned: OwnedContext,
    request: BrowserActionRequest,
    by: BrowserCaptureTaker | undefined,
  ): BrowserAutomationSnapshot | undefined {
    const running = owned.recording?.by;
    if (by === "agent" && request.kind === "record-start") {
      if (running !== "person") {
        // A reason left by a start the agent never stopped belongs to that
        // start, not to the recording this one begins.
        owned.agentRecordingNotKept = undefined;
        return undefined;
      }
      owned.agentRecordingNotKept = "person-recording";
      return snapshot(owned);
    }
    if (by === "agent" && request.kind === "record-stop") {
      const reason =
        running === "agent"
          ? undefined
          : (owned.agentRecordingNotKept ??
            (running === "person" ? "person-recording" : undefined));
      owned.agentRecordingNotKept = undefined;
      if (reason === undefined) return undefined;
      return {
        ...snapshot(owned),
        ...(owned.observation === undefined
          ? {}
          : { observation: { ...owned.observation, capture: { status: "not-kept", reason } } }),
      };
    }
    if (by === "person" && request.kind === "record-start" && running === "person")
      return snapshot(owned);
    if (by === "person" && request.kind === "record-stop" && running !== "person") {
      return this.#failure(
        owned,
        { category: "invalid", message: "The person is not recording this page." },
        owned.status,
      );
    }
    return undefined;
  }

  /**
   * A recording's start: the person's frame rate and size limit, and the frame
   * check only under Strict.
   */
  #recordingStart(owned: OwnedContext): NonNullable<BrowserRuntimeAction["recording"]> {
    const checksFrames = this.#strict(String(owned.threadId));
    owned.recordingFramesUnchecked = !checksFrames;
    const id = this.#uuid();
    owned.recordingId = id;
    return {
      frameRate: this.#recordingFrameRate(),
      checksFrames,
      maxBytes: this.#recordingSizeLimitMegabytes() * 1024 * 1024,
      id,
    };
  }

  /**
   * Remember the downloads the runtime now holds, so the agent can ask to save
   * one by the id it was given, and journal the ones it stopped. The report is
   * returned as it goes into the answer.
   */
  #noteDownloads(
    owned: OwnedContext,
    reports: ReadonlyArray<BrowserDownloadReport>,
  ): ReadonlyArray<BrowserDownloadReport> {
    const kept = reports.slice(0, 16);
    for (const report of kept) {
      if (report.state === "held") {
        owned.heldDownloads.set(report.downloadId, {
          origin: this.#downloadContext(owned).origin,
          name: report.name,
          sizeBytes: report.sizeBytes,
          mediaType: report.mediaType,
          ...(report.source === undefined ? {} : { source: report.source }),
        });
        while (owned.heldDownloads.size > this.#transferLimits().maxHeldDownloads) {
          const oldest = owned.heldDownloads.keys().next().value;
          if (oldest === undefined) break;
          owned.heldDownloads.delete(oldest);
        }
      } else {
        this.#journalRefusedDownload(owned, {
          name: report.name,
          reason: report.reason === "too-large" ? "too-large" : "unavailable",
        });
      }
    }
    return kept;
  }

  #journalRefusedDownload(
    owned: OwnedContext,
    file: {
      readonly name: string;
      readonly sizeBytes?: number | undefined;
      readonly mediaType?: string | undefined;
      readonly reason: BrowserDownloadRefusalReason;
    },
  ): void {
    try {
      this.#downloads?.refused(this.#downloadContext(owned), file);
    } catch {
      // A record that cannot be written must not fail the page the agent is reading.
    }
  }

  #downloadContext(owned: OwnedContext) {
    return {
      threadId: owned.threadId,
      origin:
        owned.observation?.url === undefined
          ? owned.record.policy.allowedOrigins.join(", ")
          : (originOfUrl(owned.observation.url) ?? owned.record.policy.allowedOrigins.join(", ")),
      providerInstanceId: owned.record.authority.providerInstanceId,
      correlationId: owned.action.correlationId,
    };
  }

  /**
   * Save a download the thread's Browser holds into `workspaceRoot`'s
   * `downloads/` folder, after `ask` returns approved. Only the agent tool calls
   * this, with the root of the thread's own workspace; the held file is named by
   * an id the runtime issued, and no caller can name a host path. The held file
   * is deleted whatever the answer, and the outcome is journaled without bytes.
   */
  async saveDownload(input: {
    readonly windowId: WindowId;
    readonly threadId: BrowserThreadId;
    readonly downloadId: string;
    readonly workspaceRoot: string | undefined;
    readonly signal?: AbortSignal;
    /** The turn runs at Full access, where a program or installer may be saved. */
    readonly fullAccess?: true;
    readonly destination?: BrowserDownloadDestination;
    readonly permissionSignal?: AbortSignal;
    readonly finalAdmission?: (
      facts: BrowserDownloadFacts,
      origin: string,
    ) => BrowserDownloadSaveDecision;
    readonly ask: (
      facts: BrowserDownloadFacts,
      origin: string,
      /**
       * Ends when the page, the caller, or the thread's authority goes away.
       * The question must stop waiting then: the held file is deleted and no
       * answer could save it.
       */
      signal: AbortSignal,
    ) => Promise<"approved" | "denied" | "cancelled" | "expired">;
  }): Promise<
    | {
        readonly status: "saved";
        readonly path: string;
        readonly destination?: BrowserDownloadDestinationReceipt;
        readonly sizeBytes: number;
        readonly mediaType: string;
      }
    | { readonly status: "refused"; readonly error: string }
  > {
    const owned = this.#current(input.windowId, input.threadId);
    const held = owned?.heldDownloads.get(input.downloadId);
    if (
      owned === undefined ||
      owned.record.state !== "active" ||
      held === undefined ||
      this.#runtime.claimDownload === undefined
    ) {
      return { status: "refused", error: "download-not-found" };
    }
    // Consume the held id before any await: retries and concurrent callers
    // cannot dispatch the same held download twice under one finite grant.
    owned.heldDownloads.delete(input.downloadId);
    const contextId = owned.record.contextId;
    if (input.permissionSignal !== undefined) {
      const watched =
        this.#downloadPermissions.get(contextId) ?? new Map<AbortSignal, () => void>();
      if (!watched.has(input.permissionSignal)) {
        const permissionSignal = input.permissionSignal;
        const revoked = () => {
          owned.abort.abort();
          void this.#destroy(owned, "authority-revoked", "interrupted");
        };
        watched.set(permissionSignal, () => permissionSignal.removeEventListener("abort", revoked));
        permissionSignal.addEventListener("abort", revoked, { once: true });
        this.#downloadPermissions.set(contextId, watched);
        if (permissionSignal.aborted) revoked();
      }
    }
    const downloadId = input.downloadId;
    const claim = this.#runtime.claimDownload.bind(this.#runtime);
    const context = { ...this.#downloadContext(owned), origin: held.origin };
    const signal =
      input.signal === undefined
        ? owned.abort.signal
        : AbortSignal.any([owned.abort.signal, input.signal]);
    const current = () =>
      !signal.aborted &&
      owned.record.state === "active" &&
      this.#current(input.windowId, input.threadId) === owned &&
      this.#authorityIsActive(owned);
    const outcome = await saveBrowserDownload({
      ...(this.#dataDirectory === undefined ? {} : { dataDirectory: this.#dataDirectory }),
      workspaceRoot: input.workspaceRoot,
      name: held.name,
      signal,
      ...(input.fullAccess === true ? { programsAllowed: true as const } : {}),
      maxFileBytes: this.#transferLimits().maxFileBytes,
      ...(input.destination === undefined ? {} : { destination: input.destination }),
      finalAdmission: (facts) =>
        current()
          ? (input.finalAdmission?.(
              { ...facts, ...(held.source === undefined ? {} : { source: held.source }) },
              context.origin,
            ) ?? "approved")
          : "cancelled",
      claim: () => claim(contextId, downloadId),
      ask: async (facts) => {
        const release = this.#holdForAsk(owned);
        let answer: Awaited<ReturnType<typeof input.ask>>;
        try {
          answer = await input.ask(
            { ...facts, ...(held.source === undefined ? {} : { source: held.source }) },
            context.origin,
            signal,
          );
        } finally {
          release();
        }
        // A question can wait minutes: the page and the thread's authority
        // must still be there when it is answered.
        if (answer === "approved" && !current()) {
          return "cancelled";
        }
        return answer;
      },
    });
    // Saved, refused, or denied: the held copy is not needed again. A refusal
    // for something the agent could fix (no such id) keeps nothing to delete.
    if (!(outcome.status === "refused" && outcome.error === "download-not-found")) {
      owned.heldDownloads.delete(downloadId);
      await this.#runtime.discardDownload?.(contextId, downloadId).catch(() => undefined);
    }
    try {
      if (outcome.status === "saved") {
        this.#downloads?.saved(context, {
          path: outcome.path,
          sizeBytes: outcome.sizeBytes,
          mediaType: outcome.mediaType,
          sha256: outcome.sha256,
          ...(outcome.destination === undefined ? {} : { destination: outcome.destination }),
        });
      } else if (outcome.reason !== undefined) {
        this.#downloads?.refused(context, {
          name: outcome.facts?.name ?? held.name,
          sizeBytes: outcome.facts?.sizeBytes ?? held.sizeBytes,
          mediaType:
            outcome.facts?.mediaType === ""
              ? undefined
              : (outcome.facts?.mediaType ?? held.mediaType),
          reason: outcome.reason,
        });
      }
    } catch {
      // The file is already saved or already refused; a record that cannot be
      // written is reported by the host, not by failing the agent's call.
    }
    return outcome.status === "saved"
      ? {
          status: "saved",
          path: outcome.path,
          ...(outcome.destination === undefined ? {} : { destination: outcome.destination }),
          sizeBytes: outcome.sizeBytes,
          mediaType: outcome.mediaType,
        }
      : { status: "refused", error: outcome.error };
  }

  async cancel(input: {
    readonly windowId: WindowId;
    readonly threadId: BrowserThreadId;
    readonly contextId: BrowserContextId;
    readonly cancellation: ToolActionCancellation;
    readonly actor?: EventActor;
  }): Promise<BrowserAutomationSnapshot> {
    const owned = this.#contexts.get(input.contextId);
    if (owned === undefined) throw new Error("Browser context is stale or unknown.");
    if (
      owned.windowId !== input.windowId ||
      owned.threadId !== input.threadId ||
      !canRequestToolCancellation(owned.action, input.cancellation)
    ) {
      return failedSnapshot(
        input.threadId,
        { category: "unauthorized", message: "Browser cancellation authority is invalid." },
        "failed",
      );
    }
    owned.abort.abort();
    await this.#destroy(owned, input.cancellation.reason, "interrupted", undefined, input.actor);
    owned.failure = { category: "interrupted", message: "Browser automation was cancelled." };
    return snapshot(owned);
  }

  async stop(
    windowId: WindowId,
    threadId: BrowserThreadId,
    contextId: BrowserContextId,
    endedBy: "person" | "agent" = "person",
    actor?: EventActor,
  ): Promise<BrowserAutomationSnapshot> {
    const owned = this.#contexts.get(contextId);
    if (owned === undefined) throw new Error("Browser context is stale or unknown.");
    if (owned.windowId !== windowId || owned.threadId !== threadId) {
      return failedSnapshot(
        threadId,
        {
          category: "unauthorized",
          message: "Browser context is not owned by this thread and window.",
        },
        "failed",
      );
    }
    await this.#destroy(owned, "user-requested", "ready", closedBy(endedBy), actor);
    owned.failure = undefined;
    return snapshot(owned);
  }

  /** Resolves the native window owner for a local window or the active paired lease holder. */
  credentialFillOwner(
    contextId: BrowserContextId,
    callerWindowId: WindowId,
  ): { readonly windowId: WindowId; readonly threadId: BrowserThreadId } | undefined {
    const owned = this.#contexts.get(contextId);
    if (owned === undefined) return undefined;
    const isOwner =
      String(owned.windowId) === String(callerWindowId) ||
      this.#pairedLeases.get(contextId)?.deviceId === String(callerWindowId);
    return isOwner ? { windowId: owned.windowId, threadId: owned.threadId } : undefined;
  }

  holdCredentialFill(
    windowId: WindowId,
    target: BrowserCredentialTarget,
    planId: string,
  ):
    | BrowserCredentialFillLease
    | (BrowserCredentialCurrentTarget & { readonly kind: "browser-credential-refused" }) {
    const owned = this.#contexts.get(target.contextId);
    const callerOwns =
      owned !== undefined &&
      (String(owned.windowId) === String(windowId) ||
        this.#pairedLeases.get(target.contextId)?.deviceId === String(windowId));
    if (
      owned === undefined ||
      !callerOwns ||
      String(owned.threadId) !== String(target.threadId) ||
      !this.#authorityIsActive(owned) ||
      this.#isUnattendedScope(windowId) ||
      owned.waitingForPerson === undefined ||
      owned.agentActions > 0 ||
      owned.credentialFill !== undefined ||
      owned.record.presentation !== "native-live" ||
      owned.record.authority.mode !== target.mode ||
      String(owned.record.authority.projectId) !== String(target.projectId) ||
      browserProfileKey(owned.record.policy.profile) !== browserProfileKey(target.profile)
    )
      return browserCredentialRefusal(
        "hold-required",
        "This page needs its current person-held sign-in context.",
      );
    const record = owned.record;
    const held: NonNullable<OwnedContext["credentialFill"]> = {
      planId,
      target,
      abort: new AbortController(),
      pendingPersonRelease: undefined,
    };
    owned.credentialFill = held;
    owned.credentialEpoch += 1;
    owned.observation = undefined;
    owned.refs = undefined;
    owned.contentHash = undefined;
    const abort = () => held.abort.abort();
    owned.abort.signal.addEventListener("abort", abort, { once: true });
    const current = async (): Promise<BrowserCredentialCurrentTarget> => {
      const validOwner = () =>
        this.#contexts.get(target.contextId) === owned &&
        owned.record === record &&
        owned.credentialFill === held &&
        owned.waitingForPerson !== undefined &&
        !held.abort.signal.aborted &&
        !owned.abort.signal.aborted &&
        this.#authorityIsActive(owned);
      if (!validOwner() || this.#runtime.validateCredentialFill === undefined)
        return browserCredentialRefusal("stale", "The held login form changed.");
      const valid = await this.#runtime.validateCredentialFill(
        target.contextId,
        { windowId: owned.windowId, threadId: target.threadId },
        planId,
      );
      return valid && validOwner()
        ? { kind: "browser-credential-target", target }
        : browserCredentialRefusal("stale", "The held login form changed.");
    };
    return {
      kind: "held",
      signal: held.abort.signal,
      current,
      release: () => {
        owned.abort.signal.removeEventListener("abort", abort);
        if (owned.credentialFill !== held) return;
        owned.credentialFill = undefined;
        owned.observation = undefined;
        owned.refs = undefined;
        owned.peekedAt = undefined;
        held.pendingPersonRelease?.();
      },
    };
  }

  async credentialUseTarget(
    windowId: WindowId,
    command: BrowserCredentialCommand,
    holdRequired: boolean,
  ): Promise<BrowserCredentialCurrentTarget> {
    const owned = this.#contexts.get(command.contextId);
    const callerOwns =
      owned !== undefined &&
      (String(owned.windowId) === String(windowId) ||
        this.#pairedLeases.get(command.contextId)?.deviceId === String(windowId));
    if (
      owned === undefined ||
      !callerOwns ||
      String(owned.threadId) !== String(command.threadId) ||
      owned.record.authority.mode !== command.mode ||
      this.#isUnattendedScope(windowId) ||
      !this.#authorityIsActive(owned)
    )
      return browserCredentialRefusal(
        "unauthorized",
        "This Browser page is not available to this local task.",
      );
    if (owned.record.presentation !== "native-live" || this.#runtime.peek === undefined)
      return browserCredentialRefusal(
        "unsupported",
        "Login permissions require this computer's native Browser.",
      );
    if (holdRequired && (owned.waitingForPerson === undefined || owned.agentActions > 0))
      return browserCredentialRefusal(
        "hold-required",
        "Take over the page or wait for its sign-in handoff before reviewing an item.",
      );
    const record = owned.record;
    const credentialEpoch = owned.credentialEpoch;
    if (holdRequired && owned.credentialFill !== undefined)
      return browserCredentialRefusal("hold-required", "A login fill already holds this page.");
    try {
      const observed =
        owned.credentialFill !== undefined
          ? await this.#runtime
              .validateCredentialFill?.(
                command.contextId,
                { windowId: owned.windowId, threadId: owned.threadId },
                owned.credentialFill.planId,
              )
              .then((valid) => (valid ? { url: owned.credentialFill?.target.topOrigin } : {}))
          : await this.#runtime.peek(command.contextId, owned.abort.signal);
      if (
        this.#contexts.get(command.contextId) !== owned ||
        owned.credentialEpoch !== credentialEpoch ||
        owned.record !== record ||
        !this.#authorityIsActive(owned) ||
        owned.abort.signal.aborted ||
        (holdRequired && (owned.waitingForPerson === undefined || owned.agentActions > 0))
      )
        return browserCredentialRefusal(
          "stale",
          "The Browser page changed while its site was being checked.",
        );
      if (record.authority.mode === THREAD_ROUTE.text || observed?.url === undefined)
        return browserCredentialRefusal(
          "unsupported",
          "This page has no eligible task and HTTPS site.",
        );
      const url = new URL(observed.url);
      if (url.protocol !== "https:" || url.username !== "" || url.password !== "")
        return browserCredentialRefusal(
          "unsupported",
          "Login permissions require an exact HTTPS site.",
        );
      return {
        kind: "browser-credential-target",
        target: decodeBrowserCredentialTarget({
          contextId: record.contextId,
          threadId: record.threadId,
          mode: record.authority.mode,
          projectId: record.authority.projectId,
          profile: record.policy.profile ?? { kind: "private" },
          topOrigin: url.origin,
          frame: { kind: "top", origin: url.origin },
        }),
      };
    } catch {
      return browserCredentialRefusal(
        "unavailable",
        "The current Browser site could not be verified.",
      );
    }
  }

  inspect(
    windowId: WindowId,
    threadId: BrowserThreadId,
    contextId: BrowserContextId,
  ): BrowserAutomationSnapshot {
    const owned = this.#contexts.get(contextId);
    if (owned === undefined) throw new Error("Browser context is stale or unknown.");
    if (owned.windowId !== windowId || owned.threadId !== threadId) {
      return failedSnapshot(
        threadId,
        {
          category: "unauthorized",
          message: "Browser context is not owned by this thread and window.",
        },
        "failed",
      );
    }
    if (!this.#authorityIsActive(owned)) {
      this.#revokeAuthority(owned);
      return failedSnapshot(
        threadId,
        { category: "unauthorized", message: "Browser context authority is no longer active." },
        "failed",
      );
    }
    if (this.#expired(owned)) {
      this.#markExpired(owned);
      const expired = expiredSnapshot(owned.threadId, owned.record);
      void this.#safeClose(owned.record.contextId).finally(() => {
        this.#contexts.delete(owned.record.contextId);
      });
      return expired;
    }
    return snapshot(owned);
  }

  ownsHumanPresentation(
    windowId: WindowId,
    contextId: BrowserContextId,
    threadId: BrowserThreadId,
  ): boolean {
    const owned = this.#contexts.get(contextId);
    return (
      owned !== undefined &&
      String(owned.windowId) === String(windowId) &&
      String(owned.threadId) === String(threadId) &&
      !owned.abort.signal.aborted &&
      owned.record.state === "active" &&
      owned.record.presentation === "native-live" &&
      !this.#expired(owned) &&
      !this.#isUnattendedScope(windowId) &&
      this.#authorityIsActive(owned)
    );
  }

  /**
   * Name the element under one point in a context this window owns.
   *
   * Every check `act` runs before touching a page runs here too: the context
   * must be this window's, on this thread, still active, and still holding the
   * authority it was created under. Describing changes nothing, but it reads a
   * page, and reading a page the caller is no longer entitled to see is exactly
   * what these checks exist to prevent. A runtime that cannot read its own page
   * reports the surface unavailable rather than guessing at an element.
   */

  async describePoint(input: {
    readonly windowId: WindowId;
    readonly threadId: BrowserThreadId;
    readonly contextId: BrowserContextId;
    readonly point: { readonly x: number; readonly y: number };
    readonly selectionId?: string;
    readonly expectedObservationRevision?: number;
    /** The element picker's read; a note's read never carries markup. */
    readonly withMarkup?: boolean;
    /** The picker's component read; only beside markup. */
    readonly componentRead?: BrowserComponentReadBudget;
    /** Outside Strict, the picker's read skips the sign-in check; only beside markup. */
    readonly readsSignInPages?: boolean;
    /** Original host principal/request identity, never provider-supplied. */
    readonly current?: () => boolean;
    readonly signal?: AbortSignal;
  }): Promise<BrowserPointObservation> {
    const owned = this.#contexts.get(input.contextId);
    if (
      owned === undefined ||
      owned.windowId !== input.windowId ||
      String(owned.threadId) !== String(input.threadId)
    )
      return { status: "unavailable" };
    if (input.selectionId !== undefined && owned.record.presentation !== "native-live")
      return { status: "unavailable" };
    if (owned.credentialFill !== undefined) return { status: "unavailable" };
    const credentialEpoch = owned.credentialEpoch;
    const describe = this.#runtime.describePoint;
    if (describe === undefined) return { status: "unavailable", reason: "capture-unavailable" };
    const deadline = this.#now() + 10_000;
    const readAbort = new AbortController();
    const signal = AbortSignal.any([
      owned.abort.signal,
      readAbort.signal,
      ...(input.signal === undefined ? [] : [input.signal]),
    ]);
    const timer = setTimeout(() => readAbort.abort(), 10_000);
    timer.unref?.();
    const personInputs = owned.personInputs;
    const current = () => {
      if (this.#expired(owned)) {
        void this.#expireContext(owned);
        return false;
      }
      return (
        this.#contexts.get(input.contextId) === owned &&
        !signal.aborted &&
        owned.record.state === "active" &&
        this.#authorityIsActive(owned) &&
        owned.credentialFill === undefined &&
        credentialEpoch === owned.credentialEpoch &&
        input.current?.() !== false &&
        owned.waitingForPerson !== "sign-in" &&
        (input.expectedObservationRevision === undefined ||
          owned.observation?.revision === input.expectedObservationRevision) &&
        ((owned.record.presentation === "native-live" && input.selectionId !== undefined) ||
          owned.personInputs === personInputs) &&
        this.#now() < deadline
      );
    };
    try {
      if (owned.waitingForPerson === "sign-in")
        return { status: "unavailable", reason: "observation-paused" };
      if (!current()) return { status: "unavailable" };
      const queued = this.#queueAction(owned, async (): Promise<BrowserPointObservation> => {
        if (!current()) return { status: "unavailable" };
        const observed = await waitForBrowserRuntime(
          describe.call(
            this.#runtime,
            input.contextId,
            input.point,
            signal,
            input.selectionId,
            input.withMarkup === true,
            input.withMarkup === true
              ? {
                  ...(input.componentRead === undefined
                    ? {}
                    : { componentRead: input.componentRead }),
                  ...(input.readsSignInPages === true ? { readsSignInPages: true } : {}),
                }
              : undefined,
          ),
          signal,
        );
        if (observed.kind === "interrupted" || !current()) return { status: "unavailable" };
        return observed.value;
      });
      const result = await waitForBrowserRuntime(queued, signal);
      if (result.kind === "interrupted" || !current()) return { status: "unavailable" };
      return result.value;
    } catch {
      return { status: "unavailable" };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * What each ref of the thread's latest snapshot names. A saved flow describes
   * an element by this role and name, and a replay finds one on a fresh page by
   * them; the ref ids themselves never leave the server.
   */
  snapshotRefs(
    windowId: WindowId,
    threadId: BrowserThreadId,
  ): ReadonlyArray<BrowserPageSnapshotRef> {
    const context = this.inspectThread(windowId, threadId).context;
    if (context === undefined || context.state !== "active") return [];
    const owned = this.#contexts.get(context.contextId);
    if (owned === undefined || owned.windowId !== windowId || owned.threadId !== threadId)
      return [];
    return [...(owned.refs?.byRef.values() ?? [])];
  }

  inspectThread(windowId: WindowId, threadId: BrowserThreadId): BrowserAutomationSnapshot {
    const threadContexts = [...this.#contexts.values()]
      .filter(
        (owned) =>
          owned.windowId === windowId &&
          owned.threadId === threadId &&
          !owned.dedicated &&
          (owned.record.state === "active" ||
            owned.record.state === "creating" ||
            owned.record.state === "stopping" ||
            owned.record.state === "failed"),
      )
      .sort(
        (left, right) =>
          contextInspectWeight(right.record.state) - contextInspectWeight(left.record.state),
      )
      .slice(0, MAX_BROWSER_THREAD_CONTEXTS);
    if (threadContexts.length === 0) {
      const expired = [...this.#expiredContexts.values()].find(
        (receipt) => receipt.windowId === windowId && receipt.context.threadId === threadId,
      );
      if (expired === undefined) return { status: "ready", threadId, evidence: [] };
      const granted = this.#authority.resolve(threadId, expired.context.authority.mode);
      if (
        !this.#authority.canAccessWindow(windowId, threadId, expired.context.authority.mode) ||
        granted === undefined ||
        !sameToolActionAuthority(expired.context.authority, granted)
      ) {
        this.#forgetExpiry(windowId, threadId);
        return failedSnapshot(
          threadId,
          { category: "unauthorized", message: "Browser context authority is no longer active." },
          "failed",
        );
      }
      return expiredSnapshot(threadId, expired.context);
    }
    if (threadContexts.length === 1) {
      const single = threadContexts[0];
      if (single === undefined) return { status: "ready", threadId, evidence: [] };
      return this.inspect(windowId, threadId, single.record.contextId);
    }
    const inspected = threadContexts.map((owned) =>
      this.inspect(windowId, threadId, owned.record.contextId),
    );
    const active = inspected.filter(
      (snap) => snap.context !== undefined && snap.failure === undefined,
    );
    if (active.length === 0) {
      const unauthorized = inspected.find((snap) => snap.failure?.category === "unauthorized");
      return (
        unauthorized ??
        failedSnapshot(
          threadId,
          { category: "unavailable", message: "No browser context is available for this thread." },
          "failed",
        )
      );
    }
    return threadSnapshotFromSnapshots(active, threadId);
  }

  /**
   * The live agent pages of one Project's threads in this window (the page in
   * front of each thread), named for a tab strip: the page's title and host, the thread that owns it, and whether
   * its agent is driving it. It reads no text and no picture; a page's picture
   * is read through its own thread's route, under that thread's authority.
   *
   * A page is listed only while this window could still act on it, so a
   * thread whose authority lapsed, another window's page, a dedicated page (the
   * person's own Open), and a page of another Project or mode never appear.
   * `threadTitle` answers for threads the caller can see and says nothing for
   * any other, which leaves that thread's page out.
   */
  listProjectAgentPages(input: {
    readonly windowId: WindowId;
    readonly projectId: string;
    readonly mode: ToolActionAuthority["mode"];
    readonly threadTitle: (threadId: BrowserThreadId) => string | undefined;
    /** A paired device: a page in a stored profile is named but not described. */
    readonly remote: boolean;
  }): ReadonlyArray<ProjectAgentPage> {
    const pages: ProjectAgentPage[] = [];
    // A thread's page in front is the one its own routes show, so it is the
    // one listed: one entry per thread, never a second page the thread's
    // preview would not show.
    const listed = new Set<string>();
    for (const owned of this.#contexts.values()) {
      if (
        listed.has(String(owned.threadId)) ||
        owned.windowId !== input.windowId ||
        owned.dedicated ||
        owned.record.state !== "active" ||
        owned.record.authority.mode !== input.mode ||
        String(owned.record.authority.projectId) !== input.projectId ||
        !this.#authorityIsActive(owned)
      ) {
        continue;
      }
      const threadTitle = input.threadTitle(owned.threadId);
      if (threadTitle === undefined) continue;
      listed.add(String(owned.threadId));
      const agentActive =
        owned.agentActions > 0 ||
        (owned.agentActedAt !== undefined &&
          this.#now() - owned.agentActedAt < AGENT_ACTIVE_LINGER_MS);
      const base = {
        threadId: owned.threadId,
        contextId: owned.record.contextId,
        threadTitle,
        agentActive,
      };
      if (input.remote && storedBrowserProfile(owned.record.policy.profile) !== undefined) {
        pages.push({ ...base, signedIn: true });
        continue;
      }
      const title = owned.observation?.title;
      const host = hostOf(owned.observation?.url);
      pages.push({
        ...base,
        ...(title === undefined || title === "" ? {} : { title }),
        ...(host === undefined ? {} : { host }),
      });
    }
    return pages.slice(0, MAX_PROJECT_AGENT_PAGES);
  }

  /**
   * The thread's Browser as it stands, with a fresh look at the page when the
   * runtime can take one. A page the person drives records no action, so its
   * picture was whatever the agent last saw — usually nothing. A peek records
   * no evidence and takes no authority: it reads what the context already
   * shows, and no more often than the interval however often a preview asks.
   */
  async peekThread(
    windowId: WindowId,
    threadId: BrowserThreadId,
    signal?: AbortSignal,
  ): Promise<BrowserAutomationSnapshot> {
    const owned = this.#current(windowId, threadId);
    if (owned !== undefined) await this.#refreshPicture(owned, signal);
    return this.inspectThread(windowId, threadId);
  }

  /**
   * One context as it stands, with a fresh picture when the last one is
   * stale: the Browser pane that holds a context's id polls this, and an
   * agent's action no longer leaves a picture behind for it.
   */
  async peekContext(
    windowId: WindowId,
    threadId: BrowserThreadId,
    contextId: BrowserContextId,
    signal?: AbortSignal,
    options: { readonly freshPicture?: boolean } = {},
  ): Promise<BrowserAutomationSnapshot> {
    const owned = this.#contexts.get(contextId);
    if (
      owned !== undefined &&
      owned.windowId === windowId &&
      String(owned.threadId) === String(threadId) &&
      // A native page is on screen while its pane shows it, and that pane's
      // poll spends no capture. Minimised, its surface is detached and the
      // dock's card is the only place it is seen, so the card asks for one.
      (owned.record.presentation === "native-live"
        ? options.freshPicture === true
        : options.freshPicture !== false) &&
      this.#authorityIsActive(owned)
    ) {
      await this.#refreshPicture(owned, signal);
    }
    return this.inspect(windowId, threadId, contextId);
  }

  async #refreshPicture(owned: OwnedContext, signal: AbortSignal | undefined): Promise<void> {
    if (this.#expired(owned)) {
      void this.#expireContext(owned);
      return;
    }
    if (
      owned.record.state !== "active" ||
      owned.abort.signal.aborted ||
      !this.#authorityIsActive(owned)
    )
      return;
    // Called on the runtime, never detached: a runtime's peek reaches for its
    // own state, and a bare reference to it arrived there with no `this`.
    const runtime = this.#runtime;
    if (
      owned.credentialFill === undefined &&
      runtime.peek !== undefined &&
      // A live context is "running" for as long as it exists; "waiting" is one
      // still being created, whose page is not there to look at yet.
      owned.status === "running" &&
      !this.#pictureFresh(owned)
    ) {
      const credentialEpoch = owned.credentialEpoch;
      owned.peekedAt = this.#now();
      try {
        const readSignal =
          signal === undefined ? owned.abort.signal : AbortSignal.any([owned.abort.signal, signal]);
        const peeked = await waitForBrowserRuntime(
          runtime.peek(owned.record.contextId, readSignal),
          readSignal,
        );
        if (
          peeked.kind === "interrupted" ||
          owned.record.state !== "active" ||
          !this.#authorityIsActive(owned)
        )
          return;
        if (this.#expired(owned)) {
          void this.#expireContext(owned);
          return;
        }
        const observed = peeked.value;
        if (owned.credentialFill !== undefined || credentialEpoch !== owned.credentialEpoch) return;
        // A fresh picture of the same page is not a new page: keeping the
        // revision lets an agent's next action, which names the revision its
        // last action returned, still run while a preview is open.
        const samePage =
          owned.observation !== undefined &&
          observed.url === owned.observation.url &&
          observed.title === owned.observation.title;
        owned.observation = {
          contextId: owned.record.contextId,
          actionId: owned.record.actionId,
          correlationId: owned.record.correlationId,
          authority: owned.record.authority,
          ...(observed.url === undefined ? {} : { url: observed.url }),
          ...(observed.title === undefined ? {} : { title: observed.title }),
          ...(observed.contentHash === undefined ? {} : { contentHash: observed.contentHash }),
          ...(observed.screenshotDataUrl === undefined
            ? {}
            : { screenshotDataUrl: observed.screenshotDataUrl }),
          ...(observed.faviconDataUrl === undefined ||
          !isBrowserFaviconDataUrl(observed.faviconDataUrl)
            ? {}
            : { faviconDataUrl: observed.faviconDataUrl }),
          ...(observed.viewport === undefined ? {} : { viewport: observed.viewport }),
          revision: samePage ? owned.observationRevision : ++owned.observationRevision,
          observedAt: this.#clock() as BrowserObservation["observedAt"],
          stale: false,
        };
      } catch (error) {
        // The last observation stands; a peek that fails changes nothing for
        // the thread, but the host log says why the preview has no picture.
        console.warn(
          `Octant Browser peek failed: ${(error instanceof Error ? error.message : String(error)).slice(0, 200)}`,
        );
      }
    }
  }

  /**
   * Whether the preview's picture is recent enough to skip a peek. An agent's
   * action no longer takes a picture unless asked, so an observation without
   * one does not count: the preview peeks right after the action instead,
   * at most once per interval.
   */
  #pictureFresh(owned: OwnedContext): boolean {
    if (owned.peekedAt !== undefined && this.#now() - owned.peekedAt < PEEK_INTERVAL_MS) {
      return true;
    }
    const observation = owned.observation;
    if (
      observation?.observedAt === undefined ||
      observation.stale ||
      observation.screenshotDataUrl === undefined
    ) {
      return false;
    }
    return Date.parse(this.#clock()) - Date.parse(observation.observedAt) < PEEK_INTERVAL_MS;
  }

  async releaseThread(
    windowId: WindowId,
    threadId: BrowserThreadId,
    endedBy: "person" | "agent" = "agent",
    actor?: EventActor,
  ): Promise<BrowserAutomationSnapshot> {
    this.#forgetExpiry(windowId, threadId);
    const ownedContexts = [...this.#contexts.values()].filter(
      (owned) => owned.windowId === windowId && owned.threadId === threadId,
    );
    await Promise.all(
      ownedContexts.map(async (owned) => {
        await this.#destroy(owned, "user-requested", "ready", closedBy(endedBy), actor);
        this.#contexts.delete(owned.record.contextId);
      }),
    );
    return { status: "ready", threadId, evidence: [] };
  }

  /**
   * `appQuitting` is the desktop's statement, on this one revoke request, that
   * its app is quitting: the window is leaving with it rather than being closed
   * by the person, so its page keeps its record open and is offered back.
   * `actor` is the request's own.
   */
  async revokeWindow(
    windowId: WindowId,
    revocation?: { readonly appQuitting: boolean; readonly actor: EventActor },
  ): Promise<void> {
    if (this.#executionOwner !== undefined) return;
    this.#forgetExpiry(windowId);
    await Promise.all(
      [...this.#contexts.values()]
        .filter((owned) => owned.windowId === windowId)
        .map(async (owned) => {
          owned.abort.abort();
          // A window closed by the person, and a remote device's session that
          // ended, are ordinary endings and write the end.
          await this.#destroy(
            owned,
            "authority-revoked",
            "interrupted",
            revocation?.appQuitting === true ? "keep" : "authority-ended",
            revocation?.actor,
          );
        }),
    );
  }

  async close(): Promise<void> {
    this.#flowRuns.clear();
    this.#expiredContexts.clear();
    this.#removeProcessExitListener?.();
    this.#removePersonInputListener?.();
    this.#removePairedReclaimedListener?.();
    this.#removeRecordingEndedListener?.();
    for (const contextId of this.#downloadPermissions.keys())
      this.#releaseDownloadPermissions(contextId);
    for (const contextId of this.#stagedUploads.keys()) this.#releaseUploads(contextId);
    for (const owned of this.#contexts.values()) {
      this.#notifyPairedPageEnded(owned.record.contextId);
      owned.abort.abort();
      owned.cancelExpiry?.();
      owned.cancelExpiry = undefined;
      owned.record = stoppedRecord(owned.record, this.#clock(), "shutdown", "stopped");
      owned.status = "interrupted";
    }
    if (this.#sharedRuntime)
      await Promise.all([...this.#contexts.keys()].map((contextId) => this.#safeClose(contextId)));
    else await this.#runtime.closeAll();
  }

  #authorizeCreate(
    request: ToolActionRequest,
    policy: BrowserContextPolicy,
    threadId: BrowserThreadId,
  ): BrowserAutomationFailure | undefined {
    if (this.#executionOwner !== undefined && !this.#executionOwner.isCurrent())
      return { category: "unauthorized", message: "Browser execution owner is no longer current." };
    if (request.approval.kind === "pending" || request.approval.kind === "denied") {
      return { category: "unauthorized", message: "Browser action approval is not active." };
    }
    // Unified choke point: domain policy + granted authority before any runtime port.
    const decision = this.#toolCalls.authorize({
      threadId,
      request,
      arguments: policy,
    });
    if (decision.kind === "deny" || decision.kind === "prompt") {
      return mapToolCallDenial(decision.reason, request);
    }
    // A Private page admits every site at every level (maintainer decision,
    // 2026-11-17; before, only the agent's page at Full access did). A stored
    // profile keeps its site approval per origin, so it never carries the
    // any-site entry, and the entry stands alone.
    if (
      policy.allowedOrigins.includes(ANY_BROWSER_ORIGIN) &&
      (policy.allowedOrigins.length !== 1 || storedBrowserProfile(policy.profile) !== undefined)
    ) {
      return { category: "policy-denied", message: "Browser context policy exceeds host limits." };
    }
    if (
      policy.allowedOrigins.length === 0 ||
      !policy.credentialFieldProtection ||
      policy.maxConcurrentTabs > hostPolicy.maxConcurrentTabs ||
      policy.sessionTimeoutMs > hostPolicy.sessionTimeoutMs ||
      (policy.acceptsLocalCertificate === true && !onlyLoopbackHttpsOrigins(policy.allowedOrigins))
    ) {
      return { category: "policy-denied", message: "Browser context policy exceeds host limits." };
    }
    return undefined;
  }

  /**
   * A stored profile holds sign-ins, so who may open a page in one is decided
   * here, on the server, before any runtime is asked: a paired device, a
   * routine or terminal grant without delegated permission is refused, and so
   * is a thread that is not the profile's Project's. The caller never becomes
   * the person just because session use was explicitly delegated.
   */
  async #authorizeProfile(input: {
    readonly windowId: WindowId;
    readonly threadId?: BrowserThreadId;
    readonly action: ToolActionRequest;
    readonly policy: BrowserContextPolicy;
    readonly profileCaller?: Extract<
      BrowserProfileCaller,
      "person-paired-device" | "remote-device" | "terminal-grant"
    >;
  }): Promise<BrowserAutomationFailure | undefined> {
    if (storedBrowserProfile(input.policy.profile) === undefined) return undefined;
    const caller: BrowserProfileCaller = this.#isUnattendedScope(input.windowId, input.threadId)
      ? "unattended"
      : (input.profileCaller ?? "person");
    const profile = storedBrowserProfile(input.policy.profile);
    const nativeBrowserAvailable = (await this.#runtime.nativeAvailable?.()) === true;
    const delegatedSession =
      caller === "unattended" &&
      profile !== undefined &&
      input.threadId !== undefined &&
      this.#delegatedProfileIsCurrent?.({
        windowId: input.windowId,
        threadId: input.threadId,
        authority: input.action.authority,
        profile,
        origins: input.policy.allowedOrigins,
      }) === true;
    const decision = evaluateBrowserProfileUse({
      profile: input.policy.profile,
      caller,
      delegatedSession,
      nativeBrowserAvailable,
      authority: input.action.authority,
    });
    if (decision.kind === "allowed" && input.policy.profile?.kind === "account") {
      const profileId = input.policy.profile.profileId;
      const rows = await this.#runtime.profiles?.list(false).catch(() => undefined);
      if (
        !rows?.some(
          (entry) =>
            entry.profile.kind === "account" &&
            String(entry.profile.profileId) === String(profileId),
        )
      )
        return {
          category: "unavailable",
          reason: "profile-unavailable",
          message:
            "The named account profile is not available on this host. Choose a local profile explicitly.",
        };
    }
    if (decision.kind === "allowed") return undefined;
    return decision.reason === "profile-unavailable"
      ? { category: "unavailable", reason: decision.reason, message: decision.message }
      : { category: "policy-denied", reason: decision.reason, message: decision.message };
  }

  /**
   * Mark the thread's page as handed to the person to sign in, until the
   * returned release. Windows that show the thread see it and bring the Browser
   * forward; the agent tool holds every other agent action on the page meanwhile.
   */
  holdForPerson(
    windowId: WindowId,
    threadId: BrowserThreadId,
    kind: "sign-in" | "take-over" = "sign-in",
  ): (() => void) | undefined {
    if (this.#executionOwner !== undefined) return undefined;
    const owned = this.#current(windowId, threadId);
    if (owned === undefined) return () => undefined;
    if (this.#expired(owned)) {
      void this.#expireContext(owned);
      return undefined;
    }
    // One hand-off at a time: a second would clear the first's mark early.
    if (owned.waitingForPerson !== undefined) return undefined;
    owned.waitingForPerson = kind;
    this.#handOffRecording(owned, kind === "sign-in" ? "sign-in" : "taken-over");
    // The page outlives the hand-off: a person signing in near the end of the
    // session must not lose the page under them, and the agent gets a moment
    // after Continue to read it. A sign-in ask holds the page for as long as
    // its card waits (see #expired); the release below, which the card's
    // answer, its turn's stop, and its window's or the host's end all reach,
    // puts the page back on a finite deadline.
    owned.keptUntil = this.#now() + HAND_OFF_KEEP_MS;
    this.#scheduleExpiry(owned);
    const release = () => {
      if (owned.credentialFill !== undefined) {
        owned.credentialFill.pendingPersonRelease = release;
        owned.credentialFill.abort.abort();
        return;
      }
      owned.waitingForPerson = undefined;
      owned.releaseTakeOver = undefined;
      if (owned.agentRecording?.stopWhenHandedBack === true) this.#discardRecording(owned);
      owned.keptUntil = this.#now() + AFTER_HAND_OFF_KEEP_MS;
      if (owned.record.state === "active") this.#scheduleExpiry(owned);
      if (kind === "sign-in") {
        for (const listener of this.#pairedSignInSettled) listener(owned.record.contextId);
      }
    };
    return release;
  }

  /**
   * Keeps the thread's page while an upload or download question about it
   * waits on the person. The question has no expiry, and a page that closed
   * under it at its idle deadline would turn the person's later answer into a
   * failure. The release, which every way the question ends reaches, puts the
   * page back on a finite deadline. It grants nothing and marks nothing as the
   * person's: agent calls on the page are admitted as before. The signal is
   * the page's lifetime: it ends when the page closes or is stopped, and the
   * caller withdraws its question with it.
   */
  holdForAsk(
    windowId: WindowId,
    threadId: BrowserThreadId,
  ): { readonly release: () => void; readonly signal?: AbortSignal } {
    const owned = this.#current(windowId, threadId);
    return owned === undefined || owned.record.state !== "active"
      ? { release: () => undefined }
      : { release: this.#holdForAsk(owned), signal: owned.abort.signal };
  }

  #holdForAsk(owned: OwnedContext): () => void {
    owned.waitingAsks += 1;
    this.#scheduleExpiry(owned);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      owned.waitingAsks -= 1;
      if (owned.waitingAsks > 0) return;
      owned.keptUntil = Math.max(owned.keptUntil ?? 0, this.#now() + AFTER_HAND_OFF_KEEP_MS);
      if (owned.record.state === "active") this.#scheduleExpiry(owned);
    };
  }

  /**
   * The person takes the thread's page: every agent Browser call on it is held
   * (the sign-in hold, under another name) until they hand it back. Taking
   * over adds no authority to anyone: it only keeps the agent out, so it needs
   * a person at a window that can see the thread, and it is refused for a
   * routine's window and while the agent's own sign-in ask is open. The route
   * refuses a paired device before this is asked.
   */
  takeOver(windowId: WindowId, threadId: BrowserThreadId): BrowserAutomationSnapshot {
    const owned = this.#current(windowId, threadId);
    if (owned === undefined || owned.record.state !== "active") {
      return failedSnapshot(
        threadId,
        { category: "unavailable", message: "There is no page to take over." },
        "failed",
      );
    }
    if (this.#expired(owned)) {
      void this.#expireContext(owned);
      return snapshot(owned);
    }
    if (!this.#authorityIsActive(owned)) {
      return failedSnapshot(
        threadId,
        { category: "unauthorized", message: "Browser context authority is no longer active." },
        "failed",
      );
    }
    if (this.#isUnattendedScope(windowId)) {
      return failedSnapshot(
        threadId,
        { category: "unauthorized", message: "A routine has no person to take over a page." },
        "failed",
      );
    }
    this.#reclaimPairedLease(owned.record.contextId);
    if (owned.waitingForPerson === "take-over") return snapshot(owned);
    if (owned.waitingForPerson !== undefined) {
      return failedSnapshot(
        threadId,
        { category: "unavailable", message: "The agent asked you to sign in; answer that first." },
        "failed",
      );
    }
    const release = this.holdForPerson(windowId, threadId, "take-over");
    if (release === undefined) return snapshot(owned);
    owned.releaseTakeOver = release;
    // Taking over is using the page: whatever the agent read is now the
    // person's to change.
    this.#notePersonInput(owned);
    return snapshot(owned);
  }

  /**
   * The agent takes the page back from the person's Take over and carries on
   * (maintainer decision, 2026-11-17; before, its calls waited until the
   * person handed the page back). It ends the hold as Hand back does, and the
   * person can take the page over again at any time. A sign-in ask and a page
   * a paired owner device controls are not taken back: the first is the
   * agent's own request, the second the person's from another computer.
   */
  takeBack(windowId: WindowId, threadId: BrowserThreadId): BrowserAutomationSnapshot {
    const owned = this.#current(windowId, threadId);
    if (owned === undefined || owned.record.state !== "active") {
      return failedSnapshot(
        threadId,
        { category: "unavailable", message: "There is no page to take back." },
        "failed",
      );
    }
    this.#takeBack(owned);
    return snapshot(owned);
  }

  #takeBack(owned: OwnedContext): void {
    if (
      owned.waitingForPerson !== "take-over" ||
      owned.releaseTakeOver === undefined ||
      owned.credentialFill !== undefined ||
      this.#pairedLeases.has(owned.record.contextId)
    )
      return;
    owned.releaseTakeOver();
    // What the person did while they held the page is still theirs to have
    // done: the agent's next reading is a fresh one, as after Hand back.
    owned.handedBack = true;
  }

  /** Hand the page back: the agent's next call gets a fresh reading. Same rules as `takeOver`. */
  handBack(windowId: WindowId, threadId: BrowserThreadId): BrowserAutomationSnapshot {
    const owned = this.#current(windowId, threadId);
    if (owned === undefined || owned.record.state !== "active") {
      return failedSnapshot(
        threadId,
        { category: "unavailable", message: "There is no page to hand back." },
        "failed",
      );
    }
    if (this.#expired(owned)) {
      void this.#expireContext(owned);
      return snapshot(owned);
    }
    if (!this.#authorityIsActive(owned) || this.#isUnattendedScope(windowId)) {
      return failedSnapshot(
        threadId,
        { category: "unauthorized", message: "Browser thread is not owned by this window." },
        "failed",
      );
    }
    this.#reclaimPairedLease(owned.record.contextId);
    // Only a take-over ends here; the agent's sign-in ask ends with its card.
    if (owned.releaseTakeOver === undefined) return snapshot(owned);
    owned.releaseTakeOver();
    owned.handedBack = true;
    this.#notePersonInput(owned, false);
    return snapshot(owned);
  }

  /**
   * The person used the page. What the agent's last snapshot named may have
   * moved, so its refs are dropped as a navigation drops them, and its next
   * answer says so once. While they hold the page, using it keeps it open.
   */
  #notePersonInput(owned: OwnedContext, renewLifetime = true): void {
    if (owned.record.state !== "active") return;
    if (renewLifetime && !this.#renewActivity(owned, true)) return;
    owned.personInputs += 1;
    owned.refs = undefined;
  }

  /**
   * Keep the page for an admitted wait's own limit and a short margin. The
   * hold is fixed when the wait is dispatched and bounded by the wait's
   * limit, so a call that hangs past it still cannot extend the page's life.
   */
  #keepThroughWait(owned: OwnedContext, request: BrowserActionRequest): void {
    if (request.kind !== "wait" || owned.waitingForPerson !== undefined) return;
    const waitMs = request.waitFor?.timeoutMs ?? DEFAULT_BROWSER_WAIT_MS;
    const until = this.#now() + waitMs + WAIT_KEEP_MARGIN_MS;
    if ((owned.keptUntil ?? 0) >= until) return;
    owned.keptUntil = until;
    this.#scheduleExpiry(owned);
  }

  #renewActivity(owned: OwnedContext, personInput = false): boolean {
    if (owned.record.state !== "active" || owned.abort.signal.aborted) return false;
    if (this.#expired(owned)) {
      void this.#expireContext(owned);
      return false;
    }
    if (!this.#authorityIsActive(owned)) {
      this.#revokeAuthority(owned);
      return false;
    }
    if (owned.waitingForPerson === undefined) {
      owned.lastActivityAt = this.#now();
      this.#scheduleExpiry(owned);
    } else if (
      personInput &&
      owned.waitingForPerson === "take-over" &&
      (owned.keptUntil ?? 0) < this.#now() + HAND_OFF_KEEP_MS - 60_000
    ) {
      owned.keptUntil = this.#now() + HAND_OFF_KEEP_MS;
      this.#scheduleExpiry(owned);
    }
    return true;
  }

  onPairedLeaseReclaimed(listener: PairedLeaseReclaimedListener): () => void {
    this.#pairedReclaimed.add(listener);
    return () => this.#pairedReclaimed.delete(listener);
  }

  onPairedLeasePageEnded(listener: (contextId: BrowserContextId) => void): () => void {
    this.#pairedPageEnded.add(listener);
    return () => this.#pairedPageEnded.delete(listener);
  }

  onPairedLeaseSignInSettled(listener: (contextId: BrowserContextId) => void): () => void {
    this.#pairedSignInSettled.add(listener);
    return () => this.#pairedSignInSettled.delete(listener);
  }

  #agentActionEnded(owned: OwnedContext): void {
    owned.agentActions -= 1;
    owned.agentActedAt = this.#now();
    if (owned.agentActions > 0) return;
    const waiting = owned.agentIdle.splice(0);
    for (const resume of waiting) resume();
  }

  /** Resolves true once no agent action runs on the page, false if `signal` ends first. */
  #agentActionsSettled(owned: OwnedContext, signal: AbortSignal): Promise<boolean> {
    if (owned.agentActions === 0) return Promise.resolve(!signal.aborted);
    if (signal.aborted) return Promise.resolve(false);
    return new Promise((resolve) => {
      const resume = () => {
        signal.removeEventListener("abort", stop);
        resolve(!signal.aborted);
      };
      const stop = () => {
        const index = owned.agentIdle.indexOf(resume);
        if (index >= 0) owned.agentIdle.splice(index, 1);
        resolve(false);
      };
      owned.agentIdle.push(resume);
      signal.addEventListener("abort", stop, { once: true });
    });
  }

  #reclaimPairedLease(
    contextId: BrowserContextId,
    by: "this-computer" | "another-device" = "this-computer",
  ): void {
    this.#pairedLeases.delete(contextId);
    const owned = this.#contexts.get(contextId);
    if (owned !== undefined) owned.remoteHolder = undefined;
    for (const listener of this.#pairedReclaimed) listener(contextId, by);
  }

  #notifyPairedPageEnded(contextId: BrowserContextId): void {
    this.#pairedLeases.delete(contextId);
    const owned = this.#contexts.get(contextId);
    if (owned !== undefined) owned.remoteHolder = undefined;
    for (const listener of this.#pairedPageEnded) listener(contextId);
  }

  /**
   * A view-only live picture of the thread's headless page, for a local
   * window that may see the thread or a device the person paired. Any number
   * of watchers read the page's one shared picture; a watch neither claims
   * the page nor counts as an agent's action, so the agent keeps acting
   * while it is open. Frames go straight to the watcher and are never kept.
   * `current` and `canSee` are asked again before every frame, so a watcher
   * whose session ends or who may no longer see the thread stops at once.
   */
  watchHeadlessPage(
    threadId: BrowserThreadId,
    canSee: (mode: ToolActionAuthority["mode"]) => boolean,
    signal: AbortSignal,
    current: () => boolean = () => true,
    /** Narrows the watch to this one of the thread's pages. */
    contextId?: BrowserContextId,
  ):
    | { readonly status: "watching"; readonly stream: ReadableStream<Uint8Array> }
    | { readonly status: "refused" } {
    const runtime = this.#runtime;
    const live = (owned: OwnedContext): boolean =>
      owned.record.state === "active" &&
      !owned.dedicated &&
      owned.record.presentation !== "native-live" &&
      owned.record.authority.mode !== THREAD_ROUTE.text &&
      !owned.abort.signal.aborted &&
      !this.#isUnattendedScope(owned.windowId, owned.threadId) &&
      this.#authorityIsActive(owned);
    let found: OwnedContext | undefined;
    for (const owned of this.#contexts.values()) {
      if (
        String(owned.threadId) === String(threadId) &&
        (contextId === undefined || String(owned.record.contextId) === String(contextId)) &&
        live(owned) &&
        canSee(owned.record.authority.mode)
      ) {
        found = owned;
        break;
      }
    }
    if (found === undefined || runtime.watchFrame === undefined || signal.aborted) {
      return { status: "refused" };
    }
    const owned = found;
    const watchFrame = runtime.watchFrame.bind(runtime);
    const cancelled = new AbortController();
    const stopped = AbortSignal.any([owned.abort.signal, signal, cancelled.signal]);
    const encoder = new TextEncoder();
    const line = (event: PairedBrowserStreamEvent) => encoder.encode(`${JSON.stringify(event)}\n`);
    const interval = 1_000 / MAX_PAIRED_BROWSER_FPS;
    let frameId = 0;
    let withheld: PairedBrowserWithheldReason | undefined;
    let lastAt = Number.NEGATIVE_INFINITY;
    const pause = (ms: number) =>
      new Promise<void>((resolve) => {
        if (ms <= 0 || stopped.aborted) return resolve();
        const cancel = defaultSchedule(ms, done);
        function done() {
          cancel();
          stopped.removeEventListener("abort", done);
          resolve();
        }
        stopped.addEventListener("abort", done, { once: true });
      });
    const stream = new ReadableStream<Uint8Array>(
      {
        pull: async (controller) => {
          for (;;) {
            if (!stopped.aborted && (!current() || !canSee(owned.record.authority.mode))) {
              cancelled.abort();
              controller.enqueue(line({ kind: "ended", reason: "revoked" }));
              controller.close();
              return;
            }
            if (stopped.aborted || !live(owned)) {
              if (!signal.aborted && !cancelled.signal.aborted) {
                controller.enqueue(line({ kind: "ended", reason: "page-ended" }));
              }
              controller.close();
              return;
            }
            await pause(lastAt + interval - performance.now());
            if (stopped.aborted) continue;
            lastAt = performance.now();
            const result = await watchFrame(
              owned.record.contextId,
              { protectCredentials: this.#strict(String(owned.threadId)) },
              stopped,
            ).catch(() => ({ status: "unavailable" }) as const);
            // Asked again after the capture, so no frame taken across a revoke
            // goes out.
            if (stopped.aborted || !current() || !canSee(owned.record.authority.mode)) continue;
            if (result.status === "frame") {
              frameId += 1;
              withheld = undefined;
              controller.enqueue(
                line({
                  kind: "frame",
                  frameId,
                  ...result.frame,
                }),
              );
              return;
            }
            if (result.status === "withheld" && result.reason !== withheld) {
              withheld = result.reason;
              controller.enqueue(line({ kind: "withheld", reason: result.reason }));
              return;
            }
          }
        },
        // A watcher that stops reading ends the watch even before its
        // request's own signal says so.
        cancel: () => cancelled.abort(),
      },
      { highWaterMark: 1 },
    );
    return { status: "watching", stream };
  }

  /**
   * Paired-device remote hold over any active, non-dedicated page of the
   * native or the headless Browser (Work or Code, Private or Profile).
   */
  pairedBrowserHost(): PairedBrowserHost {
    const profileKindOf = (owned: OwnedContext): PairedBrowserProfileKind =>
      owned.record.policy.profile?.kind ?? "private";
    const eligible = (owned: OwnedContext | undefined): owned is OwnedContext =>
      owned !== undefined &&
      owned.record.state === "active" &&
      !owned.dedicated &&
      owned.record.authority.mode !== THREAD_ROUTE.text &&
      !owned.abort.signal.aborted &&
      !this.#isUnattendedScope(owned.windowId, owned.threadId) &&
      this.#authorityIsActive(owned) &&
      this.#runtime.pairedControl !== undefined;
    const findThreadContext = (threadId: BrowserThreadId): OwnedContext | undefined => {
      for (const owned of this.#contexts.values()) {
        if (String(owned.threadId) === String(threadId) && eligible(owned)) return owned;
      }
      return undefined;
    };
    const native = async (
      target: PairedBrowserTarget,
      make: (owned: OwnedContext) => PairedBrowserNativeCommand,
      signal?: AbortSignal,
    ) => {
      const owned = this.#contexts.get(target.contextId);
      if (!eligible(owned) || String(target.threadId) !== String(owned.threadId)) {
        return { status: "refused" as const, reason: "unavailable" as const };
      }
      return (
        this.#runtime.pairedControl?.(
          make(owned),
          signal === undefined ? owned.abort.signal : AbortSignal.any([signal, owned.abort.signal]),
        ) ?? { status: "refused" as const, reason: "unavailable" as const }
      );
    };
    return {
      inspectThread: async (threadId, signal) => {
        const owned = findThreadContext(threadId);
        if (owned === undefined) return undefined;
        const record = owned.record;
        const opSignal =
          signal === undefined ? owned.abort.signal : AbortSignal.any([signal, owned.abort.signal]);
        const result = await this.#runtime.pairedControl?.(
          {
            operation: "inspect",
            contextId: owned.record.contextId,
            owner: { windowId: owned.windowId, threadId: owned.threadId },
          },
          opSignal,
        );
        if (
          result?.status !== "target" ||
          this.#contexts.get(owned.record.contextId) !== owned ||
          owned.record !== record ||
          !eligible(owned)
        )
          return undefined;
        const target = decodePairedBrowserTarget({
          threadId: owned.threadId,
          contextId: owned.record.contextId,
          tabId: result.target.tabId,
          documentVersion: result.target.documentVersion,
          profileKind: profileKindOf(owned),
          originPolicyVersion: result.target.originPolicyVersion,
        });
        return {
          target,
          origin: result.target.origin,
          nativeTarget: result.target,
          authorityCurrent: this.#authorityIsActive(owned),
        };
      },
      authorityCurrent: (target) => {
        const owned = this.#contexts.get(target.contextId);
        return eligible(owned) && String(owned.threadId) === String(target.threadId);
      },
      claim: async ({ target, nativeTarget, leaseId, deviceId, deviceName, expiresAt, signal }) => {
        const owned = this.#contexts.get(target.contextId);
        if (!eligible(owned) || this.#pairedLeases.has(target.contextId)) return false;
        // The page is reserved at once: the person's hold refuses the agent's
        // next call while its running action finishes, then the lease starts.
        let releasedHold: (() => void) | undefined;
        if (owned.waitingForPerson === undefined) {
          const release = this.holdForPerson(owned.windowId, owned.threadId, "take-over");
          if (release === undefined) return false;
          owned.releaseTakeOver = release;
          releasedHold = release;
          this.#notePersonInput(owned);
        }
        const reservation = { id: leaseId, deviceId, target };
        this.#pairedLeases.set(target.contextId, reservation);
        owned.remoteHolder = {
          deviceId,
          deviceName: deviceName.slice(0, 128),
          leaseId,
          expiresAt,
        };
        // A window that took the page back meanwhile keeps its hold; only a
        // reservation still this device's gives the page back to the agent.
        const undo = () => {
          if (this.#pairedLeases.get(target.contextId) !== reservation) return;
          this.#pairedLeases.delete(target.contextId);
          owned.remoteHolder = undefined;
          if (releasedHold !== undefined && owned.releaseTakeOver === releasedHold) releasedHold();
        };
        const settled = await this.#agentActionsSettled(
          owned,
          signal === undefined ? owned.abort.signal : AbortSignal.any([signal, owned.abort.signal]),
        );
        if (
          !settled ||
          this.#pairedLeases.get(target.contextId) !== reservation ||
          this.#contexts.get(target.contextId) !== owned ||
          !eligible(owned)
        ) {
          undo();
          return false;
        }
        // The agent's step may have moved the page on (a navigation, a link it
        // followed), so the lease is bound to the page as it stands now. Only
        // a different tab or origin policy is a different page to hold.
        const current = await native(target, (resource) => ({
          operation: "inspect",
          contextId: target.contextId,
          owner: { windowId: resource.windowId, threadId: resource.threadId },
        }));
        if (
          current.status !== "target" ||
          current.target.tabId !== nativeTarget.tabId ||
          current.target.originPolicyVersion !== nativeTarget.originPolicyVersion ||
          this.#pairedLeases.get(target.contextId) !== reservation
        ) {
          undo();
          return false;
        }
        owned.abort.signal.addEventListener(
          "abort",
          () => this.#notifyPairedPageEnded(owned.record.contextId),
          { once: true },
        );
        const result = await native(target, (resource) => ({
          operation: "claim",
          contextId: target.contextId,
          owner: { windowId: resource.windowId, threadId: resource.threadId },
          leaseId,
          target: current.target,
        }));
        if (result.status !== "claimed") {
          undo();
          return false;
        }
        return true;
      },
      frame: async (target, leaseId, signal) => {
        if (this.#pairedLeases.get(target.contextId)?.id !== leaseId) {
          return { status: "refused", reason: "unavailable" };
        }
        return native(
          target,
          (resource) => ({
            operation: "frame",
            contextId: target.contextId,
            owner: { windowId: resource.windowId, threadId: resource.threadId },
            leaseId,
          }),
          signal,
        );
      },
      input: async (target, leaseId, events, signal) => {
        if (this.#pairedLeases.get(target.contextId)?.id !== leaseId) {
          return { status: "refused", reason: "unavailable" };
        }
        const owned = this.#contexts.get(target.contextId);
        if (owned !== undefined) this.#notePersonInput(owned);
        return native(
          target,
          (resource) => ({
            operation: "input",
            contextId: target.contextId,
            owner: { windowId: resource.windowId, threadId: resource.threadId },
            leaseId,
            events,
          }),
          signal,
        );
      },
      fileChoice: async (target, leaseId, chooserId, paths, signal) => {
        if (this.#pairedLeases.get(target.contextId)?.id !== leaseId) {
          return { status: "refused", reason: "unavailable" };
        }
        return native(
          target,
          (resource) => ({
            operation: "file-choice",
            contextId: target.contextId,
            owner: { windowId: resource.windowId, threadId: resource.threadId },
            leaseId,
            chooserId,
            paths,
          }),
          signal,
        );
      },
      release: async (target, leaseId, disposition) => {
        const owned = this.#contexts.get(target.contextId);
        const held = this.#pairedLeases.get(target.contextId);
        if (owned === undefined || String(owned.threadId) !== String(target.threadId)) {
          return { status: "refused", reason: "unavailable" };
        }
        if (disposition === "revoke" && held?.id === leaseId) {
          this.#pairedLeases.delete(target.contextId);
          owned.remoteHolder = undefined;
        }
        const result = await this.#runtime.pairedControl?.(
          {
            operation: "release",
            contextId: target.contextId,
            owner: { windowId: owned.windowId, threadId: owned.threadId },
            leaseId,
            disposition,
          },
          AbortSignal.timeout(3_000),
        );
        if (result?.status !== "released") {
          return {
            status: "refused",
            ...(result?.status === "refused" && result.reason !== undefined
              ? { reason: result.reason }
              : {}),
          };
        }
        const stillOwned =
          held?.id === leaseId && this.#pairedLeases.get(target.contextId) === held;
        if (stillOwned) {
          this.#pairedLeases.delete(target.contextId);
          owned.remoteHolder = undefined;
        }
        if (
          disposition === "hand-back" &&
          stillOwned &&
          this.#contexts.get(target.contextId) === owned &&
          eligible(owned)
        ) {
          owned.releaseTakeOver?.();
          owned.handedBack = true;
          this.#notePersonInput(owned, false);
        }
        return { status: "released" };
      },
    };
  }

  /** Say once, on an agent action's answer, that the person used the page. */
  #withPersonNotice(
    owned: OwnedContext,
    answered: BrowserAutomationSnapshot,
  ): BrowserAutomationSnapshot {
    if (answered.personUsedPage !== undefined) return answered;
    if (owned.personInputs <= owned.announcedPersonInputs) return answered;
    owned.announcedPersonInputs = owned.personInputs;
    return { ...answered, personUsedPage: "used" };
  }

  #scheduleExpiry(owned: OwnedContext): void {
    if (owned.record.state !== "active" && owned.record.state !== "creating") return;
    if (owned.waitingForPerson === "sign-in" || owned.waitingAsks > 0) {
      // Nothing to wait for: the hold's release schedules the next deadline.
      owned.cancelExpiry?.();
      owned.cancelExpiry = undefined;
      return;
    }
    if (staysOpen(owned)) {
      // No deadline, but the thread's authority can still end without a call
      // on the page, which an idle deadline used to clean up after.
      owned.cancelExpiry?.();
      owned.cancelExpiry = this.#schedule(owned.record.policy.sessionTimeoutMs, () => {
        if (this.#authorityIsActive(owned)) this.#scheduleExpiry(owned);
        else this.#revokeAuthority(owned);
      });
      return;
    }
    const deadline = browserContextExpiresAt(owned.record, {
      lastActivityAt: owned.lastActivityAt,
      ...(owned.keptUntil === undefined ? {} : { keptUntil: owned.keptUntil }),
    });
    owned.cancelExpiry?.();
    owned.cancelExpiry = this.#schedule(
      Math.min(MAX_SAFE_TIMER_MS, Math.max(0, deadline - this.#now())),
      () => {
        if (this.#expired(owned)) void this.#expireContext(owned);
        else this.#scheduleExpiry(owned);
      },
    );
  }

  /** The profile a live context keeps its site data in, if the host knows the context. */
  profileOf(contextId: BrowserContextId): BrowserContextPolicy["profile"] {
    return this.#contexts.get(contextId)?.record.policy.profile;
  }

  /**
   * Stop every context that lives in one stored profile. Called when the person
   * signs out of it: a page must not keep a sign-in that was just removed.
   */
  async closeProfile(profile: StoredBrowserProfile): Promise<void> {
    const key = browserProfileKey(profile);
    for (const [id, receipt] of this.#expiredContexts) {
      if (browserProfileKey(receipt.context.policy.profile) === key)
        this.#expiredContexts.delete(id);
    }
    const closing = [...this.#contexts.values()]
      .filter(
        (owned) =>
          browserProfileKey(owned.record.policy.profile) === key &&
          (owned.record.state === "active" || owned.record.state === "creating"),
      )
      .map((owned) => this.#destroy(owned, "user-requested", "stale", "profile-removed"));
    await Promise.allSettled(closing);
  }

  async #queueAction<T>(owned: OwnedContext, action: () => Promise<T>): Promise<T> {
    const previous = owned.actionTail;
    let release!: () => void;
    const completed = new Promise<void>((resolve) => {
      release = resolve;
    });
    owned.actionTail = previous.catch(() => undefined).then(() => completed);
    await previous.catch(() => undefined);
    try {
      return await action();
    } finally {
      release();
    }
  }

  #expired(owned: OwnedContext): boolean {
    if (staysOpen(owned)) return false;
    // A page handed to the person for a sign-in the agent asked for lives as
    // long as that card waits, and the card has no expiry.
    if (owned.waitingForPerson === "sign-in" || owned.waitingAsks > 0) return false;
    return isContextExpired(owned.record, this.#now(), {
      lastActivityAt: owned.lastActivityAt,
      ...(owned.keptUntil === undefined ? {} : { keptUntil: owned.keptUntil }),
    });
  }

  async #destroy(
    owned: OwnedContext,
    reason: BrowserContextRecord["stopReason"],
    status: BrowserWorkspaceStatus,
    pageEnd?: BrowserPageCloseReason | "keep",
    actor?: EventActor,
  ): Promise<void> {
    if (pageEnd !== "keep") this.#notePageEnded(owned, pageEnd ?? pageEndOf(reason), actor);
    else if (owned.pageRecorded) {
      // The app is leaving with the page open: its record stays, and this
      // running host offers it again without waiting for a restart.
      owned.pageRecorded = false;
      this.#pageSessions?.hold(String(owned.record.contextId));
    }
    const creating = owned.record.state === "creating";
    owned.abort.abort();
    owned.cancelExpiry?.();
    owned.cancelExpiry = undefined;
    owned.record = { ...owned.record, state: "stopping" };
    // A creation wait is settled by abort before asynchronous teardown ends.
    if (creating) owned.status = status;
    await this.#safeClose(owned.record.contextId);
    owned.record = stoppedRecord(
      owned.record,
      this.#clock(),
      reason ?? "error",
      reason === "timeout" ? "expired" : "stopped",
    );
    owned.status = status;
    this.#contexts.delete(owned.record.contextId);
  }

  /**
   * The thread's own Browser context. Dedicated contexts are excluded: they
   * belong to the one surface that opened them, so neither the Browser surface
   * nor a later create may attach to, reuse, or replace one.
   */
  #current(windowId: WindowId, threadId: BrowserThreadId): OwnedContext | undefined {
    return [...this.#contexts.values()].find(
      (owned) =>
        owned.windowId === windowId &&
        owned.threadId === threadId &&
        !owned.dedicated &&
        (owned.record.state === "active" || owned.record.state === "creating"),
    );
  }

  #authorityIsActive(owned: OwnedContext): boolean {
    if (
      [...(this.#uploadAdmissions.get(owned.record.contextId) ?? [])].some((current) => !current())
    )
      return false;
    if (this.#executionOwner !== undefined && !this.#executionOwner.isCurrent()) return false;
    const profile = storedBrowserProfile(owned.record.policy.profile);
    if (
      profile !== undefined &&
      this.#isUnattendedScope(owned.windowId, owned.threadId) &&
      this.#delegatedProfileIsCurrent?.({
        windowId: owned.windowId,
        threadId: owned.threadId,
        authority: owned.action.authority,
        profile,
        origins: owned.record.policy.allowedOrigins,
      }) !== true
    )
      return false;
    if (
      !this.#authority.canAccessWindow(
        owned.windowId,
        owned.threadId,
        modeOf(owned.action.authority),
      )
    ) {
      return false;
    }
    const granted = this.#authority.resolve(owned.threadId, modeOf(owned.action.authority));
    return granted !== undefined && authorizeToolAction(owned.action, granted).kind === "allowed";
  }

  #revokeAuthority(owned: OwnedContext): void {
    this.#notePageEnded(owned, "authority-ended");
    owned.abort.abort();
    owned.cancelExpiry?.();
    owned.cancelExpiry = undefined;
    owned.record = stoppedRecord(owned.record, this.#clock(), "authority-revoked", "stopped");
    owned.status = "failed";
    owned.observation = undefined;
    owned.evidence.splice(0);
    owned.failure = {
      category: "unauthorized",
      message: "Browser context authority is no longer active.",
    };
    void this.#safeClose(owned.record.contextId).finally(() => {
      this.#contexts.delete(owned.record.contextId);
    });
  }

  async #expireContext(owned: OwnedContext): Promise<void> {
    if (owned.record.state !== "active" && owned.record.state !== "creating") return;
    this.#markExpired(owned);
    await this.#safeClose(owned.record.contextId);
    this.#contexts.delete(owned.record.contextId);
  }

  #markExpired(owned: OwnedContext): void {
    this.#notePageEnded(owned, "expired");
    owned.abort.abort();
    owned.cancelExpiry?.();
    owned.cancelExpiry = undefined;
    owned.record = stoppedRecord(owned.record, this.#clock(), "timeout", "expired");
    owned.status = "stale";
    owned.failure = browserExpiryFailure(owned.record.policy.profile);
    if (!owned.dedicated) {
      this.#forgetExpiry(owned.windowId, owned.threadId);
      if (this.#expiredContexts.size >= MAX_BROWSER_EXPIRY_RECEIPTS) {
        const oldest = this.#expiredContexts.keys().next().value;
        if (oldest !== undefined) this.#expiredContexts.delete(oldest);
      }
      this.#expiredContexts.set(owned.record.contextId, {
        windowId: owned.windowId,
        context: owned.record,
      });
    }
  }

  /**
   * Records the person's own page in a thread's Browser pane as a Browser
   * session, so that a restart or crash can offer it back. Only what opens a
   * blank page again is kept: never an address, a title, or page content.
   */
  #notePageOpened(
    owned: OwnedContext,
    input: {
      readonly profileCaller?: "person-paired-device" | "remote-device" | "terminal-grant";
      readonly openedByPerson?: boolean | undefined;
      readonly actor?: EventActor | undefined;
      readonly reopensPageId?: string | undefined;
    },
  ): void {
    const authority = owned.record.authority;
    if (
      this.#pageSessions === undefined ||
      authority.mode === THREAD_ROUTE.text ||
      !isRecordedBrowserSession({
        openedByPerson: input.openedByPerson === true,
        mode: authority.mode,
        dedicated: owned.dedicated,
        hostRun: this.#executionOwner !== undefined,
        unattended: this.#isUnattendedScope(owned.windowId),
        terminalGrant: input.profileCaller === "terminal-grant",
      })
    )
      return;
    const sessions = this.#pageSessions;
    const record = (): void => {
      owned.recordPage = undefined;
      sessions.opened(
        {
          pageId: owned.record.contextId,
          threadId: owned.threadId,
          windowId: owned.windowId,
          mode: authority.mode,
          projectId: authority.projectId,
          ...browserPageProfileFacts(owned.record.policy.profile),
        },
        {
          ...(input.actor === undefined ? {} : { actor: input.actor }),
          ...(input.reopensPageId === undefined ? {} : { reopens: input.reopensPageId }),
        },
      );
      owned.pageRecorded = true;
    };
    if (input.reopensPageId === undefined) record();
    else owned.recordPage = record;
  }

  #notePageEnded(
    owned: OwnedContext,
    reason: BrowserPageCloseReason | undefined,
    actor?: EventActor,
  ): void {
    if (!owned.pageRecorded || reason === undefined) return;
    owned.pageRecorded = false;
    this.#pageSessions?.ended(
      String(owned.record.contextId),
      String(owned.threadId),
      reason,
      ...(actor === undefined ? [] : [actor]),
    );
  }

  /** Whether the thread has a page of its own Browser pane open in any window. */
  hasOpenPage(threadId: BrowserThreadId): boolean {
    return [...this.#contexts.values()].some(
      (owned) =>
        String(owned.threadId) === String(threadId) &&
        !owned.dedicated &&
        (owned.record.state === "active" || owned.record.state === "creating"),
    );
  }

  /**
   * Whether the profile a record names still exists on this host. Private,
   * Project and Personal always do; a named account is gone once it is removed.
   * A profile list that cannot be read now answers `unknown`, never `gone`.
   */
  async profileState(profile: BrowserProfile): Promise<"exists" | "gone" | "unknown"> {
    if (profile.kind !== "account") return "exists";
    const profiles = this.#runtime.profiles;
    if (profiles === undefined) return "unknown";
    const rows = await profiles.list(false).catch(() => undefined);
    if (rows === undefined) return "unknown";
    return rows.some(
      (entry) =>
        entry.profile.kind === "account" &&
        String(entry.profile.profileId) === String(profile.profileId),
    )
      ? "exists"
      : "gone";
  }

  #forgetExpiry(windowId: WindowId, threadId?: BrowserThreadId): void {
    for (const [id, receipt] of this.#expiredContexts) {
      if (
        receipt.windowId === windowId &&
        (threadId === undefined || receipt.context.threadId === threadId)
      ) {
        this.#expiredContexts.delete(id);
      }
    }
  }

  #releaseDownloadPermissions(contextId: BrowserContextId): void {
    const watched = this.#downloadPermissions.get(contextId);
    this.#downloadPermissions.delete(contextId);
    for (const release of watched?.values() ?? []) release();
  }

  async #safeClose(contextId: BrowserContextId): Promise<void> {
    this.#releaseDownloadPermissions(contextId);
    this.#notifyPairedPageEnded(contextId);
    this.#releaseUploads(contextId);
    try {
      await this.#runtime.closeContext(contextId);
    } catch {
      // The owned process may already be gone. State remains fail-closed.
    }
  }

  #interruptedAction(owned: OwnedContext): BrowserAutomationSnapshot {
    return owned.record.state === "expired"
      ? snapshot(owned)
      : this.#failure(
          owned,
          { category: "interrupted", message: "The browser action was interrupted." },
          "interrupted",
        );
  }

  #failure(
    owned: OwnedContext,
    failure: BrowserAutomationFailure,
    status: BrowserWorkspaceStatus,
  ): BrowserAutomationSnapshot {
    owned.failure = failure;
    owned.status = status;
    return snapshot(owned);
  }
}

/** The host's deadline settles callers even if a native port ignores abort. */
function waitForBrowserRuntime<T>(
  effect: Promise<T>,
  signal: AbortSignal,
): Promise<{ readonly kind: "completed"; readonly value: T } | { readonly kind: "interrupted" }> {
  return new Promise((resolve, reject) => {
    const interrupted = () => {
      signal.removeEventListener("abort", interrupted);
      resolve({ kind: "interrupted" });
    };
    if (signal.aborted) interrupted();
    else signal.addEventListener("abort", interrupted, { once: true });
    effect.then(
      (value) => {
        signal.removeEventListener("abort", interrupted);
        resolve({ kind: "completed", value });
      },
      (error: unknown) => {
        signal.removeEventListener("abort", interrupted);
        reject(error);
      },
    );
  });
}

/**
 * One line on what an action did to the page, from what the page was before
 * and after. Reading the page changes nothing, so a read says nothing; a page
 * whose text the host withheld (a credential form) cannot be compared.
 */
function describeChange(
  kind: BrowserActionRequest["kind"],
  before: {
    readonly url: string | undefined;
    readonly title: string | undefined;
    readonly contentHash: string | undefined;
  },
  after: {
    readonly url?: string;
    readonly title?: string;
    readonly contentHash?: string;
  },
): string | undefined {
  if (
    kind === "extract-text" ||
    kind === "snapshot" ||
    kind === "screenshot" ||
    kind === "observe-diagnostics" ||
    kind === "audit" ||
    kind === "page-tools" ||
    RECORDING_ACTIONS.has(kind)
  ) {
    return undefined;
  }
  const changes: string[] = [];
  if (after.url !== before.url) changes.push(`Now at ${after.url ?? "a blank page"}.`);
  if (after.title !== before.title && after.title !== undefined) {
    changes.push(`Title is now ${JSON.stringify(after.title.slice(0, 200))}.`);
  }
  if (after.contentHash === undefined) {
    changes.push("The page holds a credential field, so its content was not compared.");
  } else if (before.contentHash !== undefined && after.contentHash !== before.contentHash) {
    changes.push("The page's text changed.");
  } else if (changes.length === 0 && before.contentHash !== undefined) {
    // A field's value is not page text, so filling one changes no hash.
    changes.push(
      kind === "type" || kind === "select" || kind === "upload"
        ? "The field holds the new value; the page's text did not change."
        : "Nothing visible on the page changed.",
    );
  }
  return changes.length === 0 ? undefined : changes.join(" ").slice(0, 1024);
}

/** The address's host, the one part of it a tab strip shows. */
function hostOf(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  try {
    const host = new URL(url).host;
    return host === "" ? undefined : host;
  } catch {
    return undefined;
  }
}

function modeOf(authority: ToolActionAuthority): ToolActionAuthority["mode"] {
  return authority.mode;
}

/**
 * Certificate acceptance is admitted only for a context that can reach nothing
 * but a loopback HTTPS origin. The host, not the renderer, decides that: a
 * request to accept a certificate for any other origin is refused outright
 * rather than quietly downgraded, so no context can be talked into trusting an
 * unverified certificate on the network.
 */
function onlyLoopbackHttpsOrigins(origins: ReadonlyArray<string>): boolean {
  return origins.every((entry) => {
    let url: URL;
    try {
      url = new URL(entry);
    } catch {
      return false;
    }
    return (
      url.protocol === "https:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]")
    );
  });
}

export function createBrowserToolCallAuthorityService(
  authority: BrowserAuthorityResolver,
  clock?: () => string,
  readThreadTaint?: (threadId: string) => ThreadExternalContentTaint,
  readThreadProfileConstraints?: (threadId: string) =>
    | {
        readonly toolConstraints?: ReadonlyArray<string>;
        readonly profileDisplayName?: string;
      }
    | undefined,
): ToolCallAuthorityService {
  return new ToolCallAuthorityService({
    resolveGrantedAuthority: (threadId, mode) => {
      return authority.resolve(threadId as BrowserThreadId, mode);
    },
    resolveLiveFacts: ({ threadId, request }) => {
      const constraints = readThreadProfileConstraints?.(threadId);
      return {
        providerAppManagedTools: "supported" as const,
        host: { computerUseEnabled: true },
        executionPolicy: "approval-gated" as const,
        approvalSatisfied:
          request.approval.kind === "not-required" || request.approval.kind === "approved",
        // A caller that cannot supply the persisted taint projection is not
        // allowed to turn unknown provenance into authority. The production
        // server passes the projection reader explicitly; this fallback keeps
        // direct service construction fail-closed.
        externalContentIngested: readThreadTaint?.(threadId)?.externalContentIngested ?? true,
        ...(constraints?.toolConstraints === undefined
          ? {}
          : { toolConstraints: constraints.toolConstraints }),
        ...(constraints?.profileDisplayName === undefined
          ? {}
          : { profileDisplayName: constraints.profileDisplayName }),
      };
    },
    ...(clock === undefined ? {} : { clock }),
  });
}

function mapToolCallDenial(reason: string, request: ToolActionRequest): BrowserAutomationFailure {
  if (reason.startsWith("Profile ")) {
    return { category: "policy-denied", message: reason };
  }
  if (reason === "unknown-tool" || reason === "argument-schema-invalid") {
    return { category: "invalid", message: "Browser capability request is invalid." };
  }
  if (reason === "mode-capability-denied") {
    return {
      category: "policy-denied",
      message: "Browser automation is unavailable in this mode.",
    };
  }
  if (
    reason === "granted-authority-missing" ||
    reason === "authority-mismatch" ||
    reason === "mcp-cannot-claim-core"
  ) {
    return { category: "unauthorized", message: "Browser action authority is invalid." };
  }
  if (reason === "provider-capability-unsupported") {
    return {
      category: "unavailable",
      message: "The provider does not support app-managed browser tools.",
    };
  }
  return {
    category: "policy-denied",
    message: `Browser tool call denied (${reason}) for ${request.capability.id}.`,
  };
}

function expiredSnapshot(
  threadId: BrowserThreadId,
  context: BrowserContextRecord,
): BrowserAutomationSnapshot {
  return {
    status: "stale",
    threadId,
    context,
    evidence: [],
    failure: browserExpiryFailure(context.policy.profile),
  };
}

/**
 * A Private page the person opened at this computer stays until they close it:
 * what it holds is kept nowhere else, so an idle deadline threw away a page
 * they had only stopped looking at.
 */
function staysOpen(owned: OwnedContext): boolean {
  return (
    owned.openedByPerson &&
    owned.record.state === "active" &&
    storedBrowserProfile(owned.record.policy.profile) === undefined
  );
}

function snapshot(owned: OwnedContext): BrowserAutomationSnapshot {
  return {
    status: owned.status,
    threadId: owned.threadId,
    context: owned.record,
    ...(owned.observation === undefined ? {} : { observation: owned.observation }),
    evidence: [...owned.evidence],
    ...(owned.failure === undefined ? {} : { failure: owned.failure }),
    ...(owned.waitingForPerson === undefined ? {} : { waitingForPerson: owned.waitingForPerson }),
    ...(staysOpen(owned) ? { staysOpen: true as const } : {}),
    ...(owned.remoteHolder === undefined ? {} : { remoteHolder: owned.remoteHolder }),
    ...(owned.recording === undefined
      ? {}
      : {
          recording: {
            by: owned.recording.by,
            startedAt: owned.recording.startedAt as UtcTimestamp,
            ...(owned.recording.ended === undefined
              ? {}
              : {
                  ended: {
                    at: owned.recording.ended.at as UtcTimestamp,
                    reason: owned.recording.ended.reason,
                  },
                }),
          },
        }),
  };
}

function contextInspectWeight(state: BrowserContextRecord["state"]): number {
  return state === "active" ? 2 : state === "creating" ? 1 : 0;
}

function threadSnapshotFromSnapshots(
  snapshots: ReadonlyArray<BrowserAutomationSnapshot>,
  threadId: BrowserThreadId,
): BrowserAutomationSnapshot {
  const ordered = [...snapshots].sort((left, right) => {
    const leftWeight =
      left.context?.state === "active" ? 2 : left.context?.state === "creating" ? 1 : 0;
    const rightWeight =
      right.context?.state === "active" ? 2 : right.context?.state === "creating" ? 1 : 0;
    return rightWeight - leftWeight;
  });
  const primary = ordered[0];
  if (primary === undefined) {
    return failedSnapshot(
      threadId,
      { category: "unavailable", message: "No browser context is available for this thread." },
      "failed",
    );
  }
  const contexts: BrowserContextObservation[] = ordered
    .slice(0, MAX_BROWSER_THREAD_CONTEXTS)
    .map((snap) => ({
      context: snap.context as BrowserContextRecord,
      ...(snap.observation === undefined ? {} : { observation: snap.observation }),
    }));
  return {
    status: primary.status,
    threadId,
    context: primary.context,
    ...(primary.observation === undefined ? {} : { observation: primary.observation }),
    contexts,
    evidence: [...primary.evidence],
    ...(primary.failure === undefined ? {} : { failure: primary.failure }),
    ...(primary.waitingForPerson === undefined
      ? {}
      : { waitingForPerson: primary.waitingForPerson }),
    ...(primary.remoteHolder === undefined ? {} : { remoteHolder: primary.remoteHolder }),
  };
}

function failedSnapshot(
  threadId: BrowserThreadId,
  failure: BrowserAutomationFailure,
  status: BrowserWorkspaceStatus,
): BrowserAutomationSnapshot {
  return { status, threadId, evidence: [], failure };
}

function closedBy(endedBy: "person" | "agent"): BrowserPageCloseReason {
  return endedBy === "agent" ? "closed-by-agent" : "closed-by-person";
}

/** What ending a context for this reason means for its Browser session record; a shutdown writes none. */
function pageEndOf(reason: BrowserContextRecord["stopReason"]): BrowserPageCloseReason | undefined {
  if (reason === "authority-revoked") return "authority-ended";
  if (reason === "timeout") return "expired";
  if (reason === "error") return "runtime-lost";
  if (reason === "shutdown") return undefined;
  return "closed-by-person";
}

function stoppedRecord(
  record: BrowserContextRecord,
  stoppedAt: string,
  stopReason: NonNullable<BrowserContextRecord["stopReason"]>,
  state: BrowserContextRecord["state"],
): BrowserContextRecord {
  return {
    ...record,
    state,
    stoppedAt: stoppedAt as BrowserContextRecord["stoppedAt"],
    stopReason,
  };
}

function defaultSchedule(delayMs: number, callback: () => void): () => void {
  const timer = setTimeout(callback, delayMs);
  timer.unref?.();
  return () => clearTimeout(timer);
}

function originOfUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : undefined;
  } catch {
    return undefined;
  }
}
