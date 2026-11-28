/**
 * One write-once record in a store a person set aside for artifact sync.
 *
 * The file is `<instanceId>/<sequence>.json`. A detached signature sits beside
 * it at `<instanceId>/<sequence>.sig`. Both are write-once. This module names
 * those paths and decodes the JSON; it does not write either file and it does
 * not verify a signature. An artifact entry's payload is the bundle the
 * mirror writes, not a second document. A membership entry is a record about
 * who shares the store and carries no artifact at all. The detached
 * signature covers an entry's encoded bytes whole - origin, kind, parents,
 * the claimed content hash, and the bundle - so a rewrite of any of them is
 * a different signature.
 *
 * An unknown format fails closed. A decoder that guessed would apply a record
 * this host does not know how to read.
 */

import { personDecides } from "./hostAnswer";
import { Schema } from "effect";
import { ArtifactBundle, decodeArtifactBundle, encodeArtifactBundle } from "./artifactBundle";
import { CanvasId, CanvasVersionId } from "./canvasIdentity";
import {
  CANVAS_COMMENT_BODY_MAX_CHARS,
  CANVAS_COMMENT_REPLY_BODY_MAX_CHARS,
  CanvasCommentAnchor,
  CanvasCommentId,
  CanvasCommentReplyId,
} from "./canvasBoard";
import { CanvasChoiceAnswer } from "./canvasChoiceAnswer";
import { CanvasActor, CanvasBlockId } from "./canvasIdentity";
import { UtcTimestamp } from "./events";
import { HostId } from "./host";

const strict = { parseOptions: { onExcessProperty: "error" as const } };
const PositiveInt = Schema.Int.pipe(Schema.positive());

export const REPLICA_ENTRY_FORMAT = "octant.replica-entry/2" as const;

const brandedUuid = <B extends string>(brand: B) => Schema.UUID.pipe(Schema.brand(brand));

/**
 * An instance id is derived from the device key it signs with: the first 16
 * bytes of SHA-256 over the key's SPKI bytes, written as a UUIDv8. A record
 * whose id is not its key's is not valid, so no approval can name another key
 * for an id and no rewrite can change a member's key. The host checks that
 * binding; this schema only reads the shape.
 */
export const ReplicaInstanceId = brandedUuid("ReplicaInstanceId");
export type ReplicaInstanceId = typeof ReplicaInstanceId.Type;

function isReplicaDisplayName(value: string): boolean {
  if (value !== value.normalize("NFC") || value === "." || value === "..") return false;
  for (const character of value) {
    const code = character.codePointAt(0);
    if (code === undefined || code < 0x20 || character === "\\" || character === "/") return false;
  }
  return true;
}

/**
 * The name of the computer that wrote the entry, as that computer names
 * itself. It is not a path and it is not an instance id.
 */
export const ReplicaDisplayName = Schema.NonEmptyTrimmedString.pipe(
  Schema.maxLength(128),
  Schema.filter(isReplicaDisplayName),
);
export type ReplicaDisplayName = typeof ReplicaDisplayName.Type;

/**
 * Base64 SPKI bytes of the Ed25519 device key an instance signs entries with.
 * Ed25519 SPKI is 44 DER bytes, which base64 encodes to 60 characters with
 * one padding character; a different-length string is not an Ed25519 SPKI.
 */
export const ReplicaDevicePublicKey = Schema.String.pipe(Schema.pattern(/^[A-Za-z0-9+/]{59}=$/));
export type ReplicaDevicePublicKey = typeof ReplicaDevicePublicKey.Type;

/**
 * Who wrote an entry. Every entry carries its writer's public key, so whether
 * a record is valid depends on that one file alone: its signature checks
 * against this key, and its instance id is this key's id.
 */
export const ReplicaOrigin = Schema.Struct({
  instanceId: ReplicaInstanceId,
  displayName: ReplicaDisplayName,
  sequence: PositiveInt,
  publicKey: ReplicaDevicePublicKey,
}).annotations(strict);
export type ReplicaOrigin = typeof ReplicaOrigin.Type;

/**
 * Where the artifact was created. A later revision from another computer
 * still carries this identity; it does not become that computer's artifact.
 * `hostId` is the replica instance that first published the artifact, since
 * every host calls itself `local`. `projectName` is the name of the Project
 * the writer filed this version under, so another computer can show where it
 * came from before anything binds it to a Project there.
 */
export const ReplicaArtifactOrigin = Schema.Struct({
  canvasId: CanvasId,
  hostId: HostId,
  projectName: Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(256)),
}).annotations(strict);
export type ReplicaArtifactOrigin = typeof ReplicaArtifactOrigin.Type;

export const ReplicaParentVersion = Schema.Struct({
  versionId: CanvasVersionId,
}).annotations(strict);
export type ReplicaParentVersion = typeof ReplicaParentVersion.Type;

export const ReplicaParents = Schema.Array(ReplicaParentVersion).pipe(
  Schema.maxItems(16),
  Schema.filter(
    (parents) => new Set(parents.map((parent) => String(parent.versionId))).size === parents.length,
  ),
);
export type ReplicaParents = typeof ReplicaParents.Type;

/** Lowercase hex SHA-256 of {@link replicaEntryContentPreimage}. */
export const ReplicaContentHash = Schema.String.pipe(Schema.pattern(/^[a-f0-9]{64}$/));
export type ReplicaContentHash = typeof ReplicaContentHash.Type;

/**
 * A verdict the host already reached. `verified` means the detached signature
 * over `encodeReplicaEntry(entry)` matched, so every field the record
 * carries was covered. Missing is not verified: an entry whose signature was
 * not checked is not an entry that passed.
 */
