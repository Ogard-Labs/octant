import {
  decodeProjectId,
  decodeThreadBoardPullRequestSummaries,
  decodeThreadId,
  decodeThreadNavigationPullRequestSummaries,
  type ThreadBoardPullRequestSummaries,
} from "@octant/contracts";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { PullRequestActionsContext } from "../checkout/PullRequestActionsMenu";
import { WindowNoticeContext } from "../shell/windowNotice";
import { EnvironmentThreadPullRequests } from "./EnvironmentThreadPullRequests";

const projectId = String(decodeProjectId("00000000-0000-4000-8000-000000000901"));

function summary(
  number: number,
  overrides: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    identity: { projectId, repositoryOwner: "acme", repositoryName: "repo", number },
    title: `Change ${String(number)}`,
    state: "open",
    checks: "unknown",
    review: "unknown",
    mergeability: "unknown",
    freshness: "fresh",
    readyToMerge: false,
    ...overrides,
  };
}

function summaries(
  items: ReadonlyArray<Readonly<Record<string, unknown>>>,
  hiddenCount = 0,
): ThreadBoardPullRequestSummaries {
  return decodeThreadBoardPullRequestSummaries({ items, hiddenCount });
}

/** The words after a number: what changes the next step, apart from the checks. */
function meta(text: string): HTMLElement {
  return screen.getByText(
    (_, element) =>
      element?.classList.contains("environment-thread-pr__meta") === true &&
      element.textContent === text,
  );
}

