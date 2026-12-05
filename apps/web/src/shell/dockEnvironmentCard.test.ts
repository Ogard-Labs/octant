import { describe, expect, it } from "vitest";
import { environmentApart, splitEnvironmentCard, withEnvironmentOpen } from "./dockEnvironmentCard";
import type { ThreadUtilityDockState } from "./rightUtilityDockSelection";

const tabs = [
  { id: "env", surface: "environment" },
  { id: "browser", surface: "browser" },
  { id: "terminal", surface: "terminal" },
] as const;

describe("how the side panel divides between the Environment card and the tools", () => {
  it("shows no tool while only Environment is open", () => {
    const split = splitEnvironmentCard({ tabs: [tabs[0]], active: "env" });
    expect(split.environmentTabId).toBe("env");
    expect(split.toolTabIds).toEqual([]);
  });

  it("puts a Browser in the panel, never in the card", () => {
    const split = splitEnvironmentCard({ tabs: [tabs[0], tabs[1]], active: "browser" });
    expect(split.toolTabIds).toEqual(["browser"]);
  });

  it("keeps the tool on screen when Environment is brought to the front", () => {
    const split = splitEnvironmentCard({ tabs: [tabs[0], tabs[1]], active: "env" });
    expect(split.toolTabIds).toEqual(["browser"]);
  });

  it("shows both sides of a split beside the card", () => {
    const split = splitEnvironmentCard({
      tabs: [...tabs],
      active: "terminal",
      split: { start: "browser", end: "terminal", share: 0.5 },
    });
    expect(split.toolTabIds).toEqual(["browser", "terminal"]);
  });

  it("moves the front from Environment to a tool, and leaves Environment in front alone", () => {
    expect(environmentApart({ tabs: [...tabs], active: "env" }).active).toBe("terminal");
    expect(environmentApart({ tabs: [tabs[0]] }).active).toBe("env");
  });

  it("returns the same state when Environment is already apart, or not open", () => {
    const none: ThreadUtilityDockState = { tabs: [tabs[1]], active: "browser" };
    expect(environmentApart(none)).toBe(none);
    const apart: ThreadUtilityDockState = { tabs: [tabs[0], tabs[1]], active: "browser" };
    expect(environmentApart(apart)).toBe(apart);
  });

  it("opens the card without changing the tabs, the tab in front or a split", () => {
    const state: ThreadUtilityDockState = {
      tabs: [tabs[1], tabs[2]],
      active: "terminal",
      split: { start: "browser", end: "terminal", share: 0.5 },
    };
    const opened = withEnvironmentOpen(state);
    expect(opened.tabs.at(-1)).toEqual({ id: "environment", surface: "environment" });
    expect(opened.split).toBe(state.split);
    expect(opened.active).toBe("terminal");
    expect(withEnvironmentOpen(opened)).toBe(opened);
    expect(withEnvironmentOpen({ tabs: [] }).active).toBe("environment");
  });
});