export const ReplicaSignatureVerdict = Schema.Literal("verified", "bad-signature", "missing");
export type ReplicaSignatureVerdict = typeof ReplicaSignatureVerdict.Type;

const ReplicaEntryFields = {
  format: Schema.Literal(REPLICA_ENTRY_FORMAT),
  origin: ReplicaOrigin,
  artifact: ReplicaArtifactOrigin,
  parents: ReplicaParents,
  contentHash: ReplicaContentHash,
  bundle: ArtifactBundle,
} as const;

export const ReplicaVersionEntry = Schema.Struct({
  kind: Schema.Literal("artifact-version"),
  ...ReplicaEntryFields,
}).annotations(strict);
export type ReplicaVersionEntry = typeof ReplicaVersionEntry.Type;

export const ReplicaTombstoneEntry = Schema.Struct({
  kind: Schema.Literal("artifact-tombstone"),
  ...ReplicaEntryFields,
}).annotations(strict);
export type ReplicaTombstoneEntry = typeof ReplicaTombstoneEntry.Type;

export const ReplicaArtifactEntry = Schema.Union(ReplicaVersionEntry, ReplicaTombstoneEntry);
export type ReplicaArtifactEntry = typeof ReplicaArtifactEntry.Type;

/** One write-once slot of one instance: `<instanceId>/<sequence>.json`. */
export const ReplicaSlotRef = Schema.Struct({
  instanceId: ReplicaInstanceId,
  sequence: PositiveInt,
}).annotations(strict);
export type ReplicaSlotRef = typeof ReplicaSlotRef.Type;

const commentBody = (maxLength: number) =>
  Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(maxLength));

/**
 * One change to a Canvas's comment threads, as it travels between computers.
 * A comment and a reply carry what the person wrote and when; the device a
 * comment came through on its own computer stays there. A tombstone is a
 * deletion: it removes the comment and its replies wherever it is read, and
 * the entry stays in the log.
 */
export const ReplicaCommentChange = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("comment"),
    commentId: CanvasCommentId,
    anchor: CanvasCommentAnchor,
    author: CanvasActor,
    body: commentBody(CANVAS_COMMENT_BODY_MAX_CHARS),
    createdAt: UtcTimestamp,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("reply"),
    commentId: CanvasCommentId,
    replyId: CanvasCommentReplyId,
    author: CanvasActor,
    body: commentBody(CANVAS_COMMENT_REPLY_BODY_MAX_CHARS),
    createdAt: UtcTimestamp,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("resolve"),
    commentId: CanvasCommentId,
    resolvedBy: CanvasActor,
    resolvedAt: UtcTimestamp,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("tombstone"),
    commentId: CanvasCommentId,
    deletedBy: CanvasActor,
    deletedAt: UtcTimestamp,
  }).annotations(strict),
);
export type ReplicaCommentChange = typeof ReplicaCommentChange.Type;

/**
 * A change to a Canvas's comment threads, carried in the same log as its
 * versions and under the same rules: write-once, signed by the computer that
 * wrote it, and never overwritten. `after` names, for each other computer,
 * the newest comment entry on this Canvas the writer held when the change
 * was made, so every reader applies a change only after what its writer had
 * already seen; the writer's own earlier entries come first by its sequence.
 * `contentHash` is the SHA-256 of {@link replicaCommentContentPreimage}.
 */
export const ReplicaCommentEntry = Schema.Struct({
  format: Schema.Literal(REPLICA_ENTRY_FORMAT),
  kind: Schema.Literal("canvas-comment"),
  origin: ReplicaOrigin,
  artifact: ReplicaArtifactOrigin,
  after: Schema.Array(ReplicaSlotRef).pipe(
    Schema.maxItems(64),
    Schema.filter(
      (after) => new Set(after.map((slot) => String(slot.instanceId))).size === after.length,
    ),
  ),
  contentHash: ReplicaContentHash,
  change: ReplicaCommentChange,
}).annotations(strict);
export type ReplicaCommentEntry = typeof ReplicaCommentEntry.Type;

const ChoiceQuestionId = Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(64));

/**
 * One change to a Canvas decision form's saved answers, as it travels between
 * a person's own computers. A `set` carries the saved answer with its question
 * fingerprint, chosen option labels, optional written answer or note, author,
 * and time; a `clear` removes the saved answer for that question.
 */
export const ReplicaChoiceAnswerChange = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("set"),
    answer: CanvasChoiceAnswer,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("clear"),
    blockId: CanvasBlockId,
    questionId: ChoiceQuestionId,
    clearedBy: CanvasActor,
    clearedAt: UtcTimestamp,
  }).annotations(strict),
);
export type ReplicaChoiceAnswerChange = typeof ReplicaChoiceAnswerChange.Type;

/**
 * A change to a Canvas decision form's saved answers, carried in the same log
 * as its versions and comments and under the same rules: write-once, signed by
 * the computer that wrote it, and never overwritten. `after` names, for each
 * other computer, the newest choice-answer entry on this Canvas the writer
 * held when the change was made, so every reader applies a change only after
 * what its writer had already seen; the writer's own earlier entries come
 * first by its sequence. `contentHash` is the SHA-256 of
 * {@link replicaChoiceAnswerContentPreimage}.
 */
export const ReplicaChoiceAnswerEntry = Schema.Struct({
  format: Schema.Literal(REPLICA_ENTRY_FORMAT),
  kind: Schema.Literal("canvas-choice-answer"),
  origin: ReplicaOrigin,
  artifact: ReplicaArtifactOrigin,
  after: Schema.Array(ReplicaSlotRef).pipe(
    Schema.maxItems(64),
    Schema.filter(
      (after) => new Set(after.map((slot) => String(slot.instanceId))).size === after.length,
    ),
  ),
  contentHash: ReplicaContentHash,
  change: ReplicaChoiceAnswerChange,
}).annotations(strict);
export type ReplicaChoiceAnswerEntry = typeof ReplicaChoiceAnswerEntry.Type;

