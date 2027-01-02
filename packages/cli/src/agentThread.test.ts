import { THREAD_COMMAND_BY_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { sendSteeringFollowUp } from "./agentSteeringFollowUp";
import { FOLDER_TURN_CAPABILITIES, decodeCancelFolderTurnCommand } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  CHECKOUT_THREAD_TURNS,
  agentThreadPort,
  createAgentThread,
  openAgentThreadById,
  attachAgentThread,
  pendingQuestionOf,
} from "./agentThread";
import { agentModelsHere, changeAgentThreadModel, listAgentModels } from "./agentHost";
import { statusLineFrom, transcriptFrom } from "./agentTuiModel";
import type { LocalControlRequest, OpenedLocalControlSession } from "./localControl";

const now = "2026-10-09T09:00:00.000Z";
const ids = {
  project: "20000000-0000-4000-8000-000000000001",
  binding: "30000000-0000-4000-8000-000000000001",
  checkout: "40000000-0000-4000-8000-000000000001",
  provider: "50000000-0000-4000-8000-000000000001",
} as const;

function projects(codeAccessPersistence: "current-session" | "project-default"): unknown {
  return {
    active: [
      {
        id: ids.project,
        name: "Repo",
        type: "code",
        lifecycle: "active",
        pinned: false,
        rank: "1/2",
        version: 1,
        createdAt: now,
        updatedAt: now,
        binding: { canonicalRoot: "/home/user/repo" },
        bindingRevisionId: ids.binding,
        codeAccessPersistence,
      },
    ],
    archived: [],
    availability: [],
    memory: [],
  };
}

