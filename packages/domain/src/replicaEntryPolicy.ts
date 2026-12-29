/**
 * Whether one artifact entry from a replica store may join the local library.
 *
 * The host has already read the file and reached a signature verdict. This
 * function decides what that entry means. It does not write, and it does not
 * verify a signature.
 *
 * There is no overwrite. A function that cannot return that outcome cannot be
 * talked into it. An entry waits while an earlier slot of its writer that the
 * store lists has no lasting verdict here yet, so one writer's entries apply
 * in the order it wrote them - except a version or tombstone during a
 * restore, whose heads do not depend on order. A comment entry also waits
 * for the other computers' comment entries its writer had seen. A tombstone stays in the history the caller
 * already holds; a later version from another computer appends beside it.
 *
 * Membership records are not reconciled here: who counts is derived from the
 * whole set of membership records a host holds, by the membership policy, and
 * this function takes that standing as an input.
 */

import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  REPLICA_MAX_PARENTS,
  replicaEntryBundleAgrees,
  type ReplicaArtifactEntry,
  type ReplicaCanvasEntry,
  type ReplicaChoiceAnswerChange,
  type ReplicaChoiceAnswerEntry,
  type ReplicaCommentEntry,
  type ReplicaContentHash,
  type ReplicaInstanceId,
  type ReplicaSequenceRun,
  type ReplicaSignatureVerdict,
  type ReplicaSlotRef,
} from "@octant/contracts/replica-entry";
import {
  CANVAS_MAX_BLOCKS,
  type CanvasBlock,
  type CanvasDefinition,
  type CanvasId,
  type CanvasVersionId,
} from "@octant/contracts/canvas";
import { sourceIdsForBlock } from "./canvasPolicy";
import { replicaRunsInclude } from "./replicaMembershipPolicy";
import type { HostId } from "@octant/contracts/host";

export const REPLICA_RECONCILE_OUTCOMES = [
  "append-version",
  "append-comment",
  "append-choice-answer",
  "already-present",
  "concurrent-head",
  "tombstone",
  "refused",
] as const;

export const REPLICA_REFUSAL_REASONS = [
  "unknown-instance",
  "revoked-instance",
  "sequence-gap",
  "names-local-artifact-as-foreign",
  "hash-mismatch",
  "bad-signature",
] as const;

export type ReplicaRefusalReason = (typeof REPLICA_REFUSAL_REASONS)[number];

type KeepingOutcome = Exclude<(typeof REPLICA_RECONCILE_OUTCOMES)[number], "refused">;

export type ReplicaReconcileOutcome =
  | { readonly outcome: KeepingOutcome }
  | { readonly outcome: "refused"; readonly reason: ReplicaRefusalReason };

/**
 * A revoked instance carries the cut its revocation named: entries it signed
 * at or before that sequence keep counting, and later ones are refused. When
 * the revocation named the slots its writer read, `kept` lists them, and an
 * entry at or before the cut in any other slot is refused too.
 */
export type ReplicaInstanceMembership =
  | { readonly instanceId: ReplicaInstanceId; readonly status: "member" }
  | {
      readonly instanceId: ReplicaInstanceId;
      readonly status: "revoked";
      readonly lastAcceptedSequence: number;
      readonly kept?: ReadonlyArray<ReplicaSequenceRun>;
    };

/** One write-once slot of one instance in the store. */
export interface ReplicaSlot {
  readonly instanceId: ReplicaInstanceId;
  readonly sequence: number;
}

export interface ReplicaAppliedEntry {
  readonly instanceId: ReplicaInstanceId;
  readonly sequence: number;
  readonly kind: ReplicaCanvasEntry["kind"];
  /** The hash the entry was applied with. */
  readonly contentHash: ReplicaContentHash;
}

export interface ReplicaKnownVersion {
  readonly versionId: CanvasVersionId;
  readonly contentHash: ReplicaContentHash;
  readonly parentVersionIds: ReadonlyArray<string>;
}

export interface ReplicaKnownTombstone {
  readonly contentHash: ReplicaContentHash;
  readonly originInstanceId: ReplicaInstanceId;
  readonly originSequence: number;
  /** The versions the deletion was taken from. */
  readonly parentVersionIds: ReadonlyArray<string>;
}

