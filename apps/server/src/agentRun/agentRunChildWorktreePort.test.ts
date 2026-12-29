import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  decodeCodeCheckoutIdentity,
  decodeChildWorktreeSnapshotData,
  decodeProjectAction,
  decodeProjectId,
  type ChildWorktreeSnapshotData,
  decodeProviderInstanceId,
  decodeProviderModelId,
  type AgentRunAuthority,
} from "@octant/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { ManagedRootGrantStore } from "../checkout/managedRootGrantStore";
import {
  createManagedWorktreeNodePorts,
  observeManagedWorktreeExecutionIdentity,
} from "../checkout/managedWorktreeNodePorts";
import { ManagedWorktreeReceiptStore } from "../checkout/managedWorktreeReceiptStore";
import {
  ManagedWorktreeService,
  type ManagedWorktreeServiceOptions,
} from "../checkout/managedWorktreeService";
import {
  createAgentRunChildWorktreePort,
  agentRunChildWorktreeLookup,
  deriveAgentRunChildWorktreeThreadId,
  resolveAgentRunChildWorktreeThreadId,
  resolveAgentRunCodeWorkspaceContext,
} from "./agentRunChildWorktreePort";
import { createAgentRunControlWorkspace } from "../server";
import { prepareAdmittedControlWorkspace } from "./agentRunControlService";
import { AgentRunWorkspaceReceiptStore } from "./agentRunWorkspaceReceiptStore";
import { AgentRunWorkspaceService } from "./agentRunWorkspaceService";

const execFileAsync = promisify(execFile);
const directories: string[] = [];
const parentThreadId = "33333333-3333-4333-8333-333333333333";
const requestId = "22222222-2222-4222-8222-222222222222";
const siblingRequestId = "22222222-2222-4222-8222-222222222223";
const windowId = "11111111-1111-4111-8111-111111111111";
const projectId = "77777777-7777-4777-8777-777777777777";
const bindingRevisionId = "88888888-8888-4888-8888-888888888888";
const signal = new AbortController().signal;

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

async function fixture(
  options: Pick<
    Parameters<typeof createAgentRunChildWorktreePort>[0],
    "sourceSnapshot" | "applySourceSnapshot" | "sourceSnapshotApplied" | "prepareForExecution"
  > = {},
  creation: Pick<ManagedWorktreeServiceOptions, "setupRecipe" | "cloneDependencies"> = {},
) {
  const root = await mkdtemp(join(tmpdir(), "octant-child-workspaces-"));
  directories.push(root);
  const repository = join(root, "repository");
  await execFileAsync("git", ["init", "-b", "main", repository]);
  await writeFile(join(repository, "shared.txt"), "committed\n");
  await execFileAsync("git", ["-C", repository, "add", "shared.txt"]);
  await execFileAsync("git", [
    "-C",
    repository,
    "-c",
    "user.name=Octant Test",
    "-c",
    "user.email=test@octant.local",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-m",
    "fixture",
  ]);
  const repositoryRoot = await realpath(repository);
  const ports = createManagedWorktreeNodePorts();
  const observed = await ports.repository.observe(repositoryRoot, signal);
  if (observed.status !== "available") throw new Error("repository fixture unavailable");
  const managedReceipts = new ManagedWorktreeReceiptStore({ dataDirectory: join(root, "data") });
  const service = new ManagedWorktreeService({
    ...creation,
    grants: new ManagedRootGrantStore(),
    receipts: managedReceipts,
    ...ports,
    authority: { observeCleanupEligibility: async () => ({ status: "unavailable" }) },
  });
  const port = createAgentRunChildWorktreePort({
    service,
    repository: ports.repository,
    observeExecutionIdentity: observeManagedWorktreeExecutionIdentity,
    loadReceipt: (id) => managedReceipts.load(id),
    findActive: (lookup) => managedReceipts.findActive(lookup),
    ...options,
  });
  const workspaceReceipts = new AgentRunWorkspaceReceiptStore({
    dataDirectory: join(root, "data"),
  });
  const workspace = new AgentRunWorkspaceService({
    receipts: workspaceReceipts,
    childWorktree: port,
  });
  const parent = {
    threadId: parentThreadId,
    mode: "code" as const,
    projectId,
    bindingRevisionId,
    checkoutRoot: repositoryRoot,
  };
  const code = {
    projectId,
    bindingRevisionId,
    repositoryId: observed.repositoryId,
    repositoryRoot,
    parentCheckoutRoot: repositoryRoot,
    branchIntent: "octant/agent-run/child",
    startPoint: observed.checkout.head,
    sourceBranch: "main",
    sourceMode: "local" as const,
  };
  return { root, port, workspace, workspaceReceipts, managedReceipts, parent, code };
}