/** An entry about a Canvas: a version, a deletion, a comment change, or a decision-form answer change. */
export type ReplicaCanvasEntry =
  | ReplicaArtifactEntry
  | ReplicaCommentEntry
  | ReplicaChoiceAnswerEntry;

/**
 * Membership lifecycle, carried in the same log so a computer that is not yet
 * a member can be discovered and approved by name instead of being invisible.
 * None of these carries an artifact, a parent chain, or a content hash: the
 * body is the record, and the signature covers it whole.
 *
 * - `replica-founded` is the founder's own record at its sequence 1. It means
 *   something only to a computer that pinned this founder.
 * - `join-request` is a joining computer's sequence 1. It says when it was
 *   written, so an approver can hold it to a freshness window.
 * - `join-approved` names the approved computer and its key; it is valid only
 *   when that id is the key's id.
 * - `join-accepted` is signed by the joiner after the person compared codes.
 *   It names the one approval it accepted, by its writer, sequence, and the
 *   SHA-256 of the approval file's bytes, so each computer has one parent.
 * - `revocation` names a computer and the last of its sequences that still
 *   counts; 0 means none. It also names which of that computer's slots at or
 *   before the cut its writer read, and only those keep counting.
 * - `replica-left` is signed by a member leaving the replica, naming the
 *   founder it pinned. What it signed before it still counts; nothing after.
 */
export const ReplicaMembershipEntryKind = Schema.Literal(
  "replica-founded",
  "join-request",
  "join-approved",
  "join-accepted",
  "revocation",
  "replica-left",
);
export type ReplicaMembershipEntryKind = typeof ReplicaMembershipEntryKind.Type;

const membershipFormat = Schema.Literal(REPLICA_ENTRY_FORMAT);

/** Lowercase hex SHA-256 of the exact bytes of an approval file. */
export const ReplicaRecordHash = Schema.String.pipe(Schema.pattern(/^[a-f0-9]{64}$/));
export type ReplicaRecordHash = typeof ReplicaRecordHash.Type;

export const ReplicaFoundedEntry = Schema.Struct({
  format: membershipFormat,
  kind: Schema.Literal("replica-founded"),
  origin: ReplicaOrigin,
})
  .annotations(strict)
  .pipe(
    Schema.filter((entry) => entry.origin.sequence === 1, {
      message: () => "A founding record is its writer's sequence 1.",
    }),
  );
export type ReplicaFoundedEntry = typeof ReplicaFoundedEntry.Type;

export const ReplicaJoinRequestEntry = Schema.Struct({
  format: membershipFormat,
  kind: Schema.Literal("join-request"),
  origin: ReplicaOrigin,
  /**
   * When the joining computer wrote its request, in epoch milliseconds. The
   * signature covers it, so the approver can hold the request to a freshness
   * window measured against its own clock.
   */
  requestedAt: Schema.Int.pipe(Schema.nonNegative()),
})
  .annotations(strict)
  .pipe(
    Schema.filter((entry) => entry.origin.sequence === 1, {
      message: () => "A join request is its writer's sequence 1.",
    }),
  );
export type ReplicaJoinRequestEntry = typeof ReplicaJoinRequestEntry.Type;

export const ReplicaJoinApprovedEntry = Schema.Struct({
  format: membershipFormat,
  kind: Schema.Literal("join-approved"),
  origin: ReplicaOrigin,
  subject: ReplicaInstanceId,
  /** The approved computer's device key; the record is valid only when `subject` is its id. */
  subjectKey: ReplicaDevicePublicKey,
  subjectName: ReplicaDisplayName,
}).annotations(strict);
export type ReplicaJoinApprovedEntry = typeof ReplicaJoinApprovedEntry.Type;

export const ReplicaJoinAcceptedEntry = Schema.Struct({
  format: membershipFormat,
  kind: Schema.Literal("join-accepted"),
  origin: ReplicaOrigin,
  approver: ReplicaInstanceId,
  approvalSequence: PositiveInt,
  approvalHash: ReplicaRecordHash,
  /** The founder the joiner pinned when it confirmed. */
  founder: ReplicaInstanceId,
})
  .annotations(strict)
  .pipe(
    Schema.filter((entry) => entry.origin.sequence >= 2, {
      message: () => "A join acceptance follows its writer's join request.",
    }),
  );
export type ReplicaJoinAcceptedEntry = typeof ReplicaJoinAcceptedEntry.Type;

/** Consecutive sequences of one instance, both ends included. */
export const ReplicaSequenceRun = Schema.Struct({
  from: PositiveInt,
  to: PositiveInt,
})
  .annotations(strict)
  .pipe(
    Schema.filter((run) => run.from <= run.to, {
      message: () => "A run starts at or before where it ends.",
    }),
  );
export type ReplicaSequenceRun = typeof ReplicaSequenceRun.Type;

/**
 * The most runs one revocation commits to. A revoker whose view of the
 * subject has more gaps than this moves the cut earlier, to the end of the
 * last run that fits, rather than writing a larger record.
 */
export const REPLICA_KEPT_SLOTS_MAX_RUNS = 1_024;

/**
 * The subject's slots at or before a revocation's cut that its writer read as
 * the subject's own valid signed entries, as ascending runs with a gap
 * between each two. Every other slot at or before the cut stops counting, so
 * a file written later into a slot the revoker saw empty, unread, or holding
 * something else - by someone holding the revoked key and write access to
 * the store - counts nowhere. One set has one encoding: runs are sorted,
 * never touch, and never overlap. `version` names this encoding; a reader
 * that does not know a version fails closed on the whole record.
 */
