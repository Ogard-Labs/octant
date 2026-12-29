// The artifact library as artifact sync meets it. Sync asks who shares a
// replica, which places in it are settled and what is new there, and gets the
// same answers here that a folder or a bucket gives it: each row is a computer,
// and each file in it a place. What counts was worked out before, so nothing
// is judged here, and nothing is asked of the service.
// docs/design/connect-artifact-library.md owns the rules, and
// docs/design/artifact-replica-sync.md how an entry applies.

import { createHash } from "node:crypto";
import type { CanvasId, CanvasVersionId } from "@octant/contracts/canvas";
import { decodeConnectLibraryLockedText } from "@octant/contracts/connect-library";
import {
  CONNECT_LIBRARY_HOST_MOST_LISTED,
  type ConnectLibraryHostRoom,
} from "@octant/contracts/connect-library-host";
import type { HostId } from "@octant/contracts/host";
import {
  encodeReplicaEntry,
  REPLICA_MAX_PARENTS,
  type ReplicaDevicePublicKey,
  type ReplicaDisplayName,
  type ReplicaInstanceId,
} from "@octant/contracts/replica-entry";
import type { LibraryEnclosedFile } from "@octant/domain/connect-library-enclosures";
import type { LibraryStanding } from "@octant/domain/connect-library-standing";
import { libraryDeleted } from "@octant/domain/connect-library-writing";
import type { ReplicaMembershipNode } from "@octant/domain/replica-membership-policy";
import {
  MAX_REPLICA_ARTIFACT_ENTRY_TEXT_LENGTH,
  REPLICA_FINAL_ARTIFACT_REFUSALS,
} from "../../replica/replicaArtifactEvents";
import type {
  ReplicaArtifactState,
  ReplicaQueuedEntry,
  ReplicaSyncedVersion,
} from "../../replica/replicaArtifactProjection";
import { replicaArtifactEntryFor } from "../../replica/replicaArtifactSyncService";
import type { ReplicaMembershipState } from "../../replica/replicaMembershipProjection";
import type { ReplicaArtifactRead, Slot } from "../../replica/replicaMembershipService";
import type { LibraryComputer, LibraryFilePoint } from "./connectLibraryComputer";
import type { KeptLockedFile, LibraryStore } from "./connectLibraryStore";
import type { LibrarySync } from "./connectLibrarySync";

/** What this computer's own row is called, and the key its entries name. */
export interface LibraryLocal {
  readonly row: string;
  readonly writingKey: string;
  readonly displayName: string;
}

export interface LibraryView {
  readonly computer: LibraryComputer;
  readonly store: LibraryStore;
  readonly sync: LibrarySync;
}

/** What of a library stays the same until something is read or written. */
export interface LibraryShown {
  readonly members: ReadonlyArray<ReplicaMembershipNode>;
  /**
   * Every place that sync waits for before it takes a later one of the same
   * row: those with a change, and the first of each stretch that is missing.
   */
  readonly listed: ReadonlyArray<Slot>;
  /**
   * Places that hold no change to a text, or one that the person deleted here for
   * good and that does not come again, and those that somebody's comment came after
   * and that will never come: in a row that is over or stopped before there, or that
   * have been missing for a while.
   */
  readonly settled: ReadonlyArray<Slot>;
}

const slotOf = (row: string, sequence: number): Slot => ({
  instanceId: row as ReplicaInstanceId,
  sequence,
});
const keyOf = ({ instanceId, sequence }: Slot): string => `${instanceId}/${String(sequence)}`;

/** The writing key that a row's first key file here states. */
export function libraryWritingKey(store: LibraryStore, row: string): string | undefined {
  for (const kept of store.rows.get(row)?.values() ?? []) {
    if (kept.kind === "keys" && kept.file.holds.kind === "keys") {
      return kept.file.holds.keys.statement.writingKey;
    }
  }
  return undefined;
}

/** Whose row it is, by host identity key. */
export function libraryRowMember(
  { computer, store }: Pick<LibraryView, "computer" | "store">,
  row: string,
): string | undefined {
  for (const kept of store.rows.get(row)?.values() ?? []) {
    if (kept.kind !== "keys" || kept.file.holds.kind !== "keys") continue;
    return computer.acceptance(kept.file.holds.keys.statement.entry)?.member;
  }
  return undefined;
}

