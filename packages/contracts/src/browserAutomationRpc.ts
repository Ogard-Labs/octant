import { FolderBoundRoute, ThreadRoute } from "./threadRoute";
import { BrowserAgentAvailability } from "./taskAccess";
import { NonNegativeInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { personDecides } from "./hostAnswer";
import { Schema } from "effect";
import {
  BrowserActionRequest,
  BrowserAutomationFailure,
  BrowserContextId,
  BrowserContextPolicy,
  BrowserContextRecord,
  BrowserObservation,
  BrowserThreadId,
  BrowserViewportSize,
  BrowserDownloadSource,
  BrowserRecordingEnding,
  MAX_BROWSER_THREAD_CONTEXTS,
  MAX_BROWSER_UPLOAD_FILE_COUNT_LIMIT,
} from "./browserAutomation";
import { StoredBrowserProfile } from "./browserProfiles";
import {
  ToolActionAuthority,
  ToolActionCancellation,
  ToolActionRequest,
  ToolApprovalId,
  ToolEvidence,
} from "./toolActions";
import { BrowserPageReopenOffer } from "./browserPageSessions";
import { BrowserProfileChoice } from "./projectBrowser";
import { PairedBrowserLeaseId, PairedBrowserTarget } from "./pairedBrowserControl";
import { AggregateVersion } from "./events";
import { UtcTimestamp } from "./events";

export const BrowserWorkspaceStatus = Schema.Literals([
  "ready",
  "running",
  "waiting",
  "unavailable",
  "interrupted",
  "failed",
  "stale",
]);
export type BrowserWorkspaceStatus = typeof BrowserWorkspaceStatus.Type;

export const BrowserThreadScopeRequest = Schema.Struct({
  threadId: BrowserThreadId,
  mode: ThreadRoute,
});
export type BrowserThreadScopeRequest = typeof BrowserThreadScopeRequest.Type;

export const BrowserThreadScope = Schema.Struct({
  threadId: BrowserThreadId,
  authority: ToolActionAuthority,
});
export type BrowserThreadScope = typeof BrowserThreadScope.Type;

/** A one origin, one window approval shown while a managed turn is waiting. */
export const BrowserToolApproval = Schema.Struct({
  approvalId: ToolApprovalId,
  threadId: BrowserThreadId,
  mode: ThreadRoute,
  origin: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(2048)),
  /**
   * The Project or Personal profile the page lives in, when it is in one. A
   * signed-in page acts as the person's account, so the prompt names the profile
   * and a grant covers that (origin, profile) pair and nothing wider.
   */
  profile: Schema.optional(StoredBrowserProfile),
  profileLabel: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256))),
  /**
   * How many browser extensions are on in that profile, when any are. They can
   * read and change what the agent reads there, so the prompt says so.
   */
  extensionCount: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 }))),
  /**
   * Set when the agent asks to save a download a page started into the
   * thread's workspace: the file, by name, size and sniffed type. Such an
   * approval covers that file once and is never remembered.
   */
  download: Schema.optional(
    Schema.Struct({
      name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
      sizeBytes: NonNegativeInt,
      mediaType: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
      source: Schema.optional(BrowserDownloadSource),
    }),
  ),
  /**
   * Set when the agent asks to upload files to the page rather than to open
   * it: the files, by name and size, that would leave this computer. Such an
   * approval covers those files once and is never remembered.
   */
  upload: Schema.optional(
    Schema.Struct({
      files: Schema.Array(
        Schema.Struct({
          name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
          sizeBytes: NonNegativeInt,
        }),
      ).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_BROWSER_UPLOAD_FILE_COUNT_LIMIT)),
    }),
  ),
  /**
   * Set when the agent asks the person to sign in on the page rather than to
   * open it: the agent waits, the person signs in themselves, and Continue
   * hands the page back. Never remembered.
   */
  signIn: Schema.optional(
    Schema.Struct({
      reason: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(300))),
    }),
  ),
  /** One exact-source script; never a remembered origin permission. */
  script: Schema.optional(Schema.Struct({ source: Schema.String.check(Schema.isMaxLength(8192)) })),
  /**
   * One call of a tool the page declares for agents: the tool's name, as the
   * page wrote it, and the arguments the agent chose, as JSON. Never remembered.
   */
  pageTool: Schema.optional(
    Schema.Struct({
      name: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.-]{1,64}$/)),
      arguments: Schema.String.check(Schema.isMaxLength(4096)),
    }),
  ),
  /**
   * One thread secret typed into a page field via `octant_browser` `type-secret`:
   * names only the secret's label, never its value. Never remembered.
   */
  secretInput: Schema.optional(
    Schema.Struct({
      label: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(80)),
    }),
  ),
  requestedAt: UtcTimestamp,
}).annotate(personDecides);
export type BrowserToolApproval = typeof BrowserToolApproval.Type;

export const BrowserToolApprovalList = Schema.Array(BrowserToolApproval);
export type BrowserToolApprovalList = typeof BrowserToolApprovalList.Type;

