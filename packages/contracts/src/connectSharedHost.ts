import { Schema } from "effect";
import {
  CanvasBlockId,
  CanvasDesignAssetsOutcome,
  CanvasDesignRunOutcome,
  CanvasFrameTheme,
  CanvasId,
  CanvasVersionId,
  CanvasVideoTicketOutcome,
} from "./canvas";
import { CanvasDocumentReviseCommand, CanvasPlanTaskReviseCommand } from "./canvasBlockRevisions";
import {
  CanvasDeckProposeCommand,
  CanvasDesignSystemApplyCommand,
  CanvasDiagramLayoutReviseCommand,
  CanvasDiagramLayoutReviseResult,
  CanvasSpreadsheetImportRequest,
  CanvasSpreadsheetImportResult,
} from "./canvasBoard";
import { CanvasGetOutcome } from "./canvasInventory";
import { CanvasLookFontsOutcome } from "./canvasLookFonts";
import {
  CanvasHistoryOutcome,
  CanvasReviseRequest,
  CanvasReviseResult,
  CanvasVersionRestoreCommand,
  CanvasVersionRestoreResult,
} from "./canvasRevision";
import {
  CONNECT_SHARED_MOST,
  ConnectInvitationName,
  ConnectSharedId,
  ConnectSharedRight,
} from "./connectShared";
import { CONNECT_INVITATION_MOST } from "./connectSharedStore";
import { UtcTimestamp } from "./events";
import { ConnectEntryId, ConnectHostRefusalKind, ConnectName } from "./octantConnect";
import { ProjectId } from "./projects";
import { NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadId } from "./threadId";
import { ThreadRoute } from "./threadRoute";
import { UserEmailAddress } from "./userProfile";

// What a window on this computer asks its own host about artifacts that people
// share with each other on Octant Connect, and what the host answers. A name is
// what somebody calls themselves, and an address is the service's word. An
// invitation's code is in an answer, for the person to send, and in no status.
// Rules: docs/design/connect-shared-artifacts.md, "What a person sees".

const Digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const Title = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500));

export const ConnectSharedHostRefusalKind = Schema.Union([
  ConnectHostRefusalKind,
  Schema.Literals([
    /** The operator lets no new share, person or version in. */
    "shares-off",
    /** There is no room for it: the owner's, or the part of that which others may take. */
    "shares-full",
    /** The owner shares with as many people as their allowance says. */
    "shares-people",
    /** One of the limits of a day, or of a book that is full. */
    "shares-limit",
    /** Something else comes first. It is tried again by itself. */
    "shares-wait",
    /** It is still at something, so ask again in a moment. */
    "shares-busy",
    /** This computer cannot go on with it for a reason of its own, such as a full disk. */
    "shares-failed",
    /** The service came back from a backup, and the owner goes on with it in a new one. */
    "share-held",
    /** Nobody shares it any more, or not with this person. */
    "share-over",
    /** What the service gives of it cannot be right. */
    "share-wrong",
    /** It takes a newer Octant. */
    "share-later",
    /** Somebody has another computer than the one that is known, so the two compare numbers first. */
    "not-compared",
    /** Nobody shares anything with them any more, so they are invited again. */
    "not-met",
    /** They are in it already. */
    "is-in",
    /** What was pasted holds no code, or one that was copied wrong. */
    "invitation-mistyped",
    "invitation-elsewhere",
    /** This person made it. */
    "invitation-own",
    /** It was used, taken back or is too old, or whoever asked by it is gone. */
    "invitation-over",
    /** The artifact is in no thread here. */
    "artifact-elsewhere",
    /** Its thread is in Plan, */
    "artifact-in-plan",
    /** or takes nothing now. */
    "artifact-stays",
    /** Something in it does not go to others. */
    "artifact-held-back",
    "artifact-too-large",
    /** Who is in a share changed while the owner was reviewing it before beginning anew. */
    "membership-changed",
    /** Some pictures, videos, or fonts are missing on this computer and cannot be fetched. */
    "media-missing",
    /** Available media changed while confirming recovery. Review the list again. */
    "media-changed",
  ]),
]);
export type ConnectSharedHostRefusalKind = typeof ConnectSharedHostRefusalKind.Type;

