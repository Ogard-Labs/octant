import { MOVE_WIRE_KEYS } from "./threadMoveWire";
import { CanvasVersion } from "./canvas";
/**
 * A thread's cards about the person's linked computers: the agent's request
 * that the person link a computer, and the person's answer to it. Its own
 * entry point, so a window loads these only with the card that reads them.
 */

import { Schema } from "effect";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";
import { HubMemberId } from "./hubAndSpokes";
import { FolderBoundRoute, ThreadRoute } from "./threadRoute";
import { FolderThreadAccess } from "./folderThreads";
import { AnyAttachmentMediaType } from "./attachmentMediaType";

const bounded = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));

/** The legacy route travels with an ID so older computers can address the same thread. */
export const MovedThreadReference = Schema.Struct({
  mode: ThreadRoute,
  threadId: GuidString,
});
export type MovedThreadReference = typeof MovedThreadReference.Type;

/** An agent's request that the person link a computer; the card's id. */
export const ComputerLinkRequestId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("ComputerLinkRequestId"),
);
export type ComputerLinkRequestId = typeof ComputerLinkRequestId.Type;

export const ENVIRONMENT_LINK_EVENT_NAMES = {
  linkRequested: "environment.link-requested@1",
  linkAnswered: "environment.link-answered@1",
  computerForgotten: "environment.computer-forgotten@1",
} as const;

/**
 * An agent asked the person to link a computer. Neither the address nor the
 * reason is kept: the card shows them while it waits, and the journal keeps
 * only that the thread asked and which listed computer it named.
 */
export const EnvironmentLinkRequested = Schema.Struct({
  requestId: ComputerLinkRequestId,
  thread: MovedThreadReference,
  memberId: Schema.optional(HubMemberId),
  occurredAt: UtcTimestamp,
});
export type EnvironmentLinkRequested = typeof EnvironmentLinkRequested.Type;

export const ComputerLinkAnswer = Schema.Literals(["linked", "declined", "cancelled", "failed"]);
export type ComputerLinkAnswer = typeof ComputerLinkAnswer.Type;

/** The person's answer to a link card, or its close when the thread went away or asked again. */
export const EnvironmentLinkAnswered = Schema.Struct({
  requestId: ComputerLinkRequestId,
  thread: MovedThreadReference,
  outcome: ComputerLinkAnswer,
  /** Only when linked: the computer the person linked. */
  memberId: Schema.optional(HubMemberId),
  /** Only when linked: the level this computer gives it, where it keeps one. */
  level: Schema.optional(FolderThreadAccess),
  occurredAt: UtcTimestamp,
});
export type EnvironmentLinkAnswered = typeof EnvironmentLinkAnswered.Type;

/**
 * An agent forgot a computer. The removal itself is journaled by the hub's
 * Remove, the spoke's Leave or its own grant change; this names the thread
 * whose agent did it.
 */
export const EnvironmentComputerForgotten = Schema.Struct({
  thread: MovedThreadReference,
  memberId: HubMemberId,
  how: Schema.Literals(["removed-from-hub", "left-hub", "grants-ended"]),
  occurredAt: UtcTimestamp,
});
export type EnvironmentComputerForgotten = typeof EnvironmentComputerForgotten.Type;

/** A link card while it waits, as a window or a phone reads it. */
export const PendingComputerLinkRequest = Schema.Struct({
  requestId: ComputerLinkRequestId,
  /** The person's own words for the computer, as the agent passed them on. */
  name: bounded(256),
  reason: bounded(500),
  address: Schema.optional(bounded(256)),
  /** A listed computer the agent named. */
  memberName: Schema.optional(bounded(256)),
  level: Schema.optional(FolderThreadAccess),
  /** New direct links, or a fresh approval of the named computer. */
  joined: Schema.Array(Schema.Struct({ memberId: HubMemberId, name: bounded(256) })).check(
    Schema.isMaxLength(16),
  ),
  requestedAt: UtcTimestamp,
});
export type PendingComputerLinkRequest = typeof PendingComputerLinkRequest.Type;

