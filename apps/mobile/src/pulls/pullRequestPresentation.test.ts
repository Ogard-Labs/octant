import { DEFAULT_PULL_REQUEST_VIEW_FILTER } from "./savedPullRequestViews";
import { decodeCodeProjectPullRequestRow, type CodeProjectPullRequestRow } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { STATUS_GLYPH_ICONS } from "../ui/statusPresentation";
import {
  pullRequestChecks,
  filterAndSortMobilePullRequests,
  pullRequestKey,
  pullRequestStackForRow,
  reconcileHostPullRequestLists,
  pullRequestRowAttention,
  pullRequestStateMark,
} from "./pullRequestPresentation";

const row = (fields: Partial<CodeProjectPullRequestRow>): CodeProjectPullRequestRow =>
  decodeCodeProjectPullRequestRow({
    projectId: "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b",
    projectName: "octant",
    repositoryOwner: "octant",
    repositoryName: "octant",
    number: 12,
    title: "Tidy the inbox",
    draft: false,
    state: "open",
    mergeability: "unknown",
    author: "someone",
    baseBranch: "main",
    headBranch: "feature/tidy",
    updatedAt: "2026-12-01T10:00:00Z",
    checks: "unknown",
    review: "none",
    linkedThreads: [],
    ...fields,
  });

describe("a pull request's state mark", () => {
  it("takes its glyph and colour from the pull request's state alone", () => {
    const open = pullRequestStateMark(row({}));
    for (const checks of ["passing", "failing", "pending", "unknown"] as const)
      for (const review of ["approved", "changes-requested", "pending", "none", "unknown"] as const)
        for (const mergeability of ["mergeable", "conflicting", "unknown"] as const)
          expect(pullRequestStateMark(row({ checks, review, mergeability }))).toEqual(open);
    expect(open.state).toBe("open");
    expect(pullRequestStateMark(row({ draft: true })).state).toBe("draft");
    expect(pullRequestStateMark(row({ state: "merged" })).state).toBe("merged");
    expect(pullRequestStateMark(row({ state: "closed" })).state).toBe("closed");
  });

  it("names a draft and a closed pull request in words, so its colour never stands alone", () => {
    expect(pullRequestRowAttention(row({ draft: true }))?.label).toBe("Draft");
    expect(pullRequestRowAttention(row({ state: "closed" }))?.label).toBe("Closed");
    expect(pullRequestRowAttention(row({ state: "merged" }))?.label).toBe("Merged");
  });
});

describe("a pull request's checks", () => {
  it("draws running checks and unknown checks with different glyphs", () => {
    const running = pullRequestChecks(row({ checks: "pending" }));
    const unknown = pullRequestChecks(row({ checks: "unknown" }));
    expect(STATUS_GLYPH_ICONS[running.glyph]).not.toBe(STATUS_GLYPH_ICONS[unknown.glyph]);
  });

  it("draws running checks in the in-progress tone, not amber", () => {
    expect(pullRequestChecks(row({ checks: "pending" })).tone).toBe("progress");
    expect(pullRequestRowAttention(row({ checks: "pending" }))).toMatchObject({ tone: "progress" });
    expect(pullRequestRowAttention(row({ review: "pending" }))).toMatchObject({ tone: "neutral" });
  });
});

describe("merge requests beside pull requests", () => {
  it("matches Needs my review on the exact forge and host and never joins a stack across forges", () => {
    const mr = row({ forge: "gitlab", reviewRequestedFrom: ["Rory"] });
    const pr = row({
      reviewRequestedFrom: ["Rory"],
      baseBranch: mr.headBranch,
      headBranch: "other",
    });
    const hostId = "studio";
    const snapshots = reconcileHostPullRequestLists({
      previous: new Map(),
      health: [],
      hostIds: [hostId],
      incoming: [
        {
          status: "ready",
          hostId,
          projects: [
            {
              kind: "connected",
              projectId: mr.projectId,
              projectName: mr.projectName,
              repositoryOwner: mr.repositoryOwner,
              repositoryName: mr.repositoryName,
              forge: "gitlab",
              host: "gitlab.example.org",
            },
          ],
          rows: [mr, pr],
          freshness: { status: "fresh" },
          truncated: false,
        },
      ],
    });
    const matching = (forge: "github" | "gitlab", host: string) =>
      filterAndSortMobilePullRequests({
        snapshots,
        filter: { ...DEFAULT_PULL_REQUEST_VIEW_FILTER, reviewFilter: "needs-my-review" },
        viewerLogins: new Map([[hostId, [{ forge, host, login: "rory" }]]]),
      });
    expect(matching("github", "gitlab.example.org")).toEqual([]);
    expect(matching("gitlab", "gitlab.com")).toEqual([]);
    expect(matching("gitlab", "gitlab.example.org")).toEqual([
      { hostId, row: mr, forgeHost: "gitlab.example.org" },
    ]);
    expect(pullRequestKey({ hostId, row: mr })).not.toBe(pullRequestKey({ hostId, row: pr }));
    expect(pullRequestStackForRow(mr, [pr, mr])).toEqual([]);
  });
});