const providers = {
  instances: [
    {
      id: ids.provider,
      displayName: "Loopback",
      driverKind: "openai-compatible",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "http://127.0.0.1:9/v1/",
        authentication: "none",
        protocol: "responses",
        manualModelIds: [],
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
  ],
  defaults: { permissionPersistence: "current-session", version: 0 },
  observedStates: [
    {
      instanceId: ids.provider,
      readiness: "ready",
      processState: "running",
      models: [
        {
          id: "loopback-model",
          displayName: "Loopback model",
          reasoning: "unavailable",
          inputModalities: ["text"],
          options: [],
          source: "discovered",
          verification: "verified",
        },
      ],
      verifiedToolModelIds: ["loopback-model"],
      capabilities: {
        streaming: "supported",
        resume: "unavailable",
        interruption: "supported",
        approvals: "supported",
        userQuestions: "supported",
        reasoning: "unavailable",
        usage: "supported",
        toolActivity: "supported",
        fileChanges: "unavailable",
        diffs: "unavailable",
        taskProgress: "supported",
        nativeChildAgents: "unavailable",
        harnessAutoReview: "unsupported",
        nativeAttachments: "unavailable",
        nativeWebResearch: "unavailable",
        appManagedTools: "supported",
        citations: "unavailable",
      },
      observedAt: now,
    },
  ],
};

/**
 * A loopback host that answers the routes `octant agent` walks to start a
 * checkout thread, and records what the terminal asked for.
 */
function host(codeAccessPersistence: "current-session" | "project-default") {
  const seen: LocalControlRequest[] = [];
  const session: OpenedLocalControlSession = {
    kind: "opened",
    windowId: "11111111-1111-4111-8111-111111111111",
    send: async (request) => {
      seen.push(request);
      if (request.path === "/api/projects/bootstrap") {
        return { status: 200, body: projects(codeAccessPersistence) };
      }
      // A host from before the settings reads.
      if (request.path === "/api/code/settings") return { status: 404, body: {} };
      if (request.path === "/api/providers/bootstrap") return { status: 200, body: providers };
      if (request.path === "/api/code/bootstrap")
        return {
          status: 200,
          body: {
            settings: {
              defaultExecutionPolicy: "approval-gated",
              defaultPermissionPersistence: "current-session",
              defaultModel: { providerInstanceId: ids.provider, modelId: "loopback-model" },
              version: 0,
              updatedAt: now,
            },
            threads: [],
            checkouts: [],
          },
        };
      if (request.path === "/api/shell/bootstrap") {
        return { status: 200, body: { workspaceVersion: 1 } };
      }
      if (request.path === "/api/shell/commands") return { status: 200, body: {} };
      if (request.path === "/api/projects/commands") {
        return { status: 200, body: { kind: "code-project-access-changed" } };
      }
      const body = request.body as { kind: string; thread?: unknown };
      if (body.kind === "prepare-code-project-checkout") {
        return {
          status: 200,
          body: {
            kind: "checkout-prepared",
            bindingRevisionId: ids.binding,
            checkout: {
              id: ids.checkout,
              repositoryId: `repo_${"a".repeat(64)}`,
              kind: "existing-worktree",
              availability: "available",
              head: { kind: "branch", name: "main", oid: "b".repeat(40) },
              observedAt: now,
            },
          },
        };
      }
      if (body.kind === THREAD_COMMAND.checkout.create) {
        return { status: 200, body: { kind: "thread-created", thread: body.thread } };
      }
      return { status: 404, body: { message: `Unexpected ${request.path}` } };
    },
    close: async () => undefined,
  };
  const created = () =>
    seen.find(
      (request) =>
        (request.body as { kind?: string } | undefined)?.kind === THREAD_COMMAND.checkout.create,
    )?.body as
      | {
          thread: {
            executionPolicy: string;
            permissionPersistence: string;
            fullAccessSandbox?: boolean;
          };
        }
      | undefined;
  const projectCommands = () =>
    seen
      .filter((request) => request.path === "/api/projects/commands")
      .map((request) => request.body as { kind: string });
  return { session, created, projectCommands };
}

it("filters unverified models from Work while keeping them available to Chat", async () => {
  const observation = providers.observedStates[0];
  const model = observation?.models[0];
  if (observation === undefined || model === undefined) throw new Error("Missing provider model");
  const snapshot = {
    ...providers,
    observedStates: [
      {
        ...observation,
        models: [
          ...observation.models,
          {
            ...model,
            id: "chat-only-model",
            displayName: "Chat-only model",
          },
        ],
        verifiedToolModelIds: ["loopback-model"],
      },
    ],
  };
  const session: OpenedLocalControlSession = {
    kind: "opened",
    windowId: "11111111-1111-4111-8111-111111111111",
    send: async () => ({ status: 200, body: snapshot }),
    close: async () => undefined,
  };

  const work = await listAgentModels(session, "work");
  const chat = await listAgentModels(session, "chat");

  expect(work.map((model) => model.modelId)).toEqual(["loopback-model"]);
  expect(chat.map((model) => model.modelId)).toEqual(["loopback-model", "chat-only-model"]);
});

it("marks an endpoint's models while Octant Harness is off and names none of them as a choice", async () => {
  const observation = providers.observedStates[0];
  if (observation === undefined) throw new Error("Missing provider state");
  const listedBy = (body: unknown) =>
    listAgentModels(
      {
        kind: "opened",
        windowId: "11111111-1111-4111-8111-111111111111",
        send: async () => ({ status: 200, body }),
        close: async () => undefined,
      },
      "chat",
    );
  const on = await listedBy(providers);
  const off = await listedBy({
    ...providers,
    observedStates: [{ ...observation, threadsOff: "octant-harness-off" }],
  });

  expect(on.map((model) => model.threadsOff)).toEqual([undefined]);
  expect(agentModelsHere(on)).toContain("/loopback-model");
  expect(off.map((model) => [model.modelId, model.threadsOff])).toEqual([["loopback-model", true]]);
  expect(agentModelsHere(off)).toBe("none");
});

function workHost() {
  const seen: LocalControlRequest[] = [];
  const session: OpenedLocalControlSession = {
    kind: "opened",
    windowId: "11111111-1111-4111-8111-111111111111",
    send: async (request) => {
      seen.push(request);
      if (request.path === "/api/projects/bootstrap") {
        return {
          status: 200,
          body: {
            active: [
              {
                id: ids.project,
                name: "Client",
                type: "work",
                lifecycle: "active",
                pinned: false,
                rank: "1/1",
                version: 1,
                createdAt: now,
                updatedAt: now,
                binding: { canonicalRoot: "/home/user/client" },
                bindingRevisionId: ids.binding,
              },
            ],
            archived: [],
            availability: [],
            memory: [],
          },
        };
      }
      if (request.path === "/api/providers/bootstrap") return { status: 200, body: providers };
      if (request.path === "/api/code/bootstrap")
        return {
          status: 200,
          body: {
            settings: {
              defaultExecutionPolicy: "approval-gated",
              defaultPermissionPersistence: "current-session",
              version: 0,
              updatedAt: now,
            },
            threads: [],
            checkouts: [],
          },
        };
      if (request.path === "/api/work/threads/bootstrap")
        return {
          status: 200,
          body: {
            threads: [],
            settings: {
              defaultProviderInstanceId: ids.provider,
              defaultModelId: "loopback-model",
              defaultAccess: "ask-first",
              version: 0,
              updatedAt: now,
            },
          },
        };
      if (request.path === "/api/shell/bootstrap") {
        return { status: 200, body: { workspaceVersion: 1 } };
      }
      if (request.path === "/api/shell/commands") return { status: 200, body: {} };
      if (request.path === "/api/work/threads/commands") {
        const body = request.body as { kind: string; access?: string; threadId?: string };
        if (body.kind === THREAD_COMMAND.folder.create) {
          const create = request.body as { threadId: string; title: string };
          return {
            status: 200,
            body: {
              kind: "thread-created",
              thread: {
                id: create.threadId,
                projectId: ids.project,
                title: create.title,
                lifecycle: "active",
                providerInstanceId: ids.provider,
                modelId: "loopback-model",
                hostId: "local",
                bindingRevisionId: ids.binding,
                access: "ask-first",
                version: 1,
                createdAt: now,
                updatedAt: now,
              },
            },
          };
        }
        if (body.kind === THREAD_COMMAND.folder.changeAccess) {
          return {
            status: 200,
            body: {
              kind: "thread-updated",
              thread: {
                id: body.threadId,
                projectId: ids.project,
                title: "Client work",
                lifecycle: "active",
                providerInstanceId: ids.provider,
                modelId: "loopback-model",
                hostId: "local",
                bindingRevisionId: ids.binding,
                access: body.access,
                version: 2,
                createdAt: now,
                updatedAt: now,
              },
            },
          };
        }
      }
      return { status: 404, body: { message: `Unexpected ${request.path}` } };
    },
    close: async () => undefined,
  };
  const workCommands = () =>
    seen
      .filter((request) => request.path === "/api/work/threads/commands")
      .map((request) => request.body as { kind: string; access?: string });
  return { session, workCommands };
}

describe("starting a checkout thread from the terminal", () => {
  it("asks for the Project's remembered Full access, the request the app's composer sends", async () => {
    const fake = host("project-default");

    const result = await createAgentThread(fake.session, {
      mode: "code",
      title: "Run the terminal",
      projectName: "Repo",
    });

    expect(result).toMatchObject({ kind: "created", mode: "code", projectName: "Repo" });
    expect(fake.created()?.thread).toMatchObject({
      executionPolicy: "full-access",
      permissionPersistence: "project-default",
    });
  });

  it("starts approval-gated in a Project that never remembered Full access", async () => {
    const fake = host("current-session");

    const result = await createAgentThread(fake.session, {
      mode: "code",
      title: "Run the terminal",
      projectName: "Repo",
    });

    expect(result).toMatchObject({ kind: "created", mode: "code" });
    expect(fake.created()?.thread).toMatchObject({
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
    });
  });

  it("remembers Full access for the Project first when --access full-access is asked, so the thread starts journaled at Full access", async () => {
    const fake = host("current-session");

    const result = await createAgentThread(fake.session, {
      mode: "code",
      title: "Run the terminal",
      projectName: "Repo",
      access: "full-access",
    });

    expect(result).toMatchObject({ kind: "created", mode: "code" });
    expect(fake.projectCommands()).toEqual([
      {
        kind: "change-code-project-access",
        projectId: ids.project,
        expectedVersion: 1,
        codeAccessPersistence: "project-default",
      },
    ]);
    expect(fake.created()?.thread).toMatchObject({
      executionPolicy: "full-access",
      permissionPersistence: "project-default",
    });
    expect(result).toMatchObject({ projectRemembersFullAccess: true });
  });

  it("starts a grant's thread at Full access for that thread alone, remembering nothing on the Project", async () => {
    // An agent grant holds no Project administration, so the host refuses it
    // both the Project command and a thread that asks for the remembered level.
    for (const projectAccess of ["current-session", "project-default"] as const) {
      const fake = host(projectAccess);

      const result = await createAgentThread(fake.session, {
        mode: "code",
        title: "Run the terminal",
        projectName: "Repo",
        access: "full-access",
        fullAccessScope: "thread",
      });

      expect(result).toMatchObject({ kind: "created", mode: "code" });
      expect(result).not.toHaveProperty("projectRemembersFullAccess");
      expect(fake.projectCommands()).toEqual([]);
      expect(fake.created()?.thread).toMatchObject({
        executionPolicy: "full-access",
        permissionPersistence: "current-session",
      });
    }
  });

  it("starts this run's thread at Full access with the person's flag, remembering nothing on the Project", async () => {
    const fake = host("current-session");

    const result = await createAgentThread(fake.session, {
      mode: "code",
      title: "Run the terminal",
      projectName: "Repo",
      access: "full-access",
      fullAccessScope: "run",
    });

    expect(result).toMatchObject({ kind: "created", mode: "code" });
    expect(result).not.toHaveProperty("projectRemembersFullAccess");
    expect(fake.projectCommands()).toEqual([]);
    expect(fake.created()?.thread).toMatchObject({
      executionPolicy: "full-access",
      fullAccessRunFlag: true,
    });
  });

  it("starts a narrower asked-for mode without touching the Project's remembered access", async () => {
    const fake = host("project-default");

    const result = await createAgentThread(fake.session, {
      mode: "code",
      title: "Read only",
      projectName: "Repo",
      access: "plan",
    });

    expect(result).toMatchObject({ kind: "created", mode: "code" });
    expect(fake.projectCommands()).toEqual([]);
    expect(fake.created()?.thread).toMatchObject({
      executionPolicy: "plan",
      permissionPersistence: "current-session",
    });
  });

  it("records the opt-in sandbox on the thread when --access full-access --sandbox is asked", async () => {
    const fake = host("current-session");

    const result = await createAgentThread(fake.session, {
      mode: "code",
      title: "Sandboxed full run",
      projectName: "Repo",
      access: "full-access",
      sandbox: true,
    });

    expect(result).toMatchObject({ kind: "created", mode: "code" });
    expect(fake.created()?.thread).toMatchObject({
      executionPolicy: "full-access",
      fullAccessSandbox: true,
    });
  });

  it("starts Auto with the harness reviewer flag when --access auto is asked", async () => {
    const fake = host("current-session");

    const result = await createAgentThread(fake.session, {
      mode: "code",
      title: "Auto run",
      projectName: "Repo",
      access: "auto",
    });

    expect(result).toMatchObject({ kind: "created", mode: "code" });
    expect(fake.created()?.thread).toMatchObject({
      executionPolicy: "approval-gated",
      autoApprove: true,
      permissionPersistence: "current-session",
    });
  });
});

describe("starting a folder thread from the terminal with an asked-for access", () => {
  it("creates a folder thread with its requested access atomically", async () => {
    const fake = workHost();

    const result = await createAgentThread(fake.session, {
      mode: "work",
      title: "Client work",
      projectName: "Client",
      access: "full-access",
    });

    expect(result).toMatchObject({ kind: "created", mode: "work", projectName: "Client" });
    const change = fake
      .workCommands()
      .find((command) => command.kind === THREAD_COMMAND.folder.create);
    expect(change).toMatchObject({ access: "full-access" });
  });

  it("carries the sandbox with the folder thread's initial Full access", async () => {
    const fake = workHost();

    const result = await createAgentThread(fake.session, {
      mode: "work",
      title: "Client work",
      projectName: "Client",
      access: "full-access",
      sandbox: true,
    });

    expect(result).toMatchObject({ kind: "created", mode: "work" });
    const change = fake
      .workCommands()
      .find((command) => command.kind === THREAD_COMMAND.folder.create);
    expect(change).toMatchObject({ access: "full-access", fullAccessSandbox: true });
  });

  it("moves a new folder thread to Plan through the composer's access command", async () => {
    const fake = workHost();

    const result = await createAgentThread(fake.session, {
      mode: "work",
      title: "Client work",
      projectName: "Client",
      access: "plan",
    });

    expect(result).toMatchObject({ kind: "created", mode: "work" });
    const change = fake
      .workCommands()
      .find((command) => command.kind === THREAD_COMMAND.folder.changeAccess);
    expect(change).toMatchObject({ access: "plan", expectedVersion: 1 });
  });

  it("keeps the per-run Full access flag on a folder thread created at Full access", async () => {
    const fake = workHost();

    const result = await createAgentThread(fake.session, {
      mode: "work",
      title: "Run the terminal",
      projectName: "Client",
      access: "full-access",
      fullAccessScope: "run",
    });

    expect(result).toMatchObject({ kind: "created", mode: "work" });
    const commands = fake.workCommands();
    expect(commands.find((command) => command.kind === THREAD_COMMAND.folder.create)).toMatchObject(
      {
        access: "full-access",
        fullAccessRunFlag: true,
      },
    );
    expect(commands.some((command) => command.kind === THREAD_COMMAND.folder.changeAccess)).toBe(
      false,
    );
  });

  it("passes prepared file mentions into a folder turn command", async () => {
    const fake = workHost();
    const mentionId = "71000000-0000-4000-8000-000000000001";
    const turns: LocalControlRequest[] = [];
    let createdThread: unknown;
    const session: OpenedLocalControlSession = {
      ...fake.session,
      send: async (request) => {
        if (request.path === "/api/work/turns") {
          turns.push(request);
          return { status: 200, body: {} };
        }
        const response = await fake.session.send(request);
        if (
          request.path === "/api/work/threads/commands" &&
          (request.body as { kind?: string }).kind === THREAD_COMMAND.folder.create
        ) {
          createdThread = (response.body as { thread?: unknown }).thread;
        }
        if (request.path === "/api/work/threads/bootstrap" && createdThread !== undefined) {
          const bootstrap = response.body as { settings?: unknown };
          return { status: 200, body: { ...bootstrap, threads: [createdThread] } };
        }
        return response;
      },
    };
    const created = await createAgentThread(session, {
      mode: "work",
      title: "Mention target",
      projectName: "Client",
    });
    if (created.kind !== "created") throw new Error("Work fixture did not create a thread");

    const result = await agentThreadPort(session, "work", created.threadId).send("Use this file", {
      threadMentionIds: [mentionId],
    });

    expect(result).toEqual({ kind: "sent" });
    expect(turns[0]?.body).toMatchObject({ threadMentionIds: [mentionId] });
  });

  it("reads an archived folder thread through its own route, which the list read leaves out", async () => {
    const fake = workHost();
    const archivedId = "71000000-0000-4000-8000-0000000000a1";
    const reads: string[] = [];
    const session: OpenedLocalControlSession = {
      ...fake.session,
      send: async (request) => {
        reads.push(request.path);
        if (request.path === `/api/work/threads/${archivedId}`) {
          return {
            status: 200,
            body: {
              thread: {
                id: archivedId,
                projectId: "71000000-0000-4000-8000-000000000002",
                bindingRevisionId: "71000000-0000-4000-8000-000000000003",
                title: "Put away",
                lifecycle: "archived",
                providerInstanceId: "71000000-0000-4000-8000-000000000004",
                modelId: "loopback-model",
                workingDirectory: ".",
                version: 1,
                createdAt: now,
                updatedAt: now,
              },
            },
          };
        }
        if (request.path === `/api/work/turns/transcript/${archivedId}`) {
          return { status: 200, body: { threadId: archivedId, turns: [], liveCursor: 0 } };
        }
        return fake.session.send(request);
      },
    };

    const read = await agentThreadPort(session, "work", archivedId).read();

    expect(read).toMatchObject({ title: "Put away" });
    expect(reads).not.toContain("/api/work/threads/bootstrap");
  });

  it("requires an explicit model for noninteractive Work creation without a usable default", async () => {
    const fake = workHost();
    const session = {
      ...fake.session,
      send: async (request: LocalControlRequest) =>
        request.path === "/api/work/threads/bootstrap"
          ? {
              status: 200,
              body: {
                threads: [],
                settings: { defaultAccess: "ask-first", version: 0, updatedAt: now },
              },
            }
          : fake.session.send(request),
    };

    expect(
      await createAgentThread(session, {
        mode: "work",
        title: "No default",
        projectName: "Client",
      }),
    ).toMatchObject({ kind: "refused" });
    expect(fake.workCommands()).toEqual([]);
  });

  it("refuses --access on a text thread", async () => {
    const fake = chatHost();

    const result = await createAgentThread(fake.session, {
      mode: "chat",
      title: "Plain question",
      access: "full-access",
    });

    expect(result).toMatchObject({ kind: "refused" });
    expect(fake.commands).toEqual([]);
  });
});

const folderlessThread = {
  id: "60000000-0000-4000-8000-000000000001",
  title: "Plain question",
  lifecycle: "active",
  providerInstanceId: ids.provider,
  modelId: "loopback-model",
  researchEnabled: false,
  researchRouting: "automatic",
  personalityInstructions: "Be brief.",
  version: 1,
  createdAt: now,
  updatedAt: now,
};

/** A host that holds one text thread and no Projects, and records the shell commands it is sent. */
function chatHost(
  options: {
    duplicateNames?: boolean;
    refuseSelection?: boolean;
    cold?: boolean;
    refuseProbe?: boolean;
  } = {},
) {
  const probed: string[] = [];
  const commands: unknown[] = [];
  const accountIds = [ids.provider, "50000000-0000-4000-8000-000000000002"];
  const shell: Array<{ mode: string; kind: string }> = [];
  const session: OpenedLocalControlSession = {
    kind: "opened",
    windowId: "11111111-1111-4111-8111-111111111111",
    send: async (request) => {
      if (request.path === "/api/projects/bootstrap") {
        return { status: 200, body: { active: [], archived: [], availability: [], memory: [] } };
      }
      if (request.path === "/api/shell/bootstrap") {
        return { status: 200, body: { workspaceVersion: 1 } };
      }
      if (request.path === "/api/shell/commands") {
        const operation = (
          request.body as { operation: { mode: string; surface: { kind: string } } }
        ).operation;
        shell.push({ mode: operation.mode, kind: operation.surface.kind });
        return { status: 200, body: {} };
      }
      if (request.path === "/api/providers/bootstrap") {
        return {
          status: 200,
          body: {
            ...providers,
            instances: accountIds.map((id, index) => ({
              ...providers.instances[0],
              id,
              driverKind: "codex",
              displayName: options.duplicateNames || index === 0 ? "Subscription" : "API",
              configuration: { kind: "codex-cli", binaryPath: "codex" },
            })),
            observedStates: options.cold
              ? []
              : accountIds.map((instanceId) => ({
                  ...providers.observedStates[0],
                  instanceId,
                })),
          },
        };
      }
      if (request.path.endsWith("/probe") && request.method === "POST") {
        const instanceId = request.path.split("/")[3];
        probed.push(instanceId!);
        return options.refuseProbe
          ? { status: 503, body: { message: "Provider discovery is unavailable." } }
          : { status: 200, body: { ...providers.observedStates[0], instanceId } };
      }
      if (request.path === "/api/chat/commands") {
        commands.push(request.body);
        if ((request.body as { kind: string }).kind === THREAD_COMMAND.text.changeProvider) {
          return options.refuseSelection
            ? { status: 409, body: { message: "The selected account is unavailable." } }
            : { status: 200, body: { kind: "thread-updated", thread: folderlessThread } };
        }
        return { status: 200, body: { kind: "thread-created", thread: folderlessThread } };
      }
      if (request.path === `/api/chat/threads/${folderlessThread.id}`) {
        return {
          status: 200,
          body: {
            thread: folderlessThread,
            turns: [],
            lastSequence: 1,
            contents: [],
            attachments: [],
            citations: [],
            workItems: [],
            workListVersion: 0,
            followUpVersion: 0,
          },
        };
      }
      return { status: 404, body: { message: `Unexpected ${request.path}` } };
    },
    close: async () => undefined,
  };
  return { session, shell, commands, probed };
}

describe("a text thread in the terminal's window", () => {
  it("waits for cold provider discovery before selecting an account", async () => {
    const fake = chatHost({ cold: true });
    expect(
      await createAgentThread(fake.session, {
        mode: "chat",
        title: "Cold account",
        model: "API/loopback-model",
      }),
    ).toMatchObject({ kind: "created" });
    expect(fake.probed).toHaveLength(2);
    expect(fake.commands.at(-1)).toMatchObject({
      kind: THREAD_COMMAND.text.changeProvider,
      providerInstanceId: "50000000-0000-4000-8000-000000000002",
    });
  });

  it("refuses a model shared by accounts after cold discovery", async () => {
    const fake = chatHost({ cold: true });
    expect(
      await createAgentThread(fake.session, {
        mode: "chat",
        title: "Ambiguous cold account",
        model: "loopback-model",
      }),
    ).toMatchObject({ kind: "refused" });
    expect(fake.probed).toHaveLength(2);
    expect(fake.commands).toEqual([]);
  });

  it("does not create a thread when cold discovery fails", async () => {
    const fake = chatHost({ cold: true, refuseProbe: true });
    expect(
      await createAgentThread(fake.session, {
        mode: "chat",
        title: "Unavailable cold account",
        model: "API/loopback-model",
      }),
    ).toMatchObject({ kind: "refused" });
    expect(fake.probed.length).toBeGreaterThan(0);
    expect(fake.commands).toEqual([]);
  });

  it("selects the requested CLI account before returning a new text thread", async () => {
    const fake = chatHost();
    expect(
      await createAgentThread(fake.session, {
        mode: "chat",
        title: "Account selection",
        model: "API/loopback-model",
      }),
    ).toMatchObject({ kind: "created", mode: "chat" });
    expect(fake.commands).toEqual([
      { kind: THREAD_COMMAND.text.create, title: "Account selection" },
      {
        kind: THREAD_COMMAND.text.changeProvider,
        threadId: folderlessThread.id,
        expectedVersion: 1,
        providerInstanceId: "50000000-0000-4000-8000-000000000002",
        modelId: "loopback-model",
      },
    ]);
  });

  it.each([
    ["missing", false],
    ["loopback-model", false],
    ["Subscription/loopback-model", true],
  ])(
    "refuses an unknown or ambiguous selection %s before creating a folderless thread",
    async (model, duplicateNames) => {
      const fake = chatHost({ duplicateNames });
      expect(
        await createAgentThread(fake.session, { mode: "chat", title: "No inference", model }),
      ).toMatchObject({ kind: "refused" });
      expect(fake.commands).toEqual([]);
    },
  );

  it.each([409, 500])(
    "keeps retained notes for inspection after an unconfirmed prompt response %s",
    async (status) => {
      const fake = chatHost();
      const requests: LocalControlRequest[] = [];
      const session: OpenedLocalControlSession = {
        ...fake.session,
        send: async (request) => {
          if (request.path !== "/api/chat/commands") return fake.session.send(request);
          requests.push(request);
          return { status, body: { message: "The host could not confirm the turn." } };
        },
      };
      const port = agentThreadPort(session, "chat", folderlessThread.id);
      expect(await sendSteeringFollowUp("Use sqlite.", (text) => port.send(text))).toEqual({
        text: "Use sqlite.",
        status: "submission-unknown",
        message:
          "The host could not confirm the turn. Acceptance was not confirmed. Check the conversation and queue before resending.",
      });
      expect(requests).toHaveLength(1);
    },
  );

  it("does not return a sendable thread when the host refuses the account change", async () => {
    const fake = chatHost({ refuseSelection: true });
    expect(
      await createAgentThread(fake.session, {
        mode: "chat",
        title: "No fallback",
        model: "API/loopback-model",
      }),
    ).toEqual({
      kind: "refused",
      category: "failed",
      message: "The selected account is unavailable.",
    });
    expect(fake.shell).toEqual([]);
  });

  it("is open in the window once the terminal creates it, so its harness session answers", async () => {
    const fake = chatHost();
    const result = await createAgentThread(fake.session, {
      mode: "chat",
      title: "Plain question",
    });
    expect(result).toMatchObject({ kind: "created", mode: "chat", threadId: folderlessThread.id });
    expect(fake.shell).toEqual([{ mode: "chat", kind: "thread" }]);
  });

  it("is opened for a bare thread id that no folder or checkout Project holds", async () => {
    const fake = chatHost();
    expect(await openAgentThreadById(fake.session, folderlessThread.id)).toEqual({
      kind: "opened",
      mode: "chat",
    });
    expect(fake.shell).toEqual([{ mode: "chat", kind: "thread" }]);
    expect(await openAgentThreadById(fake.session, "no-such-thread")).toMatchObject({
      kind: "refused",
    });
  });
});

/** A text thread whose newest turn is parked on the lead's question. */
function folderlessViewParkedOnQuestion(version = 7, outcome: "waiting" | "completed" = "waiting") {
  const digest = "a".repeat(64);
  const turnId = "61000000-0000-4000-8000-000000000001";
  const attemptId = "62000000-0000-4000-8000-000000000001";
  return {
    thread: { ...folderlessThread, version },
    turns: [
      {
        id: turnId,
        threadId: folderlessThread.id,
        sequence: 1,
        userMessageRef: {
          contentId: "63000000-0000-4000-8000-000000000001",
          digest,
          byteLength: 4,
        },
        attachmentIds: [],
        attempts: [
          {
            id: attemptId,
            turnId,
            threadId: folderlessThread.id,
            providerInstanceId: ids.provider,
            providerSessionId: "64000000-0000-4000-8000-000000000001",
            modelId: "loopback-model",
            contextManifestId: "65000000-0000-4000-8000-000000000001",
            outcome,
            responseRefs: [],
            citationIds: [],
            ...(outcome === "waiting"
              ? {
                  pendingQuestion: {
                    requestId: "call_1",
                    prompt: "Which database?",
                    options: [{ label: "sqlite" }, { label: "postgres" }],
                  },
                }
              : {}),
            createdAt: now,
            updatedAt: now,
          },
        ],
        createdAt: now,
      },
    ],
    lastSequence: 2,
    contents: [
      {
        contentId: "63000000-0000-4000-8000-000000000001",
        role: "user",
        body: "plan",
        digest,
        byteLength: 4,
      },
    ],
    attachments: [],
    citations: [],
    workItems: [],
    workListVersion: 0,
    followUpVersion: 0,
  };
}

describe("a Chat lead's question in the terminal", () => {
  function questionHost(view: () => unknown) {
    const sent: LocalControlRequest[] = [];
    const session: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "11111111-1111-4111-8111-111111111111",
      send: async (request) => {
        sent.push(request);
        if (request.path === `/api/chat/threads/${folderlessThread.id}`) {
          return { status: 200, body: view() };
        }
        if (request.path === "/api/chat/commands") {
          return { status: 200, body: { kind: "attempt-updated", attempt: {} } };
        }
        return { status: 404, body: {} };
      },
      close: async () => undefined,
    };
    return { session, sent };
  }

  it("is read from the turn's attempt while it waits for the answer", async () => {
    const host = questionHost(() => folderlessViewParkedOnQuestion());
    const snapshot = await agentThreadPort(host.session, "chat", folderlessThread.id).read();
    expect(snapshot?.pendingQuestion).toEqual({
      id: "call_1",
      prompt: "Which database?",
      options: ["sqlite", "postgres"],
    });
  });

  it("carries what each option means when the provider gave it", async () => {
    const parked = folderlessViewParkedOnQuestion();
    const attempt = parked.turns[0]!.attempts[0] as unknown as {
      pendingQuestion: { options: Array<{ label: string; description?: string }> };
    };
    attempt.pendingQuestion.options = [
      { label: "A", description: "keep the schema" },
      { label: "B" },
    ];
    const host = questionHost(() => parked);
    const snapshot = await agentThreadPort(host.session, "chat", folderlessThread.id).read();
    expect(snapshot?.pendingQuestion).toEqual({
      id: "call_1",
      prompt: "Which database?",
      options: ["A", "B"],
      descriptions: ["keep the schema", undefined],
    });
  });

  it("is not offered once the attempt has moved on", async () => {
    const host = questionHost(() => folderlessViewParkedOnQuestion(8, "completed"));
    const snapshot = await agentThreadPort(host.session, "chat", folderlessThread.id).read();
    expect(snapshot?.pendingQuestion).toBeUndefined();
  });

  it("is answered with the command the app's transcript card sends, against the thread's current version", async () => {
    const host = questionHost(() => folderlessViewParkedOnQuestion(9));
    const port = agentThreadPort(host.session, "chat", folderlessThread.id);
    const snapshot = await port.read();
    const result = await port.answerQuestion?.(snapshot!.pendingQuestion!, "sqlite");
    expect(result).toEqual({ kind: "answered" });
    expect(host.sent.at(-1)).toMatchObject({
      path: "/api/chat/commands",
      method: "POST",
      body: {
        kind: THREAD_COMMAND.text.answerTurnQuestion,
        threadId: folderlessThread.id,
        expectedVersion: 9,
        turnId: "61000000-0000-4000-8000-000000000001",
        attemptId: "62000000-0000-4000-8000-000000000001",
        requestId: "call_1",
        answer: "sqlite",
      },
    });
  });

  it("refuses an answer once the question was answered elsewhere, sending nothing", async () => {
    let answered = false;
    const host = questionHost(() =>
      answered
        ? folderlessViewParkedOnQuestion(10, "completed")
        : folderlessViewParkedOnQuestion(9),
    );
    const port = agentThreadPort(host.session, "chat", folderlessThread.id);
    const question = (await port.read())!.pendingQuestion!;
    answered = true;
    expect(await port.answerQuestion?.(question, "sqlite")).toMatchObject({
      kind: "refused",
      message: "That question is no longer open.",
    });
    expect(host.sent.some((request) => request.path === "/api/chat/commands")).toBe(false);
  });

  /** A folderless turn parked on a provider's question set, which carries no plain options. */
  function parkedOnQuestionnaire(questions: ReadonlyArray<Record<string, unknown>>) {
    const parked = folderlessViewParkedOnQuestion(9);
    const attempt = parked.turns[0]!.attempts[0] as unknown as {
      pendingQuestion: Record<string, unknown>;
    };
    attempt.pendingQuestion = {
      requestId: "call_1",
      prompt: "Layout",
      options: [],
      questionnaire: { questions },
    };
    return parked;
  }
  const layout = {
    id: "layout",
    header: "Layout",
    prompt: "Grid or list?",
    selection: "single",
    options: [
      { id: "grid", label: "Grid", description: "cards in rows" },
      { id: "list", label: "List" },
    ],
  };
  const density = {
    id: "density",
    prompt: "How dense?",
    selection: "single",
    options: [
      { id: "roomy", label: "Roomy" },
      { id: "compact", label: "Compact" },
    ],
  };
  const answerSent = (host: ReturnType<typeof questionHost>) =>
    host.sent.find((request) => request.path === "/api/chat/commands")?.body as
      | { readonly answer?: string }
      | undefined;

  it("shows a provider question's choices and answers a typed choice as the one response the host checks", async () => {
    const host = questionHost(() => parkedOnQuestionnaire([layout]));
    const port = agentThreadPort(host.session, "chat", folderlessThread.id);
    const question = (await port.read())!.pendingQuestion!;
    expect(question).toMatchObject({
      options: ["Grid", "List"],
      descriptions: ["cards in rows", undefined],
    });
    expect(await port.answerQuestion?.(question, "grid")).toEqual({ kind: "answered" });
    expect(JSON.parse(answerSent(host)!.answer!)).toEqual({
      version: 1,
      answers: [{ questionId: "layout", selectedOptionIds: ["grid"] }],
    });
  });

  it("sends a written answer to a provider question that takes one", async () => {
    const host = questionHost(() => parkedOnQuestionnaire([layout]));
    const port = agentThreadPort(host.session, "chat", folderlessThread.id);
    const question = (await port.read())!.pendingQuestion!;
    expect(await port.answerQuestion?.(question, "a masonry wall")).toEqual({ kind: "answered" });
    expect(JSON.parse(answerSent(host)!.answer!)).toEqual({
      version: 1,
      answers: [{ questionId: "layout", selectedOptionIds: [], customAnswer: "a masonry wall" }],
    });
  });

  it("refuses one typed line for a set of several questions, sending nothing, and passes a whole response", async () => {
    const host = questionHost(() => parkedOnQuestionnaire([layout, density]));
    const port = agentThreadPort(host.session, "chat", folderlessThread.id);
    const question = (await port.read())!.pendingQuestion!;
    expect(await port.answerQuestion?.(question, "Grid")).toMatchObject({
      kind: "refused",
      message: expect.stringContaining("This asks 2 questions at once"),
    });
    expect(answerSent(host)).toBeUndefined();
    const whole = JSON.stringify({
      version: 1,
      answers: [
        { questionId: "layout", selectedOptionIds: ["list"] },
        { questionId: "density", selectedOptionIds: ["compact"] },
      ],
    });
    expect(await port.answerQuestion?.(question, whole)).toEqual({ kind: "answered" });
    expect(answerSent(host)?.answer).toBe(whole);
  });
});

