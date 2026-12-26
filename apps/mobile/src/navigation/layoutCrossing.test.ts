import type { MobileInboxRow } from "@octant/client-runtime";
import { describe, expect, it } from "vitest";
import { padFromPhone, phoneFromPad } from "./layoutCrossing";

const row = { hostId: "studio", mode: "code", threadId: "a", title: "A" } as MobileInboxRow;
const pullRequest = {
  hostId: "studio",
  target: { projectId: "p", repositoryOwner: "acme", repositoryName: "octant", number: 7 },
};

describe("crossing the column width", () => {
  it("puts the phone's newest thread on the stage with the pages opened from it above", () => {
    expect(
      padFromPhone({
        place: "inbox",
        pages: [
          { name: "counted", params: { view: "working" } },
          { name: "thread", params: { row, focusTurnId: "t1" } },
          { name: "pullRequest", params: pullRequest },
        ],
      }),
    ).toEqual({
      place: "inbox",
      thread: { row, focusTurnId: "t1" },
      pages: [{ name: "pullRequest", params: pullRequest }],
    });
  });

  it("keeps an issue opened from the Pull requests place across a fold and back", () => {
    const issue = {
      hostId: "studio",
      issue: { forge: "github", owner: "acme", name: "octant", number: 412 },
    } as const;
    const pages = [{ name: "issue", params: issue }];
    const pad = padFromPhone({ place: "prs", pages });
    expect(pad).toEqual({ place: "prs", issue, pages: [] });
    expect(phoneFromPad(pad)).toEqual({ place: "prs", routes: [{ name: "prsRoot" }, ...pages] });
  });

  it("keeps the decision queue and its return to Activity across a fold", () => {
    const review = { items: [row], position: 0, collectionId: "work" };
    const pages = [{ name: "activity" }, { name: "thread", params: { row, review } }];
    const wide = padFromPhone({ place: "threads", pages });
    expect(phoneFromPad(wide).routes).toEqual([{ name: "threadsRoot" }, ...pages]);
  });

  it("keeps a selected Activity view under its decision when the tab becomes a page and back", () => {
    const rootParams = { viewId: "work" };
    const thread = { name: "thread", params: { row, review: { items: [row], position: 0 } } };
    const wide = padFromPhone({ place: "activity", rootParams, pages: [thread] });
    expect(wide.pages).toEqual([{ name: "activity", params: rootParams }, thread]);
    expect(phoneFromPad(wide, ["activity", "threads"])).toEqual({
      place: "activity",
      routes: [{ name: "activityRoot", params: rootParams }, thread],
    });
  });

  it("puts a pull request opened from the Pull requests list on the stage", () => {
    expect(
      padFromPhone({
        place: "prs",
        pages: [
          { name: "pullRequest", params: pullRequest },
          { name: "settings", params: {} },
        ],
      }),
    ).toEqual({ place: "prs", pullRequest, pages: [{ name: "settings", params: {} }] });
  });

  it("keeps the open automation under its place across a fold and back", () => {
    const target = { hostId: "studio", automationId: "a" };
    const page = { name: "automation", params: target };
    const wide = padFromPhone({ place: "automations", pages: [page] });
    expect(wide).toEqual({ place: "threads", pages: [{ name: "automations" }, page] });
    expect(phoneFromPad(wide, ["automations", "threads"])).toEqual({
      place: "automations",
      routes: [{ name: "automationsRoot", params: undefined }, page],
    });
  });

  it("opens Home's pages over the overview", () => {
    expect(padFromPhone({ place: "home", pages: [{ name: "todos" }] })).toEqual({
      place: "threads",
      pages: [{ name: "todos" }],
    });
  });

  it("gives the phone the stage's thread with the pages pushed over it on top", () => {
    expect(
      phoneFromPad({
        place: "threads",
        thread: { row },
        pages: [{ name: "settings", params: {} }],
      }),
    ).toEqual({
      place: "threads",
      routes: [
        { name: "threadsRoot" },
        { name: "thread", params: { row } },
        { name: "settings", params: {} },
      ],
    });
  });

  it("gives the phone the stage's pull request under Pull requests", () => {
    expect(phoneFromPad({ place: "prs", pullRequest, pages: [] })).toEqual({
      place: "prs",
      routes: [{ name: "prsRoot" }, { name: "pullRequest", params: pullRequest }],
    });
  });

  it("keeps an open pull request instead of replacing it with a stale thread from another place", () => {
    expect(phoneFromPad({ place: "prs", thread: { row }, pullRequest, pages: [] })).toEqual({
      place: "prs",
      routes: [{ name: "prsRoot" }, { name: "pullRequest", params: pullRequest }],
    });
  });
});
