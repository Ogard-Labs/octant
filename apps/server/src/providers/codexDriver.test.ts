import type { ThreadRoute } from "@octant/contracts/thread-route";
import { fileAnswer, questionTool } from "./managedQuestion.test-support";
import { BROWSER_TOOL_DEFINITION } from "../browser/browserToolDefinition";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeProviderSessionId,
  type ProviderExecutionPolicy,
  type ProviderFailure,
  type ProviderRuntimeEvent,
  type ProviderToolDefinition,
} from "@octant/contracts";
import {
  decodeSandboxPolicySelection,
  type SandboxPolicySelection,
} from "@octant/contracts/sandbox-policy";
import { Cause, Effect, Exit, Fiber, Scope, Stream } from "effect";
import {
  PROVIDER_CONTEXT_RESTATED,
  renderProviderContextSections,
  renderProviderTurnPrompt,
} from "@octant/provider-sdk/thread-conformance";
import { runApprovalAnswerConformance } from "@octant/provider-sdk/conformance";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  codexAppServerArgs,
  codexRunsNativeSandbox,
  makeCodexProcessLive,
  type CodexAppServerConnection,
  type CodexProcessPort,
  type CodexLaunchAuthority,
} from "./codexProcess";
import { CodexRpcClientFailure } from "./codexRpcClient";
import { SECRET_QUESTION_REFUSAL } from "./secretQuestion";
import { decodeCodexServerMessage, type CodexServerMessage } from "./codexProtocol";
import type {
  CodexAccountReadResult,
  CodexConfigReadResult,
  CodexRateLimitsReadResult,
  CodexSkillsListResult,
  CodexThreadResult,
  RateLimitSnapshot,
} from "./codexProtocol";
import {
  judgeShieldCallByRules,
  shieldCallFromProviderRequest,
} from "@octant/domain/shield-judge-policy";
import { approvalRequestText } from "./approvalRequestText";
import {
  approvalRequestIsProjectConfined,
  codexExecutionSettings,
  codexReviewRequest,
  codexStrictProjectConfigRefusal,
  CODEX_OCTANT_PROFILE,
  withHeldTurnInput,
  codexTurnExecutionSettings,
  makeCodexClient,
  makeCodexDriver,
  type CodexClientPort,
  type CodexDriverOptions,
  type CodexPermissionProfile,
  type CodexThreadResumeInput,
  type CodexThreadStartInput,
  type CodexTurnStartInput,
} from "./codexDriver";
import { appToolHostLines } from "./appToolHostLines";
import {
  WINDOWS_STRICT_CODEX_SANDBOX_SETUP_REFUSAL,
  WINDOWS_STRICT_CODEX_SANDBOX_UNSUPPORTED_REFUSAL,
} from "./codexWindowsStrictSandbox";
import { ProviderRuntimeRegistry } from "./providerRuntimeRegistry";

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000061");
const otherInstanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000062");
const sessionId = decodeProviderSessionId("90000000-0000-4000-8000-000000000061");
const secondSessionId = decodeProviderSessionId("90000000-0000-4000-8000-000000000062");
const projectRoot = "/tmp/octant-codex-project";
const fakeCliPath = fileURLToPath(new URL("./fixtures/fakeCodexCli.ts", import.meta.url));
const processDirectories: string[] = [];

function processFixture(
  mode: string,
  version = "0.144.4",
): { readonly binaryPath: string; readonly root: string } {
  const root = mkdtempSync(join(tmpdir(), "octant-codex-driver-"));
  processDirectories.push(root);
  const binaryPath = join(root, "codex-fixture");
  writeFileSync(
    binaryPath,
    `#!/bin/sh\nFAKE_CODEX_MODE='${mode}' FAKE_CODEX_VERSION='${version}' FAKE_CODEX_ROOT='${root}' exec '${fakeCliPath}' "$@"\n`,
  );
  chmodSync(binaryPath, 0o755);
  return { binaryPath, root };
}

function processRecords(root: string): readonly Record<string, unknown>[] {
  try {
    return readFileSync(join(root, "records.jsonl"), "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  } catch {
    return [];
  }
}

function processPids(root: string): number[] {
  return processRecords(root)
    .filter((record) => record.kind === "pid")
    .map((record) => Number(record.pid));
}

function processIsRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
  // A signal probe also reaches a zombie. The fixture's descendant is
  // reparented to PID 1 when the runtime exits, and a container init was seen
  // reaping it about 1.5 seconds later, past the tests' one-second waits,
  // though it had already exited.
  if (process.platform !== "linux") return true;
  try {
    const processStat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const state = processStat
      .slice(processStat.lastIndexOf(")") + 1)
      .trim()
      .split(/\s+/)[0];
    return state !== "Z" && state !== "X";
  } catch {
    return false;
  }
}

const account = { account: { type: "chatgpt" as const }, requiresOpenaiAuth: true };
const model = (id = "gpt-5.4", inputModalities: ReadonlyArray<"text" | "image"> = ["text"]) => ({
  id,
  model: id,
  displayName: "GPT 5.4",
  hidden: false,
  supportedReasoningEfforts: [
    { reasoningEffort: "low", description: "Fast" },
    { reasoningEffort: "high", description: "Deep" },
  ],
  defaultReasoningEffort: "high",
  inputModalities,
  serviceTiers: [{ id: "fast", name: "Fast", description: "Fast tier" }],
  defaultServiceTier: "fast",
  isDefault: true,
});

interface Fixture {
  readonly calls: Array<{ readonly method: string; readonly input?: unknown }>;
  readonly client: CodexClientPort;
  readonly closeCount: () => number;
  readonly emit: (message: CodexServerMessage) => void;
  readonly exit: () => void;
  readonly listenerCount: () => number;
  readonly options: (overrides?: Partial<CodexDriverOptions>) => CodexDriverOptions;
  readonly startCount: () => number;
  readonly authorities: () => ReadonlyArray<CodexLaunchAuthority>;
  readonly environments: () => ReadonlyArray<NodeJS.ProcessEnv | undefined>;
}

function fixture(
  input: {
    readonly account?: CodexAccountReadResult;
    readonly rateLimitsByLimitId?: Readonly<Record<string, RateLimitSnapshot>>;
    readonly rateLimitsRead?: () => Promise<CodexRateLimitsReadResult>;
    readonly rateLimits?: RateLimitSnapshot;
    readonly ordinaryUsageAllowed?: boolean | null;
    readonly modelPages?: ReadonlyArray<{
      readonly data: ReadonlyArray<ReturnType<typeof model>>;
      readonly nextCursor: string | null;
    }>;
    readonly configRead?: () => Promise<CodexConfigReadResult>;
    readonly skillsList?: (
      input: Parameters<CodexClientPort["skillsList"]>[0],
    ) => Promise<CodexSkillsListResult>;
    readonly threadResume?: (input: CodexThreadResumeInput) => Promise<CodexThreadResult>;
    readonly threadStart?: (input: CodexThreadStartInput) => Promise<CodexThreadResult>;
    readonly respondApproval?: (input: unknown) => Promise<void>;
    readonly respondTool?: (input: unknown) => Promise<void>;
    readonly turnStart?: () => Promise<{
      readonly turn: { readonly id: string; readonly status: "inProgress" };
    }>;
    readonly version?: string;
    readonly serverSignIns?: CodexAppServerConnection["protectedSignIns"];
    readonly threadCompactStart?: (input: { readonly threadId: string }) => Promise<void>;
    readonly threadInjectItems?: (input: unknown) => Promise<void>;
    readonly threadFork?: NonNullable<CodexClientPort["threadFork"]>;
    readonly pluginInstalled?: NonNullable<CodexClientPort["pluginInstalled"]>;
    /** What `windowsSandbox/readiness` answers; `unsupported` leaves the method out. */
    readonly windowsSandboxReadiness?: string;
  } = {},
): Fixture {
  const calls: Array<{ method: string; input?: unknown }> = [];
  const listeners = new Set<(message: CodexServerMessage) => void>();
  let starts = 0;
  let closes = 0;
  let resolveExit: () => void = () => undefined;
  const pages = input.modelPages ?? [{ data: [model()], nextCursor: null }];
  const { threadFork, pluginInstalled } = input;
  let page = 0;
  const client: CodexClientPort = {
    accountRead: async () => {
      calls.push({ method: "account/read" });
      return input.account ?? account;
    },
    ...(input.windowsSandboxReadiness === "unsupported"
      ? {}
      : {
          windowsSandboxReadiness: async () => {
            calls.push({ method: "windowsSandbox/readiness" });
            return { status: input.windowsSandboxReadiness ?? "ready" };
          },
        }),
    rateLimitsRead: async () => {
      calls.push({ method: "account/rateLimits/read" });
      if (input.rateLimitsRead !== undefined) return input.rateLimitsRead();
      return {
        rateLimits: input.rateLimits ?? { rateLimitReachedType: null },
        ...(input.ordinaryUsageAllowed === undefined
          ? {}
          : { ordinaryUsageAllowed: input.ordinaryUsageAllowed }),
        ...(input.rateLimitsByLimitId === undefined
          ? {}
          : { rateLimitsByLimitId: input.rateLimitsByLimitId }),
      };
    },
    modelList: async (cursor) => {
      calls.push({ method: "model/list", input: cursor });
      return pages[Math.min(page++, pages.length - 1)]!;
    },
    configRead: async (value) => {
      calls.push({ method: "config/read", input: value });
      return input.configRead === undefined ? { config: {} } : input.configRead();
    },
    skillsList: async (value) => {
      calls.push({ method: "skills/list", input: value });
      return input.skillsList === undefined
        ? { data: [{ skills: [], errors: [] }] }
        : input.skillsList(value);
    },
    threadStart: async (value) => {
      calls.push({ method: "thread/start", input: value });
      if (input.threadStart !== undefined) return input.threadStart(value);
      return {
        thread: { id: `thread-${calls.filter((call) => call.method === "thread/start").length}` },
        model: value.model,
        modelProvider: "openai",
        serviceTier: null,
        cwd: value.cwd,
      };
    },
    threadResume: async (value) => {
      calls.push({ method: "thread/resume", input: value });
      if (input.threadResume !== undefined) return input.threadResume(value);
      if (value.threadId === "missing") throw new Error("private provider detail");
      return {
        thread: { id: value.threadId },
        model: "gpt-5.4",
        modelProvider: "openai",
        serviceTier: null,
        cwd: value.threadId === "wrong-root" ? "/tmp/another-project" : projectRoot,
      };
    },
    turnStart: async (value) => {
      calls.push({ method: "turn/start", input: value });
      return input.turnStart?.() ?? { turn: { id: "turn-1", status: "inProgress" } };
    },
    turnSteer: async (value) => {
      calls.push({ method: "turn/steer", input: value });
      return { turnId: value.expectedTurnId };
    },
    turnInterrupt: async (value) => {
      calls.push({ method: "turn/interrupt", input: value });
    },
    threadCompactStart: async (value) => {
      calls.push({ method: "thread/compact/start", input: value });
      await input.threadCompactStart?.(value);
    },
    threadInjectItems: async (value) => {
      calls.push({ method: "thread/inject_items", input: value });
      await input.threadInjectItems?.(value);
    },
    reviewStart: async (value) => {
      calls.push({ method: "review/start", input: value });
      return { turn: { id: "review-turn", status: "inProgress" }, reviewThreadId: value.threadId };
    },
    respondApproval: async (value) => {
      calls.push({ method: "approval/respond", input: value });
      await input.respondApproval?.(value);
    },
    respondTool: async (value) => {
      calls.push({ method: "tool/respond", input: value });
      await input.respondTool?.(value);
    },
    ...(threadFork === undefined
      ? {}
      : {
          threadFork: async (value: Parameters<typeof threadFork>[0]) => {
            calls.push({ method: "thread/fork", input: value });
            return threadFork(value);
          },
        }),
    ...(pluginInstalled === undefined
      ? {}
      : {
          pluginInstalled: async (value: Parameters<typeof pluginInstalled>[0]) => {
            calls.push({ method: "plugin/installed", input: value });
            return pluginInstalled(value);
          },
        }),
    subscribe: (listener) => {
      calls.push({ method: "subscribe" });
      listeners.add(listener);
      return () => {
        calls.push({ method: "unsubscribe" });
        listeners.delete(listener);
      };
    },
  };
  const authorities: CodexLaunchAuthority[] = [];
  const environments: Array<NodeJS.ProcessEnv | undefined> = [];
  const processPort: CodexProcessPort = {
    start: ({ authority, environment }) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          starts += 1;
          authorities.push(authority);
          environments.push(environment);
          const exited = new Promise<void>((resolve) => {
            resolveExit = resolve;
          });
          return {
            version: input.version ?? "0.144.4",
            pid: starts,
            rpc: {} as CodexAppServerConnection["rpc"],
            exited,
            ...(input.serverSignIns === undefined ? {} : { protectedSignIns: input.serverSignIns }),
          };
        }),
        () => Effect.sync(() => void (closes += 1)),
      ),
  };
  return {
    calls,
    client,
    closeCount: () => closes,
    emit: (message) => listeners.forEach((listener) => listener(message)),
    exit: () => resolveExit(),
    listenerCount: () => listeners.size,
    startCount: () => starts,
    authorities: () => authorities,
    environments: () => environments,
    options: (overrides = {}) => ({
      instanceId,
      binaryPath: "/usr/local/bin/codex",
      process: processPort,
      runtimeRegistry: new ProviderRuntimeRegistry(),
      clientFactory: () => client,
      clock: () => "2026-07-15T10:00:00.000Z",
      correlationId: () => "10000000-0000-4000-8000-000000000001",
      requestId: () => "request-1",
      taskId: () => "task-1",
      toolCallId: () => "tool-1",
      jitter: () => 0,
      sleep: async () => undefined,
      // A CODEX_HOME that names nothing: the provider credential probe must
      // never read the developer's real config.toml inside a test.
      environment: { CODEX_HOME: "/nonexistent-octant-test-home" },
      ...overrides,
    }),
  };
}

async function acquireConnection(
  driver: ReturnType<typeof makeCodexDriver>,
  mode?: ThreadRoute,
  extraFolders?: ReadonlyArray<string>,
  root = projectRoot,
) {
  const scope = await Effect.runPromise(Scope.make());
  const connection = await Effect.runPromise(
    driver
      .acquire({
        instanceId,
        projectRoot: root,
        ...(mode === undefined ? {} : { mode }),
        ...(extraFolders === undefined ? {} : { extraFolders }),
      })
      .pipe(Effect.provideService(Scope.Scope, scope)),
  );
  return { connection, close: () => Effect.runPromise(Scope.close(scope, Exit.void)) };
}

async function startSession(
  connection: Awaited<ReturnType<typeof acquireConnection>>["connection"],
  id = sessionId,
  executionPolicy: ProviderExecutionPolicy = "approval-gated",
) {
  return Effect.runPromise(
    connection.start({ sessionId: id, modelId: "gpt-5.4" as never, executionPolicy }),
  );
}

function notification(
  method: Extract<CodexServerMessage, { kind: "notification" }>["method"],
  params: unknown,
): CodexServerMessage {
  return { kind: "notification", method, params } as CodexServerMessage;
}

function commandApproval(
  input: {
    readonly id?: number | string;
    readonly threadId?: string;
    readonly turnId?: string;
    readonly itemId?: string;
    readonly network?: boolean;
    readonly cwd?: string | null;
  } = {},
): CodexServerMessage {
  return {
    kind: "request",
    id: input.id ?? "provider-command-request",
    method: "item/commandExecution/requestApproval",
    params: {
      threadId: input.threadId ?? "thread-1",
      turnId: input.turnId ?? "turn-1",
      itemId: input.itemId ?? "provider-command-item",
      startedAtMs: 10,
      environmentId: null,
      reason: "private command reason must-not-cross",
      command: "curl private.example/secret",
      cwd: input.cwd === undefined ? projectRoot : input.cwd,
      ...(input.network
        ? { networkApprovalContext: { host: "private.example", protocol: "https" as const } }
        : {}),
    },
  };
}

function fileApproval(
  input: {
    readonly id?: number | string;
    readonly threadId?: string;
    readonly turnId?: string;
    readonly itemId?: string;
    readonly grantRoot?: string | null;
  } = {},
): CodexServerMessage {
  return {
    kind: "request",
    id: input.id ?? "provider-file-request",
    method: "item/fileChange/requestApproval",
    params: {
      threadId: input.threadId ?? "thread-1",
      turnId: input.turnId ?? "turn-1",
      itemId: input.itemId ?? "provider-file-item",
      startedAtMs: 10,
      reason: "private file reason must-not-cross",
      grantRoot: input.grantRoot ?? null,
    },
  };
}

/** The item Codex starts before it asks about a change; the request names no file itself. */
function fileChangeStarted(
  input: {
    readonly threadId?: string;
    readonly turnId?: string;
    readonly itemId?: string;
    readonly files?: ReadonlyArray<string>;
    readonly movedTo?: string;
  } = {},
): CodexServerMessage {
  return notification("item/started", {
    threadId: input.threadId ?? "thread-1",
    turnId: input.turnId ?? "turn-1",
    item: {
      type: "fileChange",
      id: input.itemId ?? "provider-file-item",
      status: "inProgress",
      changes: (input.files ?? [`${projectRoot}/src/app.ts`]).map((path) => ({
        path,
        kind: { type: "update", move_path: input.movedTo ?? null },
        diff: "+private file content must-not-cross",
      })),
    },
    startedAtMs: 9,
  });
}

function permissionsApproval(
  input: {
    readonly id?: number | string;
    readonly threadId?: string;
    readonly turnId?: string;
    readonly itemId?: string;
    readonly cwd?: string;
    readonly permissions?: Extract<
      CodexServerMessage,
      { readonly kind: "request"; readonly method: "item/permissions/requestApproval" }
    >["params"]["permissions"];
  } = {},
): CodexServerMessage {
  return {
    kind: "request",
    id: input.id ?? "provider-permissions-request",
    method: "item/permissions/requestApproval",
    params: {
      threadId: input.threadId ?? "thread-1",
      turnId: input.turnId ?? "turn-1",
      itemId: input.itemId ?? "provider-permissions-item",
      environmentId: null,
      startedAtMs: 10,
      cwd: input.cwd ?? projectRoot,
      reason: "private permission reason must-not-cross",
      permissions: input.permissions ?? {
        network: { enabled: true },
        fileSystem: null,
      },
    },
  };
}

function dynamicToolCall(
  input: {
    readonly id?: number | string;
    readonly threadId?: string;
    readonly turnId?: string;
    readonly callId?: string;
    readonly tool?: string;
    readonly arguments?: unknown;
  } = {},
): CodexServerMessage {
  return {
    kind: "request",
    id: input.id ?? "provider-tool-request",
    method: "item/tool/call",
    params: {
      threadId: input.threadId ?? "thread-1",
      turnId: input.turnId ?? "turn-1",
      callId: input.callId ?? "call-1",
      namespace: null,
      tool: input.tool ?? "octant_browser",
      arguments: input.arguments ?? { operation: "screenshot" },
    },
  };
}

async function takeEvents(
  connection: Awaited<ReturnType<typeof acquireConnection>>["connection"],
  count: number,
): Promise<ReadonlyArray<ProviderRuntimeEvent>> {
  return Effect.runPromise(
    Stream.runCollect(Stream.unwrap(connection.subscribe).pipe(Stream.take(count))),
  ).then((chunk) => [...chunk]);
}

/** The next approval the session raises, past the events of the item it is about. */
async function raisedApproval(
  connection: Awaited<ReturnType<typeof acquireConnection>>["connection"],
): Promise<Extract<ProviderRuntimeEvent, { readonly kind: "approval-request" }>> {
  const [raised] = await Effect.runPromise(
    Stream.runCollect(
      Stream.unwrap(connection.subscribe).pipe(
        Stream.filter((event) => event.kind === "approval-request"),
        Stream.take(1),
      ),
    ),
  );
  return raised as Extract<ProviderRuntimeEvent, { readonly kind: "approval-request" }>;
}

afterEach(() => {
  vi.useRealTimers();
});

