import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CodeWorktreeRef } from "@octant/contracts/checkout-threads";
import { CodeBranchSelector } from "./CodeBranchSelector";

const refs: ReadonlyArray<CodeWorktreeRef> = [
  { name: "development", kind: "local", isCurrent: true },
  { name: "feature/model-picker", kind: "local", hasWorktree: true },
  { name: "origin/development", kind: "remote", remoteName: "origin" },
  { name: "origin/main", kind: "remote", remoteName: "origin" },
] as never;

describe("CodeBranchSelector", () => {
  it("opens a searchable ref list from the trigger and reports the selection", async () => {
    const user = userEvent.setup();
    const onSelectRef = vi.fn();
    const onOpen = vi.fn();
    render(
      <CodeBranchSelector
        branch="development"
        onOpen={onOpen}
        onSelectRef={onSelectRef}
        refs={refs}
        remoteName="origin"
        startFromOrigin
        startFromOriginAvailable
        onStartFromOriginChange={() => undefined}
      />,
    );

    expect(screen.getByRole("button", { name: "Base branch" })).toHaveTextContent("development");
    await user.click(screen.getByRole("button", { name: "Base branch" }));
    expect(onOpen).toHaveBeenCalled();

    const menu = await screen.findByRole("dialog", { name: "Choose base branch" });
    expect(within(menu).getByRole("option", { name: "developmentcurrent" })).toBeVisible();
    expect(
      within(menu).getByRole("option", { name: "feature/model-pickerworktree" }),
    ).toBeVisible();

    await user.type(within(menu).getByRole("searchbox", { name: "Search refs" }), "main");
    expect(within(menu).queryByRole("option", { name: /feature/ })).not.toBeInTheDocument();
    await user.click(within(menu).getByRole("option", { name: "origin/mainorigin" }));

    expect(onSelectRef).toHaveBeenCalledWith(refs[3]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("puts the caret in the search field when the ref list opens", async () => {
    const user = userEvent.setup();
    render(
      <CodeBranchSelector
        branch="development"
        onSelectRef={() => undefined}
        onStartFromOriginChange={() => undefined}
        refs={refs}
        remoteName="origin"
        startFromOrigin
        startFromOriginAvailable
      />,
    );

    await user.click(screen.getByRole("button", { name: "Base branch" }));
    const menu = await screen.findByRole("dialog", { name: "Choose base branch" });
    // The popup itself takes focus first; the field the reader came to type in
    // has to claim it back, or the list opens onto a dead keyboard.
    await waitFor(() =>
      expect(within(menu).getByRole("searchbox", { name: "Search refs" })).toHaveFocus(),
    );
  });

  it("labels the trigger with the local branch when not starting from origin", () => {
    render(
      <CodeBranchSelector
        branch="development"
        onSelectRef={() => undefined}
        refs={refs}
        startFromOrigin={false}
      />,
    );
    expect(screen.getByRole("button", { name: "Base branch" })).toHaveTextContent("development");
  });

  it("disables the start-from-origin switch when no usable remote exists", async () => {
    const user = userEvent.setup();
    render(
      <CodeBranchSelector
        branch="development"
        onSelectRef={() => undefined}
        onStartFromOriginChange={() => undefined}
        refs={refs}
        startFromOrigin={false}
        startFromOriginAvailable={false}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Base branch" }));
    expect(
      await screen.findByRole("switch", { name: "Start from origin in selector" }),
    ).toHaveAttribute("data-disabled");
  });

  it("resets virtual focus when reopened after a keyboard pick from filtered results", async () => {
    const user = userEvent.setup();
    const onSelectRef = vi.fn();
    render(
      <CodeBranchSelector
        branch="development"
        onSelectRef={onSelectRef}
        refs={refs}
        remoteName="origin"
        startFromOrigin={false}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Base branch" }));
    const menu = await screen.findByRole("dialog", { name: "Choose base branch" });
    const search = within(menu).getByRole("searchbox", { name: "Search refs" });
    await user.type(search, "main");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onSelectRef).toHaveBeenCalledTimes(1);
    expect(onSelectRef).toHaveBeenLastCalledWith(refs[3]);

    await user.click(screen.getByRole("button", { name: "Base branch" }));
    const reopened = await screen.findByRole("dialog", { name: "Choose base branch" });
    const reopenedSearch = within(reopened).getByRole("searchbox", { name: "Search refs" });
    await waitFor(() => expect(reopenedSearch).toHaveFocus());
    expect(reopenedSearch).not.toHaveAttribute("aria-activedescendant");
    await user.keyboard("{Enter}");
    expect(onSelectRef).toHaveBeenCalledTimes(1);
  });
});