export interface ReplicaArtifactRecord {
  readonly canvasId: CanvasId;
  /** The host that created the artifact. A foreign claim against a local one is refused. */
  readonly originHostId: HostId;
  readonly versions: ReadonlyArray<ReplicaKnownVersion>;
  readonly tombstones: ReadonlyArray<ReplicaKnownTombstone>;
}

/**
 * What the host already knows, plus the verdict and hash it measured for this
 * entry. The signature is an input, not a check this function performs.
 */
export interface ReplicaLocalState {
  readonly localHostId: HostId;
  /** This host's own instance in the store. Membership includes it. */
  readonly localInstanceId: ReplicaInstanceId;
  readonly instances: ReadonlyArray<ReplicaInstanceMembership>;
  readonly applied: ReadonlyArray<ReplicaAppliedEntry>;
  /**
   * Slots the store listed in the read this entry came from. Artifact entries
   * share each instance's sequence with its membership records, and a writer
   * skips a slot someone else's file took, so a writer's sequence has gaps
   * that are not missing entries.
   */
  readonly listedSlots: ReadonlyArray<ReplicaSlot>;
  /**
   * Slots this host reached a lasting verdict on besides `applied`: the
   * membership records it holds, artifact entries refused for their own
   * content, and files that are not valid records.
   */
  readonly settledSlots: ReadonlyArray<ReplicaSlot>;
  readonly artifacts: ReadonlyArray<ReplicaArtifactRecord>;
  /**
   * SHA-256 of the canonical bundle, or of a comment entry's canonical
   * change, measured by the host before this call.
   */
  readonly measuredContentHash: string;
  readonly signature: ReplicaSignatureVerdict;
  /**
   * A restore is bringing the whole store onto this computer, newest first.
   * An artifact version or tombstone then applies before its writer's earlier
   * slots: heads are derived from the whole set of versions and tombstones,
   * so the library a restore ends with does not depend on the order it read
   * them in, and the restore reads every listed slot before it finishes. A
   * comment entry still waits for its writer's earlier slots, because the
   * order comments apply in is the order their threads show.
   */
  readonly restoring?: boolean;
}

function refuse(reason: ReplicaRefusalReason): ReplicaReconcileOutcome {
  return { outcome: "refused", reason };
}

/**
 * Standing of an instance. With `sequence`, it is the standing of the entry
 * that instance signed at that sequence: at or before every cut that names it,
 * a revoked instance's entry still counts as a member's.
 */
function membership(
  state: ReplicaLocalState,
  instanceId: ReplicaInstanceId,
  sequence?: number,
): "unknown" | "member" | "revoked" {
  const records = state.instances.filter(
    (instance) => String(instance.instanceId) === String(instanceId),
  );
  if (records.length === 0) return "unknown";
  const cuts = records.flatMap((instance) =>
    instance.status === "revoked" ? [instance.lastAcceptedSequence] : [],
  );
  if (cuts.length === 0) return "member";
  // A revoke cuts at the last entry the revoker read so that what the computer
  // already signed keeps counting, and leaving cuts just before the left
  // record; refusing those entries would drop history the cut kept. A slot
  // below the cut the revoker did not read as the computer's own was empty
  // or held something else then, so a file there now was written later -
  // with the revoked key, by someone who can write the store.
  if (
    sequence !== undefined &&
    sequence <= Math.min(...cuts) &&
    records.every(
      (instance) =>
        instance.status !== "revoked" ||
        instance.kept === undefined ||
        replicaRunsInclude(instance.kept, sequence),
    )
  ) {
    return "member";
  }
  return "revoked";
}

function parentKey(versionIds: ReadonlyArray<string>): string {
  return [...versionIds].map(String).sort().join("\0");
}

function artifactRecord(
  state: ReplicaLocalState,
  canvasId: CanvasId,
): ReplicaArtifactRecord | undefined {
  return state.artifacts.find((artifact) => String(artifact.canvasId) === String(canvasId));
}

function atSequence(state: ReplicaLocalState, entry: ReplicaCanvasEntry) {
  return state.applied.find(
    (applied) =>
      String(applied.instanceId) === String(entry.origin.instanceId) &&
      applied.sequence === entry.origin.sequence,
  );
}

