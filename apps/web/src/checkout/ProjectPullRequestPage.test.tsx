import {
  decodeCodeCheckoutId,
  decodeCodeOperationResult,
  decodeCodeProjectPullRequestDetailView,
  decodeCodeProjectPullRequestSwitchesView,
  decodeCodeProjectPullRequestView,
  decodeThreadId,
  type ThreadId,
  decodeUtcTimestamp,
  type CodeProjectPullRequestActionCommand,
  type CodeProjectPullRequestDetailObserved,
  type CodeProjectPullRequestDetailQuery,
  type CheckoutProjectPullRequestLinkedThread,
  type CodeProjectPullRequestSwitchesView,
  type CodeProjectPullRequestStackMergeCommand,
  type CodeProjectPullRequestStackRebaseCommand,
  type CodeProjectPullRequestStackRebaseOutcome,
  type CodeProjectPullRequestStackMergeOutcome,
  type CodePullRequestLineNotesSource,
} from "@octant/contracts";
import { decodeProjectId } from "@octant/contracts/projects";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectPullRequestReviewPane } from "./ProjectPullRequestReviewPane";
import { checksSummary, mergeCaution } from "./ProjectPullRequestSupport";
import { PullRequestActionsContext, type PullRequestActions } from "./PullRequestActionsMenu";
import { MAX_PULL_REQUEST_LINE_DRAFTS, pullRequestLineDraftsKey } from "./pullRequestLineDrafts";
import { hasLiveComposerDrafts } from "../composer/liveComposerDrafts";
import { MarkdownLinkActionsContext } from "../markdown/markdownLinkActions";
import { DockProjectPullRequestReviewTool } from "../shell/DockProjectPullRequestReviewTool";

// Keep the changed lines in plain text. Monaco's theme service reads matchMedia
// from a timer after render, which jsdom doesn't provide.
vi.mock("./monacoRuntime", () => ({ colorizeCode: async () => undefined }));

const query: CodeProjectPullRequestDetailQuery = {
  projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
  repositoryOwner: "octant",
  repositoryName: "octant",
  number: 12,
};

const sampleDiff = [
  "diff --git a/src/refresh.ts b/src/refresh.ts",
  "--- a/src/refresh.ts",
  "+++ b/src/refresh.ts",
  "@@ -10,2 +10,3 @@ export function refresh() {",
  " const before = 1;",
  "-const oldValue = 2;",
  "+const nextValue = 3;",
  "+const answer = 42;",
].join("\n");

const linkedThreadOne: CheckoutProjectPullRequestLinkedThread = {
  threadId: decodeThreadId("20000000-0000-4000-8000-000000000001"),
  title: "Fix refresh loop",
};

const linkedThreadTwo: CheckoutProjectPullRequestLinkedThread = {
  threadId: decodeThreadId("20000000-0000-4000-8000-000000000002"),
  title: "Follow-up polish",
};

function detailView(
  description = "Adds manual refresh.",
  overrides: {
    readonly diff?: string;
    readonly diffTruncated?: boolean;
    readonly linkedThreads?: ReadonlyArray<CheckoutProjectPullRequestLinkedThread>;
    readonly baseBranch?: string;
    readonly headBranch?: string;
    readonly headSha?: string;
    readonly pullRequestState?: CodeProjectPullRequestDetailObserved["pullRequestState"];
    readonly bodySha256?: string;
    readonly updatedAt?: string;
  } = {},
) {
  return decodeCodeProjectPullRequestDetailView({
    version: 1,
    query,
    detail: {
      state: "observed",
      freshness: "fresh",
      ambiguous: false,
      staleSections: [],
      number: 12,
      url: "https://github.com/octant/octant/pull/12",
      title: "List active pull requests",
      pullRequestState: overrides.pullRequestState ?? "open",
      ...(overrides.bodySha256 === undefined ? {} : { bodySha256: overrides.bodySha256 }),
      ...(overrides.updatedAt === undefined ? {} : { updatedAt: overrides.updatedAt }),
      baseRepository: "octant/octant",
      baseBranch: overrides.baseBranch ?? "development",
      headRepository: "octant/octant",
      headBranch: overrides.headBranch ?? "feature/manual-refresh",
      headSha: overrides.headSha ?? "9".repeat(40),
      author: "octocat",
      mergeability: "mergeable",
      matchesDeliveryBranch: false,
      description,
      diff: overrides.diff ?? "diff --git a/README.md b/README.md",
      diffTruncated: overrides.diffTruncated ?? false,
      commits: [{ oid: "a".repeat(40), messageHeadline: "Refresh by hand", author: "octocat" }],
      files: [{ path: "src/refresh.ts", additions: 12, deletions: 3 }],
      checks: [
        { name: "lint", state: "success" },
        { name: "unit tests", state: "failure" },
      ],
      reviews: [{ author: "reviewer", state: "approved", body: "" }],
      comments: [{ author: "octocat", body: "Ready when you are." }],
    },
    freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-08-22T08:00:00.000Z" },
    linkedThreads: [...(overrides.linkedThreads ?? [])],
    generatedAt: "2026-08-22T08:00:00.000Z",
  });
}

/** The window's own pull request destinations, as the shell gives every page. */
function menuActions(): PullRequestActions {
  return {
    activeMode: "code",
    openInSidePanel: vi.fn(),
    openAsTab: vi.fn(),
    openInBrowser: vi.fn(),
    openInSystemBrowser: vi.fn(),
    copyLink: vi.fn(),
    addressOf: (identity) => `https://github.acme.example/${String(identity.number)}`,
  };
}

function renderPage(
  extra: Partial<Parameters<typeof DockProjectPullRequestReviewTool>[0]> = {},
  actions = menuActions(),
) {
  const view = detailView();
  return render(
    <PullRequestActionsContext.Provider value={actions}>
      <DockProjectPullRequestReviewTool
        layout="page"
        load={async () => view}
        query={query}
        refresh={async () => view}
        {...extra}
      />
    </PullRequestActionsContext.Provider>,
  );
}

const menuWords = async () =>
  (await screen.findAllByRole("menuitem")).map((item) => item.textContent?.trim());

/** Refresh sits in the page's "…" menu, and on the dock's own bar. */
async function refreshDetail(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const button = screen.queryByRole("button", { name: "Refresh detail" });
  if (button !== null) {
    await user.click(button);
    return;
  }
  await user.click(screen.getByRole("button", { name: /^More (pull|merge) request actions$/ }));
  await user.click(await screen.findByRole("menuitem", { name: "Refresh" }));
}

const actionContext = async () =>
  ({
    status: "read",
    labels: [],
    repositoryLabels: ["bug"],
    reviewThreads: [],
  }) as const;

describe("redrafting a pull request description", () => {
  const checkoutId = decodeCodeCheckoutId("30000000-0000-4000-8000-000000000001");
  const opener = { ...linkedThreadOne, openedByPerson: { checkoutId } };
  const bodySha256 = "a".repeat(64);
  const updatedAt = "2026-08-22T07:00:00.000Z";
  const eligible = { linkedThreads: [linkedThreadTwo, opener], bodySha256, updatedAt };
  const button = { name: "Redraft description" };
  const replace = { name: "Replace description" };
  const drafted = decodeCodeOperationResult({
    kind: "git-draft-state",
    purpose: "pull-request",
    operationId: "40000000-0000-4000-8000-000000000001",
    state: "completed",
    title: "Never send this title",
    body: "Drafted body.",
  });

  it.each([
    { ...eligible, linkedThreads: [linkedThreadOne] },
    { ...eligible, headSha: "" },
    { ...eligible, pullRequestState: "merged" as const },
    { ...eligible, pullRequestState: "closed" as const },
    { linkedThreads: [opener] },
  ])(
    "hides Redraft without an open, person-created pull request, a known head and a write token",
    async (options) => {
      const view = detailView("Existing body.", options);
      const draftDescription = vi.fn(async () => drafted);
      renderPage({
        load: async () => view,
        refresh: async () => view,
        draftDescription,
        act: vi.fn(),
      });
      expect(await screen.findByText("Existing body.")).toBeVisible();
      expect(screen.queryByRole("button", button)).toBeNull();
      expect(draftDescription).not.toHaveBeenCalled();
    },
  );

  it("drafts once on request and replaces only the edited body against the original hash", async () => {
    const user = userEvent.setup();
    const initial = detailView("Original body.", eligible);
    const newer = detailView("Changed body.", { ...eligible, bodySha256: "b".repeat(64) });
    const refresh = vi.fn(async () => newer).mockResolvedValueOnce(initial);
    const draftDescription = vi.fn(async () => drafted);
    const send = vi.fn(async () => ({ status: "done" as const }));
    renderPage({ load: async () => initial, refresh, draftDescription, act: send });
    const start = await screen.findByRole("button", button);
    expect(draftDescription).not.toHaveBeenCalled();
    await user.click(start);
    expect(draftDescription).toHaveBeenCalledWith({
      threadId: opener.threadId,
      checkoutId,
      reviewedPullRequest: {
        baseBranch: "development",
        headBranch: "feature/manual-refresh",
        headSha: "9".repeat(40),
      },
    });
    expect(send).not.toHaveBeenCalled();
    expect(await screen.findByText("Current")).toBeVisible();
    const draft = screen.getByRole("textbox", { name: "Draft" });
    expect(draft).toHaveValue("Drafted body.");
    // The buttons stand with the draft they act on.
    expect(draft.closest("div")).toContainElement(screen.getByRole("button", replace));
    await user.clear(draft);
    await user.type(draft, "My edits.");
    await user.click(screen.getByRole("tab", { name: "Timeline" }));
    await user.click(screen.getByRole("tab", { name: "Summary" }));
    await refreshDetail(user);
    expect(draftDescription).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Original body.")).toBeVisible();
    await user.click(screen.getByRole("button", replace));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      kind: "edit",
      ...query,
      body: "My edits.",
      expectedBodySha256: bodySha256,
    });
    expect(await screen.findByText("Replaced the description.")).toBeVisible();
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it.each([
    { baseBranch: "feature/lower" },
    { headBranch: "feature/other" },
    { headSha: "8".repeat(40) },
  ])("ignores a pending draft when refresh changes the comparison to %o", async (change) => {
    const user = userEvent.setup();
    const initial = detailView("Original.", eligible);
    const newer = detailView("Original.", { ...eligible, ...change });
    const refresh = vi.fn(async () => newer).mockResolvedValueOnce(initial);
    const pending = Promise.withResolvers<typeof drafted>();
    const draftDescription = vi.fn(() => pending.promise);
    renderPage({ load: async () => initial, refresh, draftDescription, act: vi.fn() });
    await user.click(await screen.findByRole("button", button));
    await refreshDetail(user);
    await act(async () => pending.resolve(drafted));
    expect(screen.queryByRole("button", replace)).toBeNull();
    expect(draftDescription).toHaveBeenCalledTimes(1);
    await user.click(await screen.findByRole("button", button));
    expect(draftDescription).toHaveBeenLastCalledWith({
      threadId: opener.threadId,
      checkoutId,
      reviewedPullRequest: expect.objectContaining(change),
    });
  });

  it.each(["dock", "side-panel"] as const)("cancels without a write in the %s", async (layout) => {
    const user = userEvent.setup();
    const view = detailView("", { ...eligible, pullRequestState: "draft" });
    const send = vi.fn();
    const draftDescription = vi.fn(async () => drafted);
    renderPage({
      layout,
      load: async () => view,
      refresh: async () => view,
      draftDescription,
      act: send,
    });
    await user.click(await screen.findByRole("button", button));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", replace)).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(draftDescription).toHaveBeenCalledTimes(1);
  });

  it("uses the timestamp without a hash and explains a stale replacement", async () => {
    const user = userEvent.setup();
    const view = detailView("Original.", { linkedThreads: [opener], updatedAt });
    const send = vi.fn(async () => ({ status: "refused", reason: "stale" }) as const);
    renderPage({
      load: async () => view,
      refresh: async () => view,
      draftDescription: async () => drafted,
      act: send,
    });
    await user.click(await screen.findByRole("button", button));
    await user.click(await screen.findByRole("button", replace));
    expect(send).toHaveBeenCalledWith({
      kind: "edit",
      ...query,
      body: "Drafted body.",
      expectedUpdatedAt: updatedAt,
    });
    expect(
      await screen.findByText(
        "The description changed on GitHub since you opened it. Refresh, then redraft.",
      ),
    ).toBeVisible();
  });

  it("disables the pending request and reports a missing draft without writing", async () => {
    const user = userEvent.setup();
    const view = detailView("Original.", eligible);
    const send = vi.fn();
    const pending = Promise.withResolvers<typeof drafted>();
    const draftDescription = vi.fn(() => pending.promise);
    renderPage({ load: async () => view, refresh: async () => view, draftDescription, act: send });
    await user.click(await screen.findByRole("button", button));
    expect(await screen.findByRole("button", { name: "Drafting…" })).toBeDisabled();
    pending.resolve(
      decodeCodeOperationResult({
        kind: "git-draft-state",
        purpose: "pull-request",
        operationId: "40000000-0000-4000-8000-000000000002",
        state: "unavailable",
      }),
    );
    expect(
      await screen.findByText("No description was drafted. Try again, or edit it on GitHub."),
    ).toBeVisible();
    expect(send).not.toHaveBeenCalled();
    expect(draftDescription).toHaveBeenCalledTimes(1);
  });
});

