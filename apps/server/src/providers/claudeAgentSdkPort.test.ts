import { questionTool } from "./managedQuestion.test-support";
import type { ProviderFailure } from "@octant/contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Effect, Stream } from "effect";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, onTestFinished, test, vi } from "vitest";

import {
  claudeNativeQueryOptions,
  makeClaudeAgentSdkPort,
  sdkFlagSettings,
  type ClaudeAgentSdkBridge,
  type ClaudeAgentSdkQueryInvocation,
  type ClaudeAgentSdkQueryLike,
  type ClaudeOpenQueryInput,
  type ClaudeToolRequest,
} from "./claudeAgentSdkPort";
import type { ClaudeRuntimeConfinement } from "./claudeProcess";

const initialization = {
  commands: [],
  agents: [],
  output_style: "default",
  available_output_styles: ["default"],
  models: [
    {
      value: "claude-sonnet",
      resolvedModel: "claude-sonnet-4-5",
      displayName: "Sonnet",
      description: "Balanced",
      supportsEffort: true,
      supportedEffortLevels: ["low", "high"],
    },
  ],
  account: {
    email: "secret@example.com",
    organization: "private-org",
    subscriptionType: "pro",
    tokenSource: "oauth",
    apiProvider: "firstParty",
  },
} as const;

class FakeQuery implements ClaudeAgentSdkQueryLike {
  readonly interrupt = vi.fn(async (): Promise<{ still_queued: string[] } | undefined> => ({
    still_queued: [],
  }));
  readonly setPermissionMode = vi.fn(async () => undefined);
  readonly initializationResult = vi.fn(async () => initialization);
  readonly supportedModels = vi.fn(async () => initialization.models);
  readonly accountInfo = vi.fn(async () => initialization.account);
  readonly close = vi.fn(() => undefined);
  readonly setMcpServers = vi.fn(async (_servers: Readonly<Record<string, unknown>>) => ({
    added: ["octant"],
    removed: [],
    errors: {},
  }));
  getContextUsage?: () => Promise<unknown>;
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?: (options?: {
    readonly skipBehaviors?: boolean;
  }) => Promise<unknown>;

  constructor(private readonly output: readonly unknown[]) {}

  async *[Symbol.asyncIterator](): AsyncIterator<unknown> {
    yield* this.output;
  }
}

const safeRuntimeInitialization = {
  type: "system",
  subtype: "init",
  agents: [],
  apiKeySource: "temporary",
  claude_code_version: "2.1.211",
  cwd: "/repo",
  tools: ["Read", "Grep", "Glob"],
  mcp_servers: [],
  model: "claude-sonnet",
  permissionMode: "default",
  slash_commands: [],
  output_style: "default",
  skills: [],
  plugins: [],
  capabilities: ["interrupt_receipt_v1"],
  uuid: "message-1",
  session_id: "session-1",
} as const;

/**
 * A runtime process whose kill outcome the test decides: `exits` cleans up and
 * exits, `outlives` reports that its process group survived the kill, as the
 * real process port does when cleanup cannot finish.
 */
type RuntimeListener =
  | ((code: number | null, signal: NodeJS.Signals | null) => void)
  | ((error: Error) => void);

function fakeRuntimeProcess(onKill: "exits" | "outlives") {
  const events = new EventEmitter();
  let exited = false;
  const process = {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    get killed() {
      return exited;
    },
    get exitCode() {
      return exited ? 0 : null;
    },
    kill: vi.fn((_signal: NodeJS.Signals) => {
      queueMicrotask(() => {
        if (onKill === "outlives")
          events.emit("error", new Error("Claude process cleanup failed."));
        exited = onKill === "exits";
        events.emit("exit", null, "SIGKILL");
      });
      return true;
    }),
    on(event: "exit" | "error", listener: RuntimeListener) {
      events.on(event, listener);
    },
    once(event: "exit" | "error", listener: RuntimeListener) {
      events.once(event, listener);
    },
    off(event: "exit" | "error", listener: RuntimeListener) {
      events.off(event, listener);
    },
  };
  return process;
}

function makeHarness(
  output: readonly unknown[] = [safeRuntimeInitialization],
  runtimeProcess?: ReturnType<typeof fakeRuntimeProcess>,
  platform?: NodeJS.Platform,
) {
  const query = new FakeQuery(output);
  let invocation: ClaudeAgentSdkQueryInvocation | undefined;
  const listSessions = vi.fn<ClaudeAgentSdkBridge["listSessions"]>(async () => [
    {
      sessionId: "session-1",
      summary: "private prompt summary",
      lastModified: 123,
      cwd: "/repo",
      createdAt: 100,
    },
  ]);
  const sdk: ClaudeAgentSdkBridge = {
    query: (input) => {
      invocation = input;
      return query;
    },
    listSessions,
  };
  // The SDK's own `SpawnOptions` carry no root or posture, so the port binds
  // this query's before handing the callback over; the fake SDK never calls it.
  const spawnConfinements: ClaudeRuntimeConfinement[] = [];
  const spawnClaudeCodeProcess = vi.fn((confinement: ClaudeRuntimeConfinement) => {
    spawnConfinements.push(confinement);
    return () => {
      if (runtimeProcess === undefined) throw new Error("not called by fake SDK");
      return runtimeProcess;
    };
  });
  const port = makeClaudeAgentSdkPort({
    sdk,
    spawnClaudeCodeProcess,
    ...(platform === undefined ? {} : { platform }),
  });
  return {
    get invocation() {
      return invocation;
    },
    listSessions,
    port,
    query,
    spawnClaudeCodeProcess,
    spawnConfinements,
  };
}

const openInput = {
  binaryPath: "/opt/homebrew/bin/claude",
  projectRoot: "/repo",
  authEnvironment: {
    PATH: "/usr/bin",
    ANTHROPIC_API_KEY: "never-serialize-me",
  },
  model: "claude-sonnet",
  executionPolicy: "approval-gated",
  resumeSessionId: "session-1",
  tools: ["Read", "Grep", "Glob"],
  sandbox: {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: true,
    autoAllowBashIfSandboxed: false,
    filesystem: {
      denyRead: ["/"],
      allowRead: ["/repo"],
      allowWrite: ["/repo"],
    },
  },
  canUseTool: async () => ({ behavior: "deny" as const, message: "Approval required." }),
  preToolUse: async () => ({ behavior: "allow" as const }),
} as const;

async function failureOf(effect: Effect.Effect<unknown, ProviderFailure>) {
  return Effect.runPromise(Effect.flip(effect));
}

async function collectMessages(output: readonly unknown[]) {
  const harness = makeHarness(output);
  const messages = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const query = yield* harness.port.openQuery(openInput);
        return yield* Stream.runCollect(query.messages);
      }),
    ),
  );
  return messages;
}

/** What the stream carries for one frame sent after the runtime initialized. */
async function afterInitialization(message: unknown) {
  return (await collectMessages([safeRuntimeInitialization, message])).slice(1);
}

