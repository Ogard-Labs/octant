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

  it("puts unfinished work before visits, scopes both to visible threads and keeps draft text out of search", () => {
    const rows = [thread("a", "Design"), thread("b", "Review")];
    const input = {
      rows,
      actions: [],
      projects: [],
      hostLabel,
      resume: [
        { row: thread("other", "Hidden"), draft: true },
        { row: rows[1] ?? thread("b", "Review"), draft: false },
        { row: rows[0] ?? thread("a", "Design"), draft: true },
      ],
    };
    expect(goToHits({ ...input, query: "" })).toMatchObject([
      { kind: "resume", row: { threadId: "a" }, draft: true },
      { kind: "resume", row: { threadId: "b" }, draft: false },
    ]);
    expect(goToHits({ ...input, query: "Review" })).toMatchObject([
      { kind: "thread", row: { threadId: "b" } },
    ]);
  });

  it("resumes unfinished reviews only in the same project and permitted Focus", () => {
    const target = {
      projectId: "app",
      repositoryOwner: "team",
      repositoryName: "repo",
      number: 12,
    };
    const review = {
      id: "one",
      pullRequest: { hostId: "studio", target },
      updatedAt: 42,
      reviewed: 1,
      total: 2,
      drafts: 1,
    };
    const input = {
      query: "",
      rows: [thread("visible", "Project")],
      actions: [],
      projects: [],
      hostLabel,
      reviews: [review],
      restricted: true,
    };
    expect(goToHits(input).some((hit) => hit.kind === "review")).toBe(false);
    const linked = {
      ...thread("linked", "Project"),
      projectId: "app",
      pullRequests: { ...target, count: 1, state: "open" as const },
    };
    expect(goToHits({ ...input, rows: [linked] }).at(0)).toMatchObject({ kind: "review", review });
    expect(
      goToHits({ ...input, rows: [{ ...linked, hostId: "laptop" }] }).some(
        (hit) => hit.kind === "review",
      ),
    ).toBe(false);
    expect(
      goToHits({ ...input, rows: [linked], query: "repo" }).some((hit) => hit.kind === "review"),
    ).toBe(false);
  });

  it("shows a saved view and keeps the matched message's computer and turn", () => {
    const hit = {
      hostId: "studio",
      mode: "code" as const,
      threadId: "a",
      turnId: "second",
      title: "Plan",
      snippet: "Review target",
    };
    const hits = goToHits({
      query: "Review",
      rows: [],
      projects: [],
      actions: [],
      hostLabel,
      views: [
        { id: "saved", name: "Review target", detail: "Studio" },
        { id: "other", name: "Home", detail: "Travel" },
      ],
      messages: [hit],
    });
    expect(hits).toMatchObject([
      { kind: "view", view: { id: "saved" } },
      { kind: "message", hit },
    ]);
  });

  it("keeps distinct visual matches beside a message in the same turn", () => {
    const hit = {
      hostId: "studio",
      mode: "chat" as const,
      threadId: "thread",
      title: "Forecast",
      turnId: "turn",
      snippet: "Oslo",
    };
    const first = { ...hit, field: "canvas" as const, canvasId: "one" };
    const second = { ...first, canvasId: "two" };
    expect(
      goToHits({
        query: "Oslo",
        rows: [],
        projects: [],
        actions: [],
        hostLabel,
        messages: [hit, first, second, second],
      }),
    ).toEqual([hit, first, second].map((item) => ({ kind: "message", hit: item })));
  });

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
