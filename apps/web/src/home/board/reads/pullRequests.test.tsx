import type { AutomationClient } from "@octant/client-runtime";
import type { CodeProjectPullRequestView } from "@octant/contracts";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { automationSummaryFixture } from "../../../automation/automationTestFixtures";
import {
  boardSources,
  findWidget,
  NOW,
  PROJECT_ID,
  pullRequest,
  pullRequestView,
  renderWidget,
} from "../HomeBoard.test-fixtures";
import type { HomeBoardSources } from "./sources";

const OTHER_PROJECT_ID = "10000000-0000-4000-8000-000000000002";
const THREE_HOURS_AGO = new Date(NOW - 3 * 60 * 60_000).toISOString();

/** Ada's own draft and a pull request waiting on her review, as the snapshot lists them. */
function reviewAndOwn(): CodeProjectPullRequestView {
  return pullRequestView([
    pullRequest(4, {
      title: "Please review",
      author: "other",
      headBranch: "feature/review",
      checks: "pending",
      review: "pending",
      reviewRequestedFrom: ["ada"],
    }),
    pullRequest(9, {
      title: "My change",
      draft: true,
      mergeability: "unknown",
      headBranch: "feature/mine",
      checks: "unknown",
    }),
  ]);
}

function withView(
  view: CodeProjectPullRequestView | (() => Promise<CodeProjectPullRequestView>),
  overrides: Partial<HomeBoardSources["pullRequests"]> = {},
): HomeBoardSources {
  const sources = boardSources();
  return {
    ...sources,
    pullRequests: {
      ...sources.pullRequests,
      load: vi.fn(typeof view === "function" ? view : async () => view),
      ...overrides,
    },
  };
}

/** One pull request of Ada's whose web tests failed twenty minutes ago. */
function failingView(overrides: Partial<{ crossRepository: true }> = {}) {
  return pullRequestView([
    pullRequest(12, {
      title: "List active pull requests",
      headBranch: "feature/list",
      checks: "failing",
      review: "pending",
      failingChecks: [
        { name: "web tests", completedAt: new Date(NOW - 20 * 60_000).toISOString() },
      ],
      ...overrides,
    }),
  ]);
}

function failingChecks(
  view: CodeProjectPullRequestView,
  overrides: Partial<HomeBoardSources["failingChecks"]> = {},
  automations?: AutomationClient,
): HomeBoardSources {
  const sources = withView(view);
  return {
    ...sources,
    failingChecks: { ...sources.failingChecks, ...overrides },
    ...(automations === undefined
      ? {}
      : { automations: { client: automations, onOpen: vi.fn(), onOpenAll: vi.fn() } }),
  };
}

