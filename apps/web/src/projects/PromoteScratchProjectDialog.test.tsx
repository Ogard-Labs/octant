import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PromoteScratchProjectDialog } from "./PromoteScratchProjectDialog";

describe("PromoteScratchProjectDialog", () => {
  it("prefills the name, starts with Initialise Git off, and submits without Git when left unchecked", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onPromote = vi.fn(async () => ({ status: "promoted" as const }));
    render(
      <PromoteScratchProjectDialog
        folderPath="/Users/ada/Octant/Work/2026-12-11-draft-brief"
        initialName="Draft brief"
        onClose={onClose}
        onPromote={onPromote}
      />,
    );

    const nameInput = screen.getByLabelText("Project name");
    expect(nameInput).toHaveValue("Draft brief");
    expect(screen.getByText(/as a Work Project/)).toBeVisible();
    expect(screen.getByText(/~\/Octant\/Work\/2026-12-11-draft-brief/)).toBeVisible();
    const gitCheckbox = screen.getByRole("checkbox", { name: "Initialise Git" });
    expect(gitCheckbox).not.toBeChecked();

    await user.clear(nameInput);
    await user.type(nameInput, "Q4 Planning");
    await user.click(screen.getByRole("button", { name: "Turn into project" }));

    await waitFor(() => expect(onPromote).toHaveBeenCalledWith("Q4 Planning", false));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps a Code folder as Code and requests Git only when checked", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onPromote = vi.fn(async () => ({ status: "promoted" as const }));
    render(
      <PromoteScratchProjectDialog
        initialName="Notes"
        projectType="code"
        onClose={onClose}
        onPromote={onPromote}
      />,
    );

    expect(screen.getByText("Keep this folder and its history as a Code Project.")).toBeVisible();
    const gitCheckbox = screen.getByRole("checkbox", { name: "Initialise Git" });
    expect(gitCheckbox).not.toBeChecked();
    await user.click(gitCheckbox);
    await user.click(screen.getByRole("button", { name: "Turn into project" }));

    await waitFor(() => expect(onPromote).toHaveBeenCalledWith("Notes", true));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("shows an inline refusal and stays open when promotion fails", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onPromote = vi.fn(async () => ({
      status: "refused" as const,
      message: "Could not initialise a Git repository in this folder.",
    }));
    render(
      <PromoteScratchProjectDialog initialName="Notes" onClose={onClose} onPromote={onPromote} />,
    );

    await user.click(screen.getByRole("checkbox", { name: "Initialise Git" }));
    await user.click(screen.getByRole("button", { name: "Turn into project" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not initialise a Git repository in this folder.",
    );
    expect(onClose).not.toHaveBeenCalled();
  });
});