afterAll(() => {
  for (const root of processDirectories.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("Codex driver probe and runtime lifecycle", () => {
  it("refreshes account limits through a non-generating app-server read", async () => {
    const f = fixture({
      rateLimits: {
        limitId: "codex",
        limitName: "Codex",
        primary: {
          usedPercent: 42,
          windowDurationMins: 300,
          resetsAt: 1_800_000_000,
        },
        secondary: {
          usedPercent: 91,
          windowDurationMins: 10_080,
          resetsAt: 1_800_060_000,
        },
        rateLimitReachedType: null,
      },
    });
    const driver = makeCodexDriver(f.options({ idleLeaseMs: 0 }));
    const facts = driver.contextFacts;
    expect(facts).toBeDefined();
    if (facts === undefined) return;
    const limits = await Effect.runPromise(
      Effect.scoped(facts.observeServiceLimits({ instanceId })),
    );
    expect(limits).toMatchObject({
      providerInstanceId: instanceId,
      scope: "account",
      source: "runtime-reported",
      confidence: "high",
      requests: { status: "unavailable" },
      tokens: { status: "unavailable" },
      quota: "available",
      rateLimitWindows: [
        { window: "codex:primary_5h", status: "allowed", utilization: 0.42 },
        { window: "codex:secondary_7d", status: "warning", utilization: 0.91 },
      ],
    });
    expect(f.calls.map((call) => call.method)).toEqual(["account/rateLimits/read"]);
  });

  it("keeps multiple Codex limit IDs as distinct account windows", async () => {
    const f = fixture({
      rateLimits: { rateLimitReachedType: null },
      rateLimitsByLimitId: {
        codex: {
          limitId: "codex",
          primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: 1_800_000_000 },
          rateLimitReachedType: null,
        },
        "codex-mini": {
          limitId: "codex-mini",
          primary: { usedPercent: 80, windowDurationMins: 60, resetsAt: 1_800_060_000 },
          rateLimitReachedType: null,
        },
      },
    });
    const facts = makeCodexDriver(f.options({ idleLeaseMs: 0 })).contextFacts;
    if (facts === undefined) throw new Error("Expected Codex context facts.");
    const limits = await Effect.runPromise(
      Effect.scoped(facts.observeServiceLimits({ instanceId })),
    );
    expect(limits.rateLimitWindows).toMatchObject([
      { window: "codex:primary_5h", utilization: 0.1 },
      { window: "codex-mini:primary_1h", utilization: 0.8 },
    ]);
  });

  it("uses the slot and duration as the identity for a legacy unnamed window", async () => {
    const f = fixture({
      rateLimits: {
        primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1_800_000_000 },
        rateLimitReachedType: null,
      },
    });
    const facts = makeCodexDriver(f.options({ idleLeaseMs: 0 })).contextFacts;
    if (facts === undefined) throw new Error("Expected Codex context facts.");
    const limits = await Effect.runPromise(
      Effect.scoped(facts.observeServiceLimits({ instanceId })),
    );
    expect(limits.rateLimitWindows).toMatchObject([
      { window: "primary_5h", status: "allowed", utilization: 0.42 },
    ]);
  });

  it("leaves account capacity unknown when the sanctioned read fails", async () => {
    const f = fixture({
      rateLimitsRead: async () => {
        throw new CodexRpcClientFailure("timeout", "synthetic timeout");
      },
    });
    const facts = makeCodexDriver(f.options({ idleLeaseMs: 0 })).contextFacts;
    if (facts === undefined) throw new Error("Expected Codex context facts.");
    const exit = await Effect.runPromise(
      Effect.scoped(Effect.exit(facts.observeServiceLimits({ instanceId }))),
    );
    expect(String(exit)).toContain("unavailable");
    expect(f.calls.map((call) => call.method)).toEqual(["account/rateLimits/read"]);
  });

  it("does not fabricate capacity from malformed account windows", async () => {
    const f = fixture({
      rateLimits: {
        primary: { usedPercent: 101, windowDurationMins: 300, resetsAt: 1_800_000_000 },
        rateLimitReachedType: null,
      },
    });
    const facts = makeCodexDriver(f.options({ idleLeaseMs: 0 })).contextFacts;
    if (facts === undefined) throw new Error("Expected Codex context facts.");
    const limits = await Effect.runPromise(
      Effect.scoped(facts.observeServiceLimits({ instanceId })),
    );
    expect(limits.quota).toBe("unknown");
    expect(limits.confidence).toBe("unknown");
    expect(limits.rateLimitWindows).toBeUndefined();
  });

  it("uses the account permission flag when Codex supplies no window buckets", async () => {
    const f = fixture({
      ordinaryUsageAllowed: false,
      rateLimits: { rateLimitReachedType: null },
    });
    const facts = makeCodexDriver(f.options({ idleLeaseMs: 0 })).contextFacts;
    if (facts === undefined) throw new Error("Expected Codex context facts.");
    const limits = await Effect.runPromise(
      Effect.scoped(facts.observeServiceLimits({ instanceId })),
    );
    expect(limits).toMatchObject({
      quota: "exhausted",
      confidence: "high",
      requests: { status: "unavailable" },
      tokens: { status: "unavailable" },
    });
  });

  it("retains an explicit account exhaustion state without inventing window buckets", async () => {
    const f = fixture({
      rateLimits: { rateLimitReachedType: "rate_limit_reached" },
    });
    const facts = makeCodexDriver(f.options({ idleLeaseMs: 0 })).contextFacts;
    if (facts === undefined) throw new Error("Expected Codex context facts.");
    const limits = await Effect.runPromise(
      Effect.scoped(facts.observeServiceLimits({ instanceId })),
    );
    expect(limits).toMatchObject({ quota: "exhausted", confidence: "unknown" });
    expect(limits.rateLimitWindows).toBeUndefined();
  });

  it("returns probe-derived model evidence when the runtime registry has context bounds", async () => {
    const f = fixture();
    const registry = new ProviderRuntimeRegistry();
    const driver = makeCodexDriver(f.options({ runtimeRegistry: registry }));
    const probe = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    const model = probe.models[0];
    if (model === undefined) throw new Error("Expected a Codex model probe result.");
    registry.setObservedState({
      ...probe,
      models: [{ ...model, contextLimit: 128_000 }],
    });
    const facts = driver.contextFacts;
    if (facts === undefined) throw new Error("Expected Codex context facts.");
    await expect(
      Effect.runPromise(Effect.scoped(facts.observeModelLimits({ instanceId }))),
    ).resolves.toMatchObject([
      { providerInstanceId: instanceId, modelId: model.id, contextWindow: 128_000 },
    ]);
  });

  it("cancels an in-flight account read and closes its runtime lease", async () => {
    const f = fixture({
      rateLimitsRead: () => new Promise<CodexRateLimitsReadResult>(() => undefined),
    });
    const facts = makeCodexDriver(f.options({ idleLeaseMs: 0 })).contextFacts;
    if (facts === undefined) throw new Error("Expected Codex context facts.");
    const controller = new AbortController();
    const running = Effect.runPromise(Effect.scoped(facts.observeServiceLimits({ instanceId })), {
      signal: controller.signal,
    });
    await vi.waitFor(() =>
      expect(f.calls.map((call) => call.method)).toContain("account/rateLimits/read"),
    );
    controller.abort();
    await expect(running).rejects.toBeDefined();
    await vi.waitFor(() => expect(f.closeCount()).toBe(1));
    expect(f.calls.map((call) => call.method)).toEqual(["account/rateLimits/read"]);
  });

  it("carries the app-server pid as runtime metadata for ownership receipts", async () => {
    const receiptDirectory = mkdtempSync(join(tmpdir(), "octant-codex-receipts-"));
    try {
      const f = fixture();
      const registry = new ProviderRuntimeRegistry({
        receiptDirectory,
        processIdentity: async () => `sha256:${"a".repeat(64)}`,
      });
      const acquired = await acquireConnection(
        makeCodexDriver(f.options({ runtimeRegistry: registry })),
      );
      await startSession(acquired.connection);
      expect(await readdir(receiptDirectory)).toHaveLength(1);
      await acquired.close();
      await registry.closeAll();
      expect(await readdir(receiptDirectory)).toHaveLength(0);
    } finally {
      await rm(receiptDirectory, { recursive: true, force: true });
    }
  });

  it("rejects mismatched instances and non-normalized Project roots", async () => {
    const f = fixture();
    const driver = makeCodexDriver(f.options());
    const mismatch = await Effect.runPromise(
      Effect.scoped(Effect.exit(driver.probe({ instanceId: otherInstanceId }))),
    );
    const relative = await Effect.runPromise(
      Effect.scoped(Effect.exit(driver.acquire({ instanceId, projectRoot: "relative" }))),
    );
    const nonNormalized = await Effect.runPromise(
      Effect.scoped(Effect.exit(driver.acquire({ instanceId, projectRoot: "/tmp/project/.." }))),
    );
    expect(String(mismatch)).toContain("invalid-configuration");
    expect(String(relative)).toContain("absolute normalized");
    expect(String(nonNormalized)).toContain("absolute normalized");
  });

  it("uses only read-only account/model probe calls and normalizes model options", async () => {
    const f = fixture();
    const probe = await Effect.runPromise(
      Effect.scoped(makeCodexDriver(f.options()).probe({ instanceId })),
    );
    expect(f.calls.map(({ method }) => method)).toEqual([
      "account/read",
      "model/list",
      // The account's own skills, for the composer's @ menu.
      "skills/list",
    ]);
    expect(probe).toMatchObject({
      readiness: "ready",
      detectedVersion: "0.144.4",
      capabilities: {
        streaming: "supported",
        resume: "supported",
        userQuestions: "supported",
        nativeChildAgents: "unsupported",
        harnessAutoReview: "supported",
        // A rewind continues Codex's own `thread/fork` copy cut at the last
        // kept turn's anchor from 0.143.0 onward.
        sessionRollback: "supported",
      },
      models: [
        {
          id: "gpt-5.4",
          reasoning: "supported",
          // The fixture reports a text-only modality list, which is an
          // observed fact rather than a fallback.
          imageInput: "unsupported",
          options: [
            { id: "reasoning", values: ["low", "high"] },
            { id: "service-tier", values: ["fast"] },
          ],
        },
      ],
    });
  });

  it("bounds model pagination and reports authentication honestly", async () => {
    const unauthenticated = fixture({
      account: { account: null, requiresOpenaiAuth: true },
      modelPages: [{ data: [], nextCursor: null }],
    });
    const unauthenticatedProbe = await Effect.runPromise(
      Effect.scoped(makeCodexDriver(unauthenticated.options()).probe({ instanceId })),
    );
    expect(unauthenticatedProbe.readiness).toBe("unauthenticated");

    const optional = fixture({ account: { account: null, requiresOpenaiAuth: false } });
    const optionalProbe = await Effect.runPromise(
      Effect.scoped(makeCodexDriver(optional.options()).probe({ instanceId })),
    );
    expect(optionalProbe.readiness).toBe("ready");
    // Ready without an OpenAI login is not a subscription sign-in.
    expect(optionalProbe.accountAuthentication).toBe("none");

    // A provider that authenticates outside the OpenAI login answers
    // requiresOpenaiAuth: false whether or not it holds a credential, so the
    // probe names the variable the config's env_key needs and refuses ready
    // while the runtime's allowlist does not carry it.
    const codexHome = mkdtempSync(join(tmpdir(), "octant-codex-home-"));
    writeFileSync(
      join(codexHome, "config.toml"),
      'model_provider = "vendor"\n\n[model_providers.vendor]\nname = "Vendor"\nbase_url = "http://127.0.0.1:9/v1"\nenv_key = "VENDOR_API_KEY"\n',
    );
    try {
      const missing = fixture({
        account: {
          account: { type: "apiKey" as const },
          requiresOpenaiAuth: false,
        },
      });
      const missingProbe = await Effect.runPromise(
        Effect.scoped(
          makeCodexDriver(missing.options({ environment: { CODEX_HOME: codexHome } })).probe({
            instanceId,
          }),
        ),
      );
      expect(missingProbe.readiness).toBe("unauthenticated");
      expect(missingProbe.message).toContain("VENDOR_API_KEY");

      // A custom env_key is never allowlisted, so it stays unauthenticated
      // even exported: admitting it would let a config exfiltrate a host
      // secret to its own base_url.
      const exported = fixture({
        account: {
          account: { type: "apiKey" as const },
          requiresOpenaiAuth: false,
        },
      });
      const exportedProbe = await Effect.runPromise(
        Effect.scoped(
          makeCodexDriver(
            exported.options({
              environment: { CODEX_HOME: codexHome, VENDOR_API_KEY: "sk-test" },
            }),
          ).probe({ instanceId }),
        ),
      );
      expect(exportedProbe.readiness).toBe("unauthenticated");
    } finally {
      rmSync(codexHome, { recursive: true, force: true });
    }

    const pages = Array.from({ length: 11 }, (_, index) => ({
      data: [model(`model-${index}`)],
      nextCursor: `cursor-${index}`,
    }));
    const bounded = fixture({ modelPages: pages });
    const exit = await Effect.runPromise(
      Effect.scoped(Effect.exit(makeCodexDriver(bounded.options()).probe({ instanceId }))),
    );
    expect(String(exit)).toContain("protocol");
    expect(bounded.calls.filter(({ method }) => method === "model/list")).toHaveLength(10);
  });

  it("refuses a Strict session a Bedrock sign-in that reaches the AWS profile or shared config, and admits it outside Strict", async () => {
    const bedrock = (usesCodexManagedCredentials = false) => ({
      account: { type: "amazonBedrock" as const, usesCodexManagedCredentials },
      requiresOpenaiAuth: false,
    });
    const effectiveConfig = (aws?: Readonly<Record<string, unknown>>, auth?: unknown) => ({
      config: {
        model_provider: "amazon-bedrock",
        model_providers: {
          "amazon-bedrock": {
            ...(aws === undefined ? {} : { aws }),
            ...(auth === undefined ? {} : { auth }),
          },
        },
      },
    });
    // Starts one session and reports how it ended: started, or the refusal.
    const start = async (
      input: Parameters<typeof fixture>[0],
      environment: NodeJS.ProcessEnv,
      strict?: false,
    ): Promise<
      | { readonly outcome: "started" }
      | { readonly outcome: "refused"; readonly failure: ProviderFailure }
    > => {
      const f = fixture(input);
      const scope = await Effect.runPromise(Scope.make());
      const started = await Effect.runPromise(
        Effect.result(
          makeCodexDriver(f.options({ environment }))
            .acquire({ instanceId, projectRoot })
            .pipe(
              Effect.flatMap((connection) =>
                connection.start({
                  sessionId,
                  modelId: "gpt-5.4" as never,
                  executionPolicy: "approval-gated",
                  ...(strict === false ? { strict } : {}),
                }),
              ),
              Effect.provideService(Scope.Scope, scope),
            ),
        ),
      );
      await Effect.runPromise(Scope.close(scope, Exit.void));
      if (started._tag === "Success") return { outcome: "started" };
      expect(f.calls.some(({ method }) => method === "thread/start")).toBe(false);
      return { outcome: "refused", failure: started.failure };
    };
    const refusal = (result: Awaited<ReturnType<typeof start>>): ProviderFailure | undefined =>
      result.outcome === "refused" ? result.failure : undefined;
    const bearer = { AWS_BEARER_TOKEN_BEDROCK: "bedrock-token", AWS_REGION: "us-east-1" };

    // With no Codex-managed key and no bearer token, Codex falls through to
    // the AWS SDK's default chain, which reads `~/.aws` through `HOME` whether
    // or not a profile variable names it.
    for (const environment of [
      { AWS_PROFILE: "work", AWS_REGION: "us-east-1" },
      { AWS_SHARED_CREDENTIALS_FILE: "/Users/test/.aws/credentials" },
      { HOME: "/Users/test" },
      { AWS_ACCESS_KEY_ID: "AKIAEXAMPLE", AWS_SECRET_ACCESS_KEY: "secret-sentinel" },
      { AWS_BEARER_TOKEN_BEDROCK: " " },
    ]) {
      const refused = refusal(
        await start({ account: bedrock(), configRead: async () => effectiveConfig() }, environment),
      );
      expect(refused?.category, JSON.stringify(environment)).toBe("incompatible");
      expect(refused?.message).toContain("AWS_BEARER_TOKEN_BEDROCK");
      expect(refused?.message).toContain("Turn Strict off");
      expect(refused?.message).not.toContain("secret-sentinel");
    }

    // A profile or a credential export in the config outranks the bearer
    // token in Codex's own order, so exporting the token does not help.
    const profile = refusal(
      await start(
        { account: bedrock(), configRead: async () => effectiveConfig({ profile: "work" }) },
        bearer,
      ),
    );
    expect(profile?.message).toContain("aws.profile");
    const credentialExport = refusal(
      await start(
        {
          account: bedrock(),
          configRead: async () =>
            effectiveConfig({ credential_export: { command: "aws", args: ["configure"] } }),
        },
        bearer,
      ),
    );
    expect(credentialExport?.message).toContain("aws.credential_export");

    // What the person configured for this account alone still works.
    expect(
      await start({ account: bedrock(), configRead: async () => effectiveConfig() }, bearer),
    ).toEqual({ outcome: "started" });
    expect(
      await start({ account: bedrock(true), configRead: async () => effectiveConfig() }, {}),
    ).toEqual({ outcome: "started" });
    expect(
      await start(
        {
          account: bedrock(),
          configRead: async () =>
            effectiveConfig({ region: "us-east-1" }, { command: "bedrock-token" }),
        },
        {},
      ),
    ).toEqual({ outcome: "started" });

    // Outside Strict Codex signs in as it does on its own: an AWS profile,
    // exported keys and a credential export all start.
    expect(
      await start(
        { account: bedrock(), configRead: async () => effectiveConfig({ profile: "work" }) },
        { AWS_PROFILE: "work" },
        false,
      ),
    ).toEqual({ outcome: "started" });
    expect(
      await start(
        { account: bedrock(), configRead: async () => effectiveConfig() },
        { AWS_ACCESS_KEY_ID: "AKIAEXAMPLE", AWS_SECRET_ACCESS_KEY: "secret-sentinel" },
        false,
      ),
    ).toEqual({ outcome: "started" });

    // A runtime older than the Bedrock account report is recognised from its
    // config and held to the same rule under Strict.
    const codexHome = mkdtempSync(join(tmpdir(), "octant-codex-home-"));
    try {
      writeFileSync(join(codexHome, "config.toml"), 'model_provider = "amazon-bedrock"\n');
      const older = {
        account: { account: { type: "apiKey" as const }, requiresOpenaiAuth: false },
      };
      expect((await start(older, { CODEX_HOME: codexHome, AWS_PROFILE: "work" })).outcome).toBe(
        "refused",
      );
      expect((await start(older, { CODEX_HOME: codexHome, ...bearer })).outcome).toBe("started");
    } finally {
      rmSync(codexHome, { recursive: true, force: true });
    }

    // The account itself stays ready: only a Strict session is refused.
    const probed = await Effect.runPromise(
      Effect.scoped(
        makeCodexDriver(
          fixture({
            account: bedrock(),
            configRead: async () => effectiveConfig({ profile: "work" }),
          }).options({
            environment: { AWS_PROFILE: "work" },
          }),
        ).probe({ instanceId }),
      ),
    );
    expect(probed.readiness).toBe("ready");
  });

  it("a Strict Codex session launches with its fixed list plus the names the person let through, relaunching when they change, and one outside Strict never reads the list", async () => {
    const f = fixture();
    const driver = makeCodexDriver(
      f.options({
        environment: { PATH: "/usr/bin" },
        strictEnvironment: (credentialPassThrough) => ({
          PATH: "/usr/bin",
          LET_THROUGH: credentialPassThrough.join(","),
        }),
        openEnvironment: () => ({ PATH: "/usr/bin", OPEN: "1" }),
      }),
    );
    const open = (
      id: typeof sessionId,
      launch: { readonly strict?: false; readonly credentialPassThrough: ReadonlyArray<string> },
    ) =>
      Effect.runPromise(
        Effect.scoped(
          driver.acquire({ instanceId, projectRoot }).pipe(
            Effect.flatMap((connection) =>
              connection.start({
                sessionId: id,
                modelId: "gpt-5.4" as never,
                executionPolicy: "approval-gated",
                ...(launch.strict === false ? { strict: false } : {}),
                ownChannels: {
                  telemetry: false,
                  selfUpdate: false,
                  credentialPassThrough: launch.credentialPassThrough,
                },
              }),
            ),
          ),
        ),
      );
    await open(sessionId, { credentialPassThrough: ["NPM_TOKEN", "GH_TOKEN"] });
    // The same list in another order is the same launch: the process is reused.
    await open(secondSessionId, { credentialPassThrough: ["GH_TOKEN", "NPM_TOKEN"] });
    expect(f.environments()).toEqual([{ PATH: "/usr/bin", LET_THROUGH: "GH_TOKEN,NPM_TOKEN" }]);
    // A changed list is a new Strict process.
    await open(sessionId, { credentialPassThrough: ["GH_TOKEN"] });
    expect(f.environments()).toHaveLength(2);
    expect(f.environments()[1]).toEqual({ PATH: "/usr/bin", LET_THROUGH: "GH_TOKEN" });
    // Outside Strict the list is neither read nor a reason to relaunch.
    await open(sessionId, { strict: false, credentialPassThrough: ["GH_TOKEN"] });
    await open(secondSessionId, { strict: false, credentialPassThrough: [] });
    expect(f.environments().slice(2)).toEqual([{ PATH: "/usr/bin", OPEN: "1" }]);
  });

  it("leaves Codex's analytics to the person's configuration only outside Strict with their telemetry switch on, and starts a new process when the switch changes", async () => {
    const f = fixture();
    const driver = makeCodexDriver(f.options());
    const open = (
      id: typeof sessionId,
      launch: { readonly strict?: false; readonly telemetry: boolean },
    ) =>
      Effect.runPromise(
        Effect.scoped(
          driver.acquire({ instanceId, projectRoot }).pipe(
            Effect.flatMap((connection) =>
              connection.start({
                sessionId: id,
                modelId: "gpt-5.4" as never,
                executionPolicy: "approval-gated",
                ...(launch.strict === false ? { strict: false } : {}),
                ownChannels: { telemetry: launch.telemetry, selfUpdate: false },
              }),
            ),
          ),
        ),
      );
    // The arguments the process port builds for a lease's authority.
    const args = (index: number) => {
      const authority = f.authorities()[index];
      if (authority?.kind !== "thread") throw new Error("expected a thread lease");
      return codexAppServerArgs(
        "0.164.0",
        authority.ownTelemetry === true ? { ownTelemetry: true } : {},
      );
    };
    const override = "analytics.enabled=false";
    await open(sessionId, { strict: false, telemetry: true });
    // The same choice is the same launch: the idle process is reused.
    await open(secondSessionId, { strict: false, telemetry: true });
    expect(f.authorities()).toHaveLength(1);
    expect(args(0)).not.toContain(override);
    // The switch turned off is a new process, with the override back.
    await open(sessionId, { strict: false, telemetry: false });
    expect(f.authorities()).toHaveLength(2);
    expect(args(1)).toContain(override);
    // Strict closes the channel whatever the person chose.
    await open(sessionId, { telemetry: true });
    expect(f.authorities()).toHaveLength(3);
    expect(f.authorities()[2]).not.toHaveProperty("ownTelemetry");
    expect(args(2)).toContain(override);
    await open(secondSessionId, { telemetry: false });
    expect(f.authorities()).toHaveLength(3);
  });

  it("keeps Codex's analytics off in a thread that uses Octant's sandbox, whatever the person's telemetry switch says", async () => {
    const f = fixture();
    const driver = makeCodexDriver(f.options());
    const open = (thread: {
      readonly fullAccessSandbox?: true;
      readonly sandboxPolicy?: SandboxPolicySelection;
    }) =>
      Effect.runPromise(
        Effect.scoped(
          driver
            .acquire({
              instanceId,
              projectRoot,
              ...(thread.sandboxPolicy === undefined
                ? {}
                : { sandboxPolicy: thread.sandboxPolicy }),
            })
            .pipe(
              Effect.flatMap((connection) =>
                connection.start({
                  sessionId,
                  modelId: "gpt-5.4" as never,
                  executionPolicy: "full-access",
                  strict: false,
                  ...(thread.fullAccessSandbox === true ? { fullAccessSandbox: true } : {}),
                  ownChannels: { telemetry: true, selfUpdate: false },
                }),
              ),
            ),
        ),
      );
    await open({});
    expect(f.authorities().at(-1)).toMatchObject({ kind: "thread", ownTelemetry: true });
    // The sandbox a Full access thread kept.
    await open({ fullAccessSandbox: true });
    expect(f.authorities()).toHaveLength(2);
    expect(f.authorities().at(-1)).toMatchObject({ kind: "thread", fullAccessSandbox: true });
    expect(f.authorities().at(-1)).not.toHaveProperty("ownTelemetry");
    // A sandbox chosen with its own folders and network, saved without Strict.
    await open({
      sandboxPolicy: decodeSandboxPolicySelection({
        policy: {
          schemaVersion: 1,
          revision: 1,
          filesystem: { readOnlyRoots: [], readWriteRoots: [], protectedPaths: [] },
          network: "deny",
          credentials: "existing-policy",
          hostServices: "existing-policy",
        },
        context: {
          root: projectRoot,
          hostId: "host",
          projectId: "20000000-0000-4000-8000-000000000001",
          checkoutId: "checkout",
          sessionId: "epoch:session",
          provider: "codex",
        },
      }),
    });
    expect(f.authorities()).toHaveLength(3);
    expect(f.authorities().at(-1)).toHaveProperty("sandboxPolicy");
    expect(f.authorities().at(-1)).not.toHaveProperty("ownTelemetry");
  });

  it("shares one process per root and posture, separates postures and instances, and idles for 30 seconds", async () => {
    vi.useFakeTimers();
    const registry = new ProviderRuntimeRegistry();
    const f = fixture();
    const driver = makeCodexDriver(f.options({ runtimeRegistry: registry }));
    const first = await Effect.runPromise(Scope.make());
    const second = await Effect.runPromise(Scope.make());
    const third = await Effect.runPromise(Scope.make());
    const open = (scope: Scope.Closeable, policy: ProviderExecutionPolicy, id: typeof sessionId) =>
      Effect.runPromise(
        driver.acquire({ instanceId, projectRoot }).pipe(
          Effect.flatMap((connection) =>
            connection.start({
              sessionId: id,
              modelId: "gpt-5.4" as never,
              executionPolicy: policy,
            }),
          ),
          Effect.provideService(Scope.Scope, scope),
        ),
      );
    await Promise.all([
      open(first, "approval-gated", sessionId),
      open(second, "approval-gated", secondSessionId),
    ]);
    // Acquiring a connection leases nothing; the first session names the posture.
    expect(f.startCount()).toBe(1);
    await open(third, "plan", sessionId);
    expect(f.startCount()).toBe(2);
    expect(f.authorities()).toEqual([
      { kind: "thread", root: projectRoot, mode: "code", executionPolicy: "approval-gated" },
      { kind: "thread", root: projectRoot, mode: "code", executionPolicy: "plan" },
    ]);
    await Promise.all(
      [first, second, third].map((scope) => Effect.runPromise(Scope.close(scope, Exit.void))),
    );
    await vi.advanceTimersByTimeAsync(29_999);
    expect(f.closeCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.closeCount()).toBe(2);

    const other = fixture();
    await Effect.runPromise(
      Effect.scoped(
        makeCodexDriver(other.options({ instanceId: otherInstanceId, runtimeRegistry: registry }))
          .acquire({ instanceId: otherInstanceId, projectRoot })
          .pipe(
            Effect.flatMap((connection) =>
              connection.start({
                sessionId,
                modelId: "gpt-5.4" as never,
                executionPolicy: "approval-gated",
              }),
            ),
          ),
      ),
    );
    expect(other.startCount()).toBe(1);
  });

  it("never lets a Strict session reuse a process started outside Strict at the same level", async () => {
    const registry = new ProviderRuntimeRegistry();
    const f = fixture();
    const driver = makeCodexDriver(f.options({ runtimeRegistry: registry }));
    const scopes: Scope.Closeable[] = [];
    const open = async (id: typeof sessionId, strict: boolean | undefined) => {
      const scope = await Effect.runPromise(Scope.make());
      scopes.push(scope);
      await Effect.runPromise(
        driver.acquire({ instanceId, projectRoot }).pipe(
          Effect.flatMap((connection) =>
            connection.start({
              sessionId: id,
              modelId: "gpt-5.4" as never,
              executionPolicy: "approval-gated",
              ...(strict === undefined ? {} : { strict }),
            }),
          ),
          Effect.provideService(Scope.Scope, scope),
        ),
      );
    };
    await open(sessionId, false);
    await open(secondSessionId, undefined);
    expect(f.startCount()).toBe(2);
    expect(f.authorities()).toEqual([
      {
        kind: "thread",
        root: projectRoot,
        mode: "code",
        executionPolicy: "approval-gated",
        strict: false,
      },
      { kind: "thread", root: projectRoot, mode: "code", executionPolicy: "approval-gated" },
    ]);
    await Promise.all(scopes.map((scope) => Effect.runPromise(Scope.close(scope, Exit.void))));
  });

  it("reads the account and models through a process that carries no thread", async () => {
    const f = fixture();
    await Effect.runPromise(Effect.scoped(makeCodexDriver(f.options()).probe({ instanceId })));
    expect(f.authorities()).toEqual([{ kind: "catalog" }]);
  });

  it.each(["approval-gated", "auto-accept-edits", "plan"] as const)(
    "restates the selected %s boundary with Strict off on every turn",
    async (executionPolicy) => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()));
      try {
        await Effect.runPromise(
          acquired.connection.start({
            sessionId,
            modelId: "gpt-5.4" as never,
            executionPolicy,
            strict: false,
          }),
        );
        expect(f.authorities().at(-1)).toMatchObject({
          kind: "thread",
          strict: false,
          executionPolicy,
        });
        expect(f.calls.find((call) => call.method === "thread/start")?.input).toMatchObject({
          sandbox: executionPolicy === "plan" ? "read-only" : "workspace-write",
        });
        await Effect.runPromise(
          acquired.connection.send({ sessionId, prompt: "Inspect", attachments: [], tools: [] }),
        );
        expect(f.calls.find((call) => call.method === "turn/start")?.input).toMatchObject({
          sandboxPolicy: {
            type:
              executionPolicy === "plan"
                ? process.platform === "win32"
                  ? "readOnly"
                  : "externalSandbox"
                : "workspaceWrite",
          },
          approvalPolicy:
            executionPolicy === "plan"
              ? "never"
              : executionPolicy === "auto-accept-edits"
                ? "on-request"
                : "untrusted",
        });
      } finally {
        await acquired.close();
      }
    },
  );

  it("refuses to change the posture of a connection's confined process", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    try {
      await startSession(acquired.connection, sessionId, "plan");
      const widened = await Effect.runPromise(
        Effect.result(
          acquired.connection.start({
            sessionId: secondSessionId,
            modelId: "gpt-5.4" as never,
            executionPolicy: "approval-gated",
          }),
        ),
      );
      expect(widened._tag).toBe("Failure");
      if (widened._tag === "Failure") expect(widened.failure.category).toBe("unauthorized");
      expect(f.startCount()).toBe(1);
    } finally {
      await acquired.close();
    }
  });
});

