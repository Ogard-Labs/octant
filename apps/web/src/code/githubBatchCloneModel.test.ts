import { describe, expect, it } from "vitest";
import type { GithubRepositoryRow } from "@octant/contracts";
import {
  detectBatchFolderCollisions,
  isValidSubfolderName,
  repoSelectionKey,
  resolveCollisionsWithOwnerPrefix,
  type GithubBatchQueueItem,
} from "./githubBatchCloneModel";

function row(overrides: Partial<GithubRepositoryRow> = {}): GithubRepositoryRow {
  return {
    nodeId: "R_1",
    owner: "octant",
    name: "docs",
    visibility: "private",
    viewerPermission: "admin",
    capabilities: [],
    ...overrides,
  } as GithubRepositoryRow;
}

describe("githubBatchCloneModel", () => {
  it("detects case-insensitive subfolder collisions within the same parent folder only", () => {
    const a: GithubBatchQueueItem = {
      key: repoSelectionKey(row({ nodeId: "R_1", owner: "acme", name: "docs" })),
      repository: row({ nodeId: "R_1", owner: "acme", name: "docs" }),
      folderName: "docs",
    };
    const b: GithubBatchQueueItem = {
      key: repoSelectionKey(row({ nodeId: "R_2", owner: "beta", name: "Docs" })),
      repository: row({ nodeId: "R_2", owner: "beta", name: "Docs" }),
      folderName: "Docs",
    };
    const c: GithubBatchQueueItem = {
      key: repoSelectionKey(row({ nodeId: "R_3", owner: "gamma", name: "docs" })),
      repository: row({ nodeId: "R_3", owner: "gamma", name: "docs" }),
      folderName: "docs",
      destinationId: "folder-2",
    };

    expect([...detectBatchFolderCollisions([a, b, c], "folder-1")]).toEqual([a.key, b.key]);
    expect([...detectBatchFolderCollisions([a, b, c], undefined)]).toEqual([]);
  });

  it("renames colliding items with owner prefixes without touching non-colliding items", () => {
    const a: GithubBatchQueueItem = {
      key: "github.com|R_1",
      repository: row({ nodeId: "R_1", owner: "acme", name: "docs" }),
      folderName: "docs",
    };
    const b: GithubBatchQueueItem = {
      key: "github.com|R_2",
      repository: row({ nodeId: "R_2", owner: "beta", name: "docs" }),
      folderName: "docs",
    };
    const c: GithubBatchQueueItem = {
      key: "github.com|R_3",
      repository: row({ nodeId: "R_3", owner: "acme", name: "api" }),
      folderName: "api",
    };

    const resolved = resolveCollisionsWithOwnerPrefix([a, b, c], "folder-1");
    expect(resolved.map((item) => item.folderName)).toEqual(["acme-docs", "beta-docs", "api"]);
    expect([...detectBatchFolderCollisions(resolved, "folder-1")]).toEqual([]);
  });

  it("rejects empty, traversal, reserved, trailing-dot, and contract-invalid folder names", () => {
    expect(isValidSubfolderName("my-repo")).toBe(true);
    expect(isValidSubfolderName("repo.v2")).toBe(true);
    expect(isValidSubfolderName("")).toBe(false);
    expect(isValidSubfolderName("..")).toBe(false);
    expect(isValidSubfolderName(".")).toBe(false);
    expect(isValidSubfolderName("sub/dir")).toBe(false);
    expect(isValidSubfolderName("sub\\dir")).toBe(false);
    expect(isValidSubfolderName("bad:name")).toBe(false);
    expect(isValidSubfolderName("has space")).toBe(false);
    expect(isValidSubfolderName(".octant-incoming")).toBe(false);
    expect(isValidSubfolderName(".octant-quarantine")).toBe(false);
    expect(isValidSubfolderName(".git")).toBe(false);
    expect(isValidSubfolderName("repo.git")).toBe(false);
    expect(isValidSubfolderName("repo.")).toBe(false);
    expect(isValidSubfolderName("a".repeat(101))).toBe(false);
  });

  it("keeps owner-prefixed collision resolutions within the 100-character folder limit", () => {
    const longName = "r".repeat(95);
    const a: GithubBatchQueueItem = {
      key: "github.com|R_1",
      repository: row({ nodeId: "R_1", owner: "long-org-name", name: longName }),
      folderName: longName,
    };
    const b: GithubBatchQueueItem = {
      key: "github.com|R_2",
      repository: row({ nodeId: "R_2", owner: "long-org-name", name: longName }),
      folderName: longName,
    };
    const resolved = resolveCollisionsWithOwnerPrefix([a, b], "folder-1");
    expect(resolved.every((item) => isValidSubfolderName(item.folderName))).toBe(true);
    expect([...detectBatchFolderCollisions(resolved, "folder-1")]).toEqual([]);
  });
});
