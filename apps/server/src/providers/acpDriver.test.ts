import { fileAnswer, questionTool } from "./managedQuestion.test-support";
import {
  decodeProviderInstance,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeProviderSessionId,
  type ProviderFailure,
  type ProviderModelId,
  type ProviderNativeSetup,
  type ProviderResumeCursor,
  type ProviderRuntimeEvent,
  type ProviderToolDefinition,
  type UtcTimestamp,
} from "@octant/contracts";
import { cacheHitRate, deriveTurnMetrics, foldCheckoutTurnUsage } from "@octant/domain";
import { WINDOWS_STRICT_FOLDERLESS_REFUSAL } from "@octant/domain/guardrail-policy";
import { ACP_CLIENT_TOOL_NAMES } from "@octant/provider-sdk";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Effect, Exit, Fiber, Scope, Stream } from "effect";
import { runApprovalAnswerConformance } from "@octant/provider-sdk/conformance";
import { afterAll, describe, expect, it, vi } from "vitest";
import { makeAcpDriver, type AcpClientPort, type AcpDriverOptions } from "./acpDriver";
import type { AcpConnection, AcpProcessPort } from "./acpProcess";
import { makeAcpProcessLive, sanitizeAcpEnvironment } from "./acpProcess";
import { acpProviderProfiles, type AcpProviderKind, type AcpProviderProfile } from "./acpProfiles";
import { addedAcpAgentProfile } from "./addedAcpAgent";
import { AcpFailure, type AcpNewSessionResult, type AcpConfigOptionsResult } from "./acpProtocol";
import {
  createProviderRuntimeLifecyclePort,
  ProviderRuntimeRegistry,
} from "./providerRuntimeRegistry";
import type { ManagedToolAnswer, ManagedToolCallContext } from "./managedMcpTools";
import { holdSecretValue, noteIssuedSecret } from "../process/secretRedaction";
import { redactProviderRuntimeSecrets } from "./secretRedactingDriver";

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000311");
const otherInstanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000312");
const sessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000313");
const modelId = "agent-k2" as ProviderModelId;
const projectRoot = "/tmp/octant-acp-driver";
const managedHome = "/tmp/octant-acp-home";
const binaryPath = "/Users/example/.local/bin/agent";

const kilo = acpProviderProfiles.kilo;
const devin = acpProviderProfiles.devin;
const vibe = acpProviderProfiles["mistral-vibe"];
const kimi = acpProviderProfiles["kimi-code"];
const fx = acpProviderProfiles.fx;
const profiles = Object.values(acpProviderProfiles);

class FakeClient implements AcpClientPort {
  readonly notifications = new Set<Parameters<AcpClientPort["onNotification"]>[0]>();
  readonly requests = new Set<Parameters<AcpClientPort["onRequest"]>[0]>();
  readonly setConfigOption = vi.fn(
    async (
      _sessionId: string,
      configId: string,
      value: string,
    ): Promise<AcpConfigOptionsResult> => ({
      configOptions: this.configOptions.map((option) =>
        option.id === configId ? { ...option, currentValue: value } : option,
      ),
    }),
  );
  readonly call = vi.fn(async () => ({})) as unknown as AcpClientPort["call"];
  readonly respondPermission = vi.fn(async () => undefined);
  readonly respond = vi.fn(async () => undefined);
  readonly reject = vi.fn(async () => undefined);
  readonly closeSession = vi.fn(async () => undefined);
  readonly authenticate = vi.fn(async () => undefined);
  readonly authenticateWith = vi.fn(async (_methodId: string) => ({}));
  readonly startBrowserAuthentication = vi.fn(async () => ({
    attemptId: "provider-attempt-1",
    signInUrl: "https://auth.mistral.example/attempt",
    expiresAt: "2026-07-17T11:00:00.123456Z",
  }));
  readonly completeBrowserAuthentication = vi.fn(async () => undefined);
  availableCommands: string[];
  readonly newSession = vi.fn(async (): Promise<AcpNewSessionResult> => {
    this.emitCommands("agent-session-1");
    return { sessionId: "agent-session-1", configOptions: this.configOptions };
  });
  readonly loadSession = vi.fn(async (sourceSessionId: string) => {
    if (sourceSessionId === "stale") throw new Error("private stale detail");
    return { sessionId: sourceSessionId, configOptions: this.configOptions };
  });
  readonly resumeSession = vi.fn(async (sourceSessionId: string) => {
    if (sourceSessionId === "stale") throw new Error("private stale detail");
    return { sessionId: sourceSessionId, configOptions: this.configOptions };
  });
  readonly prompt = vi.fn(async (sourceSessionId: string) => {
    this.emit({
      kind: "notification",
      method: "session/update",
      params: {
        sessionId: sourceSessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hi" } },
      },
    });
    return { stopReason: "end_turn" };
  });
  readonly notify = vi.fn(async () => undefined);
  readonly configOptions: Array<{
    type: "select";
    id: string;
    name: string;
    currentValue: string;
    options: Array<{ value: string; name: string }>;
  }>;

  constructor(readonly profile: AcpProviderProfile) {
    // Vibe advertises /compact after opening the session.
    this.availableCommands =
      profile.listedCommandsOnly === true
        ? ["compact", "status", "usage", "help"]
        : profile.kind === "mistral-vibe" && profile.compactionVersions?.includes("3.2.0")
          ? ["compact"]
          : [];
    this.configOptions = [
      {
        type: "select",
        id: "model",
        name: "Model",
        currentValue: "agent-k2",
        options: [
          { value: "agent-k2", name: "Agent K2" },
          { value: "agent-k2-thinking", name: "Agent K2 Thinking" },
        ],
      },
      {
        type: "select",
        id: profile.reasoningOptionId,
        name: "Reasoning",
        currentValue: "on",
        options: [
          { value: "off", name: "Off" },
          { value: "on", name: "On" },
        ],
      },
      {
        type: "select",
        id: "mode",
        name: "Mode",
        currentValue: "default",
        // Offer every mode the profile can select, as a real agent does.
        options: [
          ...new Set(
            ["default"].concat(
              (["chat", "work", "code"] as const).flatMap((mode) =>
                (["approval-gated", "plan", "full-access"] as const).map((policy) =>
                  profile.sessionMode(mode, policy),
                ),
              ),
            ),
          ),
        ].map((value) => ({ value, name: value })),
      },
    ];
  }

  emitCommands(sourceSessionId: string) {
    if (
      this.profile.listedCommandsOnly !== true &&
      this.profile.kind !== "mistral-vibe" &&
      this.profile.kind !== "antigravity"
    )
      return;
    this.emit({
      kind: "notification",
      method: "session/update",
      params: {
        sessionId: sourceSessionId,
        update: {
          sessionUpdate: "available_commands_update",
          availableCommands: this.availableCommands.map((name) => ({ name, description: name })),
        },
      },
    });
  }
  onNotification(listener: Parameters<AcpClientPort["onNotification"]>[0]) {
    this.notifications.add(listener);
    return () => this.notifications.delete(listener);
  }
  onRequest(listener: Parameters<AcpClientPort["onRequest"]>[0]) {
    this.requests.add(listener);
    return () => this.requests.delete(listener);
  }
  emit(message: Parameters<Parameters<AcpClientPort["onNotification"]>[0]>[0]) {
    for (const listener of this.notifications) listener(message);
  }
  request(message: Parameters<Parameters<AcpClientPort["onRequest"]>[0]>[0]) {
    for (const listener of this.requests) listener(message);
  }
}

function permissionRequest(
  id: string,
  toolCallId: string,
  options: ReadonlyArray<{ optionId: string; name: string; kind: string }> = [
    { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
    { optionId: "reject_once", name: "Reject", kind: "reject_once" },
  ],
) {
  return {
    kind: "request" as const,
    id,
    method: "session/request_permission" as const,
    params: {
      sessionId: "agent-session-1",
      toolCall: {
        toolCallId,
        title: "Write fixture file",
        kind: "edit" as const,
        rawInput: { path: "/tmp/acp-project/fixture.txt", content: "kept out of the reviewer" },
      },
      options: [...options],
    },
  };
}

const allowAlwaysOptions = [
  { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
  { optionId: "allow_always", name: "Always allow", kind: "allow_always" },
  { optionId: "reject_once", name: "Reject", kind: "reject_once" },
];

function fixture(
  profile: AcpProviderProfile,
  overrides: Partial<
    Pick<
      AcpDriverOptions,
      | "authentication"
      | "googleCloud"
      | "managedToolsBridgeFactory"
      | "permissionPersistence"
      | "process"
      | "usageLimitAfterRefusal"
    >
  > & {
    readonly authMethods?: ReadonlyArray<{ readonly id: string }>;
    readonly mcpHttp?: boolean;
    readonly nativeResume?: boolean;
    readonly runtimeVersion?: string;
  } = {},
) {
  const client = new FakeClient(profile);
  const starts: Array<Record<string, unknown>> = [];
  let active = 0;
  let peakActive = 0;
  let released = 0;
  const connection = {
    version: overrides.runtimeVersion ?? "7.4.11",
    pid: 311,
    root: managedHome,
    initialized: {
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: { image: true, audio: false, embeddedContext: true },
        sessionCapabilities: {
          list: {},
          ...(overrides.nativeResume === true ? { resume: {} } : {}),
        },
        ...(overrides.mcpHttp === true ? { mcpCapabilities: { http: true } } : {}),
      },
      authMethods: overrides.authMethods ?? [{ id: "provider-auth" }],
      agentInfo: { name: profile.process.agentName, version: "0.0.0-dev" },
    },
    acp: {} as AcpConnection["acp"],
    exited: new Promise<void>(() => undefined),
  } satisfies AcpConnection;
  const processPort: AcpProcessPort = {
    start: (input) => {
      const { profile: _profile, ...rest } = input;
      starts.push(rest);
      return Effect.acquireRelease(
        Effect.sync(() => {
          active += 1;
          peakActive = Math.max(peakActive, active);
          return { ...connection, root: input.root };
        }),
        () =>
          Effect.sync(() => {
            active -= 1;
            released += 1;
          }),
      );
    },
  };
  const credentialResolver = {
    has: vi.fn(async () => true),
    resolve: vi.fn(async () => "secret-provider-key"),
  };
  const registry = new ProviderRuntimeRegistry();
  const driver = makeAcpDriver({
    profile,
    instanceId,
    binaryPath,
    managedHome,
    process: processPort,
    runtimeRegistry: registry,
    runtimeLifecycle: createProviderRuntimeLifecyclePort(registry),
    credentialResolver,
    clientFactory: () => client,
    clock: () => "2026-07-17T10:00:00.000Z",
    correlationId: () => "80000000-0000-4000-8000-000000000314",
    requestId: (() => {
      let id = 0;
      return () => `request-${++id}`;
    })(),
    ...(overrides.authentication === undefined ? {} : { authentication: overrides.authentication }),
    ...(overrides.googleCloud === undefined ? {} : { googleCloud: overrides.googleCloud }),
    ...(overrides.managedToolsBridgeFactory === undefined
      ? {}
      : { managedToolsBridgeFactory: overrides.managedToolsBridgeFactory }),
    ...(overrides.permissionPersistence === undefined
      ? {}
      : { permissionPersistence: overrides.permissionPersistence }),
    ...(overrides.process === undefined ? {} : { process: overrides.process }),
    ...(overrides.usageLimitAfterRefusal === undefined
      ? {}
      : { usageLimitAfterRefusal: overrides.usageLimitAfterRefusal }),
  });
  return {
    driver,
    client,
    connection,
    registry,
    starts,
    credentialResolver,
    active: () => active,
    processPort,
    peakActive: () => peakActive,
    released: () => released,
  };
}

describe("Google Antigravity session controls", () => {
  const agy = acpProviderProfiles.antigravity;
  const binding = { instanceId, sessionId, projectRoot, mode: "code" as const, modelId };
  const source = { driverKind: "antigravity" as const, value: "session-1", binding };
  const input = {
    ...binding,
    sessionId: decodeProviderSessionId("80000000-0000-4000-8000-000000000315"),
    source,
    anchor: "step-2",
  };
  function session(runtimeVersion = "1.5.30") {
    const f = fixture(agy, { runtimeVersion, nativeResume: true });
    Object.assign(f.connection.initialized.agentCapabilities.sessionCapabilities, {
      fork: {},
      close: {},
    });
    const post = (id: string, update: Record<string, unknown> & { sessionUpdate: string }) =>
      f.client.emit({
        kind: "notification",
        method: "session/update",
        params: { sessionId: id, update },
      });
    return { ...f, post };
  }
  it("changes the model and applies its live thought level without starting a new conversation", async () => {
    const { driver, client } = session();
    const next = "agent-k2-thinking" as ProviderModelId;
    client.configOptions[1]!.id = "thought_level";
    const probe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(probe.capabilities).toMatchObject({
      modelSwitch: "supported",
      sessionRollback: "supported",
    });
    expect(probe.models[1]?.options).toMatchObject([
      { id: "thought_level", values: ["off", "on"] },
    ]);
    client.setConfigOption.mockImplementation(async (_session, id, value) => {
      client.configOptions.find((item) => item.id === id)!.currentValue = value;
      return { configOptions: client.configOptions };
    });
    client.setConfigOption.mockClear();
    const changed = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          return yield* connection.resume({
            sessionId,
            resumeCursor: source,
            modelId: next,
            modelOptionValues: { thought_level: "off" },
            executionPolicy: "approval-gated",
          });
        }),
      ),
    );
    expect(client.resumeSession).toHaveBeenCalledWith(source.value, projectRoot);
    expect(client.setConfigOption.mock.calls).toEqual([
      [source.value, "model", next],
      [source.value, "thought_level", "off"],
    ]);
    expect(changed.resumeCursor).toEqual({ ...source, binding: { ...binding, modelId: next } });
  });

  it.each([false, true])(
    "verifies the fork point against the copied turns (copied too much %s)",
    async (extra) => {
      const { driver, client, post } = session();
      client.loadSession.mockImplementation(async (id) => {
        const content = (text: string) => ({ type: "text", text });
        post(id, { sessionUpdate: "user_message_chunk", content: content("first") });
        post(id, {
          sessionUpdate: "agent_message_chunk",
          messageId: input.anchor,
          content: content("answer"),
        });
        if (id === source.value || extra) {
          post(id, { sessionUpdate: "user_message_chunk", content: content("later") });
          post(id, {
            sessionUpdate: "agent_message_chunk",
            messageId: "step-4",
            content: content("later answer"),
          });
        }
        return { sessionId: id, configOptions: client.configOptions };
      });
      vi.mocked(client.call).mockResolvedValue({ sessionId: "forked" });
      if (driver.forkSession === undefined) throw new Error("Missing Antigravity fork port");
      const result = await Effect.runPromise(driver.forkSession(input));
      expect(result).toEqual(
        extra
          ? undefined
          : {
              driverKind: agy.kind,
              value: "forked",
              binding: { ...binding, sessionId: input.sessionId },
            },
      );
      expect(client.call).toHaveBeenCalledWith("session/fork", {
        sessionId: source.value,
        cwd: projectRoot,
        mcpServers: [],
        _meta: { jetbrains: { air: { fork: { version: 1, messageId: input.anchor } } } },
      });
    },
  );

  it("does not send a fork point to earlier releases or a different folder", async () => {
    for (const f of [session("1.5.27"), session()]) {
      if (f.driver.forkSession === undefined) throw new Error("Missing Antigravity fork port");
      const request =
        f.connection.version === "1.5.27"
          ? input
          : {
              ...input,
              projectRoot: "/other",
              worktree: { sourceRoot: projectRoot, current: () => true },
            };
      expect(await Effect.runPromise(f.driver.forkSession(request))).toBeUndefined();
      expect(f.client.loadSession).not.toHaveBeenCalled();
    }
  });

  it("waits for native control discovery and tracks a goal command until its final answer", async () => {
    const { driver, client, post } = session();
    const commands = (id: string) =>
      post(id, {
        sessionUpdate: "available_commands_update",
        availableCommands: [{ name: "goal" }, { name: "compact" }],
      });
    client.newSession.mockImplementationOnce(async () => {
      setTimeout(() => commands("probe"), 10);
      return { sessionId: "probe", configOptions: client.configOptions };
    });
    const probe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(probe.commands?.map((item) => item.name)).toEqual(["goal", "compact"]);
    expect(probe.capabilities.sessionCompaction?.code).toBe("supported");
    client.availableCommands = ["goal"];
    const events = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
          const stream = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(Effect.promise(() => collectTerminal(stream)));
          yield* connection.send({
            sessionId,
            prompt: "/goal diagnose the test",
            context: [{ kind: "instructions", text: "Project facts" }],
            attachments: [],
            tools: [],
          });
          return yield* Fiber.join(collected);
        }),
      ),
    );
    expect(client.prompt).toHaveBeenCalledWith(
      "agent-session-1",
      ["/goal diagnose the test", expect.stringContaining("Project facts")],
      [],
    );
    expect(events.filter((event) => event.kind === "task-progress")).toMatchObject([
      { status: "in-progress", summary: expect.stringContaining("/goal") },
      { status: "completed", summary: expect.stringContaining("/goal") },
    ]);
  });

  it.each([false, true])(
    "compacts a warm session using the latest occupancy (late update %s)",
    async (late) => {
      const { driver, client, post, registry } = session();
      const acquire = { instanceId, projectRoot, mode: "code" as const };
      const start = { sessionId, modelId, executionPolicy: "approval-gated" as const };
      client.prompt
        .mockImplementationOnce(async (id) => {
          post(id, {
            sessionUpdate: "available_commands_update",
            availableCommands: [{ name: "compact" }],
          });
          post(id, { sessionUpdate: "usage_update", used: 1300, size: 10000 });
          return { stopReason: "end_turn" };
        })
        .mockImplementationOnce(async (id) => {
          post(id, { sessionUpdate: "usage_update", used: 900, size: 10000 });
          return { stopReason: "end_turn" };
        });
      try {
        const cursor = await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const connection = yield* driver.acquire(acquire);
              const opened = yield* connection.start(start);
              const events = yield* connection.subscribe;
              const terminal = yield* Effect.forkChild(
                Effect.promise(() => collectTerminal(events)),
              );
              yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
              expect((yield* Fiber.join(terminal)).at(-1)?.kind).toBe("completed");
              yield* connection.stop(sessionId);
              return opened.resumeCursor;
            }),
          ),
        );
        if (!cursor) throw new Error("Missing resume cursor");
        if (late)
          post("agent-session-1", { sessionUpdate: "usage_update", used: 1400, size: 10000 });
        post("unrelated", { sessionUpdate: "usage_update", used: 2000, size: 10000 });
        const result = await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const connection = yield* driver.acquire(acquire);
              yield* connection.resume({ ...start, resumeCursor: cursor });
              if (!connection.compact) throw new Error("Missing compaction");
              return yield* connection.compact({ sessionId, compactionId: "host-operation" });
            }),
          ),
        );
        expect(client.resumeSession).not.toHaveBeenCalled();
        expect(result).toEqual({
          kind: "compacted",
          tokensBefore: late ? 1400 : 1300,
          tokensAfter: 900,
        });
        expect(client.prompt).toHaveBeenLastCalledWith("agent-session-1", "/compact");
      } finally {
        await registry.closeAll();
      }
    },
  );

  it.each([true, false])(
    "compacts only after observing current context occupancy (baseline %s)",
    async (baseline) => {
      const { driver, client, post } = session();
      client.newSession.mockImplementationOnce(async () => {
        const id = "agent-session-1";
        post(id, {
          sessionUpdate: "available_commands_update",
          availableCommands: [{ name: "compact" }],
        });
        if (baseline) post(id, { sessionUpdate: "usage_update", used: 1300, size: 10000 });
        return { sessionId: id, configOptions: client.configOptions };
      });
      client.prompt.mockImplementationOnce(async (id) => {
        post(id, { sessionUpdate: "usage_update", used: 900, size: 10000 });
        return { stopReason: "end_turn" };
      });
      const result = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
            if (connection.compact === undefined)
              throw new Error("Missing Antigravity compaction control");
            return yield* connection.compact({ sessionId, compactionId: "host-operation" });
          }),
        ),
      );
      expect(result).toEqual(
        baseline
          ? { kind: "compacted", tokensBefore: 1300, tokensAfter: 900 }
          : { kind: "refused", reason: "runtime-version-unsupported" },
      );
      expect(client.prompt).toHaveBeenCalledTimes(baseline ? 1 : 0);
    },
  );

  it("sends video bytes only to Gemini with embedded context and keeps the other native inputs", async () => {
    const { driver, client, connection } = session();
    const gemini = "gemini-3.5-flash" as ProviderModelId;
    client.configOptions[0]!.options[0]!.value = gemini;
    Object.assign(connection.initialized.agentCapabilities.promptCapabilities, { audio: true });
    const probe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(probe.models[0]?.inputModalities).toEqual([
      "text",
      "image",
      "audio",
      "document",
      "video",
    ]);
    expect(probe.models[1]?.inputModalities).not.toContain("video");
    const movie = {
      attachmentId: "mov",
      displayName: "clip.mp4",
      mediaType: "video/mp4",
      bytes: new Uint8Array([65, 66, 67]),
    };
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const sessionConnection = yield* driver.acquire({
            instanceId,
            projectRoot,
            mode: "code",
          });
          yield* sessionConnection.start({
            sessionId,
            modelId: gemini,
            executionPolicy: "approval-gated",
          });
          yield* sessionConnection.send({
            sessionId,
            prompt: "describe",
            attachments: [movie],
            tools: [],
          });
        }),
      ),
    );
    expect(client.prompt).toHaveBeenCalledWith(expect.any(String), "describe", [
      {
        type: "resource",
        resource: { uri: "attachment:mov/clip.mp4", mimeType: "video/mp4", blob: "QUJD" },
      },
    ]);
    Object.assign(connection.initialized.agentCapabilities.promptCapabilities, {
      embeddedContext: false,
    });
    const without = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(without.models[0]?.inputModalities).not.toContain("video");
  });

  it("shows native subagent batches, excludes MCP imitations and preserves the final answer anchor", async () => {
    const { driver, client, post } = session();
    client.prompt.mockImplementationOnce(async (id) => {
      for (const external of [true, false]) {
        const toolCallId = external ? "external" : "local";
        post(id, {
          sessionUpdate: "tool_call",
          toolCallId,
          title: "Running invoke_subagent",
          kind: "other",
          _meta: { is_mcp_tool_call: external },
          rawInput: {
            Subagents: [
              { Role: "Reviewer", Prompt: "Check the tests" },
              { Role: "Writer", Prompt: "Review docs" },
            ],
          },
        });
        post(id, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
      }
      post(id, {
        sessionUpdate: "agent_message_chunk",
        messageId: input.anchor,
        content: { type: "text", text: "done" },
      });
      return { stopReason: "end_turn" };
    });
    const events = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
          const stream = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(Effect.promise(() => collectTerminal(stream)));
          yield* connection.send({ sessionId, prompt: "check", attachments: [], tools: [] });
          return yield* Fiber.join(collected);
        }),
      ),
    );
    expect(events.filter((event) => event.kind === "child-agent-activity")).toMatchObject([
      { status: "running", task: expect.stringContaining("Reviewer") },
      { status: "completed" },
    ]);
    expect(events.at(-1)).toMatchObject({ kind: "completed", nativeAnchor: input.anchor });
  });
});

describe("Vibe native model changes", () => {
  const next = "agent-k2-thinking" as ProviderModelId;
  const cursor: ProviderResumeCursor = {
    driverKind: "mistral-vibe",
    value: "saved-vibe",
    binding: { instanceId, sessionId, projectRoot, mode: "code", modelId },
  };

  it("uses each model's thinking levels without changing the probe session's model", async () => {
    const { driver, client } = fixture(vibe, { runtimeVersion: "3.2.0" });
    const choices = client.configOptions.find((option) => option.id === "model")!.options;
    Object.assign(choices[0]!, { _meta: { thinking_levels: [] } });
    Object.assign(choices[1]!, { _meta: { thinking_levels: ["low", "high"] } });
    const probe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(probe.capabilities.modelSwitch).toBe("supported");
    expect(probe.models).toMatchObject([
      { id: modelId, reasoning: "unavailable", options: [] },
      { id: next, options: [{ id: "thinking", values: ["low", "high"] }] },
    ]);
    expect(client.setConfigOption).not.toHaveBeenCalled();
  });

  it("returns a new binding for the same native session and restores it on a cold load", async () => {
    const { driver, client } = fixture(vibe, { runtimeVersion: "3.2.0" });
    const cold = fixture(vibe, { runtimeVersion: "3.2.0" });
    for (const agent of [client, cold.client]) {
      agent.setConfigOption.mockImplementation(async (_session, id, value) => {
        const option = agent.configOptions.find((candidate) => candidate.id === id)!;
        option.currentValue = value;
        return { configOptions: agent.configOptions };
      });
    }
    const changed = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          return yield* connection.resume({
            sessionId,
            resumeCursor: cursor,
            modelId: next,
            modelOptionValues: { thinking: "off" },
            executionPolicy: "approval-gated",
          });
        }),
      ),
    );
    expect(client.loadSession).toHaveBeenCalledWith(cursor.value, projectRoot);
    expect(client.newSession).not.toHaveBeenCalled();
    expect(client.setConfigOption.mock.calls).toEqual([
      [cursor.value, "model", next],
      [cursor.value, "mode", "ask"],
      [cursor.value, "thinking", "off"],
    ]);
    expect(changed.resumeCursor).toEqual({
      ...cursor,
      binding: { ...cursor.binding, modelId: next },
    });
    expect(cursor.binding?.modelId).toBe(modelId);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* cold.driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.resume({
            sessionId,
            resumeCursor: changed.resumeCursor!,
            executionPolicy: "approval-gated",
          });
        }),
      ),
    );
    expect(cold.client.loadSession).toHaveBeenCalledWith(cursor.value, projectRoot);
    expect(cold.client.setConfigOption).toHaveBeenCalledWith(cursor.value, "model", next);
  });

  it.each([
    "older release",
    "missing model",
    "ignored model",
    "lost model",
    "lost on reload",
    "ignored thinking",
  ])("refuses a switch without confirmation (%s)", async (reason) => {
    const { driver, client } = fixture(vibe, {
      runtimeVersion: reason === "older release" ? "3.1.5" : "3.2.0",
    });
    if (reason === "missing model")
      client.configOptions.find((option) => option.id === "model")!.options.pop();
    if (reason === "older release") {
      const probe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
      expect(probe.capabilities.modelSwitch).not.toBe("supported");
    }
    client.setConfigOption.mockImplementation(async (_session, id, value) => {
      const model = client.configOptions.find((option) => option.id === "model")!;
      if (id === "model" && reason !== "ignored model") model.currentValue = value;
      if (id === "mode" && (reason === "lost model" || reason === "lost on reload"))
        model.currentValue = modelId;
      return { configOptions: client.configOptions };
    });
    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          return yield* connection.resume({
            sessionId,
            resumeCursor:
              reason === "lost on reload"
                ? { ...cursor, binding: { ...cursor.binding!, modelId: next } }
                : cursor,
            modelId: next,
            ...(reason === "ignored thinking" ? { modelOptionValues: { thinking: "off" } } : {}),
            executionPolicy: "approval-gated",
          });
        }),
      ),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (reason === "older release" || reason === "missing model")
      expect(client.setConfigOption).not.toHaveBeenCalled();
    expect(client.prompt).not.toHaveBeenCalled();
  });
});

async function withProcessPlatform<T>(
  platform: NodeJS.Platform,
  action: () => Promise<T>,
): Promise<T> {
  const descriptor = Object.getOwnPropertyDescriptor(process, "platform");
  if (descriptor === undefined) throw new Error("Expected a process platform descriptor.");
  Object.defineProperty(process, "platform", { ...descriptor, value: platform });
  try {
    return await action();
  } finally {
    Object.defineProperty(process, "platform", descriptor);
  }
}

async function collectTerminal(
  events: Stream.Stream<ProviderRuntimeEvent, ProviderFailure>,
): Promise<ReadonlyArray<ProviderRuntimeEvent>> {
  return Effect.runPromise(
    Stream.runCollect(
      events.pipe(
        Stream.filter((event) => event.sessionId === sessionId),
        Stream.takeUntil((event) =>
          ["completed", "interrupted", "failed", "waiting"].includes(event.kind),
        ),
      ),
    ).pipe(Effect.map((items) => Array.from(items) as ProviderRuntimeEvent[])),
  );
}

