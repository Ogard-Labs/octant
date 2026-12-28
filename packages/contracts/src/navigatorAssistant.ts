import { THREAD_ROUTE } from "./threadProtocol";
import { Schema } from "effect";
import { GuidString, NonEmptyTrimmedString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadId } from "./threadId";
import { ApprovalOutsideContent } from "./contentProvenance";
import { UtcTimestamp } from "./events";
import { ImageInputCapability, ProviderInstanceId, ProviderModelId } from "./providers";
import { ProjectColor } from "./projects";
import { SettingsDeepLink } from "./settings";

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
  mode: Schema.Literals([THREAD_ROUTE.folder, THREAD_ROUTE.checkout]),
  threadTitle: NonEmptyTrimmedString,
  projectTitle: Schema.optional(NonEmptyTrimmedString),
};

/** One thread a start-thread card would start. */
const NavigatorProposalNewThread = Schema.Struct({
  /** The Work or Code Project the thread would start in, as the host resolved it. */
  projectId: GuidString,
  projectTitle: NonEmptyTrimmedString,
  mode: Schema.Literals([THREAD_ROUTE.folder, THREAD_ROUTE.checkout]),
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
    mode: Schema.Literals([THREAD_ROUTE.folder, THREAD_ROUTE.checkout]),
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

export const decodeNavigatorOpenRequest = Schema.decodeUnknownSync(
  NavigatorOpenRequest,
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
  mode: Schema.Literals([THREAD_ROUTE.folder, THREAD_ROUTE.checkout]),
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