export const ReplicaKeptSlots = Schema.Struct({
  version: Schema.Literal(1),
  runs: Schema.Array(ReplicaSequenceRun).pipe(
    Schema.maxItems(REPLICA_KEPT_SLOTS_MAX_RUNS),
    Schema.filter(
      (runs) =>
        runs.every((run, index) => {
          const previous = runs[index - 1];
          return previous === undefined || previous.to + 1 < run.from;
        }),
      { message: () => "Kept runs are ascending, apart, and do not overlap." },
    ),
  ),
}).annotations(strict);
export type ReplicaKeptSlots = typeof ReplicaKeptSlots.Type;

export const ReplicaRevocationEntry = Schema.Struct({
  format: membershipFormat,
  kind: Schema.Literal("revocation"),
  origin: ReplicaOrigin,
  subject: ReplicaInstanceId,
  /**
   * The last sequence of the revoked instance that still counts; 0 when none
   * does. Every entry it signed after this stops counting on every computer.
   */
  cut: Schema.Int.pipe(Schema.nonNegative()),
  /**
   * Which of the subject's slots at or before the cut still count. A
   * revocation without it, as written before this field existed, keeps every
   * slot at or before the cut.
   */
  kept: Schema.optional(ReplicaKeptSlots),
})
  .annotations(strict)
  .pipe(
    Schema.filter(
      (entry) => entry.kept === undefined || entry.kept.runs.every((run) => run.to <= entry.cut),
      { message: () => "A revocation keeps no slot after its cut." },
    ),
  );
export type ReplicaRevocationEntry = typeof ReplicaRevocationEntry.Type;

/**
 * A member leaving its replica, signed by the key it is leaving with. It names
 * the founder that member pinned, so a copy of it means nothing in another
 * replica. Readers take it as the writer's own cut just before this slot,
 * which other computers show as left rather than revoked. A computer's first
 * record is its founding record or its join request, so leaving is a later one.
 */
export const ReplicaLeftEntry = Schema.Struct({
  format: membershipFormat,
  kind: Schema.Literal("replica-left"),
  origin: ReplicaOrigin,
  founder: ReplicaInstanceId,
})
  .annotations(strict)
  .pipe(
    Schema.filter((entry) => entry.origin.sequence >= 2, {
      message: () => "Leaving follows the writer's first record.",
    }),
  );
export type ReplicaLeftEntry = typeof ReplicaLeftEntry.Type;

export const ReplicaMembershipEntry = Schema.Union(
  ReplicaFoundedEntry,
  ReplicaJoinRequestEntry,
  ReplicaJoinApprovedEntry,
  ReplicaJoinAcceptedEntry,
  ReplicaRevocationEntry,
  ReplicaLeftEntry,
);
export type ReplicaMembershipEntry = typeof ReplicaMembershipEntry.Type;

export const ReplicaEntry = Schema.Union(
  ReplicaArtifactEntry,
  ReplicaCommentEntry,
  ReplicaChoiceAnswerEntry,
  ReplicaMembershipEntry,
);
export type ReplicaEntry = typeof ReplicaEntry.Type;

/** Whether an entry is a membership record rather than an entry about a Canvas. */
export function isReplicaMembershipEntry(entry: ReplicaEntry): entry is ReplicaMembershipEntry {
  return (
    entry.kind !== "artifact-version" &&
    entry.kind !== "artifact-tombstone" &&
    entry.kind !== "canvas-comment" &&
    entry.kind !== "canvas-choice-answer"
  );
}

export const decodeReplicaEntry = Schema.decodeUnknownSync(ReplicaEntry);
export const decodeReplicaArtifactEntry = Schema.decodeUnknownSync(ReplicaArtifactEntry);
export const decodeReplicaCommentEntry = Schema.decodeUnknownSync(ReplicaCommentEntry);
export const decodeReplicaCommentChange = Schema.decodeUnknownSync(ReplicaCommentChange);
export const decodeReplicaChoiceAnswerEntry = Schema.decodeUnknownSync(ReplicaChoiceAnswerEntry);
export const decodeReplicaChoiceAnswerChange = Schema.decodeUnknownSync(ReplicaChoiceAnswerChange);
export const decodeReplicaMembershipEntry = Schema.decodeUnknownSync(ReplicaMembershipEntry);
export const decodeReplicaSignatureVerdict = Schema.decodeUnknownSync(ReplicaSignatureVerdict);

/**
 * Read one entry from the JSON text a store would hold.
 *
 * Invalid JSON, an unknown format, and a field this format does not define
 * all fail closed. There is no fallback document.
 */
export function decodeReplicaEntryText(text: string): ReplicaEntry {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Replica entry is not readable JSON.");
  }
  return decodeReplicaEntry(parsed);
}

/**
 * The bytes a content hash covers: the canonical artifact bundle, including
 * its trailing newline, in the same shape the mirror writes.
 */
export function replicaEntryContentPreimage(entry: ReplicaArtifactEntry): string {
  return encodeArtifactBundle(entry.bundle);
}

/**
 * The bytes a comment entry's content hash covers: the change alone, in its
 * canonical key order, with a trailing newline.
 */
export function replicaCommentContentPreimage(change: ReplicaCommentChange): string {
  return `${JSON.stringify(canonicalCommentChange(change), null, 2)}\n`;
}

function canonicalCommentChange(change: ReplicaCommentChange): ReplicaCommentChange {
  // Decoding puts the keys in schema order, so every writer and reader
  // encodes one change as one byte string.
  return decodeReplicaCommentChange(JSON.parse(JSON.stringify(change)));
}

