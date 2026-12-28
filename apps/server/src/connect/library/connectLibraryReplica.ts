// The artifact library as artifact sync meets it. Sync asks who shares a
// replica, which places in it are settled and what is new there, and gets the
// same answers here that a folder or a bucket gives it: each row is a computer,
// and each file in it a place. What counts was worked out before, so nothing
// is judged here, and nothing is asked of the service.
// docs/design/connect-artifact-library.md owns the rules, and
// docs/design/artifact-replica-sync.md how an entry applies.

import { decodeConnectLibraryLockedText } from "@octant/contracts/connect-library";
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
import { MAX_REPLICA_ARTIFACT_ENTRY_TEXT_LENGTH } from "../../replica/replicaArtifactEvents";
import type { ReplicaMembershipState } from "../../replica/replicaMembershipProjection";
import type { ReplicaArtifactRead, Slot } from "../../replica/replicaMembershipService";
import type { LibraryComputer } from "./connectLibraryComputer";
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
