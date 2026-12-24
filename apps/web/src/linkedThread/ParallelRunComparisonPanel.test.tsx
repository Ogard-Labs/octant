import { decodeCodeRunOutcome } from "@octant/contracts/code-operations";
import { compareParallelRuns } from "@octant/domain";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ParallelRunComparisonPanel } from "./ParallelRunComparisonPanel";
import { editedAgain, reviewedAttempts, reviewedRun } from "./parallelRunComparison.test-support";

function panel(overrides: Partial<Parameters<typeof ParallelRunComparisonPanel>[0]> = {}) {
  const onBringHome = vi.fn();
  const onRefresh = vi.fn();
  render(
    <ParallelRunComparisonPanel
      busy={false}
      comparison={reviewedAttempts}
      onBringHome={onBringHome}
      onRefresh={onRefresh}
      {...overrides}
    />,
  );
  return { onBringHome, onRefresh };
}

describe("comparing what parallel attempts produced", () => {
  it("shows which changes a merge would leave behind, counting a file only once", () => {
    panel();

    expect(
      screen.getByText(/1 file was changed by more than one attempt: src\/app\.ts/),
    ).toBeInTheDocument();
    const mixed = within(screen.getByRole("listitem", { name: "Attempt B" }));
    expect(mixed.getByText("1 commit · 3 files · 1 also changed elsewhere")).toBeVisible();
    expect(mixed.getByText("src/app.ts").closest("li")).toHaveTextContent("Uncommitted · Shared");
    expect(mixed.getByText("src/history.ts").closest("li")).toHaveTextContent("Committed");
    expect(mixed.getByText(editedAgain).closest("li")).toHaveTextContent(
      "Committed and uncommitted",
    );
    expect(mixed.getByText(/A merge would leave uncommitted changes behind/)).toBeVisible();
  });

  it("offers to bring home only the attempt that can be brought home", () => {
    panel();

    expect(screen.getAllByRole("button", { name: "Bring it home" })).toHaveLength(1);
    expect(screen.getByText("Git could not verify a clean merge")).toBeVisible();
  });

  it("distinguishes worktree-only edits, empty runs, conflicts and missing reviews", () => {
    const empty = { ...reviewedRun, ahead: 0, changedPaths: [], mergeability: "nothing-to-merge" };
    panel({
      comparison: compareParallelRuns([
        {
          threadId: "draft",
          label: "Draft",
          outcome: decodeCodeRunOutcome({ ...empty, uncommittedPaths: ["draft.md"] }),
        },
        { threadId: "empty", label: "Empty", outcome: decodeCodeRunOutcome(empty) },
        {
          threadId: "conflicts",
          label: "Conflicts",
          outcome: { ...reviewedRun, mergeability: "conflicts" },
        },
        { threadId: "missing", label: "Missing" },
      ]),
    });

    expect(screen.queryByRole("button", { name: "Bring it home" })).toBeNull();
    expect(screen.getByText("draft.md").closest("li")).toHaveTextContent("Uncommitted");
    expect(screen.getByText("0 commits · 1 file")).toBeVisible();
    expect(screen.getByText("Nothing to bring home")).toBeVisible();
    expect(screen.getByText("0 commits · 0 files")).toBeVisible();
    expect(screen.getByText("Conflicts with the base branch")).toBeInTheDocument();
    expect(screen.getByText("Not reviewed yet")).toBeInTheDocument();
  });

  it("keeps files beyond the preview available by keyboard", async () => {
    const user = userEvent.setup();
    const paths = Array.from({ length: 7 }, (_, i) => `src/file-${i}.ts`);
    const outcome = decodeCodeRunOutcome({ ...reviewedRun, changedPaths: paths });
    panel({ comparison: compareParallelRuns([{ threadId: "a", label: "A", outcome }]) });
    expect(screen.queryByText("src/file-6.ts")).toBeNull();
    screen.getByRole("button", { name: "Show 2 more files" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByText("src/file-6.ts")).toBeVisible();
    expect(screen.getByRole("button", { name: "Show fewer files" })).toHaveFocus();
  });

  it("asks before merging into the Project's checkout", async () => {
    const user = userEvent.setup();
    const { onBringHome } = panel();

    await user.click(screen.getByRole("button", { name: "Bring it home" }));
    expect(onBringHome).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Merge it" }));
    expect(onBringHome).toHaveBeenCalledWith("thread-a");
  });

  it("lets the user back out of a merge they opened", async () => {
    const user = userEvent.setup();
    const { onBringHome } = panel();

    await user.click(screen.getByRole("button", { name: "Bring it home" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onBringHome).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Bring it home" })).toBeInTheDocument();
  });

  it("never carries a confirmation over to a new review of the same thread", async () => {
    const user = userEvent.setup();
    const onBringHome = vi.fn();
    const show = (outcome: typeof reviewedRun) => (
      <ParallelRunComparisonPanel
        busy={false}
        comparison={compareParallelRuns([{ threadId: "a", label: "A", outcome }])}
        onBringHome={onBringHome}
        onRefresh={vi.fn()}
      />
    );
    const { rerender } = render(show(reviewedRun));
    await user.click(screen.getByRole("button", { name: "Bring it home" }));
    rerender(show({ ...reviewedRun, mergeability: "unknown" }));
    expect(screen.queryByRole("button", { name: "Merge it" })).toBeNull();
    rerender(show({ ...reviewedRun, head: "d".repeat(40) }));
    expect(screen.getByRole("button", { name: "Bring it home" })).toBeVisible();
    expect(onBringHome).not.toHaveBeenCalled();
  });

  it("shows the host's refusal in the words the host used", () => {
    panel({ message: "The Project's checkout has uncommitted changes." });

    expect(screen.getByRole("status")).toHaveTextContent("uncommitted changes");
  });

  it("states each attempt's facts without ranking them", () => {
    panel();

    expect(screen.getByText(/3 commits · 2 files · 1 also changed elsewhere/)).toBeInTheDocument();
  });
});