describe("ACP prompt suggestions", () => {
  const text = (value: string) => ({ type: "text", text: value });
  const update = (client: FakeClient, suggestions: unknown, source = "agent-session-1") =>
    client.emit({
      kind: "notification",
      method: "session/update",
      params: {
        sessionId: source,
        update: { sessionUpdate: "prompt_suggestions_update", suggestions },
      },
    });

  it.each(["ordered", "withdrawn", "cancelled"] as const)(
    "takes a single list from the completed turn without sending a prompt (%s)",
    async (scenario) => {
      const { client, driver, starts } = fixture(vibe);
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, mode: "code", projectRoot });
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              nativePromptPrediction: true,
            });
            expect(starts.at(-1)?.clientCapabilities).toMatchObject({ promptSuggestions: true });
            // A loaded session can emit updates before the first user input.
            update(client, [{ prompt: [text("old")] }]);
            // Accepting a new prompt withdraws the previous list. It does
            // not prevent the agent from offering another after the reply.
            client.prompt.mockImplementationOnce(async () => {
              update(client, []);
              return { stopReason: "end_turn" };
            });
            const events = yield* connection.subscribe;
            const terminal = yield* Effect.forkChild(Effect.promise(() => collectTerminal(events)));
            yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
            expect((yield* Fiber.join(terminal)).at(-1)?.kind).toBe("completed");
            const controller = new AbortController();
            const read = connection.predictNextMessage;
            if (!read) throw new Error("Missing prompt reader");
            const answer = read(sessionId, controller.signal);
            if (scenario === "ordered") {
              update(client, []);
              yield* Effect.promise(() => new Promise<void>((done) => setTimeout(done, 250)));
            }
            update(client, [{ prompt: [text("other session")] }], "child");
            if (scenario === "cancelled") controller.abort();
            update(client, [
              { prompt: [text("Run "), text("tests")] },
              {
                prompt: [
                  text("Read "),
                  { type: "resource_link", uri: "file:///note", name: "note" },
                ],
              },
              { prompt: [null] },
              { prompt: [text("   ")] },
              { prompt: [text("Explain")] },
              { prompt: [text("Review")] },
              { prompt: [text("Extra")] },
            ]);
            if (scenario === "withdrawn") update(client, []);
            expect(yield* Effect.promise(() => answer)).toEqual(
              scenario === "ordered" ? ["Run tests", "Explain", "Review"] : undefined,
            );
            expect(yield* Effect.promise(() => read(sessionId, controller.signal))).toBeUndefined();
            expect(client.prompt).toHaveBeenCalledTimes(1);
            yield* connection.stop(sessionId);
          }),
        ),
      );
    },
  );

  it.each([
    { executionPolicy: "approval-gated" },
    { executionPolicy: "plan", nativePromptPrediction: true },
    { executionPolicy: "approval-gated", nativePromptPrediction: true, singleUse: true },
  ] as const)(
    "does not negotiate predictions outside an opted-in interactive turn (%j)",
    async (input) => {
      const { driver, starts } = fixture(vibe);
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, mode: "code", projectRoot });
            yield* connection.start({ sessionId, modelId, ...input });
            expect(starts.at(-1)?.clientCapabilities).not.toHaveProperty("promptSuggestions");
            yield* connection.stop(sessionId);
          }),
        ),
      );
    },
  );
});

describe("requested ACP compaction capability", () => {
  it.each([
    ["3.0.3", true, "unavailable"],
    ["3.2.0", false, "unavailable"],
    ["3.2.0", true, "supported"],
    ["3.2.1", true, "supported"],
  ] as const)(
    "reports compaction on %s only with a matching command (%s)",
    async (runtimeVersion, listed, support) => {
      const f = fixture(vibe, { runtimeVersion });
      if (!listed) f.client.availableCommands = [];
      const probed = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
      expect(probed.capabilities.sessionCompaction).toEqual({
        chat: support,
        work: support,
        code: support,
      });
      expect(probed.capabilities.sessionRollback).toBe("unsupported");
    },
  );
  it("does not advertise compaction from a different scratch session", async () => {
    const f = fixture(vibe, { runtimeVersion: "3.2.0" });
    f.client.newSession.mockImplementationOnce(async () => {
      f.client.emitCommands("other");
      return { sessionId: "ours", configOptions: f.client.configOptions };
    });
    const probed = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    expect(probed.capabilities.sessionCompaction?.code).toBe("unavailable");
  });
  it("requires load, fork and close before advertising native rollback", async () => {
    const f = fixture(vibe, { runtimeVersion: "3.2.0" });
    Object.assign(f.connection.initialized.agentCapabilities.sessionCapabilities, {
      fork: {},
      close: {},
    });
    const probed = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    expect(probed.capabilities.sessionRollback).toBe("supported");
  });
  it.each(["3.0.3", "3.0.4"])(
    "on %s keeps structured compaction receipts out of ordinary turn events and emits one requested boundary",
    async (runtimeVersion) => {
      const f = fixture(
        { ...vibe, compactionVersions: ["3.0.3"], listedCommandsOnly: true },
        { runtimeVersion },
      );
      f.client.prompt.mockImplementationOnce(async (nativeSession) => {
        for (const update of [
          {
            sessionUpdate: "tool_call",
            toolCallId: "compact-receipt",
            kind: "other",
            status: "in_progress",
            title: "Compacting conversation history...",
          },
          {
            sessionUpdate: "tool_call_update",
            toolCallId: "compact-receipt",
            status: "completed",
            title: "Compacted conversation history",
          },
        ])
          f.client.emit({
            kind: "notification",
            method: "session/update",
            params: { sessionId: nativeSession, update },
          });
        return { stopReason: "end_turn" };
      });
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
            const events = yield* connection.subscribe;
            const boundary = yield* events.pipe(
              Stream.take(1),
              Stream.runCollect,
              Effect.forkScoped,
            );
            yield* connection.start({ sessionId, modelId, executionPolicy: "plan", tools: [] });
            const compact = connection.compact;
            if (compact === undefined) throw new Error("Injected verified compaction missing");
            expect(yield* compact({ sessionId, compactionId: "host-operation" })).toEqual({
              kind: "compacted",
            });
            const observed = Array.from(yield* Fiber.join(boundary));
            expect(observed.map((event) => event.kind)).toEqual(["context-compacted"]);
            expect(observed[0]).toMatchObject({ trigger: "requested", sessionId });
            expect(f.client.prompt).toHaveBeenCalledWith("agent-session-1", "/compact");
            const late: ProviderRuntimeEvent[] = [];
            const after = yield* connection.subscribe;
            yield* after.pipe(
              Stream.runForEach((event) =>
                Effect.sync(() => {
                  late.push(event);
                }),
              ),
              Effect.forkScoped,
            );
            f.client.emit({
              kind: "notification",
              method: "session/update",
              params: {
                sessionId: "agent-session-1",
                update: {
                  sessionUpdate: "tool_call_update",
                  toolCallId: "compact-receipt",
                  status: "completed",
                  title: "Compacted conversation history",
                },
              },
            });
            expect(
              (yield* Effect.result(
                connection.send({
                  sessionId,
                  prompt: "competing turn",
                  attachments: [],
                  tools: [],
                }),
              ))._tag,
            ).toBe("Failure");
            yield* Effect.sleep(1);
            expect(late).toEqual([]);
            expect(f.client.prompt).toHaveBeenCalledOnce();
          }),
        ),
      );
    },
  );
  it.each(["2.25.0"])(
    "refuses compaction on %s, older than the release Octant reviewed, before sending the command",
    async (runtimeVersion) => {
      const f = fixture(
        { ...vibe, compactionVersions: ["3.0.3"], listedCommandsOnly: true },
        { runtimeVersion },
      );
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({ sessionId, modelId, executionPolicy: "plan", tools: [] });
            const compact = connection.compact;
            if (compact === undefined) throw new Error("Missing injected port");
            expect(yield* compact({ sessionId, compactionId: "host-operation" })).toEqual({
              kind: "refused",
              reason: "runtime-version-unsupported",
            });
            expect(f.client.prompt).not.toHaveBeenCalled();
          }),
        ),
      );
    },
  );
  it("refuses absent sessions, missing observed commands and simultaneous native turns", async () => {
    const f = fixture({ ...vibe, compactionVersions: ["3.0.3"] }, { runtimeVersion: "3.0.3" });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
          const compact = connection.compact;
          if (compact === undefined) throw new Error("Missing injected port");
          expect(yield* compact({ sessionId, compactionId: "host-operation" })).toEqual({
            kind: "refused",
            reason: "no-session",
          });
          yield* connection.start({ sessionId, modelId, executionPolicy: "plan", tools: [] });
          expect(yield* compact({ sessionId, compactionId: "host-operation" })).toEqual({
            kind: "refused",
            reason: "runtime-version-unsupported",
          });
          f.client.emit({
            kind: "notification",
            method: "session/update",
            params: {
              sessionId: "agent-session-1",
              update: {
                sessionUpdate: "available_commands_update",
                availableCommands: [{ name: "compact" }],
              },
            },
          });
          f.client.prompt.mockImplementationOnce(() => new Promise(() => {}));
          yield* connection.send({ sessionId, prompt: "user turn", tools: [], attachments: [] });
          expect(yield* compact({ sessionId, compactionId: "host-operation" })).toEqual({
            kind: "refused",
            reason: "turn-running",
          });
          expect(f.client.prompt).toHaveBeenCalledOnce();
        }),
      ),
    );
  });
});

describe("supplementary file review capability", () => {
  it("checks current host admission after a cold load before changing native settings", async () => {
    const f = fixture({ ...vibe, fileReviewVersions: ["3.0.3"] }, { runtimeVersion: "3.0.3" });
    let current = true;
    f.client.loadSession.mockImplementationOnce(async () => {
      current = false;
      return { sessionId: "native-saved", configOptions: f.client.configOptions };
    });
    const outcome = Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
          return yield* connection.resume({
            sessionId,
            resumeCursor: {
              driverKind: "mistral-vibe",
              value: "native-saved",
              binding: { instanceId, sessionId, projectRoot, mode: "code", modelId },
            },
            modelId,
            executionPolicy: "plan",
            tools: [],
            current: () => current,
          });
        }),
      ),
    );
    await expect(outcome).rejects.toThrow();
    expect(f.client.setConfigOption).not.toHaveBeenCalled();
    expect(f.active()).toBe(0);
    expect(f.released()).toBe(1);
  });

  it("bounds the owned session-close handshake and joins process release", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture({ ...vibe, fileReviewVersions: ["3.0.3"] }, { runtimeVersion: "3.0.3" });
      f.client.closeSession.mockImplementationOnce(() => new Promise(() => {}));
      const pending = Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.resume({
              sessionId,
              resumeCursor: {
                driverKind: "mistral-vibe",
                value: "native-saved",
                binding: { instanceId, sessionId, projectRoot, mode: "code", modelId },
              },
              modelId,
              executionPolicy: "plan",
              tools: [],
            });
            yield* connection.stop(sessionId);
          }),
        ),
      );
      await vi.waitFor(() => expect(f.client.closeSession).toHaveBeenCalledOnce());
      await vi.advanceTimersByTimeAsync(501);
      await pending;
      expect(f.active()).toBe(0);
      expect(f.released()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it("aborts an owned partial initialization and releases its scope before returning", async () => {
    let entered: (() => void) | undefined;
    const initialized = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let released = 0;
    const f = fixture(
      { ...vibe, fileReviewVersions: ["3.0.3"] },
      {
        runtimeVersion: "3.0.3",
        process: {
          start: () =>
            Effect.gen(function* () {
              yield* Effect.addFinalizer(() =>
                Effect.sync(() => {
                  released += 1;
                }),
              );
              entered?.();
              return yield* Effect.never;
            }),
        },
      },
    );
    const controller = new AbortController();
    const pending = Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
          return yield* connection.resume({
            sessionId,
            resumeCursor: {
              driverKind: "mistral-vibe",
              value: "native-saved",
              binding: { instanceId, sessionId, projectRoot, mode: "code", modelId },
            },
            modelId,
            executionPolicy: "plan",
            tools: [],
          });
        }),
      ),
      { signal: controller.signal },
    );
    await initialized;
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(released).toBe(1);
    expect(f.client.loadSession).not.toHaveBeenCalled();
    expect(f.registry.activeSessionCount(instanceId)).toBe(0);
  });
  it("cancels a suspended cold load, closes its process and ignores a late native reply", async () => {
    const f = fixture({ ...vibe, fileReviewVersions: ["3.0.3"] }, { runtimeVersion: "3.0.3" });
    let finish: (() => void) | undefined;
    f.client.loadSession.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ sessionId: "native-saved", configOptions: f.client.configOptions });
        }),
    );
    const controller = new AbortController();
    const pending = Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
          return yield* connection.resume({
            sessionId,
            resumeCursor: {
              driverKind: "mistral-vibe",
              value: "native-saved",
              binding: { instanceId, sessionId, projectRoot, mode: "code", modelId },
            },
            modelId,
            executionPolicy: "plan",
            tools: [],
          });
        }),
      ),
      { signal: controller.signal },
    );
    await vi.waitFor(() => expect(f.client.loadSession).toHaveBeenCalledOnce());
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(f.active()).toBe(0);
    expect(f.released()).toBe(1);
    expect(f.registry.activeSessionCount(instanceId)).toBe(0);
    finish?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(f.client.setConfigOption).not.toHaveBeenCalled();
    expect(f.client.newSession).not.toHaveBeenCalled();
    expect(f.client.prompt).not.toHaveBeenCalled();
  });
  it("borrows a warm checkpoint exclusively on the original root, model and permission level", async () => {
    const { driver, client, registry } = fixture(vibe, { runtimeVersion: "3.2.0" });
    const acquire = { instanceId, projectRoot, mode: "code" as const };
    const executionPolicy = "approval-gated" as const;
    const resumeCursor = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire(acquire);
          const opened = yield* connection.start({ sessionId, modelId, executionPolicy });
          const events = yield* connection.subscribe;
          const terminal = yield* Effect.forkChild(Effect.promise(() => collectTerminal(events)));
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          yield* Fiber.join(terminal);
          yield* connection.stop(sessionId);
          return opened.resumeCursor;
        }),
      ),
    );
    const review = driver.fileReview;
    if (!review || !resumeCursor) throw new Error("Missing checkpoint reader");
    const args = {
      acquire,
      sessionId,
      resume: { sessionId, modelId, executionPolicy, resumeCursor },
      current: () => true,
      path: "sample.txt",
    };
    const owner = { kind: "agent", turnId: 2 };
    const path = projectRoot + "/sample.txt";
    vi.mocked(client.call).mockImplementation(async (method) => {
      if (method === "_review/state")
        return {
          files: [{ path, regions: [{ kind: "text", decision: "pending", owner, dependsOn: [] }] }],
          scopes: [{ owner, files: [{ path }] }],
        };
      if (method === "_review/hunks") return { hunks: [] };
      if (method === "_review/turnDiff")
        return { status: "modified", baseline: "old", current: "new" };
      if (method === "_review/baseline") return { content: "old" };
      return {};
    });
    expect(
      await Effect.runPromise(
        review.read({ ...args, resume: { ...args.resume, executionPolicy: "full-access" } }),
      ),
    ).toMatchObject({ status: "refused" });
    expect(
      await Effect.runPromise(
        review.read({ ...args, acquire: { ...acquire, projectRoot: "/other" } }),
      ),
    ).toMatchObject({ status: "refused" });
    expect(client.call).not.toHaveBeenCalled();
    expect(review.available?.(resumeCursor)).toBe(true);
    const result = await Effect.runPromise(review.read(args));
    if (result.status !== "ready") throw new Error(result.reason);
    expect(result.decidable).toBe(true);
    expect(
      await Effect.runPromise(
        review.decide({
          ...args,
          signal: new AbortController().signal,
          scopeId: "native-turn:2",
          expected: result.file,
          decision: "approve",
        }),
      ),
    ).toEqual({ status: "applied" });
    expect(client.loadSession).not.toHaveBeenCalled();
    await registry.closeAll();
    expect(review.available?.(resumeCursor)).toBe(false);
    expect(client.call).toHaveBeenLastCalledWith("_review/approve", {
      sessionId: "agent-session-1",
      target: { kind: "scopeFile", owner, path },
    });
  });
  it("never invents a checkpoint on a cold Vibe session", async () => {
    const f = fixture(vibe, { runtimeVersion: "3.2.0" });
    const review = f.driver.fileReview;
    expect(review).toBeDefined();
    if (!review) throw new Error("No native review");
    const answer = await Effect.runPromise(
      review.read({
        sessionId,
        path: "sample.txt",
        current: () => true,
        acquire: { instanceId, projectRoot, mode: "code" },
        resume: {
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          resumeCursor: {
            driverKind: "mistral-vibe",
            value: "agent-session-1",
            binding: { sessionId, modelId, instanceId, projectRoot, mode: "code" },
          },
        },
      }),
    );
    expect(answer).toEqual({ status: "refused", reason: "cold-unavailable" });
    expect(f.client.loadSession).not.toHaveBeenCalled();
    expect(f.client.call).not.toHaveBeenCalled();
  });
  it("allows a source-injected verified profile to refuse an absent session without native calls", async () => {
    const f = fixture({ ...vibe, fileReviewVersions: ["3.0.3"] }, { runtimeVersion: "3.0.3" });
    expect(f.driver.fileReviewReads).toBe(true);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
          const read = connection.readFileReview;
          if (read === undefined) throw new Error("Expected the injected read port");
          expect(yield* read({ sessionId, path: "sample.txt", current: () => true })).toEqual({
            status: "refused",
            reason: "no-session",
          });
          expect(f.client.call).not.toHaveBeenCalled();
          expect(f.client.newSession).not.toHaveBeenCalled();
        }),
      ),
    );
  });
});

describe("verified ACP usage", () => {
  it.each([
    ["start", "end_turn"],
    ["resume", "end_turn"],
    ["start", "cancelled"],
  ] as const)(
    "counts only new tokens after %s with %s and leaves cumulative cost out",
    async (operation, stopReason) => {
      const { driver, client } = fixture(vibe, { runtimeVersion: "3.0.3" });
      const usage = (input: number, output: number) =>
        client.emit({
          kind: "notification",
          method: "session/update",
          params: {
            sessionId: "agent-session-1",
            update: {
              sessionUpdate: "usage_update",
              used: 600,
              size: 200_000,
              cost: { amount: 12, currency: "USD" },
              _meta: { promptTokens: input, completionTokens: output, cachedTokens: 0 },
            },
          },
        });
      client.prompt.mockImplementationOnce(async () => {
        usage(10_200, 2_050);
        usage(10_400, 2_100);
        return {
          stopReason,
          usage: {
            inputTokens: 10_400,
            outputTokens: 2_100,
            totalTokens: 12_500,
            cachedReadTokens: 0,
          },
        };
      });
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const probe = yield* driver.probe({ instanceId });
            expect(probe.capabilities.usage).toBe("supported");
            const initial = async () => {
              usage(10_000, 2_000);
              return { sessionId: "agent-session-1", configOptions: client.configOptions };
            };
            if (operation === "resume") client.loadSession.mockImplementationOnce(initial);
            else client.newSession.mockImplementationOnce(initial);
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            if (operation === "resume") {
              yield* connection.resume({
                sessionId,
                modelId,
                executionPolicy: "full-access",
                resumeCursor: {
                  driverKind: "mistral-vibe",
                  value: "agent-session-1",
                  binding: { instanceId, sessionId, projectRoot, mode: "code", modelId },
                },
              });
            } else yield* connection.start({ sessionId, modelId, executionPolicy: "full-access" });
            const stream = yield* connection.subscribe;
            const collected = yield* Effect.forkChild(
              Effect.promise(() => collectTerminal(stream)),
            );
            yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
            const events = yield* Fiber.join(collected);
            expect(events.at(-1)?.kind).toBe(
              stopReason === "cancelled" ? "interrupted" : "completed",
            );
            expect(
              events
                .filter((event) => event.kind === "usage")
                .map(({ inputTokens, outputTokens, contextWindow, contextTokens, costUsd }) => ({
                  inputTokens,
                  outputTokens,
                  contextWindow,
                  contextTokens,
                  costUsd,
                })),
            ).toEqual([
              {
                inputTokens: 400,
                outputTokens: 100,
                contextWindow: 200_000,
                contextTokens: 600,
                costUsd: undefined,
              },
            ]);
            usage(10_400, 2_100);
            yield* connection.stop(sessionId);
          }),
        ),
      );
    },
  );

  it.each([
    "partial",
    "regressing",
    "missing receipt",
    "malformed receipt",
    "older receipt",
    "newer receipt",
    "wrong initial identity",
    "mixed initial identity",
  ])("settles %s accounting without retaining an earlier partial total", async (scenario) => {
    const { driver, client } = fixture(vibe, { runtimeVersion: "3.0.3" });
    const update = (inputTokens: number, outputTokens: number) => ({
      sessionUpdate: "usage_update",
      used: 600,
      size: 200_000,
      _meta: { promptTokens: inputTokens, completionTokens: outputTokens, cachedTokens: 0 },
    });
    const emit = (value: Readonly<Record<string, unknown>>, source = "agent-session-1") =>
      client.emit({
        kind: "notification",
        method: "session/update",
        params: { sessionId: source, update: value },
      });
    client.newSession.mockImplementationOnce(async () => {
      emit(
        update(1_000, 200),
        scenario === "wrong initial identity" ? "other-session" : "agent-session-1",
      );
      if (scenario === "mixed initial identity") emit(update(1_000, 200), "other-session");
      return { sessionId: "agent-session-1", configOptions: client.configOptions };
    });
    client.prompt.mockImplementationOnce(async () => {
      emit(update(1_200, 250));
      if (scenario === "partial") emit({ sessionUpdate: "usage_update", used: 600, size: 200_000 });
      if (scenario === "regressing") emit(update(1_100, 240));
      emit(update(1_400, 300));
      const inputTokens =
        scenario === "older receipt" ? 1_300 : scenario === "newer receipt" ? 1_500 : 1_400;
      const receipt = {
        inputTokens,
        outputTokens: 300,
        totalTokens: inputTokens + 300,
        cachedReadTokens: 0,
      };
      return {
        stopReason: "end_turn",
        usage:
          scenario === "missing receipt"
            ? undefined
            : scenario === "malformed receipt"
              ? { inputTokens: "bad" }
              : receipt,
      };
    });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "full-access" });
          const stream = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(Effect.promise(() => collectTerminal(stream)));
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          const events = yield* Fiber.join(collected);
          const settlement = deriveTurnMetrics({
            events,
            startedAt: "2026-07-17T10:00:00.000Z",
            endedAt: "2026-07-17T10:00:01.000Z",
          });
          const total = foldCheckoutTurnUsage(
            undefined,
            settlement.usage === undefined ? [] : [settlement.usage],
          );
          if (scenario === "newer receipt") {
            expect(events.filter((event) => event.kind === "usage")).toHaveLength(1);
            expect(total).toMatchObject({ reportedTurns: 1, inputTokens: 500, outputTokens: 100 });
            expect(total).not.toHaveProperty("contextTokens");
          } else {
            expect(events.filter((event) => event.kind === "usage")).toEqual([]);
            expect(settlement.usage).toBeUndefined();
            expect(total).toBeUndefined();
          }
          yield* connection.stop(sessionId);
        }),
      ),
    );
  });

  it("leaves usage unsupported on 3.0.2, older than the release Octant reviewed", async () => {
    const { driver } = fixture(vibe, { runtimeVersion: "3.0.2" });
    const probe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(probe.capabilities.usage).toBe("unsupported");
  });

  it("offers a newer release's reviewed features at every level, marked unverified", async () => {
    const { driver } = fixture(vibe, { runtimeVersion: "3.0.4" });
    const probe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    // Every release Vibe's features were reviewed on is older: usage and
    // forms on 3.0.3, its unadvertised HTTP tools on 2.25.0.
    expect(probe.capabilities).toMatchObject({
      usage: "supported",
      userQuestions: "supported",
      appManagedTools: "supported",
    });
    expect(probe.message).toBe(
      "Mistral Vibe 3.0.4 keeps usage, forms, Octant's tools, its process open between turns, unverified: Octant reviewed them on another release.",
    );
  });

  it.each(["3.0.2", "3.0.3"])(
    "says nothing of an unverified release on the reviewed or older release %s",
    async (runtimeVersion) => {
      const {
        unadvertisedHttpMcpVersions: _tools,
        retainedSessionVersions: _warm,
        ...usageAndForms
      } = vibe;
      const { driver } = fixture(usageAndForms, { runtimeVersion });
      const probe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
      expect(probe.message).toBeUndefined();
    },
  );

  it.each([
    ["full-access", 1],
    ["approval-gated", 1],
  ] as const)(
    "reports a newer release's usage in a %s session as at every level",
    async (executionPolicy, reported) => {
      const { driver, client } = fixture(vibe, { runtimeVersion: "3.0.4" });
      const usage = (input: number, output: number) =>
        client.emit({
          kind: "notification",
          method: "session/update",
          params: {
            sessionId: "agent-session-1",
            update: {
              sessionUpdate: "usage_update",
              used: 600,
              size: 200_000,
              _meta: { promptTokens: input, completionTokens: output, cachedTokens: 0 },
            },
          },
        });
      client.newSession.mockImplementationOnce(async () => {
        usage(10_000, 2_000);
        return { sessionId: "agent-session-1", configOptions: client.configOptions };
      });
      client.prompt.mockImplementationOnce(async () => {
        usage(10_400, 2_100);
        return {
          stopReason: "end_turn",
          usage: {
            inputTokens: 10_400,
            outputTokens: 2_100,
            totalTokens: 12_500,
            cachedReadTokens: 0,
          },
        };
      });
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({ sessionId, modelId, executionPolicy });
            const stream = yield* connection.subscribe;
            const collected = yield* Effect.forkChild(
              Effect.promise(() => collectTerminal(stream)),
            );
            yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
            const events = yield* Fiber.join(collected);
            expect(events.filter((event) => event.kind === "usage")).toHaveLength(reported);
            yield* connection.stop(sessionId);
          }),
        ),
      );
    },
  );
});

describe("standard ACP usage", () => {
  const kilo = acpProviderProfiles.kilo;
  const runTurn = async (driverFixture: ReturnType<typeof fixture>) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driverFixture.driver.acquire({
            instanceId,
            projectRoot,
            mode: "code",
          });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          const stream = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(Effect.promise(() => collectTerminal(stream)));
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          const events = yield* Fiber.join(collected);
          yield* connection.stop(sessionId);
          return events;
        }),
      ),
    );
  const usageUpdate = (client: ReturnType<typeof fixture>["client"], amount: number) =>
    client.emit({
      kind: "notification",
      method: "session/update",
      params: {
        sessionId: "agent-session-1",
        update: {
          sessionUpdate: "usage_update",
          used: 9_000,
          size: 128_000,
          cost: { amount, currency: "USD" },
        },
      },
    });

  it("records an unpinned agent's reply usage with its US-dollar cost and context before it completes", async () => {
    const f = fixture(kilo);
    f.client.prompt.mockImplementationOnce(async () => {
      usageUpdate(f.client, 0.042);
      return {
        stopReason: "end_turn",
        usage: { inputTokens: 1_000, outputTokens: 200, cachedReadTokens: 600, totalTokens: 1_800 },
      };
    });
    const events = await runTurn(f);
    expect(events.map((event) => event.kind)).toEqual(["usage", "completed"]);
    expect(events[0]).toMatchObject({
      kind: "usage",
      inputTokens: 1_600,
      outputTokens: 200,
      cacheReadInputTokens: 600,
      costUsd: 0.042,
      contextTokens: 9_000,
      contextWindow: 128_000,
    });
  });

  it("charges a resumed session's first turn the growth from the cost the agent reported while loading it", async () => {
    const f = fixture(kilo);
    const loaded = async (sourceSessionId: string) => {
      usageUpdate(f.client, 5);
      return { sessionId: sourceSessionId, configOptions: f.client.configOptions };
    };
    f.client.loadSession.mockImplementationOnce(loaded);
    f.client.resumeSession.mockImplementationOnce(loaded);
    f.client.prompt.mockImplementationOnce(async () => {
      usageUpdate(f.client, 5.5);
      return {
        stopReason: "end_turn",
        usage: { inputTokens: 1_000, outputTokens: 200, totalTokens: 1_200 },
      };
    });
    const events = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
          const started = yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
          });
          yield* connection.stop(sessionId);
          if (started.resumeCursor === undefined) throw new Error("Missing resume cursor.");
          yield* connection.resume({
            sessionId,
            resumeCursor: started.resumeCursor,
            executionPolicy: "approval-gated",
          });
          const stream = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(Effect.promise(() => collectTerminal(stream)));
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          const events = yield* Fiber.join(collected);
          yield* connection.stop(sessionId);
          return events;
        }),
      ),
    );
    expect(events.find((event) => event.kind === "usage")).toMatchObject({ costUsd: 0.5 });
  });

  it("records no usage for an unpinned agent whose reply carries none", async () => {
    const f = fixture(kilo);
    f.client.prompt.mockImplementationOnce(async () => {
      usageUpdate(f.client, 0.5);
      return { stopReason: "end_turn" };
    });
    const events = await runTurn(f);
    expect(events.map((event) => event.kind)).toEqual(["completed"]);
  });

  it("keeps the usage a reviewed agent showed before its prompt was rejected", async () => {
    const f = fixture(vibe, { runtimeVersion: "3.0.3" });
    const snapshot = (input: number, output: number) =>
      f.client.emit({
        kind: "notification",
        method: "session/update",
        params: {
          sessionId: "agent-session-1",
          update: {
            sessionUpdate: "usage_update",
            used: 600,
            size: 200_000,
            _meta: { promptTokens: input, completionTokens: output, cachedTokens: 0 },
          },
        },
      });
    f.client.newSession.mockImplementationOnce(async () => {
      snapshot(1_000, 200);
      return { sessionId: "agent-session-1", configOptions: f.client.configOptions };
    });
    f.client.prompt.mockImplementationOnce(async () => {
      snapshot(1_300, 260);
      throw new Error("agent exited");
    });
    const events = await runTurn(f);
    expect(events.map((event) => event.kind)).toEqual(["usage", "failed"]);
    expect(events[0]).toMatchObject({ inputTokens: 300, outputTokens: 60, contextTokens: 600 });
  });
});

