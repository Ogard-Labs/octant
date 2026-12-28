import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import type { ApprovalOutsideContent, ThreadExternalContentSource } from "@octant/contracts";
import { SHIELD_WATCHER_LABEL_WORDS, shieldWatcherLabelOfSource } from "./shieldWatcherPolicy";

/** What a source shows as when the host records a label nobody has named yet. */
export const UNNAMED_OUTSIDE_SOURCE = "Other outside content";

/**
 * Plain words for the source labels the host records. Its services write a
 * fixed label for what they bring in; an app-managed tool's successful result
 * is recorded under the tool's own name; an extension tool is recorded as one
 * label for all of them. A label with no words here shows as
 * {@link UNNAMED_OUTSIDE_SOURCE}, never as the raw identifier.
 */
const SOURCE_WORDS: Readonly<Record<string, string>> = {
  "agent-message": "A message from another agent",
  "browser-observation": "Pages seen in the browser",
  "browser-page": "A browser page sent as feedback, or the tools a page declares",
  canvas: "An artifact written by another thread",
  [THREAD_PROTOCOL.textBranch]: "The thread this was branched or restored from",
  "code-fork": "The thread this was forked or restored from",
  "follow-up": "The thread that suggested this one",
  "fork-merge-back": "Changes merged back from a fork",
  "github-issue": "A GitHub issue",
  "github-issues": "GitHub issues",
  "github-pull-requests": "GitHub pull requests",
  "github-projects": "GitHub projects",
  "github-pull-request": "A GitHub pull request",
  "github-search": "GitHub search results",
  "linear-issue": "A Linear issue",
  "linear-issues": "Linear issues",
  "linear-search": "Linear search results",
  "mcp-tool": "Results from connected tools",
  "planner-proposal": "The planner thread that proposed this one",
  "runtime-hosted-tool": "Tools the model's provider ran on its own servers",
  "runtime-web-fetch": "Web pages the provider fetched with its own tools",
  "runtime-web-search": "Web searches the provider ran with its own tools",
  "product-feedback-comment": "A comment sent as feedback",
  "pull-request-review": "A second-model pull request review",
  "sibling-thread": "Other threads in this Project",
  "side-chat": "The thread this side chat is about",
  "side-task-report": "A side task's report",
  "simulator-screen": "A simulator screen sent as feedback",
  "subagent-result": "A subagent's result",
  "thread-mention": "A thread mentioned in a message",
  octant_agents: "Results from helper agents",
  octant_ask_thread: "A reply from another thread",
  octant_android: "The Android emulator",
  octant_apple: "Apple builds, the iOS Simulator, and paired devices",
  octant_browser: "Pages seen in the browser",
  octant_canvas: "An artifact document",
  octant_computer: "Apps on your desktop",
  octant_create_image: "A generated image",
  octant_github: "GitHub issues, pull requests, projects and searches",
  octant_linear: "Linear issues and searches",
  octant_offer_side_task: "A side task offer",
  octant_propose_routine: "A proposed routine",
  octant_pull_request: "This thread's pull request and its CI logs",
  octant_report_finished: "Finished-with-proof checks",
  octant_routines: "Routines and their runs",
  octant_side_chat_list_files: "Files listed for a side chat",
  octant_side_chat_read_file: "A file read for a side chat",
  octant_side_chat_search_files: "A file search for a side chat",
  octant_terminal: "Terminal output",
  octant_threads: "The Project's work board",
  // Chat search's name before it became `web-search`, kept so a label
  // journaled under it still reads.
  octant_web_research: "Web research",
  octant_zen: "Results from the Zen assistant",
  // Tools since folded into `octant_threads`, `octant_offer_side_task`, and
  // `octant_ask_thread`. No turn is offered them any more, but marks recorded
  // under their names stay in the journal and still show in words.
  octant_agent_message: "A message from another agent",
  octant_board: "The Project's work board",
  octant_propose_thread: "A proposed thread",
  octant_thread_message: "A reply from another thread",
  // The harness's own tools. Only some bring in outside content, but a name
  // the catalog does not know taints, so each has words.
  read: "Files read",
  grep: "File searches",
  glob: "File listings",
  bash: "Command output",
  edit: "File edits",
  write: "File writes",
  "web-fetch": "Web pages",
  "web-search": "Web search results",
  "todo-write": "The task list",
  "context-remaining": "The context estimate",
  "journal-lookup": "Earlier messages of this conversation",
  "second-opinion": "A second opinion from another model",
  // Retired: journals written while the harness offered `delegate` still name it.
  delegate: "A helper agent's reply",
  "ask-user": "Your answer to a question",
  goal: "The thread's goal",
  "goal-check": "A goal check",
  skill: "Skill instructions",
  diagnostics: "Typecheck and lint results",
};

