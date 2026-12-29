import type {
  NativeHarnessAdvisorIntervention,
  NativeHarnessApproval,
  NativeHarnessApprovalId,
  NativeHarnessRouteDecision,
  NativeHarnessSessionStatus,
  NativeHarnessTodoItem,
} from "@octant/contracts";

/**
 * A harness session's status as every surface names it. One table, so the
 * app, the phone, and the terminal never describe the same state in three
 * different words.
 */
const LABELS: Readonly<Record<NativeHarnessSessionStatus, string>> = {
  idle: "Idle",
  running: "Working",
  "waiting-approval": "Permission",
  "paused-by-advisor": "Paused by the advisor",
  "paused-by-user": "Paused",
  "budget-limited": "Budget reached",
  failed: "Failed",
  "recovery-required": "Needs a check after restart",
};

export function nativeHarnessStatusLabel(status: NativeHarnessSessionStatus): string {
  return LABELS[status];
}

/** Whether the session holds new work until a person resumes it. */
export function nativeHarnessSessionHeld(status: NativeHarnessSessionStatus): boolean {
  return status !== "running" && status !== "idle";
}

const TASK_LABELS: Readonly<Record<NativeHarnessTodoItem["status"], string>> = {
  pending: "To do",
  "in-progress": "In progress",
  done: "Done",
};

/** A lead task's status as every surface names it. */
export function nativeHarnessTaskLabel(status: NativeHarnessTodoItem["status"]): string {
  return TASK_LABELS[status];
}

/** One routing decision as a line: the job, the slot it used, and the model it ran on. */
export function nativeHarnessRouteSentence(decision: NativeHarnessRouteDecision): string {
  const model = "candidate" in decision ? String(decision.candidate.modelId) : undefined;
  switch (decision.kind) {
    case "inherited-parent":
      return `${decision.job}: inherited parent model (${model})`;
    case "primary":
      return `${decision.job} → ${decision.slotId} (${model})`;
    case "failure-fallback":
      return `${decision.job} → ${decision.slotId}: fell back to ${model} after ${decision.reason}`;
    case "reverted-to-primary":
      return `${decision.job} → ${decision.slotId}: back on ${model}`;
    case "overflow-promotion":
      return `${decision.job} → ${decision.slotId}: promoted to ${model} for ${decision.requiredTokens} tokens`;
    case "unconfigured-slot":
      return `${decision.job}: slot ${decision.requestedSlotId} is not configured, ran on ${decision.slotId} (${model})`;
    case "unroutable":
      return `${decision.job} → ${decision.slotId}: no model (${decision.reason})`;
  }
}

/** What the advisor said when it stepped in: its instruction, its answer, or why it acted. */
export function nativeHarnessInterventionText(
  intervention: NativeHarnessAdvisorIntervention,
): string {
  switch (intervention.kind) {
    case "redirect":
      return intervention.instruction;
    case "second-opinion":
      return intervention.answer;
    case "cancel-turn":
    case "pause-run":
      return intervention.reason;
  }
}

/**
 * How often the session restarted from a summary. Absent when it never did,
 * since "0 times" tells a person nothing.
 */
export function nativeHarnessRestartsLabel(cutovers: number): string | undefined {
  if (cutovers === 0) return undefined;
  return cutovers === 1 ? "Once" : `${String(cutovers)} times`;
}

/**
 * What the call does, as the card's question puts it. The tool's own name
 * ("bash") and the approval class ("shell-commands") are the host's words;
 * a person reads what wants to happen.
 */
const TOOL_QUESTIONS: Readonly<Record<NativeHarnessApproval["toolName"], string>> = {
  read: "Read a file",
  grep: "Search the files",
  glob: "Find files",
  bash: "Run a shell command",
  edit: "Edit a file",
  write: "Write a file",
  "web-fetch": "Open a web page",
  "web-search": "Search the web",
  "todo-write": "Update its list of steps",
  "context-remaining": "Check the context left",
  "journal-lookup": "Read the thread's history",
  "second-opinion": "Ask another model",
  "ask-user": "Ask you a question",
  goal: "Set the thread's goal",
  "goal-check": "Check the thread's goal",
  skill: "Use a skill",
  diagnostics: "Read the code's problems",
  delegate: "Start a child run",
  "provider-action": "Run a provider action",
};

/** The question an approval's card is titled with. */
export function nativeHarnessApprovalQuestion(
  approval: Pick<NativeHarnessApproval, "toolName">,
): string {
  return TOOL_QUESTIONS[approval.toolName];
}

/** Why the card asks, by the kind of call the thread checks with the person first. */
const CLASS_REASONS: Readonly<Record<string, string>> = {
  "shell-commands": "This thread asks before it runs a command.",
  terminal: "This thread asks before it uses the terminal.",
  "network-access": "This thread asks before it reaches the network.",
};

/** The line under the question: why the thread asks, or that a child does. */
export function nativeHarnessApprovalReason(
  approval: Pick<NativeHarnessApproval, "approvalClass" | "source">,
): string {
  if (approval.source !== undefined) return "This agent asks before it does this.";
  return CLASS_REASONS[approval.approvalClass] ?? "This thread asks before it does this.";
}

/**
 * The answer for the whole session an approval can take: `offered` beside
 * Allow once, `only` in its place, or none. `host-only` is an approval this
 * device can deny and only the computer can allow. The lead's own ask can be kept
 * unless it covers one call. A child's takes only what the host marks, since
 * the child's own runtime keeps the answer.
 */
export function nativeHarnessApprovalSessionAnswer<Session extends string>(
  approval: Pick<NativeHarnessApproval, "id" | "source" | "singleUse">,
  approvalAnswers:
    | ReadonlyArray<{ readonly approvalId: NativeHarnessApprovalId; readonly session: Session }>
    | undefined,
): Session | "offered" | undefined {
  if (approval.singleUse === true) return undefined;
  if (approval.source === undefined) return "offered";
  return approvalAnswers?.find((entry) => entry.approvalId === approval.id)?.session;
}

/** The call itself: the host's summary without the tool name it starts with. */
export function nativeHarnessApprovalCall(
  approval: Pick<NativeHarnessApproval, "summary">,
): string {
  return approval.summary.replace(/^[a-z-]+: /, "");
}
