import type { ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import { describe, expect, it } from "vitest";
import { coordinatableThreads, directionDestinations, threadDirector } from "./threadDirection";

const listed = (id: string, extra: object = {}): ThreadWithCheckout =>
  ({
    id,
    title: `Title ${id}`,
    projectId: "p",
    lifecycle: "active",
    ...extra,
  }) as ThreadWithCheckout;

describe("which threads a window offers Coordinate on", () => {
  it("offers ordinary threads of a Project that has a coordinator at work", () => {
    const threads = [
      listed("lead", { coordinator: true }),
      listed("talk", { coordinator: true }),
      listed("plain"),
      listed("settled", { completedAt: "2026-12-01T00:00:00.000Z" }),
      listed("worker", { coordinatorThreadId: "gone" }),
      listed("directed", { coordinatorDirection: { coordinatorThreadId: "lead" } }),
      listed("done", { markedDoneAt: "2026-12-01T00:00:00.000Z" }),
      listed("archived", { lifecycle: "archived" }),
      listed("planner"),
      listed("elsewhere", { projectId: "q" }),
      listed("ended", { projectId: "q", coordinator: true, lifecycle: "archived" }),
    ];
    const list = { threads, projectConversationIds: ["talk"] };
    expect([...coordinatableThreads(list, new Set(["planner"]))]).toEqual(["plain", "settled"]);
    expect(directionDestinations(list, new Set(["p", "q"]))).toEqual([
      { id: "lead", title: "Title lead", projectId: "p" },
      { id: "talk", title: "Project conversation", projectId: "p" },
    ]);
    // A coordinator of another Project is never a choice for these threads.
    expect(directionDestinations(list, new Set(["q"]))).toEqual([]);
  });

  it("names who directs a thread only while that coordinator is listed", () => {
    const titles = new Map([["lead", "Release train"]]);
    expect(threadDirector({}, titles)).toEqual({});
    expect(threadDirector({ directorThreadId: "lead", directionWake: true }, titles)).toEqual({
      directorThreadId: "lead",
      directorTitle: "Release train",
      directionWake: true,
    });
    expect(threadDirector({ directorThreadId: "gone" }, titles)).toEqual({
      directorThreadId: "gone",
    });
  });
});
