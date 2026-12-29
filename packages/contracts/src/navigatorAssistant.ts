import { FolderBoundRoute, ThreadRoute } from "./threadRoute";
import { Schema } from "effect";
import { AgentRunId } from "./agentRun";
import {
  GuidString,
  NonEmptyTrimmedString,
  NonNegativeInt,
  STRICT_DECODE_OPTIONS,
} from "./schemaPrimitives";
import { ThreadId } from "./threadId";
import { ApprovalOutsideContent } from "./contentProvenance";
import { UtcTimestamp } from "./events";
import { HostId } from "./host";
import { ImageInputCapability, ProviderInstanceId, ProviderModelId } from "./providers";
import { ProjectColor, ProjectId } from "./projects";
import { SettingsDeepLink } from "./settings";
import { CoordinatorProgressLine } from "./threadLiveTurn";
import { ActiveWorkIssue, ActiveWorkPullRequest, MAX_ACTIVE_WORK_LINKS } from "./activeWork";

/**
 * One provider/model pair a Navigator role is pinned to. Selecting a pair
 * configures nothing about the provider itself: credentials, activation, and
 * capability honesty stay with the provider registry, and every send still
 * fails closed at execution time.
 */
export const NavigatorAssistantModelRef = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
});
export type NavigatorAssistantModelRef = typeof NavigatorAssistantModelRef.Type;

/** Built-in bot avatars, in picker order. Only the identifier travels with settings. */
export const BOT_AVATAR_IDS = [
  "scout",
  "iris",
  "pixel",
  "echo",
  "polaris",
  "kit",
  "beacon",
  "puck",
  "halo",
  "bolt",
  "owl",
  "fin",
  "rover",
  "luna",
  "bloom",
  "byte",
  "comet",
  "crab",
  "pilot",
  "nova",
  "wisp",
  "orbit",
  "pip",
  "moth",
  "atlas",
  "panda",
  "diver",
  "ember",
  "rook",
  "whisk",
  "vane",
  "jelly",
  "hopper",
  "shade",
  "pebble",
  "jet",
  "acorn",
  "chime",
  "hex",
  "sprout",
] as const;
export const BotAvatarId = Schema.Literals(BOT_AVATAR_IDS);
export type BotAvatarId = typeof BotAvatarId.Type;

/** Use the same theme palette as Project marks. */
export const BotAvatarColor = ProjectColor;
export type BotAvatarColor = typeof BotAvatarColor.Type;
export const BOT_AVATAR_COLORS = BotAvatarColor.literals;

/**
 * Navigator settings section.
 *
 * `defaultProvider` is the model Navigator converses with. Absent means
 * Navigator reports itself unavailable with a settings deep link — never a
 * silent fallback to some other configured model.
 *
 * `visionReviewer` is consulted only when the default model cannot read
 * images: it reviews the image and returns text into the primary model's
 * conversation, and never becomes the conversation model.
 */
export const NavigatorAssistantSettings = Schema.Struct({
  /** Older clients omit the avatar. Choosing the original robot writes null. */
  avatar: Schema.optional(Schema.NullOr(BotAvatarId)),
  /** A named palette role, or null to restore the automatic color. */
  avatarColor: Schema.optional(Schema.NullOr(BotAvatarColor)),
  defaultProvider: Schema.optional(NavigatorAssistantModelRef),
  visionReviewer: Schema.optional(NavigatorAssistantModelRef),
});
export type NavigatorAssistantSettings = typeof NavigatorAssistantSettings.Type;

/**
 * One message of the host-owned Navigator conversation, folded by the server
 * the way every other Navigator fact is: a renderer never reconstructs a turn.
 */
export const NavigatorAssistantTranscriptMessage = Schema.Struct({
  role: Schema.Literals(["user", "assistant"]),
  text: Schema.String,
  createdAt: UtcTimestamp,
});
export type NavigatorAssistantTranscriptMessage = typeof NavigatorAssistantTranscriptMessage.Type;