describe.each(profiles)("ACP provider driver ($displayName)", (profile) => {
  it("delivers immediate prompt output to every established subscriber", async () => {
    const { driver } = fixture(profile);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "full-access" });
          const first = yield* connection.subscribe;
          const second = yield* connection.subscribe;
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          const outputs = yield* Effect.all(
            [first, second].map((events) =>
              Stream.runCollect(
                events.pipe(Stream.takeUntil((event) => event.kind === "completed")),
              ),
            ),
            { concurrency: "unbounded" },
          ).pipe(Effect.timeout("1 second"));
          expect(Array.from(outputs[0] ?? [])).toEqual(Array.from(outputs[1] ?? []));
          expect(Array.from(outputs[0] ?? []).at(-1)?.kind).toBe("completed");
        }),
      ),
    );
  });

  it("probes through the managed home and discovers models without a prompt", async () => {
    const { driver, client, registry, active, released, starts } = fixture(profile);
    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(result).toMatchObject({
      instanceId,
      readiness: "ready",
      detectedVersion: "7.4.11",
      processState: "stopped",
      models: [
        { id: "agent-k2", displayName: "Agent K2", reasoning: "supported" },
        { id: "agent-k2-thinking", displayName: "Agent K2 Thinking", reasoning: "supported" },
      ],
      capabilities: {
        streaming: "supported",
        resume: "supported",
        interruption: "supported",
        approvals: "supported",
        // This fixture's release is newer than every one a profile's
        // features were reviewed on, so it keeps them, unverified.
        userQuestions:
          profile.elicitationVersions === undefined ? profile.userQuestions : "supported",
        reasoning: "supported",
        usage: "supported",
        fileChanges: "unavailable",
        nativeChildAgents: "unavailable",
        // Mistral Vibe's auto-approve mode is its own reviewer; no other agent has one.
        harnessAutoReview: profile.ownReviewer === true ? "supported" : "unsupported",
        acpClientCapabilities: "supported",
      },
    });
    expect(client.newSession).toHaveBeenCalledOnce();
    expect(client.newSession).toHaveBeenCalledWith(managedHome);
    expect(starts[0]).toMatchObject({
      mode: "chat",
      executionPolicy: "approval-gated",
      purpose: "probe",
    });
    expect(client.prompt).not.toHaveBeenCalled();
    expect(client.authenticate).toHaveBeenCalledTimes(profile.authenticateOnProbe ? 1 : 0);
    if (profile.closesSessions) {
      expect(client.closeSession).toHaveBeenCalledWith("agent-session-1");
    } else {
      expect(client.closeSession).not.toHaveBeenCalled();
    }
    expect(registry.observedState(instanceId)).toEqual(result);
    expect(active()).toBe(0);
    expect(released()).toBe(1);
  });

  it("reports missing provider-owned authentication as actionable unauthenticated state", async () => {
    const { driver, client, active, released } = fixture(profile);
    const rejection = new AcpFailure("remote", "ACP authentication is required.");
    if (profile.authenticateOnProbe) client.authenticate.mockRejectedValueOnce(rejection);
    else client.newSession.mockRejectedValueOnce(rejection);

    const failure = await Effect.runPromise(
      Effect.scoped(Effect.flip(driver.probe({ instanceId }))),
    );
    expect(failure).toEqual({
      category: "unauthenticated",
      reason: "authentication-required",
      message: profile.unauthenticatedMessage,
    });
    expect(failure.message).toContain(profile.displayName);
    expect(active()).toBe(0);
    expect(released()).toBe(1);
  });

  it("keeps a safe stage and installed version when session discovery is refused", async () => {
    const { driver, client } = fixture(profile);
    client.newSession.mockRejectedValueOnce(
      new AcpFailure("remote", "ACP request failed.", "configuration"),
    );

    await expect(
      Effect.runPromise(Effect.scoped(Effect.flip(driver.probe({ instanceId })))),
    ).resolves.toMatchObject({
      category: "provider-failed",
      diagnostic: {
        stage: "model-discovery",
        kind: "protocol-failed",
        detectedVersion: "7.4.11",
        stderrContext: "Provider refused the ACP request because its configuration was invalid.",
      },
    });
  });

  it("does not claim resume when ACP negotiation omits load and resume support", async () => {
    const { driver, connection } = fixture(profile);
    const capabilities = connection.initialized.agentCapabilities as {
      loadSession?: boolean;
      sessionCapabilities?: { list?: object; resume?: object };
    };
    capabilities.loadSession = false;
    capabilities.sessionCapabilities = {};

    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(result.capabilities.resume).toBe("unsupported");
  });

  it("does not claim reasoning when the agent exposes no reasoning option", async () => {
    const { driver, client } = fixture(profile);
    client.newSession.mockImplementationOnce(async () => {
      client.emitCommands("agent-session-plain");
      return {
        sessionId: "agent-session-plain",
        configOptions: client.configOptions.filter(
          (option) => option.id !== profile.reasoningOptionId,
        ),
      };
    });

    client.setConfigOption.mockResolvedValue({
      configOptions: client.configOptions.filter(
        (option) => option.id !== profile.reasoningOptionId,
      ),
    });
    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(result.capabilities.reasoning).toBe("unavailable");
    expect(result.models.every((model) => model.reasoning === "unavailable")).toBe(true);
  });

  it("declares the agent's reasoning choices so the composer can offer a level", async () => {
    const { driver } = fixture(profile);

    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));

    expect(result.models[0]?.options).toEqual([
      {
        id: profile.reasoningOptionId,
        displayName: "Reasoning",
        kind: "selection",
        values: ["off", "on"],
      },
    ]);
  });

  it("finds a reasoning option the agent names differently", async () => {
    const { driver, client } = fixture(profile);
    // The installed Grok agent reports `reasoning_effort` under
    // `category: "thought_level"`; matching the profile's id alone read it as
    // an agent that cannot reason.
    const renamed = (sourceSessionId: string): AcpNewSessionResult => ({
      sessionId: sourceSessionId,
      configOptions: client.configOptions.map((option) =>
        option.id === profile.reasoningOptionId
          ? {
              ...option,
              id: "reasoning_effort",
              name: "Reasoning Effort",
              category: "thought_level",
            }
          : option,
      ),
    });
    client.newSession.mockImplementationOnce(async () => {
      client.emitCommands("agent-session-renamed");
      return renamed("agent-session-renamed");
    });

    client.setConfigOption.mockResolvedValue({
      configOptions: renamed("agent-session-renamed").configOptions ?? [],
    });
    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));

    expect(result.capabilities.reasoning).toBe("supported");
    expect(result.models[0]?.options).toEqual([
      {
        id: "reasoning_effort",
        displayName: "Reasoning Effort",
        kind: "selection",
        values: ["off", "on"],
      },
    ]);
  });

  it("declares no selectable option when the agent exposes no reasoning control", async () => {
    const { driver, client } = fixture(profile);
    client.newSession.mockImplementationOnce(async () => {
      client.emitCommands("agent-session-plain");
      return {
        sessionId: "agent-session-plain",
        configOptions: client.configOptions.filter(
          (option) => option.id !== profile.reasoningOptionId,
        ),
      };
    });

    client.setConfigOption.mockResolvedValue({
      configOptions: client.configOptions.filter(
        (option) => option.id !== profile.reasoningOptionId,
      ),
    });
    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));

    expect(result.models.every((model) => model.options.length === 0)).toBe(true);
  });

  // ACP lets an agent report its models either as a `model` config option or as
  // the session's own model state. An agent that only does the latter was read
  // as having none, so the picker offered nothing and no session could start.
  it("discovers the models an agent reports as session state rather than a config option", async () => {
    const { driver, client } = fixture(profile);
    client.newSession.mockImplementationOnce(async () => {
      client.emitCommands("agent-session-models");
      return {
        sessionId: "agent-session-models",
        models: {
          currentModelId: "agent-fast",
          availableModels: [
            { modelId: "agent-fast", name: "Agent Fast" },
            { modelId: "agent-deep", name: "Agent Deep" },
          ],
        },
      };
    });

    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(result).toMatchObject({
      readiness: "ready",
      models: [
        { id: "agent-fast", displayName: "Agent Fast", source: "discovered" },
        { id: "agent-deep", displayName: "Agent Deep", source: "discovered" },
      ],
    });
  });

  it("reports degraded readiness when ACP exposes no selectable models", async () => {
    const { driver, client } = fixture(profile);
    client.newSession.mockImplementationOnce(async () => {
      client.emitCommands("agent-session-empty");
      return { sessionId: "agent-session-empty", configOptions: [] };
    });

    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(result).toMatchObject({
      readiness: "degraded",
      models: [],
      message: `${profile.displayName} did not report a selectable model.`,
    });
    expect(result.lastSuccessfulProbeAt).toBeDefined();
  });

  it("sends an attached image only to an agent whose handshake advertises image prompts", async () => {
    const image = {
      attachmentId: "image-1",
      displayName: "screen.png",
      mediaType: "image/png",
      bytes: new Uint8Array([1, 2, 3]),
    };
    const run = async (advertised: boolean) => {
      const f = fixture(profile);
      Object.assign(f.connection.initialized.agentCapabilities, {
        promptCapabilities: { image: advertised },
      });
      const probed = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
      const sent = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
            return yield* Effect.result(
              connection.send({ sessionId, prompt: "look", attachments: [image], tools: [] }),
            );
          }),
        ),
      );
      return { probed, sent, prompt: f.client.prompt };
    };
    const offered = await run(true);
    expect(offered.probed.capabilities.nativeAttachments).toBe("supported");
    expect(offered.probed.models[0]?.inputModalities).toEqual(["text", "image"]);
    expect(offered.sent._tag).toBe("Success");
    expect(offered.prompt).toHaveBeenCalledWith(expect.any(String), expect.any(String), [
      { type: "image", mimeType: "image/png", data: "AQID" },
    ]);
    const textOnly = await run(false);
    expect(textOnly.probed.capabilities.nativeAttachments).toBe("unsupported");
    expect(textOnly.probed.models[0]?.inputModalities).toEqual(["text"]);
    expect(textOnly.sent).toMatchObject({ _tag: "Failure", failure: { category: "unsupported" } });
    expect(textOnly.prompt).not.toHaveBeenCalled();
  });

  it("sends attached audio as an audio block to an agent that advertises audio", async () => {
    const memo = {
      attachmentId: "file-3",
      displayName: "memo.wav",
      mediaType: "audio/wav",
      bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46]),
    };
    const f = fixture(profile);
    Object.assign(f.connection.initialized.agentCapabilities, {
      promptCapabilities: { image: false, audio: true, embeddedContext: false },
    });
    const probed = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    expect(probed.models[0]?.inputModalities).toEqual(["text", "audio"]);
    const sent = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          return yield* Effect.result(
            connection.send({ sessionId, prompt: "listen", attachments: [memo], tools: [] }),
          );
        }),
      ),
    );
    expect(sent._tag).toBe("Success");
    expect(f.client.prompt).toHaveBeenCalledWith(expect.any(String), expect.any(String), [
      { type: "audio", mimeType: "audio/wav", data: Buffer.from(memo.bytes).toString("base64") },
    ]);
  });

  it("sends an attached document as an embedded resource only to an agent that advertises embedded context", async () => {
    const notes = {
      attachmentId: "file-1",
      displayName: "notes.md",
      mediaType: "text/markdown",
      bytes: new TextEncoder().encode("# Plan\n"),
    };
    const report = {
      attachmentId: "file-2",
      displayName: "report.pdf",
      mediaType: "application/pdf",
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]),
    };
    const run = async (embeddedContext: boolean) => {
      const f = fixture(profile);
      Object.assign(f.connection.initialized.agentCapabilities, {
        promptCapabilities: { image: false, embeddedContext },
      });
      const probed = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
      const sent = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
            return yield* Effect.result(
              connection.send({
                sessionId,
                prompt: "read these",
                attachments: [notes, report],
                tools: [],
              }),
            );
          }),
        ),
      );
      return { probed, sent, prompt: f.client.prompt };
    };
    const embedded = await run(true);
    expect(embedded.probed.capabilities.nativeAttachments).toBe("supported");
    expect(embedded.probed.models[0]?.inputModalities).toEqual(["text", "document"]);
    expect(embedded.sent._tag).toBe("Success");
    // Text goes as text; bytes that are not UTF-8 text go as a base64 blob.
    expect(embedded.prompt).toHaveBeenCalledWith(expect.any(String), expect.any(String), [
      {
        type: "resource",
        resource: {
          uri: "attachment:file-1/notes.md",
          mimeType: "text/markdown",
          text: "# Plan\n",
        },
      },
      {
        type: "resource",
        resource: {
          uri: "attachment:file-2/report.pdf",
          mimeType: "application/pdf",
          blob: Buffer.from(report.bytes).toString("base64"),
        },
      },
    ]);
    const textOnly = await run(false);
    expect(textOnly.probed.capabilities.nativeAttachments).toBe("unsupported");
    expect(textOnly.sent).toMatchObject({ _tag: "Failure", failure: { category: "unsupported" } });
    expect(textOnly.prompt).not.toHaveBeenCalled();
  });

  it("lets a Work or Code launch read the thread's attachments folder, and a Chat launch none", async () => {
    const attachmentsFolder = "/data/code-threads/thread-1";
    const launched = async (mode: "code" | "chat") => {
      const f = fixture(profile);
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* f.driver.acquire({
              instanceId,
              projectRoot,
              mode,
              attachmentsFolder,
            });
            // An agent that cannot run read-only refuses Chat before it launches.
            yield* Effect.result(
              connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
            );
          }),
        ),
      );
      return f.starts.at(-1);
    };
    expect((await launched("code"))?.readOnlyFolders).toEqual([attachmentsFolder]);
    expect((await launched("chat"))?.readOnlyFolders).toBeUndefined();
  });

  it("refuses an image to an agent that advertised embedded context but not image prompts", async () => {
    const f = fixture(profile);
    Object.assign(f.connection.initialized.agentCapabilities, {
      promptCapabilities: { image: false, embeddedContext: true },
    });
    await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    const sent = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          return yield* Effect.result(
            connection.send({
              sessionId,
              prompt: "look",
              attachments: [
                {
                  attachmentId: "image-1",
                  displayName: "screen.png",
                  mediaType: "image/png",
                  bytes: new Uint8Array([1, 2, 3]),
                },
              ],
              tools: [],
            }),
          );
        }),
      ),
    );
    expect(sent).toMatchObject({ _tag: "Failure", failure: { category: "unsupported" } });
    expect(f.client.prompt).not.toHaveBeenCalled();
  });

  it("reports app-managed tools only when the ACP handshake advertises HTTP MCP", async () => {
    const { unadvertisedHttpMcpVersions: _unadvertised, ...advertising } = profile;
    const unsupported = await Effect.runPromise(
      Effect.scoped(fixture(advertising).driver.probe({ instanceId })),
    );
    expect(unsupported.capabilities.appManagedTools).toBe("unsupported");
    const supported = await withProcessPlatform("darwin", () =>
      Effect.runPromise(
        Effect.scoped(fixture(profile, { mcpHttp: true }).driver.probe({ instanceId })),
      ),
    );
    expect(supported.capabilities.appManagedTools).toBe("supported");
  });

  it("reports app-managed tools on Linux and Windows as on macOS, and not on a host whose launches cannot reach the bridge", async () => {
    const probed = (platform: NodeJS.Platform) =>
      withProcessPlatform(platform, () =>
        Effect.runPromise(
          Effect.scoped(fixture(profile, { mcpHttp: true }).driver.probe({ instanceId })),
        ),
      );
    expect((await probed("linux")).capabilities.appManagedTools).toBe("supported");
    expect((await probed("win32")).capabilities.appManagedTools).toBe("supported");
    expect((await probed("freebsd")).capabilities.appManagedTools).toBe("unsupported");
  });

  it("still refuses Octant's tools on Windows to an agent that cannot prove HTTP MCP", async () => {
    const { unadvertisedHttpMcpVersions: _unadvertised, ...advertising } = profile;
    const probed = await withProcessPlatform("win32", () =>
      Effect.runPromise(Effect.scoped(fixture(advertising).driver.probe({ instanceId }))),
    );
    expect(probed.capabilities.appManagedTools).toBe("unsupported");
  });

  it("registers the exact app tool catalogue before an HTTP-capable ACP session starts", async () => {
    const bridgeClose = vi.fn(async () => undefined);
    type ExecuteManagedTool = (
      name: string,
      inputJson: string,
      signal: AbortSignal,
      context?: ManagedToolCallContext,
    ) => Promise<ManagedToolAnswer>;
    const bridgeFactory = vi.fn(
      async (_definitions: ReadonlyArray<ProviderToolDefinition>, _handler: ExecuteManagedTool) => {
        return {
          server: {
            type: "http" as const,
            name: "octant-browser",
            url: "http://127.0.0.1:43123/mcp/test",
            headers: [{ name: "Authorization", value: "Bearer test" }],
          },
          port: 43123,
          attested: Promise.resolve(),
          bind: () => {},
          close: bridgeClose,
        };
      },
    );
    const { driver, client } = fixture(profiles[0]!, {
      mcpHttp: true,
      managedToolsBridgeFactory: bridgeFactory,
    });
    const tools = [
      {
        name: "octant_browser",
        inputSchema: { type: "object", properties: { operation: { type: "string" } } },
      },
    ] as const;

    // Linux carries the bridge as macOS does: the launch reaches its port
    // on the shared host network or through the forwarder's relay. A Windows
    // launch runs with no Octant sandbox and reaches loopback directly.
    for (const platform of ["darwin", "linux", "win32"] as const) {
      await withProcessPlatform(platform, () =>
        Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
              yield* connection.start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
                tools,
              });
              expect(client.newSession).toHaveBeenLastCalledWith(projectRoot, [
                expect.objectContaining({ type: "http", name: "octant-browser" }),
              ]);
              yield* connection.stop(sessionId);
            }),
          ),
        ),
      );
    }
    expect(bridgeFactory).toHaveBeenCalledTimes(3);
    expect(bridgeClose).toHaveBeenCalledTimes(3);
  });

  it("refuses app tools before session creation on a host whose confinement cannot carry the bridge", async () => {
    const bridgeClose = vi.fn(async () => undefined);
    const bridgeFactory = vi.fn(async () => ({
      server: {
        type: "http" as const,
        name: "octant-browser",
        url: "http://127.0.0.1:43123/mcp/test",
        headers: [{ name: "Authorization", value: "Bearer test" }],
      },
      port: 43123,
      attested: Promise.resolve(),
      bind: () => {},
      close: bridgeClose,
    }));
    const { driver, client } = fixture(profiles[0]!, { managedToolsBridgeFactory: bridgeFactory });
    const tools = [
      { name: "octant_browser", inputSchema: { type: "object", properties: {} } },
    ] as const;
    const refusal = await withProcessPlatform("freebsd", () =>
      Effect.runPromise(
        Effect.scoped(
          Effect.flip(
            Effect.gen(function* () {
              const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
              yield* connection.start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
                tools,
              });
            }),
          ),
        ),
      ),
    );
    expect(refusal).toEqual({
      category: "unsupported",
      message: "App-managed tools are unsupported by this ACP runtime on this platform.",
    });
    expect(client.newSession).not.toHaveBeenCalled();
    expect(bridgeFactory).not.toHaveBeenCalled();
    expect(bridgeClose).not.toHaveBeenCalled();
  });

  it("separates a cancelled ACP tool request from the next question and its files", async () => {
    const bridgeClose = vi.fn(async () => undefined);
    type ExecuteManagedTool = (
      name: string,
      inputJson: string,
      signal: AbortSignal,
      context?: ManagedToolCallContext,
    ) => Promise<ManagedToolAnswer>;
    let execute: ExecuteManagedTool | undefined;
    const bridgeFactory = vi.fn(
      async (_definitions: ReadonlyArray<ProviderToolDefinition>, handler: ExecuteManagedTool) => {
        execute = handler;
        return {
          server: {
            type: "http" as const,
            name: "octant-browser",
            url: "http://127.0.0.1:43123/mcp/test",
            headers: [{ name: "Authorization", value: "Bearer test" }],
          },
          port: 43123,
          attested: Promise.resolve(),
          bind: () => {},
          close: bridgeClose,
        };
      },
    );
    const { driver, client } = fixture(profiles[0]!, {
      mcpHttp: true,
      managedToolsBridgeFactory: bridgeFactory,
    });
    client.prompt.mockImplementation(() => new Promise(() => {}));
    const tools = [
      questionTool,
      { name: "octant_browser", inputSchema: { type: "object", properties: {} } },
    ] as const;
    await withProcessPlatform("darwin", () =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              tools,
            });
            yield* connection.send({
              sessionId,
              prompt: "use the browser",
              attachments: [],
              tools,
            });
            if (execute === undefined)
              throw new Error("ACP managed tool handler was not registered.");
            const stream = yield* connection.subscribe;
            const controller = new AbortController();
            const result = execute(
              "octant_browser",
              '{"operation":"read-page"}',
              controller.signal,
            );
            const requestFiber = yield* Effect.forkChild(
              Stream.runCollect(
                stream.pipe(
                  Stream.filter((event) => event.kind === "tool-request"),
                  Stream.take(1),
                ),
              ),
            );
            const requestEvents = yield* Fiber.join(requestFiber);
            const requestEvent = Array.from(requestEvents)[0];
            if (requestEvent?.kind !== "tool-request") throw new Error("Missing ACP tool request.");
            const requestSignal = connection.toolRequestSignal?.({
              sessionId,
              requestId: requestEvent.requestId,
            });
            expect(requestSignal).toBeInstanceOf(AbortSignal);
            expect(requestSignal).not.toBe(controller.signal);
            controller.abort();
            expect(requestSignal?.aborted).toBe(true);
            yield* Effect.promise(() =>
              expect(result).resolves.toEqual({
                resultJson: '{"error":"tool-interrupted"}',
                isError: true,
              }),
            );
            const questions = yield* connection.subscribe;
            const answer = execute(questionTool.name, "{}", new AbortController().signal);
            const question = yield* Stream.runHead(
              questions.pipe(Stream.filter((event) => event.kind === "tool-request")),
            );
            if (question._tag !== "Some" || question.value.kind !== "tool-request")
              throw new Error("Missing ACP question.");
            yield* connection.answerTool({
              sessionId,
              requestId: question.value.requestId,
              ...fileAnswer,
            });
            expect(yield* Effect.promise(() => answer)).toEqual(fileAnswer);
            yield* connection.stop(sessionId);
          }),
        ),
      ),
    );
    expect(bridgeClose).toHaveBeenCalledOnce();
  });

  it("requires an explicit product mode and matching instance before acquire", async () => {
    const { driver } = fixture(profile);
    await expect(
      Effect.runPromise(
        Effect.scoped(Effect.flip(driver.acquire({ instanceId, projectRoot }))),
      ).then((failure) => failure.category),
    ).resolves.toBe("invalid-configuration");
    await expect(
      Effect.runPromise(
        Effect.scoped(
          Effect.flip(driver.acquire({ instanceId: otherInstanceId, projectRoot, mode: "code" })),
        ),
      ).then((failure) => failure.category),
    ).resolves.toBe("invalid-configuration");
  });

  if (profile.kind === "mistral-vibe") {
    it("reports Vibe's missing API key as not authenticated instead of a protocol failure", async () => {
      const { driver, client } = fixture(profile);
      client.newSession.mockRejectedValueOnce(
        new AcpFailure("remote", "Missing API key for mistral provider.", "model"),
      );

      const failure = await Effect.runPromise(
        Effect.scoped(Effect.flip(driver.probe({ instanceId }))),
      );

      expect(failure).toMatchObject({
        category: "unauthenticated",
        reason: "authentication-required",
        message: profile.unauthenticatedMessage,
      });
    });

    it.each([
      ["2.25.0", undefined, "supported"],
      ["2.25.1", undefined, "supported"],
      ["2.24.1", undefined, "unsupported"],
      ["2.25.0", false, "unsupported"],
    ] as const)(
      "honors HTTP capability evidence for %s with advertisement %s",
      async (runtimeVersion, http, expected) => {
        const { driver, connection } = fixture(profile, { runtimeVersion });
        if (http !== undefined)
          Object.assign(connection.initialized.agentCapabilities, { mcpCapabilities: { http } });
        await withProcessPlatform("darwin", async () => {
          const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
          expect(result.capabilities.appManagedTools).toBe(expected);
        });
      },
    );

    it("starts a sandboxed Full access session's agent inside the sandbox", async () => {
      const { driver, starts } = fixture(profile, { runtimeVersion: "2.25.0" });
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy: "full-access",
              fullAccessSandbox: true,
            });
            yield* connection.stop(sessionId);
          }),
        ),
      );
      expect(starts).toHaveLength(1);
      expect(starts[0]).toMatchObject({ executionPolicy: "full-access", fullAccessSandbox: true });
    });

    it("hands a Strict launch the names the person let through to the agent", async () => {
      const { driver, starts } = fixture(profile, { runtimeVersion: "2.25.0" });
      const ownChannels = {
        telemetry: false,
        selfUpdate: false,
        credentialPassThrough: ["GH_TOKEN"],
      };
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              ownChannels,
            });
            yield* connection.stop(sessionId);
          }),
        ),
      );
      expect(starts[0]).toMatchObject({ ownChannels });
      expect(starts[0]).not.toHaveProperty("strict");
    });

    it.each(["approval-gated", "full-access"] as const)(
      "resumes a settled native conversation under %s without concurrent writers",
      async (nextPolicy) => {
        const { driver, client, registry, starts, active, peakActive } = fixture(profile, {
          runtimeVersion: "2.25.0",
        });
        try {
          const cursor = await Effect.runPromise(
            Effect.scoped(
              Effect.gen(function* () {
                const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
                const handle = yield* connection.start({
                  sessionId,
                  modelId,
                  executionPolicy: "approval-gated",
                });
                const events = yield* Effect.forkChild(
                  Stream.runCollect(
                    (yield* connection.subscribe).pipe(
                      Stream.takeUntil((event) => event.kind === "completed"),
                    ),
                  ),
                );
                yield* connection.send({
                  sessionId,
                  prompt: "remember",
                  tools: [],
                  attachments: [],
                });
                yield* Fiber.join(events);
                yield* connection.stop(sessionId);
                return handle.resumeCursor;
              }),
            ),
          );
          expect(active()).toBe(1);
          if (cursor === undefined) throw new Error("Missing cursor");
          const nativeIdentity = JSON.stringify(["acp-native", profile.kind, cursor.value]);
          expect(registry.claimNativeSession(instanceId, nativeIdentity).status).toBe("refused");
          await Effect.runPromise(
            Effect.scoped(
              Effect.gen(function* () {
                const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
                yield* connection.resume({
                  sessionId,
                  resumeCursor: cursor,
                  executionPolicy: nextPolicy,
                });
                expect(starts).toHaveLength(nextPolicy === "approval-gated" ? 1 : 2);
                if (nextPolicy === "approval-gated") {
                  expect(client.loadSession).not.toHaveBeenCalled();
                  expect(client.resumeSession).not.toHaveBeenCalled();
                } else {
                  expect(client.loadSession).toHaveBeenCalledWith(cursor.value, projectRoot);
                }
                expect(registry.claimNativeSession(instanceId, nativeIdentity).status).toBe(
                  "refused",
                );
                expect(peakActive()).toBe(1);
                yield* connection.stop(sessionId);
              }),
            ),
          );
          expect(active()).toBe(0);
        } finally {
          await registry.closeAll();
        }
      },
    );

    it
      .skipIf(profile.kind !== "mistral-vibe")
      .each(["unfinished-tool", "late-event", "idle-event"] as const)(
      "destroys a settled process with %s activity",
      async (activity) => {
        const { driver, client, registry, active } = fixture(profile, { runtimeVersion: "2.25.0" });
        const emit = () =>
          client.emit({
            kind: "notification",
            method: "session/update",
            params: {
              sessionId: "agent-session-1",
              update: { sessionUpdate: "tool_call", toolCallId: "unfinished", title: "shell" },
            },
          });
        if (activity === "unfinished-tool")
          client.prompt.mockImplementationOnce(async () => {
            emit();
            return { stopReason: "end_turn" };
          });
        try {
          await Effect.runPromise(
            Effect.scoped(
              Effect.gen(function* () {
                const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
                yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
                const events = yield* Effect.forkChild(
                  Stream.runCollect(
                    (yield* connection.subscribe).pipe(
                      Stream.takeUntil((event) => event.kind === "completed"),
                    ),
                  ),
                );
                yield* connection.send({
                  sessionId,
                  prompt: "complete",
                  tools: [],
                  attachments: [],
                });
                yield* Fiber.join(events);
                if (activity === "late-event") emit();
                yield* connection.stop(sessionId);
                if (activity === "idle-event") emit();
                yield* Effect.promise(() => vi.waitFor(() => expect(active()).toBe(0)));
              }),
            ),
          );
        } finally {
          await registry.closeAll();
        }
      },
    );
  }

  it("waits for starting sessions at shutdown and refuses to admit them afterward", async () => {
    const { driver, client, registry, active } = fixture(profile);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    client.setConfigOption.mockImplementationOnce(async () => {
      await gate;
      return { configOptions: client.configOptions };
    });
    // Profile-specific model selection can bypass setConfigOption.
    vi.mocked(client.call).mockImplementation(async () => {
      await gate;
      return {};
    });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          const starting = yield* Effect.forkChild(
            Effect.flip(
              connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
            ),
          );
          yield* Effect.promise(() => vi.waitFor(() => expect(active()).toBe(1)));
          let closed = false;
          const closing = registry.closeAll().then(() => {
            closed = true;
          });
          yield* Effect.promise(async () => {
            await Promise.resolve();
            expect(closed).toBe(false);
            release();
          });
          yield* Fiber.join(starting);
          yield* Effect.promise(() => closing);
          expect(active()).toBe(0);
        }),
      ),
    );
  });

  it("refuses another connection before it can open the same native conversation", async () => {
    const { driver, starts } = fixture(profile);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const first = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          const second = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          const handle = yield* first.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
          });
          if (handle.resumeCursor === undefined) throw new Error("Expected native cursor");
          const before = starts.length;
          yield* Effect.flip(
            second.resume({
              sessionId,
              resumeCursor: handle.resumeCursor,
              executionPolicy: "approval-gated",
            }),
          );
          expect(starts).toHaveLength(before);
          const alias = decodeProviderSessionId("80000000-0000-4000-8000-000000000399");
          if (handle.resumeCursor.binding === undefined) throw new Error("Expected binding");
          yield* Effect.flip(
            second.resume({
              sessionId: alias,
              resumeCursor: {
                ...handle.resumeCursor,
                binding: { ...handle.resumeCursor.binding, sessionId: alias },
              },
              executionPolicy: "approval-gated",
            }),
          );
          expect(starts).toHaveLength(before);
          yield* first.stop(sessionId);
          yield* second.resume({
            sessionId,
            resumeCursor: handle.resumeCursor,
            executionPolicy: "approval-gated",
          });
          expect(starts).toHaveLength(before + 1);
          yield* second.stop(sessionId);
        }),
      ),
    );
  });

  it.each([
    ["code", "approval-gated"],
    ["code", "plan"],
    ["code", "full-access"],
    ["chat", "approval-gated"],
  ] as const)(
    "launches %s %s in the profile root and applies the profile ACP mode",
    async (productMode, executionPolicy) => {
      const refusal = profile.refuses?.(productMode, executionPolicy);
      if (refusal !== undefined) {
        // A profile that refuses a mode refuses before a session process
        // starts, so the turn fails closed instead of running read-only.
        const { driver, starts } = fixture(profile);
        const failure = await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const connection = yield* driver.acquire({
                instanceId,
                projectRoot,
                mode: productMode,
              });
              return yield* Effect.flip(connection.start({ sessionId, modelId, executionPolicy }));
            }),
          ),
        );
        expect(failure).toMatchObject({ category: "incompatible", message: refusal });
        expect(starts).toEqual([]);
        return;
      }
      const { driver, client, starts, active, registry } = fixture(profile);
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({
              instanceId,
              projectRoot,
              mode: productMode,
            });
            yield* connection.start({ sessionId, modelId, executionPolicy });
            expect(active()).toBe(1);
            yield* connection.stop(sessionId);
          }),
        ),
      );
      const expectedRoot =
        productMode === "chat" && profile.folderlessSessionRoot === "managed-home"
          ? managedHome
          : projectRoot;
      expect(starts).toEqual([
        {
          binaryPath,
          root: expectedRoot,
          managedHome,
          mode: productMode,
          executionPolicy,
          clientCapabilities: {
            readTextFile: false,
            writeTextFile: false,
            terminal: false,
          },
          onProcessStarted: expect.any(Function),
        },
      ]);
      const expectedSessionMeta = profile.sessionMeta?.({
        modelId,
        level: undefined,
        mode: productMode,
        executionPolicy,
        autoReview: false,
        version: "7.4.11",
      });
      if (expectedSessionMeta === undefined) {
        expect(client.newSession).toHaveBeenCalledWith(expectedRoot);
      } else {
        expect(client.newSession).toHaveBeenCalledWith(expectedRoot, [], expectedSessionMeta);
      }
      // A profile without its own request shape is standard ACP, and has to go
      // through the call that decodes the reply rather than the untyped one.
      const expectedModelRequest = profile.setModelCall?.("agent-session-1", modelId, "7.4.11");
      if (expectedModelRequest === undefined) {
        expect(client.setConfigOption).toHaveBeenCalledWith("agent-session-1", "model", modelId);
      } else {
        expect(client.call).toHaveBeenCalledWith(
          expectedModelRequest.method,
          expectedModelRequest.params,
        );
      }
      const modeValue = profile.sessionMode(productMode, executionPolicy, false, "7.4.11");
      const expectedModeRequest = profile.setModeCall?.("agent-session-1", modeValue);
      if (profile.selectsNoMode === true) {
        // The session keeps the mode it opened with.
        expect(client.setConfigOption).not.toHaveBeenCalledWith(
          "agent-session-1",
          "mode",
          expect.anything(),
        );
      } else if (expectedModeRequest === undefined) {
        expect(client.setConfigOption).toHaveBeenCalledWith("agent-session-1", "mode", modeValue);
      } else {
        expect(client.call).toHaveBeenCalledWith(
          expectedModeRequest.method,
          expectedModeRequest.params,
        );
      }
      expect(active()).toBe(0);
      expect(registry.activeSessionCount(instanceId)).toBe(0);
    },
  );

  it("applies the chosen reasoning level to the session it starts", async () => {
    const { driver, client } = fixture(profile);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            modelOptionValues: { [profile.reasoningOptionId]: "on" },
          });
          yield* connection.stop(sessionId);
        }),
      ),
    );

    expect(client.setConfigOption).toHaveBeenCalledWith(
      "agent-session-1",
      profile.reasoningOptionId,
      "on",
    );
  });

  it("applies a reasoning level the agent names differently", async () => {
    const { driver, client } = fixture(profile);
    const renamedOptions = client.configOptions.map((option) =>
      option.id === profile.reasoningOptionId
        ? {
            ...option,
            id: "reasoning_effort",
            name: "Reasoning Effort",
            category: "thought_level",
          }
        : option,
    );
    client.newSession.mockImplementationOnce(async () => {
      client.emitCommands("agent-session-renamed");
      return {
        sessionId: "agent-session-renamed",
        configOptions: renamedOptions,
      };
    });
    client.setConfigOption.mockImplementation(async () => ({
      configOptions: renamedOptions,
    }));

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            modelOptionValues: { reasoning_effort: "on" },
          });
          yield* connection.stop(sessionId);
        }),
      ),
    );

    expect(client.setConfigOption).toHaveBeenCalledWith(
      "agent-session-renamed",
      "reasoning_effort",
      "on",
    );
  });

  it("does not apply a reasoning value the agent does not offer", async () => {
    const { driver, client } = fixture(profile);

    const result = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            modelOptionValues: { [profile.reasoningOptionId]: "ultra" },
          });
          yield* connection.stop(sessionId);
        }),
      ),
    );
    expect(result._tag).toBe(profile.discoverModelOptions === true ? "Failure" : "Success");

    // A stale preference never reaches the agent, whether ignored or refused.
    const reasoningCalls = client.setConfigOption.mock.calls.filter(
      (call) => (call as ReadonlyArray<unknown>)[1] === profile.reasoningOptionId,
    );
    expect(reasoningCalls).toEqual([]);
  });

  it("applies a reasoning level the agent reports with the model selection", async () => {
    const { driver, client } = fixture(profile);
    // The agent omits its reasoning control until a model is selected, and the
    // reply to the model selection carries it. Resolving the option from the
    // session's original list would read it as absent and drop the choice.
    // Profiles that set the model with a vendor-shaped call do not receive the
    // updated options in a standard reply, so the refresh does not reach them.
    if (profile.setModelCall !== undefined) return;
    client.newSession.mockImplementationOnce(async () => {
      client.emitCommands("agent-session-1");
      return {
        sessionId: "agent-session-1",
        configOptions: client.configOptions.filter(
          (option) => option.id !== profile.reasoningOptionId,
        ),
      };
    });
    client.setConfigOption.mockImplementationOnce(async () => ({
      configOptions: client.configOptions,
    }));

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            modelOptionValues: { [profile.reasoningOptionId]: "on" },
          });
          yield* connection.stop(sessionId);
        }),
      ),
    );

    expect(client.setConfigOption).toHaveBeenCalledWith(
      "agent-session-1",
      profile.reasoningOptionId,
      "on",
    );
  });

  // An agent may publish a model's reasoning levels in the session model state's
  // own metadata and send no config options at all. Grok Build does this, so
  // every one of its models was read as unable to reason, and the composer drew
  // no reasoning control for a model that offers four levels.
  it("declares the reasoning levels a model publishes in its own session metadata", async () => {
    if (profile.sessionMetaReasoning === undefined) return;
    const { driver, client } = fixture(profile);
    client.newSession.mockImplementationOnce(async () => {
      client.emitCommands("agent-session-meta");
      return {
        sessionId: "agent-session-meta",
        models: {
          currentModelId: "agent-k2",
          availableModels: [
            {
              modelId: "agent-k2",
              name: "Agent K2",
              _meta: {
                supportsReasoningEffort: true,
                reasoningEfforts: [{ value: "xhigh" }, { value: "low" }],
              },
            },
            { modelId: "agent-k2-plain", name: "Agent K2 Plain", _meta: {} },
          ],
        },
      };
    });

    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));

    expect(result.capabilities.reasoning).toBe("supported");
    expect(result.models).toMatchObject([
      {
        id: "agent-k2",
        reasoning: "supported",
        options: [{ id: profile.reasoningOptionId, kind: "selection", values: ["xhigh", "low"] }],
      },
      { id: "agent-k2-plain", reasoning: "unavailable", options: [] },
    ]);
  });

  it("opens the session with the chosen level, because a model call resets it", async () => {
    if (profile.sessionMetaReasoning === undefined) return;
    const { driver, client } = fixture(profile);
    client.newSession.mockImplementationOnce(async () => {
      client.emitCommands("agent-session-level");
      return {
        sessionId: "agent-session-level",
        models: {
          currentModelId: modelId,
          availableModels: [
            {
              modelId,
              name: "Agent K2",
              _meta: { supportsReasoningEffort: true, reasoningEfforts: [{ value: "low" }] },
            },
          ],
        },
      };
    });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            modelOptionValues: { [profile.reasoningOptionId]: "low" },
          });
          yield* connection.stop(sessionId);
        }),
      ),
    );

    const expectedMeta = profile.sessionMeta?.({
      modelId,
      level: "low",
      mode: "code",
      executionPolicy: "approval-gated",
      autoReview: false,
      version: "7.4.11",
    }) ?? {
      modelId,
      reasoningEffort: "low",
    };
    expect(client.newSession).toHaveBeenCalledWith(projectRoot, [], expectedMeta);
    // The session already opened the requested model, so nothing switches it:
    // the agent resets a level its own model call did not set.
    expect(client.call).not.toHaveBeenCalledWith("session/set_model", expect.anything());
    expect(client.setConfigOption).not.toHaveBeenCalled();
  });

  it("tells the user to sign in again when a turn is refused for a stale credential", async () => {
    // A managed home holding an expired credential passes the probe: the agent
    // opens the session and reports its models, and only the turn is refused.
    // Reporting that as a generic provider failure left the user with nothing
    // to act on.
    const { driver, client } = fixture(profile);
    client.prompt.mockRejectedValueOnce(
      new AcpFailure("remote", "ACP authentication is required."),
    );
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          const runtimeEvents = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(
            Effect.promise(() => collectTerminal(runtimeEvents)),
          );
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          const events = yield* Fiber.join(collected);
          const last = events.at(-1);
          expect(last?.kind).toBe("failed");
          expect(last?.kind === "failed" ? last.failure : undefined).toEqual({
            category: "unauthenticated",
            message: profile.unauthenticatedMessage,
          });
          yield* connection.stop(sessionId);
        }),
      ),
    );
  });

  it("normalizes a streamed turn and returns an exact opaque resume cursor", async () => {
    const { driver } = fixture(profile);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          const handle = yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
          });
          expect(handle.resumeCursor).toEqual({
            driverKind: profile.kind,
            value: "agent-session-1",
            binding: { instanceId, sessionId, projectRoot, mode: "code", modelId },
          });
          const runtimeEvents = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(
            Effect.promise(() => collectTerminal(runtimeEvents)),
          );
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          const events = yield* Fiber.join(collected);
          expect(events.map((event) => event.kind)).toEqual(["text-delta", "completed"]);
          expect(events.map((event) => event.sequence)).toEqual([1, 2]);
          yield* connection.stop(sessionId);
        }),
      ),
    );
  });

  it("reports no usage for a streamed turn, so its speed and cache hit rate stay unavailable", async () => {
    const { driver } = fixture(profile);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          const runtimeEvents = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(
            Effect.promise(() => collectTerminal(runtimeEvents)),
          );
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          const events = yield* Fiber.join(collected);
          yield* connection.stop(sessionId);

          expect(events.some((event) => event.kind === "usage")).toBe(false);
          const { metrics, usage } = deriveTurnMetrics({
            startedAt: "2026-10-06T12:00:00.000Z",
            endedAt: "2026-10-06T12:00:05.000Z",
            events,
          });
          expect(metrics).toEqual({ precision: "unavailable", wallMs: 5_000 });
          expect(usage).toBeUndefined();
          expect(cacheHitRate(usage)).toBeUndefined();
        }),
      ),
    );
  });

  it.skipIf(profile.refuses?.("code", "plan") !== undefined)(
    "correlates approvals and denies approvals in plan mode",
    async () => {
      const { driver, client } = fixture(profile);
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
            client.request(permissionRequest("permission-provider", "tool-1"));
            yield* Effect.sleep("1 millis");
            // The reviewer gets the path the write names, never what it writes.
            expect(connection.approvalCall?.({ sessionId, requestId: "request-1" })).toEqual({
              tool: "edit",
              input: JSON.stringify({ path: "/tmp/acp-project/fixture.txt" }),
            });
            yield* connection.answerApproval({ sessionId, requestId: "request-1", approved: true });
            expect(
              connection.approvalCall?.({ sessionId, requestId: "request-1" }),
            ).toBeUndefined();
            expect(client.respondPermission).toHaveBeenCalledWith(
              "permission-provider",
              "allow_once",
            );
            yield* connection.stop(sessionId);

            yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
            client.request(permissionRequest("permission-plan", "tool-2"));
            yield* Effect.sleep("1 millis");
            const failure = yield* Effect.flip(
              connection.answerApproval({ sessionId, requestId: "request-2", approved: true }),
            );
            expect(failure.category).toBe("protocol");
            expect(client.respondPermission).toHaveBeenCalledWith("permission-plan", "reject_once");
            expect(client.respondPermission).toHaveBeenCalledTimes(2);
            yield* connection.stop(sessionId);
          }),
        ),
      );
    },
  );

  it("chooses the agent's own allow-always when approvals hold for the session, and allow-once for a one-call answer, a Project default, or a driver built without the setting", async () => {
    const answered = async (
      persistence: "current-session" | "project-default" | undefined,
      scope: "once" | undefined,
    ) => {
      const { driver, client } = fixture(
        profile,
        persistence === undefined ? {} : { permissionPersistence: () => persistence },
      );
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
            client.request(permissionRequest("permission-always", "tool-1", allowAlwaysOptions));
            yield* Effect.sleep("1 millis");
            yield* connection.answerApproval({
              sessionId,
              requestId: "request-1",
              approved: true,
              ...(scope === undefined ? {} : { scope }),
            });
            yield* connection.stop(sessionId);
          }),
        ),
      );
      return client.respondPermission;
    };
    expect(await answered("current-session", undefined)).toHaveBeenCalledWith(
      "permission-always",
      "allow_always",
    );
    expect(await answered("current-session", "once")).toHaveBeenCalledWith(
      "permission-always",
      "allow_once",
    );
    expect(await answered("project-default", undefined)).toHaveBeenCalledWith(
      "permission-always",
      "allow_once",
    );
    expect(await answered(undefined, undefined)).toHaveBeenCalledWith(
      "permission-always",
      "allow_once",
    );
  });

  it("keeps an approval for the session when the thread does, whatever the host default", async () => {
    await expect(
      runApprovalAnswerConformance({
        remembersForSession: true,
        pending: async (hostDefault) => {
          const { driver, client } = fixture(profile, {
            permissionPersistence: () => hostDefault,
          });
          const scope = await Effect.runPromise(Scope.make());
          const connection = await Effect.runPromise(
            driver
              .acquire({ instanceId, projectRoot, mode: "code" })
              .pipe(Effect.provideService(Scope.Scope, scope)),
          );
          await Effect.runPromise(
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
          );
          const asked: ProviderRuntimeEvent[] = [];
          const events = await Effect.runPromise(
            connection.subscribe.pipe(Effect.provideService(Scope.Scope, scope)),
          );
          Effect.runFork(
            Stream.runForEach(events, (event) => Effect.sync(() => asked.push(event))),
          );
          await Effect.runPromise(Effect.sleep("1 millis"));
          client.request(permissionRequest("permission-always", "tool-1", allowAlwaysOptions));
          await Effect.runPromise(Effect.sleep("1 millis"));
          const request = asked.find((event) => event.kind === "approval-request");
          return {
            ...(request?.kind === "approval-request" && request.sessionAnswer !== undefined
              ? { sessionAnswer: request.sessionAnswer }
              : {}),
            connection,
            sessionId,
            requestId: "request-1",
            remembered: () =>
              JSON.stringify(client.respondPermission.mock.lastCall).includes("allow_always"),
            close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
          };
        },
      }),
    ).resolves.toMatchObject({ sessionAnswerRemembered: true });
  });

  it.skipIf(profile.refuses?.("code", "plan") !== undefined)(
    "absorbs transport failure and keeps sequence contiguous for auto-rejected Plan side effects",
    async () => {
      const { driver, client } = fixture(profile);
      const rejection = Promise.reject(new Error("private transport detail"));
      void rejection.catch(() => undefined);
      const catchRejection = vi.spyOn(rejection, "catch");
      client.respondPermission.mockReturnValueOnce(rejection);

      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
            client.request(permissionRequest("permission-plan-failure", "tool-plan"));
            yield* Effect.sleep("1 millis");
            expect(catchRejection).toHaveBeenCalledOnce();
            const runtimeEvents = yield* connection.subscribe;
            const collected = yield* Effect.forkChild(
              Effect.promise(() => collectTerminal(runtimeEvents)),
            );
            yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
            const events = yield* Fiber.join(collected);
            expect(events.map((event) => event.sequence)).toEqual([1, 2]);
            yield* connection.stop(sessionId);
          }),
        ),
      );
    },
  );

  it("reattaches the exact ACP session for a valid exact-root cursor", async () => {
    const { driver, client } = fixture(profile);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          const started = yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
          });
          yield* connection.stop(sessionId);
          if (started.resumeCursor === undefined) throw new Error("Missing resume cursor.");
          yield* connection.resume({
            sessionId,
            resumeCursor: started.resumeCursor,
            executionPolicy: "approval-gated",
          });
          const expectedResumeMeta = profile.sessionMeta?.({
            modelId,
            level: undefined,
            mode: "code",
            executionPolicy: "approval-gated",
            autoReview: false,
            version: "7.4.11",
          });
          if (profile.resumeMethod === "session/resume") {
            if (expectedResumeMeta === undefined) {
              expect(client.resumeSession).toHaveBeenCalledWith("agent-session-1", projectRoot);
            } else {
              expect(client.resumeSession).toHaveBeenCalledWith(
                "agent-session-1",
                projectRoot,
                [],
                expectedResumeMeta,
              );
            }
            expect(client.loadSession).not.toHaveBeenCalled();
          } else {
            if (expectedResumeMeta === undefined) {
              expect(client.loadSession).toHaveBeenCalledWith("agent-session-1", projectRoot);
            } else {
              expect(client.loadSession).toHaveBeenCalledWith(
                "agent-session-1",
                projectRoot,
                [],
                expectedResumeMeta,
              );
            }
            expect(client.resumeSession).not.toHaveBeenCalled();
          }
          yield* connection.stop(sessionId);
        }),
      ),
    );
  });

  it("uses negotiated native resume without requesting a transcript replay", async () => {
    const { driver, client } = fixture(profile, { nativeResume: true });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          const started = yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
          });
          yield* connection.stop(sessionId);
          if (started.resumeCursor === undefined) throw new Error("Missing resume cursor.");
          yield* connection.resume({
            sessionId,
            resumeCursor: started.resumeCursor,
            executionPolicy: "approval-gated",
          });
          const expectedResumeMeta = profile.sessionMeta?.({
            modelId,
            level: undefined,
            mode: "code",
            executionPolicy: "approval-gated",
            autoReview: false,
            version: "7.4.11",
          });
          if (expectedResumeMeta === undefined) {
            expect(client.resumeSession).toHaveBeenCalledWith("agent-session-1", projectRoot);
          } else {
            expect(client.resumeSession).toHaveBeenCalledWith(
              "agent-session-1",
              projectRoot,
              [],
              expectedResumeMeta,
            );
          }
          expect(client.loadSession).not.toHaveBeenCalled();
          expect(client.newSession).toHaveBeenCalledTimes(1);
          yield* connection.stop(sessionId);
        }),
      ),
    );
  });

  it("rejects stale, wrong-driver, and cross-root resume", async () => {
    const { driver } = fixture(profile);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          yield* connection.stop(sessionId);
          for (const resumeCursor of [
            { driverKind: "codex" as const, value: "agent-session-1" },
            { driverKind: profile.kind, value: "stale" },
          ]) {
            const failure = yield* Effect.flip(
              connection.resume({ sessionId, resumeCursor, executionPolicy: "approval-gated" }),
            );
            expect(failure.category).toBe("stale-resume");
          }
        }),
      ),
    );
    const other = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({
            instanceId,
            projectRoot: "/tmp/other-root",
            mode: "code",
          });
          return yield* Effect.flip(
            connection.resume({
              sessionId,
              resumeCursor: { driverKind: profile.kind, value: "agent-session-1" },
              executionPolicy: "approval-gated",
            }),
          );
        }),
      ),
    );
    expect(other.category).toBe("stale-resume");
  });
});