// An entry waits while an earlier slot of its writer that the store lists is
// unsettled here: applying it would let a reader skip an entry it can still
// read. A slot the store does not list - a squatted slot whose file was
// removed, or one a sync client has not delivered yet - does not hold it back,
// because a writer's sequence has gaps by design. Nor does a slot whose entry
// the writer's revocation refuses: nothing there can ever apply, and waiting
// on it would hold back the slots the revocation kept.
function waitsOnEarlierSlot(state: ReplicaLocalState, entry: ReplicaCanvasEntry): boolean {
  const writer = String(entry.origin.instanceId);
  const settled = new Set<number>();
  for (const slot of [...state.applied, ...state.settledSlots]) {
    if (String(slot.instanceId) === writer) settled.add(slot.sequence);
  }
  return state.listedSlots.some(
    (slot) =>
      String(slot.instanceId) === writer &&
      slot.sequence < entry.origin.sequence &&
      !settled.has(slot.sequence) &&
      membership(state, entry.origin.instanceId, slot.sequence) !== "revoked",
  );
}

/**
 * A local artifact named as if it had been created somewhere else, or a bundle
 * that names a different artifact than the entry claims.
 */
function namesLocalArtifactAsForeign(
  state: ReplicaLocalState,
  entry: ReplicaArtifactEntry,
): boolean {
  if (!replicaEntryBundleAgrees(entry)) return true;
  const known = artifactRecord(state, entry.artifact.canvasId);
  if (known === undefined) return false;
  return (
    String(known.originHostId) === String(state.localHostId) &&
    String(entry.artifact.hostId) !== String(state.localHostId)
  );
}

function concurrentWithExisting(state: ReplicaLocalState, entry: ReplicaArtifactEntry): boolean {
  const known = artifactRecord(state, entry.artifact.canvasId);
  if (known === undefined) return false;
  const key = parentKey(entry.parents.map((parent) => String(parent.versionId)));
  return known.versions.some(
    (version) =>
      parentKey(version.parentVersionIds) === key && version.contentHash !== entry.contentHash,
  );
}

/**
 * Decide what one pulled artifact entry does to the local library.
 *
 * Signature is checked first, so a bad copy is refused even when the instance
 * would otherwise be welcome. An already-applied entry is idempotent: pulling
 * it again changes nothing. An entry whose writer has an earlier listed slot
 * still unsettled here waits as a gap and is not applied.
 */
export function reconcileReplicaEntry(
  localState: ReplicaLocalState,
  entry: ReplicaCanvasEntry,
): ReplicaReconcileOutcome {
  switch (localState.signature) {
    case "verified":
      break;
    case "bad-signature":
    case "missing":
      return refuse("bad-signature");
    default: {
      const unexpected: never = localState.signature;
      throw new Error("Unexpected signature verdict: " + String(unexpected));
    }
  }
  if (entry.kind === "canvas-comment") {
    return orderedCanvasEntryOutcome(localState, entry, "append-comment");
  }
  if (entry.kind === "canvas-choice-answer") {
    return orderedCanvasEntryOutcome(localState, entry, "append-choice-answer");
  }
  return artifactOutcome(localState, entry);
}

/**
 * A comment or choice-answer entry applies once its writer's earlier listed
 * slots are settled here and every slot its `after` names is applied or
 * settled here, so each computer applies changes in an order consistent with
 * what each writer had seen: a reply after its comment, a resolve or a
 * deletion after what it acts on, a comment written after reading another
 * after that one, and a decision-form answer or clear after what its writer
 * saw.
 */
