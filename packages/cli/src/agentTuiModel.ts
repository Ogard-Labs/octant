import type {
  ApprovalOutsideContent,
  NativeHarnessApproval,
  NativeHarnessSessionView,
  ThreadGoal,
} from "@octant/contracts";
import { commandHostLines, readCommandHostNumbers } from "./agentHost";
import type { AgentThreadSnapshot } from "./agentThread";
import { isAbsolute, join } from "node:path";
import { BUILT_IN_THEME_PRESET_IDS, resolveThemePresetTokens } from "@octant/theme";
import {
  APPROVAL_OUTSIDE_CONTENT_REASON,
  describeSource,
  nativeHarnessStatusLabel,
  harnessRetryStatusText,
  sessionStatsInputOf,
  threadStatsLine,
  withoutFollowUpBlocks,
} from "@octant/domain";

/**
 * What the terminal UI shows, computed from the same thread and harness
 * views the app renders. Pure, so the screen only lays it out.
 */
export interface TuiPalette {
  readonly background: string;
  readonly surface: string;
  readonly border: string;
  readonly text: string;
  readonly textSecondary: string;
  readonly muted: string;
  readonly accent: string;
  readonly you: string;
  readonly success: string;
  readonly warning: string;
  readonly danger: string;
}

export type TuiThemeId = (typeof BUILT_IN_THEME_PRESET_IDS)[number];

export function isTuiThemeId(value: string): value is TuiThemeId {
  return (BUILT_IN_THEME_PRESET_IDS as ReadonlyArray<string>).includes(value);
}

/** The app's theme tokens, projected onto the handful of roles a terminal can show. */
export function paletteFor(themeId: TuiThemeId | undefined, mode: "light" | "dark"): TuiPalette {
  const tokens = resolveThemePresetTokens(themeId, mode);
  const token = (id: string, fallback: string) => tokens[id] ?? fallback;
  return {
    background: token("app-background", mode === "dark" ? "#151515" : "#fafaf9"),
    surface: token("workspace", mode === "dark" ? "#171717" : "#ffffff"),
    border: token("border", mode === "dark" ? "#2a2a2a" : "#e4e4e4"),
    text: token("text-primary", mode === "dark" ? "#f0f0f0" : "#1b1b1b"),
    textSecondary: token("text-secondary", mode === "dark" ? "#a3a3a3" : "#525252"),
    // Hints and the footer draw this ink dimmed, so it stays the secondary ink: the
    // terminal's dim takes it the step down that the meta ink is, and the meta ink
    // dimmed would fall far under the secondary text beside it.
    muted: token("text-secondary", mode === "dark" ? "#737373" : "#8a8a8a"),
    accent: token("accent", mode === "dark" ? "#d4b483" : "#8a6d3b"),
    you: token("palette-pink", "#d78fa5"),
    success: token("success-text", "#4ea36a"),
    warning: token("warning-text", "#c9a227"),
    danger: token("danger-text", "#d25f5f"),
  };
}

export interface TuiToolLine {
  readonly name: string;
  readonly summary: string;
  readonly status: "ok" | "refused" | "failed";
  readonly duration: string;
  /** A unified diff for an edit or write, the output tail for a command. */
  readonly detail?: string;
  readonly filetype?: string;
}

export interface TuiLeadActions {
  readonly toolCalls: number;
  readonly edits: number;
  readonly failed: number;
  readonly route: string;
  readonly model: string;
  readonly duration: string;
  readonly speed?: string;
  readonly stopReason: string;
  /** The last calls, newest last; `toolCalls` counts what came before too. */
  readonly tools: ReadonlyArray<TuiToolLine>;
}

export interface TuiTask {
  readonly title: string;
  readonly status: "pending" | "in-progress" | "blocked" | "completed" | "cancelled";
}

export function toolLines(
  calls: ReadonlyArray<{
    readonly name: string;
    readonly summary: string;
    readonly status: "ok" | "refused" | "failed";
    readonly durationMs: number;
    readonly detail?: string | undefined;
  }>,
): ReadonlyArray<TuiToolLine> {
  return calls.map((call) => {
    const summary = call.summary.startsWith(`${call.name}: `)
      ? call.summary.slice(call.name.length + 2)
      : call.summary === call.name
        ? ""
        : call.summary;
    const extension = /\.([a-z0-9]+)$/i.exec(summary)?.[1]?.toLowerCase();
    return {
      name: call.name,
      summary,
      status: call.status,
      duration: formatMs(call.durationMs),
      ...(call.detail === undefined ? {} : { detail: call.detail }),
      ...(extension === undefined ? {} : { filetype: FILETYPES[extension] ?? extension }),
    };
  });
}