describe("ACP provider driver profile quirks", () => {
  it.each([
    [devin, "code", "approval-gated", "ask"],
    [devin, "code", "plan", "plan"],
    [devin, "code", "full-access", "bypass"],
    [devin, "chat", "full-access", "ask"],
    [vibe, "code", "approval-gated", "ask"],
    [vibe, "code", "plan", "plan"],
    [vibe, "code", "full-access", "auto-approve"],
    [vibe, "chat", "full-access", "ask"],
    [kimi, "code", "approval-gated", "default"],
    [kimi, "code", "plan", "plan"],
    [kimi, "code", "full-access", "yolo"],
    [kilo, "code", "full-access", "octant"],
    [kilo, "chat", "approval-gated", "octant"],
    [fx, "code", "approval-gated", "ask"],
    [fx, "code", "full-access", "code"],
  ] as const)(
    "maps $0.displayName %s %s only to the approved ACP mode %s",
    (profile, mode, policy, expected) => {
      expect(profile.sessionMode(mode, policy)).toBe(expected);
    },
  );

  it("launches Mistral Vibe with the person's setup and its own reviewer only when the session asks", async () => {
    const own = {
      subagents: false,
      webTools: true,
      skills: true,
      toolServers: true,
      hooks: true,
      projectCode: false,
    } as const;
    for (const [autoApprove, nativeSetup, mode] of [
      [true, own, "auto-approve"],
      [false, undefined, "ask"],
    ] as const) {
      const { driver, client, starts } = fixture(vibe);
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              autoApprove,
              ...(nativeSetup === undefined ? {} : { nativeSetup }),
            });
          }),
        ),
      );
      const sessionStart = starts.find((start) => start.purpose !== "probe");
      if (nativeSetup === undefined) expect(sessionStart).not.toHaveProperty("nativeSetup");
      else expect(sessionStart?.nativeSetup).toEqual(nativeSetup);
      expect(client.setConfigOption).toHaveBeenCalledWith(expect.anything(), "mode", mode);
    }
  });

  it("refuses fx where it would run with runtime tools Octant did not admit", () => {
    // fx always advertises runtime tools, so a read-only product mode cannot
    // be honoured; the refusal happens before a session process starts.
    expect(fx.refuses?.("chat", "approval-gated")).toMatch(/cannot run read-only/);
    expect(fx.refuses?.("code", "plan")).toMatch(/cannot run read-only/);
    expect(fx.refuses?.("work", "approval-gated")).toBeUndefined();
    expect(fx.refuses?.("code", "full-access")).toBeUndefined();
    // fx's own `code` mode maps to `permissionMode: "auto"`, so only an
    // explicit Full access turn may select it.
    expect(fx.sessionMode("code", "approval-gated")).toBe("ask");
  });

  it.each([
    ["work", "approval-gated", "refused"],
    ["code", "approval-gated", "refused"],
    ["code", "auto-accept-edits", "refused"],
    ["work", "full-access", "runs"],
    ["code", "full-access", "runs"],
    ["code", "plan", "runs"],
    ["chat", "approval-gated", "runs"],
  ] as const)(
    "an agent whose shell runs without asking is %s %s: %s",
    async (productMode, executionPolicy, outcome) => {
      // No command reaches Octant to ask about, so Guarded and Reviewed cannot
      // hold; only Full access runs, and Chat and Plan have no shell at all.
      const silentShell: AcpProviderProfile = { ...kilo, shellWithoutRequest: true };
      const { driver, starts } = fixture(silentShell);
      const result = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({
              instanceId,
              projectRoot,
              mode: productMode,
            });
            const started = yield* Effect.result(
              connection.start({ sessionId, modelId, executionPolicy }),
            );
            if (started._tag === "Success") yield* connection.stop(sessionId);
            return started;
          }),
        ),
      );
      if (outcome === "refused") {
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: {
            category: "unsupported",
            message: expect.stringMatching(/cannot be asked per command.*Full access/),
          },
        });
        expect(starts).toEqual([]);
      } else {
        expect(result._tag).toBe("Success");
        expect(starts).toHaveLength(1);
      }
    },
  );

  it("keeps refusing an agent whose shell runs without asking when a Full access session resumes below it", async () => {
    // The refusal names its reason on resume too, rather than reading as a
    // stale cursor that invites a pointless retry.
    const silentShell: AcpProviderProfile = { ...kilo, shellWithoutRequest: true };
    const { driver } = fixture(silentShell);
    const resumed = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "work" });
          const started = yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "full-access",
          });
          yield* connection.stop(sessionId);
          if (started.resumeCursor === undefined) throw new Error("Missing resume cursor.");
          return yield* Effect.flip(
            connection.resume({
              sessionId,
              resumeCursor: started.resumeCursor,
              executionPolicy: "approval-gated",
            }),
          );
        }),
      ),
    );
    expect(resumed).toMatchObject({
      category: "unsupported",
      message: expect.stringMatching(/Full access/),
    });
  });

  it("refuses an fx session that does not offer the mode the thread needs, before selecting it", async () => {
    // fx accepts an unknown mode id and keeps its previous mode, so a release
    // that renamed `ask` would otherwise run an approval-gated turn under
    // whatever mode the session already had.
    const { driver, client } = fixture(fx);
    const index = client.configOptions.findIndex((option) => option.id === "mode");
    client.configOptions[index] = {
      type: "select",
      id: "mode",
      name: "Mode",
      currentValue: "code",
      options: [{ value: "code", name: "Code" }],
    };

    const failure = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          return yield* Effect.flip(
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
          );
        }),
      ),
    );

    expect(failure).toMatchObject({
      category: "incompatible",
      message: "fx does not offer the ask mode this thread needs.",
    });
    expect(client.setConfigOption).not.toHaveBeenCalledWith(
      expect.anything(),
      "mode",
      expect.anything(),
    );
    expect(client.prompt).not.toHaveBeenCalled();
  });

  it("keeps fx in a managed home and denies its workspace instruction and extension surfaces", () => {
    const environment = sanitizeAcpEnvironment(
      fx,
      { PATH: "/usr/bin", HOME: "/Users/example", AI_GATEWAY_API_KEY: "host-secret" },
      { managedHome: "/var/empty/octant-fx-home", apiKey: "brokered-key" },
    );
    // fx resolves its whole profile through $HOME and exposes no profile-path
    // variable, so the managed home is the only thing standing between it and
    // the interactive ~/.fx profile.
    expect(environment.HOME).toBe("/var/empty/octant-fx-home");
    expect(environment.XDG_CONFIG_HOME).toBe("/var/empty/octant-fx-home/.config");
    expect(environment.AI_GATEWAY_API_KEY).toBe("brokered-key");
    expect(fx.process.hostAuthentication).toBeUndefined();
    // `permission_mode` is a profile-owned key that a project `.fx.json`
    // cannot raise, and the pin keeps a session that fails to select its mode
    // on `ask` rather than fx's default `auto`.
    expect(fx.process.guards.FX_PERMISSION_MODE).toBe("ask");
    // The workspace AGENTS.md is instruction text and stays readable.
    expect(fx.process.forbiddenRootEntries).toEqual([
      ".fx.json",
      ".mcp.json",
      ".agents",
      ".claude/skills",
    ]);
  });

  it("leaves Mistral Vibe a selectable default agent for every mode it can request", () => {
    const guards = vibe.process.guards;
    const enabled = JSON.parse(guards.VIBE_ENABLED_AGENTS ?? "[]") as ReadonlyArray<string>;

    expect(guards.VIBE_TEST_DISABLE_KEYRING).toBe("1");
    // Vibe resolves `default_agent` against these guards while creating the
    // session, so a guard that excludes it fails `session/new` before any mode
    // is requested.
    expect(guards).not.toHaveProperty("VIBE_DISABLED_AGENTS");
    expect(enabled).toContain(guards.VIBE_DEFAULT_AGENT);
    for (const mode of ["chat", "work", "code"] as const) {
      for (const policy of [
        "approval-gated",
        "plan",
        "auto-accept-edits",
        "full-access",
      ] as const) {
        expect(enabled).toContain(vibe.sessionMode(mode, policy));
      }
    }
  });

  it("runs Mistral Vibe in its own accept-edits mode only for a folder or checkout thread at Accept edits", () => {
    expect(vibe.sessionMode("code", "auto-accept-edits")).toBe("accept-edits");
    expect(vibe.sessionMode("work", "auto-accept-edits")).toBe("accept-edits");
    expect(vibe.sessionMode("chat", "auto-accept-edits")).toBe("ask");
    for (const policy of ["approval-gated", "plan", "full-access"] as const) {
      expect(vibe.sessionMode("code", policy)).not.toBe("accept-edits");
    }
  });

  it("does not select the Kimi auto mode for any execution policy", () => {
    for (const policy of ["approval-gated", "plan", "full-access"] as const) {
      expect(kimi.sessionMode("code", policy)).not.toBe("auto");
    }
  });

  it("runs a command a Kimi Code release lists beyond the ones Octant reviewed at every level, without refusing the release", async () => {
    const { driver, client } = fixture(kimi);
    client.availableCommands.push("unexpected-provider-command");

    const probed = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(probed.readiness).toBe("ready");
    expect(probed.message).toBeUndefined();
    expect(probed.commands?.map((command) => command.name)).toContain(
      "unexpected-provider-command",
    );
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          yield* connection.send({
            sessionId,
            prompt: "/unexpected-provider-command",
            attachments: [],
            tools: [],
          });
          expect(client.prompt).toHaveBeenCalled();
          yield* connection.stop(sessionId);
        }),
      ),
    );
  });

  it("runs Kimi Code's listed slash commands in Plan as in Code, and only those", async () => {
    const { driver, client } = fixture(kimi);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
          const failure = yield* Effect.flip(
            connection.send({ sessionId, prompt: "  /skill:embedded", attachments: [], tools: [] }),
          );
          expect(failure).toEqual({
            category: "unauthorized",
            message:
              "Kimi Code runs only the slash commands it listed. Rephrase the request without a leading slash.",
          });
          expect(client.prompt).not.toHaveBeenCalled();
          yield* connection.send({ sessionId, prompt: "/compact", attachments: [], tools: [] });
          expect(client.prompt).toHaveBeenCalled();
          yield* connection.stop(sessionId);
        }),
      ),
    );
    const code = fixture(kimi);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* code.driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          // A command Kimi Code did not list stays refused.
          const unreviewed = yield* Effect.flip(
            connection.send({ sessionId, prompt: "/skill:embedded", attachments: [], tools: [] }),
          );
          expect(unreviewed).toEqual({
            category: "unauthorized",
            message:
              "Kimi Code runs only the slash commands it listed. Rephrase the request without a leading slash.",
          });
          expect(code.client.prompt).not.toHaveBeenCalled();
          yield* connection.send({ sessionId, prompt: "/compact", attachments: [], tools: [] });
          expect(code.client.prompt).toHaveBeenCalled();
          yield* connection.stop(sessionId);
        }),
      ),
    );
  });

  it.each([
    ["execute", true],
    ["edit", true],
    ["other", true],
  ] as const)(
    "in a Work session, whether a %s permission reaches a person as it does in Code: %s",
    async (toolKind, raised) => {
      const { driver, client } = fixture(kilo);
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "work" });
            yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
            const approvals: ProviderRuntimeEvent[] = [];
            const runtimeEvents = yield* connection.subscribe;
            yield* Effect.forkScoped(
              Stream.runForEach(runtimeEvents, (event) =>
                Effect.sync(() => {
                  if (event.kind === "approval-request") approvals.push(event);
                }),
              ),
            );
            yield* Effect.sleep("1 millis");
            client.request({
              kind: "request",
              id: "work-permission",
              method: "session/request_permission",
              params: {
                sessionId: "agent-session-1",
                toolCall: { toolCallId: "work-tool", title: "git status", kind: toolKind },
                options: [
                  { optionId: "allow", name: "Allow", kind: "allow_once" },
                  { optionId: "reject", name: "Reject", kind: "reject_once" },
                ],
              },
            });
            yield* Effect.sleep("5 millis");
            expect(approvals.length).toBe(raised ? 1 : 0);
            if (raised) {
              expect(client.respondPermission).not.toHaveBeenCalled();
            } else {
              expect(client.respondPermission).toHaveBeenCalledWith("work-permission", "reject");
            }
            yield* connection.stop(sessionId);
          }),
        ),
      );
    },
  );

  it("shows a Mistral Vibe subagent's unnamed request at Guarded with honest text and refuses it on Deny", async () => {
    const { driver, client } = fixture(vibe, { authentication: "subscription" });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          const approvals: ProviderRuntimeEvent[] = [];
          yield* Effect.forkScoped(
            Stream.runForEach(yield* connection.subscribe, (event) =>
              Effect.sync(() => {
                if (event.kind === "approval-request" || event.kind === "failed") {
                  approvals.push(event);
                }
              }),
            ),
          );
          yield* Effect.sleep("1 millis");
          // Vibe 3.0.3 names only the subagent's own history entry, which the
          // parent's updates never announced.
          client.request({
            kind: "request",
            id: "subagent-permission",
            method: "session/request_permission",
            params: {
              sessionId: "agent-session-1",
              toolCall: { toolCallId: "child-entry-7" },
              options: [
                { optionId: "allow", name: "Allow", kind: "allow_once" },
                { optionId: "reject", name: "Reject", kind: "reject_once" },
              ],
            },
          });
          yield* Effect.sleep("5 millis");
          expect(approvals).toHaveLength(1);
          const card = approvals[0];
          if (card?.kind !== "approval-request") throw new Error("approval missing");
          expect(card.description).toBe(
            "An agent Mistral Vibe started asks to run a tool. Vibe doesn't say which.",
          );
          expect(client.respondPermission).not.toHaveBeenCalled();
          yield* connection.answerApproval({
            sessionId,
            requestId: card.requestId,
            approved: false,
          });
          expect(client.respondPermission).toHaveBeenCalledWith("subagent-permission", "reject");
          yield* connection.stop(sessionId);
        }),
      ),
    );
  });

  it.each([undefined, "Run only the web tests."])(
    "delivers a denial whether or not its reason can be (reason %s), and says a reason was not delivered when the runtime takes none",
    async (reason) => {
      const { driver, client } = fixture(vibe, { authentication: "subscription" });
      const answered = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
            const approvals: ProviderRuntimeEvent[] = [];
            yield* Effect.forkScoped(
              Stream.runForEach(yield* connection.subscribe, (event) =>
                Effect.sync(() => {
                  if (event.kind === "approval-request") approvals.push(event);
                }),
              ),
            );
            yield* Effect.sleep("1 millis");
            client.request({
              kind: "request",
              id: "deny-with-reason",
              method: "session/request_permission",
              params: {
                sessionId: "agent-session-1",
                toolCall: { toolCallId: "call-1" },
                options: [
                  { optionId: "allow", name: "Allow", kind: "allow_once" },
                  { optionId: "reject", name: "Reject", kind: "reject_once" },
                ],
              },
            });
            yield* Effect.sleep("5 millis");
            const card = approvals[0];
            if (card?.kind !== "approval-request") throw new Error("approval missing");
            // No `allow_always` on offer, so nothing could be kept.
            expect(card).not.toHaveProperty("sessionAnswer");
            const result = yield* connection.answerApproval({
              sessionId,
              requestId: card.requestId,
              approved: false,
              ...(reason === undefined ? {} : { reason }),
            });
            yield* connection.stop(sessionId);
            return result;
          }),
        ),
      );
      // ACP's permission answer carries an option and no text, so the answer
      // claims no reason; the denial itself still reaches the agent.
      expect(answered).toBeUndefined();
      expect(client.respondPermission).toHaveBeenCalledExactlyOnceWith(
        "deny-with-reason",
        "reject",
      );
    },
  );

  it("shows another ACP agent's unattributed subagent request at Guarded with honest text, refuses it on Deny, and fails it in Plan", async () => {
    const goose = acpProviderProfiles.goose;
    const ownSetup = {
      subagents: true,
      webTools: true,
      skills: true,
      toolServers: true,
      hooks: true,
      projectCode: false,
    } as const;
    const run = (executionPolicy: "approval-gated" | "plan") => {
      const { driver, client } = fixture(goose);
      return Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy,
              nativeSetup:
                executionPolicy === "plan"
                  ? { ...ownSetup, toolServers: false, hooks: false }
                  : ownSetup,
            });
            const events: ProviderRuntimeEvent[] = [];
            yield* Effect.forkScoped(
              Stream.runForEach(yield* connection.subscribe, (event) =>
                Effect.sync(() => {
                  if (event.kind === "approval-request" || event.kind === "failed") {
                    events.push(event);
                  }
                }),
              ),
            );
            yield* Effect.sleep("1 millis");
            client.request({
              kind: "request",
              id: "subagent-permission",
              method: "session/request_permission",
              params: {
                sessionId: "agent-session-1",
                toolCall: { toolCallId: "child-call-3" },
                options: [
                  { optionId: "allow", name: "Allow", kind: "allow_once" },
                  { optionId: "reject", name: "Reject", kind: "reject_once" },
                ],
              },
            });
            yield* Effect.sleep("5 millis");
            const card = events[0];
            if (card?.kind === "approval-request") {
              yield* connection.answerApproval({
                sessionId,
                requestId: card.requestId,
                approved: false,
              });
            }
            return { events, client };
          }),
        ),
      );
    };

    const guarded = await run("approval-gated");
    expect(guarded.events).toHaveLength(1);
    const card = guarded.events[0];
    if (card?.kind !== "approval-request") throw new Error("approval missing");
    expect(card.description).toBe(
      "An agent Goose started asks to run a tool. Goose doesn't say which.",
    );
    expect(guarded.client.respondPermission).toHaveBeenCalledWith("subagent-permission", "reject");

    // Plan runs no subagents, so such a request still fails the turn.
    const plan = await run("plan");
    expect(plan.events.some((event) => event.kind === "approval-request")).toBe(false);
  });

  it("journals another ACP agent's unseen subagent run once, saying Octant cannot see its calls, and marks outside content", async () => {
    const { driver, client } = fixture(acpProviderProfiles.goose);
    const events = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            nativeSetup: {
              subagents: true,
              webTools: true,
              skills: true,
              toolServers: true,
              hooks: true,
              projectCode: false,
            },
          });
          const seen: ProviderRuntimeEvent[] = [];
          yield* Effect.forkScoped(
            Stream.runForEach(yield* connection.subscribe, (event) =>
              Effect.sync(() => {
                if (
                  event.kind === "approval-request" ||
                  event.kind === "child-agent-activity" ||
                  event.kind === "outside-content-read"
                ) {
                  seen.push(event);
                }
              }),
            ),
          );
          yield* Effect.sleep("1 millis");
          // Two requests from the same unseen call are one subagent run.
          for (const id of ["subagent-permission-1", "subagent-permission-2"]) {
            client.request({
              kind: "request",
              id,
              method: "session/request_permission",
              params: {
                sessionId: "agent-session-1",
                toolCall: { toolCallId: "child-call-3" },
                options: [
                  { optionId: "allow", name: "Allow", kind: "allow_once" },
                  { optionId: "reject", name: "Reject", kind: "reject_once" },
                ],
              },
            });
            yield* Effect.sleep("5 millis");
          }
          return seen;
        }),
      ),
    );
    expect(events.map((event) => event.kind)).toEqual([
      "child-agent-activity",
      "outside-content-read",
      "approval-request",
      "approval-request",
    ]);
    expect(events[0]).toMatchObject({
      childAgentId: "child-call-3",
      status: "running",
      summary:
        "Goose is running an agent. Octant cannot see its tool calls or when it ends, only the approvals it asks for.",
    });
    expect(events[1]).toMatchObject({ toolCallId: "child-call-3", source: "hosted-tool" });
    // Each event takes its own place in the session's sequence.
    const sequences = events.map((event) => event.sequence);
    expect(new Set(sequences).size).toBe(sequences.length);
  });

  it("answers a gated session form exactly once and cancels only its pending native callback", async () => {
    const { driver, client } = fixture(
      { ...vibe, elicitationVersions: ["3.0.3"] },
      { runtimeVersion: "3.0.3", authentication: "subscription" },
    );
    let finishPrompt: ((value: { stopReason: string }) => void) | undefined;
    client.prompt.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishPrompt = resolve;
        }),
    );
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          const events: ProviderRuntimeEvent[] = [];
          yield* Effect.forkScoped(
            Stream.runForEach(yield* connection.subscribe, (event) =>
              Effect.sync(() => {
                events.push(event);
              }),
            ),
          );
          yield* connection.send({ sessionId, prompt: "Choose", attachments: [], tools: [] });
          const form = (id: string, sourceSessionId = "agent-session-1") => ({
            kind: "request" as const,
            id,
            method: "elicitation/create" as const,
            params: {
              sessionId: sourceSessionId,
              mode: "form" as const,
              message: "Choose formats",
              requestedSchema: {
                type: "object",
                required: ["q0"],
                properties: {
                  q0: {
                    type: "array",
                    description: "Formats?",
                    items: { anyOf: [{ const: "PDF" }, { const: "Text" }] },
                  },
                },
              },
            },
          });
          client.request(form("foreign", "other-native-session"));
          client.request(form("native-form"));
          yield* Effect.sleep("5 millis");
          const question = events.find((event) => event.kind === "user-input-request");
          if (question?.kind !== "user-input-request") throw new Error("question missing");
          expect(question.questionnaire?.questions[0]?.selection).toBe("multiple");
          expect(client.reject).toHaveBeenCalledWith("foreign", -32602, expect.any(String));
          const bad = yield* Effect.exit(
            connection.answerUserInput({
              sessionId,
              requestId: question.requestId,
              answer: "invalid",
            }),
          );
          expect(bad._tag).toBe("Failure");
          const answer = JSON.stringify({
            version: 1,
            answers: [{ questionId: "q0", selectedOptionIds: ["o0", "o1"] }],
          });
          yield* connection.answerUserInput({ sessionId, requestId: question.requestId, answer });
          expect(client.respond).toHaveBeenCalledWith("native-form", {
            action: "accept",
            content: { q0: ["PDF", "Text"] },
          });
          expect(
            (yield* Effect.exit(
              connection.answerUserInput({ sessionId, requestId: question.requestId, answer }),
            ))._tag,
          ).toBe("Failure");
          client.request(form("cancel-form"));
          yield* connection.interrupt(sessionId);
          expect(client.respond).toHaveBeenCalledWith("cancel-form", { action: "cancel" });
          finishPrompt?.({ stopReason: "cancelled" });
          yield* Effect.sleep("1 millis");
          client.request(form("late"));
          expect(client.reject).toHaveBeenCalledWith("late", -32602, expect.any(String));
          expect(client.respond).toHaveBeenCalledTimes(2);
        }),
      ),
    );
  });

  it.each(["duplicate callback", "failed write"] as const)(
    "never replays an uncertain form after a %s",
    async (scenario) => {
      const { driver, client } = fixture(
        { ...vibe, elicitationVersions: ["3.0.3"] },
        { runtimeVersion: "3.0.3", authentication: "subscription" },
      );
      let finishPrompt: ((value: { stopReason: string }) => void) | undefined;
      client.prompt.mockImplementation(
        () =>
          new Promise((resolve) => {
            finishPrompt = resolve;
          }),
      );
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
            const events: ProviderRuntimeEvent[] = [];
            yield* Effect.forkScoped(
              Stream.runForEach(yield* connection.subscribe, (event) =>
                Effect.sync(() => {
                  events.push(event);
                }),
              ),
            );
            yield* connection.send({ sessionId, prompt: "Choose", attachments: [], tools: [] });
            const form = {
              kind: "request" as const,
              id: "native",
              method: "elicitation/create" as const,
              params: {
                sessionId: "agent-session-1",
                mode: "form" as const,
                message: "Choose",
                requestedSchema: {
                  type: "object",
                  required: ["q0"],
                  properties: {
                    q0: {
                      type: "string",
                      description: "Format?",
                      oneOf: [{ const: "PDF" }, { const: "Text" }],
                    },
                  },
                },
              },
            };
            client.request(form);
            yield* Effect.sleep("1 millis");
            const question = events.find((event) => event.kind === "user-input-request");
            if (question?.kind !== "user-input-request") throw new Error("question missing");
            if (scenario === "duplicate callback") client.request(form);
            else client.respond.mockRejectedValueOnce(new Error("write failed"));
            const input = {
              sessionId,
              requestId: question.requestId,
              answer: JSON.stringify({
                version: 1,
                answers: [{ questionId: "q0", selectedOptionIds: ["o0"] }],
              }),
            };
            expect((yield* Effect.exit(connection.answerUserInput(input)))._tag).toBe("Failure");
            expect((yield* Effect.exit(connection.answerUserInput(input)))._tag).toBe("Failure");
            yield* Effect.sleep("1 millis");
            expect(events.filter((event) => event.kind === "failed")).toHaveLength(1);
            expect(client.respond).toHaveBeenCalledTimes(scenario === "failed write" ? 1 : 0);
            finishPrompt?.({ stopReason: "end_turn" });
            yield* Effect.sleep("1 millis");
            expect(events.some((event) => event.kind === "completed")).toBe(false);
          }),
        ),
      );
    },
  );

  const { elicitationVersions: _forms, ...vibeWithoutForms } = vibe;
  it.each([
    { profile: vibeWithoutForms, version: "3.0.3", expected: "unsupported" },
    { profile: vibe, version: "3.0.2", expected: "unavailable" },
    { profile: vibe, version: "3.0.4", expected: "supported" },
    { profile: vibe, version: "3.0.3", expected: "supported" },
  ])(
    "reports questions as $expected for the selected verified version",
    async ({ profile, version, expected }) => {
      const { driver } = fixture(profile, {
        runtimeVersion: version,
        authentication: "subscription",
      });
      const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
      expect(result.capabilities.userQuestions).toBe(expected);
    },
  );

  it.each([
    ["full-access", true],
    ["approval-gated", true],
  ] as const)(
    "asks a newer release's session form in a %s session as at every level",
    async (executionPolicy, asked) => {
      const { driver, client } = fixture(vibe, {
        runtimeVersion: "3.0.4",
        authentication: "subscription",
      });
      client.prompt.mockImplementation(() => new Promise(() => {}));
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({ sessionId, modelId, executionPolicy });
            const events: ProviderRuntimeEvent[] = [];
            yield* Effect.forkScoped(
              Stream.runForEach(yield* connection.subscribe, (event) =>
                Effect.sync(() => {
                  events.push(event);
                }),
              ),
            );
            yield* connection.send({ sessionId, prompt: "Choose", attachments: [], tools: [] });
            client.request({
              kind: "request",
              id: "native-form",
              method: "elicitation/create",
              params: {
                sessionId: "agent-session-1",
                mode: "form",
                message: "Choose formats",
                requestedSchema: {
                  type: "object",
                  required: ["q0"],
                  properties: {
                    q0: {
                      type: "array",
                      description: "Formats?",
                      items: { anyOf: [{ const: "PDF" }, { const: "Text" }] },
                    },
                  },
                },
              },
            });
            yield* Effect.sleep("5 millis");
            expect(events.some((event) => event.kind === "user-input-request")).toBe(asked);
          }),
        ),
      );
    },
  );

  it("answers single-select questions for agents that support user input", async () => {
    const { driver, client } = fixture(kilo);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          client.request({
            kind: "request",
            id: "question-provider",
            method: "session/request_permission",
            params: {
              sessionId: "agent-session-1",
              toolCall: { toolCallId: "question", title: "Choose" },
              options: [
                { optionId: "q0_opt_0", name: "A", kind: "allow_once" },
                { optionId: "q0_skip", name: "Skip", kind: "reject_once" },
              ],
            },
          });
          yield* Effect.sleep("1 millis");
          yield* connection.answerUserInput({ sessionId, requestId: "request-1", answer: "A" });
          expect(client.respondPermission).toHaveBeenCalledWith("question-provider", "q0_opt_0");
          yield* connection.stop(sessionId);
        }),
      ),
    );
  });

  it("delivers the selected ACP option ID when secret redaction rewrites question option labels", async () => {
    const heldSecret = `acp-held-${"h".repeat(10)}`;
    const issuedSecret = `acp-issued-${"i".repeat(10)}`;
    const release = holdSecretValue(heldSecret);
    noteIssuedSecret(issuedSecret);
    const { driver, client } = fixture(kilo);
    const wrapped = redactProviderRuntimeSecrets(driver);
    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* wrapped.acquire({ instanceId, projectRoot, mode: "code" });
            const runtimeEvents = yield* connection.subscribe;
            yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
            const waiting = yield* Effect.forkChild(
              Stream.runCollect(
                Stream.take(
                  Stream.filter(runtimeEvents, (item) => item.kind === "user-input-request"),
                  1,
                ),
              ),
            );
            client.request({
              kind: "request",
              id: "question-provider",
              method: "session/request_permission",
              params: {
                sessionId: "agent-session-1",
                toolCall: { toolCallId: "question", title: "Pick a profile" },
                options: [
                  { optionId: "q0_opt_0", name: `Deploy with ${heldSecret}`, kind: "allow_once" },
                  { optionId: "q0_opt_1", name: `Deploy with ${issuedSecret}`, kind: "allow_once" },
                  { optionId: "q0_skip", name: "Skip", kind: "reject_once" },
                ],
              },
            });
            const [question] = yield* Fiber.join(waiting);
            if (question?.kind !== "user-input-request") throw new Error("question missing");
            expect(JSON.stringify(question)).not.toContain(heldSecret);
            expect(JSON.stringify(question)).not.toContain(issuedSecret);
            const selectedLabel = question.options[1]?.label;
            if (selectedLabel === undefined) throw new Error("missing second option label");
            expect(selectedLabel).not.toBe(question.options[0]?.label);
            yield* connection.answerUserInput({
              sessionId,
              requestId: question.requestId,
              answer: selectedLabel,
            });
            expect(client.respondPermission).toHaveBeenCalledWith("question-provider", "q0_opt_1");
            yield* connection.stop(sessionId);
          }),
        ),
      );
    } finally {
      release();
    }
  });

  it("fails closed on a permission-shaped question from Mistral Vibe and skips it at the agent", async () => {
    const { driver, client } = fixture(vibe, { authentication: "subscription" });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          const runtimeEvents = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(
            Effect.promise(() => collectTerminal(runtimeEvents)),
          );
          client.request({
            kind: "request",
            id: "question-provider",
            method: "session/request_permission",
            params: {
              sessionId: "agent-session-1",
              toolCall: { toolCallId: "question", title: "Choose" },
              options: [
                { optionId: "q0_opt_0", name: "A", kind: "allow_once" },
                { optionId: "q0_skip", name: "Skip", kind: "reject_once" },
              ],
            },
          });
          const events = yield* Fiber.join(collected);
          expect(events.map((event) => event.kind)).toEqual(["failed"]);
          expect(client.respondPermission).toHaveBeenCalledWith("question-provider", "q0_skip");
          const failure = yield* Effect.flip(
            connection.answerUserInput({ sessionId, requestId: "request-1", answer: "A" }),
          );
          // Questions travel as forms on this release, and no form was asked.
          expect(failure.category).toBe("protocol");
          yield* connection.stop(sessionId);
        }),
      ),
    );
  });

  it("resolves a Mistral Vibe API key only at process launch and never exposes it", async () => {
    const { driver, starts, credentialResolver } = fixture(vibe, { authentication: "api-key" });
    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));

    expect(credentialResolver.has).toHaveBeenCalledWith(instanceId);
    expect(credentialResolver.resolve).toHaveBeenCalledWith(instanceId);
    expect(starts).toEqual([
      {
        binaryPath,
        root: managedHome,
        managedHome,
        mode: "chat",
        executionPolicy: "approval-gated",
        purpose: "probe",
        apiKey: "secret-provider-key",
        onProcessStarted: expect.any(Function),
      },
    ]);
    expect(result).toMatchObject({ credentialStatus: "stored" });
    expect(JSON.stringify(result)).not.toContain("secret-provider-key");
  });

  describe("Google Antigravity's sign-in choice", () => {
    const antigravity = acpProviderProfiles.antigravity;
    const agyAuthMethods = [
      { id: "oauth-personal" },
      { id: "oauth-business" },
      { id: "gemini-api-key" },
      { id: "agent-platform" },
    ];

    it("the API key reaches agy acp as GEMINI_API_KEY, chosen as its sign-in, and never appears in what Octant records", async () => {
      const { driver, client, starts, registry } = fixture(antigravity, {
        authentication: "api-key",
        authMethods: agyAuthMethods,
        runtimeVersion: "1.5.12",
      });
      const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));

      expect(starts[0]).toMatchObject({ apiKey: "secret-provider-key" });
      const environment = sanitizeAcpEnvironment(
        antigravity,
        {},
        { managedHome, apiKey: "secret-provider-key" },
      );
      expect(environment.GEMINI_API_KEY).toBe("secret-provider-key");
      expect(environment).not.toHaveProperty("GOOGLE_CLOUD_PROJECT");
      expect(client.authenticateWith).toHaveBeenCalledExactlyOnceWith("gemini-api-key");
      expect(client.authenticateWith.mock.invocationCallOrder[0]).toBeLessThan(
        client.newSession.mock.invocationCallOrder[0] ?? 0,
      );
      expect(result).toMatchObject({ credentialStatus: "stored" });
      expect(JSON.stringify(result)).not.toContain("secret-provider-key");
      expect(JSON.stringify(registry.observedState(instanceId))).not.toContain(
        "secret-provider-key",
      );
    });

    it("passes an Agent Platform project and location and chooses that sign-in for every launch", async () => {
      const googleCloud = { project: "octant-example-1", location: "us-central1" };
      const { driver, client, starts, credentialResolver } = fixture(antigravity, {
        authentication: "agent-platform",
        googleCloud,
        authMethods: agyAuthMethods,
        runtimeVersion: "1.5.12",
      });
      await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          }),
        ),
      );

      expect(credentialResolver.resolve).not.toHaveBeenCalled();
      expect(starts).toHaveLength(2);
      for (const start of starts) {
        expect(start).toMatchObject({ googleCloud });
        expect(start).not.toHaveProperty("apiKey");
      }
      expect(sanitizeAcpEnvironment(antigravity, {}, { managedHome, googleCloud })).toMatchObject({
        GOOGLE_CLOUD_PROJECT: "octant-example-1",
        GOOGLE_CLOUD_LOCATION: "us-central1",
      });
      expect(client.authenticateWith.mock.calls).toEqual([["agent-platform"], ["agent-platform"]]);
    });

    it("names a sign-in agy never offered as not offered, so the fix is the CLI, not the key", async () => {
      const { driver, client } = fixture(antigravity, {
        authentication: "api-key",
        authMethods: [{ id: "oauth-personal" }],
        runtimeVersion: "1.5.12",
      });
      const failure = await Effect.runPromise(
        Effect.flip(Effect.scoped(driver.probe({ instanceId }))),
      );
      expect(failure).toMatchObject({
        category: "unauthenticated",
        reason: "authentication-required",
        signInNotOffered: true,
        message:
          "Google Antigravity did not offer Gemini API key sign-in. Update Google Antigravity, or choose another sign-in in Settings.",
      });
      expect(client.authenticateWith).not.toHaveBeenCalled();
      expect(client.newSession).not.toHaveBeenCalled();
    });

    it("a sign-in agy refuses still asks the person to check it, not to update the CLI", async () => {
      const { driver, client } = fixture(antigravity, {
        authentication: "api-key",
        authMethods: agyAuthMethods,
        runtimeVersion: "1.5.12",
      });
      client.authenticateWith.mockRejectedValueOnce(new AcpFailure("remote", "method not found"));
      const failure = await Effect.runPromise(
        Effect.flip(Effect.scoped(driver.probe({ instanceId }))),
      );
      expect(failure).toMatchObject({
        category: "unauthenticated",
        reason: "authentication-required",
        message:
          "Google Antigravity refused its Gemini API key sign-in. Check it in Settings, then retry.",
      });
      expect(failure).not.toHaveProperty("signInNotOffered");
    });

    it("leaves a personal Google sign-in to the CLI's own cached login", async () => {
      for (const authentication of ["provider-owned", undefined] as const) {
        const { driver, client, starts } = fixture(antigravity, {
          ...(authentication === undefined ? {} : { authentication }),
          authMethods: agyAuthMethods,
          runtimeVersion: "1.5.12",
        });
        await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
        expect(client.authenticateWith).not.toHaveBeenCalled();
        expect(starts[0]).not.toHaveProperty("apiKey");
        expect(starts[0]).not.toHaveProperty("googleCloud");
      }
    });
  });

  it("does not consult the credential broker for subscription or provider-owned authentication", async () => {
    for (const [profile, authentication] of [
      [vibe, "subscription"],
      [kilo, undefined],
      [kimi, undefined],
      [acpProviderProfiles.glm, "provider-owned"],
      [acpProviderProfiles.gemini, "provider-owned"],
      [acpProviderProfiles.cline, "provider-owned"],
      [acpProviderProfiles.qwen, "provider-owned"],
    ] as const) {
      const { driver, credentialResolver } = fixture(
        profile,
        authentication === undefined ? {} : { authentication },
      );
      await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
      expect(credentialResolver.has).not.toHaveBeenCalled();
      expect(credentialResolver.resolve).not.toHaveBeenCalled();
    }
  });

  it("does not offer browser authentication for provider-owned profiles", () => {
    for (const kind of [
      "kilo",
      "devin",
      "mistral-vibe",
      "grok",
      "glm",
      "gemini",
      "copilot",
      "cline",
      "qwen",
      "kimi-code",
    ] as const satisfies AcpProviderKind[]) {
      const { driver } = fixture(acpProviderProfiles[kind]);
      expect(driver.beginAuthentication).toBeUndefined();
      expect(driver.completeAuthentication).toBeUndefined();
    }
  });
});

