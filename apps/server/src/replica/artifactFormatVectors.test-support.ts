/**
 * The conformance vectors of the artifact format reference
 * (`docs/design/artifact-format.md`).
 *
 * One small replica store, written with the contract functions the host
 * publishes with and signed with the public Ed25519 test keys of RFC 8032,
 * sections 7.1 and 7.2. Nothing here is random and nothing reads a clock:
 * Ed25519 signatures are deterministic, so every run writes the same bytes.
 *
 * The checked-in copy is `docs/design/fixtures/artifact-format/vectors.json`.
 * `artifactFormatVectors.test.ts` holds that file to the contracts and to the
 * host's own reader: every file goes through both. A change to these bytes is
 * a change to what every reader of a store accepts, so each document stays at
 * the Canvas schema version it was written at: an entry a store already holds
 * has to keep decoding, and keep encoding to the same bytes, in every later
 * build.
 *
 * The sample uses a handful of block kinds. The member listing beside it,
 * `artifactFormatMembers.test-support.ts`, states every kind.
 */

import { createHash, createPrivateKey, createPublicKey, sign, type KeyObject } from "node:crypto";
import {
  ARTIFACT_BUNDLE_FORMAT,
  decodeArtifactBundle,
  encodeArtifactBundle,
  type ArtifactBundle,
} from "@octant/contracts/artifact-bundle";
import { decodeCanvasBlock, decodeCanvasVersion } from "@octant/contracts/canvas";
import {
  EXPORT_FILE_PATH_PATTERN,
  EXPORT_SECRET_VALUE_PATTERN,
  EXPORT_SENSITIVE_QUERY_KEYS,
  isCanvasShareSafeText,
} from "@octant/contracts/canvas-share";
import {
  REPLICA_ENTRY_FORMAT,
  decodeReplicaChoiceAnswerChange,
  decodeReplicaCommentChange,
  decodeReplicaEntry,
  encodeReplicaEntry,
  isReplicaMembershipEntry,
  replicaChoiceAnswerContentPreimage,
  replicaCommentContentPreimage,
  replicaEntryRelativePaths,
  type ReplicaChoiceAnswerChange,
  type ReplicaCommentChange,
  type ReplicaEntry,
  type ReplicaInstanceId,
} from "@octant/contracts/replica-entry";
import {
  artifactBundlePaths,
  artifactKindForBlocks,
  canvasChoiceQuestionFingerprint,
} from "@octant/domain";
import {
  replicaArtifactHeads,
  replicaArtifactStanding,
  resolveReplicaChoiceAnswer,
  type ReplicaChoiceAnswerRecord,
  type ReplicaKnownTombstone,
  type ReplicaKnownVersion,
} from "@octant/domain/replica-entry-policy";
import {
  buildReplicaJoinMatchingPreimage,
  deriveReplicaMembership,
  replicaRunsInclude,
  type ReplicaHeldRecord,
  type ReplicaMembershipNode,
} from "@octant/domain/replica-membership-policy";
import { buildArtifactBundle } from "../canvas/artifactBundle";
import {
  ED25519_BASE,
  ED25519_GROUP_ORDER,
  ed25519Add,
  ed25519Bytes,
  ed25519Challenge,
  ed25519DecodeLeniently,
  ed25519Encode,
  ed25519EquationHolds,
  ed25519Negate,
  ed25519Nonce,
  ed25519Number,
  ed25519Scalar,
  ed25519Secret,
  ed25519Times,
} from "./artifactFormatEd25519.test-support";
import { replicaInstanceIdOf } from "./replicaDeviceKeyService";
import { deriveReplicaJoinMatchingCode } from "./replicaMembershipService";

/** The layout of the vectors file. It changes only when a field of the file itself does. */
export const ARTIFACT_FORMAT_VECTORS_KIT = 1;

/**
 * The Canvas schema version most sample documents declare, and the latest any
 * of them does. It is a literal on purpose: see the note at the top of this
 * file. Two documents declare earlier versions, which every later build has
 * to go on reading as they are.
 */
const SAMPLE_CANVAS_SCHEMA_VERSION = 58;
const EARLIER_CANVAS_SCHEMA_VERSION = 12;
const FIRST_CANVAS_SCHEMA_VERSION = 1;
/** A version no reader knows. A document that declares it is from a later build, not damaged. */
const UNKNOWN_CANVAS_SCHEMA_VERSION = 9999;
/** A sequence of North that the story never writes at, for an entry to wait on. */
const UNWRITTEN_SEQUENCE = 99;

/** The first bytes of every Ed25519 SubjectPublicKeyInfo (RFC 8410); the 32 key bytes follow. */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
/** The same bytes with the last one saying that one bit of the key is unused. */
const ED25519_SPKI_PREFIX_WITH_A_SPARE_BIT = Buffer.from("302a300506032b6570032101", "hex");
/** The neutral point of the curve: adding it changes nothing, so it has no secret as a key. */
const ED25519_NEUTRAL_POINT = Buffer.from(`01${"00".repeat(31)}`, "hex");
/**
 * The 32 bytes a reader refuses as a key and as the first half of a
 * signature, whatever their top bit: the y of each point of small order,
 * with what the bytes name. Two of them have an x of zero, so the same bytes
 * with the top bit set are a second text of the same point, which RFC 8032
 * does not read. For the others the top bit names the point with the other
 * x.
 */
const ED25519_SMALL_ORDER_KEYS = [
  {
    name: "key-of-order-one",
    hex: `01${"00".repeat(31)}`,
    what: "the curve's neutral point",
  },
  {
    name: "key-of-order-one-in-a-second-text",
    hex: `01${"00".repeat(30)}80`,
    what: "the neutral point written with its top bit set, a text RFC 8032 does not read and some libraries do",
  },
  {
    name: "key-of-order-two",
    hex: `ec${"ff".repeat(30)}7f`,
    what: "the point of order two",
  },
  {
    name: "key-of-order-two-in-a-second-text",
    hex: `ec${"ff".repeat(31)}`,
    what: "the point of order two written with its top bit set, a text RFC 8032 does not read and some libraries do",
  },
  {
    name: "key-of-order-four",
    hex: "00".repeat(32),
    what: "a point of order four",
  },
  {
    name: "other-key-of-order-four",
    hex: `${"00".repeat(31)}80`,
    what: "the other point of order four",
  },
  {
    name: "key-of-order-eight",
    hex: "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
    what: "a point of order eight",
  },
  {
    name: "second-key-of-order-eight",
    hex: "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85",
    what: "a second point of order eight",
  },
  {
    name: "third-key-of-order-eight",
    hex: "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
    what: "a third point of order eight",
  },
  {
    name: "fourth-key-of-order-eight",
    hex: "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa",
    what: "the fourth point of order eight",
  },
] as const;
/** The field prime plus one, as 32 bytes: a library that reduces it reads y = 1, the neutral point. */
const ED25519_FIELD_PRIME_PLUS_ONE = Buffer.from(`ee${"ff".repeat(30)}7f`, "hex");

const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

/**
 * RFC 8032, sections 7.1 and 7.2. These secret keys are published test
 * values. They guard nothing, and no store outside a test may trust what
 * they sign.
 */
const TEST_KEYS = [
  {
    name: "North",
    source: "RFC 8032 section 7.1, TEST 1",
    seed: "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
  },
  {
    name: "South",
    source: "RFC 8032 section 7.1, TEST 2",
    seed: "4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb",
  },
  {
    name: "West",
    source: "RFC 8032 section 7.1, TEST 3",
    seed: "c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7",
  },
  {
    name: "East",
    source: "RFC 8032 section 7.1, TEST SHA(abc)",
    seed: "833fe62409237b9d62ec77587520911e9a759cec1d19755b7da901b96dca3d42",
  },
  {
    name: "Stray",
    source: "RFC 8032 section 7.1, TEST 1024",
    seed: "f5e5767cf153319517630f226876b86c8160cc583bc013744c6bf255f5cc0ee5",
  },
  {
    name: "Guest",
    source:
      "RFC 8032 section 7.2, the key of the tests foo, bar, and foo2, used here for plain Ed25519",
    seed: "0305334e381af78f141cb666f6199f57bc3495335a256a95bd2a55bf546663f6",
  },
] as const;

type CommentAnchor = Extract<ReplicaCommentChange, { readonly kind: "comment" }>["anchor"];
type SavedAnswer = Extract<ReplicaChoiceAnswerChange, { readonly kind: "set" }>["answer"];

export interface ArtifactFormatVectorKey {
  readonly name: string;
  readonly source: string;
  /** The 32-byte Ed25519 seed, lowercase hex. A published test value. */
  readonly seed: string;
  /** Base64 of the 44-byte SubjectPublicKeyInfo, as an entry's origin carries it. */
  readonly publicKey: string;
  /** Lowercase hex SHA-256 of those 44 bytes. */
  readonly fingerprint: string;
  /** The instance id derived from the key. */
  readonly instanceId: string;
}

export interface ArtifactFormatVectorFile {
  /** The store key, relative to the store root. */
  readonly key: string;
  /** The file's bytes are this text in UTF-8, with nothing before or after it. */
  readonly text: string;
}

export interface ArtifactFormatVectorEntry {
  /** The store key of the entry file; its signature sits at the same key ending `.sig`. */
  readonly key: string;
  readonly writer: string;
  readonly sequence: number;
  readonly kind: ReplicaEntry["kind"];
  readonly about: string;
  /** Lowercase hex SHA-256 of the entry file's bytes. */
  readonly sha256: string;
  /** The text of the signature file. */
  readonly signature: string;
  /**
   * For an entry about a Canvas: the text a reader takes the SHA-256 of and
   * holds against the entry's `contentHash`. The two are equal in every row
   * but those refused as `hash-mismatch`.
   */
  readonly contentHashPreimage?: string;
  /**
   * For an entry about a Canvas: how a reader that pinned North and holds
   * every file here weighs its writer at this slot. Only a `member` entry
   * can apply. An entry of another standing is refused as `revoked-instance`
   * or `unknown-instance`, unless `refusal` names a check that comes first.
   */
  readonly standing?: "member" | "revoked" | "unknown";
  /**
   * For an entry a reader does not apply for another reason than its
   * writer's standing: the first check it fails, which is its refusal.
   * `hash-mismatch`, `unsafe-content`, and `names-local-artifact-as-foreign`
   * are final and settle the slot. `sequence-gap` is a wait for a slot that
   * is not settled: one nobody wrote, one whose entry no reader ever settles,
   * or an earlier entry of the same writer that still waits. In this store
   * none of those waits ends.
   */
  readonly refusal?: ArtifactFormatVectorApplyRefusal;
}

export type ArtifactFormatVectorApplyRefusal =
  | "hash-mismatch"
  | "names-local-artifact-as-foreign"
  | "sequence-gap"
  | "unsafe-content";

export interface ArtifactFormatVectorJoin {
  readonly joiner: string;
  readonly approver: string;
  readonly founder: string;
  /** The text the code is derived from, in UTF-8. */
  readonly preimage: string;
  readonly code: string;
}

export interface ArtifactFormatVectorComputer {
  readonly name: string;
  readonly instanceId: string;
  /** The computer whose approval it accepted; the founder has none. */
  readonly parent: string | null;
  readonly admitted: boolean;
  /** The last of its sequences that counts, or null when every one does. */
  readonly cut: number | null;
  /** The slots at or before the cut that count, or null when every one does. */
  readonly kept: ReadonlyArray<{ readonly from: number; readonly to: number }> | null;
  readonly left: boolean;
}

/**
 * The bytes of one file: `text` when they are that text in UTF-8 with nothing
 * before or after it, or `base64` of the bytes themselves when no text says
 * them exactly, as with a byte-order mark or bytes that are not UTF-8.
 */
export type ArtifactFormatVectorBytes = { readonly text: string } | { readonly base64: string };

export interface ArtifactFormatVectorRefusal {
  readonly name: string;
  readonly about: string;
  readonly key: string;
  readonly file: ArtifactFormatVectorBytes;
  /** The signature file beside it, or null when there is none. */
  readonly signature: ArtifactFormatVectorBytes | null;
  /**
   * Why the file is not a record. The verdict is decided from the file, the
   * key it sits at, and its signature file alone: `unreadable` first, then
   * `path-mismatch`, then `bad-signature`, and the first that applies stands.
   */
  readonly verdict: "bad-signature" | "path-mismatch" | "unreadable";
  /** Whether the sample store holds this file. */
  readonly inStore: boolean;
}

export interface ArtifactFormatVectorArtifact {
  readonly canvasId: string;
  /** The title of the version a library shows. */
  readonly title: string;
  /** What the artifact mostly is, read from the blocks of the version a library shows. */
  readonly kind: string;
  /** The computer that first published it. Every entry about it names that computer's id. */
  readonly origin: string;
  /** The version ids of the entries that count, in the order the story wrote them. The order carries no meaning. */
  readonly versions: ReadonlyArray<string>;
  /**
   * What stands: each version no counted version or deletion names as a
   * parent, by version id, then each deletion. Nothing picks between them.
   */
  readonly heads: ReadonlyArray<
    | { readonly kind: "version"; readonly versionId: string }
    | { readonly kind: "tombstone"; readonly writer: string; readonly sequence: number }
  >;
  readonly status: "current" | "deleted" | "two-versions";
  /**
   * The version a library shows for it: the standing version whose header is
   * newest, or the version the newest standing deletion carries.
   */
  readonly shown: { readonly versionId: string; readonly createdAt: string };
}

export interface ArtifactFormatVectorThread {
  readonly canvasId: string;
  readonly commentId: string;
  /** The computer whose entry carried the comment. */
  readonly writer: string;
  readonly anchor: CommentAnchor;
  readonly body: string;
  readonly resolved: boolean;
  readonly replies: ReadonlyArray<{
    readonly replyId: string;
    readonly writer: string;
    readonly body: string;
  }>;
}

export interface ArtifactFormatVectorAnswer {
  readonly canvasId: string;
  readonly blockId: string;
  readonly questionId: string;
  /** The slot of the change that stands for the question. */
  readonly writer: string;
  readonly sequence: number;
  /** The answer that change saves, or null when it clears the question. */
  readonly answer: SavedAnswer | null;
}

/** A regular expression as ECMAScript writes it: `new RegExp(source, flags)`. */
export interface ArtifactFormatVectorPattern {
  readonly source: string;
  readonly flags: string;
}

export interface ArtifactFormatVectorShareCase {
  readonly text: string;
  /** Whether the share filter passes the text. An entry that carries a text it fails is `unsafe-content`. */
  readonly safe: boolean;
  readonly about: string;
}

export interface ArtifactFormatVectors {
  readonly kit: typeof ARTIFACT_FORMAT_VECTORS_KIT;
  readonly formats: {
    readonly bundle: typeof ARTIFACT_BUNDLE_FORMAT;
    readonly entry: typeof REPLICA_ENTRY_FORMAT;
  };
  /** The latest Canvas schema version a sample document declares. */
  readonly canvasSchemaVersion: number;
  readonly keys: ReadonlyArray<ArtifactFormatVectorKey>;
  /** Every file of the sample store, in key order. */
  readonly store: ReadonlyArray<ArtifactFormatVectorFile>;
  /** One row per record of the store, in the order the story was written. */
  readonly entries: ReadonlyArray<ArtifactFormatVectorEntry>;
  readonly joins: ReadonlyArray<ArtifactFormatVectorJoin>;
  /** Membership as a reader that pinned North derives it from the whole store. */
  readonly membership: {
    readonly founder: string;
    /**
     * The founder and every computer a chain of accepted approvals connects
     * to it, admitted or not: the founder first, then, for each computer in
     * turn, those it approved, by the sequence of the approval. A computer
     * with no such chain, like Stray, has no row.
     */
    readonly computers: ReadonlyArray<ArtifactFormatVectorComputer>;
  };
  /** What a reader that pinned North holds once it has read the whole store. */
  readonly artifacts: ReadonlyArray<ArtifactFormatVectorArtifact>;
  /**
   * The comment threads that reader ends with. Their order is the order the
   * story wrote them in; a reader lists them in the order it applied them,
   * which the format fixes only as far as `after` and each writer's sequence do.
   */
  readonly comments: ReadonlyArray<ArtifactFormatVectorThread>;
  /** The change that stands for each decision-form question, once every change is in. */
  readonly answers: ReadonlyArray<ArtifactFormatVectorAnswer>;
  /** A bundle as the artifact mirror writes it to a folder, outside any store. */
  readonly mirroredBundle: {
    /** Relative to the mirror folder. */
    readonly path: string;
    readonly text: string;
    readonly sha256: string;
  };
  /** Files that are not records, each with the verdict its fault earns. */
  readonly refused: ReadonlyArray<ArtifactFormatVectorRefusal>;
  /** Store keys that name no slot. A reader lists them and reads none of them. */
  readonly ignoredKeys: ReadonlyArray<string>;
  /**
   * The share filter a reader holds an entry's texts to: the three patterns
   * it is built on, as the host's build has them, and texts with its verdict
   * on each. The reference states how a text is weighed with them.
   */
  readonly shareFilter: {
    readonly patterns: {
      /** A text that holds a match anywhere fails. */
      readonly secret: ArtifactFormatVectorPattern;
      /** A text that holds a match anywhere fails. */
      readonly filePath: ArtifactFormatVectorPattern;
      /** A URL fails when the whole name of one of its parameters matches. */
      readonly parameterName: ArtifactFormatVectorPattern;
    };
    readonly cases: ReadonlyArray<ArtifactFormatVectorShareCase>;
  };
}

