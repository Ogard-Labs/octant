import type { AutomationClient } from "@octant/client-runtime";
import { decodeUtcTimestamp, type CodeProjectPullRequestView } from "@octant/contracts";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { automationSummaryFixture } from "@octant/domain/automation-fixtures";
import {
  homeSources,
  findSection,
  NOW,
  PROJECT_ID,
  pullRequest,
  pullRequestView,
  renderSection,
} from "../HomeSectionsView.test-fixtures";
import { HomeSectionsView } from "../HomeSectionsView";
import type { HomeReadSources } from "./sources";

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
  overrides: Partial<HomeReadSources["pullRequests"]> = {},
): HomeReadSources {
  const sources = homeSources();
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
  overrides: Partial<HomeReadSources["failingChecks"]> = {},
  automations?: AutomationClient,
): HomeReadSources {
  const sources = withView(view);
  return {
    ...sources,
    failingChecks: { ...sources.failingChecks, ...overrides },
    ...(automations === undefined
      ? {}
      : { automations: { client: automations, onOpen: vi.fn(), onOpenAll: vi.fn() } }),
  };
}

describe("Pull requests on Home", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists a review asked of you first, said by its mark and its words, then one you opened", async () => {
    const onOpenRow = vi.fn();
    renderSection("pull-requests", withView(reviewAndOwn(), { onOpenRow }));
    const section = await findSection("Pull requests");

    const review = await within(section).findByRole("button", { name: /Please review/ });
    const own = within(section).getByRole("button", { name: /My change/ });
    // Someone else wrote it, so the line names them; the person's own never does.
    const where = (row: HTMLElement) => row.querySelector(".home-section__row-where")?.textContent;
    expect(where(review)).toBe("Waiting on your review · octant · other");
    expect(within(review).getByText("#4")).toBeInTheDocument();
    expect(where(own)).toBe("octant");
    expect(own).not.toHaveTextContent("ada");
    expect(within(own).getByRole("img", { name: "Draft" })).toBeInTheDocument();
    expect(within(own).getByText("#9")).toBeInTheDocument();
    expect(within(section).getAllByRole("img", { name: "Waiting on your review" })).toHaveLength(1);
    expect(review.compareDocumentPosition(own) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

    await userEvent.click(review);
    expect(onOpenRow).toHaveBeenCalledWith(
      expect.objectContaining({ number: 4, reference: "octant#4" }),
    );
  });

  it("marks a passing pull request waiting on your review as held rather than positive", async () => {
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
    renderSection("pull-requests", withView(view));
    const section = await findSection("Pull requests");
    const review = await within(section).findByRole("button", { name: /Ready for review/ });
    const mark = within(review).getByRole("img", { name: "Waiting on your review" });
    expect(mark).toHaveAttribute("data-tone", "held");
    // The mark says it once in colour; no chip repeats it at the row's end.
    expect(section.querySelector("[data-slot='status-chip']")).toBeNull();
  });

  it("says Failing in the negative ink when a pull request waiting on your review fails its checks", async () => {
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
    renderSection("pull-requests", withView(view));
    const section = await findSection("Pull requests");
    const review = await within(section).findByRole("button", { name: /Broken review/ });
    const mark = within(review).getByRole("img", { name: "Failing" });
    expect(mark).toHaveAttribute("data-tone", "negative");
    // The mark is the failure's own, so it never draws the open state too.
    expect(mark).not.toHaveAttribute("data-pr-state");
    expect(review).toHaveTextContent("Failing · octant");
    expect(within(review).getByText("#13")).toBeInTheDocument();
    expect(within(section).queryByText(/Waiting on your review/)).toBeNull();
  });

  it("says checks running in the progress ink at the row's start", async () => {
    const view = pullRequestView([
      pullRequest(14, {
        title: "Checks still running",
        headBranch: "feature/running",
        checks: "pending",
        review: "none",
      }),
    ]);
    renderSection("pull-requests", withView(view));
    const section = await findSection("Pull requests");
    const row = await within(section).findByRole("button", { name: /Checks still running/ });
    const mark = within(row).getByRole("img", { name: "Running" });
    expect(mark).toHaveAttribute("data-tone", "progress");
    expect(row).toHaveTextContent("Running · octant");
  });

  describe("in a window on this computer", () => {
    const checked = (minutesAgo: number, title?: string) => ({
      ...pullRequestView(title === undefined ? [] : [pullRequest(4, { title })]),
      freshness: {
        status: "fresh" as const,
        lastSuccessfulRefreshAt: decodeUtcTimestamp(
          new Date(Date.now() - minutesAgo * 60_000).toISOString(),
        ),
      },
    });
    const opened = { kind: "refresh-all", occasion: "opened" };

    it("draws the list it holds, then what GitHub says now, and fetches nothing else again", async () => {
      const answer = Promise.withResolvers<CodeProjectPullRequestView>();
      const refresh = vi.fn(() => answer.promise);
      const list = vi.fn(async () => ({ items: [] }));
      const sources = {
        ...withView(checked(60, "Merged an hour ago"), { refresh }),
        automations: {
          client: { list } as unknown as AutomationClient,
          onOpen: vi.fn(),
          onOpenAll: vi.fn(),
        },
      };
      const { load } = sources.pullRequests;
      render(
        <HomeSectionsView
          counts={{ needYou: 0, working: 0, finished: 0 }}
          generation={0}
          onRefresh={vi.fn()}
          sections={[
            { id: "pull-requests", column: "main" },
            { id: "ci-failures", column: "main" },
          ]}
          sources={sources}
        />,
      );
      expect(await screen.findByRole("button", { name: /Merged an hour ago/ })).toBeVisible();
      expect(refresh).toHaveBeenCalledExactlyOnceWith(opened);

      await act(async () => answer.resolve(checked(0, "Still open")));
      expect(await screen.findByRole("button", { name: /Still open/ })).toBeVisible();
      expect(screen.queryByText("Merged an hour ago")).toBeNull();
      expect(load).toHaveBeenCalledTimes(1);
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(list).toHaveBeenCalledTimes(1);
    });

    it("asks nothing about a list read a moment ago, and looks again when the person comes back", async () => {
      const refresh = vi.fn(async () => checked(0, "Still open"));
      const views = [checked(0, "Read just now"), checked(5, "Read just now")];
      const load = vi.fn(async () => views.shift() ?? checked(0, "Still open"));
      renderSection("pull-requests", withView(load, { refresh }));
      expect(await screen.findByRole("button", { name: /Read just now/ })).toBeVisible();
      expect(refresh).not.toHaveBeenCalled();

      act(() => void document.dispatchEvent(new Event("visibilitychange")));
      expect(await screen.findByRole("button", { name: /Still open/ })).toBeVisible();
      expect(refresh).toHaveBeenCalledExactlyOnceWith(opened);
    });

    it("keeps what it holds when GitHub cannot be read, and never asks for it", async () => {
      const refresh = vi.fn(() => Promise.reject(new Error("offline")));
      const held = withView(checked(60, "Held"), { refresh });
      const { unmount } = renderSection("pull-requests", held);
      expect(await screen.findByRole("button", { name: /Held/ })).toBeVisible();
      await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
      expect(screen.getByRole("button", { name: /Held/ })).toBeVisible();
      unmount();

      refresh.mockClear();
      const load = vi.fn(async () => checked(60, "Held"));
      renderSection(
        "pull-requests",
        withView(load, {
          refresh,
          availability: { status: "unavailable", sentence: "GitHub is off." },
          gitlab: { forges: ["gitlab"], logins: async () => new Map() },
        }),
      );
      await waitFor(() => expect(load).toHaveBeenCalled());
      await act(async () => undefined);
      expect(refresh).not.toHaveBeenCalled();
    });
  });

  it("says in Customize that GitHub is off, and reads nothing", async () => {
    const load = vi.fn(async () => reviewAndOwn());
    renderSection(
      "pull-requests",
      withView(reviewAndOwn(), {
        availability: { status: "unavailable", sentence: "GitHub is off." },
        load,
      }),
      { arranged: true },
    );

    expect(
      await within(await findSection("Pull requests")).findByText("GitHub is off."),
    ).toBeVisible();
    expect(load).not.toHaveBeenCalled();
  });

  it("says in Customize that nothing is open once a refresh found nothing for you", async () => {
    renderSection("pull-requests", withView(pullRequestView([])), { arranged: true });

    expect(
      await screen.findByText("No open pull requests from you or waiting on your review."),
    ).toBeVisible();
  });

  it("says it could not read pull requests when the read fails, not that nothing is open", async () => {
    renderSection(
      "pull-requests",
      withView(async () => {
        throw new Error("refused");
      }),
    );

    expect(await screen.findByText("Octant could not read pull requests.")).toBeVisible();
    expect(screen.queryByText(/No open pull requests/)).toBeNull();
  });

  it("says pull requests have not been checked when the snapshot was never refreshed, and offers Pull requests", async () => {
    const onOpenAll = vi.fn();
    renderSection(
      "pull-requests",
      withView({ ...pullRequestView([]), freshness: { status: "empty" } }, { onOpenAll }),
      { counts: { needYou: 0, working: 1, finished: 0 } },
    );

    expect(await screen.findByText("Pull requests have not been checked yet.")).toBeVisible();
    expect(screen.queryByText(/No open pull requests/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^See all/ })).toBeNull();
    expect(screen.queryByText("0")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open Pull requests" }));
    expect(onOpenAll).toHaveBeenCalledTimes(1);
  });

  it("does not say nothing is open while a connected Project was never checked", async () => {
    const view = pullRequestView([]);
    renderSection(
      "pull-requests",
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
      { counts: { needYou: 0, working: 1, finished: 0 } },
    );

    expect(await screen.findByText("Some Projects have not been checked yet.")).toBeVisible();
    expect(screen.queryByText(/No open pull requests/)).toBeNull();
    expect(screen.getByRole("button", { name: "Open Pull requests" })).toBeVisible();
  });

  it("says in Customize how long ago it last looked when the latest refresh failed, and ages that every minute", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(NOW);
    renderSection(
      "pull-requests",
      withView({
        ...pullRequestView([]),
        freshness: {
          status: "stale",
          staleReason: "rate-limited",
          lastSuccessfulRefreshAt: THREE_HOURS_AGO,
        },
      } as CodeProjectPullRequestView),
      { arranged: true },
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
  it("keeps unchecked failures distinct from a refresh that found none in Customize", async () => {
    renderSection(
      "ci-failures",
      failingChecks({ ...pullRequestView([]), freshness: { status: "empty" } }),
      { arranged: true },
    );
    const section = await findSection("CI failures");
    expect(await within(section).findByText("Checks have not been read yet.")).toBeVisible();
    expect(within(section).queryByText("0")).toBeNull();
    expect(within(section).queryByRole("button", { name: /^See all/ })).toBeNull();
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
    renderSection(
      "ci-failures",
      failingChecks(failingView(), { onOpenRoutine, onStartFix }, {
        list: async () => ({ kind: "automation-list", items: [routine] }),
      } as unknown as AutomationClient),
    );
    const section = await findSection("CI failures");

    await userEvent.click(
      await within(section).findByRole("button", {
        name: "Open the automation already at work on octant#12: Check completed CI",
      }),
    );

    expect(onOpenRoutine).toHaveBeenCalledWith(String(routine.id));
    expect(onStartFix).not.toHaveBeenCalled();
  });

  it("shows the check, the repository, and how long ago it failed", async () => {
    renderSection("ci-failures", failingChecks(failingView()));
    const section = await findSection("CI failures");

    expect(await within(section).findByText("web tests")).toBeVisible();
    expect(section).toHaveTextContent("octant#12 · 20m ago");
    expect(within(section).getByText("#12")).toHaveAttribute("data-forge-state", "open");
    expect(within(section).getByRole("img", { name: "Failing" })).not.toHaveAttribute(
      "data-forge-state",
    );
  });

  it("opens a draft on the failing branch with the failing check written in, and sends nothing", async () => {
    const onStartFix = vi.fn();
    const sources = failingChecks(failingView(), { onStartFix });
    renderSection("ci-failures", sources);
    const section = await findSection("CI failures");

    await userEvent.click(
      await within(section).findByRole("button", {
        name: "Start a fix for web tests on octant#12",
      }),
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
    renderSection("ci-failures", failingChecks(failingView({ crossRepository: true })));
    const section = await findSection("CI failures");

    expect(await within(section).findByText("web tests")).toBeVisible();
    expect(within(section).queryByRole("button", { name: /Start a fix/ })).toBeNull();
  });

  it("says in Customize that nothing is failing", async () => {
    renderSection("ci-failures", failingChecks(pullRequestView([])), { arranged: true });
    const section = await findSection("CI failures");

    expect(
      await within(section).findByText("No failing checks on your pull requests."),
    ).toBeVisible();
  });
});
