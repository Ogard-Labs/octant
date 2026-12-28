import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  HubMemberId as HubMemberIdSchema,
  decodeAgentRunParentThreadId,
  decodeProjectId,
  decodeSiblingThreadId,
  type AgentRunRole,
  type HubMemberId,
  type ThreadRoute,
  type ProjectId,
  type ThreadMemberActionSentPayload,
  type FolderThreadAccess,
} from "@octant/contracts";
import {
  allowedAgentRunRolesForMode,
  parseRemoteSiblingThreadReference,
  remoteSiblingThreadReference,
  folderThreadAccessOfPosture,
  folderThreadAccessWithin,
  type AgentRunHelperLevel,
} from "@octant/domain";
import { Schema } from "effect";

const decodeHubMemberId = Schema.decodeUnknownSync(HubMemberIdSchema);
import { frameExternalContentForModel } from "../context/externalContentFraming";
import type { PeerThreadActionsJournal } from "../hub/peerThreadActionsJournal";
import type { RemoteThreadsPort } from "../hub/remoteThreadsClient";
import {
  HELPER_QUESTION_WORDS_BYTES,
  LEAD_STEER_PREFIX,
  MAX_LEAD_STEER_MESSAGE_LENGTH,
  QUESTION_WORDS_WITHHELD_MESSAGE,
  type AgentRunDelegationOptions,
} from "./agentRunDelegation";

const REMOTE_SOURCE_LABEL = "remote-helper";
/** Per-helper minimum poll interval (`docs/design/agent-runs.md`: at most every 5 seconds). */
export const REMOTE_HELPER_POLL_MS = 5_000;
/** Minimum spacing between ongoing background state polls sent to the same linked computer. */
export const REMOTE_MEMBER_POLL_INTERVAL_MS = 3_000;
/** Rolling 60-second state-poll cap per linked computer, preserving >= 36 req/min of the 60/min peer budget for launches, reads, answers, steering, and cancellation. */
export const REMOTE_MEMBER_MAX_POLLS_PER_MINUTE = 24;
/** Backoff applied to background polling when a linked computer answers `rate-limited`. */
export const REMOTE_MEMBER_RATE_LIMIT_BACKOFF_MS = 15_000;

const remoteHelperLocks = new Map<string, Promise<void>>();

async function withRemoteHelperLock<T>(
  parentThreadId: string,
  runId: string,
  task: () => Promise<T>,
): Promise<T> {
  const key = `${parentThreadId}:${runId}`;
  const previous = remoteHelperLocks.get(key) ?? Promise.resolve();
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => gate);
  remoteHelperLocks.set(key, tail);
  await previous;
  try {
    return await task();
  } finally {
    release?.();
    if (remoteHelperLocks.get(key) === tail) {
      remoteHelperLocks.delete(key);
    }
  }
}

export interface RemoteAgentRunDelegationPort {
  readonly remote: RemoteThreadsPort;
  readonly journal: Pick<PeerThreadActionsJournal, "helpers" | "recordSent">;
  /** False when this parent thread was started by another computer below Full access (fenced). */
  readonly mayReachMembers: (parentThreadId: string) => boolean;
}

export type JournaledRemoteHelper = NonNullable<ThreadMemberActionSentPayload["helper"]>;

export interface RemoteHelperEntry {
  readonly runId: string;
  readonly memberId: HubMemberId;
  readonly projectId: ProjectId;
  readonly targetThreadId?: string;
  readonly role: AgentRunRole;
  readonly state: JournaledRemoteHelper["state"];
  readonly generation: number;
  readonly version: number;
  readonly providerInstanceId?: string;
  readonly modelId?: string;
  readonly reasoning?: string;
  readonly compareGroup?: string;
  readonly priorCompletedTurnId?: string;
  readonly completedTurnId?: string;
  readonly occurredAt: string;
}

export interface RemotePendingQuestionSummary {
  readonly requestId: string;
  readonly text?: string;
  readonly secret?: boolean;
}

export interface RemoteQuestionnaireOptionSummary {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly recommended?: boolean;
}

export interface RemoteQuestionnaireQuestionSummary {
  readonly id: string;
  readonly header?: string;
  readonly prompt?: string;
  readonly selection?: "single" | "multiple";
  readonly minSelections?: number;
  readonly maxSelections?: number;
  readonly allowCustom?: boolean;
  readonly options: ReadonlyArray<RemoteQuestionnaireOptionSummary>;
}

export interface RemotePendingQuestionDetail extends RemotePendingQuestionSummary {
  readonly options?: ReadonlyArray<string>;
  readonly questionnaire?: {
    readonly allowComment?: boolean;
    readonly questions: ReadonlyArray<RemoteQuestionnaireQuestionSummary>;
  };
}

function toRemoteHelperEntry(
  row: ThreadMemberActionSentPayload & { readonly version: number },
): RemoteHelperEntry | undefined {
  if (row.helper === undefined) return undefined;
  return {
    runId: row.helper.runId,
    memberId: row.memberId,
    projectId: row.projectId,
    ...(row.targetThreadId === undefined ? {} : { targetThreadId: String(row.targetThreadId) }),
    role: row.helper.role,
    state: row.helper.state,
    generation: row.helper.generation ?? 1,
    version: row.version,
    ...(row.helper.providerInstanceId === undefined
      ? {}
      : { providerInstanceId: row.helper.providerInstanceId }),
    ...(row.helper.modelId === undefined ? {} : { modelId: row.helper.modelId }),
    ...(row.helper.reasoning === undefined ? {} : { reasoning: row.helper.reasoning }),
    ...(row.helper.compareGroup === undefined ? {} : { compareGroup: row.helper.compareGroup }),
    ...(row.helper.priorCompletedTurnId === undefined
      ? {}
      : { priorCompletedTurnId: row.helper.priorCompletedTurnId }),
    ...(row.helper.completedTurnId === undefined
      ? {}
      : { completedTurnId: row.helper.completedTurnId }),
    occurredAt: row.occurredAt,
  };
}

function preservedHelperMetadata(
  helper: RemoteHelperEntry,
  overrides: {
    readonly state: JournaledRemoteHelper["state"];
    readonly generation?: number;
    readonly priorCompletedTurnId?: string | undefined;
    readonly completedTurnId?: string | undefined;
  },
): JournaledRemoteHelper {
  const priorCompletedTurnId =
    "priorCompletedTurnId" in overrides
      ? overrides.priorCompletedTurnId
      : helper.priorCompletedTurnId;
  const completedTurnId =
    "completedTurnId" in overrides ? overrides.completedTurnId : helper.completedTurnId;
  return {
    runId: helper.runId,
    role: helper.role,
    state: overrides.state,
    generation: overrides.generation ?? helper.generation,
    ...(helper.providerInstanceId === undefined
      ? {}
      : { providerInstanceId: helper.providerInstanceId }),
    ...(helper.modelId === undefined ? {} : { modelId: helper.modelId }),
    ...(helper.reasoning === undefined ? {} : { reasoning: helper.reasoning }),
    ...(helper.compareGroup === undefined ? {} : { compareGroup: helper.compareGroup }),
    ...(priorCompletedTurnId === undefined ? {} : { priorCompletedTurnId }),
    ...(completedTurnId === undefined ? {} : { completedTurnId }),
  };
}

export function findRemoteHelper(
  port: RemoteAgentRunDelegationPort | undefined,
  parentThreadId: string,
  runId: string,
): RemoteHelperEntry | undefined {
  if (port === undefined) return undefined;
  for (const row of port.journal.helpers(parentThreadId)) {
    if (row.helper?.runId === runId) return toRemoteHelperEntry(row);
  }
  return undefined;
}

export function listRemoteHelpers(
  port: RemoteAgentRunDelegationPort | undefined,
  parentThreadId: string,
  filterRunId?: string,
): ReadonlyArray<RemoteHelperEntry> {
  if (port === undefined) return [];
  return port.journal.helpers(parentThreadId).flatMap((row) => {
    const entry = toRemoteHelperEntry(row);
    if (entry === undefined) return [];
    if (filterRunId !== undefined && entry.runId !== filterRunId) return [];
    return [entry];
  });
}

