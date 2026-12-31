import type { ThreadCanvasPreviewReceipt, ThreadToolCallRecord } from "@octant/contracts";
import {
  subagentRowsInWindow,
  ThreadSubagentsContext,
  TurnSubagentRows,
  type TurnSubagentWindow,
} from "../agents/threadSubagents";
import { isActiveAgentHierarchyStatus } from "../agents/buildAgentHierarchyModel";
import { buildSubagentRows, subagentStartedAt, type SubagentRow } from "../agents/subagentRows";
import { useSubagentProviders } from "../agents/subagentProviders";
import type { ToolOutsideContentMark } from "@octant/contracts/shield";
import { SHIELD_WATCHER_LABEL_WORDS } from "@octant/domain/shield-watcher-policy";
import { FolderlessRichText } from "../folderless/FolderlessRichText";
import {
  Bot,
  Brain,
  Check,
  ChevronRight,
  Circle,
  CircleHelp,
  Clock,
  Search,
  Shield,
  ShieldCheck,
  ShieldX,
  Wrench,
  X,
} from "../ui/icons";
import type { IconComponent } from "../ui/icons";
import {
  Fragment,
  lazy,
  memo,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type ToggleEvent,
} from "react";
import { ANSWERED_QUESTION_STEP, ANSWER_SEPARATOR } from "@octant/domain/answered-questions";
import { thinkingPreviewLine, useReplyDisclosures } from "./replyDetail";
import { useTranscriptDisplayMask } from "./displayMask";
import { RevealHiddenStepsContext } from "./revealHiddenSteps";
import { CoordinatorTranscriptContext } from "./CoordinatorQuietActivityGroup";
import { SentMessageLines } from "./SenderMessage";
import "./turn-activity-quiet.css";
import {
  callTimingLabel,
  countToolKinds,
  thinkingDurationLabel,
  toolCallsAccessibleName,
  toolDisplayName,
  toolKind,
  toolPreview,
  type ToolKind,
} from "@octant/domain/tool-kinds";
import {
  reviewVerdictWords,
  toolCallDenied,
  toolCallStopped,
} from "@octant/domain/turn-outcome-words";
import {
  ASK_PRESENTATION,
  NEEDS_YOU_PRESENTATION,
  type AskPresentationState,
} from "@octant/theme/status-presentation";
import { TOOL_KIND_ICONS } from "./toolKindIcons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { StateWord } from "../ui/StatusMark";
import { PublishedPageCard } from "./PublishedPageCard";
import { RoutineReceiptCard } from "./RoutineReceiptCard";
import { PublishedSnapshot } from "./PublishedSnapshot";
import { ToolStepSettingsContext } from "./toolStepSettings";
import { TurnElapsed } from "./TurnHeader";
import type { DesignRunRuntime } from "../canvas/blocks/designRunningFrame";
import type { ConnectorAppTurn } from "./ConnectorAppView";
import {
  settledActivityRuns,
  groupActivityRows,
  settledTurnActivitySummary,
  type ActivityItem,
  type RunningCommand,
  type TurnActivity,
  type TurnActivityRow,
} from "./turnActivity";
import { replySections, type ReplySection } from "@octant/domain/reply-sections";

/** The reply a turn wrote around its steps, and how its mode draws a stretch of it. */
export interface TurnReply {
  readonly text: string;
  readonly draw: (text: string, section: number) => ReactNode;
}

export interface TurnActivityRowsProps {
  readonly activity: TurnActivity;
  /**
   * The turn's reply, drawn between the steps where its words came. Absent
   * draws the steps alone.
   */
  readonly reply?: TurnReply | undefined;
  /**
   * What the turn's artifact calls made, drawn under the last of them, before
   * the words that follow. With no such call it stands above the last words.
   */
  readonly made?: ReactNode;
  readonly running: boolean;
  /**
   * What the card that holds the turn on the person asks. The turn's
   * unfinished calls wait with it, so they show the ask's mark and no running
   * clock.
   */
  readonly heldOn?: AskPresentationState | undefined;
  readonly liveCommand?: RunningCommand | undefined;
  /**
   * When true, runs of completed actions can fold. Pending work and diffs
   * remain visible.
   */
  readonly settled?: boolean;
  /**
   * How a published page's snapshot runs its script, by the tool call that
   * published it. Absent leaves such a snapshot unable to run here.
   */
  readonly publishedSnapshotRuntime?: (toolCallId: string) => DesignRunRuntime | undefined;
  /**
   * Reads this turn's kept tool-call records. Absent where a surface keeps
   * none (Code), and a tool row then shows its summary alone. Called when a
   * tool row is first opened, never before.
   */
  readonly toolCallRecords?: ToolCallRecordsReader;
  /**
   * The span of the thread this turn owns, so the subagents it started are
   * listed under its activity. Absent lists none.
   */
  readonly subagents?: TurnSubagentWindow;
  /**
   * Answers only lists the subagents still at work too. For a surface with no
   * line above its composer for what an idle thread waits on, as Chat has none:
   * there these rows are the only sign that work goes on after the reply.
   */
  readonly keepWorkingSubagents?: boolean;
  /**
   * Draws the Canvas version a preview call drew, inside its opened row.
   * Absent where the surface has no Canvas client; the row then shows its
   * summary alone.
   */
  readonly canvasPreview?: (preview: ThreadCanvasPreviewReceipt) => ReactNode;
  /**
   * The turn whose tool calls' kept apps are drawn under their rows. Absent
   * where a surface draws none; the row then shows its summary alone.
   */
  readonly connectorApps?: ConnectorAppTurn;
  /**
   * Reads every step the host kept for a turn whose page carried only the
   * first. Absent where the host cannot, and the note then says only that the
   * earliest steps were kept. Called when the person asks, never before.
   */
  readonly loadAllSteps?: () => Promise<TurnActivity>;
}

type AllStepsState =
  | { readonly status: "loading" }
  | { readonly status: "unavailable" }
  | { readonly status: "read"; readonly activity: TurnActivity };

/**
 * Says a turn kept only its earliest steps. With the host's count it reads
 * "64 of 100 steps kept"; without one, as it always did. The Settings link is
 * offered only where this window may change the limit.
 */
function TruncatedNote(props: {
  readonly activity: TurnActivity;
  readonly allSteps: AllStepsState | undefined;
  readonly onShowAll: (() => void) | undefined;
  readonly showAllRef: Ref<HTMLButtonElement>;
}) {
  const openSettings = useContext(ToolStepSettingsContext);
  const { activity } = props;
  const kept = activity.rows.length;
  const text =
    activity.skippedSteps === undefined
      ? "Earliest steps kept"
      : `${kept} of ${kept + activity.skippedSteps} steps kept`;
  // The link stays while it reads: unmounting it, or `disabled`, drops a
  // keyboard user's focus to the page body.
  const loading = props.allSteps?.status === "loading";
  return (
    <p className="turn-activity__truncated">
      {text}
      {props.onShowAll === undefined ? null : (
        <OctantButton
          aria-disabled={loading || undefined}
          onClick={loading ? undefined : props.onShowAll}
          ref={props.showAllRef}
          size="sm"
          type="button"
          variant="link"
        >
          Show all steps
        </OctantButton>
      )}
      {/* Mounted before it has words, or a screen reader may not announce them. */}
      <span role="status">
        {loading ? " · Loading steps" : null}
        {props.allSteps?.status === "unavailable" ? " · Could not load the steps" : null}
      </span>
      {openSettings === undefined ? null : (
        <OctantButton onClick={openSettings} size="sm" type="button" variant="link">
          Keep more in Settings
        </OctantButton>
      )}
    </p>
  );
}

