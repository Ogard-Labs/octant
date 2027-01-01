import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeAgentRunParentThreadId,
  decodeThreadId,
  decodeProjectId,
  decodeWindowId,
  decodeWorkspaceTab,
  decodeWorkspaceTabId,
  decodeLayoutNodeId,
  decodePaneId,
  type WindowWorkspace,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { defaultWindowWorkspace, type WindowReach } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { agentsHostAsks, createAgentRunRouteAuthority, helpersFollowModelRoles } from "./agentRuns";

const ids = {
  window: decodeWindowId("00000000-0000-4000-8000-00000000b001"),
  fullDevice: decodeWindowId("00000000-0000-4000-8000-00000000b002"),
  restrictedDevice: decodeWindowId("00000000-0000-4000-8000-00000000b003"),
  chat: decodeThreadId("00000000-0000-4000-8000-00000000b010"),
  code: decodeThreadId("00000000-0000-4000-8000-00000000b030"),
  project: decodeProjectId("00000000-0000-4000-8000-00000000b040"),
};

function authority(input: {
  readonly workspace?: WindowReach;
  readonly toolsOff?: true;
  readonly projectLifecycle?: "active" | "archived";
  readonly threadLifecycle?: "active" | "archived";
}) {
  return createAgentRunRouteAuthority({
    persistence: {
      connection: { prepare: () => ({ get: () => undefined }) },
      readThread: (id: unknown) => {
        if (id === ids.chat) return { id, toolsOff: input.toolsOff };
        if (id === ids.code)
          return {
            id,
            projectId: ids.project,
            checkoutId: "checkout",
            lifecycle: input.threadLifecycle ?? "active",
          };
        return undefined;
      },
      readProject: (projectId: unknown) =>
        String(projectId) === String(ids.project)
          ? { id: ids.project, type: "code", lifecycle: input.projectLifecycle ?? "active" }
          : undefined,
    } as never,
    readWindowReach: () => input.workspace,
    isPairedDeviceScope: (scopeId) =>
      String(scopeId) === String(ids.fullDevice) ||
      String(scopeId) === String(ids.restrictedDevice),
    isRestrictedDeviceScope: (scopeId) => String(scopeId) === String(ids.restrictedDevice),
  });
}

function codeRun() {
  return {
    parentThreadId: decodeAgentRunParentThreadId(String(ids.code)),
    routingReceipt: { mode: "code", hostId: LOCAL_HOST_ID, projectId: ids.project },
    workspaceReceipt: { mode: "code", kind: "parent-checkout", projectId: ids.project },
  } as never;
}

function folderlessWorkspaceHoldingTheChat(): WindowWorkspace {
  const workspace = defaultWindowWorkspace(ids.window);
  return {
    ...workspace,
    layouts: {
      ...workspace.layouts,
      chat: {
        kind: "pane",
        nodeId: decodeLayoutNodeId("00000000-0000-4000-8000-00000000b072"),
        paneId: decodePaneId("00000000-0000-4000-8000-00000000b071"),
        surface: decodeWorkspaceTab({
          kind: "thread",
          id: decodeWorkspaceTabId("00000000-0000-4000-8000-00000000b070"),
          threadId: ids.chat,
          mode: "chat",
          title: "Planning",
        }),
      },
    },
  };
}

