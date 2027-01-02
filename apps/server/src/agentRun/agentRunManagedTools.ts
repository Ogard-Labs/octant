import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ConversationInputPolicy } from "@octant/contracts/conversation-inputs";
import {
  MAX_PROVIDER_TOOL_RESULT_BYTES,
  AGENT_RUN_TERMINAL_STATUSES,
  DEFAULT_CHILD_RUN_WAIT_LIMIT_SECONDS,
  MAX_CHILD_RUN_WAIT_LIMIT_SECONDS_SETTING,
  MAX_AGENT_RUN_DEPENDENCIES,
  MAX_QUESTIONNAIRE_ANSWER_LENGTH,
  type AgentRun,
  type AgentRunId,
  type AgentRunLifecycleStatus,
  type AgentRunRole,
  type ThreadRoute,
  type ProviderExecutionPolicy,
  type ProviderToolDefinition,
} from "@octant/contracts";
import {
  AGENT_RUN_HELPER_LEVELS,
  allowedAgentRunRolesForMode,
  type AgentRunHelperLevel,
} from "@octant/domain";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import type { AgentRunControlAdmissionDependencies } from "./agentRunControlAdmission";
import {
  agentRunDelegationCapabilities,
  agentRunStopReason,
  followUpAgentRunDelegation,
  helperSteerRefusal,
  recordHelperWordsIngestion,
  budgetedAgentRunChildren,
  collectAgentRunResult,
  holdHelperToCallingTurn,
  recordAgentRunResultConsumption,
  startAgentRunDelegation,
  steerAgentRunDelegation,
  type AgentRunDelegationOptions,
  type AgentRunDelegationRouting,
  type AgentsToolTarget,
  type AgentRunStatusRow,
  HELPER_QUESTION_WORDS_BYTES,
  MODEL_ROLE_CONFLICT_MESSAGES,
  QUESTION_WORDS_WITHHELD_MESSAGE,
} from "./agentRunDelegation";
import type { AgentRunOrchestrationService } from "./agentRunOrchestrationService";
import type { ChildWaitOnPerson } from "./childPendingRequests";
import type { ChildQuestionReports } from "./childQuestionReports";
import type { AgentRunPersistenceService } from "./agentRunPersistenceService";
import type {
  StoredStructuredOutput,
  StructuredOutputStore,
} from "../structuredOutput/structuredOutputService";
import {
  REMOTE_HELPER_POLL_MS,
  REMOTE_MEMBER_MAX_POLLS_PER_MINUTE,
  REMOTE_MEMBER_POLL_INTERVAL_MS,
  REMOTE_MEMBER_RATE_LIMIT_BACKOFF_MS,
  answerRemoteHelperQuestion,
  cancelRemoteHelper,
  collectRemoteHelperResult,
  findRemoteHelper,
  followUpRemoteHelper,
  listLinkedCapabilityMembers,
  listRemoteHelpers,
  refreshRemoteHelperState,
  remoteDelegationCapabilities,
  remoteLifecycleStatusOf,
  remoteWaitingWords,
  startRemoteAgentRunDelegation,
  steerRemoteHelper,
  type RemoteAgentRunDelegationPort,
} from "./agentRunRemoteDelegation";

export type { AgentsToolTarget } from "./agentRunDelegation";
export type { RemoteAgentRunDelegationPort } from "./agentRunRemoteDelegation";

export interface AgentsManagedToolsOptions extends Pick<
  AgentRunDelegationOptions,
  "coordinatorScopeOrigin"
> {
  readonly admission: AgentRunControlAdmissionDependencies;
  readonly orchestration: Pick<AgentRunOrchestrationService, "start" | "cancelLeafFirst"> &
    Partial<Pick<AgentRunOrchestrationService, "resume" | "steer" | "waitsForProviderSlot">>;
  readonly persistence: Pick<
    AgentRunPersistenceService,
    "parentRunFacts" | "getById" | "resultText"
  > &
    Partial<Pick<AgentRunPersistenceService, "applyCommand" | "lowerScopeOrigin">>;
  readonly mode: ThreadRoute;
  readonly windowId: string;
  readonly parentThreadId: string;
  /** Judged at `executionPolicy` when given, never above the parent's level; else at the parent's. */
  readonly listTargets: (
    executionPolicy?: ProviderExecutionPolicy,
  ) => ReadonlyArray<AgentsToolTarget>;
  readonly listUnavailableTargets?: NonNullable<
    AgentRunDelegationOptions["listUnavailableTargets"]
  >;
  readonly isTainted: () => boolean;
  readonly askMarkedDelegation?: (signal?: AbortSignal) => Promise<boolean>;
  readonly isPaused?: () => boolean;
  readonly routing?: AgentRunDelegationRouting;
  readonly projectId?: string | undefined;
  /** Whether Octant Shield would answer a helper's prompts on its runtime as at Auto; see the delegation's own. */
  readonly shieldReviewsHelpers?: NonNullable<AgentRunDelegationOptions["shieldReviewsHelpers"]>;
  /**
   * The host's cancellation authority for this run on this window, in addition
   * to the occurrence-bound parent check the tool always applies first.
   */
  readonly authorizeCancel: (run: AgentRun) => boolean;
  /**
   * Journals that a child's reply is about to enter this thread, which marks
   * it as having read outside content; false when that could not be recorded.
   */
  readonly recordResultIngestion: (run: AgentRun) => boolean;
  /**
   * Whether the calling thread runs under Strict. Under Strict a reply `wait`
   * hands back marks this thread only when its child was itself marked;
   * outside Strict every reply marks it, and the mark adds no ask there.
   * Absent counts as outside Strict.
   */
  readonly strict?: () => boolean;
  /** Whether the child has itself read outside content; absent counts as marked. */
  readonly childMarked?: (run: AgentRun) => boolean;
  readonly uuid: () => string;
  readonly now?: () => number;
  readonly sleep?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
  /** The longest one `wait` may block, in milliseconds, from Settings; absent is 120 seconds. */
  readonly waitLimitMs?: () => number;
  /** Optional structured JSON output store for `outputSchema` / `untilOutput`. */
  readonly structuredOutputs?: StructuredOutputStore;
  /** The approval or question a child waits on its person for now; absent reads as none. */
  readonly childWaitsOnPerson?: (run: AgentRun) => ChildWaitOnPerson | undefined;
  /** The calling turn, which a `wait` that reports a child's question is recorded against. */
  readonly parentTurnId?: string;
  /** The host-wide record of which turn `wait` told about which child's question. */
  readonly childQuestionReports?: Pick<ChildQuestionReports, "record">;
  /**
   * Answers a child's pending question as this thread's agent. Only a
   * non-secret question of that run's is answered; absent refuses `answer`.
   */
  readonly answerChildQuestion?: (
    input: { readonly run: AgentRun; readonly requestId: string; readonly answer: string },
    signal?: AbortSignal,
  ) => Promise<ChildQuestionAnswer>;
  /** Cross-computer Direct Computer Link capability discovery and child delegation. */
  readonly remoteDelegation?: () => RemoteAgentRunDelegationPort | undefined;
  /** Records outside-content ingestion on this parent thread before remote child words enter. */
  readonly recordRemoteResultIngestion?: () => boolean;
  /** Asks the person under Strict before answering a remote child's question. */
  readonly askRemoteQuestionAnswer?: (summary: string, signal?: AbortSignal) => Promise<boolean>;
}

/** How an agent's answer to its child's question ended. */
export type ChildQuestionAnswer =
  | "answered"
  /** No pending question of that run's has this id: an approval is never one. */
  | "request-not-found"
  | "secret-question-forbidden"
  /** A question set whose ids this mode cannot show: only the person answers it. */
  | "question-set-withheld"
  | "invalid-answer"
  /** No provider could be found to name the answer; the question still waits. */
  | "answer-unavailable"
  /** Under Strict, the person declined to let the agent answer. */
  | "declined";

const AGENTS_TOOL_NAME = "octant_agents";
/** What an answer to a question set must look like, as a refused one is told. */
const INVALID_QUESTION_SET_ANSWER =
  'This question is a question set. Answer with JSON {"version":1,"answers":[{"questionId":"<id>","selectedOptionIds":["<option id>"]}]}: one entry per question, using the ids status or wait shows, within each question\'s selection limits; add "customAnswer" only where a question allows one.';
const QUESTION_SET_WITHHELD_MESSAGE =
  "Only the person can answer this question set, on its card: its ids cannot be shown here.";
/** One wait covers at most a thread's whole concurrency ceiling. */
const MAX_WAIT_RUN_IDS = 16;
/** The longest id a model role is stored under. */
const MAX_MODEL_ROLE_ID_LENGTH = 64;
/** Room kept for a several-child answer's own fields and one entry's metadata. */
const WAIT_ANSWER_ENVELOPE_BYTES = 1_024;
const WAIT_ENTRY_OVERHEAD_BYTES = 512;
const QUESTION_WORDS_BYTES = HELPER_QUESTION_WORDS_BYTES;
/**
 * A waiting helper's task in `status` when even the bare rows overflow: a
 * thread's whole ceiling of helpers, each with the longest task, fits.
 */
const LEAST_TASK_CHARACTERS = 200;
/** A waiting helper's earlier output that its question left no room for. */
const OUTPUT_LEFT_OUT_MESSAGE =
  "This helper's structured output did not fit beside its question. A wait on this helper once the person has answered returns it.";
/** Words within the question bound that this answer had no room left for. */
const QUESTION_WORDS_LEFT_OUT_MESSAGE =
  "This question's words did not fit beside the rest of this answer. A wait on this one helper returns them, or the person answers it on its card.";
const WAITING_ON_PERSON_MESSAGE =
  "This helper waits on its person, who answers on the card in this thread. A question that is not a secret you may answer with answer when the task or the person's instructions settle it. Do not wait for it inside this turn: finish your turn or continue other work; the helper goes on once it is answered.";