/** What each row's computer last called itself in what it wrote. */
export function libraryRowName(store: LibraryStore, row: string): string | undefined {
  let newest = 0;
  let name: string | undefined;
  for (const [number, kept] of store.rows.get(row) ?? []) {
    if (kept.kind !== "locked" || kept.about === undefined || number < newest) continue;
    newest = number;
    name = kept.about.name;
  }
  return name;
}

/** Locked files that count, also those that somebody deleted there, by row. */
function* lockedOf(
  standing: LibraryStanding,
  store: LibraryStore,
): Generator<{ readonly slot: Slot; readonly kept: KeptLockedFile }> {
  for (const [row, { counts }] of standing.rows) {
    for (const { number } of counts) {
      const kept = store.file(row, number);
      if (kept?.kind === "locked") yield { slot: slotOf(row, number), kept };
    }
  }
}

/** Those among them that were not deleted, and are no note about that. */
function* thereOf(
  standing: LibraryStanding,
  store: LibraryStore,
): Generator<{ readonly slot: Slot; readonly kept: KeptLockedFile }> {
  const isDeleted = libraryDeleted(standing);
  for (const [row, { counts }] of standing.rows) {
    for (const file of counts) {
      if (file.holds.kind !== "change" || isDeleted(row, file)) continue;
      const kept = store.file(row, file.number);
      if (kept?.kind === "locked") yield { slot: slotOf(row, file.number), kept };
    }
  }
}

/** The changes among them. What a version shows is none, and sync passes it by. */
function* changesOf(
  standing: LibraryStanding,
  store: LibraryStore,
): Generator<{ readonly slot: Slot; readonly kept: KeptLockedFile }> {
  for (const each of thereOf(standing, store)) {
    if (each.kept.encloses === undefined) yield each;
  }
}

/** Those whose text is here. One that the person deleted here for good has none. */
function* changesHere(
  standing: LibraryStanding,
  store: LibraryStore,
): Generator<{ readonly slot: Slot; readonly kept: KeptLockedFile }> {
  for (const each of changesOf(standing, store)) {
    if (each.kept.forgotten !== true) yield each;
  }
}

/** The lists of what versions show, and the pieces of that, which are in the library. */
export function* libraryEnclosedFiles({
  computer,
  store,
}: Pick<LibraryView, "computer" | "store">): Generator<LibraryEnclosedFile> {
  for (const { kept, slot } of thereOf(computer.stand(), store)) {
    const { encloses, file } = kept;
    if (encloses !== undefined) yield { row: slot.instanceId, digest: file.digest, ...encloses };
  }
}

/** Those lists alone, each with its place, without what the person deleted here for good. */
export function* libraryLists({
  computer,
  store,
}: Pick<LibraryView, "computer" | "store">): Generator<{
  readonly slot: Slot;
  readonly shows: Extract<LibraryEnclosedFile, { readonly kind: "shows" }>;
}> {
  for (const { kept, slot } of thereOf(computer.stand(), store)) {
    const { encloses, file, forgotten } = kept;
    if (encloses?.kind !== "shows" || forgotten === true) continue;
    yield { slot, shows: { row: slot.instanceId, digest: file.digest, ...encloses } };
  }
}

/** The versions that are in the library, by id. */
export function libraryVersions({
  computer,
  store,
}: Pick<LibraryView, "computer" | "store">): ReadonlySet<string> {
  const versions = new Set<string>();
  for (const { kept } of changesOf(computer.stand(), store)) {
    if (kept.about?.versionId !== undefined) versions.add(kept.about.versionId);
  }
  return versions;
}

/**
 * Those, and the ones that somebody deleted there, as far as this computer
 * knows which they were. Neither goes there with all that was made before.
 */
export function libraryVersionsEver({
  computer,
  store,
}: Pick<LibraryView, "computer" | "store">): ReadonlySet<string> {
  const versions = new Set<string>();
  for (const { kept } of lockedOf(computer.stand(), store)) {
    if (kept.about?.versionId !== undefined) versions.add(kept.about.versionId);
  }
  return versions;
}

/** Every file that is there of an artifact, also those of this computer that are not sent yet. */
export function libraryFilesOf(
  { computer, store }: Pick<LibraryView, "computer" | "store">,
  canvasId: string,
): ReadonlyArray<LibraryFilePoint> {
  return [...thereOf(computer.stand(), store)].flatMap(({ kept, slot }) => {
    if ((kept.about ?? kept.encloses)?.canvasId !== canvasId) return [];
    return [{ row: slot.instanceId, number: slot.sequence, digest: kept.file.digest }];
  });
}

