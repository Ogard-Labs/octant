import { decodeProjectId, decodeThreadBoardPullRequestSummaries } from "@octant/contracts";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EnvironmentThreadPullRequests } from "../environment/EnvironmentThreadPullRequests";
import { HomeTile } from "../home/board/HomeTile";
import { boardSources, findWidget, NOW, renderWidget } from "../home/board/HomeBoard.test-fixtures";
import { boardRowOf } from "../home/board/reads/rows";
import { pullRequestListRow } from "../home/homeListRows";
import type { PullRequestCardRow } from "../home/pullRequests";
import { SidebarThreadRowContent } from "../projects/SidebarThreadRowContent";
import { threadRowState } from "../projects/threadRowState";

const projectId = decodeProjectId("00000000-0000-4000-8000-000000000931");

function marks(element: Element | null): {
  readonly tone: string | null;
  readonly glyph: string | null;
} {
  return {
    tone: element?.getAttribute("data-tone") ?? null,
    glyph: element?.getAttribute("data-glyph") ?? null,
  };
}

/** The sidebar row's state word, for a thread in the given state. */
function sidebarStateMark(input: Parameters<typeof threadRowState>[0]) {
  const { state } = threadRowState(input);
  const { container } = render(
    <SidebarThreadRowContent {...(state === undefined ? {} : { state })} title="Sidebar thread" />,
  );
  const mark = marks(container.querySelector(".sidebar-navigation__thread-word"));
  container.remove();
  return mark;
}

function pullRequestSummary(state: "open" | "draft", checks: "pending" | "passing") {
  return decodeThreadBoardPullRequestSummaries({
    items: [
      {
        identity: { projectId, repositoryOwner: "acme", repositoryName: "repo", number: 7 },
        title: "Change 7",
        state,
        checks,
        review: "none",
        mergeability: "unknown",
        freshness: "fresh",
        readyToMerge: false,
      },
    ],
    hiddenCount: 0,
  });
}

function homeCardRow(draft: boolean, ci: PullRequestCardRow["ci"]): PullRequestCardRow {
  return {
    key: "acme/repo#7",
    group: "yours",
    projectId,
    repositoryOwner: "acme" as PullRequestCardRow["repositoryOwner"],
    repositoryName: "repo" as PullRequestCardRow["repositoryName"],
    number: 7,
    title: "Change 7",
    reference: "repo#7",
    ci,
    review: draft ? "draft" : "in review",
    author: "ada",
    updatedAt: new Date(NOW).toISOString(),
  };
}

describe("one state, one look on every surface", () => {
  it("draws a thread waiting for approval and a working thread with the same tone and glyph in the sidebar and on Home", async () => {
    const now = NOW;
    const waiting = sidebarStateMark({
      activity: "attention",
      unread: false,
      woke: false,
      awaitingKind: "approval",
      now,
    });
    const working = sidebarStateMark({
      activity: "working",
      unread: false,
      woke: false,
      startedAt: new Date(NOW - 60_000).toISOString(),
      now,
    });
    expect(waiting).toEqual({ tone: "held", glyph: "shield" });
    expect(working).toEqual({ tone: "progress", glyph: "spinner" });

    renderWidget(
      "pinned-threads",
      "wide",
      boardSources({
        pinnedThreads: {
          ...boardSources().pinnedThreads,
          threads: [
            {
              threadId: "pinned-waiting",
              title: "Waiting thread",
              projectId: "proj-1",
              pinned: true,
              lifecycle: "active",
              awaitingInput: true,
              awaitingKind: "approval",
              updatedAt: new Date(NOW - 60_000).toISOString(),
            },
            {
              threadId: "pinned-working",
              title: "Working thread",
              projectId: "proj-1",
              pinned: true,
              lifecycle: "active",
              executing: true,
              updatedAt: new Date(NOW - 2 * 60_000).toISOString(),
            },
          ],
        },
      }),
    );
    const tile = await findWidget("Pinned threads");
    const homeWaiting = within(
      within(tile).getByRole("button", { name: /Waiting thread/ }),
    ).getByRole("img");
    const homeWorking = within(
      within(tile).getByRole("button", { name: /Working thread/ }),
    ).getByRole("img");
    expect(marks(homeWaiting)).toEqual(waiting);
    expect(marks(homeWorking)).toEqual(working);
  });

  it.each(["open", "draft"] as const)(
    "draws a %s pull request with the same glyph and tone in the sidebar, on Home and in Environment",
    (state) => {
      const summaries = pullRequestSummary(state, "pending");
      const item = summaries.items[0];
      if (item === undefined) throw new Error("the fixture has one pull request");

      const sidebar = render(<SidebarThreadRowContent pullRequest={item} title="Sidebar thread" />);
      const sidebarMark = marks(
        sidebar.container.querySelector(".sidebar-navigation__thread-pr-mark"),
      );
      sidebar.unmount();

      const environment = render(<EnvironmentThreadPullRequests summaries={summaries} />);
      const environmentMark = marks(
        environment.container.querySelector(".environment-thread-pr__state"),
      );
      const environmentChecks = environment.container
        .querySelector(".environment-thread-pr__checks")
        ?.getAttribute("data-tone");
      environment.unmount();

      render(
        <HomeTile
          emptySentence="No pull requests."
          id="pull-requests"
          name="Your pull requests"
          reading={{
            status: "ready",
            rows: [
              boardRowOf(
                pullRequestListRow(homeCardRow(state === "draft", "running"), NOW, () => {}),
              ),
            ],
          }}
          size="wide"
          view={{ piece: "list" }}
        />,
      );
      const list = screen.getByRole("region", { name: "Your pull requests" });
      const homeMark = marks(list.querySelector(".home-tile__row-glyph"));

      expect(sidebarMark.glyph).toBe(state === "draft" ? "pull-request-draft" : "pull-request");
      expect(homeMark).toEqual(sidebarMark);
      expect(environmentMark).toEqual(sidebarMark);
      // Checks running are work under way wherever they are said.
      expect(environmentChecks).toBe("progress");
      if (state === "open") {
        const chip = within(list).getByText("Running").closest("[data-slot='badge']");
        expect(chip).toHaveAttribute("data-tone", "progress");
        expect(chip).toHaveAttribute("data-variant", "secondary");
      }
    },
  );
});