describe("Claude Agent SDK port", () => {
  test.each([
    ["exits", "succeeds"],
    ["outlives", "fails"],
  ] as const)(
    "a forced kill whose runtime %s the kill %s, so a kill that did not take is never reported as done",
    async (onKill, expected) => {
      const runtimeProcess = fakeRuntimeProcess(onKill);
      const harness = makeHarness([safeRuntimeInitialization], runtimeProcess);
      const outcome = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const query = yield* harness.port.openQuery(openInput);
            // The fake SDK never launches the runtime itself; launch it the way
            // the real SDK does, through the callback the port handed over.
            harness.invocation?.options.spawnClaudeCodeProcess?.({
              command: "claude",
              args: [],
              cwd: "/repo",
              env: {},
              signal: new AbortController().signal,
            });
            return yield* Effect.result(query.forceKill());
          }),
        ),
      );
      expect(runtimeProcess.kill).toHaveBeenCalledWith("SIGKILL");
      expect(outcome._tag).toBe(expected === "succeeds" ? "Success" : "Failure");
    },
  );

  test("connects only the app-owned tool server before delivering a tool-enabled prompt", async () => {
    const calls: Array<ReadonlyArray<unknown>> = [];
    const name = "mcp__octant__octant_browser";
    const harness = makeHarness([
      {
        ...safeRuntimeInitialization,
        tools: [...safeRuntimeInitialization.tools, name],
        mcp_servers: [{ name: "octant", status: "connected" }],
      },
    ]);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          yield* query.send({
            text: "Inspect the browser",
            appManagedTools: [{ name: "octant_browser", inputSchema: { type: "object" } }],
            onAppToolCall: async (...call) => {
              calls.push(call.slice(0, 2).concat(call.slice(3)));
              return { resultJson: "{}", isError: false };
            },
          });
          expect(harness.query.setMcpServers).toHaveBeenCalledWith({
            octant: expect.objectContaining({ type: "sdk", name: "octant" }),
          });
          const connected = harness.query.setMcpServers.mock.calls[0]?.[0]["octant"];
          const server =
            typeof connected === "object" && connected !== null && "instance" in connected
              ? connected.instance
              : undefined;
          if (!(server instanceof McpServer)) throw new Error("Expected the tool server");
          const client = new Client({ name: "runtime", version: "1" });
          const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
          yield* Effect.promise(() => server.connect(serverTransport));
          yield* Effect.promise(() => client.connect(clientTransport));
          yield* Effect.promise(() =>
            client.callTool({
              name: "octant_browser",
              arguments: {},
              _meta: { "claudecode/toolUseId": "toolu-1" },
            }),
          );
          yield* Effect.promise(() => client.close());
          // The tool_use id rides along, so the call answers under its row.
          expect(calls).toEqual([["octant_browser", "{}", "toolu-1"]]);
          const messages = yield* Stream.runCollect(query.messages);
          expect(messages[0]).toMatchObject({ kind: "initialized" });
        }),
      ),
    );
  });

  describe("a session's Octant tool list", () => {
    const alpha = { name: "octant_alpha", inputSchema: { type: "object" } } as const;
    const bravo = { name: "octant_bravo", inputSchema: { type: "object" } } as const;
    const answer = async () => ({ resultJson: "{}", isError: false });
    const runTurns = (turns: ReadonlyArray<ReadonlyArray<typeof alpha | typeof bravo>>) => {
      const harness = makeHarness();
      const decisions: Array<Record<string, unknown>> = [];
      return Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const query = yield* harness.port.openQuery(openInput);
            yield* Stream.runHead(query.messages);
            const iterator = harness.invocation!.prompt[Symbol.asyncIterator]();
            const permission = harness.invocation!.options.canUseTool;
            for (const tools of turns) {
              yield* query.send({
                text: "turn",
                appManagedTools: tools,
                ...(tools.length === 0 ? {} : { onAppToolCall: answer }),
              });
              yield* Effect.promise(() => iterator.next());
            }
            for (const name of ["mcp__octant__octant_alpha", "mcp__octant__octant_bravo"]) {
              decisions.push(
                yield* Effect.promise(() =>
                  permission(
                    name,
                    {},
                    {
                      signal: new AbortController().signal,
                      toolUseID: `tool-${name}`,
                      requestId: "request-1",
                    },
                  ),
                ),
              );
            }
          }),
        ),
      ).then(() => ({ calls: harness.query.setMcpServers.mock.calls, decisions }));
    };

    test("reconnects the tool server when a later turn adds a tool, so the model can see it", async () => {
      const { calls, decisions } = await runTurns([[alpha], [alpha, bravo]]);
      expect(calls.map(([servers]) => Object.keys(servers))).toEqual([["octant"], [], ["octant"]]);
      expect(decisions).toEqual([
        { behavior: "allow", updatedInput: {} },
        { behavior: "allow", updatedInput: {} },
      ]);
    });

    test("keeps a tool listed but refuses it once a later turn stops offering it, leaving the list untouched", async () => {
      const { calls, decisions } = await runTurns([[alpha, bravo], [alpha]]);
      expect(calls).toHaveLength(1);
      expect(decisions).toEqual([
        { behavior: "allow", updatedInput: {} },
        { behavior: "deny", message: "This Octant tool is not available in this turn." },
      ]);
    });

    test("keeps the tool server connected through a turn that offers no tools", async () => {
      const { calls, decisions } = await runTurns([[alpha], []]);
      expect(calls).toHaveLength(1);
      expect(decisions).toEqual([
        { behavior: "deny", message: "This Octant tool is not available in this turn." },
        {
          behavior: "deny",
          message: "Claude requested a tool outside the configured allowlist.",
        },
      ]);
    });
  });

  test("constructs an isolated streaming query with exact root, executable, resume, policy, and tools", async () => {
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          expect(query.initialization).toEqual({
            models: [
              {
                id: "claude-sonnet",
                resolvedId: "claude-sonnet-4-5",
                displayName: "Sonnet",
                description: "Balanced",
                supportsEffort: true,
                supportedEffortLevels: ["low", "high"],
              },
            ],
            account: { ready: true, apiProvider: "firstParty" },
            compactAnnounced: false,
            commands: [],
          });

          expect(harness.invocation?.options).toMatchObject({
            cwd: "/repo",
            env: openInput.authEnvironment,
            model: "claude-sonnet",
            pathToClaudeCodeExecutable: "/opt/homebrew/bin/claude",
            resume: "session-1",
            permissionMode: "default",
            settingSources: [],
            skills: [],
            mcpServers: {},
            strictMcpConfig: true,
            additionalDirectories: [],
            tools: ["Read", "Grep", "Glob"],
            agents: {},
            plugins: [],
            includePartialMessages: true,
            sandbox: openInput.sandbox,
            spawnClaudeCodeProcess: expect.any(Function),
          });
          expect(harness.spawnConfinements).toEqual([
            // The sandbox grants a shell only to a launch that offers Bash.
            {
              projectRoot: openInput.projectRoot,
              executionPolicy: openInput.executionPolicy,
              runsCommands: false,
              runtimeExecutable: openInput.binaryPath,
            },
          ]);
          expect(harness.invocation?.options).not.toHaveProperty("continue");
          expect(harness.invocation?.options).not.toHaveProperty("allowedTools");
          expect(harness.invocation?.options.allowDangerouslySkipPermissions).toBeUndefined();
          expect(harness.invocation?.options.canUseTool).toBeTypeOf("function");
          expect(harness.invocation?.options.hooks?.PreToolUse).toHaveLength(2);
          expect(harness.invocation?.options.hooks?.PreToolUse?.[1]?.matcher).toBe("REPL");
        }),
      ),
    );

    expect(harness.query.initializationResult).toHaveBeenCalledOnce();
    expect(harness.query.close).toHaveBeenCalledOnce();
  });

  test("tolerates the runtime's built-in commands and agents and its chosen output style", async () => {
    const harness = makeHarness();
    harness.query.initializationResult.mockResolvedValueOnce({
      ...initialization,
      commands: [{ name: "compact", description: "Compact the conversation" }],
      agents: [{ name: "Explore", description: "Read-only search" }],
      output_style: "Explanatory",
      available_output_styles: ["default", "Explanatory"],
    } as never);

    await expect(
      Effect.runPromise(
        Effect.scoped(
          Effect.map(harness.port.openQuery(openInput), (query) => query.initialization),
        ),
      ),
    ).resolves.toMatchObject({ compactAnnounced: true });
    expect(harness.query.initializationResult).toHaveBeenCalledOnce();
  });

  test("says compaction cannot be asked for when the runtime announces no compact command", async () => {
    const harness = makeHarness();
    await expect(
      Effect.runPromise(
        Effect.scoped(
          Effect.map(harness.port.openQuery(openInput), (query) => query.initialization),
        ),
      ),
    ).resolves.toMatchObject({ compactAnnounced: false, commands: [] });
  });

  test.each([
    [
      "a malformed commands field",
      { ...initialization, commands: "secret-command" },
      "Claude returned an invalid SDK response.",
      "secret-command",
    ],
    [
      "malformed available output styles",
      { ...initialization, available_output_styles: ["default", 7, "secret-style"] },
      "Claude returned an invalid SDK response.",
      "secret-style",
    ],
  ])(
    "rejects %s from the SDK initialization control",
    async (_name, candidate, message, secret) => {
      const harness = makeHarness();
      harness.query.initializationResult.mockResolvedValueOnce(candidate as never);

      const failed = await failureOf(Effect.scoped(harness.port.openQuery(openInput)));

      expect(failed).toEqual({ category: "protocol", message });
      expect(JSON.stringify(failed)).not.toContain(secret);
      expect(harness.query.close).toHaveBeenCalledOnce();
    },
  );

  test("starts a Windows session below Full access on Claude's permission modes with no command sandbox, and refuses one asking for it", async () => {
    const { sandbox: _sandbox, ...withoutSandbox } = openInput;
    const harness = makeHarness([safeRuntimeInitialization], undefined, "win32");
    await expect(
      Effect.runPromise(Effect.scoped(harness.port.openQuery(withoutSandbox))),
    ).resolves.toBeDefined();
    expect(harness.invocation?.options).not.toHaveProperty("sandbox");
    expect(harness.invocation?.options).toMatchObject({ permissionMode: "default" });

    const refused = makeHarness([safeRuntimeInitialization], undefined, "win32");
    expect(await failureOf(Effect.scoped(refused.port.openQuery(openInput)))).toEqual({
      category: "invalid-configuration",
      message: "Claude sandbox configuration is invalid.",
    });
    expect(refused.invocation).toBeUndefined();
  });

  test("starts a server session below Full access with no command sandbox, and refuses one asking for it", async () => {
    const { sandbox: _sandbox, ...withoutSandbox } = openInput;
    const serverPlacement = {
      serverName: "devbox",
      start: () => ({ status: "unreachable" as const, message: "Not reached." }),
      run: async () => ({ status: "unreachable" as const, message: "Not reached." }),
    };
    const harness = makeHarness([safeRuntimeInitialization]);
    await expect(
      Effect.runPromise(
        Effect.scoped(harness.port.openQuery({ ...withoutSandbox, serverPlacement })),
      ),
    ).resolves.toBeDefined();
    expect(harness.invocation?.options).not.toHaveProperty("sandbox");

    const refused = makeHarness([safeRuntimeInitialization]);
    expect(
      await failureOf(Effect.scoped(refused.port.openQuery({ ...openInput, serverPlacement }))),
    ).toEqual({
      category: "invalid-configuration",
      message: "Claude sandbox configuration is invalid.",
    });
  });

  test("sends the sandbox's network to the session's egress proxy port and nothing else", async () => {
    const harness = makeHarness();
    const proxied = {
      ...openInput,
      sandbox: { ...openInput.sandbox, network: { httpProxyPort: 47004 } },
    } as const;
    await expect(
      Effect.runPromise(Effect.scoped(harness.port.openQuery(proxied))),
    ).resolves.toBeDefined();
    expect(harness.invocation?.options).toMatchObject({
      sandbox: { network: { httpProxyPort: 47004 } },
    });
    const options = harness.invocation?.options as
      | { readonly sandbox?: { readonly network?: object } }
      | undefined;
    expect(Object.keys(options?.sandbox?.network ?? {})).toEqual(["httpProxyPort"]);
  });

  test("keeps Claude Code's own system prompt on every launch, with nothing appended by default", async () => {
    const harness = makeHarness();
    await expect(
      Effect.runPromise(Effect.scoped(harness.port.openQuery(openInput))),
    ).resolves.toBeDefined();
    expect(harness.invocation?.options.systemPrompt).toEqual({
      type: "preset",
      preset: "claude_code",
    });
  });

  test("appends the instruction files Octant read to Claude Code's own system prompt", async () => {
    const harness = makeHarness();
    await expect(
      Effect.runPromise(
        Effect.scoped(harness.port.openQuery({ ...openInput, instructions: "Project: use tabs." })),
      ),
    ).resolves.toBeDefined();
    expect(harness.invocation?.options.systemPrompt).toEqual({
      type: "preset",
      preset: "claude_code",
      append: "Project: use tabs.",
    });
  });

  test("lets the sandbox reach every host when Network limits are off", async () => {
    const harness = makeHarness();
    const open = {
      ...openInput,
      sandbox: { ...openInput.sandbox, network: { allowedDomains: ["*"] } },
    } as const;
    await expect(
      Effect.runPromise(Effect.scoped(harness.port.openQuery(open))),
    ).resolves.toBeDefined();
    expect(harness.invocation?.options).toMatchObject({
      sandbox: { network: { allowedDomains: ["*"] } },
    });
  });

  test("leaves Claude's own sandbox configuration to its account settings outside Strict", async () => {
    const harness = makeHarness();
    const { sandbox: _sandbox, ...native } = openInput;
    await Effect.runPromise(
      Effect.scoped(
        harness.port.openQuery({
          ...native,
          strict: false,
          ownPermissions: true,
          nativeSetup: {
            skills: true,
            hooks: false,
            toolServers: false,
            projectCode: false,
            subagents: false,
            webTools: false,
          },
          tools: [...native.tools, "Bash"],
        }),
      ),
    );
    expect(harness.invocation?.options).not.toHaveProperty("sandbox");
    expect(harness.invocation?.options.settingSources).toContain("user");
    expect(harness.invocation?.options.settings).toMatchObject({
      disableAllHooks: true,
      autoMemoryEnabled: false,
    });
  });

  test("keeps the sandbox when Full access explicitly asks for it", async () => {
    const harness = makeHarness();
    // A Full access thread that kept its sandbox lets no command out of it.
    const sandbox = { ...openInput.sandbox, allowUnsandboxedCommands: false };
    await expect(
      Effect.runPromise(
        Effect.scoped(
          harness.port.openQuery({
            ...openInput,
            executionPolicy: "full-access",
            fullAccessSandbox: true,
            sandbox,
          }),
        ),
      ),
    ).resolves.toBeDefined();
    expect(harness.invocation?.options).toMatchObject({
      sandbox,
      permissionMode: "bypassPermissions",
    });
  });

  test("keeps exactly the Project and its extra folders in a Full access sandbox", async () => {
    const harness = makeHarness();
    const roots = [openInput.projectRoot, "/extra-folder"] as const;
    const sandbox = {
      ...openInput.sandbox,
      allowUnsandboxedCommands: false,
      filesystem: { denyRead: ["/"] as ["/"], allowRead: roots, allowWrite: roots },
    };
    await expect(
      Effect.runPromise(
        Effect.scoped(
          harness.port.openQuery({
            ...openInput,
            executionPolicy: "full-access",
            fullAccessSandbox: true,
            additionalDirectories: ["/extra-folder"],
            sandbox,
          }),
        ),
      ),
    ).resolves.toBeDefined();
    expect(harness.invocation?.options).toMatchObject({ sandbox });
  });

  test("accepts a structurally valid available output-style catalog without activating it", async () => {
    const harness = makeHarness();
    harness.query.initializationResult.mockResolvedValueOnce({
      ...initialization,
      available_output_styles: ["default", "concise"],
    } as never);

    await expect(
      Effect.runPromise(Effect.scoped(harness.port.openQuery(openInput))),
    ).resolves.toBeDefined();
    expect(harness.query.close).toHaveBeenCalledOnce();
  });

  test.each([
    ["a missing approval-gated sandbox", { ...openInput, sandbox: undefined }],
    [
      "a sandbox on Full access",
      { ...openInput, executionPolicy: "full-access", sandbox: openInput.sandbox },
    ],
    ["a sandbox on Plan", { ...openInput, executionPolicy: "plan", sandbox: openInput.sandbox }],
    [
      "a Plan sandbox that lets no command out",
      {
        ...openInput,
        executionPolicy: "plan",
        sandbox: { ...openInput.sandbox, allowUnsandboxedCommands: false },
      },
    ],
    [
      "a sandbox rooted elsewhere",
      {
        ...openInput,
        sandbox: {
          ...openInput.sandbox,
          filesystem: { ...openInput.sandbox.filesystem, allowRead: ["/other"] },
        },
      },
    ],
    [
      "an unsandboxed-command escape in a Full access sandbox",
      { ...openInput, executionPolicy: "full-access", fullAccessSandbox: true },
    ],
    [
      "a guarded sandbox without the runtime's own escape",
      { ...openInput, sandbox: { ...openInput.sandbox, allowUnsandboxedCommands: false } },
    ],
    [
      "a sandbox domain list narrower than every host",
      {
        ...openInput,
        sandbox: { ...openInput.sandbox, network: { allowedDomains: ["example.com"] } },
      },
    ],
    [
      "a network setting beside the proxy port",
      {
        ...openInput,
        sandbox: {
          ...openInput.sandbox,
          network: { httpProxyPort: 47004, allowLocalBinding: true },
        },
      },
    ],
    [
      "a proxy port that is not a port",
      { ...openInput, sandbox: { ...openInput.sandbox, network: { httpProxyPort: 70_000 } } },
    ],
  ] as const)("rejects %s before allocating the SDK query", async (_name, candidate) => {
    const harness = makeHarness();

    const failed = await failureOf(
      Effect.scoped(harness.port.openQuery(candidate as unknown as typeof openInput)),
    );

    expect(failed).toEqual({
      category: "invalid-configuration",
      message: "Claude sandbox configuration is invalid.",
    });
    expect(harness.invocation).toBeUndefined();
  });

  test("refuses to leave the decision to Claude's own permissions in a launch that reads none of the person's settings", async () => {
    const harness = makeHarness();
    const { sandbox: _sandbox, ...withoutSandbox } = openInput;
    const failed = await failureOf(
      Effect.scoped(
        harness.port.openQuery({
          ...withoutSandbox,
          ownPermissions: true,
        } as unknown as typeof openInput),
      ),
    );
    expect(failed).toEqual({
      category: "invalid-configuration",
      message: "Claude's own permissions need the person's Claude settings.",
    });
    expect(harness.invocation).toBeUndefined();
  });

  test("refuses native permission delegation when Strict owns the boundary", async () => {
    const harness = makeHarness();
    const failed = await failureOf(
      Effect.scoped(
        harness.port.openQuery({
          ...openInput,
          strict: true,
          ownPermissions: true,
          nativeSetup: {
            skills: true,
            hooks: false,
            toolServers: false,
            projectCode: false,
            subagents: false,
            webTools: false,
          },
        }),
      ),
    );
    expect(failed).toMatchObject({ category: "invalid-configuration" });
    expect(harness.invocation).toBeUndefined();
  });

  test.each([false, true])(
    "keeps attached folders read-only when extra writes are requested: %s",
    async (writesAttachments) => {
      const harness = makeHarness();
      const candidate = {
        ...openInput,
        attachmentsFolder: "/attached-files",
        sandbox: {
          ...openInput.sandbox,
          filesystem: {
            ...openInput.sandbox.filesystem,
            allowRead: ["/repo", "/attached-files"] as const,
            allowWrite: writesAttachments
              ? (["/repo", "/attached-files"] as const)
              : (["/repo"] as const),
          },
        },
      };
      if (writesAttachments) {
        expect(await failureOf(Effect.scoped(harness.port.openQuery(candidate)))).toMatchObject({
          category: "invalid-configuration",
        });
        expect(harness.invocation).toBeUndefined();
      } else {
        await Effect.runPromise(Effect.scoped(harness.port.openQuery(candidate)));
        expect(harness.invocation?.options.sandbox).toMatchObject({
          filesystem: { allowWrite: ["/repo"] },
        });
      }
    },
  );

  test("binds the thread's runtime scratch into the launch it spawns", async () => {
    const harness = makeHarness();
    const runtimeScratch = { kind: "thread", folder: "/data/runtime-scratch/thread" } as const;

    await Effect.runPromise(
      Effect.scoped(harness.port.openQuery({ ...openInput, runtimeScratch })),
    );
    await Effect.runPromise(Effect.scoped(harness.port.openQuery(openInput)));

    expect(harness.spawnConfinements[0]?.runtimeScratch).toEqual(runtimeScratch);
    expect(harness.spawnConfinements[1]).not.toHaveProperty("runtimeScratch");
    // The sandbox settings name no folder for it: no grant is added.
    expect(JSON.stringify(harness.invocation?.options.sandbox)).not.toContain("runtime-scratch");
  });

  test("uses the pinned permission mapping and allows controlled mode changes", async () => {
    const fullAccess = makeHarness([
      { ...safeRuntimeInitialization, permissionMode: "bypassPermissions" },
    ]);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const {
            resumeSessionId: _resumeSessionId,
            sandbox: _sandbox,
            ...newSessionInput
          } = openInput;
          const query = yield* fullAccess.port.openQuery({
            ...newSessionInput,
            executionPolicy: "full-access",
          });
          expect(fullAccess.invocation?.options).toMatchObject({
            permissionMode: "bypassPermissions",
            allowDangerouslySkipPermissions: true,
          });
          expect(fullAccess.invocation?.options).not.toHaveProperty("resume");
          yield* query.setPermissionMode("plan");
        }),
      ),
    );
    expect(fullAccess.query.setPermissionMode).toHaveBeenCalledWith("plan");

    const plan = makeHarness([{ ...safeRuntimeInitialization, permissionMode: "plan" }]);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { sandbox: _sandbox, ...planInput } = openInput;
          yield* plan.port.openQuery({ ...planInput, executionPolicy: "plan" });
          expect(plan.invocation?.options).toMatchObject({ permissionMode: "plan" });
          expect(plan.invocation?.options.allowDangerouslySkipPermissions).toBeUndefined();
        }),
      ),
    );
  });

  test.each([
    ["haiku", undefined],
    ["haiku", "session-1"],
    ["claude-haiku-5-5", "session-1"],
  ] as const)(
    "keeps selected %s available without a Plan upgrade on resume %s",
    async (model, resumeSessionId) => {
      const harness = makeHarness();
      const { sandbox: _sandbox, resumeSessionId: _resume, ...planInput } = openInput;
      await Effect.runPromise(
        Effect.scoped(
          harness.port.openQuery({
            ...planInput,
            model,
            executionPolicy: "plan",
            ...(resumeSessionId === undefined ? {} : { resumeSessionId }),
          }),
        ),
      );
      expect(harness.invocation?.options).toMatchObject({
        model,
        permissionMode: "plan",
        settings: { availableModels: [model] },
        settingSources: [],
      });
      expect(harness.invocation?.options).not.toHaveProperty("sandbox");
      expect(harness.invocation?.options).not.toHaveProperty("allowDangerouslySkipPermissions");
      expect(harness.spawnConfinements).toEqual([
        {
          projectRoot: "/repo",
          executionPolicy: "plan",
          runsCommands: false,
          runtimeExecutable: openInput.binaryPath,
        },
      ]);
    },
  );

  test("tells the runtime to keep no transcript only when asked to", async () => {
    const { resumeSessionId: _resume, ...newSessionInput } = openInput;
    const unsaved = makeHarness();
    await Effect.runPromise(
      Effect.scoped(unsaved.port.openQuery({ ...newSessionInput, persistSession: false })),
    );
    expect(unsaved.invocation?.options).toMatchObject({ persistSession: false });

    const saved = makeHarness();
    await Effect.runPromise(Effect.scoped(saved.port.openQuery(newSessionInput)));
    expect(saved.invocation?.options).not.toHaveProperty("persistSession");
  });

  test.each(["default", "sonnet", "opus"])(
    "preserves the runtime selection policy for %s in Plan",
    async (model) => {
      const harness = makeHarness();
      const { sandbox: _sandbox, ...planInput } = openInput;
      await Effect.runPromise(
        Effect.scoped(harness.port.openQuery({ ...planInput, model, executionPolicy: "plan" })),
      );
      expect(harness.invocation?.options).not.toHaveProperty("settings");
    },
  );

  test("bounds streaming input and preserves human origin without leaking SDK input types", async () => {
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          const prompt = harness.invocation?.prompt;
          expect(prompt).toBeDefined();
          const iterator = prompt![Symbol.asyncIterator]();

          yield* query.send({ text: "first" });
          let secondSettled = false;
          const second = Effect.runPromise(query.send({ text: "second" })).then(() => {
            secondSettled = true;
          });
          yield* Effect.promise(() => Promise.resolve());
          expect(secondSettled).toBe(false);

          const first = yield* Effect.promise(() => iterator.next());
          expect(first).toMatchObject({
            done: false,
            value: {
              type: "user",
              message: { role: "user", content: "first" },
              parent_tool_use_id: null,
              origin: { kind: "human" },
              session_id: "session-1",
            },
          });
          if (first.done) throw new Error("Expected a delivered prompt.");
          expect(first.value.uuid).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
          );
          yield* Effect.promise(() => second);
          const next = yield* Effect.promise(() => iterator.next());
          expect(next).toMatchObject({
            done: false,
            value: { message: { content: "second" } },
          });
        }),
      ),
    );
  });

  test("sends attached images as image content blocks after the message text", async () => {
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          const iterator = harness.invocation!.prompt[Symbol.asyncIterator]();
          yield* query.send({
            text: "what is this?",
            images: [{ mediaType: "image/png", data: "iVBORw0KGgo=" }],
          });
          const offered = yield* Effect.promise(() => iterator.next());
          expect(offered.value).toMatchObject({
            message: {
              role: "user",
              content: [
                { type: "text", text: "what is this?" },
                {
                  type: "image",
                  source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" },
                },
              ],
            },
          });
          yield* query.send({ text: "plain" });
          const plain = yield* Effect.promise(() => iterator.next());
          expect(plain.value).toMatchObject({ message: { role: "user", content: "plain" } });
        }),
      ),
    );
  });

  test("hands each message's Octant context to the prompt hook for that message alone", async () => {
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          const iterator = harness.invocation!.prompt[Symbol.asyncIterator]();
          yield* query.send({ text: "hei", context: "Octant's rules." });
          const offered = yield* Effect.promise(() => iterator.next());
          expect(offered.value).toMatchObject({ message: { role: "user", content: "hei" } });
          yield* query.send({ text: "plain" });
          yield* Effect.promise(() => iterator.next());

          const promptHook = harness.invocation?.options.hooks.UserPromptSubmit[0]?.hooks[0];
          if (promptHook === undefined) throw new Error("Expected the prompt hook.");
          const signal = new AbortController().signal;
          const submit = (prompt: string) =>
            Effect.promise(() =>
              promptHook(
                { hook_event_name: "UserPromptSubmit", prompt, session_id: "session-1" },
                undefined,
                { signal },
              ),
            );
          expect(yield* submit("hei")).toEqual({
            hookSpecificOutput: {
              hookEventName: "UserPromptSubmit",
              additionalContext: "Octant's rules.",
            },
          });
          expect(yield* submit("plain")).toEqual({});
          expect(yield* submit("hei")).toEqual({});

          yield* query.send({ text: "again", context: "Rules before the interrupt." });
          yield* query.interrupt();
          expect(yield* submit("again")).toEqual({});
        }),
      ),
    );
  });

  test("keeps a queued message's context for that message when an earlier one has the same text", async () => {
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          const iterator = harness.invocation!.prompt[Symbol.asyncIterator]();
          yield* query.send({ text: "continue" });
          yield* Effect.promise(() => iterator.next());
          const delivered = vi.fn();
          yield* query.send({
            text: "continue",
            context: "Rules for the second turn.",
            onContextDelivered: delivered,
          });
          yield* Effect.promise(() => iterator.next());

          const promptHook = harness.invocation?.options.hooks.UserPromptSubmit[0]?.hooks[0];
          if (promptHook === undefined) throw new Error("Expected the prompt hook.");
          const signal = new AbortController().signal;
          const submit = (prompt: string, extra: Record<string, unknown> = {}) =>
            Effect.promise(() =>
              promptHook(
                { hook_event_name: "UserPromptSubmit", prompt, session_id: "session-1", ...extra },
                undefined,
                { signal },
              ),
            );
          // A prompt Octant did not send, and one inside a subagent, take nothing.
          expect(yield* submit("something else")).toEqual({});
          expect(yield* submit("continue", { agent_id: "agent-1" })).toEqual({});
          expect(yield* submit("continue")).toEqual({});
          expect(delivered).not.toHaveBeenCalled();
          expect(yield* submit("continue")).toEqual({
            hookSpecificOutput: {
              hookEventName: "UserPromptSubmit",
              additionalContext: "Rules for the second turn.",
            },
          });
          // The driver counts the context as delivered only on this word.
          expect(delivered).toHaveBeenCalledOnce();
        }),
      ),
    );
  });

  test("interrupt clears locally queued input and prevents later prompt execution", async () => {
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          const iterator = harness.invocation!.prompt[Symbol.asyncIterator]();
          yield* query.send({ text: "queued" });
          const blocked = failureOf(query.send({ text: "blocked" }));
          yield* Effect.promise(() => Promise.resolve());

          yield* query.interrupt();
          yield* Effect.promise(() =>
            expect(blocked).resolves.toEqual({
              category: "provider-failed",
              message: "Claude input delivery failed.",
            }),
          );
          yield* query.close();
          yield* Effect.promise(() =>
            expect(iterator.next()).resolves.toEqual({ done: true, value: undefined }),
          );
        }),
      ),
    );
    expect(harness.query.interrupt).toHaveBeenCalledOnce();
  });

  test("stamps prompts and closes when an interrupt receipt says owned input will still run", async () => {
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          const iterator = harness.invocation!.prompt[Symbol.asyncIterator]();
          yield* query.send({ text: "delivered" });
          const delivered = yield* Effect.promise(() => iterator.next());
          if (delivered.done) throw new Error("Expected a delivered prompt.");
          expect(delivered.value.uuid).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
          );
          expect(delivered.value.session_id).toBe("session-1");
          harness.query.interrupt.mockResolvedValueOnce({ still_queued: [delivered.value.uuid] });

          expect(yield* query.interrupt()).toBeUndefined();
          expect(harness.query.close).toHaveBeenCalledOnce();
        }),
      ),
    );
  });

  test("sends the runtime's compact command as its own input, without tools", async () => {
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          const iterator = harness.invocation!.prompt[Symbol.asyncIterator]();
          yield* query.requestCompaction();
          const delivered = yield* Effect.promise(() => iterator.next());
          if (delivered.done) throw new Error("Expected a delivered command.");
          expect(delivered.value.message).toEqual({ role: "user", content: "/compact" });
          expect(delivered.value.session_id).toBe("session-1");
          expect(harness.query.setMcpServers).not.toHaveBeenCalled();
        }),
      ),
    );
  });

  test("fails closed when an advertised interrupt receipt is missing", async () => {
    const harness = makeHarness();
    harness.query.interrupt.mockResolvedValueOnce(undefined);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          yield* query.interrupt();
          expect(harness.query.close).toHaveBeenCalledOnce();
        }),
      ),
    );
  });

  test("allows exactly one consumer of the decoded message stream", async () => {
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          const first = yield* Stream.runCollect(query.messages);
          expect(first[0]?.kind).toBe("initialized");
          const failed = yield* Effect.flip(Stream.runDrain(query.messages));
          expect(failed).toEqual({
            category: "protocol",
            message: "Claude message stream already has a consumer.",
          });
        }),
      ),
    );
  });

  test("normalizes controls, redacts account identity, and closes idempotently", async () => {
    const harness = makeHarness();
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          expect(yield* query.supportedModels()).toEqual(query.initialization.models);
          expect(yield* query.accountInfo()).toEqual({ ready: true, apiProvider: "firstParty" });
          yield* query.interrupt();
          yield* query.close();
          yield* query.close();
        }),
      ),
    );

    expect(harness.query.supportedModels).toHaveBeenCalledOnce();
    expect(harness.query.accountInfo).toHaveBeenCalledOnce();
    expect(harness.query.interrupt).toHaveBeenCalledOnce();
    expect(harness.query.close).toHaveBeenCalledOnce();
    expect(JSON.stringify(initialization.account)).toContain("secret@example.com");
    expect(
      JSON.stringify({
        session: await Effect.runPromise(
          harness.port.findSession({ sessionId: "missing", projectRoot: "/repo" }),
        ),
      }),
    ).not.toContain("private prompt summary");
  });

  test("asks the Claude process for plan usage on the query itself", async () => {
    const harness = makeHarness();
    harness.query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET = function (
      this: FakeQuery,
      options?: { readonly skipBehaviors?: boolean },
    ) {
      if (this.close === undefined) {
        throw new TypeError("plan usage method lost its query receiver");
      }
      expect(this).toBe(harness.query);
      expect(options).toEqual({ skipBehaviors: true });
      return Promise.resolve({ rate_limits_available: false, rate_limits: null });
    };

    const answer = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          return yield* query.readPlanUsage();
        }),
      ),
    );

    expect(answer).toEqual({ rate_limits_available: false, rate_limits: null });
  });

  test("contains close exceptions and retries cleanup from the scope finalizer", async () => {
    const harness = makeHarness();
    harness.query.close
      .mockImplementationOnce(() => {
        throw new Error("private close failure");
      })
      .mockImplementation(() => undefined);

    await expect(
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const query = yield* harness.port.openQuery(openInput);
            yield* query.close();
          }),
        ),
      ),
    ).resolves.toBeUndefined();
    expect(harness.query.close).toHaveBeenCalledTimes(2);
  });

  test("bounds and contains cleanup retries when finalization performs the first close", async () => {
    const harness = makeHarness();
    harness.query.close.mockImplementation(() => {
      throw new Error("private finalizer close failure");
    });

    await expect(
      Effect.runPromise(Effect.scoped(harness.port.openQuery(openInput))),
    ).resolves.toBeDefined();
    expect(harness.query.close).toHaveBeenCalledTimes(2);
  });

  test("bounds and contains cleanup retries when acquisition fails before scope ownership", async () => {
    const harness = makeHarness();
    harness.query.initializationResult.mockRejectedValueOnce(
      new Error("private initialization failure"),
    );
    harness.query.close.mockImplementation(() => {
      throw new Error("private acquisition close failure");
    });

    const failed = await failureOf(Effect.scoped(harness.port.openQuery(openInput)));
    expect(failed).toEqual({
      category: "provider-failed",
      message: "Claude initialization failed.",
    });
    expect(JSON.stringify(failed)).not.toContain("private");
    expect(harness.query.close).toHaveBeenCalledTimes(2);
  });

  test("surfaces a mismatched project root when the runtime initializes with the first turn", async () => {
    const harness = makeHarness([{ ...safeRuntimeInitialization, cwd: "/wrong-root" }]);

    const failed = await failureOf(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          return yield* Stream.runDrain(query.messages);
        }),
      ),
    );
    expect(failed).toEqual({
      category: "protocol",
      message: "Claude initialized an unexpected runtime surface.",
    });
    expect(JSON.stringify(failed)).not.toContain("wrong-root");
    expect(harness.query.close).toHaveBeenCalledOnce();
  });

  test("coalesces overlapping close calls into one SDK close", async () => {
    const harness = makeHarness();
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          yield* Effect.all([query.close(), query.close()], { concurrency: "unbounded" });
        }),
      ),
    );
    expect(harness.query.close).toHaveBeenCalledOnce();
  });

  test("finds only an exact-root session and does not list the other worktrees", async () => {
    const harness = makeHarness();
    await expect(
      Effect.runPromise(harness.port.findSession({ sessionId: "session-1", projectRoot: "/repo" })),
    ).resolves.toEqual({
      sessionId: "session-1",
      projectRoot: "/repo",
      lastModified: 123,
      createdAt: 100,
    });
    expect(harness.listSessions).toHaveBeenCalledWith({ dir: "/repo", includeWorktrees: false });

    await expect(
      Effect.runPromise(
        harness.port.findSession({ sessionId: "session-1", projectRoot: "/other" }),
      ),
    ).resolves.toBeUndefined();
  });

  test("lists this folder's sessions with their titles for the person to pick one, and never on a resume lookup", async () => {
    const harness = makeHarness();
    harness.listSessions.mockImplementation(async () => [
      {
        sessionId: "session-1",
        summary: "Fix the login test",
        customTitle: "",
        gitBranch: "fix/login",
        lastModified: 123,
        fileSize: 2048,
        cwd: "/repo",
      },
      { sessionId: "session-2", summary: "Elsewhere", lastModified: 1, cwd: "/other" },
    ]);
    await expect(
      Effect.runPromise(harness.port.listSessions!({ projectRoot: "/repo" })),
    ).resolves.toEqual([
      {
        sessionId: "session-1",
        projectRoot: "/repo",
        lastModified: 123,
        title: "Fix the login test",
        gitBranch: "fix/login",
        sizeBytes: 2048,
      },
    ]);
    await expect(
      Effect.runPromise(harness.port.findSession({ sessionId: "session-1", projectRoot: "/repo" })),
    ).resolves.toEqual({ sessionId: "session-1", projectRoot: "/repo", lastModified: 123 });
  });

  test("looks up an isolated account's sessions under that account directory", async () => {
    // The lookup restores what the process had, so start from neither variable.
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    vi.stubEnv("CLAUDE_CONFIG_DIR", undefined);
    vi.stubEnv("CLAUDE_SECURESTORAGE_CONFIG_DIR", undefined);
    const harness = makeHarness();
    // A developer's shell may export its own account folder; the lookup has to
    // put back whatever was there.
    const { CLAUDE_CONFIG_DIR, CLAUDE_SECURESTORAGE_CONFIG_DIR } = process.env;
    harness.listSessions.mockImplementation(async () => {
      expect(process.env.CLAUDE_CONFIG_DIR).toBe("/Users/example/.claude-accounts/work");
      expect(process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR).toBe(
        "/Users/example/.claude-accounts/work",
      );
      return [
        {
          sessionId: "session-1",
          summary: "private prompt summary",
          lastModified: 123,
          cwd: "/repo",
          createdAt: 100,
        },
      ];
    });
    await expect(
      Effect.runPromise(
        harness.port.findSession({
          sessionId: "session-1",
          projectRoot: "/repo",
          configDirectory: "/Users/example/.claude-accounts/work",
        }),
      ),
    ).resolves.toEqual({
      sessionId: "session-1",
      projectRoot: "/repo",
      lastModified: 123,
      createdAt: 100,
    });
    expect(process.env.CLAUDE_CONFIG_DIR).toBe(CLAUDE_CONFIG_DIR);
    expect(process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR).toBe(CLAUDE_SECURESTORAGE_CONFIG_DIR);
  });

  test("rejects a resumed runtime whose initialized session identity does not match", async () => {
    const harness = makeHarness([
      { ...safeRuntimeInitialization, session_id: "different-session" },
    ]);
    const failed = await failureOf(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          return yield* Stream.runDrain(query.messages);
        }),
      ),
    );
    expect(failed).toEqual({
      category: "protocol",
      message: "Claude initialized an unexpected runtime surface.",
    });
  });

  test("executes injected callbacks only for the initialized exact session", async () => {
    const canUseTool = vi.fn(async () => ({ behavior: "deny" as const, message: "denied" }));
    const preToolUse = vi.fn(async () => ({ behavior: "allow" as const }));
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({ ...openInput, canUseTool, preToolUse });
          yield* Stream.runHead(query.messages);
          const permission = harness.invocation?.options.canUseTool;
          const preTool = harness.invocation?.options.hooks.PreToolUse[0]?.hooks[0];
          if (permission === undefined || preTool === undefined) {
            throw new Error("Expected injected callbacks.");
          }
          const signal = new AbortController().signal;
          expect(
            yield* Effect.promise(() =>
              permission(
                "Read",
                { path: "/repo/file.ts" },
                {
                  signal,
                  toolUseID: "tool-1",
                  requestId: "request-1",
                },
              ),
            ),
          ).toEqual({ behavior: "deny", message: "denied" });
          expect(canUseTool).toHaveBeenCalledWith(
            expect.objectContaining({
              toolName: "Read",
              toolUseId: "tool-1",
              requestId: "request-1",
              signal,
            }),
          );

          expect(
            yield* Effect.promise(() =>
              preTool(
                {
                  hook_event_name: "PreToolUse",
                  session_id: "different-session",
                  cwd: "/repo",
                  tool_name: "Read",
                  tool_input: { path: "/repo/file.ts" },
                  tool_use_id: "tool-1",
                },
                "tool-1",
                { signal },
              ),
            ),
          ).toMatchObject({
            hookSpecificOutput: { permissionDecision: "deny" },
          });
          expect(preToolUse).not.toHaveBeenCalled();

          expect(
            yield* Effect.promise(() =>
              preTool(
                {
                  hook_event_name: "PreToolUse",
                  session_id: "session-1",
                  cwd: "/repo",
                  tool_name: "Read",
                  tool_input: { path: "/repo/file.ts" },
                  tool_use_id: "tool-1",
                },
                "tool-1",
                { signal },
              ),
            ),
          ).toMatchObject({
            hookSpecificOutput: { permissionDecision: "allow" },
          });
          expect(preToolUse).toHaveBeenCalledWith(
            expect.objectContaining({ sessionId: "session-1", toolUseId: "tool-1" }),
          );
        }),
      ),
    );
  });

  test("hands the runtime's suggested allow rules to the gate at session scope and returns the ones it keeps", async () => {
    const sessionRule = {
      type: "addRules" as const,
      rules: [{ toolName: "Read", ruleContent: "/repo/**" }],
      behavior: "allow" as const,
      destination: "session" as const,
    };
    const canUseTool = vi.fn(async (request: ClaudeToolRequest) => ({
      behavior: "allow" as const,
      ...(request.sessionPermissions === undefined
        ? {}
        : { updatedPermissions: request.sessionPermissions }),
    }));
    const preToolUse = vi.fn(async () => ({ behavior: "ask" as const }));
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({ ...openInput, canUseTool, preToolUse });
          yield* Stream.runHead(query.messages);
          const permission = harness.invocation?.options.canUseTool;
          if (permission === undefined) throw new Error("Expected the permission callback.");
          const decision = yield* Effect.promise(() =>
            permission(
              "Read",
              { path: "/repo/file.ts" },
              {
                signal: new AbortController().signal,
                toolUseID: "tool-1",
                requestId: "request-1",
                // A settings-file destination never goes back to the runtime,
                // and neither does a mode switch or an added directory.
                suggestions: [
                  { ...sessionRule, destination: "localSettings" },
                  { type: "setMode", mode: "acceptEdits", destination: "session" },
                  { type: "addDirectories", directories: ["/elsewhere"], destination: "session" },
                  { ...sessionRule, behavior: "deny" },
                ],
              },
            ),
          );
          expect(decision).toEqual({ behavior: "allow", updatedPermissions: [sessionRule] });
        }),
      ),
    );
  });

  test("passes a pre-tool ask through to Claude Code so the permission callback is consulted", async () => {
    const canUseTool = vi.fn(async () => ({ behavior: "deny" as const, message: "denied" }));
    const preToolUse = vi.fn(async () => ({ behavior: "ask" as const }));
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({ ...openInput, canUseTool, preToolUse });
          yield* Stream.runHead(query.messages);
          const preTool = harness.invocation?.options.hooks.PreToolUse[0]?.hooks[0];
          if (preTool === undefined) {
            throw new Error("Expected injected pre-tool hook.");
          }
          const signal = new AbortController().signal;
          expect(
            yield* Effect.promise(() =>
              preTool(
                {
                  hook_event_name: "PreToolUse",
                  session_id: "session-1",
                  cwd: "/repo",
                  tool_name: "Read",
                  tool_input: { file_path: "/repo/file.ts" },
                  tool_use_id: "tool-1",
                },
                "tool-1",
                { signal },
              ),
            ),
          ).toEqual({
            hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask" },
          });
        }),
      ),
    );
  });

  test("hands a call made after a cd into a subfolder to the driver with that folder", async () => {
    const canUseTool = vi.fn(async () => ({ behavior: "deny" as const, message: "denied" }));
    const preToolUse = vi.fn(async () => ({ behavior: "allow" as const }));
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({ ...openInput, canUseTool, preToolUse });
          yield* Stream.runHead(query.messages);
          const preTool = harness.invocation?.options.hooks.PreToolUse[0]?.hooks[0];
          if (preTool === undefined) {
            throw new Error("Expected injected pre-tool hook.");
          }
          const signal = new AbortController().signal;
          const hook = (cwd: string, toolUseId: string) =>
            Effect.promise(() =>
              preTool(
                {
                  hook_event_name: "PreToolUse",
                  session_id: "session-1",
                  cwd,
                  tool_name: "Read",
                  tool_input: { file_path: "/repo/apps/web/index.ts" },
                  tool_use_id: toolUseId,
                },
                toolUseId,
                { signal },
              ),
            );
          expect(yield* hook("/repo/apps/web", "tool-1")).toMatchObject({
            hookSpecificOutput: { permissionDecision: "allow" },
          });
          expect(preToolUse).toHaveBeenCalledWith(
            expect.objectContaining({ projectRoot: "/repo/apps/web", toolUseId: "tool-1" }),
          );
          expect(yield* hook("apps/web", "tool-2")).toMatchObject({
            hookSpecificOutput: { permissionDecision: "deny" },
          });
          expect(preToolUse).toHaveBeenCalledOnce();
        }),
      ),
    );
  });

  test("denies subagent-marked permission and pre-tool callbacks before delegation", async () => {
    const canUseTool = vi.fn(async () => ({ behavior: "allow" as const }));
    const preToolUse = vi.fn(async () => ({ behavior: "allow" as const }));
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({ ...openInput, canUseTool, preToolUse });
          yield* Stream.runHead(query.messages);
          const permission = harness.invocation?.options.canUseTool;
          const preTool = harness.invocation?.options.hooks.PreToolUse[0]?.hooks[0];
          if (permission === undefined || preTool === undefined) {
            throw new Error("Expected injected callbacks.");
          }
          const signal = new AbortController().signal;

          expect(
            yield* Effect.promise(() =>
              permission(
                "Read",
                { path: "/repo/file.ts" },
                {
                  signal,
                  toolUseID: "tool-subagent",
                  requestId: "request-subagent",
                  agentID: "secret-agent",
                },
              ),
            ),
          ).toEqual({
            behavior: "deny",
            message: "Claude subagent tool use is unavailable.",
          });

          for (const marker of [
            { agent_id: "secret-agent" },
            { agent_type: "secret-agent-type" },
          ]) {
            expect(
              yield* Effect.promise(() =>
                preTool(
                  {
                    hook_event_name: "PreToolUse",
                    session_id: "session-1",
                    cwd: "/repo",
                    tool_name: "Read",
                    tool_input: { path: "/repo/file.ts" },
                    tool_use_id: "tool-subagent",
                    ...marker,
                  },
                  "tool-subagent",
                  { signal },
                ),
              ),
            ).toEqual({
              hookSpecificOutput: {
                hookEventName: "PreToolUse",
                permissionDecision: "deny",
                permissionDecisionReason: "Claude subagent tool use is unavailable.",
              },
            });
          }
          expect(canUseTool).not.toHaveBeenCalled();
          expect(preToolUse).not.toHaveBeenCalled();
        }),
      ),
    );
  });

  test("gives MCP tool calls Octant's timeout unless the person's own environment sets one", async () => {
    const timeoutFor = async (authEnvironment: Readonly<Record<string, string>>) => {
      const harness = makeHarness([safeRuntimeInitialization]);
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const query = yield* harness.port.openQuery({ ...openInput, authEnvironment });
            yield* Stream.runHead(query.messages);
          }),
        ),
      );
      return harness.invocation?.options.env.MCP_TOOL_TIMEOUT;
    };
    expect(await timeoutFor({ PATH: "/usr/bin" })).toBe("660000");
    expect(await timeoutFor({ PATH: "/usr/bin", MCP_TOOL_TIMEOUT: "120000" })).toBe("120000");
  });

  test("lets background commands reach the gate and refuses a watch or a remote workflow Octant cannot hold", async () => {
    const canUseTool = vi.fn(async () => ({ behavior: "allow" as const }));
    const preToolUse = vi.fn(async () => ({ behavior: "allow" as const }));
    const tools = ["Read", "Grep", "Glob", "Bash"] as const;
    const harness = makeHarness([{ ...safeRuntimeInitialization, tools }]);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({
            ...openInput,
            tools,
            withheldTools: [],
            canUseTool,
            preToolUse,
          });
          yield* Stream.runHead(query.messages);
          const permission = harness.invocation?.options.canUseTool;
          const preTool = harness.invocation?.options.hooks.PreToolUse[0]?.hooks[0];
          if (permission === undefined || preTool === undefined) {
            throw new Error("Expected injected callbacks.");
          }
          const signal = new AbortController().signal;
          expect(harness.invocation?.options.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS).toBe("1");

          yield* Effect.promise(() =>
            permission(
              "Bash",
              { command: "npm test", run_in_background: true },
              { signal, toolUseID: "tool-background", requestId: "request-background" },
            ),
          );
          expect(canUseTool).toHaveBeenCalledOnce();

          for (const [index, [toolName, watch, reason]] of (
            [
              [
                "Monitor",
                { ws: { url: "wss://example.test" } },
                "Claude's Monitor may watch a command, not a WebSocket.",
              ],
              [
                "Monitor",
                { persistent: true },
                "Claude's Monitor may not keep a watch for the whole session.",
              ],
              [
                "Workflow",
                { remote: true },
                "Claude's Workflow runs on this host; a remote run is unavailable.",
              ],
            ] as const
          ).entries()) {
            const toolUseId = `tool-watch-${index}`;
            const toolInput = { description: "watch", timeout_ms: 60_000, ...watch };
            expect(
              yield* Effect.promise(() =>
                permission(toolName, toolInput, {
                  signal,
                  toolUseID: toolUseId,
                  requestId: `request-watch-${index}`,
                }),
              ),
            ).toEqual({ behavior: "deny", message: reason });
            expect(
              yield* Effect.promise(() =>
                preTool(
                  {
                    hook_event_name: "PreToolUse",
                    session_id: "session-1",
                    cwd: "/repo",
                    tool_name: toolName,
                    tool_input: toolInput,
                    tool_use_id: toolUseId,
                  },
                  toolUseId,
                  { signal },
                ),
              ),
            ).toEqual({
              hookSpecificOutput: {
                hookEventName: "PreToolUse",
                permissionDecision: "deny",
                permissionDecisionReason: reason,
              },
            });
          }
          expect(canUseTool).toHaveBeenCalledOnce();
          expect(preToolUse).not.toHaveBeenCalled();
        }),
      ),
    );

    // Plan keeps its read-only commands in the foreground.
    const plan = makeHarness([{ ...safeRuntimeInitialization, permissionMode: "plan" }]);
    const { sandbox: _sandbox, ...planInput } = openInput;
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* plan.port.openQuery({
            ...planInput,
            executionPolicy: "plan",
            canUseTool,
            preToolUse,
          });
          yield* Stream.runHead(query.messages);
          const permission = plan.invocation?.options.canUseTool;
          if (permission === undefined) throw new Error("Expected injected callbacks.");
          expect(
            yield* Effect.promise(() =>
              permission(
                "Bash",
                { command: "ls", run_in_background: true },
                {
                  signal: new AbortController().signal,
                  toolUseID: "tool-plan",
                  requestId: "request-plan",
                },
              ),
            ),
          ).toEqual({
            behavior: "deny",
            message: "Claude background commands are unavailable with Plan access.",
          });
        }),
      ),
    );
  });

  test("denies unlisted tools before either authority callback executes", async () => {
    const canUseTool = vi.fn(async () => ({ behavior: "allow" as const }));
    const preToolUse = vi.fn(async () => ({ behavior: "allow" as const }));
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({ ...openInput, canUseTool, preToolUse });
          yield* Stream.runHead(query.messages);
          const permission = harness.invocation?.options.canUseTool;
          const preTool = harness.invocation?.options.hooks.PreToolUse[0]?.hooks[0];
          if (permission === undefined || preTool === undefined) {
            throw new Error("Expected injected callbacks.");
          }
          const signal = new AbortController().signal;
          expect(
            yield* Effect.promise(() =>
              permission(
                "Bash",
                { command: "pwd" },
                {
                  signal,
                  toolUseID: "tool-unlisted",
                  requestId: "request-unlisted",
                },
              ),
            ),
          ).toEqual({
            behavior: "deny",
            message: "Claude requested a tool outside the configured allowlist.",
          });
          expect(
            yield* Effect.promise(() =>
              preTool(
                {
                  hook_event_name: "PreToolUse",
                  session_id: "session-1",
                  cwd: "/repo",
                  tool_name: "Bash",
                  tool_input: { command: "pwd" },
                  tool_use_id: "tool-unlisted",
                },
                "tool-unlisted",
                { signal },
              ),
            ),
          ).toEqual({
            hookSpecificOutput: {
              hookEventName: "PreToolUse",
              permissionDecision: "deny",
              permissionDecisionReason: "Claude requested a tool outside the configured allowlist.",
            },
          });
          expect(canUseTool).not.toHaveBeenCalled();
          expect(preToolUse).not.toHaveBeenCalled();
        }),
      ),
    );
  });

  test("drops tool progress for an unlisted tool and keeps the stream open", async () => {
    expect(
      await afterInitialization({
        type: "tool_progress",
        session_id: "session-1",
        parent_tool_use_id: null,
        tool_use_id: "tool-unlisted",
        tool_name: "Bash",
        elapsed_time_seconds: 1,
        uuid: "tool-progress-unlisted",
      }),
    ).toEqual([{ kind: "ignored" }]);
  });

  test("ignores only schema-validated harmless informational messages", async () => {
    const harness = makeHarness([
      safeRuntimeInitialization,
      {
        type: "system",
        subtype: "notification",
        key: "notice",
        text: "harmless",
        priority: "low",
        uuid: "2",
        session_id: "session-1",
      },
      {
        type: "system",
        subtype: "informational",
        content: "display only",
        level: "notice",
        tool_use_id: "tool-1",
        uuid: "3",
        session_id: "session-1",
      },
      { type: "prompt_suggestion", suggestion: "next", uuid: "4", session_id: "session-1" },
      {
        type: "system",
        subtype: "thinking_tokens",
        estimated_tokens: 1200,
        estimated_tokens_delta: -40,
        user_message_uuid: "c2f2c1b6-1a0c-4c3a-9a4e-2f2c1b6a1a0c",
        session_id: "session-1",
        uuid: "d6e9c8f1-8c2b-4f0f-9a4b-5e2c1b6a1a0c",
      },
      { type: "keep_alive" },
    ]);

    const messages = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          return yield* Stream.runCollect(query.messages);
        }),
      ),
    );

    expect(messages).toEqual([
      {
        kind: "initialized",
        sessionId: "session-1",
        projectRoot: "/repo",
        model: "claude-sonnet",
        requestedModel: "claude-sonnet",
        permissionMode: "default",
        tools: ["Read", "Grep", "Glob"],
        capabilities: ["interrupt_receipt_v1"],
        runtimeVersion: "2.1.211",
      },
      { kind: "ignored" },
      { kind: "ignored" },
      { kind: "ignored" },
      { kind: "ignored" },
      { kind: "ignored" },
    ]);
  });

  test.each([
    [
      "an authentication failure",
      // Captured from Claude Code 2.1.234 retrying a 401 during a turn.
      {
        type: "system",
        subtype: "api_retry",
        attempt: 1,
        max_retries: 10,
        retry_delay_ms: 581,
        error_status: 401,
        error: "authentication_failed",
        session_id: "session-1",
        uuid: "b441de81-ec9d-4c62-9be9-9a0b09954fbd",
      },
      { retryNumber: 1, maxRetries: 10, delayMs: 581, rateLimited: false },
    ],
    [
      "a rate limit by status",
      {
        type: "system",
        subtype: "api_retry",
        attempt: 3,
        max_retries: 10,
        retry_delay_ms: 4000,
        error_status: 429,
        error: "unknown",
        session_id: "session-1",
        uuid: "retry-429",
      },
      { retryNumber: 3, maxRetries: 10, delayMs: 4000, rateLimited: true },
    ],
    [
      "a rate limit with no status",
      {
        type: "system",
        subtype: "api_retry",
        attempt: 2,
        max_retries: 4,
        retry_delay_ms: 0,
        error_status: null,
        error: "rate_limit",
        session_id: "session-1",
        uuid: "retry-null",
      },
      { retryNumber: 2, maxRetries: 4, delayMs: 0, rateLimited: true },
    ],
  ])(
    "reads a retry note as a retry with its number, limit and wait (%s)",
    async (_, frame, read) => {
      expect(await afterInitialization(frame)).toEqual([
        { kind: "retry", sessionId: "session-1", ...read },
      ]);
    },
  );

  test.each([
    [{ type: "future_information", detail: "not allowlisted" }],
    [
      {
        type: "system",
        subtype: "permission_denied",
        tool_name: "Read",
        tool_use_id: "tool-1",
        message: "denied",
        uuid: "5",
        session_id: "session-1",
      },
    ],
    [
      {
        type: "system",
        subtype: "worker_shutting_down",
        reason: "host_exit",
        uuid: "6",
        session_id: "session-1",
      },
    ],
    [
      {
        type: "system",
        subtype: "informational",
        content: "blocking",
        level: "warning",
        prevent_continuation: true,
        uuid: "7",
        session_id: "session-1",
      },
    ],
    // A retry note whose counters are not whole numbers of at least 1, or
    // whose wait is not a number, says nothing a retry row could show.
    [
      {
        type: "system",
        subtype: "api_retry",
        attempt: -1,
        max_retries: 10.5,
        retry_delay_ms: 581,
        uuid: "8",
        session_id: "session-1",
      },
    ],
    [
      {
        type: "system",
        subtype: "api_retry",
        attempt: 1,
        max_retries: 10,
        retry_delay_ms: -5,
        uuid: "9",
        session_id: "session-1",
      },
    ],
    [
      {
        type: "system",
        subtype: "api_retry",
        attempt: 0,
        max_retries: 10,
        retry_delay_ms: "581",
        uuid: "10",
        session_id: "session-1",
      },
    ],
  ])(
    "drops a message it does not read after initialization and keeps the stream open",
    async (message) => {
      expect(await afterInitialization(message)).toEqual([{ kind: "ignored" }]);
    },
  );

  test("decodes supported assistant and stream variants without forwarding SDK payload objects", async () => {
    const rawToolInput = { path: "/repo/file.ts", nested: { line: 7 } };
    const rawStreamEvent = {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "delta" },
    };
    const messages = await collectMessages([
      safeRuntimeInitialization,
      {
        type: "assistant",
        session_id: "session-1",
        parent_tool_use_id: null,
        message: {
          id: "assistant-1",
          type: "message",
          role: "assistant",
          model: "claude-sonnet",
          container: null,
          context_management: null,
          diagnostics: null,
          stop_details: null,
          stop_reason: "end_turn",
          stop_sequence: null,
          content: [
            { type: "text", text: "hello", citations: null },
            { type: "thinking", thinking: "summary", signature: "private-signature" },
            { type: "redacted_thinking", data: "private-redacted-data" },
            { type: "tool_use", id: "tool-1", name: "Read", input: rawToolInput },
          ],
          usage: {
            input_tokens: 3,
            output_tokens: 4,
            cache_creation_input_tokens: 1,
            cache_read_input_tokens: 2,
          },
        },
      },
      {
        type: "stream_event",
        session_id: "session-1",
        parent_tool_use_id: null,
        event: rawStreamEvent,
      },
    ]);

    expect(messages.slice(1)).toEqual([
      {
        kind: "assistant",
        sessionId: "session-1",
        messageId: "assistant-1",
        content: [
          { kind: "text", text: "hello" },
          { kind: "reasoning", text: "summary" },
          { kind: "redacted-reasoning" },
          {
            kind: "tool-use",
            toolUseId: "tool-1",
            toolName: "Read",
            input: { path: "/repo/file.ts", nested: { line: 7 } },
          },
        ],
        usage: {
          inputTokens: 3,
          outputTokens: 4,
          cacheCreationInputTokens: 1,
          cacheReadInputTokens: 2,
        },
      },
      {
        kind: "stream-event",
        sessionId: "session-1",
        event: { kind: "text-delta", index: 0, text: "delta" },
      },
    ]);
    const assistant = messages[1];
    const stream = messages[2];
    if (assistant?.kind !== "assistant" || stream?.kind !== "stream-event") {
      throw new Error("Expected decoded assistant and stream messages.");
    }
    expect(messages[1]).not.toHaveProperty("message");
    expect(messages[2]).not.toHaveProperty("event.type");
    expect(assistant.content).not.toBe(rawToolInput);
    expect(stream.event).not.toBe(rawStreamEvent);
    expect(JSON.stringify(messages)).not.toContain("private-signature");
    expect(JSON.stringify(messages)).not.toContain("private-redacted-data");
  });

  test("normalizes nullable cumulative input usage in a valid message delta", async () => {
    const messages = await collectMessages([
      safeRuntimeInitialization,
      {
        type: "stream_event",
        session_id: "session-1",
        parent_tool_use_id: null,
        event: {
          type: "message_delta",
          delta: {
            container: null,
            stop_details: null,
            stop_reason: "end_turn",
            stop_sequence: null,
          },
          context_management: null,
          usage: {
            input_tokens: null,
            output_tokens: 4,
            cache_creation_input_tokens: null,
            cache_read_input_tokens: null,
          },
        },
      },
    ]);

    expect(messages[1]).toEqual({
      kind: "stream-event",
      sessionId: "session-1",
      event: {
        kind: "message-delta",
        stopReason: "end_turn",
        usage: {
          inputTokens: 0,
          outputTokens: 4,
          cacheCreationInputTokens: 0,
          cacheReadInputTokens: 0,
        },
      },
    });
  });

  test("drops an assistant envelope with a non-assistant role", async () => {
    expect(
      await afterInitialization({
        type: "assistant",
        session_id: "session-1",
        parent_tool_use_id: null,
        message: {
          id: "assistant-1",
          type: "message",
          role: "user",
          model: "claude-sonnet",
          content: [],
          container: null,
          context_management: null,
          diagnostics: null,
          stop_details: null,
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: {
            input_tokens: 1,
            output_tokens: 1,
            cache_creation_input_tokens: null,
            cache_read_input_tokens: null,
          },
        },
      }),
    ).toEqual([{ kind: "ignored" }]);
  });

  test("does not emit replayed prompts, and carries of a tool result only its text for the thread's record", async () => {
    const messages = await collectMessages([
      safeRuntimeInitialization,
      {
        type: "user",
        isReplay: true,
        session_id: "session-1",
        parent_tool_use_id: null,
        message: { role: "user", content: "private replayed prompt" },
      },
      {
        type: "user",
        session_id: "session-1",
        parent_tool_use_id: null,
        tool_use_result: { commandOutput: "private structured output" },
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "tool-1",
              is_error: false,
              content: "command output",
            },
          ],
        },
      },
    ]);

    expect(messages.slice(1)).toEqual([
      { kind: "ignored" },
      {
        kind: "tool-results",
        sessionId: "session-1",
        results: [{ toolUseId: "tool-1", isError: false, text: "command output" }],
      },
    ]);
    expect(JSON.stringify(messages)).not.toContain("private replayed prompt");
    expect(JSON.stringify(messages)).not.toContain("private structured output");
  });

  test("skips an assistant content block it does not know without reflecting its payload", async () => {
    const messages = await afterInitialization({
      type: "assistant",
      session_id: "session-1",
      parent_tool_use_id: null,
      message: {
        id: "assistant-1",
        type: "message",
        role: "assistant",
        model: "claude-sonnet",
        container: null,
        context_management: null,
        diagnostics: null,
        stop_details: null,
        stop_reason: "end_turn",
        stop_sequence: null,
        content: [{ type: "future_payload", secret: "private-payload" }],
        usage: {
          input_tokens: 1,
          output_tokens: 1,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        },
      },
    });

    expect(messages).toMatchObject([{ kind: "assistant", messageId: "assistant-1", content: [] }]);
    expect(JSON.stringify(messages)).not.toContain("private-payload");
  });

  const validResult = {
    type: "result",
    subtype: "success",
    session_id: "session-1",
    duration_ms: 10,
    duration_api_ms: 8,
    is_error: false,
    num_turns: 1,
    result: "private raw result",
    stop_reason: null,
    terminal_reason: "completed",
    total_cost_usd: 0.01,
    usage: {
      input_tokens: 3,
      output_tokens: 4,
      cache_creation_input_tokens: 1,
      cache_read_input_tokens: 2,
    },
    modelUsage: {},
    permission_denials: [],
    uuid: "result-1",
  } as const;

  test("reads only the current session's post-result prediction outside the answer stream", async () => {
    const guess = {
      type: "prompt_suggestion",
      session_id: "session-1",
      uuid: "g",
      suggestion: "continue",
    };
    const harness = makeHarness([
      safeRuntimeInitialization,
      { ...guess, suggestion: "too early" },
      validResult,
      { ...guess, session_id: "other", suggestion: "wrong session" },
      guess,
      { ...guess, suggestion: "duplicate" },
    ]);
    const { messages, prediction } = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({
            ...openInput,
            promptSuggestions: true,
          });
          yield* query.send({ text: "Hello" });
          const messages = yield* Stream.runCollect(query.messages);
          const prediction = yield* Effect.promise(async () =>
            query.predictNextMessage?.(new AbortController().signal),
          );
          return { messages, prediction };
        }),
      ),
    );
    expect(harness.invocation?.options.promptSuggestions).toBe(true);
    expect(prediction).toBe("continue");
    expect(JSON.stringify(messages)).not.toContain("continue");
  });

  test.each([
    { name: "new session", before: 0, after: 0.01, expected: 0.01 },
    {
      name: "resumed session including an interrupted turn",
      before: 0.08,
      after: 0.09,
      expected: 0.01,
    },
    { name: "missing baseline", before: undefined, after: 0.09, expected: undefined },
    { name: "reset total", before: 0.08, after: 0.01, expected: undefined },
    { name: "unchanged total", before: 0.08, after: 0.08, expected: 0 },
  ])(
    "attributes only the measured increment for a $name and a runtime turn after it",
    async ({ before, after, expected }) => {
      const harness = makeHarness([
        safeRuntimeInitialization,
        { ...validResult, total_cost_usd: after },
        // A turn the runtime starts by itself, with no prompt of its own.
        { ...validResult, total_cost_usd: after + 0.005 },
      ]);
      harness.query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET = async () => ({
        session: { total_cost_usd: before },
      });
      const messages = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const query = yield* harness.port.openQuery(openInput);
            yield* query.send({ text: "Hello" });
            return yield* Stream.runCollect(query.messages);
          }),
        ),
      );
      const results = messages.filter((message) => message.kind === "result");
      if (expected === undefined) expect(results[0]).not.toHaveProperty("costUsd");
      else expect(results[0]).toHaveProperty("costUsd", expect.closeTo(expected, 10));
      // Its cost is measured from the result before it.
      expect(results[1]).toHaveProperty("costUsd", expect.closeTo(0.005, 10));
    },
  );

  test("stops waiting for cost snapshots after the control fails to answer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const harness = makeHarness();
      const snapshot = vi.fn(() => new Promise<unknown>(() => undefined));
      harness.query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET = snapshot;
      const sent = Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const query = yield* harness.port.openQuery(openInput);
            yield* query.send({ text: "First" });
            if (harness.invocation === undefined) throw new Error("missing query");
            const input = harness.invocation.prompt[Symbol.asyncIterator]();
            yield* Effect.promise(() => input.next());
            yield* query.send({ text: "Second" });
            return yield* Effect.promise(() => input.next());
          }),
        ),
      );
      await vi.advanceTimersByTimeAsync(10_001);
      expect((await sent).value?.message.content).toBe("Second");
      expect(snapshot).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  test("refreshes the cost baseline for each persistent turn after a failed result", async () => {
    const harness = makeHarness();
    let total = 0.08;
    harness.query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET = async () => ({
      session: { total_cost_usd: total },
    });
    harness.query[Symbol.asyncIterator] = async function* () {
      yield safeRuntimeInitialization;
      if (harness.invocation === undefined) throw new Error("missing query");
      let turn = 0;
      for await (const _message of harness.invocation.prompt) {
        total += turn === 0 ? 0.01 : 0.02;
        yield {
          ...validResult,
          total_cost_usd: total,
          ...(turn === 0
            ? {
                subtype: "error_during_execution",
                is_error: true,
                errors: ["failed"],
              }
            : {}),
        };
        turn += 1;
        if (turn === 2) return;
      }
    };
    const costs: number[] = [];
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          yield* query.send({ text: "First" });
          yield* Stream.runForEach(query.messages, (message) =>
            Effect.gen(function* () {
              if (message.kind !== "result") return;
              if (message.costUsd !== undefined) costs.push(message.costUsd);
              if (costs.length === 1) yield* query.send({ text: "Second" });
            }),
          );
        }),
      ),
    );
    expect(costs).toEqual([expect.closeTo(0.01, 10), expect.closeTo(0.02, 10)]);
  });

  const validAssistant = {
    type: "assistant",
    session_id: "session-1",
    parent_tool_use_id: null,
    message: {
      id: "assistant-1",
      type: "message",
      role: "assistant",
      model: "claude-sonnet",
      container: null,
      context_management: null,
      diagnostics: null,
      stop_details: null,
      stop_reason: "end_turn",
      stop_sequence: null,
      content: [{ type: "text", text: "hello", citations: null }],
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    },
  } as const;

  test.each([
    ["assistant parent", { ...validAssistant, parent_tool_use_id: "secret-subagent" }],
    ["assistant type", { ...validAssistant, subagent_type: "secret-subagent" }],
    ["assistant task", { ...validAssistant, task_description: "secret-subagent" }],
    [
      "partial-stream parent",
      {
        type: "stream_event",
        session_id: "session-1",
        parent_tool_use_id: "secret-subagent",
        event: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "secret-subagent" },
        },
      },
    ],
    [
      "tool-progress parent",
      {
        type: "tool_progress",
        session_id: "session-1",
        parent_tool_use_id: "secret-subagent",
        tool_use_id: "tool-1",
        tool_name: "Read",
        elapsed_time_seconds: 1,
        uuid: "tool-progress-subagent",
      },
    ],
    [
      "tool-result parent",
      {
        type: "user",
        session_id: "session-1",
        parent_tool_use_id: "secret-subagent",
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "tool-1", is_error: false }],
        },
      },
    ],
    [
      "tool-result subagent type",
      {
        type: "user",
        session_id: "session-1",
        parent_tool_use_id: null,
        subagent_type: "secret-subagent",
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "tool-1", is_error: false }],
        },
      },
    ],
    [
      "tool-result task description",
      {
        type: "user",
        session_id: "session-1",
        parent_tool_use_id: null,
        task_description: "secret-subagent",
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "tool-1", is_error: false }],
        },
      },
    ],
    [
      "task-start subagent",
      {
        type: "system",
        subtype: "task_started",
        task_id: "task-1",
        description: "secret-subagent",
        subagent_type: "secret-subagent",
        uuid: "task-start-subagent",
        session_id: "session-1",
      },
    ],
    [
      "task-progress subagent",
      {
        type: "system",
        subtype: "task_progress",
        task_id: "task-1",
        description: "secret-subagent",
        subagent_type: "secret-subagent",
        usage: { total_tokens: 1, tool_uses: 0, duration_ms: 1 },
        uuid: "task-progress-subagent",
        session_id: "session-1",
      },
    ],
    [
      "local-workflow type",
      {
        type: "system",
        subtype: "task_started",
        task_id: "task-1",
        description: "secret-subagent",
        task_type: "local_workflow",
        uuid: "task-start-workflow",
        session_id: "session-1",
      },
    ],
    [
      "local-workflow name",
      {
        type: "system",
        subtype: "task_started",
        task_id: "task-1",
        description: "secret-subagent",
        workflow_name: "secret-subagent",
        uuid: "task-start-workflow-name",
        session_id: "session-1",
      },
    ],
    [
      "local-workflow prompt",
      {
        type: "system",
        subtype: "task_started",
        task_id: "task-1",
        description: "secret-subagent",
        prompt: "secret-subagent",
        uuid: "task-start-workflow-prompt",
        session_id: "session-1",
      },
    ],
  ])("drops a frame with %s provenance without reflecting it", async (_label, message) => {
    // The `Agent` call that would start a subagent is refused where the
    // session does not hold the tool, so these frames are only noise.
    const messages = await afterInitialization(message);

    expect(messages).toEqual([{ kind: "ignored" }]);
    expect(JSON.stringify(messages)).not.toContain("secret-subagent");
  });

  test.each([
    [
      "a hidden task start",
      {
        type: "system",
        subtype: "task_started",
        task_id: "task-background",
        description: "secret-background",
        skip_transcript: true,
        uuid: "task-start-background",
        session_id: "session-1",
      },
    ],
    [
      "a workflow task start",
      {
        type: "system",
        subtype: "task_started",
        task_id: "task-background",
        description: "secret-background",
        task_type: "local_workflow",
        uuid: "task-start-workflow",
        session_id: "session-1",
      },
    ],
    [
      "a backgrounded task update",
      {
        type: "system",
        subtype: "task_updated",
        task_id: "task-background",
        patch: { status: "running", is_backgrounded: true },
        uuid: "task-update-background",
        session_id: "session-1",
      },
    ],
    [
      "an open-ended task type",
      {
        type: "system",
        subtype: "task_started",
        task_id: "task-background",
        description: "secret-background",
        task_type: "shell",
        uuid: "task-start-open-ended",
        session_id: "session-1",
      },
    ],
  ])("drops %s without reflecting background payloads", async (_label, message) => {
    const messages = await afterInitialization(message);

    expect(messages).toEqual([{ kind: "ignored" }]);
    expect(JSON.stringify(messages)).not.toContain("secret-background");
  });

  test.each([
    ["assistant", { ...validAssistant, session_id: "other-session" }],
    ["result", { ...validResult, session_id: "other-session" }],
    [
      "tool progress",
      {
        type: "tool_progress",
        session_id: "other-session",
        parent_tool_use_id: null,
        tool_use_id: "tool-1",
        tool_name: "Read",
        elapsed_time_seconds: 1,
        uuid: "tool-progress-1",
      },
    ],
    [
      "status",
      {
        type: "system",
        subtype: "status",
        status: "requesting",
        permissionMode: "default",
        uuid: "status-1",
        session_id: "other-session",
      },
    ],
    [
      "informational",
      {
        type: "system",
        subtype: "informational",
        content: "harmless",
        level: "info",
        uuid: "info-1",
        session_id: "other-session",
      },
    ],
  ])("never applies a post-init %s frame from another session", async (_label, message) => {
    expect(await afterInitialization(message)).toEqual([{ kind: "ignored" }]);
  });

  test.each([
    ["plan", "plan", "bypassPermissions"],
    ["approval-gated", "default", "plan"],
    ["approval-gated", "default", "bypassPermissions"],
    ["full-access", "bypassPermissions", "default"],
  ] as const)(
    "rejects a %s session status that drifts from %s to %s",
    async (executionPolicy, initializedMode, statusMode) => {
      const { sandbox: _sandbox, ...withoutSandbox } = openInput;
      const input =
        executionPolicy === "approval-gated"
          ? openInput
          : ({ ...withoutSandbox, executionPolicy } as const);
      const failed = await failureOf(
        Effect.scoped(
          Effect.gen(function* () {
            const harness = makeHarness([
              { ...safeRuntimeInitialization, permissionMode: initializedMode },
              {
                type: "system",
                subtype: "status",
                status: "requesting",
                permissionMode: statusMode,
                uuid: "status-drift",
                session_id: "session-1",
              },
            ]);
            const query = yield* harness.port.openQuery(input);
            return yield* Stream.runDrain(query.messages);
          }),
        ),
      );

      expect(failed).toEqual({
        category: "protocol",
        message: "Claude returned an unsupported runtime message.",
      });
    },
  );

  test.each([
    ["approval-gated", "default", "default"],
    ["approval-gated", "default", undefined],
    ["plan", "plan", "plan"],
    ["full-access", "bypassPermissions", "bypassPermissions"],
  ] as const)(
    "accepts a %s session status that preserves %s with reported mode %s",
    async (executionPolicy, initializedMode, statusMode) => {
      const { sandbox: _sandbox, ...withoutSandbox } = openInput;
      const input =
        executionPolicy === "approval-gated"
          ? openInput
          : ({ ...withoutSandbox, executionPolicy } as const);
      const messages = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const harness = makeHarness([
              { ...safeRuntimeInitialization, permissionMode: initializedMode },
              {
                type: "system",
                subtype: "status",
                status: "requesting",
                ...(statusMode === undefined ? {} : { permissionMode: statusMode }),
                uuid: "status-stable",
                session_id: "session-1",
              },
            ]);
            const query = yield* harness.port.openQuery(input);
            return yield* Stream.runCollect(query.messages);
          }),
        ),
      );

      expect(messages.at(-1)).toEqual({
        kind: "status",
        sessionId: "session-1",
        status: "requesting",
        ...(statusMode === undefined ? {} : { permissionMode: statusMode }),
      });
    },
  );

  test("goes on when a running session announces itself again, and stops one that widened", async () => {
    const drain = (later: Record<string, unknown>) =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = makeHarness([
            safeRuntimeInitialization,
            { ...safeRuntimeInitialization, ...later },
          ]);
          const query = yield* harness.port.openQuery(openInput);
          return yield* Stream.runDrain(query.messages);
        }),
      );
    await expect(Effect.runPromise(drain({}))).resolves.toBeUndefined();
    expect(await failureOf(drain({ permissionMode: "bypassPermissions" }))).toEqual({
      category: "protocol",
      message: expect.stringContaining("Octant stopped it"),
    });
  });

  test("holds a later announcement to the mode the host moved the session to", async () => {
    const drain = (permissionMode: string) =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = makeHarness([
            safeRuntimeInitialization,
            { ...safeRuntimeInitialization, permissionMode },
          ]);
          const query = yield* harness.port.openQuery(openInput);
          yield* query.setPermissionMode("plan");
          return yield* Stream.runDrain(query.messages);
        }),
      );
    await expect(Effect.runPromise(drain("plan"))).resolves.toBeUndefined();
    expect(await failureOf(drain("default"))).toMatchObject({ category: "protocol" });
  });

  test("opens a Work or Code session outside Strict without a sandbox, and no other", async () => {
    const { sandbox: _sandbox, ...withoutSandbox } = openInput;
    const open = (changes: Partial<ClaudeOpenQueryInput>) =>
      Effect.scoped(
        Effect.map(
          makeHarness().port.openQuery({ ...withoutSandbox, ...changes }),
          () => "opened" as const,
        ),
      );
    for (const mode of ["code", "work"] as const)
      expect(await Effect.runPromise(open({ mode, strict: false }))).toBe("opened");
    for (const refused of [
      { mode: "code", strict: true },
      { mode: "code" },
      { mode: "chat", strict: false },
      { strict: false },
    ] as const)
      expect(await failureOf(open(refused))).toMatchObject({
        category: "invalid-configuration",
        message: "Claude sandbox configuration is invalid.",
      });
  });

  test.each([
    { ...validResult, subtype: "future_result" },
    { ...validResult, terminal_reason: "future_terminal" },
    { ...validResult, terminal_reason: "background_requested" },
    { ...validResult, usage: { ...validResult.usage, output_tokens: Number.NaN } },
    {
      ...validResult,
      permission_denials: [
        { tool_name: "Bash", tool_use_id: "tool-unlisted", tool_input: { command: "pwd" } },
      ],
    },
  ])("always carries a result through, whatever values it does not know", async (message) => {
    expect(await afterInitialization(message)).toMatchObject([
      { kind: "result", sessionId: "session-1", outcome: "success", subtype: "success" },
    ]);
  });

  test.each([
    {
      type: "system",
      subtype: "task_started",
      task_id: "task-1",
      uuid: "task-1",
      session_id: "session-1",
    },
    {
      type: "system",
      subtype: "task_progress",
      task_id: "task-1",
      description: "running",
      usage: { total_tokens: "invalid", tool_uses: 1, duration_ms: 5 },
      uuid: "task-2",
      session_id: "session-1",
    },
  ])("drops a task frame whose fields it cannot read", async (message) => {
    expect(await afterInitialization(message)).toEqual([{ kind: "ignored" }]);
  });

  test("reads a task notification with a status it does not know as the task's end", async () => {
    const messages = await afterInitialization({
      type: "system",
      subtype: "task_notification",
      task_id: "task-1",
      status: "future_status",
      output_file: "/private/output",
      summary: "done",
      uuid: "task-3",
      session_id: "session-1",
    });
    expect(messages).toMatchObject([
      { kind: "task", subtype: "task_notification", taskId: "task-1", status: "future_status" },
    ]);
    expect(JSON.stringify(messages)).not.toContain("/private/output");
  });

  test.each([
    [{ type: "tool_future", payload: "secret" }, "tool"],
    [{ type: "request_future", payload: "secret" }, "request"],
    [{ type: "usage_future", payload: "secret" }, "usage"],
    [{ type: "input_future", payload: "secret" }, "input"],
    [{ type: "terminal_future", payload: "secret" }, "terminal"],
  ])(
    "keeps the stream open when the runtime sends message type %s, which this build does not know",
    async (message, _label) => {
      const messages = await afterInitialization(message);

      expect(messages).toEqual([{ kind: "ignored" }]);
      expect(JSON.stringify(messages)).not.toContain("secret");
    },
  );

  test.each([
    [
      "a malformed slash-command field",
      { ...safeRuntimeInitialization, slash_commands: "secret-command" },
      "Claude returned an unsupported runtime message.",
      "secret-command",
    ],
    [
      "a malformed active output style",
      { ...safeRuntimeInitialization, output_style: null },
      "Claude returned an unsupported runtime message.",
      "secret-style",
    ],
  ])(
    "rejects %s from the runtime initialization stream",
    async (_name, message, failureMessage, secret) => {
      const harness = makeHarness([message]);

      const failed = await failureOf(
        Effect.scoped(
          Effect.gen(function* () {
            const query = yield* harness.port.openQuery(openInput);
            return yield* Stream.runDrain(query.messages);
          }),
        ),
      );

      expect(failed).toEqual({ category: "protocol", message: failureMessage });
      expect(JSON.stringify(failed)).not.toContain(secret);
      expect(harness.query.close).toHaveBeenCalledOnce();
    },
  );

  test("accepts the runtime's built-in agents, skills, commands, and a sorted tool list", async () => {
    const harness = makeHarness([
      {
        ...safeRuntimeInitialization,
        agents: ["Explore", "Plan", "general-purpose"],
        skills: ["user-skill"],
        plugins: [{ name: "inert-plugin", path: "/plugins/inert" }],
        slash_commands: ["clear", "compact", "config"],
        tools: ["Glob", "Grep", "Read"],
        output_style: "Explanatory",
      },
    ]);

    const first = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          return yield* Stream.runHead(query.messages);
        }),
      ),
    );

    expect(first._tag === "Some" ? first.value.kind : undefined).toBe("initialized");
  });

  test("accepts a runtime that holds fewer tools than were requested", async () => {
    const harness = makeHarness([{ ...safeRuntimeInitialization, tools: ["Read", "Grep"] }]);

    const first = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          return yield* Stream.runHead(query.messages);
        }),
      ),
    );

    expect(
      first._tag === "Some" && first.value.kind === "initialized" ? first.value.tools : undefined,
    ).toEqual(["Read", "Grep"]);
  });

  test("skips the runtime's goal, compaction, and command notes that precede initialization", async () => {
    const harness = makeHarness([
      { type: "active_goal", value: null, uuid: "note-1", session_id: "session-1" },
      {
        type: "autocompact_state",
        value: { enabled: true, threshold: 1 },
        uuid: "note-2",
        session_id: "session-1",
      },
      {
        type: "command_lifecycle",
        command_uuid: "message-1",
        state: "queued",
        uuid: "note-3",
        session_id: "session-1",
      },
      safeRuntimeInitialization,
    ]);

    const kinds = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          const messages = yield* Stream.runCollect(Stream.take(query.messages, 1));
          return messages.map((message) => message.kind);
        }),
      ),
    );

    expect(kinds).toEqual(["initialized"]);
  });

  // Recorded from Claude Code 2.1.300 resuming a session with `/compact` as its
  // first input; ids are the fixture's, and the frame's `unifiedWindows` is cut
  // where the recording was.
  const compactingStatus = {
    type: "system",
    subtype: "status",
    status: "compacting",
    session_id: "session-1",
    uuid: "7b0dd48f-ec15-43d3-b646-66525e4ad901",
  };
  const rateLimitFrame = {
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed",
      resetsAt: 1792082400,
      rateLimitType: "five_hour",
      overageStatus: "rejected",
      overageDisabledReason: "org_level_disabled",
      isUsingOverage: false,
      unifiedWindows: { five_hour: { utilization: 0.54, resetsAt: 1792082400 } },
    },
    uuid: "rate-limit-1",
    session_id: "session-1",
  };

  async function refusalOf(output: readonly unknown[]) {
    const harness = makeHarness(output);
    return Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          return yield* Effect.flip(Stream.runDrain(query.messages));
        }),
      ),
    );
  }

  test("delivers the status and rate-limit notes a resumed compaction sends before initializing, after the initialized message", async () => {
    const messages = await collectMessages([
      compactingStatus,
      rateLimitFrame,
      safeRuntimeInitialization,
      {
        type: "system",
        subtype: "compact_boundary",
        compact_metadata: { trigger: "manual", pre_tokens: 48_000, post_tokens: 6_000 },
        uuid: "boundary-1",
        session_id: "session-1",
      },
      {
        type: "system",
        subtype: "status",
        status: null,
        compact_result: "success",
        uuid: "status-2",
        session_id: "session-1",
      },
    ]);

    expect(messages.map((message) => message.kind)).toEqual([
      "initialized",
      "status",
      "rate-limit",
      "compaction",
      "status",
    ]);
    expect(messages[1]).toEqual({ kind: "status", sessionId: "session-1", status: "compacting" });
    expect(messages[2]).toMatchObject({
      kind: "rate-limit",
      sessionId: "session-1",
      status: "allowed",
      rateLimitType: "five_hour",
    });
  });

  test("refuses a note before initialization that names another session", async () => {
    const failed = await refusalOf([
      { ...compactingStatus, session_id: "session-2" },
      safeRuntimeInitialization,
    ]);

    expect(failed).toMatchObject({ category: "protocol" });
  });

  test("drops a message the runtime only sends once initialized when it comes earlier", async () => {
    const messages = await collectMessages([
      {
        type: "system",
        subtype: "compact_boundary",
        compact_metadata: { trigger: "manual", pre_tokens: 48_000 },
        uuid: "boundary-1",
        session_id: "session-1",
      },
      safeRuntimeInitialization,
    ]);

    expect(messages.map((message) => message.kind)).toEqual(["initialized"]);
  });

  test.each([
    {
      name: "an enabled compaction point inside its window",
      answer: async () => ({
        isAutoCompactEnabled: true,
        autoCompactThreshold: 167_000,
        maxTokens: 200_000,
      }),
      expected: 167_000,
    },
    {
      name: "compaction switched off",
      answer: async () => ({
        isAutoCompactEnabled: false,
        autoCompactThreshold: 167_000,
        maxTokens: 200_000,
      }),
      expected: undefined,
    },
    {
      name: "a runtime that omits the threshold",
      answer: async () => ({ isAutoCompactEnabled: true, maxTokens: 200_000 }),
      expected: undefined,
    },
    {
      name: "a threshold outside its own window",
      answer: async () => ({
        isAutoCompactEnabled: true,
        autoCompactThreshold: 250_000,
        maxTokens: 200_000,
      }),
      expected: undefined,
    },
    {
      name: "a threshold that is a share of the window rather than tokens",
      answer: async () => ({
        isAutoCompactEnabled: true,
        autoCompactThreshold: 0.835,
        maxTokens: 200_000,
      }),
      expected: undefined,
    },
    {
      name: "a runtime that refuses the request",
      answer: async () => {
        throw new Error("unsupported control request");
      },
      expected: undefined,
    },
    {
      name: "a runtime that never answers",
      answer: () => new Promise<unknown>(() => undefined),
      expected: undefined,
    },
  ])(
    "reads the runtime's compaction point when it answers with $name",
    async ({ answer, expected }) => {
      const harness = makeHarness();
      harness.query.getContextUsage = answer;
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const opened = Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const query = yield* harness.port.openQuery(openInput);
              return query.initialization.autoCompactThreshold;
            }),
          ),
        );
        await vi.advanceTimersByTimeAsync(3_500);
        expect(await opened).toBe(expected);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  test("reports no compaction point from a runtime that cannot be asked", async () => {
    const harness = makeHarness();

    const threshold = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          return query.initialization.autoCompactThreshold;
        }),
      ),
    );

    expect(threshold).toBeUndefined();
  });

  describe("context breakdown", () => {
    // Claude Code 2.1.287 answered a context-usage request with these
    // categories (observed live); the answer also lists memory file paths and
    // skill names, which must never leave the port.
    const observedAnswer = {
      categories: [
        { name: "System prompt", tokens: 142, color: "promptBorder", kind: "used" },
        { name: "System tools", tokens: 17_946, color: "inactive", kind: "used" },
        {
          name: "System tools (deferred)",
          tokens: 19_824,
          color: "inactive",
          isDeferred: true,
          kind: "deferred",
        },
        { name: "MCP tools", tokens: 900, color: "cyan", kind: "used" },
        { name: "Memory files", tokens: 16_270, color: "claude", kind: "used" },
        { name: "Skills", tokens: 2_511, color: "warning", kind: "used" },
        { name: "Messages", tokens: 10, color: "purple", kind: "used" },
        { name: "Autocompact buffer", tokens: 33_000, color: "inactive", kind: "buffer" },
        { name: "Free space", tokens: 930_121, color: "promptBorder", kind: "free" },
      ],
      totalTokens: 37_779,
      maxTokens: 1_000_000,
      memoryFiles: [
        { path: "/Users/someone/private/AGENTS.md", type: "Project", tokens: 8_690 },
        { path: "/Users/someone/private/CLAUDE.md", type: "Project", tokens: 16 },
      ],
      mcpTools: [
        { name: "a", serverName: "octant", tokens: 450, isLoaded: true },
        { name: "b", serverName: "octant", tokens: 450, isLoaded: true },
        { name: "c", serverName: "octant", tokens: 0, isLoaded: false },
      ],
      agents: [],
      skills: {
        totalSkills: 17,
        includedSkills: 17,
        tokens: 2_511,
        skillFrontmatter: [{ name: "private-skill-name", source: "built-in", tokens: 482 }],
      },
      isAutoCompactEnabled: true,
      autoCompactThreshold: 967_000,
    };

    async function settledTurn(answer: (() => Promise<unknown>) | undefined) {
      const harness = makeHarness([safeRuntimeInitialization, validResult]);
      if (answer !== undefined) harness.query.getContextUsage = answer;
      const messages = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const query = yield* harness.port.openQuery(openInput);
            return yield* Stream.runCollect(query.messages);
          }),
        ),
      );
      return messages.find((message) => message.kind === "result");
    }

    test("attaches the runtime's own categories to the result that settles a turn", async () => {
      const result = await settledTurn(async () => observedAnswer);

      expect(result).toMatchObject({
        kind: "result",
        contextBreakdown: {
          parts: [
            { kind: "system-prompt", tokens: 142, accuracy: "provider-reported" },
            { kind: "system-tools", tokens: 17_946, accuracy: "provider-reported" },
            { kind: "mcp-tools", tokens: 900, accuracy: "provider-reported", count: 2 },
            { kind: "memory-files", tokens: 16_270, accuracy: "provider-reported", count: 2 },
            { kind: "skills", tokens: 2_511, accuracy: "provider-reported", count: 17 },
            { kind: "messages", tokens: 10, accuracy: "provider-reported" },
            { kind: "reserved", tokens: 33_000, accuracy: "provider-reported" },
          ],
          deferred: [{ kind: "system-tools" }, { kind: "mcp-tools", count: 1 }],
        },
      });
      // Free space is the reader's to derive, and paths and names are not data
      // the host carries: only counts leave the lists.
      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain("Free space");
      expect(serialized).not.toContain("private");
    });

    test.each([
      ["a runtime that cannot be asked", undefined],
      [
        "an answer the host cannot read",
        async () => ({ categories: [{ name: "Messages", tokens: -5 }] }),
      ],
      [
        "a runtime that refuses the request",
        async () => {
          throw new Error("unsupported control request");
        },
      ],
    ])("settles the turn without a breakdown for %s", async (_name, answer) => {
      const result = await settledTurn(answer);

      expect(result).toMatchObject({ kind: "result" });
      expect(result).not.toHaveProperty("contextBreakdown");
    });

    test("stops asking after one miss so a slow runtime delays only one turn", async () => {
      const harness = makeHarness([
        safeRuntimeInitialization,
        validResult,
        { ...validResult, uuid: "result-2" },
      ]);
      const answer = vi.fn(() => new Promise<unknown>(() => undefined));
      harness.query.getContextUsage = answer;
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const collected = Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const query = yield* harness.port.openQuery(openInput);
              return yield* Stream.runCollect(query.messages);
            }),
          ),
        );
        await vi.advanceTimersByTimeAsync(10_000);
        const results = (await collected).filter((message) => message.kind === "result");

        expect(results).toHaveLength(2);
        // One ask when the session opened, one at the first result; the second
        // result is not held up by a runtime that already failed to answer.
        expect(answer).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  test("opens a new session under the assigned id and holds the runtime to it", async () => {
    const { resumeSessionId: _resume, ...fresh } = openInput;
    const harness = makeHarness([{ ...safeRuntimeInitialization, session_id: "assigned-1" }]);

    const sessionId = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({ ...fresh, sessionId: "assigned-1" });
          const announced = yield* query.sessionId;
          yield* Stream.runHead(query.messages);
          return announced;
        }),
      ),
    );

    expect(sessionId).toBe("assigned-1");
    expect(harness.invocation?.options.sessionId).toBe("assigned-1");
    expect(harness.invocation?.options).not.toHaveProperty("resume");

    const drifted = makeHarness([{ ...safeRuntimeInitialization, session_id: "other-session" }]);
    const failed = await failureOf(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* drifted.port.openQuery({ ...fresh, sessionId: "assigned-1" });
          return yield* Stream.runDrain(query.messages);
        }),
      ),
    );
    expect(failed).toEqual({
      category: "protocol",
      message: "Claude initialized an unexpected runtime surface.",
    });
    expect(JSON.stringify(failed)).not.toContain("other-session");
  });

  test("accepts the model id the runtime resolved the requested alias to", async () => {
    const harness = makeHarness([{ ...safeRuntimeInitialization, model: "claude-sonnet-4-5" }]);

    const first = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          return yield* Stream.runHead(query.messages);
        }),
      ),
    );

    expect(
      first._tag === "Some" && first.value.kind === "initialized" ? first.value.model : undefined,
    ).toBe("claude-sonnet-4-5");
  });

  test.each([
    ["a widened tool list", { tools: ["Read", "Grep", "Glob", "WebFetch"] }],
    ["an attached MCP server", { mcp_servers: [{ name: "hidden", status: "connected" }] }],
    ["a model outside the requested alias", { model: "hidden-model" }],
  ])("refuses %s as an unexpected runtime surface", async (_name, override) => {
    const harness = makeHarness([{ ...safeRuntimeInitialization, ...override }]);

    const failed = await failureOf(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          return yield* Stream.runDrain(query.messages);
        }),
      ),
    );

    expect(failed).toEqual({
      category: "protocol",
      message: "Claude initialized an unexpected runtime surface.",
    });
    expect(JSON.stringify(failed)).not.toContain("hidden");
  });
});