/** `heldBack` are rows with something missing for so long that nothing waits for it any more. */
export function libraryShown(
  { computer, store, sync }: LibraryView,
  heldBack: ReadonlySet<string>,
): LibraryShown {
  const { rows } = computer.stand();
  const changes = [...changesOf(computer.stand(), store)].flatMap(({ kept, slot }) => {
    const { instanceId: row, sequence: number } = slot;
    const comesAgain = !heldBack.has(row) && computer.isUnheard({ row, number }, kept);
    return kept.forgotten !== true || comesAgain ? [slot] : [];
  });
  const isChange = new Set(changes.map(keyOf));
  const there = new Set<string>(sync.state?.rows.map(({ row }) => row));
  const members: ReplicaMembershipNode[] = [];
  const listed = [...changes];
  const settled: Slot[] = [];
  const cameAfter = new Map<string, Slot>();
  for (const [row, { counts, missing }] of rows) {
    if (counts.length > 0) members.push(memberOf(store, row));
    if (!heldBack.has(row)) for (const { from } of missing) listed.push(slotOf(row, from));
    for (const { number } of counts) {
      const slot = slotOf(row, number);
      if (!isChange.has(keyOf(slot))) settled.push(slot);
      const kept = store.file(row, number);
      if (kept?.kind !== "locked") continue;
      for (const { instanceId, sequence } of kept.about?.after ?? []) {
        const earlier = slotOf(instanceId, sequence);
        if (!isChange.has(keyOf(earlier))) cameAfter.set(keyOf(earlier), earlier);
      }
    }
  }
  for (const slot of cameAfter.values()) {
    const row = rows.get(slot.instanceId);
    const isGone = computer.isGone(slot.instanceId) || !there.has(slot.instanceId);
    const isStopped = row !== undefined && row.reach.kind !== "whole" && row.reach.kind !== "waits";
    const isPast = isStopped && slot.sequence > (row.counts.at(-1)?.number ?? 0);
    if (isGone || isPast || heldBack.has(slot.instanceId)) settled.push(slot);
  }
  return { members, listed, settled };
}

const memberOf = (store: LibraryStore, row: string): ReplicaMembershipNode => ({
  instanceId: row as ReplicaInstanceId,
  displayName: libraryRowName(store, row) ?? "Another computer",
  publicKey: libraryWritingKey(store, row) ?? "",
  parent: undefined,
  approvalSequence: undefined,
  admitted: true,
  cut: undefined,
  kept: undefined,
  left: false,
});

/** Who shares the library, as the membership of a replica in which nobody approves anybody. */
export function libraryMembership(
  projection: ReplicaMembershipState,
  { displayName, row, writingKey }: LibraryLocal,
  shown: LibraryShown | undefined,
): ReplicaMembershipState {
  const nodes = shown?.members ?? [];
  return {
    local: {
      instanceId: row as ReplicaInstanceId,
      displayName: displayName as ReplicaDisplayName,
      publicKey: writingKey as ReplicaDevicePublicKey,
      role: "founder",
    },
    founder: undefined,
    membership: { founder: undefined, nodes },
    members: nodes,
    revocations: [],
    localSequence: 0,
    pending: undefined,
    records: [],
    holds: projection.holds,
    heldSequence: projection.heldSequence,
    settledSlots: [...projection.settledSlots, ...(shown?.settled ?? [])],
    joinRequests: [],
    localAccepted: true,
    localFinished: false,
    unreadableRecorded: () => false,
    lastStoreFailure: undefined,
    joinRead: undefined,
    joinReadPassed: () => false,
    unfinishedLeaves: projection.unfinishedLeaves,
  };
}

/** Changes that sync has not taken in yet. One of its own that is not sent is still in its queue. */
export function libraryUnread(
  { computer, store }: Pick<LibraryView, "computer" | "store">,
  given: {
    readonly holds: ReplicaMembershipState["holds"];
    readonly queued: ReadonlySet<string>;
  },
): ReadonlyArray<Slot> {
  return [...changesHere(computer.stand(), store)].flatMap(({ kept, slot }) => {
    if (given.holds(slot.instanceId, slot.sequence)) return [];
    const isOver = kept.queueId === undefined || (kept.sent && !given.queued.has(kept.queueId));
    return isOver ? [slot] : [];
  });
}

