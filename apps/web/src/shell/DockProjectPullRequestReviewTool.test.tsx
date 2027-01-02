import {
  decodeCodeProjectPullRequestDetailView,
  decodeCodeProjectPullRequestSwitchesView,
  type CodeProjectPullRequestSwitchesView,
  decodeThreadId,
  decodeUtcTimestamp,
  type CodeProjectPullRequestActionCommand,
  type CodeProjectPullRequestActionContext,
  type CodeProjectPullRequestActionOutcome,
  type CodeProjectPullRequestMergeOutcome,
  type CodeProjectPullRequestMergeWhenReadyCommand,
  type CodeProjectPullRequestSwitchOutcome,
  type CodeProjectPullRequestDetailQuery,
  type CodeProjectPullRequestDetailRefreshCommand,
} from "@octant/contracts";
import type { PullRequestReviewClient } from "@octant/client-runtime";
import { decodeProjectId } from "@octant/contracts/projects";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectReviewModule } from "../dockModules/ProjectReviewModule";
import {
  PullRequestCatalogContext,
  type PullRequestCatalog,
} from "../checkout/PullRequestReferenceCatalog";
import { DockProjectPullRequestReviewTool } from "./DockProjectPullRequestReviewTool";

const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
const query: CodeProjectPullRequestDetailQuery = {
  projectId,
  repositoryOwner: "octant",
  repositoryName: "octant",
  number: 12,
};

function detailView(
  description = "Adds manual refresh.",
  mergeability?: "mergeable" | "conflicting" | "unknown",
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
      pullRequestState: "open",
      baseRepository: "octant/octant",
      baseBranch: "development",
      headRepository: "octant/octant",
      headBranch: "feature/manual-refresh",
      headSha: "9".repeat(40),
      author: "octocat",
      ...(mergeability === undefined ? {} : { mergeability }),
      matchesDeliveryBranch: false,
      description,
      diff: "diff --git a/README.md b/README.md",
      diffTruncated: false,
      commits: [],
      files: [],
      checks: [],
      reviews: [],
      comments: [],
    },
    freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-08-22T08:00:00.000Z" },
    linkedThreads: [],
    generatedAt: "2026-08-22T08:00:00.000Z",
  });
}

