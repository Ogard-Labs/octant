import { generateKeyPairSync, randomBytes } from "node:crypto";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_MCP_ERROR_CATEGORIES,
  AGENT_THREAD_SUMMARY_STATUSES,
  decodeAgentConnectionFile,
  decodeAgentMutationReceipt,
  type AgentMutationReceipt,
} from "@octant/contracts";
import * as agentHost from "./agentHost";
import * as agentThreads from "./agentThread";
import { runAgentMcpBridge } from "./agentAccessBridge";
import {
  AGENT_MCP_TOOLS,
  agentToolList,
  callAgentTool,
  formatAgentToolResponse,
  runAgentMcpServer,
  type AgentMutationReceiptPort,
  type AgentToolPolicy,
} from "./agentMcpServer";
import type { LocalControlRequest, OpenedLocalControlSession } from "./localControl";

const now = "2026-11-11T09:00:00.000Z";
const projectId = "20000000-0000-4000-8000-000000000001";
const threadId = "60000000-0000-4000-8000-000000000001";
const repo = realpathSync(mkdtempSync(join(tmpdir(), "octant-mcp-repo-")));
mkdirSync(join(repo, "src"));
const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), "octant-mcp-elsewhere-")));

function codeProject(): unknown {
  return {
    id: projectId,
    name: "Repo",
    type: "code",
    lifecycle: "active",
    pinned: false,
    rank: "1/2",
    version: 1,
    createdAt: now,
    updatedAt: now,
    binding: { canonicalRoot: repo },
    bindingRevisionId: "30000000-0000-4000-8000-000000000001",
    codeAccessPersistence: "current-session",
  };
}

type Turn = agentThreads.AgentThreadSnapshot["turns"][number];

/** A thread whose turns the test moves along; `send` adds the new one. */
function thread(mode: ThreadRoute, options: { readonly sendAnswers?: Promise<void> } = {}) {
  const turns: Turn[] = [];
  const sent: string[] = [];
  const port: agentThreads.AgentThreadPort = {
    mode,
    threadId,
    read: async () => ({
      id: threadId,
      mode,
      title: "Fix the flaky test",
      providerInstanceId: "provider",
      modelId: "model",
      version: 1,
      workItems: [],
      turns: [...turns],
    }),
    send: async (prompt, extras) => {
      sent.push(prompt);
      turns.push({
        id:
          mode === "chat"
            ? `turn-${turns.length + 1}`
            : (extras?.plannedTurnId ?? `turn-${turns.length + 1}`),
        ...(mode === "chat" && extras?.plannedTurnId !== undefined
          ? { submissionId: extras.plannedTurnId }
          : {}),
        at: now,
        prompt,
        reply: "",
        replyAt: now,
        outcome: "streaming",
      });
      await options.sendAnswers;
      return {
        kind: "sent",
        ...(extras?.plannedTurnId === undefined
          ? {}
          : { confirmedCorrelationId: extras.plannedTurnId }),
      };
    },
    interrupt: async () => ({ kind: "interrupted" }),
  };
  const finish = (reply: string) => {
    const last = turns.at(-1);
    if (last !== undefined) turns[turns.length - 1] = { ...last, reply, outcome: "completed" };
  };
  return { port, sent, finish };
}

/** A host session answering the routes the server reads beside the stubbed thread port. */
function host(
  options: {
    readonly projects?: ReadonlyArray<unknown>;
    readonly pending?: ReadonlyArray<unknown>;
    readonly harnessQuestions?: ReadonlyArray<unknown>;
    /** Rows the host lists only to a window that has the row's Project open, as for Code. */
    readonly projectScoped?: ReadonlyArray<{ readonly projectId: string; readonly row: unknown }>;
    /** The pending-requests read fails. */
    readonly pendingFails?: boolean;
    /** Answers to plain reads, by path. */
    readonly reads?: Readonly<Record<string, unknown>>;
  } = {},
) {
  const seen: LocalControlRequest[] = [];
  let opened = 0;
  let closed = 0;
  const session = (): OpenedLocalControlSession => {
    opened += 1;
    let boundProject: string | undefined;
    return {
      kind: "opened",
      windowId: `window-${opened}`,
      send: async (request) => {
        seen.push(request);
        if (request.path === "/api/projects/bootstrap") {
          return {
            status: 200,
            body: { active: options.projects ?? [], archived: [], availability: [], memory: [] },
          };
        }
        if (request.path === "/api/pending-requests") {
          if (options.pendingFails === true) return { status: 503, body: { message: "Busy" } };
          const scoped = (options.projectScoped ?? []).flatMap((entry) =>
            entry.projectId === boundProject ? [entry.row] : [],
          );
          return {
            status: 200,
            body: { requests: [...(options.pending ?? []), ...scoped], truncated: false },
          };
        }
        if (request.path === "/api/shell/bootstrap") {
          return { status: 200, body: { workspaceVersion: 1 } };
        }
        if (request.path === "/api/shell/commands") {
          const surface = (
            request.body as { operation?: { surface?: { kind?: string; projectId?: string } } }
          ).operation?.surface;
          if (surface?.kind === "project") boundProject = surface.projectId;
          return { status: 200, body: {} };
        }
        if (request.path === `/api/native-harness/sessions/${threadId}`) {
          return {
            status: 200,
            body: {
              view:
                options.harnessQuestions === undefined
                  ? null
                  : harnessView(options.harnessQuestions),
            },
          };
        }
        if (request.path === `/api/native-harness/sessions/${threadId}/questions`) {
          return { status: 200, body: {} };
        }
        if (request.path === "/api/desktop/project-binding-receipts") {
          return { status: 201, body: { receiptId: "receipt-1" } };
        }
        if (request.path === "/api/projects/commands") return { status: 200, body: {} };
        const read = options.reads?.[request.path];
        if (request.method === "GET" && read !== undefined) return { status: 200, body: read };
        if (request.path === "/api/code/commands") {
          const command = request.body as { providerInstanceId?: string; modelId?: string };
          return {
            status: 200,
            body: {
              kind: "thread-updated",
              thread: {
                id: threadId,
                providerInstanceId: command.providerInstanceId,
                modelId: command.modelId,
              },
            },
          };
        }
        return { status: 404, body: { message: `Unexpected ${request.method} ${request.path}` } };
      },
      close: async () => {
        closed += 1;
      },
    };
  };
  return {
    openSession: async () => session(),
    seen,
    opened: () => opened,
    closed: () => closed,
  };
}

function harnessView(questions: ReadonlyArray<unknown>): unknown {
  return {
    session: {
      id: "70000000-0000-4000-8000-000000000001",
      threadId,
      mode: "work",
      leadSlotId: "default",
      lead: {
        hostId: "00000000-0000-4000-8000-0000000000aa",
        providerInstanceId: "00000000-0000-4000-8000-000000000001",
        modelId: "frontier-large",
      },
      status: "running",
      turnsRun: 1,
      cutovers: 0,
      startedAt: now,
      updatedAt: now,
      version: 1,
    },
    routes: [],
    turns: [],
    reductions: [],
    interventions: [],
    activatedFollowUpIds: [],
    questions,
  };
}

