/**
 * What kind of work a tool call is, read from the name the provider gave it.
 * Providers name the same act differently ("Bash", "shell", "command_execution"),
 * so the kind is a best reading and `other` is an honest answer: it draws the
 * generic tool mark and no count word of its own.
 */
export type ToolKind =
  | "command"
  | "read"
  | "edit"
  | "search"
  | "web"
  | "mcp"
  | "agent"
  | "artifact"
  | "other";

function compact(toolName: string): string {
  return toolName
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

export function toolKind(toolName: string): ToolKind {
  const given = toolName.trim().toLowerCase();
  // Octant's own tools stand on a server only to reach the provider; nothing
  // outside the app is called, so they are read by their own names.
  const raw = given.startsWith(OCTANT_SERVER) ? given.slice(OCTANT_SERVER.length) : given;
  if (ARTIFACT_TOOLS.has(raw)) return "artifact";
  const name = compact(raw);
  if (/^mcp[_ ]/.test(raw) || raw === "provider-tool") return "mcp";
  if (name.includes("web") || name.startsWith("fetch") || name.includes("browser")) return "web";
  if (name === "task" || name === "agent" || name.includes("subagent")) return "agent";
  if (
    name === "bash" ||
    name === "shell" ||
    name === "exec" ||
    name === "execute" ||
    name === "terminal" ||
    name.includes("command") ||
    name === "runcommand"
  ) {
    return "command";
  }
  if (name === "grep" || name === "glob" || name.includes("search") || name === "find") {
    return "search";
  }
  if (
    name === "read" ||
    name === "view" ||
    name === "cat" ||
    name === "readfile" ||
    name.startsWith("read")
  ) {
    return "read";
  }
  if (name.includes("edit") || name.includes("write") || name.includes("patch")) return "edit";
  if (name === "strreplace" || name === "createfile" || name === "deletefile") return "edit";
  if (name === "filechange" || name === "delete" || name === "move") return "edit";
  return "other";
}

/** The tools that make an artifact or an interactive visual, Claude's own included. */
const ARTIFACT_TOOLS: ReadonlySet<string> = new Set(["octant_canvas", "octant_html", "artifact"]);

const INTERNAL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;

/** Octant's own tools, as an agent calls them: `octant_threads`. */
const OCTANT_PREFIX = "octant_";
/** The server Octant's tools stand on in front of a provider that names it. */
const OCTANT_SERVER = "mcp__octant__";

/**
 * Octant's tools whose name, read as words, is not what the app calls the same
 * thing. Every other one is its own words: `octant_past_threads` is "Past
 * threads".
 */
const OCTANT_TOOL_NAMES: ReadonlyMap<string, string> = new Map([
  ["acp_fs_read_text_file", "Read file"],
  ["acp_fs_write_text_file", "Write file"],
  ["acp_terminal_create", "Run command"],
  ["acp_terminal_kill", "Stop command"],
  ["acp_terminal_output", "Command output"],
  ["acp_terminal_release", "Close command"],
  ["acp_terminal_wait_for_exit", "Wait for command"],
  ["android", "Android emulator"],
  ["apple", "Apple apps"],
  ["ask_thread", "Ask another thread"],
  ["ask_user", "Question for you"],
  ["canvas", "Artifact"],
  ["code", "Code lookup"],
  ["computer", "Computer use"],
  ["debug", "Run and debug"],
  ["github", "GitHub"],
  ["html", "Interactive visual"],
  ["look", "Look at image"],
  ["propose_routine", "Propose automation"],
  ["remember_person", "Remember about you"],
  ["routines", "Automations"],
  ["send_to_user", "Message to you"],
  ["side_chat_list_files", "List files"],
  ["side_chat_read_file", "Read file"],
  ["side_chat_search_files", "Search files"],
  ["submit_output", "Submit result"],
]);

function words(name: string): string {
  const spoken = name.replace(/[-_]+/g, " ").trim();
  return `${spoken.charAt(0).toUpperCase()}${spoken.slice(1)}`;
}

/**
 * The words a person reads for a tool. Octant's own tools have a plain name,
 * and a kebab-case name is one of the host's own internal kinds
 * ("provider-tool"), never a name a tool chose, so it is spoken as words. A
 * provider's tool Octant does not know keeps the name its provider gave it.
 */
export function toolDisplayName(toolName: string): string {
  const given = toolName.trim();
  const onServer = given.startsWith(OCTANT_SERVER) ? given.slice(OCTANT_SERVER.length) : given;
  if (onServer.startsWith(OCTANT_PREFIX) && onServer.length > OCTANT_PREFIX.length) {
    const own = onServer.slice(OCTANT_PREFIX.length);
    return OCTANT_TOOL_NAMES.get(own) ?? words(own);
  }
  // The two sidebar tools carry no prefix.
  if (onServer === "organize_threads" || onServer === "file_threads") return words(onServer);
  const name = INTERNAL_NAME.test(onServer) ? onServer : given;
  if (name.startsWith("mcp__")) {
    const [, server, ...tool] = name.split("__");
    if (server !== undefined && tool.length > 0) {
      return `${tool.join(" ").replace(/_/g, " ")} (${server})`;
    }
  }
  return INTERNAL_NAME.test(name) ? words(name) : name;
}

const counted = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

/** What a number of calls of one kind did. Files are the calls' own, counted once each. */
const DID: Readonly<Record<ToolKind, (count: number) => string>> = {
  command: (count) => `ran ${counted(count, "command", "commands")}`,
  read: (count) => `read ${counted(count, "file", "files")}`,
  edit: (count) => `edited ${counted(count, "file", "files")}`,
  search: (count) => `searched ${counted(count, "time", "times")}`,
  web: (count) => `made ${counted(count, "web request", "web requests")}`,
  mcp: (count) => `made ${counted(count, "connector call", "connector calls")}`,
  agent: (count) => `started ${counted(count, "agent", "agents")}`,
  artifact: () => "worked on an artifact",
  other: (count) => `used ${counted(count, "other tool", "other tools")}`,
};

/** A finished call, with the file it read or changed when its record names one. */
export interface FinishedToolCall {
  readonly toolName: string;
  readonly file?: string | undefined;
}

/**
 * What finished calls did, in the order each kind of work began: "Read 1 file,
 * edited 2, ran 1 command". A file read or changed twice is one file, and a
 * second count of files beside the first leaves the word out.
 */
export function finishedToolCallsSentence(calls: ReadonlyArray<FinishedToolCall>): string {
  const done = new Map<ToolKind, { readonly files: Set<string>; unnamed: number }>();
  for (const call of calls) {
    const kind = toolKind(call.toolName);
    const work = done.get(kind) ?? { files: new Set<string>(), unnamed: 0 };
    if (call.file === undefined) work.unnamed += 1;
    else work.files.add(call.file);
    done.set(kind, work);
  }
  let countsFiles = false;
  const parts = [...done].map(([kind, { files, unnamed }]) => {
    const count = files.size + unnamed;
    if (kind === "other" && done.size === 1) return `used ${counted(count, "tool", "tools")}`;
    const ofFiles = kind === "read" || kind === "edit";
    const short = ofFiles && countsFiles;
    countsFiles = ofFiles;
    return short ? `${kind === "read" ? "read" : "edited"} ${count}` : DID[kind](count);
  });
  const sentence = parts.join(", ");
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`;
}

/** The argument each kind of call is about, in the order providers name it. */
const PREVIEW_FIELDS: Readonly<Record<ToolKind, ReadonlyArray<string>>> = {
  command: ["command", "cmd", "script"],
  read: ["file_path", "filePath", "path", "file"],
  edit: ["file_path", "filePath", "path", "file"],
  search: ["pattern", "query", "glob", "path"],
  web: ["url", "query"],
  mcp: [],
  agent: ["description", "prompt"],
  artifact: ["title"],
  other: ["title"],
};

/** Raw JSON arguments, whole or cut at the journal's limit, and never a command such as `{ ls; }`. */
const RAW_ARGUMENTS = /^\s*\{\s*["}]/;

/**
 * The one argument a person reads when a call's summary is the provider's raw
 * JSON arguments (`{"command":"git status"}`); the JSON itself stays in the
 * row's detail.
 */
function argumentOf(kind: ToolKind, summary: string): string | undefined {
  const text = summary.trim();
  if (!text.startsWith("{")) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  const fields = new Map<string, unknown>(Object.entries(parsed));
  for (const field of PREVIEW_FIELDS[kind]) {
    const value = fields.get(field);
    if (typeof value === "string" && value.trim().length > 0) return value;
    if (Array.isArray(value) && value.every((part) => typeof part === "string")) {
      return value.join(" ");
    }
  }
  return undefined;
}

/**
 * What a call was asked to do, read from the raw JSON arguments a provider
 * journaled as its summary; absent when the summary is not such arguments.
 */
export function callArgument(toolName: string, summary: string): string | undefined {
  return argumentOf(toolKind(toolName), summary);
}

/** The mark a call carries in a row: the file's name, the command's first line, or the query. */
export function toolPreview(kind: ToolKind, summary: string | undefined): string | undefined {
  const argument = summary === undefined ? undefined : argumentOf(kind, summary);
  // Arguments that name nothing a person reads leave the row with the tool's name.
  const words = summary !== undefined && RAW_ARGUMENTS.test(summary) ? argument : summary;
  const line = words
    ?.split("\n")
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  if (line === undefined) return undefined;
  if (kind === "read" || kind === "edit") {
    const path = line.replace(/^[A-Za-z]+:\s+/, "");
    if (!/\s/.test(path) && path.includes("/")) return path.slice(path.lastIndexOf("/") + 1);
  }
  return line;
}

/** "Thought for 12s", or "Thought briefly" under a second. */
export function thinkingDurationLabel(durationMs: number | undefined): string {
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 0) return "Thinking";
  if (durationMs < 1_000) return "Thought briefly";
  const seconds = Math.round(durationMs / 1_000);
  if (seconds < 60) return `Thought for ${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `Thought for ${minutes}m` : `Thought for ${minutes}m ${rest}s`;
}

/** "420 ms", "3.2 s", "1 m 5 s" — a call's own duration, in meta ink. */
export function callDurationLabel(durationMs: number): string {
  if (durationMs < 1_000) return `${Math.max(0, Math.round(durationMs))} ms`;
  if (durationMs < 10_000) return `${(durationMs / 1_000).toFixed(1)} s`;
  const seconds = Math.round(durationMs / 1_000);
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} m ${seconds % 60} s`;
}

/** The compact form an inline suffix uses where a long label would wrap. */
function compactDuration(durationMs: number): string {
  if (durationMs < 1_000) return `${Math.max(0, Math.round(durationMs))}ms`;
  const seconds = Math.floor(durationMs / 1_000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 === 0 ? `${minutes}m` : `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
}

/**
 * A completed call's time as one inline suffix: the net run time alone, or
 * the person-facing wait beside it when a call paused on an approval.
 */
export function callTimingLabel(durationMs: number, waitedMs?: number): string {
  if (waitedMs === undefined || waitedMs <= 0) return callDurationLabel(durationMs);
  return `waited ${compactDuration(waitedMs)} · ran ${compactDuration(durationMs)}`;
}
