import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SettingsFormDialog } from "./SettingsFormDialog";

function renderForm(props: { readonly submitDisabled: boolean; readonly pending?: boolean }) {
  return render(
    <SettingsFormDialog
      description="A key goes to this computer's credential store."
      onClose={vi.fn()}
      onSubmit={vi.fn()}
      open
      reason="Fill in all four fields."
      submitDisabled={props.submitDisabled}
      submitLabel="Store key"
      title="Push key"
      {...(props.pending === undefined ? {} : { pending: props.pending })}
    >
      <input aria-label="Key ID" />
    </SettingsFormDialog>,
  );
}

describe("SettingsFormDialog", () => {
  it("names itself by its title and says what it is for under it", () => {
    renderForm({ submitDisabled: false });
    const dialog = screen.getByRole("dialog", { name: "Push key" });
    expect(dialog).toHaveAccessibleDescription("A key goes to this computer's credential store.");
    expect(screen.getByRole("heading", { level: 2, name: "Push key" })).toBeVisible();
  });

  it("says why its acting answer is held, beside the answer", () => {
    renderForm({ submitDisabled: true });
    const submit = screen.getByRole("button", { name: "Store key" });
    expect(submit).toBeDisabled();
    expect(submit).toHaveAccessibleDescription("Fill in all four fields.");
  });

  it("says no reason while the answer can be given or a change is on its way", () => {
    const { unmount } = renderForm({ submitDisabled: false });
    expect(screen.queryByText("Fill in all four fields.")).toBeNull();
    unmount();
    renderForm({ submitDisabled: true, pending: true });
    expect(screen.queryByText("Fill in all four fields.")).toBeNull();
  });
});