interface Computer {
  readonly name: string;
  /** The 32-byte seed its key is made from, lowercase hex. A published test value. */
  readonly seed: string;
  readonly privateKey: KeyObject;
  readonly publicKey: string;
  readonly instanceId: ReplicaInstanceId;
}

const sha256Hex = (value: string | Uint8Array): string =>
  createHash("sha256").update(value).digest("hex");

function computerFrom(key: { readonly name: string; readonly seed: string }): Computer {
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, Buffer.from(key.seed, "hex")]),
    format: "der",
    type: "pkcs8",
  });
  const publicKey = createPublicKey(privateKey.export({ format: "pem", type: "pkcs8" }))
    .export({ format: "der", type: "spki" })
    .toString("base64");
  return {
    name: key.name,
    seed: key.seed,
    privateKey,
    publicKey,
    instanceId: replicaInstanceIdOf(publicKey) as ReplicaInstanceId,
  };
}

const signatureOf = (computer: Computer, text: string): string =>
  sign(null, Buffer.from(text, "utf8"), computer.privateKey).toString("base64");

/**
 * One of the sample computers, for a test that writes a further record in
 * its name: its id, its key, and its signature over any bytes.
 */
export function artifactFormatVectorSigner(name: (typeof TEST_KEYS)[number]["name"]): {
  readonly instanceId: ReplicaInstanceId;
  readonly publicKey: string;
  /** The 32-byte seed the key is made from, lowercase hex. A published test value. */
  readonly seed: string;
  readonly sign: (bytes: Uint8Array) => string;
} {
  const key = TEST_KEYS.find((candidate) => candidate.name === name);
  if (key === undefined) throw new Error(`No sample computer is named ${name}.`);
  const computer = computerFrom(key);
  return {
    instanceId: computer.instanceId,
    publicKey: computer.publicKey,
    seed: computer.seed,
    sign: (bytes) => sign(null, bytes, computer.privateKey).toString("base64"),
  };
}

// ---------------------------------------------------------------------------
// The documents
// ---------------------------------------------------------------------------

const ids = {
  plan: "a1000000-0000-4000-8000-000000000001",
  planV1: "a2000000-0000-4000-8000-000000000001",
  planV2: "a2000000-0000-4000-8000-000000000002",
  planV3: "a2000000-0000-4000-8000-000000000003",
  planV4: "a2000000-0000-4000-8000-000000000004",
  // The two versions that end as heads. Heads are listed by id in code-unit
  // order, which puts `aa` before `ab`. Danish and Norwegian collation put
  // `aa` after every other letter, so a reader that sorts by the locale of
  // its computer lists these two the other way round.
  planV5: "ab000000-0000-4000-8000-000000000005",
  planV6: "aa000000-0000-4000-8000-000000000006",
  notes: "b1000000-0000-4000-8000-000000000001",
  notesV1: "b2000000-0000-4000-8000-000000000001",
  notesV2: "b2000000-0000-4000-8000-000000000002",
  elsewhere: "c1000000-0000-4000-8000-000000000001",
  elsewhereV1: "c2000000-0000-4000-8000-000000000001",
  releaseNotes: "f1000000-0000-4000-8000-000000000001",
  releaseNotesV1: "f2000000-0000-4000-8000-000000000001",
  laterNotes: "f1000000-0000-4000-8000-000000000002",
  laterNotesV1: "f2000000-0000-4000-8000-000000000002",
  graftedNotes: "f1000000-0000-4000-8000-000000000003",
  graftedNotesV1: "f2000000-0000-4000-8000-000000000003",
  guestNotes: "f1000000-0000-4000-8000-000000000004",
  guestNotesV1: "f2000000-0000-4000-8000-000000000004",
  strayGraft: "f1000000-0000-4000-8000-000000000005",
  strayGraftV1: "f2000000-0000-4000-8000-000000000005",
  checklist: "b1000000-0000-4000-8000-000000000002",
  // The same text as `notesV1`, on purpose: a version id is held for each
  // artifact apart, so two artifacts may use one.
  checklistV1: "b2000000-0000-4000-8000-000000000001",
  checklistV2: "b2000000-0000-4000-8000-000000000003",
  northProject: "d1000000-0000-4000-8000-000000000001",
  southProject: "d1000000-0000-4000-8000-000000000002",
  westProject: "d1000000-0000-4000-8000-000000000003",
  strayProject: "d1000000-0000-4000-8000-000000000004",
  northThread: "d2000000-0000-4000-8000-000000000001",
  southThread: "d2000000-0000-4000-8000-000000000002",
  westThread: "d2000000-0000-4000-8000-000000000003",
  strayThread: "d2000000-0000-4000-8000-000000000004",
  provider: "d3000000-0000-4000-8000-000000000001",
  person: "d4000000-0000-4000-8000-000000000001",
  agent: "d4000000-0000-4000-8000-000000000002",
  source: "d5000000-0000-4000-8000-000000000001",
  ownerComment: "e1000000-0000-4000-8000-000000000001",
  ownerReply: "e2000000-0000-4000-8000-000000000001",
  partsComment: "e1000000-0000-4000-8000-000000000002",
  nodeComment: "e1000000-0000-4000-8000-000000000003",
  edgeComment: "e1000000-0000-4000-8000-000000000004",
  rowComment: "e1000000-0000-4000-8000-000000000005",
  regionComment: "e1000000-0000-4000-8000-000000000006",
  strokeComment: "e1000000-0000-4000-8000-000000000007",
  frameComment: "e1000000-0000-4000-8000-000000000008",
  eastComment: "e1000000-0000-4000-8000-000000000009",
  westComment: "e1000000-0000-4000-8000-00000000000a",
  unsafeComment: "e1000000-0000-4000-8000-00000000000b",
  waitingComment: "e1000000-0000-4000-8000-00000000000c",
  heldBackComment: "e1000000-0000-4000-8000-00000000000d",
  guestComment: "e1000000-0000-4000-8000-00000000000e",
  refusedComment: "e1000000-0000-4000-8000-00000000000f",
  westUnsafeComment: "e1000000-0000-4000-8000-000000000010",
  eastUnhashedComment: "e1000000-0000-4000-8000-000000000011",
  settledComment: "e1000000-0000-4000-8000-000000000012",
  unsettledComment: "e1000000-0000-4000-8000-000000000013",
  // An id is kept as it was given: capital letters stay capital in every
  // file that carries it, and it is compared as text.
  region: "E3000000-0000-4000-8000-00000000000A",
  stroke: "e4000000-0000-4000-8000-000000000001",
} as const;

const person = { kind: "local-user", actorId: ids.person } as const;
const block = { schemaVersion: SAMPLE_CANVAS_SCHEMA_VERSION } as const;
const earlierBlock = { schemaVersion: EARLIER_CANVAS_SCHEMA_VERSION } as const;

/**
 * Text that an encoder in another language gets wrong first: a quote, a
 * backslash, characters some encoders escape (`<`, `>`, `&`, `/`), a tab and
 * a line break, letters outside ASCII, a character outside the Basic
 * Multilingual Plane, and U+2028, which JSON.stringify writes as it is.
 */
const ENCODING_TEXT =
  'Quote " backslash \\ angle <b> & slash / tab\there\nNext line: café, Ærø, 日本語, \u{1F680}, and U+2028 [\u2028].';

/**
 * The rest of what JSON.stringify escapes, and two characters it does not:
 * backspace, form feed, and carriage return have short escapes, every other
 * character below U+0020 is written `\u00xx` in lowercase, and U+007F and
 * U+2029 are written as they are.
 */
const ESCAPED_TEXT =
  "Escaped: [\b] [\f] [\r] [\u0001] [\u001f]. Written as they are: [\u007f] [\u2029].";

/**
 * Half of a surrogate pair, which is not a character. A text may hold one,
 * and JSON.stringify writes it as the escape `\ud83d`. Only a comment that
 * is deleted carries it, so no derived value of the vectors repeats it and a
 * strict JSON parser reads the whole file.
 */
const HALF_PAIR_TEXT = "These three disagree. Half a pair: [\ud83d].";

const decisions = {
  blockId: "decisions",
  ...block,
  kind: "choice",
  prompt: "Decisions",
  questions: [
    {
      id: "date",
      prompt: "Which week do we launch?",
      selection: "single",
      options: [
        { id: "w42", label: "Week 42", recommended: true },
        { id: "w43", label: "Week 43" },
      ],
    },
    {
      id: "owner",
      prompt: "Who owns the release notes?",
      selection: "single",
      options: [
        { id: "north", label: "North" },
        { id: "south", label: "South", recommended: true },
      ],
      allowCustom: true,
      allowNote: true,
    },
    {
      id: "channel",
      prompt: "Where do we announce it?",
      selection: "single",
      options: [
        { id: "blog", label: "Blog" },
        { id: "mail", label: "Mail" },
      ],
    },
  ],
} as const;

interface Document {
  readonly canvasId: string;
  readonly versionId: string;
  readonly sequence: number;
  /** The Canvas schema version the document declares; the sample's latest when absent. */
  readonly schemaVersion?: number;
  readonly title: string;
  /**
   * The title its bundle's header carries, when that is not the document's
   * own. A host copies the document's title into the header; a reader takes
   * a header that says something else.
   */
  readonly headerTitle?: string;
  readonly projectId: string;
  readonly threadId: string;
  readonly createdAt: string;
  readonly actor: { readonly kind: "agent" | "local-user"; readonly actorId: string };
  readonly sources?: ReadonlyArray<unknown>;
  readonly blocks: ReadonlyArray<unknown>;
}

function definitionOf(document: Document): Record<string, unknown> {
  return {
    schemaVersion: document.schemaVersion ?? SAMPLE_CANVAS_SCHEMA_VERSION,
    title: document.title,
    provenance: {
      hostId: "local",
      projectId: document.projectId,
      actor: document.actor,
      providerInstanceId: ids.provider,
      modelId: "sample-model",
      createdAt: document.createdAt,
      mode: "work",
      threadId: document.threadId,
    },
    sourceManifest: document.sources ?? [],
    blocks: document.blocks,
  };
}

/**
 * The bundle a version becomes in a store. Its header names the instance that
 * first published the artifact; the definition's own provenance says `local`,
 * as every host calls itself.
 */
function bundleOf(document: Document, origin: Computer): ArtifactBundle {
  return decodeArtifactBundle({
    octant: {
      format: ARTIFACT_BUNDLE_FORMAT,
      canvasId: document.canvasId,
      versionId: document.versionId,
      sequence: document.sequence,
      title: document.headerTitle ?? document.title,
      mode: "work",
      projectId: document.projectId,
      hostId: origin.instanceId,
      createdAt: document.createdAt,
    },
    definition: definitionOf(document),
  });
}

const planHeading = { blockId: "title", ...block, kind: "heading", level: 1, text: "Launch plan" };
const planSummary = {
  blockId: "summary",
  ...block,
  kind: "rich-text",
  text: "Ship the preview first, then the release.",
};
const planSummaryRevised = {
  ...planSummary,
  text: "Ship the preview first, then the release. South can take the release notes.",
};

const planV1: Document = {
  canvasId: ids.plan,
  versionId: ids.planV1,
  sequence: 1,
  title: "Launch plan",
  projectId: ids.northProject,
  threadId: ids.northThread,
  createdAt: "2026-10-12T08:00:00.000Z",
  actor: { kind: "agent", actorId: ids.agent },
  sources: [
    {
      sourceId: ids.source,
      kind: "file",
      hostId: "local",
      projectId: ids.northProject,
      opaqueRef: "sample-checklist",
      displayName: "launch-checklist.md",
      sourceVersion: {
        contentSha256: sha256Hex("launch-checklist"),
        observedAt: "2026-10-12T07:59:00.000Z",
      },
    },
  ],
  blocks: [
    planHeading,
    planSummary,
    {
      blockId: "risk",
      ...block,
      kind: "callout",
      tone: "warning",
      title: "Open risk",
      text: "The store listing is not approved yet.",
    },
    {
      // One of the five kinds that point at a source. Their `kind` is the
      // last key in the file, not the third: the contract declares it there.
      blockId: "checklist",
      ...block,
      kind: "file-reference",
      sourceId: ids.source,
      label: "Launch checklist",
      detail: "The list this plan was made from.",
    },
  ],
};

const planV2: Document = {
  ...planV1,
  versionId: ids.planV2,
  sequence: 2,
  projectId: ids.southProject,
  threadId: ids.southThread,
  createdAt: "2026-10-12T09:30:00.000Z",
  actor: person,
  sources: [],
  blocks: [planHeading, planSummaryRevised, decisions],
};

const planV3: Document = {
  ...planV1,
  versionId: ids.planV3,
  sequence: 2,
  createdAt: "2026-10-12T09:45:00.000Z",
  actor: person,
  sources: [],
  blocks: [
    planHeading,
    planSummary,
    { blockId: "encoding", ...block, kind: "rich-text", text: ENCODING_TEXT },
    { blockId: "escapes", ...block, kind: "rich-text", text: ESCAPED_TEXT },
    {
      // A number has one text: the shortest digits that read back as the same
      // double, in plain form from a millionth up to 21 digits, and with an
      // exponent outside that. So 2^60 is written with its last three digits
      // as zeros, and a millionth is `0.000001` while a tenth of that is
      // `1e-7`.
      blockId: "numbers",
      ...block,
      kind: "key-value",
      entries: [
        { key: "Whole", value: 42 },
        { key: "Negative fraction", value: -0.5 },
        { key: "One tenth", value: 0.1 },
        { key: "A millionth", value: 0.000001 },
        { key: "A tenth of that", value: 1e-7 },
        { key: "Just above it", value: 1.5e-7 },
        { key: "Smallest", value: 5e-324 },
        { key: "Largest safe whole", value: 9007199254740991 },
        { key: "Two to the sixtieth", value: 2 ** 60 },
        { key: "Last in plain form", value: 123456789012345680000 },
        { key: "First with an exponent", value: 1e21 },
        { key: "Largest", value: 1.7976931348623157e308 },
        { key: "On", value: true },
        { key: "Off", value: false },
        { key: "Nothing", value: null },
        { key: "Text", value: "42" },
      ],
    },
    {
      // A map keyed by ids the author chose. Its keys are written in the order
      // an ECMAScript object lists them: names that are the decimal text of a
      // whole number from 0 to 4294967294 first, ascending, then every other
      // name in the order it was given. So both maps below read `2025`,
      // `2026`, `4294967294`, and then their other names in given order,
      // whatever order they are given in: `4294967295` and `01` are not such
      // names.
      blockId: "effort",
      ...block,
      kind: "treemap",
      nodes: [
        { nodeId: "all", label: "All work" },
        {
          nodeId: "preview",
          parentId: "all",
          label: "Preview",
          values: { size: 3, "4294967295": 9, "01": 8, "2026": 2, "4294967294": 7, "2025": 1 },
        },
        {
          nodeId: "release",
          parentId: "all",
          label: "Release",
          values: { "01": 6, size: 5, "2026": 4, "4294967295": 3, "2025": 1, "4294967294": 2 },
        },
      ],
      measures: [
        { measureId: "size", label: "Size" },
        { measureId: "2025", label: "Days in 2025" },
        { measureId: "2026", label: "Days in 2026" },
        { measureId: "4294967294", label: "The largest whole-number name" },
        { measureId: "4294967295", label: "One past it" },
        { measureId: "01", label: "A leading zero" },
      ],
      sizeBy: "size",
      colorBy: "2026",
    },
  ],
};

const planStatus = {
  blockId: "status",
  ...block,
  kind: "status",
  label: "Store listing",
  value: "Approved",
  tone: "success",
};

/** The parts the comments are anchored to: a table row, a diagram's node and edge, a design frame. */
const planParts = [
  {
    blockId: "owners",
    ...block,
    kind: "table",
    columns: [
      { id: "task", label: "Task", type: "text" },
      { id: "owner", label: "Owner", type: "text" },
      { id: "done", label: "Done", type: "boolean" },
    ],
    rows: [
      { id: "notes", cells: ["Release notes", "South", false] },
      { id: "listing", cells: ["Store listing", "North", true] },
    ],
  },
  {
    blockId: "path",
    ...block,
    kind: "diagram",
    nodes: [
      { nodeId: "preview", label: "Preview" },
      { nodeId: "release", label: "Release" },
    ],
    edges: [{ edgeId: "ship", source: "preview", target: "release", label: "after review" }],
  },
  {
    // `brand` is a map with nothing in it, which is written `{}`.
    blockId: "cover",
    ...block,
    kind: "design",
    title: "Cover",
    size: "slide",
    theme: "brand",
    brand: {},
    frames: [
      {
        frameId: "front",
        title: "Front",
        html: '<section><h1 id="headline">Launch plan</h1><p>Preview first, then the release.</p></section>',
      },
    ],
  },
];

