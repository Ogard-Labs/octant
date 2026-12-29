import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { managedToolAnswer } from "./managedToolAnswer";
import type { SandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import { basename, isAbsolute, join, resolve } from "node:path";
import {
  CorrelationId,
  UtcTimestamp,
  decodeProviderFailure,
  decodeProviderModelId,
  decodeProviderProbeResult,
  type ProviderExecutionPolicy,
  type ProviderFailure,
  type ProviderInputModality,
  type ProviderInstanceId,
  type ProviderOutputStopReason,
  type ProviderResumeCursor,
  type ProviderRuntimeEvent,
  type ProviderSessionId,
  type ProviderToolAnswer,
  type ProviderToolDefinition,
  type ProviderApprovalCall,
} from "@octant/contracts";
import { decidesCodeEffectsByApproval } from "@octant/domain";
import type {
  ProviderActiveSessionHandle,
  ProviderRuntimeLifecyclePort,
} from "@octant/provider-sdk/runtime-lifecycle";
import type {
  ProviderBackgroundSummarySpend,
  ProviderBackgroundSummarySpent,
  ProviderConnection,
  ProviderDriver,
  ProviderOwnChannels,
  ProviderSessionForkRequest,
} from "@octant/provider-sdk/driver";
import { OH_MY_PI_MINIMUM_VERSION } from "@octant/contracts/providers";
import { launchOwnChannels } from "./providerOwnChannels";
import {
  rejectUnsupportedFolderlessTurn,
  renderProviderTurnPrompt,
  textOnlyInputModalities,
  unsupportedThreadCapabilities,
} from "@octant/provider-sdk/thread-conformance";
import { Effect, Exit, PubSub, Scope, Stream } from "effect";
import {
  PI_BRIDGE_FILE_NAME,
  PI_PREPARED_COMPACTION_CHANNEL,
  piToolCatalogAttestation,
  type PiProcessPort,
  type PiRpcConnection,
  type PiSessionMode,
} from "./piProcess";
import {
  forkPiSession,
  makePiNativeSessions,
  piSessionLastCompaction,
  piSessionLastEntryId,
  removePiSessionFile,
} from "./piNativeSessions";
import { PiRpcFailure, type PiRpcEvent, type PiRpcResponse } from "./piRpcClient";
import { PiPromptPrediction } from "./piPromptPrediction";
import { outputStopReason } from "./outputStopReason";
import { providerApprovalCall } from "./providerApprovalCall";
import { releaseAtLeast } from "./acpProfiles";
import {
  createPiManagedToolsBridge,
  type PiManagedToolCall,
  type PiManagedToolAnswer,
  type PiManagedToolsBridge,
} from "./piManagedTools";
import {
  type ProviderDriverRuntimeRegistry,
  trackProviderProcess,
} from "./providerRuntimeRegistry";

export interface PiClientPort {
  readonly noteToolAttachments?: PiRpcConnection["rpc"]["noteToolAttachments"];
  readonly request: (
    type: string,
    fields?: Readonly<Record<string, unknown>>,
    options?: { readonly timeoutMs?: number },
  ) => Promise<PiRpcResponse>;
  readonly respondToUi: (
    id: string,
    response: {
      readonly confirmed?: boolean;
      readonly value?: string;
      readonly cancelled?: boolean;
    },
  ) => Promise<void>;
  readonly bindTools?: (
    handler: ((call: PiManagedToolCall) => Promise<PiManagedToolAnswer>) | undefined,
  ) => void;
  readonly onEvent: (listener: (event: PiRpcEvent) => void) => () => void;
}

export interface PiDriverOptions {
  readonly sandboxPolicy?: SandboxPolicySelection;
  readonly instanceId: ProviderInstanceId;
  readonly binaryPath: string;
  readonly piHome: string;
  readonly ohMyPi?: { readonly supportedVersion: string };
  readonly process: PiProcessPort;
  readonly runtimeRegistry: ProviderDriverRuntimeRegistry;
  readonly runtimeLifecycle?: ProviderRuntimeLifecyclePort;
  readonly clientFactory?: (connection: PiRpcConnection) => PiClientPort;
  readonly clock?: () => string;
  readonly correlationId?: () => string;
  readonly requestId?: () => string;
  /** Test seam for asserting bridge/process teardown ordering. */
  readonly managedToolsFactory?: typeof createPiManagedToolsBridge;
  /** The person's own Pi session folder a thread may start from; defaults to Pi's own. */
  readonly personSessionDirectory?: string;
}

interface ResumeIdentity {
  readonly root: string;
  readonly mode: PiSessionMode;
  readonly modelId: string;
  readonly tools: ReadonlyArray<ProviderToolDefinition>;
}

interface PendingApproval {
  readonly uiId: string;
  readonly toolCallId: string;
  /** The pending call, for an automatic reviewer; never published. */
  readonly call?: ProviderApprovalCall;
}

interface PiRuntime {
  readonly scope: Scope.Closeable;
  readonly client: PiClientPort;
  readonly managedTools: PiManagedToolsBridge | undefined;
  readonly version: string;
  readonly compatibility: string;
  readonly history: Map<string, string>;
  readonly bind: (
    event: (event: PiRpcEvent) => void,
    exit: () => void,
    tool: (call: PiManagedToolCall) => Promise<PiManagedToolAnswer>,
  ) => void;
  readonly detach: () => void;
  readonly close: () => Promise<void>;
  readonly isClosed: () => boolean;
}

interface SessionState {
  readonly prediction?: PiPromptPrediction;
  readonly sessionId: ProviderSessionId;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly modelId: string;
  readonly scope: Scope.Closeable;
  readonly client: PiClientPort;
  readonly removeEvent: () => void;
  readonly runtime: PiRuntime;
  readonly activeSession: ProviderActiveSessionHandle | undefined;
  completed: boolean;
  readonly approvals: Map<string, PendingApproval>;
  readonly tools: Map<
    string,
    { terminal: boolean; answered: boolean; name: string; readonly args?: unknown }
  >;
  readonly toolNames: ReadonlySet<string>;
  readonly pendingTools: Map<string, PendingPiTool>;
  readonly managedTools?: PiManagedToolsBridge;
  correlationId: CorrelationId;
  sequence: number;
  usage?: Extract<RuntimeEventWithoutEnvelope, { readonly kind: "usage" }>;
  usageIncomplete?: boolean;
  promptActive: boolean;
  /** A requested compaction is running; Pi's own compaction events then belong to it. */
  compacting?: boolean;
  /**
   * Present when this session may prepare its compaction summary ahead of
   * time: Background compaction is on, the launch's bridge hands a summary to
   * Pi, and the release is one whose hook Octant read.
   */
  readonly summaryAhead?: {
    readonly spend: ProviderBackgroundSummarySpend;
    readonly launch: PreparationLaunch;
  };
  /** Pi compacted after the last reply, so that reply's context no longer stands. */
  compactedSinceReply?: boolean;
  terminal: boolean;
  closed: boolean;
  /** The last assistant message's stop reason, when Pi reported one Octant understands. */
  outputStopReason?: ProviderOutputStopReason;
}

/** What a second Pi process needs to fork and summarize a session as its own launch would. */
interface PreparationLaunch {
  readonly modelId: string;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly fullAccessSandbox?: boolean;
  readonly strict?: boolean;
  readonly ownChannels?: ProviderOwnChannels;
  readonly blockedTools?: ReadonlyArray<string>;
}

/**
 * Where one session stands in preparing its summary for the coming
 * compaction. Any entry ends the crossing's chance to prepare; Pi's next
 * compaction clears it, so each crossing prepares at most once.
 */
type SummaryPreparation =
  | { readonly status: "refused" | "failed" | "handed-off" }
  | { readonly status: "preparing" }
  | { readonly status: "prepared"; readonly handoff: string };

interface PendingPiTool {
  readonly controller: AbortController;
  readonly resolve: (answer: PiManagedToolAnswer) => void;
}

type RuntimeEventWithoutEnvelope = ProviderRuntimeEvent extends infer RuntimeEvent
  ? RuntimeEvent extends ProviderRuntimeEvent
    ? Omit<RuntimeEvent, "instanceId" | "sessionId" | "sequence" | "correlationId" | "occurredAt">
    : never
  : never;

const capabilities = {
  streaming: "supported",
  resume: "supported",
  interruption: "supported",
  approvals: "supported",
  userQuestions: "unsupported",
  reasoning: "supported",
  usage: "supported",
  toolActivity: "supported",
  fileChanges: "unavailable",
  diffs: "unavailable",
  taskProgress: "unavailable",
  nativeChildAgents: "unsupported",
  harnessAutoReview: "unsupported",
  ...unsupportedThreadCapabilities,
  // Pi's RPC `compact` compacts the session it holds in every mode, outside a
  // turn (Pi's RPC command reference).
  sessionCompaction: {
    [THREAD_ROUTE.text]: "supported",
    [THREAD_ROUTE.folder]: "supported",
    [THREAD_ROUTE.checkout]: "supported",
  },
  // A rewound checkout thread continues a new session file copied through the
  // last kept turn's entry, as Pi's own fork writes one (`forkPiSession`);
  // the source file is never written.
  sessionRollback: "supported",
  // Not promised before the probe reads the release.
  backgroundCompaction: "unavailable",
} as const;
const MAX_REMEMBERED_TOOL_CALLS = 256;
/** Pi's interface requests that expect no answer (`RpcExtensionUIRequest` in Pi's RPC types). */
const PI_UNANSWERED_UI_METHODS: ReadonlySet<string> = new Set([
  "notify",
  "setStatus",
  "setWidget",
  "setTitle",
  "set_editor_text",
]);

const PROBE_TOOL_BRIDGE = {
  url: "http://127.0.0.1:1/octant/probe",
  token: "octant-probe",
} as const;
/**
 * Octant reviewed Pi's tool attestation, approval bridge and confinement on 0.85.1 and from
 * 1.1.0. Every release from 0.85.1 on offers the tools when its probe attests them, so a Pi
 * update does not need an Octant release; one between 0.85.1 and 1.1.0 offers them unverified
 * (maintainer decision, 2026-11-21). An older release, or one that does not attest, refuses.
 */
const PI_APP_MANAGED_TOOLS_EARLIEST = "0.85.1";
const PI_APP_MANAGED_TOOLS_REVIEWED_FROM = "1.1.0";

/** Whether this Pi release reads as one Octant's tools may run on, reviewed or unverified. */
export function piVerifiesManagedTools(version: string): boolean {
  return releaseAtLeast(version, PI_APP_MANAGED_TOOLS_EARLIEST);
}

/** A release that keeps Octant's tools without being one they were reviewed on. */
function piManagedToolsUnverified(version: string): boolean {
  return (
    version !== PI_APP_MANAGED_TOOLS_EARLIEST &&
    piVerifiesManagedTools(version) &&
    !releaseAtLeast(version, PI_APP_MANAGED_TOOLS_REVIEWED_FROM)
  );
}
/** How long a requested compaction may run before Octant stops waiting for it. */
const PI_COMPACTION_TIMEOUT_MS = 10 * 60_000;
/**
 * The release whose compaction hook Octant read: in Pi 1.6.0 an extension's
 * `session_before_compact` handler may return a `compaction`, which Pi then
 * writes instead of summarizing (`_runAutoCompaction` in its agent session),
 * and `--fork <file> --session-id <id>` makes Pi write a copy of a session
 * under a chosen id. Only this release prepares a summary ahead of time; any
 * other reports the capability unsupported until it is read.
 */
const PI_PREPARED_COMPACTION_RELEASE = "1.6.0";
/**
 * Pi compacts once a reply's context passes its window less
 * `compaction.reserveTokens`, 16,384 by default (`shouldCompact`). The
 * person's own setting is not read, so the point is Pi's default one.
 */
const PI_DEFAULT_RESERVE_TOKENS = 16_384;
/** The share of Pi's own compaction point from which a summary is prepared. */
const PI_PREPARE_FROM_SHARE = 0.65;

/** Whether this runtime and release prepare a compaction summary ahead of time. */
export function piPreparesCompaction(version: string, ohMyPi: boolean): boolean {
  return !ohMyPi && version === PI_PREPARED_COMPACTION_RELEASE;
}

/** Whether a reply's context has reached the share of Pi's compaction point that prepares. */
function preparesAt(contextTokens: number, contextWindow: number): boolean {
  const point = contextWindow - PI_DEFAULT_RESERVE_TOKENS;
  return point > 0 && contextTokens >= point * PI_PREPARE_FROM_SHARE;
}
/**
 * The release whose settled process Octant reviewed for warm reuse. It and every later
 * release keep the process between turns; an older one cold-resumes.
 */
const PI_WARM_REUSE_EARLIEST = "0.85.1";

function capabilitiesFor(
  appManagedTools: "supported" | "unsupported",
  nativeAttachments: "supported" | "unsupported" = "unsupported",
  backgroundCompaction: "supported" | "unsupported" | "unavailable" = "unavailable",
) {
  return { ...capabilities, appManagedTools, nativeAttachments, backgroundCompaction } as const;
}

function failure(category: ProviderFailure["category"], message: string): ProviderFailure {
  return { category, message };
}

function providerFailure(error: unknown): ProviderFailure {
  if (error instanceof PiRpcFailure) {
    if (error.kind === "protocol") return failure("protocol", "Pi RPC protocol failed.");
    if (error.kind === "timeout") return failure("unavailable", "Pi RPC request timed out.");
    if (error.kind === "closed") return failure("interrupted", "Pi RPC connection closed.");
  }
  try {
    return decodeProviderFailure(error);
  } catch {
    // Provider boundaries expose only normalized failures.
  }
  return failure("provider-failed", "Pi request failed.");
}

function request<A>(operation: () => Promise<A>): Effect.Effect<A, ProviderFailure> {
  return Effect.tryPromise({ try: operation, catch: providerFailure });
}

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

/** The completion API and streamed assistant messages use the same token counts. */
function piUsage(value: unknown, previous?: SessionState["usage"]) {
  const usage = record(value);
  if (!usage) return;
  const { input, output, cacheRead: read, cacheWrite: write } = usage;
  if (
    typeof input !== "number" ||
    typeof output !== "number" ||
    typeof read !== "number" ||
    typeof write !== "number" ||
    ![input, output, read, write].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    return;
  const inputTokens = (previous?.inputTokens ?? 0) + input + read + write;
  const outputTokens = (previous?.outputTokens ?? 0) + output;
  const cacheReadInputTokens = (previous?.cacheReadInputTokens ?? 0) + read;
  const cacheWriteInputTokens = (previous?.cacheWriteInputTokens ?? 0) + write;
  const contextTokens = input + read + write + output;
  if (
    ![inputTokens, outputTokens, cacheReadInputTokens, cacheWriteInputTokens, contextTokens].every(
      Number.isSafeInteger,
    )
  ) {
    return;
  }
  const cost = record(usage.cost)?.total;
  const costUsd =
    typeof cost === "number" &&
    Number.isFinite(cost) &&
    cost >= 0 &&
    (previous === undefined || previous.costUsd !== undefined)
      ? (previous?.costUsd ?? 0) + cost
      : undefined;
  return {
    inputTokens,
    outputTokens,
    cacheReadInputTokens,
    cacheWriteInputTokens,
    contextTokens,
    ...(costUsd !== undefined && Number.isFinite(costUsd) ? { costUsd } : {}),
  };
}

/**
 * Pi threads a host keeps a summary preparation for at once. Only Pi's own
 * compaction clears a thread's entry, so a thread archived before then would
 * keep it, a whole summary for one that was prepared, for the host's lifetime.
 * The oldest is forgotten first, which costs that thread at most one more
 * summary.
 */
const PREPARED_COMPACTIONS_LIMIT = 256;

function rememberPreparation(
  preparations: Map<string, SummaryPreparation>,
  key: string,
  preparation: SummaryPreparation,
): void {
  preparations.delete(key);
  preparations.set(key, preparation);
  if (preparations.size <= PREPARED_COMPACTIONS_LIMIT) return;
  const oldest = preparations.keys().next();
  if (oldest.done !== true) preparations.delete(oldest.value);
}

function bounded(value: unknown, maximum = 1024): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  if (normalized.length === 0) return undefined;
  return Array.from(normalized).slice(0, maximum).join("");
}

const PI_IMAGE_INPUT_MODALITIES: readonly ProviderInputModality[] = ["text", "image"];

/**
 * What a model takes, as Pi's own model list says (`input` on each model of
 * `get_available_models`). Pi's prompt carries images and nothing else, so an
 * image is the only attachment a model may take, and only where Pi lists it
 * (maintainer decision, 2026-11-14).
 */
function piInputModalities(input: unknown): readonly ProviderInputModality[] {
  return Array.isArray(input) && input.includes("image")
    ? PI_IMAGE_INPUT_MODALITIES
    : textOnlyInputModalities;
}

function normalizeModels(response: PiRpcResponse) {
  const data = record(response.data);
  const models = Array.isArray(data?.models) ? data.models : [];
  return models.flatMap((candidate) => {
    const model = record(candidate);
    const provider = bounded(model?.provider, 128);
    const id = bounded(model?.id, 256);
    if (provider === undefined || id === undefined) return [];
    const context = model?.contextWindow;
    return [
      {
        id: decodeProviderModelId(`${provider}/${id}`),
        displayName: bounded(model?.name, 256) ?? id,
        source: "discovered" as const,
        verification: "verified" as const,
        ...(typeof context === "number" && Number.isSafeInteger(context) && context > 0
          ? { contextLimit: context }
          : {}),
        reasoning: model?.reasoning === false ? ("unsupported" as const) : ("supported" as const),
        inputModalities: piInputModalities(model?.input),
        options: [],
      },
    ];
  });
}

function modelSelection(modelId: string): { provider: string; modelId: string } | undefined {
  const separator = modelId.indexOf("/");
  if (separator <= 0 || separator === modelId.length - 1) return undefined;
  return { provider: modelId.slice(0, separator), modelId: modelId.slice(separator + 1) };
}

async function verifyToolCatalog(
  rpc: PiClientPort,
  version: string,
  tools: ReadonlyArray<ProviderToolDefinition>,
) {
  // The stdio adapter verifies the host and native catalogs in get_state.
  if (rpc.bindTools) return true;
  if (!piVerifiesManagedTools(version)) return false;
  return hasToolAttestation(
    await rpc.request("get_commands", { expected: "octant-tool-attestation" }),
    tools,
  );
}

function hasToolAttestation(
  response: PiRpcResponse,
  tools: ReadonlyArray<ProviderToolDefinition>,
): boolean {
  const commands = record(response.data)?.commands;
  if (!Array.isArray(commands)) return false;
  const expected = `Octant managed tool catalog ${piToolCatalogAttestation(tools)}`;
  return commands.some((candidate) => {
    const command = record(candidate);
    return (
      command?.name === "octant-tool-attestation" &&
      command.source === "extension" &&
      command.description === expected
    );
  });
}

function client(connection: PiRpcConnection): PiClientPort {
  return connection.rpc;
}

export function makePiDriver(options: PiDriverOptions): ProviderDriver {
  const driverKind = options.ohMyPi ? "oh-my-pi" : "pi";
  const clientFactory = options.clientFactory ?? client;
  const managedToolsFactory = options.managedToolsFactory ?? createPiManagedToolsBridge;
  const clock = options.clock ?? (() => new Date().toISOString());
  const makeCorrelation = options.correlationId ?? (() => crypto.randomUUID());
  const makeRequestId = options.requestId ?? (() => crypto.randomUUID());
  const resumeIdentities = new Map<string, ResumeIdentity>();
  // Kept across connections: a checkout or folder turn holds its connection only
  // for the turn, and the summary is prepared after the turn settles.
  const preparedCompactions = new Map<string, SummaryPreparation>();
  let appManagedToolsVerified = false;

  return {
    kind: driverKind,
    conversationOwnership: "provider",
    forkRequiresSameModel: true,
    forkSession: (input) => Effect.sync(() => forkPiDriverSession(options, input)),
    nativeSessions: makePiNativeSessions({
      driverKind,
      instanceId: options.instanceId,
      octantSessionDirectory: join(options.piHome, "sessions"),
      ...(options.personSessionDirectory === undefined
        ? {}
        : { personSessionDirectory: options.personSessionDirectory }),
    }),
    probe: ({ instanceId }) => {
      if (instanceId !== options.instanceId) {
        return Effect.fail(
          failure("invalid-configuration", "Provider instance does not match driver."),
        );
      }
      appManagedToolsVerified = false;
      return Effect.gen(function* () {
        const sourceSessionId = `probe-${crypto.randomUUID()}`;
        const probeTool = {
          name: "octant_probe_tool",
          description: "Octant provider capability probe.",
          inputSchema: { type: "object", properties: {} },
        } satisfies ProviderToolDefinition;
        let receipt: Awaited<ReturnType<ProviderDriverRuntimeRegistry["trackProcess"]>> | undefined;
        const connection = yield* options.process.start({
          binaryPath: options.binaryPath,
          root: options.piHome,
          piHome: options.piHome,
          sessionDirectory: join(options.piHome, "sessions"),
          sessionId: sourceSessionId,
          mode: THREAD_ROUTE.text,
          executionPolicy: "approval-gated",
          tools: [probeTool],
          ...(options.ohMyPi
            ? { ohMyPi: { ...options.ohMyPi, probe: true as const } }
            : { toolBridge: PROBE_TOOL_BRIDGE }),
          onProcessStarted: async (process) => {
            receipt = await options.runtimeRegistry.trackProcess(instanceId, process);
            return receipt;
          },
        });
        if (receipt === undefined) {
          yield* trackProviderProcess(options.runtimeRegistry, instanceId, connection);
        }
        const rpc = clientFactory(connection);
        const modelResponse = yield* request(() => rpc.request("get_available_models"));
        yield* request(() => rpc.request("get_state"));
        appManagedToolsVerified = yield* request(() =>
          verifyToolCatalog(rpc, connection.version, [probeTool]),
        );
        const models = normalizeModels(modelResponse);
        const observedAt = clock();
        const result = decodeProviderProbeResult({
          instanceId,
          readiness: models.length === 0 ? "degraded" : "ready",
          processState: "stopped",
          detectedVersion: connection.version,
          models,
          capabilities: capabilitiesFor(
            appManagedToolsVerified ? "supported" : "unsupported",
            models.some((model) => model.inputModalities.includes("image"))
              ? "supported"
              : "unsupported",
            piPreparesCompaction(connection.version, options.ohMyPi !== undefined)
              ? "supported"
              : "unsupported",
          ),
          ...(models.length === 0
            ? {
                message: `${options.ohMyPi ? "Oh My Pi" : "Pi"} did not report an authenticated selectable model.`,
              }
            : options.ohMyPi && connection.version !== OH_MY_PI_MINIMUM_VERSION
              ? {
                  message: `Oh My Pi ${connection.version} is unverified. Octant checked turn execution on ${OH_MY_PI_MINIMUM_VERSION}.`,
                }
              : appManagedToolsVerified && piManagedToolsUnverified(connection.version)
                ? {
                    message: `Pi ${connection.version} keeps Octant's tools, unverified: Octant reviewed them on another release.`,
                  }
                : {}),
          lastSuccessfulProbeAt: observedAt,
          observedAt,
        });
        const stored = options.runtimeRegistry.setObservedState(result);
        return stored.processState === result.processState
          ? result
          : { ...result, processState: stored.processState };
      });
    },
    acquire: ({
      instanceId,
      projectRoot,
      mode,
      extraFolders = [],
      attachmentsFolder,
      sandboxPolicy,
    }) => {
      if (instanceId !== options.instanceId) {
        return Effect.fail(
          failure("invalid-configuration", "Provider instance does not match driver."),
        );
      }
      if (mode === undefined) {
        return Effect.fail(
          failure("invalid-configuration", "Pi requires an explicit product mode."),
        );
      }
      // Pi's prompt carries images alone, so a folder or checkout turn names any
      // other attached file by its path in this folder, which Pi reads and
      // never writes. Chat has no folder, so it is granted none.
      const readOnlyFolders =
        attachmentsFolder === undefined || mode === THREAD_ROUTE.text ? [] : [attachmentsFolder];
      if (
        [projectRoot, ...extraFolders, ...readOnlyFolders].some(
          (root) => !isAbsolute(root) || resolve(root) !== root,
        )
      ) {
        return Effect.fail(
          failure(
            "invalid-configuration",
            "Provider Project root must be an absolute normalized path.",
          ),
        );
      }
      return makeConnection(
        { ...options, ...(sandboxPolicy === undefined ? {} : { sandboxPolicy }) },
        projectRoot,
        mode === THREAD_ROUTE.text ? [] : extraFolders,
        readOnlyFolders,
        mode,
        resumeIdentities,
        {
          clientFactory,
          managedToolsFactory,
          clock,
          makeCorrelation,
          makeRequestId,
          preparedCompactions,
          appManagedTools: {
            get: () => appManagedToolsVerified,
            set: (verified) => {
              appManagedToolsVerified = verified;
            },
          },
        },
      );
    },
  };
}

/**
 * A fork's or rewind's first session as a copy of the source's Pi session cut
 * at the turn's anchor (`forkPiSession`). Only a session this instance opened
 * for the same folder and mode is copied; anything else is undefined, so the
 * host hands the conversation over as text.
 */
function forkPiDriverSession(
  options: PiDriverOptions,
  input: ProviderSessionForkRequest,
): ProviderResumeCursor | undefined {
  const binding = input.source.binding;
  if (
    String(input.instanceId) !== String(options.instanceId) ||
    input.source.driverKind !== (options.ohMyPi ? "oh-my-pi" : "pi") ||
    binding === undefined ||
    String(binding.instanceId) !== String(options.instanceId) ||
    binding.projectRoot !== input.projectRoot ||
    binding.mode !== input.mode ||
    // Pi keeps the model a session was opened with and refuses a resume onto
    // another, so a fork onto another model reads its source as text.
    String(binding.modelId) !== String(input.modelId)
  )
    return undefined;
  try {
    const forked = forkPiSession({
      octantSessionDirectory: join(options.piHome, "sessions"),
      sourceSessionId: input.source.value,
      sessionId: String(input.sessionId),
      anchor: input.anchor,
      projectRoot: input.projectRoot,
    });
    if (forked === undefined) return undefined;
  } catch {
    return undefined;
  }
  return {
    driverKind: input.source.driverKind,
    value: String(input.sessionId),
    binding: {
      instanceId: options.instanceId,
      sessionId: input.sessionId,
      projectRoot: input.projectRoot,
      mode: input.mode,
      modelId: input.modelId,
    },
  };
}

function makeConnection(
  options: PiDriverOptions,
  projectRoot: string,
  extraFolders: ReadonlyArray<string>,
  /** Folders Pi reads and never writes: the thread's attachments folder. */
  readOnlyFolders: ReadonlyArray<string>,
  mode: PiSessionMode,
  resumeIdentities: Map<string, ResumeIdentity>,
  factories: {
    readonly clientFactory: (connection: PiRpcConnection) => PiClientPort;
    readonly managedToolsFactory: typeof createPiManagedToolsBridge;
    readonly clock: () => string;
    readonly makeCorrelation: () => string;
    readonly makeRequestId: () => string;
    readonly preparedCompactions: Map<string, SummaryPreparation>;
    readonly appManagedTools: {
      readonly get: () => boolean;
      readonly set: (verified: boolean) => void;
    };
  },
): Effect.Effect<ProviderConnection, never, Scope.Scope> {
  const driverKind = options.ohMyPi ? ("oh-my-pi" as const) : ("pi" as const);
  const runtimeName = options.ohMyPi ? "Oh My Pi" : "Pi";
  return Effect.gen(function* () {
    const queue = yield* PubSub.unbounded<ProviderRuntimeEvent>();
    const sessions = new Map<ProviderSessionId, SessionState>();
    const pendingStarts = new Set<Promise<SessionState>>();
    let connectionClosing = false;
    const rememberedToolCalls = new Map<ProviderSessionId, Map<string, string>>();

    const emit = (state: SessionState, value: RuntimeEventWithoutEnvelope) => {
      const event = {
        ...value,
        instanceId: options.instanceId,
        sessionId: state.sessionId,
        sequence: state.sequence++,
        correlationId: state.correlationId,
        occurredAt: factories.clock() as UtcTimestamp,
      } as ProviderRuntimeEvent;
      Effect.runFork(PubSub.publish(queue, event));
    };

    const cancelPendingTools = (state: SessionState): void => {
      for (const pending of state.pendingTools.values()) {
        pending.controller.abort();
        pending.resolve({
          resultJson: JSON.stringify({ error: "tool-interrupted" }),
          isError: true,
        });
      }
      state.pendingTools.clear();
    };

    const rememberToolCall = (
      sessionId: ProviderSessionId,
      toolCallId: string,
      toolName: string,
    ): void => {
      const calls = rememberedToolCalls.get(sessionId) ?? new Map<string, string>();
      if (!calls.has(toolCallId) && calls.size >= MAX_REMEMBERED_TOOL_CALLS) {
        const oldest = calls.keys().next().value;
        if (oldest !== undefined) calls.delete(oldest);
      }
      calls.set(toolCallId, toolName);
      rememberedToolCalls.set(sessionId, calls);
    };

    const closeState = async (state: SessionState) => {
      if (state.closed) return;
      state.closed = true;
      state.prediction?.close();
      state.removeEvent();
      for (const approval of state.approvals.values()) {
        await state.client.respondToUi(approval.uiId, { confirmed: false }).catch(() => undefined);
      }
      state.approvals.clear();
      cancelPendingTools(state);
      await state.runtime.close();
      state.activeSession?.end();
    };

    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        connectionClosing = true;
        await Promise.allSettled(pendingStarts);
        await Promise.all([...sessions.values()].map(closeState));
        sessions.clear();
        await Effect.runPromise(PubSub.shutdown(queue));
      }),
    );

    const stateFor = (
      sessionId: ProviderSessionId,
    ): Effect.Effect<SessionState, ProviderFailure> => {
      const state = sessions.get(sessionId);
      return state === undefined || state.closed
        ? Effect.fail(failure("protocol", `${runtimeName} session is not active.`))
        : Effect.succeed(state);
    };

    /**
     * Summarizes a session as its own compaction would, on a second Pi
     * process: Pi forks the session into Octant's session folder under a new
     * id (its own `--fork`; the thread's session is only read) and compacts
     * the fork with its RPC `compact`, so the summary is Pi's own, made by the
     * same account, model and extensions. `leafId` is the session's last
     * entry when the turn settled: the fork copies the session through it and
     * then appends entries of its own as it starts (Pi 1.6.0 writes a
     * thinking-level and a model change), so the entry the fork's compaction
     * hangs from is never on the live branch. The summary covers entries
     * before the first one it kept, which the bridge requires to lie on the
     * live branch's path to `leafId`. The fork is removed and the process
     * stopped either way.
     */
    const prepareSummary = async (
      sessionId: string,
      leafId: string,
      launch: PreparationLaunch,
    ): Promise<{ readonly handoff?: string; readonly spent: ProviderBackgroundSummarySpent }> => {
      const unreported = { status: "unreported" } as const;
      const selection = modelSelection(launch.modelId);
      if (selection === undefined) return { spent: unreported };
      const forkId = `octant-prepare-${factories.makeRequestId()}`;
      const sessionDirectory = join(options.piHome, "sessions");
      const scope = await Effect.runPromise(Scope.make());
      let spent: ProviderBackgroundSummarySpent = unreported;
      try {
        let receipt: Awaited<ReturnType<ProviderDriverRuntimeRegistry["trackProcess"]>> | undefined;
        const processConnection = await Effect.runPromise(
          options.process
            .start({
              ...(options.sandboxPolicy === undefined
                ? {}
                : { sandboxPolicy: options.sandboxPolicy }),
              binaryPath: options.binaryPath,
              root: mode === THREAD_ROUTE.text ? options.piHome : projectRoot,
              ...(extraFolders.length === 0 ? {} : { extraFolders }),
              ...(readOnlyFolders.length === 0 ? {} : { readOnlyFolders }),
              piHome: options.piHome,
              sessionDirectory,
              sessionId: forkId,
              forkSessionId: sessionId,
              mode,
              executionPolicy: launch.executionPolicy,
              ...(launch.fullAccessSandbox === true ? { fullAccessSandbox: true } : {}),
              ...(launch.strict === false ? { strict: false } : {}),
              ...(launch.ownChannels === undefined ? {} : { ownChannels: launch.ownChannels }),
              modelProvider: selection.provider,
              ...(launch.blockedTools === undefined || launch.blockedTools.length === 0
                ? {}
                : { blockedTools: launch.blockedTools }),
              onProcessStarted: async (process) => {
                receipt = await options.runtimeRegistry.trackProcess(options.instanceId, process);
                return receipt;
              },
            })
            .pipe(Effect.provideService(Scope.Scope, scope)),
        );
        if (receipt === undefined)
          await options.runtimeRegistry.trackProcess(options.instanceId, processConnection);
        const rpc = factories.clientFactory(processConnection);
        // Nothing in this process asks the person anything: the compaction
        // calls no tool, and the person's own extensions are answered as
        // dismissed, as in a thread.
        const removeEvent = rpc.onEvent((event) => {
          if (event.type !== "extension_ui_request") return;
          const uiId = bounded(event.id, 256);
          if (uiId === undefined) return;
          if (typeof event.method === "string" && PI_UNANSWERED_UI_METHODS.has(event.method))
            return;
          void rpc
            .respondToUi(
              uiId,
              event.method === "confirm" ? { confirmed: false } : { cancelled: true },
            )
            .catch(() => undefined);
        });
        try {
          await rpc.request("set_model", selection);
          const response = await rpc.request(
            "compact",
            {},
            { timeoutMs: PI_COMPACTION_TIMEOUT_MS },
          );
          const result = record(response.data);
          const usage = piUsage(result?.usage);
          // The fork's request is billed whether or not its summary can be
          // handed over, so reported usage is recorded either way.
          if (usage !== undefined)
            spent = {
              status: "reported",
              modelId: decodeProviderModelId(launch.modelId),
              usage: {
                inputTokens: usage.inputTokens,
                outputTokens: usage.outputTokens,
                cacheReadInputTokens: usage.cacheReadInputTokens,
                cacheWriteInputTokens: usage.cacheWriteInputTokens,
                ...(usage.costUsd === undefined ? {} : { costUsd: usage.costUsd }),
              },
            };
          const summary = result?.summary;
          const written = piSessionLastCompaction(sessionDirectory, forkId);
          if (
            typeof summary !== "string" ||
            summary.length === 0 ||
            written === undefined ||
            written.firstKeptEntryId !== result?.firstKeptEntryId
          )
            return { spent };
          return {
            spent,
            handoff: JSON.stringify({
              summary,
              firstKeptEntryId: written.firstKeptEntryId,
              leafId,
              ...(result.details === undefined ? {} : { details: result.details }),
              ...(result.usage === undefined ? {} : { usage: result.usage }),
            }),
          };
        } finally {
          removeEvent();
        }
      } catch {
        // A failed preparation leaves Pi to compact as it would have. Usage
        // a failed reply does not report is not known, as for a requested
        // compaction that fails; usage it did report is kept.
        return { spent };
      } finally {
        await Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => undefined);
        removePiSessionFile(sessionDirectory, forkId);
      }
    };

    /**
     * After a settled turn whose context reached about 65% of Pi's own
     * compaction point, reserves the summary against the thread's spend
     * ceiling and prepares it in the background, once per crossing. A refused
     * reservation prepares nothing.
     */
    const prepareAhead = (state: SessionState): void => {
      const ahead = state.summaryAhead;
      const contextTokens = state.usage?.contextTokens;
      if (
        ahead === undefined ||
        contextTokens === undefined ||
        state.usageIncomplete === true ||
        state.compactedSinceReply === true
      )
        return;
      const key = String(state.sessionId);
      if (factories.preparedCompactions.has(key)) return;
      const contextWindow = options.runtimeRegistry
        .observedState(options.instanceId)
        ?.models.find((candidate) => String(candidate.id) === state.modelId)?.contextLimit;
      if (contextWindow === undefined || !preparesAt(contextTokens, contextWindow)) return;
      const leafId = piSessionLastEntryId(join(options.piHome, "sessions"), key);
      if (leafId === undefined) return;
      const reservation = ahead.spend.reserve(contextTokens + PI_DEFAULT_RESERVE_TOKENS);
      if (reservation.status === "refused") {
        rememberPreparation(factories.preparedCompactions, key, { status: "refused" });
        return;
      }
      const preparing: SummaryPreparation = { status: "preparing" };
      rememberPreparation(factories.preparedCompactions, key, preparing);
      void prepareSummary(key, leafId, ahead.launch).then(({ handoff, spent }) => {
        reservation.settle(spent);
        if (factories.preparedCompactions.get(key) !== preparing) return;
        factories.preparedCompactions.set(
          key,
          handoff === undefined ? { status: "failed" } : { status: "prepared", handoff },
        );
      });
    };

    /**
     * What a turn that ends without settling already spent: the requests Pi
     * finished before the process went away or broke its protocol were billed
     * all the same. Only whole counts are reported; one request that reported
     * none would make the sum understate the turn, so it stays unreported.
     */
    const reportSpentUsage = (state: SessionState) => {
      if (state.promptActive && state.usage !== undefined && !state.usageIncomplete)
        emit(state, state.usage);
    };

    const protocolFailure = (state: SessionState, message: string) => {
      if (state.terminal) return;
      state.terminal = true;
      reportSpentUsage(state);
      emit(state, { kind: "failed", failure: failure("protocol", message) });
    };

    const requestManagedTool = async (
      state: SessionState,
      call: PiManagedToolCall,
    ): Promise<PiManagedToolAnswer> => {
      if (
        state.closed ||
        state.terminal ||
        !state.promptActive ||
        !state.toolNames.has(call.name) ||
        state.tools.get(call.toolCallId)?.name !== call.name ||
        state.tools.get(call.toolCallId)?.answered !== false ||
        state.tools.get(call.toolCallId)?.terminal === true
      ) {
        return { resultJson: JSON.stringify({ error: "tool-unavailable" }), isError: true };
      }
      const tool = state.tools.get(call.toolCallId);
      if (tool === undefined) {
        return { resultJson: JSON.stringify({ error: "tool-unavailable" }), isError: true };
      }
      tool.answered = true;
      if (call.signal.aborted) {
        tool.terminal = true;
        return { resultJson: JSON.stringify({ error: "tool-interrupted" }), isError: true };
      }
      const requestId = factories.makeRequestId();
      if (state.pendingTools.has(requestId)) {
        protocolFailure(state, `${runtimeName} app-managed tool request identity was repeated.`);
        return { resultJson: JSON.stringify({ error: "tool-unavailable" }), isError: true };
      }
      const controller = new AbortController();
      const answer = new Promise<PiManagedToolAnswer>((resolveAnswer) => {
        const finish = (value: PiManagedToolAnswer) => {
          state.pendingTools.delete(requestId);
          call.signal.removeEventListener("abort", cancel);
          resolveAnswer(value);
        };
        const cancel = () => {
          controller.abort();
          finish({ resultJson: JSON.stringify({ error: "tool-interrupted" }), isError: true });
        };
        state.pendingTools.set(requestId, { controller, resolve: finish });
        call.signal.addEventListener("abort", cancel, { once: true });
        if (call.signal.aborted) cancel();
      });
      emit(state, {
        kind: "tool-request",
        requestId,
        toolName: call.name,
        inputJson: call.inputJson,
      });
      return answer;
    };

    const handleEvent = (state: SessionState, event: PiRpcEvent) => {
      if (state.closed) return;
      if (state.terminal && event.type !== "extension_ui_request") return;
      if (event.type === "message_end" && state.promptActive) {
        const message = record(event.message);
        const usage = record(message?.usage);
        if (message?.role !== "assistant") return;
        state.compactedSinceReply = false;
        const stop = outputStopReason(
          typeof message.stopReason === "string" ? message.stopReason : undefined,
        );
        if (stop !== undefined) state.outputStopReason = stop;
        const total = piUsage(usage, state.usage);
        if (total === undefined) state.usageIncomplete = true;
        else state.usage = { kind: "usage", ...total };
        return;
      }
      if (event.type === "message_update") {
        const update = record(event.assistantMessageEvent);
        const delta = typeof update?.delta === "string" ? update.delta : undefined;
        if (delta === undefined || delta.length === 0) return;
        if (update?.type === "text_delta") emit(state, { kind: "text-delta", text: delta });
        else if (update?.type === "thinking_delta") {
          emit(state, { kind: "reasoning-delta", text: delta });
        }
        return;
      }
      if (event.type === "tool_execution_start") {
        const toolCallId = bounded(event.toolCallId, 256);
        const toolName = bounded(event.toolName, 256);
        if (toolCallId === undefined || toolName === undefined || state.tools.has(toolCallId)) {
          return protocolFailure(state, `${runtimeName} tool start was invalid.`);
        }
        state.tools.set(toolCallId, {
          terminal: false,
          answered: false,
          name: toolName,
          ...(event.args === undefined ? {} : { args: event.args }),
        });
        rememberToolCall(state.sessionId, toolCallId, toolName);
        emit(state, { kind: "tool-start", toolCallId, toolName });
        return;
      }
      if (event.type === "tool_execution_update") {
        const toolCallId = bounded(event.toolCallId, 256);
        const tool = toolCallId === undefined ? undefined : state.tools.get(toolCallId);
        if (toolCallId === undefined || tool === undefined || tool.terminal) {
          return protocolFailure(state, `${runtimeName} tool progress was invalid.`);
        }
        emit(state, { kind: "tool-progress", toolCallId, message: "Tool is running." });
        return;
      }
      if (event.type === "tool_execution_end") {
        const toolCallId = bounded(event.toolCallId, 256);
        const tool = toolCallId === undefined ? undefined : state.tools.get(toolCallId);
        if (toolCallId === undefined || tool === undefined || tool.terminal) {
          return protocolFailure(state, `${runtimeName} tool completion was invalid.`);
        }
        tool.terminal = true;
        if (event.isError === true) {
          emit(state, { kind: "tool-failure", toolCallId, message: "Tool failed." });
        } else emit(state, { kind: "tool-success", toolCallId, summary: "Tool completed." });
        return;
      }
      if (
        event.type === "extension_ui_request" &&
        event.method === "input" &&
        event.title === PI_PREPARED_COMPACTION_CHANNEL
      ) {
        // The bridge asks at Pi's own compaction point; it checks the
        // summary still covers the live branch before handing it to Pi.
        const uiId = bounded(event.id, 256);
        if (uiId === undefined) return;
        const key = String(state.sessionId);
        const prepared = factories.preparedCompactions.get(key);
        if (state.summaryAhead !== undefined && prepared?.status === "prepared") {
          factories.preparedCompactions.set(key, { status: "handed-off" });
          void state.client.respondToUi(uiId, { value: prepared.handoff }).catch(() => undefined);
        } else void state.client.respondToUi(uiId, { cancelled: true }).catch(() => undefined);
        return;
      }
      if (event.type === "extension_ui_request") {
        if (state.prediction?.observe(event, state.promptActive && !state.terminal)) return;
        const uiId = bounded(event.id, 256);
        const title = bounded(event.title, 1024);
        const match = title?.match(/^Octant approval:([^:]+):([^:]+)$/);
        // The person's own extensions load in Work and Code, and they talk to
        // Pi's interface too. A status line, widget, title or notice expects
        // no answer and is not shown; any other question of theirs is
        // answered as dismissed, since Octant has no form for it.
        if (typeof event.method === "string" && PI_UNANSWERED_UI_METHODS.has(event.method)) return;
        if (
          uiId !== undefined &&
          (event.method !== "confirm" || match === undefined || match === null)
        ) {
          void state.client
            .respondToUi(
              uiId,
              event.method === "confirm" ? { confirmed: false } : { cancelled: true },
            )
            .catch(() => undefined);
          return;
        }
        if (
          event.method !== "confirm" ||
          uiId === undefined ||
          match === undefined ||
          match === null
        ) {
          return protocolFailure(state, `${runtimeName} approval request was invalid.`);
        }
        const toolCallId = match[1];
        const toolName = match[2];
        const tool = toolCallId === undefined ? undefined : state.tools.get(toolCallId);
        if (
          toolCallId === undefined ||
          tool === undefined ||
          tool.terminal ||
          toolName === undefined ||
          tool.name !== toolName
        ) {
          void state.client.respondToUi(uiId, { confirmed: false }).catch(() => undefined);
          return protocolFailure(state, `${runtimeName} approval correlation was invalid.`);
        }
        if (!decidesCodeEffectsByApproval(state.executionPolicy)) {
          void state.client.respondToUi(uiId, { confirmed: false }).catch(() => undefined);
          return;
        }
        const requestId = factories.makeRequestId();
        if (state.approvals.has(requestId)) {
          void state.client.respondToUi(uiId, { confirmed: false }).catch(() => undefined);
          return protocolFailure(state, `${runtimeName} approval identity was repeated.`);
        }
        const call = providerApprovalCall({ tool: toolName, arguments: tool.args });
        state.approvals.set(requestId, {
          uiId,
          toolCallId,
          ...(call === undefined ? {} : { call }),
        });
        emit(state, {
          kind: "approval-request",
          requestId,
          action: toolName,
          // Pi asks again for the next call, so its yes covers this one alone.
          description: `${runtimeName} requests permission to use ${toolName}.`,
          toolCallId,
        });
        return;
      }
      // Pi keeps a compacted session's summary and the entries from
      // `firstKeptEntryId` on (`compaction_end` in Pi's JSON event stream
      // docs), so how much of the earlier prompts survives is Pi's own choice.
      // An aborted or failed compaction carries no result and changed nothing.
      // The turn runner that sees the event says so for the rest of the turn.
      // A compaction ends the crossing: the next one may prepare again.
      if (event.type === "compaction_end" && record(event.result) !== undefined) {
        factories.preparedCompactions.delete(String(state.sessionId));
        state.compactedSinceReply = true;
      }
      if (event.type === "compaction_end" && state.promptActive && state.compacting !== true) {
        if (record(event.result) !== undefined) {
          emit(state, { kind: "context-compacted", trigger: "automatic" });
        }
        return;
      }
      if (event.type === "prompt_error" && options.ohMyPi) {
        reportSpentUsage(state);
        state.terminal = true;
        cancelPendingTools(state);
        emit(state, {
          kind: "failed",
          failure: failure("provider-failed", "Oh My Pi could not complete the turn."),
        });
        return;
      }
      if (event.type === "agent_settled") {
        if (!state.promptActive)
          return protocolFailure(state, `${runtimeName} settled without an active turn.`);
        // Pi 1.1.0 says a run settled because it was aborted; reporting that as
        // completed would present a cut-off turn as a finished one. Releases
        // that predate the field never set it.
        if (event.aborted === true) {
          if (state.usage !== undefined && !state.usageIncomplete) emit(state, state.usage);
          state.promptActive = false;
          state.terminal = true;
          cancelPendingTools(state);
          emit(state, { kind: "interrupted", message: `${runtimeName} turn was aborted.` });
          return;
        }
        if (state.usage !== undefined && !state.usageIncomplete)
          emit(state, {
            ...state.usage,
            // Each prompt is stored in the session as a user message and sent
            // with every later request until Pi compacts the session; the
            // compaction is its own event, which the turn runner follows.
            promptRetention: "kept",
          });
        state.promptActive = false;
        state.terminal = true;
        state.completed = true;
        // Where this turn ends in Pi's own session, for a later fork or rewind.
        const nativeAnchor = piSessionLastEntryId(
          join(options.piHome, "sessions"),
          String(state.sessionId),
        );
        emit(state, {
          kind: "completed",
          resumeCursor: {
            driverKind,
            value: state.sessionId,
            binding: {
              instanceId: options.instanceId,
              sessionId: state.sessionId,
              projectRoot,
              mode,
              modelId: decodeProviderModelId(state.modelId),
            },
          },
          ...(state.outputStopReason === undefined ? {} : { stopReason: state.outputStopReason }),
          ...(nativeAnchor === undefined ? {} : { nativeAnchor }),
        });
        prepareAhead(state);
        return;
      }
      if (event.type === "message_update") return;
      if (event.type === "extension_error") {
        // Only Octant's own bridge failing leaves a side effect unguarded; an
        // error in one of the person's extensions is theirs, and Pi carries
        // on as it does on its own. An error naming no path, or a path that
        // could be the bridge's, still fails the turn.
        if (
          !options.ohMyPi &&
          typeof event.extensionPath === "string" &&
          event.extensionPath.length > 0 &&
          basename(event.extensionPath) !== PI_BRIDGE_FILE_NAME
        ) {
          return;
        }
        return protocolFailure(state, `${runtimeName} approval bridge failed.`);
      }
    };

    const createState = (input: {
      readonly nativePromptPrediction?: true;
      readonly singleUse?: boolean;
      readonly resume?: boolean;
      readonly sessionId: ProviderSessionId;
      readonly modelId: string;
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly fullAccessSandbox?: boolean;
      readonly strict?: boolean;
      readonly ownChannels?: ProviderOwnChannels;
      readonly tools: ReadonlyArray<ProviderToolDefinition>;
      readonly blockedTools?: ReadonlyArray<string>;
      readonly backgroundCompaction?: boolean;
      readonly backgroundSummarySpend?: ProviderBackgroundSummarySpend;
    }) =>
      request(() => {
        const pending = (async () => {
          if (connectionClosing)
            throw failure("interrupted", `${runtimeName} connection is closing.`);
          const selection = modelSelection(input.modelId);
          if (selection === undefined)
            throw failure(
              "invalid-configuration",
              `${runtimeName} model ID must include provider/model.`,
            );
          const previous = sessions.get(input.sessionId);
          if (previous !== undefined && !previous.closed) {
            if (input.resume !== true || (previous.promptActive && !previous.terminal))
              throw failure("protocol", `${runtimeName} session already has an active owner.`);
            await closeState(previous);
            sessions.delete(input.sessionId);
          }
          const predict =
            input.nativePromptPrediction === true &&
            input.executionPolicy !== "plan" &&
            input.singleUse !== true;
          // Off, the bridge registers no compaction hook and nothing is
          // prepared, so Pi compacts exactly as before.
          const handsOff =
            input.backgroundCompaction === true &&
            input.singleUse !== true &&
            options.ohMyPi === undefined;
          // Plan carries the tools it is handed: the server offers a Plan turn
          // only the read tools and refuses a write call, and Pi's own built-ins
          // are already narrowed to read-only. Dropping them here left the
          // attestation (and so the capability flag) unset and every Plan turn
          // that named a tool refused as unsupported.
          const tools =
            options.ohMyPi && input.blockedTools?.length
              ? input.tools.filter((tool) => !input.blockedTools?.includes(tool.name))
              : input.tools;
          const compatibility = JSON.stringify([
            options.sandboxPolicy ?? null,
            driverKind,
            options.binaryPath,
            options.piHome,
            projectRoot,
            extraFolders,
            readOnlyFolders,
            mode,
            input.modelId,
            input.executionPolicy,
            // A runtime launched open never serves a sandboxed session, nor
            // the reverse: the wall is fixed when the process starts.
            input.executionPolicy === "full-access" && input.fullAccessSandbox === true,
            // Strict changes the launch's environment, channels and protected
            // files, so a warm runtime never crosses a change of it.
            input.strict,
            predict,
            // The bridge's compaction hook is fixed when the process starts.
            handsOff,
            // Its telemetry and release-check guards are fixed at start too.
            launchOwnChannels(input.strict !== false, input.ownChannels),
            tools,
            // The blocked tools are written into the bridge and the tool list
            // when the process starts, so a warm runtime never crosses a change.
            input.blockedTools ?? [],
          ]);
          let runtime =
            input.resume === true
              ? (
                  await options.runtimeRegistry.takeNativeSessionRuntime<PiRuntime>(
                    options.instanceId,
                    input.sessionId,
                    compatibility,
                  )
                )?.value
              : undefined;
          if (runtime?.isClosed()) runtime = undefined;
          if (runtime === undefined) {
            const ownership = options.runtimeRegistry.claimNativeSession(
              options.instanceId,
              input.sessionId,
            );
            if (ownership.status === "refused") throw ownership.failure;
            const scope = await Effect.runPromise(Scope.make());
            let managedTools: PiManagedToolsBridge | undefined;
            let removeEvent = () => {};
            let closed = false;
            let binding:
              | { readonly event: (event: PiRpcEvent) => void; readonly exit: () => void }
              | undefined;
            let closing: Promise<void> | undefined;
            const close = (): Promise<void> => {
              if (closing !== undefined) return closing;
              closed = true;
              binding = undefined;
              removeEvent();
              managedTools?.bind(undefined);
              closing = (async () => {
                let processClosed = false;
                try {
                  await Effect.runPromise(Scope.close(scope, Exit.void));
                  processClosed = true;
                } finally {
                  await managedTools?.close();
                  if (processClosed) ownership.release();
                }
              })();
              return closing;
            };
            let finishStartup = () => {};
            const startup = new Promise<void>((resolve) => {
              finishStartup = resolve;
            });
            ownership.onShutdown(async () => {
              await startup;
              await close();
            });
            try {
              if (!options.ohMyPi && tools.length > 0)
                managedTools = await factories.managedToolsFactory(tools, async () => ({
                  resultJson: '{"error":"tool-unavailable"}',
                  isError: true,
                }));
              let receipt:
                | Awaited<ReturnType<ProviderDriverRuntimeRegistry["trackProcess"]>>
                | undefined;
              const processConnection = await Effect.runPromise(
                options.process
                  .start({
                    ...(options.sandboxPolicy === undefined
                      ? {}
                      : { sandboxPolicy: options.sandboxPolicy }),
                    binaryPath: options.binaryPath,
                    root: mode === THREAD_ROUTE.text ? options.piHome : projectRoot,
                    ...(extraFolders.length === 0 ? {} : { extraFolders }),
                    ...(readOnlyFolders.length === 0 ? {} : { readOnlyFolders }),
                    piHome: options.piHome,
                    sessionDirectory: join(options.piHome, "sessions"),
                    sessionId: input.sessionId,
                    ...(predict ? { nativePromptPrediction: true as const } : {}),
                    ...(handsOff ? { backgroundCompaction: true as const } : {}),
                    ...(input.resume === true ? { resume: true } : {}),
                    mode,
                    executionPolicy: input.executionPolicy,
                    ...(input.fullAccessSandbox === true ? { fullAccessSandbox: true } : {}),
                    ...(input.strict === false ? { strict: false } : {}),
                    ...(input.ownChannels === undefined ? {} : { ownChannels: input.ownChannels }),
                    modelProvider: selection.provider,
                    ...(options.ohMyPi
                      ? { ohMyPi: { ...options.ohMyPi, model: input.modelId } }
                      : {}),
                    ...(tools.length === 0 ? {} : { tools }),
                    ...(managedTools === undefined ? {} : { toolBridge: managedTools.config }),
                    ...(input.blockedTools === undefined || input.blockedTools.length === 0
                      ? {}
                      : { blockedTools: input.blockedTools }),
                    onProcessStarted: async (process) => {
                      receipt = await options.runtimeRegistry.trackProcess(
                        options.instanceId,
                        process,
                      );
                      return receipt;
                    },
                  })
                  .pipe(Effect.provideService(Scope.Scope, scope)),
              );
              if (tools.length > 0 && !piVerifiesManagedTools(processConnection.version))
                throw failure(
                  "unsupported",
                  `Pi ${processConnection.version} is older than ${PI_APP_MANAGED_TOOLS_EARLIEST}, the earliest release Octant reviewed for app-managed tools. Update Pi.`,
                );
              if (receipt === undefined)
                await options.runtimeRegistry.trackProcess(options.instanceId, processConnection);
              const rpc = factories.clientFactory(processConnection);
              await rpc.request("set_model", selection);
              runtime = {
                scope,
                client: rpc,
                managedTools,
                version: processConnection.version,
                compatibility,
                history: new Map(),
                close,
                isClosed: () => closed,
                bind: (event, exit, tool) => {
                  binding = { event, exit };
                  managedTools?.bind(tool);
                  rpc.bindTools?.(tool);
                },
                detach: () => {
                  binding = undefined;
                  managedTools?.bind(undefined);
                  rpc.bindTools?.(undefined);
                },
              };
              removeEvent = rpc.onEvent((event) => {
                if (closed) return;
                if (binding !== undefined) binding.event(event);
                else void close().catch(() => undefined);
              });
              const exited = () => {
                if (closed) return;
                if (binding !== undefined) binding.exit();
                else void close().catch(() => undefined);
              };
              void processConnection.exited.then(exited, exited);
            } catch (error) {
              await close();
              throw error;
            } finally {
              finishStartup();
            }
          }
          const acquiredRuntime = runtime;
          try {
            const response = await acquiredRuntime.client.request("get_state");
            if (
              bounded(record(response.data)?.sessionId, 256) !== String(input.sessionId) ||
              acquiredRuntime.isClosed() ||
              connectionClosing
            )
              throw failure("protocol", `${runtimeName} session identity missing.`);
            if (tools.length > 0) {
              if (
                !(await verifyToolCatalog(acquiredRuntime.client, acquiredRuntime.version, tools))
              )
                throw failure(
                  "unsupported",
                  `${runtimeName} runtime did not attest the app-managed tool catalog.`,
                );
              factories.appManagedTools.set(true);
              if (acquiredRuntime.isClosed() || connectionClosing)
                throw failure("interrupted", `${runtimeName} process exited during startup.`);
            }
            const priorToolCalls = new Map(
              [
                ...acquiredRuntime.history,
                ...(rememberedToolCalls.get(input.sessionId) ?? []),
              ].slice(-MAX_REMEMBERED_TOOL_CALLS),
            );
            const activeSession = options.runtimeLifecycle?.beginActiveSession(options.instanceId);
            const state: SessionState = {
              sessionId: input.sessionId,
              executionPolicy: input.executionPolicy,
              modelId: input.modelId,
              scope: acquiredRuntime.scope,
              client: acquiredRuntime.client,
              runtime: acquiredRuntime,
              ...(predict
                ? {
                    prediction: new PiPromptPrediction(input.modelId, (id, response) =>
                      acquiredRuntime.client.respondToUi(id, response),
                    ),
                  }
                : {}),
              ...(handsOff &&
              input.backgroundSummarySpend !== undefined &&
              piPreparesCompaction(acquiredRuntime.version, false)
                ? {
                    summaryAhead: {
                      spend: input.backgroundSummarySpend,
                      launch: {
                        modelId: input.modelId,
                        executionPolicy: input.executionPolicy,
                        ...(input.fullAccessSandbox === true ? { fullAccessSandbox: true } : {}),
                        ...(input.strict === undefined ? {} : { strict: input.strict }),
                        ...(input.ownChannels === undefined
                          ? {}
                          : { ownChannels: input.ownChannels }),
                        ...(input.blockedTools === undefined
                          ? {}
                          : { blockedTools: input.blockedTools }),
                      },
                    },
                  }
                : {}),
              activeSession,
              removeEvent: acquiredRuntime.detach,
              approvals: new Map(),
              tools: new Map(
                [...priorToolCalls].map(([id, name]) => [
                  id,
                  { terminal: true, answered: true, name },
                ]),
              ),
              toolNames: new Set(tools.map((tool) => tool.name)),
              pendingTools: new Map(),
              ...(acquiredRuntime.managedTools === undefined
                ? {}
                : { managedTools: acquiredRuntime.managedTools }),
              correlationId: factories.makeCorrelation() as CorrelationId,
              sequence: 1,
              promptActive: false,
              terminal: false,
              closed: false,
              completed: false,
            };
            acquiredRuntime.bind(
              (event) => handleEvent(state, event),
              () => {
                if (state.closed) return;
                activeSession?.markProcessStopped();
                if (!state.terminal) {
                  state.terminal = true;
                  reportSpentUsage(state);
                  emit(state, {
                    kind: "failed",
                    failure: failure("interrupted", `${runtimeName} process disconnected.`),
                  });
                }
                void closeState(state)
                  .finally(() => {
                    if (sessions.get(state.sessionId) === state) sessions.delete(state.sessionId);
                  })
                  .catch(() => undefined);
              },
              (call) => requestManagedTool(state, call),
            );
            sessions.set(input.sessionId, state);
            resumeIdentities.set(input.sessionId, {
              root: projectRoot,
              mode,
              modelId: input.modelId,
              tools,
            });
            return state;
          } catch (error) {
            await acquiredRuntime.close();
            throw error;
          }
        })();
        pendingStarts.add(pending);
        void pending.finally(() => pendingStarts.delete(pending)).catch(() => undefined);
        return pending;
      });

    return {
      predictNextMessage: async (sessionId, signal, onUsage) => {
        const state = sessions.get(sessionId);
        if (!state?.completed || state.closed || state.runtime.isClosed()) return;
        return state.prediction?.read(signal, (raw) => {
          const usage = piUsage(raw);
          if (!usage) return onUsage?.();
          const { contextTokens: _contextTokens, ...counts } = usage;
          onUsage?.(counts);
        });
      },
      toolRequestSignal: ({ sessionId, requestId }) =>
        sessions.get(sessionId)?.pendingTools.get(requestId)?.controller.signal ??
        AbortSignal.abort(),
      subscribe: Effect.map(PubSub.subscribe(queue), Stream.fromSubscription),
      start: (input) =>
        createState({ ...input, tools: input.tools ?? [] }).pipe(
          Effect.map(() => ({
            sessionId: input.sessionId,
            resumeCursor: {
              driverKind,
              value: input.sessionId,
              binding: {
                instanceId: options.instanceId,
                sessionId: input.sessionId,
                projectRoot,
                mode,
                modelId: input.modelId,
              },
            },
          })),
        ),
      resume: (input) => {
        if (input.resumeCursor.driverKind !== driverKind) {
          return Effect.fail(
            failure("stale-resume", `${runtimeName} resume identity is incompatible.`),
          );
        }
        const binding = input.resumeCursor.binding;
        if (
          binding !== undefined &&
          (binding.instanceId !== options.instanceId ||
            binding.sessionId !== input.sessionId ||
            binding.projectRoot !== projectRoot ||
            binding.mode !== mode)
        ) {
          return Effect.fail(
            failure("stale-resume", "The saved session belongs to another task or Project."),
          );
        }
        const identity =
          binding === undefined
            ? resumeIdentities.get(input.resumeCursor.value)
            : {
                root: binding.projectRoot,
                mode: binding.mode,
                modelId: binding.modelId,
                tools: input.tools ?? resumeIdentities.get(input.resumeCursor.value)?.tools ?? [],
              };
        // Pi keeps the model a session was opened with, so a resume onto
        // another one is refused rather than run on the old model unseen.
        if (
          identity === undefined ||
          identity.root !== projectRoot ||
          identity.mode !== mode ||
          input.resumeCursor.value !== input.sessionId ||
          (input.modelId !== undefined && String(input.modelId) !== String(identity.modelId))
        ) {
          return Effect.fail(
            failure("stale-resume", `${runtimeName} resume identity does not match this Project.`),
          );
        }
        return createState({
          resume: true,
          ...(input.nativePromptPrediction === true
            ? { nativePromptPrediction: true as const }
            : {}),
          sessionId: input.sessionId,
          modelId: identity.modelId,
          executionPolicy: input.executionPolicy,
          ...(input.fullAccessSandbox === true ? { fullAccessSandbox: true } : {}),
          ...(input.strict === false ? { strict: false } : {}),
          ...(input.ownChannels === undefined ? {} : { ownChannels: input.ownChannels }),
          ...(input.blockedTools === undefined ? {} : { blockedTools: input.blockedTools }),
          ...(input.backgroundCompaction === undefined
            ? {}
            : { backgroundCompaction: input.backgroundCompaction }),
          ...(input.backgroundSummarySpend === undefined
            ? {}
            : { backgroundSummarySpend: input.backgroundSummarySpend }),
          // A Plan resume with no caller-supplied set fails closed to no tools,
          // not the full catalogue the session was first opened with.
          tools: input.tools ?? (input.executionPolicy === "plan" ? [] : identity.tools),
        }).pipe(
          Effect.map(() => ({ sessionId: input.sessionId, resumeCursor: input.resumeCursor })),
          Effect.mapError((error) =>
            error.category === "incompatible" ||
            error.category === "unavailable" ||
            error.category === "invalid-configuration"
              ? error
              : failure("stale-resume", `${runtimeName} session could not be resumed.`),
          ),
        );
      },
      send: (input) =>
        stateFor(input.sessionId).pipe(
          Effect.flatMap((state) => {
            // The thread's model as the last probe saw it: an image goes only
            // to a model Pi's own list says takes one, and any other
            // attachment is refused rather than dropped.
            const model = options.runtimeRegistry
              .observedState(options.instanceId)
              ?.models.find((candidate) => String(candidate.id) === state.modelId);
            const imageInput = model?.inputModalities.includes("image") === true;
            return rejectUnsupportedFolderlessTurn(
              input,
              capabilitiesFor(
                factories.appManagedTools.get() ? "supported" : "unsupported",
                imageInput ? "supported" : "unsupported",
              ),
              model,
            ).pipe(
              Effect.flatMap(() => {
                if (state.terminal)
                  return Effect.fail(failure("protocol", `${runtimeName} session is terminal.`));
                if (state.promptActive)
                  return Effect.fail(
                    failure("protocol", `${runtimeName} already has an active turn.`),
                  );
                delete state.usage;
                delete state.usageIncomplete;
                state.promptActive = true;
                state.correlationId = factories.makeCorrelation() as CorrelationId;
                const images = input.attachments.map((attachment) => ({
                  type: "image",
                  mimeType: attachment.mediaType,
                  data: Buffer.from(attachment.bytes).toString("base64"),
                }));
                return request(() =>
                  state.client.request("prompt", {
                    message: renderProviderTurnPrompt(input),
                    ...(images.length === 0 ? {} : { images }),
                  }),
                ).pipe(
                  Effect.asVoid,
                  Effect.tapError(() => Effect.sync(() => (state.promptActive = false))),
                );
              }),
            );
          }),
        ),
      // Pi's RPC `steer` queues a message into the running turn, delivered
      // after the current assistant step finishes its tool calls and before
      // the next model call (Pi's RPC command reference). A person's note and
      // a relayed subagent result both go as text.
      steer: ({ sessionId, message }) =>
        stateFor(sessionId).pipe(
          Effect.flatMap((state) => {
            if (
              !state.promptActive ||
              state.terminal ||
              state.compacting === true ||
              message.trim().length === 0
            )
              return Effect.succeed("unsupported" as const);
            return Effect.tryPromise({
              try: () => state.client.request("steer", { message }),
              catch: (error) => error,
            }).pipe(
              Effect.map(() => "steered" as const),
              // Pi answers a steer it will not take (an extension command, a
              // run that just ended) with a failed response, which leaves the
              // turn as it was.
              Effect.catch((error) =>
                error instanceof PiRpcFailure && error.kind === "remote"
                  ? Effect.succeed("unsupported" as const)
                  : Effect.fail(providerFailure(error)),
              ),
            );
          }),
        ),
      compact: ({ sessionId }) => {
        const state = sessions.get(sessionId);
        if (state === undefined || state.closed)
          return Effect.succeed({ kind: "refused", reason: "no-session" } as const);
        if (state.promptActive || state.compacting === true)
          return Effect.succeed({ kind: "refused", reason: "turn-running" } as const);
        state.compacting = true;
        state.promptActive = true;
        return Effect.tryPromise({
          // A compaction summarizes the conversation with the model, which
          // can take far longer than an ordinary request.
          try: () => state.client.request("compact", {}, { timeoutMs: PI_COMPACTION_TIMEOUT_MS }),
          catch: (error) => error,
        }).pipe(
          Effect.map((response) => {
            const result = record(response.data);
            const tokensBefore = result?.tokensBefore;
            const tokensAfter = result?.estimatedTokensAfter;
            factories.preparedCompactions.delete(String(sessionId));
            emit(state, { kind: "context-compacted", trigger: "requested" });
            return {
              kind: "compacted" as const,
              ...(typeof tokensBefore === "number" && Number.isSafeInteger(tokensBefore)
                ? { tokensBefore }
                : {}),
              ...(typeof tokensAfter === "number" && Number.isSafeInteger(tokensAfter)
                ? { tokensAfter }
                : {}),
            };
          }),
          // Pi writes the compaction entry only once the summary exists, but
          // a failed response does not say how far it got, so the session is
          // reported as possibly changed.
          Effect.catch((error) =>
            error instanceof PiRpcFailure && error.kind === "remote"
              ? Effect.succeed({
                  kind: "failed" as const,
                  message: `${runtimeName} did not compact the session.`,
                  sessionMayHaveChanged: true,
                })
              : Effect.fail(providerFailure(error)),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              state.compacting = false;
              state.promptActive = false;
            }),
          ),
        );
      },
      interrupt: (sessionId) =>
        stateFor(sessionId).pipe(
          Effect.flatMap((state) =>
            request(() => state.client.request("abort")).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  if (!state.terminal) {
                    if (state.usage !== undefined && !state.usageIncomplete)
                      emit(state, state.usage);
                    state.promptActive = false;
                    state.terminal = true;
                    cancelPendingTools(state);
                    emit(state, {
                      kind: "interrupted",
                      message: `${runtimeName} turn was interrupted.`,
                    });
                  }
                }),
              ),
              Effect.asVoid,
            ),
          ),
        ),
      stop: (sessionId) =>
        stateFor(sessionId).pipe(
          Effect.flatMap((state) =>
            Effect.promise(async () => {
              if (state.promptActive && !state.terminal) {
                await state.client.request("abort").catch(() => undefined);
              }
              if (
                options.sandboxPolicy === undefined &&
                state.completed &&
                releaseAtLeast(state.runtime.version, PI_WARM_REUSE_EARLIEST) &&
                state.approvals.size === 0 &&
                state.pendingTools.size === 0 &&
                [...state.tools.values()].every((tool) => tool.terminal) &&
                !state.runtime.isClosed()
              ) {
                state.closed = true;
                state.prediction?.close();
                state.runtime.detach();
                state.runtime.history.clear();
                for (const [id, tool] of [...state.tools].slice(-MAX_REMEMBERED_TOOL_CALLS))
                  state.runtime.history.set(id, tool.name);
                sessions.delete(sessionId);
                state.activeSession?.end();
                await options.runtimeRegistry.retainNativeSessionRuntime(
                  options.instanceId,
                  sessionId,
                  {
                    value: state.runtime,
                    compatibility: state.runtime.compatibility,
                    close: state.runtime.close,
                  },
                );
              } else {
                await closeState(state);
                sessions.delete(sessionId);
              }
            }),
          ),
        ),
      approvalCall: ({ sessionId, requestId }) =>
        sessions.get(sessionId)?.approvals.get(requestId)?.call,
      answerApproval: (input) =>
        stateFor(input.sessionId).pipe(
          Effect.flatMap((state) => {
            const pending = state.approvals.get(input.requestId);
            if (pending === undefined) {
              return Effect.fail(
                failure("protocol", `${runtimeName} approval request is not pending.`),
              );
            }
            state.approvals.delete(input.requestId);
            if (!decidesCodeEffectsByApproval(state.executionPolicy) && input.approved) {
              return request(() =>
                state.client.respondToUi(pending.uiId, { confirmed: false }),
              ).pipe(
                Effect.andThen(
                  Effect.fail(
                    failure("unauthorized", "This mode cannot approve provider actions."),
                  ),
                ),
              );
            }
            return request(() =>
              state.client.respondToUi(pending.uiId, { confirmed: input.approved }),
            );
          }),
        ),
      answerUserInput: () =>
        Effect.fail(
          failure("unsupported", `${runtimeName} does not expose provider user questions.`),
        ),
      answerTool: (input: ProviderToolAnswer) =>
        stateFor(input.sessionId).pipe(
          Effect.flatMap((state) => {
            const pending = state.pendingTools.get(input.requestId);
            if (pending === undefined) {
              return Effect.fail(
                failure("protocol", `${runtimeName} app-managed tool request is not pending.`),
              );
            }
            const answer = managedToolAnswer(input);
            state.client.noteToolAttachments?.(answer);
            pending.resolve(answer);
            return Effect.void;
          }),
        ),
    };
  });
}