/**
 * Server-owned Navigator snapshot.
 *
 * `status` is honest readiness: `unconfigured` means no default model is set,
 * and `settingsTarget` names the exact Settings destination that fixes it.
 * `threadId` is the one host-owned Navigator conversation once it has been
 * lazily created; the thread stays hidden from every thread listing.
 * `transcript` is that same conversation, so every Navigator surface reads one
 * conversation rather than keeping its own; it is empty until the conversation
 * exists, which is not the same fact as Navigator being unconfigured.
 * `imageInput` reports the configured default model's image capability as the
 * host currently knows it — `unknown` is not `supported`.
 */
export const NavigatorAssistantSnapshot = Schema.Struct({
  status: Schema.Literals(["ready", "unconfigured"]),
  settingsTarget: SettingsDeepLink,
  threadId: Schema.NullOr(ThreadId),
  transcript: Schema.Array(NavigatorAssistantTranscriptMessage),
  defaultProvider: Schema.NullOr(NavigatorAssistantModelRef),
  imageInput: ImageInputCapability,
  visionReviewer: Schema.NullOr(NavigatorAssistantModelRef),
});
export type NavigatorAssistantSnapshot = typeof NavigatorAssistantSnapshot.Type;

/**
 * Renderer commands for the Navigator surface. `open-conversation` is the
 * explicit act of opening Navigator: it creates the host-owned conversation if
 * this host has none and puts it on the configured model, so the surface can
 * show that thread with the shared Chat workspace. Turns are sent through the
 * ordinary Chat commands, under Chat's own checks. Navigator has no mutation
 * commands: anything that would change app state must go through the existing
 * command surfaces after the user confirms it, never through this endpoint.
 */
export const NavigatorAssistantCommand = Schema.Struct({
  kind: Schema.Literal("open-conversation"),
});
export type NavigatorAssistantCommand = typeof NavigatorAssistantCommand.Type;

export const NavigatorAssistantCommandResult = Schema.Struct({
  kind: Schema.Literal("conversation-opened"),
  snapshot: NavigatorAssistantSnapshot,
});
export type NavigatorAssistantCommandResult = typeof NavigatorAssistantCommandResult.Type;

/**
 * A Navigator request the host refused. `unconfigured` carries the settings
 * deep link so the renderer can offer the exact fix instead of a dead end.
 */
export const NavigatorAssistantFailure = Schema.Struct({
  category: Schema.Literals(["unconfigured", "invalid", "conflict", "unavailable"]),
  message: NonEmptyTrimmedString,
  settingsTarget: Schema.optional(SettingsDeepLink),
});
export type NavigatorAssistantFailure = typeof NavigatorAssistantFailure.Type;

/**
 * The durable fact that this host bound its one Navigator conversation.
 *
 * The binding is journaled rather than held in memory or a side file because
 * losing it would strand the previous conversation: the thread stays committed
 * and hidden, and the host would mint a second one. Replaying this event
 * rebuilds the binding, so the Navigator conversation survives a restart with
 * its transcript intact. Host identity is not repeated in the payload — the
 * journal stamps `hostId` on every envelope it commits.
 */
export const NavigatorAssistantThreadBound = Schema.Struct({
  threadId: ThreadId,
  boundAt: UtcTimestamp,
});
export type NavigatorAssistantThreadBound = typeof NavigatorAssistantThreadBound.Type;

/** Journaled Navigator event names. Append-only wire facts; never renamed. */
export const NAVIGATOR_ASSISTANT_EVENT_NAMES = {
  threadBound: "navigator-assistant.thread-bound@1",
  selectionSaved: "navigator-assistant.selection-saved@1",
  selectionRemoved: "navigator-assistant.selection-removed@1",
  selectionsCleared: "navigator-assistant.selections-cleared@1",
} as const;