/** Drives the server over its stdio framing, one request at a time. */
function serve(fake: ReturnType<typeof host>) {
  const input = new PassThrough();
  const lines: string[] = [];
  let buffered = "";
  const waiters: Array<() => void> = [];
  const stdout = {
    write: (chunk: string) => {
      buffered += chunk;
      for (let end = buffered.indexOf("\n"); end >= 0; end = buffered.indexOf("\n")) {
        lines.push(buffered.slice(0, end));
        buffered = buffered.slice(end + 1);
      }
      for (const wake of waiters.splice(0)) wake();
    },
  };
  const done = runAgentMcpServer({
    openSession: fake.openSession,
    input,
    stdout,
    stderr: { write: () => undefined },
    version: "test",
    pollIntervalMs: 1,
  });
  let nextId = 1;
  const request = async (method: string, params?: unknown): Promise<Record<string, unknown>> => {
    const id = nextId;
    nextId += 1;
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    for (;;) {
      const found = lines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .find((message) => message["id"] === id);
      if (found !== undefined) return found;
      await new Promise<void>((resolve) => waiters.push(resolve));
    }
  };
  const call = async (name: string, args: Record<string, unknown>) => {
    const answer = await request("tools/call", { name, arguments: args });
    const result = answer["result"] as {
      content: Array<{ text: string }>;
      isError?: boolean;
    };
    const text = result.content[0]?.text ?? "";
    return {
      isError: result.isError === true,
      text,
      value: (() => {
        try {
          return JSON.parse(text) as Record<string, unknown>;
        } catch {
          return undefined;
        }
      })(),
    };
  };
  const end = async () => {
    input.end();
    return await done;
  };
  return { request, call, end };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("octant agent mcp", () => {
  it("introduces itself and lists its tools over the stdio framing", async () => {
    const server = serve(host());
    const initialized = await server.request("initialize", { protocolVersion: "2025-06-18" });
    expect(initialized["result"]).toMatchObject({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "octant" },
    });
    const listed = await server.request("tools/list");
    const names = (listed["result"] as { tools: Array<{ name: string }> }).tools.map(
      (tool) => tool.name,
    );
    expect(names).toEqual(
      expect.arrayContaining(["start_work", "send_message", "read_thread", "answer_question"]),
    );
    expect((await server.request("resources/list"))["error"]).toMatchObject({ code: -32601 });
    expect(await server.end()).toBe(0);
  });

  it("starts work in the Project holding the folder and answers once the turn has started", async () => {
    const fake = host({ projects: [codeProject()] });
    const work = thread("code");
    const create = vi.spyOn(agentThreads, "createAgentThread").mockResolvedValue({
      kind: "created",
      threadId,
      mode: "code",
      projectName: "Repo",
    });
    vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue(work.port);
    const server = serve(fake);

    const started = await server.call("start_work", {
      prompt: "Fix the flaky test\nIt fails on CI only.",
      folder: join(repo, "src"),
    });

    expect(started.isError).toBe(false);
    expect(started.value).toMatchObject({
      threadId,
      mode: "code",
      project: "Repo",
      status: "running",
    });
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        mode: "auto",
        cwd: join(repo, "src"),
        title: "Fix the flaky test",
      }),
    );
    expect(work.sent).toEqual(["Fix the flaky test\nIt fails on CI only."]);
    await server.end();
    // Every call's window authority is revoked once the call has finished.
    expect(fake.closed()).toBe(fake.opened());
  });

  it("adds a folder as a Project only when the caller says the person asked to work there", async () => {
    const fake = host({ projects: [] });
    const create = vi.spyOn(agentThreads, "createAgentThread").mockResolvedValue({
      kind: "created",
      threadId,
      mode: "code",
      projectName: "Elsewhere",
    });
    vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue(thread("code").port);
    const server = serve(fake);

    const refused = await server.call("start_work", { prompt: "Fix it", folder: elsewhere });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("addProject: true");
    expect(create).not.toHaveBeenCalled();
    expect(fake.seen.some((request) => request.path.includes("project-binding"))).toBe(false);

    const added = await server.call("start_work", {
      prompt: "Fix it",
      folder: elsewhere,
      addProject: true,
    });
    expect(added.isError).toBe(false);
    expect(
      fake.seen.find((request) => request.path.includes("project-binding"))?.body,
    ).toMatchObject({ projectType: "code", path: elsewhere });
    expect(
      fake.seen.find((request) => request.path === "/api/projects/commands")?.body,
    ).toMatchObject({ kind: "create-code-project" });
    expect(create).toHaveBeenCalledTimes(1);
    await server.end();
  });

  it.each(["work", "code"])(
    "explains the missing Project for %s without a thread label",
    async (mode) => {
      const fake = host({ projects: [codeProject()] });
      const create = vi.spyOn(agentThreads, "createAgentThread");
      const server = serve(fake);
      const refused = await server.call("start_work", { prompt: "Fix it", mode });
      expect(refused.isError).toBe(true);
      expect(refused.text).toContain("Choose a Project by passing `folder` or `project`.");
      expect(create).not.toHaveBeenCalled();
      await server.end();
    },
  );

  it("never starts a thread at Full access, and says the person turns it on", async () => {
    const fake = host({ projects: [codeProject()] });
    const create = vi.spyOn(agentThreads, "createAgentThread");
    const server = serve(fake);

    const refused = await server.call("start_work", {
      prompt: "Fix it",
      folder: repo,
      access: "full-access",
    });

    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("only turned on by the person in Octant");
    expect(create).not.toHaveBeenCalled();
    expect(fake.opened()).toBe(0);
    await server.end();
  });

  it("starts a thread at Full access for a grant the person gave Full access, and refuses it for any other grant", async () => {
    const fake = host({ projects: [codeProject()] });
    const work = thread("code");
    const create = vi.spyOn(agentThreads, "createAgentThread").mockResolvedValue({
      kind: "created",
      threadId,
      mode: "code",
      projectName: "Repo",
    });
    vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue(work.port);
    const grant = (allowsFullAccess: boolean): AgentToolPolicy => ({
      tools: new Set(["start_work"]),
      projectAllowed: () => true,
      threadAllowed: () => true,
      defaultAccess: allowsFullAccess ? "full-access" : "auto",
      allowsFullAccess,
      beforeTurn: async () => ({ kind: "admitted", release: () => undefined }),
    });
    const ask = (allowsFullAccess: boolean) =>
      callAgentTool(
        "start_work",
        { prompt: "Fix it", folder: repo, access: "full-access" },
        {
          openSession: fake.openSession,
          signal: new AbortController().signal,
          pollIntervalMs: 1,
          policy: grant(allowsFullAccess),
        },
      );

    const refused = await ask(false);
    expect(refused.isError).toBe(true);
    expect(refused.value).toContain("grant does not include Full access");
    expect(create).not.toHaveBeenCalled();
    expect(fake.opened()).toBe(0);

    const started = await ask(true);
    expect(started.isError).toBeFalsy();
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      // A grant cannot remember a level on a Project, so the thread alone gets it.
      expect.objectContaining({ access: "full-access", fullAccessScope: "thread" }),
    );
    await started.keepOpenUntil;

    // Each grant's tool list offers only the levels it may name.
    const offered = (allowsFullAccess: boolean) =>
      JSON.stringify(
        agentToolList(grant(allowsFullAccess)).find((tool) => tool["name"] === "start_work"),
      );
    expect(offered(true)).toContain('"full-access"');
    expect(offered(false)).not.toContain('"full-access"');
  });

  it("answers the thread's question but lists its approval as the person's to answer in Octant", async () => {
    const fake = host({
      harnessQuestions: [
        {
          id: "80000000-0000-4000-8000-000000000001",
          prompt: "Which test runner?",
          options: ["vitest", "bun"],
          status: "pending",
          askedAt: now,
        },
      ],
      pending: [
        {
          mode: "work",
          kind: "lead-approval",
          projectId,
          threadId,
          threadTitle: "Fix the flaky test",
          requestedAt: now,
          text: "Run the full test suite",
        },
      ],
    });
    vi.spyOn(agentThreads, "openAgentThreadById").mockResolvedValue({
      kind: "opened",
      mode: "work",
      projectName: "Repo",
    });
    const work = thread("code");
    await work.port.send("Fix the flaky test");
    vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue(work.port);
    const server = serve(fake);

    const read = await server.call("read_thread", { threadId });
    expect(read.value).toMatchObject({
      status: "waiting-for-answer",
      questions: [
        {
          questionId: "80000000-0000-4000-8000-000000000001",
          prompt: "Which test runner?",
          options: ["vitest", "bun"],
        },
      ],
      waitingInOctant: [{ kind: "lead-approval", text: "Run the full test suite" }],
    });

    const waiting = await server.call("list_waiting", {});
    expect(waiting.value).toEqual({
      waiting: [
        {
          threadId,
          threadTitle: "Fix the flaky test",
          mode: "work",
          kind: "lead-approval",
          text: "Run the full test suite",
          waitingSince: now,
          answerableHere: false,
          openInOctant: `octant://work/thread/${threadId}`,
        },
      ],
    });

    const approval = await server.call("answer_question", {
      threadId,
      questionId: "approval-1",
      answer: "yes",
    });
    expect(approval.isError).toBe(true);
    expect(approval.text).toContain("answered by the person in Octant");
    expect(fake.seen.some((request) => request.path.endsWith("/approvals"))).toBe(false);

    const answered = await server.call("answer_question", {
      threadId,
      questionId: "80000000-0000-4000-8000-000000000001",
      answer: "vitest",
    });
    expect(answered.isError).toBe(false);
    expect(fake.seen.find((request) => request.path.endsWith("/questions"))?.body).toEqual({
      questionId: "80000000-0000-4000-8000-000000000001",
      answer: "vitest",
    });
    await server.end();
  });

  it("waits for the turn to end when asked and answers with the reply", async () => {
    const fake = host();
    vi.spyOn(agentThreads, "openAgentThreadById").mockResolvedValue({
      kind: "opened",
      mode: "code",
      projectName: "Repo",
    });
    const work = thread("code");
    const reads = work.port.read;
    let count = 0;
    vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue({
      ...work.port,
      read: async () => {
        count += 1;
        if (count === 6) work.finish("Fixed: the test now waits for the server.");
        return await reads();
      },
    });
    const server = serve(fake);

    const followed = await server.call("send_message", {
      threadId,
      prompt: "Now fix it",
      wait: true,
    });

    expect(followed.value).toMatchObject({
      status: "idle",
      turns: [{ outcome: "completed", reply: "Fixed: the test now waits for the server." }],
    });
    await server.end();
  });

  it("lets a tool-only client follow an already-running turn without sending a prompt", async () => {
    const fake = host();
    vi.spyOn(agentThreads, "openAgentThreadById").mockResolvedValue({
      kind: "opened",
      mode: "code",
    });
    const work = thread("code");
    await work.port.send("The existing turn");
    const send = vi.spyOn(work.port, "send");
    const read = work.port.read;
    let reads = 0;
    vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue({
      ...work.port,
      read: async () => {
        reads += 1;
        if (reads === 2) work.finish("Done");
        return await read();
      },
    });
    const server = serve(fake);
    const followed = await server.call("read_thread", { threadId, wait: true, timeoutSeconds: 2 });
    expect(followed.value).toMatchObject({
      status: "idle",
      turns: [{ outcome: "completed", reply: "Done" }],
    });
    expect(send).not.toHaveBeenCalled();
    await server.end();
  });

  it("keeps a Chat send's window open until the send answers, which is when its turn ends", async () => {
    const fake = host();
    const sendAnswers = Promise.withResolvers<void>();
    const chat = thread("chat", { sendAnswers: sendAnswers.promise });
    vi.spyOn(agentThreads, "createAgentThread").mockResolvedValue({
      kind: "created",
      threadId,
      mode: "chat",
    });
    vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue(chat.port);
    const server = serve(fake);

    const started = await server.call("start_work", { prompt: "What changed in Octant today?" });
    expect(started.value).toMatchObject({ mode: "chat", status: "running" });
    expect(fake.closed()).toBe(0);

    sendAnswers.resolve();
    await vi.waitFor(() => expect(fake.closed()).toBe(1));
    await server.end();
  });

  it.each([
    { stage: "initial poll", mode: "work", read: 2, wait: false },
    { stage: "immediate status", mode: "chat", read: 3, wait: false },
    { stage: "wait", mode: "work", read: 3, wait: true },
  ] as const)(
    "keeps the window through a pending $mode send when the $stage read throws",
    async ({ mode, read, wait }) => {
      const fake = host();
      const dispatch = Promise.withResolvers<void>();
      const target = thread(mode, { sendAnswers: dispatch.promise });
      vi.spyOn(agentThreads, "openAgentThreadById").mockResolvedValue({ kind: "opened", mode });
      let reads = 0;
      vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue({
        ...target.port,
        read: async () => {
          if (++reads === read) throw new Error("Invalid thread response");
          return target.port.read();
        },
      });
      const server = serve(fake);
      try {
        const result = await server.call("send_message", { threadId, prompt: "Draft it", wait });
        expect(result.isError).toBe(true);
        expect(result.text).toContain(`read_thread for ${threadId} before resending`);
        expect(target.sent).toEqual(["Draft it"]);
        expect(fake.closed()).toBe(0);
        dispatch.resolve();
        await vi.waitFor(() => expect(fake.closed()).toBe(1));
      } finally {
        dispatch.resolve();
        await server.end();
      }
    },
  );

  it("lists a Code approval that the host shows only to a window with its Project open", async () => {
    const checkoutThread = "60000000-0000-4000-8000-000000000009";
    const fake = host({
      projects: [codeProject()],
      projectScoped: [
        {
          projectId,
          row: {
            mode: "code",
            kind: "approval",
            projectId,
            threadId: checkoutThread,
            threadTitle: "Fix the flaky test",
            requestedAt: now,
            text: "Run bun test",
            answer: {
              threadId: checkoutThread,
              checkoutId: "40000000-0000-4000-8000-000000000001",
              approvalId: "90000000-0000-4000-8000-000000000001",
            },
          },
        },
      ],
    });
    const server = serve(fake);

    const waiting = await server.call("list_waiting", {});

    expect(waiting.value).toEqual({
      waiting: [
        {
          threadId: checkoutThread,
          threadTitle: "Fix the flaky test",
          mode: "code",
          kind: "approval",
          text: "Run bun test",
          waitingSince: now,
          answerableHere: false,
          openInOctant: `octant://code/thread/${checkoutThread}`,
        },
      ],
    });
    await server.end();
  });

  it("says what waits could not be read instead of reporting that nothing waits", async () => {
    const fake = host({ pendingFails: true });
    vi.spyOn(agentThreads, "openAgentThreadById").mockResolvedValue({
      kind: "opened",
      mode: "code",
      projectName: "Repo",
    });
    const work = thread("code");
    await work.port.send("Fix the flaky test");
    work.finish("Waiting on an approval.");
    vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue(work.port);
    const server = serve(fake);

    const read = await server.call("read_thread", { threadId });

    expect(read.value?.["waitingIncomplete"]).toContain("could not list everything");
    expect((await server.call("list_waiting", {})).isError).toBe(true);
    await server.end();
  });
});

