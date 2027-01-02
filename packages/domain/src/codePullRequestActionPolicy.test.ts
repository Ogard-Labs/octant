import { describe, expect, it } from "vitest";
import {
  decideStackRebase,
  decidePullRequestComment,
  decidePushBranch,
  decideRemotePullRequestMerge,
  decideStackMerge,
  pullRequestChangeNeedsPerActApproval,
} from "./codePullRequestActionPolicy";

const branches = { ownBranch: "feature/a", baseBranch: "main" } as const;

describe("push branch policy", () => {
  it("lets a thread push its own branch without a per-act approval", () => {
    expect(
      decidePushBranch({ ...branches, remoteBranch: "feature/a", approvedForThisAct: false }),
    ).toEqual({ decision: "allow" });
  });

  it("lets an approved force-with-lease replace only the expected head of its own branch", () => {
    const force = { mode: "with-lease", expectedRemoteOid: "a".repeat(40) } as const;
    const own = { ...branches, remoteBranch: "feature/a", force };
    expect(decidePushBranch({ ...own, approvedForThisAct: true })).toEqual({ decision: "allow" });
    expect(decidePushBranch({ ...own, approvedForThisAct: false })).toEqual({
      decision: "refuse",
      reason: "needs-the-persons-request",
    });
    expect(
      decidePushBranch({
        ...branches,
        remoteBranch: "feature/a",
        force: { mode: "with-lease" },
        approvedForThisAct: true,
      }),
    ).toEqual({ decision: "refuse", reason: "lease-missing" });
  });

  it("pushes a verified named head as its own branch, never forced and never onto the base", () => {
    const named = {
      ...branches,
      verifiedNamedHead: { branch: "feature/b", isDefaultBranch: false },
      approvedForThisAct: false,
    };
    expect(decidePushBranch({ ...named, remoteBranch: "feature/b" })).toEqual({
      decision: "allow",
    });
    expect(
      decidePushBranch({
        ...named,
        remoteBranch: "feature/b",
        force: { mode: "with-lease", expectedRemoteOid: "a".repeat(40) },
      }),
    ).toEqual({ decision: "refuse", reason: "not-own-branch" });
    expect(decidePushBranch({ ...named, remoteBranch: "feature/c" })).toEqual({
      decision: "refuse",
      reason: "not-own-branch",
    });
    expect(
      decidePushBranch({
        ...branches,
        verifiedNamedHead: { branch: "main", isDefaultBranch: false },
        remoteBranch: "main",
        approvedForThisAct: false,
      }),
    ).toEqual({ decision: "refuse", reason: "needs-the-persons-request" });
  });

  it("pushes a named head that is the default branch under the default-branch rule", () => {
    const trunk = {
      ...branches,
      remoteBranch: "trunk",
      verifiedNamedHead: { branch: "trunk", isDefaultBranch: true },
    };
    // Switch off: the person's answer for this one act, at every level.
    expect(decidePushBranch({ ...trunk, approvedForThisAct: false })).toEqual({
      decision: "refuse",
      reason: "needs-the-persons-request",
    });
    expect(decidePushBranch({ ...trunk, approvedForThisAct: true })).toEqual({
      decision: "allow",
    });
    // Switch on: the thread's usual push rule, which the host's gate applies.
    expect(
      decidePushBranch({
        ...trunk,
        approvedForThisAct: false,
        defaultBranchAllowedByProject: true,
      }),
    ).toEqual({ decision: "allow" });
    // Never forced, whatever was approved.
    expect(
      decidePushBranch({
        ...trunk,
        approvedForThisAct: true,
        defaultBranchAllowedByProject: true,
        force: { mode: "plain" },
      }),
    ).toEqual({ decision: "refuse", reason: "not-own-branch" });
  });

  it("refuses any push to a branch the thread does not own, however it was approved", () => {
    for (const force of [
      undefined,
      { mode: "with-lease", expectedRemoteOid: "b".repeat(40) } as const,
      { mode: "plain" } as const,
    ]) {
      expect(
        decidePushBranch({
          ...branches,
          remoteBranch: "feature/other",
          ...(force === undefined ? {} : { force }),
          approvedForThisAct: true,
        }),
      ).toEqual({ decision: "refuse", reason: "not-own-branch" });
    }
  });

  it("opens a plain force-push and the default branch only for this one act", () => {
    expect(
      decidePushBranch({
        ...branches,
        remoteBranch: "feature/a",
        force: { mode: "plain" },
        approvedForThisAct: false,
      }),
    ).toEqual({ decision: "refuse", reason: "needs-the-persons-request" });
    expect(
      decidePushBranch({ ...branches, remoteBranch: "main", approvedForThisAct: false }),
    ).toEqual({ decision: "refuse", reason: "needs-the-persons-request" });
    expect(
      decidePushBranch({
        ...branches,
        remoteBranch: "main",
        force: { mode: "plain" },
        approvedForThisAct: true,
      }),
    ).toEqual({ decision: "allow" });
  });
});