/**
 * Loaded only when a turn holds a connector app, so the frame and its bridge
 * stay out of the window's initial load.
 */
const ConnectorAppView = lazy(() => import("./ConnectorAppView"));

/** Rejects when the records cannot be read from this window. */
export type ToolCallRecordsReader = () => Promise<ReadonlyArray<ThreadToolCallRecord>>;

type ToolCallRecordsState =
  | { readonly status: "loading" }
  | { readonly status: "unavailable" }
  | { readonly status: "read"; readonly records: ReadonlyArray<ThreadToolCallRecord> };

/** Expanded summaries are clipped to this many characters until the user asks for all of it. */
export const TOOL_SUMMARY_PREVIEW_LIMIT = 1_200;

/**
 * Collapsed accessible names clip a task summary here so a 2 KiB journaled
 * message does not become the disclosure's spoken name.
 */
export const ACCESSIBLE_SUMMARY_LIMIT = 120;

/** A row drawn as a disclosure: every row but Octant Shield's decisions. */
type DisclosureRow = Exclude<TurnActivityRow, { readonly kind: "review" }>;
type ReviewRow = Extract<TurnActivityRow, { readonly kind: "review" }>;

function unfinishedTool(row: DisclosureRow, settled: boolean): boolean {
  return settled && row.kind === "tool" && (row.state === "started" || row.state === "running");
}

/**
 * A call that Stop ended. The person asked for it, so the row is not drawn as
 * a failure: it read "failed" with a red mark and the host's sentence twice,
 * under a turn already marked as stopped.
 */
function stoppedTool(row: DisclosureRow): boolean {
  return row.kind === "tool" && toolCallStopped(row);
}

/** A call that was refused when it asked, so it never ran and did not fail. */
function deniedTool(row: DisclosureRow): boolean {
  return row.kind === "tool" && toolCallDenied(row);
}

/**
 * A call's timing in the meta ink, and "stopped" after it when Stop ended the
 * call. A denied call never ran, so the word stands alone.
 */
function callTimingLine(row: Extract<DisclosureRow, { readonly kind: "tool" }>): string {
  if (deniedTool(row)) return "Denied";
  // A call that took no time worth reading, and held no one up, names none: "0 ms".
  const timing =
    row.durationMs === undefined || (row.durationMs < 10 && (row.waitedMs ?? 0) <= 0)
      ? undefined
      : callTimingLabel(row.durationMs, row.waitedMs);
  if (!stoppedTool(row)) return timing ?? "";
  return timing === undefined ? "Stopped" : `${timing} · stopped`;
}

function outcomeLabel(row: DisclosureRow, settled = false): string {
  if (unfinishedTool(row, settled)) return "unfinished";
  if (stoppedTool(row)) return "stopped";
  if (deniedTool(row)) return "denied";
  switch (row.state) {
    // A started tool is running: the host journals "started" when the call
    // begins and "completed" or "failed" when the provider reports its end.
    // Before the end was journaled every finished tool read "queued" forever.
    case "started":
    case "running":
      return "running";
    case "pending":
      return "queued";
    case "waiting":
      return "waiting";
    case "completed":
      return "done";
    case "failed":
      return "failed";
  }
}

/**
 * The mark beside the state word: the same vocabulary the turn header uses,
 * so a running tool and a running turn spin the same way and a finished one
 * carries the same check.
 */
function outcomeIcon(row: DisclosureRow, settled: boolean): IconComponent | "running" | undefined {
  // A call Stop ended says so in words after its timing: an empty circle read
  // as waiting, and a stop square as an unticked checkbox. So does a denied one.
  if (stoppedTool(row) || deniedTool(row)) return undefined;
  if (unfinishedTool(row, settled)) return Circle;
  switch (row.state) {
    case "started":
    case "running":
      return "running";
    case "pending":
      return Circle;
    case "waiting":
      return Clock;
    case "completed":
      return Check;
    case "failed":
      return X;
  }
}

/** The status slot's mark: the one spinner while running, else the outcome's glyph. */
function StatusMark(props: { readonly icon: IconComponent | "running" | undefined }) {
  if (props.icon === undefined) return null;
  if (props.icon === "running") {
    return (
      <OctantSpinner
        className="turn-activity__status-icon turn-activity__status-icon--running"
        size={16}
      />
    );
  }
  const Icon = props.icon;
  return <Icon aria-hidden="true" className="turn-activity__status-icon" size={16} />;
}

/** The kinds a collapsed group names before it says "+n" for the rest. */
const GROUP_KINDS_SHOWN = 4;

function rowKindIcon(row: DisclosureRow): IconComponent {
  return row.kind === "tool" ? TOOL_KIND_ICONS[toolKind(row.toolName)] : Bot;
}

type PublishedToolRow = Extract<TurnActivityRow, { kind: "tool" }> & {
  readonly published: NonNullable<Extract<TurnActivityRow, { kind: "tool" }>["published"]>;
};

type RoutineToolRow = Extract<TurnActivityRow, { kind: "tool" }> & {
  readonly routine: NonNullable<Extract<TurnActivityRow, { kind: "tool" }>["routine"]>;
};

function rowKey(row: TurnActivityRow): string {
  return `${row.kind}:${row.id}`;
}

// Project before deriving folded file names, clipped summaries, accessible
// names and preview attributes. Never change a row or its record lookup id.
function displayRow(row: TurnActivityRow, mask: (text: string) => string): TurnActivityRow {
  if (row.kind === "tool") {
    return {
      ...row,
      ...(row.argument === undefined ? {} : { argument: mask(row.argument) }),
      ...(row.summary === undefined ? {} : { summary: mask(row.summary) }),
    };
  }
  if (row.kind === "review" && row.decision.reason !== undefined) {
    return {
      ...row,
      summary: mask(row.summary),
      decision: { ...row.decision, reason: mask(row.decision.reason) },
    };
  }
  return { ...row, summary: mask(row.summary) };
}

/** Disclosure ids beside the rows', which are always `kind:id` and cannot collide. */
const THINKING_ID = "thinking";

/** Only a file-like argument or summary belongs in a fold. A result such as
 * "Updated pane" and a command's output are not filenames. */