const planV4: Document = {
  ...planV1,
  versionId: ids.planV4,
  sequence: 3,
  createdAt: "2026-10-12T10:15:00.000Z",
  actor: person,
  sources: [],
  blocks: [planHeading, planSummaryRevised, decisions, planStatus, ...planParts],
};

// The two heads. South's header carries the later time, so a library shows
// South's, which is neither the head listed first nor the entry written last.
const planV5: Document = {
  ...planV4,
  versionId: ids.planV5,
  sequence: 4,
  projectId: ids.southProject,
  threadId: ids.southThread,
  createdAt: "2026-10-12T11:05:00.000Z",
  blocks: [
    ...planV4.blocks,
    { blockId: "south-note", ...block, kind: "rich-text", text: "South: notes are drafted." },
  ],
};

const planV6: Document = {
  ...planV4,
  versionId: ids.planV6,
  sequence: 4,
  createdAt: "2026-10-12T11:00:00.000Z",
  blocks: [
    ...planV4.blocks,
    { blockId: "north-note", ...block, kind: "rich-text", text: "North: the preview is out." },
  ],
};

const notesHeading = {
  blockId: "title",
  ...earlierBlock,
  kind: "heading",
  level: 1,
  text: "Field notes",
};
const notesColumns = [
  { id: "site", label: "Site", type: "text" },
  { id: "visits", label: "Visits", type: "number" },
];

/** A document written under an earlier Canvas schema version, and read as it is. */
const notesV1: Document = {
  canvasId: ids.notes,
  versionId: ids.notesV1,
  sequence: 1,
  schemaVersion: EARLIER_CANVAS_SCHEMA_VERSION,
  title: "Field notes",
  projectId: ids.westProject,
  threadId: ids.westThread,
  createdAt: "2026-10-13T08:00:00.000Z",
  actor: person,
  blocks: [
    notesHeading,
    {
      blockId: "sites",
      ...earlierBlock,
      kind: "table",
      columns: notesColumns,
      rows: [
        ["Harbour", 1],
        ["Depot", 1],
      ],
    },
  ],
};

/**
 * Its revision under the sample's latest version: the document declares that
 * version, the block it rewrote does too, and the heading it left alone goes
 * on declaring the version it was written under.
 */
const notesV2: Document = {
  ...notesV1,
  versionId: ids.notesV2,
  sequence: 2,
  schemaVersion: SAMPLE_CANVAS_SCHEMA_VERSION,
  createdAt: "2026-10-14T08:00:00.000Z",
  blocks: [
    notesHeading,
    {
      blockId: "sites",
      ...block,
      kind: "table",
      columns: notesColumns,
      rows: [
        ["Harbour", 2],
        ["Depot", 1],
      ],
    },
  ],
};

/** A document at the first Canvas schema version. */
const elsewhereV1: Document = {
  canvasId: ids.elsewhere,
  versionId: ids.elsewhereV1,
  sequence: 1,
  schemaVersion: FIRST_CANVAS_SCHEMA_VERSION,
  title: "Elsewhere",
  projectId: ids.strayProject,
  threadId: ids.strayThread,
  createdAt: "2026-10-13T12:00:00.000Z",
  actor: person,
  blocks: [
    {
      blockId: "only",
      schemaVersion: FIRST_CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      text: "From another replica.",
    },
  ],
};

/** The document of the record whose content hash is taken over another text. */
const releaseNotes: Document = {
  canvasId: ids.releaseNotes,
  versionId: ids.releaseNotesV1,
  sequence: 1,
  title: "Release notes",
  projectId: ids.northProject,
  threadId: ids.northThread,
  createdAt: "2026-10-15T08:00:00.000Z",
  actor: person,
  blocks: [{ blockId: "only", ...block, kind: "rich-text", text: "Nothing yet." }],
};

/** The document a refused file re-declares at a version no reader knows. */
const laterNotes: Document = {
  ...releaseNotes,
  canvasId: ids.laterNotes,
  versionId: ids.laterNotesV1,
  title: "Later notes",
  createdAt: "2026-10-15T09:00:00.000Z",
  blocks: [{ blockId: "only", ...block, kind: "rich-text", text: "Written by a later build." }],
};

/** The document of the record that is filed under another artifact than its bundle names. */
const graftedNotes: Document = {
  ...releaseNotes,
  canvasId: ids.graftedNotes,
  versionId: ids.graftedNotesV1,
  title: "Grafted notes",
  createdAt: "2026-10-14T08:20:00.000Z",
  blocks: [{ blockId: "only", ...block, kind: "rich-text", text: "Filed under another artifact." }],
};

/** The document of the record a computer that is not admitted writes with a content hash of another text. */
const guestNotes: Document = {
  ...releaseNotes,
  canvasId: ids.guestNotes,
  versionId: ids.guestNotesV1,
  title: "Guest notes",
  createdAt: "2026-10-15T08:30:00.000Z",
  blocks: [
    { blockId: "only", ...block, kind: "rich-text", text: "From a computer nobody admitted." },
  ],
};

/** The document of the record another founder files under an artifact its bundle does not name. */
const strayGraft: Document = {
  ...elsewhereV1,
  canvasId: ids.strayGraft,
  versionId: ids.strayGraftV1,
  title: "Elsewhere, grafted",
  createdAt: "2026-10-15T08:40:00.000Z",
};

/** A small second artifact of North's. It is deleted, then revised, and ends current. */
const checklistV1: Document = {
  canvasId: ids.checklist,
  versionId: ids.checklistV1,
  sequence: 1,
  title: "Release checklist",
  projectId: ids.northProject,
  threadId: ids.northThread,
  createdAt: "2026-10-15T07:00:00.000Z",
  actor: person,
  blocks: [{ blockId: "steps", ...block, kind: "rich-text", text: "1. Tag the build." }],
};

const checklistV2: Document = {
  ...checklistV1,
  versionId: ids.checklistV2,
  sequence: 2,
  headerTitle: "Checklist",
  createdAt: "2026-10-15T07:20:00.000Z",
  blocks: [
    { blockId: "steps", ...block, kind: "rich-text", text: "1. Tag the build.\n2. Publish it." },
  ],
};

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

interface Written {
  readonly entry: ReplicaEntry;
  readonly key: string;
  readonly signatureKey: string;
  readonly text: string;
  readonly signature: string;
  readonly writer: Computer;
  readonly about: string;
  readonly contentHashPreimage?: string;
  readonly refusal?: ArtifactFormatVectorApplyRefusal;
}

/** The canonical text of one entry by `writer` at `sequence`. */
function entryText(
  writer: Computer,
  sequence: number,
  body: Record<string, unknown>,
  displayName: string = writer.name,
): { readonly entry: ReplicaEntry; readonly text: string } {
  const entry = decodeReplicaEntry({
    format: REPLICA_ENTRY_FORMAT,
    origin: {
      instanceId: writer.instanceId,
      displayName,
      sequence,
      publicKey: writer.publicKey,
    },
    ...body,
  });
  return { entry, text: encodeReplicaEntry(entry) };
}

/** What an entry about one version carries, and the text its content hash is taken over. */
function versionBody(input: {
  readonly document: Document;
  readonly origin: Computer;
  readonly projectName: string;
  readonly parents: ReadonlyArray<string>;
  readonly kind?: "artifact-tombstone";
}): { readonly body: Record<string, unknown>; readonly preimage: string } {
  const bundle = bundleOf(input.document, input.origin);
  const preimage = encodeArtifactBundle(bundle);
  return {
    body: {
      kind: input.kind ?? "artifact-version",
      artifact: {
        canvasId: bundle.octant.canvasId,
        hostId: bundle.octant.hostId,
        projectName: input.projectName,
      },
      parents: input.parents.map((versionId) => ({ versionId })),
      contentHash: sha256Hex(preimage),
      bundle,
    },
    preimage,
  };
}

class SampleStore {
  readonly #written: Written[] = [];
  readonly #next = new Map<string, number>();

  /** Take this writer's next slot without writing its record there. */
  take(writer: Computer): number {
    const sequence = this.#next.get(writer.name) ?? 1;
    this.#next.set(writer.name, sequence + 1);
    return sequence;
  }

  /** Write this writer's record at its next slot. */
  write(
    writer: Computer,
    about: string,
    body: Record<string, unknown>,
    contentHashPreimage?: string,
    refusal?: ArtifactFormatVectorApplyRefusal,
  ): Written {
    return this.writeAt(writer, this.take(writer), about, body, contentHashPreimage, refusal);
  }

  /** Write this writer's record at a slot it took earlier. */
  writeAt(
    writer: Computer,
    sequence: number,
    about: string,
    body: Record<string, unknown>,
    contentHashPreimage?: string,
    refusal?: ArtifactFormatVectorApplyRefusal,
  ): Written {
    const { entry, text } = entryText(writer, sequence, body);
    const paths = replicaEntryRelativePaths(writer.instanceId, sequence);
    const written: Written = {
      entry,
      key: paths.entry,
      signatureKey: paths.signature,
      text,
      signature: signatureOf(writer, text),
      writer,
      about,
      ...(contentHashPreimage === undefined ? {} : { contentHashPreimage }),
      ...(refusal === undefined ? {} : { refusal }),
    };
    this.#written.push(written);
    return written;
  }

  get written(): ReadonlyArray<Written> {
    return this.#written;
  }
}

/** The bytes one file of the vectors stands for. */
export function artifactFormatVectorBytes(file: ArtifactFormatVectorBytes): Uint8Array {
  return "text" in file ? Buffer.from(file.text, "utf8") : Buffer.from(file.base64, "base64");
}

/**
 * The files of the vectors by store key, as a store holds them: the sample
 * store, and with `refused` every refused file and its signature file too,
 * each at its own key. The keys of `ignoredKeys` are names only and are not
 * among them: one differs from a key of the sample in letter case alone,
 * which a folder on many computers cannot hold beside it.
 */
export function artifactFormatVectorFiles(
  vectors: ArtifactFormatVectors,
  options: { readonly refused: boolean },
): ReadonlyMap<string, Uint8Array> {
  const files = new Map<string, Uint8Array>(
    vectors.store.map((file) => [file.key, Buffer.from(file.text, "utf8")]),
  );
  for (const refusal of options.refused ? vectors.refused : []) {
    files.set(refusal.key, artifactFormatVectorBytes(refusal.file));
    if (refusal.signature !== null) {
      files.set(
        refusal.key.replace(/\.json$/, ".sig"),
        artifactFormatVectorBytes(refusal.signature),
      );
    }
  }
  return files;
}

/**
 * The text of the vectors file. U+007F, U+2028, and U+2029 are written as
 * escapes: records hold them as they are, and a tool that tidies a file's
 * line ends would otherwise change the bytes of a record. A reader of JSON
 * reads the same text from both forms.
 */
