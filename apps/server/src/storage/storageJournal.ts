import { createHash, randomUUID } from "node:crypto";
import { Schema } from "effect";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { Journal } from "../persistence/journal";

const id = Schema.String.check(Schema.isGUID());
const hash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
export const ProfileRecord = Schema.Struct({
  profileId: id,
  kind: Schema.Literals([
    "local",
    "jottacloud",
    "google-drive",
    "onedrive",
    "dropbox",
    "webdav",
    "s3",
  ]),
  generation: Schema.Int.check(Schema.isGreaterThan(0)),
  access: Schema.Literals(["read", "write"]),
  selectionRef: id,
  active: Schema.Boolean,
});
export const LinkRecord = Schema.Struct({
  threadId: id,
  linkId: id,
  attachmentDigest: Schema.optional(hash),
  profileId: id,
  fileRef: id,
  binding: hash,
  recipient: hash,
  posture: hash,
  paused: Schema.optional(Schema.Boolean),
  scope: Schema.Literals(["file", "selection"]),
  policy: Schema.Literals(["review", "remember"]),
  operation: Schema.Literal("replace"),
  revision: hash,
  active: Schema.Boolean,
});
export const HistoryPolicy = Schema.Struct({ threadId: id, enabled: Schema.Boolean });
export const HistoryEvent = Schema.Struct({
  threadId: id,
  entryId: id,
  operationId: id,
  phase: Schema.Literals(["captured", "confirmed", "restored", "removed"]),
});
export type ProfileRecord = typeof ProfileRecord.Type;
export type LinkRecord = typeof LinkRecord.Type;
const decodeLink = Schema.decodeUnknownSync(LinkRecord);
export function digest(value: string | Uint8Array) {
  return createHash("sha256").update(value).digest("hex");
}

function load<T>(journal: Journal, aggregateType: string, decode: (value: unknown) => T) {
  const records = new Map<string, T>();
  let afterSequence = 0;
  for (;;) {
    const events = journal.replayAggregateType({ aggregateType, afterSequence, limit: 500 });
    for (const event of events) {
      records.set(event.aggregateId, decode(event.payload));
      afterSequence = event.globalSequence;
    }
    if (events.length < 500) return records;
  }
}

/** The index is disposable. There is no secret material or file content in an event. */
export class StorageJournal {
  readonly #journal: Journal;
  readonly profiles: ReadonlyMap<string, ProfileRecord>;
  readonly links: ReadonlyMap<string, LinkRecord>;
  readonly #profiles: Map<string, ProfileRecord>;
  readonly #links: Map<string, LinkRecord>;
  constructor(journal: Journal) {
    this.#journal = journal;
    this.profiles = this.#profiles = load(
      journal,
      "storage-profile",
      Schema.decodeUnknownSync(ProfileRecord),
    );
    this.links = this.#links = load(journal, "storage-link", decodeLink);
  }
  #append(aggregateType: string, aggregateId: string, eventName: string, payload: unknown) {
    const aggregate = { aggregateType, aggregateId };
    const expectedVersion = this.#journal.latestAggregateEvent(aggregate)?.aggregateVersion ?? 0;
    this.#journal.append({
      aggregate,
      expectedVersion,
      events: [
        {
          eventId: randomUUID(),
          eventName,
          eventVersion: 1,
          correlationId: randomUUID(),
          actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
          occurredAt: new Date().toISOString(),
          payload,
        },
      ],
    });
  }
  profile(next: ProfileRecord) {
    const previous = this.profiles.get(next.profileId);
    if (next.generation !== (previous?.generation ?? 0) + 1 || previous?.active === false)
      throw new Error("Retired profile");
    this.#append("storage-profile", next.profileId, "storage.profile-changed", next);
    this.#profiles.set(next.profileId, next);
  }
  link(next: LinkRecord, previous: LinkRecord | undefined, receipt?: () => void) {
    if (this.links.get(next.linkId) !== previous || previous?.active === false)
      throw new Error("Stale grant");
    this.#journal.transaction(() => {
      this.#append("storage-link", next.linkId, "storage.link-changed", next);
      receipt?.();
    });
    this.#links.set(next.linkId, next);
  }
  // A save can commit a new binding before cleanup of the old one succeeds.
  // Recover every reference owned by this link before its journal is erased.
  fileRefsForPurge(link: LinkRecord): ReadonlySet<string> {
    const refs = new Set<string>();
    let afterVersion = 0;
    for (;;) {
      const events = this.#journal.replayAggregate({
        aggregateType: "storage-link",
        aggregateId: link.linkId,
        afterVersion,
        limit: 500,
      });
      for (const event of events) {
        const record = decodeLink(event.payload);
        if (record.threadId !== link.threadId || record.linkId !== link.linkId)
          throw new Error("Mismatched storage link");
        refs.add(record.fileRef);
        afterVersion = event.aggregateVersion;
      }
      if (events.length < 500) return refs;
    }
  }
  hasHistoryPolicy(threadId: string) {
    return !!this.#journal.latestAggregateEvent({
      aggregateType: "storage-history-policy",
      aggregateId: threadId,
    });
  }
  historyEnabled(threadId: string) {
    const head = this.#journal.latestAggregateEvent({
      aggregateType: "storage-history-policy",
      aggregateId: threadId,
    });
    return head !== undefined && Schema.decodeUnknownSync(HistoryPolicy)(head.payload).enabled;
  }
  historyPolicy(threadId: string, enabled: boolean) {
    this.#append("storage-history-policy", threadId, "storage.history-policy-changed", {
      threadId,
      enabled,
    });
  }
  historyRetired(entryId: string) {
    const head = this.#journal.latestAggregateEvent({
      aggregateType: "storage-history-entry",
      aggregateId: entryId,
    });
    return !head || Schema.decodeUnknownSync(HistoryEvent)(head.payload).phase === "removed";
  }
  historyEntries(threadId: string) {
    const entries = load(
      this.#journal,
      "storage-history-entry",
      Schema.decodeUnknownSync(HistoryEvent),
    );
    return [...entries.values()].filter(
      (entry) => entry.threadId === threadId && entry.phase !== "removed",
    );
  }
  historyEvent(event: typeof HistoryEvent.Type) {
    this.#append("storage-history-entry", event.entryId, "storage.history-entry-changed", event);
  }
}