/** Why the version that stands in an artifact does not go to others, and where in it that is. */
export const ConnectSharedHostHeldBack = Schema.Struct({
  /**
   * It would act, it holds something that looks like a secret or a path on this
   * computer, or it is no artifact that others could read.
   */
  reason: Schema.Literals(["acts", "private-text", "refused"]),
  blockId: Schema.optional(CanvasBlockId),
});
export type ConnectSharedHostHeldBack = typeof ConnectSharedHostHeldBack.Type;

/** How a share stands on this computer. */
export const ConnectSharedHostStanding = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals([
      "in-step",
      /** The owner's artifact is in no thread of this computer. */
      "elsewhere",
      /** Its thread is in Plan, */
      "plan",
      /** or takes nothing now. */
      "thread",
      /** What stands there takes a newer Octant. */
      "later",
      /** None of the computers that have the present key has given it to this one yet. */
      "no-key",
      /** The text of the artifact is larger than that of a shared one may be. */
      "too-large",
      /** The artifact did not take what came. */
      "not-taken",
      /** The service came back from a backup, and the owner goes on with it in a new one. */
      "held",
      /** The service does not have it any more, and nobody signed that it is over. */
      "gone",
      /** What the service gives of it cannot be right. */
      "wrong",
    ]),
  }),
  /** The owner's artifact lacks what another of their computers made. */
  Schema.Struct({ kind: Schema.Literal("behind"), on: Schema.optional(ConnectEntryId) }),
  /** Another computer of the same person has to let this one in, and none of these did. */
  Schema.Struct({
    kind: Schema.Literal("waits-for"),
    computers: Schema.Array(ConnectEntryId).check(Schema.isMaxLength(CONNECT_SHARED_MOST.cards)),
    /** This computer knows none of them, so waiting does not help. */
    isStranger: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({ kind: Schema.Literal("held-back"), ...ConnectSharedHostHeldBack.fields }),
  /** Something of it did not get there. */
  Schema.Struct({ kind: Schema.Literal("refused"), why: ConnectSharedHostRefusalKind }),
]);
export type ConnectSharedHostStanding = typeof ConnectSharedHostStanding.Type;

const Blocks = Schema.Array(CanvasBlockId).check(Schema.isMaxLength(4_000));

/** Two versions that were made at once, and what is left of that to look at. */
export const ConnectSharedHostBoth = Schema.Struct({
  versionId: CanvasVersionId,
  /** Blocks that stand twice now, or have a paragraph that does. */
  twice: Blocks,
  /** Blocks whose change is not in it. */
  aside: Blocks,
  /** Nothing that was made here is in it. That is an earlier version of the artifact. */
  isAside: Schema.optional(Schema.Literal(true)),
});
export type ConnectSharedHostBoth = typeof ConnectSharedHostBoth.Type;

/** An artifact of this person's own that others are given. */
export const ConnectSharedHostOwn = Schema.Struct({
  share: ConnectSharedId,
  /** Absent where it is in no thread of this computer. */
  canvasId: Schema.optional(CanvasId),
  /** Thread and Project that hold this local artifact on this computer, when present here. */
  threadId: Schema.optional(ThreadId),
  projectId: Schema.optional(ProjectId),
  threadMode: Schema.optional(ThreadRoute),
  title: Schema.optional(Title),
  /** How many others are in it. */
  people: NonNegativeInt,
  changedAt: Schema.optional(UtcTimestamp),
  standing: ConnectSharedHostStanding,
  /** What the version that stands here shows and others do not see. */
  lacks: Schema.optional(
    Schema.Struct({
      /** On its way there. */
      coming: Schema.optional(Schema.Struct({ things: PositiveInt, bytes: PositiveInt })),
      /** Not on this computer. */
      missing: Schema.optional(PositiveInt),
      tooLarge: Schema.optional(PositiveInt),
    }),
  ),
  both: Schema.optional(ConnectSharedHostBoth),
  /** Nine tenths of what its book can hold are used. */
  isNearlyFull: Schema.optional(Schema.Literal(true)),
});
export type ConnectSharedHostOwn = typeof ConnectSharedHostOwn.Type;

const Somebody = {
  name: Schema.optional(ConnectName),
  address: Schema.optional(UserEmailAddress),
};

