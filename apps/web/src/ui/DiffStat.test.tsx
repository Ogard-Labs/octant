import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DiffStat } from "./DiffStat";

describe("DiffStat", () => {
  it("colours the sides that changed", () => {
    const { container } = render(<DiffStat additions={1200} deletions={3} />);
    expect(container.querySelector('[data-diff-kind="addition"]')).toHaveTextContent("+1,200");
    expect(container.querySelector('[data-diff-kind="deletion"]')).toHaveTextContent("−3");
  });

  it("leaves a zero in the surrounding ink, so −0 never reads as a removal", () => {
    const { container, getByText } = render(<DiffStat additions={2} deletions={0} />);
    expect(getByText("−0")).not.toHaveAttribute("data-diff-kind");
    expect(container.querySelectorAll("[data-diff-kind]")).toHaveLength(1);
  });

  it.each([
    [1200, 3, "+1,200 −3"],
    [38, 0, "+38"],
    [0, 1, "−1"],
  ])("in a list draws the sides that changed only: %d and %d", (additions, deletions, drawn) => {
    const { container } = render(
      <DiffStat additions={additions} deletions={deletions} sides="changed" />,
    );
    expect(container.textContent).toBe(drawn);
  });
});
