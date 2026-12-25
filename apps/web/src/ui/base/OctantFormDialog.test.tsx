import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OctantFormDialog } from "./OctantFormDialog";

describe("OctantFormDialog", () => {
  it("names what it is for, starts in the first field and waits for its answer", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(
      <OctantFormDialog
        confirmDisabled
        confirmLabel="Save profile"
        details={<input aria-label="Name" />}
        onCancel={onCancel}
        onConfirm={onConfirm}
        title="New account profile"
      >
        A second sign-in for this provider.
      </OctantFormDialog>,
    );

    const dialog = await screen.findByRole("dialog", { name: "New account profile" });
    expect(dialog).toHaveAccessibleDescription("A second sign-in for this provider.");
    expect(dialog).toHaveClass("octant-form-dialog");
    // A form is for filling in, so focus is not parked on Cancel as a question's is.
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus());
    expect(screen.getByRole("button", { name: "Save profile" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("says beside its answers why the answer is held, and ties it to the answer", async () => {
    render(
      <OctantFormDialog
        confirmDisabled
        confirmLabel="Download"
        confirmReason="This version has no table."
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
        title="Save as Excel"
      >
        A copy of the selected version.
      </OctantFormDialog>,
    );
    const reason = await screen.findByText("This version has no table.");
    expect(reason.closest(".octant-form-dialog__body")).toBeNull();
    expect(screen.getByRole("button", { name: "Download" })).toHaveAccessibleDescription(
      "This version has no table.",
    );
  });

  it("cannot be dismissed while its answer is being carried out", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(
      <OctantFormDialog
        confirmLabel="Save profile"
        onCancel={onCancel}
        onConfirm={vi.fn()}
        pending
        title="New account profile"
      >
        A second sign-in for this provider.
      </OctantFormDialog>,
    );
    expect(await screen.findByRole("button", { name: "Cancel" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(onCancel).not.toHaveBeenCalled();
  });
});