describe("octant agent mcp managing a thread", () => {
  const managing = (allowed: (id: string) => boolean): AgentToolPolicy => ({
    tools: new Set(["archive_thread", "set_thread_model"]),
    projectAllowed: () => true,
    threadAllowed: allowed,
    defaultAccess: "ask-first",
    allowsFullAccess: false,
    beforeTurn: async () => ({ kind: "admitted", release: () => undefined }),
  });
  const call = (
    fake: ReturnType<typeof host>,
    tool: string,
    args: Record<string, unknown>,
    policy: AgentToolPolicy | undefined,
  ) =>
    callAgentTool(tool, args, {
      openSession: fake.openSession,
      signal: new AbortController().signal,
      pollIntervalMs: 1,
      ...(policy === undefined ? {} : { policy }),
    });
  const commands = (fake: ReturnType<typeof host>) =>
    fake.seen.filter((request) => request.path === "/api/code/commands");

  it("archive_thread archives only the grant's own threads", async () => {
    const fake = host();
    vi.spyOn(agentThreads, "openAgentThreadById").mockResolvedValue({
      kind: "opened",
      mode: "code",
    });
    vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue(thread("code").port);
    const policy = managing((id) => id === threadId);

    const stranger = await call(fake, "archive_thread", { threadId: "someone-elses" }, policy);
    expect(stranger.isError).toBe(true);
    expect(stranger.value).toContain("not in this agent's grant");
    expect(commands(fake)).toEqual([]);

    const own = await call(fake, "archive_thread", { threadId }, policy);
    expect(own.isError).toBe(false);
    expect(own.value).toMatchObject({ threadId, archived: true });
    expect(commands(fake).map((request) => request.body)).toEqual([
      {
        kind: THREAD_COMMAND.checkout.changeLifecycle,
        threadId,
        expectedVersion: 1,
        lifecycle: "archived",
      },
    ]);
  });

  const checkoutThreadView = (lifecycle: "active" | "archived") => ({
    thread: {
      id: threadId,
      projectId,
      bindingRevisionId: "30000000-0000-4000-8000-000000000001",
      repositoryId: `repo_${"a".repeat(64)}`,
      checkoutId: "40000000-0000-4000-8000-000000000001",
      title: "Put away",
      lifecycle,
      providerInstanceId: "50000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget: {
        branchIntent: "put-away",
        remoteName: "origin",
        proposedBaseRepository: "acme/app",
        proposedBaseBranch: "main",
        outcomeKind: "local-implementation",
        confirmedAt: now,
      },
      version: 3,
      createdAt: now,
      updatedAt: now,
    },
    checkout: {
      id: "40000000-0000-4000-8000-000000000001",
      repositoryId: `repo_${"a".repeat(64)}`,
      kind: "existing-worktree",
      availability: "available",
      head: { kind: "branch", name: "main", oid: "b".repeat(40) },
      observedAt: now,
    },
    lastSequence: 1,
  });

  it("restore_thread puts back an archived thread the archive tick reaches, and nothing else", async () => {
    const fake = host({
      reads: { [`/api/code/threads/${threadId}`]: checkoutThreadView("archived") },
    });
    const policy = managing((id) => id === threadId);

    const stranger = await call(fake, "restore_thread", { threadId: "someone-elses" }, policy);
    expect(stranger.isError).toBe(true);
    expect(stranger.value).toContain("not in this agent's grant");
    const unticked = await call(
      fake,
      "restore_thread",
      { threadId },
      { ...policy, tools: new Set(["read_thread"]) },
    );
    expect(unticked.value).toContain("grant does not include archive_thread");
    expect(commands(fake)).toEqual([]);

    const own = await call(fake, "restore_thread", { threadId }, policy);
    expect(own.isError).toBe(false);
    expect(own.value).toMatchObject({ threadId, restored: true });
    // The lifecycle command Archive sends, with `active`, at the version read.
    expect(commands(fake).map((request) => request.body)).toEqual([
      {
        kind: THREAD_COMMAND.checkout.changeLifecycle,
        threadId,
        expectedVersion: 3,
        lifecycle: "active",
      },
    ]);

    const active = host({
      reads: { [`/api/code/threads/${threadId}`]: checkoutThreadView("active") },
    });
    const notArchived = await call(active, "restore_thread", { threadId }, policy);
    expect(notArchived.isError).toBe(true);
    expect(notArchived.value).toContain("not archived");
    expect(commands(active)).toEqual([]);

    // A thread no mode answers for is named as missing; no command is sent.
    const missing = host();
    const gone = await call(missing, "restore_thread", { threadId }, policy);
    expect(gone.value).toContain(`No thread ${threadId}`);
    expect(missing.seen.map((request) => request.path)).toEqual([
      `/api/code/threads/${threadId}`,
      `/api/work/threads/${threadId}`,
      `/api/chat/threads/${threadId}`,
    ]);
  });

  it("set_thread_model sets the model for the thread's next turn", async () => {
    const fake = host();
    vi.spyOn(agentThreads, "openAgentThreadById").mockResolvedValue({
      kind: "opened",
      mode: "code",
    });
    vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue(thread("code").port);
    vi.spyOn(agentHost, "listAgentModels").mockResolvedValue([
      {
        instanceId: "instance-b",
        endpoint: "Endpoint",
        modelId: "model-b",
        displayName: "Model B",
        contextLimit: undefined,
      },
    ]);
    const policy = managing(() => true);

    const unknown = await call(fake, "set_thread_model", { threadId, model: "nope" }, policy);
    expect(unknown.isError).toBe(true);
    expect(unknown.value).toContain("Endpoint/model-b");
    expect(commands(fake)).toEqual([]);

    const changed = await call(fake, "set_thread_model", { threadId, model: "model-b" }, policy);
    expect(changed.isError).toBe(false);
    expect(changed.value).toMatchObject({ threadId, model: "Endpoint/model-b" });
    expect(commands(fake).map((request) => request.body)).toEqual([
      {
        kind: THREAD_COMMAND.checkout.changeProvider,
        threadId,
        expectedVersion: 1,
        providerInstanceId: "instance-b",
        modelId: "model-b",
      },
    ]);
  });

  it("lists archive_thread, restore_thread and set_thread_model when the grant allows them, and not otherwise", async () => {
    const names = (policy: AgentToolPolicy | undefined) =>
      agentToolList(policy).map((tool) => tool["name"]);
    expect(names(managing(() => true))).toEqual([
      "archive_thread",
      "restore_thread",
      "set_thread_model",
    ]);
    expect(names({ ...managing(() => true), tools: new Set(["read_thread"]) })).toEqual([
      "read_thread",
    ]);
    const refused = await call(
      host(),
      "archive_thread",
      { threadId },
      { ...managing(() => true), tools: new Set(["read_thread"]) },
    );
    expect(refused.value).toContain("grant does not include archive_thread");

    const server = serve(host());
    const listed = await server.request("tools/list");
    expect(
      (listed["result"] as { tools: Array<{ name: string }> }).tools.map((tool) => tool.name),
    ).toEqual(expect.arrayContaining(["archive_thread", "restore_thread", "set_thread_model"]));
    await server.end();
  });
});

