import { describe, expect, it, vi } from "vitest";
import {
  decodeWorkRequest,
  decodeWorkRequestId,
  decodeThreadId,
  decodeProjectId,
  decodeWindowId,
} from "@octant/contracts";
import {
  WorkRequestApplicationError,
  WorkRequestApplicationService,
} from "./workRequestApplicationService";
import { WorkRequestProjection } from "./workRequestProjection";
import { FolderThreadServiceError } from "./folderThreadService";
import { WorkRequestService } from "./workRequestService";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000801");
const projectId = decodeProjectId("00000000-0000-4000-8000-000000000901");
const otherProjectId = decodeProjectId("00000000-0000-4000-8000-000000000904");
const threadId = decodeThreadId("00000000-0000-4000-8000-000000000902");
const requestId = decodeWorkRequestId("00000000-0000-4000-8000-000000000903");

const pendingRequest = decodeWorkRequest({
  requestId,
  projectId,
  threadId,
  providerInstanceId: "00000000-0000-4000-8000-000000000905",
  providerSessionId: "00000000-0000-4000-8000-000000000906",
  providerRequestId: "provider-req-1",
  detail: { kind: "approval", action: "run-terminal-command", description: "Run `bun install`." },
  status: "pending",
  requestedAt: "2026-08-10T08:00:00.000Z",
  version: 1,
});

function fixture(
  overrides: {
    activeProjects?: ReadonlyArray<{ id: unknown; type: string }>;
    threads?: ReadonlyArray<{ id: unknown; projectId: unknown; title?: string }>;
    archivedThreads?: ReadonlyArray<{ id: unknown; projectId: unknown; title?: string }>;
    requestsOverride?: Record<string, unknown>;
  } = {},
) {
  const projects = {
    bootstrap: vi.fn(async () => ({
      active: overrides.activeProjects ?? [{ id: projectId, type: "work" }],
      archived: [],
      availability: [],
      memory: [],
    })),
  };
  const threads = {
    bootstrap: vi.fn(async () => ({
      threads: overrides.threads ?? [{ id: threadId, projectId }],
    })),
    // Like the folder thread service: one thread by id, archived or not, and a
    // "not found" failure for anything the window cannot open.
    thread: vi.fn(async (_windowId: unknown, id: string) => {
      const found = [
        ...(overrides.threads ?? [{ id: threadId, projectId }]),
        ...(overrides.archivedThreads ?? []),
      ].find((candidate) => String(candidate.id) === id);
      if (found === undefined) {
        throw new FolderThreadServiceError({
          category: "invalid",
          message: "Thread was not found.",
        });
      }
      return { title: "", ...found };
    }),
  };
  const requests = {
    lookup: vi.fn(() => pendingRequest),
    listPending: vi.fn(() => [pendingRequest]),
    listForThread: vi.fn(() => [pendingRequest]),
    resolve: vi.fn(() => ({
      status: "ok" as const,
      request: { ...pendingRequest, status: "resolved" as const },
    })),
    cancel: vi.fn(() => ({
      status: "ok" as const,
      request: { ...pendingRequest, status: "cancelled" as const },
    })),
    ...overrides.requestsOverride,
  };
  const service = new WorkRequestApplicationService({
    requests: requests as never,
    projects: projects as never,
    threads: threads as never,
  });
  return { service, projects, threads, requests };
}

