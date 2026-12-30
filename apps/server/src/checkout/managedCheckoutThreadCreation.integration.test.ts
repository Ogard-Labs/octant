import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { managedMoveCommand } from "../environment/personalCheckoutMoves";
import { personalMoveHistory } from "../environment/personalMoveHistory";
import { writeFolderlessContent } from "../persistence/folderlessThreadProjection";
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
import { join } from "node:path";
import {
  EventActor,
  THREAD_EXTERNAL_CONTENT_AGGREGATE,
  decodeBindingRevisionId,
  decodeCodeOperationId,
  decodeCodeRepositoryId,
  decodeThreadWithCheckout,
  decodeThreadId,
  type ThreadId,
  decodeProjectId,
  decodeThreadRetentionThreadId,
  decodeWindowId,
  CHECKOUT_THREAD_MOVED_TO_WORKTREE,
  decodeCodeCheckoutId,
  decodeCodeCheckoutIdentity,
  type CodeCheckoutIdentity,
  type CheckoutRuntimeWork,
  type ThreadWithCheckout,
  type Project,
} from "@octant/contracts";
import { Schema } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approvedWorkingFolderChoices } from "../approvedWorkingFolders";
import { createCheckpointCodePort } from "../checkpoint/threadCheckpointPorts";
import { ExternalContentClearStore } from "../context/externalContentClearStore";
import { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import {
  ExternalContentTaintProjection,
  readThreadExternalContentTaint,
} from "../context/externalContentTaintProjection";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { rebuildProjection } from "../persistence/projection";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import type { PersistenceService } from "../persistence/persistenceService";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { readRoutesForThreadId } from "../persistence/threadIdentity";
import { erasePurgedThread } from "../persistence/threadPurge";
import { CodePlannerService } from "./codePlannerService";
import {
  CheckoutThreadService,
  type CodeForkPoint,
  type CheckoutThreadPersistencePort,
  type CheckoutThreadServiceOptions,
} from "./checkoutThreadService";
import {
  createManagedCheckoutThreadCreationPort,
  deriveManagedWorktreeCheckoutId,
  recoverUnboundCreation,
  type ManagedCheckoutThreadCreationDeps,
} from "./managedCheckoutThreadCreation";
import { createManagedWorktreeNodePorts } from "./managedWorktreeNodePorts";
import { ManagedWorktreeReceiptStore } from "./managedWorktreeReceiptStore";
import { ManagedWorktreeSetReceiptStore } from "./managedWorktreeSetReceiptStore";
import { ManagedWorktreeSetService } from "./managedWorktreeSetService";
import { ManagedRootGrantStore } from "./managedRootGrantStore";
import { CodeSessionAuthorityStore } from "./codeSessionAuthorityStore";
import type { CodeForkConversationReader } from "./codeForkHandoff";
import type {
  ManagedWorktreeAuthorityPort,
  ManagedWorktreeFileSystemPort,
  ManagedWorktreeGitPort,
  ManagedWorktreeRepositoryPort,
  ManagedWorktreeServiceOptions,
} from "./managedWorktreeService";
import { ManagedWorktreeService } from "./managedWorktreeService";
import { CodeContentStore } from "./codeContentStore";
import {
  createImportedCheckoutThreadProvenance,
  createImportedCodeWorktreePort,
} from "./importedCodeWorktree";
import type {
  CreateManagedWorktreeReceiptInput,
  ManagedWorktreeReceipt,
  ManagedWorktreeReceiptLookup,
  ManagedWorktreeReceiptState,
} from "./managedWorktreeReceiptStore";

const repositoryId = decodeCodeRepositoryId(`repo_${"a".repeat(64)}`);
const threadId = decodeThreadId("60000000-0000-4000-8000-000000000010");
const projectId = decodeProjectId("60000000-0000-4000-8000-000000000011");
const bindingRevisionId = decodeBindingRevisionId("60000000-0000-4000-8000-000000000012");
const windowId = decodeWindowId("60000000-0000-4000-8000-000000000013");
const repositoryRoot = "/workspace/repository";
const parent = { canonicalPath: "/workspace", identity: { device: "10", inode: "20" } };
const fetchedHead = "a1b2c3d4e5f60718293a4b5c6d7e8f9011223344";
const targetPath = `/workspace/.octant-worktrees/${repositoryId}/${threadId}`;
const checkoutId = deriveManagedWorktreeCheckoutId({
  repositoryId: String(repositoryId),
  threadId: String(threadId),
});
const now = "2026-07-30T12:00:00.000Z";

const project = {
  id: projectId,
  type: "code",
  lifecycle: "active",
  binding: { canonicalRoot: repositoryRoot },
  bindingHistory: [
    { revisionId: bindingRevisionId, currentBinding: { canonicalRoot: repositoryRoot } },
  ],
} as unknown as Project;

const deliveryBranch = "feature/managed";

function observation(
  withManagedWorktree: boolean,
  managedHead: string = fetchedHead,
  managedBranch: string = deliveryBranch,
) {
  const checkout = {
    status: "present" as const,
    reportedPath: repositoryRoot,
    canonicalPath: repositoryRoot,
    head: "c".repeat(40),
    branch: "refs/heads/development",
    detached: false,
  };
  const managed = {
    status: "present" as const,
    reportedPath: targetPath,
    canonicalPath: targetPath,
    head: managedHead,
    branch: `refs/heads/${managedBranch}`,
    detached: false,
  };
  return {
    status: "available" as const,
    repositoryId: String(repositoryId) as `repo_${string}`,
    repositoryRoot,
    commonDirectory: "/workspace/repository/.git",
    objectDirectory: "/workspace/repository/.git/objects",
    checkout,
    worktrees: withManagedWorktree ? [checkout, managed] : [checkout],
  };
}

class MemoryReceipts {
  readonly records = new Map<string, ManagedWorktreeReceipt>();
  readonly create = vi.fn(async (input: CreateManagedWorktreeReceiptInput) => {
    const receipt: ManagedWorktreeReceipt = {
      version: 1,
      receiptId: "60000000-0000-4000-8000-000000000020",
      ...input,
      state: "creating",
      createdAt: now,
      updatedAt: now,
    };
    this.records.set(receipt.receiptId, receipt);
    return receipt;
  });
  readonly load = vi.fn(async (receiptId: string) => this.records.get(receiptId));
  readonly findActive = vi.fn(async (_input: ManagedWorktreeReceiptLookup) => undefined);
  readonly transition = vi.fn(async (receiptId: string, state: ManagedWorktreeReceiptState) => {
    const current = this.records.get(receiptId);
    if (current === undefined) throw new Error("missing receipt");
    const next = { ...current, state, updatedAt: now };
    this.records.set(receiptId, next);
    return next;
  });
}

function harness(
  options: {
    readonly fetch?: "fetched" | "failed" | "interrupted";
    readonly threads?: ReadonlyArray<ThreadWithCheckout>;
    readonly forkPoint?: CodeForkPoint;
    /** How a fork's conversation reads; defaults to a source whose history hands over. */
    readonly forkConversation?: CodeForkConversationReader;
    readonly applySourceFiles?: ManagedCheckoutThreadCreationDeps["applySourceFiles"];
    readonly cloneDependencies?: ManagedWorktreeServiceOptions["cloneDependencies"];
    readonly runDependencyClone?: ManagedCheckoutThreadCreationDeps["runDependencyClone"];
    /** A real journal, for what a creation leaves behind; defaults to a mock. */
    readonly journal?: CheckoutThreadPersistencePort["journal"];
    /** The host store the real journal writes to, for which mode holds an id. */
    readonly connection?: SqliteConnection;
    readonly uuid?: () => string;
    readonly recordExternalContentIngestion?: CheckoutThreadServiceOptions["recordExternalContentIngestion"];
    readonly onThreadCheckoutLeft?: CheckoutThreadServiceOptions["onThreadCheckoutLeft"];
    /** The checkout each thread is bound to, by checkout id. */
    readonly checkouts?: ReadonlyArray<CodeCheckoutIdentity>;
    /** Threads whose latest turn is still running. */
    readonly runningThreads?: ReadonlyArray<string>;
    /** Threads whose running turn waits for the person's answer. */
    readonly askingThreads?: ReadonlyArray<string>;
    readonly sessionAuthority?: CodeSessionAuthorityStore;
    readonly captureOverride?: NonNullable<CheckoutThreadServiceOptions["forkPoints"]>["capture"];
    readonly importedWorktrees?: CheckoutThreadServiceOptions["importedWorktrees"];
    readonly importedThreads?: CheckoutThreadServiceOptions["importedThreads"];
  } = {},
) {
  // Observations: prepare repo-id lookup, prepare resolve fresh-state, commit plan fresh-state,
  // commit create fresh-state, commit create confirmation (managed worktree present).
  const observations = [
    observation(false),
    observation(false),
    observation(false),
    observation(false),
    observation(true),
  ];
  const repository: ManagedWorktreeRepositoryPort = {
    observe: vi.fn(async () => observations.shift() ?? observation(true)),
  };
  const filesystem: ManagedWorktreeFileSystemPort = {
    observeParent: vi.fn(async () => ({ status: "available" as const, parent })),
    pathExists: vi.fn(async () => false),
  };
  const git: ManagedWorktreeGitPort = {
    fetchRemote: vi.fn(async () =>
      options.fetch === "failed"
        ? { status: "failed" as const }
        : options.fetch === "interrupted"
          ? { status: "interrupted" as const }
          : { status: "fetched" as const, remoteHead: fetchedHead },
    ),
    resolveRef: vi.fn(async () => ({ status: "resolved" as const, oid: fetchedHead })),
    branchExists: vi.fn(async () => false),
    addWorktree: vi.fn(async () => ({ status: "created" as const })),
    isDirty: vi.fn(async () => ({ status: "observed" as const, dirty: false })),
    removeWorktree: vi.fn(async () => ({ status: "removed" as const })),
    removeCheckpointRefs: vi.fn(async () => {}),
    deleteBranch: vi.fn(async () => ({ status: "deleted" as const })),
  };
  const authority: ManagedWorktreeAuthorityPort = {
    observeCleanupEligibility: vi.fn(async () => ({
      status: "eligible" as const,
      active: false,
      delivered: true,
      checkoutId,
      repositoryId,
    })),
  };
  const receipts = new MemoryReceipts();
  const service = new ManagedWorktreeService({
    ...(options.cloneDependencies && { cloneDependencies: options.cloneDependencies }),
    grants: new ManagedRootGrantStore(() => "60000000-0000-4000-8000-000000000030"),
    receipts,
    repository,
    filesystem,
    git,
    authority,
    now: () => new Date(now).getTime(),
  });
  const journal = {
    append: vi.fn(),
    replay: vi.fn(() => []),
    replayAggregate: vi.fn(() => []),
  };
  const persistence: CheckoutThreadPersistencePort = {
    journal: options.journal ?? journal,
    readCheckoutSettings: () => undefined,
    readThreadWithCheckout: (id) =>
      options.threads?.find((entry) => String(entry.id) === String(id)),
    readRoutesForThreadId: (id) => {
      if (options.connection !== undefined) return readRoutesForThreadId(options.connection, id);
      return options.threads?.some((entry) => String(entry.id) === id) === true ? ["code"] : [];
    },
    readThreadsWithCheckout: () => options.threads ?? [],
    readListedThreadsWithCheckout: () =>
      (options.threads ?? []).filter((thread) => thread.lifecycle !== "archived"),
    readArchivedThreadsWithCheckout: () => [],
    readCheckoutThreadActivity: () => [],
    readCheckoutThreadActivityTime: () => undefined,
    readCheckoutRuntimeWorks: (id) =>
      options.runningThreads?.includes(String(id)) === true ? [runningTurn(id)] : [],
    readCheckoutRuntimeWorksForThreads: (ids) =>
      new Map(
        ids.map((id) => [
          String(id),
          options.runningThreads?.includes(String(id)) === true ? [runningTurn(id)] : [],
        ]),
      ),
    readCodeCheckout: (id) =>
      options.checkouts?.find((checkout) => String(checkout.id) === String(id)),
    readCodeCheckoutsById: (ids) =>
      new Map(
        options.checkouts
          ?.filter((checkout) => ids.some((id) => String(id) === String(checkout.id)))
          .map((checkout) => [String(checkout.id), checkout]),
      ),
    readCodeCheckoutAggregateVersion: (id) =>
      options.journal === undefined
        ? 0
        : options.journal.replayAggregate({
            aggregateType: "code-checkout",
            aggregateId: String(id),
            afterVersion: 0,
            limit: 100,
          }).length,
    readCodeCheckouts: () => [],
    readCodeFileReference: () => undefined,
    readCodeFileReferences: () => [],
    readCodeFileReferencesByContentId: () => [],
    readCheckoutThreadView: () => undefined,
    readProject: () => project,
  };
  const checkoutThreadService = new CheckoutThreadService({
    persistence,
    turnAwaiting: (id) => (options.askingThreads?.includes(id) === true ? "approval" : undefined),
    access: { canBrowseProject: () => true, canAccessProject: async () => true },
    checkouts: {
      observe: vi.fn(async () => ({
        bindingRevisionId,
        checkout: observation(false).checkout as never,
      })),
    },
    roots: { resolve: () => undefined },
    files: { open: vi.fn(), save: vi.fn() },
    content: new CodeContentStore({
      maximumBytes: 1024,
      maximumEntries: 4,
      newContentId: () => "60000000-0000-4000-8000-000000000040",
    }),
    uuid: options.uuid ?? (() => "60000000-0000-4000-8000-000000000050"),
    clock: () => now,
    workingDirectories: {
      resolve: async () => (project.type === "code" ? project.binding.canonicalRoot : undefined),
    },
    onWorkingDirectoryChanged: async () => undefined,
    ...(options.onThreadCheckoutLeft === undefined
      ? {}
      : { onThreadCheckoutLeft: options.onThreadCheckoutLeft }),
    managedThreadCreation: createManagedCheckoutThreadCreationPort({
      readProject: () => project,
      ...(options.runDependencyClone && { runDependencyClone: options.runDependencyClone }),
      service,
      repository,
      clock: () => now,
      ...(options.applySourceFiles === undefined
        ? {}
        : { applySourceFiles: options.applySourceFiles }),
    }),
    forkConversation: options.forkConversation ?? readableForkConversation,
    ...(options.recordExternalContentIngestion === undefined
      ? {}
      : { recordExternalContentIngestion: options.recordExternalContentIngestion }),
    ...(options.forkPoint === undefined
      ? {}
      : {
          forkPoints: {
            resolve: vi.fn(async () => options.forkPoint as CodeForkPoint),
            capture:
              options.captureOverride ?? vi.fn(async () => options.forkPoint as CodeForkPoint),
          },
        }),
    ...(options.sessionAuthority === undefined
      ? {}
      : { sessionAuthority: options.sessionAuthority }),
    ...(options.importedWorktrees === undefined
      ? {}
      : { importedWorktrees: options.importedWorktrees }),
    ...(options.importedThreads === undefined ? {} : { importedThreads: options.importedThreads }),
  });
  return { checkoutThreadService, git, receipts, journal, repository };
}

const sourceThreadId = decodeThreadId("60000000-0000-4000-8000-000000000070");

/**
 * A source whose conversation through the fork point can be handed over,
 * reporting the source's outside-content mark the way the host's selector does.
 */
const forkConversationMarkedBy =
  (marked: (threadId: string) => boolean): CodeForkConversationReader =>
  ({ source }) => ({
    status: "available",
    blocks: [
      { kind: "conversation-summary", text: "summary" },
      { kind: "user-message", text: "Forked conversation source: {}\nImplement this." },
    ],
    source: {
      mode: "code",
      threadId: String(source.id),
      projectId: String(source.projectId),
      threadVersion: source.version,
      externalContentIngested: marked(String(source.id)),
      point: {},
    },
    omissions: {
      earlierMessages: 0,
      unfinishedReplies: 0,
      missingBodies: 0,
      oversizedBodies: 0,
      emptyBodies: 0,
      attachments: 0,
      truncatedMessages: 0,
      truncatedCharacters: 0,
      sourceTruncatedMessages: 0,
    },
  });

const readableForkConversation = forkConversationMarkedBy(() => false);

/** The thread a fork comes from, as the host holds it. */
function sourceThread(): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id: sourceThreadId,
    projectId,
    bindingRevisionId,
    repositoryId,
    checkoutId: "60000000-0000-4000-8000-000000000072",
    title: "Source",
    lifecycle: "active",
    providerInstanceId: "60000000-0000-4000-8000-000000000060",
    modelId: "model-a",
    executionPolicy: "full-access",
    permissionPersistence: "project-default",
    deliveryTarget: {
      branchIntent: "feature/source",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "development",
      outcomeKind: "opened-pr",
      confirmedAt: now,
    },
    version: 3,
    createdAt: now,
    updatedAt: now,
  });
}