describe("Codex thread and turn lifecycle", () => {
  it("steers only the currently active turn and leaves the session and authority unchanged", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    try {
      await startSession(acquired.connection);
      const steer = () =>
        Effect.runPromise(
          acquired.connection.steer?.({ sessionId, message: "Check only the changed files" }) ??
            Effect.succeed("unsupported"),
        );
      expect(await steer()).toBe("unsupported");
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "Review", attachments: [], tools: [] }),
      );
      expect(await steer()).toBe("steered");
      expect(f.calls.at(-1)).toEqual({
        method: "turn/steer",
        input: {
          threadId: "thread-1",
          expectedTurnId: "turn-1",
          input: [{ type: "text", text: "Check only the changed files", text_elements: [] }],
        },
      });
      expect(f.calls.filter((call) => call.method === "turn/start")).toHaveLength(1);
      expect(f.calls.filter((call) => call.method === "thread/start")).toHaveLength(1);
    } finally {
      await acquired.close();
    }
  });

  it("rejects a started thread outside the exact normalized Project root without retaining state", async () => {
    const f = fixture({
      threadStart: async (value) => ({
        thread: { id: "thread-wrong-root" },
        model: value.model,
        modelProvider: "openai",
        serviceTier: null,
        cwd: "/private/provider/root",
      }),
    });
    const registry = new ProviderRuntimeRegistry();
    const acquired = await acquireConnection(
      makeCodexDriver(f.options({ runtimeRegistry: registry })),
    );
    const exit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "approval-gated",
        }),
      ),
    );
    expect(String(exit)).toContain("unauthorized");
    expect(String(exit)).not.toContain("/private/provider/root");
    expect(f.listenerCount()).toBe(0);
    expect(registry.activeSessionCount(instanceId)).toBe(0);
    const sendExit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.send({
          sessionId,
          prompt: "must not exist",
          attachments: [],
          tools: [],
        }),
      ),
    );
    expect(String(sendExit)).toContain("not active");
    await acquired.close();
  });

  it("removes the shared listener when thread/start fails before session registration", async () => {
    const f = fixture({
      threadStart: async () => {
        throw new Error("private thread/start failure");
      },
    });
    const registry = new ProviderRuntimeRegistry();
    const acquired = await acquireConnection(
      makeCodexDriver(f.options({ runtimeRegistry: registry })),
    );
    const exit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "approval-gated",
        }),
      ),
    );
    expect(String(exit)).toContain("provider-failed");
    expect(String(exit)).not.toContain("private thread/start failure");
    expect(f.listenerCount()).toBe(0);
    expect(registry.activeSessionCount(instanceId)).toBe(0);
    await acquired.close();
  });

  it("forwards only declared reasoning and service tier selections to thread/start", async () => {
    const f = fixture();
    const registry = new ProviderRuntimeRegistry();
    const driver = makeCodexDriver(f.options({ runtimeRegistry: registry }));
    // A fresh server with no Settings check behind it: the probe Chat runs
    // before the turn is what publishes the catalog the driver validates
    // option values against. Nothing else installs an observed state here.
    await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    const acquired = await acquireConnection(driver);
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        modelOptionValues: { reasoning: "low", "service-tier": "fast", effort: "high" },
      }),
    );
    // "medium" is not a reasoning level this model advertised; "slow" is not
    // one of its tiers. Neither may reach Codex.
    await Effect.runPromise(
      acquired.connection.start({
        sessionId: secondSessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        modelOptionValues: { reasoning: "medium", "service-tier": "slow" },
      }),
    );
    const starts = f.calls.filter(({ method }) => method === "thread/start");
    expect(starts[0]?.input).toEqual({
      cwd: projectRoot,
      model: "gpt-5.4",
      approvalPolicy: "untrusted",
      sandbox: "read-only",
      approvalsReviewer: "user",
      serviceTier: "fast",
      config: {
        model_reasoning_effort: "low",
        web_search: "disabled",
        skills: { config: [] },
        projects: { [projectRoot]: { trust_level: "trusted" } },
      },
    });
    expect(starts[1]?.input).toEqual({
      cwd: projectRoot,
      model: "gpt-5.4",
      approvalPolicy: "untrusted",
      sandbox: "read-only",
      approvalsReviewer: "user",
      config: {
        web_search: "disabled",
        skills: { config: [] },
        projects: { [projectRoot]: { trust_level: "trusted" } },
      },
    });
    await acquired.close();
  });

  it("runs a resumed thread's turns on the model it was switched to, with that model's reasoning", async () => {
    const f = fixture({
      modelPages: [
        { data: [model(), { ...model("gpt-5.5"), isDefault: false }], nextCursor: null },
      ],
    });
    const registry = new ProviderRuntimeRegistry();
    const driver = makeCodexDriver(f.options({ runtimeRegistry: registry }));
    await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    const acquired = await acquireConnection(driver);
    // The fake records the thread as gpt-5.4; the thread now asks for gpt-5.5.
    await Effect.runPromise(
      acquired.connection.resume({
        sessionId,
        resumeCursor: { driverKind: "codex", value: "thread-existing" },
        executionPolicy: "approval-gated",
        modelId: "gpt-5.5" as never,
        modelOptionValues: { reasoning: "low" },
      }),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
    );
    expect(f.calls.find(({ method }) => method === "turn/start")?.input).toMatchObject({
      model: "gpt-5.5",
      effort: "low",
    });
    await acquired.close();
  });

  it("leaves the model to Codex when a resumed thread keeps the model it recorded", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await Effect.runPromise(
      acquired.connection.resume({
        sessionId,
        resumeCursor: { driverKind: "codex", value: "thread-existing" },
        executionPolicy: "approval-gated",
        modelId: "gpt-5.4" as never,
      }),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
    );
    const turn = f.calls.find(({ method }) => method === "turn/start");
    expect(turn?.input).not.toHaveProperty("model");
    expect(turn?.input).not.toHaveProperty("effort");
    await acquired.close();
  });

  it("fails a start that declares option values instead of dropping them without a catalog", async () => {
    const f = fixture();
    const registry = new ProviderRuntimeRegistry();
    const acquired = await acquireConnection(
      makeCodexDriver(f.options({ runtimeRegistry: registry })),
    );
    const exit = await Effect.runPromiseExit(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        modelOptionValues: { reasoning: "low" },
      }),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain("invalid-configuration");
    expect(f.calls.filter(({ method }) => method === "thread/start")).toHaveLength(0);
    await acquired.close();
  });

  it("starts a thread with root/model/policy, subscribes before a text turn, and interrupts exact IDs", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    const handle = await startSession(acquired.connection);
    expect(handle.resumeCursor).toEqual({
      driverKind: "codex",
      value: "thread-1",
      tools: [],
      toolDefinitions: [],
      binding: { instanceId, sessionId, projectRoot, mode: "code", modelId: "gpt-5.4" },
    });
    expect(f.calls.find(({ method }) => method === "thread/start")?.input).toMatchObject({
      cwd: projectRoot,
      model: "gpt-5.4",
      approvalPolicy: "untrusted",
      sandbox: "read-only",
      approvalsReviewer: "user",
    } satisfies Partial<CodexThreadStartInput>);
    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "Explain the repository.",
        attachments: [],
        tools: [],
      }),
    );
    expect(f.calls.map(({ method }) => method)).toEqual([
      "account/read",
      "subscribe",
      "skills/list",
      "thread/start",
      "turn/start",
    ]);
    expect(f.calls.at(-1)?.input).toEqual({
      threadId: "thread-1",
      input: [{ type: "text", text: "Explain the repository." }],
      approvalPolicy: "untrusted",
      sandboxPolicy: { type: "externalSandbox", networkAccess: "restricted" },
      approvalsReviewer: "user",
    });
    await Effect.runPromise(acquired.connection.interrupt(sessionId));
    expect(f.calls.at(-1)).toEqual({
      method: "turn/interrupt",
      input: { threadId: "thread-1", turnId: "turn-1" },
    });
    await acquired.close();
  });

  it("refuses a changed external or connector tool catalogue before resuming the native conversation", async () => {
    const f = fixture();
    const driver = makeCodexDriver(f.options());
    const acquired = await acquireConnection(driver);
    const connectorTool = {
      name: "ext_mcp_linear_list_issues_0123456789abcdef",
      description: "List Linear issues",
      inputSchema: { type: "object", properties: {} },
    };
    const handle = await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        tools: [BROWSER_TOOL_DEFINITION, connectorTool],
      }),
    );
    if (handle.resumeCursor === undefined) throw new Error("Expected a saved native session.");
    expect(
      driver.toolCatalogContinuation?.({
        resumeCursor: handle.resumeCursor,
        tools: [BROWSER_TOOL_DEFINITION, connectorTool],
      }),
    ).toBe("unchanged");
    expect(driver.toolCatalogContinuation?.({ resumeCursor: handle.resumeCursor, tools: [] })).toBe(
      "unchanged",
    );
    expect(
      driver.toolCatalogContinuation?.({
        resumeCursor: handle.resumeCursor,
        tools: [
          BROWSER_TOOL_DEFINITION,
          connectorTool,
          { ...connectorTool, name: "ext_mcp_linear_create_issue_fedcba9876543210" },
        ],
      }),
    ).toBe("handoff-required");
    const changed = [
      BROWSER_TOOL_DEFINITION,
      { ...connectorTool, description: "Changed connector tool contract" },
    ];
    expect(
      driver.toolCatalogContinuation?.({ resumeCursor: handle.resumeCursor, tools: changed }),
    ).toBe("handoff-required");
    // Contributed plugin tools use `octant_plugin_*` and must not inherit the
    // first-party built-in `octant_*` exemption (both when added and when changed).
    const contributedPluginTool = {
      name: "octant_plugin_10000000000040008000000000000001_code_check",
      description: "Run plugin code check",
      inputSchema: { type: "object", properties: {} },
    };
    expect(
      driver.toolCatalogContinuation?.({
        resumeCursor: handle.resumeCursor,
        tools: [BROWSER_TOOL_DEFINITION, connectorTool, contributedPluginTool],
      }),
    ).toBe("handoff-required");
    const withRecordedPlugin = {
      ...handle.resumeCursor,
      toolDefinitions: [
        ...(handle.resumeCursor.toolDefinitions ?? []),
        { name: contributedPluginTool.name, digest: "a".repeat(64) },
      ],
    };
    expect(
      driver.toolCatalogContinuation?.({
        resumeCursor: withRecordedPlugin,
        tools: [BROWSER_TOOL_DEFINITION, connectorTool, contributedPluginTool],
      }),
    ).toBe("handoff-required");
    const result = await Effect.runPromiseExit(
      acquired.connection.resume({
        sessionId,
        resumeCursor: handle.resumeCursor,
        executionPolicy: "approval-gated",
        tools: changed,
      }),
    );
    expect(Exit.isFailure(result)).toBe(true);
    const pluginResult = await Effect.runPromiseExit(
      acquired.connection.resume({
        sessionId,
        resumeCursor: handle.resumeCursor,
        executionPolicy: "approval-gated",
        tools: [BROWSER_TOOL_DEFINITION, connectorTool, contributedPluginTool],
      }),
    );
    expect(Exit.isFailure(pluginResult)).toBe(true);
    expect(f.calls.some(({ method }) => method === "thread/resume")).toBe(false);
    await acquired.close();
  });

  it("resumes a native Codex session when only Octant's built-in tools changed or grew", async () => {
    const f = fixture();
    const driver = makeCodexDriver(f.options());
    const acquired = await acquireConnection(driver);
    const handle = await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        tools: [BROWSER_TOOL_DEFINITION],
      }),
    );
    if (handle.resumeCursor === undefined) throw new Error("Expected a saved native session.");
    const updatedBuiltInTools = [
      { ...BROWSER_TOOL_DEFINITION, description: "Updated built-in browser description" },
      {
        name: "octant_pull_request",
        description: "Manage pull requests",
        inputSchema: { type: "object", properties: {} },
      },
    ];
    expect(
      driver.toolCatalogContinuation?.({
        resumeCursor: handle.resumeCursor,
        tools: updatedBuiltInTools,
      }),
    ).toBe("unchanged");
    const legacyCursor = {
      ...handle.resumeCursor,
      toolDefinitions: undefined,
    };
    expect(
      driver.toolCatalogContinuation?.({
        resumeCursor: legacyCursor,
        tools: updatedBuiltInTools,
      }),
    ).toBe("unchanged");
    expect(
      driver.toolCatalogContinuation?.({
        resumeCursor: legacyCursor,
        tools: [
          ...updatedBuiltInTools,
          {
            name: "ext_mcp_linear_list_issues_0123456789abcdef",
            description: "List issues",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      }),
    ).toBe("handoff-required");

    await Effect.runPromise(
      acquired.connection.resume({
        sessionId,
        resumeCursor: handle.resumeCursor,
        executionPolicy: "approval-gated",
        tools: updatedBuiltInTools,
      }),
    );
    expect(f.calls.some(({ method }) => method === "thread/resume")).toBe(true);

    // Rules for carried built-in tools stay; rules for built-in tools added
    // after the session started are withheld because Codex does not carry them.
    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "Carry on.",
        context: [
          { kind: "instructions", tool: "octant_browser", text: "Use octant_browser." },
          { kind: "instructions", tool: "octant_pull_request", text: "Use octant_pull_request." },
        ],
        attachments: [],
        tools: updatedBuiltInTools,
      }),
    );
    const turn = f.calls.find((call) => call.method === "turn/start")?.input as CodexTurnStartInput;
    expect(JSON.stringify(turn)).toContain("Use octant_browser.");
    expect(JSON.stringify(turn)).not.toContain("Use octant_pull_request.");
    await acquired.close();
  });

  it("returns the answer receipts, file text and image in one dynamic tool response", async () => {
    const f = fixture();
    const registry = new ProviderRuntimeRegistry();
    const driver = makeCodexDriver(f.options({ runtimeRegistry: registry }));
    registry.setObservedState(await Effect.runPromise(Effect.scoped(driver.probe({ instanceId }))));
    const acquired = await acquireConnection(driver);
    try {
      const tools = [questionTool];
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "approval-gated",
          tools,
        }),
      );
      const events = takeEvents(acquired.connection, 1);
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "Ask me.", attachments: [], tools }),
      );
      f.emit(
        notification("turn/started", {
          threadId: "thread-1",
          turn: { id: "turn-1", status: "inProgress" },
        }),
      );
      f.emit(dynamicToolCall({ tool: questionTool.name, arguments: {} }));
      const [event] = await events;
      if (event?.kind !== "tool-request") throw new Error("Expected the question tool call.");
      await Effect.runPromise(
        acquired.connection.answerTool({ sessionId, requestId: event.requestId, ...fileAnswer }),
      );
      expect(f.calls.find(({ method }) => method === "tool/respond")?.input).toEqual({
        providerRequestId: "provider-tool-request",
        result: {
          success: true,
          contentItems: [
            { type: "inputText", text: fileAnswer.resultJson },
            { type: "inputText", text: JSON.stringify(fileAnswer.questionFiles[0]) },
            { type: "inputImage", imageUrl: "data:image/png;base64,AQID" },
          ],
        },
      });
    } finally {
      await acquired.close();
    }
  });

  it("registers dynamic app tools at thread start and answers a correlated tool call", async () => {
    let emit: (message: CodexServerMessage) => void = () => undefined;
    const f = fixture({
      turnStart: async () => {
        emit(
          notification("turn/started", {
            threadId: "thread-1",
            turn: { id: "turn-1", status: "inProgress" },
          }),
        );
        emit(dynamicToolCall());
        return { turn: { id: "turn-1", status: "inProgress" } };
      },
    });
    emit = f.emit;
    const registry = new ProviderRuntimeRegistry();
    const driver = makeCodexDriver(f.options({ runtimeRegistry: registry }));
    registry.setObservedState(await Effect.runPromise(Effect.scoped(driver.probe({ instanceId }))));
    const acquired = await acquireConnection(driver);
    const tool = BROWSER_TOOL_DEFINITION;

    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        tools: [tool],
      }),
    );
    expect(f.calls.find(({ method }) => method === "thread/start")?.input).toMatchObject({
      dynamicTools: [{ type: "function", ...tool }],
    });
    // Codex lists a tool that is not deferred; a deferred one is found only by search.
    expect(JSON.stringify(f.calls.find(({ method }) => method === "thread/start"))).not.toContain(
      "deferLoading",
    );

    const eventsPromise = takeEvents(acquired.connection, 1);
    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "Inspect the page.",
        attachments: [],
        tools: [tool],
      }),
    );
    const [event] = await eventsPromise;
    expect(event).toMatchObject({
      kind: "tool-request",
      requestId: "request-1",
      toolName: "octant_browser",
      inputJson: '{"operation":"screenshot"}',
    });
    if (event === undefined || event.kind !== "tool-request") {
      throw new Error("Expected an app-tool request event.");
    }
    const signal = acquired.connection.toolRequestSignal?.({
      sessionId,
      requestId: event.requestId,
    });
    expect(signal?.aborted).toBe(false);

    await Effect.runPromise(
      acquired.connection.answerTool({
        sessionId,
        requestId: event.requestId,
        resultJson: '{"heading":"Example"}',
        isError: false,
      }),
    );
    expect(f.calls.find(({ method }) => method === "tool/respond")?.input).toEqual({
      providerRequestId: "provider-tool-request",
      result: {
        success: true,
        contentItems: [{ type: "inputText", text: '{"heading":"Example"}' }],
      },
    });
    await acquired.close();
  });

  it("aborts an app-tool signal when its session stops", async () => {
    let emit: (message: CodexServerMessage) => void = () => undefined;
    const f = fixture({
      turnStart: async () => {
        emit(
          notification("turn/started", {
            threadId: "thread-1",
            turn: { id: "turn-1", status: "inProgress" },
          }),
        );
        emit(dynamicToolCall());
        return { turn: { id: "turn-1", status: "inProgress" } };
      },
    });
    emit = f.emit;
    const registry = new ProviderRuntimeRegistry();
    const driver = makeCodexDriver(f.options({ runtimeRegistry: registry }));
    registry.setObservedState(await Effect.runPromise(Effect.scoped(driver.probe({ instanceId }))));
    const acquired = await acquireConnection(driver);
    await startSession(acquired.connection);
    const eventsPromise = takeEvents(acquired.connection, 1);
    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "Inspect the page.",
        attachments: [],
        tools: [{ name: "octant_browser", inputSchema: {} }],
      }),
    );
    const [event] = await eventsPromise;
    if (event === undefined || event.kind !== "tool-request") {
      throw new Error("Expected an app-tool request event.");
    }
    const signal = acquired.connection.toolRequestSignal?.({
      sessionId,
      requestId: event.requestId,
    });
    await Effect.runPromise(acquired.connection.stop(sessionId));
    expect(signal?.aborted).toBe(true);
    expect(
      acquired.connection.toolRequestSignal?.({ sessionId, requestId: event.requestId }).aborted,
    ).toBe(true);
    await acquired.close();
  });

  it("aborts an app-tool signal when the provider terminal event arrives first", async () => {
    let emit: (message: CodexServerMessage) => void = () => undefined;
    const f = fixture({
      turnStart: async () => {
        emit(
          notification("turn/started", {
            threadId: "thread-1",
            turn: { id: "turn-1", status: "inProgress" },
          }),
        );
        emit(dynamicToolCall());
        emit(
          notification("turn/completed", {
            threadId: "thread-1",
            turn: { id: "turn-1", status: "completed" },
          }),
        );
        return { turn: { id: "turn-1", status: "inProgress" } };
      },
    });
    emit = f.emit;
    const registry = new ProviderRuntimeRegistry();
    const driver = makeCodexDriver(f.options({ runtimeRegistry: registry }));
    registry.setObservedState(await Effect.runPromise(Effect.scoped(driver.probe({ instanceId }))));
    const acquired = await acquireConnection(driver);
    await startSession(acquired.connection);
    const eventsPromise = takeEvents(acquired.connection, 1);
    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "Inspect the page.",
        attachments: [],
        tools: [{ name: "octant_browser", inputSchema: {} }],
      }),
    );
    const [event] = await eventsPromise;
    if (event === undefined || event.kind !== "tool-request") {
      throw new Error("Expected an app-tool request event.");
    }
    expect(
      acquired.connection.toolRequestSignal?.({ sessionId, requestId: event.requestId }).aborted,
    ).toBe(true);
    await acquired.close();
  });

  it("encodes supported image attachments into the native Codex turn input", async () => {
    const f = fixture({
      modelPages: [{ data: [model("gpt-5.4", ["text", "image"])], nextCursor: null }],
    });
    const registry = new ProviderRuntimeRegistry();
    const driver = makeCodexDriver(f.options({ runtimeRegistry: registry }));
    registry.setObservedState(await Effect.runPromise(Effect.scoped(driver.probe({ instanceId }))));
    const acquired = await acquireConnection(driver);
    await startSession(acquired.connection);

    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "Compare the image.",
        attachments: [
          {
            attachmentId: "attachment-1",
            displayName: "diagram.png",
            mediaType: "image/png",
            bytes: new Uint8Array([1, 2, 3]),
          },
        ],
        tools: [],
      }),
    );

    expect(f.calls.find(({ method }) => method === "turn/start")?.input).toEqual({
      threadId: "thread-1",
      input: [
        { type: "text", text: "Compare the image." },
        { type: "image", url: "data:image/png;base64,AQID" },
      ],
      approvalPolicy: "untrusted",
      sandboxPolicy: { type: "externalSandbox", networkAccess: "restricted" },
      approvalsReviewer: "user",
    });
    await acquired.close();
  });

  it("sends Octant's rules as developer context and other material as user context, leaving the typed request alone", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection);

    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "hei",
        context: [
          { kind: "instructions", text: "Offer follow-ups only when useful." },
          { kind: "skill-instructions", text: "Review as a skeptic." },
          { kind: "project-memory", key: "work-status-file", text: "Draft sent." },
          { kind: "turn-instructions", text: "Take stock first." },
        ],
        attachments: [],
        tools: [],
      }),
    );

    expect(f.calls.find(({ method }) => method === "turn/start")?.input).toMatchObject({
      input: [{ type: "text", text: "hei" }],
      additionalContext: {
        octant_instructions: {
          kind: "application",
          value: "Offer follow-ups only when useful.\n\nTake stock first.",
        },
        octant_context: {
          kind: "untrusted",
          value: renderProviderContextSections([
            { kind: "skill-instructions", text: "Review as a skeptic." },
            { kind: "project-memory", key: "work-status-file", text: "Draft sent." },
          ]),
        },
      },
    });
    await acquired.close();
  });

  it("delivers a skill selected again after a turn that withdrew it", async () => {
    const f = fixture();
    const driver = makeCodexDriver(f.options());
    const rule = { kind: "instructions", text: "Offer follow-ups only when useful." } as const;
    const skill = { kind: "skill-instructions", text: "Review as a skeptic." } as const;
    // The contexts the held record gives three turns: the skill is selected,
    // deselected (so everything is restated), then selected again.
    const turns = [
      [rule, skill],
      [{ kind: "instructions", text: PROVIDER_CONTEXT_RESTATED }, rule],
      [skill],
    ] as const;
    // Each turn resumes the same Codex thread, as a held session's turns do.
    for (const context of turns) {
      const acquired = await acquireConnection(driver);
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId,
          resumeCursor: { driverKind: "codex", value: "thread-existing" },
          executionPolicy: "approval-gated",
          modelId: "gpt-5.4" as never,
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "hei", context, attachments: [], tools: [] }),
      );
      await acquired.close();
    }

    // Codex records an entry only when its value differs from the last one
    // under its key. Were the withdrawing turn to send no material entry, the
    // skill's value on the third turn would match the first and be dropped,
    // leaving the skill withdrawn.
    const last = new Map<string, string>();
    const recorded = f.calls
      .filter(({ method }) => method === "turn/start")
      .map(({ input }) => {
        const entries = (input as CodexTurnStartInput).additionalContext ?? {};
        return Object.entries(entries).flatMap(([key, entry]) => {
          if (last.get(key) === entry.value) return [];
          last.set(key, entry.value);
          return [{ key, value: entry.value }];
        });
      });
    expect(recorded[2]).toEqual([
      { key: "octant_context", value: renderProviderContextSections([skill]) },
    ]);
    // The withdrawing turn replaced the material entry, naming the skill nowhere.
    const withdrawn = recorded[1]?.find(({ key }) => key === "octant_context");
    expect(withdrawn?.value).not.toContain(skill.text);
  });

  describe("rules about Octant tools on a Codex thread", () => {
    const canvasRule = {
      kind: "instructions",
      tool: "octant_canvas",
      text: "Deliver kept work as an artifact.",
    } as const;
    const browserNote = {
      kind: "instructions",
      tool: "octant_browser",
      text: "octant_browser opens web pages.",
    } as const;
    const plainRule = { kind: "instructions", text: "Offer follow-ups only when useful." } as const;
    const sentInstructions = (f: ReturnType<typeof fixture>) =>
      (
        f.calls.filter(({ method }) => method === "turn/start").at(-1)?.input as {
          readonly additionalContext?: Record<string, { readonly value: string }>;
        }
      ).additionalContext?.octant_instructions?.value;
    const canvasTool = { name: "octant_canvas", inputSchema: { type: "object" } } as const;
    const browserTool = { name: "octant_browser", inputSchema: { type: "object" } } as const;

    it("leaves out a rule for a tool the thread did not start with, since Codex cannot add it later", async () => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()));
      const handle = await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "approval-gated",
          tools: [canvasTool],
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({
          sessionId,
          prompt: "hei",
          context: [plainRule, canvasRule, browserNote],
          attachments: [],
          tools: [canvasTool, browserTool],
        }),
      );
      expect(sentInstructions(f)).toBe(`${plainRule.text}\n\n${canvasRule.text}`);
      expect(handle.resumeCursor).toMatchObject({ tools: ["octant_canvas"] });
      await acquired.close();
    });

    it("remembers the thread's tools across a resume, and keeps every rule when the cursor does not say", async () => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()));
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId,
          resumeCursor: {
            driverKind: "codex",
            value: "thread-existing",
            tools: ["octant_browser"],
          },
          executionPolicy: "approval-gated",
          modelId: "gpt-5.4" as never,
        }),
      );
      const context = [canvasRule, browserNote];
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "hei", context, attachments: [], tools: [] }),
      );
      expect(sentInstructions(f)).toBe(browserNote.text);

      const legacy = fixture();
      const older = await acquireConnection(makeCodexDriver(legacy.options()));
      await Effect.runPromise(
        older.connection.resume({
          sessionId,
          resumeCursor: { driverKind: "codex", value: "thread-existing" },
          executionPolicy: "approval-gated",
          modelId: "gpt-5.4" as never,
        }),
      );
      await Effect.runPromise(
        older.connection.send({ sessionId, prompt: "hei", context, attachments: [], tools: [] }),
      );
      expect(sentInstructions(legacy)).toBe(`${canvasRule.text}\n\n${browserNote.text}`);
      await acquired.close();
      await older.close();
    });
  });

  it("frames context inside the request on a Codex too old to take it separately", async () => {
    const f = fixture({ version: "0.130.0" });
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection);
    const context = [{ kind: "instructions", text: "Offer follow-ups only when useful." }] as const;

    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "hei", context, attachments: [], tools: [] }),
    );

    const turn = f.calls.find(({ method }) => method === "turn/start")?.input;
    expect(turn).toMatchObject({
      input: [{ type: "text", text: renderProviderTurnPrompt({ prompt: "hei", context }) }],
    });
    expect(turn).not.toHaveProperty("additionalContext");
    await acquired.close();
  });

  it("stops by unsubscribing and releasing local state without provider history mutation", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection);
    await Effect.runPromise(acquired.connection.stop(sessionId));
    expect(f.calls.map(({ method }) => method)).toEqual([
      "account/read",
      "subscribe",
      "skills/list",
      "thread/start",
      "unsubscribe",
    ]);
    expect(f.calls.some(({ method }) => /archive|delete/.test(method))).toBe(false);
    await acquired.close();
  });

  it("hands the person's compaction point to the thread's own config on start and every resume", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
    const compactionPoint = { tokens: 140_000, contextWindow: 200_000 };
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        compactionPoint,
      }),
    );
    await Effect.runPromise(
      acquired.connection.resume({
        sessionId: "session-resumed" as never,
        resumeCursor: { driverKind: "codex", value: "thread-existing" },
        executionPolicy: "approval-gated",
        compactionPoint,
      }),
    );
    for (const method of ["thread/start", "thread/resume"]) {
      expect(f.calls.find((call) => call.method === method)?.input).toMatchObject({
        config: { model_auto_compact_token_limit: 140_000 },
      });
    }
    await acquired.close();
  });

  it("starts a Codex thread with background compaction when the switch is on and the release names it", async () => {
    const f = fixture({ version: "0.177.4" });
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        backgroundCompaction: true,
      }),
    );
    await Effect.runPromise(
      acquired.connection.resume({
        sessionId: "session-resumed" as never,
        resumeCursor: { driverKind: "codex", value: "thread-existing" },
        executionPolicy: "approval-gated",
        backgroundCompaction: true,
      }),
    );
    // A loaded idle thread is reloaded with the config its resume restates.
    for (const method of ["thread/start", "thread/resume"]) {
      expect(f.calls.find((call) => call.method === method)?.input).toMatchObject({
        config: {
          "features.async_compaction": true,
          suppress_unstable_features_warning: true,
        },
      });
    }
    await acquired.close();
    const probed = await Effect.runPromise(
      Effect.scoped(makeCodexDriver(f.options()).probe({ instanceId })),
    );
    expect(probed.capabilities.backgroundCompaction).toBe("supported");
  });

  it("keeps Codex's normal compaction on a release that does not name the flag, or with the switch off", async () => {
    for (const { version, backgroundCompaction } of [
      { version: "0.177.3", backgroundCompaction: true },
      { version: "0.177.4", backgroundCompaction: false },
      { version: "0.177.4", backgroundCompaction: undefined },
    ]) {
      const f = fixture({ version });
      const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "approval-gated",
          ...(backgroundCompaction === undefined ? {} : { backgroundCompaction }),
        }),
      );
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId: "session-resumed" as never,
          resumeCursor: { driverKind: "codex", value: "thread-existing" },
          executionPolicy: "approval-gated",
          ...(backgroundCompaction === undefined ? {} : { backgroundCompaction }),
        }),
      );
      for (const method of ["thread/start", "thread/resume"]) {
        const input = f.calls.find((call) => call.method === method)?.input;
        expect(input).not.toHaveProperty(["config", "features.async_compaction"]);
        expect(input).not.toHaveProperty(["config", "suppress_unstable_features_warning"]);
      }
      await acquired.close();
      if (version === "0.177.3") {
        const probed = await Effect.runPromise(
          Effect.scoped(makeCodexDriver(f.options()).probe({ instanceId })),
        );
        expect(probed.capabilities.backgroundCompaction).toBe("unavailable");
      }
    }
  });

  it("switches off the tools the person blocked through Codex's own config on start and every resume, at Full access too", async () => {
    const f = fixture({
      configRead: async () => ({
        config: { mcp_servers: { docs: { command: "docs", disabled_tools: ["delete"] } } },
      }),
    });
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
    // `ghost__read` names a server the person's config lacks, so no partial
    // entry is written for it.
    const blockedTools = ["shell", "view_image", "docs__search", "ghost__read"];
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "full-access",
        blockedTools,
        nativeSetup: { webTools: true } as never,
      }),
    );
    await Effect.runPromise(
      acquired.connection.resume({
        sessionId: "session-resumed" as never,
        resumeCursor: { driverKind: "codex", value: "thread-existing" },
        executionPolicy: "full-access",
        blockedTools,
      }),
    );
    for (const method of ["thread/start", "thread/resume"]) {
      const input = f.calls.find((call) => call.method === method)?.input;
      expect(input).toMatchObject({
        config: {
          "features.shell_tool": false,
          "features.unified_exec": false,
          "features.view_image": false,
          // The person's own `delete` stays off beside Octant's block.
          mcp_servers: { docs: { disabled_tools: ["delete", "search"] } },
        },
      });
      expect(input).not.toHaveProperty(["config", "mcp_servers", "ghost"]);
    }
    await acquired.close();
  });

  it("starts a thread without the person's own servers they turned off for Octant, and leaves the rest alone", async () => {
    const f = fixture({
      configRead: async () => ({
        config: { mcp_servers: { docs: { command: "docs" }, tracker: { command: "tracker" } } },
      }),
    });
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
    // `ghost` is no longer in the person's config, so nothing is written for it;
    // a tool blocked on a server that is off needs no entry of its own.
    const switches = { ownServersOff: ["docs", "ghost"], blockedTools: ["docs__search"] };
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "full-access",
        ...switches,
      }),
    );
    await Effect.runPromise(
      acquired.connection.resume({
        sessionId: "session-resumed" as never,
        resumeCursor: { driverKind: "codex", value: "thread-existing" },
        executionPolicy: "full-access",
        ...switches,
      }),
    );
    for (const method of ["thread/start", "thread/resume"]) {
      const input = f.calls.find((call) => call.method === method)?.input as {
        readonly config?: { readonly mcp_servers?: unknown };
      };
      expect(input.config?.mcp_servers).toEqual({ docs: { enabled: false } });
    }
    await acquired.close();
  });

  it("refuses to start a session with a blocked Codex tool its config cannot switch off", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
    const exit = await Effect.runPromiseExit(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "full-access",
        blockedTools: ["apply_patch"],
      }),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(f.calls.some(({ method }) => method === "thread/start")).toBe(false);
    await acquired.close();
  });

  it("lets a folder thread read the Project's AGENTS.md and keep Codex's shell, as Code does, on start and every resume", async () => {
    const workOff = {
      web_search: "disabled",
      skills: { config: [] },
      // The Project the person added is trusted, so Codex reads its AGENTS.md
      // and never records a trust decision of its own.
      projects: { [projectRoot]: { trust_level: "trusted" } },
    };
    const f = fixture();
    const work = await acquireConnection(makeCodexDriver(f.options()), "work");
    await startSession(work.connection);
    await Effect.runPromise(
      work.connection.resume({
        sessionId: "session-resumed" as never,
        resumeCursor: { driverKind: "codex", value: "thread-existing" },
        executionPolicy: "approval-gated",
      }),
    );
    expect(f.calls.find(({ method }) => method === "thread/start")?.input).toMatchObject({
      config: workOff,
    });
    expect(f.calls.find(({ method }) => method === "thread/resume")?.input).toEqual({
      threadId: "thread-existing",
      config: workOff,
      excludeTurns: true,
    });
    // Work shares Code's shell at the thread's level, so nothing switches it off.
    expect(f.calls.find(({ method }) => method === "thread/start")?.input).not.toHaveProperty([
      "config",
      "features.shell_tool",
    ]);
    // Codex finds the Project's AGENTS.md by itself; no zero budget hides it.
    for (const method of ["thread/start", "thread/resume"]) {
      expect(f.calls.find((call) => call.method === method)?.input).not.toHaveProperty([
        "config",
        "project_doc_max_bytes",
      ]);
    }
    await work.close();

    const code = fixture();
    const coding = await acquireConnection(makeCodexDriver(code.options()), "code");
    await startSession(coding.connection);
    expect(code.calls.find(({ method }) => method === "thread/start")?.input).toMatchObject({
      config: { skills: { config: [] } },
    });
    expect(code.calls.find(({ method }) => method === "thread/start")?.input).not.toHaveProperty([
      "config",
      "features.shell_tool",
    ]);
    expect(code.calls.find(({ method }) => method === "thread/start")?.input).not.toHaveProperty([
      "config",
      "project_doc_max_bytes",
    ]);
    await coding.close();
  });

  it("gives a text thread no environment, shell, image reads, plugins, or MCP servers on start, resume, and every turn", async () => {
    const chatOff = {
      "features.shell_tool": false,
      "features.unified_exec": false,
      "features.view_image": false,
      "features.plugins": false,
      "features.apps": false,
      mcp_servers: { node_repl: { enabled: false }, "docs.local": { enabled: false } },
      web_search: "disabled",
      skills: { config: [] },
    };
    const f = fixture({
      configRead: async () => ({
        config: { mcp_servers: { node_repl: { command: "node_repl" }, "docs.local": {} } },
      }),
    });
    const chat = await acquireConnection(makeCodexDriver(f.options()), "chat");
    await startSession(chat.connection);
    await Effect.runPromise(
      chat.connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
    );
    await Effect.runPromise(
      chat.connection.resume({
        sessionId: "session-resumed" as never,
        resumeCursor: { driverKind: "codex", value: "thread-existing" },
        executionPolicy: "approval-gated",
      }),
    );
    expect(f.calls.find(({ method }) => method === "thread/start")?.input).toMatchObject({
      environments: [],
      config: chatOff,
    });
    expect(f.calls.find(({ method }) => method === "thread/resume")?.input).toEqual({
      threadId: "thread-existing",
      config: chatOff,
      excludeTurns: true,
    });
    expect(f.calls.find(({ method }) => method === "turn/start")?.input).toMatchObject({
      environments: [],
    });
    expect(f.calls.find(({ method }) => method === "config/read")?.input).toEqual({
      cwd: projectRoot,
    });
    await chat.close();

    const code = fixture();
    const coding = await acquireConnection(makeCodexDriver(code.options()), "code");
    await startSession(coding.connection);
    await Effect.runPromise(
      coding.connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
    );
    for (const method of ["thread/start", "turn/start"]) {
      expect(code.calls.find((call) => call.method === method)?.input).not.toHaveProperty(
        "environments",
      );
    }
    await coding.close();
  });

  it("refuses to start a text thread when Codex cannot list its MCP servers", async () => {
    const f = fixture({
      configRead: async () => {
        throw new Error("config unreadable");
      },
    });
    const chat = await acquireConnection(makeCodexDriver(f.options()), "chat");
    await expect(startSession(chat.connection)).rejects.toThrow();
    expect(f.calls.some(({ method }) => method === "thread/start")).toBe(false);
    await chat.close();
  });

  it("switches off by path every Project skill Codex lists or could not load, on start and every resume, in every mode", async () => {
    const listing: CodexSkillsListResult = {
      data: [
        {
          skills: [
            { path: `${projectRoot}/.agents/skills/probe/SKILL.md`, scope: "repo" },
            { path: "/tmp/.agents/skills/repo-probe/SKILL.md", scope: "repo" },
            { path: `${projectRoot}/.agents/skills/later/SKILL.md`, scope: "workspace" },
            { path: "/Users/someone/.agents/skills/mine/SKILL.md", scope: "user" },
            { path: "/Users/someone/.codex/skills/.system/imagegen/SKILL.md", scope: "system" },
            { path: "/etc/codex/skills/policy/SKILL.md", scope: "admin" },
          ],
          errors: [{ path: `${projectRoot}/.agents/skills/unreadable/SKILL.md` }],
        },
      ],
    };
    const skillsOff = {
      config: [
        { path: `${projectRoot}/.agents/skills/probe/SKILL.md`, enabled: false },
        { path: "/tmp/.agents/skills/repo-probe/SKILL.md", enabled: false },
        { path: `${projectRoot}/.agents/skills/later/SKILL.md`, enabled: false },
        { path: `${projectRoot}/.agents/skills/unreadable/SKILL.md`, enabled: false },
      ],
    };
    for (const mode of ["chat", "work", "code"] as const) {
      const f = fixture({ skillsList: async () => listing });
      const acquired = await acquireConnection(makeCodexDriver(f.options()), mode);
      await startSession(acquired.connection);
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId: secondSessionId,
          resumeCursor: { driverKind: "codex", value: "thread-existing" },
          executionPolicy: "approval-gated",
        }),
      );
      // Each lifecycle call is preceded by a listing of its own.
      const methods = f.calls.map(({ method }) => method);
      const start = methods.indexOf("thread/start");
      const resume = methods.indexOf("thread/resume");
      expect(methods.lastIndexOf("skills/list", start), mode).toBeGreaterThanOrEqual(0);
      expect(methods.lastIndexOf("skills/list", resume), mode).toBeGreaterThan(start);
      for (const at of [start, resume]) {
        expect(f.calls[at]?.input, mode).toMatchObject({ config: { skills: skillsOff } });
      }
      expect(
        f.calls.filter(({ method }) => method === "skills/list").map(({ input }) => input),
      ).toEqual([
        { cwds: [projectRoot], forceReload: true },
        { cwds: [projectRoot], forceReload: true },
      ]);
      await acquired.close();
    }
  });

  it("starts and resumes without skill rules on a Codex older than Project skills that does not know skills/list", async () => {
    for (const mode of ["chat", "work", "code"] as const) {
      const f = fixture({
        version: "0.65.0",
        skillsList: async () => {
          throw new CodexRpcClientFailure("remote", "Codex request failed.", {
            remoteCode: -32601,
            remoteMessage: "Method not found",
          });
        },
      });
      const acquired = await acquireConnection(makeCodexDriver(f.options()), mode);
      await startSession(acquired.connection);
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId: secondSessionId,
          resumeCursor: { driverKind: "codex", value: "thread-existing" },
          executionPolicy: "approval-gated",
        }),
      );
      for (const method of ["thread/start", "thread/resume"]) {
        expect(f.calls.find((call) => call.method === method)?.input, mode).not.toHaveProperty([
          "config",
          "skills",
        ]);
      }
      // Not measured on a release this old, so it is not asked to leave turns out.
      expect(
        f.calls.find((call) => call.method === "thread/resume")?.input,
        mode,
      ).not.toHaveProperty("excludeTurns");
      await acquired.close();
    }

    const failing = fixture({
      version: "0.65.0",
      skillsList: async () => {
        throw new CodexRpcClientFailure("timeout", "synthetic timeout");
      },
    });
    const acquired = await acquireConnection(makeCodexDriver(failing.options()), "code");
    await expect(startSession(acquired.connection)).rejects.toThrow();
    expect(failing.calls.some(({ method }) => method === "thread/start")).toBe(false);
    await acquired.close();
  });

  it("refuses every thread on a Codex that loads Project skills but cannot take a thread's skill rules", async () => {
    for (const version of ["0.66.0", "0.107.2", "0.108.0-alpha.1"]) {
      const f = fixture({ version });
      const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
      await expect(startSession(acquired.connection)).rejects.toThrow(/0\.108\.0 or later/);
      await expect(
        Effect.runPromise(
          acquired.connection.resume({
            sessionId: secondSessionId,
            resumeCursor: { driverKind: "codex", value: "thread-existing" },
            executionPolicy: "approval-gated",
          }),
        ),
      ).rejects.toThrow(/0\.108\.0 or later/);
      expect(
        f.calls.some(({ method }) =>
          ["skills/list", "thread/start", "thread/resume"].includes(method),
        ),
        version,
      ).toBe(false);
      await acquired.close();
    }
  });

  it("refuses to start or resume a thread in any mode when Codex cannot list its skills", async () => {
    for (const mode of ["chat", "work", "code"] as const) {
      const f = fixture({
        skillsList: async () => {
          throw new Error("skills unreadable");
        },
      });
      const acquired = await acquireConnection(makeCodexDriver(f.options()), mode);
      await expect(startSession(acquired.connection)).rejects.toThrow();
      await expect(
        Effect.runPromise(
          acquired.connection.resume({
            sessionId: secondSessionId,
            resumeCursor: { driverKind: "codex", value: "thread-existing" },
            executionPolicy: "approval-gated",
          }),
        ),
      ).rejects.toThrow();
      expect(
        f.calls.some(({ method }) => method === "thread/start" || method === "thread/resume"),
      ).toBe(false);
      await acquired.close();
    }
  });

  it("resumes only Codex cursors that exist under the exact Project root", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    const valid = await Effect.runPromise(
      acquired.connection.resume({
        sessionId,
        resumeCursor: { driverKind: "codex", value: "thread-existing" },
        executionPolicy: "plan",
      }),
    );
    expect(valid.resumeCursor).toEqual({ driverKind: "codex", value: "thread-existing" });
    // Octant reads none of a resumed thread's stored turns, and one holding a
    // screenshot answers past the transport's line bound.
    expect(f.calls.find(({ method }) => method === "thread/resume")?.input).toEqual({
      threadId: "thread-existing",
      config: { web_search: "disabled", skills: { config: [] } },
      excludeTurns: true,
    });
    for (const resumeCursor of [
      { driverKind: "opencode" as const, value: "thread-existing" },
      { driverKind: "codex" as const, value: "missing" },
      { driverKind: "codex" as const, value: "wrong-root" },
    ]) {
      const exit = await Effect.runPromise(
        Effect.exit(
          acquired.connection.resume({
            sessionId: secondSessionId,
            resumeCursor,
            executionPolicy: "plan",
          }),
        ),
      );
      expect(String(exit)).toMatch(/stale-resume|unauthorized/);
      expect(String(exit)).not.toContain("private provider detail");
    }
    await acquired.close();
  });

  it("refuses to resume a thread recorded for another task, folder, mode, or provider before asking Codex", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "work");
    const binding = {
      instanceId,
      sessionId,
      projectRoot,
      mode: "work" as const,
      modelId: decodeProviderModelId("gpt-5.4"),
    };
    for (const mismatch of [
      { sessionId: secondSessionId },
      { projectRoot: "/tmp/octant-codex-other" },
      { mode: "code" as const },
      { instanceId: decodeProviderInstanceId("80000000-0000-4000-8000-000000000069") },
    ]) {
      const exit = await Effect.runPromise(
        Effect.exit(
          acquired.connection.resume({
            sessionId,
            resumeCursor: {
              driverKind: "codex",
              value: "thread-existing",
              binding: { ...binding, ...mismatch },
            },
            executionPolicy: "plan",
          }),
        ),
      );
      expect(String(exit)).toContain("stale-resume");
    }
    expect(f.calls.some(({ method }) => method === "thread/resume")).toBe(false);
    // Codex carries a thread onto another model, so the recorded one does not refuse it.
    const resumed = await Effect.runPromise(
      acquired.connection.resume({
        sessionId,
        resumeCursor: {
          driverKind: "codex",
          value: "thread-existing",
          binding: { ...binding, modelId: decodeProviderModelId("gpt-5.3") },
        },
        executionPolicy: "plan",
      }),
    );
    expect(resumed.resumeCursor?.binding?.sessionId).toBe(sessionId);
    await acquired.close();
  });

  it("resume retries while another Codex process holds the thread writer and succeeds once it is released", async () => {
    let attempts = 0;
    const delays: number[] = [];
    const f = fixture({
      threadResume: async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new CodexRpcClientFailure("remote", "Codex request failed.", {
            remoteCode: -32600,
            remoteMessage: "thread t already has an active writer",
          });
        }
        return {
          thread: { id: "thread-released" },
          model: "gpt-5.4",
          modelProvider: "openai",
          serviceTier: null,
          cwd: projectRoot,
        };
      },
    });
    const acquired = await acquireConnection(
      makeCodexDriver(f.options({ sleep: async (milliseconds) => void delays.push(milliseconds) })),
    );

    const resumed = await Effect.runPromise(
      acquired.connection.resume({
        sessionId,
        resumeCursor: { driverKind: "codex", value: "thread-released" },
        executionPolicy: "plan",
      }),
    );

    expect(resumed.resumeCursor).toEqual({ driverKind: "codex", value: "thread-released" });
    expect(attempts).toBe(3);
    expect(delays).toEqual([400, 400]);
    await acquired.close();
  });

  it("resumes a thread under a new posture by closing the idle process that still holds it, but never one in use", async () => {
    // Measured with codex-cli 0.164.0: a thread stays loaded in its app-server
    // after `thread/unsubscribe`, so only that process ending frees the writer.
    let oldPostureAlive = () => false;
    const f = fixture({
      threadResume: async () => {
        if (oldPostureAlive()) {
          throw new CodexRpcClientFailure("remote", "Codex request failed.", {
            remoteCode: -32600,
            remoteMessage: "thread t already has an active writer",
          });
        }
        return {
          thread: { id: "thread-moved" },
          model: "gpt-5.4",
          modelProvider: "openai",
          serviceTier: null,
          cwd: projectRoot,
        };
      },
    });
    const driver = makeCodexDriver(f.options());
    const resume = (
      connection: Awaited<ReturnType<typeof acquireConnection>>["connection"],
      executionPolicy: ProviderExecutionPolicy,
    ) =>
      Effect.runPromise(
        Effect.exit(
          connection.resume({
            sessionId,
            resumeCursor: { driverKind: "codex", value: "thread-moved" },
            executionPolicy,
          }),
        ),
      );

    const planTurn = await acquireConnection(driver);
    expect(Exit.isSuccess(await resume(planTurn.connection, "plan"))).toBe(true);
    const otherPlanTurn = await acquireConnection(driver);
    expect(Exit.isSuccess(await resume(otherPlanTurn.connection, "plan"))).toBe(true);
    oldPostureAlive = () => f.closeCount() === 0;

    await planTurn.close();
    const held = await acquireConnection(driver);
    const refused = await resume(held.connection, "approval-gated");
    expect(String(refused)).toContain("Another Codex process is still using this thread");
    expect(f.closeCount()).toBe(0);
    await held.close();

    await otherPlanTurn.close();
    const gatedTurn = await acquireConnection(driver);
    expect(Exit.isSuccess(await resume(gatedTurn.connection, "approval-gated"))).toBe(true);
    // The Plan process closed; the approval-gated process that resumed stays.
    expect(f.closeCount()).toBe(1);
    expect(f.startCount()).toBe(2);
    await gatedTurn.close();
  });

  it("resumes a thread after the Project's extra folders changed by closing the idle process that still holds it", async () => {
    // Adding or removing a folder changes the lease's folder set, so the
    // process the thread last ran in is idle under the old set.
    let oldFoldersAlive = () => false;
    const f = fixture({
      threadResume: async () => {
        if (oldFoldersAlive()) {
          throw new CodexRpcClientFailure("remote", "Codex request failed.", {
            remoteCode: -32600,
            remoteMessage: "thread t already has an active writer",
          });
        }
        return {
          thread: { id: "thread-moved" },
          model: "gpt-5.4",
          modelProvider: "openai",
          serviceTier: null,
          cwd: projectRoot,
        };
      },
    });
    const driver = makeCodexDriver(f.options());
    const resume = (connection: Awaited<ReturnType<typeof acquireConnection>>["connection"]) =>
      Effect.runPromise(
        Effect.exit(
          connection.resume({
            sessionId,
            resumeCursor: { driverKind: "codex", value: "thread-moved" },
            executionPolicy: "approval-gated",
          }),
        ),
      );

    const before = await acquireConnection(driver, "code");
    expect(Exit.isSuccess(await resume(before.connection))).toBe(true);
    await before.close();
    oldFoldersAlive = () => f.closeCount() === 0;

    const after = await acquireConnection(driver, "code", ["/tmp/octant-codex-notes"]);
    const resumed = await resume(after.connection);
    expect(Exit.isSuccess(resumed)).toBe(true);
    expect(f.closeCount()).toBe(1);
    expect(f.startCount()).toBe(2);
    await after.close();
  });

  it("resume reports another Codex process using the thread when the writer conflict persists", async () => {
    const delays: number[] = [];
    const f = fixture({
      threadResume: async () => {
        throw new CodexRpcClientFailure("remote", "Codex request failed.", {
          remoteCode: -32600,
          remoteMessage: "thread t already has an active writer",
        });
      },
    });
    const registry = new ProviderRuntimeRegistry();
    const acquired = await acquireConnection(
      makeCodexDriver(
        f.options({
          runtimeRegistry: registry,
          sleep: async (milliseconds) => void delays.push(milliseconds),
        }),
      ),
    );

    const exit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.resume({
          sessionId,
          resumeCursor: { driverKind: "codex", value: "thread-persistently-locked" },
          executionPolicy: "plan",
        }),
      ),
    );

    expect(String(exit)).toContain("unavailable");
    expect(String(exit)).toContain("Another Codex process is still using this thread");
    expect(String(exit)).not.toContain("no longer available");
    expect(f.calls.filter(({ method }) => method === "thread/resume")).toHaveLength(5);
    expect(delays).toEqual([400, 400, 400, 400]);
    expect(f.listenerCount()).toBe(0);
    expect(registry.activeSessionCount(instanceId)).toBe(0);
    await acquired.close();
  });

  it("resume keeps reporting a missing thread for other Codex errors", async () => {
    const f = fixture({
      threadResume: async () => {
        throw new CodexRpcClientFailure("remote", "Codex request failed.", {
          remoteCode: -32600,
          remoteMessage: "no rollout found",
        });
      },
    });
    const acquired = await acquireConnection(makeCodexDriver(f.options()));

    const exit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.resume({
          sessionId,
          resumeCursor: { driverKind: "codex", value: "thread-missing" },
          executionPolicy: "plan",
        }),
      ),
    );

    expect(String(exit)).toContain("stale-resume");
    expect(String(exit)).toContain("Codex thread is no longer available for resume.");
    expect(String(exit)).not.toContain("no rollout found");
    expect(f.calls.filter(({ method }) => method === "thread/resume")).toHaveLength(1);
    await acquired.close();
  });

  it("removes the shared listener when thread/resume fails or returns a mismatched root", async () => {
    for (const value of ["missing", "wrong-root"] as const) {
      const f = fixture();
      const registry = new ProviderRuntimeRegistry();
      const acquired = await acquireConnection(
        makeCodexDriver(f.options({ runtimeRegistry: registry })),
      );
      const exit = await Effect.runPromise(
        Effect.exit(
          acquired.connection.resume({
            sessionId,
            resumeCursor: { driverKind: "codex", value },
            executionPolicy: "plan",
          }),
        ),
      );
      expect(String(exit)).toMatch(/stale-resume|unauthorized/);
      expect(String(exit)).not.toContain("private provider detail");
      expect(f.listenerCount()).toBe(0);
      expect(registry.activeSessionCount(instanceId)).toBe(0);
      await acquired.close();
    }
  });

  it("retains the shared listener when one overlapping lifecycle fails while another is pending", async () => {
    let resolveStart!: (thread: CodexThreadResult) => void;
    const pendingStart = new Promise<CodexThreadResult>((resolve) => {
      resolveStart = resolve;
    });
    const f = fixture({
      threadStart: async () => pendingStart,
      threadResume: async () => {
        throw new Error("private overlapping resume failure");
      },
    });
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    const starting = Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
      }),
    );
    await vi.waitFor(() =>
      expect(f.calls.filter(({ method }) => method === "thread/start")).toHaveLength(1),
    );

    const failedResume = await Effect.runPromise(
      Effect.exit(
        acquired.connection.resume({
          sessionId: secondSessionId,
          resumeCursor: { driverKind: "codex", value: "thread-overlap" },
          executionPolicy: "approval-gated",
        }),
      ),
    );
    expect(String(failedResume)).toContain("stale-resume");
    expect(String(failedResume)).not.toContain("private overlapping resume failure");
    expect(f.listenerCount()).toBe(1);

    resolveStart({
      thread: { id: "thread-overlap" },
      model: "gpt-5.4",
      modelProvider: "openai",
      serviceTier: null,
      cwd: projectRoot,
    });
    await starting;
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "stream once", attachments: [], tools: [] }),
    );
    const events = takeEvents(acquired.connection, 2);
    f.emit(
      notification("item/agentMessage/delta", {
        threadId: "thread-overlap",
        turnId: "turn-1",
        itemId: "item-1",
        delta: "retained",
      }),
    );
    f.emit(
      notification("turn/completed", {
        threadId: "thread-overlap",
        turn: { id: "turn-1", status: "completed" },
      }),
    );
    await expect(events).resolves.toMatchObject([
      { kind: "text-delta", text: "retained" },
      { kind: "completed" },
    ]);
    expect(f.listenerCount()).toBe(0);
    await acquired.close();
  });

  it.each(["0.164.0", "0.165.0"])(
    "offers a prediction only for a completed turn on a compatible runtime (%s)",
    async (version) => {
      const f = fixture({ version });
      const predict = vi.fn(async () => "test the change");
      const acquired = await acquireConnection(
        makeCodexDriver({
          ...f.options(),
          clientFactory: () => ({ ...f.client, predictNextMessage: predict }),
        }),
      );
      try {
        await Effect.runPromise(
          acquired.connection.start({
            sessionId,
            modelId: decodeProviderModelId("gpt-5.4"),
            executionPolicy: "approval-gated",
            nativePromptPrediction: true,
          }),
        );
        await Effect.runPromise(
          acquired.connection.send({ sessionId, prompt: "Try this", attachments: [], tools: [] }),
        );
        const events = takeEvents(acquired.connection, 1);
        f.emit(
          notification("turn/completed", {
            threadId: "thread-1",
            turn: { id: "turn-1", status: "completed" },
          }),
        );
        await expect(events).resolves.toMatchObject([{ kind: "completed" }]);
        expect(predict).not.toHaveBeenCalled();
        const signal = new AbortController().signal;
        const guess = await acquired.connection.predictNextMessage?.(sessionId, signal);
        if (version === "0.164.0") {
          expect(predict).not.toHaveBeenCalled();
          return;
        }
        expect(guess).toBe("test the change");
        expect(await acquired.connection.predictNextMessage?.(sessionId, signal)).toBeUndefined();
        expect(predict).toHaveBeenCalledOnce();
        expect(predict).toHaveBeenCalledWith(
          { threadId: "thread-1", sourceTurnId: "turn-1" },
          signal,
        );
      } finally {
        await acquired.close();
      }
    },
  );

  it("tells the running session about account usage windows that name no thread", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "usage", attachments: [], tools: [] }),
    );
    const events = takeEvents(acquired.connection, 2);
    f.emit(
      notification("account/rateLimits/updated", {
        rateLimits: {
          limitId: "codex",
          primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 1_784_000_000 },
          secondary: null,
        },
      }),
    );
    f.emit(
      notification("turn/completed", {
        threadId: "thread-1",
        turn: { id: "turn-1", status: "completed" },
      }),
    );

    await expect(events).resolves.toMatchObject([
      {
        kind: "rate-limit-window",
        window: "codex:primary_5h",
        status: "allowed",
        utilization: 0.4,
        sessionId,
      },
      { kind: "completed" },
    ]);
    await acquired.close();
  });

  it("keeps a running session alive on command output without exposing the output", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "build", attachments: [], tools: [] }),
    );
    const events = takeEvents(acquired.connection, 2);
    f.emit(
      notification("item/commandExecution/outputDelta", {
        threadId: "thread-1",
        turnId: "turn-1",
        itemId: "item-1",
        delta: "private build output",
      }),
    );
    f.emit(
      notification("turn/completed", {
        threadId: "thread-1",
        turn: { id: "turn-1", status: "completed" },
      }),
    );

    const seen = await events;
    expect(seen).toMatchObject([{ kind: "liveness", sessionId }, { kind: "completed" }]);
    expect(JSON.stringify(seen)).not.toContain("private build output");
    await acquired.close();
  });

  it("retries saturation three times before accepted output with 50/100/200ms delays", async () => {
    let attempts = 0;
    const delays: number[] = [];
    const f = fixture({
      turnStart: async () => {
        attempts += 1;
        if (attempts < 4) throw new CodexRpcClientFailure("saturated", "private saturation");
        return { turn: { id: "turn-retried", status: "inProgress" } };
      },
    });
    const acquired = await acquireConnection(
      makeCodexDriver(f.options({ sleep: async (milliseconds) => void delays.push(milliseconds) })),
    );
    await startSession(acquired.connection);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "retry", attachments: [], tools: [] }),
    );
    expect(attempts).toBe(4);
    expect(delays).toEqual([50, 100, 200]);
    await acquired.close();
  });

  it("does not retry saturation after streamed output is accepted", async () => {
    let attempts = 0;
    let f!: Fixture;
    f = fixture({
      turnStart: async () => {
        attempts += 1;
        f.emit(
          notification("turn/started", {
            threadId: "thread-1",
            turn: { id: "turn-output", status: "inProgress" },
          }),
        );
        f.emit(
          notification("item/agentMessage/delta", {
            threadId: "thread-1",
            turnId: "turn-output",
            itemId: "item-1",
            delta: "accepted",
          }),
        );
        throw new CodexRpcClientFailure("saturated", "private saturation");
      },
    });
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection);
    const eventPromise = takeEvents(acquired.connection, 1);
    const exit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.send({ sessionId, prompt: "no retry", attachments: [], tools: [] }),
      ),
    );
    expect(attempts).toBe(1);
    expect(String(exit)).toContain("provider-failed");
    await expect(eventPromise).resolves.toMatchObject([{ kind: "text-delta", text: "accepted" }]);
    await acquired.close();
  });

  it("does not retry saturation after turn/started definitively accepts execution", async () => {
    let attempts = 0;
    const delays: number[] = [];
    let f!: Fixture;
    f = fixture({
      turnStart: async () => {
        attempts += 1;
        f.emit(
          notification("turn/started", {
            threadId: "thread-1",
            turn: { id: "turn-accepted", status: "inProgress" },
          }),
        );
        throw new CodexRpcClientFailure("saturated", "private saturation");
      },
    });
    const acquired = await acquireConnection(
      makeCodexDriver(f.options({ sleep: async (milliseconds) => void delays.push(milliseconds) })),
    );
    await startSession(acquired.connection);
    const exit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.send({
          sessionId,
          prompt: "accepted once",
          attachments: [],
          tools: [],
        }),
      ),
    );
    expect(attempts).toBe(1);
    expect(delays).toEqual([]);
    expect(String(exit)).toContain("provider-failed");
    await acquired.close();
  });

  it("emits exactly one terminal event and fails closed on unexpected process death", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "terminal", attachments: [], tools: [] }),
    );
    const terminal = takeEvents(acquired.connection, 1);
    f.emit(
      notification("turn/completed", {
        threadId: "thread-1",
        turn: { id: "turn-1", status: "completed" },
      }),
    );
    f.emit(
      notification("turn/completed", {
        threadId: "thread-1",
        turn: { id: "turn-1", status: "completed" },
      }),
    );
    f.exit();
    await expect(terminal).resolves.toMatchObject([{ kind: "completed" }]);
    await Promise.resolve();
    expect(f.calls.filter(({ method }) => method === "unsubscribe")).toHaveLength(1);
    await acquired.close();

    const dying = fixture();
    const dyingConnection = await acquireConnection(makeCodexDriver(dying.options()));
    await startSession(dyingConnection.connection);
    await Effect.runPromise(
      dyingConnection.connection.send({
        sessionId,
        prompt: "process death",
        attachments: [],
        tools: [],
      }),
    );
    const interrupted = takeEvents(dyingConnection.connection, 1);
    dying.exit();
    await expect(interrupted).resolves.toMatchObject([
      {
        kind: "failed",
        failure: { message: expect.stringMatching(/Codex stopped before it finished/) },
      },
    ]);
    await dyingConnection.close();
  });

  it("starts a fresh runtime and verifies the opaque thread again when reconnecting", async () => {
    const f = fixture();
    const driver = makeCodexDriver(f.options());
    const first = await acquireConnection(driver);
    await startSession(first.connection);
    f.exit();
    await vi.waitFor(() => expect(f.closeCount()).toBe(1));

    const reconnected = await acquireConnection(driver);
    const resumed = await Effect.runPromise(
      reconnected.connection.resume({
        sessionId: secondSessionId,
        resumeCursor: { driverKind: "codex", value: "thread-1" },
        executionPolicy: "plan",
      }),
    );
    expect(f.startCount()).toBe(2);
    expect(resumed.resumeCursor).toEqual({ driverKind: "codex", value: "thread-1" });
    expect(f.calls.filter(({ method }) => method === "thread/resume")).toHaveLength(1);
    await reconnected.close();
    await first.close();
  });

  it("reports a process that died between turns in words a person can act on", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection);
    const waiting = takeEvents(acquired.connection, 1);
    f.exit();
    await expect(waiting).resolves.toMatchObject([
      { kind: "waiting", message: expect.stringMatching(/Codex stopped before it finished/) },
    ]);
    await acquired.close();
  });

  it.each(["transport-corrupt", "transport-close"])(
    "fails closed once, releases listeners, and starts fresh after %s while the child stays alive",
    async (mode) => {
      const target = processFixture(mode);
      // A real launch resolves the thread's root before it starts the process.
      mkdirSync(projectRoot, { recursive: true });
      const registry = new ProviderRuntimeRegistry();
      let triggerFailure = true;
      let activeListeners = 0;
      const driver = makeCodexDriver({
        instanceId,
        binaryPath: target.binaryPath,
        process: makeCodexProcessLive({
          octantVersion: "0.1.0-test",
          startupTimeoutMs: 500,
          shutdownTimeoutMs: 50,
          // This case asserts transport recovery, not the profile: the live
          // builder refuses on a host without `sandbox-exec`, and a real
          // profile would deny the fixture the records file it writes beside
          // itself.
          versionProbeConfinement: {
            prepare: (input) => ({ command: input.executable, args: input.args }),
          },
          confinement: {
            prepare: (input) => ({ command: input.executable, args: input.args }),
          },
        }),
        runtimeRegistry: registry,
        idleLeaseMs: 0,
        clientFactory: (connection) => {
          const client = makeCodexClient(connection);
          return {
            ...client,
            turnStart: async (input) => {
              const turn = await client.turnStart(input);
              if (triggerFailure) {
                triggerFailure = false;
                await connection.rpc.notify("test/triggerTransportFailure");
                if (mode === "transport-close") await connection.rpc.close();
              }
              return turn;
            },
            subscribe: (listener) => {
              activeListeners += 1;
              const unsubscribe = client.subscribe(listener);
              return () => {
                activeListeners -= 1;
                unsubscribe();
              };
            },
          };
        },
      });

      const first = await acquireConnection(driver);
      await startSession(first.connection);
      const terminal = Effect.runPromise(
        Stream.runCollect(Stream.unwrap(first.connection.subscribe)),
      ).then((events) => [...events]);
      await Effect.runPromise(
        first.connection.send({ sessionId, prompt: "break transport", attachments: [], tools: [] }),
      );
      const terminalEvents = await terminal;
      expect(terminalEvents).toHaveLength(1);
      expect(terminalEvents).toMatchObject([
        {
          kind: "failed",
          failure: { message: expect.stringMatching(/Codex stopped before it finished/) },
        },
      ]);
      expect(activeListeners).toBe(0);
      await vi.waitFor(() => expect(registry.hasRuntime(instanceId)).toBe(false));
      const firstRuntimePids = processPids(target.root);
      expect(firstRuntimePids).toHaveLength(2);
      await vi.waitFor(() =>
        expect(firstRuntimePids.every((pid) => !processIsRunning(pid))).toBe(true),
      );

      const recovered = await acquireConnection(driver);
      await startSession(recovered.connection, secondSessionId);
      expect(processRecords(target.root).filter((record) => record.kind === "spawn")).toHaveLength(
        2,
      );
      await Effect.runPromise(recovered.connection.stop(secondSessionId));
      await recovered.close();
      await first.close();
      await vi.waitFor(() =>
        expect(processPids(target.root).every((pid) => !processIsRunning(pid))).toBe(true),
      );
      expect(activeListeners).toBe(0);
    },
  );
});

