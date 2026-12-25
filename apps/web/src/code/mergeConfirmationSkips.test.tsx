import {
  decodeCodeThreadId,
  decodeProjectId,
  decodeUtcTimestamp,
  type CodeProjectPullRequestDetailObserved,
  type CodeProjectPullRequestDetailView,
  type CodeProjectPullRequestRow,
} from "@octant/contracts";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { targetFor } from "./BulkBabysitDialog";
import { DiffDisplayMaskContext } from "./diffDisplayMask";
import { MergeWhenReadyOffer } from "./MergeWhenReadyOffer";
import { ProjectPullRequestStack } from "./ProjectPullRequestStack";
import { RowWatchHandoff } from "./PullRequestHandoff";

const generatedAt = decodeUtcTimestamp("2026-08-22T08:00:00.000Z");

function layer(number: number): CodeProjectPullRequestRow {
  return {
    projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
    projectName: "Octant",
    repositoryOwner: "octant",
    repositoryName: "app",
    number,
    title: `Layer ${number}`,
    draft: false,
    state: "open",
    mergeability: "mergeable",
    author: "octocat",
    baseBranch: number === 1 ? "main" : `branch-${number - 1}`,
    headBranch: `branch-${number}`,
    updatedAt: generatedAt,
    checks: "passing",
    review: "approved",
    linkedThreads: [],
    babysit: {
      threadId: decodeCodeThreadId("20000000-0000-4000-8000-000000000001"),
      status: "ready",
      readyHeadSha: String(number).repeat(40),
    },
  };
}

function view(
  row: CodeProjectPullRequestRow,
  overrides: Partial<CodeProjectPullRequestDetailObserved> = {},
): CodeProjectPullRequestDetailView {
  return {
    version: 1,
    query: targetFor(row),
    freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
    generatedAt,
    linkedThreads: [],
    detail: {
      state: "observed",
      number: row.number,
      freshness: "fresh",
      ambiguous: false,
      staleSections: [],
      url: `https://github.com/octant/app/pull/${row.number}`,
      title: row.title,
      pullRequestState: "open",
      baseRepository: "octant/app",
      baseBranch: row.baseBranch,
      headRepository: "octant/app",
      headBranch: row.headBranch,
      headSha: String(row.number).repeat(40),
      author: row.author,
      mergeability: "mergeable",
      matchesDeliveryBranch: false,
      description: "",
      diff: [
        "diff --git a/page.test.ts b/page.test.ts",
        "--- a/page.test.ts",
        "+++ b/page.test.ts",
        "@@ -0,0 +1 @@",
        `+it.skip("loads page ${row.number} for private-user", run);`,
      ].join("\n"),
      diffTruncated: false,
      commits: [],
      files: [],
      checks: [],
      reviews: [],
      comments: [],
      ...overrides,
    },
  };
}

it("names skips under the reviewed layer only, and keeps them out of rebases and the merge command", async () => {
  const user = userEvent.setup();
  const layers = [1, 2, 3].map(layer);
  const readLayer = vi.fn(async (row: CodeProjectPullRequestRow) =>
    view(row, { staleSections: row.number === 2 ? ["diff"] : [], diffTruncated: row.number === 3 }),
  );
  const onMergeStack = vi.fn().mockResolvedValue({ status: "merged", merged: [1, 2, 3] });
  render(
    <DiffDisplayMaskContext value={{ enabled: true, identities: ["private-user"] }}>
      <ProjectPullRequestStack
        layers={layers}
        number={1}
        method="squash"
        partial={false}
        readLayer={readLayer}
        onMergeStack={onMergeStack}
        onRebaseStack={vi.fn()}
        onSettled={vi.fn()}
      />
    </DiffDisplayMaskContext>,
  );
  expect(readLayer).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Rebase stack" }));
  const rebase = await screen.findByRole("region", { name: "Confirm stack rebase" });
  expect(within(rebase).queryByRole("note")).toBeNull();
  await user.click(within(rebase).getByRole("button", { name: "Cancel" }));

  await user.click(screen.getByRole("button", { name: "Merge stack" }));
  const confirmation = await screen.findByRole("region", { name: "Confirm stack merge" });
  expect(readLayer).toHaveBeenCalledTimes(6);
  expect(confirmation).not.toHaveTextContent("private-user");
  expect(within(confirmation).getAllByRole("note")).toHaveLength(2);
  expect(within(confirmation).getByText("1111111").parentElement).toHaveTextContent(
    "loads page 1 for ••••",
  );
  expect(confirmation).not.toHaveTextContent("loads page 2");
  // It is the notice every panel uses, and the place names its line whole.
  const [first] = within(confirmation).getAllByRole("note");
  expect(first).toHaveClass("callout--row");
  expect(first).toHaveAttribute("data-tone", "warning");
  expect(within(confirmation).getAllByText(/^:1$/)).toHaveLength(2);
  expect(within(confirmation).getByText("3333333").parentElement).toHaveTextContent(
    /partial diff.*loads page 3/,
  );
  expect(onMergeStack).not.toHaveBeenCalled();
  await user.click(within(confirmation).getByRole("button", { name: "Confirm stack merge" }));
  expect(onMergeStack).toHaveBeenCalledExactlyOnceWith("squash", {
    status: "ready",
    destination: "main",
    layers: layers.map(({ number, title }) => ({
      number,
      title,
      headSha: String(number).repeat(40),
    })),
  });
});