describe("Claude's full built-in tool set", () => {
  const withheldTools = ["EnterWorktree", "REPL"];

  test("launches with Claude Code's own tool preset less the withheld tools and holds a built-in tool Octant never named", async () => {
    const harness = makeHarness([
      { ...safeRuntimeInitialization, tools: [...safeRuntimeInitialization.tools, "FutureTool"] },
    ]);
    const opened = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({ ...openInput, withheldTools });
          return yield* Stream.runHead(query.messages);
        }),
      ),
    );
    expect(opened._tag === "Some" ? opened.value.kind : undefined).toBe("initialized");
    expect(harness.invocation?.options).toMatchObject({
      tools: { type: "preset", preset: "claude_code" },
      disallowedTools: withheldTools,
      allowedTools: ["Grep", "Glob"],
    });
  });

  test("keeps the person's blocked tools out with disallowedTools in either tool set, and refuses a runtime that still holds one", async () => {
    const blockedTools = ["WebFetch", "mcp__docs__search", "Glob"];
    // A runtime that honoured the block lists none of them.
    const honoured = { ...safeRuntimeInitialization, tools: ["Read", "Grep"] };
    const full = makeHarness([honoured]);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* full.port.openQuery({ ...openInput, withheldTools, blockedTools });
          return yield* Stream.runHead(query.messages);
        }),
      ),
    );
    expect(full.invocation?.options).toMatchObject({
      disallowedTools: [...withheldTools, ...blockedTools],
      allowedTools: ["Grep"],
    });

    const listed = makeHarness([honoured]);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* listed.port.openQuery({ ...openInput, blockedTools });
          return yield* Stream.runHead(query.messages);
        }),
      ),
    );
    expect(listed.invocation?.options).toMatchObject({ disallowedTools: blockedTools });
    expect(listed.invocation?.options.tools).not.toContain("Glob");

    const widened = makeHarness([
      { ...safeRuntimeInitialization, tools: [...safeRuntimeInitialization.tools, "WebFetch"] },
    ]);
    const failed = await failureOf(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* widened.port.openQuery({
            ...openInput,
            withheldTools,
            blockedTools,
          });
          return yield* Stream.runDrain(query.messages);
        }),
      ),
    );
    expect(failed).toMatchObject({ category: "protocol" });
  });

  test("hands Claude Code every setting of a launch", () => {
    const settings = {
      availableModels: ["haiku"],
      disableAllHooks: true,
      autoMemoryEnabled: false,
      autoCompactWindow: 100_000,
      allowedMcpServers: [{ serverName: "docs" }, { serverName: "octant" }],
      deniedMcpServers: [{ serverName: "tracker" }],
      disableClaudeAiConnectors: true,
      env: { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: "1" },
    } as const;
    expect(sdkFlagSettings(settings)).toEqual(settings);
    expect(sdkFlagSettings({})).toEqual({});
  });

  test("keeps the person's own servers they turned off from starting, through the launch's settings, and refuses a runtime that still runs one", async () => {
    const nativeSetup = { toolServers: true } as never;
    const ownServersOff = ["docs"];
    const initialized = (servers: readonly unknown[]) => ({
      ...safeRuntimeInitialization,
      mcp_servers: servers,
    });
    const honoured = makeHarness([initialized([{ name: "tracker", status: "connected" }])]);
    const opened = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* honoured.port.openQuery({
            ...openInput,
            nativeSetup,
            ownServersOff,
          });
          return yield* Stream.runHead(query.messages);
        }),
      ),
    );
    expect(opened._tag === "Some" ? opened.value.kind : undefined).toBe("initialized");
    expect(honoured.invocation?.options.settings).toMatchObject({
      deniedMcpServers: [{ serverName: "docs" }],
    });

    const widened = makeHarness([initialized([{ name: "docs", status: "connected" }])]);
    const failed = await failureOf(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* widened.port.openQuery({
            ...openInput,
            nativeSetup,
            ownServersOff,
          });
          return yield* Stream.runDrain(query.messages);
        }),
      ),
    );
    expect(failed).toMatchObject({ category: "protocol" });
  });

  test("refuses a runtime that holds a withheld tool", async () => {
    const harness = makeHarness([
      { ...safeRuntimeInitialization, tools: [...safeRuntimeInitialization.tools, "REPL"] },
    ]);
    const failed = await failureOf(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({ ...openInput, withheldTools });
          return yield* Stream.runDrain(query.messages);
        }),
      ),
    );
    expect(failed).toEqual({
      category: "protocol",
      message: "Claude initialized an unexpected runtime surface.",
    });
  });

  test("passes a built-in tool Octant never named to its gate and refuses a withheld one first", async () => {
    const canUseTool = vi.fn(async () => ({ behavior: "allow" as const }));
    const preToolUse = vi.fn(async () => ({ behavior: "ask" as const }));
    const harness = makeHarness();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({
            ...openInput,
            withheldTools,
            canUseTool,
            preToolUse,
          });
          yield* Stream.runHead(query.messages);
          const nonReplHook = harness.invocation?.options.hooks.PreToolUse[0]?.hooks[0];
          const replHook = harness.invocation?.options.hooks.PreToolUse[1]?.hooks[0];
          if (nonReplHook === undefined || replHook === undefined) {
            throw new Error("Expected both injected hooks.");
          }
          const signal = new AbortController().signal;
          const call = (toolName: string, toolUseId: string) =>
            Effect.promise(() =>
              (toolName === "REPL" ? replHook : nonReplHook)(
                {
                  hook_event_name: "PreToolUse",
                  session_id: "session-1",
                  cwd: "/repo",
                  tool_name: toolName,
                  tool_input: {},
                  tool_use_id: toolUseId,
                },
                toolUseId,
                { signal },
              ),
            );
          expect(yield* call("FutureTool", "future")).toEqual({
            hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask" },
          });
          expect(yield* call("REPL", "repl")).toMatchObject({
            hookSpecificOutput: { permissionDecision: "deny" },
          });
          expect(preToolUse).toHaveBeenCalledOnce();
        }),
      ),
    );
  });
});

