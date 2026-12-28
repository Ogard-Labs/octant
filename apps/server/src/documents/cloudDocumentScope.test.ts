import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeCodeCheckoutIdentity,
  decodeThreadWithCheckout,
  decodeProjectId,
  decodeWindowId,
  decodeWindowWorkspace,
  decodeThreadWithFolderGrant,
  type ProviderExecutionPolicy,
  type FolderThreadAccess,
} from "@octant/contracts";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { approvedWorkingFolderChoices } from "../approvedWorkingFolders";
import { physicalDirectoryIdentity } from "../threadWorkingDirectoryAuthority";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { createCloudDocumentScopeResolver } from "./cloudDocumentScope";
import { documentTask, now, windowId, workspaceFor } from "./cloudDocumentScope.test-support";

function fixture(mode: "work" | "code", worktree?: "existing-worktree" | "managed-worktree") {
  const { work, code, checkout, context, owner } = documentTask(mode, undefined, worktree);
  const state = {
    work,
    code,
    checkout,
    project: owner,
    workspace: workspaceFor(context),
    current: true,
    canOpen: true,
    enabled: true,
    running: undefined as FolderThreadAccess | undefined,
    effective: "approval-gated" as ProviderExecutionPolicy,
  };
  const verifyCheckout = vi.fn<
    Parameters<typeof createCloudDocumentScopeResolver>[0]["verifyCheckout"]
  >(async () => ({
    rootPath: owner.binding.canonicalRoot,
    rootIdentity: { device: "1", inode: "2" },
    current: () => true,
  }));
  const admit = createCloudDocumentScopeResolver({
    verifyCheckout,
    persistence: {
      readProject: () => state.project,
      readWindowWorkspace: () => ({
        workspace: state.workspace,
        aggregateVersion: state.workspace.version,
      }),
      readThreadWithCheckout: () => state.code,
      readCodeCheckout: () => state.checkout,
    },
    canUseWindow: () => state.current,
    canOpen: () => state.canOpen,
    modeEnabled: () => state.enabled,
    readWork: () => state.work,
    runningWork: () => state.running,
    effectiveCode: () => state.effective,
  });
  const check = (id = windowId) => admit(id, context, new AbortController().signal);
  return {
    state,
    context,
    verifyCheckout,
    check,
    resolve: async (id = windowId) => (await check(id))?.(),
  };
}

describe.each(["work", "code"] as const)("a person's active %s cloud document scope", (mode) => {
  it("keeps the host person and binding stable when reopening from a newly authenticated window", async () => {
    const { state, context, resolve } = fixture(mode);
    const original = await resolve();
    expect(original).toMatchObject({
      actor: "person",
      principalId: OCTANT_LOCAL_ACTOR_ID,
      mode,
      threadId: context.threadId,
      projectId: context.projectId,
      plan: false,
    });
    expect(original?.bindingId).toMatch(/^[a-f0-9]{64}$/);
    const next = decodeWindowId(randomUUID());
    expect(await resolve(next)).toBeUndefined();
    state.workspace = workspaceFor(context, next);
    expect(await resolve(next)).toEqual(original);
  });

  it("refuses lost window or thread authority, disabled modes and stale panes", async () => {
    const { state, context, resolve } = fixture(mode);
    for (const key of ["current", "canOpen", "enabled"] as const) {
      state[key] = false;
      expect(await resolve()).toBeUndefined();
      state[key] = true;
    }
    state.workspace = { ...state.workspace, activeMode: "chat" };
    expect(await resolve()).toBeUndefined();
    state.workspace = workspaceFor({ ...context, projectId: decodeProjectId(randomUUID()) });
    expect(await resolve()).toBeUndefined();
    state.workspace = workspaceFor(documentTask(mode).context);
    state.workspace = { ...state.workspace, contextByMode: workspaceFor(context).contextByMode };
    expect(await resolve()).toBeUndefined();
  });

  it("honors the selected pane's Project and refuses the same thread once focus moves", async () => {
    const { state, resolve } = fixture(mode);
    const first = workspaceFor(documentTask(mode).context);
    const paneId = randomUUID();
    state.workspace = decodeWindowWorkspace({
      ...first,
      layouts: {
        ...first.layouts,
        [mode]: {
          kind: "split",
          nodeId: randomUUID(),
          orientation: "horizontal",
          ratio: 0.5,
          first: first.layouts[mode],
          second: {
            ...state.workspace.layouts[mode],
            paneId,
            nodeId: randomUUID(),
            context: state.workspace.contextByMode[mode],
          },
        },
      },
      activePaneIds: { ...first.activePaneIds, [mode]: paneId },
    });
    expect((await resolve())?.projectId).toBe(state.project.id);
    state.workspace = { ...state.workspace, activePaneIds: first.activePaneIds };
    expect(await resolve()).toBeUndefined();
  });

  it("refuses a remote surface even when it names an otherwise matching local thread", async () => {
    const { state, resolve } = fixture(mode);
    const pane = state.workspace.layouts[mode];
    if (pane.kind !== "pane") throw new Error("Expected a single pane");
    state.workspace = decodeWindowWorkspace({
      ...state.workspace,
      layouts: {
        ...state.workspace.layouts,
        [mode]: { ...pane, surface: { ...pane.surface, hostId: "remote" } },
      },
    });
    expect(await resolve()).toBeUndefined();
  });

  it("refuses an inactive Project or thread, Done and stale binding revisions", async () => {
    const { state, resolve } = fixture(mode);
    const { project, work, code } = state;
    state.project = { ...project, lifecycle: "archived" };
    expect(await resolve()).toBeUndefined();
    state.project = {
      ...project,
      bindingHistory: [
        { ...project.bindingHistory[0], currentBinding: { canonicalRoot: "/different" } },
      ],
    };
    expect(await resolve()).toBeUndefined();
    state.project = project;
    for (const change of [
      { lifecycle: "archived" },
      { markedDoneAt: now },
      { completedAt: now },
      { bindingRevisionId: randomUUID() },
      { projectId: randomUUID() },
    ]) {
      state.work = decodeThreadWithFolderGrant({ ...work, ...change });
      state.code = decodeThreadWithCheckout({ ...code, ...change });
      expect(await resolve()).toBeUndefined();
    }
    state.code = code;
    state.work = { ...work, completionConfirmed: true };
    if (mode === "work") expect(await resolve()).toBeUndefined();
  });

  it("retains Plan from either the thread or the running turn", async () => {
    const { state, resolve } = fixture(mode);
    state.effective = "plan";
    state.running = "plan";
    expect((await resolve())?.plan).toBe(true);
    state.effective = "full-access";
    state.running = "full-access";
    state.work = { ...state.work, access: "plan" };
    state.code = { ...state.code, executionPolicy: "plan" };
    expect((await resolve())?.plan).toBe(true);
  });

  it("invalidates references when the selected folder changes and refuses a removed folder", async () => {
    const { state, resolve } = fixture(mode);
    const before = await resolve();
    const folder = approvedWorkingFolderChoices(state.project).find(({ kind }) => kind === "extra");
    if (!folder) throw new Error("Missing extra folder");
    state.work = { ...state.work, workingFolderId: folder.id };
    state.code = { ...state.code, workingFolderId: folder.id };
    expect(await resolve()).toBeDefined();
    expect((await resolve())?.bindingId).not.toBe(before?.bindingId);
    state.project = { ...state.project, extraFolders: [] };
    expect(await resolve()).toBeUndefined();
  });
});