function authorizeParentForRemoteHelper(options: AgentRunDelegationOptions):
  | {
      readonly ok: true;
      readonly parent: NonNullable<
        ReturnType<AgentRunDelegationOptions["admission"]["authorizeCreation"]>
      >;
      readonly ceiling: FolderThreadAccess;
    }
  | { readonly ok: false; readonly reason: string; readonly message: string } {
  let parent: ReturnType<AgentRunDelegationOptions["admission"]["authorizeCreation"]>;
  try {
    parent = options.admission.authorizeCreation({
      parentThreadId: decodeAgentRunParentThreadId(options.parentThreadId),
      windowId: options.windowId,
    });
  } catch {
    parent = undefined;
  }
  if (
    parent === undefined ||
    String(parent.workspaceParent.threadId) !== options.parentThreadId ||
    !parent.parentAuthority.subagents ||
    !parent.liveAuthority.subagents
  ) {
    return {
      ok: false,
      reason: "unauthorized",
      message: "This thread is not authorized to delegate or supervise helpers from this window.",
    };
  }
  return {
    ok: true,
    parent,
    ceiling:
      options.mode === THREAD_ROUTE.text
        ? "plan"
        : folderThreadAccessOfPosture(parent.liveAuthority.executionPolicy),
  };
}

function parentFolderThreadAccess(
  options: AgentRunDelegationOptions,
  requestedLevel?: AgentRunHelperLevel,
  operation?: "delegate",
):
  | { readonly ok: true; readonly level: FolderThreadAccess }
  | { readonly ok: false; readonly reason: string; readonly message: string } {
  const authorized = authorizeParentForRemoteHelper(options);
  if (!authorized.ok) return authorized;
  const refusal =
    authorized.parent.helperRunRefusal ??
    (operation === "delegate" ? authorized.parent.newDelegationRefusal : undefined);
  if (refusal !== undefined) {
    return {
      ok: false,
      reason: "helper-runs-refused",
      message: refusal,
    };
  }
  if (options.mode === THREAD_ROUTE.text) {
    if (requestedLevel !== undefined && requestedLevel !== "plan") {
      return {
        ok: false,
        reason: "level-exceeds-parent",
        message: "This thread can only start read-only research helpers.",
      };
    }
    return { ok: true, level: "plan" };
  }
  const requestedWork: FolderThreadAccess | undefined =
    requestedLevel === undefined
      ? undefined
      : requestedLevel === "approval-gated"
        ? "ask-first"
        : requestedLevel;
  if (requestedWork !== undefined) {
    if (!folderThreadAccessWithin(requestedWork, authorized.ceiling)) {
      return {
        ok: false,
        reason: "level-exceeds-parent",
        message: `Helper level "${requestedLevel}" exceeds this thread's live level "${authorized.parent.liveAuthority.executionPolicy}".`,
      };
    }
    return { ok: true, level: requestedWork };
  }
  return { ok: true, level: authorized.ceiling };
}

export async function listLinkedCapabilityMembers(
  port: RemoteAgentRunDelegationPort | undefined,
  parentThreadId: string,
): Promise<
  ReadonlyArray<{
    readonly memberId: string;
    readonly name: string;
    readonly reachable: boolean;
    readonly ceiling?: FolderThreadAccess;
    readonly projects?: ReadonlyArray<{
      readonly projectId: string;
      readonly name: string;
      readonly mode: FolderBoundRoute;
    }>;
  }>
> {
  if (port === undefined || !port.mayReachMembers(parentThreadId)) return [];
  const members = port.remote.members();
  return await Promise.all(
    members.map(async (member) => {
      const grant = await port.remote.grant(member.memberId);
      if (grant.status === "refused") {
        return {
          memberId: String(member.memberId),
          name: member.name,
          reachable: grant.kind !== "unreachable",
        };
      }
      const projects = grant.response.workerProjects?.projects.map((project) => ({
        projectId: String(project.projectId),
        name: project.name,
        mode: project.mode,
      }));
      return {
        memberId: String(member.memberId),
        name: member.name,
        reachable: true,
        ...(grant.response.threadActions?.level === undefined
          ? {}
          : { ceiling: grant.response.threadActions.level }),
        ...(projects === undefined || projects.length === 0 ? {} : { projects }),
      };
    }),
  );
}

export async function remoteDelegationCapabilities(input: {
  readonly port: RemoteAgentRunDelegationPort | undefined;
  readonly options: AgentRunDelegationOptions;
  readonly member: string;
  readonly projectId?: string;
  readonly search?: string;
  readonly signal?: AbortSignal;
}): Promise<
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly message: string }
> {
  const { port, options } = input;
  if (port === undefined || !port.mayReachMembers(options.parentThreadId)) {
    return { ok: false, message: "This thread cannot inspect capabilities on another computer." };
  }
  let memberId: HubMemberId;
  try {
    memberId = decodeHubMemberId(input.member);
  } catch {
    return { ok: false, message: "Invalid linked computer member id." };
  }
  let projectId: ProjectId | undefined;
  if (input.projectId !== undefined) {
    try {
      projectId = decodeProjectId(input.projectId);
    } catch {
      return { ok: false, message: "Invalid projectId for that computer." };
    }
  }
  const authorized = authorizeParentForRemoteHelper(options);
  if (!authorized.ok) {
    return { ok: false, message: authorized.message };
  }
  const callerLevel = authorized.ceiling;
  const refused =
    (authorized.parent.helperRunRefusal ?? authorized.parent.newDelegationRefusal) !== undefined;
  if (port.remote.capabilities === undefined) {
    return { ok: false, message: "That computer does not support capability inspection yet." };
  }
  const fetched = await port.remote.capabilities(
    memberId,
    {
      ...(projectId === undefined ? {} : { projectId }),
      ...(input.search === undefined ? {} : { search: input.search }),
      callerLevel,
    },
    input.signal === undefined ? undefined : { signal: input.signal },
  );
  if (fetched.status === "refused") {
    const message =
      fetched.kind === "unreachable"
        ? "That computer is unreachable right now."
        : fetched.kind === "unsupported"
          ? "That computer does not support capability inspection yet."
          : fetched.kind === "rate-limited"
            ? "Too many requests to that computer; wait a moment and try again."
            : fetched.kind === "unauthorized"
              ? "That computer's Direct Computer Link grant does not allow inspecting capabilities there."
              : "That computer could not report its capabilities.";
    return { ok: false, message };
  }
  const posture = options.admission.settings.current().creationPosture;
  const tainted = options.isTainted?.() === true && options.askMarkedDelegation === undefined;
  const paused = options.isPaused?.() === true;
  return {
    ok: true,
    value: {
      status: "ok",
      member: String(memberId),
      platform: fetched.response.platform,
      load: fetched.response.load,
      ...(fetched.response.ceiling === undefined ? {} : { ceiling: fetched.response.ceiling }),
      posture,
      delegationBlocked:
        posture !== "automatic" ||
        tainted ||
        paused ||
        refused ||
        fetched.response.ceiling === undefined,
      ...(refused
        ? { reason: "helper-runs-refused" }
        : paused
          ? { reason: "session-paused" }
          : tainted
            ? { reason: "delegate-tainted" }
            : posture !== "automatic"
              ? { reason: "creation-posture-off" }
              : {}),
      roles: [...allowedAgentRunRolesForMode(options.mode)],
      projects: fetched.response.projects,
      targets: fetched.response.targets,
      unavailableTargets: fetched.response.unavailableTargets,
    },
  };
}

function boundedHelperTitle(task: string): string {
  const line = (task.split(/\r?\n/u)[0] ?? task).replace(/\s+/gu, " ").trim();
  if (line.length === 0) return "Delegated helper";
  return line.length <= 72 ? line : `${line.slice(0, 71)}…`;
}

