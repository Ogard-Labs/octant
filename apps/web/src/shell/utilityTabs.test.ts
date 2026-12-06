import { describe, expect, it } from "vitest";
import { describeUtilityTabs } from "./utilityTabs";
import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";
import type { ThreadUtilityDockTab } from "./rightUtilityDockSelection";

describe("describeUtilityTabs", () => {
  it("numbers tabs that share a utility surface", () => {
    const tabs: ReadonlyArray<ThreadUtilityDockTab> = [
      { id: "browser-1", surface: "browser" },
      { id: "browser-2", surface: "browser" },
    ];

    expect(describeUtilityTabs(tabs).map((tab) => tab.label)).toEqual(["Browser 1", "Browser 2"]);
  });

  it("keeps a lone utility tab's bare label", () => {
    expect(describeUtilityTabs([{ id: "artifacts", surface: "artifacts" }])[0]?.label).toBe(
      "Artifacts",
    );
  });

  it("drops tabs for unknown utility surfaces", () => {
    const tabs: ReadonlyArray<ThreadUtilityDockTab> = [
      { id: "unknown", surface: "unknown" as RightUtilityDockSurfaceId },
    ];

    expect(describeUtilityTabs(tabs)).toEqual([]);
  });

  it("labels a pull request tab by its number and adds the repo name only when numbers collide", () => {
    const prA: ThreadUtilityDockTab = {
      id: "pull-request:a",
      surface: "pull-request",
      pullRequest: {
        projectId: "00000000-0000-4000-8000-000000000001" as never,
        repositoryOwner: "Ogard-Labs",
        repositoryName: "octant",
        number: 3101,
      },
    };
    const prB: ThreadUtilityDockTab = {
      id: "pull-request:b",
      surface: "pull-request",
      pullRequest: {
        projectId: "00000000-0000-4000-8000-000000000002" as never,
        repositoryOwner: "Ogard-Labs",
        repositoryName: "octant-site",
        number: 3101,
      },
    };
    expect(describeUtilityTabs([prA]).map((tab) => tab.label)).toEqual(["#3101"]);
    expect(describeUtilityTabs([prA, prB]).map((tab) => tab.label)).toEqual([
      "octant#3101",
      "octant-site#3101",
    ]);
  });
});