describe("pull-request merge policy", () => {
  it("merges only on the person's confirmation with required checks passing", () => {
    const base = { caller: "remote-device", confirmed: true } as const;
    expect(decideRemotePullRequestMerge({ ...base, requiredChecks: "passing" }).decision).toBe(
      "allow",
    );
    expect(decideRemotePullRequestMerge({ ...base, requiredChecks: "none" }).decision).toBe(
      "allow",
    );
    expect(decideRemotePullRequestMerge({ ...base, requiredChecks: "failing" })).toEqual({
      decision: "refuse",
      reason: "checks-not-passing",
    });
    expect(decideRemotePullRequestMerge({ ...base, requiredChecks: "pending" })).toEqual({
      decision: "refuse",
      reason: "checks-not-passing",
    });
    expect(decideRemotePullRequestMerge({ ...base, requiredChecks: "unknown" })).toEqual({
      decision: "refuse",
      reason: "checks-unknown",
    });
    expect(
      decideRemotePullRequestMerge({ ...base, confirmed: false, requiredChecks: "passing" }),
    ).toEqual({ decision: "refuse", reason: "not-confirmed" });
  });

  it("holds an agent on a stored choice to the same checks as one on request", () => {
    const base = { caller: "agent-on-standing-permission", confirmed: true } as const;
    expect(decideRemotePullRequestMerge({ ...base, requiredChecks: "passing" })).toEqual({
      decision: "allow",
    });
    expect(decideRemotePullRequestMerge({ ...base, requiredChecks: "pending" })).toEqual({
      decision: "refuse",
      reason: "checks-not-passing",
    });
    expect(decideRemotePullRequestMerge({ ...base, requiredChecks: "unknown" })).toEqual({
      decision: "refuse",
      reason: "checks-unknown",
    });
  });

  it("refuses an agent's merge that neither the person nor a stored choice allowed", () => {
    expect(
      decideRemotePullRequestMerge({
        caller: "agent-on-its-own",
        confirmed: true,
        requiredChecks: "passing",
      }),
    ).toEqual({ decision: "refuse", reason: "not-authorized" });
  });

  it("asks for the person at every level for a merge only", () => {
    expect(pullRequestChangeNeedsPerActApproval("merge")).toBe(true);
    expect(pullRequestChangeNeedsPerActApproval("comment")).toBe(false);
    expect(pullRequestChangeNeedsPerActApproval("labels")).toBe(false);
    expect(pullRequestChangeNeedsPerActApproval("close")).toBe(false);
  });

  it("never asks before a thread watches its pull request or stops watching", () => {
    expect(pullRequestChangeNeedsPerActApproval("watch")).toBe(false);
    expect(pullRequestChangeNeedsPerActApproval("unwatch")).toBe(false);
  });

  it("posts a comment unasked at Full access whatever the Project chose or the thread has read", () => {
    for (const projectAllowsComments of [true, false]) {
      for (const readOutsideContent of [true, false]) {
        expect(
          decidePullRequestComment({ fullAccess: true, projectAllowsComments, readOutsideContent }),
        ).toBe("post");
      }
    }
  });

  it("asks for each comment below Full access until the Project's choice stands in for the ask", () => {
    expect(
      decidePullRequestComment({
        fullAccess: false,
        projectAllowsComments: false,
        readOutsideContent: false,
      }),
    ).toBe("ask");
    expect(
      decidePullRequestComment({
        fullAccess: false,
        projectAllowsComments: true,
        readOutsideContent: false,
      }),
    ).toBe("post-on-project-choice");
  });

  it("still asks below Full access on a thread that has read outside content, even where the Project lets agents comment", () => {
    for (const projectAllowsComments of [true, false]) {
      expect(
        decidePullRequestComment({
          fullAccess: false,
          projectAllowsComments,
          readOutsideContent: true,
        }),
      ).toBe("ask");
    }
  });

  it("opens the default branch to an ordinary push when the Project allows it, never to a force", () => {
    const toBase = { ...branches, remoteBranch: "main", approvedForThisAct: false } as const;
    expect(decidePushBranch({ ...toBase, defaultBranchAllowedByProject: false })).toEqual({
      decision: "refuse",
      reason: "needs-the-persons-request",
    });
    expect(decidePushBranch({ ...toBase, defaultBranchAllowedByProject: true })).toEqual({
      decision: "allow",
    });
    for (const force of [
      { mode: "plain" } as const,
      { mode: "with-lease", expectedRemoteOid: "c".repeat(40) } as const,
    ]) {
      expect(decidePushBranch({ ...toBase, force, defaultBranchAllowedByProject: true })).toEqual({
        decision: "refuse",
        reason: "needs-the-persons-request",
      });
    }
    // The Project's choice is about the default branch alone.
    expect(
      decidePushBranch({
        ...branches,
        remoteBranch: "feature/a",
        force: { mode: "plain" },
        approvedForThisAct: false,
        defaultBranchAllowedByProject: true,
      }),
    ).toEqual({ decision: "refuse", reason: "needs-the-persons-request" });
  });

  it("lets the Project's choice replace the thread's own branch, and nothing else", () => {
    const lease = { mode: "with-lease", expectedRemoteOid: "c".repeat(40) } as const;
    const chosen = {
      ...branches,
      remoteBranch: "feature/a",
      force: lease,
      approvedForThisAct: false,
      ownBranchReplace: { allowedByProject: true, isDefaultBranch: false },
    };
    const needsThePerson = { decision: "refuse", reason: "needs-the-persons-request" };
    expect(decidePushBranch(chosen)).toEqual({ decision: "allow" });
    expect(
      decidePushBranch({
        ...chosen,
        ownBranchReplace: { allowedByProject: false, isDefaultBranch: false },
      }),
    ).toEqual(needsThePerson);
    expect(
      decidePushBranch({
        ...chosen,
        ownBranchReplace: { allowedByProject: true, isDefaultBranch: true },
      }),
    ).toEqual(needsThePerson);
    // The base, also when it is the branch the thread works on.
    expect(decidePushBranch({ ...chosen, remoteBranch: "main" })).toEqual(needsThePerson);
    expect(decidePushBranch({ ...chosen, baseBranch: "feature/a" })).toEqual(needsThePerson);
    expect(decidePushBranch({ ...chosen, remoteBranch: "feature/other" })).toEqual({
      decision: "refuse",
      reason: "not-own-branch",
    });
    expect(decidePushBranch({ ...chosen, force: { mode: "with-lease" } })).toEqual({
      decision: "refuse",
      reason: "lease-missing",
    });
  });
});