it("refuses an unbound, remote, unavailable or mismatched Code checkout", async () => {
  const { state, resolve, context } = fixture("code");
  if (context.mode !== "code") throw new Error("Missing Code context");
  const original = state.checkout;
  for (const change of [
    { id: randomUUID() },
    { kind: "remote-root" },
    { availability: "waiting" },
    { repositoryId: "repo_" + "b".repeat(64) },
  ]) {
    state.checkout = decodeCodeCheckoutIdentity({ ...original, ...change });
    expect(await resolve()).toBeUndefined();
  }
  state.checkout = original;
  state.code = decodeThreadWithCheckout({ ...state.code, checkoutId: randomUUID() });
  expect(await resolve()).toBeUndefined();
});

it.each(["managed-worktree", "existing-worktree"] as const)(
  "binds the verified %s and loses access if its folder is removed or replaced",
  async (kind) => {
    const { state, check, verifyCheckout } = fixture("code", kind);
    const directory = await realpath(await mkdtemp(join(tmpdir(), "octant-document-checkout-")));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const rootPath = join(directory, "checkout");
    await mkdir(rootPath);
    verifyCheckout.mockImplementation(async () => {
      const identity = physicalDirectoryIdentity(rootPath);
      if (!identity) return;
      const [device, inode] = identity.split(":");
      if (!device || !inode) throw new Error("Missing checkout identity");
      return {
        rootPath,
        rootIdentity: { device, inode },
        current: () => physicalDirectoryIdentity(rootPath) === identity,
      };
    });
    const retained = await check();
    expect(verifyCheckout).toHaveBeenCalledWith(
      windowId,
      state.code,
      state.checkout,
      expect.any(AbortSignal),
    );
    const original = retained?.();
    expect(original).toBeDefined();
    await rename(rootPath, join(directory, "retired"));
    expect(retained?.()).toBeUndefined();
    expect(await check()).toBeUndefined();
    await mkdir(rootPath);
    expect(retained?.()).toBeUndefined();
    const replacement = await check();
    expect(replacement?.()).toBeDefined();
    expect(replacement?.()?.bindingId).not.toBe(original?.bindingId);
    if (kind === "managed-worktree") {
      state.checkout = decodeCodeCheckoutIdentity({
        ...state.checkout,
        ownershipReceiptId: randomUUID(),
      });
      expect(replacement?.()).toBeUndefined();
    }
  },
);
