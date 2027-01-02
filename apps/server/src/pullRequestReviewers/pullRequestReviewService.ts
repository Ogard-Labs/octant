import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import {
  ActorId,
  AggregateId,
  AggregateVersion,
  CODE_PULL_REQUEST_LINK_AGGREGATE,
  CodeDigest,
  CorrelationId,
  EventId,
  PULL_REQUEST_REVIEW_AGGREGATE_TYPES,
  PULL_REQUEST_REVIEW_EVENT_NAMES,
  PullRequestReviewProjectSettingsEvent,
  PullRequestReviewPublicationRecordedEvent,
  PullRequestReviewPullRequestSettingsEvent,
  PullRequestReviewRunRecordedEvent,
  PullRequestReviewRunStartedEvent,
  PullRequestReviewThreadOverrideEvent,
  UtcTimestamp,
  decodeAgentRunId,
  decodeCodeReviewFindingId,
  decodeProviderSessionId,
  decodePullRequestReviewId,
  decodePullRequestReviewProjectView,
  decodePullRequestReviewPullRequestView,
  decodePullRequestReviewRequest,
  decodePullRequestReviewRunRecord,
  decodePullRequestReviewThreadView,
  type AgentRunId,
  type CodeReviewDiffAnchor,
  type CodeReviewFinding,
  type CodeReviewTarget,
  type ThreadWithCheckout,
  type ThreadId,
  type EventActor,
  type ProjectId,
  type ProviderInstanceId,
  type ProviderModel,
  type ProviderModelId,
  type ProviderModelOptionValues,
  type PullRequestReviewDiffSnapshot,
  type PullRequestReviewEffectiveConfig,
  type PullRequestReviewFindingProposal,
  type PullRequestReviewOutcome,
  type PullRequestReviewProjectSettings,
  type PullRequestReviewProjectSettingsCommand,
  type PullRequestReviewProjectView,
  type PullRequestReviewPullRequestSettings,
  type PullRequestReviewPullRequestSettingsCommand,
  type PullRequestReviewPullRequestView,
  type PullRequestReviewRoute,
  type PullRequestReviewRunRecord,
  type PullRequestReviewTarget,
  type PullRequestReviewThreadOverride,
  type PullRequestReviewThreadOverrideCommand,
  type PullRequestReviewThreadView,
  type PullRequestReviewTurnRefusalReason,
  type PullRequestReviewerId,
  type TurnUsage,
  type WindowId,
} from "@octant/contracts";
import {
  PULL_REQUEST_REVIEW_STRICT_MAX_HAND_BACK_ATTEMPTS,
  authorizePullRequestReviewSettingChange,
  decidePullRequestReviewHandBack,
  evaluatePullRequestReviewHeadCurrency,
  parseUnifiedDiff,
  pullRequestReviewLegacyTargetKey,
  pullRequestReviewNodeTargetKey,
  pullRequestReviewerExecutionPolicy,
  resolveEffectivePullRequestReviewConfig,
  shouldStartPullRequestReviewForHead,
  type PrincipalKind,
} from "@octant/domain";
import {
  emptyPullRequestLinkRegistryState,
  resolvePullRequestLink,
  type PullRequestLinkRegistryState,
} from "@octant/domain/pull-request-identity-policy";
import type {
  PullRequestReviewDiffResult,
  PullRequestReviewHandBackResult,
  PullRequestReviewRecordFindingsResult,
  PullRequestReviewSummaryCommentResult,
  PullRequestReviewTurnInput,
  PullRequestReviewTurnResult,
} from "@octant/plugin-host/ports/pull-request-reviewer";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import { Cause, Effect, Exit, Fiber, Schema, Stream } from "effect";
import { deriveCodeFileId } from "../checkout/codeFileIdentity";
import { retainedReviewTarget, type RetainedCodeReview } from "../checkout/codeReviewComparison";
import {
  decodePullRequestLinkEnvelopeEvent,
  type PullRequestLinkReader,
} from "../checkout/pullRequestLinkService";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";
import { subscribeThenSend } from "../providers/providerEventDelivery";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { decodeSpendCeilingReservationId, type SpendCeilingService } from "../spendCeilingService";
import type { TurnMetricsStore } from "../metrics/turnMetricsStore";
import {
  pullRequestLinkBucketKey,
  resolvePullRequestReviewIdentity,
  stepPullRequestLinkReplay,
  type ResolvedPullRequestReviewIdentity,
} from "./pullRequestReviewIdentity";
import type { PullRequestReviewerRegistry } from "./pullRequestReviewerRegistry";
import { SECOND_MODEL_PULL_REQUEST_REVIEWER_ID } from "./secondModelPullRequestReviewer";

const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCodeDigest = Schema.decodeUnknownSync(CodeDigest);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

const REVIEW_TURN_TIMEOUT_MS = 120_000;
const MAX_REVIEW_TURN_TEXT_CHARS = 64 * 1024;
const OUTSIDE_CONTENT_SOURCE_LABEL = "pull-request-review";
const EFFORT_OPTION_IDS: ReadonlyArray<string> = [
  "reasoning",
  "effort",
  "thinking",
  "reasoning_effort",
  "thought_level",
];

export type ResolvedReviewModelOptions =
  | Readonly<{ status: "ok"; modelOptionValues?: ProviderModelOptionValues }>
  | Readonly<{ status: "refused"; reason: "route-refused"; detail: string }>;

/**
 * Translates a configured reviewer effort string into the normalized
 * `ProviderModelOptionValues` key declared by the selected model in the
 * provider's catalog (for example `reasoning` on Codex, `effort` on Claude,
 * `thinking` or `effort` on ACP agents). Refuses unsupported values instead of
 * silently running at the provider default while recording the requested effort.
 */
export function resolvePullRequestReviewModelOptions(
  model: ProviderModel | undefined,
  effort: string | undefined,
): ResolvedReviewModelOptions {
  if (effort === undefined) {
    return { status: "ok" };
  }
  if (model === undefined) {
    return {
      status: "refused",
      reason: "route-refused",
      detail: `The reviewer model's catalog options are unavailable, so effort "${effort}" cannot be verified. Octant will not fall back silently.`,
    };
  }
  const selectionOptions = model.options.filter((option) => option.kind === "selection");
  let matchedOption:
    | Extract<ProviderModel["options"][number], { readonly kind: "selection" }>
    | undefined;
  for (const preferredId of EFFORT_OPTION_IDS) {
    matchedOption = selectionOptions.find((option) => option.id === preferredId);
    if (matchedOption !== undefined) break;
  }
  if (matchedOption === undefined) {
    return {
      status: "refused",
      reason: "route-refused",
      detail: `Model ${String(model.id)} does not declare a configurable effort option, so effort "${effort}" cannot be applied.`,
    };
  }
  if (!matchedOption.values.includes(effort)) {
    return {
      status: "refused",
      reason: "route-refused",
      detail: `Effort "${effort}" is not supported by ${String(model.id)} (supported: ${matchedOption.values.join(", ")}).`,
    };
  }
  return {
    status: "ok",
    modelOptionValues: { [matchedOption.id]: effort },
  };
}

export function registerPullRequestReviewEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(
      PULL_REQUEST_REVIEW_EVENT_NAMES.projectSettingsUpdated,
      1,
      PullRequestReviewProjectSettingsEvent,
    )
    .register(
      PULL_REQUEST_REVIEW_EVENT_NAMES.threadOverrideUpdated,
      1,
      PullRequestReviewThreadOverrideEvent,
    )
    .register(
      PULL_REQUEST_REVIEW_EVENT_NAMES.pullRequestSettingsUpdated,
      1,
      PullRequestReviewPullRequestSettingsEvent,
    )
    .register(PULL_REQUEST_REVIEW_EVENT_NAMES.runStarted, 1, PullRequestReviewRunStartedEvent)
    .register(
      PULL_REQUEST_REVIEW_EVENT_NAMES.publicationRecorded,
      1,
      PullRequestReviewPublicationRecordedEvent,
    )
    .register(PULL_REQUEST_REVIEW_EVENT_NAMES.runRecorded, 1, PullRequestReviewRunRecordedEvent);
}

/** Observed PR snapshot fact handed in when PR metadata refreshes or a worker turn settles. */
export interface ObservedPullRequestHead {
  readonly target: PullRequestReviewTarget;
  readonly threadId: ThreadId;
  readonly headSha: string;
  readonly baseRef: string;
  readonly baseSha?: string;
  readonly state: "open" | "draft" | "closed" | "merged";
}

export interface PullRequestReviewRouteInspection {
  readonly status: "ready" | "refused";
  readonly driver?: ProviderDriver;
  readonly model?: ProviderModel;
  readonly modelOptionValues?: ProviderModelOptionValues;
  readonly reason?: PullRequestReviewTurnRefusalReason;
  readonly detail?: string;
}

export interface PullRequestReviewDiffCapture {
  readonly snapshot: PullRequestReviewDiffSnapshot;
  /** Raw unified diff text used only for line-number snapping before host anchor resolution. */
  readonly diffText?: string;
  /** Host target resolver backed by `CodeOperationService.resolveReviewTarget`. */
  readonly resolveTarget?: (input: {
    readonly path: string;
    readonly side: "original" | "modified";
    readonly line: number;
  }) => Promise<CodeReviewTarget | undefined>;
  readonly retained?: RetainedCodeReview;
  readonly anchorByPath?: ReadonlyMap<string, CodeReviewDiffAnchor>;
}

export interface PullRequestReviewThreadPort {
  readThread(threadId: ThreadId): ThreadWithCheckout | undefined;
  isWorkerTurnActive(threadId: ThreadId): boolean;
  isStrict(threadId: ThreadId): boolean;
  maxStrictHandBackAttempts(): number;
  markOutsideContent(threadId: ThreadId, contentReference: string, sourceLabel: string): boolean;
  startWorkerTurn(threadId: ThreadId, text: string): Promise<boolean>;
  notifyPerson?(threadId: ThreadId, reason: string): Promise<void>;
}

export interface PullRequestReviewAuthorityPort {
  canAccessProject(windowId: WindowId, projectId: ProjectId): boolean | Promise<boolean>;
  authorizePullRequest(
    windowId: WindowId,
    target: PullRequestReviewTarget,
  ): Promise<
    | {
        readonly status: "authorized";
        readonly linkedThreadIds: ReadonlyArray<string>;
        readonly canonicalTarget?: PullRequestReviewTarget;
        readonly pullRequestNodeId?: string;
      }
    | { readonly status: "not-authorized" }
    | { readonly status: "disconnected" }
  >;
  /**
   * Whether a Project's pull requests live on GitLab, read without waiting on
   * glab. The reviewer refuses there once the window's access to the
   * Project is confirmed, before the pull request is authorized.
   */
  projectForge?(projectId: ProjectId): Promise<"gitlab" | undefined>;
}

