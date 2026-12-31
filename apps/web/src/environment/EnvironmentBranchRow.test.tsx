import type { EnvironmentChangedFile } from "@octant/contracts";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EnvironmentBranchRow, type GitMenuItem } from "./EnvironmentBranchRow";

type Row = Parameters<typeof EnvironmentBranchRow>[0];

function show(overrides: Partial<Row> = {}) {
  const menu: ReadonlyArray<GitMenuItem> = [
    { value: "open-git", label: "Open Git", run: vi.fn() },
    { value: "worktrees", label: "Worktrees", run: vi.fn() },
  ];
  const row: Row = {
    branch: { kind: "named", name: "feat/ranking" },
    uncommitted: true,
    filesToCommit: undefined,
    files: [],
    commitsAhead: undefined,
    menu,
    onCommitOrPush: vi.fn(),
    onOpenFile: vi.fn(),
    ...overrides,
  };
  render(<EnvironmentBranchRow {...row} />);
  return row;
}

const file = (
  path: string,
  change: EnvironmentChangedFile["change"] = "modified",
  lines: Partial<Pick<EnvironmentChangedFile, "insertions" | "deletions">> = {},
) => ({ path, change, ...lines }) as EnvironmentChangedFile;

describe("the branch in Environment", () => {
  it("opens the Git actions from its name, which says what is left to commit and to push", async () => {
    const user = userEvent.setup();
    const { menu } = show({ filesToCommit: 3, commitsAhead: 2 });
    const name = screen.getByRole("button", {
      name: "Branch feat/ranking, 3 files to commit, 2 commits to push. More Git actions",
    });
    expect(name).toHaveAttribute("title", "feat/ranking, 3 files to commit, 2 commits to push");
    expect(name).toHaveTextContent("feat/ranking3 files");
    await user.click(name);
    await user.click(await screen.findByRole("menuitem", { name: "Open Git" }));
    expect(menu[0]?.run).toHaveBeenCalledOnce();
  });

  it.each([
    [{ uncommitted: true, filesToCommit: 1, commitsAhead: 2 }, "Commit", "1 file"],
    [{ uncommitted: false, commitsAhead: 1 }, "Push", "1 commit"],
    // The host saw changes and could not count them: the commits are not the button's.
    [{ uncommitted: true, commitsAhead: 2 }, "Commit", undefined],
    [{ uncommitted: false }, "Push", undefined],
  ] as const)("counts what its button takes: %o", async (state, word, count) => {
    const user = userEvent.setup();
    const { onCommitOrPush } = show(state);
    const button = screen.getByRole("button", { name: "Commit or push" });
    expect(button).toHaveTextContent(word);
    expect(document.querySelector(".environment-row__whole")?.textContent).toBe(count);
    await user.click(button);
    expect(onCommitOrPush).toHaveBeenCalledOnce();
  });

  it("names the commit of a checkout on no branch, whole for a reader", () => {
    show({
      branch: { kind: "detached", oid: "0f3c9ab5d1e2" } as Row["branch"],
      uncommitted: false,
    });
    const name = screen.getByRole("button", {
      name: "Detached HEAD at 0f3c9ab5d1e2. More Git actions",
    });
    expect(name).toHaveTextContent("Detached 0f3c9ab");
    expect(name).toHaveAttribute("title", "Detached HEAD at 0f3c9ab5d1e2");
  });

  it("states the branch as a fact where there is nothing to do with it", () => {
    show({ menu: [], onCommitOrPush: undefined, uncommitted: false });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("feat/ranking").closest("p")).toHaveAttribute("title", "feat/ranking");
  });
});

describe("the files a commit takes, under the branch", () => {
  it("names each with its own lines, or says what happened where no lines were counted", async () => {
    const user = userEvent.setup();
    const { onOpenFile } = show({
      filesToCommit: 6,
      files: [
        file("src/ranking.ts", "modified", { insertions: 1200, deletions: 1 }),
        file("src/notes.ts", "untracked", { insertions: 38 }),
        file("docs/logo.png", "untracked"),
        file("src/old.ts", "deleted", { deletions: 12 }),
        file("src/merge.ts", "conflicted", { insertions: 4, deletions: 4 }),
        file("vendor/", "untracked"),
      ],
    });
    const list = screen.getByRole("list", { name: "Files to commit" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual([
      "ranking.ts+1,200 −1",
      "notes.ts+38",
      "logo.pngNew",
      "old.ts−12",
      "merge.tsConflict",
      "vendor/New",
    ]);
    expect(
      within(list)
        .getAllByRole("button")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual([
      "src/ranking.ts, 1,200 lines added, 1 line removed. Open in Review",
      "src/notes.ts, new, 38 lines added. Open in Review",
      "docs/logo.png, new. Open in Review",
      "src/old.ts, deleted, 12 lines removed. Open in Review",
      "src/merge.ts, conflict. Open in Review",
      "vendor/, new. Open in Review",
    ]);
    await user.click(within(list).getByTitle("src/notes.ts"));
    expect(onOpenFile).toHaveBeenCalledExactlyOnceWith("src/notes.ts");
  });

  it("adds the folder only to names that stand twice", () => {
    show({
      filesToCommit: 3,
      files: [file("src/index.ts"), file("test/index.ts"), file("src/app.ts")],
    });
    expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "index.tssrcChanged",
      "index.tstestChanged",
      "app.tsChanged",
    ]);
  });

  it("says how many more there are past the first eight, and opens Git for them", async () => {
    const user = userEvent.setup();
    const files = Array.from({ length: 12 }, (_, index) => file(`src/part-${String(index)}.ts`));
    const { onCommitOrPush } = show({ filesToCommit: 40, files });
    expect(screen.getAllByTitle(/^src\/part-/)).toHaveLength(8);
    await user.click(screen.getByRole("button", { name: "32 more. Open Git" }));
    expect(onCommitOrPush).toHaveBeenCalledOnce();
  });

  it("reads as plain rows where nothing can show a file", () => {
    show({
      menu: [],
      onCommitOrPush: undefined,
      onOpenFile: undefined,
      filesToCommit: 1,
      files: [file("src/app.ts", "added", { insertions: 1 })],
    });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("src/app.ts, new, 1 line added")).toHaveClass("sr-only");
  });
});
