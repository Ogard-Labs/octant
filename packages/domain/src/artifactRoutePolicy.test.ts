import { describe, expect, it } from "vitest";
import { ArtifactKind } from "@octant/contracts/artifact-library";
import {
  artifactFolder,
  artifactPath,
  matchArtifactRoute,
  validArtifactLayout,
} from "./artifactRoutePolicy";

const source = { id: "abc", projectId: "p", kind: "spreadsheet" as const };
describe("artifact destinations", () => {
  it("expands every type under the selected Sync root, with no implicit Project", () => {
    expect(
      ArtifactKind.literals.map((kind) =>
        artifactFolder("octant/artifacts/{type}", { kind, project: "House", date: "2026-02-01" }),
      ),
    ).toEqual(
      [
        "documents",
        "spreadsheets",
        "designs",
        "prototypes",
        "presentations",
        "dashboards",
        "diagrams",
        "charts",
        "tables",
        "plans",
        "code",
        "images",
        "videos",
        "mixed",
      ].map((name) => "octant/artifacts/" + name),
    );
    expect(artifactFolder("{date}/{project}/{type}", { kind: "plan", date: "2026-04-01" })).toBe(
      "2026-04-01/unfiled/plans",
    );
    expect(
      artifactPath({
        layout: "",
        kind: "plan",
        date: "2026-04-01",
        title: "/../A:B",
        suffix: "1234",
        extension: "md",
        sequence: 3,
      }),
    ).toBe("A-B-1234-v3.md");
  });
  it("refuses absolute paths, traversal and reserved names", () => {
    for (const path of [
      "/x",
      "../x",
      "//abc",
      "a//b",
      "a/.",
      "a/CON.csv",
      "C:\\Folder",
      ".Git",
      "trailing.",
      "a/{script}",
      "a/./b",
    ]) {
      expect(validArtifactLayout(path), path).toBe(false);
    }
  });
  it("chooses the most specific match, even Off, and skips unfiled work until requested", () => {
    const base = { includeUnfiled: false, enabled: true };
    const rules = [
      base,
      { ...base, kind: source.kind },
      { ...base, projectId: "p" },
      { ...base, kind: source.kind, projectId: "p" },
      { ...base, artifactId: "abc", enabled: false },
    ];
    for (let i = rules.length; i > 0; i--)
      expect(matchArtifactRoute(rules.slice(0, i), source)).toBe(rules[i - 1]);
    expect(matchArtifactRoute(rules, { ...source, projectId: null })).toBeUndefined();
    expect(
      matchArtifactRoute([{ ...base, includeUnfiled: true }], { ...source, projectId: null }),
    ).toBeDefined();
  });
});
