import { decodeProjectId, type CodeEnvironmentObservation } from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EnvironmentGitGroup } from "./EnvironmentGitGroup";
import { PaneDockToolsContext } from "../shell/PaneDockTools";
import { buildDockToolButtons } from "../shell/dockToolButtonsModel";

const projectId = decodeProjectId("00000000-0000-4000-8000-000000000901");
const observedAt = "2026-07-16T09:00:00.000Z" as CodeEnvironmentObservation["observedAt"];

const readyObservation: Extract<CodeEnvironmentObservation, { status: "ready" }> = {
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
  it("marks View changes as current only while Review is in front in the visible side panel", () => {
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
    const changes = screen.getByRole("button", { name: "View changes" });
    expect(changes).toHaveAttribute("aria-current", "true");
    rerender(inspector("tree"));
    expect(changes).not.toHaveAttribute("aria-current");
    rerender(inspector("diff", false));
    expect(changes).not.toHaveAttribute("aria-current");
  });

  it("reports changes without repeating the worktree path from the checkout details", () => {
    renderGroup();
    expect(screen.getByText("Uncommitted changes")).toBeVisible();
    expect(screen.queryByTitle(readyObservation.worktreeRoot)).toBeNull();
    expect(screen.queryByText("Worktree")).toBeNull();
  });

  it.each([
    ["clean", "No uncommitted changes"],
    ["dirty", "Uncommitted changes"],
  ] as const)("says what a %s tree is without inventing counts", (changes, expected) => {
    renderGroup({ observation: { ...readyObservation, changes } });

    expect(screen.getByText(expected)).toBeVisible();
    expect(screen.queryByText(/[+−]\d/)).not.toBeInTheDocument();
  });

  it("states how much a dirty tree changed once the host has measured it", () => {
    // "Uncommitted changes" says only that something is uncommitted; the totals
    // are what tell a reader whether that is a typo or a day's work.
    renderGroup({
      observation: { ...readyObservation, changes: "dirty", insertions: 2087, deletions: 621 },
    });

    expect(screen.getByText(`+${(2087).toLocaleString()}`)).toBeVisible();
    expect(screen.getByText(`−${(621).toLocaleString()}`)).toBeVisible();
  });

  it("keeps a side with nothing on it in the muted ink", () => {
    // A red "−0" beside "+2" read as lines removed.
    renderGroup({
      observation: { ...readyObservation, changes: "dirty", insertions: 2, deletions: 0 },
    });

    expect(screen.getByText("+2")).toHaveClass("environment-git-group__insertions");
    expect(screen.getByText("−0")).not.toHaveClass("environment-git-group__deletions");
  });

  it("names the files, not zero lines, when only new or binary files changed", () => {
    renderGroup({
      observation: {
        ...readyObservation,
        changes: "dirty",
        changedFileCount: 3,
        insertions: 0,
        deletions: 0,
      },
    });

    expect(screen.getByText("3 files")).toBeVisible();
    expect(screen.queryByText(/[+−]0/)).not.toBeInTheDocument();
  });

  it("keeps a clean tree clean even when the host reported zero counts", () => {
    renderGroup({
      observation: { ...readyObservation, changes: "clean", insertions: 0, deletions: 0 },
    });

    expect(screen.getByText("No uncommitted changes")).toBeVisible();
    expect(screen.queryByText("+0")).not.toBeInTheDocument();
  });

  it("opens the changes from a dirty tree, and offers nothing to open on a clean one", async () => {
    const onOpenChanges = vi.fn();
    const { rerender } = renderGroup({ onOpenChanges });

    await userEvent.click(screen.getByRole("button", { name: "View changes" }));
    expect(onOpenChanges).toHaveBeenCalledTimes(1);

    rerender(
      <EnvironmentGitGroup
        observation={{ ...readyObservation, changes: "clean" }}
        onOpenChanges={onOpenChanges}
        status="ready"
      />,
    );
    expect(screen.queryByRole("button", { name: "View changes" })).not.toBeInTheDocument();
  });

  it("renders detached HEAD with a short display OID and discoverable full OID", () => {
    const oid = "0123456789abcdef0123456789abcdef01234567";
    renderGroup({ observation: { ...readyObservation, branch: { kind: "detached", oid } } });

    expect(screen.getByText("Detached HEAD")).toBeVisible();
    expect(screen.getByTitle(oid)).toHaveTextContent("0123456789ab");
    expect(screen.getByLabelText(`Full commit ${oid}`)).toBeInTheDocument();
  });

  it("shows one concise state while loading", () => {
    renderGroup({ observation: undefined, status: "loading" });

    expect(screen.getByRole("status")).toHaveTextContent("Loading repository");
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
