import { Schema } from "effect";
import { CanvasId } from "./canvas";
import { ConnectLibraryCodeGone } from "./connectLibrary";
import { ConnectLibraryStanding } from "./connectLibraryStanding";
import { UtcTimestamp } from "./events";
import { ConnectEntryId, ConnectHostRefusalKind, ConnectMemberKey } from "./octantConnect";
import { NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

export { ConnectLibraryStanding };

// What a window on this computer, or `octant connect library` there, asks its
// own host about the artifact library on Octant Connect, and what the host
// answers. A recovery code is in an answer once, for the person's eyes, and in
// no status. Rules: docs/design/connect-artifact-library.md, "Where it appears".

/** What a computer calls itself in what it wrote. */
const ComputerName = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));

export const ConnectLibraryHostComputer = Schema.Struct({
  member: ConnectMemberKey,
  /** Its sign-in, which has the name that the person gave it. */
  entryId: Schema.optional(ConnectEntryId),
  name: Schema.optional(ComputerName),
  own: Schema.optional(Schema.Literal(true)),
  /** `none` for one that has no library. */
  standing: Schema.Literals(["in-step", "needs-digits", "needs-keys", "none"]),
  sentAt: Schema.optional(UtcTimestamp),
  /** Something it wrote is missing. */
  missing: Schema.optional(Schema.Literal(true)),
  /** Two different files stand for one place in what it wrote, so its key was copied. */
  copied: Schema.optional(Schema.Literal(true)),
});
export type ConnectLibraryHostComputer = typeof ConnectLibraryHostComputer.Type;

export const ConnectLibraryHostCode = Schema.Union([
  /** The service has not answered since Octant started, so whether there is one is not known. */
  Schema.Struct({ kind: Schema.Literal("unread") }),
  Schema.Struct({
    kind: Schema.Literal("none"),
    /** There was one, and why it no longer stands. */
    gone: Schema.optional(ConnectLibraryCodeGone),
  }),
  /** Made here, and the service does not have the file that it is in. That is sent by itself. */
  Schema.Struct({ kind: Schema.Literal("waits") }),
  Schema.Struct({
    kind: Schema.Literal("stands"),
    /** The computer it was made on, and when this one first saw it. */
    by: Schema.optional(ConnectMemberKey),
    on: Schema.optional(ComputerName),
    here: Schema.optional(Schema.Literal(true)),
    at: Schema.optional(UtcTimestamp),
    /** Whether it would bring back what this computer has. */
    reaches: Schema.Boolean,
  }),
]);
export type ConnectLibraryHostCode = typeof ConnectLibraryHostCode.Type;

/** So many pictures, videos and fonts that artifacts show, and how large they are together. */
const Enclosures = Schema.Struct({ things: NonNegativeInt, bytes: NonNegativeInt });
export type ConnectLibraryHostEnclosures = typeof Enclosures.Type;

/** `low` from four fifths of the room on, and `full` once something waits for some. */
export const ConnectLibraryHostRoomLevel = Schema.Literals(["low", "full"]);
export type ConnectLibraryHostRoomLevel = typeof ConnectLibraryHostRoomLevel.Type;

