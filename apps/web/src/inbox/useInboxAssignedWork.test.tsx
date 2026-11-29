import type { GithubAssignedWorkItem, GithubCatalogueReadResponse } from "@octant/contracts";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assignedWorkSeenKey } from "./inboxModel";
import { markInboxKeySeen } from "./inboxSeen";
import type { AssignedLinearIssuesList } from "./loadAssignedLinearIssues";
import { useInboxAssignedWork } from "./useInboxAssignedWork";

function item(number: number): GithubAssignedWorkItem {
  return {
    category: "review-request",
    owner: "octant-fixtures",
    name: "inbox-count",
    number,
    title: `Item ${String(number)}`,
    author: "octant-fixtures",
    url: `https://github.com/octant-fixtures/inbox-count/pull/${String(number)}`,
    updatedAt: "2026-11-28T10:00:00.000Z",
  };
}

function githubAnswer(
  items: ReadonlyArray<GithubAssignedWorkItem>,
): () => Promise<GithubCatalogueReadResponse> {
  return () =>
    Promise.resolve({
      kind: "assigned-work",
      page: { items, freshness: { status: "fresh" } },
    } as GithubCatalogueReadResponse);
}

const noLinear = (): Promise<AssignedLinearIssuesList> =>
  Promise.resolve({ rows: [], hasNextPage: false, truncated: false });

afterEach(() => {
  globalThis.localStorage.clear();
});

describe("the rail's Inbox count", () => {
  it("counts the GitHub rows the Inbox shows as unseen before the Inbox is opened, and drops one when it is seen", async () => {
    const items = [item(1), item(2), item(3)];
    const { result } = renderHook(() =>
      useInboxAssignedWork({
        loadGithub: githubAnswer(items),
        loadLinear: noLinear,
        githubAvailable: true,
        linearAvailable: false,
      }),
    );

    await waitFor(() => expect(result.current.unseenCount).toBe(3));
    const [first] = items;
    if (first === undefined) throw new Error("fixture has items");
    act(() => markInboxKeySeen(assignedWorkSeenKey(first)));
    expect(result.current.unseenCount).toBe(2);
  });

  it("counts nothing from GitHub where this window may not read it, as the Inbox lists nothing", async () => {
    const loadGithub = vi.fn(githubAnswer([item(4)]));
    const { result } = renderHook(() =>
      useInboxAssignedWork({
        loadGithub,
        loadLinear: noLinear,
        githubAvailable: false,
        linearAvailable: false,
      }),
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(loadGithub).not.toHaveBeenCalled();
    expect(result.current.unseenCount).toBe(0);
  });
});
