import {
  MAX_AUTOMATION_INTERVAL_MINUTES,
  MIN_AUTOMATION_INTERVAL_MINUTES,
  decodeAutomationThreadDefinitionDraft,
  decodeAutomationTrigger,
  type AutomationFileArrivalTrigger,
  type AutomationEventSourceChoice,
  type AutomationIntegrationEventTrigger,
  type AutomationAuthorityProfileReceipt,
  type AutomationBindingReceipt,
  type AutomationBlockReason,
  type AutomationThreadDefinition,
  type AutomationThreadDefinitionDraft,
  type AutomationExecutionProfileReceipt,
  type AutomationLifecycle,
  type AutomationMissedRunPolicy,
  type AutomationMode,
  type AutomationRun,
  type AutomationRunLevel,
  type AutomationRunLifecycle,
  type AutomationRunResultOutcome,
  type AutomationThreadTargetPolicy,
  type AutomationTrigger,
} from "@octant/contracts";
import { ASK_PRESENTATION, type StatusPresentation } from "@octant/theme/status-presentation";
import { RUN_STATUS_PRESENTATION, WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";

/**
 * Pure presentation and form policy for the Automation Center. Everything the
 * server owns (final validation, occurrence identity, authority) stays on the
 * server; this module only names sanitized projection facts and assembles the
 * strict A1 draft for client-side pre-validation.
 */

// ── Named status text ────────────────────────────────────────────────────────

const lifecycleLabels: Record<AutomationLifecycle, string> = {
  enabled: "Enabled",
  paused: "Paused",
  exhausted: "Completed schedule",
  archived: "Archived",
};

export function automationLifecycleLabel(lifecycle: AutomationLifecycle): string {
  return lifecycleLabels[lifecycle];
}

/** Each run state in the shared state table, so a routine's run reads as any other run does. */
export const AUTOMATION_RUN_PRESENTATION: Readonly<
  Record<AutomationRunLifecycle, StatusPresentation>
> = {
  completed: RUN_STATUS_PRESENTATION.completed,
  failed: RUN_STATUS_PRESENTATION.failed,
  interrupted: RUN_STATUS_PRESENTATION.interrupted,
  "awaiting-confirmation": ASK_PRESENTATION.approval,
  // Its thread asks for something, which only the thread names.
  waiting: WORK_GROUP_PRESENTATION["needs-you"],
  running: RUN_STATUS_PRESENTATION.running,
  dispatching: RUN_STATUS_PRESENTATION.starting,
  "recovering-dispatch": { ...RUN_STATUS_PRESENTATION.starting, label: "Recovering" },
  queued: RUN_STATUS_PRESENTATION.queued,
  cancelled: RUN_STATUS_PRESENTATION.cancelled,
  skipped: RUN_STATUS_PRESENTATION.skipped,
};

export function automationRunStatusLabel(lifecycle: AutomationRunLifecycle): string {
  return AUTOMATION_RUN_PRESENTATION[lifecycle].label;
}

const runResultLabels: Record<AutomationRunResultOutcome, string> = {
  succeeded: "Succeeded",
  "nothing-to-do": "Nothing to do",
  "needs-attention": "Needs you",
  failed: "Did not succeed",
};

/**
 * What the run's own agent said, kept apart from the run's status: a run can
 * complete while its agent reports that the work did not succeed.
 */
export function automationRunResultLabel(outcome: AutomationRunResultOutcome): string {
  return `Agent reported: ${runResultLabels[outcome]}`;
}

export function automationModeLabel(mode: AutomationMode): string {
  return mode === "chat" ? "Chat" : mode === "work" ? "Work" : "Code";
}

export function automationMissedRunPolicyLabel(policy: AutomationMissedRunPolicy): string {
  return policy === "skip" ? "Skip missed runs" : "Run the newest missed occurrence once";
}

const blockReasonLabels: Record<AutomationBlockReason, string> = {
  "missed-run-cap-exceeded":
    "Paused automatically: too many missed runs. Resume after reviewing the schedule.",
  "host-mismatch": "The owning computer no longer matches. Edit and resume to revalidate.",
  "project-mismatch": "The bound Project no longer matches. Edit and resume to revalidate.",
  "binding-mismatch": "The Project binding no longer matches. Edit and resume to revalidate.",
  "execution-profile-mismatch":
    "The execution profile no longer matches. Edit and resume to revalidate.",
  "provider-capability-mismatch":
    "The provider or model capability no longer matches. Edit and resume to revalidate.",
  "authority-mismatch": "The authority profile no longer matches. Edit and resume to revalidate.",
  "delivery-target-invalid":
    "The confirmed delivery is no longer valid. Edit and confirm it again.",
  "full-access-ineligible":
    "An earlier rule kept automations from Full access, so this run did not start.",
  "unsupported-mode": "This mode is not supported for automations.",
  "automation-recursion": "Automation-created work cannot manage automations.",
  "thread-unavailable":
    "The follow-up did not run: its thread was gone, archived, or in another Project.",
  "thread-done": "The follow-up did not run: its thread was marked done.",
  "thread-busy": "The follow-up was skipped: a turn was already running in its thread.",
  "follow-up-missed": "The follow-up was more than a day late, so it was recorded as missed.",
};

export function automationBlockReasonLabel(reason: AutomationBlockReason): string {
  return blockReasonLabels[reason];
}

/**
 * What a paused routine's banner says: the run whose failure the block
 * receipt named (`blockedRunId`) carries the refusal the host journaled,
 * which is plainer than the generic label — a newer run that failed the same
 * way is not what paused it. With no recorded run for the pause — one from
 * revalidation rather than a run — the label stands.
 */
export function automationBlockedMessage(
  definition: AutomationThreadDefinition,
  runs: ReadonlyArray<AutomationRun>,
): string {
  if (definition.blockedReason === undefined) return "";
  const pausingRun =
    definition.blockedRunId === undefined
      ? undefined
      : runs.find((run) => String(run.id) === String(definition.blockedRunId));
  return pausingRun?.failure?.message ?? automationBlockReasonLabel(definition.blockedReason);
}

// ── Instant and trigger formatting ───────────────────────────────────────────

export interface AutomationFormatOptions {
  /** IANA timezone for display; defaults to the viewer's local timezone. */
  readonly timeZone?: string;
}

export function formatAutomationInstant(
  instant: string,
  options: AutomationFormatOptions = {},
): string {
  return new Intl.DateTimeFormat("en-US", {
    ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(instant));
}

export function automationNextRunLabel(
  nextDueAt: string | null,
  options: AutomationFormatOptions = {},
): string {
  return nextDueAt === null ? "Not scheduled" : formatAutomationInstant(nextDueAt, options);
}

const weekdayShortLabels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function intervalPhrase(intervalMinutes: number): string {
  if (intervalMinutes % 1_440 === 0) {
    const days = intervalMinutes / 1_440;
    return days === 1 ? "Every day" : `Every ${days} days`;
  }
  if (intervalMinutes % 60 === 0) {
    const hours = intervalMinutes / 60;
    return hours === 1 ? "Every hour" : `Every ${hours} hours`;
  }
  return intervalMinutes === 1 ? "Every minute" : `Every ${intervalMinutes} minutes`;
}

export function automationTriggerSummary(
  trigger: AutomationTrigger,
  options: AutomationFormatOptions = {},
): string {
  switch (trigger.kind) {
    case "integration-event":
      return `${trigger.sourceLabel ?? "Integration events"}; every ${trigger.pollMinutes} minutes; ${trigger.automaticStartLimit === undefined ? "no limit on automatic starts" : `at most ${trigger.automaticStartLimit} automatic runs per arm`}`;
    case "file-arrival":
      return `File arrivals in ${trigger.directory}; at most ${trigger.automaticStartLimit} automatic runs per arm`;
    case "once":
      return `Once at ${formatAutomationInstant(trigger.scheduledAt, options)}`;
    case "interval":
      return `${intervalPhrase(trigger.intervalMinutes)} from ${formatAutomationInstant(
        trigger.anchorAt,
        options,
      )}`;
    case "weekly-local": {
      const days = [...trigger.weekdays]
        .sort((left, right) => left - right)
        .map((weekday) => weekdayShortLabels[weekday - 1])
        .join(", ");
      return `Weekly on ${days} at ${trigger.localTime} (${trigger.timeZone})`;
    }
    case "thread-finished": {
      const computerSuffix =
        trigger.targetMemberId === undefined
          ? ""
          : ` on ${trigger.targetMemberName ?? String(trigger.targetMemberId).slice(0, 8)}`;
      return trigger.condition === "done"
        ? `When thread is marked done${computerSuffix}`
        : `When thread finishes its turn${computerSuffix}`;
    }
  }
}

// ── Authority summary ────────────────────────────────────────────────────────

const executionPolicyLabels = {
  plan: "Plan · read-only",
  "approval-gated": "Ask for approvals",
  "auto-accept-edits": "Auto-accept edits",
  "full-access": "Full access",
} as const;

const authorityCapabilityKeys = [
  "filesystem",
  "shell",
  "git",
  "network",
  "tools",
  "subagents",
] as const;

export function automationAuthoritySummary(profile: AutomationAuthorityProfileReceipt): string {
  const effective = profile.effective;
  const capabilities = authorityCapabilityKeys.filter((key) => effective[key]);
  const capabilityText = capabilities.length === 0 ? "no capabilities" : capabilities.join(", ");
  const persistence =
    effective.permissionPersistence === "current-session" ? "this session only" : "Project default";
  return `${executionPolicyLabels[effective.executionPolicy]} · ${capabilityText} · ${persistence}`;
}

// ── Ordinary-thread navigation targets ──────────────────────────────────────

export interface AutomationThreadTarget {
  readonly mode: AutomationMode;
  readonly threadId: string;
}

/**
 * A run navigates to its ordinary thread only after a thread-creation receipt
 * exists. Pre-thread outcomes (queued/dispatch/validation failures) stay on
 * the Automation run itself.
 */
export function automationRunThreadTarget(run: AutomationRun): AutomationThreadTarget | undefined {
  if (run.threadId === undefined) return undefined;
  return { mode: run.definitionSnapshot.mode, threadId: String(run.threadId) };
}

// ── Creation/edit form assembly ──────────────────────────────────────────────

export interface AutomationHostOption {
  readonly hostId: string;
  readonly label: string;
}

export interface AutomationProjectOption {
  readonly projectId: AutomationThreadDefinitionDraft["projectId"];
  readonly name: string;
  readonly mode: AutomationMode;
  readonly projectVersion: AutomationThreadDefinitionDraft["projectVersion"];
  readonly binding: AutomationBindingReceipt;
  /**
   * Where a Project on one of the person's servers lives (`alias:folder`).
   * Absent for a Project of this host's own catalog.
   */
  readonly serverLocation?: string;
}

export interface AutomationExecutionProfileOption {
  readonly label: string;
  readonly receipt: AutomationExecutionProfileReceipt;
}

export interface AutomationAuthorityProfileOption {
  readonly label: string;
  readonly receipt: AutomationAuthorityProfileReceipt;
}

/** Server-provided facts the editor may choose between; never renderer truth. */
/** An open thread a routine may run in: one of its Project's, of its mode. */
export interface AutomationThreadOption {
  readonly threadId: string;
  readonly projectId: string;
  readonly mode: AutomationMode;
  readonly title: string;
}

export interface AutomationEditorCatalog {
  readonly eventSources?: ReadonlyArray<AutomationEventSourceChoice>;
  /** The open threads this window lists, for a routine that runs in one. */
  readonly threads?: ReadonlyArray<AutomationThreadOption>;
  readonly hosts: readonly AutomationHostOption[];
  readonly projects: readonly AutomationProjectOption[];
  /**
   * The Work and Code Projects a workflow can run in: every active one with a
   * folder. A routine needs complete binding facts for its Project, and a Code
   * Project no thread has prepared lacks them, so `projects` left it out and
   * the Workflows page said there were no Projects while one was open.
   */
  readonly workflowProjects?: ReadonlyArray<{
    readonly projectId: string;
    readonly name: string;
    readonly mode: "work" | "code";
  }>;
  readonly executionProfiles: readonly AutomationExecutionProfileOption[];
  readonly authorityProfiles: readonly AutomationAuthorityProfileOption[];
  readonly actorId: string;
}

export type AutomationTriggerFormValue =
  | AutomationIntegrationEventTrigger
  | AutomationFileArrivalTrigger
  | { readonly kind: "once"; readonly scheduledAt: string }
  | { readonly kind: "interval"; readonly anchorAt: string; readonly intervalMinutes: number }
  | {
      readonly kind: "weekly-local";
      readonly weekdays: readonly number[];
      readonly localTime: string;
      readonly timeZone: string;
    };

/**
 * "project" follows the Project's level and "thread" the level of the thread
 * a routine runs in, storing none; the rest set each run's level.
 */
export type AutomationRunLevelChoice = "project" | "thread" | AutomationRunLevel;

/** The level offered first to a routine that runs in its thread: the thread's own. */
export const AUTOMATION_FOLLOW_THREAD_OPTION = {
  id: "thread",
  label: "Follow the thread",
} as const satisfies { readonly id: AutomationRunLevelChoice; readonly label: string };

export const AUTOMATION_RUN_LEVEL_OPTIONS: ReadonlyArray<{
  readonly id: AutomationRunLevelChoice;
  readonly label: string;
}> = [
  { id: "ask-first", label: "Ask first" },
  { id: "auto-accept-edits", label: "Accept edits" },
  { id: "auto", label: "Auto" },
  { id: "full-access", label: "Full access" },
  { id: "project", label: "The Project's access" },
];

/** How a proposal card names the level each run of an automation takes. */
export function automationRunLevelPhrase(level: AutomationRunLevel): string {
  switch (level) {
    case "ask-first":
      return "asking first";
    case "auto-accept-edits":
      return "accepting edits";
    case "auto":
      return "at Auto";
    case "full-access":
      return "at Full access";
  }
}

export interface AutomationDraftFormInput {
  readonly displayName: string;
  readonly taskPrompt: string;
  readonly hostId: string;
  readonly mode: AutomationMode;
  readonly project: AutomationProjectOption | undefined;
  readonly executionProfile: AutomationExecutionProfileReceipt | undefined;
  readonly authorityProfile: AutomationAuthorityProfileReceipt | undefined;
  readonly trigger: AutomationTriggerFormValue;
  readonly missedRunPolicy: AutomationMissedRunPolicy;
  readonly deliveryTargetSummary: string;
  readonly deliveryTargetConfirmed: boolean;
  /**
   * What the person chose for the level of each run: the level the Project's
   * new threads start at, or a level of its own, Full access included. Absent
   * asks first. A Chat routine has none.
   */
  readonly runLevel?: AutomationRunLevelChoice;
  /**
   * Whether each run starts a new thread or is a turn in the routine's thread.
   * Absent starts a new thread; an edited routine passes its own.
   */
  readonly targetPolicy?: AutomationThreadTargetPolicy;
  /** A clean provider session for each run; kept only on a routine that recurs in its thread. */
  readonly freshSessionEachRun?: boolean;
  /** The person's choice to let a Code run merge the pull request its thread opened. */
  readonly mergesItsPullRequests?: boolean;
  /**
   * The playbook an edited Code routine in its coordinator thread starts each
   * run. The editor has no field for it, so an edit keeps the routine's own.
   */
  readonly playbookName?: string;
  readonly previousDeliveryTargetRevision?: number;
  readonly actorId: string;
  /** Strict UTC timestamp used as the confirmation instant. */
  readonly now: string;
  readonly generateId: () => string;
}

export type AutomationDraftBuildResult =
  | { readonly kind: "valid"; readonly draft: AutomationThreadDefinitionDraft }
  | { readonly kind: "invalid"; readonly issues: readonly string[] };

export const MAX_AUTOMATION_NAME_LENGTH = 255;
export const MAX_AUTOMATION_PROMPT_LENGTH = 8_192;
export const MAX_AUTOMATION_TARGET_LENGTH = 2_048;

const CONTRACT_ISSUE =
  "The selection does not satisfy the automation contract. Match computer, mode, and Project across every choice.";

function isStrictUtcInstant(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

export function isValidAutomationTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format();
    return true;
  } catch {
    return false;
  }
}

/** What is wrong with a schedule as entered, in the editor's words; empty when it is valid. */
export function automationTriggerIssues(trigger: AutomationTriggerFormValue): readonly string[] {
  switch (trigger.kind) {
    case "integration-event":
      try {
        decodeAutomationTrigger(trigger);
        return [];
      } catch {
        return [
          "Choose a connected event source, valid filters, a 1–60 minute polling interval and whole-number limits.",
        ];
      }
    case "file-arrival":
      try {
        decodeAutomationTrigger(trigger);
        return [];
      } catch {
        return [
          "Choose an existing Project-relative input folder, valid comma-separated suffixes and exclusions, 2–60 settling seconds and 1–32 automatic runs per arm.",
        ];
      }
    case "once":
      return isStrictUtcInstant(trigger.scheduledAt) ? [] : ["Choose a valid start time."];
    case "interval": {
      const issues: string[] = [];
      if (!isStrictUtcInstant(trigger.anchorAt)) issues.push("Choose a valid start time.");
      if (
        !Number.isInteger(trigger.intervalMinutes) ||
        trigger.intervalMinutes < MIN_AUTOMATION_INTERVAL_MINUTES ||
        trigger.intervalMinutes > MAX_AUTOMATION_INTERVAL_MINUTES
      ) {
        issues.push("Repeat intervals run from 1 minute to 30 days.");
      }
      return issues;
    }
    case "weekly-local": {
      const issues: string[] = [];
      if (trigger.weekdays.length === 0) issues.push("Choose at least one weekday.");
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(trigger.localTime)) {
        issues.push("Choose a valid time of day.");
      }
      if (!isValidAutomationTimeZone(trigger.timeZone)) {
        issues.push("Choose a valid IANA timezone.");
      }
      return issues;
    }
  }
}