/** Validates a JSON value against the subset of JSON Schema used by `AGENT_MCP_TOOLS` outputSchemas. */
function assertMatchesOutputSchema(
  schema: Record<string, unknown>,
  value: unknown,
  path = "$",
): void {
  const type = schema["type"];
  if (type === "object") {
    expect(typeof value === "object" && value !== null && !Array.isArray(value), path).toBe(true);
    const obj = value as Record<string, unknown>;
    const required = (schema["required"] as ReadonlyArray<string> | undefined) ?? [];
    for (const key of required) {
      expect(key in obj, `${path}.${key} required`).toBe(true);
    }
    const properties =
      (schema["properties"] as Record<string, Record<string, unknown>> | undefined) ?? {};
    for (const [key, entry] of Object.entries(obj)) {
      if (schema["additionalProperties"] === false) {
        expect(key in properties, `${path}.${key} unexpected`).toBe(true);
      }
      const propSchema = properties[key];
      if (propSchema !== undefined) assertMatchesOutputSchema(propSchema, entry, `${path}.${key}`);
    }
    return;
  }
  if (type === "array") {
    expect(Array.isArray(value), path).toBe(true);
    const itemSchema = schema["items"] as Record<string, unknown> | undefined;
    if (itemSchema !== undefined) {
      for (const [idx, item] of (value as ReadonlyArray<unknown>).entries()) {
        assertMatchesOutputSchema(itemSchema, item, `${path}[${idx}]`);
      }
    }
    return;
  }
  if (type === "string") {
    expect(typeof value, path).toBe("string");
    const allowed = schema["enum"] as ReadonlyArray<unknown> | undefined;
    if (allowed !== undefined) expect(allowed, path).toContain(value);
    return;
  }
  if (type === "boolean") {
    expect(typeof value, path).toBe("boolean");
  }
}