export const decodeNavigatorAssistantThreadBound = Schema.decodeUnknownSync(
  NavigatorAssistantThreadBound,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorAssistantModelRef = Schema.decodeUnknownSync(
  NavigatorAssistantModelRef,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorAssistantSettings = Schema.decodeUnknownSync(
  NavigatorAssistantSettings,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorAssistantSnapshot = Schema.decodeUnknownSync(
  NavigatorAssistantSnapshot,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorAssistantCommand = Schema.decodeUnknownSync(
  NavigatorAssistantCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorAssistantCommandResult = Schema.decodeUnknownSync(
  NavigatorAssistantCommandResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorAssistantFailure = Schema.decodeUnknownSync(
  NavigatorAssistantFailure,
  STRICT_DECODE_OPTIONS,
);

/** The name of Navigator's own tool: what it asks the person to let it do. */
export const NAVIGATOR_TOOL_NAME = "octant_navigator";

/** The longest message Navigator may ask to send into a thread. */
export const MAX_NAVIGATOR_THREAD_MESSAGE_LENGTH = 8_000;
/** The longest title Navigator may give a thread it asks to start. */
export const MAX_NAVIGATOR_THREAD_TITLE_LENGTH = 120;
/** How much of a setting's value a card shows; the host holds the whole value. */
export const MAX_NAVIGATOR_SETTING_VALUE_TEXT_LENGTH = 2_000;
/** How many Navigator proposals may wait on the person at once, host-wide. */
export const MAX_PENDING_NAVIGATOR_PROPOSALS = 16;
/** How many threads one start-thread card may start. */
export const MAX_NAVIGATOR_START_THREADS = 4;

export const NavigatorProposalId = GuidString.pipe(Schema.brand("NavigatorProposalId"));
export type NavigatorProposalId = typeof NavigatorProposalId.Type;

const NavigatorProposalThread = {
  /** The folder or checkout thread Navigator named, as the host resolved it. */
  threadId: GuidString,
  mode: FolderBoundRoute,
  threadTitle: NonEmptyTrimmedString,
  projectTitle: Schema.optional(NonEmptyTrimmedString),
};

/** One thread a start-thread card would start. */
const NavigatorProposalNewThread = Schema.Struct({
  /** The folder or checkout Project the thread would start in, as the host resolved it. */
  projectId: GuidString,
  projectTitle: NonEmptyTrimmedString,
  mode: FolderBoundRoute,
  title: NonEmptyTrimmedString.check(Schema.isMaxLength(MAX_NAVIGATOR_THREAD_TITLE_LENGTH)),
  /** The thread's first message. */
  message: NonEmptyTrimmedString.check(Schema.isMaxLength(MAX_NAVIGATOR_THREAD_MESSAGE_LENGTH)),
});

/**
 * What Navigator asked to do. Every field is what the host resolved when it
 * was asked, so the card shows the thread and the value the confirm acts on,
 * never the model's own description of them.
 */
export const NavigatorProposalAction = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("message-thread"),
    ...NavigatorProposalThread,
    message: NonEmptyTrimmedString.check(Schema.isMaxLength(MAX_NAVIGATOR_THREAD_MESSAGE_LENGTH)),
  }),
  Schema.Struct({ kind: Schema.Literal("stop-thread"), ...NavigatorProposalThread }),
  Schema.Struct({
    kind: Schema.Literal("start-thread"),
    /** The threads one confirm starts, in the order they start. */
    threads: Schema.Array(NavigatorProposalNewThread).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_NAVIGATOR_START_THREADS),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("change-setting"),
    /** The setting's key in the app's settings. */
    setting: NonEmptyTrimmedString,
    /** The value now and the value asked for, as JSON text. */
    before: Schema.String.check(Schema.isMaxLength(MAX_NAVIGATOR_SETTING_VALUE_TEXT_LENGTH)),
    after: Schema.String.check(Schema.isMaxLength(MAX_NAVIGATOR_SETTING_VALUE_TEXT_LENGTH)),
  }),
]);
export type NavigatorProposalAction = typeof NavigatorProposalAction.Type;

/**
 * One thing Navigator asked to do, waiting for the person. Nothing happens
 * until the person confirms it, and no answer covers a later ask.
 */
export const NavigatorProposal = Schema.Struct({
  proposalId: NavigatorProposalId,
  /** Navigator's own conversation, where the card is shown. */
  threadId: ThreadId,
  action: NavigatorProposalAction,
  /** Present when Navigator has read outside content, naming what it read. */
  outsideContent: Schema.optional(ApprovalOutsideContent),
  requestedAt: UtcTimestamp,
});
export type NavigatorProposal = typeof NavigatorProposal.Type;

export const NavigatorProposalList = Schema.Struct({
  kind: Schema.Literal("navigator-proposal-list"),
  proposals: Schema.Array(NavigatorProposal).check(
    Schema.isMaxLength(MAX_PENDING_NAVIGATOR_PROPOSALS),
  ),
});
export type NavigatorProposalList = typeof NavigatorProposalList.Type;

export const NavigatorProposalDecision = Schema.Struct({
  proposalId: NavigatorProposalId,
  decision: Schema.Literals(["confirm", "decline"]),
});
export type NavigatorProposalDecision = typeof NavigatorProposalDecision.Type;

export const NavigatorProposalDecisionResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("navigator-proposal-confirmed") }),
  Schema.Struct({ kind: Schema.Literal("navigator-proposal-declined") }),
  /** Answered already, withdrawn, or raised for another window. */
  Schema.Struct({ kind: Schema.Literal("navigator-proposal-gone") }),
  /** The person confirmed, and the host could not do it; nothing changed. */
  Schema.Struct({
    kind: Schema.Literal("navigator-proposal-not-applied"),
    message: NonEmptyTrimmedString,
  }),
]);
export type NavigatorProposalDecisionResult = typeof NavigatorProposalDecisionResult.Type;