export const ConnectLibraryHostStatus = Schema.Struct({
  standing: ConnectLibraryStanding,
  /** Whether the service keeps a library for this account. Absent until it was asked. */
  offered: Schema.optional(Schema.Boolean),
  problem: Schema.optional(
    Schema.Union([ConnectHostRefusalKind, Schema.Literal("library-failed")]),
  ),
  /** The Connect address, once signed in. */
  address: Schema.optional(Schema.String),
  lookedAt: Schema.optional(UtcTimestamp),
  /** Changes made here that the service does not have yet. */
  waiting: NonNegativeInt,
  reading: Schema.optional(Schema.Struct({ done: NonNegativeInt, total: NonNegativeInt })),
  space: Schema.optional(
    Schema.Struct({
      bytes: NonNegativeInt,
      mostBytes: NonNegativeInt,
      level: Schema.optional(ConnectLibraryHostRoomLevel),
      /** A window on this computer has told the person that. */
      isSaid: Schema.optional(Schema.Literal(true)),
    }),
  ),
  /** Pictures, videos and fonts that are not where they should be yet. They go after all text. */
  enclosures: Schema.optional(
    Schema.Struct({
      toSend: Schema.optional(Enclosures),
      /** The account has no room for these. */
      withoutRoom: Schema.optional(Enclosures),
      /** Another computer has them, or they are on their way from there. */
      toCome: Schema.optional(Enclosures),
      /** There is too little free space on this computer for what is to come. */
      isDiskFull: Schema.optional(Schema.Literal(true)),
      /** Artifacts made here show these, and this computer has no room to keep and send them. */
      unkept: Schema.optional(Enclosures),
    }),
  ),
  computers: Schema.Array(ConnectLibraryHostComputer).check(Schema.isMaxLength(300)),
  code: ConnectLibraryHostCode,
  /** Rows from an earlier list that this computer cannot read. They take up room. */
  earlier: NonNegativeInt,
  /** Somebody deleted the library, which turned it off here. */
  deleted: Schema.optional(
    Schema.Struct({
      at: UtcTimestamp,
      by: Schema.optional(ConnectMemberKey),
      here: Schema.optional(Schema.Literal(true)),
      on: Schema.optional(ComputerName),
      /** By none of the person's computers of today, so perhaps not by the person. */
      doubted: Schema.optional(Schema.Literal(true)),
    }),
  ),
  /** All of it goes at this time, unless somebody stops it. */
  goesAt: Schema.optional(UtcTimestamp),
  /**
   * This computer syncs through a folder or a bucket. One that is only in use
   * stops when this is turned on, and one it has joined has to be left first.
   */
  otherStore: Schema.optional(Schema.Literals(["in-use", "joined"])),
});
export type ConnectLibraryHostStatus = typeof ConnectLibraryHostStatus.Type;
export const decodeConnectLibraryHostStatus = Schema.decodeUnknownSync(
  ConnectLibraryHostStatus,
  STRICT_DECODE_OPTIONS,
);

/** Stands for the versions that an artifact has there, as they were listed. */
const ArtifactMark = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));

/** As the person typed it, with whatever they put between the groups. */
const TypedCode = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100));

export const ConnectLibraryHostCommand = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("look") }),
  /** How many versions here are not in the library, as far as it was read, and how large they are. */
  Schema.Struct({ kind: Schema.Literal("count") }),
  /** On a computer where it is on, `everything` also sends what was here before that. */
  Schema.Struct({
    kind: Schema.Literal("turn-on"),
    send: Schema.Literals(["new", "everything"]),
  }),
  Schema.Struct({ kind: Schema.Literal("turn-off") }),
  /** Makes a recovery code, which is not in use before `keep-code`. */
  Schema.Struct({ kind: Schema.Literal("make-code") }),
  /** The last two groups of it, typed back. */
  Schema.Struct({ kind: Schema.Literal("keep-code"), typed: TypedCode }),
  Schema.Struct({
    kind: Schema.Literal("use-code"),
    code: TypedCode,
    /** Whom the person had after somebody took them off. Absent until they were asked. */
    had: Schema.optional(Schema.Array(ConnectMemberKey).check(Schema.isMaxLength(300))),
  }),
  /** Goes on without the entries of the signed list that somebody else had. */
  Schema.Struct({ kind: Schema.Literal("go-on") }),
  Schema.Struct({ kind: Schema.Literal("delete-everything") }),
  /** Every row after seven days, for a person with no computer that has a right to them. */
  Schema.Struct({ kind: Schema.Literal("order-deletion") }),
  Schema.Struct({ kind: Schema.Literal("stop-deletion") }),
  /** Which artifacts take up how much of the room. */
  Schema.Struct({ kind: Schema.Literal("list-room") }),
  /**
   * One artifact, with every version that this computer knows of, and what
   * those show. The mark is from the list that the person chose it on, so that
   * no version goes that they were not told of.
   */
  Schema.Struct({
    kind: Schema.Literal("delete-artifact"),
    canvasId: CanvasId,
    mark: ArtifactMark,
  }),
  /** The person was told how little room is left, so no other window says it again. */
  Schema.Struct({ kind: Schema.Literal("room-said"), level: ConnectLibraryHostRoomLevel }),
]);
export type ConnectLibraryHostCommand = typeof ConnectLibraryHostCommand.Type;
export const decodeConnectLibraryHostCommand = Schema.decodeUnknownSync(
  ConnectLibraryHostCommand,
  STRICT_DECODE_OPTIONS,
);