describe("structured results, output schemas, grant schema narrowing, and list_threads paging", () => {
  it("advertises valid outputSchemas, keeps text and structured results aligned on success and errors, and omits unsupported options from grant schemas", async () => {
    // Every local tool advertises an object outputSchema.
    for (const tool of AGENT_MCP_TOOLS) {
      expect(tool["outputSchema"]).toMatchObject({ type: "object" });
    }

    // Local start_work keeps addProject; granted start_work omits addProject and addedProject and narrows enums.
    const localStart = agentToolList().find((tool) => tool["name"] === "start_work");
    expect(
      Object.keys(
        (localStart?.["inputSchema"] as { properties: Record<string, unknown> }).properties,
      ),
    ).toContain("addProject");
    const grantPolicy: AgentToolPolicy = {
      tools: new Set(["start_work", "list_projects", "list_threads", "read_thread"]),
      projectAllowed: (id) => id === projectId,
      threadAllowed: () => true,
      callerId: "grant:11111111-1111-4111-8111-111111111111",
      modes: new Set(["code"]),
      allowedAccessLevels: ["plan", "ask-first"],
      defaultAccess: "ask-first",
      allowsFullAccess: false,
      beforeTurn: async () => ({ kind: "admitted", release: () => undefined }),
    };
    const grantedTools = agentToolList(grantPolicy);
    const grantedStart = grantedTools.find((tool) => tool["name"] === "start_work");
    const grantedInputProps = (
      grantedStart?.["inputSchema"] as {
        properties: Record<string, { enum?: ReadonlyArray<string> }>;
      }
    ).properties;
    const grantedOutputProps = (
      grantedStart?.["outputSchema"] as { properties: Record<string, unknown> }
    ).properties;
    expect("addProject" in grantedInputProps).toBe(false);
    expect("addedProject" in grantedOutputProps).toBe(false);
    expect(grantedInputProps["access"]?.enum).toEqual(["plan", "ask-first"]);
    expect(grantedInputProps["mode"]?.enum).toEqual(["auto", "code"]);

    // Verify stdio tools/call returns matching content[0].text and structuredContent conforming to outputSchema.
    const fake = host({ projects: [codeProject()] });
    const server = serve(fake);
    const listedResp = await server.request("tools/list");
    const toolsByName = new Map(
      (listedResp["result"] as { tools: Array<Record<string, unknown>> }).tools.map((tool) => [
        String(tool["name"]),
        tool,
      ]),
    );
    const projectsCall = await server.request("tools/call", {
      name: "list_projects",
      arguments: {},
    });
    const projectsResult = projectsCall["result"] as {
      content: Array<{ type: string; text: string }>;
      structuredContent: Record<string, unknown>;
      isError?: boolean;
    };
    expect(projectsResult.isError).toBeUndefined();
    expect(JSON.parse(projectsResult.content[0]?.text ?? "{}")).toEqual(
      projectsResult.structuredContent,
    );
    assertMatchesOutputSchema(
      toolsByName.get("list_projects")?.["outputSchema"] as Record<string, unknown>,
      projectsResult.structuredContent,
    );

    // Failures expose a stable error category and agree with readable text.
    const invalidCall = await server.request("tools/call", {
      name: "start_work",
      arguments: { prompt: "" },
    });
    const invalidResult = invalidCall["result"] as {
      content: Array<{ text: string }>;
      structuredContent: { error: { category: string; message: string } };
      isError?: boolean;
    };
    expect(invalidResult.isError).toBe(true);
    expect(AGENT_MCP_ERROR_CATEGORIES).toContain(invalidResult.structuredContent.error.category);
    expect(invalidResult.structuredContent.error.category).toBe("invalid-argument");
    expect(invalidResult.structuredContent.error.message).toBe(invalidResult.content[0]?.text);

    const forbiddenAnswer = await callAgentTool(
      "start_work",
      { prompt: "Run", folder: elsewhere, addProject: true },
      {
        openSession: fake.openSession,
        signal: new AbortController().signal,
        policy: grantPolicy,
      },
    );
    const formattedForbidden = formatAgentToolResponse(forbiddenAnswer) as {
      isError: boolean;
      content: Array<{ text: string }>;
      structuredContent: { error: { category: string; message: string } };
    };
    expect(formattedForbidden.isError).toBe(true);
    expect(formattedForbidden.structuredContent.error.category).toBe("forbidden");
    expect(formattedForbidden.structuredContent.error.message).toBe(
      formattedForbidden.content[0]?.text,
    );

    const rateLimitedAnswer = await callAgentTool(
      "start_work",
      { prompt: "Run", project: "Repo" },
      {
        openSession: fake.openSession,
        signal: new AbortController().signal,
        policy: {
          ...grantPolicy,
          beforeTurn: async () => ({
            kind: "refused",
            message: "Turn limit reached.",
            category: "rate-limited",
          }),
        },
      },
    );
    expect(rateLimitedAnswer.isError).toBe(true);
    expect(rateLimitedAnswer.errorCategory).toBe("rate-limited");
    await server.end();
  });

  it("pages through over 100 threads over stdio with cursor binding and round-trips through the signed bridge", async () => {
    const total = 115;
    const chatThreads = Array.from({ length: total }, (_, index) => {
      const id = `70000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
      const minute = String(Math.floor(index / 5)).padStart(2, "0");
      return {
        id,
        title: `Thread ${index + 1}`,
        lifecycle: "active",
        providerInstanceId: "00000000-0000-4000-8000-000000000001",
        modelId: "model",
        version: 1,
        createdAt: `2026-11-11T09:${minute}:00.000Z`,
        updatedAt: `2026-11-11T09:${minute}:00.000Z`,
        lastSequence: index + 1,
        followUpOpen: false,
        executing: index === 0,
        ...(index === 1 ? { awaitingInput: true, awaitingKind: "approval" } : {}),
        ...(index === 2 ? { awaitingInput: true, awaitingKind: "user-input" } : {}),
      };
    });
    const fake = host({
      reads: {
        "/api/chat/navigation?reads=pages": { threads: chatThreads },
        "/api/code/navigation": { threads: [], activity: [], runtime: [] },
        "/api/work/threads/bootstrap": { threads: [], runtime: [] },
      },
    });
    const cursorKey = randomBytes(32);
    const seenIds: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const answer = await callAgentTool(
        "list_threads",
        { limit: 40, ...(cursor === undefined ? {} : { cursor }) },
        {
          openSession: fake.openSession,
          signal: new AbortController().signal,
          cursorKey,
          includeLocalDeepLinks: true,
        },
      );
      expect(answer.isError).toBe(false);
      const formatted = formatAgentToolResponse(answer) as {
        content: Array<{ text: string }>;
        structuredContent: {
          threads: Array<{ threadId: string; status: string; openInOctant?: string }>;
          nextCursor?: string;
        };
      };
      const listSchema = AGENT_MCP_TOOLS.find((tool) => tool["name"] === "list_threads")?.[
        "outputSchema"
      ] as Record<string, unknown>;
      assertMatchesOutputSchema(listSchema, formatted.structuredContent);
      expect(JSON.parse(formatted.content[0]?.text ?? "{}")).toEqual(formatted.structuredContent);
      for (const row of formatted.structuredContent.threads) {
        seenIds.push(row.threadId);
        expect(AGENT_THREAD_SUMMARY_STATUSES).toContain(row.status);
        expect(row.openInOctant).toBe(`octant://chat/thread/${row.threadId}`);
      }
      cursor = formatted.structuredContent.nextCursor;
      if (cursor === undefined) break;
    }
    expect(seenIds).toHaveLength(total);
    expect(new Set(seenIds).size).toBe(total);

    // Tampered cursor and cross-caller cursor are rejected with invalid-argument.
    const firstPage = await callAgentTool(
      "list_threads",
      { limit: 10 },
      {
        openSession: fake.openSession,
        signal: new AbortController().signal,
        cursorKey,
      },
    );
    const firstCursor = (firstPage.value as { nextCursor?: string }).nextCursor;
    expect(typeof firstCursor).toBe("string");
    const tampered = await callAgentTool(
      "list_threads",
      { limit: 10, cursor: `${firstCursor}tampered` },
      { openSession: fake.openSession, signal: new AbortController().signal, cursorKey },
    );
    expect(tampered.isError).toBe(true);
    expect(tampered.errorCategory).toBe("invalid-argument");

    // Signed bridge round trip forwards structuredContent and outputSchema intact.
    const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const connection = decodeAgentConnectionFile({
      version: 1,
      origin: "https://127.0.0.1:8443",
      hostId: "30000000-0000-4000-8000-000000000001",
      grantId: "64000000-0000-4000-8000-000000000001",
      fingerprint: "a".repeat(64),
      publicKey: pair.publicKey.export({ format: "pem", type: "spki" }).toString().trim(),
      privateKey: pair.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    });
    const input = new PassThrough();
    const responses: Array<Record<string, unknown>> = [];
    const bridgeDone = runAgentMcpBridge({
      connection,
      input,
      stdout: {
        write: (chunk) => {
          for (const line of chunk.split("\n")) {
            if (line.trim()) responses.push(JSON.parse(line) as Record<string, unknown>);
          }
        },
      },
      stderr: { write: () => undefined },
      fetch: async ({ body }) => {
        const rpcReq = JSON.parse(body) as {
          id: number;
          method: string;
          params?: { name?: string; arguments?: Record<string, unknown> };
        };
        if (rpcReq.method === "tools/list") {
          return {
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: rpcReq.id,
              result: { tools: AGENT_MCP_TOOLS },
            }),
          };
        }
        const answer = await callAgentTool(
          rpcReq.params?.name ?? "",
          rpcReq.params?.arguments ?? {},
          {
            openSession: fake.openSession,
            signal: new AbortController().signal,
            cursorKey,
            includeLocalDeepLinks: true,
          },
        );
        return {
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: rpcReq.id,
            result: formatAgentToolResponse(answer),
          }),
        };
      },
    });
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`);
    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "list_threads", arguments: { limit: 5 } },
      })}\n`,
    );
    input.end();
    expect(await bridgeDone).toBe(0);
    const listResp = responses.find((msg) => msg["id"] === 2)?.["result"] as {
      content: Array<{ text: string }>;
      structuredContent: { threads: ReadonlyArray<unknown>; nextCursor?: string };
    };
    expect(listResp.structuredContent.threads).toHaveLength(5);
    expect(typeof listResp.structuredContent.nextCursor).toBe("string");
    expect(JSON.parse(listResp.content[0]?.text ?? "{}")).toEqual(listResp.structuredContent);
  });

  it("fails list_threads cleanly when a mode summary transiently fails and resumes without skipping rows once it recovers", async () => {
    const workProjectId = "20000000-0000-4000-8000-000000000099";
    const workThreads = Array.from({ length: 4 }, (_, index) => ({
      id: `80000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      projectId: workProjectId,
      title: `Work ${index + 1}`,
      lifecycle: "active",
      providerInstanceId: "00000000-0000-4000-8000-000000000001",
      modelId: "model",
      version: 1,
      createdAt: `2026-11-11T09:0${index}:00.000Z`,
      updatedAt: `2026-11-11T09:0${index}:00.000Z`,
    }));
    const chatThreads = Array.from({ length: 4 }, (_, index) => ({
      id: `90000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      title: `Chat ${index + 1}`,
      lifecycle: "active",
      providerInstanceId: "00000000-0000-4000-8000-000000000001",
      modelId: "model",
      version: 1,
      createdAt: `2026-11-11T09:0${index}:30.000Z`,
      updatedAt: `2026-11-11T09:0${index}:30.000Z`,
      lastSequence: 1,
      followUpOpen: false,
      executing: false,
    }));
    let failWork = false;
    const openSession = async (): Promise<OpenedLocalControlSession> => ({
      kind: "opened",
      windowId: "window-transient",
      close: async () => undefined,
      send: async (request) => {
        if (request.path === "/api/projects/bootstrap") {
          return {
            status: 200,
            body: {
              active: [
                {
                  id: workProjectId,
                  name: "WorkProj",
                  type: "work",
                  lifecycle: "active",
                  pinned: false,
                  rank: "1/2",
                  version: 1,
                  createdAt: now,
                  updatedAt: now,
                  binding: { canonicalRoot: repo },
                  bindingRevisionId: "30000000-0000-4000-8000-000000000001",
                },
              ],
              archived: [],
              availability: [],
              memory: [],
            },
          };
        }
        if (request.path === "/api/code/navigation") {
          return { status: 200, body: { threads: [], activity: [], runtime: [] } };
        }
        if (request.path === "/api/work/threads/bootstrap") {
          if (failWork) return { status: 503, body: { message: "Work mode restarting" } };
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
    });
    const cursorKey = randomBytes(32);

    // Page 1 succeeds with 3 rows and a valid cursor.
    const page1 = await callAgentTool(
      "list_threads",
      { limit: 3 },
      { openSession, signal: new AbortController().signal, cursorKey },
    );
    expect(page1.isError).toBe(false);
    const page1Value = page1.value as {
      threads: ReadonlyArray<{ threadId: string }>;
      nextCursor?: string;
    };
    expect(page1Value.threads).toHaveLength(3);
    expect(typeof page1Value.nextCursor).toBe("string");

    // Page 2 encounters a transient failure on Work -> fails with categorized error, no partial page/cursor.
    failWork = true;
    const failedPage2 = await callAgentTool(
      "list_threads",
      { limit: 3, cursor: page1Value.nextCursor },
      { openSession, signal: new AbortController().signal, cursorKey },
    );
    expect(failedPage2.isError).toBe(true);
    expect(failedPage2.errorCategory).toBe("unavailable");
    const formattedFail = formatAgentToolResponse(failedPage2) as {
      isError: boolean;
      structuredContent: { error: { category: string; message: string } };
    };
    expect(formattedFail.structuredContent.error.category).toBe("unavailable");

    // Once Work recovers, retrying Page 2 with the same cursor traverses all remaining rows cleanly.
    failWork = false;
    const seen = page1Value.threads.map((row) => row.threadId);
    let cursor = page1Value.nextCursor;
    while (cursor !== undefined) {
      const next = await callAgentTool(
        "list_threads",
        { limit: 3, cursor },
        { openSession, signal: new AbortController().signal, cursorKey },
      );
      expect(next.isError).toBe(false);
      const val = next.value as {
        threads: ReadonlyArray<{ threadId: string }>;
        nextCursor?: string;
      };
      seen.push(...val.threads.map((row) => row.threadId));
      cursor = val.nextCursor;
    }
    expect(seen).toHaveLength(8);
    expect(new Set(seen).size).toBe(8);
  });

  it("uses typed refusal categories even when message text does not match English fallback heuristics", async () => {
    const cases: ReadonlyArray<{
      readonly category: (typeof AGENT_MCP_ERROR_CATEGORIES)[number];
      readonly message: string;
    }> = [
      { category: "forbidden", message: "Opaque code E-403" },
      { category: "not-found", message: "Opaque code E-404" },
      { category: "rate-limited", message: "Opaque code E-429" },
      { category: "unavailable", message: "Opaque code E-503" },
      { category: "unconfirmed", message: "Opaque code E-UNC" },
    ];

    for (const testCase of cases) {
      vi.spyOn(agentThreads, "openAgentThreadById").mockResolvedValueOnce({
        kind: "refused",
        category: testCase.category,
        message: testCase.message,
      });
      const answer = await callAgentTool(
        "read_thread",
        { threadId },
        { openSession: host().openSession, signal: new AbortController().signal },
      );
      expect(answer.isError).toBe(true);
      expect(answer.errorCategory).toBe(testCase.category);
      const formatted = formatAgentToolResponse(answer) as {
        structuredContent: { error: { category: string; message: string } };
      };
      expect(formatted.structuredContent.error).toEqual({
        category: testCase.category,
        message: testCase.message,
      });
    }

    // Legacy refusal without a typed category still falls back to message classification.
    vi.spyOn(agentThreads, "openAgentThreadById").mockResolvedValueOnce({
      kind: "refused",
      message: "That thread is not in this agent's grant.",
    });
    const fallback = await callAgentTool(
      "read_thread",
      { threadId },
      { openSession: host().openSession, signal: new AbortController().signal },
    );
    expect(fallback.isError).toBe(true);
    expect(fallback.errorCategory).toBe("forbidden");
  });

  it("advertises and validates idempotencyKey schemas, fails closed on older hosts, and round-trips retries through the signed bridge", async () => {
    expect(AGENT_MCP_ERROR_CATEGORIES).toContain("conflict");

    // 1. Both start_work and send_message advertise idempotencyKey with 8..128 ASCII non-whitespace pattern,
    //    both locally and under a grant (while grant start_work still omits addProject).
    const policy: AgentToolPolicy = {
      tools: new Set(["start_work", "send_message", "read_thread"]),
      projectAllowed: () => true,
      threadAllowed: () => true,
      modes: new Set(["code"]),
      allowedAccessLevels: ["plan", "ask-first"],
      defaultAccess: "ask-first",
      allowsFullAccess: false,
      beforeTurn: async () => ({ kind: "admitted", release: () => undefined }),
    };
    for (const tools of [AGENT_MCP_TOOLS, agentToolList(policy)]) {
      for (const toolName of ["start_work", "send_message"]) {
        const tool = tools.find((entry) => entry["name"] === toolName);
        const schema = tool?.["inputSchema"] as {
          properties: Record<string, Record<string, unknown>>;
        };
        expect(schema.properties["idempotencyKey"]).toEqual(
          expect.objectContaining({
            type: "string",
            minLength: 8,
            maxLength: 128,
            pattern: "^[!-~]{8,128}$",
          }),
        );
      }
    }

    // 2. Invalid idempotencyKey values are refused pre-flight with invalid-argument without opening a session.
    const fakeHost = host();
    for (const badKey of [
      "short",
      "has space123",
      "tab\t123456",
      "non-ascii-é12",
      "k".repeat(129),
    ]) {
      const bad = await callAgentTool(
        "send_message",
        { threadId, prompt: "hi", idempotencyKey: badKey },
        { openSession: fakeHost.openSession, signal: new AbortController().signal },
      );
      expect(bad.isError).toBe(true);
      expect(bad.errorCategory).toBe("invalid-argument");
    }
    expect(fakeHost.opened()).toBe(0);

    // 3. Local stdio fails closed (`unavailable`) when the host lacks /api/desktop/agent-access/mutation-receipts.
    const stubThread = thread("code");
    vi.spyOn(agentThreads, "openAgentThreadById").mockResolvedValue({
      kind: "opened",
      mode: "code",
      projectName: "Repo",
    });
    vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue(stubThread.port);
    const oldHost = await callAgentTool(
      "send_message",
      { threadId, prompt: "Continue", idempotencyKey: "valid-retry-key-1" },
      { openSession: fakeHost.openSession, signal: new AbortController().signal },
    );
    expect(oldHost.isError).toBe(true);
    expect(oldHost.errorCategory).toBe("unavailable");
    expect(stubThread.sent).toHaveLength(0);

    // 4. Signed bridge round trip replays accepted receipt and returns conflict on payload mismatch.
    const receipts = new Map<string, AgentMutationReceipt>();
    const inFlight = new Map<
      string,
      {
        readonly promise: Promise<AgentMutationReceipt | undefined>;
        readonly resolve: (receipt: AgentMutationReceipt | undefined) => void;
      }
    >();
    const inMemoryPort: AgentMutationReceiptPort = {
      claim: async (input) => {
        const k = `${input.toolName}:${input.keyDigest}`;
        const existing = receipts.get(k);
        if (existing !== undefined) {
          if (existing.payloadDigest !== input.payloadDigest) {
            return {
              kind: "refused",
              category: "conflict",
              refusalCode: "idempotency-key-conflict",
              message: "That idempotencyKey was already used with a different request payload.",
            };
          }
          return { kind: "existing", receipt: existing };
        }
        const rec = decodeAgentMutationReceipt({
          callerId: "grant:64000000-0000-4000-8000-000000000001",
          toolName: input.toolName,
          keyDigest: input.keyDigest,
          payloadDigest: input.payloadDigest,
          outcome: "pending",
          threadId: input.threadId,
          plannedTurnId: input.plannedTurnId,
          mode: input.mode,
          budgetRefunded: false,
          claimedAt: now,
          expiresAt: "2026-11-12T09:00:00.000Z",
          tombstoneExpiresAt: "2026-11-19T09:00:00.000Z",
        });
        receipts.set(k, rec);
        if (!inFlight.has(k)) {
          inFlight.set(k, Promise.withResolvers<AgentMutationReceipt | undefined>());
        }
        return { kind: "claimed", receipt: rec };
      },
      settle: async (input) => {
        const k = `${input.toolName}:${input.keyDigest}`;
        const existing = receipts.get(k);
        if (existing === undefined) return undefined;
        const settled = decodeAgentMutationReceipt({
          ...existing,
          outcome: input.outcome,
          ...(input.turnId === undefined ? {} : { turnId: input.turnId }),
          settledAt: now,
        });
        receipts.set(k, settled);
        const entry = inFlight.get(k);
        if (entry !== undefined) {
          inFlight.delete(k);
          entry.resolve(settled);
        }
        return settled;
      },
      resolvePending: async (input) => {
        const k = `${input.toolName}:${input.keyDigest}`;
        const entry = inFlight.get(k);
        if (entry !== undefined) {
          const settled = await entry.promise;
          if (settled !== undefined) return settled;
        }
        return receipts.get(k);
      },
      trackInFlight: async (toolName, keyDigest, work) => {
        const k = `${toolName}:${keyDigest}`;
        const entry = inFlight.get(k) ?? Promise.withResolvers<AgentMutationReceipt | undefined>();
        inFlight.set(k, entry);
        try {
          return await work();
        } finally {
          if (inFlight.get(k) === entry) {
            inFlight.delete(k);
            entry.resolve(receipts.get(k));
          }
        }
      },
    };

    const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const connection = decodeAgentConnectionFile({
      version: 1,
      origin: "https://127.0.0.1:8443",
      hostId: "30000000-0000-4000-8000-000000000001",
      grantId: "64000000-0000-4000-8000-000000000001",
      fingerprint: "a".repeat(64),
      publicKey: pair.publicKey.export({ format: "pem", type: "spki" }).toString().trim(),
      privateKey: pair.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    });
    const input = new PassThrough();
    const responses: Array<Record<string, unknown>> = [];
    const bridgeDone = runAgentMcpBridge({
      connection,
      input,
      stdout: {
        write: (chunk) => {
          for (const line of chunk.split("\n")) {
            if (line.trim()) responses.push(JSON.parse(line) as Record<string, unknown>);
          }
        },
      },
      stderr: { write: () => undefined },
      fetch: async ({ body }) => {
        const rpcReq = JSON.parse(body) as {
          id: number;
          params?: { name?: string; arguments?: Record<string, unknown> };
        };
        const answer = await callAgentTool(
          rpcReq.params?.name ?? "",
          rpcReq.params?.arguments ?? {},
          {
            openSession: fakeHost.openSession,
            signal: new AbortController().signal,
            policy,
            mutationReceipts: inMemoryPort,
            pollIntervalMs: 1,
          },
        );
        return {
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: rpcReq.id,
            result: formatAgentToolResponse(answer),
          }),
        };
      },
    });

    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "send_message",
          arguments: { threadId, prompt: "Run unit tests", idempotencyKey: "bridge-retry-01" },
        },
      })}\n`,
    );
    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "send_message",
          arguments: { threadId, prompt: "Run unit tests", idempotencyKey: "bridge-retry-01" },
        },
      })}\n`,
    );
    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "send_message",
          arguments: { threadId, prompt: "Different task", idempotencyKey: "bridge-retry-01" },
        },
      })}\n`,
    );
    input.end();
    expect(await bridgeDone).toBe(0);
    expect(stubThread.sent).toEqual(["Run unit tests"]);
    const resp2 = responses.find((msg) => msg["id"] === 2)?.["result"] as {
      isError?: boolean;
      structuredContent: { threadId?: string };
    };
    expect(resp2.isError).toBeUndefined();
    expect(resp2.structuredContent.threadId).toBe(threadId);
    const resp3 = responses.find((msg) => msg["id"] === 3)?.["result"] as {
      isError?: boolean;
      structuredContent: { error?: { category?: string } };
    };
    expect(resp3.isError).toBe(true);
    expect(resp3.structuredContent.error?.category).toBe("conflict");
  });

  it("targets the canonically resolved projectId when two Code Projects share the same display name", async () => {
    const repoA = realpathSync(mkdtempSync(join(tmpdir(), "octant-dup-repo-a-")));
    const repoB = realpathSync(mkdtempSync(join(tmpdir(), "octant-dup-repo-b-")));
    mkdirSync(join(repoB, "pkg"));
    const projectAId = "20000000-0000-4000-8000-000000000011";
    const projectBId = "20000000-0000-4000-8000-000000000022";
    const bindingA = "30000000-0000-4000-8000-000000000011";
    const bindingB = "30000000-0000-4000-8000-000000000022";
    const checkoutB = "40000000-0000-4000-8000-000000000022";
    const providerId = "50000000-0000-4000-8000-000000000001";
    const prepareProjectIds: string[] = [];
    const createdThreadProjectIds: string[] = [];
    let claimedProjectId: string | undefined;
    const codeThreads = new Map<
      string,
      { readonly id: string; readonly projectId: string; readonly turns: string[] }
    >();

    const openSession = async (): Promise<OpenedLocalControlSession> => ({
      kind: "opened",
      windowId: "11111111-1111-4111-8111-111111111111",
      close: async () => undefined,
      send: async (request) => {
        if (request.path === "/api/projects/bootstrap") {
          return {
            status: 200,
            body: {
              active: [
                {
                  id: projectAId,
                  name: "Repo",
                  type: "code",
                  lifecycle: "active",
                  pinned: false,
                  rank: "1/2",
                  version: 1,
                  createdAt: now,
                  updatedAt: now,
                  binding: { canonicalRoot: repoA },
                  bindingRevisionId: bindingA,
                  codeAccessPersistence: "current-session",
                },
                {
                  id: projectBId,
                  name: "Repo",
                  type: "code",
                  lifecycle: "active",
                  pinned: false,
                  rank: "3/4",
                  version: 1,
                  createdAt: now,
                  updatedAt: now,
                  binding: { canonicalRoot: repoB },
                  bindingRevisionId: bindingB,
                  codeAccessPersistence: "current-session",
                },
              ],
              archived: [],
              availability: [],
              memory: [],
            },
          };
        }
        if (request.path === "/api/providers/bootstrap") {
          return {
            status: 200,
            body: {
              instances: [
                {
                  id: providerId,
                  displayName: "OpenAI",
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
                  instanceId: providerId,
                  readiness: "ready",
                  processState: "running",
                  models: [
                    {
                      id: "model-a",
                      displayName: "Model A",
                      reasoning: "unavailable",
                      inputModalities: ["text"],
                      options: [],
                      source: "discovered",
                      verification: "verified",
                    },
                  ],
                  verifiedToolModelIds: ["model-a"],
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
            },
          };
        }
        if (request.path === "/api/code/settings") {
          return {
            status: 200,
            body: {
              defaultModel: { providerInstanceId: providerId, modelId: "model-a" },
              defaultExecutionPolicy: "approval-gated",
              defaultPermissionPersistence: "current-session",
              version: 1,
              updatedAt: now,
            },
          };
        }
        if (request.path === "/api/shell/bootstrap") {
          return { status: 200, body: { workspaceVersion: 1 } };
        }
        if (request.path === "/api/shell/commands") {
          return { status: 200, body: {} };
        }
        if (request.path === "/api/pending-requests") {
          return { status: 200, body: { requests: [], truncated: false } };
        }
        if (request.path === "/api/code/evidence" && request.method === "PUT") {
          return {
            status: 200,
            body: {
              contentId: "90000000-0000-4000-8000-000000000001",
              digest: "a".repeat(64),
              byteLength: 5,
            },
          };
        }
        if (request.path === "/api/code/evidence/batch") {
          return {
            status: 200,
            body: { threadId: (request.body as { threadId: string }).threadId, items: [] },
          };
        }
        const harnessMatch = /^\/api\/native-harness\/sessions\/([^/]+)$/.exec(request.path);
        if (request.method === "GET" && harnessMatch !== null) {
          return { status: 200, body: { view: null } };
        }
        const threadMatch = /^\/api\/code\/threads\/([^/]+)$/.exec(request.path);
        if (request.method === "GET" && threadMatch !== null) {
          const entry = codeThreads.get(threadMatch[1] ?? "");
          if (entry === undefined) return { status: 404, body: {} };
          return {
            status: 200,
            body: {
              thread: {
                id: entry.id,
                projectId: entry.projectId,
                bindingRevisionId: bindingB,
                repositoryId: `repo_${"a".repeat(64)}`,
                checkoutId: checkoutB,
                title: "Target second Repo",
                lifecycle: "active",
                providerInstanceId: providerId,
                modelId: "model-a",
                executionPolicy: "approval-gated",
                permissionPersistence: "current-session",
                deliveryTarget: {
                  branchIntent: "main",
                  remoteName: "origin",
                  proposedBaseRepository: "local/Repo",
                  proposedBaseBranch: "main",
                  outcomeKind: "local-implementation",
                  confirmedAt: now,
                },
                version: 1,
                createdAt: now,
                updatedAt: now,
              },
              checkout: {
                id: checkoutB,
                repositoryId: `repo_${"a".repeat(64)}`,
                kind: "existing-worktree",
                availability: "available",
                head: { kind: "branch", name: "main", oid: "b".repeat(40) },
                observedAt: now,
              },
              lastSequence: 1,
            },
          };
        }
        const windowMatch = /^\/api\/code\/threads\/([^/]+)\/conversation\/window/.exec(
          request.path,
        );
        if (request.method === "GET" && windowMatch !== null) {
          const entry = codeThreads.get(windowMatch[1] ?? "");
          return {
            status: 200,
            body: {
              version: 1,
              threadId: windowMatch[1] ?? "",
              turns: (entry?.turns ?? []).map((operationId) => ({
                operationId,
                providerInstanceId: providerId,
                modelId: "model-a",
                sessionId: "89000000-0000-4000-8000-000000000001",
                startedAt: now,
                updatedAt: now,
                status: "waiting",
                prompt: {
                  contentId: "90000000-0000-4000-8000-000000000001",
                  digest: "a".repeat(64),
                  byteLength: 5,
                },
                assistant: [],
              })),
              hasEarlier: false,
              hasLater: false,
            },
          };
        }
        if (request.path === "/api/code/commands") {
          const body = request.body as Record<string, unknown>;
          if (body["kind"] === "prepare-code-project-checkout") {
            prepareProjectIds.push(String(body["projectId"]));
            return {
              status: 200,
              body: {
                kind: "checkout-prepared",
                bindingRevisionId: bindingB,
                checkout: {
                  id: checkoutB,
                  repositoryId: `repo_${"a".repeat(64)}`,
                  kind: "existing-worktree",
                  availability: "available",
                  head: { kind: "branch", name: "main", oid: "b".repeat(40) },
                  observedAt: now,
                },
              },
            };
          }
          if (body["kind"] === THREAD_COMMAND.checkout.create) {
            const created = body["thread"] as { id: string; projectId: string };
            createdThreadProjectIds.push(created.projectId);
            codeThreads.set(created.id, {
              id: created.id,
              projectId: created.projectId,
              turns: [],
            });
            return { status: 200, body: { kind: "thread-created", thread: created } };
          }
          if (body["kind"] === "start-provider-turn") {
            const tid = String(body["threadId"]);
            const opId = String(body["operationId"]);
            codeThreads.get(tid)?.turns.push(opId);
            return { status: 200, body: { kind: "operation-accepted", operationId: opId } };
          }
        }
        return { status: 404, body: { message: `Unexpected ${request.method} ${request.path}` } };
      },
    });

    const receiptPort: AgentMutationReceiptPort = {
      claim: async (input) => {
        claimedProjectId = input.projectId;
        return {
          kind: "claimed",
          receipt: decodeAgentMutationReceipt({
            callerId: "local-cli",
            toolName: input.toolName,
            keyDigest: input.keyDigest,
            payloadDigest: input.payloadDigest,
            outcome: "pending",
            threadId: input.threadId,
            plannedTurnId: input.plannedTurnId,
            mode: input.mode,
            ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
            budgetRefunded: false,
            claimedAt: now,
            expiresAt: "2026-11-12T09:00:00.000Z",
            tombstoneExpiresAt: "2026-11-19T09:00:00.000Z",
          }),
        };
      },
      settle: async () => undefined,
      resolvePending: async () => undefined,
    };

    const answer = await callAgentTool(
      "start_work",
      {
        prompt: "Target second Repo",
        folder: join(repoB, "pkg"),
        idempotencyKey: "dup-repo-key-01",
      },
      {
        openSession,
        signal: new AbortController().signal,
        mutationReceipts: receiptPort,
        pollIntervalMs: 1,
      },
    );

    expect(answer.isError).toBe(false);
    expect(claimedProjectId).toBe(projectBId);
    expect(prepareProjectIds).toEqual([projectBId]);
    expect(createdThreadProjectIds).toEqual([projectBId]);
  });

  it("does not skip live running-thread scanning when peek returns a post-grace expired terminal receipt", async () => {
    const fakeHost = host();
    const stubThread = thread("code");
    vi.spyOn(agentThreads, "openAgentThreadById").mockResolvedValue({
      kind: "opened",
      mode: "code",
      projectName: "Repo",
    });
    vi.spyOn(agentThreads, "agentThreadPort").mockReturnValue(stubThread.port);

    let liveScanCalls = 0;
    let observedLiveRunning: ReadonlyArray<string> | undefined;
    const occupiedThreadId = "60000000-0000-4000-8000-000000000099";
    const expiredTerminalReceipt = decodeAgentMutationReceipt({
      callerId: "grant:64000000-0000-4000-8000-000000000001",
      toolName: "send_message",
      keyDigest: "a".repeat(64),
      payloadDigest: "b".repeat(64),
      outcome: "accepted",
      threadId,
      plannedTurnId: "11111111-1111-4111-8111-111111111111",
      turnId: "11111111-1111-4111-8111-111111111111",
      mode: "code",
      budgetRefunded: false,
      claimedAt: "2020-01-01T00:00:00.000Z",
      expiresAt: "2020-01-02T00:00:00.000Z",
      tombstoneExpiresAt: "2020-01-09T00:00:00.000Z",
      settledAt: "2020-01-01T00:00:01.000Z",
    });

    const policy: AgentToolPolicy = {
      tools: new Set(["send_message", "read_thread"]),
      projectAllowed: () => true,
      threadAllowed: () => true,
      defaultAccess: "ask-first",
      allowsFullAccess: false,
      beforeTurn: async () => ({ kind: "admitted", release: () => undefined }),
      admitMutationClaim: async (_session, runClaim) => {
        liveScanCalls += 1;
        return await runClaim([occupiedThreadId]);
      },
    };
    const receiptPort: AgentMutationReceiptPort = {
      peek: async () => expiredTerminalReceipt,
      claim: async (input) => {
        observedLiveRunning = input.liveRunningThreadIds;
        return {
          kind: "refused",
          category: "rate-limited",
          refusalCode: "running-turns-limit",
          message:
            "This agent already has the maximum number of running or starting turns; wait for one to end.",
        };
      },
      settle: async () => undefined,
      resolvePending: async () => undefined,
    };

    const answer = await callAgentTool(
      "send_message",
      { threadId, prompt: "Reuse expired key", idempotencyKey: "post-grace-key-01" },
      {
        openSession: fakeHost.openSession,
        signal: new AbortController().signal,
        policy,
        mutationReceipts: receiptPort,
        pollIntervalMs: 1,
      },
    );

    expect(liveScanCalls).toBe(1);
    expect(observedLiveRunning).toEqual([occupiedThreadId]);
    expect(answer.isError).toBe(true);
    expect(answer.errorCategory).toBe("rate-limited");
  });

  it("releases the beforeTurn admission hold when unkeyed start_work throws or refuses during thread creation", async () => {
    const fakeHost = host();
    let activeHolds = 0;
    const policy: AgentToolPolicy = {
      tools: new Set(["start_work", "read_thread"]),
      projectAllowed: () => true,
      threadAllowed: () => true,
      modes: new Set(["chat"]),
      defaultAccess: "ask-first",
      allowsFullAccess: false,
      beforeTurn: async () => {
        if (activeHolds >= 1) {
          return {
            kind: "refused",
            category: "rate-limited",
            message: "This agent already has 1 turns running or starting, its limit.",
          };
        }
        activeHolds += 1;
        let released = false;
        return {
          kind: "admitted",
          release: () => {
            if (released) return;
            released = true;
            activeHolds -= 1;
          },
        };
      },
    };

    const createSpy = vi
      .spyOn(agentThreads, "createAgentThread")
      .mockRejectedValueOnce(new Error("initial outside-content mark crashed"));

    await expect(
      callAgentTool(
        "start_work",
        { prompt: "Task 1" },
        {
          openSession: fakeHost.openSession,
          signal: new AbortController().signal,
          policy,
          pollIntervalMs: 1,
        },
      ),
    ).rejects.toThrow("initial outside-content mark crashed");
    expect(activeHolds).toBe(0);

    createSpy.mockResolvedValueOnce({
      kind: "refused",
      category: "unavailable",
      message: "Octant could not mark that thread for outside content; nothing was sent.",
    });
    const refusedAnswer = await callAgentTool(
      "start_work",
      { prompt: "Task 2" },
      {
        openSession: fakeHost.openSession,
        signal: new AbortController().signal,
        policy,
        pollIntervalMs: 1,
      },
    );
    expect(refusedAnswer.isError).toBe(true);
    expect(refusedAnswer.errorCategory).toBe("unavailable");
    expect(activeHolds).toBe(0);
  });
});
