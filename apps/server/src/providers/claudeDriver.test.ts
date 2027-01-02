import type { ThreadRoute } from "@octant/contracts/thread-route";
import { fileAnswer, questionTool } from "./managedQuestion.test-support";
import { applyProtectedFilesChoice, currentProtectedFilesChoice } from "../process/secretGuard";
import { claudeSandboxToolchainReads } from "./claudeSandboxToolchain";
import {
  decodeProviderInstanceId,
  decodeProviderSessionId,
  type ClaudeAuthentication,
  type ContextEntryId,
  type PermissionPersistence,
  type ProviderContextBlock,
  type ProviderFailure,
  type ProviderExecutionPolicy,
  type ProviderModelId,
  type ProviderNativeSetup,
  type ProviderRuntimeEvent,
} from "@octant/contracts";
import { Effect, Exit, Fiber, Option, PubSub, Scope, Stream } from "effect";
import {
  WINDOWS_KEPT_SANDBOX_REFUSAL,
  WINDOWS_STRICT_REFUSAL,
} from "@octant/domain/guardrail-policy";
import {
  renderProviderContextSections,
  renderProviderTurnPrompt,
} from "@octant/provider-sdk/thread-conformance";
import type {
  ProviderBackgroundWork,
  ProviderServerPlacement,
  ProviderWakeup,
  ProviderWakeupRequest,
  ProviderWakeupSchedule,
} from "@octant/provider-sdk/driver";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { runApprovalAnswerConformance } from "@octant/provider-sdk/conformance";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { ProviderCredentialResolver } from "./credentialBrokerClient";
import type {
  ClaudeAgentSdkPort,
  ClaudeDecodedMessage,
  ClaudeOpenQueryInput,
  ClaudeQueryPort,
  ClaudeSessionMetadata,
} from "./claudeAgentSdkPort";
import {
  CLAUDE_ATTACHMENTS_READ_ONLY,
  CLAUDE_MEMORY_WRITE_REFUSAL,
  claudeMemoryWriteRefusal,
  CLAUDE_PLAN_CAPTURED_MESSAGE,
  CLAUDE_PLAN_MISSING_MESSAGE,
  CLAUDE_PLAN_MCP_SERVER_REFUSAL,
  CLAUDE_IN_PLACE_PLAN_REFUSAL,
  claudeExecutionOptions,
  claudeOffersCodeMode,
  claudeSandboxSettings,
  claudeFileToolSecretRefusal,
  claudeOwnRulesDecide,
  claudeSearchesRunUnguarded,
  claudeArtifactCall,
  claudeArtifactCallRefusal,
  claudeOctantConfiguresSandbox,
  claudeOffersArtifacts,
  claudeOwnPermissions,
  claudeCallsServerOff,
  claudeWithheldTools,
  CLAUDE_LEVEL_CHANGE_REFUSAL,
  CLAUDE_WAKEUP_UNAVAILABLE,
  CLAUDE_SERVER_PROTECTED_REFUSAL,
  CLAUDE_SERVER_SEARCH_REFUSAL,
  claudeServerFileToolSecretRefusal,
  claudeSessionMessages,
  makeClaudeDriver,
} from "./claudeDriver";
import { CLAUDE_SERVER_STRICT_REFUSAL, claudeServerSignInRefusal } from "./claudeServerProcess";
import type { ClaudeResumeIdentity, ClaudeResumeIdentityPort } from "./claudeDriver";
import {
  makeClaudeEnvironmentScope,
  REQUIRED_GUARDS,
  sanitizeClaudeEnvironment,
  type ClaudeEnvironmentScope,
  type ClaudeEnvironmentScopeOptions,
} from "./claudeEnvironment";
import {
  claudeLoginKeychainPath,
  claudePlanRunsCommands,
  claudeProjectFolderName,
  claudeSignInEnvironmentDigest,
  makeClaudeProcessLive,
  type ClaudeProcessPort,
} from "./claudeProcess";
import {
  createProviderRuntimeLifecyclePort,
  ProviderRuntimeRegistry,
} from "./providerRuntimeRegistry";
import { draftGitText } from "../checkout/codeGitDraftService";
import { makeContextSummaryGenerator } from "../context/contextSummaryGenerator";
import { completeOnceOutcome } from "../harness/nativeHarnessSingleShot";
import { makeThreadHandOffCompletion } from "../threadHandOffCompletion";
import type { ProviderRuntimeNetworkPort } from "../network/providerRuntimeNetwork";
import { ProcessAuthorityClock } from "../processAuthorityClock";

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000701");
const otherInstanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000702");
const sessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000703");
const otherSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000704");
const modelId = "claude-sonnet" as ProviderModelId;
const projectRoot = "/tmp/octant-claude-project";
const observedAt = "2026-07-16T12:00:00.000Z";
const readyCapabilities = {
  streaming: "supported",
  resume: "supported",
  interruption: "supported",
  approvals: "supported",
  userQuestions: "supported",
  reasoning: "supported",
  usage: "supported",
  toolActivity: "supported",
  fileChanges: "supported",
  diffs: "supported",
  taskProgress: "supported",
  nativeChildAgents: "unsupported",
  harnessAutoReview: "supported",
  nativeAttachments: "unsupported",
  nativeWebResearch: "unsupported",
  appManagedTools: "supported",
  citations: "unsupported",
} as const;

const initialized = (
  sdkSessionId: string,
  root = projectRoot,
  model: string = modelId,
  runtimeVersion = "2.1.211",
): ClaudeDecodedMessage => ({
  kind: "initialized",
  sessionId: sdkSessionId,
  projectRoot: root,
  model,
  requestedModel: model,
  permissionMode: "default",
  tools: ["Read", "Grep", "Glob", "Edit", "Write", "Bash", "AskUserQuestion"],
  capabilities: ["interrupt_receipt_v1"],
  runtimeVersion,
});

const completed = (sdkSessionId: string): ClaudeDecodedMessage => ({
  kind: "result",
  sessionId: sdkSessionId,
  outcome: "success",
  subtype: "success",
  stopReason: "end_turn",
  terminalReason: "completed",
  usage: {
    inputTokens: 3,
    outputTokens: 5,
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: 0,
  },
  permissionDenials: [],
});

const interrupted = (sdkSessionId: string): ClaudeDecodedMessage => ({
  kind: "result",
  sessionId: sdkSessionId,
  outcome: "error",
  subtype: "error_during_execution",
  stopReason: null,
  terminalReason: "aborted_streaming",
  usage: {
    inputTokens: 3,
    outputTokens: 1,
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: 0,
  },
  permissionDenials: [],
});

class FakeQuery implements ClaudeQueryPort {
  readonly initialization: ClaudeQueryPort["initialization"] = {
    models: [
      {
        id: modelId,
        resolvedId: "claude-sonnet-4-5",
        displayName: "Claude Sonnet",
        description: "Balanced",
        supportsEffort: true,
        supportedEffortLevels: ["low", "high"],
      },
    ],
    account: { ready: true, apiProvider: "firstParty" },
    compactAnnounced: true,
  };
  readonly sent: string[] = [];
  readonly compactionRequests = vi.fn(() => Effect.void);
  readonly requestCompaction = () => this.compactionRequests();
  readonly interrupt = vi.fn(() => Effect.void);
  readonly stopTask = vi.fn((_taskId: string) => Effect.succeed("requested" as const));
  readonly backgroundTask = vi.fn((_toolUseId: string) =>
    Effect.succeed("backgrounded" as "backgrounded" | "not-found" | "unsupported"),
  );
  readonly forceKill = vi.fn(() => Effect.void);
  readonly setPermissionMode = vi.fn<ClaudeQueryPort["setPermissionMode"]>(() => Effect.void);
  readonly supportedModels = vi.fn(() => Effect.succeed(this.initialization.models));
  readonly accountInfo = vi.fn<ClaudeQueryPort["accountInfo"]>(() =>
    Effect.succeed(this.initialization.account),
  );
  readonly readPlanUsage = vi.fn<ClaudeQueryPort["readPlanUsage"]>(() => Effect.succeed(undefined));
  readonly close = vi.fn(() => Effect.void);
  /** Whether the prompt hook runs for each message, as it does unless a policy turns hooks off. */
  hookRuns = true;
  settlingResult = false;
  readonly isResultSettling = () => this.settlingResult;
  lastSteerStartedTurn?: () => void;
  readonly send = vi.fn(
    ({
      text,
      context,
      onContextDelivered,
      onSteerStartedTurn,
    }: Parameters<ClaudeQueryPort["send"]>[0]) =>
      Effect.sync(() => {
        this.sent.push(text);
        if (onSteerStartedTurn !== undefined) this.lastSteerStartedTurn = onSteerStartedTurn;
        if (this.hookRuns && context !== undefined) onContextDelivered?.();
      }),
  );
  readonly messages: Stream.Stream<ClaudeDecodedMessage, ProviderFailure>;
  readonly sessionId: Effect.Effect<string, ProviderFailure>;

  private readonly pubsub = Effect.runSync(PubSub.unbounded<ClaudeDecodedMessage>());

  constructor(
    readonly sdkSessionId: string,
    stream?: Stream.Stream<ClaudeDecodedMessage, ProviderFailure>,
    model: string = modelId,
    account: ClaudeQueryPort["initialization"]["account"] = {
      ready: true,
      apiProvider: "firstParty",
    },
    announcesSession = true,
    models: ClaudeQueryPort["initialization"]["models"] = [],
    autoCompactThreshold?: number,
    compactAnnounced = true,
    runtimeVersion?: string,
  ) {
    this.initialization = {
      ...this.initialization,
      compactAnnounced,
      account,
      ...(models.length === 0 ? {} : { models }),
      ...(autoCompactThreshold === undefined
        ? {}
        : { autoCompactThreshold, contextWindow: 200_000 }),
    };
    this.sessionId = announcesSession ? Effect.succeed(sdkSessionId) : Effect.never;
    this.messages =
      stream ??
      Stream.concat(
        Stream.make(initialized(sdkSessionId, projectRoot, model, runtimeVersion)),
        Stream.fromPubSub(this.pubsub),
      );
  }

  emit(message: ClaudeDecodedMessage): Promise<boolean> {
    return Effect.runPromise(PubSub.publish(this.pubsub, message));
  }

  end(): Promise<void> {
    return Effect.runPromise(PubSub.shutdown(this.pubsub));
  }
}

function harness(
  authentication: ClaudeAuthentication = "subscription",
  permissionPersistence: PermissionPersistence = "current-session",
  options: {
    readonly models?: ClaudeQueryPort["initialization"]["models"];
    readonly autoCompactThreshold?: number;
    readonly compactAnnounced?: boolean;
    readonly configDirectory?: string;
    readonly accountDirectory?: (instanceId: string) => string | undefined;
    readonly runtimeVersion?: string;
    readonly artifactDelivery?: () => boolean;
    readonly codeMode?: () => boolean;
    readonly chromeAvailable?: () => Promise<boolean>;
    readonly onDiagnostic?: (message: string) => void;
    readonly ownMemory?: () => boolean;
    readonly planMcpServers?: () => ReadonlyArray<string>;
    readonly runtimeNetwork?: ProviderRuntimeNetworkPort;
    readonly authorityNow?: () => number;
    readonly platform?: NodeJS.Platform;
    readonly maxTrackedToolUses?: number;
    readonly runtimeTurnsPerTurn?: () => number;
    readonly hostStrict?: () => boolean;
    readonly gitIdentity?: (checkoutRoot: string) => Promise<{ name?: string; email?: string }>;
    readonly makeEnvironmentScope?: (
      authentication: ClaudeAuthentication,
      options?: ClaudeEnvironmentScopeOptions,
    ) => Effect.Effect<ClaudeEnvironmentScope, ProviderFailure, Scope.Scope>;
  } = {},
) {
  const queries: FakeQuery[] = [];
  const opens: ClaudeOpenQueryInput[] = [];
  const sessions = new Map<string, ClaudeSessionMetadata>();
  let queryNumber = 0;
  let requestNumber = 0;
  let openQueryImpl: ClaudeAgentSdkPort["openQuery"] = (input) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        opens.push({ ...input, authEnvironment: { ...input.authEnvironment } });
        const query = new FakeQuery(
          input.resumeSessionId ?? `sdk-session-${++queryNumber}`,
          undefined,
          input.model,
          undefined,
          true,
          options.models ?? [],
          options.autoCompactThreshold,
          options.compactAnnounced ?? true,
          options.runtimeVersion,
        );
        queries.push(query);
        sessions.set(query.sdkSessionId, {
          sessionId: query.sdkSessionId,
          projectRoot: input.projectRoot,
          lastModified: 10,
        });
        return query;
      }),
      (query) => query.close(),
    );
  const sdk: ClaudeAgentSdkPort = {
    openQuery: (input) => openQueryImpl(input),
    findSession: vi.fn(({ sessionId: sdkSessionId, projectRoot: root }) =>
      Effect.succeed(
        sessions.get(sdkSessionId)?.projectRoot === root ? sessions.get(sdkSessionId) : undefined,
      ),
    ),
    forkSession: vi.fn(({ sessionId: sdkSessionId, projectRoot: root, upToMessageId }) =>
      Effect.sync(() => {
        const copied = `${sdkSessionId}-through-${upToMessageId}`;
        sessions.set(copied, { sessionId: copied, projectRoot: root, lastModified: 11 });
        return copied;
      }),
    ),
    listSessions: vi.fn(({ projectRoot: root }) =>
      Effect.succeed([...sessions.values()].filter((session) => session.projectRoot === root)),
    ),
  };
  const process: ClaudeProcessPort = {
    probeVersion: vi.fn(() => Effect.succeed(options.runtimeVersion ?? "2.1.211")),
    probeSubscription: vi.fn(() => Effect.succeed("authenticated" as const)),
    forget: vi.fn(),
    spawn: vi.fn() as ClaudeProcessPort["spawn"],
  };
  const credentialResolver: ProviderCredentialResolver = {
    has: vi.fn(async () => true),
    resolve: vi.fn(async () => "api-key-secret-sentinel"),
  };
  const releasedEnvironments: NodeJS.ProcessEnv[] = [];
  const makeEnvironmentScope = (
    mode: ClaudeAuthentication,
    options?: {
      readonly apiKey?: string;
      readonly configDirectory?: string;
    },
  ): Effect.Effect<ClaudeEnvironmentScope, ProviderFailure, Scope.Scope> =>
    Effect.acquireRelease(
      Effect.sync(() => ({
        environment:
          options?.configDirectory !== undefined
            ? {
                PATH: "/usr/bin",
                CLAUDE_CONFIG_DIR: options.configDirectory,
                CLAUDE_SECURESTORAGE_CONFIG_DIR: options.configDirectory,
                ...(mode === "api-key" && options.apiKey !== undefined
                  ? { ANTHROPIC_API_KEY: options.apiKey }
                  : {}),
              }
            : mode === "api-key"
              ? { PATH: "/usr/bin", ANTHROPIC_API_KEY: options?.apiKey }
              : {
                  PATH: "/usr/bin",
                  CLAUDE_CONFIG_DIR: "/provider-native",
                },
      })),
      ({ environment }) =>
        Effect.sync(() => {
          delete environment.ANTHROPIC_API_KEY;
          releasedEnvironments.push(environment);
        }),
    );
  const runtimeRegistry = new ProviderRuntimeRegistry();
  runtimeRegistry.setObservedState({
    instanceId,
    readiness: "ready",
    processState: "stopped",
    detectedVersion: "2.1.211",
    models: [
      {
        id: modelId,
        displayName: "Claude Sonnet",
        source: "discovered",
        verification: "verified",
        reasoning: "supported",
        inputModalities: ["text", "image"],
        options: [
          { id: "effort", displayName: "Effort", kind: "selection", values: ["low", "high"] },
        ],
      },
    ],
    capabilities: readyCapabilities,
    lastSuccessfulProbeAt: observedAt,
    observedAt,
  });
  const resumeIdentities = new Map<string, ClaudeResumeIdentity>();
  const resumeIdentityPort: ClaudeResumeIdentityPort = {
    lookup: vi.fn(async ({ sdkSessionId }, signal) => {
      if (signal.aborted) throw new Error("cancelled");
      return resumeIdentities.get(sdkSessionId);
    }),
    put: vi.fn(async (identity, signal) => {
      if (signal.aborted) throw new Error("cancelled");
      resumeIdentities.set(identity.sdkSessionId, identity);
    }),
    remove: vi.fn(async ({ sdkSessionId }, signal) => {
      if (signal.aborted) throw new Error("cancelled");
      resumeIdentities.delete(sdkSessionId);
    }),
  };
  const makeDriver = (selectedAuthentication = authentication) =>
    makeClaudeDriver({
      instanceId,
      binaryPath: "/opt/homebrew/bin/claude",
      authentication: selectedAuthentication,
      ...(options.runtimeTurnsPerTurn === undefined
        ? {}
        : { runtimeTurnsPerTurn: options.runtimeTurnsPerTurn }),
      ...(options.hostStrict === undefined ? {} : { hostStrict: options.hostStrict }),
      ...(options.configDirectory === undefined
        ? {}
        : { configDirectory: options.configDirectory }),
      ...(options.accountDirectory === undefined
        ? {}
        : { accountDirectory: options.accountDirectory }),
      ...(options.artifactDelivery === undefined
        ? {}
        : { artifactDelivery: options.artifactDelivery }),
      ...(options.codeMode === undefined ? {} : { codeMode: options.codeMode }),
      ...(options.chromeAvailable === undefined
        ? {}
        : { chromeAvailable: options.chromeAvailable }),
      ...(options.onDiagnostic === undefined ? {} : { onDiagnostic: options.onDiagnostic }),
      ...(options.ownMemory === undefined ? {} : { ownMemory: options.ownMemory }),
      ...(options.planMcpServers === undefined ? {} : { planMcpServers: options.planMcpServers }),
      ...(options.gitIdentity === undefined ? {} : { gitIdentity: options.gitIdentity }),
      ...(options.runtimeNetwork === undefined ? {} : { runtimeNetwork: options.runtimeNetwork }),
      ...(options.authorityNow === undefined ? {} : { authorityNow: options.authorityNow }),
      ...(options.platform === undefined ? {} : { platform: options.platform }),
      ...(options.maxTrackedToolUses === undefined
        ? {}
        : { maxTrackedToolUses: options.maxTrackedToolUses }),
      process,
      sdk,
      credentialResolver,
      runtimeRegistry,
      runtimeLifecycle: createProviderRuntimeLifecyclePort(runtimeRegistry),
      resumeIdentityPort,
      permissionPersistence: () => permissionPersistence,
      makeEnvironmentScope: options.makeEnvironmentScope ?? makeEnvironmentScope,
      isProjectConfinedPath: (root, absolutePath) => absolutePath.startsWith(`${root}/`),
      clock: () => observedAt,
      correlationId: () => "80000000-0000-4000-8000-000000000710",
      requestId: () => `request-${++requestNumber}`,
      taskId: () => "task-1",
      toolCallId: () => "tool-1",
      startupTimeoutMs: 100,
      interruptTimeoutMs: 100,
    });
  const driver = makeDriver();
  return {
    credentialResolver,
    driver,
    makeEnvironmentScope,
    makeDriver,
    opens,
    process,
    queries,
    releasedEnvironments,
    runtimeRegistry,
    resumeIdentities,
    resumeIdentityPort,
    sdk,
    setOpenQuery: (implementation: ClaudeAgentSdkPort["openQuery"]) => {
      openQueryImpl = implementation;
    },
    sessions,
  };
}

async function acquire(driver: ReturnType<typeof makeClaudeDriver>, mode?: ThreadRoute) {
  const scope = await Effect.runPromise(Scope.make());
  const connection = await Effect.runPromise(
    driver
      .acquire({ instanceId, projectRoot, ...(mode === undefined ? {} : { mode }) })
      .pipe(Effect.provideService(Scope.Scope, scope)),
  );
  return { connection, close: () => Effect.runPromise(Scope.close(scope, Exit.void)) };
}

describe("Claude file tools and the secret guard", () => {
  const home = "/Users/person";
  const refusal = (tool: string, input: Record<string, unknown>, own: string[] = []) =>
    claudeFileToolSecretRefusal(tool, input, own, `${home}/project`, true, home);

  it("refuses a file tool naming a protected file and says which channel to use", () => {
    const read = refusal("Read", { file_path: `${home}/.ssh/id_ed25519` });
    expect(read).toContain("SSH private keys");
    expect(read).toContain("SSH agent");
    expect(refusal("Grep", { path: `${home}/.aws/credentials` })).toContain(
      "Cloud command-line credentials",
    );
    expect(refusal("Write", { file_path: `${home}/.npmrc` })).toContain("Package registry tokens");
    expect(refusal("NotebookEdit", { notebook_path: `${home}/.ssh/id_ed25519` })).toContain(
      "SSH private keys",
    );
    expect(
      refusal("Projects", { method: "project_write", local_path: `${home}/.ssh/id_ed25519` }),
    ).toContain("SSH private keys");
    // A built-in tool the gate has no rule of its own for is held to the same list.
    expect(refusal("FutureFileTool", { path: `${home}/.aws/credentials` })).toContain(
      "Cloud command-line credentials",
    );
  });

  it("outside Strict lets Claude's own file tools use the files Octant protects, another provider's sign-in excepted", () => {
    const open = (tool: string, input: Record<string, unknown>) =>
      claudeFileToolSecretRefusal(tool, input, [], `${home}/project`, true, home, false);
    expect(open("Read", { file_path: `${home}/.aws/credentials` })).toBeUndefined();
    expect(open("Write", { file_path: `${home}/.npmrc` })).toBeUndefined();
    expect(open("Read", { file_path: `${home}/.codex/auth.json` })).toBeDefined();
    expect(refusal("Read", { file_path: `${home}/.aws/credentials` })).toBeDefined();
  });

  it("lets the runtime read its own account state and ordinary files", () => {
    expect(
      refusal("Read", { file_path: `${home}/.claude/.credentials.json` }, [`${home}/.claude`]),
    ).toBeUndefined();
    expect(refusal("Read", { file_path: `${home}/.ssh/config` })).toBeUndefined();
    expect(refusal("Bash", { command: `cat ${home}/.ssh/id_rsa` })).toBeUndefined();
  });

  describe("searches", () => {
    let fakeHome = "";
    beforeAll(async () => {
      fakeHome = await realpath(await mkdtemp(join(tmpdir(), "octant-claude-search-")));
      await mkdir(join(fakeHome, ".aws"), { recursive: true });
      await writeFile(join(fakeHome, ".aws", "credentials"), "fake");
      await writeFile(join(fakeHome, ".aws", "config"), "[default]\n");
      await mkdir(join(fakeHome, "project", "src"), { recursive: true });
      await writeFile(join(fakeHome, "project", "src", "a.ts"), "export {};\n");
    });
    afterAll(async () => {
      await rm(fakeHome, { recursive: true, force: true });
    });
    const search = (
      tool: string,
      input: Record<string, unknown>,
      projectRoot = join(fakeHome, "project"),
      unguarded = true,
    ) => claudeFileToolSecretRefusal(tool, input, [], projectRoot, unguarded, fakeHome);

    it("refuses a search rooted at a folder that holds a protected file", () => {
      const grep = search("Grep", { pattern: "key", path: join(fakeHome, ".aws") });
      expect(grep).toContain("Cloud command-line credentials");
      expect(grep).toContain("This search would read it");
      expect(search("Glob", { pattern: "**/*", path: fakeHome })).toContain("Refused");
      expect(search("Glob", { pattern: `${fakeHome}/.aws/*` })).toContain("Refused");
    });

    it("refuses a search with no path when the Project holds a protected file", () => {
      expect(search("Grep", { pattern: "key" }, fakeHome)).toContain("Refused");
    });

    it("lets a search run where no protected file lies beneath it", () => {
      expect(search("Grep", { pattern: "export" })).toBeUndefined();
      expect(search("Glob", { pattern: "src/**/*.ts" })).toBeUndefined();
    });

    it.each(["Grep", "Glob", "LS"])(
      "refuses a relative %s root that contains a protected entry",
      (tool) => {
        expect(search(tool, { path: ".", pattern: "**/*" }, fakeHome)).toContain(
          "Cloud command-line credentials",
        );
        expect(search(tool, { path: "src", pattern: "**/*" })).toBeUndefined();
      },
    );

    it("checks the resolved prefix of a relative Glob that leaves the search folder", () => {
      expect(search("Glob", { pattern: "../.aws/*" })).toContain("Cloud command-line credentials");
      expect(search("Glob", { path: "src", pattern: "../../.aws/*" })).toContain(
        "Cloud command-line credentials",
      );
      expect(search("Glob", { pattern: "src/**/*.ts" })).toBeUndefined();
    });

    it("distinguishes an explicit protected relative read from a mixed-root search", () => {
      const direct = search("Read", { file_path: ".aws/credentials" }, fakeHome);
      expect(direct).toContain("Cloud command-line credentials");
      expect(direct).not.toContain("This search");
    });

    it("checks a parent traversal after resolving the symlink it follows", async () => {
      const link = join(fakeHome, "project", "mixed-target");
      await symlink(join(fakeHome, ".aws"), link);
      try {
        expect(search("Grep", { path: "mixed-target/../.aws", pattern: "." })).toContain(
          "Cloud command-line credentials",
        );
        expect(search("Glob", { pattern: "mixed-target/../.aws/*" })).toContain(
          "Cloud command-line credentials",
        );
        expect(search("Read", { file_path: "mixed-target/../.aws/credentials" })).toContain(
          "Cloud command-line credentials",
        );
      } finally {
        await unlink(link);
      }
    });

    it("rechecks a linked search folder after its target changes", async () => {
      const shortcut = join(fakeHome, "shortcut");
      await symlink(join(fakeHome, "project", "src"), shortcut);
      try {
        expect(search("Grep", { path: "shortcut", pattern: "export" }, fakeHome)).toBeUndefined();
        await unlink(shortcut);
        await symlink(join(fakeHome, ".aws"), shortcut);
        expect(search("Grep", { path: "shortcut", pattern: "key" }, fakeHome)).toContain(
          "Cloud command-line credentials",
        );
      } finally {
        await unlink(shortcut);
      }
    });

    it("leaves searches to the OS rule only where the runtime runs inside Octant's profile", () => {
      expect(
        search("Grep", { pattern: "key", path: join(fakeHome, ".aws") }, undefined, false),
      ).toBeUndefined();
      expect(claudeSearchesRunUnguarded("approval-gated")).toBe(true);
      expect(claudeSearchesRunUnguarded("auto-accept-edits")).toBe(true);
      expect(claudeSearchesRunUnguarded("full-access")).toBe(true);
      expect(claudeSearchesRunUnguarded("plan")).toBe(false);
    });
  });
});

describe("Claude Code's own servers turned off for Octant", () => {
  it("recognizes a call by the name Claude Code gives the server's tools", () => {
    expect(claudeCallsServerOff(["my.docs"], "mcp__my_docs__search")).toBe(true);
    expect(claudeCallsServerOff(["docs"], "mcp__docs2__search")).toBe(false);
    expect(claudeCallsServerOff(["docs"], "WebFetch")).toBe(false);
    expect(claudeCallsServerOff(undefined, "mcp__docs__search")).toBe(false);
  });
});

describe("Claude execution policy", () => {
  it("returns file contents separately from receipt JSON and refuses a replayed answer", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    try {
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      const definition = questionTool;
      await Effect.runPromise(
        acquired.connection.send({
          sessionId,
          prompt: "Ask me.",
          attachments: [],
          tools: [definition],
        }),
      );
      expect(f.queries[0]?.send).toHaveBeenCalledWith(
        expect.objectContaining({
          appManagedTools: [definition],
          onAppToolCall: expect.any(Function),
        }),
      );
      const call = f.queries[0]?.send.mock.calls[0]?.[0].onAppToolCall;
      if (call === undefined) throw new Error("Expected a tool callback");
      const subscriptionScope = await Effect.runPromise(Scope.make());
      try {
        const stream = await Effect.runPromise(
          acquired.connection.subscribe.pipe(Effect.provideService(Scope.Scope, subscriptionScope)),
        );
        const next = Effect.runPromise(Stream.runHead(stream));
        const answer = call(definition.name, "{}", new AbortController().signal);
        const received = await next;
        if (received._tag !== "Some" || received.value.kind !== "tool-request")
          throw new Error("Expected the app tool request");
        await Effect.runPromise(
          acquired.connection.answerTool({
            sessionId,
            requestId: received.value.requestId,
            ...fileAnswer,
          }),
        );
        expect(await answer).toEqual(fileAnswer);
        const replay = await Effect.runPromise(
          Effect.exit(
            acquired.connection.answerTool({
              sessionId,
              requestId: received.value.requestId,
              resultJson: "{}",
              isError: false,
            }),
          ),
        );
        expect(replay._tag).toBe("Failure");
      } finally {
        await Effect.runPromise(Scope.close(subscriptionScope, Exit.void));
      }
    } finally {
      await acquired.close();
    }
  });

  it("asks for an app-owned tool under the step id of the row Claude's tool use opened", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    try {
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      const definition = { name: "octant_browser", inputSchema: { type: "object" } };
      await Effect.runPromise(
        acquired.connection.send({
          sessionId,
          prompt: "Read the browser",
          attachments: [],
          tools: [definition],
        }),
      );
      const query = f.queries[0];
      const call = query?.send.mock.calls[0]?.[0].onAppToolCall;
      if (query === undefined || call === undefined) throw new Error("Expected a tool callback");
      const subscriptionScope = await Effect.runPromise(Scope.make());
      try {
        const stream = await Effect.runPromise(
          acquired.connection.subscribe.pipe(Effect.provideService(Scope.Scope, subscriptionScope)),
        );
        const seen = Effect.runPromise(
          Stream.runCollect(
            stream.pipe(
              Stream.filter(
                (event) => event.kind === "tool-start" || event.kind === "tool-request",
              ),
              Stream.take(2),
            ),
          ),
        );
        await query.emit({
          kind: "stream-event",
          sessionId: "sdk-session-1",
          event: {
            kind: "content-start",
            index: 0,
            content: {
              kind: "tool-use",
              toolUseId: "toolu-browser",
              toolName: "mcp__octant__octant_browser",
              input: { operation: "read-page" },
            },
          },
        });
        const answer = call(
          "octant_browser",
          '{"operation":"read-page"}',
          new AbortController().signal,
          "toolu-browser",
        );
        const [started, requested] = Array.from(await seen);
        if (started?.kind !== "tool-start" || requested?.kind !== "tool-request")
          throw new Error("Expected the tool row, then its request");
        expect(requested.requestId).toBe(started.toolCallId);
        await Effect.runPromise(
          acquired.connection.answerTool({
            sessionId,
            requestId: requested.requestId,
            resultJson: "{}",
            isError: false,
          }),
        );
        await answer;
      } finally {
        await Effect.runPromise(Scope.close(subscriptionScope, Exit.void));
      }
    } finally {
      await acquired.close();
    }
  });

  it("starts a Chat session on Windows with no tool that reads a folder or runs a command", () => {
    for (const policy of ["approval-gated", "auto-accept-edits", "full-access", "plan"] as const) {
      const chat = claudeExecutionOptions(policy, false, "chat", "win32", false);
      expect(chat.fullToolSet).toBe(false);
      for (const tool of ["Read", "Grep", "Glob", "LS", "Edit", "Write", "Bash", "NotebookEdit"])
        expect(chat.tools).not.toContain(tool);
    }
    expect(claudeExecutionOptions("approval-gated", false, "chat", "win32", false).tools).toEqual([
      "AskUserQuestion",
      "TodoWrite",
    ]);
    // Work and Code keep their tools on Windows, held by Claude's own modes.
    expect(claudeExecutionOptions("approval-gated", false, "code", "win32", false).tools).toContain(
      "Bash",
    );
  });

  it("maps every Octant policy to the exact Claude permission options", () => {
    expect(claudeExecutionOptions("full-access", false, "work")).toEqual({
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      tools: ["Read", "Grep", "Glob", "Edit", "Write", "Bash", "AskUserQuestion", "TodoWrite"],
      fullToolSet: true,
    });
    expect(claudeExecutionOptions("approval-gated", true).permissionMode).toBe("auto");
    expect(claudeExecutionOptions("auto-accept-edits", true).permissionMode).toBe("auto");
    expect(claudeExecutionOptions("approval-gated", false, "code")).toEqual({
      permissionMode: "default",
      allowDangerouslySkipPermissions: false,
      tools: ["Read", "Grep", "Glob", "Edit", "Write", "Bash", "AskUserQuestion", "TodoWrite"],
      fullToolSet: true,
    });
    // Work and Code share one capability set at the thread's level.
    for (const [policy, autoApprove] of [
      ["approval-gated", false],
      ["approval-gated", true],
      ["auto-accept-edits", false],
      ["full-access", false],
    ] as const) {
      expect(claudeExecutionOptions(policy, autoApprove, "work")).toEqual(
        claudeExecutionOptions(policy, autoApprove, "code"),
      );
    }
    // Chat keeps the earlier list outside Plan, without the whole built-in set.
    for (const policy of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
      const chat = claudeExecutionOptions(policy, false, "chat");
      expect(chat.tools).toEqual([
        "Read",
        "Grep",
        "Glob",
        "Edit",
        "Write",
        "Bash",
        "AskUserQuestion",
        "TodoWrite",
      ]);
      expect(chat.fullToolSet).toBe(false);
    }
    expect(claudeExecutionOptions("plan")).toEqual({
      permissionMode: "plan",
      allowDangerouslySkipPermissions: false,
      tools: [
        "Read",
        "Glob",
        "Grep",
        "TodoWrite",
        "ExitPlanMode",
        "TaskCreate",
        "TaskUpdate",
        "TaskList",
        "TaskGet",
      ],
      fullToolSet: false,
    });
    // A Work or Code Plan turn runs read-only commands only where its sandbox
    // can hold the shell; Chat has no shell.
    expect(claudeExecutionOptions("plan", false, "work", "darwin")).toEqual(
      claudeExecutionOptions("plan", false, "code", "darwin"),
    );
    expect(claudeExecutionOptions("plan", false, "code", "darwin").tools).toEqual([
      "Read",
      "Glob",
      "Grep",
      "TodoWrite",
      "ExitPlanMode",
      "TaskCreate",
      "TaskUpdate",
      "TaskList",
      "TaskGet",
      "Bash",
    ]);
    // Linux holds each command in a nested capsule where the host can build one.
    for (const mode of ["code", "work"] as const) {
      expect(claudeExecutionOptions("plan", false, mode, "linux").tools.includes("Bash")).toBe(
        claudePlanRunsCommands("linux"),
      );
    }
    for (const [mode, platform] of [
      ["code", "win32"],
      ["work", "win32"],
      ["chat", "darwin"],
    ] as const) {
      expect(claudeExecutionOptions("plan", false, mode, platform).tools).toEqual([
        "Read",
        "Glob",
        "Grep",
        "TodoWrite",
        "ExitPlanMode",
        "TaskCreate",
        "TaskUpdate",
        "TaskList",
        "TaskGet",
      ]);
    }
  });

  it("keeps a Chat session on the earlier tool list without Claude Code's whole built-in set", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "chat");
    try {
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      const open = f.opens[0]!;
      expect(open.withheldTools).toBeUndefined();
      expect(open.tools).toEqual([
        "Read",
        "Grep",
        "Glob",
        "Edit",
        "Write",
        "Bash",
        "AskUserQuestion",
        "TodoWrite",
      ]);
    } finally {
      await acquired.close();
    }
  });

  it("offers Claude Code's whole built-in tool set outside Plan and asks before any tool the gate has no rule for", async () => {
    for (const executionPolicy of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
      const f = harness();
      const acquired = await acquire(f.driver, "work");
      try {
        await Effect.runPromise(acquired.connection.start({ sessionId, modelId, executionPolicy }));
        const open = f.opens[0]!;
        expect(open.withheldTools).toEqual(
          expect.arrayContaining(["EnterPlanMode", "Workflow", "CronCreate", "ScheduleWakeup"]),
        );
        // A background command or a command watch is held inside its turn.
        expect(open.withheldTools).not.toContain("Monitor");
        for (const lifted of ["EnterWorktree", "ExitWorktree", "REPL"]) {
          expect(open.withheldTools).not.toContain(lifted);
        }
        // With the person's setup off, its features stay withheld too.
        expect(open.withheldTools).toEqual(
          expect.arrayContaining(["Agent", "WebSearch", "WebFetch", "Skill", "Artifact"]),
        );
        const signal = new AbortController().signal;
        const tool = (toolName: string, input: Record<string, unknown>, toolUseId: string) =>
          open.preToolUse({
            sessionId: "sdk-session-1",
            projectRoot,
            toolName,
            input,
            toolUseId,
            signal,
          });
        const asked = executionPolicy === "full-access" ? "allow" : "own-rules";
        for (const service of ["RemoteTrigger", "PushNotification", "Projects", "ClaudeDesign"]) {
          expect(open.withheldTools).not.toContain(service);
        }
        // A claude.ai service call uses the person's own account and asks below Full access.
        await expect(
          tool("Projects", { method: "project_search", query: "roadmap" }, "projects"),
        ).resolves.toEqual({ behavior: asked });
        // Loading deferred tool definitions touches nothing, so it never asks.
        await expect(
          tool("ToolSearch", { query: "select:Read", max_results: 1 }, "tool-search"),
        ).resolves.toEqual({ behavior: "allow" });
        // A tool a later Claude Code release adds works on release, and asks.
        await expect(tool("FutureTool", { anything: true }, "future")).resolves.toEqual({
          behavior: asked,
        });
        // Reading a background task's output takes the shell's rules.
        await expect(
          tool("TaskOutput", { task_id: "t1", block: false, timeout: 1 }, "output"),
        ).resolves.toEqual({ behavior: asked });
        // A command watch is a shell command and takes the shell's rules.
        await expect(
          tool("Monitor", { description: "tail", timeout_ms: 60_000, command: "tail" }, "watch"),
        ).resolves.toEqual({ behavior: asked });
        // A notebook edit is a file edit inside the Project, and nothing more.
        const notebook = { notebook_path: `${projectRoot}/analysis.ipynb`, new_source: "1" };
        await expect(tool("NotebookEdit", notebook, "notebook")).resolves.toEqual({
          behavior: executionPolicy === "approval-gated" ? "own-rules" : "allow",
        });
        await expect(
          tool(
            "NotebookEdit",
            { notebook_path: "/outside/project/analysis.ipynb", new_source: "1" },
            "outside-notebook",
          ),
        ).resolves.toMatchObject({
          behavior: executionPolicy === "full-access" ? "allow" : "ask",
        });
        // A worktree switch and in-process code take the shell's rules.
        await expect(tool("EnterWorktree", { name: "x" }, "worktree")).resolves.toEqual({
          behavior: asked,
        });
        await expect(tool("ExitWorktree", { action: "keep" }, "exit-worktree")).resolves.toEqual({
          behavior: asked,
        });
        await expect(tool("REPL", { code: "1 + 1" }, "repl")).resolves.toEqual({
          behavior: asked,
        });
      } finally {
        await acquired.close();
      }
    }

    const plan = harness();
    const acquired = await acquire(plan.driver, "code");
    try {
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
      );
      const open = plan.opens[0]!;
      // Plan keeps its own read-only list and nothing beyond it: no worktree
      // switch and no in-process code.
      expect(open.withheldTools).toBeUndefined();
      for (const [toolName, input] of [
        ["FutureTool", {}],
        ["EnterWorktree", { name: "x" }],
        ["ExitWorktree", { action: "keep" }],
        ["REPL", { code: "1 + 1" }],
      ] as const) {
        await expect(
          open.preToolUse({
            sessionId: "sdk-session-1",
            projectRoot,
            toolName,
            input,
            toolUseId: `plan-${toolName}`,
            signal: new AbortController().signal,
          }),
        ).resolves.toMatchObject({ behavior: "deny" });
      }
    } finally {
      await acquired.close();
    }
  });

  it("follows Claude into a worktree outside the Project only once the switch is allowed", async () => {
    const worktree = "/tmp/octant-claude-worktrees/feature";
    for (const executionPolicy of ["approval-gated", "full-access"] as const) {
      const f = harness();
      const acquired = await acquire(f.driver, "code");
      try {
        await Effect.runPromise(acquired.connection.start({ sessionId, modelId, executionPolicy }));
        const open = f.opens[0]!;
        const signal = new AbortController().signal;
        const tool = (
          toolName: string,
          input: Record<string, unknown>,
          toolUseId: string,
          cwd = projectRoot,
        ) =>
          open.preToolUse({
            sessionId: "sdk-session-1",
            projectRoot: cwd,
            toolName,
            input,
            toolUseId,
            signal,
          });
        const readThere = { file_path: `${worktree}/src/a.ts` };
        // Before any switch, a call from that folder is outside the Project.
        await expect(tool("Read", readThere, "early", worktree)).resolves.toMatchObject({
          behavior: "deny",
        });
        if (executionPolicy === "approval-gated") {
          // A worktree outside the Project's folders asks below Full access,
          // and asking grants nothing yet.
          await expect(tool("EnterWorktree", { path: worktree }, "enter")).resolves.toEqual({
            behavior: "ask",
          });
          await expect(tool("Read", readThere, "unanswered", worktree)).resolves.toMatchObject({
            behavior: "deny",
          });
          continue;
        }
        await expect(tool("EnterWorktree", { path: worktree }, "enter")).resolves.toEqual({
          behavior: "allow",
        });
        await expect(tool("Read", readThere, "after", worktree)).resolves.toEqual({
          behavior: "allow",
        });
        await expect(
          tool("Bash", { command: "git status" }, "shell-after", worktree),
        ).resolves.toEqual({ behavior: "allow" });
      } finally {
        await acquired.close();
      }
    }
  });

  it("names a folder outside the Project by its name alone in Work, where no path is shown", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "work");
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      const asked = Effect.runPromise(
        Stream.runHead(
          Stream.unwrap(acquired.connection.subscribe).pipe(
            Stream.filter((event) => event.kind === "approval-request"),
          ),
        ),
      );
      const signal = new AbortController();
      const call = { toolName: "Bash", input: { command: "git status" }, toolUseId: "work-shell" };
      await expect(
        f.opens[0]!.preToolUse({
          ...call,
          sessionId: "sdk-session-1",
          projectRoot: "/tmp/octant-claude-elsewhere",
          signal: signal.signal,
        }),
      ).resolves.toEqual({ behavior: "ask" });
      const answered = f.opens[0]!.canUseTool({ ...call, signal: signal.signal });
      expect(Option.getOrUndefined(await asked)).toMatchObject({
        description:
          "Claude is working in octant-claude-elsewhere, outside the Project's folders. Allowing once covers this call only. Bash · git status",
      });
      signal.abort();
      await answered;
    } finally {
      await acquired.close();
    }
  });

  it("lets Claude work from a folder outside the Project outside Strict: unasked at Full access, after one ask below it", async () => {
    const elsewhere = "/tmp/octant-claude-elsewhere";
    const signal = new AbortController().signal;
    const started = async (launch: {
      readonly executionPolicy: "approval-gated" | "full-access" | "plan";
      readonly strict: boolean;
    }) => {
      const f = harness();
      const acquired = await acquire(f.driver, "code");
      await Effect.runPromise(acquired.connection.start({ sessionId, modelId, ...launch }));
      const open = f.opens[0]!;
      const pre = (toolName: string, input: Record<string, unknown>, toolUseId: string) =>
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot: elsewhere,
          toolName,
          input,
          toolUseId,
          signal,
        });
      return { acquired, open, pre };
    };

    const full = await started({ executionPolicy: "full-access", strict: false });
    try {
      await expect(
        full.pre("Read", { file_path: `${elsewhere}/a.ts` }, "full-read"),
      ).resolves.toEqual({ behavior: "allow" });
      await expect(full.pre("Bash", { command: "git status" }, "full-shell")).resolves.toEqual({
        behavior: "allow",
      });
    } finally {
      await full.acquired.close();
    }

    for (const refusing of [
      { executionPolicy: "approval-gated", strict: true },
      { executionPolicy: "full-access", strict: true },
      { executionPolicy: "plan", strict: false },
    ] as const) {
      const refused = await started(refusing);
      try {
        await expect(
          refused.pre("Read", { file_path: `${elsewhere}/a.ts` }, "refused-read"),
        ).resolves.toEqual({
          behavior: "deny",
          message: "Claude tool request is outside the Project.",
        });
      } finally {
        await refused.acquired.close();
      }
    }

    const gated = await started({ executionPolicy: "approval-gated", strict: false });
    try {
      const shell = { command: "git status" };
      const approvalEvent = Effect.runPromise(
        Stream.runHead(
          Stream.unwrap(gated.acquired.connection.subscribe).pipe(
            Stream.filter((event) => event.kind === "approval-request"),
          ),
        ),
      );
      await expect(gated.pre("Bash", shell, "gated-shell")).resolves.toEqual({ behavior: "ask" });
      const callback = gated.open.canUseTool({
        toolName: "Bash",
        input: shell,
        toolUseId: "gated-shell",
        signal,
      });
      const raised = Option.getOrUndefined(await approvalEvent);
      if (raised?.kind !== "approval-request") throw new Error("Expected an approval card");
      expect(raised.description).toBe(
        `Claude is working in ${elsewhere}, outside the Project's folders. Allowing once covers this call only. Bash · git status`,
      );
      expect(raised.sessionAnswer).toBe("offered");
      expect(raised.sessionDescription).toBe(
        `Claude is working in ${elsewhere}, outside the Project's folders. Allowing once covers this call only. Allowing for the session, where the card offers it, lets Claude keep working there. Bash · git status`,
      );
      await Effect.runPromise(
        gated.acquired.connection.answerApproval({
          sessionId,
          requestId: raised.requestId,
          approved: true,
        }),
      );
      await expect(callback).resolves.toMatchObject({ behavior: "allow" });
      // The allowed folder is now one the session holds: a later call from
      // it is judged as one from the Project is.
      await expect(gated.pre("Bash", shell, "gated-later")).resolves.toEqual({
        behavior: "own-rules",
      });
    } finally {
      await gated.acquired.close();
    }
  });

  it.each([
    ["a reviewer's or a helper's answer", "current-session", "once"],
    [
      "the person's answer where approvals are not kept for the session",
      "project-default",
      undefined,
    ],
  ] as const)(
    "asks again for the next call from a folder outside the Project after %s",
    async (_who, persistence, scope) => {
      const elsewhere = "/tmp/octant-claude-elsewhere";
      const signal = new AbortController().signal;
      const f = harness("subscription", persistence);
      const acquired = await acquire(f.driver, "code");
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      const open = f.opens[0]!;
      const shell = { command: "git status" };
      const pre = (toolUseId: string) =>
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot: elsewhere,
          toolName: "Bash",
          input: shell,
          toolUseId,
          signal,
        });
      try {
        const approvalEvent = Effect.runPromise(
          Stream.runHead(
            Stream.unwrap(acquired.connection.subscribe).pipe(
              Stream.filter((event) => event.kind === "approval-request"),
            ),
          ),
        );
        await expect(pre("reviewed-shell")).resolves.toEqual({ behavior: "ask" });
        const callback = open.canUseTool({
          toolName: "Bash",
          input: shell,
          toolUseId: "reviewed-shell",
          signal,
        });
        const raised = Option.getOrUndefined(await approvalEvent);
        if (raised?.kind !== "approval-request") throw new Error("Expected an approval card");
        // An automatic reviewer's answer, and one given for a helper, carry
        // the "once" scope: it reviewed the one command, not the folder. The
        // person's own answer carries none and follows their persistence
        // setting, which here keeps nothing either.
        await Effect.runPromise(
          acquired.connection.answerApproval({
            sessionId,
            requestId: raised.requestId,
            approved: true,
            ...(scope === undefined ? {} : { scope }),
          }),
        );
        await expect(callback).resolves.toMatchObject({ behavior: "allow" });
        await expect(pre("unreviewed-later")).resolves.toEqual({ behavior: "ask" });
      } finally {
        await acquired.close();
      }
    },
  );

  it("hands Claude its own session rule when the person keeps an approval for the session, and a bare allow otherwise", async () => {
    const sessionPermissions = [
      {
        type: "addRules",
        rules: [{ toolName: "Bash", ruleContent: "npm test:*" }],
        behavior: "allow",
        destination: "session",
      },
    ] as const;
    const shell = { command: "npm test" };
    const signal = new AbortController().signal;
    for (const [strict, scope, kept] of [
      [false, undefined, true],
      [false, "once", false],
      [true, undefined, false],
    ] as const) {
      const f = harness();
      const acquired = await acquire(f.driver, "code");
      try {
        await Effect.runPromise(
          acquired.connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            strict,
          }),
        );
        const open = f.opens[0]!;
        const approvalEvent = Effect.runPromise(
          Stream.runHead(
            Stream.unwrap(acquired.connection.subscribe).pipe(
              Stream.filter((event) => event.kind === "approval-request"),
            ),
          ),
        );
        await open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Bash",
          input: shell,
          toolUseId: "kept-shell",
          signal,
        });
        const callback = open.canUseTool({
          toolName: "Bash",
          input: shell,
          toolUseId: "kept-shell",
          sessionPermissions,
          signal,
        });
        const raised = Option.getOrUndefined(await approvalEvent);
        if (raised?.kind !== "approval-request") throw new Error("Expected an approval card");
        await Effect.runPromise(
          acquired.connection.answerApproval({
            sessionId,
            requestId: raised.requestId,
            approved: true,
            ...(scope === undefined ? {} : { scope }),
          }),
        );
        await expect(callback).resolves.toEqual(
          kept
            ? { behavior: "allow", updatedPermissions: sessionPermissions }
            : { behavior: "allow" },
        );
      } finally {
        await acquired.close();
      }
    }
  });

  it("keeps the ask for a folder outside the Project per call, with no session rule for Claude", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      const open = f.opens[0]!;
      const signal = new AbortController().signal;
      const outside = { file_path: "/tmp/octant-claude-outside/notes.md" };
      const approvalEvent = Effect.runPromise(
        Stream.runHead(
          Stream.unwrap(acquired.connection.subscribe).pipe(
            Stream.filter((event) => event.kind === "approval-request"),
          ),
        ),
      );
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Read",
          input: outside,
          toolUseId: "outside-read",
          signal,
        }),
      ).resolves.toEqual({ behavior: "ask" });
      const callback = open.canUseTool({
        toolName: "Read",
        input: outside,
        toolUseId: "outside-read",
        sessionPermissions: [
          {
            type: "addRules",
            rules: [{ toolName: "Read", ruleContent: "//tmp/octant-claude-outside/**" }],
            behavior: "allow",
            destination: "session",
          },
        ],
        signal,
      });
      const raised = Option.getOrUndefined(await approvalEvent);
      if (raised?.kind !== "approval-request") throw new Error("Expected an approval card");
      await Effect.runPromise(
        acquired.connection.answerApproval({
          sessionId,
          requestId: raised.requestId,
          approved: true,
        }),
      );
      await expect(callback).resolves.toEqual({ behavior: "allow" });
    } finally {
      await acquired.close();
    }
  });

  it("drops the secret refusals at Full access and keeps them at every posture below it", async () => {
    const protectedFile = join(homedir(), ".aws", "credentials");
    for (const executionPolicy of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
      const f = harness();
      const acquired = await acquire(f.driver, "code");
      try {
        await Effect.runPromise(acquired.connection.start({ sessionId, modelId, executionPolicy }));
        const open = f.opens[0]!;
        const answer = await open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Read",
          input: { file_path: protectedFile },
          toolUseId: `secret-${executionPolicy}`,
          signal: new AbortController().signal,
        });
        if (executionPolicy === "full-access") {
          // Full access reads any file, outside the Project and protected ones too.
          expect(answer).toEqual({ behavior: "allow" });
        } else {
          expect(answer).toMatchObject({ behavior: "deny" });
          expect(answer.behavior === "deny" ? answer.message : "").toContain(
            "Cloud command-line credentials",
          );
        }
      } finally {
        await acquired.close();
      }
    }
  });

  it("runs a Code Plan turn's shell command without asking, since its sandbox keeps it read-only", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const approvals: unknown[] = [];
    const watched = Effect.runFork(
      Stream.runForEach(
        Stream.unwrap(acquired.connection.subscribe).pipe(
          Stream.filter((event) => event.kind === "approval-request"),
        ),
        (event) => Effect.sync(() => approvals.push(event)),
      ),
    );
    const command = (toolUseId: string, input: Record<string, unknown>) =>
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Bash",
        input,
        toolUseId,
        signal,
      });
    if (claudePlanRunsCommands()) {
      expect(open.tools).toContain("Bash");
      // Plan has no approvals: a prompt here could only fail the turn.
      await expect(command("log", { command: "git log --oneline -5" })).resolves.toEqual({
        behavior: "allow",
      });
      await expect(
        command("outside", { command: "ls", cwd: "/tmp/outside-project" }),
      ).resolves.toMatchObject({ behavior: "deny" });
    } else {
      expect(open.tools).not.toContain("Bash");
      await expect(command("log", { command: "git log --oneline -5" })).resolves.toMatchObject({
        behavior: "deny",
      });
    }
    expect(approvals).toEqual([]);
    await Effect.runPromise(Fiber.interrupt(watched));
    await acquired.close();
  });

  it.each(["code", "work"] as const)(
    "keeps Full access commands sandboxed and file tools inside the Project in %s",
    async (mode) => {
      const f = harness();
      const acquired = await acquire(f.driver, mode);
      try {
        await Effect.runPromise(
          acquired.connection.start({
            sessionId,
            modelId,
            executionPolicy: "full-access",
            fullAccessSandbox: true,
          }),
        );
        const open = f.opens[0]!;
        expect(open.sandbox).toMatchObject({
          enabled: true,
          failIfUnavailable: true,
          allowUnsandboxedCommands: false,
          filesystem: { denyRead: ["/"], allowRead: [projectRoot], allowWrite: [projectRoot] },
        });
        const tool = (
          toolName: string,
          input: Readonly<Record<string, unknown>>,
          toolUseId: string,
        ) =>
          open.preToolUse({
            sessionId: "sdk-session-1",
            projectRoot,
            toolName,
            input,
            toolUseId,
            signal: new AbortController().signal,
          });
        await expect(tool("Bash", { command: "git status" }, "bash")).resolves.toEqual({
          behavior: "allow",
        });
        await expect(
          tool(
            "Edit",
            { file_path: `${projectRoot}/file.ts`, old_string: "old", new_string: "new" },
            "edit",
          ),
        ).resolves.toEqual({ behavior: "allow" });
        await expect(
          tool("Write", { file_path: "/outside/project/file.ts", content: "no" }, "outside-write"),
        ).resolves.toMatchObject({ behavior: "deny" });
        await expect(
          tool("Read", { file_path: "/outside/project/file.ts" }, "outside-read"),
        ).resolves.toMatchObject({ behavior: "deny" });
        // A Projects upload is held to the Project's folders, as Artifact is.
        await expect(
          tool(
            "Projects",
            { method: "upload_file", local_path: "/outside/project/notes.md" },
            "outside-upload",
          ),
        ).resolves.toMatchObject({ behavior: "deny" });
        await expect(
          tool(
            "Projects",
            { method: "upload_file", local_path: `${projectRoot}/notes.md` },
            "inside-upload",
          ),
        ).resolves.toEqual({ behavior: "allow" });
      } finally {
        await acquired.close();
      }
    },
  );

  it("lets a command out of Claude's sandbox only at Guarded and Reviewed, never in Plan or a Full access sandbox", () => {
    expect(claudeSandboxSettings("approval-gated", projectRoot)?.allowUnsandboxedCommands).toBe(
      true,
    );
    expect(claudeSandboxSettings("auto-accept-edits", projectRoot)?.allowUnsandboxedCommands).toBe(
      true,
    );
    expect(
      claudeSandboxSettings("full-access", projectRoot, [], undefined, true)
        ?.allowUnsandboxedCommands,
    ).toBe(false);
    // Plan's commands run inside Octant's own profile, with no escape of Claude's to allow.
    expect(claudeSandboxSettings("plan", projectRoot)).toBeUndefined();
    expect(claudeSandboxSettings("plan", projectRoot, [], undefined, true)).toBeUndefined();
  });

  it("configures the strict exact-root sandbox only for approval-gated sessions", async () => {
    for (const executionPolicy of ["full-access", "approval-gated", "plan"] as const) {
      const f = harness();
      const acquired = await acquire(f.driver);
      await Effect.runPromise(acquired.connection.start({ sessionId, modelId, executionPolicy }));

      expect(f.opens[0]?.sandbox).toEqual(
        executionPolicy === "approval-gated"
          ? {
              enabled: true,
              failIfUnavailable: true,
              allowUnsandboxedCommands: true,
              autoAllowBashIfSandboxed: false,
              filesystem: {
                denyRead: ["/"],
                allowRead: [projectRoot],
                allowWrite: [projectRoot],
              },
              // No egress proxy routes this host, so no host is limited.
              network: { allowedDomains: ["*"] },
            }
          : undefined,
      );

      await acquired.close();
    }
  });

  it("puts Claude's own process and its sandbox on the session's egress proxy where the host routes them, and releases both when the session ends", async () => {
    const started: Array<{
      readonly runtime: string;
      readonly autoReview: boolean | undefined;
      readonly sessionId: string | undefined;
    }> = [];
    let released = 0;
    const ports = { claude: 47004, "claude-sandbox": 47005 } as const;
    const runtimeNetwork: ProviderRuntimeNetworkPort = {
      start: async (input) => {
        if (input.executionPolicy === "full-access") return { status: "open" };
        started.push({
          runtime: input.runtime,
          autoReview: input.autoReview,
          sessionId: input.sessionId,
        });
        // Only the sandbox's commands cannot send the launch token.
        expect(input.authentication).toBe(input.runtime === "claude" ? undefined : "none");
        const port = input.runtime === "claude" ? ports.claude : ports["claude-sandbox"];
        return {
          status: "proxied",
          endpoint: { kind: "loopback", port },
          environment:
            input.runtime === "claude" ? { HTTPS_PROXY: `http://octant:t@127.0.0.1:${port}` } : {},
          release: async () => {
            released += 1;
          },
        };
      },
    };
    for (const [executionPolicy, fullAccessSandbox] of [
      ["approval-gated", false],
      ["auto-accept-edits", false],
      ["plan", false],
      ["full-access", false],
      ["full-access", true],
    ] as const) {
      const f = harness("subscription", "current-session", { runtimeNetwork });
      const acquired = await acquire(f.driver);
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy,
          fullAccessSandbox,
          autoApprove: true,
        }),
      );
      expect(f.opens[0]?.sandbox?.network).toEqual(
        executionPolicy === "approval-gated" ||
          executionPolicy === "auto-accept-edits" ||
          fullAccessSandbox
          ? { httpProxyPort: ports["claude-sandbox"] }
          : undefined,
      );
      expect(f.opens[0]?.network?.endpoint).toEqual(
        executionPolicy === "full-access" && !fullAccessSandbox
          ? undefined
          : { kind: "loopback", port: ports.claude },
      );
      await Effect.runPromise(acquired.connection.stop(sessionId));
      await acquired.close();
    }
    const own = { runtime: "claude", autoReview: true, sessionId: String(sessionId) };
    const sandbox = { runtime: "claude-sandbox", autoReview: true, sessionId: String(sessionId) };
    expect(started).toEqual([own, sandbox, own, sandbox, own, own, sandbox]);
    expect(released).toBe(7);
  });

  it("grants a Project's extra folder what the root gets, in its sandbox and its tool gate", async () => {
    const extraFolder = "/tmp/octant-claude-notes";
    const f = harness();
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      f.driver
        .acquire({ instanceId, projectRoot, extraFolders: [extraFolder], mode: "code" })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    try {
      await Effect.runPromise(
        connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      const open = f.opens[0]!;
      expect(open.additionalDirectories).toEqual([extraFolder]);
      expect(open.sandbox?.filesystem).toEqual({
        denyRead: ["/"],
        allowRead: [projectRoot, extraFolder],
        allowWrite: [projectRoot, extraFolder],
      });
      const signal = new AbortController().signal;
      const read = (file_path: string, toolUseId: string) =>
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Read",
          input: { file_path },
          toolUseId,
          signal,
        });
      await expect(read(`${extraFolder}/today.md`, "extra")).resolves.toEqual({
        behavior: "allow",
      });
      // A folder beside it is outside the Project's folders, so it asks.
      await expect(read("/tmp/octant-claude-elsewhere/a.md", "sibling")).resolves.toEqual({
        behavior: "ask",
      });
    } finally {
      await Effect.runPromise(Scope.close(scope, Exit.void));
    }
  });

  it("refuses a Chat write into Claude's memory instead of asking the person", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "chat");
    try {
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      const open = f.opens[0]!;
      const signal = new AbortController().signal;
      const call = (toolName: string, input: object, toolUseId: string) =>
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName,
          input,
          toolUseId,
          signal,
        });
      const memory = "/provider-native/projects/-chat/memory";
      for (const [toolName, input, toolUseId] of [
        ["Write", { file_path: `${memory}/MEMORY.md`, content: "remember" }, "memory-write"],
        [
          "Edit",
          { file_path: `${memory}/user.md`, old_string: "a", new_string: "b" },
          "memory-edit",
        ],
        ["Write", { file_path: "/provider-native/CLAUDE.md", content: "x" }, "account-memory"],
        // A path that climbs back into the folder is the folder.
        ["Write", { file_path: `${memory}/../memory/./MEMORY.md`, content: "x" }, "climbing-write"],
      ] as const) {
        await expect(call(toolName, input, toolUseId)).resolves.toEqual({
          behavior: "deny",
          message: CLAUDE_MEMORY_WRITE_REFUSAL,
        });
      }
      // Reading the memory stays allowed: it is loaded, read-only.
      await expect(
        call("Read", { file_path: `${memory}/MEMORY.md` }, "memory-read"),
      ).resolves.not.toMatchObject({ behavior: "deny" });
    } finally {
      await acquired.close();
    }
  });

  it("refuses a Chat write into Claude's memory when the instructions file or a memory folder is itself a link", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "octant-claude-memory-")));
    try {
      const configurationDirectory = join(root, "account");
      const elsewhere = join(root, "elsewhere");
      await mkdir(join(configurationDirectory, "projects", "-chat"), { recursive: true });
      await mkdir(join(elsewhere, "memory"), { recursive: true });
      await writeFile(join(configurationDirectory, "instructions.md"), "x");
      await symlink(
        join(configurationDirectory, "instructions.md"),
        join(configurationDirectory, "CLAUDE.md"),
      );
      await symlink(
        join(elsewhere, "memory"),
        join(configurationDirectory, "projects", "-chat", "memory"),
      );
      const refusal = (target: string) =>
        claudeMemoryWriteRefusal({
          mode: "chat",
          executionPolicy: "approval-gated",
          toolName: "Write",
          target,
          workingDirectory: root,
          configurationDirectory,
        });
      expect(refusal(join(configurationDirectory, "CLAUDE.md"))).toBe(CLAUDE_MEMORY_WRITE_REFUSAL);
      expect(refusal(join(configurationDirectory, "instructions.md"))).toBe(
        CLAUDE_MEMORY_WRITE_REFUSAL,
      );
      expect(
        refusal(join(configurationDirectory, "projects", "-chat", "memory", "MEMORY.md")),
      ).toBe(CLAUDE_MEMORY_WRITE_REFUSAL);
      expect(refusal(join(elsewhere, "memory", "MEMORY.md"))).toBe(CLAUDE_MEMORY_WRITE_REFUSAL);
      expect(refusal(join(elsewhere, "notes.md"))).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("leaves a call Octant would ask about to the person's own permission rules while every Octant refusal still refuses", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const observed: ProviderRuntimeEvent[] = [];
    const subscriber = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          observed.push(event);
        }),
      ),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "first", attachments: [], tools: [] }),
    );
    const call = (toolName: string, input: object, toolUseId: string) =>
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName,
        input,
        toolUseId,
        signal,
      });
    // No decision: Claude Code's own allow, ask, and deny rules run first.
    await expect(call("Bash", { command: "bun run test" }, "rules-bash")).resolves.toEqual({
      behavior: "own-rules",
    });
    const edit = { file_path: `${projectRoot}/a.ts`, old_string: "a", new_string: "b" };
    await expect(call("Edit", edit, "rules-edit")).resolves.toEqual({ behavior: "own-rules" });
    // A path outside the Project's folders keeps Octant's own ask.
    await expect(
      call("Edit", { ...edit, file_path: "/tmp/octant-claude-elsewhere/a.ts" }, "outside"),
    ).resolves.toEqual({ behavior: "ask" });
    // Octant's refusals answer before the person's rules could allow the call.
    await expect(
      call("Bash", { command: "ls", cwd: "/tmp/octant-claude-elsewhere" }, "outside-shell"),
    ).resolves.toMatchObject({ behavior: "deny" });
    // A question needs the person's answer, so Octant still asks it.
    const question = {
      questions: [
        {
          question: "Go?",
          header: "Go",
          options: [{ label: "Yes" }, { label: "No" }],
          multiSelect: false,
        },
      ],
    };
    await expect(call("AskUserQuestion", question, "question")).resolves.toEqual({
      behavior: "ask",
    });
    // A rule-allowed call never reaches the permission callback; its result
    // releases its grant, so twenty of them leave no grant behind.
    for (let index = 0; index < 20; index += 1) {
      const toolUseId = `rule-allowed-${index}`;
      await f.queries[0]!.emit({
        kind: "stream-event",
        sessionId: "sdk-session-1",
        event: {
          kind: "content-start",
          index: 0,
          content: {
            kind: "tool-use",
            toolUseId,
            toolName: "Bash",
            input: { command: `echo ${index}` },
          },
        },
      });
      await expect(call("Bash", { command: `echo ${index}` }, toolUseId)).resolves.toEqual({
        behavior: "own-rules",
      });
      await f.queries[0]!.emit({
        kind: "tool-results",
        sessionId: "sdk-session-1",
        results: [{ toolUseId, isError: false }],
      });
    }
    // A call the person's rules leave to ask reaches `canUseTool` with its grant.
    const asked = open.canUseTool({
      toolName: "Bash",
      input: { command: "bun run test" },
      toolUseId: "rules-bash",
      signal,
    });
    await vi.waitFor(() =>
      expect(observed.some((event) => event.kind === "approval-request")).toBe(true),
    );
    expect(observed.some((event) => event.kind === "failed")).toBe(false);
    await acquired.close();
    await expect(asked).resolves.toMatchObject({ behavior: "deny" });
    await Effect.runPromise(Fiber.join(subscriber));
    // Plan, a question, and a wake-up keep Octant's own ask; REPL takes the
    // shell's rules outside Strict/Plan so the person's own Claude rules decide.
    expect(claudeOwnRulesDecide("plan", "Bash")).toBe(false);
    expect(claudeOwnRulesDecide("approval-gated", "AskUserQuestion")).toBe(false);
    expect(claudeOwnRulesDecide("auto-accept-edits", "ScheduleWakeup")).toBe(false);
    expect(claudeOwnRulesDecide("approval-gated", "REPL", false)).toBe(true);
    expect(claudeOwnRulesDecide("auto-accept-edits", "REPL", false)).toBe(true);
    expect(claudeOwnRulesDecide("plan", "REPL", false)).toBe(false);
    expect(claudeOwnRulesDecide("auto-accept-edits", "Bash")).toBe(true);
  });

  it("asks before a push retried outside the sandbox at Guarded and carries the person's git identity into sandboxed commits", async () => {
    const f = harness("subscription", "current-session", {
      gitIdentity: async () => ({ name: "Ada Lovelace", email: "ada@example.com" }),
    });
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    expect(open.sandbox?.allowUnsandboxedCommands).toBe(true);
    expect(open.authEnvironment).toMatchObject({
      GIT_AUTHOR_NAME: "Ada Lovelace",
      GIT_AUTHOR_EMAIL: "ada@example.com",
      GIT_COMMITTER_NAME: "Ada Lovelace",
      GIT_COMMITTER_EMAIL: "ada@example.com",
    });
    const signal = new AbortController().signal;
    const observed: ProviderRuntimeEvent[] = [];
    const subscriber = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          observed.push(event);
        }),
      ),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "push it", attachments: [], tools: [] }),
    );
    const push = { command: "git push origin feature/x", dangerouslyDisableSandbox: true };
    // Whatever the person's own rules allow, Octant asks about the retry
    // outside the sandbox itself.
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Bash",
        input: push,
        toolUseId: "push",
        signal,
      }),
    ).resolves.toEqual({ behavior: "ask" });
    const decision = open.canUseTool({ toolName: "Bash", input: push, toolUseId: "push", signal });
    await vi.waitFor(() =>
      expect(observed).toContainEqual(
        expect.objectContaining({
          kind: "approval-request",
          description: "Bash outside the sandbox · git push origin feature/x",
        }),
      ),
    );
    await acquired.close();
    await expect(decision).resolves.toMatchObject({ behavior: "deny" });
    await Effect.runPromise(Fiber.join(subscriber));

    // Full access with its sandbox keeps every command inside it.
    const sandboxed = harness();
    const fullAccess = await acquire(sandboxed.driver);
    await Effect.runPromise(
      fullAccess.connection.start({
        sessionId,
        modelId,
        executionPolicy: "full-access",
        fullAccessSandbox: true,
      }),
    );
    expect(sandboxed.opens[0]?.sandbox?.allowUnsandboxedCommands).toBe(false);
    expect(sandboxed.opens[0]?.authEnvironment.GIT_AUTHOR_NAME).toBeUndefined();
    await fullAccess.close();
  });

  it("starts Claude on Windows below Full access outside Strict with its own permission modes, and refuses Strict and a kept sandbox by name before it runs", async () => {
    const started = harness("subscription", "current-session", { platform: "win32" });
    const acquired = await acquire(started.driver);
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
        strict: false,
      }),
    );
    expect(started.opens[0]?.executionPolicy).toBe("approval-gated");
    // Claude Code has no command sandbox on Windows; requiring one would leave
    // every command unable to run.
    expect(started.opens[0]?.sandbox).toBeUndefined();
    await acquired.close();

    // Chat starts there outside Strict, holding no file or shell tool at all.
    const chat = harness("subscription", "current-session", { platform: "win32" });
    const chatConnection = await acquire(chat.driver, "chat");
    await Effect.runPromise(
      chatConnection.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
        strict: false,
      }),
    );
    expect(chat.opens[0]?.withheldTools).toBeUndefined();
    for (const tool of ["Read", "Grep", "Glob", "Edit", "Write", "Bash"])
      expect(chat.opens[0]?.tools).not.toContain(tool);
    await chatConnection.close();

    for (const [level, message] of [
      [{ executionPolicy: "approval-gated" }, WINDOWS_STRICT_REFUSAL],
      [
        { executionPolicy: "full-access", fullAccessSandbox: true, strict: false },
        WINDOWS_KEPT_SANDBOX_REFUSAL,
      ],
    ] as const) {
      const refused = harness("subscription", "current-session", { platform: "win32" });
      const connection = await acquire(refused.driver);
      await expect(
        Effect.runPromise(connection.connection.start({ sessionId, modelId, ...level })),
      ).rejects.toMatchObject({ message: expect.stringContaining(message) });
      expect(refused.opens).toHaveLength(0);
      await connection.close();
    }
  });

  it("keeps Claude's telemetry and self-update closed outside Strict for a thread that keeps its sandbox, whatever the person's provider switches say", async () => {
    const launchedWith = async (fullAccessSandbox: boolean) => {
      const seen: Array<ClaudeEnvironmentScopeOptions | undefined> = [];
      const f = harness("subscription", "current-session", {
        makeEnvironmentScope: (_selected, options) => {
          seen.push(options);
          return Effect.succeed({ environment: { PATH: "/usr/bin" } });
        },
      });
      const acquired = await acquire(f.driver);
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "full-access",
          fullAccessSandbox,
          strict: false,
          ownChannels: { telemetry: true, selfUpdate: true },
        }),
      );
      await acquired.close();
      return seen[0]?.ownChannels;
    };
    expect(await launchedWith(false)).toEqual({ telemetry: true, selfUpdate: true });
    expect(await launchedWith(true)).toEqual({ telemetry: false, selfUpdate: false });
  });

  it("hands a Strict Claude launch the names the person let through, with both channels closed", async () => {
    const seen: Array<ClaudeEnvironmentScopeOptions | undefined> = [];
    const f = harness("subscription", "current-session", {
      makeEnvironmentScope: (_selected, options) => {
        seen.push(options);
        return Effect.succeed({ environment: { PATH: "/usr/bin" } });
      },
    });
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
        ownChannels: { telemetry: true, selfUpdate: true, credentialPassThrough: ["GH_TOKEN"] },
      }),
    );
    await acquired.close();
    expect(seen[0]?.strict).toBeUndefined();
    expect(seen[0]?.ownChannels).toEqual({
      telemetry: false,
      selfUpdate: false,
      credentialPassThrough: ["GH_TOKEN"],
    });
  });

  it("passes the gate for calls made after a cd into a subfolder and refuses a cd out of the Project", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const call = (workingDirectory: string, toolName: string, input: object, toolUseId: string) =>
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot: workingDirectory,
        toolName,
        input,
        toolUseId,
        signal,
      });
    const subfolder = `${projectRoot}/apps/web`;
    await expect(
      call(subfolder, "Read", { file_path: `${subfolder}/index.ts` }, "read-after-cd"),
    ).resolves.toEqual({ behavior: "allow" });
    await expect(call(subfolder, "Grep", { pattern: "x" }, "grep-after-cd")).resolves.toEqual({
      behavior: "allow",
    });
    await expect(
      call(subfolder, "Bash", { command: "ls" }, "bash-after-cd"),
    ).resolves.not.toMatchObject({ behavior: "deny" });
    await expect(
      call("/tmp/octant-claude-elsewhere", "Bash", { command: "ls" }, "bash-outside"),
    ).resolves.toMatchObject({ behavior: "deny" });
    await acquired.close();
  });

  it("runs the pre-tool gate before Full-access callbacks without fabricating approvals", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "full-access" }),
    );
    const open = f.opens[0]!;
    const request = {
      toolName: "Bash",
      input: { command: "printf hidden" },
      toolUseId: "tool-use-early",
      signal: new AbortController().signal,
    } as const;

    await expect(open.canUseTool(request)).resolves.toMatchObject({ behavior: "deny" });
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: request.toolName,
        input: request.input,
        toolUseId: request.toolUseId,
        signal: request.signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    const authorizedRequest = { ...request, toolUseId: "tool-use-full" };
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: authorizedRequest.toolName,
        input: authorizedRequest.input,
        toolUseId: authorizedRequest.toolUseId,
        signal: authorizedRequest.signal,
      }),
    ).resolves.toEqual({ behavior: "allow" });
    // Claude Code runs a hook-allowed tool without asking again, so a
    // permission callback arriving for it anyway is refused, never granted.
    await expect(open.canUseTool(authorizedRequest)).resolves.toMatchObject({ behavior: "deny" });
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Agent",
        input: {},
        toolUseId: "native-agent",
        signal: request.signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    const unknown = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({
          sessionId,
          requestId: "fabricated",
          approved: true,
        }),
      ),
    );
    expect(String(unknown)).toContain("protocol");

    await acquired.close();
  });

  it("expires an unmatched pre-tool grant and never reopens its tool-use ID", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const firstInput = { file_path: `${projectRoot}/README.md` };
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Read",
        input: firstInput,
        toolUseId: "missing-callback",
        signal,
      }),
    ).resolves.toEqual({ behavior: "allow" });

    now.mockReturnValue(31_001);
    const nextInput = { file_path: `${projectRoot}/NEXT.md` };
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Read",
        input: nextInput,
        toolUseId: "next-tool",
        signal,
      }),
    ).resolves.toEqual({ behavior: "allow" });
    await expect(
      open.canUseTool({
        toolName: "Read",
        input: firstInput,
        toolUseId: "missing-callback",
        signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Read",
        input: firstInput,
        toolUseId: "missing-callback",
        signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });

    await acquired.close();
    now.mockRestore();
  });

  it("expires a pre-tool grant after its elapsed lifetime even when the wall clock is set back", async () => {
    const wallClock = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    let elapsedMs = 1_000;
    const clock = new ProcessAuthorityClock({
      wallClock: () => Date.now(),
      suspendAwareElapsedSource: () => elapsedMs,
    });
    const f = harness("subscription", "current-session", { authorityNow: clock.now() });
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0];
    if (open === undefined) throw new Error("Expected the opened query.");
    const signal = new AbortController().signal;
    const edit = (name: string) => ({
      file_path: `${projectRoot}/${name}.txt`,
      old_string: "before",
      new_string: "after",
    });
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Edit",
        input: edit("first"),
        toolUseId: "missing-callback",
        signal,
      }),
    ).resolves.toEqual({ behavior: "own-rules" });

    elapsedMs += 30_001;
    wallClock.mockReturnValue(1_000);
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Edit",
        input: edit("next"),
        toolUseId: "next-tool",
        signal,
      }),
    ).resolves.toEqual({ behavior: "own-rules" });
    // The expired grant is tombstoned, so its tool-use ID never asks again.
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Edit",
        input: edit("first"),
        toolUseId: "missing-callback",
        signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });

    await acquired.close();
    wallClock.mockRestore();
  });

  it("stops one running subagent by its runtime task and leaves the turn running", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    const children: ProviderRuntimeEvent[] = [];
    const subscription = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          if (event.kind === "child-agent-activity") children.push(event);
        }),
      ),
    );
    try {
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "Delegate", attachments: [], tools: [] }),
      );
      const query = f.queries[0]!;
      await query.emit({
        kind: "stream-event",
        sessionId: "sdk-session-1",
        event: {
          kind: "content-start",
          index: 0,
          content: {
            kind: "tool-use",
            toolUseId: "sdk-agent-use",
            toolName: "Agent",
            input: { description: "Read the notes" },
          },
        },
      });
      await vi.waitFor(() => expect(children.length).toBeGreaterThan(0));
      const child = children[0];
      if (child?.kind !== "child-agent-activity") throw new Error("Expected a subagent");
      const stopChild = acquired.connection.stopChildAgent;
      if (stopChild === undefined) throw new Error("Expected a single-child stop");
      // Not started as a runtime task yet: nothing to stop.
      await expect(
        Effect.runPromise(stopChild({ sessionId, childAgentId: child.childAgentId })),
      ).resolves.toBe("not-found");
      await query.emit({
        kind: "task",
        sessionId: "sdk-session-1",
        subtype: "task_started",
        taskId: "sdk-runtime-task",
        toolUseId: "sdk-agent-use",
        description: "Read the notes",
      });
      await expect(
        Effect.runPromise(stopChild({ sessionId, childAgentId: child.childAgentId })),
      ).resolves.toBe("stopped");
      expect(query.stopTask).toHaveBeenCalledWith("sdk-runtime-task");
      expect(query.interrupt).not.toHaveBeenCalled();
      await expect(
        Effect.runPromise(stopChild({ sessionId, childAgentId: "another-child" })),
      ).resolves.toBe("not-found");
    } finally {
      await Effect.runPromise(Fiber.interrupt(subscription));
      await acquired.close();
    }
  });

  it("sends one running subagent to the background and carries a person's message to its next tool call", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    const children: ProviderRuntimeEvent[] = [];
    const subscription = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          if (event.kind === "child-agent-activity") children.push(event);
        }),
      ),
    );
    try {
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "Delegate", attachments: [], tools: [] }),
      );
      const query = f.queries[0]!;
      const open = f.opens[0]!;
      await query.emit({
        kind: "stream-event",
        sessionId: "sdk-session-1",
        event: {
          kind: "content-start",
          index: 0,
          content: {
            kind: "tool-use",
            toolUseId: "sdk-agent-use",
            toolName: "Agent",
            input: { description: "Read the notes" },
          },
        },
      });
      await vi.waitFor(() => expect(children.length).toBeGreaterThan(0));
      const child = children[0];
      if (child?.kind !== "child-agent-activity") throw new Error("Expected a subagent");
      const background = acquired.connection.backgroundChildAgent;
      const message = acquired.connection.messageChildAgent;
      if (background === undefined || message === undefined) {
        throw new Error("Expected subagent steering");
      }
      // Not a runtime task yet: nothing to background or message.
      await expect(
        Effect.runPromise(background({ sessionId, childAgentId: child.childAgentId })),
      ).resolves.toBe("not-found");
      await expect(
        Effect.runPromise(
          message({ sessionId, childAgentId: child.childAgentId, message: "Skip the tests" }),
        ),
      ).resolves.toBe("not-found");
      await query.emit({
        kind: "task",
        sessionId: "sdk-session-1",
        subtype: "task_started",
        taskId: "sdk-runtime-task",
        toolUseId: "sdk-agent-use",
        description: "Read the notes",
      });
      await expect(
        Effect.runPromise(background({ sessionId, childAgentId: child.childAgentId })),
      ).resolves.toBe("backgrounded");
      // The runtime backgrounds the one call that started the subagent.
      expect(query.backgroundTask).toHaveBeenCalledWith("sdk-agent-use");
      expect(query.interrupt).not.toHaveBeenCalled();

      await expect(
        Effect.runPromise(
          message({ sessionId, childAgentId: child.childAgentId, message: "Skip the tests" }),
        ),
      ).resolves.toBe("queued");
      // Another subagent's call takes nothing; this one's next call takes it once.
      expect(open.subagentMessages?.("another-agent")).toBeUndefined();
      expect(open.subagentMessages?.("sdk-runtime-task")).toContain("Skip the tests");
      expect(open.subagentMessages?.("sdk-runtime-task")).toBeUndefined();
      await expect(
        Effect.runPromise(message({ sessionId, childAgentId: "another-child", message: "Hello" })),
      ).resolves.toBe("not-found");
    } finally {
      await Effect.runPromise(Fiber.interrupt(subscription));
      await acquired.close();
    }
  });

  it("tombstones an unmatched pre-tool grant when its turn completes", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const input = { file_path: `${projectRoot}/README.md` };
    const terminalEvent = Effect.runPromise(
      collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "first", attachments: [], tools: [] }),
    );
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Read",
        input,
        toolUseId: "missing-at-terminal",
        signal,
      }),
    ).resolves.toEqual({ behavior: "allow" });
    await f.queries[0]!.emit(completed("sdk-session-1"));
    await expect(terminalEvent).resolves.toMatchObject({ value: { kind: "completed" } });

    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "second", attachments: [], tools: [] }),
    );
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Read",
        input,
        toolUseId: "missing-at-terminal",
        signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    await acquired.close();
  });

  it("queues calls past the grant and approval caps so twenty waiting calls and five parallel approvals all complete", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const observed: ProviderRuntimeEvent[] = [];
    const subscriber = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          observed.push(event);
        }),
      ),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "first", attachments: [], tools: [] }),
    );
    const command = (index: number) => ({ command: `bun run job-${index}` });
    // Twenty parallel subagent calls reach the hook before any reaches the
    // permission callback; the four past the grant cap wait in line.
    const hooks = Array.from({ length: 20 }, (_, index) =>
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Bash",
        input: command(index),
        toolUseId: `parallel-${index}`,
        signal,
      }),
    );
    const decisions: Promise<unknown>[] = [];
    for (let index = 0; index < 20; index += 1) {
      await expect(hooks[index]).resolves.toEqual({ behavior: "own-rules" });
      // Each call then reaches `canUseTool`, freeing its grant; past four
      // pending approvals the rest wait in line rather than ending the turn.
      decisions.push(
        open.canUseTool({
          toolName: "Bash",
          input: command(index),
          toolUseId: `parallel-${index}`,
          signal,
        }),
      );
    }
    const approvalRequests = () =>
      observed.filter(
        (event): event is Extract<ProviderRuntimeEvent, { kind: "approval-request" }> =>
          event.kind === "approval-request",
      );
    let answered = 0;
    while (answered < 20) {
      await vi.waitFor(() => expect(approvalRequests().length).toBeGreaterThan(answered));
      // Never more than four approvals are put to the person at once.
      expect(approvalRequests().length - answered).toBeLessThanOrEqual(4);
      const next = approvalRequests()[answered]!;
      await Effect.runPromise(
        acquired.connection.answerApproval({
          sessionId,
          requestId: next.requestId,
          approved: true,
        }),
      );
      answered += 1;
    }
    for (const decision of decisions) {
      await expect(decision).resolves.toEqual({ behavior: "allow" });
    }
    expect(observed.some((event) => event.kind === "failed")).toBe(false);
    await acquired.close();
    await Effect.runPromise(Fiber.join(subscriber));
  });

  it("runs a call that waited in line under an answer the person gave meanwhile", async () => {
    const f = harness("subscription", "current-session");
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const observed: ProviderRuntimeEvent[] = [];
    const subscriber = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          observed.push(event);
        }),
      ),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "first", attachments: [], tools: [] }),
    );
    const call = async (command: string, toolUseId: string) => {
      const input = { command };
      await open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Bash",
        input,
        toolUseId,
        signal,
      });
      return open.canUseTool({ toolName: "Bash", input, toolUseId, signal });
    };
    const approvalRequests = () =>
      observed.filter(
        (event): event is Extract<ProviderRuntimeEvent, { kind: "approval-request" }> =>
          event.kind === "approval-request",
      );
    // Four approvals fill the cap; the same command as the first waits in line.
    const asked = ["bun run test", "bun run a", "bun run b", "bun run c"].map((command, index) =>
      call(command, `asked-${index}`),
    );
    await vi.waitFor(() => expect(approvalRequests()).toHaveLength(4));
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "Bash",
      input: { command: "bun run test" },
      toolUseId: "waiting",
      signal,
    });
    const waiting = open.canUseTool({
      toolName: "Bash",
      input: { command: "bun run test" },
      toolUseId: "waiting",
      signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await Effect.runPromise(
      acquired.connection.answerApproval({
        sessionId,
        requestId: approvalRequests()[0]!.requestId,
        approved: true,
      }),
    );
    await expect(asked[0]).resolves.toEqual({ behavior: "allow" });
    // The answer covers the same call, so the waiting one runs unasked.
    await expect(waiting).resolves.toEqual({ behavior: "allow" });
    expect(approvalRequests()).toHaveLength(4);
    await acquired.close();
    await Effect.runPromise(Fiber.join(subscriber));
  });

  it("completes a turn that makes far more than 64 tool calls", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const terminalEvent = Effect.runPromise(
      collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "long", attachments: [], tools: [] }),
    );
    for (let index = 0; index < 300; index += 1) {
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Read",
          input: { file_path: `${projectRoot}/${index}.txt` },
          toolUseId: `long-${index}`,
          signal,
        }),
      ).resolves.toEqual({ behavior: "allow" });
    }
    await f.queries[0]!.emit(completed("sdk-session-1"));
    await expect(terminalEvent).resolves.toMatchObject({ value: { kind: "completed" } });
    expect(f.queries[0]?.close).not.toHaveBeenCalled();
    await acquired.close();
  });

  it("keeps a pending approval and an unused grant answerable after forgetting more than 256 settled tool uses", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "long", attachments: [], tools: [] }),
    );
    const edit = (name: string) => ({
      file_path: `${projectRoot}/${name}.ts`,
      old_string: "before",
      new_string: "after",
    });
    const preEdit = (name: string) =>
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Edit",
        input: edit(name),
        toolUseId: name,
        signal,
      });
    await expect(preEdit("pending")).resolves.toEqual({ behavior: "own-rules" });
    const pending = open.canUseTool({
      toolName: "Edit",
      input: edit("pending"),
      toolUseId: "pending",
      signal,
    });
    await expect(preEdit("granted")).resolves.toEqual({ behavior: "own-rules" });
    for (let index = 0; index < 300; index += 1) {
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Read",
          input: { file_path: `${projectRoot}/${index}.txt` },
          toolUseId: `settled-${index}`,
          signal,
        }),
      ).resolves.toEqual({ behavior: "allow" });
    }
    await Effect.runPromise(
      acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: true }),
    );
    await expect(pending).resolves.toEqual({ behavior: "allow" });
    const granted = open.canUseTool({
      toolName: "Edit",
      input: edit("granted"),
      toolUseId: "granted",
      signal,
    });
    await vi.waitFor(() =>
      expect(
        acquired.connection.approvalCall?.({ sessionId, requestId: "request-2" }),
      ).toMatchObject({ tool: "Edit" }),
    );
    await Effect.runPromise(
      acquired.connection.answerApproval({ sessionId, requestId: "request-2", approved: true }),
    );
    await expect(granted).resolves.toEqual({ behavior: "allow" });
    expect(f.queries[0]?.close).not.toHaveBeenCalled();
    await acquired.close();
  });

  it("fails the turn when every remembered tool use is still unsettled", async () => {
    const f = harness("subscription", "current-session", { maxTrackedToolUses: 3 });
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const terminalEvent = Effect.runPromise(
      collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "held", attachments: [], tools: [] }),
    );
    const preEdit = (name: string) =>
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Edit",
        input: { file_path: `${projectRoot}/${name}.ts`, old_string: "a", new_string: "b" },
        toolUseId: name,
        signal,
      });
    // A settled read is forgotten to make room, so it never counts against the bound.
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Read",
        input: { file_path: `${projectRoot}/read.txt` },
        toolUseId: "settled-read",
        signal,
      }),
    ).resolves.toEqual({ behavior: "allow" });
    for (const name of ["held-0", "held-1", "held-2"]) {
      await expect(preEdit(name)).resolves.toEqual({ behavior: "own-rules" });
    }
    await expect(preEdit("held-overflow")).resolves.toMatchObject({ behavior: "deny" });
    await expect(terminalEvent).resolves.toMatchObject({
      value: {
        kind: "failed",
        failure: { message: "Claude exceeded its bounded tool authority state." },
      },
    });
    await acquired.close();
  });

  it("keeps refusing a recently settled tool use across turns without ending the session", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    for (let turn = 0; turn < 5; turn += 1) {
      const terminalEvent = Effect.runPromise(
        collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: `turn-${turn}`, attachments: [], tools: [] }),
      );
      for (let index = 0; index < 64; index += 1) {
        const toolUseId = `session-${turn}-${index}`;
        const input = { file_path: `${projectRoot}/${turn}-${index}.txt` };
        await expect(
          open.preToolUse({
            sessionId: "sdk-session-1",
            projectRoot,
            toolName: "Read",
            input,
            toolUseId,
            signal,
          }),
        ).resolves.toEqual({ behavior: "allow" });
        // The runtime ran the read on the hook's answer; a second call for
        // the same tool use holds no grant and is refused.
        await expect(
          open.canUseTool({ toolName: "Read", input, toolUseId, signal }),
        ).resolves.toMatchObject({ behavior: "deny" });
      }
      await f.queries[0]!.emit(completed("sdk-session-1"));
      await expect(terminalEvent).resolves.toMatchObject({ value: { kind: "completed" } });
    }
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "after", attachments: [], tools: [] }),
    );
    // The last turn's settled use stays refused, here through the hook.
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Read",
        input: { file_path: `${projectRoot}/4-63.txt` },
        toolUseId: "session-4-63",
        signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Read",
        input: { file_path: `${projectRoot}/after.txt` },
        toolUseId: "session-after",
        signal,
      }),
    ).resolves.toEqual({ behavior: "allow" });
    expect(f.queries[0]?.close).not.toHaveBeenCalled();
    await acquired.close();
  });

  it("holds a fifth approval in line and settles every waiting call when the session ends", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const pending: Promise<unknown>[] = [];
    for (let index = 0; index < 4; index += 1) {
      const input = {
        file_path: `${projectRoot}/${index}.ts`,
        old_string: "before",
        new_string: "after",
      };
      await open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Edit",
        input,
        toolUseId: `approval-${index}`,
        signal,
      });
      pending.push(
        open.canUseTool({ toolName: "Edit", input, toolUseId: `approval-${index}`, signal }),
      );
    }
    const overflowInput = {
      file_path: `${projectRoot}/overflow.ts`,
      old_string: "before",
      new_string: "after",
    };
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "Edit",
      input: overflowInput,
      toolUseId: "approval-overflow",
      signal,
    });
    const overflow = open.canUseTool({
      toolName: "Edit",
      input: overflowInput,
      toolUseId: "approval-overflow",
      signal,
    });
    const immediate = await Promise.race([
      overflow,
      new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"), 0)),
    ]);

    expect(immediate).toBe("pending");
    expect(f.queries[0]?.close).not.toHaveBeenCalled();
    await acquired.close();
    await expect(Promise.all([...pending, overflow])).resolves.toEqual(
      Array.from({ length: 5 }, () => expect.objectContaining({ behavior: "deny" })),
    );
    const late = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({
          sessionId,
          requestId: "request-1",
          approved: true,
        }),
      ),
    );
    expect(String(late)).toContain("protocol");
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
  });

  it("confines approval-gated and Plan tools while Plan stays strictly read-only", async () => {
    const plan = harness();
    const planConnection = await acquire(plan.driver);
    await Effect.runPromise(
      planConnection.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
    );
    const planOpen = plan.opens[0]!;
    expect(planOpen.tools).toEqual([
      "Read",
      "Glob",
      "Grep",
      "TodoWrite",
      "ExitPlanMode",
      "TaskCreate",
      "TaskUpdate",
      "TaskList",
      "TaskGet",
    ]);
    const signal = new AbortController().signal;
    const prePlan = (toolName: string, input: unknown, toolUseId: string) =>
      planOpen.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName,
        input,
        toolUseId,
        signal,
      });
    await expect(
      prePlan("Write", { file_path: `${projectRoot}/blocked.txt`, content: "hidden" }, "write"),
    ).resolves.toMatchObject({ behavior: "deny" });
    await expect(
      prePlan("WebFetch", { url: "https://example.invalid" }, "web"),
    ).resolves.toMatchObject({
      behavior: "deny",
    });
    await expect(
      prePlan("Read", { file_path: "/tmp/outside-project.txt" }, "outside"),
    ).resolves.toMatchObject({ behavior: "deny" });
    const readInput = { file_path: `${projectRoot}/README.md` };
    await expect(prePlan("Read", readInput, "read")).resolves.toEqual({ behavior: "allow" });
    // The checklist touches nothing outside Claude's session, so Plan keeps it.
    const checklist = { todos: [{ content: "Read", status: "pending", activeForm: "Reading" }] };
    await expect(prePlan("TodoWrite", checklist, "todo")).resolves.toEqual({ behavior: "allow" });
    // The task tools write only the session's list in the account directory,
    // which Plan refuses to share with the checkout, so Plan keeps them too.
    await expect(
      prePlan("TaskCreate", { subject: "Read", description: "Read the spec" }, "task-create"),
    ).resolves.toEqual({ behavior: "allow" });
    await expect(
      prePlan("TaskUpdate", { taskId: "1", status: "completed" }, "task-update"),
    ).resolves.toEqual({ behavior: "allow" });
    await expect(
      planOpen.canUseTool({
        toolName: "Read",
        input: readInput,
        toolUseId: "read",
        signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    await planConnection.close();

    const gated = harness();
    const gatedConnection = await acquire(gated.driver);
    await Effect.runPromise(
      gatedConnection.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
      }),
    );
    const gatedOpen = gated.opens[0]!;
    await expect(
      gatedOpen.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "TodoWrite",
        input: { todos: [{ content: "Edit", status: "in_progress", activeForm: "Editing" }] },
        toolUseId: "todo-gated",
        signal,
      }),
    ).resolves.toEqual({ behavior: "allow" });
    await expect(
      gatedOpen.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Edit",
        input: { file_path: `${projectRoot}/src/app.ts`, old_string: "a", new_string: "b" },
        toolUseId: "edit-inside",
        signal,
      }),
    ).resolves.toEqual({ behavior: "own-rules" });
    await expect(
      gatedOpen.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Edit",
        input: { file_path: "/tmp/outside.ts", old_string: "a", new_string: "b" },
        toolUseId: "edit-outside",
        signal,
      }),
    ).resolves.toEqual({ behavior: "ask" });
    await gatedConnection.close();
  });

  it("offers Claude's plan tool in Plan only and refuses every call to it so the session never leaves Plan", async () => {
    const plan = harness();
    const planConnection = await acquire(plan.driver);
    await Effect.runPromise(
      planConnection.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
    );
    const planOpen = plan.opens[0]!;
    expect(planOpen.tools).toContain("ExitPlanMode");
    expect(planOpen.tools).not.toContain("EnterPlanMode");
    const signal = new AbortController().signal;
    const handOver = { plan: "1. Add the route.\n2. Test it." };
    await expect(
      planOpen.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "ExitPlanMode",
        input: handOver,
        toolUseId: "plan-exit",
        signal,
      }),
    ).resolves.toEqual({ behavior: "deny", message: CLAUDE_PLAN_CAPTURED_MESSAGE });
    // Nothing granted the call, so the permission prompt Claude Code would
    // answer by leaving plan mode is refused as well.
    await expect(
      planOpen.canUseTool({
        toolName: "ExitPlanMode",
        input: handOver,
        toolUseId: "plan-exit",
        signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    await planConnection.close();

    const gated = harness();
    const gatedConnection = await acquire(gated.driver, "work");
    await Effect.runPromise(
      gatedConnection.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    expect(gated.opens[0]!.withheldTools).toEqual(
      expect.arrayContaining(["EnterPlanMode", "ExitPlanMode"]),
    );
    await gatedConnection.close();
  });

  it("asks for a Project-confined Edit under Ask first so the approval is raised before the file changes", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const input = { file_path: `${projectRoot}/greet.js`, old_string: "a", new_string: "b" };
    const approvalEvent = Effect.runPromise(
      Stream.runHead(
        Stream.unwrap(acquired.connection.subscribe).pipe(
          Stream.filter((event) => event.kind === "approval-request"),
        ),
      ),
    );
    // A hook "allow" would end the matter: Claude Code runs the tool without
    // ever calling the permission callback. Observed 2026-09-06: greet.js
    // changed with no approval in the journal.
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Edit",
        input,
        toolUseId: "edit-gated",
        signal,
      }),
    ).resolves.toEqual({ behavior: "own-rules" });
    const callback = open.canUseTool({ toolName: "Edit", input, toolUseId: "edit-gated", signal });
    const first = await Promise.race([
      approvalEvent.then((event) => ({ kind: "approval" as const, event })),
      callback.then((decision) => ({ kind: "decision" as const, decision })),
    ]);
    expect(first.kind).toBe("approval");
    // The pending call reaches an automatic reviewer through the connection,
    // never on the event, and is gone once the request is answered.
    expect(JSON.stringify(first)).not.toContain('"call"');
    expect(acquired.connection.approvalCall?.({ sessionId, requestId: "request-1" })).toMatchObject(
      { tool: "Edit", input: expect.stringContaining('"file_path"') },
    );
    await Effect.runPromise(
      acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: true }),
    );
    await expect(callback).resolves.toEqual({ behavior: "allow" });
    expect(
      acquired.connection.approvalCall?.({ sessionId, requestId: "request-1" }),
    ).toBeUndefined();
    await acquired.close();
  });

  it("asks about a shell call that names no cwd, since the runtime runs it in the Project root", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    // Claude Code's Bash input is the command and a description; there is no
    // cwd field. The old check wanted one and refused every shell call.
    const input = { command: "git status", description: "Show working tree status" };
    const approvalEvent = Effect.runPromise(
      Stream.runHead(
        Stream.unwrap(acquired.connection.subscribe).pipe(
          Stream.filter((event) => event.kind === "approval-request"),
        ),
      ),
    );
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Bash",
        input,
        toolUseId: "bash-no-cwd",
        signal,
      }),
    ).resolves.toEqual({ behavior: "own-rules" });
    const callback = open.canUseTool({ toolName: "Bash", input, toolUseId: "bash-no-cwd", signal });
    const first = await Promise.race([
      approvalEvent.then((event) => ({ kind: "approval" as const, event })),
      callback.then((decision) => ({ kind: "decision" as const, decision })),
    ]);
    expect(first.kind).toBe("approval");
    await Effect.runPromise(
      acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: false }),
    );
    await expect(callback).resolves.toMatchObject({ behavior: "deny" });
    await acquired.close();
  });

  it("hands the reason to Claude Code with the refusal", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const ask = async (toolUseId: string) => {
      const input = { command: "git status", description: "Show working tree status" };
      const approvalEvent = Effect.runPromise(
        Stream.runHead(
          Stream.unwrap(acquired.connection.subscribe).pipe(
            Stream.filter((event) => event.kind === "approval-request"),
          ),
        ),
      );
      await open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Bash",
        input,
        toolUseId,
        signal,
      });
      const callback = open.canUseTool({ toolName: "Bash", input, toolUseId, signal });
      const event = await approvalEvent;
      const requestId =
        event._tag === "Some" && event.value.kind === "approval-request"
          ? event.value.requestId
          : "";
      return { requestId, callback };
    };
    const first = await ask("bash-reason");
    await expect(
      Effect.runPromise(
        acquired.connection.answerApproval({
          sessionId,
          requestId: first.requestId,
          approved: false,
          reason: "Keep the build folder; delete only build/cache.",
        }),
      ),
    ).resolves.toEqual({ reasonDelivered: true });
    await expect(first.callback).resolves.toEqual({
      behavior: "deny",
      message:
        "Claude tool request was denied by the user.\nKeep the build folder; delete only build/cache.",
    });
    // A plain denial says nothing was handed on.
    const second = await ask("bash-plain");
    await expect(
      Effect.runPromise(
        acquired.connection.answerApproval({
          sessionId,
          requestId: second.requestId,
          approved: false,
        }),
      ),
    ).resolves.toBeUndefined();
    await acquired.close();
  });

  it("asks before a file outside the Project below Full access, runs it at Full access, and refuses it in Plan", async () => {
    const outside = { file_path: "/tmp/octant-claude-outside/notes.md" };
    const protectedOutside = { file_path: join(homedir(), ".ssh", "id_ed25519") };
    for (const executionPolicy of [
      "approval-gated",
      "auto-accept-edits",
      "full-access",
      "plan",
    ] as const) {
      const f = harness();
      const acquired = await acquire(f.driver, "code");
      try {
        await Effect.runPromise(acquired.connection.start({ sessionId, modelId, executionPolicy }));
        const open = f.opens[0]!;
        const signal = new AbortController().signal;
        const pre = (toolName: string, input: Record<string, unknown>, toolUseId: string) =>
          open.preToolUse({
            sessionId: "sdk-session-1",
            projectRoot,
            toolName,
            input,
            toolUseId,
            signal,
          });
        const read = await pre("Read", outside, "outside-read");
        if (executionPolicy === "full-access") {
          expect(read).toEqual({ behavior: "allow" });
          continue;
        }
        if (executionPolicy === "plan") {
          expect(read).toMatchObject({ behavior: "deny" });
          continue;
        }
        expect(read).toEqual({ behavior: "ask" });
        const approvalEvent = Effect.runPromise(
          Stream.runHead(
            Stream.unwrap(acquired.connection.subscribe).pipe(
              Stream.filter((event) => event.kind === "approval-request"),
            ),
          ),
        );
        // A protected file outside the Project is still refused, not asked.
        await expect(pre("Read", protectedOutside, "outside-secret")).resolves.toMatchObject({
          behavior: "deny",
        });
        // A shell command's folder stays the command sandbox's to hold.
        await expect(
          pre("Bash", { command: "ls", cwd: "/tmp/octant-claude-outside" }, "outside-shell"),
        ).resolves.toMatchObject({ behavior: "deny" });
        // The read raises a card rather than running unasked, as a read inside
        // the Project would, at Accept edits too.
        const callback = open.canUseTool({
          toolName: "Read",
          input: outside,
          toolUseId: "outside-read",
          signal,
        });
        const first = await Promise.race([
          approvalEvent.then((event) => ({ kind: "approval" as const, event })),
          callback.then(() => ({ kind: "decision" as const })),
        ]);
        expect(first.kind).toBe("approval");
        const raised = first.kind === "approval" ? Option.getOrUndefined(first.event) : undefined;
        if (raised?.kind !== "approval-request") throw new Error("Expected an approval card");
        await Effect.runPromise(
          acquired.connection.answerApproval({
            sessionId,
            requestId: raised.requestId,
            approved: true,
          }),
        );
        await expect(callback).resolves.toMatchObject({ behavior: "allow" });
      } finally {
        await acquired.close();
      }
    }
  });

  it.each(["approval-gated", "auto-accept-edits", "full-access"] as const)(
    "adds no command sandbox configuration at %s with Strict off",
    async (executionPolicy) => {
      const f = harness();
      const acquired = await acquire(f.driver, "code");
      try {
        await Effect.runPromise(
          acquired.connection.start({
            sessionId,
            modelId,
            executionPolicy,
            strict: false,
            nativeSetup: {
              skills: true,
              hooks: false,
              toolServers: false,
              projectCode: false,
              subagents: false,
              webTools: false,
            },
          }),
        );
        expect(f.opens[0]).toMatchObject({ strict: false, executionPolicy });
        expect(f.opens[0]).not.toHaveProperty("sandbox");
      } finally {
        await acquired.close();
      }
    },
  );

  it.each([
    { executionPolicy: "auto-accept-edits" as const, strict: false },
    { executionPolicy: "full-access" as const, strict: true },
  ])(
    "asks separately for each native sandbox escape at $executionPolicy, including Strict Full access",
    async ({ executionPolicy, strict }) => {
      const escaped = { command: "ls ~/Documents", dangerouslyDisableSandbox: true };
      const f = harness();
      const acquired = await acquire(f.driver, "code");
      try {
        await Effect.runPromise(
          acquired.connection.start({
            sessionId,
            modelId,
            executionPolicy,
            ...(strict ? { strict: true } : {}),
          }),
        );
        const open = f.opens[0]!;
        // Ordinary commands stay in the sandbox; the runtime may let one out.
        expect(open.sandbox).toMatchObject({
          enabled: true,
          allowUnsandboxedCommands: true,
          filesystem: {
            denyRead: ["/"],
            allowRead: [projectRoot, ...(strict ? claudeSandboxToolchainReads() : [])],
            allowWrite: [projectRoot],
          },
        });
        const signal = new AbortController().signal;
        const approvals: Array<{
          readonly requestId: string;
          readonly requiresUser?: boolean | undefined;
          readonly description?: string | undefined;
        }> = [];
        const watched = Effect.runFork(
          Stream.runForEach(
            Stream.unwrap(acquired.connection.subscribe).pipe(
              Stream.filter((event) => event.kind === "approval-request"),
            ),
            (event) =>
              Effect.sync(() => {
                if (event.kind === "approval-request") approvals.push(event);
              }),
          ),
        );
        const run = async (toolUseId: string) => {
          await expect(
            open.preToolUse({
              sessionId: "sdk-session-1",
              projectRoot,
              toolName: "Bash",
              input: escaped,
              toolUseId,
              signal,
            }),
          ).resolves.toEqual({ behavior: "ask" });
          const callback = open.canUseTool({ toolName: "Bash", input: escaped, toolUseId, signal });
          await vi.waitFor(() => expect(approvals.length).toBeGreaterThan(0));
          const raised = approvals.shift();
          if (raised === undefined) throw new Error("Expected an approval card");
          if (strict) {
            expect(raised.requiresUser).toBe(true);
            expect(raised.description).toContain("Approval applies to this command only");
          }
          await Effect.runPromise(
            acquired.connection.answerApproval({
              sessionId,
              requestId: raised.requestId,
              approved: true,
            }),
          );
          await expect(callback).resolves.toMatchObject({ behavior: "allow" });
        };
        await run("escape-1");
        // A remembered answer never carries over to a command that leaves the sandbox.
        await run("escape-2");
        await Effect.runPromise(Fiber.interrupt(watched));
      } finally {
        await acquired.close();
      }
      const plan = harness();
      const planConnection = await acquire(plan.driver, "code");
      try {
        await Effect.runPromise(
          planConnection.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
        );
        await expect(
          plan.opens[0]!.preToolUse({
            sessionId: "sdk-session-1",
            projectRoot,
            toolName: "Bash",
            input: escaped,
            toolUseId: "plan-escape",
            signal: new AbortController().signal,
          }),
        ).resolves.toMatchObject({ behavior: "deny" });
      } finally {
        await planConnection.close();
      }
    },
  );

  it.each([
    ["approval-gated", false],
    ["approval-gated", true],
    ["auto-accept-edits", false],
    ["full-access", false],
  ] as const)(
    "starts a Work session at %s (auto %s) with the shell, posture, sandbox and Bash gate of the same Code session",
    async (executionPolicy, autoApprove) => {
      const sessionFor = async (mode: "work" | "code") => {
        const f = harness();
        const acquired = await acquire(f.driver, mode);
        await Effect.runPromise(
          acquired.connection.start({ sessionId, modelId, executionPolicy, autoApprove }),
        );
        const open = f.opens[0]!;
        const bash = await open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Bash",
          input: { command: "git status", description: "Show working tree status" },
          toolUseId: `${mode}-bash`,
          signal: new AbortController().signal,
        });
        await acquired.close();
        return {
          tools: open.tools,
          executionPolicy: open.executionPolicy,
          autoApprove: open.autoApprove,
          sandbox: open.sandbox,
          bash,
        };
      };
      const work = await sessionFor("work");
      expect(work.tools).toContain("Bash");
      expect(work).toEqual(await sessionFor("code"));
    },
  );

  it("allows reads from the hook alone, so a read-heavy turn never trips the grant cap", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    // Sixteen unconsumed grants used to fail the turn; an allowed read is
    // never asked about again, so it must not hold one.
    for (let index = 0; index < 20; index += 1) {
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Read",
          input: { file_path: `${projectRoot}/${index}.txt` },
          toolUseId: `read-${index}`,
          signal,
        }),
      ).resolves.toEqual({ behavior: "allow" });
    }
    expect(f.queries[0]?.close).not.toHaveBeenCalled();
    await acquired.close();
  });

  it.each([
    "cd /tmp && /bin/cat /etc/passwd",
    "$(/bin/cat /etc/passwd)",
    "env -i HOME=/tmp sh -c 'cat /etc/passwd'",
  ])("never treats pre-tool cwd validation as authorization for Bash: %s", async (command) => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const input = { command, cwd: projectRoot };
    const approvalEvent = Effect.runPromise(
      Stream.runHead(
        Stream.unwrap(acquired.connection.subscribe).pipe(
          Stream.filter((event) => event.kind === "approval-request"),
        ),
      ),
    );
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Bash",
        input,
        toolUseId: "bash-escape",
        signal,
      }),
    ).resolves.toEqual({ behavior: "own-rules" });
    const callback = open.canUseTool({
      toolName: "Bash",
      input,
      toolUseId: "bash-escape",
      signal,
    });
    const first = await Promise.race([
      approvalEvent.then((event) => ({ kind: "approval" as const, event })),
      callback.then((decision) => ({ kind: "decision" as const, decision })),
    ]);

    expect(first.kind).toBe("approval");
    expect(open.sandbox).toMatchObject({
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: true,
      autoAllowBashIfSandboxed: false,
    });
    await Effect.runPromise(
      acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: false }),
    );
    await expect(callback).resolves.toMatchObject({ behavior: "deny" });
    await acquired.close();
  });

  it.each(["Edit", "Bash"] as const)(
    "asks again for the same %s call after a one-call answer",
    async (toolName) => {
      const f = harness("subscription", "current-session");
      const acquired = await acquire(f.driver);
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      const open = f.opens[0]!;
      const signal = new AbortController().signal;
      const input =
        toolName === "Bash"
          ? { command: "printf fixture", timeout: 1000 }
          : { file_path: `${projectRoot}/src/app.ts`, old_string: "a", new_string: "b" };
      const nextApproval = () =>
        Effect.runPromise(
          Stream.runHead(
            Stream.unwrap(acquired.connection.subscribe).pipe(
              Stream.filter(
                (event) => event.sessionId === sessionId && event.kind === "approval-request",
              ),
            ),
          ),
        );
      const ask = async (toolUseId: string) => {
        const approval = nextApproval();
        await Promise.resolve();
        await open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName,
          input,
          toolUseId,
          signal,
        });
        const callback = open.canUseTool({ toolName, input, toolUseId, signal });
        const first = await Promise.race([
          approval.then((result) => ({ kind: "event" as const, result })),
          callback.then((decision) => ({ kind: "decision" as const, decision })),
        ]);
        return { first, callback };
      };
      const firstCall = await ask("edit-once");
      expect(firstCall.first.kind).toBe("event");
      await Effect.runPromise(
        acquired.connection.answerApproval({
          sessionId,
          requestId: "request-1",
          approved: true,
          scope: "once",
        }),
      );
      await expect(firstCall.callback).resolves.toEqual({ behavior: "allow" });
      // The same call again is asked again: a one-call answer is never reused.
      const secondCall = await ask("edit-again");
      expect(secondCall.first.kind).toBe("event");
      await acquired.close();
    },
  );

  it("keeps an approval for the session when the thread does, whatever the host default", async () => {
    await expect(
      runApprovalAnswerConformance({
        remembersForSession: true,
        pending: async (hostDefault) => {
          const f = harness("subscription", hostDefault);
          const acquired = await acquire(f.driver);
          await Effect.runPromise(
            acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
          );
          const open = f.opens[0]!;
          let sessionAnswer: "offered" | "only" | undefined;
          const ask = async (toolUseId: string) => {
            const approval = Effect.runPromise(
              Stream.runHead(
                Stream.unwrap(acquired.connection.subscribe).pipe(
                  Stream.filter(
                    (event) => event.sessionId === sessionId && event.kind === "approval-request",
                  ),
                ),
              ),
            );
            await Promise.resolve();
            const request = {
              toolName: "Edit",
              input: { file_path: `${projectRoot}/src/app.ts`, old_string: "a", new_string: "b" },
              toolUseId,
              signal: new AbortController().signal,
            };
            await open.preToolUse({ sessionId: "sdk-session-1", projectRoot, ...request });
            return Promise.race([
              approval.then((event) => {
                const asked = Option.getOrUndefined(event);
                if (asked?.kind === "approval-request") sessionAnswer ??= asked.sessionAnswer;
                return "asked" as const;
              }),
              open.canUseTool(request).then(() => "ran" as const),
            ]);
          };
          expect(await ask("edit-first")).toBe("asked");
          return {
            ...(sessionAnswer === undefined ? {} : { sessionAnswer }),
            connection: acquired.connection,
            sessionId,
            requestId: "request-1",
            remembered: async () => (await ask("edit-again")) === "ran",
            close: acquired.close,
          };
        },
      }),
    ).resolves.toMatchObject({ sessionAnswerRemembered: true });
  });

  it.each(["current-session", "project-default"] as const)(
    "correlates approval answers atomically and degrades %s reuse to the active session",
    async (persistence) => {
      const f = harness("subscription", persistence);
      const acquired = await acquire(f.driver);
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
        }),
      );
      const open = f.opens[0]!;
      const signal = new AbortController().signal;
      const input = {
        file_path: `${projectRoot}/src/app.ts`,
        old_string: "private-old-content",
        new_string: "private-new-content",
      };
      const collectApproval = Effect.runPromise(
        Stream.runHead(
          Stream.unwrap(acquired.connection.subscribe).pipe(
            Stream.filter(
              (event) => event.sessionId === sessionId && event.kind === "approval-request",
            ),
          ),
        ),
      );
      await open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Edit",
        input,
        toolUseId: "edit-approval",
        signal,
      });
      const callback = open.canUseTool({
        toolName: "Edit",
        input,
        toolUseId: "edit-approval",
        requestId: "provider-request-private",
        title: "provider-rule-private",
        signal,
      });
      const first = await Promise.race([
        collectApproval.then((result) => ({ kind: "event" as const, result })),
        callback.then((decision) => ({ kind: "decision" as const, decision })),
      ]);
      expect(first.kind).toBe("event");
      const event =
        first.kind === "event" && first.result._tag === "Some" ? first.result.value : undefined;
      expect(event).toMatchObject({
        kind: "approval-request",
        requestId: "request-1",
        action: "Edit",
      });
      expect(JSON.stringify(event)).not.toMatch(/private|provider-request/);

      await Effect.runPromise(
        acquired.connection.answerApproval({
          sessionId,
          requestId: "request-1",
          approved: true,
        }),
      );
      await expect(callback).resolves.toEqual({ behavior: "allow" });
      const duplicate = await Effect.runPromise(
        Effect.exit(
          acquired.connection.answerApproval({
            sessionId,
            requestId: "request-1",
            approved: true,
          }),
        ),
      );
      expect(String(duplicate)).toContain("protocol");
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Edit",
          input,
          toolUseId: "edit-approval",
          signal,
        }),
      ).resolves.toMatchObject({ behavior: "deny" });

      await open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Edit",
        input,
        toolUseId: "edit-reuse",
        signal,
      });
      const collectRepeatedApproval =
        persistence === "project-default"
          ? Effect.runPromise(
              Stream.runHead(
                Stream.unwrap(acquired.connection.subscribe).pipe(
                  Stream.filter(
                    (candidate) =>
                      candidate.sessionId === sessionId && candidate.kind === "approval-request",
                  ),
                ),
              ),
            )
          : undefined;
      if (collectRepeatedApproval !== undefined) await Promise.resolve();
      const repeated = open.canUseTool({
        toolName: "Edit",
        input,
        toolUseId: "edit-reuse",
        signal,
      });
      if (persistence === "current-session") {
        await expect(repeated).resolves.toEqual({ behavior: "allow" });
        const nextInput = { ...input, new_string: "different-approved-input" };
        const collectNextApproval = Effect.runPromise(
          Stream.runHead(
            Stream.unwrap(acquired.connection.subscribe).pipe(
              Stream.filter(
                (candidate) =>
                  candidate.sessionId === sessionId && candidate.kind === "approval-request",
              ),
            ),
          ),
        );
        await Promise.resolve();
        await open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Edit",
          input: nextInput,
          toolUseId: "edit-next",
          signal,
        });
        const nextCallback = open.canUseTool({
          toolName: "Edit",
          input: nextInput,
          toolUseId: "edit-next",
          signal,
        });
        const nextApproval = await collectNextApproval;
        expect(nextApproval._tag).toBe("Some");
        if (event?.kind === "approval-request" && nextApproval._tag === "Some") {
          expect(nextApproval.value).toMatchObject({
            requestId: "request-2",
            sequence: event.sequence + 1,
          });
        }
        await Effect.runPromise(
          acquired.connection.answerApproval({
            sessionId,
            requestId: "request-2",
            approved: false,
          }),
        );
        await expect(nextCallback).resolves.toMatchObject({ behavior: "deny" });
      } else {
        const outcome = await Promise.race([
          collectRepeatedApproval!.then((result) => ({ kind: "event" as const, result })),
          repeated.then((decision) => ({ kind: "decision" as const, decision })),
        ]);
        expect(outcome.kind).toBe("event");
        const nextApproval = outcome.kind === "event" ? outcome.result : undefined;
        expect(nextApproval?._tag).toBe("Some");
        if (nextApproval?._tag === "Some") {
          expect(nextApproval.value).toMatchObject({ requestId: "request-2" });
        }
        await Effect.runPromise(
          acquired.connection.answerApproval({
            sessionId,
            requestId: "request-2",
            approved: true,
          }),
        );
        await expect(repeated).resolves.toEqual({ behavior: "allow" });
      }

      await acquired.close();
    },
  );

  it("fails closed and cancels the original approval when provider input changes", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
      }),
    );
    const open = f.opens[0]!;
    const controller = new AbortController();
    const original = {
      file_path: `${projectRoot}/src/app.ts`,
      old_string: "one",
      new_string: "two",
    };
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "Edit",
      input: original,
      toolUseId: "changed-input",
      signal: controller.signal,
    });
    const callback = open.canUseTool({
      toolName: "Edit",
      input: original,
      toolUseId: "changed-input",
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(callback).not.toHaveProperty("behavior"));

    const changed = { ...original, new_string: "three" };
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "Edit",
      input: changed,
      toolUseId: "changed-input",
      signal: new AbortController().signal,
    });
    await expect(
      open.canUseTool({
        toolName: "Edit",
        input: changed,
        toolUseId: "changed-input",
        signal: new AbortController().signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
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
    await expect(callback).resolves.toMatchObject({ behavior: "deny" });

    await acquired.close();
  });

  it("bounds and exactly correlates one outstanding user question per session", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
      }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const input = {
      questions: [
        {
          question: "  Choose a safe option  ",
          options: [
            { label: "One", description: "Use the first option" },
            { label: "Two", description: "Use the second option" },
          ],
          multiSelect: false,
        },
      ],
    };
    const collectQuestion = Effect.runPromise(
      Stream.runHead(
        Stream.unwrap(acquired.connection.subscribe).pipe(
          Stream.filter(
            (event) => event.sessionId === sessionId && event.kind === "user-input-request",
          ),
        ),
      ),
    );
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "AskUserQuestion",
      input,
      toolUseId: "question-one",
      signal,
    });
    const callback = open.canUseTool({
      toolName: "AskUserQuestion",
      input,
      toolUseId: "question-one",
      signal,
    });
    const first = await Promise.race([
      collectQuestion.then((result) => ({ kind: "event" as const, result })),
      callback.then((decision) => ({ kind: "decision" as const, decision })),
    ]);
    expect(first.kind).toBe("event");
    const eventResult = first.kind === "event" ? first.result : undefined;
    expect(eventResult?._tag).toBe("Some");
    const event = eventResult?._tag === "Some" ? eventResult.value : undefined;
    expect(event).toMatchObject({
      kind: "user-input-request",
      requestId: "request-1",
      prompt: "Choose a safe option",
      questionnaire: {
        questions: [
          {
            prompt: "Choose a safe option",
            options: [
              { id: "o0", label: "One", description: "Use the first option" },
              { id: "o1", label: "Two", description: "Use the second option" },
            ],
          },
        ],
      },
    });

    const crossSession = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerUserInput({
          sessionId: otherSessionId,
          requestId: "request-1",
          answer: "One",
        }),
      ),
    );
    expect(String(crossSession)).toContain("protocol");
    const oversized = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerUserInput({
          sessionId,
          requestId: "request-1",
          answer: "x".repeat(4_097),
        }),
      ),
    );
    expect(String(oversized)).toContain("invalid-configuration");
    await Effect.runPromise(
      acquired.connection.answerUserInput({
        sessionId,
        requestId: "request-1",
        answer: "  One  ",
      }),
    );
    await expect(callback).resolves.toEqual({
      behavior: "allow",
      updatedInput: {
        ...input,
        answers: { "  Choose a safe option  ": "One" },
      },
    });
    const secondInput = {
      questions: [
        {
          question: "Second question",
          options: [{ label: "Only" }],
          multiSelect: false,
        },
      ],
    };
    const collectRetriedQuestion = Effect.runPromise(
      Stream.runHead(
        Stream.unwrap(acquired.connection.subscribe).pipe(
          Stream.filter(
            (candidate) =>
              candidate.sessionId === sessionId && candidate.kind === "user-input-request",
          ),
        ),
      ),
    );
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "AskUserQuestion",
      input: secondInput,
      toolUseId: "question-two",
      signal,
    });
    const retriedCallback = open.canUseTool({
      toolName: "AskUserQuestion",
      input: secondInput,
      toolUseId: "question-two",
      signal,
    });
    const retriedEvent = await collectRetriedQuestion;
    expect(retriedEvent._tag).toBe("Some");
    if (event?.kind === "user-input-request" && retriedEvent._tag === "Some") {
      expect(retriedEvent.value).toMatchObject({
        requestId: "request-2",
        sequence: event.sequence + 1,
      });
    }
    await Effect.runPromise(
      acquired.connection.answerUserInput({
        sessionId,
        requestId: "request-2",
        answer: "Only",
      }),
    );
    await expect(retriedCallback).resolves.toMatchObject({ behavior: "allow" });
    const duplicate = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerUserInput({
          sessionId,
          requestId: "request-1",
          answer: "Two",
        }),
      ),
    );
    expect(String(duplicate)).toContain("protocol");

    await acquired.close();
  });

  it.each(["complete", "cancel"] as const)(
    "puts a whole question set to the person as one questionnaire that must %s in one answer",
    async (outcome) => {
      const f = harness();
      const acquired = await acquire(f.driver);
      try {
        await Effect.runPromise(
          acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
        );
        const open = f.opens[0];
        if (open === undefined) throw new Error("Missing provider session");
        const controller = new AbortController();
        const signal = controller.signal;
        const input = {
          questions: [
            {
              header: "Layout",
              question: "First?",
              options: [{ label: "One (Recommended)" }, { label: "Other" }],
            },
            {
              header: "Checks",
              question: "Second?",
              options: [{ label: "Unit" }, { label: "Visual" }, { label: "Smoke" }],
              multiSelect: true,
            },
            { header: "Notes", question: "Third?", options: [{ label: "Yes" }, { label: "No" }] },
          ],
        };
        const observed: ProviderRuntimeEvent[] = [];
        const subscriber = Effect.runFork(
          Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
            Effect.sync(() => {
              observed.push(event);
            }),
          ),
        );
        await open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "AskUserQuestion",
          input,
          toolUseId: "question-set",
          signal,
        });
        const callback = open.canUseTool({
          toolName: "AskUserQuestion",
          input,
          toolUseId: "question-set",
          signal,
        });
        await vi.waitFor(() =>
          expect(observed.filter((event) => event.kind === "user-input-request")).toHaveLength(1),
        );
        const asked = observed.find((event) => event.kind === "user-input-request");
        if (asked?.kind !== "user-input-request" || asked.questionnaire === undefined)
          throw new Error("Missing questionnaire");
        expect(asked.questionnaire.questions.map((question) => question.selection)).toEqual([
          "single",
          "multiple",
          "single",
        ]);
        const partial = await Effect.runPromise(
          Effect.exit(
            acquired.connection.answerUserInput({
              sessionId,
              requestId: asked.requestId,
              answer: JSON.stringify({
                version: 1,
                answers: [{ questionId: "q0", selectedOptionIds: ["o0"] }],
              }),
            }),
          ),
        );
        // An answer that leaves a question out answers nothing.
        expect(String(partial)).toContain("invalid-configuration");
        if (outcome === "cancel") {
          controller.abort();
          await expect(callback).resolves.toMatchObject({ behavior: "deny" });
          const late = await Effect.runPromise(
            Effect.exit(
              acquired.connection.answerUserInput({
                sessionId,
                requestId: asked.requestId,
                answer: "One",
              }),
            ),
          );
          expect(late._tag).toBe("Failure");
          await Effect.runPromise(Fiber.interrupt(subscriber));
          return;
        }
        await Effect.runPromise(
          acquired.connection.answerUserInput({
            sessionId,
            requestId: asked.requestId,
            answer: JSON.stringify({
              version: 1,
              answers: [
                { questionId: "q0", selectedOptionIds: ["o0"] },
                { questionId: "q1", selectedOptionIds: ["o0", "o2"] },
                { questionId: "q2", selectedOptionIds: [], customAnswer: "Only after review" },
              ],
            }),
          }),
        );
        await expect(callback).resolves.toEqual({
          behavior: "allow",
          updatedInput: {
            ...input,
            answers: {
              "First?": "One (Recommended)",
              "Second?": "Unit, Smoke",
              "Third?": "Only after review",
            },
          },
        });
        const again = await Effect.runPromise(
          Effect.exit(
            acquired.connection.answerUserInput({
              sessionId,
              requestId: asked.requestId,
              answer: "One",
            }),
          ),
        );
        expect(again._tag).toBe("Failure");
        await Effect.runPromise(Fiber.interrupt(subscriber));
      } finally {
        await acquired.close();
      }
    },
  );

  it("holds a second question until the first is answered, then puts it to the person", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const observed: ProviderRuntimeEvent[] = [];
    const subscriber = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          observed.push(event);
        }),
      ),
    );
    const questions = () =>
      observed.filter(
        (event): event is Extract<ProviderRuntimeEvent, { kind: "user-input-request" }> =>
          event.kind === "user-input-request",
      );
    const questionInput = (question: string) => ({
      questions: [{ question, options: [{ label: "Yes" }], multiSelect: false }],
    });
    const ask = async (input: ReturnType<typeof questionInput>, toolUseId: string) => {
      await open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "AskUserQuestion",
        input,
        toolUseId,
        signal,
      });
      return open.canUseTool({ toolName: "AskUserQuestion", input, toolUseId, signal });
    };
    const firstInput = questionInput("First?");
    const first = ask(firstInput, "question-cap-1");
    await vi.waitFor(() => expect(questions()).toHaveLength(1));
    const secondInput = questionInput("Second?");
    const second = ask(secondInput, "question-cap-2");
    const secondOutcome = await Promise.race([
      second,
      new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"), 0)),
    ]);
    // Only one question set is put to the person at a time.
    expect(secondOutcome).toBe("pending");
    expect(questions()).toHaveLength(1);
    expect(questions()[0]).toMatchObject({ prompt: "First?" });

    await Effect.runPromise(
      acquired.connection.answerUserInput({
        sessionId,
        requestId: questions()[0]!.requestId,
        answer: "Yes",
      }),
    );
    await expect(first).resolves.toMatchObject({ behavior: "allow" });
    // Once the first is answered, the second is published for an answer.
    await vi.waitFor(() => expect(questions()).toHaveLength(2));
    expect(questions()[1]).toMatchObject({ prompt: "Second?" });
    expect(f.queries[0]?.close).not.toHaveBeenCalled();
    await acquired.close();
    await expect(second).resolves.toMatchObject({ behavior: "deny" });
    await Effect.runPromise(Fiber.join(subscriber));
  });

  it("keeps user questions interactive in Full access without creating an approval", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "full-access" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const input = {
      questions: [
        {
          question: "Continue?",
          options: [{ label: "Yes" }, { label: "No" }],
          multiSelect: false,
        },
      ],
    };
    const collect = Effect.runPromise(
      Stream.runHead(
        Stream.unwrap(acquired.connection.subscribe).pipe(
          Stream.filter((event) => event.kind === "user-input-request"),
        ),
      ),
    );
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "AskUserQuestion",
      input,
      toolUseId: "full-question",
      signal,
    });
    const callback = open.canUseTool({
      toolName: "AskUserQuestion",
      input,
      toolUseId: "full-question",
      signal,
    });
    const first = await Promise.race([
      collect.then((result) => ({ kind: "event" as const, result })),
      callback.then((decision) => ({ kind: "decision" as const, decision })),
    ]);
    expect(first.kind).toBe("event");
    await Effect.runPromise(
      acquired.connection.answerUserInput({
        sessionId,
        requestId: "request-1",
        answer: "Yes",
      }),
    );
    await expect(callback).resolves.toMatchObject({ behavior: "allow" });
    const fabricatedApproval = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({
          sessionId,
          requestId: "request-1",
          approved: true,
        }),
      ),
    );
    expect(String(fabricatedApproval)).toContain("protocol");
    await acquired.close();
  });

  it("refuses a question set whose answers would overwrite the same provider key", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    try {
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      const open = f.opens[0];
      if (open === undefined) throw new Error("Missing provider session");
      const input = {
        questions: [
          { question: "Choose?", options: [{ label: "First" }] },
          { question: "Choose?", options: [{ label: "Second" }] },
        ],
      };
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "AskUserQuestion",
          input,
          toolUseId: "duplicate-prompts",
          signal: new AbortController().signal,
        }),
      ).resolves.toMatchObject({ behavior: "deny" });
    } finally {
      await acquired.close();
    }
  });

  it("rejects invalid questions at the pre-tool gate and tombstones their tool-use ID", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
      }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const invalidInput = {
      questions: [
        {
          question: "Injected?",
          options: [{ label: "No" }],
          multiSelect: false,
        },
      ],
      answers: { "Injected?": "provider-supplied-answer" },
    };
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "AskUserQuestion",
        input: invalidInput,
        toolUseId: "invalid-question",
        signal,
      }),
    ).resolves.toEqual({
      behavior: "deny",
      message: "Claude user question input was invalid.",
    });
    await expect(
      open.canUseTool({
        toolName: "AskUserQuestion",
        input: invalidInput,
        toolUseId: "invalid-question",
        signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    const validInput = {
      questions: [
        {
          question: "Valid?",
          options: [{ label: "Yes" }],
          multiSelect: false,
        },
      ],
    };
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "AskUserQuestion",
        input: validInput,
        toolUseId: "invalid-question",
        signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    const collect = Effect.runPromise(
      Stream.runHead(
        Stream.unwrap(acquired.connection.subscribe).pipe(
          Stream.filter((event) => event.kind === "user-input-request"),
        ),
      ),
    );
    await Promise.resolve();
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "AskUserQuestion",
      input: validInput,
      toolUseId: "valid-question",
      signal,
    });
    const callback = open.canUseTool({
      toolName: "AskUserQuestion",
      input: validInput,
      toolUseId: "valid-question",
      signal,
    });
    const event = await collect;
    expect(event._tag).toBe("Some");
    if (event._tag === "Some") {
      expect(event.value).toMatchObject({ requestId: "request-1", sequence: 1 });
    }
    await Effect.runPromise(
      acquired.connection.answerUserInput({
        sessionId,
        requestId: "request-1",
        answer: "Yes",
      }),
    );
    await expect(callback).resolves.toMatchObject({ behavior: "allow" });
    await acquired.close();
  });

  it("rejects an over-limit raw question before mapping any public request state", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const input = {
      questions: [{ question: "q".repeat(1_025), options: [{ label: "Yes" }], multiSelect: false }],
    };
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "AskUserQuestion",
        input,
        toolUseId: "oversized-question",
        signal,
      }),
    ).resolves.toEqual({
      behavior: "deny",
      message: "Claude user question input was invalid.",
    });
    await expect(
      open.canUseTool({
        toolName: "AskUserQuestion",
        input,
        toolUseId: "oversized-question",
        signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    const unknown = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerUserInput({
          sessionId,
          requestId: "request-1",
          answer: "Yes",
        }),
      ),
    );
    expect(String(unknown)).toContain("protocol");
    await acquired.close();
  });

  it("rejects a huge raw question without materializing it or traversing later input", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const hugePrompt = "😀".repeat(1_000_000);
    let laterGetterReads = 0;
    const question: Record<string, unknown> = { question: hugePrompt };
    Object.defineProperty(question, "later", {
      enumerable: true,
      get: () => {
        laterGetterReads += 1;
        throw new Error("later provider input must not be traversed");
      },
    });
    const input = { questions: [question] };
    const arrayFrom = vi.spyOn(Array, "from");
    let materializedHugePrompt = false;

    try {
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "AskUserQuestion",
          input,
          toolUseId: "hostile-huge-question",
          signal,
        }),
      ).resolves.toEqual({
        behavior: "deny",
        message: "Claude user question input was invalid.",
      });
      materializedHugePrompt = arrayFrom.mock.calls.some(([value]) => value === hugePrompt);
    } finally {
      arrayFrom.mockRestore();
      await acquired.close();
    }

    expect(materializedHugePrompt).toBe(false);
    expect(laterGetterReads).toBe(0);
  });

  it("counts raw question limits by Unicode code point without collecting them", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const exactPrompt = "😀".repeat(1_024);
    const overPrompt = `${exactPrompt}😀`;
    const input = (question: string) => ({
      questions: [{ question, options: [{ label: "Yes" }], multiSelect: false }],
    });
    const arrayFrom = vi.spyOn(Array, "from");
    let materializedBoundaryPrompt = false;

    try {
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "AskUserQuestion",
          input: input(exactPrompt),
          toolUseId: "exact-question-boundary",
          signal,
        }),
      ).resolves.toEqual({ behavior: "ask" });
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "AskUserQuestion",
          input: input(overPrompt),
          toolUseId: "over-question-boundary",
          signal,
        }),
      ).resolves.toEqual({
        behavior: "deny",
        message: "Claude user question input was invalid.",
      });
      materializedBoundaryPrompt = arrayFrom.mock.calls.some(
        ([value]) => value === exactPrompt || value === overPrompt,
      );
    } finally {
      arrayFrom.mockRestore();
      await acquired.close();
    }

    expect(materializedBoundaryPrompt).toBe(false);
  });

  it("counts user answer limits by Unicode code point without collecting them", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const input = {
      questions: [
        { question: "  Preserve this exact provider key  ", options: [{ label: "Yes" }] },
      ],
    };
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "AskUserQuestion",
      input,
      toolUseId: "answer-boundary",
      signal,
    });
    const callback = open.canUseTool({
      toolName: "AskUserQuestion",
      input,
      toolUseId: "answer-boundary",
      signal,
    });
    await Promise.resolve();
    const exactAnswer = "😀".repeat(4_096);
    const overAnswer = `${exactAnswer}😀`;
    const arrayFrom = vi.spyOn(Array, "from");
    let materializedBoundaryAnswer = false;

    try {
      const oversized = await Effect.runPromise(
        Effect.exit(
          acquired.connection.answerUserInput({
            sessionId,
            requestId: "request-1",
            answer: overAnswer,
          }),
        ),
      );
      expect(String(oversized)).toContain("invalid-configuration");
      await Effect.runPromise(
        acquired.connection.answerUserInput({
          sessionId,
          requestId: "request-1",
          answer: exactAnswer,
        }),
      );
      materializedBoundaryAnswer = arrayFrom.mock.calls.some(
        ([value]) => value === exactAnswer || value === overAnswer,
      );
      await expect(callback).resolves.toEqual({
        behavior: "allow",
        updatedInput: {
          ...input,
          answers: { "  Preserve this exact provider key  ": exactAnswer },
        },
      });
    } finally {
      arrayFrom.mockRestore();
      await acquired.close();
    }

    expect(materializedBoundaryAnswer).toBe(false);
  });

  it("rejects a huge whitespace-heavy user answer before trimming it", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const input = {
      questions: [{ question: "Continue?", options: [{ label: "Yes" }] }],
    };
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "AskUserQuestion",
      input,
      toolUseId: "huge-whitespace-answer",
      signal,
    });
    const callback = open.canUseTool({
      toolName: "AskUserQuestion",
      input,
      toolUseId: "huge-whitespace-answer",
      signal,
    });
    await Promise.resolve();
    const hugeAnswer = `${" ".repeat(500_000)}answer${" ".repeat(500_000)}`;
    const trim = vi.spyOn(String.prototype, "trim");

    try {
      const rejected = await Effect.runPromise(
        Effect.exit(
          acquired.connection.answerUserInput({
            sessionId,
            requestId: "request-1",
            answer: hugeAnswer,
          }),
        ),
      );
      expect(String(rejected)).toContain("invalid-configuration");
      expect(trim).not.toHaveBeenCalled();
    } finally {
      trim.mockRestore();
    }

    await Effect.runPromise(
      acquired.connection.answerUserInput({
        sessionId,
        requestId: "request-1",
        answer: "Yes",
      }),
    );
    await expect(callback).resolves.toMatchObject({ behavior: "allow" });
    await acquired.close();
  });

  it("keeps a turn running when Claude compacts its session, and reports the compaction as its own event", async () => {
    const f = harness("subscription", "current-session");
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const events: ProviderRuntimeEvent[] = [];
    const subscription = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          events.push(event);
        }),
      ),
    );
    const settle = () => new Promise((done) => setTimeout(done, 20));
    const query = f.queries[0]!;
    const request = (id: string): ClaudeDecodedMessage => ({
      kind: "assistant",
      sessionId: "sdk-session-1",
      messageId: id,
      content: [{ kind: "text", text: "ok" }],
      usage: {
        inputTokens: 1,
        outputTokens: 1,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
      },
    });

    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "first", attachments: [], tools: [] }),
    );
    await query.emit(request("message-1"));
    await query.emit({
      kind: "compaction",
      sessionId: "sdk-session-1",
      trigger: "auto",
      preTokens: 150_000,
    });
    await query.emit(request("message-2"));
    await query.emit(completed("sdk-session-1"));
    await settle();
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "second", attachments: [], tools: [] }),
    );
    await query.emit(request("message-3"));
    await query.emit(completed("sdk-session-1"));
    await settle();

    expect(events.filter((event) => event.kind === "failed")).toEqual([]);
    expect(events.filter((event) => event.kind === "completed")).toHaveLength(2);
    // The usage reports say only what Claude does with each prompt; the turn
    // runner that sees the compaction says the window no longer holds them all.
    expect(
      events.flatMap((event) =>
        event.kind === "usage"
          ? [`usage ${event.promptRetention}`]
          : event.kind === "context-compacted"
            ? [`compacted ${event.trigger} ${event.tokensBefore}`]
            : [],
      ),
    ).toEqual([
      "usage kept",
      "compacted automatic 150000",
      "usage kept",
      "usage kept",
      "usage kept",
      "usage kept",
    ]);
    await Effect.runPromise(Fiber.interrupt(subscription));
    await acquired.close();
  });

  it("a turn carries the retry the runtime announces, then the text that ends it", async () => {
    const f = harness("subscription", "current-session");
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const events: ProviderRuntimeEvent[] = [];
    const subscription = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          events.push(event);
        }),
      ),
    );
    const settle = () => new Promise((done) => setTimeout(done, 20));
    const query = f.queries[0]!;

    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "first", attachments: [], tools: [] }),
    );
    await query.emit({
      kind: "retry",
      sessionId: "sdk-session-1",
      retryNumber: 1,
      maxRetries: 10,
      delayMs: 4000,
      rateLimited: true,
    });
    await query.emit({
      kind: "stream-event",
      sessionId: "sdk-session-1",
      event: { kind: "text-delta", index: 0, text: "answered" },
    });
    await query.emit(completed("sdk-session-1"));
    await settle();

    expect(
      events.flatMap((event) =>
        event.kind === "retrying"
          ? [`retrying ${event.attempt}/${event.maxAttempts} in ${event.delayMs} (${event.reason})`]
          : event.kind === "text-delta"
            ? [`text ${event.text}`]
            : event.kind === "completed" || event.kind === "failed"
              ? [event.kind]
              : [],
      ),
    ).toEqual(["retrying 2/11 in 4000 (rate-limited)", "text answered", "completed"]);
    await Effect.runPromise(Fiber.interrupt(subscription));
    await acquired.close();
  });

  it("reports the runtime's compaction point, its window, and the window's fill with each turn's usage", async () => {
    const f = harness("subscription", "current-session", { autoCompactThreshold: 167_000 });
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const usage: ProviderRuntimeEvent[] = [];
    const subscription = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          if (event.kind === "usage") usage.push(event);
        }),
      ),
    );
    const settle = () => new Promise((done) => setTimeout(done, 20));
    const query = f.queries[0]!;
    const request = (inputTokens: number): ClaudeDecodedMessage => ({
      kind: "assistant",
      sessionId: "sdk-session-1",
      messageId: `message-${String(inputTokens)}`,
      content: [{ kind: "text", text: "ok" }],
      usage: {
        inputTokens,
        outputTokens: 1,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
      },
    });

    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "first", attachments: [], tools: [] }),
    );
    await query.emit(request(14_000));
    await query.emit(completed("sdk-session-1"));
    await settle();
    // The point is the session's, so a later turn reports it as well, with the
    // fill that turn's own request measured, on its closing report too.
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "second", attachments: [], tools: [] }),
    );
    await query.emit(request(20_000));
    await query.emit(completed("sdk-session-1"));
    await settle();

    expect(
      usage.map((event) =>
        event.kind === "usage"
          ? [event.contextTokens, event.autoCompactThreshold, event.contextWindow]
          : [],
      ),
    ).toEqual([
      [14_000, 167_000, 200_000],
      [14_000, 167_000, 200_000],
      [20_000, 167_000, 200_000],
      [20_000, 167_000, 200_000],
    ]);
    await Effect.runPromise(Fiber.interrupt(subscription));
    await acquired.close();
  });

  it("denies callback races after a turn terminal until the next turn is accepted", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
      }),
    );
    const terminalEvent = Effect.runPromise(
      collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "first", attachments: [], tools: [] }),
    );
    await f.queries[0]!.emit(completed("sdk-session-1"));
    expect((await terminalEvent)._tag).toBe("Some");

    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const request = {
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "Edit",
      input: { file_path: `${projectRoot}/src/app.ts`, old_string: "a", new_string: "b" },
      toolUseId: "post-terminal",
      signal,
    } as const;
    await expect(open.preToolUse(request)).resolves.toMatchObject({ behavior: "deny" });
    await expect(
      open.canUseTool({
        toolName: request.toolName,
        input: request.input,
        toolUseId: request.toolUseId,
        signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    const postTerminalAnswer = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerUserInput({
          sessionId,
          requestId: "late-question",
          answer: "x".repeat(4_097),
        }),
      ),
    );
    expect(String(postTerminalAnswer)).toContain("protocol");

    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "second", attachments: [], tools: [] }),
    );
    await expect(open.preToolUse({ ...request, toolUseId: "next-turn" })).resolves.toEqual({
      behavior: "own-rules",
    });
    await acquired.close();
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
  });

  it("cancels pending callbacks and joins cleanup before connection release", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
      }),
    );
    const open = f.opens[0]!;
    const questionController = new AbortController();
    const questionInput = {
      questions: [
        {
          question: "Continue?",
          options: [{ label: "Yes" }, { label: "No" }],
          multiSelect: false,
        },
      ],
    };
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "AskUserQuestion",
      input: questionInput,
      toolUseId: "cancelled-question",
      signal: questionController.signal,
    });
    const question = open.canUseTool({
      toolName: "AskUserQuestion",
      input: questionInput,
      toolUseId: "cancelled-question",
      signal: questionController.signal,
    });
    questionController.abort();
    await expect(question).resolves.toMatchObject({ behavior: "deny" });
    const lateQuestion = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerUserInput({
          sessionId,
          requestId: "request-1",
          answer: "Yes",
        }),
      ),
    );
    expect(String(lateQuestion)).toContain("protocol");

    const cancelledApprovalController = new AbortController();
    const cancelledApprovalInput = {
      file_path: `${projectRoot}/src/cancelled.ts`,
      old_string: "a",
      new_string: "b",
    };
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "Edit",
      input: cancelledApprovalInput,
      toolUseId: "cancelled-approval",
      signal: cancelledApprovalController.signal,
    });
    const cancelledApproval = open.canUseTool({
      toolName: "Edit",
      input: cancelledApprovalInput,
      toolUseId: "cancelled-approval",
      signal: cancelledApprovalController.signal,
    });
    cancelledApprovalController.abort();
    await expect(cancelledApproval).resolves.toMatchObject({ behavior: "deny" });
    const lateCancelledApproval = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({
          sessionId,
          requestId: "request-2",
          approved: true,
        }),
      ),
    );
    expect(String(lateCancelledApproval)).toContain("protocol");

    const approvalInput = {
      file_path: `${projectRoot}/src/app.ts`,
      old_string: "a",
      new_string: "b",
    };
    const signal = new AbortController().signal;
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "Edit",
      input: approvalInput,
      toolUseId: "release-approval",
      signal,
    });
    const approval = open.canUseTool({
      toolName: "Edit",
      input: approvalInput,
      toolUseId: "release-approval",
      signal,
    });
    await acquired.close();
    await expect(approval).resolves.toMatchObject({ behavior: "deny" });
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
    const lateApproval = await Effect.runPromise(
      Effect.exit(
        acquired.connection.answerApproval({
          sessionId,
          requestId: "request-3",
          approved: true,
        }),
      ),
    );
    expect(String(lateApproval)).toContain("protocol");
  });

  it("kills a turn that ignored interrupt and ends the session as interrupted", async () => {
    const stuckHarness = harness();
    const stuckConnection = await acquire(stuckHarness.driver);
    await Effect.runPromise(
      stuckConnection.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(
      stuckConnection.connection.send({ sessionId, prompt: "hang", attachments: [], tools: [] }),
    );
    const terminalEvent = Effect.runPromise(
      collectTerminal(Stream.unwrap(stuckConnection.connection.subscribe)),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    await Effect.runPromise(stuckConnection.connection.forceStop!(sessionId));
    expect(stuckHarness.queries[0]?.forceKill).toHaveBeenCalledOnce();
    const terminalResult = await terminalEvent;
    expect(terminalResult._tag).toBe("Some");
    if (terminalResult._tag === "Some") expect(terminalResult.value.kind).toBe("interrupted");
    const again = await Effect.runPromise(
      Effect.exit(stuckConnection.connection.forceStop!(sessionId)),
    );
    expect(String(again)).toContain("protocol");
    await stuckConnection.close();
  });

  it("settles pending questions on interrupt and pending approvals on stop", async () => {
    const interruptedHarness = harness();
    const interruptedConnection = await acquire(interruptedHarness.driver);
    await Effect.runPromise(
      interruptedConnection.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
      }),
    );
    await Effect.runPromise(
      interruptedConnection.connection.send({
        sessionId,
        prompt: "interrupt pending question",
        attachments: [],
        tools: [],
      }),
    );
    const open = interruptedHarness.opens[0]!;
    const signal = new AbortController().signal;
    const questionInput = {
      questions: [
        {
          question: "Continue?",
          options: [{ label: "Yes" }, { label: "No" }],
          multiSelect: false,
        },
      ],
    };
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "AskUserQuestion",
      input: questionInput,
      toolUseId: "interrupt-question",
      signal,
    });
    const question = open.canUseTool({
      toolName: "AskUserQuestion",
      input: questionInput,
      toolUseId: "interrupt-question",
      signal,
    });
    const terminalEvent = Effect.runPromise(
      collectTerminal(Stream.unwrap(interruptedConnection.connection.subscribe)),
    );
    const interruptExit = Effect.runPromise(
      Effect.exit(interruptedConnection.connection.interrupt(sessionId)),
    );
    await vi.waitFor(() => expect(interruptedHarness.queries[0]?.interrupt).toHaveBeenCalledOnce());
    await interruptedHarness.queries[0]!.emit(interrupted("sdk-session-1"));
    expect(Exit.isSuccess(await interruptExit)).toBe(true);
    await expect(question).resolves.toMatchObject({ behavior: "deny" });
    const terminalResult = await terminalEvent;
    expect(terminalResult._tag).toBe("Some");
    if (terminalResult._tag === "Some") expect(terminalResult.value.kind).toBe("interrupted");
    const lateQuestion = await Effect.runPromise(
      Effect.exit(
        interruptedConnection.connection.answerUserInput({
          sessionId,
          requestId: "request-1",
          answer: "Yes",
        }),
      ),
    );
    expect(String(lateQuestion)).toContain("protocol");
    expect(interruptedHarness.queries[0]?.close).toHaveBeenCalledOnce();
    await interruptedConnection.close();

    const stoppedHarness = harness();
    const stoppedConnection = await acquire(stoppedHarness.driver);
    await Effect.runPromise(
      stoppedConnection.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
      }),
    );
    const stoppedOpen = stoppedHarness.opens[0]!;
    const approvalInput = {
      file_path: `${projectRoot}/src/stopped.ts`,
      old_string: "a",
      new_string: "b",
    };
    await stoppedOpen.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "Edit",
      input: approvalInput,
      toolUseId: "stopped-approval",
      signal,
    });
    const approval = stoppedOpen.canUseTool({
      toolName: "Edit",
      input: approvalInput,
      toolUseId: "stopped-approval",
      signal,
    });
    await Effect.runPromise(stoppedConnection.connection.stop(sessionId));
    await expect(approval).resolves.toMatchObject({ behavior: "deny" });
    const lateApproval = await Effect.runPromise(
      Effect.exit(
        stoppedConnection.connection.answerApproval({
          sessionId,
          requestId: "request-1",
          approved: true,
        }),
      ),
    );
    expect(String(lateApproval)).toContain("protocol");
    expect(stoppedHarness.queries[0]?.close).toHaveBeenCalledOnce();
    expect(stoppedHarness.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
    await stoppedConnection.close();
  });

  it("clears both pending callback kinds on process-stream failure", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
      }),
    );
    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "fail with pending callbacks",
        attachments: [],
        tools: [],
      }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const approvalInput = {
      file_path: `${projectRoot}/src/failed.ts`,
      old_string: "a",
      new_string: "b",
    };
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "Edit",
      input: approvalInput,
      toolUseId: "failed-approval",
      signal,
    });
    const approval = open.canUseTool({
      toolName: "Edit",
      input: approvalInput,
      toolUseId: "failed-approval",
      signal,
    });
    const questionInput = {
      questions: [
        {
          question: "Continue?",
          options: [{ label: "Yes" }, { label: "No" }],
          multiSelect: false,
        },
      ],
    };
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "AskUserQuestion",
      input: questionInput,
      toolUseId: "failed-question",
      signal,
    });
    const question = open.canUseTool({
      toolName: "AskUserQuestion",
      input: questionInput,
      toolUseId: "failed-question",
      signal,
    });
    const terminalEvent = Effect.runPromise(
      collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
    );
    await f.queries[0]!.end();
    const terminalResult = await terminalEvent;
    expect(terminalResult._tag).toBe("Some");
    if (terminalResult._tag === "Some") expect(terminalResult.value.kind).toBe("failed");
    await expect(approval).resolves.toMatchObject({ behavior: "deny" });
    await expect(question).resolves.toMatchObject({ behavior: "deny" });
    for (const exit of await Promise.all([
      Effect.runPromise(
        Effect.exit(
          acquired.connection.answerApproval({
            sessionId,
            requestId: "request-1",
            approved: true,
          }),
        ),
      ),
      Effect.runPromise(
        Effect.exit(
          acquired.connection.answerUserInput({
            sessionId,
            requestId: "request-2",
            answer: "Yes",
          }),
        ),
      ),
    ])) {
      expect(String(exit)).toContain("protocol");
    }
    await acquired.close();
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
  });
});

function collectTerminal(
  events: Stream.Stream<ProviderRuntimeEvent, ProviderFailure>,
  id = sessionId,
) {
  return Stream.runHead(
    events.pipe(
      Stream.filter(
        (event) =>
          event.sessionId === id &&
          ["completed", "failed", "interrupted", "waiting"].includes(event.kind),
      ),
    ),
  );
}

describe("Claude artifact delivery", () => {
  const telemetryGuard = "DISABLE_TELEMETRY";
  const keptGuards = Object.fromEntries(
    Object.entries(REQUIRED_GUARDS).filter(([name]) => name !== telemetryGuard),
  );

  /** A harness whose launches carry the real isolated environment and guards. */
  function guardedHarness(
    authentication: ClaudeAuthentication,
    artifactDelivery: () => boolean,
    hostEnvironment: NodeJS.ProcessEnv = { PATH: "/usr/bin", HOME: "/Users/someone" },
    ownMemory?: () => boolean,
  ) {
    return harness(authentication, "current-session", {
      artifactDelivery,
      ...(ownMemory === undefined ? {} : { ownMemory }),
      configDirectory: "/Users/someone/.claude-accounts/personal",
      makeEnvironmentScope: (selected, options) =>
        Effect.succeed({
          environment: sanitizeClaudeEnvironment(selected, hostEnvironment, {
            ...(options?.apiKey === undefined ? {} : { apiKey: options.apiKey }),
            configDirectory: "/Users/someone/.claude-accounts/personal",
          }),
        }),
    });
  }

  async function launch(
    f: ReturnType<typeof harness>,
    mode: ThreadRoute,
    executionPolicy: "plan" | "approval-gated" | "full-access",
    nativeArtifacts: boolean,
  ) {
    const acquired = await acquire(f.driver, mode);
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy,
          ...(nativeArtifacts ? { nativeArtifacts: true } : {}),
        }),
      );
      const opened = f.opens.at(-1);
      return { tools: opened?.tools ?? [], environment: opened?.authEnvironment ?? {} };
    } finally {
      await acquired.close();
    }
  }

  function expectEveryGuard(environment: NodeJS.ProcessEnv) {
    expect(environment).toMatchObject(REQUIRED_GUARDS);
    expect(environment).not.toHaveProperty("CLAUDE_CODE_ARTIFACT");
  }

  it("offers the Artifact tool and lifts only the telemetry guard for a thread that chose it, on an account that enabled it", async () => {
    const on = guardedHarness("subscription", () => true);
    for (const mode of ["work", "code"] as const) {
      const chosen = await launch(on, mode, "approval-gated", true);
      expect(chosen.tools).toContain("Artifact");
      expect(chosen.environment).not.toHaveProperty(telemetryGuard);
      expect(chosen.environment).toMatchObject({ ...keptGuards, CLAUDE_CODE_ARTIFACT: "1" });
    }
    expect(
      on.driver.nativeArtifactTool?.({ mode: "work", executionPolicy: "approval-gated" }),
    ).toBe("Artifact");

    // Another thread of the same account that did not choose it keeps Canvas
    // and every guard.
    const other = await launch(on, "work", "approval-gated", false);
    expect(other.tools).not.toContain("Artifact");
    expectEveryGuard(other.environment);
  });

  it("lifts only the auto-memory guard on an account whose person turned its memory on, in Plan and Chat too", async () => {
    const memoryGuard = "CLAUDE_CODE_DISABLE_AUTO_MEMORY";
    const everyOtherGuard = Object.fromEntries(
      Object.entries(REQUIRED_GUARDS).filter(([name]) => name !== memoryGuard),
    );
    let on = true;
    const f = guardedHarness(
      "subscription",
      () => false,
      undefined,
      () => on,
    );
    // Plan and Chat load the memory read-only: Plan holds no write tool and
    // its sandbox binds the account folder read-only, and Chat's gate refuses
    // a write into the memory folder.
    for (const [mode, policy] of [
      ["work", "approval-gated"],
      ["code", "full-access"],
      ["code", "plan"],
      ["chat", "approval-gated"],
    ] as const) {
      const launched = await launch(f, mode, policy, false);
      expect(launched.environment, `${mode} ${policy}`).not.toHaveProperty(memoryGuard);
      expect(launched.environment).toMatchObject(everyOtherGuard);
    }
    // The next launch after the person turns it off is guarded again, and
    // Full access alone never lifts it.
    on = false;
    expectEveryGuard((await launch(f, "code", "full-access", false)).environment);
  });

  it("keeps every guard for a turn the tool is not offered to", async () => {
    const cases: ReadonlyArray<{
      readonly why: string;
      readonly f: ReturnType<typeof harness>;
      readonly mode: ThreadRoute;
      readonly policy: "plan" | "approval-gated";
    }> = [
      {
        why: "setting off",
        f: guardedHarness("subscription", () => false),
        mode: "code",
        policy: "approval-gated",
      },
      {
        why: "API key",
        f: guardedHarness("api-key", () => true),
        mode: "code",
        policy: "approval-gated",
      },
      { why: "Plan", f: guardedHarness("subscription", () => true), mode: "code", policy: "plan" },
      { why: "Chat", f: guardedHarness("subscription", () => true), mode: "chat", policy: "plan" },
      {
        why: "host umbrella",
        f: guardedHarness("subscription", () => true, {
          PATH: "/usr/bin",
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        }),
        mode: "work",
        policy: "approval-gated",
      },
    ];
    for (const { why, f, mode, policy } of cases) {
      const launched = await launch(f, mode, policy, true);
      expect(launched.tools, why).not.toContain("Artifact");
      expectEveryGuard(launched.environment);
      if (why === "host umbrella") {
        expect(launched.environment.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe("1");
      }
    }
    const apiKey = guardedHarness("api-key", () => true);
    expect(
      apiKey.driver.nativeArtifactTool?.({ mode: "code", executionPolicy: "approval-gated" }),
    ).toBeUndefined();
    const plan = guardedHarness("subscription", () => true);
    expect(
      plan.driver.nativeArtifactTool?.({ mode: "code", executionPolicy: "plan" }),
    ).toBeUndefined();
    expect(
      plan.driver.nativeArtifactTool?.({ mode: "chat", executionPolicy: "plan" }),
    ).toBeUndefined();
  });

  it("launches the next turn with every guard once the person turns the setting or the thread's choice off", async () => {
    let enabled = true;
    const f = guardedHarness("subscription", () => enabled);
    const first = await launch(f, "code", "approval-gated", true);
    expect(first.environment).not.toHaveProperty(telemetryGuard);

    enabled = false;
    const afterSetting = await launch(f, "code", "approval-gated", true);
    expect(afterSetting.tools).not.toContain("Artifact");
    expectEveryGuard(afterSetting.environment);

    enabled = true;
    const afterChoice = await launch(f, "code", "approval-gated", false);
    expect(afterChoice.tools).not.toContain("Artifact");
    expectEveryGuard(afterChoice.environment);
  });

  it.each(["hooks", "toolServers", "projectCode"] as const)(
    "withholds unconfined native %s startup while retaining the baseline Strict runtime",
    async (feature) => {
      const f = harness();
      const acquired = await acquire(f.driver, "code");
      try {
        const result = await Effect.runPromise(
          Effect.result(
            acquired.connection.start({
              sessionId,
              modelId,
              executionPolicy: "full-access",
              strict: true,
              nativeSetup: {
                subagents: false,
                webTools: false,
                skills: false,
                toolServers: false,
                hooks: false,
                projectCode: false,
                [feature]: true,
              },
            }),
          ),
        );
        expect(result._tag).toBe("Success");
        expect(f.opens).toHaveLength(1);
        expect(f.opens[0]?.nativeSetup).toMatchObject({
          hooks: false,
          toolServers: false,
          projectCode: false,
        });
      } finally {
        await acquired.close();
      }
    },
  );

  it("refuses a required protected path under a native command-read grant even before the file exists, leaving native Strict-off execution available", async () => {
    const previous = currentProtectedFilesChoice();
    applyProtectedFilesChoice({
      ...previous,
      added: [...previous.added, `${projectRoot}/private-token`],
    });
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    try {
      const protectedRun = await Effect.runPromise(
        Effect.result(
          acquired.connection.start({
            sessionId,
            modelId,
            executionPolicy: "full-access",
            strict: true,
          }),
        ),
      );
      expect(protectedRun).toMatchObject({
        _tag: "Failure",
        failure: {
          category: "unsupported",
          message: expect.stringContaining("protected-file rule"),
        },
      });
      expect(f.opens).toHaveLength(0);
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "full-access",
          strict: false,
        }),
      );
      expect(f.opens).toHaveLength(1);
    } finally {
      applyProtectedFilesChoice(previous);
      await acquired.close();
    }
  });

  it("denies parent-process code and unreviewed native effects at Strict Full access while retaining confined commands", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "full-access",
          strict: true,
          nativeSetup: {
            subagents: true,
            webTools: true,
            skills: true,
            hooks: true,
            toolServers: true,
            projectCode: true,
          },
        }),
      );
      const open = f.opens[0];
      if (open === undefined) throw new Error("Expected a Strict query");
      expect(open.withheldTools).toBeUndefined();
      expect(open.tools).toEqual(
        expect.arrayContaining(["Bash", "Edit", "Read", "Agent", "Skill", "TaskOutput"]),
      );
      for (const toolName of ["REPL", "Workflow", "EnterWorktree", "FutureNativeExecutor"]) {
        expect(open.tools).not.toContain(toolName);
        await expect(
          open.preToolUse({
            sessionId: "sdk-session-1",
            projectRoot,
            toolName,
            input: { code: "process.exit()" },
            toolUseId: `strict-${toolName}`,
            signal: new AbortController().signal,
          }),
        ).resolves.toMatchObject({ behavior: "deny" });
      }
    } finally {
      await acquired.close();
    }
  });

  it("offers Claude's own subagents, web tools, and skills only to a session that carries the person's setup, keeping every channel guard", async () => {
    const ownSetup = {
      subagents: true,
      webTools: true,
      skills: true,
      toolServers: true,
      hooks: true,
      projectCode: false,
    } as const;
    const f = guardedHarness("subscription", () => false);
    const acquired = await acquire(f.driver, "code");
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          nativeSetup: ownSetup,
        }),
      );
      const open = f.opens.at(-1)!;
      expect(open.tools).toEqual(
        expect.arrayContaining(["Agent", "WebSearch", "WebFetch", "Skill"]),
      );
      // The account's own MCP servers start in an untrusted Project too.
      expect(open.nativeSetup).toEqual(ownSetup);
      // Only the guard that kept Claude Code's own subagents off goes.
      expect(open.authEnvironment).not.toHaveProperty("CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS");
      const { CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: _subagentsOff, ...channelGuards } =
        REQUIRED_GUARDS;
      expect(open.authEnvironment).toMatchObject(channelGuards);

      const signal = new AbortController().signal;
      const ask = (toolName: string, input: Record<string, unknown>, toolUseId: string) =>
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName,
          input,
          toolUseId,
          signal,
        });
      // Starting a subagent and reading a skill act inside the session.
      await expect(
        ask("Agent", { description: "Look", prompt: "Look" }, "agent-1"),
      ).resolves.toEqual({ behavior: "allow" });
      await expect(ask("Skill", { skill: "pdf" }, "skill-1")).resolves.toEqual({
        behavior: "allow",
      });
      // A workflow rides the same switch, but its script runs as JavaScript
      // in the runtime process, so starting one keeps Octant's own ask below
      // Full access, whatever the person's own rules allow.
      expect(open.withheldTools).not.toContain("Workflow");
      await expect(ask("Workflow", { script: "export const meta = {}" }, "wf-1")).resolves.toEqual({
        behavior: "ask",
      });
      // A web read asks at Guarded, as Claude Code itself does.
      await expect(ask("WebFetch", { url: "https://example.invalid" }, "fetch-1")).resolves.toEqual(
        {
          behavior: "own-rules",
        },
      );
      // The account's own MCP server's tool is left to the person's own rules
      // at Guarded, which ask unless they allow it.
      await expect(ask("mcp__linear__search", { query: "x" }, "mcp-1")).resolves.toEqual({
        behavior: "own-rules",
      });
    } finally {
      await acquired.close();
    }

    const off = await launch(f, "code", "approval-gated", false);
    for (const tool of ["Agent", "WebSearch", "WebFetch", "Skill"]) {
      expect(off.tools).not.toContain(tool);
    }
    expectEveryGuard(off.environment);
  });

  it("leaves Claude's own web search and fetch out and refuses them when the setup has web tools off", async () => {
    const f = guardedHarness("subscription", () => false);
    const acquired = await acquire(f.driver, "code");
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "full-access",
          nativeSetup: {
            subagents: true,
            webTools: false,
            skills: true,
            toolServers: false,
            hooks: true,
            projectCode: false,
          },
        }),
      );
      const open = f.opens.at(-1)!;
      expect(open.tools).toEqual(expect.arrayContaining(["Agent", "Skill"]));
      expect(open.tools).not.toContain("WebSearch");
      expect(open.tools).not.toContain("WebFetch");
      for (const toolName of ["WebSearch", "WebFetch"]) {
        await expect(
          open.preToolUse({
            sessionId: "sdk-session-1",
            projectRoot,
            toolName,
            input: { query: "x", url: "https://example.invalid" },
            toolUseId: `web-${toolName}`,
            signal: new AbortController().signal,
          }),
        ).resolves.toMatchObject({ behavior: "deny" });
      }
    } finally {
      await acquired.close();
    }
  });

  it("runs a web read without asking at Full access and asks before a trusted Project's MCP tool below it", async () => {
    for (const executionPolicy of ["full-access", "approval-gated"] as const) {
      // A fresh account per posture, so each session is the first the runtime names.
      const f = guardedHarness("subscription", () => false);
      const acquired = await acquire(f.driver, "code");
      try {
        await Effect.runPromise(
          acquired.connection.start({
            sessionId,
            modelId,
            executionPolicy,
            nativeSetup: {
              subagents: true,
              webTools: true,
              skills: true,
              toolServers: true,
              hooks: true,
              projectCode: true,
            },
          }),
        );
        const open = f.opens.at(-1)!;
        const signal = new AbortController().signal;
        const answer = (toolName: string, toolUseId: string) =>
          open.preToolUse({
            sessionId: "sdk-session-1",
            projectRoot,
            toolName,
            input: { query: "x" },
            toolUseId,
            signal,
          });
        const expected = executionPolicy === "full-access" ? "allow" : "own-rules";
        await expect(answer("WebSearch", `search-${executionPolicy}`)).resolves.toEqual({
          behavior: expected,
        });
        await expect(answer("mcp__linear__search", `mcp-${executionPolicy}`)).resolves.toEqual({
          behavior: expected,
        });
      } finally {
        await acquired.close();
      }
    }
  });

  it("asks in Plan about a call to an account MCP server the person marked and refuses one they did not", async () => {
    const f = harness("subscription", "current-session", {
      planMcpServers: () => ["docs-search"],
    });
    const acquired = await acquire(f.driver, "code");
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "plan",
          nativeSetup: {
            subagents: true,
            webTools: true,
            skills: true,
            toolServers: false,
            hooks: false,
            projectCode: false,
          },
        }),
      );
      const open = f.opens.at(-1)!;
      expect(open.planMcpServers).toEqual(["docs-search"]);
      const signal = new AbortController().signal;
      const answer = (toolName: string, toolUseId: string) =>
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName,
          input: { query: "x" },
          toolUseId,
          signal,
        });
      await expect(answer("mcp__docs-search__query", "mcp-marked")).resolves.toEqual({
        behavior: "ask",
      });
      await expect(answer("mcp__linear__search", "mcp-unmarked")).resolves.toEqual({
        behavior: "deny",
        message: CLAUDE_PLAN_MCP_SERVER_REFUSAL,
      });
    } finally {
      await acquired.close();
    }
  });

  it("reads the thread's attached files unasked in Plan and refuses every write into them", async () => {
    const attachmentsFolder = "/tmp/octant-data/code-threads/thread-1";
    const file = `${attachmentsFolder}/40000000-0000-4000-8000-000000000031/report.pdf`;
    for (const executionPolicy of ["plan", "approval-gated"] as const) {
      const f = harness("subscription", "current-session");
      const scope = await Effect.runPromise(Scope.make());
      const connection = await Effect.runPromise(
        f.driver
          .acquire({ instanceId, projectRoot, mode: "code", attachmentsFolder })
          .pipe(Effect.provideService(Scope.Scope, scope)),
      );
      try {
        await Effect.runPromise(connection.start({ sessionId, modelId, executionPolicy }));
        const open = f.opens.at(-1)!;
        expect(open.attachmentsFolder).toBe(attachmentsFolder);
        const signal = new AbortController().signal;
        const call = (toolName: string, input: Record<string, unknown>, toolUseId: string) =>
          open.preToolUse({
            sessionId: "sdk-session-1",
            projectRoot,
            toolName,
            input,
            toolUseId,
            signal,
          });
        await expect(call("Read", { file_path: file }, `read-${executionPolicy}`)).resolves.toEqual(
          { behavior: "allow" },
        );
        // Plan holds no write tool; Guarded holds one and still may not
        // change an attached file.
        await expect(
          call("Write", { file_path: file, content: "changed" }, `write-${executionPolicy}`),
        ).resolves.toMatchObject(
          executionPolicy === "plan"
            ? { behavior: "deny" }
            : { behavior: "deny", message: CLAUDE_ATTACHMENTS_READ_ONLY },
        );
      } finally {
        await Effect.runPromise(Scope.close(scope, Exit.void));
      }
    }
    // Below Full access the command sandbox reads the folder and never writes it.
    const sandbox = claudeSandboxSettings(
      "approval-gated",
      projectRoot,
      [],
      undefined,
      false,
      false,
      undefined,
      [attachmentsFolder],
    );
    expect(sandbox?.filesystem.allowRead).toContain(attachmentsFolder);
    expect(sandbox?.filesystem.allowWrite).not.toContain(attachmentsFolder);
  });

  it("refuses an Artifact call in Plan without raising an approval, because publishing leaves the computer", async () => {
    const f = harness("subscription", "current-session", { artifactDelivery: () => true });
    const acquired = await acquire(f.driver, "code");
    const approvals: ProviderRuntimeEvent[] = [];
    const subscription = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          if (event.kind === "approval-request") approvals.push(event);
        }),
      ),
    );
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "plan",
          nativeArtifacts: true,
        }),
      );
      const open = f.opens[0]!;
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Artifact",
          input: { file_path: `${projectRoot}/report.html`, favicon: "📊" },
          toolUseId: "plan-artifact",
          signal: new AbortController().signal,
        }),
      ).resolves.toMatchObject({ behavior: "deny" });
      expect(approvals).toEqual([]);
    } finally {
      await Effect.runPromise(Fiber.interrupt(subscription));
      await acquired.close();
    }
  });

  it("asks before publishing a Project file, and refuses once the person turns the switch off mid-session", async () => {
    let on = true;
    const f = harness("subscription", "current-session", { artifactDelivery: () => on });
    const acquired = await acquire(f.driver, "work");
    const approval = Effect.runPromise(
      Stream.runHead(
        Stream.unwrap(acquired.connection.subscribe).pipe(
          Stream.filter((event) => event.kind === "approval-request"),
        ),
      ),
    );
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          nativeArtifacts: true,
        }),
      );
      const open = f.opens[0]!;
      const signal = new AbortController().signal;
      const input = { file_path: `${projectRoot}/report.html`, favicon: "📊" };
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Artifact",
          input,
          toolUseId: "publish-1",
          signal,
        }),
      ).resolves.toEqual({ behavior: "ask" });
      const decision = open.canUseTool({
        toolName: "Artifact",
        input,
        toolUseId: "publish-1",
        signal,
      });
      const raised = await approval;
      expect(raised._tag === "Some" ? raised.value : undefined).toMatchObject({
        kind: "approval-request",
        description: expect.stringContaining("claude.ai"),
      });
      await Effect.runPromise(
        acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: true }),
      );
      await expect(decision).resolves.toEqual({ behavior: "allow" });

      // The same call again republishes the file as it is now, so the earlier
      // answer does not cover it, even with session approvals remembered.
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Artifact",
          input,
          toolUseId: "publish-again",
          signal,
        }),
      ).resolves.toEqual({ behavior: "ask" });
      const again = open.canUseTool({
        toolName: "Artifact",
        input,
        toolUseId: "publish-again",
        signal,
      });
      await Effect.runPromise(
        acquired.connection.answerApproval({ sessionId, requestId: "request-2", approved: false }),
      );
      await expect(again).resolves.toMatchObject({ behavior: "deny" });

      on = false;
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Artifact",
          input,
          toolUseId: "publish-2",
          signal,
        }),
      ).resolves.toMatchObject({
        behavior: "deny",
        message: "Claude artifacts are turned off in Settings.",
      });
    } finally {
      await acquired.close();
    }
  });

  it("refuses a publish approved after Claude artifacts were turned off while it waited", async () => {
    // The person's answer can come long after the gate first read the
    // setting and the path; both are read again before the runtime publishes.
    let on = true;
    const f = harness("subscription", "current-session", { artifactDelivery: () => on });
    const acquired = await acquire(f.driver, "work");
    const approval = Effect.runPromise(
      Stream.runHead(
        Stream.unwrap(acquired.connection.subscribe).pipe(
          Stream.filter((event) => event.kind === "approval-request"),
        ),
      ),
    );
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          nativeArtifacts: true,
        }),
      );
      const open = f.opens[0]!;
      const signal = new AbortController().signal;
      const input = { file_path: `${projectRoot}/report.html` };
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Artifact",
          input,
          toolUseId: "publish-late",
          signal,
        }),
      ).resolves.toEqual({ behavior: "ask" });
      const decision = open.canUseTool({
        toolName: "Artifact",
        input,
        toolUseId: "publish-late",
        signal,
      });
      await approval;
      on = false;
      await Effect.runPromise(
        acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: true }),
      );
      await expect(decision).resolves.toEqual({
        behavior: "deny",
        message: "Claude artifacts are turned off in Settings.",
      });
    } finally {
      await acquired.close();
    }
  });

  it("publishes only a Project file without asking in Full access, and never lists the account's artifacts", async () => {
    const f = harness("subscription", "current-session", { artifactDelivery: () => true });
    const acquired = await acquire(f.driver, "code");
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "full-access",
          nativeArtifacts: true,
        }),
      );
      const open = f.opens[0]!;
      const call = (toolUseId: string, input: Record<string, unknown>) =>
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Artifact",
          input,
          toolUseId,
          signal: new AbortController().signal,
        });
      await expect(
        call("outside", { file_path: "/Users/someone/.ssh/id_ed25519" }),
      ).resolves.toMatchObject({ behavior: "deny" });
      await expect(call("listing", { action: "list" })).resolves.toMatchObject({
        behavior: "deny",
      });
      await expect(
        call("keychain", { file_path: `${projectRoot}/../..${claudeLoginKeychainPath()}` }),
      ).resolves.toMatchObject({ behavior: "deny" });
      // Full access asks nobody, so a publish inside the Project goes through.
      await expect(call("inside", { file_path: `${projectRoot}/report.html` })).resolves.toEqual({
        behavior: "allow",
      });
    } finally {
      await acquired.close();
    }
  });

  it("keeps the approved file as the page's snapshot, and only an HTML or Markdown file", async () => {
    await mkdir(projectRoot, { recursive: true });
    const page = `${projectRoot}/snapshot-report.html`;
    const binary = `${projectRoot}/snapshot-chart.png`;
    await writeFile(page, "<h1>Quarterly report</h1>");
    await writeFile(binary, "not a page");
    const f = harness("subscription", "current-session", { artifactDelivery: () => true });
    const acquired = await acquire(f.driver, "work");
    const published: ProviderRuntimeEvent[] = [];
    const approvals: ProviderRuntimeEvent[] = [];
    const subscription = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          if (event.kind === "tool-success") published.push(event);
          if (event.kind === "approval-request") approvals.push(event);
        }),
      ),
    );
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          nativeArtifacts: true,
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "Publish it", attachments: [], tools: [] }),
      );
      const open = f.opens[0]!;
      const query = f.queries[0]!;
      const publish = async (toolUseId: string, filePath: string) => {
        await query.emit({
          kind: "stream-event",
          sessionId: "sdk-session-1",
          event: {
            kind: "content-start",
            index: 0,
            content: {
              kind: "tool-use",
              toolUseId,
              toolName: "Artifact",
              input: { file_path: filePath },
            },
          },
        });
        const signal = new AbortController().signal;
        const input = { file_path: filePath };
        await open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Artifact",
          input,
          toolUseId,
          signal,
        });
        const decision = open.canUseTool({ toolName: "Artifact", input, toolUseId, signal });
        await vi.waitFor(() => expect(approvals.length).toBeGreaterThan(0));
        const raised = approvals.shift();
        if (raised?.kind !== "approval-request") throw new Error("Expected a publish approval");
        await Effect.runPromise(
          acquired.connection.answerApproval({
            sessionId,
            requestId: raised.requestId,
            approved: true,
          }),
        );
        await expect(decision).resolves.toEqual({ behavior: "allow" });
        await query.emit({
          kind: "tool-results",
          sessionId: "sdk-session-1",
          results: [
            {
              toolUseId,
              isError: false,
              publishedPage: { url: `https://claude.ai/artifact/${toolUseId}`, title: "Report" },
            },
          ],
        });
      };
      await publish("publish-page", page);
      await vi.waitFor(() => expect(published).toHaveLength(1));
      expect(published[0]).toMatchObject({
        published: {
          url: "https://claude.ai/artifact/publish-page",
          snapshot: { format: "html", content: "<h1>Quarterly report</h1>" },
        },
      });

      await publish("publish-binary", binary);
      await vi.waitFor(() => expect(published).toHaveLength(2));
      const linkOnly = published[1];
      expect(linkOnly?.kind === "tool-success" ? linkOnly.published : undefined).toEqual({
        url: "https://claude.ai/artifact/publish-binary",
        title: "Report",
        account: String(instanceId),
      });
    } finally {
      await Effect.runPromise(Fiber.interrupt(subscription));
      await acquired.close();
      await rm(page, { force: true });
      await rm(binary, { force: true });
    }
  });

  it("reports artifacts available only where the account enabled them, on a claude.ai sign-in, and says why not", async () => {
    const probe = async (f: ReturnType<typeof harness>) =>
      (await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })))).capabilities
        .nativeArtifacts;
    expect(await probe(guardedHarness("subscription", () => true))).toEqual({
      chat: "unsupported",
      work: "supported",
      code: "supported",
    });
    expect(await probe(guardedHarness("subscription", () => false))).toEqual({
      chat: "unsupported",
      work: "unsupported",
      code: "unsupported",
      unsupportedReason: "turned-off",
    });
    expect(await probe(guardedHarness("api-key", () => true))).toMatchObject({
      work: "unsupported",
      code: "unsupported",
      unsupportedReason: "no-publishing-account",
    });
    const umbrella = guardedHarness("subscription", () => true, {
      PATH: "/usr/bin",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    });
    expect(await probe(umbrella)).toMatchObject({
      work: "unsupported",
      code: "unsupported",
      unsupportedReason: "host-traffic-disabled",
    });
    expect(
      umbrella.driver.nativeArtifactTool?.({ mode: "work", executionPolicy: "approval-gated" }),
    ).toBeUndefined();
  });
});

describe("Claude driver probe", () => {
  it("rejects the wrong instance without probing any authentication source", async () => {
    const f = harness();
    const exit = await Effect.runPromise(
      Effect.scoped(Effect.exit(f.driver.probe({ instanceId: otherInstanceId }))),
    );
    expect(String(exit)).toContain("invalid-configuration");
    expect(f.process.probeVersion).not.toHaveBeenCalled();
    expect(f.process.probeSubscription).not.toHaveBeenCalled();
    expect(f.credentialResolver.has).not.toHaveBeenCalled();
    expect(f.credentialResolver.resolve).not.toHaveBeenCalled();
  });

  it("preserves sanitized missing-binary and malformed-version probe failures", async () => {
    for (const providerFailure of [
      { category: "unavailable" as const, message: "Claude binary is unavailable." },
      { category: "protocol" as const, message: "Claude version is malformed." },
    ]) {
      const f = harness();
      vi.mocked(f.process.probeVersion).mockReturnValue(Effect.fail(providerFailure));
      const exit = await Effect.runPromise(
        Effect.scoped(Effect.exit(f.driver.probe({ instanceId }))),
      );
      expect(String(exit)).toContain(providerFailure.category);
      expect(f.process.probeSubscription).not.toHaveBeenCalled();
      expect(f.opens).toHaveLength(0);
    }
  });

  it("sends an attached image to Claude as an image block, and refuses an image type Claude does not take", async () => {
    const f = harness("subscription");
    await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const png = {
      attachmentId: "attachment-1",
      displayName: "screen.png",
      mediaType: "image/png",
      bytes: new Uint8Array([137, 80, 78, 71]),
    } as const;
    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "what is this?",
        attachments: [png] as never,
        tools: [],
      }),
    );
    expect(f.queries.at(-1)?.send).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "what is this?",
        images: [
          { mediaType: "image/png", data: Buffer.from([137, 80, 78, 71]).toString("base64") },
        ],
      }),
    );
    const refused = await Effect.runPromise(
      Effect.flip(
        acquired.connection.send({
          sessionId,
          prompt: "and this?",
          attachments: [{ ...png, mediaType: "image/heic" }] as never,
          tools: [],
        }),
      ),
    );
    expect(refused).toMatchObject({ category: "unsupported" });
    await acquired.close();
  });

  it("uses only provider-native auth for subscription and releases the probe query scope", async () => {
    const f = harness("subscription");
    const result = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    expect(f.process.probeSubscription).toHaveBeenCalledOnce();
    expect(f.credentialResolver.has).not.toHaveBeenCalled();
    expect(f.credentialResolver.resolve).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      readiness: "ready",
      processState: "stopped",
      detectedVersion: "2.1.211",
      models: [
        {
          id: modelId,
          source: "discovered",
          verification: "verified",
          reasoning: "supported",
          options: [{ id: "effort", kind: "selection", values: ["low", "high"] }],
        },
      ],
      capabilities: {
        streaming: "supported",
        nativeChildAgents: "unsupported",
        harnessAutoReview: "supported",
        // Every model Claude Code offers takes images.
        nativeAttachments: "supported",
        nativeWebResearch: "unsupported",
        appManagedTools: "supported",
        citations: "unsupported",
      },
      observedAt,
      lastSuccessfulProbeAt: observedAt,
    });
    expect(result.models[0]).not.toHaveProperty("contextLimit");
    expect(f.queries[0]?.supportedModels).toHaveBeenCalledOnce();
    expect(f.queries[0]?.accountInfo).toHaveBeenCalledOnce();
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
    expect(f.releasedEnvironments).toHaveLength(2);
  });

  it("probes from a private empty folder, not the server's working directory", async () => {
    // The probe binds whatever root it is given as a confined Plan launch. The
    // working directory is not a project, and from `/` the builder refuses it.
    const f = harness("subscription");
    const inner = harness("subscription");
    let existedWhileOpen = false;
    let entriesWhileOpen: ReadonlyArray<string> = ["not read"];
    f.setOpenQuery((input) => {
      existedWhileOpen = existsSync(input.projectRoot);
      entriesWhileOpen = readdirSync(input.projectRoot);
      return inner.sdk.openQuery(input);
    });

    await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));

    const root = inner.opens[0]?.projectRoot ?? "";
    expect(root).not.toBe(resolve(process.cwd()));
    expect(isAbsolute(root)).toBe(true);
    expect(basename(root)).toMatch(/^octant-claude-probe-/);
    expect(existedWhileOpen).toBe(true);
    expect(entriesWhileOpen).toEqual([]);
    // Released with the probe, after the query that bound it.
    expect(existsSync(root)).toBe(false);
  });

  it("names models by the versioned clause the runtime keeps in the description", async () => {
    const f = harness("subscription", "current-session", {
      models: [
        {
          id: "default",
          resolvedId: "claude-sonnet-5",
          displayName: "Default (recommended)",
          description: "Sonnet 5 · Efficient for routine tasks",
          supportsEffort: true,
          supportedEffortLevels: ["low", "high"],
        },
        {
          id: "default-current",
          resolvedId: "claude-opus-5-5",
          displayName: "Default (recommended)",
          description: "Use the default model (currently Opus 5.5) · Most capable",
          supportsEffort: true,
          supportedEffortLevels: ["low", "high"],
        },
        {
          id: "sonnet",
          resolvedId: "claude-sonnet-5",
          displayName: "Sonnet",
          description: "Sonnet 5 · Efficient for routine tasks",
          supportsEffort: true,
          supportedEffortLevels: ["low", "high"],
        },
        {
          id: "claude-fable-5-1[1m]",
          resolvedId: "claude-fable-5-1",
          displayName: "Fable",
          description: "Fable 5.1 · Most capable for your hardest and longest-running tasks",
          supportsEffort: true,
          supportedEffortLevels: ["low", "high"],
        },
        {
          id: "haiku",
          resolvedId: "claude-haiku-4-5",
          displayName: "Haiku",
          description: "",
          supportsEffort: false,
          supportedEffortLevels: [],
        },
      ],
    });

    const result = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));

    expect(result.models.map((model) => [String(model.id), model.displayName])).toEqual([
      ["default", "Default (Sonnet 5)"],
      ["default-current", "Default (Opus 5.5)"],
      ["sonnet", "Sonnet 5"],
      ["claude-fable-5-1[1m]", "Fable 5.1"],
      ["haiku", "Haiku"],
    ]);
  });

  it("opens the probe query with only the strict Plan tool allowlist", async () => {
    const f = harness("subscription");

    await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));

    expect(f.opens[0]).toMatchObject({
      executionPolicy: "plan",
      tools: ["Read", "Glob", "Grep"],
    });
  });

  it("reports an unauthenticated subscription without resolving or opening an API-key path", async () => {
    const f = harness("subscription");
    vi.mocked(f.process.probeSubscription).mockReturnValue(
      Effect.succeed("unauthenticated" as const),
    );
    const result = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    expect(result).toMatchObject({
      readiness: "unauthenticated",
      processState: "stopped",
      detectedVersion: "2.1.211",
      models: [],
    });
    expect(result).not.toHaveProperty("credentialStatus");
    expect(f.credentialResolver.has).not.toHaveBeenCalled();
    expect(f.credentialResolver.resolve).not.toHaveBeenCalled();
    expect(f.opens).toHaveLength(0);
  });

  it("uses only the broker key for API-key auth and clears it when the probe scope releases", async () => {
    const f = harness("api-key");
    const result = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    expect(f.process.probeSubscription).not.toHaveBeenCalled();
    expect(f.credentialResolver.has).toHaveBeenCalledOnce();
    expect(f.credentialResolver.resolve).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ readiness: "ready", credentialStatus: "stored" });
    expect(f.opens[0]?.authEnvironment.ANTHROPIC_API_KEY).toBe("api-key-secret-sentinel");
    expect(f.releasedEnvironments[0]?.ANTHROPIC_API_KEY).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain("api-key-secret-sentinel");
  });

  it("reports a missing selected API key without probing subscription or opening the SDK", async () => {
    const f = harness("api-key");
    vi.mocked(f.credentialResolver.has).mockResolvedValue(false);
    const result = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    expect(result).toMatchObject({
      readiness: "unauthenticated",
      credentialStatus: "missing",
      models: [],
    });
    expect(f.credentialResolver.resolve).not.toHaveBeenCalled();
    expect(f.process.probeSubscription).not.toHaveBeenCalled();
    expect(f.opens).toHaveLength(0);
  });

  it("publishes an unavailable credential observation without reflecting broker failures", async () => {
    const broker = harness("api-key");
    vi.mocked(broker.credentialResolver.has).mockRejectedValue(new Error("private broker token"));
    const observation = await Effect.runPromise(Effect.scoped(broker.driver.probe({ instanceId })));
    expect(observation).toMatchObject({
      readiness: "unavailable",
      processState: "stopped",
      detectedVersion: "2.1.211",
      credentialStatus: "unavailable",
      models: [],
      message: "Claude credential broker is unavailable. Restart Octant and try again.",
    });
    expect(JSON.stringify(observation)).not.toContain("private broker token");
    expect(broker.credentialResolver.resolve).not.toHaveBeenCalled();
    expect(broker.process.probeSubscription).not.toHaveBeenCalled();
    expect(broker.opens).toHaveLength(0);
    expect(broker.releasedEnvironments).toHaveLength(0);

    const resolveFailure = harness("api-key");
    vi.mocked(resolveFailure.credentialResolver.resolve).mockRejectedValue(
      new Error("private resolved secret detail"),
    );
    const resolveObservation = await Effect.runPromise(
      Effect.scoped(resolveFailure.driver.probe({ instanceId })),
    );
    expect(resolveObservation).toMatchObject({
      readiness: "unavailable",
      detectedVersion: "2.1.211",
      credentialStatus: "unavailable",
      models: [],
    });
    expect(JSON.stringify(resolveObservation)).not.toContain("private resolved secret detail");
    expect(resolveFailure.opens).toHaveLength(0);
    expect(resolveFailure.releasedEnvironments).toHaveLength(0);
  });

  it("sanitizes SDK initialization failures", async () => {
    const sdk = harness("subscription");
    sdk.setOpenQuery(() =>
      Effect.fail({ category: "protocol", message: "private managed policy detail" }),
    );
    const observation = await Effect.runPromise(Effect.scoped(sdk.driver.probe({ instanceId })));
    expect(observation).toMatchObject({
      readiness: "incompatible",
      models: [],
      message: "Claude runtime policy is incompatible with Octant.",
    });
    expect(JSON.stringify(observation)).not.toContain("private managed policy detail");
  });

  it("reports an unmanaged SDK command surface as incompatible and closes the probe query", async () => {
    const f = harness("subscription");
    f.setOpenQuery((input) => {
      const query = new FakeQuery("command-probe", undefined, input.model);
      f.queries.push(query);
      return Effect.acquireRelease(Effect.succeed(query), (value) => value.close()).pipe(
        Effect.flatMap(() =>
          Effect.fail({
            category: "protocol" as const,
            message: "Claude initialized an unexpected runtime surface.",
          }),
        ),
      );
    });

    const observation = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));

    expect(observation).toMatchObject({
      readiness: "incompatible",
      models: [],
      message: "Claude initialized an unexpected runtime surface.",
    });
    expect(JSON.stringify(observation)).not.toContain("command-probe");
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
  });

  it("reports unsupported managed account routing as incompatible", async () => {
    const f = harness("subscription");
    f.setOpenQuery((input) => {
      const query = new FakeQuery("managed-account", undefined, input.model);
      query.accountInfo.mockReturnValue(Effect.succeed({ ready: true, apiProvider: "bedrock" }));
      return Effect.acquireRelease(Effect.succeed(query), (value) => value.close());
    });
    const observation = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    expect(observation).toMatchObject({
      readiness: "incompatible",
      models: [],
      message: "Claude initialized an unsupported account routing policy.",
    });
  });

  it("reports ready without waiting for the runtime message stream", async () => {
    const f = harness("subscription");
    f.setOpenQuery((input) => {
      const query = new FakeQuery("lazy-init", Stream.never, input.model);
      f.queries.push(query);
      return Effect.acquireRelease(Effect.succeed(query), (value) => value.close());
    });
    const observation = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    expect(observation).toMatchObject({ readiness: "ready", detectedVersion: "2.1.211" });
    expect(observation.models.map((model) => model.id)).toEqual([modelId]);
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
  });

  it("reports a probe that returns no usable models as incompatible", async () => {
    const f = harness("subscription");
    f.setOpenQuery((input) => {
      const query = new FakeQuery("empty-models", undefined, input.model);
      query.supportedModels.mockReturnValue(Effect.succeed([]));
      return Effect.acquireRelease(Effect.succeed(query), (value) => value.close());
    });
    const observation = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    expect(observation).toMatchObject({
      readiness: "incompatible",
      detectedVersion: "2.1.211",
      models: [],
      message: "Claude returned no usable models.",
    });
  });
});

describe("Claude session lifecycle", () => {
  it("fails closed when the active runtime selects a nondefault output style", async () => {
    const f = harness("subscription");
    f.setOpenQuery((input) => {
      const query = new FakeQuery("styled-session", undefined, input.model);
      f.queries.push(query);
      return Effect.acquireRelease(Effect.succeed(query), (value) => value.close()).pipe(
        Effect.flatMap(() =>
          Effect.fail({
            category: "protocol" as const,
            message: "Claude initialized an unexpected runtime surface.",
          }),
        ),
      );
    });
    const acquired = await acquire(f.driver);

    const startExit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      ),
    );

    expect(String(startExit)).toContain("protocol");
    expect(String(startExit)).toContain("unexpected runtime surface");
    expect(String(startExit)).not.toContain("styled-session");
    const sendExit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.send({
          sessionId,
          prompt: "must not be sent",
          attachments: [],
          tools: [],
        }),
      ),
    );
    expect(String(sendExit)).toContain("protocol");
    expect(f.queries[0]?.send).not.toHaveBeenCalled();
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
    expect(f.resumeIdentities).toHaveLength(0);
    expect(f.resumeIdentityPort.put).not.toHaveBeenCalled();
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
    await acquired.close();
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
  });

  it("fails closed when an active query initializes with unsupported account routing", async () => {
    const f = harness("subscription");
    f.setOpenQuery((input) => {
      const query = new FakeQuery("managed-session", undefined, input.model, {
        ready: true,
        apiProvider: "bedrock",
      });
      f.queries.push(query);
      return Effect.acquireRelease(Effect.succeed(query), (value) => value.close());
    });
    const acquired = await acquire(f.driver);

    const startExit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      ),
    );

    expect(String(startExit)).toContain("protocol");
    expect(String(startExit)).toContain("unsupported account routing policy");
    expect(String(startExit)).not.toContain("bedrock");
    const sendExit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.send({
          sessionId,
          prompt: "must not be sent",
          attachments: [],
          tools: [],
        }),
      ),
    );
    expect(String(sendExit)).toContain("protocol");
    expect(f.queries[0]?.send).not.toHaveBeenCalled();
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
    expect(f.resumeIdentities).toHaveLength(0);
    expect(f.resumeIdentityPort.put).not.toHaveBeenCalled();
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
    await acquired.close();
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
  });

  it("allows Claude Code on Bedrock outside Strict for both probe and session start while keeping Strict refusal intact", async () => {
    const f = harness("subscription", "current-session", {
      hostStrict: () => false,
    });
    f.setOpenQuery((input) => {
      const query = new FakeQuery("bedrock-session", undefined, input.model, {
        ready: true,
        apiProvider: "bedrock",
      });
      query.accountInfo.mockReturnValue(Effect.succeed({ ready: true, apiProvider: "bedrock" }));
      f.queries.push(query);
      return Effect.acquireRelease(Effect.succeed(query), (value) => value.close());
    });

    const probed = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    expect(probed).toMatchObject({ readiness: "ready", detectedVersion: "2.1.211" });

    const acquired = await acquire(f.driver);
    const openStart = await Effect.runPromise(
      Effect.exit(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      ),
    );
    expect(openStart._tag).toBe("Success");
    await acquired.close();
  });

  it("aborts a held identity write without allowing late post-close mutation", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    let receivedSignal: AbortSignal | undefined;
    let releaseLateWrite!: () => void;
    vi.mocked(f.resumeIdentityPort.put).mockImplementationOnce(
      (identity, ...signals: readonly unknown[]) =>
        new Promise<void>((resolve, reject) => {
          receivedSignal = signals[0] as AbortSignal | undefined;
          receivedSignal?.addEventListener("abort", () => reject(new Error("cancelled")), {
            once: true,
          });
          releaseLateWrite = () => {
            if (receivedSignal?.aborted) return;
            f.resumeIdentities.set(identity.sdkSessionId, identity);
            resolve();
          };
        }),
    );
    const order: string[] = [];
    const starting = Effect.runPromise(
      Effect.exit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      ),
    ).then((exit) => {
      order.push("start");
      return exit;
    });
    await vi.waitFor(() => expect(f.resumeIdentityPort.put).toHaveBeenCalledOnce());
    let closeSettled = false;
    const closing = acquired.close().then(() => {
      closeSettled = true;
      order.push("close");
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const abortedBeforeLateRelease = receivedSignal?.aborted === true;
    const closedBeforeLateRelease = closeSettled;
    releaseLateWrite();
    const [startExit] = await Promise.all([starting, closing]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(abortedBeforeLateRelease).toBe(true);
    expect(closedBeforeLateRelease).toBe(true);
    expect(order).toEqual(["start", "close"]);
    expect(String(startExit)).toContain("unavailable");
    expect(f.resumeIdentities).toHaveLength(0);
    expect(f.resumeIdentityPort.remove).not.toHaveBeenCalled();
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
    expect(f.releasedEnvironments).toHaveLength(1);
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
  });

  it("cancels and joins a held version setup before connection finalization", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    const observed: ProviderRuntimeEvent[] = [];
    const subscriber = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          observed.push(event);
        }),
      ),
    );
    let releaseVersion!: (version: string) => void;
    const heldVersion = new Promise<string>((resolve) => {
      releaseVersion = resolve;
    });
    vi.mocked(f.process.probeVersion).mockReturnValue(Effect.promise(() => heldVersion));
    const order: string[] = [];

    const starting = Effect.runPromise(
      Effect.exit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      ),
    ).then((exit) => {
      order.push("start");
      return exit;
    });
    await vi.waitFor(() => expect(f.process.probeVersion).toHaveBeenCalledOnce());
    await acquired.close().then(() => {
      order.push("close");
    });
    releaseVersion("2.1.211");
    const startExit = await starting;

    const laterStart = await Effect.runPromise(
      Effect.exit(
        acquired.connection.start({
          sessionId: otherSessionId,
          modelId,
          executionPolicy: "approval-gated",
        }),
      ),
    );
    const lookupCalls = vi.mocked(f.resumeIdentityPort.lookup).mock.calls.length;
    const laterResume = await Effect.runPromise(
      Effect.exit(
        acquired.connection.resume({
          sessionId,
          resumeCursor: { driverKind: "claude", value: "post-close-sdk" },
          executionPolicy: "approval-gated",
        }),
      ),
    );
    if (Exit.isSuccess(startExit)) await Effect.runPromise(acquired.connection.stop(sessionId));
    if (Exit.isSuccess(laterStart)) {
      await Effect.runPromise(acquired.connection.stop(otherSessionId));
    }
    await Effect.runPromise(Fiber.join(subscriber));

    expect(order).toEqual(["start", "close"]);
    expect(String(startExit)).toContain("unavailable");
    expect(String(laterStart)).toContain("unavailable");
    expect(String(laterResume)).toContain("unavailable");
    expect(f.process.probeVersion).toHaveBeenCalledOnce();
    expect(f.resumeIdentityPort.lookup).toHaveBeenCalledTimes(lookupCalls);
    expect(f.resumeIdentityPort.put).not.toHaveBeenCalled();
    expect(f.opens).toHaveLength(0);
    expect(f.queries).toHaveLength(0);
    expect(f.releasedEnvironments).toHaveLength(1);
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
    expect(observed).toHaveLength(0);
  });

  it("reserves a duplicate start ID before async setup and rolls it back after failure", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    let rejectFirst!: (error: unknown) => void;
    const heldVersion = new Promise<string>((_resolve, reject) => {
      rejectFirst = reject;
    });
    vi.mocked(f.process.probeVersion).mockImplementationOnce(() =>
      Effect.tryPromise({
        try: () => heldVersion,
        catch: (): ProviderFailure => ({
          category: "unavailable",
          message: "Claude version probe failed.",
        }),
      }),
    );

    const first = Effect.runPromise(
      Effect.exit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      ),
    );
    await vi.waitFor(() => expect(f.process.probeVersion).toHaveBeenCalledOnce());
    const duplicate = await Effect.runPromise(
      Effect.exit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      ),
    );
    rejectFirst(new Error("private version failure"));
    const failedFirst = await first;
    if (Exit.isSuccess(duplicate)) {
      await Effect.runPromise(acquired.connection.stop(sessionId));
    }

    const retried = await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );

    expect(String(duplicate)).toContain("protocol");
    expect(String(failedFirst)).toContain("unavailable");
    expect(retried.sessionId).toBe(sessionId);
    expect(f.process.probeVersion).toHaveBeenCalledTimes(2);
    expect(f.opens).toHaveLength(1);
    expect(f.queries).toHaveLength(1);
    await acquired.close();
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
    expect(f.releasedEnvironments).toHaveLength(2);
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
  });

  it("revalidates only the selected authentication source before every session query", async () => {
    const subscription = harness("subscription");
    const subscriptionConnection = await acquire(subscription.driver);
    await Effect.runPromise(
      subscriptionConnection.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
      }),
    );
    expect(subscription.process.probeVersion).toHaveBeenCalledOnce();
    expect(subscription.process.probeSubscription).toHaveBeenCalledOnce();
    expect(subscription.credentialResolver.has).not.toHaveBeenCalled();
    expect(subscription.credentialResolver.resolve).not.toHaveBeenCalled();
    await subscriptionConnection.close();

    const apiKey = harness("api-key");
    const apiConnection = await acquire(apiKey.driver);
    await Effect.runPromise(
      apiConnection.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
      }),
    );
    expect(apiKey.process.probeVersion).toHaveBeenCalledOnce();
    expect(apiKey.process.probeSubscription).not.toHaveBeenCalled();
    expect(apiKey.credentialResolver.has).toHaveBeenCalledOnce();
    expect(apiKey.credentialResolver.resolve).toHaveBeenCalledOnce();
    await apiConnection.close();
  });

  it("preserves typed unauthenticated when a present API-key entry resolves empty", async () => {
    const f = harness("api-key");
    vi.mocked(f.credentialResolver.resolve).mockResolvedValue("   ");
    const acquired = await acquire(f.driver);

    const exit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      ),
    );

    expect(String(exit)).toContain("unauthenticated");
    expect(String(exit)).not.toContain("provider-failed");
    expect(f.credentialResolver.has).toHaveBeenCalledOnce();
    expect(f.credentialResolver.resolve).toHaveBeenCalledOnce();
    expect(f.process.probeVersion).not.toHaveBeenCalled();
    expect(f.process.probeSubscription).not.toHaveBeenCalled();
    expect(f.opens).toHaveLength(0);
    expect(f.queries).toHaveLength(0);
    expect(f.releasedEnvironments).toHaveLength(0);
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
    await acquired.close();
  });

  it.each(["absent", "unverified"] as const)(
    "rejects an %s selected model before credentials, environment, process, or SDK work",
    async (modelState) => {
      const f = harness("api-key");
      const rejectedModelId = `claude-${modelState}` as ProviderModelId;
      if (modelState === "unverified") {
        const observed = f.runtimeRegistry.observedState(instanceId)!;
        f.runtimeRegistry.setObservedState({
          ...observed,
          models: [
            {
              id: rejectedModelId,
              displayName: "Unverified Claude",
              source: "manual",
              verification: "unverified",
              reasoning: "unavailable",
              inputModalities: ["text"],
              options: [],
            },
          ],
        });
      }
      const acquired = await acquire(f.driver);

      const exit = await Effect.runPromise(
        Effect.exit(
          acquired.connection.start({
            sessionId,
            modelId: rejectedModelId,
            executionPolicy: "approval-gated",
          }),
        ),
      );
      if (Exit.isSuccess(exit)) {
        await Effect.runPromise(acquired.connection.stop(sessionId));
      }

      expect(String(exit)).toContain("unsupported");
      expect(f.credentialResolver.has).not.toHaveBeenCalled();
      expect(f.credentialResolver.resolve).not.toHaveBeenCalled();
      expect(f.process.probeVersion).not.toHaveBeenCalled();
      expect(f.process.probeSubscription).not.toHaveBeenCalled();
      expect(f.opens).toHaveLength(0);
      expect(f.queries).toHaveLength(0);
      expect(f.releasedEnvironments).toHaveLength(0);
      expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
      await acquired.close();
    },
  );

  it("checks an account that shows Not checked before its first turn", async () => {
    const f = harness();
    f.runtimeRegistry.clearObservedState(instanceId);
    const acquired = await acquire(f.driver);

    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );

    expect(f.process.probeVersion).toHaveBeenCalled();
    expect(f.runtimeRegistry.observedState(instanceId)?.readiness).toBe("ready");
    await Effect.runPromise(acquired.connection.stop(sessionId));
    await acquired.close();
  });

  it("tells a signed-out account to sign in instead of naming an internal observation", async () => {
    const f = harness();
    f.runtimeRegistry.clearObservedState(instanceId);
    vi.mocked(f.process.probeSubscription).mockReturnValue(Effect.succeed("unauthenticated"));
    const acquired = await acquire(f.driver);

    const exit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      ),
    );

    expect(String(exit)).toContain("unauthenticated");
    expect(String(exit)).toContain("sign in to this account");
    expect(String(exit)).not.toContain("verified provider observation");
    expect(f.opens).toHaveLength(0);
    await acquired.close();
  });

  it("passes only a declared effort level to the Agent SDK query and drops the rest", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
        modelOptionValues: { effort: "high", "service-tier": "fast" },
      }),
    );
    // "medium" is a real SDK level, but the verified observation for this
    // model only declared low/high, so it must not be forwarded.
    await Effect.runPromise(
      acquired.connection.start({
        sessionId: otherSessionId,
        modelId,
        executionPolicy: "approval-gated",
        modelOptionValues: { effort: "medium" },
      }),
    );
    expect(f.opens.map(({ effort }) => effort)).toEqual(["high", undefined]);
    await acquired.close();
  });

  it("opens one isolated query per concurrent session with exact root, model, and policy", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    const [first, second] = await Promise.all([
      Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      ),
      Effect.runPromise(
        acquired.connection.start({
          sessionId: otherSessionId,
          modelId,
          executionPolicy: "plan",
        }),
      ),
    ]);
    // The two opens race, so each session is matched to the query it opened.
    const cursorFor = (policy: string) =>
      `sdk-session-${f.opens.findIndex((open) => open.executionPolicy === policy) + 1}`;
    expect(first.resumeCursor).toMatchObject({
      driverKind: "claude",
      value: cursorFor("approval-gated"),
      binding: { sessionId },
    });
    expect(second.resumeCursor).toMatchObject({
      driverKind: "claude",
      value: cursorFor("plan"),
      binding: { sessionId: otherSessionId },
    });
    expect(f.opens).toHaveLength(2);
    expect(
      f.opens.map(({ projectRoot: root, model, executionPolicy }) => ({
        root,
        model,
        executionPolicy,
      })),
    ).toEqual(
      expect.arrayContaining([
        { root: projectRoot, model: modelId, executionPolicy: "approval-gated" },
        { root: projectRoot, model: modelId, executionPolicy: "plan" },
      ]),
    );
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(2);
    await acquired.close();
    expect(f.queries.every((query) => query.close.mock.calls.length === 1)).toBe(true);
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
  });

  describe("Octant context beside the person's message", () => {
    const rules = { kind: "instructions", text: "Offer follow-ups only when useful." } as const;
    const status = {
      kind: "project-memory",
      key: "work-status-file",
      text: "Draft sent.",
    } as const;
    const sendWith = async (
      f: ReturnType<typeof harness>,
      context: ReadonlyArray<ProviderContextBlock>,
      nativeSetup?: ProviderNativeSetup,
    ) => {
      const acquired = await acquire(f.driver);
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          ...(nativeSetup === undefined ? {} : { nativeSetup }),
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "hei", context, attachments: [], tools: [] }),
      );
      const call = f.queries[0]?.send.mock.calls[0]?.[0];
      await acquired.close();
      return call;
    };

    it("hands the context to the prompt hook and sends only what the person typed", async () => {
      expect(await sendWith(harness(), [rules, status])).toMatchObject({
        text: "hei",
        context: `${rules.text}\n\n${renderProviderContextSections([status])}`,
      });
    });

    it("keeps material that would be cut short in the message, and Octant's rules beside it", async () => {
      const large = { kind: "user-message", text: "x".repeat(12_000) } as const;
      expect(await sendWith(harness(), [rules, large])).toMatchObject({
        text: renderProviderTurnPrompt({ prompt: "hei", context: [large] }),
        context: rules.text,
      });
    });

    it("frames the context inside the message on a Claude Code too old for the prompt hook", async () => {
      const call = await sendWith(
        harness("subscription", "current-session", { runtimeVersion: "2.1.200" }),
        [rules],
      );
      expect(call).toMatchObject({
        text: renderProviderTurnPrompt({ prompt: "hei", context: [rules] }),
      });
      expect(call).not.toHaveProperty("context");
    });

    it("keeps the context inside the message when the person's own hooks are off on a release not measured to spare Octant's hook", async () => {
      const ownSetupHooksOff: ProviderNativeSetup = {
        subagents: false,
        webTools: false,
        skills: true,
        toolServers: false,
        hooks: false,
        projectCode: false,
      };
      expect(await sendWith(harness(), [rules], ownSetupHooksOff)).toMatchObject({
        text: "hei",
        context: rules.text,
      });
      const unmeasured = await sendWith(
        harness("subscription", "current-session", { runtimeVersion: "2.1.212" }),
        [rules],
        ownSetupHooksOff,
      );
      expect(unmeasured).toMatchObject({
        text: renderProviderTurnPrompt({ prompt: "hei", context: [rules] }),
      });
      expect(unmeasured).not.toHaveProperty("context");
    });

    it("counts context as kept only when the prompt hook delivered it, and frames it in the message once the hook has missed", async () => {
      const f = harness();
      const acquired = await acquire(f.driver);
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      const events: ProviderRuntimeEvent[] = [];
      const subscription = Effect.runFork(
        Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
          Effect.sync(() => {
            events.push(event);
          }),
        ),
      );
      const settle = () => new Promise((done) => setTimeout(done, 20));
      const query = f.queries[0]!;
      const turn = async (prompt: string) => {
        await Effect.runPromise(
          acquired.connection.send({
            sessionId,
            prompt,
            context: [rules],
            attachments: [],
            tools: [],
          }),
        );
        await query.emit(completed("sdk-session-1"));
        await settle();
      };

      await turn("delivered");
      query.hookRuns = false;
      await turn("missed");
      await turn("framed");

      expect(
        events.flatMap((event) => (event.kind === "usage" ? [event.promptRetention] : [])),
      ).toEqual(["kept", undefined, "kept"]);
      expect(query.send.mock.calls.map(([call]) => call)).toEqual([
        expect.objectContaining({ text: "delivered", context: rules.text }),
        expect.objectContaining({ text: "missed", context: rules.text }),
        expect.objectContaining({
          text: renderProviderTurnPrompt({ prompt: "framed", context: [rules] }),
        }),
      ]);
      expect(query.send.mock.calls[2]?.[0]).not.toHaveProperty("context");
      await Effect.runPromise(Fiber.interrupt(subscription));
      await acquired.close();
    });
  });

  it("queues multiple turns through one query and emits exactly one terminal per turn", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const observed: ProviderRuntimeEvent[] = [];
    const subscriber = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          observed.push(event);
        }),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    const terminal = Effect.runPromise(
      collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "first", attachments: [], tools: [] }),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "second", attachments: [], tools: [] }),
    );
    await f.queries[0]!.emit(completed("sdk-session-1"));
    await f.queries[0]!.emit(completed("sdk-session-1"));
    expect(f.queries[0]?.sent).toEqual(["first", "second"]);
    await expect(terminal).resolves.toMatchObject({ value: { kind: "completed" } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(f.queries[0]?.close).not.toHaveBeenCalled();
    await acquired.close();
    await Effect.runPromise(Fiber.join(subscriber));
    expect(
      observed.filter(
        ({ kind }) =>
          kind === "completed" || kind === "failed" || kind === "interrupted" || kind === "waiting",
      ),
    ).toHaveLength(2);
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
  });

  it("keeps one query alive for a sequential turn after the prior turn completes", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );

    const firstTerminal = Effect.runPromise(
      collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "first", attachments: [], tools: [] }),
    );
    await f.queries[0]!.emit(completed("sdk-session-1"));
    await expect(firstTerminal).resolves.toMatchObject({ value: { kind: "completed" } });
    expect(f.queries[0]!.close).not.toHaveBeenCalled();

    const secondTerminal = Effect.runPromise(
      collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "second", attachments: [], tools: [] }),
    );
    await f.queries[0]!.emit(completed("sdk-session-1"));
    await expect(secondTerminal).resolves.toMatchObject({ value: { kind: "completed" } });
    expect(f.opens).toHaveLength(1);
    expect(f.queries[0]!.sent).toEqual(["first", "second"]);
    expect(f.queries[0]!.close).not.toHaveBeenCalled();

    await acquired.close();
    expect(f.queries[0]!.close).toHaveBeenCalledOnce();
  });

  it("closes on a duplicate provider result without publishing a second terminal", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const observed: ProviderRuntimeEvent[] = [];
    const subscriber = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          observed.push(event);
        }),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "one turn", attachments: [], tools: [] }),
    );
    await f.queries[0]!.emit(completed("sdk-session-1"));
    await f.queries[0]!.emit(completed("sdk-session-1"));
    await vi.waitFor(() => expect(f.queries[0]!.close).toHaveBeenCalledOnce());
    const sendAfterDuplicate = await Effect.runPromise(
      Effect.exit(
        acquired.connection.send({
          sessionId,
          prompt: "must fail closed",
          attachments: [],
          tools: [],
        }),
      ),
    );
    expect(String(sendAfterDuplicate)).toContain("protocol");
    await acquired.close();
    await Effect.runPromise(Fiber.join(subscriber));
    expect(
      observed.filter(
        ({ kind }) =>
          kind === "completed" || kind === "failed" || kind === "interrupted" || kind === "waiting",
      ),
    ).toHaveLength(1);
  });

  it("interrupts the exact query, waits for terminal, and closes its scope", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    f.queries[0]!.interrupt.mockImplementation(() =>
      Effect.promise(async () => {
        await f.queries[0]!.emit(interrupted("sdk-session-1"));
      }),
    );
    const terminal = Effect.runPromise(
      collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "interrupt me", attachments: [], tools: [] }),
    );
    await Effect.runPromise(acquired.connection.interrupt(sessionId));
    await expect(terminal).resolves.toMatchObject({ value: { kind: "interrupted" } });
    expect(f.queries[0]?.interrupt).toHaveBeenCalledOnce();
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
    await acquired.close();
  });

  it("maps query death after accepted work to one failure and stop is idempotent", async () => {
    const f = harness();
    const clearObservedState = vi.spyOn(f.runtimeRegistry, "clearObservedState");
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const terminal = Effect.runPromise(
      collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "accepted", attachments: [], tools: [] }),
    );
    await f.queries[0]!.end();
    await expect(terminal).resolves.toMatchObject({
      value: {
        kind: "failed",
        failure: { message: expect.stringContaining("Claude Code stopped before it finished.") },
      },
    });
    await Effect.runPromise(acquired.connection.stop(sessionId));
    await Effect.runPromise(acquired.connection.stop(sessionId));
    expect(f.queries[0]?.close).toHaveBeenCalledOnce();
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
    // The next turn takes its tools from the reading, so it stays.
    expect(clearObservedState).not.toHaveBeenCalled();
    expect(f.runtimeRegistry.observedState(instanceId)?.readiness).toBe("ready");
    expect(f.process.forget).toHaveBeenCalledOnce();
    const subsequentStart = await Effect.runPromise(
      Effect.exit(
        acquired.connection.start({
          sessionId: otherSessionId,
          modelId,
          executionPolicy: "approval-gated",
        }),
      ),
    );
    expect(Exit.isSuccess(subsequentStart)).toBe(true);
    expect(f.opens).toHaveLength(2);
    expect(f.runtimeRegistry.observedState(instanceId)?.readiness).toBe("ready");
    await acquired.close();
  });

  it("maps query death before accepted work to Waiting rather than falsely Done", async () => {
    const f = harness();
    const clearObservedState = vi.spyOn(f.runtimeRegistry, "clearObservedState");
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const terminal = Effect.runPromise(
      collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
    );
    await f.queries[0]!.end();
    await expect(terminal).resolves.toMatchObject({ value: { kind: "waiting" } });
    // The next turn takes its tools from the reading, so it stays.
    expect(clearObservedState).not.toHaveBeenCalled();
    expect(f.runtimeRegistry.observedState(instanceId)?.readiness).toBe("ready");
    expect(f.process.forget).toHaveBeenCalledOnce();
    const subsequentStart = await Effect.runPromise(
      Effect.exit(
        acquired.connection.start({
          sessionId: otherSessionId,
          modelId,
          executionPolicy: "approval-gated",
        }),
      ),
    );
    expect(Exit.isSuccess(subsequentStart)).toBe(true);
    expect(f.opens).toHaveLength(2);
    expect(f.runtimeRegistry.observedState(instanceId)?.readiness).toBe("ready");
    await acquired.close();
  });

  it("leaves the other sessions on an account their tools when one session dies", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    for (const id of [sessionId, otherSessionId]) {
      await Effect.runPromise(
        acquired.connection.start({ sessionId: id, modelId, executionPolicy: "approval-gated" }),
      );
    }
    const tools = f.runtimeRegistry.observedState(instanceId)?.capabilities.appManagedTools;
    expect(tools).toBe("supported");
    const terminal = Effect.runPromise(
      collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
    );
    await f.queries[0]!.end();
    await terminal;
    await vi.waitFor(() => expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(1));
    expect(f.runtimeRegistry.observedState(instanceId)).toMatchObject({
      readiness: "ready",
      processState: "running",
      capabilities: { appManagedTools: tools },
    });
    await acquired.close();
  });

  it("fails exactly once and revokes authority when the decoded permission mode drifts", async () => {
    const f = harness();
    let failStream!: () => void;
    const permissionDrift = Effect.callback<never, ProviderFailure>((resume) => {
      failStream = () =>
        resume(
          Effect.fail({
            category: "protocol",
            message: "Claude returned an unsupported runtime message.",
          }),
        );
    });
    const query = new FakeQuery(
      "sdk-session-drift",
      Stream.concat(
        Stream.make(initialized("sdk-session-drift")),
        Stream.fromEffect(permissionDrift),
      ),
    );
    f.queries.push(query);
    f.setOpenQuery((input) => {
      f.opens.push({ ...input, authEnvironment: { ...input.authEnvironment } });
      return Effect.acquireRelease(Effect.succeed(query), (value) => value.close());
    });
    const acquired = await acquire(f.driver);
    const observed: ProviderRuntimeEvent[] = [];
    const subscriber = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          observed.push(event);
        }),
      ),
    );
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const terminal = Effect.runPromise(
      collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
    );

    failStream();

    await expect(terminal).resolves.toMatchObject({ value: { kind: "failed" } });
    await vi.waitFor(() => expect(query.close).toHaveBeenCalledOnce());
    expect(f.runtimeRegistry.observedState(instanceId)?.readiness).toBe("ready");
    const sendExit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.send({
          sessionId,
          prompt: "must not be sent",
          attachments: [],
          tools: [],
        }),
      ),
    );
    expect(String(sendExit)).toContain("protocol");
    expect(query.send).not.toHaveBeenCalled();
    const open = f.opens[0]!;
    const toolRequest = {
      toolName: "Read",
      input: { file_path: `${projectRoot}/README.md` },
      toolUseId: "permission-drift-tool",
      signal: new AbortController().signal,
    } as const;
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-drift",
        projectRoot,
        ...toolRequest,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    await expect(open.canUseTool(toolRequest)).resolves.toMatchObject({ behavior: "deny" });
    await acquired.close();
    await Effect.runPromise(Fiber.join(subscriber));
    expect(
      observed.filter(({ kind }) =>
        ["completed", "failed", "interrupted", "waiting"].includes(kind),
      ),
    ).toHaveLength(1);
  });

  it("fails startup without identity or normalized output when subagent provenance is decoded", async () => {
    const f = harness();
    const query = new FakeQuery(
      "sdk-session-subagent",
      Stream.concat(
        Stream.make(initialized("sdk-session-subagent")),
        Stream.fail({
          category: "protocol",
          message: "Claude returned an unsupported runtime message.",
        }),
      ),
    );
    f.queries.push(query);
    f.setOpenQuery((input) => {
      f.opens.push({ ...input, authEnvironment: { ...input.authEnvironment } });
      return Effect.acquireRelease(Effect.succeed(query), (value) => value.close());
    });
    const acquired = await acquire(f.driver);
    const observed: ProviderRuntimeEvent[] = [];
    const subscriber = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          observed.push(event);
        }),
      ),
    );

    const startExit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      ),
    );

    expect(String(startExit)).toContain("protocol");
    await vi.waitFor(() => expect(query.close).toHaveBeenCalledOnce());
    expect(observed.map(({ kind }) => kind)).toEqual(["failed"]);
    expect(JSON.stringify(observed)).not.toContain("subagent");
    expect(f.resumeIdentities).toHaveLength(0);
    expect(f.resumeIdentityPort.put).not.toHaveBeenCalled();
    expect(f.runtimeRegistry.observedState(instanceId)?.readiness).toBe("ready");
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
    const sendExit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.send({
          sessionId,
          prompt: "must not be sent",
          attachments: [],
          tools: [],
        }),
      ),
    );
    expect(String(sendExit)).toContain("protocol");
    expect(query.send).not.toHaveBeenCalled();
    const open = f.opens[0]!;
    await expect(
      open.canUseTool({
        toolName: "Read",
        input: { file_path: `${projectRoot}/README.md` },
        toolUseId: "subagent-after-failure",
        signal: new AbortController().signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    await acquired.close();
    await Effect.runPromise(Fiber.join(subscriber));
  });

  it("joins in-flight terminal cleanup when the connection closes concurrently", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    let finishClose!: () => void;
    const heldClose = new Promise<void>((resolve) => {
      finishClose = resolve;
    });
    f.queries[0]!.close.mockImplementation(() => Effect.promise(() => heldClose));
    await Effect.runPromise(
      acquired.connection.send({
        sessionId,
        prompt: "interrupt cleanup",
        attachments: [],
        tools: [],
      }),
    );
    await f.queries[0]!.emit(interrupted("sdk-session-1"));
    await vi.waitFor(() => expect(f.queries[0]!.close).toHaveBeenCalledOnce());

    let connectionClosed = false;
    const closing = acquired.close().then(() => {
      connectionClosed = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(connectionClosed).toBe(false);
    finishClose();
    await closing;
    expect(connectionClosed).toBe(true);
    expect(f.queries[0]!.close).toHaveBeenCalledOnce();
  });

  it("preserves partial output and emits a sanitized failure when the stream fails", async () => {
    const f = harness();
    const partial = new FakeQuery(
      "sdk-session-partial",
      Stream.concat(
        Stream.make(initialized("sdk-session-partial"), {
          kind: "stream-event",
          sessionId: "sdk-session-partial",
          event: { kind: "text-delta", index: 0, text: "partial" },
        } satisfies ClaudeDecodedMessage),
        Stream.fail({ category: "provider-failed", message: "private raw payload" }),
      ),
    );
    f.setOpenQuery(() => Effect.acquireRelease(Effect.succeed(partial), (query) => query.close()));
    const acquired = await acquire(f.driver);
    const events = Effect.runPromise(
      Stream.runCollect(
        Stream.unwrap(acquired.connection.subscribe).pipe(
          Stream.filter((event) => event.sessionId === sessionId),
          Stream.take(2),
        ),
      ),
    );
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const collected = Array.from(await events);
    expect(collected.map(({ kind }) => kind)).toEqual(["text-delta", "failed"]);
    expect(JSON.stringify(collected)).not.toContain("private raw payload");
    await acquired.close();
  });

  it("times out startup without retaining a scope, session, or credential", async () => {
    const f = harness("api-key");
    f.setOpenQuery(() => Effect.never);
    const acquired = await acquire(f.driver);
    const exit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      ),
    );
    expect(String(exit)).toContain("unavailable");
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
    expect(f.releasedEnvironments[0]?.ANTHROPIC_API_KEY).toBeUndefined();
    await acquired.close();
  });
});

describe("Claude single-use sessions", () => {
  // Answers the request the next query receives, as Claude would: streamed
  // text, then the turn's result.
  const answerNextRequest = async (f: ReturnType<typeof harness>, index: number) => {
    await vi.waitFor(() => expect(f.queries[index]?.sent).toHaveLength(1));
    const query = f.queries[index]!;
    await query.emit({
      kind: "stream-event",
      sessionId: query.sdkSessionId,
      event: { kind: "text-delta", index: 0, text: "Describe the change\n\nIt reads clearly." },
    });
    await query.emit(completed(query.sdkSessionId));
  };

  it("records no resume identity and offers no resume cursor for a session nothing will resume", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);

    const singleUse = await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
        singleUse: true,
      }),
    );
    const ordinary = await Effect.runPromise(
      acquired.connection.start({
        sessionId: otherSessionId,
        modelId,
        executionPolicy: "approval-gated",
      }),
    );

    expect(singleUse.resumeCursor).toBeUndefined();
    expect([...f.resumeIdentities.values()].map((identity) => identity.octantSessionId)).toEqual([
      otherSessionId,
    ]);
    expect(ordinary.resumeCursor?.value).toBe(f.queries[1]?.sdkSessionId);
    await acquired.close();
  });

  it("asks Claude to keep no transcript of a session nothing will resume", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);

    for (const [id, singleUse] of [
      [sessionId, true],
      [otherSessionId, false],
    ] as const) {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId: id,
          modelId,
          executionPolicy: "approval-gated",
          ...(singleUse ? { singleUse } : {}),
        }),
      );
    }

    expect(f.opens.map((open) => open.persistSession)).toEqual([false, undefined]);
    await acquired.close();
  });

  it("leaves no resume identity behind for a hand-off, context or compaction summary, git draft, or advisor call", async () => {
    const f = harness();
    const scratchSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000705");

    const handOff = makeThreadHandOffCompletion({
      resolveDriver: () => f.driver,
      scratchRoot: () => projectRoot,
      uuid: () => scratchSessionId,
    })({
      providerInstanceId: instanceId,
      modelId,
      mode: "work",
      threadId: "thread-1",
      prompt: "Write the hand-off.",
      signal: new AbortController().signal,
    });
    await answerNextRequest(f, 0);
    await expect(handOff).resolves.toContain("Describe the change");

    // Context maintenance and session compaction both summarize through this
    // generator.
    const summary = makeContextSummaryGenerator({
      driver: f.driver,
      providerInstanceId: instanceId,
      scratchRoot: projectRoot,
      sessionId: scratchSessionId,
      mode: "chat",
    })(
      {
        providerInstanceId: instanceId,
        modelId,
        materials: [
          {
            entryId: "80000000-0000-4000-8000-000000000706" as ContextEntryId,
            content: "Earlier turn.",
            sizeTokens: 3,
          },
        ],
      },
      new AbortController().signal,
    );
    await answerNextRequest(f, 1);
    await expect(summary).resolves.toMatchObject({ content: expect.stringContaining("clearly") });

    const draft = draftGitText(
      {
        driver: f.driver,
        instanceId,
        modelId,
        sessionId: scratchSessionId,
        projectRoot,
      },
      { purpose: "commit-message", diff: "+added line", diffTruncated: false, paths: ["a.ts"] },
    );
    await answerNextRequest(f, 2);
    await expect(draft).resolves.toMatchObject({ status: "drafted" });

    const advice = completeOnceOutcome({
      driver: f.driver,
      providerInstanceId: instanceId,
      modelId,
      sessionId: scratchSessionId,
      projectRoot,
      prompt: "Review this turn.",
      timeoutMs: 5_000,
    });
    await answerNextRequest(f, 3);
    await expect(advice).resolves.toMatchObject({ status: "completed" });

    expect(f.queries).toHaveLength(4);
    expect(f.resumeIdentityPort.put).not.toHaveBeenCalled();
    expect(f.resumeIdentities.size).toBe(0);
  });
});

describe("Claude session copies for a fork or rewind", () => {
  it("copies the session through the anchor and resumes the copy under the new session", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    const started = await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));
    const source = started.resumeCursor;
    if (source === undefined) throw new Error("The session reported no cursor.");

    const copied = await Effect.runPromise(
      f.driver.forkSession!({
        instanceId,
        sessionId: otherSessionId,
        source,
        anchor: "assistant-message-7",
        projectRoot,
        mode: "code",
        modelId,
      }),
    );
    expect(f.sdk.forkSession).toHaveBeenCalledWith({
      sessionId: source.value,
      projectRoot,
      upToMessageId: "assistant-message-7",
    });
    expect(copied).toEqual({
      driverKind: "claude",
      value: `${source.value}-through-assistant-message-7`,
      binding: { instanceId, sessionId: otherSessionId, projectRoot, mode: "code", modelId },
    });
    if (copied === undefined) throw new Error("No copy was made.");

    await Effect.runPromise(
      acquired.connection.resume({
        sessionId: otherSessionId,
        resumeCursor: copied,
        executionPolicy: "approval-gated",
      }),
    );
    expect(f.opens.at(-1)).toMatchObject({ resumeSessionId: copied.value });
    await Effect.runPromise(acquired.connection.stop(otherSessionId));
    await acquired.close();
  });

  it("makes no copy for another account, folder or mode, so the fork reads its source as text", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    const started = await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));
    await acquired.close();
    const source = started.resumeCursor;
    if (source === undefined) throw new Error("The session reported no cursor.");
    const request = {
      instanceId,
      sessionId: otherSessionId,
      source,
      anchor: "assistant-message-7",
      projectRoot,
      mode: "code" as const,
      modelId,
    };

    for (const differing of [
      { instanceId: otherInstanceId },
      { projectRoot: "/tmp/octant-claude-fork-worktree" },
      { mode: "work" as const },
      { source: { driverKind: "codex" as const, value: source.value } },
    ]) {
      expect(
        await Effect.runPromise(f.driver.forkSession!({ ...request, ...differing })),
      ).toBeUndefined();
    }
    expect(f.sdk.forkSession).not.toHaveBeenCalled();
  });
});

describe("Claude's own plan mode as level changes", () => {
  async function askedLevelChange(
    executionPolicy: "full-access" | "plan",
    toolName: "EnterPlanMode" | "ExitPlanMode",
    input: Readonly<Record<string, unknown>>,
  ) {
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy, levelChanges: true }),
    );
    const seen: ProviderRuntimeEvent[] = [];
    const scope = Effect.runSync(Scope.make());
    const events = await Effect.runPromise(Scope.provide(acquired.connection.subscribe, scope));
    Effect.runFork(Stream.runForEach(events, (event) => Effect.sync(() => seen.push(event))));
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const preTool = await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName,
      input,
      toolUseId: "level-1",
      signal,
    });
    const decision = open.canUseTool({ toolName, input, toolUseId: "level-1", signal });
    await vi.waitFor(() =>
      expect(seen.some((event) => event.kind === "approval-request")).toBe(true),
    );
    return { f, acquired, open, preTool, decision, seen, scope };
  }

  it("says it can keep a call for the session only where it keeps one", async () => {
    // A command the session reuses an allow for offers a session answer.
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const open = f.opens[0]!;
    const signal = new AbortController().signal;
    const input = { command: "git status", description: "Show working tree status" };
    const approvalEvent = Effect.runPromise(
      Stream.runHead(
        Stream.unwrap(acquired.connection.subscribe).pipe(
          Stream.filter((event) => event.kind === "approval-request"),
        ),
      ),
    );
    await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "Bash",
      input,
      toolUseId: "bash-keepable",
      signal,
    });
    void open.canUseTool({ toolName: "Bash", input, toolUseId: "bash-keepable", signal });
    expect(Option.getOrUndefined(await approvalEvent)).toMatchObject({
      kind: "approval-request",
      sessionAnswer: "offered",
    });
    await acquired.close();
    // An ask to change the level is answered for the turn, so it offers none.
    const level = await askedLevelChange("full-access", "EnterPlanMode", {});
    const request = level.seen.find((event) => event.kind === "approval-request");
    expect(request).toMatchObject({ levelChange: { kind: "enter-plan" } });
    expect(request).not.toHaveProperty("sessionAnswer");
    await Effect.runPromise(Scope.close(level.scope, Exit.void));
    await level.acquired.close();
  });

  it("puts Claude's ask to plan to the person even at Full access and never lets it switch its own mode", async () => {
    const { acquired, open, preTool, decision, seen, scope } = await askedLevelChange(
      "full-access",
      "EnterPlanMode",
      {},
    );
    expect(open.withheldTools).not.toContain("EnterPlanMode");
    expect(open.withheldTools).toContain("ExitPlanMode");
    expect(preTool).toEqual({ behavior: "ask" });
    const request = seen.find((event) => event.kind === "approval-request");
    expect(request).toMatchObject({ levelChange: { kind: "enter-plan" } });
    await Effect.runPromise(
      acquired.connection.answerApproval({
        sessionId,
        requestId: request?.kind === "approval-request" ? request.requestId : "",
        approved: true,
      }),
    );
    await expect(decision).resolves.toEqual({
      behavior: "deny",
      message: expect.stringContaining("next turn runs in Plan"),
    });
    await Effect.runPromise(Scope.close(scope, Exit.void));
    await acquired.close();
  });

  it("offers a Plan session only the read-only tools and the ask to leave Plan, which carries the plan", async () => {
    const plan = "1. Read the login test.\n2. Fix the race.";
    const { acquired, open, decision, seen, scope } = await askedLevelChange(
      "plan",
      "ExitPlanMode",
      { plan },
    );
    expect(open.tools).toEqual(expect.arrayContaining(["Read", "Glob", "Grep", "ExitPlanMode"]));
    for (const writer of ["Edit", "Write", "NotebookEdit", "EnterPlanMode"]) {
      expect(open.tools).not.toContain(writer);
    }
    const request = seen.find((event) => event.kind === "approval-request");
    expect(request).toMatchObject({
      action: "Approve the plan",
      description: "Start on this plan?",
      levelChange: { kind: "exit-plan", plan },
    });
    await Effect.runPromise(
      acquired.connection.answerApproval({
        sessionId,
        requestId: request?.kind === "approval-request" ? request.requestId : "",
        approved: false,
      }),
    );
    await expect(decision).resolves.toMatchObject({
      behavior: "deny",
      message: expect.stringContaining("kept this thread in Plan"),
    });
    await Effect.runPromise(Scope.close(scope, Exit.void));
    await acquired.close();
  });

  it("asks Claude once a turn for a plan it handed over without its text, so the person never approves a plan they cannot read", async () => {
    const { acquired, open, decision, seen, scope } = await askedLevelChange(
      "plan",
      "ExitPlanMode",
      { plan: "1. Fix the race." },
    );
    const signal = new AbortController().signal;
    const leave = (toolUseId: string, input: Readonly<Record<string, unknown>>) =>
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "ExitPlanMode",
        input,
        toolUseId,
        signal,
      });
    await expect(leave("no-plan-1", {})).resolves.toEqual({
      behavior: "deny",
      message: CLAUDE_PLAN_MISSING_MESSAGE,
    });
    expect(seen.filter((event) => event.kind === "approval-request")).toHaveLength(1);
    // A runtime that still gives none reaches the person rather than looping.
    await expect(leave("no-plan-2", {})).resolves.toEqual({ behavior: "ask" });
    await Effect.runPromise(Scope.close(scope, Exit.void));
    await acquired.close();
    await decision.catch(() => undefined);
  });

  async function enteredPlanInPlace(failSwitch = false) {
    const f = harness("subscription", "current-session", {
      planMcpServers: () => ["docs-search"],
    });
    const acquired = await acquire(f.driver, "code");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: "full-access",
        levelChanges: true,
        nativeSetup: {
          subagents: true,
          webTools: true,
          skills: true,
          toolServers: true,
          hooks: false,
          projectCode: false,
        },
      }),
    );
    const seen: ProviderRuntimeEvent[] = [];
    const scope = Effect.runSync(Scope.make());
    const events = await Effect.runPromise(Scope.provide(acquired.connection.subscribe, scope));
    Effect.runFork(Stream.runForEach(events, (event) => Effect.sync(() => seen.push(event))));
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "fix it", attachments: [], tools: [] }),
    );
    const open = f.opens[0]!;
    const query = f.queries[0]!;
    if (failSwitch) {
      query.setPermissionMode.mockImplementation(() =>
        Effect.fail({ category: "protocol", message: "Claude rejected the permission update." }),
      );
    }
    const signal = new AbortController().signal;
    const call = (toolName: string, input: Readonly<Record<string, unknown>>, toolUseId: string) =>
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName,
        input,
        toolUseId,
        signal,
      });
    expect(await call("EnterPlanMode", {}, "level-1")).toEqual({ behavior: "ask" });
    const decision = open.canUseTool({
      toolName: "EnterPlanMode",
      input: {},
      toolUseId: "level-1",
      signal,
    });
    await vi.waitFor(() =>
      expect(seen.some((event) => event.kind === "approval-request")).toBe(true),
    );
    const request = seen.find((event) => event.kind === "approval-request");
    const changed = await Effect.runPromise(
      acquired.connection.changeLevelInPlace!({ sessionId, change: "enter-plan" }),
    );
    await Effect.runPromise(
      acquired.connection.answerApproval({
        sessionId,
        requestId: request?.kind === "approval-request" ? request.requestId : "",
        approved: true,
      }),
    );
    return { acquired, query, call, changed, decision, scope };
  }

  it("enters Plan inside the running turn and refuses every write, command, unmarked server and subagent for the rest of it", async () => {
    const { acquired, query, call, changed, decision, scope } = await enteredPlanInPlace();
    try {
      expect(changed).toEqual({ status: "applied" });
      expect(query.setPermissionMode).toHaveBeenCalledWith("plan");
      await expect(decision).resolves.toEqual({
        behavior: "deny",
        message: expect.stringContaining("in Plan now"),
      });
      const file = `${projectRoot}/src/a.ts`;
      const refused: ReadonlyArray<readonly [string, Readonly<Record<string, unknown>>]> = [
        ["Write", { file_path: file, content: "x" }],
        ["Edit", { file_path: file, old_string: "a", new_string: "b" }],
        ["NotebookEdit", { notebook_path: `${projectRoot}/a.ipynb`, new_source: "x" }],
        ["Bash", { command: "ls" }],
        ["Bash", { command: "ls ~", dangerouslyDisableSandbox: true }],
        ["Agent", { description: "edit", prompt: "edit a.ts", subagent_type: "general-purpose" }],
        ["Workflow", { script: "await agent('x')" }],
      ];
      for (const [index, [toolName, input]] of refused.entries()) {
        await expect(call(toolName, input, `refused-${index}`)).resolves.toEqual({
          behavior: "deny",
          message: CLAUDE_IN_PLACE_PLAN_REFUSAL,
        });
      }
      await expect(call("mcp__linear__update", { id: "1" }, "unmarked")).resolves.toEqual({
        behavior: "deny",
        message: CLAUDE_PLAN_MCP_SERVER_REFUSAL,
      });
      // What Plan holds still runs, judged at Plan rather than the Full
      // access the session launched at: a read unasked, a marked server asked.
      await expect(call("Read", { file_path: file }, "read")).resolves.toEqual({
        behavior: "allow",
      });
      await expect(call("mcp__docs-search__query", { query: "x" }, "marked")).resolves.toEqual({
        behavior: "ask",
      });
    } finally {
      await Effect.runPromise(Scope.close(scope, Exit.void));
      await acquired.close();
    }
  });

  it("refuses a call Plan forbids after entering Plan in place, though the person kept it for the session", async () => {
    const f = harness("subscription", "current-session");
    const acquired = await acquire(f.driver, "code");
    const scope = Effect.runSync(Scope.make());
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
          levelChanges: true,
        }),
      );
      const seen: ProviderRuntimeEvent[] = [];
      const events = await Effect.runPromise(Scope.provide(acquired.connection.subscribe, scope));
      Effect.runFork(Stream.runForEach(events, (event) => Effect.sync(() => seen.push(event))));
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "fix it", attachments: [], tools: [] }),
      );
      const open = f.opens[0]!;
      const signal = new AbortController().signal;
      const shell = { command: "npm test" };
      // The asks in the order they were raised.
      const asks = () => seen.filter((event) => event.kind === "approval-request");
      const answer = async (nth: number, keepForSession: boolean) => {
        await vi.waitFor(() => expect(asks().length).toBeGreaterThan(nth));
        const request = asks()[nth];
        await Effect.runPromise(
          acquired.connection.answerApproval({
            sessionId,
            requestId: request?.kind === "approval-request" ? request.requestId : "",
            approved: true,
            ...(keepForSession
              ? { persistence: "current-session" as const }
              : { scope: "once" as const }),
          }),
        );
      };
      // The person keeps `npm test` for the session: the same call then runs
      // without asking again.
      await open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Bash",
        input: shell,
        toolUseId: "kept",
        signal,
      });
      const kept = open.canUseTool({ toolName: "Bash", input: shell, toolUseId: "kept", signal });
      await answer(0, true);
      await expect(kept).resolves.toMatchObject({ behavior: "allow" });
      await open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Bash",
        input: shell,
        toolUseId: "reused",
        signal,
      });
      await expect(
        open.canUseTool({ toolName: "Bash", input: shell, toolUseId: "reused", signal }),
      ).resolves.toMatchObject({ behavior: "allow" });
      expect(asks()).toHaveLength(1);

      await open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "EnterPlanMode",
        input: {},
        toolUseId: "level-1",
        signal,
      });
      const entering = open.canUseTool({
        toolName: "EnterPlanMode",
        input: {},
        toolUseId: "level-1",
        signal,
      });
      await vi.waitFor(() => expect(asks()).toHaveLength(2));
      await expect(
        Effect.runPromise(
          acquired.connection.changeLevelInPlace!({ sessionId, change: "enter-plan" }),
        ),
      ).resolves.toEqual({ status: "applied" });
      await answer(1, false);
      await expect(entering).resolves.toMatchObject({ behavior: "deny" });

      // Plan's refusal comes before the kept answer, in the tool hook and in
      // the permission callback alike.
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Bash",
          input: shell,
          toolUseId: "in-plan",
          signal,
        }),
      ).resolves.toEqual({ behavior: "deny", message: CLAUDE_IN_PLACE_PLAN_REFUSAL });
      await expect(
        open.canUseTool({ toolName: "Bash", input: shell, toolUseId: "in-plan-callback", signal }),
      ).resolves.toEqual({ behavior: "deny", message: CLAUDE_IN_PLACE_PLAN_REFUSAL });
      expect(asks()).toHaveLength(2);
    } finally {
      await Effect.runPromise(Scope.close(scope, Exit.void));
      await acquired.close();
    }
  });

  it("reports a refused plan-mode switch as failed and still holds the session to Plan", async () => {
    const { acquired, call, changed, decision, scope } = await enteredPlanInPlace(true);
    try {
      expect(changed).toMatchObject({ status: "failed" });
      await expect(decision).resolves.toEqual({
        behavior: "deny",
        message: expect.stringContaining("next turn runs in Plan"),
      });
      await expect(
        call("Write", { file_path: `${projectRoot}/a.ts`, content: "x" }, "w"),
      ).resolves.toEqual({
        behavior: "deny",
        message: CLAUDE_IN_PLACE_PLAN_REFUSAL,
      });
    } finally {
      await Effect.runPromise(Scope.close(scope, Exit.void));
      await acquired.close();
    }
  });

  it("refuses an in-place change on a session with no running turn", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          levelChanges: true,
        }),
      );
      await expect(
        Effect.runPromise(
          acquired.connection.changeLevelInPlace!({ sessionId, change: "enter-plan" }),
        ),
      ).resolves.toMatchObject({ status: "refused" });
      expect(f.queries[0]!.setPermissionMode).not.toHaveBeenCalled();
    } finally {
      await acquired.close();
    }
  });

  it("refuses to enter Plan in place when the account directory sits inside the checkout", async () => {
    const f = harness("subscription", "current-session", {
      configDirectory: `${projectRoot}/.claude-accounts/work`,
    });
    const acquired = await acquire(f.driver, "code");
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "full-access",
          levelChanges: true,
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "fix it", attachments: [], tools: [] }),
      );
      // Plan's task tools would write the account's task list inside the Project.
      await expect(
        Effect.runPromise(
          acquired.connection.changeLevelInPlace!({ sessionId, change: "enter-plan" }),
        ),
      ).resolves.toMatchObject({ status: "refused" });
      expect(f.queries[0]!.setPermissionMode).not.toHaveBeenCalled();
    } finally {
      await acquired.close();
    }
  });

  it("withholds both plan-mode tools from a session whose host does not answer level changes", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "work");
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    expect(f.opens[0]?.withheldTools).toEqual(
      expect.arrayContaining(["EnterPlanMode", "ExitPlanMode"]),
    );
    await acquired.close();
  });
});

describe("Claude sessions started outside Octant", () => {
  const outside = "outside-session-1";

  it("lists this folder's sessions an Octant thread does not hold, newest first", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));
    f.sessions.set(outside, {
      sessionId: outside,
      projectRoot,
      lastModified: 50,
      title: "Fix the login test",
    });
    f.sessions.set("older-outside", { sessionId: "older-outside", projectRoot, lastModified: 20 });
    f.sessions.set("elsewhere", {
      sessionId: "elsewhere",
      projectRoot: "/tmp/other",
      lastModified: 90,
    });

    const listed = await Effect.runPromise(
      f.driver.nativeSessions!.list({ instanceId, projectRoot }),
    );
    // The session Octant started (sdk-session-1) is left out.
    expect(listed).toEqual({
      sessions: [
        { nativeSessionId: outside, lastModified: 50, title: "Fix the login test" },
        { nativeSessionId: "older-outside", lastModified: 20 },
      ],
      more: false,
    });
    await acquired.close();
  });

  it("offers the sessions older than the last one listed", async () => {
    const f = harness();
    // Sessions 49 and 50 share a time, so the first page ends between two tied sessions.
    const ids = Array.from({ length: 60 }, (_, index) => `s${String(index).padStart(2, "0")}`);
    ids.forEach((id, index) =>
      f.sessions.set(id, {
        sessionId: id,
        projectRoot,
        lastModified: 1000 - Math.floor((index + 1) / 2),
      }),
    );
    const list = (before?: { lastModified: number; nativeSessionId: string }) =>
      Effect.runPromise(
        f.driver.nativeSessions!.list({ instanceId, projectRoot, ...(before ? { before } : {}) }),
      );
    const first = await list();
    expect(first.more).toBe(true);
    expect(first.sessions.map((session) => session.nativeSessionId)).toEqual(ids.slice(0, 50));
    const last = first.sessions.at(-1)!;
    const second = await list({
      lastModified: last.lastModified,
      nativeSessionId: last.nativeSessionId,
    });
    expect(second.more).toBe(false);
    expect(second.sessions.map((session) => session.nativeSessionId)).toEqual(ids.slice(50));
  });

  it("takes up a session begun outside Octant so the thread's next turn resumes it", async () => {
    const f = harness();
    f.sessions.set(outside, { sessionId: outside, projectRoot, lastModified: 50 });
    const cursor = await Effect.runPromise(
      f.driver.nativeSessions!.adopt({
        instanceId,
        projectRoot,
        mode: "code",
        sessionId,
        nativeSessionId: outside,
        modelId,
      }),
    );
    expect(cursor).toMatchObject({
      driverKind: "claude",
      value: outside,
      binding: { sessionId, projectRoot, mode: "code" },
    });
    expect(f.resumeIdentities.get(outside)).toMatchObject({
      octantSessionId: sessionId,
      sdkSessionId: outside,
      projectRoot,
      authentication: "subscription",
    });

    const acquired = await acquire(f.driver, "code");
    await Effect.runPromise(
      acquired.connection.resume({
        sessionId,
        resumeCursor: cursor,
        executionPolicy: "approval-gated",
      }),
    );
    expect(f.opens.at(-1)?.resumeSessionId).toBe(outside);
    await acquired.close();
  });

  it("refuses a session another Octant thread holds, or one from another folder", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));
    const adopt = (nativeSessionId: string) =>
      Effect.runPromise(
        Effect.flip(
          f.driver.nativeSessions!.adopt({
            instanceId,
            projectRoot,
            mode: "code",
            sessionId: decodeProviderSessionId("80000000-0000-4000-8000-000000000799"),
            nativeSessionId,
            modelId,
          }),
        ),
      );
    await expect(adopt("sdk-session-1")).resolves.toMatchObject({
      message: "That Claude session already belongs to an Octant thread.",
    });
    f.sessions.set("elsewhere", {
      sessionId: "elsewhere",
      projectRoot: "/tmp/other",
      lastModified: 1,
    });
    await expect(adopt("elsewhere")).resolves.toMatchObject({ category: "stale-resume" });
    expect(f.resumeIdentities.get("sdk-session-1")?.octantSessionId).toBe(sessionId);
    await acquired.close();
  });

  it("lets only one of two threads adopting the same session at once take it up", async () => {
    const f = harness();
    f.sessions.set(outside, { sessionId: outside, projectRoot, lastModified: 50 });
    const adopt = (threadSession: string) =>
      Effect.runPromiseExit(
        f.driver.nativeSessions!.adopt({
          instanceId,
          projectRoot,
          mode: "code",
          sessionId: decodeProviderSessionId(threadSession),
          nativeSessionId: outside,
          modelId,
        }),
      );
    const [first, second] = await Promise.all([
      adopt("80000000-0000-4000-8000-000000000801"),
      adopt("80000000-0000-4000-8000-000000000802"),
    ]);
    expect([first, second].filter(Exit.isSuccess)).toHaveLength(1);
    expect(f.resumeIdentityPort.put).toHaveBeenCalledTimes(1);
    expect(String(f.resumeIdentities.get(outside)?.octantSessionId)).toBe(
      "80000000-0000-4000-8000-000000000801",
    );
  });

  it("offers a session again once an adoption the host could not record is released, and never releases another thread's", async () => {
    const f = harness();
    f.sessions.set(outside, { sessionId: outside, projectRoot, lastModified: 50 });
    await Effect.runPromise(
      f.driver.nativeSessions!.adopt({
        instanceId,
        projectRoot,
        mode: "code",
        sessionId,
        nativeSessionId: outside,
        modelId,
      }),
    );
    // Another Octant session's release leaves this claim where it is.
    await Effect.runPromise(
      f.driver.nativeSessions!.release!({
        instanceId,
        nativeSessionId: outside,
        sessionId: decodeProviderSessionId("80000000-0000-4000-8000-000000000803"),
      }),
    );
    expect(f.resumeIdentities.get(outside)?.octantSessionId).toBe(sessionId);

    await Effect.runPromise(
      f.driver.nativeSessions!.release!({ instanceId, nativeSessionId: outside, sessionId }),
    );
    expect(f.resumeIdentities.get(outside)).toBeUndefined();
    const listed = await Effect.runPromise(
      f.driver.nativeSessions!.list({ instanceId, projectRoot }),
    );
    expect(listed.sessions.map((session) => session.nativeSessionId)).toEqual([outside]);
  });

  it("carries a session over from another account's directory and takes the copy back on discard", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "octant-claude-carry-")));
    try {
      const project = join(root, "project");
      const nativeSessionId = "6f1c2e2a-3b4d-4c5e-8f90-0a1b2c3d4e5f";
      const folder = claudeProjectFolderName(project);
      await mkdir(project);
      await mkdir(join(root, "a", "projects", folder), { recursive: true });
      await mkdir(join(root, "b"));
      await writeFile(join(root, "a", "projects", folder, `${nativeSessionId}.jsonl`), "t\n");
      const directories = new Map([
        [String(otherInstanceId), join(root, "a")],
        [String(instanceId), join(root, "b")],
      ]);
      const f = harness("subscription", "current-session", {
        accountDirectory: (id) => directories.get(String(id)),
      });
      const copy = join(root, "b", "projects", folder, `${nativeSessionId}.jsonl`);

      const carried = await Effect.runPromise(
        f.driver.nativeSessions!.carry!({
          instanceId,
          fromInstanceId: otherInstanceId,
          projectRoot: project,
          nativeSessionId,
        }),
      );
      expect(carried.status).toBe("carried");
      expect(existsSync(copy)).toBe(true);
      if (carried.status === "carried") await Effect.runPromise(carried.discard());
      expect(existsSync(copy)).toBe(false);

      directories.delete(String(otherInstanceId));
      await expect(
        Effect.runPromise(
          f.driver.nativeSessions!.carry!({
            instanceId,
            fromInstanceId: otherInstanceId,
            projectRoot: project,
            nativeSessionId,
          }),
        ),
      ).resolves.toEqual({ status: "refused" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("offers no carrying without a way to find each account's directory", () => {
    expect(harness().driver.nativeSessions?.carry).toBeUndefined();
  });
});

describe("Claude exact resume", () => {
  it("cancels and joins a resume held before SDK initialization", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    const started = await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));
    const identityWrites = vi.mocked(f.resumeIdentityPort.put).mock.calls.length;
    const identityLookups = vi.mocked(f.resumeIdentityPort.lookup).mock.calls.length;
    const heldQuery = new FakeQuery("sdk-session-1", Stream.never, modelId, undefined, false);
    f.setOpenQuery((input) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          f.opens.push({ ...input, authEnvironment: { ...input.authEnvironment } });
          f.queries.push(heldQuery);
          return heldQuery;
        }),
        (query) => query.close(),
      ),
    );
    const observed: ProviderRuntimeEvent[] = [];
    const subscriber = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          observed.push(event);
        }),
      ),
    );
    const order: string[] = [];

    const resuming = Effect.runPromise(
      Effect.exit(
        acquired.connection.resume({
          sessionId,
          resumeCursor: started.resumeCursor!,
          executionPolicy: "approval-gated",
        }),
      ),
    ).then((exit) => {
      order.push("resume");
      return exit;
    });
    await vi.waitFor(() => {
      expect(f.queries).toHaveLength(2);
      expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(1);
    });
    await acquired.close().then(() => {
      order.push("close");
    });
    const resumeExit = await resuming;
    const laterResume = await Effect.runPromise(
      Effect.exit(
        acquired.connection.resume({
          sessionId,
          resumeCursor: started.resumeCursor!,
          executionPolicy: "approval-gated",
        }),
      ),
    );
    await Effect.runPromise(Fiber.join(subscriber));

    expect(order).toEqual(["resume", "close"]);
    expect(String(resumeExit)).toContain("unavailable");
    expect(String(laterResume)).toContain("unavailable");
    expect(f.resumeIdentityPort.lookup).toHaveBeenCalledTimes(identityLookups + 1);
    expect(f.resumeIdentityPort.put).toHaveBeenCalledTimes(identityWrites);
    expect(f.queries).toHaveLength(2);
    expect(heldQuery.close).toHaveBeenCalledOnce();
    expect(f.releasedEnvironments).toHaveLength(2);
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
    expect(observed).toHaveLength(0);
  });

  it("preserves the prior resume identity when an identity refresh write fails", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    const started = await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));
    vi.mocked(f.resumeIdentityPort.put).mockRejectedValueOnce(
      new Error("private identity write failure"),
    );

    const exit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.resume({
          sessionId,
          resumeCursor: started.resumeCursor!,
          executionPolicy: "approval-gated",
        }),
      ),
    );

    expect(String(exit)).toContain("provider-failed");
    expect(f.resumeIdentities.has(started.resumeCursor!.value)).toBe(true);
    expect(f.queries).toHaveLength(2);
    expect(f.queries.every((query) => query.close.mock.calls.length === 1)).toBe(true);
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
    await acquired.close();
  });

  it("reserves a duplicate resume ID before identity lookup without opening a second query", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    const started = await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));

    const identity = f.resumeIdentities.get(started.resumeCursor!.value)!;
    let releaseLookup!: (value: ClaudeResumeIdentity) => void;
    const heldLookup = new Promise<ClaudeResumeIdentity>((resolve) => {
      releaseLookup = resolve;
    });
    vi.mocked(f.resumeIdentityPort.lookup).mockImplementationOnce(async () => heldLookup);

    const resumeInput = {
      sessionId,
      resumeCursor: started.resumeCursor!,
      executionPolicy: "approval-gated" as const,
    };
    const first = Effect.runPromise(Effect.exit(acquired.connection.resume(resumeInput)));
    await vi.waitFor(() => expect(f.resumeIdentityPort.lookup).toHaveBeenCalledOnce());
    const duplicate = await Effect.runPromise(Effect.exit(acquired.connection.resume(resumeInput)));
    releaseLookup(identity);
    const resumed = await first;

    expect(String(duplicate)).toContain("protocol");
    expect(Exit.isSuccess(resumed)).toBe(true);
    expect(f.resumeIdentityPort.lookup).toHaveBeenCalledOnce();
    expect(f.sdk.findSession).toHaveBeenCalledOnce();
    expect(f.opens).toHaveLength(2);
    expect(f.queries).toHaveLength(2);
    await acquired.close();
    expect(f.queries.every((query) => query.close.mock.calls.length === 1)).toBe(true);
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
  });

  it("rejects a cross-session resume identity before SDK lookup and rolls back its reservation", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    const started = await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));
    const stored = f.resumeIdentities.get(started.resumeCursor!.value)!;
    f.resumeIdentities.set(started.resumeCursor!.value, {
      ...stored,
      octantSessionId: otherSessionId,
    });
    const releasedBeforeResume = f.releasedEnvironments.length;
    const processCallsBeforeResume = vi.mocked(f.process.probeVersion).mock.calls.length;

    const exit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.resume({
          sessionId,
          resumeCursor: started.resumeCursor!,
          executionPolicy: "approval-gated",
        }),
      ),
    );

    expect(String(exit)).toContain("stale-resume");
    expect(f.resumeIdentityPort.lookup).toHaveBeenCalledOnce();
    expect(f.sdk.findSession).not.toHaveBeenCalled();
    expect(f.opens).toHaveLength(1);
    expect(f.queries).toHaveLength(1);
    expect(f.process.probeVersion).toHaveBeenCalledTimes(processCallsBeforeResume);
    expect(f.releasedEnvironments).toHaveLength(releasedBeforeResume);
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);

    f.resumeIdentities.set(started.resumeCursor!.value, stored);
    const retried = await Effect.runPromise(
      acquired.connection.resume({
        sessionId,
        resumeCursor: started.resumeCursor!,
        executionPolicy: "approval-gated",
      }),
    );
    expect(retried.sessionId).toBe(sessionId);
    await acquired.close();
    expect(f.queries).toHaveLength(2);
    expect(f.queries.every((query) => query.close.mock.calls.length === 1)).toBe(true);
  });

  it("resumes Full access with the requested sandbox and drops it only on the next launch", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    try {
      const started = await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "full-access",
          fullAccessSandbox: true,
        }),
      );
      if (started.resumeCursor === undefined) throw new Error("Missing resume cursor");
      await Effect.runPromise(acquired.connection.stop(sessionId));
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId,
          resumeCursor: started.resumeCursor,
          executionPolicy: "full-access",
          fullAccessSandbox: true,
        }),
      );
      expect(f.opens[1]?.sandbox?.enabled).toBe(true);
      await Effect.runPromise(acquired.connection.stop(sessionId));
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId,
          resumeCursor: started.resumeCursor,
          executionPolicy: "full-access",
          fullAccessSandbox: false,
        }),
      );
      expect(f.opens[2]?.sandbox).toBeUndefined();
    } finally {
      await acquired.close();
    }
  });

  it("opens a resumed session's first turn with the task list Claude stored for it", async () => {
    const accountDirectory = await mkdtemp(join(tmpdir(), "octant-claude-stored-tasks-"));
    const stored = join(accountDirectory, "tasks", "sdk-session-1");
    await mkdir(stored, { recursive: true });
    const storedTask = (id: string, subject: string, status: string) =>
      JSON.stringify({ id, subject, description: "", status, blocks: [], blockedBy: [] });
    await writeFile(join(stored, "1.json"), storedTask("1", "Read the spec", "completed"));
    await writeFile(join(stored, "2.json"), storedTask("2", "Write the test", "in_progress"));
    const f = harness("subscription", "current-session", { configDirectory: accountDirectory });
    const acquired = await acquire(f.driver);
    try {
      const started = await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      await Effect.runPromise(acquired.connection.stop(sessionId));
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId,
          resumeCursor: started.resumeCursor!,
          executionPolicy: "approval-gated",
        }),
      );
      const turnEvents = Effect.runPromise(
        Stream.runCollect(
          Stream.unwrap(acquired.connection.subscribe).pipe(
            Stream.filter((event) => event.sessionId === sessionId),
            Stream.takeUntil((event) => event.kind === "completed"),
          ),
        ),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "go on", attachments: [], tools: [] }),
      );
      await f.queries.at(-1)!.emit(completed("sdk-session-1"));

      const panel = [...(await turnEvents)].flatMap((event) =>
        event.kind === "task-progress"
          ? [`${event.status} ${event.summary}`]
          : event.kind === "task-list"
            ? [`list of ${event.taskIds.length}`]
            : [],
      );
      expect(panel).toEqual(["completed Read the spec", "in-progress Write the test", "list of 2"]);
    } finally {
      await acquired.close();
      await rm(accountDirectory, { recursive: true, force: true });
    }
  });

  it("resumes after driver recreation using injected identity, exact SDK root, and explicit ID", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    const started = await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));
    await acquired.close();
    const recreated = await acquire(f.makeDriver());

    const wrong = await Effect.runPromise(
      Effect.exit(
        recreated.connection.resume({
          sessionId,
          resumeCursor: { driverKind: "codex", value: "sdk-session-1" },
          executionPolicy: "approval-gated",
        }),
      ),
    );
    expect(String(wrong)).toContain("stale-resume");

    const resumed = await Effect.runPromise(
      recreated.connection.resume({
        sessionId,
        resumeCursor: started.resumeCursor!,
        executionPolicy: "plan",
      }),
    );
    expect(resumed.resumeCursor).toEqual({
      driverKind: "claude",
      value: "sdk-session-1",
      binding: { instanceId, sessionId, projectRoot, mode: "code", modelId },
    });
    expect(f.sdk.findSession).toHaveBeenCalledWith({
      sessionId: "sdk-session-1",
      projectRoot,
    });
    expect(f.opens.at(-1)).toMatchObject({
      projectRoot,
      model: modelId,
      executionPolicy: "plan",
      resumeSessionId: "sdk-session-1",
    });
    expect(f.opens.at(-1)).not.toHaveProperty("continue");
    expect(f.resumeIdentityPort.lookup).toHaveBeenCalledWith(
      {
        providerInstanceId: instanceId,
        sdkSessionId: "sdk-session-1",
      },
      expect.any(AbortSignal),
    );
    expect(f.resumeIdentityPort.put).toHaveBeenCalledWith(
      {
        providerInstanceId: instanceId,
        octantSessionId: sessionId,
        sdkSessionId: "sdk-session-1",
        projectRoot,
        modelId,
        authentication: "subscription",
      },
      expect.any(AbortSignal),
    );
    expect(JSON.stringify([...f.resumeIdentities.values()])).not.toContain("secret");
    await recreated.close();
  });

  it("refuses to reopen a session recorded for another mode before looking up its identity", async () => {
    const f = harness();
    const work = await acquire(f.driver, "work");
    const started = await Effect.runPromise(
      work.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(work.connection.stop(sessionId));
    await work.close();
    expect(started.resumeCursor?.binding?.mode).toBe("work");
    const code = await acquire(f.driver, "code");

    const exit = await Effect.runPromise(
      Effect.exit(
        code.connection.resume({
          sessionId,
          resumeCursor: started.resumeCursor!,
          executionPolicy: "approval-gated",
        }),
      ),
    );

    expect(String(exit)).toContain("stale-resume");
    expect(f.resumeIdentityPort.lookup).not.toHaveBeenCalled();
    expect(f.opens).toHaveLength(1);
    await code.close();
  });

  it("resumes a session on the model its thread was switched to and records that model", async () => {
    const f = harness();
    const observed = f.runtimeRegistry.observedState(instanceId);
    const firstModel = observed?.models[0];
    if (observed === undefined || firstModel === undefined) throw new Error("no observed model");
    const switchedModelId = "claude-opus" as ProviderModelId;
    f.runtimeRegistry.setObservedState({
      ...observed,
      models: [...observed.models, { ...firstModel, id: switchedModelId, displayName: "Opus" }],
    });
    const acquired = await acquire(f.driver);
    const started = await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));

    await Effect.runPromise(
      acquired.connection.resume({
        sessionId,
        resumeCursor: started.resumeCursor!,
        executionPolicy: "approval-gated",
        modelId: switchedModelId,
      }),
    );

    expect(f.opens.at(-1)).toMatchObject({
      model: switchedModelId,
      resumeSessionId: "sdk-session-1",
    });
    expect(f.resumeIdentities.get("sdk-session-1")?.modelId).toBe(switchedModelId);
    await acquired.close();
  });

  it("fails closed for missing identity/history and mismatched root or auth source", async () => {
    const f = harness("subscription");
    const acquired = await acquire(f.driver);
    const unknown = await Effect.runPromise(
      Effect.exit(
        acquired.connection.resume({
          sessionId,
          resumeCursor: { driverKind: "claude", value: "most-recent" },
          executionPolicy: "approval-gated",
        }),
      ),
    );
    expect(String(unknown)).toContain("stale-resume");
    expect(f.sdk.findSession).not.toHaveBeenCalled();

    const started = await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));

    const wrongAuth = await acquire(f.makeDriver("api-key"));
    const authMismatch = await Effect.runPromise(
      Effect.exit(
        wrongAuth.connection.resume({
          sessionId: otherSessionId,
          resumeCursor: started.resumeCursor!,
          executionPolicy: "approval-gated",
        }),
      ),
    );
    expect(String(authMismatch)).toContain("stale-resume");
    expect(f.opens).toHaveLength(1);
    await wrongAuth.close();

    const wrongRootScope = await Effect.runPromise(Scope.make());
    const wrongRoot = await Effect.runPromise(
      f.driver
        .acquire({ instanceId, projectRoot: "/tmp/different-project" })
        .pipe(Effect.provideService(Scope.Scope, wrongRootScope)),
    );
    const rootMismatch = await Effect.runPromise(
      Effect.exit(
        wrongRoot.resume({
          sessionId: otherSessionId,
          resumeCursor: started.resumeCursor!,
          executionPolicy: "approval-gated",
        }),
      ),
    );
    expect(String(rootMismatch)).toContain("stale-resume");
    await Effect.runPromise(Scope.close(wrongRootScope, Exit.void));

    f.sessions.delete(started.resumeCursor!.value);
    const missing = await Effect.runPromise(
      Effect.exit(
        acquired.connection.resume({
          sessionId: otherSessionId,
          resumeCursor: started.resumeCursor!,
          executionPolicy: "approval-gated",
        }),
      ),
    );
    expect(String(missing)).toContain("stale-resume");
    await acquired.close();
  });

  it("resumes a conversation the runtime leaves out of its list, as after a plan is approved", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    const started = await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));
    const { value: sdkSessionId } = started.resumeCursor!;
    f.sessions.delete(sdkSessionId);
    const sessionMessages = vi.fn(() =>
      Effect.succeed([{ type: "user", message: { role: "user", content: "Plan the move" } }]),
    );
    Object.assign(f.sdk, { sessionMessages });

    const resumed = await Effect.runPromise(
      acquired.connection.resume({
        sessionId,
        resumeCursor: started.resumeCursor!,
        executionPolicy: "approval-gated",
      }),
    );
    expect(resumed.resumeCursor?.value).toBe(sdkSessionId);
    expect(sessionMessages).toHaveBeenCalledWith({ sessionId: sdkSessionId, projectRoot });
    await acquired.close();
  });

  it("rejects a resumed query that initializes with a different SDK session identity", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    const started = await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));
    f.setOpenQuery((input) =>
      Effect.acquireRelease(
        Effect.succeed(new FakeQuery("wrong-sdk-session", undefined, input.model)),
        (query) => query.close(),
      ),
    );
    const exit = await Effect.runPromise(
      Effect.exit(
        acquired.connection.resume({
          sessionId: otherSessionId,
          resumeCursor: started.resumeCursor!,
          executionPolicy: "approval-gated",
        }),
      ),
    );
    expect(String(exit)).toMatch(/stale-resume|protocol/);
    expect(f.resumeIdentities.has("wrong-sdk-session")).toBe(false);
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
    await acquired.close();
  });
});

describe("Claude account sign-in", () => {
  it("never hands a leftover helper envelope to an API-key launch as its key", async () => {
    const f = harness("api-key");
    vi.mocked(f.credentialResolver.resolve).mockResolvedValue(
      JSON.stringify({ kind: "claude-helper-sign-in" }),
    );
    const acquired = await acquire(f.driver);
    try {
      const exit = await Effect.runPromiseExit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      expect(String(exit)).toContain("Claude API-key credential is missing.");
    } finally {
      await acquired.close();
    }
    expect(f.opens).toHaveLength(0);
  });

  it("never sets CLAUDE_CODE_OAUTH_TOKEN on a default subscription confined Plan launch", async () => {
    const f = harness("subscription");
    const acquired = await acquire(f.driver, "chat");
    try {
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
      );
    } finally {
      await acquired.close();
    }

    expect(f.opens[0]?.authEnvironment.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    expect(JSON.stringify(f.opens[0]?.authEnvironment)).not.toContain("CLAUDE_CODE_OAUTH_TOKEN");
  });

  it("never sets CLAUDE_CODE_OAUTH_TOKEN on an isolated account launch", async () => {
    const accountDirectory = "/Users/example/.claude-accounts/work";
    const f = harness("subscription", "current-session", { configDirectory: accountDirectory });
    const acquired = await acquire(f.driver, "chat");
    try {
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
      );
    } finally {
      await acquired.close();
    }

    expect(f.opens[0]?.authEnvironment.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    expect(f.opens[0]?.authEnvironment.CLAUDE_CONFIG_DIR).toBe(accountDirectory);
  });

  it("refuses a Plan launch whose sign-in cannot be read inside the Plan sandbox", async () => {
    const accountDirectory = "/Users/example/.claude-accounts/work";
    const f = harness("subscription", "current-session", { configDirectory: accountDirectory });
    vi.mocked(f.process.probeSubscription).mockReturnValue(Effect.succeed("unauthenticated"));
    const acquired = await acquire(f.driver, "chat");
    try {
      const exit = await Effect.runPromiseExit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
      );
      expect(String(exit)).toContain(
        "Claude could not read this account's sign-in inside the Plan sandbox.",
      );
    } finally {
      await acquired.close();
    }
    // The check ran inside the confinement the launch would have used, and
    // nothing was launched on a sign-in the sandbox could not read.
    expect(vi.mocked(f.process.probeSubscription).mock.calls[0]?.[2]).toEqual({
      projectRoot,
      executionPolicy: "plan",
    });
    expect(f.opens).toHaveLength(0);
  });

  it("checks sign-in outside the sandbox for a launch Octant does not confine", async () => {
    const f = harness();
    vi.mocked(f.process.probeSubscription).mockReturnValue(Effect.succeed("unauthenticated"));
    const acquired = await acquire(f.driver);
    try {
      const exit = await Effect.runPromiseExit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      expect(String(exit)).toContain("Claude authentication is required.");
    } finally {
      await acquired.close();
    }
    expect(vi.mocked(f.process.probeSubscription).mock.calls[0]?.[2]).toBeUndefined();
    expect(f.opens).toHaveLength(0);
  });

  it("refuses a file tool that names the login keychain folder, even from inside the Project", async () => {
    const f = harness();
    const acquired = await acquire(f.driver);
    try {
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
      );
      const open = f.opens[0]!;
      const signal = new AbortController().signal;
      // The harness judges confinement by prefix, so this path counts as
      // inside the Project, the way the real file would for a Project that
      // contains the home folder. It resolves to the login keychain file.
      const keychainThroughProject = `${projectRoot}/../..${claudeLoginKeychainPath()}`;
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Read",
          input: { file_path: keychainThroughProject },
          toolUseId: "read-keychain",
          signal,
        }),
      ).resolves.toMatchObject({ behavior: "deny" });
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Read",
          input: { file_path: `${projectRoot}/README.md` },
          toolUseId: "read-project-file",
          signal,
        }),
      ).resolves.toEqual({ behavior: "allow" });
    } finally {
      await acquired.close();
    }
  });

  it("refuses a Plan turn whose isolated account directory is inside the checkout", async () => {
    const f = harness("subscription", "current-session", {
      configDirectory: `${projectRoot}/.claude-accounts/work`,
    });
    const acquired = await acquire(f.driver, "chat");
    try {
      const exit = await Effect.runPromiseExit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
      );
      expect(String(exit)).toContain("overlaps the checkout");
    } finally {
      await acquired.close();
    }
    expect(f.opens).toHaveLength(0);
  });

  it("refuses a Plan turn whose account directory uses .. to land inside the checkout", async () => {
    const f = harness("subscription", "current-session", {
      configDirectory: `${projectRoot}/.claude-accounts/work/../../new-state`,
    });
    const acquired = await acquire(f.driver, "chat");
    try {
      const exit = await Effect.runPromiseExit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
      );
      expect(String(exit)).toContain("overlaps the checkout");
    } finally {
      await acquired.close();
    }
    expect(f.opens).toHaveLength(0);
  });

  it("refuses a Plan turn whose isolated account directory is an ancestor of the checkout", async () => {
    const f = harness("subscription", "current-session", { configDirectory: "/tmp" });
    const acquired = await acquire(f.driver, "chat");
    try {
      const exit = await Effect.runPromiseExit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
      );
      expect(String(exit)).toContain("overlaps the checkout");
    } finally {
      await acquired.close();
    }
    expect(f.opens).toHaveLength(0);
  });

  it("resumes an isolated Claude account from that account's directory", async () => {
    const accountDirectory = "/Users/example/.claude-accounts/work";
    const f = harness("subscription", "current-session", { configDirectory: accountDirectory });
    const acquired = await acquire(f.driver, "chat");
    const started = await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));
    await acquired.close();
    const recreated = await acquire(f.makeDriver(), "chat");
    await Effect.runPromise(
      recreated.connection.resume({
        sessionId,
        resumeCursor: started.resumeCursor!,
        executionPolicy: "plan",
      }),
    );
    expect(f.sdk.findSession).toHaveBeenCalledWith({
      sessionId: "sdk-session-1",
      projectRoot,
      configDirectory: accountDirectory,
    });
    await recreated.close();
  });

  it.each([
    { rate_limits_available: false, rate_limits: null },
    { rate_limits_available: true, rate_limits: null },
  ])("keeps a subscription's cold process reading unavailable: %j", async (payload) => {
    const subscription = harness("subscription", "current-session");
    subscription.setOpenQuery(() =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const query = new FakeQuery("sdk-cold-usage");
          query.readPlanUsage.mockReturnValue(Effect.succeed(payload));
          subscription.queries.push(query);
          return query;
        }),
        (query) => query.close(),
      ),
    );
    const facts = subscription.driver.contextFacts;
    if (facts === undefined) throw new Error("Claude exposes context facts.");
    const result = await Effect.runPromise(
      Effect.scoped(Effect.result(facts.observeServiceLimits({ instanceId, onDemand: true }))),
    );
    expect(result._tag === "Failure" ? result.failure : undefined).toMatchObject({
      category: "unavailable",
      message: "Claude plan usage is unavailable.",
    });
    expect(subscription.queries[0]?.readPlanUsage).toHaveBeenCalledOnce();
  });

  it("reads plan usage from the Claude process only on request and never for an API-key account", async () => {
    const subscription = harness("subscription", "current-session", {
      configDirectory: "/Users/example/.claude",
    });
    subscription.setOpenQuery(() =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const query = new FakeQuery("sdk-usage-1");
          query.readPlanUsage.mockReturnValue(
            Effect.succeed({
              rate_limits_available: true,
              rate_limits: {
                five_hour: { utilization: 50, resets_at: "2026-10-11T17:00:00.000Z" },
              },
            }),
          );
          subscription.queries.push(query);
          return query;
        }),
        (query) => query.close(),
      ),
    );
    const facts = subscription.driver.contextFacts;
    expect(facts).toBeDefined();
    // The schedule and the Chat send path ask without `onDemand`. The reading
    // starts a `claude` process, so that question is answered without one.
    const unasked = await Effect.runPromise(
      Effect.scoped(Effect.result(facts!.observeServiceLimits({ instanceId }))),
    );
    expect(unasked._tag === "Failure" ? unasked.failure : undefined).toMatchObject({
      category: "unavailable",
    });
    expect(subscription.queries).toHaveLength(0);

    const limits = await Effect.runPromise(
      Effect.scoped(facts!.observeServiceLimits({ instanceId, onDemand: true })),
    );
    expect(limits.rateLimitWindows).toEqual([
      expect.objectContaining({ window: "five_hour", utilization: 0.5 }),
    ]);
    expect(subscription.queries[0]?.readPlanUsage).toHaveBeenCalledOnce();

    const apiKey = harness("api-key", "current-session", {
      configDirectory: "/Users/example/.claude-accounts/api",
    });
    const apiFacts = apiKey.driver.contextFacts;
    const exit = await Effect.runPromise(
      Effect.scoped(Effect.result(apiFacts!.observeServiceLimits({ instanceId, onDemand: true }))),
    );
    expect(exit._tag).toBe("Failure");
    if (exit._tag === "Failure") {
      expect(exit.failure).toMatchObject({
        category: "unsupported",
        message: "Plan limits do not apply.",
      });
    }
    expect(apiKey.queries).toHaveLength(0);
    expect(apiKey.credentialResolver.resolve).not.toHaveBeenCalled();
  });
});

describe("compacting a Claude session", () => {
  const compactionId = "c0000000-0000-4000-8000-000000000710";
  const settle = () => new Promise((done) => setTimeout(done, 20));

  async function compactingSession(options: { readonly compactAnnounced?: boolean } = {}) {
    const f = harness("subscription", "current-session", options);
    const acquired = await acquire(f.driver, "work");
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const events: ProviderRuntimeEvent[] = [];
    const subscription = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          events.push(event);
        }),
      ),
    );
    await settle();
    const compact = acquired.connection.compact;
    if (compact === undefined) throw new Error("The Claude connection compacts.");
    const query = f.queries.at(-1);
    if (query === undefined) throw new Error("The session opened a query.");
    return {
      f,
      query,
      events,
      compact: () => Effect.runPromise(compact({ sessionId, compactionId })),
      close: async () => {
        await Effect.runPromise(Fiber.interrupt(subscription));
        await acquired.close();
      },
      send: (prompt: string) =>
        Effect.runPromise(
          acquired.connection.send({ sessionId, prompt, attachments: [], tools: [] }),
        ),
    };
  }

  it("reports compaction in every mode only when the runtime announces its command", async () => {
    const announced = harness();
    const probed = await Effect.runPromise(Effect.scoped(announced.driver.probe({ instanceId })));
    expect(probed.capabilities.sessionCompaction).toEqual({
      chat: "supported",
      work: "supported",
      code: "supported",
    });
    const silent = harness("subscription", "current-session", { compactAnnounced: false });
    const unannounced = await Effect.runPromise(Effect.scoped(silent.driver.probe({ instanceId })));
    expect(unannounced.capabilities.sessionCompaction).toEqual({
      chat: "unavailable",
      work: "unavailable",
      code: "unavailable",
    });
  });

  it("sends the runtime's own command and reports the cut as requested before answering", async () => {
    const session = await compactingSession();
    const result = session.compact();
    await settle();
    expect(session.query.compactionRequests).toHaveBeenCalledOnce();
    expect(session.query.sent).toEqual([]);
    await session.query.emit({ kind: "status", sessionId: "sdk-session-1", status: "compacting" });
    await session.query.emit({
      kind: "compaction",
      sessionId: "sdk-session-1",
      trigger: "manual",
      preTokens: 48_000,
      postTokens: 6_000,
    });
    await session.query.emit({
      kind: "status",
      sessionId: "sdk-session-1",
      status: null,
      compactResult: "success",
    });

    await expect(result).resolves.toEqual({
      kind: "compacted",
      tokensBefore: 48_000,
      tokensAfter: 6_000,
    });
    expect(session.events.filter((event) => event.kind === "context-compacted")).toEqual([
      expect.objectContaining({ trigger: "requested", tokensBefore: 48_000, tokensAfter: 6_000 }),
    ]);
    await session.close();
  });

  it("compacts right after a finished turn on the same session and still reports the cut", async () => {
    const session = await compactingSession();
    await session.send("first");
    await session.query.emit(completed("sdk-session-1"));
    await settle();
    const result = session.compact();
    await settle();
    await session.query.emit({
      kind: "compaction",
      sessionId: "sdk-session-1",
      trigger: "manual",
      preTokens: 12_000,
      postTokens: 2_000,
    });
    await session.query.emit({
      kind: "status",
      sessionId: "sdk-session-1",
      status: null,
      compactResult: "success",
    });
    await expect(result).resolves.toEqual({
      kind: "compacted",
      tokensBefore: 12_000,
      tokensAfter: 2_000,
    });
    expect(session.events.map((event) => event.kind).slice(-2)).toEqual([
      "completed",
      "context-compacted",
    ]);
    await session.close();
  });

  it("settles when the status says success before the boundary arrives and no result follows", async () => {
    const session = await compactingSession();
    const result = session.compact();
    await settle();
    await session.query.emit({
      kind: "status",
      sessionId: "sdk-session-1",
      status: null,
      compactResult: "success",
    });
    await session.query.emit({
      kind: "compaction",
      sessionId: "sdk-session-1",
      trigger: "manual",
      preTokens: 9_000,
      postTokens: 1_500,
    });
    await expect(result).resolves.toEqual({
      kind: "compacted",
      tokensBefore: 9_000,
      tokensAfter: 1_500,
    });
    expect(session.events.filter((event) => event.kind === "context-compacted")).toEqual([
      expect.objectContaining({ trigger: "requested" }),
    ]);
    await session.close();
  });

  it("reports a /compact the person typed into the session as the runtime's own, not a requested one", async () => {
    const session = await compactingSession();
    await session.send("/compact");
    await session.query.emit({
      kind: "compaction",
      sessionId: "sdk-session-1",
      trigger: "manual",
      preTokens: 20_000,
    });
    await session.query.emit(completed("sdk-session-1"));
    await settle();
    expect(session.events.filter((event) => event.kind === "context-compacted")).toEqual([
      expect.objectContaining({ trigger: "automatic" }),
    ]);
    await session.close();
  });

  it("refuses a turn while its compaction is pending", async () => {
    const session = await compactingSession();
    const result = session.compact();
    await settle();
    await expect(session.send("too soon")).rejects.toThrow(/Claude is compacting this session/);
    expect(session.query.sent).toEqual([]);
    await session.query.emit({
      kind: "status",
      sessionId: "sdk-session-1",
      status: null,
      compactResult: "failed",
    });
    await expect(result).resolves.toMatchObject({ kind: "failed" });
    await session.close();
  });

  it("counts a compaction the closing result confirms when no status came", async () => {
    const session = await compactingSession();
    const result = session.compact();
    await settle();
    await session.query.emit({
      kind: "compaction",
      sessionId: "sdk-session-1",
      trigger: "manual",
      preTokens: 30_000,
    });
    await session.query.emit(completed("sdk-session-1"));
    await expect(result).resolves.toEqual({ kind: "compacted", tokensBefore: 30_000 });
    await session.close();
  });

  it("records a compaction Claude reports as failed as one that may have changed the session", async () => {
    const session = await compactingSession();
    const result = session.compact();
    await settle();
    await session.query.emit({
      kind: "status",
      sessionId: "sdk-session-1",
      status: null,
      compactResult: "failed",
    });
    await expect(result).resolves.toEqual({
      kind: "failed",
      message: "Claude did not finish compacting the session.",
      sessionMayHaveChanged: true,
    });
    await session.close();
  });

  it("answers a compaction the session is stopped in the middle of as one that may have changed it", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "work");
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const compact = acquired.connection.compact;
    if (compact === undefined) throw new Error("The Claude connection compacts.");
    const result = Effect.runPromise(compact({ sessionId, compactionId }));
    await settle();
    await Effect.runPromise(acquired.connection.stop(sessionId));
    await expect(result).resolves.toMatchObject({ kind: "failed", sessionMayHaveChanged: true });
    await acquired.close();
  });

  it("refuses an install that does not announce the command, without sending it", async () => {
    const session = await compactingSession({ compactAnnounced: false });
    await expect(session.compact()).resolves.toEqual({
      kind: "refused",
      reason: "runtime-version-unsupported",
    });
    expect(session.query.compactionRequests).not.toHaveBeenCalled();
    await session.close();
  });

  it("refuses while a turn runs on the session", async () => {
    const session = await compactingSession();
    await session.send("keep going");
    await expect(session.compact()).resolves.toEqual({ kind: "refused", reason: "turn-running" });
    expect(session.query.compactionRequests).not.toHaveBeenCalled();
    await session.close();
  });

  it("reports a compaction the runtime ran by itself inside a turn as automatic", async () => {
    const session = await compactingSession();
    await session.send("keep going");
    await session.query.emit({
      kind: "compaction",
      sessionId: "sdk-session-1",
      trigger: "auto",
      preTokens: 150_000,
      postTokens: 20_000,
    });
    await session.query.emit(completed("sdk-session-1"));
    await settle();
    expect(session.events.filter((event) => event.kind === "context-compacted")).toEqual([
      expect.objectContaining({
        trigger: "automatic",
        tokensBefore: 150_000,
        tokensAfter: 20_000,
      }),
    ]);
    await session.close();
  });
});

describe("Claude background work", () => {
  const sdk = "sdk-session-1";
  const backgroundStarted: ClaudeDecodedMessage = {
    kind: "task",
    sessionId: sdk,
    subtype: "task_started",
    taskId: "bash-1",
    background: true,
    description: "npm test",
  };
  const backgroundEnded: ClaudeDecodedMessage = {
    kind: "task",
    sessionId: sdk,
    subtype: "task_notification",
    taskId: "bash-1",
    status: "completed",
    summary: "npm test finished",
  };
  const state = (value: "idle" | "running"): ClaudeDecodedMessage => ({
    kind: "session-state",
    sessionId: sdk,
    state: value,
  });
  const text = (value: string): ClaudeDecodedMessage => ({
    kind: "stream-event",
    sessionId: sdk,
    event: { kind: "text-delta", index: 0, text: value },
  });

  async function startTurn(
    options: {
      readonly executionPolicy?: "approval-gated" | "full-access";
      readonly runtimeTurnsPerTurn?: () => number;
      readonly strict?: boolean;
    } = {},
  ) {
    const f = harness(
      "subscription",
      "current-session",
      options.runtimeTurnsPerTurn === undefined
        ? {}
        : { runtimeTurnsPerTurn: options.runtimeTurnsPerTurn },
    );
    const acquired = await acquire(f.driver, "code");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: options.executionPolicy ?? "approval-gated",
        strict: options.strict ?? false,
      }),
    );
    const seen: ProviderRuntimeEvent[] = [];
    const collected = Effect.runPromise(
      Stream.runForEach(
        Stream.unwrap(acquired.connection.subscribe).pipe(
          Stream.filter((event) => event.sessionId === sessionId),
          Stream.takeUntil((event) =>
            ["completed", "failed", "interrupted", "waiting"].includes(event.kind),
          ),
        ),
        (event) => Effect.sync(() => seen.push(event)),
      ),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "run the tests", attachments: [], tools: [] }),
    );
    const query = f.queries[0]!;
    await query.emit(state("running"));
    return { acquired, query, seen, collected };
  }

  it("counts what the runtime's own turn used on top of the person's turn it folds into", async () => {
    const { acquired, query, seen, collected } = await startTurn();
    const costing = (costUsd: number): ClaudeDecodedMessage => {
      const result = completed(sdk);
      if (result.kind !== "result") throw new Error("expected a result");
      return { ...result, costUsd };
    };
    await query.emit(backgroundStarted);
    await query.emit(costing(0.02));
    await query.emit(state("idle"));
    await query.emit(backgroundEnded);
    await query.emit(state("running"));
    await query.emit(costing(0.01));
    await query.emit(state("idle"));
    await collected;

    const usage = seen.filter((event) => event.kind === "usage");
    expect(usage.at(-1)).toMatchObject({ inputTokens: 6, outputTokens: 10, costUsd: 0.03 });
    await acquired.close();
  });

  it("holds the person's turn while a background command runs and folds the runtime's own turn into it", async () => {
    const { acquired, query, seen, collected } = await startTurn();
    await query.emit(backgroundStarted);
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    // The command still runs, so the person's turn is not over.
    expect(seen.some((event) => event.kind === "completed")).toBe(false);

    await query.emit(backgroundEnded);
    await query.emit(state("running"));
    await query.emit(text("The tests passed."));
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    await collected;

    const kinds = seen.map((event) => event.kind);
    expect(kinds.filter((kind) => kind === "completed")).toHaveLength(1);
    const started = kinds.indexOf("runtime-turn-started");
    expect(started).toBeGreaterThan(kinds.lastIndexOf("task-progress"));
    expect(kinds.indexOf("text-delta")).toBeGreaterThan(started);
    expect(seen.find((event) => event.kind === "runtime-turn-started")).toMatchObject({
      trigger: "background-task",
    });
    expect(seen.filter((event) => event.kind === "task-progress")).toEqual([
      expect.objectContaining({ status: "in-progress", summary: "npm test" }),
      expect.objectContaining({ status: "completed", summary: "npm test finished" }),
    ]);
    const sequences = seen.map((event) => event.sequence);
    expect(sequences).toEqual([...sequences].sort((a, b) => a - b));
    expect(new Set(sequences).size).toBe(sequences.length);
    await acquired.close();
  });

  it("holds the person's turn while a workflow runs and shows its agents as child runs under the Workflow call", async () => {
    const { acquired, query, seen, collected } = await startTurn();
    await query.emit({
      kind: "stream-event",
      sessionId: sdk,
      event: {
        kind: "content-start",
        index: 0,
        content: {
          kind: "tool-use",
          toolUseId: "toolu-workflow",
          toolName: "Workflow",
          input: { script: "export const meta = { name: 'review' }" },
        },
      },
    });
    await query.emit({
      kind: "task",
      sessionId: sdk,
      subtype: "task_started",
      taskId: "workflow-1",
      toolUseId: "toolu-workflow",
      background: true,
      workflow: { name: "review" },
      description: "Review the change",
    });
    await query.emit({
      kind: "tool-results",
      sessionId: sdk,
      results: [{ toolUseId: "toolu-workflow", isError: false }],
    });
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    expect(seen.some((event) => event.kind === "completed")).toBe(false);

    await query.emit({
      kind: "task",
      sessionId: sdk,
      subtype: "task_progress",
      taskId: "workflow-1",
      toolUseId: "toolu-workflow",
      description: "Review the change",
      usage: { totalTokens: 10, toolUses: 1, durationMs: 5 },
      workflow: { agents: [{ index: 0, label: "read the diff", state: "done" }] },
    });
    await query.emit({
      kind: "task",
      sessionId: sdk,
      subtype: "task_notification",
      taskId: "workflow-1",
      toolUseId: "toolu-workflow",
      status: "completed",
      summary: "Dynamic workflow completed",
    });
    await query.emit(state("running"));
    await query.emit(text("The review is done."));
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    await collected;

    const children = seen.filter((event) => event.kind === "child-agent-activity");
    const workflowCall = seen.find((event) => event.kind === "tool-start");
    if (workflowCall?.kind !== "tool-start") throw new Error("Expected the Workflow call");
    expect(children).toEqual([
      expect.objectContaining({ childAgentId: workflowCall.toolCallId, status: "starting" }),
      expect.objectContaining({
        childAgentId: `${workflowCall.toolCallId}:agent-0`,
        parentChildAgentId: workflowCall.toolCallId,
        status: "completed",
      }),
      expect.objectContaining({ childAgentId: workflowCall.toolCallId, status: "completed" }),
    ]);
    expect(seen.filter((event) => event.kind === "completed")).toHaveLength(1);
    expect(seen.find((event) => event.kind === "runtime-turn-started")).toMatchObject({
      trigger: "background-task",
    });
    await acquired.close();
  });

  it("stops the runtime's turns and its background work when the person stops the held turn", async () => {
    const { acquired, query, seen, collected } = await startTurn();
    await query.emit(backgroundStarted);
    await query.emit(completed(sdk));
    await query.emit(state("idle"));

    await Effect.runPromise(acquired.connection.interrupt(sessionId));
    await collected;

    expect(seen.at(-1)).toMatchObject({ kind: "interrupted" });
    expect(seen.some((event) => event.kind === "completed")).toBe(false);
    // The idle runtime had no turn to abort; its process, and the command in
    // it, ended with the session.
    expect(query.interrupt).not.toHaveBeenCalled();
    expect(query.close).toHaveBeenCalled();
    await acquired.close();
  });

  it("steers a message the person sends into the held turn and waits for its answer", async () => {
    const { acquired, query, seen, collected } = await startTurn();
    await query.emit(backgroundStarted);
    await query.emit(completed(sdk));
    await query.emit(state("idle"));

    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "also lint", attachments: [], tools: [] }),
    );
    expect(
      await Effect.runPromise(acquired.connection.steer!({ sessionId, message: "and format" })),
    ).toBe("steered");
    expect(query.sent).toEqual(["run the tests", "also lint", "and format"]);
    // The steered message keeps the turn held even once the command ends.
    await query.emit(backgroundEnded);
    expect(seen.some((event) => event.kind === "completed")).toBe(false);
    await query.emit(state("running"));
    await query.emit(text("Linted."));
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    await collected;

    expect(seen.find((event) => event.kind === "runtime-turn-started")).toMatchObject({
      trigger: "person-message",
    });
    expect(seen.filter((event) => event.kind === "completed")).toHaveLength(1);
    await acquired.close();
  });

  it("refuses a message with images while the turn is held, rather than dropping its images", async () => {
    const { acquired, query } = await startTurn();
    await query.emit(backgroundStarted);
    await query.emit(completed(sdk));
    await query.emit(state("idle"));

    const refused = await Effect.runPromise(
      Effect.flip(
        acquired.connection.send({
          sessionId,
          prompt: "what is this?",
          attachments: [
            {
              attachmentId: "attachment-1",
              displayName: "screen.png",
              mediaType: "image/png",
              bytes: new Uint8Array([137, 80, 78, 71]),
            },
          ] as never,
          tools: [],
        }),
      ),
    );
    expect(refused).toMatchObject({
      category: "unavailable",
      message: expect.stringContaining("Send the images once the turn ends"),
    });
    expect(query.sent).toEqual(["run the tests"]);
    await acquired.close();
  });

  it("labels and counts a turn background work starts after the person steered into a runtime turn already open", async () => {
    const { acquired, query, seen, collected } = await startTurn({ runtimeTurnsPerTurn: () => 2 });
    await query.emit(backgroundStarted);
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    await query.emit(backgroundEnded);
    await query.emit(state("running"));
    await query.emit(text("Reading the results."));
    // The runtime's own turn is open when the person's message arrives.
    expect(
      await Effect.runPromise(acquired.connection.steer!({ sessionId, message: "and format" })),
    ).toBe("steered");
    await query.emit({ ...backgroundStarted, taskId: "bash-2" });
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    await query.emit({ ...backgroundEnded, taskId: "bash-2" });
    await query.emit(state("running"));
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    // A third wake would pass the limit of two, so the turn ends there.
    await query.emit({ ...backgroundStarted, taskId: "bash-3" });
    await query.emit(state("running"));
    await query.emit(completed(sdk));
    await collected;

    expect(
      seen
        .filter((event) => event.kind === "runtime-turn-started")
        .map((event) => (event.kind === "runtime-turn-started" ? event.trigger : undefined)),
    ).toEqual(["background-task", "background-task"]);
    expect(seen.filter((event) => event.kind === "completed")).toHaveLength(1);
    await acquired.close();
  });

  it("steers a message directly into an active turn while keeping its app tools, and refuses once the session is idle", async () => {
    const { acquired, query, collected } = await startTurn();
    expect(
      await Effect.runPromise(
        acquired.connection.steer!({ sessionId, message: "handle QA emails from the lead" }),
      ),
    ).toBe("steered");
    expect(query.sent).toEqual(["run the tests", "handle QA emails from the lead"]);
    await query.emit(text("Noted."));
    await query.emit(completed(sdk));
    // Folded steer: no follow-on turn starts, so idle releases the held completion.
    await query.emit(state("idle"));
    await collected;
    expect(
      await Effect.runPromise(acquired.connection.steer!({ sessionId, message: "too late" })),
    ).toBe("unsupported");
    await acquired.close();
  });

  it("holds completion when a late active-turn steer runs as a follow-on person-message turn instead of closing the session", async () => {
    for (const outlivesTurn of [false, true]) {
      const f = harness("subscription", "current-session");
      const acquired = await acquire(f.driver, "code");
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          outlivesTurn,
        }),
      );
      const seen: ProviderRuntimeEvent[] = [];
      const collected = Effect.runPromise(
        Stream.runForEach(
          Stream.unwrap(acquired.connection.subscribe).pipe(
            Stream.filter((event) => event.sessionId === sessionId),
            Stream.takeUntil((event) =>
              ["completed", "failed", "interrupted", "waiting"].includes(event.kind),
            ),
          ),
          (event) => Effect.sync(() => seen.push(event)),
        ),
      );
      await Effect.runPromise(
        acquired.connection.send({
          sessionId,
          prompt: "run the tests",
          attachments: [],
          tools: [],
        }),
      );
      const query = f.queries[0]!;
      await query.emit(state("running"));
      expect(
        await Effect.runPromise(
          acquired.connection.steer!({ sessionId, message: "also verify OTP" }),
        ),
      ).toBe("steered");
      // Result #1 arrives before the steer is consumed: must hold, not complete or close.
      await query.emit(text("First reply."));
      await query.emit(completed(sdk));
      expect(seen.some((event) => event.kind === "completed")).toBe(false);
      expect(query.close).not.toHaveBeenCalled();

      // The SDK drain loop starts turn #2 for the steered message as person-message.
      await query.emit(state("running"));
      await query.emit(text("Verified OTP."));
      await query.emit(completed(sdk));
      if (!outlivesTurn) {
        await query.emit(state("idle"));
      }
      await collected;

      expect(
        seen
          .filter((event) => event.kind === "runtime-turn-started")
          .map((event) => (event.kind === "runtime-turn-started" ? event.trigger : undefined)),
      ).toEqual(["person-message"]);
      expect(seen.filter((event) => event.kind === "completed")).toHaveLength(1);
      expect(query.close).not.toHaveBeenCalled();
      await acquired.close();
    }
  });

  it("refuses active-turn steering when the runtime has not reported session-state", async () => {
    const f = harness("subscription", "current-session");
    const acquired = await acquire(f.driver, "code");
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "run the tests", attachments: [], tools: [] }),
    );
    expect(
      await Effect.runPromise(acquired.connection.steer!({ sessionId, message: "steer now" })),
    ).toBe("unsupported");
    await acquired.close();
  });

  it("refuses active-turn steering while a result is settling context usage, and holds across a stale idle once UserPromptSubmit confirms a steer turn", async () => {
    const { acquired, query, seen, collected } = await startTurn();
    query.settlingResult = true;
    expect(
      await Effect.runPromise(acquired.connection.steer!({ sessionId, message: "during settle" })),
    ).toBe("unsupported");
    expect(query.sent).toEqual(["run the tests"]);

    query.settlingResult = false;
    expect(
      await Effect.runPromise(acquired.connection.steer!({ sessionId, message: "raced steer" })),
    ).toBe("steered");
    // Simulate the race where the SDK already emitted result #1 + idle before reading the steer,
    // then fired UserPromptSubmit for the steer while result #1 was still in flight.
    query.lastSteerStartedTurn?.();
    await query.emit(text("First reply."));
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    expect(seen.some((event) => event.kind === "completed")).toBe(false);
    expect(query.close).not.toHaveBeenCalled();

    await query.emit(state("running"));
    await query.emit(text("Steered reply."));
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    await collected;

    expect(
      seen
        .filter((event) => event.kind === "runtime-turn-started")
        .map((event) => (event.kind === "runtime-turn-started" ? event.trigger : undefined)),
    ).toEqual(["person-message"]);
    expect(seen.filter((event) => event.kind === "completed")).toHaveLength(1);
    expect(query.close).not.toHaveBeenCalled();
    await acquired.close();
  });

  it("ignores a late UserPromptSubmit hook whose follow-on turn already opened via running inside a held turn with background work", async () => {
    const { acquired, query, seen, collected } = await startTurn({ runtimeTurnsPerTurn: () => 2 });
    await query.emit(backgroundStarted);
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    await query.emit(backgroundEnded);
    await query.emit(state("running"));
    await query.emit(text("Reading the results."));
    expect(
      await Effect.runPromise(acquired.connection.steer!({ sessionId, message: "late steer" })),
    ).toBe("steered");
    await query.emit({ ...backgroundStarted, taskId: "bash-2" });
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    // The runtime opens the follow-on turn via `running` before firing `UserPromptSubmit`.
    await query.emit(state("running"));
    query.lastSteerStartedTurn?.();
    await query.emit(text("Answered steer."));
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    // A subsequent background wake must still open as `background-task` and count against the limit.
    await query.emit({ ...backgroundEnded, taskId: "bash-2" });
    await query.emit(state("running"));
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    await collected;

    expect(
      seen
        .filter((event) => event.kind === "runtime-turn-started")
        .map((event) => (event.kind === "runtime-turn-started" ? event.trigger : undefined)),
    ).toEqual(["background-task", "background-task"]);
    expect(seen.filter((event) => event.kind === "completed")).toHaveLength(1);
    await acquired.close();
  });

  it("ends the person's turn once the runtime has started as many turns of its own as the person allows", async () => {
    const { acquired, query, seen, collected } = await startTurn({ runtimeTurnsPerTurn: () => 3 });
    await query.emit(backgroundStarted);
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    // A watch that keeps reporting wakes the model on every line.
    for (let line = 0; line < 20; line += 1) {
      await query.emit(state("running"));
      await query.emit(completed(sdk));
      await query.emit(state("idle"));
    }
    await collected;

    expect(seen.filter((event) => event.kind === "runtime-turn-started")).toHaveLength(3);
    expect(seen.at(-1)).toMatchObject({ kind: "completed" });
    expect(query.close).toHaveBeenCalled();
    await acquired.close();
  });

  it("goes on when Claude announces itself again after a wake or a steer", async () => {
    const { acquired, query, seen, collected } = await startTurn();
    await query.emit(initialized(sdk));
    await query.emit(backgroundStarted);
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    await query.emit(backgroundEnded);
    // The announcement comes before the runtime says it is running.
    await query.emit(initialized(sdk));
    await query.emit(state("running"));
    await query.emit(text("The tests passed."));
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    await collected;

    expect(seen.filter((event) => event.kind === "runtime-turn-started")).toHaveLength(1);
    expect(seen.at(-1)).toMatchObject({ kind: "completed" });
    await acquired.close();
  });

  it.each([
    ["another session", initialized("another-session")],
    ["another version", initialized(sdk, projectRoot, modelId, "2.1.300")],
  ])("ends the session when a later announcement names %s", async (_what, announcement) => {
    const { acquired, query, seen, collected } = await startTurn();
    await query.emit(announcement);
    await collected;
    expect(seen.at(-1)).toMatchObject({
      kind: "failed",
      failure: { category: "protocol", message: expect.stringContaining("Octant stopped it") },
    });
    await acquired.close();
  });

  it("accepts a later announcement from another folder only where the gate would let Claude work there", async () => {
    const outside = initialized(sdk, "/somewhere/else");
    const working = await startTurn({ executionPolicy: "full-access" });
    await working.query.emit(outside);
    await working.query.emit(completed(sdk));
    await working.query.emit(state("idle"));
    await working.collected;
    expect(working.seen.at(-1)).toMatchObject({ kind: "completed" });
    await working.acquired.close();

    const strict = await startTurn({ strict: true });
    await strict.query.emit(outside);
    await strict.collected;
    expect(strict.seen.at(-1)).toMatchObject({ kind: "failed" });
    await strict.acquired.close();
  });

  it("counts no runtime turns at Full access", async () => {
    const { acquired, query, seen, collected } = await startTurn({
      executionPolicy: "full-access",
      runtimeTurnsPerTurn: () => 3,
    });
    await query.emit(backgroundStarted);
    await query.emit(completed(sdk));
    await query.emit(state("idle"));
    for (let line = 0; line < 20; line += 1) {
      await query.emit(state("running"));
      await query.emit(completed(sdk));
      await query.emit(state("idle"));
    }
    expect(seen.filter((event) => event.kind === "runtime-turn-started")).toHaveLength(20);
    expect(seen.some((event) => event.kind === "completed")).toBe(false);
    await query.emit(backgroundEnded);
    await query.emit(state("idle"));
    await collected;
    expect(seen.at(-1)).toMatchObject({ kind: "completed" });
    await acquired.close();
  });

  it("completes a turn without background work as soon as the runtime's result arrives", async () => {
    const { acquired, query, seen, collected } = await startTurn();
    await query.emit(completed(sdk));
    await collected;
    expect(seen.map((event) => event.kind)).toEqual(["usage", "completed"]);
    await acquired.close();
  });

  describe("in a session the host keeps past its turn", () => {
    async function startKeptTurn(
      executionPolicy: ProviderExecutionPolicy = "approval-gated",
      mode: "work" | "code" = "code",
    ) {
      const f = harness();
      const acquired = await acquire(f.driver, mode);
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy,
          outlivesTurn: true,
        }),
      );
      const seen: ProviderRuntimeEvent[] = [];
      // Subscribes before it returns, as a turn runner does before it sends.
      const follow = async () => {
        const scope = Effect.runSync(Scope.make());
        const events = await Effect.runPromise(Scope.provide(acquired.connection.subscribe, scope));
        const done = Effect.runPromise(
          Stream.runForEach(
            events.pipe(
              Stream.filter((event) => event.sessionId === sessionId),
              Stream.takeUntil((event) =>
                ["completed", "failed", "interrupted", "waiting"].includes(event.kind),
              ),
            ),
            (event) => Effect.sync(() => seen.push(event)),
          ).pipe(Effect.ensuring(Scope.close(scope, Exit.void))),
        );
        return { done };
      };
      const collected = (await follow()).done;
      await Effect.runPromise(
        acquired.connection.send({
          sessionId,
          prompt: "start the dev server",
          attachments: [],
          tools: [],
        }),
      );
      const query = f.queries[0]!;
      await query.emit(state("running"));
      const watched = acquired.connection.backgroundWork?.(sessionId);
      const reported: ProviderBackgroundWork[] = [];
      watched?.watch((work) => reported.push(work));
      return { acquired, query, seen, collected, follow, watched, reported, open: f.opens[0]! };
    }

    it.each(["code", "work"] as const)(
      "keeps a background task's lifecycle through the person's next turn in a %s thread, so its progress and end still map",
      async (mode) => {
        const { acquired, query, seen, collected, follow } = await startKeptTurn(
          "approval-gated",
          mode,
        );
        await query.emit(backgroundStarted);
        await query.emit(completed(sdk));
        await query.emit(state("idle"));
        await collected;
        const started = seen.find((event) => event.kind === "task-progress");

        // The person sends while the dev server from the last turn still runs.
        const next = (await follow()).done;
        const before = seen.length;
        await Effect.runPromise(
          acquired.connection.send({
            sessionId,
            prompt: "check the logs",
            attachments: [],
            tools: [],
          }),
        );
        await query.emit(state("running"));
        await query.emit({
          kind: "task",
          sessionId: sdk,
          subtype: "task_progress",
          taskId: "bash-1",
          description: "npm test",
          usage: { totalTokens: 0, toolUses: 0, durationMs: 5_000 },
        });
        await query.emit(backgroundEnded);
        await query.emit(completed(sdk));
        await query.emit(state("idle"));
        await next;

        const turn = seen.slice(before);
        expect(turn.filter((event) => event.kind === "failed")).toEqual([]);
        expect(turn.at(-1)).toMatchObject({ kind: "completed" });
        // Both reports name the row the task's start opened.
        const rows = turn.flatMap((event) =>
          event.kind === "task-progress" ? [event.taskId] : [],
        );
        expect(rows.length).toBeGreaterThanOrEqual(2);
        expect(new Set(rows)).toEqual(
          new Set([started?.kind === "task-progress" ? started.taskId : "missing"]),
        );
        await acquired.close();
      },
    );

    it("answers none of a runtime-started turn's tool calls until the host attaches a turn to it", async () => {
      const { acquired, query, collected, follow, open } = await startKeptTurn("full-access");
      await query.emit(backgroundStarted);
      await query.emit(completed(sdk));
      await query.emit(state("idle"));
      await collected;

      await query.emit(backgroundEnded);
      await query.emit(state("running"));
      let answered = false;
      const decision = open
        .preToolUse({
          sessionId: sdk,
          projectRoot,
          toolName: "Bash",
          input: { command: "rm -rf build" },
          toolUseId: "runtime-bash",
          signal: new AbortController().signal,
        })
        .then((value) => {
          answered = true;
          return value;
        });
      await new Promise((resolve) => setTimeout(resolve, 20));
      // Full access would allow it unasked, but the host has not admitted the turn.
      expect(answered).toBe(false);

      const runtimeTurn = (await follow()).done;
      await Effect.runPromise(acquired.connection.attachRuntimeTurn!(sessionId));
      await expect(decision).resolves.toMatchObject({ behavior: "allow" });
      await query.emit(completed(sdk));
      await runtimeTurn;
      await acquired.close();
    });

    it("completes cleanly when a late UserPromptSubmit hook arrives after a kept-session follow-on turn already opened via running", async () => {
      const { acquired, query, seen, collected, follow } = await startKeptTurn();
      expect(
        await Effect.runPromise(acquired.connection.steer!({ sessionId, message: "late steer" })),
      ).toBe("steered");
      await query.emit(completed(sdk));
      await query.emit(state("idle"));
      await collected;

      // The CLI emits `running` before dequeuing the steer and firing `UserPromptSubmit`.
      await query.emit(state("running"));
      query.lastSteerStartedTurn?.();
      await query.emit(text("Steered reply."));
      await query.emit(completed(sdk));
      await query.emit(state("idle"));

      const nextTurn = await follow();
      await Effect.runPromise(acquired.connection.attachRuntimeTurn!(sessionId));
      await nextTurn.done;
      expect(seen.at(-1)).toMatchObject({ kind: "completed" });
      await acquired.close();
    });

    it("refuses steering an open held runtime turn in a kept session while a result is settling even with background tasks", async () => {
      const { acquired, query, collected } = await startKeptTurn();
      await query.emit(backgroundStarted);
      expect(
        await Effect.runPromise(acquired.connection.steer!({ sessionId, message: "first steer" })),
      ).toBe("steered");
      await query.emit(completed(sdk));
      await query.emit(state("running"));
      query.settlingResult = true;
      expect(
        await Effect.runPromise(
          acquired.connection.steer!({ sessionId, message: "during settle" }),
        ),
      ).toBe("unsupported");
      const refusedSend = await Effect.runPromise(
        Effect.flip(
          acquired.connection.send({
            sessionId,
            prompt: "send during settle",
            attachments: [],
            tools: [],
          }),
        ),
      );
      expect(refusedSend).toMatchObject({
        category: "unavailable",
        message: "Claude is finishing the current turn. Retry once it ends.",
      });
      query.settlingResult = false;
      await query.emit(completed(sdk));
      await collected;
      await acquired.close();
    });

    it("refuses a held runtime-turn tool call when the session is stopped before the host attaches", async () => {
      const { acquired, query, collected, open } = await startKeptTurn("full-access");
      await query.emit(backgroundStarted);
      await query.emit(completed(sdk));
      await query.emit(state("idle"));
      await collected;
      await query.emit(backgroundEnded);
      await query.emit(state("running"));
      const decision = open.preToolUse({
        sessionId: sdk,
        projectRoot,
        toolName: "Bash",
        input: { command: "npm start" },
        toolUseId: "runtime-start",
        signal: new AbortController().signal,
      });
      await Effect.runPromise(acquired.connection.stop(sessionId));
      await expect(decision).resolves.toMatchObject({ behavior: "deny" });
      await acquired.close();
    });

    it("keeps a runtime-started turn that finishes before the host attaches, and reads it whole on attach", async () => {
      const { acquired, query, seen, collected, follow, watched } = await startKeptTurn();
      await query.emit(backgroundStarted);
      await query.emit(completed(sdk));
      await query.emit(state("idle"));
      await collected;
      seen.length = 0;

      await query.emit(backgroundEnded);
      await query.emit(state("running"));
      await query.emit(text("The server stopped."));
      await query.emit(completed(sdk));
      await query.emit(state("idle"));
      // Still waiting for the host, so the keeper opens a turn rather than stop it.
      expect(watched?.current()).toMatchObject({ runtimeTurnWaiting: true, ended: false });

      const runtimeTurn = (await follow()).done;
      await Effect.runPromise(acquired.connection.attachRuntimeTurn!(sessionId));
      await runtimeTurn;
      const kinds = seen.map((event) => event.kind);
      expect(kinds[0]).toBe("runtime-turn-started");
      expect(kinds).toContain("text-delta");
      expect(kinds.at(-1)).toBe("completed");
      expect(watched?.current()).toMatchObject({ runtimeTurnWaiting: false });
      expect(query.close).not.toHaveBeenCalled();
      await acquired.close();
    });

    it("completes the person's turn when the reply is done while its background command keeps running", async () => {
      const { acquired, query, seen, collected, watched } = await startKeptTurn();
      await query.emit(backgroundStarted);
      await query.emit(completed(sdk));
      await collected;
      expect(seen.at(-1)).toMatchObject({ kind: "completed" });
      expect(watched?.current()).toMatchObject({
        tasks: [{ taskId: "bash-1", description: "npm test" }],
        runtimeTurnWaiting: false,
        ended: false,
      });
      expect(query.close).not.toHaveBeenCalled();
      await acquired.close();
    });

    it("holds a turn the runtime starts by itself until the host attaches one, then reads it from its start", async () => {
      const { acquired, query, seen, collected, follow, watched, reported } = await startKeptTurn();
      await query.emit(backgroundStarted);
      await query.emit(completed(sdk));
      await query.emit(state("idle"));
      await collected;
      seen.length = 0;

      await query.emit(backgroundEnded);
      await query.emit(state("running"));
      await query.emit(text("The server stopped."));
      expect(watched?.current()).toMatchObject({ tasks: [], runtimeTurnWaiting: true });
      expect(reported.some((work) => work.runtimeTurnWaiting)).toBe(true);
      // The person cannot send into a turn the runtime is running unseen.
      await expect(
        Effect.runPromise(
          Effect.flip(
            acquired.connection.send({ sessionId, prompt: "next", attachments: [], tools: [] }),
          ),
        ),
      ).resolves.toMatchObject({ category: "unavailable" });

      const runtimeTurn = (await follow()).done;
      await Effect.runPromise(acquired.connection.attachRuntimeTurn!(sessionId));
      await query.emit(completed(sdk));
      await runtimeTurn;
      const kinds = seen.map((event) => event.kind);
      expect(kinds[0]).toBe("runtime-turn-started");
      expect(kinds).toContain("text-delta");
      expect(kinds.at(-1)).toBe("completed");
      const sequences = seen.map((event) => event.sequence);
      expect(sequences).toEqual([...sequences].sort((a, b) => a - b));
      await expect(
        Effect.runPromise(Effect.flip(acquired.connection.attachRuntimeTurn!(sessionId))),
      ).resolves.toMatchObject({ category: "protocol" });
      await acquired.close();
    });

    it("stops the background command with the session when the person stops the thread", async () => {
      const { acquired, query, collected, watched, reported } = await startKeptTurn();
      await query.emit(backgroundStarted);
      await query.emit(completed(sdk));
      await collected;
      await Effect.runPromise(acquired.connection.stop(sessionId));
      expect(query.close).toHaveBeenCalled();
      expect(reported.at(-1)).toMatchObject({ ended: true });
      expect(watched?.current().ended).toBe(true);
      await acquired.close();
    });
  });
});

describe("Claude wake-ups", () => {
  function schedule(): ProviderWakeupSchedule & {
    readonly requests: ProviderWakeupRequest[];
  } {
    const requests: ProviderWakeupRequest[] = [];
    const waiting: ProviderWakeup[] = [];
    return {
      requests,
      schedule: async (request) => {
        requests.push(request);
        const wakeup: ProviderWakeup = {
          id: `wakeup-${requests.length}`,
          schedule:
            request.kind === "delay"
              ? { kind: "delay" }
              : { kind: "cron", cron: request.cron, recurring: request.recurring },
          prompt: request.prompt,
          humanSchedule: "Once at 2026-11-14T12:05:00.000Z",
          nextFireAt: "2026-11-14T12:05:00.000Z",
          status: "pending",
        };
        waiting.push(wakeup);
        return { status: "scheduled", wakeup, clampedDelaySeconds: 300, wasClamped: false };
      },
      list: async () => waiting,
      cancel: async (id) =>
        waiting.some((wakeup) => wakeup.id === id)
          ? { status: "cancelled" }
          : { status: "refused", reason: `No wake-up with id '${id}' waits in this thread.` },
      cancelDelayed: async () => 0,
    };
  }

  it("withholds the wake-up tools from a session the host keeps no schedule for", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    expect(f.opens[0]!.withheldTools).toEqual(
      expect.arrayContaining(["ScheduleWakeup", "CronCreate", "CronList", "CronDelete"]),
    );
    await acquired.close();
  });

  it("asks before a wake-up below Full access and then answers it from the thread's schedule, not the runtime's", async () => {
    const wakeups = schedule();
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
        wakeups,
      }),
    );
    const open = f.opens[0]!;
    for (const tool of ["ScheduleWakeup", "CronCreate", "CronList", "CronDelete"]) {
      expect(open.withheldTools).not.toContain(tool);
    }
    const signal = new AbortController().signal;
    const input = {
      delaySeconds: 300,
      reason: "The build runs five minutes.",
      prompt: "Check it.",
    };
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "ScheduleWakeup",
        input,
        toolUseId: "wake-1",
        signal,
      }),
    ).resolves.toEqual({ behavior: "ask" });
    expect(wakeups.requests).toEqual([]);
    const decision = open.canUseTool({
      toolName: "ScheduleWakeup",
      input,
      toolUseId: "wake-1",
      signal,
    });
    await new Promise((done) => setTimeout(done, 20));
    await Effect.runPromise(
      acquired.connection.answerApproval({ sessionId, requestId: "request-1", approved: true }),
    );
    const answered = await decision;
    // The runtime runs nothing: its scheduler never holds the wake-up.
    expect(answered.behavior).toBe("deny");
    expect(answered.behavior === "deny" ? answered.message : "").toContain(
      `"scheduledFor":${Date.parse("2026-11-14T12:05:00.000Z")}`,
    );
    expect(wakeups.requests).toEqual([
      {
        kind: "delay",
        providerToolName: "ScheduleWakeup",
        delaySeconds: 300,
        prompt: "Check it.",
        reason: "The build runs five minutes.",
      },
    ]);

    // Listing and deleting the thread's own wake-ups asks nobody.
    const listed = await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "CronList",
      input: {},
      toolUseId: "list-1",
      signal,
    });
    expect(listed.behavior === "deny" ? listed.message : "").toContain('"id":"wakeup-1"');
    const deleted = await open.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "CronDelete",
      input: { id: "wakeup-1" },
      toolUseId: "delete-1",
      signal,
    });
    expect(deleted.behavior === "deny" ? deleted.message : "").toContain(
      "Cancelled wake-up wakeup-1",
    );
    await acquired.close();
  });

  it("answers a wake-up at Full access without asking, and never offers one in Plan", async () => {
    const wakeups = schedule();
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "full-access", wakeups }),
    );
    const signal = new AbortController().signal;
    const created = await f.opens[0]!.preToolUse({
      sessionId: "sdk-session-1",
      projectRoot,
      toolName: "CronCreate",
      input: { cron: "*/30 * * * *", prompt: "Look at the queue.", durable: true },
      toolUseId: "cron-1",
      signal,
    });
    expect(created.behavior === "deny" ? created.message : "").toContain('"recurring":true');
    expect(wakeups.requests).toMatchObject([
      { kind: "cron", cron: "*/30 * * * *", recurring: true, prompt: "Look at the queue." },
    ]);
    await acquired.close();

    const planWakeups = schedule();
    const plan = harness();
    const planAcquired = await acquire(plan.driver, "code");
    await Effect.runPromise(
      planAcquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: "plan",
        wakeups: planWakeups,
      }),
    );
    const planOpen = plan.opens[0]!;
    expect(planOpen.withheldTools).toBeUndefined();
    expect(planOpen.tools).not.toContain("ScheduleWakeup");
    await expect(
      planOpen.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "ScheduleWakeup",
        input: { delaySeconds: 300, prompt: "Later." },
        toolUseId: "plan-wake",
        signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    expect(planWakeups.requests).toEqual([]);
    await planAcquired.close();
  });
});

describe("Claude Code's own permission modes and sandbox outside Strict", () => {
  /** A setup that reads the person's own Claude settings, where their sandbox and rules live. */
  const readsHome = {
    subagents: false,
    webTools: false,
    skills: true,
    toolServers: false,
    hooks: false,
    projectCode: false,
  } as ProviderNativeSetup;

  async function opened(
    mode: ThreadRoute,
    executionPolicy: ProviderExecutionPolicy,
    strict: boolean,
    extra: {
      readonly autoApprove?: boolean;
      readonly fullAccessSandbox?: boolean;
      readonly nativeSetup?: ProviderNativeSetup;
    } = { nativeSetup: readsHome },
  ) {
    const f = harness();
    const acquired = await acquire(f.driver, mode);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy, strict, ...extra }),
    );
    return { f, acquired, open: f.opens[0]! };
  }

  it("maps each level onto Claude Code's own permission mode outside Strict and keeps today's under Strict", () => {
    const mode = (
      policy: ProviderExecutionPolicy,
      strict: boolean,
      octantMode: ThreadRoute = "code",
      autoApprove = false,
    ) =>
      claudeExecutionOptions(policy, autoApprove, octantMode, "darwin", strict, readsHome)
        .permissionMode;
    expect(mode("approval-gated", false)).toBe("default");
    expect(mode("auto-accept-edits", false)).toBe("acceptEdits");
    expect(mode("approval-gated", false, "work", true)).toBe("auto");
    expect(mode("full-access", false)).toBe("bypassPermissions");
    expect(mode("plan", false)).toBe("plan");
    // Strict keeps Octant's own waiver of in-root edits, so Claude runs `default`.
    expect(mode("auto-accept-edits", true)).toBe("default");
    // Chat keeps its list and Octant's gate at every Strict setting.
    expect(mode("auto-accept-edits", false, "chat")).toBe("default");
    expect(
      claudeOwnPermissions({
        strict: false,
        mode: "work",
        executionPolicy: "plan",
        setup: readsHome,
      }),
    ).toBe(false);
  });

  it("passes Claude no sandbox settings outside Strict and today's configured sandbox under Strict", async () => {
    for (const executionPolicy of ["approval-gated", "auto-accept-edits"] as const) {
      const outside = await opened("work", executionPolicy, false);
      expect(outside.open.sandbox).toBeUndefined();
      expect(outside.open.ownPermissions).toBe(true);
      await outside.acquired.close();

      const inside = await opened("work", executionPolicy, true);
      expect(inside.open.sandbox).toMatchObject({
        autoAllowBashIfSandboxed: false,
        filesystem: {
          denyRead: ["/"],
          allowRead: [projectRoot, ...claudeSandboxToolchainReads()],
          allowWrite: [projectRoot],
        },
      });
      expect(inside.open.ownPermissions).toBeUndefined();
      await inside.acquired.close();
    }
    // A Full access thread that kept its sandbox keeps Octant's outside Strict too.
    const kept = await opened("code", "full-access", false, {
      fullAccessSandbox: true,
      nativeSetup: readsHome,
    });
    expect(kept.open.sandbox).toMatchObject({ enabled: true, allowUnsandboxedCommands: false });
    await kept.acquired.close();
    expect(
      claudeOctantConfiguresSandbox({
        executionPolicy: "plan",
        fullAccessSandbox: false,
        ownPermissions: false,
        mode: "work",
        strict: false,
        sandboxPolicySelected: false,
      }),
    ).toBe(false);
  });

  it("keeps Octant's sandbox configuration under Strict, in Chat and for a chosen sandbox policy, and drops it for Work and Code outside Strict", () => {
    const configures = (input: {
      readonly mode: ThreadRoute;
      readonly strict: boolean;
      readonly sandboxPolicySelected?: boolean;
    }) =>
      claudeOctantConfiguresSandbox({
        executionPolicy: "approval-gated",
        fullAccessSandbox: false,
        ownPermissions: false,
        mode: input.mode,
        strict: input.strict,
        sandboxPolicySelected: input.sandboxPolicySelected ?? false,
      });
    expect(configures({ mode: "work", strict: false })).toBe(false);
    expect(configures({ mode: "code", strict: false })).toBe(false);
    expect(configures({ mode: "code", strict: true })).toBe(true);
    expect(configures({ mode: "chat", strict: false })).toBe(true);
    expect(configures({ mode: "code", strict: false, sandboxPolicySelected: true })).toBe(true);
  });

  it("runs on Claude's permission modes and Octant's gate with no sandbox outside Strict when the session reads none of the person's Claude settings", async () => {
    // With no setup, or only subagents and web tools on, the launch reads no
    // home settings, so the person's own rules do not load and Octant's gate
    // answers every call, with no sandbox of Octant's around the commands
    // (maintainer decision, 2026-11-21).
    for (const nativeSetup of [
      undefined,
      { ...readsHome, skills: false, subagents: true, webTools: true },
    ]) {
      const session = await opened(
        "work",
        "auto-accept-edits",
        false,
        nativeSetup === undefined ? {} : { nativeSetup },
      );
      expect(session.open.ownPermissions).toBeUndefined();
      expect(session.open.sandbox).toBeUndefined();
      await Effect.runPromise(
        session.acquired.connection.send({ sessionId, prompt: "go", attachments: [], tools: [] }),
      );
      await expect(
        session.open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Edit",
          input: { file_path: `${projectRoot}/a.ts`, old_string: "a", new_string: "b" },
          toolUseId: "edit",
          signal: new AbortController().signal,
        }),
      ).resolves.toEqual({ behavior: "allow" });
      // A command is never settled unasked: Claude's own `default` mode
      // decides it, and its ask reaches the person through `canUseTool`.
      await expect(
        session.open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Bash",
          input: { command: "touch a.ts" },
          toolUseId: "bash",
          signal: new AbortController().signal,
        }),
      ).resolves.toEqual({ behavior: "own-rules" });
      await session.acquired.close();
    }
    expect(
      claudeExecutionOptions("auto-accept-edits", false, "work", "darwin", false).permissionMode,
    ).toBe("default");
  });

  it("offers the full tool preset outside Plan and Chat with only the person's own switched-off features withheld", async () => {
    const outside = await opened("code", "approval-gated", false);
    // Skills are on in this setup; the switched-off subagents and web tools stay out.
    expect(outside.open.withheldTools).toEqual(["Agent", "Workflow", "WebSearch", "WebFetch"]);
    await outside.acquired.close();
    const inside = await opened("code", "approval-gated", true);
    expect(inside.open.withheldTools).toBeUndefined();
    for (const tool of [
      "REPL",
      "Workflow",
      "EnterWorktree",
      "ExitPlanMode",
      "ScheduleWakeup",
      "Artifact",
    ])
      expect(inside.open.tools).not.toContain(tool);
    await inside.acquired.close();
    const plan = await opened("code", "plan", false);
    expect(plan.open.withheldTools).toBeUndefined();
    expect(plan.open.tools).not.toContain("Edit");
    await plan.acquired.close();
    expect(
      claudeWithheldTools(
        { subagents: true, webTools: true, skills: true } as ProviderNativeSetup,
        false,
        false,
        false,
        false,
      ),
    ).toEqual([]);
  });

  it("leaves reads and edits to Claude's own rules outside Strict and refuses what would break a server rule", async () => {
    const { f, acquired, open } = await opened("work", "auto-accept-edits", false);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "go", attachments: [], tools: [] }),
    );
    const signal = new AbortController().signal;
    const call = (toolName: string, input: object, toolUseId: string) =>
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName,
        input,
        toolUseId,
        signal,
      });
    // A person's `deny` rule can still refuse an in-Project read or edit.
    await expect(call("Read", { file_path: `${projectRoot}/a.ts` }, "read")).resolves.toEqual({
      behavior: "own-rules",
    });
    await expect(
      call("Edit", { file_path: `${projectRoot}/a.ts`, old_string: "a", new_string: "b" }, "edit"),
    ).resolves.toEqual({ behavior: "own-rules" });
    // A command leaving Claude's sandbox keeps Octant's ask, never remembered.
    await expect(
      call("Bash", { command: "git push", dangerouslyDisableSandbox: true }, "escape"),
    ).resolves.toEqual({ behavior: "ask" });
    // A path outside the Project keeps asking below Full access.
    await expect(
      call(
        "Edit",
        { file_path: "/tmp/octant-elsewhere/a.ts", old_string: "a", new_string: "b" },
        "out",
      ),
    ).resolves.toEqual({ behavior: "ask" });
    // The mode is the server's and a wake-up never runs in this session.
    await expect(call("EnterPlanMode", {}, "plan")).resolves.toMatchObject({
      behavior: "deny",
      message: CLAUDE_LEVEL_CHANGE_REFUSAL,
    });
    await expect(
      call("ScheduleWakeup", { delaySeconds: 60, prompt: "x" }, "wake"),
    ).resolves.toMatchObject({ behavior: "deny", message: CLAUDE_WAKEUP_UNAVAILABLE });
    // An edit Claude's own rules ask about reaches the person, not Octant's waiver.
    const edit = { file_path: `${projectRoot}/a.ts`, old_string: "a", new_string: "b" };
    const approvals: ProviderRuntimeEvent[] = [];
    const subscriber = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          if (event.kind === "approval-request") approvals.push(event);
        }),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    const asked = open.canUseTool({ toolName: "Edit", input: edit, toolUseId: "edit", signal });
    await vi.waitFor(() => expect(approvals).toHaveLength(1));
    await acquired.close();
    await expect(asked).resolves.toMatchObject({ behavior: "deny" });
    await Effect.runPromise(Fiber.join(subscriber));
    expect(f.opens).toHaveLength(1);
  });

  it("keeps Octant's gate under Strict: in-root reads and Accept edits' edits run unasked", async () => {
    const { acquired, open } = await opened("work", "auto-accept-edits", true);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "go", attachments: [], tools: [] }),
    );
    const signal = new AbortController().signal;
    const call = (toolName: string, input: object, toolUseId: string) =>
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName,
        input,
        toolUseId,
        signal,
      });
    await expect(call("Read", { file_path: `${projectRoot}/a.ts` }, "read")).resolves.toEqual({
      behavior: "allow",
    });
    await expect(
      call("Edit", { file_path: `${projectRoot}/a.ts`, old_string: "a", new_string: "b" }, "edit"),
    ).resolves.toEqual({ behavior: "allow" });
    await expect(
      call("Bash", { command: "git push", dangerouslyDisableSandbox: true }, "escape"),
    ).resolves.toEqual({ behavior: "ask" });
    await acquired.close();
  });

  it("refuses a command leaving the sandbox in Plan at every Strict setting", async () => {
    const { acquired, open } = await opened("code", "plan", false);
    await Effect.runPromise(
      acquired.connection.send({ sessionId, prompt: "go", attachments: [], tools: [] }),
    );
    await expect(
      open.preToolUse({
        sessionId: "sdk-session-1",
        projectRoot,
        toolName: "Bash",
        input: { command: "ls", dangerouslyDisableSandbox: true },
        toolUseId: "plan-escape",
        signal: new AbortController().signal,
      }),
    ).resolves.toMatchObject({ behavior: "deny" });
    await acquired.close();
  });
});

describe("Claude artifacts outside Strict", () => {
  const confined = (root: string, path: string) => path.startsWith(`${root}/`);
  const refusal = (
    input: Record<string, unknown>,
    extra: { readonly strict?: boolean; readonly readOnly?: boolean } = {},
  ) =>
    claudeArtifactCallRefusal({
      stillOn: true,
      input,
      projectRoot,
      isProjectConfinedPath: confined,
      strict: false,
      ...extra,
    });

  it("offers the tool on the account's switch alone, in every mode, and never on an API key", () => {
    const offers = (
      mode: ThreadRoute,
      executionPolicy: ProviderExecutionPolicy,
      strict: boolean,
      threadChoseArtifacts = false,
      authentication: ClaudeAuthentication = "subscription",
    ) =>
      claudeOffersArtifacts({
        authentication,
        artifactDelivery: true,
        threadChoseArtifacts,
        hostTrafficDisabled: false,
        mode,
        executionPolicy,
        strict,
      });
    expect(offers("work", "approval-gated", false)).toBe(true);
    expect(offers("code", "plan", false)).toBe(true);
    expect(offers("chat", "approval-gated", false)).toBe(true);
    expect(offers("work", "approval-gated", false, true, "api-key")).toBe(false);
    // Strict keeps the thread's choice and Plan's and Chat's refusal.
    expect(offers("work", "approval-gated", true)).toBe(false);
    expect(offers("work", "approval-gated", true, true)).toBe(true);
    expect(offers("code", "plan", true, true)).toBe(false);
  });

  it("lets every action through outside Strict, refuses publishing in Chat and Plan, and keeps the publish-only rule under Strict", () => {
    expect(refusal({ action: "quickstart" })).toBeUndefined();
    expect(refusal({ action: "list" })).toBeUndefined();
    expect(refusal({ action: "read", url: "https://claude.ai/artifact/a" })).toBeUndefined();
    expect(refusal({ type_url: "https://claude.ai/types/design", title: "Hero" })).toBeUndefined();
    expect(refusal({ file_path: "/elsewhere/page.html" })).toBeUndefined();
    expect(refusal({ action: "list" }, { readOnly: true })).toBeUndefined();
    expect(refusal({ file_path: `${projectRoot}/page.html` }, { readOnly: true })).toContain(
      "only read",
    );
    expect(
      refusal({ action: "delete", url: "https://claude.ai/artifact/a" }, { readOnly: true }),
    ).toContain("only read");
    expect(refusal({ action: "list" }, { strict: true })).toContain("only to publish");
    expect(refusal({ file_path: "/elsewhere/page.html" }, { strict: true })).toContain(
      "outside the Project",
    );
    expect(
      claudeArtifactCallRefusal({
        stillOn: false,
        input: { action: "list" },
        projectRoot,
        isProjectConfinedPath: confined,
        strict: false,
      }),
    ).toContain("turned off");
  });

  it("journals a publish from a type with its account and type, and no page for a read", async () => {
    const f = harness("subscription", "current-session", { artifactDelivery: () => true });
    const acquired = await acquire(f.driver, "work");
    const published: ProviderRuntimeEvent[] = [];
    const subscription = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          if (event.kind === "tool-success") published.push(event);
        }),
      ),
    );
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "full-access",
          strict: false,
        }),
      );
      const open = f.opens[0]!;
      expect(open.tools).toContain("Artifact");
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "Design it", attachments: [], tools: [] }),
      );
      const query = f.queries[0]!;
      const run = async (toolUseId: string, input: Readonly<Record<string, string>>) => {
        await query.emit({
          kind: "stream-event",
          sessionId: "sdk-session-1",
          event: {
            kind: "content-start",
            index: 0,
            content: { kind: "tool-use", toolUseId, toolName: "Artifact", input },
          },
        });
        await expect(
          open.preToolUse({
            sessionId: "sdk-session-1",
            projectRoot,
            toolName: "Artifact",
            input,
            toolUseId,
            signal: new AbortController().signal,
          }),
        ).resolves.toEqual({ behavior: "allow" });
        await query.emit({
          kind: "tool-results",
          sessionId: "sdk-session-1",
          results: [
            {
              toolUseId,
              isError: false,
              publishedPage: { url: "https://claude.ai/artifact/hero", title: "Hero" },
            },
          ],
        });
      };
      await run("design", { type_url: "https://claude.ai/artifact-types/design", title: "Hero" });
      await run("read", { action: "read", url: "https://claude.ai/artifact/hero" });
      await vi.waitFor(() => expect(published).toHaveLength(2));
      expect(published[0]).toMatchObject({
        published: {
          url: "https://claude.ai/artifact/hero",
          account: String(instanceId),
          artifactType: "Design",
        },
      });
      expect(published[1]).not.toHaveProperty("published");
    } finally {
      await Effect.runPromise(Fiber.interrupt(subscription));
      await acquired.close();
    }
  });

  it("reads a publish's Claude artifact type from the type it names, and nothing for another action", () => {
    expect(claudeArtifactCall({ type_url: "https://claude.ai/artifact-types/slides" })).toEqual({
      publishes: true,
      artifactType: "Slides",
    });
    expect(claudeArtifactCall({ file_path: "/p/page.html" })).toEqual({ publishes: true });
    expect(claudeArtifactCall({ action: "read", url: "https://claude.ai/artifact/a" })).toEqual({
      publishes: false,
    });
    expect(claudeArtifactCall({ type_url: "not a url" })).toEqual({ publishes: true });
  });
});

describe("Claude Code on a server Project's server", () => {
  /** A placement whose server holds a transcript for any session it is asked about. */
  it("hands the thread's runtime scratch to each query, but not to a single-use session or a session on a server", async () => {
    const runtimeScratch = {
      kind: "thread",
      folder: "/tmp/octant-data/runtime-scratch/thread-1",
    } as const;
    const f = harness();
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      f.driver
        .acquire({ instanceId, projectRoot, mode: "code", runtimeScratch })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    try {
      await Effect.runPromise(
        connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      await Effect.runPromise(
        connection.start({
          sessionId: otherSessionId,
          modelId,
          executionPolicy: "approval-gated",
          singleUse: true,
        }),
      );
      expect(f.opens[0]?.runtimeScratch).toEqual(runtimeScratch);
      expect(f.opens[1]).not.toHaveProperty("runtimeScratch");
    } finally {
      await Effect.runPromise(Scope.close(scope, Exit.void));
    }

    const placed = harness("api-key");
    const { placement } = serverPlacement();
    const placedScope = await Effect.runPromise(Scope.make());
    const placedConnection = await Effect.runPromise(
      placed.driver
        .acquire({
          instanceId,
          projectRoot,
          mode: "code",
          serverPlacement: placement,
          runtimeScratch,
        })
        .pipe(Effect.provideService(Scope.Scope, placedScope)),
    );
    try {
      await Effect.runPromise(
        placedConnection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      expect(placed.opens[0]).not.toHaveProperty("runtimeScratch");
    } finally {
      await Effect.runPromise(Scope.close(placedScope, Exit.void));
    }
  });

  it("runs a turn on the runtime's default scratch when the folder it is handed is not an absolute normalized path", async () => {
    for (const folder of ["runtime-scratch/thread-1", "/tmp/octant-data/../elsewhere"]) {
      const f = harness();
      const scope = await Effect.runPromise(Scope.make());
      try {
        const connection = await Effect.runPromise(
          f.driver
            .acquire({
              instanceId,
              projectRoot,
              mode: "code",
              runtimeScratch: { kind: "thread", folder },
            })
            .pipe(Effect.provideService(Scope.Scope, scope)),
        );
        await Effect.runPromise(
          connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
        );
        expect(f.opens[0]).not.toHaveProperty("runtimeScratch");
      } finally {
        await Effect.runPromise(Scope.close(scope, Exit.void));
      }
    }
  });

  function serverPlacement() {
    const runs: Array<ReadonlyArray<string>> = [];
    const placement: ProviderServerPlacement = {
      serverName: "devbox",
      start: () => ({ status: "unreachable", message: "Not started in this test." }),
      run: async (program) => {
        runs.push(program);
        // The server holds no instruction files in this stand-in.
        if (program[2]?.startsWith("for f in") === true)
          return { status: "ran", exitCode: 0, output: "", errorOutput: "" };
        const asked = program.at(-1) ?? "";
        return {
          status: "ran",
          exitCode: 0,
          output: `${projectRoot}\n/home/build/.claude/projects/${claudeProjectFolderName(projectRoot)}/${asked}.jsonl\n`,
          errorOutput: "",
        };
      },
    };
    return { placement, runs };
  }

  async function acquirePlaced(
    driver: ReturnType<typeof makeClaudeDriver>,
    placement: ProviderServerPlacement,
  ) {
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      driver
        .acquire({ instanceId, projectRoot, mode: "code", serverPlacement: placement })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    return { connection, close: () => Effect.runPromise(Scope.close(scope, Exit.void)) };
  }

  it("a placed session reads none of this host's Claude config or instruction files", async () => {
    const configDirectory = await mkdtemp(join(tmpdir(), "octant-claude-placed-config-"));
    try {
      await writeFile(join(configDirectory, "CLAUDE.md"), "host instructions sentinel\n");
      const makeEnvironmentScope = vi.fn(() =>
        Effect.fail<ProviderFailure>({ category: "protocol", message: "host environment read" }),
      );
      const gitIdentity = vi.fn(async () => ({ name: "Host Person" }));
      const f = harness("api-key", "current-session", {
        configDirectory,
        makeEnvironmentScope,
        gitIdentity,
      });
      const { placement, runs } = serverPlacement();
      const acquired = await acquirePlaced(f.driver, placement);
      const started = await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      await Effect.runPromise(acquired.connection.stop(sessionId));
      const cursor = started.resumeCursor;
      if (cursor === undefined) throw new Error("The session reported no cursor.");
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId,
          resumeCursor: cursor,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      await Effect.runPromise(acquired.connection.stop(sessionId));
      await acquired.close();

      expect(makeEnvironmentScope).not.toHaveBeenCalled();
      expect(gitIdentity).not.toHaveBeenCalled();
      expect(f.credentialResolver.resolve).not.toHaveBeenCalled();
      // The sign-in asked about is the server login's, never this host's account.
      for (const [, environment, confinement] of vi.mocked(f.process.probeSubscription).mock
        .calls) {
        expect(environment).toEqual({});
        expect(confinement?.server).toBe(placement);
      }
      expect(f.process.probeSubscription).toHaveBeenCalledTimes(2);
      expect(f.process.probeVersion).toHaveBeenCalledWith("/opt/homebrew/bin/claude", placement);
      // The resume looked for the transcript on the server, not in this host's account.
      expect(f.sdk.findSession).not.toHaveBeenCalled();
      expect(runs.some((program) => program.at(-1) === cursor.value)).toBe(true);
      expect(f.opens).toHaveLength(2);
      for (const opened of f.opens) {
        expect(opened.serverPlacement).toBe(placement);
        expect(opened.authEnvironment).toEqual({});
        expect(opened).not.toHaveProperty("instructions");
        expect(opened).not.toHaveProperty("sandbox");
        expect(opened).not.toHaveProperty("network");
      }
      expect(f.opens[1]).toMatchObject({ resumeSessionId: cursor.value });
    } finally {
      await rm(configDirectory, { recursive: true, force: true });
    }
  });

  it("refuses a Claude Code turn on a server where Claude Code is not signed in", async () => {
    const f = harness("api-key");
    // The real process port reads `claude auth status --json` through the
    // placement; the server's login answers that it is signed out.
    vi.mocked(f.process.probeSubscription).mockImplementation(
      makeClaudeProcessLive().probeSubscription,
    );
    const statusReads: Array<ReadonlyArray<string>> = [];
    const placement: ProviderServerPlacement = {
      serverName: "devbox",
      start: () => ({ status: "unreachable", message: "Not started in this test." }),
      run: async (program) => {
        if (program.join(" ") !== "claude auth status --json") throw new Error("unexpected run");
        statusReads.push(program);
        return { status: "ran", exitCode: 1, output: '{"loggedIn":false}\n', errorOutput: "" };
      },
    };
    const acquired = await acquirePlaced(f.driver, placement);
    const refused = await Effect.runPromise(
      Effect.flip(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      ),
    );
    expect(refused).toEqual({
      category: "unauthenticated",
      message: claudeServerSignInRefusal("devbox"),
    });
    expect(refused.message).toContain("Project terminal");
    expect(statusReads).toHaveLength(1);
    // Nothing started, and no key of this host was read for it.
    expect(f.opens).toHaveLength(0);
    expect(f.credentialResolver.resolve).not.toHaveBeenCalled();
    await acquired.close();
  });

  it("gives a placed session the server's instruction files when Claude Code would not load them itself", async () => {
    const f = harness("api-key", "current-session");
    const placement: ProviderServerPlacement = {
      serverName: "devbox",
      start: () => ({ status: "unreachable", message: "Not started in this test." }),
      run: async () => ({
        status: "ran",
        exitCode: 0,
        output: "\u001eCLAUDE.md\nRun the unit tests first.\n",
        errorOutput: "",
      }),
    };
    const acquired = await acquirePlaced(f.driver, placement);
    await Effect.runPromise(
      acquired.connection.start({
        sessionId,
        modelId,
        executionPolicy: "approval-gated",
        strict: false,
      }),
    );
    await Effect.runPromise(acquired.connection.stop(sessionId));
    await acquired.close();
    expect(f.opens[0]?.instructions).toContain("CLAUDE.md:\nRun the unit tests first.");
  });

  it("refuses Claude Code on a server under Strict, before anything starts", async () => {
    const f = harness();
    const { placement } = serverPlacement();
    const acquired = await acquirePlaced(f.driver, placement);
    const refused = await Effect.runPromise(
      Effect.flip(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      ),
    );
    expect(refused).toEqual({ category: "unsupported", message: CLAUDE_SERVER_STRICT_REFUSAL });
    expect(f.process.probeVersion).not.toHaveBeenCalled();
    expect(f.opens).toHaveLength(0);
    await acquired.close();
  });

  it("runs a placed Plan turn in Claude's own plan mode, with no shell and no sandbox of Octant's", async () => {
    const f = harness("subscription", "current-session", { platform: "darwin" });
    const { placement } = serverPlacement();
    const acquired = await acquirePlaced(f.driver, placement);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "plan", strict: false }),
    );
    expect(f.opens[0]?.executionPolicy).toBe("plan");
    expect(f.opens[0]?.tools).not.toContain("Bash");
    expect(f.opens[0]).not.toHaveProperty("sandbox");
    await Effect.runPromise(acquired.connection.stop(sessionId));
    await acquired.close();
  });

  it("reports a running process during active Claude sessions and returns to stopped after they end", async () => {
    const f = harness();
    const initialProbe = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    expect(initialProbe.processState).toBe("stopped");
    expect(f.runtimeRegistry.attentionReason()).toBeUndefined();

    const acquired = await acquire(f.driver);
    await Effect.runPromise(
      acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(1);
    expect(f.runtimeRegistry.observedState(instanceId)?.processState).toBe("running");
    expect(f.runtimeRegistry.attentionReason()).toBeUndefined();

    // A probe while a session is active must keep the running process state.
    const duringTurnProbe = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    expect(duringTurnProbe.processState).toBe("running");
    expect(f.runtimeRegistry.observedState(instanceId)?.processState).toBe("running");
    expect(f.runtimeRegistry.attentionReason()).toBeUndefined();

    await Effect.runPromise(acquired.connection.stop(sessionId));
    expect(f.runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
    expect(f.runtimeRegistry.observedState(instanceId)?.processState).toBe("stopped");
    expect(f.runtimeRegistry.attentionReason()).toBeUndefined();
    await acquired.close();
  });

  it("matches the protected-file list by name for a path on the server", () => {
    const refusal = (tool: string, input: Record<string, unknown>) =>
      claudeServerFileToolSecretRefusal(tool, input, "/srv/app", true, (path) =>
        `${path}/`.startsWith("/srv/app/"),
      );
    expect(refusal("Read", { file_path: "/home/build/.codex/auth.json" })).toBe(
      CLAUDE_SERVER_PROTECTED_REFUSAL,
    );
    expect(refusal("Read", { file_path: "src/index.ts" })).toBeUndefined();
    // A search outside the Project's folders cannot be walked from here, so
    // it is refused whole; one inside them runs.
    expect(refusal("Grep", { path: "../../home/build/.codex" })).toBe(CLAUDE_SERVER_SEARCH_REFUSAL);
    expect(refusal("Glob", { pattern: "../../home/build/**" })).toBe(CLAUDE_SERVER_SEARCH_REFUSAL);
    expect(refusal("Grep", { path: "src" })).toBeUndefined();
  });
});

describe("Claude native session history", () => {
  it("imports the person's text and the agent's replies with their tool calls named, and leaves tool results and thinking out", () => {
    expect(
      claudeSessionMessages([
        { type: "user", message: { role: "user", content: "Add a retry" } },
        {
          type: "assistant",
          message: {
            role: "assistant",
            content: [
              { type: "thinking", thinking: "plan" },
              { type: "text", text: "Adding it." },
              { type: "tool_use", id: "t1", name: "Edit", input: {} },
            ],
          },
        },
        {
          type: "user",
          message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1" }] },
        },
        { type: "system", message: { content: "compacted" } },
      ]),
    ).toEqual([
      { role: "person", text: "Add a retry" },
      { role: "agent", text: "Adding it.", tools: ["Edit"] },
    ]);
  });
});

describe("Claude in Chrome", () => {
  it("does not inspect browser profiles for a launch without an explicit Work or Code mode", async () => {
    const chromeAvailable = vi.fn(async () => true);
    const f = harness("subscription", "current-session", { chromeAvailable });
    const acquired = await acquire(f.driver);
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
          nativeSetup: {
            subagents: false,
            webTools: false,
            skills: false,
            toolServers: true,
            hooks: false,
            projectCode: false,
          },
        }),
      );
      expect(chromeAvailable).not.toHaveBeenCalled();
      expect(f.opens[0]?.chrome).toBeUndefined();
    } finally {
      await acquired.close();
    }
  });

  it.each([
    ["subscription", false, "approval-gated", true, true],
    ["subscription", false, "approval-gated", false, false],
    ["subscription", true, "approval-gated", true, false],
    ["subscription", false, "plan", true, false],
    ["api-key", false, "approval-gated", true, false],
  ] as const)(
    "checks only eligible browser launches for %s strict %s level %s MCP %s",
    async (auth, strict, executionPolicy, toolServers, expected) => {
      let inspected = 0;
      const f = harness(auth, "current-session", {
        chromeAvailable: async () => {
          inspected += 1;
          return true;
        },
      });
      const acquired = await acquire(f.driver, "code");
      try {
        await Effect.runPromise(
          acquired.connection.start({
            sessionId,
            modelId,
            executionPolicy,
            strict,
            levelChanges: true,
            nativeSetup: {
              subagents: false,
              webTools: false,
              skills: false,
              toolServers,
              hooks: false,
              projectCode: false,
            },
          }),
        );
        expect(inspected).toBe(expected ? 1 : 0);
        expect(f.opens[0]?.chrome === true).toBe(expected);
        if (expected) {
          await Effect.runPromise(
            acquired.connection.send({
              sessionId,
              prompt: "Inspect the current page",
              attachments: [],
              tools: [],
            }),
          );
          const change = acquired.connection.changeLevelInPlace;
          if (!change) throw new Error("Missing in-place level change");
          expect(
            await Effect.runPromise(change({ sessionId, change: "enter-plan" })),
          ).toMatchObject({
            status: "refused",
            reason: "Claude session does not take a level change in place.",
          });
          await Effect.runPromise(acquired.connection.stop(sessionId));
        }
      } finally {
        await acquired.close();
      }
    },
  );
});

describe("Claude Code Mode", () => {
  const baseOffer = {
    authentication: "subscription" as const,
    codeMode: true,
    runtimeVersion: "2.1.339",
    mode: "code" as const,
    executionPolicy: "approval-gated" as const,
    strict: false,
    singleUse: false,
    hostOptedOut: false,
  };

  it("offers Code Mode only outside Strict, Plan, and Chat on non-gateway accounts running Claude Code 2.1.330+", () => {
    expect(claudeOffersCodeMode(baseOffer)).toBe(true);
    expect(claudeOffersCodeMode({ ...baseOffer, authentication: "api-key" })).toBe(true);
    expect(claudeOffersCodeMode({ ...baseOffer, mode: "work" })).toBe(true);
    expect(claudeOffersCodeMode({ ...baseOffer, runtimeVersion: "2.1.330" })).toBe(true);

    expect(claudeOffersCodeMode({ ...baseOffer, codeMode: false })).toBe(false);
    expect(claudeOffersCodeMode({ ...baseOffer, authentication: "gateway" })).toBe(false);
    expect(claudeOffersCodeMode({ ...baseOffer, strict: true })).toBe(false);
    expect(claudeOffersCodeMode({ ...baseOffer, executionPolicy: "plan" })).toBe(false);
    expect(claudeOffersCodeMode({ ...baseOffer, mode: "chat" })).toBe(false);
    expect(claudeOffersCodeMode({ ...baseOffer, singleUse: true })).toBe(false);
    expect(claudeOffersCodeMode({ ...baseOffer, hostOptedOut: true })).toBe(false);
    expect(claudeOffersCodeMode({ ...baseOffer, runtimeVersion: "2.1.329" })).toBe(false);
  });

  it("requests Code Mode in openQuery when opted in outside Strict on 2.1.330+, keeps telemetry guards, respects host opt-out, and logs opt-in refusal notices", async () => {
    const diagnostics: string[] = [];
    const envScope = (extra: Record<string, string>) => () =>
      Effect.succeed({
        environment: {
          HOME: "/Users/person",
          PATH: "/usr/bin:/bin",
          DISABLE_TELEMETRY: "1",
          ...extra,
        },
        credentialMode: "subscription" as const,
      });
    const f = harness("subscription", "current-session", {
      runtimeVersion: "2.1.339",
      codeMode: () => true,
      makeEnvironmentScope: envScope({}),
      onDiagnostic: (message) => diagnostics.push(message),
    });
    const acquired = await acquire(f.driver, "code");
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      expect(f.opens[0]?.codeMode).toBe(true);
      // Since 2.1.329 DISABLE_TELEMETRY no longer blocks Code Mode, so Octant
      // keeps its telemetry guard intact rather than lifting it.
      expect(f.opens[0]?.authEnvironment.DISABLE_TELEMETRY).toBe("1");

      // A code-mode-opt-in notification is logged as a diagnostic without failing the turn.
      await f.queries[0]?.emit({
        kind: "notification",
        sessionId: "sdk-session-1",
        key: "code-mode-opt-in",
        text: "Code Mode (experimental) isn't available: unsupported model.",
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(diagnostics).toContain(
        "Claude Code Mode: Code Mode (experimental) isn't available: unsupported model.",
      );
    } finally {
      await acquired.close();
    }

    // An explicit host opt-out (CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=0) suppresses Code Mode.
    const optedOutHarness = harness("subscription", "current-session", {
      runtimeVersion: "2.1.339",
      codeMode: () => true,
      makeEnvironmentScope: envScope({ CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: "0" }),
    });
    const optedOutAcquired = await acquire(optedOutHarness.driver, "code");
    try {
      await Effect.runPromise(
        optedOutAcquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      expect(optedOutHarness.opens[0]?.codeMode).toBeUndefined();
    } finally {
      await optedOutAcquired.close();
    }

    // Under Strict or on an older CLI, Code Mode is never requested.
    const strictHarness = harness("subscription", "current-session", {
      runtimeVersion: "2.1.339",
      codeMode: () => true,
    });
    const strictAcquired = await acquire(strictHarness.driver, "code");
    try {
      await Effect.runPromise(
        strictAcquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: true,
        }),
      );
      expect(strictHarness.opens[0]?.codeMode).toBeUndefined();
    } finally {
      await strictAcquired.close();
    }

    const oldCliHarness = harness("subscription", "current-session", {
      runtimeVersion: "2.1.325",
      codeMode: () => true,
    });
    const oldAcquired = await acquire(oldCliHarness.driver, "code");
    try {
      await Effect.runPromise(
        oldAcquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      expect(oldCliHarness.opens[0]?.codeMode).toBeUndefined();
    } finally {
      await oldAcquired.close();
    }
  });

  it("preserves a one-shot grant at Full access outside Strict when a native ask rule still invokes canUseTool for REPL or inner tools, opening exactly one approval", async () => {
    const f = harness("subscription", "current-session", {
      runtimeVersion: "2.1.339",
      codeMode: () => true,
    });
    const acquired = await acquire(f.driver, "code");
    const approvals: Array<{
      readonly requestId: string;
      readonly action: string;
      readonly description: string;
      readonly toolCallId?: string;
    }> = [];
    const subscription = Effect.runFork(
      Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
        Effect.sync(() => {
          if (event.kind === "approval-request") {
            approvals.push({
              requestId: event.requestId,
              action: event.action,
              description: event.description,
              ...(event.toolCallId === undefined ? {} : { toolCallId: event.toolCallId }),
            });
          }
        }),
      ),
    );
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "full-access",
          strict: false,
          nativeSetup: {
            subagents: false,
            webTools: false,
            skills: true,
            toolServers: false,
            hooks: false,
            projectCode: false,
          },
        }),
      );
      const open = f.opens[0]!;
      expect(open.codeMode).toBe(true);
      await Effect.runPromise(
        acquired.connection.send({
          sessionId,
          prompt: "Run in Code Mode",
          attachments: [],
          tools: [],
        }),
      );
      const signal = new AbortController().signal;

      // 1. REPL call allowed by PreToolUse, then asked by native `permissions.ask: ["REPL"]`.
      const replInput = { code: "await $`echo hi`.text()" };
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "REPL",
          input: replInput,
          toolUseId: "toolu_repl_ask_1",
          signal,
        }),
      ).resolves.toEqual({ behavior: "allow" });
      const replAsk = open.canUseTool({
        toolName: "REPL",
        input: replInput,
        toolUseId: "toolu_repl_ask_1",
        signal,
      });
      await vi.waitFor(() => expect(approvals).toHaveLength(1));
      expect(`${approvals[0]?.action} ${approvals[0]?.description}`).toContain("REPL");
      await Effect.runPromise(
        acquired.connection.answerApproval({
          sessionId,
          requestId: approvals[0]!.requestId,
          approved: true,
        }),
      );
      await expect(replAsk).resolves.toEqual({ behavior: "allow" });

      // Replaying the same settled toolUseId is denied.
      await expect(
        open.canUseTool({
          toolName: "REPL",
          input: replInput,
          toolUseId: "toolu_repl_ask_1",
          signal,
        }),
      ).resolves.toMatchObject({ behavior: "deny" });

      // 2. Inner toolu_cc_* Bash call allowed by PreToolUse, then asked by native `permissions.ask` and denied by the person.
      const bashInput = { command: "git push origin main" };
      await expect(
        open.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Bash",
          input: bashInput,
          toolUseId: "toolu_cc_ask_2",
          signal,
        }),
      ).resolves.toEqual({ behavior: "allow" });
      const bashAsk = open.canUseTool({
        toolName: "Bash",
        input: bashInput,
        toolUseId: "toolu_cc_ask_2",
        signal,
      });
      await vi.waitFor(() => expect(approvals).toHaveLength(2));
      expect(`${approvals[1]?.action} ${approvals[1]?.description}`).toContain("git push");
      await Effect.runPromise(
        acquired.connection.answerApproval({
          sessionId,
          requestId: approvals[1]!.requestId,
          approved: false,
        }),
      );
      await expect(bashAsk).resolves.toMatchObject({ behavior: "deny" });
    } finally {
      await Effect.runPromise(Fiber.interrupt(subscription));
      await acquired.close();
    }
  });

  it.each(["approval-gated", "auto-accept-edits"] as const)(
    "delegates REPL to Claude's own rules at %s outside Strict while still gating REPL when Claude asks and showing redacted code",
    async (executionPolicy) => {
      const f = harness("subscription", "current-session", {
        runtimeVersion: "2.1.339",
        codeMode: () => true,
      });
      const acquired = await acquire(f.driver, "code");
      const approvals: Array<{
        readonly requestId: string;
        readonly action: string;
        readonly description: string;
      }> = [];
      const subscription = Effect.runFork(
        Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
          Effect.sync(() => {
            if (event.kind === "approval-request") {
              approvals.push({
                requestId: event.requestId,
                action: event.action,
                description: event.description,
              });
            }
          }),
        ),
      );
      try {
        await Effect.runPromise(
          acquired.connection.start({
            sessionId,
            modelId,
            executionPolicy,
            strict: false,
            nativeSetup: {
              subagents: false,
              webTools: false,
              skills: true,
              toolServers: false,
              hooks: false,
              projectCode: false,
            },
          }),
        );
        const open = f.opens[0]!;
        expect(open.codeMode).toBe(true);
        expect(open.blockOnHookFailure).toBe(true);
        await Effect.runPromise(
          acquired.connection.send({
            sessionId,
            prompt: "Run in Code Mode",
            attachments: [],
            tools: [],
          }),
        );
        const signal = new AbortController().signal;
        const replInput = { code: "const out = await $`git status`.text();\nreturn out;" };
        // Outside Strict, REPL takes Claude's own permission rules (matching
        // native Claude Code and Workflow) while recording a pre-tool grant so
        // a native `permissions.ask: ["REPL"]` rule still opens an Octant
        // approval showing the script.
        await expect(
          open.preToolUse({
            sessionId: "sdk-session-1",
            projectRoot,
            toolName: "REPL",
            input: replInput,
            toolUseId: "toolu_repl_guarded_1",
            signal,
          }),
        ).resolves.toEqual({ behavior: "own-rules" });

        const decision = open.canUseTool({
          toolName: "REPL",
          input: replInput,
          toolUseId: "toolu_repl_guarded_1",
          signal,
        });
        await vi.waitFor(() => expect(approvals).toHaveLength(1));
        expect(approvals[0]?.action).toBe("REPL");
        expect(approvals[0]?.description).toContain("REPL ·");
        expect(approvals[0]?.description).toContain("git status");

        await Effect.runPromise(
          acquired.connection.answerApproval({
            sessionId,
            requestId: approvals[0]!.requestId,
            approved: false,
          }),
        );
        await expect(decision).resolves.toMatchObject({ behavior: "deny" });
      } finally {
        await Effect.runPromise(Fiber.interrupt(subscription));
        await acquired.close();
      }
    },
  );

  it("offers Code Mode at Full access even when the sandbox is kept", async () => {
    const f = harness("subscription", "current-session", {
      runtimeVersion: "2.1.341",
      codeMode: () => true,
    });
    const acquired = await acquire(f.driver, "code");
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "full-access",
          fullAccessSandbox: true,
          strict: false,
        }),
      );
      expect(f.opens[0]?.codeMode).toBe(true);
    } finally {
      await acquired.close();
    }
  });

  it("refuses resuming a Code Mode session with stale-resume before 2.1.339 when switched to Plan, Strict, or Code Mode off, while keeping its identity intact for returning", async () => {
    let codeModeEnabled = true;
    const f = harness("subscription", "current-session", {
      runtimeVersion: "2.1.335",
      codeMode: () => codeModeEnabled,
    });
    const acquired = await acquire(f.driver, "code");
    try {
      const started = await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      expect(started.resumeCursor).toBeDefined();
      const cursor = started.resumeCursor!;
      const storedBefore = await f.resumeIdentityPort.lookup(
        { providerInstanceId: instanceId, sdkSessionId: cursor.value },
        new AbortController().signal,
      );
      expect(storedBefore?.codeMode).toBe(true);
      await Effect.runPromise(acquired.connection.stop(sessionId));

      // Switching to Plan refuses with stale-resume before opening a query on 2.1.330–2.1.338.
      const planFailure = await Effect.runPromise(
        Effect.flip(
          acquired.connection.resume({
            sessionId,
            modelId,
            resumeCursor: cursor,
            executionPolicy: "plan",
            strict: false,
          }),
        ),
      );
      expect(planFailure.category).toBe("stale-resume");
      expect(planFailure.message).toMatch(/Code Mode/i);
      expect(f.opens).toHaveLength(1);

      // Switching to Strict refuses with stale-resume before opening a query.
      const strictFailure = await Effect.runPromise(
        Effect.flip(
          acquired.connection.resume({
            sessionId,
            modelId,
            resumeCursor: cursor,
            executionPolicy: "approval-gated",
            strict: true,
          }),
        ),
      );
      expect(strictFailure.category).toBe("stale-resume");
      expect(f.opens).toHaveLength(1);

      // Disabling the account switch refuses with stale-resume.
      codeModeEnabled = false;
      const offFailure = await Effect.runPromise(
        Effect.flip(
          acquired.connection.resume({
            sessionId,
            modelId,
            resumeCursor: cursor,
            executionPolicy: "approval-gated",
            strict: false,
          }),
        ),
      );
      expect(offFailure.category).toBe("stale-resume");
      expect(f.opens).toHaveLength(1);

      // Returning to an eligible posture still resumes natively because the identity was preserved.
      codeModeEnabled = true;
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId,
          modelId,
          resumeCursor: cursor,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      expect(f.opens).toHaveLength(2);
      expect(f.opens[1]?.codeMode).toBe(true);
    } finally {
      await acquired.close();
    }
  });

  it("lets Claude Code 2.1.339+ resume a Code Mode session with ordinary tools in Plan or Strict, keeping codeMode until system/init without mislabeling crashes as stale-resume", async () => {
    const f = harness("subscription", "current-session", {
      runtimeVersion: "2.1.341",
      codeMode: () => true,
    });
    const acquired = await acquire(f.driver, "code");
    try {
      const started = await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      const cursor = started.resumeCursor!;
      await Effect.runPromise(acquired.connection.stop(sessionId));

      const realOpenQuery = f.sdk.openQuery.bind(f.sdk);

      // 1. An ordinary runtime crash/EOF before system/init keeps its honest
      // `unavailable` category (never falsely labeled as permanent stale-resume)
      // while preserving `codeMode: true` on stored identity.
      let crashAfterPrompt!: () => void;
      const crashedStream = Stream.fromEffect(
        Effect.promise(
          () =>
            new Promise<void>((resolvePromise) => {
              crashAfterPrompt = resolvePromise;
            }),
        ),
      ).pipe(
        Stream.flatMap(() =>
          Stream.fail<ProviderFailure>({
            category: "provider-failed",
            message: "Claude exited unexpectedly before init.",
          }),
        ),
      );
      const crashSpy = vi.spyOn(f.sdk, "openQuery").mockImplementation((input) => {
        const resumedId = input.resumeSessionId;
        if (resumedId === undefined) return realOpenQuery(input);
        return Effect.acquireRelease(
          Effect.sync(() => {
            f.opens.push({ ...input, authEnvironment: { ...input.authEnvironment } });
            return new FakeQuery(
              resumedId,
              crashedStream,
              input.model,
              undefined,
              true,
              [],
              undefined,
              true,
              "2.1.341",
            );
          }),
          (query) => query.close(),
        );
      });
      const observedCrash: ProviderRuntimeEvent[] = [];
      const crashSub = Effect.runFork(
        Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
          Effect.sync(() => {
            observedCrash.push(event);
          }),
        ),
      );
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId,
          modelId,
          resumeCursor: cursor,
          executionPolicy: "approval-gated",
          strict: true,
        }),
      );
      crashSpy.mockRestore();
      expect(f.opens[1]?.codeMode).toBeUndefined();
      // Before system/init arrives, codeMode must still be preserved.
      expect(
        (
          await f.resumeIdentityPort.lookup(
            { providerInstanceId: instanceId, sdkSessionId: cursor.value },
            new AbortController().signal,
          )
        )?.codeMode,
      ).toBe(true);
      await Effect.runPromise(
        acquired.connection.send({
          sessionId,
          prompt: "continue in strict",
          attachments: [],
          tools: [],
        }),
      );
      crashAfterPrompt();
      await vi.waitFor(() =>
        expect(observedCrash.find((event) => event.kind === "failed")).toMatchObject({
          kind: "failed",
          failure: { category: "unavailable" },
        }),
      );
      expect(
        (
          await f.resumeIdentityPort.lookup(
            { providerInstanceId: instanceId, sdkSessionId: cursor.value },
            new AbortController().signal,
          )
        )?.codeMode,
      ).toBe(true);
      await Effect.runPromise(Fiber.interrupt(crashSub));

      // 2. Positive resume refusal (Claude initializes a different session id
      // instead of resuming the Code Mode session) surfaces stale-resume and
      // preserves `codeMode: true`.
      const wrongSessionPubSub = Effect.runSync(PubSub.unbounded<ClaudeDecodedMessage>());
      const wrongSessionSpy = vi.spyOn(f.sdk, "openQuery").mockImplementation((input) => {
        const resumedId = input.resumeSessionId;
        if (resumedId === undefined) return realOpenQuery(input);
        return Effect.acquireRelease(
          Effect.sync(() => {
            f.opens.push({ ...input, authEnvironment: { ...input.authEnvironment } });
            return new FakeQuery(
              resumedId,
              Stream.fromPubSub(wrongSessionPubSub),
              input.model,
              undefined,
              true,
              [],
              undefined,
              true,
              "2.1.341",
            );
          }),
          (query) => query.close(),
        );
      });
      const observedRefusal: ProviderRuntimeEvent[] = [];
      const refusalSub = Effect.runFork(
        Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
          Effect.sync(() => {
            observedRefusal.push(event);
          }),
        ),
      );
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId,
          modelId,
          resumeCursor: cursor,
          executionPolicy: "plan",
          strict: false,
        }),
      );
      wrongSessionSpy.mockRestore();
      await Effect.runPromise(
        acquired.connection.send({
          sessionId,
          prompt: "continue in plan",
          attachments: [],
          tools: [],
        }),
      );
      await Effect.runPromise(
        PubSub.publish(
          wrongSessionPubSub,
          initialized("fresh-session-instead", projectRoot, modelId, "2.1.341"),
        ),
      );
      await vi.waitFor(() =>
        expect(observedRefusal.find((event) => event.kind === "failed")).toMatchObject({
          kind: "failed",
          failure: { category: "stale-resume" },
        }),
      );
      expect(
        (
          await f.resumeIdentityPort.lookup(
            { providerInstanceId: instanceId, sdkSessionId: cursor.value },
            new AbortController().signal,
          )
        )?.codeMode,
      ).toBe(true);
      await Effect.runPromise(Fiber.interrupt(refusalSub));

      // 3. When Claude Code 2.1.339+ confirms the ordinary-tools resume in Plan
      // by emitting system/init with the resumed session id, codeMode is
      // cleared only once system/init arrives.
      const lazyPubSub = Effect.runSync(PubSub.unbounded<ClaudeDecodedMessage>());
      const confirmedSpy = vi.spyOn(f.sdk, "openQuery").mockImplementation((input) => {
        const resumedId = input.resumeSessionId;
        if (resumedId === undefined) return realOpenQuery(input);
        return Effect.acquireRelease(
          Effect.sync(() => {
            f.opens.push({ ...input, authEnvironment: { ...input.authEnvironment } });
            return new FakeQuery(
              resumedId,
              Stream.fromPubSub(lazyPubSub),
              input.model,
              undefined,
              true,
              [],
              undefined,
              true,
              "2.1.341",
            );
          }),
          (query) => query.close(),
        );
      });
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId,
          modelId,
          resumeCursor: cursor,
          executionPolicy: "plan",
          strict: false,
        }),
      );
      confirmedSpy.mockRestore();
      const resumedOpens = f.opens.filter((entry) => entry.resumeSessionId === cursor.value);
      expect(resumedOpens).toHaveLength(3);
      expect(resumedOpens[2]?.codeMode).toBeUndefined();
      expect(
        (
          await f.resumeIdentityPort.lookup(
            { providerInstanceId: instanceId, sdkSessionId: cursor.value },
            new AbortController().signal,
          )
        )?.codeMode,
      ).toBe(true);
      await Effect.runPromise(
        acquired.connection.send({
          sessionId,
          prompt: "make a plan",
          attachments: [],
          tools: [],
        }),
      );
      await Effect.runPromise(
        PubSub.publish(lazyPubSub, initialized(cursor.value, projectRoot, modelId, "2.1.341")),
      );
      await vi.waitFor(async () => {
        expect(
          (
            await f.resumeIdentityPort.lookup(
              { providerInstanceId: instanceId, sdkSessionId: cursor.value },
              new AbortController().signal,
            )
          )?.codeMode,
        ).toBeUndefined();
      });
      await Effect.runPromise(acquired.connection.stop(sessionId));

      // 4. Resuming that ordinary session with Code Mode eligible records
      // `codeMode: true` again on the stored identity.
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId,
          modelId,
          resumeCursor: cursor,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      expect(
        (
          await f.resumeIdentityPort.lookup(
            { providerInstanceId: instanceId, sdkSessionId: cursor.value },
            new AbortController().signal,
          )
        )?.codeMode,
      ).toBe(true);
    } finally {
      await acquired.close();
    }
  });

  it("fails a resume Claude Code refuses for Code Mode as a stale resume, even with no recorded Code Mode flag, and keeps the identity", async () => {
    // A session adopted from a terminal that ran in Code Mode records no flag,
    // so nothing refuses before launch; Claude Code's own refusal decides.
    const f = harness("subscription", "current-session", { runtimeVersion: "2.1.341" });
    const acquired = await acquire(f.driver, "code");
    try {
      const started = await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      const cursor = started.resumeCursor!;
      await Effect.runPromise(acquired.connection.stop(sessionId));
      const realOpenQuery = f.sdk.openQuery.bind(f.sdk);
      const refusalPubSub = Effect.runSync(PubSub.unbounded<ClaudeDecodedMessage>());
      const spy = vi.spyOn(f.sdk, "openQuery").mockImplementation((input) => {
        const resumedId = input.resumeSessionId;
        if (resumedId === undefined) return realOpenQuery(input);
        return Effect.acquireRelease(
          Effect.sync(
            () =>
              new FakeQuery(
                resumedId,
                Stream.fromPubSub(refusalPubSub),
                input.model,
                undefined,
                true,
                [],
                undefined,
                true,
                "2.1.341",
              ),
          ),
          (query) => query.close(),
        );
      });
      const observed: ProviderRuntimeEvent[] = [];
      const subscription = Effect.runFork(
        Stream.runForEach(Stream.unwrap(acquired.connection.subscribe), (event) =>
          Effect.sync(() => {
            observed.push(event);
          }),
        ),
      );
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId,
          modelId,
          resumeCursor: cursor,
          executionPolicy: "plan",
          strict: false,
        }),
      );
      spy.mockRestore();
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "plan it", attachments: [], tools: [] }),
      );
      await Effect.runPromise(
        PubSub.publish(refusalPubSub, {
          kind: "code-mode-resume-refused",
          sessionId: cursor.value,
          reason: "code_mode_off",
        }),
      );
      await vi.waitFor(() =>
        expect(observed.find((event) => event.kind === "failed")).toMatchObject({
          kind: "failed",
          failure: {
            category: "stale-resume",
            message: expect.stringContaining("refused to resume this session"),
          },
        }),
      );
      expect(
        await f.resumeIdentityPort.lookup(
          { providerInstanceId: instanceId, sdkSessionId: cursor.value },
          new AbortController().signal,
        ),
      ).toBeDefined();
      await Effect.runPromise(Fiber.interrupt(subscription));
    } finally {
      await acquired.close();
    }
  });

  it("reads a Code Mode notice that names a refusal as a refusal whatever its wording", async () => {
    const f = harness("subscription", "current-session", {
      runtimeVersion: "2.1.341",
      codeMode: () => true,
      onDiagnostic: () => undefined,
    });
    const acquired = await acquire(f.driver, "code");
    try {
      const started = await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      const cursor = started.resumeCursor!;
      const lookup = () =>
        f.resumeIdentityPort.lookup(
          { providerInstanceId: instanceId, sdkSessionId: cursor.value },
          new AbortController().signal,
        );
      expect((await lookup())?.codeMode).toBe(true);
      await f.queries[0]?.emit({
        kind: "notification",
        sessionId: "sdk-session-1",
        key: "code-mode-opt-in",
        text: "Code Mode (experimental) is on hold: the gateway does not offer it.",
        refused: true,
      });
      await vi.waitFor(async () => expect((await lookup())?.codeMode).toBeUndefined());
    } finally {
      await acquired.close();
    }
  });

  it("preserves app-tool setup errors during a pending ordinary-tools resume and refuses in-place Plan while Code Mode is active", async () => {
    const f = harness("subscription", "current-session", {
      runtimeVersion: "2.1.341",
      codeMode: () => true,
    });
    const acquired = await acquire(f.driver, "code");
    try {
      const started = await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
          levelChanges: true,
        }),
      );
      const cursor = started.resumeCursor!;
      await Effect.runPromise(
        acquired.connection.send({
          sessionId,
          prompt: "Active Code Mode turn",
          attachments: [],
          tools: [],
        }),
      );
      // While Code Mode is active, entering Plan in place is refused so Plan
      // relaunches cleanly on the next turn with ordinary read-only tools.
      await expect(
        Effect.runPromise(
          acquired.connection.changeLevelInPlace!({ sessionId, change: "enter-plan" }),
        ),
      ).resolves.toEqual({
        status: "refused",
        reason: "Claude session does not take a level change in place.",
      });
      await Effect.runPromise(acquired.connection.stop(sessionId));

      const realOpenQuery = f.sdk.openQuery.bind(f.sdk);
      const idlePubSub = Effect.runSync(PubSub.unbounded<ClaudeDecodedMessage>());
      const toolErrorSpy = vi.spyOn(f.sdk, "openQuery").mockImplementation((input) => {
        const resumedId = input.resumeSessionId;
        if (resumedId === undefined) return realOpenQuery(input);
        return Effect.acquireRelease(
          Effect.sync(() => {
            f.opens.push({ ...input, authEnvironment: { ...input.authEnvironment } });
            const query = new FakeQuery(
              resumedId,
              Stream.fromPubSub(idlePubSub),
              input.model,
              undefined,
              true,
              [],
              undefined,
              true,
              "2.1.341",
            );
            vi.spyOn(query, "send").mockImplementation(() =>
              Effect.fail({
                category: "protocol",
                message: "App tool transport could not connect.",
              }),
            );
            return query;
          }),
          (query) => query.close(),
        );
      });
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId,
          modelId,
          resumeCursor: cursor,
          executionPolicy: "plan",
          strict: false,
        }),
      );
      toolErrorSpy.mockRestore();
      const toolSetupFailure = await Effect.runPromise(
        Effect.flip(
          acquired.connection.send({
            sessionId,
            prompt: "use app tool",
            attachments: [],
            tools: [{ name: "octant_browser", inputSchema: { type: "object" } }],
          }),
        ),
      );
      expect(toolSetupFailure).toEqual({
        category: "protocol",
        message: "App tool transport could not connect.",
      });
    } finally {
      await acquired.close();
    }
  });

  it("keeps recorded codeMode on positive activation notice, redacts secret-shaped text, clears on refusal, and logs fallback diagnostics without onDiagnostic", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const f = harness("subscription", "current-session", {
      runtimeVersion: "2.1.339",
      codeMode: () => true,
      // Explicitly omit onDiagnostic to exercise production default logging.
    });
    const acquired = await acquire(f.driver, "code");
    try {
      const started = await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
        }),
      );
      const cursor = started.resumeCursor!;
      // Positive activation notice keeps codeMode: true and logs info (not warning).
      await f.queries[0]?.emit({
        kind: "notification",
        sessionId: "sdk-session-1",
        key: "code-mode-opt-in",
        text: "Code Mode (experimental) is on for this session.",
      });
      await vi.waitFor(() => {
        const infoLogged = logSpy.mock.calls.flat().map(String).join("\n");
        expect(infoLogged).toContain(
          "Claude Code Mode: Code Mode (experimental) is on for this session.",
        );
      });
      expect(
        (
          await f.resumeIdentityPort.lookup(
            { providerInstanceId: instanceId, sdkSessionId: cursor.value },
            new AbortController().signal,
          )
        )?.codeMode,
      ).toBe(true);

      // Refusal notice clears codeMode and redacts secret-shaped tokens before logging.
      await f.queries[0]?.emit({
        kind: "notification",
        sessionId: "sdk-session-1",
        key: "code-mode-opt-in",
        text: "Code Mode (experimental) isn't available:\nunsupported model sk-ant-secretvalue1234567890.",
      });
      await vi.waitFor(async () => {
        const updated = await f.resumeIdentityPort.lookup(
          { providerInstanceId: instanceId, sdkSessionId: cursor.value },
          new AbortController().signal,
        );
        expect(updated?.codeMode).toBeUndefined();
      });
      const logged = [...logSpy.mock.calls, ...warnSpy.mock.calls].flat().map(String).join("\n");
      expect(logged).toContain(
        "Claude Code Mode: Code Mode (experimental) isn't available: unsupported model [redacted].",
      );
      expect(logged).not.toContain("sk-ant-secretvalue1234567890");
      await Effect.runPromise(acquired.connection.stop(sessionId));

      // Because Code Mode never activated on Turn 1, resuming in Plan succeeds.
      await Effect.runPromise(
        acquired.connection.resume({
          sessionId,
          modelId,
          resumeCursor: cursor,
          executionPolicy: "plan",
          strict: false,
        }),
      );
      expect(f.opens).toHaveLength(2);
      expect(f.opens[1]?.codeMode).toBeUndefined();
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
      await acquired.close();
    }
  });

  it("keeps the in-place Plan gate active and reports failure when setPermissionMode rejects on an explicit mode mismatch", async () => {
    const f = harness("subscription", "current-session", {
      runtimeVersion: "2.1.339",
      codeMode: () => false,
    });
    const acquired = await acquire(f.driver, "code");
    try {
      await Effect.runPromise(
        acquired.connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          strict: false,
          levelChanges: true,
        }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "Plan it", attachments: [], tools: [] }),
      );
      f.queries[0]!.setPermissionMode.mockReturnValueOnce(
        Effect.fail({
          category: "protocol",
          message: "Claude kept permission mode default instead of plan.",
        }),
      );
      const changed = await Effect.runPromise(
        acquired.connection.changeLevelInPlace!({ sessionId, change: "enter-plan" }),
      );
      expect(changed).toEqual({
        status: "failed",
        reason: "Claude did not switch to plan mode.",
      });
      // Even though the runtime failed to switch modes, the host's Plan gate
      // stays latched and refuses mutating tools.
      await expect(
        f.opens[0]!.preToolUse({
          sessionId: "sdk-session-1",
          projectRoot,
          toolName: "Edit",
          input: { file_path: `${projectRoot}/a.ts` },
          toolUseId: "edit-after-failed-plan",
          signal: new AbortController().signal,
        }),
      ).resolves.toMatchObject({ behavior: "deny" });
    } finally {
      await acquired.close();
    }
  });
});

describe("Claude remembered launch checks", () => {
  const binaryPath = "/opt/homebrew/bin/claude";

  it("hands two turns of one thread the same sign-in environment, so they share a remembered answer", async () => {
    const f = harness("subscription", "current-session", {
      makeEnvironmentScope: (selected, scopeOptions) =>
        makeClaudeEnvironmentScope(selected, scopeOptions),
    });
    const acquired = await acquire(f.driver, "code");
    try {
      for (const id of [sessionId, otherSessionId]) {
        await Effect.runPromise(
          acquired.connection.start({ sessionId: id, modelId, executionPolicy: "approval-gated" }),
        );
      }
    } finally {
      await acquired.close();
    }
    const calls = vi.mocked(f.process.probeSubscription).mock.calls;
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call[2]).toBeUndefined();
      expect(call[3]).toBe(String(instanceId));
    }
    expect(claudeSignInEnvironmentDigest(calls[0]?.[1] ?? {})).toBe(
      claudeSignInEnvironmentDigest(calls[1]?.[1] ?? {}),
    );
  });

  it("names no account to remember a Plan turn's sign-in under", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    try {
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "plan" }),
      );
    } finally {
      await acquired.close();
    }
    const call = vi.mocked(f.process.probeSubscription).mock.calls[0];
    expect(call?.[2]).toMatchObject({ executionPolicy: "plan" });
    expect(call?.[3]).toBeUndefined();
  });

  it("a turn that fails as signed out forgets the sign-in, and the next send is refused before anything starts", async () => {
    const f = harness();
    const acquired = await acquire(f.driver, "code");
    try {
      const terminalEvent = Effect.runPromise(
        collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
      );
      await Effect.runPromise(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      await Effect.runPromise(
        acquired.connection.send({ sessionId, prompt: "hei", attachments: [], tools: [] }),
      );
      await f.queries[0]!.emit({
        kind: "authentication",
        sessionId: "sdk-session-1",
        authenticating: false,
        failed: true,
      });
      await expect(terminalEvent).resolves.toMatchObject({
        value: { kind: "failed", failure: { category: "unauthenticated" } },
      });
      expect(f.process.forget).toHaveBeenCalledWith(binaryPath, String(instanceId));
      expect(f.runtimeRegistry.observedState(instanceId)).toBeUndefined();

      // The account is signed out for real: the next send checks it afresh
      // and is refused before Claude Code starts.
      vi.mocked(f.process.probeSubscription).mockReturnValue(Effect.succeed("unauthenticated"));
      const opened = f.opens.length;
      const exit = await Effect.runPromiseExit(
        acquired.connection.start({
          sessionId: otherSessionId,
          modelId,
          executionPolicy: "approval-gated",
        }),
      );
      expect(String(exit)).toContain("Claude is not signed in.");
      expect(f.opens).toHaveLength(opened);
    } finally {
      await acquired.close();
    }
  });

  it("fails a turn whose runtime reports another version than the one checked, and forgets that version", async () => {
    const f = harness();
    vi.mocked(f.process.probeVersion).mockReturnValue(Effect.succeed("2.1.300"));
    const acquired = await acquire(f.driver, "code");
    try {
      const terminalEvent = Effect.runPromise(
        collectTerminal(Stream.unwrap(acquired.connection.subscribe)),
      );
      const changed =
        "Claude Code changed version while this turn started. Send the message again.";
      const started = await Effect.runPromiseExit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      expect(String(started)).toContain(changed);
      await expect(terminalEvent).resolves.toMatchObject({
        value: { kind: "failed", failure: { message: changed } },
      });
      expect(f.process.forget).toHaveBeenCalledWith(binaryPath, String(instanceId));
    } finally {
      await acquired.close();
    }
  });

  it("forgets the remembered answers when a runtime exits before it initializes", async () => {
    const f = harness();
    f.setOpenQuery(() =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const query = new FakeQuery("sdk-session-ended", Stream.empty);
          f.queries.push(query);
          return query;
        }),
        (query) => query.close(),
      ),
    );
    const acquired = await acquire(f.driver, "code");
    try {
      await Effect.runPromiseExit(
        acquired.connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      await vi.waitFor(() =>
        expect(f.process.forget).toHaveBeenCalledWith(binaryPath, String(instanceId)),
      );
    } finally {
      await acquired.close();
    }
  });

  it("checks the account afresh when the person checks it in Settings", async () => {
    const f = harness();
    await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
    expect(f.process.forget).toHaveBeenCalledWith(binaryPath, String(instanceId));
    expect(vi.mocked(f.process.forget).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(f.process.probeVersion).mock.invocationCallOrder[0] ?? 0,
    );
  });
});

describe("Claude native skills and Project-scoped commands", () => {
  it("discovers account skills during probe before any turn and scopes Project skills by nativeSetup", async () => {
    const dir = await mkdtemp(join(tmpdir(), "octant-claude-skills-"));
    const configDir = join(dir, "claude-config");
    const root = join(dir, "project");
    try {
      await mkdir(join(configDir, "skills", "account-review"), { recursive: true });
      await writeFile(
        join(configDir, "skills", "account-review", "SKILL.md"),
        "---\nname: account-review\ndescription: Account review skill\n---\nReview steps",
        "utf8",
      );
      await mkdir(join(root, ".claude", "skills", "repo-lint"), { recursive: true });
      await writeFile(
        join(root, ".claude", "skills", "repo-lint", "SKILL.md"),
        "---\nname: repo-lint\ndescription: Project lint skill\n---\nLint steps",
        "utf8",
      );

      const f = harness("subscription", "current-session", { configDirectory: configDir });
      const observation = await Effect.runPromise(Effect.scoped(f.driver.probe({ instanceId })));
      expect(observation.mentions).toEqual([
        {
          kind: "skill",
          name: "account-review",
          description: "Account review skill",
          invocation: "/",
        },
      ]);

      const baseNativeSetup: ProviderNativeSetup = {
        subagents: false,
        webTools: false,
        skills: false,
        toolServers: false,
        hooks: false,
        projectCode: false,
      };
      const skillsOnly = await Effect.runPromise(
        f.driver.listMentions!({
          instanceId,
          projectRoot: root,
          nativeSetup: { ...baseNativeSetup, skills: true, projectCode: false },
        }),
      );
      expect(skillsOnly.map((mention) => mention.name)).toEqual(["account-review"]);

      const withProject = await Effect.runPromise(
        f.driver.listMentions!({
          instanceId,
          projectRoot: root,
          nativeSetup: { ...baseNativeSetup, skills: true, projectCode: true },
        }),
      );
      expect(withProject).toEqual([
        {
          kind: "skill",
          name: "account-review",
          description: "Account review skill",
          invocation: "/",
        },
        {
          kind: "skill",
          name: "repo-lint",
          description: "Project lint skill",
          scope: "project",
          invocation: "/",
        },
      ]);

      const disabled = await Effect.runPromise(
        f.driver.listMentions!({
          instanceId,
          projectRoot: root,
          nativeSetup: { ...baseNativeSetup, skills: false, projectCode: true },
        }),
      );
      expect(disabled).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("scopes Work/Code slash commands per Project without clobbering account-wide commands and clears on empty startup list", async () => {
    const f = harness();
    const trustedSetup: ProviderNativeSetup = {
      subagents: true,
      webTools: true,
      skills: true,
      toolServers: true,
      hooks: true,
      projectCode: true,
    };
    f.runtimeRegistry.setObservedCommands(instanceId, [
      { name: "compact", description: "Account compact" },
    ]);
    let projectACommands: ReadonlyArray<{ name: string; description?: string }> = [
      { name: "deploy-a", description: "Deploy A" },
    ];
    const commandsByRoot = (root: string) =>
      root === "/tmp/project-a"
        ? projectACommands
        : [{ name: "deploy-b", description: "Deploy B" }];
    const pubsubs = new Map<string, PubSub.PubSub<ClaudeDecodedMessage>>();
    f.setOpenQuery((input) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          f.opens.push({ ...input, authEnvironment: { ...input.authEnvironment } });
          const sdkId = `sdk-${input.projectRoot}-${f.opens.length}`;
          const pubsub = Effect.runSync(PubSub.unbounded<ClaudeDecodedMessage>());
          pubsubs.set(input.projectRoot, pubsub);
          const stream = Stream.concat(
            Stream.make(initialized(sdkId, input.projectRoot, input.model)),
            Stream.fromPubSub(pubsub),
          );
          const query = new FakeQuery(sdkId, stream, input.model);
          (
            query as {
              initialization: ClaudeQueryPort["initialization"];
            }
          ).initialization = {
            ...query.initialization,
            commands: commandsByRoot(input.projectRoot),
          };
          f.queries.push(query);
          return query;
        }),
        (query) => query.close(),
      ),
    );

    const scopeA = await Effect.runPromise(Scope.make());
    const scopeB = await Effect.runPromise(Scope.make());
    const scopePlan = await Effect.runPromise(Scope.make());
    try {
      const connA = await Effect.runPromise(
        f.driver
          .acquire({ instanceId, projectRoot: "/tmp/project-a", mode: "code" })
          .pipe(Effect.provideService(Scope.Scope, scopeA)),
      );
      await Effect.runPromise(
        connA.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          nativeSetup: trustedSetup,
        }),
      );

      const connB = await Effect.runPromise(
        f.driver
          .acquire({ instanceId, projectRoot: "/tmp/project-b", mode: "code" })
          .pipe(Effect.provideService(Scope.Scope, scopeB)),
      );
      await Effect.runPromise(
        connB.start({
          sessionId: otherSessionId,
          modelId,
          executionPolicy: "approval-gated",
          nativeSetup: trustedSetup,
        }),
      );

      expect(f.runtimeRegistry.observedProjectCommands(instanceId, "/tmp/project-a")).toEqual([
        { name: "deploy-a", description: "Deploy A" },
      ]);
      expect(f.runtimeRegistry.observedProjectCommands(instanceId, "/tmp/project-b")).toEqual([
        { name: "deploy-b", description: "Deploy B" },
      ]);
      // Account-wide commands stay intact and were not overwritten by Project A or B.
      expect(f.runtimeRegistry.observedCommands(instanceId)).toEqual([
        { name: "compact", description: "Account compact" },
      ]);

      // Dynamic commands-changed update stays scoped to Project A as well.
      await Effect.runPromise(
        PubSub.publish(pubsubs.get("/tmp/project-a")!, {
          kind: "commands-changed",
          sessionId: "sdk-/tmp/project-a-1",
          commands: [{ name: "deploy-a-v2", description: "Updated deploy A" }],
        }),
      );
      await vi.waitFor(() =>
        expect(f.runtimeRegistry.observedProjectCommands(instanceId, "/tmp/project-a")).toEqual([
          { name: "deploy-a-v2", description: "Updated deploy A" },
        ]),
      );
      expect(f.runtimeRegistry.observedProjectCommands(instanceId, "/tmp/project-b")).toEqual([
        { name: "deploy-b", description: "Deploy B" },
      ]);
      expect(f.runtimeRegistry.observedCommands(instanceId)).toEqual([
        { name: "compact", description: "Account compact" },
      ]);

      // A Plan session (projectCode: false) must not overwrite the cached trusted Project commands.
      projectACommands = [];
      const planSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000705");
      const connPlan = await Effect.runPromise(
        f.driver
          .acquire({ instanceId, projectRoot: "/tmp/project-a", mode: "code" })
          .pipe(Effect.provideService(Scope.Scope, scopePlan)),
      );
      await Effect.runPromise(
        connPlan.start({
          sessionId: planSessionId,
          modelId,
          executionPolicy: "plan",
          nativeSetup: { ...trustedSetup, projectCode: false },
        }),
      );
      expect(f.runtimeRegistry.observedProjectCommands(instanceId, "/tmp/project-a")).toEqual([
        { name: "deploy-a-v2", description: "Updated deploy A" },
      ]);

      // A trusted session reporting an explicitly empty list clears stale cached Project commands.
      const clearSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000706");
      await Effect.runPromise(
        connA.start({
          sessionId: clearSessionId,
          modelId,
          executionPolicy: "approval-gated",
          nativeSetup: trustedSetup,
        }),
      );
      expect(f.runtimeRegistry.observedProjectCommands(instanceId, "/tmp/project-a")).toEqual([]);
    } finally {
      await Effect.runPromise(Scope.close(scopeA, Exit.void));
      await Effect.runPromise(Scope.close(scopeB, Exit.void));
      await Effect.runPromise(Scope.close(scopePlan, Exit.void));
    }
  });
});
