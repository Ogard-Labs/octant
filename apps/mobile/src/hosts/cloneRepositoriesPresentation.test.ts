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

  it("parses github.com and allowed enterprise URLs while preserving explicit hosts and refusing unknown hosts", () => {
    expect(parseMobileRepoReference("octant/octant")).toEqual({
      owner: "octant",
      name: "octant",
    });
    expect(parseMobileRepoReference("corp_dev/service")).toEqual({
      owner: "corp_dev",
      name: "service",
    });
    expect(parseMobileRepoReference("HTTPS://GitHub.com/octant/octant.git")).toEqual({
      host: "github.com",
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

  it("validates subfolder names strictly and keeps resolved collisions within contract limits", () => {
    expect(isValidMobileSubfolderName("my-repo")).toBe(true);
    expect(isValidMobileSubfolderName("../bad")).toBe(false);
    expect(isValidMobileSubfolderName("has space")).toBe(false);
    expect(isValidMobileSubfolderName(".octant-incoming")).toBe(false);
    expect(isValidMobileSubfolderName(".git")).toBe(false);
    expect(isValidMobileSubfolderName("repo.git")).toBe(false);
    expect(isValidMobileSubfolderName("repo.")).toBe(false);
    expect(isValidMobileSubfolderName("a".repeat(101))).toBe(false);

    const longName = "r".repeat(95);
    const resolved = resolveMobileCollisions(
      [
        {
          key: "github.com|R_1",
          repository: repo({ nodeId: "R_1", owner: "long-org-name", name: longName }),
          folderName: longName,
        },
        {
          key: "github.com|R_2",
          repository: repo({ nodeId: "R_2", owner: "long-org-name", name: longName }),
          folderName: longName,
        },
      ],
      "dest-1",
    );
    expect(resolved.every((entry) => isValidMobileSubfolderName(entry.folderName))).toBe(true);
    expect([...detectMobileFolderCollisions(resolved, "dest-1")]).toEqual([]);

    expect(mobileProfileLabel({ host: "github.com", login: "henrik" })).toBe("henrik");
    expect(mobileProfileLabel({ host: "ghe.acme.internal", login: "corp" })).toBe(
      "corp · ghe.acme.internal",
    );
    expect(formatMobileCloneStatus({ kind: "completed" }, true)).toBe("Added as Code Project");
    expect(formatMobileCloneStatus({ kind: "completed" }, false)).toBe("Cloned to disk");
  });
});