describe("Code child workspace ownership", () => {
  it("clones from the Project folder before running a child worktree's setup recipe", async () => {
    const steps: string[] = [];
    const f = await fixture(
      {
        prepareForExecution: async (receipt) => {
          steps.push(`setup ${receipt.canonicalWorktreePath}`);
          return undefined;
        },
      },
      {
        setupRecipe: () =>
          decodeProjectAction({
            id: requestId,
            name: "Prepare",
            command: "prepare",
            directory: ".",
            preparesWorktrees: true,
          }),
        cloneDependencies: async ({ projectFolder, worktreeRoot }) => {
          steps.push(`clone ${projectFolder} into ${worktreeRoot}`);
        },
      },
    );
    const parentCheckoutRoot = join(await realpath(f.root), "parent");
    await execFileAsync("git", [
      "-C",
      f.code.repositoryRoot,
      "worktree",
      "add",
      "-b",
      "parent",
      parentCheckoutRoot,
    ]);
    const prepared = await f.workspace.prepare({
      requestId,
      windowId,
      parent: { ...f.parent, checkoutRoot: parentCheckoutRoot },
      code: { ...f.code, parentCheckoutRoot },
    });
    if (prepared.status !== "prepared" || prepared.workspace.kind !== "code-worktree")
      throw new Error("expected child");
    const receipt = await f.managedReceipts.load(String(prepared.workspace.worktreeReceiptId));
    if (receipt === undefined) throw new Error("expected receipt");
    const worktreeRoot = receipt.canonicalWorktreePath;
    expect(
      await f.port.verifyExecution({
        requestId,
        parentThreadId,
        repositoryId: f.code.repositoryId,
        repositoryRoot: f.code.repositoryRoot,
        parentCheckoutRoot,
        worktreeRoot,
        executionPolicy: "approval-gated",
        signal,
      }),
    ).toMatchObject({ status: "verified" });
    expect(steps).toEqual([
      `clone ${f.code.repositoryRoot} into ${worktreeRoot}`,
      `setup ${worktreeRoot}`,
    ]);
  });

  it("admits a selected snapshot only after its child copy is recorded complete", async () => {
    let seed: ChildWorktreeSnapshotData | undefined;
    const applied = new Set<string>();
    let copies = 0;
    const f = await fixture({
      sourceSnapshot: async () => ({
        status: "selected",
        ...(seed === undefined ? {} : { snapshot: seed }),
      }),
      applySourceSnapshot: async (receipt) => {
        copies++;
        applied.add(receipt.receiptId);
        return true;
      },
      sourceSnapshotApplied: (receipt) => applied.has(receipt.receiptId),
    });
    seed = decodeChildWorktreeSnapshotData({
      id: requestId,
      baseRevision: f.code.startPoint,
      capturedAt: "2026-11-06T10:00:00.000Z",
      worktree: "b".repeat(40),
      index: "c".repeat(40),
      files: [{ path: "shared.txt", index: "M", worktree: "M" }],
    });
    const prepared = await f.workspace.prepare({
      requestId,
      windowId,
      parent: f.parent,
      code: f.code,
    });
    if (prepared.status !== "prepared" || prepared.workspace.kind !== "code-worktree")
      throw new Error("Expected snapshot child");
    const receipt = await f.managedReceipts.load(String(prepared.workspace.worktreeReceiptId));
    expect(receipt?.seed).toEqual(seed);
    expect(copies).toBe(1);
    expect(
      await f.workspace.confirm({
        requestId,
        windowId,
        parent: f.parent,
        worktreeReceiptId: String(prepared.workspace.worktreeReceiptId),
      }),
    ).toMatchObject({ status: "confirmed" });
    const admitted = await f.workspace.admit({
      requestId,
      windowId,
      parent: f.parent,
      role: "implementation",
      requested: {
        kind: "code-worktree",
        mode: "code",
        worktreeReceiptId: prepared.workspace.worktreeReceiptId,
      },
    });
    expect(admitted).toMatchObject({
      status: "admitted",
      workspace: { source: { id: seed.id, baseRevision: f.code.startPoint } },
    });
  });
  it("refuses a partial snapshot before admission and never reapplies it after a lost preparation reply", async () => {
    let seed: ChildWorktreeSnapshotData | undefined;
    let copies = 0;
    const f = await fixture({
      sourceSnapshot: async () => ({
        status: "selected",
        ...(seed === undefined ? {} : { snapshot: seed }),
      }),
      applySourceSnapshot: async () => {
        copies++;
        return false;
      },
      sourceSnapshotApplied: () => false,
    });
    seed = decodeChildWorktreeSnapshotData({
      id: requestId,
      baseRevision: f.code.startPoint,
      capturedAt: "2026-11-06T10:00:00.000Z",
      worktree: "b".repeat(40),
      index: "c".repeat(40),
      files: [],
    });
    for (let attempt = 0; attempt < 2; attempt++)
      expect(
        await f.workspace.prepare({ requestId, windowId, parent: f.parent, code: f.code }),
      ).toMatchObject({ status: "refused", reason: "stale" });
    expect(copies).toBe(1);
    const receipt = await f.managedReceipts.findActive(
      agentRunChildWorktreeLookup({
        repositoryId: f.code.repositoryId,
        repositoryRoot: f.code.repositoryRoot,
        childThreadId: deriveAgentRunChildWorktreeThreadId(parentThreadId, requestId),
      }),
    );
    if (receipt === undefined) throw new Error("Missing partial fixture");
    expect(
      await f.port.confirm({
        requestId,
        parentThreadId,
        repositoryId: f.code.repositoryId,
        repositoryRoot: f.code.repositoryRoot,
        parentCheckoutRoot: f.code.parentCheckoutRoot,
        startingRevision: f.code.startPoint,
        worktreeReceiptId: receipt.receiptId,
      }),
    ).toMatchObject({ status: "refused" });
    expect(
      await f.port.verifyExecution({
        requestId,
        parentThreadId,
        repositoryId: f.code.repositoryId,
        repositoryRoot: f.code.repositoryRoot,
        parentCheckoutRoot: f.code.parentCheckoutRoot,
        worktreeRoot: receipt.canonicalWorktreePath,
        signal,
      }),
    ).toMatchObject({ status: "refused" });
  });

  it("verifies live child ownership after commits while preserving strict preparation", async () => {
    const f = await fixture();
    const prepared = await f.workspace.prepare({
      requestId,
      windowId,
      parent: f.parent,
      code: f.code,
    });
    if (prepared.status !== "prepared" || prepared.workspace.kind !== "code-worktree")
      throw new Error("expected child");
    const receipt = await f.managedReceipts.load(String(prepared.workspace.worktreeReceiptId));
    if (receipt === undefined) throw new Error("expected receipt");
    const input = {
      requestId,
      parentThreadId,
      repositoryId: f.code.repositoryId,
      repositoryRoot: f.code.repositoryRoot,
      parentCheckoutRoot: f.code.parentCheckoutRoot,
      worktreeRoot: receipt.canonicalWorktreePath,
      signal,
    };
    const before = await f.port.verifyExecution(input);
    expect(before.status).toBe("verified");
    await writeFile(join(receipt.canonicalWorktreePath, "shared.txt"), "child commit\n");
    await execFileAsync("git", ["-C", receipt.canonicalWorktreePath, "add", "shared.txt"]);
    await execFileAsync("git", [
      "-C",
      receipt.canonicalWorktreePath,
      "-c",
      "user.name=Octant Test",
      "-c",
      "user.email=test@octant.local",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-m",
      "child",
    ]);
    await writeFile(join(receipt.canonicalWorktreePath, "shared.txt"), "child pending edit\n");
    expect(await f.port.verifyExecution(input)).toEqual(before);
    expect(
      await f.workspace.confirm({
        requestId,
        windowId,
        parent: f.parent,
        worktreeReceiptId: receipt.receiptId,
      }),
    ).toMatchObject({ status: "refused" });
    expect(await f.port.verifyExecution({ ...input, requestId: siblingRequestId })).toMatchObject({
      status: "refused",
    });
    await execFileAsync("git", [
      "-C",
      receipt.canonicalWorktreePath,
      "checkout",
      "-b",
      "foreign-branch",
    ]);
    expect(await f.port.verifyExecution(input)).toMatchObject({ status: "refused" });
  });

  it("detects replaced child identity and refuses a deleted or symlinked child", async () => {
    const f = await fixture();
    const prepared = await f.workspace.prepare({
      requestId,
      windowId,
      parent: f.parent,
      code: f.code,
    });
    if (prepared.status !== "prepared" || prepared.workspace.kind !== "code-worktree")
      throw new Error("expected child");
    const receipt = await f.managedReceipts.load(String(prepared.workspace.worktreeReceiptId));
    if (receipt === undefined) throw new Error("expected receipt");
    const input = {
      requestId,
      parentThreadId,
      repositoryId: f.code.repositoryId,
      repositoryRoot: f.code.repositoryRoot,
      parentCheckoutRoot: f.code.parentCheckoutRoot,
      worktreeRoot: receipt.canonicalWorktreePath,
      signal,
    };
    const original = await f.port.verifyExecution(input);
    expect(original.status).toBe("verified");
    const moved = `${receipt.canonicalWorktreePath}-moved`;
    await rename(receipt.canonicalWorktreePath, moved);
    expect(await f.port.verifyExecution(input)).toMatchObject({ status: "refused" });
    await symlink(moved, receipt.canonicalWorktreePath);
    expect(await f.port.verifyExecution(input)).toMatchObject({ status: "refused" });
    await rm(receipt.canonicalWorktreePath);
    await cp(moved, receipt.canonicalWorktreePath, { recursive: true });
    const replacement = await f.port.verifyExecution(input);
    expect(replacement.status).toBe("verified");
    expect(replacement).not.toEqual(original);
    await f.managedReceipts.transition(receipt.receiptId, "cleanup-pending");
    expect(await f.port.verifyExecution(input)).toMatchObject({ status: "refused" });
  });

  it("links each child to its recorded workspace and preserves legacy child links", async () => {
    const f = await fixture();
    const input = { requestId, windowId, parent: f.parent, code: f.code };
    const workspace = await prepareAdmittedControlWorkspace({
      ...input,
      role: "implementation",
      workspace: f.workspace,
      parent: {
        parentMode: "code",
        workspaceParent: f.parent,
        codeWorkspace: f.code,
        parentRoute: {
          providerInstanceId: decodeProviderInstanceId("44444444-4444-4444-8444-444444444444"),
          modelId: decodeProviderModelId("fixture"),
        },
        parentAuthority: {
          filesystem: true,
          shell: true,
          git: true,
          network: true,
          tools: true,
          subagents: true,
          executionPolicy: "approval-gated",
          permissionPersistence: "current-session",
        },
        liveAuthority: {
          filesystem: true,
          shell: true,
          git: true,
          network: true,
          tools: true,
          subagents: true,
          executionPolicy: "approval-gated",
          permissionPersistence: "current-session",
        },
      },
    });
    if (workspace.status !== "admitted" || workspace.workspace.kind !== "code-worktree")
      throw new Error("expected admitted Code workspace");
    const context = {
      parentThreadId,
      requestId,
      repositoryId: f.code.repositoryId,
      workspace: workspace.workspace,
    };
    const childId = deriveAgentRunChildWorktreeThreadId(parentThreadId, requestId);
    expect(resolveAgentRunChildWorktreeThreadId(context)).toBe(childId);
    expect(
      resolveAgentRunChildWorktreeThreadId({ ...context, requestId: siblingRequestId }),
    ).toBeUndefined();
    const legacyId = deriveAgentRunChildWorktreeThreadId(parentThreadId);
    expect(
      resolveAgentRunChildWorktreeThreadId({
        ...context,
        workspace: {
          ...context.workspace,
          worktreeRoot: context.workspace.worktreeRoot.replace(childId, legacyId),
        },
      }),
    ).toBe(legacyId);
    expect(
      resolveAgentRunChildWorktreeThreadId({
        ...context,
        workspace: { ...context.workspace, worktreeRoot: context.workspace.checkoutRoot },
      }),
    ).toBeUndefined();
  });

  it("replays a prepared request after receipt expiry without allocating another checkout", async () => {
    const f = await fixture();
    const input = { requestId, windowId, parent: f.parent, code: f.code };
    const first = await f.workspace.prepare(input);
    await f.workspaceReceipts.forgetExpired(Number.MAX_SAFE_INTEGER);
    const restarted = new AgentRunWorkspaceService({
      receipts: new AgentRunWorkspaceReceiptStore({ dataDirectory: join(f.root, "data") }),
      childWorktree: f.port,
    });
    expect(await restarted.prepare(input)).toEqual(first);
  });

  it("admits a child from a managed parent checkout through the server workspace composition", async () => {
    const f = await fixture();
    const preparedParent = await f.workspace.prepare({
      requestId,
      windowId,
      parent: f.parent,
      code: f.code,
    });
    if (preparedParent.status !== "prepared" || preparedParent.workspace.kind !== "code-worktree")
      throw new Error("expected managed parent");
    const receipt = await f.managedReceipts.load(
      String(preparedParent.workspace.worktreeReceiptId),
    );
    if (receipt === undefined) throw new Error("expected parent receipt");
    const checkout = decodeCodeCheckoutIdentity({
      id: receipt.checkoutId,
      repositoryId: receipt.repositoryId,
      kind: "managed-worktree",
      availability: "available",
      ownershipReceiptId: receipt.receiptId,
      head: { kind: "branch", name: receipt.branchIntent, oid: receipt.expectedHead },
      observedAt: receipt.updatedAt,
    });
    const resolveContext = () =>
      resolveAgentRunCodeWorkspaceContext({
        thread: {
          projectId,
          bindingRevisionId,
          repositoryId: receipt.repositoryId,
          checkoutId: receipt.checkoutId,
        },
        repositoryRoot: f.code.repositoryRoot,
        checkout,
        loadManagedReceipt: (id) => f.managedReceipts.load(id),
      });
    const workspace = createAgentRunControlWorkspace(
      f.workspace,
      async (threadId) => {
        expect(threadId).toBe(receipt.threadId);
        const context = await resolveContext();
        return context === undefined ? {} : { checkoutRoot: context.parentCheckoutRoot };
      },
      async () => {
        const code = await resolveContext();
        return code === undefined ? {} : { code };
      },
    );
    const authority: AgentRunAuthority = {
      filesystem: true,
      shell: true,
      git: true,
      network: true,
      tools: true,
      subagents: true,
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
    };
    const result = await prepareAdmittedControlWorkspace({
      requestId: siblingRequestId,
      windowId,
      workspace,
      role: "implementation",
      parent: {
        parentMode: "code",
        parentAuthority: authority,
        liveAuthority: authority,
        // authorizeCreation supplies identity and binding, not a checkout path.
        workspaceParent: { threadId: receipt.threadId, mode: "code", projectId, bindingRevisionId },
        parentRoute: {
          providerInstanceId: decodeProviderInstanceId("44444444-4444-4444-8444-444444444444"),
          modelId: decodeProviderModelId("fixture"),
        },
      },
    });
    expect(result.status).toBe("admitted");
    if (result.status !== "admitted" || result.workspace.kind !== "code-worktree")
      throw new Error("expected admitted child");
    expect(result.workspace.verified).toBe(true);
    expect(result.workspace.worktreeRoot).not.toBe(receipt.canonicalWorktreePath);
    expect(result.workspace.worktreeRoot).not.toBe(f.code.repositoryRoot);
    expect(await readFile(join(result.workspace.worktreeRoot, "shared.txt"), "utf8")).toBe(
      "committed\n",
    );
  });

  it("admits concurrent siblings separately and replays only the same authorized child", async () => {
    const f = await fixture();
    const authority: AgentRunAuthority = {
      filesystem: true,
      shell: true,
      git: true,
      network: true,
      tools: true,
      subagents: true,
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
    };
    const input = {
      requestId,
      windowId,
      workspace: f.workspace,
      role: "implementation" as const,
      parent: {
        parentMode: "code" as const,
        parentAuthority: authority,
        liveAuthority: authority,
        workspaceParent: f.parent,
        codeWorkspace: f.code,
        parentRoute: {
          providerInstanceId: decodeProviderInstanceId("44444444-4444-4444-8444-444444444444"),
          modelId: decodeProviderModelId("fixture"),
        },
      },
    };
    const [first, replay, sibling] = await Promise.all([
      prepareAdmittedControlWorkspace(input),
      prepareAdmittedControlWorkspace(input),
      prepareAdmittedControlWorkspace({ ...input, requestId: siblingRequestId }),
    ]);
    expect(first.status).toBe("admitted");
    expect(replay).toEqual(first);
    expect(sibling.status).toBe("admitted");
    expect(sibling).not.toEqual(first);
  });

  it("refuses sibling, stale, parent-checkout and unavailable receipts before admission", async () => {
    const f = await fixture();
    const prepared = await f.workspace.prepare({
      requestId,
      windowId,
      parent: f.parent,
      code: f.code,
    });
    if (prepared.status !== "prepared" || prepared.workspace.kind !== "code-worktree")
      throw new Error("expected workspace");
    const worktreeReceiptId = String(prepared.workspace.worktreeReceiptId);
    const confirm = { requestId, windowId, parent: f.parent, worktreeReceiptId };
    expect((await f.workspace.confirm(confirm)).status).toBe("confirmed");
    expect(
      await f.workspace.confirm({
        ...confirm,
        parent: { ...f.parent, projectId: "99999999-9999-4999-8999-999999999999" },
      }),
    ).toEqual({ status: "refused", reason: "foreign-project" });
    expect(await f.workspace.confirm({ ...confirm, requestId: siblingRequestId })).toEqual({
      status: "refused",
      reason: "foreign-thread",
    });
    expect(
      await f.workspace.admit({
        ...confirm,
        requestId: siblingRequestId,
        requested: {
          kind: "code-worktree",
          mode: "code",
          worktreeReceiptId: prepared.workspace.worktreeReceiptId,
        },
        role: "implementation",
      }),
    ).toEqual({ status: "refused", reason: "foreign-thread" });
    expect(
      await f.workspace.confirm({
        ...confirm,
        parent: { ...f.parent, bindingRevisionId: "99999999-9999-4999-8999-999999999999" },
      }),
    ).toEqual({ status: "refused", reason: "stale" });
    expect(
      await f.port.confirm({
        requestId: siblingRequestId,
        parentThreadId,
        parentCheckoutRoot: f.code.parentCheckoutRoot,
        repositoryId: f.code.repositoryId,
        repositoryRoot: f.code.repositoryRoot,
        startingRevision: f.code.startPoint,
        worktreeReceiptId,
      }),
    ).toEqual({ status: "refused", reason: "foreign-thread" });
    const receipt = await f.managedReceipts.load(worktreeReceiptId);
    if (receipt === undefined) throw new Error("expected managed receipt");
    expect(
      await f.workspace.confirm({
        ...confirm,
        parent: { ...f.parent, checkoutRoot: receipt.canonicalWorktreePath },
      }),
    ).toEqual({ status: "refused", reason: "parent-checkout" });
    await rm(receipt.canonicalWorktreePath, { recursive: true });
    expect(await f.workspace.confirm(confirm)).toEqual({
      status: "refused",
      reason: "unavailable",
    });
    const grant = await f.workspaceReceipts.load(worktreeReceiptId);
    if (grant === undefined) throw new Error("expected preparation receipt");
    await f.workspaceReceipts.save({ ...grant, expiresAt: 0 });
    expect(await f.workspace.confirm(confirm)).toEqual({ status: "refused", reason: "expired" });
  });

  it("allocates different sibling checkouts and reuses only the same admitted request", async () => {
    const f = await fixture();
    await writeFile(join(f.code.repositoryRoot, "shared.txt"), "parent uncommitted\n");
    const prepare = (id: string) =>
      f.workspace.prepare({ requestId: id, windowId, parent: f.parent, code: f.code });
    const first = await prepare(requestId);
    const sibling = await prepare(siblingRequestId);
    expect(first.status).toBe("prepared");
    expect(sibling.status).toBe("prepared");
    if (
      first.status !== "prepared" ||
      first.workspace.kind !== "code-worktree" ||
      sibling.status !== "prepared" ||
      sibling.workspace.kind !== "code-worktree"
    )
      throw new Error("expected child workspaces");
    expect(sibling.workspace.worktreeReceiptId).not.toBe(first.workspace.worktreeReceiptId);
    expect(await prepare(requestId)).toEqual(first);
    const [one, two] = await Promise.all([
      f.managedReceipts.load(String(first.workspace.worktreeReceiptId)),
      f.managedReceipts.load(String(sibling.workspace.worktreeReceiptId)),
    ]);
    if (one === undefined || two === undefined) throw new Error("expected managed receipts");
    expect(one.canonicalWorktreePath).not.toBe(two.canonicalWorktreePath);
    expect(one.branchIntent).not.toBe(two.branchIntent);
    expect(one.expectedHead).toBe(f.code.startPoint);
    expect(two.source?.resolvedHead).toBe(f.code.startPoint);
    expect(await readFile(join(one.canonicalWorktreePath, "shared.txt"), "utf8")).toBe(
      "committed\n",
    );
    await writeFile(join(one.canonicalWorktreePath, "shared.txt"), "first child only\n");
    expect(await readFile(join(two.canonicalWorktreePath, "shared.txt"), "utf8")).toBe(
      "committed\n",
    );
    expect(await readFile(join(f.code.repositoryRoot, "shared.txt"), "utf8")).toBe(
      "parent uncommitted\n",
    );
  });
});

