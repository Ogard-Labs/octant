import {
  decodeAgentRunParentThreadId,
  decodeChatThreadId,
  decodeCodeThreadId,
  decodeProjectId,
  decodeWindowId,
  decodeWorkspaceTab,
  decodeWorkspaceTabId,
  decodeLayoutNodeId,
  decodePaneId,
  type WindowWorkspace,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { defaultWindowWorkspace } from "@octant/domain";
import { describe, expect, it } from "vitest";
import type { RemoteDelegationPort } from "../agentRun/agentRunDelegation";
import { agentsHostAsks, createAgentRunRouteAuthority, forwardRemoteDelegation } from "./agentRuns";

const ids = {
  window: decodeWindowId("00000000-0000-4000-8000-00000000b001"),
  fullDevice: decodeWindowId("00000000-0000-4000-8000-00000000b002"),
  restrictedDevice: decodeWindowId("00000000-0000-4000-8000-00000000b003"),
  chat: decodeChatThreadId("00000000-0000-4000-8000-00000000b010"),
  code: decodeCodeThreadId("00000000-0000-4000-8000-00000000b030"),
  project: decodeProjectId("00000000-0000-4000-8000-00000000b040"),
};

function authority(input: {
  readonly workspace?: WindowWorkspace;
  readonly projectLifecycle?: "active" | "archived";
}) {
  return createAgentRunRouteAuthority({
    persistence: {
      connection: { prepare: () => ({ get: () => undefined }) },
      readWindowWorkspace: () =>
        input.workspace === undefined ? undefined : { workspace: input.workspace },
      readChatThread: (threadId: unknown) =>
        String(threadId) === String(ids.chat) ? { id: ids.chat, projectId: undefined } : undefined,
      readCodeThread: (threadId: unknown) =>
        String(threadId) === String(ids.code)
          ? { id: ids.code, projectId: ids.project }
          : undefined,
      readProject: (projectId: unknown) =>
        String(projectId) === String(ids.project)
          ? { id: ids.project, type: "code", lifecycle: input.projectLifecycle ?? "active" }
          : undefined,
    } as never,
    workThreadProjection: { read: () => undefined } as never,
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

function chatWorkspaceHoldingTheChat(): WindowWorkspace {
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
          kind: "chat-thread",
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
      await authority({ workspace: chatWorkspaceHoldingTheChat() }).authorizeParentThread({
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

describe("the running server's port to helpers on other members", () => {
  /**
   * Every method the port has, each recording what it was called with. It is
   * `Required`, so a method added to the port must be added here, and then
   * this test fails until the server forwards it.
   */
  function recordingPort(calls: Array<readonly [string, ReadonlyArray<unknown>]>) {
    const note = (name: string, args: ReadonlyArray<unknown>) => {
      calls.push([name, args]);
    };
    const port: Required<RemoteDelegationPort> = {
      start: async (...args) => {
        note("start", args);
        return {
          status: "refused",
          reason: "remote-delegation-unavailable",
          message: "recorded",
        };
      },
      listTargets: async (...args) => {
        note("listTargets", args);
        return [];
      },
      list: (...args) => {
        note("list", args);
        return [];
      },
      read: async (...args) => {
        note("read", args);
        return { status: "not-found" };
      },
      collect: (...args) => {
        note("collect", args);
      },
      cancel: async (...args) => {
        note("cancel", args);
        return { status: "not-found" };
      },
      followUp: async (...args) => {
        note("followUp", args);
        return { status: "not-found" };
      },
      answer: async (...args) => {
        note("answer", args);
        return { status: "not-found" };
      },
      questionOf: (...args) => {
        note("questionOf", args);
        return undefined;
      },
      markQuestionRead: (...args) => {
        note("markQuestionRead", args);
        return false;
      },
    };
    return port;
  }

  it("forwards every method of the port, with every argument, once hub membership fills it", async () => {
    const calls: Array<readonly [string, ReadonlyArray<unknown>]> = [];
    const full = recordingPort(calls);
    const holder: { port?: RemoteDelegationPort } = {};
    const forwarded = forwardRemoteDelegation(holder);
    expect(Object.keys(forwarded).sort()).toEqual(Object.keys(full).sort());

    holder.port = full;
    const sentinels = (name: string) => [1, 2, 3, 4, 5].map((index) => `${name}-${String(index)}`);
    for (const name of Object.keys(full)) {
      const method: unknown = Reflect.get(forwarded, name);
      if (typeof method === "function") await method(...sentinels(name));
    }
    expect(calls).toEqual(Object.keys(full).map((name) => [name, sentinels(name)]));
  });

  it("answers each method as unavailable before hub membership fills it", async () => {
    const forwarded = forwardRemoteDelegation({});
    await expect(forwarded.start({} as never)).resolves.toMatchObject({ status: "refused" });
    await expect(forwarded.read?.("thread", "request")).resolves.toEqual({ status: "not-found" });
    expect(forwarded.list?.("thread")).toEqual([]);
  });
});

describe("a Chat or Work turn asking its person through the host's card", () => {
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