describe("Your pull requests on Home", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists a review asked of you first, with its chip, then one you opened", async () => {
    const onOpenRow = vi.fn();
    renderWidget("pull-requests", "wide", withView(reviewAndOwn(), { onOpenRow }));
    const tile = await findWidget("Your pull requests");

    const review = await within(tile).findByRole("button", { name: /Please review/ });
    const own = within(tile).getByRole("button", { name: /My change/ });
    // Someone else wrote it, so the line names them; the person's own never does.
    expect(review).toHaveTextContent("octant · #4 · other");
    expect(own).toHaveTextContent("octant · #9");
    expect(own).not.toHaveTextContent("ada");
    expect(within(own).getByRole("img", { name: "Draft" })).toBeInTheDocument();
    expect(within(own).getByText("#9")).toHaveAttribute("data-forge-state", "draft");
    expect(within(tile).getAllByText("Waiting on your review")).toHaveLength(1);
    expect(review.compareDocumentPosition(own) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

    await userEvent.click(review);
    expect(onOpenRow).toHaveBeenCalledWith(
      expect.objectContaining({ number: 4, reference: "octant#4" }),
    );
  });

  it("holds a passing pull request waiting on your review rather than marking it positive, and colours its glyph by its state", async () => {
    const view = pullRequestView([
      pullRequest(12, {
        title: "Ready for review",
        author: "grace",
        headBranch: "feature/review-ready",
        checks: "passing",
        review: "pending",
        reviewRequestedFrom: ["ada"],
      }),
    ]);
    renderWidget("pull-requests", "wide", withView(view));
    const tile = await findWidget("Your pull requests");
    const review = await within(tile).findByRole("button", { name: /Ready for review/ });
    // The glyph names the state it draws, then the checks' word, which the
    // chip beside it does not say.
    const glyph = within(review).getByRole("img", { name: "Open, Passed" });
    expect(glyph).toHaveAttribute("data-pr-state", "open");
    expect(glyph).toHaveAttribute("data-tone", "positive");
    const chip = within(tile)
      .getByText("Waiting on your review")
      .closest("[data-slot='status-chip']");
    expect(chip).toHaveAttribute("data-tone", "held");
  });

  it("says Failing in the negative chip when a pull request waiting on your review fails its checks", async () => {
    const view = pullRequestView([
      pullRequest(13, {
        title: "Broken review",
        author: "grace",
        headBranch: "feature/broken-review",
        checks: "failing",
        review: "pending",
        reviewRequestedFrom: ["ada"],
      }),
    ]);
    renderWidget("pull-requests", "wide", withView(view));
    const tile = await findWidget("Your pull requests");
    const review = await within(tile).findByRole("button", { name: /Broken review/ });
    // "Failing" is the chip's word; the open mark is not named a failure.
    expect(within(review).getByRole("img", { name: "Open" })).toHaveAttribute(
      "data-forge-state",
      "open",
    );
    expect(within(review).getByText("#13")).toHaveAttribute("data-forge-state", "open");
    expect(review).not.toHaveAttribute("data-forge-state");
    const chip = within(tile).getByText("Failing").closest("[data-slot='status-chip']");
    expect(chip).toHaveAttribute("data-tone", "negative");
    expect(within(tile).queryByText("Waiting on your review")).toBeNull();
  });

  it("says checks running in a quiet Running chip, with the glyph coloured by the pull request's state", async () => {
    const view = pullRequestView([
      pullRequest(14, {
        title: "Checks still running",
        headBranch: "feature/running",
        checks: "pending",
        review: "none",
      }),
    ]);
    renderWidget("pull-requests", "wide", withView(view));
    const tile = await findWidget("Your pull requests");
    const row = await within(tile).findByRole("button", { name: /Checks still running/ });
    const glyph = within(row).getByRole("img", { name: "Open" });
    expect(glyph).toHaveAttribute("data-pr-state", "open");
    expect(glyph).toHaveAttribute("data-glyph", "pull-request");
    expect(glyph).toHaveAttribute("data-tone", "positive");
    const chip = within(tile).getByText("Running").closest("[data-slot='status-chip']");
    expect(chip).toHaveAttribute("data-tone", "progress");
  });

  it("says GitHub is off in its box and reads nothing", async () => {
    const load = vi.fn(async () => reviewAndOwn());
    renderWidget(
      "pull-requests",
      "wide",
      withView(reviewAndOwn(), {
        availability: { status: "unavailable", sentence: "GitHub is off." },
        load,
      }),
    );

    expect(
      await within(await findWidget("Your pull requests")).findByText("GitHub is off."),
    ).toBeVisible();
    expect(load).not.toHaveBeenCalled();
  });

  it("says nothing is open once a refresh found nothing for you", async () => {
    renderWidget("pull-requests", "wide", withView(pullRequestView([])));

    expect(
      await screen.findByText("No open pull requests from you or waiting on your review."),
    ).toBeVisible();
  });

  it("says it could not read pull requests when the read fails, not that nothing is open", async () => {
    renderWidget(
      "pull-requests",
      "wide",
      withView(async () => {
        throw new Error("refused");
      }),
    );

    expect(await screen.findByText("Octant could not read pull requests.")).toBeVisible();
    expect(screen.queryByText(/No open pull requests/)).toBeNull();
  });

  it("says pull requests have not been checked when the snapshot was never refreshed, and offers Pull requests", async () => {
    const onOpenAll = vi.fn();
    renderWidget(
      "pull-requests",
      "wide",
      withView({ ...pullRequestView([]), freshness: { status: "empty" } }, { onOpenAll }),
    );

    expect(await screen.findByText("Pull requests have not been checked yet.")).toBeVisible();
    expect(screen.queryByText(/No open pull requests/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^See all/ })).toBeNull();
    expect(within(await findWidget("Your pull requests")).queryByText("0")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open Pull requests" }));
    expect(onOpenAll).toHaveBeenCalledTimes(1);
  });

  it("does not say nothing is open while a connected Project was never checked", async () => {
    const view = pullRequestView([]);
    renderWidget(
      "pull-requests",
      "wide",
      withView({
        ...view,
        projects: [
          ...view.projects,
          {
            kind: "connected",
            projectId: OTHER_PROJECT_ID as typeof PROJECT_ID,
            projectName: "Docs",
            repositoryOwner: "octant",
            repositoryName: "docs",
          },
        ],
        projectFreshness: [
          {
            projectId: PROJECT_ID,
            freshness: { status: "empty", lastSuccessfulRefreshAt: THREE_HOURS_AGO as never },
          },
          {
            projectId: OTHER_PROJECT_ID as typeof PROJECT_ID,
            freshness: { status: "empty" },
          },
        ],
      } as CodeProjectPullRequestView),
    );

    expect(await screen.findByText("Some Projects have not been checked yet.")).toBeVisible();
    expect(screen.queryByText(/No open pull requests/)).toBeNull();
    expect(screen.getByRole("button", { name: "Open Pull requests" })).toBeVisible();
  });

  it("says how long ago it last looked when the latest refresh failed, and ages that every minute", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(NOW);
    renderWidget(
      "pull-requests",
      "wide",
      withView({
        ...pullRequestView([]),
        freshness: {
          status: "stale",
          staleReason: "rate-limited",
          lastSuccessfulRefreshAt: THREE_HOURS_AGO,
        },
      } as CodeProjectPullRequestView),
    );

    expect(
      await screen.findByText("Nothing was waiting on you when checked 3h ago."),
    ).toBeVisible();
    // The sentence appears when the load settles, outside act, so its minute
    // interval is scheduled by an effect that may not have run yet; flush it
    // first, or the hour below passes with nothing listening (seen flaking in
    // CI under load while passing locally).
    await act(async () => {});
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 60_000);
    });
    expect(
      await screen.findByText("Nothing was waiting on you when checked 4h ago."),
    ).toBeVisible();
  });
});