/**
 * The bytes a choice-answer entry's content hash covers: the change alone, in
 * its canonical key order, with a trailing newline.
 */
export function replicaChoiceAnswerContentPreimage(change: ReplicaChoiceAnswerChange): string {
  return `${JSON.stringify(canonicalChoiceAnswerChange(change), null, 2)}\n`;
}

function canonicalChoiceAnswerChange(change: ReplicaChoiceAnswerChange): ReplicaChoiceAnswerChange {
  return decodeReplicaChoiceAnswerChange(JSON.parse(JSON.stringify(change)));
}

/**
 * Whether the bundle names the artifact the entry claims.
 *
 * A bundle that names another artifact is not this entry's payload, however
 * it got there. Applying it would graft one document onto another's history.
 */
export function replicaEntryBundleAgrees(entry: ReplicaArtifactEntry): boolean {
  return (
    String(entry.bundle.octant.canvasId) === String(entry.artifact.canvasId) &&
    String(entry.bundle.octant.hostId) === String(entry.artifact.hostId)
  );
}

/**
 * Relative paths under the store root.
 *
 * `<instanceId>/<sequence>.json` beside `<instanceId>/<sequence>.sig`. Both
 * are write-once. This names them; it does not create them.
 */
export function replicaEntryRelativePaths(
  instanceId: ReplicaInstanceId,
  sequence: number,
): { readonly entry: string; readonly signature: string } {
  const id = String(instanceId);
  if (
    !Number.isInteger(sequence) ||
    sequence < 1 ||
    id.length === 0 ||
    /[\\/]/.test(id) ||
    id.includes("..")
  ) {
    throw new Error("Replica entry path is not a write-once instance sequence.");
  }
  return {
    entry: `${id}/${String(sequence)}.json`,
    signature: `${id}/${String(sequence)}.sig`,
  };
}

/**
 * Plain readable JSON. Keys go out in a fixed order, indentation is two
 * spaces, and the text ends with a newline, so a revision that changed one
 * sentence shows one changed line.
 */
export function encodeReplicaEntry(entry: ReplicaEntry): string {
  const origin = {
    instanceId: entry.origin.instanceId,
    displayName: entry.origin.displayName,
    sequence: entry.origin.sequence,
    publicKey: entry.origin.publicKey,
  };
  const head = { format: entry.format, kind: entry.kind, origin };
  let body: object;
  switch (entry.kind) {
    case "replica-founded":
      body = head;
      break;
    case "join-request":
      body = { ...head, requestedAt: entry.requestedAt };
      break;
    case "join-approved":
      body = {
        ...head,
        subject: entry.subject,
        subjectKey: entry.subjectKey,
        subjectName: entry.subjectName,
      };
      break;
    case "join-accepted":
      body = {
        ...head,
        approver: entry.approver,
        approvalSequence: entry.approvalSequence,
        approvalHash: entry.approvalHash,
        founder: entry.founder,
      };
      break;
    case "revocation":
      body = {
        ...head,
        subject: entry.subject,
        cut: entry.cut,
        ...(entry.kept === undefined
          ? {}
          : {
              kept: {
                version: entry.kept.version,
                runs: entry.kept.runs.map((run) => ({ from: run.from, to: run.to })),
              },
            }),
      };
      break;
    case "replica-left":
      body = { ...head, founder: entry.founder };
      break;
    case "artifact-version":
    case "artifact-tombstone":
      body = {
        ...head,
        artifact: {
          canvasId: entry.artifact.canvasId,
          hostId: entry.artifact.hostId,
          projectName: entry.artifact.projectName,
        },
        parents: entry.parents.map((parent) => ({ versionId: parent.versionId })),
        contentHash: entry.contentHash,
        bundle: decodeArtifactBundle(JSON.parse(encodeArtifactBundle(entry.bundle))),
      };
      break;
    case "canvas-comment":
      body = {
        ...head,
        artifact: {
          canvasId: entry.artifact.canvasId,
          hostId: entry.artifact.hostId,
          projectName: entry.artifact.projectName,
        },
        after: entry.after.map((slot) => ({
          instanceId: slot.instanceId,
          sequence: slot.sequence,
        })),
        contentHash: entry.contentHash,
        change: canonicalCommentChange(entry.change),
      };
      break;
    case "canvas-choice-answer":
      body = {
        ...head,
        artifact: {
          canvasId: entry.artifact.canvasId,
          hostId: entry.artifact.hostId,
          projectName: entry.artifact.projectName,
        },
        after: entry.after.map((slot) => ({
          instanceId: slot.instanceId,
          sequence: slot.sequence,
        })),
        contentHash: entry.contentHash,
        change: canonicalChoiceAnswerChange(entry.change),
      };
      break;
  }
  return `${JSON.stringify(body, null, 2)}\n`;
}

/**
 * Host commands for managing who may write to a replica store. These travel
 * only over the loopback host route; a paired phone is refused there.
 */