/** How many things Navigator may have asked one window to show and not yet shown. */
export const MAX_PENDING_NAVIGATOR_OPENS = 8;

/**
 * Something Navigator asked the window that sent its turn to show: one of the
 * person's threads, or a Settings page. Showing changes nothing, so it waits
 * for no answer; the window takes each request once and opens it.
 */
export const NavigatorOpenRequest = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("open-thread"),
    requestId: GuidString,
    mode: FolderBoundRoute,
    threadId: GuidString,
  }),
  Schema.Struct({
    kind: Schema.Literal("open-settings"),
    requestId: GuidString,
    target: SettingsDeepLink,
  }),
]);
export type NavigatorOpenRequest = typeof NavigatorOpenRequest.Type;

export const NavigatorOpenRequestList = Schema.Struct({
  kind: Schema.Literal("navigator-open-list"),
  opens: Schema.Array(NavigatorOpenRequest).check(Schema.isMaxLength(MAX_PENDING_NAVIGATOR_OPENS)),
});
export type NavigatorOpenRequestList = typeof NavigatorOpenRequestList.Type;

export const encodeNavigatorOpenRequestList = Schema.encodeSync(NavigatorOpenRequestList);
export const decodeNavigatorOpenRequest = Schema.decodeUnknownSync(
  Schema.Union([NavigatorOpenRequest, Schema.toType(NavigatorOpenRequest)]),
  STRICT_DECODE_OPTIONS,
);

/** How many threads Navigator's panel follows for one window; older ones drop off. */
export const MAX_NAVIGATOR_FOLLOWED_THREADS = 8;

/**
 * A thread Navigator started or messaged through a card the person confirmed
 * in this window, as the host knew it then. How the thread is doing now is the
 * window's own reading, never this record's.
 */
export const NavigatorFollowedThread = Schema.Struct({
  mode: FolderBoundRoute,
  threadId: GuidString,
  title: NonEmptyTrimmedString,
  act: Schema.Literals(["started", "messaged"]),
  actedAt: UtcTimestamp,
});
export type NavigatorFollowedThread = typeof NavigatorFollowedThread.Type;

/** Newest first. */
export const NavigatorFollowedThreadList = Schema.Struct({
  kind: Schema.Literal("navigator-followed-list"),
  threads: Schema.Array(NavigatorFollowedThread).check(
    Schema.isMaxLength(MAX_NAVIGATOR_FOLLOWED_THREADS),
  ),
});
export type NavigatorFollowedThreadList = typeof NavigatorFollowedThreadList.Type;

export const decodeNavigatorFollowedThread = Schema.decodeUnknownSync(
  NavigatorFollowedThread,
  STRICT_DECODE_OPTIONS,
);

