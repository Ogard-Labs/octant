import { decodeUtcTimestamp } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import {
  chooseProjectPlacement,
  learnAvailability,
  readPlacementPreferences,
  type PlacementTarget,
  type PlacementPreferences,
} from "./threadPlacement";

const now = Date.parse("2026-12-14T08:00:00Z");
const local = {
  hostId: String(LOCAL_HOST_ID),
  projectId: "notes",
  name: "This computer",
  availability: 1,
  snapshot: {
    cores: 8,
    cpuPercent: 50,
    memory: { totalBytes: 16 * 2 ** 30, usedBytes: 8 * 2 ** 30 },
    sampledAt: decodeUtcTimestamp(new Date(now).toISOString()),
  },
};
const other = {
  ...local,
  hostId: "studio",
  name: "Studio",
  projectId: "studio-notes",
  snapshot: { ...local.snapshot, cores: 10, cpuPercent: 40 },
};
const preferences: PlacementPreferences = {
  enabled: true,
  computers: {},
  links: [{ hostId: other.hostId, projectId: local.projectId, linkedProjectId: other.projectId }],
};
function choose(targets: ReadonlyArray<PlacementTarget>, settings = preferences, manual?: string) {
  return chooseProjectPlacement(settings, local.projectId, targets, now, manual);
}

describe("placing new checkout drafts across this client's computers", () => {
  it("keeps ordinary drafts unchanged until the person enables balancing and links the Project", () => {
    for (const value of [null, "{}", '{"enabled":true}', "unreadable"]) {
      expect(readPlacementPreferences({ getItem: () => value }).enabled).toBe(false);
    }
    expect(choose([local, other], { ...preferences, enabled: false })).toBeUndefined();
    expect(choose([local, other], { ...preferences, links: [] })).toBeUndefined();
    expect(choose([local, { ...other, projectId: "similar-name" }])?.target).toBe(local);
    expect(choose([{ ...other, hostId: "third" }])?.target).toBeUndefined();
  });

  it("uses free CPU and memory, preference and recent availability", () => {
    const result = choose([local, other]);
    expect(result?.target).toBe(other);
    expect(result?.detail).toContain("CPU");
    expect(result?.detail).toContain("memory");
    expect(
      choose([
        local,
        {
          ...other,
          snapshot: {
            ...other.snapshot,
            memory: { usedBytes: 15 * 2 ** 30, totalBytes: 16 * 2 ** 30 },
          },
        },
      ])?.target,
    ).toBe(local);
    expect(
      choose([local, other], { ...preferences, computers: { [local.hostId]: "preferred" } })
        ?.target,
    ).toBe(local);
    expect(
      choose([local, other], { ...preferences, computers: { studio: "less-often" } })?.target,
    ).toBe(local);
    let availability = 1;
    for (let i = 0; i < 10; i++) availability = learnAvailability(availability, false);
    const returned = learnAvailability(availability, true);
    expect(returned).toBeGreaterThan(availability);
    const laptop = { ...other, availability: returned };
    const selected = choose([local, laptop]);
    expect(selected?.target).toBe(local);
    expect(selected?.detail).toContain("Studio was available less often");
    expect(choose([local, laptop], preferences, "studio")?.target).toBe(laptop);
    const unobserved = choose([{ ...local, availability: undefined }]);
    expect(unobserved?.detail).not.toContain("100%");
    expect(unobserved?.detail).toContain("No recent connection history");
  });

  it("excludes stale readings, sleeping computers and manual-only targets without changing an explicit destination", () => {
    const stale = {
      ...other,
      snapshot: {
        ...other.snapshot,
        sampledAt: decodeUtcTimestamp(new Date(now - 120000).toISOString()),
      },
    };
    expect(choose([local, stale])?.target).toBe(local);
    const manual: PlacementPreferences = { ...preferences, computers: { studio: "manual-only" } };
    expect(choose([local, other], manual)?.target).toBe(local);
    expect(choose([local, other], manual, "studio")?.target).toBe(other);
    expect(choose([local], manual, "studio")?.target).toBeUndefined();
    expect(choose([local, other], preferences, local.hostId)?.target).toBe(local);
    expect(choose([stale])?.target).toBeUndefined();
    expect(
      choose([local], { ...preferences, computers: { [local.hostId]: "manual-only" } })?.target,
    ).toBeUndefined();
  });
});