export const BrowserToolApprovalDecision = Schema.Struct({
  approvalId: ToolApprovalId,
  decision: Schema.Literals(["approved", "denied"]),
  /**
   * Set on an approval that should survive the prompt: the host remembers the
   * origin in shell settings and later requests for it settle approved without
   * asking again, until the person forgets it in Settings.
   */
  remember: Schema.optional(Schema.Boolean),
  /**
   * "Allow all sites in this profile": on a site approval for a page in a
   * stored profile, the host remembers the profile itself, so no later site in
   * that profile asks until the person forgets it in Settings. Ignored on a
   * Private page, which has no profile to remember.
   */
  rememberProfile: Schema.optional(Schema.Boolean),
});
export type BrowserToolApprovalDecision = typeof BrowserToolApprovalDecision.Type;

export const BrowserContextCreateCommand = Schema.Struct({
  threadId: BrowserThreadId,
  action: ToolActionRequest,
  policy: BrowserContextPolicy,
  /**
   * Ask for a context of this Open's own rather than the thread's shared one.
   * The Browser surface keeps exactly one context per thread; a
   * Local servers Open needs its own, because a second classified server must
   * neither take over nor destroy the first server's session.
   */
  dedicated: Schema.optional(Schema.Boolean),
  /**
   * Ask for a context of this Open's own only while the thread's shared
   * context is live; otherwise this Open becomes the shared context. A
   * Browser tab opened from the tool row asks this way. The host decides as it
   * registers the context, so two tabs that open together, or a tab and the
   * agent, cannot both become the shared page or both be handed it.
   */
  ownPageWhenShared: Schema.optional(Schema.Boolean),
  /**
   * The page a restart took that this Open reopens. The host honours it only
   * while the caller holds that page's reservation (the offer's claim), and a
   * successful Open then ends the old record as reopened.
   */
  reopenPageId: Schema.optional(BrowserContextId),
  /**
   * The size of the pane that will show the page. A headless page reaches the
   * person as a picture, so it opens at this size to be read at full size. The
   * desktop app sizes its own view and takes no notice of it.
   */
  viewport: Schema.optional(BrowserViewportSize),
});
export type BrowserContextCreateCommand = typeof BrowserContextCreateCommand.Type;

/**
 * A read of one context. A headless page gets a fresh picture unless
 * `freshPicture` is `false`; a page shown in the window gets one only when
 * `freshPicture` is `true`, which the minimised Browser card asks for because
 * that page is then off screen. The pane that shows the page never asks.
 */
export const BrowserContextInspectCommand = Schema.Struct({
  contextId: BrowserContextId,
  threadId: BrowserThreadId,
  freshPicture: Schema.optional(Schema.Boolean),
});
export type BrowserContextInspectCommand = typeof BrowserContextInspectCommand.Type;

export const BrowserThreadContextCommand = Schema.Struct({
  threadId: BrowserThreadId,
  leaseId: Schema.optional(PairedBrowserLeaseId),
});
export type BrowserThreadContextCommand = typeof BrowserThreadContextCommand.Type;

/**
 * A read of the thread's current Browser. The host takes a fresh picture of a
 * live page for it unless `freshPicture` is `false`; a preview that is not on
 * screen asks only whether the session still lives and spends no capture.
 */
export const BrowserThreadInspectCommand = Schema.Struct({
  threadId: BrowserThreadId,
  freshPicture: Schema.optional(Schema.Boolean),
});
export type BrowserThreadInspectCommand = typeof BrowserThreadInspectCommand.Type;

export const BrowserActionCommand = BrowserActionRequest;
export type BrowserActionCommand = typeof BrowserActionCommand.Type;

export const BrowserContextCancelCommand = Schema.Struct({
  contextId: BrowserContextId,
  threadId: BrowserThreadId,
  cancellation: ToolActionCancellation,
});
export type BrowserContextCancelCommand = typeof BrowserContextCancelCommand.Type;

export const BrowserContextStopCommand = Schema.Struct({
  contextId: BrowserContextId,
  threadId: BrowserThreadId,
});
export type BrowserContextStopCommand = typeof BrowserContextStopCommand.Type;

export const BrowserContextObservation = Schema.Struct({
  context: BrowserContextRecord,
  observation: Schema.optional(BrowserObservation),
});
export type BrowserContextObservation = typeof BrowserContextObservation.Type;

