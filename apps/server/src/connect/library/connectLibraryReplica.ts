// The artifact library as artifact sync meets it. Sync asks who shares a
// replica, which places in it are settled and what is new there, and gets the
// same answers here that a folder or a bucket gives it: each row is a computer,
// and each file in it a place. What counts was worked out before, so nothing
// is judged here, and nothing is asked of the service.
// docs/design/connect-artifact-library.md owns the rules, and
// docs/design/artifact-replica-sync.md how an entry applies.

import type { CanvasId, CanvasVersionId } from "@octant/contracts/canvas";
import { decodeConnectLibraryLockedText } from "@octant/contracts/connect-library";
import {
  CONNECT_LIBRARY_HOST_MOST_LISTED,
  type ConnectLibraryHostRoom,
} from "@octant/contracts/connect-library-host";
import type { HostId } from "@octant/contracts/host";
import {
  encodeReplicaEntry,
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
   * Places that hold no change to a text, and those that somebody's comment came after
   * and that will never come: in a row that is over or stopped before there,
   * or that have been missing for a while.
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

/** Locked files that count and were not deleted, by row. */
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

/** The lists of what versions show, and the pieces of that, which are in the library. */
export function* libraryEnclosedFiles({
  computer,
  store,
}: Pick<LibraryView, "computer" | "store">): Generator<LibraryEnclosedFile> {
  for (const { kept, slot } of thereOf(computer.stand(), store)) {
    if (kept.encloses !== undefined) yield { row: slot.instanceId, ...kept.encloses };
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
    const { encloses, forgotten } = kept;
    if (encloses?.kind !== "shows" || forgotten === true) continue;
    yield { slot, shows: { row: slot.instanceId, ...encloses } };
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
  const changes = [...changesOf(computer.stand(), store)].map(({ slot }) => slot);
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
  return [...changesOf(computer.stand(), store)].flatMap(({ kept, slot }) => {
    if (given.holds(slot.instanceId, slot.sequence)) return [];
    const isOver = kept.queueId === undefined || (kept.sent && !given.queued.has(kept.queueId));
    return isOver ? [slot] : [];
  });
}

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
    if (entry.length > MAX_REPLICA_ARTIFACT_ENTRY_TEXT_LENGTH) return [];
    return [{ instanceId, sequence, entry: text.entry, text: entry }];
  });
}

/** What artifact sync has here of what is in the library. */
interface LibrarySynced {
  readonly holds: ReplicaMembershipState["holds"];
  readonly artifacts: ReplicaArtifactState;
  /** The version of an artifact that stands in a thread here. */
  readonly standsHere: (canvasId: string) => string | undefined;
}

/**
 * Artifacts that a person deleted here for good: sync has had a version of
 * each, and knows nothing of them any more.
 */
export function libraryPurged(
  store: LibraryStore,
  { artifacts, holds, standsHere }: LibrarySynced,
): ReadonlySet<string> {
  const purged = new Set<string>();
  const isRefused = ({ instanceId, sequence }: Slot) =>
    [...REPLICA_FINAL_ARTIFACT_REFUSALS].some((reason) =>
      artifacts.refusalRecorded(instanceId, sequence, reason),
    );
  for (const [row, files] of store.rows) {
    for (const [number, kept] of files) {
      if (kept.kind !== "locked" || kept.about?.versionId === undefined) continue;
      const { canvasId } = kept.about;
      const slot = slotOf(row, number);
      if (!holds(slot.instanceId, slot.sequence) || isRefused(slot)) continue;
      const isHere = artifacts.artifact(canvasId as CanvasId) ?? standsHere(canvasId);
      if (isHere === undefined) purged.add(canvasId);
    }
  }
  return purged;
}

/** What working out the deletions takes beside the library itself. */
export interface LibraryDeletionsGiven extends LibrarySynced {
  /** What the computer that writes a row is called. */
  readonly nameOf: (row: string) => string;
}

/**
 * What the notes say that sync has not taken in yet, as the deletions that it
 * knows. A note names files, and whoever wrote it had other versions than this
 * computer has, so each works out for itself what was deleted of its own: the
 * versions that it holds and the note names. One that the note does not name
 * was made meanwhile, and stands beside the deletion.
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
      const slot = slotOf(row, number);
      // One that is not sent yet may be taken back, and another file come to its place.
      if (note?.kind !== "locked" || !note.sent) return [];
      if (given.holds(slot.instanceId, slot.sequence)) return [];
      const versions = holds.gone.flatMap((file) => {
        const about = computer.heldAt(file)?.about;
        return about?.kind === "artifact-version" ? [about] : [];
      });
      const canvasId = versions[0]?.canvasId;
      if (canvasId === undefined) return [];
      const named = new Set(
        versions.flatMap((each) =>
          each.canvasId === canvasId && each.versionId !== undefined ? [each.versionId] : [],
        ),
      );
      const read = deletionOf(view, { canvasId: canvasId as CanvasId, named, slot }, given);
      return read === undefined ? [] : [read];
    }),
  );
}

/** How many versions a deletion says that it was taken from. */
const MOST_PARENTS = 16;