export const MoveSuggestion = Schema.Struct({
  requestId: GuidString,
  reason: bounded(512),
  fromDevice: Schema.optional(Schema.Literal(true)),
  name: Schema.optional(bounded(256)),
  destination: Schema.optional(GuidString),
  /** Only a hint to show an editable, client-written message during review. */
  suggestContinuation: Schema.optional(Schema.Literal(true)),
});
export type MoveSuggestion = typeof MoveSuggestion.Type;
export const ThreadMoveRequestsRead = Schema.Struct({
  status: Schema.Literal("read"),
  /** The agent's request that the person link a computer, while it waits. */
  link: Schema.optional(PendingComputerLinkRequest),
  move: Schema.optional(MoveSuggestion),
});
export type ThreadMoveRequestsRead = typeof ThreadMoveRequestsRead.Type;

/**
 * The person's answer to a link card: the computer they linked (one listed
 * since the agent asked), that they declined, or that linking failed.
 */
export const ThreadMoveRequestCommand = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("request-move"), thread: MovedThreadReference }),
  Schema.Struct({
    kind: Schema.Literal("dismiss-move"),
    thread: MovedThreadReference,
    requestId: GuidString,
  }),
  Schema.Struct({
    kind: Schema.Literal("link-answer"),
    thread: MovedThreadReference,
    requestId: ComputerLinkRequestId,
    answer: Schema.Literals(["linked", "declined", "failed"]),
    memberId: Schema.optional(HubMemberId),
  }),
]);
export type ThreadMoveRequestCommand = typeof ThreadMoveRequestCommand.Type;

export const ThreadMoveRequestOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("answered"),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.Literals(["no-such-request", "not-joined", "refused"]),
  }),
]);
export type ThreadMoveRequestOutcome = typeof ThreadMoveRequestOutcome.Type;

