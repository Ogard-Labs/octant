import type {
  ArchivedWorktree,
  RemoveArchivedWorktreeResult,
} from "@octant/contracts/archived-worktrees";
import { decodeCodeThreadId, decodeProjectId } from "@octant/contracts";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ArchivedWorktreesSettings } from "./ArchivedWorktreesSettings";

const threadId = decodeCodeThreadId("77000000-0000-4000-8000-000000000001");
const projectId = decodeProjectId("77000000-0000-4000-8000-000000000002");
const worktree: ArchivedWorktree = {
  threadId,
  projectId,
  title: "Fix the sidebar",
  branch: "octant/fix-sidebar",
  path: "/repos/.octant-worktrees/r/t",
  sizeBytes: 3 * 1024 * 1024,
  sizeComplete: true,
};

function client(answer: RemoveArchivedWorktreeResult) {
  const list = vi
    .fn<() => Promise<ReadonlyArray<ArchivedWorktree>>>()
    .mockResolvedValueOnce([worktree])
    .mockResolvedValue(answer.kind === "archived-worktree-removed" ? [] : [worktree]);
  const remove = vi.fn(async () => answer);
  const listCleanedUp = vi.fn(async () => []);
  const restore = vi.fn();
  return { list, remove, fake: { list, remove, listCleanedUp, restore } };
}

describe("ArchivedWorktreesSettings", () => {
  it("lists what an archived thread's worktree holds and where", async () => {
    const { fake } = client({ kind: "archived-worktree-removed", threadId });
    render(
      <ArchivedWorktreesSettings client={fake} projectNames={new Map([[projectId, "Octant"]])} />,
    );
    expect(await screen.findByText("Fix the sidebar")).toBeVisible();
    expect(screen.getByText("octant/fix-sidebar")).toBeVisible();
    expect(screen.getByText("/repos/.octant-worktrees/r/t")).toBeVisible();
    expect(screen.getByText(/3\.0 MB/u)).toBeVisible();
  });

  it("lands a link on the row, or on the section's own words while it lists none", async () => {
    const { fake } = client({ kind: "archived-worktree-removed", threadId });
    const settings = (list: typeof fake) => (
      <ArchivedWorktreesSettings
        client={list}
        focusedSetting="archived-worktrees"
        projectNames={new Map()}
      />
    );
    const { unmount } = render(settings(fake));
    await waitFor(() => expect(screen.getByRole("button", { name: "Remove…" })).toHaveFocus());
    unmount();

    render(settings({ ...fake, list: vi.fn(async () => []) }));
    const words = await screen.findByText("No archived thread keeps a worktree.");
    expect(document.activeElement).toContainElement(words);
  });

  it("asks before removing a worktree and says the branch stays", async () => {
    const user = userEvent.setup();
    const { fake, remove } = client({ kind: "archived-worktree-removed", threadId });
    render(<ArchivedWorktreesSettings client={fake} projectNames={new Map()} />);
    const row = (await screen.findByText("Fix the sidebar")).closest("[data-setting-id]");
    if (!(row instanceof HTMLElement)) throw new Error("expected the worktree's row");
    await user.click(within(row).getByRole("button", { name: "Remove…" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/its commits stay/u)).toBeVisible();
    expect(remove).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Remove worktree" }));

    await waitFor(() => expect(remove).toHaveBeenCalledWith(threadId));
    expect(await screen.findByText("No archived thread keeps a worktree.")).toBeVisible();
  });

  it("says why the host kept a worktree with uncommitted changes", async () => {
    const user = userEvent.setup();
    const { fake } = client({
      kind: "archived-worktree-refused",
      reason: "dirty",
      message: "The worktree has uncommitted changes.",
    });
    render(<ArchivedWorktreesSettings client={fake} projectNames={new Map()} />);
    await user.click(await screen.findByRole("button", { name: "Remove…" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove worktree" }),
    );
    expect(await screen.findByText("The worktree has uncommitted changes.")).toBeVisible();
    expect(screen.getByText("Fix the sidebar")).toBeVisible();
  });

  it("tells a paired device the worktrees are managed on the host", () => {
    render(<ArchivedWorktreesSettings client={undefined} projectNames={new Map()} />);
    expect(screen.getByText("Worktrees are managed on the computer running Octant.")).toBeVisible();
  });

  it("lists a multi-repository worktree set, confirms set removal, and surfaces initialized-submodule refusals", async () => {
    const user = userEvent.setup();
    const setWorktree: ArchivedWorktree = {
      threadId,
      projectId,
      title: "Shared API change",
      branch: "octant/shared-api",
      path: "/repos/.octant-worktrees/sets/p/t",
      sizeBytes: 6 * 1024 * 1024,
      sizeComplete: true,
      repositories: [
        { label: "app", path: "/repos/.octant-worktrees/sets/p/t/app" },
        { label: "lib", path: "/repos/.octant-worktrees/sets/p/t/lib" },
      ],
    };
    const list = vi.fn(async () => [setWorktree]);
    const remove = vi.fn(
      async (): Promise<RemoveArchivedWorktreeResult> => ({
        kind: "archived-worktree-refused",
        reason: "initialized-submodule",
        message:
          "Octant kept this worktree because submodule libs/core is initialized. Push or move any submodule commits first.",
      }),
    );
    const listCleanedUp = vi.fn(async () => []);
    render(
      <ArchivedWorktreesSettings
        client={{ list, remove, listCleanedUp, restore: vi.fn() }}
        projectNames={new Map([[projectId, "Workspace"]])}
      />,
    );

    expect(await screen.findByText("Shared API change")).toBeVisible();
    expect(screen.getByText(/2 repositories/u)).toBeVisible();
    expect(screen.getByText(/app, lib/u)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Remove…" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Deletes all 2 worktrees under/i)).toBeVisible();
    expect(within(dialog).getByText(/initialized submodule/i)).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Remove worktree set" }));

    expect(await screen.findByText(/submodule libs\/core is initialized/i)).toBeVisible();
  });
});
