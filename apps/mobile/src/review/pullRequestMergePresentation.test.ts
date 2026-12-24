import {
  decodeCodeProjectPullRequestSwitchesView,
  decodeCodeProjectPullRequestMergeOutcome,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  mergeConfirmationCopy,
  mergeOutcomeCopy,
  stackMergeOutcomeCopy,
  mergeWhenReadyOutcomeCopy,
  testSkipNotice,
} from "./pullRequestMergePresentation";

describe("pull-request merge wording on the phone", () => {
  it("keeps the notice short, marks partial evidence and masks names and paths", () => {
    const skip = {
      title: "accepts token=private-value",
      path: "person@example.org/spec.ts",
      line: 2,
    };
    const notice = testSkipNotice({
      layer: "!7",
      truncated: true,
      skips: [skip, skip, skip, { ...skip, title: "fourth test" }],
    });
    expect(notice).toContain("Possible new test skips in the partial diff");
    expect(notice).toContain("!7 accepts");
    expect(notice).not.toMatch(/private-value|person@example|fourth test/);
    expect(notice).toContain("And 1 more");
    expect(testSkipNotice(undefined, { skips: [], truncated: true })).toBeUndefined();
  });

  it("names the head the person is confirming, and what Merge when ready leaves to GitHub", () => {
    const head = "9".repeat(40);
    expect(mergeConfirmationCopy("merge", 12, head)).toContain("(9999999)");
    expect(mergeConfirmationCopy("when-ready", 12, head)).toContain("once its required checks");
  });

  it("says plainly why the host refused a merge", () => {
    expect(mergeOutcomeCopy({ status: "refused", reason: "checks-not-passing" })).toBe(
      "Merge refused: the required checks have not all passed.",
    );
    expect(mergeOutcomeCopy({ status: "refused", reason: "stale" })).toContain("changed");
    expect(mergeOutcomeCopy({ status: "unavailable", reason: "unauthenticated" })).toContain(
      "sign-in",
    );
  });

  it("reports an unsupported repository instead of pretending Merge when ready is on", () => {
    expect(
      mergeWhenReadyOutcomeCopy({ status: "unsupported", reason: "auto-merge-not-allowed" }),
    ).toContain("does not allow auto-merge");
    expect(mergeWhenReadyOutcomeCopy({ status: "refused", reason: "not-authorized" })).toContain(
      "not confirmed",
    );
  });

  it("says plainly that nothing merged when the host asked for an owner unlock this phone did not give", () => {
    expect(mergeOutcomeCopy({ status: "owner-unlock-required", reason: "expired" })).toBe(
      "The unlock ran out after 60 seconds. Unlock again. Nothing merged.",
    );
    expect(
      mergeWhenReadyOutcomeCopy({ status: "owner-unlock-not-given", reason: "cancelled" }),
    ).toBe("You cancelled the unlock. Nothing merged.");
  });
});

it("keeps a GitLab train hold and a partially merged stack distinct from a completed merge", () => {
  expect(
    mergeOutcomeCopy(
      decodeCodeProjectPullRequestMergeOutcome({
        status: "merged",
        number: 12,
        method: "merge",
        mergedAt: "2026-12-14T12:00:00.000Z",
      }),
      "gitlab",
    ),
  ).toBe("Merged !12.");
  expect(
    stackMergeOutcomeCopy(
      { status: "stopped", merged: [12], stoppedAt: 13, outcome: { status: "not-landed" } },
      "gitlab",
    ),
  ).toContain("Merged !12. GitLab accepted !13");
  expect(
    mergeWhenReadyOutcomeCopy(
      {
        status: "applied",
        view: decodeCodeProjectPullRequestSwitchesView({
          version: 1,
          target: {
            forge: "gitlab",
            projectId: "20000000-0000-4000-8000-000000000002",
            repositoryOwner: "team/tools",
            repositoryName: "app",
            number: 12,
          },
          autoFix: { status: "off" },
          mergeWhenReady: { status: "merged", observedAt: "2026-12-14T12:00:00.000Z" },
          generatedAt: "2026-12-14T12:00:00.000Z",
        }),
      },
      "gitlab",
    ),
  ).toContain("Merged !12");
});
