import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { sendAgentPrompt } from "./agentHost";
import * as agentThreads from "./agentThread";
import type { AgentThreadSnapshot } from "./agentThread";
import {
  answerAgentQuestion,
  comesAfterAgentThreadCursor,
  decodeAgentThreadListCursor,
  encodeAgentThreadListCursor,
  listRecentAgentThreads,
  listWaitingRequests,
  octantThreadDeepLink,
  readAgentThreadState,
  startAgentTurn,
} from "./agentStart";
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

    const listed = await listRecentAgentThreads(session, { projects: [project], project });
    if (listed.kind !== "read") throw new Error("Expected thread list read.");
    const rows = listed.threads;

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

    const listed = await listRecentAgentThreads(session, { projects: [project], project });
    if (listed.kind !== "read") throw new Error("Expected thread list read.");
    const rows = listed.threads;

    expect(rows.map((row) => [row.title, row.updatedAt])).toEqual([
      ["Turned since", at(5)],
      ["Renamed since", at(2)],
    ]);
  });

  it("reports running, waiting, idle, and honest unknown states from summary reads without loading transcripts", async () => {
    const at = "2026-11-16T12:00:00.000Z";
    const runningId = "00000000-0000-4000-8000-000000000101";
    const waitingPersonId = "00000000-0000-4000-8000-000000000102";
    const workQuestionId = "00000000-0000-4000-8000-000000000103";
    const idleId = "00000000-0000-4000-8000-000000000104";
    const unknownId = "00000000-0000-4000-8000-000000000105";
    const chatQuestionId = "00000000-0000-4000-8000-000000000106";
    const workProject = {
      id: "00000000-0000-4000-8000-000000000090",
      name: "Work",
      type: "work",
    } as never;
    const codeProj = { id: projectId, name: "Code", type: "code" } as never;
    const requests: string[] = [];

    const mkCode = (id: string, title: string) => ({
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
        branchIntent: "feature/status",
        remoteName: "origin",
        proposedBaseRepository: "acme/app",
        proposedBaseBranch: "main",
        outcomeKind: "local-implementation",
        confirmedAt: at,
      },
      version: 1,
      createdAt: at,
      updatedAt: at,
    });
    const mkWork = (id: string, title: string) => ({
      id,
      projectId: "00000000-0000-4000-8000-000000000090",
      title,
      lifecycle: "active",
      providerInstanceId: "00000000-0000-4000-8000-000000000006",
      modelId: "model",
      version: 1,
      createdAt: at,
      updatedAt: at,
    });

    const session: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "test",
      close: async () => undefined,
      send: async (request) => {
        requests.push(request.path);
        if (request.path === "/api/code/navigation") {
          return {
            status: 200,
            body: {
              threads: [
                mkCode(runningId, "Running"),
                mkCode(waitingPersonId, "Needs approval"),
                mkCode(idleId, "Idle"),
                mkCode(unknownId, "No runtime row"),
              ],
              activity: [],
              runtime: [
                { threadId: runningId, executing: true },
                {
                  threadId: waitingPersonId,
                  executing: false,
                  awaitingInput: true,
                  awaitingKind: "approval",
                },
                { threadId: idleId, executing: false },
              ],
            },
          };
        }
        if (request.path === "/api/work/threads/bootstrap") {
          return {
            status: 200,
            body: {
              threads: [mkWork(workQuestionId, "Work provider question")],
              runtime: [
                {
                  threadId: workQuestionId,
                  executing: false,
                  awaitingInput: true,
                  awaitingKind: "user-input",
                },
              ],
            },
          };
        }
        if (request.path === "/api/chat/navigation?reads=pages") {
          return {
            status: 200,
            body: {
              threads: [
                {
                  id: chatQuestionId,
                  title: "Chat question",
                  lifecycle: "active",
                  providerInstanceId: "00000000-0000-4000-8000-000000000006",
                  modelId: "model",
                  version: 1,
                  createdAt: at,
                  updatedAt: at,
                  lastSequence: 2,
                  followUpOpen: false,
                  executing: false,
                  awaitingInput: true,
                  awaitingKind: "user-input",
                },
              ],
            },
          };
        }
        return { status: 404, body: {} };
      },
    };

    const listed = await listRecentAgentThreads(session, {
      projects: [codeProj, workProject],
      includeLocalDeepLinks: true,
    });
    if (listed.kind !== "read") throw new Error("Expected thread list read.");
    const rows = listed.threads;
    expect(requests).toEqual([
      "/api/code/navigation",
      "/api/work/threads/bootstrap",
      "/api/chat/navigation?reads=pages",
    ]);
    const statusById = new Map(rows.map((row) => [row.threadId, row.status]));
    expect(statusById.get(runningId)).toBe("running");
    expect(statusById.get(waitingPersonId)).toBe("waiting-for-person");
    expect(statusById.get(workQuestionId)).toBe("waiting-for-person");
    // Navigation summaries do not prove whether a Chat user-input ask is
    // protected (`secret: true` / `personOnly`), so list_threads stays conservative.
    expect(statusById.get(chatQuestionId)).toBe("waiting-for-person");
    expect(statusById.get(idleId)).toBe("idle");
    expect(statusById.get(unknownId)).toBe("unknown");
    expect(rows.find((row) => row.threadId === runningId)?.openInOctant).toBe(
      `octant://code/thread/${runningId}`,
    );
    expect(octantThreadDeepLink("code", runningId)).toBe(`octant://code/thread/${runningId}`);
    expect(octantThreadDeepLink("work", "not-a-uuid")).toBeUndefined();
  });

  it("aligns request answerability between list_threads and detailed read_thread for Work/Code provider questions and Chat/harness questions", async () => {
    const at = "2026-11-16T12:00:00.000Z";
    const workProjectId = "00000000-0000-4000-8000-000000000301";
    const codeProjectId = "00000000-0000-4000-8000-000000000302";
    const workProviderQuestionThread = "00000000-0000-4000-8000-000000000311";
    const codeProviderQuestionThread = "00000000-0000-4000-8000-000000000312";
    const chatQuestionThread = "00000000-0000-4000-8000-000000000313";
    const workHarnessQuestionThread = "00000000-0000-4000-8000-000000000314";
    const projects = [
      { id: workProjectId, name: "WorkProj", type: "work" },
      { id: codeProjectId, name: "CodeProj", type: "code" },
    ] as never;

    const pendingRequests = [
      {
        kind: "question",
        mode: "work",
        projectId: workProjectId,
        threadId: workProviderQuestionThread,
        threadTitle: "Work provider ask",
        requestedAt: at,
        text: "Which folder should I export to?",
        options: [{ label: "docs" }],
        answer: { requestId, expectedVersion: 2 },
      },
      {
        kind: "question",
        mode: "code",
        projectId: codeProjectId,
        threadId: codeProviderQuestionThread,
        threadTitle: "Code provider ask",
        requestedAt: at,
        text: "Which target branch?",
        options: [{ label: "main" }],
        answer: {
          threadId: codeProviderQuestionThread,
          checkoutId: "00000000-0000-4000-8000-000000000005",
          requestId: "req-code-1",
        },
      },
      {
        kind: "question",
        mode: "chat",
        threadId: chatQuestionThread,
        threadTitle: "Chat ask",
        requestedAt: at,
        text: "Short or detailed?",
        options: [{ label: "Short" }],
        answer: {
          threadId: chatQuestionThread,
          expectedVersion: 1,
          turnId: "00000000-0000-4000-8000-000000000321",
          attemptId: "00000000-0000-4000-8000-000000000322",
          requestId: "req-chat-1",
        },
      },
      {
        kind: "lead-question",
        mode: "work",
        projectId: workProjectId,
        threadId: workHarnessQuestionThread,
        threadTitle: "Work harness ask",
        requestedAt: at,
        text: "Run lint too?",
      },
    ];

    const session: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "test",
      workspace: "none",
      close: async () => undefined,
      send: async (request) => {
        if (request.path === "/api/projects/bootstrap") {
          return {
            status: 200,
            body: { active: [], archived: [], availability: [], memory: [] },
          };
        }
        if (request.path === "/api/code/navigation") {
          return {
            status: 200,
            body: {
              threads: [
                {
                  id: codeProviderQuestionThread,
                  projectId: codeProjectId,
                  bindingRevisionId: "00000000-0000-4000-8000-000000000004",
                  repositoryId: `repo_${"a".repeat(64)}`,
                  checkoutId: "00000000-0000-4000-8000-000000000005",
                  title: "Code provider ask",
                  lifecycle: "active",
                  providerInstanceId: "00000000-0000-4000-8000-000000000006",
                  modelId: "model",
                  executionPolicy: "approval-gated",
                  permissionPersistence: "current-session",
                  deliveryTarget: {
                    branchIntent: "feature/status",
                    remoteName: "origin",
                    proposedBaseRepository: "acme/app",
                    proposedBaseBranch: "main",
                    outcomeKind: "local-implementation",
                    confirmedAt: at,
                  },
                  version: 1,
                  createdAt: at,
                  updatedAt: at,
                },
              ],
              activity: [],
              runtime: [
                {
                  threadId: codeProviderQuestionThread,
                  executing: false,
                  awaitingInput: true,
                  awaitingKind: "user-input",
                },
              ],
            },
          };
        }
        if (request.path === "/api/work/threads/bootstrap") {
          return {
            status: 200,
            body: {
              threads: [
                {
                  id: workProviderQuestionThread,
                  projectId: workProjectId,
                  title: "Work provider ask",
                  lifecycle: "active",
                  providerInstanceId: "00000000-0000-4000-8000-000000000006",
                  modelId: "model",
                  version: 2,
                  createdAt: at,
                  updatedAt: at,
                },
                {
                  id: workHarnessQuestionThread,
                  projectId: workProjectId,
                  title: "Work harness ask",
                  lifecycle: "active",
                  providerInstanceId: "00000000-0000-4000-8000-000000000006",
                  modelId: "model",
                  version: 1,
                  createdAt: at,
                  updatedAt: at,
                },
              ],
              runtime: [
                {
                  threadId: workProviderQuestionThread,
                  executing: false,
                  awaitingInput: true,
                  awaitingKind: "user-input",
                },
                {
                  threadId: workHarnessQuestionThread,
                  executing: false,
                  awaitingInput: true,
                  awaitingKind: "user-input",
                },
              ],
            },
          };
        }
        if (request.path === "/api/chat/navigation?reads=pages") {
          return {
            status: 200,
            body: {
              threads: [
                {
                  id: chatQuestionThread,
                  title: "Chat ask",
                  lifecycle: "active",
                  providerInstanceId: "00000000-0000-4000-8000-000000000006",
                  modelId: "model",
                  version: 1,
                  createdAt: at,
                  updatedAt: at,
                  lastSequence: 2,
                  followUpOpen: false,
                  executing: false,
                  awaitingInput: true,
                  awaitingKind: "user-input",
                },
              ],
            },
          };
        }
        if (request.path === "/api/pending-requests") {
          return { status: 200, body: { requests: pendingRequests, truncated: false } };
        }
        if (request.path === `/api/native-harness/sessions/${workHarnessQuestionThread}`) {
          return {
            status: 200,
            body: {
              view: {
                session: {
                  id: "70000000-0000-4000-8000-000000000001",
                  threadId: workHarnessQuestionThread,
                  mode: "work",
                  leadSlotId: "default",
                  lead: {
                    hostId: "00000000-0000-4000-8000-0000000000aa",
                    providerInstanceId: "00000000-0000-4000-8000-000000000006",
                    modelId: "model",
                  },
                  status: "running",
                  turnsRun: 1,
                  cutovers: 0,
                  startedAt: at,
                  updatedAt: at,
                  version: 1,
                },
                routes: [],
                turns: [],
                reductions: [],
                interventions: [],
                activatedFollowUpIds: [],
                questions: [
                  {
                    id: "80000000-0000-4000-8000-000000000099",
                    prompt: "Run lint too?",
                    options: ["Yes", "No"],
                    status: "pending",
                    askedAt: at,
                  },
                ],
              },
            },
          };
        }
        return { status: 404, body: {} };
      },
    };

    const portSpy = vi
      .spyOn(agentThreads, "agentThreadPort")
      .mockImplementation((_s, mode, id) => ({
        mode,
        threadId: id,
        read: async () => ({
          id,
          mode,
          title: id,
          providerInstanceId: "provider",
          modelId: "model",
          version: 1,
          turns: [],
          workItems: [],
          ...(id === chatQuestionThread
            ? {
                pendingQuestion: {
                  id: "req-chat-1",
                  prompt: "Short or detailed?",
                  options: ["Short"],
                },
              }
            : {}),
        }),
        send: async () => ({ kind: "sent" }),
        interrupt: async () => ({ kind: "nothing-running" }),
      }));

    try {
      const listed = await listRecentAgentThreads(session, { projects });
      if (listed.kind !== "read") throw new Error("Expected thread list read.");
      const listStatus = new Map(listed.threads.map((row) => [row.threadId, row.status]));

      const workProviderRead = await readAgentThreadState(session, {
        threadId: workProviderQuestionThread,
        mode: "work",
      });
      const codeProviderRead = await readAgentThreadState(session, {
        threadId: codeProviderQuestionThread,
        mode: "code",
      });
      const chatRead = await readAgentThreadState(session, {
        threadId: chatQuestionThread,
        mode: "chat",
      });
      const workHarnessRead = await readAgentThreadState(session, {
        threadId: workHarnessQuestionThread,
        mode: "work",
      });
      const waiting = await listWaitingRequests(session);

      if (
        workProviderRead.kind !== "read" ||
        codeProviderRead.kind !== "read" ||
        chatRead.kind !== "read" ||
        workHarnessRead.kind !== "read" ||
        waiting.kind !== "read"
      ) {
        throw new Error("Expected all detailed reads to succeed.");
      }

      // Work and Code provider questions agree 100% between list_threads and read_thread: waiting-for-person.
      expect(workProviderRead.state.status).toBe("waiting-for-person");
      expect(listStatus.get(workProviderQuestionThread)).toBe(workProviderRead.state.status);
      expect(codeProviderRead.state.status).toBe("waiting-for-person");
      expect(listStatus.get(codeProviderQuestionThread)).toBe(codeProviderRead.state.status);

      // Ordinary Chat question is answerable in read_thread & list_waiting; list_threads stays conservative.
      expect(chatRead.state.status).toBe("waiting-for-answer");
      expect(listStatus.get(chatQuestionThread)).toBe("waiting-for-person");

      // Work harness lead-question is answerable in read_thread & list_waiting; list_threads stays conservative.
      expect(workHarnessRead.state.status).toBe("waiting-for-answer");
      expect(listStatus.get(workHarnessQuestionThread)).toBe("waiting-for-person");
      const waitingByThread = new Map(waiting.requests.map((entry) => [entry.threadId, entry]));
      expect(waitingByThread.get(workProviderQuestionThread)?.answerableHere).toBe(false);
      expect(waitingByThread.get(codeProviderQuestionThread)?.answerableHere).toBe(false);
      expect(waitingByThread.get(chatQuestionThread)?.answerableHere).toBe(true);
      expect(waitingByThread.get(workHarnessQuestionThread)?.answerableHere).toBe(true);
    } finally {
      portSpy.mockRestore();
    }
  });

  it("refuses with a categorized error instead of silently omitting a failed mode", async () => {
    const session: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "test",
      close: async () => undefined,
      send: async (request) => {
        if (request.path === "/api/code/navigation") {
          return { status: 200, body: { threads: [], activity: [], runtime: [] } };
        }
        if (request.path === "/api/work/threads/bootstrap") {
          return { status: 503, body: { message: "Work store warming up" } };
        }
        return { status: 200, body: { threads: [] } };
      },
    };
    const result = await listRecentAgentThreads(session, { projects: [] });
    expect(result).toEqual({
      kind: "refused",
      category: "unavailable",
      message: "Work store warming up",
    });
  });

  it("traverses over 100 eligible threads across mixed modes, tied timestamps, hidden Projects, and changed grants without gaps or duplicates", async () => {
    const visibleCodeProject = "00000000-0000-4000-8000-000000000201";
    const visibleWorkProject = "00000000-0000-4000-8000-000000000202";
    const hiddenProject = "00000000-0000-4000-8000-000000000203";
    const projects = [
      { id: visibleCodeProject, name: "Visible Code", type: "code" },
      { id: visibleWorkProject, name: "Visible Work", type: "work" },
    ] as never;

    const tiedAt = (group: number) =>
      `2026-11-${String(1 + (group % 20)).padStart(2, "0")}T12:00:00.000Z`;
    const codeThreads = Array.from({ length: 50 }, (_, idx) => ({
      id: `10000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
      projectId: idx < 45 ? visibleCodeProject : hiddenProject,
      bindingRevisionId: "00000000-0000-4000-8000-000000000004",
      repositoryId: `repo_${"b".repeat(64)}`,
      checkoutId: "00000000-0000-4000-8000-000000000005",
      title: `Code ${idx + 1}`,
      lifecycle: "active",
      providerInstanceId: "00000000-0000-4000-8000-000000000006",
      modelId: "model",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget: {
        branchIntent: "feature/paging",
        remoteName: "origin",
        proposedBaseRepository: "acme/app",
        proposedBaseBranch: "main",
        outcomeKind: "local-implementation",
        confirmedAt: tiedAt(idx),
      },
      version: 1,
      createdAt: tiedAt(idx),
      updatedAt: tiedAt(idx),
    }));
    const workThreads = Array.from({ length: 45 }, (_, idx) => ({
      id: `20000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
      projectId: visibleWorkProject,
      title: `Work ${idx + 1}`,
      lifecycle: "active",
      providerInstanceId: "00000000-0000-4000-8000-000000000006",
      modelId: "model",
      version: 1,
      createdAt: tiedAt(idx),
      updatedAt: tiedAt(idx),
    }));
    const chatThreads = Array.from({ length: 45 }, (_, idx) => ({
      id: `30000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
      title: `Chat ${idx + 1}`,
      lifecycle: "active",
      providerInstanceId: "00000000-0000-4000-8000-000000000006",
      modelId: "model",
      version: 1,
      createdAt: tiedAt(idx),
      updatedAt: tiedAt(idx),
      lastSequence: idx + 1,
      followUpOpen: false,
      executing: false,
    }));

    let summaryRequests = 0;
    const session: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "test",
      close: async () => undefined,
      send: async (request) => {
        summaryRequests += 1;
        if (request.path === "/api/code/navigation") {
          return {
            status: 200,
            body: {
              threads: codeThreads,
              activity: [],
              runtime: codeThreads.map((entry) => ({ threadId: entry.id, executing: false })),
            },
          };
        }
        if (request.path === "/api/work/threads/bootstrap") {
          return {
            status: 200,
            body: {
              threads: workThreads,
              runtime: workThreads.map((entry) => ({ threadId: entry.id, executing: false })),
            },
          };
        }
        if (request.path === "/api/chat/navigation?reads=pages") {
          return { status: 200, body: { threads: chatThreads } };
        }
        return { status: 404, body: {} };
      },
    };

    const allowedProjects = new Set([visibleCodeProject, visibleWorkProject]);
    const key = randomBytes(32);
    const caller = "grant:1";
    const query = "all";
    const visited: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    for (;;) {
      const listed = await listRecentAgentThreads(session, { projects });
      if (listed.kind !== "read") throw new Error("Expected thread list read.");
      const all = listed.threads;
      const eligible = all.filter(
        (row) =>
          row.mode === "chat" ||
          (row.projectName !== undefined &&
            ((row.mode === "code" && allowedProjects.has(visibleCodeProject)) ||
              (row.mode === "work" && allowedProjects.has(visibleWorkProject)))),
      );
      const after =
        cursor === undefined
          ? undefined
          : decodeAgentThreadListCursor({ cursor, key, caller, query });
      if (cursor !== undefined) expect(after).toBeDefined();
      const remaining =
        after === undefined
          ? eligible
          : eligible.filter((row) => comesAfterAgentThreadCursor(row, after));
      const page = remaining.slice(0, 35);
      visited.push(...page.map((row) => row.threadId));
      pages += 1;
      const last = page.at(-1);
      if (remaining.length <= 35 || last === undefined) break;
      cursor = encodeAgentThreadListCursor({
        key,
        caller,
        query,
        after: { updatedAt: last.updatedAt, mode: last.mode, threadId: last.threadId },
      });
    }
    // 45 visible Code + 45 Work + 45 Chat = 135 eligible (5 hidden Code threads excluded).
    expect(visited).toHaveLength(135);
    expect(new Set(visited).size).toBe(135);
    expect(summaryRequests).toBe(pages * 3);

    // Cursor rejects wrong caller and wrong query.
    expect(cursor).toBeDefined();
    expect(
      decodeAgentThreadListCursor({
        cursor: cursor ?? "",
        key,
        caller: "grant:2",
        query,
      }),
    ).toBeUndefined();
    expect(
      decodeAgentThreadListCursor({
        cursor: cursor ?? "",
        key,
        caller,
        query: "different-query",
      }),
    ).toBeUndefined();

    // Narrowing the grant mid-traversal drops newly disallowed Work threads on the next page.
    const firstListed = await listRecentAgentThreads(session, { projects });
    if (firstListed.kind !== "read") throw new Error("Expected thread list read.");
    const firstAll = firstListed.threads;
    const page1 = firstAll
      .filter((row) => row.projectName !== undefined || row.mode === "chat")
      .slice(0, 20);
    const midCursor = encodeAgentThreadListCursor({
      key,
      caller,
      query,
      after: {
        updatedAt: page1.at(-1)?.updatedAt ?? "",
        mode: page1.at(-1)?.mode ?? "code",
        threadId: page1.at(-1)?.threadId ?? "",
      },
    });
    const afterMid = decodeAgentThreadListCursor({ cursor: midCursor, key, caller, query });
    expect(afterMid).toBeDefined();
    // Grant removes visibleWorkProject before page 2:
    const narrowedRead = await listRecentAgentThreads(session, {
      projects: [{ id: visibleCodeProject, name: "Visible Code", type: "code" }] as never,
      modes: new Set(["code"]),
    });
    if (narrowedRead.kind !== "read") throw new Error("Expected narrowed thread list read.");
    const narrowed = narrowedRead.threads.filter(
      (row) =>
        row.projectName === "Visible Code" &&
        afterMid !== undefined &&
        comesAfterAgentThreadCursor(row, afterMid),
    );
    expect(narrowed.every((row) => row.mode === "code")).toBe(true);
  });

  it("keeps generated continuation cursors within the accepted size limit for long folder paths and Project names", () => {
    const key = randomBytes(32);
    const caller = `grant:${"00000000-0000-4000-8000-000000000999"}`;
    const longFolder = `/Users/developer/${"nested-workspace-segment/".repeat(16)}repo`;
    const longProject = `Very Long Project Name ${"x".repeat(180)}`;
    const query = JSON.stringify({
      mode: "code",
      project: longProject,
      folder: longFolder,
    });
    const after = {
      updatedAt: "2026-12-29T10:30:00.000Z",
      mode: "code" as const,
      threadId: "10000000-0000-4000-8000-000000000042",
    };

    const cursor = encodeAgentThreadListCursor({ key, caller, query, after });
    expect(cursor.length).toBeLessThanOrEqual(512);
    expect(decodeAgentThreadListCursor({ cursor, key, caller, query })).toEqual(after);
    expect(
      decodeAgentThreadListCursor({
        cursor,
        key,
        caller,
        query: `${query}-different`,
      }),
    ).toBeUndefined();
    expect(
      decodeAgentThreadListCursor({
        cursor,
        key,
        caller: "grant:other",
        query,
      }),
    ).toBeUndefined();
  });

  it("paginates /api/chat/navigation?reads=pages beyond row 1,000 and fails closed on continuation errors or cursor loops", async () => {
    const allowedChatProject = "00000000-0000-4000-8000-000000000401";
    const otherChatProject = "00000000-0000-4000-8000-000000000402";
    const projects = [{ id: allowedChatProject, name: "Scoped Chat", type: "chat" }] as never;
    const mkChat = (index: number, chatProjectId: string) => ({
      id: `40000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      projectId: chatProjectId,
      title: `Chat ${index}`,
      lifecycle: "active",
      providerInstanceId: "00000000-0000-4000-8000-000000000006",
      modelId: "model",
      version: 1,
      createdAt: "2026-11-16T12:00:00.000Z",
      updatedAt: "2026-11-16T12:00:00.000Z",
      lastSequence: 1,
      followUpOpen: false,
      executing: false,
    });
    // Page 1 holds 1,000 rows belonging to another Project; the scoped grant's
    // eligible Chat is row 1,001 on page 2.
    const page1Threads = Array.from({ length: 1_000 }, (_, idx) =>
      mkChat(idx + 1, otherChatProject),
    );
    const eligibleChat = mkChat(1_001, allowedChatProject);
    const requestedPaths: string[] = [];
    const session: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "test",
      close: async () => undefined,
      send: async (request) => {
        requestedPaths.push(request.path);
        if (request.path === "/api/chat/navigation?reads=pages") {
          return {
            status: 200,
            body: {
              threads: page1Threads,
              truncated: true,
              nextCursor: "cursor-page-2",
            },
          };
        }
        if (request.path === "/api/chat/navigation?reads=pages&before=cursor-page-2") {
          return {
            status: 200,
            body: { threads: [eligibleChat] },
          };
        }
        return { status: 404, body: {} };
      },
    };

    const listed = await listRecentAgentThreads(session, {
      projects,
      project: { id: allowedChatProject, name: "Scoped Chat", type: "chat" } as never,
      modes: new Set(["chat"]),
    });
    if (listed.kind !== "read") throw new Error("Expected multi-page Chat list read.");
    expect(requestedPaths).toEqual([
      "/api/chat/navigation?reads=pages",
      "/api/chat/navigation?reads=pages&before=cursor-page-2",
    ]);
    expect(listed.threads).toHaveLength(1);
    expect(listed.threads[0]?.threadId).toBe(eligibleChat.id);
    expect(listed.threads[0]?.projectName).toBe("Scoped Chat");

    // Failing continuation page fails closed with typed refusal instead of returning partial page 1.
    const failingSession: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "test",
      close: async () => undefined,
      send: async (request) => {
        if (request.path === "/api/chat/navigation?reads=pages") {
          return {
            status: 200,
            body: {
              threads: [eligibleChat],
              truncated: true,
              nextCursor: "cursor-broken",
            },
          };
        }
        return { status: 503, body: { message: "Continuation unavailable" } };
      },
    };
    const failed = await listRecentAgentThreads(failingSession, {
      projects,
      modes: new Set(["chat"]),
    });
    expect(failed).toEqual({
      kind: "refused",
      category: "unavailable",
      message: "Continuation unavailable",
    });

    // Repeated continuation cursor trips loop guard and fails closed.
    const loopingSession: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "test",
      close: async () => undefined,
      send: async () => ({
        status: 200,
        body: {
          threads: [eligibleChat],
          truncated: true,
          nextCursor: "cursor-stuck",
        },
      }),
    };
    const looped = await listRecentAgentThreads(loopingSession, {
      projects,
      modes: new Set(["chat"]),
    });
    expect(looped).toMatchObject({ kind: "refused", category: "unavailable" });
  });

  it("classifies protected secret Chat questions as waiting-for-person in both list_threads and read_thread while ordinary Chat questions return waiting-for-answer on detailed read", async () => {
    const at = "2026-11-16T12:00:00.000Z";
    const secretChatId = "00000000-0000-4000-8000-000000000501";
    const ordinaryChatId = "00000000-0000-4000-8000-000000000502";
    const mkChatView = (id: string, prompt: string, secret?: true) => ({
      thread: {
        id,
        title: secret === true ? "Secret ask" : "Ordinary ask",
        lifecycle: "active",
        providerInstanceId: "00000000-0000-4000-8000-000000000006",
        modelId: "model",
        researchEnabled: false,
        researchRouting: "automatic",
        personalityInstructions: "Be concise.",
        version: 1,
        createdAt: at,
        updatedAt: at,
      },
      turns: [
        {
          id: "50000000-0000-4000-8000-000000000001",
          threadId: id,
          sequence: 1,
          userMessageRef: {
            contentId: "60000000-0000-4000-8000-000000000001",
            role: "user",
            digest: "a".repeat(64),
            byteLength: 11,
          },
          attachmentIds: [],
          createdAt: at,
          attempts: [
            {
              id: "51000000-0000-4000-8000-000000000001",
              turnId: "50000000-0000-4000-8000-000000000001",
              threadId: id,
              providerInstanceId: "00000000-0000-4000-8000-000000000006",
              providerSessionId: "52000000-0000-4000-8000-000000000001",
              modelId: "model",
              contextManifestId: "53000000-0000-4000-8000-000000000001",
              outcome: "waiting",
              responseRefs: [],
              citationIds: [],
              createdAt: at,
              updatedAt: at,
              pendingQuestion: {
                requestId: secret === true ? "req-secret" : "req-ordinary",
                prompt,
                options: [],
                ...(secret === true ? { secret: true } : {}),
              },
            },
          ],
        },
      ],
      lastSequence: 1,
      contents: [
        {
          contentId: "60000000-0000-4000-8000-000000000001",
          role: "user",
          body: "Please help",
          digest: "a".repeat(64),
          byteLength: 11,
        },
      ],
      attachments: [],
      citations: [],
      workItems: [],
      workListVersion: 0,
      followUpVersion: 0,
    });

    const session: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "test",
      workspace: "none",
      close: async () => undefined,
      send: async (request) => {
        if (request.path === "/api/projects/bootstrap") {
          return {
            status: 200,
            body: { active: [], archived: [], availability: [], memory: [] },
          };
        }
        if (request.path === "/api/chat/navigation?reads=pages") {
          return {
            status: 200,
            body: {
              threads: [
                {
                  id: secretChatId,
                  title: "Secret ask",
                  lifecycle: "active",
                  providerInstanceId: "00000000-0000-4000-8000-000000000006",
                  modelId: "model",
                  version: 1,
                  createdAt: at,
                  updatedAt: at,
                  lastSequence: 1,
                  followUpOpen: false,
                  executing: false,
                  awaitingInput: true,
                  awaitingKind: "user-input",
                },
                {
                  id: ordinaryChatId,
                  title: "Ordinary ask",
                  lifecycle: "active",
                  providerInstanceId: "00000000-0000-4000-8000-000000000006",
                  modelId: "model",
                  version: 1,
                  createdAt: at,
                  updatedAt: at,
                  lastSequence: 1,
                  followUpOpen: false,
                  executing: false,
                  awaitingInput: true,
                  awaitingKind: "user-input",
                },
              ],
            },
          };
        }
        if (request.path === `/api/chat/threads/${secretChatId}`) {
          return { status: 200, body: mkChatView(secretChatId, "Paste your API key", true) };
        }
        if (request.path === `/api/chat/threads/${ordinaryChatId}`) {
          return { status: 200, body: mkChatView(ordinaryChatId, "Short or detailed?") };
        }
        if (request.path === "/api/pending-requests") {
          return {
            status: 200,
            body: {
              truncated: false,
              requests: [
                {
                  kind: "question",
                  mode: "chat",
                  threadId: secretChatId,
                  threadTitle: "Secret ask",
                  requestedAt: at,
                  text: "Paste your API key",
                  options: [],
                  secret: true,
                  answer: {
                    threadId: secretChatId,
                    expectedVersion: 1,
                    turnId: "50000000-0000-4000-8000-000000000001",
                    attemptId: "51000000-0000-4000-8000-000000000001",
                    requestId: "req-secret",
                  },
                },
                {
                  kind: "question",
                  mode: "chat",
                  threadId: ordinaryChatId,
                  threadTitle: "Ordinary ask",
                  requestedAt: at,
                  text: "Short or detailed?",
                  options: [],
                  answer: {
                    threadId: ordinaryChatId,
                    expectedVersion: 1,
                    turnId: "50000000-0000-4000-8000-000000000001",
                    attemptId: "51000000-0000-4000-8000-000000000001",
                    requestId: "req-ordinary",
                  },
                },
              ],
            },
          };
        }
        return { status: 404, body: {} };
      },
    };

    const listed = await listRecentAgentThreads(session, {
      projects: [],
      modes: new Set(["chat"]),
    });
    const secretRead = await readAgentThreadState(session, {
      threadId: secretChatId,
      mode: "chat",
    });
    const ordinaryRead = await readAgentThreadState(session, {
      threadId: ordinaryChatId,
      mode: "chat",
    });
    const waiting = await listWaitingRequests(session);
    const answerRefusal = await answerAgentQuestion(session, {
      threadId: secretChatId,
      questionId: "req-secret",
      answer: "sk-test-secret",
    });

    if (
      listed.kind !== "read" ||
      secretRead.kind !== "read" ||
      ordinaryRead.kind !== "read" ||
      waiting.kind !== "read"
    ) {
      throw new Error("Expected reads to succeed.");
    }
    const listStatus = new Map(listed.threads.map((row) => [row.threadId, row.status]));
    // Both list_threads and read_thread classify the secret Chat question as waiting-for-person.
    expect(listStatus.get(secretChatId)).toBe("waiting-for-person");
    expect(secretRead.state.status).toBe("waiting-for-person");
    expect(secretRead.state.questions).toEqual([]);
    expect(secretRead.state.waitingInOctant).toEqual([
      { kind: "question", text: "Paste your API key" },
    ]);

    // Ordinary non-secret Chat question returns waiting-for-answer on detailed read.
    expect(listStatus.get(ordinaryChatId)).toBe("waiting-for-person");
    expect(ordinaryRead.state.status).toBe("waiting-for-answer");
    expect(ordinaryRead.state.questions).toEqual([
      { questionId: "req-ordinary", prompt: "Short or detailed?", options: [] },
    ]);

    const waitingByThread = new Map(waiting.requests.map((entry) => [entry.threadId, entry]));
    expect(waitingByThread.get(secretChatId)?.answerableHere).toBe(false);
    expect(waitingByThread.get(ordinaryChatId)?.answerableHere).toBe(true);
    expect(answerRefusal).toMatchObject({ kind: "refused", category: "forbidden" });
  });

  it("forwards caller-planned turn correlation IDs through startAgentTurn", async () => {
    const plannedTurnId = "11111111-1111-4111-8111-111111111111";
    let observedPlannedTurnId: string | undefined;
    let listed = false;
    const port: agentThreads.AgentThreadPort = {
      mode: "code",
      threadId,
      read: async () => ({
        id: threadId,
        mode: "code",
        title: "Planned turn",
        providerInstanceId: "provider",
        modelId: "model",
        version: 1,
        workItems: [],
        turns: listed
          ? [
              {
                id: plannedTurnId,
                at: "2026-11-16T12:00:00.000Z",
                prompt: "Go",
                reply: "",
                replyAt: "2026-11-16T12:00:00.000Z",
                outcome: "streaming",
              },
            ]
          : [],
      }),
      send: async (_prompt, extras) => {
        observedPlannedTurnId = extras?.plannedTurnId;
        listed = true;
        return { kind: "sent" };
      },
      interrupt: async () => ({ kind: "nothing-running" }),
    };

    const started = await startAgentTurn(port, "Go", {
      pollIntervalMs: 1,
      plannedTurnId,
    });
    expect(observedPlannedTurnId).toBe(plannedTurnId);
    expect(started).toMatchObject({ kind: "started", turnId: plannedTurnId });
  });

  it("does not accept another concurrent request's turn when a held idempotent send is refused", async () => {
    const plannedTurnId = "11111111-1111-4111-8111-111111111111";
    const otherTurnId = "22222222-2222-4222-8222-222222222222";
    const sendGate = Promise.withResolvers<{
      readonly kind: "refused";
      readonly category: "conflict";
      readonly message: string;
    }>();
    const otherTurnObserved = Promise.withResolvers<void>();
    let reads = 0;

    const port: agentThreads.AgentThreadPort = {
      mode: "code",
      threadId,
      read: async () => {
        reads += 1;
        if (reads >= 2) otherTurnObserved.resolve();
        return {
          id: threadId,
          mode: "code",
          title: "Concurrent race",
          providerInstanceId: "provider",
          modelId: "model",
          version: 1,
          workItems: [],
          turns:
            reads >= 2
              ? [
                  {
                    id: otherTurnId,
                    at: "2026-11-16T12:00:00.000Z",
                    prompt: "Someone else's turn",
                    reply: "",
                    replyAt: "2026-11-16T12:00:00.000Z",
                    outcome: "streaming",
                  },
                ]
              : [],
        };
      },
      send: async () => await sendGate.promise,
      interrupt: async () => ({ kind: "nothing-running" }),
    };

    const starting = startAgentTurn(port, "My prompt", {
      pollIntervalMs: 1,
      plannedTurnId,
    });
    await otherTurnObserved.promise;
    sendGate.resolve({
      kind: "refused",
      category: "conflict",
      message: "Thread already has a turn running.",
    });

    const result = await starting;
    expect(result).toEqual({
      kind: "refused",
      category: "conflict",
      message: "Thread already has a turn running.",
    });
  });

  it("matches Chat turns by submissionId rather than displayed server turn ID", async () => {
    const plannedSubmissionId = "33333333-3333-4333-8333-333333333333";
    const otherSubmissionId = "44444444-4444-4444-8444-444444444444";
    const serverTurnId = "55555555-5555-4555-8555-555555555555";
    const sendGate = Promise.withResolvers<{
      readonly kind: "sent";
      readonly confirmedCorrelationId: string;
    }>();
    let reads = 0;

    const port: agentThreads.AgentThreadPort = {
      mode: "chat",
      threadId,
      read: async () => {
        reads += 1;
        if (reads === 1) {
          return {
            id: threadId,
            mode: "chat",
            title: "Chat submission match",
            providerInstanceId: "provider",
            modelId: "model",
            version: 1,
            workItems: [],
            turns: [],
          };
        }
        if (reads === 2) {
          return {
            id: threadId,
            mode: "chat",
            title: "Chat submission match",
            providerInstanceId: "provider",
            modelId: "model",
            version: 2,
            workItems: [],
            turns: [
              {
                id: "66666666-6666-4666-8666-666666666666",
                submissionId: otherSubmissionId,
                at: "2026-11-16T12:00:00.000Z",
                prompt: "Other",
                reply: "",
                replyAt: "2026-11-16T12:00:00.000Z",
                outcome: "streaming",
              },
            ],
          };
        }
        return {
          id: threadId,
          mode: "chat",
          title: "Chat submission match",
          providerInstanceId: "provider",
          modelId: "model",
          version: 3,
          workItems: [],
          turns: [
            {
              id: "66666666-6666-4666-8666-666666666666",
              submissionId: otherSubmissionId,
              at: "2026-11-16T12:00:00.000Z",
              prompt: "Other",
              reply: "",
              replyAt: "2026-11-16T12:00:00.000Z",
              outcome: "completed",
            },
            {
              id: serverTurnId,
              submissionId: plannedSubmissionId,
              at: "2026-11-16T12:00:01.000Z",
              prompt: "Mine",
              reply: "",
              replyAt: "2026-11-16T12:00:01.000Z",
              outcome: "streaming",
            },
          ],
        };
      },
      send: async () => await sendGate.promise,
      interrupt: async () => ({ kind: "nothing-running" }),
    };

    const result = await startAgentTurn(port, "Mine", {
      pollIntervalMs: 1,
      plannedTurnId: plannedSubmissionId,
    });
    sendGate.resolve({ kind: "sent", confirmedCorrelationId: plannedSubmissionId });

    expect(result).toMatchObject({ kind: "started", turnId: serverTurnId });
  });

  it("preserves unavailable on unkeyed Chat 503 while classifying keyed 503 as unconfirmed and pre-dispatch refusals as unavailable", async () => {
    const view = {
      thread: { id: threadId, version: 1 },
    } as unknown as Parameters<typeof sendAgentPrompt>[1];

    const session503: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "test",
      close: async () => undefined,
      send: async () => ({ status: 503, body: { message: "Upstream busy" } }),
    };
    const unkeyed = await sendAgentPrompt(session503, view, "Hello");
    expect(unkeyed).toEqual({
      kind: "refused",
      category: "unavailable",
      message: "Upstream busy",
    });

    const keyed = await sendAgentPrompt(session503, view, "Hello", {
      plannedTurnId: "11111111-1111-4111-8111-111111111111",
    });
    expect(keyed).toEqual({
      kind: "refused",
      category: "unconfirmed",
      message: "Upstream busy",
    });

    const sessionPreDispatch: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "test",
      close: async () => undefined,
      send: async () => ({
        status: 503,
        body: {
          category: "unavailable",
          refusalCode: "outside-content-mark-failed",
          preDispatchRefusal: true,
          message: "Octant could not mark that thread for outside content; nothing was sent.",
        },
      }),
    };
    const preDispatch = await sendAgentPrompt(sessionPreDispatch, view, "Hello", {
      plannedTurnId: "11111111-1111-4111-8111-111111111111",
    });
    expect(preDispatch).toEqual({
      kind: "refused",
      category: "unavailable",
      message: "Octant could not mark that thread for outside content; nothing was sent.",
    });
  });
});
