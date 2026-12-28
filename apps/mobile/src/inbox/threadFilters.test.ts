import type { MobileInboxRow } from "@octant/client-runtime";
import { describe, expect, it } from "vitest";
import { filterThreads, NO_THREAD_FILTER } from "./threadFilters";

const row = (threadId: string, fields: Partial<MobileInboxRow>): MobileInboxRow => ({
  hostId: "studio",
  mode: "chat",
  threadId,
  title: threadId,
  status: "active",
  freshness: "2026-11-25T08:00:00.000Z",
  ...fields,
});
const rows = [
  row("chat", { mode: "chat" }),
  row("work", { mode: "work", projectId: "notes" }),
  row("code", { mode: "code", projectId: "octant" }),
  row("code on laptop", { mode: "code", projectId: "octant", hostId: "laptop" }),
];
const ids = (filter: Partial<typeof NO_THREAD_FILTER>) =>
  filterThreads(rows, { ...NO_THREAD_FILTER, ...filter }).map((item) => item.threadId);

describe("Threads", () => {
  it("lists text, folder and checkout threads from every computer", () => {
    expect(ids({})).toEqual(["chat", "work", "code", "code on laptop"]);
  });

  it("narrows to Code", () => {
    expect(ids({ mode: "code" })).toEqual(["code", "code on laptop"]);
  });

  it("narrows to one computer and one Project together", () => {
    expect(ids({ hostId: "laptop", project: { hostId: "laptop", projectId: "octant" } })).toEqual([
      "code on laptop",
    ]);
  });

  it("keeps a Project on one computer apart from the same id on another", () => {
    expect(ids({ project: { hostId: "studio", projectId: "octant" } })).toEqual(["code"]);
  });

  it("narrows to coordinator threads across Code and Work", () => {
    const mixed = [
      ...rows,
      row("code-coord", { mode: "code", projectId: "octant", coordinator: true }),
      row("work-coord", { mode: "work", projectId: "notes", coordinator: true }),
      row("worker", { mode: "code", projectId: "octant", coordinatorThreadId: "code-coord" }),
    ];
    expect(
      filterThreads(mixed, { ...NO_THREAD_FILTER, mode: "coordinators" }).map(
        (item) => item.threadId,
      ),
    ).toEqual(["code-coord", "work-coord"]);
  });
});

it("scopes a saved set of Projects to its own computer", () => {
  expect(
    ids({ saved: { hostId: "studio", mode: "all", projectIds: ["notes", "octant"] } }),
  ).toEqual(["work", "code"]);
  expect(ids({ saved: { hostId: "studio", mode: "all", projectIds: [] } })).toEqual([
    "chat",
    "work",
    "code",
  ]);
});

it("keeps a legacy view's scope when the list spans every kind of thread", () => {
  const saved = { hostId: "studio", mode: "work", projectIds: [] } as const;
  expect(ids({ saved })).toEqual(["work"]);
  expect(ids({ saved, mode: "code" })).toEqual([]);
  expect(ids({ saved: { ...saved, mode: "code" } })).toEqual(["code"]);
  expect(ids({ saved: { ...saved, mode: "coordinators" } })).toEqual([]);
});
