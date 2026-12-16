import type { MobileInboxRow } from "@octant/client-runtime";
import { describe, expect, it } from "vitest";
import { goToHits, type GoToAction } from "./goToHits";

const action = (id: string, label: string): GoToAction => ({
  id,
  label,
  icon: "search",
  onPress: () => undefined,
});
const thread = (threadId: string, title: string): MobileInboxRow =>
  ({
    hostId: "studio",
    mode: "code",
    threadId,
    title,
    status: "active",
    freshness: "",
  }) as MobileInboxRow;

describe("Go to anything", () => {
  const projects = [
    { hostId: "studio", projectId: "notes", name: "Team Notes" },
    { hostId: "laptop", projectId: "notes", name: "Team Notes" },
  ];
  const hostLabel = (hostId: string) => (hostId === "laptop" ? "Travel Mac" : "Studio");

  it("answers with the actions before the threads, every typed word required", () => {
    const hits = goToHits({
      query: "sync work",
      projects,
      hostLabel,
      actions: [action("threads", "Threads"), action("sync", "Sync worker settings")],
      rows: [thread("a", "Speed up the sync worker"), thread("b", "Sync the docs")],
    });
    expect(hits).toMatchObject([
      { kind: "action", action: { id: "sync" } },
      { kind: "thread", row: { threadId: "a" } },
    ]);
  });

  it("finds the right Project by name and computer, even with no threads", () => {
    expect(
      goToHits({ query: "notes  TRAVEL", projects, hostLabel, actions: [], rows: [] }),
    ).toMatchObject([{ kind: "project", project: projects[1] }]);
  });

  it("does not match hidden paths in Project names or thread titles", () => {
    const path = "/Users/example/private/repo";
    expect(
      goToHits({
        query: "private",
        projects: [{ hostId: "studio", projectId: "hidden", name: path }],
        hostLabel,
        actions: [],
        rows: [thread("a", path)],
      }),
    ).toEqual([]);
  });

  it("lists every action and at most eight threads before anything is typed", () => {
    const rows = Array.from({ length: 12 }, (_, index) => thread(String(index), `Thread ${index}`));
    const hits = goToHits({
      query: "  ",
      projects,
      hostLabel,
      actions: [action("new", "New thread")],
      rows,
    });
    expect(hits.filter((hit) => hit.kind === "action")).toHaveLength(1);
    expect(hits.filter((hit) => hit.kind === "project")).toHaveLength(2);
    expect(hits.filter((hit) => hit.kind === "thread")).toHaveLength(8);
  });
});
