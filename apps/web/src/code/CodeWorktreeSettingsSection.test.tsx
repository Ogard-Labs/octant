import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import type { CodeSettingsUpdate } from "./CodeSettingsView";
import { CodeWorktreeSettingsSection } from "./CodeWorktreeSettingsSection";

const settings = {
  defaultExecutionPolicy: "approval-gated" as const,
  defaultPermissionPersistence: "current-session" as const,
  requireGitRepository: true,
  defaultDiffLayout: "unified" as const,
  worktrees: { cleanup: {} },
  version: 1,
  updatedAt: "2026-11-29T10:00:00.000Z",
};

const projects = [
  { id: "10000000-0000-4000-8000-000000000001", name: "Octant" },
  { id: "10000000-0000-4000-8000-000000000002", name: "Docs" },
] as const;

describe("CodeWorktreeSettingsSection", () => {
  it("shows defaults and saves custom location, start-from-remote, naming, and cleanup choices", async () => {
    const update = vi.fn(async (_input: CodeSettingsUpdate) => true);
    render(<CodeWorktreeSettingsSection onUpdate={update} settings={settings as never} />);
    const user = userEvent.setup();

    expect(screen.getByRole("textbox", { name: "Worktree location" })).toHaveValue("");
    expect(screen.getByRole("switch", { name: "Start from remote" })).toBeChecked();
    expect(screen.getByRole("textbox", { name: "Branch prefix" })).toHaveValue("octant/");
    expect(
      screen.getByRole("switch", { name: "Clean up when a thread is archived" }),
    ).toBeChecked();
    expect(screen.getByRole("switch", { name: "Clean up merged worktrees" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Clean up after inactivity" })).not.toBeChecked();

    const location = screen.getByRole("textbox", { name: "Worktree location" });
    await user.type(location, "/Volumes/Data/Worktrees");
    await user.tab();
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        worktrees: { location: "/Volumes/Data/Worktrees", cleanup: {} },
      }),
    );

    await user.click(screen.getByRole("switch", { name: "Start from remote" }));
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        worktrees: { startFromOrigin: false, cleanup: {} },
      }),
    );

    const prefix = screen.getByRole("textbox", { name: "Branch prefix" });
    await user.clear(prefix);
    await user.type(prefix, "henrik/");
    await user.tab();
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ worktrees: { branchPrefix: "henrik/", cleanup: {} } }),
    );

    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Branch name" }),
      "Semantic prefix (model)",
    );
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ worktrees: { branchNaming: "semantic-model", cleanup: {} } }),
    );

    await user.click(screen.getByRole("switch", { name: "Clean up after inactivity" }));
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ worktrees: { cleanup: { inactivityDays: 30 } } }),
    );
  });

  it("reveals advanced cleanup controls via progressive disclosure and saves settled, unchanged, and ignored-files policies", async () => {
    const update = vi.fn(async (_input: CodeSettingsUpdate) => true);
    render(<CodeWorktreeSettingsSection onUpdate={update} settings={settings as never} />);
    const user = userEvent.setup();

    await user.click(screen.getByText("Advanced cleanup"));

    await user.click(screen.getByRole("switch", { name: "Clean up settled worktrees" }));
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ worktrees: { cleanup: { settledDays: 2 } } }),
    );

    await user.click(screen.getByRole("switch", { name: "Clean up unchanged worktrees" }));
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ worktrees: { cleanup: { whenUnchanged: true } } }),
    );

    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Ignored files on automatic cleanup" }),
      "Remove ignored files (keep edits & untracked)",
    );
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ worktrees: { cleanup: { ignoredFiles: "remove" } } }),
    );
  });

  it("supports per-Project overrides and returning a Project to every-Project settings", async () => {
    const update = vi.fn(async (_input: CodeSettingsUpdate) => true);
    const { rerender } = render(
      <CodeWorktreeSettingsSection
        codeProjects={projects}
        onUpdate={update}
        settings={settings as never}
      />,
    );
    const user = userEvent.setup();

    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Applies to" }),
      "Octant",
    );
    expect(screen.getByRole("textbox", { name: "Worktree location" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Use its own settings" }));
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        worktrees: {
          cleanup: {},
          byProject: {
            [projects[0].id]: { cleanup: {}, startFromOrigin: true },
          },
        },
      }),
    );

    rerender(
      <CodeWorktreeSettingsSection
        codeProjects={projects}
        onUpdate={update}
        settings={
          {
            ...settings,
            worktrees: {
              cleanup: {},
              byProject: { [projects[0].id]: { cleanup: {}, startFromOrigin: true } },
            },
          } as never
        }
      />,
    );

    const location = screen.getByRole("textbox", { name: "Worktree location" });
    expect(location).toBeEnabled();
    await user.type(location, "~/octant-worktrees");
    await user.tab();
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        worktrees: {
          cleanup: {},
          byProject: {
            [projects[0].id]: {
              cleanup: {},
              startFromOrigin: true,
              location: "~/octant-worktrees",
            },
          },
        },
      }),
    );

    await user.click(screen.getByRole("button", { name: "Follow every-Project settings" }));
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        worktrees: { cleanup: {} },
      }),
    );
  });

  it("refuses invalid worktree locations and invalid branch prefixes without saving", async () => {
    const update = vi.fn(async (_input: CodeSettingsUpdate) => true);
    render(<CodeWorktreeSettingsSection onUpdate={update} settings={settings as never} />);
    const user = userEvent.setup();

    const location = screen.getByRole("textbox", { name: "Worktree location" });
    await user.type(location, "relative/worktrees");
    await user.tab();
    expect(update).not.toHaveBeenCalled();
    expect(screen.getByText(/Use an absolute folder path/)).toBeVisible();

    const prefix = screen.getByRole("textbox", { name: "Branch prefix" });
    await user.clear(prefix);
    await user.type(prefix, "bad prefix/");
    await user.tab();
    expect(update).not.toHaveBeenCalled();
    expect(screen.getByText(/cannot use that prefix/)).toBeVisible();
  });

  it("hides cleanup controls on an older host that omits cleanup", () => {
    const { worktrees: _worktrees, ...noChoices } = settings;
    for (const host of [noChoices, { ...settings, worktrees: { branchPrefix: "team/" } }]) {
      const { unmount } = render(
        <CodeWorktreeSettingsSection onUpdate={vi.fn(async () => true)} settings={host as never} />,
      );
      expect(screen.getByRole("textbox", { name: "Branch prefix" })).toBeInTheDocument();
      expect(
        screen.queryByRole("switch", { name: "Clean up when a thread is archived" }),
      ).toBeNull();
      expect(screen.queryByText("Advanced cleanup")).toBeNull();
      unmount();
    }
  });

  it("focuses the worktree setting chosen by settings search", () => {
    const { container } = render(
      <CodeWorktreeSettingsSection
        focusedSetting="code-worktree-cleanup-ignored-files"
        onUpdate={vi.fn(async () => true)}
        settings={settings as never}
      />,
    );
    expect(container.querySelector('[data-focused="true"]')).toHaveTextContent(
      "Ignored files on automatic cleanup",
    );
  });
});
