import { describe, expect, it } from "vitest";
import type { MobileInboxRow } from "@octant/client-runtime";
import type { MobileThreadViews } from "@octant/contracts";
import { buildMobileWidgetSnapshot } from "../notifications/liveStatusSync";
import {
  collectionRows,
  restoreCollections,
  activityViews,
  projectActivityId,
  projectInCollection,
} from "./threadCollections";

const hosts = ["studio", "mini"].map((hostId) => ({
  hostId,
  label: hostId,
  hostKeyFingerprint: hostId,
  keyId: "phone",
}));
const views = new Map<string, MobileThreadViews>(
  hosts.map(({ hostId }) => [
    hostId,
    {
      hidden: { projects: [], activity: [] },
      filters: [
        {
          id: "a",
          name: "Website",
          mode: hostId === "studio" ? "code" : "work",
          projectIds: ["private"],
        },
        { id: "b", name: "All code", mode: "code", projectIds: [] },
      ],
    },
  ]),
);
const collection = {
  id: "collection:one",
  name: "Release",
  members: [
    ...hosts.map(({ hostId }) => ({ hostId, filterId: "a" })),
    { hostId: "studio", filterId: "b" },
  ],
};
const rows: ReadonlyArray<MobileInboxRow> = hosts.flatMap(({ hostId }) =>
  (["code", "work"] as const).map((mode) => ({
    hostId,
    mode,
    threadId: "same",
    title: "Pending",
    status: "running",
    projectId: "private",
    freshness: "2026-12-15T10:00:00Z",
  })),
);
describe("a collection of project views", () => {
  it("separates Projects with the same id and requires the matching computer and mode", () => {
    const code = { hostId: "studio", projectId: "private", name: "Private", mode: "code" } as const;
    expect(projectActivityId(code.hostId, code.projectId)).not.toBe(
      projectActivityId("mini", code.projectId),
    );
    expect(projectInCollection(code, collection, views)).toBe(true);
    expect(projectInCollection({ ...code, hostId: "mini" }, collection, views)).toBe(false);
    expect(projectInCollection({ ...code, projectId: "second" }, collection, views)).toBe(true);
    expect(projectInCollection(code, collection, new Map())).toBe(false);
  });
  it("matches the whole saved widget ID and refuses a partially available collection", () => {
    const choices = activityViews(views, [collection]);
    expect(
      collectionRows(
        rows,
        choices.find((c) => c.id === "studio:a"),
        views,
      ),
    ).toEqual([rows[0]]);
    expect(choices.find((c) => c.id === collection.id)).toEqual(collection);
    const reduced = activityViews(new Map([...views].slice(1)), [collection]);
    expect(reduced.map((c) => c.id)).toEqual(["mini:a", "mini:b"]);
    expect(
      collectionRows(
        rows,
        reduced.find((c) => c.id === collection.id),
        views,
      ),
    ).toEqual([]);
  });

  it("unions matching threads once by computer and mode even when projects, filters and threads share IDs", () => {
    expect(collectionRows(rows, collection, views)).toEqual([rows[0], rows[3]]);
    expect(collectionRows(rows, collection, new Map([...views].slice(1)))).toEqual([rows[3]]);
    expect(collectionRows(rows, undefined, views)).toEqual([]);
  });
  it("counts refreshed copies once while retaining the same thread id across modes and computers", () => {
    const both = new Map(views);
    both.set("studio", {
      hidden: { projects: [], activity: [] },
      filters: [{ id: "a", name: "Website", mode: "all", projectIds: ["private"] }],
    });
    const copies = rows.map((row) => ({ ...row, title: "Earlier copy" }));
    expect(collectionRows([...rows, ...copies], collection, both)).toEqual([
      rows[0],
      rows[1],
      rows[3],
    ]);
  });
  it("drops a collection when its computer is forgotten or replaced, even under the same host ID", () => {
    const stored = JSON.stringify([
      {
        ...collection,
        members: collection.members.map((m) => ({
          ...m,
          keyId: "phone",
          hostKeyFingerprint: m.hostId,
        })),
      },
    ]);
    expect(restoreCollections(stored, hosts)).toHaveLength(1);
    expect(restoreCollections(stored, hosts.slice(0, 1))).toEqual([]);
    expect(
      restoreCollections(
        stored,
        hosts.map((h) => ({ ...h, keyId: "another" })),
      ),
    ).toEqual([]);
  });
  it("keeps widget scopes private, drops an incomplete collection and never publishes raw project IDs", () => {
    const input = {
      hosts: hosts.map((host, index) => ({ ...host, readAt: index * 60_000 })),
      rows,
      viewsByHost: views,
      collections: [collection],
      threadTitlesForHost: (id: string) => id === "studio",
      projectName: () => undefined,
      nowMs: 90_000,
    };
    const snapshots = buildMobileWidgetSnapshot(input).collections;
    expect(snapshots?.[0]?.hosts.map((h) => h.counts.working)).toEqual([1, 1]);
    expect(snapshots[0]?.hosts.map((h) => Date.parse(h.staleAt))).toEqual([600_000, 660_000]);
    expect(JSON.stringify(snapshots)).not.toMatch(/private|release/i);
    expect(
      buildMobileWidgetSnapshot({ ...input, threadTitlesForHost: () => true }).collections?.[0]
        ?.name,
    ).toBe("Release");
    expect(buildMobileWidgetSnapshot({ ...input, hosts: hosts.slice(1) }).collections).toEqual([]);
    expect(buildMobileWidgetSnapshot({ ...input, viewsByHost: new Map() }).collections).toEqual([]);
  });
});
