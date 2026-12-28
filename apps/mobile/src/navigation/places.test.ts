import { describe, expect, it } from "vitest";
import {
  DEFAULT_DESTINATIONS,
  MOBILE_PLACES,
  replacePhoneTab,
  phoneTabs,
  placeFor,
  screenHidesTabs,
  shippedMobilePlaces,
  workbenchPlaces,
} from "./places";

describe("the phone's places", () => {
  it("opens on Threads, then Inbox, Pull requests and Settings, while Bots stays hidden until its work lands", () => {
    expect(phoneTabs().map((place) => place.id)).toEqual(["threads", "inbox", "prs", "settings"]);
    expect(shippedMobilePlaces().map((place) => place.id)).not.toContain("bots");
    expect(MOBILE_PLACES.map((place) => place.id)).toEqual([
      "threads",
      "bots",
      "inbox",
      "prs",
      "settings",
      "activity",
      "todos",
      "artifacts",
      "automations",
    ]);
  });

  it("leaves Settings out of the workbench's places, which has it among its own controls", () => {
    expect(workbenchPlaces().map((place) => place.id)).toEqual(["threads", "inbox", "prs"]);
  });

  it("previews a replacement in the selected slot and puts the displaced place under More", () => {
    const next = replacePhoneTab(DEFAULT_DESTINATIONS, "inbox", "artifacts");
    expect(phoneTabs(next).map(({ id }) => id)).toEqual([
      "threads",
      "artifacts",
      "prs",
      "settings",
      "more",
    ]);
    expect(replacePhoneTab(next, "inbox", "activity")).toBe(next);
    expect(replacePhoneTab(next, "threads", "artifacts")).toBe(next);
    expect(replacePhoneTab(next, "artifacts", "inbox")).toEqual(DEFAULT_DESTINATIONS);
  });

  it("gives every icon a spoken label", () => {
    for (const place of MOBILE_PLACES) expect(place.label.length).toBeGreaterThan(0);
  });

  it("puts the tabs away on a thread and on the New thread page, which end in a reply field, and keeps them on a place and its lists", () => {
    expect(screenHidesTabs("thread")).toBe(true);
    expect(screenHidesTabs("newThread")).toBe(true);
    for (const screen of ["pullRequest", "issue", "automation", "automationEditor"])
      expect(screenHidesTabs(screen)).toBe(true);
    for (const screen of [
      "home",
      "threads",
      "prs",
      "inbox",
      "counted",
      "settings",
      "todos",
      "artifacts",
      "automations",
    ])
      expect(screenHidesTabs(screen)).toBe(false);
  });

  it("falls back to Threads for a place that has not shipped or is not in the bar", () => {
    expect(placeFor("inbox")).toBe("inbox");
    expect(placeFor("bots")).toBe("threads");
    expect(placeFor("home")).toBe("threads");
    expect(placeFor("anything")).toBe("threads");
  });
});