it("resumes the same native session after recreating the driver", async () => {
  const first = fixture(vibe);
  const handle = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* first.driver.acquire({ instanceId, mode: "code", projectRoot });
        const started = yield* connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
        });
        yield* connection.stop(sessionId);
        return started;
      }),
    ),
  );
  if (handle.resumeCursor === undefined) throw new Error("Missing cursor");
  const cursor = handle.resumeCursor;
  const restarted = fixture(vibe);
  const result = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* restarted.driver.acquire({
          instanceId,
          mode: "code",
          projectRoot,
        });
        return yield* connection.resume({
          sessionId,
          resumeCursor: cursor,
          executionPolicy: "approval-gated",
        });
      }),
    ),
  );
  expect(result.resumeCursor).toEqual(cursor);
});

it("keeps a retained native session identity reserved while it is idle", async () => {
  const { driver, registry } = fixture(vibe, { runtimeVersion: "2.25.0" });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* driver.acquire({ instanceId, mode: "code", projectRoot });
        yield* connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
        });
        const events = yield* connection.subscribe;
        const terminal = yield* Effect.forkChild(Effect.promise(() => collectTerminal(events)));
        yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
        yield* Fiber.join(terminal);
        yield* connection.stop(sessionId);

        const claim = registry.claimNativeSession(
          instanceId,
          JSON.stringify(["acp-native", vibe.kind, "agent-session-1"]),
        );
        expect(claim.status).toBe("refused");
      }),
    ),
  );
});

