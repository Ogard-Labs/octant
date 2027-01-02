import type { WorkSourceAvailability } from "@octant/contracts/work-research";

/**
 * Citation integrity validation result. `valid` means every claim anchor
 * resolves to recorded evidence; `unsupported` means one or more anchors
 * dangle. Unsupported claims are flagged honestly, not silently dropped.
 */
export type CitationIntegrityResult =
  | { readonly kind: "valid" }
  | { readonly kind: "unsupported"; readonly danglingAnchors: ReadonlyArray<string> };

/**
 * Validate citation integrity for a set of claims against recorded evidence.
 * Every claim's citation anchors must resolve to an evidence entry's citation
 * anchor for a source that is currently `fresh`. Anchors that resolve only to
 * stale, unavailable, or revoked sources, or to no evidence at all, are
 * dangling and the claim is unsupported. Returns the dangling anchors so the
 * server can flag the claim's `unsupported` field honestly.
 */
export function validateCitationIntegrity(input: {
  readonly evidence: ReadonlyArray<{
    readonly citationAnchor: string;
    readonly sourceId: string;
  }>;
  readonly sources: ReadonlyArray<{
    readonly sourceId: string;
    readonly availability: WorkSourceAvailability;
  }>;
  readonly claims: ReadonlyArray<{
    readonly citationAnchors: ReadonlyArray<string>;
  }>;
}): CitationIntegrityResult {
  const freshSourceIds = new Set(
    input.sources
      .filter((source) => source.availability === "fresh")
      .map((source) => source.sourceId),
  );
  const supportedAnchors = new Set(
    input.evidence
      .filter((entry) => freshSourceIds.has(entry.sourceId))
      .map((entry) => entry.citationAnchor),
  );
  const dangling = new Set<string>();
  for (const claim of input.claims) {
    for (const anchor of claim.citationAnchors) {
      if (!supportedAnchors.has(anchor)) {
        dangling.add(anchor);
      }
    }
  }
  if (dangling.size === 0) return { kind: "valid" };
  return { kind: "unsupported", danglingAnchors: [...dangling] };
}

/**
 * Determine whether a claim is unsupported given the recorded evidence and
 * source availability. Convenience wrapper around `validateCitationIntegrity`
 * for a single claim. A claim with no anchors is unsupported.
 */
export function isClaimUnsupported(input: {
  readonly evidence: ReadonlyArray<{ readonly citationAnchor: string; readonly sourceId: string }>;
  readonly sources: ReadonlyArray<{
    readonly sourceId: string;
    readonly availability: WorkSourceAvailability;
  }>;
  readonly claim: { readonly citationAnchors: ReadonlyArray<string> };
}): boolean {
  if (input.claim.citationAnchors.length === 0) return true;
  const result = validateCitationIntegrity({
    evidence: input.evidence,
    sources: input.sources,
    claims: [input.claim],
  });
  return result.kind === "unsupported";
}
