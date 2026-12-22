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