export const decodeThreadMoveRequestsRead = Schema.decodeUnknownSync(
  ThreadMoveRequestsRead,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveRequestCommand = Schema.decodeUnknownSync(
  ThreadMoveRequestCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveRequestOutcome = Schema.decodeUnknownSync(
  ThreadMoveRequestOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeMovedThreadReference = Schema.decodeUnknownSync(
  MovedThreadReference,
  STRICT_DECODE_OPTIONS,
);

const gitObjectId = Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/));
const moveDigest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const source = { threadId: GuidString };
const destination = { destination: GuidString };
const provider = { provider: GuidString, model: bounded(256) };
const projectReference = {
  projectId: GuidString,
  bindingRevisionId: GuidString,
};
const MoveProjectChoice = Schema.Struct(projectReference);
export type MoveProjectChoice = typeof MoveProjectChoice.Type;
const choice = { projectChoice: Schema.optional(MoveProjectChoice) };
const newFilePaths = Schema.Array(bounded(1024));
const selection = { selectedUntracked: Schema.optional(newFilePaths) };
const projectMatches = {
  status: Schema.Literal("projects"),
  projects: Schema.Array(Schema.Struct({ ...projectReference, name: bounded(256) })).check(
    Schema.isMinLength(2),
  ),
};

const handoverDraft = { ...source, ...destination, note: bounded(4096), ...selection };
const notice = {
  handoverId: GuidString,
  repository: moveDigest,
  commit: gitObjectId,
  plan: Schema.Boolean,
};
export const GitHandoverRecord = Schema.Struct({
  ...notice,
  receiveVersion: Schema.Int.check(Schema.isGreaterThan(0)),
  source: GuidString,
  ...destination,
  threadId: Schema.optional(GuidString),
});
export type GitHandoverRecord = typeof GitHandoverRecord.Type;
export const decodeGitHandoverRecord = Schema.decodeUnknownSync(
  GitHandoverRecord,
  STRICT_DECODE_OPTIONS,
);

/** Only the owning window can confirm a review or release an outstanding move. */
export const PersonalMoveCommand = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("preview-handover"), ...handoverDraft }),
  Schema.Struct({ kind: Schema.Literal("publish-handover"), ...handoverDraft, review: moveDigest }),
  Schema.Struct({ kind: Schema.Literal("list-handovers") }),
  Schema.Struct({ kind: Schema.Literal("list-checkpoints") }),
  Schema.Struct({ kind: Schema.Literal("continue-checkpoint"), moveId: GuidString }),
  Schema.Struct({
    kind: Schema.Literal("continue-handover"),
    handoverId: GuidString,
    projectChoice: MoveProjectChoice,
  }),
  Schema.Struct({ kind: Schema.Literal("inspect"), ...source }),
  Schema.Struct({
    kind: Schema.Literal("read-attachment"),
    ...source,
    index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  Schema.Struct({
    kind: Schema.Literal("preview"),
    askPhone: Schema.optional(moveDigest),
    ...source,
    ...destination,
    ...choice,
    ...selection,
  }),
  Schema.Struct({
    kind: Schema.Literal("confirm"),
    phoneRequestId: Schema.optional(GuidString),
    ...source,
    ...destination,
    ...choice,
    ...selection,
    review: moveDigest,
    summarize: Schema.optional(Schema.Literal(true)),
    continueText: Schema.optional(Schema.Literal(true)),
    continueFolder: Schema.optional(Schema.Literal(true)),
    continueCheckout: Schema.optional(Schema.Literal(true)),
  }).pipe(Schema.encodeKeys(MOVE_WIRE_KEYS.confirm)),
  Schema.Struct({ kind: Schema.Literal("retry"), ...source }),
  Schema.Struct({ kind: Schema.Literal("cancel"), ...source }),
]);
export type PersonalMoveCommand = typeof PersonalMoveCommand.Type;
export const encodePersonalMoveCommand = Schema.encodeSync(
  PersonalMoveCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodePersonalMoveCommand = Schema.decodeUnknownSync(
  PersonalMoveCommand,
  STRICT_DECODE_OPTIONS,
);

const MoveCheckout = Schema.Struct({
  repository: moveDigest,
  head: gitObjectId,
  commits: Schema.optional(
    Schema.Struct({ base: gitObjectId, count: Schema.Int.check(Schema.isGreaterThan(0)) }),
  ),
  branch: bounded(255),
  plan: Schema.Boolean,
});
export type MoveCheckout = typeof MoveCheckout.Type;
const MoveProject = Schema.Struct({
  ...projectReference,
  name: bounded(256),
  versions: Schema.optional(
    Schema.Struct({
      project: Schema.Int.check(Schema.isGreaterThan(0)),
      provider: Schema.Int.check(Schema.isGreaterThan(0)),
    }),
  ),
});
export type MoveProject = typeof MoveProject.Type;
const MoveFolderSource = Schema.Struct({
  scratch: Schema.optional(Schema.Literal(true)),
  nameDigest: moveDigest,
  bindingDigest: moveDigest,
  plan: Schema.Boolean,
});
export type MoveFolderSource = typeof MoveFolderSource.Type;
const MoveFolderProject = Schema.Struct({
  ...projectReference,
  name: bounded(256),
  version: Schema.Int.check(Schema.isGreaterThan(0)),
  providerVersion: Schema.Int.check(Schema.isGreaterThan(0)),
});
// Reviews and received moves use the same Project binding.
const projectTarget = {
  folder: Schema.optional(Schema.Struct({ source: MoveFolderSource, project: MoveFolderProject })),
  checkout: Schema.optional(Schema.Struct({ checkout: MoveCheckout, project: MoveProject })),
};

const computer = Schema.Struct({ memberId: GuidString, name: bounded(256) });
export const PERSONAL_MOVE_NOTE_BYTES = 32_768;
const priorConversation = {
  note: Schema.optional(Schema.String.check(Schema.isMaxLength(PERSONAL_MOVE_NOTE_BYTES))),
  history: Schema.optional(
    Schema.Array(
      Schema.Struct({
        role: Schema.Literals(["user", "assistant"]),
        text: Schema.String,
        attachments: Schema.optional(
          Schema.Array(
            Schema.Struct({
              index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
              name: bounded(255),
              mediaType: AnyAttachmentMediaType,
              bytes: Schema.Int.check(Schema.isGreaterThan(0)),
            }),
          ),
        ),
      }),
    ),
  ),
};
const checkoutStart = {
  expectedVersion: Schema.Int.check(Schema.isGreaterThan(0)),
  checkoutId: GuidString,
};
const firstMessage = Schema.Struct({
  expectedVersion: Schema.Int.check(Schema.isGreaterThan(0)),
  submissionId: GuidString,
});
// Small preparations retain the original envelope. Larger ones use independent
// signed requests with room for base64 and the reviewed move metadata.
export const PERSONAL_MOVE_INLINE_BYTES = 4_000_000;
export const PERSONAL_MOVE_PART_BYTES = 2 * 1024 * 1024;
export const PERSONAL_MOVE_CONTENT_BYTES = 64 * 1024 * 1024;
const attachmentMetadata = {
  name: bounded(255),
  mediaType: AnyAttachmentMediaType,
};
const attachmentBody = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(PERSONAL_MOVE_CONTENT_BYTES),
);
const movedAttachment = Schema.Union([
  Schema.Struct({ ...attachmentMetadata, text: attachmentBody }),
  Schema.Struct({ ...attachmentMetadata, imageBase64: attachmentBody }),
]);
export type MovedAttachment = typeof movedAttachment.Type;
const checkpointMode = FolderBoundRoute;
const checkpointOutcome = Schema.Literals(["source-read-only", "both-continue"]);
export const PersonalMoveResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("checkpoints"),
    items: Schema.Array(
      Schema.Struct({
        moveId: GuidString,
        from: bounded(256),
        title: bounded(512),
        mode: checkpointMode,
        takenAt: UtcTimestamp,
      }),
    ),
  }),
  Schema.Struct({
    status: Schema.Literal("checkpoint-started"),
    projectId: GuidString,
    threadId: GuidString,
    mode: checkpointMode,
  }),
  Schema.Struct({ status: Schema.Literal("attachment"), file: movedAttachment }),
  Schema.Struct({
    status: Schema.Literal("handover-review"),
    ...handoverDraft,
    review: moveDigest,
    origin: bounded(1024),
    branch: bounded(120),
    head: gitObjectId,
    paths: newFilePaths,
    untracked: newFilePaths,
    excluded: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  Schema.Struct({
    status: Schema.Literal("handover-saved"),
    branch: bounded(120),
    commit: gitObjectId,
    pushed: Schema.Boolean,
    notified: Schema.Boolean,
  }),
  Schema.Struct({
    status: Schema.Literal("handovers"),
    items: Schema.Array(
      Schema.Struct({
        handoverId: GuidString,
        from: bounded(256),
        branch: bounded(120),
        repository: bounded(1024),
        projects: Schema.Array(Schema.Struct({ ...projectReference, name: bounded(256) })),
      }),
    ),
  }),
  Schema.Struct({ status: Schema.Literal("handover-started"), threadId: GuidString }),
  Schema.Struct({ ...projectMatches, ...destination, name: bounded(256) }),
  Schema.Struct({ status: Schema.Literal("scratch"), ...destination, name: bounded(256) }),
  Schema.Struct({
    status: Schema.Literal("available"),
    computers: Schema.Array(computer),
    previousComputer: Schema.optional(GuidString),
    alsoContinuesOn: Schema.optional(bounded(256)),
    watchCheckpoint: Schema.optional(Schema.Literal(true)),
    ...priorConversation,
  }),
  Schema.Struct({
    status: Schema.Literal("preview"),
    canSummarize: Schema.optional(Schema.Boolean),
    summaryProvider: Schema.optional(bounded(256)),
    summaryModel: Schema.optional(bounded(256)),
    phoneRequired: Schema.optional(Schema.Literal(true)),
    phoneRequestId: Schema.optional(GuidString),
    canStartCheckout: Schema.optional(Schema.Literal(true)),
    canvasReview: Schema.optional(
      Schema.Array(
        Schema.Struct({ title: bounded(256), versions: Schema.Int.check(Schema.isGreaterThan(0)) }),
      ),
    ),
    researchReview: Schema.optional(
      Schema.Struct({
        citations: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
        notes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      }),
    ),
    scratchDocuments: Schema.optional(
      Schema.Array(
        Schema.Struct({
          path: bounded(1024),
          bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
        }),
      ),
    ),
    attachmentReview: Schema.optional(
      Schema.Array(
        Schema.Struct({
          turn: Schema.Int.check(Schema.isGreaterThan(0)),
          name: bounded(255),
          image: Schema.optional(Schema.Literal(true)),
          bytes: Schema.Int.check(Schema.isGreaterThan(0)),
        }),
      ),
    ),
    commitReview: Schema.optional(
      Schema.Array(Schema.Struct({ subject: bounded(512), paths: Schema.Array(bounded(1024)) })),
    ),
    sourceProjectTerminal: Schema.optional(Schema.Literal(true)),
    sourceSchedules: Schema.optional(
      Schema.Struct({
        routines: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
        followUps: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
        inThread: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
        watching: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      }),
    ),
    untracked: Schema.optional(newFilePaths),
    excludedUntracked: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    ...selection,
    ...choice,
    review: moveDigest,
    name: bounded(256),
    providerName: bounded(256),
    ...destination,
    ...provider,
    ...projectTarget,
    turns: Schema.Int,
    bytes: Schema.Int,
    estimatedDestinationBytes: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    workingChanges: Schema.optional(
      Schema.Array(
        Schema.Struct({
          path: bounded(1024),
          staged: Schema.Boolean,
          unstaged: Schema.Boolean,
          deleted: Schema.Boolean,
        }),
      ),
    ),
  }).pipe(Schema.encodeKeys(MOVE_WIRE_KEYS.preview)),
  Schema.Struct({
    status: Schema.Literal("refused"),
    message: bounded(512),
    setup: Schema.optional(
      Schema.Struct({ ...destination, projectId: GuidString, name: bounded(256) }),
    ),
  }),
  Schema.Struct({
    ...priorConversation,
    status: Schema.Literal("pending"),
    ...destination,
    name: bounded(256),
    canCancel: Schema.Boolean,
    projectTerminalChanged: Schema.optional(Schema.Literal(true)),
    schedulesChanged: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({
    ...priorConversation,
    status: Schema.Literal("complete"),
    continuedOn: Schema.optional(bounded(256)),
    name: bounded(256),
    ...destination,
    destinationThreadId: GuidString,
    nextText: Schema.optional(firstMessage),
    nextFolder: Schema.optional(firstMessage),
    nextCheckout: Schema.optional(Schema.Struct({ ...checkoutStart, submissionId: GuidString })),
  }).pipe(Schema.encodeKeys(MOVE_WIRE_KEYS.complete)),
]);
export type PersonalMoveResult = typeof PersonalMoveResult.Type;
export const encodePersonalMoveResult = Schema.encodeSync(
  PersonalMoveResult,
  STRICT_DECODE_OPTIONS,
);
export const decodePersonalMoveResult = Schema.decodeUnknownSync(
  PersonalMoveResult,
  STRICT_DECODE_OPTIONS,
);

const messageText = Schema.String.check(Schema.isMaxLength(1_000_000));
// An absent layer inherits the previous one. Null removes the file at this layer.
const fileLayer = Schema.optional(
  Schema.NullOr(Schema.String.check(Schema.isMaxLength(PERSONAL_MOVE_CONTENT_BYTES))),
);
const movedFile = Schema.Struct({
  path: bounded(1024),
  staged: fileLayer,
  unstaged: fileLayer,
  untracked: Schema.optional(Schema.Literal(true)),
});
export type MovedFile = typeof movedFile.Type;
const movedCommit = Schema.Struct({
  raw: Schema.String.check(Schema.isMaxLength(PERSONAL_MOVE_CONTENT_BYTES)),
  files: Schema.Array(movedFile),
});
export type MovedCommit = typeof movedCommit.Type;
const movedCitation = Schema.Struct({
  sourceTitle: bounded(1_000_000),
  sourceUrl: bounded(1_000_000),
  backend: Schema.Literals(["searxng", "provider-native"]),
  snippet: Schema.optional(messageText),
  retrievedAt: UtcTimestamp,
});
export type MovedCitation = typeof movedCitation.Type;
export const MovedConversation = Schema.Struct({
  canvases: Schema.optional(
    Schema.Array(Schema.Array(CanvasVersion).check(Schema.isMinLength(1))).check(
      Schema.isMinLength(1),
    ),
  ),
  attachments: Schema.optional(Schema.Array(movedAttachment).check(Schema.isMinLength(1))),
  commits: Schema.optional(Schema.Array(movedCommit).check(Schema.isMinLength(1))),
  files: Schema.optional(Schema.Array(movedFile).check(Schema.isMinLength(1))),
  title: bounded(512),
  turns: Schema.Array(
    Schema.Struct({
      userText: messageText,
      attachmentIndexes: Schema.optional(
        Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))).check(
          Schema.isMinLength(1),
        ),
      ),
      createdAt: UtcTimestamp,
      attempts: Schema.Array(
        Schema.Struct({
          modelId: bounded(256),
          responses: Schema.Array(messageText),
          research: Schema.optional(messageText),
          citations: Schema.optional(Schema.Array(movedCitation).check(Schema.isMinLength(1))),
          createdAt: UtcTimestamp,
          updatedAt: UtcTimestamp,
        }),
      ).check(Schema.isMinLength(1)),
    }),
  ),
});
export type MovedConversation = typeof MovedConversation.Type;
export const decodeMovedConversation = Schema.decodeUnknownSync(
  MovedConversation,
  STRICT_DECODE_OPTIONS,
);