describe("Checkout threads in the terminal", () => {
  const threadId = "84000000-0000-4000-8000-000000000001";
  const threadView = {
    thread: {
      id: threadId,
      projectId: ids.project,
      bindingRevisionId: ids.binding,
      repositoryId: `repo_${"a".repeat(64)}`,
      checkoutId: ids.checkout,
      title: "Long thread",
      lifecycle: "active",
      providerInstanceId: ids.provider,
      modelId: "loopback-model",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget: {
        branchIntent: "long-thread",
        remoteName: "origin",
        proposedBaseRepository: "acme/app",
        proposedBaseBranch: "main",
        outcomeKind: "local-implementation",
        confirmedAt: now,
      },
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
    checkout: {
      id: ids.checkout,
      repositoryId: `repo_${"a".repeat(64)}`,
      kind: "existing-worktree",
      availability: "available",
      head: { kind: "branch", name: "main", oid: "b".repeat(40) },
      observedAt: now,
    },
    lastSequence: 1,
  };
  const numbered = (index: number) => `${String(index).padStart(12, "0")}`;
  const turn = (index: number) => ({
    operationId: `86000000-0000-4000-8000-${numbered(index)}`,
    providerInstanceId: ids.provider,
    modelId: "loopback-model",
    sessionId: "89000000-0000-4000-8000-000000000001",
    prompt: {
      contentId: `87000000-0000-4000-8000-${numbered(index)}`,
      digest: "c".repeat(64),
      byteLength: 8,
    },
    assistant: [],
    status: "completed",
    startedAt: now,
    updatedAt: now,
  });

  /** A host holding `count()` turns, with or without the window read. */
  function longThreadHost(count: () => number, window: boolean) {
    const paths: string[] = [];
    const conversation = `/api/code/threads/${threadId}/conversation`;
    const session: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "11111111-1111-4111-8111-111111111111",
      send: async (request) => {
        paths.push(request.path);
        const total = count();
        // Only the asked-for run is built, so a very long thread stays cheap.
        const turns = (from: number, to: number) =>
          Array.from({ length: Math.max(0, Math.min(to, total) - from) }, (_, index) =>
            turn(from + index + 1),
          );
        const [path = "", query = ""] = request.path.split("?");
        const params = new URLSearchParams(query);
        if (path === `/api/code/threads/${threadId}`) return { status: 200, body: threadView };
        if (window && path === `${conversation}/window`) {
          const limit = Number(params.get("limit"));
          return {
            status: 200,
            body: {
              version: 1,
              threadId,
              turns: turns(Math.max(0, total - limit), total),
              hasEarlier: total > limit,
              hasLater: false,
            },
          };
        }
        if (path === conversation) {
          const after = Number(params.get("afterCursor"));
          const page = turns(after, after + Number(params.get("limit")));
          return {
            status: 200,
            body: {
              version: 3,
              threadId,
              turns: page,
              nextCursor: after + page.length,
              hasMore: after + page.length < total,
            },
          };
        }
        if (path === "/api/code/evidence/batch") {
          const { items } = request.body as {
            items: Array<{ operationId: string; contentId: string }>;
          };
          return {
            status: 200,
            body: {
              threadId,
              items: items.map((item) => ({
                ...item,
                text: `prompt-${Number(item.contentId.slice(-12))}`,
              })),
            },
          };
        }
        return { status: 404, body: { message: `Unexpected ${request.path}` } };
      },
      close: async () => undefined,
    };
    return { session, paths };
  }

  it.each([0, 503])("treats a Code start POST with status %i as unconfirmed", async (status) => {
    const base = longThreadHost(() => 0, true).session;
    const session: OpenedLocalControlSession = {
      ...base,
      send: async (request) => {
        if (request.path === "/api/code/evidence") return { status: 200, body: turn(1).prompt };
        if (request.path === "/api/code/commands") {
          return { status, body: { message: "Octant stopped answering." } };
        }
        return base.send(request);
      },
    };
    expect(await agentThreadPort(session, "code", threadId).send("Fix it")).toEqual({
      kind: "refused",
      category: "unconfirmed",
      message: "Octant stopped answering. The turn may have started.",
    });
  });

  it("passes prepared file mentions into a Code provider turn", async () => {
    const base = longThreadHost(() => 0, true).session;
    const mentionId = "71000000-0000-4000-8000-000000000002";
    const commands: LocalControlRequest[] = [];
    const session: OpenedLocalControlSession = {
      ...base,
      send: async (request) => {
        if (request.path === "/api/code/evidence") {
          return {
            status: 200,
            body: {
              contentId: "72000000-0000-4000-8000-000000000001",
              digest: "d".repeat(64),
              byteLength: 13,
            },
          };
        }
        if (request.path === "/api/code/commands") {
          commands.push(request);
          return { status: 200, body: {} };
        }
        return base.send(request);
      },
    };

    const result = await agentThreadPort(session, "code", threadId).send("Fix @mentions", {
      threadMentionIds: [mentionId],
    });

    expect(result).toEqual({ kind: "sent" });
    expect(commands[0]?.body).toMatchObject({ threadMentionIds: [mentionId] });
  });

  it("carries a failed provider's host message to the transcript without inventing a reply", async () => {
    const base = longThreadHost(() => 1, true).session;
    const session = {
      ...base,
      send: async (request: LocalControlRequest) =>
        request.path.includes("/conversation/window")
          ? {
              status: 200,
              body: {
                version: 1,
                threadId,
                turns: [
                  {
                    ...turn(1),
                    status: "failed",
                    failure: {
                      category: "failed",
                      message: "Provider authentication was refused (401).",
                    },
                  },
                ],
                hasEarlier: false,
                hasLater: false,
              },
            }
          : base.send(request),
    };
    const snapshot = await agentThreadPort(session, "code", threadId).read();
    expect(snapshot?.turns[0]).toMatchObject({
      reply: "",
      failure: "Provider authentication was refused (401).",
    });
    expect(transcriptFrom(snapshot, null)[1]).toMatchObject({
      kind: "lead",
      failure: "Provider authentication was refused (401).",
    });
  });

  const expectedPrompts = (total: number) =>
    Array.from(
      { length: CHECKOUT_THREAD_TURNS },
      (_, index) => `prompt-${total - CHECKOUT_THREAD_TURNS + index + 1}`,
    );

  function interruptHost(
    reply: (request: LocalControlRequest) => unknown,
    running = true,
  ): OpenedLocalControlSession {
    const base = longThreadHost(() => 0, true).session;
    return {
      ...base,
      send: async (request) => {
        if (request.path.includes("/conversation/window")) {
          return {
            status: 200,
            body: {
              version: 1,
              threadId,
              turns: running ? [{ ...turn(1), status: "incomplete" }] : [],
              hasEarlier: false,
              hasLater: false,
            },
          };
        }
        if (request.path === "/api/code/commands") {
          return { status: 200, body: reply(request) };
        }
        return base.send(request);
      },
    };
  }

  it("stops a running turn without replaying its start or an earlier stop", async () => {
    const commands: unknown[] = [];
    const session = interruptHost((request) => {
      const command = request.body as { operationId: string };
      commands.push(request.body);
      // The host replays an operation's original result when its ID is reused.
      return {
        kind: "provider-turn-state",
        operationId: command.operationId,
        state: command.operationId === turn(1).operationId ? "running" : "interrupted",
      };
    });
    const port = agentThreadPort(session, "code", threadId);
    await expect(port.interrupt()).resolves.toEqual({ kind: "interrupted" });
    await expect(port.interrupt()).resolves.toEqual({ kind: "interrupted" });
    expect(commands).toHaveLength(2);
    expect(commands[0]).toMatchObject({
      kind: "cancel-provider-turn",
      threadId,
      checkoutId: ids.checkout,
      operationId: expect.not.stringMatching(turn(1).operationId),
    });
    expect(commands[0]).not.toEqual(commands[1]);
  });

  it.each([
    { kind: "provider-turn-state", state: "running" },
    {
      kind: "provider-turn-state",
      state: "failed",
      failure: { category: "unavailable", message: "The checkout is unavailable." },
    },
    { kind: "operation-accepted" },
    {
      kind: "operation-failed",
      failure: { category: "unavailable", message: "The checkout is unavailable." },
    },
  ])("does not report a stopped turn when the host replies $kind $state", async (result) => {
    const session = interruptHost((request) => ({
      ...result,
      operationId: (request.body as { operationId: string }).operationId,
    }));
    await expect(agentThreadPort(session, "code", threadId).interrupt()).resolves.toMatchObject({
      kind: "refused",
    });
  });

  it("reports nothing running when the turn finishes before its stop arrives", async () => {
    const session = interruptHost((request) => ({
      kind: "provider-turn-state",
      operationId: (request.body as { operationId: string }).operationId,
      state: "failed",
    }));
    await expect(agentThreadPort(session, "code", threadId).interrupt()).resolves.toEqual({
      kind: "nothing-running",
    });
  });

  it("does not report another operation's interruption as this stop", async () => {
    const session = interruptHost(() => ({
      kind: "provider-turn-state",
      state: "interrupted",
      operationId: turn(1).operationId,
    }));
    await expect(agentThreadPort(session, "code", threadId).interrupt()).resolves.toMatchObject({
      kind: "refused",
    });
  });

  it("does not send a stop when the conversation has no running turn", async () => {
    const session = interruptHost(() => {
      throw new Error("No cancellation should be sent.");
    }, false);
    await expect(agentThreadPort(session, "code", threadId).interrupt()).resolves.toEqual({
      kind: "nothing-running",
    });
  });

  it("shows the newest turns of a thread longer than one page and says earlier ones exist", async () => {
    const fake = longThreadHost(() => 130, true);

    const snapshot = await agentThreadPort(fake.session, "code", threadId).read();

    expect(snapshot?.turns.map((entry) => entry.prompt)).toEqual(expectedPrompts(130));
    expect(snapshot?.hasEarlier).toBe(true);
    expect(statusLineFrom(snapshot, undefined)).toBe(
      `loopback-model · newest ${CHECKOUT_THREAD_TURNS} turns`,
    );
    expect(fake.paths).toContain(
      `/api/code/threads/${threadId}/conversation/window?limit=${CHECKOUT_THREAD_TURNS}`,
    );
    expect(fake.paths.some((path) => path.includes("/conversation?"))).toBe(false);
  });

  it("shows the tail of the forward read on a host without the window read", async () => {
    // Three forward pages, the last holding exactly the shown tail.
    let total = 250;
    const fake = longThreadHost(() => total, false);
    const port = agentThreadPort(fake.session, "code", threadId);

    const first = await port.read();
    expect(first?.turns.map((entry) => entry.prompt)).toEqual(expectedPrompts(250));
    expect(first?.hasEarlier).toBe(true);

    // A new turn lands; the next read starts where the shown tail began and
    // never asks for the window again.
    total = 251;
    fake.paths.length = 0;
    const second = await port.read();
    expect(second?.turns.map((entry) => entry.prompt)).toEqual(expectedPrompts(251));
    expect(fake.paths.some((path) => path.includes("/window"))).toBe(false);
    expect(fake.paths.some((path) => path.includes("afterCursor=0&"))).toBe(false);
  });

  it("shows nothing rather than an older run when the forward walk stops at its page bound", async () => {
    // One hundred forward pages of 100 turns stop short of the newest 50.
    const fake = longThreadHost(() => 10_050, false);
    const port = agentThreadPort(fake.session, "code", threadId);

    await expect(port.read()).resolves.toBeUndefined();

    // The next read continues from where the cut-off walk got to.
    const next = await port.read();
    expect(next?.turns.map((entry) => entry.prompt)).toEqual(expectedPrompts(10_050));
    expect(next?.hasEarlier).toBe(true);
  });
});

