import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createFakeSandboxConfinement } from "../process/fakeSandboxConfinement";
import { GitObservationPort, type GitObservation } from "./gitObservationPort";
import { GitMutationPort, type GitMutationResult } from "./gitMutationPort";
import { GitService } from "./gitService";

describe("GitService", () => {
  it("shares concurrent observations only when their diff paths match", async () => {
    const observe = vi.fn(async () => readyObservation());
    const service = new GitService({ observe }, mutationPort());
    await Promise.all([
      service.observe("/repo"),
      service.observe("/repo", undefined, { diffPaths: ["a"] }),
      service.observe("/repo", undefined, { diffPaths: ["a"] }),
      service.observe("/repo", undefined, { diffPaths: ["a", "b"] }),
      service.observe("/repo", undefined, { diffPaths: ["b"] }),
    ]);
    expect(observe).toHaveBeenCalledTimes(4);
  });

  it("rejects stale state, unlisted staging, and an inexact staged commit summary", async () => {
    const observation = readyObservation();
    const mutation = mutationPort();
    const service = new GitService({ observe: vi.fn(async () => observation) }, mutation);

    await expect(
      service.stage({
        checkoutId: "checkout-1",
        checkoutRoot: "/repo",
        paths: ["file.txt"],
        expectedStateToken: "stale",
      }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-state" });
    await expect(
      service.stage({
        checkoutId: "checkout-1",
        checkoutRoot: "/repo",
        paths: ["other.txt"],
        expectedStateToken: observation.stateToken,
      }),
    ).resolves.toEqual({ status: "rejected", reason: "unlisted-path" });
    await expect(
      service.commit({
        checkoutId: "checkout-1",
        checkoutRoot: "/repo",
        message: "commit",
        expectedStateToken: observation.stateToken,
        stagedSummary: [],
      }),
    ).resolves.toEqual({
      status: "rejected",
      reason: "staged-summary-mismatch",
    });
    expect(mutation.stage).not.toHaveBeenCalled();
    expect(mutation.commit).not.toHaveBeenCalled();
  });

  it("runs Project checks against the admitted commit and stops a blocked commit before Git writes", async () => {
    const observation = readyObservation();
    const mutation = mutationPort();
    const observe = vi.fn(async () => observation);
    const service = new GitService({ observe }, mutation);
    const commit = {
      checkoutId: "checkout-1",
      checkoutRoot: "/repo",
      message: "commit",
      expectedStateToken: observation.stateToken,
      stagedSummary: observation.stagedSummary,
    };
    const blocked = vi.fn(async () => "Project hook failed");
    const block = { run: blocked, current: () => true };
    await expect(
      service.commit({ ...commit, expectedStateToken: "stale", beforeCommit: block }),
    ).resolves.toMatchObject({ status: "rejected" });
    expect(blocked).not.toHaveBeenCalled();
    await expect(service.commit({ ...commit, beforeCommit: block })).resolves.toEqual({
      status: "failed",
      detail: "Project hook failed",
    });
    expect(mutation.commit).not.toHaveBeenCalled();

    const report = vi.fn(async () => undefined);
    await expect(
      service.commit({ ...commit, beforeCommit: { run: report, current: () => true } }),
    ).resolves.toMatchObject({
      status: "applied",
    });
    expect(report).toHaveBeenCalledOnce();
    await expect(
      service.commit({ ...commit, beforeCommit: { run: report, current: () => false } }),
    ).resolves.toMatchObject({ status: "rejected", reason: "stale-state" });
    expect(mutation.commit).toHaveBeenCalledOnce();
  });

  it("refuses to discard anything the observation did not report as a tracked change", async () => {
    const observation = {
      ...readyObservation(),
      statusEntries: [
        { path: "file.txt", index: "M", worktree: " " },
        { path: "new.txt", index: "?", worktree: "?" },
      ],
      changedPaths: ["file.txt", "new.txt"],
    };
    const mutation = mutationPort();
    const service = new GitService({ observe: vi.fn(async () => observation) }, mutation);
    const base = { checkoutId: "checkout-1", checkoutRoot: "/repo" } as const;

    await expect(
      service.discard({ ...base, paths: ["file.txt"], expectedStateToken: "stale" }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-state" });
    await expect(
      service.discard({
        ...base,
        paths: ["absent.txt"],
        expectedStateToken: observation.stateToken,
      }),
    ).resolves.toEqual({ status: "rejected", reason: "unlisted-path" });
    // An untracked file has nothing in HEAD to restore, so discarding it could
    // only mean deleting it. That is not what this command does.
    await expect(
      service.discard({ ...base, paths: ["new.txt"], expectedStateToken: observation.stateToken }),
    ).resolves.toEqual({ status: "rejected", reason: "untracked-path" });
    expect(mutation.discard).not.toHaveBeenCalled();

    await expect(
      service.discard({ ...base, paths: ["file.txt"], expectedStateToken: observation.stateToken }),
    ).resolves.toEqual({ status: "applied" });
    expect(mutation.discard).toHaveBeenCalledWith(
      { checkoutRoot: "/repo", paths: ["file.txt"] },
      undefined,
    );
  });

  it("only unstages a path the observation reports as staged", async () => {
    const observation = {
      ...readyObservation(),
      statusEntries: [
        { path: "file.txt", index: "M", worktree: " " },
        { path: "unstaged.txt", index: " ", worktree: "M" },
      ],
      changedPaths: ["file.txt", "unstaged.txt"],
      stagedSummary: [{ path: "file.txt", index: "M", worktree: " " }],
    };
    const mutation = mutationPort();
    const service = new GitService({ observe: vi.fn(async () => observation) }, mutation);
    const base = { checkoutId: "checkout-1", checkoutRoot: "/repo" } as const;

    await expect(
      service.unstage({ ...base, paths: ["file.txt"], expectedStateToken: "stale" }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-state" });
    // Changed but not staged: taking it out of the index would be a no-op that
    // reads to the user as if something happened.
    await expect(
      service.unstage({
        ...base,
        paths: ["unstaged.txt"],
        expectedStateToken: observation.stateToken,
      }),
    ).resolves.toEqual({ status: "rejected", reason: "unlisted-path" });
    expect(mutation.unstage).not.toHaveBeenCalled();

    await expect(
      service.unstage({ ...base, paths: ["file.txt"], expectedStateToken: observation.stateToken }),
    ).resolves.toEqual({ status: "applied" });
    expect(mutation.unstage).toHaveBeenCalledWith(
      { checkoutRoot: "/repo", paths: ["file.txt"] },
      undefined,
    );
  });

  it("accepts both halves of a staged rename when unstaging", async () => {
    const observation = {
      ...readyObservation(),
      statusEntries: [{ path: "new.txt", originalPath: "old.txt", index: "R", worktree: " " }],
      changedPaths: ["new.txt", "old.txt"],
      stagedSummary: [{ path: "new.txt", originalPath: "old.txt", index: "R", worktree: " " }],
    };
    const mutation = mutationPort();
    const service = new GitService({ observe: vi.fn(async () => observation) }, mutation);

    // One staged entry occupies two paths, and Git needs both to take the
    // rename out of the index instead of half-applying it.
    await expect(
      service.unstage({
        checkoutId: "checkout-1",
        checkoutRoot: "/repo",
        paths: ["new.txt", "old.txt"],
        expectedStateToken: observation.stateToken,
      }),
    ).resolves.toEqual({ status: "applied" });
    expect(mutation.unstage).toHaveBeenCalledWith(
      { checkoutRoot: "/repo", paths: ["new.txt", "old.txt"] },
      undefined,
    );
  });

  it("merges no run for a request that lost its access while it waited its turn", async () => {
    const mergeBranch = vi.fn(async () => ({ status: "applied" as const }));
    const observation = { ...readyObservation(), changedPaths: [] };
    let release!: () => void;
    const ahead = new Promise<void>((resolve) => {
      release = resolve;
    });
    const observe = vi
      .fn(async () => observation)
      .mockImplementationOnce(async () => {
        await ahead;
        return observation;
      });
    const service = new GitService({ observe }, { ...mutationPort(), mergeBranch });
    let allowed = true;
    const base = { checkoutId: "checkout-1", checkoutRoot: "/repo", current: () => allowed };
    const first = service.stage({ ...base, paths: ["file.txt"], expectedStateToken: "stale" });
    const queued = service.mergeBranch({ ...base, branch: "run/one" });
    allowed = false;
    release();
    await first;
    await expect(queued).resolves.toEqual({ status: "rejected", reason: "stale-state" });
    expect(mergeBranch).not.toHaveBeenCalled();
    allowed = true;
    await expect(service.mergeBranch({ ...base, branch: "run/one" })).resolves.toMatchObject({
      status: "applied",
    });
  });

  it("starts nothing for a request that lost its access while it waited its turn", async () => {
    const staged = { path: "file.txt", index: "M", worktree: " " };
    const observation = { ...readyObservation(), stagedSummary: [staged] };
    const stale = { status: "rejected", reason: "stale-state" };
    for (const kind of ["stage", "unstage", "discard", "commit", "push"] as const) {
      const mutation = mutationPort();
      let release!: () => void;
      const ahead = new Promise<void>((resolve) => {
        release = resolve;
      });
      const observe = vi
        .fn(async () => observation)
        .mockImplementationOnce(async () => {
          await ahead;
          return observation;
        });
      const service = new GitService({ observe }, mutation);
      let allowed = true;
      const base = {
        checkoutId: "checkout-1",
        checkoutRoot: "/repo",
        expectedStateToken: observation.stateToken,
        current: () => allowed,
      };
      const first = service.stage({ ...base, paths: ["file.txt"], expectedStateToken: "stale" });
      const queued =
        kind === "commit"
          ? service.commit({ ...base, message: "commit", stagedSummary: [staged] })
          : kind === "push"
            ? service.push({
                ...base,
                remote: "origin",
                localRef: "refs/heads/main",
                remoteRef: "refs/heads/main",
                confirmation: { remote: "origin", refspec: "refs/heads/main:refs/heads/main" },
                expectedHeadOid: headOid,
                authority: "approved",
              })
            : service[kind]({ ...base, paths: ["file.txt"] });
      allowed = false;
      release();
      await first;
      await expect(queued, kind).resolves.toEqual(stale);
      expect(mutation[kind], kind).not.toHaveBeenCalled();
    }
  });

  it("asks once more as a push and a commit start", async () => {
    const staged = { path: "file.txt", index: "M", worktree: " " };
    const observation = { ...readyObservation(), stagedSummary: [staged] };
    const mutation = mutationPort();
    const service = new GitService({ observe: async () => observation }, mutation);
    let allowed = true;
    const base = {
      checkoutId: "checkout-1",
      checkoutRoot: "/repo",
      expectedStateToken: observation.stateToken,
      current: () => allowed,
    };
    await service.commit({ ...base, message: "commit", stagedSummary: [staged] });
    await service.push({
      ...base,
      remote: "origin",
      localRef: "refs/heads/main",
      remoteRef: "refs/heads/main",
      confirmation: { remote: "origin", refspec: "refs/heads/main:refs/heads/main" },
      expectedHeadOid: headOid,
      authority: "approved",
    });
    for (const write of [mutation.commit, mutation.push]) {
      allowed = true;
      const [sent] = write.mock.lastCall as unknown as [{ readonly beforeWrite: () => boolean }];
      expect(sent.beforeWrite()).toBe(true);
      allowed = false;
      expect(sent.beforeWrite()).toBe(false);
    }
  });

  it("requires approval or Full access and a named branch with an observed confirmed remote", async () => {
    const observation = readyObservation();
    const mutation = mutationPort();
    const service = new GitService({ observe: vi.fn(async () => observation) }, mutation);
    const base = {
      checkoutId: "checkout-1",
      checkoutRoot: "/repo",
      remote: "origin",
      localRef: "refs/heads/main",
      remoteRef: "refs/heads/main",
      confirmation: {
        remote: "origin",
        refspec: "refs/heads/main:refs/heads/main",
      },
      expectedHeadOid: headOid,
      expectedStateToken: observation.stateToken,
    } as const;

    await expect(service.push({ ...base, authority: "approval-gated" })).resolves.toEqual({
      status: "rejected",
      reason: "approval-required",
    });
    await expect(service.push({ ...base, authority: "approved" })).resolves.toEqual({
      status: "applied",
    });
    const detached = {
      ...observation,
      head: { kind: "detached" as const, oid: headOid },
    };
    const detachedService = new GitService(
      { observe: vi.fn(async () => detached) },
      mutationPort(),
    );
    await expect(detachedService.push({ ...base, authority: "full-access" })).resolves.toEqual({
      status: "rejected",
      reason: "detached-head",
    });

    // A branch with no commits yet is refused for what it is, not reported as a
    // stale observation because its head carries no object.
    const unborn = { ...observation, head: { kind: "unborn" as const, name: "main" } };
    const unbornMutation = mutationPort();
    const unbornService = new GitService({ observe: vi.fn(async () => unborn) }, unbornMutation);
    await expect(unbornService.push({ ...base, authority: "full-access" })).resolves.toEqual({
      status: "rejected",
      reason: "unborn-head",
    });
    expect(unbornMutation.push).not.toHaveBeenCalled();
  });

  // The person decides while other threads commit in their own worktrees of the
  // same repository, and each of those changes the repository's state token.
  it("force-pushes the allowed commit after other work in the repository, never another commit", async () => {
    const observation = readyObservation();
    let current: GitObservation & { readonly status: "ready" } = observation;
    const mutation = mutationPort();
    const service = new GitService({ observe: vi.fn(async () => current) }, mutation);
    const ordinary = {
      checkoutId: "checkout-1",
      checkoutRoot: "/repo",
      remote: "origin",
      localRef: "refs/heads/main",
      remoteRef: "refs/heads/main",
      confirmation: { remote: "origin", refspec: "refs/heads/main:refs/heads/main" },
      expectedHeadOid: headOid,
      expectedStateToken: observation.stateToken,
      authority: "approved",
    } as const;
    const forced = {
      ...ordinary,
      force: { mode: "with-lease", expectedRemoteOid: "e".repeat(40) },
    } as const;
    const stale = { status: "rejected", reason: "stale-state" };

    current = { ...observation, stateToken: "0".repeat(64) };
    await expect(service.push(forced)).resolves.toEqual({ status: "applied" });
    await expect(service.push(ordinary)).resolves.toEqual(stale);

    current = { ...current, head: { kind: "branch", name: "main", oid: "f".repeat(40) } };
    await expect(service.push(forced)).resolves.toEqual(stale);
    current = { ...current, head: { kind: "branch", name: "other", oid: headOid } };
    await expect(service.push(forced)).resolves.toMatchObject({ reason: "branch-mismatch" });
    current = { ...observation, remotes: [] };
    await expect(service.push(forced)).resolves.toMatchObject({ reason: "remote-unavailable" });
    expect(mutation.push).toHaveBeenCalledOnce();
  });

  it("pushes a named branch only while its own worktree still holds the confirmed commit", async () => {
    const observation = readyObservation();
    const otherOid = "f".repeat(40);
    let holderHead: GitObservation & { readonly status: "ready" } = {
      ...observation,
      checkoutRoot: "/worktrees/stack-two",
      head: { kind: "branch", name: "stack-two", oid: otherOid },
    };
    const observe = vi.fn(async (root: string) =>
      root === "/worktrees/stack-two" ? holderHead : observation,
    );
    const mutation = mutationPort();
    const service = new GitService({ observe }, mutation);
    const base = {
      checkoutId: "checkout-1",
      checkoutRoot: "/repo",
      remote: "origin",
      localRef: "refs/heads/stack-two",
      remoteRef: "refs/heads/stack-two",
      confirmation: { remote: "origin", refspec: "refs/heads/stack-two:refs/heads/stack-two" },
      expectedHeadOid: otherOid,
      expectedStateToken: observation.stateToken,
      authority: "full-access",
      namedHead: { branch: "stack-two", worktreeRoot: "/worktrees/stack-two" },
    } as const;

    await expect(service.push(base)).resolves.toEqual({ status: "applied" });
    expect(mutation.push).toHaveBeenCalledWith(
      expect.objectContaining({
        checkoutRoot: "/repo",
        localRef: "refs/heads/stack-two",
        remoteRef: "refs/heads/stack-two",
      }),
      undefined,
    );
    expect(mutation.push).toHaveBeenCalledWith(
      expect.not.objectContaining({ force: expect.anything() }),
      undefined,
    );

    await expect(
      service.push({ ...base, force: { mode: "with-lease", expectedRemoteOid: headOid } }),
    ).resolves.toEqual({ status: "rejected", reason: "branch-mismatch" });
    await expect(service.push({ ...base, localRef: "refs/heads/main" })).resolves.toEqual({
      status: "rejected",
      reason: "branch-mismatch",
    });
    holderHead = { ...holderHead, head: { kind: "branch", name: "stack-two", oid: headOid } };
    await expect(service.push(base)).resolves.toEqual({
      status: "rejected",
      reason: "stale-state",
    });
    await expect(service.push({ ...base, authority: "approval-gated" })).resolves.toEqual({
      status: "rejected",
      reason: "approval-required",
    });
    expect(mutation.push).toHaveBeenCalledTimes(1);
  });

  it("serializes mutations for the same checkout", async () => {
    const observation = readyObservation();
    let active = 0;
    let maximumActive = 0;
    const releases: Array<() => void> = [];
    const stage = vi.fn(async () => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise<void>((resolve) => releases.push(resolve));
      active -= 1;
      return { status: "applied" as const };
    });
    const mutation = { ...mutationPort(), stage };
    const service = new GitService({ observe: vi.fn(async () => observation) }, mutation);
    const input = {
      checkoutId: "checkout-1",
      checkoutRoot: "/repo",
      paths: ["file.txt"],
      expectedStateToken: observation.stateToken,
    };

    const first = service.stage(input);
    const second = service.stage(input);
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    expect(stage).toHaveBeenCalledTimes(1);
    releases.shift()!();
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    releases.shift()!();
    await Promise.all([first, second]);

    expect(maximumActive).toBe(1);
  });

  it("serializes stage and rewind across Project ids on one root without blocking another root", async () => {
    const observation = readyObservation();
    const mutation = {
      ...mutationPort(),
      localCheckoutRoot: (root: string) => (root === "/alias" ? "/repo" : root),
    };
    const observe = vi.fn(async (checkoutRoot: string) => ({ ...observation, checkoutRoot }));
    const service = new GitService({ observe }, mutation);
    const otherProject = new GitService({ observe }, mutation);
    const held = Promise.withResolvers<void>();
    mutation.restoreWorkingTree.mockImplementationOnce(async () => {
      await held.promise;
      return { status: "applied" };
    });
    const restore = service.restoreCheckpoint({
      checkoutId: "checkout-1",
      checkoutRoot: "/repo",
      snapshot: { index: "a".repeat(40), worktree: "b".repeat(40) },
      rewind: { current: () => true, paths: "folder" },
    });
    const stage = (checkoutRoot: string) =>
      otherProject.stage({
        checkoutId: "checkout-2",
        checkoutRoot,
        expectedStateToken: observation.stateToken,
        paths: ["file.txt"],
      });
    try {
      await vi.waitFor(() => expect(mutation.restoreWorkingTree).toHaveBeenCalledOnce());
      const waiting = stage("/alias");
      await expect(stage("/other")).resolves.toMatchObject({ status: "applied" });
      expect(mutation.stage).toHaveBeenCalledOnce();
      expect(mutation.stage).toHaveBeenCalledWith(
        expect.objectContaining({ checkoutRoot: "/other" }),
        undefined,
      );
      held.resolve();
      await expect(waiting).resolves.toMatchObject({ status: "applied" });
      expect(mutation.stage).toHaveBeenCalledTimes(2);
    } finally {
      held.resolve();
      await restore;
    }
  });

  it("a turn starts before its scratch index is removed, and the checkout's next Git work waits for the removal", async () => {
    const mutation = mutationPort();
    let finishRemoval: (() => void) | undefined;
    const removed = new Promise<void>((resolve) => {
      finishRemoval = resolve;
    });
    const captureWorkingTree = vi.fn(async () => ({
      result: {
        status: "captured" as const,
        snapshot: { worktree: "d".repeat(40), index: "e".repeat(40) },
        anchorId: "3f1b0c9a-5d42-4e77-9a1c-6b2e8f0d4c31",
      },
      removed,
    }));
    const service = new GitService(
      { observe: vi.fn(async () => readyObservation()) },
      { ...mutation, captureWorkingTree },
    );
    const base = { checkoutId: "checkout-1", checkoutRoot: "/repo" } as const;

    // The checkpoint answers while its scratch index is still being removed.
    await expect(service.checkpoint(base)).resolves.toMatchObject({ status: "captured" });
    const next = service.checkpoint(base);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(captureWorkingTree).toHaveBeenCalledOnce();
    expect(mutation.snapshotWorkingTree).not.toHaveBeenCalled();

    finishRemoval?.();
    await expect(next).resolves.toMatchObject({ status: "captured" });
    expect(captureWorkingTree).toHaveBeenCalledTimes(2);
  });

  it("checkpoints the working tree without committing, and records what a restore replaced", async () => {
    const observation = readyObservation();
    const mutation = mutationPort();
    const service = new GitService({ observe: vi.fn(async () => observation) }, mutation);
    const base = { checkoutId: "checkout-1", checkoutRoot: "/repo" } as const;
    const snapshot = { worktree: "f".repeat(40), index: "0".repeat(40) };

    const captured = await service.checkpoint(base);
    expect(captured).toMatchObject({ status: "captured" });
    // A checkpoint records content and nothing else: it must not produce a
    // commit, which would put a turn's undo point into the branch history.
    expect(mutation.commit).not.toHaveBeenCalled();
    // The checkout names the anchors, so one checkout's cleanup cannot reach a
    // sibling worktree's checkpoints in the ref store they share.
    expect(mutation.snapshotWorkingTree).toHaveBeenCalledWith(
      { checkoutRoot: "/repo", checkoutId: "checkout-1" },
      undefined,
    );
    // A turn's checkpoint stays anchored for as long as the checkout does.
    expect(mutation.releaseCheckpoint).not.toHaveBeenCalled();

    // The state a restore overwrites is checkpointed first and handed back, so
    // the user can undo the restore itself.
    await expect(service.restoreCheckpoint({ ...base, snapshot })).resolves.toEqual({
      status: "applied",
      undo: { worktree: "d".repeat(40), index: "e".repeat(40), head: "a".repeat(40) },
    });
    expect(mutation.restoreWorkingTree).toHaveBeenCalledWith(
      { checkoutRoot: "/repo", snapshot },
      undefined,
    );
  });

  it("compares an earlier capture with the checkout as it stands, and keeps no anchor for it", async () => {
    const observation = readyObservation();
    const mutation = mutationPort();
    const changes = [{ path: "src/app.ts", insertions: 4, deletions: 1, binary: false }];
    const readTreeChanges = vi.fn(async () => ({ status: "ready" as const, changes }));
    const service = new GitService(
      { observe: vi.fn(async () => observation), readTreeChanges },
      mutation,
    );
    const base = { checkoutId: "checkout-1", checkoutRoot: "/repo", from: "f".repeat(40) };

    await expect(service.changesSince(base)).resolves.toEqual({ status: "ready", changes });
    // The present is captured like any checkpoint, then compared tree to tree.
    expect(readTreeChanges).toHaveBeenCalledWith(
      { checkoutRoot: "/repo", from: "f".repeat(40), to: "d".repeat(40) },
      undefined,
    );
    // Nobody will restore to this capture, so it must not pin a tree for the
    // life of the checkout the way a turn's checkpoint does.
    expect(mutation.releaseCheckpoint).toHaveBeenCalledWith(
      {
        checkoutRoot: "/repo",
        checkoutId: "checkout-1",
        anchorId: "3f1b0c9a-5d42-4e77-9a1c-6b2e8f0d4c31",
      },
      undefined,
    );

    await service.changesSince({ ...base, includeSnapshot: true, rewindPreview: true });
    expect(readTreeChanges).toHaveBeenLastCalledWith(
      { checkoutRoot: "/repo", from: base.from, to: "d".repeat(40), rewindPreview: true },
      undefined,
    );

    // A checkout that cannot be captured has no change list, never an empty one.
    mutation.snapshotWorkingTree.mockResolvedValueOnce({ status: "failed" } as never);
    await expect(service.changesSince(base)).resolves.toEqual({ status: "unavailable" });
    await expect(
      new GitService({ observe: vi.fn(async () => observation) }, mutation).changesSince(base),
    ).resolves.toEqual({ status: "unavailable" });
  });

  it("compares three turns from the second message, omitting earlier and reverted edits", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-review-interval-")));
    const sandbox = createFakeSandboxConfinement();
    try {
      const gitExecutable = (process.env.PATH ?? "")
        .split(delimiter)
        .map((entry) => resolve(entry, "git"))
        .find((candidate) => existsSync(candidate));
      if (!gitExecutable) throw new Error("Configured Git is unavailable.");
      const git = (...args: string[]) =>
        execFileSync(gitExecutable, ["-C", root, ...args], { encoding: "utf8", timeout: 5_000 });
      git("init", "-b", "main");
      const options = {
        confinement: sandbox.confinement,
        temporaryDirectory: sandbox.temporaryDirectory,
        gitExecutable,
      };
      const service = new GitService(
        new GitObservationPort(options),
        new GitMutationPort(undefined, options),
      );
      const scope = { checkoutId: "1e4d8b52-0c37-4a91-9f26-8b3d5c7e0a14", checkoutRoot: root };
      const start = async () => {
        const point = await service.checkpoint(scope);
        if (point.status !== "captured") throw new Error("No starting checkpoint.");
        return point.snapshot.worktree;
      };
      const write = (path: string, text: string) => writeFileSync(join(root, path), text + "\n");
      write("reverted.txt", "original");
      git("add", "reverted.txt");
      await start();
      write("earlier.txt", "before the selected message");
      const from = await start();
      write("selected.txt", "during the selected turn");
      write("reverted.txt", "temporary");
      await start();
      write("later.txt", "during a later turn");
      write("reverted.txt", "original");
      const refs = () => git("for-each-ref", "--format=%(refname)", "refs/octant/checkpoints");
      const retained = refs();
      const index = git("ls-files", "--stage");
      const result = await service.changesSince({ ...scope, from, includeDiff: true });
      if (result.status !== "ready" || !result.capture) throw new Error("No comparison.");
      expect(result.capture.from).toBe(from);
      expect(result.changes.map(({ path }) => path)).toEqual(["later.txt", "selected.txt"]);
      expect(result.capture.diff.text).toContain("+during the selected turn");
      expect(result.capture.diff.text).toContain("+during a later turn");
      expect(result.capture.diff.text).not.toMatch(/earlier\.txt|reverted\.txt/);
      expect(refs()).toBe(retained);
      expect(git("ls-files", "--stage")).toBe(index);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(sandbox.root, { recursive: true, force: true });
    }
  });

  it.each(["ready", "failed diff", "aborted", "revoked"] as const)(
    "captures a bounded preview from one immutable current tree and releases it (%s)",
    async (phase) => {
      const mutation = mutationPort();
      const controller = new AbortController();
      let current = true;
      const changes = [{ path: "src/app.ts", insertions: 1, deletions: 1, binary: false }];
      const diff = { text: "captured patch", byteLength: 14, truncated: false };
      const readTreeDiff = vi.fn(async () => {
        if (phase === "aborted") controller.abort();
        if (phase === "revoked") current = false;
        return phase === "failed diff"
          ? { status: "unavailable" as const }
          : { status: "ready" as const, paths: ["src/app.ts"], diff };
      });
      const service = new GitService(
        {
          observe: vi.fn(async () => readyObservation()),
          readTreeChanges: vi.fn(async () => ({ status: "ready" as const, changes })),
          readTreeDiff,
        },
        mutation,
      );
      const result = await service.changesSince(
        {
          checkoutId: "checkout-1",
          checkoutRoot: "/repo",
          from: "f".repeat(40),
          includeDiff: true,
          captureCurrent: () => current,
        },
        controller.signal,
      );
      expect(result).toEqual(
        phase === "ready"
          ? {
              status: "ready",
              changes,
              capture: { from: "f".repeat(40), to: "d".repeat(40), diff },
            }
          : { status: "unavailable" },
      );
      expect(mutation.snapshotWorkingTree).toHaveBeenCalledOnce();
      expect(mutation.releaseCheckpoint).toHaveBeenCalledWith(
        {
          checkoutRoot: "/repo",
          checkoutId: "checkout-1",
          anchorId: "3f1b0c9a-5d42-4e77-9a1c-6b2e8f0d4c31",
        },
        undefined,
      );
    },
  );

  it("does not snapshot the working tree when the thread is Plan", async () => {
    const observation = readyObservation();
    const mutation = mutationPort();
    const readTreeChanges = vi.fn(async () => ({ status: "ready" as const, changes: [] }));
    const service = new GitService(
      { observe: vi.fn(async () => observation), readTreeChanges },
      mutation,
    );

    await expect(
      service.changesSince({
        checkoutId: "checkout-1",
        checkoutRoot: "/repo",
        from: "f".repeat(40),
        executionPolicy: "plan",
      }),
    ).resolves.toEqual({ status: "unavailable" });
    expect(mutation.snapshotWorkingTree).not.toHaveBeenCalled();
    expect(readTreeChanges).not.toHaveBeenCalled();
  });

  it("does not snapshot a queued capture after the thread becomes Plan", async () => {
    const observation = readyObservation();
    const releases: Array<() => void> = [];
    const stage = vi.fn(async () => {
      await new Promise<void>((resolve) => releases.push(resolve));
      return { status: "applied" as const };
    });
    const mutation = { ...mutationPort(), stage };
    const service = new GitService(
      {
        observe: vi.fn(async () => observation),
        readTreeChanges: vi.fn(async () => ({ status: "ready" as const, changes: [] })),
      },
      mutation,
    );
    let policy: "approval-gated" | "plan" = "approval-gated";
    const held = service.stage({
      checkoutId: "checkout-1",
      checkoutRoot: "/repo",
      paths: ["file.txt"],
      expectedStateToken: observation.stateToken,
    });
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    const pending = service.changesSince({
      checkoutId: "checkout-1",
      checkoutRoot: "/repo",
      from: "f".repeat(40),
      executionPolicy: "approval-gated",
      resolveExecutionPolicy: () => policy,
    });
    policy = "plan";
    releases[0]!();
    await expect(pending).resolves.toEqual({ status: "unavailable" });
    expect(mutation.snapshotWorkingTree).not.toHaveBeenCalled();
    await held;
  });

  it("does not snapshot a queued capture after captureCurrent revokes authority", async () => {
    const observation = readyObservation();
    const releases: Array<() => void> = [];
    const stage = vi.fn(async () => {
      await new Promise<void>((resolve) => releases.push(resolve));
      return { status: "applied" as const };
    });
    const mutation = { ...mutationPort(), stage };
    const service = new GitService(
      {
        observe: vi.fn(async () => observation),
        readTreeChanges: vi.fn(async () => ({ status: "ready" as const, changes: [] })),
      },
      mutation,
    );
    let authorized = true;
    const held = service.stage({
      checkoutId: "checkout-1",
      checkoutRoot: "/repo",
      paths: ["file.txt"],
      expectedStateToken: observation.stateToken,
    });
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    const pending = service.changesSince({
      checkoutId: "checkout-1",
      checkoutRoot: "/repo",
      from: "f".repeat(40),
      executionPolicy: "approval-gated",
      captureCurrent: async () => authorized,
    });
    authorized = false;
    releases[0]!();
    await expect(pending).resolves.toEqual({ status: "unavailable" });
    expect(mutation.snapshotWorkingTree).not.toHaveBeenCalled();
    await held;
  });

  it("refuses a queued rewind after its host authority expires even when the trees match", async () => {
    const observation = readyObservation();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const mutation = mutationPort();
    mutation.stage.mockImplementationOnce(async () => {
      entered.resolve();
      await release.promise;
      return { status: "applied" as const };
    });
    const service = new GitService({ observe: async () => observation }, mutation);
    const base = { checkoutId: "checkout-1", checkoutRoot: "/repo" };
    const held = service.stage({
      ...base,
      paths: ["file.txt"],
      expectedStateToken: observation.stateToken,
    });
    await entered.promise;
    let authorized = true;
    const restore = () =>
      service.restoreCheckpoint({
        ...base,
        current: () => authorized,
        snapshot: { worktree: "f".repeat(40), index: "0".repeat(40) },
        rewind: { current: () => true, paths: "folder" },
      });
    const pending = restore();
    authorized = false;
    release.resolve();
    await held;
    const stale = { status: "rejected", reason: "stale-state" };
    await expect(pending).resolves.toEqual(stale);
    expect(mutation.snapshotWorkingTree).not.toHaveBeenCalled();

    authorized = true;
    const capture = mutation.snapshotWorkingTree.getMockImplementation()!;
    mutation.snapshotWorkingTree.mockImplementationOnce(async () => {
      const result = await capture();
      authorized = false;
      return result;
    });
    await expect(restore()).resolves.toEqual(stale);
    expect(mutation.releaseCheckpoint).toHaveBeenCalledOnce();
    expect(mutation.restoreWorkingTree).not.toHaveBeenCalled();
  });

  it("hands back the undo point when a restore fails part-way, but not when it is refused", async () => {
    const observation = readyObservation();
    const undo = { worktree: "d".repeat(40), index: "e".repeat(40), head: "a".repeat(40) };
    const base = { checkoutId: "checkout-1", checkoutRoot: "/repo" } as const;
    const snapshot = { worktree: "f".repeat(40), index: "0".repeat(40) };

    // A command the timeout killed may already have moved files, so the only
    // recovery point has to travel with the failure.
    const failing = {
      ...mutationPort(),
      restoreWorkingTree: vi.fn(async (): Promise<GitMutationResult> => ({ status: "failed" })),
    };
    await expect(
      new GitService({ observe: vi.fn(async () => observation) }, failing).restoreCheckpoint({
        ...base,
        snapshot,
      }),
    ).resolves.toEqual({ status: "failed", undo });
    // The undo point travels back, so its anchor has to stay: releasing it
    // would hand the caller a restore point Git is free to collect.
    expect(failing.releaseCheckpoint).not.toHaveBeenCalled();

    const interrupted = mutationPort();
    interrupted.restoreWorkingTree.mockRejectedValueOnce(new Error("working tree interrupted"));
    const paths = ["file.txt" as never];
    await expect(
      new GitService({ observe: vi.fn(async () => observation) }, interrupted).restoreCheckpoint({
        ...base,
        snapshot,
        rewind: { current: () => true, paths },
      }),
    ).resolves.toEqual({
      status: "failed",
      undo: { ...undo, selection: { paths, restored: snapshot } },
    });
    expect(interrupted.releaseCheckpoint).not.toHaveBeenCalled();

    // A rejection is refused before anything is written, so there is nothing
    // to undo and offering one would invite an unnecessary overwrite.
    const rejecting = {
      ...mutationPort(),
      restoreWorkingTree: vi.fn(async (): Promise<GitMutationResult> => ({
        status: "rejected",
        reason: "invalid-commit",
      })),
    };
    await expect(
      new GitService({ observe: vi.fn(async () => observation) }, rejecting).restoreCheckpoint({
        ...base,
        snapshot,
      }),
    ).resolves.toEqual({ status: "rejected", reason: "invalid-commit" });
    // Nobody was handed that capture, so it must not keep pinning trees for
    // the rest of the checkout's life.
    expect(rejecting.releaseCheckpoint).toHaveBeenCalledWith(
      {
        checkoutRoot: "/repo",
        checkoutId: "checkout-1",
        anchorId: "3f1b0c9a-5d42-4e77-9a1c-6b2e8f0d4c31",
      },
      undefined,
    );
  });

  it("only reverts an explicit commit from a clean expected state", async () => {
    const dirty = readyObservation();
    const mutation = mutationPort();
    const service = new GitService({ observe: vi.fn(async () => dirty) }, mutation);

    await expect(
      service.revert({
        checkoutId: "checkout-1",
        checkoutRoot: "/repo",
        oid: headOid,
        expectedStateToken: dirty.stateToken,
      }),
    ).resolves.toEqual({ status: "rejected", reason: "dirty-checkout" });

    const clean = {
      ...dirty,
      statusEntries: [],
      changedPaths: [],
      stagedSummary: [],
      stateToken: "clean-token",
    };
    const cleanMutation = mutationPort();
    const cleanService = new GitService({ observe: vi.fn(async () => clean) }, cleanMutation);
    await expect(
      cleanService.revert({
        checkoutId: "checkout-1",
        checkoutRoot: "/repo",
        oid: headOid,
        expectedStateToken: clean.stateToken,
      }),
    ).resolves.toMatchObject({ status: "applied" });
    expect(cleanMutation.revertCommit).toHaveBeenCalledWith(
      { checkoutRoot: "/repo", oid: headOid },
      undefined,
    );
  });

  it("forwards Plan execution policy into the mutation port per call", async () => {
    const observation = readyObservation();
    const mutation = mutationPort();
    const service = new GitService({ observe: vi.fn(async () => observation) }, mutation);

    await expect(
      service.stage({
        checkoutId: "checkout-1",
        checkoutRoot: "/repo",
        paths: ["file.txt"],
        expectedStateToken: observation.stateToken,
        executionPolicy: "plan",
      }),
    ).resolves.toEqual({ status: "applied" });
    expect(mutation.stage).toHaveBeenCalledWith(
      { checkoutRoot: "/repo", paths: ["file.txt"], executionPolicy: "plan" },
      undefined,
    );

    await expect(
      service.stage({
        checkoutId: "checkout-1",
        checkoutRoot: "/repo",
        paths: ["file.txt"],
        expectedStateToken: observation.stateToken,
      }),
    ).resolves.toEqual({ status: "applied" });
    expect(mutation.stage).toHaveBeenLastCalledWith(
      { checkoutRoot: "/repo", paths: ["file.txt"] },
      undefined,
    );
  });

  it("switches branches inside the per-checkout queue under the caller's token and live admission", async () => {
    const observation = readyObservation();
    const mutation = {
      ...mutationPort(),
      switchBranch: vi.fn(async () => ({
        status: "applied" as const,
        oid: "b".repeat(40),
        branch: "feature",
      })),
    };
    const observe = vi.fn(async () => observation);
    const service = new GitService({ observe }, mutation);
    const base = {
      checkoutId: "checkout-1",
      checkoutRoot: "/repo",
      branch: "feature",
      dirty: "refuse" as const,
      expectedStateToken: observation.stateToken,
    };

    await expect(service.switchBranch({ ...base, expectedStateToken: "stale" })).resolves.toEqual({
      status: "rejected",
      reason: "stale-state",
    });
    // Admission that lapsed while the call waited in the queue still refuses.
    await expect(service.switchBranch({ ...base, current: () => false })).resolves.toEqual({
      status: "rejected",
      reason: "stale-state",
    });
    expect(mutation.switchBranch).not.toHaveBeenCalled();

    await expect(service.switchBranch(base)).resolves.toEqual({
      status: "applied",
      oid: "b".repeat(40),
      branch: "feature",
    });
    // The token check reads the full untracked listing: the same setting the
    // switch preview asked for, so a file added inside an untracked directory
    // after the preview shows up as a changed token rather than stashed unseen.
    expect(observe).toHaveBeenCalledWith("/repo", undefined, { untrackedFiles: "all" });
    expect(mutation.switchBranch).toHaveBeenCalledWith(
      { checkoutRoot: "/repo", branch: "feature", dirty: "refuse" },
      undefined,
    );

    // Live admission is forwarded so the port rechecks it before each write,
    // not just once at the queue's head.
    const admission = () => true;
    await expect(service.switchBranch({ ...base, current: admission })).resolves.toEqual({
      status: "applied",
      oid: "b".repeat(40),
      branch: "feature",
    });
    expect(mutation.switchBranch).toHaveBeenLastCalledWith(
      { checkoutRoot: "/repo", branch: "feature", dirty: "refuse", current: admission },
      undefined,
    );
  });

  it("makes a branch only under the token the commit form read and while still admitted", async () => {
    const observation = readyObservation();
    const applied = { status: "applied" as const, oid: "b".repeat(40), branch: "fresh" };
    const createBranch = vi.fn(async () => applied);
    const observe = vi.fn(async () => observation);
    const service = new GitService({ observe }, { ...mutationPort(), createBranch });
    const base = {
      checkoutId: "checkout-1",
      checkoutRoot: "/repo",
      branch: "fresh",
      expectedStateToken: observation.stateToken,
    };

    for (const refused of [{ expectedStateToken: "stale" }, { current: () => false }])
      await expect(service.createBranch({ ...base, ...refused })).resolves.toEqual({
        status: "rejected",
        reason: "stale-state",
      });
    const unborn = new GitService(
      {
        observe: async () => ({ ...observation, head: { kind: "unborn" as const, name: "main" } }),
      },
      { ...mutationPort(), createBranch },
    );
    await expect(unborn.createBranch(base)).resolves.toEqual({
      status: "rejected",
      reason: "invalid-commit",
    });
    expect(createBranch).not.toHaveBeenCalled();

    await expect(service.createBranch(base)).resolves.toEqual(applied);
    expect(createBranch).toHaveBeenCalledWith(
      { checkoutRoot: "/repo", branch: "fresh" },
      undefined,
    );
    await expect(new GitService({ observe }, mutationPort()).createBranch(base)).resolves.toEqual({
      status: "unavailable",
    });
  });

  it("pulls only the checked-out branch from the observation the person saw", async () => {
    const observation = readyObservation();
    const mutation = {
      ...mutationPort(),
      fastForward: vi.fn(async () => ({ status: "applied" as const, oid: "b".repeat(40) })),
    };
    const service = new GitService({ observe: vi.fn(async () => observation) }, mutation);
    const base = {
      checkoutId: "checkout-1",
      checkoutRoot: "/repo",
      remote: "origin",
      expectedHeadOid: headOid,
      expectedStateToken: observation.stateToken,
      git: "host" as const,
      timeoutMs: 1_000,
    };

    await expect(service.pull({ ...base, expectedStateToken: "stale" })).resolves.toEqual({
      status: "rejected",
      reason: "stale-state",
    });
    await expect(service.pull({ ...base, expectedHeadOid: "c".repeat(40) })).resolves.toEqual({
      status: "rejected",
      reason: "stale-state",
    });
    await expect(service.pull({ ...base, remote: "upstream" })).resolves.toEqual({
      status: "rejected",
      reason: "remote-unavailable",
    });
    await expect(service.pull({ ...base, current: () => false })).resolves.toEqual({
      status: "rejected",
      reason: "stale-state",
    });
    expect(mutation.fastForward).not.toHaveBeenCalled();

    await expect(service.pull(base)).resolves.toEqual({ status: "applied", oid: "b".repeat(40) });
    expect(mutation.fastForward).toHaveBeenCalledWith(
      expect.objectContaining({
        checkoutRoot: "/repo",
        remote: "origin",
        branch: "main",
        expectedHeadOid: headOid,
        git: "host",
        timeoutMs: 1_000,
      }),
      undefined,
    );
  });

  it("refuses a pull as stale when the checkout changed while the branch was fetched", async () => {
    const observation = readyObservation();
    const observe = vi.fn(async () => observation);
    const mutation = {
      ...mutationPort(),
      fastForward: vi.fn(async (input: { readonly stillCurrent?: () => Promise<boolean> }) => {
        // The person stages a file while the fetch is on the network.
        observe.mockResolvedValue({ ...observation, stateToken: "after-staging" });
        return (await input.stillCurrent?.()) === false
          ? ({ status: "rejected", reason: "stale-state" } as const)
          : ({ status: "applied", oid: "b".repeat(40) } as const);
      }),
    };
    const service = new GitService({ observe }, mutation);
    await expect(
      service.pull({
        checkoutId: "checkout-1",
        checkoutRoot: "/repo",
        remote: "origin",
        expectedHeadOid: headOid,
        expectedStateToken: observation.stateToken,
        git: "host",
        timeoutMs: 1_000,
      }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-state" });
  });

  it("lets a detached checkout switch to a local branch with the same protections", async () => {
    const observation = {
      ...readyObservation(),
      head: { kind: "detached" as const, oid: headOid },
    };
    const mutation = {
      ...mutationPort(),
      switchBranch: vi.fn(async () => ({
        status: "applied" as const,
        oid: "b".repeat(40),
        branch: "feature",
      })),
    };
    const service = new GitService({ observe: vi.fn(async () => observation) }, mutation);

    await expect(
      service.switchBranch({
        checkoutId: "checkout-1",
        checkoutRoot: "/repo",
        branch: "feature",
        dirty: "refuse",
        expectedStateToken: observation.stateToken,
      }),
    ).resolves.toEqual({ status: "applied", oid: "b".repeat(40), branch: "feature" });
  });

  it("releases the temporary undo checkpoint anchor without the caller signal when restore throws", async () => {
    const controller = new AbortController();
    const mutation = mutationPort();
    mutation.restoreWorkingTree.mockImplementationOnce(async () => {
      controller.abort();
      throw new Error("restore-boom");
    });
    const service = new GitService({ observe: vi.fn(async () => readyObservation()) }, mutation);

    await expect(
      service.restoreCheckpoint(
        {
          checkoutId: "checkout-1",
          checkoutRoot: "/repo",
          snapshot: { worktree: "1".repeat(40), index: "2".repeat(40), head: headOid },
        },
        controller.signal,
      ),
    ).rejects.toThrow("restore-boom");

    expect(mutation.releaseCheckpoint).toHaveBeenCalledWith(
      {
        checkoutId: "checkout-1",
        checkoutRoot: "/repo",
        anchorId: "3f1b0c9a-5d42-4e77-9a1c-6b2e8f0d4c31",
      },
      undefined,
    );
  });
});

const headOid = "a".repeat(40);

function readyObservation(): GitObservation {
  const staged = { path: "file.txt", index: "M", worktree: " " };
  return {
    status: "ready",
    checkoutRoot: "/repo",
    head: { kind: "branch", name: "main", oid: headOid },
    statusEntries: [staged],
    changedPaths: ["file.txt"],
    insertions: 1,
    deletions: 0,
    stagedSummary: [staged],
    diff: { text: "", byteLength: 0, truncated: false },
    remotes: [{ name: "origin", fetchUrl: "/remote.git", pushUrl: "/remote.git" }],
    upstream: { remote: "origin", mergeRef: "refs/heads/main" },
    worktrees: [],
    stateToken: "state-token",
  };
}

function mutationPort() {
  return {
    stage: vi.fn(async () => ({ status: "applied" as const })),
    unstage: vi.fn(async () => ({ status: "applied" as const })),
    commit: vi.fn(async () => ({
      status: "applied" as const,
      oid: "b".repeat(40),
    })),
    push: vi.fn(async () => ({ status: "applied" as const })),
    discard: vi.fn(async () => ({ status: "applied" as const })),
    revertCommit: vi.fn(async () => ({ status: "applied" as const, oid: "c".repeat(40) })),
    snapshotWorkingTree: vi.fn(async () => ({
      status: "captured" as const,
      snapshot: { worktree: "d".repeat(40), index: "e".repeat(40), head: "a".repeat(40) },
      anchorId: "3f1b0c9a-5d42-4e77-9a1c-6b2e8f0d4c31",
    })),
    restoreWorkingTree: vi.fn(async () => ({ status: "applied" as const })),
    releaseCheckpoint: vi.fn(async () => {}),
  };
}