const HELPER_WORKSPACE: Readonly<Record<ThreadRoute, string>> = {
  [THREAD_ROUTE.text]: "Helpers can only research. They have no folder or shell.",
  [THREAD_ROUTE.folder]:
    "Helpers share this folder. Keep one writer per file. Plan stays read-only.",
  [THREAD_ROUTE.checkout]:
    "Each local helper has a separate worktree. Keep one writer per file. Request changed paths, any commit ID, checks and blockers. Plan stays read-only.",
};

export const agentsToolDefinition = (mode: ThreadRoute): ProviderToolDefinition => ({
  name: AGENTS_TOOL_NAME,
  description: [
    "Start and supervise helpers in Agents. Prefer available native agents for untagged quick read-only checks. Handle small or tightly coupled tasks yourself. Respect the person's delegation instructions and never bypass a refusal.",
    "Use delegate once per independent task. Give each helper a standalone brief with its objective, boundaries and expected evidence. Start independent helpers before waiting and keep working on your own part.",
    HELPER_WORKSPACE[mode],
    "Use after for dependencies between local helpers. It passes replies, not files. Wait for needed results, review the work, integrate only as authorized, verify the combined result and report blockers.",
    "Check each helper against capabilities (roles, modelRoles, targets, unavailableTargets, blocks). @model(<providerInstanceId>/<modelId>, reasoning=<value>) fixes the pair and optional reasoning. For @provider(<providerInstanceId>) choose an eligible model there. Otherwise omit both IDs for configured routing. Pass modelRole when a review flow's stage names it; in a thread a person started, only when the person names that role.",
    "For @computer(<member>, project=<projectId>) or member= and project= in a tag, pass member and projectId to both capabilities and delegate. Use only that catalog. Wait for dependencies before remote starts. Report unavailable choices without substitution. Tags grant no authority.",
    "Reuse delegate's wait object as input for one runId. For several, pass runIds and waitFor any or all (default). wait returns settled replies and pending ids. timeoutMs 0 reads without blocking. Follow blocked runs' instructions instead of polling. status lists child ids without consuming replies. compareGroup groups siblings without ranking.",
    "Use steer to update a running helper when the request changes. Use follow-up with expectedVersion from status or wait to continue a completed helper in its saved session if supported. cancel stops a child. answer handles only non-secret questions. Approvals stay with the person.",
    "Delegation can be refused when paused or disabled. Replies may count as outside content. Under Strict below Full access, delegating after reading outside content can require the person's approval.",
  ].join(" "),
  inputSchema: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: [
          "capabilities",
          "delegate",
          "status",
          "wait",
          "cancel",
          "steer",
          "follow-up",
          "answer",
        ],
      },
      task: {
        type: "string",
        maxLength: 8192,
        description: "Bounded task for the child run. Required for delegate.",
      },
      role: {
        type: "string",
        enum: allowedAgentRunRolesForMode(mode),
        description: "Child role for delegate. Defaults to the first listed role.",
      },
      providerInstanceId: {
        type: "string",
        maxLength: 128,
        description:
          "Provider profile id or unique displayName from capabilities. Requires modelId; omit both for configured routing.",
      },
      modelId: {
        type: "string",
        maxLength: 128,
        description: "Model on the target provider instance. Requires providerInstanceId.",
      },
      modelRole: {
        type: "string",
        maxLength: MAX_MODEL_ROLE_ID_LENGTH,
        description:
          "Model role id from capabilities for delegate; the host picks its model. Not with providerInstanceId, modelId or member.",
      },
      reasoning: {
        type: "string",
        maxLength: 128,
        description: "Supported reasoning value from capabilities for the selected model.",
      },
      options: {
        type: "object",
        description: "Per-model option values from capabilities (effort, thought_level, thinking).",
      },
      search: {
        type: "string",
        maxLength: 128,
        description: "Filter capabilities by provider profile or model name.",
      },
      member: {
        type: "string",
        maxLength: 128,
        description: "Linked computer id for cross-computer capabilities or delegate.",
      },
      projectId: {
        type: "string",
        maxLength: 128,
        description: "Project id on member for cross-computer capabilities or delegate.",
      },
      isolation: {
        type: "string",
        enum: ["worktree", "shared"],
        description: "Checkout isolation for a delegate on another computer (default worktree).",
      },
      after: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
        maxItems: MAX_AGENT_RUN_DEPENDENCIES,
        uniqueItems: true,
        description:
          "Existing sibling run IDs. Start only after all complete successfully and include their replies.",
      },
      compareGroup: {
        type: "string",
        minLength: 1,
        maxLength: 64,
        description:
          "Same label on sibling delegate calls whose results the person should compare side by side.",
      },
      level: {
        type: "string",
        enum: [...AGENT_RUN_HELPER_LEVELS],
        description: "At most this thread's level.",
      },
      includeParentContext: {
        type: "boolean",
        description: "Give the child this thread's recent conversation.",
      },
      contextInputPolicy: {
        type: "string",
        enum: ["preserve", "text-only"],
        description:
          "Preserve original parent inputs by default. Use text-only only when the person explicitly chose to omit the original inputs.",
      },
      runId: {
        type: "string",
        maxLength: 128,
        description:
          "Use the runId from delegate for a single wait or cancel, or to narrow status.",
      },
      runIds: {
        type: "array",
        items: { type: "string", maxLength: 128 },
        minItems: 1,
        maxItems: MAX_WAIT_RUN_IDS,
        uniqueItems: true,
        description:
          "Several child run ids for one wait, in place of runId, so children on different providers can be awaited together.",
      },
      requestId: {
        type: "string",
        maxLength: 128,
        description: "For answer: the question id from status or wait.",
      },
      answer: {
        type: "string",
        minLength: 1,
        maxLength: MAX_QUESTIONNAIRE_ANSWER_LENGTH,
        description: "For answer: the reply.",
      },
      waitFor: {
        type: "string",
        enum: ["any", "all"],
        description:
          "With runIds: return when the first child settles (any) or when every one has (all, the default).",
      },
      expectedVersion: {
        type: "integer",
        minimum: 1,
        description: "Current child version from status or wait; required for follow-up.",
      },
      message: {
        type: "string",
        minLength: 1,
        maxLength: 4096,
        description: "Explicit message for the child; required for steer and follow-up.",
      },
      timeoutMs: {
        type: "integer",
        minimum: 0,
        maximum: MAX_CHILD_RUN_WAIT_LIMIT_SECONDS_SETTING * 1_000,
        description:
          "How long wait blocks before returning the current status. Octant holds it to the limit the person set in Settings, 120000 unless they changed it.",
      },
      outputSchema: {
        type: "object",
        description:
          "Optional JSON Schema for delegate: requires the child to return structured data via octant_submit_output, read back as output from wait.",
      },
      untilOutput: {
        type: "boolean",
        description: "For wait: also wait for the structured output requested by outputSchema.",
      },
    },
    additionalProperties: false,
    required: ["operation"],
  },
});

type AgentsToolFailure =
  | "tool-unavailable"
  | "tool-interrupted"
  | "invalid-agents-input"
  | "delegate-tainted"
  | "delegate-target-unavailable"
  | "result-too-large"
  | "result-unavailable"
  | "result-delivery-unavailable"
  | "run-not-found"
  | "cancel-unauthorized"
  | "request-not-found"
  | "secret-question-forbidden"
  | "question-set-withheld"
  | "invalid-answer"
  | "answer-declined"
  | "answer-unavailable";

interface AgentsToolInput {
  readonly operation:
    | "capabilities"
    | "delegate"
    | "status"
    | "wait"
    | "cancel"
    | "steer"
    | "follow-up"
    | "answer";
  readonly requestId?: string;
  readonly answer?: string;
  readonly task?: string;
  readonly expectedVersion?: number;
  readonly message?: string;
  readonly role?: AgentRunRole;
  readonly providerInstanceId?: string;
  readonly modelId?: string;
  readonly modelRole?: string;
  readonly includeParentContext?: boolean;
  readonly contextInputPolicy?: ConversationInputPolicy;
  readonly reasoning?: string;
  readonly options?: Readonly<Record<string, string | boolean>>;
  readonly search?: string;
  readonly member?: string;
  readonly projectId?: string;
  readonly isolation?: "worktree" | "shared";
  readonly after?: ReadonlyArray<string>;
  readonly compareGroup?: string;
  readonly level?: AgentRunHelperLevel;
  readonly runId?: string;
  readonly runIds?: ReadonlyArray<string>;
  readonly waitFor?: "any" | "all";
  readonly timeoutMs?: number;
  readonly outputSchema?: Readonly<Record<string, unknown>>;
  readonly untilOutput?: boolean;
}

function failure(reason: AgentsToolFailure, message?: string) {
  return {
    result: {
      status: "error" as const,
      error: reason,
      ...(message === undefined ? {} : { message }),
    },
    isError: true,
  };
}

function answer(result: unknown) {
  return { result };
}

function parseRole(value: unknown): AgentRunRole | undefined {
  return value === "research" ||
    value === "implementation" ||
    value === "review" ||
    value === "custom"
    ? value
    : undefined;
}

