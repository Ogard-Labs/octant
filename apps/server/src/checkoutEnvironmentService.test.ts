import { mkdtemp, realpath, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeCodeCheckoutId,
  decodeCodeCheckoutIdentity,
  decodeThreadId,
  decodeProjectId,
  decodeWindowId,
  MAX_ENVIRONMENT_CHANGED_FILES,
  type ProjectBootstrap,
} from "@octant/contracts";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { plainFolderCheckoutIdentity } from "./checkout/codeCheckoutRootResolver";
import { CheckoutEnvironmentService } from "./checkoutEnvironmentService";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000801");
const checkoutProjectId = decodeProjectId("00000000-0000-4000-8000-000000000802");
const memoryProjectId = decodeProjectId("00000000-0000-4000-8000-000000000803");
const archivedCodeProjectId = decodeProjectId("00000000-0000-4000-8000-000000000804");
const missingProjectId = decodeProjectId("00000000-0000-4000-8000-000000000805");
const checkoutThreadId = decodeThreadId("00000000-0000-4000-8000-000000000806");
const codeCheckoutId = decodeCodeCheckoutId("00000000-0000-4000-8000-000000000807");
const observedAt = "2026-07-16T10:00:00.000Z";

describe("CheckoutEnvironmentService", () => {
  it("observes Git only for an active checkout Project selected from authenticated bootstrap", async () => {
    const controller = new AbortController();
    const git = {
      observe: vi.fn().mockResolvedValue({
        status: "ready",
        repositoryRoot: "/repo",
        worktreeRoot: "/repo/.agent-worktrees/issue-52",
        branch: { kind: "named", name: "feature/issue-52" },
        changes: "dirty",
      }),
    };
    const service = serviceFixture(git);

    await expect(
      (
        service.observe as unknown as (
          authenticatedWindowId: typeof windowId,
          projectId: typeof checkoutProjectId,
          signal: AbortSignal,
        ) => ReturnType<typeof service.observe>
      )(windowId, checkoutProjectId, controller.signal),
    ).resolves.toMatchObject({
      status: "ready",
      projectId: checkoutProjectId,
      projectName: "Octant",
      repositoryRoot: "/repo",
      worktreeRoot: "/repo/.agent-worktrees/issue-52",
      branch: { kind: "named", name: "feature/issue-52" },
      changes: "dirty",
      observedAt,
    });
    expect(git.observe).toHaveBeenCalledWith("/repo/.agent-worktrees/issue-52");
  });

  it("rejects Chat, archived Code, and missing Projects before observing Git", async () => {
    const git = { observe: vi.fn() };
    const service = serviceFixture(git);

    await expect(service.observe(windowId, memoryProjectId)).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    await expect(service.observe(windowId, archivedCodeProjectId)).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    await expect(service.observe(windowId, missingProjectId)).rejects.toMatchObject({
      failure: { category: "not-found" },
    });
    expect(git.observe).not.toHaveBeenCalled();
  });

  it.each([
    ["unavailable", "Git is not initialized or the Project root is unavailable."],
    ["failed", "Octant could not inspect Git state."],
  ] as const)("normalizes %s results without exposing raw Git details", async (status, reason) => {
    const rawPath = "/Users/private/repository";
    const rawError = `fatal: unsafe repository at ${rawPath}`;
    const git = {
      observe: vi.fn().mockResolvedValue({ status, rawPath, stderr: rawError }),
    };
    const service = serviceFixture(git);

    const result = await service.observe(windowId, checkoutProjectId);

    expect(result).toEqual({
      status,
      projectId: checkoutProjectId,
      projectName: "Octant",
      observedAt,
      reason,
    });
    if (result.status === "ready") throw new Error(`Expected ${status} observation.`);
    expect(result.reason).not.toContain(rawPath);
    expect(result.reason).not.toContain(rawError);
  });

  it("observes the checkout selected by an authorized checkout thread", async () => {
    const controller = new AbortController();
    const git = {
      observe: vi.fn().mockResolvedValue({
        status: "ready",
        repositoryRoot: "/repo",
        worktreeRoot: "/repo/.octant-worktrees/issue-204",
        branch: { kind: "named", name: "feature/issue-204" },
        changes: "dirty",
      }),
    };
    const service = serviceFixture(git, {
      readThread: vi.fn(() => ({
        id: checkoutThreadId,
        projectId: checkoutProjectId,
        checkoutId: codeCheckoutId,
      })),
      readCheckout: vi.fn(() => ({
        id: codeCheckoutId,
        kind: "managed-worktree",
        availability: "available",
      })),
      resolveCheckoutRoot: vi.fn().mockResolvedValue("/repo/.octant-worktrees/issue-204"),
    });

    await expect(
      service.observeThread(windowId, checkoutProjectId, checkoutThreadId, controller.signal),
    ).resolves.toMatchObject({
      status: "ready",
      projectId: checkoutProjectId,
      threadId: checkoutThreadId,
      checkoutId: codeCheckoutId,
      worktreeRoot: "/repo/.octant-worktrees/issue-204",
    });
    expect(git.observe).toHaveBeenCalledWith("/repo/.octant-worktrees/issue-204");
  });

  it("verifies a plain folder on every read without asking Git for checkout facts", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-environment-"));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    const canonicalRoot = await realpath(root);
    const bindingRevisionId = "30000000-0000-4000-8000-000000000052";
    const { checkoutId, repositoryId } = plainFolderCheckoutIdentity({
      projectId: checkoutProjectId,
      bindingRevisionId,
      canonicalRoot,
    });
    const checkout = decodeCodeCheckoutIdentity({
      id: checkoutId,
      repositoryId,
      kind: "plain-folder",
      availability: "available",
      head: { kind: "none" },
      observedAt,
    });
    const git = { observe: vi.fn(), commitsBehind: vi.fn() };
    const service = new CheckoutEnvironmentService({
      projects: { bootstrap: async () => bootstrapFixture(canonicalRoot) },
      git,
      clock: () => observedAt,
      threadSource: {
        readThread: vi.fn().mockReturnValue({
          id: checkoutThreadId,
          projectId: checkoutProjectId,
          bindingRevisionId,
          repositoryId,
          checkoutId,
          version: 7,
        }),
        readCheckout: () => checkout,
        resolveCheckoutRoot: () => realpath(root).catch(() => undefined),
      },
    });

    const result = await service.observeThreadChanges(
      windowId,
      checkoutProjectId,
      checkoutThreadId,
    );
    expect(result).toEqual({
      observation: {
        projectId: checkoutProjectId,
        projectName: "Octant",
        threadId: checkoutThreadId,
        checkoutId,
        workingDirectory: ".",
        threadVersion: 7,
        observedAt,
        status: "unavailable",
        verifiedPlainFolder: true,
        reason: "This thread uses a folder without a Git checkout.",
      },
    });
    await rmdir(root);
    await expect(
      service.observeThread(windowId, checkoutProjectId, checkoutThreadId),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(git.observe).not.toHaveBeenCalled();
    expect(git.commitsBehind).not.toHaveBeenCalled();
  });

  it("counts commits behind the thread's delivery remote and names a paused background fetch", async () => {
    const git = {
      observe: vi.fn().mockResolvedValue({
        status: "ready",
        repositoryRoot: "/repo",
        worktreeRoot: "/repo",
        branch: { kind: "named", name: "feature/issue-204" },
        changes: "clean",
      }),
      commitsBehind: vi.fn().mockResolvedValue(4),
    };
    const service = new CheckoutEnvironmentService({
      projects: { bootstrap: vi.fn().mockResolvedValue(bootstrapFixture()) },
      git: git as never,
      clock: () => observedAt,
      backgroundFetchStopped: () => "timeout",
      threadSource: {
        readThread: vi.fn(() => ({
          id: checkoutThreadId,
          projectId: checkoutProjectId,
          checkoutId: codeCheckoutId,
          deliveryTarget: { remoteName: "upstream" },
        })),
        readCheckout: vi.fn(() => ({
          id: codeCheckoutId,
          kind: "managed-worktree",
          availability: "available",
        })),
        resolveCheckoutRoot: vi.fn().mockResolvedValue("/repo"),
      } as never,
    });

    await expect(
      service.observeThread(windowId, checkoutProjectId, checkoutThreadId),
    ).resolves.toMatchObject({ commitsBehind: 4, backgroundFetchStopped: "timeout" });
    expect(git.commitsBehind).toHaveBeenCalledWith(
      "/repo",
      "upstream",
      "feature/issue-204",
      undefined,
    );
  });

  it("names the first of the uncommitted files in a thread's reading and keeps the rest on the host", async () => {
    const files = Array.from({ length: 20 }, (_, index) => ({
      path: `src/file-${String(index).padStart(2, "0")}.ts`,
      change: "modified" as const,
      insertions: index + 1,
      deletions: 0,
    }));
    const changed = [
      { path: "assets/logo.png", change: "modified", insertions: 0, deletions: 0, binary: true },
      ...files,
    ];
    const git = {
      observe: vi.fn().mockResolvedValue({
        status: "ready",
        repositoryRoot: "/repo",
        worktreeRoot: "/repo",
        branch: { kind: "named", name: "feature/issue-204" },
        changes: "dirty",
        changedFileCount: changed.length,
        changedFiles: { files: changed, total: changed.length, truncated: false },
      }),
    };
    const service = new CheckoutEnvironmentService({
      projects: { bootstrap: vi.fn().mockResolvedValue(bootstrapFixture()) },
      git: git as never,
      clock: () => observedAt,
      threadSource: {
        readThread: vi.fn(() => ({
          id: checkoutThreadId,
          projectId: checkoutProjectId,
          checkoutId: codeCheckoutId,
        })),
        readCheckout: vi.fn(() => ({
          id: codeCheckoutId,
          kind: "managed-worktree",
          availability: "available",
        })),
        resolveCheckoutRoot: vi.fn().mockResolvedValue("/repo"),
      } as never,
    });

    const observation = await service.observeThread(windowId, checkoutProjectId, checkoutThreadId);
    if (observation.status !== "ready") throw new Error("The checkout was not read.");
    expect(observation.changedFileCount).toBe(21);
    expect(observation.changedFiles).toHaveLength(MAX_ENVIRONMENT_CHANGED_FILES);
    // A binary file has no lines to count, so none are claimed.
    expect(observation.changedFiles?.slice(0, 2)).toEqual([
      { path: "assets/logo.png", change: "modified" },
      { path: "src/file-00.ts", change: "modified", insertions: 1, deletions: 0 },
    ]);
    // A Project's own reading has the count alone.
    await expect(service.observe(windowId, checkoutProjectId)).resolves.not.toHaveProperty(
      "changedFiles",
    );
  });

  it("adds up what the thread's branch changes against its delivery base, new files included", async () => {
    const git = {
      observe: vi.fn().mockResolvedValue({
        status: "ready",
        repositoryRoot: "/repo",
        worktreeRoot: "/repo",
        branch: { kind: "named", name: "feature/issue-204" },
        changes: "dirty",
        insertions: 6,
        deletions: 0,
        changedFileCount: 1,
        newFiles: { count: 1, lines: 6 },
      }),
      branchChanges: vi.fn().mockResolvedValue({
        baseRef: "upstream/main",
        insertions: 362,
        deletions: 234,
        changedFileCount: 11,
      }),
    };
    const service = new CheckoutEnvironmentService({
      projects: { bootstrap: vi.fn().mockResolvedValue(bootstrapFixture()) },
      git: git as never,
      clock: () => observedAt,
      threadSource: {
        readThread: vi.fn(() => ({
          id: checkoutThreadId,
          projectId: checkoutProjectId,
          checkoutId: codeCheckoutId,
          deliveryTarget: { remoteName: "upstream", proposedBaseBranch: "main" },
        })),
        readCheckout: vi.fn(() => ({
          id: codeCheckoutId,
          kind: "managed-worktree",
          availability: "available",
        })),
        resolveCheckoutRoot: vi.fn().mockResolvedValue("/repo"),
      } as never,
    });

    const observed = await service.observeThread(windowId, checkoutProjectId, checkoutThreadId);
    expect(observed).toMatchObject({
      branchChanges: {
        baseRef: "upstream/main",
        insertions: 368,
        deletions: 234,
        changedFileCount: 12,
      },
      insertions: 6,
    });
    expect(observed).not.toHaveProperty("newFiles");
    // A second reader shares the first one's count, and a fresh read asks again.
    await service.observeThread(windowId, checkoutProjectId, checkoutThreadId);
    expect(git.branchChanges).toHaveBeenCalledTimes(1);
    await service.observeThread(windowId, checkoutProjectId, checkoutThreadId, undefined, true);
    expect(git.branchChanges).toHaveBeenCalledTimes(2);

    git.branchChanges.mockResolvedValue(undefined);
    await expect(
      service.observeThread(windowId, checkoutProjectId, checkoutThreadId, undefined, true),
    ).resolves.not.toHaveProperty("branchChanges");
  });

  it("coalesces simultaneous clients and reuses the recent Git observation", async () => {
    const pending = deferred<{
      readonly status: "ready";
      readonly repositoryRoot: string;
      readonly worktreeRoot: string;
      readonly branch: { readonly kind: "named"; readonly name: string };
      readonly changes: "clean";
    }>();
    const git = { observe: vi.fn(() => pending.promise) };
    const threadSource = {
      readThread: vi.fn(() => ({
        id: checkoutThreadId,
        projectId: checkoutProjectId,
        checkoutId: codeCheckoutId,
      })),
      readCheckout: vi.fn(() => ({
        id: codeCheckoutId,
        kind: "managed-worktree",
        availability: "available",
      })),
      resolveCheckoutRoot: vi.fn().mockResolvedValue("/repo/shared"),
    };
    const service = serviceFixture(git, threadSource);

    const first = service.observeThread(windowId, checkoutProjectId, checkoutThreadId);
    const second = service.observeThread(windowId, checkoutProjectId, checkoutThreadId);
    await vi.waitFor(() => expect(git.observe).toHaveBeenCalledOnce());
    pending.resolve({
      status: "ready",
      repositoryRoot: "/repo",
      worktreeRoot: "/repo/shared",
      branch: { kind: "named", name: "feature/shared" },
      changes: "clean",
    });
    await Promise.all([first, second]);
    await service.observeThread(windowId, checkoutProjectId, checkoutThreadId);
    expect(git.observe).toHaveBeenCalledOnce();
  });

  it("keeps a slow Git observation coalesced after the completed-result TTL would have elapsed", async () => {
    let now = 0;
    const pending = deferred<{
      readonly status: "ready";
      readonly repositoryRoot: string;
      readonly worktreeRoot: string;
      readonly branch: { readonly kind: "named"; readonly name: string };
      readonly changes: "clean";
    }>();
    const git = { observe: vi.fn(() => pending.promise) };
    const threadSource = {
      readThread: vi.fn(() => ({
        id: checkoutThreadId,
        projectId: checkoutProjectId,
        checkoutId: codeCheckoutId,
      })),
      readCheckout: vi.fn(() => ({
        id: codeCheckoutId,
        kind: "managed-worktree",
        availability: "available",
      })),
      resolveCheckoutRoot: vi.fn().mockResolvedValue("/repo/slow"),
    };
    const service = serviceFixture(git, threadSource, { cacheMs: 5, now: () => now });

    const first = service.observeThread(windowId, checkoutProjectId, checkoutThreadId);
    await vi.waitFor(() => expect(git.observe).toHaveBeenCalledOnce());
    now = 10;
    const second = service.observeThread(windowId, checkoutProjectId, checkoutThreadId);
    expect(git.observe).toHaveBeenCalledOnce();
    pending.resolve({
      status: "ready",
      repositoryRoot: "/repo",
      worktreeRoot: "/repo/slow",
      branch: { kind: "named", name: "feature/slow" },
      changes: "clean",
    });

    await Promise.all([first, second]);
    expect(git.observe).toHaveBeenCalledOnce();
  });

  it("does not let one canceled caller poison a shared Git observation", async () => {
    const pending = deferred<{
      readonly status: "ready";
      readonly repositoryRoot: string;
      readonly worktreeRoot: string;
      readonly branch: { readonly kind: "named"; readonly name: string };
      readonly changes: "clean";
    }>();
    const git = {
      observe: vi.fn((_root: string, signal?: AbortSignal) => {
        signal?.addEventListener(
          "abort",
          () => pending.reject(new Error("first caller canceled")),
          { once: true },
        );
        return pending.promise;
      }),
    };
    const threadSource = {
      readThread: vi.fn(() => ({
        id: checkoutThreadId,
        projectId: checkoutProjectId,
        checkoutId: codeCheckoutId,
      })),
      readCheckout: vi.fn(() => ({
        id: codeCheckoutId,
        kind: "managed-worktree",
        availability: "available",
      })),
      resolveCheckoutRoot: vi.fn().mockResolvedValue("/repo/shared"),
    };
    const service = serviceFixture(git, threadSource);
    const firstController = new AbortController();
    const secondController = new AbortController();

    const first = service.observeThread(
      windowId,
      checkoutProjectId,
      checkoutThreadId,
      firstController.signal,
    );
    const firstOutcome = first.catch(() => undefined);
    const second = service.observeThread(
      windowId,
      checkoutProjectId,
      checkoutThreadId,
      secondController.signal,
    );
    await vi.waitFor(() => expect(git.observe).toHaveBeenCalledOnce());
    firstController.abort();
    pending.resolve({
      status: "ready",
      repositoryRoot: "/repo",
      worktreeRoot: "/repo/shared",
      branch: { kind: "named", name: "feature/shared" },
      changes: "clean",
    });

    await expect(second).resolves.toMatchObject({ status: "ready" });
    await firstOutcome;
  });

  it("evicts old roots from the bounded Git observation cache", async () => {
    const git = {
      observe: vi.fn(async (root: string) => ({
        status: "ready" as const,
        repositoryRoot: "/repo",
        worktreeRoot: root,
        branch: { kind: "named" as const, name: "feature/cache" },
        changes: "clean" as const,
      })),
    };
    const threadSource = {
      readThread: vi.fn(() => ({
        id: checkoutThreadId,
        projectId: checkoutProjectId,
        checkoutId: codeCheckoutId,
      })),
      readCheckout: vi.fn(() => ({
        id: codeCheckoutId,
        kind: "managed-worktree",
        availability: "available",
      })),
      resolveCheckoutRoot: vi
        .fn()
        .mockResolvedValueOnce("/repo/one")
        .mockResolvedValueOnce("/repo/two")
        .mockResolvedValueOnce("/repo/one"),
    };
    const service = serviceFixture(git, threadSource, { maxCachedRoots: 1 });

    await service.observeThread(windowId, checkoutProjectId, checkoutThreadId);
    await service.observeThread(windowId, checkoutProjectId, checkoutThreadId);
    await service.observeThread(windowId, checkoutProjectId, checkoutThreadId);

    expect(git.observe).toHaveBeenCalledTimes(3);
  });

  it("bypasses a recent Git observation for an explicit refresh", async () => {
    const git = {
      observe: vi.fn().mockResolvedValue({
        status: "ready",
        repositoryRoot: "/repo",
        worktreeRoot: "/repo/shared",
        branch: { kind: "named", name: "feature/shared" },
        changes: "clean",
      }),
    };
    const service = serviceFixture(git, {
      readThread: vi.fn(() => ({
        id: checkoutThreadId,
        projectId: checkoutProjectId,
        checkoutId: codeCheckoutId,
      })),
      readCheckout: vi.fn(() => ({
        id: codeCheckoutId,
        kind: "managed-worktree",
        availability: "available",
      })),
      resolveCheckoutRoot: vi.fn().mockResolvedValue("/repo/shared"),
    });

    await service.observeThread(windowId, checkoutProjectId, checkoutThreadId);
    await service.observeThread(windowId, checkoutProjectId, checkoutThreadId, undefined, true);

    expect(git.observe).toHaveBeenCalledTimes(2);
  });

  it("fails closed when a thread checkout cannot be resolved", async () => {
    const git = { observe: vi.fn() };
    const service = serviceFixture(git, {
      readThread: vi.fn(() => ({
        id: checkoutThreadId,
        projectId: checkoutProjectId,
        checkoutId: codeCheckoutId,
      })),
      readCheckout: vi.fn(() => ({
        id: codeCheckoutId,
        kind: "managed-worktree",
        availability: "available",
      })),
      resolveCheckoutRoot: vi.fn().mockResolvedValue(undefined),
    });

    await expect(
      service.observeThread(windowId, checkoutProjectId, checkoutThreadId),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(git.observe).not.toHaveBeenCalled();
  });
});

function serviceFixture(
  git: { observe: ReturnType<typeof vi.fn> },
  threadSource?: {
    readonly readThread: ReturnType<typeof vi.fn>;
    readonly readCheckout: ReturnType<typeof vi.fn>;
    readonly resolveCheckoutRoot: ReturnType<typeof vi.fn>;
  },
  cache?: {
    readonly cacheMs?: number;
    readonly maxCachedRoots?: number;
    readonly now?: () => number;
  },
) {
  return new CheckoutEnvironmentService({
    projects: { bootstrap: vi.fn().mockResolvedValue(bootstrapFixture()) },
    git: git as never,
    clock: () => observedAt,
    ...(threadSource === undefined ? {} : { threadSource: threadSource as never }),
    ...(cache?.maxCachedRoots === undefined ? {} : { maxCachedRoots: cache.maxCachedRoots }),
    ...(cache?.cacheMs === undefined ? {} : { cacheMs: cache.cacheMs }),
    ...(cache?.now === undefined ? {} : { now: cache.now }),
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function bootstrapFixture(canonicalRoot = "/repo/.agent-worktrees/issue-52"): ProjectBootstrap {
  const common = {
    pinned: false,
    rank: "0/1" as never,
    version: 1 as never,
    createdAt: observedAt as never,
    updatedAt: observedAt as never,
  };
  return {
    active: [
      {
        ...common,
        id: checkoutProjectId,
        type: "code",
        name: "Octant",
        lifecycle: "active",
        binding: { canonicalRoot },
        bindingRevisionId: "30000000-0000-4000-8000-000000000052" as never,
        codeAccessPersistence: "current-session",
      },
      {
        ...common,
        id: memoryProjectId,
        type: "chat",
        name: "Chat",
        lifecycle: "active",
      },
    ],
    archived: [
      {
        ...common,
        id: archivedCodeProjectId,
        type: "code",
        name: "Archived Code",
        lifecycle: "archived",
        binding: { canonicalRoot: "/repo/archived" },
        bindingRevisionId: "30000000-0000-4000-8000-000000000053" as never,
        codeAccessPersistence: "current-session",
      },
    ],
    availability: [],
    memory: [],
  };
}
