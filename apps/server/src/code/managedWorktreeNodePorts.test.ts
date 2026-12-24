import { execFile } from "node:child_process";
import { chmod, link, mkdir, mkdtemp, readFile, realpath, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  CodeCheckoutId,
  decodeBindingRevisionId,
  decodeCodeRepositoryId,
  decodeCodeThreadId,
  decodeProjectId,
  decodeWindowId,
} from "@octant/contracts";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as boundedGit from "./boundedGit";
import { writeFile } from "node:fs/promises";
import { deriveManagedWorktreeCheckoutId } from "./managedCodeThreadCreation";
import { ManagedRootGrantStore } from "./managedRootGrantStore";
import {
  assessWorktreeLocation,
  createManagedWorktreeNodePorts,
  cleanMoveCheckout,
} from "./managedWorktreeNodePorts";
import { ManagedWorktreeReceiptStore } from "./managedWorktreeReceiptStore";
import { ManagedWorktreeReclaimService } from "./managedWorktreeReclaim";
import { createCleanedUpWorktrees } from "./cleanedUpWorktrees";
import { ManagedWorktreeService } from "./managedWorktreeService";
import {
  moveFileModes,
  restoredInventory,
  readMoveCommits,
  restoreMoveCommits,
} from "./moveWorkingChanges";

