import { CodeClientFailure } from "@octant/client-runtime/code-client";
import { decodeCodeBranchesToPushView, type CodeBranchesToPushView } from "@octant/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  boardSources,
  findWidget,
  NOW,
  PROJECT_ID,
  renderWidget,
} from "../HomeBoard.test-fixtures";
import type { HomeBoardSources } from "./sources";

function branchesView(
  branches: ReadonlyArray<{
    readonly checkoutId: string;
    readonly branch: string;
    readonly commitsAhead: number;
    readonly projectName?: string;
    readonly threadId?: string;
    readonly threadTitle?: string;
  }>,
): CodeBranchesToPushView {
  const observedAt = new Date(NOW).toISOString();
  return decodeCodeBranchesToPushView({
    observedAt,
    branches: branches.map((entry) => ({
      checkoutId: entry.checkoutId,
      projectId: PROJECT_ID,
      projectName: entry.projectName ?? "Octant",
      branch: entry.branch,
      upstream: `origin/${entry.branch}`,
      commitsAhead: entry.commitsAhead,
      ...(entry.threadId === undefined ? {} : { threadId: entry.threadId }),
      ...(entry.threadTitle === undefined ? {} : { threadTitle: entry.threadTitle }),
      observedAt,
    })),
  });
}

function withBranches(
  overrides: Partial<HomeBoardSources["branchesToPush"]> = {},
): HomeBoardSources {
  const base = boardSources();
  return {
    ...base,
    branchesToPush: {
      ...base.branchesToPush,
      availability: { status: "available" },
      ...overrides,
    },
  };
}

describe("Branches with work to push on Home", () => {
  it("lists unpushed local branches with commits ahead, Project, thread title, and Push", async () => {
    const user = userEvent.setup();
    const onPush = vi.fn();
    const view = branchesView([
      {
        checkoutId: "10000000-0000-4000-8000-000000000011",
        branch: "feature/home-widgets",
        commitsAhead: 2,
        projectName: "Octant",
        threadId: "20000000-0000-4000-8000-000000000011",
        threadTitle: "Add Home widgets",
      },
      {
        checkoutId: "10000000-0000-4000-8000-000000000012",
        branch: "main",
        commitsAhead: 1,
        projectName: "Docs",
      },
    ]);
    const read = vi.fn(async () => view);

    renderWidget("branches-to-push", "wide", withBranches({ read, onPush }));

    const tile = await findWidget("Branches with work to push");
    await waitFor(() => expect(tile.dataset.state).toBe("ready"));

    expect(within(tile).getByText("feature/home-widgets")).toBeVisible();
    expect(within(tile).getByText("2 commits ahead · Octant · Add Home widgets")).toBeVisible();
    expect(within(tile).getByText("main")).toBeVisible();
    expect(within(tile).getByText("1 commit ahead · Docs")).toBeVisible();
    expect(within(tile).getByText("2")).toBeVisible();
    expect(tile.querySelectorAll(".home-tile__slot")).toHaveLength(3);

    await user.click(
      within(tile).getByRole("button", { name: "Push feature/home-widgets in Octant" }),
    );
    expect(onPush).toHaveBeenCalledExactlyOnceWith(view.branches[0]);

    await user.click(within(tile).getByRole("button", { name: "Push main in Docs" }));
    expect(onPush).toHaveBeenCalledWith(view.branches[1]);
  });

  it("opens every branch past the tile's slots from See all", async () => {
    const user = userEvent.setup();
    const onPush = vi.fn();
    const view = branchesView(
      [1, 2, 3, 4].map((index) => ({
        checkoutId: `10000000-0000-4000-8000-00000000000${String(index)}`,
        branch: `feature/branch-${String(index)}`,
        commitsAhead: index,
      })),
    );
    renderWidget("branches-to-push", "wide", withBranches({ read: async () => view, onPush }));

    const tile = await findWidget("Branches with work to push");
    await waitFor(() => expect(tile.dataset.state).toBe("ready"));
    expect(within(tile).queryByText("feature/branch-4")).toBeNull();

    await user.click(
      within(tile).getByRole("button", { name: "See all of Branches with work to push" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Branches with work to push" });
    expect(within(dialog).getByText("feature/branch-4")).toBeVisible();

    await user.click(
      within(dialog).getByRole("button", { name: "Push feature/branch-4 in Octant" }),
    );
    expect(onPush).toHaveBeenCalledExactlyOnceWith(view.branches[3]);
  });

  it("distinguishes loading, empty, unavailable, and failed states inside the fixed box", async () => {
    const { rerenderWidget } = renderWidget(
      "branches-to-push",
      "wide",
      withBranches({ read: () => new Promise(() => undefined) }),
    );
    const tile = await findWidget("Branches with work to push");
    expect(tile.dataset.state).toBe("loading");
    expect(tile.querySelectorAll(".home-tile__slot")).toHaveLength(3);

    rerenderWidget(withBranches({ read: async () => branchesView([]) }));
    expect(
      await within(tile).findByText("No local branches have commits waiting to push."),
    ).toBeVisible();
    expect(tile.dataset.state).toBe("empty");

    rerenderWidget(
      withBranches({
        read: async () => {
          throw new CodeClientFailure({ category: "unauthorized", message: "Local only" }, 403);
        },
      }),
    );
    expect(
      await within(tile).findByText(
        "Branches with work to push are only checked on this computer.",
      ),
    ).toBeVisible();
    expect(tile.dataset.state).toBe("unavailable");

    rerenderWidget(
      withBranches({
        read: async () => {
          throw new Error("git crashed");
        },
      }),
    );
    expect(await within(tile).findByText("Octant could not check local branches.")).toBeVisible();
    expect(tile.dataset.state).toBe("failed");
    expect(within(tile).queryByText(/No local branches/)).toBeNull();
    expect(tile.querySelectorAll(".home-tile__slot")).toHaveLength(3);
  });

  it("hides See all and says why when unavailable on a remote window", async () => {
    renderWidget(
      "branches-to-push",
      "wide",
      boardSources({
        branchesToPush: {
          availability: {
            status: "unavailable",
            sentence: "Branches with work to push are only checked on this computer.",
          },
          read: undefined,
          onPush: vi.fn(),
        },
      }),
    );
    const tile = await findWidget("Branches with work to push");
    expect(
      within(tile).getByText("Branches with work to push are only checked on this computer."),
    ).toBeVisible();
    expect(within(tile).queryByRole("button", { name: /^See all/ })).toBeNull();
  });

  it("surfaces a failed state instead of empty when the host reports an incomplete zero-row scan", async () => {
    renderWidget(
      "branches-to-push",
      "wide",
      withBranches({
        read: async () => ({ ...branchesView([]), incomplete: true }),
      }),
    );
    const tile = await findWidget("Branches with work to push");
    expect(
      await within(tile).findByText("Octant could not check all local branches."),
    ).toBeVisible();
    expect(tile.dataset.state).toBe("failed");
    expect(within(tile).queryByText(/No local branches/)).toBeNull();
  });
});
