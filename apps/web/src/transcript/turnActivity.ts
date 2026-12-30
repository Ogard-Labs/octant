import type { ReviewDecision, ToolOutsideContentMark } from "@octant/contracts/shield";
import type {
  HarnessRetryNotice,
  ThreadPublishedPage,
  ThreadCanvasPreviewReceipt,
  ThreadConnectorAppReceipt,
  ThreadRoutineReceipt,
  ThreadSentMessageReceipts,
  ThreadToolStep,
} from "@octant/contracts";
import { completedCallDurationMs } from "@octant/domain/turn-activity-timing";
import { toolDisplayName, toolKind } from "@octant/domain/tool-kinds";

/**
 * What a running turn is doing, beyond the message it is writing.
 *
 * The host journals tool calls, task progress, and the reasoning channel; the
 * transcript folds them into per-turn rows so a long turn reads as work in
 * progress rather than a silent "Thinking…". Rows are keyed by the host's own
 * ids, so a repeated event updates a row rather than appending one.
 */
export type TurnActivityRow =
  | {
      readonly kind: "tool";
      readonly id: string;
      readonly toolName: string;
      readonly state: "started" | "running" | "completed" | "failed";
      /**
       * Latest journaled summary. The contract does not distinguish arguments
       * from output; this is a progress or result message, not captured tool I/O.
       */
      readonly summary?: string;
      /**
       * What the call was asked to do, as its start named it (a command's
       * line, a checkout-relative path), apart from the progress text above.
       */
      readonly argument?: string;
      /** A page the call published outside this host, such as a Claude artifact. */
      readonly published?: ThreadPublishedPage;
      /** The call's result brought outside content into the thread. */
      readonly outsideContent?: ToolOutsideContentMark;
      /** The routine the call created, shown as a receipt card under the turn. */
      readonly routine?: ThreadRoutineReceipt;
      /** The messages the call sent to other threads, each a line under the turn. */
      readonly sentMessages?: ThreadSentMessageReceipts;
      /** The Canvas version the call previewed, drawn inside the opened row. */
      readonly canvasPreview?: ThreadCanvasPreviewReceipt | undefined;
      /** The connector app the call's tool named, drawn under the row. */
      readonly connectorApp?: ThreadConnectorAppReceipt | undefined;
      /** How long the call ran, when the host recorded its start and end. */
      readonly durationMs?: number;
      /** The person-facing approval wait subtracted from `durationMs`, when any. */
      readonly waitedMs?: number;
      /** When the call started and ended, when the host recorded both. */
      readonly ran?: CallSpan;
      /** How much of the reply stood before the call, in UTF-8 bytes; see `placeReplySteps`. */
      readonly replyBytes?: number | undefined;
    }
  | {
      readonly kind: "task";
      readonly id: string;
      readonly state: "pending" | "running" | "waiting" | "completed" | "failed";
      readonly summary: string;
      /** The provider's wording while the task runs; shown only while the turn is running. */
      readonly runningSummary?: string;
      /** A task is the provider's restated plan, so it stands nowhere in the reply. */
      readonly replyBytes?: undefined;
    }
  | {
      /** An approval a reviewer answered, in the reviewer's own name: Octant Shield or the provider. */
      readonly kind: "review";
      readonly id: string;
      /** The call it answered, as the approval named it. */
      readonly summary: string;
      readonly decision: ReviewDecision;
      readonly replyBytes?: number | undefined;
    };

/**
 * A turn with no recorded steps. A turn whose subagents left no tool row (a
 * provider's own child seen only through its observations) is drawn with it,
 * so its subagents meet the same Reply detail level as any other turn's.
 */
export const NO_TURN_ACTIVITY: TurnActivity = { rows: [], reasoning: "" };

