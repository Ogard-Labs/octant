import { PassThrough, Writable } from "node:stream";
import { MAX_PROVIDER_ATTACHMENT_BASE64_BYTES } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  AcpFailure,
  makeAcpClient,
  type AcpClientOptions,
  type AcpServerNotification,
  type AcpServerRequestMessage,
  type AcpMcpHttpServer,
} from "./acpProtocol";

function transport(overrides: Partial<AcpClientOptions> = {}) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const client = makeAcpClient({ stdin, stdout, stderr, ...overrides });
  void client.exited.catch(() => undefined);
  return { client, stdin, stdout, stderr };
}

async function tick(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

async function failureOf(promise: Promise<unknown>): Promise<AcpFailure> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AcpFailure);
    return error as AcpFailure;
  }
  throw new Error("Expected AcpFailure");
}

function lines(stream: PassThrough): { readonly values: unknown[]; dispose(): void } {
  let buffered = "";
  const values: unknown[] = [];
  const onData = (chunk: Buffer) => {
    buffered += chunk.toString("utf8");
    const split = buffered.split("\n");
    buffered = split.pop() ?? "";
    for (const line of split) values.push(JSON.parse(line));
  };
  stream.on("data", onData);
  return { values, dispose: () => stream.off("data", onData) };
}

const initializeResult = {
  protocolVersion: 1,
  agentCapabilities: {
    loadSession: true,
    mcpCapabilities: { http: true, sse: false },
    promptCapabilities: { image: true, audio: false, embeddedContext: true },
    sessionCapabilities: { list: {}, resume: {} },
  },
  authMethods: [{ id: "login", type: "terminal", args: ["--login"] }],
  agentInfo: { name: "Fixture Agent", version: "0.27.0" },
} as const;

const noClientCapabilities = {
  readTextFile: false,
  writeTextFile: false,
  terminal: false,
} as const;