describe("stopping a folder turn from the terminal", () => {
  const folderThread = "c0000000-0000-4000-8000-000000000001";
  const request = "a0000000-0000-4000-8000-000000000001";
  const turn = "b0000000-0000-4000-8000-000000000001";

  it("sends the turn id the host requires, and the host stops the running turn", async () => {
    const cancelled: unknown[] = [];
    const session: OpenedLocalControlSession = {
      kind: "opened",
      windowId: "11111111-1111-4111-8111-111111111111",
      send: async (call) => {
        if (call.path === `/api/work/turns/transcript/${folderThread}`) {
          return {
            status: 200,
            body: {
              threadId: folderThread,
              turns: [
                {
                  requestId: request,
                  threadId: folderThread,
                  turnId: turn,
                  projectId: ids.project,
                  authority: {
                    hostId: "local",
                    projectId: ids.project,
                    bindingRevisionId: ids.binding,
                    workingDirectory: ".",
                    confinementPosture: "project-root-confined",
                    providerInstanceId: ids.provider,
                    modelId: "loopback-model",
                  },
                  status: "running",
                  prompt: "Open the fixture",
                  transcript: [{ role: "user", text: "Open the fixture" }],
                  capabilities: FOLDER_TURN_CAPABILITIES,
                  version: 1,
                  acceptedAt: now,
                  updatedAt: now,
                },
              ],
            },
          };
        }
        if (call.path === "/api/work/turns/cancel") {
          // The host decodes the command strictly; a command it cannot decode
          // is refused as an unavailable service.
          try {
            cancelled.push(decodeCancelFolderTurnCommand(call.body));
          } catch {
            return { status: 503, body: { message: "Octant Work turn service is unavailable." } };
          }
          return { status: 200, body: { kind: "turn-cancelled" } };
        }
        return { status: 404, body: { message: `Unexpected ${call.path}` } };
      },
      close: async () => undefined,
    };

    const outcome = await agentThreadPort(session, "work", folderThread).interrupt();

    expect(outcome).toEqual({ kind: "interrupted" });
    expect(cancelled).toEqual([
      {
        kind: THREAD_COMMAND.folder.cancelTurn,
        requestId: request,
        threadId: folderThread,
        turnId: turn,
      },
    ]);
  });
});