describe("DockProjectPullRequestReviewTool", () => {
  it("keeps a placeholder on every frame from the chunk's load to the review, in one place", async () => {
    let resolve: (view: ReturnType<typeof detailView>) => void = () => undefined;
    const refresh = vi.fn(
      () =>
        new Promise<ReturnType<typeof detailView>>((done) => {
          resolve = done;
        }),
    );
    const emptyCached = decodeCodeProjectPullRequestDetailView({
      version: 1,
      query,
      detail: { state: "empty" },
      freshness: { status: "empty" },
      linkedThreads: [],
      generatedAt: "2026-08-22T08:00:00.000Z",
    });
    const { container } = render(
      <ProjectReviewModule load={async () => emptyCached} query={query} refresh={refresh} />,
    );
    const frames: Array<string> = [];
    const record = () => {
      const loading = container.textContent?.includes("Loading review") === true;
      const review = container.querySelector(".code-pr-review") !== null;
      frames.push(loading ? "placeholder" : review ? "review" : "neither");
    };
    record();
    const observer = new MutationObserver(record);
    observer.observe(container, { subtree: true, childList: true, characterData: true });
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    resolve(detailView());
    expect(await screen.findByText("Adds manual refresh.", { selector: "p" })).toBeVisible();
    observer.disconnect();
    expect(frames[0]).toBe("placeholder");
    expect(frames).not.toContain("neither");
    expect(frames.at(-1)).toBe("review");
  });

  it("formats a PR description while refusing embedded HTML and remote image loads", async () => {
    const view = detailView(
      "A **clear change** with [documentation](https://example.com/docs).\n\n<img src='https://example.com/tracker' onerror='alert(1)' />\n\n![Badge](https://example.com/badge.png)",
    );
    const { container } = render(
      <DockProjectPullRequestReviewTool
        query={query}
        load={async () => view}
        refresh={async () => view}
      />,
    );
    expect(await screen.findByRole("link", { name: "documentation" })).toHaveAttribute(
      "href",
      "https://example.com/docs",
    );
    expect(screen.getByText("clear change").tagName).toBe("STRONG");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Original description").closest("details")).not.toHaveAttribute("open");
  });

  it("refreshes detail once when a pull request is selected and renders read-only sections", async () => {
    const refresh = vi.fn(async (_command: CodeProjectPullRequestDetailRefreshCommand) =>
      detailView(),
    );
    const load = vi.fn(async () => detailView());
    render(<DockProjectPullRequestReviewTool load={load} query={query} refresh={refresh} />);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(load).toHaveBeenCalledWith(query);
    expect(await screen.findByText("Adds manual refresh.", { selector: "p" })).toBeVisible();
    expect(screen.getByText(/Review data is read-only/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /merge/i })).toBeNull();
  });

  it("offers to continue the review in a text thread", async () => {
    const onOpenReviewThread = vi.fn();
    render(
      <DockProjectPullRequestReviewTool
        onOpenReviewThread={onOpenReviewThread}
        load={async () => detailView()}
        query={query}
        refresh={async () => detailView()}
      />,
    );

    await waitFor(() => expect(onOpenReviewThread).not.toHaveBeenCalled());
    await screen.findByText("Adds manual refresh.", { selector: "p" });
    screen.getByRole("button", { name: "Open thread" }).click();
    expect(onOpenReviewThread).toHaveBeenCalledOnce();
  });

  it("requires confirmation before merging a fresh mergeable pull request", async () => {
    const user = userEvent.setup();
    const onMerge = vi.fn(async (method: "merge" | "squash" | "rebase") => ({
      status: "merged" as const,
      number: 12,
      method,
      mergedAt: decodeUtcTimestamp("2026-08-22T08:00:00.000Z"),
    }));
    render(
      <DockProjectPullRequestReviewTool
        load={async () => detailView("Ready to merge.", "mergeable")}
        onMerge={onMerge}
        query={query}
        refresh={async () => detailView("Ready to merge.", "mergeable")}
      />,
    );

    await screen.findByText("Ready to merge.", { selector: "p" });
    const opener = screen.getByRole("button", { name: "Merge" });
    await user.click(opener);
    const warning = await screen.findByRole("region", { name: "Confirm pull-request merge" });
    expect(warning).toBeVisible();
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
    expect(opener).not.toHaveAttribute("aria-hidden");
    await user.tab();
    expect(screen.getByRole("button", { name: "Merge #12" })).toHaveFocus();
    await user.tab();
    expect(warning.contains(document.activeElement)).toBe(false);
    await user.tab({ shift: true });
    await user.keyboard("{Escape}");
    expect(onMerge).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Confirm pull-request merge" })).toBeNull();
    expect(opener).toHaveFocus();
    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onMerge).not.toHaveBeenCalled();
    expect(opener).toHaveFocus();
    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Merge #12" }));

    expect(onMerge).toHaveBeenCalledWith("squash", "9".repeat(40));
    expect(
      await screen.findByText("Merged pull request #12. Refreshing its review state."),
    ).toBeVisible();
  });
  it("says plainly why the host refused a merge whose required checks have not passed", async () => {
    const user = userEvent.setup();
    const onMerge = vi.fn(async (): Promise<CodeProjectPullRequestMergeOutcome> => ({
      status: "refused",
      reason: "checks-not-passing",
    }));
    render(
      <DockProjectPullRequestReviewTool
        load={async () => detailView("Ready to merge.", "mergeable")}
        onMerge={onMerge}
        query={query}
        refresh={async () => detailView("Ready to merge.", "mergeable")}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Merge" }));
    await user.click(screen.getByRole("button", { name: "Merge #12" }));

    expect(
      await screen.findByText("Merge refused: the required checks have not all passed."),
    ).toBeVisible();
  });

  it("says plainly that nothing merged when the host asks for an owner unlock, which only an older one does", async () => {
    const user = userEvent.setup();
    render(
      <DockProjectPullRequestReviewTool
        load={async () => detailView("Ready to merge.", "mergeable")}
        onMerge={async () => ({ status: "owner-unlock-required", reason: "missing" })}
        query={query}
        refresh={async () => detailView("Ready to merge.", "mergeable")}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Merge" }));
    await user.click(screen.getByRole("button", { name: "Merge #12" }));

    expect(
      await screen.findByText(/older Octant that asks for an owner unlock.*Nothing merged\./),
    ).toBeVisible();
  });

  it("restores Merge after cancelling a failed inline attempt", async () => {
    const user = userEvent.setup();
    const onMerge = vi.fn(async () => {
      throw new Error("Connection unavailable");
    });
    render(
      <DockProjectPullRequestReviewTool
        load={async () => detailView("Ready to merge.", "mergeable")}
        onMerge={onMerge}
        query={query}
        refresh={async () => detailView("Ready to merge.", "mergeable")}
      />,
    );
    const opener = await screen.findByRole("button", { name: "Merge" });
    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Merge #12" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(opener).toHaveFocus();
    expect(onMerge).toHaveBeenCalledOnce();
  });

  it("turns Merge when ready and Auto-fix on with a click and says why a repository refuses", async () => {
    const user = userEvent.setup();
    const threadId = decodeThreadId("20000000-0000-4000-8000-000000000001");
    const linked = decodeCodeProjectPullRequestDetailView({
      ...detailView("Body", "mergeable"),
      linkedThreads: [{ threadId, title: "Fix refresh" }],
    });
    const off = decodeCodeProjectPullRequestSwitchesView({
      version: 1,
      target: query,
      mergeWhenReady: { status: "off" },
      autoFix: { status: "off" },
      generatedAt: "2026-08-22T08:00:00.000Z",
    });
    const autoFixOn = decodeCodeProjectPullRequestSwitchesView({
      ...off,
      autoFix: { status: "on", threadId, enabledAt: "2026-08-22T08:01:00.000Z" },
    });
    const setMergeWhenReady = vi.fn(async (): Promise<CodeProjectPullRequestSwitchOutcome> => ({
      status: "unsupported",
      reason: "auto-merge-not-allowed",
    }));
    const setAutoFix = vi.fn(async (): Promise<CodeProjectPullRequestSwitchOutcome> => ({
      status: "applied",
      view: autoFixOn,
    }));
    render(
      <DockProjectPullRequestReviewTool
        load={async () => linked}
        loadSwitches={async () => off}
        query={query}
        refresh={async () => linked}
        setAutoFix={setAutoFix}
        setMergeWhenReady={setMergeWhenReady}
      />,
    );

    const mergeWhenReady = await screen.findByRole("switch", { name: "Merge when ready" });
    expect(mergeWhenReady).not.toBeChecked();
    await user.click(mergeWhenReady);
    expect(setMergeWhenReady).not.toHaveBeenCalled();
    expect(
      await screen.findByRole("region", { name: "Confirm Merge when ready" }),
    ).toHaveTextContent("9999999");
    await user.click(screen.getByRole("button", { name: "Merge when ready" }));
    expect(setMergeWhenReady).toHaveBeenCalledWith({
      kind: "enable",
      target: query,
      headSha: "9".repeat(40),
      method: "squash",
      confirmed: true,
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Merge when ready is unsupported: this repository does not allow auto-merge.",
    );
    expect(mergeWhenReady).not.toBeChecked();

    const autoFix = screen.getByRole("switch", { name: "Auto-fix" });
    expect(screen.getByText(/let “Fix refresh” fix failed checks/)).toBeVisible();
    await user.click(autoFix);
    expect(setAutoFix).toHaveBeenCalledWith({ kind: "enable", target: query, threadId });
    await waitFor(() => expect(autoFix).toBeChecked());
    expect(screen.getByText(/On\. Watching for failed checks/)).toBeVisible();
  });

  it.each(["merged", "closed"] as const)(
    "offers no automatic action on a %s request, and keeps one that is still on",
    async (state) => {
      const user = userEvent.setup();
      const threadId = decodeThreadId("20000000-0000-4000-8000-000000000001");
      const view = detailView("Body", "mergeable");
      const done = decodeCodeProjectPullRequestDetailView({
        ...view,
        detail: { ...view.detail, pullRequestState: state },
        linkedThreads: [{ threadId, title: "Fix refresh" }],
      });
      const off = decodeCodeProjectPullRequestSwitchesView({
        version: 1,
        target: query,
        mergeWhenReady: { status: "off" },
        autoFix: { status: "off" },
        generatedAt: "2026-08-22T08:00:00.000Z",
      });
      const autoFixOn = decodeCodeProjectPullRequestSwitchesView({
        ...off,
        autoFix: { status: "on", threadId, enabledAt: "2026-08-22T08:01:00.000Z" },
      });
      const setAutoFix = vi.fn(async (): Promise<CodeProjectPullRequestSwitchOutcome> => ({
        status: "applied",
        view: off,
      }));
      const tool = (switches: CodeProjectPullRequestSwitchesView) => (
        <DockProjectPullRequestReviewTool
          load={async () => done}
          loadSwitches={async () => switches}
          query={query}
          refresh={async () => done}
          setAutoFix={setAutoFix}
          setMergeWhenReady={vi.fn()}
        />
      );
      const first = render(tool(off));
      expect(await screen.findByText("Fix refresh")).toBeVisible();
      expect(screen.queryByRole("region", { name: "Automatic actions" })).toBeNull();
      first.unmount();

      render(tool(autoFixOn));
      const autoFix = await screen.findByRole("switch", { name: "Auto-fix" });
      expect(autoFix).toBeChecked();
      expect(screen.queryByRole("switch", { name: "Merge when ready" })).toBeNull();
      // Turned off here, it keeps its place, so focus is not thrown to the page.
      await user.click(autoFix);
      await waitFor(() => expect(autoFix).not.toBeChecked());
      expect(autoFix).toHaveFocus();
    },
  );

  it("keeps Send blocking findings on a merged request while it is on, and shows none that is off", async () => {
    const view = detailView("Body", "mergeable");
    const merged = decodeCodeProjectPullRequestDetailView({
      ...view,
      detail: { ...view.detail, pullRequestState: "merged" },
    });
    const off = decodeCodeProjectPullRequestSwitchesView({
      version: 1,
      target: query,
      mergeWhenReady: { status: "off" },
      autoFix: { status: "off" },
      generatedAt: "2026-08-22T08:00:00.000Z",
    });
    const reviewer = (sendBlockingFindingsToWorker: boolean) => {
      const read = vi.fn(async () => ({ settings: { sendBlockingFindingsToWorker } }));
      const client = new Proxy({} as PullRequestReviewClient, {
        get: (_target, name) =>
          name === "queryPullRequest" ? read : vi.fn(() => Promise.reject(new Error("Not asked."))),
      });
      return { client, read };
    };
    const tool = (client: PullRequestReviewClient) => (
      <DockProjectPullRequestReviewTool
        load={async () => merged}
        loadSwitches={async () => off}
        pullRequestReviewClient={client}
        query={query}
        refresh={async () => merged}
        setAutoFix={vi.fn()}
        setMergeWhenReady={vi.fn()}
      />
    );
    const none = reviewer(false);
    const first = render(tool(none.client));
    await waitFor(() => expect(none.read).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Automatic actions" })).toBeNull();
    first.unmount();

    render(tool(reviewer(true).client));
    expect(
      await screen.findByRole("switch", { name: "Send blocking findings to the worker" }),
    ).toBeChecked();
  });

  it("turns Merge when ready on only after the person confirms, and cancelling sends nothing", async () => {
    const user = userEvent.setup();
    const off = decodeCodeProjectPullRequestSwitchesView({
      version: 1,
      target: query,
      mergeWhenReady: { status: "off" },
      autoFix: { status: "off" },
      generatedAt: "2026-08-22T08:00:00.000Z",
    });
    const setMergeWhenReady = vi.fn();
    render(
      <DockProjectPullRequestReviewTool
        load={async () => detailView()}
        loadSwitches={async () => off}
        query={query}
        refresh={async () => detailView()}
        setAutoFix={vi.fn()}
        setMergeWhenReady={setMergeWhenReady}
      />,
    );
    await user.click(await screen.findByRole("switch", { name: "Merge when ready" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("region", { name: "Confirm Merge when ready" })).toBeNull();
    expect(setMergeWhenReady).not.toHaveBeenCalled();
  });

  it("keeps Auto-fix off and says why when no thread is linked", async () => {
    const off = decodeCodeProjectPullRequestSwitchesView({
      version: 1,
      target: query,
      mergeWhenReady: { status: "off" },
      autoFix: { status: "off" },
      generatedAt: "2026-08-22T08:00:00.000Z",
    });
    render(
      <DockProjectPullRequestReviewTool
        load={async () => detailView()}
        loadSwitches={async () => off}
        query={query}
        refresh={async () => detailView()}
        setAutoFix={vi.fn()}
        setMergeWhenReady={vi.fn()}
      />,
    );
    const autoFix = await screen.findByRole("switch", { name: "Auto-fix" });
    expect(autoFix).toHaveAttribute("aria-disabled", "true");
    expect(autoFix).toHaveAttribute(
      "aria-description",
      "Link a thread to this pull request to use Auto-fix.",
    );
  });

  describe("the person's own pull-request actions", () => {
    const readContext = (
      overrides: Partial<Extract<CodeProjectPullRequestActionContext, { status: "read" }>> = {},
    ): CodeProjectPullRequestActionContext => ({
      status: "read",
      labels: ["bug"],
      repositoryLabels: ["bug", "p1"],
      reviewThreads: [
        {
          id: "PRRT_1",
          resolved: false,
          outdated: false,
          path: "src/a.ts",
          author: "reviewer",
          excerpt: "Please rename this.",
        },
        {
          id: "PRRT_2",
          resolved: true,
          outdated: false,
          path: "src/b.ts",
          author: "reviewer",
          excerpt: "Already handled.",
        },
      ],
      ...overrides,
    });
    const done = async (): Promise<CodeProjectPullRequestActionOutcome> => ({ status: "done" });
    const renderActions = (
      act: (
        command: CodeProjectPullRequestActionCommand,
      ) => Promise<CodeProjectPullRequestActionOutcome>,
      context: CodeProjectPullRequestActionContext = readContext(),
      view = detailView(),
    ) =>
      render(
        <DockProjectPullRequestReviewTool
          act={act}
          load={async () => view}
          loadActionContext={async () => context}
          query={query}
          refresh={async () => view}
        />,
      );

    it("adds and removes only labels the repository already has, naming the pull request", async () => {
      const user = userEvent.setup();
      const act = vi.fn(done);
      renderActions(act);
      await user.click(await screen.findByRole("button", { name: "Add label p1" }));
      expect(act).toHaveBeenLastCalledWith({ kind: "labels", ...query, add: ["p1"], remove: [] });
      await user.click(await screen.findByRole("button", { name: "Remove label bug" }));
      expect(act).toHaveBeenLastCalledWith({ kind: "labels", ...query, add: [], remove: ["bug"] });
      expect(screen.queryByRole("textbox", { name: /label/i })).toBeNull();
    });

    it("reads the labels and review threads once, however often the dock re-renders", async () => {
      const loadActionContext = vi.fn(async () => readContext());
      const view = detailView();
      const props = {
        act: vi.fn(done),
        load: async () => view,
        query,
        refresh: async () => view,
      };
      const { rerender } = render(
        <DockProjectPullRequestReviewTool
          {...props}
          loadActionContext={() => loadActionContext()}
        />,
      );
      await screen.findByRole("button", { name: "Add label p1" });
      rerender(
        <DockProjectPullRequestReviewTool
          {...props}
          loadActionContext={() => loadActionContext()}
        />,
      );
      rerender(
        <DockProjectPullRequestReviewTool
          {...props}
          loadActionContext={() => loadActionContext()}
        />,
      );
      expect(loadActionContext).toHaveBeenCalledTimes(1);
    });

    it("posts a comment under the person's name and clears the box", async () => {
      const user = userEvent.setup();
      const act = vi.fn(done);
      renderActions(act);
      const box = await screen.findByRole("textbox", { name: "Comment" });
      expect(screen.getByRole("button", { name: "Post comment" })).toBeDisabled();
      await user.type(box, "Looks good.");
      await user.click(screen.getByRole("button", { name: "Post comment" }));
      expect(act).toHaveBeenCalledWith({ kind: "comment", ...query, body: "Looks good." });
      await waitFor(() => expect(box).toHaveValue(""));
      expect(await screen.findByText("Posted your comment.")).toBeVisible();
    });

    it("replies in an open review thread only, naming that thread", async () => {
      const user = userEvent.setup();
      const act = vi.fn(done);
      renderActions(act);
      expect(await screen.findByText("Please rename this.")).toBeVisible();
      expect(screen.queryByText("Already handled.")).toBeNull();
      await user.click(screen.getByRole("button", { name: "Reply" }));
      await user.type(screen.getByRole("textbox", { name: "Your reply" }), "Renamed.");
      await user.click(screen.getByRole("button", { name: "Post reply" }));
      expect(act).toHaveBeenCalledWith({
        kind: "reply",
        ...query,
        reviewThreadId: "PRRT_1",
        body: "Renamed.",
      });
    });

    it("approves on the head being read, and requests changes only with a note", async () => {
      const user = userEvent.setup();
      const act = vi.fn(done);
      const view = renderActions(act);
      const note = await screen.findByRole("textbox", { name: "Review" });
      expect(screen.getByRole("button", { name: "Request changes" })).toBeDisabled();
      await user.click(screen.getByRole("button", { name: "Approve" }));
      expect(act).toHaveBeenLastCalledWith({
        kind: "approve",
        ...query,
        headSha: "9".repeat(40),
      });
      await user.type(note, "Rename the flag.");
      await user.click(screen.getByRole("button", { name: "Request changes" }));
      expect(act).toHaveBeenLastCalledWith({
        kind: "request-changes",
        ...query,
        headSha: "9".repeat(40),
        body: "Rename the flag.",
      });
      view.unmount();

      const merged = decodeCodeProjectPullRequestDetailView({
        ...detailView(),
        detail: { ...detailView().detail, pullRequestState: "merged" },
      });
      renderActions(act, readContext(), merged);
      await screen.findByRole("textbox", { name: "Comment" });
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    });

    it("closes an open pull request and reopens a closed one, never offering either once merged", async () => {
      const user = userEvent.setup();
      const act = vi.fn(done);
      const first = renderActions(act);
      await user.click(await screen.findByRole("button", { name: "Close pull request" }));
      expect(act).toHaveBeenCalledWith({ kind: "close", ...query });
      first.unmount();

      const closed = decodeCodeProjectPullRequestDetailView({
        ...detailView(),
        detail: { ...detailView().detail, pullRequestState: "closed" },
      });
      const second = renderActions(act, readContext(), closed);
      await user.click(await screen.findByRole("button", { name: "Reopen pull request" }));
      expect(act).toHaveBeenLastCalledWith({ kind: "reopen", ...query });
      second.unmount();

      const merged = decodeCodeProjectPullRequestDetailView({
        ...detailView(),
        detail: { ...detailView().detail, pullRequestState: "merged" },
      });
      renderActions(act, readContext(), merged);
      await screen.findByRole("textbox", { name: "Comment" });
      expect(screen.queryByRole("button", { name: /close pull request|reopen/i })).toBeNull();
    });

    it("says plainly when the host refuses, and when a paired device may not do it", async () => {
      const user = userEvent.setup();
      const act = vi
        .fn<
          (
            command: CodeProjectPullRequestActionCommand,
          ) => Promise<CodeProjectPullRequestActionOutcome>
        >()
        .mockResolvedValueOnce({ status: "refused", reason: "label-not-found" })
        .mockRejectedValueOnce({ category: "unauthorized" });
      renderActions(act);
      await user.click(await screen.findByRole("button", { name: "Add label p1" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "the repository does not have that label",
      );
      await user.click(screen.getByRole("button", { name: "Add label p1" }));
      await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent("Only the desktop window can do this."),
      );
    });

    it("shows the actions as off, with the reason, when the Project is not connected to the repository", async () => {
      renderActions(vi.fn(done), { status: "refused", reason: "not-authorized" });
      expect(
        await screen.findByText(/not connected to that repository, so these actions are off/),
      ).toBeVisible();
    });
  });

  it.each(["open", "unknown"] as const)(
    "shows a held %s pull request without inventing its state while loading",
    async (state) => {
      const catalog: PullRequestCatalog = {
        connectedRepositories: new Map([["octant/octant", projectId]]),
        entriesByKey: new Map([
          [
            "octant/octant#12",
            {
              identity: query,
              title: "List active pull requests",
              state,
              checks: "passing",
              review: "approved",
              updatedAt: "2026-08-22T08:00:00.000Z",
            },
          ],
        ]),
        entriesByProjectNumber: new Map(),
      };
      const emptyLoad = vi.fn(async () =>
        decodeCodeProjectPullRequestDetailView({
          version: 1,
          query,
          detail: { state: "empty" },
          freshness: { status: "empty" },
          linkedThreads: [],
          generatedAt: "2026-08-22T08:00:00.000Z",
        }),
      );
      const pendingRefresh = vi.fn(
        () => new Promise<ReturnType<typeof detailView>>(() => undefined),
      );

      render(
        <PullRequestCatalogContext value={catalog}>
          <DockProjectPullRequestReviewTool
            layout="side-panel"
            load={emptyLoad}
            query={query}
            repositoryHost="github.com"
            refresh={pendingRefresh}
          />
        </PullRequestCatalogContext>,
      );

      if (state === "open") {
        expect(screen.getByRole("heading", { name: "List active pull requests" })).toBeVisible();
        expect(screen.getByText("Open")).toBeVisible();
        expect(screen.queryByText("Loading pull request")).toBeNull();
      } else {
        expect(screen.queryByText("Open")).toBeNull();
      }
      expect(emptyLoad).toHaveBeenCalledWith(query);
      expect(pendingRefresh).toHaveBeenCalledWith(query);
    },
  );

  it("shows the unavailable state instead of empty provisional fields when initial refresh fails", async () => {
    const catalog: PullRequestCatalog = {
      connectedRepositories: new Map([["octant/octant", projectId]]),
      entriesByKey: new Map([
        [
          "octant/octant#12",
          {
            identity: query,
            title: "List active pull requests",
            state: "open",
            checks: "passing",
            review: "approved",
            updatedAt: "2026-08-22T08:00:00.000Z",
          },
        ],
      ]),
      entriesByProjectNumber: new Map(),
    };
    const emptyLoad = vi.fn(async () =>
      decodeCodeProjectPullRequestDetailView({
        version: 1,
        query,
        detail: { state: "empty" },
        freshness: { status: "empty" },
        linkedThreads: [],
        generatedAt: "2026-08-22T08:00:00.000Z",
      }),
    );
    const unavailableRefresh = vi.fn(async () =>
      decodeCodeProjectPullRequestDetailView({
        version: 1,
        query,
        detail: { state: "unavailable" },
        freshness: {
          status: "stale",
          staleReason: "refresh-failed",
        },
        linkedThreads: [],
        generatedAt: "2026-08-22T08:01:00.000Z",
      }),
    );

    render(
      <PullRequestCatalogContext value={catalog}>
        <DockProjectPullRequestReviewTool
          layout="side-panel"
          load={emptyLoad}
          query={query}
          repositoryHost="github.com"
          refresh={unavailableRefresh}
        />
      </PullRequestCatalogContext>,
    );

    expect(
      await screen.findByText("GitHub could not return detail for this pull request."),
    ).toBeVisible();
    expect(screen.queryByText("No description provided.")).toBeNull();
  });

  it("keeps the page's content while a refresh runs", async () => {
    const user = userEvent.setup();
    let resolveSecond: (view: ReturnType<typeof detailView>) => void = () => undefined;
    const refresh = vi
      .fn<() => Promise<ReturnType<typeof detailView>>>()
      .mockResolvedValueOnce(detailView("Initial description."))
      .mockImplementationOnce(
        () =>
          new Promise<ReturnType<typeof detailView>>((done) => {
            resolveSecond = done;
          }),
      );
    render(
      <DockProjectPullRequestReviewTool
        layout="page"
        load={async () => detailView("Initial description.")}
        query={query}
        refresh={refresh}
      />,
    );

    expect(await screen.findByText("Initial description.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "More pull request actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Refresh" }));
    expect(screen.getByText("Initial description.")).toBeVisible();
    expect(screen.queryByText("Loading pull request")).toBeNull();

    resolveSecond(detailView("Updated description."));
    expect(await screen.findByText("Updated description.")).toBeVisible();
  });

  it("reads once more when the list beside it lets the pull request go", async () => {
    const refresh = vi
      .fn<() => Promise<ReturnType<typeof detailView>>>()
      .mockResolvedValueOnce(detailView("Before the merge."))
      .mockResolvedValue(detailView("After the merge."));
    const page = (unlisted: boolean) => (
      <DockProjectPullRequestReviewTool
        layout="page"
        load={async () => detailView("Before the merge.")}
        query={query}
        refresh={refresh}
        unlisted={unlisted}
      />
    );
    const { rerender } = render(page(false));
    expect(await screen.findByText("Before the merge.")).toBeVisible();
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));

    rerender(page(true));
    expect(await screen.findByText("After the merge.")).toBeVisible();
    rerender(page(true));
    rerender(page(false));
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});

describe("a GitLab merge request in the review", () => {
  const gitlabQuery: CodeProjectPullRequestDetailQuery = {
    projectId,
    forge: "gitlab",
    repositoryOwner: "acme/platform",
    repositoryName: "app",
    number: 12,
  };

  function gitlabDetail() {
    return decodeCodeProjectPullRequestDetailView({
      version: 1,
      query: gitlabQuery,
      detail: {
        state: "observed",
        freshness: "fresh",
        ambiguous: false,
        staleSections: [],
        number: 12,
        url: "https://code.acme.io/acme/platform/app/-/merge_requests/12",
        title: "Read merge requests",
        pullRequestState: "open",
        baseRepository: "acme/platform/app",
        baseBranch: "main",
        headRepository: "acme/platform/app",
        headBranch: "feature/read",
        headSha: "9".repeat(40),
        author: "grace",
        mergeability: "mergeable",
        matchesDeliveryBranch: false,
        description: "Reads merge requests.",
        diff: "",
        diffTruncated: false,
        commits: [],
        files: [],
        checks: [{ name: "test", state: "failure" }],
        reviews: [],
        comments: [],
        reviewDecision: "changes-requested",
      },
      freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-08-22T08:00:00.000Z" },
      linkedThreads: [],
      generatedAt: "2026-08-22T08:00:00.000Z",
    });
  }

  it("opens the thread linked to a GitLab merge request", async () => {
    const thread = {
      threadId: decodeThreadId("20000000-0000-4000-8000-000000000001"),
      title: "Add search",
    };
    const view = { ...gitlabDetail(), linkedThreads: [thread] };
    const open = vi.fn();
    render(
      <DockProjectPullRequestReviewTool
        layout="page"
        query={gitlabQuery}
        load={async () => view}
        refresh={async () => view}
        onOpenLinkedThread={open}
      />,
    );
    await userEvent.setup().click(await screen.findByRole("button", { name: "Add search" }));
    expect(open).toHaveBeenCalledWith(thread);
  });

  it.each(["dock", "page"] as const)(
    "turns Auto-fix on and off for a linked merge request without merge options on the %s",
    async (layout) => {
      const user = userEvent.setup();
      const threadId = decodeThreadId("20000000-0000-4000-8000-000000000001");
      const view = { ...gitlabDetail(), linkedThreads: [{ threadId, title: "Repair pipeline" }] };
      const generatedAt = "2026-08-22T08:00:00.000Z";
      const off = decodeCodeProjectPullRequestSwitchesView({
        version: 1,
        target: gitlabQuery,
        mergeWhenReady: { status: "off" },
        autoFix: { status: "off" },
        generatedAt,
      });
      const loadSwitches = vi.fn(async () => off);
      const setAutoFix = vi
        .fn()
        .mockResolvedValueOnce({
          status: "applied",
          view: { ...off, autoFix: { status: "on", threadId, enabledAt: generatedAt } },
        })
        .mockResolvedValueOnce({ status: "refused", reason: "not-open" });
      render(
        <DockProjectPullRequestReviewTool
          layout={layout}
          query={gitlabQuery}
          load={async () => view}
          refresh={async () => view}
          loadSwitches={loadSwitches}
          setAutoFix={setAutoFix}
        />,
      );
      const autoFix = await screen.findByRole("switch", { name: "Auto-fix" });
      expect(loadSwitches).toHaveBeenCalledWith(gitlabQuery);
      expect(screen.queryByRole("switch", { name: "Merge when ready" })).toBeNull();
      await user.click(autoFix);
      expect(setAutoFix).toHaveBeenCalledWith({ kind: "enable", target: gitlabQuery, threadId });
      expect(autoFix).toBeChecked();
      await user.click(autoFix);
      expect(setAutoFix).toHaveBeenLastCalledWith({
        kind: "disable",
        target: gitlabQuery,
        threadId,
      });
      expect(await screen.findByRole("alert")).toHaveTextContent(/Auto-fix.*merge request/);
    },
  );

  it("comments, reviews and closes a nested-group merge request on its own forge and path", async () => {
    const user = userEvent.setup();
    // The Guide and the reviewer would read through this; neither may be asked.
    const pullRequestReviewClient = new Proxy({} as PullRequestReviewClient, {
      get: () => vi.fn(() => Promise.reject(new Error("The review client was asked."))),
    });
    const load = vi.fn(async (_query: CodeProjectPullRequestDetailQuery) => gitlabDetail());
    const refresh = vi.fn(async (_command: CodeProjectPullRequestDetailRefreshCommand) =>
      gitlabDetail(),
    );
    const act = vi.fn(
      async (_command: CodeProjectPullRequestActionCommand) => ({ status: "done" }) as const,
    );
    const loadActionContext = vi.fn(
      async (_query: unknown): Promise<CodeProjectPullRequestActionContext> => ({
        status: "read",
        labels: [],
        repositoryLabels: [],
        reviewThreads: [],
      }),
    );
    const onMerge = vi.fn();
    const onOpenReviewThread = vi.fn();
    const loadSwitches = vi.fn();
    render(
      <DockProjectPullRequestReviewTool
        act={act}
        layout="page"
        load={load}
        loadActionContext={loadActionContext}
        loadSwitches={loadSwitches}
        onMerge={onMerge}
        onOpenReviewThread={onOpenReviewThread}
        onSendLineNotes={vi.fn()}
        onUnlinkFromThread={vi.fn()}
        pullRequestReviewClient={pullRequestReviewClient}
        query={gitlabQuery}
        refresh={refresh}
      />,
    );
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(load).toHaveBeenCalledWith(gitlabQuery);
    expect(refresh).toHaveBeenCalledWith(gitlabQuery);
    // The number sits in its own state-colored span beside the repository path.
    const reference = await screen.findByText("!12");
    expect(reference).toBeVisible();
    expect(reference.parentElement).toHaveTextContent("acme/platform/app !12");
    expect(screen.getByText("Changes requested")).toBeVisible();
    // Where the guide would stand, the page says why there is none, and asks for none.
    await user.click(screen.getByRole("tab", { name: "Guide" }));
    expect(screen.getByText("The reviewer and the Guide do not run on GitLab.")).toBeVisible();
    // Opening it lives in the "…" menu; the reference itself links to it.
    expect(reference.closest("a")).toHaveAttribute(
      "href",
      "https://code.acme.io/acme/platform/app/-/merge_requests/12",
    );
    // No merge, open thread or copy link action is offered.
    expect(screen.queryByRole("button", { name: /^Merge/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Open thread/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
    expect(loadSwitches).not.toHaveBeenCalled();

    // Closing sits in the page's menu, with no unlink beside it.
    await user.click(screen.getByRole("button", { name: "More merge request actions" }));
    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent?.trim()),
    ).toEqual(["Open on GitLab", "Refresh", "Close merge request"]);
    await user.click(await screen.findByRole("menuitem", { name: "Close merge request" }));
    expect(act).toHaveBeenLastCalledWith({ kind: "close", ...gitlabQuery });
    expect(await screen.findByText("Closed the merge request.")).toBeVisible();

    // The forms read and write the merge request on its own forge and path.
    await user.click(screen.getByRole("tab", { name: "Timeline" }));
    expect(loadActionContext).toHaveBeenCalledWith(gitlabQuery);
    await user.type(await screen.findByRole("textbox", { name: "Comment" }), "Looks good.");
    await user.click(screen.getByRole("button", { name: "Post comment" }));
    expect(act).toHaveBeenLastCalledWith({ kind: "comment", ...gitlabQuery, body: "Looks good." });
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(act).toHaveBeenLastCalledWith({
      kind: "approve",
      ...gitlabQuery,
      headSha: "9".repeat(40),
    });
    expect(screen.queryByRole("group", { name: "Labels" })).toBeNull();
  });

  it("merges a nested-group merge request on its own forge and path", async () => {
    const user = userEvent.setup();
    const detail = decodeCodeProjectPullRequestDetailView({
      ...gitlabDetail(),
      detail: {
        ...gitlabDetail().detail,
        mergeOptions: { methods: ["squash"], viewerMayMerge: true, autoMerge: false, train: false },
      },
    });
    const off = decodeCodeProjectPullRequestSwitchesView({
      version: 1,
      target: gitlabQuery,
      mergeWhenReady: { status: "off" },
      autoFix: { status: "off" },
      generatedAt: "2026-08-22T08:00:00.000Z",
    });
    const loadSwitches = vi.fn(async (_target: unknown) => off);
    const setMergeWhenReady = vi.fn(
      async (_command: CodeProjectPullRequestMergeWhenReadyCommand) =>
        ({ status: "applied", view: off }) as const,
    );
    const setAutoFix = vi.fn();
    const onMerge = vi.fn(
      async () =>
        ({
          status: "merged",
          number: 12,
          method: "squash",
          mergedAt: decodeUtcTimestamp("2026-08-22T08:01:00.000Z"),
        }) as const,
    );
    render(
      <DockProjectPullRequestReviewTool
        load={async () => detail}
        loadSwitches={loadSwitches}
        onMerge={onMerge}
        query={gitlabQuery}
        refresh={async () => detail}
        setAutoFix={setAutoFix}
        setMergeWhenReady={setMergeWhenReady}
      />,
    );

    await waitFor(() => expect(loadSwitches).toHaveBeenCalledWith(gitlabQuery));
    const autoFix = await screen.findByRole("switch", { name: "Auto-fix" });
    expect(autoFix).toHaveAttribute("aria-disabled", "true");
    expect(autoFix).toHaveAttribute(
      "aria-description",
      "Link a thread to this merge request to use Auto-fix.",
    );
    await user.click(await screen.findByRole("switch", { name: "Merge when ready" }));
    await user.click(screen.getByRole("button", { name: "Merge when ready" }));
    expect(setMergeWhenReady).toHaveBeenCalledWith({
      kind: "enable",
      target: gitlabQuery,
      headSha: "9".repeat(40),
      method: "squash",
      confirmed: true,
    });

    await user.click(screen.getByRole("button", { name: "Merge" }));
    expect(screen.getByRole("region", { name: "Confirm merge request merge" })).toHaveTextContent(
      "Merge merge request !12?",
    );
    await user.click(screen.getByRole("button", { name: "Merge !12" }));
    expect(onMerge).toHaveBeenCalledWith("squash", "9".repeat(40));
    expect(
      await screen.findByText("Merged merge request !12. Refreshing its review state."),
    ).toBeVisible();
    expect(setAutoFix).not.toHaveBeenCalled();
  });
});
