import { decodeProjectSummary, type ProjectSummary } from "@octant/contracts/projects";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectRepositorySuggestion } from "@octant/contracts/project-repository-config";
import { ProjectActionsSection } from "./ProjectActionsSection";

type CheckoutProjectSummary = Extract<ProjectSummary, { readonly type: "code" }>;

const ACTION_ID = "81000000-0000-4000-8000-000000000001";

function project(actions?: ReadonlyArray<object>): CheckoutProjectSummary {
  const summary = decodeProjectSummary({
    id: "80000000-0000-4000-8000-000000000001",
    type: "code",
    name: "Web app",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 3,
    createdAt: "2026-10-27T10:00:00.000Z",
    updatedAt: "2026-10-27T10:00:00.000Z",
    binding: { canonicalRoot: "/repositories/web-app" },
    bindingRevisionId: "80000000-0000-4000-8000-000000000002",
    codeAccessPersistence: "current-session",
    ...(actions === undefined ? {} : { actions }),
  });
  if (summary.type !== "code") throw new Error("Expected a Code Project.");
  return summary;
}

function client(repository?: ProjectRepositorySuggestion) {
  return {
    execute: vi.fn(async () => ({
      kind: "project-action-suggestions" as const,
      projectId: project().id,
      ...(repository === undefined ? {} : { repository }),
      suggestions: [
        {
          name: "Dev",
          command: "bun run dev",
          directory: ".",
          source: "package.json" as const,
        },
      ],
    })),
  };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("Project actions editor", () => {
  it("saves automatic setup only after the person reviews a single recipe", async () => {
    const onChange = vi.fn(async () => true);
    render(
      <ProjectActionsSection
        client={client()}
        onChange={onChange}
        project={project([
          { id: ACTION_ID, name: "Prepare", command: "bun install", directory: "." },
        ])}
      />,
    );
    const checkbox = screen.getByRole("checkbox");
    expect(checkbox).not.toBeChecked();
    await userEvent.click(checkbox);
    await userEvent.click(screen.getByRole("button", { name: "Save actions" }));
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ preparesWorktrees: true, command: "bun install" }),
    ]);
  });

  it("saves a suggestion the person confirms, and stops offering it once added", async () => {
    const onChange = vi.fn(async () => true);
    render(<ProjectActionsSection client={client()} onChange={onChange} project={project()} />);

    await userEvent.click(await screen.findByRole("button", { name: /Dev.*bun run dev/ }));
    expect(screen.queryByRole("group", { name: "Suggested actions" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Save actions" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ name: "Dev", command: "bun run dev", directory: "." }),
    ]);
  });

  it("will not save an action without a name and a command", async () => {
    const onChange = vi.fn(async () => true);
    render(<ProjectActionsSection client={client()} onChange={onChange} project={project()} />);

    await userEvent.click(screen.getByRole("button", { name: "Add action" }));

    expect(screen.getByRole("button", { name: "Save actions" })).toBeDisabled();
    expect(screen.getByText(/needs a unique name/)).toBeVisible();
  });

  it("removes a saved action and saves the shorter list", async () => {
    const onChange = vi.fn(async () => true);
    render(
      <ProjectActionsSection
        client={client()}
        onChange={onChange}
        project={project([
          { id: ACTION_ID, name: "Test", command: "bun run test", directory: "." },
        ])}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Remove Test" }));
    await userEvent.click(screen.getByRole("button", { name: "Save actions" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith([]));
  });

  describe("from the repository", () => {
    const found = (command: string, digest: string): ProjectRepositorySuggestion => ({
      status: "found",
      digest: digest.repeat(64).slice(0, 64),
      actions: [{ name: "Check", command, directory: "." }],
      setupAction: "Check",
    });

    it("shows each repository command in full and saves nothing until the person adds and saves it", async () => {
      const onChange = vi.fn(async () => true);
      render(
        <ProjectActionsSection
          client={client(found("bun run check", "a"))}
          onChange={onChange}
          project={project()}
        />,
      );

      const group = await screen.findByRole("group", { name: "From the repository" });
      expect(group).toHaveTextContent("bun run check");
      expect(group).toHaveTextContent("worktree setup");
      expect(onChange).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole("button", { name: /Use Check/ }));
      expect(onChange).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole("button", { name: "Save actions" }));
      await waitFor(() =>
        expect(onChange).toHaveBeenCalledWith([
          expect.not.objectContaining({ preparesWorktrees: true }),
        ]),
      );
    });

    it("says the repository's suggestions changed after an edit and leaves saved actions alone", async () => {
      const onChange = vi.fn(async () => true);
      const first = render(
        <ProjectActionsSection
          client={client(found("bun run check", "a"))}
          onChange={onChange}
          project={project()}
        />,
      );
      await userEvent.click(await screen.findByRole("button", { name: /Use Check/ }));
      await userEvent.click(screen.getByRole("button", { name: "Save actions" }));
      await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
      first.unmount();

      render(
        <ProjectActionsSection
          client={client(found("bun run lint", "b"))}
          onChange={onChange}
          project={project([
            { id: ACTION_ID, name: "Check", command: "bun run check", directory: "." },
          ])}
        />,
      );

      expect(await screen.findByText("The repository's suggestions changed")).toBeVisible();
      expect(screen.getByRole("group", { name: "From the repository" })).toHaveTextContent(
        "bun run lint",
      );
      expect(onChange).toHaveBeenCalledTimes(1);

      expect(screen.getByRole("button", { name: "Replace Check" })).toHaveTextContent(
        "Replace Check",
      );
      await userEvent.click(screen.getByRole("button", { name: "Replace Check" }));
      expect(screen.getAllByLabelText("Action name")).toHaveLength(1);
      await userEvent.click(screen.getByRole("button", { name: "Save actions" }));
      await waitFor(() =>
        expect(onChange).toHaveBeenLastCalledWith([
          expect.objectContaining({ id: ACTION_ID, name: "Check", command: "bun run lint" }),
        ]),
      );
    });

    it("says the repository's suggestions changed even when every action is already saved", async () => {
      localStorage.setItem(
        "octant.repository-suggestions.80000000-0000-4000-8000-000000000001",
        "b".repeat(64),
      );
      render(
        <ProjectActionsSection
          client={client(found("bun run check", "a"))}
          onChange={vi.fn(async () => true)}
          project={project([
            { id: ACTION_ID, name: "Check", command: "bun run check", directory: "." },
          ])}
        />,
      );

      expect(await screen.findByText("The repository's suggestions changed")).toBeVisible();
    });

    it("tells the person why a repository file offered nothing", async () => {
      render(
        <ProjectActionsSection
          client={client({
            status: "refused",
            reason: "invalid",
            message:
              "The repository's .octant/project.json is not valid JSON, so nothing is offered.",
          })}
          onChange={vi.fn(async () => true)}
          project={project()}
        />,
      );

      expect(await screen.findByText(/is not valid JSON/)).toBeVisible();
    });
  });
});