function orderedCanvasEntryOutcome(
  state: ReplicaLocalState,
  entry: ReplicaCommentEntry | ReplicaChoiceAnswerEntry,
  outcome: "append-comment" | "append-choice-answer",
): ReplicaReconcileOutcome {
  if (state.measuredContentHash !== entry.contentHash) return refuse("hash-mismatch");
  const recorded = atSequence(state, entry);
  if (recorded !== undefined) {
    if (recorded.kind === entry.kind && recorded.contentHash === entry.contentHash) {
      return { outcome: "already-present" };
    }
    return refuse("hash-mismatch");
  }
  const standing = membership(state, entry.origin.instanceId, entry.origin.sequence);
  if (standing === "unknown") return refuse("unknown-instance");
  if (standing === "revoked") return refuse("revoked-instance");
  if (waitsOnEarlierSlot(state, entry)) return refuse("sequence-gap");
  const reached = new Set<string>();
  for (const slot of [...state.applied, ...state.settledSlots]) {
    reached.add(`${String(slot.instanceId)}/${String(slot.sequence)}`);
  }
  // A slot its writer's revocation refuses never applies here, so an entry
  // that saw it does not wait on it, as a writer's own earlier slots do not.
  if (
    entry.after.some(
      (slot) =>
        !reached.has(`${String(slot.instanceId)}/${String(slot.sequence)}`) &&
        membership(state, slot.instanceId, slot.sequence) !== "revoked",
    )
  ) {
    return refuse("sequence-gap");
  }
  const known = artifactRecord(state, entry.artifact.canvasId);
  if (
    known !== undefined &&
    String(known.originHostId) === String(state.localHostId) &&
    String(entry.artifact.hostId) !== String(state.localHostId)
  ) {
    return refuse("names-local-artifact-as-foreign");
  }
  return { outcome };
}

/**
 * One choice-answer change on a single question `(blockId, questionId)`,
 * either published/pulled at a replica slot `(instanceId, sequence)` or still
 * waiting in this computer's local queue (`sequence === undefined`).
 */
export interface ReplicaChoiceAnswerRecord {
  readonly instanceId: ReplicaInstanceId;
  readonly sequence?: number;
  readonly localOrder?: number;
  readonly after: ReadonlyArray<ReplicaSlotRef>;
  readonly change: ReplicaChoiceAnswerChange;
}

function choiceAnswerPrecedes(
  earlier: ReplicaChoiceAnswerRecord,
  later: ReplicaChoiceAnswerRecord,
): boolean {
  if (String(earlier.instanceId) === String(later.instanceId)) {
    if (earlier.sequence !== undefined && later.sequence !== undefined) {
      return earlier.sequence < later.sequence;
    }
    if (earlier.sequence !== undefined && later.sequence === undefined) return true;
    if (earlier.sequence === undefined && later.sequence !== undefined) return false;
    return (earlier.localOrder ?? 0) < (later.localOrder ?? 0);
  }
  const earlierSequence = earlier.sequence;
  if (earlierSequence === undefined) return false;
  return later.after.some(
    (slot) =>
      String(slot.instanceId) === String(earlier.instanceId) && slot.sequence >= earlierSequence,
  );
}

/**
 * Text order by UTF-16 code unit. Every reader has to settle the same way, and
 * `localeCompare` orders by the collation of the computer it runs on: Danish
 * and Norwegian sort `aa` after `ab`, so two computers would disagree on two
 * ids.
 */
function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function choiceAnswerOccurredAt(change: ReplicaChoiceAnswerChange): string {
  return change.kind === "set" ? change.answer.answeredAt : change.clearedAt;
}

function compareChoiceAnswerRecords(
  left: ReplicaChoiceAnswerRecord,
  right: ReplicaChoiceAnswerRecord,
): number {
  const leftTime = choiceAnswerOccurredAt(left.change);
  const rightTime = choiceAnswerOccurredAt(right.change);
  const leftMs = Date.parse(leftTime);
  const rightMs = Date.parse(rightTime);
  if (Number.isFinite(leftMs) && Number.isFinite(rightMs) && leftMs !== rightMs) {
    return leftMs - rightMs;
  }
  // A time has one written form, so two that name one instant are one text.
  // This orders only what no decoded change holds: one instant written two
  // ways, or a text that names no instant.
  const timeOrder = compareText(leftTime, rightTime);
  if (timeOrder !== 0) return timeOrder;
  const instanceOrder = compareText(String(left.instanceId), String(right.instanceId));
  if (instanceOrder !== 0) return instanceOrder;
  const leftSeq = left.sequence ?? Number.MAX_SAFE_INTEGER;
  const rightSeq = right.sequence ?? Number.MAX_SAFE_INTEGER;
  if (leftSeq !== rightSeq) return leftSeq - rightSeq;
  return (left.localOrder ?? 0) - (right.localOrder ?? 0);
}

