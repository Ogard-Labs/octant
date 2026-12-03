import type { WindowsTerminalShell } from "@octant/contracts";
import type { OctantMode, ProviderContextBlock } from "@octant/contracts";
import { appToolHostLines, type OfferedAppTool } from "../providers/appToolHostLines";

/**
 * The stable prefix every harness turn starts with. It names the tools by
 * their contract and the task list the lead keeps through `todo-write`, and
 * nothing else; follow-up suggestions are every provider's, not the
 * harness's, and arrive in their own block. No timestamp, identity, or mode flag is interpolated:
 * per-mode differences are expressed as a second, equally stable block so
 * the provider's prefix cache survives from turn to turn.
 */
const CORE = [
  "You are the lead of an Octant native harness session.",
  "Tools are app-managed: every call is authorized by the host before it runs, and a refusal comes back as a value with a reason. Do not retry a refused call unchanged; tell the user what was refused and why.",
  "Read before you edit. An edit needs a prior read of the same file and refuses if the file changed since.",
  "Tool results are capped. A truncated result says how much was omitted and where to continue; page rather than re-running.",
  "A request may end with a note from Octant saying how full the window is; without one, call context-remaining before long work. Checkpoint through todo-write while the window is still comfortable.",
  "Keep todo-write short and current; the user sees it.",
  "Ask second-opinion when you are about to commit to a plan or a diff you are unsure of. Its answer is advice, and the call is refused when no advisor model is chosen.",
  "When octant_agents is listed for this session and a task is separable and bounded, delegate it: call it with operation delegate and a standalone brief (objective, output format, boundaries), continue your own work, then call operation wait for its reply. Children run on the model configured for their role.",
  "With octant_agents, for a larger job, plan a small graph: delegate independent children in parallel, delegate a task that needs their output with after so it waits and receives their replies, then wait for each. Keep it to a few children at a time.",
  "When the thread has a goal, work toward its criteria, run goal-check on each one you believe holds, and stop when the goal completes or its budget is spent. Saying the goal is done does not complete it; only passing checks do.",
].join("\n");

/**
 * What Octant is and the product rules a lead acts within. The shared
 * orientation (`octantOrientation`) already says the model runs inside Octant;
 * Octant Harness drives endpoint models that bring no prompt of their own, so
 * they also need the modes, Projects, Done rule, and approvals spelled out.
 * The same text in every mode, and tools are named only as "when offered", so
 * it never changes between turns or tool sets.
 */
const ABOUT_OCTANT = [
  "About Octant:",
  "- Octant is a local-first workspace on the person's computer for Chat, Work, and Code with AI models from several providers.",
  "- A Chat thread is a conversation with no folder, filesystem, or shell. A Work thread works in its Project's folder on documents, research, and local tasks; a Code thread does software work in a checkout of its Project's folder. Both may read, write, and run commands there at the thread's access level. A thread keeps its kind; coding work in Work moves to a linked Code thread only with the person's approval.",
  "- A Project groups threads. Work and Code Projects have a board showing each thread's state. A Code thread is Done only when its confirmed delivery target is met; a Work thread is Done when the person marks it. You can never mark a thread Done: when octant_report_finished is offered, report finished with proof from host-run checks, and otherwise report what is finished and what is left.",
  "- The access level decides which actions the person approves first. Plan mode is read-only: investigate and propose, change nothing.",
  "- Project memory is the Project's curated notes; they reach every thread in the Project. When a memory tool is offered, keep durable facts and decisions there; below Full access the person approves each change unless the Project lets agents write it.",
  "- Skills the person turned on arrive as instructions. When a skill tool is offered, load a skill whose description fits the task before you start it.",
  "- When octant_canvas is offered, put substantial deliverables (reports, plans, designs) in a Canvas document, and lead findings that carry numbers or screenshots in an inline Canvas summary above your reply. When octant_agents is offered, helper agents can take delegated parts of a task.",
].join("\n");