describe("stack merge policy", () => {
  const pr = (number: number, headBranch: string, baseBranch: string) => ({
    number,
    headBranch,
    baseBranch,
  });

  it("accepts a chain from the bottom", () => {
    expect(decideStackMerge([pr(1, "a", "main"), pr(2, "b", "a"), pr(3, "c", "b")])).toEqual({
      decision: "allow",
    });
  });

  it("refuses an empty, repeated, over-long, or broken chain whole", () => {
    expect(decideStackMerge([])).toEqual({ decision: "refuse", reason: "empty" });
    expect(decideStackMerge([pr(1, "a", "main"), pr(1, "a", "main")])).toEqual({
      decision: "refuse",
      reason: "duplicate",
    });
    expect(decideStackMerge([pr(1, "a", "main"), pr(2, "b", "main")])).toEqual({
      decision: "refuse",
      reason: "not-a-chain",
    });
    const long = Array.from({ length: 11 }, (_, i) =>
      pr(i + 1, `b${i}`, i === 0 ? "main" : `b${i - 1}`),
    );
    expect(decideStackMerge(long)).toEqual({ decision: "refuse", reason: "too-long" });
  });
});

describe("decideStackRebase", () => {
  const layer = (
    number: number,
    headBranch: string,
    baseBranch: string,
    pushable = true,
    crossRepository = false,
  ) => ({
    number,
    headBranch,
    baseBranch,
    crossRepository,
    pushable,
  });
  const main = { baseBranch: "main", defaultBranch: "main" } as const;

  it("allows a chain of any length on the confirmed base whose heads can all be pushed", () => {
    const items = Array.from({ length: 14 }, (_, index) =>
      layer(index + 1, `layer-${index + 1}`, index === 0 ? "main" : `layer-${index}`),
    );
    expect(decideStackRebase({ ...main, items })).toEqual({ decision: "allow" });
  });

  it("refuses the whole stack when it is not one chain, sits on another base, or a head cannot be pushed", () => {
    expect(decideStackRebase({ ...main, items: [] })).toEqual({
      decision: "refuse",
      reason: "empty",
    });
    expect(
      decideStackRebase({
        ...main,
        items: [layer(1, "a", "main"), layer(1, "a", "main")],
      }),
    ).toEqual({ decision: "refuse", reason: "duplicate" });
    expect(
      decideStackRebase({ ...main, items: [layer(1, "a", "main"), layer(2, "b", "c")] }),
    ).toEqual({ decision: "refuse", reason: "not-a-chain" });
    expect(
      decideStackRebase({ ...main, baseBranch: "release", items: [layer(1, "a", "main")] }),
    ).toEqual({
      decision: "refuse",
      reason: "base-changed",
    });
    expect(
      decideStackRebase({
        ...main,
        items: [layer(1, "a", "main"), layer(2, "b", "a", false)],
      }),
    ).toEqual({ decision: "refuse", reason: "head-not-pushable" });
  });

  it("lets only the top layer live in a fork, since a pull request's base is in the base repository", () => {
    expect(
      decideStackRebase({
        ...main,
        items: [layer(1, "a", "main"), layer(2, "b", "a", true, true)],
      }),
    ).toEqual({ decision: "allow" });
    expect(
      decideStackRebase({
        ...main,
        items: [layer(1, "a", "main", true, true), layer(2, "b", "a")],
      }),
    ).toEqual({ decision: "refuse", reason: "not-a-chain" });
  });

  it("keeps the default branch as the stack's trunk, never one of its layers", () => {
    expect(
      decideStackRebase({
        baseBranch: "release",
        defaultBranch: "main",
        items: [layer(1, "main", "release")],
      }),
    ).toEqual({ decision: "refuse", reason: "not-a-chain" });
  });
});