it.each([
  ["Google Antigravity keeps", acpProviderProfiles.antigravity, "refused"],
  ["an agent with no reviewed warm release closes", acpProviderProfiles.gemini, "claimed"],
  ["Mistral Vibe, newer than its reviewed warm release, keeps", vibe, "refused"],
] as const)(
  "%s its process between turns on a newer release",
  async (_label, profile, expected) => {
    const { driver, registry } = fixture(profile, { runtimeVersion: "9.9.9" });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, mode: "code", projectRoot });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          const events = yield* connection.subscribe;
          const terminal = yield* Effect.forkChild(Effect.promise(() => collectTerminal(events)));
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          yield* Fiber.join(terminal);
          yield* connection.stop(sessionId);
          const claim = registry.claimNativeSession(
            instanceId,
            JSON.stringify(["acp-native", profile.kind, "agent-session-1"]),
          );
          expect(claim.status).toBe(expected);
        }),
      ),
    );
  },
);

it.each([
  ["stays warm through a late update for the finished turn", "late-update"],
  ["closes on a request it would have to answer", "request"],
] as const)("Google Antigravity's process parked between turns %s", async (_label, activity) => {
  const { driver, client, registry, starts, active } = fixture(acpProviderProfiles.antigravity, {
    runtimeVersion: "9.9.9",
  });
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, mode: "code", projectRoot });
          const started = yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
          });
          const events = yield* connection.subscribe;
          const terminal = yield* Effect.forkChild(Effect.promise(() => collectTerminal(events)));
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          yield* Fiber.join(terminal);
          yield* connection.stop(sessionId);
          expect(active()).toBe(1);
          if (activity === "late-update") {
            // The CLI's delayed usage and a trailing chunk for the finished turn.
            client.emit({
              kind: "notification",
              method: "session/update",
              params: {
                sessionId: "agent-session-1",
                update: { sessionUpdate: "usage_update", used: 1200, size: 200000 },
              },
            });
            client.emit({
              kind: "notification",
              method: "session/update",
              params: {
                sessionId: "agent-session-1",
                update: {
                  sessionUpdate: "agent_message_chunk",
                  content: { type: "text", text: "late" },
                },
              },
            });
            expect(active()).toBe(1);
            if (started.resumeCursor === undefined) throw new Error("Missing cursor");
            const before = starts.length;
            yield* connection.resume({
              sessionId,
              resumeCursor: started.resumeCursor,
              executionPolicy: "approval-gated",
            });
            expect(starts).toHaveLength(before);
            expect(client.resumeSession).not.toHaveBeenCalled();
            yield* connection.stop(sessionId);
          } else {
            client.request(permissionRequest("late-permission", "late-call"));
            yield* Effect.promise(() => vi.waitFor(() => expect(active()).toBe(0)));
          }
        }),
      ),
    );
  } finally {
    await registry.closeAll();
  }
});

it("never takes up a retained session opened under another reviewer or another of the person's setups", async () => {
  const own = {
    subagents: false,
    webTools: true,
    skills: true,
    toolServers: true,
    hooks: true,
    projectCode: false,
  } as const;
  const cases = [
    { first: { autoApprove: true }, second: { autoApprove: false }, mode: "ask" },
    { first: { autoApprove: false }, second: { autoApprove: true }, mode: "auto-approve" },
    { first: { nativeSetup: own }, second: {}, mode: "ask" },
    { first: {}, second: { nativeSetup: own }, mode: "ask" },
    { first: { nativePromptPrediction: true }, second: {}, mode: "ask" },
    { first: {}, second: { nativePromptPrediction: true }, mode: "ask" },
  ] as const;
  for (const { first, second, mode } of cases) {
    const { driver, client, starts } = fixture(vibe, { runtimeVersion: "2.25.0" });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, mode: "code", projectRoot });
          const started = yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            ...first,
          });
          const events = yield* connection.subscribe;
          const terminal = yield* Effect.forkChild(Effect.promise(() => collectTerminal(events)));
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          yield* Fiber.join(terminal);
          yield* connection.stop(sessionId);
          if (started.resumeCursor === undefined) throw new Error("Missing cursor");
          const sessionStarts = () => starts.filter((start) => start.purpose !== "probe").length;
          const before = sessionStarts();
          yield* connection.resume({
            sessionId,
            resumeCursor: started.resumeCursor,
            executionPolicy: "approval-gated",
            ...second,
          });
          // A fresh launch under the new setting, resumed the configured way.
          expect(sessionStarts()).toBe(before + 1);
          expect(client.loadSession).toHaveBeenLastCalledWith("agent-session-1", projectRoot);
          expect(client.setConfigOption).toHaveBeenLastCalledWith(expect.anything(), "mode", mode);
          yield* connection.stop(sessionId);
        }),
      ),
    );
  }
});

it("never takes up a retained session that may remember approvals once the thread keeps none", async () => {
  const { driver, starts } = fixture(vibe, { runtimeVersion: "2.25.0" });
  const sessionStarts = () => starts.filter((start) => start.purpose !== "probe").length;
  let cursor: ProviderResumeCursor | undefined;
  const turn = (permissionPersistence: "current-session" | "project-default") =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({
            instanceId,
            mode: "code",
            projectRoot,
            permissionPersistence,
          });
          const handle =
            cursor === undefined
              ? yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" })
              : yield* connection.resume({
                  sessionId,
                  resumeCursor: cursor,
                  executionPolicy: "approval-gated",
                });
          cursor = handle.resumeCursor;
          const events = yield* connection.subscribe;
          const terminal = yield* Effect.forkChild(Effect.promise(() => collectTerminal(events)));
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          yield* Fiber.join(terminal);
          yield* connection.stop(sessionId);
          return sessionStarts();
        }),
      ),
    );
  const first = await turn("current-session");
  expect(await turn("current-session")).toBe(first);
  expect(await turn("project-default")).toBe(first + 1);
});

it("adding Computer use on a resumed task can send the next message", async () => {
  const { driver, client } = fixture(vibe, {
    mcpHttp: true,
    managedToolsBridgeFactory: async () => ({
      server: {
        type: "http",
        name: "octant-tools",
        url: "http://127.0.0.1:43123/mcp/test",
        headers: [],
      },
      port: 43123,
      attested: Promise.resolve(),
      bind: () => {},
      close: async () => undefined,
    }),
  });
  await withProcessPlatform("darwin", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, mode: "code", projectRoot });
          const started = yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            tools: [],
          });
          yield* connection.stop(sessionId);
          if (started.resumeCursor === undefined) throw new Error("Missing cursor");
          yield* connection.resume({
            sessionId,
            resumeCursor: started.resumeCursor,
            executionPolicy: "approval-gated",
            tools: [{ name: "octant_computer", inputSchema: { type: "object" } }],
          });
          yield* connection.send({
            sessionId,
            prompt: "Use the selected computer tool",
            attachments: [],
            tools: [{ name: "octant_computer", inputSchema: { type: "object" } }],
          });
          yield* connection.stop(sessionId);
          yield* connection.resume({
            sessionId,
            resumeCursor: started.resumeCursor,
            executionPolicy: "approval-gated",
            tools: [],
          });
          yield* connection.send({
            sessionId,
            prompt: "Continue without tools",
            attachments: [],
            tools: [],
          });
          expect(client.newSession).toHaveBeenCalledOnce();
          expect(client.loadSession).toHaveBeenLastCalledWith("agent-session-1", projectRoot);
        }),
      ),
    ),
  );
});

it("forwards ACP client capability requests through managed tools and answers their JSON-RPC requests", async () => {
  const bridgeFactory = async () => ({
    server: {
      type: "http" as const,
      name: "octant-tools",
      url: "http://127.0.0.1:43123/mcp/test",
      headers: [],
    },
    port: 43123,
    attested: Promise.resolve(),
    bind: () => {},
    close: async () => undefined,
  });
  const { driver, client } = fixture(vibe, {
    mcpHttp: true,
    managedToolsBridgeFactory: bridgeFactory,
  });
  const readTool = {
    name: ACP_CLIENT_TOOL_NAMES.readTextFile,
    inputSchema: { type: "object" },
  } as const;
  let finishPrompt: ((result: { readonly stopReason: "end_turn" }) => void) | undefined;
  client.prompt.mockImplementation(
    async () =>
      new Promise((resolve) => {
        finishPrompt = resolve;
      }),
  );

  await withProcessPlatform("darwin", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            tools: [readTool],
          });
          const events = yield* connection.subscribe;
          const send = yield* Effect.forkChild(
            connection.send({
              sessionId,
              prompt: "Read the file",
              attachments: [],
              tools: [readTool],
            }),
          );
          yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));

          const firstEventFiber = yield* Effect.forkChild(
            Stream.runHead(events.pipe(Stream.filter((event) => event.kind === "tool-request"))),
          );
          client.request({
            kind: "request",
            id: "read-1",
            method: "fs/read_text_file",
            capability: "readTextFile",
            params: {
              sessionId: "agent-session-1",
              path: "/tmp/octant-acp-driver/README.md",
              line: null,
              _meta: { trace: "ignored" },
            },
          });
          const firstOption = yield* Fiber.join(firstEventFiber);
          if (firstOption._tag === "None")
            throw new Error("Expected the read capability tool request.");
          const firstEvent = firstOption.value;
          if (firstEvent.kind !== "tool-request")
            throw new Error("Expected the read capability tool request.");
          yield* connection.answerTool({
            sessionId,
            requestId: firstEvent.requestId,
            resultJson: JSON.stringify({ content: "hello" }),
            isError: false,
          });
          expect(firstEvent.toolName).toBe(ACP_CLIENT_TOOL_NAMES.readTextFile);
          expect(firstEvent.inputJson).toBe('{"path":"/tmp/octant-acp-driver/README.md"}');
          yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
          expect(client.respond).toHaveBeenCalledWith("read-1", { content: "hello" });

          const unhandled: unknown[] = [];
          const onUnhandled = (reason: unknown) => unhandled.push(reason);
          process.on("unhandledRejection", onUnhandled);
          client.respond.mockRejectedValueOnce(new Error("transport closed"));
          const closedEvents = yield* connection.subscribe;
          const closedEventFiber = yield* Effect.forkChild(
            Stream.runHead(
              closedEvents.pipe(Stream.filter((event) => event.kind === "tool-request")),
            ),
          );
          client.request({
            kind: "request",
            id: "read-closed",
            method: "fs/read_text_file",
            capability: "readTextFile",
            params: { sessionId: "agent-session-1", path: "/tmp/closed" },
          });
          const closedOption = yield* Fiber.join(closedEventFiber);
          if (closedOption._tag === "None")
            throw new Error("Expected the closed transport tool request.");
          const closedEvent = closedOption.value;
          if (closedEvent.kind !== "tool-request")
            throw new Error("Expected the closed transport tool request.");
          yield* connection.answerTool({
            sessionId,
            requestId: closedEvent.requestId,
            resultJson: JSON.stringify({ content: "closed" }),
            isError: false,
          });
          yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
          process.off("unhandledRejection", onUnhandled);
          expect(unhandled).toEqual([]);

          const secondEvents = yield* connection.subscribe;
          const secondEventFiber = yield* Effect.forkChild(
            Stream.runHead(
              secondEvents.pipe(Stream.filter((event) => event.kind === "tool-request")),
            ),
          );
          client.request({
            kind: "request",
            id: "read-2",
            method: "fs/read_text_file",
            capability: "readTextFile",
            params: { sessionId: "agent-session-1", path: "/tmp/missing" },
          });
          const secondOption = yield* Fiber.join(secondEventFiber);
          if (secondOption._tag === "None")
            throw new Error("Expected the second read capability tool request.");
          const secondEvent = secondOption.value;
          if (secondEvent.kind !== "tool-request")
            throw new Error("Expected the second read capability tool request.");
          yield* connection.answerTool({
            sessionId,
            requestId: secondEvent.requestId,
            resultJson: JSON.stringify({ error: "file-unreadable" }),
            isError: true,
          });
          yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
          expect(client.reject).toHaveBeenCalledWith("read-2", -32000, "file-unreadable");

          const thirdEvents = yield* connection.subscribe;
          const thirdEventFiber = yield* Effect.forkChild(
            Stream.runHead(
              thirdEvents.pipe(Stream.filter((event) => event.kind === "tool-request")),
            ),
          );
          client.request({
            kind: "request",
            id: "read-3",
            method: "fs/read_text_file",
            capability: "readTextFile",
            params: { sessionId: "agent-session-1", path: "/tmp/detached" },
          });
          const thirdOption = yield* Fiber.join(thirdEventFiber);
          if (thirdOption._tag === "None")
            throw new Error("Expected the message-carrying tool request.");
          const thirdEvent = thirdOption.value;
          if (thirdEvent.kind !== "tool-request")
            throw new Error("Expected the message-carrying tool request.");
          yield* connection.answerTool({
            sessionId,
            requestId: thirdEvent.requestId,
            resultJson: JSON.stringify({
              error: "computer-use-not-attached",
              message: "Octant's Computer tool is not attached to this turn.",
            }),
            isError: true,
          });
          yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
          expect(client.reject).toHaveBeenCalledWith(
            "read-3",
            -32000,
            "Octant's Computer tool is not attached to this turn.",
          );

          client.request({
            kind: "request",
            id: "missing-1",
            method: "fs/write_text_file",
            capability: "writeTextFile",
            params: { sessionId: "agent-session-1", path: "/tmp/file", content: "no" },
          });
          client.request({
            kind: "request",
            id: "foreign-1",
            method: "fs/read_text_file",
            capability: "readTextFile",
            params: { sessionId: "other-session", path: "/tmp/file" },
          });
          yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
          expect(client.reject).toHaveBeenCalledWith("missing-1", -32601, "Method not found");
          expect(client.reject).toHaveBeenCalledWith("foreign-1", -32602, "Invalid params");

          finishPrompt?.({ stopReason: "end_turn" });
          yield* Fiber.join(send);
        }),
      ),
    ),
  );
});

it("serves native ACP client capabilities without negotiating the HTTP MCP bridge", async () => {
  const { unadvertisedHttpMcpVersions: _ignored, ...profile } = vibe;
  const nativeTools = Object.values(ACP_CLIENT_TOOL_NAMES).map((name) => ({
    name,
    inputSchema: { type: "object" },
  }));
  const { driver, client, starts } = fixture(profile, {
    runtimeVersion: "7.4.11",
  });
  client.prompt.mockImplementation(
    async () => new Promise<{ readonly stopReason: "end_turn" }>(() => undefined),
  );

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
        yield* connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          tools: nativeTools,
        });
        expect(starts[0]).toMatchObject({
          clientCapabilities: {
            readTextFile: true,
            writeTextFile: true,
            terminal: true,
          },
        });
        const events = yield* connection.subscribe;
        yield* Effect.forkChild(
          connection.send({
            sessionId,
            prompt: "Read the file",
            attachments: [],
            tools: nativeTools,
          }),
        );
        yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
        const eventFiber = yield* Effect.forkChild(
          Stream.runHead(events.pipe(Stream.filter((event) => event.kind === "tool-request"))),
        );
        client.request({
          kind: "request",
          id: "native-read-1",
          method: "fs/read_text_file",
          capability: "readTextFile",
          params: {
            sessionId: "agent-session-1",
            path: "/tmp/octant-acp-driver/README.md",
          },
        });
        const option = yield* Fiber.join(eventFiber);
        if (option._tag === "None") throw new Error("Expected a native capability request.");
        const event = option.value;
        if (event.kind !== "tool-request") throw new Error("Expected a tool request event.");
        expect(event.toolName).toBe(ACP_CLIENT_TOOL_NAMES.readTextFile);
        expect(event.inputJson).toBe('{"path":"/tmp/octant-acp-driver/README.md"}');
        yield* connection.answerTool({
          sessionId,
          requestId: event.requestId,
          resultJson: JSON.stringify({ content: "hello" }),
          isError: false,
        });
        yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
        expect(client.respond).toHaveBeenCalledWith("native-read-1", { content: "hello" });
      }),
    ),
  );
});

it("requires the HTTP MCP bridge when ACP native and bridge tools are mixed", async () => {
  const { unadvertisedHttpMcpVersions: _ignored, ...profile } = vibe;
  const bridgeFactory = async () => ({
    server: {
      type: "http" as const,
      name: "octant-tools",
      url: "http://127.0.0.1:43123/mcp/test",
      headers: [],
    },
    port: 43123,
    attested: Promise.resolve(),
    bind: () => {},
    close: async () => undefined,
  });
  const { driver } = fixture(profile, { managedToolsBridgeFactory: bridgeFactory });
  const mixedTools = [
    {
      name: ACP_CLIENT_TOOL_NAMES.readTextFile,
      inputSchema: { type: "object" },
    },
    { name: "octant_computer", inputSchema: { type: "object" } },
  ];

  await withProcessPlatform("darwin", async () => {
    await expect(
      Effect.runPromise(
        Effect.scoped(
          Effect.flip(
            Effect.gen(function* () {
              const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
              return yield* connection.start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
                tools: mixedTools,
              });
            }),
          ),
        ),
      ),
    ).resolves.toMatchObject({ category: "unsupported" });
  });
});

it("refuses a durable cursor in another Project before starting a process", async () => {
  const first = fixture(vibe);
  const cursor = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* first.driver.acquire({ instanceId, projectRoot, mode: "code" });
        return (yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }))
          .resumeCursor;
      }),
    ),
  );
  if (cursor === undefined) throw new Error("missing cursor");
  const restarted = fixture(vibe);
  const refused = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* restarted.driver.acquire({
          instanceId,
          projectRoot: "/another-project",
          mode: "code",
        });
        return yield* Effect.flip(
          connection.resume({ sessionId, resumeCursor: cursor, executionPolicy: "approval-gated" }),
        );
      }),
    ),
  );
  expect(refused.category).toBe("stale-resume");
  expect(restarted.starts).toEqual([]);
});

it("refuses a provider that replaces the native identity during resume", async () => {
  const { driver, client } = fixture(vibe);
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
        const handle = yield* connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
        });
        if (handle.resumeCursor === undefined) throw new Error("missing cursor");
        yield* connection.stop(sessionId);
        client.loadSession.mockResolvedValueOnce({
          sessionId: "replacement",
          configOptions: client.configOptions,
        });
        const refused = yield* Effect.flip(
          connection.resume({
            sessionId,
            resumeCursor: handle.resumeCursor,
            executionPolicy: "approval-gated",
          }),
        );
        expect(refused.category).toBe("stale-resume");
        expect(client.prompt).not.toHaveBeenCalled();
      }),
    ),
  );
});

it("fails a resume as stale, and opens no empty session in its place, when the agent cannot find a session it wrote under another home", async () => {
  const first = fixture(vibe);
  const cursor = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* first.driver.acquire({ instanceId, projectRoot, mode: "code" });
        return (yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }))
          .resumeCursor;
      }),
    ),
  );
  if (cursor === undefined) throw new Error("missing cursor");
  // A later launch of the same thread whose home differs (Strict or the
  // person's setup toggled, or the level moved between a confined launch and
  // an open one): the agent's session store follows its home, so the load
  // answers not found.
  const moved = fixture(vibe);
  moved.client.loadSession.mockRejectedValueOnce(
    new AcpFailure("remote", "Resource not found: session agent-session-1"),
  );
  moved.client.resumeSession.mockRejectedValueOnce(
    new AcpFailure("remote", "Resource not found: session agent-session-1"),
  );
  const refused = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* moved.driver.acquire({ instanceId, projectRoot, mode: "code" });
        return yield* Effect.flip(
          connection.resume({ sessionId, resumeCursor: cursor, executionPolicy: "full-access" }),
        );
      }),
    ),
  );
  expect(refused.category).toBe("stale-resume");
  // The thread's conversation is not swapped for a session that knows none
  // of it: nothing new is opened and nothing is sent.
  expect(moved.client.newSession).not.toHaveBeenCalled();
  expect(moved.client.prompt).not.toHaveBeenCalled();
  expect(moved.active()).toBe(0);
});

describe("Devin model configuration", () => {
  const pairing = "fusion-gpt-6-1-sol-high-sidekick-swe-2-medium";
  const thinking = {
    type: "select" as const,
    id: "thought_level",
    name: "Thinking",
    category: "thought_level",
    currentValue: "high",
    options: [
      { value: "low", name: "Low" },
      { value: "high", name: "High" },
    ],
  };
  const speed = {
    type: "select" as const,
    id: "speed",
    name: "Speed",
    category: "model_config",
    currentValue: "standard",
    options: [
      { value: "standard", name: "Standard" },
      { value: "fast", name: "Fast" },
    ],
  };

  it("discovers each model's own effort and speed with normalized pairing choices", async () => {
    const { driver, client } = fixture(devin);
    const model = {
      type: "select" as const,
      id: "model",
      name: "Model",
      currentValue: "agent-k2",
      options: [
        { value: "agent-k2", name: "Agent K2" },
        { value: pairing, name: "Fusion (GPT-6.1 Sol High Thinking + SWE-2 Medium)" },
      ],
    };
    client.newSession.mockResolvedValue({ sessionId: "probe", configOptions: [model] });
    client.setConfigOption.mockImplementation(async (_sessionId, _id, value) => ({
      configOptions: [model, ...(value === pairing ? [thinking, speed] : [])],
    }));
    const probe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(probe.models.find((model) => String(model.id) === "agent-k2")?.options).toEqual([]);
    expect(probe.models.find((model) => String(model.id) === pairing)).toMatchObject({
      configuration: {
        family: "Fusion",
        choices: [
          { id: "lead", displayName: "Lead", value: "GPT-6.1 Sol" },
          { id: "sidekick", displayName: "Sidekick", value: "SWE-2 Medium" },
        ],
      },
      options: [
        {
          id: "thought_level",
          displayName: "Thinking",
          kind: "selection",
          values: ["low", "high"],
        },
        { id: "speed", displayName: "Speed", kind: "selection", values: ["standard", "fast"] },
      ],
    });
  });

  it("keeps usable models when one advertised model is refused during discovery", async () => {
    const { driver, client, registry, active, released } = fixture(devin);
    const model = {
      type: "select" as const,
      id: "model",
      name: "Model",
      currentValue: "agent-k2",
      options: [
        { value: "agent-k2", name: "Agent K2" },
        { value: "unavailable", name: "Unavailable model" },
        { value: pairing, name: "Fusion (GPT-6.1 Sol High Thinking + SWE-2 Medium)" },
      ],
    };
    client.newSession.mockResolvedValue({ sessionId: "probe", configOptions: [model, speed] });
    client.setConfigOption.mockImplementation(async (_sessionId, _id, value) => {
      if (value === "unavailable") throw new AcpFailure("remote", "ACP request failed.", "model");
      return { configOptions: [model, ...(value === pairing ? [thinking] : [])] };
    });

    const probe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(probe.readiness).toBe("ready");
    expect(probe.models.map((model) => String(model.id))).toEqual(["agent-k2", pairing]);
    expect(probe.models[0]?.options).toEqual([]);
    expect(probe.models[1]?.options).toEqual([
      {
        id: "thought_level",
        displayName: "Thinking",
        kind: "selection",
        values: ["low", "high"],
      },
    ]);
    expect(registry.observedState(instanceId)).toEqual(probe);
    expect(active()).toBe(0);
    expect(released()).toBe(1);
  });

  it("reports no selectable models when every advertised model is refused", async () => {
    const { driver, client, registry } = fixture(devin);
    client.setConfigOption.mockRejectedValue(
      new AcpFailure("remote", "ACP request failed.", "model"),
    );

    const probe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(probe.readiness).toBe("degraded");
    expect(probe.models).toEqual([]);
    expect(registry.observedState(instanceId)).toEqual(probe);
  });

  it.each([
    [new AcpFailure("timeout", "ACP request timed out."), "unavailable"],
    [new AcpFailure("closed", "ACP transport failed."), "interrupted"],
    [new AcpFailure("protocol", "ACP response was invalid."), "protocol"],
    [new AcpFailure("remote", "ACP request failed.", "network"), "provider-failed"],
    [new AcpFailure("remote", "ACP request failed.", "configuration"), "provider-failed"],
    [new AcpFailure("remote", "ACP request failed.", "unknown"), "provider-failed"],
    [
      new AcpFailure("remote", "ACP authentication is required.", "authentication"),
      "unauthenticated",
    ],
  ] as const)(
    "fails discovery on %s instead of advertising a partial catalog",
    async (error, category) => {
      const { driver, client, registry, active, released } = fixture(devin);
      client.setConfigOption.mockRejectedValueOnce(error);

      const failure = await Effect.runPromise(
        Effect.scoped(Effect.flip(driver.probe({ instanceId }))),
      );
      expect(failure.category).toBe(category);
      expect(registry.observedState(instanceId)).toBeUndefined();
      expect(active()).toBe(0);
      expect(released()).toBe(1);
    },
  );

  it.each(["start", "resume"] as const)(
    "applies effort and speed before a %s session can send",
    async (operation) => {
      const { driver, client } = fixture(devin);
      let configs = [
        ...client.configOptions.filter((option) => option.id !== devin.reasoningOptionId),
        thinking,
        speed,
      ];
      client.setConfigOption.mockImplementation(async (_session, id, value) => {
        configs = configs.map((option) =>
          option.id === id
            ? { ...option, currentValue: value }
            : id === "thought_level" && option.id === "speed"
              ? { ...option, currentValue: "standard" }
              : option,
        );
        return { configOptions: configs };
      });
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            const input = {
              sessionId,
              modelId: pairing as ProviderModelId,
              executionPolicy: "approval-gated" as const,
              modelOptionValues: { speed: "fast", thought_level: "high" },
            };
            if (operation === "start") yield* connection.start(input);
            else {
              const started = yield* connection.start(input);
              yield* connection.stop(sessionId);
              client.setConfigOption.mockClear();
              if (started.resumeCursor === undefined)
                throw new Error("Expected native Fusion cursor");
              yield* connection.resume({ ...input, resumeCursor: started.resumeCursor });
            }
            yield* connection.stop(sessionId);
          }),
        ),
      );
      const calls = client.setConfigOption.mock.calls.map((call) => call.slice(1));
      expect(calls).toEqual([
        ["model", pairing],
        ["mode", "ask"],
        ["thought_level", "high"],
        ["speed", "fast"],
      ]);
      expect(client.prompt).not.toHaveBeenCalled();
    },
  );

  it.each([{ speed: "fast" }, { mode: "bypass" }])(
    "refuses an unavailable or authority-changing model option",
    async (modelOptionValues) => {
      const { driver, client } = fixture(devin);
      const result = await Effect.runPromiseExit(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            return yield* connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              modelOptionValues,
            });
          }),
        ),
      );
      expect(result._tag).toBe("Failure");
      expect(
        client.setConfigOption.mock.calls.some(
          (call) => call[1] === "speed" || call[2] === "bypass",
        ),
      ).toBe(false);
      expect(client.prompt).not.toHaveBeenCalled();
    },
  );

  it("refuses to send when a later setting resets the requested effort", async () => {
    const { driver, client } = fixture(devin);
    let configs = [
      ...client.configOptions.filter((option) => option.id !== devin.reasoningOptionId),
      thinking,
      speed,
    ];
    client.setConfigOption.mockImplementation(async (_session, id, value) => {
      configs = configs.map((option) =>
        option.id === id
          ? { ...option, currentValue: value }
          : id === "speed" && option.id === "thought_level"
            ? { ...option, currentValue: "low" }
            : option,
      );
      return { configOptions: configs };
    });
    const result = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          return yield* connection.start({
            sessionId,
            modelId: pairing as ProviderModelId,
            executionPolicy: "approval-gated",
            modelOptionValues: { thought_level: "high", speed: "fast" },
          });
        }),
      ),
    );
    expect(result._tag).toBe("Failure");
    expect(client.setConfigOption.mock.calls.at(-1)?.slice(1)).toEqual(["speed", "fast"]);
    expect(client.prompt).not.toHaveBeenCalled();
  });
});