function parseInput(inputJson: string): AgentsToolInput | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(inputJson);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  const record = parsed as Record<string, unknown>;
  const operation = record.operation;
  if (
    operation !== "capabilities" &&
    operation !== "delegate" &&
    operation !== "status" &&
    operation !== "wait" &&
    operation !== "cancel" &&
    operation !== "steer" &&
    operation !== "follow-up" &&
    operation !== "answer"
  )
    return undefined;
  const requestId = record.requestId;
  const answerText = record.answer;
  if (
    (requestId !== undefined || answerText !== undefined || operation === "answer") &&
    (operation !== "answer" ||
      typeof record.runId !== "string" ||
      typeof requestId !== "string" ||
      requestId.length > 128 ||
      typeof answerText !== "string" ||
      answerText.trim().length === 0 ||
      answerText.length > MAX_QUESTIONNAIRE_ANSWER_LENGTH)
  )
    return undefined;
  const task = record.task;
  if (task !== undefined && (typeof task !== "string" || task.trim().length === 0))
    return undefined;
  const role = record.role;
  if (role !== undefined && parseRole(role) === undefined) return undefined;
  const parsedRole = role === undefined ? undefined : parseRole(role);
  const providerInstanceId = record.providerInstanceId;
  if (providerInstanceId !== undefined && typeof providerInstanceId !== "string") return undefined;
  const modelId = record.modelId;
  if (modelId !== undefined && typeof modelId !== "string") return undefined;
  const modelRole = record.modelRole;
  if (
    modelRole !== undefined &&
    (operation !== "delegate" ||
      typeof modelRole !== "string" ||
      modelRole.trim().length === 0 ||
      modelRole.length > MAX_MODEL_ROLE_ID_LENGTH)
  )
    return undefined;
  const reasoning = record.reasoning;
  if (reasoning !== undefined && typeof reasoning !== "string") return undefined;
  let parsedOptions: Readonly<Record<string, string | boolean>> | undefined;
  if (record.options !== undefined) {
    if (
      operation !== "delegate" ||
      typeof record.options !== "object" ||
      record.options === null ||
      Array.isArray(record.options)
    ) {
      return undefined;
    }
    const entries = Object.entries(record.options);
    if (entries.length > 32) return undefined;
    const mapped: Record<string, string | boolean> = {};
    for (const [key, val] of entries) {
      const trimmedKey = key.trim();
      if (trimmedKey.length === 0 || (typeof val !== "string" && typeof val !== "boolean")) {
        return undefined;
      }
      mapped[trimmedKey] = val;
    }
    parsedOptions = mapped;
  }
  const search = record.search;
  if (
    search !== undefined &&
    (operation !== "capabilities" || typeof search !== "string" || search.length > 128)
  ) {
    return undefined;
  }
  const member = record.member;
  if (
    member !== undefined &&
    ((operation !== "capabilities" && operation !== "delegate") ||
      typeof member !== "string" ||
      member.trim().length === 0 ||
      member.length > 128)
  ) {
    return undefined;
  }
  const projectId = record.projectId;
  if (
    projectId !== undefined &&
    ((operation !== "capabilities" && operation !== "delegate") ||
      typeof projectId !== "string" ||
      projectId.trim().length === 0 ||
      projectId.length > 128)
  ) {
    return undefined;
  }
  const isolation = record.isolation;
  if (
    isolation !== undefined &&
    (operation !== "delegate" || (isolation !== "worktree" && isolation !== "shared"))
  ) {
    return undefined;
  }
  const after = record.after;
  if (
    after !== undefined &&
    (!Array.isArray(after) || !after.every((id): id is string => typeof id === "string"))
  )
    return undefined;
  const compareGroup = record.compareGroup;
  if (
    compareGroup !== undefined &&
    (typeof compareGroup !== "string" ||
      compareGroup.trim().length === 0 ||
      compareGroup.trim().length > 64)
  )
    return undefined;
  const level = record.level;
  if (
    level !== undefined &&
    (operation !== "delegate" || !AGENT_RUN_HELPER_LEVELS.some((known) => known === level))
  )
    return undefined;
  const includeParentContext = record.includeParentContext;
  if (includeParentContext !== undefined && typeof includeParentContext !== "boolean")
    return undefined;
  const contextInputPolicy = record.contextInputPolicy;
  if (
    contextInputPolicy !== undefined &&
    contextInputPolicy !== "preserve" &&
    contextInputPolicy !== "text-only"
  )
    return undefined;
  const runId = record.runId;
  if (runId !== undefined && typeof runId !== "string") return undefined;
  const runIds = record.runIds;
  // Never treat a misspelled selector or an unsupported option as a bare wait.
  if (
    operation === "wait" &&
    runId === undefined &&
    runIds === undefined &&
    Object.keys(record).some((key) => key !== "operation" && key !== "timeoutMs")
  )
    return undefined;
  if (
    runIds !== undefined &&
    (operation !== "wait" ||
      runId !== undefined ||
      !Array.isArray(runIds) ||
      runIds.length < 1 ||
      runIds.length > MAX_WAIT_RUN_IDS ||
      new Set(runIds).size !== runIds.length ||
      !runIds.every((id): id is string => typeof id === "string"))
  )
    return undefined;
  const waitFor = record.waitFor;
  if (waitFor !== undefined && (runIds === undefined || (waitFor !== "any" && waitFor !== "all")))
    return undefined;
  const expectedVersion = record.expectedVersion;
  const message = record.message;
  if (
    (operation === "follow-up" || operation === "steer") &&
    (typeof runId !== "string" ||
      (expectedVersion !== undefined &&
        (operation === "steer" ||
          typeof expectedVersion !== "number" ||
          !Number.isSafeInteger(expectedVersion) ||
          expectedVersion < 1)) ||
      typeof message !== "string" ||
      message.trim().length === 0 ||
      message.length > 4096)
  )
    return undefined;
  if (expectedVersion !== undefined && typeof expectedVersion !== "number") return undefined;
  if (message !== undefined && typeof message !== "string") return undefined;
  const timeoutMs = record.timeoutMs;
  if (timeoutMs !== undefined && (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs)))
    return undefined;
  const outputSchema = record.outputSchema;
  if (
    outputSchema !== undefined &&
    (operation !== "delegate" ||
      typeof outputSchema !== "object" ||
      outputSchema === null ||
      Array.isArray(outputSchema))
  ) {
    return undefined;
  }
  const untilOutput = record.untilOutput;
  if (untilOutput !== undefined && (operation !== "wait" || typeof untilOutput !== "boolean")) {
    return undefined;
  }
  return {
    operation,
    ...(task === undefined ? {} : { task: task.trim() }),
    ...(parsedRole === undefined ? {} : { role: parsedRole }),
    ...(providerInstanceId === undefined ? {} : { providerInstanceId }),
    ...(modelId === undefined ? {} : { modelId }),
    ...(modelRole === undefined ? {} : { modelRole: modelRole.trim() }),
    ...(includeParentContext === undefined ? {} : { includeParentContext }),
    ...(contextInputPolicy === undefined ? {} : { contextInputPolicy }),
    ...(reasoning === undefined ? {} : { reasoning }),
    ...(parsedOptions === undefined ? {} : { options: parsedOptions }),
    ...(search === undefined ? {} : { search }),
    ...(member === undefined ? {} : { member: member.trim() }),
    ...(projectId === undefined ? {} : { projectId: projectId.trim() }),
    ...(isolation === undefined ? {} : { isolation }),
    ...(after === undefined ? {} : { after }),
    ...(compareGroup === undefined ? {} : { compareGroup: compareGroup.trim() }),
    ...(level === undefined ? {} : { level: level as AgentRunHelperLevel }),
    ...(runId === undefined ? {} : { runId }),
    ...(runIds === undefined ? {} : { runIds }),
    ...(waitFor === undefined ? {} : { waitFor }),
    ...(expectedVersion === undefined ? {} : { expectedVersion }),
    // Trimmed as `task` is: a trailing newline from the model is not part of what it means.
    ...(message === undefined ? {} : { message: message.trim() }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(outputSchema === undefined
      ? {}
      : { outputSchema: outputSchema as Readonly<Record<string, unknown>> }),
    ...(untilOutput === undefined ? {} : { untilOutput }),
    ...(typeof requestId === "string" ? { requestId } : {}),
    // Trimmed as the person's card trims it; the journal keeps no space at
    // either end of an answer.
    ...(typeof answerText === "string" ? { answer: answerText.trim() } : {}),
  };
}

function isTerminal(status: AgentRunLifecycleStatus): boolean {
  return (AGENT_RUN_TERMINAL_STATUSES as ReadonlyArray<string>).includes(status);
}

async function defaultSleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    };
    timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * The agent-facing half of child AgentRun control: one object-shaped tool a
 * turn's provider can call. Every request is admitted through the same
 * `admitAgentRunControlRequest` path the Agents dock uses — posture, parent
 * authority, workspace, idempotency, and capacity are decided by the server
 * from its own records, never from the model's payload. Refs are
 * occurrence-bound to the calling thread: status lists only its children and
 * wait/cancel refuse a run that belongs to another parent.
 */
