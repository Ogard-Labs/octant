import { describe, expect, it } from "vitest";
import { isClaimUnsupported, validateCitationIntegrity } from "./workResearchPolicy";

describe("validateCitationIntegrity", () => {
  const evidence = [
    { citationAnchor: "anchor-1", sourceId: "source-1" },
    { citationAnchor: "anchor-2", sourceId: "source-2" },
  ];
  const sources = [
    { sourceId: "source-1", availability: "fresh" as const },
    { sourceId: "source-2", availability: "fresh" as const },
  ];

  it("validates claims whose anchors resolve to fresh-source evidence", () => {
    expect(
      validateCitationIntegrity({
        evidence,
        sources,
        claims: [{ citationAnchors: ["anchor-1", "anchor-2"] }],
      }),
    ).toEqual({ kind: "valid" });
  });

  it("flags claims with a dangling anchor as unsupported", () => {
    const result = validateCitationIntegrity({
      evidence,
      sources,
      claims: [{ citationAnchors: ["anchor-1", "anchor-missing"] }],
    });
    expect(result.kind).toEqual("unsupported");
    if (result.kind === "unsupported") {
      expect(result.danglingAnchors).toEqual(["anchor-missing"]);
    }
  });

  it("flags claims whose only evidence is on a stale source as unsupported", () => {
    const result = validateCitationIntegrity({
      evidence,
      sources: [
        { sourceId: "source-1", availability: "stale" },
        { sourceId: "source-2", availability: "fresh" },
      ],
      claims: [{ citationAnchors: ["anchor-1"] }],
    });
    expect(result.kind).toEqual("unsupported");
  });

  it("flags claims whose only evidence is on a revoked source as unsupported", () => {
    const result = validateCitationIntegrity({
      evidence,
      sources: [
        { sourceId: "source-1", availability: "revoked" },
        { sourceId: "source-2", availability: "fresh" },
      ],
      claims: [{ citationAnchors: ["anchor-1"] }],
    });
    expect(result.kind).toEqual("unsupported");
  });
});

describe("isClaimUnsupported", () => {
  const evidence = [{ citationAnchor: "anchor-1", sourceId: "source-1" }];
  const sources = [{ sourceId: "source-1", availability: "fresh" as const }];

  it("marks a claim with no anchors as unsupported", () => {
    expect(isClaimUnsupported({ evidence, sources, claim: { citationAnchors: [] } })).toBe(true);
  });

  it("marks a claim with a resolvable anchor as supported", () => {
    expect(
      isClaimUnsupported({ evidence, sources, claim: { citationAnchors: ["anchor-1"] } }),
    ).toBe(false);
  });
});