export const BrowserAutomationSnapshot = Schema.Struct({
  agentAvailability: Schema.optional(BrowserAgentAvailability),
  status: BrowserWorkspaceStatus,
  threadId: BrowserThreadId,
  context: Schema.optional(BrowserContextRecord),
  observation: Schema.optional(BrowserObservation),
  contexts: Schema.optional(
    Schema.Array(BrowserContextObservation).check(Schema.isMaxLength(MAX_BROWSER_THREAD_CONTEXTS)),
  ),
  evidence: Schema.Array(ToolEvidence),
  failure: Schema.optional(BrowserAutomationFailure),
  /**
   * A page a restart or crash took, offered back. Present only on the thread's
   * own read, for the host's person, while the thread has no page open.
   */
  reopenOffer: Schema.optional(BrowserPageReopenOffer),
  /**
   * The page is the person's and every agent Browser call on it is held:
   * `sign-in` when the agent handed it over to sign in (a window showing the
   * thread brings its Browser forward), `take-over` when the person took it.
   */
  waitingForPerson: Schema.optional(Schema.Literals(["sign-in", "take-over"])),
  /** The page has no idle deadline: it stays until the person closes it. */
  staysOpen: Schema.optional(Schema.Literal(true)),
  /** Set when a person-paired device holds a live remote control lease on this page. */
  remoteHolder: Schema.optional(
    Schema.Struct({
      deviceId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
      deviceName: Schema.String.check(Schema.isMaxLength(128)),
      leaseId: PairedBrowserLeaseId,
      expiresAt: UtcTimestamp,
    }),
  ),
  /**
   * The page's one running recording: who records it and since when. The
   * person's recording wins over an agent's. `ended` says it stopped taking
   * frames on its own, when and why; it is kept at its stop as before, unless
   * the Browser that held it exited.
   */
  recording: Schema.optional(
    Schema.Struct({
      by: Schema.Literals(["agent", "person"]),
      startedAt: UtcTimestamp,
      ended: Schema.optional(Schema.Struct({ at: UtcTimestamp, reason: BrowserRecordingEnding })),
    }),
  ),
  /** Returned to the person-paired device that opened a live lease through Take over. */
  pairedLease: Schema.optional(
    Schema.Struct({
      leaseId: PairedBrowserLeaseId,
      expiresAt: UtcTimestamp,
      target: PairedBrowserTarget,
    }),
  ),
  /**
   * Set on an agent action's answer once: the person used the page since the
   * agent last looked (`used`), or took the page and handed it back so the
   * agent's call was answered with a fresh snapshot instead of running
   * (`handed-back`). Absent from every poll of the page.
   */
  personUsedPage: Schema.optional(Schema.Literals(["used", "handed-back"])),
});
export type BrowserAutomationSnapshot = typeof BrowserAutomationSnapshot.Type;

/** A local person's default for one task; it is a choice of store, never access. */
export const BrowserTaskProfileReadCommand = Schema.Struct({
  threadId: BrowserThreadId,
  mode: FolderBoundRoute,
});
export type BrowserTaskProfileReadCommand = typeof BrowserTaskProfileReadCommand.Type;

export const BrowserTaskProfileSelectCommand = Schema.Struct({
  threadId: BrowserThreadId,
  mode: FolderBoundRoute,
  expectedVersion: AggregateVersion,
  profile: BrowserProfileChoice,
  expectedContextId: Schema.optional(BrowserContextId),
  /** The current address the person sees; never a page's form values or storage. */
  url: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096))),
}).annotate(personDecides);
export type BrowserTaskProfileSelectCommand = typeof BrowserTaskProfileSelectCommand.Type;

export const BrowserTaskProfileState = Schema.Struct({
  threadId: BrowserThreadId,
  mode: FolderBoundRoute,
  version: AggregateVersion,
  profile: BrowserProfileChoice,
  contextId: Schema.optional(BrowserContextId),
});
export type BrowserTaskProfileState = typeof BrowserTaskProfileState.Type;

export const BrowserTaskProfileSelection = Schema.Struct({
  selection: BrowserTaskProfileState,
  browser: BrowserAutomationSnapshot,
});
export type BrowserTaskProfileSelection = typeof BrowserTaskProfileSelection.Type;

export const decodeBrowserTaskProfileReadCommand = Schema.decodeUnknownSync(
  BrowserTaskProfileReadCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserTaskProfileSelectCommand = Schema.decodeUnknownSync(
  BrowserTaskProfileSelectCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserTaskProfileState = Schema.decodeUnknownSync(
  BrowserTaskProfileState,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserTaskProfileSelection = Schema.decodeUnknownSync(
  BrowserTaskProfileSelection,
  STRICT_DECODE_OPTIONS,
);

export const decodeBrowserThreadScopeRequest = Schema.decodeUnknownSync(
  BrowserThreadScopeRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserThreadScope = Schema.decodeUnknownSync(
  BrowserThreadScope,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserToolApproval = Schema.decodeUnknownSync(
  BrowserToolApproval,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserToolApprovalList = Schema.decodeUnknownSync(
  BrowserToolApprovalList,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserToolApprovalDecision = Schema.decodeUnknownSync(
  BrowserToolApprovalDecision,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserContextCreateCommand = Schema.decodeUnknownSync(
  BrowserContextCreateCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserContextInspectCommand = Schema.decodeUnknownSync(
  BrowserContextInspectCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserThreadContextCommand = Schema.decodeUnknownSync(
  BrowserThreadContextCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserThreadInspectCommand = Schema.decodeUnknownSync(
  BrowserThreadInspectCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserActionCommand = Schema.decodeUnknownSync(
  BrowserActionCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserContextCancelCommand = Schema.decodeUnknownSync(
  BrowserContextCancelCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserContextStopCommand = Schema.decodeUnknownSync(
  BrowserContextStopCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserAutomationSnapshot = Schema.decodeUnknownSync(
  BrowserAutomationSnapshot,
  STRICT_DECODE_OPTIONS,
);