/**
 * What still waits in sync's queue though the service has it, or had it until
 * somebody deleted it: the answer to it was lost, or an older journal was put
 * back. Each with its place in the row of this computer.
 */
export function* libraryArrived(
  { computer, store }: Pick<LibraryView, "computer" | "store">,
  queue: ReadonlyArray<ReplicaQueuedEntry>,
): Generator<{ readonly queued: ReplicaQueuedEntry; readonly slot: Slot }> {
  if (queue.length === 0) return;
  const waits = new Map(queue.map((queued) => [queued.queueId, queued]));
  for (const { kept, slot } of lockedOf(computer.stand(), store)) {
    const queued = kept.sent ? waits.get(kept.queueId ?? "") : undefined;
    if (queued !== undefined) yield { queued, slot };
  }
}

/** A deletion shows a version that it deletes, and says more than that one's own entry does. */
const DELETION_SAYS_MORE = 16 * 1024;

/** What was signed at these places. One that the person deleted here for good has no text any more. */
export function libraryReads(
  store: LibraryStore,
  slots: ReadonlyArray<Slot>,
): ReadonlyArray<ReplicaArtifactRead> {
  return slots.flatMap(({ instanceId, sequence }) => {
    const signed = store.signed(instanceId, sequence);
    if (signed === undefined) return [];
    const text = decodeConnectLibraryLockedText(signed.text);
    if (!("entry" in text)) return [];
    const entry = encodeReplicaEntry(text.entry);
    // One that is too long for that could be deleted without a word of it.
    if (entry.length > MAX_REPLICA_ARTIFACT_ENTRY_TEXT_LENGTH - DELETION_SAYS_MORE) return [];
    return [{ instanceId, sequence, entry: text.entry, text: entry }];
  });
}

/** What artifact sync has here of what is in the library. */
interface LibrarySyncedArtifacts {
  readonly holds: ReplicaMembershipState["holds"];
  readonly artifacts: ReplicaArtifactState;
  /** The version of an artifact that stands in a thread here. */
  readonly standsHere: (canvasId: string) => string | undefined;
}

/**
 * Whether sync is done with a change: it has it or refused it for good, or the
 * person deleted that very file here. What the place held before says nothing
 * of a later one, since that of a file that was never sent goes to the next.
 */
export const isLibraryDoneWith = (
  { artifacts, holds }: Pick<LibrarySyncedArtifacts, "artifacts" | "holds">,
  { digest, number, row }: LibraryFilePoint,
): boolean => {
  const { instanceId, sequence } = slotOf(row, number);
  return holds(instanceId, sequence) || artifacts.isErased(instanceId, sequence, digest);
};

/**
 * Forgets artifacts that a person deleted here for good just before Octant
 * stopped. Nothing of them is here any more, and sync is done with a change
 * that it neither has nor refused, or one was signed here and never sent. What
 * came of them from others after that stays. So does what this computer sent
 * and sync has no word of: its journal is an older one that was put back, and
 * takes that in again. `goes` is told of the changes that do not stay.
 */
export function libraryForgetPurged(
  store: LibraryStore,
  {
    artifacts,
    goes,
    holds,
    standsHere,
  }: LibrarySyncedArtifacts & Pick<Parameters<LibraryStore["forgetArtifacts"]>[1], "goes">,
): void {
  const applied = new Set(artifacts.applied.map(keyOf));
  const isRefused = ({ instanceId, sequence }: Slot) =>
    [...REPLICA_FINAL_ARTIFACT_REFUSALS].some((reason) =>
      artifacts.refusalRecorded(instanceId, sequence, reason),
    );
  const isDone = ({ file: { digest } }: KeptLockedFile, row: string, number: number) =>
    isLibraryDoneWith({ artifacts, holds }, { row, number, digest });
  const isErased = (kept: KeptLockedFile, row: string, number: number) => {
    const slot = slotOf(row, number);
    return isDone(kept, row, number) && !applied.has(keyOf(slot)) && !isRefused(slot);
  };
  const neverSent = ({ queueId, sent }: KeptLockedFile) => queueId !== undefined && !sent;
  const purged = new Set<string>();
  for (const [row, files] of store.rows) {
    for (const [number, kept] of files) {
      if (kept.kind !== "locked" || kept.about === undefined) continue;
      const { canvasId } = kept.about;
      const isHere = artifacts.artifact(canvasId as CanvasId) ?? standsHere(canvasId);
      if (isHere !== undefined) continue;
      if (neverSent(kept) || isErased(kept, row, number)) purged.add(canvasId);
    }
  }
  store.forgetArtifacts(purged, {
    cameSince: (kept, row, number) => !neverSent(kept) && !isDone(kept, row, number),
    goes,
  });
}

