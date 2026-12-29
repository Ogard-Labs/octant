import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import type { CheckoutSettingsUpdate } from "./CheckoutSettingsView";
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

async function openLocation(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(screen.getByRole("button", { name: "Change worktree location" }));
  return screen.getByRole("textbox", { name: "Worktree location" });
}

describe("CodeWorktreeSettingsSection", () => {
  it("enables dependency cloning by default and lets a Project with its own settings turn it off", async () => {
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => true);
    const project = projects[0].id;
    const custom = {
      ...settings,
      worktrees: { byProject: { [project]: { startFromOrigin: true } } },
    };
    render(
      <CodeWorktreeSettingsSection
        checkoutProjects={projects}
        onUpdate={update}
        settings={custom as never}
      />,
    );
    const user = userEvent.setup();
    const control = () =>
      screen.getByRole("switch", { name: "Clone dependencies into new worktrees" });
    expect(control()).toBeChecked();
    await user.click(control());
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        worktrees: { ...custom.worktrees, cloneDependencies: false },
      }),
    );
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Applies to" }),
      "Octant (custom)",
    );
    expect(control()).toBeChecked();
    await user.click(control());
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        worktrees: {
          byProject: { [project]: { startFromOrigin: true, cloneDependencies: false } },
        },
      }),
    );
  });

  it("offers Also clone .env files only for a Project on this computer, even when following defaults", async () => {
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => true);
    const user = userEvent.setup();
    const envSwitch = () => screen.queryByRole("switch", { name: "Also clone .env files" });
    const panel = (offer: boolean, selected: ReadonlyArray<string>) => (
      <CodeWorktreeSettingsSection
        checkoutProjects={projects}
        offerEnvFileCloning={offer}
        onUpdate={update}
        settings={{ ...settings, cloneEnvFilesProjectIds: selected } as never}
      />
    );
    const { rerender } = render(panel(true, [projects[1].id]));
    expect(envSwitch()).toBeNull();
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Applies to" }),
      "Octant",
    );
    expect(envSwitch()).toBeEnabled();
    expect(envSwitch()).not.toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Clone dependencies into new worktrees" }),
    ).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("switch", { name: "Also clone .env files" }));
    expect(update.mock.lastCall?.[0].cloneEnvFilesProjectIds).toEqual([
      projects[1].id,
      projects[0].id,
    ]);
    expect(update.mock.lastCall?.[0]).not.toHaveProperty("worktrees");
    rerender(panel(true, [projects[0].id]));
    expect(envSwitch()).toBeChecked();
    await user.click(screen.getByRole("switch", { name: "Also clone .env files" }));
    expect(update.mock.lastCall?.[0].cloneEnvFilesProjectIds).toEqual([]);
    rerender(panel(false, []));
    expect(envSwitch()).toBeNull();
  });

  it("shows defaults and saves custom location, start-from-remote, naming, and cleanup choices", async () => {
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => true);
    render(<CodeWorktreeSettingsSection onUpdate={update} settings={settings as never} />);
    const user = userEvent.setup();

    expect(screen.getByText("Beside each repository")).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Worktree location" })).toBeNull();
    expect(screen.getByRole("switch", { name: "Start from remote" })).toBeChecked();
    expect(screen.getByRole("textbox", { name: "Branch prefix" })).toHaveValue("octant/");
    expect(
      screen.getByRole("switch", { name: "Clean up when a thread is archived" }),
    ).toBeChecked();
    expect(screen.getByRole("switch", { name: "Clean up merged worktrees" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Clean up after inactivity" })).not.toBeChecked();

    const location = await openLocation(user);
    await user.type(location, "/Volumes/Data/Worktrees");
    await user.tab();
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        worktrees: { location: "/Volumes/Data/Worktrees", cleanup: {} },
      }),
    );
    expect(screen.getByText("/Volumes/Data/Worktrees")).toHaveAttribute(
      "title",
      "/Volumes/Data/Worktrees",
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

    // That choice sends words to a model, so the row never says they stay here.
    expect(
      screen.getByText(/^Semantic prefix \(model\) sends words from your prompt to/),
    ).toHaveTextContent("Secrets and file paths are left out first.");
    expect(screen.queryByText(/stay on this computer/)).toBeNull();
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
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => true);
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
      "Remove them",
    );
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ worktrees: { cleanup: { ignoredFiles: "remove" } } }),
    );
  });

  it("supports per-Project overrides and returning a Project to every-Project settings", async () => {
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => true);
    const { rerender } = render(
      <CodeWorktreeSettingsSection
        checkoutProjects={projects}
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
    expect(screen.getByRole("button", { name: "Change worktree location" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Use its own rules" }));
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
        checkoutProjects={projects}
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

    const location = await openLocation(user);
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

    await user.click(screen.getByRole("button", { name: "Follow every Project" }));
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        worktrees: { cleanup: {} },
      }),
    );
  });

  it("refuses invalid worktree locations and invalid branch prefixes without saving", async () => {
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => true);
    render(<CodeWorktreeSettingsSection onUpdate={update} settings={settings as never} />);
    const user = userEvent.setup();

    const location = await openLocation(user);
    await user.type(location, "relative/worktrees");
    await user.tab();
    expect(update).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Worktree location" })).toHaveAccessibleDescription(
      /Use a full path/,
    );
    expect(screen.getByRole("textbox", { name: "Worktree location" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByRole("textbox", { name: "Worktree location" })).toHaveValue(
      "relative/worktrees",
    );

    const prefix = screen.getByRole("textbox", { name: "Branch prefix" });
    await user.clear(prefix);
    await user.type(prefix, "bad prefix/");
    await user.tab();
    expect(update).not.toHaveBeenCalled();
    expect(prefix).toHaveAttribute("aria-invalid", "true");
    expect(prefix).toHaveAccessibleDescription(/branch name cannot hold that/);
    expect(
      within(prefix.closest("[data-setting-id]") as HTMLElement).getByRole("alert"),
    ).toBeVisible();

    await user.clear(prefix);
    await user.type(prefix, "team/");
    expect(prefix).not.toHaveAttribute("aria-invalid");
  });

  it("says a change did not save under the row that was changed", async () => {
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => false);
    render(<CodeWorktreeSettingsSection onUpdate={update} settings={settings as never} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("switch", { name: "Start from remote" }));

    const row = screen.getByRole("group", { name: "Start from remote setting" });
    expect(await within(row).findByRole("alert")).toHaveTextContent("did not save");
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

  it("writes explicit null in a Project override when disabling global inactivity, settled cleanup, or custom location", async () => {
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => true);
    const globalEnabled = {
      ...settings,
      worktrees: {
        location: "/Volumes/Data/Worktrees",
        cleanup: { inactivityDays: 14, settledDays: 3 },
        byProject: {
          [projects[0].id]: {
            location: "/Volumes/Data/Worktrees",
            cleanup: { inactivityDays: 14, settledDays: 3 },
          },
        },
      },
    };
    const { rerender } = render(
      <CodeWorktreeSettingsSection
        checkoutProjects={projects}
        onUpdate={update}
        settings={globalEnabled as never}
      />,
    );
    const user = userEvent.setup();

    expect(screen.getByText("1 Project uses its own rules instead.")).toBeVisible();

    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Applies to" }),
      "Octant (custom)",
    );

    const location = await openLocation(user);
    await user.clear(location);
    await user.tab();
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        worktrees: expect.objectContaining({
          byProject: expect.objectContaining({
            [projects[0].id]: expect.objectContaining({ location: null }),
          }),
        }),
      }),
    );

    await user.click(screen.getByRole("switch", { name: "Clean up after inactivity" }));
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        worktrees: expect.objectContaining({
          byProject: expect.objectContaining({
            [projects[0].id]: expect.objectContaining({
              cleanup: expect.objectContaining({ inactivityDays: null }),
            }),
          }),
        }),
      }),
    );

    // Turning on an unrelated cleanup rule preserves explicit null overrides.
    rerender(
      <CodeWorktreeSettingsSection
        checkoutProjects={projects}
        onUpdate={update}
        settings={
          {
            ...globalEnabled,
            worktrees: {
              ...globalEnabled.worktrees,
              byProject: {
                [projects[0].id]: {
                  location: null,
                  cleanup: { inactivityDays: null, settledDays: 3 },
                },
              },
            },
          } as never
        }
      />,
    );
    expect(screen.getByRole("switch", { name: "Clean up after inactivity" })).not.toBeChecked();
    expect(screen.getByText("Beside each repository")).toBeVisible();

    await user.click(screen.getByRole("switch", { name: "Clean up merged worktrees" }));
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        worktrees: expect.objectContaining({
          byProject: expect.objectContaining({
            [projects[0].id]: expect.objectContaining({
              location: null,
              cleanup: expect.objectContaining({
                inactivityDays: null,
                settledDays: 3,
                whenMerged: true,
              }),
            }),
          }),
        }),
      }),
    );

    await user.click(screen.getByRole("switch", { name: "Clean up settled worktrees" }));
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        worktrees: expect.objectContaining({
          byProject: expect.objectContaining({
            [projects[0].id]: expect.objectContaining({
              cleanup: expect.objectContaining({
                inactivityDays: null,
                settledDays: null,
              }),
            }),
          }),
        }),
      }),
    );
  });

  it("supports Browse folder selection, live location status preview, and running cleanup now", async () => {
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => true);
    const pickLocation = vi.fn(async () => "/Volumes/FastSSD/Worktrees");
    const checkLocation = vi.fn(async (path: string) => ({
      kind: "worktree-location-checked" as const,
      status: path.includes("Offline") ? ("unmounted" as const) : ("will-create" as const),
      resolvedPath: path,
    }));
    const runCleanupNow = vi.fn(async () => ({
      kind: "worktree-cleanup-sweep-ran" as const,
      reclaimedCount: 2,
      skippedCount: 1,
    }));

    const { rerender } = render(
      <CodeWorktreeSettingsSection
        checkLocation={checkLocation}
        onUpdate={update}
        pickLocation={pickLocation}
        runCleanupNow={runCleanupNow}
        settings={settings as never}
      />,
    );
    const user = userEvent.setup();

    // The archive rule is on, but a check never runs it: the row names the rules it needs.
    expect(
      screen.getByRole("switch", { name: "Clean up when a thread is archived" }),
    ).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "Run cleanup now" })).toBeDisabled();
    expect(
      screen.getByText(
        "Turn on cleanup for merged, inactive, settled or unchanged worktrees first.",
      ),
    ).toBeVisible();

    await openLocation(user);
    await user.click(screen.getByRole("button", { name: "Browse…" }));
    expect(pickLocation).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        worktrees: { location: "/Volumes/FastSSD/Worktrees", cleanup: {} },
      }),
    );

    rerender(
      <CodeWorktreeSettingsSection
        checkLocation={checkLocation}
        onUpdate={update}
        pickLocation={pickLocation}
        runCleanupNow={runCleanupNow}
        settings={
          {
            ...settings,
            worktrees: {
              location: "/Volumes/FastSSD/Worktrees",
              cleanup: { whenMerged: true },
            },
          } as never
        }
      />,
    );

    expect(
      await screen.findByText(
        "Will be created on first worktree inside /Volumes/FastSSD/Worktrees.",
      ),
    ).toBeVisible();

    const runButton = screen.getByRole("button", { name: "Run cleanup now" });
    expect(runButton).toBeEnabled();
    await user.click(runButton);
    expect(runCleanupNow).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Cleaned up 2 worktrees. Skipped 1.")).toBeVisible();
  });

  it("refuses blank settled-days input instead of saving zero and resets when a selected Project disappears", async () => {
    const update = vi.fn(async (_input: CheckoutSettingsUpdate) => true);
    const projectA = { id: "10000000-0000-4000-8000-000000000001", name: "Alpha" };
    const { rerender } = render(
      <CodeWorktreeSettingsSection
        checkoutProjects={[projectA]}
        onUpdate={update}
        settings={
          {
            ...settings,
            worktrees: { cleanup: { settledDays: 7 } },
          } as never
        }
      />,
    );
    const user = userEvent.setup();

    const settledInput = screen.getByLabelText("Days after settling");
    await user.clear(settledInput);
    await user.type(settledInput, "   ");
    await user.tab();
    expect(update).not.toHaveBeenCalled();
    expect(settledInput).toHaveAccessibleDescription(/from 0 to 365/);

    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Applies to" }),
      "Alpha",
    );
    expect(screen.getByRole("button", { name: "Use its own rules" })).toBeVisible();

    rerender(
      <CodeWorktreeSettingsSection
        checkoutProjects={[]}
        onUpdate={update}
        settings={
          {
            ...settings,
            worktrees: { cleanup: { settledDays: 7 } },
          } as never
        }
      />,
    );
    expect(screen.queryByRole("button", { name: "Use its own rules" })).toBeNull();
  });
});
