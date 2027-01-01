import { BROWSER_TOOL_HOST_LINE } from "@octant/plugin-host/browser-use";
import { COMPUTER_TOOL_HOST_LINE } from "@octant/plugin-host/computer-use";
import {
  CREATE_IMAGE_TOOL_HOST_LINE,
  CREATE_VIDEO_TOOL_HOST_LINE,
  LOOK_TOOL_HOST_LINE,
  NARRATE_TOOL_HOST_LINE,
  TRANSCRIBE_TOOL_HOST_LINE,
} from "@octant/plugin-host/media-tools";

/** One host line and the tool it describes, so a session without the tool leaves it out. */
export interface AppToolHostLine {
  readonly tool: string;
  readonly text: string;
}

/** What the guide reads of an offered tool: its name, and for `octant_threads` its operations. */
export interface OfferedAppTool {
  readonly name: string;
  readonly inputSchema?: unknown;
}

/**
 * When to reach for each first-party Octant tool, one line per tool. Every
 * runtime gets these same lines, Octant Harness and child runs included:
 * Codex and Claude Code bring their own shell, subagents, and habits, and an
 * endpoint model brings nothing, so without a line none of them knew when
 * Octant's tool is the one to use. A line says when, never how: operations,
 * arguments, and approvals live in the tool's description and its `help`. No
 * line may promise or deny an approval that differs by access level.
 */
const GUIDE_LINES: Readonly<Record<string, string>> = {
  octant_agents:
    "Unless asked to work alone, proactively delegate independent work in parallel for speed or quality when allowed. Prefer octant_agents for separate worktrees or another provider or model.",
  octant_android:
    "Boot and drive Android emulators with octant_android, which shows them in Octant's pane; never start an emulator window yourself.",
  octant_apple:
    "Build, test, run, and look at Apple apps with octant_apple, which shows the iOS Simulator in Octant's pane; never open Simulator.app or run open -a Simulator.",
  octant_ask_user: "Ask via octant_ask_user. For files, offer a written questionnaire answer.",
  octant_ask_thread:
    "To ask a mentioned thread without a folder for help, use octant_ask_thread and wait for its reply.",
  octant_browser: BROWSER_TOOL_HOST_LINE,
  octant_canvas:
    "When findings carry numbers, a trend, or a comparison, draw a chart, table, diagram or screenshots inline above your reply with octant_canvas. Keep reusable work as an artifact.",
  octant_code:
    "Ask the language server about a saved file with octant_code: its errors, where a name is defined, and where it is used.",
  octant_connectors:
    "Inspect why a connector is or isn't available on this thread, or suggest a Project connector override for review, with octant_connectors.",
  octant_computer: COMPUTER_TOOL_HOST_LINE,
  octant_create_image: CREATE_IMAGE_TOOL_HOST_LINE,
  octant_create_video: CREATE_VIDEO_TOOL_HOST_LINE,
  octant_credential:
    "When a registered operation or a saved command needs a credential the person holds, use octant_credential; you never see the value, and it is not a command runner.",
  octant_debug:
    "When you need breakpoints, stepping, or a stopped program's stack and variables, run the checkout's program under octant_debug.",
  octant_document: "Use octant_document for the selected region.",
  octant_environment:
    "Read host identity, linked hosts, and environment preferences, update preferences when asked, ask the person to link a computer, or forget one, with octant_environment.",
  octant_github:
    "Read, create, comment, close, or link the repository's GitHub issues with octant_github.",
  octant_html:
    "For an assessment, audit or review, show an octant_html scorecard, not an artifact or table. For an interactive comparison, calculator or mockup too: preview then render inline.",
  octant_linear:
    "Read, create, update, comment, or link this Project's Linear issues with octant_linear.",
  octant_look: LOOK_TOOL_HOST_LINE,
  octant_memory:
    "When the person states a durable fact, decision or convention about this Project that its future threads should retain, use octant_memory; keep transient task details in the current thread.",
  octant_narrate: NARRATE_TOOL_HOST_LINE,
  octant_navigator:
    "When the person wants one of their threads told something or stopped, or an app setting changed, ask them with octant_navigator; nothing happens until they confirm its card.",
  octant_offer_side_task:
    "When you notice work outside this request, offer it to the person with octant_offer_side_task instead of doing it.",
  octant_past_threads:
    "When the person refers to earlier work, search what Octant remembers of their earlier threads with octant_past_threads.",
  octant_projects:
    "List, read, create, update, archive, or clone Octant Projects with octant_projects.",
  octant_propose_plan:
    "With Plan access, submit your finished step-by-step plan with octant_propose_plan so the person can review and approve it before leaving Plan.",
  octant_propose_routine:
    "When something should run on a schedule or webhook, set up a routine with octant_propose_routine rather than a cron job or a loop.",
  octant_pull_request:
    "Use octant_pull_request to manage or watch PRs, resume after merge, inspect CI, and write review guides.",
  octant_remember_person:
    "When the person asks you to remember something about themself or how they work, save their exact words with octant_remember_person.",
  octant_report_finished:
    "Reproduce bugs, test end to end and capture UI screenshots before octant_report_finished. Explain blockers. Reporting checks leaves the thread open.",
  octant_playbooks:
    "As a coordinator, save a multi-step plan as a playbook and run it step by step with octant_playbooks; start each step's helper with octant_agents.",
  octant_request_secret:
    "For a login, token, OTP, PIN, pairing code, or sudo password only the person can give (including to sign in and test for them), open octant_request_secret instead of asking in chat or handing off; not for access you have.",
  octant_routines:
    "Manage Project routines and runs with octant_routines. Folder grants support resuming after a PR merges.",
  octant_send_to_user:
    "Show a verbatim Markdown message mid-turn (draft, code, question context, or heads-up before an external prompt) with octant_send_to_user; do not repeat it later.",
  octant_side_chat_list_files: "List parent files with octant_side_chat_list_files.",
  octant_side_chat_read_file: "Read a parent file with octant_side_chat_read_file.",
  octant_side_chat_search_files: "Search parent files with octant_side_chat_search_files.",
  octant_storage: "Use octant_storage for linked originals.",
  octant_submit_output:
    "Return structured JSON matching a requested outputSchema with octant_submit_output.",
  octant_terminal:
    "Use octant_terminal for long-running processes like dev servers and watchers so the person can see their output.",
  octant_theme:
    "Read Octant's themes and color roles, or restyle Octant when asked, with octant_theme.",
  octant_thread_repositories:
    "Use octant_thread_repositories for files and diffs in checkouts explicitly granted to this thread.",
  octant_threads:
    "See, search, message, launch, organize, configure, fork, queue, or inspect worktrees across threads with octant_threads. Link a thread in a reply as [title](octant:thread/<thread id>).",
  octant_transcribe: TRANSCRIBE_TOOL_HOST_LINE,
  octant_workflows:
    "Start, follow, signal or cancel this Project's enabled workflows, or validate a workflow file, with octant_workflows; write one with the writing-workflows skill.",
  octant_zen:
    "Read and arrange this Zen space with octant_zen: pin threads, add widgets, move elements.",
  organize_threads:
    "Inspect open sidebar threads and existing folders with organize_threads before proposing a folder grouping.",
  file_threads:
    "Propose organizing open sidebar threads into folders with file_threads; nothing moves until the person approves the card.",
};