describe("WorkRequestApplicationService.list", () => {
  it("lists pending requests for an authorized folder Project", async () => {
    const { service, requests } = fixture();
    const list = await service.list(windowId, projectId);
    expect(list.requests).toHaveLength(1);
    expect(requests.listPending).toHaveBeenCalledWith(projectId);
  });

  it("rejects a Project the window cannot access", async () => {
    const { service } = fixture({ activeProjects: [] });
    await expect(service.list(windowId, projectId)).rejects.toBeInstanceOf(
      WorkRequestApplicationError,
    );
  });

  it("rejects a Project that is not a folder Project", async () => {
    const { service } = fixture({ activeProjects: [{ id: projectId, type: "chat" }] });
    await expect(service.list(windowId, projectId)).rejects.toBeInstanceOf(
      WorkRequestApplicationError,
    );
  });

  it("scopes the list to a thread when threadId is supplied", async () => {
    const { service, requests } = fixture();
    const list = await service.list(windowId, projectId, threadId);
    expect(list.requests).toHaveLength(1);
    expect(requests.listForThread).toHaveBeenCalledWith(projectId, threadId);
  });

  it("reads the pending requests of an archived thread the window can still open", async () => {
    const { service, requests } = fixture({
      threads: [],
      archivedThreads: [{ id: threadId, projectId }],
    });
    const list = await service.list(windowId, projectId, threadId);
    expect(list.requests).toHaveLength(1);
    expect(requests.listForThread).toHaveBeenCalledWith(projectId, threadId);
  });

  it("refuses a thread the window cannot open", async () => {
    const { service } = fixture({ threads: [] });
    await expect(service.list(windowId, projectId, threadId)).rejects.toMatchObject({
      failure: { code: "unauthorized" },
    });
  });

  it("rejects a thread that does not belong to the requested Project", async () => {
    const { service } = fixture({ threads: [{ id: threadId, projectId: otherProjectId }] });
    await expect(service.list(windowId, projectId, threadId)).rejects.toBeInstanceOf(
      WorkRequestApplicationError,
    );
  });

  it("bounds the Project pending list to the 128 most recent requests before decoding", async () => {
    const requests = manyRequests(150);
    const { service } = fixture({ requestsOverride: { listPending: vi.fn(() => requests) } });
    const list = await service.list(windowId, projectId);
    expect(list.requests).toHaveLength(128);
    expect(list.requests[0]).toEqual(requests[149]);
    const oldest = requests.slice(0, 22).map((request) => request.requestId);
    for (const request of list.requests) {
      expect(oldest).not.toContain(request.requestId);
    }
  });

  it("bounds the thread-scoped pending list to 128 requests before decoding", async () => {
    const requests = manyRequests(150);
    const { service } = fixture({ requestsOverride: { listForThread: vi.fn(() => requests) } });
    const list = await service.list(windowId, projectId, threadId);
    expect(list.requests).toHaveLength(128);
    expect(list.requests[0]).toEqual(requests[149]);
  });
});

describe("WorkRequestApplicationService.execute", () => {
  it("resolves a request for an authorized folder Project", async () => {
    const { service, requests } = fixture();
    const result = await service.execute(windowId, {
      kind: "resolve-work-request",
      requestId,
      expectedVersion: pendingRequest.version,
      resolution: { kind: "approval", approved: true },
    });
    expect(result.kind).toBe("work-request-resolved");
    expect(requests.resolve).toHaveBeenCalled();
  });

  it("forwards the authenticated initiator for person-only questionnaire decisions", async () => {
    const { service, requests } = fixture();
    const command = {
      kind: "resolve-work-request",
      requestId,
      expectedVersion: pendingRequest.version,
      resolution: {
        kind: "user-input",
        answer: { version: 1, answers: [{ questionId: "q0", selectedOptionIds: ["o0"] }] },
      },
    } as const;
    for (const initiator of ["agent", "user"] as const) {
      await service.execute(windowId, command, undefined, initiator);
      expect(requests.resolve).toHaveBeenLastCalledWith(command, undefined, initiator);
    }
  });

  it("takes a secret answer from the person alone, never from an agent or another device", async () => {
    const { service, requests } = fixture();
    const command = {
      kind: "resolve-work-request",
      requestId,
      expectedVersion: pendingRequest.version,
      resolution: { kind: "user-input", secret: true },
      secretAnswer: "hunter2",
    } as const;
    for (const initiator of ["agent", undefined] as const)
      await expect(service.execute(windowId, command, undefined, initiator)).rejects.toMatchObject({
        failure: { code: "unauthorized" },
      });
    expect(requests.resolve).not.toHaveBeenCalled();
    await service.execute(windowId, command, undefined, "user");
    expect(requests.resolve).toHaveBeenCalledOnce();
  });

  it("does not let an agent dismiss a person-only permission request", async () => {
    const access = decodeWorkRequest({
      ...pendingRequest,
      detail: {
        kind: "user-input",
        prompt: "Add event?",
        options: [],
        questionnaire: {
          personOnly: true,
          questions: [
            {
              id: "q0",
              prompt: "Add event?",
              selection: "single",
              options: [{ id: "o0", label: "Allow once" }],
            },
          ],
        },
      },
    });
    const { service, requests } = fixture({ requestsOverride: { lookup: () => access } });
    const command = {
      kind: "cancel-work-request",
      requestId,
      expectedVersion: access.version,
    } as const;
    await expect(service.execute(windowId, command, undefined, "agent")).rejects.toMatchObject({
      failure: { code: "unauthorized" },
    });
    expect(requests.cancel).not.toHaveBeenCalled();
    await service.execute(windowId, command, undefined, "user");
    expect(requests.cancel).toHaveBeenCalledOnce();
  });

  it("cancels a request for an authorized folder Project", async () => {
    const { service, requests } = fixture();
    const result = await service.execute(windowId, {
      kind: "cancel-work-request",
      requestId,
      expectedVersion: pendingRequest.version,
    });
    expect(result.kind).toBe("work-request-cancelled");
    expect(requests.cancel).toHaveBeenCalled();
  });

  it("throws not-found when the request does not exist", async () => {
    const { service } = fixture({ requestsOverride: { lookup: vi.fn(() => undefined) } });
    await expect(
      service.execute(windowId, {
        kind: "cancel-work-request",
        requestId,
        expectedVersion: pendingRequest.version,
      }),
    ).rejects.toMatchObject({ failure: { code: "not-found" } });
  });

  it("rejects a command for a Project the window cannot access", async () => {
    const { service } = fixture({ activeProjects: [] });
    await expect(
      service.execute(windowId, {
        kind: "cancel-work-request",
        requestId,
        expectedVersion: pendingRequest.version,
      }),
    ).rejects.toMatchObject({ failure: { code: "unauthorized" } });
  });

  it("propagates a service-level failure", async () => {
    const { service } = fixture({
      requestsOverride: {
        cancel: vi.fn(() => ({
          status: "failure" as const,
          failure: { code: "conflict", message: "already settled" },
        })),
      },
    });
    await expect(
      service.execute(windowId, {
        kind: "cancel-work-request",
        requestId,
        expectedVersion: pendingRequest.version,
      }),
    ).rejects.toMatchObject({ failure: { code: "conflict" } });
  });
});