/**
 * The winning choice-answer change for one question across all changes held
 * for it: any change another writer saw before writing its own is superseded,
 * and concurrent maximal changes settle to one deterministic winner by time
 * and writer identity, so every computer holding the same set of changes
 * settles to the same answer regardless of arrival order.
 */
export function resolveReplicaChoiceAnswer(
  records: ReadonlyArray<ReplicaChoiceAnswerRecord>,
): ReplicaChoiceAnswerRecord | undefined {
  if (records.length === 0) return undefined;
  const maximal = records.filter(
    (candidate) =>
      !records.some((other) => other !== candidate && choiceAnswerPrecedes(candidate, other)),
  );
  const candidates = maximal.length > 0 ? maximal : records;
  return [...candidates].sort(compareChoiceAnswerRecords).at(-1);
}

function artifactOutcome(
  state: ReplicaLocalState,
  entry: ReplicaArtifactEntry,
): ReplicaReconcileOutcome {
  if (state.measuredContentHash !== entry.contentHash) return refuse("hash-mismatch");
  const recorded = atSequence(state, entry);
  if (recorded !== undefined) {
    // The sequence was written once. A different body cannot take its place.
    if (recorded.kind === entry.kind && recorded.contentHash === entry.contentHash) {
      return { outcome: "already-present" };
    }
    return refuse("hash-mismatch");
  }
  const standing = membership(state, entry.origin.instanceId, entry.origin.sequence);
  if (standing === "unknown") return refuse("unknown-instance");
  if (standing === "revoked") return refuse("revoked-instance");
  if (state.restoring !== true && waitsOnEarlierSlot(state, entry)) return refuse("sequence-gap");
  if (namesLocalArtifactAsForeign(state, entry)) {
    return refuse("names-local-artifact-as-foreign");
  }
  if (entry.kind === "artifact-version") {
    const known = artifactRecord(state, entry.artifact.canvasId);
    const clash = known?.versions.find(
      (version) => String(version.versionId) === String(entry.bundle.octant.versionId),
    );
    if (clash !== undefined && clash.contentHash !== entry.contentHash) {
      // A version id already names one body. A different body cannot replace it.
      return refuse("hash-mismatch");
    }
  }
  if (entry.kind === "artifact-tombstone") return { outcome: "tombstone" };
  if (concurrentWithExisting(state, entry)) return { outcome: "concurrent-head" };
  return { outcome: "append-version" };
}

/** One head of an artifact's history: a version nothing revises, or a tombstone. */
export type ReplicaArtifactHead =
  | { readonly kind: "version"; readonly versionId: CanvasVersionId }
  | {
      readonly kind: "tombstone";
      readonly originInstanceId: ReplicaInstanceId;
      readonly originSequence: number;
    };

/**
 * The heads of an artifact's history, in a stable order.
 *
 * A version is a head while no version or tombstone names it as a parent. A
 * tombstone is always a head: nothing revises a deletion, and a later version
 * from the same parent stands beside it rather than replacing it. Nothing here
 * picks a winner; two heads stay two heads until a person merges them.
 */
export function replicaArtifactHeads(
  record: Pick<ReplicaArtifactRecord, "versions" | "tombstones">,
): ReadonlyArray<ReplicaArtifactHead> {
  const named = new Set<string>();
  for (const version of record.versions) {
    for (const parent of version.parentVersionIds) named.add(String(parent));
  }
  for (const tombstone of record.tombstones) {
    for (const parent of tombstone.parentVersionIds) named.add(String(parent));
  }
  const versions: ReplicaArtifactHead[] = record.versions
    .filter((version) => !named.has(String(version.versionId)))
    .map((version) => ({ kind: "version", versionId: version.versionId }));
  versions.sort((left, right) =>
    left.kind === "version" && right.kind === "version"
      ? compareText(String(left.versionId), String(right.versionId))
      : 0,
  );
  const tombstones: ReplicaArtifactHead[] = [...record.tombstones]
    .sort(
      (left, right) =>
        compareText(String(left.originInstanceId), String(right.originInstanceId)) ||
        left.originSequence - right.originSequence,
    )
    .map((tombstone) => ({
      kind: "tombstone",
      originInstanceId: tombstone.originInstanceId,
      originSequence: tombstone.originSequence,
    }));
  return [...versions, ...tombstones];
}

