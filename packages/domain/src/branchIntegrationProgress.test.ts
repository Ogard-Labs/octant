import {
  decodeCodeCheckoutId,
  decodeCodeCheckoutIdentity,
  decodeWorktreeReceiptId,
} from "@octant/contracts/code";
import { decodeCodeBranchPreview } from "@octant/contracts/code-branch-preview";
import { describe, expect, it } from "vitest";
import {
  assessBranchIntegrationProgress,
  type BranchIntegrationProgress,
} from "./parallelRunPolicy";

const id = (n: number) => `12345678-1234-4234-8234-${String(n).padStart(12, "0")}`;
const oid = (n: number) => n.toString(16).padStart(40, "0");
const revision = "a".repeat(64);
const repositoryId = `repo_${"a".repeat(64)}`;
const preview = decodeCodeBranchPreview({
  kind: "preview",
  revision,
  projectId: id(1),
  bindingRevisionId: id(2),
  repositoryId,
  base: { branch: "main", commit: oid(1) },
  acceptanceCriteria: "Parse, format and run examples.",
  sources: ["parser", "formatter", "examples"].map((branch, i) => ({
    threadId: id(10 + i),
    checkoutId: id(20 + i),
    branch,
    commit: oid(2 + i),
    state: "clean",
    dependsOn: [],
  })),
});
if (preview.kind !== "preview") throw new Error(preview.message);
const sources = preview.sources;
const destination = {
  branch: "integration",
  checkoutId: decodeCodeCheckoutId(id(30)),
  receiptId: decodeWorktreeReceiptId(id(31)),
};

function checkout(commit: string, overrides: Readonly<Record<string, unknown>> = {}) {
  return decodeCodeCheckoutIdentity({
    id: destination.checkoutId,
    kind: "managed-worktree",
    availability: "available",
    repositoryId,
    ownershipReceiptId: destination.receiptId,
    head: { kind: "branch", name: destination.branch, oid: commit },
    observedAt: "2026-07-20T22:00:00.000Z",
    ...overrides,
  });
}
function merge(index: number) {
  const source = sources[index];
  if (!source) throw new Error("Missing fixture source");
  const commit = oid(10 + index);
  return {
    threadId: source.threadId,
    kind: "merged" as const,
    parents: [index === 0 ? oid(1) : oid(9 + index), source.commit],
    commit,
    tree: oid(20 + index),
    reviewedTree: oid(20 + index),
    attempt: 1,
    check: { attempt: 1, commit, revision, result: "passed" as const },
  };
}
const first = merge(0);
const second = merge(1);
const third = merge(2);

function progress(
  steps: BranchIntegrationProgress["steps"],
  head = first.commit,
): BranchIntegrationProgress {
  return { revision, destination, checkout: checkout(head), clean: true, control: "active", steps };
}