describe("AgentRun route authority", () => {
  it("keeps a Tools off parent out of agent routes for both its window and a Full device", async () => {
    const routes = authority({ workspace: folderlessWorkspaceHoldingTheChat(), toolsOff: true });
    for (const windowId of [ids.window, ids.fullDevice]) {
      expect(
        await routes.authorizeParentThread({
          parentThreadId: decodeAgentRunParentThreadId(String(ids.chat)),
          windowId: String(windowId),
        }),
      ).toBe(false);
    }
  });

  it("answers for a thread on the Zen desk in front of the window, and for no other", async () => {
    const reach: WindowReach = {
      ...defaultWindowWorkspace(ids.window),
      deskThreads: () => [
        { mode: "code", threadId: String(ids.code), projectId: ids.project },
        // Same Project and mode as an ordinary Chat, but another conversation.
        {
          mode: "chat",
          threadId: "00000000-0000-4000-8000-00000000b011",
          projectId: null,
        },
      ],
    };
    const routes = authority({ workspace: reach });
    const mayRead = (threadId: string) =>
      routes.authorizeParentThread({
        parentThreadId: decodeAgentRunParentThreadId(threadId),
        windowId: String(ids.window),
      });
    expect(await mayRead(String(ids.code))).toBe(true);
    expect(await mayRead(String(ids.chat))).toBe(false);
    expect(routes.authorizeCancellation({ run: codeRun(), windowId: String(ids.window) })).toBe(
      true,
    );
    expect(
      authority({ workspace: defaultWindowWorkspace(ids.window) }).authorizeCancellation({
        run: codeRun(),
        windowId: String(ids.window),
      }),
    ).toBe(false);
  });

  it("lets the person's Full device read and stop the subagents of a thread whose Project is active here", async () => {
    const routes = authority({});
    for (const threadId of [String(ids.code), String(ids.chat)]) {
      expect(
        await routes.authorizeParentThread({
          parentThreadId: decodeAgentRunParentThreadId(threadId),
          windowId: String(ids.fullDevice),
        }),
      ).toBe(true);
    }
    expect(routes.authorizeCancellation({ run: codeRun(), windowId: String(ids.fullDevice) })).toBe(
      true,
    );
  });

  it("refuses the Full device a thread whose Project is archived, and a run from another Project", async () => {
    const archived = authority({ projectLifecycle: "archived" });
    expect(
      await archived.authorizeParentThread({
        parentThreadId: decodeAgentRunParentThreadId(String(ids.code)),
        windowId: String(ids.fullDevice),
      }),
    ).toBe(false);
    expect(
      archived.authorizeCancellation({ run: codeRun(), windowId: String(ids.fullDevice) }),
    ).toBe(false);

    const otherProject = decodeProjectId("00000000-0000-4000-8000-00000000b041");
    const run = codeRun() as {
      readonly routingReceipt: Record<string, unknown>;
      readonly workspaceReceipt: Record<string, unknown>;
    };
    expect(
      authority({}).authorizeCancellation({
        run: {
          ...run,
          workspaceReceipt: { ...run.workspaceReceipt, projectId: otherProject },
        } as never,
        windowId: String(ids.fullDevice),
      }),
    ).toBe(false);
  });

  it("tells the host's own person of a run in any active Project, whatever a window shows", () => {
    const run = codeRun() as {
      readonly routingReceipt: Record<string, unknown>;
      readonly workspaceReceipt: Record<string, unknown>;
    };
    // No window shows this thread, and stopping its run still needs one that does.
    const routes = authority({ workspace: defaultWindowWorkspace(ids.window) });
    expect(routes.hostPersonReachesRun(run as never)).toBe(true);
    expect(routes.authorizeCancellation({ run: run as never, windowId: String(ids.window) })).toBe(
      false,
    );

    // Archiving a thread stops none of its runs, so what still runs is told of.
    expect(authority({ threadLifecycle: "archived" }).hostPersonReachesRun(run as never)).toBe(
      true,
    );
    expect(authority({ projectLifecycle: "archived" }).hostPersonReachesRun(run as never)).toBe(
      false,
    );
    expect(
      routes.hostPersonReachesRun({
        ...run,
        routingReceipt: {
          ...run.routingReceipt,
          projectId: decodeProjectId("00000000-0000-4000-8000-00000000b041"),
        },
      } as never),
    ).toBe(false);
  });

  it("refuses a restricted device every subagent read and stop", async () => {
    const routes = authority({});
    expect(
      await routes.authorizeParentThread({
        parentThreadId: decodeAgentRunParentThreadId(String(ids.code)),
        windowId: String(ids.restrictedDevice),
      }),
    ).toBe(false);
    expect(
      routes.authorizeCancellation({ run: codeRun(), windowId: String(ids.restrictedDevice) }),
    ).toBe(false);
  });

  it("still admits a window only to a thread its own workspace holds", async () => {
    const parentThreadId = decodeAgentRunParentThreadId(String(ids.chat));
    expect(
      await authority({ workspace: folderlessWorkspaceHoldingTheChat() }).authorizeParentThread({
        parentThreadId,
        windowId: String(ids.window),
      }),
    ).toBe(true);
    expect(
      await authority({ workspace: defaultWindowWorkspace(ids.window) }).authorizeParentThread({
        parentThreadId,
        windowId: String(ids.window),
      }),
    ).toBe(false);
    // A window with no workspace on this host is not given the device's reach.
    expect(
      authority({}).authorizeCancellation({ run: codeRun(), windowId: String(ids.window) }),
    ).toBe(false);
  });
});

describe("a folderless or folder turn asking its person through the host's card", () => {
  it("files an agent's answer to a helper's question as an answer card and a helper start as a delegation card, each for one use", async () => {
    const filed: Array<{ readonly approvalClass: string; readonly singleUse?: boolean }> = [];
    const asks = agentsHostAsks(
      {
        ask: async (input) => {
          filed.push({
            approvalClass: input.approvalClass,
            ...(input.singleUse === undefined ? {} : { singleUse: input.singleUse }),
          });
          return "approved";
        },
      },
      {
        threadId: String(ids.chat),
        mode: "chat",
        lead: {
          hostId: "00000000-0000-4000-8000-0000000000aa",
          providerInstanceId: "00000000-0000-4000-8000-000000000001",
          modelId: "lead-model",
        } as never,
      },
    );

    await expect(asks.answer("Let this thread's agent answer?")).resolves.toBe("approved");
    await expect(asks.delegate("Let this thread start a helper?")).resolves.toBe("approved");

    expect(filed).toEqual([
      { approvalClass: "agents.answer", singleUse: true },
      { approvalClass: "agents.delegate", singleUse: true },
    ]);
  });
});