/**
 * Where an artifact stands across this person's computers, and what the
 * person chooses between.
 *
 * `candidates` are the versions that stand: one when it is current, two or
 * more when the person must keep one or merge them. When the artifact is
 * open in a thread here, the version standing here is a candidate unless a
 * version from another computer revises it. A head this computer already
 * holds in its own history is not one: a version committed here while sync
 * was off, or one still queued, descends from it. `ahead` is the one version
 * from another computer that revises the version standing here, when nothing
 * else stands beside it: it is appended here (a later import of the
 * same origin appends a version), not chosen between. `deletions` are the
 * tombstones that are all that is left.
 */
export interface ReplicaArtifactStanding {
  readonly status: "current" | "two-versions" | "deleted";
  readonly candidates: ReadonlyArray<string>;
  readonly ahead: string | undefined;
  readonly deletions: ReadonlyArray<ReplicaKnownTombstone>;
}

/** Whether `versionId` is `ancestorId` or revises it, through any chain of parents. */
function revisesVersion(
  versions: ReadonlyArray<ReplicaKnownVersion>,
  versionId: string,
  ancestorId: string,
): boolean {
  const parents = new Map(versions.map((version) => [String(version.versionId), version]));
  const pending = [versionId];
  const seen = new Set<string>();
  while (pending.length > 0) {
    const next = pending.pop();
    if (next === undefined || seen.has(next)) continue;
    if (next === ancestorId) return true;
    seen.add(next);
    pending.push(...(parents.get(next)?.parentVersionIds.map(String) ?? []));
  }
  return false;
}

/**
 * What a version that resolves all of `versionIds` names as its parents. When
 * an entry has no room for them all, the first of them goes in first, then
 * those that no other of them was made from. Whatever is left out stands
 * beside the version until a person resolves that too.
 */
export function replicaParentsFor(
  versions: ReadonlyArray<ReplicaKnownVersion>,
  versionIds: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const all = [...new Set(versionIds)];
  if (all.length <= REPLICA_MAX_PARENTS) return all;
  const madeFrom = new Map(
    versions.map((version) => [String(version.versionId), version.parentVersionIds]),
  );
  const before = new Set<string>();
  const pending = [...all];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    for (const parent of madeFrom.get(next) ?? []) {
      if (before.has(String(parent))) continue;
      before.add(String(parent));
      pending.push(String(parent));
    }
  }
  const [first, others] = [all.slice(0, 1), all.slice(1)];
  const standing = others.filter((versionId) => !before.has(versionId));
  const earlier = others.filter((versionId) => before.has(versionId));
  return [...first, ...standing, ...earlier].slice(0, REPLICA_MAX_PARENTS);
}

export function replicaArtifactStanding(
  record: Pick<ReplicaArtifactRecord, "versions" | "tombstones">,
  local?: {
    readonly currentVersionId: string;
    readonly versionIds: ReadonlyArray<string>;
  },
): ReplicaArtifactStanding {
  const heads = replicaArtifactHeads(record);
  const versionHeads = heads.flatMap((head) =>
    head.kind === "version" ? [String(head.versionId)] : [],
  );
  const tombstoneHeads = record.tombstones.filter((tombstone) =>
    heads.some(
      (head) =>
        head.kind === "tombstone" &&
        String(head.originInstanceId) === String(tombstone.originInstanceId) &&
        head.originSequence === tombstone.originSequence,
    ),
  );
  if (local === undefined) {
    if (versionHeads.length === 0 && tombstoneHeads.length > 0) {
      return { status: "deleted", candidates: [], ahead: undefined, deletions: tombstoneHeads };
    }
    return {
      status: versionHeads.length > 1 ? "two-versions" : "current",
      candidates: versionHeads,
      ahead: undefined,
      deletions: [],
    };
  }
  const current = String(local.currentVersionId);
  // Deleted here only when the deletion was taken from the version standing
  // here; a version written here since then is not covered by it.
  if (
    versionHeads.length === 0 &&
    tombstoneHeads.some((tombstone) => tombstone.parentVersionIds.map(String).includes(current))
  ) {
    return { status: "deleted", candidates: [], ahead: undefined, deletions: tombstoneHeads };
  }
  const held = new Set(local.versionIds.map(String));
  const elsewhere = versionHeads.filter((versionId) => !held.has(versionId));
  const superseded = elsewhere.some((versionId) =>
    revisesVersion(record.versions, versionId, current),
  );
  const candidates = superseded ? elsewhere : [current, ...elsewhere];
  return {
    status: candidates.length > 1 ? "two-versions" : "current",
    candidates,
    ahead: superseded && elsewhere.length === 1 ? elsewhere[0] : undefined,
    deletions: [],
  };
}