/**
 * Two lines have a variant, each chosen by an operation the offered schema
 * lists, so the text changes only when the tool's definition does. A
 * coordinator's `octant_threads` also starts worker threads.
 */
const COORDINATOR_THREADS_LINE =
  "As this Project's coordinator, start worker threads with octant_threads, and see and message the Project's other threads with it. Link a thread in a reply as [title](octant:thread/<thread id>).";

/**
 * Where `octant_credential` takes thread secrets, a password manager's value is
 * asked for in Octant's card rather than read with the manager's own command
 * line: that command line's approval appears only on this computer's screen,
 * and the person may be at a paired device (maintainer decision, 2026-12-01).
 * Guidance only: nothing refuses or rewrites such a command.
 */
const THREAD_SECRETS_CREDENTIAL_LINE =
  "Use octant_credential run-with-secret with secrets from octant_request_secret (including password manager values like op read/op run), or run registered operations and saved commands.";

const READ_ONLY_PROJECTS_LINE = "List and read Octant Projects with octant_projects.";
const READ_ONLY_ENVIRONMENT_LINE =
  "Read host identity, linked hosts, and environment preferences with octant_environment.";
const READ_ONLY_THEME_LINE = "Read Octant's themes and color roles with octant_theme.";
const READ_ONLY_CONNECTORS_LINE =
  "Inspect why a connector is or isn't available on this thread with octant_connectors.";

function operationEnum(tool: OfferedAppTool): ReadonlyArray<unknown> | undefined {
  const schema = tool.inputSchema;
  if (typeof schema !== "object" || schema === null || !("properties" in schema)) return undefined;
  const properties = schema.properties;
  if (typeof properties !== "object" || properties === null || !("operation" in properties))
    return undefined;
  const property = properties.operation;
  if (typeof property !== "object" || property === null || !("enum" in property)) return undefined;
  return Array.isArray(property.enum) ? property.enum : undefined;
}

function offersOperation(tool: OfferedAppTool, operation: string): boolean {
  return operationEnum(tool)?.includes(operation) === true;
}

function lineFor(tool: OfferedAppTool): string | undefined {
  if (tool.name === "octant_threads" && offersOperation(tool, "start"))
    return COORDINATOR_THREADS_LINE;
  if (tool.name === "octant_credential" && offersOperation(tool, "run-with-secret"))
    return THREAD_SECRETS_CREDENTIAL_LINE;
  const operations = operationEnum(tool);
  if (operations !== undefined) {
    if (tool.name === "octant_projects" && !operations.includes("create"))
      return READ_ONLY_PROJECTS_LINE;
    if (tool.name === "octant_environment" && !operations.includes("update-preferences"))
      return READ_ONLY_ENVIRONMENT_LINE;
    if (tool.name === "octant_theme" && !operations.includes("set")) return READ_ONLY_THEME_LINE;
    if (tool.name === "octant_connectors" && !operations.includes("suggest"))
      return READ_ONLY_CONNECTORS_LINE;
  }
  return GUIDE_LINES[tool.name];
}

/**
 * The host lines a turn carries for the first-party tools it offers, one per
 * tool, sorted by name. A tool the turn does not offer gets no line, a turn
 * with no tools gets none, and third-party tools keep their own descriptions,
 * so the text changes only when the offered tools (or a coordinator's role)
 * do and the provider's cached prefix survives.
 */
export function appToolHostLines(
  definitions: ReadonlyArray<OfferedAppTool> | undefined,
): ReadonlyArray<AppToolHostLine> {
  const byName = new Map((definitions ?? []).map((definition) => [definition.name, definition]));
  return [...byName.values()]
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    .flatMap((tool) => {
      const text = lineFor(tool);
      return text === undefined ? [] : [{ tool: tool.name, text }];
    });
}
