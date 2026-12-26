import type { ExtensionSnapshot } from "@octant/contracts/extension-rpc";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CreateSkillDialog } from "./CreateSkillDialog";

const emptySnapshot: ExtensionSnapshot = {
  sequence: 1 as never,
  snapshotAt: "2026-07-28T12:00:00.000Z" as never,
  packages: [],
  skills: [],
  collisions: [],
};

describe("CreateSkillDialog", () => {
  it("validates fields and submits a new personal skill", async () => {
    const user = userEvent.setup();
    const createSkill = vi.fn(async () => ({
      kind: "skill-created" as const,
      skillName: "code-review",
      snapshot: emptySnapshot,
    }));
    const onCreated = vi.fn();

    render(
      <CreateSkillDialog
        client={{ createSkill }}
        onClose={vi.fn()}
        onCreated={onCreated}
        open
        projects={[
          { projectId: "65000000-0000-4000-8000-000000000001" as never, name: "Alpha Repo" },
        ]}
      />,
    );

    const form = screen.getByRole("form", { name: "Create a skill" });
    await user.click(within(form).getByRole("button", { name: "Create skill" }));
    expect(within(form).getByText(/Use lowercase letters, digits, and hyphens/)).toBeVisible();
    expect(createSkill).not.toHaveBeenCalled();

    await user.type(within(form).getByLabelText("Name"), "code-review");
    await user.type(within(form).getByLabelText("Description"), "Check PR invariants");
    await user.type(within(form).getByLabelText("Instructions"), "Inspect tests and contracts.");
    await user.click(within(form).getByRole("button", { name: "Create skill" }));

    expect(createSkill).toHaveBeenCalledWith({
      name: "code-review",
      description: "Check PR invariants",
      instructions: "Inspect tests and contracts.",
      target: { kind: "personal" },
    });
    expect(onCreated).toHaveBeenCalledWith(emptySnapshot);
  });

  it("shows server validation failures inline without closing", async () => {
    const user = userEvent.setup();
    const createSkill = vi.fn(async () => ({
      kind: "extension-command-failed" as const,
      failure: {
        category: "invalid" as const,
        message: 'A skill named "code-review" already exists in this folder.',
      },
    }));
    const onCreated = vi.fn();

    render(
      <CreateSkillDialog
        client={{ createSkill }}
        onClose={vi.fn()}
        onCreated={onCreated}
        open
        projects={[]}
      />,
    );

    const form = screen.getByRole("form", { name: "Create a skill" });
    await user.type(within(form).getByLabelText("Name"), "code-review");
    await user.type(within(form).getByLabelText("Description"), "Check PR invariants");
    await user.type(within(form).getByLabelText("Instructions"), "Inspect tests.");
    await user.click(within(form).getByRole("button", { name: "Create skill" }));

    expect(
      within(form).getByText('A skill named "code-review" already exists in this folder.'),
    ).toBeVisible();
    expect(onCreated).not.toHaveBeenCalled();
  });
});