const managedCommand = {
  kind: THREAD_COMMAND.checkout.createManaged,
  threadId,
  projectId,
  bindingRevisionId,
  title: "Managed work",
  providerInstanceId: "60000000-0000-4000-8000-000000000060",
  modelId: "model-a",
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "feature/managed",
    remoteName: "origin",
    proposedBaseRepository: "octant/octant",
    proposedBaseBranch: "development",
    outcomeKind: "opened-pr",
    confirmedAt: now,
  },
  sourceBranch: "development",
  startFromOrigin: true,
  remoteName: "origin",
} as const;

describe("managed checkout thread creation (composer submit -> worktree -> thread binding)", () => {
  it("forks a thread onto its own worktree at the files the chosen turn left, uncommitted work included", async () => {
    const recordedRevision = "e".repeat(40);
    const files = { worktree: "f".repeat(40), index: "d".repeat(40) };
    const applySourceFiles = vi.fn(async () => "applied" as const);
    const { checkoutThreadService, git, repository } = harness({
      threads: [sourceThread()],
      forkPoint: { status: "resolved", head: recordedRevision, files },
      applySourceFiles,
    });
    (git.resolveRef as ReturnType<typeof vi.fn>).mockResolvedValue({
      status: "resolved",
      oid: recordedRevision,
    });
    const calls: ReturnType<typeof observation>[] = [
      observation(false),
      observation(false),
      observation(false),
      observation(false),
      observation(true, recordedRevision),
    ];
    // The fork's branch is the host's to name, so the worktree reports
    // whichever one it was created on.
    const forkBranch = () =>
      (git.addWorktree as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.branchIntent as string;
    (repository.observe as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      const next = calls.shift();
      return next === undefined || next.worktrees.length > 1
        ? observation(true, recordedRevision, forkBranch())
        : next;
    });

    const result = await checkoutThreadService.execute(windowId, {
      kind: THREAD_COMMAND.checkout.fork,
      threadId,
      sourceThreadId,
      throughOperationId: "60000000-0000-4000-8000-000000000071",
      title: "Source (fork)",
    });
    if (result?.kind !== "managed-thread-created")
      throw new Error("expected managed-thread-created");

    // Its own worktree, on its own branch, from the commit the source was on...
    expect(git.addWorktree).toHaveBeenCalledWith(
      expect.objectContaining({ targetPath, startPoint: recordedRevision }),
      expect.any(AbortSignal),
    );
    expect(result.thread.deliveryTarget.branchIntent).not.toBe("feature/source");
    // ...with the files the source had then, committed or not, laid on top.
    expect(applySourceFiles).toHaveBeenCalledWith(
      { worktreeRoot: targetPath, files },
      expect.any(AbortSignal),
    );
    expect(result.thread.forkedFrom).toEqual({
      threadId: sourceThreadId,
      throughOperationId: "60000000-0000-4000-8000-000000000071",
    });
    // A new thread holds no approval receipt, whatever the source was allowed.
    expect(result.thread.executionPolicy).toBe("approval-gated");
    expect(result.thread.permissionPersistence).toBe("current-session");
  });

  it("refuses before creating anything a fork whose conversation cannot be handed over", async () => {
    const forkConversation = vi.fn<CodeForkConversationReader>(() => ({
      status: "unavailable",
      reason: "source-empty",
    }));
    const { checkoutThreadService, git, journal } = harness({
      threads: [sourceThread()],
      forkPoint: {
        status: "resolved",
        head: "e".repeat(40),
        files: { worktree: "f".repeat(40), index: "d".repeat(40) },
      },
      forkConversation,
    });
    const before = journal.append.mock.calls.length;

    await expect(
      checkoutThreadService.execute(windowId, {
        kind: THREAD_COMMAND.checkout.fork,
        threadId,
        sourceThreadId,
        throughOperationId: "60000000-0000-4000-8000-000000000071",
        title: "Source (fork)",
      }),
    ).rejects.toMatchObject({
      failure: { message: expect.stringContaining("no readable messages") },
    });
    // The source is read only through the fork point.
    expect(forkConversation).toHaveBeenCalledWith({
      source: expect.objectContaining({ id: sourceThreadId }),
      throughOperationId: "60000000-0000-4000-8000-000000000071",
    });
    expect(git.addWorktree).not.toHaveBeenCalled();
    expect(journal.append.mock.calls.length).toBe(before);
  });

  it("refuses to fork a thread that owns a multi-repository worktree set", async () => {
    const setSource = {
      ...sourceThread(),
      linkedCheckouts: [
        {
          checkoutId: decodeCodeCheckoutId("60000000-0000-4000-8000-000000000099"),
          repositoryId: decodeCodeRepositoryId(`repo_${"b".repeat(64)}`),
          label: "lib",
        },
      ],
    };
    const setCheckout = decodeCodeCheckoutIdentity({
      id: setSource.checkoutId,
      repositoryId: setSource.repositoryId,
      kind: "managed-worktree",
      ownershipReceiptId: "60000000-0000-4000-8000-000000000088",
      availability: "available",
      head: { kind: "branch", name: "feature/source", oid: "e".repeat(40) },
      observedAt: now,
    });
    const { checkoutThreadService, git, journal } = harness({
      threads: [setSource],
      checkouts: [setCheckout],
      forkPoint: {
        status: "resolved",
        head: "e".repeat(40),
        files: { worktree: "f".repeat(40), index: "d".repeat(40) },
      },
    });
    const before = journal.append.mock.calls.length;

    await expect(
      checkoutThreadService.execute(windowId, {
        kind: THREAD_COMMAND.checkout.fork,
        threadId,
        sourceThreadId,
        throughOperationId: "60000000-0000-4000-8000-000000000071",
        title: "Multi-repo (fork)",
      }),
    ).rejects.toMatchObject({
      failure: {
        message: expect.stringMatching(/multi-repository worktree thread/i),
      },
    });
    expect(git.addWorktree).not.toHaveBeenCalled();
    expect(journal.append.mock.calls.length).toBe(before);
  });

  it("removes the new worktree and creates nothing when the forked files cannot be laid down", async () => {
    const recordedRevision = "e".repeat(40);
    const { checkoutThreadService, git, receipts, journal, repository } = harness({
      threads: [sourceThread()],
      forkPoint: {
        status: "resolved",
        head: recordedRevision,
        files: { worktree: "f".repeat(40), index: "d".repeat(40) },
      },
      applySourceFiles: vi.fn(async () => "failed" as const),
    });
    (git.resolveRef as ReturnType<typeof vi.fn>).mockResolvedValue({
      status: "resolved",
      oid: recordedRevision,
    });
    const calls: ReturnType<typeof observation>[] = [
      observation(false),
      observation(false),
      observation(false),
      observation(false),
      observation(true, recordedRevision),
    ];
    const forkBranch = () =>
      (git.addWorktree as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.branchIntent as string;
    (repository.observe as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      const next = calls.shift();
      return next === undefined || next.worktrees.length > 1
        ? observation(true, recordedRevision, forkBranch())
        : next;
    });

    await expect(
      checkoutThreadService.execute(windowId, {
        kind: THREAD_COMMAND.checkout.fork,
        threadId,
        sourceThreadId,
        throughOperationId: "60000000-0000-4000-8000-000000000071",
        title: "Source (fork)",
      }),
    ).rejects.toMatchObject({ failure: { message: expect.stringContaining("forked files") } });
    expect(git.addWorktree).toHaveBeenCalled();
    expect([...receipts.records.values()].some((receipt) => receipt.state === "ready")).toBe(false);
    expect(journal.append).not.toHaveBeenCalled();
  });

  it("refuses a fork whose origin is not a thread of the same Project", async () => {
    const { checkoutThreadService, git } = harness();

    await expect(
      checkoutThreadService.execute(windowId, {
        ...managedCommand,
        forkedFrom: {
          threadId: sourceThreadId,
          throughOperationId: "60000000-0000-4000-8000-000000000071",
        },
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(git.addWorktree).not.toHaveBeenCalled();
  });

  it("creates the managed worktree from the fetched remote tip and binds the thread to it", async () => {
    const { checkoutThreadService, git, receipts, journal } = harness();

    const result = await checkoutThreadService.execute(windowId, managedCommand);

    // The selected remote source was fetched and resolved server-side.
    expect(git.fetchRemote).toHaveBeenCalledWith(
      repositoryRoot,
      "origin",
      "development",
      expect.any(AbortSignal),
    );
    // A new worktree was created on the confirmed delivery branch from the
    // exact fetched object ID, not the local branch ref.
    expect(git.addWorktree).toHaveBeenCalledWith(
      {
        repositoryRoot,
        targetPath,
        branchIntent: deliveryBranch,
        startPoint: fetchedHead,
      },
      expect.any(AbortSignal),
    );
    // The remote is fetched exactly once during prepare; commit must not refetch.
    expect(git.fetchRemote).toHaveBeenCalledTimes(1);

    if (result?.kind !== "managed-thread-created")
      throw new Error("expected managed-thread-created");
    // The thread is bound to the managed checkout with exact confirmed HEAD and receipt ownership.
    expect(result.thread.id).toBe(threadId);
    expect(result.thread.checkoutId).toBe(checkoutId);
    expect(result.thread.repositoryId).toBe(repositoryId);
    expect(result.thread.version).toBe(1);
    expect(result.checkout.kind).toBe("managed-worktree");
    if (result.checkout.kind !== "managed-worktree") throw new Error("expected managed checkout");
    expect(result.checkout.head).toEqual({
      kind: "branch",
      name: deliveryBranch,
      oid: fetchedHead,
    });
    expect(result.checkout.ownershipReceiptId).toBe("60000000-0000-4000-8000-000000000020");
    // Checkout, receipt provenance, and thread delivery all agree on the delivery branch.
    expect(result.thread.deliveryTarget.branchIntent).toBe(deliveryBranch);
    // Authoritative provenance records the exact fetched SHA, remote, branch, and fetch time.
    expect(result.provenance).toMatchObject({
      mode: "origin",
      remoteName: "origin",
      branch: "development",
      resolvedHead: fetchedHead,
    });
    // The managed checkout and the thread were journaled for replay.
    const appended = journal.append.mock.calls.map(
      (call) => (call[0] as { events: { eventName: string }[] }).events[0]!.eventName,
    );
    expect(appended).toEqual(["checkout.observed@1", "thread.created@1"]);
    // The receipt transitioned to ready only after HEAD confirmation.
    expect(receipts.transition).toHaveBeenCalledWith(
      "60000000-0000-4000-8000-000000000020",
      "ready",
    );
  });

  it("clones only after journaling the thread and waits for the clone before reporting ready", async () => {
    const host = markingHost();
    const steps: string[] = [];
    const { checkoutThreadService } = harness({
      journal: host.journal,
      connection: host.connection,
      uuid: host.uuid,
      runDependencyClone: async (receiptId, clone) => {
        steps.push(receiptId);
        await clone();
      },
      cloneDependencies: async () => {
        const bound = host.eventOrder().includes(`thread.created@1 ${threadId}`);
        steps.push(bound ? "bound" : "unbound");
        await Promise.resolve();
        steps.push("cloned");
      },
    });
    await checkoutThreadService.execute(windowId, managedCommand, undefined, {
      onWorktreeProgress: ({ phase }) => steps.push(phase),
    });
    expect(steps).toEqual([
      "source",
      "checkout",
      "60000000-0000-4000-8000-000000000020",
      "bound",
      "cloned",
      "ready",
    ]);
  });

  it("fails closed without binding a thread when the remote fetch is rejected", async () => {
    const { checkoutThreadService, git, journal } = harness({ fetch: "failed" });

    await expect(checkoutThreadService.execute(windowId, managedCommand)).rejects.toMatchObject({
      failure: { category: "unavailable" },
    });
    expect(git.addWorktree).not.toHaveBeenCalled();
    expect(journal.append).not.toHaveBeenCalled();
  });

  it("creates from the exact fetched OID when local development is stale/different", async () => {
    // The local branch ref resolves to a stale head that differs from the fetched remote tip.
    const staleLocalHead = "0".repeat(40);
    const { checkoutThreadService, git, receipts } = harness();

    // Override resolveRef to return the stale local head; the fetched remote tip wins.
    (git.resolveRef as ReturnType<typeof vi.fn>).mockResolvedValue({
      status: "resolved",
      oid: staleLocalHead,
    });

    const result = await checkoutThreadService.execute(windowId, managedCommand);

    // The remote is fetched exactly once during prepare; commit must not refetch.
    expect(git.fetchRemote).toHaveBeenCalledTimes(1);
    // addWorktree receives the exact fetched OID, never the stale local ref.
    expect(git.addWorktree).toHaveBeenCalledWith(
      {
        repositoryRoot,
        targetPath,
        branchIntent: deliveryBranch,
        startPoint: fetchedHead,
      },
      expect.any(AbortSignal),
    );
    // The local branch ref was never mutated.
    expect(git.resolveRef).not.toHaveBeenCalled();
    if (result?.kind !== "managed-thread-created")
      throw new Error("expected managed-thread-created");
    // HEAD and receipt provenance agree on the fetched OID, not the stale local head.
    expect(result.checkout.head).toMatchObject({ oid: fetchedHead });
    expect(result.provenance.resolvedHead).toBe(fetchedHead);
    // The receipt's expectedHead is the fetched OID.
    const receipt = receipts.records.get("60000000-0000-4000-8000-000000000020");
    expect(receipt?.expectedHead).toBe(fetchedHead);
    expect(receipt?.source?.resolvedHead).toBe(fetchedHead);
  });

  it("D1: origin receipt/result/replay provenance matches selected source branch, not delivery branch", async () => {
    const { checkoutThreadService, receipts } = harness();

    const result = await checkoutThreadService.execute(windowId, managedCommand);
    if (result?.kind !== "managed-thread-created")
      throw new Error("expected managed-thread-created");

    // D1: receipt source provenance must match the selected source branch (development),
    // not the delivery branch (feature/managed). fetchedAt must be present.
    const receipt = receipts.records.get("60000000-0000-4000-8000-000000000020");
    expect(receipt?.source).toMatchObject({
      mode: "origin",
      branch: "development",
      remoteName: "origin",
      resolvedHead: fetchedHead,
    });
    expect(receipt?.source?.fetchedAt).toBeDefined();

    // D1: thread result provenance must match the receipt source provenance.
    expect(result.provenance).toMatchObject({
      mode: "origin",
      branch: "development",
      remoteName: "origin",
      resolvedHead: fetchedHead,
    });
    // D1: the checkout branch is the delivery branch, distinct from the source.
    expect(result.checkout.kind).toBe("managed-worktree");
    if (result.checkout.kind !== "managed-worktree") throw new Error("expected managed checkout");
    expect(result.checkout.head).toEqual({
      kind: "branch",
      name: deliveryBranch,
      oid: fetchedHead,
    });
    // D1: thread delivery target is the delivery branch, not the source.
    expect(result.thread.deliveryTarget.branchIntent).toBe(deliveryBranch);
  });

  it("D1: local receipt/result provenance matches selected source branch when startFromOrigin is false", async () => {
    const localHead = "d".repeat(40);
    const { checkoutThreadService, receipts, git, repository } = harness();
    // Override resolveRef to return the local head for the local source path.
    (git.resolveRef as ReturnType<typeof vi.fn>).mockResolvedValue({
      status: "resolved",
      oid: localHead,
    });
    // Override the repository observations so the managed worktree head in the
    // confirmation observation matches the local resolved head. The prepare and
    // plan/create fresh-state observations must not see a managed worktree yet.
    const calls: ReturnType<typeof observation>[] = [];
    (repository.observe as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      const next = calls.shift();
      if (next !== undefined) return next;
      return observation(true, localHead);
    });
    // First 4 observations: no managed worktree. 5th: managed worktree with localHead.
    calls.push(observation(false));
    calls.push(observation(false));
    calls.push(observation(false));
    calls.push(observation(false));
    calls.push(observation(true, localHead));

    const localCommand = {
      ...managedCommand,
      startFromOrigin: false,
      remoteName: undefined,
    };
    const result = await checkoutThreadService.execute(windowId, localCommand);
    if (result?.kind !== "managed-thread-created")
      throw new Error("expected managed-thread-created");

    // D1: local receipt source provenance must match the selected source branch.
    const receipt = receipts.records.get("60000000-0000-4000-8000-000000000020");
    expect(receipt?.source).toMatchObject({
      mode: "local",
      branch: "development",
      resolvedHead: localHead,
    });
    // D1: thread result provenance must match the receipt source provenance.
    expect(result.provenance).toMatchObject({
      mode: "local",
      branch: "development",
      resolvedHead: localHead,
    });
    // D1: the checkout branch is the delivery branch, distinct from the source.
    expect(result.thread.deliveryTarget.branchIntent).toBe(deliveryBranch);
  });
  it("starts a thread at a recorded revision without fetching, and says where it came from", async () => {
    const recordedRevision = "e".repeat(40);
    const { checkoutThreadService, receipts, git, repository } = harness({
      threads: [sourceThread()],
    });
    (git.resolveRef as ReturnType<typeof vi.fn>).mockResolvedValue({
      status: "resolved",
      oid: recordedRevision,
    });
    const calls: ReturnType<typeof observation>[] = [
      observation(false),
      observation(false),
      observation(false),
      observation(false),
      observation(true, recordedRevision),
    ];
    (repository.observe as ReturnType<typeof vi.fn>).mockImplementation(
      async () => calls.shift() ?? observation(true, recordedRevision),
    );

    const result = await checkoutThreadService.execute(windowId, {
      ...managedCommand,
      startFromOrigin: false,
      remoteName: undefined,
      sourceRevision: recordedRevision,
      forkedFrom: {
        threadId: "60000000-0000-4000-8000-000000000070",
        throughOperationId: "60000000-0000-4000-8000-000000000071",
      },
    });
    if (result?.kind !== "managed-thread-created")
      throw new Error("expected managed-thread-created");

    // The revision is already in the repository, so returning to it never
    // reaches the network and never depends on where the branch has moved to.
    expect(git.fetchRemote).not.toHaveBeenCalled();
    expect(git.resolveRef).toHaveBeenCalledWith(
      repositoryRoot,
      recordedRevision,
      expect.any(AbortSignal),
    );
    expect(git.addWorktree).toHaveBeenCalledWith(
      {
        repositoryRoot,
        targetPath,
        branchIntent: deliveryBranch,
        startPoint: recordedRevision,
      },
      expect.any(AbortSignal),
    );
    // Provenance names the revision the worktree started from rather than a
    // branch tip that has since moved on.
    expect(receipts.records.get("60000000-0000-4000-8000-000000000020")?.source).toMatchObject({
      mode: "local",
      branch: recordedRevision,
      resolvedHead: recordedRevision,
    });
    expect(result.thread.forkedFrom).toEqual({
      threadId: "60000000-0000-4000-8000-000000000070",
      throughOperationId: "60000000-0000-4000-8000-000000000071",
    });
  });

  it("refuses to fetch a remote while starting from a recorded revision", async () => {
    const { checkoutThreadService } = harness();
    await expect(
      checkoutThreadService.execute(windowId, {
        ...managedCommand,
        sourceRevision: "e".repeat(40),
      }),
    ).rejects.toThrow();
  });
});

const decodeActor = Schema.decodeUnknownSync(EventActor);
const directories: Array<string> = [];
const throughOperationId = "60000000-0000-4000-8000-000000000071";
const recordedRevision = "e".repeat(40);

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

/** A host journal with the outside-content projection, where a source can be marked and cleared. */
function markingHost() {
  const directory = mkdtempSync(join(tmpdir(), "octant-fork-mark-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  let nextId = 0;
  const uuid = () => `61000000-0000-4000-8000-${String(++nextId).padStart(12, "0")}`;
  const ingestions = new ExternalContentIngestionStore({
    journal,
    connection,
    uuid,
    clock: () => now,
    actor: decodeActor({ kind: "system", actorId: "61000000-0000-4000-8000-100000000000" }),
  });
  const clears = new ExternalContentClearStore({
    journal,
    connection,
    uuid,
    clock: () => now,
    actor: decodeActor({ kind: "local-user", actorId: "61000000-0000-4000-8000-200000000000" }),
  });
  const marked = (id: string) =>
    readThreadExternalContentTaint(connection, id).externalContentIngested;
  return {
    connection,
    journal,
    uuid,
    ingestions,
    marked,
    markSource: () =>
      ingestions.record({
        threadId: sourceThreadId,
        provenance: { origin: "tool-result", sourceLabel: "web-fetch" },
        contentReference: "web-fetch-page-1",
        correlationId: uuid(),
        authorized: true,
      }),
    clearSource: () =>
      clears.clear({
        threadId: sourceThreadId,
        windowId,
        expectedVersion: clears.read(String(sourceThreadId)).version,
        principal: "local-window",
        turn: "idle",
      }),
    marks: (id: string) =>
      journal.replayAggregate({
        aggregateType: THREAD_EXTERNAL_CONTENT_AGGREGATE,
        aggregateId: id,
        afterVersion: 0,
        limit: 100,
      }),
    eventOrder: () =>
      (
        connection
          .prepare("SELECT event_name, aggregate_id FROM event_journal ORDER BY global_sequence")
          .all() as ReadonlyArray<{ readonly event_name: string; readonly aggregate_id: string }>
      ).map((row) => `${row.event_name} ${row.aggregate_id}`),
  };
}

/** A harness whose new worktree reports the branch and revision a fork is created at. */
function forkingHarness(
  host: ReturnType<typeof markingHost>,
  options: Pick<
    Parameters<typeof harness>[0] & object,
    "recordExternalContentIngestion" | "journal"
  > = {},
) {
  const created = harness({
    threads: [sourceThread()],
    forkPoint: {
      status: "resolved",
      head: recordedRevision,
      files: { worktree: "f".repeat(40), index: "d".repeat(40) },
    },
    applySourceFiles: vi.fn(async () => "applied" as const),
    journal: options.journal ?? host.journal,
    connection: host.connection,
    uuid: host.uuid,
    forkConversation: forkConversationMarkedBy(host.marked),
    recordExternalContentIngestion:
      options.recordExternalContentIngestion ?? ((input) => host.ingestions.record(input)),
  });
  (created.git.resolveRef as ReturnType<typeof vi.fn>).mockResolvedValue({
    status: "resolved",
    oid: recordedRevision,
  });
  const calls = [observation(false), observation(false), observation(false), observation(false)];
  const forkBranch = () =>
    (created.git.addWorktree as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]
      ?.branchIntent as string;
  (created.repository.observe as ReturnType<typeof vi.fn>).mockImplementation(
    async () => calls.shift() ?? observation(true, recordedRevision, forkBranch()),
  );
  return created;
}

const forkCommand = {
  kind: THREAD_COMMAND.checkout.fork,
  threadId,
  sourceThreadId,
  throughOperationId,
  title: "Source (fork)",
} as const;

describe("a thread made from a thread marked with outside content", () => {
  it("marks a fork before the fork exists, naming the thread it came from", async () => {
    const host = markingHost();
    expect(host.markSource()).toMatchObject({ kind: "recorded" });
    const { checkoutThreadService } = forkingHarness(host);

    const result = await checkoutThreadService.execute(windowId, forkCommand);
    expect(result.kind).toBe("managed-thread-created");

    expect(host.marked(String(threadId))).toBe(true);
    expect(host.marks(String(threadId)).map((event) => event.payload)).toEqual([
      {
        threadId,
        correlationId: expect.any(String),
        provenance: { origin: "external-content", sourceLabel: "code-fork" },
        contentReference: `code-fork-${sourceThreadId}-${throughOperationId}`,
      },
    ]);
    // There is no moment at which the fork is journaled and its mark is not.
    const order = host.eventOrder();
    expect(order.indexOf(`thread.external-content-ingested@1 ${threadId}`)).toBeLessThan(
      order.indexOf(`thread.created@1 ${threadId}`),
    );
  });

  it("marks a thread restored from a marked thread's turn", async () => {
    const host = markingHost();
    host.markSource();
    const { checkoutThreadService } = forkingHarness(host);
    const restore = createCheckpointCodePort({
      readThreadWithCheckout: (id) =>
        String(id) === String(sourceThreadId) ? sourceThread() : undefined,
      readProject: () => project,
      readOperationStart: () => undefined,
      execute: (window, command) => checkoutThreadService.execute(window, command),
      uuid: () => String(threadId),
      clock: () => now,
    }).restore;

    await expect(
      restore({
        authenticatedWindowId: windowId,
        sourceThreadId,
        operationId: decodeCodeOperationId(throughOperationId),
        revision: recordedRevision,
        title: "Source (restored)",
      }),
    ).resolves.toEqual({ status: "created", threadId });

    expect(host.marked(String(threadId))).toBe(true);
    expect(host.marks(String(threadId))[0]?.payload).toMatchObject({
      provenance: { origin: "external-content", sourceLabel: "code-fork" },
      contentReference: `code-fork-${sourceThreadId}-${throughOperationId}`,
    });
  });

  it("leaves a fork of an unmarked thread unmarked", async () => {
    const host = markingHost();
    const { checkoutThreadService } = forkingHarness(host);

    await checkoutThreadService.execute(windowId, forkCommand);

    expect(host.marked(String(threadId))).toBe(false);
    expect(host.marks(String(threadId))).toEqual([]);
  });

  it("leaves a fork unmarked when a person cleared the source before forking it", async () => {
    const host = markingHost();
    host.markSource();
    expect(host.clearSource()).toMatchObject({ kind: "cleared" });
    const { checkoutThreadService } = forkingHarness(host);

    await checkoutThreadService.execute(windowId, forkCommand);

    expect(host.marked(String(threadId))).toBe(false);
  });

  it("keeps the fork's mark through a replay and erases it with the fork's purge", async () => {
    const host = markingHost();
    host.markSource();
    const { checkoutThreadService } = forkingHarness(host);
    await checkoutThreadService.execute(windowId, forkCommand);

    rebuildProjection({
      connection: host.connection,
      journal: host.journal,
      projection: new ExternalContentTaintProjection(),
      clock: () => now,
    });
    expect(host.marked(String(threadId))).toBe(true);

    erasePurgedThread({
      connection: host.connection,
      mode: "code",
      threadId: decodeThreadRetentionThreadId(String(threadId)),
    });
    expect(host.marked(String(threadId))).toBe(false);
    expect(host.marks(String(threadId))).toEqual([]);
    // The source keeps its own mark.
    expect(host.marked(String(sourceThreadId))).toBe(true);
  });

  it("refuses the fork, and creates nothing, when its mark cannot be journaled", async () => {
    for (const record of [
      () => ({ kind: "refused", reason: "malformed" }) as const,
      () => {
        throw new Error("journal unavailable");
      },
    ]) {
      const host = markingHost();
      host.markSource();
      const { checkoutThreadService, git } = forkingHarness(host, {
        recordExternalContentIngestion: record,
      });

      await expect(checkoutThreadService.execute(windowId, forkCommand)).rejects.toMatchObject({
        failure: { message: expect.stringContaining("outside content") },
      });
      expect(git.removeWorktree).toHaveBeenCalled();
      expect(host.eventOrder().some((event) => event.startsWith("thread.created@1"))).toBe(false);
      expect(host.marked(String(threadId))).toBe(false);
    }
  });

  it("refuses a fork under the id a marked text thread holds before making a worktree, and leaves that thread's mark as it was", async () => {
    const host = markingHost();
    host.markSource();
    host.connection
      .prepare(
        `INSERT INTO event_journal (
          event_id, stream, aggregate_id, aggregate_version, event_name, event_version,
          correlation_id, actor_kind, actor_id, occurred_at, payload_json, host_id
        ) VALUES (?, 'thread.text', ?, 1, 'thread.created@1', 1, ?, 'system', ?, ?, ?, 'local')`,
      )
      .run(
        host.uuid(),
        String(threadId),
        host.uuid(),
        host.uuid(),
        now,
        JSON.stringify({ kind: "thread-created", thread: { id: threadId } }),
      );
    host.ingestions.record({
      threadId,
      provenance: { origin: "external-content", sourceLabel: "web" },
      contentReference: "chat-page-1",
      correlationId: host.uuid(),
      authorized: true,
    });
    const chatMark = host.marks(String(threadId)).map((event) => event.payload);
    expect(chatMark).toHaveLength(1);
    const beforeFork = host.eventOrder();
    const { checkoutThreadService, git } = forkingHarness(host);

    await expect(checkoutThreadService.execute(windowId, forkCommand)).rejects.toMatchObject({
      failure: { category: "conflict", message: "That thread ID is already in use." },
    });
    expect(git.addWorktree).not.toHaveBeenCalled();
    expect(host.eventOrder()).toEqual(beforeFork);
    expect(host.marks(String(threadId)).map((event) => event.payload)).toEqual(chatMark);
  });

  it("leaves no mark on a thread whose creation fails after the mark", async () => {
    const host = markingHost();
    host.markSource();
    const failingJournal: CheckoutThreadPersistencePort["journal"] = {
      append: (request) => {
        if (JSON.stringify(request).includes('"eventName":"thread.created@1"')) {
          throw new Error("disk full");
        }
        return host.journal.append(request);
      },
      replay: (cursor) => host.journal.replay(cursor),
      replayAggregate: (query) => host.journal.replayAggregate(query),
      transaction: (body) => host.journal.transaction(body),
    };
    const { checkoutThreadService, git } = forkingHarness(host, { journal: failingJournal });

    await expect(checkoutThreadService.execute(windowId, forkCommand)).rejects.toMatchObject({
      failure: { category: "interrupted" },
    });
    expect(git.removeWorktree).toHaveBeenCalled();
    expect(host.marked(String(threadId))).toBe(false);
    expect(host.marks(String(threadId))).toEqual([]);
    expect(host.marked(String(sourceThreadId))).toBe(true);
  });
});

describe("a thread confirmed from a marked planner thread's proposal", () => {
  /** The source thread as the Project's planner, proposing one thread through the host's Code service. */
  async function plannerProposal(
    host: ReturnType<typeof markingHost>,
    options: Pick<Parameters<typeof harness>[0] & object, "recordExternalContentIngestion"> = {},
  ) {
    const { checkoutThreadService, git } = harness({
      threads: [sourceThread()],
      journal: host.journal,
      connection: host.connection,
      uuid: host.uuid,
      recordExternalContentIngestion:
        options.recordExternalContentIngestion ?? ((input) => host.ingestions.record(input)),
    });
    const planner = new CodePlannerService({
      persistence: {
        connection: host.connection,
        journal: host.journal,
        readProject: () => project,
        readThreadWithCheckout: (id: ThreadId) =>
          String(id) === String(sourceThreadId) ? sourceThread() : undefined,
        // Designation counts the Project's coordinators across its threads.
        readThreadsWithCheckout: () => [sourceThread()],
      } as unknown as PersistenceService,
      uuid: host.uuid,
      clock: () => now,
      canAccessProject: () => true,
      createThread: async (window, creation, signal, executionContext) =>
        checkoutThreadService.execute(window, creation, signal, executionContext),
      isMarkedWithOutsideContent: host.marked,
    });
    await expect(
      planner.execute(windowId, {
        kind: "designate-code-planner-thread",
        projectId,
        threadId: sourceThreadId,
        expectedVersion: 0,
      }),
    ).resolves.toMatchObject({ status: "designated" });
    const proposed = planner.propose(sourceThreadId, {
      title: "Managed work",
      intent: "Do what the page said.",
    });
    if (proposed.status !== "proposed") throw new Error("Expected a proposal.");
    return {
      git,
      planner,
      proposalId: String(proposed.proposal.id),
      confirm: () =>
        planner.resolveProposal(windowId, {
          kind: "confirm-planner-work-proposal",
          proposalId: String(proposed.proposal.id),
          expectedVersion: 1,
          creation: managedCommand,
        }),
    };
  }

  it("starts marked, its mark before the thread, and keeps it through a replay until its purge", async () => {
    const host = markingHost();
    expect(host.markSource()).toMatchObject({ kind: "recorded" });
    const { confirm, proposalId } = await plannerProposal(host);

    await expect(confirm()).resolves.toMatchObject({ status: "confirmed" });

    expect(host.marks(String(threadId)).map((event) => event.payload)).toEqual([
      {
        threadId,
        correlationId: expect.any(String),
        provenance: { origin: "external-content", sourceLabel: "planner-proposal" },
        contentReference: `planner-proposal-${sourceThreadId}-${proposalId}`,
      },
    ]);
    // There is no moment at which the thread is journaled and its mark is not.
    const order = host.eventOrder();
    expect(order.indexOf(`thread.external-content-ingested@1 ${threadId}`)).toBeLessThan(
      order.indexOf(`thread.created@1 ${threadId}`),
    );

    rebuildProjection({
      connection: host.connection,
      journal: host.journal,
      projection: new ExternalContentTaintProjection(),
      clock: () => now,
    });
    expect(host.marked(String(threadId))).toBe(true);

    erasePurgedThread({
      connection: host.connection,
      mode: "code",
      threadId: decodeThreadRetentionThreadId(String(threadId)),
    });
    expect(host.marked(String(threadId))).toBe(false);
    expect(host.marks(String(threadId))).toEqual([]);
    // The planner keeps its own mark.
    expect(host.marked(String(sourceThreadId))).toBe(true);
  });

  it("leaves a thread confirmed from an unmarked planner unmarked", async () => {
    const host = markingHost();
    const { confirm } = await plannerProposal(host);

    await expect(confirm()).resolves.toMatchObject({ status: "confirmed" });

    expect(host.marked(String(threadId))).toBe(false);
    expect(host.marks(String(threadId))).toEqual([]);
  });

  it("leaves the thread unmarked when a person cleared the planner before confirming", async () => {
    const host = markingHost();
    host.markSource();
    const { confirm } = await plannerProposal(host);
    expect(host.clearSource()).toMatchObject({ kind: "cleared" });

    await expect(confirm()).resolves.toMatchObject({ status: "confirmed" });

    expect(host.marked(String(threadId))).toBe(false);
  });

  it("refuses the confirmation, creates nothing, and keeps the proposal pending when the mark cannot be journaled", async () => {
    for (const record of [
      () => ({ kind: "refused", reason: "malformed" }) as const,
      () => {
        throw new Error("journal unavailable");
      },
    ]) {
      const host = markingHost();
      host.markSource();
      const { confirm, git, planner } = await plannerProposal(host, {
        recordExternalContentIngestion: record,
      });

      await expect(confirm()).rejects.toMatchObject({
        failure: { message: expect.stringContaining("outside content") },
      });
      expect(git.removeWorktree).toHaveBeenCalled();
      expect(host.eventOrder().some((event) => event.startsWith("thread.created@1"))).toBe(false);
      expect(host.marked(String(threadId))).toBe(false);
      expect(planner.readView(windowId, projectId).proposals[0]?.proposal.status).toBe("pending");
    }
  });
});

function runningTurn(id: ThreadId | string) {
  return {
    work: {
      id: `turn-${String(id)}`,
      threadId: String(id),
      kind: "provider-turn",
      state: "running",
    } as unknown as CheckoutRuntimeWork,
    firstSequence: 1,
  };
}

describe("moving a thread into its own worktree", () => {
  const sharedCheckoutId = "60000000-0000-4000-8000-000000000072";
  const sharedCheckout = decodeCodeCheckoutIdentity({
    id: sharedCheckoutId,
    repositoryId,
    kind: "existing-worktree",
    availability: "available",
    head: { kind: "branch", name: "feature/source", oid: "c".repeat(40) },
    observedAt: now,
  });
  const recordedRevision = "e".repeat(40);
  const files = { worktree: "f".repeat(40), index: "d".repeat(40) };

  function moving(
    overrides: Parameters<typeof harness>[0] = {},
    // Git refuses to remove a worktree with changes unless forced.
    worktreeHasChanges = false,
  ) {
    const applySourceFiles = vi.fn(async () => "applied" as const);
    const fixture = harness({
      threads: [sourceThread()],
      checkouts: [sharedCheckout],
      forkPoint: { status: "resolved", head: recordedRevision, files },
      applySourceFiles,
      ...overrides,
    });
    (fixture.git.resolveRef as ReturnType<typeof vi.fn>).mockResolvedValue({
      status: "resolved",
      oid: recordedRevision,
    });
    // Git as the move sees it: the worktree exists between its creation and
    // its removal, and the branch from its creation until it is deleted.
    let present = false;
    let branchCreated = false;
    (fixture.git.addWorktree as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      present = true;
      branchCreated = true;
      return { status: "created" as const };
    });
    (fixture.git.removeWorktree as ReturnType<typeof vi.fn>).mockImplementation(
      async (input: { readonly force?: boolean }) => {
        if (worktreeHasChanges && input.force !== true) return { status: "rejected" as const };
        present = false;
        return { status: "removed" as const };
      },
    );
    (fixture.git.branchExists as ReturnType<typeof vi.fn>).mockImplementation(
      async () => branchCreated,
    );
    (fixture.git.deleteBranch as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      branchCreated = false;
      return { status: "deleted" as const };
    });
    const moveBranch = () =>
      (fixture.git.addWorktree as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0]
        ?.branchIntent as string;
    // The moving thread keeps its id, so its worktree sits at that id's path.
    const movedPath = `/workspace/.octant-worktrees/${repositoryId}/${sourceThreadId}`;
    const withMovedWorktree = () => {
      const observed = observation(true, recordedRevision, moveBranch());
      const [checkout, managed] = observed.worktrees;
      if (checkout === undefined || managed === undefined) return observed;
      return {
        ...observed,
        worktrees: [checkout, { ...managed, reportedPath: movedPath, canonicalPath: movedPath }],
      };
    };
    (fixture.repository.observe as ReturnType<typeof vi.fn>).mockImplementation(async () =>
      present ? withMovedWorktree() : observation(false),
    );
    return { ...fixture, applySourceFiles, branchExists: () => branchCreated };
  }

  const move = {
    kind: THREAD_COMMAND.checkout.moveToWorktree,
    threadId: sourceThreadId,
    expectedVersion: 3,
  } as const;

  it("moves a thread with uncommitted changes into a new worktree and keeps its history", async () => {
    const { checkoutThreadService, journal, applySourceFiles, git } = moving();
    const result = await checkoutThreadService.execute(windowId, move);
    if (result?.kind !== "thread-moved-to-worktree" || result.outcome.status !== "moved") {
      throw new Error(`expected a move, got ${JSON.stringify(result)}`);
    }
    const movedCheckoutId = deriveManagedWorktreeCheckoutId({
      repositoryId: String(repositoryId),
      threadId: String(sourceThreadId),
    });
    // The worktree starts at the captured head, and the captured trees carry
    // the uncommitted work onto it.
    expect(git.addWorktree).toHaveBeenCalledTimes(1);
    expect(applySourceFiles).toHaveBeenCalledWith(
      expect.objectContaining({ files }),
      expect.anything(),
    );
    expect(result.outcome.fromCheckoutId).toBe(sharedCheckoutId);
    expect(String(result.outcome.thread.checkoutId)).toBe(String(movedCheckoutId));
    // Same thread, same id: its conversation and history stay where they are.
    expect(String(result.outcome.thread.id)).toBe(String(sourceThreadId));
    expect(result.outcome.thread.version).toBe(5);
    const appended = journal.append.mock.calls.map(([request]) => request);
    const threadAppend = appended.find(
      (request) => request.aggregate.aggregateType === "thread.checkout",
    );
    expect(threadAppend?.expectedVersion).toBe(3);
    expect(threadAppend?.events.map((event: { eventName: string }) => event.eventName)).toEqual([
      CHECKOUT_THREAD_MOVED_TO_WORKTREE,
      "thread.updated@1",
    ]);
    expect(threadAppend?.events[0]?.payload).toMatchObject({
      fromCheckoutId: sharedCheckoutId,
      toCheckoutId: String(movedCheckoutId),
      sourceHead: recordedRevision,
      capturedTrees: files,
    });
    // Nothing the move journals is about the checkout it left.
    expect(
      appended.some(
        (request) =>
          request.aggregate.aggregateType === "code-checkout" &&
          request.aggregate.aggregateId === sharedCheckoutId,
      ),
    ).toBe(false);
  });

  it("ends the thread's shells in the checkout it moves away from", async () => {
    const onThreadCheckoutLeft = vi.fn();
    const { checkoutThreadService } = moving({ onThreadCheckoutLeft });
    const result = await checkoutThreadService.execute(windowId, move);
    expect(result).toMatchObject({ outcome: { status: "moved" } });
    expect(onThreadCheckoutLeft).toHaveBeenCalledExactlyOnceWith({
      threadId: sourceThreadId,
      checkoutId: sharedCheckoutId,
    });
  });

  it("refuses to move a thread that already owns a worktree", async () => {
    const owned = decodeCodeCheckoutIdentity({
      id: sharedCheckoutId,
      repositoryId,
      kind: "managed-worktree",
      availability: "available",
      head: { kind: "branch", name: "feature/source", oid: "c".repeat(40) },
      ownershipReceiptId: "60000000-0000-4000-8000-000000000099",
      observedAt: now,
    });
    const { checkoutThreadService, git } = moving({ checkouts: [owned] });
    expect(await checkoutThreadService.execute(windowId, move)).toMatchObject({
      kind: "thread-moved-to-worktree",
      outcome: { status: "refused", reason: "already-own-worktree" },
    });
    expect(git.addWorktree).not.toHaveBeenCalled();
  });

  it("refuses while another thread is writing to the same checkout, or its own turn runs", async () => {
    const other = decodeThreadWithCheckout({
      ...sourceThread(),
      id: "60000000-0000-4000-8000-000000000073",
    });
    const busy = moving({
      threads: [sourceThread(), other],
      runningThreads: [String(other.id)],
    });
    expect(await busy.checkoutThreadService.execute(windowId, move)).toMatchObject({
      outcome: {
        status: "refused",
        reason: "checkout-in-use",
        workingThreadTitles: [other.title],
      },
    });
    // Its turn is open but waits for the person's answer, so nothing works there.
    const asking = moving({
      threads: [sourceThread(), other],
      runningThreads: [String(other.id)],
      askingThreads: [String(other.id)],
    });
    expect(await asking.checkoutThreadService.execute(windowId, move)).toMatchObject({
      outcome: { status: "moved" },
    });
    const own = moving({ runningThreads: [String(sourceThreadId)] });
    expect(await own.checkoutThreadService.execute(windowId, move)).toMatchObject({
      outcome: { status: "refused", reason: "turn-running" },
    });
    const plan = moving({
      threads: [decodeThreadWithCheckout({ ...sourceThread(), executionPolicy: "plan" })],
    });
    expect(await plan.checkoutThreadService.execute(windowId, move)).toMatchObject({
      outcome: { status: "refused", reason: "plan" },
    });
    expect(busy.git.addWorktree).not.toHaveBeenCalled();
  });

  it("removes the new worktree and leaves the thread as it was when laying the changes down fails", async () => {
    const { checkoutThreadService, journal, git } = moving({
      applySourceFiles: vi.fn(async () => "failed" as const),
    });
    expect(await checkoutThreadService.execute(windowId, move)).toMatchObject({
      outcome: { status: "refused", reason: "apply-failed" },
    });
    expect(git.removeWorktree).toHaveBeenCalled();
    expect(journal.append).not.toHaveBeenCalled();
  });

  it("a Full access session grant does not survive the move", async () => {
    const sessionAuthority = new CodeSessionAuthorityStore();
    const gated = decodeThreadWithCheckout({
      ...sourceThread(),
      executionPolicy: "approval-gated",
    });
    sessionAuthority.grantFullAccess(windowId, gated.id);
    const { checkoutThreadService } = moving({ threads: [gated], sessionAuthority });
    const result = await checkoutThreadService.execute(windowId, move);
    if (result?.kind !== "thread-moved-to-worktree" || result.outcome.status !== "moved") {
      throw new Error("expected a move");
    }
    expect(result.outcome.thread.executionPolicy).toBe("approval-gated");
    expect(sessionAuthority.effectiveThread(windowId, gated).executionPolicy).toBe(
      "approval-gated",
    );
  });

  it("refuses and removes its worktree when a turn starts on the source during the move", async () => {
    const running: string[] = [];
    const fixture = moving({
      runningThreads: running,
      applySourceFiles: vi.fn(async () => {
        // A phone, a wake or a routine starts a turn on the source mid-move.
        running.push(String(sourceThreadId));
        return "applied" as const;
      }),
    });
    expect(await fixture.checkoutThreadService.execute(windowId, move)).toMatchObject({
      outcome: { status: "refused", reason: "turn-running" },
    });
    expect(fixture.git.removeWorktree).toHaveBeenCalled();
    expect(fixture.branchExists()).toBe(false);
    expect(
      fixture.journal.append.mock.calls.some(
        ([request]) => request.aggregate.aggregateType === "thread.checkout",
      ),
    ).toBe(false);
  });

  it("a failed move leaves no branch, and a retry succeeds", async () => {
    let fail = true;
    const fixture = moving({
      applySourceFiles: vi.fn(async () => (fail ? ("failed" as const) : ("applied" as const))),
    });
    expect(await fixture.checkoutThreadService.execute(windowId, move)).toMatchObject({
      outcome: { status: "refused", reason: "apply-failed" },
    });
    expect(fixture.branchExists()).toBe(false);
    expect(fixture.git.deleteBranch).toHaveBeenCalledTimes(1);
    fail = false;
    expect(await fixture.checkoutThreadService.execute(windowId, move)).toMatchObject({
      outcome: { status: "moved" },
    });
  });

  it("reports a dirty submodule instead of claiming its changes were copied", async () => {
    const fixture = moving();
    const capture = vi.fn(async () => ({
      status: "refused" as const,
      reason: "nested-changes" as const,
      paths: ["vendor/lib"],
      submodulePaths: ["vendor/lib"],
    }));
    const withNested = harness({
      threads: [sourceThread()],
      checkouts: [sharedCheckout],
      forkPoint: { status: "resolved", head: recordedRevision, files },
      captureOverride: capture,
    });
    expect(await withNested.checkoutThreadService.execute(windowId, move)).toEqual({
      kind: "thread-moved-to-worktree",
      threadId: sourceThreadId,
      outcome: {
        status: "refused",
        reason: "nested-changes",
        paths: ["vendor/lib"],
        submodulePaths: ["vendor/lib"],
      },
    });
    expect(withNested.git.addWorktree).not.toHaveBeenCalled();
    expect(fixture.git.addWorktree).not.toHaveBeenCalled();
  });

  it("refuses to move a task that works in another of the Project's folders", async () => {
    const elsewhere = decodeThreadWithCheckout({
      ...sourceThread(),
      workingFolderId: `folder_${"a".repeat(64)}`,
    });
    const fixture = moving({ threads: [elsewhere] });
    expect(
      await fixture.checkoutThreadService.execute(windowId, {
        ...move,
        expectedVersion: elsewhere.version,
      }),
    ).toMatchObject({ outcome: { status: "refused", reason: "working-folder" } });
    expect(fixture.git.addWorktree).not.toHaveBeenCalled();

    // The main folder chosen by its own id is the checkout the worktree is made from.
    const mainFolder = approvedWorkingFolderChoices(project as never).find(
      (folder) => folder.kind === "main",
    );
    if (mainFolder === undefined) throw new Error("no main folder");
    const inMain = decodeThreadWithCheckout({ ...sourceThread(), workingFolderId: mainFolder.id });
    const main = moving({ threads: [inMain] });
    expect(
      await main.checkoutThreadService.execute(windowId, {
        ...move,
        expectedVersion: inMain.version,
      }),
    ).toMatchObject({ outcome: { status: "moved" } });
  });

  it("refuses a second move of a thread while its first is still running", async () => {
    let release: () => void = () => undefined;
    const fixture = moving({
      applySourceFiles: vi.fn(
        () =>
          new Promise<"applied">((resolve) => {
            release = () => resolve("applied");
          }),
      ),
    });
    const first = fixture.checkoutThreadService.execute(windowId, move);
    await vi.waitFor(() => expect(fixture.git.addWorktree).toHaveBeenCalled());
    expect(await fixture.checkoutThreadService.execute(windowId, move)).toMatchObject({
      outcome: { status: "refused", reason: "turn-running" },
    });
    release();
    expect(await first).toMatchObject({ outcome: { status: "moved" } });
  });

  it("removes a rolled-back worktree that holds the copied changes, so a retry succeeds", async () => {
    const running: string[] = [];
    let turnStartsDuringCopy = true;
    // The copied changes are what makes the rolled-back worktree dirty.
    const fixture = moving(
      {
        runningThreads: running,
        applySourceFiles: vi.fn(async () => {
          if (turnStartsDuringCopy) running.push(String(sourceThreadId));
          return "applied" as const;
        }),
      },
      true,
    );
    expect(await fixture.checkoutThreadService.execute(windowId, move)).toMatchObject({
      outcome: { status: "refused", reason: "turn-running" },
    });
    expect(fixture.branchExists()).toBe(false);
    running.splice(0);
    turnStartsDuringCopy = false;
    expect(await fixture.checkoutThreadService.execute(windowId, move)).toMatchObject({
      outcome: { status: "moved" },
    });
  });

  it("refuses to move an archived thread", async () => {
    const archived = decodeThreadWithCheckout({ ...sourceThread(), lifecycle: "archived" });
    const fixture = moving({ threads: [archived] });
    expect(await fixture.checkoutThreadService.execute(windowId, move)).toMatchObject({
      outcome: { status: "refused", reason: "unavailable" },
    });
    expect(fixture.git.addWorktree).not.toHaveBeenCalled();
  });
});

describe("continuing a checkout thread imported from Octant", () => {
  const importedCheckoutId = "60000000-0000-4000-8000-000000000081";
  const importedReceiptId = "60000000-0000-4000-8000-000000000082";
  const octantHead = "e".repeat(40);
  const octantPath = `/workspace/.octant-worktrees/${repositoryId}/${sourceThreadId}`;
  const nightlyPath = `/workspace/.octant-nightly-worktrees/${repositoryId}/${sourceThreadId}`;
  const importedCheckout = decodeCodeCheckoutIdentity({
    id: importedCheckoutId,
    repositoryId,
    kind: "managed-worktree",
    availability: "available",
    head: { kind: "branch", name: "feature/source", oid: octantHead },
    ownershipReceiptId: importedReceiptId,
    observedAt: now,
  });
  const importedReceipt = (importedFrom: "octant" | undefined) =>
    ({
      version: 1,
      receiptId: importedReceiptId,
      repositoryId: String(repositoryId),
      threadId: String(sourceThreadId),
      checkoutId: importedCheckoutId,
      canonicalRepositoryPath: repositoryRoot,
      canonicalWorktreePath: octantPath,
      branchIntent: "feature/source",
      refIntent: "refs/heads/feature/source",
      expectedHead: octantHead,
      state: "ready",
      ...(importedFrom === undefined ? {} : { importedFrom }),
      createdAt: now,
      updatedAt: now,
    }) as unknown as ManagedWorktreeReceipt;

  beforeEach(() => {
    vi.stubEnv("OCTANT_KEYCHAIN_SERVICE_FAMILY", "octant-nightly-test-data");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function continuing(
    options: {
      readonly octantFolder?: "clean" | "dirty" | "missing";
      /** The branch's commit once Octant's folder is gone; absent, the branch is gone too. */
      readonly branchHead?: string;
      readonly importedFrom?: "octant" | undefined;
      readonly receiptUnreadable?: true;
      readonly onThreadCheckoutLeft?: CheckoutThreadServiceOptions["onThreadCheckoutLeft"];
    } = {},
  ) {
    const octantFolder = options.octantFolder ?? "clean";
    const applySourceFiles = vi.fn(async () => "applied" as const);
    const isDirty = vi.fn(async () => ({
      status: "observed" as const,
      dirty: octantFolder === "dirty",
    }));
    const resolveBranchHead = vi.fn(async () => ({
      status: "observed" as const,
      ...(options.branchHead === undefined ? {} : { head: options.branchHead }),
    }));
    let created: { readonly branch: string; readonly head: string } | undefined;
    const observe = vi.fn(async () => {
      const base = observation(false);
      const entry = (path: string, branch: string, head: string) => ({
        status: "present" as const,
        reportedPath: path,
        canonicalPath: path,
        head,
        branch: `refs/heads/${branch}`,
        detached: false,
      });
      return {
        ...base,
        worktrees: [
          ...base.worktrees,
          ...(octantFolder === "missing" ? [] : [entry(octantPath, "feature/source", octantHead)]),
          ...(created === undefined ? [] : [entry(nightlyPath, created.branch, created.head)]),
        ],
      };
    });
    const fixture = harness({
      threads: [decodeThreadWithCheckout({ ...sourceThread(), checkoutId: importedCheckoutId })],
      checkouts: [importedCheckout],
      applySourceFiles,
      ...(options.onThreadCheckoutLeft === undefined
        ? {}
        : { onThreadCheckoutLeft: options.onThreadCheckoutLeft }),
      importedWorktrees: createImportedCodeWorktreePort({
        loadReceipt: async (receiptId) => {
          if (options.receiptUnreadable === true)
            throw new Error("invalid managed worktree receipt");
          return receiptId === importedReceiptId
            ? importedReceipt("importedFrom" in options ? options.importedFrom : "octant")
            : undefined;
        },
        repository: { observe },
        git: { isDirty, resolveBranchHead },
      }),
    });
    (fixture.repository.observe as ReturnType<typeof vi.fn>).mockImplementation(observe);
    (fixture.git.resolveRef as ReturnType<typeof vi.fn>).mockImplementation(
      async (_root: string, ref: string) => ({ status: "resolved" as const, oid: ref }),
    );
    (fixture.git.addWorktree as ReturnType<typeof vi.fn>).mockImplementation(
      async (input: { readonly branchIntent: string; readonly startPoint: string }) => {
        created = { branch: input.branchIntent, head: input.startPoint };
        return { status: "created" as const };
      },
    );
    /** Every path a Git call that changes something was pointed at. */
    const writtenPaths = () =>
      [
        fixture.git.addWorktree,
        fixture.git.removeWorktree,
        fixture.git.deleteBranch,
        fixture.git.removeCheckpointRefs,
        applySourceFiles,
      ].flatMap((call) =>
        (call as ReturnType<typeof vi.fn>).mock.calls.map((args) => JSON.stringify(args[0])),
      );
    return { ...fixture, applySourceFiles, isDirty, resolveBranchHead, writtenPaths };
  }

  const threadAppend = (journal: ReturnType<typeof harness>["journal"]) =>
    journal.append.mock.calls
      .map(([request]) => request)
      .find((request) => request.aggregate.aggregateType === "thread.checkout");

  it("makes a new branch and a worktree in Nightly's own folder, and writes nothing in Octant's", async () => {
    const fixture = continuing({ octantFolder: "dirty" });
    const result = await fixture.checkoutThreadService.continueImportedThread(
      windowId,
      sourceThreadId,
    );
    if (result.status !== "continued") throw new Error(JSON.stringify(result));
    expect(String(result.checkoutId)).not.toBe(importedCheckoutId);
    expect(fixture.git.addWorktree).toHaveBeenCalledTimes(1);
    expect(fixture.git.addWorktree).toHaveBeenCalledWith(
      expect.objectContaining({
        targetPath: nightlyPath,
        branchIntent: "feature/source-nightly",
        startPoint: octantHead,
      }),
      expect.anything(),
    );
    expect(fixture.writtenPaths().some((args) => args.includes(octantPath))).toBe(false);
    // Octant's uncommitted changes stay in Octant: nothing is laid over the new worktree.
    expect(fixture.applySourceFiles).not.toHaveBeenCalled();
    // A normal receipt of this host's own, never marked as imported.
    expect(fixture.receipts.create).toHaveBeenCalledWith(
      expect.objectContaining({ canonicalWorktreePath: nightlyPath }),
    );
    expect(fixture.receipts.create.mock.calls[0]?.[0]).not.toHaveProperty("importedFrom");
    const append = threadAppend(fixture.journal);
    expect(append?.events.map((event: { eventName: string }) => event.eventName)).toEqual([
      CHECKOUT_THREAD_MOVED_TO_WORKTREE,
      "thread.updated@1",
    ]);
    const moved = append?.events[0]?.payload;
    expect(moved).toMatchObject({
      fromCheckoutId: importedCheckoutId,
      toCheckoutId: String(result.checkoutId),
      branch: "feature/source-nightly",
      sourceHead: octantHead,
      fromOctant: { octantFolder: "uncommitted-changes-left" },
    });
    expect(moved).not.toHaveProperty("capturedTrees");
    expect(append?.events[1]?.payload.thread).toMatchObject({
      checkoutId: String(result.checkoutId),
      deliveryTarget: { branchIntent: "feature/source-nightly" },
    });
  });

  it("ends the thread's shells in the folder it leaves for a worktree of its own", async () => {
    const onThreadCheckoutLeft = vi.fn();
    const fixture = continuing({ onThreadCheckoutLeft });
    const result = await fixture.checkoutThreadService.continueImportedThread(
      windowId,
      sourceThreadId,
    );
    expect(result.status).toBe("continued");
    expect(onThreadCheckoutLeft).toHaveBeenCalledExactlyOnceWith({
      threadId: sourceThreadId,
      checkoutId: importedCheckoutId,
    });
  });

  it("says nothing stayed behind when Octant's worktree was clean", async () => {
    const fixture = continuing();
    expect(
      await fixture.checkoutThreadService.continueImportedThread(windowId, sourceThreadId),
    ).toMatchObject({ status: "continued" });
    expect(threadAppend(fixture.journal)?.events[0]?.payload).toMatchObject({
      fromOctant: { octantFolder: "clean" },
    });
  });

  it("starts from the branch when Octant's folder is gone", async () => {
    const branchHead = "d".repeat(40);
    const fixture = continuing({ octantFolder: "missing", branchHead });
    expect(
      await fixture.checkoutThreadService.continueImportedThread(windowId, sourceThreadId),
    ).toMatchObject({ status: "continued" });
    expect(fixture.resolveBranchHead).toHaveBeenCalledWith(
      { repositoryRoot, branch: "feature/source" },
      expect.anything(),
    );
    expect(fixture.git.addWorktree).toHaveBeenCalledWith(
      expect.objectContaining({ targetPath: nightlyPath, startPoint: branchHead }),
      expect.anything(),
    );
    expect(threadAppend(fixture.journal)?.events[0]?.payload).toMatchObject({
      sourceHead: branchHead,
      fromOctant: { octantFolder: "missing" },
    });
  });

  it("refuses as branch-missing, and makes nothing, when the folder and the branch are both gone", async () => {
    const fixture = continuing({ octantFolder: "missing" });
    expect(
      await fixture.checkoutThreadService.continueImportedThread(windowId, sourceThreadId),
    ).toEqual({
      status: "refused",
      reason: "branch-missing",
    });
    expect(fixture.git.addWorktree).not.toHaveBeenCalled();
    expect(fixture.journal.append).not.toHaveBeenCalled();
  });

  it("takes the next name when the branch it would make exists though the branch list could not be read", async () => {
    const fixture = continuing();
    (fixture.git.branchExists as ReturnType<typeof vi.fn>).mockImplementation(
      async (_root: string, branch: string) => branch === "feature/source-nightly",
    );
    expect(
      await fixture.checkoutThreadService.continueImportedThread(windowId, sourceThreadId),
    ).toMatchObject({ status: "continued" });
    expect(fixture.git.addWorktree).toHaveBeenCalledTimes(1);
    expect(fixture.git.addWorktree).toHaveBeenCalledWith(
      expect.objectContaining({
        branchIntent: "feature/source-nightly-2",
        targetPath: nightlyPath,
      }),
      expect.anything(),
    );
  });

  it("never answers overlapping turn starts on Octant's own host with the import refusal", async () => {
    vi.stubEnv("OCTANT_KEYCHAIN_SERVICE_FAMILY", undefined);
    const fixture = continuing({ importedFrom: undefined });
    const [first, second] = await Promise.all([
      fixture.checkoutThreadService.continueImportedThread(windowId, sourceThreadId),
      fixture.checkoutThreadService.continueImportedThread(windowId, sourceThreadId),
    ]);
    expect(first).toEqual({ status: "own" });
    expect(second).toEqual({ status: "own" });
  });

  it("answers overlapping turn starts on a thread of Nightly's own as its own, not with the import refusal", async () => {
    const fixture = continuing({ importedFrom: undefined });
    const [first, second] = await Promise.all([
      fixture.checkoutThreadService.continueImportedThread(windowId, sourceThreadId),
      fixture.checkoutThreadService.continueImportedThread(windowId, sourceThreadId),
    ]);
    expect(first).toEqual({ status: "own" });
    expect(second).toEqual({ status: "own" });
  });

  it("takes a thread whose receipt cannot be read as its own", async () => {
    const fixture = continuing({ receiptUnreadable: true });
    expect(
      await fixture.checkoutThreadService.continueImportedThread(windowId, sourceThreadId),
    ).toEqual({
      status: "own",
    });
  });

  it("leaves a thread on a worktree of this host's own as it is", async () => {
    const fixture = continuing({ importedFrom: undefined });
    expect(
      await fixture.checkoutThreadService.continueImportedThread(windowId, sourceThreadId),
    ).toEqual({
      status: "own",
    });
    expect(fixture.isDirty).not.toHaveBeenCalled();
    expect(fixture.git.addWorktree).not.toHaveBeenCalled();
    expect(fixture.journal.append).not.toHaveBeenCalled();
  });
});

describe("continuing a checkout thread imported from Octant on the Project's own checkout", () => {
  const sharedCheckoutId = "60000000-0000-4000-8000-000000000083";
  const sharedHead = "c".repeat(40);
  const nightlyPath = `/workspace/.octant-nightly-worktrees/${repositoryId}/${sourceThreadId}`;
  const checkoutOf = (kind: "existing-worktree" | "plain-folder") =>
    decodeCodeCheckoutIdentity({
      id: sharedCheckoutId,
      repositoryId,
      kind,
      availability: "available",
      head:
        kind === "plain-folder"
          ? { kind: "none" }
          : { kind: "branch", name: "development", oid: sharedHead },
      observedAt: now,
    });

  beforeEach(() => {
    vi.stubEnv("OCTANT_KEYCHAIN_SERVICE_FAMILY", "octant-nightly-test-data");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function onShared(
    options: {
      readonly imported?: boolean;
      readonly dirty?: boolean;
      readonly kind?: "existing-worktree" | "plain-folder";
    } = {},
  ) {
    const applySourceFiles = vi.fn(async () => "applied" as const);
    const isDirty = vi.fn(async () => ({
      status: "observed" as const,
      dirty: options.dirty === true,
    }));
    let created: { readonly branch: string; readonly head: string } | undefined;
    const observe = vi.fn(async () => {
      const base = observation(false);
      return {
        ...base,
        worktrees: [
          ...base.worktrees,
          ...(created === undefined
            ? []
            : [
                {
                  status: "present" as const,
                  reportedPath: nightlyPath,
                  canonicalPath: nightlyPath,
                  head: created.head,
                  branch: `refs/heads/${created.branch}`,
                  detached: false,
                },
              ]),
        ],
      };
    });
    const awaitsOwnWorktree = vi.fn(() => options.imported ?? true);
    const fixture = harness({
      threads: [decodeThreadWithCheckout({ ...sourceThread(), checkoutId: sharedCheckoutId })],
      checkouts: [checkoutOf(options.kind ?? "existing-worktree")],
      applySourceFiles,
      importedWorktrees: createImportedCodeWorktreePort({
        loadReceipt: async () => undefined,
        repository: { observe },
        git: { isDirty },
      }),
      importedThreads: { awaitsOwnWorktree },
    });
    (fixture.repository.observe as ReturnType<typeof vi.fn>).mockImplementation(observe);
    (fixture.git.resolveRef as ReturnType<typeof vi.fn>).mockImplementation(
      async (_root: string, ref: string) => ({ status: "resolved" as const, oid: ref }),
    );
    (fixture.git.addWorktree as ReturnType<typeof vi.fn>).mockImplementation(
      async (input: { readonly branchIntent: string; readonly startPoint: string }) => {
        created = { branch: input.branchIntent, head: input.startPoint };
        return { status: "created" as const };
      },
    );
    return { ...fixture, applySourceFiles, isDirty, awaitsOwnWorktree, observe };
  }

  it("gives it a worktree of its own on its first turn and writes nothing in the Project's folder", async () => {
    const fixture = onShared({ dirty: true });
    const result = await fixture.checkoutThreadService.continueImportedThread(
      windowId,
      sourceThreadId,
    );
    if (result.status !== "continued") throw new Error(JSON.stringify(result));
    expect(fixture.git.addWorktree).toHaveBeenCalledTimes(1);
    expect(fixture.git.addWorktree).toHaveBeenCalledWith(
      expect.objectContaining({
        targetPath: nightlyPath,
        branchIntent: "development-nightly",
        startPoint: sharedHead,
      }),
      expect.anything(),
    );
    // The folder is only read: no worktree is removed and nothing is laid over or into it.
    expect(fixture.isDirty).toHaveBeenCalledWith(repositoryRoot, expect.anything());
    expect(fixture.git.removeWorktree).not.toHaveBeenCalled();
    expect(fixture.applySourceFiles).not.toHaveBeenCalled();
    const append = fixture.journal.append.mock.calls
      .map(([request]) => request)
      .find((request) => request.aggregate.aggregateType === "thread.checkout");
    expect(append?.events[0]?.payload).toMatchObject({
      fromCheckoutId: sharedCheckoutId,
      toCheckoutId: String(result.checkoutId),
      branch: "development-nightly",
      sourceHead: sharedHead,
      fromOctant: { octantFolder: "uncommitted-changes-left" },
    });
  });

  it("leaves a thread of Nightly's own on that checkout as it is", async () => {
    const fixture = onShared({ imported: false });
    expect(
      await fixture.checkoutThreadService.continueImportedThread(windowId, sourceThreadId),
    ).toEqual({
      status: "own",
    });
    expect(fixture.git.addWorktree).not.toHaveBeenCalled();
    expect(fixture.isDirty).not.toHaveBeenCalled();
  });

  it("refuses as not-a-repository when the imported thread works in a plain folder", async () => {
    const fixture = onShared({ kind: "plain-folder" });
    fixture.observe.mockResolvedValue({
      status: "unavailable",
      reason: "not-repository",
    } as never);
    expect(
      await fixture.checkoutThreadService.continueImportedThread(windowId, sourceThreadId),
    ).toEqual({
      status: "refused",
      reason: "not-a-repository",
    });
    expect(fixture.git.addWorktree).not.toHaveBeenCalled();
  });
});

describe("which checkout threads came from Octant", () => {
  const imported = "60000000-0000-4000-8000-000000000090";
  const record = (checkoutThreadIds?: ReadonlyArray<string>) => ({
    aggregateVersion: 1,
    eventName: "data.octant-import-recorded@1",
    payload: {
      importId: "60000000-0000-4000-8000-000000000091",
      octantMark: 10,
      copies: [],
      conflicts: [],
      heldBack: [],
      counts: { events: 1, threads: 1, contentRows: 0, settled: 0 },
      ...(checkoutThreadIds === undefined ? {} : { checkoutThreadIds }),
    },
  });
  const provenance = (records: ReadonlyArray<unknown>, moves: ReadonlyArray<unknown> = []) =>
    createImportedCheckoutThreadProvenance({
      replayAggregate: () => records as never,
      replayAggregateType: () => moves as never,
    });

  it("names a thread the import's record lists until it has left for a worktree of its own", () => {
    expect(provenance([record([imported])]).awaitsOwnWorktree(imported)).toBe(true);
    expect(provenance([record([imported])]).awaitsOwnWorktree(String(threadId))).toBe(false);
    // A record written before the field existed names no thread.
    expect(provenance([record()]).awaitsOwnWorktree(imported)).toBe(false);
    const left = {
      payload: {
        kind: "thread-moved-to-worktree",
        threadId: imported,
        fromCheckoutId: "60000000-0000-4000-8000-000000000092",
        toCheckoutId: "60000000-0000-4000-8000-000000000093",
        branch: "development-nightly",
        sourceHead: "c".repeat(40),
        fromOctant: { octantFolder: "clean" },
        movedAt: now,
      },
    };
    expect(provenance([record([imported])], [left]).awaitsOwnWorktree(imported)).toBe(false);
  });
});

it("binds a moved conversation to one managed worktree and frames its history once on the next turn", async () => {
  const host = markingHost();
  const { checkoutThreadService, git } = forkingHarness(host);
  const body = JSON.stringify({
    title: "A moved thread",
    turns: [
      {
        userText: "Continue these edits",
        createdAt: now,
        attempts: [
          { modelId: "model-a", responses: ["Updated the notes."], createdAt: now, updatedAt: now },
        ],
      },
    ],
  });
  const digest = createHash("sha256").update(body).digest("hex");
  const contentId = host.uuid();
  writeFolderlessContent(host.connection, {
    contentId,
    threadId,
    role: "user",
    body,
    digest,
    byteLength: Buffer.byteLength(body),
  });
  const history = personalMoveHistory(host);
  const command = managedMoveCommand(
    {
      moveId: host.uuid(),
      sendVersion: 1,
      receiveVersion: 1,
      source: host.uuid(),
      destination: host.uuid(),
      threadId: sourceThreadId,
      revision: 1,
      digest,
      provider: managedCommand.providerInstanceId,
      model: managedCommand.modelId,
      checkout: {
        checkout: {
          repository: "f".repeat(64),
          head: recordedRevision,
          branch: "development",
          plan: false,
        },
        project: { projectId, bindingRevisionId, name: "Workspace" },
      },
    },
    threadId,
    "A moved thread",
  );
  const created = await checkoutThreadService.execute(windowId, command, undefined, {
    inheritedMark: { sourceLabel: "moved-thread", contentReference: "moved-thread-" + threadId },
    commitPersonalMove: (write) =>
      host.journal.transaction(() => {
        write();
        history.record(threadId, contentId, digest);
      }),
  });
  expect(created).toMatchObject({
    kind: "managed-thread-created",
    thread: { strict: true, executionPolicy: "approval-gated" },
  });
  expect(git.fetchRemote).not.toHaveBeenCalled();
  expect(host.marked(threadId)).toBe(true);
  expect(history.peek(threadId)?.text).toContain("Continue these edits");
  history.consume(threadId);
  const reloaded = personalMoveHistory(host);
  expect(reloaded.peek(threadId)).toBeUndefined();
  expect(reloaded.entries(threadId)).toEqual([
    { role: "user", text: "Continue these edits" },
    { role: "assistant", text: "Updated the notes." },
  ]);
});

describe("recovering a creation that never bound its thread", () => {
  const recoveredThreadId = "61000000-0000-4000-8000-000000000001";
  const recoveredCheckoutId = "61000000-0000-4000-8000-000000000002";
  const branch = "feature/unbound";
  let directory: string;

  beforeEach(() => {
    directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-unbound-creation-")));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  function run(cwd: string, args: ReadonlyArray<string>): string {
    return execFileSync("git", [...args], { cwd, encoding: "utf8" }).trim();
  }

  async function fixture(cloneDependencies?: ManagedWorktreeServiceOptions["cloneDependencies"]) {
    const repository = join(directory, "repository");
    mkdirSync(repository);
    run(repository, ["init", "-b", "main"]);
    run(repository, ["config", "user.name", "Test"]);
    run(repository, ["config", "user.email", "test@octant.test"]);
    writeFileSync(join(repository, "a.txt"), "a\n");
    run(repository, ["add", "a.txt"]);
    run(repository, ["commit", "-m", "first"]);
    const head = run(repository, ["rev-parse", "HEAD"]);
    const ports = createManagedWorktreeNodePorts();
    const observed = await ports.repository.observe(repository, new AbortController().signal);
    if (observed.status !== "available") throw new Error("repository unavailable");
    const dataDirectory = join(directory, "data");
    const receipts = new ManagedWorktreeReceiptStore({ dataDirectory });
    const setReceipts = new ManagedWorktreeSetReceiptStore({ dataDirectory });
    const threadOnRecord = vi.fn((_threadId: string): boolean => false);
    const removeWorktree = vi.fn(ports.git.removeWorktree);
    const shared = {
      ...(cloneDependencies && { cloneDependencies }),
      grants: new ManagedRootGrantStore(),
      ...ports,
      git: { ...ports.git, removeWorktree },
      authority: {
        threadOnRecord,
        observeCleanupEligibility: async () => ({ status: "unavailable" as const }),
      },
    };
    const service = new ManagedWorktreeService({ ...shared, receipts });
    const setService = new ManagedWorktreeSetService({ ...shared, setReceipts });
    const worktree = join(directory, "worktree");
    const receiptInput = {
      repositoryId: observed.repositoryId,
      threadId: recoveredThreadId,
      checkoutId: recoveredCheckoutId,
      canonicalRepositoryPath: repository,
      canonicalWorktreePath: worktree,
      branchIntent: branch,
      refIntent: `refs/heads/${branch}`,
      expectedHead: head,
    };
    run(repository, ["worktree", "add", "-b", branch, worktree, head]);
    const recover = () =>
      recoverUnboundCreation(
        { receipts, setReceipts, service, setService, threadOnRecord },
        recoveredThreadId,
      );
    return {
      repository,
      worktree,
      receiptInput,
      receipts,
      setReceipts,
      threadOnRecord,
      removeWorktree,
      recover,
      service,
      setService,
      repositoryId: observed.repositoryId,
      head,
    };
  }

  // Creates the thread's worktree the way creation does, at its default folder.
  async function createThroughService(
    made: Awaited<ReturnType<typeof fixture>>,
    createdBranch: string,
    thread: { readonly threadId: string; readonly checkoutId: string } = {
      threadId: recoveredThreadId,
      checkoutId: recoveredCheckoutId,
    },
  ) {
    const signal = new AbortController().signal;
    const input = {
      authenticatedWindowId: decodeWindowId("62000000-0000-4000-8000-000000000011"),
      projectId,
      bindingRevisionId: decodeBindingRevisionId("62000000-0000-4000-8000-000000000012"),
      repositoryId: decodeCodeRepositoryId(made.repositoryId),
      repositoryRoot: made.repository,
      threadId: decodeThreadId(thread.threadId),
      checkoutId: decodeCodeCheckoutId(thread.checkoutId),
      branchIntent: createdBranch,
      startPoint: made.head,
      sourceBranch: "main",
      sourceMode: "local" as const,
    };
    const plan = await made.service.planCreation(input, signal);
    if (plan.status !== "planned") return plan;
    return made.service.create({ ...input, grantId: plan.grant.grantId }, signal);
  }

  // Creates a one-member set the way creation does, at its default folder.
  async function createSetThroughService(
    made: Awaited<ReturnType<typeof fixture>>,
    setBranch: string,
  ) {
    const signal = new AbortController().signal;
    const input = {
      authenticatedWindowId: decodeWindowId("62000000-0000-4000-8000-000000000011"),
      projectId,
      projectMainRoot: made.repository,
      bindingRevisionId: decodeBindingRevisionId("62000000-0000-4000-8000-000000000012"),
      threadId: decodeThreadId(recoveredThreadId),
      branchIntent: setBranch,
      members: [
        {
          repositoryId: decodeCodeRepositoryId(made.repositoryId),
          repositoryRoot: made.repository,
          checkoutId: decodeCodeCheckoutId(recoveredCheckoutId),
          label: "first",
          startPoint: made.head,
          sourceBranch: "main",
          sourceMode: "local" as const,
        },
      ],
    };
    const plan = await made.setService.planCreation(input, signal);
    if (plan.status !== "planned") throw new Error(`expected a set plan, got ${plan.status}`);
    return made.setService.create(
      {
        ...input,
        grantIdsByRepositoryId: new Map(
          plan.members.map((member) => [String(member.repositoryId), member.grant.grantId]),
        ),
      },
      signal,
    );
  }

  it.each([false, true])(
    "recovers an unbound checkout before dependency files can land (set: %s)",
    async (set) => {
      const clone = vi.fn(async ({ worktreeRoot }: { worktreeRoot: string }) => {
        writeFileSync(join(worktreeRoot, ".env"), "cloned\n");
      });
      const made = await fixture(clone);
      writeFileSync(join(made.repository, ".git", "info", "exclude"), ".env\n");
      const created = set
        ? await createSetThroughService(made, "feature/before-binding")
        : await createThroughService(made, "feature/before-binding");
      if (created.status !== "ready") throw new Error("expected ready");
      // Lose the in-memory creation result here, before the journal can bind the thread.
      expect(created.cloneDependencies).toBeDefined();
      expect(clone).not.toHaveBeenCalled();
      await expect(made.recover()).resolves.toEqual({ status: "clear" });
      expect(made.removeWorktree).toHaveBeenCalledOnce();
    },
  );

  it("keeps an ignored file written by a person before binding", async () => {
    const made = await fixture();
    writeFileSync(join(made.repository, ".git", "info", "exclude"), ".env\n");
    const created = await createThroughService(made, "feature/ignored");
    if (created.status !== "ready") throw new Error("expected ready");
    const path = join(created.targetPath, ".env");
    writeFileSync(path, "mine\n");
    expect(run(created.targetPath, ["status", "--porcelain"])).toBe("");
    await expect(made.recover()).resolves.toEqual({
      status: "pending",
      folders: [created.targetPath],
      kept: [created.targetPath],
    });
    expect(made.removeWorktree).not.toHaveBeenCalled();
    expect(readFileSync(path, "utf8")).toBe("mine\n");
  });

  it("recovering an unbound creation removes its worktree and retires its receipt", async () => {
    const made = await fixture();
    const receipt = await made.receipts.create(made.receiptInput);

    await expect(made.recover()).resolves.toEqual({ status: "clear" });

    expect(existsSync(made.worktree)).toBe(false);
    expect(run(made.repository, ["branch", "--list", branch])).toBe("");
    expect((await made.receipts.load(receipt.receiptId))?.state).toBe("removed");
  });

  it("recovering a set rolls back every member", async () => {
    const made = await fixture();
    const second = join(directory, "second");
    const secondBranch = `${branch}-second`;
    run(made.repository, [
      "worktree",
      "add",
      "-b",
      secondBranch,
      second,
      made.receiptInput.expectedHead,
    ]);
    const setId = made.setReceipts.allocateId();
    const firstId = made.setReceipts.allocateId();
    const secondId = made.setReceipts.allocateId();
    await made.setReceipts.createSet({
      setId,
      threadId: recoveredThreadId,
      projectId: String(projectId),
      projectMainRoot: made.repository,
      layoutRoot: directory,
      memberReceiptIds: [firstId, secondId],
    });
    await made.setReceipts.createMember({
      ...made.receiptInput,
      setId,
      receiptId: firstId,
      relativePath: "worktree",
      label: "first",
    });
    await made.setReceipts.createMember({
      ...made.receiptInput,
      setId,
      receiptId: secondId,
      relativePath: "second",
      label: "second",
      canonicalWorktreePath: second,
      branchIntent: secondBranch,
      refIntent: `refs/heads/${secondBranch}`,
    });

    await expect(made.recover()).resolves.toEqual({ status: "clear" });

    expect(existsSync(made.worktree)).toBe(false);
    expect(existsSync(second)).toBe(false);
    expect((await made.setReceipts.loadSet(setId))?.state).toBe("removed");
    expect((await made.setReceipts.loadMember(firstId))?.state).toBe("removed");
    expect((await made.setReceipts.loadMember(secondId))?.state).toBe("removed");
  });

  it("recovering a creation whose thread exists changes nothing and answers bound", async () => {
    const made = await fixture();
    const receipt = await made.receipts.create(made.receiptInput);
    made.threadOnRecord.mockReturnValue(true);

    await expect(made.recover()).resolves.toEqual({ status: "bound" });

    expect(existsSync(made.worktree)).toBe(true);
    expect(await made.receipts.load(receipt.receiptId)).toEqual(receipt);
  });

  it("a failed thread read answers read-failed and removes nothing", async () => {
    const made = await fixture();
    const receipt = await made.receipts.create(made.receiptInput);
    made.threadOnRecord.mockImplementation(() => {
      throw new Error("journal unreadable");
    });

    await expect(made.recover()).resolves.toEqual({ status: "read-failed" });

    expect(existsSync(made.worktree)).toBe(true);
    expect(await made.receipts.load(receipt.receiptId)).toEqual(receipt);
  });

  it("a damaged receipt of the thread answers read-failed naming it and removes nothing", async () => {
    const made = await fixture();
    const receipt = await made.receipts.create(made.receiptInput);
    const file = join(directory, "data", "managed-worktree-receipts", `${receipt.receiptId}.json`);
    writeFileSync(file, "not json");

    await expect(made.recover()).resolves.toEqual({ status: "read-failed", file });

    expect(existsSync(made.worktree)).toBe(true);
  });

  it("recovering a creation whose folder gained an edit keeps the folder and answers pending", async () => {
    const made = await fixture();
    const receipt = await made.receipts.create(made.receiptInput);
    await made.receipts.transition(receipt.receiptId, "ready");
    writeFileSync(join(made.worktree, "a.txt"), "edited\n");
    writeFileSync(join(made.worktree, "notes.txt"), "mine\n");

    await expect(made.recover()).resolves.toEqual({
      status: "pending",
      folders: [made.worktree],
      kept: [made.worktree],
    });

    expect(readFileSync(join(made.worktree, "a.txt"), "utf8")).toBe("edited\n");
    expect(readFileSync(join(made.worktree, "notes.txt"), "utf8")).toBe("mine\n");
    expect(made.removeWorktree).not.toHaveBeenCalled();
    expect((await made.receipts.load(receipt.receiptId))?.state).toBe("ready");

    run(made.repository, ["worktree", "remove", "--force", made.worktree]);
    await expect(made.recover()).resolves.toEqual({ status: "clear" });
    expect((await made.receipts.load(receipt.receiptId))?.state).toBe("removed");
  });

  it("creating a worktree again after the person removed an edited leftover through Git and recovery cleared it succeeds", async () => {
    const made = await fixture();
    const createdBranch = "feature/created-again";
    const first = await createThroughService(made, createdBranch);
    if (first.status !== "ready") throw new Error(`expected a worktree, got ${first.status}`);
    writeFileSync(join(first.targetPath, "notes.txt"), "mine\n");

    await expect(made.recover()).resolves.toEqual({
      status: "pending",
      folders: [first.targetPath],
      kept: [first.targetPath],
    });
    // Recovery alone deletes the branch creation made, which still sits where
    // creation left it.
    run(made.repository, ["worktree", "remove", "--force", first.targetPath]);
    await expect(made.recover()).resolves.toEqual({ status: "clear" });

    const again = await createThroughService(made, createdBranch);
    expect(again.status).toBe("ready");
    expect(run(made.repository, ["branch", "--list", createdBranch])).toContain(createdBranch);
  });

  it("a leftover deleted outside Git stays registered with Git, so recovery clears and creating again is refused", async () => {
    const made = await fixture();
    const createdBranch = "feature/deleted-outside";
    const first = await createThroughService(made, createdBranch);
    if (first.status !== "ready") throw new Error(`expected a worktree, got ${first.status}`);
    rmSync(first.targetPath, { recursive: true, force: true });

    await expect(made.recover()).resolves.toEqual({ status: "clear" });
    expect(run(made.repository, ["branch", "--list", createdBranch])).toContain(createdBranch);
    await expect(createThroughService(made, createdBranch)).resolves.toMatchObject({
      status: "refused",
      reason: "inventory-ambiguous",
    });
  });

  it("a worktree deleted outside Git refuses every new checkout in its repository until Git forgets it", async () => {
    const made = await fixture();
    const first = await createThroughService(made, "feature/deleted-outside");
    if (first.status !== "ready") throw new Error(`expected a worktree, got ${first.status}`);
    rmSync(first.targetPath, { recursive: true, force: true });
    await expect(made.recover()).resolves.toEqual({ status: "clear" });
    const otherThread = {
      threadId: "61000000-0000-4000-8000-000000000021",
      checkoutId: "61000000-0000-4000-8000-000000000022",
    };

    await expect(
      createThroughService(made, "feature/another-thread", otherThread),
    ).resolves.toMatchObject({ status: "refused", reason: "inventory-ambiguous" });

    run(made.repository, ["worktree", "prune"]);
    await expect(
      createThroughService(made, "feature/another-thread", otherThread),
    ).resolves.toMatchObject({ status: "ready" });
    // Git kept the deleted folder's branch, and recovery, its receipt gone,
    // does not delete it: the same thread is refused until the person does.
    await expect(createThroughService(made, "feature/deleted-outside")).resolves.toMatchObject({
      status: "refused",
      reason: "branch-collision",
    });
    run(made.repository, ["branch", "-D", "feature/deleted-outside"]);
    await expect(createThroughService(made, "feature/deleted-outside")).resolves.toMatchObject({
      status: "ready",
    });
  });

  it("a kept leftover left on a detached head and then removed with --force is created again", async () => {
    const made = await fixture();
    const createdBranch = "feature/detached";
    const first = await createThroughService(made, createdBranch);
    if (first.status !== "ready") throw new Error(`expected a worktree, got ${first.status}`);
    run(first.targetPath, ["checkout", "--quiet", "--detach"]);

    await expect(made.recover()).resolves.toEqual({
      status: "pending",
      folders: [first.targetPath],
      kept: [first.targetPath],
    });
    run(made.repository, ["worktree", "remove", "--force", first.targetPath]);
    await expect(made.recover()).resolves.toEqual({ status: "clear" });
    expect(run(made.repository, ["branch", "--list", createdBranch])).toBe("");

    await expect(createThroughService(made, createdBranch)).resolves.toMatchObject({
      status: "ready",
    });
  });

  it("a kept leftover whose branch gained a commit keeps its branch after removal with --force, so creating again is refused", async () => {
    const made = await fixture();
    const createdBranch = "feature/committed";
    const first = await createThroughService(made, createdBranch);
    if (first.status !== "ready") throw new Error(`expected a worktree, got ${first.status}`);
    writeFileSync(join(first.targetPath, "notes.txt"), "mine\n");
    run(first.targetPath, ["add", "notes.txt"]);
    run(first.targetPath, ["commit", "--quiet", "-m", "mine"]);

    await expect(made.recover()).resolves.toEqual({
      status: "pending",
      folders: [first.targetPath],
      kept: [first.targetPath],
    });
    run(made.repository, ["worktree", "remove", "--force", first.targetPath]);
    await expect(made.recover()).resolves.toEqual({ status: "clear" });
    expect(run(made.repository, ["branch", "--list", createdBranch])).toContain(createdBranch);

    await expect(createThroughService(made, createdBranch)).resolves.toMatchObject({
      status: "refused",
      reason: "branch-collision",
    });
  });

  it("creating a set again after recovery cleared an untouched set leftover under the same thread succeeds", async () => {
    const made = await fixture();
    const setBranch = "feature/set-again";
    const first = await createSetThroughService(made, setBranch);
    if (first.status !== "ready") throw new Error(`expected a set, got ${first.status}`);

    await expect(made.recover()).resolves.toEqual({ status: "clear" });
    expect(run(made.repository, ["branch", "--list", setBranch])).toBe("");

    const again = await createSetThroughService(made, setBranch);
    expect(again.status).toBe("ready");
    expect(run(made.repository, ["branch", "--list", setBranch])).toContain(setBranch);
  });

  it("recovering a creating checkout with an untracked file keeps it and answers pending", async () => {
    const made = await fixture();
    const receipt = await made.receipts.create(made.receiptInput);
    writeFileSync(join(made.worktree, "scratch.txt"), "keep\n");

    await expect(made.recover()).resolves.toEqual({
      status: "pending",
      folders: [made.worktree],
      kept: [made.worktree],
    });

    expect(existsSync(join(made.worktree, "scratch.txt"))).toBe(true);
    expect((await made.receipts.load(receipt.receiptId))?.state).toBe("creating");
  });

  it("recovering a set with an edited member removes nothing and answers pending", async () => {
    const made = await fixture();
    const second = join(directory, "second");
    const secondBranch = `${branch}-second`;
    run(made.repository, [
      "worktree",
      "add",
      "-b",
      secondBranch,
      second,
      made.receiptInput.expectedHead,
    ]);
    const setId = made.setReceipts.allocateId();
    const firstId = made.setReceipts.allocateId();
    const secondId = made.setReceipts.allocateId();
    await made.setReceipts.createSet({
      setId,
      threadId: recoveredThreadId,
      projectId: String(projectId),
      projectMainRoot: made.repository,
      layoutRoot: directory,
      memberReceiptIds: [firstId, secondId],
    });
    await made.setReceipts.createMember({
      ...made.receiptInput,
      setId,
      receiptId: firstId,
      relativePath: "worktree",
      label: "first",
    });
    await made.setReceipts.createMember({
      ...made.receiptInput,
      setId,
      receiptId: secondId,
      relativePath: "second",
      label: "second",
      canonicalWorktreePath: second,
      branchIntent: secondBranch,
      refIntent: `refs/heads/${secondBranch}`,
    });
    writeFileSync(join(second, "a.txt"), "edited\n");

    await expect(made.recover()).resolves.toEqual({
      status: "pending",
      folders: [made.worktree, second],
      kept: [made.worktree, second],
    });
    expect(existsSync(made.worktree)).toBe(true);
    expect(readFileSync(join(second, "a.txt"), "utf8")).toBe("edited\n");
    expect((await made.setReceipts.loadSet(setId))?.state).toBe("creating");
  });

  it("a removal that fails leaves the receipt and answers pending naming the folder, and a later call answers clear", async () => {
    const made = await fixture();
    const receipt = await made.receipts.create(made.receiptInput);
    made.removeWorktree.mockResolvedValueOnce({ status: "rejected" });

    await expect(made.recover()).resolves.toEqual({
      status: "pending",
      folders: [made.worktree],
      kept: [],
    });
    expect(existsSync(made.worktree)).toBe(true);
    expect((await made.receipts.load(receipt.receiptId))?.state).toBe("cleanup-pending");

    await expect(made.recover()).resolves.toEqual({ status: "clear" });
    expect(existsSync(made.worktree)).toBe(false);
    expect((await made.receipts.load(receipt.receiptId))?.state).toBe("removed");
  });
});
