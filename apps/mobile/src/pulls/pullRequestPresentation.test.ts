import { DEFAULT_PULL_REQUEST_VIEW_FILTER } from "./savedPullRequestViews";
import { decodeCodeProjectPullRequestRow, type CodeProjectPullRequestRow } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { STATUS_GLYPH_ICONS } from "../ui/statusPresentation";
import {
  PULL_REQUEST_CHECK,
  pullRequestReviewTone,
  pullRequestChecks,
  filterAndSortMobilePullRequests,
  pullRequestKey,
  pullRequestStackForRow,
  reconcileHostPullRequestLists,
  pullRequestRowAttention,
  pullRequestStateMark,
} from "./pullRequestPresentation";

it("uses the same tones for check summaries, individual runs and reviews", () => {
  for (const [check, summary] of [
    ["pending", "pending"],
    ["success", "passing"],
    ["failure", "failing"],
    ["neutral", "unknown"],
    ["unknown", "unknown"],
  ] as const) {
    expect(PULL_REQUEST_CHECK[check].tone).toBe(pullRequestChecks(row({ checks: summary })).tone);
  }
  expect(pullRequestReviewTone("approved")).toBe("positive");
  expect(pullRequestReviewTone("changes-requested")).toBe("negative");
  expect(pullRequestReviewTone("pending")).toBe("neutral");
  expect(pullRequestReviewTone("dismissed")).toBe("neutral");
});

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
  it("keeps the list and detail meter identical when only the failed checks are named", () => {
    const listed = row({
      checks: "failing",
      checkCounts: { passed: 4, total: 6 },
      failingChecks: [{ name: "build" }, { name: "test" }],
    });
    const detail = pullRequestChecks(listed, {
      headSha: "a".repeat(40),
      checks: [
        { name: "build", state: "failure" },
        { name: "test", state: "failure" },
      ],
    });
    expect(detail).toMatchObject({
      tone: "negative",
      partial: true,
      meter: { passed: 4, failed: 2, pending: 0, total: 6 },
    });
    expect(detail.meter).toEqual(pullRequestChecks(listed).meter);
    expect(detail.label).toBe(pullRequestChecks(listed).label);
  });

  it("uses fresh counts, keeps running and failed segments separate and excludes skipped runs", () => {
    const detail = pullRequestChecks(
      row({ checks: "passing", checkCounts: { passed: 2, total: 2 } }),
      {
        headSha: "a".repeat(40),
        checkCounts: { passed: 1, total: 3 },
        checks: [
          { name: "a", state: "failure" },
          { name: "b", state: "pending" },
          { name: "c", state: "success" },
          { name: "d", state: "neutral" },
        ],
      },
    );
    expect(detail).toMatchObject({
      tone: "negative",
      partial: false,
      meter: { passed: 1, failed: 1, pending: 1, total: 3 },
    });
  });

  it("does not carry counts across heads or turn a partial slice into a passing result", () => {
    const listed = row({
      headSha: "a".repeat(40),
      checks: "passing",
      checkCounts: { passed: 6, total: 6 },
    });
    const observed = {
      headSha: "b".repeat(40),
      checks: [{ name: "test", state: "pending" as const }],
    };
    expect(pullRequestChecks(listed, observed)).toMatchObject({
      tone: "progress",
      meter: { passed: 0, failed: 0, pending: 1, total: 1 },
    });
    expect(pullRequestChecks(listed, { ...observed, checksTruncated: true })).toMatchObject({
      partial: true,
      meter: undefined,
    });
  });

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
