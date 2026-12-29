import { CheckoutThreadClientFailure } from "@octant/client-runtime/checkout-thread-client";
import { decodeCodeBranchesToPushView, type CodeBranchesToPushView } from "@octant/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  homeSources,
  findSection,
  NOW,
  PROJECT_ID,
  renderSection,
} from "../HomeSectionsView.test-fixtures";
import type { HomeReadSources } from "./sources";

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

function withBranches(overrides: Partial<HomeReadSources["branchesToPush"]> = {}): HomeReadSources {
  const base = homeSources();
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

    renderSection("branches-to-push", withBranches({ read, onPush }));

    const section = await findSection("Branches with work to push");
    await waitFor(() => expect(section.dataset.state).toBe("ready"));

    expect(within(section).getByText("feature/home-widgets")).toBeVisible();
    expect(within(section).getByText("2 commits ahead · Octant · Add Home widgets")).toBeVisible();
    expect(within(section).getByText("main")).toBeVisible();
    expect(within(section).getByText("1 commit ahead · Docs")).toBeVisible();
    expect(within(section).getByText("2")).toBeVisible();
    expect(section.querySelectorAll(".home-section__row")).toHaveLength(2);

    await user.click(
      within(section).getByRole("button", { name: "Push feature/home-widgets in Octant" }),
    );
    expect(onPush).toHaveBeenCalledExactlyOnceWith(view.branches[0]);

    await user.click(within(section).getByRole("button", { name: "Push main in Docs" }));
    expect(onPush).toHaveBeenCalledWith(view.branches[1]);
  });

  it("opens every branch past the section's own rows from See all", async () => {
    const user = userEvent.setup();
    const onPush = vi.fn();
    const view = branchesView(
      [1, 2, 3, 4, 5, 6].map((index) => ({
        checkoutId: `10000000-0000-4000-8000-00000000000${String(index)}`,
        branch: `feature/branch-${String(index)}`,
        commitsAhead: index,
      })),
    );
    renderSection("branches-to-push", withBranches({ read: async () => view, onPush }));

    const section = await findSection("Branches with work to push");
    await waitFor(() => expect(section.dataset.state).toBe("ready"));
    expect(within(section).queryByText("feature/branch-6")).toBeNull();

    await user.click(
      within(section).getByRole("button", { name: "See all of Branches with work to push" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Branches with work to push" });
    expect(within(dialog).getByText("feature/branch-6")).toBeVisible();

    await user.click(
      within(dialog).getByRole("button", { name: "Push feature/branch-6 in Octant" }),
    );
    expect(onPush).toHaveBeenCalledExactlyOnceWith(view.branches[5]);
  });

  it("says in Customize whether it is loading, empty, unavailable or failed", async () => {
    const { rerenderSection, unmount } = renderSection(
      "branches-to-push",
      withBranches({ read: () => new Promise(() => undefined) }),
      { arranged: true },
    );
    const section = await findSection("Branches with work to push");
    expect(section.dataset.state).toBe("loading");

    rerenderSection(withBranches({ read: async () => branchesView([]) }));
    expect(
      await within(section).findByText("No local branches have commits waiting to push."),
    ).toBeVisible();
    expect(section.dataset.state).toBe("empty");

    rerenderSection(
      withBranches({
        read: async () => {
          throw new CheckoutThreadClientFailure(
            { category: "unauthorized", message: "Local only" },
            403,
          );
        },
      }),
    );
    expect(
      await within(section).findByText(
        "Branches with work to push are only checked on this computer.",
      ),
    ).toBeVisible();
    expect(section.dataset.state).toBe("unavailable");

    unmount();
    renderSection(
      "branches-to-push",
      withBranches({
        read: async () => {
          throw new Error("git crashed");
        },
      }),
      { arranged: true },
    );
    const failed = await findSection("Branches with work to push");
    expect(await within(failed).findByText("Octant could not check local branches.")).toBeVisible();
    expect(failed.dataset.state).toBe("failed");
    expect(within(failed).queryByText(/No local branches/)).toBeNull();
  });

  it("hides See all and says why in Customize when unavailable on a remote window", async () => {
    renderSection(
      "branches-to-push",
      homeSources({
        branchesToPush: {
          availability: {
            status: "unavailable",
            sentence: "Branches with work to push are only checked on this computer.",
          },
          read: undefined,
          onPush: vi.fn(),
        },
      }),
      { arranged: true },
    );
    const section = await findSection("Branches with work to push");
    expect(
      within(section).getByText("Branches with work to push are only checked on this computer."),
    ).toBeVisible();
    expect(within(section).queryByRole("button", { name: /^See all/ })).toBeNull();
  });

  it("surfaces a failed state instead of empty when the host reports an incomplete zero-row scan", async () => {
    renderSection(
      "branches-to-push",
      withBranches({
        read: async () => ({ ...branchesView([]), incomplete: true }),
      }),
    );
    expect(await screen.findByText("Octant could not check all local branches.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.queryByText(/No local branches/)).toBeNull();
  });
});