describe("Codex execution authority and approvals", () => {
  it("lets an approval inside a Project's extra folder reach a person and declines one beside it", () => {
    const root = "/work/main";
    const extra = ["/work/notes"];
    const fileChange = (grantRoot: string | null, files: ReadonlyArray<string> = []) => ({
      kind: "file-change" as const,
      grantRoot,
      files,
    });
    expect(approvalRequestIsProjectConfined(fileChange("/work/notes/drafts"), root, extra)).toBe(
      true,
    );
    expect(approvalRequestIsProjectConfined(fileChange("/work/notes"), root, extra)).toBe(true);
    expect(approvalRequestIsProjectConfined(fileChange("/work/notes-old"), root, extra)).toBe(
      false,
    );
    expect(approvalRequestIsProjectConfined(fileChange("/work/notes/drafts"), root)).toBe(false);
    // A change is where every file it names is, whatever folder it asks for.
    const files = (...named: ReadonlyArray<string>) => fileChange(null, named);
    expect(
      approvalRequestIsProjectConfined(files("/work/main/a.ts", "/work/notes/b.md"), root, extra),
    ).toBe(true);
    expect(approvalRequestIsProjectConfined(files("src/a.ts"), root, extra)).toBe(true);
    expect(
      approvalRequestIsProjectConfined(files("/work/main/a.ts", "/work/other/b.md"), root, extra),
    ).toBe(false);
    expect(approvalRequestIsProjectConfined(files("../other/b.md"), root, extra)).toBe(false);
    // Another path to the same folder is the same place, and a link out of the Project is not in it.
    const followed = (path: string) =>
      path.replace("/linked/main", root).replace(`${root}/out`, "/elsewhere");
    expect(
      approvalRequestIsProjectConfined(files("/linked/main/a.ts"), root, extra, followed),
    ).toBe(true);
    expect(
      approvalRequestIsProjectConfined(files("/work/main/out/a.ts"), root, extra, followed),
    ).toBe(false);
    const command = (requestedCwd: string) => ({
      kind: "command" as const,
      requestedCwd,
      networkApprovalContext: null,
    });
    expect(approvalRequestIsProjectConfined(command("/work/notes"), root, extra)).toBe(true);
    expect(approvalRequestIsProjectConfined(command("/work"), root, extra)).toBe(false);
  });

  it("maps all execution policies to exact stable Codex settings", () => {
    expect(codexExecutionSettings("full-access")).toEqual({
      approvalPolicy: "never",
      sandbox: "danger-full-access",
      approvalsReviewer: "user",
    });
    // The opt-in sandbox at Full access: no prompts, and Codex is told the
    // sandbox is Octant's (external) rather than starting a nested Seatbelt.
    expect(codexExecutionSettings("full-access", false, true)).toEqual({
      approvalPolicy: "never",
      sandbox: "read-only",
      approvalsReviewer: "user",
    });
    expect(codexTurnExecutionSettings("full-access", false, true)).toEqual({
      approvalPolicy: "never",
      sandboxPolicy: { type: "externalSandbox", networkAccess: "restricted" },
      approvalsReviewer: "user",
    });
    expect(codexExecutionSettings("approval-gated")).toEqual({
      approvalPolicy: "untrusted",
      sandbox: "read-only",
      approvalsReviewer: "user",
    });
    expect(codexExecutionSettings("auto-accept-edits")).toEqual({
      approvalPolicy: "untrusted",
      sandbox: "read-only",
      approvalsReviewer: "user",
    });
    expect(codexExecutionSettings("plan")).toEqual({
      approvalPolicy: "never",
      sandbox: "read-only",
      approvalsReviewer: "user",
    });
  });

  it("asks before every command at Ask first and Accept edits, since the sandbox outside Codex never escalates", () => {
    // Below Full access the process runs inside Octant's profile and macOS
    // refuses Codex's own Seatbelt inside it, so turns name the sandbox
    // external. Under an external sandbox `on-request` runs every command
    // without asking (codex-rs `exec_policy.rs`, rust-v0.164.0), which would
    // silently waive the `shell-commands` class both postures keep. `untrusted`
    // asks for each command Codex does not know to be read-only.
    for (const policy of ["approval-gated", "auto-accept-edits"] as const) {
      expect(codexExecutionSettings(policy).approvalPolicy).toBe("untrusted");
      expect(codexTurnExecutionSettings(policy).sandboxPolicy).toEqual({
        type: "externalSandbox",
        networkAccess: "restricted",
      });
    }
  });

  it("keeps a Windows Plan session outside Strict in Codex's own read-only sandbox, not an external one", async () => {
    // Windows has no Octant profile to hold Plan read-only, so naming the
    // sandbox external would leave Codex's commands unconfined.
    const planTurn = async (platform: NodeJS.Platform) => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options({ platform })), "code");
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "plan",
          strict: false,
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "go", attachments: [], tools: [] }),
      );
      await acquired.close();
      return {
        authority: f.authorities()[0],
        thread: f.calls.find(({ method }) => method === "thread/start")?.input,
        turn: f.calls.find(({ method }) => method === "turn/start")?.input,
      };
    };
    const windows = await planTurn("win32");
    expect(windows.authority).toMatchObject({
      kind: "thread",
      executionPolicy: "plan",
      strict: false,
    });
    expect(windows.thread).toMatchObject({ sandbox: "read-only", approvalPolicy: "never" });
    expect(windows.turn).toMatchObject({ sandboxPolicy: { type: "readOnly" } });
    const linux = await planTurn("linux");
    expect(linux.turn).toMatchObject({ sandboxPolicy: { type: "externalSandbox" } });
  });

  it("keeps a Plan session on a server in Codex's own read-only sandbox, since no outside sandbox runs there", async () => {
    // Octant's profile cannot run on a server, so naming the sandbox external
    // with `never` would leave Plan's commands free to write there.
    // An empty sign-in list is a person who removed the Provider sign-ins group.
    const f = fixture({ serverSignIns: { denied: [], allowed: [] } });
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      makeCodexDriver(f.options({ platform: "linux" }))
        .acquire({
          instanceId,
          projectRoot,
          mode: "code",
          serverPlacement: {
            serverName: "devbox",
            start: () => ({ status: "unreachable", message: "Not reached." }),
            run: async () => ({ status: "unreachable", message: "Not reached." }),
          },
        })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    await Effect.runPromise(
      connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "plan",
        strict: false,
      }),
    );
    await Effect.runPromise(
      connection.send({ sessionId, prompt: "go", attachments: [], tools: [] }),
    );
    await Effect.runPromise(Scope.close(scope, Exit.void));
    expect(f.calls.find(({ method }) => method === "thread/start")?.input).toMatchObject({
      sandbox: "read-only",
      approvalPolicy: "never",
    });
    expect(f.calls.find(({ method }) => method === "turn/start")?.input).toMatchObject({
      sandboxPolicy: { type: "readOnly" },
    });
  });

  it("denies the server login's other provider sign-ins to Codex's own sandbox at Guarded on a server", async () => {
    const serverSignIns = {
      denied: [
        "/home/build/.claude/.credentials.json",
        "/home/build/.local/share/opencode/auth.json",
      ],
      allowed: [],
    };
    const guardedOnServer = async (version: string) => {
      const f = fixture({ version, serverSignIns });
      const scope = await Effect.runPromise(Scope.make());
      const connection = await Effect.runPromise(
        makeCodexDriver(f.options({ platform: "linux" }))
          .acquire({
            instanceId,
            projectRoot,
            mode: "code",
            serverPlacement: {
              serverName: "devbox",
              start: () => ({ status: "unreachable", message: "Not reached." }),
              run: async () => ({ status: "unreachable", message: "Not reached." }),
            },
          })
          .pipe(Effect.provideService(Scope.Scope, scope)),
      );
      const started = await Effect.runPromiseExit(
        connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      await Effect.runPromise(Scope.close(scope, Exit.void));
      return { started, thread: f.calls.find(({ method }) => method === "thread/start")?.input };
    };
    const current = await guardedOnServer("0.170.0");
    expect(Exit.isSuccess(current.started)).toBe(true);
    expect(current.thread).toMatchObject({
      config: {
        permissions: {
          [CODEX_OCTANT_PROFILE]: {
            filesystem: {
              [projectRoot]: "write",
              "/home/build/.claude/.credentials.json": "deny",
              "/home/build/.local/share/opencode/auth.json": "deny",
            },
          },
        },
      },
    });
    // A release that cannot carry deny paths is refused rather than run open.
    const older = await guardedOnServer("0.168.0");
    expect(Exit.isFailure(older.started)).toBe(true);
    expect(older.thread).toBeUndefined();
  });

  it("refuses Codex on a server when no sign-in list was read for the login", async () => {
    const f = fixture({ version: "0.170.0" });
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      makeCodexDriver(f.options({ platform: "linux" }))
        .acquire({
          instanceId,
          projectRoot,
          mode: "code",
          serverPlacement: {
            serverName: "devbox",
            start: () => ({ status: "unreachable", message: "Not reached." }),
            run: async () => ({ status: "unreachable", message: "Not reached." }),
          },
        })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    const started = await Effect.runPromiseExit(
      connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        strict: false,
      }),
    );
    await Effect.runPromise(Scope.close(scope, Exit.void));
    expect(Exit.isFailure(started)).toBe(true);
    expect(f.calls.find(({ method }) => method === "thread/start")).toBeUndefined();
  });
  it("starts Full access for Codex on a server with no sign-in list, since it runs no sandbox there", async () => {
    const f = fixture({ version: "0.170.0" });
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      makeCodexDriver(f.options({ platform: "linux" }))
        .acquire({
          instanceId,
          projectRoot,
          mode: "code",
          serverPlacement: {
            serverName: "devbox",
            start: () => ({ status: "unreachable", message: "Not reached." }),
            run: async () => ({ status: "unreachable", message: "Not reached." }),
          },
        })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    const started = await Effect.runPromiseExit(
      connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "full-access",
        strict: false,
      }),
    );
    await Effect.runPromise(Scope.close(scope, Exit.void));
    expect(Exit.isSuccess(started)).toBe(true);
  });

  it("refuses Plan for Codex on a server, whose read-only sandbox cannot deny the login's other sign-ins", async () => {
    const f = fixture({
      version: "0.170.0",
      serverSignIns: { denied: ["/home/build/.claude/.credentials.json"], allowed: [] },
    });
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      makeCodexDriver(f.options({ platform: "linux" }))
        .acquire({
          instanceId,
          projectRoot,
          mode: "code",
          serverPlacement: {
            serverName: "devbox",
            start: () => ({ status: "unreachable", message: "Not reached." }),
            run: async () => ({ status: "unreachable", message: "Not reached." }),
          },
        })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    const started = await Effect.runPromiseExit(
      connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "plan",
        strict: false,
      }),
    );
    await Effect.runPromise(Scope.close(scope, Exit.void));
    expect(Exit.isFailure(started)).toBe(true);
    expect(String(Exit.isFailure(started) ? Cause.pretty(started.cause) : "")).toContain(
      "Plan access can't run Codex on devbox",
    );
    expect(f.calls.find(({ method }) => method === "thread/start")).toBeUndefined();
  });

  it("tells Codex its sandbox has network when the launch took no egress proxy", () => {
    // Network limits are off by default, so the process keeps open network;
    // `restricted` would tell the model it has none.
    expect(codexTurnExecutionSettings("approval-gated", false, false, true).sandboxPolicy).toEqual({
      type: "externalSandbox",
      networkAccess: "enabled",
    });
    expect(codexTurnExecutionSettings("approval-gated", false, false, false).sandboxPolicy).toEqual(
      { type: "externalSandbox", networkAccess: "restricted" },
    );
  });

  it("carries the posture into a turn on a thread created under an older one", async () => {
    // `thread/start` settles a thread once, and codex-cli 0.154.0 accepts
    // `approvalPolicy`/`sandbox` on `thread/resume` while keeping what the
    // thread was created with — measured: a thread started `workspace-write`
    // and resumed `read-only` still wrote in-root without asking. So a thread
    // created before this mapping changed only comes under it if every turn
    // re-asserts it, which `sandboxPolicy` is documented to do for "this turn
    // and subsequent turns".
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await Effect.runPromise(
      acquired.connection.resume({
        sessionId,
        resumeCursor: { driverKind: "codex", value: "thread-existing" },
        executionPolicy: "approval-gated",
      }),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "Write a file.", attachments: [], tools: [] }),
    );
    expect(f.calls.find(({ method }) => method === "turn/start")?.input).toMatchObject({
      approvalPolicy: "untrusted",
      sandboxPolicy: { type: "externalSandbox", networkAccess: "restricted" },
    });
    await acquired.close();
  });

  it.each([
    ["full-access", "never", { type: "dangerFullAccess" }],
    ["approval-gated", "untrusted", { type: "externalSandbox", networkAccess: "restricted" }],
    ["auto-accept-edits", "untrusted", { type: "externalSandbox", networkAccess: "restricted" }],
    ["plan", "never", { type: "externalSandbox", networkAccess: "restricted" }],
  ] as const)("re-asserts %s authority on every turn", (policy, approvalPolicy, sandboxPolicy) => {
    expect(codexTurnExecutionSettings(policy)).toEqual({
      approvalPolicy,
      sandboxPolicy,
      approvalsReviewer: "user",
    });
  });

  it("routes approvals back to the user rather than leaving the reviewer set", () => {
    // Codex documents `approvalsReviewer` as an override for "this thread and
    // subsequent turns", so omitting it keeps whatever the thread was last
    // told. A thread that once delegated would still route to the reviewer
    // after taint, after the user turns delegation off, or on a resume under a
    // posture that must not delegate — with the host never seeing the request.
    // Every path states the value, so the absence of delegation is sent rather
    // than implied.
    for (const policy of ["full-access", "approval-gated", "auto-accept-edits", "plan"] as const) {
      expect(codexExecutionSettings(policy).approvalsReviewer).toBe("user");
      expect(codexTurnExecutionSettings(policy).approvalsReviewer).toBe("user");
      expect(codexExecutionSettings(policy, false).approvalsReviewer).toBe("user");
    }
    expect(codexTurnExecutionSettings("approval-gated", true).approvalsReviewer).toBe(
      "auto_review",
    );
  });

  it("runs Auto as Codex's own Auto, on request with Codex's reviewer inside Octant's sandbox", () => {
    // Codex's own Auto is `on-request` with its reviewer; under the external
    // sandbox Octant names, commands then run unasked inside Octant's wall.
    expect(codexExecutionSettings("approval-gated", true)).toEqual({
      approvalPolicy: "on-request",
      sandbox: "read-only",
      approvalsReviewer: "auto_review",
    });
    expect(codexTurnExecutionSettings("approval-gated", true)).toEqual({
      approvalPolicy: "on-request",
      sandboxPolicy: { type: "externalSandbox", networkAccess: "restricted" },
      approvalsReviewer: "auto_review",
    });
  });

  it("keeps Ask first asking for every command once the reviewer is withdrawn", () => {
    expect(codexExecutionSettings("approval-gated", false)).toEqual({
      approvalPolicy: "untrusted",
      sandbox: "read-only",
      approvalsReviewer: "user",
    });
  });

  it("keeps Accept edits asking for commands even when its prompts go to the reviewer", () => {
    // Auto is `approval-gated` with the reviewer; Accept edits with it still
    // reads as Accept edits, so its commands keep asking.
    expect(codexExecutionSettings("auto-accept-edits", true)).toEqual({
      approvalPolicy: "untrusted",
      sandbox: "read-only",
      approvalsReviewer: "auto_review",
    });
  });

  it("starts an Auto thread on request with Codex's reviewer", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await Effect.runPromise(
      acquired.connection.resume({
        sessionId,
        resumeCursor: { driverKind: "codex", value: "thread-existing" },
        executionPolicy: "approval-gated",
        autoApprove: true,
      }),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "Run the tests.", attachments: [], tools: [] }),
    );
    expect(f.calls.find(({ method }) => method === "turn/start")?.input).toMatchObject({
      approvalPolicy: "on-request",
      approvalsReviewer: "auto_review",
      sandboxPolicy: { type: "externalSandbox", networkAccess: "restricted" },
    });
    await acquired.close();
  });

  it.each([
    ["full-access", "never", "danger-full-access"],
    ["approval-gated", "untrusted", "read-only"],
    ["auto-accept-edits", "untrusted", "read-only"],
    ["plan", "never", "read-only"],
  ] as const)(
    "starts %s with only the Project root and exact authority",
    async (policy, approvalPolicy, sandbox) => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()));
      await startSession(acquired.connection, sessionId, policy);
      expect(f.calls.find(({ method }) => method === "thread/start")?.input).toEqual({
        cwd: projectRoot,
        model: "gpt-5.4",
        approvalPolicy,
        sandbox,
        approvalsReviewer: "user",
        config: {
          web_search: "disabled",
          skills: { config: [] },
          // Plan records no trust; every other level tells Codex the Project is trusted.
          ...(policy === "plan" ? {} : { projects: { [projectRoot]: { trust_level: "trusted" } } }),
        },
      });
      await acquired.close();
    },
  );

  it.each([
    ["command", commandApproval, true, "current-session", "acceptForSession"],
    ["command", commandApproval, true, "project-default", "accept"],
    ["command", commandApproval, false, "current-session", "decline"],
    ["file change", fileApproval, true, "current-session", "acceptForSession"],
    ["file change", fileApproval, true, "project-default", "accept"],
    ["file change", fileApproval, false, "current-session", "decline"],
  ] as const)(
    "maps %s approval responses",
    async (_name, makeRequest, approved, persistence, decision) => {
      const f = fixture();
      const acquired = await acquireConnection(
        makeCodexDriver(f.options({ permissionPersistence: () => persistence })),
      );
      await startSession(acquired.connection);
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "approval", attachments: [], tools: [] }),
      );
      const asked = raisedApproval(acquired.connection);
      f.emit(fileChangeStarted());
      f.emit(makeRequest());
      await expect(asked).resolves.toMatchObject({
        kind: "approval-request",
        requestId: "request-1",
        description: "Approval is required for this action.",
      });
      await Effect.runPromise(
        acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved }),
      );
      expect(f.calls.at(-1)).toEqual({
        method: "approval/respond",
        input: {
          providerRequestId: expect.anything(),
          result: { decision },
        },
      });
      await acquired.close();
    },
  );

  it.each([
    ["command", commandApproval],
    ["file change", fileApproval],
  ] as const)(
    "accepts a one-call %s answer for that call only, even under current-session persistence",
    async (_name, makeRequest) => {
      const f = fixture();
      const acquired = await acquireConnection(
        makeCodexDriver(f.options({ permissionPersistence: () => "current-session" })),
      );
      await startSession(acquired.connection);
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "approval", attachments: [], tools: [] }),
      );
      const event = takeEvents(acquired.connection, 1);
      f.emit(makeRequest());
      await event;
      await Effect.runPromise(
        acquired.connection.answerApproval({
          sessionId,
          requestId: "request-1",
          approved: true,
          scope: "once",
        }),
      );
      expect(f.calls.at(-1)?.input).toMatchObject({ result: { decision: "accept" } });
      await acquired.close();
    },
  );

  it.each([
    ["command", commandApproval],
    ["file change", fileApproval],
  ] as const)(
    "keeps a %s approval for the session when the thread does, whatever the host default",
    async (_name, makeRequest) => {
      await expect(
        runApprovalAnswerConformance({
          remembersForSession: true,
          pending: async (hostDefault) => {
            const f = fixture();
            const acquired = await acquireConnection(
              makeCodexDriver(f.options({ permissionPersistence: () => hostDefault })),
            );
            await startSession(acquired.connection);
            await Effect.runPromise(
              acquired.connection.send({ sessionId, prompt: "ask", attachments: [], tools: [] }),
            );
            const raised = raisedApproval(acquired.connection);
            f.emit(fileChangeStarted());
            f.emit(makeRequest());
            const { sessionAnswer } = await raised;
            return {
              ...(sessionAnswer === undefined ? {} : { sessionAnswer }),
              connection: acquired.connection,
              sessionId,
              requestId: "request-1",
              remembered: () =>
                JSON.stringify(f.calls.at(-1)?.input).includes('"decision":"acceptForSession"'),
              close: acquired.close,
            };
          },
        }),
      ).resolves.toMatchObject({ sessionAnswerRemembered: true });
    },
  );

  // Under Strict such an escalation stays one command; see "answers an
  // approval ... in Codex's own sandbox" and the Windows Strict tests.
  it("keeps an escalation from Codex's own sandbox for the session outside Strict when the thread keeps answers, as Codex itself does", async () => {
    await expect(
      runApprovalAnswerConformance({
        remembersForSession: true,
        pending: async (hostDefault) => {
          const f = fixture();
          const acquired = await acquireConnection(
            makeCodexDriver(f.options({ permissionPersistence: () => hostDefault })),
            "code",
          );
          await Effect.runPromise(
            acquired.connection.start({
              sessionId,
              modelId: "gpt-5.4" as never,
              executionPolicy: "approval-gated",
              strict: false,
            }),
          );
          await Effect.runPromise(
            acquired.connection.send({ sessionId, prompt: "ask", attachments: [], tools: [] }),
          );
          const event = takeEvents(acquired.connection, 1);
          f.emit(commandApproval());
          const [asked] = await event;
          return {
            ...(asked?.kind === "approval-request" && asked.sessionAnswer !== undefined
              ? { sessionAnswer: asked.sessionAnswer }
              : {}),
            connection: acquired.connection,
            sessionId,
            requestId: "request-1",
            remembered: () =>
              JSON.stringify(f.calls.at(-1)?.input).includes('"decision":"acceptForSession"'),
            close: acquired.close,
          };
        },
      }),
    ).resolves.toMatchObject({ sessionAnswerRemembered: true });
  });

  it("never gives a thread that keeps no answers the idle process that remembers the session's", async () => {
    const registry = new ProviderRuntimeRegistry();
    const f = fixture();
    const driver = makeCodexDriver(f.options({ runtimeRegistry: registry, idleLeaseMs: 60_000 }));
    const turn = async (permissionPersistence: "current-session" | "project-default") => {
      const scope = await Effect.runPromise(Scope.make());
      const connection = await Effect.runPromise(
        driver
          .acquire({ instanceId, projectRoot, mode: "code", permissionPersistence })
          .pipe(Effect.provideService(Scope.Scope, scope)),
      );
      await startSession(connection);
      await Effect.runPromise(connection.stop(sessionId));
      await Effect.runPromise(Scope.close(scope, Exit.void));
      return f.startCount();
    };
    expect(await turn("current-session")).toBe(1);
    // The next turn of the same setting reuses the idle process.
    expect(await turn("current-session")).toBe(1);
    expect(await turn("project-default")).toBe(2);
    await registry.closeAll();
  });

  describe("Codex's own sandbox under Octant's permissions profile", () => {
    const extra = "/tmp/octant-codex-extra";
    // The host resolves the list; the driver reads no protected-file state.
    const protectedSignIns = () => [
      "/home/person/.claude/.credentials.json",
      "/home/person/.codex/auth.json",
      "/data/providers",
    ];
    const run = async (input: {
      readonly strict?: boolean;
      readonly version?: string;
      readonly resume?: true;
    }) => {
      const f = fixture({ version: input.version ?? "0.169.0" });
      const acquired = await acquireConnection(
        makeCodexDriver(
          f.options({
            platform: "darwin",
            protectedSignIns,
            openEnvironment: () => ({ CODEX_HOME: "/data/providers/codex-account" }),
          }),
        ),
        "code",
        [extra],
      );
      const posture = {
        sessionId,
        executionPolicy: "approval-gated" as const,
        ...(input.strict === undefined ? {} : { strict: input.strict }),
      };
      await Effect.runPromise(
        input.resume === true
          ? acquired.connection.resume({
              ...posture,
              resumeCursor: { driverKind: "codex", value: "thread-existing" },
            })
          : acquired.connection.start({ ...posture, modelId: "gpt-5.4" as never }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "go", attachments: [], tools: [] }),
      );
      await acquired.close();
      return {
        thread: f.calls.find(({ method }) => ["thread/start", "thread/resume"].includes(method))
          ?.input,
        turn: f.calls.find(({ method }) => method === "turn/start")?.input,
      };
    };

    it("refuses other providers' sign-ins inside Codex's own sandbox outside Strict", async () => {
      const { thread, turn } = await run({ strict: false });
      expect(thread).toMatchObject({ permissions: CODEX_OCTANT_PROFILE });
      expect(thread).not.toHaveProperty("sandbox");
      expect(thread).toMatchObject({
        config: {
          default_permissions: CODEX_OCTANT_PROFILE,
          permissions: {
            [CODEX_OCTANT_PROFILE]: {
              extends: ":workspace",
              filesystem: {
                [projectRoot]: "write",
                [extra]: "write",
                "/home/person/.claude/.credentials.json": "deny",
                "/home/person/.codex/auth.json": "deny",
                "/data/providers": "deny",
                // The account's own home stays reachable inside Octant's folder.
                "/data/providers/codex-account": "write",
              },
            },
          },
        },
      });
      // Each turn restates the profile instead of the built-in sandbox, which
      // would replace it.
      expect(turn).toMatchObject({ permissions: CODEX_OCTANT_PROFILE });
      expect(turn).not.toHaveProperty("sandboxPolicy");
    });

    it("restates the profile when a thread is resumed outside Strict", async () => {
      const { thread } = await run({ strict: false, resume: true });
      expect(thread).toMatchObject({
        threadId: "thread-existing",
        permissions: CODEX_OCTANT_PROFILE,
        config: {
          default_permissions: CODEX_OCTANT_PROFILE,
          permissions: { [CODEX_OCTANT_PROFILE]: { extends: ":workspace" } },
        },
      });
    });

    it("keeps Octant's profile under Strict and the built-in sandbox before profiles", async () => {
      for (const input of [{}, { strict: false, version: "0.168.0" }]) {
        const { thread, turn } = await run(input);
        expect(thread).not.toHaveProperty("permissions");
        expect(JSON.stringify(thread)).not.toContain(CODEX_OCTANT_PROFILE);
        expect(turn).toHaveProperty("sandboxPolicy");
        expect(turn).not.toHaveProperty("permissions");
      }
    });
  });

  describe("Codex's own Project configuration", () => {
    const trustedSetup = {
      subagents: true,
      webTools: true,
      skills: true,
      toolServers: true,
      hooks: true,
      projectCode: true,
    } as const;
    const extra = "/tmp/octant-codex-extra";
    const startWith = async (input: {
      readonly executionPolicy: "approval-gated" | "plan";
      readonly strict?: boolean;
      readonly projectCode: boolean;
    }) => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()), "work", [extra]);
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: input.executionPolicy,
          ...(input.strict === undefined ? {} : { strict: input.strict }),
          nativeSetup: { ...trustedSetup, projectCode: input.projectCode },
        }),
      );
      await acquired.close();
      return f.calls.find(({ method }) => method === "thread/start")?.input;
    };

    it.each([
      ["outside Strict", { executionPolicy: "approval-gated", strict: false, projectCode: true }],
      [
        "for an account whose setup carries no Project code",
        { executionPolicy: "approval-gated", strict: false, projectCode: false },
      ],
      ["under Strict", { executionPolicy: "approval-gated", projectCode: false }],
    ] as const)(
      "tells Codex the Project and its extra folders are trusted %s, so it never trusts them by itself",
      async (_name, input) => {
        expect(await startWith(input)).toMatchObject({
          config: {
            projects: {
              [projectRoot]: { trust_level: "trusted" },
              [extra]: { trust_level: "trusted" },
            },
          },
        });
      },
    );

    it("records no trust in Plan, whose read-only thread never trusts a folder by itself", async () => {
      for (const strict of [false, undefined]) {
        const thread = await startWith({
          executionPolicy: "plan",
          projectCode: false,
          ...(strict === undefined ? {} : { strict }),
        });
        expect(thread).not.toHaveProperty(["config", "projects"]);
        expect(JSON.stringify(thread)).not.toContain("untrusted");
      }
    });

    it("refuses a Strict thread whose Project holds .codex/config.toml until the person allows the Project's code", () => {
      const holds = (path: string) => path === join(projectRoot, ".codex", "config.toml");
      const refusal = (input: {
        readonly executionPolicy: "approval-gated" | "plan";
        readonly strict?: boolean;
        readonly projectCode?: boolean;
        readonly exists?: (path: string) => boolean;
      }) =>
        codexStrictProjectConfigRefusal({
          projectRoot,
          mode: "code",
          executionPolicy: input.executionPolicy,
          strict: input.strict,
          nativeSetup:
            input.projectCode === undefined
              ? undefined
              : { ...trustedSetup, projectCode: input.projectCode },
          exists: input.exists ?? holds,
        });
      expect(refusal({ executionPolicy: "approval-gated" })).toContain(".codex/config.toml");
      expect(refusal({ executionPolicy: "approval-gated", projectCode: false })).toContain(
        "Allow Project code",
      );
      // Confirmed, outside Strict, in Plan, or with no such file, it starts.
      expect(refusal({ executionPolicy: "approval-gated", projectCode: true })).toBeUndefined();
      expect(refusal({ executionPolicy: "approval-gated", strict: false })).toBeUndefined();
      expect(refusal({ executionPolicy: "plan" })).toBeUndefined();
      expect(refusal({ executionPolicy: "approval-gated", exists: () => false })).toBeUndefined();
    });

    it("fails the Strict session start in such a Project before any thread starts", async () => {
      const root = mkdtempSync(join(tmpdir(), "octant-codex-strict-config-"));
      try {
        mkdirSync(join(root, ".codex"));
        writeFileSync(join(root, ".codex", "config.toml"), 'model = "gpt-5.4"\n');
        const f = fixture();
        const scope = await Effect.runPromise(Scope.make());
        const connection = await Effect.runPromise(
          makeCodexDriver(f.options())
            .acquire({ instanceId, projectRoot: root, mode: "code" })
            .pipe(Effect.provideService(Scope.Scope, scope)),
        );
        const exit = await Effect.runPromiseExit(
          connection.start({
            sessionId,
            modelId: "gpt-5.4" as never,
            executionPolicy: "approval-gated",
          }),
        );
        await Effect.runPromise(Scope.close(scope, Exit.void));
        expect(Exit.isFailure(exit)).toBe(true);
        expect(JSON.stringify(exit)).toContain("Allow Project code");
        expect(f.calls.some(({ method }) => method === "thread/start")).toBe(false);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  });

  it.each(["approval-gated", "auto-accept-edits"] as const)(
    "runs %s in Codex's own workspace-write sandbox outside Strict and in Octant's profile under Strict",
    async (policy) => {
      const extra = "/tmp/octant-codex-extra";
      const turnFor = async (strict: boolean | undefined) => {
        const f = fixture();
        const acquired = await acquireConnection(makeCodexDriver(f.options()), "code", [extra]);
        await Effect.runPromise(
          acquired.connection.start({
            sessionId,
            modelId: "gpt-5.4" as never,
            executionPolicy: policy,
            ...(strict === undefined ? {} : { strict }),
          }),
        );
        await Effect.runPromise(
          acquired.connection.send({ sessionId, prompt: "go", attachments: [], tools: [] }),
        );
        await acquired.close();
        return {
          authority: f.authorities()[0],
          thread: f.calls.find(({ method }) => method === "thread/start")?.input,
          turn: f.calls.find(({ method }) => method === "turn/start")?.input,
        };
      };
      // Outside Strict Accept edits lets Codex decide when to ask, as its own
      // CLI does; Ask first keeps asking for every command it does not know.
      const openApprovals = policy === "auto-accept-edits" ? "on-request" : "untrusted";
      const open = await turnFor(false);
      expect(open.authority).toMatchObject({ kind: "thread", strict: false });
      expect(open.thread).toMatchObject({
        sandbox: "workspace-write",
        approvalPolicy: openApprovals,
      });
      expect(open.turn).toMatchObject({
        approvalPolicy: openApprovals,
        sandboxPolicy: {
          type: "workspaceWrite",
          writableRoots: [projectRoot, extra],
          // The fixture's process takes the egress proxy, so commands have no
          // network unless one is approved to leave the sandbox.
          networkAccess: false,
        },
      });
      for (const strict of [true, undefined]) {
        const held = await turnFor(strict);
        expect(held.authority).not.toHaveProperty("strict");
        // Under Octant's external sandbox `on-request` would run every command
        // unasked, so both levels keep `untrusted` there.
        expect(held.thread).toMatchObject({ sandbox: "read-only", approvalPolicy: "untrusted" });
        expect(held.turn).toMatchObject({
          approvalPolicy: "untrusted",
          sandboxPolicy: { type: "externalSandbox", networkAccess: "restricted" },
        });
      }
    },
  );

  it("keeps Plan and Chat in Octant's read-only profile outside Strict", () => {
    expect(codexRunsNativeSandbox({ mode: "code", executionPolicy: "plan", strict: false })).toBe(
      false,
    );
    expect(
      codexRunsNativeSandbox({ mode: "chat", executionPolicy: "approval-gated", strict: false }),
    ).toBe(false);
    expect(
      codexRunsNativeSandbox({ mode: "work", executionPolicy: "approval-gated", strict: false }),
    ).toBe(true);
    expect(
      codexRunsNativeSandbox({ mode: "work", executionPolicy: "full-access", strict: false }),
    ).toBe(false);
  });

  const windowsEnvironment = {
    USERPROFILE: "C:\\Users\\person",
    CODEX_HOME: "C:\\Users\\person\\.codex",
  };
  const windowsStrictStart = {
    sessionId,
    modelId: "gpt-5.4" as never,
    executionPolicy: "full-access",
    strict: true,
  } as const;

  it("runs Windows Strict at Full access in Codex's own sandbox with the protected files denied, a fresh process per session", async () => {
    const f = fixture({ version: "0.170.0" });
    const driver = makeCodexDriver({
      ...f.options({ environment: windowsEnvironment }),
      platform: "win32",
    });
    const first = await acquireConnection(driver, "code");
    await Effect.runPromise(first.connection.start(windowsStrictStart));
    await Effect.runPromise(
      first.connection.send({ sessionId, prompt: "first", attachments: [], tools: [] }),
    );
    await first.close();
    const second = await acquireConnection(driver, "code");
    await Effect.runPromise(second.connection.start(windowsStrictStart));
    await second.close();

    expect(f.authorities()).toHaveLength(2);
    expect(f.calls.filter(({ method }) => method === "windowsSandbox/readiness")).toHaveLength(2);
    const threadStart = f.calls.find(({ method }) => method === "thread/start")?.input as {
      readonly config: { readonly permissions: Record<string, CodexPermissionProfile> };
    };
    expect(threadStart).toMatchObject({
      approvalPolicy: "never",
      permissions: CODEX_OCTANT_PROFILE,
    });
    expect(threadStart).not.toHaveProperty("sandbox");
    const filesystem = threadStart.config.permissions[CODEX_OCTANT_PROFILE]?.filesystem ?? {};
    expect(filesystem[projectRoot]).toBe("write");
    // Every protected store is denied to Codex's commands, its own sign-in too.
    expect(filesystem["C:\\users\\person\\.codex\\auth.json"]).toBe("deny");
    expect(filesystem["C:\\users\\person\\.aws\\credentials"]).toBe("deny");
    expect(filesystem["C:\\users\\person\\.ssh"]).toBe("deny");
    expect(
      Object.keys(filesystem).some(
        (path) =>
          path.startsWith("C:\\users\\person\\appdata\\local\\") && path.includes("Cookies"),
      ),
    ).toBe(true);
    expect(f.calls.find(({ method }) => method === "turn/start")?.input).toMatchObject({
      approvalPolicy: "never",
      permissions: CODEX_OCTANT_PROFILE,
    });
  });

  it("refuses Windows Strict by name when Codex's own sandbox is not set up, and never starts a thread", async () => {
    for (const [readiness, message] of [
      ["updateRequired", WINDOWS_STRICT_CODEX_SANDBOX_SETUP_REFUSAL],
      ["notConfigured", WINDOWS_STRICT_CODEX_SANDBOX_SETUP_REFUSAL],
      ["unsupported", WINDOWS_STRICT_CODEX_SANDBOX_UNSUPPORTED_REFUSAL],
    ] as const) {
      const f = fixture({ version: "0.170.0", windowsSandboxReadiness: readiness });
      const acquired = await acquireConnection(
        makeCodexDriver({
          ...f.options({ environment: windowsEnvironment }),
          platform: "win32",
        }),
        "code",
      );
      const result = await Effect.runPromise(
        Effect.result(acquired.connection.start(windowsStrictStart)),
      );
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { category: "incompatible", message },
      });
      expect(f.calls.some(({ method }) => method === "thread/start")).toBe(false);
      await acquired.close();
    }
  });

  it("runs Codex's review under Windows Strict in the session's profile, so protected files stay denied to the reviewer", async () => {
    const f = fixture({ version: "0.170.0" });
    const acquired = await acquireConnection(
      makeCodexDriver({ ...f.options({ environment: windowsEnvironment }), platform: "win32" }),
      "code",
    );
    await Effect.runPromise(acquired.connection.start(windowsStrictStart));
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "/review", attachments: [], tools: [] }),
    );
    const review = f.calls.filter(({ method }) => method === "thread/start")[1]?.input as {
      readonly config: {
        readonly default_permissions?: string;
        readonly permissions?: Record<string, CodexPermissionProfile>;
      };
    };
    expect(review).toMatchObject({
      approvalPolicy: "never",
      permissions: CODEX_OCTANT_PROFILE,
      config: { default_permissions: CODEX_OCTANT_PROFILE },
      ephemeral: true,
    });
    expect(review).not.toHaveProperty("sandbox");
    expect(
      review.config.permissions?.[CODEX_OCTANT_PROFILE]?.filesystem[
        "C:\\users\\person\\.aws\\credentials"
      ],
    ).toBe("deny");
    await acquired.close();
  });

  it("refuses Windows Strict on a Codex too old to take the protected-file list", async () => {
    const f = fixture({ version: "0.168.0" });
    const acquired = await acquireConnection(
      makeCodexDriver({ ...f.options({ environment: windowsEnvironment }), platform: "win32" }),
      "code",
    );
    const result = await Effect.runPromise(
      Effect.result(acquired.connection.start(windowsStrictStart)),
    );
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: {
        category: "incompatible",
        message: expect.stringMatching(/Update Codex to 0\.169\.0/u),
      },
    });
    expect(f.calls.some(({ method }) => method === "thread/start")).toBe(false);
    await acquired.close();
  });

  it("runs Codex's own sandbox for Work and Code outside Strict and keeps Octant's profile under Strict or a chosen sandbox", () => {
    for (const mode of ["work", "code"] as const) {
      for (const executionPolicy of ["approval-gated", "auto-accept-edits"] as const) {
        expect(codexRunsNativeSandbox({ mode, executionPolicy, strict: false })).toBe(true);
        expect(codexRunsNativeSandbox({ mode, executionPolicy, strict: true })).toBe(false);
        // A caller that never resolved Strict keeps Octant's profile.
        expect(codexRunsNativeSandbox({ mode, executionPolicy })).toBe(false);
        expect(
          codexRunsNativeSandbox({
            mode,
            executionPolicy,
            strict: false,
            sandboxPolicySelected: true,
          }),
        ).toBe(false);
        expect(
          codexRunsNativeSandbox({ mode, executionPolicy, strict: false, fullAccessSandbox: true }),
        ).toBe(false);
      }
    }
  });

  it("runs Reviewed's escalation past Codex's reviewer in its own sandbox outside Strict", () => {
    const native = { kind: "native", writableRoots: [projectRoot] } as const;
    expect(codexTurnExecutionSettings("approval-gated", true, false, true, native)).toEqual({
      approvalPolicy: "on-request",
      approvalsReviewer: "auto_review",
      sandboxPolicy: { type: "workspaceWrite", writableRoots: [projectRoot], networkAccess: true },
    });
  });

  it.each([
    ["kept for the session", undefined, "acceptForSession"],
    ["given for one call", "once", "accept"],
  ] as const)(
    "answers an approval %s in Codex's own sandbox with Codex's own decision for it",
    async (_answer, scope, decision) => {
      const f = fixture();
      const acquired = await acquireConnection(
        makeCodexDriver(f.options({ permissionPersistence: () => "current-session" })),
        "code",
      );
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "approval", attachments: [], tools: [] }),
      );
      const event = takeEvents(acquired.connection, 1);
      f.emit(commandApproval());
      await expect(event).resolves.toMatchObject([{ kind: "approval-request" }]);
      await Effect.runPromise(
        acquired.connection.answerApproval({
          sessionId,
          requestId: "request-1",
          approved: true,
          ...(scope === undefined ? {} : { scope }),
        }),
      );
      expect(f.calls.at(-1)?.input).toMatchObject({ result: { decision } });
      await acquired.close();
    },
  );

  it("never shares one Codex process between a Strict and a non-Strict session", async () => {
    const registry = new ProviderRuntimeRegistry();
    const f = fixture();
    const driver = makeCodexDriver(f.options({ runtimeRegistry: registry }));
    const first = await acquireConnection(driver, "code");
    const second = await acquireConnection(driver, "code");
    await Effect.runPromise(
      first.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "full-access",
      }),
    );
    await Effect.runPromise(
      second.connection.start({
        sessionId: secondSessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "full-access",
        strict: false,
      }),
    );
    expect(f.startCount()).toBe(2);
    // A connection leased for one cannot then serve the other.
    const refused = await Effect.runPromise(
      Effect.result(
        first.connection.start({
          sessionId: decodeProviderSessionId("90000000-0000-4000-8000-000000000063"),
          modelId: "gpt-5.4" as never,
          executionPolicy: "full-access",
          strict: false,
        }),
      ),
    );
    expect(refused._tag === "Failure" ? refused.failure.category : undefined).toBe("unauthorized");
    await first.close();
    await second.close();
  });

  it("runs Codex's own review read-only on a thread of its own and shows its findings as a review result", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "work");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        strict: false,
      }),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "/review", attachments: [], tools: [] }),
    );
    const threadStarts = f.calls.filter(({ method }) => method === "thread/start");
    expect(threadStarts[1]?.input).toMatchObject({
      cwd: projectRoot,
      approvalPolicy: "never",
      sandbox: "read-only",
      ephemeral: true,
    });
    expect(f.calls.find(({ method }) => method === "review/start")?.input).toEqual({
      threadId: "thread-2",
      target: { type: "uncommittedChanges" },
      delivery: "inline",
    });
    expect(f.calls.some(({ method }) => method === "turn/start")).toBe(false);
    const events = takeEvents(acquired.connection, 2);
    f.emit(
      notification("item/completed", {
        threadId: "thread-2",
        turnId: "review-turn",
        item: {
          type: "exitedReviewMode",
          id: "review-1",
          review: "- src/auth.ts: token is logged",
        },
        completedAtMs: 20,
      }),
    );
    f.emit(
      notification("turn/completed", {
        threadId: "thread-2",
        turn: { id: "review-turn", status: "completed" },
      }),
    );
    const [findings, completed] = await events;
    expect(findings).toMatchObject({ kind: "text-delta" });
    expect(findings?.kind === "text-delta" ? findings.text : "").toContain(
      "**Codex review**\n\n- src/auth.ts: token is logged",
    );
    // The session's own thread stays the one a later turn resumes.
    expect(completed).toMatchObject({
      kind: "completed",
      resumeCursor: { driverKind: "codex", value: "thread-1" },
    });
    expect(completed).not.toHaveProperty("nativeAnchor");
    await acquired.close();
  });

  it("interrupts an active turn and cleans up a review thread registration on stop()", async () => {
    const f = fixture({ version: "0.162.1" });
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "work");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        strict: false,
      }),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "/review", attachments: [], tools: [] }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));

    expect(f.calls.find(({ method }) => method === "turn/interrupt")?.input).toEqual({
      threadId: "thread-2",
      turnId: "review-turn",
    });

    // Late notifications on the stopped review thread are ignored instead of leaking into another session.
    const seen: Array<ProviderRuntimeEvent> = [];
    const collector = Effect.runFork(
      Effect.scoped(
        Effect.gen(function* () {
          const stream = yield* acquired.connection.subscribe;
          yield* Stream.runForEach(stream, (event) => Effect.sync(() => seen.push(event)));
        }),
      ),
    );
    f.emit(
      notification("item/completed", {
        threadId: "thread-2",
        turnId: "review-turn",
        item: { type: "exitedReviewMode", id: "review-late", review: "stale" },
        completedAtMs: 20,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    await Effect.runPromise(Fiber.interrupt(collector));
    expect(seen).toEqual([]);
    await acquired.close();
  });

  const startOutsideStrict = async (
    f: ReturnType<typeof fixture>,
    tools: ReadonlyArray<ProviderToolDefinition> = [],
  ) => {
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "work");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        strict: false,
        tools,
      }),
    );
    return acquired;
  };
  const finishReview = (f: ReturnType<typeof fixture>, review: string) => {
    f.emit(
      notification("item/completed", {
        threadId: "thread-2",
        turnId: "review-turn",
        item: { type: "exitedReviewMode", id: "review-1", review },
        completedAtMs: 20,
      }),
    );
    f.emit(
      notification("turn/completed", {
        threadId: "thread-2",
        turn: { id: "review-turn", status: "completed" },
      }),
    );
  };

  it("puts what a /review turn carries into the session's own thread before the review starts", async () => {
    const f = fixture();
    const tool = { name: "octant_canvas", description: "Draw a chart", inputSchema: {} };
    const acquired = await startOutsideStrict(f, [tool]);
    const [line] = appToolHostLines([tool]);
    if (line === undefined) throw new Error("Missing artifact guide");
    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "/review",
        context: [
          { kind: "user-message", text: "From the planner: check the parser too." },
          { kind: "instructions", text: line.text, tool: line.tool },
          { kind: "instructions", text: "An unavailable tool.", tool: "octant_browser" },
        ],
        attachments: [],
        tools: [tool],
      }),
    );
    const methods = f.calls.map(({ method }) => method);
    const injected = f.calls.find(({ method }) => method === "thread/inject_items");
    expect(injected?.input).toMatchObject({
      threadId: "thread-1",
      items: expect.arrayContaining([
        expect.objectContaining({
          role: "developer",
          content: expect.arrayContaining([
            expect.objectContaining({ text: expect.stringContaining(line.text) }),
          ]),
        }),
      ]),
    });
    expect(JSON.stringify(injected?.input)).toContain("From the planner: check the parser too.");
    expect(JSON.stringify(injected?.input)).not.toContain("An unavailable tool.");
    expect(methods.indexOf("thread/inject_items")).toBeLessThan(methods.indexOf("review/start"));
    await acquired.close();
  });

  it("hands the images a /review turn carries to the session's own thread and still reviews", async () => {
    // A model that takes images, so the turn's attachment passes validation.
    const f = fixture({
      modelPages: [{ data: [model("gpt-5.4", ["text", "image"])], nextCursor: null }],
    });
    const registry = new ProviderRuntimeRegistry();
    const driver = makeCodexDriver(f.options({ runtimeRegistry: registry }));
    registry.setObservedState(await Effect.runPromise(Effect.scoped(driver.probe({ instanceId }))));
    const acquired = await acquireConnection(driver, "work");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        strict: false,
      }),
    );
    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "/review",
        attachments: [
          {
            attachmentId: "attachment-1",
            displayName: "diagram.png",
            mediaType: "image/png",
            bytes: new Uint8Array([1, 2, 3]),
          },
        ],
        tools: [],
      }),
    );
    const methods = f.calls.map(({ method }) => method);
    expect(methods.indexOf("thread/inject_items")).toBeLessThan(methods.indexOf("review/start"));
    expect(f.calls.find(({ method }) => method === "thread/inject_items")?.input).toEqual({
      threadId: "thread-1",
      items: [
        {
          type: "message",
          role: "user",
          content: [{ type: "input_image", image_url: "data:image/png;base64,AQID" }],
        },
      ],
    });
    await acquired.close();
  });

  it("records the review's request and findings in the session's thread before the turn completes", async () => {
    const f = fixture();
    const acquired = await startOutsideStrict(f);
    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "/review the auth changes",
        attachments: [],
        tools: [],
      }),
    );
    const events = takeEvents(acquired.connection, 2);
    finishReview(f, "- src/auth.ts: token is logged");
    const [, completed] = await events;
    expect(completed).toMatchObject({ kind: "completed" });
    const recorded = f.calls.filter(({ method }) => method === "thread/inject_items");
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.input).toMatchObject({
      threadId: "thread-1",
      items: [
        { type: "message", role: "user" },
        {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "- src/auth.ts: token is logged" }],
        },
      ],
    });
    expect(JSON.stringify(recorded[0]?.input)).toContain("the auth changes");
    await acquired.close();
  });

  it("completes the review with a note when its findings cannot reach the session's thread", async () => {
    const f = fixture({
      threadInjectItems: async () => {
        throw new CodexRpcClientFailure("remote", "refused", { remoteCode: -32600 });
      },
    });
    const acquired = await startOutsideStrict(f);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "/review", attachments: [], tools: [] }),
    );
    const events = takeEvents(acquired.connection, 3);
    finishReview(f, "- a finding");
    const [findings, note, ended] = await events;
    expect(findings?.kind === "text-delta" ? findings.text : "").toContain("- a finding");
    expect(note?.kind === "text-delta" ? note.text : "").toContain("follow-up turn will not see");
    expect(ended).toMatchObject({ kind: "completed" });
    // The note keeps the turn's events in order, the completion last.
    expect(ended?.sequence).toBe((note?.sequence ?? 0) + 1);
    await acquired.close();
  });

  it("still reviews on a release without thread/inject_items and sends what the turn carried with the next one", async () => {
    const f = fixture({
      threadInjectItems: async () => {
        throw new CodexRpcClientFailure("remote", "unknown method", { remoteCode: -32601 });
      },
    });
    const driver = makeCodexDriver(f.options());
    const acquired = await acquireConnection(driver, "work");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        strict: false,
      }),
    );
    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "/review",
        context: [{ kind: "user-message", text: "From the planner: check the parser too." }],
        attachments: [],
        tools: [],
      }),
    );
    expect(f.calls.some(({ method }) => method === "review/start")).toBe(true);
    const events = takeEvents(acquired.connection, 4);
    finishReview(f, "- src/parser.ts: off by one");
    const [carriedNote, , unrecordedNote, completed] = await events;
    expect(carriedNote?.kind === "text-delta" ? carriedNote.text : "").toContain(
      "go with your next message",
    );
    expect(unrecordedNote?.kind === "text-delta" ? unrecordedNote.text : "").toContain(
      "follow-up turn will not see",
    );
    expect(completed).toMatchObject({ kind: "completed" });
    // The thread's next turn, in a session of its own, carries the message.
    await Effect.runPromise(acquired.connection.stop(sessionId));
    await Effect.runPromise(
      acquired.connection.resume({
        sessionId: secondSessionId,
        resumeCursor: { driverKind: "codex", value: "thread-1" },
        executionPolicy: "approval-gated",
        strict: false,
      }),
    );
    await Effect.runPromise(
      acquired.connection.send({
        sessionId: secondSessionId,
        prompt: "fix it",
        attachments: [],
        tools: [],
      }),
    );
    const turn = f.calls.find(({ method }) => method === "turn/start");
    expect(turn?.input).toMatchObject({ threadId: "thread-1" });
    expect(JSON.stringify(turn?.input)).toContain("From the planner: check the parser too.");
    await acquired.close();
  });

  it("leaves out a held standing block the next turn withdraws by restating, and keeps its waiting message", () => {
    const { input } = withHeldTurnInput(
      {
        sessionId,
        prompt: "fix it",
        context: [
          { kind: "instructions", text: PROVIDER_CONTEXT_RESTATED },
          { kind: "instructions", text: "Octant's rules" },
        ],
        attachments: [],
        tools: [],
      },
      {
        context: [
          { kind: "skill-instructions", text: "A skill since switched off" },
          { kind: "user-message", text: "From the planner: check the parser too." },
        ],
        attachments: [],
      },
    );
    expect(input.context).toEqual([
      { kind: "user-message", text: "From the planner: check the parser too." },
      { kind: "instructions", text: PROVIDER_CONTEXT_RESTATED },
      { kind: "instructions", text: "Octant's rules" },
    ]);
  });

  it("keeps held images past the attachment limit waiting rather than dropping them", () => {
    const image = (id: number) => ({
      attachmentId: `attachment-${id}`,
      displayName: `image-${id}.png`,
      mediaType: "image/png",
      bytes: new Uint8Array([id]),
    });
    const own = Array.from({ length: 20 }, (_, index) => image(index));
    const held = Array.from({ length: 10 }, (_, index) => image(100 + index));
    const { input, deferred } = withHeldTurnInput(
      { sessionId, prompt: "fix it", attachments: own, tools: [] },
      { context: [], attachments: held },
    );
    // The turn's own attachments all go; held ones fill the room left.
    expect(input.attachments).toHaveLength(28);
    expect(input.attachments.slice(8)).toEqual(own);
    expect(deferred?.attachments.map(({ attachmentId }) => attachmentId)).toEqual(
      held.slice(8).map(({ attachmentId }) => attachmentId),
    );
  });

  it("passes the text after /review to Codex as the review's instructions", () => {
    expect(codexReviewRequest("/review  the auth changes ")).toEqual({
      type: "custom",
      instructions: "the auth changes",
    });
    expect(codexReviewRequest("/reviewer")).toBeUndefined();
    expect(codexReviewRequest("please /review")).toBeUndefined();
  });

  it.each([
    ["in Plan", "plan", false, undefined],
    ["under Strict", "approval-gated", undefined, undefined],
    ["at Full access that keeps the sandbox", "full-access", false, true],
  ] as const)(
    "starts Codex's review %s, inside Octant's sandbox with no sandbox of Codex's own",
    async (_name, executionPolicy, strict, fullAccessSandbox) => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy,
          ...(strict === undefined ? {} : { strict }),
          ...(fullAccessSandbox === undefined ? {} : { fullAccessSandbox }),
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "/review", attachments: [], tools: [] }),
      );
      const threadStarts = f.calls.filter(({ method }) => method === "thread/start");
      // Codex's own sandbox cannot start inside Octant's profile, which holds
      // the thread's level for the review: read-only in Plan.
      expect(threadStarts[1]?.input).toMatchObject({
        approvalPolicy: "never",
        sandbox: "danger-full-access",
        ephemeral: true,
      });
      expect(f.calls.find(({ method }) => method === "review/start")?.input).toEqual({
        threadId: "thread-2",
        target: { type: "uncommittedChanges" },
        delivery: "inline",
      });
      await acquired.close();
    },
  );

  it("does not start Codex's review in Chat, which has no Project", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "chat");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        strict: false,
      }),
    );
    const refused = await Effect.runPromise(
      Effect.result(
        acquired.connection.send({ sessionId, prompt: "/review", attachments: [], tools: [] }),
      ),
    );
    expect(refused._tag === "Failure" ? refused.failure.category : undefined).toBe("unsupported");
    expect(f.calls.some(({ method }) => method === "review/start")).toBe(false);
    await acquired.close();
  });

  it("defaults approval persistence to the current session", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "approval", attachments: [], tools: [] }),
    );
    const event = takeEvents(acquired.connection, 1);
    f.emit(commandApproval());
    await event;
    await Effect.runPromise(
      acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: true }),
    );
    expect(f.calls.at(-1)?.input).toMatchObject({ result: { decision: "acceptForSession" } });
    await acquired.close();
  });

  it.each(["current-session", "project-default"] as const)(
    "grants only the requested permission subset for one turn with %s persistence",
    async (persistence) => {
      const permissions = {
        network: { enabled: true },
        fileSystem: {
          read: [projectRoot],
          write: [`${projectRoot}/src`],
          entries: [
            {
              path: { type: "path" as const, path: `${projectRoot}/src` },
              access: "write" as const,
            },
          ],
        },
      };
      const f = fixture();
      const acquired = await acquireConnection(
        makeCodexDriver(f.options({ permissionPersistence: () => persistence })),
      );
      await startSession(acquired.connection);
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "permissions", attachments: [], tools: [] }),
      );
      const event = takeEvents(acquired.connection, 1);
      f.emit(permissionsApproval({ permissions }));
      // The yes lasts until the turn ends, so the card names all it opens and
      // says so, and it offers no longer answer.
      const [asked] = await event;
      expect(asked).toMatchObject({
        kind: "approval-request",
        action: "permissions",
        description: `Codex asks for wider access until this turn ends: to use the network; to read ${projectRoot}; to change ${projectRoot}/src.`,
      });
      expect(asked).not.toHaveProperty("sessionAnswer");
      await Effect.runPromise(
        acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: true }),
      );
      expect(f.calls.at(-1)?.input).toEqual({
        providerRequestId: "provider-permissions-request",
        result: { permissions, scope: "turn" },
      });
      await acquired.close();
    },
  );

  it.each([
    {
      asks: "folders beside the Project's",
      permissions: {
        network: null,
        fileSystem: {
          read: ["../shared"],
          write: ["/private/outside"],
          entries: [
            { path: { type: "special", value: { kind: "tmpdir" } }, access: "write" },
            { path: { type: "glob_pattern", pattern: "/etc/*.conf" }, access: "read" },
            { path: { type: "path", path: "/private/kept" }, access: "deny" },
          ],
        },
      },
      cwd: projectRoot,
      description:
        "Codex asks for access outside the Project's folders until this turn ends: to read /tmp/shared, /etc/*.conf; to change /private/outside, the temporary folder.",
    },
    {
      asks: "the network from a folder outside the Project",
      permissions: { network: { enabled: true }, fileSystem: null },
      cwd: "/private/outside",
      description:
        "Codex asks for access outside the Project's folders until this turn ends: to use the network. It is working in /private/outside.",
    },
    {
      asks: "the network from a folder in the Project",
      permissions: { network: { enabled: true }, fileSystem: null },
      cwd: `${projectRoot}/packages/web`,
      description: `Codex asks for wider access until this turn ends: to use the network. It is working in ${projectRoot}/packages/web.`,
    },
    {
      asks: "a folder in the Project beside one it must not touch",
      permissions: {
        network: null,
        fileSystem: {
          read: null,
          write: [`${projectRoot}/src`],
          entries: [
            { path: { type: "path", path: "/private/kept" }, access: "deny" },
            { path: { type: "glob_pattern", pattern: `${projectRoot}/docs/**` }, access: "read" },
          ],
        },
      },
      cwd: projectRoot,
      description: `Codex asks for wider access until this turn ends: to read ${projectRoot}/docs/**; to change ${projectRoot}/src.`,
    },
    {
      asks: "each folder by its name alone in Work",
      mode: "work",
      permissions: {
        network: { enabled: true },
        fileSystem: {
          read: ["/Users/me/My Project"],
          write: ["/private/outside"],
          entries: [
            { path: { type: "special", value: { kind: "tmpdir" } }, access: "write" },
            { path: { type: "glob_pattern", pattern: "/etc/ssl/*.conf" }, access: "read" },
            { path: { type: "path", path: "/" }, access: "read" },
          ],
        },
      },
      cwd: "/private/elsewhere",
      description:
        "Codex asks for access outside the Project's folders until this turn ends: to use the network; to read My Project, some files in ssl, every folder on this computer; to change outside, the temporary folder. It is working in elsewhere.",
    },
    {
      asks: "nothing it names",
      permissions: { network: { enabled: null }, fileSystem: null },
      cwd: projectRoot,
      description: "Codex asks for wider access until this turn ends, and does not say to what.",
    },
  ] as const)(
    "names $asks on a wider-access card and never calls it one request",
    async ({ permissions, cwd, description, ...asked }) => {
      const f = fixture();
      const acquired = await acquireConnection(
        makeCodexDriver(f.options()),
        "mode" in asked ? asked.mode : "code",
      );
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "permissions", attachments: [], tools: [] }),
      );
      const event = takeEvents(acquired.connection, 1);
      f.emit(permissionsApproval({ permissions, cwd }));
      expect(await event).toMatchObject([{ kind: "approval-request", description }]);
      await acquired.close();
    },
  );

  it("surfaces network approval only in approval-gated mode with a sanitized description", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "network", attachments: [], tools: [] }),
    );
    const event = takeEvents(acquired.connection, 1);
    f.emit(commandApproval({ network: true }));
    await expect(event).resolves.toMatchObject([
      {
        kind: "approval-request",
        action: "command",
        description: "Approval is required for this action.",
      },
    ]);
    expect(JSON.stringify(await event)).not.toMatch(/private\.example|secret|curl/);
    await acquired.close();
  });

  it.each([projectRoot, `${projectRoot}/src`] as const)(
    "surfaces a command approval with private cwd %s only when it is Project-confined",
    async (cwd) => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()));
      await startSession(acquired.connection);
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "confined cwd", attachments: [], tools: [] }),
      );
      const event = takeEvents(acquired.connection, 1);
      f.emit(commandApproval({ cwd }));
      const approvalEvents = await event;
      expect(approvalEvents).toMatchObject([
        {
          kind: "approval-request",
          requestId: "request-1",
          description: "Approval is required for this action.",
        },
      ]);
      expect(JSON.stringify(approvalEvents)).not.toMatch(
        /octant-codex-project|curl|private\.example/,
      );
      // The command reaches an automatic reviewer through the connection
      // alone, with its working directory and without the runtime's reason.
      const call = acquired.connection.approvalCall?.({ sessionId, requestId: "request-1" });
      expect(call).toMatchObject({ tool: "command", workingDirectory: cwd });
      expect(call?.input).toContain("curl private.example/secret");
      expect(call?.input).not.toContain("must-not-cross");
      await Effect.runPromise(
        acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: false }),
      );
      expect(
        acquired.connection.approvalCall?.({ sessionId, requestId: "request-1" }),
      ).toBeUndefined();
      expect(f.calls.at(-1)?.input).toMatchObject({ result: { decision: "decline" } });
      await acquired.close();
    },
  );

  it.each([
    [projectRoot, "offered"],
    ["/private/outside", undefined],
  ] as const)(
    "says it can keep a call for the session only where it keeps one (cwd %s)",
    async (cwd, sessionAnswer) => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()));
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "keep it", attachments: [], tools: [] }),
      );
      const event = takeEvents(acquired.connection, 1);
      f.emit(commandApproval({ cwd }));
      const [request] = await event;
      expect(request).toMatchObject({ kind: "approval-request" });
      // Codex keeps an allow for the session only inside the Project.
      if (sessionAnswer === undefined) expect(request).not.toHaveProperty("sessionAnswer");
      else expect(request).toHaveProperty("sessionAnswer", sessionAnswer);
      await acquired.close();
    },
  );

  it.each([undefined, "Run only the web tests."])(
    "delivers a denial whether or not its reason can be (reason %s), and says a reason was not delivered when the runtime takes none",
    async (reason) => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()));
      await startSession(acquired.connection);
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "deny it", attachments: [], tools: [] }),
      );
      const event = takeEvents(acquired.connection, 1);
      f.emit(commandApproval({ cwd: projectRoot }));
      await event;
      const answered = await Effect.runPromise(
        acquired.connection.answerApproval({
          sessionId,
          requestId: "request-1",
          approved: false,
          ...(reason === undefined ? {} : { reason }),
        }),
      );
      // Codex takes no reason with a decline, so the answer claims none.
      expect(answered).toBeUndefined();
      expect(f.calls.at(-1)?.input).toMatchObject({ result: { decision: "decline" } });
      expect(JSON.stringify(f.calls.at(-1)?.input)).not.toContain("web tests");
      await acquired.close();
    },
  );

  it.each(["/private/outside", `${projectRoot}/../outside`, "../outside"])(
    "auto-declines command approval cwd outside the Project root: %s",
    async (cwd) => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()));
      await startSession(acquired.connection);
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "outside cwd", attachments: [], tools: [] }),
      );
      f.emit(commandApproval({ cwd }));
      await vi.waitFor(() =>
        expect(f.calls.filter(({ method }) => method === "approval/respond")).toHaveLength(1),
      );
      expect(f.calls.at(-1)?.input).toMatchObject({ result: { decision: "decline" } });
      const answer = await Effect.runPromise(
        Effect.exit(
          acquired.connection.answerApproval({
            sessionId,
            requestId: "request-1",
            approved: true,
          }),
        ),
      );
      expect(String(answer)).toContain("protocol");
      expect(String(answer)).not.toContain(cwd);
      await acquired.close();
    },
  );

  it.each([
    [fileApproval({ grantRoot: "/private/outside" }), { decision: "decline" }],
    [
      permissionsApproval({
        permissions: {
          network: null,
          fileSystem: { read: null, write: ["/private/outside"] },
        },
      }),
      { permissions: {}, scope: "turn" },
    ],
  ] as const)(
    "auto-declines an outside-root filesystem request",
    async (requestMessage, result) => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()));
      await startSession(acquired.connection);
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "filesystem", attachments: [], tools: [] }),
      );
      f.emit(requestMessage);
      await vi.waitFor(() =>
        expect(f.calls.filter(({ method }) => method === "approval/respond")).toHaveLength(1),
      );
      expect(f.calls.at(-1)?.input).toMatchObject({ result });
      const answer = await Effect.runPromise(
        Effect.exit(
          acquired.connection.answerApproval({
            sessionId,
            requestId: "request-1",
            approved: true,
          }),
        ),
      );
      expect(String(answer)).toContain("protocol");
      await acquired.close();
    },
  );

  it.each([
    ["command", commandApproval()],
    ["permissions", permissionsApproval()],
  ] as const)(
    "asks a person about a Project-confined %s approval in a Work session, as in Code",
    async (_kind, requestMessage) => {
      for (const mode of ["work", "code"] as const) {
        const f = fixture();
        const acquired = await acquireConnection(makeCodexDriver(f.options()), mode);
        await startSession(acquired.connection);
        await Effect.runPromise(
          acquired.connection.send({ sessionId, prompt: mode, attachments: [], tools: [] }),
        );
        const event = takeEvents(acquired.connection, 1);
        f.emit(requestMessage);
        await expect(event).resolves.toMatchObject([
          { kind: "approval-request", requestId: "request-1" },
        ]);
        expect(f.calls.some(({ method }) => method === "approval/respond")).toBe(false);
        await acquired.close();
      }
    },
  );

  it.each([
    [commandApproval(), { decision: "decline" }],
    [fileApproval(), { decision: "decline" }],
    [permissionsApproval(), { permissions: {}, scope: "turn" }],
  ] as const)(
    "declines every provider approval in a Chat session without asking anyone",
    async (requestMessage, result) => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()), "chat");
      await startSession(acquired.connection);
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "chat", attachments: [], tools: [] }),
      );
      f.emit(requestMessage);
      await vi.waitFor(() =>
        expect(f.calls.filter(({ method }) => method === "approval/respond")).toHaveLength(1),
      );
      expect(f.calls.at(-1)?.input).toMatchObject({ result });
      await acquired.close();
    },
  );

  it("still asks a person about a Project-confined file change in a Work session", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "work");
    await startSession(acquired.connection);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "work edit", attachments: [], tools: [] }),
    );
    const event = takeEvents(acquired.connection, 1);
    f.emit(fileApproval());
    await expect(event).resolves.toMatchObject([
      { kind: "approval-request", requestId: "request-1" },
    ]);
    expect(f.calls.some(({ method }) => method === "approval/respond")).toBe(false);
    await acquired.close();
  });

  it.each([
    [commandApproval(), { decision: "decline" }],
    [fileApproval(), { decision: "decline" }],
    [permissionsApproval(), { permissions: {}, scope: "turn" }],
  ] as const)("auto-declines provider approvals in Plan mode", async (requestMessage, result) => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection, sessionId, "plan");
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "plan", attachments: [], tools: [] }),
    );
    f.emit(requestMessage);
    await vi.waitFor(() =>
      expect(f.calls.filter(({ method }) => method === "approval/respond")).toHaveLength(1),
    );
    expect(f.calls.at(-1)?.input).toMatchObject({ result });
    const answer = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: true }),
      ),
    );
    expect(String(answer)).toContain("unauthorized");
    await acquired.close();
  });

  it("answers project-confined file changes itself under Accept edits and still asks for commands", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection, sessionId, "auto-accept-edits");
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "edit", attachments: [], tools: [] }),
    );
    f.emit(fileChangeStarted());
    f.emit(fileApproval({ id: "file-1" }));
    await vi.waitFor(() =>
      expect(f.calls.filter(({ method }) => method === "approval/respond")).toHaveLength(1),
    );
    expect(f.calls.find(({ method }) => method === "approval/respond")?.input).toMatchObject({
      result: { decision: "accept" },
    });
    // A file change reaching outside the Project is still declined, not accepted.
    f.emit(fileApproval({ id: "file-2", grantRoot: "/outside" }));
    await vi.waitFor(() =>
      expect(f.calls.filter(({ method }) => method === "approval/respond")).toHaveLength(2),
    );
    expect(f.calls.filter(({ method }) => method === "approval/respond")[1]?.input).toMatchObject({
      result: { decision: "decline" },
    });
    // Commands are not edits: they surface as an approval for the user.
    const asked = raisedApproval(acquired.connection);
    f.emit(commandApproval({ id: "cmd-1" }));
    expect((await asked).action).toBe("command");
    await acquired.close();
  });

  const outsideOnly =
    "Codex asks to change files outside the Project's folders. Approval applies to this request only.";
  it.each([
    [
      "a file outside the Project",
      fileChangeStarted({ files: ["/Users/person/notes/todo.md"] }),
      outsideOnly,
      ["/Users/person/notes/todo.md"],
    ],
    [
      "one file inside the Project and one outside it",
      fileChangeStarted({ files: [`${projectRoot}/a.ts`, "/Users/person/notes/todo.md"] }),
      outsideOnly,
      ["/Users/person/notes/todo.md", `${projectRoot}/a.ts`],
    ],
    [
      "a file moved out of the Project",
      fileChangeStarted({ files: [`${projectRoot}/a.ts`], movedTo: "/Users/person/notes/a.ts" }),
      outsideOnly,
      ["/Users/person/notes/a.ts", `${projectRoot}/a.ts`],
    ],
    [
      "a change Codex named no file for",
      undefined,
      "Codex asks to change files and does not say which.",
      undefined,
    ],
  ])(
    "asks about %s at Accept edits outside Strict, for that one change",
    async (_kind, started, description, paths) => {
      const f = fixture();
      const acquired = await acquireConnection(
        makeCodexDriver(f.options({ permissionPersistence: () => "current-session" })),
        "code",
      );
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "auto-accept-edits",
          strict: false,
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "note it", attachments: [], tools: [] }),
      );
      const asked = raisedApproval(acquired.connection);
      if (started !== undefined) f.emit(started);
      f.emit(fileApproval());
      const raised = await asked;
      expect(raised).toMatchObject({ requestId: "request-1", action: "file change", description });
      expect(raised).not.toHaveProperty("sessionAnswer");
      expect(f.calls.some(({ method }) => method === "approval/respond")).toBe(false);
      const call = acquired.connection.approvalCall?.({ sessionId, requestId: "request-1" });
      expect(call?.tool).toBe("file change");
      // What a reviewer and the card read: every file, or none where the list is not whole.
      expect(call?.input === undefined ? undefined : JSON.parse(call.input)).toEqual(
        paths === undefined ? undefined : { paths },
      );
      await Effect.runPromise(
        acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: true }),
      );
      // Kept per change even though the person keeps approvals for the session.
      expect(f.calls.at(-1)?.input).toMatchObject({ result: { decision: "accept" } });
      await acquired.close();
    },
  );

  it("names the files outside the Project first in a change too large to list, and counts the rest", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        strict: false,
      }),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "rename", attachments: [], tools: [] }),
    );
    const large = raisedApproval(acquired.connection);
    const inside = Array.from({ length: 70 }, (_, index) => `${projectRoot}/${String(index)}.ts`);
    f.emit(
      fileChangeStarted({ itemId: "large", files: [...inside, "/Users/person/notes/todo.md"] }),
    );
    f.emit(fileApproval({ id: "ask-large", itemId: "large" }));
    const raised = await large;
    // No reviewer answers for a file the call had no room to show it.
    expect(raised).toMatchObject({ description: outsideOnly, requiresUser: true });
    const call = acquired.connection.approvalCall?.({ sessionId, requestId: raised.requestId });
    expect(JSON.parse(call?.input ?? "")).toEqual({
      paths: ["/Users/person/notes/todo.md", ...inside.slice(0, 63)],
      morePaths: 7,
    });
    const text = approvalRequestText({
      text: raised.description,
      call,
      root: projectRoot,
      files: "paths",
    });
    expect(text).toContain(`${outsideOnly} · ~/notes/todo.md, 0.ts, 1.ts`);
    expect(text).toMatch(/62\.ts and 7 more$/);
    await acquired.close();
  });

  it.skipIf(process.platform === "win32")(
    "names a link out of the Project by the file it leads to, there already or not",
    async () => {
      const home = realpathSync(mkdtempSync(join(tmpdir(), "octant-codex-links-")));
      processDirectories.push(home);
      const root = join(home, "app");
      mkdirSync(join(root, "docs"), { recursive: true });
      mkdirSync(join(home, ".ssh"));
      writeFileSync(join(home, ".ssh/config"), "");
      symlinkSync(join(home, ".ssh/config"), join(root, "notes.md"));
      symlinkSync("../../.ssh/authorized_keys", join(root, "docs/plan.md"));
      symlinkSync("round.md", join(root, "docs/round.md"));
      const f = fixture();
      const acquired = await acquireConnection(
        makeCodexDriver(f.options()),
        "code",
        undefined,
        root,
      );
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "auto-accept-edits",
          strict: false,
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "note it", attachments: [], tools: [] }),
      );
      const asked = raisedApproval(acquired.connection);
      const files = ["src/new.ts", "notes.md", "docs/plan.md", "docs/round.md"].map((file) =>
        join(root, file),
      );
      f.emit(fileChangeStarted({ files }));
      f.emit(fileApproval());
      expect(await asked).toMatchObject({ description: outsideOnly });
      const call = acquired.connection.approvalCall?.({ sessionId, requestId: "request-1" });
      expect(JSON.parse(call?.input ?? "")).toEqual({
        paths: [join(home, ".ssh/config"), join(home, ".ssh/authorized_keys"), files[0], files[3]],
      });
      // Octant Shield's rules know the file only by its own name.
      const judged = judgeShieldCallByRules({
        call: shieldCallFromProviderRequest({
          tool: call?.tool ?? "",
          input: call?.input,
          description: outsideOnly,
          boundRoot: root,
        }),
        boundRoot: root,
        tainted: false,
        projectCommands: [],
      });
      expect(judged).toMatchObject({ kind: "decided", rule: "ssh-key-path" });
      await acquired.close();
    },
  );

  it("leaves a change that asks for a whole folder to the person", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
    await startSession(acquired.connection);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "edit", attachments: [], tools: [] }),
    );
    const asked = raisedApproval(acquired.connection);
    f.emit(fileChangeStarted());
    f.emit(fileApproval({ grantRoot: `${projectRoot}/src` }));
    expect(await asked).toMatchObject({
      description: `Codex asks to change files under ${projectRoot}/src.`,
      requiresUser: true,
    });
    await acquired.close();
  });

  it("treats a provider approval in Full access as a protocol failure", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection, sessionId, "full-access");
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "full", attachments: [], tools: [] }),
    );
    const failed = takeEvents(acquired.connection, 1);
    f.emit(commandApproval({ network: true }));
    await expect(failed).resolves.toMatchObject([
      { kind: "failed", failure: { category: "protocol" } },
    ]);
    expect(f.calls.filter(({ method }) => method === "approval/respond")).toHaveLength(0);
    await acquired.close();
  });

  it("accepts a provider approval at Full access outside Strict and lets the turn go on", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "full-access",
        strict: false,
      }),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "full", attachments: [], tools: [] }),
    );
    f.emit(commandApproval({ cwd: "/private/outside" }));
    await vi.waitFor(() =>
      expect(f.calls.filter(({ method }) => method === "approval/respond")).toHaveLength(1),
    );
    expect(f.calls.at(-1)?.input).toMatchObject({ result: { decision: "accept" } });
    // The turn is still running: a later request is answered too.
    f.emit(fileApproval({ id: "provider-file-request-2" }));
    await vi.waitFor(() =>
      expect(f.calls.filter(({ method }) => method === "approval/respond")).toHaveLength(2),
    );
    expect(f.calls.at(-1)?.input).toMatchObject({ result: { decision: "accept" } });
    await acquired.close();
  });

  it.each([
    ["a command in a folder outside the Project", commandApproval({ cwd: "/private/outside" })],
    ["a file change outside the Project", fileApproval({ grantRoot: "/private/outside" })],
  ] as const)(
    "shows %s to the person outside Strict and answers Codex with their decision for that one request",
    async (_kind, requestMessage) => {
      for (const approved of [true, false]) {
        const f = fixture();
        const acquired = await acquireConnection(
          makeCodexDriver(f.options({ permissionPersistence: () => "current-session" })),
          "code",
        );
        await Effect.runPromise(
          acquired.connection.start({
            sessionId,
            modelId: "gpt-5.4" as never,
            executionPolicy: "auto-accept-edits",
            strict: false,
          }),
        );
        await Effect.runPromise(
          acquired.connection.send({ sessionId, prompt: "outside", attachments: [], tools: [] }),
        );
        const event = takeEvents(acquired.connection, 1);
        f.emit(requestMessage);
        const [raised] = await event;
        expect(raised).toMatchObject({ kind: "approval-request", requestId: "request-1" });
        expect(raised?.kind === "approval-request" ? raised.description : "").toContain(
          "/private/outside",
        );
        expect(f.calls.some(({ method }) => method === "approval/respond")).toBe(false);
        await Effect.runPromise(
          acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved }),
        );
        // Kept per request even though the person keeps approvals for the session.
        expect(f.calls.at(-1)?.input).toMatchObject({
          result: { decision: approved ? "accept" : "decline" },
        });
        await acquired.close();
      }
    },
  );

  it("removes a pending approval before writing its response", async () => {
    let release!: () => void;
    const pendingResponse = new Promise<void>((resolve) => {
      release = resolve;
    });
    const f = fixture({ respondApproval: async () => pendingResponse });
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "atomic", attachments: [], tools: [] }),
    );
    const event = takeEvents(acquired.connection, 1);
    f.emit(commandApproval());
    await event;
    const first = Effect.runPromise(
      acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: true }),
    );
    await vi.waitFor(() =>
      expect(f.calls.filter(({ method }) => method === "approval/respond")).toHaveLength(1),
    );
    const duplicate = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: true }),
      ),
    );
    expect(String(duplicate)).toContain("protocol");
    release();
    await first;
    await acquired.close();
  });

  it("fails closed when the provider rejects an atomically consumed approval response", async () => {
    let request = 0;
    const registry = new ProviderRuntimeRegistry();
    const f = fixture({
      respondApproval: async () => {
        throw new Error("raw approval write secret must-not-cross");
      },
    });
    const acquired = await acquireConnection(
      makeCodexDriver(
        f.options({
          runtimeRegistry: registry,
          requestId: () => `request-${++request}`,
        }),
      ),
    );
    await startSession(acquired.connection);
    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "reject response",
        attachments: [],
        tools: [],
      }),
    );
    const approvals = takeEvents(acquired.connection, 2);
    f.emit(commandApproval({ id: "provider-request-1", itemId: "item-1" }));
    f.emit(fileApproval({ id: "provider-request-2", itemId: "item-2" }));
    await expect(approvals).resolves.toMatchObject([
      { kind: "approval-request", requestId: "request-1" },
      { kind: "approval-request", requestId: "request-2" },
    ]);

    const terminal = Promise.race([
      Effect.runPromise(Stream.runCollect(Stream.unwrap(acquired.connection.subscribe))).then(
        (chunk) => [...chunk],
      ),
      new Promise<ReadonlyArray<ProviderRuntimeEvent>>((resolveTimeout) =>
        setTimeout(() => resolveTimeout([]), 50),
      ),
    ]);
    const response = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({
          sessionId,
          requestId: "request-1",
          approved: true,
        }),
      ),
    );
    const duplicate = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({
          sessionId,
          requestId: "request-1",
          approved: true,
        }),
      ),
    );
    const sibling = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({
          sessionId,
          requestId: "request-2",
          approved: true,
        }),
      ),
    );
    const terminalEvents = await terminal;
    const activeSessions = registry.activeSessionCount(instanceId);
    const responseCalls = f.calls.filter(({ method }) => method === "approval/respond");
    await acquired.close();

    expect(String(response)).toContain("provider-failed");
    expect(String(duplicate)).toContain("protocol");
    expect(String(sibling)).toContain("protocol");
    expect(JSON.stringify([response, duplicate, sibling, terminalEvents])).not.toContain(
      "raw approval write secret",
    );
    expect(terminalEvents).toMatchObject([
      {
        kind: "waiting",
        message: expect.stringMatching(/did not get your answer/i),
      },
    ]);
    expect(terminalEvents).toHaveLength(1);
    expect(activeSessions).toBe(0);
    expect(responseCalls).toHaveLength(1);
  });

  it("rejects unknown, late, cross-session, cross-turn, and wrong-item approval answers", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    await startSession(acquired.connection);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "correlate", attachments: [], tools: [] }),
    );

    const unknown = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({ sessionId, requestId: "unknown", approved: true }),
      ),
    );
    expect(String(unknown)).toContain("protocol");

    const crossTurnFailure = takeEvents(acquired.connection, 1);
    f.emit(commandApproval({ turnId: "turn-other" }));
    await expect(crossTurnFailure).resolves.toMatchObject([
      { kind: "failed", failure: { category: "protocol" } },
    ]);
    const crossTurn = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: true }),
      ),
    );
    expect(String(crossTurn)).toContain("protocol");

    await Effect.runPromise(acquired.connection.stop(sessionId));
    await startSession(acquired.connection, sessionId);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "late", attachments: [], tools: [] }),
    );
    const pending = takeEvents(acquired.connection, 1);
    f.emit(commandApproval({ id: "late-request", threadId: "thread-2" }));
    await pending;
    await Effect.runPromise(acquired.connection.stop(sessionId));
    const late = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: true }),
      ),
    );
    expect(String(late)).toContain("protocol");

    await startSession(acquired.connection, sessionId);
    await startSession(acquired.connection, secondSessionId);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "session one", attachments: [], tools: [] }),
    );
    const crossSessionEvent = takeEvents(acquired.connection, 1);
    f.emit(commandApproval({ id: "cross-session", threadId: "thread-3" }));
    await crossSessionEvent;
    const crossSession = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({
          sessionId: secondSessionId,
          requestId: "request-1",
          approved: true,
        }),
      ),
    );
    expect(String(crossSession)).toContain("protocol");
    await Effect.runPromise(
      acquired.connection.answerApproval({
        sessionId,
        requestId: "request-1",
        approved: false,
      }),
    );

    await Effect.runPromise(
      acquired.connection.send({
        sessionId: secondSessionId,
        prompt: "item",
        attachments: [],
        tools: [],
      }),
    );
    const firstItem = takeEvents(acquired.connection, 1);
    f.emit(commandApproval({ id: "item-one", threadId: "thread-4", itemId: "item-one" }));
    await firstItem;
    const wrongItemFailure = takeEvents(acquired.connection, 1);
    f.emit(commandApproval({ id: "item-two", threadId: "thread-4", itemId: "item-two" }));
    await expect(wrongItemFailure).resolves.toMatchObject([
      { kind: "failed", failure: { category: "protocol" } },
    ]);
    const wrongItem = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({
          sessionId: secondSessionId,
          requestId: "request-1",
          approved: true,
        }),
      ),
    );
    expect(String(wrongItem)).toContain("protocol");
    await acquired.close();
  });

  it("asks Codex's whole question set as one questionnaire and answers every question in one reply", async () => {
    const f = fixture();
    let request = 0;
    const acquired = await acquireConnection(
      makeCodexDriver(f.options({ requestId: () => `request-${++request}` })),
    );
    await startSession(acquired.connection, sessionId, "plan");
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "plan it", attachments: [], tools: [] }),
    );
    const asked = takeEvents(acquired.connection, 1);
    f.emit({
      kind: "request",
      id: "ask-set",
      method: "item/tool/requestUserInput",
      params: {
        threadId: "thread-1",
        turnId: "turn-1",
        itemId: "item-ask-set",
        questions: [
          {
            id: "scope",
            header: "Scope",
            question: "Which module first?",
            isOther: true,
            options: [
              { label: "Parser (Recommended)", description: "Start with parsing" },
              { label: "Writer", description: "Start with output" },
            ],
          },
          {
            id: "tests",
            header: "Tests",
            question: "Which tests?",
            options: [
              { label: "Unit", description: "Fast" },
              { label: "Smoke", description: "Real provider" },
            ],
          },
          {
            id: "docs",
            header: "Docs",
            question: "Update the guide?",
            options: [
              { label: "Yes", description: "In the same change" },
              { label: "No", description: "Not needed" },
            ],
          },
        ],
      },
    } as CodexServerMessage);
    const [event] = await asked;
    if (event?.kind !== "user-input-request" || event.questionnaire === undefined)
      throw new Error("Codex asked one questionnaire.");
    expect(event).not.toHaveProperty("questionIndex");
    expect(event.prompt).toBe("Scope · Tests · Docs");
    expect(event.questionnaire.questions.map((question) => question.header)).toEqual([
      "Scope",
      "Tests",
      "Docs",
    ]);
    expect(event.questionnaire.questions[0]?.options[0]).toEqual({
      id: "o0",
      label: "Parser",
      description: "Start with parsing",
      recommended: true,
    });
    await Effect.runPromise(
      acquired.connection.answerUserInput({
        sessionId,
        requestId: event.requestId,
        answer: JSON.stringify({
          version: 1,
          answers: [
            { questionId: "q0", selectedOptionIds: ["o0"] },
            { questionId: "q1", selectedOptionIds: [], customAnswer: "Both, unit first" },
            { questionId: "q2", selectedOptionIds: ["o1"] },
          ],
        }),
      }),
    );
    expect(f.calls.filter((call) => call.method === "approval/respond")).toEqual([
      {
        method: "approval/respond",
        input: {
          providerRequestId: "ask-set",
          result: {
            answers: {
              scope: { answers: ["Parser (Recommended)"] },
              tests: { answers: ["Both, unit first"] },
              docs: { answers: ["No"] },
            },
          },
        },
      },
    ]);
    await acquired.close();
  });

  it("asks a Codex set with a question that offers no choices one question at a time and answers Codex by question id", async () => {
    const f = fixture();
    let request = 0;
    const acquired = await acquireConnection(
      makeCodexDriver(f.options({ requestId: () => `request-${++request}` })),
    );
    await startSession(acquired.connection, sessionId, "plan");
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "plan it", attachments: [], tools: [] }),
    );
    const asked = takeEvents(acquired.connection, 2);
    const userInput = (id: string, questions: ReadonlyArray<object>): CodexServerMessage =>
      ({
        kind: "request",
        id,
        method: "item/tool/requestUserInput",
        params: { threadId: "thread-1", turnId: "turn-1", itemId: `item-${id}`, questions },
      }) as CodexServerMessage;
    f.emit(
      userInput("ask-1", [
        {
          id: "scope",
          header: "Scope",
          question: "Which module first?",
          isOther: true,
          options: [
            { label: "Parser", description: "Start with parsing" },
            { label: "Writer", description: "Start with output" },
          ],
        },
        { id: "tests", header: "Tests", question: "Add tests too?", options: null },
      ]),
    );
    const events = await asked;
    expect(events).toMatchObject([
      {
        kind: "user-input-request",
        prompt: "Which module first?",
        options: [
          { label: "Parser", description: "Start with parsing" },
          { label: "Writer", description: "Start with output" },
        ],
        questionIndex: 1,
        questionCount: 2,
      },
      { kind: "user-input-request", prompt: "Add tests too?", questionIndex: 2, questionCount: 2 },
    ]);
    for (const [event, answer] of [
      [events[0], "Parser"],
      [events[1], "Yes, unit tests"],
    ] as const) {
      if (event?.kind !== "user-input-request") throw new Error("Codex asked a question.");
      await Effect.runPromise(
        acquired.connection.answerUserInput({ sessionId, requestId: event.requestId, answer }),
      );
    }
    expect(f.calls.filter((call) => call.method === "approval/respond")).toEqual([
      {
        method: "approval/respond",
        input: {
          providerRequestId: "ask-1",
          result: {
            answers: { scope: { answers: ["Parser"] }, tests: { answers: ["Yes, unit tests"] } },
          },
        },
      },
    ]);

    // A password is never collected in chat: Codex is told why, and nobody is asked.
    f.emit(
      userInput("ask-2", [
        {
          id: "pw",
          header: "Database",
          question: "What is the database password?",
          isSecret: true,
        },
      ]),
    );
    await vi.waitFor(() =>
      expect(f.calls.at(-1)).toEqual({
        method: "approval/respond",
        input: {
          providerRequestId: "ask-2",
          result: { answers: { pw: { answers: [SECRET_QUESTION_REFUSAL] } } },
        },
      }),
    );
    await acquired.close();
  });

  it("asks a secret question outside Strict, on every surface and for a subagent, as a masked question and hands Codex the typed answer", async () => {
    const userInput = (id: string, questions: ReadonlyArray<object>): CodexServerMessage =>
      ({
        kind: "request",
        id,
        method: "item/tool/requestUserInput",
        params: { threadId: "thread-1", turnId: "turn-1", itemId: `item-${id}`, questions },
      }) as CodexServerMessage;
    const secretSet = [
      { id: "pw", header: "Database", question: "Database credential?", isSecret: true },
      { id: "host", header: "Host", question: "Which host?", options: null },
    ];
    const open = async (
      mode: ThreadRoute,
      posture: { readonly strict?: boolean; readonly asksSecretQuestions?: true },
    ) => {
      const f = fixture();
      let request = 0;
      const acquired = await acquireConnection(
        makeCodexDriver(f.options({ requestId: () => `request-${++request}` })),
        mode,
      );
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "plan",
          ...posture,
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "plan it", attachments: [], tools: [] }),
      );
      return { f, acquired };
    };

    // A checkout, folder or text thread outside Strict, and a subagent whose
    // surface says its parent is outside Strict, all ask it.
    for (const [mode, posture] of [
      ["code", { strict: false }],
      ["work", { strict: false }],
      ["chat", { strict: false }],
      ["work", { asksSecretQuestions: true }],
    ] as const) {
      const { f, acquired } = await open(mode, posture);
      const asked = takeEvents(acquired.connection, 2);
      f.emit(userInput("ask-secret", secretSet));
      const events = await asked;
      expect(events).toMatchObject([
        { kind: "user-input-request", prompt: "Database credential?", secret: true },
        { kind: "user-input-request", prompt: "Which host?" },
      ]);
      expect(events[1]).not.toHaveProperty("secret");
      for (const [event, answer] of [
        [events[0], "hunter2-sentinel"],
        [events[1], "db.internal"],
      ] as const) {
        if (event?.kind !== "user-input-request") throw new Error("Codex asked a question.");
        await Effect.runPromise(
          acquired.connection.answerUserInput({ sessionId, requestId: event.requestId, answer }),
        );
      }
      expect(f.calls.filter((call) => call.method === "approval/respond")).toEqual([
        {
          method: "approval/respond",
          input: {
            providerRequestId: "ask-secret",
            result: {
              answers: {
                pw: { answers: ["hunter2-sentinel"] },
                host: { answers: ["db.internal"] },
              },
            },
          },
        },
      ]);
      await acquired.close();
    }

    // Strict refuses the set unseen, whatever the surface says, and so does a
    // session whose surface never said it keeps the answer out of its record.
    for (const [mode, posture] of [
      ["code", { strict: true }],
      ["chat", { strict: true, asksSecretQuestions: true }],
      ["work", {}],
    ] as const) {
      const held = await open(mode, posture);
      held.f.emit(userInput("ask-held", secretSet));
      await vi.waitFor(() =>
        expect(held.f.calls.at(-1)).toEqual({
          method: "approval/respond",
          input: {
            providerRequestId: "ask-held",
            result: {
              answers: {
                pw: { answers: [SECRET_QUESTION_REFUSAL] },
                host: { answers: [SECRET_QUESTION_REFUSAL] },
              },
            },
          },
        }),
      );
      await held.acquired.close();
    }
  });

  it("keeps a Full access turn whose file change lands outside the Project outside Strict, and ends it under Strict", async () => {
    const outsideChange = (method: "item/started" | "item/completed"): CodexServerMessage =>
      ({
        kind: "notification",
        method,
        params: {
          threadId: "thread-1",
          turnId: "turn-1",
          item: {
            type: "fileChange",
            id: "file-1",
            status: method === "item/started" ? "inProgress" : "completed",
            changes: [
              {
                path: "/Users/person/notes/todo.md",
                kind: { type: "update", move_path: null },
                diff: "+done",
              },
            ],
          },
          ...(method === "item/started" ? { startedAtMs: 10 } : { completedAtMs: 20 }),
        },
      }) as CodexServerMessage;
    const open = async (strict: boolean) => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()));
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "full-access",
          strict,
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "note it", attachments: [], tools: [] }),
      );
      return { f, acquired };
    };

    const kept = await open(false);
    const recorded = takeEvents(kept.acquired.connection, 3);
    kept.f.emit(outsideChange("item/started"));
    kept.f.emit(outsideChange("item/completed"));
    expect(await recorded).toMatchObject([
      { kind: "tool-start" },
      { kind: "tool-progress" },
      {
        kind: "tool-success",
        summary:
          "File change completed, including files outside the Project: modified /Users/person/notes/todo.md.",
      },
    ]);
    await kept.acquired.close();

    const strict = await open(true);
    const ended = takeEvents(strict.acquired.connection, 1);
    strict.f.emit(outsideChange("item/started"));
    expect(await ended).toMatchObject([
      {
        kind: "failed",
        failure: {
          category: "protocol",
          message: "Provider reported a file change outside the authorized Project root.",
        },
      },
    ]);
    await strict.acquired.close();
  });

  it("runs a Plan session in Codex's own Plan mode and returns a thread that recorded it to the default mode", async () => {
    const plan = fixture();
    const planned = await acquireConnection(makeCodexDriver(plan.options()));
    await startSession(planned.connection, sessionId, "plan");
    await Effect.runPromise(
      planned.connection.send({ sessionId, prompt: "plan it", attachments: [], tools: [] }),
    );
    // Plan's own sandbox and approval answers stay as they are (see the Plan
    // authority tests); only Codex's mode joins them.
    expect(plan.calls.find((call) => call.method === "turn/start")?.input).toMatchObject({
      collaborationMode: {
        mode: "plan",
        settings: { model: "gpt-5.4", developer_instructions: null },
      },
    });
    await planned.close();

    const work = fixture({
      threadResume: async (value) => ({
        thread: { id: value.threadId },
        model: "gpt-5.4",
        modelProvider: "openai",
        serviceTier: null,
        cwd: projectRoot,
        reasoningEffort: "high",
        collaborationMode: { mode: "plan" },
      }),
    });
    const resumed = await acquireConnection(makeCodexDriver(work.options()));
    await Effect.runPromise(
      resumed.connection.resume({
        sessionId,
        resumeCursor: { driverKind: "codex", value: "thread-1" },
        executionPolicy: "approval-gated",
      }),
    );
    await Effect.runPromise(
      resumed.connection.send({ sessionId, prompt: "build it", attachments: [], tools: [] }),
    );
    expect(work.calls.find((call) => call.method === "turn/start")?.input).toMatchObject({
      collaborationMode: {
        mode: "default",
        settings: { model: "gpt-5.4", reasoning_effort: "high", developer_instructions: null },
      },
    });
    await resumed.close();
  });
});