export const ConnectLibraryHostRefusalKind = Schema.Union([
  ConnectHostRefusalKind,
  Schema.Literals([
    /** This computer is in a replica in a folder or a bucket, and has to leave that first. */
    "other-store",
    /** The library is not on here. */
    "library-off",
    /** It is still reading, so ask again in a moment. */
    "library-busy",
    /** This computer cannot go on with it for a reason of its own, such as a full disk. */
    "library-failed",
    "library-full",
    /** The operator lets nothing new in. */
    "library-paused",
    /** It cannot be written yet, since something else has to be there first. */
    "library-waits",
    /** Another computer has not given this one its keys, so what it sent cannot be told apart. */
    "library-needs-keys",
    /** The artifact has other versions there than when it was listed. */
    "library-artifact-changed",
    /** What was typed is no recovery code, or not the end of the one that was shown. */
    "code-mistyped",
    /** No library here was opened with that code. */
    "code-unknown",
  ]),
]);
export type ConnectLibraryHostRefusalKind = typeof ConnectLibraryHostRefusalKind.Type;

/** A computer that somebody took off a list, and that the person may have had afterwards. */
export const ConnectLibraryHostQuestion = Schema.Struct({
  member: ConnectMemberKey,
  name: Schema.optional(ComputerName),
  offAt: Schema.optional(UtcTimestamp),
  /** Which one took it off, and what that called itself. */
  by: Schema.optional(ConnectMemberKey),
  offBy: Schema.optional(ComputerName),
});
export type ConnectLibraryHostQuestion = typeof ConnectLibraryHostQuestion.Type;

/** How many artifacts are listed by themselves. */
export const CONNECT_LIBRARY_HOST_MOST_LISTED = 1_000;

const RoomOfArtifact = Schema.Struct({
  canvasId: CanvasId,
  /** Absent where it is not on this computer: deleted here for good, or still to come. */
  title: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500))),
  isPurged: Schema.optional(Schema.Literal(true)),
  versions: NonNegativeInt,
  /** Another one as soon as other versions are there. */
  mark: ArtifactMark,
  bytes: PositiveInt,
});

/** What takes up the room there, as far as this computer can read it. */
export const ConnectLibraryHostRoom = Schema.Struct({
  /** The largest first, each with its pictures, videos, fonts and comments. */
  artifacts: Schema.Array(RoomOfArtifact).check(
    Schema.isMaxLength(CONNECT_LIBRARY_HOST_MOST_LISTED),
  ),
  /** Those that are smaller than all of these. */
  others: Schema.optional(Schema.Struct({ artifacts: PositiveInt, bytes: PositiveInt })),
  /** Key files, and notes about what was deleted. */
  ownBytes: NonNegativeInt,
  /** Deleted, and not gone from there yet. */
  goingBytes: NonNegativeInt,
  /** Deleted, and kept there: another computer sent it, and this one has no right to it. */
  keptBytes: Schema.optional(PositiveInt),
  /** What this computer cannot read. */
  shutBytes: NonNegativeInt,
});
export type ConnectLibraryHostRoom = typeof ConnectLibraryHostRoom.Type;

export const ConnectLibraryHostAnswer = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("ok"),
    library: ConnectLibraryHostStatus,
    count: Schema.optional(Schema.Struct({ versions: NonNegativeInt, bytes: NonNegativeInt })),
    /** Shown once. */
    code: Schema.optional(Schema.String.check(Schema.isMaxLength(100))),
    asks: Schema.optional(Schema.Array(ConnectLibraryHostQuestion).check(Schema.isMaxLength(300))),
    room: Schema.optional(ConnectLibraryHostRoom),
    /**
     * Whether the artifact is gone from there, or goes as soon as Octant Connect
     * answers. `partly` where a computer sent some of it that this one has no
     * right to delete for.
     */
    deletion: Schema.optional(Schema.Literals(["done", "waits", "partly"])),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    kind: ConnectLibraryHostRefusalKind,
    library: ConnectLibraryHostStatus,
  }),
]);
export type ConnectLibraryHostAnswer = typeof ConnectLibraryHostAnswer.Type;
export const decodeConnectLibraryHostAnswer = Schema.decodeUnknownSync(
  ConnectLibraryHostAnswer,
  STRICT_DECODE_OPTIONS,
);

/** Beside the routes of Octant Connect itself, for a window on this computer only. */
export const CONNECT_LIBRARY_HOST_ROUTES = {
  status: "/api/desktop/connect/library",
  command: "/api/desktop/connect/library/command",
} as const;