export const decodeNavigatorProposal = Schema.decodeUnknownSync(
  NavigatorProposal,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorProposalId = Schema.decodeUnknownSync(NavigatorProposalId);
export const decodeNavigatorProposalDecision = Schema.decodeUnknownSync(
  NavigatorProposalDecision,
  STRICT_DECODE_OPTIONS,
);

/** Maximum explicit saved selections remembered across restarts. Separate from Recent's 8-entry cap. */
export const MAX_NAVIGATOR_SAVED_SELECTIONS = 64;

/** Maximum candidates returned by Navigator's Browse picker. */
export const MAX_NAVIGATOR_SAVED_CANDIDATES = 400;

/** Maximum deduplicated decisions carried in one on-demand briefing. */
export const MAX_NAVIGATOR_BRIEFING_DECISIONS = 128;

/**
 * Stable canonical key for an explicit saved selection, derived strictly from
 * immutable identity (never titles), so identical titles across Projects never
 * collide and unavailable entries can be unfollowed by opaque id alone.
 */
export const NavigatorSavedSelectionId = NonEmptyTrimmedString.check(Schema.isMaxLength(160)).pipe(
  Schema.brand("NavigatorSavedSelectionId"),
);
export type NavigatorSavedSelectionId = typeof NavigatorSavedSelectionId.Type;

/**
 * Durable identity of one explicitly followed work stream in Navigator.
 *
 * Permanent Project conversations are identified by `(hostId, mode, projectId)`
 * so they can be followed before any message is sent or conversation thread is
 * lazily bound. Ordinary threads, workers, and named coordinators carry their
 * stable `threadId` alongside `hostId`, `mode`, and `projectId`.
 */
export const NavigatorSavedTarget = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("thread"),
    hostId: HostId,
    mode: ThreadRoute,
    projectId: Schema.NullOr(ProjectId),
    threadId: ThreadId,
  }),
  Schema.Struct({
    kind: Schema.Literal("project-conversation"),
    hostId: HostId,
    mode: FolderBoundRoute,
    projectId: ProjectId,
  }),
]);
export type NavigatorSavedTarget = typeof NavigatorSavedTarget.Type;

/**
 * Append-only journal event payloads for explicit saved selections.
 *
 * Only opaque identities and timestamps enter the journal — never thread
 * titles, Project names, summaries, progress lines, or decisions — so revoking
 * access leaves no private details behind in replayable history.
 */
export const NavigatorSavedSelectionSaved = Schema.Struct({
  selectionId: NavigatorSavedSelectionId,
  target: NavigatorSavedTarget,
  savedAt: UtcTimestamp,
});
export type NavigatorSavedSelectionSaved = typeof NavigatorSavedSelectionSaved.Type;

export const NavigatorSavedSelectionRemoved = Schema.Struct({
  selectionId: NavigatorSavedSelectionId,
  removedAt: UtcTimestamp,
});
export type NavigatorSavedSelectionRemoved = typeof NavigatorSavedSelectionRemoved.Type;

export const NavigatorSavedSelectionsCleared = Schema.Struct({
  clearedAt: UtcTimestamp,
});
export type NavigatorSavedSelectionsCleared = typeof NavigatorSavedSelectionsCleared.Type;

export const NavigatorSavedEntryRole = Schema.Literals([
  "thread",
  "worker",
  "coordinator",
  "project-conversation",
]);
export type NavigatorSavedEntryRole = typeof NavigatorSavedEntryRole.Type;

/**
 * Verified live states for an accessible saved selection.
 *
 * `idle` represents an active thread or untouched permanent Project
 * conversation with no turn under way and no settled mark — distinct from
 * `finished` / `settled`. Stale and unavailable work live on the separate
 * unavailable arm so they are never confused with completion.
 */
export const NavigatorSavedAccessibleState = Schema.Literals([
  "needs-you",
  "failed",
  "blocked",
  "working",
  "waiting",
  "paused",
  "finished",
  "idle",
  "settled",
]);
export type NavigatorSavedAccessibleState = typeof NavigatorSavedAccessibleState.Type;