describe("whether model roles route a thread's helper that names no model", () => {
  const code = {
    ordinary: ids.code,
    coordinator: decodeThreadId("00000000-0000-4000-8000-00000000b031"),
    worker: decodeThreadId("00000000-0000-4000-8000-00000000b032"),
    formerCoordinator: decodeThreadId("00000000-0000-4000-8000-00000000b033"),
    orphanedWorker: decodeThreadId("00000000-0000-4000-8000-00000000b034"),
  };
  const work = {
    ordinary: decodeThreadId("00000000-0000-4000-8000-00000000b050"),
    coordinator: decodeThreadId("00000000-0000-4000-8000-00000000b051"),
    worker: decodeThreadId("00000000-0000-4000-8000-00000000b052"),
    formerCoordinator: decodeThreadId("00000000-0000-4000-8000-00000000b053"),
    orphanedWorker: decodeThreadId("00000000-0000-4000-8000-00000000b054"),
  };
  const formerProject = decodeProjectId("00000000-0000-4000-8000-00000000b041");
  // What the host recorded: each worker's lineage, never changed after its
  // start, and the one thread of each Project that coordinates now.
  const codeLineage = new Map([
    [String(code.worker), code.coordinator],
    [String(code.orphanedWorker), code.formerCoordinator],
  ]);
  const workLineage = new Map([
    [String(work.worker), work.coordinator],
    [String(work.orphanedWorker), work.formerCoordinator],
  ]);
  const follows = (
    mode: ThreadRoute,
    threadId: unknown,
    helpersOfStartedThreads: "thread-model" | "model-roles" | undefined,
    coordinatorsWired = true,
  ) =>
    helpersFollowModelRoles({
      persistence: {
        readThreadWithCheckout: (id: unknown) =>
          Object.values(code).some((known) => String(known) === String(id))
            ? { id, projectId: ids.project, coordinatorThreadId: codeLineage.get(String(id)) }
            : undefined,
      } as never,
      folderThreadProjection: {
        read: (id: unknown) =>
          Object.values(work).some((known) => String(known) === String(id))
            ? {
                id,
                projectId:
                  String(id) === String(work.formerCoordinator) ||
                  String(id) === String(work.orphanedWorker)
                    ? formerProject
                    : ids.project,
                lifecycle: "active",
                coordinatorThreadId: workLineage.get(String(id)),
              }
            : undefined,
      } as never,
      workCoordinatorProjection: {
        readDesignation: (projectId: unknown) =>
          String(projectId) === String(ids.project)
            ? {
                kind: "designated",
                projectId: ids.project,
                coordinatorThreadId: work.coordinator,
                designatedAt: "2026-12-01T10:00:00.000Z",
              }
            : { kind: "none", projectId: formerProject, updatedAt: "2026-12-01T10:00:00.000Z" },
      } as never,
      isCodeCoordinator: coordinatorsWired ? (id) => id === String(code.coordinator) : undefined,
      helpersOfStartedThreads,
      threadId: String(threadId),
      mode,
    });

  it("follows the person's choice in a thread they start, a text thread and an unknown one included", () => {
    for (const [mode, threadId] of [
      ["chat", ids.chat],
      ["work", work.ordinary],
      ["code", code.ordinary],
      // A thread that stopped coordinating is an ordinary thread again.
      ["work", work.formerCoordinator],
      ["code", code.formerCoordinator],
      ["work", "00000000-0000-4000-8000-00000000b0ff"],
      ["code", "00000000-0000-4000-8000-00000000b0ff"],
      ["code", "not-a-thread-id"],
    ] as const) {
      expect(follows(mode, threadId, undefined)).toBe(false);
      expect(follows(mode, threadId, "thread-model")).toBe(false);
      expect(follows(mode, threadId, "model-roles")).toBe(true);
    }
    expect(follows("code", code.coordinator, undefined, false)).toBe(false);
  });

  it("routes a coordinator's helpers and its workers' helpers by model roles whatever the person chose, and keeps a worker's lineage after its coordinator stops", () => {
    for (const [mode, threadId] of [
      ["code", code.coordinator],
      ["code", code.worker],
      ["code", code.orphanedWorker],
      ["work", work.coordinator],
      ["work", work.worker],
      ["work", work.orphanedWorker],
    ] as const)
      for (const choice of [undefined, "thread-model", "model-roles"] as const)
        expect(follows(mode, threadId, choice)).toBe(true);
  });
});
