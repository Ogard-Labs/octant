import { decodeProjectId, type CheckoutEnvironmentObservation } from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EnvironmentGitGroup } from "./EnvironmentGitGroup";
import { PaneDockToolsContext } from "../shell/PaneDockTools";
import { buildDockToolButtons } from "../shell/dockToolButtonsModel";

const projectId = decodeProjectId("00000000-0000-4000-8000-000000000901");
const observedAt = "2026-07-16T09:00:00.000Z" as CheckoutEnvironmentObservation["observedAt"];

const readyObservation: Extract<CheckoutEnvironmentObservation, { status: "ready" }> = {
  status: "ready",
  projectId,
  projectName: "Octant",
  observedAt,
  repositoryRoot: "/Users/example/Dev/Repos/octant",
  worktreeRoot:
    "/Users/example/Dev/Repos/octant/.agent-worktrees/issue-52-reference-faithful-shell",
  branch: { kind: "named", name: "feature/issue-52-reference-faithful-shell" },
  changes: "dirty",
};

function renderGroup(overrides: Partial<React.ComponentProps<typeof EnvironmentGitGroup>> = {}) {
  return render(
    <EnvironmentGitGroup observation={readyObservation} status="ready" {...overrides} />,
  );
}

describe("EnvironmentGitGroup", () => {
  it("marks the Changes row as current only while Review is in front in the visible side panel", () => {
    const inspector = (activeTabId: string, panelShown = true) => (
      <PaneDockToolsContext.Provider
        value={{
          sidePanelShown: panelShown,
          onPress: vi.fn(),
          onMenuAction: vi.fn(),
          onTogglePanel: vi.fn(),
          model: buildDockToolButtons({
            surfaces: [
              { id: "review", label: "Review" },
              { id: "files", label: "Files" },
            ],
            tabs: [
              { id: "diff", surface: "review" },
              { id: "tree", surface: "files" },
            ],
            shownTabIds: ["diff", "tree"],
            activeTabId,
            dockOpen: true,
            dockPresentedOpen: true,
            panelShown,
            bottomHeld: [],
            bottomPresentedOpen: false,
          }),
        }}
      >
        <EnvironmentGitGroup
          observation={readyObservation}
          onOpenChanges={vi.fn()}
          status="ready"
        />
      </PaneDockToolsContext.Provider>
    );
    const { rerender } = render(inspector("diff"));
    const changes = screen.getByRole("button", { name: /^Changes, uncommitted/ });
    expect(changes).toHaveAttribute("aria-current", "true");
    rerender(inspector("tree"));
    expect(changes).not.toHaveAttribute("aria-current");
    rerender(inspector("diff", false));
    expect(changes).not.toHaveAttribute("aria-current");
  });

  it("reports changes without repeating the worktree path from the folder's row", () => {
    renderGroup();
    expect(screen.getByText("Changes")).toBeVisible();
    expect(screen.queryByTitle(readyObservation.worktreeRoot)).toBeNull();
    expect(screen.queryByText("Worktree")).toBeNull();
  });

  it.each([
    // The branch over the row counts the files, so the row draws the lines.
    [
      "files and lines",
      { changedFileCount: 4, insertions: 2128, deletions: 34 },
      "+2,128 −34",
      "Changes, 4 files, 2,128 lines added, 34 lines removed",
    ],
    [
      "one file",
      { changedFileCount: 1, insertions: 1, deletions: 1 },
      "+1 −1",
      "Changes, 1 file, 1 line added, 1 line removed",
    ],
    // A binary or an empty file has no lines, so none are claimed.
    [
      "one binary file only",
      { changedFileCount: 1, insertions: 0, deletions: 0 },
      "1 file",
      "Changes, 1 file",
    ],
    ["lines that were never counted", { changedFileCount: 2 }, "2 files", "Changes, 2 files"],
    [
      "lines with no file count",
      { insertions: 12, deletions: 4 },
      "+12 −4",
      "Changes, 12 lines added, 4 lines removed",
    ],
    ["neither", {}, "Uncommitted", "Changes, uncommitted"],
    [
      "nothing at all but a dirty tree",
      { insertions: 0, deletions: 0 },
      "Uncommitted",
      "Changes, uncommitted",
    ],
  ])("reads %s as one value and speaks it as one sentence", (_case, counts, drawn, spoken) => {
    renderGroup({ observation: { ...readyObservation, ...counts } });

    const row = screen.getByText("Changes").closest("p");
    expect(row?.querySelector(".environment-row__detail")).toHaveTextContent(drawn);
    expect(row?.querySelector(".environment-row__detail")?.textContent?.trim()).toBe(drawn);
    expect(screen.getByText(spoken)).toHaveClass("sr-only");
    expect(screen.queryByText(/[+−]0/)).not.toBeInTheDocument();
  });

  it.each([
    [
      "committed work on a clean tree",
      { changes: "clean" },
      { changedFileCount: 14, insertions: 368, deletions: 234 },
      "+368 −234",
      "Changes, 14 files, 368 lines added, 234 lines removed against origin/main. Open Review",
    ],
    [
      "commits and edits together",
      { changes: "dirty", changedFileCount: 1, insertions: 2, deletions: 0 },
      { changedFileCount: 14, insertions: 368, deletions: 234 },
      "+368 −234",
      "Changes, 14 files, 368 lines added, 234 lines removed against origin/main, 1 file not committed. Open Review",
    ],
    [
      "a binary file alone",
      { changes: "clean" },
      { changedFileCount: 1, insertions: 0, deletions: 0 },
      "1 file",
      "Changes, 1 file against origin/main. Open Review",
    ],
  ] as const)(
    "counts the whole branch against its base: %s",
    (_case, tree, branch, drawn, name) => {
      renderGroup({
        observation: {
          ...readyObservation,
          ...tree,
          branchChanges: { baseRef: "origin/main", ...branch },
        },
        onOpenChanges: vi.fn(),
      });
      const row = screen.getByRole("button", { name });
      expect(row).toHaveTextContent("vs origin/main");
      expect(row.querySelector(".environment-row__detail")?.textContent?.trim()).toBe(drawn);
    },
  );

  it("says None for a branch that changed nothing, and what is uncommitted when edits undo its commits", () => {
    const branchChanges = {
      baseRef: "origin/main",
      changedFileCount: 0,
      insertions: 0,
      deletions: 0,
    };
    const { rerender } = renderGroup({
      observation: { ...readyObservation, changes: "clean", branchChanges },
      onOpenChanges: vi.fn(),
    });
    expect(screen.getByText("Changes, none against origin/main")).toHaveClass("sr-only");
    expect(screen.queryByRole("button")).toBeNull();
    rerender(
      <EnvironmentGitGroup
        observation={{ ...readyObservation, changedFileCount: 2, branchChanges }}
        onOpenChanges={vi.fn()}
        status="ready"
      />,
    );
    expect(screen.getByRole("button", { name: "Changes, 2 files. Open Review" })).toBeVisible();
    expect(screen.queryByText(/^vs /)).toBeNull();
  });

  it("says so when the lines of some new files are left out of the total", () => {
    renderGroup({
      observation: {
        ...readyObservation,
        changedFileCount: 4,
        insertions: 5,
        deletions: 9,
        newFilesUncounted: true,
      },
    });

    const note = screen.getByText("Lines not counted").closest("p");
    expect(note).toHaveTextContent("Some new files");
    expect(note).toHaveAttribute("data-muted", "true");
    expect(screen.getByText("Changes").closest("p")).toHaveTextContent("+5 −9");
  });

  it("says None on a clean tree even when the host reported zero counts", () => {
    renderGroup({
      observation: { ...readyObservation, changes: "clean", insertions: 0, deletions: 0 },
    });

    expect(screen.getByText("None")).toBeVisible();
    expect(screen.getByText("Changes, none")).toHaveClass("sr-only");
    expect(screen.queryByText("+0")).not.toBeInTheDocument();
  });

  it.each([
    [{ insertions: 128, deletions: 0 }, "+128", "−0"],
    [{ insertions: 0, deletions: 6 }, "−6", "+0"],
  ])("keeps a side with nothing on it in the muted ink (%j)", (lines, counted, empty) => {
    // A red "−0" beside "+128" read as lines removed.
    renderGroup({ observation: { ...readyObservation, changedFileCount: 4, ...lines } });

    expect(screen.getByText(counted)).toHaveAttribute("data-diff-kind");
    expect(screen.getByText(empty)).not.toHaveAttribute("data-diff-kind");
  });

  it("opens the changes from a dirty tree, and offers nothing to open on a clean one", async () => {
    const onOpenChanges = vi.fn();
    const { rerender } = renderGroup({ onOpenChanges });

    await userEvent.click(
      screen.getByRole("button", { name: "Changes, uncommitted. Open Review" }),
    );
    expect(onOpenChanges).toHaveBeenCalledTimes(1);

    rerender(
      <EnvironmentGitGroup
        observation={{ ...readyObservation, changes: "clean" }}
        onOpenChanges={onOpenChanges}
        status="ready"
      />,
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows one concise state while loading", () => {
    renderGroup({ observation: undefined, status: "loading" });

    expect(screen.getByRole("status")).toHaveTextContent(/^Changes\s*Reading$/);
    expect(screen.queryAllByRole("term")).toHaveLength(0);
  });

  it.each([
    ["unavailable", "Repository root is unavailable."],
    ["failed", "Git inspection failed."],
  ] as const)("renders a truthful %s observation", (status, reason) => {
    renderGroup({
      observation: {
        status,
        projectId,
        projectName: "Octant",
        observedAt,
        reason,
      },
    });

    // One muted row with a short line; the whole reason is its tooltip and description.
    expect(screen.getByText("Repository unavailable")).toBeVisible();
    expect(screen.getByTitle(reason)).toBeInTheDocument();
    expect(screen.queryAllByRole("term")).toHaveLength(0);
    expect(screen.getByRole("alert")).toHaveTextContent(reason);
  });

  it("announces transport errors without synthesizing Git identity", () => {
    renderGroup({
      errorMessage: "Project service unavailable.",
      observation: undefined,
      status: "error",
    });

    expect(screen.queryAllByRole("term")).toHaveLength(0);
    expect(screen.getByRole("alert")).toHaveTextContent("Project service unavailable.");
  });

  it("omits unsupported environment and Git operations", () => {
    renderGroup();

    for (const absent of [
      /Commit\/push/i,
      /Compare branch/i,
      /^Browser$/i,
      /^Sources$/i,
      /^Subagents$/i,
      /^Background processes$/i,
    ]) {
      expect(screen.queryByText(absent)).not.toBeInTheDocument();
    }
  });
});

describe("EnvironmentGitGroup's row menu", () => {
  it("ends a row that has no reading with the Git menu, and leaves it to the branch's row otherwise", () => {
    const menu = <button type="button">More Git actions</button>;
    const { rerender } = renderGroup({ menu, observation: undefined, status: "loading" });
    expect(screen.getByRole("button", { name: "More Git actions" })).toBeVisible();
    rerender(<EnvironmentGitGroup errorMessage="Not readable." menu={menu} status="error" />);
    expect(screen.getByRole("button", { name: "More Git actions" })).toBeVisible();
    rerender(<EnvironmentGitGroup menu={menu} observation={readyObservation} status="ready" />);
    expect(screen.queryByRole("button", { name: "More Git actions" })).toBeNull();
  });
});

describe("EnvironmentGitGroup way out", () => {
  it("offers a way forward when the checkout cannot be observed", async () => {
    const onClick = vi.fn();
    render(
      <EnvironmentGitGroup
        action={{ label: "New task in this Project", onClick }}
        errorMessage="The Code thread checkout is unavailable."
        status="error"
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("The Code thread checkout is unavailable.");
    await userEvent.click(screen.getByRole("button", { name: "New task in this Project" }));

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("states the failure alone when the host offers nothing to press", () => {
    render(
      <EnvironmentGitGroup errorMessage="Repository environment is unavailable." status="error" />,
    );

    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
