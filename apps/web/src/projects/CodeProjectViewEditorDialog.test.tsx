import { decodeProjectId } from "@octant/contracts/projects";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_PROJECT_VIEW_FILTERS, SHARED_VIEW_PREFIX } from "../checkout/codeProjectViewModel";
import CodeProjectViewEditorDialog from "./CodeProjectViewEditorDialog";

const app = decodeProjectId("10000000-0000-4000-8000-000000000001");
const notes = decodeProjectId("10000000-0000-4000-8000-000000000002");
const trip = decodeProjectId("10000000-0000-4000-8000-000000000003");
const projects = [
  { id: app, name: "App", type: "code" },
  { id: notes, name: "Notes", type: "work" },
  { id: trip, name: "Trip", type: "chat" },
] as const;

describe("unified project view editor", () => {
  it.each([
    { choices: ["App"], mode: "code" },
    { choices: ["Notes"], mode: "work" },
    { choices: ["Trip"], mode: "chat" },
    { choices: ["App", "Notes", "Trip"], mode: "all" },
  ])("shares $choices without asking for a mode", async ({ choices, mode }) => {
    const user = userEvent.setup();
    const save = vi.fn(async () => true);
    render(
      <CodeProjectViewEditorDialog
        mode="create"
        scope="all"
        glyph={() => null}
        sharedViews={{ views: undefined, save }}
        onClose={vi.fn()}
        onSave={vi.fn()}
        projects={projects}
      />,
    );
    expect(screen.queryByText(/^(Work|Code|Chat)$/)).toBeNull();
    await user.type(screen.getByLabelText("Project view name"), "Focus");
    await user.click(screen.getByRole("checkbox", { name: "Share with paired devices" }));
    for (const name of choices) await user.click(screen.getByRole("checkbox", { name }));
    await user.click(screen.getByRole("button", { name: "Create project view" }));
    const projectIds = projects.filter((p) => choices.includes(p.name)).map((p) => p.id);
    expect(save).toHaveBeenCalledWith({
      filters: [{ id: expect.any(String), name: "Focus", mode, projectIds }],
      hidden: { projects: [], activity: [] },
    });
  });

  it("keeps the host name, hidden members and local filters on edit", async () => {
    const user = userEvent.setup();
    const save = vi.fn(async () => true);
    const onSave = vi.fn();
    const filter = {
      id: "33333333-3333-4333-8333-333333333333",
      name: "Focus",
      projectIds: [app, "unlisted"],
      mode: "code" as const,
    };
    const other = { name: "Workers", mode: "coordinators" as const, projectIds: [] };
    const hidden = { activity: ["age" as const], projects: [] };
    const view = {
      id: SHARED_VIEW_PREFIX + filter.id,
      name: "Focus · Shared",
      projectIds: filter.projectIds,
      icon: "star" as const,
      color: "blue" as const,
      filters: { ...DEFAULT_PROJECT_VIEW_FILTERS, sorting: "status" as const },
    };
    render(
      <CodeProjectViewEditorDialog
        mode="edit"
        scope="all"
        glyph={() => null}
        sharedViews={{ views: { filters: [filter, other], hidden }, save }}
        onClose={vi.fn()}
        onSave={onSave}
        projects={projects}
        view={view}
      />,
    );
    expect(screen.getByLabelText("Project view name")).toHaveValue("Focus");
    await user.click(screen.getByRole("checkbox", { name: "App" }));
    await user.click(screen.getByRole("checkbox", { name: "Trip" }));
    await user.click(screen.getByRole("button", { name: "Save project view" }));
    const projectIds = ["unlisted", trip];
    expect(save).toHaveBeenCalledWith({
      filters: [{ ...filter, mode: "all", projectIds }, other],
      hidden,
    });
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ ...view, projectIds }));
  });
});
