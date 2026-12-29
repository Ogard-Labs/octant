import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_AGENT_GRANT_LIMITS,
  THREAD_RESPONSE_MESSAGES,
  type AgentGrant,
  type AgentGrantScope,
} from "@octant/contracts";
import type { AuthenticatedProductDispatchHandoff } from "../authenticatedProductRoutes";
import { readAgentThread } from "../threadReadAuthority";
import {
  AGENT_ACCESS_ORIGIN,
  agentToolPolicy,
  createAgentSession,
  guardAgentRequest,
  type AgentSessionDependencies,
  type AgentThreadAccess,
  folderlessTurnProviders,
} from "./agentAccessSession";

const grantId = "10000000-0000-4000-8000-000000000001";
const scopeId = "10000000-0000-4000-8000-0000000000aa";
const granted = "20000000-0000-4000-8000-000000000001";
const other = "20000000-0000-4000-8000-000000000002";
const ownThread = "30000000-0000-4000-8000-000000000001";
const strangerThread = "30000000-0000-4000-8000-000000000002";
const projectThread = "30000000-0000-4000-8000-000000000003";

function grant(overrides: Partial<AgentGrantScope> = {}): AgentGrant {
  return {
    grantId: grantId as AgentGrant["grantId"],
    scopeId: scopeId as AgentGrant["scopeId"],
    name: "Bot",
    scope: {
      projects: [granted as AgentGrantScope["projects"][number]],
      modes: ["code", "work"],
      highestLevel: "ask-first",
      threads: "own",
      tools: ["start_work", "read_thread"],
      limits: DEFAULT_AGENT_GRANT_LIMITS,
      direct: false,
      ...overrides,
    },
    state: "active",
    generation: 1,
    keys: [],
    createdAt: "2026-11-11T10:00:00.000Z" as AgentGrant["createdAt"],
    expiresAt: "2026-12-11T10:00:00.000Z" as AgentGrant["expiresAt"],
  };
}

const autoThread = "30000000-0000-4000-8000-000000000004";
const folderlessThread = "30000000-0000-4000-8000-000000000005";
const turnKey = "60000000-0000-4000-8000-000000000001";
const otherModelThread = "30000000-0000-4000-8000-000000000006";
const folderThread = "30000000-0000-4000-8000-000000000007";
const antigravityThread = "30000000-0000-4000-8000-000000000008";
const ownFolderlessThread = "30000000-0000-4000-8000-000000000009";
const ANTIGRAVITY_OUTSIDE_AGENT_REFUSAL =
  "Google doesn't support another agent driving Google Antigravity on a personal Google sign-in. Continue this thread yourself in Octant, or switch this provider to a Gemini API key or Agent Platform in Settings.";

function deps() {
  const recorded: Array<{ threadId: string; mode: string }> = [];
  const turned: Array<{ threadId: string; mode: string }> = [];
  const sentTurns: Array<{ threadId: string; turnKey: string }> = [];
  let starting = 0;
  const service: AgentSessionDependencies["service"] = {
    threadOwner: (threadId: string) =>
      threadId === ownThread || threadId === autoThread
        ? { threadId, grantId, mode: "code" as const, startedAt: "2026-11-11T10:00:00.000Z" }
        : threadId === ownFolderlessThread
          ? { threadId, grantId, mode: "chat" as const, startedAt: "2026-11-11T10:00:00.000Z" }
          : undefined,
    recordThreadStarted: (input) => {
      recorded.push(input);
    },
    threadsOf: () => [],
    takeTurn: () => true,
    noteTurnThread: (_grantId, threadId, mode) => {
      turned.push({ threadId, mode });
    },
    turnThreadsOf: () => [],
    recordTurnSent: (input) => {
      sentTurns.push({ threadId: input.threadId, turnKey: input.turnKey });
    },
    holdTurnStart: () => {
      const startingAlready = starting;
      starting += 1;
      return { startingAlready, release: () => (starting -= 1) };
    },
  };
  const threadProject = (threadId: string) =>
    threadId === projectThread ||
    threadId === ownThread ||
    threadId === autoThread ||
    threadId === folderlessThread ||
    threadId === ownFolderlessThread ||
    threadId === folderThread ||
    threadId === otherModelThread ||
    threadId === antigravityThread
      ? { projectId: granted }
      : threadId === strangerThread
        ? { projectId: other }
        : undefined;
  // The agent's own thread at Ask first, another it made at Auto, the
  // person's text thread in the granted Project, and a thread on another model.
  const askFirst = {
    kind: "code" as const,
    modelId: "fake-model",
    executionPolicy: "approval-gated",
    autoApprove: false,
    fullAccessSandbox: false,
  };
  const threadAccess = (threadId: string): AgentThreadAccess | undefined =>
    threadId === strangerThread || threadId === projectThread || threadId === ownThread
      ? askFirst
      : threadId === autoThread
        ? { ...askFirst, autoApprove: true }
        : threadId === folderlessThread || threadId === ownFolderlessThread
          ? { kind: "chat", modelId: "fake-model" }
          : threadId === otherModelThread
            ? { ...askFirst, modelId: "other-model" }
            : threadId === folderThread
              ? {
                  kind: "work",
                  modelId: "fake-model",
                  access: "ask-first",
                  fullAccessSandbox: false,
                }
              : threadId === antigravityThread
                ? { ...askFirst, outsideAgentRefusal: ANTIGRAVITY_OUTSIDE_AGENT_REFUSAL }
                : undefined;
  return { service, threadProject, threadAccess, recorded, turned, sentTurns };
}

const guard = (
  request: Parameters<typeof guardAgentRequest>[0]["request"],
  overrides: Partial<AgentGrantScope> = {},
) => guardAgentRequest({ grant: grant(overrides), request, deps: deps() }).kind;