/**
 * The artifacts of which there are changes that sync is still to take in, as
 * once an older journal was put back. What a note deletes never comes.
 */
export function libraryStillToCome(
  store: LibraryStore,
  synced: Pick<LibrarySyncedArtifacts, "artifacts" | "holds">,
): ReadonlySet<string> {
  const deleted = new Set<string>();
  const changes: Array<{ readonly canvasId: string; readonly point: string }> = [];
  for (const [row, files] of store.rows) {
    for (const [number, kept] of files) {
      if (kept.kind !== "locked") continue;
      const { about, file } = kept;
      if (file.holds.kind === "note") {
        for (const gone of file.holds.gone) deleted.add(pointKeyOf(gone));
      }
      const point = { row, number, digest: file.digest };
      if (about === undefined || isLibraryDoneWith(synced, point)) continue;
      changes.push({ canvasId: about.canvasId, point: pointKeyOf(point) });
    }
  }
  return new Set(changes.flatMap(({ canvasId, point }) => (deleted.has(point) ? [] : [canvasId])));
}

/** What working out the deletions takes beside the library itself. */
export interface LibraryDeletionsGiven extends LibrarySyncedArtifacts {
  /** What the computer that writes a row is called. */
  readonly nameOf: (row: string) => string;
}

/**
 * What the notes say that does not show here yet, as the deletions that sync
 * knows. A note names files, and whoever wrote it had other versions than this
 * computer has, so each works out for itself what was deleted of its own: the
 * versions that it holds and the note names, and those that the person deleted
 * here for good before. One that the note does not name was made meanwhile, and
 * stands beside the deletion. Nothing goes by which artifact the note says that
 * it is about, so it cannot delete another unseen.
 */
export function libraryDeletions(
  view: Pick<LibraryView, "computer" | "store">,
  given: LibraryDeletionsGiven,
): ReadonlyArray<ReplicaArtifactRead> {
  const { computer, store } = view;
  return [...computer.stand().rows].flatMap(([row, { counts }]) =>
    counts.flatMap(({ holds, number }) => {
      if (holds.kind !== "note") return [];
      const note = store.file(row, number);
      // One that is not sent yet may be taken back, and another file come to its place.
      if (note?.kind !== "locked" || !note.sent) return [];
      const slot = slotOf(row, number);
      const versions = new Map<string, { named: Set<string>; forgotten: Set<string> }>();
      // Those that were written last first, as far as that can be told.
      for (const file of holds.gone.toSorted((one, other) => other.number - one.number)) {
        const { about, forgotten } = computer.heldAt(file) ?? {};
        const { canvasId = "", kind, versionId } = about ?? {};
        if (kind !== "artifact-version" || versionId === undefined) continue;
        const its = versions.get(canvasId) ?? { named: new Set(), forgotten: new Set() };
        versions.set(canvasId, its);
        its.named.add(versionId);
        if (forgotten === true) its.forgotten.add(versionId);
      }
      const { queueId } = note;
      return [...versions].flatMap(([canvasId, its]) =>
        deletionsOf(view, { canvasId: canvasId as CanvasId, ...its, queueId, slot }, given),
      );
    }),
  );
}