describe("a child run's parent checkout", () => {
  it("is not resolved while the parent's worktree is cleaned up or being cleaned up", async () => {
    const checkout = decodeCodeCheckoutIdentity({
      id: "99000000-0000-4000-8000-000000000001",
      repositoryId: `repo_${"a".repeat(64)}`,
      kind: "managed-worktree",
      availability: "available",
      ownershipReceiptId: "99000000-0000-4000-8000-000000000002",
      head: { kind: "branch", name: "octant/parent", oid: "a".repeat(40) },
      observedAt: "2026-11-25T12:00:00.000Z",
    });
    const resolve = (state: "ready" | "cleanup-pending" | "reclaimed" | "restoring") =>
      resolveAgentRunCodeWorkspaceContext({
        thread: {
          projectId,
          bindingRevisionId,
          repositoryId: `repo_${"a".repeat(64)}`,
          checkoutId: "99000000-0000-4000-8000-000000000001",
        },
        repositoryRoot: "/workspace/repository",
        checkout,
        loadManagedReceipt: async () => ({
          canonicalRepositoryPath: "/workspace/repository",
          canonicalWorktreePath: "/workspace/.octant-worktrees/parent",
          state,
        }),
      });
    await expect(resolve("ready")).resolves.toMatchObject({
      parentCheckoutRoot: "/workspace/.octant-worktrees/parent",
    });
    for (const state of ["cleanup-pending", "reclaimed", "restoring"] as const) {
      await expect(resolve(state), state).resolves.toBeUndefined();
    }
  });

  it("prepares, confirms, verifies, and resolves a child worktree in a custom location even after the location setting changes", async () => {
    const f = await fixture();
    const customLocation = join(f.root, "custom-worktrees");
    let configuredLocation: string | undefined = customLocation;
    const ports = createManagedWorktreeNodePorts();
    const service = new ManagedWorktreeService({
      grants: new ManagedRootGrantStore(),
      receipts: f.managedReceipts,
      ...ports,
      authority: { observeCleanupEligibility: async () => ({ status: "unavailable" }) },
      worktreeBaseDirectory: () => configuredLocation,
    });
    const port = createAgentRunChildWorktreePort({
      service,
      repository: ports.repository,
      observeExecutionIdentity: observeManagedWorktreeExecutionIdentity,
      loadReceipt: (id) => f.managedReceipts.load(id),
      findActive: (lookup) => f.managedReceipts.findActive(lookup),
    });
    const workspace = new AgentRunWorkspaceService({
      receipts: f.workspaceReceipts,
      childWorktree: port,
    });

    const prepared = await workspace.prepare({
      requestId,
      windowId,
      parent: f.parent,
      code: f.code,
    });
    if (prepared.status !== "prepared" || prepared.workspace.kind !== "code-worktree") {
      throw new Error(`expected prepared custom child worktree, got ${prepared.status}`);
    }
    const canonicalCustom = await realpath(customLocation);

    // Clear the location setting after creation; confirm, verifyExecution, ownedHead,
    // preparationReceipt, and child thread id resolution must all keep working.
    configuredLocation = undefined;
    const confirmed = await port.confirm({
      requestId,
      parentThreadId,
      repositoryId: f.code.repositoryId,
      repositoryRoot: f.code.repositoryRoot,
      parentCheckoutRoot: f.code.parentCheckoutRoot,
      startingRevision: f.code.startPoint,
      worktreeReceiptId: prepared.workspace.worktreeReceiptId,
    });
    if (confirmed.status !== "confirmed") {
      throw new Error(`expected confirmed custom child worktree, got ${confirmed.status}`);
    }
    expect(confirmed.worktreeRoot.startsWith(canonicalCustom)).toBe(true);

    const verified = await port.verifyExecution({
      requestId,
      parentThreadId,
      repositoryId: f.code.repositoryId,
      repositoryRoot: f.code.repositoryRoot,
      parentCheckoutRoot: f.code.parentCheckoutRoot,
      worktreeRoot: confirmed.worktreeRoot,
      signal: new AbortController().signal,
    });
    expect(verified.status).toBe("verified");

    const head = await port.ownedHead({
      requestId,
      parentThreadId,
      repositoryId: f.code.repositoryId,
      repositoryRoot: f.code.repositoryRoot,
      worktreeRoot: confirmed.worktreeRoot,
      signal: new AbortController().signal,
    });
    expect(head).toBe(f.code.startPoint);

    const prepReceipt = await port.preparationReceipt({
      requestId,
      parentThreadId,
      repositoryId: f.code.repositoryId,
      repositoryRoot: f.code.repositoryRoot,
      parentCheckoutRoot: f.code.parentCheckoutRoot,
    });
    expect(prepReceipt?.canonicalWorktreePath).toBe(confirmed.worktreeRoot);

    const resolvedChildId = resolveAgentRunChildWorktreeThreadId({
      parentThreadId,
      requestId,
      repositoryId: f.code.repositoryId,
      workspace: {
        kind: "code-worktree",
        mode: "code",
        projectId: decodeProjectId(projectId),
        checkoutRoot: confirmed.checkoutRoot,
        worktreeRoot: confirmed.worktreeRoot,
        verified: true,
      },
    });
    expect(resolvedChildId).toBe(deriveAgentRunChildWorktreeThreadId(parentThreadId, requestId));
  });
});