export const NavigatorSavedUnavailableState = Schema.Literals(["stale", "unavailable"]);
export type NavigatorSavedUnavailableState = typeof NavigatorSavedUnavailableState.Type;

export const NavigatorSavedEntryState = Schema.Union([
  NavigatorSavedAccessibleState,
  NavigatorSavedUnavailableState,
]);
export type NavigatorSavedEntryState = typeof NavigatorSavedEntryState.Type;

/** Where opening a saved entry or briefing evidence link takes the person. */
export const NavigatorSavedOpenTarget = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("thread"),
    hostId: HostId,
    mode: ThreadRoute,
    threadId: ThreadId,
    projectId: Schema.NullOr(ProjectId),
    /** Underlying request/approval/ask identifier when opening a specific pending decision. */
    requestId: Schema.optional(NonEmptyTrimmedString),
    /** Child subagent run identifier when opening a subagent approval or question. */
    childRunId: Schema.optional(AgentRunId),
  }),
  Schema.Struct({
    kind: Schema.Literal("project-conversation"),
    hostId: HostId,
    mode: FolderBoundRoute,
    projectId: ProjectId,
    threadId: Schema.optional(ThreadId),
  }),
]);
export type NavigatorSavedOpenTarget = typeof NavigatorSavedOpenTarget.Type;

export const NavigatorSavedOwnerCoordinator = Schema.Struct({
  threadId: ThreadId,
  title: NonEmptyTrimmedString,
});
export type NavigatorSavedOwnerCoordinator = typeof NavigatorSavedOwnerCoordinator.Type;

/**
 * One explicit saved selection as resolved live for the requesting window.
 *
 * When access is revoked or the selection cannot be reached, the `unavailable`
 * arm omits title, Project name, progress line, owner, and pending decisions
 * by schema construction so no restricted text can leak across the wire.
 */
export const NavigatorSavedEntry = Schema.Union([
  Schema.Struct({
    access: Schema.Literal("accessible"),
    selectionId: NavigatorSavedSelectionId,
    target: NavigatorSavedTarget,
    savedAt: UtcTimestamp,
    role: NavigatorSavedEntryRole,
    hostId: HostId,
    hostName: NonEmptyTrimmedString,
    projectId: Schema.NullOr(ProjectId),
    projectName: Schema.optional(NonEmptyTrimmedString),
    title: NonEmptyTrimmedString,
    state: NavigatorSavedAccessibleState,
    progress: Schema.optional(CoordinatorProgressLine),
    pendingDecisionCount: NonNegativeInt,
    ownerCoordinator: Schema.optional(NavigatorSavedOwnerCoordinator),
    openTarget: NavigatorSavedOpenTarget,
    updatedAt: Schema.optional(UtcTimestamp),
  }),
  Schema.Struct({
    access: Schema.Literal("unavailable"),
    selectionId: NavigatorSavedSelectionId,
    target: NavigatorSavedTarget,
    savedAt: UtcTimestamp,
    state: NavigatorSavedUnavailableState,
    reason: NonEmptyTrimmedString,
  }),
]);
export type NavigatorSavedEntry = typeof NavigatorSavedEntry.Type;

/** One eligible ordinary thread, worker, coordinator, or permanent Project conversation in Browse. */
export const NavigatorSavedCandidate = Schema.Struct({
  selectionId: NavigatorSavedSelectionId,
  target: NavigatorSavedTarget,
  role: NavigatorSavedEntryRole,
  hostId: HostId,
  hostName: NonEmptyTrimmedString,
  projectId: Schema.NullOr(ProjectId),
  projectName: Schema.optional(NonEmptyTrimmedString),
  title: NonEmptyTrimmedString,
  state: NavigatorSavedAccessibleState,
  progress: Schema.optional(CoordinatorProgressLine),
  ownerCoordinator: Schema.optional(NavigatorSavedOwnerCoordinator),
  saved: Schema.Boolean,
  updatedAt: Schema.optional(UtcTimestamp),
});
export type NavigatorSavedCandidate = typeof NavigatorSavedCandidate.Type;

