import { decodeThreadId } from "@octant/contracts/thread-id";
import {
  decodeCodeCheckoutId,
  decodeCodeRelativePath,
  decodeCodeRepositoryId,
} from "@octant/contracts/checkout-threads";
import { decodeBindingRevisionId, decodeProjectId } from "@octant/contracts/projects";
import { describe, expect, it } from "vitest";
import {
  preflightBranchIntegration,
  reviewBranchIntegrationOrder,
  type BranchIntegrationReview,
  type BranchIntegrationSourceObservation,
  type BranchIntegrationStep,
} from "./parallelRunPolicy";

const scope = {
  projectId: decodeProjectId("11111111-1111-4111-8111-111111111111"),
  bindingRevisionId: decodeBindingRevisionId("22222222-2222-4222-8222-222222222222"),
  repositoryId: decodeCodeRepositoryId(`repo_${"a".repeat(64)}`),
};
const base = { branch: "main", commit: "a".repeat(40) };
const acceptanceCriteria = "Parse ranges and round-trip the examples.";

function source(branch: string, id: number) {
  return {
    threadId: decodeThreadId(`33333333-3333-4333-8333-33333333333${id}`),
    checkoutId: decodeCodeCheckoutId(`44444444-4444-4444-8444-44444444444${id}`),
    branch,
    commit: String(id).repeat(40),
  };
}
const parser = source("feature/parser", 1);
const formatter = source("feature/formatter", 2);
const examples = source("docs/examples", 3);
const review = { ...scope, base, acceptanceCriteria, sources: [parser, formatter, examples] };

function observe(
  pin: BranchIntegrationReview["sources"][number],
): BranchIntegrationSourceObservation {
  return {
    ...scope,
    ...pin,
    worktree: { head: { kind: "branch", name: pin.branch, oid: pin.commit }, status: [] },
  };
}

function check(selection: BranchIntegrationReview) {
  return preflightBranchIntegration(selection, {
    ...selection,
    sources: selection.sources.map(observe),
  });
}

const current = { ...review, sources: review.sources.map(observe) };

function checkSecond(changes: Partial<BranchIntegrationSourceObservation>) {
  return preflightBranchIntegration(review, {
    ...current,
    sources: [observe(parser), { ...observe(formatter), ...changes }, observe(examples)],
  });
}

describe("branch integration order", () => {
  function order(...steps: BranchIntegrationStep[]) {
    const sources = steps.map(({ commit }, index) => ({
      ...source(`part/${index}`, index + 1),
      commit,
    }));
    const selection = check({ ...review, sources });
    if (selection.kind !== "ready") throw new Error(selection.message);
    return reviewBranchIntegrationOrder(selection, steps);
  }

  const first = {
    state: "clean",
    commit: parser.commit,
    tree: "b".repeat(40),
    dependsOn: [],
  } as const;
  const second = { ...first, commit: formatter.commit };
  const third = { ...first, commit: examples.commit };
  const alias = { state: "included", commit: parser.commit, dependsOn: [] } as const;

  it("refuses a repeated commit marked included with a leftover merge tree", () => {
    expect(order(first, alias, third)).toMatchObject({ kind: "checked" });
    const ambiguous = { ...first, state: "included" as const };
    expect(order(first, ambiguous, third)).toMatchObject({
      kind: "refused",
      reason: "invalid-order",
      step: 2,
    });
  });

  it("refuses a cycle introduced through two repeated commits", () => {
    expect(
      order(
        first,
        second,
        { ...alias, dependsOn: [2] },
        { ...alias, commit: second.commit, dependsOn: [1] },
      ),
    ).toMatchObject({ kind: "refused", reason: "invalid-order", step: 3 });
  });

  it("refuses different ancestors of the same commit even when the counts match", () => {
    expect(
      order(second, third, { ...first, dependsOn: [1] }, { ...alias, dependsOn: [2] }),
    ).toMatchObject({ kind: "refused", reason: "invalid-order", step: 4 });
  });

  it("refuses two dependencies that name the same ancestor commit", () => {
    expect(order(first, alias, { ...second, dependsOn: [1, 2] })).toMatchObject({
      kind: "refused",
      reason: "invalid-order",
      step: 3,
    });
  });

  it("accepts different branches naming the same later ancestor", () => {
    expect(
      order(
        { ...third, dependsOn: [2, 4] },
        { ...alias, dependsOn: [3] },
        { ...alias, commit: second.commit },
        { ...alias, commit: second.commit },
        { ...alias, dependsOn: [4] },
      ),
    ).toMatchObject({ kind: "checked" });
  });
});

