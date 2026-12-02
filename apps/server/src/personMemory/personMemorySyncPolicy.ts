import { createHash } from "node:crypto";
import type { UtcTimestamp } from "@octant/contracts";
import {
  PERSON_MEMORY_MAX_ENTRIES,
  PERSON_MEMORY_MAX_SOURCES,
  type PersonMemoryEntryId,
  type PersonMemorySyncContribution,
  type PersonMemorySyncOrigins,
  type PersonMemorySyncPending,
  type PersonMemorySyncRequest,
  type PersonMemorySyncSnapshot,
} from "@octant/contracts/person-memory";
import { sameMemory } from "@octant/domain/person-memory-policy";

export function memorySourceFingerprint(source: {
  readonly mode: string;
  readonly threadId: string;
}): string {
  return createHash("sha256")
    .update(`octant:memory-source:${source.mode}:${source.threadId}`)
    .digest("hex");
}

export function emptyMemorySnapshot(generation: string): PersonMemorySyncSnapshot {
  return { generation, revision: 0, erasureRevision: 0, entries: [] };
}

export function applyMemoryErasures(
  snapshot: PersonMemorySyncSnapshot,
  generation: string | undefined,
  pending: PersonMemorySyncPending,
  nextGeneration: () => string,
): PersonMemorySyncSnapshot {
  if (generation !== snapshot.generation) return snapshot;
  const revision = snapshot.revision + 1;
  if (pending.forgetGeneration === generation) {
    return { generation: nextGeneration(), revision, erasureRevision: revision, entries: [] };
  }
  const ids = new Set(pending.deleted);
  const entries = snapshot.entries.filter((entry) => !ids.has(entry.id));
  return entries.length === snapshot.entries.length
    ? snapshot
    : { ...snapshot, revision, erasureRevision: revision, entries };
}

export function memoryOrigins(
  contributions: ReadonlyArray<PersonMemorySyncContribution>,
): PersonMemorySyncOrigins {
  return contributions.map(({ id, sources }) => ({
    id,
    sources: sources.map(({ source }) => source),
  }));
}

export function retainMemoryOrigins(
  snapshot: PersonMemorySyncSnapshot,
  computer: string,
  origins: PersonMemorySyncOrigins,
  authority: boolean,
  withdraw = false,
): PersonMemorySyncSnapshot {
  const present = new Map(origins.map(({ id, sources }) => [id, new Set(sources)]));
  const revision = authority ? snapshot.revision + 1 : snapshot.revision;
  const entries = snapshot.entries.flatMap((entry) => {
    const sources = entry.sources.filter(
      (source) =>
        source.computer !== computer ||
        (present.get(source.localEntry)?.has(source.source) === true) !== withdraw,
    );
    if (sources.length === 0) return [];
    if (sources.length === entry.sources.length) return [entry];
    return [{ ...entry, sources, revision: authority ? revision : entry.revision }];
  });
  if (
    entries.length === snapshot.entries.length &&
    entries.every((entry, i) => entry === snapshot.entries[i])
  ) {
    return snapshot;
  }
  return {
    ...snapshot,
    entries,
    revision,
    erasureRevision: authority ? revision : snapshot.erasureRevision,
  };
}

export function withdrawnMemoryOrigins(
  snapshot: PersonMemorySyncSnapshot,
  computer: string,
  allowed: PersonMemorySyncOrigins,
  pending: PersonMemorySyncOrigins,
): PersonMemorySyncOrigins {
  const present = new Map(allowed.map(({ id, sources }) => [id, new Set(sources)]));
  const removed = new Map(pending.map(({ id, sources }) => [id, new Set(sources)]));
  for (const entry of snapshot.entries) {
    for (const { computer: owner, localEntry, source } of entry.sources) {
      if (owner !== computer || present.get(localEntry)?.has(source) === true) continue;
      const sources = removed.get(localEntry) ?? new Set();
      sources.add(source);
      removed.set(localEntry, sources);
    }
  }
  return [...removed].map(([id, sources]) => ({ id, sources: [...sources] }));
}

/** The owner computer serializes accepted changes against one exact revision. */
export function mergeMemoryContributions(input: {
  readonly snapshot: PersonMemorySyncSnapshot;
  readonly computer: string;
  readonly contributions: ReadonlyArray<PersonMemorySyncContribution>;
  readonly edit?: Extract<PersonMemorySyncRequest, { kind: "push" }>["edit"];
  readonly now: UtcTimestamp;
  readonly newId: () => PersonMemoryEntryId;
}): PersonMemorySyncSnapshot | undefined {
  const { snapshot, computer, contributions, edit, now, newId } = input;
  const revision = snapshot.revision + 1;
  if (
    edit !== undefined &&
    !snapshot.entries.some((entry) => entry.id === edit.id && entry.revision === edit.revision)
  ) {
    return undefined;
  }
  if (
    edit !== undefined &&
    snapshot.entries.some(
      (entry) => entry.id !== edit.id && sameMemory(entry.content, edit.content),
    )
  ) {
    return undefined;
  }
  const retained = retainMemoryOrigins(snapshot, computer, memoryOrigins(contributions), true);
  const entries = [...retained.entries];
  let erased = retained !== snapshot;
  for (const candidate of contributions) {
    const sources = candidate.sources.map((source) => ({
      ...source,
      computer,
      localEntry: candidate.id,
    }));
    const index = entries.findIndex((entry) =>
      entry.sources.some(
        (source) => source.computer === computer && source.localEntry === candidate.id,
      ),
    );
    const match =
      index >= 0
        ? index
        : entries.findIndex((entry) => sameMemory(entry.content, candidate.content));
    const current = entries[match];
    if (current === undefined) {
      if (entries.length >= PERSON_MEMORY_MAX_ENTRIES) {
        const oldest = entries
          .filter((entry) => !entry.edited && entry.id !== edit?.id)
          .sort(
            (left, right) =>
              left.createdAt.localeCompare(right.createdAt) ||
              left.revision - right.revision ||
              left.id.localeCompare(right.id),
          )[0];
        if (oldest === undefined) continue;
        entries.splice(entries.indexOf(oldest), 1);
        erased = true;
      }
      entries.push({
        id: newId(),
        kind: candidate.kind,
        content: candidate.content,
        edited: candidate.edited,
        createdAt: now,
        updatedAt: now,
        revision,
        sources,
      });
    } else {
      const added = sources.filter(
        (candidateSource) =>
          !current.sources.some(
            (source) =>
              source.computer === candidateSource.computer &&
              source.localEntry === candidateSource.localEntry &&
              source.source === candidateSource.source,
          ),
      );
      const edited = current.edited || candidate.edited;
      if (
        edited === current.edited &&
        (added.length === 0 || current.sources.length >= PERSON_MEMORY_MAX_SOURCES)
      )
        continue;
      entries[match] = {
        ...current,
        edited,
        updatedAt: now,
        revision,
        sources: [...current.sources, ...added].slice(0, PERSON_MEMORY_MAX_SOURCES),
      };
    }
  }
  if (edit !== undefined) {
    const index = entries.findIndex((entry) => entry.id === edit.id);
    const current = entries[index];
    if (current === undefined) return undefined;
    entries[index] = { ...current, content: edit.content, edited: true, updatedAt: now, revision };
  }
  if (
    !erased &&
    entries.length === snapshot.entries.length &&
    entries.every((entry, i) => entry === snapshot.entries[i])
  )
    return snapshot;
  return {
    ...snapshot,
    entries,
    revision,
    erasureRevision: erased ? revision : snapshot.erasureRevision,
  };
}
