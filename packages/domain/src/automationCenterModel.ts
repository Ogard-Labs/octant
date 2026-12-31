import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  MAX_AUTOMATION_INTERVAL_MINUTES,
  MIN_AUTOMATION_INTERVAL_MINUTES,
  decodeAutomationThreadDefinitionDraft,
  automationIsFollowUp,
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
  type AutomationFinishWaitRecord,
  type AutomationLifecycle,
  type AutomationMissedRunPolicy,
  type AutomationMode,
  type AutomationRun,
  type AutomationRunLevel,
  type AutomationRunLifecycle,
  type AutomationRunResultOutcome,
  type AutomationThreadFinishedTrigger,
  type AutomationThreadTargetPolicy,
  type AutomationTrigger,
} from "@octant/contracts";
import { NEEDS_YOU_PRESENTATION, type StatusPresentation } from "@octant/theme/status-presentation";
import { RUN_STATUS_PRESENTATION, WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import {
  accessLevelName,
  accessLevelReceiptName,
  receiptCapabilitiesText,
} from "./accessLevelNames";
import {
  intervalCadence,
  routineFolderWords,
  routineScheduleLabel,
  threadWaitPhrase,
} from "./routineSchedule";
import { inEnglish, type LabelLanguage, type Say } from "./say";
import { THREAD_SCOPE_LABELS } from "./threadScopeLabels";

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
  "awaiting-confirmation": NEEDS_YOU_PRESENTATION,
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

const ACTIVE_RUN_LIFECYCLES: ReadonlySet<AutomationRunLifecycle> = new Set([
  "queued",
  "awaiting-confirmation",
  "dispatching",
  "recovering-dispatch",
  "running",
  "waiting",
]);

/** Whether a run is still going, so it can be cancelled and no other starts beside it. */
export function automationRunIsActive(lifecycle: AutomationRunLifecycle): boolean {
  return ACTIVE_RUN_LIFECYCLES.has(lifecycle);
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
  return THREAD_SCOPE_LABELS[mode];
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
  "delivery-target-invalid": "Review the automation and confirm its settings again.",
  "full-access-ineligible":
    "An earlier rule kept automations from Full access, so this run did not start.",
  "unsupported-mode": "Automations are unavailable for this thread.",
  "automation-recursion": "Automation-created work cannot manage automations.",
  "thread-unavailable":
    "The follow-up did not run: its thread was gone, archived, or in another Project.",
  "thread-done": "The thread was settled, so the follow-up did not run.",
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

export interface AutomationFormatOptions extends LabelLanguage {
  /** IANA timezone for display; defaults to the viewer's local timezone. */
  readonly timeZone?: string;
}

export function formatAutomationInstant(
  instant: string,
  options: AutomationFormatOptions = {},
): string {
  // One clock everywhere: a schedule says 9:00, so its next run does too.
  return new Intl.DateTimeFormat(options.locale ?? "en-US", {
    ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .formatToParts(new Date(instant))
    .map((part) => (part.type === "hour" ? part.value.replace(/^0(?=\d)/, "") : part.value))
    .join("");
}

export function automationNextRunLabel(
  nextDueAt: string | null,
  options: AutomationFormatOptions = {},
): string {
  const say = options.say ?? inEnglish;
  return nextDueAt === null ? say`Not scheduled` : formatAutomationInstant(nextDueAt, options);
}

function runCount(count: number, say: Say): string {
  return count === 1 ? say`${count} run` : say`${count} runs`;
}

export function automationTriggerSummary(
  trigger: AutomationTrigger,
  options: AutomationFormatOptions = {},
): string {
  const say = options.say ?? inEnglish;
  switch (trigger.kind) {
    case "integration-event": {
      const source = trigger.sourceLabel ?? say`integration events`;
      const checked =
        trigger.pollMinutes === 1 ? say`every minute` : say`every ${trigger.pollMinutes} minutes`;
      return trigger.automaticStartLimit === undefined
        ? say`Starts from ${source}, checked ${checked}, with no limit on runs`
        : say`Starts from ${source}, checked ${checked}, and stops after ${runCount(trigger.automaticStartLimit, say)}`;
    }
    case "file-arrival":
      return say`Starts from new files in ${routineFolderWords(trigger.directory, say)} and stops after ${runCount(trigger.automaticStartLimit, say)}`;
    case "once":
      return say`Once at ${formatAutomationInstant(trigger.scheduledAt, options)}`;
    case "interval":
      return say`${intervalCadence(trigger.intervalMinutes, say)} from ${formatAutomationInstant(
        trigger.anchorAt,
        options,
      )}`;
    case "weekly-local":
      // The zone is named here and nowhere on the row: this is where a person
      // checks what the times mean.
      return `${routineScheduleLabel(trigger, options)} (${trigger.timeZone})`;
    case "thread-finished":
      return routineScheduleLabel(trigger, options);
  }
}

/** The watched thread by its title, or in words where the caller knows none: its id says nothing. */
function watchedThreadWords(
  wait: AutomationFinishWaitRecord,
  threads: ReadonlyArray<Pick<AutomationThreadOption, "threadId" | "title">>,
  say: Say,
): string {
  if (wait.targetMemberId !== undefined) {
    return wait.targetMemberName === undefined
      ? say`the chosen thread on another computer`
      : say`the chosen thread on ${wait.targetMemberName}`;
  }
  const title = threads.find((thread) => thread.threadId === String(wait.targetThreadId))?.title;
  return title === undefined || title === "" ? say`the chosen thread` : `“${title}”`;
}

/** What an automation's wait on another thread has come to, in one sentence. */
export function automationFinishWaitSummary(
  wait: AutomationFinishWaitRecord,
  format: AutomationFormatOptions = {},
  /** The threads the page already lists, which name the watched one. */
  threads: ReadonlyArray<Pick<AutomationThreadOption, "threadId" | "title">> = [],
): string {
  const say = format.say ?? inEnglish;
  const watched = watchedThreadWords(wait, threads, say);
  const condition = threadWaitPhrase(wait.condition, say);
  switch (wait.state) {
    case "armed":
      return say`Waiting for ${watched} (${condition}). Expires ${formatAutomationInstant(wait.expiresAt, format)}.`;
    case "missed":
      return say`Missed: ${watched} finished past the lateness window. Choose Run now or Cancel wait.`;
    case "expired":
      return say`Expired: ${watched} did not finish before ${formatAutomationInstant(wait.expiresAt, format)}.`;
    case "unavailable":
      return say`Cannot be checked: ${watched} is missing, archived, moved, or no longer shared.`;
    case "fired":
      return say`Triggered when ${watched} finished.`;
    case "cancelled":
      return say`Wait for ${watched} was cancelled.`;
  }
}

// ── Authority summary ────────────────────────────────────────────────────────

/**
 * The level and what the runs may use. How long an approval lasts is left out:
 * the run's own thread, the computer's setting and the provider decide it, and
 * the receipt's `permissionPersistence` knows none of them.
 */
export function automationAuthoritySummary(profile: AutomationAuthorityProfileReceipt): string {
  const effective = profile.effective;
  return `${accessLevelReceiptName(effective.executionPolicy)} · ${receiptCapabilitiesText(effective)}`;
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
  /** The models the profile is held to; absent when it takes any. */
  readonly modelConstraints?: ReadonlyArray<string>;
}

/** A model a run may take, named as the model menu of a new thread names it. */
export interface AutomationModelOption {
  readonly mode: AutomationMode;
  /** For a Project on one of the person's servers, whose runs take other models. */
  readonly onServer: boolean;
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly label: string;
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

/**
 * An active named Code coordinator thread on an authorized Project of this
 * window whose Playbooks can be managed from the Automation Center.
 * Routing-only Project conversations and ordinary threads are excluded.
 */
export interface AutomationCoordinatorOption {
  readonly hostId: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly threadId: string;
  readonly title: string;
}

/**
 * Resolve the exact coordinator thread for a linked same-thread Code routine
 * using strict computer, Project and thread identity. Works even before the
 * routine's first run and never guesses a replacement by name or Project.
 */
export function resolveAutomationPlaybookTarget(
  automation: {
    readonly hostId: string;
    readonly mode: AutomationMode;
    readonly projectId: string;
    readonly targetPolicy?: string | undefined;
    readonly originThreadId?: string | undefined;
  },
  coordinators: ReadonlyArray<AutomationCoordinatorOption>,
): AutomationCoordinatorOption | undefined {
  if (
    automation.mode !== THREAD_ROUTE.checkout ||
    automation.targetPolicy !== "same-thread" ||
    automation.originThreadId === undefined
  ) {
    return undefined;
  }
  const hostId = String(automation.hostId);
  const projectId = String(automation.projectId);
  const originThreadId = String(automation.originThreadId);
  return coordinators.find(
    (candidate) =>
      String(candidate.hostId) === hostId &&
      String(candidate.projectId) === projectId &&
      String(candidate.threadId) === originThreadId,
  );
}

/**
 * Disambiguate coordinator Playbook choices by Project and thread title,
 * escalating the distinguishing thread/Project/computer qualifier whenever
 * shorter prefixes still collide.
 */
export function formatCoordinatorPlaybookChoiceLabel(
  coordinator: AutomationCoordinatorOption,
  all: ReadonlyArray<AutomationCoordinatorOption>,
): string {
  const base = `${coordinator.projectName} · ${coordinator.title}`;
  const peers = all.filter(
    (other) =>
      (String(other.hostId) !== String(coordinator.hostId) ||
        String(other.projectId) !== String(coordinator.projectId) ||
        String(other.threadId) !== String(coordinator.threadId)) &&
      `${other.projectName} · ${other.title}` === base,
  );
  if (peers.length === 0) return base;
  const tagOf = (
    candidate: AutomationCoordinatorOption,
    kind: "prefix" | "affix" | "full",
  ): string => {
    const id = String(candidate.threadId);
    if (kind === "prefix") return id.slice(0, 8);
    if (kind === "affix" && id.length > 16) return `${id.slice(0, 8)}…${id.slice(-8)}`;
    return id;
  };
  const isUnique = (format: (candidate: AutomationCoordinatorOption) => string): boolean => {
    const own = format(coordinator);
    return peers.every((other) => format(other) !== own);
  };
  for (const kind of ["prefix", "affix", "full"] as const) {
    if (isUnique((candidate) => tagOf(candidate, kind))) {
      return `${base} (${tagOf(coordinator, kind)})`;
    }
  }
  const qualifiers = [String(coordinator.threadId)];
  if (peers.some((other) => String(other.projectId) !== String(coordinator.projectId))) {
    qualifiers.push(String(coordinator.projectId));
  }
  if (peers.some((other) => String(other.hostId) !== String(coordinator.hostId))) {
    qualifiers.push(String(coordinator.hostId));
  }
  return `${base} (${qualifiers.join(" · ")})`;
}

export interface AutomationEditorCatalog {
  readonly eventSources?: ReadonlyArray<AutomationEventSourceChoice>;
  /** The open threads this window lists, for a routine that runs in one. */
  readonly threads?: ReadonlyArray<AutomationThreadOption>;
  /** Eligible named Code coordinators in this authorized window for Playbooks. */
  readonly coordinators?: ReadonlyArray<AutomationCoordinatorOption>;
  readonly hosts: readonly AutomationHostOption[];
  readonly projects: readonly AutomationProjectOption[];
  /**
   * The folder and checkout Projects a workflow can run in: every active one with a
   * folder. A routine needs complete binding facts for its Project, and a Code
   * Project no thread has prepared lacks them, so `projects` left it out and
   * the Workflows page said there were no Projects while one was open.
   */
  readonly workflowProjects?: ReadonlyArray<{
    readonly projectId: string;
    readonly name: string;
    readonly mode: FolderBoundRoute;
  }>;
  readonly executionProfiles: readonly AutomationExecutionProfileOption[];
  readonly authorityProfiles: readonly AutomationAuthorityProfileOption[];
  readonly models?: ReadonlyArray<AutomationModelOption>;
  /** The model a new thread of each kind starts on, offered first to a new automation. */
  readonly defaultModels?: Readonly<
    Partial<Record<AutomationMode, Pick<AutomationModelOption, "providerInstanceId" | "modelId">>>
  >;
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
  { id: "ask-first", label: accessLevelName("ask-first") },
  { id: "auto-accept-edits", label: accessLevelName("auto-accept-edits") },
  { id: "auto", label: accessLevelName("auto") },
  { id: "full-access", label: accessLevelName("full-access") },
  { id: "project", label: "The Project's access" },
];

export interface AutomationDraftFormInput {
  readonly displayName: string;
  readonly taskPrompt: string;
  readonly hostId: string;
  readonly mode: AutomationMode;
  readonly project: AutomationProjectOption | undefined;
  readonly executionProfile: AutomationExecutionProfileReceipt | undefined;
  readonly authorityProfile: AutomationAuthorityProfileReceipt | undefined;
  /** As entered, or the wait on another thread that an edited automation already has. */
  readonly trigger: AutomationTriggerFormValue | AutomationThreadFinishedTrigger;
  readonly missedRunPolicy: AutomationMissedRunPolicy;
  readonly runConfirmed: boolean;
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
  /** Settle a completed, unchanged routine run that explicitly reports nothing to do. */
  readonly quietWhenNothingToDo?: boolean;
  /** A clean provider session for each run; kept only on a routine that recurs in its thread. */
  readonly freshSessionEachRun?: boolean;
  /** The person's choice to let a Code run merge the pull request its thread opened. */
  readonly mergesItsPullRequests?: boolean;
  /**
   * The playbook an edited Code routine in its coordinator thread starts each
   * run. The editor has no field for it, so an edit keeps the routine's own.
   */
  readonly playbookName?: string;
  readonly previousConfirmationRevision?: number;
  readonly actorId: string;
  /** Strict UTC timestamp used as the confirmation instant. */
  readonly now: string;
  readonly generateId: () => string;
}

export type AutomationDraftBuildResult =
  | { readonly kind: "valid"; readonly draft: AutomationThreadDefinitionDraft }
  | {
      readonly kind: "invalid";
      readonly issues: readonly string[];
      /** The same problems by the field each belongs to, for a form that marks its fields. */
      readonly fields: ReadonlyArray<AutomationDraftFieldIssue>;
    };

export type AutomationDraftField =
  | "name"
  | "task"
  | "project"
  | "model"
  | "schedule"
  | "confirmation";

export interface AutomationDraftFieldIssue {
  /** Absent when the choices disagree and no one field is wrong. */
  readonly field?: AutomationDraftField;
  readonly message: string;
}

export const MAX_AUTOMATION_NAME_LENGTH = 255;
export const MAX_AUTOMATION_PROMPT_LENGTH = 8_192;

const CONTRACT_ISSUE = "Choose matching settings for the same computer, Project and thread.";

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

export type AutomationTriggerField =
  | "events"
  | "files"
  | "start"
  | "interval"
  | "weekdays"
  | "time"
  | "zone";

export interface AutomationTriggerIssue {
  readonly field: AutomationTriggerField;
  readonly message: string;
}

/** What is wrong with a schedule as entered, by the field each belongs to; empty when it is valid. */
export function automationTriggerFieldIssues(
  trigger: AutomationTriggerFormValue,
): ReadonlyArray<AutomationTriggerIssue> {
  const decodes = () => {
    try {
      decodeAutomationTrigger(trigger);
      return true;
    } catch {
      return false;
    }
  };
  const start = (instant: string): ReadonlyArray<AutomationTriggerIssue> =>
    isStrictUtcInstant(instant) ? [] : [{ field: "start", message: "Choose a valid start time." }];
  switch (trigger.kind) {
    case "integration-event":
      return decodes()
        ? []
        : [
            {
              field: "events",
              message:
                "Choose a connected event source, valid filters, a 1–60 minute polling interval and whole-number limits.",
            },
          ];
    case "file-arrival":
      return decodes()
        ? []
        : [
            {
              field: "files",
              message:
                "Choose an existing Project-relative input folder, valid comma-separated suffixes and exclusions, 2–60 settling seconds and a stop after 1–32 runs.",
            },
          ];
    case "once":
      return start(trigger.scheduledAt);
    case "interval":
      return [
        ...start(trigger.anchorAt),
        ...(!Number.isInteger(trigger.intervalMinutes) ||
        trigger.intervalMinutes < MIN_AUTOMATION_INTERVAL_MINUTES ||
        trigger.intervalMinutes > MAX_AUTOMATION_INTERVAL_MINUTES
          ? [
              {
                field: "interval",
                message: "Repeat intervals run from 1 minute to 30 days.",
              } as const,
            ]
          : []),
      ];
    case "weekly-local": {
      const issues: AutomationTriggerIssue[] = [];
      if (trigger.weekdays.length === 0)
        issues.push({ field: "weekdays", message: "Choose at least one weekday." });
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(trigger.localTime))
        issues.push({ field: "time", message: "Choose a valid time of day." });
      if (!isValidAutomationTimeZone(trigger.timeZone))
        issues.push({ field: "zone", message: "Choose a valid IANA timezone." });
      return issues;
    }
  }
}

/** The same problems as plain sentences, for a form that lists them together. */
export function automationTriggerIssues(trigger: AutomationTriggerFormValue): readonly string[] {
  return automationTriggerFieldIssues(trigger).map((issue) => issue.message);
}

function normalizedTrigger(trigger: AutomationDraftFormInput["trigger"]): unknown {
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
  const found: AutomationDraftFieldIssue[] = [];
  const add = (field: AutomationDraftField, message: string) => found.push({ field, message });
  const displayName = input.displayName.trim();
  const taskPrompt = input.taskPrompt.trim();

  if (displayName.length === 0) add("name", "Name the automation.");
  if (displayName.length > MAX_AUTOMATION_NAME_LENGTH) {
    add("name", `Keep the name under ${MAX_AUTOMATION_NAME_LENGTH} characters.`);
  }
  if (taskPrompt.length === 0) add("task", "Describe the task for each run.");
  if (taskPrompt.length > MAX_AUTOMATION_PROMPT_LENGTH) {
    add("task", `Keep the task under ${MAX_AUTOMATION_PROMPT_LENGTH} characters.`);
  }
  if (input.project === undefined) add("project", "Choose the exact Project.");
  if (input.executionProfile === undefined) add("model", "Choose an execution profile.");
  if (input.authorityProfile === undefined) add("model", "Choose an authority profile.");
  found.push(...crossConsistencyIssues(input).map((message) => ({ message })));
  if (input.trigger.kind !== "thread-finished") {
    for (const message of automationTriggerIssues(input.trigger)) add("schedule", message);
  }
  if (input.trigger.kind === "file-arrival" && input.mode === THREAD_ROUTE.text)
    add("schedule", "File arrivals require a Project with a folder.");
  if (!input.runConfirmed) add("confirmation", "Confirm the run settings before saving.");

  if (found.length > 0) return invalidDraft(found);

  const targetPolicy = input.targetPolicy ?? "new-thread";
  // A one-time routine that runs in its thread is a follow-up, which runs once
  // however late it is; the host stores it so when it moves one in.
  const followUp = automationIsFollowUp({ targetPolicy, trigger: input.trigger });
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
      revision: (input.previousConfirmationRevision ?? 0) + 1,
      mode: input.mode,
      // Keep the versioned confirmation required by existing hosts. Record the
      // destination the person chose, without inferring a goal from the task.
      summary:
        targetPolicy === "same-thread"
          ? "Each run continues in the selected thread."
          : "Each run starts a new thread.",
      confirmed: true,
      confirmedBy: input.actorId,
      confirmedAt: input.now,
    },
    trigger: normalizedTrigger(input.trigger),
    missedRunPolicy: followUp ? "run-once" : input.missedRunPolicy,
    targetPolicy,
    ...(input.mode === THREAD_ROUTE.text ||
    input.runLevel === undefined ||
    input.runLevel === "thread"
      ? {}
      : input.runLevel === "project"
        ? { projectLevel: "opted-in" }
        : { runLevel: input.runLevel }),
    ...(input.quietWhenNothingToDo && input.mode !== THREAD_ROUTE.text
      ? { quietWhenNothingToDo: true }
      : {}),
    ...(input.mergesItsPullRequests === true && input.mode === THREAD_ROUTE.checkout
      ? { agentMerge: "allowed" }
      : {}),
    ...(input.freshSessionEachRun === true && targetPolicy === "same-thread" && !followUp
      ? { sessionPolicy: "fresh-each-run" }
      : {}),
    // The host checks again that the thread coordinates and keeps it.
    ...(input.playbookName !== undefined &&
    input.mode === THREAD_ROUTE.checkout &&
    targetPolicy === "same-thread"
      ? { playbookName: input.playbookName }
      : {}),
  };
  try {
    return { kind: "valid", draft: decodeAutomationThreadDefinitionDraft(candidate) };
  } catch {
    return invalidDraft([{ message: CONTRACT_ISSUE }]);
  }
}

function invalidDraft(
  fields: ReadonlyArray<AutomationDraftFieldIssue>,
): Extract<AutomationDraftBuildResult, { kind: "invalid" }> {
  return { kind: "invalid", issues: [...new Set(fields.map((issue) => issue.message))], fields };
}

/**
 * Client-side mirror of the server's definition policy: every selection must
 * name the same host, mode, and Project, and Work authority must carry the
 * shell and Git every folder turn holds, or the routine would never run. The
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
      input.mode === THREAD_ROUTE.folder &&
      !(authority.effective.shell && authority.effective.git)) ||
    // A Chat routine keeps Chat's authority: no folder, shell, or Git.
    (authority !== undefined &&
      input.mode === THREAD_ROUTE.text &&
      (authority.effective.filesystem ||
        authority.effective.shell ||
        authority.effective.git ||
        authority.effective.subagents));
  return mismatch ? [CONTRACT_ISSUE] : [];
}
