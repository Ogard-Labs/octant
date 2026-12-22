import { describe, expect, it } from "vitest";
import { releaseBuildSource } from "./diagnosticBuildSource";
describe("source mapping at release build time", () => {
  const rollback = "b".repeat(40);
  const release = {
    GITHUB_ACTIONS: "true",
    GITHUB_REPOSITORY: "Ogard-Labs/octant",
    OCTANT_RELEASE_VERSION: "0.1.0-preview.123",
    SOURCE_COMMIT: rollback,
    GITHUB_SHA: "a".repeat(40),
  };
  it("uses an exact release event match for stable and Windows and the source-only headless build", () => {
    const workflow = {
      GITHUB_ACTIONS: "true",
      GITHUB_REPOSITORY: "Ogard-Labs/octant",
      GITHUB_WORKFLOW_REF:
        "Ogard-Labs/octant/.github/workflows/release-stable.yml@refs/tags/v0.1.0",
      GITHUB_SHA: "f".repeat(40),
    };
    const head = () => workflow.GITHUB_SHA;
    expect(releaseBuildSource({ ...workflow, OCTANT_RELEASE_VERSION: "0.1.0" }, head)).toEqual({
      version: "0.1.0",
      commit: head(),
    });
    expect(releaseBuildSource(workflow, head)).toEqual({ commit: head() });
    expect(releaseBuildSource(workflow, () => rollback)).toBeUndefined();
    expect(releaseBuildSource({ ...workflow, SOURCE_COMMIT: rollback }, head)).toBeUndefined();
    expect(
      releaseBuildSource(
        {
          ...workflow,
          GITHUB_WORKFLOW_REF: "Ogard-Labs/octant/.github/workflows/ci.yml@refs/heads/main",
        },
        head,
      ),
    ).toBeUndefined();
  });

  it("binds the rollback build to the verified release source, never the workflow revision", () => {
    expect(releaseBuildSource(release, () => rollback)).toEqual({
      version: release.OCTANT_RELEASE_VERSION,
      commit: rollback,
    });
    expect(releaseBuildSource(release, () => release.GITHUB_SHA)).toBeUndefined();
    expect(releaseBuildSource({ ...release, SOURCE_COMMIT: "" }, () => rollback)).toBeUndefined();
    expect(
      releaseBuildSource({}, () => {
        throw new Error("no checkout at runtime");
      }),
    ).toBeUndefined();
  });
});
