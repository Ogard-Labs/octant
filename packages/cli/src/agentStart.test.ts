import { describe, expect, it, vi } from "vitest";
import * as agentThreads from "./agentThread";
import type { AgentThreadSnapshot } from "./agentThread";
import { listRecentAgentThreads, readAgentThreadState } from "./agentStart";
import type { LocalControlRequest, OpenedLocalControlSession } from "./localControl";

const threadId = "00000000-0000-4000-8000-000000000001";
const projectId = "00000000-0000-4000-8000-000000000002";
const requestId = "00000000-0000-4000-8000-000000000003";

describe("terminal thread status", () => {
  it("reports a pending Work request as waiting instead of idle", async () => {
    const requests: LocalControlRequest[] = [];
    const session: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "test",
      close: async () => undefined,
      send: async (request) => {
        requests.push(request);
        if (request.path === "/api/pending-requests") {
          return {
            status: 200,
            body: {
              requests: [
                {
                  kind: "approval",
                  mode: "work",
                  projectId,
                  threadId,
                  threadTitle: "Task",
                  requestedAt: "2026-11-16T12:00:00.000Z",
                  text: "Run the command?",
                  answer: { requestId, expectedVersion: 4 },
                },
              ],
            },
          };
        }
        return { status: 404, body: {} };
      },
    };
    const snapshot: AgentThreadSnapshot = {
      id: threadId,
      mode: "work",
      title: "Task",
      projectId,
      providerInstanceId: "provider",
      modelId: "model",
      version: 4,
      turns: [],
      workItems: [],
    };
    const port = vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue({
      mode: "work",
      threadId,
      read: async () => snapshot,
      send: async () => ({ kind: "sent" }),
      interrupt: async () => ({ kind: "nothing-running" }),
    });

    const result = await readAgentThreadState(session, {
      threadId,
      mode: "work",
      projectName: "Project",
    });

    expect(port).toHaveBeenCalledWith(session, "work", threadId);
    expect(result).toMatchObject({
      kind: "read",
      state: {
        status: "waiting-for-person",
        waitingInOctant: [{ kind: "approval", text: "Run the command?" }],
      },
    });
    expect(requests.map(({ path }) => path)).toContain("/api/pending-requests");
    port.mockRestore();
  });

  it("reports a pending Code approval as waiting instead of idle", async () => {
    const session: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "test",
      close: async () => undefined,
      send: async (request) =>
        request.path === "/api/pending-requests"
          ? {
              status: 200,
              body: {
                requests: [
                  {
                    kind: "approval",
                    mode: "code",
                    projectId,
                    threadId,
                    threadTitle: "Task",
                    requestedAt: "2026-11-16T12:00:00.000Z",
                    text: "Allow the command?",
                    answer: { threadId, checkoutId: projectId, approvalId: requestId },
                  },
                ],
              },
            }
          : { status: 404, body: {} },
    };
    const snapshot: AgentThreadSnapshot = {
      id: threadId,
      mode: "code",
      title: "Task",
      projectId,
      providerInstanceId: "provider",
      modelId: "model",
      version: 4,
      turns: [],
      workItems: [],
    };
    const port = vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue({
      mode: "code",
      threadId,
      read: async () => snapshot,
      send: async () => ({ kind: "sent" }),
      interrupt: async () => ({ kind: "nothing-running" }),
    });

    const result = await readAgentThreadState(session, { threadId, mode: "code" });

    expect(result).toMatchObject({
      kind: "read",
      state: {
        status: "waiting-for-person",
        waitingInOctant: [{ kind: "approval", text: "Allow the command?" }],
      },
    });
    port.mockRestore();
  });
});

describe("recent threads in the terminal", () => {
  it("orders checkout threads by their last turn, which a thread's record does not follow", async () => {
    const at = (day: number) => `2026-11-${String(day).padStart(2, "0")}T12:00:00.000Z`;
    const turned = "00000000-0000-4000-8000-000000000011";
    const read = "00000000-0000-4000-8000-000000000012";
    const checkoutThread = (id: string, title: string, updatedAt: string) => ({
      id,
      projectId,
      bindingRevisionId: "00000000-0000-4000-8000-000000000004",
      repositoryId: `repo_${"a".repeat(64)}`,
      checkoutId: "00000000-0000-4000-8000-000000000005",
      title,
      lifecycle: "active",
      providerInstanceId: "00000000-0000-4000-8000-000000000006",
      modelId: "model",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget: {
        branchIntent: "feature/ages",
        remoteName: "origin",
        proposedBaseRepository: "acme/app",
        proposedBaseBranch: "main",
        outcomeKind: "local-implementation",
        confirmedAt: at(1),
      },
      version: 1,
      createdAt: at(1),
      updatedAt,
    });
    const session: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "test",
      close: async () => undefined,
      send: async (request) =>
        request.path === "/api/code/navigation"
          ? {
              status: 200,
              body: {
                threads: [
                  checkoutThread(turned, "Turned since", at(1)),
                  checkoutThread(read, "Only read since", at(2)),
                ],
                // The later sequence is a window reading the second thread's checkout.
                activity: [
                  { threadId: turned, lastSequence: 4, lastTurnAt: at(5) },
                  { threadId: read, lastSequence: 9 },
                ],
                runtime: [],
              },
            }
          : { status: 404, body: {} },
    };
    const project = { id: projectId, name: "Repo", type: "code" } as never;

    const rows = await listRecentAgentThreads(session, { projects: [project], project });

    expect(rows.map((row) => [row.title, row.updatedAt])).toEqual([
      ["Turned since", at(5)],
      ["Only read since", at(2)],
    ]);
  });

  it("orders folder threads by their last turn, which a thread's record does not follow", async () => {
    const at = (day: number) => `2026-11-${String(day).padStart(2, "0")}T12:00:00.000Z`;
    const turned = "00000000-0000-4000-8000-000000000021";
    const quiet = "00000000-0000-4000-8000-000000000022";
    const folderThread = (id: string, title: string, updatedAt: string) => ({
      id,
      projectId,
      title,
      lifecycle: "active",
      providerInstanceId: "00000000-0000-4000-8000-000000000006",
      modelId: "model",
      version: 1,
      createdAt: at(1),
      updatedAt,
    });
    const session: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "test",
      close: async () => undefined,
      send: async (request) =>
        request.path === "/api/work/threads/bootstrap"
          ? {
              status: 200,
              body: {
                threads: [
                  folderThread(turned, "Turned since", at(1)),
                  folderThread(quiet, "Renamed since", at(2)),
                ],
                runtime: [{ threadId: turned, executing: false, lastTurnAt: at(5) }],
              },
            }
          : { status: 404, body: {} },
    };
    const project = { id: projectId, name: "Notes", type: "work" } as never;

    const rows = await listRecentAgentThreads(session, { projects: [project], project });

    expect(rows.map((row) => [row.title, row.updatedAt])).toEqual([
      ["Turned since", at(5)],
      ["Renamed since", at(2)],
    ]);
  });
});