export interface TurnActivity {
  readonly rows: ReadonlyArray<TurnActivityRow>;
  /** Accumulated reasoning-channel text, in arrival order. */
  readonly reasoning: string;
  /** How long the reasoning channel ran, when the host recorded start and end times. */
  readonly reasoningMs?: number;
  /**
   * Whether the durable turn journaled more steps than the conversation page
   * carries back. Only replayed history can set this; a live turn is watched
   * event by event and misses nothing.
   */
  readonly truncated?: boolean;
  /**
   * How many calls past the tool-step limit got no row, when the host counted
   * them. Absent on a host that does not count, which is not the same as zero.
   */
  readonly skippedSteps?: number;
  /**
   * Paths the turn created or rewrote, in first-write order, from the host's
   * file-change events. Only a live turn reports them; replayed history keeps
   * tool and reasoning steps, so a reopened thread offers nothing here.
   */
  readonly writtenPaths?: ReadonlyArray<string>;
  /** The endpoint retry in progress, cleared by the next content or tool call, or the turn settling. */
  readonly retrying?: HarnessRetryNotice;
  /**
   * How many times the runtime started a turn by itself inside this one, to
   * act on background work the turn started. Absent when it never did.
   */
  readonly runtimeTurns?: number;
  /** How much of the reply a live turn has streamed, which places its next step. */
  readonly replyBytes?: number;
  /** The provider cleared its task list in this turn and has not written a new one. */
  readonly tasksCleared?: true;
}

export const EMPTY_TURN_ACTIVITY: TurnActivity = { rows: [], reasoning: "" };

/**
 * The tool rows of a folderless or folder turn, from the steps the host recorded for
 * it. Absent when the turn called no tool, so the group draws nothing.
 */
export function toolStepsActivity(
  steps: ReadonlyArray<ThreadToolStep> | undefined,
  truncated: boolean | undefined,
  reasoningMs?: number | undefined,
  skipped?: number | undefined,
): TurnActivity | undefined {
  if (steps === undefined || steps.length === 0) {
    return reasoningMs === undefined ? undefined : { rows: [], reasoning: "", reasoningMs };
  }
  return {
    rows: steps.map((step) =>
      step.shield !== undefined
        ? {
            kind: "review" as const,
            id: step.toolCallId,
            summary: step.summary ?? step.toolName,
            decision: step.shield,
            replyBytes: step.replyBytes,
          }
        : {
            kind: "tool" as const,
            id: step.toolCallId,
            toolName: step.toolName,
            state: step.state,
            ...(step.summary === undefined ? {} : { summary: step.summary }),
            ...(step.published === undefined ? {} : { published: step.published }),
            ...(step.outsideContent === undefined ? {} : { outsideContent: step.outsideContent }),
            ...(step.routine === undefined ? {} : { routine: step.routine }),
            ...(step.sentMessages === undefined ? {} : { sentMessages: step.sentMessages }),
            canvasPreview: step.canvasPreview,
            connectorApp: step.connectorApp,
            replyBytes: step.replyBytes,
            ...callTimingRowFields(step.timing),
          },
    ),
    reasoning: "",
    ...(reasoningMs === undefined ? {} : { reasoningMs }),
    ...(truncated === true ? { truncated: true } : {}),
    ...(truncated === true && skipped !== undefined ? { skippedSteps: skipped } : {}),
  };
}

/** The bounds of one call's run, as the host recorded them. */
export interface CallSpan {
  readonly startedAt: string;
  readonly endedAt: string;
}

/** The duration and attributed wait a step's timing gives the row; absent bounds give none. */
function callTimingRowFields(timing: ThreadToolStep["timing"]): {
  readonly durationMs?: number;
  readonly waitedMs?: number;
  readonly ran?: CallSpan;
} {
  const completed = completedCallDurationMs(timing);
  if (completed === undefined || timing === undefined) return {};
  return {
    durationMs: completed.durationMs,
    ran: { startedAt: timing.startedAt, endedAt: timing.endedAt },
    ...(completed.waitedMs === 0 ? {} : { waitedMs: completed.waitedMs }),
  };
}