function deletionOf(
  { computer, store }: Pick<LibraryView, "computer" | "store">,
  gone: { readonly canvasId: CanvasId; readonly named: ReadonlySet<string>; readonly slot: Slot },
  { artifacts, nameOf, standsHere }: LibraryDeletionsGiven,
): ReplicaArtifactRead | undefined {
  const { canvasId, named, slot } = gone;
  const { instanceId, sequence } = slot;
  const artifact = artifacts.artifact(canvasId);
  const held = (artifact?.versions ?? []).filter(({ versionId }) => named.has(String(versionId)));
  const last = newestFirst(standingOf(held));
  const [newest] = last;
  const publicKey = libraryWritingKey(store, instanceId);
  if (artifact === undefined || newest === undefined || publicKey === undefined) return undefined;
  const here = standsHere(canvasId);
  // Where the person deleted it, that goes for what stood there then, sent or not.
  const isOwn = instanceId === computer.row;
  const parents = new Set([
    ...(here !== undefined && named.has(here) ? [here] : []),
    ...(isOwn ? [artifacts.withdrawnAt(canvasId)].filter((each) => each !== undefined) : []),
    ...last.map(({ versionId }) => String(versionId)),
  ]);
  const { bundle } = newest;
  try {
    const entry = replicaArtifactEntryFor(
      {
        kind: "artifact-tombstone",
        artifact: {
          canvasId,
          hostId: bundle.octant.hostId as HostId,
          projectName: artifact.projectName,
        },
        parents: [...parents].slice(0, MOST_PARENTS).map((versionId) => ({
          versionId: versionId as CanvasVersionId,
        })),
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
    if (text.length > MAX_REPLICA_ARTIFACT_ENTRY_TEXT_LENGTH) return undefined;
    return { instanceId, sequence, entry, text };
  } catch {
    // It is journaled for good, so one that would not be read again is not begun with.
    return undefined;
  }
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

/** What takes up the room there, as far as this computer can tell. */
export function libraryRoom(
  { computer, store, sync }: LibraryView,
  artifacts: ReplicaArtifactState,
): ConnectLibraryHostRoom {
  const standing = computer.stand();
  const isDeleted = libraryDeleted(standing);
  const going = new Set(sync.going.flatMap(({ files }) => files.map(pointKeyOf)));
  const byArtifact = new Map<
    string,
    { readonly versions: Set<string>; bytes: number; isPurged: boolean }
  >();
  let ownBytes = 0;
  let goingBytes = 0;
  for (const [row, { counts }] of standing.rows) {
    for (const file of counts) {
      const kept = store.file(row, file.number);
      if (kept === undefined || kept.kind === "shut" || !kept.sent) continue;
      if (kept.kind === "keys") {
        ownBytes += Buffer.byteLength(JSON.stringify(kept.stored), "utf8");
        continue;
      }
      const { about, encloses, forgotten, size } = kept;
      const canvasId = (about ?? encloses)?.canvasId;
      if (canvasId === undefined) {
        ownBytes += size;
        continue;
      }
      if (going.has(pointKeyOf({ row, number: file.number, digest: file.digest }))) {
        goingBytes += size;
        continue;
      }
      if (isDeleted(row, file)) continue;
      const its = byArtifact.get(canvasId) ?? { versions: new Set(), bytes: 0, isPurged: false };
      byArtifact.set(canvasId, its);
      its.bytes += size;
      if (about?.versionId !== undefined) its.versions.add(about.versionId);
      if (forgotten === true) its.isPurged = true;
    }
  }
  const all = [...byArtifact]
    .map(([id, { bytes, isPurged, versions }]) => {
      const canvasId = id as CanvasId;
      const [newest] = newestFirst(artifacts.artifact(canvasId)?.versions ?? []);
      const title = newest?.bundle.octant.title.slice(0, 500);
      return {
        canvasId,
        ...(title === undefined ? {} : { title }),
        ...(isPurged && title === undefined ? { isPurged: true as const } : {}),
        versions: versions.size,
        bytes,
      };
    })
    .sort((one, other) => other.bytes - one.bytes || (one.canvasId < other.canvasId ? -1 : 1));
  const others = all.slice(CONNECT_LIBRARY_HOST_MOST_LISTED);
  const sumOf = (some: ReadonlyArray<{ readonly bytes: number }>) =>
    some.reduce((sum, { bytes }) => sum + bytes, 0);
  const told = ownBytes + goingBytes + sumOf(all);
  return {
    artifacts: all.slice(0, CONNECT_LIBRARY_HOST_MOST_LISTED),
    ...(others.length === 0 ? {} : { others: { artifacts: others.length, bytes: sumOf(others) } }),
    ownBytes,
    goingBytes,
    shutBytes: Math.max(0, (sync.state?.space.bytes ?? 0) - told),
  };
}

const pointKeyOf = ({ digest, number, row }: LibraryFilePoint): string =>
  `${row}/${String(number)}/${digest}`;
