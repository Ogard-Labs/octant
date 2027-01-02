import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WorkResearchBriefView } from "@octant/client-runtime/work-research-client";
import { WorkResearchPanel } from "./WorkResearchPanel";

function view(overrides: Partial<WorkResearchBriefView> = {}): WorkResearchBriefView {
  return {
    briefId: "brief-1",
    brief: {
      briefId: "brief-1",
      questions: ["What changed in the report?"],
      status: "gathering",
    },
    sources: [],
    revokedSourceIds: [],
    evidence: [],
    claims: [],
    ...overrides,
  } as unknown as WorkResearchBriefView;
}

describe("WorkResearchPanel", () => {
  it("announces an unauthorized surface instead of showing an empty brief list", () => {
    render(<WorkResearchPanel briefs={[]} status="unauthorized" />);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Research is not authorized in this window.",
    );
  });

  it("offers retry only once loading has settled", () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <WorkResearchPanel briefs={[]} status="loading" onRetry={onRetry} />,
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();

    rerender(<WorkResearchPanel briefs={[]} status="failure" onRetry={onRetry} />);
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  it("shows each brief question and its provenance counts", () => {
    render(
      <WorkResearchPanel
        status="ready"
        briefs={[
          view({
            sources: [
              {
                sourceId: "source-1",
                displayName: "Quarterly notes",
                sourceRef: "notes/q3.md",
                availability: "fresh",
              },
            ] as unknown as WorkResearchBriefView["sources"],
          }),
        ]}
      />,
    );

    expect(screen.getByText("What changed in the report?")).toBeVisible();
    expect(screen.getByText("Quarterly notes")).toBeVisible();
    expect(screen.getByText("notes/q3.md")).toBeVisible();
    expect(screen.getByText("1 source · 0 evidence · 0 claims")).toBeVisible();
  });

  it("labels a revoked source as revoked rather than by its stale availability", () => {
    render(
      <WorkResearchPanel
        status="ready"
        briefs={[
          view({
            sources: [
              {
                sourceId: "source-1",
                displayName: "Removed",
                sourceRef: "notes/gone.md",
                availability: "fresh",
              },
            ] as unknown as WorkResearchBriefView["sources"],
            revokedSourceIds: ["source-1"] as unknown as WorkResearchBriefView["revokedSourceIds"],
          }),
        ]}
      />,
    );

    expect(screen.getByText("revoked")).toBeVisible();
  });

  it("marks an unsupported claim in words, not colour alone", () => {
    render(
      <WorkResearchPanel
        status="ready"
        briefs={[
          view({
            claims: [
              { claimId: "claim-1", text: "Revenue grew", citationAnchors: [], unsupported: true },
              {
                claimId: "claim-2",
                text: "Costs fell",
                citationAnchors: ["a#1"],
                unsupported: false,
              },
            ] as unknown as WorkResearchBriefView["claims"],
          }),
        ]}
      />,
    );

    expect(screen.getByText("Unsupported")).toBeVisible();
    expect(screen.getByText("1 citation")).toBeVisible();
  });

  it("shows a finished brief with its evidence and report, and nothing to change it with", () => {
    render(
      <WorkResearchPanel
        status="ready"
        briefs={[
          view({
            sources: [
              {
                sourceId: "source-1",
                displayName: "Quarterly notes",
                sourceRef: "quarterly-notes.md",
                availability: "fresh",
              },
            ] as unknown as WorkResearchBriefView["sources"],
            evidence: [
              {
                evidenceId: "evidence-1",
                sourceId: "source-1",
                citationAnchor: "anchor-1",
                excerpt: "Revenue grew by nine percent",
              },
            ] as unknown as WorkResearchBriefView["evidence"],
            claims: [
              {
                claimId: "claim-1",
                text: "Revenue grew",
                citationAnchors: ["anchor-1"],
                unsupported: false,
              },
            ] as unknown as WorkResearchBriefView["claims"],
            report: {
              claims: [{}],
              evidence: [{}],
            } as unknown as NonNullable<WorkResearchBriefView["report"]>,
          }),
        ]}
      />,
    );

    expect(screen.getByText("Revenue grew by nine percent")).toBeVisible();
    expect(screen.getByText("Report finalized with 1 claim and 1 evidence entry.")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