describe("the agent grant guard", () => {
  it("refuses every approval route, whatever thread it names", () => {
    expect(
      guard({
        path: `/api/native-harness/sessions/${ownThread}/approvals`,
        method: "POST",
        body: {},
      }),
    ).toBe("refused");
    expect(guard({ path: "/api/extensions/tool-approvals", method: "POST", body: {} })).toBe(
      "refused",
    );
  });

  it("refuses remembering Full access on a Project and every other Project command", () => {
    expect(
      guard({
        path: "/api/projects/commands",
        method: "POST",
        body: { kind: "change-code-project-access", projectId: granted },
      }),
    ).toBe("refused");
  });

  it.each([THREAD_COMMAND.checkout.create, WIRE_THREAD_COMMAND.checkout.create])(
    "starts a checkout thread with %s only in a granted Project and only at or below the grant's level",
    (kind) => {
      const create = (thread: Record<string, unknown>) =>
        guard({
          path: "/api/code/commands",
          method: "POST",
          body: { kind, thread },
        });
      const base = {
        id: "t",
        projectId: granted,
        modelId: "m",
        permissionPersistence: "current-session",
      };
      expect(create({ ...base, executionPolicy: "approval-gated" })).toBe("allowed");
      expect(create({ ...base, executionPolicy: "plan" })).toBe("allowed");
      expect(create({ ...base, executionPolicy: "full-access" })).toBe("refused");
      expect(create({ ...base, executionPolicy: "approval-gated", autoApprove: true })).toBe(
        "refused",
      );
      expect(create({ ...base, executionPolicy: "auto-accept-edits" })).toBe("refused");
      expect(
        create({
          ...base,
          executionPolicy: "approval-gated",
          permissionPersistence: "project-default",
        }),
      ).toBe("refused");
      expect(create({ ...base, projectId: other, executionPolicy: "approval-gated" })).toBe(
        "refused",
      );
      expect(
        guard(
          {
            path: "/api/code/commands",
            method: "POST",
            body: {
              kind,
              thread: { ...base, executionPolicy: "approval-gated", autoApprove: true },
            },
          },
          { highestLevel: "auto" },
        ),
      ).toBe("allowed");
    },
  );

  it("runs at Full access only when the person chose Full access for the grant, and never remembers it on a Project", () => {
    const thread = {
      id: "t",
      projectId: granted,
      modelId: "m",
      permissionPersistence: "current-session",
      executionPolicy: "full-access",
    };
    const createCode = (overrides: Record<string, unknown>, scope: Partial<AgentGrantScope>) =>
      guard(
        {
          path: "/api/code/commands",
          method: "POST",
          body: { kind: THREAD_COMMAND.checkout.create, thread: { ...thread, ...overrides } },
        },
        scope,
      );
    const raiseWork = (scope: Partial<AgentGrantScope>) =>
      guard(
        {
          path: "/api/work/threads/commands",
          method: "POST",
          body: {
            kind: THREAD_COMMAND.folder.changeAccess,
            threadId: ownThread,
            access: "full-access",
          },
        },
        scope,
      );

    expect(createCode({}, { highestLevel: "full-access" })).toBe("allowed");
    expect(createCode({ fullAccessSandbox: true }, { highestLevel: "full-access" })).toBe(
      "allowed",
    );
    expect(raiseWork({ highestLevel: "full-access" })).toBe("allowed");
    // Every lower level still stops below Full access.
    expect(createCode({}, { highestLevel: "auto" })).toBe("refused");
    expect(createCode({ fullAccessSandbox: true }, { highestLevel: "auto" })).toBe("refused");
    expect(raiseWork({ highestLevel: "auto" })).toBe("refused");
    // Remembering it on the Project is administration, which no grant holds.
    expect(
      createCode({ permissionPersistence: "project-default" }, { highestLevel: "full-access" }),
    ).toBe("refused");
    expect(
      guard(
        {
          path: "/api/projects/commands",
          method: "POST",
          body: { kind: "change-code-project-access", projectId: granted },
        },
        { highestLevel: "full-access" },
      ),
    ).toBe("refused");
    // Approvals, terminals, and the host Browser stay off the grant's list.
    for (const path of [
      "/api/extensions/tool-approvals",
      "/api/code/project-terminals",
      "/api/browser/actions",
      "/api/extensions/lifecycle",
    ]) {
      expect(guard({ path, method: "POST", body: {} }, { highestLevel: "full-access" })).toBe(
        "refused",
      );
    }
  });

  it("reaches only its own threads, or its Projects' threads when the grant says so", () => {
    const read = (threadId: string, threads: "own" | "project" = "own") =>
      guard({ path: `/api/code/threads/${threadId}`, method: "GET" }, { threads });
    expect(read(ownThread)).toBe("allowed");
    expect(read(projectThread)).toBe("refused");
    expect(read(projectThread, "project")).toBe("allowed");
    expect(read(strangerThread, "project")).toBe("refused");
    // One folder thread by id, so an archived one can be restored; the archive
    // list itself stays out of reach.
    const workRead = (path: string) => guard({ path, method: "GET" }, { threads: "project" });
    expect(workRead(`/api/work/threads/${folderThread}`)).toBe("allowed");
    expect(workRead(`/api/work/threads/${strangerThread}`)).toBe("refused");
    expect(workRead("/api/work/threads/archived")).toBe("refused");
    expect(
      guard({
        path: "/api/code/commands",
        method: "POST",
        body: { kind: "start-provider-turn", operationId: turnKey, threadId: strangerThread },
      }),
    ).toBe("refused");
  });

  it("keeps an explicit Work creation level within the grant ceiling", () => {
    const request = {
      path: "/api/work/threads/commands",
      method: "POST" as const,
      body: {
        kind: THREAD_COMMAND.folder.create,
        projectId: granted,
        modelId: "fake-model",
        access: "full-access",
      },
    };
    expect(guard(request)).toBe("refused");
    expect(guard({ ...request, body: { ...request.body, access: "ask-first" } })).toBe("allowed");
    expect(
      guard({
        ...request,
        body: { ...request.body, access: "ask-first", fullAccessRunFlag: true },
      }),
    ).toBe("refused");
  });

  it("never sets the model a thread's agents run on, at a start or on a thread it reaches", () => {
    const everyMode = { modes: ["chat", "work", "code"] as AgentGrantScope["modes"] };
    const refusal = (request: Parameters<typeof guardAgentRequest>[0]["request"]) =>
      guardAgentRequest({ grant: grant(everyMode), request, deps: deps() });
    const starts = [
      {
        path: "/api/chat/commands",
        body: { kind: THREAD_COMMAND.text.create, projectId: granted },
      },
      {
        path: "/api/work/threads/commands",
        body: { kind: THREAD_COMMAND.folder.create, projectId: granted, modelId: "fake-model" },
      },
      {
        path: "/api/code/commands",
        body: {
          kind: THREAD_COMMAND.checkout.create,
          thread: {
            id: "t",
            projectId: granted,
            modelId: "m",
            permissionPersistence: "current-session",
            executionPolicy: "approval-gated",
          },
        },
      },
    ] as const;
    for (const start of starts) {
      expect(refusal({ ...start, method: "POST" }).kind).toBe("allowed");
      const body: Record<string, unknown> =
        "thread" in start.body
          ? {
              ...start.body,
              thread: { ...start.body.thread, helperModel: { kind: "thread-model" } },
            }
          : { ...start.body, helperModel: { kind: "thread-model" } };
      expect(refusal({ path: start.path, method: "POST", body })).toMatchObject({
        kind: "refused",
        message: "The model a thread's agents run on stays with the person.",
      });
    }
    for (const [path, kind, threadId] of [
      ["/api/chat/commands", THREAD_COMMAND.text.setHelperModel, ownFolderlessThread],
      ["/api/work/threads/commands", THREAD_COMMAND.folder.setHelperModel, folderThread],
      ["/api/code/commands", THREAD_COMMAND.checkout.setHelperModel, ownThread],
    ] as const) {
      for (const helperModel of [{ kind: "thread-model" }, undefined])
        expect(
          refusal({
            path,
            method: "POST",
            body: { kind, threadId, expectedVersion: 1, ...(helperModel ? { helperModel } : {}) },
          }),
        ).toMatchObject({ kind: "refused", message: "This agent may not do that." });
    }
  });

  it("refuses a mode, a tool, a model, or a route the grant does not name", () => {
    expect(
      guard({
        path: "/api/chat/commands",
        method: "POST",
        body: { kind: THREAD_COMMAND.text.create },
      }),
    ).toBe("refused");
    expect(
      guard({
        path: `/api/native-harness/sessions/${ownThread}/questions`,
        method: "POST",
        body: {},
      }),
    ).toBe("refused");
    expect(
      guard(
        {
          path: "/api/work/threads/commands",
          method: "POST",
          body: { kind: THREAD_COMMAND.folder.create, projectId: granted, modelId: "other-model" },
        },
        { models: ["fake-model"] },
      ),
    ).toBe("refused");
    expect(guard({ path: "/api/secret-stores", method: "GET" })).toBe("refused");
    expect(guard({ path: "/api/shell/bootstrap", method: "POST" })).toBe("refused");
    // The message queue, a message the person queued included, is not the grant's.
    expect(
      guard({
        path: "/api/thread-message-queue/commands",
        method: "POST",
        body: { kind: "edit", scope: { mode: "code", threadId: ownThread }, prompt: "Edited." },
      }),
    ).toBe("refused");
    expect(guard({ path: "/api/thread-message-queue", method: "GET" })).toBe("refused");
  });
});