function activityFiles(rows: ReadonlyArray<TurnActivityRow>): string | undefined {
  const files = new Set<string>();
  for (const row of rows) {
    if (row.kind !== "tool") continue;
    const kind = toolKind(row.toolName);
    if (kind !== "read" && kind !== "edit") continue;
    const given = (row.argument ?? row.summary)?.trim();
    const path = given?.replace(/^[A-Za-z]+:\s+/, "");
    if (!path || /[\r\n]/.test(path)) continue;
    const name = path.split(/[\\/]/).at(-1);
    // An argument, or what follows "Read:", is a path even with spaces in it.
    const file = row.argument !== undefined || path !== given ? /^\S.*\.[\w-]+$/ : /^\S+\.[\w-]+$/;
    if (name && (name !== path || file.test(name))) files.add(name);
  }
  if (files.size === 0) return undefined;
  const rest = files.size > 2 ? ` +${files.size - 2}` : "";
  return [...files].slice(0, 2).join(", ") + rest;
}

function boundAccessibleSummary(text: string): string {
  if (text.length <= ACCESSIBLE_SUMMARY_LIMIT) return text;
  return `${text.slice(0, ACCESSIBLE_SUMMARY_LIMIT - 1)}…`;
}

function collapsedName(row: DisclosureRow): string {
  return row.kind === "tool" ? toolDisplayName(row.toolName) : row.summary;
}

function disclosureName(row: DisclosureRow, label: string, settled: boolean): string {
  const name = row.kind === "tool" ? label : boundAccessibleSummary(label);
  const outside =
    row.kind === "tool" && row.outsideContent !== undefined
      ? `, ${outsideContentText(row.outsideContent)}`
      : "";
  return `${name}, ${outcomeLabel(row, settled)}${outside}`;
}

function clipSummary(
  text: string,
  revealed: boolean,
): { readonly text: string; readonly clipped: boolean } {
  if (revealed || text.length <= TOOL_SUMMARY_PREVIEW_LIMIT) {
    return { text, clipped: false };
  }
  return { text: text.slice(0, TOOL_SUMMARY_PREVIEW_LIMIT), clipped: true };
}

function setHas(values: ReadonlySet<string>, id: string, present: boolean): ReadonlySet<string> {
  if (present === values.has(id)) return values;
  const next = new Set(values);
  if (present) next.add(id);
  else next.delete(id);
  return next;
}

/**
 * One assistant turn's machinery, folded so the reply can be read first.
 *
 * Each tool call and the thinking channel is its own native disclosure. Bodies
 * stay in the document while closed: in-page find can match them, and Chromium
 * expands the hit. Opening or closing one is remembered per row for as long as
 * this turn stays mounted and the Reply detail level is unchanged, so a
 * streaming state change does not collapse a row the user opened.
 *
 * Adjacent completed actions share a summary. A failure or request stays in
 * place between groups, so an approval-pending edit can still be judged.
 */