const FILETYPES: Readonly<Record<string, string>> = {
  ts: "typescript",
  tsx: "tsx",
  js: "javascript",
  jsx: "jsx",
  md: "markdown",
  json: "json",
  css: "css",
  html: "html",
  py: "python",
  rs: "rust",
  go: "go",
  sh: "bash",
  yml: "yaml",
  yaml: "yaml",
};

export function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/**
 * The panel's content: the thread's open work items (current first, finished
 * ones counted in `finished`) and, apart from them, every task the lead listed
 * with its progress, since a finished lead task is still worth seeing.
 * `done` and `total` count both lists for the title.
 */
export function tasksFrom(
  thread: AgentThreadSnapshot | undefined,
  session?: Pick<NativeHarnessSessionView, "tasks"> | null,
): {
  readonly done: number;
  readonly total: number;
  readonly finished: number;
  readonly items: ReadonlyArray<TuiTask>;
  readonly lead: NonNullable<NativeHarnessSessionView["tasks"]>;
} {
  const work: ReadonlyArray<TuiTask> = [...(thread?.workItems ?? [])]
    .sort((a, b) => a.position - b.position)
    .map((item) => ({ title: item.title, status: item.status }));
  const lead = session?.tasks ?? [];
  const finished = work.filter((item) => item.status === "completed").length;
  const open = work.filter((item) => item.status !== "completed" && item.status !== "cancelled");
  return {
    done: finished + lead.filter((task) => task.status === "done").length,
    total: work.length + lead.length,
    finished,
    items: open,
    lead,
  };
}

export type TuiTranscriptEntry =
  | { readonly kind: "you"; readonly at: string; readonly text: string }
  | {
      readonly kind: "lead";
      readonly at: string;
      readonly text: string;
      readonly outcome: string;
      readonly failure?: string;
      readonly actions?: TuiLeadActions;
      /** Calls of a turn still running, newest last. */
      readonly live?: ReadonlyArray<TuiToolLine>;
    };