function normalizedTrigger(trigger: AutomationTriggerFormValue): unknown {
  if (trigger.kind === "file-arrival")
    return {
      ...trigger,
      includeExtensions: [...new Set(trigger.includeExtensions)],
      excludeDirectories: [...new Set(trigger.excludeDirectories)],
    };
  if (trigger.kind !== "weekly-local") return trigger;
  return {
    kind: "weekly-local",
    weekdays: [...new Set(trigger.weekdays)].sort((left, right) => left - right),
    localTime: trigger.localTime,
    timeZone: trigger.timeZone,
  };
}

export function buildAutomationDraft(input: AutomationDraftFormInput): AutomationDraftBuildResult {
  const issues: string[] = [];
  const displayName = input.displayName.trim();
  const taskPrompt = input.taskPrompt.trim();
  const targetSummary = input.deliveryTargetSummary.trim();

  if (displayName.length === 0) issues.push("Name the automation.");
  if (displayName.length > MAX_AUTOMATION_NAME_LENGTH) {
    issues.push(`Keep the name under ${MAX_AUTOMATION_NAME_LENGTH} characters.`);
  }
  if (taskPrompt.length === 0) issues.push("Describe the task for each run.");
  if (taskPrompt.length > MAX_AUTOMATION_PROMPT_LENGTH) {
    issues.push(`Keep the task under ${MAX_AUTOMATION_PROMPT_LENGTH} characters.`);
  }
  if (input.project === undefined) issues.push("Choose the exact Project.");
  if (input.executionProfile === undefined) issues.push("Choose an execution profile.");
  if (input.authorityProfile === undefined) issues.push("Choose an authority profile.");
  issues.push(...crossConsistencyIssues(input));
  issues.push(...automationTriggerIssues(input.trigger));
  if (input.trigger.kind === "file-arrival" && input.mode === "chat")
    issues.push("File arrivals start Work or Code automations, not Chat automations.");
  if (targetSummary.length === 0) issues.push("Describe what each run delivers.");
  if (targetSummary.length > MAX_AUTOMATION_TARGET_LENGTH) {
    issues.push(`Keep the delivery under ${MAX_AUTOMATION_TARGET_LENGTH} characters.`);
  }
  if (!input.deliveryTargetConfirmed) issues.push("Confirm the delivery before saving.");

  if (issues.length > 0) return { kind: "invalid", issues: dedupe(issues) };

  const targetPolicy = input.targetPolicy ?? "new-thread";
  // A one-time routine that runs in its thread is a follow-up, which runs once
  // however late it is; the host stores it so when it moves one in.
  const followUp = targetPolicy === "same-thread" && input.trigger.kind === "once";
  const candidate = {
    displayName,
    taskPrompt,
    hostId: input.hostId,
    mode: input.mode,
    projectId: input.project!.projectId,
    projectVersion: input.project!.projectVersion,
    binding: input.project!.binding,
    executionProfile: input.executionProfile,
    authorityProfile: input.authorityProfile,
    deliveryTarget: {
      revisionId: input.generateId(),
      revision: (input.previousDeliveryTargetRevision ?? 0) + 1,
      mode: input.mode,
      summary: targetSummary,
      confirmed: true,
      confirmedBy: input.actorId,
      confirmedAt: input.now,
    },
    trigger: normalizedTrigger(input.trigger),
    missedRunPolicy: followUp ? "run-once" : input.missedRunPolicy,
    targetPolicy,
    ...(input.mode === "chat" || input.runLevel === undefined || input.runLevel === "thread"
      ? {}
      : input.runLevel === "project"
        ? { projectLevel: "opted-in" }
        : { runLevel: input.runLevel }),
    ...(input.mergesItsPullRequests === true && input.mode === "code"
      ? { agentMerge: "allowed" }
      : {}),
    ...(input.freshSessionEachRun === true && targetPolicy === "same-thread" && !followUp
      ? { sessionPolicy: "fresh-each-run" }
      : {}),
    // The host checks again that the thread coordinates and keeps it.
    ...(input.playbookName !== undefined && input.mode === "code" && targetPolicy === "same-thread"
      ? { playbookName: input.playbookName }
      : {}),
  };
  try {
    return { kind: "valid", draft: decodeAutomationThreadDefinitionDraft(candidate) };
  } catch {
    return { kind: "invalid", issues: [CONTRACT_ISSUE] };
  }
}