export function encodeArtifactFormatVectors(vectors: ArtifactFormatVectors): string {
  const json = JSON.stringify(vectors, null, 2).replace(
    /[\u007f\u2028\u2029]/g,
    (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  return `${json}\n`;
}

/** Build the vectors. Every call returns equal values. */
export function buildArtifactFormatVectors(): ArtifactFormatVectors {
  const [northKey, southKey, westKey, eastKey, strayKey, guestKey] = TEST_KEYS;
  const north = computerFrom(northKey);
  const south = computerFrom(southKey);
  const west = computerFrom(westKey);
  const east = computerFrom(eastKey);
  const stray = computerFrom(strayKey);
  const guest = computerFrom(guestKey);
  const computers = [north, south, west, east, stray, guest];
  const store = new SampleStore();
  const slotOf = (written: Written) => ({
    instanceId: written.entry.origin.instanceId,
    sequence: written.entry.origin.sequence,
  });
  const plan = { canvasId: ids.plan, hostId: north.instanceId, projectName: "Launch" };

  const publishVersion = (input: {
    readonly writer: Computer;
    readonly about: string;
    readonly document: Document;
    readonly origin: Computer;
    readonly projectName: string;
    readonly parents: ReadonlyArray<string>;
    readonly kind?: "artifact-tombstone";
  }): Written => {
    const { body, preimage } = versionBody(input);
    return store.write(input.writer, input.about, body, preimage);
  };
  const publishComment = (
    writer: Computer,
    about: string,
    after: ReadonlyArray<Written>,
    change: Record<string, unknown>,
    options: {
      /** A slot the writer took earlier, in place of its next one. */
      readonly at?: number;
      readonly refusal?: ArtifactFormatVectorApplyRefusal;
      /** Slots to name in `after` that the story never writes. */
      readonly unwritten?: ReadonlyArray<ReturnType<typeof slotOf>>;
    } = {},
  ): Written => {
    const preimage = replicaCommentContentPreimage(decodeReplicaCommentChange(change));
    const body = {
      kind: "canvas-comment",
      artifact: plan,
      after: [...after.map(slotOf), ...(options.unwritten ?? [])],
      contentHash: sha256Hex(preimage),
      change,
    };
    return options.at === undefined
      ? store.write(writer, about, body, preimage, options.refusal)
      : store.writeAt(writer, options.at, about, body, preimage, options.refusal);
  };
  const publishAnswer = (
    writer: Computer,
    about: string,
    after: ReadonlyArray<Written>,
    change: Record<string, unknown>,
  ): Written => {
    const preimage = replicaChoiceAnswerContentPreimage(decodeReplicaChoiceAnswerChange(change));
    return store.write(
      writer,
      about,
      {
        kind: "canvas-choice-answer",
        artifact: plan,
        after: after.map(slotOf),
        contentHash: sha256Hex(preimage),
        change,
      },
      preimage,
    );
  };
  const joined: {
    readonly request: Written;
    readonly joiner: Computer;
    readonly approver: Computer;
  }[] = [];
  /** The join request a computer of the story wrote. */
  const requestOf = (joiner: Computer): Written => {
    const found = joined.find((candidate) => candidate.joiner === joiner);
    if (found === undefined) throw new Error(`${joiner.name} has not asked to join yet.`);
    return found.request;
  };
  const join = (joiner: Computer, approver: Computer, requestedAt: string, approval: string) => {
    const request = store.write(
      joiner,
      `${joiner.name} asks to join. Its first record, at its sequence 1.`,
      { kind: "join-request", requestedAt: Date.parse(requestedAt) },
    );
    const approved = store.write(approver, approval, {
      kind: "join-approved",
      subject: joiner.instanceId,
      subjectKey: joiner.publicKey,
      subjectName: joiner.name,
    });
    store.write(
      joiner,
      `${joiner.name} accepts that one approval, naming it by writer, sequence, and the SHA-256 of its file, and names the founder.`,
      {
        kind: "join-accepted",
        approver: approver.instanceId,
        approvalSequence: approved.entry.origin.sequence,
        approvalHash: sha256Hex(approved.text),
        founder: north.instanceId,
      },
    );
    joined.push({ request, joiner, approver });
  };

  // North founds the replica, South joins, and the two write Launch plan.
  store.write(north, "North founds the replica. Its first record, at its sequence 1.", {
    kind: "replica-founded",
  });
  publishVersion({
    writer: north,
    about:
      "The first version of Launch plan: no parents, one source it was made from, and a block that points at that source.",
    document: planV1,
    origin: north,
    projectName: "Launch",
    parents: [],
  });
  join(south, north, "2026-10-12T09:00:00.000Z", "North approves South by id, key, and name.");
  publishVersion({
    writer: south,
    about: "South revises Launch plan. The artifact keeps North as its origin.",
    document: planV2,
    origin: north,
    projectName: "Launch",
    parents: [ids.planV1],
  });
  publishVersion({
    writer: north,
    about:
      "North revises the same parent, so the artifact has two heads. Its text, its numbers, and two maps with whole-number names exercise the encoding.",
    document: planV3,
    origin: north,
    projectName: "Launch",
    parents: [ids.planV1],
  });
  publishVersion({
    writer: north,
    about:
      "North keeps one version over both heads: two parents. It adds a table, a diagram, and a design frame for the comments to name.",
    document: planV4,
    origin: north,
    projectName: "Launch",
    parents: [ids.planV2, ids.planV3],
  });

  // Comments, one on each kind of anchor.
  const ownerComment = publishComment(
    north,
    "North comments on a block. It had seen no other computer's comment entry.",
    [],
    {
      kind: "comment",
      commentId: ids.ownerComment,
      anchor: { kind: "block", blockId: "summary" },
      author: person,
      body: "Who owns the release notes?",
      createdAt: "2026-10-12T10:20:00.000Z",
    },
  );
  const ownerReply = publishComment(
    south,
    "South replies, after North's comment.",
    [ownerComment],
    {
      kind: "reply",
      commentId: ids.ownerComment,
      replyId: ids.ownerReply,
      author: person,
      body: "South does.",
      createdAt: "2026-10-12T10:25:00.000Z",
    },
  );
  const resolved = publishComment(
    north,
    "North resolves the thread, after South's reply.",
    [ownerReply],
    {
      kind: "resolve",
      commentId: ids.ownerComment,
      resolvedBy: person,
      resolvedAt: "2026-10-12T10:30:00.000Z",
    },
  );
  publishComment(
    south,
    "South comments on three parts at once: a block, a table row, and a design frame. The body holds half of a surrogate pair, which is text and not a character.",
    [resolved],
    {
      kind: "comment",
      commentId: ids.partsComment,
      anchor: {
        kind: "parts",
        blockId: "summary",
        parts: [
          { kind: "block", blockId: "summary" },
          { kind: "row", blockId: "owners", rowId: "notes" },
          { kind: "frame", blockId: "cover", frameId: "front" },
        ],
      },
      author: person,
      body: HALF_PAIR_TEXT,
      createdAt: "2026-10-12T10:35:00.000Z",
    },
  );
  const partsDeleted = publishComment(
    south,
    "South deletes that comment. The entry stays in the log, and the comment is gone wherever it is read.",
    [resolved],
    {
      kind: "tombstone",
      commentId: ids.partsComment,
      deletedBy: person,
      deletedAt: "2026-10-12T10:40:00.000Z",
    },
  );
  publishComment(
    north,
    "North comments on a diagram's node. The body holds every remaining escape.",
    [partsDeleted],
    {
      kind: "comment",
      commentId: ids.nodeComment,
      anchor: { kind: "node", blockId: "path", nodeId: "preview" },
      author: person,
      body: ESCAPED_TEXT,
      createdAt: "2026-10-12T10:41:00.000Z",
    },
  );
  const edgeComment = publishComment(north, "North comments on a diagram's edge.", [partsDeleted], {
    kind: "comment",
    commentId: ids.edgeComment,
    anchor: { kind: "edge", blockId: "path", edgeId: "ship" },
    author: person,
    body: "Review comes first.",
    createdAt: "2026-10-12T10:42:00.000Z",
  });
  publishComment(
    south,
    "South comments on a table row. It had not read North's two comments yet, so it still names North's resolve.",
    [resolved],
    {
      kind: "comment",
      commentId: ids.rowComment,
      anchor: { kind: "row", blockId: "owners", rowId: "notes" },
      author: person,
      body: "Mine.",
      createdAt: "2026-10-12T10:42:30.000Z",
    },
  );
  const regionComment = publishComment(
    south,
    "South marks an area of a block: percent of the block's drawn box, which may start outside it and may have no height.",
    [edgeComment],
    {
      kind: "comment",
      commentId: ids.regionComment,
      anchor: {
        kind: "region",
        blockId: "cover",
        regionId: ids.region,
        x: -2.5,
        y: 40,
        width: 25,
        height: 0,
      },
      author: person,
      body: "Too close to the edge.",
      createdAt: "2026-10-12T10:43:00.000Z",
    },
  );
  publishComment(north, "North draws a line over a block: two or more points.", [regionComment], {
    kind: "comment",
    commentId: ids.strokeComment,
    anchor: {
      kind: "stroke",
      blockId: "cover",
      strokeId: ids.stroke,
      points: [
        { x: 10, y: 20 },
        { x: 12.5, y: 22.25 },
        { x: 100, y: 0 },
      ],
    },
    author: person,
    body: "Underline this.",
    createdAt: "2026-10-12T10:43:30.000Z",
  });
  const frameComment = publishComment(
    north,
    "North comments on one element of a design frame.",
    [regionComment],
    {
      kind: "comment",
      commentId: ids.frameComment,
      anchor: { kind: "frame", blockId: "cover", frameId: "front", elementId: "headline" },
      author: person,
      body: "Shorter headline?",
      createdAt: "2026-10-12T10:44:00.000Z",
    },
  );

  // Answers to the decision form.
  const dateAnswer = publishAnswer(south, "South answers a decision form question.", [], {
    kind: "set",
    answer: {
      blockId: decisions.blockId,
      questionId: "date",
      questionFingerprint: sampleQuestionFingerprint("date"),
      selectedOptionIds: ["w42"],
      note: "Before the holiday.",
      acceptedRecommendation: true,
      selectedLabels: ["Week 42"],
      author: person,
      answeredAt: "2026-10-12T10:45:00.000Z",
    },
  });
  const dateCleared = publishAnswer(
    north,
    "North clears that answer after reading it. North's clock is behind, so the clear carries an earlier time than the answer, and it stands all the same: a change its writer had seen is behind that writer's change, whatever the times say.",
    [dateAnswer],
    {
      kind: "clear",
      blockId: decisions.blockId,
      questionId: "date",
      clearedBy: person,
      clearedAt: "2026-10-12T10:44:00.000Z",
    },
  );
  publishAnswer(
    north,
    "North answers a second question in its own words, with the view it answered from.",
    [dateAnswer],
    {
      kind: "set",
      answer: {
        blockId: decisions.blockId,
        questionId: "owner",
        questionFingerprint: sampleQuestionFingerprint("owner"),
        selectedOptionIds: [],
        customAnswer: "North and South together.",
        acceptedRecommendation: false,
        reviewContext: {
          versionId: ids.planV4,
          sequence: 3,
          viewport: { width: 1280, height: 720, label: "Desktop" },
        },
        author: person,
        answeredAt: "2026-10-12T10:55:00.000Z",
      },
    },
  );
  publishAnswer(
    south,
    "South answers the same question at the same instant without having read North's answer: it names North's clear. Neither came before the other, so the time settles nothing and the answer of the computer whose id is later in code-unit order stands.",
    [dateCleared],
    {
      kind: "set",
      answer: {
        blockId: decisions.blockId,
        questionId: "owner",
        questionFingerprint: sampleQuestionFingerprint("owner"),
        selectedOptionIds: ["south"],
        acceptedRecommendation: true,
        selectedLabels: ["South"],
        author: person,
        answeredAt: "2026-10-12T10:55:00.000Z",
      },
    },
  );
  publishAnswer(
    north,
    "North answers a third question. It still names South's first answer: it has read none of South's later entries.",
    [dateAnswer],
    {
      kind: "set",
      answer: {
        blockId: decisions.blockId,
        questionId: "channel",
        questionFingerprint: sampleQuestionFingerprint("channel"),
        selectedOptionIds: ["blog"],
        selectedLabels: ["Blog"],
        author: person,
        answeredAt: "2026-10-12T11:00:00.000Z",
      },
    },
  );
  publishAnswer(
    south,
    "South answers that question too, two minutes earlier by its clock and without having read North's answer. Neither came before the other, so the later time stands: North's, though South's id is the later one.",
    [dateCleared],
    {
      kind: "set",
      answer: {
        blockId: decisions.blockId,
        questionId: "channel",
        questionFingerprint: sampleQuestionFingerprint("channel"),
        selectedOptionIds: ["mail"],
        selectedLabels: ["Mail"],
        author: person,
        answeredAt: "2026-10-12T10:58:00.000Z",
      },
    },
  );

  publishVersion({
    writer: south,
    about: "South revises the merged version.",
    document: planV5,
    origin: north,
    projectName: "Launch",
    parents: [ids.planV4],
  });
  publishVersion({
    writer: north,
    about:
      "North revises the merged version too, and nobody merges the two: the artifact ends with two heads. North's is listed first, by id, and a library shows South's, whose header carries the later time.",
    document: planV6,
    origin: north,
    projectName: "Launch",
    parents: [ids.planV4],
  });

  // West joins, publishes, and is revoked.
  join(west, north, "2026-10-13T07:00:00.000Z", "North approves West by id, key, and name.");
  const squattedSequence = store.take(west);
  const emptySequence = store.take(west);
  const secondEmptySequence = store.take(west);
  const westVersion = publishVersion({
    writer: west,
    about:
      "West publishes its own artifact three slots later: one of its slots held another file and two were still empty. The document declares an earlier artifact schema version.",
    document: notesV1,
    origin: west,
    projectName: "Field notes",
    parents: [],
  });
  const cut = westVersion.entry.origin.sequence;
  store.write(
    north,
    "North revokes West. The cut is the last of West's slots North read, and the kept runs leave out the three slots where North read no record of West's.",
    {
      kind: "revocation",
      subject: west.instanceId,
      cut,
      kept: {
        version: 1,
        runs: [
          { from: 1, to: squattedSequence - 1 },
          { from: cut, to: cut },
        ],
      },
    },
  );
  const westComment = publishComment(
    west,
    "West's key writes into the slot that was empty when North revoked. The file is valid and its signature verifies; the revocation did not keep the slot, so it does not count.",
    [frameComment, regionComment],
    {
      kind: "comment",
      commentId: ids.westComment,
      anchor: { kind: "block", blockId: "summary" },
      author: person,
      body: "West can take the store listing.",
      createdAt: "2026-10-13T09:00:00.000Z",
    },
    { at: emptySequence },
  );
  store.writeAt(
    west,
    secondEmptySequence,
    "West's key writes a leaving record into the other slot that was empty. Had West written it while it counted, West's cut would sit just before it and its artifact, published after it, would not count. The revocation did not keep the slot, so the record changes nothing.",
    { kind: "replica-left", founder: north.instanceId },
  );
  publishVersion({
    writer: west,
    about:
      "West publishes after its cut. The file is valid and its signature verifies; it does not count. Its heading still declares the version it was written under.",
    document: notesV2,
    origin: west,
    projectName: "Field notes",
    parents: [ids.notesV1],
  });
  join(
    guest,
    west,
    "2026-10-13T10:00:00.000Z",
    "West approves Guest after its cut. The approval is valid and signed, and it does not count.",
  );
  const guestComment = publishComment(
    guest,
    "Guest comments. Guest accepted an approval that does not count, so it is in the tree and not admitted, and nothing it writes counts.",
    [],
    {
      kind: "comment",
      commentId: ids.guestComment,
      anchor: { kind: "block", blockId: "summary" },
      author: person,
      body: "Guest is here too.",
      createdAt: "2026-10-13T10:30:00.000Z",
    },
  );
  publishVersion({
    writer: north,
    about:
      "North deletes West's artifact: a tombstone over its one head, carrying the bundle of the version North showed for it.",
    document: notesV1,
    origin: west,
    projectName: "Field notes",
    parents: [ids.notesV1],
    kind: "artifact-tombstone",
  });

  // East joins through South, which then leaves.
  join(
    east,
    south,
    "2026-10-14T07:00:00.000Z",
    "South approves East: any member can, and East's parent is then South.",
  );
  publishComment(
    east,
    "East comments after the newest comment entry it held from each other computer, in no particular order. One is West's entry that does not count, and no reader waits for that one.",
    [regionComment, westComment, frameComment],
    {
      kind: "comment",
      commentId: ids.eastComment,
      anchor: { kind: "block", blockId: "status" },
      author: person,
      body: "East is here.",
      createdAt: "2026-10-14T08:00:00.000Z",
    },
  );
  store.write(
    east,
    "East writes a leaving record that names another founder. It is about that founder's replica, so for a reader that pinned North it changes nothing and East stays.",
    { kind: "replica-left", founder: stray.instanceId },
  );

  // Records of a member that no reader applies. The first three are refused
  // for good, and each settles its slot, so East's later entries do not wait
  // for them.
  const unhashed = versionBody({
    document: releaseNotes,
    origin: east,
    projectName: "Launch",
    parents: [],
  });
  store.write(
    east,
    "East publishes a version whose content hash is the SHA-256 of its bundle written on one line, which is not the text the hash is taken over. The file is a record, and no reader applies it.",
    { ...unhashed.body, contentHash: sha256Hex(JSON.stringify(bundleOf(releaseNotes, east))) },
    unhashed.preimage,
    "hash-mismatch",
  );
  publishComment(
    east,
    "East's comment holds the path of a file on its own disk. The share filter refuses such text coming in as it does going out.",
    [],
    {
      kind: "comment",
      commentId: ids.unsafeComment,
      anchor: { kind: "block", blockId: "status" },
      author: person,
      body: "The draft is in /Users/sample/launch/notes.md.",
      createdAt: "2026-10-14T08:10:00.000Z",
    },
    { refusal: "unsafe-content" },
  );
  const grafted = versionBody({
    document: graftedNotes,
    origin: north,
    projectName: "Launch",
    parents: [ids.planV6],
  });
  store.write(
    east,
    "East files a version under Launch plan whose bundle names another artifact. Applying it would graft one document onto another's history.",
    { ...grafted.body, artifact: plan },
    grafted.preimage,
    "names-local-artifact-as-foreign",
  );
  publishComment(
    east,
    "East's comment names a slot of North that nobody wrote. It waits for that slot, and in this store the wait never ends.",
    [],
    {
      kind: "comment",
      commentId: ids.waitingComment,
      anchor: { kind: "block", blockId: "status" },
      author: person,
      body: "Waiting on North.",
      createdAt: "2026-10-14T08:30:00.000Z",
    },
    {
      refusal: "sequence-gap",
      unwritten: [{ instanceId: north.instanceId, sequence: UNWRITTEN_SEQUENCE }],
    },
  );
  publishComment(
    east,
    "East's next comment names no slot. It waits all the same: an earlier entry of its writer is listed and has not applied.",
    [],
    {
      kind: "comment",
      commentId: ids.heldBackComment,
      anchor: { kind: "block", blockId: "status" },
      author: person,
      body: "Held back.",
      createdAt: "2026-10-14T08:40:00.000Z",
    },
    { refusal: "sequence-gap" },
  );
  store.write(
    south,
    "South revokes West with an earlier cut and no `kept`. South is beside West in the tree, not above it, so the record is valid and changes nothing.",
    { kind: "revocation", subject: west.instanceId, cut: 0 },
  );
  store.write(
    south,
    "South leaves, naming the founder it pinned. Its cut is just before this record, and East, which it approved before, stays.",
    { kind: "replica-left", founder: north.instanceId },
  );

  // Records that are valid and change nothing for a reader that pinned North.
  store.write(
    north,
    "North approves Stray. Stray never accepts, so the approval is valid and changes nothing.",
    {
      kind: "join-approved",
      subject: stray.instanceId,
      subjectKey: stray.publicKey,
      subjectName: stray.name,
    },
  );
  const strayFounding = store.write(
    stray,
    "Another founder's record in the same store. Valid, and inert to a reader that pinned North.",
    { kind: "replica-founded" },
  );
  publishVersion({
    writer: stray,
    about:
      "A valid entry from a computer that is not a member. It does not count. The document declares the first artifact schema version.",
    document: elsewhereV1,
    origin: stray,
    projectName: "Elsewhere",
    parents: [],
  });

  // Entries with two things wrong, from writers whose slots nobody waits on.
  // The checks run in one order and the first that fails is the refusal, so
  // each of these says which of two checks comes first.
  publishComment(
    west,
    "West, past its cut, writes a comment that holds the path of a file. The share filter is the first check, so the entry is refused for its text, which is final, and not for its writer's standing.",
    [],
    {
      kind: "comment",
      commentId: ids.westUnsafeComment,
      anchor: { kind: "block", blockId: "summary" },
      author: person,
      body: "West's copy is in /Users/sample/west/plan.md.",
      createdAt: "2026-10-15T08:20:00.000Z",
    },
    { refusal: "unsafe-content" },
  );
  const guestUnhashed = versionBody({
    document: guestNotes,
    origin: guest,
    projectName: "Elsewhere",
    parents: [],
  });
  store.write(
    guest,
    "Guest, which is not admitted, publishes a version whose content hash is taken over its bundle written on one line. The hash is weighed before the writer, so the entry is refused for its hash, which is final.",
    {
      ...guestUnhashed.body,
      contentHash: sha256Hex(JSON.stringify(bundleOf(guestNotes, guest))),
    },
    guestUnhashed.preimage,
    "hash-mismatch",
  );
  const strayGrafted = versionBody({
    document: strayGraft,
    origin: stray,
    projectName: "Elsewhere",
    parents: [ids.elsewhereV1],
  });
  store.write(
    stray,
    "Stray files a version under its artifact whose bundle names another. The writer is weighed before that, so the entry is refused because Stray is not a member, which settles nothing: a reader meets it again on every pull.",
    {
      ...strayGrafted.body,
      artifact: { canvasId: ids.elsewhere, hostId: stray.instanceId, projectName: "Elsewhere" },
    },
    strayGrafted.preimage,
  );
  const eastUnhashed = {
    kind: "comment",
    commentId: ids.eastUnhashedComment,
    anchor: { kind: "block", blockId: "status" },
    author: person,
    body: "Hashed on one line.",
    createdAt: "2026-10-15T08:50:00.000Z",
  };
  const eastUnhashedPreimage = replicaCommentContentPreimage(
    decodeReplicaCommentChange(eastUnhashed),
  );
  store.write(
    east,
    "East's next comment carries a content hash taken over its change written on one line. The hash is weighed before the wait for East's two earlier entries, so this one is refused for its hash, which is final, while they still wait.",
    {
      kind: "canvas-comment",
      artifact: plan,
      after: [],
      contentHash: sha256Hex(JSON.stringify(decodeReplicaCommentChange(eastUnhashed))),
      change: eastUnhashed,
    },
    eastUnhashedPreimage,
    "hash-mismatch",
  );

  // A second artifact of North's, which is deleted and then revised.
  publishVersion({
    writer: north,
    about:
      "North publishes a second artifact, Release checklist. Its version id is the one West's artifact uses for its first version: a version id is held for each artifact apart, so nothing clashes.",
    document: checklistV1,
    origin: north,
    projectName: "Launch",
    parents: [],
  });
  publishVersion({
    writer: north,
    about:
      "North deletes it: a tombstone over its one head, carrying that version's bundle. Until the next entry the artifact is deleted.",
    document: checklistV1,
    origin: north,
    projectName: "Launch",
    parents: [ids.checklistV1],
    kind: "artifact-tombstone",
  });
  publishVersion({
    writer: north,
    about:
      "North publishes a version over the deleted one. The deletion stays beside it, and an artifact with a version head is not deleted: it is current, with two heads listed. The header carries another title than the document, which no host writes and every reader takes; a library shows the document's.",
    document: checklistV2,
    origin: north,
    projectName: "Launch",
    parents: [ids.checklistV1],
  });

  // What a named slot holds decides whether a change waits for it.
  publishComment(
    north,
    "North's comment names a slot of Guest and one of Stray, neither of which is admitted. Both slots hold membership records, which every reader holds whoever wrote them, so both are settled and the comment applies.",
    [requestOf(guest), strayFounding],
    {
      kind: "comment",
      commentId: ids.settledComment,
      anchor: { kind: "block", blockId: "status" },
      author: person,
      body: "Nothing to wait for.",
      createdAt: "2026-10-15T09:00:00.000Z",
    },
  );
  publishComment(
    north,
    "North's next comment names Guest's comment. Guest is not admitted, so no reader applies that entry or settles its slot, and North's comment waits for it without end. West's slot, which East named, held nothing back: it does not count for an admitted writer.",
    [guestComment],
    {
      kind: "comment",
      commentId: ids.unsettledComment,
      anchor: { kind: "block", blockId: "status" },
      author: person,
      body: "Waiting on Guest.",
      createdAt: "2026-10-15T09:10:00.000Z",
    },
    { refusal: "sequence-gap" },
  );

  const written = store.written;
  const held: ReplicaHeldRecord[] = written.flatMap((file) =>
    isReplicaMembershipEntry(file.entry) ? [{ entry: file.entry, hash: sha256Hex(file.text) }] : [],
  );
  const derived = deriveReplicaMembership(north.instanceId, held);
  const nameOf = (instanceId: unknown): string =>
    computers.find((computer) => String(computer.instanceId) === String(instanceId))?.name ??
    String(instanceId);
  const refused = refusedFiles({ north, stray, west, squattedSequence, written });

  const files: ArtifactFormatVectorFile[] = written.flatMap((file) => [
    { key: file.key, text: file.text },
    { key: file.signatureKey, text: file.signature },
  ]);
  for (const file of refused) {
    if (!file.inStore) continue;
    // A file the store holds is plain text: the store lists texts only.
    if (!("text" in file.file) || file.signature === null || !("text" in file.signature)) {
      throw new Error(`The sample store cannot hold ${file.name} as text.`);
    }
    files.push({ key: file.key, text: file.file.text });
    files.push({ key: file.key.replace(/\.json$/, ".sig"), text: file.signature.text });
  }
  files.sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));

  const northId = String(north.instanceId);
  return {
    kit: ARTIFACT_FORMAT_VECTORS_KIT,
    formats: { bundle: ARTIFACT_BUNDLE_FORMAT, entry: REPLICA_ENTRY_FORMAT },
    canvasSchemaVersion: SAMPLE_CANVAS_SCHEMA_VERSION,
    keys: computers.map((computer, index) => ({
      name: computer.name,
      source: TEST_KEYS[index]?.source ?? "",
      seed: TEST_KEYS[index]?.seed ?? "",
      publicKey: computer.publicKey,
      fingerprint: sha256Hex(Buffer.from(computer.publicKey, "base64")),
      instanceId: String(computer.instanceId),
    })),
    store: files,
    entries: written.map((file) => ({
      key: file.key,
      writer: file.writer.name,
      sequence: file.entry.origin.sequence,
      kind: file.entry.kind,
      about: file.about,
      sha256: sha256Hex(file.text),
      signature: file.signature,
      ...(file.contentHashPreimage === undefined
        ? {}
        : {
            contentHashPreimage: file.contentHashPreimage,
            standing: standingOf(derived.nodes, file.entry),
          }),
      ...(file.refusal === undefined ? {} : { refusal: file.refusal }),
    })),
    joins: joined.flatMap(({ request, joiner, approver }) => {
      if (request.entry.kind !== "join-request") return [];
      const keys = {
        approver: { instanceId: approver.instanceId, publicKey: approver.publicKey },
        founder: { instanceId: north.instanceId, publicKey: north.publicKey },
      };
      return [
        {
          joiner: joiner.name,
          approver: approver.name,
          founder: north.name,
          preimage: buildReplicaJoinMatchingPreimage({
            joinRequest: {
              origin: { instanceId: joiner.instanceId, displayName: joiner.name },
              subject: joiner.instanceId,
              publicKey: joiner.publicKey,
            },
            ...keys,
          }),
          code: deriveReplicaJoinMatchingCode({ joinRequest: request.entry, ...keys }),
        },
      ];
    }),
    membership: {
      founder: north.name,
      computers: derived.nodes.map((node) => ({
        name: nameOf(node.instanceId),
        instanceId: String(node.instanceId),
        parent: node.parent === undefined ? null : nameOf(node.parent),
        admitted: node.admitted,
        cut: node.cut ?? null,
        kept:
          node.kept === undefined ? null : node.kept.map((run) => ({ from: run.from, to: run.to })),
        left: node.left,
      })),
    },
    artifacts: artifactsHeld(written, derived.nodes, nameOf),
    comments: threadsHeld(written, derived.nodes),
    answers: answersStanding(written, derived.nodes),
    mirroredBundle: mirroredBundle(),
    refused,
    ignoredKeys: [
      // Not under an instance id at all.
      "README.txt",
      ".octant-probe/0b6f3a52-9d0e-4c57-8a41-6f1d2e3c4b5a",
      // A sequence is a whole number from 1, written without a leading zero.
      `${northId}/0.json`,
      `${northId}/0999.json`,
      // Only a key that ends `.json` names a slot, in exactly that spelling,
      // and a signature with no entry beside it is nothing.
      `${northId}/998.json.tmp`,
      `${northId}/996.JSON`,
      `${northId}/995.sig`,
      // A slot sits directly under its writer's id.
      `${northId}/notes/997.json`,
      // Sixteen digits that are past the largest whole number a double holds exactly.
      `${northId}/9007199254740993.json`,
      // An instance id in a key is lowercase.
      `${northId.toUpperCase()}/994.json`,
    ],
    shareFilter: shareFilter(),
  };
}

