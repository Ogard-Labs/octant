import { fileAnswer, questionTool } from "./managedQuestion.test-support";
import {
  decodeProviderInstanceId,
  decodeProviderSessionId,
  type ProviderModelId,
  type ProviderFailure,
  type ProviderResumeCursor,
  type ProviderRuntimeEvent,
  type ProviderToolDefinition,
} from "@octant/contracts";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Effect, Exit, Scope, Stream } from "effect";
import { describe, expect, it, vi } from "vitest";
import { runApprovalAnswerConformance } from "@octant/provider-sdk/conformance";
import type { ProviderBackgroundSummarySpent } from "@octant/provider-sdk/driver";
import { appToolHostLines } from "./appToolHostLines";
import { makePiDriver, piPreparesCompaction, type PiClientPort } from "./piDriver";
import {
  PREPARED_COMPACTION_CHECK,
  piToolCatalogAttestation,
  type PiProcessPort,
  type PiRpcConnection,
} from "./piProcess";
import { createPiManagedToolsBridge, type PiManagedToolsBridge } from "./piManagedTools";
import type { PiRpcEvent } from "./piRpcClient";
import {
  createProviderRuntimeLifecyclePort,
  ProviderRuntimeRegistry,
} from "./providerRuntimeRegistry";

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000701");
const sessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000702");
const forkedSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000799");
const modelId = "anthropic/claude-sonnet" as ProviderModelId;
const root = "/tmp/octant-pi-driver";

class FakeClient implements PiClientPort {
  readonly noteToolAttachments = vi.fn();
  readonly events = new Set<(event: PiRpcEvent) => void>();
  readonly responses: Array<{ id: string; response: Record<string, unknown> }> = [];
  attestedTools: ReadonlyArray<ProviderToolDefinition> = [];
  attestation = true;
  /** Answers `compact` in place of the default reply, as the process it went to would. */
  compactReply: (() => Readonly<Record<string, unknown>> | undefined) | undefined;
  availableModels: ReadonlyArray<Record<string, unknown>> = [
    {
      provider: "anthropic",
      id: "claude-sonnet",
      name: "Claude Sonnet",
      reasoning: true,
      contextWindow: 200000,
    },
  ];
  readonly request = vi.fn(async (type: string, fields: Record<string, unknown> = {}) => {
    if (type === "get_available_models") {
      return {
        type: "response" as const,
        command: type,
        success: true,
        data: { models: this.availableModels },
      };
    }
    if (type === "get_state") {
      return {
        type: "response" as const,
        command: type,
        success: true,
        data: { sessionId, sessionFile: "/managed/sessions/pi-source-1.jsonl" },
      };
    }
    if (type === "get_commands") {
      return {
        type: "response" as const,
        command: type,
        success: true,
        data: {
          commands: this.attestation
            ? [
                {
                  name: "octant-tool-attestation",
                  source: "extension",
                  description: `Octant managed tool catalog ${piToolCatalogAttestation(this.attestedTools)}`,
                },
              ]
            : [],
        },
      };
    }
    if (type === "set_model") {
      expect(fields).toEqual({ provider: "anthropic", modelId: "claude-sonnet" });
    }
    const compacted = type === "compact" ? this.compactReply?.() : undefined;
    if (compacted !== undefined) {
      return { type: "response" as const, command: type, success: true, data: compacted };
    }
    if (type === "compact") {
      return {
        type: "response" as const,
        command: type,
        success: true,
        data: {
          summary: "s",
          firstKeptEntryId: "e",
          tokensBefore: 150000,
          estimatedTokensAfter: 32000,
        },
      };
    }
    if (type === "steer") {
      return {
        type: "response" as const,
        command: type,
        success: true,
        data: { disposition: "queued" },
      };
    }
    return { type: "response" as const, command: type, success: true };
  });
  readonly respondToUi = vi.fn(async (id: string, response: Record<string, unknown>) => {
    this.responses.push({ id, response });
  });
  onEvent(listener: (event: PiRpcEvent) => void) {
    this.events.add(listener);
    return () => {
      this.events.delete(listener);
    };
  }
  emit(event: PiRpcEvent) {
    for (const listener of this.events) listener(event);
  }
}

/** The Pi releases Octant verified for app-managed tools. */
const VERIFIED_PI_VERSIONS = ["0.85.1", "1.1.0"] as const;

function fixture(
  version = "0.80.10",
  registry = new ProviderRuntimeRegistry(),
  piHome = "/managed/pi",
) {
  const client = new FakeClient();
  const starts: Array<Record<string, unknown>> = [];
  const lifecycle: string[] = [];
  let active = 0;
  let released = 0;
  const connection = {
    version,
    pid: 701,
    root,
    rpc: {} as PiRpcConnection["rpc"],
    exited: new Promise<void>(() => undefined),
  } satisfies PiRpcConnection;
  const processPort: PiProcessPort = {
    start: (input) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          client.attestedTools = input.tools ?? [];
          starts.push(input);
          lifecycle.push("process-start");
          active += 1;
          return connection;
        }),
        () =>
          Effect.sync(() => {
            lifecycle.push("process-release");
            active -= 1;
            released += 1;
          }),
      ),
  };
  const driver = makePiDriver({
    instanceId,
    binaryPath: "/opt/homebrew/bin/pi",
    piHome,
    process: processPort,
    runtimeRegistry: registry,
    runtimeLifecycle: createProviderRuntimeLifecyclePort(registry),
    clientFactory: () => client,
    clock: () => "2026-07-18T06:00:00.000Z",
    correlationId: () => "80000000-0000-4000-8000-000000000703",
    requestId: (() => {
      let id = 0;
      return () => `approval-${++id}`;
    })(),
    managedToolsFactory: async (definitions, execute) => {
      lifecycle.push("bridge-open");
      const bridge = await createPiManagedToolsBridge(definitions, execute);
      return {
        ...bridge,
        close: async () => {
          lifecycle.push("bridge-close");
          await bridge.close();
        },
      } satisfies PiManagedToolsBridge;
    },
  });
  return {
    driver,
    client,
    starts,
    lifecycle,
    registry,
    active: () => active,
    released: () => released,
  };
}

function deferredExit() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const exited = new Promise<void>((resolveExit, rejectExit) => {
    resolve = resolveExit;
    reject = rejectExit;
  });
  return { exited, resolve, reject };
}

async function terminal(events: Stream.Stream<ProviderRuntimeEvent, ProviderFailure>) {
  const items = await Effect.runPromise(
    Stream.runCollect(
      events.pipe(
        Stream.filter((event) => event.sessionId === sessionId),
        Stream.takeUntil((event) => ["completed", "interrupted", "failed"].includes(event.kind)),
      ),
    ),
  );
  return Array.from(items) as ProviderRuntimeEvent[];
}