describe("managing a thread's lifecycle and model", () => {
  const archive = (
    threadId: string,
    overrides: Partial<AgentGrantScope> = {},
    lifecycle: string = "archived",
  ) =>
    guard(
      {
        path: "/api/code/commands",
        method: "POST",
        body: {
          kind: THREAD_COMMAND.checkout.changeLifecycle,
          threadId,
          expectedVersion: 1,
          lifecycle,
        },
      },
      { tools: ["start_work", "archive_thread"], ...overrides },
    );

  it("keeps direct pins outside an agent grant, even with permission to archive", () => {
    for (const [path, kind, threadId] of [
      ["/api/chat/commands", THREAD_COMMAND.text.pin, folderlessThread],
      ["/api/work/threads/commands", THREAD_COMMAND.folder.pin, folderThread],
      ["/api/code/commands", THREAD_COMMAND.checkout.pin, ownThread],
    ] as const) {
      expect(
        guard(
          { path, method: "POST", body: { kind, threadId, expectedVersion: 1, pinned: true } },
          {
            tools: ["archive_thread", "start_work"],
            threads: "project",
            modes: ["chat", "work", "code"],
          },
        ),
      ).toBe("refused");
    }
  });

  it("archive_thread archives only the grant's own threads", () => {
    expect(archive(ownThread)).toBe("allowed");
    expect(archive(projectThread)).toBe("refused");
    expect(archive(strangerThread)).toBe("refused");
    // A thread the person made in a granted Project is the grant's to manage
    // only when the grant reaches every thread in its Projects.
    expect(archive(projectThread, { threads: "project" })).toBe("allowed");
    expect(archive(strangerThread, { threads: "project" })).toBe("refused");
    // Restore is the same command with `active`, under the same tick and rule.
    expect(archive(ownThread, {}, "active")).toBe("allowed");
    expect(archive(strangerThread, {}, "active")).toBe("refused");
    expect(archive(ownThread, { tools: ["start_work"] }, "active")).toBe("refused");
    expect(archive(ownThread, {}, "deleted")).toBe("refused");
    // Unticked, the tool is not the grant's, whichever thread it names.
    expect(archive(ownThread, { tools: ["start_work", "read_thread"] })).toBe("refused");
    expect(
      guard(
        {
          path: "/api/chat/commands",
          method: "POST",
          body: {
            kind: THREAD_COMMAND.text.changeLifecycle,
            threadId: folderlessThread,
            expectedVersion: 1,
            lifecycle: "archived",
          },
        },
        { tools: ["archive_thread"], threads: "project", modes: ["chat", "code"] },
      ),
    ).toBe("allowed");
    expect(
      guard(
        {
          path: "/api/work/threads/commands",
          method: "POST",
          body: {
            kind: THREAD_COMMAND.folder.changeLifecycle,
            threadId: folderThread,
            expectedVersion: 1,
            lifecycle: "archived",
          },
        },
        { tools: ["archive_thread"], threads: "project" },
      ),
    ).toBe("allowed");
  });

  const setModel = (
    modelId: string,
    overrides: Partial<AgentGrantScope> = {},
    threadId: string = ownThread,
  ) =>
    guard(
      {
        path: "/api/code/commands",
        method: "POST",
        body: {
          kind: THREAD_COMMAND.checkout.changeProvider,
          threadId,
          expectedVersion: 1,
          providerInstanceId: "30000000-0000-4000-8000-0000000000aa",
          modelId,
        },
      },
      { tools: ["start_work", "set_thread_model"], ...overrides },
    );

  it("set_thread_model refuses a model outside the grant", () => {
    expect(setModel("fake-model", { models: ["fake-model"] })).toBe("allowed");
    expect(setModel("other-model", { models: ["fake-model"] })).toBe("refused");
    expect(setModel("other-model")).toBe("allowed");
    // Only on a thread the grant may manage, and only when the tool is ticked.
    expect(setModel("fake-model", {}, strangerThread)).toBe("refused");
    expect(setModel("fake-model", { tools: ["start_work"] })).toBe("refused");
    for (const [path, kind, threadId] of [
      ["/api/chat/commands", THREAD_COMMAND.text.changeProvider, folderlessThread],
      ["/api/work/threads/commands", THREAD_COMMAND.folder.changeProvider, folderThread],
    ] as const) {
      const request = {
        path,
        method: "POST" as const,
        body: { kind, threadId, expectedVersion: 1, providerInstanceId: "p", modelId: "x" },
      };
      const scope = { tools: ["set_thread_model" as const], threads: "project" as const };
      expect(guard(request, { ...scope, modes: ["chat", "work"], models: ["fake-model"] })).toBe(
        "refused",
      );
      expect(
        guard(
          { ...request, body: { ...request.body, modelId: "fake-model" } },
          { ...scope, modes: ["chat", "work"], models: ["fake-model"] },
        ),
      ).toBe("allowed");
    }
  });

  const chooseFolderlessModel = (
    threadId: string,
    expectedVersion: number,
    overrides: Partial<AgentGrantScope> = {},
  ) =>
    guard(
      {
        path: "/api/chat/commands",
        method: "POST",
        body: {
          kind: THREAD_COMMAND.text.changeProvider,
          threadId,
          expectedVersion,
          providerInstanceId: "30000000-0000-4000-8000-0000000000aa",
          modelId: "fake-model",
        },
      },
      { tools: ["start_work"], modes: ["chat"], ...overrides },
    );

  it("start_work in Chat with a model works for a grant without set_thread_model", () => {
    expect(chooseFolderlessModel(ownFolderlessThread, 1)).toBe("allowed");
    expect(chooseFolderlessModel(ownFolderlessThread, 1, { models: ["fake-model"] })).toBe(
      "allowed",
    );
    expect(chooseFolderlessModel(ownFolderlessThread, 1, { models: ["other-model"] })).toBe(
      "refused",
    );
  });

  it("changing an existing thread's model still needs set_thread_model", () => {
    // Anything after creation, a turn included, moves the thread past its first version.
    expect(chooseFolderlessModel(ownFolderlessThread, 2)).toBe("refused");
    expect(chooseFolderlessModel(folderlessThread, 1, { threads: "project" })).toBe("refused");
    expect(setModel("fake-model", { tools: ["start_work"] })).toBe("refused");
    expect(chooseFolderlessModel(ownFolderlessThread, 2, { tools: ["set_thread_model"] })).toBe(
      "allowed",
    );
  });
});