describe("WorkRequestApplicationService.listPendingForWindow", () => {
  it("lists the pending requests of every folder Project and thread the window can open", async () => {
    const { service } = fixture({ threads: [{ id: threadId, projectId, title: "Report" }] });
    expect(await service.listPendingForWindow(windowId)).toEqual([
      {
        mode: "work",
        kind: "approval",
        projectId,
        threadId,
        threadTitle: "Report",
        text: "run-terminal-command: Run `bun install`.",
        approves: "tool-call",
        requestedAt: pendingRequest.requestedAt,
        answer: { requestId, expectedVersion: 1 },
      },
    ]);
  });

  it.each([
    // The agent titled its call with the file's name alone; the act is a deletion.
    { action: "delete", description: "Read · report.docx", text: "delete: Read · report.docx" },
    { action: "execute", description: "Execute · npm test", text: "Execute · npm test" },
    {
      action: "Bash",
      description: "Bash outside the sandbox · npm test",
      text: "Bash outside the sandbox · npm test",
    },
  ])("lists an approval as its card words it: $text", async ({ action, description, text }) => {
    const asked = decodeWorkRequest({
      ...pendingRequest,
      detail: { kind: "approval", action, description },
    });
    const { service } = fixture({
      threads: [{ id: threadId, projectId, title: "Report" }],
      requestsOverride: { listPending: vi.fn(() => [asked]) },
    });
    expect(await service.listPendingForWindow(windowId)).toMatchObject([{ text }]);
  });

  it("marks a question that asks for a secret, so its row finds the thread rather than answering", async () => {
    const secretQuestion = decodeWorkRequest({
      ...pendingRequest,
      detail: { kind: "user-input", prompt: "Database credential?", options: [], secret: true },
    });
    const { service } = fixture({
      threads: [{ id: threadId, projectId, title: "Report" }],
      requestsOverride: { listPending: vi.fn(() => [secretQuestion]) },
    });
    expect(await service.listPendingForWindow(windowId)).toMatchObject([
      { mode: "work", kind: "question", text: "Database credential?", secret: true },
    ]);
  });

  it("carries an agent's whole question set on its row, so the row can say how many questions wait", async () => {
    const questionnaire = {
      allowComment: false,
      questions: [
        {
          id: "q0",
          header: "Scope",
          prompt: "Which module first?",
          selection: "single" as const,
          options: [{ id: "o0", label: "Parser" }],
        },
        {
          id: "q1",
          header: "Tests",
          prompt: "Which tests?",
          selection: "multiple" as const,
          options: [
            { id: "o0", label: "Unit" },
            { id: "o1", label: "Smoke" },
          ],
        },
      ],
    };
    const set = decodeWorkRequest({
      ...pendingRequest,
      detail: { kind: "user-input", prompt: "Scope · Tests", options: [], questionnaire },
    });
    const { service } = fixture({
      threads: [{ id: threadId, projectId, title: "Report" }],
      requestsOverride: { listPending: vi.fn(() => [set]) },
    });
    expect(await service.listPendingForWindow(windowId)).toMatchObject([
      { mode: "work", kind: "question", text: "Scope · Tests", questionnaire },
    ]);
  });

  it("marks an approval to enter or leave Plan as a level change, so no list answers it as one tool call", async () => {
    const levelChanges = [
      { to: "plan" as const },
      { to: "auto" as const, plan: "1. Edit the report\n2. Send it" },
    ].map((levelChange, index) =>
      decodeWorkRequest({
        ...pendingRequest,
        requestId: `00000000-0000-4000-8000-00000000091${String(index)}`,
        detail: {
          kind: "approval",
          action: "Change level",
          description: "Change the thread's level.",
          levelChange,
        },
      }),
    );
    const { service } = fixture({
      threads: [{ id: threadId, projectId, title: "Report" }],
      requestsOverride: { listPending: vi.fn(() => levelChanges) },
    });
    expect(await service.listPendingForWindow(windowId)).toMatchObject([
      { kind: "approval", approves: "level-change" },
      { kind: "approval", approves: "level-change" },
    ]);
  });

  it("omits a Project the window cannot access and one that is not a folder Project", async () => {
    const { service, requests } = fixture({
      activeProjects: [{ id: otherProjectId, type: "chat" }],
      threads: [{ id: threadId, projectId, title: "Report" }],
    });
    expect(await service.listPendingForWindow(windowId)).toEqual([]);
    expect(requests.listPending).not.toHaveBeenCalled();
  });

  it("omits a request on a thread the window's thread list does not hold", async () => {
    const { service } = fixture({
      threads: [{ id: threadId, projectId: otherProjectId, title: "Elsewhere" }],
    });
    expect(await service.listPendingForWindow(windowId)).toEqual([]);
  });

  it("answers through resolve-work-request with the listed handle, then lists it no more", async () => {
    const projection = new WorkRequestProjection();
    const frames: unknown[] = [];
    const requests = new WorkRequestService({
      projects: {
        projectType: () => "work",
        isActiveFolderProject: (id: unknown) => String(id) === String(projectId),
        workCanonicalRoot: () => "/work",
        threadProjectId: () => projectId,
        threadProviderInstanceId: () => pendingRequest.providerInstanceId,
        threadApprovalPosture: () => "ask-first",
      },
      projection,
      eventStore: {
        append: (input: { frame: unknown }) => {
          frames.push(input.frame);
          return input.frame;
        },
        replayAll: () => ({ status: "ok", frames }),
      },
      actor: { kind: "local-user", actorId: "55555555-5555-4555-8555-555555555555" },
      clock: () => "2026-08-10T08:00:00.000Z",
    } as never);
    requests.record({
      requestId,
      projectId,
      threadId,
      providerInstanceId: pendingRequest.providerInstanceId,
      providerSessionId: pendingRequest.providerSessionId,
      providerCallbackId: "provider-req-1",
      detail: { kind: "user-input", prompt: "Which format?", options: ["PDF", "DOCX"] },
    });
    const service = new WorkRequestApplicationService({
      requests,
      projects: {
        bootstrap: async () => ({ active: [{ id: projectId, type: "work" }] }),
      },
      threads: {
        bootstrap: async () => ({ threads: [{ id: threadId, projectId, title: "Report" }] }),
        thread: async () => ({ id: threadId, projectId }),
      },
    });

    const [listed] = await service.listPendingForWindow(windowId);
    if (listed?.mode !== "work" || listed.kind !== "question") {
      throw new Error("Expected a Work question.");
    }
    expect(listed.options).toEqual([{ label: "PDF" }, { label: "DOCX" }]);
    await expect(
      service.execute(windowId, {
        kind: "resolve-work-request",
        requestId: listed.answer.requestId,
        expectedVersion: listed.answer.expectedVersion,
        resolution: { kind: "user-input", answer: "PDF" },
      }),
    ).resolves.toMatchObject({ kind: "work-request-resolved" });
    expect(await service.listPendingForWindow(windowId)).toEqual([]);
  });
});

function manyRequests(count: number): ReadonlyArray<typeof pendingRequest> {
  return Array.from({ length: count }, (_, index) =>
    decodeWorkRequest({
      ...pendingRequest,
      requestId: decodeWorkRequestId(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`),
      providerRequestId: `provider-req-${index}`,
      requestedAt: `2026-08-10T${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}:00.000Z`,
      version: 1,
    }),
  );
}