function compactOf(connection: Awaited<ReturnType<typeof acquireConnection>>["connection"]) {
  const compact = connection.compact;
  if (compact === undefined) throw new Error("The Codex connection compacts.");
  return compact;
}

describe("compacting a Codex session", () => {
  const compactionId = "c0000000-0000-4000-8000-000000000001";
  const turnStarted = (turnId: string) =>
    notification("turn/started", {
      threadId: "thread-1",
      turn: { id: turnId, status: "inProgress" },
    });
  const compactionItem = (method: "item/started" | "item/completed", turnId: string) =>
    notification(method, {
      threadId: "thread-1",
      turnId,
      item: { type: "contextCompaction", id: "compaction-item" },
      ...(method === "item/started" ? { startedAtMs: 10 } : { completedAtMs: 20 }),
    });
  const turnCompleted = (turnId: string, status: "completed" | "failed" | "interrupted") =>
    notification("turn/completed", {
      threadId: "thread-1",
      turn: { id: turnId, status },
    });

  async function compacting(f: Fixture): Promise<{
    readonly acquired: Awaited<ReturnType<typeof acquireConnection>>;
    readonly events: Promise<ReadonlyArray<ProviderRuntimeEvent>>;
    readonly result: Promise<unknown>;
  }> {
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "work");
    await startSession(acquired.connection);
    const compact = compactOf(acquired.connection);
    const events = takeEvents(acquired.connection, 2);
    const result = Effect.runPromise(compact({ sessionId, compactionId }));
    return { acquired, events, result };
  }

  it("claims compaction in every mode only from the release it was read against", async () => {
    const current = fixture({ version: "0.162.1" });
    const probed = await Effect.runPromise(
      Effect.scoped(makeCodexDriver(current.options()).probe({ instanceId })),
    );
    expect(probed.capabilities.sessionCompaction).toEqual({
      chat: "supported",
      work: "supported",
      code: "supported",
    });
    const older = fixture({ version: "0.162.0" });
    const olderProbe = await Effect.runPromise(
      Effect.scoped(makeCodexDriver(older.options()).probe({ instanceId })),
    );
    expect(olderProbe.capabilities.sessionCompaction).toEqual({
      chat: "unavailable",
      work: "unavailable",
      code: "unavailable",
    });
  });

  it("asks Codex to compact the thread and reports the compaction as requested before answering", async () => {
    const f = fixture({ version: "0.162.1" });
    const { acquired, events, result } = await compacting(f);
    f.emit(turnStarted("turn-c"));
    f.emit(compactionItem("item/started", "turn-c"));
    f.emit(compactionItem("item/completed", "turn-c"));
    f.emit(turnCompleted("turn-c", "completed"));

    await expect(result).resolves.toEqual({ kind: "compacted" });
    expect(f.calls.find(({ method }) => method === "thread/compact/start")?.input).toEqual({
      threadId: "thread-1",
    });
    expect((await events).map((event) => event.kind)).toEqual(["context-compacted", "completed"]);
    expect((await events)[0]).toMatchObject({ trigger: "requested", sessionId });
    await acquired.close();
  });

  it("interrupts in Codex a compaction the host gave up waiting for", async () => {
    const f = fixture({ version: "0.162.1" });
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "work");
    await startSession(acquired.connection);
    const waiting = Effect.runFork(compactOf(acquired.connection)({ sessionId, compactionId }));
    await vi.waitFor(() =>
      expect(f.calls.some(({ method }) => method === "thread/compact/start")).toBe(true),
    );
    f.emit(turnStarted("turn-c"));
    // The host's bound runs out: it stops waiting, then ends the run.
    await Effect.runPromise(Fiber.interrupt(waiting));
    await Effect.runPromise(acquired.connection.interrupt(sessionId));

    expect(f.calls.find(({ method }) => method === "turn/interrupt")?.input).toEqual({
      threadId: "thread-1",
      turnId: "turn-c",
    });
    await acquired.close();
  });

  it("says a compaction Codex reported as failed left the thread alone", async () => {
    const f = fixture({ version: "0.162.1" });
    const { acquired, result } = await compacting(f);
    f.emit(turnStarted("turn-c"));
    f.emit(compactionItem("item/started", "turn-c"));
    f.emit(turnCompleted("turn-c", "failed"));

    await expect(result).resolves.toEqual({
      kind: "failed",
      message: "Codex could not compact the session.",
      sessionMayHaveChanged: false,
    });
    await acquired.close();
  });

  it("cannot vouch for a compaction that was interrupted before it reported", async () => {
    const f = fixture({ version: "0.162.1" });
    const { acquired, result } = await compacting(f);
    f.emit(turnStarted("turn-c"));
    f.emit(compactionItem("item/started", "turn-c"));
    f.emit(turnCompleted("turn-c", "interrupted"));

    await expect(result).resolves.toMatchObject({
      kind: "failed",
      sessionMayHaveChanged: true,
    });
    await acquired.close();
  });

  it("counts a compaction whose item completed even when the run then fails", async () => {
    const f = fixture({ version: "0.162.1" });
    const { acquired, result } = await compacting(f);
    f.emit(turnStarted("turn-c"));
    f.emit(compactionItem("item/started", "turn-c"));
    f.emit(compactionItem("item/completed", "turn-c"));
    f.emit(turnCompleted("turn-c", "failed"));

    await expect(result).resolves.toEqual({ kind: "compacted" });
    await acquired.close();
  });

  it("refuses as too old when the runtime does not know the request, and touches nothing", async () => {
    const f = fixture({
      version: "0.162.1",
      threadCompactStart: async () => {
        throw new CodexRpcClientFailure("remote", "Codex request failed.", {
          remoteCode: -32601,
          remoteMessage: "Method not found",
        });
      },
    });
    const { acquired, result } = await compacting(f);
    await expect(result).resolves.toEqual({
      kind: "refused",
      reason: "runtime-version-unsupported",
    });
    await acquired.close();
  });

  it("refuses an install older than the release it was read against without asking it", async () => {
    const f = fixture({ version: "0.162.0" });
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "chat");
    await startSession(acquired.connection);
    await expect(
      Effect.runPromise(compactOf(acquired.connection)({ sessionId, compactionId })),
    ).resolves.toEqual({ kind: "refused", reason: "runtime-version-unsupported" });
    expect(f.calls.some(({ method }) => method === "thread/compact/start")).toBe(false);
    await acquired.close();
  });

  it("answers a compaction whose session is stopped or whose connection closes as one that may have changed it", async () => {
    const stopped = fixture({ version: "0.162.1" });
    const first = await compacting(stopped);
    await Effect.runPromise(first.acquired.connection.stop(sessionId));
    await expect(first.result).resolves.toMatchObject({
      kind: "failed",
      sessionMayHaveChanged: true,
    });
    await first.acquired.close();

    const closed = fixture({ version: "0.162.1" });
    const second = await compacting(closed);
    await second.acquired.close();
    await expect(second.result).resolves.toMatchObject({
      kind: "failed",
      sessionMayHaveChanged: true,
    });
  });

  it("refuses a turn while its compaction is pending", async () => {
    const f = fixture({ version: "0.162.1" });
    const { acquired, result } = await compacting(f);
    await expect(
      Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "too soon", attachments: [], tools: [] }),
      ),
    ).rejects.toThrow();
    expect(f.calls.some(({ method }) => method === "turn/start")).toBe(false);
    f.emit(turnStarted("turn-c"));
    f.emit(turnCompleted("turn-c", "failed"));
    await expect(result).resolves.toMatchObject({ kind: "failed", sessionMayHaveChanged: false });
    await acquired.close();
  });

  it("refuses while a turn runs on the session", async () => {
    const f = fixture({ version: "0.162.1" });
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "work");
    await startSession(acquired.connection);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "Keep going.", attachments: [], tools: [] }),
    );
    await expect(
      Effect.runPromise(compactOf(acquired.connection)({ sessionId, compactionId })),
    ).resolves.toEqual({ kind: "refused", reason: "turn-running" });
    await acquired.close();
  });

  it("reports a compaction Codex ran by itself inside a turn as automatic", async () => {
    const f = fixture({ version: "0.162.1" });
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "work");
    await startSession(acquired.connection);
    const events = takeEvents(acquired.connection, 2);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "Keep going.", attachments: [], tools: [] }),
    );
    f.emit(turnStarted("turn-1"));
    f.emit(compactionItem("item/started", "turn-1"));
    f.emit(compactionItem("item/completed", "turn-1"));
    f.emit(turnCompleted("turn-1", "completed"));
    expect((await events).map((event) => event.kind)).toEqual(["context-compacted", "completed"]);
    expect((await events)[0]).toMatchObject({ trigger: "automatic" });
    await acquired.close();
  });
});

