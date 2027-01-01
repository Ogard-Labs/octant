import type { AutomationDefinition, AutomationRun, Project } from "@octant/contracts";
import { describe, expect, it } from "vitest";

import {
  ownBranchIsShared,
  projectForgeChoicesFor,
  standingMergeAllowanceFor,
} from "./standingMergeAllowance";

const projectId = "11111111-1111-4111-8111-111111111111";
const otherProjectId = "22222222-2222-4222-8222-222222222222";
const thread = { projectId } as never;

const project = (agentMerge?: "enabled" | "disabled") =>
  ({ type: "code", id: projectId, ...(agentMerge === undefined ? {} : { agentMerge }) }) as Project;
const run = (overrides: Record<string, unknown> = {}) =>
  ({
    definitionSnapshot: {
      agentMerge: "allowed",
      mode: "code",
      targetPolicy: "new-thread",
      projectId,
      ...overrides,
    },
  }) as unknown as AutomationRun;
const routine = (overrides: Record<string, unknown> = {}) =>
  ({
    agentMerge: "allowed",
    lifecycle: "enabled",
    projectId,
    ...overrides,
  }) as unknown as AutomationDefinition;

describe("standing merge allowance", () => {
  it("names the Project's setting for a Project that never set it, and nothing once the person turned it off", () => {
    expect(
      standingMergeAllowanceFor({ thread, project: project(), run: undefined, routine: undefined }),
    ).toEqual(["project"]);
    expect(
      standingMergeAllowanceFor({
        thread,
        project: project("disabled"),
        run: run({ agentMerge: undefined }),
        routine: routine({ agentMerge: undefined }),
      }),
    ).toEqual([]);
  });

  it("names the Project setting and the routine that each allow the merge", () => {
    expect(
      standingMergeAllowanceFor({
        thread,
        project: project("enabled"),
        run: run(),
        routine: routine(),
      }),
    ).toEqual(["project", "routine"]);
  });

  it("stops honoring a routine once it is paused, revised, or no longer this Project's new-thread run", () => {
    const base = { thread, project: undefined };
    for (const input of [
      { run: run(), routine: routine({ lifecycle: "paused" }) },
      { run: run(), routine: routine({ agentMerge: undefined }) },
      { run: run(), routine: routine({ projectId: otherProjectId }) },
      { run: run({ projectId: otherProjectId }), routine: routine() },
      { run: run({ targetPolicy: "same-thread" }), routine: routine() },
      { run: run({ mode: "work" }), routine: routine() },
      { run: run({ agentMerge: undefined }), routine: routine() },
    ]) {
      expect(standingMergeAllowanceFor({ ...base, ...input })).toEqual([]);
    }
  });
});

describe("the Project's choices for comments and default-branch pushes", () => {
  it("allows comments until the person turns them off and pushes only once they allow them, apart from the merge choice", () => {
    const none = { comments: false, defaultBranchPush: false, ownBranchReplace: false };
    expect(projectForgeChoicesFor(undefined)).toEqual(none);
    expect(projectForgeChoicesFor(project("enabled"))).toEqual({
      comments: true,
      defaultBranchPush: false,
      ownBranchReplace: false,
    });
    expect(
      projectForgeChoicesFor({ ...project(), agentPullRequestComments: "enabled" } as Project),
    ).toEqual({ comments: true, defaultBranchPush: false, ownBranchReplace: false });
    expect(
      projectForgeChoicesFor({
        ...project(),
        agentPullRequestComments: "disabled",
        agentDefaultBranchPush: "enabled",
      } as Project),
    ).toEqual({ comments: false, defaultBranchPush: true, ownBranchReplace: false });
    expect(
      projectForgeChoicesFor({
        type: "work",
        agentPullRequestComments: "enabled",
        agentDefaultBranchPush: "enabled",
      } as never),
    ).toEqual(none);
  });

  it("lets agents replace their own branch only once chosen, and only a branch no other thread works on", () => {
    const allowed = { ...project(), agentOwnBranchReplace: "enabled" } as Project;
    expect(projectForgeChoicesFor(allowed, () => false).ownBranchReplace).toBe(true);
    expect(projectForgeChoicesFor(allowed, () => true).ownBranchReplace).toBe(false);
    // A host that did not look cannot say the branch is this thread's alone.
    expect(projectForgeChoicesFor(allowed).ownBranchReplace).toBe(false);
    for (const other of [
      project(),
      { ...project(), agentOwnBranchReplace: "disabled" } as Project,
      undefined,
    ])
      expect(projectForgeChoicesFor(other, () => false).ownBranchReplace).toBe(false);

    const own = {
      id: "33333333-3333-4333-8333-333333333333",
      projectId,
      lifecycle: "active",
      deliveryTarget: { branchIntent: "feature/a", remoteName: "origin" },
    };
    const madeIt = {
      state: "completed",
      remoteStep: {
        kind: "push",
        remote: "origin",
        remoteRef: "refs/heads/feature/a",
        createdBranch: true,
      },
    };
    const look = (
      change: {
        readonly kind?: "managed-worktree" | "existing-worktree" | "plain-folder" | undefined;
        readonly others?: ReadonlyArray<object>;
        readonly runtimeWorks?: ReadonlyArray<object>;
      } = {},
    ) =>
      ownBranchIsShared({
        thread: own,
        checkoutKind: "kind" in change ? change.kind : "managed-worktree",
        threads: [own, ...(change.others ?? [])],
        runtimeWorks: change.runtimeWorks ?? [madeIt],
      } as never);
    const beside = { ...own, id: "44444444-4444-4444-8444-444444444444" };
    const shared = (...others: ReadonlyArray<object>) => look({ others });
    expect(shared()).toBe(false);
    // The branch of a folder Octant made for no thread was there before this one.
    for (const kind of ["existing-worktree", "plain-folder", undefined] as const)
      expect(look({ kind })).toBe(true);
    expect(shared(beside)).toBe(true);
    expect(shared({ ...beside, lifecycle: "archived" })).toBe(false);
    expect(shared({ ...beside, projectId: otherProjectId })).toBe(false);
    expect(shared({ ...beside, deliveryTarget: { branchIntent: "feature/b" } })).toBe(false);
    // The branch may have been on the remote first: pushed by someone since the
    // last fetch, or the head of the pull request the thread started from. Only
    // this thread's own push that made it there says otherwise.
    const step = madeIt.remoteStep;
    for (const runtimeWorks of [
      [],
      [{ state: "completed" }],
      [{ ...madeIt, remoteStep: { ...step, createdBranch: undefined } }],
      [{ ...madeIt, state: "ambiguous" }],
      [{ ...madeIt, remoteStep: { ...step, remote: "fork" } }],
      [{ ...madeIt, remoteStep: { ...step, remoteRef: "refs/heads/feature/b" } }],
    ])
      expect(look({ runtimeWorks }), JSON.stringify(runtimeWorks)).toBe(true);
  });
});