export const NavigatorSavedCandidateList = Schema.Struct({
  kind: Schema.Literal("navigator-saved-candidates"),
  candidates: Schema.Array(NavigatorSavedCandidate).check(
    Schema.isMaxLength(MAX_NAVIGATOR_SAVED_CANDIDATES),
  ),
});
export type NavigatorSavedCandidateList = typeof NavigatorSavedCandidateList.Type;

export const NavigatorBriefingDecisionKind = Schema.Literals([
  "approval",
  "question",
  "decision",
  "ask",
]);
export type NavigatorBriefingDecisionKind = typeof NavigatorBriefingDecisionKind.Type;

/**
 * One deduplicated decision needing the person across followed selections.
 *
 * `origin` always names the original worker or thread that owns the request so
 * opening it takes the person straight to the source decision, even when both
 * a coordinator and its worker are followed.
 */
export const NavigatorBriefingDecision = Schema.Struct({
  decisionId: NonEmptyTrimmedString,
  kind: NavigatorBriefingDecisionKind,
  prompt: NonEmptyTrimmedString,
  requestedAt: UtcTimestamp,
  origin: Schema.Struct({
    hostId: HostId,
    hostName: NonEmptyTrimmedString,
    mode: ThreadRoute,
    projectId: Schema.NullOr(ProjectId),
    projectName: Schema.optional(NonEmptyTrimmedString),
    threadId: ThreadId,
    threadTitle: NonEmptyTrimmedString,
    /** Underlying request/approval/ask identifier so opening preserves exact request identity. */
    requestId: Schema.optional(NonEmptyTrimmedString),
    /** Subagent run identifier when the decision belongs to a child subagent run. */
    childRunId: Schema.optional(AgentRunId),
  }),
  ownerCoordinator: Schema.optional(NavigatorSavedOwnerCoordinator),
  sourceSelectionIds: Schema.Array(NavigatorSavedSelectionId).check(Schema.isMinLength(1)),
});
export type NavigatorBriefingDecision = typeof NavigatorBriefingDecision.Type;

/** One verified per-selection item inside an on-demand briefing. */
export const NavigatorBriefingItem = Schema.Struct({
  selectionId: NavigatorSavedSelectionId,
  target: NavigatorSavedTarget,
  hostId: HostId,
  hostName: NonEmptyTrimmedString,
  projectId: Schema.NullOr(ProjectId),
  projectName: Schema.optional(NonEmptyTrimmedString),
  role: NavigatorSavedEntryRole,
  title: NonEmptyTrimmedString,
  state: NavigatorSavedAccessibleState,
  whatChanged: NonEmptyTrimmedString,
  blockedBy: Schema.optional(NonEmptyTrimmedString),
  nextStepOwner: NonEmptyTrimmedString,
  progress: Schema.optional(CoordinatorProgressLine),
  openTarget: NavigatorSavedOpenTarget,
  pullRequests: Schema.Array(ActiveWorkPullRequest).check(
    Schema.isMaxLength(MAX_ACTIVE_WORK_LINKS),
  ),
  issues: Schema.Array(ActiveWorkIssue).check(Schema.isMaxLength(MAX_ACTIVE_WORK_LINKS)),
  updatedAt: Schema.optional(UtcTimestamp),
});
export type NavigatorBriefingItem = typeof NavigatorBriefingItem.Type;

/**
 * On-demand briefing produced only when the person explicitly triggers
 * **Report back**. Scrubbed in place whenever access to any Project or thread
 * is revoked so restricted details leave both the open view and the saved
 * briefing immediately without waiting for another report.
 */
export const NavigatorBriefing = Schema.Struct({
  generatedAt: UtcTimestamp,
  decisions: Schema.Array(NavigatorBriefingDecision).check(
    Schema.isMaxLength(MAX_NAVIGATOR_BRIEFING_DECISIONS),
  ),
  blockers: Schema.Array(NavigatorBriefingItem).check(
    Schema.isMaxLength(MAX_NAVIGATOR_SAVED_SELECTIONS),
  ),
  updates: Schema.Array(NavigatorBriefingItem).check(
    Schema.isMaxLength(MAX_NAVIGATOR_SAVED_SELECTIONS),
  ),
  unavailableCount: NonNegativeInt,
  staleCount: NonNegativeInt,
  scrubbedForAccessChange: Schema.optional(Schema.Literal(true)),
});
export type NavigatorBriefing = typeof NavigatorBriefing.Type;

