import { randomUUID } from "node:crypto";
import { decodeUtcTimestamp } from "@octant/contracts";
import {
  PERSON_MEMORY_MAX_ENTRIES,
  PersonMemoryEntryId,
  type PersonMemorySyncSnapshot,
} from "@octant/contracts/person-memory";
import { Schema } from "effect";
import { expect, it } from "vitest";
import { mergeMemoryContributions } from "./personMemorySyncPolicy";

const time = decodeUtcTimestamp("2026-11-01T09:00:00.000Z");
const entryId = Schema.decodeUnknownSync(PersonMemoryEntryId);
const newId = () => entryId(randomUUID());

it("keeps edited notes and evicts the oldest unedited note in revision order across computers", () => {
  const own = "a".repeat(64);
  const peer = "b".repeat(64);
  const entries = Array.from({ length: PERSON_MEMORY_MAX_ENTRIES }, (_, index) => ({
    id: newId(),
    kind: "preference" as const,
    content: `Preference number ${index}`,
    createdAt: time,
    updatedAt: time,
    revision: index + 1,
    edited: index === 0,
    sources: [{ computer: own, localEntry: newId(), source: "c".repeat(64), learnedAt: time }],
  }));
  const input = {
    computer: peer,
    contributions: [
      {
        id: newId(),
        kind: "preference" as const,
        content: "The newest preference",
        edited: false,
        sources: [{ source: "d".repeat(64), learnedAt: time }],
      },
    ],
    now: time,
    newId,
  };
  const snapshot: PersonMemorySyncSnapshot = {
    generation: randomUUID(),
    revision: PERSON_MEMORY_MAX_ENTRIES,
    erasureRevision: 0,
    entries,
  };
  const next = mergeMemoryContributions({ snapshot, ...input });
  expect(next?.entries).toHaveLength(PERSON_MEMORY_MAX_ENTRIES);
  expect(next?.erasureRevision).toBe(PERSON_MEMORY_MAX_ENTRIES + 1);
  const content = next?.entries.map((entry) => entry.content);
  expect(content).toContain("Preference number 0");
  expect(content).not.toContain("Preference number 1");
  expect(content).toContain("The newest preference");
  const allEdited = { ...snapshot, entries: entries.map((entry) => ({ ...entry, edited: true })) };
  expect(mergeMemoryContributions({ snapshot: allEdited, ...input })).toBe(allEdited);
});