describe("EnvironmentThreadPullRequests", () => {
  it("draws nothing without summaries and with an empty list", () => {
    const { container, rerender } = render(<EnvironmentThreadPullRequests />);
    expect(container).toBeEmptyDOMElement();
    rerender(<EnvironmentThreadPullRequests summaries={summaries([])} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("says a title over its number, and the state in a word only where the mark does not say it", () => {
    const { rerender } = render(
      <EnvironmentThreadPullRequests
        summaries={decodeThreadNavigationPullRequestSummaries({
          hiddenCount: 0,
          items: [
            summary(1, { state: "open", review: "approved" }),
            summary(2, { state: "draft" }),
            summary(3, { state: "open", mergeability: "conflicting", review: "changes-requested" }),
            summary(4, { state: "unknown" }),
          ],
        })}
      />,
    );
    expect(screen.getByRole("group", { name: "Pull requests" })).toBeVisible();
    expect(screen.getByText("Change 1")).toBeVisible();
    expect(screen.getByText("#1")).toBeVisible();
    const [first] = screen.getAllByRole("listitem");
    expect(first?.querySelector(".environment-thread-pr__meta")).toBeNull();
    expect(first?.querySelector("[data-pr-state='open']")).not.toBeNull();
    expect(meta("Draft")).toBeVisible();
    expect(meta("Conflicts \u00b7 Changes requested")).toBeVisible();
    expect(meta("Status unknown")).toBeVisible();
    // With nothing on its way in, the newest one stays and says how it ended.
    rerender(
      <EnvironmentThreadPullRequests summaries={summaries([summary(5, { state: "closed" })])} />,
    );
    expect(meta("Closed")).toBeVisible();
    expect(screen.getByText("#5")).toBeVisible();
  });

  it("names checks for open and draft pull requests but not merged or closed ones", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <EnvironmentThreadPullRequests
        onOpen={vi.fn()}
        summaries={summaries([
          summary(1, { state: "open", checks: "passing", readyToMerge: true }),
          summary(2, { state: "draft", checks: "failing" }),
          summary(3, { state: "merged", checks: "passing" }),
        ])}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: "Pull request 1, Change 1, open, checks passing, ready to merge",
      }),
    ).toBeVisible();
    // Passing is the mark alone, and the Merge button says it is ready.
    expect(screen.queryByText("Passing")).toBeNull();
    expect(document.querySelectorAll(".environment-thread-pr__checks")).toHaveLength(2);
    expect(screen.getByText("Failing")).toBeVisible();
    expect(screen.getByRole("button", { name: "Merge pull request #1" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Pull request 2, Change 2, draft, checks failing" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show 1 more pull request" }));
    expect(screen.getByRole("button", { name: "Pull request 3, Change 3, merged" })).toBeVisible();
    expect(document.querySelectorAll(".environment-thread-pr__checks")).toHaveLength(2);
    rerender(
      <EnvironmentThreadPullRequests
        onOpen={vi.fn()}
        summaries={summaries([
          summary(4, { state: "closed", checks: "failing" }),
          summary(5, { state: "open", checks: "unknown", freshness: "stale" }),
        ])}
      />,
    );
    expect(screen.getByRole("button", { name: "Pull request 4, Change 4, closed" })).toBeVisible();
    // A stale reading is said, not hidden.
    expect(meta("Stale snapshot")).toBeVisible();
  });

  it("opens the pull request in the app when its row is pressed", async () => {
    const onOpen = vi.fn();
    render(<EnvironmentThreadPullRequests onOpen={onOpen} summaries={summaries([summary(7)])} />);
    await userEvent.click(screen.getByRole("button", { name: /^Pull request 7/ }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(summary(7).identity);
  });

  it("offers Open on GitHub and Copy link on the Project's host from the row's menu without also opening it", async () => {
    const onOpen = vi.fn();
    const onOpenOnGithub = vi.fn();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(
      <EnvironmentThreadPullRequests
        onOpen={onOpen}
        onOpenOnGithub={onOpenOnGithub}
        repositoryHost="github.acme.example"
        summaries={summaries([summary(7)])}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "More for pull request #7" }));
    const github = await screen.findByRole("menuitem", { name: "Open on GitHub" });
    expect(screen.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
    await userEvent.click(github);
    expect(onOpenOnGithub).toHaveBeenCalledWith(summary(7).identity);

    await userEvent.click(screen.getByRole("button", { name: "More for pull request #7" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith("https://github.acme.example/acme/repo/pull/7");
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("says how many more pull requests are not shown", () => {
    const { rerender } = render(
      <EnvironmentThreadPullRequests summaries={summaries([summary(1)], 1)} />,
    );
    expect(screen.getByText("1 more not shown")).toBeVisible();
    rerender(<EnvironmentThreadPullRequests summaries={summaries([summary(1)], 4)} />);
    expect(screen.getByText("4 more not shown")).toBeVisible();
    rerender(<EnvironmentThreadPullRequests summaries={summaries([summary(1)])} />);
    expect(screen.queryByText(/more not shown/)).not.toBeInTheDocument();
  });

  it("keeps the ones on their way in in view, and unfolds the rest under the row that keeps the keyboard", async () => {
    const user = userEvent.setup();
    const many = decodeThreadNavigationPullRequestSummaries({
      items: [
        ...Array.from({ length: 6 }, (_, index) => summary(index + 1)),
        ...Array.from({ length: 10 }, (_, index) => summary(index + 11, { state: "merged" })),
      ],
      hiddenCount: 2,
    });
    render(<EnvironmentThreadPullRequests onOpen={vi.fn()} summaries={many} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.queryByText(/more not shown/)).not.toBeInTheDocument();
    // The label promises what a press shows; the host's own remainder is said after it.
    const more = screen.getByRole("button", { name: "Show 11 more pull requests" });
    more.focus();
    await user.keyboard("{Enter}");
    expect(screen.getAllByRole("listitem")).toHaveLength(16);
    expect(screen.getByText("2 more not shown")).toBeVisible();
    expect(more).toHaveFocus();
    expect(more).toHaveAttribute("aria-expanded", "true");
    const rest = within(screen.getByRole("list", { name: "More pull requests" }));
    const [sixth, merged] = rest.getAllByRole("listitem");
    expect(sixth).not.toHaveAttribute("data-compact");
    expect(merged).toHaveAttribute("data-compact", "true");
    await user.keyboard("{Enter}");
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(more).toHaveFocus();
    expect(more).toHaveTextContent("Show 11 more");
  });

  it("shows only the newest one where none is on its way in", () => {
    render(
      <EnvironmentThreadPullRequests
        summaries={summaries([summary(9, { state: "merged" }), summary(8, { state: "closed" })])}
      />,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("Change 9")).toBeVisible();
    expect(meta("Merged")).toBeVisible();
    expect(screen.getByRole("button", { name: "Show 1 more pull request" })).toBeVisible();
  });

  it("offers each pull request's one next step: Resolve before Fix, Merge only when ready, none once merged", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onOpenExternal = vi.fn();
    render(
      <EnvironmentThreadPullRequests
        onOpen={onOpen}
        onOpenExternal={onOpenExternal}
        repositoryHost="github.com"
        summaries={summaries([
          summary(1, { checks: "failing", mergeability: "conflicting" }),
          summary(2, { checks: "failing" }),
          summary(3, {
            checks: "passing",
            review: "approved",
            mergeability: "mergeable",
            readyToMerge: true,
          }),
        ])}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Resolve pull request #1 on GitHub" }));
    expect(onOpenExternal).toHaveBeenCalledWith("https://github.com/acme/repo/pull/1/conflicts");
    expect(screen.queryByRole("button", { name: "Fix pull request #1 on GitHub" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Fix pull request #2 on GitHub" }));
    expect(onOpenExternal).toHaveBeenLastCalledWith("https://github.com/acme/repo/pull/2/checks");

    await user.click(screen.getByRole("button", { name: "Merge pull request #3" }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ number: 3 }));

    render(
      <EnvironmentThreadPullRequests
        onOpen={onOpen}
        onOpenExternal={onOpenExternal}
        summaries={summaries([summary(4, { state: "merged", checks: "failing" })])}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /pull request #4 on GitHub$|Merge pull request #4/ }),
    ).toBeNull();
  });

  it("offers no step, Open on GitHub or Copy link that points at GitHub while the Project's host is not known", () => {
    render(
      <EnvironmentThreadPullRequests
        onOpen={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenOnGithub={vi.fn()}
        summaries={summaries([summary(5, { checks: "failing", mergeability: "conflicting" })])}
      />,
    );

    expect(screen.queryByRole("button", { name: /pull request #5 on GitHub$/ })).toBeNull();
    // With nothing else to offer, the row has no menu at all.
    expect(screen.queryByRole("button", { name: "More for pull request #5" })).toBeNull();
    expect(screen.queryByRole("menuitem")).toBeNull();
  });

  it("says each layer's place in its stack and joins only layers that are really based on each other", () => {
    render(
      <EnvironmentThreadPullRequests
        onOpen={vi.fn()}
        summaries={summaries([
          summary(1, { stack: { position: 1, size: 4 } }),
          summary(2, { stack: { position: 2, size: 4, parent: 1 } }),
          // The thread never touched layer three.
          summary(4, { stack: { position: 4, size: 4, parent: 3 } }),
        ])}
      />,
    );
    expect(meta("2 of 4 · on top of #1")).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Pull request 2, Change 2, open, layer 2 of 4 of a stack, on #1",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Pull request 1, Change 1, open, layer 1 of 4 of a stack, the bottom",
      }),
    ).toBeVisible();
    expect(
      screen.getAllByRole("listitem").map((item) => item.getAttribute("data-stack-join")),
    ).toEqual(["next", "previous", null]);
  });

  it("offers Merge on a stack's bottom layer alone, and Fix on any of them", () => {
    const ready = {
      checks: "passing",
      review: "approved",
      mergeability: "mergeable",
      readyToMerge: true,
    };
    render(
      <EnvironmentThreadPullRequests
        onOpen={vi.fn()}
        onOpenExternal={vi.fn()}
        repositoryHost="github.com"
        summaries={summaries([
          summary(1, { ...ready, stack: { position: 1, size: 3 } }),
          summary(2, { ...ready, stack: { position: 2, size: 3, parent: 1 } }),
          summary(3, { checks: "failing", stack: { position: 3, size: 3, parent: 2 } }),
        ])}
      />,
    );
    expect(screen.getByRole("button", { name: "Merge pull request #1" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Merge pull request #2" })).toBeNull();
    expect(screen.getByRole("button", { name: "Fix pull request #3 on GitHub" })).toBeVisible();
  });

  it("offers no Merge for a pull request already in the merge queue", () => {
    render(
      <EnvironmentThreadPullRequests
        onOpen={vi.fn()}
        onOpenExternal={vi.fn()}
        summaries={summaries([
          summary(5, {
            checks: "passing",
            review: "approved",
            mergeability: "mergeable",
            readyToMerge: true,
            merging: "queued",
          }),
        ])}
      />,
    );
    expect(screen.queryByRole("button", { name: "Merge pull request #5" })).toBeNull();
  });

  it("keeps the row and its menu as sibling controls, never a button inside a button", () => {
    const { container } = render(
      <EnvironmentThreadPullRequests
        onOpen={vi.fn()}
        onOpenOnGithub={vi.fn()}
        repositoryHost="github.com"
        summaries={summaries([summary(1), summary(2)])}
      />,
    );
    expect(container.querySelectorAll("button button")).toHaveLength(0);
    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(within(row).getAllByRole("button")).toHaveLength(2);
  });

  it("says added and removed lines in the row's name and tooltip, and nothing when the host has not read them", () => {
    render(
      <EnvironmentThreadPullRequests
        onOpen={vi.fn()}
        summaries={summaries([summary(1, { additions: 2173, deletions: 296 }), summary(3)])}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: "Pull request 1, Change 1, open, 2,173 lines added, 296 removed",
      }),
    ).toHaveAttribute("title", "Change 1 \u00b7 2,173 lines added, 296 removed");
    // Absent is not zero: nothing is said.
    expect(screen.getByRole("button", { name: "Pull request 3, Change 3, open" })).toHaveAttribute(
      "title",
      "Change 3",
    );
  });

  it("shows passed out of counted only while checks have not all passed", async () => {
    const user = userEvent.setup();
    render(
      <EnvironmentThreadPullRequests
        onOpen={vi.fn()}
        summaries={summaries([
          summary(1, { checks: "pending", checkCounts: { passed: 19, total: 26 } }),
          summary(2, { checks: "passing", checkCounts: { passed: 26, total: 26 } }),
          summary(3, { state: "merged", checks: "failing", checkCounts: { passed: 1, total: 2 } }),
        ])}
      />,
    );
    const rows = screen.getAllByRole("listitem");
    expect(within(rows[0] as HTMLElement).getByText("19 of 26")).toBeInTheDocument();
    expect(screen.getAllByText(/\d of \d/)).toHaveLength(1);
    expect(
      screen.getByRole("button", {
        name: "Pull request 1, Change 1, open, checks running, checks 19 of 26 passed",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Pull request 2, Change 2, open, checks passing" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show 1 more pull request" }));
    expect(screen.getByRole("button", { name: "Pull request 3, Change 3, merged" })).toBeVisible();
    expect(screen.getAllByText(/\d of \d/)).toHaveLength(1);
  });

  it("says Queued or Merges when ready in the row and its name", async () => {
    const user = userEvent.setup();
    render(
      <EnvironmentThreadPullRequests
        onOpen={vi.fn()}
        summaries={summaries([
          summary(1, { merging: "queued" }),
          summary(2, { merging: "auto-merge" }),
          summary(3, { state: "merged", merging: "queued" }),
        ])}
      />,
    );
    expect(meta("Queued")).toBeVisible();
    expect(meta("Merges when ready")).toBeVisible();
    expect(screen.getByRole("button", { name: "Pull request 1, Change 1, queued" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Pull request 2, Change 2, merges when ready" }),
    ).toBeVisible();
    // A merged pull request is no longer on its way in.
    await user.click(screen.getByRole("button", { name: "Show 1 more pull request" }));
    expect(screen.getByRole("button", { name: "Pull request 3, Change 3, merged" })).toBeVisible();
  });

  it("gives a queued pull request the merge queue's own mark, and an auto-merging one the open mark", () => {
    const { container } = render(
      <EnvironmentThreadPullRequests
        summaries={summaries([
          summary(1, { merging: "queued" }),
          summary(2, { merging: "auto-merge" }),
        ])}
      />,
    );
    const marks = container.querySelectorAll(".environment-thread-pr__state");
    expect(marks[0]?.getAttribute("data-pr-state")).toBe("queued");
    expect(marks[0]?.getAttribute("data-glyph")).toBe("pull-request-queued");
    expect(marks[1]?.getAttribute("data-pr-state")).toBe("open");
    expect(marks[1]?.getAttribute("data-glyph")).toBe("pull-request");
  });

  it("says one line added, not one lines", () => {
    render(
      <EnvironmentThreadPullRequests
        onOpen={() => undefined}
        summaries={summaries([summary(1, { additions: 1, deletions: 0 })])}
      />,
    );
    expect(
      screen.getByRole("button", { name: /^Pull request 1, .*, 1 line added, 0 removed/ }),
    ).toBeVisible();
  });

  it("keeps the checks and the next step beside the row's button, not in it", () => {
    render(
      <EnvironmentThreadPullRequests
        onOpen={vi.fn()}
        onOpenExternal={vi.fn()}
        repositoryHost="github.com"
        summaries={summaries([
          summary(1, { checks: "failing", checkCounts: { passed: 3, total: 9 } }),
          summary(2, { checks: "passing", readyToMerge: true }),
          summary(3, { state: "merged", checks: "passing" }),
        ])}
      />,
    );
    const failed = screen.getByText("Failing");
    expect(failed.closest("button")).toBeNull();
    expect(screen.getByRole("button", { name: "Merge pull request #2" })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Pull request 2,/ })).toHaveTextContent(
      /^Change 2$/,
    );
  });

  it("opens an inline checks popover with Details links without opening the pull request or nesting buttons", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onOpenExternal = vi.fn();
    const { container } = render(
      <EnvironmentThreadPullRequests
        onOpen={onOpen}
        onOpenExternal={onOpenExternal}
        repositoryHost="github.com"
        summaries={summaries([
          summary(431, {
            title: "Streamline reader workflows",
            checks: "pending",
            checkCounts: { passed: 23, total: 25 },
            checkRuns: [
              {
                name: "test (core)",
                state: "pending",
                detailsUrl: "https://github.com/acme/repo/actions/runs/431/job/1",
              },
              {
                name: "snapshot-test",
                state: "pending",
                detailsUrl: "https://github.com/acme/repo/actions/runs/431/job/2",
              },
              {
                name: "lint",
                state: "success",
                detailsUrl: "https://github.com/acme/repo/actions/runs/431/job/3",
              },
            ],
          }),
        ])}
      />,
    );
    expect(container.querySelectorAll("button button")).toHaveLength(0);

    expect(screen.getByText("23 of 25")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Checks for pull request #431: 2 of 25 running" }),
    );
    expect(onOpen).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", {
      name: "Some checks haven't completed yet",
    });
    expect(within(dialog).getByText("2 of 25 running")).toBeVisible();
    expect(within(dialog).getByText("test (core)")).toBeVisible();
    expect(within(dialog).queryByText("lint")).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "Show all" }));
    expect(within(dialog).getByText("lint")).toBeVisible();

    await user.click(within(dialog).getByRole("button", { name: "Details for test (core)" }));
    expect(onOpenExternal).toHaveBeenCalledWith(
      "https://github.com/acme/repo/actions/runs/431/job/1",
    );
  });

  it("unlinks from the row's menu, and says a refusal in the window's notices", async () => {
    const user = userEvent.setup();
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000321");
    const unlinkFromThread = vi.fn(
      async () => ({ status: "refused", message: "This thread is busy." }) as const,
    );
    const notice = vi.fn();
    render(
      <WindowNoticeContext value={notice}>
        <PullRequestActionsContext
          value={{
            activeMode: THREAD_ROUTE.checkout,
            openInSidePanel: vi.fn(),
            openAsTab: vi.fn(),
            openInSystemBrowser: vi.fn(),
            copyLink: vi.fn(),
            addressOf: () => undefined,
            unlinkFromThread,
          }}
        >
          <EnvironmentThreadPullRequests summaries={summaries([summary(12)])} threadId={threadId} />
        </PullRequestActionsContext>
      </WindowNoticeContext>,
    );
    await user.click(screen.getByRole("button", { name: "More for pull request #12" }));
    await user.click(await screen.findByRole("menuitem", { name: "Unlink from thread" }));
    expect(unlinkFromThread).toHaveBeenCalledWith(
      threadId,
      expect.objectContaining({ repositoryOwner: "acme", repositoryName: "repo", number: 12 }),
    );
    await waitFor(() =>
      expect(notice).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Couldn't unlink the pull request",
          detail: "This thread is busy.",
        }),
      ),
    );
  });
});
