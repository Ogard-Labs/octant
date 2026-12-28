import type { ThreadRoute } from "@octant/contracts/thread-route";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as agentHost from "./agentHost";
import * as agentThreads from "./agentThread";
import {
  agentToolList,
  callAgentTool,
  runAgentMcpServer,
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
    send: async (prompt) => {
      sent.push(prompt);
      turns.push({
        id: `turn-${turns.length + 1}`,
        at: now,
        prompt,
        reply: "",
        replyAt: now,
        outcome: "streaming",
      });
      await options.sendAnswers;
      return { kind: "sent" };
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