/** An artifact that somebody shares with this person. */
export const ConnectSharedHostOther = Schema.Struct({
  share: ConnectSharedId,
  title: Schema.optional(Title),
  from: Schema.Struct(Somebody),
  may: ConnectSharedRight,
  changedAt: Schema.optional(UtcTimestamp),
  standing: ConnectSharedHostStanding,
  /** This computer has changes that have not gone to the service yet. */
  unsent: Schema.optional(Schema.Literal(true)),
  both: Schema.optional(ConnectSharedHostBoth),
  /** Nine tenths of what its book or this person's quarter can hold are used. */
  isNearlyFull: Schema.optional(Schema.Literal(true)),
});
export type ConnectSharedHostOther = typeof ConnectSharedHostOther.Type;

/** Media declared by a kept work item that is missing locally. */
export const ConnectSharedHostMissingMedia = Schema.Struct({
  images: NonNegativeInt,
  videos: NonNegativeInt,
  fonts: NonNegativeInt,
  total: PositiveInt,
  digest: Digest,
  /** Whether the underlying share is still reachable so retrying may fetch the missing files. */
  canFetch: Schema.Boolean,
});
export type ConnectSharedHostMissingMedia = typeof ConnectSharedHostMissingMedia.Type;

/** What a person wrote on this computer, kept for 30 days after a share ended or moved on. */
export const ConnectSharedHostWork = Schema.Struct({
  workId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  share: ConnectSharedId,
  kind: Schema.Literals(["unsent", "sent", "merge-aside", "close-unkept"]),
  title: Title,
  from: Schema.optional(Schema.Struct(Somebody)),
  writtenAt: UtcTimestamp,
  keptUntil: UtcTimestamp,
  missingMedia: Schema.optional(ConnectSharedHostMissingMedia),
});
export type ConnectSharedHostWork = typeof ConnectSharedHostWork.Type;

/** Somebody who used an invitation of this person's, and is not let in yet. */
export const ConnectSharedHostAsker = Schema.Struct({
  invitation: ConnectInvitationName,
  /** The digest of the invitation offer they answered. */
  offer: Digest,
  /** The digest of what they answered. */
  answer: Digest,
  share: ConnectSharedId,
  title: Schema.optional(Title),
  name: ConnectName,
  address: UserEmailAddress,
  /** The card of their computer, which has a number to compare. */
  card: Digest,
  may: ConnectSharedRight,
  at: UtcTimestamp,
  /** That address came with another card before. */
  mustCompare: Schema.optional(Schema.Literal(true)),
});
export type ConnectSharedHostAsker = typeof ConnectSharedHostAsker.Type;

/** Whom this person asked to be let in by. */
export const ConnectSharedHostAsked = Schema.Struct({
  invitation: ConnectInvitationName,
  /** What whoever invited calls themselves. Absent on another computer than the one that asked. */
  name: Schema.optional(ConnectName),
  address: UserEmailAddress,
  card: Schema.optional(Digest),
  at: UtcTimestamp,
  until: UtcTimestamp,
  isNo: Schema.optional(Schema.Literal(true)),
});
export type ConnectSharedHostAsked = typeof ConnectSharedHostAsked.Type;

export const ConnectSharedHostStatus = Schema.Struct({
  /** The Connect address, once signed in. */
  address: Schema.optional(Schema.String),
  problem: Schema.optional(ConnectSharedHostRefusalKind),
  lookedAt: Schema.optional(UtcTimestamp),
  /** Whether the operator lets new shares, people and versions in. Absent until it was asked. */
  takes: Schema.optional(Schema.Boolean),
  /** Of the person's room on the service, with their library and what others wrote. */
  space: Schema.optional(Schema.Struct({ bytes: NonNegativeInt, mostBytes: NonNegativeInt })),
  /** With how many others the person shares, and the most where there is one. */
  people: Schema.optional(
    Schema.Struct({ count: NonNegativeInt, most: Schema.optional(PositiveInt) }),
  ),
  /** What this person called themselves to others the last time. */
  name: Schema.optional(ConnectName),
  /** The card of this computer. */
  card: Schema.optional(Digest),
  /** Computers of the same person that this one does not know, and so lets in nowhere. */
  strangers: Schema.optional(Schema.Array(ConnectEntryId).check(Schema.isMaxLength(1_000))),
  /** Whom to write to about misuse, as whoever runs the service set it. */
  reportTo: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500))),
  own: Schema.Array(ConnectSharedHostOwn).check(Schema.isMaxLength(20_000)),
  others: Schema.Array(ConnectSharedHostOther).check(Schema.isMaxLength(20_000)),
  asks: Schema.Array(ConnectSharedHostAsker).check(Schema.isMaxLength(1_000)),
  asked: Schema.Array(ConnectSharedHostAsked).check(Schema.isMaxLength(1_000)),
  work: Schema.optional(Schema.Array(ConnectSharedHostWork).check(Schema.isMaxLength(2_000))),
});
export type ConnectSharedHostStatus = typeof ConnectSharedHostStatus.Type;
export const decodeConnectSharedHostStatus = Schema.decodeUnknownSync(
  ConnectSharedHostStatus,
  STRICT_DECODE_OPTIONS,
);

