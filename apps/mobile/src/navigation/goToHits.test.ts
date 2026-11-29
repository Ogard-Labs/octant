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
  it("answers with the actions before the threads, every typed word required", () => {
    const hits = goToHits({
      query: "sync work",
      actions: [action("threads", "Threads"), action("sync", "Sync worker settings")],
      rows: [thread("a", "Speed up the sync worker"), thread("b", "Sync the docs")],
    });
    expect(hits.map((hit) => (hit.kind === "action" ? hit.action.id : hit.row.threadId))).toEqual([
      "sync",
      "a",
    ]);
  });

  it("lists every action and at most eight threads before anything is typed", () => {
    const rows = Array.from({ length: 12 }, (_, index) => thread(String(index), `Thread ${index}`));
    const hits = goToHits({ query: "  ", actions: [action("new", "New thread")], rows });
    expect(hits.filter((hit) => hit.kind === "action")).toHaveLength(1);
    expect(hits.filter((hit) => hit.kind === "thread")).toHaveLength(8);
  });
});
