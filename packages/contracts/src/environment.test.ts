import { describe, expect, it } from "vitest";
import {
  decodeCheckoutEnvironmentObservation,
  decodeThreadWorkingDirectory,
  MAX_ENVIRONMENT_CHANGED_FILES,
} from "./environment";

const ids = {
  project: "11111111-1111-4111-8111-111111111111",
} as const;

const ready = {
  status: "ready",
  projectId: ids.project,
  projectName: "Octant",
  repositoryRoot: "/Users/example/Dev/Repos/octant",
  worktreeRoot: "/Users/example/Dev/Repos/octant/.agent-worktrees/issue-52-distilled-shell",
  branch: { kind: "named", name: "feature/issue-52-distilled-shell" },
  changes: "dirty",
  observedAt: "2026-07-16T20:00:00.000Z",
} as const;

describe("Code environment observation", () => {
  it("accepts the Project root and bounded canonical relative working directories", () => {
    expect(decodeThreadWorkingDirectory(".")).toBe(".");
    expect(decodeThreadWorkingDirectory("packages/app")).toBe("packages/app");
  });

  it.each([
    "",
    "/private/project",
    "../sibling",
    "packages/../sibling",
    "packages//app",
    "packages\\app",
    "packages/./app",
    "packages/app/",
    "packages/\0app",
    "e\u0301",
    "a".repeat(4_097),
  ])("rejects unsafe working-directory identity %s", (value) => {
    expect(() => decodeThreadWorkingDirectory(value)).toThrow();
  });

  it("decodes named and detached ready observations", () => {
    expect(decodeCheckoutEnvironmentObservation(ready)).toEqual(ready);
    expect(
      decodeCheckoutEnvironmentObservation({
        ...ready,
        insertions: 84,
        deletions: 61,
        changedFileCount: 3,
        commitsAhead: 2,
      }),
    ).toMatchObject({ insertions: 84, deletions: 61, changedFileCount: 3, commitsAhead: 2 });
    const branchChanges = {
      baseRef: "origin/main",
      insertions: 368,
      deletions: 234,
      changedFileCount: 12,
    };
    expect(decodeCheckoutEnvironmentObservation({ ...ready, branchChanges })).toMatchObject({
      branchChanges,
    });
    expect(() =>
      decodeCheckoutEnvironmentObservation({
        ...ready,
        branchChanges: { ...branchChanges, baseRef: "" },
      }),
    ).toThrow();
    expect(
      decodeCheckoutEnvironmentObservation({ ...ready, insertions: 84, newFilesUncounted: true }),
    ).toMatchObject({ insertions: 84, newFilesUncounted: true });
    // Git's own paths: one may start with a space, and a binary file has no lines.
    const changedFiles = [
      { path: " notes.md", change: "untracked", insertions: 6, deletions: 0 },
      { path: "assets/logo.png", change: "modified" },
    ];
    expect(decodeCheckoutEnvironmentObservation({ ...ready, changedFiles })).toMatchObject({
      changedFiles,
    });
    expect(() =>
      decodeCheckoutEnvironmentObservation({
        ...ready,
        changedFiles: Array.from({ length: MAX_ENVIRONMENT_CHANGED_FILES + 1 }, (_, index) => ({
          path: `src/${String(index)}.ts`,
          change: "modified",
        })),
      }),
    ).toThrow();
    expect(
      decodeCheckoutEnvironmentObservation({
        ...ready,
        branch: { kind: "detached", oid: "a".repeat(40) },
        changes: "clean",
      }),
    ).toMatchObject({ branch: { kind: "detached" }, changes: "clean" });
  });

  it.each(["unavailable", "failed"] as const)("decodes a strict %s observation", (status) => {
    expect(
      decodeCheckoutEnvironmentObservation({
        status,
        projectId: ids.project,
        projectName: "Octant",
        reason:
          status === "unavailable"
            ? "Git is not initialized for this Code Project."
            : "Octant could not inspect Git state.",
        observedAt: "2026-07-16T20:00:00.000Z",
      }),
    ).toMatchObject({ status });
  });

  it("rejects extra properties", () => {
    expect(() => decodeCheckoutEnvironmentObservation({ ...ready, extra: true })).toThrow();
  });

  it.each([
    { field: "repositoryRoot", value: "" },
    { field: "worktreeRoot", value: "" },
  ] as const)("rejects an empty $field", ({ field, value }) => {
    expect(() => decodeCheckoutEnvironmentObservation({ ...ready, [field]: value })).toThrow();
  });

  it("rejects an empty named branch", () => {
    expect(() =>
      decodeCheckoutEnvironmentObservation({
        ...ready,
        branch: { kind: "named", name: "" },
      }),
    ).toThrow();
  });

  it.each(["short", "A".repeat(40), "g".repeat(40), "a".repeat(39), "a".repeat(41)])(
    "rejects an invalid detached OID %s",
    (oid) => {
      expect(() =>
        decodeCheckoutEnvironmentObservation({
          ...ready,
          branch: { kind: "detached", oid },
        }),
      ).toThrow();
    },
  );

  it("rejects a ready observation without its changes state", () => {
    const { changes: _, ...withoutChanges } = ready;

    expect(() => decodeCheckoutEnvironmentObservation(withoutChanges)).toThrow();
  });
});
