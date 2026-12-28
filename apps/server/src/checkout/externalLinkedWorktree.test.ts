import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { execFile } from "node:child_process";
import { existsSync, lstatSync, statSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeBindingRevisionId,
  decodeCodeCheckoutIdentity,
  decodeCodeRelativePath,
  decodeCodeRepositoryId,
  decodeThreadId,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeWindowId,
  type CodeCheckoutIdentity,
  type ThreadWithCheckout,
  type Project,
  type ThreadId,
} from "@octant/contracts";
import { Effect } from "effect";
import { resolveAgentRunCodeWorkspaceContext } from "../agentRun/agentRunChildWorktreePort";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import { readThreadProviderMentions } from "../providers/threadProviderMentions";
import { eligibleTerminalSessionFolders } from "../terminalSessions/terminalSessionScopes";
import { resolveThreadCheckoutRoot } from "../wiring/canvas";
import { createExistingWorktreeCodeFileRootAuthority } from "../wiring/checkoutThreads";
import { resolveRuntimeProject } from "../wiring/runtimeNetwork";
import { createArchivedWorktrees } from "./archivedWorktrees";
import { createCleanedUpWorktrees } from "./cleanedUpWorktrees";
import {
  resolveCodeCheckoutRoot,
  resolveCodeCheckoutRootPathSync,
} from "./codeCheckoutRootResolver";
import { CheckoutThreadService, CheckoutThreadServiceError } from "./checkoutThreadService";
import { discoverExternalLinkedWorktrees } from "./externalLinkedWorktreeDiscovery";
import {
  EXTERNAL_LINKED_WORKTREES_DIRECTORY,
  ExternalLinkedWorktreeStore,
} from "./externalLinkedWorktreeStore";
import { octantOwnedWorktreePaths } from "./hostWorktreeRemoval";
import { importedWorktreeKey } from "./importedWorktreeRecords";
import { createManagedWorktreeNodePorts } from "./managedWorktreeNodePorts";
import { ManagedWorktreeReceiptStore } from "./managedWorktreeReceiptStore";
import { deriveExistingWorktreeCheckoutId } from "./repositoryIdentity";
import { WorktreeReclaimSweep } from "./worktreeReclaimSweep";

const execFileAsync = promisify(execFile);
const signal = new AbortController().signal;
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

function git(...args: string[]) {
  return execFileAsync(
    "git",
    ["-c", "user.name=Octant Test", "-c", "user.email=test@octant.local", ...args],
    { env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } },
  );
}

async function createGitFixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "octant-ext-wt-")));
  directories.push(root);
  const dataDir = join(root, "data");
  await mkdir(dataDir, { recursive: true });
  const repo = join(root, "repo");
  await git("init", "-q", "-b", "main", repo);
  await writeFile(join(repo, "README.md"), "hello\n");
  await git("-C", repo, "add", "README.md");
  await git("-C", repo, "commit", "-q", "-m", "initial");
  const headOid = (await git("-C", repo, "rev-parse", "HEAD")).stdout.trim();

  const addWorktree = async (targetPath: string, ...extra: string[]) => {
    await git("-C", repo, "worktree", "add", "-q", ...extra, targetPath);
    return await realpath(targetPath);
  };

  return { root, dataDir, repo, headOid, addWorktree };
}

const projectId = decodeProjectId("11111111-1111-4111-8111-111111111111");
const otherProjectId = decodeProjectId("11111111-1111-4111-8111-111111111112");
const bindingRevisionId = decodeBindingRevisionId("22222222-2222-4222-8222-222222222221");
const reboundRevisionId = decodeBindingRevisionId("22222222-2222-4222-8222-222222222222");
const windowId = decodeWindowId("33333333-3333-4333-8333-333333333331");
const threadId = decodeThreadId("44444444-4444-4444-8444-444444444441");
const providerInstanceId = decodeProviderInstanceId("55555555-5555-4555-8555-555555555551");
const modelId = decodeProviderModelId("claude-sonnet-4-6");
const now = "2026-12-12T10:00:00.000Z";