describe("the checks summary", () => {
  const of = (
    ...states: ReadonlyArray<"success" | "failure" | "pending" | "neutral" | "unknown">
  ) => checksSummary(states.map((state) => ({ state })));

  it("says no checks when none were observed", () => {
    expect(of().text).toBe("No checks");
  });

  it("says all checks passed when every check succeeded or was neutral, as GitHub's rollup does", () => {
    expect(of("success", "success").text).toBe("All checks passed");
    expect(of("success", "neutral").text).toBe("All checks passed");
    expect(of("success", "unknown").text).toBe("2 checks");
  });

  it("counts failures first, even while other checks still run", () => {
    expect(of("failure", "pending", "failure", "success").text).toBe("2 of 4 checks failing");
  });

  it("needs no total when every check is in the same state", () => {
    expect(of("failure").text).toBe("1 check failing");
    expect(of("failure", "failure").text).toBe("2 checks failing");
  });

  it("marks a count or a total that GitHub cut short", () => {
    const checks = [{ state: "failure" as const }, { state: "success" as const }];
    expect(checksSummary(checks, { truncated: true }).text).toBe("1 of 2+ checks failing");
    expect(checksSummary(checks.slice(0, 1), { truncated: true }).text).toBe("1+ checks failing");
    expect(
      checksSummary(checks, { checkCounts: { passed: 8, total: 9 }, truncated: true }).text,
    ).toBe("1 of 9 checks failing");
  });

  it("counts the running checks out of all of them", () => {
    expect(of("success", "pending", "pending").text).toBe("2 of 3 checks running");
  });
});

describe("refreshing checks", () => {
  function pane(
    extra: Partial<Parameters<typeof ProjectPullRequestReviewPane>[0]>,
    overrides: {
      readonly staleSections?: ReadonlyArray<"checks">;
      readonly noChecks?: boolean;
    } = {},
  ) {
    const { detail } = detailView();
    if (detail.state !== "observed") throw new Error("The sample detail is observed.");
    return render(
      <ProjectPullRequestReviewPane
        detail={{
          ...detail,
          staleSections: overrides.staleSections ?? [],
          checks: overrides.noChecks === true ? [] : detail.checks,
        }}
        freshness={{
          status: "fresh",
          lastSuccessfulRefreshAt: decodeUtcTimestamp("2026-08-22T08:00:00.000Z"),
        }}
        layout="page"
        linkedThreads={[]}
        {...extra}
      />,
    );
  }

  it("says nothing about checks while the detail is still loading and none are known", () => {
    pane({ loadingDetails: true }, { noChecks: true });
    expect(screen.queryByText("No checks")).toBeNull();
    expect(screen.queryByRole("region", { name: "Checks" })).toBeNull();
  });

  it("keeps passing checks in the checks popover without repeating each result on Summary", async () => {
    const user = userEvent.setup();
    const { detail } = detailView();
    if (detail.state !== "observed") throw new Error("The sample detail is observed.");
    pane({ detail: { ...detail, checks: [{ name: "lint", state: "success" }] } });
    const checks = screen.getByRole("region", { name: "Checks" });
    expect(within(checks).queryByText("lint")).toBeNull();
    await user.click(within(checks).getByRole("button", { name: "All checks passed" }));
    expect(within(await screen.findByRole("dialog")).getByText("lint")).toBeVisible();
  });

  it.each(["merged", "closed"] as const)("offers no Merge on a %s pull request", (state) => {
    const { detail } = detailView();
    if (detail.state !== "observed") throw new Error("The sample detail is observed.");
    pane({ detail: { ...detail, pullRequestState: state } });
    const foot = screen.getByRole("region", { name: "Merge status" });
    expect(foot).toHaveTextContent(state === "merged" ? "Merged" : "Closed");
    expect(within(foot).queryByRole("button", { name: /merge/i })).toBeNull();
  });

  it.each([
    "review missing",
    "review pending",
    "stale checks",
    "in queue",
    "incomplete rollup",
    "more checks reported than visible",
  ] as const)("keeps the merge answer and the checks in sight with %s", (state) => {
    const { detail } = detailView();
    if (detail.state !== "observed") throw new Error("The sample detail is observed.");
    pane({
      mergeInProgress: state === "in queue",
      detail: {
        ...detail,
        checks: [{ name: "lint", state: "success" }],
        reviews:
          state === "review missing"
            ? []
            : state === "review pending"
              ? [{ author: "reviewer", state: "pending", body: "" }]
              : detail.reviews,
        staleSections: state === "stale checks" ? ["checks"] : [],
        checksTruncated: state === "incomplete rollup",
        ...(state === "more checks reported than visible"
          ? { checkCounts: { passed: 1, total: 2 } }
          : {}),
      },
    });
    const foot = screen.getByRole("region", { name: "Merge status" });
    expect(within(foot).getByText("Can merge without conflicts")).toBeVisible();
    expect(screen.getByRole("region", { name: "Checks" })).toBeVisible();
  });

  it("says the checks could not be refreshed beside the summary when they are stale", () => {
    pane({}, { staleSections: ["checks"] });
    const checks = screen.getByRole("region", { name: "Checks" });
    expect(checks).toHaveTextContent("1 of 2 checks failing");
    expect(within(checks).getByRole("note")).toHaveTextContent("checks could not be refreshed");
  });
});

