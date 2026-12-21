import { Schema } from "effect";
import type { MobileThreadViews } from "@octant/contracts";
import type { MobileInboxRow } from "@octant/client-runtime";
import type { KeptPairing } from "./keptThreads";
import type { MobileProjectRecord } from "./MobileThreadsContext";
import { threadRowKey } from "./threadArrangement";
import { matchesSavedThread } from "./threadFilters";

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

/** Only for the in-app Activity route. Widgets and shared views keep opaque ids. */
export function projectActivityId(hostId: string, projectId: string) {
  return JSON.stringify([hostId, projectId]);
}

/** In-app selections can show partial results. Keep them outside the
 * colon-delimited widget link format, which requires a complete collection. */
export function collectionActivityId(id: string) {
  return encodeURIComponent(id);
}

/** An empty Project may have a to-do even before it has a thread. A mode
 * filter such as Coordinators can be verified only for an actual thread. */
export function projectInCollection(
  project: MobileProjectRecord,
  collection: ThreadCollection,
  views: ReadonlyMap<string, MobileThreadViews>,
) {
  return collection.members.some((member) => {
    if (member.hostId !== project.hostId) return false;
    const filter = memberView(member, views);
    return (
      filter !== undefined &&
      (filter.mode === "all" || filter.mode === project.mode) &&
      (!filter.projectIds.length || filter.projectIds.includes(project.projectId))
    );
  });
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

/** Keep list order and the first copy of a thread across overlapping pages and views. */
export function collectionRows(
  rows: ReadonlyArray<MobileInboxRow>,
  collection: ThreadCollection | undefined,
  views: ReadonlyMap<string, MobileThreadViews>,
) {
  if (!collection) return [];
  const scopes = collection.members.flatMap((member) => {
    const view = memberView(member, views);
    return view ? [{ ...view, hostId: member.hostId }] : [];
  });
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = threadRowKey(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return scopes.some((scope) => matchesSavedThread(row, scope));
  });
}