/** Somebody who is in a share. */
export const ConnectSharedHostPerson = Schema.Struct({
  /** Their number in it. The owner's is 0. */
  person: NonNegativeInt,
  ...Somebody,
  may: Schema.Union([Schema.Literal("own"), ConnectSharedRight]),
  /** This person themselves. */
  own: Schema.optional(Schema.Literal(true)),
  /** Those of their computers, each with a number to compare. */
  cards: Schema.Array(Digest).check(Schema.isMaxLength(CONNECT_SHARED_MOST.cards)),
  /** A computer let them in, or last changed what they may do, that is signed out by now. */
  isByGone: Schema.optional(Schema.Literal(true)),
  /** A computer of theirs gave out a key that does not fit. */
  sealedWrong: Schema.optional(Schema.Literal(true)),
});
export type ConnectSharedHostPerson = typeof ConnectSharedHostPerson.Type;

/** An invitation of this person's that nobody was let in by yet. */
export const ConnectSharedHostInvitation = Schema.Struct({
  invitation: ConnectInvitationName,
  until: UtcTimestamp,
  /** Both are absent where another computer made it and this one cannot open it. */
  may: Schema.optional(ConnectSharedRight),
  code: Schema.optional(Schema.String.check(Schema.isMaxLength(1_000))),
});
export type ConnectSharedHostInvitation = typeof ConnectSharedHostInvitation.Type;

/** Who is in a share, for whoever is in it. */
export const ConnectSharedHostShare = Schema.Struct({
  share: ConnectSharedId,
  people: Schema.Array(ConnectSharedHostPerson).check(
    Schema.isMaxLength(CONNECT_SHARED_MOST.entriesWithEnds),
  ),
  invitations: Schema.Array(ConnectSharedHostInvitation).check(
    Schema.isMaxLength(CONNECT_INVITATION_MOST.open),
  ),
});
export type ConnectSharedHostShare = typeof ConnectSharedHostShare.Type;

/** Somebody by a share that they are in. */
const PersonIn = { share: ConnectSharedId, person: PositiveInt };

/** Before an artifact is shared, or shared with one more. */
export const ConnectSharedHostPreview = Schema.Struct({
  /** What is taken out of it, or what keeps it here. */
  leaves: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("ready"),
      /** Sources that it names, and links in its text to other things of the person's. */
      sources: NonNegativeInt,
      links: NonNegativeInt,
    }),
    Schema.Struct({ kind: Schema.Literal("held-back"), ...ConnectSharedHostHeldBack.fields }),
  ]),
  /** Those this person shares something else with, and who need no invitation. */
  known: Schema.Array(Schema.Struct({ ...PersonIn, ...Somebody })).check(
    Schema.isMaxLength(CONNECT_SHARED_MOST.entriesWithEnds),
  ),
});
export type ConnectSharedHostPreview = typeof ConnectSharedHostPreview.Type;

/** Somebody else's invitation, once it was pasted. */
export const ConnectSharedHostFound = Schema.Struct({
  offer: Digest,
  name: ConnectName,
  address: UserEmailAddress,
  card: Digest,
  may: ConnectSharedRight,
  until: UtcTimestamp,
  mustCompare: Schema.optional(Schema.Literal(true)),
  /** This person asked by it already. */
  hasAsked: Schema.optional(Schema.Literal(true)),
});
export type ConnectSharedHostFound = typeof ConnectSharedHostFound.Type;