describe("Gemini CLI and Qwen Code Project tools", () => {
  const scratch = mkdtempSync(join(realpathSync(tmpdir()), "octant-acp-project-tools-"));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  let counter = 0;
  const projectWith = (...files: ReadonlyArray<string>) => {
    const root = join(scratch, `project-${++counter}`);
    mkdirSync(root, { recursive: true });
    for (const file of files) {
      mkdirSync(join(root, dirname(file)), { recursive: true });
      writeFileSync(join(root, file), "{}");
    }
    return root;
  };

  const startIn = (
    profile: AcpProviderProfile,
    root: string,
    mode: "code" | "chat" = "code",
    nativeSetup?: ProviderNativeSetup,
    launch: {
      readonly strict?: false;
      readonly executionPolicy?: "approval-gated" | "plan";
    } = {},
  ) => {
    const { driver, starts } = fixture(profile);
    const outcome = Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot: root, mode });
          const result = yield* Effect.result(
            connection.start({
              sessionId,
              modelId,
              executionPolicy: launch.executionPolicy ?? "approval-gated",
              ...(nativeSetup === undefined ? {} : { nativeSetup }),
              ...(launch.strict === false ? { strict: false } : {}),
            }),
          );
          if (result._tag === "Success") yield* connection.stop(sessionId);
          return result;
        }),
      ),
    );
    return { outcome, starts };
  };

  it.each([
    ["gemini", ".gemini/settings.json"],
    ["gemini", ".gemini/agents/reviewer.md"],
    ["gemini", ".gemini/extensions/tools/gemini-extension.json"],
    ["qwen", ".qwen/settings.json"],
    ["qwen", ".qwen/agents/reviewer.md"],
    ["qwen", ".qwen/extensions/tools/qwen-extension.json"],
    ["qwen", ".mcp.json"],
  ] as const)(
    "refuses to start %s in a Project that holds %s and names the file",
    async (kind, file) => {
      const { outcome, starts } = startIn(acpProviderProfiles[kind], projectWith(file));
      const result = await outcome;
      expect(result._tag).toBe("Failure");
      if (result._tag !== "Failure") return;
      expect(result.failure).toMatchObject({ category: "incompatible" });
      const entry = file.startsWith(".mcp") ? file : file.split("/").slice(0, 2).join("/");
      expect(result.failure.message).toContain(`\`${entry}\``);
      expect(result.failure.message).toMatch(/only once you allow this Project's code/);
      expect(result.failure.message).toMatch(/remove or rename/);
      expect(starts).toEqual([]);
    },
  );

  it.each([
    ["gemini", ".gemini/settings.json"],
    ["qwen", ".mcp.json"],
  ] as const)(
    "starts %s in a Project trusted for it, which loads its %s as on its own, and refuses it again without that trust",
    async (kind, file) => {
      const root = projectWith(file);
      const trusted = {
        subagents: true,
        webTools: true,
        skills: true,
        toolServers: true,
        hooks: true,
        projectCode: true,
      } as const;
      const started = startIn(acpProviderProfiles[kind], root, "code", trusted);
      expect((await started.outcome)._tag).toBe("Success");
      expect(started.starts).toHaveLength(1);
      // Plan and an untrusted Project carry no Project code.
      const held = startIn(acpProviderProfiles[kind], root, "code", {
        ...trusted,
        projectCode: false,
      });
      expect((await held.outcome)._tag).toBe("Failure");
    },
  );

  it.each([
    ["gemini", ".gemini/settings.json"],
    ["qwen", ".mcp.json"],
  ] as const)(
    "starts %s outside Strict in a Project holding %s, in Plan too, and refuses it under Strict or with the setup turned off",
    async (kind, file) => {
      const root = projectWith(file);
      // What a Plan session carries: no Project code.
      const planSetup = {
        subagents: true,
        webTools: true,
        skills: true,
        toolServers: false,
        hooks: false,
        projectCode: false,
      } as const;
      const plan = { executionPolicy: "plan" } as const;
      const open = startIn(acpProviderProfiles[kind], root, "code", planSetup, {
        ...plan,
        strict: false,
      });
      expect((await open.outcome)._tag).toBe("Success");
      expect(open.starts).toHaveLength(1);
      const strict = startIn(acpProviderProfiles[kind], root, "code", planSetup, plan);
      expect((await strict.outcome)._tag).toBe("Failure");
      const turnedOff = startIn(acpProviderProfiles[kind], root, "code", undefined, {
        strict: false,
      });
      expect((await turnedOff.outcome)._tag).toBe("Failure");
    },
  );

  it.each(["gemini", "qwen"] as const)(
    "starts %s in a Project without those files, even with an empty settings folder",
    async (kind) => {
      const root = projectWith(`.${kind === "gemini" ? "gemini" : "qwen"}/GEMINI.md`, "AGENTS.md");
      mkdirSync(join(root, `.${kind === "gemini" ? "gemini" : "qwen"}/agents`));
      const { outcome, starts } = startIn(acpProviderProfiles[kind], root);
      expect((await outcome)._tag).toBe("Success");
      expect(starts).toHaveLength(1);
    },
  );

  it.each([
    ["gemini", ".gemini/settings.json"],
    ["qwen", ".qwen/settings.json"],
    ["qwen", ".mcp.json"],
  ] as const)(
    "does not look above the Project root for %s, which reads settings from its own folder only (%s)",
    async (kind, file) => {
      const parent = projectWith(file);
      const root = join(parent, "packages/app");
      mkdirSync(root, { recursive: true });
      const { outcome } = startIn(acpProviderProfiles[kind], root);
      expect((await outcome)._tag).toBe("Success");
    },
  );

  it("starts a Gemini CLI Chat in its managed home whatever the Project holds", async () => {
    const { outcome } = startIn(
      acpProviderProfiles.gemini,
      projectWith(".gemini/settings.json"),
      "chat",
    );
    expect((await outcome)._tag).toBe("Success");
  });

  it("leaves every other ACP runtime without a Project refusal", () => {
    const refusing = Object.values(acpProviderProfiles)
      .filter((profile) => profile.refusesProject !== undefined)
      .map((profile) => profile.kind);
    expect(refusing.sort()).toEqual(["gemini", "qwen"]);
  });
});

describe("an added ACP agent's model selection", () => {
  const added = decodeProviderInstance({
    id: instanceId,
    displayName: "My agent",
    driverKind: "acp-agent",
    configuration: {
      kind: "acp-agent",
      source: { kind: "local", command: binaryPath },
      args: ["acp"],
      install: { executable: binaryPath, integrity: "local-command" },
      trusted: true,
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 3,
    createdAt: "2026-11-18T10:00:00.000Z",
    updatedAt: "2026-11-18T10:00:00.000Z",
  });
  if (added.driverKind !== "acp-agent") throw new Error("not an added agent");
  const profile = addedAcpAgentProfile(added);

  async function start(session: AcpNewSessionResult) {
    const { driver, client } = fixture(profile);
    client.newSession.mockImplementationOnce(async () => session);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          yield* connection.stop(sessionId);
        }),
      ),
    );
    return client;
  }

  it("sets the model with session/set_model when the session reports models and no model option, and selects no mode", async () => {
    const client = await start({
      sessionId: "agent-session-models",
      models: {
        currentModelId: "agent-other",
        availableModels: [
          { modelId: "agent-other", name: "Other" },
          { modelId, name: "Agent K2" },
        ],
      },
    });
    expect(client.call).toHaveBeenCalledWith("session/set_model", {
      sessionId: "agent-session-models",
      modelId,
    });
    expect(client.setConfigOption).not.toHaveBeenCalled();
  });

  it("sets the model through the config option when the session reports one", async () => {
    const client = await start({
      sessionId: "agent-session-options",
      configOptions: [
        {
          type: "select",
          id: "model",
          name: "Model",
          currentValue: "agent-other",
          options: [
            { value: "agent-other", name: "Other" },
            { value: modelId, name: "Agent K2" },
          ],
        },
      ],
    });
    expect(client.setConfigOption).toHaveBeenCalledWith("agent-session-options", "model", modelId);
    expect(client.setConfigOption).not.toHaveBeenCalledWith(
      "agent-session-options",
      "mode",
      expect.anything(),
    );
    expect(client.call).not.toHaveBeenCalledWith("session/set_model", expect.anything());
  });

  it("leaves a session that already opened on the model alone", async () => {
    const client = await start({
      sessionId: "agent-session-current",
      models: { currentModelId: modelId, availableModels: [{ modelId, name: "Agent K2" }] },
    });
    expect(client.call).not.toHaveBeenCalledWith("session/set_model", expect.anything());
    expect(client.setConfigOption).not.toHaveBeenCalled();
  });
});

describe("Vibe's native fork and rewind", () => {
  const target = decodeProviderSessionId("80000000-0000-4000-8000-000000000315");
  const binding = { instanceId, sessionId, projectRoot, mode: "code" as const, modelId };
  const input = {
    ...binding,
    sessionId: target,
    source: { driverKind: "mistral-vibe" as const, value: "agent-session-1", binding },
    anchor: "assistant-1",
  };
  function setup(runtimeVersion = "3.2.0", advertised = true) {
    const f = fixture(vibe, { runtimeVersion });
    const fork = f.driver.forkSession;
    if (fork === undefined) throw new Error("Missing Vibe fork port");
    if (advertised) {
      Object.assign(f.connection.initialized.agentCapabilities.sessionCapabilities, {
        fork: {},
        close: {},
      });
    }
    const message = (id: string, role: "user" | "agent", messageId: string, text: string) =>
      f.client.emit({
        kind: "notification",
        method: "session/update",
        params: {
          sessionId: id,
          update: {
            sessionUpdate: `${role}_message_chunk`,
            messageId,
            content: { type: "text", text },
          },
        },
      });
    const replay = (id: string, extra = false) => {
      const copy = id === "child";
      message(id, "user", copy ? "imported-0" : "user-1", "first");
      message(id, "agent", copy ? "imported-1" : input.anchor, "answer");
      if (!copy || extra) {
        message(id, "user", "user-2", "later");
        message(id, "agent", "assistant-2", "later response");
      }
      return { sessionId: id, configOptions: f.client.configOptions };
    };
    f.client.loadSession.mockImplementation(async (id) => replay(id));
    vi.mocked(f.client.call).mockResolvedValue({ sessionId: "child" });
    return { ...f, fork, message, replay };
  }

  it("binds a verified copy through the selected answer, even when the source is warm", async () => {
    const f = setup();
    f.client.prompt.mockImplementationOnce(async (id) => {
      f.message(id, "agent", "intermediate", "checking");
      f.message(id, "agent", input.anchor, "answer");
      f.message("other", "agent", "wrong", "unrelated");
      return { stopReason: "end_turn" };
    });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
          const stream = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(Effect.promise(() => collectTerminal(stream)));
          yield* connection.send({ sessionId, prompt: "first", attachments: [], tools: [] });
          expect((yield* Fiber.join(collected)).at(-1)).toMatchObject({
            kind: "completed",
            nativeAnchor: input.anchor,
          });
          expect(yield* f.fork(input)).toBeUndefined();
          expect(f.client.loadSession).not.toHaveBeenCalled();
          yield* connection.stop(sessionId);
          expect(yield* f.fork(input)).toEqual({
            driverKind: "mistral-vibe",
            value: "child",
            binding: { ...binding, sessionId: target },
          });
        }),
      ),
    );
    expect(vi.mocked(f.client.call).mock.calls).toEqual([
      [
        "session/fork",
        {
          sessionId: input.source.value,
          cwd: projectRoot,
          mcpServers: [],
          _meta: { messageId: "user-1" },
        },
      ],
    ]);
    expect(f.starts.at(-1)).toMatchObject({
      root: projectRoot,
      mode: input.mode,
      executionPolicy: "plan",
      purpose: "session",
    });
    expect(f.client.loadSession).toHaveBeenLastCalledWith("child", projectRoot);
    expect(f.active()).toBe(0);
    expect(f.client.notifications.size).toBe(0);
  });

  it("moves only a closed child to the authorized worktree and verifies a fresh replay", async () => {
    const f = setup();
    const destination = "/tmp/octant-worktree";
    const move = vi.fn(() => {
      expect(f.active()).toBe(0);
      expect(f.client.closeSession).toHaveBeenCalledWith("child");
      return Effect.succeed(true);
    });
    Object.assign(f.processPort, { relocateVibeSession: move });
    const request = {
      ...input,
      projectRoot: destination,
      worktree: { sourceRoot: projectRoot, current: () => true },
    };
    vi.mocked(f.client.call)
      .mockResolvedValueOnce({ sessionId: "child" })
      .mockResolvedValueOnce({
        sessions: [
          { sessionId: input.source.value, cwd: projectRoot },
          { sessionId: "child", cwd: destination },
        ],
      });
    expect(await Effect.runPromise(f.fork(request))).toMatchObject({
      value: "child",
      binding: { projectRoot: destination, sessionId: target },
    });
    expect(f.starts.map((start) => start.root)).toEqual([projectRoot, destination]);
    expect(move).toHaveBeenCalledWith(
      expect.objectContaining({
        executionPolicy: "plan",
        mode: "code",
        root: destination,
        readOnlyFolders: [projectRoot],
        move: expect.objectContaining({
          childSessionId: "child",
          sourceSessionId: input.source.value,
          sourceRoot: projectRoot,
        }),
      }),
    );
    expect(f.client.loadSession).toHaveBeenLastCalledWith("child", destination);
    expect(f.active()).toBe(0);
  });

  it("requires a current worktree grant, a confirmed move, the saved folder and exact history", async () => {
    const destination = "/tmp/octant-worktree";
    for (const problem of [
      "revoked",
      "different-source",
      "missing-runtime",
      "move-failed",
      "wrong-cwd",
      "extra-turn",
    ]) {
      const f = setup();
      const move = vi.fn(() => Effect.succeed(problem !== "move-failed"));
      if (problem !== "missing-runtime")
        Object.assign(f.processPort, { relocateVibeSession: move });
      const request = {
        ...input,
        projectRoot: destination,
        worktree: {
          sourceRoot: problem === "different-source" ? "/another" : projectRoot,
          current: () => problem !== "revoked",
        },
      };
      vi.mocked(f.client.call)
        .mockResolvedValueOnce({ sessionId: "child" })
        .mockResolvedValueOnce({
          sessions: [
            { sessionId: "child", cwd: problem === "wrong-cwd" ? projectRoot : destination },
          ],
        });
      f.client.loadSession.mockImplementation(async (id) =>
        f.replay(id, problem === "extra-turn" && f.starts.length === 2),
      );
      expect(await Effect.runPromise(f.fork(request))).toBeUndefined();
      if (["different-source", "revoked", "missing-runtime"].includes(problem)) {
        expect(f.client.call).not.toHaveBeenCalled();
        expect(move).not.toHaveBeenCalled();
      }
      expect(f.active()).toBe(0);
    }
  });

  it("declines other profiles, mismatched bindings, older releases and absent advertisements", async () => {
    expect(fixture(kimi).driver.forkSession).toBeUndefined();
    const f = setup();
    for (const mismatch of [
      { instanceId: otherInstanceId },
      { projectRoot: "/elsewhere" },
      { mode: "work" as const },
      { modelId: "changed" as ProviderModelId },
      { source: { ...input.source, driverKind: "kimi-code" as const } },
    ]) {
      expect(await Effect.runPromise(f.fork({ ...input, ...mismatch }))).toBeUndefined();
    }
    expect(f.starts).toHaveLength(0);
    for (const unsupported of [setup("3.1.0"), setup("3.2.0", false)]) {
      expect(await Effect.runPromise(unsupported.fork(input))).toBeUndefined();
      expect(unsupported.client.loadSession).not.toHaveBeenCalled();
      expect(unsupported.active()).toBe(0);
    }
  });

  it("rejects stale or ambiguous turns and never accepts the source or a copy with later turns", async () => {
    const f = setup();
    expect(await Effect.runPromise(f.fork({ ...input, anchor: "gone" }))).toBeUndefined();
    f.client.loadSession.mockImplementationOnce(async (id) => {
      const session = f.replay(id);
      f.message(id, "agent", input.anchor, "duplicate");
      return session;
    });
    expect(await Effect.runPromise(f.fork(input))).toBeUndefined();
    expect(f.client.call).not.toHaveBeenCalled();
    vi.mocked(f.client.call).mockResolvedValueOnce({ sessionId: input.source.value });
    expect(await Effect.runPromise(f.fork(input))).toBeUndefined();
    expect(f.client.closeSession).not.toHaveBeenCalledWith(input.source.value);
    f.client.loadSession.mockImplementation(async (id) => f.replay(id, true));
    expect(await Effect.runPromise(f.fork(input))).toBeUndefined();
    expect(f.client.notifications.size).toBe(0);
    expect(f.active()).toBe(0);
  });
});

it("asks Google Antigravity for each following session/list page with the cursor it returned", async () => {
  const f = fixture(acpProviderProfiles.antigravity, { runtimeVersion: "1.5.12" });
  const driver = makeAcpDriver({
    profile: acpProviderProfiles.antigravity,
    instanceId,
    binaryPath,
    managedHome,
    process: {
      start: () => Effect.succeed(f.connection),
    },
    runtimeRegistry: new ProviderRuntimeRegistry(),
    clientFactory: () => f.client,
    sessionOwnership: { held: () => new Set(["held"]) },
  });
  vi.mocked(f.client.call).mockImplementation(async (_method, params) =>
    params.cursor === "page-2"
      ? { sessions: [{ sessionId: "later", cwd: projectRoot }] }
      : { sessions: [{ sessionId: "held", cwd: projectRoot }], nextCursor: "page-2" },
  );
  const listed = await Effect.runPromise(
    driver.nativeSessions?.list({ instanceId, projectRoot }) ?? Effect.die("no native sessions"),
  );
  expect(listed.sessions.map((session) => session.nativeSessionId)).toEqual(["later"]);
  expect(f.client.call).toHaveBeenCalledWith("session/list", {
    cwd: projectRoot,
    cursor: "page-2",
  });
});

describe("Google Antigravity's allow-always offer without allow-once", () => {
  const allowAlwaysRequest = {
    kind: "request" as const,
    id: "always-provider",
    method: "session/request_permission" as const,
    params: {
      sessionId: "agent-session-1",
      toolCall: { toolCallId: "edit-always", title: "Edit file", kind: "edit" as const },
      options: [
        { optionId: "always", name: "Always allow", kind: "allow_always" },
        { optionId: "no", name: "Reject", kind: "reject_once" },
      ],
    },
  };
  const run = (
    executionPolicy: "approval-gated" | "plan",
    persistence: "current-session" | "project-default",
    answer: (
      connection: Effect.Success<ReturnType<ReturnType<typeof fixture>["driver"]["acquire"]>>,
    ) => Effect.Effect<unknown, unknown>,
  ) => {
    const f = fixture(acpProviderProfiles.antigravity, {
      runtimeVersion: "1.5.12",
      permissionPersistence: () => persistence,
    });
    const offered: ProviderRuntimeEvent[] = [];
    return Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* f.driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy,
          });
          const events = yield* connection.subscribe;
          yield* Effect.forkChild(
            Stream.runForEach(events, (event) => Effect.sync(() => offered.push(event))),
          );
          yield* Effect.sleep("1 millis");
          f.client.emit({
            kind: "notification",
            method: "session/update",
            params: {
              sessionId: "agent-session-1",
              update: {
                sessionUpdate: "tool_call",
                toolCallId: "edit-always",
                title: "Edit file",
                kind: "edit",
                status: "pending",
              },
            },
          });
          f.client.request(allowAlwaysRequest);
          yield* Effect.sleep("1 millis");
          yield* answer(connection);
        }),
      ),
    ).then(() => ({ client: f.client, offered }));
  };

  it("says that the session answer is the one allow there is, whatever answers may last here", async () => {
    // Whether anyone is asked is the host's to decide, for a helper run too.
    for (const persistence of ["current-session", "project-default"] as const) {
      const { offered } = await run("approval-gated", persistence, () => Effect.void);
      expect(offered.find((event) => event.kind === "approval-request")).toMatchObject({
        sessionAnswer: "only",
      });
    }
  });

  it("refuses it in Plan and never offers it as a question", async () => {
    const { client, offered } = await run("plan", "current-session", (connection) =>
      Effect.flip(
        connection.answerUserInput({ sessionId, requestId: "request-1", answer: "Always allow" }),
      ).pipe(Effect.asVoid),
    );
    expect(client.respondPermission).toHaveBeenCalledTimes(1);
    expect(client.respondPermission).toHaveBeenCalledWith("always-provider", "no");
    expect(offered.some((event) => event.kind === "user-input-request")).toBe(false);
  });

  it("chooses allow-always on a thread that keeps approvals for the session under a Project-wide host default", async () => {
    const { client } = await run("approval-gated", "project-default", (connection) =>
      connection.answerApproval({
        sessionId,
        requestId: "request-1",
        approved: true,
        persistence: "current-session",
      }),
    );
    expect(client.respondPermission).toHaveBeenCalledWith("always-provider", "always");
  });

  it("chooses allow-always when the person keeps approvals for the session", async () => {
    const { client, offered } = await run("approval-gated", "current-session", (connection) =>
      connection.answerApproval({ sessionId, requestId: "request-1", approved: true }),
    );
    expect(offered.some((event) => event.kind === "approval-request")).toBe(true);
    expect(client.respondPermission).toHaveBeenCalledWith("always-provider", "always");
  });

  it("sends nothing for an approval that holds for one call only, and keeps the request for a denial", async () => {
    const refusals: unknown[] = [];
    const approveThenDeny =
      (scope: "once" | undefined) =>
      (connection: Effect.Success<ReturnType<ReturnType<typeof fixture>["driver"]["acquire"]>>) =>
        Effect.gen(function* () {
          refusals.push(
            yield* Effect.flip(
              connection.answerApproval({
                sessionId,
                requestId: "request-1",
                approved: true,
                ...(scope === undefined ? {} : { scope }),
              }),
            ),
          );
          yield* connection.answerApproval({ sessionId, requestId: "request-1", approved: false });
        });
    const perProject = await run("approval-gated", "project-default", approveThenDeny(undefined));
    const once = await run("approval-gated", "current-session", approveThenDeny("once"));
    for (const { client } of [perProject, once]) {
      expect(client.respondPermission).toHaveBeenCalledTimes(1);
      expect(client.respondPermission).toHaveBeenCalledWith("always-provider", "no");
    }
    expect(refusals).toEqual([
      {
        category: "unsupported",
        message:
          "Google Antigravity only offers Always allow here. Choose Allow for this session on a card that offers it, or deny it.",
      },
      {
        category: "unsupported",
        message:
          "Google Antigravity only offers Always allow here. Choose Allow for this session on a card that offers it, or deny it.",
      },
    ]);
  });
});

it("offers Google Antigravity no client file writes, while still offering reads and the terminal", async () => {
  const nativeTools = Object.values(ACP_CLIENT_TOOL_NAMES).map((name) => ({
    name,
    inputSchema: { type: "object" },
  }));
  const { driver, starts } = fixture(acpProviderProfiles.antigravity, {
    runtimeVersion: "1.5.12",
  });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
        yield* connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          tools: nativeTools,
        });
        expect(starts[0]).toMatchObject({
          clientCapabilities: { readTextFile: true, writeTextFile: false, terminal: true },
        });
      }),
    ),
  );
});

it("sends Google Antigravity its own command first and Octant's context after it", async () => {
  const { driver, client } = fixture(acpProviderProfiles.antigravity, {
    runtimeVersion: "1.5.12",
  });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
        yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
        const events = yield* connection.subscribe;
        const terminal = yield* Effect.forkChild(Effect.promise(() => collectTerminal(events)));
        yield* connection.send({
          sessionId,
          prompt: "/compact",
          context: [{ kind: "instructions", text: "Octant's standing instructions." }],
          attachments: [],
          tools: [],
        });
        yield* Fiber.join(terminal);
      }),
    ),
  );
  const blocks: unknown = client.prompt.mock.calls[0]?.at(1);
  if (!Array.isArray(blocks)) throw new Error("Expected separate text blocks");
  expect(blocks[0]).toBe("/compact");
  expect(String(blocks[1])).toContain("Octant's standing instructions.");
});

describe("steering a running ACP turn", () => {
  const antigravity = acpProviderProfiles.antigravity;

  function deferredPrompts(client: FakeClient) {
    const answers: Array<(stopReason: string) => void> = [];
    client.prompt.mockImplementation(
      (sourceSessionId: string) =>
        new Promise((resolve) => {
          answers.push((stopReason) => {
            client.emit({
              kind: "notification",
              method: "session/update",
              params: {
                sessionId: sourceSessionId,
                update: {
                  sessionUpdate: "agent_message_chunk",
                  content: { type: "text", text: `answer ${answers.length}` },
                },
              },
            });
            resolve({ stopReason });
          });
        }),
    );
    return answers;
  }

  it("sends a note to a running Google Antigravity turn as a second prompt, and the turn completes when the last prompt answers", async () => {
    const { driver, client } = fixture(antigravity, { runtimeVersion: "1.5.12" });
    const answers = deferredPrompts(client);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          const steer = connection.steer;
          if (steer === undefined) throw new Error("Expected Google Antigravity to steer");
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          expect(yield* steer({ sessionId, message: "too early" })).toBe("unsupported");
          const runtimeEvents = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(
            Effect.promise(() => collectTerminal(runtimeEvents)),
          );
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          expect(yield* steer({ sessionId, message: "use the other file" })).toBe("steered");
          expect(client.prompt).toHaveBeenCalledTimes(2);
          expect(client.prompt.mock.calls[1]?.at(1)).toEqual(["use the other file"]);
          // The agent answers the first prompt once the note took over its turn.
          answers[0]?.("cancelled");
          yield* Effect.sleep("1 millis");
          answers[1]?.("end_turn");
          const events = yield* Fiber.join(collected);
          expect(events.map((event) => event.kind)).toEqual([
            "text-delta",
            "text-delta",
            "completed",
          ]);
          expect(yield* steer({ sessionId, message: "too late" })).toBe("unsupported");
          yield* connection.stop(sessionId);
        }),
      ),
    );
  });

  it("ends an interrupted steered turn as interrupted once, after both prompts answer", async () => {
    const { driver, client } = fixture(antigravity, { runtimeVersion: "1.5.12" });
    const answers = deferredPrompts(client);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          const runtimeEvents = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(
            Effect.promise(() => collectTerminal(runtimeEvents)),
          );
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          yield* connection.steer?.({ sessionId, message: "stop after this" }) ?? Effect.void;
          yield* connection.interrupt(sessionId);
          answers[1]?.("cancelled");
          yield* Effect.sleep("1 millis");
          answers[0]?.("cancelled");
          const events = yield* Fiber.join(collected);
          expect(events.filter((event) => event.kind === "interrupted")).toHaveLength(1);
          expect(events.some((event) => event.kind === "completed")).toBe(false);
        }),
      ),
    );
  });

  it.each(profiles.filter((profile) => profile.steersMidTurn !== true))(
    "offers no steering for $displayName, which takes no prompt while a turn runs",
    async (profile) => {
      const { driver } = fixture(profile);
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
            expect(connection.steer).toBeUndefined();
          }),
        ),
      );
    },
  );
  it("allows single-use sessions on Google Antigravity personal sign-in and api-key", async () => {
    const personal = fixture(antigravity, { runtimeVersion: "1.5.12" });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* personal.driver.acquire({
            instanceId,
            projectRoot,
            mode: "code",
          });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            singleUse: true,
          });
          yield* connection.stop(sessionId);
        }),
      ),
    );
    expect(personal.starts).toHaveLength(1);

    const apiKey = fixture(antigravity, {
      runtimeVersion: "1.5.12",
      authentication: "api-key",
      authMethods: [{ id: "oauth-personal" }, { id: "gemini-api-key" }],
    });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* apiKey.driver.acquire({
            instanceId,
            projectRoot,
            mode: "code",
          });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            singleUse: true,
          });
          yield* connection.stop(sessionId);
        }),
      ),
    );
    expect(apiKey.starts).toHaveLength(1);
  });
});