describe("coding provider selection from the terminal", () => {
  it("starts Code on a native provider through the same host create command", async () => {
    const fake = host("current-session");
    const session = {
      ...fake.session,
      send: async (request: LocalControlRequest) => {
        if (request.path === "/api/providers/bootstrap")
          return {
            status: 200,
            body: {
              ...providers,
              instances: [
                {
                  ...providers.instances[0],
                  driverKind: "codex",
                  displayName: "Codex",
                  configuration: { kind: "codex-cli", binaryPath: "codex" },
                },
              ],
            },
          };
        return fake.session.send(request);
      },
    };
    const result = await createAgentThread(session, {
      mode: "code",
      title: "Fix",
      projectName: "Repo",
      model: "Codex/loopback-model",
    });
    expect(result.kind).toBe("created");
    expect(fake.created()).toBeDefined();
  });

  it("refuses noninteractive creation without a default even with one eligible model", async () => {
    const fake = host("current-session");
    const session = {
      ...fake.session,
      send: async (request: LocalControlRequest) =>
        request.path === "/api/code/bootstrap"
          ? {
              status: 200,
              body: {
                settings: {
                  defaultExecutionPolicy: "approval-gated",
                  defaultPermissionPersistence: "current-session",
                  version: 0,
                  updatedAt: now,
                },
                threads: [],
                checkouts: [],
              },
            }
          : fake.session.send(request),
    };
    expect(
      await createAgentThread(session, { mode: "code", title: "No default", projectName: "Repo" }),
    ).toMatchObject({ kind: "refused" });
    expect(fake.created()).toBeUndefined();
  });

  it("reads the host's Code settings when no model is named, and the bootstrap on a host that answers 404", async () => {
    const settings = {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      defaultModel: { providerInstanceId: ids.provider, modelId: "loopback-model" },
      version: 0,
      updatedAt: now,
    };
    for (const hasRoute of [true, false]) {
      const fake = host("current-session");
      const reads: string[] = [];
      const session = {
        ...fake.session,
        send: async (request: LocalControlRequest) => {
          reads.push(request.path);
          if (hasRoute && request.path === "/api/code/settings")
            return { status: 200, body: settings };
          return fake.session.send(request);
        },
      };

      const result = await createAgentThread(session, {
        mode: "code",
        title: "Default model",
        projectName: "Repo",
      });

      expect(result.kind).toBe("created");
      expect(reads).toContain("/api/code/settings");
      expect(reads.includes("/api/code/bootstrap")).toBe(!hasRoute);
    }
  });

  it("lists a Project's threads from Code navigation, not the bootstrap", async () => {
    const fake = host("current-session");
    const reads: string[] = [];
    const session = {
      ...fake.session,
      send: async (request: LocalControlRequest) => {
        reads.push(request.path);
        if (request.path === "/api/code/navigation")
          return { status: 200, body: { threads: [], activity: [], runtime: [] } };
        return fake.session.send(request);
      },
    };

    await attachAgentThread(session, { mode: "code", projectName: "Repo" });

    expect(reads).toContain("/api/code/navigation");
    expect(reads).not.toContain("/api/code/bootstrap");
  });

  it("uses the host Code default before offering an interactive model choice", async () => {
    const fake = host("current-session");
    let picked = false;
    const session = {
      ...fake.session,
      send: async (request: LocalControlRequest) => {
        if (request.path === "/api/code/bootstrap")
          return {
            status: 200,
            body: {
              settings: {
                defaultExecutionPolicy: "approval-gated",
                defaultPermissionPersistence: "current-session",
                defaultModel: { providerInstanceId: ids.provider, modelId: "loopback-model" },
                version: 0,
                updatedAt: now,
              },
              threads: [],
              checkouts: [],
            },
          };
        return fake.session.send(request);
      },
    };
    expect(
      await createAgentThread(session, {
        mode: "code",
        title: "Default model",
        projectName: "Repo",
        chooseModel: async () => {
          picked = true;
          return undefined;
        },
      }),
    ).toMatchObject({ kind: "created" });
    expect(picked).toBe(false);
  });

  it.each(["code", "work"] as const)(
    "changes a %s model through its versioned command and preserves refusals",
    async (mode) => {
      const seen: LocalControlRequest[] = [];
      let refuse = false;
      const session: OpenedLocalControlSession = {
        kind: "opened",
        windowId: "window",
        close: async () => undefined,
        send: async (request) => {
          seen.push(request);
          return refuse
            ? { status: 409, body: { message: "A turn is running." } }
            : {
                status: 200,
                body: {
                  kind: "thread-updated",
                  thread: {
                    id: ids.project,
                    providerInstanceId: ids.provider,
                    modelId: "new-model",
                  },
                },
              };
        },
      };
      const thread = { id: ids.project, version: 3, mode };
      const choice = { instanceId: ids.provider, modelId: "new-model" };
      expect(await changeAgentThreadModel(session, thread, choice)).toEqual({ kind: "changed" });
      expect(seen[0]).toMatchObject({
        path: mode === "code" ? "/api/code/commands" : "/api/work/threads/commands",
        body: { kind: THREAD_COMMAND_BY_ROUTE[mode].changeProvider, expectedVersion: 3 },
      });
      refuse = true;
      expect(await changeAgentThreadModel(session, thread, choice)).toEqual({
        kind: "refused",
        category: "failed",
        message: "A turn is running.",
      });
    },
  );

  it("preserves secret: true when reading a waiting Chat question", () => {
    const baseView = (secret?: true) =>
      ({
        turns: [
          {
            attempts: [
              {
                outcome: "waiting",
                pendingQuestion: {
                  requestId: "req-1",
                  prompt: secret === true ? "Paste API key" : "Continue?",
                  options: [],
                  ...(secret === true ? { secret: true } : {}),
                },
              },
            ],
          },
        ],
      }) as never;

    expect(pendingQuestionOf(baseView(true))).toEqual({
      id: "req-1",
      prompt: "Paste API key",
      options: [],
      secret: true,
    });
    expect(pendingQuestionOf(baseView())).toEqual({
      id: "req-1",
      prompt: "Continue?",
      options: [],
    });
  });
});