describe("Claude running as itself", () => {
  const ownSetup = {
    subagents: true,
    webTools: true,
    skills: true,
    toolServers: false,
    hooks: true,
    projectCode: false,
  } as const;

  test("reads the subagent tool the runtime announces as Task as the Agent it was asked for", async () => {
    const announced = {
      ...safeRuntimeInitialization,
      tools: ["Task", ...safeRuntimeInitialization.tools],
    };
    // Plan and Chat hold an exact list, so the name is judged against it.
    const opened = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* makeHarness([announced]).port.openQuery({
            ...openInput,
            tools: [...openInput.tools, "Agent"],
            nativeSetup: ownSetup,
          });
          return yield* Stream.runCollect(query.messages);
        }),
      ),
    );
    expect(opened[0]).toMatchObject({
      kind: "initialized",
      tools: ["Agent", ...safeRuntimeInitialization.tools],
    });
  });

  test.each([
    ["never asked for", {}],
    ["withheld from the whole set", { withheldTools: ["Agent"] }],
    ["blocked by the person", { withheldTools: [], blockedTools: ["Agent"] }],
  ])("refuses a runtime that announces a subagent tool %s", async (_name, override) => {
    const failed = await failureOf(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* makeHarness([
            {
              ...safeRuntimeInitialization,
              tools: ["Task", ...safeRuntimeInitialization.tools],
            },
          ]).port.openQuery({ ...openInput, ...override });
          return yield* Stream.runDrain(query.messages);
        }),
      ),
    );
    expect(failed).toEqual({
      category: "protocol",
      message: "Claude initialized an unexpected runtime surface.",
    });
  });

  test("requests Chrome explicitly only for eligible connections and overrides ambient defaults", async () => {
    for (const chrome of [true, false]) {
      const harness = makeHarness([safeRuntimeInitialization]);
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const query = yield* harness.port.openQuery({
              ...openInput,
              ...(chrome ? { chrome: true as const } : {}),
              nativeSetup: { ...ownSetup, toolServers: true },
            });
            yield* Stream.runCollect(query.messages);
          }),
        ),
      );
      expect(harness.invocation?.options.extraArgs).toEqual(
        chrome ? { chrome: null } : { "no-chrome": null },
      );
    }
  });

  test("reads no settings file, skill, or MCP server of the person's own until a session carries their setup", () => {
    expect(claudeNativeQueryOptions(undefined)).toEqual({
      settingSources: [],
      skills: [],
      strictMcpConfig: true,
      settings: {},
    });
    expect(claudeNativeQueryOptions(ownSetup)).toEqual({
      settingSources: ["user"],
      skills: "all",
      strictMcpConfig: true,
      settings: { autoMemoryEnabled: false },
    });
    // Chat and Plan read the account's skills but run none of its hooks.
    expect(claudeNativeQueryOptions({ ...ownSetup, hooks: false }).settings).toEqual({
      disableAllHooks: true,
      autoMemoryEnabled: false,
    });
    // A trusted Project's settings and MCP servers come only with its code.
    expect(claudeNativeQueryOptions({ ...ownSetup, projectCode: true })).toMatchObject({
      settingSources: ["user", "project", "local"],
      strictMcpConfig: false,
    });
  });

  test("starts the account's own MCP servers in an untrusted Project and holds the Project's .mcp.json", () => {
    // Claude Code reads `.mcp.json` only with the `project` source on, so an
    // untrusted Project's servers stay held while the account's start.
    expect(claudeNativeQueryOptions({ ...ownSetup, toolServers: true })).toMatchObject({
      settingSources: ["user"],
      strictMcpConfig: false,
    });
    // With the tool servers off, home settings still load and no server but
    // Octant's starts, a plugin's included.
    expect(
      claudeNativeQueryOptions({ ...ownSetup, skills: false, hooks: false, toolServers: false }),
    ).toEqual({ settingSources: [], skills: [], strictMcpConfig: true, settings: {} });
    expect(
      claudeNativeQueryOptions({ ...ownSetup, skills: false, hooks: false, toolServers: true }),
    ).toEqual({
      settingSources: ["user"],
      skills: [],
      strictMcpConfig: false,
      settings: { disableAllHooks: true, autoMemoryEnabled: false },
    });
  });

  test("starts in Plan only the account servers the person marked, with Octant's own, and no claude.ai connector", () => {
    const planSetup = { ...ownSetup, hooks: false } as const;
    expect(claudeNativeQueryOptions(planSetup, false, ["docs-search"])).toEqual({
      settingSources: ["user"],
      skills: "all",
      strictMcpConfig: false,
      settings: {
        allowedMcpServers: [{ serverName: "docs-search" }, { serverName: "octant" }],
        disableClaudeAiConnectors: true,
        disableAllHooks: true,
        autoMemoryEnabled: false,
      },
    });
    // Nothing marked: no server of the account's starts in Plan.
    expect(claudeNativeQueryOptions(planSetup, false, []).strictMcpConfig).toBe(true);
  });

  test("loads the person's enabled plugins with home settings and runs none of their hooks with hooks off", () => {
    // Enabled plugins load through the `user` source; the empty `plugins`
    // option adds no session plugin folder of Octant's.
    const chat = claudeNativeQueryOptions({ ...ownSetup, hooks: false });
    expect(chat.settingSources).toContain("user");
    expect(chat.settings).toMatchObject({ disableAllHooks: true });
    // A plugin's MCP servers follow the tool-server switch.
    expect(chat.strictMcpConfig).toBe(true);
    const work = claudeNativeQueryOptions({ ...ownSetup, toolServers: true });
    expect(work.settings).not.toHaveProperty("disableAllHooks");
    expect(work.strictMcpConfig).toBe(false);
  });

  test("keeps Claude's own memory working for an account that turned it on while its home settings load", () => {
    expect(claudeNativeQueryOptions(ownSetup, true).settings).toEqual({});
    expect(claudeNativeQueryOptions({ ...ownSetup, hooks: false }, true).settings).toEqual({
      disableAllHooks: true,
    });
  });

  test("reserves the managed question tool for the lead when subagents are enabled", async () => {
    const harness = makeHarness();
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({ ...openInput, nativeSetup: ownSetup });
          yield* Stream.runHead(query.messages);
          yield* query.send({
            text: "Ask me.",
            appManagedTools: [questionTool],
            onAppToolCall: async () => ({ resultJson: "{}", isError: false }),
          });
          const permission = harness.invocation?.options.canUseTool;
          const preTool = harness.invocation?.options.hooks.PreToolUse[0]?.hooks[0];
          if (!permission || !preTool) throw new Error("Expected injected callbacks.");
          const signal = new AbortController().signal;
          const name = `mcp__octant__${questionTool.name}`;
          for (const child of [false, true]) {
            const id = child ? "child-call" : "lead-call";
            const expected = child ? "deny" : "allow";
            expect(
              yield* Effect.promise(() =>
                permission(
                  name,
                  {},
                  {
                    signal,
                    toolUseID: id,
                    requestId: id,
                    ...(child ? { agentID: "child" } : {}),
                  },
                ),
              ),
            ).toMatchObject({ behavior: expected });
            expect(
              yield* Effect.promise(() =>
                preTool(
                  {
                    hook_event_name: "PreToolUse",
                    session_id: "session-1",
                    cwd: "/repo",
                    tool_name: name,
                    tool_input: {},
                    tool_use_id: id,
                    ...(child ? { agent_id: "child" } : {}),
                  },
                  id,
                  { signal },
                ),
              ),
            ).toMatchObject({ hookSpecificOutput: { permissionDecision: expected } });
          }
        }),
      ),
    );
  });

  test("opens the query with the person's own setup and a subagent's call reaches the gate", async () => {
    const canUseTool = vi.fn(async () => ({ behavior: "allow" as const }));
    const preToolUse = vi.fn(async () => ({ behavior: "ask" as const }));
    const harness = makeHarness();
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({
            ...openInput,
            nativeSetup: ownSetup,
            canUseTool,
            preToolUse,
          });
          yield* Stream.runHead(query.messages);
          expect(harness.invocation?.options).toMatchObject({
            settingSources: ["user"],
            skills: "all",
            strictMcpConfig: true,
            settings: { autoMemoryEnabled: false },
          });
          const permission = harness.invocation?.options.canUseTool;
          const preTool = harness.invocation?.options.hooks.PreToolUse[0]?.hooks[0];
          if (permission === undefined || preTool === undefined) {
            throw new Error("Expected injected callbacks.");
          }
          const signal = new AbortController().signal;
          yield* Effect.promise(() =>
            permission(
              "Read",
              { path: "/repo/file.ts" },
              { signal, toolUseID: "tool-child", requestId: "request-child", agentID: "agent-1" },
            ),
          );
          yield* Effect.promise(() =>
            preTool(
              {
                hook_event_name: "PreToolUse",
                session_id: "session-1",
                cwd: "/repo",
                tool_name: "Read",
                tool_input: { path: "/repo/file.ts" },
                tool_use_id: "tool-child",
                agent_id: "agent-1",
              },
              "tool-child",
              { signal },
            ),
          );
          expect(canUseTool).toHaveBeenCalledTimes(1);
          expect(preToolUse).toHaveBeenCalledTimes(1);
        }),
      ),
    );
  });

  test("reads a subagent's reply for the tools it calls only when subagents are on", async () => {
    const childReply = {
      type: "assistant",
      session_id: "session-1",
      parent_tool_use_id: "toolu-agent",
      message: {
        id: "assistant-child",
        type: "message",
        role: "assistant",
        model: "claude-sonnet",
        content: [
          { type: "text", text: "child text Octant never keeps" },
          { type: "tool_use", id: "toolu-search", name: "WebSearch", input: { query: "docs" } },
        ],
      },
    };
    const harness = makeHarness([safeRuntimeInitialization, childReply]);
    const messages = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({
            ...openInput,
            tools: [...openInput.tools, "Agent"],
            nativeSetup: ownSetup,
          });
          return yield* Stream.runCollect(query.messages);
        }),
      ),
    );
    expect(messages[1]).toEqual({
      kind: "child-assistant",
      sessionId: "session-1",
      parentToolUseId: "toolu-agent",
      toolUses: [{ toolUseId: "toolu-search", toolName: "WebSearch", input: { query: "docs" } }],
    });
    expect(JSON.stringify(messages)).not.toContain("child text");

    // Where subagents are off the session holds no tool that starts one, so
    // a reply naming one is dropped and read for nothing.
    expect(await afterInitialization(childReply)).toEqual([{ kind: "ignored" }]);
  });

  test("reads a background command's task lifecycle and the runtime's idle state in any session", async () => {
    const messages = await collectMessages([
      {
        type: "system",
        subtype: "session_state_changed",
        state: "idle",
        session_id: "session-1",
      },
      {
        type: "system",
        subtype: "session_state_changed",
        state: "running",
        session_id: "session-1",
      },
      safeRuntimeInitialization,
      {
        type: "system",
        subtype: "task_started",
        task_id: "bash-1",
        tool_use_id: "toolu-bash",
        description: "npm test",
        task_type: "local_bash",
        uuid: "00000000-0000-4000-8000-0000000000b1",
        session_id: "session-1",
      },
      { type: "system", subtype: "session_state_changed", state: "idle", session_id: "session-1" },
      {
        type: "system",
        subtype: "task_notification",
        task_id: "bash-1",
        tool_use_id: "toolu-bash",
        status: "completed",
        output_file: "/tmp/bash-output",
        summary: "npm test finished",
        skip_transcript: true,
        uuid: "00000000-0000-4000-8000-0000000000b2",
        session_id: "session-1",
      },
    ]);
    // A state reported before initializing still says the runtime reports
    // its state; only the latest of them is kept, after the initialized one.
    expect(messages.slice(1)).toEqual([
      { kind: "session-state", sessionId: "session-1", state: "running" },
      expect.objectContaining({ kind: "task", subtype: "task_started", background: true }),
      { kind: "session-state", sessionId: "session-1", state: "idle" },
      expect.objectContaining({ kind: "task", subtype: "task_notification", taskId: "bash-1" }),
    ]);
    expect(JSON.stringify(messages)).not.toContain("/tmp/bash-output");
  });

  test("reads a subagent's task lifecycle, as the runtime reports it, only when subagents are on", async () => {
    const lifecycle = [
      safeRuntimeInitialization,
      {
        type: "system",
        subtype: "task_started",
        task_id: "task-agent-1",
        tool_use_id: "toolu-agent",
        description: "Read the release notes",
        subagent_type: "general-purpose",
        task_type: "local_agent",
        prompt: "private subagent prompt",
        uuid: "00000000-0000-4000-8000-0000000000a1",
        session_id: "session-1",
      },
      {
        type: "system",
        subtype: "task_progress",
        task_id: "task-agent-1",
        tool_use_id: "toolu-agent",
        description: "Read the release notes",
        subagent_type: "general-purpose",
        usage: { total_tokens: 1200, tool_uses: 2, duration_ms: 900 },
        last_tool_name: "WebFetch",
        uuid: "00000000-0000-4000-8000-0000000000a2",
        session_id: "session-1",
      },
      {
        type: "system",
        subtype: "task_updated",
        task_id: "task-agent-1",
        patch: { status: "running", is_backgrounded: false },
        uuid: "00000000-0000-4000-8000-0000000000a3",
        session_id: "session-1",
      },
      {
        type: "system",
        subtype: "task_notification",
        task_id: "task-agent-1",
        tool_use_id: "toolu-agent",
        status: "completed",
        output_file: "/tmp/agent-output",
        summary: "Found the notes.",
        usage: { total_tokens: 2400, tool_uses: 3, duration_ms: 1800 },
        skip_transcript: false,
        uuid: "00000000-0000-4000-8000-0000000000a4",
        session_id: "session-1",
      },
    ];
    const messages = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* makeHarness(lifecycle).port.openQuery({
            ...openInput,
            tools: [...openInput.tools, "Agent"],
            nativeSetup: ownSetup,
          });
          return yield* Stream.runCollect(query.messages);
        }),
      ),
    );
    expect(messages.slice(1).map((message) => message.kind === "task" && message.subtype)).toEqual([
      "task_started",
      "task_progress",
      "task_updated",
      "task_notification",
    ]);
    expect(JSON.stringify(messages)).not.toContain("private subagent prompt");

    // Where subagents are off the session holds no tool that starts one, so
    // the frame that names one is dropped and its prompt never crosses.
    const withoutSubagents = await collectMessages(lifecycle);
    expect(withoutSubagents[1]).toEqual({ kind: "ignored" });
    expect(JSON.stringify(withoutSubagents)).not.toContain("private");
  });

  test("reads a workflow's task and where each of its agents stands only when subagents are on, keeping its script out", async () => {
    const lifecycle = [
      safeRuntimeInitialization,
      {
        type: "system",
        subtype: "task_started",
        task_id: "workflow-1",
        tool_use_id: "toolu-workflow",
        description: "Review the change",
        task_type: "local_workflow",
        workflow_name: "review",
        prompt: "export const meta = { name: 'private script' }",
        uuid: "00000000-0000-4000-8000-0000000000c1",
        session_id: "session-1",
      },
      {
        type: "system",
        subtype: "task_progress",
        task_id: "workflow-1",
        tool_use_id: "toolu-workflow",
        description: "Find: read the diff",
        usage: { total_tokens: 900, tool_uses: 1, duration_ms: 400 },
        workflow_progress: [
          { type: "workflow_phase", index: 0, title: "Find" },
          {
            type: "workflow_agent",
            index: 0,
            label: "read the diff",
            state: "progress",
            lastToolName: "Read",
            promptPreview: "private agent prompt",
          },
          { type: "workflow_agent", index: 1, label: "check the tests", state: "done" },
        ],
        uuid: "00000000-0000-4000-8000-0000000000c2",
        session_id: "session-1",
      },
      {
        type: "system",
        subtype: "task_notification",
        task_id: "workflow-1",
        tool_use_id: "toolu-workflow",
        status: "completed",
        output_file: "/tmp/workflow-output",
        summary: 'Dynamic workflow "review" completed',
        uuid: "00000000-0000-4000-8000-0000000000c3",
        session_id: "session-1",
      },
    ];
    const messages = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* makeHarness(lifecycle).port.openQuery({
            ...openInput,
            tools: [...openInput.tools, "Agent"],
            nativeSetup: ownSetup,
          });
          return yield* Stream.runCollect(query.messages);
        }),
      ),
    );
    expect(messages.slice(1)).toEqual([
      expect.objectContaining({
        kind: "task",
        subtype: "task_started",
        background: true,
        workflow: { name: "review" },
      }),
      expect.objectContaining({
        kind: "task",
        subtype: "task_progress",
        workflow: {
          agents: [
            { index: 0, label: "read the diff", state: "progress", lastToolName: "Read" },
            { index: 1, label: "check the tests", state: "done" },
          ],
        },
      }),
      expect.objectContaining({ kind: "task", subtype: "task_notification" }),
    ]);
    expect(JSON.stringify(messages)).not.toContain("private");

    // Where subagents are off the session holds no tool that starts one, so
    // the frame that names one is dropped and its prompt never crosses.
    const withoutSubagents = await collectMessages(lifecycle);
    expect(withoutSubagents[1]).toEqual({ kind: "ignored" });
    expect(JSON.stringify(withoutSubagents)).not.toContain("private");
  });

  test("holds a person's or a trusted Project's MCP servers only in a session that loads the Project's code", async () => {
    const withServer = {
      ...safeRuntimeInitialization,
      tools: [...safeRuntimeInitialization.tools, "mcp__linear__search"],
      mcp_servers: [{ name: "linear", status: "connected" }],
    };
    const opened = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* makeHarness([withServer]).port.openQuery({
            ...openInput,
            nativeSetup: { ...ownSetup, projectCode: true },
          });
          return yield* Stream.runCollect(query.messages);
        }),
      ),
    );
    expect(opened[0]).toMatchObject({ kind: "initialized" });

    const refused = await failureOf(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* makeHarness([withServer]).port.openQuery({
            ...openInput,
            nativeSetup: ownSetup,
          });
          return yield* Stream.runDrain(query.messages);
        }),
      ),
    );
    expect(refused).toEqual({
      category: "protocol",
      message: "Claude initialized an unexpected runtime surface.",
    });
  });

  test("passes Code Mode in flag settings.env, gates REPL on its own PreToolUse matcher with block-on-failure, and holds pre-init opt-in notices", async () => {
    const preToolUse = vi.fn(async () => ({ behavior: "own-rules" as const }));
    const optInNotice = {
      type: "system",
      subtype: "notification",
      key: "code-mode-opt-in",
      text: "Code Mode (experimental) isn't available: unsupported model.",
      priority: "high",
      uuid: "u-notice",
      session_id: safeRuntimeInitialization.session_id,
    };
    const harness = makeHarness([optInNotice, safeRuntimeInitialization]);
    const collected = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({
            ...openInput,
            withheldTools: [],
            codeMode: true,
            preToolUse,
          });
          const frames = yield* Stream.runCollect(query.messages);
          const matchers = harness.invocation?.options.hooks.PreToolUse ?? [];
          expect(harness.invocation?.options.settings?.env).toEqual({
            CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: "1",
          });
          expect(matchers).toHaveLength(2);
          expect(matchers[0]).toMatchObject({ onFailure: "block" });
          expect(matchers[0]?.matcher).toBeUndefined();
          expect(matchers[1]).toMatchObject({ matcher: "REPL", onFailure: "block" });

          const signal = new AbortController().signal;
          const nonReplHook = matchers[0]!.hooks[0];
          const replHook = matchers[1]!.hooks[0];
          const replPayload = {
            hook_event_name: "PreToolUse",
            session_id: safeRuntimeInitialization.session_id,
            cwd: openInput.projectRoot,
            tool_name: "REPL",
            tool_input: { code: "1 + 1" },
            tool_use_id: "toolu_repl_1",
          };
          const bashPayload = {
            hook_event_name: "PreToolUse",
            session_id: safeRuntimeInitialization.session_id,
            cwd: openInput.projectRoot,
            tool_name: "Bash",
            tool_input: { command: "echo hi" },
            tool_use_id: "toolu_cc_1",
          };
          // Neither matcher double-fires: non-REPL skips REPL, and REPL matcher runs REPL once.
          yield* Effect.promise(() => nonReplHook(replPayload, "toolu_repl_1", { signal }));
          expect(preToolUse).not.toHaveBeenCalled();
          yield* Effect.promise(() => replHook(replPayload, "toolu_repl_1", { signal }));
          expect(preToolUse).toHaveBeenCalledTimes(1);
          expect(preToolUse).toHaveBeenLastCalledWith(
            expect.objectContaining({ toolName: "REPL", toolUseId: "toolu_repl_1" }),
          );
          yield* Effect.promise(() => replHook(bashPayload, "toolu_cc_1", { signal }));
          expect(preToolUse).toHaveBeenCalledTimes(1);
          yield* Effect.promise(() => nonReplHook(bashPayload, "toolu_cc_1", { signal }));
          expect(preToolUse).toHaveBeenCalledTimes(2);
          expect(preToolUse).toHaveBeenLastCalledWith(
            expect.objectContaining({ toolName: "Bash", toolUseId: "toolu_cc_1" }),
          );
          return [...frames];
        }),
      ),
    );
    expect(collected).toEqual([
      expect.objectContaining({ kind: "initialized" }),
      {
        kind: "notification",
        sessionId: safeRuntimeInitialization.session_id,
        key: "code-mode-opt-in",
        text: "Code Mode (experimental) isn't available: unsupported model.",
      },
    ]);
  });

  test("explicitly suppresses Code Mode in process env, still registers the REPL matcher, and toggles onFailure by blockOnHookFailure", async () => {
    const olderHarness = makeHarness([safeRuntimeInitialization]);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* olderHarness.port.openQuery({
            ...openInput,
            authEnvironment: {
              ...openInput.authEnvironment,
              CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: "1",
            },
          });
          yield* Stream.runHead(query.messages);
          expect(olderHarness.invocation?.options.settings?.env).toBeUndefined();
          expect(olderHarness.invocation?.options.env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE).toBe("0");
          expect(olderHarness.invocation?.options.hooks.PreToolUse).toHaveLength(2);
          expect(olderHarness.invocation?.options.hooks.PreToolUse[0]?.matcher).toBeUndefined();
          expect(olderHarness.invocation?.options.hooks.PreToolUse[0]?.onFailure).toBeUndefined();
          expect(olderHarness.invocation?.options.hooks.PreToolUse[1]?.matcher).toBe("REPL");
          expect(olderHarness.invocation?.options.hooks.PreToolUse[1]?.onFailure).toBeUndefined();
        }),
      ),
    );

    const modernHarness = makeHarness([safeRuntimeInitialization]);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* modernHarness.port.openQuery({
            ...openInput,
            blockOnHookFailure: true,
          });
          yield* Stream.runHead(query.messages);
          expect(modernHarness.invocation?.options.env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE).toBe(
            "0",
          );
          expect(modernHarness.invocation?.options.hooks.PreToolUse).toHaveLength(2);
          expect(modernHarness.invocation?.options.hooks.PreToolUse[0]?.onFailure).toBe("block");
          expect(modernHarness.invocation?.options.hooks.PreToolUse[1]).toMatchObject({
            matcher: "REPL",
            onFailure: "block",
          });
        }),
      ),
    );
  });

  test("drops foreign-session pre-init Code Mode notices without failing fresh or resumed initialization", async () => {
    const foreignNotice = {
      type: "system",
      subtype: "notification",
      key: "code-mode-opt-in",
      text: "Code Mode (experimental) isn't available: foreign session.",
      priority: "high",
      uuid: "u-foreign",
      session_id: "foreign-session",
    };
    const matchingNotice = {
      type: "system",
      subtype: "notification",
      key: "code-mode-opt-in",
      text: "Code Mode (experimental) is on.",
      priority: "high",
      uuid: "u-match",
      session_id: safeRuntimeInitialization.session_id,
    };

    for (const resumeSessionId of [undefined, safeRuntimeInitialization.session_id]) {
      const harness = makeHarness([foreignNotice, matchingNotice, safeRuntimeInitialization]);
      const collected = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const query = yield* harness.port.openQuery({
              ...openInput,
              ...(resumeSessionId === undefined ? {} : { resumeSessionId }),
              codeMode: true,
            });
            return [...(yield* Stream.runCollect(query.messages))];
          }),
        ),
      );
      expect(collected).toEqual([
        expect.objectContaining({
          kind: "initialized",
          sessionId: safeRuntimeInitialization.session_id,
        }),
        {
          kind: "notification",
          sessionId: safeRuntimeInitialization.session_id,
          key: "code-mode-opt-in",
          text: "Code Mode (experimental) is on.",
        },
      ]);
    }
  });

  test("delivers Claude Code's refused Code Mode resume at once, though the session never initializes", async () => {
    const harness = makeHarness([
      {
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        session_id: safeRuntimeInitialization.session_id,
        code_mode_refusal: "code_mode_off",
      },
    ]);
    const collected = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery({
            ...openInput,
            resumeSessionId: safeRuntimeInitialization.session_id,
          });
          return [...(yield* Stream.runCollect(query.messages))];
        }),
      ),
    );
    expect(collected).toEqual([
      {
        kind: "code-mode-resume-refused",
        sessionId: safeRuntimeInitialization.session_id,
        reason: "code_mode_off",
      },
    ]);
  });

  test("fails setPermissionMode when the SDK reports a different effective mode and still accepts omitted payloads", async () => {
    const responses: Array<unknown> = [undefined, {}, { mode: "plan" }, { mode: "default" }];
    let call = 0;
    const harness = makeHarness([safeRuntimeInitialization]);
    harness.query.setPermissionMode.mockImplementation(async () => responses[call++] as never);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          yield* query.setPermissionMode("plan");
          yield* query.setPermissionMode("plan");
          yield* query.setPermissionMode("plan");
          const mismatch = yield* Effect.flip(query.setPermissionMode("plan"));
          expect(mismatch).toMatchObject({
            category: "protocol",
            message: "Claude kept permission mode default instead of plan.",
          });
        }),
      ),
    );
  });

  test("signals onSteerStartedTurn when UserPromptSubmit matches a mid-turn steer, drops folded steers before the next prompt, and reports isResultSettling while awaiting context usage", async () => {
    let releaseContextUsage: (() => void) | undefined;
    let contextUsageCalls = 0;
    let observedSettlingDuringContextUsage = false;
    let readSettling: (() => boolean) | undefined;
    const harness = makeHarness([
      safeRuntimeInitialization,
      {
        type: "result",
        subtype: "success",
        session_id: "session-1",
        total_cost_usd: 0.01,
        usage: { input_tokens: 10, output_tokens: 5 },
        is_error: false,
        result: "ok",
      },
    ]);
    harness.query.getContextUsage = async () => {
      contextUsageCalls += 1;
      if (contextUsageCalls === 1) return undefined;
      observedSettlingDuringContextUsage = readSettling?.() === true;
      await new Promise<void>((resolve) => {
        releaseContextUsage = resolve;
      });
      return undefined;
    };

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const query = yield* harness.port.openQuery(openInput);
          readSettling = () => query.isResultSettling?.() === true;
          const iterator = harness.invocation!.prompt[Symbol.asyncIterator]();
          const promptHook = harness.invocation?.options.hooks.UserPromptSubmit[0]?.hooks[0];
          if (promptHook === undefined) throw new Error("Expected the prompt hook.");
          const signal = new AbortController().signal;
          const submit = (prompt: string) =>
            Effect.promise(() =>
              promptHook(
                { hook_event_name: "UserPromptSubmit", prompt, session_id: "session-1" },
                undefined,
                { signal },
              ),
            );

          // 1. Mid-turn steer that triggers UserPromptSubmit notifies onSteerStartedTurn.
          const steerTurnStarted = vi.fn();
          yield* query.send({
            text: "late steer",
            keepAppTools: true,
            midTurnSteer: true,
            onSteerStartedTurn: steerTurnStarted,
          });
          yield* Effect.promise(() => iterator.next());
          expect(yield* submit("late steer")).toEqual({});
          expect(steerTurnStarted).toHaveBeenCalledTimes(1);

          // 2. Folded mid-turn steer ("continue") is dropped when the next non-steer prompt arrives.
          yield* query.send({
            text: "continue",
            keepAppTools: true,
            midTurnSteer: true,
          });
          yield* Effect.promise(() => iterator.next());
          const contextDelivered = vi.fn();
          yield* query.send({
            text: "continue",
            context: "Fresh turn rules.",
            onContextDelivered: contextDelivered,
          });
          yield* Effect.promise(() => iterator.next());
          expect(yield* submit("continue")).toEqual({
            hookSpecificOutput: {
              hookEventName: "UserPromptSubmit",
              additionalContext: "Fresh turn rules.",
            },
          });
          expect(contextDelivered).toHaveBeenCalledTimes(1);

          // 3. isResultSettling() is true while post-turn context usage is in flight.
          expect(query.isResultSettling?.()).toBe(false);
          const drained = Effect.runPromise(Stream.runDrain(query.messages));
          yield* Effect.promise(async () => {
            while (releaseContextUsage === undefined) {
              await new Promise((resolve) => setTimeout(resolve, 5));
            }
          });
          expect(observedSettlingDuringContextUsage).toBe(true);
          expect(query.isResultSettling?.()).toBe(true);
          releaseContextUsage?.();
          yield* Effect.promise(() => drained);
          expect(query.isResultSettling?.()).toBe(false);
        }),
      ),
    );
  });
});