describe("ACP Chat on Windows", () => {
  it("starts an ACP agent Chat session on Windows outside Strict without confinement and refuses Strict", async () => {
    const { driver, starts } = fixture(kilo);
    await withProcessPlatform("win32", () =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "chat" });
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              strict: false,
            });
            yield* connection.stop(sessionId);
          }),
        ),
      ),
    );
    expect(starts[0]).toMatchObject({
      mode: "chat",
      executionPolicy: "approval-gated",
      strict: false,
    });

    const strictDriver = makeAcpDriver({
      instanceId,
      profile: kilo,
      binaryPath,
      managedHome,
      process: makeAcpProcessLive({ platform: "win32" }),
      runtimeRegistry: new ProviderRuntimeRegistry(),
    });
    const refused = await withProcessPlatform("win32", () =>
      Effect.runPromise(
        Effect.flip(
          Effect.scoped(
            strictDriver.acquire({ instanceId, projectRoot, mode: "chat" }).pipe(
              Effect.flatMap((connection) =>
                connection.start({
                  sessionId,
                  modelId,
                  executionPolicy: "approval-gated",
                  strict: true,
                }),
              ),
            ),
          ),
        ),
      ),
    );
    expect(refused).toMatchObject({
      category: "incompatible",
      message: WINDOWS_STRICT_FOLDERLESS_REFUSAL,
    });
  });
});

describe("ACP runtime process state and attention", () => {
  it("reports running during active sessions, preserves it across probes, and raises provider-stopped if the subprocess exits mid-session", async () => {
    let exitCurrentProcess: (() => void) | undefined;
    const base = fixture(kilo);
    const registry = new ProviderRuntimeRegistry();
    const processPort: AcpProcessPort = {
      start: (input) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const exited = new Promise<void>((resolveExit) => {
              exitCurrentProcess = resolveExit;
            });
            return {
              version: "7.4.11",
              pid: 4242,
              root: input.root,
              initialized: {
                protocolVersion: 1,
                agentCapabilities: {
                  loadSession: true,
                  promptCapabilities: { image: false, audio: false, embeddedContext: false },
                },
                authMethods: [{ id: "provider-auth" }],
                agentInfo: { name: kilo.process.agentName, version: "0.0.0-dev" },
              },
              acp: {} as AcpConnection["acp"],
              exited,
            } satisfies AcpConnection;
          }),
          () => Effect.void,
        ),
    };
    const driver = makeAcpDriver({
      profile: kilo,
      instanceId,
      binaryPath,
      managedHome,
      process: processPort,
      runtimeRegistry: registry,
      runtimeLifecycle: createProviderRuntimeLifecyclePort(registry),
      credentialResolver: { has: async () => true, resolve: async () => "secret-provider-key" },
      clientFactory: () => base.client,
      clock: () => "2026-07-17T10:00:00.000Z",
    });

    const initialProbe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(initialProbe.processState).toBe("stopped");
    expect(registry.attentionReason()).toBeUndefined();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          expect(registry.activeSessionCount(instanceId)).toBe(1);
          expect(registry.observedState(instanceId)?.processState).toBe("running");
          expect(registry.attentionReason()).toBeUndefined();

          const probeDuringTurn = yield* driver.probe({ instanceId });
          expect(probeDuringTurn.processState).toBe("running");
          expect(registry.observedState(instanceId)?.processState).toBe("running");
          expect(registry.attentionReason()).toBeUndefined();

          yield* connection.stop(sessionId);
          expect(registry.activeSessionCount(instanceId)).toBe(0);
          expect(registry.observedState(instanceId)?.processState).toBe("stopped");
          expect(registry.attentionReason()).toBeUndefined();

          // Start a second session and simulate an unexpected subprocess exit before stop.
          const secondSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000319");
          yield* connection.start({
            sessionId: secondSessionId,
            modelId,
            executionPolicy: "approval-gated",
          });
          expect(registry.observedState(instanceId)?.processState).toBe("running");
          expect(registry.attentionReason()).toBeUndefined();

          exitCurrentProcess?.();
          yield* Effect.promise(() => Promise.resolve());
          expect(registry.activeSessionCount(instanceId)).toBe(1);
          expect(registry.observedState(instanceId)?.processState).toBe("stopped");
          expect(registry.attentionReason()).toBe("provider-stopped");

          yield* connection.stop(secondSessionId);
          expect(registry.activeSessionCount(instanceId)).toBe(0);
          expect(registry.attentionReason()).toBeUndefined();
        }),
      ),
    );
  });

  it("restores running process state for surviving healthy ACP sessions once a crashed session closes, and keeps provider-stopped while another session is still crashed", async () => {
    const profile: AcpProviderProfile = { ...kilo, retainsSessions: true };
    const exitsByRoot = new Map<string, Array<() => void>>();
    let createdSessions = 0;
    const base = fixture(profile);
    base.client.newSession.mockImplementation(async () => {
      createdSessions += 1;
      const sourceSessionId = `agent-session-${createdSessions}`;
      base.client.emitCommands(sourceSessionId);
      return { sessionId: sourceSessionId, configOptions: base.client.configOptions };
    });
    const registry = new ProviderRuntimeRegistry();
    const processPort: AcpProcessPort = {
      start: (input) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            let resolveExit: (() => void) | undefined;
            const exited = new Promise<void>((resolve) => {
              resolveExit = resolve;
            });
            const list = exitsByRoot.get(input.root) ?? [];
            if (resolveExit !== undefined) list.push(resolveExit);
            exitsByRoot.set(input.root, list);
            return {
              version: "7.4.11",
              pid: 4242 + createdSessions,
              root: input.root,
              initialized: {
                protocolVersion: 1,
                agentCapabilities: {
                  loadSession: true,
                  promptCapabilities: { image: false, audio: false, embeddedContext: false },
                },
                authMethods: [{ id: "provider-auth" }],
                agentInfo: { name: profile.process.agentName, version: "0.0.0-dev" },
              },
              acp: {} as AcpConnection["acp"],
              exited,
            } satisfies AcpConnection;
          }),
          () => Effect.void,
        ),
    };
    const driver = makeAcpDriver({
      profile,
      instanceId,
      binaryPath,
      managedHome,
      process: processPort,
      runtimeRegistry: registry,
      runtimeLifecycle: createProviderRuntimeLifecyclePort(registry),
      credentialResolver: { has: async () => true, resolve: async () => "secret-provider-key" },
      clientFactory: () => base.client,
      clock: () => "2026-07-17T10:00:00.000Z",
    });

    await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(registry.observedState(instanceId)?.processState).toBe("stopped");
    expect(registry.attentionReason()).toBeUndefined();

    const sessionA = decodeProviderSessionId("80000000-0000-4000-8000-000000000321");
    const sessionB = decodeProviderSessionId("80000000-0000-4000-8000-000000000322");
    const sessionC = decodeProviderSessionId("80000000-0000-4000-8000-000000000323");

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connectionA = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          const connectionB = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });

          yield* connectionA.start({
            sessionId: sessionA,
            modelId,
            executionPolicy: "approval-gated",
          });
          const exitA = exitsByRoot.get(projectRoot)?.at(-1);
          yield* connectionB.start({
            sessionId: sessionB,
            modelId,
            executionPolicy: "approval-gated",
          });
          const exitB = exitsByRoot.get(projectRoot)?.at(-1);

          expect(registry.activeSessionCount(instanceId)).toBe(2);
          expect(registry.observedState(instanceId)?.processState).toBe("running");
          expect(registry.attentionReason()).toBeUndefined();

          // Crash sessionA while sessionB remains healthy.
          exitA?.();
          yield* Effect.promise(() => Promise.resolve());
          expect(registry.activeSessionCount(instanceId)).toBe(2);
          expect(registry.observedState(instanceId)?.processState).toBe("stopped");
          expect(registry.attentionReason()).toBe("provider-stopped");

          // A routine probe while sessionA is still open must keep provider-stopped.
          const probeWhileCrashed = yield* driver.probe({ instanceId });
          expect(probeWhileCrashed.processState).toBe("stopped");
          expect(registry.attentionReason()).toBe("provider-stopped");

          // Closing crashed sessionA restores running for surviving healthy sessionB.
          yield* connectionA.stop(sessionA);
          expect(registry.activeSessionCount(instanceId)).toBe(1);
          expect(registry.observedState(instanceId)?.processState).toBe("running");
          expect(registry.attentionReason()).toBeUndefined();

          const probeAfterRecovery = yield* driver.probe({ instanceId });
          expect(probeAfterRecovery.processState).toBe("running");
          expect(registry.attentionReason()).toBeUndefined();

          // Warm-reused session crash also recovers cleanly for surviving healthy sessionB.
          const sessionWarm = decodeProviderSessionId("80000000-0000-4000-8000-000000000324");
          const warmStart = yield* connectionA.start({
            sessionId: sessionWarm,
            modelId,
            executionPolicy: "approval-gated",
          });
          const exitWarm = exitsByRoot.get(projectRoot)?.at(-1);
          const completedWarm = yield* Effect.forkChild(
            Stream.runCollect(
              (yield* connectionA.subscribe).pipe(
                Stream.takeUntil((event) => event.kind === "completed"),
              ),
            ),
          );
          yield* connectionA.send({
            sessionId: sessionWarm,
            prompt: "park warm",
            tools: [],
            attachments: [],
          });
          yield* Fiber.join(completedWarm);
          yield* connectionA.stop(sessionWarm);
          if (warmStart.resumeCursor === undefined) throw new Error("Missing warm resumeCursor.");
          const countBeforeWarmResume = exitsByRoot.get(projectRoot)?.length ?? 0;
          yield* connectionA.resume({
            sessionId: sessionWarm,
            modelId,
            executionPolicy: "approval-gated",
            resumeCursor: warmStart.resumeCursor,
          });
          expect(exitsByRoot.get(projectRoot)?.length).toBe(countBeforeWarmResume);
          exitWarm?.();
          yield* Effect.promise(() => Promise.resolve());
          expect(registry.observedState(instanceId)?.processState).toBe("stopped");
          expect(registry.attentionReason()).toBe("provider-stopped");
          yield* connectionA.stop(sessionWarm);
          expect(registry.activeSessionCount(instanceId)).toBe(1);
          expect(registry.observedState(instanceId)?.processState).toBe("running");
          expect(registry.attentionReason()).toBeUndefined();

          // Start sessionC and crash both sessionB and sessionC.
          yield* connectionA.start({
            sessionId: sessionC,
            modelId,
            executionPolicy: "approval-gated",
          });
          const exitC = exitsByRoot.get(projectRoot)?.at(-1);
          expect(registry.activeSessionCount(instanceId)).toBe(2);
          expect(registry.observedState(instanceId)?.processState).toBe("running");

          exitB?.();
          exitC?.();
          yield* Effect.promise(() => Promise.resolve());
          expect(registry.observedState(instanceId)?.processState).toBe("stopped");
          expect(registry.attentionReason()).toBe("provider-stopped");

          // Closing sessionB must keep provider-stopped because sessionC is still crashed.
          yield* connectionB.stop(sessionB);
          expect(registry.activeSessionCount(instanceId)).toBe(1);
          expect(registry.observedState(instanceId)?.processState).toBe("stopped");
          expect(registry.attentionReason()).toBe("provider-stopped");

          // Closing the last crashed session clears attention cleanly.
          yield* connectionA.stop(sessionC);
          expect(registry.activeSessionCount(instanceId)).toBe(0);
          expect(registry.observedState(instanceId)?.processState).toBe("stopped");
          expect(registry.attentionReason()).toBeUndefined();
        }),
      ),
    );
  });

  it("fails startup without leaking active sessions or marking a dead ACP subprocess running when the process exits during registration", async () => {
    const profile: AcpProviderProfile = { ...kilo, retainsSessions: true };
    const base = fixture(profile);
    const registry = new ProviderRuntimeRegistry();
    let createdSessions = 0;
    const exits: Array<() => void> = [];

    base.client.newSession.mockImplementation(async () => {
      createdSessions += 1;
      const sourceSessionId = `agent-session-${createdSessions}`;
      base.client.emitCommands(sourceSessionId);
      return { sessionId: sourceSessionId, configOptions: base.client.configOptions };
    });

    const processPort: AcpProcessPort = {
      start: (input) => {
        let resolveExit: (() => void) | undefined;
        const exited = new Promise<void>((resolve) => {
          resolveExit = resolve;
        });
        if (resolveExit !== undefined) exits.push(resolveExit);
        return Effect.acquireRelease(
          Effect.sync(
            () =>
              ({
                version: "7.4.11",
                pid: 4300 + exits.length,
                root: input.root,
                initialized: {
                  protocolVersion: 1,
                  agentCapabilities: {
                    loadSession: true,
                    promptCapabilities: { image: false, audio: false, embeddedContext: false },
                  },
                  authMethods: [{ id: "provider-auth" }],
                  agentInfo: { name: profile.process.agentName, version: "0.0.0-dev" },
                },
                acp: {} as AcpConnection["acp"],
                exited,
              }) satisfies AcpConnection,
          ),
          () => Effect.void,
        );
      },
    };
    const driver = makeAcpDriver({
      profile,
      instanceId,
      binaryPath,
      managedHome,
      process: processPort,
      runtimeRegistry: registry,
      runtimeLifecycle: createProviderRuntimeLifecyclePort(registry),
      credentialResolver: { has: async () => true, resolve: async () => "secret-provider-key" },
      clientFactory: () => base.client,
      clock: () => "2026-07-17T10:00:00.000Z",
    });

    await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(registry.observedState(instanceId)?.processState).toBe("stopped");

    const raceSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000331");
    const healthySessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000332");

    // 1. Fresh-start race: subprocess exits right as startup finishes configuration and hands off
    // to `register` (before `runtime.activate()` previously ran).
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          const originalSetConfigOption = base.client.setConfigOption.getMockImplementation();
          base.client.setConfigOption.mockImplementation(async (sid, optionId, value) => {
            const result =
              originalSetConfigOption !== undefined
                ? await originalSetConfigOption(sid, optionId, value)
                : { configOptions: base.client.configOptions };
            if (optionId === "mode") {
              exits.at(-1)?.();
            }
            return result;
          });

          const startFailure = yield* Effect.flip(
            connection.start({
              sessionId: raceSessionId,
              modelId,
              executionPolicy: "approval-gated",
            }),
          );
          base.client.setConfigOption.mockImplementation(
            originalSetConfigOption ?? (async () => ({ configOptions: base.client.configOptions })),
          );

          expect(startFailure).toMatchObject({
            category: "interrupted",
            message: expect.stringMatching(/exited during startup/i),
          });
          expect(registry.activeSessionCount(instanceId)).toBe(0);
          expect(registry.observedState(instanceId)?.processState).toBe("stopped");
          expect(registry.attentionReason()).toBeUndefined();
        }),
      ),
    );

    // 2. Warm-reuse race: park a completed session warm, keep another healthy session active, then
    // resume the warm runtime while its subprocess exits during registration.
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });

          const startedWarm = yield* connection.start({
            sessionId: raceSessionId,
            modelId,
            executionPolicy: "approval-gated",
          });
          const warmExit = exits.at(-1);
          const completedWarm = yield* Effect.forkChild(
            Stream.runCollect(
              (yield* connection.subscribe).pipe(
                Stream.takeUntil((event) => event.kind === "completed"),
              ),
            ),
          );
          yield* connection.send({
            sessionId: raceSessionId,
            prompt: "warm up",
            tools: [],
            attachments: [],
          });
          yield* Fiber.join(completedWarm);
          yield* connection.stop(raceSessionId);
          expect(registry.activeSessionCount(instanceId)).toBe(0);

          // Keep a second healthy session active to verify warm-reuse abort does not clobber it.
          yield* connection.start({
            sessionId: healthySessionId,
            modelId,
            executionPolicy: "approval-gated",
          });
          expect(registry.activeSessionCount(instanceId)).toBe(1);
          expect(registry.observedState(instanceId)?.processState).toBe("running");

          // Exit the warm runtime right as `register` attaches listeners before startup completes.
          const spawnsBeforeResume = exits.length;
          const originalOnNotification = base.client.onNotification.bind(base.client);
          vi.spyOn(base.client, "onNotification").mockImplementationOnce((listener) => {
            warmExit?.();
            return originalOnNotification(listener);
          });

          if (startedWarm.resumeCursor === undefined) throw new Error("Missing warm resumeCursor.");
          const resumeFailure = yield* Effect.flip(
            connection.resume({
              sessionId: raceSessionId,
              modelId,
              executionPolicy: "approval-gated",
              resumeCursor: startedWarm.resumeCursor,
            }),
          );
          expect(exits.length).toBe(spawnsBeforeResume);
          expect(resumeFailure).toMatchObject({
            category: "stale-resume",
          });
          expect(registry.activeSessionCount(instanceId)).toBe(1);
          expect(registry.observedState(instanceId)?.processState).toBe("running");
          expect(registry.attentionReason()).toBeUndefined();

          yield* connection.stop(healthySessionId);
          expect(registry.activeSessionCount(instanceId)).toBe(0);
          expect(registry.observedState(instanceId)?.processState).toBe("stopped");
        }),
      ),
    );
  });
});

describe("Google Antigravity refusal and quota", () => {
  const antigravity = acpProviderProfiles.antigravity;
  const geminiModel = decodeProviderModelId("gemini-3-pro");

  async function refusedTurn(
    usageLimitAfterRefusal: NonNullable<AcpDriverOptions["usageLimitAfterRefusal"]> | undefined,
  ) {
    const { driver, client } = fixture(antigravity, {
      runtimeVersion: "1.5.30",
      ...(usageLimitAfterRefusal === undefined ? {} : { usageLimitAfterRefusal }),
    });
    client.prompt.mockImplementation(async () => ({ stopReason: "refusal" }));
    return Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({
            sessionId,
            modelId: geminiModel,
            executionPolicy: "approval-gated",
          });
          const stream = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(Effect.promise(() => collectTerminal(stream)));
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          const events = yield* Fiber.join(collected);
          yield* connection.stop(sessionId);
          return events;
        }),
      ),
    );
  }

  it("an Antigravity turn that ends with refusal while the CLI reports the turn's model family exhausted stops as a usage limit carrying that bucket's reset", async () => {
    const seen: string[] = [];
    const events = await refusedTurn(async ({ modelId }) => {
      seen.push(modelId);
      return { kind: "exhausted", resetsAt: "2026-12-17T00:00:00.000Z" as UtcTimestamp };
    });
    expect(seen).toEqual(["gemini-3-pro"]);
    const failed = events.at(-1);
    expect(failed).toMatchObject({
      kind: "failed",
      failure: {
        category: "rate-limited",
        usageLimit: { kind: "exhausted", resetsAt: "2026-12-17T00:00:00.000Z" },
      },
    });
    expect(events.filter((event) => event.kind === "failed")).toHaveLength(1);
  });

  it("an Antigravity refusal with quota left, or whose quota read fails or times out, stays a plain provider failure", async () => {
    for (const read of [
      async () => undefined,
      async () => {
        throw new Error("agy usage failed");
      },
      undefined,
    ]) {
      const events = await refusedTurn(read);
      const failed = events.at(-1);
      expect(failed).toMatchObject({ kind: "failed", failure: { category: "provider-failed" } });
      expect(failed?.kind === "failed" ? failed.failure.usageLimit : "wrong").toBeUndefined();
    }
  });
});

describe("Grok Build 2.0 unified driver behavior", () => {
  const grok = acpProviderProfiles.grok;

  it("reads per-model reasoning levels and contextLimit on 2.0.31 without leaking active effort to non-reasoning models", async () => {
    const { driver, client } = fixture(grok, { runtimeVersion: "2.0.31", nativeResume: true });
    client.newSession.mockImplementationOnce(async () => ({
      sessionId: "grok2-probe",
      configOptions: [
        {
          type: "select",
          id: "model",
          name: "Model",
          category: "model",
          currentValue: "grok-4.7",
          options: [
            { value: "grok-4.7", name: "Grok 4.7" },
            { value: "grok-fast", name: "Grok Fast" },
          ],
        },
        {
          type: "select",
          id: "reasoning_effort",
          name: "Reasoning Effort",
          category: "thought_level",
          currentValue: "high",
          options: [
            { value: "low", name: "Low" },
            { value: "high", name: "High" },
            { value: "xhigh", name: "Extra High" },
          ],
        },
      ],
      models: {
        currentModelId: "grok-4.7",
        availableModels: [
          {
            modelId: "grok-4.7",
            name: "Grok 4.7",
            _meta: {
              totalContextTokens: 1_000_000,
              supportsReasoningEffort: true,
              reasoningEfforts: [{ value: "low" }, { value: "high" }, { value: "xhigh" }],
            },
          },
          {
            modelId: "grok-fast",
            name: "Grok Fast",
            _meta: {
              totalContextTokens: 256_000,
              supportsReasoningEffort: false,
              reasoningEfforts: [],
            },
          },
        ],
      },
    }));

    const probe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(probe.capabilities.modelSwitch).toBe("supported");
    expect(probe.capabilities.harnessAutoReview).toBe("supported");
    expect(probe.models).toMatchObject([
      {
        id: "grok-4.7",
        contextLimit: 1_000_000,
        reasoning: "supported",
        options: [{ id: "reasoning_effort", values: ["low", "high", "xhigh"] }],
      },
      {
        id: "grok-fast",
        contextLimit: 256_000,
        reasoning: "unavailable",
        options: [],
      },
    ]);
  });

  it("keeps harnessAutoReview and modelSwitch unsupported on legacy 1.x Grok Build", async () => {
    const { driver } = fixture(grok, { runtimeVersion: "1.0.104" });
    const probe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(probe.capabilities.harnessAutoReview).toBe("unsupported");
    expect(probe.capabilities.modelSwitch).toBeUndefined();
  });

  it("sends _meta permission flags, uses ask mode in Chat, and reads turn usage from result._meta.usage on 2.0.31", async () => {
    const { driver, client } = fixture(grok, { runtimeVersion: "2.0.31", nativeResume: true });
    client.prompt.mockImplementationOnce(async () => ({
      stopReason: "end_turn",
      _meta: {
        usage: {
          inputTokens: 1200,
          outputTokens: 40,
          totalTokens: 1240,
          cachedReadTokens: 300,
          cacheCreationTokens: 0,
          reasoningTokens: 15,
        },
      },
    }));

    const events = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            autoApprove: true,
            modelOptionValues: { reasoning_effort: "high" },
          });
          const stream = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(Effect.promise(() => collectTerminal(stream)));
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          const collectedEvents = yield* Fiber.join(collected);
          yield* connection.stop(sessionId);
          return collectedEvents;
        }),
      ),
    );

    expect(client.newSession).toHaveBeenCalledWith(projectRoot, [], {
      modelId,
      reasoningEffort: "high",
      yoloMode: false,
      autoMode: true,
    });
    expect(client.call).toHaveBeenCalledWith("session/set_mode", {
      sessionId: "agent-session-1",
      modeId: "default",
    });
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: "usage",
        inputTokens: 1200,
        outputTokens: 40,
        reasoningTokens: 15,
        cacheReadInputTokens: 300,
        cacheWriteInputTokens: 0,
      }),
    );

    const chatFixture = fixture(grok, { runtimeVersion: "2.0.31" });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* chatFixture.driver.acquire({
            instanceId,
            projectRoot,
            mode: "chat",
          });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "full-access",
          });
          yield* connection.stop(sessionId);
        }),
      ),
    );
    expect(chatFixture.client.newSession).toHaveBeenCalledWith(managedHome, [], {
      modelId,
      yoloMode: false,
      autoMode: false,
    });
    expect(chatFixture.client.call).toHaveBeenCalledWith("session/set_mode", {
      sessionId: "agent-session-1",
      modeId: "ask",
    });
  });

  it("normalizes legacy thinking option to reasoning_effort when resuming on Grok Build 2.0.31", async () => {
    const { driver, client } = fixture(grok, { runtimeVersion: "2.0.31", nativeResume: true });
    const grok2Options = [
      {
        type: "select" as const,
        id: "model",
        name: "Model",
        category: "model",
        currentValue: modelId,
        options: [{ value: modelId, name: "Grok" }],
      },
      {
        type: "select" as const,
        id: "reasoning_effort",
        name: "Reasoning Effort",
        category: "thought_level",
        currentValue: "medium",
        options: [
          { value: "low", name: "Low" },
          { value: "medium", name: "Medium" },
          { value: "high", name: "High" },
        ],
      },
    ];
    client.resumeSession.mockImplementationOnce(async (id) => ({
      sessionId: id,
      configOptions: grok2Options,
      models: { currentModelId: modelId, availableModels: [{ modelId, name: "Grok" }] },
    }));
    client.setConfigOption.mockImplementation(async (_id, configId, value) => ({
      configOptions: grok2Options.map((opt) =>
        opt.id === configId ? { ...opt, currentValue: value } : opt,
      ),
    }));

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.resume({
            sessionId,
            resumeCursor: {
              driverKind: "grok",
              value: "legacy-grok-session",
              binding: { instanceId, sessionId, projectRoot, mode: "code", modelId },
            },
            modelId,
            executionPolicy: "approval-gated",
            modelOptionValues: { thinking: "high" },
          });
          yield* connection.stop(sessionId);
        }),
      ),
    );

    expect(client.setConfigOption).toHaveBeenCalledWith(
      "legacy-grok-session",
      "reasoning_effort",
      "high",
    );

    // When both obsolete `thinking` and explicit `reasoning_effort` are present
    // on an upgraded thread, the explicit `reasoning_effort` wins in session
    // metadata and the obsolete `thinking` key is dropped instead of failing confirmation.
    client.resumeSession.mockImplementationOnce(async (id) => ({
      sessionId: id,
      configOptions: grok2Options,
      models: { currentModelId: modelId, availableModels: [{ modelId, name: "Grok" }] },
    }));
    client.setConfigOption.mockClear();
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.resume({
            sessionId,
            resumeCursor: {
              driverKind: "grok",
              value: "legacy-grok-session-2",
              binding: { instanceId, sessionId, projectRoot, mode: "code", modelId },
            },
            modelId,
            executionPolicy: "approval-gated",
            modelOptionValues: { thinking: "high", reasoning_effort: "low" },
          });
          yield* connection.stop(sessionId);
        }),
      ),
    );
    expect(client.resumeSession).toHaveBeenLastCalledWith(
      "legacy-grok-session-2",
      projectRoot,
      [],
      expect.objectContaining({ reasoningEffort: "low" }),
    );
    expect(client.setConfigOption).toHaveBeenCalledExactlyOnceWith(
      "legacy-grok-session-2",
      "reasoning_effort",
      "low",
    );
  });

  it("reads result._meta.usage only for Grok Build and not for unrelated ACP profiles", async () => {
    const vibe = acpProviderProfiles["mistral-vibe"];
    const { driver, client } = fixture(vibe, { runtimeVersion: "3.2.0" });
    client.prompt.mockImplementationOnce(async () => ({
      stopReason: "end_turn",
      _meta: {
        usage: {
          inputTokens: 999,
          outputTokens: 111,
          totalTokens: 1110,
        },
      },
    }));

    const events = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          const stream = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(Effect.promise(() => collectTerminal(stream)));
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          const collectedEvents = yield* Fiber.join(collected);
          yield* connection.stop(sessionId);
          return collectedEvents;
        }),
      ),
    );
    expect(events.some((event) => event.kind === "usage")).toBe(false);
  });
});