export async function startRemoteAgentRunDelegation(input: {
  readonly port: RemoteAgentRunDelegationPort | undefined;
  readonly options: AgentRunDelegationOptions;
  readonly member: string;
  readonly projectId?: string;
  readonly task: string;
  readonly role?: AgentRunRole;
  readonly providerInstanceId?: string;
  readonly modelId?: string;
  readonly reasoning?: string;
  readonly optionsRecord?: Readonly<Record<string, string | boolean>>;
  readonly level?: AgentRunHelperLevel;
  readonly isolation?: "worktree" | "shared";
  readonly compareGroup?: string;
  readonly after?: ReadonlyArray<string>;
  readonly signal?: AbortSignal;
}): Promise<
  | { readonly ok: true; readonly result: Record<string, unknown> }
  | {
      readonly ok: false;
      readonly error?: "delegate-tainted" | "delegate-target-unavailable" | "invalid-agents-input";
      readonly result?: Record<string, unknown>;
      readonly message: string;
    }
> {
  const { port, options } = input;
  if (port === undefined || !port.mayReachMembers(options.parentThreadId)) {
    return {
      ok: false,
      error: "delegate-target-unavailable",
      message: "This thread cannot start helpers on another computer.",
    };
  }
  if ((input.providerInstanceId === undefined) !== (input.modelId === undefined)) {
    return {
      ok: false,
      error: "invalid-agents-input",
      message:
        "Pass providerInstanceId and modelId together, or omit both to use that computer's default model.",
    };
  }
  if (input.after !== undefined && input.after.length > 0) {
    return {
      ok: false,
      error: "invalid-agents-input",
      message: "Wait for 'after' runs to finish before delegating across computers.",
    };
  }
  let memberId: HubMemberId;
  try {
    memberId = decodeHubMemberId(input.member);
  } catch {
    return {
      ok: false,
      error: "delegate-target-unavailable",
      message: "Invalid linked computer member id.",
    };
  }
  let callerThreadId: ReturnType<typeof decodeSiblingThreadId>;
  try {
    callerThreadId = decodeSiblingThreadId(options.parentThreadId);
  } catch {
    return {
      ok: false,
      error: "delegate-target-unavailable",
      message: "Only a persisted thread with a UUID can delegate across computers.",
    };
  }
  const posture = options.admission.settings.current().creationPosture;
  if (posture !== "automatic") {
    return {
      ok: false,
      result: {
        status: "refused",
        reason: "creation-posture-off",
        message: "Subagents are turned off in Settings → Orchestration → Agents.",
      },
      message: "Subagents are turned off in Settings → Orchestration → Agents.",
    };
  }
  if (options.isPaused?.() === true) {
    return {
      ok: false,
      result: {
        status: "refused",
        reason: "session-paused",
        message: "This thread is paused and cannot start helpers.",
      },
      message: "This thread is paused and cannot start helpers.",
    };
  }
  const levelDecision = parentFolderThreadAccess(options, input.level, "delegate");
  if (!levelDecision.ok) {
    return {
      ok: false,
      result: {
        status: "refused",
        reason: levelDecision.reason,
        message: levelDecision.message,
      },
      message: levelDecision.message,
    };
  }
  const callerLevel = levelDecision.level;
  if (options.isTainted?.() === true) {
    const allowed =
      options.askMarkedDelegation !== undefined &&
      (await options.askMarkedDelegation(input.signal));
    if (!allowed) {
      return {
        ok: false,
        error: "delegate-tainted",
        message:
          "This thread has read outside content, so it cannot start helpers without the person's approval.",
      };
    }
  }
  const allowedRoles = allowedAgentRunRolesForMode(options.mode);
  const role: AgentRunRole = input.role ?? allowedRoles[0] ?? "research";
  if (!allowedRoles.includes(role)) {
    return {
      ok: false,
      error: "invalid-agents-input",
      message: `Role "${role}" is not available in ${options.mode} mode.`,
    };
  }

  let projectId: ProjectId | undefined;
  let targetMode: FolderBoundRoute | undefined;
  const caps =
    port.remote.capabilities === undefined
      ? { status: "refused" as const, kind: "unsupported" as const }
      : await port.remote.capabilities(
          memberId,
          { callerLevel },
          input.signal === undefined ? undefined : { signal: input.signal },
        );
  const offeredProjects = caps.status === "capabilities" ? caps.response.projects : [];
  if (input.projectId !== undefined) {
    try {
      projectId = decodeProjectId(input.projectId);
    } catch {
      return {
        ok: false,
        error: "invalid-agents-input",
        message: "Invalid projectId for that computer.",
      };
    }
    targetMode = offeredProjects.find((entry) => entry.projectId === projectId)?.mode;
  } else {
    if (caps.status === "refused") {
      return {
        ok: false,
        error: "delegate-target-unavailable",
        message:
          caps.kind === "unreachable"
            ? "That computer is unreachable right now."
            : "That computer refused Project discovery under its Direct Computer Link grant.",
      };
    }
    const modeFilter: ThreadRoute = options.mode;
    const modeMatches =
      modeFilter === THREAD_ROUTE.checkout || modeFilter === THREAD_ROUTE.folder
        ? offeredProjects.filter((entry) => entry.mode === modeFilter)
        : offeredProjects;
    const candidates = modeMatches.length > 0 ? modeMatches : offeredProjects;
    if (candidates.length === 0) {
      return {
        ok: false,
        error: "delegate-target-unavailable",
        message: "That computer exposes no eligible Projects under its Direct Computer Link grant.",
      };
    }
    if (candidates.length > 1) {
      return {
        ok: false,
        error: "invalid-agents-input",
        message: "That computer exposes multiple Projects; pass projectId from capabilities.",
      };
    }
    projectId = candidates[0]?.projectId;
    targetMode = candidates[0]?.mode;
  }
  if (projectId === undefined) {
    return {
      ok: false,
      error: "delegate-target-unavailable",
      message: "No Project could be selected on that computer.",
    };
  }

  const runId = options.uuid();
  const helperMetadata = {
    runId,
    role,
    generation: 1,
    ...(input.providerInstanceId === undefined
      ? {}
      : { providerInstanceId: input.providerInstanceId }),
    ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
    ...(input.reasoning === undefined ? {} : { reasoning: input.reasoning }),
    ...(input.compareGroup === undefined ? {} : { compareGroup: input.compareGroup }),
  };
  port.journal.recordSent(options.parentThreadId, {
    memberId,
    projectId,
    action: "launch",
    outcome: "pending",
    helper: { ...helperMetadata, state: "unconfirmed" },
  });

  const isolation = input.isolation ?? "worktree";
  const effectiveLevel: FolderThreadAccess =
    role === "research" || role === "review" ? "plan" : callerLevel;
  const sent = await port.remote.act(
    memberId,
    {
      operation: "launch",
      projectId,
      callerThreadId,
      callerLevel: effectiveLevel,
      fields: {
        title: boundedHelperTitle(input.task),
        message: input.task,
        ...(effectiveLevel === "plan" ? {} : { level: effectiveLevel }),
        ...(input.providerInstanceId === undefined
          ? {}
          : { providerInstanceId: input.providerInstanceId }),
        ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
        ...(input.reasoning === undefined ? {} : { reasoning: input.reasoning }),
        ...(input.optionsRecord === undefined ? {} : { options: input.optionsRecord }),
        ...(targetMode === THREAD_ROUTE.folder
          ? {}
          : {
              workspaceStrategy: isolation === "shared" ? { type: "root" } : { type: "worktree" },
            }),
      },
    },
    input.signal === undefined ? undefined : { signal: input.signal },
  );
  if (sent.status === "refused" || sent.response.isError) {
    const ambiguous =
      sent.status === "refused" &&
      (sent.kind === "no-answer" || sent.kind === "unreachable" || sent.kind === "unavailable");
    if (!ambiguous) {
      port.journal.recordSent(options.parentThreadId, {
        memberId,
        projectId,
        action: "launch",
        outcome: "refused",
        helper: { ...helperMetadata, state: "failed" },
      });
    }
    const remoteMsg =
      sent.status === "acted" &&
      typeof sent.response.result === "object" &&
      sent.response.result !== null &&
      "message" in sent.response.result &&
      typeof sent.response.result.message === "string"
        ? sent.response.result.message
        : undefined;
    return {
      ok: false,
      error: "delegate-target-unavailable",
      message:
        remoteMsg ??
        (ambiguous
          ? "That computer did not answer in time; inspect its threads before retrying."
          : "That computer refused the helper launch. Check capabilities, Project policy, and its Direct Computer Link grant."),
    };
  }

  const launched =
    typeof sent.response.result === "object" &&
    sent.response.result !== null &&
    "threads" in sent.response.result &&
    Array.isArray(sent.response.result.threads) &&
    sent.response.result.threads.length === 1
      ? (sent.response.result.threads[0] as unknown)
      : undefined;
  if (
    typeof launched !== "object" ||
    launched === null ||
    !("reference" in launched) ||
    typeof launched.reference !== "string" ||
    !("status" in launched) ||
    (launched.status !== "started" && launched.status !== "created")
  ) {
    return {
      ok: false,
      error: "delegate-target-unavailable",
      message: "That computer returned an unrecognized launch receipt.",
    };
  }
  const parsed = parseRemoteSiblingThreadReference(launched.reference);
  if (parsed === undefined || parsed.memberId !== memberId || parsed.projectId !== projectId) {
    return {
      ok: false,
      error: "delegate-target-unavailable",
      message: "That computer returned a mismatched thread reference.",
    };
  }
  if (launched.status !== "started") {
    port.journal.recordSent(options.parentThreadId, {
      memberId,
      projectId,
      targetThreadId: parsed.threadId,
      action: "launch",
      outcome: "failed",
      helper: { ...helperMetadata, state: "failed" },
    });
    return {
      ok: false,
      error: "delegate-target-unavailable",
      message:
        "The remote thread was created, but its turn did not start under that computer's grant.",
    };
  }

  port.journal.recordSent(options.parentThreadId, {
    memberId,
    projectId,
    targetThreadId: parsed.threadId,
    action: "launch",
    outcome: "done",
    helper: { ...helperMetadata, state: "working" },
  });

  return {
    ok: true,
    result: {
      status: "accepted",
      runId,
      lifecycleStatus: "running",
      member: String(memberId),
      projectId: String(projectId),
      reference: launched.reference,
      target: {
        ...(input.providerInstanceId === undefined
          ? {}
          : { providerInstanceId: input.providerInstanceId }),
        ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
        ...(input.reasoning === undefined ? {} : { reasoning: input.reasoning }),
        ...(input.optionsRecord === undefined ? {} : { options: input.optionsRecord }),
      },
    },
  };
}