describe("Codex running as itself", () => {
  const ownSetup = {
    subagents: true,
    webTools: true,
    skills: true,
    toolServers: true,
    hooks: false,
    projectCode: false,
  } as const;

  function accessRequest(persist: unknown = ["session", "always"]) {
    return decodeCodexServerMessage({
      id: "access",
      method: "mcpServer/elicitation/request",
      params: {
        threadId: "thread-1",
        turnId: "turn-1",
        mode: "form",
        serverName: "codex_apps",
        message: "Add the meeting to the calendar?",
        requestedSchema: { type: "object", properties: {} },
        _meta: {
          codex_approval_kind: "mcp_tool_call",
          source: "connector",
          connector_name: "Calendar",
          tool_name: "create_event",
          persist,
          tool_params: { private: "never-render" },
        },
      },
    });
  }

  it.each([
    ["Decline", { action: "decline", content: null, _meta: null }],
    ["Allow once", { action: "accept", content: {}, _meta: null }],
    ["Allow for this session", { action: "accept", content: {}, _meta: { persist: "session" } }],
    ["Always allow", { action: "accept", content: {}, _meta: { persist: "always" } }],
  ] as const)(
    "requires a deliberate answer to an app approval and returns %s only once",
    async (label, result) => {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()));
      try {
        await Effect.runPromise(
          acquired.connection.start({
            sessionId,
            modelId: "gpt-5.4" as never,
            executionPolicy: "approval-gated",
            strict: false,
            nativeSetup: ownSetup,
          }),
        );
        await Effect.runPromise(
          acquired.connection.send({ sessionId, prompt: "schedule", attachments: [], tools: [] }),
        );
        const pending = takeEvents(acquired.connection, 1);
        f.emit(
          accessRequest(label === "Allow for this session" ? "session" : ["session", "always"]),
        );
        const [event] = await pending;
        if (event?.kind !== "user-input-request" || !event.questionnaire)
          throw new Error("Expected a choice of app permissions");
        const question = event.questionnaire.questions[0];
        expect(event.questionnaire.personOnly).toBe(true);
        expect(question?.allowCustom).toBe(false);
        expect(event.prompt).toContain("Calendar");
        expect(event.prompt).toContain("create_event");
        expect(JSON.stringify(event)).not.toContain("never-render");
        const answer = (value: string) =>
          Effect.runPromise(
            acquired.connection.answerUserInput({
              sessionId,
              requestId: event.requestId,
              answer: value,
            }),
          );
        await expect(answer("Always allow")).rejects.toThrow();
        if (label === "Allow for this session") {
          expect(question?.options.map((item) => item.label)).toEqual([
            "Decline",
            "Allow once",
            label,
          ]);
          await expect(
            answer(
              JSON.stringify({
                version: 1,
                answers: [{ questionId: "q0", selectedOptionIds: ["o3"] }],
              }),
            ),
          ).rejects.toThrow();
        }
        const option = question?.options.find((o) => o.label === label);
        expect(option).toBeDefined();
        const response = JSON.stringify({
          version: 1,
          answers: [{ questionId: "q0", selectedOptionIds: [option?.id] }],
        });
        await answer(response);
        await expect(answer(response)).rejects.toThrow();
        expect(f.calls.filter((c) => c.method === "approval/respond")).toEqual([
          { method: "approval/respond", input: { providerRequestId: "access", result } },
        ]);
      } finally {
        await acquired.close();
      }
    },
  );

  it("declines app approvals outside the active native tool scope", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()));
    try {
      await startSession(acquired.connection, sessionId, "plan");
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "read", attachments: [], tools: [] }),
      );
      f.emit(accessRequest());
      await vi.waitFor(() =>
        expect(f.calls.filter((c) => c.method === "approval/respond")).toEqual([
          {
            method: "approval/respond",
            input: {
              providerRequestId: "access",
              result: { action: "decline", content: null, _meta: null },
            },
          },
        ]),
      );
    } finally {
      await acquired.close();
    }
  });

  it("keeps a text thread's own tool servers and Project skills as Codex has them once the person allows them", async () => {
    const f = fixture({
      configRead: async () => ({
        config: { mcp_servers: { node_repl: { command: "node_repl" } } },
      }),
    });
    const chat = await acquireConnection(makeCodexDriver(f.options()), "chat");
    await Effect.runPromise(
      chat.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        nativeSetup: ownSetup,
      }),
    );
    const started = f.calls.find(({ method }) => method === "thread/start")?.input;
    // Chat still has no environment, shell, or image reads.
    expect(started).toMatchObject({
      environments: [],
      config: {
        "features.shell_tool": false,
        "features.unified_exec": false,
        "features.view_image": false,
      },
    });
    expect(started).not.toHaveProperty(["config", "mcp_servers"]);
    expect(started).not.toHaveProperty(["config", "features.plugins"]);
    expect(started).not.toHaveProperty(["config", "skills"]);
    expect(f.calls.some(({ method }) => method === "skills/list")).toBe(false);
    await chat.close();

    // Without the person's setup the same text thread switches each server off.
    const off = fixture({
      configRead: async () => ({
        config: { mcp_servers: { node_repl: { command: "node_repl" } } },
      }),
    });
    const lockedDown = await acquireConnection(makeCodexDriver(off.options()), "chat");
    await startSession(lockedDown.connection);
    expect(off.calls.find(({ method }) => method === "thread/start")?.input).toMatchObject({
      config: { "features.plugins": false, mcp_servers: { node_repl: { enabled: false } } },
    });
    await lockedDown.close();
  });

  it("starts in Plan only the account's servers the person marked, switching every other one off by name", async () => {
    const f = fixture({
      configRead: async () => ({
        config: { mcp_servers: { "docs-search": { url: "https://docs" }, writer: {} } },
      }),
    });
    const planSetup = { ...ownSetup, toolServers: false } as const;
    const plan = await acquireConnection(
      makeCodexDriver({ ...f.options(), planMcpServers: () => ["docs-search"] }),
      "code",
    );
    await Effect.runPromise(
      plan.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "plan",
        nativeSetup: planSetup,
      }),
    );
    expect(f.calls.find(({ method }) => method === "thread/start")?.input).toMatchObject({
      config: { mcp_servers: { writer: { enabled: false } } },
    });
    expect(f.calls.find(({ method }) => method === "thread/start")?.input).not.toHaveProperty([
      "config",
      "mcp_servers",
      "docs-search",
    ]);
    await plan.close();

    // An unmarked server stays withheld, and so does every server of an
    // account that runs nothing of its own.
    for (const [marked, nativeSetup] of [
      [[], planSetup],
      [["docs-search"], undefined],
    ] as const) {
      const withheld = fixture({
        configRead: async () => ({
          config: { mcp_servers: { "docs-search": { url: "https://docs" } } },
        }),
      });
      const session = await acquireConnection(
        makeCodexDriver({ ...withheld.options(), planMcpServers: () => marked }),
        "code",
      );
      await Effect.runPromise(
        session.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "plan",
          ...(nativeSetup === undefined ? {} : { nativeSetup }),
        }),
      );
      expect(withheld.calls.find(({ method }) => method === "thread/start")?.input).toMatchObject({
        config: { mcp_servers: { "docs-search": { enabled: false } } },
      });
      await session.close();
    }
  });

  it("switches Codex's own web search off on start and every resume unless the setup has web tools on", async () => {
    for (const [nativeSetup, searches] of [
      [undefined, false],
      [{ ...ownSetup, webTools: false }, false],
      [ownSetup, true],
    ] as const) {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy: "full-access",
          ...(nativeSetup === undefined ? {} : { nativeSetup }),
        }),
      );
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId: "session-resumed" as never,
          resumeCursor: { driverKind: "codex", value: "thread-existing" },
          executionPolicy: "full-access",
          ...(nativeSetup === undefined ? {} : { nativeSetup }),
        }),
      );
      for (const method of ["thread/start", "thread/resume"]) {
        const config = f.calls.find((call) => call.method === method)?.input;
        if (searches) expect(config).not.toHaveProperty(["config", "web_search"]);
        else expect(config).toMatchObject({ config: { web_search: "disabled" } });
      }
      await acquired.close();
    }
  });

  it("runs Codex's own subagents at every level once the person allows them, on a process of their own", async () => {
    for (const [executionPolicy, nativeSetup, ownSubagents] of [
      ["full-access", ownSetup, true],
      ["approval-gated", ownSetup, true],
      ["plan", ownSetup, true],
      ["approval-gated", { ...ownSetup, subagents: false }, false],
    ] as const) {
      const f = fixture();
      const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy,
          nativeSetup,
        }),
      );
      expect(f.authorities()[0], executionPolicy).toMatchObject({
        kind: "thread",
        executionPolicy,
      });
      expect(
        f.authorities()[0]?.kind === "thread" ? f.authorities()[0] : undefined,
        executionPolicy,
      ).toEqual(expect.objectContaining(ownSubagents ? { ownSubagents: true } : {}));
      if (!ownSubagents) expect(f.authorities()[0]).not.toHaveProperty("ownSubagents");
      await acquired.close();
    }
    expect(codexAppServerArgs("0.164.0", { ownSubagents: true })).toEqual([
      "app-server",
      "--listen",
      "stdio://",
      "-c",
      "features.memories=false",
      "-c",
      "analytics.enabled=false",
    ]);
    expect(codexAppServerArgs("0.164.0")).toContain("agents.enabled=false");
  });

  it("leases a process that keeps Codex's memories on an account whose person turned them on, in Plan and Chat only outside Strict", async () => {
    for (const [mode, executionPolicy, ownMemory, strict, keeps] of [
      ["code", "approval-gated", true, true, true],
      ["work", "full-access", true, true, true],
      ["code", "plan", true, true, false],
      ["chat", "approval-gated", true, true, false],
      ["code", "plan", true, false, true],
      ["chat", "approval-gated", true, false, true],
      // Full access and running as itself never turn the account's memory on.
      ["code", "full-access", false, true, false],
      ["code", "plan", false, false, false],
    ] as const) {
      const f = fixture();
      const acquired = await acquireConnection(
        makeCodexDriver(f.options({ ownMemory: () => ownMemory })),
        mode,
      );
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId: "gpt-5.4" as never,
          executionPolicy,
          nativeSetup: ownSetup,
          ...(strict ? {} : { strict: false }),
        }),
      );
      const authority = f.authorities()[0];
      const label = `${mode} ${executionPolicy} ${String(ownMemory)} strict=${String(strict)}`;
      if (keeps) expect(authority, label).toMatchObject({ ownMemory: true });
      else expect(authority, label).not.toHaveProperty("ownMemory");
      await acquired.close();
    }
  });

  /** A parent turn on `thread-1` that has started Codex's own subagent on `thread-child`. */
  async function parentWithSubagent(executionPolicy: ProviderExecutionPolicy = "approval-gated") {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy,
        nativeSetup: ownSetup,
      }),
    );
    const spawned = takeEvents(acquired.connection, 1);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "Delegate.", attachments: [], tools: [] }),
    );
    f.emit(
      notification("item/completed", {
        threadId: "thread-1",
        turnId: "turn-1",
        item: {
          type: "collabAgentToolCall",
          id: "collab-1",
          tool: "spawnAgent",
          status: "completed",
          receiverThreadIds: ["thread-child"],
        },
        completedAtMs: 20,
      }),
    );
    expect((await spawned)[0]).toMatchObject({
      kind: "child-agent-activity",
      childAgentId: "thread-child",
    });
    return { f, acquired };
  }

  it.each([
    ["command", commandApproval],
    ["file change", fileApproval],
    ["permissions", permissionsApproval],
  ] as const)(
    "asks the person through the parent's approval path for a subagent's %s request",
    async (_name, makeRequest) => {
      const { f, acquired } = await parentWithSubagent();
      const asked = takeEvents(acquired.connection, 1);
      f.emit(makeRequest({ id: "child-request", threadId: "thread-child", turnId: "turn-child" }));
      expect((await asked)[0]).toMatchObject({
        kind: "approval-request",
        sessionId,
        requestId: "request-1",
      });
      await Effect.runPromise(
        acquired.connection.answerApproval({
          sessionId,
          requestId: "request-1",
          approved: true,
          scope: "once",
        }),
      );
      expect(f.calls.at(-1)).toMatchObject({
        method: "approval/respond",
        input: { providerRequestId: "child-request" },
      });
      expect(f.calls.at(-1)?.input).not.toMatchObject({ result: { decision: "decline" } });
      await acquired.close();
    },
  );

  it("reports a subagent's requested model, closing answer and thread usage only when Codex reports them", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        nativeSetup: ownSetup,
      }),
    );
    const observed = takeEvents(acquired.connection, 3);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "Delegate.", attachments: [], tools: [] }),
    );
    const collab = (id: string, item: Readonly<Record<string, unknown>>) =>
      notification("item/completed", {
        threadId: "thread-1",
        turnId: "turn-1",
        item: { type: "collabAgentToolCall", id, status: "completed", ...item },
        completedAtMs: 20,
      });
    f.emit(
      collab("collab-1", {
        tool: "spawnAgent",
        receiverThreadIds: ["thread-child", "thread-quiet"],
        model: "gpt-5.4-mini",
      }),
    );
    const breakdown = (inputTokens: number, outputTokens: number) => ({
      totalTokens: inputTokens + outputTokens,
      inputTokens,
      cachedInputTokens: 0,
      outputTokens,
      reasoningOutputTokens: 0,
    });
    f.emit(
      notification("thread/tokenUsage/updated", {
        threadId: "thread-child",
        turnId: "turn-child",
        tokenUsage: {
          total: breakdown(1200, 300),
          last: breakdown(10, 3),
          modelContextWindow: null,
        },
      }),
    );
    f.emit(
      collab("collab-2", {
        tool: "wait",
        receiverThreadIds: [],
        agentsStates: { "thread-child": { status: "completed", message: "Two tests fail." } },
      }),
    );
    const events = await observed;
    expect(events[0]).toMatchObject({ childAgentId: "thread-child", modelId: "gpt-5.4-mini" });
    expect(events[2]).toMatchObject({
      childAgentId: "thread-child",
      status: "completed",
      finalSummary: "Two tests fail.",
      usage: { inputTokens: 1200, outputTokens: 300, totalTokens: 1500 },
    });
    await acquired.close();

    const quiet = await parentWithSubagent();
    const finished = takeEvents(quiet.acquired.connection, 1);
    quiet.f.emit(
      notification("item/completed", {
        threadId: "thread-1",
        turnId: "turn-1",
        item: {
          type: "collabAgentToolCall",
          id: "collab-3",
          tool: "wait",
          status: "completed",
          receiverThreadIds: [],
          agentsStates: { "thread-child": { status: "completed", message: null } },
        },
        completedAtMs: 30,
      }),
    );
    const done = (await finished)[0];
    expect(done).toMatchObject({ status: "completed" });
    expect(done).not.toHaveProperty("modelId");
    expect(done).not.toHaveProperty("finalSummary");
    expect(done).not.toHaveProperty("usage");
    await quiet.acquired.close();
  });

  it("refuses a subagent's request outside the Project as it refuses the parent's, without asking", async () => {
    const { f, acquired } = await parentWithSubagent();
    f.emit(
      commandApproval({
        id: "child-outside",
        threadId: "thread-child",
        turnId: "turn-child",
        cwd: "/etc",
      }),
    );
    await vi.waitFor(() =>
      expect(f.calls.at(-1)).toEqual({
        method: "approval/respond",
        input: { providerRequestId: "child-outside", result: { decision: "decline" } },
      }),
    );
    await acquired.close();
  });

  it("judges a file change of a subagent's by the files it names, as the parent's own", async () => {
    const { f, acquired } = await parentWithSubagent("auto-accept-edits");
    const child = { threadId: "thread-child", turnId: "turn-child" };
    f.emit(fileChangeStarted({ ...child, itemId: "inside" }));
    f.emit(fileApproval({ ...child, id: "child-inside", itemId: "inside" }));
    await vi.waitFor(() =>
      expect(f.calls.at(-1)).toEqual({
        method: "approval/respond",
        input: { providerRequestId: "child-inside", result: { decision: "accept" } },
      }),
    );
    // Under Strict a change outside the Project is refused unseen.
    f.emit(fileChangeStarted({ ...child, itemId: "outside", files: ["/Users/person/todo.md"] }));
    f.emit(fileApproval({ ...child, id: "child-outside", itemId: "outside" }));
    await vi.waitFor(() =>
      expect(f.calls.at(-1)).toEqual({
        method: "approval/respond",
        input: { providerRequestId: "child-outside", result: { decision: "decline" } },
      }),
    );
    // Another thread's item of the same name says nothing about this one.
    const asked = raisedApproval(acquired.connection);
    f.emit(fileApproval({ id: "parent-unnamed", itemId: "inside" }));
    expect((await asked).description).toBe("Codex asks to change files and does not say which.");
    await acquired.close();
  });

  it("refuses every subagent request in Plan, as it refuses the parent's", async () => {
    const { f, acquired } = await parentWithSubagent("plan");
    f.emit(fileApproval({ id: "child-write", threadId: "thread-child", turnId: "turn-child" }));
    await vi.waitFor(() =>
      expect(f.calls.at(-1)).toEqual({
        method: "approval/respond",
        input: { providerRequestId: "child-write", result: { decision: "decline" } },
      }),
    );
    await acquired.close();
  });

  it("refuses a subagent calling the lead's question tool while the parent is running", async () => {
    const { f, acquired } = await parentWithSubagent();
    try {
      f.emit(
        dynamicToolCall({
          id: "child-question",
          threadId: "thread-child",
          turnId: "turn-child",
          tool: questionTool.name,
          arguments: {},
        }),
      );
      await vi.waitFor(() =>
        expect(f.calls.at(-1)).toMatchObject({
          method: "tool/respond",
          input: { providerRequestId: "child-question", result: { success: false } },
        }),
      );
    } finally {
      await acquired.close();
    }
  });

  it("hands a subagent's call to one of Octant's tools to the parent's session and answers it there", async () => {
    const { f, acquired } = await parentWithSubagent();
    const requested = takeEvents(acquired.connection, 1);
    f.emit(dynamicToolCall({ id: "child-tool", threadId: "thread-child", turnId: "turn-child" }));
    expect((await requested)[0]).toMatchObject({
      kind: "tool-request",
      sessionId,
      requestId: "request-1",
      toolName: "octant_browser",
    });
    await Effect.runPromise(
      acquired.connection.answerTool({
        sessionId,
        requestId: "request-1",
        resultJson: "{}",
        isError: false,
      }),
    );
    expect(f.calls.at(-1)).toMatchObject({
      method: "tool/respond",
      input: { providerRequestId: "child-tool", result: { success: true } },
    });
    await acquired.close();
  });

  it("refuses a subagent's requests still waiting when its parent's turn ends", async () => {
    const { f, acquired } = await parentWithSubagent();
    const asked = takeEvents(acquired.connection, 2);
    f.emit(
      commandApproval({ id: "child-waiting", threadId: "thread-child", turnId: "turn-child" }),
    );
    f.emit(
      dynamicToolCall({ id: "child-waiting-tool", threadId: "thread-child", turnId: "turn-child" }),
    );
    await asked;
    f.emit(
      notification("turn/completed", {
        threadId: "thread-1",
        turn: { id: "turn-1", status: "interrupted" },
      }),
    );
    await vi.waitFor(() => {
      expect(f.calls).toContainEqual({
        method: "approval/respond",
        input: { providerRequestId: "child-waiting", result: { decision: "decline" } },
      });
      expect(f.calls).toContainEqual({
        method: "tool/respond",
        input: {
          providerRequestId: "child-waiting-tool",
          result: expect.objectContaining({ success: false }),
        },
      });
    });
    await acquired.close();
  });

  it("leaves the parent's own pending requests to Codex when its turn ends", async () => {
    const f = fixture();
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
    await startSession(acquired.connection);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "approval", attachments: [], tools: [] }),
    );
    const asked = takeEvents(acquired.connection, 1);
    f.emit(commandApproval({ id: "parent-waiting" }));
    await asked;
    const ended = takeEvents(acquired.connection, 1);
    f.emit(
      notification("turn/completed", {
        threadId: "thread-1",
        turn: { id: "turn-1", status: "interrupted" },
      }),
    );
    await ended;
    expect(f.calls.some(({ method }) => method === "approval/respond")).toBe(false);
    await acquired.close();
  });

  it("refuses a subagent's request heard after its parent's turn ended, so the subagent never waits out of sight", async () => {
    const { f, acquired } = await parentWithSubagent();
    // Another thread mid-turn on the same connection keeps it listening.
    await Effect.runPromise(
      acquired.connection.start({
        sessionId: secondSessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "approval-gated",
        nativeSetup: ownSetup,
      }),
    );
    await Effect.runPromise(
      acquired.connection.send({
        sessionId: secondSessionId,
        prompt: "Other work.",
        attachments: [],
        tools: [],
      }),
    );
    const ended = takeEvents(acquired.connection, 1);
    f.emit(
      notification("turn/completed", {
        threadId: "thread-1",
        turn: { id: "turn-1", status: "completed" },
      }),
    );
    await ended;
    f.emit(commandApproval({ id: "child-late", threadId: "thread-child", turnId: "turn-child" }));
    f.emit(
      dynamicToolCall({ id: "child-late-tool", threadId: "thread-child", turnId: "turn-child" }),
    );
    await vi.waitFor(() => {
      expect(f.calls).toContainEqual({
        method: "approval/respond",
        input: { providerRequestId: "child-late", result: { decision: "decline" } },
      });
      expect(f.calls).toContainEqual({
        method: "tool/respond",
        input: {
          providerRequestId: "child-late-tool",
          result: expect.objectContaining({ success: false }),
        },
      });
    });
    await acquired.close();
  });

  it("keeps a subagent's web searches marking its parent after the parent's thread resumes on a new connection", async () => {
    let emit: (message: CodexServerMessage) => void = () => undefined;
    let turn = 0;
    const f = fixture({
      turnStart: async () => {
        turn += 1;
        emit(
          notification("turn/started", {
            threadId: "thread-1",
            turn: { id: `turn-${turn}`, status: "inProgress" },
          }),
        );
        if (turn === 1) {
          emit(
            notification("item/completed", {
              threadId: "thread-1",
              turnId: "turn-1",
              item: {
                type: "collabAgentToolCall",
                id: "collab-1",
                tool: "wait",
                status: "completed",
                receiverThreadIds: ["thread-child"],
                agentsStates: { "thread-child": { status: "completed" } },
              },
              completedAtMs: 20,
            }),
          );
        } else {
          emit(
            notification("item/started", {
              threadId: "thread-child",
              turnId: "turn-child",
              item: { type: "webSearch", id: "search-late", query: "late search" },
              startedAtMs: 30,
            }),
          );
        }
        return { turn: { id: `turn-${turn}`, status: "inProgress" } };
      },
    });
    emit = f.emit;
    const driver = makeCodexDriver(f.options());
    const first = await acquireConnection(driver, "code");
    await Effect.runPromise(
      first.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "full-access",
        nativeSetup: ownSetup,
      }),
    );
    const firstEvents = takeEvents(first.connection, 1);
    await Effect.runPromise(
      first.connection.send({ sessionId, prompt: "Wait.", attachments: [], tools: [] }),
    );
    expect((await firstEvents)[0]).toMatchObject({
      kind: "child-agent-activity",
      childAgentId: "thread-child",
      status: "completed",
    });
    await first.close();

    const second = await acquireConnection(driver, "code");
    await Effect.runPromise(
      second.connection.resume({
        sessionId: secondSessionId,
        resumeCursor: { driverKind: "codex", value: "thread-1" },
        executionPolicy: "full-access",
        nativeSetup: ownSetup,
      }),
    );
    const secondEvents = takeEvents(second.connection, 1);
    await Effect.runPromise(
      second.connection.send({
        sessionId: secondSessionId,
        prompt: "Go on.",
        attachments: [],
        tools: [],
      }),
    );
    expect((await secondEvents)[0]).toMatchObject({
      kind: "outside-content-read",
      target: "late search",
    });
    await second.close();
  });

  it("shows a subagent's own subagents as child runs under it and marks the thread for their searches", async () => {
    let emit: (message: CodexServerMessage) => void = () => undefined;
    const f = fixture({
      turnStart: async () => {
        emit(
          notification("turn/started", {
            threadId: "thread-1",
            turn: { id: "turn-1", status: "inProgress" },
          }),
        );
        emit(
          notification("item/completed", {
            threadId: "thread-1",
            turnId: "turn-1",
            item: {
              type: "collabAgentToolCall",
              id: "collab-1",
              tool: "spawnAgent",
              status: "completed",
              receiverThreadIds: ["thread-child"],
            },
            completedAtMs: 20,
          }),
        );
        emit(
          notification("item/completed", {
            threadId: "thread-child",
            turnId: "turn-child",
            item: {
              type: "collabAgentToolCall",
              id: "collab-2",
              tool: "spawnAgent",
              status: "completed",
              receiverThreadIds: ["thread-grandchild"],
              prompt: "Check the changelog",
            },
            completedAtMs: 25,
          }),
        );
        emit(
          notification("item/started", {
            threadId: "thread-grandchild",
            turnId: "turn-grandchild",
            item: { type: "webSearch", id: "search-deep", query: "deep search" },
            startedAtMs: 30,
          }),
        );
        return { turn: { id: "turn-1", status: "inProgress" } };
      },
    });
    emit = f.emit;
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "full-access",
        nativeSetup: ownSetup,
      }),
    );
    const events = takeEvents(acquired.connection, 3);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "Research.", attachments: [], tools: [] }),
    );
    const [child, grandchild, mark] = await events;
    expect(child).toMatchObject({ kind: "child-agent-activity", childAgentId: "thread-child" });
    expect(child).not.toHaveProperty("parentChildAgentId");
    expect(grandchild).toMatchObject({
      kind: "child-agent-activity",
      childAgentId: "thread-grandchild",
      parentChildAgentId: "thread-child",
      task: "Check the changelog",
      status: "running",
    });
    expect(mark).toMatchObject({ kind: "outside-content-read", target: "deep search" });
    await acquired.close();
  });

  it("shows Codex's own subagent as a child run and marks the thread when the subagent searches the web", async () => {
    let emit: (message: CodexServerMessage) => void = () => undefined;
    const f = fixture({
      turnStart: async () => {
        emit(
          notification("turn/started", {
            threadId: "thread-1",
            turn: { id: "turn-1", status: "inProgress" },
          }),
        );
        emit(
          notification("item/completed", {
            threadId: "thread-1",
            turnId: "turn-1",
            item: {
              type: "collabAgentToolCall",
              id: "collab-1",
              tool: "spawnAgent",
              status: "completed",
              receiverThreadIds: ["thread-child"],
              prompt: "Find the release notes\nand more private detail",
            },
            completedAtMs: 20,
          }),
        );
        emit(
          notification("item/started", {
            threadId: "thread-child",
            turnId: "turn-child",
            item: { type: "webSearch", id: "search-child", query: "octant release notes" },
            startedAtMs: 30,
          }),
        );
        return { turn: { id: "turn-1", status: "inProgress" } };
      },
    });
    emit = f.emit;
    const acquired = await acquireConnection(makeCodexDriver(f.options()), "code");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId: "gpt-5.4" as never,
        executionPolicy: "full-access",
        nativeSetup: ownSetup,
      }),
    );
    const events = takeEvents(acquired.connection, 2);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "Research it.", attachments: [], tools: [] }),
    );
    const [child, mark] = await events;
    expect(child).toMatchObject({
      kind: "child-agent-activity",
      childAgentId: "thread-child",
      status: "running",
      task: "Find the release notes",
    });
    expect(mark).toMatchObject({
      kind: "outside-content-read",
      source: "web-search",
      toolName: "webSearch",
      target: "octant release notes",
    });
    expect(JSON.stringify([child, mark])).not.toContain("private detail");
    await acquired.close();
  });
});