function dedupe(issues: readonly string[]): readonly string[] {
  return [...new Set(issues)];
}

/**
 * Client-side mirror of the server's definition policy: every selection must
 * name the same host, mode, and Project, and Work authority must carry the
 * shell and Git every Work turn holds, or the routine would never run. The
 * server re-validates authoritatively on save and again at every run.
 */
function crossConsistencyIssues(input: AutomationDraftFormInput): readonly string[] {
  const project = input.project;
  const execution = input.executionProfile;
  const authority = input.authorityProfile;
  const mismatch =
    (project !== undefined &&
      (project.mode !== input.mode ||
        project.binding.kind !== input.mode ||
        String(project.binding.hostId) !== input.hostId ||
        project.binding.projectId !== project.projectId)) ||
    (execution !== undefined &&
      (String(execution.hostId) !== input.hostId ||
        execution.mode !== input.mode ||
        (project !== undefined && execution.projectId !== project.projectId))) ||
    (authority !== undefined &&
      input.mode === "work" &&
      !(authority.effective.shell && authority.effective.git)) ||
    // A Chat routine keeps Chat's authority: no folder, shell, or Git.
    (authority !== undefined &&
      input.mode === "chat" &&
      (authority.effective.filesystem ||
        authority.effective.shell ||
        authority.effective.git ||
        authority.effective.subagents));
  return mismatch ? [CONTRACT_ISSUE] : [];
}