describe("the pull-request reading pane", () => {
  it("opens on the summary with the title, the description, how it stands and the merge answer, and no forms", async () => {
    renderPage({ act: async () => ({ status: "done" }), loadActionContext: actionContext });

    expect(
      await screen.findByRole("heading", { level: 1, name: "List active pull requests" }),
    ).toBeVisible();
    expect(screen.getByText("Adds manual refresh.")).toBeVisible();
    expect(screen.getByRole("complementary", { name: "Pull request status" })).toBeVisible();
    const foot = screen.getByRole("region", { name: "Merge status" });
    expect(within(foot).getByText("Can merge without conflicts")).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("renders the description as markdown with headings, bullets and code", async () => {
    const view = detailView("## Risks\n\n- One risk module\n- Six graded `actions`\n");
    renderPage({ load: async () => view, refresh: async () => view });

    expect(await screen.findByRole("heading", { level: 2, name: "Risks" })).toBeVisible();
    const bullets = screen
      .getAllByRole("listitem")
      .filter((item) => item.parentElement?.closest(".pr-detail__prose") !== null);
    expect(bullets.map((item) => item.textContent)).toEqual([
      "One risk module",
      "Six graded actions",
    ]);
    expect(screen.getByText("actions").tagName).toBe("CODE");
  });

  it("groups Merge and its method with the target branch and keeps them once, on the bar at the foot", async () => {
    const user = userEvent.setup();
    renderPage({
      onMerge: async (method) => ({
        status: "merged" as const,
        number: 12,
        method,
        mergedAt: decodeUtcTimestamp("2026-08-22T08:00:00.000Z"),
      }),
    });

    const merge = await screen.findByRole("button", { name: "Squash and merge" });
    const method = screen.getByRole("button", { name: "Merge method" });
    expect(merge.parentElement).toBe(method.parentElement);
    expect(merge.parentElement).toHaveClass("pr-detail__split");
    const status = screen.getByRole("region", { name: "Merge status" });
    expect(status).toContainElement(merge);
    await user.click(method);
    expect(await screen.findByRole("menu")).toHaveTextContent(
      "feature/manual-refresh → development",
    );
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("tab", { name: "Changes" }));
    const toolBar = screen.getByRole("group", { name: "Pull request actions" });
    expect(within(toolBar).queryByRole("button", { name: "Squash and merge" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Squash and merge" })).toHaveLength(1);
    await user.click(within(status).getByRole("button", { name: "Squash and merge" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(within(status).getByRole("button", { name: "Squash and merge" })).toHaveFocus();
  });

  it("holds Merge back with the reason while this Project's actions are off", async () => {
    renderPage({
      act: async () => ({ status: "done" }),
      onMerge: async (method) => ({
        status: "merged" as const,
        number: 12,
        method,
        mergedAt: decodeUtcTimestamp("2026-08-22T08:00:00.000Z"),
      }),
      loadActionContext: async () => ({ status: "refused", reason: "not-authorized" }) as const,
    });
    const reason = "This Project is not connected to that repository, so these actions are off.";
    const merge = await screen.findByRole("button", { name: "Squash and merge" });
    await waitFor(() => expect(merge).toBeDisabled());
    expect(merge).toHaveAccessibleDescription(reason);
    expect(screen.getByRole("button", { name: "Merge method" })).toBeDisabled();
  });

  describe("what Merge looks like", () => {
    const merged = async (method: "squash" | "merge" | "rebase") => ({
      status: "merged" as const,
      number: 12,
      method,
      mergedAt: decodeUtcTimestamp("2026-08-22T08:00:00.000Z"),
    });
    const observed = (overrides: Partial<CodeProjectPullRequestDetailObserved>) => {
      const view = detailView();
      if (view.detail.state !== "observed") throw new Error("expected observed detail");
      return { ...view, detail: { ...view.detail, ...overrides } };
    };
    const green: Partial<CodeProjectPullRequestDetailObserved> = {
      checks: [{ name: "lint", state: "success" }],
      reviews: [{ author: "reviewer", state: "approved", body: "" }],
      reviewDecision: "approved",
    };
    const open = (
      overrides: Partial<CodeProjectPullRequestDetailObserved>,
      extra: Partial<Parameters<typeof DockProjectPullRequestReviewTool>[0]> = {},
    ) => {
      const view = observed(overrides);
      renderPage({
        load: async () => view,
        refresh: async () => view,
        onMerge: merged,
        ...extra,
      });
    };

    it("fills the button only when the checks and reviews are green", async () => {
      open(green);
      const merge = await screen.findByRole("button", { name: "Squash and merge" });
      await waitFor(() => expect(merge).toBeEnabled());
      expect(merge).toHaveAttribute("data-variant", "default");
      expect(merge).not.toHaveAccessibleDescription(/failing|requested|missing/);
    });

    it.each([
      [
        "a check failed",
        { ...green, checks: [{ name: "unit tests", state: "failure" }] },
        "1 check failing.",
      ],
      [
        "changes are requested",
        {
          ...green,
          reviews: [{ author: "reviewer", state: "changes-requested", body: "" }],
          reviewDecision: "changes-requested",
        },
        "Changes requested.",
      ],
      [
        "the reviewer who asked for changes only commented since",
        {
          ...green,
          reviews: [
            { author: "reviewer", state: "changes-requested", body: "" },
            { author: "reviewer", state: "commented", body: "One more thing." },
          ],
        },
        "Changes requested.",
      ],
    ] satisfies ReadonlyArray<
      readonly [string, Partial<CodeProjectPullRequestDetailObserved>, string]
    >)("steps back with the reason beside it while %s", async (_when, overrides, reason) => {
      open(overrides);
      const merge = await screen.findByRole("button", { name: "Squash and merge" });
      await waitFor(() => expect(merge).toBeEnabled());
      expect(merge).toHaveAttribute("data-variant", "secondary");
      expect(merge).toHaveAccessibleDescription(reason);
      expect(screen.getByText(reason)).toBeVisible();
      // Merging stays the person's call: it asks once, as ever.
      await userEvent.click(merge);
      expect(screen.getByRole("button", { name: "Merge #12" })).toBeVisible();
    });

    it("steps back while the forge is set to merge it by itself", async () => {
      const view = observed(green);
      if (view.detail.state !== "observed") throw new Error("expected observed detail");
      expect(
        mergeCaution({
          detail: view.detail,
          freshness: view.freshness,
          gitlab: false,
          mergeInProgress: true,
        }),
      ).toBe("GitHub merges it by itself when it is ready.");
      expect(
        mergeCaution({ detail: view.detail, freshness: view.freshness, gitlab: false }),
      ).toBeUndefined();
    });
  });

  it("leaves out the comments section while there are none", async () => {
    const view = detailView();
    if (view.detail.state !== "observed") throw new Error("expected observed detail");
    const without = { ...view, detail: { ...view.detail, comments: [] } };
    const { unmount } = renderPage();
    expect(await screen.findByRole("button", { name: "1 comment" })).toBeVisible();
    unmount();
    renderPage({ load: async () => without, refresh: async () => without });
    expect(await screen.findByRole("region", { name: "Checks" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Comments" })).toBeNull();
    expect(screen.queryByText("No comments")).toBeNull();
  });

  it("keeps the toolbar to Open thread and one menu that opens, copies and refreshes", async () => {
    const user = userEvent.setup();
    renderPage({ onOpenReviewThread: vi.fn() });
    const toolBar = await screen.findByRole("group", { name: "Pull request actions" });
    expect(
      within(toolBar)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Open thread", "More pull request actions"]);
    await user.click(within(toolBar).getByRole("button", { name: "More pull request actions" }));
    expect(await menuWords()).toEqual([
      "Open in side panel",
      "Open as a tab",
      "Open in Browser",
      "Open in system browser",
      "Copy link",
      "Refresh",
    ]);
  });

  it("opens a pull request in the system browser from the menu, by its own identity", async () => {
    const user = userEvent.setup();
    const actions = menuActions();
    renderPage({}, actions);
    await user.click(await screen.findByRole("button", { name: "More pull request actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Open in system browser" }));
    expect(actions.openInSystemBrowser).toHaveBeenCalledWith(query);
  });

  it("lists the failing check first in the status column", async () => {
    renderPage();
    const checks = await screen.findByRole("region", { name: "Checks" });
    const names = within(checks)
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(names[0]).toContain("unit tests");
    expect(names[1]).toContain("lint");
  });

  it("shows added and removed lines in the header and opens the Changes tab", async () => {
    const user = userEvent.setup();
    renderPage();
    const branchLine = (await screen.findByText("1 file")).parentElement;
    expect(branchLine).toHaveTextContent("+12");
    expect(branchLine).toHaveTextContent("−3");
    const tab = screen.getByRole("tab", { name: "Changes" });
    await user.click(tab);
    expect(screen.getByText("src/refresh.ts")).toBeVisible();
    expect(screen.getByText("Adds manual refresh.")).not.toBeVisible();
  });

  it("names the repository and number in the header as a link to the pull request on GitHub", async () => {
    renderPage();
    const link = await screen.findByRole("link", { name: /octant\/octant #12/ });
    expect(link).toHaveAttribute("href", "https://github.com/octant/octant/pull/12");
    expect(link.closest("header")).toContainElement(
      screen.getByRole("heading", { level: 1, name: "List active pull requests" }),
    );
  });

  it("says in the header which branch merges into which, and who wrote it", async () => {
    renderPage();
    expect(await screen.findByText("feature/manual-refresh into development")).toBeInTheDocument();
    expect(screen.getByText("octocat", { selector: ".pr-detail__author" })).toBeVisible();
    const status = screen.getByRole("complementary", { name: "Pull request status" });
    expect(within(status).queryByRole("region", { name: "Author" })).toBeNull();
    expect(within(status).queryByRole("region", { name: "Branch" })).toBeNull();
  });

  it("keeps one checks summary beside readiness on Summary and beside the tabs on other views", async () => {
    const user = userEvent.setup();
    renderPage();
    const tabs = await screen.findByRole("tablist", { name: "Pull request views" });
    const checks = screen.getByRole("region", { name: "Checks" });
    expect(checks).toContainElement(screen.getByRole("button", { name: "1 of 2 checks failing" }));
    // Each check stands under the line that counts it, not beside it.
    expect(within(checks).getByRole("list")).toHaveAttribute("data-under-summary", "true");
    await user.click(screen.getByRole("tab", { name: "Timeline" }));
    expect(tabs.parentElement).toHaveTextContent("1 of 2 checks failing");
    expect(
      within(screen.getByRole("region", { name: "Checks" })).getByRole("list"),
    ).not.toHaveAttribute("data-under-summary");
  });

  it("opens the checks popover from readiness and opens check Details externally", async () => {
    const user = userEvent.setup();
    const openExternal = vi.fn();
    const baseView = detailView();
    if (baseView.detail.state !== "observed") throw new Error("expected observed detail");
    const withUrls = {
      ...baseView,
      detail: {
        ...baseView.detail,
        checks: [
          {
            name: "unit tests",
            state: "failure" as const,
            detailsUrl: "https://github.com/octant/octant/actions/runs/12/job/1",
          },
          {
            name: "lint",
            state: "success" as const,
            detailsUrl: "https://github.com/octant/octant/actions/runs/12/job/2",
          },
        ],
      },
    };
    render(
      <MarkdownLinkActionsContext.Provider value={{ openExternal }}>
        <DockProjectPullRequestReviewTool
          layout="page"
          load={async () => withUrls}
          query={query}
          refresh={async () => withUrls}
        />
      </MarkdownLinkActionsContext.Provider>,
    );

    await user.click(await screen.findByRole("button", { name: "1 of 2 checks failing" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Some checks were not successful",
    });
    expect(within(dialog).getByText("1 of 2 failing")).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Details for unit tests" }));
    expect(openExternal).toHaveBeenCalledWith(
      "https://github.com/octant/octant/actions/runs/12/job/1",
    );
  });

  it("reports truncated detail checks counts and offers View all on GitHub", async () => {
    const user = userEvent.setup();
    const openExternal = vi.fn();
    const baseView = detailView();
    if (baseView.detail.state !== "observed") throw new Error("expected observed detail");
    const truncatedView = {
      ...baseView,
      detail: {
        ...baseView.detail,
        checks: Array.from({ length: 500 }, (_, index) => ({
          name: `job-${String(index)}`,
          state: "pending" as const,
        })),
        checkCounts: { passed: 0, total: 600 },
        checksTruncated: true,
      },
    };
    render(
      <MarkdownLinkActionsContext.Provider value={{ openExternal }}>
        <DockProjectPullRequestReviewTool
          layout="page"
          load={async () => truncatedView}
          query={query}
          refresh={async () => truncatedView}
        />
      </MarkdownLinkActionsContext.Provider>,
    );

    await user.click(await screen.findByRole("button", { name: "500+ of 600 checks running" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Some checks haven't completed yet",
    });
    expect(within(dialog).getByText("500+ of 600 running")).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "View all on GitHub" }));
    expect(openExternal).toHaveBeenCalledWith(`${baseView.detail.url}/checks`);
  });

  it("hides the description when the Description disclosure is closed", async () => {
    const user = userEvent.setup();
    renderPage();
    const toggle = await screen.findByRole("button", { name: "Description" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Adds manual refresh.")).toBeVisible();
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Adds manual refresh.")).toBeNull();
    await user.click(toggle);
    expect(screen.getByText("Adds manual refresh.")).toBeVisible();
  });

  it("keeps the comment and review forms in the Timeline tab, after the conversation", async () => {
    const user = userEvent.setup();
    const act = vi.fn(async (_command: CodeProjectPullRequestActionCommand) => ({
      status: "done" as const,
    }));
    renderPage({ act, loadActionContext: actionContext });
    await user.click(await screen.findByRole("tab", { name: "Timeline" }));

    expect(screen.getByText("Ready when you are.")).toBeVisible();
    await user.type(await screen.findByRole("textbox", { name: "Comment" }), "Looks good");
    await user.click(screen.getByRole("button", { name: "Post comment" }));
    expect(act).toHaveBeenCalledWith({ kind: "comment", ...query, body: "Looks good" });
    expect(screen.getByRole("button", { name: "Approve" })).toBeVisible();
  });

  it("keeps a half-written comment when the person looks at another tab and comes back", async () => {
    const user = userEvent.setup();
    const act = vi.fn(async (_command: CodeProjectPullRequestActionCommand) => ({
      status: "done" as const,
    }));
    renderPage({ act, loadActionContext: actionContext });
    await user.click(await screen.findByRole("tab", { name: "Timeline" }));
    await user.type(await screen.findByRole("textbox", { name: "Comment" }), "Half a thought");
    await user.click(screen.getByRole("tab", { name: "Summary" }));
    await user.click(screen.getByRole("tab", { name: "Timeline" }));
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("Half a thought");
  });

  it.each(["page", "dock", "side-panel"] as const)(
    "names a new skip on the %s review and confirms the same head without blocking",
    async (layout) => {
      const user = userEvent.setup();
      const view = detailView(undefined, {
        diff: "diff --git a/save.test.ts b/save.test.ts\n--- a/save.test.ts\n+++ b/save.test.ts\n@@ -1 +1 @@\n-it('saves changes', run);\n+it.skip('saves changes', run);\n",
        diffTruncated: true,
      });
      const onMerge = vi.fn(async () => ({
        status: "merged" as const,
        number: 12,
        method: "squash" as const,
        mergedAt: decodeUtcTimestamp("2026-08-22T08:00:00.000Z"),
      }));
      renderPage({ layout, load: async () => view, refresh: async () => view, onMerge });
      expect(await screen.findByText("1 possible new test skip in the partial diff")).toBeVisible();
      expect(screen.getByText("saves changes")).toBeVisible();
      await user.click(
        screen.getByRole("button", { name: layout === "dock" ? "Merge" : "Squash and merge" }),
      );
      const confirmation = screen.getByRole("region", { name: "Confirm pull-request merge" });
      expect(confirmation).toHaveTextContent("saves changes");
      expect(confirmation).toHaveTextContent("save.test.ts:1");
      await user.click(within(confirmation).getByRole("button", { name: "Merge #12" }));
      expect(onMerge).toHaveBeenCalledWith("squash", "9".repeat(40));
    },
  );

  it("asks before merging and merges the reviewed head with the chosen method", async () => {
    const user = userEvent.setup();
    const onMerge = vi.fn(async (method: "merge" | "squash" | "rebase") => ({
      status: "merged" as const,
      number: 12,
      method,
      mergedAt: decodeUtcTimestamp("2026-08-22T08:00:00.000Z"),
    }));
    renderPage({ onMerge });

    await user.click(await screen.findByRole("button", { name: "Merge method" }));
    const menu = await screen.findByRole("menu", { name: "Merge method" });
    expect(menu).toHaveTextContent("feature/manual-refresh → development");
    await user.click(within(menu).getByRole("menuitemradio", { name: "Rebase and merge" }));
    await user.click(await screen.findByRole("button", { name: "Rebase and merge" }));
    expect(onMerge).not.toHaveBeenCalled();
    const confirmation = screen.getByRole("region", { name: "Confirm pull-request merge" });
    expect(confirmation).toHaveTextContent("feature/manual-refresh → development");
    expect(confirmation).toHaveTextContent("Rebase and merge");
    await user.click(screen.getByRole("button", { name: "Merge #12" }));
    expect(onMerge).toHaveBeenCalledWith("rebase", "9".repeat(40));
  });

  it("puts closing the pull request in the overflow menu", async () => {
    const user = userEvent.setup();
    const act = vi.fn(async (_command: CodeProjectPullRequestActionCommand) => ({
      status: "done" as const,
    }));
    renderPage({ act, loadActionContext: actionContext });
    await user.click(await screen.findByRole("button", { name: "More pull request actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Close pull request" }));
    expect(act).toHaveBeenCalledWith({ kind: "close", ...query });
  });

  it("ends More actions with Unlink from thread when the pull request is open in a thread", async () => {
    const user = userEvent.setup();
    const onUnlinkFromThread = vi.fn(async () => ({ status: "ok" }) as const);
    renderPage({ onUnlinkFromThread, act: vi.fn(), loadActionContext: actionContext });
    await user.click(await screen.findByRole("button", { name: "More pull request actions" }));
    expect(await menuWords()).toEqual([
      "Open in side panel",
      "Open as a tab",
      "Open in Browser",
      "Open in system browser",
      "Copy link",
      "Refresh",
      "Close pull request",
      "Unlink from thread",
    ]);
    await user.click(screen.getByRole("menuitem", { name: "Unlink from thread" }));
    expect(onUnlinkFromThread).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Unlinked from this thread.")).toBeVisible();
  });

  it("says why an unlink was refused", async () => {
    const user = userEvent.setup();
    const message = "This thread changed in another window. Try again.";
    renderPage({ onUnlinkFromThread: async () => ({ status: "refused", message }) as const });
    await user.click(await screen.findByRole("button", { name: "More pull request actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Unlink from thread" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
  });

  it("a pull request's diff opens a line note from a line-number button", async () => {
    const user = userEvent.setup();
    const view = detailView("Adds manual refresh.", {
      diff: sampleDiff,
      diffTruncated: true,
      linkedThreads: [linkedThreadOne],
    });
    renderPage({
      load: async () => view,
      refresh: async () => view,
      onSendLineNotes: async () => ({ status: "sent" as const }),
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    expect(screen.getByText("This diff is truncated and is not complete.")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    const notes = screen.getByRole("region", { name: "Line notes" });
    expect(within(notes).getByText("src/refresh.ts, new line 12")).toBeVisible();
    expect(within(notes).getByText("const answer = 42;")).toBeVisible();
    expect(within(notes).getByLabelText("Note")).toBeVisible();
  });

  it("Send notes delivers one follow-up to the linked thread and clears the notes once accepted", async () => {
    const user = userEvent.setup();
    const view = detailView("Adds manual refresh.", {
      diff: sampleDiff,
      linkedThreads: [linkedThreadOne],
    });
    const onSendLineNotes = vi.fn(
      async (_threadId: ThreadId, _message: string, _source: CodePullRequestLineNotesSource) => ({
        status: "sent" as const,
      }),
    );
    renderPage({
      load: async () => view,
      refresh: async () => view,
      onSendLineNotes,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.type(within(notes).getByLabelText("Note"), "Why 42?");
    await user.click(within(notes).getByRole("button", { name: "Add note" }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts original line 11" }),
    );
    await user.type(within(notes).getByLabelText("Note"), "Keep oldValue named.");
    await user.click(within(notes).getByRole("button", { name: "Add note" }));
    await user.click(within(notes).getByRole("button", { name: "Send 2 notes" }));

    expect(onSendLineNotes).toHaveBeenCalledTimes(1);
    expect(onSendLineNotes.mock.calls[0]?.[0]).toBe(linkedThreadOne.threadId);
    const message = onSendLineNotes.mock.calls[0]?.[1] ?? "";
    expect(message).toContain(
      "1. src/refresh.ts, new line 12\n   > const answer = 42;\n   Why 42?",
    );
    expect(message).toContain(
      "2. src/refresh.ts, old line 11\n   > const oldValue = 2;\n   Keep oldValue named.",
    );
    expect(onSendLineNotes.mock.calls[0]?.[2]).toEqual({
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
    });
    await waitFor(() =>
      expect(within(notes).queryByRole("button", { name: /^Send/ })).not.toBeInTheDocument(),
    );
  });

  it("two line comments drafted on the diff are posted as one GitHub review on the head the person read", async () => {
    const user = userEvent.setup();
    const view = detailView("Adds manual refresh.", { diff: sampleDiff });
    const act = vi.fn(async (_command: CodeProjectPullRequestActionCommand) => ({
      status: "done" as const,
    }));
    renderPage({
      load: async () => view,
      refresh: async () => view,
      act,
      loadActionContext: actionContext,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    await user.type(within(notes).getByLabelText("Note"), "Why 42?");
    await user.click(within(notes).getByRole("button", { name: "Comment on GitHub" }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts original line 11" }),
    );
    await user.type(within(notes).getByLabelText("Note"), "Keep oldValue named.");
    await user.click(within(notes).getByRole("button", { name: "Comment on GitHub" }));
    expect(act).not.toHaveBeenCalled();

    await user.click(screen.getByRole("tab", { name: "Timeline" }));
    const review = await screen.findByRole("form", { name: "Review this pull request" });
    expect(within(review).getByText("2 line comments for GitHub")).toBeVisible();
    await user.click(within(review).getByRole("button", { name: "Submit review comments" }));

    await waitFor(() => expect(act).toHaveBeenCalledTimes(1));
    expect(act).toHaveBeenCalledWith({
      kind: "review-comment",
      ...query,
      headSha: "9".repeat(40),
      comments: [
        { path: "src/refresh.ts", side: "RIGHT", line: 12, body: "Why 42?" },
        { path: "src/refresh.ts", side: "LEFT", line: 11, body: "Keep oldValue named." },
      ],
    });
    await waitFor(() =>
      expect(within(review).queryByText("2 line comments for GitHub")).not.toBeInTheDocument(),
    );
  });

  it("refuses to draft a GitHub comment whose through line leaves the hunk", async () => {
    const user = userEvent.setup();
    const view = detailView("Adds manual refresh.", { diff: sampleDiff });
    renderPage({
      load: async () => view,
      refresh: async () => view,
      act: async () => ({ status: "done" as const }),
      loadActionContext: actionContext,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 11" }),
    );
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.type(within(notes).getByLabelText("Note"), "Why 42?");
    await user.type(within(notes).getByLabelText("Through line (optional)"), "40");
    expect(within(notes).getByRole("button", { name: "Comment on GitHub" })).toBeDisabled();
    expect(
      within(notes).getByText(/GitHub only takes lines inside this hunk, up to 12/),
    ).toBeVisible();

    await user.clear(within(notes).getByLabelText("Through line (optional)"));
    await user.type(within(notes).getByLabelText("Through line (optional)"), "12");
    expect(within(notes).getByRole("button", { name: "Comment on GitHub" })).toBeEnabled();
  });

  it("does not count outdated drafts toward the line comment cap", async () => {
    const user = userEvent.setup();
    const view = detailView("Adds manual refresh.", { diff: sampleDiff });
    globalThis.sessionStorage.setItem(
      pullRequestLineDraftsKey("octant/octant", 12),
      JSON.stringify(
        Array.from({ length: MAX_PULL_REQUEST_LINE_DRAFTS }, (_, index) => ({
          id: `old-${String(index)}`,
          headSha: "8".repeat(40),
          path: "src/refresh.ts",
          side: "RIGHT",
          line: 12,
          excerpt: "const answer = 42;",
          body: "Written before the push",
        })),
      ),
    );
    renderPage({
      load: async () => view,
      refresh: async () => view,
      act: async () => ({ status: "done" as const }),
      loadActionContext: actionContext,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.type(within(notes).getByLabelText("Note"), "Why 42?");
    expect(within(notes).getByRole("button", { name: "Comment on GitHub" })).toBeEnabled();
    await user.click(within(notes).getByRole("button", { name: "Comment on GitHub" }));
    await user.click(screen.getByRole("tab", { name: "Timeline" }));
    const review = await screen.findByRole("form", { name: "Review this pull request" });
    expect(within(review).getByText("1 line comment for GitHub")).toBeVisible();
  });

  it("keeps the drafted line comments when the review is refused because the head moved", async () => {
    const user = userEvent.setup();
    const view = detailView("Adds manual refresh.", { diff: sampleDiff });
    const act = vi.fn(async (_command: CodeProjectPullRequestActionCommand) => ({
      status: "refused" as const,
      reason: "stale" as const,
    }));
    renderPage({
      load: async () => view,
      refresh: async () => view,
      act,
      loadActionContext: actionContext,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.type(within(notes).getByLabelText("Note"), "Why 42?");
    await user.click(within(notes).getByRole("button", { name: "Comment on GitHub" }));
    await user.click(screen.getByRole("tab", { name: "Timeline" }));
    const review = await screen.findByRole("form", { name: "Review this pull request" });
    await user.click(within(review).getByRole("button", { name: "Submit review comments" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("newer commit");
    expect(within(review).getByText("1 line comment for GitHub")).toBeVisible();
  });

  it("shows line comments drafted on an older head as outdated and does not send them", async () => {
    const user = userEvent.setup();
    const view = detailView("Adds manual refresh.", { diff: sampleDiff });
    const draft = (id: string, headSha: string, body: string) => ({
      id,
      headSha,
      path: "src/refresh.ts",
      side: "RIGHT",
      line: 12,
      excerpt: "const answer = 42;",
      body,
    });
    globalThis.sessionStorage.setItem(
      pullRequestLineDraftsKey("octant/octant", 12),
      JSON.stringify([
        draft("old", "8".repeat(40), "Written before the push"),
        draft("now", "9".repeat(40), "Still applies"),
      ]),
    );
    const act = vi.fn(async (_command: CodeProjectPullRequestActionCommand) => ({
      status: "done" as const,
    }));
    renderPage({
      load: async () => view,
      refresh: async () => view,
      act,
      loadActionContext: actionContext,
    });

    await user.click(await screen.findByRole("tab", { name: "Timeline" }));
    const review = await screen.findByRole("form", { name: "Review this pull request" });
    expect(within(review).getByText("1 line comment for GitHub")).toBeVisible();
    expect(within(review).getByText(/Outdated, not sent/)).toBeVisible();
    await user.click(within(review).getByRole("button", { name: "Submit review comments" }));

    await waitFor(() => expect(act).toHaveBeenCalledTimes(1));
    expect(act.mock.calls[0]?.[0]).toMatchObject({
      kind: "review-comment",
      comments: [{ body: "Still applies" }],
    });
    expect(within(review).getByText(/Written before the push/)).toBeVisible();
  });

  it("keeps a GitHub line comment on the head its line was picked from when a newer commit arrives before it is saved", async () => {
    const user = userEvent.setup();
    let current = detailView("Adds manual refresh.", { diff: sampleDiff });
    const act = vi.fn(async (_command: CodeProjectPullRequestActionCommand) => ({
      status: "done" as const,
    }));
    renderPage({
      load: async () => current,
      refresh: async () => current,
      act,
      loadActionContext: actionContext,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.type(within(notes).getByLabelText("Note"), "Why 42?");

    // A push lands while the comment is still open: line 12 still exists, but
    // it is no longer the line the person read.
    current = detailView("Adds manual refresh.", {
      diff: `${sampleDiff}\n+const extra = 7;`,
      headSha: "7".repeat(40),
    });
    await refreshDetail(user);
    await screen.findByRole("button", { name: "Comment on src/refresh.ts modified line 13" });
    await user.click(within(notes).getByRole("button", { name: "Comment on GitHub" }));

    await user.click(screen.getByRole("tab", { name: "Timeline" }));
    const review = await screen.findByRole("form", { name: "Review this pull request" });
    expect(within(review).getByText(/Outdated, not sent/)).toBeVisible();
    expect(within(review).queryByText("1 line comment for GitHub")).not.toBeInTheDocument();
    expect(
      within(review).queryByRole("button", { name: "Submit review comments" }),
    ).not.toBeInTheDocument();
  });

  it("protects review notes and unsaved line editor text before they reach session storage", async () => {
    const user = userEvent.setup();
    const view = detailView("Adds manual refresh.", { diff: sampleDiff });
    renderPage({
      load: async () => view,
      refresh: async () => view,
      act: vi.fn(),
      loadActionContext: actionContext,
    });
    await user.click(await screen.findByRole("tab", { name: "Timeline" }));
    const review = await screen.findByRole("form", { name: "Review this pull request" });
    const note = within(review).getByLabelText("Review");
    await user.type(note, "Looks close.");
    expect(hasLiveComposerDrafts()).toBe(true);
    await user.clear(note);
    expect(hasLiveComposerDrafts()).toBe(false);
    await user.click(screen.getByRole("tab", { name: /Changes/ }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    const line = within(screen.getByRole("region", { name: "Line notes" })).getByLabelText("Note");
    await user.type(line, "Why 42?");
    expect(hasLiveComposerDrafts()).toBe(true);
    await user.clear(line);
    expect(hasLiveComposerDrafts()).toBe(false);
  });

  it("keeps a line comment and review note written while the review was being sent", async () => {
    const user = userEvent.setup();
    const view = detailView("Adds manual refresh.", { diff: sampleDiff });
    let finish: (outcome: { readonly status: "done" }) => void = () => undefined;
    const act = vi.fn(
      (_command: CodeProjectPullRequestActionCommand) =>
        new Promise<{ readonly status: "done" }>((resolve) => {
          finish = resolve;
        }),
    );
    renderPage({
      load: async () => view,
      refresh: async () => view,
      act,
      loadActionContext: actionContext,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    await user.type(within(notes).getByLabelText("Note"), "Why 42?");
    await user.click(within(notes).getByRole("button", { name: "Comment on GitHub" }));
    await user.click(screen.getByRole("tab", { name: "Timeline" }));
    const review = await screen.findByRole("form", { name: "Review this pull request" });
    await user.type(within(review).getByLabelText("Review"), "Looks close.");
    await user.click(within(review).getByRole("button", { name: "Submit review comments" }));
    await waitFor(() => expect(act).toHaveBeenCalledTimes(1));

    // While the review is on its way, the person keeps going.
    await user.type(within(review).getByLabelText("Review"), " One more pass.");
    await user.click(screen.getByRole("tab", { name: /Changes/ }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts original line 11" }),
    );
    await user.type(within(notes).getByLabelText("Note"), "Keep oldValue named.");
    await user.click(within(notes).getByRole("button", { name: "Comment on GitHub" }));
    finish({ status: "done" });

    await user.click(screen.getByRole("tab", { name: "Timeline" }));
    expect(await screen.findByText("Submitted your review comments.")).toBeVisible();
    expect(act.mock.calls[0]?.[0]).toMatchObject({
      kind: "review-comment",
      body: "Looks close.",
      comments: [{ body: "Why 42?" }],
    });
    expect(within(review).getByText("1 line comment for GitHub")).toBeVisible();
    expect(within(review).getByText(/Keep oldValue named\./)).toBeVisible();
    expect(within(review).queryByText(/Why 42\?/)).not.toBeInTheDocument();
    expect(within(review).getByLabelText("Review")).toHaveValue("Looks close. One more pass.");
  });

  it("a line note sent to a linked thread still posts nothing to GitHub", async () => {
    const user = userEvent.setup();
    const view = detailView("Adds manual refresh.", {
      diff: sampleDiff,
      linkedThreads: [linkedThreadOne],
    });
    const onSendLineNotes = vi.fn(async () => ({ status: "sent" as const }));
    const act = vi.fn(async (_command: CodeProjectPullRequestActionCommand) => ({
      status: "done" as const,
    }));
    renderPage({
      load: async () => view,
      refresh: async () => view,
      onSendLineNotes,
      act,
      loadActionContext: actionContext,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.type(within(notes).getByLabelText("Note"), "Why 42?");
    await user.click(within(notes).getByRole("button", { name: "Add note" }));
    await user.click(within(notes).getByRole("button", { name: "Send 1 note" }));

    await waitFor(() => expect(onSendLineNotes).toHaveBeenCalledTimes(1));
    expect(act).not.toHaveBeenCalled();
  });

  it("with no linked thread the notes stay and Send notes says to link a thread", async () => {
    const user = userEvent.setup();
    const view = detailView("Adds manual refresh.", {
      diff: sampleDiff,
      linkedThreads: [],
    });
    const onSendLineNotes = vi.fn(async () => ({ status: "sent" as const }));
    renderPage({
      load: async () => view,
      refresh: async () => view,
      onSendLineNotes,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.type(within(notes).getByLabelText("Note"), "Check edge case");
    await user.click(within(notes).getByRole("button", { name: "Add note" }));

    expect(within(notes).getByText("Check edge case")).toBeVisible();
    expect(within(notes).getByRole("button", { name: "Send 1 note" })).toBeDisabled();
    expect(within(notes).getByText("Link a thread to send notes")).toBeVisible();
    expect(onSendLineNotes).not.toHaveBeenCalled();
  });

  it("a refused send keeps the notes", async () => {
    const user = userEvent.setup();
    const view = detailView("Adds manual refresh.", {
      diff: sampleDiff,
      linkedThreads: [linkedThreadOne],
    });
    const onSendLineNotes = vi.fn(async () => ({
      status: "refused" as const,
      message: "A turn is already running on this thread.",
    }));
    renderPage({
      load: async () => view,
      refresh: async () => view,
      onSendLineNotes,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.type(within(notes).getByLabelText("Note"), "Keep this note");
    await user.click(within(notes).getByRole("button", { name: "Add note" }));
    await user.click(within(notes).getByRole("button", { name: "Send 1 note" }));

    expect(
      await within(notes).findByText(
        "A turn is already running on this thread. Your notes are kept.",
      ),
    ).toBeVisible();
    expect(within(notes).getByText("Keep this note")).toBeVisible();
    expect(within(notes).getByRole("button", { name: "Send 1 note" })).toBeEnabled();
  });

  it("posts nothing to GitHub when notes are sent", async () => {
    const user = userEvent.setup();
    const view = detailView("Adds manual refresh.", {
      diff: sampleDiff,
      linkedThreads: [linkedThreadOne],
    });
    const act = vi.fn(async (_command: CodeProjectPullRequestActionCommand) => ({
      status: "done" as const,
    }));
    const onSendLineNotes = vi.fn(async () => ({ status: "sent" as const }));
    renderPage({
      load: async () => view,
      refresh: async () => view,
      act,
      loadActionContext: actionContext,
      onSendLineNotes,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.type(within(notes).getByLabelText("Note"), "Local thread only");
    await user.click(within(notes).getByRole("button", { name: "Add note" }));
    await user.click(within(notes).getByRole("button", { name: "Send 1 note" }));

    await waitFor(() => expect(onSendLineNotes).toHaveBeenCalledTimes(1));
    expect(act).not.toHaveBeenCalled();
  });

  it("notes go to the first linked thread unless the person picks another", async () => {
    const user = userEvent.setup();
    const view = detailView("Adds manual refresh.", {
      diff: sampleDiff,
      linkedThreads: [linkedThreadOne, linkedThreadTwo],
    });
    const onSendLineNotes = vi.fn(
      async (_threadId: ThreadId, _message: string, _source: CodePullRequestLineNotesSource) => ({
        status: "sent" as const,
      }),
    );
    renderPage({
      load: async () => view,
      refresh: async () => view,
      onSendLineNotes,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.type(within(notes).getByLabelText("Note"), "First thread note");
    await user.click(within(notes).getByRole("button", { name: "Add note" }));
    await user.click(within(notes).getByRole("button", { name: "Send 1 note" }));
    await waitFor(() => expect(onSendLineNotes).toHaveBeenCalledTimes(1));
    expect(onSendLineNotes.mock.calls[0]?.[0]).toBe(linkedThreadOne.threadId);

    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 11" }),
    );
    await user.type(within(notes).getByLabelText("Note"), "Second thread note");
    await user.click(within(notes).getByRole("button", { name: "Add note" }));
    await user.click(within(notes).getByRole("combobox", { name: "Send notes to thread" }));
    await user.click(await screen.findByRole("option", { name: "Follow-up polish" }));
    await user.click(within(notes).getByRole("button", { name: "Send 1 note" }));

    await waitFor(() => expect(onSendLineNotes).toHaveBeenCalledTimes(2));
    expect(onSendLineNotes.mock.calls[1]?.[0]).toBe(linkedThreadTwo.threadId);
  });

  it("preserves mode-change metadata in the pull request diff without claiming a changed binary has no content changes", async () => {
    const user = userEvent.setup();
    const modeDiff = [
      "diff --git a/scripts/check.sh b/scripts/check.sh",
      "old mode 100644",
      "new mode 100755",
      "diff --git a/assets/logo.png b/assets/logo.png",
      "old mode 100644",
      "new mode 100755",
      "index 1111111..2222222",
      "Binary files a/assets/logo.png and b/assets/logo.png differ",
      "diff --git a/scripts/run.sh b/scripts/run.sh",
      "old mode 100755",
      "new mode 100644",
      "--- a/scripts/run.sh",
      "+++ b/scripts/run.sh",
      "@@ -1 +1 @@",
      "-echo old",
      "+echo new",
    ].join("\n");
    const view = detailView("Adds executable script.", {
      diff: modeDiff,
      linkedThreads: [linkedThreadOne],
    });
    renderPage({
      load: async () => view,
      refresh: async () => view,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    const modeOnlyFile = screen.getByRole("region", { name: "scripts/check.sh" });
    expect(within(modeOnlyFile).getByText("Made executable")).toBeVisible();
    expect(
      within(modeOnlyFile).getByText(
        "File mode changed from 100644 to 100755 with no content changes.",
      ),
    ).toBeVisible();

    const binaryModeFile = screen.getByRole("region", { name: "assets/logo.png" });
    expect(within(binaryModeFile).getByText("Made executable")).toBeVisible();
    expect(
      within(binaryModeFile).getByText(
        "This file changed without a textual diff, so there is nothing to compare.",
      ),
    ).toBeVisible();
    expect(within(binaryModeFile).queryByText(/no content changes/i)).toBeNull();

    const textModeFile = screen.getByRole("region", { name: "scripts/run.sh" });
    expect(within(textModeFile).getByText("No longer executable")).toBeVisible();
    expect(
      within(textModeFile).getByRole("button", {
        name: "Comment on scripts/run.sh modified line 1",
      }),
    ).toBeVisible();
  });

  it("keeps pending line notes when refreshing returns an empty diff", async () => {
    const user = userEvent.setup();
    let current = detailView("Adds manual refresh.", {
      diff: sampleDiff,
      linkedThreads: [linkedThreadOne],
    });
    renderPage({
      load: async () => current,
      refresh: async () => current,
      onSendLineNotes: async () => ({ status: "sent" as const }),
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.type(within(notes).getByLabelText("Note"), "Survives empty refresh");
    await user.click(within(notes).getByRole("button", { name: "Add note" }));
    expect(within(notes).getByText("Survives empty refresh")).toBeVisible();

    current = detailView("Adds manual refresh.", {
      diff: "",
      linkedThreads: [linkedThreadOne],
    });
    await refreshDetail(user);

    expect(await screen.findByText("No diff observed.")).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Line notes" })).getByText(
        "Survives empty refresh",
      ),
    ).toBeVisible();
  });

  it("anchors pull request line notes to decoded UTF-8 paths when git quotes the diff header", async () => {
    const user = userEvent.setup();
    const sendNotes = vi.fn(async (_threadId: string, _message: string) => ({
      status: "sent" as const,
    }));
    const quotedDiff = [
      'diff --git "a/caf\\303\\251.txt" "b/caf\\303\\251.txt"',
      '--- "a/caf\\303\\251.txt"',
      '+++ "b/caf\\303\\251.txt"',
      "@@ -1 +1 @@",
      "-old line",
      "+new line",
    ].join("\n");
    const view = detailView("Updates café copy.", {
      diff: quotedDiff,
      linkedThreads: [linkedThreadOne],
    });
    renderPage({
      load: async () => view,
      refresh: async () => view,
      onSendLineNotes: sendNotes,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    await user.click(screen.getByRole("button", { name: "Comment on café.txt modified line 1" }));
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.type(within(notes).getByLabelText("Note"), "Check accent");
    await user.click(within(notes).getByRole("button", { name: "Add note" }));
    await user.click(within(notes).getByRole("button", { name: "Send 1 note" }));

    expect(sendNotes).toHaveBeenCalledTimes(1);
    expect(sendNotes.mock.calls[0]?.[1]).toContain("café.txt, new line 1");
  });
});

describe("a pull request that is a layer of a stack", () => {
  const layer = (number: number, headBranch: string, baseBranch: string) => ({
    projectId: query.projectId,
    projectName: "Octant",
    repositoryOwner: "octant",
    repositoryName: "octant",
    number,
    title: `Layer ${String(number)}`,
    draft: false,
    state: "open",
    mergeability: "mergeable",
    author: "octocat",
    headBranch,
    baseBranch,
    updatedAt: "2026-08-22T07:00:00.000Z",
    checks: "passing",
    review: "approved",
    linkedThreads: [],
  });
  const snapshot = (extraRows: ReadonlyArray<Readonly<Record<string, unknown>>> = []) =>
    decodeCodeProjectPullRequestView({
      version: 1,
      query: { version: 1 },
      projects: [],
      rows: [layer(13, "c", "b"), layer(12, "b", "a"), layer(11, "a", "main"), ...extraRows],
      repositoriesTruncated: false,
      pullRequestsTruncated: false,
      freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-08-22T08:00:00.000Z" },
      generatedAt: "2026-08-22T08:00:00.000Z",
    });
  const branches: Readonly<Record<number, readonly [string, string]>> = {
    11: ["a", "main"],
    12: ["b", "a"],
    13: ["c", "b"],
  };
  function layerDetail(number: number, overrides: Readonly<Record<string, unknown>> = {}) {
    const view = detailView();
    const [headBranch, baseBranch] = branches[number] ?? ["x", "main"];
    return decodeCodeProjectPullRequestDetailView({
      ...view,
      query: { ...query, number },
      detail: {
        ...view.detail,
        number,
        title: `Layer ${String(number)}`,
        url: `https://github.com/octant/octant/pull/${String(number)}`,
        headBranch,
        baseBranch,
        headSha: String(number).repeat(20),
        ...overrides,
      },
    });
  }

  function renderLayer(
    number: number,
    options: {
      readonly outcome?: CodeProjectPullRequestStackMergeOutcome;
      readonly details?: Readonly<Record<number, Readonly<Record<string, unknown>>>>;
      readonly layout?: "dock" | "page";
      readonly truncated?: boolean;
      readonly rebaseOutcome?: CodeProjectPullRequestStackRebaseOutcome;
      readonly extraRows?: ReadonlyArray<Readonly<Record<string, unknown>>>;
    } = {},
  ) {
    const details = options.details ?? {};
    const refresh = vi.fn(async (command: { readonly number: number }) =>
      layerDetail(command.number, details[command.number]),
    );
    const mergeStack = vi.fn(async (_command: CodeProjectPullRequestStackMergeCommand) => {
      return options.outcome ?? { status: "merged" as const, merged: [11, 12, 13] };
    });
    const loadPullRequests = vi.fn(async () => ({
      ...snapshot(options.extraRows),
      pullRequestsTruncated: options.truncated === true,
    }));
    const rebaseStack = vi.fn(
      async (_command: CodeProjectPullRequestStackRebaseCommand) =>
        options.rebaseOutcome ?? { status: "up-to-date" as const },
    );
    render(
      <DockProjectPullRequestReviewTool
        layout={options.layout ?? "page"}
        load={async () => layerDetail(number)}
        loadPullRequests={loadPullRequests}
        mergeStack={mergeStack}
        onMerge={async () => ({ status: "unavailable", reason: "unavailable" })}
        query={{ ...query, number }}
        rebaseStack={rebaseStack}
        refresh={refresh}
      />,
    );
    return { loadPullRequests, mergeStack, rebaseStack };
  }

  it("lists the layers bottom first, marks this one, and points to the bottom to merge them", async () => {
    renderLayer(12);
    const stack = await screen.findByRole("region", { name: "Stack" });
    const layers = within(stack).getAllByRole("listitem");
    expect(layers.map((item) => item.textContent)).toEqual([
      "#11Layer 11",
      "#12Layer 12",
      "#13Layer 13",
    ]);
    expect(layers.map((item) => item.getAttribute("aria-current"))).toEqual([null, "true", null]);
    expect(within(stack).getByText("Merge the stack from its bottom, #11.")).toBeVisible();
    expect(within(stack).queryByRole("button", { name: "Merge stack" })).toBeNull();
  });

  it.each(["page", "dock"] as const)(
    "merges the stack only after its heads and branch are confirmed (%s)",
    async (layout) => {
      const user = userEvent.setup();
      const { mergeStack } = renderLayer(11, { layout });
      await user.click(await screen.findByRole("button", { name: "Merge stack" }));

      const confirmation = await screen.findByRole("region", { name: "Confirm stack merge" });
      expect(confirmation).toHaveTextContent("Merge 3 pull requests into main?");
      expect(confirmation).toHaveTextContent("#12 1212121");
      expect(within(confirmation).getByRole("button", { name: "Cancel" })).toHaveFocus();
      expect(mergeStack).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Confirm stack merge" }));
      expect(mergeStack).toHaveBeenCalledWith({
        projectId: query.projectId,
        repositoryOwner: "octant",
        repositoryName: "octant",
        method: "squash",
        confirmed: true,
        baseBranch: "main",
        items: [11, 12, 13].map((number) => ({ number, headSha: String(number).repeat(20) })),
      });
      expect(await screen.findByText(/^Merged #11, #12 and #13\./)).toHaveFocus();
    },
  );

  it("rebases the whole stack from any layer, conflicts included, only after its heads are confirmed", async () => {
    const user = userEvent.setup();
    const { rebaseStack, mergeStack } = renderLayer(12, {
      details: { 13: { mergeability: "conflicting" } },
      rebaseOutcome: {
        status: "rebased",
        layers: [11, 12, 13].map((number) => ({
          number,
          oldHead: String(number).repeat(20),
          newHead: String(number + 1).repeat(20),
        })),
        divergedBranches: ["b"],
      },
    });
    await user.click(await screen.findByRole("button", { name: "Rebase stack" }));

    const confirmation = await screen.findByRole("region", { name: "Confirm stack rebase" });
    expect(confirmation).toHaveTextContent("Rebase 3 pull requests onto main?");
    expect(confirmation).toHaveTextContent("#13 1313131");
    expect(rebaseStack).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Confirm stack rebase" }));
    expect(rebaseStack).toHaveBeenCalledWith({
      projectId: query.projectId,
      repositoryOwner: "octant",
      repositoryName: "octant",
      confirmed: true,
      baseBranch: "main",
      items: [11, 12, 13].map((number) => ({ number, headSha: String(number).repeat(20) })),
    });
    expect(mergeStack).not.toHaveBeenCalled();
    expect(
      await screen.findByText(
        "Rebased and pushed #11, #12 and #13. A thread checkout on b still has the old commits; reset it to the pushed head or rebase it onto that head.",
      ),
    ).toHaveFocus();
  });

  it("names a pull request from a fork based on a layer, which the rebase moves under it", async () => {
    const user = userEvent.setup();
    renderLayer(12, {
      extraRows: [{ ...layer(14, "fix", "a"), crossRepository: true }],
      rebaseOutcome: {
        status: "push-refused",
        moved: [11],
        unconfirmed: [12],
      },
    });
    await user.click(await screen.findByRole("button", { name: "Rebase stack" }));
    const confirmation = await screen.findByRole("region", { name: "Confirm stack rebase" });
    expect(confirmation).toHaveTextContent(
      "Also based on a layer, and not rebased: #14 on a. Their base branch moves under them.",
    );

    await user.click(screen.getByRole("button", { name: "Confirm stack rebase" }));
    expect(
      await screen.findByText(
        "Pushed #11, then the push stopped: the remote refused the rest, or a branch moved meanwhile. Check each layer before rebasing again. Whether #12 moved could not be read; check it on GitHub before rebasing again.",
      ),
    ).toHaveFocus();
  });

  it.each([
    ["Merge stack", "Confirm stack merge"],
    ["Rebase stack", "Confirm stack rebase"],
  ])("returns focus to %s without a write when canceled", async (button, confirmation) => {
    const user = userEvent.setup();
    const { mergeStack, rebaseStack } = renderLayer(11);
    const opener = await screen.findByRole("button", { name: button });
    await user.click(opener);
    await screen.findByRole("region", { name: confirmation });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: confirmation })).toBeNull();
    expect(opener).toHaveFocus();
    expect(mergeStack).not.toHaveBeenCalled();
    expect(rebaseStack).not.toHaveBeenCalled();
  });

  it.each([
    ["a draft", { 13: { pullRequestState: "draft" } }, "#13 is a draft."],
    ["a conflict", { 12: { mergeability: "conflicting" } }, "#12 has merge conflicts."],
    ["a closed layer", { 12: { pullRequestState: "closed" } }, "#12 is no longer open."],
    ["a stale reading", { 12: { freshness: "stale" } }, "#12 has no fresh GitHub observation."],
    ["a layer that moved", { 13: { baseBranch: "main" } }, "#13 is no longer based on #12."],
  ])("refuses to merge a stack with %s and says which layer", async (_name, details, reason) => {
    const user = userEvent.setup();
    const { mergeStack } = renderLayer(11, { details });
    await user.click(await screen.findByRole("button", { name: "Merge stack" }));
    expect(await screen.findByText(reason)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Confirm stack merge" })).toBeNull();
    expect(mergeStack).not.toHaveBeenCalled();
  });

  it("says what merged and why it stopped, even once the stack is no longer there", async () => {
    const user = userEvent.setup();
    const details: Record<number, Readonly<Record<string, unknown>>> = {};
    renderLayer(11, {
      details,
      outcome: {
        status: "stopped",
        merged: [11],
        stoppedAt: 12,
        retargetedTo: "main",
        outcome: { status: "refused", reason: "conflict" },
      },
    });
    await user.click(await screen.findByRole("button", { name: "Merge stack" }));
    const confirm = await screen.findByRole("button", { name: "Confirm stack merge" });
    details[11] = { pullRequestState: "merged" };
    await user.click(confirm);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Merged #11. Stopped at #12. Merge refused: GitHub reported a merge conflict. #12 is now based on main.",
    );
    await waitFor(() => expect(screen.queryByRole("region", { name: "Stack" })).toBeNull());
    expect(screen.getByRole("alert")).toBeVisible();
  });

  it("says a layer waits in a merge queue instead of saying it merged", async () => {
    const user = userEvent.setup();
    renderLayer(11, {
      outcome: {
        status: "stopped",
        merged: [],
        stoppedAt: 11,
        outcome: { status: "not-landed" },
      },
    });
    await user.click(await screen.findByRole("button", { name: "Merge stack" }));
    await user.click(await screen.findByRole("button", { name: "Confirm stack merge" }));
    const result = await screen.findByRole("alert");
    expect(result).toHaveTextContent(
      "GitHub accepted #11 but has not landed it yet, as with a merge queue.",
    );
    expect(result).not.toHaveTextContent("Merged");
  });

  it("warns that squashing can make the next layer conflict, and not for a merge commit", async () => {
    const user = userEvent.setup();
    renderLayer(11);
    await user.click(await screen.findByRole("button", { name: "Merge stack" }));
    const confirmation = await screen.findByRole("region", { name: "Confirm stack merge" });
    expect(confirmation).toHaveTextContent("A merge commit avoids that.");
    await user.click(screen.getByRole("button", { name: "Merge method" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Create merge commit" }));
    expect(confirmation).not.toHaveTextContent("A merge commit avoids that.");
  });

  it("says the stack may have more layers when the list was cut at its limit", async () => {
    renderLayer(12, { truncated: true });
    expect(
      await screen.findByText("The list is cut at its limit, so this stack may have more layers."),
    ).toBeVisible();
  });

  it.each(["page", "dock"] as const)(
    "says which branch a higher layer merges into before it is merged alone (%s)",
    async (layout) => {
      const user = userEvent.setup();
      renderLayer(12, { layout });
      await screen.findByRole("region", { name: "Stack" });
      await user.click(
        screen.getByRole("button", { name: layout === "page" ? "Squash and merge" : "Merge" }),
      );
      expect(screen.getByRole("region", { name: "Confirm pull-request merge" })).toHaveTextContent(
        "This merges into a, the branch of #11, not into main.",
      );
    },
  );

  it("shows no stack once a fresh reading says the layer is based on another branch", async () => {
    const { loadPullRequests } = renderLayer(12, { details: { 12: { baseBranch: "main" } } });
    await screen.findByRole("heading", { level: 1, name: "Layer 12" });
    await act(async () => void (await loadPullRequests.mock.results[0]?.value));
    expect(loadPullRequests).toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Stack" })).toBeNull();
  });

  it("submits a question from the floating ask bar through onOpenReviewThread", async () => {
    const user = userEvent.setup();
    const onOpenReviewThread = vi.fn();
    const { detail } = detailView();
    if (detail.state !== "observed") throw new Error("The sample detail is observed.");
    render(
      <ProjectPullRequestReviewPane
        detail={detail}
        freshness={{
          status: "fresh",
          lastSuccessfulRefreshAt: decodeUtcTimestamp("2026-08-22T08:00:00.000Z"),
        }}
        layout="page"
        linkedThreads={[]}
        onOpenReviewThread={onOpenReviewThread}
      />,
    );

    const input = screen.getByRole("textbox", { name: "Ask about this pull request" });
    await user.type(input, "Does this touch auth middleware?{Enter}");
    expect(onOpenReviewThread).toHaveBeenCalledWith(detail, "Does this touch auth middleware?");
    expect(input).toHaveValue("");
  });
});

describe("line comments on a GitLab merge request", () => {
  const gitlabQuery: CodeProjectPullRequestDetailQuery = {
    projectId: query.projectId,
    forge: "gitlab",
    repositoryOwner: "acme/platform",
    repositoryName: "app",
    number: 12,
  };
  const gitlabView = () =>
    decodeCodeProjectPullRequestDetailView({
      ...detailView("Reads merge requests.", { diff: sampleDiff }),
      query: gitlabQuery,
      detail: {
        ...detailView("Reads merge requests.", { diff: sampleDiff }).detail,
        url: "https://code.acme.io/acme/platform/app/-/merge_requests/12",
        baseRepository: "acme/platform/app",
        headRepository: "acme/platform/app",
      },
    });

  it("line comments on a GitLab merge request are sent as one review on the head the person read", async () => {
    const user = userEvent.setup();
    const view = gitlabView();
    const act = vi.fn(async (_command: CodeProjectPullRequestActionCommand) => ({
      status: "done" as const,
    }));
    renderPage({
      query: gitlabQuery,
      load: async () => view,
      refresh: async () => view,
      act,
      loadActionContext: actionContext,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    await user.type(within(notes).getByLabelText("Note"), "Why 42?");
    await user.click(within(notes).getByRole("button", { name: "Comment on GitLab" }));
    expect(
      within(notes).getByText(
        "Drafted for GitLab. Submit your review comments from the Timeline tab.",
      ),
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts original line 11" }),
    );
    await user.type(within(notes).getByLabelText("Note"), "Keep oldValue named.");
    await user.click(within(notes).getByRole("button", { name: "Comment on GitLab" }));
    expect(act).not.toHaveBeenCalled();

    await user.click(screen.getByRole("tab", { name: "Timeline" }));
    const review = await screen.findByRole("form", { name: "Review this merge request" });
    expect(within(review).getByText("2 line comments for GitLab")).toBeVisible();
    await user.click(within(review).getByRole("button", { name: "Submit review comments" }));

    await waitFor(() => expect(act).toHaveBeenCalledTimes(1));
    expect(act).toHaveBeenCalledWith({
      kind: "review-comment",
      ...gitlabQuery,
      headSha: "9".repeat(40),
      comments: [
        { path: "src/refresh.ts", side: "RIGHT", line: 12, body: "Why 42?" },
        { path: "src/refresh.ts", side: "LEFT", line: 11, body: "Keep oldValue named." },
      ],
    });
  });

  it("line notes on a GitLab merge request say they cannot go to a thread", async () => {
    const user = userEvent.setup();
    const view = gitlabView();
    renderPage({
      query: gitlabQuery,
      load: async () => view,
      refresh: async () => view,
      act: async () => ({ status: "done" as const }),
      loadActionContext: actionContext,
    });

    await user.click(await screen.findByRole("tab", { name: /Changes/ }));
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    expect(within(notes).getByText("Comment on GitLab drafts it for your review.")).toBeVisible();
    expect(within(notes).queryByText(/keeps it for a thread/)).toBeNull();

    await user.type(within(notes).getByLabelText("Note"), "Why 42?");
    await user.click(within(notes).getByRole("button", { name: "Add note" }));
    expect(
      within(notes).getByText("Line notes from a GitLab merge request are not available yet."),
    ).toBeVisible();
    expect(within(notes).queryByText(/Link a thread/)).toBeNull();
  });

  it("GitHub and GitLab line drafts with the same number do not share a draft", async () => {
    const user = userEvent.setup();
    const githubKey = pullRequestLineDraftsKey("acme/platform/app", 12);
    const githubDrafts = JSON.stringify([
      {
        id: "github-draft",
        headSha: "9".repeat(40),
        path: "src/refresh.ts",
        side: "RIGHT",
        line: 12,
        excerpt: "const answer = 42;",
        body: "Drafted for the GitHub pull request",
      },
    ]);
    globalThis.sessionStorage.setItem(githubKey, githubDrafts);
    const view = gitlabView();
    renderPage({
      query: gitlabQuery,
      load: async () => view,
      refresh: async () => view,
      act: async () => ({ status: "done" as const }),
      loadActionContext: actionContext,
    });

    await user.click(await screen.findByRole("tab", { name: "Timeline" }));
    const review = await screen.findByRole("form", { name: "Review this merge request" });
    expect(within(review).queryByText(/line comments? for/)).toBeNull();

    await user.click(screen.getByRole("tab", { name: /Changes/ }));
    const notes = screen.getByRole("region", { name: "Line notes" });
    await user.click(
      screen.getByRole("button", { name: "Comment on src/refresh.ts modified line 12" }),
    );
    await user.type(within(notes).getByLabelText("Note"), "Why 42?");
    await user.click(within(notes).getByRole("button", { name: "Comment on GitLab" }));
    expect(globalThis.sessionStorage.getItem(githubKey)).toBe(githubDrafts);
    globalThis.sessionStorage.removeItem(githubKey);
  });
});

describe("merging a GitLab merge request", () => {
  const gitlabQuery: CodeProjectPullRequestDetailQuery = {
    projectId: query.projectId,
    forge: "gitlab",
    repositoryOwner: "acme/platform",
    repositoryName: "app",
    number: 12,
  };
  const head = "9".repeat(40);
  type MergeOptions = NonNullable<CodeProjectPullRequestDetailObserved["mergeOptions"]>;
  const gitlabView = (
    mergeOptions?: MergeOptions,
    overrides: Partial<CodeProjectPullRequestDetailObserved> = {},
  ) =>
    decodeCodeProjectPullRequestDetailView({
      ...detailView("Reads merge requests."),
      query: gitlabQuery,
      detail: {
        ...detailView("Reads merge requests.").detail,
        url: "https://code.acme.io/acme/platform/app/-/merge_requests/12",
        baseRepository: "acme/platform/app",
        headRepository: "acme/platform/app",
        ...(mergeOptions === undefined ? {} : { mergeOptions }),
        ...overrides,
      },
    });
  const switchesView = (
    mergeWhenReady: CodeProjectPullRequestSwitchesView["mergeWhenReady"] = { status: "off" },
  ) =>
    decodeCodeProjectPullRequestSwitchesView({
      version: 1,
      target: gitlabQuery,
      mergeWhenReady,
      autoFix: { status: "off" },
      generatedAt: "2026-08-22T08:00:00.000Z",
    });

  function renderGitlab(
    mergeOptions: MergeOptions | undefined,
    extra: Partial<Parameters<typeof DockProjectPullRequestReviewTool>[0]> = {},
    overrides?: Partial<CodeProjectPullRequestDetailObserved>,
  ) {
    const view = gitlabView(mergeOptions, overrides);
    return render(
      <DockProjectPullRequestReviewTool
        layout="page"
        load={async () => view}
        query={gitlabQuery}
        refresh={async () => view}
        {...extra}
      />,
    );
  }

  it.each(["page", "dock"] as const)(
    "a required GitLab rebase stops for review on the %s even when the person chose squash",
    async (layout) => {
      const user = userEvent.setup();
      const onMerge = vi.fn(async () => ({ status: "refused", reason: "stale" }) as const);
      renderGitlab(
        { methods: ["merge", "squash"], viewerMayMerge: true, train: false, rebaseNeeded: true },
        { layout, onMerge, loadSwitches: async () => switchesView(), setMergeWhenReady: vi.fn() },
        { mergeability: "unknown" },
      );

      const merge = await screen.findByRole("button", {
        name: layout === "page" ? "Squash and merge" : "Merge",
      });
      expect(merge).toBeEnabled();
      if (layout === "page") expect(screen.getByText("GitLab requires a rebase")).toBeVisible();
      expect(await screen.findByRole("switch", { name: "Merge when ready" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await user.click(merge);
      const confirmation = screen.getByRole("region", { name: "Confirm merge request merge" });
      expect(confirmation).toHaveTextContent("9999999");
      expect(confirmation).toHaveTextContent(
        "If GitLab still requires a rebase, Octant rebases the branch and stops for review.",
      );
      await user.click(within(confirmation).getByRole("button", { name: "Merge !12" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Review the new head, then merge again.",
      );
      expect(onMerge).toHaveBeenCalledTimes(1);
      expect(onMerge).toHaveBeenCalledWith("squash", head);
    },
  );

  it.each([
    ["while GitLab is still checking", {}, {}],
    ["when a fork needs a rebase", { rebaseNeeded: true }, { headRepository: "" }],
    ["when a train reports a required rebase", { rebaseNeeded: true, train: true }, {}],
    ["when a required rebase is stale", { rebaseNeeded: true }, { freshness: "stale" }],
    ["when a required rebase is ambiguous", { rebaseNeeded: true }, { ambiguous: true }],
    ["when GitLab reports conflicts", { rebaseNeeded: true }, { mergeability: "conflicting" }],
  ] as const)("leaves Merge disabled %s", async (_, options, detail) => {
    renderGitlab(
      { methods: ["merge"], viewerMayMerge: true, train: false, ...options },
      { onMerge: vi.fn() },
      { mergeability: "unknown", ...detail },
    );
    expect(await screen.findByRole("button", { name: "Create merge commit" })).toBeDisabled();
  });

  it("a GitLab merge request offers only the methods its project allows", async () => {
    const user = userEvent.setup();
    const onMerge = vi.fn(async () => ({ status: "unavailable", reason: "unavailable" }) as const);
    renderGitlab({ methods: ["merge"], viewerMayMerge: true, train: false }, { onMerge });

    await user.click(await screen.findByRole("button", { name: "Merge method" }));
    expect((await screen.findAllByRole("menuitemradio")).map((item) => item.textContent)).toEqual([
      "Create merge commit",
    ]);
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Create merge commit" }));
    const confirmation = screen.getByRole("region", { name: "Confirm merge request merge" });
    expect(confirmation).toHaveTextContent("Create merge commit · !12");
    await user.click(within(confirmation).getByRole("button", { name: "Merge !12" }));
    expect(onMerge).toHaveBeenCalledWith("merge", head);
  });

  it("an action the viewer may not take is hidden, while the adapter still declares it", async () => {
    const loadSwitches = vi.fn(async () => switchesView());
    renderGitlab(
      { methods: ["merge", "squash"], viewerMayMerge: false, autoMerge: false, train: false },
      {
        onMerge: vi.fn(),
        loadSwitches,
        setMergeWhenReady: vi.fn(),
        mergeStack: vi.fn(),
      },
    );
    expect(await screen.findByText("Reads merge requests.")).toBeVisible();
    await waitFor(() => expect(loadSwitches).toHaveBeenCalledWith(gitlabQuery));
    expect(
      screen.queryByRole("button", {
        name: /^(Create merge commit|Squash and merge|Rebase and merge)$/,
      }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Merge method" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Merge when ready" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Auto-fix" })).toBeNull();
    // The note stands where the guide would, not above the merge status.
    expect(screen.queryByRole("note")).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "Guide" }));
    expect(screen.getByRole("note")).toHaveTextContent(
      "The reviewer and the Guide do not run on GitLab.",
    );
  });

  it("opens the merge request on its own GitLab from the shared menu", async () => {
    const user = userEvent.setup();
    const openExternal = vi.fn();
    const view = gitlabView(undefined);
    if (view.detail.state !== "observed") throw new Error("expected observed detail");
    render(
      <PullRequestActionsContext.Provider value={menuActions()}>
        <MarkdownLinkActionsContext.Provider value={{ openExternal }}>
          <DockProjectPullRequestReviewTool
            layout="page"
            load={async () => view}
            query={gitlabQuery}
            refresh={async () => view}
          />
        </MarkdownLinkActionsContext.Provider>
      </PullRequestActionsContext.Provider>,
    );
    await user.click(await screen.findByRole("button", { name: "More merge request actions" }));
    expect(await menuWords()).toEqual(["Open on GitLab", "Refresh"]);
    await user.click(screen.getByRole("menuitem", { name: "Open on GitLab" }));
    expect(openExternal).toHaveBeenCalledWith(view.detail.url);
  });

  it("the author may turn off Merge when ready without merge rights", async () => {
    const user = userEvent.setup();
    const setMergeWhenReady = vi.fn(async () => ({
      status: "applied" as const,
      view: switchesView(),
    }));
    renderGitlab(
      {
        methods: ["merge"],
        viewerMayMerge: false,
        autoMerge: true,
        train: false,
        rebaseNeeded: true,
      },
      {
        onMerge: vi.fn(),
        loadSwitches: async () =>
          switchesView({
            status: "on",
            method: "merge",
            enabledAt: decodeUtcTimestamp("2026-08-22T07:00:00.000Z"),
            waitingOn: [],
          }),
        setMergeWhenReady,
      },
      { mergeability: "unknown" },
    );
    const merging = await screen.findByRole("switch", { name: "Merge when ready" });
    expect(merging).toBeChecked();
    expect(screen.getByText("On. GitLab merges it once its pipeline passes.")).toBeVisible();
    await user.click(merging);
    expect(setMergeWhenReady).toHaveBeenCalledWith({ kind: "disable", target: gitlabQuery });
    // Without merge rights the author can cancel, but cannot turn it back on.
    await waitFor(() =>
      expect(screen.queryByRole("switch", { name: "Merge when ready" })).toBeNull(),
    );
    expect(
      screen.queryByRole("button", {
        name: /^(Create merge commit|Squash and merge|Rebase and merge)$/,
      }),
    ).toBeNull();
  });

  it("keeps Merge when ready on and offers a next step if GitLab refuses cancellation", async () => {
    const user = userEvent.setup();
    renderGitlab(
      { methods: ["merge"], viewerMayMerge: false, autoMerge: true },
      {
        loadSwitches: async () => switchesView(),
        setMergeWhenReady: async () => ({ status: "refused", reason: "failed" }),
      },
    );
    const merging = await screen.findByRole("switch", { name: "Merge when ready" });
    await user.click(merging);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "GitLab couldn't update Merge when ready. Refresh to check its status.",
    );
    expect(merging).toBeChecked();
  });

  it("allows cancellation when a newer detail finds auto-merge back on after GitLab turned it off", async () => {
    const user = userEvent.setup();
    const options: MergeOptions = { methods: ["merge"], viewerMayMerge: true, autoMerge: true };
    const earlier = gitlabView(options);
    const later = decodeCodeProjectPullRequestDetailView({
      ...earlier,
      freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-08-22T10:00:00.000Z" },
      generatedAt: "2026-08-22T10:00:00.000Z",
    });
    const setMergeWhenReady = vi.fn(async () => ({
      status: "applied" as const,
      view: switchesView(),
    }));
    renderGitlab(options, {
      refresh: vi.fn(async () => later).mockResolvedValueOnce(earlier),
      loadSwitches: async () =>
        switchesView({
          status: "turned-off-by-forge",
          observedAt: decodeUtcTimestamp("2026-08-22T09:00:00.000Z"),
        }),
      setMergeWhenReady,
    });
    const merging = await screen.findByRole("switch", { name: "Merge when ready" });
    expect(merging).not.toBeChecked();
    expect(screen.getByText("GitLab turned off Merge when ready for !12.")).toBeVisible();
    await refreshDetail(user);
    await waitFor(() => expect(merging).toBeChecked());
    expect(screen.getByText("On. GitLab merges it once its pipeline passes.")).toBeVisible();
    await user.click(merging);
    expect(setMergeWhenReady).toHaveBeenCalledWith({ kind: "disable", target: gitlabQuery });
    await waitFor(() => expect(merging).not.toBeChecked());
  });

  it("shows a confirmed cancellation until a fresh read finds auto-merge back on in GitLab", async () => {
    const user = userEvent.setup();
    const options: MergeOptions = {
      methods: ["merge"],
      viewerMayMerge: true,
      autoMerge: true,
      train: false,
    };
    renderGitlab(options, {
      refresh: async () => gitlabView(options),
      loadSwitches: async () => switchesView(),
      setMergeWhenReady: async () => ({ status: "applied", view: switchesView() }),
    });
    const merging = await screen.findByRole("switch", { name: "Merge when ready" });
    expect(merging).toBeChecked();
    await user.click(merging);
    await waitFor(() => expect(merging).not.toBeChecked());
    await refreshDetail(user);
    await waitFor(() => expect(merging).toBeChecked());
  });

  it("turns Merge when ready on for the head and method the person saw, and says when GitLab turned it off", async () => {
    const user = userEvent.setup();
    const setMergeWhenReady = vi.fn(async () => ({
      status: "applied" as const,
      view: switchesView({
        status: "turned-off-by-forge",
        observedAt: decodeUtcTimestamp("2026-08-22T09:00:00.000Z"),
      }),
    }));
    renderGitlab(
      { methods: ["merge", "squash"], viewerMayMerge: true, autoMerge: false, train: false },
      { onMerge: vi.fn(), loadSwitches: async () => switchesView(), setMergeWhenReady },
    );
    await user.click(await screen.findByRole("switch", { name: "Merge when ready" }));
    const confirmation = screen.getByRole("region", { name: "Confirm Merge when ready" });
    expect(confirmation).toHaveTextContent("Merge merge request !12 when ready?");
    expect(confirmation).toHaveTextContent(
      "GitLab merges the head you reviewed (9999999) once its pipeline passes, using squash and merge. A new push turns it off.",
    );
    await user.click(within(confirmation).getByRole("button", { name: "Merge when ready" }));
    expect(setMergeWhenReady).toHaveBeenCalledWith({
      kind: "enable",
      target: gitlabQuery,
      headSha: head,
      method: "squash",
      confirmed: true,
    });
    expect(await screen.findByText("GitLab turned off Merge when ready for !12.")).toBeVisible();
  });

  it("a queued merge says the train holds it", async () => {
    const user = userEvent.setup();
    renderGitlab(
      { methods: ["merge"], viewerMayMerge: true, train: true },
      { onMerge: async () => ({ status: "queued", number: 12 }) as const },
    );
    await user.click(await screen.findByRole("button", { name: "Create merge commit" }));
    await user.click(screen.getByRole("button", { name: "Merge !12" }));
    expect(
      await screen.findByText(
        "GitLab added !12 to its merge train. It lands when the train reaches it.",
      ),
    ).toHaveAttribute("role", "status");
  });

  it("a rebased merge asks the person to review the new head", async () => {
    const user = userEvent.setup();
    renderGitlab(
      { methods: ["rebase"], viewerMayMerge: true, train: false },
      { onMerge: async () => ({ status: "refused", reason: "stale" }) as const },
    );
    await user.click(await screen.findByRole("button", { name: "Rebase and merge" }));
    await user.click(screen.getByRole("button", { name: "Merge !12" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Nothing merged: !12 has a new head, pushed since this review or rebased by Octant. Review the new head, then merge again.",
    );
  });

  it("a GitLab merge request whose merge options were not read offers no merge", async () => {
    renderGitlab(undefined, { onMerge: vi.fn() });
    expect(await screen.findByText("Reads merge requests.")).toBeVisible();
    expect(
      screen.queryByRole("button", {
        name: /^(Create merge commit|Squash and merge|Rebase and merge)$/,
      }),
    ).toBeNull();
  });

  it("a GitLab stack held by a train names the merge request with !", async () => {
    const user = userEvent.setup();
    const layerRow = (number: number, headBranch: string, baseBranch: string) => ({
      projectId: query.projectId,
      projectName: "App",
      forge: "gitlab",
      repositoryOwner: "acme/platform",
      repositoryName: "app",
      number,
      title: `Layer ${String(number)}`,
      draft: false,
      state: "open",
      mergeability: "mergeable",
      author: "grace",
      headBranch,
      baseBranch,
      updatedAt: "2026-08-22T07:00:00.000Z",
      checks: "passing",
      review: "approved",
      linkedThreads: [],
    });
    const layerView = (number: number, headBranch: string, baseBranch: string) => {
      const view = gitlabView({ methods: ["merge"], viewerMayMerge: true, train: true });
      return decodeCodeProjectPullRequestDetailView({
        ...view,
        query: { ...gitlabQuery, number },
        detail: {
          ...view.detail,
          number,
          url: `https://code.acme.io/acme/platform/app/-/merge_requests/${String(number)}`,
          headBranch,
          baseBranch,
          headSha: String(number).repeat(20),
        },
      });
    };
    const branches: Readonly<Record<number, readonly [string, string]>> = {
      11: ["a", "main"],
      12: ["b", "a"],
    };
    const refresh = vi.fn(async (command: { readonly number: number }) => {
      const [headBranch, baseBranch] = branches[command.number] ?? ["x", "main"];
      return layerView(command.number, headBranch, baseBranch);
    });
    const mergeStack = vi.fn(
      async (_command: CodeProjectPullRequestStackMergeCommand) =>
        ({
          status: "stopped",
          merged: [],
          stoppedAt: 11,
          outcome: { status: "not-landed" },
        }) as const,
    );
    render(
      <DockProjectPullRequestReviewTool
        layout="page"
        load={async () => layerView(11, "a", "main")}
        loadPullRequests={async (request) =>
          decodeCodeProjectPullRequestView({
            version: 1,
            query: request,
            projects: [],
            rows: request.forges?.includes("gitlab")
              ? [layerRow(12, "b", "a"), layerRow(11, "a", "main")]
              : [],
            repositoriesTruncated: false,
            pullRequestsTruncated: false,
            freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-08-22T08:00:00.000Z" },
            generatedAt: "2026-08-22T08:00:00.000Z",
          })
        }
        mergeStack={mergeStack}
        onMerge={vi.fn()}
        query={{ ...gitlabQuery, number: 11 }}
        rebaseStack={vi.fn()}
        refresh={refresh}
      />,
    );
    const stack = await screen.findByRole("region", { name: "Stack" });
    expect(
      within(stack)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["!11Layer 11", "!12Layer 12"]);
    expect(within(stack).queryByRole("button", { name: "Rebase stack" })).toBeNull();
    await user.click(within(stack).getByRole("button", { name: "Merge stack" }));
    const confirmation = await screen.findByRole("region", { name: "Confirm stack merge" });
    expect(confirmation).toHaveTextContent("Merge 2 merge requests into main?");
    expect(confirmation).toHaveTextContent("!12 1212121");
    expect(refresh).toHaveBeenCalledWith({ ...gitlabQuery, number: 12 });
    await user.click(within(confirmation).getByRole("button", { name: "Confirm stack merge" }));
    expect(mergeStack).toHaveBeenCalledWith({
      projectId: query.projectId,
      forge: "gitlab",
      repositoryOwner: "acme/platform",
      repositoryName: "app",
      method: "merge",
      confirmed: true,
      baseBranch: "main",
      items: [11, 12].map((number) => ({ number, headSha: String(number).repeat(20) })),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "GitLab accepted !11 but has not landed it yet, as with a merge train. Merge the rest of the stack once it has.",
    );
  });
});