/** Whatever the code was copied with. */
const Pasted = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20_000));

/** Reviewed membership snapshot for one share being begun anew. */
export const ConnectSharedHostBeginAnewReviewed = Schema.Struct({
  share: ConnectSharedId,
  people: Schema.Array(
    Schema.Struct({
      person: PositiveInt,
      may: ConnectSharedRight,
      cards: Schema.Array(Digest).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(CONNECT_SHARED_MOST.cards),
      ),
    }),
  ).check(Schema.isMaxLength(CONNECT_SHARED_MOST.entriesWithEnds)),
});
export type ConnectSharedHostBeginAnewReviewed = typeof ConnectSharedHostBeginAnewReviewed.Type;

/** Which shared artifact (or kept 30-day work item) a page or media action refers to. */
export const ConnectSharedPageTarget = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("share"),
    share: ConnectSharedId,
    versionId: Schema.optional(CanvasVersionId),
  }),
  Schema.Struct({
    kind: Schema.Literal("work"),
    workId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  }),
]);
export type ConnectSharedPageTarget = typeof ConnectSharedPageTarget.Type;

export const ConnectSharedHostCommand = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("look") }),
  Schema.Struct({ kind: Schema.Literal("preview"), canvasId: CanvasId }),
  /** With one more person: by an invitation, or somebody that this person shares with already. */
  Schema.Struct({
    kind: Schema.Literal("share"),
    canvasId: CanvasId,
    may: ConnectSharedRight,
    /** What this person calls themselves to the others. */
    name: ConnectName,
    known: Schema.optional(Schema.Struct(PersonIn)),
  }),
  Schema.Struct({ kind: Schema.Literal("take-back"), invitation: ConnectInvitationName }),
  Schema.Struct({
    kind: Schema.Literal("let-in"),
    invitation: ConnectInvitationName,
    answer: Digest,
    may: ConnectSharedRight,
    hasCompared: Schema.Boolean,
    /** Offer digest and participating cards shown to the owner when they compared 20-digit numbers. */
    expected: Schema.optional(
      Schema.Struct({
        offer: Digest,
        card: Digest,
        ownCard: Schema.optional(Digest),
      }),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("refuse"),
    invitation: ConnectInvitationName,
    answer: Digest,
  }),
  /** Who is in a share. */
  Schema.Struct({ kind: Schema.Literal("list"), share: ConnectSharedId }),
  Schema.Struct({ kind: Schema.Literal("change-right"), ...PersonIn, may: ConnectSharedRight }),
  Schema.Struct({ kind: Schema.Literal("end"), ...PersonIn }),
  /** For everybody. */
  Schema.Struct({ kind: Schema.Literal("stop"), share: ConnectSharedId }),
  /** The numbers of some cards, in that order. */
  Schema.Struct({
    kind: Schema.Literal("numbers"),
    cards: Schema.Array(Digest).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  }),
  /** The person has seen what became of two versions that were made at once. */
  Schema.Struct({ kind: Schema.Literal("both-seen"), share: ConnectSharedId }),
  /** What somebody else's invitation says. */
  Schema.Struct({ kind: Schema.Literal("find"), pasted: Pasted }),
  Schema.Struct({
    kind: Schema.Literal("ask"),
    pasted: Pasted,
    name: ConnectName,
    hasCompared: Schema.Boolean,
    /** Offer digest and participating cards shown to the guest when they checked the invitation. */
    expected: Schema.optional(
      Schema.Struct({
        offer: Digest,
        card: Digest,
        ownCard: Schema.optional(Digest),
      }),
    ),
  }),
  /** Not any more in one of somebody else's, or in none that its owner shares with this person. */
  Schema.Struct({
    kind: Schema.Literal("leave"),
    share: ConnectSharedId,
    all: Schema.optional(Schema.Literal(true)),
  }),
  /** Begins one or more shares anew (after a restore, or when a book is full). */
  Schema.Struct({
    kind: Schema.Literal("begin-anew"),
    shares: Schema.Array(ConnectSharedId).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
    /** Exact membership reviewed by the owner for each share before beginning anew. */
    reviewed: Schema.Array(ConnectSharedHostBeginAnewReviewed).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(500),
    ),
  }),
  /** Keeps a standalone copy of a shared artifact (or of kept 30-day work) as the person's own. */
  Schema.Struct({
    kind: Schema.Literal("keep-copy"),
    from: ConnectSharedPageTarget,
  }),
  /** Keeps a standalone copy of 30-day kept work with inert placeholders for missing media. */
  Schema.Struct({
    kind: Schema.Literal("keep-work-without-missing-media"),
    workId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
    expectedMissingDigest: Digest,
  }),
  /** Downloads uncached media for an open share or reachable kept work for offline use. */
  Schema.Struct({
    kind: Schema.Literal("cache-media"),
    target: ConnectSharedPageTarget,
  }),
  /** Throws away a kept 30-day work item. */
  Schema.Struct({
    kind: Schema.Literal("discard-work"),
    workId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  }),
  /** Whose changes the artifact may lack if closed from this computer while elsewhere or in Plan. */
  Schema.Struct({
    kind: Schema.Literal("close-preview"),
    share: ConnectSharedId,
  }),
]);
export type ConnectSharedHostCommand = typeof ConnectSharedHostCommand.Type;
export const decodeConnectSharedHostCommand = Schema.decodeUnknownSync(
  ConnectSharedHostCommand,
  STRICT_DECODE_OPTIONS,
);