async function readRemotePendingQuestions(
  port: RemoteAgentRunDelegationPort,
  parentThreadId: string,
  helper: RemoteHelperEntry,
  signal?: AbortSignal,
): Promise<ReadonlyArray<RemotePendingQuestionSummary>> {
  if (helper.targetThreadId === undefined) return [];
  let callerThreadId: ReturnType<typeof decodeSiblingThreadId>;
  let targetThreadId: ReturnType<typeof decodeSiblingThreadId>;
  try {
    callerThreadId = decodeSiblingThreadId(parentThreadId);
    targetThreadId = decodeSiblingThreadId(helper.targetThreadId);
  } catch {
    return [];
  }
  const res = await port.remote.act(
    helper.memberId,
    {
      operation: "pending-requests",
      projectId: helper.projectId,
      threadId: targetThreadId,
      callerThreadId,
      callerLevel: "plan",
      fields: { action: "list" },
    },
    signal === undefined ? undefined : { signal },
  );
  if (res.status !== "acted" || res.response.isError) return [];
  const raw = res.response.result;
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("requests" in raw) ||
    !Array.isArray(raw.requests)
  ) {
    return [];
  }
  return raw.requests.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return [];
    const rec = item as Record<string, unknown>;
    if (typeof rec.requestId !== "string") return [];
    return [
      {
        requestId: rec.requestId,
        ...(typeof rec.text === "string" ? { text: rec.text } : {}),
        ...(rec.secret === true ? { secret: true } : {}),
      },
    ];
  });
}

async function readRemotePendingQuestionDetail(
  port: RemoteAgentRunDelegationPort,
  parentThreadId: string,
  helper: RemoteHelperEntry,
  summary: RemotePendingQuestionSummary,
  signal?: AbortSignal,
): Promise<RemotePendingQuestionDetail> {
  if (helper.targetThreadId === undefined) return summary;
  let callerThreadId: ReturnType<typeof decodeSiblingThreadId>;
  let targetThreadId: ReturnType<typeof decodeSiblingThreadId>;
  try {
    callerThreadId = decodeSiblingThreadId(parentThreadId);
    targetThreadId = decodeSiblingThreadId(helper.targetThreadId);
  } catch {
    return summary;
  }
  const res = await port.remote.act(
    helper.memberId,
    {
      operation: "pending-requests",
      projectId: helper.projectId,
      threadId: targetThreadId,
      callerThreadId,
      callerLevel: "plan",
      fields: { action: "read", requestId: summary.requestId },
    },
    signal === undefined ? undefined : { signal },
  );
  if (res.status !== "acted" || res.response.isError) return summary;
  const raw = res.response.result;
  if (typeof raw !== "object" || raw === null || !("request" in raw)) return summary;
  const req = raw.request;
  if (typeof req !== "object" || req === null) return summary;
  const rec = req as Record<string, unknown>;
  const options = Array.isArray(rec.options)
    ? rec.options.filter((entry): entry is string => typeof entry === "string")
    : undefined;
  let questionnaire: RemotePendingQuestionDetail["questionnaire"];
  if (
    typeof rec.questionnaire === "object" &&
    rec.questionnaire !== null &&
    Array.isArray((rec.questionnaire as Record<string, unknown>).questions)
  ) {
    const qRec = rec.questionnaire as Record<string, unknown>;
    const questions = (qRec.questions as ReadonlyArray<unknown>).flatMap(
      (qItem): ReadonlyArray<RemoteQuestionnaireQuestionSummary> => {
        if (typeof qItem !== "object" || qItem === null) return [];
        const q = qItem as Record<string, unknown>;
        if (typeof q.id !== "string") return [];
        const qOptions = Array.isArray(q.options)
          ? (q.options as ReadonlyArray<unknown>).flatMap(
              (oItem): ReadonlyArray<RemoteQuestionnaireOptionSummary> => {
                if (typeof oItem !== "object" || oItem === null) return [];
                const o = oItem as Record<string, unknown>;
                if (typeof o.id !== "string" || typeof o.label !== "string") return [];
                return [
                  {
                    id: o.id,
                    label: o.label,
                    ...(typeof o.description === "string" ? { description: o.description } : {}),
                    ...(typeof o.recommended === "boolean" ? { recommended: o.recommended } : {}),
                  },
                ];
              },
            )
          : [];
        const allowCustom =
          typeof q.allowCustom === "boolean"
            ? q.allowCustom
            : typeof q.allowCustomAnswer === "boolean"
              ? q.allowCustomAnswer
              : undefined;
        return [
          {
            id: q.id,
            ...(typeof q.header === "string" ? { header: q.header } : {}),
            ...(typeof q.prompt === "string" ? { prompt: q.prompt } : {}),
            ...(q.selection === "single" || q.selection === "multiple"
              ? { selection: q.selection }
              : {}),
            ...(typeof q.minSelections === "number" &&
            Number.isInteger(q.minSelections) &&
            q.minSelections >= 0
              ? { minSelections: q.minSelections }
              : {}),
            ...(typeof q.maxSelections === "number" &&
            Number.isInteger(q.maxSelections) &&
            q.maxSelections >= 0
              ? { maxSelections: q.maxSelections }
              : {}),
            ...(allowCustom === undefined ? {} : { allowCustom }),
            options: qOptions,
          },
        ];
      },
    );
    if (questions.length > 0) {
      questionnaire = {
        ...(typeof qRec.allowComment === "boolean" ? { allowComment: qRec.allowComment } : {}),
        questions,
      };
    }
  }
  const resolvedText = typeof rec.text === "string" ? rec.text : summary.text;
  const isSecret = rec.secret === true || summary.secret === true;
  return {
    requestId: summary.requestId,
    ...(resolvedText === undefined ? {} : { text: resolvedText }),
    ...(isSecret ? { secret: true } : {}),
    ...(options !== undefined && options.length > 0 ? { options } : {}),
    ...(questionnaire === undefined ? {} : { questionnaire }),
  };
}

