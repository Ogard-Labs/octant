import { Schema } from "effect";
import type { MobileThreadViews } from "@octant/contracts";
import type { MobileInboxRow } from "@octant/client-runtime";
import type { KeptPairing } from "./keptThreads";
import { filterThreads } from "./threadFilters";

export interface CollectionMember {
  readonly hostId: string;
  readonly filterId: string;
}

export interface ThreadCollection {
  readonly id: string;
  readonly name: string;
  readonly members: ReadonlyArray<CollectionMember>;
}

const decode = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      members: Schema.Array(
        Schema.Struct({
          hostId: Schema.String,
          filterId: Schema.String,
          hostKeyFingerprint: Schema.String,
          keyId: Schema.String,
        }),
      ),
    }),
  ),
);
export type BoundCollection = ReturnType<typeof decode>[number];

export function stillPaired(collection: BoundCollection, hosts: ReadonlyArray<KeptPairing>) {
  return (
    collection.members.length > 0 &&
    collection.members.every((m) =>
      hosts.some(
        (h) =>
          h.hostId === m.hostId &&
          h.hostKeyFingerprint === m.hostKeyFingerprint &&
          h.keyId === m.keyId,
      ),
    )
  );
}

export function restoreCollections(text: string | null, hosts: ReadonlyArray<KeptPairing>) {
  const stored = decode(JSON.parse(text ?? "[]"));
  return stored.filter((c) => stillPaired(c, hosts));
}

export function memberView(
  member: CollectionMember,
  views: ReadonlyMap<string, MobileThreadViews>,
) {
  return views.get(member.hostId)?.filters.find((f) => f.id === member.filterId);
}

/** Match the opaque IDs published to widgets. A stale collection cannot open a subset. */
export function activityViews(
  views: ReadonlyMap<string, MobileThreadViews>,
  collections: ReadonlyArray<ThreadCollection>,
): ReadonlyArray<ThreadCollection> {
  return [
    ...collections.filter(
      (c) => c.members.length > 0 && c.members.every((m) => memberView(m, views)),
    ),
    ...[...views].flatMap(([hostId, host]) =>
      host.filters.flatMap((filter) =>
        filter.id
          ? [
              {
                id: hostId + ":" + filter.id,
                name: filter.name,
                members: [{ hostId, filterId: filter.id }],
              },
            ]
          : [],
      ),
    ),
  ];
}

/** Project IDs, filter IDs and even thread IDs can coincide on two computers.
 * Use the original row objects so overlapping filters count a thread only once. */
export function collectionRows(
  rows: ReadonlyArray<MobileInboxRow>,
  collection: ThreadCollection | undefined,
  views: ReadonlyMap<string, MobileThreadViews>,
) {
  const matches = new Set<MobileInboxRow>();
  for (const member of collection?.members ?? []) {
    const view = memberView(member, views);
    if (!view) continue;
    const hostId = member.hostId;
    for (const row of filterThreads(rows, {
      hostId,
      mode: view.mode,
      project: "all",
      saved: { hostId, projectIds: view.projectIds },
    }))
      matches.add(row);
  }
  return rows.filter((row) => matches.has(row));
}