function makeCodeProject(
  id: ReturnType<typeof decodeProjectId>,
  canonicalRoot: string,
  revisionId = bindingRevisionId,
): Extract<Project, { readonly type: "code" }> {
  return {
    id,
    name: "Repo Project",
    type: "code",
    lifecycle: "active",
    pinned: false,
    rank: "0/1" as never,
    version: 1 as never,
    createdAt: now as never,
    updatedAt: now as never,
    codeAccessPersistence: "current-session",
    binding: { canonicalRoot },
    bindingHistory: [
      {
        revisionId,
        revision: 1,
        currentBinding: { canonicalRoot },
        actor: { kind: "local-user", actorId: "local-user" as never },
        changedAt: now as never,
      },
    ],
  } as Extract<Project, { readonly type: "code" }>;
}

describe("external linked worktree store and discovery", () => {
  it("persists read-only bindings with strict validation and rejects tampering or symlinks", async () => {
    const { dataDir, repo, addWorktree } = await createGitFixture();
    const linked = await addWorktree(join(dataDir, "..", "user-wt"), "-b", "feat/linked");
    const ports = createManagedWorktreeNodePorts();
    const observed = await ports.repository.observe(repo, signal);
    expect(observed.status).toBe("available");
    if (observed.status !== "available") return;
    const repositoryId = decodeCodeRepositoryId(observed.repositoryId);
    const checkoutId = deriveExistingWorktreeCheckoutId({
      projectId,
      bindingRevisionId,
      repositoryId,
      canonicalRoot: linked,
    });

    const store = new ExternalLinkedWorktreeStore({ dataDirectory: dataDir, clock: () => now });
    const saved = await store.record({
      checkoutId,
      projectId,
      bindingRevisionId,
      repositoryId,
      canonicalRepositoryPath: repo,
      canonicalWorktreePath: linked,
    });
    expect(saved.kind).toBe("external-linked-worktree");
    expect(await store.load(checkoutId)).toEqual(saved);
    expect(store.loadSync(checkoutId)).toEqual(saved);
    // Recording the exact same binding again is idempotent.
    expect(
      await store.record({
        checkoutId,
        projectId,
        bindingRevisionId,
        repositoryId,
        canonicalRepositoryPath: repo,
        canonicalWorktreePath: linked,
      }),
    ).toEqual(saved);

    if (process.platform !== "win32") {
      expect(statSync(join(dataDir, EXTERNAL_LINKED_WORKTREES_DIRECTORY)).mode & 0o777).toBe(0o700);
      expect(
        statSync(join(dataDir, EXTERNAL_LINKED_WORKTREES_DIRECTORY, `${String(checkoutId)}.json`))
          .mode & 0o777,
      ).toBe(0o600);
    }

    // Refuses to record the Project's main folder as an external linked worktree.
    const mainCheckoutId = deriveExistingWorktreeCheckoutId({
      projectId,
      bindingRevisionId,
      repositoryId,
      canonicalRoot: repo,
    });
    await expect(
      store.record({
        checkoutId: mainCheckoutId,
        projectId,
        bindingRevisionId,
        repositoryId,
        canonicalRepositoryPath: repo,
        canonicalWorktreePath: repo,
      }),
    ).rejects.toThrow();

    // Tampering with the stored path breaks checkoutId derivation and fails closed.
    const bindingFile = join(
      dataDir,
      EXTERNAL_LINKED_WORKTREES_DIRECTORY,
      `${String(checkoutId)}.json`,
    );
    await writeFile(bindingFile, JSON.stringify({ ...saved, canonicalWorktreePath: repo }));
    expect(await store.load(checkoutId)).toBeUndefined();
    expect(store.loadSync(checkoutId)).toBeUndefined();

    // Replacing the binding file with a symlink fails closed on both sync and async reads.
    const targetFile = join(dataDir, "target.json");
    await writeFile(targetFile, JSON.stringify(saved));
    await rm(bindingFile);
    await symlink(targetFile, bindingFile);
    expect(await store.load(checkoutId)).toBeUndefined();
    expect(store.loadSync(checkoutId)).toBeUndefined();
  });

  it("discovers user-created linked worktrees via git worktree list while excluding Octant managed, prunable, and locked entries", async () => {
    const { root, repo, headOid, addWorktree } = await createGitFixture();
    const ports = createManagedWorktreeNodePorts();
    const observed = await ports.repository.observe(repo, signal);
    expect(observed.status).toBe("available");
    if (observed.status !== "available") return;

    const userBranch = await addWorktree(join(root, "user-feat-a"), "-b", "feat/a");
    const userDetachedPath = join(root, "user-detached");
    await git("-C", repo, "worktree", "add", "-q", "--detach", userDetachedPath, "HEAD");
    const userDetached = await realpath(userDetachedPath);
    const prunableMissing = await addWorktree(join(root, "user-prunable"), "-b", "feat/prunable");
    await rm(prunableMissing, { recursive: true, force: true });
    const lockedWorktree = await addWorktree(join(root, "user-locked"), "-b", "feat/locked");
    await git("-C", repo, "worktree", "lock", lockedWorktree);
    const stableManaged = await addWorktree(
      join(root, ".octant-worktrees", observed.repositoryId, "thread-managed"),
      "-b",
      "octant/managed",
    );
    const nightlyManaged = await addWorktree(
      join(root, ".octant-nightly-worktrees", observed.repositoryId, "thread-nightly"),
      "-b",
      "octant/nightly",
    );
    const customManagedBase = join(root, "custom-worktrees");
    const customManaged = await addWorktree(
      join(customManagedBase, ".octant-worktrees", observed.repositoryId, "thread-custom"),
      "-b",
      "octant/custom",
    );
    const ownedOutside = await addWorktree(join(root, "owned-elsewhere"), "-b", "octant/owned");
    const importedKeyed = await addWorktree(
      join(root, "imported-octant-wt"),
      "-b",
      "octant/imported",
    );

    const discovered = await discoverExternalLinkedWorktrees(
      {
        projectRoot: repo,
        expectedRepositoryId: observed.repositoryId,
        repository: ports.repository,
        ownedWorktreePaths: async () => new Set([ownedOutside]),
        octantWorktreeKeys: async () => new Set([importedWorktreeKey(importedKeyed)]),
        customWorktreeRoots: () => [customManagedBase],
      },
      signal,
    );

    expect(discovered.status).toBe("available");
    if (discovered.status !== "available") return;
    expect(discovered.worktrees.map((entry) => entry.canonicalPath)).toEqual(
      [userDetached, userBranch].sort((a, b) => a.localeCompare(b)),
    );
    const byPath = new Map(discovered.worktrees.map((entry) => [entry.canonicalPath, entry]));
    expect(byPath.get(userBranch)?.worktreeBranch).toBe("feat/a");
    expect(byPath.get(userDetached)?.worktreeBranch).toBe(`Detached at ${headOid.slice(0, 12)}`);
    for (const excluded of [
      repo,
      prunableMissing,
      lockedWorktree,
      stableManaged,
      nightlyManaged,
      customManaged,
      ownedOutside,
      importedKeyed,
    ]) {
      expect(byPath.has(excluded)).toBe(false);
    }
  });
});

