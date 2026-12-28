import {
  decodeCodeCheckoutId,
  decodeCodeCheckoutIdentity,
  decodeWorktreeReceiptId,
} from "@octant/contracts/checkout-threads";
import { decodeCodeBranchPreview } from "@octant/contracts/code-branch-preview";
import { describe, expect, it } from "vitest";
import {
  assessBranchIntegrationProgress,
  type BranchIntegrationProgress,
  type BranchIntegrationRecheck,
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
const recheck = (
  order: typeof sources = sources,
): Extract<BranchIntegrationRecheck, { kind: "checked" }> => {
  let previousTree: string | undefined;
  const trees = new Map(
    order.flatMap((source, i) => {
      if (source.state === "included") return [];
      const result = { kind: "simulated", tree: oid(20 + i), previousTree } as const;
      previousTree = result.tree;
      return [[source.threadId, result] as const];
    }),
  );
  const sourceReceipts = new Map(order.map(({ checkoutId }) => [checkoutId, null] as const));
  return { kind: "checked", preview: { ...preview, sources: order }, trees, sourceReceipts };
};
const reviewed = recheck();
const destination = {
  branch: "integration",
  checkoutId: decodeCodeCheckoutId(id(30)),
  receiptId: decodeWorktreeReceiptId(id(31)),
};
const expectedDestination = {
  ...destination,
  revision,
  projectId: preview.projectId,
  bindingRevisionId: preview.bindingRevisionId,
  repositoryId: preview.repositoryId,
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

function recover(current: BranchIntegrationRecheck, facts: BranchIntegrationProgress) {
  return assessBranchIntegrationProgress(current, facts, expectedDestination);
}

describe("ordered integration recovery from host observations", () => {
  it.each([
    { checkoutId: decodeCodeCheckoutId(id(80)) },
    { receiptId: decodeWorktreeReceiptId(id(81)) },
    { branch: "other-integration" },
    {
      checkoutId: decodeCodeCheckoutId(id(80)),
      receiptId: decodeWorktreeReceiptId(id(81)),
      branch: "other-integration",
    },
  ])("rejects matching replacement records after restart with %o", (replacement) => {
    const changed = { ...destination, ...replacement };
    for (const steps of [[first], [first, second, third]]) {
      const head = steps.at(-1)?.commit;
      if (!head) throw new Error("Missing fixture head");
      const facts = {
        ...progress(steps, head),
        destination: changed,
        checkout: checkout(head, {
          id: changed.checkoutId,
          ownershipReceiptId: changed.receiptId,
          head: { kind: "branch", name: changed.branch, oid: head },
        }),
      };
      expect(assessBranchIntegrationProgress(recheck(), facts, expectedDestination)).toEqual({
        kind: "refused",
        reason: "destination",
      });
    }
  });

  it("requires independent host evidence for this selection and Project binding", () => {
    const facts = { ...progress([first]), expectedDestination };
    const refused = { kind: "refused", reason: "destination" };
    expect(assessBranchIntegrationProgress(reviewed, facts, undefined)).toEqual(refused);
    for (const field of Object.keys(expectedDestination)) {
      const incomplete = { ...expectedDestination };
      Reflect.deleteProperty(incomplete, field);
      expect(assessBranchIntegrationProgress(reviewed, facts, incomplete)).toEqual(refused);
    }
    const other = decodeCodeBranchPreview({
      ...preview,
      projectId: id(82),
      bindingRevisionId: id(83),
      repositoryId: `repo_${"c".repeat(64)}`,
    });
    if (other.kind !== "preview") throw new Error(other.message);
    for (const stale of [
      { revision: "b".repeat(64) },
      { projectId: other.projectId },
      { bindingRevisionId: other.bindingRevisionId },
      { repositoryId: other.repositoryId },
    ]) {
      expect(
        assessBranchIntegrationProgress(reviewed, facts, { ...expectedDestination, ...stale }),
      ).toEqual(refused);
    }
  });

  it("rebuilds every prefix twice without repeating a source or changing the review", () => {
    const steps = [first, second, third];
    const before = structuredClone(reviewed);
    for (const count of [0, 1, 2, 3]) {
      const head = steps[count - 1]?.commit ?? oid(1);
      const facts = progress(steps.slice(0, count), head);
      const expected =
        count === 3 ? { kind: "verified", head } : { kind: "remaining", step: count + 1, head };
      for (let i = 0; i < 2; i++) {
        expect(recover(reviewed, structuredClone(facts))).toEqual(expected);
      }
    }
    expect(reviewed).toEqual(before);
  });

  it("requires distinct ownership for the whole order even before reaching the last source", () => {
    const [parser, , examples] = sources;
    if (!parser || !examples) throw new Error("Missing fixture source");
    const sourceReceipts = new Map(reviewed.sourceReceipts);
    const facts = progress([first]);
    const assess = () => recover({ ...reviewed, sourceReceipts }, facts);
    sourceReceipts.set(examples.checkoutId, destination.receiptId);
    expect(assess()).toEqual({ kind: "refused", reason: "destination" });
    const receipt = decodeWorktreeReceiptId(id(61));
    sourceReceipts.set(examples.checkoutId, receipt);
    expect(assess()).toEqual({ kind: "remaining", step: 2, head: first.commit });
    sourceReceipts.set(parser.checkoutId, receipt);
    expect(assess()).toEqual({ kind: "refused", reason: "selection" });
    sourceReceipts.delete(examples.checkoutId);
    expect(assess()).toEqual({ kind: "refused", reason: "selection" });
    sourceReceipts.set(destination.checkoutId, null);
    expect(assess()).toEqual({ kind: "refused", reason: "selection" });
  });

  it("rejects incomplete destination records even when both lost the same identity", () => {
    for (const [pin, observed] of [
      ["receiptId", "ownershipReceiptId"],
      ["checkoutId", "id"],
      ["branch", "name"],
    ] as const) {
      const facts = structuredClone(progress([first]));
      if (!facts.checkout) throw new Error("Missing fixture checkout");
      Reflect.deleteProperty(facts.destination, pin);
      Reflect.deleteProperty(pin === "branch" ? facts.checkout.head : facts.checkout, observed);
      const before = structuredClone(facts);
      expect(recover(reviewed, facts)).toEqual({
        kind: "refused",
        reason: "destination",
      });
      expect(facts).toEqual(before);
    }
  });

  it("parks interrupted and conflicting steps, accepts only the reviewed resolution and checks it before advancing", () => {
    for (const kind of ["conflict", "uncertain"] as const) {
      const held = { kind, threadId: second.threadId };
      const facts = { ...progress([first, held]), clean: false };
      expect(recover(reviewed, facts)).toMatchObject({
        kind: "held",
        reason: kind,
        step: 2,
      });
      expect(recover(reviewed, { ...facts, steps: [first, held, third] })).toMatchObject({
        kind: "refused",
      });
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
      { ...second, tree: oid(99), reviewedTree: oid(99) },
      third,
    ]) {
      expect(recover(reviewed, progress([first, replacement], second.commit))).toMatchObject({
        kind: "refused",
        step: 2,
      });
    }
    expect(recover(reviewed, progress([first, second], second.commit))).toEqual({
      kind: "remaining",
      step: 3,
      head: second.commit,
    });
  });

  it("checks a separately reviewed resolution against the selection, parent and attempt", () => {
    const resolution = {
      kind: "resolution" as const,
      revision,
      parent: first.commit,
      attempt: 2,
      tree: oid(99),
    };
    const resolved = {
      ...second,
      tree: resolution.tree,
      attempt: 2,
      check: { ...second.check, attempt: 2 },
    };
    const facts = progress([first, resolved], resolved.commit);
    const assess = (review: typeof resolution, evidence = facts) => {
      const trees = new Map(reviewed.trees);
      trees.set(second.threadId, review);
      trees.set(third.threadId, { kind: "simulated", previousTree: review.tree, tree: oid(100) });
      return recover({ ...reviewed, trees }, evidence);
    };
    expect(recover(reviewed, facts)).toMatchObject({
      kind: "refused",
      step: 2,
    });
    for (const changes of [{ parent: oid(78) }, { attempt: 1 }, { tree: oid(76) }]) {
      expect(assess({ ...resolution, ...changes })).toMatchObject({ kind: "refused", step: 2 });
    }
    const stale = { ...resolution, revision: "b".repeat(64) };
    expect(assess(stale)).toMatchObject({ kind: "refused" });
    for (const field of ["kind", "tree"]) {
      const incomplete = { ...resolution };
      Reflect.deleteProperty(incomplete, field);
      expect(assess(incomplete)).toEqual({ kind: "refused", reason: "selection" });
    }
    const unexpected = { ...resolution };
    Reflect.set(unexpected, "kind", "unknown");
    expect(assess(unexpected)).toEqual({ kind: "refused", reason: "selection" });
    const prefix = progress([first]);
    for (const repair of [
      stale,
      { ...resolution, parent: oid(78) },
      { ...resolution, attempt: 0 },
    ]) {
      expect(assess(repair, prefix)).toMatchObject({ kind: "refused" });
    }
    expect(assess(resolution, progress([], oid(1)))).toMatchObject({ kind: "refused" });
    const missingParent = { ...resolution };
    Reflect.deleteProperty(missingParent, "parent");
    expect(assess(missingParent, progress([], oid(1)))).toMatchObject({ kind: "refused" });
    expect(assess(resolution, prefix)).toEqual({ kind: "remaining", step: 2, head: first.commit });
    expect(assess(resolution)).toEqual({ kind: "remaining", step: 3, head: resolved.commit });
  });

  it("refuses downstream results simulated before a repair until they use the repaired tree", () => {
    const trees = new Map(reviewed.trees);
    const resolved = { ...second, tree: oid(99) };
    trees.set(second.threadId, {
      kind: "resolution",
      revision,
      parent: first.commit,
      attempt: resolved.attempt,
      tree: resolved.tree,
    });
    const current = { ...reviewed, trees };
    const stale = progress([first, resolved, third], third.commit);
    expect(recover(current, stale)).toEqual({
      kind: "refused",
      reason: "selection",
    });
    expect(recover(current, progress([first, resolved], resolved.commit))).toEqual({
      kind: "refused",
      reason: "selection",
    });

    const updated = { ...third, tree: oid(100) };
    trees.set(third.threadId, {
      kind: "simulated",
      previousTree: resolved.tree,
      tree: updated.tree,
    });
    expect(recover(current, stale)).toEqual({
      kind: "refused",
      reason: "evidence",
      step: 3,
    });
    expect(recover(current, progress([first, resolved, updated], updated.commit))).toEqual({
      kind: "verified",
      head: updated.commit,
    });
  });

  it.each([
    ["pending", progress([first, second], second.commit)],
    ["checked", progress([first, second, third], third.commit)],
  ] as const)("refuses a second %s resolution under the same review", (_, facts) => {
    const trees = new Map(reviewed.trees);
    for (const [prior, step] of [
      [first, second],
      [second, third],
    ] as const) {
      trees.set(step.threadId, {
        kind: "resolution",
        revision,
        parent: prior.commit,
        attempt: step.attempt,
        tree: step.tree,
      });
    }
    expect(recover({ ...reviewed, trees }, facts)).toEqual({
      kind: "refused",
      reason: "selection",
    });
  });

  it("requires fresh tree evidence for every clean source before accepting a prefix", () => {
    const trees = new Map(reviewed.trees);
    trees.delete(third.threadId);
    expect(recover({ ...reviewed, trees }, progress([first]))).toEqual({
      kind: "refused",
      reason: "selection",
    });
  });

  it("rejects a stale resolution left over from a source outside the rechecked order", () => {
    const current = recheck(sources.slice(0, 2));
    const trees = new Map(current.trees);
    trees.set(third.threadId, {
      kind: "resolution",
      revision,
      parent: second.commit,
      attempt: 2,
      tree: third.tree,
    });
    const done = progress([first, second], second.commit);
    expect(recover(current, done)).toEqual({ kind: "verified", head: second.commit });
    expect(recover({ ...current, trees }, done)).toEqual({ kind: "refused", reason: "selection" });
  });

  it("holds failed and interrupted checks and rejects stale, late or out-of-order results", () => {
    for (const field of ["kind", "parents", "commit"]) {
      const incomplete = { ...second };
      Reflect.deleteProperty(incomplete, field);
      expect(recover(reviewed, progress([first, incomplete], first.commit))).toEqual({
        kind: "refused",
        reason: "evidence",
        step: 2,
      });
    }
    const missing = [first, second, third];
    delete missing[1];
    expect(recover(reviewed, progress(missing, third.commit))).toEqual({
      kind: "refused",
      reason: "evidence",
      step: 2,
    });
    expect(
      recover(reviewed, progress([first, { ...second, check: undefined }], second.commit)),
    ).toEqual({ kind: "held", reason: "unchecked", step: 2, head: second.commit });
    for (const result of ["failed", "interrupted"] as const) {
      const failed = { ...second, check: { ...second.check, result } };
      expect(recover(reviewed, progress([first, failed], second.commit))).toEqual({
        kind: "held",
        reason: result,
        step: 2,
        head: second.commit,
      });
      expect(recover(reviewed, progress([first, failed, third], third.commit))).toMatchObject({
        kind: "refused",
        step: 2,
      });
    }
    for (const changes of [
      { commit: first.commit },
      { revision: "b".repeat(64) },
      { attempt: 1 },
    ]) {
      const retried = { ...second, attempt: 2, check: { ...second.check, attempt: 2, ...changes } };
      expect(recover(reviewed, progress([first, retried], second.commit))).toMatchObject({
        kind: "refused",
        step: 2,
      });
    }
    const retried = { ...second, attempt: 2, check: { ...second.check, attempt: 2 } };
    expect(recover(reviewed, progress([first, retried, third], third.commit))).toEqual({
      kind: "verified",
      head: third.commit,
    });
  });

  it("never advances with an altered review, changed destination, lost access, pause or cancellation", () => {
    const facts = progress([first]);
    const missingHead = checkout(first.commit);
    Reflect.deleteProperty(missingHead, "head");
    const assess = (changes: Partial<BranchIntegrationProgress>, expected = expectedDestination) =>
      assessBranchIntegrationProgress(reviewed, { ...facts, ...changes }, expected);
    for (const changes of [
      { revision: "b".repeat(64) },
      { clean: false },
      { checkout: undefined },
      { checkout: missingHead },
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
      assess(
        {
          destination: { ...destination, checkoutId: source.checkoutId },
          checkout: checkout(first.commit, { id: source.checkoutId }),
        },
        { ...expectedDestination, checkoutId: source.checkoutId },
      ),
    ).toEqual({ kind: "refused", reason: "destination" });
    for (const branch of ["main", "parser"]) {
      expect(
        assess(
          {
            destination: { ...destination, branch },
            checkout: checkout(first.commit, {
              head: { kind: "branch", name: branch, oid: first.commit },
            }),
          },
          { ...expectedDestination, branch },
        ),
      ).toEqual({ kind: "refused", reason: "destination" });
    }
    for (const control of ["paused", "cancelled"] as const) {
      expect(assess({ control })).toEqual({ kind: "held", reason: control });
    }
    expect(recover({ kind: "refused", message: "Access lost" }, facts)).toMatchObject({
      kind: "refused",
    });
  });

  it("keeps already included sources in the order without advancing the destination head", () => {
    const current = recheck(
      sources.map((s, i) => (i === 1 ? { ...s, state: "included" as const } : s)),
    );
    const included = { threadId: second.threadId, kind: "included" as const };
    expect(recover(current, progress([first, included]))).toEqual({
      kind: "remaining",
      step: 3,
      head: first.commit,
    });
    expect(recover(reviewed, progress([first, included]))).toMatchObject({
      kind: "refused",
      step: 2,
    });
    expect(recover(current, progress([first, second], second.commit))).toMatchObject({
      kind: "refused",
      step: 2,
    });
    const unchanged = recheck(sources.map((s) => ({ ...s, state: "included" as const })));
    expect(
      recover(
        unchanged,
        progress(
          sources.map(({ threadId }) => ({ kind: "included", threadId })),
          preview.base.commit,
        ),
      ),
    ).toEqual({ kind: "unchanged", head: preview.base.commit });
  });

  it("never resumes past an included ancestor carrying evidence of a separate merge", () => {
    const [parser, formatter, examples] = sources;
    if (!parser || !formatter || !examples) throw new Error("Missing fixture source");
    const current = recheck([
      { ...parser, dependsOn: [2] },
      { ...formatter, state: "included" },
      examples,
    ]);
    const included = { kind: "included", threadId: formatter.threadId } as const;
    const last = { ...third, parents: [first.commit, examples.commit] };
    expect(recover(current, progress([first, included, last], last.commit))).toEqual({
      kind: "verified",
      head: last.commit,
    });
    for (const leftover of [
      { commit: second.commit },
      { parents: second.parents },
      { tree: second.tree },
      { attempt: second.attempt },
      { check: { ...second.check, result: "interrupted" } },
      second,
    ]) {
      const ambiguous = { ...leftover, ...included };
      for (const facts of [
        progress([first, ambiguous]),
        progress([first, ambiguous, last], last.commit),
      ]) {
        expect(recover(current, facts)).toEqual({ kind: "refused", reason: "evidence", step: 2 });
      }
    }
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
      expect(recover(recheck(plan), progress([first]))).toEqual({
        kind: "refused",
        reason: "selection",
      });
    }
  });

  it("accepts a later ancestor and another branch at the same commit as included", () => {
    const [parser, formatter, examples] = sources;
    if (!parser || !formatter || !examples) throw new Error("Missing fixture source");
    const current = recheck([
      { ...parser, dependsOn: [2] },
      { ...formatter, state: "included" as const },
      { ...examples, state: "included" as const, commit: formatter.commit },
    ]);
    expect(
      recover(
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