/** How many rows are still open. */
export function activeRowCount(activity: TurnActivity): number {
  return activity.rows.filter((row) =>
    row.kind === "review"
      ? false
      : row.kind === "tool"
        ? row.state === "started" || row.state === "running"
        : row.state === "pending" || row.state === "running" || row.state === "waiting",
  ).length;
}

/** A decision, a failure or an unfinished call separates two runs of completed work. */
function canFold(row: TurnActivityRow): boolean {
  return (
    row.kind !== "review" &&
    row.state === "completed" &&
    !(row.kind === "tool" && row.outsideContent !== undefined)
  );
}

type SettledActivityItem =
  | { readonly kind: "row"; readonly row: TurnActivityRow }
  | {
      readonly kind: "fold";
      readonly first: TurnActivityRow;
      readonly rows: ReadonlyArray<TurnActivityRow>;
    };

export function settledActivityRuns(
  rows: ReadonlyArray<TurnActivityRow>,
): ReadonlyArray<SettledActivityItem> {
  const items: SettledActivityItem[] = [];
  let run: TurnActivityRow[] = [];
  for (const row of rows) {
    if (!canFold(row)) {
      items.push({ kind: "row", row });
      run = [];
      continue;
    }
    if (run.length === 0) items.push({ kind: "fold", first: row, rows: run });
    run.push(row);
  }
  return items;
}

/**
 * Whether a call changes files. The shared kinds know what each provider calls
 * that; a connector's tool is of one kind there whatever it does, so its name
 * is read here.
 */
function isFileEditToolName(toolName: string): boolean {
  const kind = toolKind(toolName);
  return kind === "edit" || (kind === "mcp" && /edit|write|patch/iu.test(toolName));
}

/** How many edits the turn made. A denied or failed write changed nothing. */
export function fileEditsIn(activity: TurnActivity): number {
  return activity.rows.filter(
    (row) => row.kind === "tool" && row.state === "completed" && isFileEditToolName(row.toolName),
  ).length;
}

/**
 * One quiet line for a settled turn's machinery, e.g. "12 tool calls · 4 files
 * edited". Empty when there is nothing to fold.
 */
export function settledTurnActivitySummary(activity: TurnActivity): string {
  const toolCalls = activity.rows.filter((row) => row.kind === "tool").length;
  const filesEdited = fileEditsIn(activity);
  const tasks = activity.rows.filter((row) => row.kind === "task").length;
  const thinking = activity.reasoning.trim().length > 0;
  const parts: string[] = [];
  if (toolCalls > 0) {
    parts.push(`${toolCalls} ${toolCalls === 1 ? "tool call" : "tool calls"}`);
  }
  if (filesEdited > 0) {
    parts.push(`${filesEdited} ${filesEdited === 1 ? "file edited" : "files edited"}`);
  }
  if (tasks > 0 && toolCalls === 0) {
    parts.push(`${tasks} ${tasks === 1 ? "task" : "tasks"}`);
  }
  if (thinking && (parts.length === 0 || (toolCalls === 0 && filesEdited === 0))) {
    parts.push("Thinking");
  }
  const runtimeTurns = activity.runtimeTurns ?? 0;
  if (runtimeTurns > 0) {
    parts.push(
      runtimeTurns === 1
        ? "Continued after background work"
        : `Continued ${runtimeTurns} times after background work`,
    );
  }
  return parts.join(" · ");
}

function runningTool(activity: TurnActivity | undefined) {
  if (activity === undefined) return undefined;
  for (let index = activity.rows.length - 1; index >= 0; index -= 1) {
    const row = activity.rows[index];
    if (row?.kind === "tool" && (row.state === "started" || row.state === "running")) {
      return row;
    }
  }
  return undefined;
}

export function runningStepTitle(activity: TurnActivity | undefined): string | undefined {
  const row = runningTool(activity);
  return row === undefined ? undefined : toolDisplayName(row.toolName).trim() || undefined;
}