describe("an agent session", () => {
  it("dispatches as a paired-device principal with the grant's scope id and keeps refused requests from routes", async () => {
    const seen: AuthenticatedProductDispatchHandoff[] = [];
    const { service, threadProject, threadAccess, recorded } = deps();
    const marked: string[] = [];
    const session = createAgentSession({
      grant: grant(),
      signal: new AbortController().signal,
      deps: {
        service,
        threadProject,
        threadAccess,
        hostId: () => "40000000-0000-4000-8000-000000000001",
        markOutsideContent: (threadId) => marked.push(threadId),
        dispatch: vi.fn(async (handoff: AuthenticatedProductDispatchHandoff) => {
          seen.push(handoff);
          return Response.json({ kind: "thread-created" });
        }),
      },
    });

    const refused = await session.send({
      path: `/api/native-harness/sessions/${ownThread}/approvals`,
      method: "POST",
      body: { approvalId: "a", decision: "approve" },
    });
    expect(refused.status).toBe(403);
    expect(seen).toEqual([]);

    const created = await session.send({
      path: "/api/code/commands",
      method: "POST",
      body: {
        kind: THREAD_COMMAND.checkout.create,
        thread: {
          id: "50000000-0000-4000-8000-000000000001",
          projectId: granted,
          modelId: "m",
          executionPolicy: "approval-gated",
          permissionPersistence: "current-session",
        },
      },
    });
    expect(created.status).toBe(200);
    expect(seen[0]?.principal).toMatchObject({
      kind: "remote-device",
      deviceId: scopeId,
      origin: AGENT_ACCESS_ORIGIN,
    });
    // The name the person gave it, which its messages are shown under.
    expect(seen[0]?.agentName).toBe(grant().name);
    // The new thread is this agent's from the moment it exists, and marked.
    expect(recorded).toEqual([
      expect.objectContaining({ threadId: "50000000-0000-4000-8000-000000000001", mode: "code" }),
    ]);
    expect(marked).toEqual(["50000000-0000-4000-8000-000000000001"]);
  });
});

describe("a grant that narrows after the agent made threads", () => {
  it("takes the agent's own threads out with a Project or mode removed from the grant", () => {
    const read = { path: `/api/code/threads/${ownThread}`, method: "GET" as const };
    expect(guard(read)).toBe("allowed");
    expect(guard(read, { projects: [] })).toBe("refused");
    expect(guard(read, { modes: ["work"] })).toBe("refused");
  });

  it("refuses a turn on a thread the agent made at Auto once the grant allows only Ask first", () => {
    const start = (threadId: string, highestLevel: AgentGrantScope["highestLevel"]) =>
      guard(
        {
          path: "/api/code/commands",
          method: "POST",
          body: { kind: "start-provider-turn", operationId: turnKey, threadId },
        },
        { highestLevel },
      );
    expect(start(autoThread, "auto")).toBe("allowed");
    expect(start(autoThread, "ask-first")).toBe("refused");
    expect(start(ownThread, "ask-first")).toBe("allowed");
  });
});