describe("Pi provider driver", () => {
  it.each([false, true])(
    "reports complete multi-call usage and leaves incomplete usage unknown (%s)",
    async (missing) => {
      const { driver, client } = fixture();
      const scope = Effect.runSync(Scope.make());
      const connection = await Effect.runPromise(
        driver.acquire({ instanceId, projectRoot: root, mode: "code" }).pipe(Scope.provide(scope)),
      );
      await Effect.runPromise(
        connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      const collected = terminal(Stream.unwrap(connection.subscribe));
      await Effect.runPromise(
        connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
      );
      client.emit({
        type: "message_update",
        usage: { input: 9999 },
        assistantMessageEvent: { type: "text_delta", delta: "hello" },
      });
      for (const usage of [
        { input: 20, output: 5, cacheRead: 10, cacheWrite: 0 },
        missing ? undefined : { input: 3, output: 2, cacheRead: 30, cacheWrite: 2 },
      ]) {
        client.emit({
          type: "message_end",
          message: { role: "assistant", ...(usage === undefined ? {} : { usage }) },
        });
      }
      client.emit({ type: "agent_settled" });
      const usage = (await collected).filter((event) => event.kind === "usage");
      if (missing) expect(usage).toEqual([]);
      else
        expect(usage).toEqual([
          expect.objectContaining({
            inputTokens: 65,
            outputTokens: 7,
            cacheReadInputTokens: 40,
            cacheWriteInputTokens: 2,
            contextTokens: 37,
          }),
        ]);
      await Effect.runPromise(connection.stop(sessionId));
      await Effect.runPromise(Scope.close(scope, Exit.void));
    },
  );

  it.each([
    ["no compaction", 0, []],
    ["no compaction", 0, [{ type: "compaction_end", reason: "threshold", aborted: true }]],
    [
      "one compaction",
      1,
      [
        {
          type: "compaction_end",
          reason: "threshold",
          result: { summary: "s", firstKeptEntryId: "e", tokensBefore: 9, estimatedTokensAfter: 3 },
        },
      ],
    ],
  ] as const)(
    "reports %s when Pi ends a compaction, and leaves the usage report saying prompts are kept",
    async (_, compactions, compaction) => {
      const { driver, client } = fixture();
      const scope = Effect.runSync(Scope.make());
      const connection = await Effect.runPromise(
        driver.acquire({ instanceId, projectRoot: root, mode: "code" }).pipe(Scope.provide(scope)),
      );
      await Effect.runPromise(
        connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      const collected = terminal(Stream.unwrap(connection.subscribe));
      await Effect.runPromise(
        connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
      );
      client.emit({
        type: "message_end",
        message: { role: "assistant", usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } },
      });
      for (const event of compaction) client.emit(event);
      client.emit({ type: "agent_settled" });
      const events = await collected;
      expect(events.find((event) => event.kind === "usage")).toMatchObject({
        kind: "usage",
        promptRetention: "kept",
      });
      expect(
        events.filter(
          (event) => event.kind === "context-compacted" && event.trigger === "automatic",
        ),
      ).toHaveLength(compactions);
      await Effect.runPromise(connection.stop(sessionId));
      await Effect.runPromise(Scope.close(scope, Exit.void));
    },
  );

  it("steers a running Pi turn with the person's note and refuses one when no turn runs", async () => {
    const { driver, client } = fixture("1.1.0");
    const scope = Effect.runSync(Scope.make());
    const connection = await Effect.runPromise(
      driver.acquire({ instanceId, projectRoot: root, mode: "code" }).pipe(Scope.provide(scope)),
    );
    await Effect.runPromise(
      connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const steer = connection.steer!;
    expect(await Effect.runPromise(steer({ sessionId, message: "check the tests" }))).toBe(
      "unsupported",
    );
    const collected = terminal(Stream.unwrap(connection.subscribe));
    await Effect.runPromise(
      connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
    );
    expect(await Effect.runPromise(steer({ sessionId, message: "check the tests" }))).toBe(
      "steered",
    );
    expect(client.request).toHaveBeenCalledWith("steer", { message: "check the tests" });
    client.emit({ type: "agent_settled" });
    await collected;
    await Effect.runPromise(connection.stop(sessionId));
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("compacts a Pi session between turns when asked and refuses while a turn runs", async () => {
    const { driver, client } = fixture("1.1.0");
    const scope = Effect.runSync(Scope.make());
    const connection = await Effect.runPromise(
      driver.acquire({ instanceId, projectRoot: root, mode: "code" }).pipe(Scope.provide(scope)),
    );
    await Effect.runPromise(
      connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const compact = connection.compact!;
    const collected = Effect.runPromise(
      Stream.runCollect(
        Stream.unwrap(connection.subscribe).pipe(
          Stream.filter((event) => event.kind === "context-compacted"),
          Stream.take(1),
        ),
      ),
    );
    await Effect.runPromise(
      connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
    );
    expect(await Effect.runPromise(compact({ sessionId, compactionId: "c-1" }))).toEqual({
      kind: "refused",
      reason: "turn-running",
    });
    client.emit({ type: "agent_settled" });
    expect(await Effect.runPromise(compact({ sessionId, compactionId: "c-2" }))).toEqual({
      kind: "compacted",
      tokensBefore: 150000,
      tokensAfter: 32000,
    });
    expect(client.request).toHaveBeenCalledWith("compact", {}, { timeoutMs: 600_000 });
    expect(Array.from(await collected)).toEqual([
      expect.objectContaining({ kind: "context-compacted", trigger: "requested" }),
    ]);
    expect(
      await Effect.runPromise(
        compact({
          sessionId: decodeProviderSessionId("80000000-0000-4000-8000-000000000799"),
          compactionId: "c-3",
        }),
      ),
    ).toEqual({ kind: "refused", reason: "no-session" });
    await Effect.runPromise(connection.stop(sessionId));
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("starts a single completion only after success and accepts only its own result", async () => {
    const { driver, client, starts } = fixture("1.6.0");
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot: root, mode: "code" });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            nativePromptPrediction: true,
          });
          expect(starts.at(-1)?.nativePromptPrediction).toBe(true);
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          const signal = new AbortController().signal;
          const report = vi.fn();
          const read = () => connection.predictNextMessage?.(sessionId, signal, report);
          client.emit({
            type: "extension_ui_request",
            id: "candidate",
            method: "input",
            title: "Octant next message",
            placeholder: modelId,
          });
          expect(yield* Effect.promise(async () => read())).toBeUndefined();
          expect(client.responses).toHaveLength(0);
          client.emit({ type: "agent_settled" });
          const result = read();
          const token = client.responses.at(-1)?.response.value;
          expect(typeof token).toBe("string");
          client.emit({
            type: "extension_ui_request",
            id: "stale",
            method: "notify",
            message: "Octant next message:stale:ignore",
          });
          client.emit({
            type: "extension_ui_request",
            id: "reply",
            method: "notify",
            message:
              "Octant next message:" +
              String(token) +
              ":" +
              JSON.stringify({
                text: "Check the results",
                usage: { input: 16, output: 4, cacheRead: 3, cacheWrite: 2, cost: { total: 0.03 } },
              }),
          });
          expect(yield* Effect.promise(async () => result)).toBe("Check the results");
          expect(report).toHaveBeenCalledExactlyOnceWith({
            inputTokens: 21,
            outputTokens: 4,
            cacheReadInputTokens: 3,
            cacheWriteInputTokens: 2,
            costUsd: 0.03,
          });
          expect(yield* Effect.promise(async () => read())).toBeUndefined();
          expect(client.request.mock.calls.filter(([type]) => type === "prompt")).toHaveLength(1);
          yield* connection.stop(sessionId);
        }),
      ),
    );
  });

  it.each([
    { executionPolicy: "plan", nativePromptPrediction: true },
    { executionPolicy: "approval-gated", singleUse: true, nativePromptPrediction: true },
    { executionPolicy: "approval-gated" },
  ] as const)("does not load or admit the prediction extension under %o", async (options) => {
    const { driver, client, starts } = fixture("1.6.0");
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot: root, mode: "code" });
          yield* connection.start({ sessionId, modelId, ...options });
          expect(starts.at(-1)?.nativePromptPrediction).toBeUndefined();
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          client.emit({
            type: "extension_ui_request",
            id: "candidate",
            method: "input",
            title: "Octant next message",
            placeholder: modelId,
          });
          expect(client.responses).toEqual([{ id: "candidate", response: { cancelled: true } }]);
          client.emit({ type: "agent_settled" });
          yield* connection.stop(sessionId);
        }),
      ),
    );
  });

  it("reports a run Pi settled because it was aborted as interrupted, not completed", async () => {
    const { driver, client } = fixture("1.1.0");
    const scope = Effect.runSync(Scope.make());
    const connection = await Effect.runPromise(
      driver.acquire({ instanceId, projectRoot: root, mode: "code" }).pipe(Scope.provide(scope)),
    );
    await Effect.runPromise(
      connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const collected = terminal(Stream.unwrap(connection.subscribe));
    await Effect.runPromise(
      connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
    );
    client.emit({ type: "agent_settled", aborted: true });
    const events = await collected;
    expect(events.at(-1)).toMatchObject({ kind: "interrupted" });
    expect(events.some((event) => event.kind === "completed")).toBe(false);
    await Effect.runPromise(connection.stop(sessionId));
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("records a length stop on the completed event", async () => {
    const { driver, client } = fixture();
    const scope = Effect.runSync(Scope.make());
    const connection = await Effect.runPromise(
      driver.acquire({ instanceId, projectRoot: root, mode: "code" }).pipe(Scope.provide(scope)),
    );
    await Effect.runPromise(
      connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const collected = terminal(Stream.unwrap(connection.subscribe));
    await Effect.runPromise(
      connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
    );
    client.emit({
      type: "message_end",
      message: {
        role: "assistant",
        stopReason: "length",
        usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
      },
    });
    client.emit({ type: "agent_settled" });
    const completed = (await collected).find((event) => event.kind === "completed");
    expect(completed).toMatchObject({ kind: "completed", stopReason: "max-tokens" });
    await Effect.runPromise(connection.stop(sessionId));
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("names where a turn ends in Pi's session and forks a copy cut there, refusing another folder, mode or model", async () => {
    const piHome = mkdtempSync(join(tmpdir(), "octant-pi-fork-"));
    mkdirSync(join(piHome, "sessions"));
    const sourcePath = join(piHome, "sessions", `2026-07-18T06-00-00-000Z_${sessionId}.jsonl`);
    writeFileSync(
      sourcePath,
      `${[
        { type: "session", version: 3, id: String(sessionId), cwd: root },
        { type: "message", id: "e1", parentId: null, message: { role: "user" } },
        { type: "message", id: "e2", parentId: "e1", message: { role: "assistant" } },
      ]
        .map((entry) => JSON.stringify(entry))
        .join("\n")}\n`,
    );
    const { driver, client } = fixture(undefined, undefined, piHome);
    const scope = Effect.runSync(Scope.make());
    const connection = await Effect.runPromise(
      driver.acquire({ instanceId, projectRoot: root, mode: "code" }).pipe(Scope.provide(scope)),
    );
    await Effect.runPromise(
      connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const collected = terminal(Stream.unwrap(connection.subscribe));
    await Effect.runPromise(
      connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
    );
    client.emit({ type: "agent_settled" });
    const completed = (await collected).find((event) => event.kind === "completed");
    expect(completed).toMatchObject({ kind: "completed", nativeAnchor: "e2" });
    await Effect.runPromise(connection.stop(sessionId));
    await Effect.runPromise(Scope.close(scope, Exit.void));
    if (completed?.kind !== "completed" || completed.resumeCursor === undefined)
      throw new Error("the turn did not complete with a cursor");
    appendFileSync(
      sourcePath,
      `${JSON.stringify({ type: "message", id: "e3", parentId: "e2", message: { role: "user" } })}\n`,
    );
    const forkSession = driver.forkSession;
    if (forkSession === undefined) throw new Error("Pi offers no fork");
    const request = {
      instanceId,
      sessionId: forkedSessionId,
      source: completed.resumeCursor,
      anchor: "e1",
      projectRoot: root,
      mode: "code" as const,
      modelId,
    };
    for (const refused of [
      { ...request, projectRoot: "/tmp/elsewhere" },
      { ...request, mode: "work" as const },
      { ...request, modelId: "openai/gpt" as ProviderModelId },
      { ...request, anchor: "missing" },
    ])
      expect(await Effect.runPromise(forkSession(refused))).toBeUndefined();
    const cursor = await Effect.runPromise(forkSession(request));
    expect(cursor).toMatchObject({
      driverKind: "pi",
      value: String(forkedSessionId),
      binding: { sessionId: forkedSessionId, projectRoot: root, mode: "code", modelId },
    });
    const copy = readdirSync(join(piHome, "sessions")).find((name) =>
      name.endsWith(`_${forkedSessionId}.jsonl`),
    );
    if (copy === undefined) throw new Error("no copy was written");
    const lines = readFileSync(join(piHome, "sessions", copy), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines.map((line) => line.id)).toEqual([String(forkedSessionId), "e1"]);
    expect(lines[0]).toMatchObject({ cwd: root, parentSession: sourcePath });
    expect(readFileSync(sourcePath, "utf8").trim().split("\n")).toHaveLength(4);
    // A session that already has a history keeps it.
    expect(await Effect.runPromise(forkSession({ ...request, anchor: "e2" }))).toBeUndefined();
  });

  it("hands a Strict Pi launch the names the person let through", async () => {
    const f = fixture();
    const ownChannels = {
      telemetry: false,
      selfUpdate: false,
      credentialPassThrough: ["GH_TOKEN"],
    };
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* f.driver.acquire({
            instanceId,
            projectRoot: root,
            mode: "code",
          });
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
    expect(f.starts[0]).toMatchObject({ ownChannels });
    expect(f.starts[0]).not.toHaveProperty("strict");
  });

  it("refuses concurrent owners of one native history and releases ownership after stop", async () => {
    const f = fixture();
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const first = yield* f.driver.acquire({ instanceId, projectRoot: root, mode: "code" });
          const second = yield* f.driver.acquire({ instanceId, projectRoot: root, mode: "code" });
          const input = { sessionId, modelId, executionPolicy: "approval-gated" as const };
          const attempts = yield* Effect.all([first.start(input), second.start(input)], {
            concurrency: "unbounded",
            mode: "result",
          });
          expect(attempts.filter((result) => result._tag === "Success")).toHaveLength(1);
          expect(f.starts).toHaveLength(1);
          expect(f.active()).toBe(1);
          const owner = attempts[0]?._tag === "Success" ? first : second;
          const waiting = owner === first ? second : first;
          const duplicate = yield* Effect.result(owner.start(input));
          expect(duplicate._tag).toBe("Failure");
          expect(f.starts).toHaveLength(1);
          yield* owner.stop(sessionId);
          yield* waiting.start(input);
          expect(f.starts).toHaveLength(2);
          expect(f.active()).toBe(1);
        }),
      ),
    );
    expect(f.active()).toBe(0);
  });

  it("reuses a settled native process across scoped turns and destroys it on shutdown", async () => {
    const f = fixture("0.85.1");
    let cursor: import("@octant/contracts").ProviderResumeCursor | undefined;
    try {
      for (let turn = 0; turn < 2; turn += 1) {
        await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const connection = yield* f.driver.acquire({
                instanceId,
                projectRoot: root,
                mode: "code",
              });
              const handle = yield* cursor === undefined
                ? connection.start({ sessionId, modelId, executionPolicy: "approval-gated" })
                : connection.resume({
                    sessionId,
                    resumeCursor: cursor,
                    executionPolicy: "approval-gated",
                    tools: [],
                  });
              cursor = handle.resumeCursor;
              const collected = terminal(yield* connection.subscribe);
              yield* connection.send({
                sessionId,
                prompt: `turn ${turn}`,
                attachments: [],
                tools: [],
              });
              f.client.emit({
                type: "message_end",
                message: {
                  role: "assistant",
                  usage: {
                    input: 10 + turn,
                    output: 2,
                    cacheRead: 30,
                    cacheWrite: 0,
                  },
                },
              });
              f.client.emit({ type: "agent_settled" });
              const events = yield* Effect.promise(() => collected);
              expect(events.at(-1)?.kind).toBe("completed");
              expect(events.filter((event) => event.kind === "usage")).toEqual([
                expect.objectContaining({
                  inputTokens: 40 + turn,
                  outputTokens: 2,
                  cacheReadInputTokens: 30,
                }),
              ]);
              yield* connection.stop(sessionId);
            }),
          ),
        );
        expect(f.active()).toBe(1);
        expect(f.starts).toHaveLength(1);
        expect(f.registry.activeSessionCount(instanceId)).toBe(0);
      }
    } finally {
      await f.registry.closeAll();
    }
    expect(f.active()).toBe(0);
  });

  it.each([
    ["retains", "1.1.0", 1],
    ["closes", "0.80.10", 0],
  ] as const)(
    "%s a settled Pi %s process, judged against 0.85.1, the release warm reuse was reviewed on",
    async (_verb, version, retained) => {
      const f = fixture(version);
      try {
        await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const connection = yield* f.driver.acquire({
                instanceId,
                projectRoot: root,
                mode: "code",
              });
              yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
              const collected = terminal(yield* connection.subscribe);
              yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
              f.client.emit({ type: "agent_settled" });
              expect((yield* Effect.promise(() => collected)).at(-1)?.kind).toBe("completed");
              yield* connection.stop(sessionId);
            }),
          ),
        );
        expect(f.active()).toBe(retained);
      } finally {
        await f.registry.closeAll();
      }
    },
  );

  it.each(["authority", "catalogue", "Strict"] as const)(
    "closes an incompatible warm process before resuming the same history after a %s change",
    async (change) => {
      const f = fixture("0.85.1");
      const tool: ProviderToolDefinition = {
        name: "octant_observe",
        description: "Observe",
        inputSchema: { type: "object" },
      };
      try {
        const cursor = await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const connection = yield* f.driver.acquire({
                instanceId,
                projectRoot: root,
                mode: "code",
              });
              const handle = yield* connection.start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
                strict: false,
              });
              const collected = terminal(yield* connection.subscribe);
              yield* connection.send({ sessionId, prompt: "first", attachments: [], tools: [] });
              f.client.emit({ type: "agent_settled" });
              yield* Effect.promise(() => collected);
              yield* connection.stop(sessionId);
              return handle.resumeCursor;
            }),
          ),
        );
        if (cursor === undefined) throw new Error("Missing cursor");
        await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const connection = yield* f.driver.acquire({
                instanceId,
                projectRoot: root,
                mode: "code",
              });
              yield* connection.resume({
                sessionId,
                resumeCursor: cursor,
                executionPolicy: change === "authority" ? "plan" : "approval-gated",
                tools: change === "catalogue" ? [tool] : [],
                strict: change === "Strict",
              });
              expect(f.starts).toHaveLength(2);
              expect(f.starts[1]).toMatchObject({ sessionId, resume: true });
              expect(f.lifecycle.indexOf("process-release")).toBeLessThan(
                f.lifecycle.lastIndexOf("process-start"),
              );
            }),
          ),
        );
      } finally {
        await f.registry.closeAll();
      }
      expect(f.active()).toBe(0);
    },
  );

  it("waits for a starting native runtime to close during registry shutdown", async () => {
    const f = fixture("0.85.1");
    const original = f.client.request.getMockImplementation();
    if (original === undefined) throw new Error("Missing client implementation");
    let finish = () => {};
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    f.client.request.mockImplementationOnce(async (type, fields) => {
      await gate;
      return original(type, fields);
    });
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      f.driver
        .acquire({ instanceId, projectRoot: root, mode: "code" })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    const starting = Effect.runPromise(
      Effect.result(connection.start({ sessionId, modelId, executionPolicy: "approval-gated" })),
    );
    try {
      await vi.waitFor(() =>
        expect(f.client.request).toHaveBeenCalledWith("set_model", expect.anything()),
      );
      let closed = false;
      const closing = f.registry.closeAll().then(() => {
        closed = true;
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(closed).toBe(false);
      finish();
      await closing;
      expect((await starting)._tag).toBe("Failure");
      expect(f.active()).toBe(0);
    } finally {
      finish();
      await starting;
      await Effect.runPromise(Scope.close(scope, Exit.void));
    }
  });

  it("does not retain a process that settles with an unfinished tool", async () => {
    const f = fixture("0.85.1");
    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* f.driver.acquire({
              instanceId,
              projectRoot: root,
              mode: "code",
            });
            yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
            yield* connection.send({ sessionId, prompt: "work", attachments: [], tools: [] });
            f.client.emit({
              type: "tool_execution_start",
              toolCallId: "unfinished",
              toolName: "read",
            });
            f.client.emit({ type: "agent_settled" });
            yield* connection.stop(sessionId);
          }),
        ),
      );
      expect(f.active()).toBe(0);
    } finally {
      await f.registry.closeAll();
    }
  });

  it("destroys interrupted processes instead of retaining them", async () => {
    const f = fixture("0.85.1");
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* f.driver.acquire({
            instanceId,
            projectRoot: root,
            mode: "code",
          });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          yield* connection.send({ sessionId, prompt: "work", attachments: [], tools: [] });
          yield* connection.interrupt(sessionId);
          yield* connection.stop(sessionId);
        }),
      ),
    );
    expect(f.active()).toBe(0);
    await f.registry.closeAll();
  });

  it("keeps native history exclusive when the configured driver is recreated", async () => {
    const first = fixture();
    const recreated = fixture("0.80.10", first.registry);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const owner = yield* first.driver.acquire({
            instanceId,
            projectRoot: root,
            mode: "code",
          });
          const competitor = yield* recreated.driver.acquire({
            instanceId,
            projectRoot: root,
            mode: "code",
          });
          const input = { sessionId, modelId, executionPolicy: "approval-gated" as const };
          yield* owner.start(input);
          expect((yield* Effect.result(competitor.start(input)))._tag).toBe("Failure");
          expect(recreated.starts).toHaveLength(0);
          yield* owner.stop(sessionId);
          yield* competitor.start(input);
          expect(recreated.starts).toHaveLength(1);
        }),
      ),
    );
  });

  it("releases native history ownership when startup fails", async () => {
    const f = fixture();
    f.client.request.mockRejectedValueOnce(new Error("startup failed"));
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* f.driver.acquire({
            instanceId,
            projectRoot: root,
            mode: "code",
          });
          const input = { sessionId, modelId, executionPolicy: "approval-gated" as const };
          expect((yield* Effect.result(connection.start(input)))._tag).toBe("Failure");
          expect(f.active()).toBe(0);
          yield* connection.start(input);
          expect(f.active()).toBe(1);
        }),
      ),
    );
    expect(f.active()).toBe(0);
  });

  it("probes model readiness without sending a prompt", async () => {
    const { driver, client, registry, starts, active, released } = fixture("0.85.1");
    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(result).toMatchObject({
      readiness: "ready",
      detectedVersion: "0.85.1",
      models: [
        {
          id: "anthropic/claude-sonnet",
          displayName: "Claude Sonnet",
          contextLimit: 200000,
          reasoning: "supported",
        },
      ],
      capabilities: {
        streaming: "supported",
        resume: "supported",
        interruption: "supported",
        approvals: "supported",
        appManagedTools: "supported",
        userQuestions: "unsupported",
        nativeChildAgents: "unsupported",
        harnessAutoReview: "unsupported",
        // A rewind continues a copy of the Pi session cut at the last kept
        // turn's entry, so the rewind preview may promise a copy.
        sessionRollback: "supported",
      },
    });
    expect(client.request.mock.calls.map(([type]) => type)).toEqual([
      "get_available_models",
      "get_state",
      "get_commands",
    ]);
    expect(starts[0]).toMatchObject({
      root: "/managed/pi",
      mode: "chat",
      onProcessStarted: expect.any(Function),
    });
    // Discovery runs for no thread, so it is not told which provider's credential to hold.
    expect(starts[0]?.modelProvider).toBeUndefined();
    expect(registry.observedState(instanceId)).toEqual(result);
    expect(active()).toBe(0);
    expect(released()).toBe(1);
  });

  it("delivers the same event to each subscription established before reading", async () => {
    const { driver, client } = fixture();
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot: root, mode: "code" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "full-access" });
          const first = yield* connection.subscribe;
          const second = yield* connection.subscribe;
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          client.emit({
            type: "tool_execution_start",
            toolCallId: "shared-tool",
            toolName: "read",
          });
          const events = yield* Effect.all(
            [
              Stream.runCollect(first.pipe(Stream.take(1))),
              Stream.runCollect(second.pipe(Stream.take(1))),
            ],
            { concurrency: "unbounded" },
          ).pipe(Effect.timeout("1 second"));
          expect(Array.from(events[0] ?? [])).toEqual(Array.from(events[1] ?? []));
        }),
      ),
    );
  });

  it("keeps app-managed tools unsupported when the trusted extension does not attest", async () => {
    const { driver, client } = fixture("0.85.1");
    client.attestation = false;
    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(result.capabilities.appManagedTools).toBe("unsupported");
  });

  it.each([
    ["0.85.1", "supported"],
    ["1.1.0", "supported"],
    ["0.80.10", "unsupported"],
    ["1.0.4", "supported"],
    ["1.1.1", "supported"],
    ["1.3.0", "supported"],
    ["not-a-version", "unsupported"],
  ] as const)("reports app-managed tools for Pi %s as %s", async (version, expected) => {
    const { driver } = fixture(version);
    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(result.detectedVersion).toBe(version);
    expect(result.capabilities.appManagedTools).toBe(expected);
  });

  it("starts an app-managed session on a Pi release at or above the earliest reviewed one and refuses it below that release", async () => {
    const tools = [{ name: "octant_browser", inputSchema: { type: "object", properties: {} } }];
    for (const [version, accepted] of [
      ["1.3.0", true],
      ["1.0.4", true],
      ["0.84.9", false],
    ] as const) {
      const { driver } = fixture(version);
      const scope = await Effect.runPromise(Scope.make());
      const connection = await Effect.runPromise(
        driver
          .acquire({ instanceId, projectRoot: root, mode: "code" })
          .pipe(Effect.provideService(Scope.Scope, scope)),
      );
      const started = Effect.runPromise(
        connection.start({ sessionId, modelId, executionPolicy: "approval-gated", tools }),
      );
      if (accepted) await expect(started).resolves.toBeDefined();
      else await expect(started).rejects.toThrow(/older than 0.85.1/);
      await Effect.runPromise(Scope.close(scope, Exit.void));
    }
  });

  it.each([
    [
      "1.0.4",
      "Pi 1.0.4 keeps Octant's tools, unverified: Octant reviewed them on another release.",
    ],
    ["0.85.1", undefined],
    ["1.3.0", undefined],
  ] as const)(
    "says on the runtime card whether Pi %s keeps its tools unverified",
    async (version, message) => {
      const { driver } = fixture(version);
      const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
      expect(result.message).toBe(message);
    },
  );

  it("carries a read-only app-managed tool through a Plan turn on a verified Pi release", async () => {
    const tools = [{ name: "octant_code", inputSchema: { type: "object", properties: {} } }];
    const { driver, starts } = fixture("1.1.0");
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      driver
        .acquire({ instanceId, projectRoot: root, mode: "code" })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    await Effect.runPromise(
      connection.start({ sessionId, modelId, executionPolicy: "plan", tools }),
    );
    expect(starts.at(-1)?.tools).toEqual(tools);
    await expect(
      Effect.runPromise(connection.send({ sessionId, prompt: "diagnose", attachments: [], tools })),
    ).resolves.toBeUndefined();
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("refuses an app-managed session on an unverified Pi runtime", async () => {
    const { driver } = fixture();
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      driver
        .acquire({ instanceId, projectRoot: root, mode: "code" })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    await expect(
      Effect.runPromise(
        connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          tools: [
            {
              name: "octant_browser",
              inputSchema: { type: "object", properties: {} },
            },
          ],
        }),
      ),
    ).rejects.toThrow(/older than 0.85.1/);
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("reads a Pi 0.84.1 model list served by a custom OpenAI-compatible provider", async () => {
    const { driver, client } = fixture();
    // Captured from `pi --mode rpc` 0.84.1 with a models.json entry pointing at
    // a local oMLX server: no `reasoning`, extra transport fields, and a
    // provider name Octant has never heard of.
    client.request.mockImplementationOnce(async () => ({
      type: "response" as const,
      command: "get_available_models",
      success: true,
      data: {
        models: [
          {
            id: "gemma-4-12B-it-4bit",
            name: "gemma-4-12B-it-4bit",
            api: "openai-completions",
            provider: "omlx",
            baseUrl: "http://127.0.0.1:8088/v1",
            reasoning: false,
            input: ["text", "image"],
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: 131072,
            maxTokens: 16384,
          },
        ],
      },
    }));

    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));

    expect(result).toMatchObject({
      readiness: "ready",
      models: [
        {
          id: "omlx/gemma-4-12B-it-4bit",
          displayName: "gemma-4-12B-it-4bit",
          contextLimit: 131072,
          reasoning: "unsupported",
        },
      ],
    });
  });

  it.each(VERIFIED_PI_VERSIONS)(
    "streams ordered events and correlates approval answers (Pi %s)",
    async (version) => {
      const { driver, client, starts } = fixture(version);
      const scope = await Effect.runPromise(Scope.make());
      const connection = await Effect.runPromise(
        driver
          .acquire({ instanceId, projectRoot: root, mode: "code" })
          .pipe(Effect.provideService(Scope.Scope, scope)),
      );
      const handle = await Effect.runPromise(
        connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      expect(starts[0]).toMatchObject({ onProcessStarted: expect.any(Function) });
      expect(handle.resumeCursor).toEqual({
        driverKind: "pi",
        value: sessionId,
        binding: { instanceId, sessionId, projectRoot: root, mode: "code", modelId },
      });
      expect(starts.at(-1)).toMatchObject({
        root,
        sessionId,
        executionPolicy: "approval-gated",
        modelProvider: "anthropic",
      });

      const collected = terminal(Stream.unwrap(connection.subscribe));
      await Effect.runPromise(
        connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
      );
      client.emit({
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "hello" },
      });
      client.emit({
        type: "message_update",
        assistantMessageEvent: { type: "thinking_delta", delta: "think" },
      });
      client.emit({
        type: "tool_execution_start",
        toolCallId: "tool-1",
        toolName: "write",
        args: { path: "notes.md", content: "kept out of the reviewer" },
      });
      client.emit({
        type: "extension_ui_request",
        id: "pi-ui-1",
        method: "confirm",
        title: "Octant approval:tool-1:write",
        message: "Allow?",
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      // The reviewer gets the path the write names, never what it writes.
      const call = connection.approvalCall?.({ sessionId, requestId: "approval-1" });
      expect(call).toEqual({ tool: "write", input: JSON.stringify({ path: "notes.md" }) });
      await Effect.runPromise(
        connection.answerApproval({ sessionId, requestId: "approval-1", approved: true }),
      );
      expect(connection.approvalCall?.({ sessionId, requestId: "approval-1" })).toBeUndefined();
      client.emit({
        type: "tool_execution_end",
        toolCallId: "tool-1",
        toolName: "write",
        isError: false,
        result: {},
      });
      client.emit({
        type: "message_end",
        message: {
          role: "assistant",
          usage: {
            input: 93,
            output: 3,
            cacheRead: 3712,
            cacheWrite: 0,
            cost: { total: 0.00019168 },
          },
        },
      });
      client.emit({ type: "agent_settled" });
      const events = await collected;
      expect(events.find((event) => event.kind === "usage")).toMatchObject({
        inputTokens: 3805,
        outputTokens: 3,
        cacheReadInputTokens: 3712,
        cacheWriteInputTokens: 0,
        costUsd: 0.00019168,
      });
      expect(events.map((event) => event.kind)).toEqual([
        "text-delta",
        "reasoning-delta",
        "tool-start",
        "approval-request",
        "tool-success",
        "usage",
        "completed",
      ]);
      expect(client.responses).toEqual([{ id: "pi-ui-1", response: { confirmed: true } }]);
      await Effect.runPromise(connection.stop(sessionId));
      await Effect.runPromise(Scope.close(scope, Exit.void));
    },
  );

  it("asks again for the same action whatever the answer said, since Pi hears only yes or no", async () => {
    await expect(
      runApprovalAnswerConformance({
        remembersForSession: false,
        pending: async () => {
          const { driver, client } = fixture();
          const scope = await Effect.runPromise(Scope.make());
          const connection = await Effect.runPromise(
            driver
              .acquire({ instanceId, projectRoot: root, mode: "code" })
              .pipe(Effect.provideService(Scope.Scope, scope)),
          );
          await Effect.runPromise(
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
          );
          const collected = terminal(Stream.unwrap(connection.subscribe));
          await Effect.runPromise(
            connection.send({ sessionId, prompt: "deploy", attachments: [], tools: [] }),
          );
          const confirm = async (id: string) => {
            client.emit({
              type: "tool_execution_start",
              toolCallId: id,
              toolName: "deploy_preview",
              args: { target: "staging" },
            });
            client.emit({
              type: "extension_ui_request",
              id,
              method: "confirm",
              title: `Octant approval:${id}:deploy_preview`,
              message: "Allow?",
            });
            await new Promise<void>((resolve) => setImmediate(resolve));
          };
          await confirm("first");
          return {
            connection,
            sessionId,
            requestId: "approval-1",
            remembered: async () => {
              await confirm("second");
              return client.responses.some(({ id }) => id === "second");
            },
            close: async () => {
              client.emit({ type: "agent_settled" });
              await collected;
              await Effect.runPromise(Scope.close(scope, Exit.void));
            },
          };
        },
      }),
    ).resolves.toMatchObject({ sessionAnswerRemembered: false });
  });

  it("sends answer files through the Pi bridge without echoing their contents into events", async () => {
    const { driver, client, starts } = fixture("1.1.0");
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({ instanceId, projectRoot: root, mode: "code" });
          const tools = [questionTool];
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated", tools });
          const bridge = starts.at(-1)?.toolBridge as { url: string; token: string } | undefined;
          if (!bridge) throw new Error("Expected a Pi tool bridge.");
          const events = terminal(yield* connection.subscribe);
          yield* connection.send({ sessionId, prompt: "Ask me.", attachments: [], tools });
          const toolCallId = "question";
          client.emit({ type: "tool_execution_start", toolCallId, toolName: questionTool.name });
          const response = fetch(bridge.url, {
            method: "POST",
            headers: { "content-type": "application/json", "x-octant-pi-token": bridge.token },
            body: JSON.stringify({ toolCallId, name: questionTool.name, input: {} }),
          });
          yield* Effect.promise(() =>
            vi.waitFor(() =>
              Effect.runPromise(
                connection.answerTool({ sessionId, requestId: "approval-1", ...fileAnswer }),
              ),
            ),
          );
          expect(yield* Effect.promise(async () => (await response).json())).toEqual(fileAnswer);
          expect(client.noteToolAttachments).toHaveBeenCalledWith(fileAnswer);
          client.emit({
            type: "tool_execution_end",
            toolCallId,
            toolName: questionTool.name,
            isError: false,
            result: { content: [{ type: "text", text: fileAnswer.questionFiles[0].text }] },
          });
          client.emit({ type: "agent_settled" });
          const journal = yield* Effect.promise(() => events);
          expect(JSON.stringify(journal)).not.toContain("first line");
          expect(journal.at(-1)?.kind).toBe("completed");
          yield* connection.stop(sessionId);
        }),
      ),
    );
  });

  it.each(VERIFIED_PI_VERSIONS)(
    "round-trips an app-managed tool and carries its catalogue across resume (Pi %s)",
    async (version) => {
      const { driver, client, starts, lifecycle } = fixture(version);
      const tool: ProviderToolDefinition = {
        name: "octant_browser",
        description: "Use the Octant Browser session.",
        inputSchema: { type: "object", properties: { action: { type: "string" } } },
      };
      const scope = await Effect.runPromise(Scope.make());
      const connection = await Effect.runPromise(
        driver
          .acquire({ instanceId, projectRoot: root, mode: "code" })
          .pipe(Effect.provideService(Scope.Scope, scope)),
      );
      const handle = await Effect.runPromise(
        connection.start({ sessionId, modelId, executionPolicy: "approval-gated", tools: [tool] }),
      );
      const bridge = starts.at(-1)?.toolBridge as { url: string; token: string } | undefined;
      expect(bridge).toBeDefined();
      const collected = terminal(Stream.unwrap(connection.subscribe));
      const [line] = appToolHostLines([tool]);
      if (line === undefined) throw new Error("Missing Browser guide");
      await Effect.runPromise(
        connection.send({
          sessionId,
          prompt: "use the browser",
          attachments: [],
          tools: [tool],
          context: [{ kind: "instructions", ...line }],
        }),
      );
      expect(client.request).toHaveBeenCalledWith(
        "prompt",
        expect.objectContaining({ message: expect.stringContaining(line.text) }),
      );
      client.emit({
        type: "tool_execution_start",
        toolCallId: "browser-call",
        toolName: tool.name,
      });
      const response = fetch(bridge!.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-pi-token": bridge!.token,
        },
        body: JSON.stringify({
          toolCallId: "browser-call",
          name: tool.name,
          input: { action: "navigate" },
        }),
      });
      let answered = false;
      await vi.waitFor(async () => {
        if (answered) return;
        try {
          await Effect.runPromise(
            connection.answerTool({
              sessionId,
              requestId: "approval-1",
              resultJson: JSON.stringify({ ok: true }),
              isError: false,
            }),
          );
          answered = true;
        } catch {
          // The loopback request has not reached the driver yet.
        }
        expect(answered).toBe(true);
      });
      await expect(response).resolves.toMatchObject({ status: 200 });
      const body = await (await response).json();
      expect(body).toEqual({ resultJson: JSON.stringify({ ok: true }), isError: false });
      const duplicate = await fetch(bridge!.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-pi-token": bridge!.token,
        },
        body: JSON.stringify({
          toolCallId: "browser-call",
          name: tool.name,
          input: { action: "navigate" },
        }),
      });
      expect(duplicate.status).toBe(200);
      await expect(duplicate.json()).resolves.toEqual({
        resultJson: JSON.stringify({ error: "tool-unavailable" }),
        isError: true,
      });
      client.emit({
        type: "tool_execution_end",
        toolCallId: "browser-call",
        toolName: tool.name,
        isError: false,
      });
      client.emit({ type: "agent_settled" });
      await expect(collected).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: "tool-request", toolName: tool.name }),
          expect.objectContaining({ kind: "tool-success", toolCallId: "browser-call" }),
          expect.objectContaining({ kind: "completed" }),
        ]),
      );

      await Effect.runPromise(
        connection.resume({
          sessionId,
          resumeCursor: handle.resumeCursor!,
          executionPolicy: "approval-gated",
        }),
      );
      expect(lifecycle.indexOf("process-release")).toBeLessThan(lifecycle.indexOf("bridge-close"));
      expect(lifecycle.indexOf("process-release")).toBeLessThan(
        lifecycle.lastIndexOf("process-start"),
      );
      expect(starts.at(-1)?.tools).toEqual([tool]);
      const resumedBridge = starts.at(-1)?.toolBridge as { url: string; token: string } | undefined;
      expect(resumedBridge).toBeDefined();
      const replay = await fetch(resumedBridge!.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-pi-token": resumedBridge!.token,
        },
        body: JSON.stringify({
          toolCallId: "browser-call",
          name: tool.name,
          input: { action: "navigate" },
        }),
      });
      expect(replay.status).toBe(200);
      await expect(replay.json()).resolves.toEqual({
        resultJson: JSON.stringify({ error: "tool-unavailable" }),
        isError: true,
      });
      await Effect.runPromise(
        connection.resume({
          sessionId,
          resumeCursor: handle.resumeCursor!,
          executionPolicy: "plan",
        }),
      );
      // Without the caller's Plan-filtered set, Plan falls back to no tools
      // rather than the full catalogue the session was first opened with.
      expect(starts.at(-1)?.tools).toBeUndefined();
      await Effect.runPromise(
        connection.resume({
          sessionId,
          resumeCursor: handle.resumeCursor!,
          executionPolicy: "plan",
          tools: [tool],
        }),
      );
      expect(starts.at(-1)?.tools).toEqual([tool]);
      await Effect.runPromise(connection.stop(sessionId));
      await Effect.runPromise(Scope.close(scope, Exit.void));
    },
  );

  it.each(VERIFIED_PI_VERSIONS)(
    "cancels a pending app-managed tool when the Pi turn is interrupted (Pi %s)",
    async (version) => {
      const { driver, client, starts } = fixture(version);
      const tool: ProviderToolDefinition = {
        name: "octant_browser",
        inputSchema: { type: "object", properties: {} },
      };
      const scope = await Effect.runPromise(Scope.make());
      const connection = await Effect.runPromise(
        driver
          .acquire({ instanceId, projectRoot: root, mode: "code" })
          .pipe(Effect.provideService(Scope.Scope, scope)),
      );
      await Effect.runPromise(
        connection.start({ sessionId, modelId, executionPolicy: "approval-gated", tools: [tool] }),
      );
      const bridge = starts.at(-1)?.toolBridge as { url: string; token: string } | undefined;
      expect(bridge).toBeDefined();
      const collected = terminal(Stream.unwrap(connection.subscribe));
      await Effect.runPromise(
        connection.send({ sessionId, prompt: "use the browser", attachments: [], tools: [tool] }),
      );
      client.emit({
        type: "tool_execution_start",
        toolCallId: "browser-call",
        toolName: tool.name,
      });
      const response = fetch(bridge!.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-pi-token": bridge!.token,
        },
        body: JSON.stringify({ toolCallId: "browser-call", name: tool.name, input: {} }),
      });
      await vi.waitFor(() =>
        expect(connection.toolRequestSignal?.({ sessionId, requestId: "approval-1" }).aborted).toBe(
          false,
        ),
      );
      await Effect.runPromise(connection.interrupt(sessionId));
      await expect(response).resolves.toMatchObject({ status: 200 });
      await expect((await response).json()).resolves.toEqual({
        resultJson: JSON.stringify({ error: "tool-interrupted" }),
        isError: true,
      });
      await expect(collected).resolves.toEqual(
        expect.arrayContaining([expect.objectContaining({ kind: "interrupted" })]),
      );
      await Effect.runPromise(connection.stop(sessionId));
      await Effect.runPromise(Scope.close(scope, Exit.void));
    },
  );

  it("rejects stale resumes, unknown answers, and Plan approvals", async () => {
    const { driver, client } = fixture();
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      driver
        .acquire({ instanceId, projectRoot: root, mode: "code" })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    await expect(
      Effect.runPromise(
        Effect.flip(
          connection.resume({
            sessionId,
            resumeCursor: { driverKind: "pi", value: "unknown" },
            executionPolicy: "approval-gated",
          }),
        ),
      ),
    ).resolves.toMatchObject({ category: "stale-resume" });
    // A Pi session keeps the model it was opened with.
    await expect(
      Effect.runPromise(
        Effect.flip(
          connection.resume({
            sessionId,
            modelId: "openai/gpt-5" as ProviderModelId,
            resumeCursor: {
              driverKind: "pi",
              value: sessionId,
              binding: { instanceId, sessionId, projectRoot: root, mode: "code", modelId },
            },
            executionPolicy: "approval-gated",
          }),
        ),
      ),
    ).resolves.toMatchObject({ category: "stale-resume" });
    await Effect.runPromise(connection.start({ sessionId, modelId, executionPolicy: "plan" }));
    client.emit({
      type: "extension_ui_request",
      id: "unexpected",
      method: "confirm",
      title: "Octant approval:tool-1:write",
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(client.responses).toEqual([{ id: "unexpected", response: { confirmed: false } }]);
    await expect(
      Effect.runPromise(
        Effect.flip(connection.answerApproval({ sessionId, requestId: "unknown", approved: true })),
      ),
    ).resolves.toMatchObject({ category: "protocol" });
    await expect(
      Effect.runPromise(
        Effect.flip(connection.answerUserInput({ sessionId, requestId: "unknown", answer: "x" })),
      ),
    ).resolves.toMatchObject({ category: "unsupported" });
    await Effect.runPromise(connection.stop(sessionId));
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("keeps a turn running through the person's own extension notices, dialogs and errors, and fails it when the bridge errs", async () => {
    const { driver, client } = fixture();
    const scope = Effect.runSync(Scope.make());
    const connection = await Effect.runPromise(
      driver.acquire({ instanceId, projectRoot: root, mode: "code" }).pipe(Scope.provide(scope)),
    );
    await Effect.runPromise(
      connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const collected = terminal(Stream.unwrap(connection.subscribe));
    await Effect.runPromise(
      connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
    );
    client.emit({ type: "extension_ui_request", id: "n", method: "notify", message: "hi" });
    client.emit({ type: "extension_ui_request", id: "s", method: "select", title: "Pick" });
    client.emit({ type: "extension_ui_request", id: "c", method: "confirm", title: "Deploy?" });
    client.emit({
      type: "extension_error",
      extensionPath: "/managed/pi/extensions/status.ts",
      error: "boom",
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(client.responses).toEqual([
      { id: "s", response: { cancelled: true } },
      { id: "c", response: { confirmed: false } },
    ]);
    client.emit({
      type: "extension_error",
      extensionPath: "/managed/pi/octant-approval-bridge.ts",
      error: "bridge broke",
    });
    const events = await collected;
    expect(events.filter((event) => event.kind === "failed")).toHaveLength(1);
    expect(events.find((event) => event.kind === "approval-request")).toBeUndefined();
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("asks the person at Guarded before a tool from their own Pi extension runs", async () => {
    const { driver, client } = fixture();
    const scope = Effect.runSync(Scope.make());
    const connection = await Effect.runPromise(
      driver.acquire({ instanceId, projectRoot: root, mode: "code" }).pipe(Scope.provide(scope)),
    );
    await Effect.runPromise(
      connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const collected = terminal(Stream.unwrap(connection.subscribe));
    await Effect.runPromise(
      connection.send({ sessionId, prompt: "deploy", attachments: [], tools: [] }),
    );
    client.emit({
      type: "tool_execution_start",
      toolCallId: "ext-1",
      toolName: "deploy_preview",
      args: { target: "staging" },
    });
    client.emit({
      type: "extension_ui_request",
      id: "pi-ui-ext",
      method: "confirm",
      title: "Octant approval:ext-1:deploy_preview",
      message: "Allow?",
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    await Effect.runPromise(
      connection.answerApproval({ sessionId, requestId: "approval-1", approved: false }),
    );
    expect(client.responses).toEqual([{ id: "pi-ui-ext", response: { confirmed: false } }]);
    client.emit({ type: "agent_settled" });
    const events = await collected;
    expect(events.find((event) => event.kind === "approval-request")).toMatchObject({
      action: "deploy_preview",
      description: "Pi requests permission to use deploy_preview.",
    });
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("sends an attached image only for a model Pi's own list says takes images", async () => {
    const { driver, client } = fixture();
    client.availableModels = [
      { provider: "anthropic", id: "claude-sonnet", name: "Sonnet", input: ["text", "image"] },
      { provider: "openai", id: "text-only", name: "Text", input: ["text"] },
    ];
    const probed = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(probed.capabilities.nativeAttachments).toBe("supported");
    expect(probed.models.map((model) => model.inputModalities)).toEqual([
      ["text", "image"],
      ["text"],
    ]);
    const scope = Effect.runSync(Scope.make());
    const connection = await Effect.runPromise(
      driver.acquire({ instanceId, projectRoot: root, mode: "code" }).pipe(Scope.provide(scope)),
    );
    await Effect.runPromise(
      connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const attachment = {
      attachmentId: "a-1",
      displayName: "screen.png",
      bytes: new Uint8Array([1, 2, 3]),
    };
    const pdf = await Effect.runPromise(
      Effect.result(
        connection.send({
          sessionId,
          prompt: "read",
          attachments: [{ ...attachment, mediaType: "application/pdf" }],
          tools: [],
        }),
      ),
    );
    expect(pdf).toMatchObject({ _tag: "Failure", failure: { category: "unsupported" } });
    await Effect.runPromise(
      connection.send({
        sessionId,
        prompt: "look",
        attachments: [{ ...attachment, mediaType: "image/png" }],
        tools: [],
      }),
    );
    expect(client.request).toHaveBeenCalledWith("prompt", {
      message: expect.any(String),
      images: [{ type: "image", mimeType: "image/png", data: "AQID" }],
    });
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("lets a Work or Code launch read the thread's attachments folder, and a Chat launch none", async () => {
    const attachmentsFolder = "/data/work-threads/thread-1";
    const launched = async (mode: "code" | "chat") => {
      const { driver, starts } = fixture();
      const scope = Effect.runSync(Scope.make());
      const connection = await Effect.runPromise(
        driver
          .acquire({ instanceId, projectRoot: root, mode, attachmentsFolder })
          .pipe(Scope.provide(scope)),
      );
      await Effect.runPromise(
        connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      await Effect.runPromise(Scope.close(scope, Exit.void));
      return starts.at(-1);
    };
    expect((await launched("code"))?.readOnlyFolders).toEqual([attachmentsFolder]);
    expect((await launched("chat"))?.readOnlyFolders).toBeUndefined();
  });

  it.each([
    ["the Pi process disconnects", "disconnect", false],
    ["Pi breaks its protocol", "protocol", false],
    ["Pi breaks its protocol after a request without usage", "protocol", true],
  ] as const)(
    "reports the usage a turn spent before it failed because %s, and none when a request's counts are missing",
    async (_label, cause, missing) => {
      const client = new FakeClient();
      const processExit = deferredExit();
      const processPort: PiProcessPort = {
        start: () =>
          Effect.acquireRelease(
            Effect.succeed({
              version: "0.80.10",
              pid: 703,
              root,
              rpc: {} as PiRpcConnection["rpc"],
              exited: processExit.exited,
            }),
            () => Effect.void,
          ),
      };
      const driver = makePiDriver({
        instanceId,
        binaryPath: "/opt/homebrew/bin/pi",
        piHome: "/managed/pi",
        process: processPort,
        runtimeRegistry: new ProviderRuntimeRegistry(),
        clientFactory: () => client,
        clock: () => "2026-07-18T06:00:00.000Z",
        correlationId: () => "80000000-0000-4000-8000-000000000703",
      });
      const scope = await Effect.runPromise(Scope.make());
      const connection = await Effect.runPromise(
        driver
          .acquire({ instanceId, projectRoot: root, mode: "code" })
          .pipe(Effect.provideService(Scope.Scope, scope)),
      );
      await Effect.runPromise(
        connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      const collected = terminal(Stream.unwrap(connection.subscribe));
      await Effect.runPromise(
        connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
      );
      client.emit({
        type: "message_end",
        message: {
          role: "assistant",
          usage: { input: 20, output: 5, cacheRead: 10, cacheWrite: 0, cost: { total: 0.01 } },
        },
      });
      if (missing) client.emit({ type: "message_end", message: { role: "assistant" } });
      if (cause === "disconnect") processExit.reject(new Error("disconnected"));
      else client.emit({ type: "tool_execution_start", toolName: "read" });
      const events = await collected;
      if (missing) {
        // A request that reported nothing leaves the turn's counts partial,
        // which would understate it; the turn stays unreported instead.
        expect(events.map((event) => event.kind)).toEqual(["failed"]);
      } else {
        expect(events.map((event) => event.kind)).toEqual(["usage", "failed"]);
        expect(events[0]).toMatchObject({
          inputTokens: 30,
          outputTokens: 5,
          cacheReadInputTokens: 10,
          cacheWriteInputTokens: 0,
          costUsd: 0.01,
        });
      }
      await Effect.runPromise(Scope.close(scope, Exit.void));
    },
  );

  it("fails an active turn exactly once when the owned Pi process disconnects", async () => {
    const client = new FakeClient();
    const processExit = deferredExit();
    const registry = new ProviderRuntimeRegistry();
    const processPort: PiProcessPort = {
      start: () =>
        Effect.acquireRelease(
          Effect.succeed({
            version: "0.80.10",
            pid: 702,
            root,
            rpc: {} as PiRpcConnection["rpc"],
            exited: processExit.exited,
          }),
          () => Effect.void,
        ),
    };
    const driver = makePiDriver({
      instanceId,
      binaryPath: "/opt/homebrew/bin/pi",
      piHome: "/managed/pi",
      process: processPort,
      runtimeRegistry: registry,
      runtimeLifecycle: createProviderRuntimeLifecyclePort(registry),
      clientFactory: () => client,
      clock: () => "2026-07-18T06:00:00.000Z",
      correlationId: () => "80000000-0000-4000-8000-000000000703",
    });
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      driver
        .acquire({ instanceId, projectRoot: root, mode: "code" })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    await Effect.runPromise(
      connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const collected = terminal(Stream.unwrap(connection.subscribe));
    await Effect.runPromise(
      connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
    );
    processExit.reject(new Error("disconnected"));
    const events = await collected;
    expect(events.map((event) => event.kind)).toEqual(["failed"]);
    expect(events[0]).toMatchObject({
      kind: "failed",
      failure: { category: "interrupted" },
    });
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });
});

it("recovers the same Pi session after replacing the driver", async () => {
  const first = fixture();
  const cursor = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* first.driver.acquire({
          instanceId,
          projectRoot: root,
          mode: "code",
        });
        const handle = yield* connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
        });
        return handle.resumeCursor;
      }),
    ),
  );
  if (cursor === undefined) throw new Error("missing cursor");
  const restarted = fixture();
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* restarted.driver.acquire({
          instanceId,
          projectRoot: root,
          mode: "code",
        });
        const resumed = yield* connection.resume({
          sessionId,
          resumeCursor: cursor,
          executionPolicy: "approval-gated",
          tools: [],
        });
        expect(resumed.resumeCursor).toEqual(cursor);
      }),
    ),
  );
  expect(restarted.starts.at(-1)?.sessionId).toBe(sessionId);
});

it("reports running during active Pi sessions, preserves it across probes, and raises provider-stopped when the subprocess exits mid-session", async () => {
  const client = new FakeClient();
  const registry = new ProviderRuntimeRegistry();
  let currentExit: ReturnType<typeof deferredExit> | undefined;
  let releaseClose: (() => void) | undefined;
  let holdClose = false;
  const processPort: PiProcessPort = {
    start: (input) => {
      const exit = deferredExit();
      currentExit = exit;
      return Effect.acquireRelease(
        Effect.succeed({
          version: "0.85.1",
          pid: 704,
          root: input.root,
          rpc: {} as PiRpcConnection["rpc"],
          exited: exit.exited,
        }),
        () =>
          holdClose
            ? Effect.promise(
                () =>
                  new Promise<void>((resolveClose) => {
                    releaseClose = resolveClose;
                  }),
              )
            : Effect.void,
      );
    },
  };
  const driver = makePiDriver({
    instanceId,
    binaryPath: "/opt/homebrew/bin/pi",
    piHome: "/managed/pi",
    process: processPort,
    runtimeRegistry: registry,
    runtimeLifecycle: createProviderRuntimeLifecyclePort(registry),
    clientFactory: () => client,
    clock: () => "2026-07-18T06:00:00.000Z",
    correlationId: () => "80000000-0000-4000-8000-000000000704",
  });

  const initialProbe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
  expect(initialProbe.processState).toBe("stopped");
  expect(registry.attentionReason()).toBeUndefined();

  const scope = await Effect.runPromise(Scope.make());
  const connection = await Effect.runPromise(
    driver
      .acquire({ instanceId, projectRoot: root, mode: "code" })
      .pipe(Effect.provideService(Scope.Scope, scope)),
  );
  await Effect.runPromise(
    connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
  );
  expect(registry.activeSessionCount(instanceId)).toBe(1);
  expect(registry.observedState(instanceId)?.processState).toBe("running");
  expect(registry.attentionReason()).toBeUndefined();

  const probeDuringSession = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
  expect(probeDuringSession.processState).toBe("running");
  expect(registry.observedState(instanceId)?.processState).toBe("running");
  expect(registry.attentionReason()).toBeUndefined();

  await Effect.runPromise(connection.stop(sessionId));
  expect(registry.activeSessionCount(instanceId)).toBe(0);
  expect(registry.observedState(instanceId)?.processState).toBe("stopped");
  expect(registry.attentionReason()).toBeUndefined();

  // Start another session whose cleanup waits, then crash the subprocess mid-session.
  await Effect.runPromise(
    connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
  );
  expect(registry.observedState(instanceId)?.processState).toBe("running");
  holdClose = true;
  try {
    const sessionExit = currentExit;
    sessionExit?.reject(new Error("crashed"));
    await vi.waitFor(() => {
      expect(registry.observedState(instanceId)?.processState).toBe("stopped");
    });
    expect(registry.activeSessionCount(instanceId)).toBe(1);
    expect(registry.attentionReason()).toBe("provider-stopped");
  } finally {
    holdClose = false;
    releaseClose?.();
  }
  await vi.waitFor(() => {
    expect(registry.activeSessionCount(instanceId)).toBe(0);
  });
  expect(registry.attentionReason()).toBeUndefined();
  await Effect.runPromise(Scope.close(scope, Exit.void));
});

it("restores running process state for surviving healthy Pi sessions once a crashed session finishes closing, and keeps provider-stopped while another session is still crashed", async () => {
  const registry = new ProviderRuntimeRegistry();
  const exitsBySession = new Map<string, ReturnType<typeof deferredExit>>();
  const holdCloseBySession = new Set<string>();
  const releaseCloseBySession = new Map<string, () => void>();
  const clientsByRpc = new WeakMap<PiRpcConnection["rpc"], PiClientPort>();
  const probeClient = new FakeClient();
  const processPort: PiProcessPort = {
    start: (input) => {
      const exit = deferredExit();
      const rpc = {} as PiRpcConnection["rpc"];
      const baseClient = new FakeClient();
      const sessionClient: PiClientPort = {
        request: async (type, fields) => {
          if (type === "get_state") {
            return {
              type: "response",
              command: type,
              success: true,
              data: {
                sessionId: input.sessionId ?? sessionId,
                sessionFile: `/managed/sessions/${input.sessionId ?? "probe"}.jsonl`,
              },
            };
          }
          return baseClient.request(type, fields);
        },
        respondToUi: (id, response) => baseClient.respondToUi(id, response),
        onEvent: (listener) => baseClient.onEvent(listener),
      };
      clientsByRpc.set(rpc, sessionClient);
      if (input.sessionId !== undefined) {
        exitsBySession.set(input.sessionId, exit);
      }
      return Effect.acquireRelease(
        Effect.succeed({
          version: "0.85.1",
          pid: 705,
          root: input.root,
          rpc,
          exited: exit.exited,
        }),
        () =>
          input.sessionId !== undefined && holdCloseBySession.has(input.sessionId)
            ? Effect.promise(
                () =>
                  new Promise<void>((resolveClose) => {
                    if (input.sessionId !== undefined) {
                      releaseCloseBySession.set(input.sessionId, resolveClose);
                    }
                  }),
              )
            : Effect.void,
      );
    },
  };
  const driver = makePiDriver({
    instanceId,
    binaryPath: "/opt/homebrew/bin/pi",
    piHome: "/managed/pi",
    process: processPort,
    runtimeRegistry: registry,
    runtimeLifecycle: createProviderRuntimeLifecyclePort(registry),
    clientFactory: (connection) => clientsByRpc.get(connection.rpc) ?? probeClient,
    clock: () => "2026-07-18T06:00:00.000Z",
    correlationId: () => "80000000-0000-4000-8000-000000000705",
  });

  await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
  expect(registry.observedState(instanceId)?.processState).toBe("stopped");
  expect(registry.attentionReason()).toBeUndefined();

  const sessionA = decodeProviderSessionId("80000000-0000-4000-8000-000000000711");
  const sessionB = decodeProviderSessionId("80000000-0000-4000-8000-000000000712");
  const sessionC = decodeProviderSessionId("80000000-0000-4000-8000-000000000713");

  const scopeA = await Effect.runPromise(Scope.make());
  const scopeB = await Effect.runPromise(Scope.make());
  try {
    const connectionA = await Effect.runPromise(
      driver
        .acquire({ instanceId, projectRoot: root, mode: "code" })
        .pipe(Effect.provideService(Scope.Scope, scopeA)),
    );
    const connectionB = await Effect.runPromise(
      driver
        .acquire({ instanceId, projectRoot: root, mode: "code" })
        .pipe(Effect.provideService(Scope.Scope, scopeB)),
    );

    await Effect.runPromise(
      connectionA.start({ sessionId: sessionA, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(
      connectionB.start({ sessionId: sessionB, modelId, executionPolicy: "approval-gated" }),
    );
    expect(registry.activeSessionCount(instanceId)).toBe(2);
    expect(registry.observedState(instanceId)?.processState).toBe("running");
    expect(registry.attentionReason()).toBeUndefined();

    // Crash sessionA while its cleanup waits and sessionB remains healthy.
    holdCloseBySession.add(sessionA);
    exitsBySession.get(sessionA)?.reject(new Error("crashed"));
    await vi.waitFor(() => {
      expect(registry.observedState(instanceId)?.processState).toBe("stopped");
    });
    expect(registry.activeSessionCount(instanceId)).toBe(2);
    expect(registry.attentionReason()).toBe("provider-stopped");

    // Routine probe while crashed sessionA is still closing keeps provider-stopped.
    const probeDuringCrash = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(probeDuringCrash.processState).toBe("stopped");
    expect(registry.attentionReason()).toBe("provider-stopped");

    // Finish closing sessionA: surviving healthy sessionB restores running.
    holdCloseBySession.delete(sessionA);
    releaseCloseBySession.get(sessionA)?.();
    await vi.waitFor(() => {
      expect(registry.activeSessionCount(instanceId)).toBe(1);
    });
    expect(registry.observedState(instanceId)?.processState).toBe("running");
    expect(registry.attentionReason()).toBeUndefined();

    const probeAfterRecovery = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(probeAfterRecovery.processState).toBe("running");
    expect(registry.attentionReason()).toBeUndefined();

    // Start sessionC and crash both sessionB and sessionC.
    await Effect.runPromise(
      connectionA.start({ sessionId: sessionC, modelId, executionPolicy: "approval-gated" }),
    );
    expect(registry.activeSessionCount(instanceId)).toBe(2);
    expect(registry.observedState(instanceId)?.processState).toBe("running");

    holdCloseBySession.add(sessionB);
    holdCloseBySession.add(sessionC);
    exitsBySession.get(sessionB)?.reject(new Error("crashed"));
    exitsBySession.get(sessionC)?.reject(new Error("crashed"));
    await vi.waitFor(() => {
      expect(registry.observedState(instanceId)?.processState).toBe("stopped");
    });
    expect(registry.attentionReason()).toBe("provider-stopped");

    // Closing sessionB keeps provider-stopped while sessionC is still crashed.
    holdCloseBySession.delete(sessionB);
    releaseCloseBySession.get(sessionB)?.();
    await vi.waitFor(() => {
      expect(registry.activeSessionCount(instanceId)).toBe(1);
    });
    expect(registry.observedState(instanceId)?.processState).toBe("stopped");
    expect(registry.attentionReason()).toBe("provider-stopped");

    // Closing sessionC clears attention once no active sessions remain.
    holdCloseBySession.delete(sessionC);
    releaseCloseBySession.get(sessionC)?.();
    await vi.waitFor(() => {
      expect(registry.activeSessionCount(instanceId)).toBe(0);
    });
    expect(registry.observedState(instanceId)?.processState).toBe("stopped");
    expect(registry.attentionReason()).toBeUndefined();
  } finally {
    for (const release of releaseCloseBySession.values()) release();
    await Effect.runPromise(Scope.close(scopeA, Exit.void));
    await Effect.runPromise(Scope.close(scopeB, Exit.void));
  }
});

describe("Pi background compaction", () => {
  const forkSummary = "## Goal\nKeep going.";

  /**
   * A Pi 1.6.0 session whose first reply reached 70% of Pi's own compaction
   * point (200,000 less Pi's default reserve of 16,384). A second process
   * that forks the session and compacts it writes the fork as Pi does, its
   * last entry the compaction.
   */
  async function crossing(options: {
    readonly backgroundCompaction: boolean;
    readonly refuse?: boolean;
  }) {
    const piHome = mkdtempSync(join(tmpdir(), "octant-pi-background-"));
    mkdirSync(join(piHome, "sessions"));
    const history = [
      { type: "message", id: "e1", parentId: null },
      { type: "message", id: "e2", parentId: "e1" },
      { type: "message", id: "e3", parentId: "e2" },
    ];
    // The thread's own session, which the preparation only reads.
    const ownSession = join(piHome, "sessions", `2026-12-15T05-00-00-000Z_${sessionId}.jsonl`);
    writeFileSync(
      ownSession,
      `${[{ type: "session", version: 3, id: String(sessionId), cwd: root }, ...history]
        .map((entry) => JSON.stringify(entry))
        .join("\n")}\n`,
    );
    const pi = fixture("1.6.0", new ProviderRuntimeRegistry(), piHome);
    pi.client.compactReply = () => {
      const launch = pi.starts.at(-1);
      if (typeof launch?.forkSessionId === "string") {
        const forkId = String(launch.sessionId);
        writeFileSync(
          join(piHome, "sessions", `2026-12-15T06-00-00-000Z_${forkId}.jsonl`),
          `${[
            { type: "session", version: 3, id: forkId, cwd: root, parentSession: ownSession },
            ...history,
            // What Pi 1.6.0 appends to a fork as it starts and takes its model.
            { type: "thinking_level_change", id: "f1", parentId: "e3", thinkingLevel: "off" },
            { type: "model_change", id: "f2", parentId: "f1" },
            {
              type: "compaction",
              id: "c1",
              parentId: "f2",
              summary: forkSummary,
              firstKeptEntryId: "e2",
              tokensBefore: 130_000,
            },
          ]
            .map((entry) => JSON.stringify(entry))
            .join("\n")}\n`,
        );
        return {
          summary: forkSummary,
          firstKeptEntryId: "e2",
          tokensBefore: 130_000,
          details: { readFiles: ["a.ts"], modifiedFiles: [] },
          usage: { input: 1_000, output: 200, cacheRead: 0, cacheWrite: 0 },
        };
      }
      return undefined;
    };
    await Effect.runPromise(Effect.scoped(pi.driver.probe({ instanceId })));
    const reserved: number[] = [];
    const settled: ProviderBackgroundSummarySpent[] = [];
    const spend = {
      reserve: (upperBoundTokens: number) => {
        reserved.push(upperBoundTokens);
        return options.refuse === true
          ? ({ status: "refused" } as const)
          : ({
              status: "reserved",
              settle: (spent: ProviderBackgroundSummarySpent) => {
                settled.push(spent);
              },
            } as const);
      },
    };
    const scope = Effect.runSync(Scope.make());
    const connection = await Effect.runPromise(
      pi.driver.acquire({ instanceId, projectRoot: root, mode: "code" }).pipe(Scope.provide(scope)),
    );
    await Effect.runPromise(
      connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
        backgroundCompaction: options.backgroundCompaction,
        backgroundSummarySpend: spend,
      }),
    );
    const launches = pi.starts.length;
    let cursor: ProviderResumeCursor | undefined;
    // Each turn after the first resumes the settled session, as a turn runner does.
    const turn = async (compactsAfterReply = false) => {
      if (cursor !== undefined) {
        await Effect.runPromise(connection.stop(sessionId));
        await Effect.runPromise(
          connection.resume({
            sessionId,
            resumeCursor: cursor,
            executionPolicy: "approval-gated",
            backgroundCompaction: options.backgroundCompaction,
            backgroundSummarySpend: spend,
          }),
        );
      }
      const collected = terminal(Stream.unwrap(connection.subscribe));
      await Effect.runPromise(
        connection.send({ sessionId, prompt: "go on", attachments: [], tools: [] }),
      );
      pi.client.emit({
        type: "message_end",
        message: {
          role: "assistant",
          usage: { input: 128_000, output: 600, cacheRead: 0, cacheWrite: 0 },
        },
      });
      if (compactsAfterReply)
        pi.client.emit({
          type: "compaction_end",
          reason: "threshold",
          result: { summary: forkSummary, firstKeptEntryId: "e2", tokensBefore: 180_000 },
        });
      pi.client.emit({ type: "agent_settled" });
      const completed = (await collected).find((event) => event.kind === "completed");
      if (completed?.kind !== "completed" || completed.resumeCursor === undefined)
        throw new Error("the turn did not complete with a cursor");
      cursor = completed.resumeCursor;
    };
    /** The launches after the probe: the thread's own first, then any preparation. */
    const started = () => pi.starts.slice(launches - 1);
    const askForSummary = (id: string) => {
      pi.client.emit({
        type: "extension_ui_request",
        id,
        method: "input",
        title: "Octant prepared compaction",
        placeholder: "",
      });
      return pi.client.responses.find((response) => response.id === id)?.response;
    };
    const close = async () => {
      await Effect.runPromise(connection.stop(sessionId));
      await Effect.runPromise(Scope.close(scope, Exit.void));
    };
    return { ...pi, piHome, ownSession, reserved, settled, turn, started, askForSummary, close };
  }

  function bridgeCheck() {
    return new Function(`${PREPARED_COMPACTION_CHECK}\nreturn preparedCompaction;`)() as (
      raw: unknown,
      branch: ReadonlyArray<Record<string, unknown>>,
    ) => Record<string, unknown> | undefined;
  }

  it("hands Pi a prepared summary at its own compaction point, and falls back when the branch changed", async () => {
    const pi = await crossing({ backgroundCompaction: true });
    expect(pi.started()[0]).toMatchObject({ backgroundCompaction: true });
    await pi.turn();
    // Settled with the usage the fork reported, which the host journals under
    // the thread: cache reads and writes are part of the input.
    await vi.waitFor(() =>
      expect(pi.settled).toEqual([
        {
          status: "reported",
          modelId,
          usage: {
            inputTokens: 1_000,
            outputTokens: 200,
            cacheReadInputTokens: 0,
            cacheWriteInputTokens: 0,
          },
        },
      ]),
    );
    // One summary call, reserved before it ran: the reply's context plus Pi's reserve.
    expect(pi.reserved).toEqual([128_600 + 16_384]);
    expect(pi.started()).toHaveLength(2);
    expect(pi.started()[1]).toMatchObject({
      forkSessionId: String(sessionId),
      executionPolicy: "approval-gated",
      mode: "code",
    });
    expect(String(pi.started()[1]?.sessionId)).toMatch(/^octant-prepare-/u);
    expect(pi.started()[1]).not.toHaveProperty("backgroundCompaction");
    // The fork Pi wrote is gone; the thread's own session was never touched.
    expect(readdirSync(join(pi.piHome, "sessions"))).toEqual([basename(pi.ownSession)]);
    expect(readFileSync(pi.ownSession, "utf8").trim().split("\n")).toHaveLength(4);

    // A later turn passes Pi's compaction point; the bridge asks once.
    const answer = pi.askForSummary("ui-1");
    const handoff = answer?.value;
    if (typeof handoff !== "string") throw new Error("no prepared summary was handed over");
    expect(JSON.parse(handoff)).toEqual({
      summary: forkSummary,
      firstKeptEntryId: "e2",
      leafId: "e3",
      details: { readFiles: ["a.ts"], modifiedFiles: [] },
      usage: { input: 1_000, output: 200, cacheRead: 0, cacheWrite: 0 },
    });
    // Handed over once: a second ask in the same crossing gets nothing.
    expect(pi.askForSummary("ui-2")).toEqual({ cancelled: true });

    // The bridge hands it to Pi only while the summarized part is unchanged.
    const check = bridgeCheck();
    const path = [
      { type: "message", id: "e1" },
      { type: "message", id: "e2" },
      { type: "message", id: "e3" },
    ];
    expect(check(handoff, [...path, { type: "message", id: "e4" }])).toEqual({
      summary: forkSummary,
      firstKeptEntryId: "e2",
      details: { readFiles: ["a.ts"], modifiedFiles: [] },
      usage: { input: 1_000, output: 200, cacheRead: 0, cacheWrite: 0 },
    });
    // Rewound past the leaf, compacted since, or an earlier message edited:
    // Pi compacts as it would have.
    expect(check(handoff, path.slice(0, 2))).toBeUndefined();
    expect(check(handoff, [...path, { type: "compaction", id: "c9" }])).toBeUndefined();
    expect(
      check(handoff, [...path, { type: "context_edit", id: "x1", targetId: "e1" }]),
    ).toBeUndefined();
    expect(check("not json", path)).toBeUndefined();

    // Pi's compaction ends the crossing. The turn it compacted in prepares
    // nothing, since its last reply's context is gone; the next crossing may.
    await pi.turn(true);
    expect(pi.reserved).toHaveLength(1);
    await pi.turn();
    await vi.waitFor(() => expect(pi.settled).toHaveLength(2));
    await pi.close();
  });

  it("prepares nothing while background compaction is off", async () => {
    const pi = await crossing({ backgroundCompaction: false });
    expect(pi.started()[0]).not.toHaveProperty("backgroundCompaction");
    await pi.turn();
    await pi.turn();
    expect(pi.reserved).toEqual([]);
    expect(pi.started()).toHaveLength(1);
    expect(pi.client.request).not.toHaveBeenCalledWith(
      "compact",
      expect.anything(),
      expect.anything(),
    );
    expect(pi.askForSummary("ui-1")).toEqual({ cancelled: true });
    await pi.close();
  });

  it("reserves the preparation against the spend ceiling and prepares nothing when it refuses", async () => {
    const pi = await crossing({ backgroundCompaction: true, refuse: true });
    await pi.turn();
    expect(pi.reserved).toEqual([128_600 + 16_384]);
    // Once per crossing: a refused crossing does not ask again.
    await pi.turn();
    expect(pi.reserved).toHaveLength(1);
    expect(pi.started()).toHaveLength(1);
    expect(pi.settled).toEqual([]);
    expect(pi.askForSummary("ui-1")).toEqual({ cancelled: true });
    await pi.close();
  });

  it("claims background compaction only for the Pi release whose hook Octant read", async () => {
    const probed = async (version: string) => {
      const { driver } = fixture(version);
      return (await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })))).capabilities
        .backgroundCompaction;
    };
    expect(await probed("1.6.0")).toBe("supported");
    expect(await probed("1.6.1")).toBe("unsupported");
    expect(await probed("1.5.2")).toBe("unsupported");
    expect(piPreparesCompaction("1.6.0", true)).toBe(false);
  });
});
