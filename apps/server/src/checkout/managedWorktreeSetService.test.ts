import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  ActorId,
  decodeBindingRevisionId,
  decodeCodeCheckoutId,
  decodeCodeCheckoutIdentity,
  decodeCodeFileId,
  decodeCodeProjectFilePath,
  decodeCodeRelativePath,
  decodeCodeRepositoryId,
  decodeThreadWithCheckout,
  decodeThreadId,
  decodeProject,
  decodeProjectAction,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeUtcTimestamp,
  decodeWindowId,
  type CodeRelativePath,
  type ThreadWithCheckout,
  type Project,
} from "@octant/contracts";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { purgeThreadArtifacts } from "../persistence/threadArtifactPurge";
import { createArchivedWorktrees } from "./archivedWorktrees";
import {
  createCheckoutThreadExtraFolderResolver,
  resolveCheckoutThreadExtraFolders,
  withProjectExtraFolders,
} from "./codeProjectFolderRoot";
import { createFakeCopyOnWriteClonePort } from "./copyOnWriteClone.test-support";
import { WorktreeDependencyClones } from "./worktreeDependencyClones";
import { findInitializedSubmodules } from "./hostGitReads";
import { removeHostWorktree } from "./hostWorktreeRemoval";
import { ManagedRootGrantStore } from "./managedRootGrantStore";
import { createManagedWorktreeNodePorts } from "./managedWorktreeNodePorts";
import { ManagedWorktreeReceiptStore } from "./managedWorktreeReceiptStore";
import { ManagedWorktreeReclaimService } from "./managedWorktreeReclaim";
import {
  ManagedWorktreeService,
  recognizedManagedWorktreeRoots,
  type ManagedWorktreeAuthorityPort,
  type ManagedWorktreeGitPort,
} from "./managedWorktreeService";
import {
  ManagedWorktreeSetReceiptStore,
  WORKTREE_SET_RECEIPTS_DIRECTORY,
  readyWorktreeSet,
} from "./managedWorktreeSetReceiptStore";
import {
  ManagedWorktreeSetService,
  type ManagedWorktreeSetCreationInput,
} from "./managedWorktreeSetService";
import {
  initializeWorktreeSubmodules,
  observeCheckoutSubmodules,
} from "./managedWorktreeSubmodules";
import type { RepositoryTestProcessPort } from "./repositoryTestProcessPort";
import { WorktreePreparationService, readWorktreeSetupReceipt } from "./worktreePreparationService";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const windowId = decodeWindowId("90000000-0000-4000-8000-000000000001");
const projectId = decodeProjectId("90000000-0000-4000-8000-000000000002");
const bindingRevisionId = decodeBindingRevisionId("90000000-0000-4000-8000-000000000003");
const threadId = decodeThreadId("90000000-0000-4000-8000-000000000004");
const otherThreadId = decodeThreadId("90000000-0000-4000-8000-000000000005");
const providerInstanceId = decodeProviderInstanceId("90000000-0000-4000-8000-000000000006");
const checkoutA = decodeCodeCheckoutId("90000000-0000-4000-8000-000000000010");
const checkoutB = decodeCodeCheckoutId("90000000-0000-4000-8000-000000000011");
const timestamp = decodeUtcTimestamp("2026-11-28T12:00:00.000Z");

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "Octant Test",
  GIT_AUTHOR_EMAIL: "test@octant.local",
  GIT_COMMITTER_NAME: "Octant Test",
  GIT_COMMITTER_EMAIL: "test@octant.local",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
};