const execFileAsync = promisify(execFile);
const decodeCheckoutId = Schema.decodeUnknownSync(CodeCheckoutId);
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe("managed worktree Node ports", () => {
  it("keeps the file monitor off through Git's final cleanup check", async () => {
    const { root, repository } = await createRepository();
    const targetPath = join(root, "linked");
    await execFileAsync("git", ["-C", repository, "worktree", "add", "--detach", targetPath]);
    await execFileAsync("git", ["-C", repository, "config", "core.fsmonitor", "true"]);
    const commands = vi.spyOn(boundedGit, "runBoundedGit");
    const { git } = createManagedWorktreeNodePorts();
    try {
      expect(await git.removeWorktree({ repositoryRoot: repository, targetPath }, signal)).toEqual({
        status: "removed",
      });
      const args = commands.mock.calls.at(-1)?.[0].args;
      expect(args).toEqual(
        expect.arrayContaining(["core.fsmonitor=false", "worktree", "remove", targetPath]),
      );
    } finally {
      commands.mockRestore();
    }
    await expect(realpath(targetPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("creates, observes, and safely removes one owned disposable linked worktree", async () => {
    const fixture = await createRepository();
    const ports = createManagedWorktreeNodePorts();
    const observed = await ports.repository.observe(fixture.repository, signal);
    expect(observed.status).toBe("available");
    if (observed.status !== "available") throw new Error("repository fixture unavailable");
    const repositoryId = decodeCodeRepositoryId(observed.repositoryId);
    const threadId = decodeCodeThreadId("80000000-0000-4000-8000-000000000001");
    const checkoutId = decodeCheckoutId("80000000-0000-4000-8000-000000000002");
    const service = new ManagedWorktreeService({
      grants: new ManagedRootGrantStore(() => "80000000-0000-4000-8000-000000000003"),
      receipts: new ManagedWorktreeReceiptStore({
        dataDirectory: fixture.data,
        uuid: () => "80000000-0000-4000-8000-000000000004",
        clock: () => "2026-07-20T22:00:00.000Z",
      }),
      ...ports,
      authority: {
        observeCleanupEligibility: async () => ({
          status: "eligible",
          active: false,
          delivered: true,
          checkoutId,
          repositoryId,
        }),
      },
      now: () => 1_000,
    });
    const input = {
      authenticatedWindowId: decodeWindowId("80000000-0000-4000-8000-000000000005"),
      projectId: decodeProjectId("80000000-0000-4000-8000-000000000006"),
      bindingRevisionId: decodeBindingRevisionId("80000000-0000-4000-8000-000000000007"),
      repositoryId,
      repositoryRoot: await realpath(fixture.repository),
      threadId,
      checkoutId,
      branchIntent: "feature/managed-fixture",
      startPoint: observed.checkout.head,
      sourceBranch: "development",
      sourceMode: "local" as const,
    } as const;

    const plan = await service.planCreation(input, signal);
    expect(plan.status).toBe("planned");
    if (plan.status !== "planned") throw new Error("expected creation plan");
    expect(plan.targetPath).toBe(
      join(
        dirname(await realpath(fixture.repository)),
        ".octant-worktrees",
        repositoryId,
        threadId,
      ),
    );

    const created = await service.create({ ...input, grantId: plan.grant.grantId }, signal);
    expect(created.status).toBe("ready");
    if (created.status !== "ready") throw new Error("expected ready worktree");
    expect((await ports.repository.observe(created.targetPath, signal)).status).toBe("available");

    // Checkpoint anchors of both this checkout and a sibling sharing the
    // repository's one ref store, which is the arrangement a wholesale cleanup
    // has to be careful with.
    const sibling = "80000000-0000-4000-8000-000000000008";
    const tree = (
      await execFileAsync("git", ["-C", created.targetPath, "write-tree"])
    ).stdout.trim();
    for (const id of [checkoutId, sibling]) {
      await execFileAsync("git", [
        "-C",
        fixture.repository,
        "update-ref",
        `refs/octant/checkpoints/${id}/80000000-0000-4000-8000-000000000009/worktree`,
        tree,
      ]);
    }

    const cleaned = await service.cleanup(
      { receiptId: created.receipt.receiptId, confirmedByLocalUser: true },
      signal,
    );
    expect(cleaned.status).toBe("removed");
    expect(await ports.filesystem.pathExists(created.targetPath, signal)).toBe(false);
    // Removing the worktree does not reach the refs, so cleanup must: the
    // gone checkout's anchors go, and only its own.
    expect(await refs(fixture.repository, `refs/octant/checkpoints/${checkoutId}`)).toEqual([]);
    expect(await refs(fixture.repository, `refs/octant/checkpoints/${sibling}`)).toEqual([
      `refs/octant/checkpoints/${sibling}/80000000-0000-4000-8000-000000000009/worktree`,
    ]);
  });

  describe("discarding a Benchmarks cell's worktree", () => {
    const cellBranch = "benchmark/aabbccdd/001122334455";

    async function readyWorktree(branch: string, threadSuffix: string) {
      const fixture = await createRepository();
      const ports = createManagedWorktreeNodePorts();
      const observed = await ports.repository.observe(fixture.repository, signal);
      if (observed.status !== "available") throw new Error("repository fixture unavailable");
      const repositoryId = decodeCodeRepositoryId(observed.repositoryId);
      const threadId = decodeCodeThreadId(`81000000-0000-4000-8000-00000000000${threadSuffix}`);
      const checkoutId = deriveManagedWorktreeCheckoutId({ repositoryId, threadId });
      let next = 0;
      const receipts = new ManagedWorktreeReceiptStore({
        dataDirectory: fixture.data,
        uuid: () => `81000000-0000-4000-8000-0000000001${String(++next).padStart(2, "0")}`,
        clock: () => "2026-07-20T22:00:00.000Z",
      });
      const service = new ManagedWorktreeService({
        grants: new ManagedRootGrantStore(() => "81000000-0000-4000-8000-0000000000a1"),
        receipts,
        ...ports,
        authority: {
          observeCleanupEligibility: async () => ({
            status: "eligible",
            active: false,
            delivered: true,
            checkoutId,
            repositoryId,
          }),
        },
        now: () => 1_000,
      });
      const input = {
        authenticatedWindowId: decodeWindowId("81000000-0000-4000-8000-0000000000a2"),
        projectId: decodeProjectId("81000000-0000-4000-8000-0000000000a3"),
        bindingRevisionId: decodeBindingRevisionId("81000000-0000-4000-8000-0000000000a4"),
        repositoryId,
        repositoryRoot: await realpath(fixture.repository),
        threadId,
        checkoutId,
        branchIntent: branch,
        startPoint: observed.checkout.head,
        sourceBranch: "development",
        sourceMode: "local" as const,
      } as const;
      const plan = await service.planCreation(input, signal);
      if (plan.status !== "planned") throw new Error("expected creation plan");
      const created = await service.create({ ...input, grantId: plan.grant.grantId }, signal);
      if (created.status !== "ready") throw new Error("expected ready worktree");
      // What an agent leaves behind: an edit to a tracked file and a new one.
      await writeFile(join(created.targetPath, "untracked.txt"), "work in progress\n");
      return { fixture, ports, service, created, receipts };
    }

    async function branches(repository: string): Promise<string[]> {
      return refs(repository, "refs/heads");
    }

    it("removes a dirty worktree and deletes the cell's own branch", async () => {
      const { fixture, ports, service, created } = await readyWorktree(cellBranch, "1");

      // Without the flag, cleanup is what it always was: a dirty worktree stays.
      await expect(
        service.cleanup(
          { receiptId: created.receipt.receiptId, confirmedByLocalUser: true },
          signal,
        ),
      ).resolves.toMatchObject({ status: "refused", reason: "dirty" });
      expect(await ports.filesystem.pathExists(created.targetPath, signal)).toBe(true);

      const cleaned = await service.cleanup(
        {
          receiptId: created.receipt.receiptId,
          confirmedByLocalUser: true,
          discardChanges: { branch: cellBranch },
        },
        signal,
      );

      expect(cleaned.status).toBe("removed");
      expect(await ports.filesystem.pathExists(created.targetPath, signal)).toBe(false);
      expect(await branches(fixture.repository)).toEqual(["refs/heads/development"]);
    });

    it("finishes the branch delete on a retry when the worktree went but the branch stayed", async () => {
      const { fixture, service, created, receipts } = await readyWorktree(cellBranch, "3");
      // A first purge removed the worktree and recorded cleanup-pending, then
      // the branch delete failed.
      await execFileAsync("git", [
        "-C",
        fixture.repository,
        "worktree",
        "remove",
        "--force",
        created.targetPath,
      ]);
      await receipts.transition(created.receipt.receiptId, "cleanup-pending");
      expect(await branches(fixture.repository)).toContain(`refs/heads/${cellBranch}`);

      const retried = await service.cleanup(
        {
          receiptId: created.receipt.receiptId,
          confirmedByLocalUser: true,
          discardChanges: { branch: cellBranch },
        },
        signal,
      );

      expect(retried.status).toBe("removed");
      expect(await branches(fixture.repository)).toEqual(["refs/heads/development"]);
    });

    it("deletes the branch of a receipt that is already removed, only when asked to discard", async () => {
      const { fixture, service, created, receipts } = await readyWorktree(cellBranch, "4");
      await execFileAsync("git", [
        "-C",
        fixture.repository,
        "worktree",
        "remove",
        "--force",
        created.targetPath,
      ]);
      await receipts.transition(created.receipt.receiptId, "cleanup-pending");
      await receipts.transition(created.receipt.receiptId, "removed");

      // Every other caller sees a removed worktree and nothing more.
      await service.cleanup(
        { receiptId: created.receipt.receiptId, confirmedByLocalUser: true },
        signal,
      );
      expect(await branches(fixture.repository)).toContain(`refs/heads/${cellBranch}`);

      await expect(
        service.cleanup(
          {
            receiptId: created.receipt.receiptId,
            confirmedByLocalUser: true,
            discardChanges: { branch: cellBranch },
          },
          signal,
        ),
      ).resolves.toMatchObject({ status: "removed" });
      expect(await branches(fixture.repository)).toEqual(["refs/heads/development"]);
    });

    it("refuses to discard a worktree whose branch is not a benchmark cell's, and leaves everything", async () => {
      const { fixture, ports, service, created } = await readyWorktree("feature/mine", "2");

      for (const branch of [
        "feature/mine",
        "benchmark/aabbccdd",
        "benchmark/aabbccdd/001122334455",
      ]) {
        await expect(
          service.cleanup(
            {
              receiptId: created.receipt.receiptId,
              confirmedByLocalUser: true,
              discardChanges: { branch },
            },
            signal,
          ),
        ).resolves.toMatchObject({ status: "refused", reason: "mismatched" });
      }
      expect(await ports.filesystem.pathExists(created.targetPath, signal)).toBe(true);
      expect(await branches(fixture.repository)).toContain("refs/heads/feature/mine");
    });
  });

  it("counts a worktree delivered only once its commit is on another branch or a remote", async () => {
    const fixture = await createRepository();
    const git = (...args: string[]) =>
      execFileAsync(
        "git",
        ["-c", "user.name=Octant Test", "-c", "user.email=test@octant.local", ...args],
        { env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } },
      );
    const worktree = join(fixture.root, "worktree");
    await git("-C", fixture.repository, "worktree", "add", "-b", "feature/x", worktree);
    const { git: port } = createManagedWorktreeNodePorts();
    const delivered = () =>
      port.isDelivered?.({ targetPath: worktree, branch: "feature/x" }, signal);

    // Nothing new yet: the commit is the one development already has.
    await expect(delivered()).resolves.toEqual({ status: "observed", delivered: true });
    await git("-C", worktree, "commit", "--allow-empty", "-m", "work");
    await expect(delivered()).resolves.toEqual({ status: "observed", delivered: false });
    await git("-C", fixture.repository, "merge", "--ff-only", "feature/x");
    await expect(delivered()).resolves.toEqual({ status: "observed", delivered: true });
    await git("-C", worktree, "commit", "--allow-empty", "-m", "more work");
    await expect(delivered()).resolves.toEqual({ status: "observed", delivered: false });
    await git("-C", fixture.repository, "update-ref", "refs/remotes/origin/feature/x", "feature/x");
    await expect(delivered()).resolves.toEqual({ status: "observed", delivered: true });
  });

  describe("restorable cleanup against real Git", () => {
    async function readyWorktree() {
      const fixture = await createRepository();
      const ports = createManagedWorktreeNodePorts();
      const observed = await ports.repository.observe(fixture.repository, signal);
      if (observed.status !== "available") throw new Error("repository fixture unavailable");
      const repositoryId = decodeCodeRepositoryId(observed.repositoryId);
      const threadId = decodeCodeThreadId("81000000-0000-4000-8000-000000000001");
      const checkoutId = deriveManagedWorktreeCheckoutId({ repositoryId, threadId });
      const receipts = new ManagedWorktreeReceiptStore({
        dataDirectory: fixture.data,
        uuid: () => "81000000-0000-4000-8000-000000000004",
      });
      const authority = {
        observeCleanupEligibility: async () => ({
          status: "eligible" as const,
          active: true,
          delivered: true,
          checkoutId,
          repositoryId,
        }),
      };
      const service = new ManagedWorktreeService({
        grants: new ManagedRootGrantStore(() => "81000000-0000-4000-8000-000000000003"),
        receipts,
        ...ports,
        authority,
        now: () => 1_000,
      });
      const input = {
        authenticatedWindowId: decodeWindowId("81000000-0000-4000-8000-000000000005"),
        projectId: decodeProjectId("81000000-0000-4000-8000-000000000006"),
        bindingRevisionId: decodeBindingRevisionId("81000000-0000-4000-8000-000000000007"),
        repositoryId,
        repositoryRoot: await realpath(fixture.repository),
        threadId,
        checkoutId,
        branchIntent: "feature/restorable",
        startPoint: observed.checkout.head,
        sourceBranch: "development",
        sourceMode: "local" as const,
      } as const;
      const plan = await service.planCreation(input, signal);
      if (plan.status !== "planned") throw new Error("expected creation plan");
      const created = await service.create({ ...input, grantId: plan.grant.grantId }, signal);
      if (created.status !== "ready") throw new Error("expected ready worktree");
      const reclaimService = new ManagedWorktreeReclaimService({
        receipts,
        ...ports,
        authority,
      });
      const git = (...args: string[]) =>
        execFileAsync(
          "git",
          ["-c", "user.name=Octant Test", "-c", "user.email=test@octant.local", ...args],
          { env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } },
        );
      return {
        fixture,
        ports,
        created,
        git,
        checkoutId,
        receipts,
        authority,
        receiptId: created.receipt.receiptId,
        reclaim: (
          trigger: "inactivity" | "settled" | "delivered" | "unchanged" = "inactivity",
          options?: {
            readonly ignoredFiles?: "keep" | "remove";
            readonly triggers?: ReadonlyArray<"inactivity" | "settled" | "delivered" | "unchanged">;
          },
        ) =>
          reclaimService.reclaim(
            {
              receiptId: created.receipt.receiptId,
              trigger,
              ...(options?.triggers === undefined ? {} : { triggers: options.triggers }),
              ...(options?.ignoredFiles === undefined
                ? {}
                : { ignoredFiles: options.ignoredFiles }),
              isIdle: () => true,
            },
            signal,
          ),
        restore: () => reclaimService.restore({ receiptId: created.receipt.receiptId }, signal),
        abandon: () => reclaimService.abandon({ receiptId: created.receipt.receiptId }, signal),
        state: async () => (await receipts.load(created.receipt.receiptId))?.state,
        /** What a person's Restore button reaches: the same service, behind the thread's own answer. */
        personRestore: () => {
          const thread = { id: threadId, projectId: "p", checkoutId, title: "t" };
          return createCleanedUpWorktrees({
            readCodeThreads: () => [thread] as never,
            readCodeThread: () => thread as never,
            readCodeCheckout: () =>
              ({
                kind: "managed-worktree",
                ownershipReceiptId: created.receipt.receiptId,
              }) as never,
            loadReceipt: (id) => receipts.load(id),
            restore: (id, stop) => reclaimService.restore({ receiptId: id }, stop),
            abandon: (id, stop) => reclaimService.abandon({ receiptId: id }, stop),
          }).restore(threadId);
        },
      };
    }

    it("sees untracked files, ignored files and empty folders that no commit holds, and a branch's commit", async () => {
      const w = await readyWorktree();
      const files = () => w.ports.git.hasUnrecoverableFiles?.(w.created.targetPath, signal);
      await expect(files()).resolves.toEqual({ status: "observed", found: false });
      await writeFile(join(w.created.targetPath, "notes.txt"), "keep");
      await expect(files()).resolves.toEqual({ status: "observed", found: true });
      await rm(join(w.created.targetPath, "notes.txt"));
      await mkdir(join(w.created.targetPath, "empty-folder"));
      await expect(files()).resolves.toEqual({ status: "observed", found: true });
      await rm(join(w.created.targetPath, "empty-folder"), { recursive: true });
      await writeFile(join(w.created.targetPath, ".gitignore"), "build/\n");
      await w.git("-C", w.created.targetPath, "add", ".gitignore");
      await w.git("-C", w.created.targetPath, "commit", "-m", "ignore build");
      await expect(files()).resolves.toEqual({ status: "observed", found: false });
      await mkdir(join(w.created.targetPath, "build"));
      await writeFile(join(w.created.targetPath, "build", "out.js"), "built");
      await expect(files()).resolves.toEqual({ status: "observed", found: true });

      const head = (await w.git("-C", w.created.targetPath, "rev-parse", "HEAD")).stdout.trim();
      await expect(
        w.ports.git.resolveBranchHead?.(
          { repositoryRoot: await realpath(w.fixture.repository), branch: "feature/restorable" },
          signal,
        ),
      ).resolves.toEqual({ status: "observed", head });
      await expect(
        w.ports.git.resolveBranchHead?.(
          { repositoryRoot: await realpath(w.fixture.repository), branch: "feature/missing" },
          signal,
        ),
      ).resolves.toEqual({ status: "observed" });
      await expect(
        w.ports.git.resolveBranchHead?.(
          { repositoryRoot: await realpath(w.fixture.repository), branch: "--bad" },
          signal,
        ),
      ).resolves.toEqual({ status: "failed" });
    });

    it("removes only the folder, keeps the branch, its commits and the checkpoint refs, then restores the same commit", async () => {
      const w = await readyWorktree();
      await writeFile(join(w.created.targetPath, "work.txt"), "committed work");
      await w.git("-C", w.created.targetPath, "add", "work.txt");
      await w.git("-C", w.created.targetPath, "commit", "-m", "work");
      const head = (await w.git("-C", w.created.targetPath, "rev-parse", "HEAD")).stdout.trim();
      const tree = (await w.git("-C", w.created.targetPath, "write-tree")).stdout.trim();
      const anchor = `refs/octant/checkpoints/${w.checkoutId}/81000000-0000-4000-8000-000000000009/worktree`;
      await w.git("-C", w.fixture.repository, "update-ref", anchor, tree);

      await expect(w.reclaim()).resolves.toMatchObject({ status: "reclaimed" });
      expect(await w.ports.filesystem.pathExists(w.created.targetPath, signal)).toBe(false);
      expect(await w.state()).toBe("reclaimed");
      expect(await refs(w.fixture.repository, "refs/heads")).toContain(
        "refs/heads/feature/restorable",
      );
      expect(await refs(w.fixture.repository, `refs/octant/checkpoints/${w.checkoutId}`)).toEqual([
        anchor,
      ]);

      await expect(w.restore()).resolves.toMatchObject({ status: "restored" });
      expect(await w.state()).toBe("ready");
      expect((await w.git("-C", w.created.targetPath, "rev-parse", "HEAD")).stdout.trim()).toBe(
        head,
      );
      expect((await w.git("-C", w.created.targetPath, "status", "--porcelain")).stdout).toBe("");
    });

    it("keeps a folder with untracked or ignored files, and refuses to restore onto a branch that moved", async () => {
      const w = await readyWorktree();
      await writeFile(join(w.created.targetPath, "scratch.txt"), "not committed");
      await expect(w.reclaim()).resolves.toEqual({ status: "refused", reason: "dirty" });
      await rm(join(w.created.targetPath, "scratch.txt"));
      await mkdir(join(w.created.targetPath, "empty-folder"));
      await expect(w.reclaim()).resolves.toEqual({
        status: "refused",
        reason: "unrecoverable-files",
      });
      expect(await w.ports.filesystem.pathExists(w.created.targetPath, signal)).toBe(true);
      expect(await w.state()).toBe("ready");
      await rm(join(w.created.targetPath, "empty-folder"), { recursive: true });

      await expect(w.reclaim()).resolves.toMatchObject({ status: "reclaimed" });
      // Someone moves the branch while the folder is gone.
      await w.git("-C", w.fixture.repository, "commit", "--allow-empty", "-m", "elsewhere");
      await w.git("-C", w.fixture.repository, "branch", "-f", "feature/restorable", "development");
      await expect(w.restore()).resolves.toEqual({ status: "refused", reason: "restore-mismatch" });
      expect(await w.ports.filesystem.pathExists(w.created.targetPath, signal)).toBe(false);
      expect(await w.state()).toBe("reclaimed");
    });

    it("tells the person the recorded branch and commit when the branch moved or is gone, and restores once it is back", async () => {
      const w = await readyWorktree();
      const head = (await w.git("-C", w.created.targetPath, "rev-parse", "HEAD")).stdout.trim();
      await expect(w.reclaim()).resolves.toMatchObject({ status: "reclaimed" });
      await w.git("-C", w.fixture.repository, "commit", "--allow-empty", "-m", "elsewhere");
      await w.git("-C", w.fixture.repository, "branch", "-f", "feature/restorable", "development");
      for (const gone of [false, true]) {
        if (gone) await w.git("-C", w.fixture.repository, "branch", "-D", "feature/restorable");
        const refused = await w.personRestore();
        expect(refused).toMatchObject({ reason: "branch-changed" });
        expect(JSON.stringify(refused)).toContain("feature/restorable");
        expect(JSON.stringify(refused)).toContain(head);
        expect(await w.state()).toBe("reclaimed");
      }
      await w.git("-C", w.fixture.repository, "branch", "feature/restorable", head);
      await expect(w.personRestore()).resolves.toMatchObject({
        kind: "cleaned-up-worktree-restored",
      });
      expect(await w.state()).toBe("ready");
      expect((await w.git("-C", w.created.targetPath, "rev-parse", "HEAD")).stdout.trim()).toBe(
        head,
      );
    });

    async function committedFile(w: Awaited<ReturnType<typeof readyWorktree>>) {
      await writeFile(join(w.created.targetPath, "tracked.txt"), "one\n");
      await w.git("-C", w.created.targetPath, "add", "tracked.txt");
      await w.git("-C", w.created.targetPath, "commit", "-m", "track");
    }

    it("keeps a folder whose edit Git was told to ignore, and one on a sparse checkout", async () => {
      for (const flag of ["--skip-worktree", "--assume-unchanged"]) {
        const w = await readyWorktree();
        await committedFile(w);
        await w.git("-C", w.created.targetPath, "update-index", flag, "tracked.txt");
        await writeFile(join(w.created.targetPath, "tracked.txt"), "edited and invisible\n");
        await expect(w.reclaim(), flag).resolves.toEqual({
          status: "refused",
          reason: "unrecoverable-files",
        });
        expect(await w.ports.filesystem.pathExists(w.created.targetPath, signal)).toBe(true);
        expect(await w.state()).toBe("ready");
      }
      const sparse = await readyWorktree();
      await sparse.git("-C", sparse.created.targetPath, "config", "core.sparseCheckout", "true");
      await expect(sparse.reclaim()).resolves.toEqual({
        status: "refused",
        reason: "unsupported-checkout",
      });
      expect(await sparse.state()).toBe("ready");
    });

    it("keeps a folder that has settings of its own, which the recorded branch and commit cannot give back", async () => {
      const w = await readyWorktree();
      await w.git("-C", w.fixture.repository, "config", "extensions.worktreeConfig", "true");
      await w.git("-C", w.created.targetPath, "config", "--worktree", "user.signingkey", "ABC123");
      await expect(w.reclaim()).resolves.toEqual({
        status: "refused",
        reason: "unsupported-checkout",
      });
      expect(await w.ports.filesystem.pathExists(w.created.targetPath, signal)).toBe(true);
      expect(await w.state()).toBe("ready");
    });

    it("keeps a folder with a submodule or an operation under way, before the receipt leaves ready", async () => {
      const withSubmodule = await readyWorktree();
      const library = join(withSubmodule.fixture.root, "library");
      await withSubmodule.git("init", "-b", "main", library);
      await withSubmodule.git("-C", library, "commit", "--allow-empty", "-m", "library");
      await withSubmodule.git(
        "-C",
        withSubmodule.created.targetPath,
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        library,
        "vendor",
      );
      await withSubmodule.git("-C", withSubmodule.created.targetPath, "commit", "-m", "link");
      await expect(withSubmodule.reclaim()).resolves.toEqual({
        status: "refused",
        reason: "unsupported-checkout",
      });
      expect(await withSubmodule.state()).toBe("ready");

      const merging = await readyWorktree();
      const gitDirectory = (
        await merging.git("-C", merging.created.targetPath, "rev-parse", "--absolute-git-dir")
      ).stdout.trim();
      await writeFile(join(gitDirectory, "MERGE_HEAD"), `${"a".repeat(40)}\n`);
      await expect(merging.reclaim()).resolves.toEqual({
        status: "refused",
        reason: "unsupported-checkout",
      });
      expect(await merging.state()).toBe("ready");
    });

    it("counts a worktree nobody committed to as delivered only for the archive, never for the merged trigger", async () => {
      const w = await readyWorktree();
      await expect(w.reclaim("delivered")).resolves.toEqual({
        status: "refused",
        reason: "undelivered",
      });
      expect(await w.state()).toBe("ready");
      await w.git("-C", w.created.targetPath, "commit", "--allow-empty", "-m", "work");
      await w.git("-C", w.fixture.repository, "merge", "--ff-only", "feature/restorable");
      await expect(w.reclaim("delivered")).resolves.toMatchObject({ status: "reclaimed" });
    });

    it("finishes a removal that was cut short instead of handing back a half-deleted folder", async () => {
      const w = await readyWorktree();
      await committedFile(w);
      const head = (await w.git("-C", w.created.targetPath, "rev-parse", "HEAD")).stdout.trim();
      await w.receipts.beginReclaim(w.receiptId, { branch: "feature/restorable", head });
      await w.receipts.markRemovalStarted(w.receiptId);
      await rm(join(w.created.targetPath, "tracked.txt"));
      await expect(w.reclaim()).resolves.toMatchObject({ status: "reclaimed" });
      expect(await w.ports.filesystem.pathExists(w.created.targetPath, signal)).toBe(false);
      await expect(w.restore()).resolves.toMatchObject({ status: "restored" });
      expect(await readFile(join(w.created.targetPath, "tracked.txt"), "utf8")).toBe("one\n");
    });

    async function begun(w: Awaited<ReturnType<typeof readyWorktree>>) {
      await committedFile(w);
      const head = (await w.git("-C", w.created.targetPath, "rev-parse", "HEAD")).stdout.trim();
      await w.receipts.beginReclaim(w.receiptId, { branch: "feature/restorable", head });
      await w.receipts.markRemovalStarted(w.receiptId);
    }

    async function listed(w: Awaited<ReturnType<typeof readyWorktree>>): Promise<string> {
      return (await w.git("-C", w.fixture.repository, "worktree", "list", "--porcelain")).stdout;
    }

    it("gives a half-deleted folder that also holds other changes back to the thread, with nothing deleted", async () => {
      for (const act of ["reclaim", "abandon"] as const) {
        const w = await readyWorktree();
        await begun(w);
        await rm(join(w.created.targetPath, "tracked.txt"));
        await writeFile(join(w.created.targetPath, "notes.txt"), "keep me");
        await expect(w[act]()).resolves.toMatchObject({
          status: act === "reclaim" ? "refused" : "restored",
        });
        expect(await readFile(join(w.created.targetPath, "notes.txt"), "utf8")).toBe("keep me");
        expect(await readFile(join(w.created.targetPath, "tracked.txt"), "utf8")).toBe("one\n");
        expect(await w.state()).toBe("ready");
      }
    });

    it("puts back a missing file Git was told to skip and leaves an invisible edit alone, without a forced removal", async () => {
      const w = await readyWorktree();
      await committedFile(w);
      await writeFile(join(w.created.targetPath, "edited.txt"), "committed\n");
      await w.git("-C", w.created.targetPath, "add", "edited.txt");
      await w.git("-C", w.created.targetPath, "commit", "-m", "second");
      await w.git("-C", w.created.targetPath, "update-index", "--skip-worktree", "tracked.txt");
      await w.git("-C", w.created.targetPath, "update-index", "--assume-unchanged", "edited.txt");
      const head = (await w.git("-C", w.created.targetPath, "rev-parse", "HEAD")).stdout.trim();
      await w.receipts.beginReclaim(w.receiptId, { branch: "feature/restorable", head });
      await w.receipts.markRemovalStarted(w.receiptId);
      await rm(join(w.created.targetPath, "tracked.txt"));
      await writeFile(join(w.created.targetPath, "edited.txt"), "an edit status cannot see\n");
      await expect(w.reclaim()).resolves.toEqual({
        status: "refused",
        reason: "unrecoverable-files",
      });
      expect(await readFile(join(w.created.targetPath, "tracked.txt"), "utf8")).toBe("one\n");
      expect(await readFile(join(w.created.targetPath, "edited.txt"), "utf8")).toBe(
        "an edit status cannot see\n",
      );
      expect(await w.state()).toBe("ready");
    });

    it("drops only this receipt's own registration when a removal stopped after the folder went, and not another worktree's", async () => {
      const w = await readyWorktree();
      const otherGone = join(w.fixture.root, "other-gone");
      const otherLocked = join(w.fixture.root, "other-locked");
      await w.git("-C", w.fixture.repository, "worktree", "add", "-b", "gone", otherGone);
      await w.git("-C", w.fixture.repository, "worktree", "add", "-b", "locked", otherLocked);
      await w.git("-C", w.fixture.repository, "worktree", "lock", otherLocked);
      await rm(otherGone, { recursive: true });
      await begun(w);
      await rm(w.created.targetPath, { recursive: true });
      expect(await listed(w)).toContain(w.created.targetPath);
      await expect(w.reclaim()).resolves.toMatchObject({ status: "reclaimed" });
      const after = await listed(w);
      expect(after).not.toContain(w.created.targetPath);
      expect(after).toContain("other-gone");
      expect(after).toContain("other-locked");
      await expect(w.restore()).resolves.toMatchObject({ status: "restored" });
      expect(await readFile(join(w.created.targetPath, "tracked.txt"), "utf8")).toBe("one\n");
    });

    it("restores a checkout whose registration was left behind, from the person's Restore", async () => {
      const w = await readyWorktree();
      await begun(w);
      await rm(w.created.targetPath, { recursive: true });
      await expect(w.abandon()).resolves.toMatchObject({ status: "reclaimed" });
      await expect(w.restore()).resolves.toMatchObject({ status: "restored" });
      expect(await w.state()).toBe("ready");
      // A cleanup that finished but left the registration is dropped by the restore itself.
      await w.receipts.beginReclaim(w.receiptId, {
        branch: "feature/restorable",
        head: (await w.git("-C", w.created.targetPath, "rev-parse", "HEAD")).stdout.trim(),
      });
      await w.receipts.markRemovalStarted(w.receiptId);
      await rm(w.created.targetPath, { recursive: true });
      await w.receipts.transition(w.receiptId, "reclaimed");
      await expect(w.restore()).resolves.toMatchObject({ status: "restored" });
      expect(await w.state()).toBe("ready");
    });

    it("names the folder in the way when a pruned registration leaves its folder behind, and restores once it is moved", async () => {
      const w = await readyWorktree();
      await begun(w);
      // Git was killed after it deleted the folder's link to the repository.
      await rm(join(w.created.targetPath, ".git"));
      await w.git("-C", w.fixture.repository, "worktree", "prune");
      expect(await listed(w)).not.toContain(w.created.targetPath);
      expect(await w.ports.filesystem.pathExists(w.created.targetPath, signal)).toBe(true);

      const refused = await w.personRestore();
      expect(refused).toMatchObject({
        kind: "cleaned-up-worktree-refused",
        reason: "folder-in-use",
      });
      expect(JSON.stringify(refused)).toContain(w.created.targetPath);
      expect(await w.state()).toBe("cleanup-pending");
      await expect(w.reclaim()).resolves.toEqual({ status: "refused", reason: "path-collision" });
      expect(await readFile(join(w.created.targetPath, "tracked.txt"), "utf8")).toBe("one\n");

      await rename(w.created.targetPath, join(w.fixture.root, "moved-away"));
      await expect(w.personRestore()).resolves.toMatchObject({
        kind: "cleaned-up-worktree-restored",
      });
      expect(await w.state()).toBe("ready");
      expect(await readFile(join(w.created.targetPath, "tracked.txt"), "utf8")).toBe("one\n");
    });

    /** The folder of a restore killed during `git worktree add`: locked, no index, a lock left, files missing. */
    async function killedAdd(w: Awaited<ReturnType<typeof readyWorktree>>) {
      await committedFile(w);
      await expect(w.reclaim()).resolves.toMatchObject({ status: "reclaimed" });
      const repository = await realpath(w.fixture.repository);
      await w.git("-C", repository, "worktree", "add", w.created.targetPath, "feature/restorable");
      await w.git(
        "-C",
        repository,
        "worktree",
        "lock",
        "--reason",
        "initializing",
        w.created.targetPath,
      );
      const admin = (
        await w.git("-C", w.created.targetPath, "rev-parse", "--absolute-git-dir")
      ).stdout.trim();
      await rm(join(admin, "index"));
      await writeFile(join(admin, "index.lock"), "");
      await w.receipts.transition(w.receiptId, "restoring");
      return { repository, admin };
    }

    it("recovers a restore killed during git worktree add by discarding exactly that attempt and adding again", async () => {
      const w = await readyWorktree();
      await killedAdd(w);
      await rm(join(w.created.targetPath, "tracked.txt"));
      expect(await listed(w)).toContain("locked initializing");
      await expect(w.restore()).resolves.toMatchObject({ status: "restored" });
      expect(await w.state()).toBe("ready");
      expect(await readFile(join(w.created.targetPath, "tracked.txt"), "utf8")).toBe("one\n");
      expect(await listed(w)).not.toContain("locked");
      expect((await w.git("-C", w.created.targetPath, "status", "--porcelain")).stdout).toBe("");
    });

    it("keeps a killed add's folder and deletes nothing when it holds a file the commit does not", async () => {
      const w = await readyWorktree();
      await killedAdd(w);
      await writeFile(join(w.created.targetPath, "notes.txt"), "keep me");
      await expect(w.restore()).resolves.toEqual({ status: "refused", reason: "partial-folder" });
      expect(await readFile(join(w.created.targetPath, "notes.txt"), "utf8")).toBe("keep me");
      expect(await listed(w)).toContain("locked initializing");
      expect(await w.state()).toBe("restoring");
      // A file the commit has but holds differently is the person's too.
      await rm(join(w.created.targetPath, "notes.txt"));
      await writeFile(join(w.created.targetPath, "tracked.txt"), "edited\n");
      await expect(w.restore()).resolves.toEqual({ status: "refused", reason: "partial-folder" });
      expect(await readFile(join(w.created.targetPath, "tracked.txt"), "utf8")).toBe("edited\n");
    });

    it("keeps a folder an interrupted restore made when its branch changed and it holds an ignored file", async () => {
      const w = await readyWorktree();
      await committedFile(w);
      await expect(w.reclaim()).resolves.toMatchObject({ status: "reclaimed" });
      const repository = await realpath(w.fixture.repository);
      await w.git("-C", repository, "worktree", "add", w.created.targetPath, "feature/restorable");
      await w.receipts.transition(w.receiptId, "restoring");
      // The person moves on in the folder and keeps a local file Git ignores.
      await w.git("-C", w.created.targetPath, "switch", "-c", "feature/someone-elses");
      await w.git("-C", w.created.targetPath, "commit", "--allow-empty", "-m", "elsewhere");
      const exclude = (
        await w.git("-C", w.created.targetPath, "rev-parse", "--git-common-dir")
      ).stdout.trim();
      await writeFile(
        join(
          exclude.startsWith("/") ? exclude : join(w.created.targetPath, exclude),
          "info",
          "exclude",
        ),
        ".env\n",
      );
      await writeFile(join(w.created.targetPath, ".env"), "SECRET=1\n");
      await expect(w.restore()).resolves.toEqual({ status: "refused", reason: "path-collision" });
      expect(await readFile(join(w.created.targetPath, ".env"), "utf8")).toBe("SECRET=1\n");
      expect(await listed(w)).toContain(w.created.targetPath);
      expect(await w.state()).not.toBe("ready");
    });

    it("restores only the recorded checkout and runs no hook the repository configured", async () => {
      for (const where of ["hooks", "hooksPath"] as const) {
        const w = await readyWorktree();
        await committedFile(w);
        await expect(w.reclaim(), where).resolves.toMatchObject({ status: "reclaimed" });
        const repository = await realpath(w.fixture.repository);
        const directory =
          where === "hooks"
            ? join(repository, ".git", "hooks")
            : join(w.fixture.root, "shared-hooks");
        await mkdir(directory, { recursive: true });
        const hook = join(directory, "post-checkout");
        await writeFile(hook, "#!/bin/sh\ntouch generated-by-hook.txt\n");
        await chmod(hook, 0o755);
        if (where === "hooksPath") {
          await w.git("-C", repository, "config", "core.hooksPath", directory);
        }
        await expect(w.restore(), where).resolves.toMatchObject({ status: "restored" });
        expect(
          await w.ports.filesystem.pathExists(
            join(w.created.targetPath, "generated-by-hook.txt"),
            signal,
          ),
          where,
        ).toBe(false);
        expect(await w.state(), where).toBe("ready");
      }
    });

    it("does not call a restored folder ready while it has no index or a lock left, and makes it whole", async () => {
      const w = await readyWorktree();
      const { admin } = await killedAdd(w);
      // Git got as far as releasing its lock, but the checkout never finished.
      await w.git("-C", w.fixture.repository, "worktree", "unlock", w.created.targetPath);
      await expect(
        w.ports.git.inspectRestoredFolder?.(w.created.targetPath, signal),
      ).resolves.toEqual({ status: "observed", whole: false });
      await rm(join(admin, "index.lock"));
      await expect(
        w.ports.git.inspectRestoredFolder?.(w.created.targetPath, signal),
      ).resolves.toEqual({ status: "observed", whole: false });
      await expect(w.restore()).resolves.toMatchObject({ status: "restored" });
      await expect(
        w.ports.git.inspectRestoredFolder?.(w.created.targetPath, signal),
      ).resolves.toEqual({ status: "observed", whole: true });
      expect(await w.state()).toBe("ready");
    });

    it("drops a registration a removal left after it was killed while Git deleted its admin directory", async () => {
      for (const damage of ["HEAD", "branch"] as const) {
        const w = await readyWorktree();
        await begun(w);
        await w.receipts.markRemovalStarted(w.receiptId);
        const admin = (
          await w.git("-C", w.created.targetPath, "rev-parse", "--absolute-git-dir")
        ).stdout.trim();
        if (damage === "HEAD") await rm(join(admin, "HEAD"));
        else await writeFile(join(admin, "HEAD"), `${"0".repeat(40)}\n`);
        await rm(w.created.targetPath, { recursive: true });
        expect(await listed(w), damage).toContain("prunable");
        await expect(w.reclaim(), damage).resolves.toMatchObject({ status: "reclaimed" });
        expect(await listed(w), damage).not.toContain(w.created.targetPath);
        await expect(w.restore(), damage).resolves.toMatchObject({ status: "restored" });
      }
    });

    it("links a folder back when the repository records worktree paths relative to each other", async () => {
      const w = await readyWorktree();
      await begun(w);
      await w.receipts.markRemovalStarted(w.receiptId);
      await w.git("-C", w.fixture.repository, "worktree", "repair", "--relative-paths");
      const recorded = await readFile(
        join(
          (
            await w.git("-C", w.created.targetPath, "rev-parse", "--absolute-git-dir")
          ).stdout.trim(),
          "gitdir",
        ),
        "utf8",
      );
      expect(recorded.startsWith("/")).toBe(false);
      await rm(join(w.created.targetPath, ".git"));
      await rm(join(w.created.targetPath, "tracked.txt"));
      await expect(w.reclaim()).resolves.toMatchObject({ status: "reclaimed" });
      await expect(w.restore()).resolves.toMatchObject({ status: "restored" });
    });

    it("does not treat a file the person deleted while the cleanup sat pending as Git's partial removal", async () => {
      const w = await readyWorktree();
      await committedFile(w);
      const head = (await w.git("-C", w.created.targetPath, "rev-parse", "HEAD")).stdout.trim();
      // No removal of ours was ever started for this receipt.
      await w.receipts.beginReclaim(w.receiptId, { branch: "feature/restorable", head });
      await rm(join(w.created.targetPath, "tracked.txt"));
      await expect(w.reclaim()).resolves.toEqual({ status: "refused", reason: "dirty" });
      expect(
        await w.ports.filesystem.pathExists(join(w.created.targetPath, "tracked.txt"), signal),
      ).toBe(false);
      expect(await w.state()).toBe("ready");
    });

    it("keeps working around unrelated locked and prunable worktrees", async () => {
      const w = await readyWorktree();
      const otherGone = join(w.fixture.root, "other-gone");
      const otherLocked = join(w.fixture.root, "other-locked");
      await w.git("-C", w.fixture.repository, "worktree", "add", "-b", "gone", otherGone);
      await w.git("-C", w.fixture.repository, "worktree", "add", "-b", "locked", otherLocked);
      await w.git("-C", w.fixture.repository, "worktree", "lock", otherLocked);
      await rm(otherGone, { recursive: true });
      await expect(w.reclaim()).resolves.toMatchObject({ status: "reclaimed" });
      await expect(w.restore()).resolves.toMatchObject({ status: "restored" });
      expect(await listed(w)).toContain("other-gone");
    });

    it("links a folder that lost its .git file back, finishing the removal only when nothing else is in it", async () => {
      const bare = await readyWorktree();
      await begun(bare);
      await rm(join(bare.created.targetPath, ".git"));
      await rm(join(bare.created.targetPath, "tracked.txt"));
      expect(await listed(bare)).toContain("prunable");
      await expect(bare.reclaim()).resolves.toMatchObject({ status: "reclaimed" });
      expect(await bare.ports.filesystem.pathExists(bare.created.targetPath, signal)).toBe(false);
      await expect(bare.restore()).resolves.toMatchObject({ status: "restored" });

      for (const act of ["reclaim", "abandon"] as const) {
        const extra = await readyWorktree();
        await begun(extra);
        await rm(join(extra.created.targetPath, ".git"));
        await rm(join(extra.created.targetPath, "tracked.txt"));
        await writeFile(join(extra.created.targetPath, "notes.txt"), "keep me");
        await expect(extra[act]()).resolves.toMatchObject({
          status: act === "reclaim" ? "refused" : "restored",
        });
        expect(await readFile(join(extra.created.targetPath, "notes.txt"), "utf8")).toBe("keep me");
        expect(await readFile(join(extra.created.targetPath, "tracked.txt"), "utf8")).toBe("one\n");
        expect(await extra.state()).toBe("ready");
        expect(await listed(extra)).not.toContain("prunable");
      }
    });

    it("reclaims a worktree with ignored files when ignoredFiles is remove, while still refusing untracked files", async () => {
      const w = await readyWorktree();
      await writeFile(join(w.created.targetPath, ".gitignore"), ".env\nnode_modules/\n");
      await w.git("-C", w.created.targetPath, "add", ".gitignore");
      await w.git("-C", w.created.targetPath, "commit", "-m", "ignore env and deps");
      await writeFile(join(w.created.targetPath, ".env"), "LOCAL=1");
      await mkdir(join(w.created.targetPath, "node_modules"), { recursive: true });
      await writeFile(join(w.created.targetPath, "node_modules", "pkg.js"), "module.exports = 1;");

      // Default keep policy refuses because of ignored files.
      await expect(w.reclaim("inactivity", { ignoredFiles: "keep" })).resolves.toMatchObject({
        status: "refused",
        reason: "unrecoverable-files",
      });

      // Adding an untracked file is still refused even when ignoredFiles is remove.
      await writeFile(join(w.created.targetPath, "untracked.txt"), "keep me");
      await expect(w.reclaim("inactivity", { ignoredFiles: "remove" })).resolves.toMatchObject({
        status: "refused",
        reason: "dirty",
      });
      await rm(join(w.created.targetPath, "untracked.txt"));

      // With only ignored files present, remove policy reclaims cleanly and restores cleanly.
      await expect(w.reclaim("inactivity", { ignoredFiles: "remove" })).resolves.toMatchObject({
        status: "reclaimed",
      });
      await expect(w.restore()).resolves.toMatchObject({ status: "restored" });
    });

    it("reclaims an unchanged worktree when unchanged trigger applies and refuses once a commit exists", async () => {
      const w = await readyWorktree();
      await expect(
        w.reclaim("delivered", { triggers: ["delivered", "unchanged"] }),
      ).resolves.toMatchObject({ status: "reclaimed" });
      await expect(w.restore()).resolves.toMatchObject({ status: "restored" });

      await writeFile(join(w.created.targetPath, "change.txt"), "hello");
      await w.git("-C", w.created.targetPath, "add", "change.txt");
      await w.git("-C", w.created.targetPath, "commit", "-m", "local work");
      await expect(w.reclaim("unchanged")).resolves.toMatchObject({
        status: "refused",
        reason: "undelivered",
      });
    });

    it("reclaims a squash-merged worktree only when HEAD matches or precedes the merged PR head SHA, never for newer local commits", async () => {
      const w = await readyWorktree();
      await writeFile(join(w.created.targetPath, "feature.txt"), "hello");
      await w.git("-C", w.created.targetPath, "add", "feature.txt");
      await w.git("-C", w.created.targetPath, "commit", "-m", "squash me");
      const mergedHeadSha = (
        await execFileAsync("git", ["-C", w.created.targetPath, "rev-parse", "HEAD"])
      ).stdout.trim();

      const prReclaim = new ManagedWorktreeReclaimService({
        receipts: w.receipts,
        ...w.ports,
        authority: w.authority,
        isPullRequestMerged: async ({ head, isCommitIncludedIn }) =>
          head.toLowerCase() === mergedHeadSha.toLowerCase() ||
          (isCommitIncludedIn !== undefined && (await isCommitIncludedIn(head, mergedHeadSha))),
      });

      // Without PR merge awareness, git ancestry says undelivered (not in development).
      await expect(w.reclaim("delivered")).resolves.toMatchObject({
        status: "refused",
        reason: "undelivered",
      });

      // Exact PR head SHA match allows reclaim.
      await expect(
        prReclaim.reclaim(
          { receiptId: w.receiptId, trigger: "delivered", isIdle: () => true },
          signal,
        ),
      ).resolves.toMatchObject({ status: "reclaimed" });

      // Restore, then add a newer unpushed commit right away: commit-identity check MUST refuse.
      await expect(w.restore()).resolves.toMatchObject({ status: "restored" });
      await writeFile(join(w.created.targetPath, "after-merge.txt"), "unpushed");
      await w.git("-C", w.created.targetPath, "add", "after-merge.txt");
      await w.git("-C", w.created.targetPath, "commit", "-m", "post-merge local work");
      await expect(
        prReclaim.reclaim(
          { receiptId: w.receiptId, trigger: "delivered", isIdle: () => true },
          signal,
        ),
      ).resolves.toMatchObject({ status: "refused", reason: "undelivered" });
    });

    it("honors ignoredFiles on archive cleanup: refuses ignored files by default and removes them only when configured to remove", async () => {
      const w = await readyWorktree();
      const archiveService = new ManagedWorktreeService({
        grants: new ManagedRootGrantStore(),
        receipts: w.receipts,
        ...w.ports,
        authority: {
          observeCleanupEligibility: async () => ({
            status: "eligible" as const,
            active: false,
            delivered: true,
            checkoutId: decodeCheckoutId(w.created.receipt.checkoutId),
            repositoryId: decodeCodeRepositoryId(w.created.receipt.repositoryId),
          }),
        },
        now: () => 1_000,
      });
      await writeFile(join(w.created.targetPath, ".gitignore"), ".env\n");
      await w.git("-C", w.created.targetPath, "add", ".gitignore");
      await w.git("-C", w.created.targetPath, "commit", "-m", "ignore env");
      await w.git("-C", w.created.targetPath, "branch", "delivered-archive-ref");
      await writeFile(join(w.created.targetPath, ".env"), "LOCAL_SECRET=1\n");

      // Default ("keep") refuses archive cleanup while an ignored file is present.
      await expect(
        archiveService.cleanup(
          { receiptId: w.receiptId, confirmedByLocalUser: false, onArchive: true },
          signal,
        ),
      ).resolves.toMatchObject({ status: "refused", reason: "unrecoverable-files" });

      // "remove" still refuses untracked files, then succeeds once only ignored files remain.
      await writeFile(join(w.created.targetPath, "untracked.txt"), "draft");
      await expect(
        archiveService.cleanup(
          {
            receiptId: w.receiptId,
            confirmedByLocalUser: false,
            onArchive: true,
            ignoredFiles: "remove",
          },
          signal,
        ),
      ).resolves.toMatchObject({ status: "refused", reason: "dirty" });

      await rm(join(w.created.targetPath, "untracked.txt"));
      await expect(
        archiveService.cleanup(
          {
            receiptId: w.receiptId,
            confirmedByLocalUser: false,
            onArchive: true,
            ignoredFiles: "remove",
          },
          signal,
        ),
      ).resolves.toMatchObject({ status: "removed" });
    });
  });

  it("creates, reclaims, and restores a managed worktree in a custom location (auto-creating missing folders, refusing unmounted mounts and inside-repo)", async () => {
    const fixture = await createRepository();
    const customParent = await mkdtemp(join(tmpdir(), "octant-custom-worktree-location-"));
    directories.push(customParent);
    const customBase = join(customParent, "nested-worktrees");
    expect(await assessWorktreeLocation(customBase)).toEqual({
      status: "will-create",
      resolvedPath: join(await realpath(customParent), "nested-worktrees"),
    });
    expect(
      await assessWorktreeLocation("/Volumes/octant-missing-drive-99999/Worktrees", "darwin"),
    ).toEqual({ status: "unmounted" });
    expect(
      await assessWorktreeLocation("/mnt/octant-missing-drive-99999/worktrees", "linux"),
    ).toEqual({ status: "unmounted" });

    const ports = createManagedWorktreeNodePorts();
    const observed = await ports.repository.observe(fixture.repository, signal);
    if (observed.status !== "available") throw new Error("expected available repository");
    const receipts = new ManagedWorktreeReceiptStore({ dataDirectory: fixture.data });
    const threadId = decodeCodeThreadId("82000000-0000-4000-8000-000000000001");
    const repositoryId = decodeCodeRepositoryId(observed.repositoryId);
    const checkoutId = deriveManagedWorktreeCheckoutId({ repositoryId, threadId });
    const authority = {
      observeCleanupEligibility: async () => ({
        status: "eligible" as const,
        active: true,
        delivered: true,
        checkoutId,
        repositoryId,
      }),
    };
    let configuredLocation: string | undefined = customBase;
    const service = new ManagedWorktreeService({
      grants: new ManagedRootGrantStore(() => "82000000-0000-4000-8000-000000000003"),
      receipts,
      ...ports,
      authority,
      worktreeBaseDirectory: () => configuredLocation,
      now: () => 1_000,
    });
    const input = {
      authenticatedWindowId: decodeWindowId("82000000-0000-4000-8000-000000000005"),
      projectId: decodeProjectId("82000000-0000-4000-8000-000000000006"),
      bindingRevisionId: decodeBindingRevisionId("82000000-0000-4000-8000-000000000007"),
      repositoryId,
      repositoryRoot: await realpath(fixture.repository),
      threadId,
      checkoutId,
      branchIntent: "feature/custom-location",
      startPoint: observed.checkout.head,
      sourceBranch: "development",
      sourceMode: "local" as const,
    } as const;
    const plan = await service.planCreation(input, signal);
    if (plan.status !== "planned") throw new Error(`expected planned, got ${plan.status}`);
    const canonicalCustomBase = await realpath(customBase);
    expect(plan.targetPath).toBe(
      join(canonicalCustomBase, ".octant-worktrees", repositoryId, threadId),
    );
    const created = await service.create({ ...input, grantId: plan.grant.grantId }, signal);
    if (created.status !== "ready") throw new Error("expected ready worktree");
    expect(created.receipt.customWorktreeRoot).toBe(canonicalCustomBase);

    // Clearing the setting leaves the existing worktree in place and keeps it reclaimable/restorable.
    configuredLocation = undefined;
    let customMountAvailable = true;
    const guardedReclaimService = new ManagedWorktreeReclaimService({
      receipts,
      ...ports,
      filesystem: {
        ...ports.filesystem,
        ensureParentDirectory: async (path, stop) =>
          customMountAvailable
            ? (ports.filesystem.ensureParentDirectory?.(path, stop) ?? { status: "ready" })
            : { status: "unavailable" },
      },
      authority,
    });
    await expect(
      guardedReclaimService.reclaim(
        { receiptId: created.receipt.receiptId, trigger: "inactivity", isIdle: () => true },
        signal,
      ),
    ).resolves.toMatchObject({ status: "reclaimed" });

    // Unmounting the recorded custom mount after cleanup must refuse restore without recreating the folder.
    customMountAvailable = false;
    await expect(
      guardedReclaimService.restore({ receiptId: created.receipt.receiptId }, signal),
    ).resolves.toEqual({ status: "refused", reason: "location-unavailable" });
    expect(await ports.filesystem.pathExists(created.targetPath, signal)).toBe(false);
    expect((await receipts.load(created.receipt.receiptId))?.state).toBe("reclaimed");

    const cleanedUp = createCleanedUpWorktrees({
      readCodeThreads: () => [
        { id: threadId, projectId: "p", checkoutId, title: "custom" } as never,
      ],
      readCodeThread: () =>
        ({ id: threadId, projectId: "p", checkoutId, title: "custom" }) as never,
      readCodeCheckout: () =>
        ({ kind: "managed-worktree", ownershipReceiptId: created.receipt.receiptId }) as never,
      loadReceipt: (id) => receipts.load(id),
      restore: (id, stop) => guardedReclaimService.restore({ receiptId: id }, stop),
      abandon: (id, stop) => guardedReclaimService.abandon({ receiptId: id }, stop),
    });
    await expect(cleanedUp.restore(threadId)).resolves.toEqual({
      kind: "cleaned-up-worktree-refused",
      reason: "needs-attention",
      message: `The folder ${canonicalCustomBase} where this worktree was created is not available right now. Mount the drive or reconnect the folder, then restore again.`,
    });

    // Once the drive is mounted again, restore succeeds at the recorded custom path.
    customMountAvailable = true;
    await expect(
      guardedReclaimService.restore({ receiptId: created.receipt.receiptId }, signal),
    ).resolves.toMatchObject({ status: "restored" });
    expect(await ports.filesystem.pathExists(created.targetPath, signal)).toBe(true);

    // Refuses a location inside the repository itself with location-unavailable.
    configuredLocation = fixture.repository;
    const insidePlan = await service.planCreation(
      {
        ...input,
        threadId: decodeCodeThreadId("82000000-0000-4000-8000-000000000099"),
        checkoutId: deriveManagedWorktreeCheckoutId({
          repositoryId,
          threadId: decodeCodeThreadId("82000000-0000-4000-8000-000000000099"),
        }),
        branchIntent: "feature/inside-repo",
      },
      signal,
    );
    expect(insidePlan).toEqual({ status: "refused", reason: "location-unavailable" });
  });

  it("fetches and resolves the tracked upstream remote branch even when its name differs from the local branch", async () => {
    const fixture = await createRepository();
    const remoteRepo = await mkdtemp(join(tmpdir(), "octant-remote-upstream-"));
    directories.push(remoteRepo);
    const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1" };
    await execFileAsync("git", ["init", "--bare", "-b", "main", remoteRepo], { env });
    await execFileAsync("git", ["-C", fixture.repository, "remote", "add", "origin", remoteRepo], {
      env,
    });
    await execFileAsync(
      "git",
      ["-C", fixture.repository, "push", "-u", "origin", "development:refs/heads/main"],
      { env },
    );
    const expectedHead = (
      await execFileAsync("git", ["-C", fixture.repository, "rev-parse", "HEAD"], { env })
    ).stdout.trim();
    const ports = createManagedWorktreeNodePorts();
    const fetched = await ports.git.fetchRemote(
      fixture.repository,
      "origin",
      "development",
      signal,
    );
    expect(fetched).toEqual({ status: "fetched", remoteHead: expectedHead });
  });

  it("refuses existing unmounted external-drive directories on Linux and macOS, while accepting real mounts listed in mountinfo", async () => {
    const fakeMnt = await mkdtemp(join(tmpdir(), "octant-fake-mnt-"));
    directories.push(fakeMnt);
    const fakeMount = join(fakeMnt, "data");
    const fakeTarget = join(fakeMount, "worktrees");
    await mkdir(fakeMount);

    const emptyMountInfo = join(fakeMnt, "mountinfo-empty");
    await writeFile(emptyMountInfo, "22 1 8:1 / / rw,relatime - ext4 /dev/sda1 rw\n");

    // Leftover unmounted directory (same device as parent, not in mountinfo): refused even when target is missing.
    expect(
      await assessWorktreeLocation(fakeTarget, "linux", {
        externalMountRoot: () => fakeMount,
        mountInfoPath: emptyMountInfo,
      }),
    ).toEqual({ status: "unmounted" });
    expect(
      await assessWorktreeLocation(fakeTarget, "darwin", {
        externalMountRoot: () => fakeMount,
      }),
    ).toEqual({ status: "unmounted" });

    // Even when the target folder itself already exists under the unmounted stub, it must stay refused.
    await mkdir(fakeTarget);
    expect(
      await assessWorktreeLocation(fakeTarget, "linux", {
        externalMountRoot: () => fakeMount,
        mountInfoPath: emptyMountInfo,
      }),
    ).toEqual({ status: "unmounted" });
    expect(
      await assessWorktreeLocation(fakeTarget, "darwin", {
        externalMountRoot: () => fakeMount,
      }),
    ).toEqual({ status: "unmounted" });

    // Once mounted (listed in Linux mountinfo), assessment recognizes the existing target as ready.
    const canonicalMount = await realpath(fakeMount);
    const mountedInfo = join(fakeMnt, "mountinfo-mounted");
    await writeFile(
      mountedInfo,
      `36 22 8:1 / ${canonicalMount.replaceAll(" ", "\\040")} rw,relatime - ext4 /dev/sdb1 rw\n`,
    );
    expect(
      await assessWorktreeLocation(fakeTarget, "linux", {
        externalMountRoot: () => fakeMount,
        mountInfoPath: mountedInfo,
      }),
    ).toEqual({ status: "ready", resolvedPath: await realpath(fakeTarget) });
  });

  it("rejects invalid branch names before invoking worktree mutation", async () => {
    const fixture = await createRepository();
    const ports = createManagedWorktreeNodePorts();
    await expect(ports.git.branchExists(fixture.repository, "--invalid", signal)).rejects.toThrow(
      "invalid Git branch intent",
    );
  });
});

const signal = new AbortController().signal;

async function refs(repository: string, namespace: string): Promise<string[]> {
  const listed = await execFileAsync("git", [
    "-C",
    repository,
    "for-each-ref",
    "--format=%(refname)",
    namespace,
  ]);
  return listed.stdout.split("\n").filter((name) => name.length > 0);
}

async function createRepository() {
  const root = await mkdtemp(join(tmpdir(), "octant-managed-worktree-"));
  directories.push(root);
  const repository = join(root, "repository");
  const data = join(root, "data");
  const environment = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "Never",
  };
  await execFileAsync("git", ["init", "-b", "development", repository], { env: environment });
  await execFileAsync(
    "git",
    [
      "-C",
      repository,
      "-c",
      "user.name=Octant Test",
      "-c",
      "user.email=test@octant.local",
      "commit",
      "--allow-empty",
      "-m",
      "fixture",
    ],
    { env: environment },
  );
  return { root, repository, data };
}

it("matches clean clones by origin and commit and refuses a new untracked file", async () => {
  const repository = await realpath((await createRepository()).repository);
  const origin = "https://example.test/owner/project.git";
  await execFileAsync("git", ["-C", repository, "remote", "add", "origin", origin]);
  const source = await cleanMoveCheckout(repository);
  expect(source).toMatchObject({ checkout: { branch: "development" } });
  if ("reason" in source) throw new Error("Expected a clean branch.");
  expect(JSON.stringify(source)).not.toContain(origin);
  const target = join(dirname(repository), "clone");
  await execFileAsync("git", ["clone", "--local", repository, target]);
  await execFileAsync("git", ["-C", target, "remote", "set-url", "origin", origin]);
  expect(await cleanMoveCheckout(target)).toMatchObject({ checkout: source.checkout });
  const worktree = join(dirname(repository), "managed");
  await execFileAsync("git", [
    "-C",
    repository,
    "worktree",
    "add",
    "-b",
    "feature/branch",
    worktree,
    "HEAD",
  ]);
  expect(await cleanMoveCheckout(worktree)).toMatchObject({
    checkout: { ...source.checkout, branch: "feature/branch" },
  });
  await execFileAsync("git", [
    "-C",
    target,
    "remote",
    "set-url",
    "origin",
    "https://example.test/owner/other.git",
  ]);
  expect(await cleanMoveCheckout(target)).toMatchObject({
    checkout: { repository: expect.not.stringMatching(source.checkout.repository) },
  });
  await writeFile(join(repository, "unsaved.txt"), "my changes");
  expect(await cleanMoveCheckout(repository)).toEqual({ reason: "dirty" });
});

async function moveDestination() {
  const root = await realpath((await createRepository()).repository);
  const git = (...args: string[]) => execFileAsync("git", ["-C", root, ...args]);
  await git("remote", "add", "origin", "https://example.test/owner/project.git");
  await writeFile(join(root, "draft.md"), "Base\n");
  await writeFile(join(root, ".gitignore"), "cache/\n");
  await git("add", "draft.md", ".gitignore");
  await git(
    "-c",
    "user.name=Octant Test",
    "-c",
    "user.email=test@octant.local",
    "commit",
    "-m",
    "Base",
  );
  const source = await cleanMoveCheckout(root);
  if ("reason" in source) throw Error("Expected an eligible source.");
  return { root, git, checkout: { ...source.checkout, plan: false } };
}

it("accepts staged, unstaged and untracked destination work without exporting it", async () => {
  const { root, git, checkout } = await moveDestination();
  await writeFile(join(root, "draft.md"), "Staged\n");
  await git("add", "draft.md");
  await writeFile(join(root, "draft.md"), "Working\n");
  await writeFile(join(root, "private.txt"), "Local only");
  const result = await cleanMoveCheckout(root, checkout);
  expect(result).toMatchObject({ checkout: { head: checkout.head, branch: checkout.branch } });
  expect(result).not.toHaveProperty("files");
  expect(result).not.toHaveProperty("newFiles");
  expect(await cleanMoveCheckout(root)).toEqual({ reason: "dirty" });
  expect(await cleanMoveCheckout(root, { ...checkout, head: "1".repeat(40) })).toEqual({
    reason: "revision",
  });
});

it("names changed Git rules even in a new directory or after a staged rename", async () => {
  const { root, git, checkout } = await moveDestination();
  await mkdir(join(root, "private folder"));
  const path = "private folder/.gitattributes";
  await writeFile(join(root, path), "*.txt text\n");
  expect(await cleanMoveCheckout(root, checkout)).toEqual({ reason: "dirty", path });
  await git("add", path);
  expect(await cleanMoveCheckout(root, checkout)).toEqual({ reason: "dirty", path });
  await git("mv", path, "attributes.old");
  await writeFile(join(root, ".gitignore"), "other/\n");
  expect(await cleanMoveCheckout(root, checkout)).toEqual({ reason: "dirty", path: ".gitignore" });
  await git("mv", ".gitignore", "ignore.old");
  expect(await cleanMoveCheckout(root, checkout)).toEqual({ reason: "dirty", path: ".gitignore" });
});

it("refuses unmerged destination paths without a merge in progress", async () => {
  const { root, git, checkout } = await moveDestination();
  const blob = (await git("rev-parse", ":draft.md")).stdout.trim();
  const update = execFileAsync("git", ["-C", root, "update-index", "--index-info"]);
  update.child.stdin?.end(`0 ${"0".repeat(40)}\tdraft.md\n100644 ${blob} 2\tdraft.md\n`);
  await update;
  expect((await git("ls-files", "-u")).stdout).toContain("draft.md");
  expect(await cleanMoveCheckout(root, checkout)).toEqual({ reason: "checkout" });
});

it("verifies missing commits before installation and keeps the original checkout and refs untouched", async () => {
  const source = await realpath((await createRepository()).repository);
  const target = join(dirname(source), "second");
  const git = async (root: string, ...args: string[]) =>
    (
      await execFileAsync("git", [
        "-C",
        root,
        "-c",
        "user.name=Octant Test",
        "-c",
        "user.email=test@octant.local",
        "-c",
        "commit.gpgSign=false",
        ...args,
      ])
    ).stdout.trim();
  const base = await git(source, "rev-parse", "HEAD");
  await git(source, "clone", "--no-local", source, target);
  const refs = await git(target, "show-ref");
  await writeFile(join(source, "draft notes.md"), "First.\n");
  await writeFile(join(source, "discard.md"), "Temporary.\n");
  await git(source, "add", "--", "draft notes.md", "discard.md");
  await git(source, "commit", "-m", "First draft");
  const first = await git(source, "rev-parse", "HEAD");
  await writeFile(join(source, "draft notes.md"), "Second.\n");
  await rm(join(source, "discard.md"));
  await git(source, "commit", "-am", "Revise notes");
  const head = await git(source, "rev-parse", "HEAD");
  const commits = await readMoveCommits(source, base, head);
  if (!commits?.[0] || !commits[1]) throw new Error("Missing commit history.");
  expect(commits).toHaveLength(2);
  expect(commits[1].files).toEqual([
    { path: "discard.md", staged: null },
    { path: "draft notes.md", staged: "Second.\n" },
  ]);
  const files = [{ path: "draft notes.md", unstaged: "Third.\n" }];
  expect(await restoreMoveCommits(target, base, head, commits, files, false)).toBe(true);
  expect(
    await restoreMoveCommits(
      target,
      base,
      head,
      commits,
      [{ path: "missing.md", unstaged: "No." }],
      true,
    ),
  ).toBe(false);
  expect(
    await restoreMoveCommits(
      target,
      base,
      head,
      [...commits.slice(0, 1), { ...commits[1], raw: commits[1].raw + "!" }],
      files,
      true,
    ),
  ).toBe(false);
  expect(
    await restoreMoveCommits(
      target,
      base,
      head,
      [commits[0], { ...commits[1], files: [] }],
      files,
      true,
    ),
  ).toBe(false);
  expect(await restoreMoveCommits(target, base, head, [commits[1]], files, true)).toBe(false);
  for (const id of [first, head]) await expect(git(target, "cat-file", "-e", id)).rejects.toThrow();
  expect(await restoreMoveCommits(target, base, head, commits, files, true)).toBe(true);
  expect(await restoreMoveCommits(target, base, head, commits, files, true)).toBe(true);
  expect(await git(target, "rev-parse", head + "^")).toBe(first);
  expect(await git(target, "show", head + ":draft notes.md")).toBe("Second.");
  expect(await git(target, "rev-parse", "HEAD")).toBe(base);
  expect(await git(target, "status", "--porcelain")).toBe("");
  expect(await git(target, "show-ref")).toBe(refs);
  expect(await readMoveCommits(target, base, head)).toEqual(commits);
});

it("refuses unsupported history even if a later commit removes the file", async () => {
  const root = await realpath((await createRepository()).repository);
  const git = async (...args: string[]) =>
    (
      await execFileAsync("git", [
        "-C",
        root,
        "-c",
        "user.name=Octant Test",
        "-c",
        "user.email=test@octant.local",
        "-c",
        "commit.gpgSign=false",
        ...args,
      ])
    ).stdout.trim();
  let base = await git("rev-parse", "HEAD");
  for (const [path, value] of [
    ["private.bin", "a\0b"],
    [".gitattributes", "*.txt text"],
    [".env", "local only"],
    ["script.sh", "echo test"],
  ] as const) {
    await writeFile(join(root, path), value);
    await git("add", "-f", "--", path);
    if (path === "script.sh") await git("update-index", "--chmod=+x", "--", path);
    await git("commit", "-m", "Add a file");
    await git("rm", "-f", "--", path);
    await git("commit", "-m", "Remove it again");
    const head = await git("rev-parse", "HEAD");
    expect(await readMoveCommits(root, base, head), path).toBeUndefined();
    base = head;
  }
  await git("switch", "-c", "side");
  await git("commit", "--allow-empty", "-m", "Side");
  await git("switch", "development");
  await git("merge", "--no-ff", "-m", "Merge a side branch", "side");
  expect(await readMoveCommits(root, base, await git("rev-parse", "HEAD"))).toBeUndefined();
});

it("keeps new files out of the index and refuses links, conflicting paths and injected staging", async () => {
  const root = await realpath((await createRepository()).repository);
  const git = (...args: string[]) => execFileAsync("git", ["-C", root, ...args]);
  await git("remote", "add", "origin", "https://example.test/owner/project.git");
  await writeFile(join(root, "staged.md"), "Index version.");
  await git("add", "staged.md");
  await writeFile(join(root, "staged.md"), "Work in progress.");
  await writeFile(join(root, "new.txt"), "New text.");
  await writeFile(join(root, "original.txt"), "Stays here.");
  await link(join(root, "original.txt"), join(root, "linked.txt"));
  const selection = (paths: readonly string[]) => cleanMoveCheckout(root, undefined, { paths });
  const selected = await selection(["new.txt"]);
  expect(selected).toMatchObject({
    newFiles: {
      review: { untracked: ["new.txt"], selectedUntracked: ["new.txt"], excludedUntracked: 2 },
    },
    files: [
      { path: "staged.md", staged: "Index version.", unstaged: "Work in progress." },
      { path: "new.txt", unstaged: "New text.", untracked: true },
    ],
  });
  expect((await git("diff", "--cached", "--name-only")).stdout.trim()).toBe("staged.md");
  expect(await selection(["linked.txt"])).toEqual({ reason: "dirty" });
  expect(await selection(["new.txt", "new.txt"])).toEqual({ reason: "dirty" });
  const untracked = { path: "new.txt", unstaged: "New text.", untracked: true } as const;
  for (const file of [
    { ...untracked, staged: "Surprise." },
    { ...untracked, path: "../outside" },
    { ...untracked, path: "NEW.TXT" },
    { ...untracked, path: "new.txt/child" },
  ]) {
    expect(
      await moveFileModes(root, "HEAD", "staged" in file ? [file] : [untracked, file]),
    ).toBeUndefined();
  }
  expect(
    await moveFileModes(root, "HEAD", [
      { ...untracked, path: "Notes/first.md" },
      { ...untracked, path: "notes/second.md" },
    ]),
  ).toBeUndefined();
});

it("checks a restored selection before reading new files and refuses an incomplete Git listing", async () => {
  const root = await realpath((await createRepository()).repository);
  await execFileAsync("git", [
    "-C",
    root,
    "remote",
    "add",
    "origin",
    "https://example.test/owner/project.git",
  ]);
  const hidden = join(root, "notes");
  await mkdir(hidden);
  await writeFile(join(hidden, "draft.md"), "Selected.");
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    await chmod(hidden, 0);
    try {
      expect(await cleanMoveCheckout(root, undefined, { paths: [] })).toEqual({
        reason: "checkout",
      });
    } finally {
      await chmod(hidden, 0o700);
    }
  }
  const files = [{ path: "notes/draft.md", unstaged: "Selected.", untracked: true }] as const;
  const restored = restoredInventory(files);
  if (!restored) throw new Error("Expected a file inventory.");
  const inspect = () => cleanMoveCheckout(root, undefined, { restored });
  expect(await inspect()).toMatchObject({ files });
  await writeFile(join(root, "unexpected.md"), "Unrelated.");
  expect(await inspect()).toEqual({ reason: "dirty" });
});