describe("branch integration preflight", () => {
  it("returns the reviewed base, criteria and source links in the person's order", () => {
    const result = check(review);
    expect(result).toEqual({ kind: "ready", ...review });
    if (result.kind !== "ready") throw new Error("Expected a ready selection");
    expect(result.base).not.toBe(base);
    expect(result.sources[0]).not.toBe(parser);
  });

  it.each([1, 2, 6, 7])("checks the selection size with %i sources", (count) => {
    const sources = Array.from({ length: count }, (_, i) => source(`part/${i}`, i + 1));
    expect(check({ ...review, sources })).toMatchObject(
      count === 1 || count === 7 ? { kind: "refused", reason: "source-count" } : { kind: "ready" },
    );
  });

  it("accepts distinct branches at one commit and full SHA-256 pins", () => {
    const commit = "b".repeat(64);
    expect(
      check({
        ...review,
        base: { ...base, commit: "a".repeat(64) },
        sources: [parser, formatter].map((pin) => ({ ...pin, commit })),
      }),
    ).toMatchObject({ kind: "ready" });
  });

  it("keeps exact existing branch names beyond the generated name limit", () => {
    const existing = source(`Feature/${"a".repeat(120)}`, 4);
    expect(check({ ...review, sources: [parser, existing] })).toMatchObject({
      kind: "ready",
      sources: [parser, existing],
    });
  });

  it("rejects the base as a source and any repeated branch, checkout or thread", () => {
    for (const duplicate of [
      base,
      { branch: parser.branch },
      { checkoutId: parser.checkoutId },
      { threadId: parser.threadId },
    ]) {
      expect(check({ ...review, sources: [parser, { ...formatter, ...duplicate }] })).toMatchObject(
        {
          kind: "refused",
          reason: "duplicate-source",
          step: 2,
        },
      );
    }
  });

  it.each(["", " ", "HEAD", "refs/heads/main", "main~1", "a/../b", "feature//a", "a.lock/b"])(
    "requires a branch name for %j",
    (branch) => {
      expect(check({ ...review, base: { ...base, branch } })).toMatchObject({
        reason: "invalid-base",
      });
      expect(check({ ...review, sources: [parser, { ...formatter, branch }] })).toMatchObject({
        reason: "invalid-source",
        step: 2,
      });
    },
  );

  it.each(["", "a".repeat(7), "b".repeat(41), "z".repeat(40), "0".repeat(40)])(
    "refuses invalid commit %j even when observations match",
    (commit) => {
      expect(check({ ...review, base: { ...base, commit } })).toMatchObject({
        reason: "invalid-base",
      });
      expect(check({ ...review, sources: [parser, { ...formatter, commit }] })).toMatchObject({
        reason: "invalid-source",
        step: 2,
      });
    },
  );

  it("requires a single object format within the repository", () => {
    expect(
      check({ ...review, sources: [parser, { ...formatter, commit: "a".repeat(64) }] }),
    ).toMatchObject({ reason: "invalid-source", step: 2 });
  });

  it("requires criteria and refuses edits to the reviewed selection", () => {
    expect(check({ ...review, acceptanceCriteria: " \n " })).toMatchObject({
      reason: "missing-criteria",
    });
    for (const changes of [
      { acceptanceCriteria: "Only parse ranges" },
      { sources: current.sources.slice(0, 2) },
      { sources: current.sources.toReversed() },
    ]) {
      expect(preflightBranchIntegration(review, { ...current, ...changes })).toMatchObject({
        kind: "refused",
        reason: "selection-changed",
      });
    }
    expect(checkSecond({ threadId: examples.threadId })).toMatchObject({
      reason: "selection-changed",
      step: 2,
    });
    expect(checkSecond({ checkoutId: examples.checkoutId })).toMatchObject({
      reason: "selection-changed",
      step: 2,
    });
  });

  it("checks the live Project, binding and repository of the base and every source", () => {
    for (const change of [
      { projectId: decodeProjectId("55555555-5555-4555-8555-555555555555") },
      { repositoryId: decodeCodeRepositoryId(`repo_${"c".repeat(64)}`) },
      { bindingRevisionId: decodeBindingRevisionId("66666666-6666-4666-8666-666666666666") },
    ]) {
      expect(preflightBranchIntegration(review, { ...current, ...change })).toMatchObject({
        reason: "scope-changed",
      });
      expect(checkSecond(change)).toMatchObject({ reason: "scope-changed", step: 2 });
    }
  });

  it("refuses missing and moved refs even with clean worktrees", () => {
    expect(preflightBranchIntegration(review, { ...current, base: undefined })).toMatchObject({
      reason: "base-unavailable",
    });
    for (const change of [{ branch: "next" }, { commit: "c".repeat(40) }]) {
      expect(
        preflightBranchIntegration(review, { ...current, base: { ...base, ...change } }),
      ).toMatchObject({ reason: "base-moved" });
    }
    expect(
      preflightBranchIntegration(review, {
        ...current,
        sources: [observe(parser), undefined, observe(examples)],
      }),
    ).toMatchObject({ reason: "source-unavailable", step: 2 });
    expect(checkSecond({ commit: "c".repeat(40) })).toMatchObject({
      reason: "source-moved",
      step: 2,
    });
  });

  it("refuses a missing, detached, switched or moved worktree even when the ref still matches", () => {
    expect(checkSecond({ worktree: undefined })).toMatchObject({
      reason: "worktree-unavailable",
      step: 2,
    });
    for (const head of [
      { kind: "detached", oid: formatter.commit },
      { kind: "unborn", name: formatter.branch },
      { kind: "branch", name: parser.branch, oid: formatter.commit },
      { kind: "branch", name: formatter.branch, oid: "c".repeat(40) },
    ] as const) {
      expect(checkSecond({ worktree: { head, status: [] } })).toMatchObject({
        reason: "worktree-moved",
        step: 2,
      });
    }
  });

  it.each([
    ["M", " "],
    [" ", "M"],
    ["?", "?"],
    ["U", "U"],
  ])(
    "identifies the source with Git status %s%s and returns no partial plan",
    (index, worktree) => {
      const result = checkSecond({
        worktree: {
          head: { kind: "branch", name: formatter.branch, oid: formatter.commit },
          status: [{ path: decodeCodeRelativePath("example.ts"), index, worktree }],
        },
      });
      expect(result).toMatchObject({
        kind: "refused",
        reason: "source-dirty",
        step: 2,
        message: expect.stringMatching(/untracked/i),
      });
      // The step is a field; the words leave naming the source to who shows them.
      expect(result).not.toMatchObject({ message: expect.stringMatching(/source \d/i) });
      expect(result).not.toHaveProperty("sources");
    },
  );
});