describe("CI failures on Home", () => {
  it("keeps unchecked failures distinct from a refresh that found none", async () => {
    renderWidget(
      "ci-failures",
      "wide",
      failingChecks({ ...pullRequestView([]), freshness: { status: "empty" } }),
    );
    const tile = await findWidget("CI failures");
    expect(await within(tile).findByText("Checks have not been read yet.")).toBeVisible();
    expect(within(tile).queryByText("0")).toBeNull();
    expect(within(tile).queryByRole("button", { name: /^See all/ })).toBeNull();
  });

  it("offers the automation already at work on the branch beside Start a fix", async () => {
    const onOpenRoutine = vi.fn();
    const onStartFix = vi.fn();
    const routine = automationSummaryFixture({
      projectId: PROJECT_ID,
      displayName: "Check completed CI",
      latestEventRun: {
        runId: "aa000000-0000-4000-8000-000000000010" as never,
        lifecycle: "running",
        event: {
          id: "123:456:1",
          label: "CI attempt 1",
          occurredAt: new Date(NOW - 20 * 60_000).toISOString() as never,
          url: "https://github.com/octant/octant/actions/runs/456",
          routineOutput: false,
          data: JSON.stringify({ repository: "octant/octant", branch: "feature/list" }),
        },
      },
    });
    renderWidget(
      "ci-failures",
      "wide",
      failingChecks(failingView(), { onOpenRoutine, onStartFix }, {
        list: async () => ({ kind: "automation-list", items: [routine] }),
      } as unknown as AutomationClient),
    );
    const tile = await findWidget("CI failures");

    await userEvent.click(
      await within(tile).findByRole("button", {
        name: "Open the automation already at work on octant#12: Check completed CI",
      }),
    );

    expect(onOpenRoutine).toHaveBeenCalledWith(String(routine.id));
    expect(onStartFix).not.toHaveBeenCalled();
  });

  it("shows the check, the repository, and how long ago it failed", async () => {
    renderWidget("ci-failures", "wide", failingChecks(failingView()));
    const tile = await findWidget("CI failures");

    expect(await within(tile).findByText("web tests")).toBeVisible();
    expect(tile).toHaveTextContent("octant#12 · 20m ago");
    expect(within(tile).getByText("#12")).toHaveAttribute("data-forge-state", "open");
    expect(within(tile).getByRole("img", { name: "Failing" })).not.toHaveAttribute(
      "data-forge-state",
    );
  });

  it("opens a draft on the failing branch with the failing check written in, and sends nothing", async () => {
    const onStartFix = vi.fn();
    const sources = failingChecks(failingView(), { onStartFix });
    renderWidget("ci-failures", "wide", sources);
    const tile = await findWidget("CI failures");

    await userEvent.click(
      await within(tile).findByRole("button", { name: "Start a fix for web tests on octant#12" }),
    );

    expect(onStartFix).toHaveBeenCalledTimes(1);
    const draft = onStartFix.mock.calls[0]?.[0];
    expect(draft).toEqual(
      expect.objectContaining({ projectId: PROJECT_ID, branch: "feature/list" }),
    );
    expect(draft.prompt).toBe(
      [
        "CI is failing on PR #12: List active pull requests",
        "",
        "Check: web tests",
        "Branch: feature/list",
        "Repository: octant/octant",
      ].join("\n"),
    );
    expect(sources.pullRequests.load).toHaveBeenCalledTimes(1);
  });

  it("offers no Start a fix for a pull request from a fork, whose branch is not in the Project", async () => {
    renderWidget("ci-failures", "wide", failingChecks(failingView({ crossRepository: true })));
    const tile = await findWidget("CI failures");

    expect(await within(tile).findByText("web tests")).toBeVisible();
    expect(within(tile).queryByRole("button", { name: /Start a fix/ })).toBeNull();
  });

  it("keeps its box with one quiet sentence when nothing is failing", async () => {
    renderWidget("ci-failures", "wide", failingChecks(pullRequestView([])));
    const tile = await findWidget("CI failures");

    expect(await within(tile).findByText("No failing checks on your pull requests.")).toBeVisible();
    expect(screen.getByRole("region", { name: "CI failures" })).toBe(tile);
  });
});