export function createAgentsManagedTools(options: AgentsManagedToolsOptions): AppManagedToolSet {
  const clockNow = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const memberPollHistory = new Map<string, number[]>();
  const memberNextAllowedPollAt = new Map<string, number>();
  const memberRateLimitedUntil = new Map<string, number>();
  const helperLastPolledAt = new Map<string, number>();
  let delegationAttempted = false;
  let nextWait: { runId?: string } | undefined;

  const trimmedMemberPolls = (memberKey: string, atMs: number): number[] => {
    const windowStart = atMs - 60_000;
    const recent = (memberPollHistory.get(memberKey) ?? []).filter((ts) => ts > windowStart);
    if (recent.length === 0) {
      memberPollHistory.delete(memberKey);
    } else {
      memberPollHistory.set(memberKey, recent);
    }
    return recent;
  };

  const canPollMember = (memberKey: string, atMs: number, allowInitialLook: boolean): boolean => {
    if (atMs < (memberRateLimitedUntil.get(memberKey) ?? 0)) return false;
    if (!allowInitialLook && atMs < (memberNextAllowedPollAt.get(memberKey) ?? 0)) return false;
    return trimmedMemberPolls(memberKey, atMs).length < REMOTE_MEMBER_MAX_POLLS_PER_MINUTE;
  };

  const recordMemberPoll = (memberKey: string, runId: string, atMs: number): void => {
    const recent = trimmedMemberPolls(memberKey, atMs);
    recent.push(atMs);
    memberPollHistory.set(memberKey, recent);
    memberNextAllowedPollAt.set(memberKey, atMs + REMOTE_MEMBER_POLL_INTERVAL_MS);
    helperLastPolledAt.set(runId, atMs);
  };

  const markMemberRateLimited = (memberId: string, atMs: number): void => {
    memberRateLimitedUntil.set(memberId, atMs + REMOTE_MEMBER_RATE_LIMIT_BACKOFF_MS);
    memberNextAllowedPollAt.set(memberId, atMs + REMOTE_MEMBER_RATE_LIMIT_BACKOFF_MS);
  };

  const nextRemoteHelperDueAt = (
    memberKey: string,
    runId: string,
    atMs: number,
    allowInitialLook: boolean,
  ): number => {
    const recent = trimmedMemberPolls(memberKey, atMs);
    const windowFreeAt =
      recent.length >= REMOTE_MEMBER_MAX_POLLS_PER_MINUTE ? (recent[0] ?? atMs) + 60_000 : atMs;
    const rateFreeAt = memberRateLimitedUntil.get(memberKey) ?? 0;
    if (allowInitialLook) {
      return Math.max(atMs, windowFreeAt, rateFreeAt);
    }
    const helperFreeAt = (helperLastPolledAt.get(runId) ?? 0) + REMOTE_HELPER_POLL_MS;
    const memberFreeAt = memberNextAllowedPollAt.get(memberKey) ?? 0;
    return Math.max(atMs, helperFreeAt, memberFreeAt, windowFreeAt, rateFreeAt);
  };
  const localChildren = () =>
    options.persistence.parentRunFacts(options.parentThreadId as AgentRun["parentThreadId"]);

  const childRun = (runId: string): AgentRun | undefined => {
    let run: AgentRun | undefined;
    try {
      run = options.persistence.getById(runId as AgentRunId);
    } catch {
      return undefined;
    }
    return run !== undefined && String(run.parentThreadId) === options.parentThreadId
      ? run
      : undefined;
  };
  /**
   * A child that read nothing from outside relays only what its parent's own
   * brief gave it, so under Strict its reply leaves the parent unmarked and
   * does not cost the parent its next helper. A child whose mark cannot be
   * read is treated as marked.
   */
  const recordWaitedResultIngestion = (run: AgentRun): boolean =>
    recordHelperWordsIngestion(
      {
        ...(options.strict === undefined ? {} : { strict: options.strict }),
        ...(options.childMarked === undefined ? {} : { childMarked: options.childMarked }),
        record: options.recordResultIngestion,
      },
      run,
    );
  /**
   * What a child waits on its person for, as this thread may read it, before
   * any mark: a question's words only within `roomBytes` and the question
   * bound, else its id alone. An approval and a secret question never carry
   * words.
   */
  const waitingWords = (
    waiting: ChildWaitOnPerson,
    roomBytes: number,
  ): Readonly<Record<string, unknown>> => {
    if (waiting.kind === "approval" || "secret" in waiting) return { ...waiting };
    const wordBytes = Buffer.byteLength(JSON.stringify(waiting), "utf8");
    if (wordBytes > Math.min(QUESTION_WORDS_BYTES, roomBytes))
      return {
        kind: "question",
        requestId: waiting.requestId,
        wordsWithheld: true,
        message:
          wordBytes > QUESTION_WORDS_BYTES
            ? QUESTION_WORDS_WITHHELD_MESSAGE
            : QUESTION_WORDS_LEFT_OUT_MESSAGE,
      };
    return { ...waiting };
  };
  /**
   * Hands on a question's words only once the thread is marked: they are the
   * helper's, and they stay out when the mark cannot be recorded.
   */
  const markedWords = (
    run: AgentRun,
    words: Readonly<Record<string, unknown>>,
  ): Readonly<Record<string, unknown>> => {
    if (!("prompt" in words)) return words;
    return recordWaitedResultIngestion(run)
      ? words
      : { kind: "question", requestId: words["requestId"] };
  };
  const waitingOn = (
    run: AgentRun,
    waiting: ChildWaitOnPerson,
    roomBytes: number = QUESTION_WORDS_BYTES,
  ): Readonly<Record<string, unknown>> => markedWords(run, waitingWords(waiting, roomBytes));
  const waitingOnPersonResult = (
    run: AgentRun,
    waitingOnValue: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> => ({
    status: "waiting-on-person",
    lifecycleStatus: run.lifecycleStatus,
    runId: String(run.id),
    version: run.version,
    waitingOn: waitingOnValue,
    message: WAITING_ON_PERSON_MESSAGE,
  });
  /**
   * The bytes a waiting helper's row takes in a `wait` answer with no words:
   * its run and request ids, which an answer never drops. Read with no side
   * effect, so room for every such row can be set aside before any words.
   */
  const bareWaitingBytes = (runId: string): number => {
    const run = childRun(runId);
    const waiting = run === undefined ? undefined : options.childWaitsOnPerson?.(run);
    if (run === undefined || waiting === undefined) return 0;
    return (
      Buffer.byteLength(
        JSON.stringify({ runId, ...waitingOnPersonResult(run, waitingWords(waiting, 0)) }),
        "utf8",
      ) + WAIT_ENTRY_OVERHEAD_BYTES
    );
  };
  /**
   * Whether `wait` would answer for this child now, without collecting its
   * reply: the same cases `settleWait` answers, read with no side effect.
   */
  const waitSettles = (runId: string): boolean => {
    const run = childRun(runId);
    return (
      run === undefined ||
      isTerminal(run.lifecycleStatus) ||
      (run.lifecycleStatus === "waiting" && run.usageLimit !== undefined) ||
      options.childWaitsOnPerson?.(run) !== undefined ||
      options.orchestration.waitsForProviderSlot?.(run) === true
    );
  };
  /**
   * What `wait` answers for one child now, or undefined while it is still
   * running and worth blocking on.
   */
  const settleWait = (
    runId: string,
    roomBytes: number = MAX_PROVIDER_TOOL_RESULT_BYTES,
  ): { readonly result: Record<string, unknown>; readonly isError?: boolean } | undefined => {
    const run = childRun(runId);
    if (run === undefined) return failure("run-not-found");
    if (isTerminal(run.lifecycleStatus)) {
      if (run.lifecycleStatus === "completed" && run.result !== undefined) {
        const text = options.persistence.resultText(run.id);
        if (text === undefined) return failure("result-unavailable");
        const collected = collectAgentRunResult(
          options.persistence,
          run,
          text,
          recordWaitedResultIngestion,
        );
        return collected.status === "refused"
          ? failure(collected.reason, collected.message)
          : { result: { ...collected } };
      }
      const reason = agentRunStopReason(run);
      // Reported here, so no delivery turn carries the same outcome again.
      const consumed = recordAgentRunResultConsumption(options.persistence, run);
      const settled = consumed.status === "settled" ? consumed.run : run;
      return {
        result: {
          status: run.lifecycleStatus,
          runId: String(run.id),
          version: settled.version,
          generation: run.generation ?? 1,
          ...(reason === undefined ? {} : { reason }),
        },
      };
    }
    // A run parked on a disclosed provider limit cannot progress before
    // the reset the opt-in targets, so blocking to the deadline would
    // only stall the parent. Answer with the fact and whether the person
    // armed recovery instead of inventing progress.
    if (run.lifecycleStatus === "waiting" && run.usageLimit !== undefined) {
      return {
        result: {
          status: "waiting",
          lifecycleStatus: run.lifecycleStatus,
          runId: String(run.id),
          usageLimit: run.usageLimit,
          ...(run.usageResume === undefined
            ? {}
            : { usageResume: { status: run.usageResume.status } }),
        },
      };
    }
    // A child waiting on its person makes no progress until the person
    // answers on the card, so every wait answers at once rather than holding
    // the parent's turn to its deadline.
    const waiting = options.childWaitsOnPerson?.(run);
    if (waiting !== undefined) {
      if (waiting.kind === "question" && options.parentTurnId !== undefined) {
        options.childQuestionReports?.record({
          parentThreadId: options.parentThreadId,
          parentTurnId: options.parentTurnId,
          runId: String(run.id),
          requestId: waiting.requestId,
        });
      }
      return {
        result: waitingOnPersonResult(
          run,
          waitingOn(run, waiting, roomBytes - WAIT_ENTRY_OVERHEAD_BYTES),
        ),
      };
    }
    // A child waiting for a provider slot starts by itself when one frees,
    // and the slot that may be holding it up is this parent's own while its
    // turn runs. Blocking here until the deadline would pin that slot and
    // keep the child from ever starting, so the parent is told at once and
    // can end its turn; the child's result is delivered when it completes.
    if (options.orchestration.waitsForProviderSlot?.(run) === true) {
      return {
        result: {
          status: "waiting",
          lifecycleStatus: run.lifecycleStatus,
          runId: String(run.id),
          version: run.version,
          reason: run.recoveryReason,
          message:
            "This helper starts by itself when the provider has a free request slot, and its result is delivered to you when it completes. Do not wait for it inside this turn: finish your turn or continue other work.",
        },
      };
    }
    return undefined;
  };
  return {
    definitions: [agentsToolDefinition(options.mode)],
    execute: async ({ name, inputJson, signal }) => {
      if (name !== AGENTS_TOOL_NAME) return failure("tool-unavailable");
      const previousRunId = nextWait?.runId;
      nextWait = undefined;
      if (signal?.aborted) return failure("tool-interrupted");
      const input = parseInput(inputJson);
      if (input === undefined) return failure("invalid-agents-input");

      const remotePort = options.remoteDelegation?.();
      const recordRemoteContent = () => options.recordRemoteResultIngestion?.() ?? true;

      if (input.operation === "capabilities") {
        if (input.member !== undefined) {
          const remoteCaps = await remoteDelegationCapabilities({
            port: remotePort,
            options,
            member: input.member,
            ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
            ...(input.search === undefined ? {} : { search: input.search }),
            ...(signal === undefined ? {} : { signal }),
          });
          return remoteCaps.ok
            ? answer(remoteCaps.value)
            : failure("delegate-target-unavailable", remoteCaps.message);
        }
        const members = await listLinkedCapabilityMembers(remotePort, options.parentThreadId);
        return answer({
          status: "ok",
          ...agentRunDelegationCapabilities(
            options,
            input.search === undefined ? undefined : { search: input.search },
          ),
          ...(members.length === 0 ? {} : { members }),
        });
      }

      if (input.operation === "status") {
        type StatusChildRow = Record<string, unknown> & {
          readonly runId: string;
          readonly waitingOn?: Readonly<Record<string, unknown>>;
        };
        const children = localChildren().filter(
          (entry) => input.runId === undefined || String(entry.runId) === input.runId,
        );
        const localRows: ReadonlyArray<AgentRunStatusRow<StatusChildRow>> = children.map(
          (entry) => {
            const run = options.persistence.getById(entry.runId);
            const waiting =
              run === undefined || isTerminal(run.lifecycleStatus)
                ? undefined
                : options.childWaitsOnPerson?.(run);
            const reason =
              run === undefined
                ? undefined
                : (agentRunStopReason(run) ??
                  (options.orchestration.waitsForProviderSlot?.(run) === true
                    ? run.recoveryReason
                    : undefined));
            const row = {
              runId: String(entry.runId),
              role: entry.role,
              task: entry.task,
              lifecycleStatus: entry.lifecycleStatus,
              ...(reason === undefined ? {} : { reason }),
              resultAvailable: entry.result !== undefined,
              ...(run === undefined
                ? {}
                : { version: run.version, generation: run.generation ?? 1 }),
              ...(run?.dependsOn === undefined ? {} : { after: run.dependsOn.map(String) }),
              ...(entry.compareGroup === undefined ? {} : { compareGroup: entry.compareGroup }),
              ...(run?.routingReceipt?.rawReasoning === undefined
                ? {}
                : { reasoning: run.routingReceipt.rawReasoning }),
              route: entry.route,
              ...(entry.usageLimit === undefined ? {} : { usageLimit: entry.usageLimit }),
              ...(entry.usageResume === undefined
                ? {}
                : { usageResume: { status: entry.usageResume.status } }),
            };
            const child: StatusChildRow = row;
            if (waiting === undefined || run === undefined)
              return { full: child, bare: child, waiting: false };
            const full: StatusChildRow = {
              ...row,
              waitingOn: waitingWords(waiting, QUESTION_WORDS_BYTES),
            };
            const bareWords = waitingWords(waiting, 0);
            const bare: StatusChildRow = { ...row, waitingOn: bareWords };
            const least: StatusChildRow = {
              runId: row.runId,
              role: row.role,
              task: Array.from(row.task).slice(0, LEAST_TASK_CHARACTERS).join(""),
              lifecycleStatus: row.lifecycleStatus,
              resultAvailable: row.resultAvailable,
              // Ids only: a routing reason may run to 1,024 characters.
              route: {
                requestedProviderInstanceId: row.route.requestedProviderInstanceId,
                requestedModelId: row.route.requestedModelId,
                executionProviderInstanceId: row.route.executionProviderInstanceId,
                executionModelId: row.route.executionModelId,
                poolDerived: row.route.poolDerived,
              },
              waitingOn: bareWords,
            };
            return { full, bare, waiting: true, least };
          },
        );
        const rawRemote = listRemoteHelpers(remotePort, options.parentThreadId, input.runId);
        const statusNowMs = clockNow();
        const remoteRows: ReadonlyArray<AgentRunStatusRow<StatusChildRow>> =
          remotePort === undefined
            ? []
            : await Promise.all(
                rawRemote.map(async (helper) => {
                  const isActive =
                    helper.targetThreadId !== undefined &&
                    (helper.state === "working" || helper.state === "waiting-for-person");
                  const memberKey = String(helper.memberId);
                  let updated = helper;
                  if (isActive && canPollMember(memberKey, statusNowMs, true)) {
                    recordMemberPoll(memberKey, helper.runId, statusNowMs);
                    updated = await refreshRemoteHelperState(
                      remotePort,
                      options.parentThreadId,
                      helper,
                      signal,
                      (limitedId) => markMemberRateLimited(String(limitedId), clockNow()),
                    );
                  }
                  const baseRow: StatusChildRow = {
                    runId: updated.runId,
                    role: updated.role,
                    lifecycleStatus: remoteLifecycleStatusOf(updated.state),
                    resultAvailable: updated.state === "completed",
                    version: updated.version,
                    generation: updated.generation,
                    member: String(updated.memberId),
                    projectId: String(updated.projectId),
                    ...(updated.targetThreadId === undefined
                      ? {}
                      : {
                          reference: `${updated.targetThreadId}@${String(updated.projectId)}@${String(updated.memberId)}`,
                        }),
                    ...(updated.providerInstanceId === undefined
                      ? {}
                      : { providerInstanceId: updated.providerInstanceId }),
                    ...(updated.modelId === undefined ? {} : { modelId: updated.modelId }),
                    ...(updated.reasoning === undefined ? {} : { reasoning: updated.reasoning }),
                    ...(updated.compareGroup === undefined
                      ? {}
                      : { compareGroup: updated.compareGroup }),
                  };
                  if (updated.state !== "waiting-for-person") {
                    return { full: baseRow, bare: baseRow, waiting: false };
                  }
                  const words = await remoteWaitingWords({
                    port: remotePort,
                    parentThreadId: options.parentThreadId,
                    helper: updated,
                    leftOutMessage: QUESTION_WORDS_LEFT_OUT_MESSAGE,
                    ...(signal === undefined ? {} : { signal }),
                  });
                  const least: StatusChildRow = {
                    runId: updated.runId,
                    role: updated.role,
                    lifecycleStatus: remoteLifecycleStatusOf(updated.state),
                    resultAvailable: false,
                    member: String(updated.memberId),
                    projectId: String(updated.projectId),
                    ...(updated.targetThreadId === undefined
                      ? {}
                      : {
                          reference: `${updated.targetThreadId}@${String(updated.projectId)}@${String(updated.memberId)}`,
                        }),
                    waitingOn: words.bare,
                  };
                  return {
                    full: { ...baseRow, waitingOn: words.full },
                    bare: { ...baseRow, waitingOn: words.bare },
                    waiting: true,
                    least,
                  };
                }),
              );
        const budgeted = budgetedAgentRunChildren([...localRows, ...remoteRows], { status: "ok" });
        // Marked only for the words this answer carries, after the bound.
        return answer({
          ...budgeted,
          children: budgeted.children.map((child) => {
            if (child.waitingOn === undefined) return child;
            const run = childRun(child.runId);
            if (run !== undefined) {
              return { ...child, waitingOn: markedWords(run, child.waitingOn) };
            }
            if (!("prompt" in child.waitingOn)) return child;
            return recordRemoteContent()
              ? child
              : {
                  ...child,
                  waitingOn: { kind: "question", requestId: child.waitingOn["requestId"] },
                };
          }),
        });
      }

      if (input.operation === "delegate") {
        // Reserve the turn's one receipt before admission. Any intervening call
        // detaches it, so parallel launches cannot race to become the target.
        const receipt: { runId?: string } | undefined =
          !delegationAttempted && options.parentTurnId !== undefined ? {} : undefined;
        delegationAttempted = true;
        nextWait = receipt;
        const delegated = (result: Readonly<Record<string, unknown>>) => {
          if (result.status !== "accepted" || typeof result.runId !== "string")
            return answer(result);
          if (receipt !== undefined) receipt.runId = result.runId;
          return answer({ ...result, wait: { operation: "wait", runId: result.runId } });
        };
        if (input.task === undefined) return failure("invalid-agents-input");
        const outputSchema = input.outputSchema;
        if (input.member !== undefined) {
          // A role is this computer's list of models, and the helper would
          // run on the linked one, which routes by its own settings.
          if (input.modelRole !== undefined)
            return answer({
              status: "refused",
              reason: "delegate-model-role-conflict",
              message: MODEL_ROLE_CONFLICT_MESSAGES.member,
            });
          if (outputSchema !== undefined) {
            return failure(
              "invalid-agents-input",
              "outputSchema is only supported for local delegations; omit outputSchema when delegating to a linked computer with member.",
            );
          }
          if (input.includeParentContext === true) {
            return failure(
              "invalid-agents-input",
              "includeParentContext is only supported for local delegations; include relevant background in task when delegating with member.",
            );
          }
          const startedRemote = await startRemoteAgentRunDelegation({
            port: remotePort,
            options,
            member: input.member,
            ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
            task: input.task,
            ...(input.role === undefined ? {} : { role: input.role }),
            ...(input.providerInstanceId === undefined
              ? {}
              : { providerInstanceId: input.providerInstanceId }),
            ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
            ...(input.reasoning === undefined ? {} : { reasoning: input.reasoning }),
            ...(input.options === undefined ? {} : { optionsRecord: input.options }),
            ...(input.level === undefined ? {} : { level: input.level }),
            ...(input.isolation === undefined ? {} : { isolation: input.isolation }),
            ...(input.compareGroup === undefined ? {} : { compareGroup: input.compareGroup }),
            ...(input.after === undefined ? {} : { after: input.after }),
            ...(signal === undefined ? {} : { signal }),
          });
          if (!startedRemote.ok) {
            if (startedRemote.error !== undefined) {
              return failure(startedRemote.error, startedRemote.message);
            }
            return answer(startedRemote.result);
          }
          return delegated(startedRemote.result);
        }
        const taskText =
          outputSchema === undefined
            ? input.task
            : `${input.task}\n\nSubmit your final structured result using octant_submit_output matching this JSON Schema:\n${JSON.stringify(outputSchema)}`;
        let registeredRunId: string | undefined;
        const result = await startAgentRunDelegation(
          options,
          {
            ...input,
            task: taskText,
            ...(outputSchema === undefined
              ? {}
              : {
                  beforeStart: (runId) => {
                    registeredRunId = runId;
                    options.structuredOutputs?.expect(runId, outputSchema, 1);
                  },
                }),
          },
          signal,
        );
        if (result.status !== "accepted" && registeredRunId !== undefined) {
          options.structuredOutputs?.clear(registeredRunId);
        }
        if (
          result.status === "refused" &&
          (result.reason === "delegate-tainted" || result.reason === "delegate-target-unavailable")
        )
          return failure(result.reason, result.message);
        return delegated(result);
      }

      if (input.operation === "steer") {
        if (input.runId === undefined || input.message === undefined)
          return failure("invalid-agents-input");
        const remoteHelper =
          childRun(input.runId) === undefined
            ? findRemoteHelper(remotePort, options.parentThreadId, input.runId)
            : undefined;
        if (remoteHelper !== undefined && remotePort !== undefined) {
          const steerRefusal = await helperSteerRefusal(
            options,
            { startsTurnHere: false, mayAsk: false },
            signal,
          );
          if (steerRefusal !== undefined) {
            return answer({
              status: "refused",
              reason: steerRefusal.reason,
              runId: input.runId,
              ...(steerRefusal.message === undefined ? {} : { message: steerRefusal.message }),
            });
          }
          return answer(
            await steerRemoteHelper({
              port: remotePort,
              options,
              helper: remoteHelper,
              message: input.message,
              ...(signal === undefined ? {} : { signal }),
            }),
          );
        }
        return answer(
          await steerAgentRunDelegation(
            options,
            { runId: input.runId, message: input.message },
            signal,
          ),
        );
      }

      if (input.operation === "follow-up") {
        if (input.runId === undefined || input.message === undefined)
          return failure("invalid-agents-input");
        if (input.expectedVersion === undefined) return failure("invalid-agents-input");
        const remoteHelper =
          childRun(input.runId) === undefined
            ? findRemoteHelper(remotePort, options.parentThreadId, input.runId)
            : undefined;
        if (remoteHelper !== undefined && remotePort !== undefined) {
          const steerRefusal = await helperSteerRefusal(
            options,
            { startsTurnHere: false, mayAsk: true },
            signal,
          );
          if (steerRefusal !== undefined) {
            return answer({
              status: "refused",
              reason: steerRefusal.reason,
              runId: input.runId,
              ...(steerRefusal.message === undefined ? {} : { message: steerRefusal.message }),
            });
          }
          return answer(
            await followUpRemoteHelper({
              port: remotePort,
              options,
              helper: remoteHelper,
              expectedVersion: input.expectedVersion,
              message: input.message,
              ...(signal === undefined ? {} : { signal }),
            }),
          );
        }
        const followUpRunId = input.runId;
        const followUpResult = await followUpAgentRunDelegation(
          options,
          {
            runId: followUpRunId,
            expectedVersion: input.expectedVersion,
            message: input.message,
            onAccepted: (accepted) => {
              options.structuredOutputs?.resetForGeneration(
                String(accepted.id),
                accepted.generation ?? 1,
              );
            },
          },
          signal,
        );
        if (followUpResult.status === "accepted") {
          options.structuredOutputs?.resetForGeneration(followUpRunId, followUpResult.generation);
        }
        return answer(followUpResult);
      }

      if (input.operation === "wait") {
        let runIds = input.runIds ?? (input.runId === undefined ? undefined : [input.runId]);
        if (runIds === undefined && previousRunId !== undefined) {
          // History can rule out an ambiguous wait, never supply a target.
          const children = [
            ...localChildren(),
            ...listRemoteHelpers(remotePort, options.parentThreadId),
          ];
          if (children.length === 1 && children[0]?.runId === previousRunId) {
            runIds = [previousRunId];
          }
        }
        if (runIds === undefined)
          return failure(
            "invalid-agents-input",
            "Pass the runId from delegate or runIds for several helpers. Use status to recover IDs without starting another helper.",
          );
        if (
          input.untilOutput === true &&
          remotePort !== undefined &&
          runIds.some(
            (id) =>
              childRun(id) === undefined &&
              findRemoteHelper(remotePort, options.parentThreadId, id) !== undefined,
          )
        ) {
          return failure(
            "invalid-agents-input",
            "untilOutput is only supported for local delegations; remote helpers on linked computers return text replies.",
          );
        }
        const waitLimitMs = options.waitLimitMs?.() ?? DEFAULT_CHILD_RUN_WAIT_LIMIT_SECONDS * 1_000;
        const deadline = clockNow() + Math.min(Math.max(input.timeoutMs ?? 30_000, 0), waitLimitMs);
        const readCurrentOutput = (runId: string): StoredStructuredOutput | undefined => {
          const run = childRun(runId);
          return options.structuredOutputs?.readForGeneration(runId, run?.generation ?? 1);
        };
        const attachAdmittedStructuredOutput = (
          run: AgentRun | undefined,
          settledEntry: { readonly result: Record<string, unknown>; readonly isError?: boolean },
          stored: StoredStructuredOutput | undefined,
        ): { readonly result: Record<string, unknown>; readonly isError?: boolean } => {
          if (
            run === undefined ||
            settledEntry.isError === true ||
            stored === undefined ||
            stored.submittedAt === undefined
          ) {
            return settledEntry;
          }
          // Completed runs with a result already ran `recordWaitedResultIngestion`
          // inside `collectAgentRunResult`. Failed, cancelled, or resultless runs
          // must still admit provenance before exposing untrusted child JSON.
          const alreadyAdmitted = run.lifecycleStatus === "completed" && run.result !== undefined;
          if (!alreadyAdmitted && !recordWaitedResultIngestion(run)) {
            return failure(
              "result-delivery-unavailable",
              "The host could not record outside-content provenance before returning this child's structured output.",
            );
          }
          return { ...settledEntry, result: { ...settledEntry.result, output: stored.output } };
        };
        const awaitingOutput = (runId: string): boolean => {
          if (input.untilOutput !== true) return false;
          const run = childRun(runId);
          if (run?.lifecycleStatus !== "completed") return false;
          if (options.structuredOutputs?.hasExpectedSchema(runId) !== true) return false;
          const stored = readCurrentOutput(runId);
          return stored?.submittedAt === undefined;
        };
        /** A helper on this host waiting on its person, which a wait answers first. */
        const localWaitsOnPerson = (runId: string): boolean => {
          const run = childRun(runId);
          return (
            run !== undefined &&
            !isTerminal(run.lifecycleStatus) &&
            options.childWaitsOnPerson?.(run) !== undefined
          );
        };
        /**
         * One order for a single-run and a several-run wait on a helper waiting
         * on its person: its ids and the question's words first, other replies
         * next, and an output it submitted earlier last, only in the room left,
         * else left out with how to read it. Never too large, never without its
         * request id.
         */
        const withEarlierOutput = (
          runId: string,
          settled: { readonly result: Record<string, unknown>; readonly isError?: boolean },
          roomBytes: number,
        ): { readonly result: Record<string, unknown>; readonly isError?: boolean } => {
          const stored = readCurrentOutput(runId);
          if (settled.isError === true || stored?.submittedAt === undefined) return settled;
          if (Buffer.byteLength(JSON.stringify(stored.output), "utf8") <= roomBytes)
            return attachAdmittedStructuredOutput(childRun(runId), settled, stored);
          return {
            result: {
              ...settled.result,
              outputLeftOut: true,
              outputMessage: OUTPUT_LEFT_OUT_MESSAGE,
            },
          };
        };
        if (input.runIds === undefined) {
          // One child keeps its original answer shape.
          const targetRunId = runIds[0] ?? "";
          if (
            childRun(targetRunId) === undefined &&
            remotePort !== undefined &&
            findRemoteHelper(remotePort, options.parentThreadId, targetRunId) !== undefined
          ) {
            let firstLook = true;
            for (;;) {
              if (signal?.aborted) return failure("tool-interrupted");
              const current = findRemoteHelper(remotePort, options.parentThreadId, targetRunId);
              if (current === undefined) return failure("run-not-found");
              const nowMs = clockNow();
              const memberKey = String(current.memberId);
              const isActive =
                current.targetThreadId !== undefined &&
                (current.state === "working" || current.state === "waiting-for-person");
              const allowInitial = firstLook;
              firstLook = false;
              let refreshed = current;
              if (isActive && canPollMember(memberKey, nowMs, allowInitial)) {
                recordMemberPoll(memberKey, current.runId, nowMs);
                refreshed = await refreshRemoteHelperState(
                  remotePort,
                  options.parentThreadId,
                  current,
                  signal,
                  (limitedId) => markMemberRateLimited(String(limitedId), clockNow()),
                );
              }
              if (refreshed.state !== "working") {
                const collected = await collectRemoteHelperResult({
                  port: remotePort,
                  parentThreadId: options.parentThreadId,
                  helper: refreshed,
                  recordExternalContent: recordRemoteContent,
                  waitingMessage: WAITING_ON_PERSON_MESSAGE,
                  roomBytes: MAX_PROVIDER_TOOL_RESULT_BYTES - WAIT_ENTRY_OVERHEAD_BYTES,
                  clipToRoomBytes: true,
                  ...(signal === undefined ? {} : { signal }),
                });
                return collected.ok
                  ? answer(collected.result)
                  : failure(collected.reason, collected.message);
              }
              const afterNowMs = clockNow();
              const remaining = deadline - afterNowMs;
              if (remaining <= 0) {
                return answer({
                  status: "still-running",
                  lifecycleStatus: remoteLifecycleStatusOf(refreshed.state),
                  member: String(refreshed.memberId),
                });
              }
              const nextDelay = Math.max(
                250,
                nextRemoteHelperDueAt(
                  String(refreshed.memberId),
                  refreshed.runId,
                  afterNowMs,
                  false,
                ) - afterNowMs,
              );
              try {
                await sleep(Math.min(nextDelay, remaining), signal);
              } catch {
                return failure("tool-interrupted");
              }
            }
          }
          for (;;) {
            if (signal?.aborted) return failure("tool-interrupted");
            if (localWaitsOnPerson(targetRunId)) {
              const entry = settleWait(targetRunId);
              if (entry !== undefined)
                return withEarlierOutput(
                  targetRunId,
                  entry,
                  MAX_PROVIDER_TOOL_RESULT_BYTES -
                    Buffer.byteLength(JSON.stringify(entry.result), "utf8") -
                    WAIT_ENTRY_OVERHEAD_BYTES,
                );
            }
            if (waitSettles(targetRunId)) {
              const remaining = deadline - clockNow();
              if (awaitingOutput(targetRunId)) {
                if (remaining > 0) {
                  await options.structuredOutputs?.waitForOutput(
                    targetRunId,
                    Math.min(250, remaining),
                    signal,
                    childRun(targetRunId)?.generation ?? 1,
                  );
                  continue;
                }
                const run = childRun(targetRunId);
                return answer({
                  status: "still-running",
                  lifecycleStatus: run?.lifecycleStatus,
                  awaitingOutput: true,
                });
              }
              const run = childRun(targetRunId);
              const stored = readCurrentOutput(targetRunId);
              const hasOutput = stored?.submittedAt !== undefined;
              if (hasOutput) {
                const text =
                  run?.lifecycleStatus === "completed" && run.result !== undefined
                    ? options.persistence.resultText(run.id)
                    : undefined;
                const textBytes =
                  text === undefined ? 0 : Buffer.byteLength(JSON.stringify(text), "utf8");
                const outputBytes = Buffer.byteLength(JSON.stringify(stored.output), "utf8");
                if (
                  textBytes + outputBytes + WAIT_ENTRY_OVERHEAD_BYTES >
                  MAX_PROVIDER_TOOL_RESULT_BYTES
                ) {
                  return failure(
                    "result-too-large",
                    "This result exceeds the tool response budget. It remains owed; wait for delivery to the parent before following up.",
                  );
                }
              }
              const settled = settleWait(targetRunId);
              if (settled !== undefined) {
                return attachAdmittedStructuredOutput(run, settled, stored);
              }
            }
            const remaining = deadline - clockNow();
            if (remaining <= 0) {
              const run = childRun(targetRunId);
              return answer({ status: "still-running", lifecycleStatus: run?.lifecycleStatus });
            }
            try {
              await sleep(Math.min(250, remaining), signal);
            } catch {
              return failure("tool-interrupted");
            }
          }
        }
        // Several children: answer when the first settles ("any") or when every
        // one has ("all"). While waiting, children are only checked: a reply is
        // collected (settled as handed back) only into the answer this call
        // actually returns, so a turn interrupted mid-wait leaves every reply
        // owed for a later wait or for delivery.
        //
        // The whole answer must fit one tool response, so a reply that would
        // push it past the budget is left uncollected and still owed, never
        // handed back as a cut-off preview.
        const waitFor = input.waitFor ?? "all";
        const polledInThisWait = new Set<string>();
        const remoteChildOf = (id: string) =>
          childRun(id) === undefined
            ? findRemoteHelper(remotePort, options.parentThreadId, id)
            : undefined;
        /**
         * A helper waiting on its person makes no progress until the person
         * answers, so it answers the wait at once even when every result was
         * asked for: the rest stay pending, their replies still owed.
         */
        const waitsOnPerson = (runId: string): boolean =>
          localWaitsOnPerson(runId) || remoteChildOf(runId)?.state === "waiting-for-person";
        const anyWaitSettles = (runId: string): boolean => {
          const remoteEntry = remoteChildOf(runId);
          return remoteEntry !== undefined
            ? remoteEntry.state !== "working"
            : waitSettles(runId) && !awaitingOutput(runId);
        };
        for (;;) {
          if (signal?.aborted) return failure("tool-interrupted");
          if (remotePort !== undefined) {
            const nowMs = clockNow();
            const activeByMember = new Map<string, RemoteHelperEntryForPoll[]>();
            type RemoteHelperEntryForPoll = NonNullable<ReturnType<typeof remoteChildOf>>;
            for (const id of runIds) {
              const remoteEntry = remoteChildOf(id);
              if (
                remoteEntry === undefined ||
                remoteEntry.targetThreadId === undefined ||
                (remoteEntry.state !== "working" && remoteEntry.state !== "waiting-for-person")
              ) {
                continue;
              }
              const memberKey = String(remoteEntry.memberId);
              const group = activeByMember.get(memberKey);
              if (group === undefined) {
                activeByMember.set(memberKey, [remoteEntry]);
              } else {
                group.push(remoteEntry);
              }
            }
            await Promise.all(
              [...activeByMember.entries()].map(async ([memberKey, entriesOnMember]) => {
                const unseen = entriesOnMember.filter(
                  (entry) => !polledInThisWait.has(entry.runId),
                );
                if (unseen.length > 0) {
                  const toPoll: RemoteHelperEntryForPoll[] = [];
                  for (const entry of unseen) {
                    polledInThisWait.add(entry.runId);
                    if (canPollMember(memberKey, nowMs, true)) {
                      recordMemberPoll(memberKey, entry.runId, nowMs);
                      toPoll.push(entry);
                    }
                  }
                  await Promise.all(
                    toPoll.map((entry) =>
                      refreshRemoteHelperState(
                        remotePort,
                        options.parentThreadId,
                        entry,
                        signal,
                        (limitedId) => markMemberRateLimited(String(limitedId), clockNow()),
                      ),
                    ),
                  );
                  return;
                }
                const dueOnMember = entriesOnMember
                  .filter(
                    (entry) =>
                      nowMs - (helperLastPolledAt.get(entry.runId) ?? 0) >= REMOTE_HELPER_POLL_MS,
                  )
                  .toSorted(
                    (a, b) =>
                      (helperLastPolledAt.get(a.runId) ?? 0) -
                      (helperLastPolledAt.get(b.runId) ?? 0),
                  );
                const nextToPoll = dueOnMember[0];
                if (nextToPoll !== undefined && canPollMember(memberKey, nowMs, false)) {
                  recordMemberPoll(memberKey, nextToPoll.runId, nowMs);
                  await refreshRemoteHelperState(
                    remotePort,
                    options.parentThreadId,
                    nextToPoll,
                    signal,
                    (limitedId) => markMemberRateLimited(String(limitedId), clockNow()),
                  );
                }
              }),
            );
          }
          const settles = runIds.filter(anyWaitSettles);
          const onPerson =
            waitFor === "all" && settles.length < runIds.length ? runIds.filter(waitsOnPerson) : [];
          const ready = onPerson.length > 0 ? onPerson : settles;
          const done =
            onPerson.length > 0 ||
            (waitFor === "any" ? ready.length > 0 : ready.length === runIds.length);
          const afterPollNowMs = clockNow();
          const remaining = deadline - afterPollNowMs;
          if (done || remaining <= 0) {
            const settled: Array<unknown> = [];
            const withheld: Array<string> = [];
            let answerBytes = WAIT_ANSWER_ENVELOPE_BYTES;
            const entries = new Map<string, unknown>();
            const waitingEntries = new Map<
              string,
              { readonly result: Record<string, unknown>; readonly isError?: boolean }
            >();
            const include = (runId: string, entry: Readonly<Record<string, unknown>>) => {
              answerBytes += Buffer.byteLength(JSON.stringify(entry), "utf8");
              entries.set(runId, entry);
            };
            // Helpers waiting on their person take their room first, so each
            // keeps its request id however large the other replies are: the
            // bare row of every one of them is set aside before any words, as
            // `status` does, and each takes words only from what is left.
            const order = [
              ...ready.filter((runId) => waitsOnPerson(runId)),
              ...ready.filter((runId) => !waitsOnPerson(runId)),
            ];
            const setAside = new Map<string, number>();
            for (const runId of order) {
              if (!waitsOnPerson(runId)) continue;
              const localBytes = bareWaitingBytes(runId);
              setAside.set(runId, localBytes > 0 ? localBytes : WAIT_ENTRY_OVERHEAD_BYTES + 384);
            }
            let reserved = [...setAside.values()].reduce((sum, each) => sum + each, 0);
            const roomFor = (runId: string): number => {
              reserved -= setAside.get(runId) ?? 0;
              setAside.delete(runId);
              return MAX_PROVIDER_TOOL_RESULT_BYTES - answerBytes - reserved;
            };
            for (const runId of order) {
              const remoteEntry = remoteChildOf(runId);
              if (remoteEntry !== undefined && remotePort !== undefined) {
                const collected = await collectRemoteHelperResult({
                  port: remotePort,
                  parentThreadId: options.parentThreadId,
                  helper: remoteEntry,
                  recordExternalContent: recordRemoteContent,
                  waitingMessage: WAITING_ON_PERSON_MESSAGE,
                  leftOutMessage: QUESTION_WORDS_LEFT_OUT_MESSAGE,
                  roomBytes: roomFor(runId) - WAIT_ENTRY_OVERHEAD_BYTES,
                  clipToRoomBytes: runIds.length === 1,
                  ...(signal === undefined ? {} : { signal }),
                });
                if (!collected.ok) {
                  if (collected.reason === "result-too-large") {
                    withheld.push(runId);
                    continue;
                  }
                  include(runId, {
                    runId,
                    ...failure(collected.reason, collected.message).result,
                  });
                  continue;
                }
                include(runId, { runId, ...collected.result });
                continue;
              }
              if (waitsOnPerson(runId)) {
                const waiting = settleWait(runId, roomFor(runId));
                if (waiting !== undefined) waitingEntries.set(runId, waiting);
                include(runId, { runId, ...waiting?.result });
                continue;
              }
              const run = childRun(runId);
              const text =
                run?.lifecycleStatus === "completed" && run.result !== undefined
                  ? options.persistence.resultText(run.id)
                  : undefined;
              const stored = readCurrentOutput(runId);
              const hasOutput = stored?.submittedAt !== undefined;
              const textBytes =
                text === undefined ? 0 : Buffer.byteLength(JSON.stringify(text), "utf8");
              const outputBytes = hasOutput
                ? Buffer.byteLength(JSON.stringify(stored.output), "utf8")
                : 0;
              if (
                (text !== undefined || hasOutput) &&
                answerBytes + textBytes + outputBytes + WAIT_ENTRY_OVERHEAD_BYTES >
                  MAX_PROVIDER_TOOL_RESULT_BYTES
              ) {
                withheld.push(runId);
                continue;
              }
              const settledEntry = settleWait(
                runId,
                MAX_PROVIDER_TOOL_RESULT_BYTES - answerBytes - outputBytes,
              );
              const admittedEntry =
                settledEntry === undefined
                  ? undefined
                  : attachAdmittedStructuredOutput(run, settledEntry, stored);
              include(runId, { runId, ...admittedEntry?.result });
            }
            for (const [runId, waiting] of waitingEntries) {
              const before = Buffer.byteLength(
                JSON.stringify({ runId, ...waiting.result }),
                "utf8",
              );
              const withOutput = withEarlierOutput(
                runId,
                waiting,
                MAX_PROVIDER_TOOL_RESULT_BYTES - answerBytes - WAIT_ENTRY_OVERHEAD_BYTES,
              );
              answerBytes -= before;
              include(runId, { runId, ...withOutput.result });
            }
            for (const runId of ready) {
              const entry = entries.get(runId);
              if (entry !== undefined) settled.push(entry);
            }
            // Whenever a helper in this answer waits on its person, whether
            // it cut the wait short or settled beside the others.
            const answersForPerson = onPerson.length > 0 || ready.some(waitsOnPerson);
            return answer({
              status: answersForPerson ? "waiting-on-person" : done ? "settled" : "still-running",
              waitFor,
              settled,
              pending: runIds.filter((runId) => !ready.includes(runId)),
              ...(withheld.length === 0
                ? {}
                : {
                    withheld,
                    message:
                      // A remote result a delivery turn already carried is
                      // delivered again by nothing, so none is promised here.
                      "These children finished, but their replies did not fit this response. Wait on each alone to read it.",
                  }),
            });
          }
          const waitingForOutput = runIds.filter(
            (runId) => waitSettles(runId) && awaitingOutput(runId),
          );
          const hasPendingLocalRun = runIds.some(
            (runId) => childRun(runId) !== undefined && !anyWaitSettles(runId),
          );
          let nextSleepBudgetMs = 250;
          if (!hasPendingLocalRun && waitingForOutput.length === 0) {
            let earliestRemoteDueAt = Number.POSITIVE_INFINITY;
            for (const id of runIds) {
              const remoteEntry = remoteChildOf(id);
              if (remoteEntry === undefined || remoteEntry.state !== "working") continue;
              const dueAt = nextRemoteHelperDueAt(
                String(remoteEntry.memberId),
                remoteEntry.runId,
                afterPollNowMs,
                !polledInThisWait.has(remoteEntry.runId),
              );
              if (dueAt < earliestRemoteDueAt) earliestRemoteDueAt = dueAt;
            }
            if (Number.isFinite(earliestRemoteDueAt)) {
              nextSleepBudgetMs = Math.max(250, earliestRemoteDueAt - afterPollNowMs);
            }
          }
          const stepMs = Math.min(nextSleepBudgetMs, remaining);
          try {
            if (waitingForOutput.length > 0 && options.structuredOutputs !== undefined) {
              const store = options.structuredOutputs;
              const outputWaits = waitingForOutput.map((runId) =>
                store.waitForOutput(runId, stepMs, signal, childRun(runId)?.generation ?? 1),
              );
              if (waitingForOutput.length === runIds.length) {
                await Promise.race(outputWaits);
              } else {
                await Promise.race([sleep(stepMs, signal), ...outputWaits]);
              }
            } else {
              await sleep(stepMs, signal);
            }
          } catch {
            return failure("tool-interrupted");
          }
        }
      }

      if (input.operation === "answer") {
        if (
          input.runId === undefined ||
          input.requestId === undefined ||
          input.answer === undefined
        )
          return failure("invalid-agents-input");
        const remoteHelper =
          childRun(input.runId) === undefined
            ? findRemoteHelper(remotePort, options.parentThreadId, input.runId)
            : undefined;
        if (remoteHelper !== undefined && remotePort !== undefined) {
          const steerRefusal = await helperSteerRefusal(
            options,
            { startsTurnHere: false, mayAsk: false },
            signal,
          );
          if (steerRefusal !== undefined) {
            return answer({
              status: "refused",
              reason: steerRefusal.reason,
              runId: input.runId,
              requestId: input.requestId,
              message: `${steerRefusal.message === undefined ? "" : `${steerRefusal.message} `}The question still waits; the person answers it on its card.`,
            });
          }
          const remoteOutcome = await answerRemoteHelperQuestion({
            port: remotePort,
            options,
            helper: remoteHelper,
            requestId: input.requestId,
            answer: input.answer,
            ...(options.strict === undefined ? {} : { strict: options.strict }),
            ...(options.askRemoteQuestionAnswer === undefined
              ? {}
              : { ask: options.askRemoteQuestionAnswer }),
            ...(signal === undefined ? {} : { signal }),
          });
          if (typeof remoteOutcome !== "string") {
            return answer({
              status: "refused",
              reason: remoteOutcome.reason,
              runId: input.runId,
              requestId: input.requestId,
              message: `${remoteOutcome.message} The question still waits; the person answers it on its card.`,
            });
          }
          if (remoteOutcome === "answered") {
            return answer({
              status: "answered",
              runId: input.runId,
              requestId: input.requestId,
            });
          }
          if (remoteOutcome === "invalid-answer") {
            return failure("invalid-answer", INVALID_QUESTION_SET_ANSWER);
          }
          return failure(remoteOutcome === "declined" ? "answer-declined" : remoteOutcome);
        }
        const run = childRun(input.runId);
        if (run === undefined) return failure("run-not-found");
        if (options.answerChildQuestion === undefined) return failure("tool-unavailable");
        // An answer sends the agent's words into the helper as a follow-up
        // does, so it meets the same gates; where those would refuse or ask
        // the person, the person answers on the question's card.
        const steerRefusal = await helperSteerRefusal(
          options,
          { startsTurnHere: false, mayAsk: false },
          signal,
        );
        if (steerRefusal !== undefined)
          return answer({
            status: "refused",
            reason: steerRefusal.reason,
            runId: input.runId,
            requestId: input.requestId,
            message: `${steerRefusal.message === undefined ? "" : `${steerRefusal.message} `}The question still waits; the person answers it on its card.`,
          });
        holdHelperToCallingTurn(options, run.id);
        const outcome = await options.answerChildQuestion(
          { run, requestId: input.requestId, answer: input.answer },
          signal,
        );
        if (outcome === "answered")
          return answer({ status: "answered", runId: String(run.id), requestId: input.requestId });
        if (outcome === "invalid-answer") return failure(outcome, INVALID_QUESTION_SET_ANSWER);
        if (outcome === "question-set-withheld")
          return failure(outcome, QUESTION_SET_WITHHELD_MESSAGE);
        if (outcome === "answer-unavailable")
          return failure(
            outcome,
            "The answer could not be recorded: this thread's provider could not be found. The question still waits; the person can answer it on its card.",
          );
        return failure(outcome === "declined" ? "answer-declined" : outcome);
      }

      // cancel
      if (input.runId === undefined) return failure("invalid-agents-input");
      const remoteHelper =
        childRun(input.runId) === undefined
          ? findRemoteHelper(remotePort, options.parentThreadId, input.runId)
          : undefined;
      if (remoteHelper !== undefined && remotePort !== undefined) {
        const cancelled = await cancelRemoteHelper({
          port: remotePort,
          options,
          helper: remoteHelper,
          ...(signal === undefined ? {} : { signal }),
        });
        if (cancelled["status"] === "refused" && cancelled["reason"] === "unauthorized") {
          return failure("cancel-unauthorized");
        }
        return answer(cancelled);
      }
      const run = childRun(input.runId);
      if (run === undefined) return failure("run-not-found");
      if (!options.authorizeCancel(run)) return failure("cancel-unauthorized");
      const results = await options.orchestration.cancelLeafFirst({
        runId: run.id,
        scope: "self",
      });
      const failed = results.find((result) => result.kind === "run-command-failed");
      if (failed !== undefined) {
        return answer({
          status: "refused",
          reason: failed.reason,
          message: failed.message,
        });
      }
      return answer({ status: "cancelled", runId: String(run.id) });
    },
  };
}
