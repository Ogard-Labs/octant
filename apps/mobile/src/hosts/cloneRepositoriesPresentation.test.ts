import { describe, expect, it } from "vitest";
import type { GithubRepositoryRow } from "@octant/contracts";
import {
  detectMobileFolderCollisions,
  formatMobileCloneStatus,
  isValidMobileSubfolderName,
  mobileProfileLabel,
  mobileRepoKey,
  parseMobileRepoReference,
  resolveMobileCollisions,
  type MobileCloneQueueItem,
} from "./cloneRepositoriesPresentation";

function repo(overrides: Partial<GithubRepositoryRow> = {}): GithubRepositoryRow {
  return {
    nodeId: "R_1",
    owner: "acme",
    name: "docs",
    visibility: "private",
    viewerPermission: "admin",
    capabilities: [],
    ...overrides,
  } as GithubRepositoryRow;
}

describe("cloneRepositoriesPresentation", () => {
  it("detects and resolves case-insensitive subfolder collisions per target folder", () => {
    const a: MobileCloneQueueItem = {
      key: mobileRepoKey(repo({ nodeId: "R_1", owner: "acme", name: "docs" })),
      repository: repo({ nodeId: "R_1", owner: "acme", name: "docs" }),
      folderName: "docs",
    };
    const b: MobileCloneQueueItem = {
      key: mobileRepoKey(repo({ nodeId: "R_2", owner: "beta", name: "Docs" })),
      repository: repo({ nodeId: "R_2", owner: "beta", name: "Docs" }),
      folderName: "Docs",
    };

    expect([...detectMobileFolderCollisions([a, b], "dest-1")]).toEqual([a.key, b.key]);
    const resolved = resolveMobileCollisions([a, b], "dest-1");
    expect(resolved.map((entry) => entry.folderName)).toEqual(["acme-docs", "beta-Docs"]);
    expect([...detectMobileFolderCollisions(resolved, "dest-1")]).toEqual([]);
  });

  it("parses github.com and allowed enterprise URLs while refusing unknown hosts", () => {
    expect(parseMobileRepoReference("octant/octant")).toEqual({
      owner: "octant",
      name: "octant",
    });
    expect(
      parseMobileRepoReference("https://ghe.acme.internal/acme/api.git", [
        "github.com",
        "ghe.acme.internal",
      ]),
    ).toEqual({
      host: "ghe.acme.internal",
      owner: "acme",
      name: "api",
    });
    expect(
      parseMobileRepoReference("https://evil.example/acme/api", ["github.com"]),
    ).toBeUndefined();
  });

  it("validates subfolder names and formats profile and clone labels", () => {
    expect(isValidMobileSubfolderName("my-repo")).toBe(true);
    expect(isValidMobileSubfolderName("../bad")).toBe(false);
    expect(mobileProfileLabel({ host: "github.com", login: "henrik" })).toBe("henrik");
    expect(mobileProfileLabel({ host: "ghe.acme.internal", login: "corp" })).toBe(
      "corp · ghe.acme.internal",
    );
    expect(formatMobileCloneStatus({ kind: "completed" }, true)).toBe("Added as Code Project");
    expect(formatMobileCloneStatus({ kind: "completed" }, false)).toBe("Cloned to disk");
  });
});