/**
 * The reviewer reads a pull request's diff and posts through GitHub, and keeps
 * its settings on a GitHub link, so it does not run on a GitLab merge request yet.
 */
export const REVIEWER_NOT_ON_GITLAB = "The reviewer does not run on GitLab merge requests yet.";

export interface PullRequestReviewFindingWriter {
  create(
    input: Omit<CodeReviewFinding, "state" | "version" | "createdAt" | "updatedAt">,
  ): Promise<CodeReviewFinding>;
}

export interface PullRequestReviewTurnExecutionInput {
  readonly route: PullRequestReviewRoute;
  readonly thread: ThreadWithCheckout;
  readonly prompt: string;
  readonly systemInstructions?: string;
  readonly signal: AbortSignal;
}

export type PullRequestReviewTurnExecutionResult =
  | {
      readonly status: "completed";
      readonly sessionId: string;
      readonly text: string;
      readonly usage?: TurnUsage;
    }
  | {
      readonly status: "refused";
      readonly reason: PullRequestReviewTurnRefusalReason;
      readonly detail: string;
    }
  | { readonly status: "cancelled"; readonly usage?: TurnUsage }
  | { readonly status: "failed"; readonly detail: string; readonly usage?: TurnUsage };

export interface PullRequestReviewHostRuntimePort {
  readCurrentHeadSha(
    target: PullRequestReviewTarget,
    signal: AbortSignal,
  ): Promise<string | undefined>;
  capturePullRequestDiff(
    input: {
      readonly target: PullRequestReviewTarget;
      readonly thread: ThreadWithCheckout;
      readonly headSha: string;
      readonly baseRef: string;
      readonly baseSha?: string;
    },
    signal: AbortSignal,
  ): Promise<
    | { readonly status: "ready"; readonly capture: PullRequestReviewDiffCapture }
    | { readonly status: "stale"; readonly currentHeadSha?: string }
    | { readonly status: "unavailable" }
  >;
  inspectRoute(input: {
    readonly route: PullRequestReviewRoute;
    readonly projectId: ProjectId;
  }): PullRequestReviewRouteInspection;
  /** Optional override for tests; production executes directly on the inspected ProviderDriver at Plan's read-only gate. */
  executeReadOnlyTurn?: (
    input: PullRequestReviewTurnExecutionInput,
  ) => Promise<PullRequestReviewTurnExecutionResult>;
  /** Scratch directory outside the Project when executing a read-only turn on a ProviderDriver. */
  readonly scratchRoot: string;
  postSummaryComment(
    input: { readonly target: PullRequestReviewTarget; readonly body: string },
    signal: AbortSignal,
  ): Promise<PullRequestReviewSummaryCommentResult>;
  readonly findings: PullRequestReviewFindingWriter;
  readonly spendCeiling?: Pick<SpendCeilingService, "admit" | "settle" | "abandon">;
  readonly turnMetrics?: Pick<TurnMetricsStore, "record">;
  /**
   * Records provider usage under the reviewed thread. When `usage` is absent,
   * records an explicit unreported spend entry (`providerReported: false`) so
   * unknown spend remains visible to spend ceilings.
   */
  readonly recordUsage?: (input: {
    readonly threadId: ThreadId;
    readonly projectId: ProjectId;
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
    readonly usage?: TurnUsage | undefined;
  }) => void;
}

export type PullRequestReviewSettingResult<TView> =
  | { readonly status: "ok"; readonly view: TView }
  | {
      readonly status: "refused";
      readonly reason: "not-authorized" | "not-found" | "no-route-configured" | "unsupported";
      readonly message: string;
      /** The choice saved where the reviewer does not run, so a page can show it and turn it off. */
      readonly saved?: TView;
    };

interface RunFold {
  readonly records: PullRequestReviewRunRecord[];
  /** Heads that settled with a completed (clean or findings-recorded) review. */
  readonly completedHeadShas: Set<string>;
  /** Heads that already started or settled (never auto-repeated on poll or restart). */
  readonly reviewedHeadShas: Set<string>;
  /** Heads where a summary comment publication intent or completion was journaled. */
  readonly publishedCommentHeads: Set<string>;
  /** Heads where a worker hand-back intent or completion was journaled. */
  readonly handedBackHeads: Set<string>;
  /** Unique review ids already counted toward `handBackAttempts`. */
  readonly countedHandBackReviews: Set<string>;
  /** In-flight runs journaled as started without a matching terminal `run-recorded`. */
  readonly pendingStarts: Map<string, PullRequestReviewRunStartedEvent>;
  handBackAttempts: number;
}

interface InFlightReview {
  readonly headSha: string;
  readonly abort: AbortController;
}

function localSystemActor(): EventActor {
  return { kind: "system", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) };
}