export function formatClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function formatDuration(startIso: string, endIso: string): string {
  const ms = new Date(endIso).getTime() - new Date(startIso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/**
 * The conversation as you / lead turns. Each lead turn carries the harness
 * record of the same turn when there is one: the records are appended once
 * per completed lead turn, so the last records line up with the last turns.
 */
export function transcriptFrom(
  thread: AgentThreadSnapshot | undefined,
  session: NativeHarnessSessionView | null | undefined,
): ReadonlyArray<TuiTranscriptEntry> {
  if (thread === undefined) return [];
  const records = session?.turns ?? [];
  const isDone = (outcome: string) =>
    outcome !== "queued" && outcome !== "streaming" && outcome !== "waiting";
  const completed = thread.turns.filter((turn) => isDone(turn.outcome));
  const offset = completed.length - records.length;
  const entries: TuiTranscriptEntry[] = [];
  let completedIndex = 0;
  const last = thread.turns.at(-1);
  for (const turn of thread.turns) {
    entries.push({ kind: "you", at: formatClock(turn.at), text: turn.prompt });
    const done = isDone(turn.outcome);
    const record = done ? records[completedIndex - offset] : undefined;
    if (done) completedIndex += 1;
    // Only the turn actually running owns the live calls; a queued one behind it does not.
    const live =
      !done && turn === last && session !== null && session !== undefined
        ? (session.activeTools ?? [])
        : [];
    entries.push({
      kind: "lead",
      at: formatClock(turn.replyAt),
      // The follow-ups the reply ends with are their own panel here, as chips
      // are in the app, so the block that carries them is not part of the text.
      text: withoutFollowUpBlocks(turn.reply, { streaming: !isDone(turn.outcome) }),
      outcome: turn.outcome,
      ...(turn.failure === undefined ? {} : { failure: turn.failure }),
      ...(record === undefined
        ? {}
        : {
            actions: {
              toolCalls: record.toolCalls,
              edits: (record.tools ?? []).filter(
                (call) => call.name === "edit" || call.name === "write",
              ).length,
              failed: (record.tools ?? []).filter((call) => call.status !== "ok").length,
              route: record.route.kind,
              model: "candidate" in record.route ? String(record.route.candidate.modelId) : "—",
              duration: formatDuration(record.startedAt, record.endedAt),
              ...(record.metrics?.decodeMs === undefined ||
              record.metrics.decodeOutputTokens === undefined
                ? {}
                : {
                    speed: `${record.metrics.precision === "approximate" ? "~" : ""}${Math.round((record.metrics.decodeOutputTokens * 1000) / record.metrics.decodeMs)} tok/s`,
                  }),
              stopReason: record.stopReason,
              tools: toolLines(record.tools ?? []),
            },
          }),
      ...(live.length === 0 ? {} : { live: toolLines(live) }),
    });
  }
  return entries;
}

/** One line for the footer: what the run is doing and what it has cost in turns. */
export function statusLineFrom(
  thread: AgentThreadSnapshot | undefined,
  session: NativeHarnessSessionView | null | undefined,
): string {
  const parts: string[] = [];
  if (session !== null && session !== undefined) {
    parts.push(nativeHarnessStatusLabel(session.session.status));
    parts.push(String(session.session.lead.modelId));
    parts.push(`${session.session.turnsRun} turns`);
    if (session.session.cutovers > 0) parts.push(`${session.session.cutovers} context cuts`);
    // The web composer, the session card, and the phone word these figures
    // from the same shared module: one the provider did not report is left
    // out rather than shown as zero.
    const stats = threadStatsLine(sessionStatsInputOf(session));
    if (stats.length > 0) parts.push(stats);
  } else if (thread !== undefined) {
    parts.push(thread.modelId);
    parts.push(
      thread.hasEarlier === true
        ? `newest ${thread.turns.length} turns`
        : `${thread.turns.length} turns`,
    );
  }
  return parts.join(" · ");
}

/** The retry line for the footer, in the same words as the thread. Absent when the turn is not waiting. */
export function retryFooterText(
  session: Pick<NativeHarnessSessionView, "retrying"> | null | undefined,
  nowMs: number,
): string | undefined {
  const notice = session?.retrying;
  if (notice === undefined) return undefined;
  return harnessRetryStatusText(notice, nowMs);
}

/** One line for the goal: its state, objective, and how many criteria an observed check met. */
export function describeAgentGoal(goal: ThreadGoal): string {
  const criteria = goal.criteria ?? [];
  const met = criteria.filter((criterion) => criterion.status === "met").length;
  const progress = criteria.length === 0 ? "" : ` · ${met} of ${criteria.length} criteria met`;
  return `Goal (${goal.status}): ${goal.objective}${progress}`;
}

/**
 * The goal and its ledger, one block per criterion: whether it holds, how it
 * is checked, and what the last check observed. Plain words and no colour, so
 * the same lines serve a piped command and the terminal panel. A screen with
 * little room asks for one page of criteria; the last line then says which
 * ones are shown and how to reach the rest.
 */
export function describeAgentGoalLedger(
  goal: ThreadGoal,
  page?: { readonly size: number; readonly number: number },
): ReadonlyArray<string> {
  const lines = [describeAgentGoal(goal)];
  const criteria = goal.criteria ?? [];
  const size = page === undefined ? Math.max(criteria.length, 1) : Math.max(page.size, 1);
  const pages = Math.max(Math.ceil(criteria.length / size), 1);
  const number = page === undefined ? 1 : Math.min(Math.max(page.number, 1), pages);
  const shown = criteria.slice((number - 1) * size, number * size);
  const width = Math.max(...criteria.map((criterion) => criterion.id.length), 0);
  const indent = "    ";
  for (const criterion of shown) {
    lines.push(
      `  ${criterion.status === "met" ? "met  " : "unmet"}  ${criterion.id.padEnd(width)}  ${criterion.text}`,
      `${indent}check: ${criterion.check ?? "confirmed by a person"}`,
      criterion.evidence === undefined
        ? `${indent}evidence: none yet`
        : `${indent}evidence (${criterion.evidence.kind}, ${criterion.evidence.observedAt}): ${criterion.evidence.summary}`,
    );
  }
  if (pages > 1) {
    const first = (number - 1) * size + 1;
    const last = first + shown.length - 1;
    lines.push(
      `criteria ${String(first)}-${String(last)} of ${String(criteria.length)} · /goal ${String(number === pages ? 1 : number + 1)} shows ${number === pages ? "the first page" : "the next page"}`,
    );
  }
  return lines;
}

/**
 * What `/goal` with no revision asks of the Goal panel: a bare `/goal` opens
 * the first page, or closes the panel when it is already open; `/goal 2` opens
 * that page and never closes it. Anything else is not a panel request.
 */
export function goalPanelRequest(
  argument: string,
  panelOpen: boolean,
): { readonly kind: "close" } | { readonly kind: "page"; readonly number: number } | undefined {
  if (argument.length === 0) return panelOpen ? { kind: "close" } : { kind: "page", number: 1 };
  return /^\d+$/.test(argument) ? { kind: "page", number: Number(argument) } : undefined;
}

/** How many criteria fit above the composer on a screen this tall: three lines each. */
export function goalPanelPageSize(terminalRows: number): number {
  return Math.max(Math.floor((terminalRows - 18) / 3), 1);
}

/** A checkpoint's default name: when it was marked, to the minute. */
export function defaultCheckpointLabel(now: Date = new Date()): string {
  return `Checkpoint ${now.toISOString().slice(0, 16).replace("T", " ")}`;
}

/**
 * The outside content note for the approval panel, which cannot scroll: a
 * taller panel is clipped while y still answers it. Sources run together on
 * wrapped lines, not one per row, so the panel stays short for the eight the
 * host may name. Times are left to the plain prompt and `--json`.
 */
export function approvalPanelOutsideContent(outsideContent: ApprovalOutsideContent): string {
  const named = outsideContent.sources.map(
    (source) => `${describeSource(source.sourceLabel)} (${source.ingestionCount}x)`,
  );
  const unnamed = outsideContent.sourceCount - outsideContent.sources.length;
  const more = unnamed <= 0 ? [] : [`and ${unnamed} more`];
  return [APPROVAL_OUTSIDE_CONTENT_REASON, [...named, ...more].join(" · ")]
    .filter((line) => line !== "")
    .join("\n");
}

/**
 * How many hosts the approval panel shows at once. The panel cannot scroll and
 * a taller one is clipped, which would hide hosts `y` still sends and the
 * line that says how to answer; a host list can hold 192 entries.
 */
export const APPROVAL_PANEL_HOST_ROWS = 8;

/** The page of a command's host list the approval panel shows, and what it leaves out. */
export interface ApprovalPanelHosts {
  /** One line per host on this page, numbered as in the whole list. */
  readonly rows: ReadonlyArray<string>;
  /** The page shown, clamped to the pages the list has. */
  readonly page: number;
  /**
   * For a list longer than one page: which hosts show, how many are ticked,
   * and the numbers of ticked hosts on other pages, so `y` never sends a host
   * the panel does not name.
   */
  readonly summary?: string;
}

/** Numbers as runs, `1–4, 9`, at most six runs before a count of the rest. */
function numberRuns(numbers: ReadonlyArray<number>): string {
  const runs: Array<[number, number]> = [];
  for (const number of numbers) {
    const last = runs.at(-1);
    if (last !== undefined && last[1] === number - 1) last[1] = number;
    else runs.push([number, number]);
  }
  const shown = runs
    .slice(0, 6)
    .map(([from, to]) => (from === to ? String(from) : `${String(from)}–${String(to)}`));
  return runs.length > 6
    ? `${shown.join(", ")} and ${String(runs.length - 6)} more runs`
    : shown.join(", ");
}

/**
 * The approval panel's view of a marked thread's command hosts: at most
 * `APPROVAL_PANEL_HOST_ROWS` rows, and for a longer list a summary of the
 * page, the ticked count, and the ticked hosts on other pages.
 */
export function approvalPanelHosts(
  approval: Pick<NativeHarnessApproval, "commandHosts">,
  ticked: ReadonlySet<number>,
  page: number,
): ApprovalPanelHosts {
  const hosts = approval.commandHosts ?? [];
  const pages = Math.max(1, Math.ceil(hosts.length / APPROVAL_PANEL_HOST_ROWS));
  const shown = Math.min(Math.max(0, page), pages - 1);
  const from = shown * APPROVAL_PANEL_HOST_ROWS;
  const to = Math.min(hosts.length, from + APPROVAL_PANEL_HOST_ROWS);
  const rows = commandHostLines(approval, ticked).slice(from, to);
  if (pages === 1) return { rows, page: shown };
  const elsewhere = [...ticked]
    .filter((index) => index < hosts.length && (index < from || index >= to))
    .sort((a, b) => a - b)
    .map((index) => index + 1);
  const tickedCount = [...ticked].filter((index) => index < hosts.length).length;
  return {
    rows,
    page: shown,
    summary: [
      `hosts ${String(from + 1)}–${String(to)} of ${String(hosts.length)}`,
      `${String(tickedCount)} ticked${elsewhere.length === 0 ? "" : `, also ${numberRuns(elsewhere)}`}`,
      "> next page · < previous",
    ].join(" · "),
  };
}

/** What a line typed while an approval waits does. */
export type TuiApprovalAnswer =
  | {
      readonly kind: "decide";
      readonly decision: "approve" | "approve-always" | "deny";
    }
  /** Hosts of a marked thread's command, ticked anew. */
  | { readonly kind: "tick"; readonly ticked: ReadonlySet<number> }
  /** Another page of a host list too long to show at once. */
  | { readonly kind: "page"; readonly step: 1 | -1 }
  | { readonly kind: "unknown" };

/**
 * Reads a line typed at the approval panel. `y`, `a`, and `n` decide, each
 * only when offered: `a` where the approval can be kept for the session, and
 * no `y` where it can only be kept. When the command lists hosts, numbers
 * toggle those hosts, `none` clears every tick, and `>` and `<` page through a
 * long list, so the person sees what `y` will send before sending it.
 */
export function readTuiApprovalAnswer(
  text: string,
  approval: Pick<NativeHarnessApproval, "commandHosts">,
  ticked: ReadonlySet<number>,
  sessionAnswer: "offered" | "only" | undefined,
): TuiApprovalAnswer {
  const lowered = text.trim().toLowerCase();
  if ((lowered === "y" || lowered === "yes") && sessionAnswer !== "only") {
    return { kind: "decide", decision: "approve" };
  }
  if ((lowered === "a" || lowered === "always") && sessionAnswer !== undefined) {
    return { kind: "decide", decision: "approve-always" };
  }
  if (lowered === "n" || lowered === "no") return { kind: "decide", decision: "deny" };
  const hosts = approval.commandHosts ?? [];
  if (hosts.length === 0) return { kind: "unknown" };
  if (lowered === ">") return { kind: "page", step: 1 };
  if (lowered === "<") return { kind: "page", step: -1 };
  const named = readCommandHostNumbers(lowered, hosts.length);
  if (named === undefined) return { kind: "unknown" };
  if (named.size === 0) return { kind: "tick", ticked: new Set() };
  const next = new Set(ticked);
  for (const index of named) {
    if (next.has(index)) next.delete(index);
    else next.add(index);
  }
  return { kind: "tick", ticked: next };
}

/**
 * The file an `@path` image mention attaches. An absolute path names its own
 * file. A relative one is read from the Project root, which a managed
 * worktree's folder is not: the host does not hand a worktree's image bytes
 * back, so a relative image there is refused rather than read from the
 * Project root's other version of it.
 */
export function mentionAttachmentPath(input: {
  readonly path: string;
  readonly filesRoot: string | undefined;
  readonly checkoutKind: string | undefined;
}):
  | { readonly kind: "path"; readonly path: string }
  | { readonly kind: "refused"; readonly message: string } {
  if (isAbsolute(input.path)) return { kind: "path", path: input.path };
  if (input.checkoutKind === "managed-worktree")
    return {
      kind: "refused",
      message: `${input.path}: give the image's full path; this thread works in its own worktree.`,
    };
  return {
    kind: "path",
    path: input.filesRoot === undefined ? input.path : join(input.filesRoot, input.path),
  };
}