/** One share that was begun anew, and anyone who must be invited again. */
export const ConnectSharedHostBegunAnew = Schema.Struct({
  from: ConnectSharedId,
  next: ConnectSharedId,
  reinvite: Schema.Array(Schema.Struct(Somebody)).check(
    Schema.isMaxLength(CONNECT_SHARED_MOST.entriesWithEnds),
  ),
});
export type ConnectSharedHostBegunAnew = typeof ConnectSharedHostBegunAnew.Type;

export const ConnectSharedHostAnswer = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("ok"),
    shares: ConnectSharedHostStatus,
    preview: Schema.optional(ConnectSharedHostPreview),
    /** Which one it is that the artifact is shared by. */
    share: Schema.optional(ConnectSharedId),
    /** For the person to send. */
    code: Schema.optional(Schema.String.check(Schema.isMaxLength(1_000))),
    list: Schema.optional(ConnectSharedHostShare),
    numbers: Schema.optional(
      Schema.Array(Schema.String.check(Schema.isPattern(/^\d{4}( \d{4}){4}$/))).check(
        Schema.isMaxLength(100),
      ),
    ),
    found: Schema.optional(ConnectSharedHostFound),
    copied: Schema.optional(
      Schema.Struct({
        canvasId: CanvasId,
        threadId: ThreadId,
        title: Title,
      }),
    ),
    begunAnew: Schema.optional(
      Schema.Array(ConnectSharedHostBegunAnew).check(Schema.isMaxLength(500)),
    ),
    closePreview: Schema.optional(
      Schema.Struct({
        mayLack: Schema.Boolean,
        writers: Schema.Array(Schema.Struct(Somebody)).check(Schema.isMaxLength(500)),
      }),
    ),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    kind: ConnectSharedHostRefusalKind,
    /** The Octant Connect that an invitation is for, where that is another. */
    address: Schema.optional(Schema.String),
    shares: ConnectSharedHostStatus,
  }),
]);
export type ConnectSharedHostAnswer = typeof ConnectSharedHostAnswer.Type;
export const decodeConnectSharedHostAnswer = Schema.decodeUnknownSync(
  ConnectSharedHostAnswer,
  STRICT_DECODE_OPTIONS,
);

// Reading and editing a shared artifact on its own page in a window on this
// computer. Reuses Canvas contracts so the shared page can render through the
// ordinary artifact view with a smaller client.

export const ConnectSharedPagePassedOver = Schema.Struct({
  place: PositiveInt,
  person: NonNegativeInt,
  name: Schema.optional(ConnectName),
  at: UtcTimestamp,
});
export type ConnectSharedPagePassedOver = typeof ConnectSharedPagePassedOver.Type;