/**
 * Texts for the share filter, each with the verdict the sample expects. They
 * are made to look like secrets and hold none: every one is a pattern's
 * shortest match, a published example, or a near miss.
 */
const SHARE_FILTER_CASES: ReadonlyArray<ArtifactFormatVectorShareCase> = [
  { text: "Launch plan", safe: true, about: "Plain words." },

  // Secrets: a shape anywhere in the text, with no boundary around it.
  { text: "sk-1234567890", safe: false, about: "`sk-` and ten characters." },
  { text: "sk-123456789", safe: true, about: "`sk-` and nine characters: one short." },
  {
    text: "task-1234567890",
    safe: false,
    about: "The same shape inside a longer word. No shape needs a boundary.",
  },
  { text: "sk-proj-abcdefghij", safe: false, about: "`sk-proj-` and ten characters." },
  {
    text: "sk-\u0430\u0431\u0432\u0433\u0434\u0435\u0436\u0437\u0438\u043a",
    safe: true,
    about: "`sk-` and ten Cyrillic letters. Only ASCII letters and digits count.",
  },
  { text: "ghp_abcdefghijklmnopqrst", safe: false, about: "`ghp_` and twenty characters." },
  {
    text: "ghp_abcdefghijklmnopqrs",
    safe: true,
    about: "`ghp_` and nineteen characters: one short.",
  },
  {
    text: "ghx_abcdefghijklmnopqrst",
    safe: true,
    about: "`gh`, a letter that is not one of `p`, `o`, `u`, `s`, `r`, and twenty characters.",
  },
  {
    text: "github_pat_abcdefghijklmnopqrst",
    safe: false,
    about: "`github_pat_` and twenty characters.",
  },
  {
    text: "AKIAIOSFODNN7EXAMPLE",
    safe: false,
    about: "`AKIA` and sixteen capitals and digits: the access key id of the AWS documentation.",
  },
  {
    text: "akiaiosfodnn7example",
    safe: false,
    about: "The same in lowercase. Letter case is ignored.",
  },
  { text: "AKIAIOSFODNN7EXAMPL", safe: true, about: "`AKIA` and fifteen characters: one short." },
  { text: "ASIAIOSFODNN7EXAMPLE", safe: false, about: "`ASIA` and sixteen capitals and digits." },
  { text: "Bearer abcdef123456", safe: false, about: "`Bearer`, a space, and twelve characters." },
  {
    text: "bearer\tabcdef123456",
    safe: false,
    about: "The same in lowercase with a tab. Any white space separates the two.",
  },
  { text: "Bearer abcdef12345", safe: true, about: "`Bearer` and eleven characters: one short." },
  { text: "Basic dXNlcjpw", safe: false, about: "`Basic`, a space, and eight characters." },
  {
    text: "Basic training",
    safe: false,
    about: "Two ordinary words of the same shape. The filter weighs shapes, not meanings.",
  },
  { text: "Basic steps", safe: true, about: "`Basic` and five characters: too few." },
  {
    text: "ba\u017fic training",
    safe: true,
    about:
      "The long s, U+017F, in the place of `s`. No character outside ASCII stands for an ASCII letter.",
  },
  { text: "xoxb-0123456789", safe: false, about: "`xoxb-` and ten characters." },
  {
    text: "xoxz-0123456789",
    safe: true,
    about: "`xox`, a letter that is not one of `b`, `a`, `p`, `r`, `s`, and ten characters.",
  },
  { text: "-----BEGIN PRIVATE KEY-----", safe: false, about: "The first line of a private key." },
  {
    text: "-----BEGIN RSA PRIVATE KEY-----",
    safe: false,
    about: "The same with a word between `BEGIN` and `PRIVATE KEY`.",
  },
  { text: "-----BEGIN PUBLIC KEY-----", safe: true, about: "The first line of a public key." },

  // File paths: one of four forms at the start of the text or after a lead character.
  {
    text: "/Users/north/notes.md",
    safe: false,
    about: "An absolute path at the start of the text.",
  },
  { text: "see /etc/hosts", safe: false, about: "A path of two parts after a space." },
  { text: "[notes](/docs/notes)", safe: false, about: "A path after `(`, as in a Markdown link." },
  { text: "/tmp", safe: true, about: "One part after the `/`: a path has two or more." },
  { text: "and/or", safe: true, about: "A `/` after a letter: nothing leads the path." },
  { text: "2026/10/12", safe: true, about: "Parts that do not begin with a `/`." },
  {
    text: "https://example.com/a/b/c",
    safe: true,
    about: "A path inside a URL, where no lead character stands before a `/`.",
  },
  { text: "../up", safe: false, about: "`..` and `/` at the start of the text." },
  { text: "see ..\\secrets", safe: false, about: "`..` and a backslash after a space." },
  { text: "wait...", safe: true, about: "Dots with no `/` or backslash after them." },
  { text: "a../b", safe: true, about: "`..` after a letter: nothing leads it." },
  { text: "C:\\Users\\north", safe: false, about: "A drive letter, `:`, and a backslash." },
  {
    text: "xC:\\temp",
    safe: true,
    about: "The same after a letter: nothing leads the drive letter.",
  },
  { text: "C: drive", safe: true, about: "A drive letter and `:` with no backslash." },
  {
    text: "file:///Users/north/notes.md",
    safe: false,
    about: "A `file:` address at the start of the text.",
  },
  { text: "FILE://host/share", safe: false, about: "The same in capitals with a host." },
  {
    text: "profile://settings",
    safe: true,
    about:
      "`file:` after letters: nothing leads it, and the address the run gives has another scheme.",
  },

  // URLs: the whole text and each run around a `://`.
  { text: "https://north:pw@example.com/", safe: false, about: "A user name and a password." },
  { text: "https://north@example.com/", safe: false, about: "A user name alone." },
  { text: "https://@example.com/", safe: true, about: "An empty user name." },
  { text: "https://example.com/@north", safe: true, about: "An `@` in the path." },
  { text: "https://example.com/?token=1", safe: false, about: "A parameter named `token`." },
  { text: "https://example.com/?TOKEN=1", safe: false, about: "The same name in capitals." },
  {
    text: "https://example.com/?tokens=1",
    safe: true,
    about: "A longer name. The whole name is compared.",
  },
  {
    text: "https://example.com/?a=token",
    safe: true,
    about: "The word as a value and not as a name.",
  },
  {
    text: "https://example.com/?a=1&key",
    safe: false,
    about: "A second parameter, with no value.",
  },
  {
    text: "https://example.com/?to%6Ben=1",
    safe: false,
    about: "The name with one letter percent-encoded.",
  },
  { text: "https://example.com/?api_key=1", safe: false, about: "`api_key`." },
  { text: "https://example.com/?api-key=1", safe: false, about: "`api-key`." },
  { text: "https://example.com/?apikey=1", safe: false, about: "`apikey`." },
  {
    text: "https://example.com/?api+key=1",
    safe: true,
    about: "`api+key`: the `+` is read as a space, and `api key` is no such name.",
  },
  {
    text: "https://example.com/?x-amz-signature=1",
    safe: false,
    about: "A parameter of a signed address.",
  },
  {
    text: "ftp://example.com/?sig=1",
    safe: false,
    about: "Another scheme. Every scheme is weighed alike.",
  },
  {
    text: "https://example.com/#access_token=abc",
    safe: false,
    about: "The parameter in the fragment.",
  },
  {
    text: "https://example.com/#a=1&token",
    safe: false,
    about: "A second parameter of the fragment, with no value.",
  },
  {
    text: "https://example.com/#token",
    safe: true,
    about: "A fragment with no `=` is not read for parameters.",
  },
  {
    text: "https://example.com/#?token=1",
    safe: false,
    about: "A fragment that begins with `?`, which is dropped.",
  },
  {
    text: "https://example.com/#/?token=1",
    safe: true,
    about: "A fragment whose first name is `/?token`.",
  },
  { text: "  https://example.com/?token=1  ", safe: false, about: "White space around the text." },
  {
    text: "see https://example.com/?a=1&token.",
    safe: false,
    about: "A run inside a sentence. The full stop at its end is dropped, and the name is `token`.",
  },
  {
    text: "see https://example.com/?a=1&token.x",
    safe: true,
    about: "The same with a letter after the full stop: the name is `token.x`.",
  },
  { text: "(https://example.com/?code=1)", safe: false, about: "A run inside brackets." },
  {
    text: "https://a.example/ https://b.example/?token=1",
    safe: false,
    about: "Two runs. The second fails.",
  },
  {
    text: "https://a.example/?next=https://b.example/?token=1",
    safe: true,
    about:
      "One run. The second `://` is inside it, and the one address has the one parameter `next`.",
  },
  {
    text: "note: see ?token=1",
    safe: false,
    about: "A whole text that begins with a scheme and a colon is a URL.",
  },
  {
    text: "Note 1: see ?token=1",
    safe: true,
    about: "A space before the colon: no scheme, so no URL.",
  },
  {
    text: "na\u00efve: see ?token=1",
    safe: true,
    about: "A letter outside ASCII before the colon: no scheme.",
  },
  {
    text: "http: see ?token=1",
    safe: true,
    about: "A scheme that needs a host, and no host to read.",
  },
  {
    text: "mailto:north@example.com?key=1",
    safe: false,
    about: "An address without `//`, with a parameter.",
  },
  {
    text: "mailto:north@example.com",
    safe: true,
    about: "The same without it. What stands before the `@` here is no user name.",
  },
  { text: "?token", safe: true, about: "A parameter and no URL." },
  {
    text: "file:/etc/hosts",
    safe: false,
    about: "A `file:` address with one `/`. No path form matches it, and the whole text is a URL.",
  },
  { text: "file:notes.md", safe: false, about: "The same with no `/` at all." },
  { text: "https://:secret@example.com/", safe: false, about: "A password and no user name." },
  {
    text: "\u2003note: see ?token=1",
    safe: false,
    about: "An em space, U+2003, before the text. White space at the ends is removed first.",
  },
  {
    text: "\u0001note: see ?token=1",
    safe: false,
    about: "U+0001 before the text. The URL Standard drops C0 controls and spaces at the ends.",
  },
  {
    text: "no\tte: see ?token=1",
    safe: false,
    about: "A tab inside the scheme. The standard drops every tab and line end before it reads.",
  },
  {
    text: "note: https://north@example.com/",
    safe: false,
    about: "The whole text is a URL and passes. The run inside it is read as well, and fails.",
  },

  // Runs: where one starts, where it ends, and what is dropped from its end.
  {
    text: "1https://north@example.com/",
    safe: false,
    about: "A digit before the scheme. The run starts at the first letter.",
  },
  {
    text: "1File://host/share",
    safe: false,
    about: "The same before a `file:` address whose first letter is a capital.",
  },
  {
    text: "a1file://host/share",
    safe: true,
    about: "A run reaches back over a digit: the scheme is `a1file` and not `file`.",
  },
  { text: "a+file://host/share", safe: true, about: "It reaches back over `+`." },
  { text: "a.file://host/share", safe: true, about: "Over `.`." },
  { text: "a-file://host/share", safe: true, about: "Over `-`." },
  { text: "Xfile://host/share", safe: true, about: "And over a capital." },
  {
    text: "://https://north@example.com/",
    safe: false,
    about: "A `://` with no letter before it starts no run, and the next one starts its own.",
  },
  {
    text: "see file:// here",
    safe: false,
    about: "A run with nothing after its `://`. `file://` alone is a `file:` URL.",
  },
  {
    text: "see https://a.example/ ?token=1",
    safe: true,
    about: "A run ends at white space, so the parameter is no part of the address.",
  },
  { text: 'see https://a.example/"?token=1', safe: true, about: 'A run ends at `"`.' },
  { text: "see https://a.example/'?token=1", safe: true, about: "At `'`." },
  { text: "see https://a.example/`?token=1", safe: true, about: "At a backtick." },
  { text: "see https://a.example/<?token=1", safe: true, about: "At `<`." },
  { text: "see https://a.example/>?token=1", safe: true, about: "And at `>`." },
  {
    text: "(see https://example.com/?a=1&token).",
    safe: false,
    about: "Every `)` and `.` at the end of a run is dropped, and not the last character alone.",
  },
  {
    text: "see https://example.com/?a=1&token;, then",
    safe: false,
    about: "So is every `,` and `;`.",
  },
  {
    text: "see https://example.com/?a=1&token]",
    safe: true,
    about: "A `]` at the end of a run stays: the name is `token]`.",
  },
  { text: "see https://example.com/?a=1&token:", safe: true, about: "So does `:`." },
  { text: "see https://example.com/?a=1&token!", safe: true, about: "So does `!`." },
  { text: "see https://example.com/?a=1&token?", safe: true, about: "And so does `?`." },
  {
    text: "https://a^b/https://north@example.com/",
    safe: true,
    about:
      "A run that is no URL, as `^` cannot stand in a host. The `://` inside it starts no run of its own.",
  },

  // Parameters: how a name is read.
  {
    text: "https://example.com/??token=1",
    safe: true,
    about: "Two `?`. The first begins the query, and the second is part of the name `?token`.",
  },
  {
    text: "https://example.com/?%EF%BB%BFtoken=1",
    safe: true,
    about: "A byte order mark, percent-encoded, before the name. It is kept as part of the name.",
  },
  {
    text: "https://example.com/?%FF=1",
    safe: true,
    about: "A byte that is not UTF-8. It is read as U+FFFD, and fails nothing.",
  },
  {
    text: "https://example.com/?%FF=1&token=2",
    safe: false,
    about: "The parameters after such a name are still read.",
  },
  {
    text: "https://example.com/?%zz=1",
    safe: true,
    about: "A `%` with no two hex digits after it stays as it is.",
  },
  {
    text: "https://example.com/?%zz=1&token=2",
    safe: false,
    about: "The parameters after such a name are still read.",
  },
  {
    text: "https://example.com/#token%3D1",
    safe: true,
    about: "A percent-encoded `=` in the fragment. Only a written `=` has a fragment read.",
  },
];

