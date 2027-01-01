import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OctantButton } from "./OctantButton";
import { OctantDialogFooter, OctantDialogHeader } from "./OctantDialogParts";

describe("OctantDialogHeader", () => {
  it("draws no close mark unless the dialog has no answers to leave by", () => {
    render(<OctantDialogHeader title="Move to Project" titleId="t" />);
    expect(screen.getByRole("heading", { level: 2, name: "Move to Project" })).toHaveAttribute(
      "id",
      "t",
    );
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("closes from the mark at the end of the title's line", async () => {
    const onClose = vi.fn();
    render(
      <OctantDialogHeader
        description="Drafts saved on this computer."
        descriptionId="d"
        onClose={onClose}
        title="Saved drafts"
        titleId="t"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.getByText("Drafts saved on this computer.")).toHaveAttribute("id", "d");
  });
});

describe("OctantDialogFooter", () => {
  it("says why the acting answer is held back at its leading edge", () => {
    render(
      <OctantDialogFooter reason="Choose a branch first." reasonId="why">
        <OctantButton variant="secondary">Cancel</OctantButton>
        <OctantButton aria-describedby="why" disabled>
          Switch
        </OctantButton>
      </OctantDialogFooter>,
    );
    expect(screen.getByRole("button", { name: "Switch" })).toHaveAccessibleDescription(
      "Choose a branch first.",
    );
    const footer = screen.getByText("Choose a branch first.").parentElement;
    expect(footer?.firstElementChild).toHaveTextContent("Choose a branch first.");
  });

  it("holds no reason line while the answer is ready", () => {
    const { container } = render(
      <OctantDialogFooter reason={undefined}>
        <OctantButton>Move</OctantButton>
      </OctantDialogFooter>,
    );
    expect(container.querySelector(".octant-dialog__reason")).toBeNull();
  });
});
