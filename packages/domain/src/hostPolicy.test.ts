import { describe, expect, it } from "vitest";
import { decodeHostId } from "@octant/contracts/host";
import { listHosts } from "./hostPolicy";

const LOCAL = decodeHostId("local");

describe("listHosts", () => {
  it("returns exactly one healthy host in v1", () => {
    const hosts = listHosts();
    expect(hosts).toHaveLength(1);
    expect(hosts[0]?.hostId).toBe(LOCAL);
    expect(hosts[0]?.health).toBe("healthy");
    expect(hosts[0]?.displayName).toBe("This computer");
  });

  it("names the computer as a file link to it would, and leaves an empty name out", () => {
    expect(listHosts("This Mac", "darwin", "Studio.local")[0]?.networkName).toBe("Studio.local");
    expect(listHosts("This Mac", "darwin", "  ")[0]).not.toHaveProperty("networkName");
  });
});