/** Of one artifact: none where it shows as deleted already, and several where so many stood. */
function deletionsOf(
  { store }: Pick<LibraryView, "store">,
  gone: {
    readonly canvasId: CanvasId;
    readonly named: ReadonlySet<string>;
    /** Those among them that the person deleted here for good, newest first. */
    readonly forgotten: ReadonlySet<string>;
    readonly slot: Slot;
    /** What this computer asked for the note by, where it wrote it. */
    readonly queueId: string | undefined;
  },
  { artifacts, nameOf, standsHere }: LibraryDeletionsGiven,
): ReadonlyArray<ReplicaArtifactRead> {
  const { canvasId, forgotten, named, queueId, slot } = gone;
  const { instanceId, sequence } = slot;
  const artifact = artifacts.artifact(canvasId);
  const held = (artifact?.versions ?? []).filter(({ versionId }) => named.has(String(versionId)));
  const last = newestFirst(standingOf(held));
  const [newest] = last;
  const publicKey = libraryWritingKey(store, instanceId);
  if (artifact === undefined || newest === undefined || publicKey === undefined) return [];
  const here = standsHere(canvasId);
  // Where the person deleted it, that goes for what stood there then, sent or not. A note
  // from an earlier time says nothing of that, and the one that does may not be there yet.
  const withdrawn = artifacts.withdrawn(canvasId);
  const isOfThat = queueId !== undefined && withdrawn?.notes.includes(queueId) === true;
  const stood = isOfThat ? withdrawn.versionId : undefined;
  const parents = new Set([
    ...(here !== undefined && named.has(here) ? [here] : []),
    ...(stood === undefined ? [] : [String(stood)]),
    ...last.map(({ versionId }) => String(versionId)),
  ]);
  for (const { parentVersionIds } of artifact.tombstones) {
    for (const versionId of parentVersionIds) parents.delete(String(versionId));
  }
  if (parents.size === 0) return [];
  // By these a computer that was away for the rest knows what a restored version comes after.
  const all = [...new Set([...parents, ...forgotten])]
    .slice(0, Math.max(parents.size, REPLICA_MAX_PARENTS))
    .map((versionId) => ({ versionId: versionId as CanvasVersionId }));
  const { bundle } = newest;
  const reads: ReplicaArtifactRead[] = [];
  for (let from = 0; from < all.length; from += REPLICA_MAX_PARENTS) {
    try {
      const entry = replicaArtifactEntryFor(
        {
          kind: "artifact-tombstone",
          artifact: {
            canvasId,
            hostId: bundle.octant.hostId as HostId,
            projectName: artifact.projectName,
          },
          parents: all.slice(from, from + REPLICA_MAX_PARENTS),
          bundle,
        },
        {
          instanceId,
          sequence,
          displayName: nameOf(instanceId) as ReplicaDisplayName,
          publicKey: publicKey as ReplicaDevicePublicKey,
        },
      );
      const text = encodeReplicaEntry(entry);
      if (text.length > MAX_REPLICA_ARTIFACT_ENTRY_TEXT_LENGTH) return [];
      reads.push({ instanceId, sequence, entry, text, isOfNote: true });
    } catch {
      // It is journaled for good, so one that would not be read again is not begun with.
      return [];
    }
  }
  return reads;
}

/** Those that no other of them was made from. */
function standingOf(
  versions: ReadonlyArray<ReplicaSyncedVersion>,
): ReadonlyArray<ReplicaSyncedVersion> {
  const revised = new Set(versions.flatMap(({ parentVersionIds }) => parentVersionIds));
  return versions.filter(({ versionId }) => !revised.has(String(versionId)));
}

const madeAt = ({ bundle }: ReplicaSyncedVersion): number => Date.parse(bundle.octant.createdAt);
const newestFirst = (
  versions: ReadonlyArray<ReplicaSyncedVersion>,
): ReadonlyArray<ReplicaSyncedVersion> =>
  versions.toSorted((one, other) => madeAt(other) - madeAt(one));

/** How much of the room there each part of it takes, as far as this computer can tell. */
interface LibraryTaken {
  readonly byArtifact: ReadonlyMap<string, TakenByArtifact>;
  /** Key files, and notes about what was deleted. */
  readonly own: number;
  /** What this computer deleted, until it is gone from there, and what stays there of it. */
  readonly going: number;
  readonly kept: number;
  /** What notes say is deleted, and what may be there all the same. */
  readonly deleted: number;
}
interface TakenByArtifact {
  /** All that go with it, also one that the service lost and gets back, or that is on its way. */
  readonly versions: Set<string>;
  bytes: number;
  isPurged: boolean;
}