// Earlier versions recorded each of the Zen assistant's seven tools under
// its own name; one prefix keeps those journaled labels readable.
const ZEN_PREFIX = "octant_zen_";
// A synced artifact's label names the computer it came from, in words.
const SYNCED_PREFIX = "Synced from ";

export function describeSource(label: string): string {
  const named = Object.hasOwn(SOURCE_WORDS, label) ? SOURCE_WORDS[label] : undefined;
  if (named !== undefined) return named;
  const watched = shieldWatcherLabelOfSource(label);
  if (watched !== undefined) return `Octant Shield found ${SHIELD_WATCHER_LABEL_WORDS[watched]}`;
  if (label.startsWith(ZEN_PREFIX)) return "Results from the Zen assistant";
  if (label.startsWith(SYNCED_PREFIX))
    return `An artifact synced from ${label.slice(SYNCED_PREFIX.length)}`;
  return UNNAMED_OUTSIDE_SOURCE;
}

/**
 * How many times a source was read and when, in words. `formatTime` turns a
 * recorded time into the client's own wording; a time it cannot read is left
 * out rather than shown raw.
 */
export function describeOutsideContentReads(
  source: ThreadExternalContentSource,
  formatTime: (at: string | undefined) => string | undefined,
): string {
  const reads = source.ingestionCount === 1 ? "Read once" : `Read ${source.ingestionCount} times`;
  const first = formatTime(source.firstIngestedAt);
  const last = formatTime(source.lastIngestedAt);
  if (first === undefined && last === undefined) return reads;
  if (source.ingestionCount === 1 || first === last) return `${reads}, ${last ?? first}`;
  return [
    reads,
    first === undefined ? undefined : `first ${first}`,
    last === undefined ? undefined : `last ${last}`,
  ]
    .filter((part) => part !== undefined)
    .join(", ");
}

export const APPROVAL_OUTSIDE_CONTENT_REASON =
  "This thread took in outside content, so this call is approved once. Check that it is something you asked for.";

/**
 * The words every approval prompt shows ahead of its answer controls when the
 * thread is marked: why it asks, each source that marked the thread, and how
 * many more the list leaves out. One definition so the web, phone and
 * terminal prompts cannot say different things.
 */
export function approvalOutsideContentLines(
  outsideContent: ApprovalOutsideContent,
  formatTime: (at: string | undefined) => string | undefined,
): {
  readonly reason: string;
  readonly rows: ReadonlyArray<{
    readonly sourceLabel: string;
    readonly name: string;
    readonly reads: string;
  }>;
  readonly more: string | undefined;
} {
  const unnamed = outsideContent.sourceCount - outsideContent.sources.length;
  return {
    reason: APPROVAL_OUTSIDE_CONTENT_REASON,
    rows: outsideContent.sources.map((source) => ({
      sourceLabel: source.sourceLabel,
      name: describeSource(source.sourceLabel),
      reads: describeOutsideContentReads(source, formatTime),
    })),
    more:
      unnamed <= 0
        ? undefined
        : unnamed === 1
          ? "and 1 more source"
          : `and ${unnamed} more sources`,
  };
}
