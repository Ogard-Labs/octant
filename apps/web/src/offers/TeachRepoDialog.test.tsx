import { decodeImageGenerationScopeId } from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TeachRepoDialog } from "./TeachRepoDialog";

describe("TeachRepoDialog", () => {
  it("offers Cancel as the ordinary way out and proposes in the accent", () => {
    render(
      <TeachRepoDialog
        client={vi.fn()}
        excerpt="The agent ran the tests twice."
        onClose={vi.fn()}
        scopeId={decodeImageGenerationScopeId("cc000000-0000-4000-8000-000000000001")}
        threadKind="thread.checkout"
      />,
    );
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveAttribute("data-variant", "secondary");
    const propose = screen.getByRole("button", { name: "Propose rule" });
    expect(propose).toHaveAttribute("data-variant", "default");
    expect(propose).toHaveClass("bg-primary");
  });

  it("keeps what was typed when Escape closes it, and forgets it on Cancel", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const dialog = (
      <TeachRepoDialog
        client={vi.fn()}
        excerpt="The agent skipped the changelog."
        onClose={onClose}
        scopeId={decodeImageGenerationScopeId("cc000000-0000-4000-8000-000000000001")}
        threadKind="thread.checkout"
      />
    );
    const first = render(dialog);
    await user.type(screen.getByRole("textbox"), "Write the changelog first");
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    first.unmount();

    const second = render(dialog);
    expect(screen.getByRole("textbox")).toHaveValue("Write the changelog first");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    second.unmount();

    render(dialog);
    expect(screen.getByRole("textbox")).toHaveValue("");
  });
});