function libraryTaken({ computer, store, sync }: LibraryView): LibraryTaken {
  const standing = computer.stand();
  const isDeleted = libraryDeleted(standing);
  const pointsOf = (all: LibraryView["sync"]["going"]) =>
    new Set(all.flatMap(({ files }) => files.map(pointKeyOf)));
  const [isGoing, isKept] = [pointsOf(sync.going), pointsOf(sync.kept)];
  // It may have lost some, which is here and takes up nothing there.
  const heads = new Map<string, number>(sync.state?.rows.map(({ newest, row }) => [row, newest]));
  const byArtifact = new Map<string, TakenByArtifact>();
  const taken = { own: 0, going: 0, kept: 0, deleted: 0 };
  for (const [row, { counts }] of standing.rows) {
    for (const file of counts) {
      const kept = store.file(row, file.number);
      if (kept === undefined || kept.kind === "shut") continue;
      const isThere = kept.sent && file.number <= (heads.get(row) ?? 0);
      if (kept.kind === "keys") {
        if (isThere) taken.own += Buffer.byteLength(JSON.stringify(kept.stored), "utf8");
        continue;
      }
      const { about, encloses, forgotten } = kept;
      const size = isThere ? kept.size : 0;
      const canvasId = (about ?? encloses)?.canvasId;
      const point = pointKeyOf({ row, number: file.number, digest: file.digest });
      if (canvasId === undefined) taken.own += size;
      else if (isGoing.has(point)) taken.going += size;
      else if (isKept.has(point)) taken.kept += size;
      else if (isDeleted(row, file)) taken.deleted += size;
      else {
        const its = byArtifact.get(canvasId) ?? { versions: new Set(), bytes: 0, isPurged: false };
        byArtifact.set(canvasId, its);
        its.bytes += size;
        if (about?.versionId !== undefined) its.versions.add(about.versionId);
        if (forgotten === true) its.isPurged = true;
      }
    }
  }
  for (const [canvasId, { bytes }] of byArtifact) if (bytes === 0) byArtifact.delete(canvasId);
  return { byArtifact, ...taken };
}

const pointKeyOf = ({ digest, number, row }: LibraryFilePoint): string =>
  `${row}/${String(number)}/${digest}`;

const markOf = ({ versions }: TakenByArtifact): string =>
  createHash("sha256")
    .update([...versions].sort().join())
    .digest("base64url");

/** What marks the versions that go with an artifact now, or nothing where it is not listed. */
export function libraryArtifactMark(view: LibraryView, canvasId: string): string | undefined {
  const its = libraryTaken(view).byArtifact.get(canvasId);
  return its === undefined ? undefined : markOf(its);
}

const MOST_TITLE = 250;

/** On one line, and without what turns around the text that it stands in. */
const titleOf = (title: string): string =>
  [...title.replace(/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}\s]+/gu, " ").trim()]
    .slice(0, MOST_TITLE)
    .join("") || "Untitled";

/** What takes up the room there, as far as this computer can tell. */
export function libraryRoom(
  view: LibraryView,
  artifacts: ReplicaArtifactState,
): ConnectLibraryHostRoom {
  const { byArtifact, deleted, going, kept, own } = libraryTaken(view);
  const { state, undeleted } = view.sync;
  const all = [...byArtifact]
    .map(([id, its]) => {
      const canvasId = id as CanvasId;
      const [newest] = newestFirst(artifacts.artifact(canvasId)?.versions ?? []);
      return {
        canvasId,
        ...(newest === undefined ? {} : { title: titleOf(newest.bundle.octant.title) }),
        ...(its.isPurged && newest === undefined ? { isPurged: true as const } : {}),
        versions: its.versions.size,
        mark: markOf(its),
        bytes: its.bytes,
      };
    })
    .sort((one, other) => other.bytes - one.bytes || (one.canvasId < other.canvasId ? -1 : 1));
  const others = all.slice(CONNECT_LIBRARY_HOST_MOST_LISTED);
  const sumOf = (some: ReadonlyArray<{ readonly bytes: number }>) =>
    some.reduce((sum, { bytes }) => sum + bytes, 0);
  const rest = Math.max(0, (state?.space.bytes ?? 0) - own - going - kept - sumOf(all));
  // What another computer deleted is there until that one has had it dropped.
  const theirs = undeleted > 0 ? Math.min(rest, deleted) : 0;
  return {
    artifacts: all.slice(0, CONNECT_LIBRARY_HOST_MOST_LISTED),
    ...(others.length === 0 ? {} : { others: { artifacts: others.length, bytes: sumOf(others) } }),
    ownBytes: own,
    goingBytes: going + theirs,
    ...(kept === 0 ? {} : { keptBytes: kept }),
    shutBytes: rest - theirs,
  };
}