const permissionVersion = Schema.Int.check(Schema.isGreaterThan(0));
const transfer = {
  checkpoint: Schema.optional(
    Schema.Struct({
      takenAt: UtcTimestamp,
      newFiles: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    }),
  ),
  noteDigest: Schema.optional(moveDigest),
  continueCheckout: Schema.optional(Schema.Literal(true)),
  moveId: GuidString,
  sendVersion: permissionVersion,
  receiveVersion: permissionVersion,
  ...projectTarget,
  source: GuidString,
  ...source,
  ...destination,
  revision: Schema.Int.check(Schema.isGreaterThan(0)),
  digest: moveDigest,
  ...provider,
};
export const PersonalMove = Schema.Struct(transfer);
export type PersonalMove = typeof PersonalMove.Type;
const PeerMove = PersonalMove.pipe(Schema.encodeKeys(MOVE_WIRE_KEYS.move));
export const PersonalMoveRecord = Schema.Struct({
  note: Schema.optional(
    Schema.Struct({
      contentId: GuidString,
      summary: Schema.optional(Schema.Literals(["added", "unavailable", "failed", "timed-out"])),
    }),
  ),
  noteContentId: Schema.optional(GuidString),
  // Outgoing preparation only. No paths or file bodies enter the journal.
  newFiles: Schema.optional(
    Schema.Struct({
      inventory: moveDigest,
      selected: Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    }),
  ),
  sourceProjectTerminal: Schema.optional(Schema.Literal(true)),
  sourceScheduleDigest: Schema.optional(moveDigest),
  restoredInventory: Schema.optional(moveDigest),
  checkoutStart: Schema.optional(Schema.Struct(checkoutStart)),
  move: PersonalMove,
  keptUntil: Schema.optional(UtcTimestamp),
  checkpointOutcome: Schema.optional(checkpointOutcome),
  phase: Schema.Literals([
    "kept",
    "preparing",
    "cancelling",
    "cancelled",
    "released",
    "complete",
    "prepared",
    "active",
  ]),
  destinationThreadId: Schema.optional(GuidString),
  contentId: Schema.optional(GuidString),
});
export type PersonalMoveRecord = typeof PersonalMoveRecord.Type;
export const decodePersonalMoveRecord = Schema.decodeUnknownSync(
  PersonalMoveRecord,
  STRICT_DECODE_OPTIONS,
);
// Replay can encounter records written before a computer upgraded. New
// appends accept only the current shape, including after a failed transfer.
export const PersistedPersonalMoveRecord = Schema.Union([
  PersonalMoveRecord,
  Schema.Struct({
    ...PersonalMoveRecord.fields,
    move: PeerMove,
  }).pipe(Schema.encodeKeys(MOVE_WIRE_KEYS.record)),
]);

