import type { ThreadRoute } from "@octant/contracts/thread-route";
import { randomBytes } from "node:crypto";
import {
  decodeAgentRunParentThreadId,
  decodeAgentRunRequestId,
  decodeThreadWithoutFolder,
  decodeThreadId,
  type ThreadId,
  decodeThreadWithCheckout,
  decodeLayoutNodeId,
  decodePaneId,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeWindowId,
  decodeWorkspaceTab,
  decodeWorkspaceTabId,
  decodeThreadWithFolderGrant,
  type Project,
  type ProviderExecutionPolicy,
  type WindowWorkspace,
  type FolderThreadAccess,
  type WorkspaceLayoutNode,
  type WorkspaceTab,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import {
  clampAgentRunAuthority,
  clampTurnAccessPosture,
  contextKeyForProject,
  defaultWindowWorkspace,
  type WindowReach,
} from "@octant/domain";
import { describe, expect, it, vi } from "vitest";
import { WINDOW_AUTHORITY_TTL_MS, WindowAuthorityStore } from "../windowAuthorityStore";
import { CodeSessionAuthorityStore } from "../checkout/codeSessionAuthorityStore";
import { createNativeHarnessComposition } from "../harness/nativeHarnessComposition";
import { codeParentActiveTurnFrom } from "../wiring/authority";
import { authorizeScopedAgentRunCreation } from "../wiring/agentRuns";
import { startAgentRunDelegation, type AgentRunDelegationOptions } from "./agentRunDelegation";
import { startRemoteAgentRunDelegation } from "./agentRunRemoteDelegation";
import { resolveAgentRunControlFacts } from "./agentRunControlService";
import {
  boundAgentRunLiveAuthority,
  layoutContainsAgentRunThread,
  parentRunsAtFullAccess,
  scheduledAgentRunLiveAuthority,
} from "./authorizeAgentRunCreation";

const now = "2026-08-29T12:00:00.000Z";
const ids = {
  window: decodeWindowId("00000000-0000-4000-8000-00000000a001"),
  chat: decodeThreadId("00000000-0000-4000-8000-00000000a010"),
  work: decodeThreadId("00000000-0000-4000-8000-00000000a020"),
  code: decodeThreadId("00000000-0000-4000-8000-00000000a030"),
  project: decodeProjectId("00000000-0000-4000-8000-00000000a040"),
  otherProject: decodeProjectId("00000000-0000-4000-8000-00000000a041"),
  binding: "00000000-0000-4000-8000-00000000a050",
  provider: "00000000-0000-4000-8000-00000000a060",
  tab: decodeWorkspaceTabId("00000000-0000-4000-8000-00000000a070"),
  pane: decodePaneId("00000000-0000-4000-8000-00000000a071"),
  node: decodeLayoutNodeId("00000000-0000-4000-8000-00000000a072"),
};

function parentId(threadId: string) {
  return decodeAgentRunParentThreadId(threadId);
}

function paneWith(surface: WorkspaceTab): WorkspaceLayoutNode {
  return {
    kind: "pane",
    nodeId: ids.node,
    paneId: ids.pane,
    surface,
  };
}

function withSurface(
  workspace: WindowWorkspace,
  mode: ThreadRoute,
  surface: Parameters<typeof paneWith>[0],
): WindowWorkspace {
  return {
    ...workspace,
    layouts: { ...workspace.layouts, [mode]: paneWith(surface) },
    activePaneIds: { ...workspace.activePaneIds, [mode]: ids.pane },
  };
}

function folderlessThread() {
  return decodeThreadWithoutFolder({
    id: ids.chat,
    title: "Planning",
    lifecycle: "active",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be useful.",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function folderThread() {
  return decodeThreadWithFolderGrant({
    id: ids.work,
    projectId: ids.project,
    title: "Brief",
    lifecycle: "active",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function checkoutThread(executionPolicy: ProviderExecutionPolicy = "approval-gated") {
  return decodeThreadWithCheckout({
    id: ids.code,
    projectId: ids.project,
    bindingRevisionId: ids.binding,
    repositoryId: `repo_${"d".repeat(64)}`,
    checkoutId: "00000000-0000-4000-8000-00000000a080",
    title: "Implement",
    lifecycle: "active",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    executionPolicy,
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/x",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "development",
      outcomeKind: "opened-pr",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function workProject(): Project {
  return {
    id: ids.project,
    name: "Knowledge",
    type: "work",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: now,
    updatedAt: now,
    binding: { canonicalRoot: "/home/folder" },
    bindingHistory: [
      {
        revisionId: ids.binding,
        revision: 1,
        currentBinding: { canonicalRoot: "/home/folder" },
        actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-00000000a090" },
        changedAt: now,
      },
    ],
  } as unknown as Project;
}

function authorize(input: {
  readonly workspace?: WindowReach;
  readonly device?: "full" | "restricted";
  readonly purged?: boolean;
  readonly chat?: ReturnType<typeof folderlessThread>;
  readonly work?: ReturnType<typeof folderThread>;
  readonly code?: ReturnType<typeof checkoutThread>;
  readonly project?: Project;
  readonly parentThreadId: string;
  readonly authority?: CodeSessionAuthorityStore;
  readonly activeTurn?: (
    thread: ReturnType<typeof checkoutThread>,
  ) => ReturnType<typeof checkoutThread>;
  /** The driver kind of the parent thread's provider instance. */
  readonly parentDriverKind?: string;
  /** The driver kind by provider instance id, where instances differ. */
  readonly driverKindFor?: (providerInstanceId: string) => string | undefined;
  /** The provider the thread's running turn holds, when one is running. */
  readonly liveProvider?: string;
  /** Strict as the host resolves it for the parent; absent is Strict. */
  readonly strict?: boolean;
  /** The level the Work parent's running turn holds, when one is running. */
  readonly runningFolderTurnAccess?: FolderThreadAccess;
  /** Whether the Work parent's running turn started with the kept sandbox. */
  readonly runningFolderTurnSandbox?: boolean;
}) {
  return authorizeScopedAgentRunCreation({
    persistence: {
      connection: { prepare: () => ({ get: () => (input.purged ? {} : undefined) }) },
      readProviderInstance: (providerInstanceId: string) => {
        const driverKind =
          input.driverKindFor?.(String(providerInstanceId)) ?? input.parentDriverKind;
        return driverKind === undefined ? undefined : { driverKind };
      },
      readThread: (id: ThreadId) => {
        const matches = [input.chat, input.work, input.code].filter((thread) => thread?.id === id);
        return matches.length === 1 ? matches[0] : undefined;
      },
      readProject: () =>
        input.project ??
        (input.code === undefined ? undefined : { type: "code", lifecycle: "active" }),
    } as never,
    readWindowReach: () => input.workspace,
    parentThreadId: parentId(input.parentThreadId),
    windowId: String(ids.window),
    isPairedDeviceScope: () => input.device !== undefined,
    isRestrictedDeviceScope: () => input.device === "restricted",
    codeSessionAuthority: input.authority ?? new CodeSessionAuthorityStore(),
    ...(input.activeTurn === undefined ? {} : { activeTurn: input.activeTurn }),
    liveTurnProvider: () =>
      input.liveProvider === undefined ? undefined : decodeProviderInstanceId(input.liveProvider),
    ...(input.strict === undefined ? {} : { strict: () => input.strict === true }),
    runningFolderTurnAccess: () => input.runningFolderTurnAccess,
    runningFolderTurnSandbox: () => input.runningFolderTurnSandbox,
  });
}

/** What the host's running-turn lookup returns for a turn that holds `posture`. */
const turnHolding =
  (posture: ProviderExecutionPolicy) => (thread: ReturnType<typeof checkoutThread>) =>
    decodeThreadWithCheckout({
      ...thread,
      executionPolicy: clampTurnAccessPosture({
        requested: posture,
        thread: thread.executionPolicy,
      }),
    });

describe("live child execution authority", () => {
  it("expires a cached child execution window without waiting for renderer authentication", () => {
    const startedAt = Date.parse(now);
    const clock = vi.spyOn(Date, "now").mockReturnValue(startedAt);
    try {
      const authority = new CodeSessionAuthorityStore();
      const otherWindow = decodeWindowId("00000000-0000-4000-8000-00000000a002");
      const requestId = decodeAgentRunRequestId("00000000-0000-4000-8000-00000000a003");
      const otherRequestId = decodeAgentRunRequestId("00000000-0000-4000-8000-00000000a004");
      const parentThreadId = parentId(ids.code);
      const executionWindows = new Map([
        [requestId, { windowId: ids.window, parentThreadId }],
        [otherRequestId, { windowId: otherWindow, parentThreadId }],
      ]);
      const revoked: string[] = [];
      const windowAuthorityStore = new WindowAuthorityStore((windowId) => {
        revoked.push(String(windowId));
        authority.revokeWindow(windowId);
        for (const [request, binding] of executionWindows) {
          if (String(binding.windowId) === String(windowId)) executionWindows.delete(request);
        }
      });
      windowAuthorityStore.register({
        windowId: ids.window,
        capability: randomBytes(32).toString("base64url"),
        now: startedAt,
      });
      windowAuthorityStore.register({
        windowId: otherWindow,
        capability: randomBytes(32).toString("base64url"),
        now: startedAt + 1_000,
      });
      authority.grantFullAccess(ids.window, ids.code);
      authority.grantFullAccess(otherWindow, ids.code);
      const readWindowWorkspace = vi.fn(() => undefined);
      const persistence = {
        readThreadWithCheckout: () => checkoutThread(),
        readThreadWithoutFolder: () => undefined,
        readWindowWorkspace,
      };
      const input = {
        persistence,
        run: { requestId, parentThreadId, routingReceipt: { mode: "code" as const } },
        executionWindows,
        codeSessionAuthority: authority,
        windowAuthorityStore,
      };

      clock.mockReturnValue(startedAt + WINDOW_AUTHORITY_TTL_MS - 1);
      expect(boundAgentRunLiveAuthority(input)?.executionPolicy).toBe("full-access");
      expect(revoked).toEqual([]);
      expect(readWindowWorkspace).not.toHaveBeenCalled();

      // No authentication or window listing happens between these reads.
      clock.mockReturnValue(startedAt + WINDOW_AUTHORITY_TTL_MS);
      expect(boundAgentRunLiveAuthority(input)?.executionPolicy).toBe("approval-gated");
      expect(revoked).toEqual([String(ids.window)]);
      expect(executionWindows.has(requestId)).toBe(false);
      expect(authority.effectiveThread(ids.window, checkoutThread()).executionPolicy).toBe(
        "approval-gated",
      );
      expect(
        boundAgentRunLiveAuthority({ ...input, run: { ...input.run, requestId: otherRequestId } })
          ?.executionPolicy,
      ).toBe("full-access");
      expect(executionWindows.has(otherRequestId)).toBe(true);
      expect(readWindowWorkspace).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });

  it("gives a helper of a sandboxed Full access parent Accept edits, so it stays inside the sandbox", () => {
    const sandboxedParent = {
      ...checkoutThread(),
      executionPolicy: "full-access" as const,
      permissionPersistence: "project-default" as const,
      fullAccessSandbox: true,
    };
    const grant = scheduledAgentRunLiveAuthority({
      persistence: { readThreadWithCheckout: () => sandboxedParent } as never,
      run: { parentThreadId: parentId(ids.code), routingReceipt: { mode: "code" } } as never,
    });
    expect(grant?.executionPolicy).toBe("auto-accept-edits");
    const openParent = {
      ...checkoutThread(),
      executionPolicy: "full-access" as const,
      permissionPersistence: "current-session" as const,
    };
    expect(
      scheduledAgentRunLiveAuthority({
        persistence: { readThreadWithCheckout: () => openParent } as never,
        run: { parentThreadId: parentId(ids.code), routingReceipt: { mode: "code" } } as never,
      })?.executionPolicy,
    ).toBe("full-access");
  });

  it("never lends a helper the approvals its Full access parent keeps, so it can start", () => {
    const grant = scheduledAgentRunLiveAuthority({
      persistence: {
        readThreadWithCheckout: () => ({
          ...checkoutThread(),
          executionPolicy: "full-access" as const,
          permissionPersistence: "project-default" as const,
        }),
      } as never,
      run: { parentThreadId: parentId(ids.code), routingReceipt: { mode: "code" } } as never,
    });
    expect(grant).toMatchObject({
      executionPolicy: "full-access",
      permissionPersistence: "current-session",
    });
  });

  it("holds a helper at Accept edits within an Auto parent, and refuses it once the parent drops to Ask first", () => {
    const helper = {
      filesystem: true,
      shell: true,
      git: true,
      network: true,
      tools: true,
      subagents: true,
      executionPolicy: "auto-accept-edits" as const,
      permissionPersistence: "current-session" as const,
      reviewer: "octant-shield" as const,
    };
    const run = {
      parentThreadId: parentId(ids.code),
      routingReceipt: { mode: "code" },
      authority: helper,
    } as never;
    const ceilingUnder = (fields: { autoApprove: boolean }) =>
      scheduledAgentRunLiveAuthority({
        persistence: {
          readThreadWithCheckout: () => ({
            ...checkoutThread(),
            executionPolicy: "approval-gated" as const,
            permissionPersistence: "current-session" as const,
            ...fields,
          }),
        } as never,
        run,
      });
    const underAuto = ceilingUnder({ autoApprove: true });
    if (underAuto === undefined) throw new Error("The Auto parent should be readable.");
    expect(
      clampAgentRunAuthority({ parentAuthority: underAuto, requestedAuthority: helper }),
    ).toEqual(helper);
    const underAskFirst = ceilingUnder({ autoApprove: false });
    if (underAskFirst === undefined) throw new Error("The Ask first parent should be readable.");
    expect(() =>
      clampAgentRunAuthority({ parentAuthority: underAskFirst, requestedAuthority: helper }),
    ).toThrow();
  });

  it("refuses a helper held at Accept edits under an Auto Work parent once Strict is on", () => {
    // No shell, Git or network, so only the level decides under Strict.
    const helper = {
      filesystem: true,
      shell: false,
      git: false,
      network: false,
      tools: true,
      subagents: true,
      executionPolicy: "auto-accept-edits" as const,
      permissionPersistence: "current-session" as const,
    };
    const ceilingUnder = (strict: boolean) =>
      scheduledAgentRunLiveAuthority({
        persistence: {} as never,
        readThreadWithFolderGrant: () => ({ ...folderThread(), access: "auto" as const }),
        strict: () => strict,
        run: {
          parentThreadId: parentId(ids.code),
          routingReceipt: { mode: "work" },
          authority: helper,
        } as never,
      });
    const open = ceilingUnder(false);
    if (open === undefined) throw new Error("The Auto Work parent should be readable.");
    expect(clampAgentRunAuthority({ parentAuthority: open, requestedAuthority: helper })).toEqual(
      expect.objectContaining({ executionPolicy: "auto-accept-edits" }),
    );
    const strict = ceilingUnder(true);
    if (strict === undefined) throw new Error("The Strict Work parent should be readable.");
    expect(() =>
      clampAgentRunAuthority({ parentAuthority: strict, requestedAuthority: helper }),
    ).toThrow();
  });

  it("uses only the admitted window's session grant without requiring a visible parent tab", () => {
    const authority = new CodeSessionAuthorityStore();
    const otherWindow = decodeWindowId("00000000-0000-4000-8000-00000000a002");
    const readWindowWorkspace = vi.fn(() => undefined);
    const input = {
      persistence: { readThreadWithCheckout: () => checkoutThread(), readWindowWorkspace } as never,
      run: { parentThreadId: parentId(ids.code), routingReceipt: { mode: "code" } } as never,
      executionWindow: { windowId: ids.window, codeSessionAuthority: authority },
    };
    authority.grantFullAccess(otherWindow, ids.code);
    expect(scheduledAgentRunLiveAuthority(input)?.executionPolicy).toBe("approval-gated");
    authority.grantFullAccess(ids.window, ids.code);
    expect(scheduledAgentRunLiveAuthority(input)?.executionPolicy).toBe("full-access");
    expect(readWindowWorkspace).not.toHaveBeenCalled();
    authority.revokeWindow(ids.window);
    expect(scheduledAgentRunLiveAuthority(input)?.executionPolicy).toBe("approval-gated");
    authority.grantFullAccess(ids.window, ids.code);
    const { executionWindow: _, ...afterRestart } = input;
    expect(scheduledAgentRunLiveAuthority(afterRestart)?.executionPolicy).toBe("approval-gated");
    expect(
      scheduledAgentRunLiveAuthority({
        ...input,
        persistence: {
          readThreadWithCheckout: () => ({ ...checkoutThread(), lifecycle: "archived" }),
        } as never,
      }),
    ).toBeUndefined();
  });
});

function workspaceFor(thread: ReturnType<typeof checkoutThread>) {
  return withSurface(
    {
      ...defaultWindowWorkspace(ids.window),
      contextByMode: {
        ...defaultWindowWorkspace(ids.window).contextByMode,
        code: contextKeyForProject("code", LOCAL_HOST_ID, ids.project, "/repo"),
      },
    },
    "code",
    decodeWorkspaceTab({
      kind: "thread",
      id: ids.tab,
      threadId: thread.id,
      mode: "code",
      title: thread.title,
    }),
  );
}

describe("authorizeAgentRunCreation", () => {
  it("refuses creation when the window has no persisted workspace", () => {
    expect(
      authorize({
        parentThreadId: String(ids.chat),
        chat: folderlessThread(),
      }),
    ).toBeUndefined();
  });

  it("never picks one grant when two historical parents share an ID", () => {
    const chat = folderlessThread();
    const code = { ...checkoutThread("full-access"), id: chat.id };
    const input = { chat, code, parentThreadId: chat.id, workspace: workspaceFor(code) };
    expect(authorize(input)).toBeUndefined();
    expect(authorize({ ...input, device: "full" })).toBeUndefined();
  });

  it("checks the running grant only for the resolved parent", () => {
    const work = folderThread();
    const code = checkoutThread("full-access");
    const grants = {
      persistence: {
        readThread: (id: ThreadId) => [work, code].find((thread) => thread.id === id),
      },
      runningFolderTurnAccess: () => "full-access" as const,
      codeParentActiveTurn: turnHolding("plan"),
    };
    expect(parentRunsAtFullAccess(grants, work.id)).toBe(true);
    expect(parentRunsAtFullAccess(grants, code.id)).toBe(false);
    expect(parentRunsAtFullAccess(grants, ids.chat)).toBe(false);
  });

  it("uses a Full device's host-resolved parent and preserves each mode's live ceiling", () => {
    expect(
      authorize({
        parentThreadId: ids.chat,
        chat: folderlessThread(),
        device: "full",
      })?.liveAuthority.executionPolicy,
    ).toBe("plan");
    expect(
      authorize({
        parentThreadId: ids.work,
        work: folderThread(),
        project: workProject(),
        device: "full",
        runningFolderTurnAccess: "plan",
      })?.liveAuthority.executionPolicy,
    ).toBe("plan");
    const code = {
      parentThreadId: ids.code,
      code: checkoutThread("full-access"),
      activeTurn: turnHolding("plan"),
    };
    expect(
      authorize({
        ...code,
        device: "full",
      })?.liveAuthority.executionPolicy,
    ).toBe("plan");
    expect(
      authorize({
        ...code,
        device: "full",
        project: workProject(),
      }),
    ).toBeUndefined();
    expect(
      authorize({
        ...code,
        device: "restricted",
      }),
    ).toBeUndefined();
    expect(
      authorize({
        parentThreadId: ids.chat,
        chat: decodeThreadWithoutFolder({
          ...folderlessThread(),
          toolsOff: true,
          restartContinuationOff: true,
        }),
        device: "full",
      }),
    ).toBeUndefined();
  });

  it("authorizes a Chat parent that the window layout currently contains", () => {
    const thread = folderlessThread();
    const workspace = withSurface(
      defaultWindowWorkspace(ids.window),
      "chat",
      decodeWorkspaceTab({
        kind: "thread",
        id: ids.tab,
        threadId: thread.id,
        mode: "chat",
        title: thread.title,
      }),
    );
    const facts = authorize({
      workspace,
      chat: thread,
      parentThreadId: String(thread.id),
    });
    expect(facts?.parentMode).toBe("chat");
    expect(facts?.workspaceParent).toEqual({ threadId: String(thread.id), mode: "chat" });
    expect(facts?.liveAuthority.executionPolicy).toBe("plan");
  });

  it("refuses a Tools off parent before provider selection and rechecks scheduled children after restart", () => {
    const thread = folderlessThread();
    const restricted = decodeThreadWithoutFolder({
      ...thread,
      toolsOff: true,
      restartContinuationOff: true,
    });
    const workspace = withSurface(
      defaultWindowWorkspace(ids.window),
      "chat",
      decodeWorkspaceTab({
        kind: "thread",
        id: ids.tab,
        threadId: thread.id,
        mode: "chat",
        title: thread.title,
      }),
    );
    const driverKindFor = vi.fn(() => "ollama");
    expect(
      authorize({ workspace, chat: restricted, parentThreadId: ids.chat, driverKindFor }),
    ).toBeUndefined();
    expect(driverKindFor).not.toHaveBeenCalled();
    const scheduled = (parent: typeof thread | undefined) =>
      scheduledAgentRunLiveAuthority({
        persistence: {
          readThreadWithCheckout: () => undefined,
          readThreadWithoutFolder: () => parent,
        },
        run: { parentThreadId: parentId(ids.chat), routingReceipt: { mode: "chat" } },
      });
    expect(scheduled(restricted)).toBeUndefined();
    expect(scheduled(undefined)).toBeUndefined();
    expect(scheduled(thread)?.executionPolicy).toBe("plan");
  });

  it("allows helper runs from a Google Antigravity personal sign-in parent when refusesHelperRuns is unset", () => {
    const thread = folderlessThread();
    const workspace = withSurface(
      defaultWindowWorkspace(ids.window),
      "chat",
      decodeWorkspaceTab({
        kind: "thread",
        id: ids.tab,
        threadId: thread.id,
        mode: "chat",
        title: thread.title,
      }),
    );
    const on = (parentDriverKind: string) =>
      authorize({ workspace, chat: thread, parentThreadId: String(thread.id), parentDriverKind });
    expect(on("antigravity")).not.toHaveProperty("helperRunRefusal");
    expect(on("gemini")).not.toHaveProperty("helperRunRefusal");
  });

  it("allows helper runs when the running turn is on Google Antigravity personal sign-in", () => {
    const thread = folderlessThread();
    const workspace = withSurface(
      defaultWindowWorkspace(ids.window),
      "chat",
      decodeWorkspaceTab({
        kind: "thread",
        id: ids.tab,
        threadId: thread.id,
        mode: "chat",
        title: thread.title,
      }),
    );
    const routed = "00000000-0000-4000-8000-00000000a061";
    const on = (liveProvider: string | undefined) =>
      authorize({
        workspace,
        chat: thread,
        parentThreadId: String(thread.id),
        driverKindFor: (id) => (id === routed ? "antigravity" : "gemini"),
        ...(liveProvider === undefined ? {} : { liveProvider }),
      });
    expect(on(routed)).not.toHaveProperty("helperRunRefusal");
    expect(on(undefined)).not.toHaveProperty("helperRunRefusal");
  });

  it("refuses a Chat parent that is not in the window layout", () => {
    expect(
      authorize({
        workspace: defaultWindowWorkspace(ids.window),
        chat: folderlessThread(),
        parentThreadId: String(ids.chat),
      }),
    ).toBeUndefined();
  });

  it("authorizes a Work parent bound to the window's folder Project", () => {
    const thread = folderThread();
    const workspace = withSurface(
      {
        ...defaultWindowWorkspace(ids.window),
        contextByMode: {
          ...defaultWindowWorkspace(ids.window).contextByMode,
          work: contextKeyForProject("work", LOCAL_HOST_ID, ids.project, "/home/folder"),
        },
      },
      "work",
      decodeWorkspaceTab({
        kind: "thread",
        id: ids.tab,
        threadId: thread.id,
        mode: "work",
        title: thread.title,
      }),
    );
    const facts = authorize({
      workspace,
      work: thread,
      project: workProject(),
      parentThreadId: String(thread.id),
    });
    expect(facts?.parentMode).toBe("work");
    expect(facts?.workspaceParent).toMatchObject({
      mode: "work",
      projectId: String(ids.project),
      canonicalRoot: "/home/folder",
    });
  });

  it("gives the helpers of a Work parent in Plan a read-only grant, at admission and on a scheduled resume", () => {
    const thread = decodeThreadWithFolderGrant({ ...folderThread(), access: "plan" });
    const workspace = withSurface(
      {
        ...defaultWindowWorkspace(ids.window),
        contextByMode: {
          ...defaultWindowWorkspace(ids.window).contextByMode,
          work: contextKeyForProject("work", LOCAL_HOST_ID, ids.project, "/home/folder"),
        },
      },
      "work",
      decodeWorkspaceTab({
        kind: "thread",
        id: ids.tab,
        threadId: thread.id,
        mode: "work",
        title: thread.title,
      }),
    );
    const facts = authorize({
      workspace,
      work: thread,
      project: workProject(),
      parentThreadId: String(thread.id),
    });
    expect(facts?.liveAuthority).toMatchObject({ executionPolicy: "plan", shell: false });
    expect(
      scheduledAgentRunLiveAuthority({
        persistence: {
          readThreadWithCheckout: () => undefined,
          readThreadWithoutFolder: () => undefined,
        },
        run: { parentThreadId: thread.id as never, routingReceipt: { mode: "work" } },
        readThreadWithFolderGrant: () => thread,
      }),
    ).toMatchObject({ executionPolicy: "plan" });
  });

  describe("a Work parent's grant to its helpers", () => {
    const admit = (
      stored: Record<string, unknown>,
      options: {
        readonly strict?: boolean;
        readonly runningFolderTurnAccess?: FolderThreadAccess;
        readonly runningFolderTurnSandbox?: boolean;
      },
    ) => {
      const thread = decodeThreadWithFolderGrant({ ...folderThread(), ...stored });
      const workspace = withSurface(
        {
          ...defaultWindowWorkspace(ids.window),
          contextByMode: {
            ...defaultWindowWorkspace(ids.window).contextByMode,
            work: contextKeyForProject("work", LOCAL_HOST_ID, ids.project, "/home/folder"),
          },
        },
        "work",
        decodeWorkspaceTab({
          kind: "thread",
          id: ids.tab,
          threadId: thread.id,
          mode: "work",
          title: thread.title,
        }),
      );
      const scheduled = scheduledAgentRunLiveAuthority({
        persistence: {
          readThreadWithCheckout: () => undefined,
          readThreadWithoutFolder: () => undefined,
        },
        run: { parentThreadId: thread.id as never, routingReceipt: { mode: "work" } },
        readThreadWithFolderGrant: () => thread,
        ...(options.strict === undefined ? {} : { strict: () => options.strict === true }),
        runningFolderTurnAccess: () => options.runningFolderTurnAccess,
        runningFolderTurnSandbox: () => options.runningFolderTurnSandbox,
      });
      const admitted = authorize({
        workspace,
        work: thread,
        project: workProject(),
        parentThreadId: String(thread.id),
        ...options,
      })?.liveAuthority;
      // Admission and a scheduled resume read the same grant.
      expect(scheduled).toEqual(admitted);
      return admitted;
    };
    const open = { shell: true, git: true, network: true };
    const closed = { shell: false, git: false, network: false };

    it("follows the thread's own level outside Strict, with shell and Git outside Plan", () => {
      expect(admit({ access: "full-access" }, { strict: false })).toMatchObject({
        ...open,
        executionPolicy: "full-access",
      });
      expect(admit({ access: "auto-accept-edits" }, { strict: false })).toMatchObject({
        ...open,
        executionPolicy: "auto-accept-edits",
      });
      expect(admit({ access: "ask-first" }, { strict: false })).toMatchObject({
        ...open,
        executionPolicy: "approval-gated",
      });
      expect(admit({ access: "plan" }, { strict: false })).toMatchObject({
        ...closed,
        executionPolicy: "plan",
      });
    });

    it("gives a helper no more than the parent's running turn holds, and Accept edits inside a kept sandbox", () => {
      expect(
        admit({ access: "full-access" }, { strict: false, runningFolderTurnAccess: "plan" }),
      ).toMatchObject({ ...closed, executionPolicy: "plan" });
      expect(
        admit({ access: "full-access", fullAccessSandbox: true }, { strict: false }),
      ).toMatchObject({ ...open, executionPolicy: "auto-accept-edits" });
    });

    it("gives a helper no more than the level the person lowered the thread to while its turn runs", () => {
      const running = { strict: false, runningFolderTurnAccess: "full-access" } as const;
      expect(admit({ access: "plan" }, running)).toMatchObject({
        ...closed,
        executionPolicy: "plan",
      });
      expect(admit({ access: "ask-first" }, running)).toMatchObject({
        ...open,
        executionPolicy: "approval-gated",
      });
      expect(admit({ access: "auto-accept-edits" }, running)).toMatchObject({
        ...open,
        executionPolicy: "auto-accept-edits",
      });
    });

    it("keeps a helper inside the sandbox its parent's running turn started with after the person turns it off", () => {
      expect(
        admit(
          { access: "full-access" },
          { strict: false, runningFolderTurnAccess: "full-access", runningFolderTurnSandbox: true },
        ),
      ).toMatchObject({ ...open, executionPolicy: "auto-accept-edits" });
      // Turned on mid-turn: the thread's own choice already holds the helper.
      expect(
        admit(
          { access: "full-access", fullAccessSandbox: true },
          {
            strict: false,
            runningFolderTurnAccess: "full-access",
            runningFolderTurnSandbox: false,
          },
        ),
      ).toMatchObject({ ...open, executionPolicy: "auto-accept-edits" });
      expect(
        admit(
          { access: "full-access" },
          {
            strict: false,
            runningFolderTurnAccess: "full-access",
            runningFolderTurnSandbox: false,
          },
        ),
      ).toMatchObject({ ...open, executionPolicy: "full-access" });
    });

    it("stays approval-gated with no shell or Git under Strict, and when Strict was never resolved", () => {
      for (const strict of [true, undefined]) {
        expect(
          admit({ access: "full-access" }, strict === undefined ? {} : { strict }),
        ).toMatchObject({ ...closed, executionPolicy: "approval-gated" });
        expect(admit({ access: "plan" }, strict === undefined ? {} : { strict })).toMatchObject({
          ...closed,
          executionPolicy: "plan",
        });
      }
    });
  });

  it("refuses a Work parent on a different Project than the window", () => {
    const thread = folderThread();
    const workspace = withSurface(
      {
        ...defaultWindowWorkspace(ids.window),
        contextByMode: {
          ...defaultWindowWorkspace(ids.window).contextByMode,
          work: contextKeyForProject("work", LOCAL_HOST_ID, ids.otherProject, "/other"),
        },
      },
      "work",
      decodeWorkspaceTab({
        kind: "thread",
        id: ids.tab,
        threadId: thread.id,
        mode: "work",
        title: thread.title,
      }),
    );
    expect(
      authorize({
        workspace,
        work: thread,
        project: workProject(),
        parentThreadId: String(thread.id),
      }),
    ).toBeUndefined();
  });

  it("checks a Code window and a Full device before allowing new local or linked helpers under the profile", async () => {
    const thread = checkoutThread();
    const workspace = withSurface(
      {
        ...defaultWindowWorkspace(ids.window),
        contextByMode: {
          ...defaultWindowWorkspace(ids.window).contextByMode,
          code: contextKeyForProject("code", LOCAL_HOST_ID, ids.project, "/repo"),
        },
      },
      "code",
      decodeWorkspaceTab({
        kind: "thread",
        id: ids.tab,
        threadId: thread.id,
        mode: "code",
        title: thread.title,
      }),
    );
    const facts = authorize({
      workspace,
      code: thread,
      parentThreadId: String(thread.id),
    });
    expect(facts?.parentMode).toBe("code");
    expect(facts?.liveAuthority.shell).toBe(true);
    expect(facts?.workspaceParent).toMatchObject({
      mode: "code",
      projectId: String(ids.project),
    });
    expect(
      authorize({ workspace, code: thread, parentThreadId: ids.code, device: "restricted" }),
    ).toBeUndefined();
    expect(
      authorize({ code: thread, parentThreadId: ids.code, device: "full", purged: true }),
    ).toBeUndefined();
    for (const scope of [{ workspace }, { device: "full" as const }]) {
      const parent = (toolConstraints: string[]) =>
        authorize({
          ...scope,
          code: { ...thread, toolConstraints },
          parentThreadId: ids.code,
        });
      const allowed = parent(["octant_agents"]);
      expect(allowed?.parentMode).toBe("code");
      expect(allowed?.newDelegationRefusal).toBeUndefined();
      const limited = parent(["read"]);
      expect(limited?.newDelegationRefusal).toBeDefined();
      // The grant and ordinary lifecycle checks for existing children survive.
      expect(limited?.liveAuthority).toEqual(facts?.liveAuthority);
      expect(limited?.helperRunRefusal).toBeUndefined();
      const options: AgentRunDelegationOptions = {
        mode: "code",
        windowId: ids.window,
        parentThreadId: ids.code,
        orchestration: { start: vi.fn() },
        persistence: { getById: vi.fn() },
        admission: {
          authorizeCreation: () => limited,
          settings: { current: () => ({ creationPosture: "automatic" }) },
          orchestration: { admit: vi.fn() },
          persistence: { getByRequestId: vi.fn() },
          nativeEvidence: vi.fn(),
          providerReadiness: { isReady: vi.fn() },
          uuid: () => ids.binding,
        },
        listTargets: () => [],
        uuid: () => ids.binding,
      };
      expect(await startAgentRunDelegation(options, { task: "Test" })).toMatchObject({
        status: "refused",
        reason: "helper-runs-refused",
      });
      expect(
        await startRemoteAgentRunDelegation({
          options,
          task: "Test",
          member: ids.otherProject,
          port: { mayReachMembers: () => true } as never,
        }),
      ).toMatchObject({ ok: false, result: { status: "refused", reason: "helper-runs-refused" } });
      expect(options.orchestration.start).not.toHaveBeenCalled();
    }
  });

  it("refuses a Code parent for a window bound to a different checkout Project", () => {
    const thread = checkoutThread();
    const workspace = withSurface(
      {
        ...defaultWindowWorkspace(ids.window),
        contextByMode: {
          ...defaultWindowWorkspace(ids.window).contextByMode,
          code: contextKeyForProject("code", LOCAL_HOST_ID, ids.otherProject, "/other"),
        },
      },
      "code",
      decodeWorkspaceTab({
        kind: "thread",
        id: ids.tab,
        threadId: thread.id,
        mode: "code",
        title: thread.title,
      }),
    );
    expect(
      authorize({
        workspace,
        code: thread,
        parentThreadId: String(thread.id),
      }),
    ).toBeUndefined();
  });

  it("lets a Code parent on the window's Zen desk start helpers without a pane of its own", () => {
    const thread = checkoutThread();
    const workspace = {
      ...defaultWindowWorkspace(ids.window),
      contextByMode: {
        ...defaultWindowWorkspace(ids.window).contextByMode,
        code: contextKeyForProject("code", LOCAL_HOST_ID, ids.otherProject, "/other"),
      },
    };
    const input = { code: thread, parentThreadId: String(thread.id) };
    expect(authorize({ ...input, workspace })).toBeUndefined();
    const facts = authorize({
      ...input,
      workspace: {
        ...workspace,
        deskThreads: () => [
          { mode: "code", threadId: String(thread.id), projectId: thread.projectId },
        ],
      },
    });
    expect(facts?.parentMode).toBe("code");
    // Another thread of the same Project on the desk does not stand in for it.
    expect(
      authorize({
        ...input,
        workspace: {
          ...workspace,
          deskThreads: () => [{ mode: "code", threadId: "another", projectId: thread.projectId }],
        },
      }),
    ).toBeUndefined();
  });

  it("uses the window's live Code execution policy for the child grant", () => {
    const thread = checkoutThread("plan");
    const workspace = withSurface(
      {
        ...defaultWindowWorkspace(ids.window),
        contextByMode: {
          ...defaultWindowWorkspace(ids.window).contextByMode,
          code: contextKeyForProject("code", LOCAL_HOST_ID, ids.project, "/repo"),
        },
      },
      "code",
      decodeWorkspaceTab({
        kind: "thread",
        id: ids.tab,
        threadId: thread.id,
        mode: "code",
        title: thread.title,
      }),
    );
    const facts = authorize({
      workspace,
      code: thread,
      parentThreadId: String(thread.id),
    });
    expect(facts?.liveAuthority).toMatchObject({
      executionPolicy: "plan",
      shell: false,
      git: false,
      network: false,
    });
  });
});

describe("layoutContainsAgentRunThread", () => {
  it("finds a thread in a split layout on the matching host", () => {
    const first = paneWith(
      decodeWorkspaceTab({
        kind: "welcome",
        id: ids.tab,
        mode: "code",
        title: "Welcome",
      }),
    );
    const second = paneWith(
      decodeWorkspaceTab({
        kind: "thread",
        id: decodeWorkspaceTabId("00000000-0000-4000-8000-00000000a073"),
        threadId: ids.code,
        mode: "code",
        title: "Implement",
        hostId: LOCAL_HOST_ID,
      }),
    );
    const split: WorkspaceLayoutNode = {
      kind: "split",
      nodeId: decodeLayoutNodeId("00000000-0000-4000-8000-00000000a074"),
      orientation: "horizontal",
      ratio: 0.5,
      first,
      second,
    };
    expect(layoutContainsAgentRunThread(split, String(ids.code), String(LOCAL_HOST_ID))).toBe(true);
    expect(layoutContainsAgentRunThread(split, String(ids.code), "other-host")).toBe(false);
  });
});

describe("a Code parent whose running turn is narrower than its thread", () => {
  const admit = (stored: ProviderExecutionPolicy, activeTurn?: ReturnType<typeof turnHolding>) => {
    const thread = checkoutThread(stored);
    return authorize({
      workspace: workspaceFor(thread),
      code: thread,
      parentThreadId: String(thread.id),
      ...(activeTurn === undefined ? {} : { activeTurn }),
    });
  };
  const planOnly = { executionPolicy: "plan", shell: false, git: false, network: false };

  it.each(["approval-gated", "auto-accept-edits", "full-access"] as const)(
    "gives a child only Plan when the turn is narrowed to Plan on a %s thread",
    (stored) => {
      expect(admit(stored)?.liveAuthority.executionPolicy).toBe(stored);
      const facts = admit(stored, turnHolding("plan"));
      expect(facts?.liveAuthority).toMatchObject(planOnly);
      const child = resolveAgentRunControlFacts({
        parent: facts!,
        role: "implementation",
        creationPosture: "automatic",
        nativeEvidence: {
          claimedNativeSupport: "unsupported",
          workspace: false,
          authority: false,
          observability: false,
          cancellation: false,
          steering: false,
          recovery: false,
        },
      });
      expect(child.authority).toMatchObject(planOnly);
    },
  );

  it.each(["approval-gated", "full-access"] as const)(
    "gives a child Plan on a %s thread when a runtime the host was started with runs the turn in Plan",
    (stored) => {
      // Such a runtime keeps its own running turns, so the host's registry is empty.
      const activeTurn = codeParentActiveTurnFrom(
        { threadWithActiveTurnPosture: turnHolding("plan") },
        new Map(),
      );
      expect(admit(stored, activeTurn)?.liveAuthority).toMatchObject(planOnly);
      expect(
        scheduledAgentRunLiveAuthority({
          persistence: { readThreadWithCheckout: () => checkoutThread(stored) } as never,
          run: { parentThreadId: parentId(ids.code), routingReceipt: { mode: "code" } } as never,
          activeTurn,
        }),
      ).toMatchObject(planOnly);
      // With no running turn anywhere, the thread's own posture stands.
      expect(
        admit(stored, codeParentActiveTurnFrom(undefined, new Map()))?.liveAuthority
          .executionPolicy,
      ).toBe(stored);
    },
  );

  it("gives a child the turn's narrower posture, not the session grant's Full access", () => {
    const authority = new CodeSessionAuthorityStore();
    authority.grantFullAccess(ids.window, ids.code);
    const thread = checkoutThread("approval-gated");
    const input = {
      workspace: workspaceFor(thread),
      code: thread,
      parentThreadId: String(thread.id),
      authority,
    };
    expect(authorize(input)?.liveAuthority.executionPolicy).toBe("full-access");
    expect(
      authorize({ ...input, activeTurn: turnHolding("approval-gated") })?.liveAuthority,
    ).toMatchObject({ executionPolicy: "approval-gated", shell: true });
    expect(authorize({ ...input, activeTurn: turnHolding("plan") })?.liveAuthority).toMatchObject(
      planOnly,
    );
  });

  it("clamps a scheduled resume by the parent's running turn", () => {
    const authority = new CodeSessionAuthorityStore();
    authority.grantFullAccess(ids.window, ids.code);
    const input = {
      persistence: { readThreadWithCheckout: () => checkoutThread("full-access") } as never,
      run: { parentThreadId: parentId(ids.code), routingReceipt: { mode: "code" } } as never,
      executionWindow: { windowId: ids.window, codeSessionAuthority: authority },
    };
    expect(scheduledAgentRunLiveAuthority(input)?.executionPolicy).toBe("full-access");
    expect(
      scheduledAgentRunLiveAuthority({ ...input, activeTurn: turnHolding("plan") }),
    ).toMatchObject(planOnly);
  });

  it("refuses the Plan child's write, edit and shell", async () => {
    const facts = admit("full-access", turnHolding("plan"));
    const child = resolveAgentRunControlFacts({
      parent: facts!,
      role: "implementation",
      creationPosture: "automatic",
      nativeEvidence: {
        claimedNativeSupport: "unsupported",
        workspace: false,
        authority: false,
        observability: false,
        cancellation: false,
        steering: false,
        recovery: false,
      },
    });
    const hostId = "00000000-0000-4000-8000-0000000000aa";
    const composition = createNativeHarnessComposition({
      isChildAuthorityCurrent: () => true,
      authority: { resolve: () => undefined, service: undefined as never },
      isHarnessProvider: () => true,
      shell: { run: async () => ({ status: "ran", exitCode: 0, output: "", truncated: false }) },
      hostId: hostId as never,
      readThreadTaint: () => false,
      recordExternalContentIngestion: () => ({ kind: "ignored", reason: "not-tainting" }),
      uuid: () => "00000000-0000-4000-8000-000000000099",
      clock: () => now,
    });
    const tools = composition.forAgentRun({
      run: {
        id: "00000000-0000-4000-8000-00000000a0c0",
        parentThreadId: ids.code,
        routingReceipt: { mode: "code", selectedProviderInstanceId: ids.provider },
        workspaceReceipt: { kind: "code-worktree", projectId: ids.project },
      } as never,
      authority: child.authority,
      projectRoot: "/nonexistent",
    })!;
    for (const [name, input] of [
      ["write", { path: "a.ts", content: "x" }],
      ["edit", { path: "a.ts", oldText: "a", newText: "b" }],
      ["bash", { command: "echo hi" }],
    ] as const) {
      expect(
        await tools.execute({
          name,
          inputJson: JSON.stringify(input),
          signal: new AbortController().signal,
        }),
      ).toMatchObject({
        isError: true,
        result: { error: expect.stringMatching(/^(tool-unavailable|plan-mode-denied)$/) },
      });
    }
  });
});

describe("a parent at Auto", () => {
  it("ranks a Work or Code parent at Auto as reviewed, and one whose turn holds Ask first or that runs under Strict as not", () => {
    const work = { ...folderThread(), access: "auto" as const };
    const folderWorkspace = withSurface(
      {
        ...defaultWindowWorkspace(ids.window),
        contextByMode: {
          ...defaultWindowWorkspace(ids.window).contextByMode,
          work: contextKeyForProject("work", LOCAL_HOST_ID, ids.project, "/home/folder"),
        },
      },
      "work",
      decodeWorkspaceTab({
        kind: "thread",
        id: ids.tab,
        threadId: work.id,
        mode: "work",
        title: work.title,
      }),
    );
    const readWork = (runningFolderTurnAccess?: FolderThreadAccess, strict = false) =>
      authorize({
        workspace: folderWorkspace,
        work,
        project: workProject(),
        parentThreadId: String(work.id),
        strict,
        ...(runningFolderTurnAccess === undefined ? {} : { runningFolderTurnAccess }),
      });
    expect(readWork()?.parentReviewed).toBe(true);
    expect(readWork()?.liveAuthority.executionPolicy).toBe("approval-gated");
    expect(readWork("ask-first")?.parentReviewed).toBeUndefined();
    // Under Strict a Work parent's helpers stay at Ask first, so neither
    // Accept edits nor Auto starts below an Auto folder thread there.
    expect(readWork(undefined, true)?.parentReviewed).toBeUndefined();
    expect(readWork("auto", true)?.parentReviewed).toBeUndefined();

    const code = decodeThreadWithCheckout({ ...checkoutThread(), autoApprove: true });
    const codeWorkspace = withSurface(
      {
        ...defaultWindowWorkspace(ids.window),
        contextByMode: {
          ...defaultWindowWorkspace(ids.window).contextByMode,
          code: contextKeyForProject("code", LOCAL_HOST_ID, ids.project, "/repo"),
        },
      },
      "code",
      decodeWorkspaceTab({
        kind: "thread",
        id: ids.tab,
        threadId: code.id,
        mode: "code",
        title: code.title,
      }),
    );
    expect(
      authorize({ workspace: codeWorkspace, code, parentThreadId: String(code.id) })
        ?.parentReviewed,
    ).toBe(true);
    expect(
      authorize({
        workspace: codeWorkspace,
        code: checkoutThread(),
        parentThreadId: String(code.id),
      })?.parentReviewed,
    ).toBeUndefined();
  });
});