export const ReplicaMembershipCommand = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("create-replica"),
    displayName: ReplicaDisplayName,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("write-join-request"),
    displayName: ReplicaDisplayName,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("approve-join"),
    joinRequest: ReplicaJoinRequestEntry,
    confirmationCode: Schema.String.pipe(Schema.pattern(/^\d{6}$/)),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("confirm-join"),
    /** The member whose approval of this computer's request the person confirmed. */
    approver: ReplicaInstanceId,
    confirmationCode: Schema.String.pipe(Schema.pattern(/^\d{6}$/)),
  }).annotations(strict),
  /**
   * What revoking a computer would keep: the cut the host would take after
   * reading the store, and the computers the revoked one brought in, so the
   * person can revoke them in the same step or move the cut earlier.
   */
  Schema.Struct({
    kind: Schema.Literal("revoke-preview"),
    subject: ReplicaInstanceId,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("revoke"),
    subject: ReplicaInstanceId,
    /**
     * The last of the subject's sequences that still counts. Without it the
     * host cuts at the highest sequence of the subject it holds after reading
     * the store; a value may only move the cut earlier than that.
     */
    cut: Schema.optional(Schema.Int.pipe(Schema.nonNegative())),
    /** Computers the subject brought in, revoked in the same step. */
    alsoRevoke: Schema.optional(Schema.Array(ReplicaInstanceId).pipe(Schema.maxItems(64))),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("pull"),
  }).annotations(strict),
  /**
   * Leave the replica: a member in good standing first publishes a signed
   * `replica-left` record, then this computer forgets its identity, removes
   * its device key, and turns sync off. `withoutStore` leaves without that
   * record, for a store that cannot be reached any more; the other computers
   * then keep listing this one until someone revokes it.
   */
  Schema.Struct({
    kind: Schema.Literal("leave"),
    withoutStore: Schema.optional(Schema.Literal(true)),
  }).annotations(strict),
);
export type ReplicaMembershipCommand = typeof ReplicaMembershipCommand.Type;

/**
 * Why an entry read from the store does not count. `bad-signature`,
 * `path-mismatch`, and `unreadable` describe the file alone: a signature that
 * does not verify under the key the entry names, an id that is not that key's
 * id, a body whose origin is not the instance and sequence its path names, or
 * a file that does not decode as an entry this format defines.
 * `unsafe-content` is an artifact whose text the share filter would not let
 * leave a host - a credential, a secret-shaped value, or an absolute path. The
 * rest are the artifact reconcile policy's reasons.
 */
export const ReplicaReadRefusalReason = Schema.Literal(
  "unknown-instance",
  "revoked-instance",
  "sequence-gap",
  "names-local-artifact-as-foreign",
  "hash-mismatch",
  "bad-signature",
  "path-mismatch",
  "unreadable",
  "unsafe-content",
);
export type ReplicaReadRefusalReason = typeof ReplicaReadRefusalReason.Type;

export const ReplicaReadRefusal = Schema.Struct({
  instanceId: ReplicaInstanceId,
  sequence: PositiveInt,
  reason: ReplicaReadRefusalReason,
}).annotations(strict);
export type ReplicaReadRefusal = typeof ReplicaReadRefusal.Type;

/**
 * What one artifact entry did on this computer: a new version, a version it
 * already had, a second head beside one from the same parent, or a tombstone.
 */
export const ReplicaArtifactKeptOutcome = Schema.Literal(
  "imported",
  "already-present",
  "concurrent-head",
  "tombstone",
);
export type ReplicaArtifactKeptOutcome = typeof ReplicaArtifactKeptOutcome.Type;

export const ReplicaArtifactReconciled = Schema.Struct({
  instanceId: ReplicaInstanceId,
  sequence: PositiveInt,
  outcome: ReplicaArtifactKeptOutcome,
}).annotations(strict);
export type ReplicaArtifactReconciled = typeof ReplicaArtifactReconciled.Type;

/** A computer the revoked one brought in, directly or through others. */
export const ReplicaBroughtIn = Schema.Struct({
  instanceId: ReplicaInstanceId,
  displayName: ReplicaDisplayName,
  /** The computer that approved it. */
  parent: ReplicaInstanceId,
  /** The parent's sequence that approval sits at: a cut below it removes this computer. */
  approvalSequence: PositiveInt,
}).annotations(strict);
export type ReplicaBroughtIn = typeof ReplicaBroughtIn.Type;

/** A revocation the subject of a revoke preview wrote, at its own sequence. */
export const ReplicaSubjectRevocation = Schema.Struct({
  sequence: PositiveInt,
  subject: ReplicaInstanceId,
  cut: Schema.Int.pipe(Schema.nonNegative()),
}).annotations(strict);
export type ReplicaSubjectRevocation = typeof ReplicaSubjectRevocation.Type;