export const MovePhoneCard = Schema.Struct({
  requestId: GuidString,
  source: bounded(256),
  destination: bounded(256),
  threadId: GuidString,
  title: bounded(512),
  mode: ThreadRoute,
  expiresAt: UtcTimestamp,
});
export type MovePhoneCard = typeof MovePhoneCard.Type;
export const decodeMovePhoneCards = Schema.decodeUnknownSync(
  Schema.Array(MovePhoneCard),
  STRICT_DECODE_OPTIONS,
);
export const decodeMovePhoneAnswer = Schema.decodeUnknownSync(
  Schema.Struct({ requestId: GuidString, approve: Schema.Boolean }),
  STRICT_DECODE_OPTIONS,
);
export const MOVE_PHONE_PATH = "/api/thread-move-requests/phone";
export const PersonalMoveRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("checkpoint-probe") }),
  Schema.Struct({ kind: Schema.Literal("checkpoint-continued"), move: PeerMove }),
  Schema.Struct({ kind: Schema.Literal("handover"), ...notice }),
  Schema.Struct({
    kind: Schema.Literal("phone"),
    move: PeerMove,
    review: moveDigest,
    title: bounded(512),
    ask: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("check"),
    withCheckpoint: Schema.optional(Schema.Literal(true)),
    withNote: Schema.optional(Schema.Literal(true)),
    withCanvases: Schema.optional(Schema.Literal(true)),
    withResearch: Schema.optional(Schema.Literal(true)),
    withAttachments: Schema.optional(Schema.Literal(true)),
    withImages: Schema.optional(Schema.Literal(true)),
    withFiles: Schema.optional(Schema.Literal(true)),
    withUntracked: Schema.optional(Schema.Literal(true)),
    ...choice,
    bytes: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: PERSONAL_MOVE_CONTENT_BYTES })),
    ),
    checkout: Schema.optional(MoveCheckout),
    findBase: Schema.optional(Schema.Literal(true)),
    offerCheckoutStart: Schema.optional(Schema.Literal(true)),
    folder: Schema.optional(MoveFolderSource),
  }).pipe(Schema.encodeKeys(MOVE_WIRE_KEYS.check)),
  Schema.Struct({
    kind: Schema.Literal("prepare"),
    note: Schema.optional(Schema.String),
    move: PeerMove,
    conversation: MovedConversation,
  }),
  Schema.Struct({
    kind: Schema.Literal("prepare-part"),
    note: Schema.optional(Schema.String),
    move: PeerMove,
    totalBytes: Schema.Int.check(
      Schema.isBetween({
        minimum: PERSONAL_MOVE_INLINE_BYTES + 1,
        maximum: PERSONAL_MOVE_CONTENT_BYTES,
      }),
    ),
    offset: Schema.Int.check(
      Schema.isBetween({ minimum: 0, maximum: PERSONAL_MOVE_CONTENT_BYTES - 1 }),
    ),
    data: bounded(4 * Math.ceil(PERSONAL_MOVE_PART_BYTES / 3)),
  }),
  Schema.Struct({ kind: Schema.Literal("cancel"), move: PeerMove }),
  Schema.Struct({
    kind: Schema.Literal("activate"),
    claimCheckoutStart: Schema.optional(Schema.Literal(true)),
    move: PeerMove,
    destinationThreadId: GuidString,
  }).pipe(Schema.encodeKeys(MOVE_WIRE_KEYS.activate)),
]);
export type PersonalMoveRequest = typeof PersonalMoveRequest.Type;
export const encodePersonalMoveRequest = Schema.encodeSync(
  PersonalMoveRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePersonalMoveRequest = Schema.decodeUnknownSync(
  PersonalMoveRequest,
  STRICT_DECODE_OPTIONS,
);
// Only fixed reasons cross the link. Diagnostics, repository paths and space
// estimates stay on the computer that made the observation.
const MovePreflightIssue = Schema.Literals([
  "origin",
  "checkout",
  "detached",
  "dirty",
  "size",
  "nested",
  "submodule",
  "lfs",
  "filter",
  "revision",
  "storage",
  "location",
]);
export type MovePreflightIssue = typeof MovePreflightIssue.Type;
const MoveRuleFile = Schema.Literals([".gitignore", ".gitattributes"]);
export type MoveRuleFile = typeof MoveRuleFile.Type;
export const PersonalMoveReply = Schema.Union([
  Schema.Struct({ status: Schema.Literal("awake") }),
  Schema.Struct({ status: Schema.Literal("checkpoint-settled"), outcome: checkpointOutcome }),
  Schema.Struct({ status: Schema.Literal("handover-received"), handoverId: GuidString }),
  Schema.Struct({
    status: Schema.Literal("phone"),
    decision: Schema.Literals(["waiting", "approved", "denied", "expired"]),
  }),
  Schema.Struct({ status: Schema.Literal("base"), base: gitObjectId }),
  Schema.Struct({
    status: Schema.Literal("receiving"),
    moveId: GuidString,
    digest: moveDigest,
    nextOffset: Schema.Int.check(
      Schema.isBetween({ minimum: 1, maximum: PERSONAL_MOVE_CONTENT_BYTES - 1 }),
    ),
  }),
  Schema.Struct(projectMatches),
  Schema.Struct({ status: Schema.Literal("scratch") }),
  Schema.Struct({
    status: Schema.Literal("ready"),
    phoneRequired: Schema.optional(Schema.Literal(true)),
    canReceiveCheckpoint: Schema.optional(Schema.Literal(true)),
    canReceiveNote: Schema.optional(Schema.Literal(true)),
    canReceiveDocuments: Schema.optional(Schema.Literal(true)),
    canReceiveUntracked: Schema.optional(Schema.Literal(true)),
    canReceiveCanvases: Schema.optional(Schema.Literal(true)),
    canReceiveResearch: Schema.optional(Schema.Literal(true)),
    canReceiveAttachments: Schema.optional(Schema.Literal(true)),
    canReceiveImages: Schema.optional(Schema.Literal(true)),
    canStartCheckout: Schema.optional(Schema.Literal(true)),
    receiveVersion: permissionVersion,
    project: Schema.optional(MoveProject),
    folderProject: Schema.optional(MoveFolderProject),
    providerName: bounded(256),
    ...provider,
  }).pipe(Schema.encodeKeys(MOVE_WIRE_KEYS.ready)),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.optional(MovePreflightIssue),
    rule: Schema.optional(MoveRuleFile),
  }),
  Schema.Struct({ status: Schema.Literal("cancelled"), moveId: GuidString }),
  Schema.Struct({
    status: Schema.Literals(["prepared", "active"]),
    moveId: GuidString,
    destinationThreadId: GuidString,
    digest: moveDigest,
    textVersion: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    folderVersion: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    newCheckout: Schema.optional(Schema.Struct(checkoutStart)),
  }).pipe(Schema.encodeKeys(MOVE_WIRE_KEYS.activated)),
]);
export type PersonalMoveReply = typeof PersonalMoveReply.Type;
export const encodePersonalMoveReply = Schema.encodeSync(PersonalMoveReply, STRICT_DECODE_OPTIONS);
export const decodePersonalMoveReply = Schema.decodeUnknownSync(
  PersonalMoveReply,
  STRICT_DECODE_OPTIONS,
);

export const PERSONAL_MOVE_PATH = "/api/hub/peer/threads/move";
export const PERSONAL_MOVE_MAX_BYTES = 4 * 1024 * 1024;
export const PERSONAL_MOVE_COMMAND_PATH = "/api/thread-move-requests/transfer";
export const RECEIVED_MOVES_PATH = "/api/thread-move-requests/received";

/** Only local navigation ids. The window already has the titles of threads it can show. */
export const ReceivedMoves = Schema.Array(
  Schema.Struct({
    mode: ThreadRoute,
    threadId: GuidString,
    from: bounded(256),
  }),
).check(Schema.isMaxLength(32));
export type ReceivedMoves = typeof ReceivedMoves.Type;
export const decodeReceivedMoves = Schema.decodeUnknownSync(ReceivedMoves, STRICT_DECODE_OPTIONS);

export const PersonalMoveHistory = Schema.Struct({
  note: Schema.optional(Schema.Struct({ contentId: GuidString, digest: moveDigest })),
  contentId: GuidString,
  digest: moveDigest,
  delivered: Schema.Boolean,
});
export const decodePersonalMoveHistory = Schema.decodeUnknownSync(
  PersonalMoveHistory,
  STRICT_DECODE_OPTIONS,
);
