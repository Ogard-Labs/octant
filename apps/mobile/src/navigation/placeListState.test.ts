import { describe, expect, it } from "vitest";
import { createPlaceListState } from "./placeListState";

describe("what a list place keeps while its screen is replaced", () => {
  it("opens Threads with Working open and the shelves folded, and Inbox on All", () => {
    const lists = createPlaceListState();
    expect(lists.threads.read()).toEqual({
      search: "",
      project: "all",
      folded: new Set(["snoozed", "settled"]),
      scrollOffset: 0,
    });
    expect(lists.inbox.read()).toEqual({ search: "", filter: "all", scrollOffset: 0 });
  });

  it("gives the next screen of a place the search, filters, folds and scroll the last one left", () => {
    const lists = createPlaceListState();
    lists.threads.keep({ search: "deploy" });
    lists.threads.keep({ project: { hostId: "mac", projectId: "octant" } });
    lists.threads.keep({ folded: new Set(["settled"]) });
    lists.threads.keep({ scrollOffset: 412 });
    expect(lists.threads.read()).toEqual({
      search: "deploy",
      project: { hostId: "mac", projectId: "octant" },
      folded: new Set(["settled"]),
      scrollOffset: 412,
    });
  });

  it("tells the screens showing a place's list of a new search, but not of every scrolled frame", () => {
    const lists = createPlaceListState();
    let told = 0;
    const stop = lists.threads.subscribe(() => {
      told += 1;
    });
    lists.threads.keep({ scrollOffset: 120 });
    expect(told).toBe(0);
    lists.threads.keep({ search: "sync" });
    expect(told).toBe(1);
    stop();
    lists.threads.keep({ search: "" });
    expect(told).toBe(1);
  });

  it("keeps each place's list apart", () => {
    const lists = createPlaceListState();
    lists.inbox.keep({ search: "review", filter: "decide", scrollOffset: 90 });
    expect(lists.threads.read().search).toBe("");
    expect(lists.threads.read().scrollOffset).toBe(0);
    expect(lists.inbox.read()).toEqual({ search: "review", filter: "decide", scrollOffset: 90 });
  });

  it("starts each new set of lists at its defaults", () => {
    createPlaceListState().threads.keep({ search: "deploy" });
    expect(createPlaceListState().threads.read().search).toBe("");
  });
});