export interface RunningCommand {
  readonly id: string;
  readonly turnStartedAt: string;
}

/** Only the newest running tool may take over the turn's clock. */
export function runningCommand(
  activity: TurnActivity | undefined,
  turnStartedAt: string | undefined,
): RunningCommand | undefined {
  if (turnStartedAt === undefined) return undefined;
  const row = runningTool(activity);
  return row !== undefined && toolKind(row.toolName) === "command"
    ? { id: row.id, turnStartedAt }
    : undefined;
}

export type ExploreKind = "read" | "search" | "list";

const EXPLORE_KINDS: Readonly<Record<string, ExploreKind>> = {
  read: "read",
  read_file: "read",
  readfile: "read",
  notebookread: "read",
  grep: "search",
  glob: "search",
  rg: "search",
  ripgrep: "search",
  file_search: "search",
  codebase_search: "search",
  search_files: "search",
  ls: "list",
  list_dir: "list",
  listdir: "list",
  list_files: "list",
  list_directory: "list",
};

/**
 * Whether a tool only looks (reads a file, searches files, lists a folder),
 * from the tool's name: the transcript holds no kind beside it. Only the
 * providers' known built-in names count; a generic name such as `search`, `list`
 * or `fetch` may be a tool with side effects, and a web read brings outside
 * content in, so those stay plain rows.
 */
export function exploreKind(toolName: string): ExploreKind | undefined {
  return EXPLORE_KINDS[
    toolName
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_")
  ];
}

export type ToolActivityRow = Extract<TurnActivityRow, { readonly kind: "tool" }>;

/**
 * A tool row that may fold into a run of looks: one that carries no card,
 * route, outside-content tag or app.
 */
function isExploreRow(row: TurnActivityRow): row is ToolActivityRow {
  return (
    row.kind === "tool" &&
    row.state === "completed" &&
    exploreKind(row.toolName) !== undefined &&
    row.published === undefined &&
    row.connectorApp === undefined &&
    row.routine === undefined &&
    row.outsideContent === undefined
  );
}

export type ActivityItem =
  | { readonly kind: "row"; readonly row: TurnActivityRow }
  | {
      readonly kind: "group";
      readonly id: string;
      readonly label: string;
      readonly rows: ReadonlyArray<ToolActivityRow>;
    };

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function exploreGroupLabel(rows: ReadonlyArray<ToolActivityRow>): string {
  const counts = { read: 0, search: 0, list: 0 };
  for (const row of rows) {
    const kind = exploreKind(row.toolName);
    if (kind !== undefined) counts[kind] += 1;
  }
  const segments: string[] = [];
  if (counts.read > 0) segments.push(`read ${plural(counts.read, "file", "files")}`);
  if (counts.search > 0) segments.push(`searched ${plural(counts.search, "time", "times")}`);
  if (counts.list > 0) segments.push(`listed ${plural(counts.list, "folder", "folders")}`);
  const line = segments.join(", ");
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}`;
}

/**
 * Runs of two or more consecutive read, search, and list calls become one
 * group; anything else, including a lone look, stays its own row, and any
 * other row ends the run.
 */
export function groupActivityRows(
  rows: ReadonlyArray<TurnActivityRow>,
): ReadonlyArray<ActivityItem> {
  const items: ActivityItem[] = [];
  let run: ToolActivityRow[] = [];
  const flush = () => {
    const first = run[0];
    if (first !== undefined && run.length >= 2) {
      items.push({
        kind: "group",
        id: `group:${first.id}`,
        label: exploreGroupLabel(run),
        rows: run,
      });
    } else {
      for (const row of run) items.push({ kind: "row", row });
    }
    run = [];
  };
  for (const row of rows) {
    if (isExploreRow(row)) {
      run.push(row);
    } else {
      flush();
      items.push({ kind: "row", row });
    }
  }
  flush();
  return items;
}