describe("ACP protocol boundary", () => {
  it("negotiates ACP protocol 1 and strips unconsumed provider fields", async () => {
    const { client, stdin, stdout } = transport();
    const written = lines(stdin);
    const initialized = client.initialize(noClientCapabilities);
    await tick();
    expect(written.values).toEqual([
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: 1,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
          clientInfo: { name: "Octant", version: "1" },
        },
      },
    ]);
    stdout.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ...initializeResult, private: true } })}\n`,
    );
    await expect(initialized).resolves.toEqual(initializeResult);
    written.dispose();
    await client.close();
  });

  it("opts in to draft prompt suggestions without advertising support for media", async () => {
    const { client, stdin, stdout } = transport();
    const written = lines(stdin);
    const initialized = client.initialize({ ...noClientCapabilities, promptSuggestions: true });
    await tick();
    expect(written.values[0]).toMatchObject({
      params: { clientCapabilities: { session: { promptSuggestions: {} } } },
    });
    stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: initializeResult })}\n`);
    await initialized;
    written.dispose();
    await client.close();
  });

  it("accepts the handshake vibe-acp 2.16.1 sends, keeping only the fields Octant reads", async () => {
    // Captured over stdio from `vibe-acp` 2.16.1: session capabilities, a titled agentInfo, described auth
    // methods, and a session/new that spells its models three ways at once.
    const { client, stdin, stdout } = transport();
    const written = lines(stdin);
    const initialized = client.initialize(noClientCapabilities);
    const session = client.newSession("/tmp/octant-acp");
    await tick();
    stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          agentCapabilities: {
            loadSession: true,
            promptCapabilities: { audio: false, embeddedContext: true, image: false },
            sessionCapabilities: { close: {}, fork: {}, list: {} },
          },
          agentInfo: { name: "@mistralai/mistral-vibe", title: "Mistral Vibe", version: "2.16.1" },
          authMethods: [
            {
              description: "Sign into Mistral Vibe through your Mistral AI Studio account.",
              id: "browser-auth",
              name: "Sign in through Mistral AI Studio",
            },
          ],
          protocolVersion: 1,
        },
      })}\n`,
    );
    stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        result: {
          configOptions: [
            {
              currentValue: "default",
              options: [
                {
                  description: "Requires approval for tool executions",
                  name: "Default",
                  value: "default",
                },
                {
                  description: "Read-only agent for exploration and planning",
                  name: "Plan",
                  value: "plan",
                },
              ],
              category: "mode",
              id: "mode",
              name: "Session Mode",
              type: "select",
            },
            {
              currentValue: "mistral-medium-3.5",
              options: [
                {
                  description: "mistral-vibe-cli-latest",
                  name: "mistral-medium-3.5",
                  value: "mistral-medium-3.5",
                  _meta: { thinking_levels: ["low", "high"] },
                },
                { description: "devstral", name: "local", value: "local" },
              ],
              category: "model",
              id: "model",
              name: "Model",
              type: "select",
            },
            // A toggle Octant never sets is left out instead of failing the reply.
            { type: "boolean", id: "web_search", name: "Web search", currentValue: true },
          ],
          models: {
            availableModels: [
              { modelId: "mistral-medium-3.5", name: "mistral-medium-3.5" },
              { modelId: "local", name: "local" },
            ],
            currentModelId: "mistral-medium-3.5",
          },
          modes: {
            availableModes: [{ description: "Requires approval", id: "default", name: "Default" }],
            currentModeId: "default",
          },
          sessionId: "90efe725-aba2-551f-5fc4-f75c8319c110",
        },
      })}\n`,
    );
    await expect(initialized).resolves.toMatchObject({
      agentInfo: { name: "@mistralai/mistral-vibe", version: "2.16.1" },
      agentCapabilities: {
        loadSession: true,
        sessionCapabilities: { close: {}, fork: {}, list: {} },
      },
      authMethods: [{ id: "browser-auth" }],
    });
    const opened = await session;
    expect(opened.sessionId).toBe("90efe725-aba2-551f-5fc4-f75c8319c110");
    expect(opened.configOptions?.map((option) => option.id)).toEqual(["mode", "model"]);
    expect(opened.configOptions?.[1]?.options[0]?._meta).toEqual({
      thinking_levels: ["low", "high"],
    });
    expect(opened.models?.availableModels.map((model) => model.modelId)).toEqual([
      "mistral-medium-3.5",
      "local",
    ]);
    expect("modes" in opened).toBe(false);
    written.dispose();
    await client.close();
  });

  it("preserves a per-session HTTP MCP server in the ACP lifecycle requests", async () => {
    const { client, stdin, stdout } = transport();
    const written = lines(stdin);
    const server: AcpMcpHttpServer = {
      type: "http",
      name: "octant-browser",
      url: "http://127.0.0.1:43123/mcp/session-token",
      headers: [{ name: "Authorization", value: "Bearer session-token" }],
    };
    const initialized = client.initialize(noClientCapabilities);
    const created = client.newSession("/tmp/octant-acp", [server]);
    const loaded = client.loadSession("agent-session", "/tmp/octant-acp", [server]);
    const resumed = client.resumeSession("agent-session", "/tmp/octant-acp", [server]);
    await tick();
    expect(written.values).toEqual([
      expect.objectContaining({ method: "initialize" }),
      expect.objectContaining({
        method: "session/new",
        params: { cwd: "/tmp/octant-acp", mcpServers: [server] },
      }),
      expect.objectContaining({
        method: "session/load",
        params: { sessionId: "agent-session", cwd: "/tmp/octant-acp", mcpServers: [server] },
      }),
      expect.objectContaining({
        method: "session/resume",
        params: { sessionId: "agent-session", cwd: "/tmp/octant-acp", mcpServers: [server] },
      }),
    ]);
    stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: initializeResult })}\n`);
    stdout.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 2, result: { sessionId: "new", configOptions: [] } })}\n`,
    );
    stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: 3, result: { configOptions: [] } })}\n`);
    stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: 4, result: { configOptions: [] } })}\n`);
    await expect(initialized).resolves.toEqual(initializeResult);
    await expect(created).resolves.toMatchObject({ sessionId: "new" });
    await expect(loaded).resolves.toMatchObject({ sessionId: "agent-session" });
    await expect(resumed).resolves.toMatchObject({ sessionId: "agent-session" });
    written.dispose();
    await client.close();
  });

  it("correlates concurrent responses that arrive out of order", async () => {
    const { client, stdin, stdout } = transport();
    const written = lines(stdin);
    const first = client.initialize(noClientCapabilities);
    const second = client.newSession("/tmp/octant-acp");
    await tick();
    expect(written.values.map((value) => (value as { id: number }).id)).toEqual([1, 2]);
    stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        result: { sessionId: "session-1", configOptions: [] },
      })}\n`,
    );
    stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: initializeResult })}\n`);
    await expect(Promise.all([first, second])).resolves.toEqual([
      initializeResult,
      { sessionId: "session-1", configOptions: [] },
    ]);
    written.dispose();
    await client.close();
  });

  it("delivers only stable bounded notifications and reverse requests", async () => {
    const { client, stdout } = transport();
    const notifications: AcpServerNotification[] = [];
    const requests: AcpServerRequestMessage[] = [];
    client.onNotification((message) => notifications.push(message));
    client.onRequest((message) => requests.push(message));

    stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "session-1",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "hello" },
          },
        },
      })}\n`,
    );
    stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: "permission-1",
        method: "session/request_permission",
        params: {
          sessionId: "session-1",
          toolCall: { toolCallId: "tool-1", title: "Write file", kind: "edit" },
          options: [{ optionId: "allow_once", name: "Allow once", kind: "allow_once" }],
        },
      })}\n`,
    );
    await tick();
    expect(notifications).toEqual([
      expect.objectContaining({ kind: "notification", method: "session/update" }),
    ]);
    expect(requests).toEqual([
      expect.objectContaining({
        kind: "request",
        id: "permission-1",
        method: "session/request_permission",
      }),
    ]);
    await client.close();
  });

  it("bounds a blocked response write and rejects queued writes without replaying after a late callback", async () => {
    let complete: ((error?: Error) => void) | undefined;
    let writes = 0;
    const stdin = new Writable({
      write(_chunk, _encoding, callback) {
        writes += 1;
        complete = (error) => callback(error);
      },
    });
    const { client } = transport({ stdin, limits: { requestTimeoutMs: 10 } });
    const first = client.respond("form", { action: "accept", content: { q0: ["PDF"] } });
    const queued = client.respond("cancel", { action: "cancel" });
    const outcomes = await Promise.allSettled([first, queued]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(["rejected", "rejected"]);
    expect(await failureOf(client.exited)).toMatchObject({ kind: "timeout" });
    expect(writes).toBe(1);
    complete?.(new Error("late pipe failure"));
    await tick();
    expect(writes).toBe(1);
    expect(stdin.destroyed).toBe(true);
    expect(stdin.listenerCount("error")).toBe(0);
    expect(await failureOf(client.respond("late", { action: "cancel" }))).toMatchObject({
      kind: "closed",
    });
    await client.close();
    stdin.destroy();
  });

  it("closing the transport settles a blocked active response and every queued response", async () => {
    const stdin = new Writable({ write() {} });
    const { client } = transport({ stdin });
    const outcomes = Promise.allSettled([
      client.respond("first", {}),
      client.respond("second", {}),
    ]);
    await tick();
    await client.close();
    expect((await outcomes).map((outcome) => outcome.status)).toEqual(["rejected", "rejected"]);
    stdin.destroy();
  });

  it("advertises only session forms when enabled and refuses URL or request-scoped elicitation", async () => {
    const { client, stdin, stdout } = transport();
    const written = lines(stdin);
    const initialized = client.initialize({ ...noClientCapabilities, elicitationForm: true });
    await tick();
    expect(written.values[0]).toMatchObject({
      params: { clientCapabilities: { elicitation: { form: {} } } },
    });
    stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: initializeResult })}\n`);
    await initialized;
    const requests: AcpServerRequestMessage[] = [];
    client.onRequest((request) => requests.push(request));
    const params = {
      sessionId: "native-session",
      mode: "form",
      message: "Choose",
      requestedSchema: { type: "object" },
    };
    for (const [id, value] of [
      ["form", params],
      ["url", { ...params, mode: "url" }],
      ["unscoped", { mode: "form", message: "Choose", requestedSchema: {} }],
    ] as const) {
      stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method: "elicitation/create", params: value })}\n`,
      );
    }
    await tick();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ id: "form", method: "elicitation/create" });
    expect(written.values).toContainEqual({
      jsonrpc: "2.0",
      id: "url",
      error: { code: -32602, message: "Invalid params" },
    });
    expect(written.values).toContainEqual({
      jsonrpc: "2.0",
      id: "unscoped",
      error: { code: -32602, message: "Invalid params" },
    });
    await client.close();
  });

  it("decodes capability requests and answers malformed known methods without closing", async () => {
    const { client, stdin, stdout } = transport();
    const written = lines(stdin);
    const requests: AcpServerRequestMessage[] = [];
    client.onRequest((request) => requests.push(request));
    stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: "read-1",
        method: "fs/read_text_file",
        params: {
          sessionId: "session-1",
          path: "/checkout/README.md",
          line: null,
          limit: null,
          _meta: { trace: "x" },
        },
      })}\n`,
    );
    stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: "create-1",
        method: "terminal/create",
        params: {
          sessionId: "session-1",
          command: "/bin/true",
          cwd: null,
          outputByteLimit: null,
        },
      })}\n`,
    );
    stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: "bad-1",
        method: "terminal/output",
        params: { sessionId: "session-1", terminalId: 7 },
      })}\n`,
    );
    stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: "unknown-1",
        method: "fs/unknown",
        params: { sessionId: "session-1" },
      })}\n`,
    );
    await tick();
    expect(requests).toHaveLength(2);
    expect(requests[0]).toMatchObject({
      method: "fs/read_text_file",
      capability: "readTextFile",
      params: { sessionId: "session-1", path: "/checkout/README.md" },
    });
    expect(requests[1]).toMatchObject({
      method: "terminal/create",
      capability: "terminalCreate",
      params: { sessionId: "session-1", command: "/bin/true", cwd: null, outputByteLimit: null },
    });
    expect(written.values).toEqual(
      expect.arrayContaining([
        {
          jsonrpc: "2.0",
          id: "bad-1",
          error: { code: -32602, message: "Invalid params" },
        },
        {
          jsonrpc: "2.0",
          id: "unknown-1",
          error: { code: -32601, message: "Method not found" },
        },
      ]),
    );
    await client.respond("read-1", { content: "ok" });
    expect(written.values).toContainEqual({
      jsonrpc: "2.0",
      id: "read-1",
      result: { content: "ok" },
    });
    await client.close();
  });

  it.each([{ toolCallId: "tool-1" }, { toolCallId: "tool-1", title: null, kind: null }])(
    "delivers permission requests with partial tool metadata: %j",
    async (toolCall) => {
      const { client, stdout } = transport();
      const requests: AcpServerRequestMessage[] = [];
      client.onRequest((request) => requests.push(request));
      stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: "permission-1",
          method: "session/request_permission",
          params: {
            sessionId: "session-1",
            toolCall,
            options: [
              { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
              { optionId: "reject_once", name: "Reject", kind: "reject_once" },
            ],
          },
        })}\n`,
      );
      await tick();
      expect(requests).toHaveLength(1);
      const request = requests[0];
      expect(request?.method).toBe("session/request_permission");
      if (request?.method === "session/request_permission")
        expect(request.params.toolCall.toolCallId).toBe("tool-1");
      await client.close();
    },
  );

  it("fails closed for malformed JSON, incomplete lines, and oversized frames", async () => {
    for (const write of [
      (stdout: PassThrough) => stdout.write('{"private":"prompt"\n'),
      (stdout: PassThrough) => stdout.end('{"jsonrpc":"2.0"'),
      (stdout: PassThrough) => stdout.write("x".repeat(65)),
    ]) {
      const { client, stdout } = transport({ limits: { lineBytes: 64 } });
      const exited = client.exited;
      write(stdout);
      const failure = await failureOf(exited);
      expect(failure.kind).toBe("protocol");
      expect(failure.message).not.toContain("prompt");
    }
  });

  it("reads an agent's replay of the largest attachment Octant sends, however the line is split", async () => {
    const { client, stdout } = transport();
    let transportFailure: unknown;
    void client.exited.catch((error: unknown) => (transportFailure = error));
    const replayed: AcpServerNotification[] = [];
    client.onNotification((message) => replayed.push(message));
    // An agent repeats a prompt's image back in one `user_message_chunk` line,
    // in the turn that sent it and again when the session is loaded.
    const data = "A".repeat(MAX_PROVIDER_ATTACHMENT_BASE64_BYTES);
    const line = Buffer.from(
      `${JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "session-1",
          update: {
            sessionUpdate: "user_message_chunk",
            content: { type: "image", mimeType: "image/png", data },
          },
        },
      })}\n`,
    );
    for (let offset = 0; offset < line.length; offset += 65_536) {
      stdout.write(line.subarray(offset, offset + 65_536));
    }
    await vi.waitFor(() => expect(replayed).toHaveLength(1));

    expect(transportFailure).toBeUndefined();
    await client.close();
  });

  it("fails a line longer than the largest attachment Octant sends could make it", async () => {
    const { client, stdout } = transport();
    const exited = client.exited;
    const chunk = Buffer.alloc(1_048_576, "A");
    const chunks = Math.ceil(MAX_PROVIDER_ATTACHMENT_BASE64_BYTES / chunk.length) + 2;
    for (let sent = 0; sent < chunks; sent += 1) stdout.write(chunk);

    const failure = await failureOf(exited);
    expect(failure.kind).toBe("protocol");
    expect(failure.message).toBe("ACP message exceeded the line limit.");
  });

  it("keeps the transport open past a repeated response and a session update it cannot read", async () => {
    const { client, stdout } = transport();
    const notifications: unknown[] = [];
    client.onNotification((message) => notifications.push(message));
    const pending = client.initialize(noClientCapabilities);
    stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: initializeResult })}\n`);
    await expect(pending).resolves.toEqual(initializeResult);
    stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: initializeResult })}\n`);
    stdout.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { update: 7 } })}\n`,
    );
    stdout.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "session/future", params: { any: "thing" } })}\n`,
    );
    stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: { sessionId: "session-1", update: { sessionUpdate: "future_update" } },
      })}\n`,
    );
    await tick();
    expect(notifications).toEqual([
      {
        kind: "notification",
        method: "session/update",
        params: { sessionId: "session-1", update: { sessionUpdate: "future_update" } },
      },
    ]);
    await client.close();
  });

  it("times out without exposing the method or params", async () => {
    vi.useFakeTimers();
    try {
      const { client } = transport({ limits: { requestTimeoutMs: 50 } });
      const observed = failureOf(client.newSession("/private/project"));
      await vi.advanceTimersByTimeAsync(50);
      const failure = await observed;
      expect(failure).toMatchObject({ kind: "timeout", message: "ACP request timed out." });
      expect(failure.message).not.toContain("session/new");
      expect(failure.message).not.toContain("private");
      await client.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads an expired credential as an authentication refusal without echoing the agent", async () => {
    // Verified against grok 1.0.4 and vibe-acp 2.24.1: a managed home holding a
    // stale credential opens the session and only refuses the turn, and neither
    // agent uses -32000 for it.
    const refusals = [
      {
        code: -32603,
        message: "Internal error",
        data: "Unauthorized (401) from https://cli-chat-proxy.example/v1/responses: Invalid or expired credentials",
      },
      {
        code: -32603,
        message:
          "API error from mistral (model: vibe-cli): Invalid API key. Please check your API key and try again.",
      },
      { code: -32000, message: "Authentication required", data: "no auth method id provided" },
    ];
    for (const error of refusals) {
      const { client, stdout } = transport();
      const observed = failureOf(client.prompt("session-1", "hello"));
      stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, error })}\n`);
      const failure = await observed;
      expect(failure).toMatchObject({ kind: "remote", message: "ACP authentication is required." });
      expect(failure.message).not.toContain("cli-chat-proxy");
      expect(failure.message).not.toContain("mistral");
      await client.close();
    }
  });

  it("leaves an unrelated agent refusal a generic failure", async () => {
    const { client, stdout } = transport();
    const observed = failureOf(client.prompt("session-1", "hello"));
    stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32603, message: "Internal error", data: "tool execution failed" },
      })}\n`,
    );
    expect(await observed).toMatchObject({ kind: "remote", message: "ACP request failed." });
    await client.close();
  });

  it.each([
    undefined,
    { inputTokens: 10, outputTokens: 2, totalTokens: 12 },
    { inputTokens: "malformed" },
  ])("preserves an optional usage receipt for runtime-specific validation", async (usage) => {
    const { client, stdout } = transport();
    const observed = client.prompt("session-1", "hello");
    stdout.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { stopReason: "end_turn", ...(usage === undefined ? {} : { usage }) } })}\n`,
    );
    expect((await observed).usage).toEqual(usage);
    await client.close();
  });

  it("gives a working turn the turn budget rather than the request budget", async () => {
    // A turn is not a request: the agent may still be generating long after the
    // budget that protects a handshake has passed.
    const { client, stdout } = transport({
      limits: { requestTimeoutMs: 30, turnTimeoutMs: 400 },
    });
    const observed = client.prompt("session-1", "write a long answer");
    const reply = setTimeout(() => {
      stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { stopReason: "end_turn" } })}\n`,
      );
    }, 120);
    try {
      await expect(observed).resolves.toMatchObject({ stopReason: "end_turn" });
    } finally {
      clearTimeout(reply);
      await client.close();
    }
  });

  it("keeps a turn that goes on streaming past its budget, and stands still while the agent waits on an answer", async () => {
    vi.useFakeTimers();
    try {
      const { client, stdout } = transport({
        limits: { requestTimeoutMs: 30, turnTimeoutMs: 100 },
      });
      let settled = false;
      const observed = client.prompt("session-1", "a long task").finally(() => {
        settled = true;
      });
      const chunk = () =>
        stdout.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: "session-1",
              update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "." },
              },
            },
          })}\n`,
        );
      for (let step = 0; step < 5; step += 1) {
        await vi.advanceTimersByTimeAsync(80);
        chunk();
      }
      // Four hundred milliseconds in, well past the budget, the turn is alive.
      await vi.advanceTimersByTimeAsync(80);
      expect(settled).toBe(false);
      stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: "ask-1",
          method: "session/request_permission",
          params: {
            sessionId: "session-1",
            toolCall: { toolCallId: "t" },
            options: [{ optionId: "a", name: "Allow", kind: "allow_once" }],
          },
        })}\n`,
      );
      await vi.advanceTimersByTimeAsync(1_000);
      expect(settled).toBe(false);
      await client.respondPermission("ask-1", "a");
      stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { stopReason: "end_turn" } })}\n`,
      );
      await expect(observed).resolves.toMatchObject({ stopReason: "end_turn" });
      await client.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cuts off a turn after fifteen silent minutes when no tool is running, and not at ten", async () => {
    vi.useFakeTimers();
    try {
      const { client } = transport({ limits: { requestTimeoutMs: 30 } });
      let settled = false;
      const observed = failureOf(client.prompt("session-1", "a silent task")).finally(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(await observed).toMatchObject({ kind: "timeout" });
      await client.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds the silence clock while a tool call is still running, and restarts it when the call settles", async () => {
    vi.useFakeTimers();
    try {
      const { client, stdout } = transport({ limits: { requestTimeoutMs: 30 } });
      let settled = false;
      const observed = failureOf(client.prompt("session-1", "a long build")).finally(() => {
        settled = true;
      });
      const toolUpdate = (sessionUpdate: string, status: string) =>
        stdout.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: "session-1",
              update: { sessionUpdate, toolCallId: "build", title: "Build", status },
            },
          })}\n`,
        );
      toolUpdate("tool_call", "pending");
      toolUpdate("tool_call_update", "in_progress");
      await vi.advanceTimersByTimeAsync(20 * 60_000);
      expect(settled).toBe(false);
      toolUpdate("tool_call_update", "completed");
      await vi.advanceTimersByTimeAsync(15 * 60_000 - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await observed).toMatchObject({ kind: "timeout" });
      await client.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears the running tool calls when the turn ends, so the next turn's silence counts", async () => {
    vi.useFakeTimers();
    try {
      const { client, stdout } = transport({ limits: { requestTimeoutMs: 30 } });
      const first = client.prompt("session-1", "start a tool and stop");
      stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: "session-1",
            update: { sessionUpdate: "tool_call", toolCallId: "left", title: "Left running" },
          },
        })}\n`,
      );
      stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { stopReason: "cancelled" } })}\n`,
      );
      await expect(first).resolves.toMatchObject({ stopReason: "cancelled" });
      const second = failureOf(client.prompt("session-1", "a silent task"));
      await vi.advanceTimersByTimeAsync(15 * 60_000);
      expect(await second).toMatchObject({ kind: "timeout" });
      await client.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not hold the silence clock for a finished tool call whose start the agent repeats", async () => {
    vi.useFakeTimers();
    try {
      const { client, stdout } = transport({ limits: { requestTimeoutMs: 30 } });
      const observed = failureOf(client.prompt("session-1", "read a file"));
      const update = (fields: Readonly<Record<string, unknown>>) =>
        stdout.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: { sessionId: "session-1", update: { toolCallId: "view-1", ...fields } },
          })}\n`,
        );
      update({ sessionUpdate: "tool_call", title: "View", status: "in_progress" });
      update({ sessionUpdate: "tool_call_update", status: "completed" });
      update({ sessionUpdate: "tool_call", title: "View" });
      await vi.advanceTimersByTimeAsync(15 * 60_000);
      expect(await observed).toMatchObject({ kind: "timeout" });
      await client.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a steered turn's running tool holding the clock after the earlier prompt answers", async () => {
    vi.useFakeTimers();
    try {
      const { client, stdout } = transport({ limits: { requestTimeoutMs: 30 } });
      const original = client.prompt("session-1", "run the build");
      let settled = false;
      const steering = failureOf(client.prompt("session-1", "and then the tests")).finally(() => {
        settled = true;
      });
      const update = (fields: Readonly<Record<string, unknown>>) =>
        stdout.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: { sessionId: "session-1", update: { toolCallId: "build", ...fields } },
          })}\n`,
        );
      update({ sessionUpdate: "tool_call", title: "Build", status: "in_progress" });
      stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { stopReason: "cancelled" } })}\n`,
      );
      await expect(original).resolves.toMatchObject({ stopReason: "cancelled" });
      // Build output that does not restate the call's status.
      update({
        sessionUpdate: "tool_call_update",
        content: [{ type: "content", content: { type: "text", text: "compiling" } }],
      });
      await vi.advanceTimersByTimeAsync(20 * 60_000);
      expect(settled).toBe(false);
      update({ sessionUpdate: "tool_call_update", status: "completed" });
      await vi.advanceTimersByTimeAsync(15 * 60_000);
      expect(await steering).toMatchObject({ kind: "timeout" });
      await client.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("still cancels a turn that outlives its own turn budget", async () => {
    const { client } = transport({ limits: { requestTimeoutMs: 30, turnTimeoutMs: 90 } });
    const observed = failureOf(client.prompt("session-1", "never answered"));
    const failure = await observed;
    expect(failure).toMatchObject({ kind: "timeout", message: "ACP request timed out." });
    await client.close();
  });

  it("keeps the request budget on the handshake", async () => {
    // The budget that catches a provider which never starts must not grow with
    // the turn budget.
    vi.useFakeTimers();
    try {
      const { client } = transport({ limits: { requestTimeoutMs: 50, turnTimeoutMs: 5_000 } });
      const observed = failureOf(client.initialize(noClientCapabilities));
      await vi.advanceTimersByTimeAsync(50);
      const failure = await observed;
      expect(failure).toMatchObject({ kind: "timeout", message: "ACP request timed out." });
      await client.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds stderr diagnostics without exposing their contents", async () => {
    const onStderr = vi.fn();
    const { client, stderr, stdout } = transport({
      limits: { stderrBytes: 16 },
      onStderr,
    });
    stderr.end("secret-provider-diagnostic");
    await tick();
    expect(onStderr).toHaveBeenCalledWith({ capturedBytes: 16, truncated: true });
    const exited = client.exited;
    stdout.write("invalid\n");
    expect((await failureOf(exited)).message).not.toContain("secret");
  });
  it("negotiates delegated browser authentication metadata without terminal or fs authority", async () => {
    const { client, stdin, stdout } = transport();
    const written = lines(stdin);
    const initialized = client.initialize(noClientCapabilities, {
      "browser-auth-delegated": true,
      "terminal-auth": false,
    });
    await vi.waitFor(() => expect(written.values).toHaveLength(1));
    expect(written.values[0]).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          _meta: { "browser-auth-delegated": true, "terminal-auth": false },
        },
        clientInfo: { name: "Octant", version: "1" },
      },
    });
    stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: initializeResult })}\n`);
    await expect(initialized).resolves.toMatchObject({ protocolVersion: 1 });
    written.dispose();
  });

  it("starts and completes delegated browser authentication without credential payloads", async () => {
    const { client, stdin, stdout } = transport();
    const written = lines(stdin);
    const started = client.startBrowserAuthentication();
    await vi.waitFor(() => expect(written.values).toHaveLength(1));
    expect(written.values[0]).toMatchObject({
      id: 1,
      method: "authenticate",
      params: { methodId: "browser-auth-delegated", action: "start" },
    });
    stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          _meta: {
            "browser-auth-delegated": {
              attemptId: "attempt-1",
              expiresAt: "2026-07-17T21:00:00.000Z",
              signInUrl: "https://console.mistral.ai/sign-in/attempt-1",
            },
          },
        },
      })}\n`,
    );
    await expect(started).resolves.toEqual({
      attemptId: "attempt-1",
      expiresAt: "2026-07-17T21:00:00.000Z",
      signInUrl: "https://console.mistral.ai/sign-in/attempt-1",
    });

    const completed = client.completeBrowserAuthentication("attempt-1");
    await vi.waitFor(() => expect(written.values).toHaveLength(2));
    expect(written.values[1]).toMatchObject({
      id: 2,
      method: "authenticate",
      params: { methodId: "browser-auth-delegated", action: "complete", attemptId: "attempt-1" },
    });
    stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        result: {
          _meta: {
            "browser-auth-delegated": {
              attemptId: "attempt-1",
              persistResult: "persisted",
              status: "completed",
            },
          },
        },
      })}\n`,
    );
    await expect(completed).resolves.toBeUndefined();
    expect(JSON.stringify(written.values)).not.toMatch(/api.?key|token|credential/i);
    written.dispose();
  });
});