function shareFilter(): ArtifactFormatVectors["shareFilter"] {
  for (const row of SHARE_FILTER_CASES) {
    if (isCanvasShareSafeText(row.text) !== row.safe) {
      throw new Error(
        `The share filter no longer reads ${JSON.stringify(row.text)} as the sample says.`,
      );
    }
  }
  const pattern = (expression: RegExp): ArtifactFormatVectorPattern => ({
    source: expression.source,
    flags: expression.flags,
  });
  return {
    patterns: {
      secret: pattern(EXPORT_SECRET_VALUE_PATTERN),
      filePath: pattern(EXPORT_FILE_PATH_PATTERN),
      parameterName: pattern(EXPORT_SENSITIVE_QUERY_KEYS),
    },
    cases: SHARE_FILTER_CASES,
  };
}

/** The fingerprint of a sample question, as the host computes it when it admits an answer. */
function sampleQuestionFingerprint(questionId: string): string {
  const decoded = decodeCanvasBlock(decisions);
  const question =
    decoded.kind === "choice"
      ? decoded.questions.find((candidate) => candidate.id === questionId)
      : undefined;
  if (decoded.kind !== "choice" || question === undefined) {
    throw new Error(`The sample decision form holds no question ${questionId}.`);
  }
  return canvasChoiceQuestionFingerprint(question, decoded);
}

/**
 * How the import weighs an entry's writer at its slot: a computer that is not
 * admitted is unknown, and an admitted one counts at or before its cut, in
 * every slot its revocation kept.
 */
function standingOf(
  nodes: ReadonlyArray<ReplicaMembershipNode>,
  entry: ReplicaEntry,
): "member" | "revoked" | "unknown" {
  const node = nodes.find(
    (candidate) => String(candidate.instanceId) === String(entry.origin.instanceId),
  );
  if (node === undefined || !node.admitted) return "unknown";
  if (node.cut === undefined) return "member";
  const sequence = entry.origin.sequence;
  return sequence <= node.cut &&
    (node.kept === undefined || replicaRunsInclude(node.kept, sequence))
    ? "member"
    : "revoked";
}

/** The later of two header times first. A header time has one form, so text order is time order. */
function newestFirst(
  left: { readonly bundle: ArtifactBundle },
  right: { readonly bundle: ArtifactBundle },
): number {
  const [leftTime, rightTime] = [left.bundle.octant.createdAt, right.bundle.octant.createdAt];
  return leftTime < rightTime ? 1 : leftTime > rightTime ? -1 : 0;
}

/**
 * What a reader holds of each artifact once every entry that counts is in:
 * its versions, the heads the host's own policy finds among them, and the
 * version a library shows for it.
 */
function artifactsHeld(
  written: ReadonlyArray<Written>,
  nodes: ReadonlyArray<ReplicaMembershipNode>,
  nameOf: (instanceId: unknown) => string,
): ArtifactFormatVectorArtifact[] {
  const held = new Map<
    string,
    {
      origin: string;
      versions: (ReplicaKnownVersion & { readonly bundle: ArtifactBundle })[];
      tombstones: (ReplicaKnownTombstone & { readonly bundle: ArtifactBundle })[];
    }
  >();
  for (const file of written) {
    const entry = file.entry;
    if (entry.kind !== "artifact-version" && entry.kind !== "artifact-tombstone") continue;
    if (standingOf(nodes, entry) !== "member" || file.refusal !== undefined) continue;
    const canvasId = String(entry.artifact.canvasId);
    const artifact = held.get(canvasId) ?? {
      origin: nameOf(entry.artifact.hostId),
      versions: [],
      tombstones: [],
    };
    held.set(canvasId, artifact);
    const parentVersionIds = entry.parents.map((parent) => String(parent.versionId));
    if (entry.kind === "artifact-version") {
      artifact.versions.push({
        versionId: entry.bundle.octant.versionId,
        contentHash: entry.contentHash,
        parentVersionIds,
        bundle: entry.bundle,
      });
    } else {
      artifact.tombstones.push({
        contentHash: entry.contentHash,
        originInstanceId: entry.origin.instanceId,
        originSequence: entry.origin.sequence,
        parentVersionIds,
        bundle: entry.bundle,
      });
    }
  }
  return [...held].map(([canvasId, artifact]) => {
    const standing = replicaArtifactStanding(artifact);
    const [shown] =
      standing.status === "deleted"
        ? artifact.tombstones
            .filter((tombstone) =>
              standing.deletions.some(
                (deletion) =>
                  String(deletion.originInstanceId) === String(tombstone.originInstanceId) &&
                  deletion.originSequence === tombstone.originSequence,
              ),
            )
            .sort(newestFirst)
        : artifact.versions
            .filter((version) => standing.candidates.includes(String(version.versionId)))
            .sort(newestFirst);
    if (shown === undefined) throw new Error(`Nothing stands for the sample artifact ${canvasId}.`);
    return {
      canvasId,
      title: shown.bundle.definition.title,
      kind: artifactKindForBlocks(shown.bundle.definition.blocks),
      origin: artifact.origin,
      versions: artifact.versions.map((version) => String(version.versionId)),
      heads: replicaArtifactHeads(artifact).map((head) =>
        head.kind === "version"
          ? { kind: "version", versionId: String(head.versionId) }
          : {
              kind: "tombstone",
              writer: nameOf(head.originInstanceId),
              sequence: head.originSequence,
            },
      ),
      status: standing.status,
      shown: {
        versionId: String(shown.bundle.octant.versionId),
        createdAt: shown.bundle.octant.createdAt,
      },
    };
  });
}

/**
 * The comment threads a reader ends with: every change that counts, applied
 * in the order the story wrote them, which is an order every writer saw. A
 * comment is added once. A reply joins a comment that is held. The first
 * resolve of a comment stands. A deletion removes the comment and its
 * replies. A change about a comment that is not held changes nothing. The
 * host also bounds how many comments and replies it holds; the sample stays
 * far below both bounds.
 */
function threadsHeld(
  written: ReadonlyArray<Written>,
  nodes: ReadonlyArray<ReplicaMembershipNode>,
): ArtifactFormatVectorThread[] {
  let threads: ArtifactFormatVectorThread[] = [];
  for (const file of written) {
    const entry = file.entry;
    if (entry.kind !== "canvas-comment" || standingOf(nodes, entry) !== "member") continue;
    if (file.refusal !== undefined) continue;
    const { change } = entry;
    const canvasId = String(entry.artifact.canvasId);
    const commentId = String(change.commentId);
    const named = (thread: ArtifactFormatVectorThread) =>
      thread.canvasId === canvasId && thread.commentId === commentId;
    const isHeld = threads.some(named);
    switch (change.kind) {
      case "comment":
        if (isHeld) break;
        threads.push({
          canvasId,
          commentId,
          writer: file.writer.name,
          anchor: change.anchor,
          body: change.body,
          resolved: false,
          replies: [],
        });
        break;
      case "reply": {
        const replyId = String(change.replyId);
        const known = threads.some(
          (thread) =>
            thread.canvasId === canvasId &&
            thread.replies.some((reply) => reply.replyId === replyId),
        );
        if (!isHeld || known) break;
        threads = threads.map((thread) =>
          named(thread)
            ? {
                ...thread,
                replies: [
                  ...thread.replies,
                  { replyId, writer: file.writer.name, body: change.body },
                ],
              }
            : thread,
        );
        break;
      }
      case "resolve":
        threads = threads.map((thread) => (named(thread) ? { ...thread, resolved: true } : thread));
        break;
      case "tombstone":
        threads = threads.filter((thread) => !named(thread));
        break;
    }
  }
  return threads;
}

/**
 * The change that stands for each question once every change that counts is
 * in, as the host's own policy settles it: a change another writer had seen
 * is behind that writer's change, and among changes nobody had seen the
 * latest time stands, then the later instance id, then the later sequence.
 */
function answersStanding(
  written: ReadonlyArray<Written>,
  nodes: ReadonlyArray<ReplicaMembershipNode>,
): ArtifactFormatVectorAnswer[] {
  const questions = new Map<
    string,
    {
      readonly canvasId: string;
      readonly blockId: string;
      readonly questionId: string;
      readonly records: (ReplicaChoiceAnswerRecord & { readonly writer: string })[];
    }
  >();
  for (const file of written) {
    const entry = file.entry;
    if (entry.kind !== "canvas-choice-answer" || standingOf(nodes, entry) !== "member") continue;
    if (file.refusal !== undefined) continue;
    const target = entry.change.kind === "set" ? entry.change.answer : entry.change;
    const canvasId = String(entry.artifact.canvasId);
    const blockId = String(target.blockId);
    const key = [canvasId, blockId, target.questionId].join("\n");
    const question = questions.get(key) ?? {
      canvasId,
      blockId,
      questionId: target.questionId,
      records: [],
    };
    questions.set(key, question);
    question.records.push({
      instanceId: entry.origin.instanceId,
      sequence: entry.origin.sequence,
      after: entry.after,
      change: entry.change,
      writer: file.writer.name,
    });
  }
  return [...questions.values()].map(({ records, ...question }) => {
    const standing = resolveReplicaChoiceAnswer(records);
    const record = records.find((candidate) => candidate === standing);
    if (record === undefined || record.sequence === undefined) {
      throw new Error(`Nothing stands for the sample question ${question.questionId}.`);
    }
    return {
      ...question,
      writer: record.writer,
      sequence: record.sequence,
      answer: record.change.kind === "set" ? record.change.answer : null,
    };
  });
}

/**
 * The file the artifact mirror writes for the first version. The mirror is
 * not a store: there is no signature, and the header's host is `local`.
 */
function mirroredBundle(): ArtifactFormatVectors["mirroredBundle"] {
  const version = decodeCanvasVersion({
    schemaVersion: SAMPLE_CANVAS_SCHEMA_VERSION,
    canvasId: planV1.canvasId,
    versionId: planV1.versionId,
    sequence: planV1.sequence,
    definition: definitionOf(planV1),
    createdBy: planV1.actor,
    createdAt: planV1.createdAt,
  });
  const text = buildArtifactBundle(version).bundle;
  const paths = artifactBundlePaths(
    { canvasId: planV1.canvasId, title: planV1.title, mode: "work", projectName: "Launch" },
    { kind: "global-folder", canonicalRoot: "/" },
  );
  if (paths === undefined) throw new Error("The sample mirror destination writes files.");
  return { path: paths.bundle, text, sha256: sha256Hex(text) };
}

/**
 * Files that are not records, each with the verdict its fault earns. Most
 * start from a revocation that is valid at any sequence and changes nothing
 * for a reader that pinned North, so only the stated fault separates each
 * from a record.
 */