it("explains unsupported checkout states before attempting to move any working files", async () => {
  const root = await realpath((await createRepository()).repository);
  const git = async (...args: string[]) =>
    execFileAsync(
      "git",
      [
        "-C",
        root,
        "-c",
        "user.name=Octant Test",
        "-c",
        "user.email=test@octant.local",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      {
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_TERMINAL_PROMPT: "0",
        },
      },
    );
  await git("remote", "add", "origin", "https://example.test/personal/project.git");
  const branch = await cleanMoveCheckout(root);
  if ("reason" in branch) throw new Error("Expected a clean branch");
  await git("switch", "-c", "feature", "--track", "development");
  await writeFile(join(root, "notes.txt"), "Ordinary text.");
  await git("add", "notes.txt");
  await git("commit", "-m", "Feature");
  expect(await cleanMoveCheckout(root)).toMatchObject({ ahead: true, behind: false, bytes: 4096 });
  await git("switch", "development");
  await git("commit", "--allow-empty", "-m", "Elsewhere");
  await git("switch", "feature");
  expect(await cleanMoveCheckout(root)).toMatchObject({ ahead: true, behind: true });
  expect(await cleanMoveCheckout(root, { ...branch.checkout, plan: false })).toEqual({
    reason: "revision",
  });
  const nested = join(root, "another");
  await git("init", "-b", "child", nested);
  await git("-C", nested, "commit", "--allow-empty", "-m", "Nested");
  expect(await cleanMoveCheckout(root)).toEqual({ reason: "nested" });
  await rm(nested, { recursive: true });
  const head = (await git("rev-parse", "HEAD")).stdout.trim();
  await git("update-index", "--add", "--cacheinfo", "160000," + head + ",sub");
  await git("commit", "-m", "Gitlink");
  expect(await cleanMoveCheckout(root)).toEqual({ reason: "submodule" });
  await git("rm", "--cached", "sub");
  await writeFile(
    join(root, "pointer.bin"),
    "version https://git-lfs.github.com/spec/v1\noid sha256:" + "a".repeat(64) + "\nsize 10\n",
  );
  await git("add", "pointer.bin");
  await git("commit", "-m", "Pointer");
  expect(await cleanMoveCheckout(root)).toEqual({ reason: "lfs" });
  await git("rm", "pointer.bin");
  await writeFile(join(root, ".gitattributes"), "*.mov filter=lfs diff=lfs merge=lfs -text\n");
  await git("add", ".gitattributes");
  await git("commit", "-m", "LFS");
  expect(await cleanMoveCheckout(root)).toEqual({ reason: "lfs" });
  await git("switch", "--detach", head);
  expect(await cleanMoveCheckout(root)).toEqual({ reason: "detached" });
});
