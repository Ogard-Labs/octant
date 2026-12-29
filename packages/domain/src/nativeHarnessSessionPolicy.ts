import type {
  NativeHarnessAdvisorIntervention,
  NativeHarnessApproval,
  NativeHarnessApprovalId,
  NativeHarnessRouteDecision,
  NativeHarnessSessionStatus,
  NativeHarnessTodoItem,
} from "@octant/contracts";
import { printableText } from "./printableText";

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
  delegate: "Start an agent",
  "provider-action": "Take an action",
};

/** The class an agent asks under when its provider would change its access level. */
export const AGENT_LEVEL_CHANGE_CLASS = "child-level-change";

/**
 * What a provider asks to do, by its whole name for the call: Codex's, Claude
 * Code's, OpenCode's and Pi's own, and the kinds an ACP agent reports. A
 * connector's or an extension's tool can hold any word ("stripe_credit_customer",
 * "remote_command"), so nothing is read from a part of a name, and none here
 * holds the underscore OpenCode puts between a connector and its tool. A name
 * that can mean more than one act stays out: a search can be of the web, and
 * "delete" of a record.
 */
const PROVIDER_CALL_CLASSES: ReadonlyMap<string, string> = new Map(
  Object.entries({
    "child-command": ["bash", "shell", "command", "execute"],
    "child-file-read": ["read"],
    "child-file-change": ["edit", "write", "multiedit", "notebookedit", "file change", "move"],
    "child-file-search": ["glob", "grep", "find", "ls", "list"],
    "child-web": ["webfetch", "websearch", "fetch"],
    "child-agent": ["task", "agent"],
    // Codex's name for a request to reach the network or more folders.
    "child-wider-access": ["permissions"],
  }).flatMap(([approvalClass, names]) => names.map((name) => [name, approvalClass] as const)),
);

/** Names that tell no more than the question their class is titled with. */
const NAMES_IN_THE_QUESTION: ReadonlySet<string> = new Set([
  "bash",
  "shell",
  "command",
  "execute",
  "file change",
]);

/**
 * The class an agent's own provider asks under, by its name for the call. It
 * only words the card: no answer to an agent is remembered by class.
 */
export function agentProviderCallClass(tool: string): string {
  // Claude Code's name for a connector's tool is mcp__<connector>__<tool>.
  if (tool.startsWith("mcp__")) return "child-connector";
  return PROVIDER_CALL_CLASSES.get(tool.toLowerCase()) ?? "child-provider-action";
}

/**
 * What wants to happen where the call is none of the harness's own tools, by
 * the class the host asks under: what an agent's provider would do, or a tool
 * Octant gives a thread on any provider.
 */
const CLASS_QUESTIONS: ReadonlyMap<string, string> = new Map([
  ["child-command", "Run a shell command"],
  ["child-file-read", "Read files"],
  ["child-file-change", "Change files"],
  ["child-file-search", "Search the files"],
  ["child-web", "Use the web"],
  ["child-connector", "Use a connector"],
  ["child-agent", "Start an agent"],
  ["child-wider-access", "Get wider access"],
  [AGENT_LEVEL_CHANGE_CLASS, "Change its access level"],
  ["child-terminal", "Use the terminal"],
  ["child-debug", "Debug a program"],
  ["child-computer", "Control an app"],
  ["child-device", "Use a device"],
  ["shell-commands", "Run a shell command"],
  ["terminal", "Use the terminal"],
  ["threads.manage", "Manage threads"],
  ["routines.manage", "Manage automations"],
  ["workflows.manage", "Run a workflow"],
  ["agents.delegate", "Start an agent"],
  ["agents.answer", "Answer an agent"],
  ["documents.read", "Read a document"],
  ["documents.replace", "Change a document"],
  ["visual.preview-assets", "Load files from the web"],
]);

/** Every question a card can be titled with, for a surface that translates them. */
export const NATIVE_HARNESS_APPROVAL_QUESTIONS: ReadonlyArray<string> = [
  ...new Set([...Object.values(TOOL_QUESTIONS), ...CLASS_QUESTIONS.values()]),
];

/** The question an approval's card is titled with. */
export function nativeHarnessApprovalQuestion(
  approval: Pick<NativeHarnessApproval, "toolName" | "approvalClass">,
): string {
  const { toolName, approvalClass } = approval;
  return (
    (toolName === "provider-action" ? CLASS_QUESTIONS.get(approvalClass) : undefined) ??
    TOOL_QUESTIONS[toolName]
  );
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

/**
 * The call itself: the host's summary, or the detail that keeps it whole where
 * the summary cut it. The name the host puts first goes where the card's
 * question says as much, so what is shown and copied is the command. Any other
 * name stays, since it may be all that tells whose tool it is. A mark that
 * would act on the reader's surface is written out, also from an older host.
 */
export function nativeHarnessApprovalCall(
  approval: Pick<NativeHarnessApproval, "toolName" | "summary" | "detail" | "approvalClass">,
): string {
  const { toolName, summary, detail = summary, approvalClass } = approval;
  const call = printableText(detail.startsWith(summary) ? detail : summary);
  if (toolName !== "provider-action") {
    return call.startsWith(`${toolName}: `) ? call.slice(toolName.length + 2) : call;
  }
  const [label, name = ""] = /^([a-z ]+)(?:: | · )/i.exec(call) ?? [];
  return label !== undefined &&
    NAMES_IN_THE_QUESTION.has(name.toLowerCase()) &&
    agentProviderCallClass(name) === approvalClass
    ? call.slice(label.length)
    : call;
}

/** The text that goes with the call, such as a message it would send; none where it is the call. */
export function nativeHarnessApprovalDetail(
  approval: Pick<NativeHarnessApproval, "summary" | "detail">,
): string | undefined {
  const { summary, detail } = approval;
  return detail === undefined || detail.startsWith(summary) ? undefined : printableText(detail);
}

/**
 * An approval in a line of its own, for a list or a record with no card around
 * it: the card's question, then the start of the call. The call alone may say
 * nothing there, such as the "y" an agent would type in a terminal.
 */
export function nativeHarnessApprovalLine(
  approval: Pick<NativeHarnessApproval, "toolName" | "summary" | "approvalClass">,
): string {
  const { toolName, summary, approvalClass } = approval;
  const call = nativeHarnessApprovalCall({ toolName, summary, approvalClass });
  return `${nativeHarnessApprovalQuestion(approval)}: ${call}`;
}