describe("shared fail-closed checkout-root resolution across all host surfaces", () => {
  it("resolves an imported linked worktree when present and fails closed across every resolver when deleted, moved, detached, locked, or rebound", async () => {
    const { root, dataDir, repo, headOid, addWorktree } = await createGitFixture();
    const linked = await addWorktree(join(root, "user-wt"), "-b", "feat/linked");
    const ports = createManagedWorktreeNodePorts();
    const observed = await ports.repository.observe(repo, signal);
    expect(observed.status).toBe("available");
    if (observed.status !== "available") return;

    const repositoryId = decodeCodeRepositoryId(observed.repositoryId);
    const checkoutId = deriveExistingWorktreeCheckoutId({
      projectId,
      bindingRevisionId,
      repositoryId,
      canonicalRoot: linked,
    });
    const project = makeCodeProject(projectId, repo);
    const checkout: CodeCheckoutIdentity = decodeCodeCheckoutIdentity({
      id: checkoutId,
      repositoryId,
      kind: "existing-worktree",
      availability: "available",
      head: { kind: "branch", name: "feat/linked", oid: headOid },
      observedAt: now,
    });
    const thread = {
      id: threadId,
      projectId,
      bindingRevisionId,
      repositoryId,
      checkoutId,
      title: "Imported linked thread",
      lifecycle: "active",
      executionPolicy: "approval-gated",
      providerInstanceId,
      modelId,
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as never as ThreadWithCheckout;

    const store = new ExternalLinkedWorktreeStore({ dataDirectory: dataDir, clock: () => now });
    await store.record({
      checkoutId,
      projectId,
      bindingRevisionId,
      repositoryId,
      canonicalRepositoryPath: repo,
      canonicalWorktreePath: linked,
    });

    let activeProject = project;
    const roots = createExistingWorktreeCodeFileRootAuthority({
      projects: {
        bootstrap: async () =>
          ({
            active: [{ id: projectId, type: "code", binding: { canonicalRoot: repo } }],
            archived: [],
          }) as never,
      },
      readProject: (id) => (String(id) === String(projectId) ? activeProject : undefined),
      repository: ports.repository,
      externalLinkedWorktrees: store,
      statIdentity: async (path) => {
        const s = lstatSync(path, { bigint: true });
        return { device: s.dev.toString(10), inode: s.ino.toString(10) };
      },
    });

    const resolveEverySurface = async (
      currentProject: Extract<Project, { readonly type: "code" }> = project,
    ) => {
      activeProject = currentProject;
      const shared = await resolveCodeCheckoutRoot({
        project: currentProject,
        thread,
        checkout,
        loadExternalLinkedWorktree: (id) => store.load(id),
        observeRepository: (repositoryRoot, s) => ports.repository.observe(repositoryRoot, s),
      });
      const fileRoot = await roots.resolve(
        windowId,
        thread,
        checkout,
        decodeCodeRelativePath("README.md"),
      );
      const canvasRoot = await resolveThreadCheckoutRoot({
        threadId: String(thread.id),
        projectId: String(projectId),
        readThreadWithCheckout: () => thread,
        readCodeCheckout: () => checkout,
        readProject: () => currentProject,
        loadManagedReceipt: async () => undefined,
        loadExternalLinkedWorktree: (id) => store.load(id),
        observeRepository: (repositoryRoot, s) => ports.repository.observe(repositoryRoot, s),
      });
      const agentRun = await resolveAgentRunCodeWorkspaceContext({
        thread,
        checkout,
        project: currentProject,
        repositoryRoot: currentProject.binding.canonicalRoot,
        loadManagedReceipt: async () => undefined,
        loadExternalLinkedWorktree: (id) => store.load(id),
        observeRepository: (repositoryRoot, s) => ports.repository.observe(repositoryRoot, s),
      });
      const terminalScopes = await eligibleTerminalSessionFolders({
        project: currentProject,
        projectFolder: currentProject.binding.canonicalRoot,
        threads: [thread],
        readCheckout: () => checkout,
        loadReceipt: async () => undefined,
        loadExternalLinkedWorktree: (id) => store.load(id),
        observeRepository: (repositoryRoot, s) => ports.repository.observe(repositoryRoot, s),
      });
      let mentionRoot: string | undefined;
      await readThreadProviderMentions(
        {
          canAccessProject: () => true,
          readThreadWithCheckout: () => thread,
          readCodeCheckout: () => checkout,
          readThreadWithFolderGrant: () => undefined,
          readProject: () => currentProject,
          readProviderInstance: () =>
            ({
              id: providerInstanceId,
              driverKind: "claude",
              enabled: true,
            }) as never,
          readThreadNativeSetup: () => "on",
          readStrict: () => false,
          isServerProject: () => false,
          resolveManagedWorktreePath: async () => undefined,
          resolveCheckoutRoot: async (t, c, p) =>
            (
              await resolveCodeCheckoutRoot({
                project: p,
                thread: t,
                checkout: c,
                loadExternalLinkedWorktree: (id) => store.load(id),
                observeRepository: (repositoryRoot, s) =>
                  ports.repository.observe(repositoryRoot, s),
              })
            )?.rootPath,
          observedMentions: () => undefined,
          resolveDriver: () =>
            ({
              listMentions: (input: { readonly projectRoot: string }) => {
                mentionRoot = input.projectRoot;
                return Effect.succeed([]);
              },
            }) as never,
        },
        windowId,
        { kind: "mentions", mode: "code", threadId },
      );
      const syncPath = resolveCodeCheckoutRootPathSync({
        project: currentProject,
        thread,
        checkout,
        loadExternalLinkedWorktreeSync: (id) => store.loadSync(id),
      });
      return {
        shared: shared?.rootPath,
        fileRoot: fileRoot?.rootPath,
        canvasRoot,
        agentRun: agentRun?.parentCheckoutRoot,
        terminalScopes,
        mentionRoot,
        syncPath,
      };
    };

    // 1. Present linked worktree resolves to `linked` everywhere (and runtime network maps it to the Project).
    const present = await resolveEverySurface();
    expect(present).toEqual({
      shared: linked,
      fileRoot: linked,
      canvasRoot: linked,
      agentRun: linked,
      terminalScopes: [linked],
      mentionRoot: linked,
      syncPath: linked,
    });
    expect(
      resolveRuntimeProject(
        {
          readProjects: () => [project],
          readThreadWithCheckout: () => thread,
          readThreadsWithCheckout: () => [thread],
        },
        linked,
        store,
      ),
    ).toBe(String(projectId));

    // 2. Rebound Project (new bindingRevisionId) fails closed everywhere — NEVER falls back to Project main.
    const reboundProject = makeCodeProject(projectId, repo, reboundRevisionId);
    const afterRebind = await resolveEverySurface(reboundProject);
    expect(afterRebind).toEqual({
      shared: undefined,
      fileRoot: undefined,
      canvasRoot: undefined,
      agentRun: undefined,
      terminalScopes: [],
      mentionRoot: undefined,
      syncPath: undefined,
    });
    expect(
      resolveRuntimeProject(
        {
          readProjects: () => [reboundProject],
          readThreadWithCheckout: () => thread,
          readThreadsWithCheckout: () => [thread],
        },
        linked,
        store,
      ),
    ).toBeUndefined();

    // 3. Locked linked worktree fails closed everywhere.
    await git("-C", repo, "worktree", "lock", linked);
    const lockedResult = await resolveEverySurface();
    expect(lockedResult.shared).toBeUndefined();
    expect(lockedResult.fileRoot).toBeUndefined();
    expect(lockedResult.canvasRoot).toBeUndefined();
    expect(lockedResult.agentRun).toBeUndefined();
    expect(lockedResult.terminalScopes).toEqual([]);
    expect(lockedResult.mentionRoot).toBeUndefined();
    await git("-C", repo, "worktree", "unlock", linked);

    // 4. Moved linked worktree fails closed everywhere.
    const movedPath = join(root, "user-wt-moved");
    await rename(linked, movedPath);
    const movedResult = await resolveEverySurface();
    expect(movedResult.shared).toBeUndefined();
    expect(movedResult.fileRoot).toBeUndefined();
    expect(movedResult.canvasRoot).toBeUndefined();
    expect(movedResult.agentRun).toBeUndefined();
    expect(movedResult.terminalScopes).toEqual([]);
    expect(movedResult.mentionRoot).toBeUndefined();
    await rename(movedPath, linked);

    // 5. Deleted linked worktree fails closed everywhere (never falling back to `repo`).
    await rm(linked, { recursive: true, force: true });
    const deletedResult = await resolveEverySurface();
    expect(deletedResult.shared).toBeUndefined();
    expect(deletedResult.fileRoot).toBeUndefined();
    expect(deletedResult.canvasRoot).toBeUndefined();
    expect(deletedResult.agentRun).toBeUndefined();
    expect(deletedResult.terminalScopes).toEqual([]);
    expect(deletedResult.mentionRoot).toBeUndefined();

    // 6. Unrelated Git repo created at the same path still fails closed because git worktree list no longer links it.
    await git("init", "-q", "-b", "feat/linked", linked);
    await writeFile(join(linked, "README.md"), "unrelated\n");
    await git("-C", linked, "add", "README.md");
    await git("-C", linked, "commit", "-q", "-m", "unrelated");
    await git("-C", repo, "worktree", "prune");
    const unrelatedResult = await resolveEverySurface();
    expect(unrelatedResult.shared).toBeUndefined();
    expect(unrelatedResult.fileRoot).toBeUndefined();
    expect(unrelatedResult.canvasRoot).toBeUndefined();
    expect(unrelatedResult.agentRun).toBeUndefined();
    expect(unrelatedResult.terminalScopes).toEqual([]);
    expect(unrelatedResult.mentionRoot).toBeUndefined();
  });
});

describe("imported linked-worktree thread lifecycle and never-managed isolation", () => {
  it("leaves a user-created linked worktree an import started on out of worktree cleanup, archive reclamation, and removal", async () => {
    const { root, dataDir, repo, addWorktree } = await createGitFixture();
    const linked = await addWorktree(join(root, "user-wt"), "-b", "feat/linked");
    const ports = createManagedWorktreeNodePorts();
    const observed = await ports.repository.observe(repo, signal);
    expect(observed.status).toBe("available");
    if (observed.status !== "available") return;

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          const project = makeCodeProject(projectId, repo);
          const otherProject = makeCodeProject(otherProjectId, repo);
          const projectsMap = new Map<string, Project>([
            [String(projectId), project],
            [String(otherProjectId), otherProject],
          ]);

          const externalLinkedWorktrees = new ExternalLinkedWorktreeStore({
            dataDirectory: dataDir,
            clock: () => now,
          });
          const managedWorktreeReceipts = new ManagedWorktreeReceiptStore({
            dataDirectory: dataDir,
            clock: () => now,
          });

          const roots = createExistingWorktreeCodeFileRootAuthority({
            projects: {
              bootstrap: async () =>
                ({
                  active: [...projectsMap.values()].map((p) => ({
                    id: p.id,
                    type: p.type,
                    binding: p.type === "code" ? p.binding : undefined,
                  })),
                  archived: [],
                }) as never,
            },
            readProject: (id) => projectsMap.get(String(id)),
            repository: ports.repository,
            externalLinkedWorktrees,
            statIdentity: async (path) => {
              const s = lstatSync(path, { bigint: true });
              return { device: s.dev.toString(10), inode: s.ino.toString(10) };
            },
          });

          const persistencePort = {
            journal: persistence.journal,
            readRoutesForThreadId: (id: string) => persistence.readRoutesForThreadId(id),
            readThreadWithCheckout: (id: ThreadId) => persistence.readThreadWithCheckout(id),
            readThreadsWithCheckout: () => persistence.readThreadsWithCheckout(),
            readCodeCheckout: (id: CodeCheckoutIdentity["id"]) => persistence.readCodeCheckout(id),
            readCodeCheckoutAggregateVersion: (id: CodeCheckoutIdentity["id"]) =>
              persistence.readCodeCheckoutAggregateVersion(id),
            readProject: (id: Project["id"]) => projectsMap.get(String(id)),
            readProviderInstance: () =>
              ({
                id: providerInstanceId,
                driverKind: "claude",
                enabled: true,
              }) as never,
            readCheckoutSettings: () => undefined,
            readCheckoutThreadView: (id: ThreadId) => persistence.readCheckoutThreadView(id),
            readCodeReviews: () => [],
            readCodeReviewFindings: () => [],
            readCodeEvidence: () => undefined,
            readCheckoutRuntimeWorks: () => [],
            readCheckoutThreadActivity: () => undefined,
            readCheckoutThreadFollowUp: () => undefined,
          };

          const discover = (
            input: { readonly projectRoot: string; readonly expectedRepositoryId?: string },
            s: AbortSignal,
          ) =>
            discoverExternalLinkedWorktrees(
              {
                projectRoot: input.projectRoot,
                ...(input.expectedRepositoryId === undefined
                  ? {}
                  : { expectedRepositoryId: input.expectedRepositoryId }),
                repository: ports.repository,
              },
              s,
            );

          let uuidCounter = 1;
          const checkoutThreadService = new CheckoutThreadService({
            persistence: persistencePort as never,
            access: {
              canAccessProject: async () => true,
              canBrowseProject: () => true,
            },
            checkouts: {
              observe: async () => ({
                project: {
                  id: projectId,
                  bindingRevisionId,
                  canonicalRoot: repo,
                  executionPolicy: "approval-gated",
                },
                checkout: decodeCodeCheckoutIdentity({
                  id: deriveExistingWorktreeCheckoutId({
                    projectId,
                    bindingRevisionId,
                    repositoryId: observed.repositoryId,
                    canonicalRoot: repo,
                  }),
                  repositoryId: observed.repositoryId,
                  kind: "existing-worktree",
                  availability: "available",
                  head: { kind: "branch", name: "main", oid: observed.checkout.head },
                  observedAt: now,
                }),
              }),
            } as never,
            roots,
            files: {} as never,
            content: {} as never,
            workingDirectories: {} as never,
            onWorkingDirectoryChanged: async () => undefined,
            externalLinkedWorktrees,
            discoverExternalLinkedWorktrees: discover,
            isProviderModelAllowed: () => true,
            uuid: () => `77777777-7777-4777-8777-${String(uuidCounter++).padStart(12, "0")}`,
            clock: () => now,
          });

          const created = yield* Effect.promise(() =>
            checkoutThreadService.startImportedLinkedWorktreeThread(windowId, {
              projectId,
              title: "Fix bug in linked worktree",
              model: { providerInstanceId, modelId },
              linkedWorktreePath: linked,
            }),
          );

          const createdCheckout = persistence.readCodeCheckout(created.checkoutId);
          expect(createdCheckout?.kind).toBe("existing-worktree");
          expect(createdCheckout?.availability).toBe("available");
          expect(created.executionPolicy).toBe("approval-gated");

          // 1. ZERO managed worktree receipts written!
          expect(existsSync(join(dataDir, "managed-worktree-receipts"))).toBe(false);
          expect(
            yield* Effect.promise(() => managedWorktreeReceipts.importedWorktreePaths()),
          ).toEqual(new Set());
          expect(
            yield* Effect.promise(() =>
              octantOwnedWorktreePaths({
                receipts: managedWorktreeReceipts,
                readThreadsWithCheckout: () => persistence.readThreadsWithCheckout(),
                readCodeCheckout: (id) => persistence.readCodeCheckout(id),
              }),
            ),
          ).toEqual(new Set());

          // 2. `continueImportedThread` ignores external linked-worktree threads completely.
          expect(
            yield* Effect.promise(() =>
              checkoutThreadService.continueImportedThread(windowId, created.id),
            ),
          ).toEqual({
            status: "own",
          });

          // 3. Rebind, move-to-project, and move-to-worktree all refuse external linked-worktree threads.
          const rebindResult = yield* Effect.promise(() =>
            checkoutThreadService.execute(windowId, {
              kind: THREAD_COMMAND.checkout.rebindCheckout,
              threadId: created.id,
              expectedVersion: created.version,
            }),
          );
          expect(rebindResult).toMatchObject({
            kind: "thread-checkout-rebind",
            outcome: { status: "refused", reason: "managed-worktree" },
          });

          yield* Effect.promise(() =>
            expect(
              checkoutThreadService.execute(windowId, {
                kind: THREAD_COMMAND.checkout.move,
                threadId: created.id,
                expectedVersion: created.version,
                projectId: otherProjectId,
              }),
            ).rejects.toBeInstanceOf(CheckoutThreadServiceError),
          );

          const moveToWorktreeResult = yield* Effect.promise(() =>
            checkoutThreadService.execute(windowId, {
              kind: THREAD_COMMAND.checkout.moveToWorktree,
              threadId: created.id,
              expectedVersion: created.version,
            }),
          );
          expect(moveToWorktreeResult).toMatchObject({
            kind: "thread-moved-to-worktree",
            outcome: { status: "refused", reason: "already-own-worktree" },
          });

          // 4. Archive the thread and prove archivedWorktrees, cleanedUpWorktrees, and WorktreeReclaimSweep completely ignore it!
          yield* Effect.promise(() =>
            checkoutThreadService.execute(windowId, {
              kind: THREAD_COMMAND.checkout.changeLifecycle,
              threadId: created.id,
              expectedVersion: created.version,
              lifecycle: "archived",
            }),
          );

          const cleanupSpy = vi.fn(async () => ({ status: "cleaned-up" as const }));
          const reclaimSpy = vi.fn(async () => ({ status: "reclaimed" as const }));
          const restoreSpy = vi.fn(async () => ({ status: "restored" as const }));
          const abandonSpy = vi.fn(async () => ({ status: "abandoned" as const }));

          const archivedWorktrees = createArchivedWorktrees({
            readThreadsWithCheckout: () => persistence.readThreadsWithCheckout(),
            readThreadWithCheckout: (id) => persistence.readThreadWithCheckout(id),
            readCodeCheckout: (id) => persistence.readCodeCheckout(id),
            loadReceipt: (id) => managedWorktreeReceipts.load(id),
            cleanup: cleanupSpy as never,
            turnInProgress: () => false,
          });
          expect(yield* Effect.promise(() => archivedWorktrees.list())).toEqual([]);
          expect(yield* Effect.promise(() => archivedWorktrees.remove(created.id))).toMatchObject({
            kind: "archived-worktree-refused",
            reason: "not-found",
          });
          yield* Effect.promise(() => archivedWorktrees.reclaimOnArchive(created.id));
          expect(cleanupSpy).not.toHaveBeenCalled();

          const cleanedUpWorktrees = createCleanedUpWorktrees({
            readThreadsWithCheckout: () => persistence.readThreadsWithCheckout(),
            readThreadWithCheckout: (id) => persistence.readThreadWithCheckout(id),
            readCodeCheckout: (id) => persistence.readCodeCheckout(id),
            loadReceipt: (id) => managedWorktreeReceipts.load(id),
            restore: restoreSpy as never,
            abandon: abandonSpy as never,
          });
          expect(yield* Effect.promise(() => cleanedUpWorktrees.list())).toEqual([]);
          expect(yield* Effect.promise(() => cleanedUpWorktrees.restore(created.id))).toMatchObject(
            {
              kind: "cleaned-up-worktree-refused",
              reason: "not-cleaned-up",
            },
          );
          expect(restoreSpy).not.toHaveBeenCalled();

          const sweep = new WorktreeReclaimSweep({
            cleanup: () => ({ inactivityDays: 1, whenMerged: true }),
            hasAnyCleanup: () => true,
            threads: () => persistence.readThreadsWithCheckout(),
            readCheckout: (id) => persistence.readCodeCheckout(id),
            loadReceipt: (id) => managedWorktreeReceipts.load(id),
            lastActivityAt: () => 0,
            threadHasWork: () => false,
            reclaim: reclaimSpy as never,
            abandon: abandonSpy as never,
          });
          const summary = yield* Effect.promise(() => sweep.pass());
          expect(summary).toEqual({ reclaimed: [], abandoned: [], skipped: [] });
          expect(reclaimSpy).not.toHaveBeenCalled();
          expect(abandonSpy).not.toHaveBeenCalled();

          // The user's linked worktree folder is completely untouched on disk.
          expect(existsSync(join(linked, "README.md"))).toBe(true);
        }).pipe(Effect.provide(makePersistenceLive({ dataDirectory: join(root, "persistence") }))),
      ),
    );
  });
});
