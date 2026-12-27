import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CodeTurnReviewPreview } from "@octant/contracts";
import { CodeTurnReviewPreviewCard } from "./CodeTurnReviewPreviewCard";

const preview = {
  explanation: "Checkout changes since this turn’s starting capture.",
  capture: {
    final: false,
    version: 3,
    capturedAt: "2026-11-15T19:04:29.000Z",
    baseline: "32962ea0aaaa",
    changedFiles: { total: 0, files: [] },
    diff: {},
  },
} as unknown as CodeTurnReviewPreview;

describe("the checkout capture notes", () => {
  it("fold into one closed line instead of reading as part of the answer", () => {
    const { container } = render(
      <CodeTurnReviewPreviewCard editedFiles preview={preview} settled />,
    );
    const details = container.querySelector("details");
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    expect(container.querySelectorAll("details")).toHaveLength(1);
    expect(details?.querySelector("summary")).toHaveTextContent(
      /^Saved a snapshot of the folder · /,
    );
    expect(screen.getByText(/Latest snapshot/).closest("details")).toBe(details);
    expect(screen.getByText(/A final comparison was not captured/).closest("details")).toBe(
      details,
    );
  });

  it("leave no line under an answer whose snapshot is complete", () => {
    const complete = {
      ...preview,
      status: "ready",
      capture: { ...preview.capture, final: true },
    } as CodeTurnReviewPreview;
    const { container } = render(
      <CodeTurnReviewPreviewCard editedFiles preview={complete} settled />,
    );
    expect(container.querySelector("details")).toBeNull();
  });

  it("tell of a missing snapshot only where the turn edited files", () => {
    const missing = {
      status: "unavailable",
      explanation: "This turn did not record a readable starting capture.",
    } as CodeTurnReviewPreview;
    const card = (editedFiles: boolean) => (
      <CodeTurnReviewPreviewCard editedFiles={editedFiles} preview={missing} settled />
    );
    const { container, rerender } = render(card(false));
    expect(container.querySelector("details")).toBeNull();
    rerender(card(true));
    expect(container.querySelector("summary")).toHaveTextContent("No snapshot of the folder");
  });
});