describe("Codex sessions begun outside Octant, native copies, and skill and plugin references", () => {
  /** The host's journal, as the session-ownership port reads it: the Codex threads Octant holds. */
  const journalHolding = (held: ReadonlySet<string>) => ({
    held: (driverKind: string) => (driverKind === "codex" ? held : new Set<string>()),
  });
  const fakeCodexDriver = (
    target: { readonly binaryPath: string },
    held: ReadonlySet<string> = new Set(),
  ) =>
    makeCodexDriver({
      instanceId,
      binaryPath: target.binaryPath,
      process: makeCodexProcessLive({
        octantVersion: "0.1.0-test",
        // Leave headroom for the fixture process to boot on a busy runner.
        startupTimeoutMs: 10_000,
        shutdownTimeoutMs: 50,
        // These cases assert the session wire, not the profile (see the
        // transport case above).
        versionProbeConfinement: {
          prepare: (input) => ({ command: input.executable, args: input.args }),
        },
        confinement: { prepare: (input) => ({ command: input.executable, args: input.args }) },
      }),
      runtimeRegistry: new ProviderRuntimeRegistry(),
      idleLeaseMs: 0,
      sessionOwnership: journalHolding(held),
    });

  it("offers the person's own Codex session in the folder, takes it up once, and gives it back when released", async () => {
    const target = processFixture("sessions", "0.170.0");
    const sessions = fakeCodexDriver(target).nativeSessions;
    if (sessions === undefined) throw new Error("Codex offers no sessions.");

    const listed = await Effect.runPromise(sessions.list({ instanceId, projectRoot }));
    // Octant's own thread and a subagent's are never offered.
    expect(listed).toEqual({
      sessions: [
        {
          nativeSessionId: "person-1",
          title: "Fix the login form",
          lastModified: 1_795_028_942_000,
          gitBranch: "fix-login",
        },
      ],
      more: false,
    });
    expect(
      processRecords(target.root).find(
        (record) => record.kind === "request" && record.method === "thread/list",
      ),
    ).toMatchObject({
      params: {
        cwd: projectRoot,
        sortKey: "updated_at",
        archived: false,
        sourceKinds: ["cli", "vscode", "exec", "appServer"],
      },
    });

    const adopt = (nativeSessionId: string, id = sessionId) =>
      Effect.runPromise(
        Effect.result(
          sessions.adopt({
            instanceId,
            projectRoot,
            mode: "code",
            sessionId: id,
            nativeSessionId,
            modelId: "gpt-5.4" as never,
          }),
        ),
      );
    const adopted = await adopt("person-1");
    expect(adopted).toMatchObject({
      _tag: "Success",
      success: {
        driverKind: "codex",
        value: "person-1",
        adopted: true,
        tools: [],
        toolDefinitions: [],
        binding: { instanceId, sessionId, projectRoot, mode: "code" },
      },
    });
    // The person's thread is read, never loaded, copied or written.
    const methods = processRecords(target.root)
      .filter((record) => record.kind === "request")
      .map((record) => record.method);
    expect(methods).toContain("thread/read");
    expect(methods).not.toContain("thread/resume");
    expect(methods).not.toContain("thread/fork");

    expect(await Effect.runPromise(sessions.list({ instanceId, projectRoot }))).toEqual({
      sessions: [],
      more: false,
    });
    expect(await adopt("person-1", secondSessionId)).toMatchObject({
      _tag: "Failure",
      failure: { message: "That Codex session already belongs to an Octant thread." },
    });

    // A release for another Octant session leaves the claim; this one's gives it back.
    await Effect.runPromise(
      sessions.release?.({ instanceId, nativeSessionId: "person-1", sessionId: secondSessionId }) ??
        Effect.void,
    );
    expect(await Effect.runPromise(sessions.list({ instanceId, projectRoot }))).toEqual({
      sessions: [],
      more: false,
    });
    await Effect.runPromise(
      sessions.release?.({ instanceId, nativeSessionId: "person-1", sessionId }) ?? Effect.void,
    );
    expect(
      (await Effect.runPromise(sessions.list({ instanceId, projectRoot }))).sessions.map(
        (session) => session.nativeSessionId,
      ),
    ).toEqual(["person-1"]);
  });

  it("refuses a Codex session from another folder, one Octant started, and one an Octant thread already holds", async () => {
    const sessions = fakeCodexDriver(
      processFixture("sessions", "0.170.0"),
      new Set(["person-held"]),
    ).nativeSessions;
    if (sessions === undefined) throw new Error("Codex offers no sessions.");
    const adopt = (nativeSessionId: string) =>
      Effect.runPromise(
        Effect.result(
          sessions.adopt({
            instanceId,
            projectRoot,
            mode: "work",
            sessionId,
            nativeSessionId,
            modelId: "gpt-5.4" as never,
          }),
        ),
      );
    for (const nativeSessionId of ["person-elsewhere", "octant-1", "../escape"])
      expect(await adopt(nativeSessionId)).toMatchObject({
        _tag: "Failure",
        failure: { category: "stale-resume" },
      });

    // The journal records an Octant thread holding it, so it is neither offered nor taken up.
    expect(await adopt("person-held")).toMatchObject({
      _tag: "Failure",
      failure: { message: "That Codex session already belongs to an Octant thread." },
    });
    expect(
      (await Effect.runPromise(sessions.list({ instanceId, projectRoot }))).sessions.map(
        (session) => session.nativeSessionId,
      ),
    ).toEqual(["person-1"]);
  });

  it("resumes a taken-up Codex session with Octant's tools offered, rather than handing it over as text", async () => {
    const f = fixture();
    const driver = makeCodexDriver(f.options());
    const cursor = {
      driverKind: "codex" as const,
      value: "person-1",
      tools: [],
      toolDefinitions: [],
      adopted: true as const,
      binding: {
        instanceId,
        sessionId,
        projectRoot,
        mode: "code" as const,
        modelId: decodeProviderModelId("gpt-5.4"),
      },
    };
    expect(
      driver.toolCatalogContinuation?.({ resumeCursor: cursor, tools: [BROWSER_TOOL_DEFINITION] }),
    ).toBe("unchanged");
    const acquired = await acquireConnection(driver, "code");
    await Effect.runPromise(
      acquired.connection.resume({
        sessionId,
        resumeCursor: cursor,
        executionPolicy: "approval-gated",
        modelId: "gpt-5.4" as never,
        tools: [BROWSER_TOOL_DEFINITION],
      }),
    );
    expect(f.calls).toContainEqual(
      expect.objectContaining({
        method: "thread/resume",
        input: expect.objectContaining({ threadId: "person-1" }),
      }),
    );
    // The session has no Octant tools, so no rule describes one to its model.
    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "Carry on.",
        context: [{ kind: "instructions", tool: "octant_browser", text: "Use the browser." }],
        attachments: [],
        tools: [BROWSER_TOOL_DEFINITION],
      }),
    );
    const turn = f.calls.find((call) => call.method === "turn/start")?.input as CodexTurnStartInput;
    expect(JSON.stringify(turn)).not.toContain("Use the browser.");
    await acquired.close();
  });

  it("copies a session at a turn with Codex's own fork, on a process that closes before the copy is resumed", async () => {
    const f = fixture({
      version: "0.170.0",
      threadFork: async (value) => ({
        thread: { id: `copy-of-${value.threadId}` },
        model: "gpt-5.4",
        modelProvider: "openai",
        serviceTier: null,
        cwd: value.cwd,
      }),
    });
    const driver = makeCodexDriver(f.options());
    const source = {
      driverKind: "codex" as const,
      value: "thread-source",
      tools: ["octant_browser"],
      toolDefinitions: [{ name: "octant_browser", digest: "a".repeat(64) }],
      binding: {
        instanceId,
        sessionId,
        projectRoot,
        mode: "code" as const,
        modelId: decodeProviderModelId("gpt-5.4"),
      },
    };
    const fork = (overrides: Partial<Parameters<NonNullable<typeof driver.forkSession>>[0]> = {}) =>
      Effect.runPromise(
        driver.forkSession?.({
          instanceId,
          sessionId: secondSessionId,
          source,
          anchor: "turn-2",
          projectRoot,
          mode: "code",
          modelId: decodeProviderModelId("gpt-5.4"),
          ...overrides,
        }) ?? Effect.succeed(undefined),
      );

    const copied = await fork();
    expect(copied).toEqual({
      driverKind: "codex",
      value: "copy-of-thread-source",
      tools: source.tools,
      toolDefinitions: source.toolDefinitions,
      binding: {
        instanceId,
        sessionId: secondSessionId,
        projectRoot,
        mode: "code",
        modelId: "gpt-5.4",
      },
    });
    expect(f.calls).toContainEqual({
      method: "thread/fork",
      input: {
        threadId: "thread-source",
        lastTurnId: "turn-2",
        cwd: projectRoot,
        excludeTurns: true,
      },
    });
    // The copying process is gone, so the copy's own lease can resume it.
    expect(f.startCount()).toBe(1);
    expect(f.closeCount()).toBe(1);

    // Another folder or mode, a blank anchor, or a Codex whose fork cannot cut at a turn goes back as the text handoff.
    expect(await fork({ projectRoot: "/tmp/another-project" })).toBeUndefined();
    expect(await fork({ mode: "work" })).toBeUndefined();
    expect(await fork({ anchor: "   " })).toBeUndefined();
    const older = fixture({
      version: "0.142.5",
      threadFork: async () => {
        throw new Error("never asked");
      },
    });
    expect(
      await Effect.runPromise(
        makeCodexDriver(older.options()).forkSession?.({
          instanceId,
          sessionId: secondSessionId,
          source,
          anchor: "turn-2",
          projectRoot,
          mode: "code",
          modelId: decodeProviderModelId("gpt-5.4"),
        }) ?? Effect.succeed(undefined),
      ),
    ).toBeUndefined();
    expect(older.calls.some((call) => call.method === "thread/fork")).toBe(false);

    // A copy that fails closes its short-lived process and surfaces the failure so the caller falls back to text handoff.
    const failing = fixture({
      version: "0.170.0",
      threadFork: async () => {
        throw new Error("fork failed");
      },
    });
    const failed = await Effect.runPromise(
      Effect.exit(
        makeCodexDriver(failing.options()).forkSession?.({
          instanceId,
          sessionId: secondSessionId,
          source,
          anchor: "turn-2",
          projectRoot,
          mode: "code",
          modelId: decodeProviderModelId("gpt-5.4"),
        }) ?? Effect.succeed(undefined),
      ),
    );
    expect(failed._tag).toBe("Failure");
    expect(failing.startCount()).toBe(1);
    expect(failing.closeCount()).toBe(1);
  });

  it("reports session rollback supported only from Codex 0.143.0 onward", async () => {
    for (const version of ["0.143.0", "0.144.4", "0.170.0"]) {
      const f = fixture({ version });
      const probe = await Effect.runPromise(
        Effect.scoped(makeCodexDriver(f.options()).probe({ instanceId })),
      );
      expect(probe.capabilities.sessionRollback).toBe("supported");
    }
    for (const version of ["0.142.5", "0.143.0-alpha.1"]) {
      const f = fixture({ version });
      const probe = await Effect.runPromise(
        Effect.scoped(makeCodexDriver(f.options()).probe({ instanceId })),
      );
      expect(probe.capabilities.sessionRollback).toBe("unsupported");
    }
  });

  it("makes each of two concurrent copies on its own process, so neither copy is still held when it is returned", async () => {
    let releaseFirst: () => void = () => undefined;
    const firstAsked = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let forks = 0;
    const f = fixture({
      version: "0.170.0",
      threadFork: async (value) => {
        forks += 1;
        // The first copy waits until the second has started, so both are in flight at once.
        if (forks === 1) await firstAsked;
        else releaseFirst();
        return {
          thread: { id: `copy-for-${value.lastTurnId}` },
          model: "gpt-5.4",
          modelProvider: "openai",
          serviceTier: null,
          cwd: value.cwd,
        };
      },
    });
    const driver = makeCodexDriver(f.options());
    const source = {
      driverKind: "codex" as const,
      value: "thread-source",
      binding: {
        instanceId,
        sessionId,
        projectRoot,
        mode: "code" as const,
        modelId: decodeProviderModelId("gpt-5.4"),
      },
    };
    const copy = (id: typeof sessionId, anchor: string) =>
      Effect.runPromise(
        driver.forkSession?.({
          instanceId,
          sessionId: id,
          source,
          anchor,
          projectRoot,
          mode: "code",
          modelId: decodeProviderModelId("gpt-5.4"),
        }) ?? Effect.succeed(undefined),
      );
    const third = decodeProviderSessionId("90000000-0000-4000-8000-000000000063");
    const copies = await Promise.all([copy(secondSessionId, "turn-1"), copy(third, "turn-2")]);
    expect(copies.map((copied) => copied?.value)).toEqual(["copy-for-turn-1", "copy-for-turn-2"]);
    expect(f.startCount()).toBe(2);
    expect(f.closeCount()).toBe(2);
  });

  it("lists the account's own Codex skills and installed plugins for the composer's @ menu", async () => {
    const target = processFixture("sessions", "0.170.0");
    const result = await Effect.runPromise(
      Effect.scoped(fakeCodexDriver(target).probe({ instanceId })),
    );
    // A Project's skill is not the account's, and is not offered here.
    expect(result.mentions).toEqual([
      { kind: "skill", name: "tidy", description: "Tidy the code" },
      { kind: "plugin", name: "docs", description: "Search the docs" },
    ]);

    // For a thread folder whose launch loads Project skills, `skills/list` returns them marked project.
    const driver = fakeCodexDriver(target);
    const threadMentions = await Effect.runPromise(
      driver.listMentions?.({
        instanceId,
        projectRoot,
        nativeSetup: {
          subagents: true,
          webTools: true,
          skills: true,
          toolServers: true,
          hooks: true,
          projectCode: true,
        },
      }) ?? Effect.succeed([]),
    );
    expect(threadMentions).toEqual([
      { kind: "skill", name: "local", scope: "project", description: "A Project skill" },
      { kind: "skill", name: "tidy", description: "Tidy the code" },
      { kind: "plugin", name: "docs", description: "Search the docs" },
    ]);
  });

  it("sends the skills and plugins a prompt names as Codex input items, never one switched off for the thread", async () => {
    const userSkill = {
      name: "tidy",
      path: "/home/person/.codex/skills/tidy/SKILL.md",
      scope: "user",
    };
    const projectSkill = {
      name: "local",
      path: `${projectRoot}/.agents/skills/local/SKILL.md`,
      scope: "repo",
    };
    const f = fixture({
      skillsList: async () => ({
        data: [
          {
            skills: [
              { ...userSkill, enabled: true },
              { ...projectSkill, enabled: true },
              {
                name: "off",
                path: "/home/person/.codex/skills/off/SKILL.md",
                scope: "user",
                enabled: false,
              },
            ],
            errors: [],
          },
        ],
      }),
      pluginInstalled: async () => ({
        marketplaces: [
          {
            plugins: [
              { id: "docs@local", name: "docs", installed: true, enabled: true },
              { id: "mail@local", name: "mail", installed: true, enabled: false },
              ...["provider", "model", "computer"].map((name) => ({
                id: `${name}@local`,
                name,
                installed: true,
                enabled: true,
              })),
            ],
          },
        ],
      }),
    });
    const driver = makeCodexDriver(f.options());
    const turnInput = async (mode: "chat" | "code", prompt: string) => {
      const before = f.calls.length;
      const acquired = await acquireConnection(driver, mode);
      await startSession(acquired.connection);
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt, attachments: [], tools: [] }),
      );
      await acquired.close();
      const turn = f.calls.slice(before).find((call) => call.method === "turn/start");
      return (turn?.input as CodexTurnStartInput | undefined)?.input;
    };

    expect(
      await turnInput("code", "Use $tidy and $local, $off, then ask @docs and @mail."),
    ).toEqual([
      { type: "text", text: "Use $tidy and $local, $off, then ask @docs and @mail." },
      { type: "skill", name: "tidy", path: userSkill.path },
      { type: "mention", name: "docs", path: "plugin://docs@local" },
    ]);
    const tagged =
      "Review @model(account/check) and @provider(team) on @computer(db74042e-f9f5-429a-8141-b06961f23a1d, project=0eca8218-cf17-4ed6-9bca-c52a07db674a)";
    expect(await turnInput("code", tagged)).toEqual([{ type: "text", text: tagged }]);
    expect(await turnInput("code", tagged + " with @provider.")).toEqual([
      { type: "text", text: tagged + " with @provider." },
      { type: "mention", name: "provider", path: "plugin://provider@local" },
    ]);
    // A text thread has its plugins switched off, so it names none.
    expect(await turnInput("chat", "Ask @docs.")).toEqual([{ type: "text", text: "Ask @docs." }]);
  });

  it("lists Project Codex skills marked project alongside account skills only when nativeSetup.skills is on", async () => {
    const f = fixture({
      skillsList: async (input) => ({
        data: [
          {
            skills: [
              {
                name: "tidy",
                description: "Tidy the code",
                path: "/home/person/.codex/skills/tidy/SKILL.md",
                scope: "user",
                enabled: true,
              },
              ...(input.cwds.length === 1
                ? [
                    {
                      name: "local",
                      description: "Deploy this Project",
                      path: `${input.cwds[0]}/.agents/skills/local/SKILL.md`,
                      scope: "repo",
                      enabled: true,
                    },
                    {
                      name: "disabled-local",
                      description: "Disabled Project skill",
                      path: `${input.cwds[0]}/.agents/skills/disabled-local/SKILL.md`,
                      scope: "repo",
                      enabled: false,
                    },
                  ]
                : []),
            ],
            errors: [],
          },
        ],
      }),
      pluginInstalled: async () => ({
        marketplaces: [
          {
            plugins: [
              {
                id: "docs@local",
                name: "docs",
                installed: true,
                enabled: true,
                interface: { shortDescription: "Search the docs" },
              },
            ],
          },
        ],
      }),
    });
    const driver = makeCodexDriver(f.options());
    const nativeOn = {
      subagents: true,
      webTools: true,
      skills: true,
      toolServers: true,
      hooks: true,
      projectCode: true,
    } as const;

    const withProject = await Effect.runPromise(
      driver.listMentions?.({ instanceId, projectRoot, nativeSetup: nativeOn }) ??
        Effect.succeed([]),
    );
    expect(withProject).toEqual([
      { kind: "skill", name: "local", scope: "project", description: "Deploy this Project" },
      { kind: "skill", name: "tidy", description: "Tidy the code" },
      { kind: "plugin", name: "docs", description: "Search the docs" },
    ]);
    expect(f.calls.filter(({ method }) => method === "skills/list")).toEqual([
      { method: "skills/list", input: { cwds: [projectRoot], forceReload: true } },
    ]);
    // Listing Project skills grants the short-lived runtime read-only access to the folder and closes it right after.
    expect(f.authorities()).toEqual([{ kind: "catalog", readOnlyFolders: [projectRoot] }]);
    expect(f.closeCount()).toBe(1);

    f.calls.length = 0;
    const withProjectOff = await Effect.runPromise(
      driver.listMentions?.({
        instanceId,
        projectRoot,
        nativeSetup: { ...nativeOn, skills: false },
      }) ?? Effect.succeed([]),
    );
    expect(withProjectOff).toEqual([
      { kind: "skill", name: "tidy", description: "Tidy the code" },
      { kind: "plugin", name: "docs", description: "Search the docs" },
    ]);
    expect(f.calls.filter(({ method }) => method === "skills/list")).toEqual([
      { method: "skills/list", input: { cwds: [] } },
    ]);
    expect(f.authorities()).toEqual([
      { kind: "catalog", readOnlyFolders: [projectRoot] },
      { kind: "catalog" },
    ]);

    f.calls.length = 0;
    const withoutSetup = await Effect.runPromise(
      driver.listMentions?.({ instanceId, projectRoot }) ?? Effect.succeed([]),
    );
    expect(withoutSetup).toEqual([
      { kind: "skill", name: "tidy", description: "Tidy the code" },
      { kind: "plugin", name: "docs", description: "Search the docs" },
    ]);
    expect(f.calls.filter(({ method }) => method === "skills/list")).toEqual([
      { method: "skills/list", input: { cwds: [] } },
    ]);
  });

  it("prefers a Project skill over an account skill of the same name and omits Project skills when there is no folder", async () => {
    const f = fixture({
      skillsList: async () => ({
        data: [
          {
            skills: [
              // Account skill returned before the Project skill of the same name.
              {
                name: "deploy",
                description: "Account deploy",
                path: "/home/person/.codex/skills/deploy/SKILL.md",
                scope: "user",
                enabled: true,
              },
              {
                name: "deploy",
                description: "Project deploy",
                path: `${projectRoot}/.agents/skills/deploy/SKILL.md`,
                scope: "repo",
                enabled: true,
              },
            ],
            errors: [],
          },
        ],
      }),
      pluginInstalled: async () => ({
        marketplaces: [
          {
            plugins: [
              // Same name as the skill, different kind: plugin stays listed beside the skill.
              {
                id: "deploy@local",
                name: "deploy",
                installed: true,
                enabled: true,
                interface: { shortDescription: "Deploy plugin" },
              },
            ],
          },
        ],
      }),
    });
    const driver = makeCodexDriver(f.options());
    const nativeOn = {
      subagents: true,
      webTools: true,
      skills: true,
      toolServers: true,
      hooks: true,
      projectCode: true,
    } as const;

    const withFolder = await Effect.runPromise(
      driver.listMentions?.({ instanceId, projectRoot, nativeSetup: nativeOn }) ??
        Effect.succeed([]),
    );
    expect(withFolder).toEqual([
      { kind: "skill", name: "deploy", scope: "project", description: "Project deploy" },
      { kind: "plugin", name: "deploy", description: "Deploy plugin" },
    ]);

    // Without a folder (for example, Chat), Project skills are never returned even if skills is on.
    const withoutFolder = await Effect.runPromise(
      driver.listMentions?.({ instanceId, nativeSetup: nativeOn }) ?? Effect.succeed([]),
    );
    expect(withoutFolder).toEqual([
      { kind: "skill", name: "deploy", description: "Account deploy" },
      { kind: "plugin", name: "deploy", description: "Deploy plugin" },
    ]);
  });
});