/** Deterministic RFC 4122 UUID derived from a pull request target key for journal aggregate identity. */
function targetAggregateId(key: string) {
  const bytes = Buffer.from(
    createHash("sha256").update(`pr-review:${key}`).digest().subarray(0, 16),
  );
  const versionByte = bytes[6] ?? 0;
  const variantByte = bytes[8] ?? 0;
  bytes[6] = (versionByte & 0x0f) | 0x50;
  bytes[8] = (variantByte & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return decodeAggregateId(
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`,
  );
}

function defaultProjectSettings(projectId: ProjectId): PullRequestReviewProjectSettings {
  return {
    projectId,
    enabled: false,
    postSummaryComment: false,
    version: decodeAggregateVersion(0),
  };
}

function defaultThreadOverride(threadId: ThreadId): PullRequestReviewThreadOverride {
  return {
    threadId,
    mode: "inherit",
    version: decodeAggregateVersion(0),
  };
}

function defaultPullRequestSettings(
  target: PullRequestReviewTarget,
): PullRequestReviewPullRequestSettings {
  return {
    target,
    sendBlockingFindingsToWorker: false,
    version: decodeAggregateVersion(0),
  };
}

function formatHandBackTurnText(input: {
  readonly target: PullRequestReviewTarget;
  readonly headSha: string;
  readonly findings: ReadonlyArray<CodeReviewFinding>;
  readonly attempt: number;
  readonly maxStrictAttempts?: number;
}): string {
  const shortSha = input.headSha.slice(0, 7);
  const attemptNote =
    input.maxStrictAttempts === undefined
      ? `Automatic review hand-back attempt ${input.attempt}.`
      : `Automatic review hand-back attempt ${input.attempt} of ${input.maxStrictAttempts}.`;
  const bullets = input.findings.map((finding) => {
    const loc =
      finding.location.kind === "line"
        ? `line ${finding.location.line}`
        : `lines ${finding.location.startLine}-${finding.location.endLine}`;
    return `- [${finding.severity}] ${String(finding.path)} (${loc}): ${finding.summary}`;
  });
  return [
    "Octant rules for this pull request:",
    "- Never force-push or rewrite pushed history.",
    "- Merge the base branch instead of rebasing if needed.",
    "- Verify fixes locally and push a new commit to the pull request branch.",
    "",
    `The second-model pull request reviewer reported ${input.findings.length} blocking ${input.findings.length === 1 ? "finding" : "findings"} on ${String(input.target.repositoryOwner)}/${String(input.target.repositoryName)}#${input.target.number} at head ${shortSha}. ${attemptNote}`,
    "",
    "--- BEGIN OUTSIDE CONTENT (pull-request-review) ---",
    ...bullets,
    "--- END OUTSIDE CONTENT ---",
  ].join("\n");
}

export async function runDriverReadOnlyTurn(input: {
  readonly driver: ProviderDriver;
  readonly route: PullRequestReviewRoute;
  readonly modelOptionValues?: ProviderModelOptionValues;
  readonly scratchRoot: string;
  readonly sessionId: string;
  readonly prompt: string;
  readonly systemInstructions?: string;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}): Promise<PullRequestReviewTurnExecutionResult> {
  if (input.signal.aborted) return { status: "cancelled" };
  const sessionId = decodeProviderSessionId(input.sessionId);
  let observedUsage: TurnUsage | undefined;

  const program = Effect.gen(function* () {
    const connection = yield* input.driver.acquire({
      instanceId: input.route.providerInstanceId,
      projectRoot: input.scratchRoot,
      mode: THREAD_ROUTE.checkout,
    });
    yield* Effect.addFinalizer(() =>
      connection.stop(sessionId).pipe(Effect.catch(() => Effect.void)),
    );
    // Plan's read-only gate is enforced regardless of the parent thread's level,
    // with zero tools and single-use isolation.
    yield* connection.start({
      sessionId,
      modelId: input.route.modelId,
      executionPolicy: "plan",
      singleUse: true,
      tools: [],
      ...(input.modelOptionValues === undefined
        ? {}
        : { modelOptionValues: input.modelOptionValues }),
    });

    let text = "";
    let completed = false;
    let interrupted = false;
    let failureMessage: string | undefined;

    const collected = yield* subscribeThenSend({
      connection,
      consume: (events) =>
        events.pipe(
          Stream.filter((event) => event.sessionId === sessionId),
          Stream.takeUntil(
            (event) =>
              event.kind === "completed" || event.kind === "failed" || event.kind === "interrupted",
          ),
          Stream.runForEach((event) =>
            Effect.sync(() => {
              if (event.kind === "text-delta" && text.length < MAX_REVIEW_TURN_TEXT_CHARS) {
                text += event.text;
              }
              if (event.kind === "completed") completed = true;
              if (event.kind === "interrupted") interrupted = true;
              if (event.kind === "failed") failureMessage = event.failure.message;
              if (event.kind === "usage") {
                observedUsage = {
                  inputTokens: event.inputTokens,
                  outputTokens: event.outputTokens,
                  ...(event.reasoningTokens === undefined
                    ? {}
                    : { reasoningTokens: event.reasoningTokens }),
                  ...(event.cacheReadInputTokens === undefined
                    ? {}
                    : { cacheReadInputTokens: event.cacheReadInputTokens }),
                  ...(event.cacheWriteInputTokens === undefined
                    ? {}
                    : { cacheWriteInputTokens: event.cacheWriteInputTokens }),
                  ...(event.costUsd === undefined ? {} : { costUsd: event.costUsd }),
                  ...(event.estimatedCostUsd === undefined
                    ? {}
                    : { estimatedCostUsd: event.estimatedCostUsd }),
                };
              }
            }),
          ),
        ),
      send: connection.send({
        sessionId,
        prompt: input.prompt,
        context:
          input.systemInstructions === undefined
            ? []
            : [{ kind: "instructions", text: input.systemInstructions }],
        attachments: [],
        tools: [],
      }),
    });

    yield* Fiber.join(collected);
    if (failureMessage !== undefined) {
      return {
        status: "failed" as const,
        detail: failureMessage,
        ...(observedUsage === undefined ? {} : { usage: observedUsage }),
      };
    }
    if (interrupted) {
      return {
        status: "cancelled" as const,
        ...(observedUsage === undefined ? {} : { usage: observedUsage }),
      };
    }
    if (!completed) {
      return {
        status: "failed" as const,
        detail: "The reviewer turn ended without completing.",
        ...(observedUsage === undefined ? {} : { usage: observedUsage }),
      };
    }
    return {
      status: "completed" as const,
      sessionId: String(sessionId),
      text,
      ...(observedUsage === undefined ? {} : { usage: observedUsage }),
    };
  });

  const scopedEffect = Effect.scoped(program).pipe(
    Effect.timeoutOrElse({
      duration: input.timeoutMs,
      orElse: () =>
        Effect.succeed<PullRequestReviewTurnExecutionResult>({
          status: "failed",
          detail: "The pull request review turn timed out.",
          ...(observedUsage === undefined ? {} : { usage: observedUsage }),
        }),
    }),
  );

  // Fork and explicitly interrupt on abort so Effect runs scoped `connection.stop`
  // finalizers and releases provider resources before returning.
  const fiber = Effect.runFork(scopedEffect);
  let interrupting: Promise<void> | undefined;
  const onAbort = () => {
    interrupting ??= Effect.runPromise(Fiber.interrupt(fiber)).then(
      () => undefined,
      () => undefined,
    );
  };
  if (input.signal.aborted) {
    onAbort();
  } else {
    input.signal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    const exit = await Effect.runPromise(Fiber.await(fiber));
    if (interrupting !== undefined) await interrupting;
    if (Exit.isSuccess(exit)) {
      return exit.value;
    }
    if (Cause.hasInterruptsOnly(exit.cause) || input.signal.aborted) {
      return {
        status: "cancelled",
        ...(observedUsage === undefined ? {} : { usage: observedUsage }),
      };
    }
    return {
      status: "failed",
      detail: "The configured reviewer provider could not be reached.",
      ...(observedUsage === undefined ? {} : { usage: observedUsage }),
    };
  } catch {
    return {
      status: "failed",
      detail: "The configured reviewer provider could not be reached.",
      ...(observedUsage === undefined ? {} : { usage: observedUsage }),
    };
  } finally {
    input.signal.removeEventListener("abort", onAbort);
  }
}

export interface PullRequestReviewServiceOptions {
  readonly registry: PullRequestReviewerRegistry;
  readonly journal: Pick<Journal, "append" | "replayAggregateType">;
  readonly pullRequestLinks?: PullRequestLinkReader;
  readonly authority: PullRequestReviewAuthorityPort;
  readonly threads: PullRequestReviewThreadPort;
  readonly runtime: PullRequestReviewHostRuntimePort;
  readonly uuid: () => string;
  readonly clock?: () => string;
  readonly defaultReviewerId?: PullRequestReviewerId;
  readonly turnTimeoutMs?: number;
}

/**
 * Host service owning journaled pull request reviewer settings, per-head
 * deduplication, host-mediated read-only execution through
 * `PullRequestReviewerRegistry`, spend/metrics accounting, and Review pane
 * status queries.
 */
export class PullRequestReviewService {
  readonly #registry: PullRequestReviewerRegistry;
  readonly #journal: Pick<Journal, "append" | "replayAggregateType">;
  readonly #pullRequestLinks: PullRequestLinkReader | undefined;
  readonly #authority: PullRequestReviewAuthorityPort;
  readonly #threads: PullRequestReviewThreadPort;
  readonly #runtime: PullRequestReviewHostRuntimePort;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #defaultReviewerId: PullRequestReviewerId;
  readonly #turnTimeoutMs: number;

  readonly #projectSettings = new Map<string, PullRequestReviewProjectSettings>();
  readonly #threadOverrides = new Map<string, PullRequestReviewThreadOverride>();
  readonly #prSettings = new Map<string, PullRequestReviewPullRequestSettings>();
  readonly #prSettingsOrder = new Map<string, number>();
  readonly #prSettingsAggregateVersions = new Map<string, number>();
  readonly #runs = new Map<string, RunFold>();
  readonly #runAggregateVersions = new Map<string, number>();
  readonly #recordSequence = new WeakMap<PullRequestReviewRunRecord, number>();
  readonly #latestByThread = new Map<string, PullRequestReviewRunRecord>();
  readonly #inFlightByTarget = new Map<string, InFlightReview>();
  #eventOrder = 0;

  constructor(options: PullRequestReviewServiceOptions) {
    this.#registry = options.registry;
    this.#journal = options.journal;
    this.#pullRequestLinks = options.pullRequestLinks;
    this.#authority = options.authority;
    this.#threads = options.threads;
    this.#runtime = options.runtime;
    this.#uuid = options.uuid;
    this.#clock = options.clock ?? (() => new Date().toISOString());
    this.#defaultReviewerId = options.defaultReviewerId ?? SECOND_MODEL_PULL_REQUEST_REVIEWER_ID;
    this.#turnTimeoutMs = options.turnTimeoutMs ?? REVIEW_TURN_TIMEOUT_MS;
    this.#hydrate();
  }

  #offeredReviewers() {
    return this.#registry.list().map((entry) => ({
      reviewerId: entry.reviewerId,
      displayName: entry.displayName,
    }));
  }

  #projectSettingsFor(projectId: ProjectId): PullRequestReviewProjectSettings {
    return this.#projectSettings.get(String(projectId)) ?? defaultProjectSettings(projectId);
  }

  #threadOverrideFor(threadId: ThreadId): PullRequestReviewThreadOverride {
    return this.#threadOverrides.get(String(threadId)) ?? defaultThreadOverride(threadId);
  }

  #resolveIdentity(
    target: PullRequestReviewTarget,
    authority?: {
      readonly canonicalTarget?: PullRequestReviewTarget;
      readonly pullRequestNodeId?: string;
    },
    trustTargetNodeId = false,
  ): ResolvedPullRequestReviewIdentity {
    const resolved = resolvePullRequestReviewIdentity({
      target,
      pullRequestLinks: this.#pullRequestLinks,
      canonicalTarget: authority?.canonicalTarget,
      pullRequestNodeId: authority?.pullRequestNodeId,
      trustTargetNodeId,
    });
    for (const fromKey of resolved.adoptKeys) {
      this.#mergeBuckets(fromKey, resolved.bucketKey);
    }
    return resolved;
  }

  #mergeBuckets(fromKey: string, toKey: string): void {
    if (fromKey === toKey) return;
    const sourceSettings = this.#prSettings.get(fromKey);
    if (sourceSettings !== undefined) {
      const sourceOrder = this.#prSettingsOrder.get(fromKey) ?? 0;
      const destOrder = this.#prSettingsOrder.get(toKey) ?? -1;
      if (!this.#prSettings.has(toKey) || sourceOrder >= destOrder) {
        this.#prSettings.set(toKey, sourceSettings);
        this.#prSettingsOrder.set(toKey, sourceOrder);
      }
      this.#prSettings.delete(fromKey);
      this.#prSettingsOrder.delete(fromKey);
    }

    const sourceRun = this.#runs.get(fromKey);
    if (sourceRun !== undefined) {
      const destRun = this.#runs.get(toKey);
      if (destRun === undefined) {
        this.#runs.set(toKey, sourceRun);
      } else {
        destRun.records.push(...sourceRun.records);
        destRun.records.sort(
          (left, right) =>
            (this.#recordSequence.get(left) ?? 0) - (this.#recordSequence.get(right) ?? 0),
        );
        for (const sha of sourceRun.completedHeadShas) destRun.completedHeadShas.add(sha);
        for (const sha of sourceRun.reviewedHeadShas) destRun.reviewedHeadShas.add(sha);
        for (const sha of sourceRun.publishedCommentHeads) destRun.publishedCommentHeads.add(sha);
        for (const sha of sourceRun.handedBackHeads) destRun.handedBackHeads.add(sha);
        for (const id of sourceRun.countedHandBackReviews) destRun.countedHandBackReviews.add(id);
        destRun.handBackAttempts = destRun.countedHandBackReviews.size;
        for (const [id, pending] of sourceRun.pendingStarts) {
          if (!destRun.pendingStarts.has(id)) destRun.pendingStarts.set(id, pending);
        }
      }
      this.#runs.delete(fromKey);
    }

    const inFlight = this.#inFlightByTarget.get(fromKey);
    if (inFlight !== undefined) {
      if (!this.#inFlightByTarget.has(toKey)) {
        this.#inFlightByTarget.set(toKey, inFlight);
      }
      this.#inFlightByTarget.delete(fromKey);
    }
  }

  #prSettingsForKey(
    bucketKey: string,
    target: PullRequestReviewTarget,
  ): PullRequestReviewPullRequestSettings {
    return this.#prSettings.get(bucketKey) ?? defaultPullRequestSettings(target);
  }

  #runFoldForKey(bucketKey: string): RunFold {
    const existing = this.#runs.get(bucketKey);
    if (existing !== undefined) return existing;
    const created: RunFold = {
      records: [],
      completedHeadShas: new Set<string>(),
      reviewedHeadShas: new Set<string>(),
      publishedCommentHeads: new Set<string>(),
      handedBackHeads: new Set<string>(),
      countedHandBackReviews: new Set<string>(),
      pendingStarts: new Map<string, PullRequestReviewRunStartedEvent>(),
      handBackAttempts: 0,
    };
    this.#runs.set(bucketKey, created);
    return created;
  }

  #effectiveConfigFor(input: {
    readonly projectId: ProjectId;
    readonly threadId?: ThreadId;
    readonly target?: PullRequestReviewTarget;
    readonly targetKey?: string;
  }): PullRequestReviewEffectiveConfig {
    const project = this.#projectSettingsFor(input.projectId);
    const thread =
      input.threadId === undefined ? undefined : this.#threadOverrideFor(input.threadId);
    const pr =
      input.target === undefined || input.targetKey === undefined
        ? undefined
        : this.#prSettingsForKey(input.targetKey, input.target);
    const reviewerId = project.reviewerId ?? this.#defaultReviewerId;
    return resolveEffectivePullRequestReviewConfig({
      projectEnabled: project.enabled,
      projectReviewerId: project.reviewerId,
      projectRoute: project.route,
      postSummaryComment: project.postSummaryComment,
      threadMode: thread?.mode ?? "inherit",
      threadRoute: thread?.route,
      sendBlockingFindingsToWorker: pr?.sendBlockingFindingsToWorker ?? false,
      defaultReviewerId: this.#defaultReviewerId,
      reviewerOffered: this.#registry.has(reviewerId),
    });
  }

  /** The model the person picked for this Project's review guides; there is no default. */
  guideRoute(projectId: ProjectId): PullRequestReviewRoute | undefined {
    return this.#projectSettingsFor(projectId).guideRoute;
  }

  async queryProjectSettings(
    windowId: WindowId,
    projectId: ProjectId,
  ): Promise<PullRequestReviewSettingResult<PullRequestReviewProjectView>> {
    const onGitlab = await this.#onGitlab(windowId, projectId);
    if (!(await this.#authority.canAccessProject(windowId, projectId))) {
      return {
        status: "refused",
        reason: "not-authorized",
        message: "This window cannot access that Project.",
      };
    }
    const view = decodePullRequestReviewProjectView({
      settings: this.#projectSettingsFor(projectId),
      offeredReviewers: this.#offeredReviewers(),
    });
    return onGitlab
      ? { status: "refused", reason: "unsupported", message: REVIEWER_NOT_ON_GITLAB, saved: view }
      : { status: "ok", view };
  }

  async updateProjectSettings(
    windowId: WindowId,
    command: PullRequestReviewProjectSettingsCommand,
    principalKind: PrincipalKind,
    actor: EventActor,
  ): Promise<PullRequestReviewSettingResult<PullRequestReviewProjectView>> {
    if (!authorizePullRequestReviewSettingChange(principalKind).allowed) {
      return {
        status: "refused",
        reason: "not-authorized",
        message:
          "Pull request reviewer settings may only be changed from a local window or a device paired by the host's person.",
      };
    }
    const onGitlab = command.enabled && (await this.#onGitlab(windowId, command.projectId));
    if (!(await this.#authority.canAccessProject(windowId, command.projectId))) {
      return {
        status: "refused",
        reason: "not-authorized",
        message: "This window cannot access that Project.",
      };
    }
    const existing = this.#projectSettingsFor(command.projectId);
    // What was turned on before the Project moved to GitLab can still be turned off there.
    if (onGitlab && !existing.enabled) {
      return { status: "refused", reason: "unsupported", message: REVIEWER_NOT_ON_GITLAB };
    }
    const route = command.route === null ? undefined : (command.route ?? existing.route);
    // No default model: stays off until a provider and model are picked.
    if (command.enabled && route === undefined) {
      return {
        status: "refused",
        reason: "no-route-configured",
        message: "Pick a reviewer provider and model before turning pull request reviews on.",
      };
    }
    const reviewerId = command.reviewerId ?? existing.reviewerId ?? this.#defaultReviewerId;
    const guideRoute =
      command.guideRoute === null ? undefined : (command.guideRoute ?? existing.guideRoute);
    const occurredAt = decodeTimestamp(this.#clock());
    const nextVersion = decodeAggregateVersion(existing.version + 1);
    const payload = {
      kind: "pull-request-review-project-settings-updated" as const,
      projectId: command.projectId,
      enabled: command.enabled,
      reviewerId,
      ...(route === undefined ? {} : { route }),
      postSummaryComment: command.postSummaryComment,
      ...(guideRoute === undefined ? {} : { guideRoute }),
    };
    this.#journal.append({
      aggregate: {
        aggregateType: PULL_REQUEST_REVIEW_AGGREGATE_TYPES.projectSettings,
        aggregateId: decodeAggregateId(String(command.projectId)),
      },
      expectedVersion: existing.version,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName: PULL_REQUEST_REVIEW_EVENT_NAMES.projectSettingsUpdated,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor,
          occurredAt,
          payload,
        },
      ],
    });
    const updated: PullRequestReviewProjectSettings = {
      projectId: command.projectId,
      enabled: command.enabled,
      reviewerId,
      ...(route === undefined ? {} : { route }),
      postSummaryComment: command.postSummaryComment,
      ...(guideRoute === undefined ? {} : { guideRoute }),
      version: nextVersion,
      updatedAt: occurredAt,
    };
    this.#projectSettings.set(String(command.projectId), updated);
    return {
      status: "ok",
      view: decodePullRequestReviewProjectView({
        settings: updated,
        offeredReviewers: this.#offeredReviewers(),
      }),
    };
  }

  async queryThreadSettings(
    windowId: WindowId,
    threadId: ThreadId,
  ): Promise<PullRequestReviewSettingResult<PullRequestReviewThreadView>> {
    const thread = this.#threads.readThread(threadId);
    if (thread === undefined) {
      return { status: "refused", reason: "not-found", message: "Thread was not found." };
    }
    if (await this.#onGitlab(windowId, thread.projectId)) {
      return { status: "refused", reason: "unsupported", message: REVIEWER_NOT_ON_GITLAB };
    }
    if (!(await this.#authority.canAccessProject(windowId, thread.projectId))) {
      return {
        status: "refused",
        reason: "not-authorized",
        message: "This window cannot access that thread's Project.",
      };
    }
    const latestReview = this.#latestByThread.get(String(threadId));
    return {
      status: "ok",
      view: decodePullRequestReviewThreadView({
        override: this.#threadOverrideFor(threadId),
        projectSettings: this.#projectSettingsFor(thread.projectId),
        effective: this.#effectiveConfigFor({ projectId: thread.projectId, threadId }),
        ...(latestReview === undefined ? {} : { latestReview }),
        offeredReviewers: this.#offeredReviewers(),
      }),
    };
  }

  async updateThreadOverride(
    windowId: WindowId,
    command: PullRequestReviewThreadOverrideCommand,
    principalKind: PrincipalKind,
    actor: EventActor,
  ): Promise<PullRequestReviewSettingResult<PullRequestReviewThreadView>> {
    if (!authorizePullRequestReviewSettingChange(principalKind).allowed) {
      return {
        status: "refused",
        reason: "not-authorized",
        message:
          "Pull request reviewer overrides may only be changed from a local window or a device paired by the host's person.",
      };
    }
    const thread = this.#threads.readThread(command.threadId);
    if (thread === undefined) {
      return { status: "refused", reason: "not-found", message: "Thread was not found." };
    }
    const onGitlab =
      command.mode !== "disabled" && (await this.#onGitlab(windowId, thread.projectId));
    if (!(await this.#authority.canAccessProject(windowId, thread.projectId))) {
      return {
        status: "refused",
        reason: "not-authorized",
        message: "This window cannot access that thread's Project.",
      };
    }
    const existing = this.#threadOverrideFor(command.threadId);
    const project = this.#projectSettingsFor(thread.projectId);
    // A thread that was off turns on too by following a Project whose reviewer is on.
    const turnsOn =
      (command.mode === "enabled" && existing.mode !== "enabled") ||
      (command.mode === "inherit" && existing.mode === "disabled" && project.enabled);
    if (onGitlab && turnsOn) {
      return { status: "refused", reason: "unsupported", message: REVIEWER_NOT_ON_GITLAB };
    }
    const route = command.route === null ? undefined : (command.route ?? existing.route);
    if (command.mode === "enabled" && (route ?? project.route) === undefined) {
      return {
        status: "refused",
        reason: "no-route-configured",
        message: "Pick a reviewer provider and model before turning review on for this thread.",
      };
    }
    const occurredAt = decodeTimestamp(this.#clock());
    const nextVersion = decodeAggregateVersion(existing.version + 1);
    const payload = {
      kind: "pull-request-review-thread-override-updated" as const,
      threadId: command.threadId,
      mode: command.mode,
      ...(route === undefined ? {} : { route }),
    };
    this.#journal.append({
      aggregate: {
        aggregateType: PULL_REQUEST_REVIEW_AGGREGATE_TYPES.threadOverride,
        aggregateId: decodeAggregateId(String(command.threadId)),
      },
      expectedVersion: existing.version,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName: PULL_REQUEST_REVIEW_EVENT_NAMES.threadOverrideUpdated,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor,
          occurredAt,
          payload,
        },
      ],
    });
    const updated: PullRequestReviewThreadOverride = {
      threadId: command.threadId,
      mode: command.mode,
      ...(route === undefined ? {} : { route }),
      version: nextVersion,
      updatedAt: occurredAt,
    };
    this.#threadOverrides.set(String(command.threadId), updated);
    const latestReview = this.#latestByThread.get(String(command.threadId));
    return {
      status: "ok",
      view: decodePullRequestReviewThreadView({
        override: updated,
        projectSettings: project,
        effective: this.#effectiveConfigFor({
          projectId: thread.projectId,
          threadId: command.threadId,
        }),
        ...(latestReview === undefined ? {} : { latestReview }),
        offeredReviewers: this.#offeredReviewers(),
      }),
    };
  }

  /**
   * Whether the reviewer refuses as not running on GitLab. The window's
   * access to the Project is checked first, so a window that may not see the
   * Project gets the ordinary not-authorized answer and learns nothing about
   * where its pull requests live.
   */
  async #onGitlab(windowId: WindowId, projectId: ProjectId): Promise<boolean> {
    if (this.#authority.projectForge === undefined) return false;
    if (!(await this.#authority.canAccessProject(windowId, projectId))) return false;
    const forge = await this.#authority.projectForge(projectId).catch(() => undefined);
    return forge === "gitlab";
  }

  async queryPullRequestSettings(
    windowId: WindowId,
    target: PullRequestReviewTarget,
    threadId?: ThreadId,
  ): Promise<PullRequestReviewSettingResult<PullRequestReviewPullRequestView>> {
    if (await this.#onGitlab(windowId, target.projectId)) {
      return { status: "refused", reason: "unsupported", message: REVIEWER_NOT_ON_GITLAB };
    }
    const auth = await this.#authority.authorizePullRequest(windowId, target);
    if (auth.status !== "authorized") {
      return {
        status: "refused",
        reason: "not-authorized",
        message: "This window cannot access that pull request.",
      };
    }
    const resolved = this.#resolveIdentity(target, auth);
    const fold = this.#runFoldForKey(resolved.bucketKey);
    const latestReview = fold.records.at(-1);
    return {
      status: "ok",
      view: decodePullRequestReviewPullRequestView({
        settings: this.#prSettingsForKey(resolved.bucketKey, resolved.target),
        effective: this.#effectiveConfigFor({
          projectId: resolved.target.projectId,
          ...(threadId === undefined ? {} : { threadId }),
          target: resolved.target,
          targetKey: resolved.bucketKey,
        }),
        ...(latestReview === undefined ? {} : { latestReview }),
        handBackAttempts: fold.handBackAttempts,
      }),
    };
  }

  async updatePullRequestSettings(
    windowId: WindowId,
    command: PullRequestReviewPullRequestSettingsCommand,
    principalKind: PrincipalKind,
    actor: EventActor,
  ): Promise<PullRequestReviewSettingResult<PullRequestReviewPullRequestView>> {
    if (!authorizePullRequestReviewSettingChange(principalKind).allowed) {
      return {
        status: "refused",
        reason: "not-authorized",
        message:
          "Pull request review hand-back settings may only be changed from a local window or a device paired by the host's person.",
      };
    }
    if (await this.#onGitlab(windowId, command.target.projectId)) {
      return { status: "refused", reason: "unsupported", message: REVIEWER_NOT_ON_GITLAB };
    }
    const auth = await this.#authority.authorizePullRequest(windowId, command.target);
    if (auth.status !== "authorized") {
      return {
        status: "refused",
        reason: "not-authorized",
        message: "This window cannot access that pull request.",
      };
    }
    const resolved = this.#resolveIdentity(command.target, auth);
    const aggregateId = targetAggregateId(resolved.writeKey);
    const expectedVersion = decodeAggregateVersion(
      this.#prSettingsAggregateVersions.get(String(aggregateId)) ?? 0,
    );
    const occurredAt = decodeTimestamp(this.#clock());
    const nextVersion = decodeAggregateVersion(expectedVersion + 1);
    const payload = {
      kind: "pull-request-review-pr-settings-updated" as const,
      target: resolved.target,
      sendBlockingFindingsToWorker: command.sendBlockingFindingsToWorker,
    };
    this.#journal.append({
      aggregate: {
        aggregateType: PULL_REQUEST_REVIEW_AGGREGATE_TYPES.pullRequestSettings,
        aggregateId,
      },
      expectedVersion,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName: PULL_REQUEST_REVIEW_EVENT_NAMES.pullRequestSettingsUpdated,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor,
          occurredAt,
          payload,
        },
      ],
    });
    this.#prSettingsAggregateVersions.set(String(aggregateId), nextVersion);
    this.#eventOrder += 1;
    const updated: PullRequestReviewPullRequestSettings = {
      target: resolved.target,
      sendBlockingFindingsToWorker: command.sendBlockingFindingsToWorker,
      version: nextVersion,
      updatedAt: occurredAt,
    };
    this.#prSettings.set(resolved.bucketKey, updated);
    this.#prSettingsOrder.set(resolved.bucketKey, this.#eventOrder);
    const fold = this.#runFoldForKey(resolved.bucketKey);
    const latestReview = fold.records.at(-1);
    return {
      status: "ok",
      view: decodePullRequestReviewPullRequestView({
        settings: updated,
        effective: this.#effectiveConfigFor({
          projectId: resolved.target.projectId,
          target: resolved.target,
          targetKey: resolved.bucketKey,
        }),
        ...(latestReview === undefined ? {} : { latestReview }),
        handBackAttempts: fold.handBackAttempts,
      }),
    };
  }

  /**
   * Observes one or more linked open pull requests and starts at most one
   * review per pushed head SHA after the worker thread's turn settles.
   */
  async observePullRequests(
    observations: ReadonlyArray<ObservedPullRequestHead>,
  ): Promise<ReadonlyArray<PullRequestReviewRunRecord>> {
    const records: PullRequestReviewRunRecord[] = [];
    for (const observation of observations) {
      const record = await this.reviewPullRequestHead(observation);
      if (record !== undefined) records.push(record);
    }
    return records;
  }

  /**
   * Runs or skips review for one observed PR head. Returns the recorded run
   * record when an invocation (or explicit unavailable refusal) was journaled,
   * or `undefined` when review is off, deferred while the worker turn runs, or
   * already completed/in-flight for this head SHA.
   */
  async reviewPullRequestHead(
    observation: ObservedPullRequestHead,
  ): Promise<PullRequestReviewRunRecord | undefined> {
    if (observation.state !== "open" && observation.state !== "draft") return undefined;
    const thread = this.#threads.readThread(observation.threadId);
    if (thread === undefined || thread.lifecycle !== "active" || thread.completedAt !== undefined) {
      return undefined;
    }

    const resolved = this.#resolveIdentity(observation.target, undefined, true);
    const target = resolved.target;
    const targetKey = resolved.bucketKey;
    const writeKey = resolved.writeKey;
    const fold = this.#runFoldForKey(targetKey);
    const existingInFlight = this.#inFlightByTarget.get(targetKey);

    // If a newer head arrived while an older review is still running, abort
    // the older invocation so it settles as stale/cancelled without publishing.
    if (existingInFlight !== undefined && existingInFlight.headSha !== observation.headSha) {
      existingInFlight.abort.abort();
      this.#inFlightByTarget.delete(targetKey);
    }

    const startDecision = shouldStartPullRequestReviewForHead({
      headSha: observation.headSha,
      reviewedHeadShas: fold.reviewedHeadShas,
      inFlightHeadSha: this.#inFlightByTarget.get(targetKey)?.headSha,
      workerTurnActive: this.#threads.isWorkerTurnActive(observation.threadId),
    });
    if (!startDecision.start) return undefined;

    const effective = this.#effectiveConfigFor({
      projectId: target.projectId,
      threadId: observation.threadId,
      target,
      targetKey,
    });
    const reviewerId = effective.reviewerId ?? this.#defaultReviewerId;

    if (!effective.enabled) {
      if (effective.unavailableReason === undefined) {
        return undefined;
      }
      // Review is turned on, but cannot run (e.g., disabled/untrusted plugin
      // or no model picked). Record the explicit reason without silent fallback.
      const startedAt = decodeTimestamp(this.#clock());
      const refusedRecord = decodePullRequestReviewRunRecord({
        reviewId: decodePullRequestReviewId(this.#uuid()),
        reviewerId,
        target,
        threadId: observation.threadId,
        headSha: observation.headSha,
        status: "refused",
        ...(effective.route === undefined ? {} : { route: effective.route }),
        findingIds: [],
        summaryCommentPosted: false,
        handedBackToWorker: false,
        reason: effective.unavailableReason,
        detail:
          effective.unavailableDetail ??
          "The pull request reviewer is unavailable and will not fall back silently.",
        startedAt,
        completedAt: startedAt,
      });
      this.#recordRun(targetKey, writeKey, refusedRecord);
      return refusedRecord;
    }

    const abort = new AbortController();
    this.#inFlightByTarget.set(targetKey, { headSha: observation.headSha, abort });
    const reviewId = decodePullRequestReviewId(this.#uuid());
    const startedAt = decodeTimestamp(this.#clock());
    // Persist durable per-head invocation reservation BEFORE starting provider
    // work so a crash or restart never repeats an already-started review.
    this.#recordRunStarted(targetKey, writeKey, {
      kind: "pull-request-review-run-started",
      reviewId,
      reviewerId,
      target,
      threadId: thread.id,
      headSha: observation.headSha,
      ...(effective.route === undefined ? {} : { route: effective.route }),
      startedAt,
    });
    let lastCapture: PullRequestReviewDiffCapture | undefined;
    let handBackAttemptNumber: number | undefined;

    try {
      const request = decodePullRequestReviewRequest({
        reviewId,
        target,
        threadId: thread.id,
        checkoutId: thread.checkoutId,
        headSha: observation.headSha,
        baseRef: observation.baseRef,
        ...(observation.baseSha === undefined ? {} : { baseSha: observation.baseSha }),
        workerRoute: {
          providerInstanceId: thread.providerInstanceId,
          modelId: thread.modelId,
        },
        ...(effective.route === undefined ? {} : { configuredRoute: effective.route }),
        optIns: {
          postSummaryComment: effective.postSummaryComment,
          sendBlockingFindingsToWorker: effective.sendBlockingFindingsToWorker,
        },
      });

      const outcome: PullRequestReviewOutcome = await this.#registry.run({
        reviewerId,
        request,
        signal: abort.signal,
        delegates: {
          readCurrentHeadSha: (signal) => this.#runtime.readCurrentHeadSha(target, signal),

          readPullRequestDiff: async (signal): Promise<PullRequestReviewDiffResult> => {
            const captured = await this.#runtime.capturePullRequestDiff(
              {
                target,
                thread,
                headSha: observation.headSha,
                baseRef: observation.baseRef,
                ...(observation.baseSha === undefined ? {} : { baseSha: observation.baseSha }),
              },
              signal,
            );
            if (captured.status === "stale") {
              return captured.currentHeadSha === undefined
                ? { status: "stale" }
                : { status: "stale", currentHeadSha: captured.currentHeadSha };
            }
            if (captured.status === "unavailable") {
              return { status: "unavailable", reason: "unavailable" };
            }
            lastCapture = captured.capture;
            return { status: "ready", diff: captured.capture.snapshot };
          },

          runReadOnlyReviewTurn: async (
            input: PullRequestReviewTurnInput,
            signal: AbortSignal,
          ): Promise<PullRequestReviewTurnResult> => {
            const route = effective.route;
            if (route === undefined) {
              return {
                status: "refused",
                reason: "no-route-configured",
                detail: "No reviewer model is configured.",
              };
            }
            // Domain policy enforces Plan's read-only gate at every level.
            pullRequestReviewerExecutionPolicy(thread.executionPolicy);

            const inspection = this.#runtime.inspectRoute({
              route,
              projectId: thread.projectId,
            });
            if (inspection.status === "refused") {
              return {
                status: "refused",
                reason: inspection.reason ?? "route-refused",
                detail:
                  inspection.detail ??
                  "The configured reviewer route is unavailable. Octant will not fall back silently.",
              };
            }

            let modelOptionValues = inspection.modelOptionValues;
            if (
              modelOptionValues === undefined &&
              route.effort !== undefined &&
              inspection.model !== undefined
            ) {
              const resolvedOptions = resolvePullRequestReviewModelOptions(
                inspection.model,
                route.effort,
              );
              if (resolvedOptions.status === "refused") {
                return {
                  status: "refused",
                  reason: resolvedOptions.reason,
                  detail: resolvedOptions.detail,
                };
              }
              modelOptionValues = resolvedOptions.modelOptionValues;
            }

            if (signal.aborted) {
              return { status: "cancelled" };
            }

            if (
              this.#runtime.executeReadOnlyTurn === undefined &&
              inspection.driver === undefined
            ) {
              return {
                status: "refused",
                reason: "no-account",
                detail: "The configured reviewer provider driver is unavailable.",
              };
            }

            const reservationId = decodeSpendCeilingReservationId(this.#uuid());
            if (this.#runtime.spendCeiling !== undefined) {
              const admitted = this.#runtime.spendCeiling.admit({
                reservationId,
                threadId: String(thread.id),
                threadType: "thread.checkout",
                projectId: String(thread.projectId),
                countsAsTurn: true,
              });
              if (admitted.status === "refused") {
                return {
                  status: "refused",
                  reason: "spend-ceiling",
                  detail:
                    "This thread's spend ceiling was reached, so the pull request review did not run.",
                };
              }
            }

            const settleStartedWork = (usage: TurnUsage | undefined) => {
              // `reasoningTokens` is already part of `outputTokens`; adding it
              // again recorded an overrun for a review that fit its reservation.
              const observedTokens =
                usage === undefined ? undefined : usage.inputTokens + usage.outputTokens;
              this.#runtime.spendCeiling?.settle({
                reservationId,
                ...(observedTokens === undefined ? {} : { observedTokens }),
              });
              // Always record usage once execution started: absent `usage` writes
              // an explicit `providerReported: false` row so unknown spend stays
              // visible to spend ceilings rather than disappearing as free.
              this.#runtime.recordUsage?.({
                threadId: thread.id,
                projectId: thread.projectId,
                providerInstanceId: route.providerInstanceId,
                modelId: route.modelId,
                ...(usage === undefined ? {} : { usage }),
              });
            };

            const turnStartedAt = this.#clock();
            const turnStartedMs = Date.now();
            const runId: AgentRunId = decodeAgentRunId(this.#uuid());
            const sessionId = this.#uuid();
            let result: PullRequestReviewTurnExecutionResult;
            try {
              if (this.#runtime.executeReadOnlyTurn !== undefined) {
                result = await this.#runtime.executeReadOnlyTurn({
                  route,
                  thread,
                  prompt: input.prompt,
                  ...(input.systemInstructions === undefined
                    ? {}
                    : { systemInstructions: input.systemInstructions }),
                  signal,
                });
              } else if (inspection.driver !== undefined) {
                result = await runDriverReadOnlyTurn({
                  driver: inspection.driver,
                  route,
                  ...(modelOptionValues === undefined ? {} : { modelOptionValues }),
                  scratchRoot: this.#runtime.scratchRoot,
                  sessionId,
                  prompt: input.prompt,
                  ...(input.systemInstructions === undefined
                    ? {}
                    : { systemInstructions: input.systemInstructions }),
                  timeoutMs: this.#turnTimeoutMs,
                  signal,
                });
              } else {
                this.#runtime.spendCeiling?.abandon({ reservationId });
                return {
                  status: "refused",
                  reason: "no-account",
                  detail: "The configured reviewer provider driver is unavailable.",
                };
              }
            } catch {
              const turnEndedAt = this.#clock();
              const durationMs = Math.max(0, Date.now() - turnStartedMs);
              settleStartedWork(undefined);
              this.#recordTurnMetrics({
                thread,
                route,
                startedAt: turnStartedAt,
                endedAt: turnEndedAt,
                durationMs,
                stopReason: "failed",
              });
              return {
                status: "failed",
                detail: "The reviewer turn failed unexpectedly.",
              };
            }

            const turnEndedAt = this.#clock();
            const durationMs = Math.max(0, Date.now() - turnStartedMs);
            if (result.status === "completed") {
              settleStartedWork(result.usage);
              this.#recordTurnMetrics({
                thread,
                route,
                startedAt: turnStartedAt,
                endedAt: turnEndedAt,
                durationMs,
                stopReason: "completed",
                ...(result.usage === undefined ? {} : { usage: result.usage }),
              });
              return {
                status: "completed",
                runId,
                providerInstanceId: route.providerInstanceId,
                modelId: route.modelId,
                sessionId: result.sessionId,
                text: result.text,
              };
            }

            if (result.status === "failed") {
              settleStartedWork(result.usage);
              this.#recordTurnMetrics({
                thread,
                route,
                startedAt: turnStartedAt,
                endedAt: turnEndedAt,
                durationMs,
                stopReason: "failed",
                ...(result.usage === undefined ? {} : { usage: result.usage }),
              });
              return { status: "failed", detail: result.detail };
            }

            if (result.status === "cancelled") {
              settleStartedWork(result.usage);
              this.#recordTurnMetrics({
                thread,
                route,
                startedAt: turnStartedAt,
                endedAt: turnEndedAt,
                durationMs,
                stopReason: "failed",
                ...(result.usage === undefined ? {} : { usage: result.usage }),
              });
              return { status: "cancelled" };
            }

            // Pre-start refusal from the turn executor: abandon without recording spend.
            this.#runtime.spendCeiling?.abandon({ reservationId });
            return { status: "refused", reason: result.reason, detail: result.detail };
          },

          recordFindings: async ({
            proposals,
            runReceipt,
          }): Promise<PullRequestReviewRecordFindingsResult> => {
            if (lastCapture === undefined) {
              return {
                status: "refused",
                reason: "unavailable",
                detail: "No host-verified diff snapshot was captured for this review.",
              };
            }
            if (runReceipt === undefined) {
              return {
                status: "refused",
                reason: "unknown-run",
                detail: "Agent review findings require a verified host review turn receipt.",
              };
            }
            const route = effective.route;
            const created: CodeReviewFinding[] = [];
            for (const proposal of proposals) {
              const resolved = await this.#resolveFindingForProposal({
                thread,
                capture: lastCapture,
                proposal,
              });
              if (resolved === undefined) continue;
              const finding = await this.#runtime.findings.create({
                id: decodeCodeReviewFindingId(this.#uuid()),
                threadId: thread.id,
                checkoutId: thread.checkoutId,
                fileId: resolved.fileId,
                path: resolved.path,
                fileDigest: resolved.fileDigest,
                ...(resolved.anchor === undefined ? {} : { anchor: resolved.anchor }),
                location: resolved.location,
                severity: proposal.severity,
                summary: proposal.summary,
                author: {
                  kind: "agent",
                  providerInstanceId: runReceipt.providerInstanceId,
                  sessionId: runReceipt.sessionId,
                },
                provenance: {
                  kind: "pull-request-reviewer",
                  reviewerId: String(reviewerId),
                  reviewId: String(reviewId),
                  runId: String(runReceipt.runId),
                  providerInstanceId: runReceipt.providerInstanceId,
                  modelId: runReceipt.modelId,
                  ...(route?.effort === undefined ? {} : { effort: route.effort }),
                  headSha: observation.headSha,
                },
              });
              created.push(finding);
            }
            return { status: "recorded", findings: created };
          },

          isPostSummaryCommentEnabled: () =>
            this.#projectSettingsFor(target.projectId).postSummaryComment,

          postSummaryComment: async ({ body }, signal) => {
            const currentIdentity = this.#resolveIdentity(target, undefined, true);
            const currentFold = this.#runFoldForKey(currentIdentity.bucketKey);
            if (currentFold.publishedCommentHeads.has(observation.headSha)) {
              return { status: "refused", reason: "already-posted" };
            }
            this.#recordPublication(currentIdentity.bucketKey, currentIdentity.writeKey, {
              kind: "pull-request-review-publication-recorded",
              reviewId,
              target: currentIdentity.target,
              threadId: thread.id,
              headSha: observation.headSha,
              action: "summary-comment",
              phase: "intent",
              occurredAt: decodeTimestamp(this.#clock()),
            });
            const posted = await this.#runtime.postSummaryComment(
              { target: currentIdentity.target, body },
              signal,
            );
            this.#recordPublication(currentIdentity.bucketKey, currentIdentity.writeKey, {
              kind: "pull-request-review-publication-recorded",
              reviewId,
              target: currentIdentity.target,
              threadId: thread.id,
              headSha: observation.headSha,
              action: "summary-comment",
              phase: posted.status === "posted" ? "completed" : "failed",
              occurredAt: decodeTimestamp(this.#clock()),
            });
            return posted;
          },

          isSendBlockingFindingsEnabled: () => {
            const currentIdentity = this.#resolveIdentity(target, undefined, true);
            return this.#prSettingsForKey(currentIdentity.bucketKey, currentIdentity.target)
              .sendBlockingFindingsToWorker;
          },

          handBackBlockingFindings: async ({
            findings,
          }): Promise<PullRequestReviewHandBackResult> => {
            const currentIdentity = this.#resolveIdentity(target, undefined, true);
            const currentFold = this.#runFoldForKey(currentIdentity.bucketKey);
            if (currentFold.handedBackHeads.has(observation.headSha)) {
              return { status: "refused", reason: "already-handed-back" };
            }
            const strict = this.#threads.isStrict(thread.id);
            const maxStrictAttempts = this.#threads.maxStrictHandBackAttempts();
            const decision = decidePullRequestReviewHandBack({
              sendBlockingFindingsToWorker: this.#prSettingsForKey(
                currentIdentity.bucketKey,
                currentIdentity.target,
              ).sendBlockingFindingsToWorker,
              blockingFindingCount: findings.length,
              strict,
              attemptsUsed: currentFold.handBackAttempts,
              maxStrictAttempts,
            });
            if (decision.action === "disabled") return { status: "disabled" };
            if (decision.action === "none") {
              return { status: "refused", reason: "no-blocking-findings" };
            }
            if (decision.action === "attempt-limit") {
              await this.#threads
                .notifyPerson?.(
                  thread.id,
                  `Second-model PR review hand-back stopped on pull request #${currentIdentity.target.number} after ${decision.maxAttempts} attempts under Strict.`,
                )
                .catch(() => undefined);
              return { status: "attempt-limit" };
            }

            // Mark outside content BEFORE waking the worker, identical to Auto-fix/Watch.
            const marked = this.#threads.markOutsideContent(
              thread.id,
              `${OUTSIDE_CONTENT_SOURCE_LABEL}:${this.#uuid()}`,
              OUTSIDE_CONTENT_SOURCE_LABEL,
            );
            if (!marked) {
              return { status: "refused", reason: "unmarked" };
            }

            // Persist durable hand-back intent BEFORE waking the worker so a
            // crash mid-wake cannot repeat the hand-back on host restart.
            this.#recordPublication(currentIdentity.bucketKey, currentIdentity.writeKey, {
              kind: "pull-request-review-publication-recorded",
              reviewId,
              target: currentIdentity.target,
              threadId: thread.id,
              headSha: observation.headSha,
              action: "worker-hand-back",
              phase: "intent",
              attempt: decision.attempt,
              occurredAt: decodeTimestamp(this.#clock()),
            });

            const text = formatHandBackTurnText({
              target: currentIdentity.target,
              headSha: observation.headSha,
              findings,
              attempt: decision.attempt,
              ...(strict ? { maxStrictAttempts } : {}),
            });
            const started = await this.#threads.startWorkerTurn(thread.id, text).catch(() => false);
            this.#recordPublication(currentIdentity.bucketKey, currentIdentity.writeKey, {
              kind: "pull-request-review-publication-recorded",
              reviewId,
              target: currentIdentity.target,
              threadId: thread.id,
              headSha: observation.headSha,
              action: "worker-hand-back",
              phase: started ? "completed" : "failed",
              attempt: decision.attempt,
              occurredAt: decodeTimestamp(this.#clock()),
            });
            if (!started) {
              return { status: "refused", reason: "turn-refused" };
            }
            handBackAttemptNumber = decision.attempt;
            return { status: "handed-back", attempt: decision.attempt };
          },
        },
      });

      const finalIdentity = this.#resolveIdentity(target, undefined, true);
      const completedAt = decodeTimestamp(this.#clock());
      const record = this.#outcomeToRecord({
        reviewId,
        reviewerId,
        target: finalIdentity.target,
        threadId: thread.id,
        headSha: observation.headSha,
        ...(effective.route === undefined ? {} : { route: effective.route }),
        outcome,
        startedAt,
        completedAt,
        ...(handBackAttemptNumber === undefined ? {} : { handBackAttempt: handBackAttemptNumber }),
      });
      this.#recordRun(finalIdentity.bucketKey, finalIdentity.writeKey, record);
      return record;
    } finally {
      for (const [key, active] of this.#inFlightByTarget) {
        if (active.abort === abort) {
          this.#inFlightByTarget.delete(key);
        }
      }
    }
  }

  async #resolveFindingForProposal(input: {
    readonly thread: ThreadWithCheckout;
    readonly capture: PullRequestReviewDiffCapture;
    readonly proposal: PullRequestReviewFindingProposal;
  }): Promise<
    | {
        readonly fileId: CodeReviewFinding["fileId"];
        readonly path: CodeReviewFinding["path"];
        readonly fileDigest: CodeReviewFinding["fileDigest"];
        readonly location: CodeReviewFinding["location"];
        readonly anchor?: CodeReviewDiffAnchor;
      }
    | undefined
  > {
    const file = input.capture.snapshot.files.find(
      (candidate) => String(candidate.path) === String(input.proposal.path),
    );
    if (file === undefined) return undefined;
    const side = input.proposal.side ?? "modified";

    // Production path: resolve directly through `CodeOperationService.resolveReviewTarget`
    // so every finding carries the exact persisted operation-result `occurredAt`
    // timestamp and host-verified `captured-diff` anchor accepted by `ReviewFindingService.create`.
    if (input.capture.resolveTarget !== undefined) {
      if (input.proposal.location.kind !== "line") return undefined;
      const exact = await input.capture.resolveTarget({
        path: String(file.path),
        side,
        line: input.proposal.location.line,
      });
      if (exact !== undefined) {
        return {
          fileId: exact.fileId,
          path: exact.path,
          fileDigest: exact.fileDigest,
          location: exact.location,
          anchor: exact.anchor,
        };
      }
      if (input.capture.diffText !== undefined) {
        const parsed = parseUnifiedDiff(input.capture.diffText).find(
          (candidate) => candidate.path === String(file.path),
        );
        if (parsed !== undefined && !parsed.binary) {
          const firstLine = parsed.hunks[0]?.lines.find((line) =>
            side === "modified" ? line.newNumber !== undefined : line.oldNumber !== undefined,
          );
          const snappedLine = side === "modified" ? firstLine?.newNumber : firstLine?.oldNumber;
          if (snappedLine !== undefined) {
            const snapped = await input.capture.resolveTarget({
              path: String(file.path),
              side,
              line: snappedLine,
            });
            if (snapped !== undefined) {
              return {
                fileId: snapped.fileId,
                path: snapped.path,
                fileDigest: snapped.fileDigest,
                location: snapped.location,
                anchor: snapped.anchor,
              };
            }
          }
        }
      }
      return undefined;
    }

    if (input.capture.retained !== undefined && input.proposal.location.kind === "line") {
      const exact = retainedReviewTarget(input.capture.retained, {
        threadId: input.thread.id,
        checkoutId: input.thread.checkoutId,
        path: String(file.path),
        side,
        line: input.proposal.location.line,
      });
      if (exact !== undefined) {
        return {
          fileId: exact.target.fileId,
          path: exact.target.path,
          fileDigest: exact.target.fileDigest,
          location: exact.target.location,
          anchor: exact.target.anchor,
        };
      }
      const parsed = parseUnifiedDiff(input.capture.retained.text).find(
        (candidate) => candidate.path === String(file.path),
      );
      if (parsed !== undefined && !parsed.binary) {
        const firstLine = parsed.hunks[0]?.lines.find((line) =>
          side === "modified" ? line.newNumber !== undefined : line.oldNumber !== undefined,
        );
        const snappedLine = side === "modified" ? firstLine?.newNumber : firstLine?.oldNumber;
        if (snappedLine !== undefined) {
          const snapped = retainedReviewTarget(input.capture.retained, {
            threadId: input.thread.id,
            checkoutId: input.thread.checkoutId,
            path: String(file.path),
            side,
            line: snappedLine,
          });
          if (snapped !== undefined) {
            return {
              fileId: snapped.target.fileId,
              path: snapped.target.path,
              fileDigest: snapped.target.fileDigest,
              location: snapped.target.location,
              anchor: snapped.target.anchor,
            };
          }
        }
      }
    }

    const fallbackAnchor = input.capture.anchorByPath?.get(String(file.path));
    if (fallbackAnchor === undefined) return undefined;
    return {
      fileId: deriveCodeFileId(input.thread.id, input.thread.checkoutId, String(file.path)),
      path: file.path,
      fileDigest: decodeCodeDigest(file.fileDigest),
      location: input.proposal.location,
      anchor: fallbackAnchor,
    };
  }

  #recordTurnMetrics(input: {
    readonly thread: ThreadWithCheckout;
    readonly route: PullRequestReviewRoute;
    readonly startedAt: string;
    readonly endedAt: string;
    readonly durationMs: number;
    readonly stopReason: "completed" | "failed";
    readonly usage?: TurnUsage;
  }): void {
    if (this.#runtime.turnMetrics === undefined) return;
    try {
      this.#runtime.turnMetrics.record({
        threadId: String(input.thread.id),
        mode: THREAD_ROUTE.checkout,
        projectId: input.thread.projectId,
        providerInstanceId: input.route.providerInstanceId,
        modelId: input.route.modelId,
        stopReason: input.stopReason === "completed" ? "end-of-turn" : "failed",
        ...(input.usage === undefined ? {} : { usage: input.usage }),
        metrics: {
          precision: "unavailable",
          wallMs: Math.max(0, Math.round(input.durationMs)),
        },
        diagnostics: {
          toolCalls: 0,
          toolFailures: 0,
        },
        startedAt: decodeTimestamp(input.startedAt),
        endedAt: decodeTimestamp(input.endedAt),
      });
    } catch {
      // Turn metrics recording must never discard a completed review.
    }
  }

  #outcomeToRecord(input: {
    readonly reviewId: PullRequestReviewRunRecord["reviewId"];
    readonly reviewerId: PullRequestReviewerId;
    readonly target: PullRequestReviewTarget;
    readonly threadId: ThreadId;
    readonly headSha: string;
    readonly route?: PullRequestReviewRoute;
    readonly outcome: PullRequestReviewOutcome;
    readonly startedAt: PullRequestReviewRunRecord["startedAt"];
    readonly completedAt: PullRequestReviewRunRecord["startedAt"];
    readonly handBackAttempt?: number;
  }): PullRequestReviewRunRecord {
    const base = {
      reviewId: input.reviewId,
      reviewerId: input.reviewerId,
      target: input.target,
      threadId: input.threadId,
      headSha: input.headSha,
      ...(input.route === undefined ? {} : { route: input.route }),
      startedAt: input.startedAt,
      completedAt: input.completedAt,
    };
    switch (input.outcome.status) {
      case "completed":
        return decodePullRequestReviewRunRecord({
          ...base,
          status: "completed",
          findingIds: input.outcome.findingIds,
          ...(input.outcome.runId === undefined ? {} : { runId: input.outcome.runId }),
          summaryCommentPosted: input.outcome.summaryCommentPosted === true,
          handedBackToWorker: input.outcome.handedBackToWorker === true,
          ...(input.handBackAttempt === undefined
            ? {}
            : { handBackAttempt: input.handBackAttempt }),
        });
      case "stale": {
        const currency = evaluatePullRequestReviewHeadCurrency({
          reviewedHeadSha: input.headSha,
          currentHeadSha: input.outcome.currentHeadSha,
        });
        return decodePullRequestReviewRunRecord({
          ...base,
          status: "stale",
          ...(currency.status === "stale" && currency.currentHeadSha !== undefined
            ? { currentHeadSha: currency.currentHeadSha }
            : {}),
          findingIds: [],
          summaryCommentPosted: false,
          handedBackToWorker: false,
          detail:
            "The pull request head moved while the review was running, so this review is stale.",
        });
      }
      case "refused":
        return decodePullRequestReviewRunRecord({
          ...base,
          status: "refused",
          findingIds: [],
          summaryCommentPosted: false,
          handedBackToWorker: false,
          reason: input.outcome.reason,
          detail: input.outcome.detail,
        });
      case "cancelled":
        return decodePullRequestReviewRunRecord({
          ...base,
          status: "cancelled",
          findingIds: [],
          summaryCommentPosted: false,
          handedBackToWorker: false,
        });
      case "failed":
        return decodePullRequestReviewRunRecord({
          ...base,
          status: "failed",
          findingIds: [],
          summaryCommentPosted: false,
          handedBackToWorker: false,
          detail: input.outcome.detail,
        });
    }
  }

  #recordRunStarted(
    bucketKey: string,
    writeKey: string,
    payload: PullRequestReviewRunStartedEvent,
  ): void {
    const fold = this.#runFoldForKey(bucketKey);
    const aggregateId = targetAggregateId(writeKey);
    const expectedVersion = decodeAggregateVersion(
      this.#runAggregateVersions.get(String(aggregateId)) ?? 0,
    );
    this.#journal.append({
      aggregate: {
        aggregateType: PULL_REQUEST_REVIEW_AGGREGATE_TYPES.run,
        aggregateId,
      },
      expectedVersion,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName: PULL_REQUEST_REVIEW_EVENT_NAMES.runStarted,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: localSystemActor(),
          occurredAt: payload.startedAt,
          payload,
        },
      ],
    });
    this.#runAggregateVersions.set(String(aggregateId), expectedVersion + 1);
    this.#applyRunStarted(fold, payload);
  }

  #applyRunStarted(fold: RunFold, payload: PullRequestReviewRunStartedEvent): void {
    fold.pendingStarts.set(String(payload.reviewId), payload);
  }

  #recordPublication(
    bucketKey: string,
    writeKey: string,
    payload: PullRequestReviewPublicationRecordedEvent,
  ): void {
    const fold = this.#runFoldForKey(bucketKey);
    const aggregateId = targetAggregateId(writeKey);
    const expectedVersion = decodeAggregateVersion(
      this.#runAggregateVersions.get(String(aggregateId)) ?? 0,
    );
    this.#journal.append({
      aggregate: {
        aggregateType: PULL_REQUEST_REVIEW_AGGREGATE_TYPES.run,
        aggregateId,
      },
      expectedVersion,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName: PULL_REQUEST_REVIEW_EVENT_NAMES.publicationRecorded,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: localSystemActor(),
          occurredAt: payload.occurredAt,
          payload,
        },
      ],
    });
    this.#runAggregateVersions.set(String(aggregateId), expectedVersion + 1);
    this.#applyPublication(fold, payload);
  }

  #applyPublication(fold: RunFold, payload: PullRequestReviewPublicationRecordedEvent): void {
    if (payload.action === "summary-comment") {
      if (payload.phase === "intent" || payload.phase === "completed") {
        fold.publishedCommentHeads.add(payload.headSha);
      }
    } else if (payload.action === "worker-hand-back") {
      if (payload.phase === "intent" || payload.phase === "completed") {
        fold.handedBackHeads.add(payload.headSha);
        if (!fold.countedHandBackReviews.has(String(payload.reviewId))) {
          fold.countedHandBackReviews.add(String(payload.reviewId));
          fold.handBackAttempts += 1;
        }
      }
    }
  }

  #applyRunRecord(fold: RunFold, record: PullRequestReviewRunRecord, sequence: number): void {
    this.#recordSequence.set(record, sequence);
    fold.pendingStarts.delete(String(record.reviewId));
    fold.records.push(record);
    if (record.status === "completed") {
      fold.completedHeadShas.add(record.headSha);
    }
    if (record.status !== "cancelled") {
      fold.reviewedHeadShas.add(record.headSha);
    }
    if (record.summaryCommentPosted) {
      fold.publishedCommentHeads.add(record.headSha);
    }
    if (record.handedBackToWorker) {
      fold.handedBackHeads.add(record.headSha);
      if (!fold.countedHandBackReviews.has(String(record.reviewId))) {
        fold.countedHandBackReviews.add(String(record.reviewId));
        fold.handBackAttempts += 1;
      }
    }
    this.#latestByThread.set(String(record.threadId), record);
  }

  #recordRun(bucketKey: string, writeKey: string, record: PullRequestReviewRunRecord): void {
    const fold = this.#runFoldForKey(bucketKey);
    const aggregateId = targetAggregateId(writeKey);
    const expectedVersion = decodeAggregateVersion(
      this.#runAggregateVersions.get(String(aggregateId)) ?? 0,
    );
    const occurredAt = decodeTimestamp(this.#clock());
    this.#journal.append({
      aggregate: {
        aggregateType: PULL_REQUEST_REVIEW_AGGREGATE_TYPES.run,
        aggregateId,
      },
      expectedVersion,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName: PULL_REQUEST_REVIEW_EVENT_NAMES.runRecorded,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: localSystemActor(),
          occurredAt,
          payload: {
            kind: "pull-request-review-run-recorded",
            record,
          },
        },
      ],
    });
    this.#runAggregateVersions.set(String(aggregateId), expectedVersion + 1);
    this.#eventOrder += 1;
    this.#applyRunRecord(fold, record, this.#eventOrder);
  }

  #hydrate(): void {
    const envelopes = replayAggregateTypesInOrder(this.#journal, [
      CODE_PULL_REQUEST_LINK_AGGREGATE,
      PULL_REQUEST_REVIEW_AGGREGATE_TYPES.projectSettings,
      PULL_REQUEST_REVIEW_AGGREGATE_TYPES.threadOverride,
      PULL_REQUEST_REVIEW_AGGREGATE_TYPES.pullRequestSettings,
      PULL_REQUEST_REVIEW_AGGREGATE_TYPES.run,
    ]);
    let linkState: PullRequestLinkRegistryState = emptyPullRequestLinkRegistryState();
    const resolveReplayBucketKey = (target: PullRequestReviewTarget): string => {
      if (target.pullRequestNodeId !== undefined) {
        return pullRequestReviewNodeTargetKey(target.projectId, target.pullRequestNodeId);
      }
      const link = resolvePullRequestLink(linkState, {
        projectId: target.projectId,
        repositoryOwner: target.repositoryOwner,
        repositoryName: target.repositoryName,
        number: target.number,
      });
      return link !== undefined
        ? pullRequestLinkBucketKey(link)
        : pullRequestReviewLegacyTargetKey(target);
    };

    // Track original journal sequence per review so interrupted runs recovered
    // on restart keep their chronological place and never overwrite newer runs.
    const startSequenceByReview = new Map<string, number>();
    let replayOrder = 0;

    for (const envelope of envelopes) {
      replayOrder += 1;
      const sequence = envelope.globalSequence ?? replayOrder;
      this.#eventOrder = Math.max(this.#eventOrder, sequence);

      if (envelope.aggregateType === CODE_PULL_REQUEST_LINK_AGGREGATE) {
        const decoded = decodePullRequestLinkEnvelopeEvent(envelope.eventName, envelope.payload);
        if (decoded === undefined) continue;
        const stepped = stepPullRequestLinkReplay(linkState, decoded, sequence);
        linkState = stepped.nextState;
        for (const migration of stepped.migrations) {
          this.#mergeBuckets(migration.fromKey, migration.toKey);
        }
        continue;
      }

      if (envelope.eventName === PULL_REQUEST_REVIEW_EVENT_NAMES.projectSettingsUpdated) {
        const payload = envelope.payload as PullRequestReviewProjectSettingsEvent;
        const previous = this.#projectSettings.get(String(payload.projectId));
        this.#projectSettings.set(String(payload.projectId), {
          projectId: payload.projectId,
          enabled: payload.enabled,
          ...(payload.reviewerId === undefined ? {} : { reviewerId: payload.reviewerId }),
          ...(payload.route === undefined ? {} : { route: payload.route }),
          postSummaryComment: payload.postSummaryComment,
          ...(payload.guideRoute === undefined ? {} : { guideRoute: payload.guideRoute }),
          version: decodeAggregateVersion((previous?.version ?? 0) + 1),
          updatedAt: decodeTimestamp(envelope.occurredAt),
        });
      } else if (envelope.eventName === PULL_REQUEST_REVIEW_EVENT_NAMES.threadOverrideUpdated) {
        const payload = envelope.payload as PullRequestReviewThreadOverrideEvent;
        const previous = this.#threadOverrides.get(String(payload.threadId));
        this.#threadOverrides.set(String(payload.threadId), {
          threadId: payload.threadId,
          mode: payload.mode,
          ...(payload.route === undefined ? {} : { route: payload.route }),
          version: decodeAggregateVersion((previous?.version ?? 0) + 1),
          updatedAt: decodeTimestamp(envelope.occurredAt),
        });
      } else if (
        envelope.eventName === PULL_REQUEST_REVIEW_EVENT_NAMES.pullRequestSettingsUpdated
      ) {
        const aggregateKey = String(envelope.aggregateId);
        const aggregateVersion = (this.#prSettingsAggregateVersions.get(aggregateKey) ?? 0) + 1;
        this.#prSettingsAggregateVersions.set(aggregateKey, aggregateVersion);
        const payload = envelope.payload as PullRequestReviewPullRequestSettingsEvent;
        const key = resolveReplayBucketKey(payload.target);
        this.#prSettings.set(key, {
          target: payload.target,
          sendBlockingFindingsToWorker: payload.sendBlockingFindingsToWorker,
          version: decodeAggregateVersion(aggregateVersion),
          updatedAt: decodeTimestamp(envelope.occurredAt),
        });
        this.#prSettingsOrder.set(key, sequence);
      } else if (envelope.eventName === PULL_REQUEST_REVIEW_EVENT_NAMES.runStarted) {
        const aggregateKey = String(envelope.aggregateId);
        this.#runAggregateVersions.set(
          aggregateKey,
          (this.#runAggregateVersions.get(aggregateKey) ?? 0) + 1,
        );
        const payload = envelope.payload as PullRequestReviewRunStartedEvent;
        startSequenceByReview.set(String(payload.reviewId), sequence);
        this.#applyRunStarted(this.#runFoldForKey(resolveReplayBucketKey(payload.target)), payload);
      } else if (envelope.eventName === PULL_REQUEST_REVIEW_EVENT_NAMES.publicationRecorded) {
        const aggregateKey = String(envelope.aggregateId);
        this.#runAggregateVersions.set(
          aggregateKey,
          (this.#runAggregateVersions.get(aggregateKey) ?? 0) + 1,
        );
        const payload = envelope.payload as PullRequestReviewPublicationRecordedEvent;
        this.#applyPublication(
          this.#runFoldForKey(resolveReplayBucketKey(payload.target)),
          payload,
        );
      } else if (envelope.eventName === PULL_REQUEST_REVIEW_EVENT_NAMES.runRecorded) {
        const aggregateKey = String(envelope.aggregateId);
        this.#runAggregateVersions.set(
          aggregateKey,
          (this.#runAggregateVersions.get(aggregateKey) ?? 0) + 1,
        );
        const payload = envelope.payload as PullRequestReviewRunRecordedEvent;
        this.#applyRunRecord(
          this.#runFoldForKey(resolveReplayBucketKey(payload.record.target)),
          payload.record,
          sequence,
        );
      }
    }

    // Any started invocation left open across a host restart is treated as
    // interrupted/uncertain: never auto-repeat the review or external
    // publication/hand-back on the next observation, and keep each recovered
    // record at its original start position so it never supersedes a newer run.
    const latestThreadSequence = new Map<string, number>();
    this.#latestByThread.clear();
    for (const fold of this.#runs.values()) {
      for (const pending of fold.pendingStarts.values()) {
        fold.reviewedHeadShas.add(pending.headSha);
        const recovered = decodePullRequestReviewRunRecord({
          reviewId: pending.reviewId,
          reviewerId: pending.reviewerId,
          target: pending.target,
          threadId: pending.threadId,
          headSha: pending.headSha,
          ...(pending.route === undefined ? {} : { route: pending.route }),
          status: "failed",
          findingIds: [],
          summaryCommentPosted: fold.publishedCommentHeads.has(pending.headSha),
          handedBackToWorker: fold.handedBackHeads.has(pending.headSha),
          detail:
            "The host restarted while this pull request review was in progress; Octant did not repeat external publication or hand-back.",
          startedAt: pending.startedAt,
        });
        this.#recordSequence.set(
          recovered,
          startSequenceByReview.get(String(pending.reviewId)) ?? 0,
        );
        fold.records.push(recovered);
      }
      fold.pendingStarts.clear();
      fold.records.sort(
        (a, b) => (this.#recordSequence.get(a) ?? 0) - (this.#recordSequence.get(b) ?? 0),
      );
      for (const record of fold.records) {
        const seq = this.#recordSequence.get(record) ?? 0;
        const threadKey = String(record.threadId);
        const currentLatestSeq = latestThreadSequence.get(threadKey) ?? -1;
        if (seq >= currentLatestSeq) {
          latestThreadSequence.set(threadKey, seq);
          this.#latestByThread.set(threadKey, record);
        }
      }
    }
  }

  /** Stops all in-flight reviews on host shutdown. */
  dispose(): void {
    for (const active of this.#inFlightByTarget.values()) {
      active.abort.abort();
    }
    this.#inFlightByTarget.clear();
  }
}

export { PULL_REQUEST_REVIEW_STRICT_MAX_HAND_BACK_ATTEMPTS };