function formatRemoteQuestionBody(detail: RemotePendingQuestionDetail): string | undefined {
  const lines: Array<string> = [];
  if (detail.text !== undefined && detail.text.trim().length > 0) {
    lines.push(detail.text);
  }
  if (detail.options !== undefined && detail.options.length > 0) {
    lines.push(`Options: ${detail.options.join(" | ")}`);
  }
  if (detail.questionnaire !== undefined) {
    for (const q of detail.questionnaire.questions) {
      const meta = [
        `questionId=${q.id}`,
        ...(q.selection === undefined ? [] : [`selection=${q.selection}`]),
        ...(q.minSelections === undefined ? [] : [`minSelections=${String(q.minSelections)}`]),
        ...(q.maxSelections === undefined ? [] : [`maxSelections=${String(q.maxSelections)}`]),
        ...(q.allowCustom === undefined ? [] : [`allowCustom=${String(q.allowCustom)}`]),
      ].join(", ");
      const heading = [q.header, q.prompt].filter((part) => part !== undefined).join(": ");
      lines.push(`[${meta}]${heading.length > 0 ? ` ${heading}` : ""}`);
      for (const opt of q.options) {
        lines.push(
          `  - ${opt.id}: ${opt.label}${opt.recommended === true ? " [recommended]" : ""}${opt.description === undefined ? "" : ` (${opt.description})`}`,
        );
      }
    }
  }
  return lines.length === 0 ? undefined : lines.join("\n");
}

export async function refreshRemoteHelperState(
  port: RemoteAgentRunDelegationPort,
  parentThreadId: string,
  helper: RemoteHelperEntry,
  signal?: AbortSignal,
  onRateLimited?: (memberId: HubMemberId) => void,
): Promise<RemoteHelperEntry> {
  return await withRemoteHelperLock(parentThreadId, helper.runId, async () => {
    const current = findRemoteHelper(port, parentThreadId, helper.runId) ?? helper;
    if (
      current.targetThreadId === undefined ||
      (current.state !== "working" && current.state !== "waiting-for-person")
    ) {
      return current;
    }
    let targetThreadId: ReturnType<typeof decodeSiblingThreadId>;
    try {
      targetThreadId = decodeSiblingThreadId(current.targetThreadId);
    } catch {
      return current;
    }
    const stateRes = await port.remote.state(
      current.memberId,
      current.projectId,
      targetThreadId,
      signal === undefined ? undefined : { signal },
    );
    if (stateRes.status === "refused") {
      if (stateRes.kind === "rate-limited") {
        onRateLimited?.(current.memberId);
        return current;
      }
      if (stateRes.kind === "unauthorized" || stateRes.kind === "unsupported") {
        port.journal.recordSent(parentThreadId, {
          memberId: current.memberId,
          projectId: current.projectId,
          targetThreadId,
          action: "helper-state",
          outcome: "refused",
          helper: preservedHelperMetadata(current, { state: "failed", completedTurnId: undefined }),
        });
        return (
          findRemoteHelper(port, parentThreadId, current.runId) ?? { ...current, state: "failed" }
        );
      }
      return current;
    }
    const observedTurnId = stateRes.response.lastCompletedTurnId;
    const hasNewCompletedTurn =
      observedTurnId !== undefined && observedTurnId !== current.priorCompletedTurnId;
    const completedForGeneration =
      hasNewCompletedTurn ||
      (stateRes.response.state === "done" && current.priorCompletedTurnId === undefined);
    const nextState: JournaledRemoteHelper["state"] =
      stateRes.response.state === "working"
        ? "working"
        : stateRes.response.state === "waiting"
          ? "waiting-for-person"
          : completedForGeneration
            ? "completed"
            : "failed";
    const nextCompletedTurnId = nextState === "completed" ? observedTurnId : undefined;
    if (nextState === current.state && nextCompletedTurnId === current.completedTurnId) {
      return current;
    }
    port.journal.recordSent(parentThreadId, {
      memberId: current.memberId,
      projectId: current.projectId,
      targetThreadId,
      action: "helper-state",
      outcome: nextState === "failed" ? "failed" : "done",
      helper: preservedHelperMetadata(current, {
        state: nextState,
        completedTurnId: nextCompletedTurnId,
      }),
    });
    return (
      findRemoteHelper(port, parentThreadId, current.runId) ?? {
        ...current,
        state: nextState,
        ...(nextCompletedTurnId === undefined ? {} : { completedTurnId: nextCompletedTurnId }),
      }
    );
  });
}

export function remoteLifecycleStatusOf(
  state: JournaledRemoteHelper["state"],
): "running" | "waiting" | "completed" | "cancelled" | "failed" {
  switch (state) {
    case "working":
      return "running";
    case "waiting-for-person":
      return "waiting";
    case "completed":
      return "completed";
    case "cancelled":
      return "cancelled";
    case "unconfirmed":
    case "failed":
      return "failed";
  }
}

export async function remoteWaitingWords(input: {
  readonly port: RemoteAgentRunDelegationPort;
  readonly parentThreadId: string;
  readonly helper: RemoteHelperEntry;
  readonly leftOutMessage: string;
  readonly signal?: AbortSignal;
}): Promise<{
  readonly full: Readonly<Record<string, unknown>>;
  readonly bare: Readonly<Record<string, unknown>>;
}> {
  const questions = await readRemotePendingQuestions(
    input.port,
    input.parentThreadId,
    input.helper,
    input.signal,
  );
  const first = questions[0];
  if (first === undefined) {
    const approval = { kind: "approval" as const };
    return { full: approval, bare: approval };
  }
  const detail = await readRemotePendingQuestionDetail(
    input.port,
    input.parentThreadId,
    input.helper,
    first,
    input.signal,
  );
  const formattedBody = detail.secret === true ? undefined : formatRemoteQuestionBody(detail);
  if (detail.secret === true || formattedBody === undefined) {
    const noWords = {
      kind: "question" as const,
      requestId: detail.requestId,
      ...(detail.secret === true ? { secret: true } : {}),
    };
    return { full: noWords, bare: noWords };
  }
  const candidate = {
    kind: "question" as const,
    requestId: detail.requestId,
    prompt: frameExternalContentForModel({
      origin: "external-content",
      sourceLabel: REMOTE_SOURCE_LABEL,
      body: formattedBody,
      section: "tool-results",
    }).text,
    ...(detail.questionnaire === undefined
      ? {}
      : {
          questionnaire: {
            ...(detail.questionnaire.allowComment === undefined
              ? {}
              : { allowComment: detail.questionnaire.allowComment }),
            questions: detail.questionnaire.questions.map((question) => ({
              id: question.id,
              ...(question.selection === undefined ? {} : { selection: question.selection }),
              ...(question.minSelections === undefined
                ? {}
                : { minSelections: question.minSelections }),
              ...(question.maxSelections === undefined
                ? {}
                : { maxSelections: question.maxSelections }),
              ...(question.allowCustom === undefined ? {} : { allowCustom: question.allowCustom }),
              optionIds: question.options.map((option) => option.id),
            })),
          },
        }),
  };
  if (Buffer.byteLength(JSON.stringify(candidate), "utf8") > HELPER_QUESTION_WORDS_BYTES) {
    const withheld = {
      kind: "question" as const,
      requestId: first.requestId,
      wordsWithheld: true,
      message: QUESTION_WORDS_WITHHELD_MESSAGE,
    };
    return { full: withheld, bare: withheld };
  }
  return {
    full: candidate,
    bare: {
      kind: "question" as const,
      requestId: first.requestId,
      wordsWithheld: true,
      message: input.leftOutMessage,
    },
  };
}