/** What a thread here is, as far as taking a synced artifact goes. */
export interface ReplicaBindingThread {
  readonly mode: ThreadRoute;
  /** The thread is active, not archived or closed. */
  readonly active: boolean;
  /** Its Project exists here, is active, and is of the thread's mode. */
  readonly projectActive: boolean;
  /** Plan mode: nothing it holds may change. */
  readonly readOnly: boolean;
  /** The host resolves the thread's workspace now, from durable state. */
  readonly workspaceResolved: boolean;
}

export type ReplicaBindingRefusal =
  | "mode-mismatch"
  | "thread-inactive"
  | "project-unavailable"
  | "read-only"
  | "workspace-unavailable";

export type ReplicaBindingDecision =
  | { readonly kind: "compatible" }
  | { readonly kind: "incompatible"; readonly reason: ReplicaBindingRefusal };

/**
 * Whether a synced artifact may be bound to this thread (bind to a
 * compatible thread, not merely a Project). The thread's own mode, Project,
 * and authority decide; the artifact brings none of its origin's. A Chat
 * artifact goes to a text thread, a Work artifact to a folder thread, and a
 * Code artifact to a checkout thread whose checkout is available and that is
 * not in Plan mode, so binding never widens what a thread may do.
 */
export function decideReplicaArtifactBinding(
  artifactMode: ReplicaBindingThread["mode"],
  thread: ReplicaBindingThread,
): ReplicaBindingDecision {
  if (thread.mode !== artifactMode) return { kind: "incompatible", reason: "mode-mismatch" };
  if (!thread.active) return { kind: "incompatible", reason: "thread-inactive" };
  if (!thread.projectActive) return { kind: "incompatible", reason: "project-unavailable" };
  if (thread.readOnly) return { kind: "incompatible", reason: "read-only" };
  if (!thread.workspaceResolved) {
    return { kind: "incompatible", reason: "workspace-unavailable" };
  }
  return { kind: "compatible" };
}

/**
 * The blocks of a version made from two: every block of `base`, then each
 * block of `other` that `base` does not already carry. Where both carry a
 * block under one id with different content, both stay - `other`'s under a
 * fresh id beside it - so the person sees each side and nothing is silently
 * chosen. A block of `other` that names a source `base` does not list cannot
 * stand in `base`'s manifest and is left out, as is anything past the block
 * ceiling; `omitted` counts both, so the caller can say so.
 */
export function mergeReplicaArtifactBlocks(
  base: Pick<CanvasDefinition, "blocks" | "sourceManifest">,
  other: Pick<CanvasDefinition, "blocks">,
): { readonly blocks: ReadonlyArray<CanvasBlock>; readonly omitted: number } {
  const sources = new Set(base.sourceManifest.map((source) => String(source.sourceId)));
  const byId = new Map(base.blocks.map((block) => [String(block.blockId), block]));
  const used = new Set(byId.keys());
  const blocks: CanvasBlock[] = [...base.blocks];
  let omitted = 0;
  for (const block of other.blocks) {
    const id = String(block.blockId);
    const existing = byId.get(id);
    if (existing !== undefined && JSON.stringify(existing) === JSON.stringify(block)) continue;
    if (
      blocks.length >= CANVAS_MAX_BLOCKS ||
      !sourceIdsForBlock(block).every((sourceId) => sources.has(String(sourceId)))
    ) {
      omitted += 1;
      continue;
    }
    let fresh = id;
    for (let suffix = 2; used.has(fresh); suffix += 1) {
      fresh = `${id.slice(0, 120)}-${String(suffix)}`;
    }
    used.add(fresh);
    blocks.push(fresh === id ? block : { ...block, blockId: fresh as CanvasBlock["blockId"] });
  }
  return { blocks, omitted };
}