export const ConnectSharedPageMeta = Schema.Struct({
  share: ConnectSharedId,
  workId: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128))),
  workKind: Schema.optional(Schema.Literals(["unsent", "sent", "merge-aside", "close-unkept"])),
  keptUntil: Schema.optional(UtcTimestamp),
  may: Schema.Union([Schema.Literal("own"), ConnectSharedRight]),
  standing: ConnectSharedHostStanding,
  from: Schema.Struct(Somebody),
  title: Schema.optional(Title),
  unsent: Schema.optional(Schema.Literal(true)),
  sendingProblem: Schema.optional(ConnectSharedHostRefusalKind),
  both: Schema.optional(ConnectSharedHostBoth),
  isNearlyFull: Schema.optional(Schema.Literal(true)),
  isCappedHistory: Schema.optional(Schema.Literal(true)),
  reportTo: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500))),
  missingMedia: Schema.optional(ConnectSharedHostMissingMedia),
  uncachedMedia: Schema.optional(Schema.Struct({ count: PositiveInt, bytes: PositiveInt })),
  passedOver: Schema.Array(ConnectSharedPagePassedOver).check(Schema.isMaxLength(100)),
  versionAuthor: Schema.optional(
    Schema.Struct({
      person: NonNegativeInt,
      name: Schema.optional(ConnectName),
      at: UtcTimestamp,
      isOwn: Schema.optional(Schema.Literal(true)),
    }),
  ),
});
export type ConnectSharedPageMeta = typeof ConnectSharedPageMeta.Type;

export const ConnectSharedPageGetRequest = ConnectSharedPageTarget;
export type ConnectSharedPageGetRequest = typeof ConnectSharedPageGetRequest.Type;
export const decodeConnectSharedPageGetRequest = Schema.decodeUnknownSync(
  ConnectSharedPageGetRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSharedPageGetAnswer = Schema.Struct({
  outcome: CanvasGetOutcome,
  meta: Schema.optional(ConnectSharedPageMeta),
});
export type ConnectSharedPageGetAnswer = typeof ConnectSharedPageGetAnswer.Type;
export const decodeConnectSharedPageGetAnswer = Schema.decodeUnknownSync(
  ConnectSharedPageGetAnswer,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSharedPageHistoryRequest = Schema.Struct({
  share: ConnectSharedId,
});
export type ConnectSharedPageHistoryRequest = typeof ConnectSharedPageHistoryRequest.Type;
export const decodeConnectSharedPageHistoryRequest = Schema.decodeUnknownSync(
  ConnectSharedPageHistoryRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSharedPageHistoryAuthor = Schema.Struct({
  person: NonNegativeInt,
  name: Schema.optional(ConnectName),
  isOwn: Schema.optional(Schema.Literal(true)),
  isUnusable: Schema.optional(Schema.Literal(true)),
  isLater: Schema.optional(Schema.Literal(true)),
});
export type ConnectSharedPageHistoryAuthor = typeof ConnectSharedPageHistoryAuthor.Type;

export const ConnectSharedPageHistoryAnswer = Schema.Struct({
  outcome: CanvasHistoryOutcome,
  isCapped: Schema.Boolean,
  passedOver: Schema.Array(ConnectSharedPagePassedOver).check(Schema.isMaxLength(100)),
  authors: Schema.Record(Schema.String, ConnectSharedPageHistoryAuthor),
});
export type ConnectSharedPageHistoryAnswer = typeof ConnectSharedPageHistoryAnswer.Type;
export const decodeConnectSharedPageHistoryAnswer = Schema.decodeUnknownSync(
  ConnectSharedPageHistoryAnswer,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSharedPageDesignAssetsRequest = Schema.Struct({
  target: ConnectSharedPageTarget,
  blockId: CanvasBlockId,
});
export type ConnectSharedPageDesignAssetsRequest = typeof ConnectSharedPageDesignAssetsRequest.Type;
export const decodeConnectSharedPageDesignAssetsRequest = Schema.decodeUnknownSync(
  ConnectSharedPageDesignAssetsRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSharedPageLookFontsRequest = Schema.Struct({
  target: ConnectSharedPageTarget,
});
export type ConnectSharedPageLookFontsRequest = typeof ConnectSharedPageLookFontsRequest.Type;
export const decodeConnectSharedPageLookFontsRequest = Schema.decodeUnknownSync(
  ConnectSharedPageLookFontsRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSharedPageDesignRunRequest = Schema.Struct({
  target: ConnectSharedPageTarget,
  blockId: CanvasBlockId,
  frameId: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128))),
  frameTheme: Schema.optional(CanvasFrameTheme),
});
export type ConnectSharedPageDesignRunRequest = typeof ConnectSharedPageDesignRunRequest.Type;
export const decodeConnectSharedPageDesignRunRequest = Schema.decodeUnknownSync(
  ConnectSharedPageDesignRunRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSharedPageVideoTicketRequest = Schema.Struct({
  target: ConnectSharedPageTarget,
  blockId: CanvasBlockId,
});
export type ConnectSharedPageVideoTicketRequest = typeof ConnectSharedPageVideoTicketRequest.Type;
export const decodeConnectSharedPageVideoTicketRequest = Schema.decodeUnknownSync(
  ConnectSharedPageVideoTicketRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSharedPageEditCommand = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("document"), command: CanvasDocumentReviseCommand }),
  Schema.Struct({ kind: Schema.Literal("preserve-work"), command: CanvasDocumentReviseCommand }),
  Schema.Struct({ kind: Schema.Literal("layout"), command: CanvasDiagramLayoutReviseCommand }),
  Schema.Struct({ kind: Schema.Literal("plan"), command: CanvasPlanTaskReviseCommand }),
  Schema.Struct({ kind: Schema.Literal("deck"), command: CanvasDeckProposeCommand }),
  Schema.Struct({ kind: Schema.Literal("design-system"), command: CanvasDesignSystemApplyCommand }),
  Schema.Struct({ kind: Schema.Literal("restore"), command: CanvasVersionRestoreCommand }),
  Schema.Struct({ kind: Schema.Literal("revise"), command: CanvasReviseRequest }),
  Schema.Struct({
    kind: Schema.Literal("spreadsheet-import"),
    command: CanvasSpreadsheetImportRequest,
  }),
]);
export type ConnectSharedPageEditCommand = typeof ConnectSharedPageEditCommand.Type;

export const ConnectSharedPageEditRequest = Schema.Struct({
  share: ConnectSharedId,
  edit: ConnectSharedPageEditCommand,
});
export type ConnectSharedPageEditRequest = typeof ConnectSharedPageEditRequest.Type;
export const decodeConnectSharedPageEditRequest = Schema.decodeUnknownSync(
  ConnectSharedPageEditRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSharedPageEditAnswer = Schema.Struct({
  result: Schema.Union([
    CanvasDiagramLayoutReviseResult,
    CanvasVersionRestoreResult,
    CanvasReviseResult,
    CanvasSpreadsheetImportResult,
  ]),
  shares: ConnectSharedHostStatus,
  /** The exact kept work item created when preserving an unsaved edit buffer. */
  workId: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128))),
});
export type ConnectSharedPageEditAnswer = typeof ConnectSharedPageEditAnswer.Type;
export const decodeConnectSharedPageEditAnswer = Schema.decodeUnknownSync(
  ConnectSharedPageEditAnswer,
  STRICT_DECODE_OPTIONS,
);