export const TurnActivityRows = memo(function TurnActivityRows(props: TurnActivityRowsProps) {
  // The outer fold is one of these choices too, so it is remembered on this
  // turn alone: expanding one settled turn must not re-fold another that the
  // user already opened.
  const disclosures = useReplyDisclosures();
  // A quiet level's hidden steps come back for Find, or when the person opens
  // the turn's "N steps hidden" line. The line's choice is one of this turn's
  // disclosures, so a change of level forgets it like the others: opened at
  // Failures only, the steps must not stay open after a switch to Answers only.
  const findOpen = useContext(RevealHiddenStepsContext);
  const stepsOpened = disclosures.isOpen(HIDDEN_STEPS_DISCLOSURE, false);
  const setStepsOpened = (open: boolean) => disclosures.choose(HIDDEN_STEPS_DISCLOSURE, open);
  const subagentRows = useTurnSubagentRows(props.subagents);
  const keepsSubagent =
    props.keepWorkingSubagents === true ? subagentFailedOrActive : subagentFailedOrWaiting;
  const [revealedSummaryIds, setRevealedSummaryIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [toolCallRecords, setToolCallRecords] = useState<ToolCallRecordsState>();
  const toolCallRecordById = useMemo(() => {
    if (toolCallRecords?.status !== "read") return undefined;
    return new Map(toolCallRecords.records.map((record) => [record.toolCallId, record] as const));
  }, [toolCallRecords]);
  const readRecords = props.toolCallRecords;
  // Held in a ref so a caller that passes a new function each render does not
  // read the records again on every render.
  const readRecordsRef = useRef(readRecords);
  readRecordsRef.current = readRecords;
  // One read serves every row of the turn. A row that settles reads again,
  // since its output is kept only when the call ends.
  const loadToolCallRecords = useCallback(() => {
    const read = readRecordsRef.current;
    if (read === undefined) return;
    setToolCallRecords((current) => current ?? { status: "loading" });
    read().then(
      (records) => setToolCallRecords({ status: "read", records }),
      () => setToolCallRecords({ status: "unavailable" }),
    );
  }, []);
  const [allSteps, setAllSteps] = useState<AllStepsState>();
  const loadAllStepsRef = useRef(props.loadAllSteps);
  loadAllStepsRef.current = props.loadAllSteps;
  const showAllRef = useRef<HTMLButtonElement>(null);
  const stepsRef = useRef<HTMLDivElement>(null);
  const focusStepsRef = useRef(false);
  const showAllSteps = useCallback(() => {
    const load = loadAllStepsRef.current;
    if (load === undefined) return;
    setAllSteps({ status: "loading" });
    load().then(
      (activity) => {
        // The link goes away with this read. Only focus still on it is moved;
        // a person who has gone elsewhere meanwhile stays there.
        focusStepsRef.current = document.activeElement === showAllRef.current;
        setAllSteps({ status: "read", activity });
      },
      () => setAllSteps({ status: "unavailable" }),
    );
  }, []);
  useLayoutEffect(() => {
    if (allSteps?.status !== "read" || !focusStepsRef.current) return;
    focusStepsRef.current = false;
    stepsRef.current?.focus({ preventScroll: true });
  }, [allSteps]);
  // What the keyboard lands on once the steps replace the link that read them.
  const stepsTarget =
    allSteps?.status === "read"
      ? ({ "aria-label": "Steps", role: "group", tabIndex: -1 } as const)
      : {};
  // The full read replaces the page's first steps once it arrives.
  const source = allSteps?.status === "read" ? allSteps.activity : props.activity;
  const mask = useTranscriptDisplayMask();
  const markdown = useTranscriptDisplayMask("markdown");
  const inCoordinator = useContext(CoordinatorTranscriptContext);
  const shown = mask ? source.rows.map((row) => displayRow(row, mask)) : source.rows;
  // What the person answered is theirs, not a call the agent made, so it is
  // drawn on its own and counted with nothing.
  const answered = shown.filter(isAnsweredQuestion);
  const activity =
    answered.length > 0
      ? { ...source, rows: shown.filter((row) => !isAnsweredQuestion(row)) }
      : mask
        ? { ...source, rows: shown }
        : source;
  const { running } = props;
  const { reply } = props;
  const replyText = reply?.text ?? "";
  const sections = useMemo(() => replySections(replyText, source.rows), [replyText, source.rows]);
  // The full read is a snapshot, so it is offered only once the turn has finished:
  // taken while the turn runs, it froze the steps and later tool calls never showed.
  const offerAllSteps =
    props.loadAllSteps !== undefined && !running && allSteps?.status !== "read"
      ? showAllSteps
      : undefined;
  const settled = props.settled === true;
  const hasRows = activity.rows.length > 0;
  const hasReasoning = activity.reasoning.trim().length > 0;
  // A host that counts reasoning without returning its text still draws the
  // measured row; the total is all the transcript may show.
  const hasReasoningTiming = !hasReasoning && activity.reasoningMs !== undefined;
  // A turn whose subagents left no tool row (a provider's own child seen only
  // through its observations) still lists them.
  const hides = disclosures.opening.hides;
  const words = (text: string, index: number) =>
    reply === undefined || text.trim() === "" ? null : reply.draw(text, index);
  if (
    !hasRows &&
    !hasReasoning &&
    !hasReasoningTiming &&
    answered.length === 0 &&
    hides === "nothing"
  ) {
    return (
      <>
        {props.subagents === undefined ? null : (
          <div className="turn-activity__card">
            <TurnSubagentRows rows={subagentRows} window={props.subagents} />
          </div>
        )}
        {props.made}
        {words(reply?.text ?? "", 0)}
      </>
    );
  }

  // At a quiet level the rows are drawn flat, never inside the settled fold,
  // so a kept failure or decision is always in sight. What the level hides is
  // counted into one line; opening it, or Find, shows every step flat too.
  const quiet = (() => {
    if (hides === "nothing") return undefined;
    const closedRows = quietActivityRows(activity.rows, hides, settled && !running);
    const thinkingHides = hides === "steps" && (hasReasoning || hasReasoningTiming);
    const keptSubagents = subagentRows.filter(keepsSubagent).length;
    const hiddenWhenClosed =
      activity.rows.length -
      closedRows.length +
      (thinkingHides ? 1 : 0) +
      (hides === "steps" ? subagentRows.length - keptSubagents : 0);
    const open = findOpen || stepsOpened || hiddenWhenClosed === 0;
    return {
      open,
      showThinking: open || !thinkingHides,
      subagents: !open && hides === "steps" ? ("kept" as const) : ("all" as const),
      hiddenWhenClosed,
      keptSubagents,
    };
  })();

  const { opening } = disclosures;
  const onToggle = (id: string) => (event: ToggleEvent<HTMLDetailsElement>) => {
    disclosures.choose(id, event.currentTarget.open);
  };

  const onSummaryKeyDown =
    (id: string, currentlyOpen: boolean) => (event: KeyboardEvent<HTMLElement>) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      disclosures.choose(id, !currentlyOpen);
    };

  const renderGroup = (item: Extract<ActivityItem, { readonly kind: "group" }>) => {
    // Preserve the choice made while each read still stood alone.
    const seeded =
      opening.toolCalls || item.rows.some((row) => disclosures.isOpen(rowKey(row), false));
    const groupOpen = disclosures.isOpen(item.id, seeded);
    return (
      <ExploreGroup
        key={item.id}
        item={item}
        onKeyDown={onSummaryKeyDown(item.id, groupOpen)}
        onToggle={onToggle(item.id)}
        open={groupOpen}
      >
        {item.rows.map((row) => renderDisclosure(row, groupOpen))}
      </ExploreGroup>
    );
  };

  /** Closed folds keep their text for Find, but must never start a connector app. */
  function renderDisclosure(row: TurnActivityRow, enclosingOpen: boolean) {
    const id = rowKey(row);
    if (row.kind === "review") return <ShieldReviewLine key={id} row={row} />;
    const connectorApps = props.connectorApps;
    const open = disclosures.isOpen(
      id,
      opening.toolDetail ||
        (row.state === "failed" && !stoppedTool(row) && !deniedTool(row)) ||
        row.state === "waiting",
    );
    // A fragment for every row, app or not, so a call that gains its app as
    // it finishes keeps its disclosure mounted.
    return (
      <Fragment key={id}>
        <ActivityDisclosure
          onKeyDown={onSummaryKeyDown(id, open)}
          onToggle={onToggle(id)}
          open={open}
          revealed={revealedSummaryIds.has(id)}
          {...(readRecords === undefined || row.kind !== "tool"
            ? {}
            : {
                records: toolCallRecords,
                recordById: toolCallRecordById,
                onLoadRecords: loadToolCallRecords,
              })}
          findOpen={findOpen}
          row={row}
          turnStartedAt={
            running &&
            props.heldOn === undefined &&
            row.kind === "tool" &&
            row.id === props.liveCommand?.id
              ? props.liveCommand.turnStartedAt
              : undefined
          }
          heldOn={running ? props.heldOn : undefined}
          settled={settled && !running}
          onReveal={() => setRevealedSummaryIds((current) => setHas(current, id, true))}
          {...(props.canvasPreview === undefined ? {} : { canvasPreview: props.canvasPreview })}
        />
        {!enclosingOpen ||
        row.kind !== "tool" ||
        row.connectorApp === undefined ||
        connectorApps === undefined ? null : (
          <Suspense fallback={null}>
            <ConnectorAppView turn={connectorApps} toolCallId={row.id} />
          </Suspense>
        )}
      </Fragment>
    );
  }

  const thinkingOpen = disclosures.isOpen(THINKING_ID, opening.thinking);
  const thinkingLabel = thinkingDurationLabel(activity.reasoningMs);
  const withholdReasoning = markdown !== undefined && running;
  const reasoning =
    !hasReasoning || withholdReasoning || thinkingOpen
      ? ""
      : (markdown?.(activity.reasoning) ?? activity.reasoning);
  const thinkingPreview =
    opening.thinkingPreview && !thinkingOpen
      ? thinkingPreviewLine(reasoning, markdown ? "plain" : "markdown")
      : "";
  const thinkingDisclosure = hasReasoning ? (
    <details
      className="turn-activity__disclosure turn-activity__disclosure--thinking"
      onToggle={onToggle(THINKING_ID)}
      open={thinkingOpen}
    >
      <summary
        aria-expanded={thinkingOpen}
        aria-label={thinkingLabel}
        onKeyDown={onSummaryKeyDown(THINKING_ID, thinkingOpen)}
        role="button"
      >
        <ChevronRight aria-hidden="true" className="turn-activity__chevron" size={16} />
        <Brain aria-hidden="true" className="turn-activity__kind-icon" size={16} />
        <span className="turn-activity__name">{thinkingLabel}</span>
        {/* Hidden from assistive technology: the button's name stays
            "Thinking", and the same words are read from the body once it
            opens. */}
        {thinkingPreview === "" ? null : (
          <span aria-hidden="true" className="turn-activity__preview">
            {thinkingPreview}
          </span>
        )}
      </summary>
      {/* While masked, no streamed prefix is safe even for Find. */}
      <div className="turn-activity__thinking-body">
        {thinkingOpen && !withholdReasoning ? (
          <FolderlessRichText body={activity.reasoning} />
        ) : (
          reasoning
        )}
      </div>
    </details>
  ) : hasReasoningTiming ? (
    // The measured total with no body: a plain row, never an empty disclosure
    // the person could open onto nothing.
    <div className="turn-activity__disclosure turn-activity__disclosure--thinking">
      <div className="turn-activity__thinking-timing">
        <Brain aria-hidden="true" className="turn-activity__kind-icon" size={16} />
        <span className="turn-activity__name">{thinkingLabel}</span>
      </div>
    </div>
  ) : null;

  // A message the quiet coordinator folds away: every receipt but a refused one.
  const foldRoutineReceipts = inCoordinator && quiet !== undefined && !quiet.open;
  const hiddenSentMessageCount = !foldRoutineReceipts
    ? 0
    : activity.rows
        .flatMap((row) => (row.kind === "tool" ? (row.sentMessages ?? []) : []))
        .filter((receipt) => receipt.state !== "refused").length;

  // A published page or a created automation is what the turn delivered, a
  // message to another thread is what it said elsewhere, and an answer is what
  // the person said, so each stays in view under its call at every level, even when the settled toolchain folds away
  // (in a quiet coordinator, successful routine worker delivery receipts fold
  // behind hidden steps while refused ones stay visible).
  const deliverablesOf = (rows: ReadonlyArray<TurnActivityRow>) => {
    const sentMessages = rows
      .flatMap((row) =>
        row.kind !== "tool" || row.sentMessages === undefined
          ? []
          : row.sentMessages.map((receipt, index) => ({ key: `${rowKey(row)}:${index}`, receipt })),
      )
      .filter(({ receipt }) => !foldRoutineReceipts || receipt.state === "refused");
    const routineRows = rows.filter(
      (row): row is RoutineToolRow => row.kind === "tool" && row.routine !== undefined,
    );
    const publishedPages = rows.filter(
      (row): row is PublishedToolRow => row.kind === "tool" && row.published !== undefined,
    );
    const answers = rows.filter(isAnsweredQuestion);
    if (answers.length + sentMessages.length + routineRows.length + publishedPages.length === 0) {
      return null;
    }
    return (
      <>
        <AnsweredQuestions rows={answers} />
        {sentMessages.length === 0 ? null : <SentMessageLines receipts={sentMessages} />}
        {routineRows.length === 0 ? null : (
          <ul aria-label="Created automations" className="turn-activity__routines">
            {routineRows.map((row) => (
              <li key={rowKey(row)}>
                <RoutineReceiptCard routine={row.routine} />
              </li>
            ))}
          </ul>
        )}
        {publishedPages.length === 0 ? null : (
          <ul aria-label="Published pages" className="turn-activity__published">
            {publishedPages.map((row) => (
              <li className="turn-activity__published-page" key={rowKey(row)}>
                <PublishedPageCard page={row.published} />
                {row.published.snapshot === undefined ? null : (
                  <PublishedSnapshot
                    snapshot={row.published.snapshot}
                    title={row.published.title ?? "Published page"}
                    {...withRuntime(props.publishedSnapshotRuntime?.(row.id))}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </>
    );
  };

  const hiddenStepsLine = (() => {
    if (quiet === undefined) return null;
    const total = quiet.hiddenWhenClosed + hiddenSentMessageCount;
    // A running turn at Answers only says what it does in its Working line.
    const offerHidden = !quiet.open && total > 0 && !(hides === "steps" && running);
    const offerHide = quiet.open && stepsOpened && !findOpen && total > 0;
    return !offerHidden && !offerHide ? null : (
      <OctantButton
        aria-expanded={offerHide}
        className="turn-activity__hidden-steps"
        onClick={() => setStepsOpened(offerHidden)}
        size="sm"
        type="button"
        variant="link"
      >
        {offerHide ? "Hide steps" : total === 1 ? "1 step hidden" : `${total} steps hidden`}
      </OctantButton>
    );
  })();

  const thinking = quiet === undefined || quiet.showThinking ? thinkingDisclosure : null;
  const subagentsDrawn =
    props.subagents !== undefined &&
    (quiet === undefined || quiet.subagents === "all"
      ? subagentRows.length > 0
      : quiet.keptSubagents > 0);
  const lastSectionWith = (kind: ToolKind) =>
    sections.findLastIndex((section) =>
      section.steps.some((row) => row.kind === "tool" && toolKind(row.toolName) === kind),
    );
  const firstStepsAt = Math.max(
    sections.findIndex((section) => section.steps.length > 0),
    0,
  );
  const listedSubagents =
    quiet?.subagents === "kept" ? subagentRows.filter(keepsSubagent) : subagentRows;
  const subagentsBySection = placeSubagents(listedSubagents, sections);
  const artifactAt = lastSectionWith("artifact");
  const madeAt = artifactAt === -1 ? sections.length - 1 : artifactAt;

  const drawRows = (rows: ReadonlyArray<TurnActivityRow>, passed: boolean) => {
    if (quiet !== undefined) {
      return (
        quiet.open || hides === "nothing"
          ? rows
          : quietActivityRows(rows, hides, settled && !running)
      ).map((row) => renderDisclosure(row, true));
    }
    // Words after them say these steps are over, so they fold there and then
    // rather than all at once under the reader when the turn ends.
    return (settled && !running) || passed
      ? settledActivityRuns(rows).map((item) =>
          item.kind === "row"
            ? renderDisclosure(item.row, true)
            : renderFold(item.rows, `fold:${rowKey(item.first)}`),
        )
      : groupActivityRows(rows).map((item) =>
          item.kind === "group" ? renderGroup(item) : renderDisclosure(item.row, true),
        );
  };

  const drawSteps = (section: ReplySection<TurnActivityRow>, index: number) => {
    const rows = mask ? section.steps.map((row) => displayRow(row, mask)) : section.steps;
    const drawn = drawRows(
      rows.filter((row) => !isAnsweredQuestion(row)),
      section.text.trim() !== "",
    );
    const line = index === 0 ? hiddenStepsLine : null;
    const note =
      index === firstStepsAt && activity.truncated === true && quiet?.open !== false ? (
        <TruncatedNote
          activity={activity}
          allSteps={allSteps}
          onShowAll={offerAllSteps}
          showAllRef={showAllRef}
        />
      ) : null;
    const thought = index === 0 ? thinking : null;
    const subagents = subagentsDrawn ? subagentsBySection.get(index) : undefined;
    const deliverables = deliverablesOf(rows);
    if (
      drawn.length === 0 &&
      line === null &&
      note === null &&
      thought === null &&
      subagents === undefined &&
      deliverables === null
    ) {
      return null;
    }
    return (
      <div
        className="turn-activity"
        {...(index === firstStepsAt ? { ref: stepsRef, ...stepsTarget } : {})}
        {...(running ? { "data-live": "true" } : {})}
      >
        {line}
        {note}
        <div className="turn-activity__card">
          {thought}
          {drawn}
          {subagents === undefined || props.subagents === undefined ? null : (
            <TurnSubagentRows rows={subagents} window={props.subagents} />
          )}
        </div>
        {deliverables}
      </div>
    );
  };

  function renderFold(rows: ReadonlyArray<TurnActivityRow>, id: string) {
    const toolNames = rows.flatMap((row) => (row.kind === "tool" ? [row.toolName] : []));
    const files = activityFiles(rows);
    const kindCounts = countToolKinds(toolNames);
    // One kind is all of the calls, counted already; the kind with no icon of
    // its own would only repeat the line's.
    const onlyKind = kindCounts.length === 1 ? kindCounts[0]?.kind : undefined;
    const summary = settledTurnActivitySummary({ rows, reasoning: "" });
    const groupName = toolNames.length === 0 ? summary : toolCallsAccessibleName(toolNames);
    const open = disclosures.isOpen(
      id,
      // A run of reads opened while it ran keeps open as its calls fold.
      opening.toolCalls ||
        rows.some(
          (row) =>
            disclosures.isOpen(rowKey(row), false) || disclosures.isOpen(`group:${row.id}`, false),
        ),
    );
    return (
      <details
        key={id}
        className="turn-activity__disclosure turn-activity__disclosure--toolchain"
        onToggle={onToggle(id)}
        open={open}
      >
        <summary
          aria-expanded={open}
          aria-label={groupName}
          aria-description={files}
          onKeyDown={onSummaryKeyDown(id, open)}
          role="button"
        >
          <ChevronRight aria-hidden="true" className="turn-activity__chevron" size={16} />
          <Wrench aria-hidden="true" className="turn-activity__kind-icon" size={16} />
          {kindCounts.length === 0 ? (
            <span className="turn-activity__name">{summary}</span>
          ) : (
            <span className="turn-activity__count">
              {toolNames.length} {toolNames.length === 1 ? "tool call" : "tool calls"}
            </span>
          )}
          {files === undefined ? null : (
            <span className="turn-activity__files" title={files}>
              {files}
            </span>
          )}
          {kindCounts.length === 0 || onlyKind === "other" ? null : (
            <span aria-hidden="true" className="turn-activity__name turn-activity__kinds">
              {kindCounts.slice(0, GROUP_KINDS_SHOWN).map(({ kind, count }) => {
                const Icon = TOOL_KIND_ICONS[kind];
                return (
                  <span className="turn-activity__kind-count" key={kind}>
                    <Icon className="turn-activity__kind-icon" size={16} />
                    {onlyKind === undefined ? count : null}
                  </span>
                );
              })}
              {kindCounts.length > GROUP_KINDS_SHOWN ? (
                <span className="turn-activity__kind-count">
                  +{kindCounts.length - GROUP_KINDS_SHOWN}
                </span>
              ) : null}
            </span>
          )}
          <span className="turn-activity__status" />
        </summary>
        <div className="turn-activity__toolchain">
          {rows.map((row) => renderDisclosure(row, open))}
        </div>
      </details>
    );
  }

  return (
    <>
      {sections.map((section, index) => (
        <Fragment key={index}>
          {drawSteps(section, index)}
          {index === madeAt ? props.made : null}
          {words(section.text, index)}
        </Fragment>
      ))}
    </>
  );
});

/**
 * A run of reads, searches, and listings as one row. Its rows stay inside,
 * opened by the Reply detail level the way the settled fold is: shut at Low,
 * listed at Medium and High.
 */
function ExploreGroup(props: {
  readonly item: Extract<ActivityItem, { readonly kind: "group" }>;
  readonly open: boolean;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  readonly onToggle: (event: ToggleEvent<HTMLDetailsElement>) => void;
  readonly children: ReactNode;
}) {
  const { item } = props;
  const open = props.open;
  return (
    <details
      className="turn-activity__disclosure turn-activity__disclosure--group"
      data-kind="group"
      data-state="completed"
      onToggle={props.onToggle}
      open={open}
    >
      <summary
        aria-expanded={open}
        aria-label={`${item.label}, done`}
        onKeyDown={props.onKeyDown}
        role="button"
      >
        <ChevronRight aria-hidden="true" className="turn-activity__chevron" size={16} />
        <Search aria-hidden="true" className="turn-activity__kind-icon" size={16} />
        <span className="turn-activity__name">{item.label}</span>
        <span className="turn-activity__status">
          <span className="visually-hidden turn-activity__outcome">done</span>
          <StatusMark icon={Check} />
        </span>
      </summary>
      <div className="turn-activity__toolchain">{props.children}</div>
    </details>
  );
}

function isAnsweredQuestion(row: TurnActivityRow): boolean {
  return row.kind === "tool" && row.toolName === ANSWERED_QUESTION_STEP;
}

/**
 * What the person answered in this turn, one line for each question. It stays
 * in view at every level: the card that asked is gone, and this is all the
 * thread keeps of it.
 */
function AnsweredQuestions(props: { readonly rows: ReadonlyArray<TurnActivityRow> }) {
  if (props.rows.length === 0) return null;
  return (
    <ul aria-label="Your answers" className="turn-activity__answers">
      {props.rows.flatMap((row) =>
        (row.kind === "tool" ? (row.summary ?? "").split("\n") : []).map((line, index) => {
          const [question, answer] = line.split(ANSWER_SEPARATOR);
          return (
            <li key={`${rowKey(row)}:${String(index)}`}>
              <CircleHelp aria-hidden="true" size={16} />
              <span>
                {question} {answer === undefined ? null : <strong>{answer}</strong>}
              </span>
            </li>
          );
        }),
      )}
    </ul>
  );
}

const SHIELD_VERDICT_ICONS = { allow: ShieldCheck, ask: Shield, deny: ShieldX } as const;

/**
 * One approval a reviewer answered: the call, its verdict, and why. Shield's
 * line names the rule or model that decided and how long it took; the
 * provider's names the risk grade it reported. Each is in its own name, never
 * the other's or the person's.
 */
function ShieldReviewLine(props: { readonly row: ReviewRow }) {
  const { decision, summary } = props.row;
  const word = reviewVerdictWords(decision);
  if (decision.reviewer === "provider") {
    const Icon = decision.verdict === "allow" ? ShieldCheck : ShieldX;
    const note = decision.reason ?? "";
    return (
      <div
        aria-label={`${word}: ${boundAccessibleSummary(summary)}. ${note}`.trimEnd()}
        className="turn-activity__review"
        data-verdict={decision.verdict}
        role="note"
      >
        <Icon aria-hidden="true" className="turn-activity__review-icon" size={16} />
        <span className="turn-activity__review-verdict">{word}</span>
        <span className="turn-activity__review-call" title={summary}>
          {summary}
        </span>
        <span className="turn-activity__review-reason" title={note}>
          {note}
        </span>
        {decision.riskLevel === undefined ? null : (
          <span className="turn-activity__outcome">{decision.riskLevel} risk</span>
        )}
      </div>
    );
  }
  const Icon = SHIELD_VERDICT_ICONS[decision.verdict];
  const decidedBy =
    decision.rule ??
    (decision.model === undefined ? decision.stage : String(decision.model.modelId));
  return (
    <div
      aria-label={`${word}: ${boundAccessibleSummary(summary)}. ${decision.reason}`}
      className="turn-activity__review"
      data-verdict={decision.verdict}
      role="note"
    >
      <Icon aria-hidden="true" className="turn-activity__review-icon" size={16} />
      <span className="turn-activity__review-verdict">{word}</span>
      <span className="turn-activity__review-call" title={summary}>
        {summary}
      </span>
      <span className="turn-activity__review-reason" title={decision.reason}>
        {decision.reason}
      </span>
      <span className="turn-activity__outcome">
        {decidedBy} · {String(decision.latencyMs)} ms
      </span>
    </div>
  );
}

/** A call that cannot go on before the person has answered. */
const HELD_CALL = { ...NEEDS_YOU_PRESENTATION, label: "Waiting for you" };

function ActivityDisclosure(props: {
  readonly row: DisclosureRow;
  readonly turnStartedAt?: string | undefined;
  readonly settled: boolean;
  readonly open: boolean;
  readonly revealed: boolean;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  readonly onToggle: (event: ToggleEvent<HTMLDetailsElement>) => void;
  readonly onReveal: () => void;
  /** Present on a tool row whose surface keeps tool-call records. */
  readonly records?: ToolCallRecordsState | undefined;
  readonly recordById?: ReadonlyMap<string, ThreadToolCallRecord> | undefined;
  readonly onLoadRecords?: () => void;
  readonly findOpen?: boolean;
  readonly canvasPreview?: (preview: ThreadCanvasPreviewReceipt) => ReactNode;
  readonly heldOn: AskPresentationState | undefined;
}) {
  const { row } = props;
  // A call held on the person's answer waits with the turn: it says so at the
  // row's end, with no spinner and no running timer.
  const held =
    props.heldOn !== undefined &&
    row.kind === "tool" &&
    (row.state === "started" || row.state === "running")
      ? ASK_PRESENTATION[props.heldOn]
      : undefined;
  const stateIcon = held === undefined ? outcomeIcon(row, props.settled) : undefined;
  const KindIcon = rowKindIcon(row);
  // The original tool name determines grouping, counts and which argument
  // becomes the preview. Only its label may be replaced.
  const mask = useTranscriptDisplayMask();
  const label = collapsedName(row);
  const name = mask && row.kind === "tool" ? mask(label) : label;
  const argument =
    row.kind === "tool" && !((stoppedTool(row) || deniedTool(row)) && row.argument === undefined)
      ? toolPreview(
          toolKind(row.toolName),
          row.argument ?? (row.summary === NOTHING_TO_SAY ? undefined : row.summary),
        )
      : undefined;
  // Extracting a JSON argument can decode text absent from the raw summary.
  const preview = mask && argument !== undefined ? mask(argument) : argument;
  const { onLoadRecords, open } = props;
  const state = row.state;
  useEffect(() => {
    if (open) onLoadRecords?.();
  }, [open, onLoadRecords, state]);
  return (
    <details
      className="turn-activity__disclosure"
      data-kind={row.kind}
      data-state={
        held !== undefined
          ? "waiting"
          : unfinishedTool(row, props.settled)
            ? "unfinished"
            : stoppedTool(row)
              ? "stopped"
              : deniedTool(row)
                ? "denied"
                : row.state
      }
      onToggle={props.onToggle}
      open={props.open}
    >
      <summary
        aria-expanded={props.open}
        aria-label={
          held !== undefined
            ? `${name}, needs you: ${held.label.toLowerCase()}`
            : disclosureName(row, name, props.settled)
        }
        onKeyDown={props.onKeyDown}
        role="button"
      >
        <ChevronRight aria-hidden="true" className="turn-activity__chevron" size={16} />
        <KindIcon aria-hidden="true" className="turn-activity__kind-icon" size={16} />
        <span className="turn-activity__name">{name}</span>
        {row.kind !== "tool" ? null : (
          // The words are drawn from the attribute, so the row's text stays its
          // name and the detail below stays the one place the summary is read.
          <span
            aria-hidden="true"
            className="turn-activity__preview turn-activity__preview--call"
            data-tool-kind={toolKind(row.toolName)}
            {...(preview === undefined ? {} : { "data-preview": preview, title: preview })}
          />
        )}
        {row.kind === "tool" && row.outsideContent !== undefined ? (
          <OutsideContentTag mark={row.outsideContent} />
        ) : null}
        {props.turnStartedAt !== undefined ? (
          <TurnElapsed startedAt={props.turnStartedAt} />
        ) : row.kind === "tool" &&
          (row.durationMs !== undefined || stoppedTool(row) || deniedTool(row)) ? (
          <span className="turn-activity__duration">{callTimingLine(row)}</span>
        ) : null}
        {held === undefined ? null : (
          <StateWord className="turn-activity__held" state={HELD_CALL} />
        )}
        {/* One reserved slot, so a row that finishes changes its mark and
            nothing beside it moves. The word is for assistive technology. */}
        <span className="turn-activity__status">
          <span className="visually-hidden turn-activity__outcome">
            {held === undefined ? outcomeLabel(row, props.settled) : held.label.toLowerCase()}
          </span>
          <StatusMark icon={stateIcon} />
        </span>
      </summary>
      <div className="turn-activity__body">
        {activityDetail(row, props)}
        {/* Read only once the row is opened, so a closed toolchain loads no
            Canvas. */}
        {props.open && row.kind === "tool" && row.canvasPreview !== undefined
          ? props.canvasPreview?.(row.canvasPreview)
          : null}
        {props.onLoadRecords === undefined ||
        (!props.open && !(props.findOpen === true && props.records?.status === "read")) ? null : (
          <ToolCallRecordDetail
            recordById={props.recordById}
            records={props.records}
            toolCallId={row.id}
          />
        )}
      </div>
    </details>
  );
}

/**
 * The mark on a tool row whose result brought outside content into the
 * thread, with what Octant Shield's Watcher found in it. At Full access it is
 * recorded only, so the tag stays quiet; elsewhere a finding is drawn in the
 * warning role.
 */
function OutsideContentTag(props: { readonly mark: ToolOutsideContentMark }) {
  const { labels, recordedOnly } = props.mark;
  const text = outsideContentText(props.mark);
  return (
    <span
      className="turn-activity__outside"
      data-found={labels.length > 0 ? "true" : "false"}
      data-quiet={recordedOnly === true || labels.length === 0 ? "true" : "false"}
      title={recordedOnly === true ? `${text}. Recorded only at Full access.` : text}
    >
      {labels.length === 0 ? null : <Shield aria-hidden="true" size={16} />}
      <span className="turn-activity__outside-text">{text}</span>
    </span>
  );
}

function outsideContentText(mark: ToolOutsideContentMark): string {
  const found = mark.labels.map((label) => SHIELD_WATCHER_LABEL_WORDS[label]).join(", ");
  return found === "" ? "Outside content" : `Outside content · ${found}`;
}

/** What a host records for a call whose provider said nothing about it. The row's tick says as much. */
const NOTHING_TO_SAY = "Tool completed.";

function activityDetail(
  row: DisclosureRow,
  props: {
    readonly revealed: boolean;
    readonly onReveal: () => void;
    readonly onLoadRecords?: (() => void) | undefined;
  },
): ReactNode {
  const summary = row.summary;
  if (summary === NOTHING_TO_SAY) {
    // The call's kept input and output stand below, where there are any.
    return props.onLoadRecords === undefined ? (
      <p className="turn-activity__empty-detail">Nothing more was recorded for this call.</p>
    ) : null;
  }
  if (summary === undefined) {
    return <p className="turn-activity__empty-detail">No summary was recorded.</p>;
  }
  // The host's sentence for a call Stop ended names its machinery; the
  // person reads what happened.
  if (stoppedTool(row)) {
    return <p className="turn-activity__empty-detail">You stopped this before it finished.</p>;
  }
  if (deniedTool(row)) return <p className="turn-activity__empty-detail">{summary}</p>;
  const clipped = clipSummary(summary, props.revealed);
  return (
    <>
      <p className="turn-activity__pre">{clipped.text}</p>
      {clipped.clipped ? (
        <OctantButton onClick={props.onReveal} size="sm" type="button" variant="ghost">
          Show all
        </OctantButton>
      ) : null}
    </>
  );
}

/**
 * What a tool call was given and what it returned, from the turn's kept
 * records. The record is read from the host when the row opens; it is not
 * part of the journaled step the row is drawn from.
 */
function ToolCallRecordDetail(props: {
  readonly records: ToolCallRecordsState | undefined;
  readonly recordById: ReadonlyMap<string, ThreadToolCallRecord> | undefined;
  readonly toolCallId: string;
}) {
  const { records } = props;
  if (records === undefined || records.status === "loading") {
    return <p className="turn-activity__empty-detail">Reading the kept input and output…</p>;
  }
  if (records.status === "unavailable") {
    return (
      <p className="turn-activity__empty-detail">
        The kept input and output could not be read from this window.
      </p>
    );
  }
  const record =
    props.recordById !== undefined
      ? props.recordById.get(props.toolCallId)
      : records.records.find((candidate) => candidate.toolCallId === props.toolCallId);
  if (record === undefined || (record.input === undefined && record.output === undefined)) {
    return (
      <p className="turn-activity__empty-detail">No input or output was kept for this call.</p>
    );
  }
  return (
    <>
      {record.input === undefined ? null : <ToolCallRecordPart label="Input" part={record.input} />}
      {record.output === undefined ? null : (
        <ToolCallRecordPart label="Output" part={record.output} />
      )}
      {record.outputWithheld === undefined ? null : (
        <p className="turn-activity__empty-detail">
          The output was not kept because the call named a protected file.
        </p>
      )}
    </>
  );
}

function ToolCallRecordPart(props: {
  readonly label: string;
  readonly part: { readonly text: string; readonly truncated: boolean };
}) {
  const mask = useTranscriptDisplayMask();
  return (
    <>
      <p className="turn-activity__empty-detail">
        {props.part.truncated ? `${props.label} (cut to what is kept)` : props.label}
      </p>
      <p className="turn-activity__pre">{mask?.(props.part.text) ?? props.part.text}</p>
    </>
  );
}

function withRuntime(runtime: DesignRunRuntime | undefined): {
  readonly runRuntime?: DesignRunRuntime;
} {
  return runtime === undefined ? {} : { runRuntime: runtime };
}

/**
 * The rows a quiet Reply detail level still shows. Failures only keeps a call
 * while it runs and afterwards only when it failed or never finished; Answers
 * only keeps no running step, since the turn's Working line names it. Both
 * keep every Octant Shield or reviewer decision and every failed call, and
 * Answers only keeps a task that failed or waits on the person.
 */
function quietActivityRows(
  rows: ReadonlyArray<TurnActivityRow>,
  hides: "succeeded-calls" | "steps",
  settled: boolean,
): ReadonlyArray<TurnActivityRow> {
  return rows.filter((row) => {
    if (row.kind === "review" || row.state === "failed") return true;
    if (row.kind === "task") return hides === "succeeded-calls" || row.state === "waiting";
    if (row.state === "completed") return false;
    // Started or running: live, or unfinished once the turn settled.
    return hides === "succeeded-calls" || settled;
  });
}

/** A subagent that failed or waits on the person: Answers only still lists it. */
function subagentFailedOrWaiting(row: { readonly lifecycleStatus: string }): boolean {
  return row.lifecycleStatus === "failed" || row.lifecycleStatus === "waiting";
}

/** The same, and one still at work, where nothing else says the thread waits on it. */
function subagentFailedOrActive(row: { readonly lifecycleStatus: string }): boolean {
  return row.lifecycleStatus === "failed" || isActiveAgentHierarchyStatus(row.lifecycleStatus);
}

/** The disclosure id of a quiet level's "N steps hidden" line. */
const HIDDEN_STEPS_DISCLOSURE = "quiet:hidden-steps";

/** Whether a call may have started an agent: a runtime's own tool for it, or Octant's. */
function startsAgents(row: { readonly toolName: string }): boolean {
  return toolKind(row.toolName) === "agent" || /(?:^|__)octant_agents$/.test(row.toolName);
}

/**
 * Which stretch of the reply each subagent stands in: the one holding the call
 * that was running when it started, and otherwise the last call that could have
 * started it. One nested under another stands with it.
 */
function placeSubagents(
  subagents: ReadonlyArray<SubagentRow>,
  sections: ReadonlyArray<ReplySection<TurnActivityRow>>,
): ReadonlyMap<number, ReadonlyArray<SubagentRow>> {
  const calls = sections.flatMap((section, index) =>
    section.steps.flatMap((row) =>
      row.kind === "tool" && startsAgents(row) ? [{ index, ran: row.ran }] : [],
    ),
  );
  const placeOf = (row: SubagentRow): number => {
    const parent = subagents.find((candidate) => candidate.id === row.parentId);
    if (parent !== undefined && parent !== row) return placeOf(parent);
    const started = Date.parse(subagentStartedAt(row));
    const before = calls.filter(
      ({ ran }) => ran !== undefined && Date.parse(ran.startedAt) <= started,
    );
    const place =
      before.findLast(({ ran }) => ran !== undefined && started <= Date.parse(ran.endedAt)) ??
      calls.findLast(({ ran }) => ran === undefined) ??
      before.at(-1) ??
      calls.at(-1);
    return place?.index ?? 0;
  };
  const placed = new Map<number, SubagentRow[]>();
  for (const row of subagents) {
    const index = placeOf(row);
    placed.set(index, [...(placed.get(index) ?? []), row]);
  }
  return placed;
}

/** The subagents a turn started, as its rows list them; none without a window. */
function useTurnSubagentRows(window: TurnSubagentWindow | undefined) {
  const subagents = useContext(ThreadSubagentsContext);
  const providers = useSubagentProviders();
  return window === undefined || subagents === undefined || subagents.status !== "ready"
    ? []
    : subagentRowsInWindow(
        buildSubagentRows({
          entries: subagents.entries,
          observations: subagents.observations,
          ...(providers === undefined ? {} : { providers }),
        }),
        window,
      );
}