describe("ordered integration recovery from host observations", () => {
  it("rebuilds every prefix twice without repeating a source or changing the review", () => {
    const steps = [first, second, third];
    const before = structuredClone(preview);
    for (const count of [0, 1, 2, 3]) {
      const head = steps[count - 1]?.commit ?? oid(1);
      const facts = progress(steps.slice(0, count), head);
      const expected =
        count === 3 ? { kind: "verified", head } : { kind: "remaining", step: count + 1, head };
      for (let i = 0; i < 2; i++) {
        expect(assessBranchIntegrationProgress(preview, structuredClone(facts))).toEqual(expected);
      }
    }
    expect(preview).toEqual(before);
  });

  it("parks interrupted and conflicting steps, accepts only the reviewed resolution and checks it before advancing", () => {
    for (const kind of ["conflict", "uncertain"] as const) {
      const held = { kind, threadId: second.threadId };
      const facts = { ...progress([first, held]), clean: false };
      expect(assessBranchIntegrationProgress(preview, facts)).toMatchObject({
        kind: "held",
        reason: kind,
        step: 2,
      });
      expect(
        assessBranchIntegrationProgress(preview, { ...facts, steps: [first, held, third] }),
      ).toMatchObject({ kind: "refused" });
    }
    for (const replacement of [
      { ...second, parents: second.parents.toReversed() },
      { ...second, parents: [...second.parents, oid(99)] },
      { ...second, parents: [oid(1), oid(3)] },
      { ...second, tree: oid(99) },
      { ...second, threadId: first.threadId },
      { ...second, commit: first.commit },
      { ...second, commit: "0".repeat(40) },
      { ...second, commit: "a".repeat(64) },
      { ...second, tree: "0".repeat(40), reviewedTree: "0".repeat(40) },
      third,
    ]) {
      expect(
        assessBranchIntegrationProgress(preview, progress([first, replacement], second.commit)),
      ).toMatchObject({ kind: "refused", step: 2 });
    }
    expect(
      assessBranchIntegrationProgress(preview, progress([first, second], second.commit)),
    ).toEqual({ kind: "remaining", step: 3, head: second.commit });
  });

  it("holds failed and interrupted checks and rejects stale, late or out-of-order results", () => {
    expect(
      assessBranchIntegrationProgress(
        preview,
        progress([first, { ...second, check: undefined }], second.commit),
      ),
    ).toEqual({ kind: "held", reason: "unchecked", step: 2, head: second.commit });
    for (const result of ["failed", "interrupted"] as const) {
      const failed = { ...second, check: { ...second.check, result } };
      expect(
        assessBranchIntegrationProgress(preview, progress([first, failed], second.commit)),
      ).toEqual({
        kind: "held",
        reason: result,
        step: 2,
        head: second.commit,
      });
      expect(
        assessBranchIntegrationProgress(preview, progress([first, failed, third], third.commit)),
      ).toMatchObject({ kind: "refused", step: 2 });
    }
    for (const changes of [
      { commit: first.commit },
      { revision: "b".repeat(64) },
      { attempt: 1 },
    ]) {
      const retried = { ...second, attempt: 2, check: { ...second.check, attempt: 2, ...changes } };
      expect(
        assessBranchIntegrationProgress(preview, progress([first, retried], second.commit)),
      ).toMatchObject({ kind: "refused", step: 2 });
    }
    const retried = { ...second, attempt: 2, check: { ...second.check, attempt: 2 } };
    expect(
      assessBranchIntegrationProgress(preview, progress([first, retried, third], third.commit)),
    ).toEqual({ kind: "verified", head: third.commit });
  });

  it("never advances with an altered review, changed destination, lost access, pause or cancellation", () => {
    const facts = progress([first]);
    const assess = (changes: Partial<BranchIntegrationProgress>) =>
      assessBranchIntegrationProgress(preview, { ...facts, ...changes });
    for (const changes of [
      { revision: "b".repeat(64) },
      { clean: false },
      { checkout: undefined },
      { checkout: checkout(oid(1)) },
      { checkout: checkout(first.commit, { ownershipReceiptId: id(99) }) },
      { checkout: checkout(first.commit, { id: id(99) }) },
      { checkout: checkout(first.commit, { repositoryId: `repo_${"c".repeat(64)}` }) },
      { checkout: checkout(first.commit, { availability: "waiting" }) },
      { checkout: checkout(first.commit, { head: { kind: "detached", oid: first.commit } }) },
      { steps: [first, second, third, first] },
    ])
      expect(assess(changes)).toMatchObject({ kind: "refused" });
    const source = sources[0];
    if (!source) throw new Error("Missing parser");
    expect(
      assess({
        destination: { ...destination, checkoutId: source.checkoutId },
        checkout: checkout(first.commit, { id: source.checkoutId }),
      }),
    ).toMatchObject({ kind: "refused" });
    for (const branch of ["main", "parser"]) {
      expect(
        assess({
          destination: { ...destination, branch },
          checkout: checkout(first.commit, {
            head: { kind: "branch", name: branch, oid: first.commit },
          }),
        }),
      ).toMatchObject({ kind: "refused" });
    }
    for (const control of ["paused", "cancelled"] as const) {
      expect(assess({ control })).toEqual({ kind: "held", reason: control });
    }
    expect(
      assessBranchIntegrationProgress({ kind: "refused", message: "Access lost" }, facts),
    ).toMatchObject({ kind: "refused" });
  });

  it("keeps already included sources in the order without advancing the destination head", () => {
    const current = {
      ...preview,
      sources: sources.map((s, i) => (i === 1 ? { ...s, state: "included" as const } : s)),
    };
    const included = { threadId: second.threadId, kind: "included" as const };
    expect(assessBranchIntegrationProgress(current, progress([first, included]))).toEqual({
      kind: "remaining",
      step: 3,
      head: first.commit,
    });
    expect(assessBranchIntegrationProgress(preview, progress([first, included]))).toMatchObject({
      kind: "refused",
      step: 2,
    });
    expect(
      assessBranchIntegrationProgress(current, progress([first, second], second.commit)),
    ).toMatchObject({ kind: "refused", step: 2 });
    const unchanged = {
      ...preview,
      sources: sources.map((s) => ({ ...s, state: "included" as const })),
    };
    expect(
      assessBranchIntegrationProgress(
        unchanged,
        progress(
          sources.map(({ threadId }) => ({ kind: "included", threadId })),
          preview.base.commit,
        ),
      ),
    ).toEqual({ kind: "unchanged", head: preview.base.commit });
  });

  it("refuses an inconsistent plan even when the observed prefix and revision match", () => {
    const [parser, formatter, examples] = sources;
    if (!parser || !formatter || !examples) throw new Error("Missing fixture source");
    for (const plan of [
      [parser],
      [parser, { ...formatter, branch: preview.base.branch }],
      [parser, { ...formatter, checkoutId: parser.checkoutId }],
      [parser, { ...formatter, threadId: parser.threadId }],
      [parser, { ...formatter, commit: preview.base.commit }],
      [parser, { ...formatter, commit: parser.commit }],
      [parser, { ...formatter, dependsOn: [2] }],
      [parser, { ...formatter, dependsOn: [3] }],
      [parser, { ...formatter, dependsOn: [1, 1] }],
      [
        { ...parser, state: "included" as const },
        { ...formatter, dependsOn: [1] },
      ],
      [parser, { ...formatter, state: "included" as const, dependsOn: [1] }],
      [{ ...parser, dependsOn: [2] }, formatter],
      [
        { ...parser, dependsOn: [3] },
        { ...formatter, dependsOn: [1] },
        { ...examples, state: "included" as const, dependsOn: [2] },
      ],
    ]) {
      expect(
        assessBranchIntegrationProgress({ ...preview, sources: plan }, progress([first])),
      ).toEqual({
        kind: "refused",
        reason: "selection",
      });
    }
  });

  it("accepts a later ancestor and another branch at the same commit as included", () => {
    const [parser, formatter, examples] = sources;
    if (!parser || !formatter || !examples) throw new Error("Missing fixture source");
    const current = {
      ...preview,
      sources: [
        { ...parser, dependsOn: [2] },
        { ...formatter, state: "included" as const },
        { ...examples, state: "included" as const, commit: formatter.commit },
      ],
    };
    expect(
      assessBranchIntegrationProgress(
        current,
        progress([
          first,
          { threadId: formatter.threadId, kind: "included" },
          { threadId: examples.threadId, kind: "included" },
        ]),
      ),
    ).toEqual({ kind: "verified", head: first.commit });
  });
});