export const decodeConnectSharedPageDesignAssetsAnswer = Schema.decodeUnknownSync(
  CanvasDesignAssetsOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectSharedPageLookFontsAnswer = Schema.decodeUnknownSync(
  CanvasLookFontsOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectSharedPageDesignRunAnswer = Schema.decodeUnknownSync(
  CanvasDesignRunOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectSharedPageVideoTicketAnswer = Schema.decodeUnknownSync(
  CanvasVideoTicketOutcome,
  STRICT_DECODE_OPTIONS,
);

/** Beside the routes of Octant Connect itself, for a window on this computer only. */
export const CONNECT_SHARED_HOST_ROUTES = {
  status: "/api/desktop/connect/shares",
  command: "/api/desktop/connect/shares/command",
  pageGet: "/api/desktop/connect/shares/page/get",
  pageHistory: "/api/desktop/connect/shares/page/history",
  pageDesignAssets: "/api/desktop/connect/shares/page/design-assets",
  pageLookFonts: "/api/desktop/connect/shares/page/look-fonts",
  pageDesignRun: "/api/desktop/connect/shares/page/design-run",
  pageVideoTicket: "/api/desktop/connect/shares/page/video-ticket",
  pageEdit: "/api/desktop/connect/shares/page/edit",
} as const;