export async function remoteWaitingOnValue(input: {
  readonly port: RemoteAgentRunDelegationPort;
  readonly parentThreadId: string;
  readonly helper: RemoteHelperEntry;
  readonly recordExternalContent: () => boolean;
  readonly roomBytes?: number;
  readonly leftOutMessage?: string;
  readonly signal?: AbortSignal;
}): Promise<Readonly<Record<string, unknown>>> {
  const words = await remoteWaitingWords({
    port: input.port,
    parentThreadId: input.parentThreadId,
    helper: input.helper,
    leftOutMessage: input.leftOutMessage ?? QUESTION_WORDS_WITHHELD_MESSAGE,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (!("prompt" in words.full)) return words.full;
  const maxBytes = Math.min(
    HELPER_QUESTION_WORDS_BYTES,
    input.roomBytes ?? HELPER_QUESTION_WORDS_BYTES,
  );
  if (Buffer.byteLength(JSON.stringify(words.full), "utf8") > maxBytes) {
    return words.bare;
  }
  if (!input.recordExternalContent()) {
    return { kind: "question", requestId: words.full["requestId"] };
  }
  return words.full;
}

function frameRemoteReply(body: string): string {
  return frameExternalContentForModel({
    origin: "external-content",
    sourceLabel: REMOTE_SOURCE_LABEL,
    body,
    section: "tool-results",
  }).text;
}

function fitRemoteReplyToBudget(
  replyText: string,
  roomBytes: number,
): { readonly framed: string; readonly clipped: boolean } | undefined {
  const fullFramed = frameRemoteReply(replyText);
  if (Buffer.byteLength(JSON.stringify(fullFramed), "utf8") <= roomBytes) {
    return { framed: fullFramed, clipped: false };
  }
  const emptyFramed = frameRemoteReply("");
  if (Buffer.byteLength(JSON.stringify(emptyFramed), "utf8") > roomBytes) {
    return undefined;
  }
  const codePoints = Array.from(replyText);
  let low = 0;
  let high = codePoints.length;
  while (low < high) {
    const mid = Math.floor((low + high + 1) / 2);
    const candidateFramed = frameRemoteReply(codePoints.slice(0, mid).join(""));
    if (Buffer.byteLength(JSON.stringify(candidateFramed), "utf8") <= roomBytes) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return { framed: frameRemoteReply(codePoints.slice(0, low).join("")), clipped: true };
}

export async function collectRemoteHelperResult(input: {
  readonly port: RemoteAgentRunDelegationPort;
  readonly parentThreadId: string;
  readonly helper: RemoteHelperEntry;
  readonly recordExternalContent: () => boolean;
  readonly waitingMessage: string;
  readonly leftOutMessage?: string;
  readonly roomBytes?: number;
  readonly clipToRoomBytes?: boolean;
  readonly signal?: AbortSignal;
}): Promise<
  | { readonly ok: true; readonly result: Record<string, unknown> }
  | {
      readonly ok: false;
      readonly reason: "result-unavailable" | "result-delivery-unavailable" | "result-too-large";
      readonly message: string;
    }
> {
  const { helper } = input;
  const reference =
    helper.targetThreadId === undefined
      ? undefined
      : remoteSiblingThreadReference({
          threadId: decodeSiblingThreadId(helper.targetThreadId),
          projectId: helper.projectId,
          memberId: helper.memberId,
        });
  if (helper.state === "waiting-for-person") {
    const waitingOn = await remoteWaitingOnValue(input);
    return {
      ok: true,
      result: {
        status: "waiting-on-person",
        lifecycleStatus: "waiting",
        runId: helper.runId,
        version: helper.version,
        member: String(helper.memberId),
        ...(reference === undefined ? {} : { reference }),
        waitingOn,
        message: input.waitingMessage,
      },
    };
  }
  if (helper.state === "cancelled" || helper.state === "failed" || helper.state === "unconfirmed") {
    return {
      ok: true,
      result: {
        status: helper.state === "cancelled" ? "cancelled" : "failed",
        runId: helper.runId,
        version: helper.version,
        generation: helper.generation,
        member: String(helper.memberId),
        ...(reference === undefined ? {} : { reference }),
      },
    };
  }
  if (helper.targetThreadId === undefined) {
    return {
      ok: false,
      reason: "result-unavailable",
      message: "The remote helper's thread reference is unavailable.",
    };
  }
  const targetThreadId = decodeSiblingThreadId(helper.targetThreadId);
  const readRes = await input.port.remote.read(helper.memberId, helper.projectId, targetThreadId, {
    includeDoneForHelper: true,
    ...(helper.completedTurnId === undefined
      ? {}
      : { expectedCompletedTurnId: helper.completedTurnId }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (readRes.status === "refused") {
    return {
      ok: false,
      reason: "result-unavailable",
      message: "The remote computer could not return the helper's transcript.",
    };
  }
  const turnMoved =
    readRes.response.latestReplyTurnMismatch === true ||
    readRes.response.state === "working" ||
    (readRes.response.latestReplyTurnId !== undefined &&
      readRes.response.latestReplyTurnId !== helper.completedTurnId);
  if (turnMoved) {
    return {
      ok: false,
      reason: "result-unavailable",
      message:
        "Another turn ran on the remote helper thread after this generation completed; read the remote thread directly.",
    };
  }
  if (readRes.response.latestReplyTurnId === undefined && helper.completedTurnId !== undefined) {
    const liveState = await input.port.remote.state(
      helper.memberId,
      helper.projectId,
      targetThreadId,
      input.signal === undefined ? undefined : { signal: input.signal },
    );
    if (
      liveState.status === "refused" ||
      liveState.response.state === "working" ||
      liveState.response.lastCompletedTurnId !== helper.completedTurnId
    ) {
      return {
        ok: false,
        reason: "result-unavailable",
        message:
          "Another turn ran on the remote helper thread after this generation completed; read the remote thread directly.",
      };
    }
  }
  const assistantEntries = readRes.response.transcript.filter(
    (entry) => entry.role === "assistant" && entry.text.trim().length > 0,
  );
  const hasFullLatest = readRes.response.latestReply !== undefined;
  const replyText = readRes.response.latestReply ?? assistantEntries.at(-1)?.text ?? "";
  const baseTruncated = hasFullLatest
    ? readRes.response.latestReplyTruncated === true
    : replyText.endsWith("…") || replyText.length >= 4_000;
  let framed = frameRemoteReply(replyText);
  let truncated = baseTruncated;
  if (
    input.roomBytes !== undefined &&
    Buffer.byteLength(JSON.stringify(framed), "utf8") > input.roomBytes
  ) {
    if (input.clipToRoomBytes === true) {
      const fitted = fitRemoteReplyToBudget(replyText, input.roomBytes);
      if (fitted === undefined) {
        return {
          ok: false,
          reason: "result-too-large",
          message:
            "This remote helper's reply exceeds the remaining response budget; wait on it alone.",
        };
      }
      framed = fitted.framed;
      truncated = baseTruncated || fitted.clipped;
    } else {
      return {
        ok: false,
        reason: "result-too-large",
        message:
          "This remote helper's reply exceeds the remaining response budget; wait on it alone.",
      };
    }
  }
  if (!input.recordExternalContent()) {
    return {
      ok: false,
      reason: "result-delivery-unavailable",
      message:
        "The host could not record outside-content provenance before returning the remote helper's reply.",
    };
  }
  return {
    ok: true,
    result: {
      status: "completed",
      runId: helper.runId,
      version: helper.version,
      generation: helper.generation,
      member: String(helper.memberId),
      ...(reference === undefined ? {} : { reference }),
      text: framed,
      truncated,
    },
  };
}

export async function steerRemoteHelper(input: {
  readonly port: RemoteAgentRunDelegationPort;
  readonly options: AgentRunDelegationOptions;
  readonly helper: RemoteHelperEntry;
  readonly message: string;
  readonly signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  if (input.message.length > MAX_LEAD_STEER_MESSAGE_LENGTH) {
    return {
      status: "refused",
      reason: "steer-message-too-long",
      runId: input.helper.runId,
      message: `Steer messages must be at most ${String(MAX_LEAD_STEER_MESSAGE_LENGTH)} characters.`,
    };
  }
  const levelDecision = parentFolderThreadAccess(input.options);
  if (!levelDecision.ok) {
    return {
      status: "refused",
      reason: levelDecision.reason,
      runId: input.helper.runId,
      message: levelDecision.message,
    };
  }
  return await withRemoteHelperLock(input.options.parentThreadId, input.helper.runId, async () => {
    const current =
      findRemoteHelper(input.port, input.options.parentThreadId, input.helper.runId) ??
      input.helper;
    if (current.targetThreadId === undefined) {
      return {
        status: "refused",
        reason: "run-not-active",
        runId: current.runId,
        message: "This remote helper never confirmed its remote thread.",
      };
    }
    if (current.state === "completed") {
      return {
        status: "refused",
        reason: "unsupported-transition",
        runId: current.runId,
        message: "This child has already completed; use follow-up to continue it.",
      };
    }
    if (
      current.state === "cancelled" ||
      current.state === "failed" ||
      current.state === "unconfirmed"
    ) {
      return {
        status: "refused",
        reason: "unsupported-transition",
        runId: current.runId,
        message: `Cannot steer a child while its status is ${remoteLifecycleStatusOf(current.state)}.`,
      };
    }
    const targetThreadId = decodeSiblingThreadId(current.targetThreadId);
    const liveState = await input.port.remote.state(
      current.memberId,
      current.projectId,
      targetThreadId,
      input.signal === undefined ? undefined : { signal: input.signal },
    );
    if (liveState.status === "refused") {
      if (liveState.kind === "unauthorized" || liveState.kind === "unsupported") {
        input.port.journal.recordSent(input.options.parentThreadId, {
          memberId: current.memberId,
          projectId: current.projectId,
          targetThreadId,
          action: "helper-state",
          outcome: "refused",
          helper: preservedHelperMetadata(current, {
            state: "failed",
            completedTurnId: undefined,
          }),
        });
        return {
          status: "refused",
          reason: "unsupported-transition",
          runId: current.runId,
          message: "Cannot steer a child while its status is failed.",
        };
      }
      return {
        status: "refused",
        reason: "remote-steer-refused",
        runId: current.runId,
        message: "The remote computer could not confirm that the helper is running.",
      };
    }
    const observedTurnId = liveState.response.lastCompletedTurnId;
    const hasNewCompletedTurn =
      observedTurnId !== undefined && observedTurnId !== current.priorCompletedTurnId;
    const completedForGeneration =
      hasNewCompletedTurn ||
      (liveState.response.state === "done" && current.priorCompletedTurnId === undefined);
    const nextState: JournaledRemoteHelper["state"] =
      liveState.response.state === "working"
        ? "working"
        : liveState.response.state === "waiting"
          ? "waiting-for-person"
          : completedForGeneration
            ? "completed"
            : "failed";
    const nextCompletedTurnId = nextState === "completed" ? observedTurnId : undefined;
    if (nextState !== current.state || nextCompletedTurnId !== current.completedTurnId) {
      input.port.journal.recordSent(input.options.parentThreadId, {
        memberId: current.memberId,
        projectId: current.projectId,
        targetThreadId,
        action: "helper-state",
        outcome: nextState === "failed" ? "failed" : "done",
        helper: preservedHelperMetadata(current, {
          state: nextState,
          completedTurnId: nextCompletedTurnId,
        }),
      });
    }
    if (nextState === "completed") {
      return {
        status: "refused",
        reason: "unsupported-transition",
        runId: current.runId,
        message: "This child has already completed; use follow-up to continue it.",
      };
    }
    if (nextState !== "working") {
      return {
        status: "refused",
        reason: "unsupported-transition",
        runId: current.runId,
        message: `Cannot steer a child while its status is ${remoteLifecycleStatusOf(nextState)}.`,
      };
    }
    const latestHelper =
      findRemoteHelper(input.port, input.options.parentThreadId, current.runId) ?? current;
    const callerLevel = levelDecision.level;
    const sent = await input.port.remote.act(
      current.memberId,
      {
        operation: "send",
        projectId: current.projectId,
        threadId: targetThreadId,
        callerThreadId: decodeSiblingThreadId(input.options.parentThreadId),
        callerLevel,
        fields: {
          message: `${LEAD_STEER_PREFIX}${input.message}`,
          mode: "steer",
        },
      },
      input.signal === undefined ? undefined : { signal: input.signal },
    );
    if (sent.status === "refused" || sent.response.isError) {
      return {
        status: "refused",
        reason: "remote-steer-refused",
        runId: current.runId,
        message: "The remote computer refused steering that helper.",
      };
    }
    return {
      status: "steered",
      runId: current.runId,
      version: latestHelper.version,
    };
  });
}

export async function followUpRemoteHelper(input: {
  readonly port: RemoteAgentRunDelegationPort;
  readonly options: AgentRunDelegationOptions;
  readonly helper: RemoteHelperEntry;
  readonly expectedVersion: number;
  readonly message: string;
  readonly signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const levelDecision = parentFolderThreadAccess(input.options);
  if (!levelDecision.ok) {
    return {
      status: "refused",
      reason: levelDecision.reason,
      runId: input.helper.runId,
      message: levelDecision.message,
    };
  }
  return await withRemoteHelperLock(input.options.parentThreadId, input.helper.runId, async () => {
    const current =
      findRemoteHelper(input.port, input.options.parentThreadId, input.helper.runId) ??
      input.helper;
    if (input.expectedVersion !== current.version) {
      return {
        status: "refused",
        reason: "version-conflict",
        runId: current.runId,
        currentVersion: current.version,
        message: "The remote helper's version changed; check status or wait and retry.",
      };
    }
    if (current.targetThreadId === undefined) {
      return {
        status: "refused",
        reason: "run-not-resumable",
        runId: current.runId,
        message: "This remote helper has no remote thread to continue.",
      };
    }
    if (current.state !== "completed") {
      return {
        status: "refused",
        reason: "unsupported-transition",
        runId: current.runId,
        message: "Only a completed remote helper can receive a follow-up.",
      };
    }
    const targetThreadId = decodeSiblingThreadId(current.targetThreadId);
    const callerLevel = levelDecision.level;
    const baseline = await input.port.remote.state(
      current.memberId,
      current.projectId,
      targetThreadId,
      input.signal === undefined ? undefined : { signal: input.signal },
    );
    if (
      baseline.status === "state" &&
      (baseline.response.state === "working" || baseline.response.state === "waiting")
    ) {
      return {
        status: "refused",
        reason: "unsupported-transition",
        runId: current.runId,
        message:
          "The remote helper thread is currently running another turn; wait for it to settle first.",
      };
    }
    const priorCompletedTurnId =
      (baseline.status === "state" ? baseline.response.lastCompletedTurnId : undefined) ??
      current.completedTurnId ??
      current.priorCompletedTurnId;
    const nextGeneration = current.generation + 1;
    // Reserve the next generation and advance the journal version before the remote side effect.
    input.port.journal.recordSent(input.options.parentThreadId, {
      memberId: current.memberId,
      projectId: current.projectId,
      targetThreadId,
      action: "send",
      outcome: "pending",
      helper: preservedHelperMetadata(current, {
        state: "working",
        generation: nextGeneration,
        priorCompletedTurnId,
        completedTurnId: undefined,
      }),
    });
    const sent = await input.port.remote.act(
      current.memberId,
      {
        operation: "send",
        projectId: current.projectId,
        threadId: targetThreadId,
        callerThreadId: decodeSiblingThreadId(input.options.parentThreadId),
        callerLevel,
        fields: {
          message: input.message,
          mode: "auto",
        },
      },
      input.signal === undefined ? undefined : { signal: input.signal },
    );
    if (sent.status === "refused" || sent.response.isError) {
      const ambiguous =
        sent.status === "refused" &&
        (sent.kind === "no-answer" || sent.kind === "unreachable" || sent.kind === "unavailable");
      if (!ambiguous) {
        input.port.journal.recordSent(input.options.parentThreadId, {
          memberId: current.memberId,
          projectId: current.projectId,
          targetThreadId,
          action: "send",
          outcome: "refused",
          helper: preservedHelperMetadata(current, {
            state: "completed",
            generation: current.generation,
            priorCompletedTurnId: current.priorCompletedTurnId,
            completedTurnId: current.completedTurnId,
          }),
        });
      }
      return {
        status: "refused",
        reason: "remote-followup-refused",
        runId: current.runId,
        message: ambiguous
          ? "That computer did not answer in time; inspect status or wait before retrying."
          : "The remote computer refused the follow-up message.",
      };
    }
    input.port.journal.recordSent(input.options.parentThreadId, {
      memberId: current.memberId,
      projectId: current.projectId,
      targetThreadId,
      action: "send",
      outcome: "done",
      helper: preservedHelperMetadata(current, {
        state: "working",
        generation: nextGeneration,
        priorCompletedTurnId,
        completedTurnId: undefined,
      }),
    });
    return {
      status: "accepted",
      runId: current.runId,
      lifecycleStatus: "running",
      generation: nextGeneration,
    };
  });
}

export async function cancelRemoteHelper(input: {
  readonly port: RemoteAgentRunDelegationPort;
  readonly options: AgentRunDelegationOptions;
  readonly helper: RemoteHelperEntry;
  readonly signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const authorized = authorizeParentForRemoteHelper(input.options);
  if (!authorized.ok) {
    return {
      status: "refused",
      reason: authorized.reason,
      message: authorized.message,
    };
  }
  return await withRemoteHelperLock(input.options.parentThreadId, input.helper.runId, async () => {
    const current =
      findRemoteHelper(input.port, input.options.parentThreadId, input.helper.runId) ??
      input.helper;
    if (current.state === "cancelled") {
      return { status: "cancelled", runId: current.runId };
    }
    if (current.state === "completed" || current.state === "failed") {
      return {
        status: "refused",
        reason: "unsupported-transition",
        runId: current.runId,
        message: `Cannot cancel a child while its status is ${remoteLifecycleStatusOf(current.state)}.`,
      };
    }
    if (current.targetThreadId === undefined) {
      return {
        status: "refused",
        reason: "remote-cancel-unconfirmed",
        runId: current.runId,
        message:
          "This remote helper's launch was never confirmed with a remote thread id, so cancellation cannot be verified; inspect the remote computer's threads directly.",
      };
    }
    const targetThreadId = decodeSiblingThreadId(current.targetThreadId);
    const callerLevel = authorized.ceiling;
    const sent = await input.port.remote.act(
      current.memberId,
      {
        operation: "interrupt",
        projectId: current.projectId,
        threadId: targetThreadId,
        callerThreadId: decodeSiblingThreadId(input.options.parentThreadId),
        callerLevel,
        fields: {},
      },
      input.signal === undefined ? undefined : { signal: input.signal },
    );
    if (sent.status === "refused" || sent.response.isError) {
      return {
        status: "refused",
        reason: "remote-cancel-refused",
        runId: current.runId,
        message: "The remote computer refused interrupting that helper.",
      };
    }
    input.port.journal.recordSent(input.options.parentThreadId, {
      memberId: current.memberId,
      projectId: current.projectId,
      targetThreadId,
      action: "interrupt",
      outcome: "done",
      helper: preservedHelperMetadata(current, {
        state: "cancelled",
        completedTurnId: undefined,
      }),
    });
    return { status: "cancelled", runId: current.runId };
  });
}

export async function answerRemoteHelperQuestion(input: {
  readonly port: RemoteAgentRunDelegationPort;
  readonly options: AgentRunDelegationOptions;
  readonly helper: RemoteHelperEntry;
  readonly requestId: string;
  readonly answer: string;
  readonly strict?: () => boolean;
  readonly ask?: (summary: string, signal?: AbortSignal) => Promise<boolean>;
  readonly signal?: AbortSignal;
}): Promise<
  | "answered"
  | "request-not-found"
  | "secret-question-forbidden"
  | "invalid-answer"
  | "declined"
  | { readonly status: "refused"; readonly reason: string; readonly message: string }
> {
  const levelDecision = parentFolderThreadAccess(input.options);
  if (!levelDecision.ok) {
    return {
      status: "refused",
      reason: levelDecision.reason,
      message: levelDecision.message,
    };
  }
  if (input.helper.targetThreadId === undefined) return "request-not-found";
  const pending = await readRemotePendingQuestions(
    input.port,
    input.options.parentThreadId,
    input.helper,
    input.signal,
  );
  const foundSummary = pending.find((entry) => entry.requestId === input.requestId);
  if (foundSummary === undefined) return "request-not-found";
  const found = await readRemotePendingQuestionDetail(
    input.port,
    input.options.parentThreadId,
    input.helper,
    foundSummary,
    input.signal,
  );
  if (found.secret === true) return "secret-question-forbidden";
  if (input.strict?.() === true) {
    if (input.ask === undefined) return "declined";
    const approved = await input.ask(
      `Let this thread answer pending question ${input.requestId} on remote helper ${input.helper.runId}?\nAnswer: ${input.answer}`,
      input.signal,
    );
    if (!approved) return "declined";
  }
  let answersPayload: Record<string, unknown> = { answer: input.answer };
  if (input.answer.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(input.answer);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        answersPayload = parsed as Record<string, unknown>;
      }
    } catch {
      return "invalid-answer";
    }
  }
  const callerLevel = levelDecision.level;
  return await withRemoteHelperLock(input.options.parentThreadId, input.helper.runId, async () => {
    const current =
      findRemoteHelper(input.port, input.options.parentThreadId, input.helper.runId) ??
      input.helper;
    if (
      current.targetThreadId === undefined ||
      current.generation !== input.helper.generation ||
      current.state === "completed" ||
      current.state === "cancelled" ||
      current.state === "failed" ||
      current.state === "unconfirmed"
    ) {
      return "request-not-found";
    }
    const targetThreadId = decodeSiblingThreadId(current.targetThreadId);
    const sent = await input.port.remote.act(
      current.memberId,
      {
        operation: "pending-requests",
        projectId: current.projectId,
        threadId: targetThreadId,
        callerThreadId: decodeSiblingThreadId(input.options.parentThreadId),
        callerLevel,
        fields: {
          action: "respond",
          requestId: input.requestId,
          answers: answersPayload,
        },
      },
      input.signal === undefined ? undefined : { signal: input.signal },
    );
    if (sent.status === "refused" || sent.response.isError) {
      return "request-not-found";
    }
    input.port.journal.recordSent(input.options.parentThreadId, {
      memberId: current.memberId,
      projectId: current.projectId,
      targetThreadId,
      action: "pending-requests",
      outcome: "done",
      helper: preservedHelperMetadata(current, {
        state: "working",
        completedTurnId: undefined,
      }),
    });
    return "answered";
  });
}
