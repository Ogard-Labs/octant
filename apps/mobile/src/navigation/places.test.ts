import { describe, expect, it } from "vitest";
import {
  MOBILE_PLACES,
  phoneTabs,
  placeFor,
  screenHidesNew,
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
      "automations",
    ]);
  });

  it("leaves Settings out of the workbench's places, which has it among its own controls", () => {
    expect(workbenchPlaces().map((place) => place.id)).toEqual(["threads", "inbox", "prs"]);
  });

  it("gives every icon a spoken label", () => {
    for (const place of MOBILE_PLACES) expect(place.label.length).toBeGreaterThan(0);
  });

  it("puts New away over a thread's composer and on the New thread page, and keeps it on a place and its lists", () => {
    expect(screenHidesNew("thread")).toBe(true);
    expect(screenHidesNew("newThread")).toBe(true);
    for (const screen of [
      "home",
      "threads",
      "prs",
      "inbox",
      "counted",
      "settings",
      "todos",
      "automations",
    ])
      expect(screenHidesNew(screen)).toBe(false);
  });

  it("falls back to Threads for a place that has not shipped or is not in the bar", () => {
    expect(placeFor("inbox")).toBe("inbox");
    expect(placeFor("bots")).toBe("threads");
    expect(placeFor("home")).toBe("threads");
    expect(placeFor("anything")).toBe("threads");
  });
});