function refusedFiles(input: {
  readonly north: Computer;
  readonly stray: Computer;
  readonly west: Computer;
  readonly squattedSequence: number;
  readonly written: ReadonlyArray<Written>;
}): ArtifactFormatVectorRefusal[] {
  const { north, stray, west } = input;
  const founded = input.written.find((file) => file.writer === north);
  const strayFounded = input.written.find((file) => file.writer === stray);
  if (founded === undefined || strayFounded === undefined) {
    throw new Error("The sample store holds both founding records.");
  }
  const northKey = (sequence: number) =>
    replicaEntryRelativePaths(north.instanceId, sequence).entry;
  const inert = { kind: "revocation", subject: stray.instanceId, cut: 0 };
  const canonical = (sequence: number, displayName?: string) =>
    entryText(north, sequence, inert, displayName).text;
  const rewritten = (
    sequence: number,
    rewrite: (body: Record<string, unknown>) => string,
  ): string => rewrite(JSON.parse(canonical(sequence)) as Record<string, unknown>);
  const pretty = (body: unknown) => `${JSON.stringify(body, null, 2)}\n`;
  /** One exact replacement in the canonical text; the sample is wrong if it finds nothing. */
  const respelled = (text: string, from: string, to: string): string => {
    if (!text.includes(from)) throw new Error(`The sample text does not hold ${from}.`);
    return text.replace(from, to);
  };
  /**
   * A base64 text with one of the unused bits of its last character set. A
   * lenient decoder reads the same bytes from both texts.
   */
  const withSpareBit = (text: string): string => {
    const last = text.replace(/=+$/, "").length - 1;
    const spare = `${text.slice(0, last)}${String.fromCharCode(text.charCodeAt(last) + 1)}${text.slice(last + 1)}`;
    if (!Buffer.from(spare, "base64").equals(Buffer.from(text, "base64"))) {
      throw new Error("The respelled text no longer decodes to the same bytes.");
    }
    return spare;
  };
  const plain = (text: string): ArtifactFormatVectorBytes => ({ text });
  const exact = (bytes: Uint8Array): ArtifactFormatVectorBytes => ({
    base64: Buffer.from(bytes).toString("base64"),
  });
  const signedByNorth = (text: string) => ({
    file: plain(text),
    signature: plain(signatureOf(north, text)),
  });
  const bytesSignedByNorth = (bytes: Uint8Array) => ({
    file: exact(bytes),
    signature: plain(sign(null, bytes, north.privateKey).toString("base64")),
  });
  const byteOrderMark = Uint8Array.of(0xef, 0xbb, 0xbf);
  /** A record of whoever holds `publicKey`, filed under that key's own id: its first one unless told otherwise. */
  const recordUnder = (publicKey: string, displayName: string, sequence = 1, cut = 0) => {
    const instanceId = replicaInstanceIdOf(publicKey) as ReplicaInstanceId;
    const text = encodeReplicaEntry(
      decodeReplicaEntry({
        format: REPLICA_ENTRY_FORMAT,
        origin: { instanceId, displayName, sequence, publicKey },
        ...inert,
        cut,
      }),
    );
    return { key: replicaEntryRelativePaths(instanceId, sequence).entry, text };
  };
  const keyTextOf = (keyBytes: Uint8Array): string =>
    Buffer.concat([ED25519_SPKI_PREFIX, keyBytes]).toString("base64");
  const signatureTextOf = (firstHalf: Uint8Array, secondHalf: bigint): string =>
    Buffer.concat([firstHalf, ed25519Bytes(secondHalf)]).toString("base64");

  const northKeyBytes = Buffer.from(north.publicKey, "base64").subarray(
    ED25519_SPKI_PREFIX.byteLength,
  );
  // A library that drops the declared spare bit reads North's key only when
  // that bit is already clear, which holds for this published key.
  if (((northKeyBytes[31] ?? 1) & 1) !== 0) {
    throw new Error("The sample key ends in a set bit, so no library reads it with a spare bit.");
  }
  const declared = recordUnder(
    Buffer.concat([ED25519_SPKI_PREFIX_WITH_A_SPARE_BIT, northKeyBytes]).toString("base64"),
    "North",
  );

  // The arithmetic the edge files are built with gives North's own key from
  // its published seed, or nothing below means what it says.
  const northSecret = ed25519Secret(Buffer.from(north.seed, "hex"));
  const northPoint = ed25519DecodeLeniently(northKeyBytes);
  if (
    northPoint === undefined ||
    !ed25519Encode(ed25519Times(northSecret.scalar, ED25519_BASE)).equals(northKeyBytes)
  ) {
    throw new Error("The sample arithmetic does not give North's key from its seed.");
  }
  /**
   * A record under a key nobody holds a secret for, with a signature the
   * plain equation holds for. The second half is a small number and the first
   * half is that multiple of the base point less a multiple of the key: a key
   * of small order has at most eight multiples, so a few tries find the one
   * the entry's own challenge calls for. The first half is not of small
   * order, so the key alone separates the file from a record.
   */
  const underKeyWithoutSecret = (keyBytes: Uint8Array, displayName: string) => {
    const point = ed25519DecodeLeniently(keyBytes);
    if (point === undefined) throw new Error("The sample key names no point of the curve.");
    const record = recordUnder(keyTextOf(keyBytes), displayName);
    const message = Buffer.from(record.text, "utf8");
    for (let second = 1n; second <= 64n; second += 1n) {
      const multiple = ed25519Times(second, ED25519_BASE);
      for (let share = 0n; share < 8n; share += 1n) {
        const firstHalf = ed25519Encode(
          ed25519Add(multiple, ed25519Negate(ed25519Times(share, point))),
        );
        const signature = Buffer.concat([firstHalf, ed25519Bytes(second)]);
        if (ed25519EquationHolds({ keyBytes, message, signature })) {
          return { ...record, signature: signature.toString("base64") };
        }
      }
    }
    throw new Error("No signature holds under the sample key of small order.");
  };
  const keysOfSmallOrder = ED25519_SMALL_ORDER_KEYS.map(({ name, hex, what }) => {
    const record = underKeyWithoutSecret(Buffer.from(hex, "hex"), "Nobody");
    return {
      name,
      about: `A canonical entry under the id of a key that is ${what}, with a signature the equation holds for. Nobody holds a secret for such a key, and anybody can sign under it. A library that takes the key verifies the signature, and a reader does not: a key of small order signs nothing.`,
      key: record.key,
      file: plain(record.text),
      signature: plain(record.signature),
      verdict: "bad-signature",
      inStore: false,
    } satisfies ArtifactFormatVectorRefusal;
  });
  const aboveThePrime = underKeyWithoutSecret(ED25519_FIELD_PRIME_PLUS_ONE, "Nobody");

  // A key with a part of small order: North's point plus a point of order
  // eight. It is not itself of small order, so a reader takes it as a key,
  // and only North's secret signs under it. Two signatures under it sit where
  // libraries part ways.
  const orderEight = ed25519DecodeLeniently(Buffer.from(ED25519_SMALL_ORDER_KEYS[6].hex, "hex"));
  if (orderEight === undefined) throw new Error("The sample point of order eight is on the curve.");
  const mixedKeyBytes = ed25519Encode(ed25519Add(northPoint, orderEight));
  const underMixedKey = <Built>(
    sequence: number,
    build: (message: Buffer) => Built | undefined,
  ): { readonly key: string; readonly text: string; readonly built: Built } => {
    // The challenge decides whether a construction works for one text, so
    // the cut is the first that gives a text it works for.
    for (let cut = 0; cut < 64; cut += 1) {
      const record = recordUnder(keyTextOf(mixedKeyBytes), "Mixed", sequence, cut);
      const built = build(Buffer.from(record.text, "utf8"));
      if (built !== undefined) return { ...record, built };
    }
    throw new Error("No sample text works under the key with a part of small order.");
  };
  /** A signature that holds once both sides are multiplied by eight, and not before. */
  const cofactorOnly = underMixedKey(1, (message) => {
    const nonce = ed25519Nonce(northSecret.prefix, message);
    const firstHalf = ed25519Encode(ed25519Times(nonce, ED25519_BASE));
    const challenge = ed25519Challenge(firstHalf, mixedKeyBytes, message);
    const signature = Buffer.from(
      signatureTextOf(firstHalf, ed25519Scalar(nonce + challenge * northSecret.scalar)),
      "base64",
    );
    const holds = (cofactored: boolean) =>
      ed25519EquationHolds({ keyBytes: mixedKeyBytes, message, signature, cofactored });
    return holds(true) && !holds(false) ? signature.toString("base64") : undefined;
  });
  /** A signature the plain equation holds for, whose first half is a point of small order that is not the neutral point. */
  const smallFirstHalf = underMixedKey(2, (message) => {
    for (let share = 1n; share < 8n; share += 1n) {
      const firstHalf = ed25519Encode(ed25519Times(share, orderEight));
      const challenge = ed25519Challenge(firstHalf, mixedKeyBytes, message);
      const signature = Buffer.from(
        signatureTextOf(firstHalf, ed25519Scalar(challenge * northSecret.scalar)),
        "base64",
      );
      if (ed25519EquationHolds({ keyBytes: mixedKeyBytes, message, signature })) {
        return signature.toString("base64");
      }
    }
    return undefined;
  });
  /** North's own signature of a text with a first half North chose: the equation holds for it. */
  const withFirstHalf = (text: string, firstHalf: Uint8Array): string => {
    const message = Buffer.from(text, "utf8");
    const challenge = ed25519Challenge(firstHalf, northKeyBytes, message);
    const signature = signatureTextOf(firstHalf, ed25519Scalar(challenge * northSecret.scalar));
    if (
      !ed25519EquationHolds({
        keyBytes: northKeyBytes,
        message,
        signature: Buffer.from(signature, "base64"),
      })
    ) {
      throw new Error("The sample signature does not satisfy the equation.");
    }
    return signature;
  };
  const neutralWithTopBit = Buffer.from(ED25519_NEUTRAL_POINT);
  neutralWithTopBit[31] = 0x80;

  /** A comment on Launch plan by North, as an entry's keys after its head. */
  const commentBody = (anchor: Record<string, unknown>) => {
    const change = {
      kind: "comment",
      commentId: ids.refusedComment,
      anchor,
      author: person,
      body: "These parts disagree.",
      createdAt: "2026-10-15T08:00:00.000Z",
    };
    return {
      kind: "canvas-comment",
      artifact: { canvasId: ids.plan, hostId: north.instanceId, projectName: "Launch" },
      after: [],
      contentHash: sha256Hex(replicaCommentContentPreimage(decodeReplicaCommentChange(change))),
      change,
    };
  };
  const twoParts = {
    kind: "parts",
    blockId: "summary",
    parts: [
      { kind: "block", blockId: "summary" },
      { kind: "row", blockId: "owners", rowId: "notes" },
    ],
  };
  /**
   * A comment entry whose anchor was changed after it was written, with the
   * content hash taken over the change as it then reads, so the anchor alone
   * separates the file from a record.
   */
  const withAnchor = (at: number, anchor: Record<string, unknown>): string => {
    const entry = JSON.parse(entryText(north, at, commentBody(twoParts)).text) as {
      contentHash: string;
      change: { anchor: unknown };
    };
    entry.change.anchor = anchor;
    entry.contentHash = sha256Hex(pretty(entry.change));
    return pretty(entry);
  };

  /**
   * A file at the first slot of a computer nobody else names. Every computer
   * of the story has a record in its first slot, so these get keys of their
   * own, each from a seed that is the SHA-256 of a label and so as public as
   * the others. The text is the canonical one for sequence 2 with the
   * sequence rewritten, so only the sequence separates the file from a record.
   */
  const firstSlot = (
    name: string,
    about: string,
    body: Record<string, unknown>,
  ): ArtifactFormatVectorRefusal => {
    const spare = computerFrom({
      name: "Spare",
      seed: sha256Hex(`octant artifact format sample key: ${name}`),
    });
    const text = respelled(entryText(spare, 2, body).text, '"sequence": 2,\n', '"sequence": 1,\n');
    return {
      name,
      about,
      key: replicaEntryRelativePaths(spare.instanceId, 1).entry,
      file: plain(text),
      signature: plain(signatureOf(spare, text)),
      verdict: "unreadable",
      inStore: false,
    };
  };

  let sequence = 900;
  const refusal = (
    name: string,
    about: string,
    verdict: ArtifactFormatVectorRefusal["verdict"],
    build: (sequence: number) => {
      readonly file: ArtifactFormatVectorBytes;
      readonly signature: ArtifactFormatVectorBytes | null;
    },
  ): ArtifactFormatVectorRefusal => {
    sequence += 1;
    return { name, about, key: northKey(sequence), ...build(sequence), verdict, inStore: false };
  };

  return [
    // The path.
    {
      name: "another-writers-file-in-a-slot",
      about:
        "Stray's founding record, text and signature unchanged, in a slot of West. It is in the sample store: this is the slot West found taken.",
      key: replicaEntryRelativePaths(west.instanceId, input.squattedSequence).entry,
      file: plain(strayFounded.text),
      signature: plain(strayFounded.signature),
      verdict: "path-mismatch",
      inStore: true,
    },
    refusal(
      "wrong-sequence",
      "North's founding record, text and signature unchanged, at another of North's sequences.",
      "path-mismatch",
      () => ({ file: plain(founded.text), signature: plain(founded.signature) }),
    ),
    refusal(
      "origin-id-in-capitals",
      "The canonical text with North's id written in capitals in its origin, signed by North over those bytes. An id is compared as text, and the key the file sits at is lowercase.",
      "path-mismatch",
      (at) =>
        signedByNorth(
          respelled(
            canonical(at),
            `"instanceId": "${String(north.instanceId)}"`,
            `"instanceId": "${String(north.instanceId).toUpperCase()}"`,
          ),
        ),
    ),
    refusal(
      "misfiled-without-signature",
      "Two faults: a canonical entry at a sequence that is not the one it carries, with no signature file. The path is weighed before the signature, so the verdict is the path's.",
      "path-mismatch",
      (at) => ({ file: plain(canonical(at + 1000)), signature: null }),
    ),

    // The text.
    refusal(
      "not-json",
      "Text that is not JSON, signed by North over those bytes.",
      "unreadable",
      () => signedByNorth("octant\n"),
    ),
    refusal(
      "compact-json",
      "A valid entry on one line, signed by North over those bytes. It is not the canonical text.",
      "unreadable",
      (at) => signedByNorth(rewritten(at, (body) => JSON.stringify(body))),
    ),
    refusal(
      "reordered-keys",
      "A valid entry with `kind` before `format`, signed by North over those bytes.",
      "unreadable",
      (at) =>
        signedByNorth(
          rewritten(at, ({ format, kind, ...rest }) => pretty({ kind, format, ...rest })),
        ),
    ),
    refusal(
      "no-final-line-feed",
      "The canonical text without its final line feed, signed by North over those bytes.",
      "unreadable",
      (at) => signedByNorth(canonical(at).slice(0, -1)),
    ),
    refusal(
      "carriage-returns",
      "The canonical text with CR LF line ends, signed by North over those bytes.",
      "unreadable",
      (at) => signedByNorth(canonical(at).replaceAll("\n", "\r\n")),
    ),
    refusal(
      "four-space-indent",
      "A valid entry indented by four spaces, signed by North over those bytes.",
      "unreadable",
      (at) => signedByNorth(rewritten(at, (body) => `${JSON.stringify(body, null, 4)}\n`)),
    ),
    refusal(
      "byte-order-mark",
      "The canonical text with a UTF-8 byte-order mark in front, signed by North over those bytes.",
      "unreadable",
      (at) =>
        bytesSignedByNorth(Buffer.concat([byteOrderMark, Buffer.from(canonical(at), "utf8")])),
    ),
    refusal(
      "invalid-utf-8",
      "A canonical entry whose writer name ends in U+FFFD, with the one byte FF where that character's three bytes belong, signed by North over those bytes. A lenient decoder reads the same text from both.",
      "unreadable",
      (at) => {
        const bytes = Buffer.from(canonical(at, "North \ufffd"), "utf8");
        const replacement = Buffer.from("\ufffd", "utf8");
        const index = bytes.indexOf(replacement);
        if (index < 0) throw new Error("The sample text does not hold U+FFFD.");
        return bytesSignedByNorth(
          Buffer.concat([
            bytes.subarray(0, index),
            Uint8Array.of(0xff),
            bytes.subarray(index + replacement.byteLength),
          ]),
        );
      },
    ),
    refusal(
      "escaped-solidus",
      "The canonical text with each `/` of the public key written `\\/`, as some encoders do, signed by North over those bytes.",
      "unreadable",
      (at) =>
        signedByNorth(
          respelled(canonical(at), north.publicKey, north.publicKey.replaceAll("/", "\\/")),
        ),
    ),
    refusal(
      "escaped-letter",
      "A canonical entry whose writer name is `Café Mac`, with the `é` written `\\u00e9`, as an encoder that writes only ASCII does, signed by North over those bytes.",
      "unreadable",
      (at) => signedByNorth(respelled(canonical(at, "Café Mac"), "é", "\\u00e9")),
    ),
    refusal(
      "number-with-a-fraction",
      "The canonical text with the cut written `0.0`, signed by North over those bytes. A number has one text.",
      "unreadable",
      (at) => signedByNorth(respelled(canonical(at), '"cut": 0\n', '"cut": 0.0\n')),
    ),
    refusal(
      "number-in-exponent-form",
      "A canonical revocation whose cut of 1000 is written `1e3`, signed by North over those bytes.",
      "unreadable",
      (at) =>
        signedByNorth(
          respelled(
            entryText(north, at, { ...inert, cut: 1000 }).text,
            '"cut": 1000\n',
            '"cut": 1e3\n',
          ),
        ),
    ),
    refusal(
      "negative-zero",
      "The canonical text with the cut written `-0`, signed by North over those bytes. Zero has no sign in a file.",
      "unreadable",
      (at) => signedByNorth(respelled(canonical(at), '"cut": 0\n', '"cut": -0\n')),
    ),
    refusal(
      "whole-number-name-out-of-place",
      "The third version of Launch plan again, with `size` written before the whole-number names of one map, signed by North over those bytes. The text decodes to the same entry and is not that entry's text.",
      "unreadable",
      (at) => {
        const { body } = versionBody({
          document: planV3,
          origin: north,
          projectName: "Launch",
          parents: [ids.planV1],
        });
        const lines = entryText(north, at, body).text.split("\n");
        const first = lines.findIndex((line) => line.trim() === '"2025": 1,');
        const moved = lines[first + 3];
        if (first < 0 || moved?.trim() !== '"size": 3,') {
          throw new Error("The sample map is not laid out as this vector expects.");
        }
        lines.splice(first + 3, 1);
        lines.splice(first, 0, moved);
        return signedByNorth(lines.join("\n"));
      },
    ),
    refusal(
      "null-for-an-absent-field",
      "A valid entry with `kept` written `null` and not left out, signed by North over those bytes.",
      "unreadable",
      (at) => signedByNorth(rewritten(at, (body) => pretty({ ...body, kept: null }))),
    ),
    refusal(
      "duplicate-key",
      "The canonical text with its `kind` line written twice, signed by North over those bytes.",
      "unreadable",
      (at) =>
        signedByNorth(
          respelled(
            canonical(at),
            '  "kind": "revocation",\n',
            '  "kind": "revocation",\n  "kind": "revocation",\n',
          ),
        ),
    ),
    refusal(
      "extra-field",
      "A field this format does not define, signed by North over those bytes.",
      "unreadable",
      (at) => signedByNorth(rewritten(at, (body) => pretty({ ...body, note: "extra" }))),
    ),
    refusal(
      "unknown-kind",
      "A kind this format does not define, signed by North over those bytes.",
      "unreadable",
      (at) => signedByNorth(rewritten(at, (body) => pretty({ ...body, kind: "replica-renamed" }))),
    ),
    refusal(
      "older-format",
      "Entry format 1, signed by North over those bytes. A format a reader does not know fails closed.",
      "unreadable",
      (at) =>
        signedByNorth(
          rewritten(at, (body) => pretty({ ...body, format: "octant.replica-entry/1" })),
        ),
    ),
    refusal(
      "kind-at-the-wrong-sequence",
      "A founding record at a sequence that is not 1, signed by North over those bytes. A founding record sits only at its writer's sequence 1.",
      "unreadable",
      (at) =>
        signedByNorth(
          rewritten(at, ({ format, origin }) =>
            pretty({ format, kind: "replica-founded", origin }),
          ),
        ),
    ),
    refusal(
      "join-request-after-the-first-sequence",
      "A join request at a sequence that is not 1, signed by North over those bytes. A join request sits only at its writer's sequence 1.",
      "unreadable",
      (at) =>
        signedByNorth(
          respelled(
            entryText(north, 1, { kind: "join-request", requestedAt: 0 }).text,
            '"sequence": 1,\n',
            `"sequence": ${String(at)},\n`,
          ),
        ),
    ),
    firstSlot(
      "acceptance-at-the-first-sequence",
      "An acceptance at its writer's sequence 1, under a key made for this file and signed with it. A computer's first record is a founding record or a join request, so an acceptance sits at sequence 2 or later.",
      {
        kind: "join-accepted",
        approver: stray.instanceId,
        approvalSequence: 1,
        approvalHash: sha256Hex(strayFounded.text),
        founder: north.instanceId,
      },
    ),
    firstSlot(
      "leaving-record-at-the-first-sequence",
      "A leaving record at its writer's sequence 1, under a key made for this file and signed with it. A leaving record sits at sequence 2 or later.",
      { kind: "replica-left", founder: north.instanceId },
    ),
    refusal(
      "definition-declaring-a-later-version",
      `An entry whose document and block declare artifact schema version ${String(UNKNOWN_CANVAS_SCHEMA_VERSION)}, which no reader knows. It is laid out as every entry is, its content hash is taken over its bundle as written, and North signed those bytes. A reader cannot check a document from a later build, so it does not take the entry.`,
      "unreadable",
      (at) => {
        const { body } = versionBody({
          document: laterNotes,
          origin: north,
          projectName: "Launch",
          parents: [],
        });
        const entry = JSON.parse(entryText(north, at, body).text) as {
          contentHash: string;
          bundle: { definition: { schemaVersion: number; blocks: { schemaVersion: number }[] } };
        };
        entry.bundle.definition.schemaVersion = UNKNOWN_CANVAS_SCHEMA_VERSION;
        for (const held of entry.bundle.definition.blocks) {
          held.schemaVersion = UNKNOWN_CANVAS_SCHEMA_VERSION;
        }
        entry.contentHash = sha256Hex(pretty(entry.bundle));
        return signedByNorth(pretty(entry));
      },
    ),
    refusal(
      "key-text-with-spare-bits",
      "The canonical text with one of the two unused bits of the public key's last character set, signed by North over those bytes. The text decodes to North's key and gives North's id; it is not that key's text.",
      "unreadable",
      (at) => {
        const spare = withSpareBit(north.publicKey);
        if (replicaInstanceIdOf(spare) !== String(north.instanceId)) {
          throw new Error("The respelled key no longer gives North's id.");
        }
        return signedByNorth(respelled(canonical(at), north.publicKey, spare));
      },
    ),
    refusal(
      "subject-key-text-with-spare-bits",
      "An approval of Stray, signed by North, with one of the two unused bits of the subject key's last character set. The text decodes to Stray's key and gives Stray's id; it is not that key's text.",
      "unreadable",
      (at) =>
        signedByNorth(
          entryText(north, at, {
            kind: "join-approved",
            subject: stray.instanceId,
            subjectKey: withSpareBit(stray.publicKey),
            subjectName: stray.name,
          }).text,
        ),
    ),
    refusal(
      "key-text-of-a-shorter-key",
      "The canonical text with the public key replaced by the base64 of its first 43 bytes, which ends `==`, signed by North over those bytes. A key text is 59 characters and one `=`, so the entry does not decode: the fault is in the text and not in the signature.",
      "unreadable",
      (at) =>
        signedByNorth(
          respelled(
            canonical(at),
            north.publicKey,
            Buffer.from(north.publicKey, "base64").subarray(0, 43).toString("base64"),
          ),
        ),
    ),
    refusal(
      "key-text-of-a-longer-key",
      "The canonical text with the public key replaced by the base64 of its 44 bytes and one more, which has no padding, signed by North over those bytes. A library reads North's key from it; the entry does not decode.",
      "unreadable",
      (at) =>
        signedByNorth(
          respelled(
            canonical(at),
            north.publicKey,
            Buffer.concat([Buffer.from(north.publicKey, "base64"), Uint8Array.of(0)]).toString(
              "base64",
            ),
          ),
        ),
    ),
    refusal(
      "approval-sequence-of-zero",
      "An acceptance that names slot 0 of its approver, signed by North over those bytes. A slot's number is 1 or more.",
      "unreadable",
      (at) =>
        signedByNorth(
          respelled(
            entryText(north, at, {
              kind: "join-accepted",
              approver: stray.instanceId,
              approvalSequence: 1,
              approvalHash: sha256Hex(strayFounded.text),
              founder: north.instanceId,
            }).text,
            '"approvalSequence": 1,\n',
            '"approvalSequence": 0,\n',
          ),
        ),
    ),
    refusal(
      "kept-runs-that-touch",
      "A revocation whose kept runs are 1 to 2 and 3 to 4, signed by North over those bytes. Two runs have at least one sequence between them; these two are one run written as two.",
      "unreadable",
      (at) =>
        signedByNorth(
          rewritten(at, (body) =>
            pretty({
              ...body,
              cut: 4,
              kept: {
                version: 1,
                runs: [
                  { from: 1, to: 2 },
                  { from: 3, to: 4 },
                ],
              },
            }),
          ),
        ),
    ),
    refusal(
      "kept-run-that-ends-before-it-starts",
      "A revocation whose one kept run is from 3 to 2, signed by North over those bytes. A run does not start after it ends.",
      "unreadable",
      (at) =>
        signedByNorth(
          rewritten(at, (body) =>
            pretty({ ...body, cut: 4, kept: { version: 1, runs: [{ from: 3, to: 2 }] } }),
          ),
        ),
    ),
    refusal(
      "kept-runs-out-of-order",
      "A revocation whose kept runs are 3 to 4 and then 1 to 1, signed by North over those bytes. Runs ascend, so one set of slots has one text.",
      "unreadable",
      (at) =>
        signedByNorth(
          rewritten(at, (body) =>
            pretty({
              ...body,
              cut: 4,
              kept: {
                version: 1,
                runs: [
                  { from: 3, to: 4 },
                  { from: 1, to: 1 },
                ],
              },
            }),
          ),
        ),
    ),
    refusal(
      "kept-run-past-the-cut",
      "A revocation with a cut of 1 whose one kept run is 1 to 2, signed by North over those bytes. No run ends after the cut.",
      "unreadable",
      (at) =>
        signedByNorth(
          rewritten(at, (body) =>
            pretty({ ...body, cut: 1, kept: { version: 1, runs: [{ from: 1, to: 2 }] } }),
          ),
        ),
    ),
    refusal(
      "parent-named-twice",
      "The third version of Launch plan again, naming its one parent twice, signed by North over those bytes. A version names each of its parents once.",
      "unreadable",
      (at) => {
        const { body } = versionBody({
          document: planV3,
          origin: north,
          projectName: "Launch",
          parents: [ids.planV1],
        });
        const parent = `    {\n      "versionId": "${ids.planV1}"\n    }`;
        return signedByNorth(
          respelled(
            entryText(north, at, body).text,
            `  "parents": [\n${parent}\n  ],\n`,
            `  "parents": [\n${parent},\n${parent}\n  ],\n`,
          ),
        );
      },
    ),
    refusal(
      "after-naming-an-instance-twice",
      "A comment whose `after` names two slots of West, signed by North over those bytes. `after` names at most one slot of each computer.",
      "unreadable",
      (at) => {
        const slot = (sequence: number) =>
          `    {\n      "instanceId": "${String(west.instanceId)}",\n      "sequence": ${String(sequence)}\n    }`;
        return signedByNorth(
          respelled(
            entryText(north, at, commentBody({ kind: "block", blockId: "summary" })).text,
            '  "after": [],\n',
            `  "after": [\n${slot(1)},\n${slot(2)}\n  ],\n`,
          ),
        );
      },
    ),
    refusal(
      "parts-anchor-under-another-block",
      "A comment on two parts whose anchor names a block that is not its first part's, with the content hash of the change as written, signed by North over those bytes.",
      "unreadable",
      (at) => signedByNorth(withAnchor(at, { ...twoParts, blockId: "owners" })),
    ),
    refusal(
      "parts-anchor-naming-a-part-twice",
      "A comment whose anchor names the same part twice, with the content hash of the change as written, signed by North over those bytes.",
      "unreadable",
      (at) =>
        signedByNorth(
          withAnchor(at, { ...twoParts, parts: [twoParts.parts[0], twoParts.parts[0]] }),
        ),
    ),
    refusal(
      "non-canonical-and-misfiled",
      "Two faults: a valid entry on one line, at a sequence that is not the one it carries, signed by North over those bytes. The text is weighed before the path, so the verdict is the text's.",
      "unreadable",
      (at) => signedByNorth(rewritten(at + 1000, (body) => JSON.stringify(body))),
    ),

    // The key and the signature.
    refusal(
      "signed-by-another-key",
      "A canonical entry in North's name with Stray's signature of those bytes.",
      "bad-signature",
      (at) => ({
        file: plain(canonical(at)),
        signature: plain(signatureOf(stray, canonical(at))),
      }),
    ),
    refusal(
      "key-of-another-instance",
      "A canonical entry filed under North's id that carries Stray's key, with Stray's signature of those bytes. The id is not that key's id.",
      "bad-signature",
      (at) => {
        const text = rewritten(at, (body) =>
          pretty({ ...body, origin: { ...(body.origin as object), publicKey: stray.publicKey } }),
        );
        return { file: plain(text), signature: plain(signatureOf(stray, text)) };
      },
    ),
    refusal(
      "approval-of-another-key",
      "An approval, signed by North, whose subject is not its subject key's id.",
      "bad-signature",
      (at) =>
        signedByNorth(
          entryText(north, at, {
            kind: "join-approved",
            subject: west.instanceId,
            subjectKey: stray.publicKey,
            subjectName: "West",
          }).text,
        ),
    ),
    {
      name: "key-with-a-spare-bit-declared",
      about:
        "A canonical entry under the id of a key text that holds North's key bytes in a SubjectPublicKeyInfo declaring one bit of the key unused, with North's signature of those bytes. A library that drops the declared bit reads North's key and verifies the signature. A reader does not: a key is its twelve fixed bytes and its 32 bytes, and nothing else.",
      key: declared.key,
      file: plain(declared.text),
      signature: plain(signatureOf(north, declared.text)),
      verdict: "bad-signature",
      inStore: false,
    },
    ...keysOfSmallOrder,
    {
      name: "key-not-below-the-field-prime",
      about:
        "A canonical entry under the id of a key whose 32 bytes are the field prime plus one, with a signature the equation holds for once that number is reduced. A library that reduces it reads the neutral point and verifies the signature. A reader does not: a key is written as a number below the prime.",
      key: aboveThePrime.key,
      file: plain(aboveThePrime.text),
      signature: plain(aboveThePrime.signature),
      verdict: "bad-signature",
      inStore: false,
    },
    refusal(
      "approval-subject-in-capitals",
      "An approval of Stray, signed by North, whose subject is Stray's id in capitals. An id is compared as text, so the subject is not its subject key's id.",
      "bad-signature",
      (at) =>
        signedByNorth(
          entryText(north, at, {
            kind: "join-approved",
            subject: String(stray.instanceId).toUpperCase(),
            subjectKey: stray.publicKey,
            subjectName: stray.name,
          }).text,
        ),
    ),
    refusal(
      "signature-of-other-bytes",
      "A canonical entry beside North's signature of its founding record.",
      "bad-signature",
      (at) => ({ file: plain(canonical(at)), signature: plain(founded.signature) }),
    ),
    refusal(
      "signature-with-s-out-of-range",
      "A canonical entry beside North's signature of those bytes with the order of the group added to its second half. The equation still holds for it; a signature's second half is a number below that order.",
      "bad-signature",
      (at) => {
        const signature = Buffer.from(signatureOf(north, canonical(at)), "base64");
        const second = ed25519Number(signature.subarray(32)) + ED25519_GROUP_ORDER;
        if (second >> 256n !== 0n) {
          throw new Error("The sample signature has no room for the group order.");
        }
        signature.set(ed25519Bytes(second), 32);
        return { file: plain(canonical(at)), signature: plain(signature.toString("base64")) };
      },
    ),
    refusal(
      "signature-with-a-first-half-of-small-order",
      "A canonical entry in North's name beside a signature whose first half is the neutral point and whose second half makes the equation hold. Only North's secret makes it, and no signer does by chance: a first half is a random point. One library takes it and another refuses it, so a reader decides by the bytes: a first half is not a point of small order.",
      "bad-signature",
      (at) => ({
        file: plain(canonical(at)),
        signature: plain(withFirstHalf(canonical(at), ED25519_NEUTRAL_POINT)),
      }),
    ),
    refusal(
      "signature-with-a-first-half-of-small-order-in-a-second-text",
      "The same with the neutral point written with its top bit set. The equation holds between points for a library that reads that text. A reader sets the top bit aside before it compares.",
      "bad-signature",
      (at) => ({
        file: plain(canonical(at)),
        signature: plain(withFirstHalf(canonical(at), neutralWithTopBit)),
      }),
    ),
    refusal(
      "signature-with-a-first-half-not-below-the-field-prime",
      "The same with the neutral point written as the field prime plus one. Those bytes are none of the texts of a point of small order, and the equation holds between points for a library that reduces the number. A reader compares the 32 bytes of the first half with those of the point the equation gives, and a point has one text.",
      "bad-signature",
      (at) => ({
        file: plain(canonical(at)),
        signature: plain(withFirstHalf(canonical(at), ED25519_FIELD_PRIME_PLUS_ONE)),
      }),
    ),
    {
      name: "signature-that-holds-only-with-the-cofactor",
      about:
        "A canonical entry under the id of a key that is North's point plus a point of order eight, with a signature made with North's secret. The equation holds once both sides are multiplied by eight, as some libraries check it, and does not hold as it stands. A reader checks it as it stands.",
      key: cofactorOnly.key,
      file: plain(cofactorOnly.text),
      signature: plain(cofactorOnly.built),
      verdict: "bad-signature",
      inStore: false,
    },
    {
      name: "signature-with-a-first-half-of-small-order-under-a-mixed-key",
      about:
        "A second entry under the same key, with a signature whose first half is a point of small order that is not the neutral point. The equation holds as it stands: the part of small order in the key cancels the first half. One library takes it and another refuses it; a reader refuses it by the bytes of its first half.",
      key: smallFirstHalf.key,
      file: plain(smallFirstHalf.text),
      signature: plain(smallFirstHalf.built),
      verdict: "bad-signature",
      inStore: false,
    },
    refusal(
      "no-signature-file",
      "A canonical entry with no signature file beside it.",
      "bad-signature",
      (at) => ({ file: plain(canonical(at)), signature: null }),
    ),
    refusal(
      "signature-with-line-feed",
      "A canonical entry whose signature file ends with a line feed. Only the 88 characters are a signature.",
      "bad-signature",
      (at) => ({
        file: plain(canonical(at)),
        signature: plain(`${signatureOf(north, canonical(at))}\n`),
      }),
    ),
    refusal(
      "signature-without-padding",
      "A canonical entry whose signature file drops the base64 padding.",
      "bad-signature",
      (at) => ({
        file: plain(canonical(at)),
        signature: plain(signatureOf(north, canonical(at)).replace(/=+$/, "")),
      }),
    ),
    refusal(
      "signature-text-with-spare-bits",
      "A canonical entry whose signature file has one of the four unused bits of its last character before the padding set. The text decodes to North's signature of those bytes; it is not that signature's text.",
      "bad-signature",
      (at) => ({
        file: plain(canonical(at)),
        signature: plain(withSpareBit(signatureOf(north, canonical(at)))),
      }),
    ),
    refusal(
      "signature-in-url-alphabet",
      "A canonical entry whose signature file uses the URL-safe base64 alphabet.",
      "bad-signature",
      (at) => {
        // The two alphabets differ in two characters, and a signature need
        // hold neither. The writer's name is the first that gives one that does.
        for (let attempt = 1; attempt <= 16; attempt += 1) {
          const text = canonical(at, attempt === 1 ? "North" : `North ${String(attempt)}`);
          const signature = signatureOf(north, text);
          const respelt = signature.replaceAll("+", "-").replaceAll("/", "_");
          if (respelt !== signature) return { file: plain(text), signature: plain(respelt) };
        }
        throw new Error("No sample signature differs between the two base64 alphabets.");
      },
    ),
    refusal(
      "signature-in-hex",
      "A canonical entry whose signature file holds the 64 bytes as 128 hex digits.",
      "bad-signature",
      (at) => ({
        file: plain(canonical(at)),
        signature: plain(Buffer.from(signatureOf(north, canonical(at)), "base64").toString("hex")),
      }),
    ),
    refusal(
      "signature-with-byte-order-mark",
      "A canonical entry whose signature file has a UTF-8 byte-order mark in front of the 88 characters.",
      "bad-signature",
      (at) => ({
        file: plain(canonical(at)),
        signature: exact(
          Buffer.concat([byteOrderMark, Buffer.from(signatureOf(north, canonical(at)), "utf8")]),
        ),
      }),
    ),
  ];
}