export const ReplicaMembershipResult = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("replica-created"),
    instanceId: ReplicaInstanceId,
    entry: ReplicaFoundedEntry,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("join-requested"),
    instanceId: ReplicaInstanceId,
    entry: ReplicaJoinRequestEntry,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("join-approved"),
    subject: ReplicaInstanceId,
    entry: ReplicaJoinApprovedEntry,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("revoke-preview"),
    subject: ReplicaInstanceId,
    /**
     * The cut a revoke without one would take now: the highest sequence of
     * the subject's valid signed entries this host read, artifact entries
     * included.
     */
    cut: Schema.Int.pipe(Schema.nonNegative()),
    broughtIn: Schema.Array(ReplicaBroughtIn),
    /**
     * Revocations the subject itself already wrote, each at its sequence, so
     * the person can move the cut before one of them.
     */
    subjectRevocations: Schema.Array(ReplicaSubjectRevocation),
    /** False when the store could not be read first, so the cut is what this computer already holds. */
    readStore: Schema.Boolean,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("revoked"),
    subject: ReplicaInstanceId,
    entry: ReplicaRevocationEntry,
    alsoRevoked: Schema.Array(ReplicaRevocationEntry),
    /** False when the store could not be read first, so the cut is what this computer already holds. */
    readStore: Schema.Boolean,
  }).annotations(strict),
  /**
   * The subject's revocation was published but a later one in the same step
   * stopped: `alsoRevoked` landed, `notRevoked` did not and needs another
   * revoke.
   */
  Schema.Struct({
    kind: Schema.Literal("revoked-in-part"),
    subject: ReplicaInstanceId,
    entry: ReplicaRevocationEntry,
    alsoRevoked: Schema.Array(ReplicaRevocationEntry),
    notRevoked: Schema.Array(ReplicaInstanceId).pipe(Schema.minItems(1)),
    /** Why the publish stopped. */
    message: Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(512)),
    readStore: Schema.Boolean,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("join-confirmed"),
    approver: ReplicaInstanceId,
    founder: ReplicaInstanceId,
  }).annotations(strict),
  /**
   * This computer left its replica. `toldStore` says whether a signed
   * `replica-left` record is in the store; `keyRemoved` whether the device key
   * is gone from the credential store.
   */
  Schema.Struct({
    kind: Schema.Literal("left"),
    instanceId: ReplicaInstanceId,
    toldStore: Schema.Boolean,
    keyRemoved: Schema.Boolean,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("pulled"),
    /** Membership records this pull read and now holds. */
    applied: Schema.Int.pipe(Schema.nonNegative()),
    /** Files this pull read that are not valid records, and artifact entries it did not import. */
    refused: Schema.Array(ReplicaReadRefusal),
    /** Artifact entries this pull reconciled into the library, with what each one did. */
    artifacts: Schema.Array(ReplicaArtifactReconciled),
    /** Fresh join requests from computers that are not members yet. */
    joinRequests: Schema.Array(ReplicaJoinRequestEntry),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    reason: Schema.Literal(
      "not-configured",
      "already-member",
      "revoked-instance",
      "code-mismatch",
      "expired-join-request",
      "unknown-instance",
      "not-a-member",
      "not-a-descendant",
      "invalid-cut",
      "store-unavailable",
      "key-unavailable",
      /** This computer's restore is stopped, and nothing reads the store until it resumes. */
      "restore-stopped",
      /** The person stopped the read a join confirmation makes; confirming again carries on. */
      "join-stopped",
    ),
    message: Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(512)),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("store-failed"),
    message: Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(512)),
  }).annotations(strict),
);
export type ReplicaMembershipResult = typeof ReplicaMembershipResult.Type;

export const decodeReplicaMembershipCommand = Schema.decodeUnknownSync(ReplicaMembershipCommand);
export const decodeReplicaMembershipResult = Schema.decodeUnknownSync(ReplicaMembershipResult);

/**
 * A computer that counts in this host's replica, as Settings › Sync lists it.
 * A revoked computer, and one that left, stays listed: what it signed up to
 * its cut still counts. `left` and `revoked` never both hold.
 */
export const ReplicaMemberView = Schema.Struct({
  instanceId: ReplicaInstanceId,
  displayName: ReplicaDisplayName,
  role: Schema.Union(
    Schema.Struct({ kind: Schema.Literal("founder") }).annotations(strict),
    Schema.Struct({
      kind: Schema.Literal("approved"),
      approver: ReplicaInstanceId,
      approverName: ReplicaDisplayName,
    }).annotations(strict),
  ),
  revoked: Schema.Boolean,
  /** It signed a `replica-left` record while it was a member. */
  left: Schema.Boolean,
  thisComputer: Schema.Boolean,
  /**
   * Whether this computer may revoke it: this one is in good standing and
   * brought it in, directly or through others. Always false off the host.
   */
  revocable: Schema.Boolean,
}).annotations(strict);
export type ReplicaMemberView = typeof ReplicaMemberView.Type;

/**
 * A member a joining computer can ask to approve it, with the code that
 * member's screen will show for this computer's request. The code depends on
 * the approver's key and the founder it reaches, so each approver has its own.
 */
export const ReplicaApproverView = Schema.Struct({
  instanceId: ReplicaInstanceId,
  displayName: ReplicaDisplayName,
  matchingCode: Schema.String.pipe(Schema.pattern(/^\d{6}$/)),
  /** That member's approval of this computer is in what this computer read. */
  approvedThisComputer: Schema.Boolean,
}).annotations(strict);
export type ReplicaApproverView = typeof ReplicaApproverView.Type;

/** A fresh join request a member in good standing can approve, with its code. */
export const ReplicaJoinRequestView = Schema.Struct({
  request: ReplicaJoinRequestEntry,
  matchingCode: Schema.String.pipe(Schema.pattern(/^\d{6}$/)),
  /**
   * This computer already approved it; the request stays listed until the
   * joining computer confirms, and approving again would only add a record.
   */
  approvedByThisComputer: Schema.Boolean,
}).annotations({ ...strict, ...personDecides });
export type ReplicaJoinRequestView = typeof ReplicaJoinRequestView.Type;

/**
 * Where this computer stands. `left` is an identity that was revoked or cut
 * out above it: it asks to join again as a new computer. A computer that
 * left its replica on its own has no identity, so it is `none`.
 */
export const ReplicaThisComputer = Schema.Union(
  Schema.Struct({ kind: Schema.Literal("none") }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("founder", "member", "left"),
    instanceId: ReplicaInstanceId,
    displayName: ReplicaDisplayName,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("joining"),
    instanceId: ReplicaInstanceId,
    displayName: ReplicaDisplayName,
    /** False once the request is older than a member will approve. */
    fresh: Schema.Boolean,
    approvers: Schema.Array(ReplicaApproverView),
  }).annotations(strict),
);
export type ReplicaThisComputer = typeof ReplicaThisComputer.Type;

/**
 * A status line the host cannot fill yet. Publishing and pulling artifact
 * versions are not built, so their times and queue are not available rather
 * than shown as zero.
 */
const ReplicaStatusNotAvailable = Schema.Struct({
  kind: Schema.Literal("not-available"),
}).annotations(strict);

