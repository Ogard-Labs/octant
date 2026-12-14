import { describe, expect, it } from "vitest";
import type { GithubCloneOperation, GithubRepositoryRow } from "@octant/contracts";
import {
  detectMobileFolderCollisions,
  formatMobileCloneStatus,
  isValidMobileSubfolderName,
  mobileCloneStatusOf,
  mobileClonesInFlight,
  mobileProfileLabel,
  mobileRepoKey,
  parseMobileRepoReference,
  resolveMobileCollisions,
  settleUnansweredMobileBatch,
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
    expect(formatMobileCloneStatus({ kind: "completed", addedProject: true })).toBe(
      "Added as Code Project",
    );
    expect(formatMobileCloneStatus({ kind: "completed", addedProject: false })).toBe(
      "Cloned to disk",
    );
  });

  it("reads each repository of a computer-run batch from the computer's own record", () => {
    const base = {
      requestId: "00000000-0000-4000-8000-000000000001",
      mode: "clone",
      repository: { nodeId: "R_1", owner: "acme", name: "docs", visibility: "private" },
      destination: {
        inventoryPath: "/Users/me/Repos",
        destinationPath: "/Users/me/Repos/docs",
        digest: "a".repeat(64),
      },
      version: 2,
      requestedAt: "2026-12-14T10:00:00.000Z",
      updatedAt: "2026-12-14T10:00:00.000Z",
    } as const;
    const at = (overrides: Partial<GithubCloneOperation>) =>
      ({ ...base, state: "queued", ...overrides }) as GithubCloneOperation;

    expect(mobileCloneStatusOf(at({ state: "queued" }), undefined)).toEqual({ kind: "queued" });
    expect(
      mobileCloneStatusOf(at({ state: "cloning" }), { phase: "cloning", message: "50%" }),
    ).toEqual({ kind: "running", progressMessage: "Cloning… 50%" });
    expect(
      mobileCloneStatusOf(
        at({
          state: "completed",
          bindingIssued: true,
          projectId: "aaaaaaaa-0000-4000-8000-000000000001" as never,
        }),
        undefined,
      ),
    ).toEqual({ kind: "completed", addedProject: true });
    expect(
      mobileCloneStatusOf(at({ state: "completed", bindingIssued: false }), undefined),
    ).toEqual({ kind: "completed", addedProject: false });
    // Cloned and verified, but the computer could not make the Project.
    expect(mobileCloneStatusOf(at({ state: "completed", bindingIssued: true }), undefined)).toEqual(
      { kind: "cloned-without-project" },
    );
    expect(
      mobileCloneStatusOf(
        at({ state: "failed", failure: { code: "restart-interrupted" } }),
        undefined,
      ),
    ).toEqual({ kind: "failed", message: "The clone did not complete." });
  });

  it("shows again only the clones a computer still has queued or running", () => {
    const shown = mobileClonesInFlight([
      { operation: operation("never-confirmed", "awaiting-confirmation") },
      { operation: operation("waiting", "queued") },
      { operation: operation("cloning", "cloning"), progress: { phase: "cloning" } },
      { operation: operation("done", "completed") },
    ]);

    expect(shown.map((entry) => [entry.operation.requestId, entry.status.kind])).toEqual([
      ["waiting", "queued"],
      ["cloning", "running"],
    ]);
  });

  it("keeps following the repositories a computer took when its batch answer is lost", () => {
    const queued = (requestId: string) => ({
      operation: operation(requestId, "awaiting-confirmation"),
      status: { kind: "queued" as const },
    });
    const sent = [queued("taken"), queued("not-taken"), queued("unknown")];

    const settled = settleUnansweredMobileBatch(
      sent,
      [
        { operation: operation("taken", "cloning"), progress: { phase: "cloning" } },
        { operation: operation("not-taken", "awaiting-confirmation") },
      ],
      "The computer did not answer.",
    );

    expect(settled.map((entry) => [entry.operation.requestId, entry.status])).toEqual([
      ["taken", { kind: "running", progressMessage: "Cloning…" }],
      ["not-taken", { kind: "failed", message: "The computer did not answer." }],
      ["unknown", { kind: "failed", message: "The computer did not answer." }],
    ]);
    // Without the computer's list nothing can be followed.
    expect(
      settleUnansweredMobileBatch(sent, undefined, "Offline.").map((entry) => entry.status.kind),
    ).toEqual(["failed", "failed", "failed"]);
  });
});

function operation(requestId: string, state: GithubCloneOperation["state"]): GithubCloneOperation {
  return {
    requestId,
    state,
    mode: "clone",
    repository: { nodeId: "R_1", owner: "acme", name: requestId, visibility: "private" },
    destination: {
      inventoryPath: "/Users/me/Repos",
      destinationPath: `/Users/me/Repos/${requestId}`,
      digest: "a".repeat(64),
    },
    version: 2,
    requestedAt: "2026-12-14T10:00:00.000Z",
    updatedAt: "2026-12-14T10:00:00.000Z",
  } as GithubCloneOperation;
}
