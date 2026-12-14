import { describe, expect, it } from "vitest";
import { createPlaceListState, keptListStart } from "./placeListState";

describe("what a list place keeps while its screen is replaced", () => {
  it("opens Threads with Working open and the shelves folded, and Inbox on All", () => {
    const lists = createPlaceListState();
    expect(lists.threads.read()).toEqual({
      search: "",
      project: "all",
      folded: new Set(["snoozed", "settled"]),
      scroll: { offset: 0 },
    });
    expect(lists.inbox.read()).toEqual({ search: "", filter: "all", scroll: { offset: 0 } });
  });

  it("gives the next screen of a place the search, filters, folds and scroll the last one left", () => {
    const lists = createPlaceListState();
    lists.threads.keep({ search: "deploy" });
    lists.threads.keep({ project: { hostId: "mac", projectId: "octant" } });
    lists.threads.keep({ folded: new Set(["settled"]) });
    lists.threads.keep({ scroll: { offset: 412, anchor: { key: "row-9", offset: 12 } } });
    expect(lists.threads.read()).toEqual({
      search: "deploy",
      project: { hostId: "mac", projectId: "octant" },
      folded: new Set(["settled"]),
      scroll: { offset: 412, anchor: { key: "row-9", offset: 12 } },
    });
  });

  it("tells the screens showing a place's list of a new search, but not of every scrolled frame", () => {
    const lists = createPlaceListState();
    let told = 0;
    const stop = lists.threads.subscribe(() => {
      told += 1;
    });
    lists.threads.keep({ scroll: { offset: 120 } });
    expect(told).toBe(0);
    lists.threads.keep({ search: "sync" });
    expect(told).toBe(1);
    stop();
    lists.threads.keep({ search: "" });
    expect(told).toBe(1);
  });

  it("keeps each place's list apart", () => {
    const lists = createPlaceListState();
    lists.inbox.keep({ search: "review", filter: "decide", scroll: { offset: 90 } });
    expect(lists.threads.read().search).toBe("");
    expect(lists.threads.read().scroll).toEqual({ offset: 0 });
    expect(lists.inbox.read()).toEqual({
      search: "review",
      filter: "decide",
      scroll: { offset: 90 },
    });
  });

  it("starts each new set of lists at its defaults", () => {
    createPlaceListState().threads.keep({ search: "deploy" });
    expect(createPlaceListState().threads.read().search).toBe("");
  });
});

describe("where a rebuilt list starts", () => {
  const keys = ["heading-working", "row-1", "row-2", "heading-settled", "row-3"];

  it("starts at the row that was at the top, as far past its top as it was", () => {
    expect(keptListStart({ offset: 6000, anchor: { key: "row-3", offset: 18 } }, keys)).toEqual({
      initialScrollIndex: { index: 4, viewOffset: -18 },
    });
  });

  it("starts at the kept offset when the row that was at the top has left the list", () => {
    expect(keptListStart({ offset: 6000, anchor: { key: "row-gone", offset: 18 } }, keys)).toEqual({
      initialScrollOffset: 6000,
    });
  });

  it("starts at the top when the list was never scrolled", () => {
    expect(keptListStart({ offset: 0 }, keys)).toEqual({});
  });
});