/**
 * Bringing a replica's whole library onto this computer: the first read of a
 * new identity in a replica. `done` counts the store slots this restore has
 * read out of `total`; `total` grows when the store lists more while it runs.
 * A stopped restore stays stopped across a restart until the person resumes
 * it, and while it is stopped this computer reads nothing from the store.
 */
export const ReplicaRestoreProgress = Schema.Struct({
  state: Schema.Literal("running", "stopped", "finished"),
  done: Schema.Int.pipe(Schema.nonNegative()),
  total: Schema.Int.pipe(Schema.nonNegative()),
})
  .annotations(strict)
  .pipe(
    Schema.filter((progress) => progress.done <= progress.total, {
      message: () => "A restore cannot have read more slots than it counted.",
    }),
  );
export type ReplicaRestoreProgress = typeof ReplicaRestoreProgress.Type;

/** Host commands for a restore. They travel only over the loopback host route. */
export const ReplicaRestoreCommand = Schema.Union(
  Schema.Struct({ kind: Schema.Literal("stop-restore") }).annotations(strict),
  Schema.Struct({ kind: Schema.Literal("resume-restore") }).annotations(strict),
);
export type ReplicaRestoreCommand = typeof ReplicaRestoreCommand.Type;

export const ReplicaRestoreResult = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("restore"),
    restore: ReplicaRestoreProgress,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    /** No restore to stop or resume, or sync is off so none can run. */
    reason: Schema.Literal("no-restore", "not-configured", "finished"),
    message: Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(512)),
  }).annotations(strict),
);
export type ReplicaRestoreResult = typeof ReplicaRestoreResult.Type;

export const decodeReplicaRestoreCommand = Schema.decodeUnknownSync(ReplicaRestoreCommand);
export const decodeReplicaRestoreResult = Schema.decodeUnknownSync(ReplicaRestoreResult);

/**
 * Stop the read a join confirmation makes before it publishes the accept. It
 * travels only over the loopback host route; confirming again resumes it.
 */
export const ReplicaJoinReadCommand = Schema.Struct({
  kind: Schema.Literal("stop-join-read"),
}).annotations(strict);
export type ReplicaJoinReadCommand = typeof ReplicaJoinReadCommand.Type;

export const ReplicaJoinReadResult = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("join-read"),
    joinRead: ReplicaRestoreProgress,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    /** No join confirmation is reading, or the last one already read everything. */
    reason: Schema.Literal("no-join-read"),
    message: Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(512)),
  }).annotations(strict),
);
export type ReplicaJoinReadResult = typeof ReplicaJoinReadResult.Type;

export const decodeReplicaJoinReadCommand = Schema.decodeUnknownSync(ReplicaJoinReadCommand);
export const decodeReplicaJoinReadResult = Schema.decodeUnknownSync(ReplicaJoinReadResult);

export const ReplicaSyncStatus = Schema.Struct({
  lastPublish: ReplicaStatusNotAvailable,
  lastPull: ReplicaStatusNotAvailable,
  queued: ReplicaStatusNotAvailable,
  /** The restore of this computer's current identity, once one has started. */
  restore: Schema.optional(ReplicaRestoreProgress),
  /**
   * The read a join confirmation makes before this computer publishes its
   * accept, with the same progress as a restore. A read a restart cut off
   * shows as stopped; confirming again carries on where it stopped.
   */
  joinRead: Schema.optional(ReplicaRestoreProgress),
  /** The last time the store refused, could not be reached, or held a file in this computer's place. */
  lastError: Schema.optional(
    Schema.Struct({
      at: UtcTimestamp,
      phase: Schema.Literal("entry", "signature", "read", "list"),
      reason: Schema.Literal("not-connected", "refused", "slot-occupied", "truncated"),
    }).annotations(strict),
  ),
}).annotations(strict);
export type ReplicaSyncStatus = typeof ReplicaSyncStatus.Type;

/** Settings › Sync on the host: membership, what a person can do next, and status. */
export const ReplicaMembershipView = Schema.Struct({
  kind: Schema.Literal("replica-membership-view"),
  /** The name this computer suggests for itself when it creates or joins a replica. */
  computerName: ReplicaDisplayName,
  thisComputer: ReplicaThisComputer,
  members: Schema.Array(ReplicaMemberView),
  joinRequests: Schema.Array(ReplicaJoinRequestView),
  status: ReplicaSyncStatus,
}).annotations(strict);
export type ReplicaMembershipView = typeof ReplicaMembershipView.Type;

/**
 * What a paired phone or a remote window may read: where this computer
 * stands, who is in the replica, and status. No matching codes, join
 * requests, or keys, and nothing it could act on.
 */
export const ReplicaSyncStatusView = Schema.Struct({
  kind: Schema.Literal("replica-sync-status"),
  thisComputer: Schema.Literal("none", "founder", "member", "joining", "left"),
  members: Schema.Array(
    Schema.Struct({
      displayName: ReplicaDisplayName,
      role: Schema.Union(
        Schema.Struct({ kind: Schema.Literal("founder") }).annotations(strict),
        Schema.Struct({
          kind: Schema.Literal("approved"),
          approverName: ReplicaDisplayName,
        }).annotations(strict),
      ),
      revoked: Schema.Boolean,
      left: Schema.Boolean,
      thisComputer: Schema.Boolean,
    }).annotations(strict),
  ),
  status: ReplicaSyncStatus,
}).annotations(strict);
export type ReplicaSyncStatusView = typeof ReplicaSyncStatusView.Type;

export const decodeReplicaMembershipView = Schema.decodeUnknownSync(ReplicaMembershipView);
export const decodeReplicaSyncStatusView = Schema.decodeUnknownSync(ReplicaSyncStatusView);
