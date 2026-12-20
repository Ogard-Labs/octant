import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MoveToWorktreeDialog } from "./MoveToWorktreeDialog";

function dialog() {
  const onMove = vi.fn(async (branch: string | undefined) => ({
    status: "moved" as const,
    branch: branch ?? "octant/named",
  }));
  render(<MoveToWorktreeDialog onClose={() => {}} onMove={onMove} sourceLabel="repository" />);
  return { onMove, field: screen.getByLabelText("Branch (optional)") };
}

describe("MoveToWorktreeDialog", () => {
  it("says under the field what is wrong with a name Git would refuse and holds Move back", async () => {
    const { onMove, field } = dialog();
    await userEvent.type(field, "my branch~");

    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription("A branch name cannot contain spaces.");
    const move = screen.getByRole("button", { name: "Move" });
    expect(move).toBeDisabled();
    expect(move).toHaveAccessibleDescription("Fix the branch name to move.");

    await userEvent.clear(field);
    await userEvent.type(field, "feature/scroll");
    expect(field).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByText("Fix the branch name to move.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(onMove).toHaveBeenCalledWith("feature/scroll");
  });

  it("waits for the person to leave the field before calling an unfinished name wrong", async () => {
    const { onMove, field } = dialog();
    await userEvent.type(field, "feature/");
    expect(screen.queryByRole("alert")).toBeNull();

    await userEvent.tab();
    expect(screen.getByRole("alert")).toHaveTextContent("A branch name cannot end with a slash.");
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
    expect(onMove).not.toHaveBeenCalled();
  });

  it("moves with the name left empty, for the host to name", async () => {
    const { onMove } = dialog();
    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(onMove).toHaveBeenCalledWith(undefined);
  });
});