it("uses matching cached handoff evidence only while that confirmation is open", async () => {
  const user = userEvent.setup();
  const row = layer(1);
  const pending = Promise.withResolvers<CodeProjectPullRequestDetailView>();
  const queryProjectPullRequestDetail = vi
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(view(row, { headSha: "b".repeat(40) }))
    .mockResolvedValue(view(row));
  const client = {
    queryProjectPullRequestDetail,
    refreshProjectPullRequestDetail: vi.fn(),
    mergeProjectPullRequest: vi.fn(),
  };
  render(<RowWatchHandoff row={row} client={client} onUpdated={vi.fn()} />);
  expect(queryProjectPullRequestDetail).not.toHaveBeenCalled();
  const open = screen.getByRole("button", { name: "Merge octant/app#1" });
  await user.click(open);
  expect(screen.getByRole("button", { name: "Merge #1" })).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(open);
  await act(async () => pending.resolve(view(row)));
  expect(screen.queryByRole("note")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(open);
  expect(await screen.findByRole("note")).toHaveTextContent("loads page 1 for private-user");
  expect(queryProjectPullRequestDetail).toHaveBeenCalledWith(targetFor(row));
  expect(client.refreshProjectPullRequestDetail).not.toHaveBeenCalled();
  expect(client.mergeProjectPullRequest).not.toHaveBeenCalled();
});

it("uses the GitLab method refresh for the handoff notice without another detail read", async () => {
  const row = { ...layer(1), forge: "gitlab" as const };
  const client = {
    refreshProjectPullRequestDetail: vi
      .fn()
      .mockResolvedValue(view(row, { mergeOptions: { methods: ["merge"] } })),
    queryProjectPullRequestDetail: vi.fn(),
    mergeProjectPullRequest: vi.fn(),
  };
  render(<RowWatchHandoff row={row} client={client} onUpdated={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Merge octant/app!1" }));
  expect(await screen.findByRole("note")).toHaveTextContent("page.test.ts:1");
  expect(client.refreshProjectPullRequestDetail).toHaveBeenCalledExactlyOnceWith(targetFor(row));
  expect(client.queryProjectPullRequestDetail).not.toHaveBeenCalled();
  expect(client.mergeProjectPullRequest).not.toHaveBeenCalled();
});

it.each(["stale snapshot", "stale detail", "ambiguous detail", "failed read"])(
  "keeps the recorded handoff merge available without a notice (%s)",
  async (problem) => {
    const row = layer(1);
    const user = userEvent.setup();
    const client = {
      queryProjectPullRequestDetail: vi.fn(async () => {
        if (problem === "failed read") throw new Error("No cache");
        const snapshot = view(row, {
          ambiguous: problem === "ambiguous detail",
          freshness: problem === "stale detail" ? "stale" : "fresh",
        });
        return problem === "stale snapshot"
          ? { ...snapshot, freshness: { ...snapshot.freshness, status: "stale" as const } }
          : snapshot;
      }),
      mergeProjectPullRequest: vi.fn().mockResolvedValue({ status: "merged", number: 1 }),
    };
    render(<RowWatchHandoff row={row} client={client} onUpdated={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Merge octant/app#1" }));
    expect(screen.queryByRole("note")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Merge #1" }));
    expect(client.mergeProjectPullRequest).toHaveBeenCalledExactlyOnceWith({
      ...targetFor(row),
      headSha: row.babysit?.readyHeadSha,
      method: "squash",
      confirmed: true,
    });
  },
);

it("previews only the offer's cached diff and still reads the head when turning on Merge when ready", async () => {
  const user = userEvent.setup();
  const row = layer(1);
  const target = targetFor(row);
  const client = {
    queryProjectPullRequestDetail: vi
      .fn()
      .mockResolvedValueOnce({ ...view(row), query: { ...target, repositoryName: "other" } })
      .mockResolvedValueOnce(view(row))
      .mockResolvedValue(view(row, { headSha: "c".repeat(40), diff: "" })),
    refreshProjectPullRequestDetail: vi.fn(),
    setProjectPullRequestMergeWhenReady: vi.fn().mockResolvedValue({ status: "applied" }),
  };
  render(<MergeWhenReadyOffer target={target} client={client} />);
  expect(client.queryProjectPullRequestDetail).not.toHaveBeenCalled();
  const open = screen.getByRole("button", { name: "Merge octant/app#1 when ready" });
  await user.click(open);
  expect(screen.queryByRole("note")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(open);
  expect(await screen.findByRole("note")).toHaveTextContent("loads page 1");
  expect(screen.getByRole("dialog")).toHaveTextContent("The cached diff is for 1111111.");
  expect(client.setProjectPullRequestMergeWhenReady).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Merge when ready" }));
  expect(client.setProjectPullRequestMergeWhenReady).toHaveBeenCalledExactlyOnceWith({
    kind: "enable",
    target,
    headSha: "c".repeat(40),
  });
  expect(client.refreshProjectPullRequestDetail).not.toHaveBeenCalled();
});