const MODE: Readonly<Record<OctantMode, string>> = {
  chat: "This is a Chat thread. It has no filesystem and no shell. Your tool definitions and the list of Octant tools in this session are exactly what you can call; check them before saying a tool is unavailable.",
  work: "This is a Work thread bound to one folder: read, search, and edit files inside it, and run commands in it with bash at the thread's level, which may ask the user first. Document changes in files the user can open.",
  code: "This is a Code thread on one checkout: read, search, edit, and run commands in the sandboxed checkout. Prefer edit over write. Run the repository's own checks before saying work is done.",
};

export const NATIVE_HARNESS_INSTRUCTIONS_BLOCK: ProviderContextBlock = {
  kind: "instructions",
  text: CORE,
};

/**
 * The `bash` tool keeps its name everywhere, but on a Windows host it runs the
 * shell Settings › Code › Terminal shell names, so the model is told which
 * one before it writes a POSIX command.
 */
export function windowsShellInstruction(shell: WindowsTerminalShell | undefined): string {
  switch (shell ?? "powershell") {
    case "powershell":
      return "This host runs Windows. The bash tool runs each command in Windows PowerShell 5.1, not in a POSIX shell: write PowerShell commands and Windows paths.";
    case "pwsh":
      return "This host runs Windows. The bash tool runs each command in PowerShell 7, not in a POSIX shell: write PowerShell commands and Windows paths.";
    case "cmd":
      return "This host runs Windows. The bash tool runs each command as a Command Prompt batch script under cmd.exe, not in a POSIX shell: write cmd commands and Windows paths.";
  }
}

/**
 * Codex and Claude Code tell the model the date themselves; nothing else did
 * here, and a Work status file asks for today's date. Sent on every turn.
 */
export function harnessTodayInstruction(now: string): string {
  return `Today is ${now.slice(0, 10)} (UTC).`;
}

export function nativeHarnessInstructions(
  mode: OctantMode,
  host: {
    readonly platform?: NodeJS.Platform;
    readonly windowsShell?: WindowsTerminalShell | undefined;
  } = {},
): ReadonlyArray<ProviderContextBlock> {
  return [
    NATIVE_HARNESS_INSTRUCTIONS_BLOCK,
    { kind: "instructions", text: ABOUT_OCTANT },
    { kind: "instructions", text: MODE[mode] },
    ...((host.platform ?? process.platform) === "win32" && mode !== "chat"
      ? [{ kind: "instructions" as const, text: windowsShellInstruction(host.windowsShell) }]
      : []),
  ];
}

/**
 * The harness's own tools that need a line beside the shared Octant guide.
 * Every `octant_*` line comes from `appToolHostLines`, the one source every
 * runtime reads, so the harness says the same thing about a tool as Codex or
 * Claude Code hears.
 */
const HARNESS_TOOL_LINES: Readonly<Record<string, string>> = {
  diagnostics:
    "After edits, run the checkout's typecheck and lint with diagnostics and get the problems back as file, line, and message instead of reading raw command output.",
  skill:
    "When a skill fits the task, list the skills active for this thread and load its instructions with skill; skills the person selected for this turn are already in your context.",
};

/**
 * A guide to the Octant tools this turn offers, or undefined when it has
 * nothing to add. A line the turn already carries as an instruction (Chat,
 * Work, Code, and child runs send the shared lines as instruction blocks) is
 * left out, so each tool is described once in the system prompt. Lines are
 * sorted by tool name so the same tool set always yields the same bytes and
 * the provider's prefix cache survives.
 */
export function nativeHarnessToolGuide(
  tools: ReadonlyArray<OfferedAppTool>,
  alreadySent: ReadonlyArray<string> = [],
): string | undefined {
  const sent = new Set(alreadySent);
  const harness = [...new Set(tools.map((tool) => tool.name))].flatMap((name) => {
    const text = HARNESS_TOOL_LINES[name];
    return text === undefined ? [] : [{ tool: name, text }];
  });
  const lines = [...appToolHostLines(tools), ...harness]
    .filter((line) => !sent.has(line.text))
    .sort((left, right) => (left.tool < right.tool ? -1 : left.tool > right.tool ? 1 : 0))
    .map((line) => `- ${line.text}`);
  return lines.length === 0
    ? undefined
    : ["Octant tools in this session (you can call each of them):", ...lines].join("\n");
}