function git(cwd: string, args: ReadonlyArray<string>): string {
  return execFileSync("git", args, {
    cwd,
    env: GIT_ENV,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function initRepo(dir: string, fileName: string, content: string): string {
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.name", "Octant Test"]);
  git(dir, ["config", "user.email", "test@octant.local"]);
  writeFileSync(join(dir, fileName), content);
  git(dir, ["add", fileName]);
  git(dir, ["commit", "-m", `init ${fileName}`]);
  return git(dir, ["rev-parse", "HEAD"]);
}

function attachBareOrigin(repoDir: string, bareDir: string): void {
  mkdirSync(bareDir, { recursive: true });
  git(bareDir, ["init", "--bare", "-b", "main"]);
  git(repoDir, ["remote", "add", "origin", bareDir]);
  git(repoDir, ["push", "-u", "origin", "main"]);
}

async function createMultiRepoFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-worktree-set-")));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));

  const dataDirectory = join(root, "data");
  const workspaceRoot = join(root, "workspace");
  const repoA = join(workspaceRoot, "app");
  const repoB = join(workspaceRoot, "lib");
  const unlinkedExtra = join(root, "docs");
  const bareSub = join(root, "bare-sub.git");
  const subSource = join(root, "sub-source");
  const bareOriginA = join(root, "origin-a.git");
  const bareOriginB = join(root, "origin-b.git");

  mkdirSync(dataDirectory, { recursive: true });
  mkdirSync(workspaceRoot, { recursive: true });
  mkdirSync(unlinkedExtra, { recursive: true });
  writeFileSync(join(unlinkedExtra, "notes.md"), "shared docs\n");

  // Submodule source repo + bare remote for repoA's committed submodule.
  initRepo(subSource, "sub.txt", "v1\n");
  attachBareOrigin(subSource, bareSub);

  initRepo(repoA, "app.txt", "app\n");
  git(repoA, ["-c", "protocol.file.allow=always", "submodule", "add", bareSub, "libs/core"]);
  git(repoA, ["commit", "-m", "add core submodule"]);
  attachBareOrigin(repoA, bareOriginA);
  const headA = git(repoA, ["rev-parse", "HEAD"]);

  const headB = initRepo(repoB, "lib.txt", "lib\n");
  attachBareOrigin(repoB, bareOriginB);

  const ports = createManagedWorktreeNodePorts();
  const obsA = await ports.repository.observe(repoA, new AbortController().signal);
  const obsB = await ports.repository.observe(repoB, new AbortController().signal);
  if (obsA.status !== "available" || obsB.status !== "available") {
    throw new Error("fixture repositories should be observable");
  }
  const repoIdA = decodeCodeRepositoryId(obsA.repositoryId);
  const repoIdB = decodeCodeRepositoryId(obsB.repositoryId);

  const grants = new ManagedRootGrantStore();
  const setReceipts = new ManagedWorktreeSetReceiptStore({ dataDirectory });
  const singleReceipts = new ManagedWorktreeReceiptStore({ dataDirectory });
  const authority: ManagedWorktreeAuthorityPort = {
    observeCleanupEligibility: vi.fn(async (input) => ({
      status: "eligible" as const,
      active: false,
      delivered: true,
      checkoutId: decodeCodeCheckoutId(input.checkoutId),
      repositoryId: decodeCodeRepositoryId(input.repositoryId),
    })),
  };

  const service = new ManagedWorktreeSetService({
    grants,
    setReceipts,
    repository: ports.repository,
    filesystem: ports.filesystem,
    git: ports.git,
    authority,
    now: () => 1_700_000_000_000,
  });

  const project: Project = decodeProject({
    id: projectId,
    type: "code",
    name: "Workspace",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    codeAccessPersistence: "current-session",
    binding: {
      canonicalRoot: workspaceRoot,
    },
    extraFolders: [
      {
        canonicalRoot: repoB,
        addedBy: { kind: "local-user", actorId: windowId },
        addedAt: timestamp,
      },
      {
        canonicalRoot: unlinkedExtra,
        addedBy: { kind: "local-user", actorId: windowId },
        addedAt: timestamp,
      },
    ],
    bindingHistory: [
      {
        revisionId: bindingRevisionId,
        revision: 1,
        currentBinding: { canonicalRoot: workspaceRoot },
        actor: { kind: "local-user", actorId: windowId },
        changedAt: timestamp,
      },
    ],
    version: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
  });

  const thread: ThreadWithCheckout = decodeThreadWithCheckout({
    id: threadId,
    projectId,
    bindingRevisionId,
    repositoryId: repoIdA,
    checkoutId: checkoutA,
    linkedCheckouts: [{ checkoutId: checkoutB, repositoryId: repoIdB, label: "lib" }],
    title: "Multi-repo work",
    lifecycle: "archived",
    providerInstanceId,
    modelId: "gpt-5.4",
    executionPolicy: "full-access",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "octant/shared-branch",
      remoteName: "origin",
      proposedBaseRepository: "octant/workspace",
      proposedBaseBranch: "main",
      outcomeKind: "opened-pr",
      confirmedAt: timestamp,
    },
    version: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
  });

  const creationInput = (
    branchIntent = "octant/shared-branch",
  ): ManagedWorktreeSetCreationInput => ({
    authenticatedWindowId: windowId,
    projectId,
    projectMainRoot: workspaceRoot,
    bindingRevisionId,
    threadId,
    branchIntent,
    members: [
      {
        repositoryId: repoIdA,
        repositoryRoot: repoA,
        checkoutId: checkoutA,
        label: "app",
        startPoint: headA,
        sourceBranch: "main",
        sourceMode: "local",
      },
      {
        repositoryId: repoIdB,
        repositoryRoot: repoB,
        checkoutId: checkoutB,
        label: "lib",
        startPoint: headB,
        sourceBranch: "main",
        sourceMode: "local",
      },
    ],
  });

  return {
    root,
    dataDirectory,
    workspaceRoot,
    repoA,
    repoB,
    unlinkedExtra,
    bareSub,
    subSource,
    repoIdA,
    repoIdB,
    headA,
    headB,
    ports,
    grants,
    setReceipts,
    singleReceipts,
    authority,
    service,
    project,
    thread,
    creationInput,
  };
}

describe("ManagedWorktreeSetService and multi-repository worktree lifecycle", () => {
  it("creates linked worktrees under one shared thread folder, isolates receipts, resolves per-thread confinement roots, and blocks file transport during submodule init", async () => {
    const f = await createMultiRepoFixture();
    const signal = new AbortController().signal;

    const planned = await f.service.planCreation(f.creationInput(), signal);
    expect(planned.status).toBe("planned");
    if (planned.status !== "planned") throw new Error("expected planned");
    expect(planned.members).toHaveLength(2);

    const created = await f.service.create(
      {
        ...f.creationInput(),
        grantIdsByRepositoryId: new Map(
          planned.members.map((member) => [String(member.repositoryId), member.grant.grantId]),
        ),
      },
      signal,
    );
    expect(created.status).toBe("ready");
    if (created.status !== "ready") throw new Error("expected ready");

    // Layout (a): both linked worktrees live inside one shared thread folder,
    // on the same branch name, so relative sibling references (../lib) work.
    const [primaryMember, linkedMember] = created.members;
    if (primaryMember === undefined || linkedMember === undefined) {
      throw new Error("expected two member receipts");
    }
    expect(dirname(primaryMember.canonicalWorktreePath)).toBe(created.set.layoutRoot);
    expect(dirname(linkedMember.canonicalWorktreePath)).toBe(created.set.layoutRoot);
    expect(
      realpathSync(
        join(
          primaryMember.canonicalWorktreePath,
          "..",
          basename(linkedMember.canonicalWorktreePath),
        ),
      ),
    ).toBe(linkedMember.canonicalWorktreePath);
    expect(git(primaryMember.canonicalWorktreePath, ["branch", "--show-current"])).toBe(
      "octant/shared-branch",
    );
    expect(git(linkedMember.canonicalWorktreePath, ["branch", "--show-current"])).toBe(
      "octant/shared-branch",
    );

    // Receipts live strictly in managed-worktree-set-receipts, never mixed into managed-worktree-receipts.
    expect(existsSync(join(f.dataDirectory, WORKTREE_SET_RECEIPTS_DIRECTORY))).toBe(true);
    expect(existsSync(join(f.dataDirectory, "managed-worktree-receipts"))).toBe(false);

    // Non-recursive submodule init ran with protocol.file.allow=never, so the
    // file:// submodule failed safely while leaving the thread ready and usable.
    expect(primaryMember.submoduleStatus?.state).toBe("failed");
    const observedBefore = await observeCheckoutSubmodules({
      checkoutId: checkoutA,
      checkoutRoot: primaryMember.canonicalWorktreePath,
      signal,
      ...(primaryMember.submoduleStatus?.message === undefined
        ? {}
        : { initFailure: primaryMember.submoduleStatus.message }),
    });
    expect(observedBefore.initFailure).toBeTruthy();
    expect(observedBefore.submodules).toEqual([
      expect.objectContaining({
        name: "libs/core",
        path: "libs/core",
        state: "uninitialized",
      }),
    ]);

    // Per-thread confinement roots: extra folders contain linked worktree + unlinked extra,
    // NEVER original checkouts of chosen repos or the shared thread folder.
    const extraFolders = await resolveCheckoutThreadExtraFolders({
      thread: f.thread,
      project: f.project,
      setReceipts: f.setReceipts,
    });
    expect(extraFolders).toEqual([linkedMember.canonicalWorktreePath, f.unlinkedExtra]);
    expect(extraFolders).not.toContain(f.repoA);
    expect(extraFolders).not.toContain(f.repoB);
    expect(extraFolders).not.toContain(created.set.layoutRoot);
    expect(extraFolders).not.toContain(primaryMember.canonicalWorktreePath);

    // Readiness invariant: if any member is not `ready`, readyWorktreeSet and extra roots refuse to resolve.
    const loadedSet = await f.setReceipts.loadSetForThread(String(threadId));
    if (loadedSet === undefined) throw new Error("expected loaded set");
    const halfLoaded = {
      set: loadedSet.set,
      members: loadedSet.members.map((member, index) =>
        index === 1 ? { ...member, state: "creating" as const } : member,
      ),
    };
    expect(readyWorktreeSet(halfLoaded)).toBeUndefined();
    expect(
      await resolveCheckoutThreadExtraFolders({
        thread: f.thread,
        project: f.project,
        setReceipts: { loadSetForThread: async () => halfLoaded },
      }),
    ).toEqual([]);

    // Once initialized (simulated here with file transport allowed in test harness),
    // observeCheckoutSubmodules reports state, pointer diff, and dirty status.
    git(primaryMember.canonicalWorktreePath, [
      "-c",
      "protocol.file.allow=always",
      "submodule",
      "update",
      "--init",
    ]);
    const subDir = join(primaryMember.canonicalWorktreePath, "libs/core");
    writeFileSync(join(subDir, "unpushed.txt"), "precious submodule commit\n");
    git(subDir, ["add", "unpushed.txt"]);
    git(subDir, ["commit", "-m", "unpushed submodule commit"]);
    const newSubHead = git(subDir, ["rev-parse", "HEAD"]);
    writeFileSync(join(subDir, "dirty.txt"), "dirty\n");

    const observedAfter = await observeCheckoutSubmodules({
      checkoutId: checkoutA,
      checkoutRoot: primaryMember.canonicalWorktreePath,
      signal,
    });
    expect(observedAfter.submodules).toEqual([
      expect.objectContaining({
        path: "libs/core",
        state: "modified",
        headOid: newSubHead,
        dirty: true,
      }),
    ]);
    expect(observedAfter.submodules[0]?.expectedOid).not.toBe(newSubHead);

    // Non-erase safety rule: unpushed submodule commit MUST survive archive,
    // Settings Remove, host worktree removal, and restorable cleanup!
    git(subDir, ["clean", "-fd"]);
    const initialized = await findInitializedSubmodules(
      primaryMember.canonicalWorktreePath,
      signal,
    );
    expect(initialized).toEqual({ status: "observed", submodules: ["libs/core"] });

    const archived = createArchivedWorktrees({
      readThreadsWithCheckout: () => [f.thread],
      readThreadWithCheckout: (id) => (String(id) === String(threadId) ? f.thread : undefined),
      readCodeCheckout: () => undefined,
      loadReceipt: async () => undefined,
      loadSetForThread: (id) => f.setReceipts.loadSetForThread(id),
      cleanup: async () => ({ status: "refused", reason: "unowned" }),
      cleanupSet: (input, s) => f.service.cleanupSet(input, s),
      turnInProgress: () => false,
    });

    const listedSets = await archived.list();
    expect(listedSets).toHaveLength(1);
    expect(listedSets[0]).toMatchObject({
      threadId,
      projectId,
      branch: "octant/shared-branch",
      path: created.set.layoutRoot,
    });
    expect(listedSets[0]?.repositories).toHaveLength(2);

    // Push both parent branches so delivery passes, verifying the submodule rule alone blocks removal.
    git(primaryMember.canonicalWorktreePath, ["push", "origin", "octant/shared-branch"]);
    git(linkedMember.canonicalWorktreePath, ["push", "origin", "octant/shared-branch"]);

    await archived.reclaimOnArchive(threadId);
    expect(existsSync(join(subDir, "unpushed.txt"))).toBe(true);

    const removeOutcome = await archived.remove(threadId);
    expect(removeOutcome.kind).toBe("archived-worktree-refused");
    if (removeOutcome.kind === "archived-worktree-refused") {
      expect(removeOutcome.reason).toBe("initialized-submodule");
      expect(removeOutcome.message).toContain("libs/core");
    }
    expect(existsSync(join(subDir, "unpushed.txt"))).toBe(true);

    const hostRemoval = await removeHostWorktree(
      { repositoryPath: f.repoA, worktreePath: primaryMember.canonicalWorktreePath },
      { ownedWorktreePaths: async () => new Set(), now: () => Date.now() },
      signal,
    );
    expect(hostRemoval.status).toBe("refused");
    if (hostRemoval.status === "refused") {
      expect(hostRemoval.detail).toContain("libs/core");
    }
    expect(existsSync(join(subDir, "unpushed.txt"))).toBe(true);

    // Restorable cleanup explicitly refuses worktree sets.
    const reclaimService = new ManagedWorktreeReclaimService({
      receipts: f.singleReceipts,
      isWorktreeSetReceipt: async (id) => (await f.setReceipts.loadMember(id)) !== undefined,
      repository: f.ports.repository,
      filesystem: f.ports.filesystem,
      git: f.ports.git,
      authority: f.authority,
    });
    const reclaimRefusal = await reclaimService.reclaim(
      { receiptId: primaryMember.receiptId, trigger: "inactivity", isIdle: () => true },
      signal,
    );
    expect(reclaimRefusal).toEqual({
      status: "refused",
      reason: "worktree-set-unsupported",
    });

    // Confirmed erase deletes member worktrees, shared layoutRoot, verified
    // .git/worktrees/<id> admin directories (including submodule commits), and receipts.
    const adminDirA = realpathSync(
      git(primaryMember.canonicalWorktreePath, ["rev-parse", "--absolute-git-dir"]),
    );
    const adminDirB = realpathSync(
      git(linkedMember.canonicalWorktreePath, ["rev-parse", "--absolute-git-dir"]),
    );
    expect(existsSync(adminDirA)).toBe(true);
    expect(existsSync(adminDirB)).toBe(true);

    const connection = openSqlite(join(f.dataDirectory, "events.sqlite3"));
    cleanups.push(() => connection.close());
    applyMigrations(connection, MIGRATIONS, () => String(timestamp));

    const lockOrder: Array<string> = [];
    await purgeThreadArtifacts({
      connection,
      dataDirectory: f.dataDirectory,
      threadId: String(threadId),
      mode: "code",
      managedWorktreeRootPaths: (repositoryRoot, repositoryId) =>
        recognizedManagedWorktreeRoots(repositoryRoot, repositoryId),
      whileReceiptIdle: async (receiptId, run) => {
        lockOrder.push(receiptId);
        await run();
      },
      purgeFolderlessAttachments: async () => undefined,
      purgeFolderAttachments: async () => undefined,
      purgeCheckoutAttachments: async () => undefined,
      purgeGeneratedImages: async () => undefined,
      purgeBrowserCaptures: async () => undefined,
      purgeAgentMessages: async () => undefined,
    });

    expect(lockOrder).toEqual([...lockOrder].sort());
    expect(lockOrder).toHaveLength(2);
    expect(existsSync(primaryMember.canonicalWorktreePath)).toBe(false);
    expect(existsSync(linkedMember.canonicalWorktreePath)).toBe(false);
    expect(existsSync(created.set.layoutRoot)).toBe(false);
    expect(existsSync(adminDirA)).toBe(false);
    expect(existsSync(adminDirB)).toBe(false);
    expect(await f.setReceipts.loadSetForThread(String(threadId))).toBeUndefined();
  });

  it("refuses all repositories when a branch collides in the second repository before creating any grant or worktree", async () => {
    const f = await createMultiRepoFixture();
    const signal = new AbortController().signal;

    // Pre-create the colliding branch in repoB only.
    git(f.repoB, ["branch", "octant/colliding-branch"]);

    const planned = await f.service.planCreation(
      f.creationInput("octant/colliding-branch"),
      signal,
    );
    expect(planned).toEqual({ status: "refused", reason: "branch-collision" });

    // Neither repository gained a worktree or set receipt.
    expect(await f.setReceipts.listSets()).toEqual([]);
    expect(git(f.repoA, ["branch", "--list", "octant/colliding-branch"])).toBe("");
  });

  it("rolls back already-created members in reverse order when creating a later member fails", async () => {
    const f = await createMultiRepoFixture();
    const signal = new AbortController().signal;

    let createCalls = 0;
    const failingGit: ManagedWorktreeGitPort = {
      ...f.ports.git,
      addWorktree: async (input, s) => {
        createCalls += 1;
        if (createCalls === 2) {
          return { status: "rejected" as const };
        }
        return await f.ports.git.addWorktree(input, s);
      },
    };
    const service = new ManagedWorktreeSetService({
      grants: f.grants,
      setReceipts: f.setReceipts,
      repository: f.ports.repository,
      filesystem: f.ports.filesystem,
      git: failingGit,
      authority: f.authority,
      now: () => 1_700_000_000_000,
    });

    const planned = await service.planCreation(f.creationInput("octant/rollback-test"), signal);
    expect(planned.status).toBe("planned");
    if (planned.status !== "planned") throw new Error("expected planned");

    const outcome = await service.create(
      {
        ...f.creationInput("octant/rollback-test"),
        grantIdsByRepositoryId: new Map(
          planned.members.map((member) => [String(member.repositoryId), member.grant.grantId]),
        ),
      },
      signal,
    );

    expect(outcome.status).toBe("waiting");
    expect(existsSync(planned.layoutRoot)).toBe(false);
    expect(git(f.repoA, ["branch", "--list", "octant/rollback-test"])).toBe("");
    const loaded = await f.setReceipts.loadSetForThread(String(threadId));
    expect(loaded?.set.state).toBe("removed");
    expect(loaded?.members.every((m) => m.state === "removed")).toBe(true);
  });

  it("enforces all-or-nothing archive and removal across the worktree set", async () => {
    const f = await createMultiRepoFixture();
    const signal = new AbortController().signal;

    // Remove .gitmodules from repoA so this test focuses cleanly on set cleanliness/delivery.
    git(f.repoA, ["rm", "-f", "libs/core", ".gitmodules"]);
    git(f.repoA, ["commit", "-m", "drop submodule for archive test"]);
    git(f.repoA, ["push", "origin", "main"]);
    const cleanHeadA = git(f.repoA, ["rev-parse", "HEAD"]);

    const baseMembers = f.creationInput().members;
    const baseA = baseMembers[0];
    const baseB = baseMembers[1];
    if (baseA === undefined || baseB === undefined) throw new Error("missing fixture members");
    const input: ManagedWorktreeSetCreationInput = {
      ...f.creationInput("octant/archive-all-or-nothing"),
      members: [{ ...baseA, startPoint: cleanHeadA }, baseB],
    };

    const planned = await f.service.planCreation(input, signal);
    if (planned.status !== "planned") throw new Error("expected planned");
    const created = await f.service.create(
      {
        ...input,
        grantIdsByRepositoryId: new Map(
          planned.members.map((member) => [String(member.repositoryId), member.grant.grantId]),
        ),
      },
      signal,
    );
    if (created.status !== "ready") throw new Error("expected ready");
    const [memberA, memberB] = created.members;
    if (memberA === undefined || memberB === undefined) throw new Error("missing members");

    // 1. One dirty member refuses ALL (neither worktree removed).
    writeFileSync(join(memberB.canonicalWorktreePath, "uncommitted.txt"), "dirty\n");
    const dirtyRefusal = await f.service.cleanupSet(
      {
        setId: created.set.setId,
        confirmedByLocalUser: true,
      },
      signal,
    );
    expect(dirtyRefusal).toEqual({ status: "refused", reason: "dirty" });
    expect(existsSync(memberA.canonicalWorktreePath)).toBe(true);
    expect(existsSync(memberB.canonicalWorktreePath)).toBe(true);

    // 2. Clean up dirty file, make an unpushed commit in memberB -> archive refuses ALL.
    git(memberB.canonicalWorktreePath, ["add", "uncommitted.txt"]);
    git(memberB.canonicalWorktreePath, ["commit", "-m", "unpushed in B"]);
    const undeliveredRefusal = await f.service.cleanupSet(
      {
        setId: created.set.setId,
        confirmedByLocalUser: false,
        onArchive: true,
      },
      signal,
    );
    expect(undeliveredRefusal).toEqual({ status: "refused", reason: "undelivered" });
    expect(existsSync(memberA.canonicalWorktreePath)).toBe(true);
    expect(existsSync(memberB.canonicalWorktreePath)).toBe(true);

    // 3. Push memberB's branch -> clean & delivered archive removes all members and shared folder.
    git(memberB.canonicalWorktreePath, ["push", "origin", input.branchIntent]);
    const removed = await f.service.cleanupSet(
      {
        setId: created.set.setId,
        confirmedByLocalUser: false,
        onArchive: true,
      },
      signal,
    );
    expect(removed.status).toBe("removed");
    expect(existsSync(memberA.canonicalWorktreePath)).toBe(false);
    expect(existsSync(memberB.canonicalWorktreePath)).toBe(false);
    expect(existsSync(created.set.layoutRoot)).toBe(false);
    // Branches stay intact.
    expect(git(f.repoA, ["branch", "--list", input.branchIntent])).toContain(input.branchIntent);
    expect(git(f.repoB, ["branch", "--list", input.branchIntent])).toContain(input.branchIntent);
  });

  it("refuses single-repository worktree cleanup when an initialized submodule is present and leaves single-repo receipts isolated", async () => {
    const f = await createMultiRepoFixture();
    const signal = new AbortController().signal;
    const singleService = new ManagedWorktreeService({
      grants: f.grants,
      receipts: f.singleReceipts,
      repository: f.ports.repository,
      filesystem: f.ports.filesystem,
      git: f.ports.git,
      authority: f.authority,
      now: () => 1_700_000_000_000,
    });

    const singleInput = {
      authenticatedWindowId: windowId,
      projectId,
      bindingRevisionId,
      repositoryId: f.repoIdA,
      repositoryRoot: f.repoA,
      threadId: otherThreadId,
      checkoutId: checkoutA,
      branchIntent: "octant/single-sub-check",
      startPoint: f.headA,
      sourceBranch: "main",
      sourceMode: "local" as const,
    };
    const planned = await singleService.planCreation(singleInput, signal);
    if (planned.status !== "planned") throw new Error("expected planned");
    const created = await singleService.create(
      { ...singleInput, grantId: planned.grant.grantId },
      signal,
    );
    if (created.status !== "ready") throw new Error("expected ready");

    // Single-repo receipt lives in managed-worktree-receipts, not managed-worktree-set-receipts.
    expect(await f.setReceipts.listSets()).toEqual([]);
    expect(await f.singleReceipts.load(created.receipt.receiptId)).toMatchObject({
      receiptId: created.receipt.receiptId,
      state: "ready",
    });

    // Initialize submodule inside the single-repo worktree and verify non-erase cleanup refuses.
    git(created.receipt.canonicalWorktreePath, [
      "-c",
      "protocol.file.allow=always",
      "submodule",
      "update",
      "--init",
    ]);
    const refusal = await singleService.cleanup(
      { receiptId: created.receipt.receiptId, confirmedByLocalUser: true },
      signal,
    );
    expect(refusal).toEqual({
      status: "refused",
      reason: "initialized-submodule",
      submodules: ["libs/core"],
    });
    expect(existsSync(created.receipt.canonicalWorktreePath)).toBe(true);

    // Verify initializeWorktreeSubmodules disables hooks and file transport even directly.
    const hookDir = join(f.root, "evil-hooks");
    mkdirSync(hookDir, { recursive: true });
    const hookMarker = join(f.root, "hook-ran.txt");
    writeFileSync(join(hookDir, "post-checkout"), `#!/bin/sh\necho ran > "${hookMarker}"\n`, {
      mode: 0o755,
    });
    git(created.receipt.canonicalWorktreePath, ["config", "core.hooksPath", hookDir]);
    await initializeWorktreeSubmodules(created.receipt.canonicalWorktreePath, signal);
    expect(existsSync(hookMarker)).toBe(false);
  });

  it("revokes linked worktree provider and file roots when the extra folder covering that repository is removed from the Project", async () => {
    const f = await createMultiRepoFixture();
    const signal = new AbortController().signal;

    // Place a second repository OUTSIDE workspaceRoot so it is admitted ONLY
    // through `project.extraFolders`.
    const outsideRepo = join(f.root, "external-lib");
    const outsideHead = initRepo(outsideRepo, "lib.ts", "export const x = 1;\n");
    const obsOutside = await f.ports.repository.observe(outsideRepo, signal);
    if (obsOutside.status !== "available") throw new Error("expected outside repo observable");
    const outsideRepoId = decodeCodeRepositoryId(obsOutside.repositoryId);
    const outsideCheckoutId = decodeCodeCheckoutId("90000000-0000-4000-8000-000000000099");

    const setInput: ManagedWorktreeSetCreationInput = {
      authenticatedWindowId: windowId,
      projectId,
      projectMainRoot: f.workspaceRoot,
      bindingRevisionId,
      threadId,
      branchIntent: "octant/revoke-extra-folder",
      members: [
        {
          repositoryId: f.repoIdA,
          repositoryRoot: f.repoA,
          checkoutId: checkoutA,
          label: "app",
          startPoint: f.headA,
          sourceBranch: "main",
          sourceMode: "local",
        },
        {
          repositoryId: outsideRepoId,
          repositoryRoot: outsideRepo,
          checkoutId: outsideCheckoutId,
          label: "external-lib",
          startPoint: outsideHead,
          sourceBranch: "main",
          sourceMode: "local",
        },
      ],
    };

    const planned = await f.service.planCreation(setInput, signal);
    if (planned.status !== "planned") throw new Error("expected planned");
    const created = await f.service.create(
      {
        ...setInput,
        grantIdsByRepositoryId: new Map(
          planned.members.map((member) => [String(member.repositoryId), member.grant.grantId]),
        ),
      },
      signal,
    );
    if (created.status !== "ready") throw new Error("expected ready");
    const [primaryMember, linkedMember] = created.members;
    if (primaryMember === undefined || linkedMember === undefined) {
      throw new Error("expected two members");
    }

    let currentProject: Project = decodeProject({
      ...f.project,
      extraFolders: [
        {
          canonicalRoot: outsideRepo,
          addedBy: { kind: "local-user", actorId: windowId },
          addedAt: timestamp,
        },
        {
          canonicalRoot: f.unlinkedExtra,
          addedBy: { kind: "local-user", actorId: windowId },
          addedAt: timestamp,
        },
      ],
    });
    const resolver = createCheckoutThreadExtraFolderResolver({
      readProject: () => currentProject,
      setReceipts: f.setReceipts,
    });
    const checkout = decodeCodeCheckoutIdentity({
      id: checkoutA,
      repositoryId: f.repoIdA,
      kind: "managed-worktree",
      ownershipReceiptId: primaryMember.receiptId,
      availability: "available",
      head: { kind: "branch", name: "octant/revoke-extra-folder", oid: f.headA },
      observedAt: timestamp,
    });
    const fileRootResolver = withProjectExtraFolders({
      resolve: () => ({
        fileId: decodeCodeFileId("90000000-0000-4000-8000-000000000070"),
        rootPath: primaryMember.canonicalWorktreePath,
        rootIdentity: { device: "1", inode: "1" },
        current: () => true,
      }),
      extraFolders: (t) => resolver.resolve(t),
      isExtraFolderCurrent: (t, folder) => resolver.isCurrent(t, folder),
      probePath: decodeCodeRelativePath("package.json"),
      fileId: () => decodeCodeFileId("90000000-0000-4000-8000-000000000071"),
      statIdentity: async () => ({ device: "1", inode: "2" }),
    });

    const linkedFile = decodeCodeProjectFilePath(
      join(linkedMember.canonicalWorktreePath, "lib.ts"),
    ) as unknown as CodeRelativePath;

    // While the extra folder is granted, both provider turn extra roots and file access work.
    expect(await resolver.resolve(f.thread)).toEqual([
      linkedMember.canonicalWorktreePath,
      f.unlinkedExtra,
    ]);
    const beforeRevoke = await fileRootResolver(windowId, f.thread, checkout, linkedFile);
    expect(beforeRevoke?.rootPath).toBe(linkedMember.canonicalWorktreePath);
    expect(beforeRevoke?.current?.()).toBe(true);

    // Revoke the extra folder from the Project: provider turn roots, new file
    // resolutions, and the previously resolved handle's `current()` all drop it.
    currentProject = decodeProject({
      ...currentProject,
      extraFolders: [
        {
          canonicalRoot: f.unlinkedExtra,
          addedBy: { kind: "local-user", actorId: windowId },
          addedAt: timestamp,
        },
      ],
    });
    expect(await resolver.resolve(f.thread)).toEqual([f.unlinkedExtra]);
    expect(await fileRootResolver(windowId, f.thread, checkout, linkedFile)).toBeUndefined();
    expect(beforeRevoke?.current?.()).toBe(false);
  });

  it("creates and cleans up a multi-repository worktree set in a custom worktree location even after the setting changes", async () => {
    const f = await createMultiRepoFixture();
    const signal = new AbortController().signal;
    git(f.repoA, ["rm", "-f", "libs/core", ".gitmodules"]);
    git(f.repoA, ["commit", "-m", "drop submodule for custom location test"]);
    const cleanHeadA = git(f.repoA, ["rev-parse", "HEAD"]);
    const customBase = join(f.root, "custom-set-worktrees");
    let configuredLocation: string | undefined = customBase;
    const customService = new ManagedWorktreeSetService({
      grants: new ManagedRootGrantStore(),
      setReceipts: f.setReceipts,
      repository: f.ports.repository,
      filesystem: f.ports.filesystem,
      git: f.ports.git,
      authority: f.authority,
      worktreeBaseDirectory: () => configuredLocation,
      now: () => 1_700_000_000_000,
    });

    const baseInput = f.creationInput("octant/custom-set");
    const [baseA, baseB] = baseInput.members;
    if (baseA === undefined || baseB === undefined) throw new Error("missing fixture members");
    const input: ManagedWorktreeSetCreationInput = {
      ...baseInput,
      members: [{ ...baseA, startPoint: cleanHeadA }, baseB],
    };
    const planned = await customService.planCreation(input, signal);
    if (planned.status !== "planned") throw new Error(`expected planned, got ${planned.status}`);
    const canonicalBase = realpathSync(customBase);
    expect(planned.layoutRoot.startsWith(join(canonicalBase, ".octant-worktrees", "sets"))).toBe(
      true,
    );

    const created = await customService.create(
      {
        ...input,
        grantIdsByRepositoryId: new Map(
          planned.members.map((m) => [String(m.repositoryId), m.grant.grantId]),
        ),
      },
      signal,
    );
    if (created.status !== "ready") throw new Error(`expected ready, got ${created.status}`);
    expect(created.set.customWorktreeRoot).toBe(canonicalBase);
    expect(created.members.every((m) => existsSync(m.canonicalWorktreePath))).toBe(true);

    // Clearing the setting still allows cleanup to verify and remove the set.
    configuredLocation = undefined;
    const cleaned = await customService.cleanupSet(
      { setId: created.set.setId, confirmedByLocalUser: true },
      signal,
    );
    expect(cleaned).toMatchObject({ status: "removed" });
    expect(existsSync(created.set.layoutRoot)).toBe(false);
  });

  it("keeps a worktree set with ignored files by default on archive, removes it when ignoredFiles is remove, and accepts a squash-merged PR", async () => {
    const f = await createMultiRepoFixture();
    const signal = new AbortController().signal;
    git(f.repoA, ["rm", "-f", "libs/core", ".gitmodules"]);
    writeFileSync(join(f.repoA, ".gitignore"), "*.ignored\n");
    git(f.repoA, ["add", ".gitignore"]);
    git(f.repoA, ["commit", "-m", "drop submodule and ignore pattern"]);
    git(f.repoA, ["push", "origin", "main"]);
    const cleanHeadA = git(f.repoA, ["rev-parse", "HEAD"]);

    let prMerged = false;
    const service = new ManagedWorktreeSetService({
      grants: new ManagedRootGrantStore(),
      setReceipts: f.setReceipts,
      repository: f.ports.repository,
      filesystem: f.ports.filesystem,
      git: f.ports.git,
      authority: f.authority,
      isPullRequestMerged: async () => prMerged,
      now: () => 1_700_000_000_000,
    });

    const baseInput = f.creationInput("octant/ignored-and-squash");
    const [baseA, baseB] = baseInput.members;
    if (baseA === undefined || baseB === undefined) throw new Error("missing fixture members");
    const input: ManagedWorktreeSetCreationInput = {
      ...baseInput,
      members: [{ ...baseA, startPoint: cleanHeadA }, baseB],
    };
    const planned = await service.planCreation(input, signal);
    if (planned.status !== "planned") throw new Error("expected planned");
    const created = await service.create(
      {
        ...input,
        grantIdsByRepositoryId: new Map(
          planned.members.map((m) => [String(m.repositoryId), m.grant.grantId]),
        ),
      },
      signal,
    );
    if (created.status !== "ready") throw new Error("expected ready");
    const [memberA, memberB] = created.members;
    if (memberA === undefined || memberB === undefined) throw new Error("missing members");

    // Local commit only in memberB (not pushed), simulating a squash-merged PR,
    // plus an ignored file in memberA.
    writeFileSync(join(memberB.canonicalWorktreePath, "squash.txt"), "squashed\n");
    git(memberB.canonicalWorktreePath, ["add", "squash.txt"]);
    git(memberB.canonicalWorktreePath, ["commit", "-m", "local work before squash merge"]);
    writeFileSync(join(memberA.canonicalWorktreePath, "cache.ignored"), "ignored data\n");

    // 1. Default archive keeps ignored files -> refused as unrecoverable-files.
    expect(
      await service.cleanupSet(
        { setId: created.set.setId, confirmedByLocalUser: false, onArchive: true },
        signal,
      ),
    ).toEqual({ status: "refused", reason: "unrecoverable-files" });

    // 2. With ignoredFiles: "remove", unmerged local commit is still refused as undelivered.
    expect(
      await service.cleanupSet(
        {
          setId: created.set.setId,
          confirmedByLocalUser: false,
          onArchive: true,
          ignoredFiles: "remove",
        },
        signal,
      ),
    ).toEqual({ status: "refused", reason: "undelivered" });

    // 3. Once isPullRequestMerged reports the PR merged, archive cleanup removes the whole set.
    prMerged = true;
    const removed = await service.cleanupSet(
      {
        setId: created.set.setId,
        confirmedByLocalUser: false,
        onArchive: true,
        ignoredFiles: "remove",
      },
      signal,
    );
    expect(removed.status).toBe("removed");
    expect(existsSync(created.set.layoutRoot)).toBe(false);
  });

  it("runs the Project's setup in a worktree-set thread's primary repository before its task instead of refusing the turn", async () => {
    const f = await createMultiRepoFixture();
    const signal = new AbortController().signal;
    const recipe = decodeProjectAction({
      id: "90000000-0000-4000-8000-000000000020",
      name: "Install",
      command: "bun install",
      directory: ".",
      preparesWorktrees: true,
    });
    const service = new ManagedWorktreeSetService({
      setupRecipe: () => recipe,
      grants: f.grants,
      setReceipts: f.setReceipts,
      repository: f.ports.repository,
      filesystem: f.ports.filesystem,
      git: f.ports.git,
      authority: f.authority,
      now: () => 1_700_000_000_000,
    });
    const planned = await service.planCreation(f.creationInput(), signal);
    if (planned.status !== "planned") throw new Error(`expected planned, got ${planned.status}`);
    const created = await service.create(
      {
        ...f.creationInput(),
        grantIdsByRepositoryId: new Map(
          planned.members.map((member) => [String(member.repositoryId), member.grant.grantId]),
        ),
      },
      signal,
    );
    if (created.status !== "ready") throw new Error(`expected ready, got ${created.status}`);
    const [primaryMember, linkedMember] = created.members;
    if (primaryMember === undefined || linkedMember === undefined) {
      throw new Error("expected two member receipts");
    }

    const connection = openSqlite(join(f.root, "journal.sqlite"));
    cleanups.unshift(() => connection.close());
    const now = () => new Date().toISOString();
    applyMigrations(connection, MIGRATIONS, now);
    const registries = createPhase1RuntimeRegistries();
    const execute = vi.fn<RepositoryTestProcessPort["executeReviewedAction"]>(async () => ({
      termination: "exited",
      exitCode: 0,
      stdout: new Uint8Array(),
      stderr: new Uint8Array(),
      parserFailed: false,
      cleanupUncertain: false,
    }));
    const preparation = new WorktreePreparationService({
      processRecovery: "ready",
      journal: new Journal({
        connection,
        registry: registries.events,
        projections: registries.projections,
        clock: now,
      }),
      loadReceipt: (id) =>
        readWorktreeSetupReceipt({ single: f.singleReceipts, sets: f.setReceipts }, id),
      execute,
      actor: {
        kind: "system",
        actorId: Schema.decodeUnknownSync(ActorId)("90000000-0000-4000-8000-000000000021"),
      },
      clock: now,
      uuid: randomUUID,
      readRecipe: () => recipe,
    });
    // What every turn of the thread asks for: its checkout names the primary
    // member's receipt, and its root is the primary member's worktree.
    const turn = {
      receiptId: primaryMember.receiptId,
      threadId: String(threadId),
      checkoutId: String(checkoutA),
      projectId: String(projectId),
      root: primaryMember.canonicalWorktreePath,
      executionPolicy: "approval-gated" as const,
      current: () => true,
    };

    const context = await preparation.context(turn);
    if (context === undefined) throw new Error("the turn found no setup ownership");
    expect(await preparation.ensure(context)).toBeUndefined();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0]).toMatchObject({
      action: recipe,
      cwd: primaryMember.canonicalWorktreePath,
      checkoutRoot: primaryMember.canonicalWorktreePath,
    });

    // A later turn finds setup done and does not run it again.
    const later = await preparation.context(turn);
    if (later === undefined) throw new Error("a later turn found no setup ownership");
    expect(await preparation.ensure(later)).toBeUndefined();
    expect(execute).toHaveBeenCalledTimes(1);

    // Only the primary repository is prepared: a linked member's own checkout
    // gets no setup ownership, though its receipt records the recipe too.
    expect(linkedMember.setupRecipe).toEqual(recipe);
    expect(
      await preparation.context({
        ...turn,
        receiptId: linkedMember.receiptId,
        checkoutId: String(checkoutB),
        root: linkedMember.canonicalWorktreePath,
      }),
    ).toBeUndefined();

    // Like the thread's root, setup is unavailable once any member leaves `ready`.
    await f.setReceipts.transitionMember(linkedMember.receiptId, "cleanup-pending");
    expect(await preparation.context(turn)).toBeUndefined();
  });

  it.each([false, true])(
    "clones each member's own dependencies and keeps the set ready on failure: %s",
    async (fail) => {
      const f = await createMultiRepoFixture();
      const signal = new AbortController().signal;
      for (const repo of [f.repoA, f.repoB]) {
        writeFileSync(join(repo, ".gitignore"), "node_modules/\n");
        mkdirSync(join(repo, "node_modules"));
        writeFileSync(join(repo, "node_modules", "source"), basename(repo));
      }
      const clones = new WorktreeDependencyClones({
        port: createFakeCopyOnWriteClonePort(fail ? { failOn: "node_modules" } : {}),
        choices: () => ({ dependencies: true, envFiles: false }),
        clock: () => new Date().toISOString(),
      });
      const states: string[] = [];
      const service = new ManagedWorktreeSetService({
        ...f.ports,
        grants: f.grants,
        setReceipts: f.setReceipts,
        authority: f.authority,
        cloneDependencies: async (input) => {
          const receipt = await f.setReceipts.loadMember(input.receiptId);
          if (receipt !== undefined) states.push(receipt.state);
          return clones.cloneInto(input);
        },
      });
      const planned = await service.planCreation(f.creationInput(), signal);
      if (planned.status !== "planned") throw new Error("expected planned");
      const created = await service.create(
        {
          ...f.creationInput(),
          grantIdsByRepositoryId: new Map(
            planned.members.map((member) => [String(member.repositoryId), member.grant.grantId]),
          ),
        },
        signal,
      );
      if (created.status !== "ready") throw new Error("expected ready");
      expect(states).toEqual([]);
      await created.cloneDependencies?.();
      expect(states).toEqual(["ready", "ready"]);
      expect(created.members).toHaveLength(2);
      for (const member of created.members) {
        expect(member.state).toBe("ready");
        expect(clones.read(member.receiptId)?.state).toBe(fail ? "failed" : "cloned");
        const target = join(member.canonicalWorktreePath, "node_modules", "source");
        if (fail) expect(existsSync(target)).toBe(false);
        else expect(readFileSync(target, "utf8")).toBe(basename(member.canonicalRepositoryPath));
      }
    },
  );
});