export const NavigatorSavedFollowingState = Schema.Struct({
  kind: Schema.Literal("navigator-saved-following-state"),
  entries: Schema.Array(NavigatorSavedEntry).check(
    Schema.isMaxLength(MAX_NAVIGATOR_SAVED_SELECTIONS),
  ),
  uniqueDecisionCount: NonNegativeInt,
  briefing: Schema.NullOr(NavigatorBriefing),
});
export type NavigatorSavedFollowingState = typeof NavigatorSavedFollowingState.Type;

export const NavigatorSaveFollowingInput = Schema.Struct({
  target: NavigatorSavedTarget,
});
export type NavigatorSaveFollowingInput = typeof NavigatorSaveFollowingInput.Type;

export const NavigatorRemoveFollowingInput = Schema.Struct({
  selectionId: NavigatorSavedSelectionId,
});
export type NavigatorRemoveFollowingInput = typeof NavigatorRemoveFollowingInput.Type;

export const NavigatorResolveOpenInput = Schema.Struct({
  target: NavigatorSavedOpenTarget,
  /** Optional canonical decision ID when clicking Open original request from a briefing. */
  decisionId: Schema.optional(NonEmptyTrimmedString),
});
export type NavigatorResolveOpenInput = typeof NavigatorResolveOpenInput.Type;

/**
 * Result of a live server access recheck performed right before opening a saved
 * selection or briefing decision. When access was revoked or the computer is
 * unreachable, the host refuses navigation and returns the freshly scrubbed
 * state snapshot so open views stay consistent immediately.
 */
export const NavigatorResolveOpenResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("navigator-saved-open-authorized"),
    openTarget: NavigatorSavedOpenTarget,
  }),
  Schema.Struct({
    kind: Schema.Literal("navigator-saved-open-unavailable"),
    state: NavigatorSavedUnavailableState,
    reason: NonEmptyTrimmedString,
    stateSnapshot: NavigatorSavedFollowingState,
  }),
]);
export type NavigatorResolveOpenResult = typeof NavigatorResolveOpenResult.Type;

export const decodeNavigatorSavedSelectionId = Schema.decodeUnknownSync(NavigatorSavedSelectionId);
export const decodeNavigatorSavedTarget = Schema.decodeUnknownSync(
  NavigatorSavedTarget,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorSavedSelectionSaved = Schema.decodeUnknownSync(
  NavigatorSavedSelectionSaved,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorSavedSelectionRemoved = Schema.decodeUnknownSync(
  NavigatorSavedSelectionRemoved,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorSavedSelectionsCleared = Schema.decodeUnknownSync(
  NavigatorSavedSelectionsCleared,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorSavedEntry = Schema.decodeUnknownSync(
  NavigatorSavedEntry,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorSavedCandidate = Schema.decodeUnknownSync(
  NavigatorSavedCandidate,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorSavedCandidateList = Schema.decodeUnknownSync(
  NavigatorSavedCandidateList,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorBriefing = Schema.decodeUnknownSync(
  NavigatorBriefing,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorSavedFollowingState = Schema.decodeUnknownSync(
  NavigatorSavedFollowingState,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorSaveFollowingInput = Schema.decodeUnknownSync(
  NavigatorSaveFollowingInput,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorRemoveFollowingInput = Schema.decodeUnknownSync(
  NavigatorRemoveFollowingInput,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorResolveOpenInput = Schema.decodeUnknownSync(
  NavigatorResolveOpenInput,
  STRICT_DECODE_OPTIONS,
);
export const decodeNavigatorResolveOpenResult = Schema.decodeUnknownSync(
  NavigatorResolveOpenResult,
  STRICT_DECODE_OPTIONS,
);