describe("prompts an outside agent sends", () => {
  it("marks an existing thread as outside content before the prompt reaches it", async () => {
    const { service, threadProject, threadAccess } = deps();
    const order: string[] = [];
    const session = createAgentSession({
      grant: grant({ threads: "project" }),
      signal: new AbortController().signal,
      deps: {
        service,
        threadProject,
        threadAccess,
        hostId: () => "40000000-0000-4000-8000-000000000001",
        markOutsideContent: (threadId) => order.push(`marked ${threadId}`),
        dispatch: async () => {
          order.push("sent");
          return Response.json({});
        },
      },
    });
    await session.send({
      path: "/api/code/commands",
      method: "POST",
      body: { kind: "start-provider-turn", operationId: turnKey, threadId: projectThread },
    });
    expect(order).toEqual([`marked ${projectThread}`, "sent"]);
  });

  it("marks nothing and sends nothing when the thread's turn could run on Google Antigravity", async () => {
    const { service, threadProject, threadAccess } = deps();
    const markOutsideContent = vi.fn();
    const dispatch = vi.fn(async () => Response.json({}));
    const session = createAgentSession({
      grant: grant({ threads: "project" }),
      signal: new AbortController().signal,
      deps: {
        service,
        threadProject,
        threadAccess,
        hostId: () => "40000000-0000-4000-8000-000000000001",
        markOutsideContent,
        dispatch,
      },
    });
    const answer = await session.send({
      path: "/api/code/commands",
      method: "POST",
      body: { kind: "start-provider-turn", operationId: turnKey, threadId: antigravityThread },
    });
    expect(answer.status).toBe(403);
    // Refused before the mark, so a send that never reached the thread leaves
    // no outside content to gate its later helpers.
    expect(markOutsideContent).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("sends nothing when the mark cannot be recorded", async () => {
    const { service, threadProject, threadAccess } = deps();
    const dispatch = vi.fn(async () => Response.json({}));
    const session = createAgentSession({
      grant: grant(),
      signal: new AbortController().signal,
      deps: {
        service,
        threadProject,
        threadAccess,
        hostId: () => "40000000-0000-4000-8000-000000000001",
        markOutsideContent: () => {
          throw new Error("store unavailable");
        },
        dispatch,
      },
    });
    const answer = await session.send({
      path: "/api/code/commands",
      method: "POST",
      body: { kind: "start-provider-turn", operationId: turnKey, threadId: ownThread },
    });
    expect(answer.status).toBe(503);
    expect(answer.body).toMatchObject({
      category: "unavailable",
      refusalCode: "outside-content-mark-failed",
      preDispatchRefusal: true,
    });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("returns the same deterministic pre-dispatch refusal when initial outside-content marking fails on thread creation", async () => {
    const { service, threadProject, threadAccess, recorded } = deps();
    const createdId = "30000000-0000-4000-8000-000000000077";
    const session = createAgentSession({
      grant: grant({ modes: ["chat", "code"] }),
      signal: new AbortController().signal,
      deps: {
        service,
        threadProject,
        threadAccess,
        hostId: () => "40000000-0000-4000-8000-000000000001",
        markOutsideContent: () => {
          throw new Error("store unavailable");
        },
        dispatch: async () => Response.json({ kind: "thread-created", thread: { id: createdId } }),
      },
    });
    const answer = await session.send({
      path: "/api/chat/commands",
      method: "POST",
      body: { kind: THREAD_COMMAND.text.create, threadId: createdId, title: "Test" },
    });
    expect(recorded).toEqual([{ grantId, threadId: createdId, mode: "chat" }]);
    expect(answer.status).toBe(503);
    expect(answer.body).toMatchObject({
      category: "unavailable",
      refusalCode: "outside-content-mark-failed",
      preDispatchRefusal: true,
    });
  });

  it("returns an uncertain 503 instead of a synthetic 404 when product dispatch throws", async () => {
    const { service, threadProject, threadAccess } = deps();
    const session = createAgentSession({
      grant: grant(),
      signal: new AbortController().signal,
      deps: {
        service,
        threadProject,
        threadAccess,
        hostId: () => "40000000-0000-4000-8000-000000000001",
        markOutsideContent: () => undefined,
        dispatch: async () => {
          throw new Error("transport exploded mid-dispatch");
        },
      },
    });
    const answer = await session.send({
      path: "/api/code/commands",
      method: "POST",
      body: { kind: "start-provider-turn", operationId: turnKey, threadId: ownThread },
    });
    expect(answer.status).toBe(503);
    expect(answer.body).toMatchObject({
      category: "unconfirmed",
      uncertainDispatch: true,
    });
  });

  it("fails closed on receipt replay when thread lookup returns undefined (deleted or unreadable thread)", () => {
    const { service, threadProject, threadAccess } = deps();
    const policy = agentToolPolicy(
      grant({ tools: ["start_work", "send_message", "read_thread"] }),
      {
        service,
        threadProject,
        threadAccess,
      },
    );
    const missingThreadId = "30000000-0000-4000-8000-0000000000ff";
    expect(
      policy.recheckReceiptAccess?.({
        toolName: "start_work",
        mode: "code",
        projectId: granted as never,
        threadId: missingThreadId,
        outcome: "unconfirmed",
      }),
    ).toBe("forbidden");
    expect(
      policy.recheckReceiptAccess?.({
        toolName: "send_message",
        mode: "code",
        projectId: granted as never,
        threadId: missingThreadId,
        outcome: "accepted",
      }),
    ).toBe("forbidden");
    expect(
      policy.recheckReceiptAccess?.({
        toolName: "start_work",
        mode: "code",
        projectId: granted as never,
        threadId: ownThread,
        outcome: "unconfirmed",
      }),
    ).toBe("allowed");
  });
});

describe("the running-turn limit", () => {
  it("counts a turn that is still starting, so two started at once cannot both pass a limit of one", async () => {
    const { service, threadProject, threadAccess } = deps();
    const policy = agentToolPolicy(
      grant({ limits: { ...DEFAULT_AGENT_GRANT_LIMITS, runningTurns: 1 } }),
      { service, threadProject, threadAccess },
    );
    const session = {} as Parameters<typeof policy.beforeTurn>[0];
    const [first, second] = await Promise.all([
      policy.beforeTurn(session),
      policy.beforeTurn(session),
    ]);
    expect([first.kind, second.kind].sort()).toEqual(["admitted", "refused"]);
    if (first.kind === "admitted") first.release();
    if (second.kind === "admitted") second.release();
    expect((await policy.beforeTurn(session)).kind).toBe("admitted");
  });

  it("scans all owned and non-owned threads past twenty, forgets inactive non-owned threads, treats 404 as inactive, and fails closed on 503 or thrown reads", async () => {
    const { service, threadProject, threadAccess } = deps();
    const now = "2026-11-11T10:00:00.000Z";
    const mkChatView = (id: string, outcome: "streaming" | "completed") => {
      const digest = "a".repeat(64);
      const turnId = "70000000-0000-4000-8000-000000000001";
      const contentId = "70000000-0000-4000-8000-000000000003";
      const providerInstanceId = "86000000-0000-4000-8000-000000000003";
      return {
        thread: {
          id,
          title: "T",
          lifecycle: "active",
          providerInstanceId,
          modelId: "fake-model",
          researchEnabled: false,
          researchRouting: "automatic",
          personalityInstructions: "Be concise.",
          version: 2,
          createdAt: now,
          updatedAt: now,
        },
        turns: [
          {
            id: turnId,
            threadId: id,
            sequence: 1,
            submissionId: "70000000-0000-4000-8000-000000000002",
            userMessageRef: {
              contentId,
              byteLength: 2,
              digest,
            },
            attachmentIds: [],
            createdAt: now,
            attempts: [
              {
                id: "70000000-0000-4000-8000-000000000004",
                turnId,
                threadId: id,
                providerInstanceId,
                providerSessionId: "70000000-0000-4000-8000-000000000005",
                modelId: "fake-model",
                contextManifestId: "70000000-0000-4000-8000-000000000006",
                outcome,
                responseRefs: [],
                citationIds: [],
                createdAt: now,
                updatedAt: now,
              },
            ],
          },
        ],
        lastSequence: 2,
        contents: [
          {
            contentId,
            role: "user",
            body: "hi",
            byteLength: 2,
            digest,
          },
        ],
        attachments: [],
        citations: [],
        workItems: [],
        workListVersion: 0,
        followUpVersion: 0,
      };
    };

    const owned21 = Array.from({ length: 21 }, (_, idx) => ({
      threadId: `31000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
      grantId,
      mode: "chat" as const,
      startedAt: now,
    }));
    // Newest first, so the oldest (index 0) is at position 20 (past the old 20-thread cap).
    const newestFirst = [...owned21].reverse();
    const oldestId = owned21[0]?.threadId ?? "";
    const forgotten: string[] = [];
    let takeTurnCalls = 0;
    const scanService: AgentSessionDependencies["service"] = {
      ...service,
      threadsOf: () => newestFirst,
      turnThreadsOf: () => [{ threadId: folderlessThread, mode: "chat" }],
      forgetTurnThread: (_gid, tid) => {
        forgotten.push(tid);
      },
      takeTurn: () => {
        takeTurnCalls += 1;
        return true;
      },
    };
    const policy = agentToolPolicy(
      grant({
        modes: ["chat", "code"],
        limits: { ...DEFAULT_AGENT_GRANT_LIMITS, runningTurns: 1 },
      }),
      { service: scanService, threadProject, threadAccess },
    );

    // 1. Oldest of 21 threads is running -> admission refuses with rate-limited.
    const runningSession = {
      kind: "opened" as const,
      windowId: scopeId,
      workspace: "none" as const,
      send: async (req: { readonly path: string }) => {
        const id = req.path.split("/").at(-1) ?? "";
        return {
          status: 200,
          body: mkChatView(id, id === oldestId ? "streaming" : "completed"),
        };
      },
      close: async () => undefined,
    };
    const blockedUnkeyed = await policy.beforeTurn(runningSession);
    expect(blockedUnkeyed).toMatchObject({ kind: "refused", category: "rate-limited" });
    expect(takeTurnCalls).toBe(0);

    // 2. Deleted thread (404) + idle non-owned thread -> admitted, and idle non-owned thread forgotten.
    const idleAnd404Session = {
      ...runningSession,
      send: async (req: { readonly path: string }) => {
        const id = req.path.split("/").at(-1) ?? "";
        if (id === oldestId) return { status: 404, body: { message: "Not found" } };
        return { status: 200, body: mkChatView(id, "completed") };
      },
    };
    const admitted = await policy.beforeTurn(idleAnd404Session);
    expect(admitted.kind).toBe("admitted");
    if (admitted.kind === "admitted") admitted.release();
    expect(forgotten).toEqual([folderlessThread]);
    expect(takeTurnCalls).toBe(1);

    // 3. HTTP 503 on thread status read -> fails closed with unavailable on beforeTurn, admitMutationClaim, and liveRunningThreadIds.
    const failing503Session = {
      ...runningSession,
      send: async () => ({ status: 503, body: { message: "Unavailable" } }),
    };
    expect(await policy.beforeTurn(failing503Session)).toMatchObject({
      kind: "refused",
      category: "unavailable",
    });
    expect(takeTurnCalls).toBe(1);
    const claimSpy = vi.fn(async () => {
      throw new Error("runClaim must not run when thread status reads fail");
    });
    expect(await policy.admitMutationClaim?.(failing503Session, claimSpy)).toMatchObject({
      kind: "refused",
      category: "unavailable",
      refusalCode: "thread-unavailable",
    });
    expect(claimSpy).not.toHaveBeenCalled();
    expect(await policy.liveRunningThreadIds?.(failing503Session)).toMatchObject({
      kind: "unavailable",
    });

    // 4. Thrown transport error during read -> also fails closed with unavailable without leaking hold.
    const throwingSession = {
      ...runningSession,
      send: async () => {
        throw new Error("socket closed");
      },
    };
    expect(await policy.beforeTurn(throwingSession)).toMatchObject({
      kind: "refused",
      category: "unavailable",
    });
    expect(await policy.admitMutationClaim?.(throwingSession, claimSpy)).toMatchObject({
      kind: "refused",
      category: "unavailable",
      refusalCode: "thread-unavailable",
    });
    // Subsequent healthy read succeeds cleanly (zero leaked hold).
    const afterFailure = await policy.beforeTurn(idleAnd404Session);
    expect(afterFailure.kind).toBe("admitted");
    if (afterFailure.kind === "admitted") afterFailure.release();
  });

  it("keeps counting a running tracked thread after grant narrowing (project -> own) and preserves it for revoke-and-stop", async () => {
    const trackedId = "30000000-0000-4000-8000-000000000077";
    const forgotten: string[] = [];
    let takeTurnCalls = 0;
    let threadRunning = true;
    const narrowedGrant = grant({
      modes: ["chat"],
      threads: "own",
      limits: { ...DEFAULT_AGENT_GRANT_LIMITS, runningTurns: 1 },
    });
    const service: AgentSessionDependencies["service"] = {
      ...deps().service,
      threadOwner: () => undefined,
      threadsOf: () => [],
      turnThreadsOf: () =>
        forgotten.includes(trackedId) ? [] : [{ threadId: trackedId, mode: "chat" }],
      forgetTurnThread: (_gid, tid) => {
        forgotten.push(tid);
      },
      takeTurn: () => {
        takeTurnCalls += 1;
        return true;
      },
    };
    const threadProject = (tid: string) => (tid === trackedId ? {} : undefined);
    const threadAccess = (tid: string): AgentThreadAccess | undefined =>
      tid === trackedId ? { kind: "chat", modelId: "fake-model" } : undefined;
    const dispatch: AgentSessionDependencies["dispatch"] = async ({ request }) => {
      const url = new URL(request.url);
      if (url.pathname === `/api/chat/threads/${trackedId}`) {
        const now = "2026-11-11T09:00:00.000Z";
        const digest = "a".repeat(64);
        const turnId = "70000000-0000-4000-8000-000000000077";
        const contentId = "70000000-0000-4000-8000-000000000078";
        const providerInstanceId = "86000000-0000-4000-8000-000000000003";
        return Response.json({
          thread: {
            id: trackedId,
            title: "Narrowed running thread",
            lifecycle: "active",
            providerInstanceId,
            modelId: "fake-model",
            researchEnabled: false,
            researchRouting: "automatic",
            personalityInstructions: "Be concise.",
            version: 2,
            createdAt: now,
            updatedAt: now,
          },
          turns: [
            {
              id: turnId,
              threadId: trackedId,
              sequence: 1,
              submissionId: "70000000-0000-4000-8000-000000000079",
              userMessageRef: { contentId, byteLength: 2, digest },
              attachmentIds: [],
              createdAt: now,
              attempts: [
                {
                  id: "70000000-0000-4000-8000-000000000080",
                  turnId,
                  threadId: trackedId,
                  providerInstanceId,
                  providerSessionId: "70000000-0000-4000-8000-000000000081",
                  modelId: "fake-model",
                  contextManifestId: "70000000-0000-4000-8000-000000000082",
                  outcome: threadRunning ? "streaming" : "completed",
                  responseRefs: [],
                  citationIds: [],
                  createdAt: now,
                  updatedAt: now,
                },
              ],
            },
          ],
          lastSequence: 2,
          contents: [{ contentId, role: "user", body: "hi", byteLength: 2, digest }],
          attachments: [],
          citations: [],
          workItems: [],
          workListVersion: 0,
          followUpVersion: 0,
        });
      }
      return Response.json({ message: THREAD_RESPONSE_MESSAGES.missing }, { status: 404 });
    };
    const fullDeps: AgentSessionDependencies = {
      service,
      dispatch,
      hostId: () => "40000000-0000-4000-8000-000000000001",
      threadProject,
      threadAccess,
      markOutsideContent: () => undefined,
    };
    const callerSession = createAgentSession({
      grant: narrowedGrant,
      signal: new AbortController().signal,
      deps: fullDeps,
    });

    // 1. With production dispatch wired, stopOnly probe reads real status despite narrowing:
    //    both unkeyed and keyed admission see the running turn and refuse with rate-limited,
    //    and the thread stays tracked for revoke-and-stop.
    const wiredPolicy = agentToolPolicy(narrowedGrant, fullDeps);
    expect(await wiredPolicy.beforeTurn(callerSession)).toMatchObject({
      kind: "refused",
      category: "rate-limited",
    });
    expect(takeTurnCalls).toBe(0);
    expect(forgotten).toEqual([]);
    let seenLive: ReadonlyArray<string> | undefined;
    const claimSpy = vi.fn(async (live: ReadonlyArray<string>) => {
      seenLive = live;
      return {
        kind: "refused" as const,
        category: "rate-limited" as const,
        refusalCode: "running-turns-limit" as const,
        message: "This agent already has the maximum running turns.",
      };
    });
    expect(await wiredPolicy.admitMutationClaim?.(callerSession, claimSpy)).toMatchObject({
      kind: "refused",
      category: "rate-limited",
    });
    expect(seenLive).toEqual([trackedId]);
    expect(forgotten).toEqual([]);

    // 2. Without dispatch (callerSession returns 403 because of narrowing), probe fails closed
    //    with unavailable and NEVER forgets the tracked thread.
    const fallbackPolicy = agentToolPolicy(narrowedGrant, {
      service,
      threadProject,
      threadAccess,
    });
    expect(await fallbackPolicy.beforeTurn(callerSession)).toMatchObject({
      kind: "refused",
      category: "unavailable",
    });
    expect(takeTurnCalls).toBe(0);
    expect(forgotten).toEqual([]);
    const claimSpy2 = vi.fn(async () => {
      throw new Error("runClaim must not run when narrowed read returns 403");
    });
    expect(await fallbackPolicy.admitMutationClaim?.(callerSession, claimSpy2)).toMatchObject({
      kind: "refused",
      category: "unavailable",
    });
    expect(claimSpy2).not.toHaveBeenCalled();
    expect(forgotten).toEqual([]);

    // 3. Once the thread genuinely finishes (idle), wired probe confirms inactivity,
    //    forgets the non-owned tracked thread, and admits new work.
    threadRunning = false;
    const admitted = await wiredPolicy.beforeTurn(callerSession);
    expect(admitted.kind).toBe("admitted");
    if (admitted.kind === "admitted") admitted.release();
    expect(forgotten).toEqual([trackedId]);
  });

  it("fails closed when persistence read errors convert to undefined via readAgentThread, and treats confirmed missing responses as inactive", async () => {
    const trackedId = "30000000-0000-4000-8000-000000000088";
    const forgotten: string[] = [];
    let takeTurnCalls = 0;
    const activeGrant = grant({
      modes: ["chat"],
      threads: "own",
      limits: { ...DEFAULT_AGENT_GRANT_LIMITS, runningTurns: 1 },
    });
    const service: AgentSessionDependencies["service"] = {
      ...deps().service,
      threadOwner: (tid) =>
        tid === trackedId
          ? { threadId: trackedId, grantId, mode: "chat", startedAt: "2026-11-11T09:00:00.000Z" }
          : undefined,
      threadsOf: () => [
        { threadId: trackedId, grantId, mode: "chat", startedAt: "2026-11-11T09:00:00.000Z" },
      ],
      turnThreadsOf: () => [{ threadId: trackedId, mode: "chat" }],
      forgetTurnThread: (_gid, tid) => {
        forgotten.push(tid);
      },
      takeTurn: () => {
        takeTurnCalls += 1;
        return true;
      },
    };
    // Exact production wiring: readAgentThread swallows persistence exceptions to undefined.
    const throwingPersistence = {
      readThread: () => {
        throw new Error("SQLITE_BUSY");
      },
    };
    const threadProject = (tid: string) => {
      const thread = readAgentThread(throwingPersistence, tid);
      if (!thread) return undefined;
      return thread.projectId === undefined ? {} : { projectId: String(thread.projectId) };
    };
    const threadAccess = (tid: string): AgentThreadAccess | undefined => {
      const thread = readAgentThread(throwingPersistence, tid);
      if (!thread) return undefined;
      return { kind: "chat", modelId: String(thread.modelId) };
    };
    const sessionWith403 = createAgentSession({
      grant: activeGrant,
      signal: new AbortController().signal,
      deps: {
        service,
        dispatch: async () =>
          Response.json({ category: "unavailable", message: "DB unavailable" }, { status: 503 }),
        hostId: () => "40000000-0000-4000-8000-000000000001",
        threadProject,
        threadAccess,
        markOutsideContent: () => undefined,
      },
    });

    // 1. Throwing persistence reader through guardAgentRequest (403) MUST fail closed (unavailable),
    //    never charging a turn or passing an empty live list to claim.
    const policyWithoutDispatch = agentToolPolicy(activeGrant, {
      service,
      threadProject,
      threadAccess,
    });
    expect(await policyWithoutDispatch.beforeTurn(sessionWith403)).toMatchObject({
      kind: "refused",
      category: "unavailable",
    });
    expect(takeTurnCalls).toBe(0);
    expect(forgotten).toEqual([]);
    const claimSpy = vi.fn(async () => {
      throw new Error("runClaim must not run when persistence throws");
    });
    expect(
      await policyWithoutDispatch.admitMutationClaim?.(sessionWith403, claimSpy),
    ).toMatchObject({
      kind: "refused",
      category: "unavailable",
    });
    expect(claimSpy).not.toHaveBeenCalled();

    // 2. Throwing persistence reader with dispatch wired (503 from route) ALSO fails closed.
    const policyWith503 = agentToolPolicy(activeGrant, {
      service,
      dispatch: async () =>
        Response.json(
          { category: "unavailable", message: "The thread service is unavailable." },
          { status: 503 },
        ),
      hostId: () => "40000000-0000-4000-8000-000000000001",
      threadProject,
      threadAccess,
    });
    expect(await policyWith503.beforeTurn(sessionWith403)).toMatchObject({
      kind: "refused",
      category: "unavailable",
    });
    expect(takeTurnCalls).toBe(0);

    // 3. Confirmed Chat missing-thread response (400 with THREAD_RESPONSE_MESSAGES.missing)
    //    IS treated as confirmed deleted/inactive and admits new work.
    const policyConfirmedMissing = agentToolPolicy(activeGrant, {
      service,
      dispatch: async () =>
        Response.json(
          { category: "invalid", message: THREAD_RESPONSE_MESSAGES.missing },
          { status: 400 },
        ),
      hostId: () => "40000000-0000-4000-8000-000000000001",
      threadProject,
      threadAccess,
    });
    const admitted = await policyConfirmedMissing.beforeTurn(sessionWith403);
    expect(admitted.kind).toBe("admitted");
    if (admitted.kind === "admitted") admitted.release();
    expect(takeTurnCalls).toBe(1);
  });
});

describe("naming Full access in a tool call", () => {
  it("is open to a grant the person gave Full access and to no other", () => {
    const { service, threadProject, threadAccess } = deps();
    const naming = (highestLevel: AgentGrantScope["highestLevel"]) =>
      agentToolPolicy(grant({ highestLevel }), { service, threadProject, threadAccess })
        .allowsFullAccess;
    expect(naming("full-access")).toBe(true);
    expect(naming("auto")).toBe(false);
    expect(naming("ask-first")).toBe(false);
  });
});

describe("threads the person made in a granted Project", () => {
  it("are out of reach in a mode the grant does not name", () => {
    const read = { path: `/api/chat/threads/${folderlessThread}`, method: "GET" as const };
    expect(guard(read, { threads: "project" })).toBe("refused");
    expect(guard(read, { threads: "project", modes: ["code", "work", "chat"] })).toBe("allowed");
  });

  it("take no prompt on a model the grant does not include", () => {
    const send = (threadId: string) =>
      guard(
        {
          path: "/api/code/commands",
          method: "POST",
          body: { kind: "start-provider-turn", operationId: turnKey, threadId },
        },
        { threads: "project", models: ["fake-model"] },
      );
    expect(send(projectThread)).toBe("allowed");
    expect(send(otherModelThread)).toBe("refused");
  });

  it("take no prompt or answer when the thread runs on Google Antigravity, and say why", () => {
    const check = (body: Readonly<Record<string, unknown>>, path = "/api/code/commands") =>
      guardAgentRequest({
        grant: grant({ threads: "project", tools: ["start_work", "answer_question"] }),
        request: { path, method: "POST", body },
        deps: deps(),
      });
    const refusal = { kind: "refused", message: ANTIGRAVITY_OUTSIDE_AGENT_REFUSAL };
    expect(
      check({ kind: "start-provider-turn", operationId: turnKey, threadId: antigravityThread }),
    ).toEqual(refusal);
    expect(check({}, `/api/native-harness/sessions/${antigravityThread}/questions`)).toEqual(
      refusal,
    );
    expect(
      check({ kind: "start-provider-turn", operationId: turnKey, threadId: projectThread }).kind,
    ).toBe("allowed");
  });

  it("count toward the running-turn limit once the agent runs a turn there", async () => {
    const { service, threadProject, threadAccess, turned } = deps();
    const session = createAgentSession({
      grant: grant({ threads: "project" }),
      signal: new AbortController().signal,
      deps: {
        service,
        threadProject,
        threadAccess,
        hostId: () => "40000000-0000-4000-8000-000000000001",
        markOutsideContent: () => undefined,
        dispatch: async () => Response.json({}),
      },
    });
    await session.send({
      path: "/api/code/commands",
      method: "POST",
      body: { kind: "start-provider-turn", operationId: turnKey, threadId: projectThread },
    });
    expect(turned).toEqual([{ threadId: projectThread, mode: "code" }]);
  });
});

describe("stopping a revoked agent's turns", () => {
  it("reaches a thread the person made once the agent ran a turn there, and no other", async () => {
    const { service, threadProject, threadAccess } = deps();
    const turnedService: AgentSessionDependencies["service"] = {
      ...service,
      turnThreadsOf: () => [{ threadId: projectThread, mode: "code" }],
    };
    const sent: string[] = [];
    const session = createAgentSession({
      grant: grant(),
      signal: new AbortController().signal,
      stopOnly: true,
      deps: {
        service: turnedService,
        threadProject,
        threadAccess,
        hostId: () => "40000000-0000-4000-8000-000000000001",
        markOutsideContent: () => undefined,
        dispatch: async ({ request }) => {
          sent.push(new URL(request.url).pathname);
          return Response.json({});
        },
      },
    });
    const cancel = (threadId: string) =>
      session.send({
        path: "/api/code/commands",
        method: "POST",
        body: { kind: "cancel-provider-turn", threadId },
      });
    expect((await cancel(projectThread)).status).toBe(200);
    expect((await cancel(strangerThread)).status).toBe(403);
    expect(sent).toEqual(["/api/code/commands"]);
  });
});

describe("the sender of each turn", () => {
  function session(answer: (body: Readonly<Record<string, unknown>>) => Response) {
    const fixture = deps();
    const created = createAgentSession({
      grant: grant({ threads: "project", modes: ["code", "work", "chat"] }),
      signal: new AbortController().signal,
      deps: {
        ...fixture,
        hostId: () => "40000000-0000-4000-8000-000000000001",
        markOutsideContent: () => undefined,
        dispatch: async ({ request }) => answer((await request.json()) as Record<string, unknown>),
      },
    });
    return { session: created, sentTurns: fixture.sentTurns };
  }
  // What the host answers when it starts the turn the request named.
  const started = (body: Readonly<Record<string, unknown>>) =>
    Response.json(
      body["kind"] === THREAD_COMMAND.text.sendTurn
        ? { kind: "turn-created", turn: { submissionId: body["submissionId"] } }
        : { kind: "provider-turn-state", operationId: body["operationId"], state: "running" },
    );

  it("records the id each accepted turn keeps, so the transcript can name the agent", async () => {
    const { session: agent, sentTurns } = session(started);
    await agent.send({
      path: "/api/code/commands",
      method: "POST",
      body: { kind: "start-provider-turn", operationId: turnKey, threadId: projectThread },
    });
    await agent.send({
      path: "/api/chat/commands",
      method: "POST",
      body: {
        kind: THREAD_COMMAND.text.sendTurn,
        submissionId: turnKey,
        threadId: folderlessThread,
      },
    });
    expect(sentTurns).toEqual([
      { threadId: projectThread, turnKey },
      { threadId: folderlessThread, turnKey },
    ]);
  });

  it("records a folder turn the host started, and nothing when it cannot tell whether the turn started", async () => {
    const send = {
      path: "/api/work/turns",
      method: "POST" as const,
      body: { kind: THREAD_COMMAND.folder.startTurn, turnId: turnKey, threadId: folderThread },
    };
    const accepted = session(() =>
      Response.json({ kind: "accepted", turn: { turnId: turnKey, threadId: folderThread } }),
    );
    await accepted.session.send(send);
    expect(accepted.sentTurns).toEqual([{ threadId: folderThread, turnKey }]);
    const ambiguous = session(() =>
      Response.json({ kind: "ambiguous", turnId: turnKey, threadId: folderThread }),
    );
    await ambiguous.session.send(send);
    expect(ambiguous.sentTurns).toEqual([]);
  });

  it("records nothing for a turn the host refused, even one it answered with HTTP 200, or for an answer", async () => {
    const send = {
      path: "/api/code/commands",
      method: "POST" as const,
      body: { kind: "start-provider-turn", operationId: turnKey, threadId: projectThread },
    };
    for (const answer of [
      () => Response.json({ kind: "refused" }, { status: 409 }),
      // A start refused before launch answers 200 with the refusal in the result.
      () =>
        Response.json({
          kind: "operation-failed",
          operationId: turnKey,
          failure: { code: "refused" },
          admission: "refused",
        }),
      () =>
        Response.json({
          kind: "provider-turn-state",
          operationId: turnKey,
          state: "failed",
          failure: { code: "refused" },
          admission: "refused",
        }),
      // An answer naming a different turn is not this request's turn.
      () =>
        Response.json({
          kind: "provider-turn-state",
          operationId: "60000000-0000-4000-8000-000000000099",
          state: "running",
        }),
    ]) {
      const refusedSend = session(answer);
      await refusedSend.session.send(send);
      expect(refusedSend.sentTurns).toEqual([]);
    }
    const { session: agent, sentTurns } = session(started);
    await agent.send({
      path: "/api/chat/commands",
      method: "POST",
      body: { kind: THREAD_COMMAND.text.answerTurnQuestion, threadId: folderlessThread },
    });
    expect(sentTurns).toEqual([]);
  });

  it("refuses a turn start that names no id to record it by", () => {
    expect(
      guard(
        {
          path: "/api/code/commands",
          method: "POST",
          body: { kind: "start-provider-turn", threadId: projectThread },
        },
        { threads: "project" },
      ),
    ).toBe("refused");
  });
});

describe("the providers an outside agent's folderless turn could run on", () => {
  it("takes the thread's own, the running turn's, every local pool candidate and the Chat fallback", () => {
    expect(
      folderlessTurnProviders({
        selected: "p-thread",
        live: "p-live",
        pool: [
          { hostId: "local", providerInstanceId: "p-pool" },
          { hostId: "other-host", providerInstanceId: "p-foreign" },
        ],
        fallback: "p-fallback",
      }),
    ).toEqual(["p-thread", "p-live", "p-pool", "p-fallback"]);
    expect(folderlessTurnProviders({ selected: "p-thread" })).toEqual(["p-thread"]);
  });

  it("leaves out a pool candidate or fallback that is turned off, which routing never sends to", () => {
    expect(
      folderlessTurnProviders({
        selected: "p-thread",
        pool: [
          { hostId: "local", providerInstanceId: "p-pool-off" },
          { hostId: "local", providerInstanceId: "p-pool" },
        ],
        fallback: "p-fallback-off",
        isEnabled: (providerInstanceId) => !providerInstanceId.endsWith("-off"),
      }),
    ).toEqual(["p-thread", "p-pool"]);
  });
});
