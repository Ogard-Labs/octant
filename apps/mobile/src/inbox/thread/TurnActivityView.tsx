import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { Fragment, useCallback, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  loadMobileThreadToolCallRecords,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { ReplyDetailLevel, ReviewDecision, ThreadToolCallRecord } from "@octant/contracts";
import { replyDetailOpening } from "@octant/domain/reply-detail-policy";
import { thinkingDurationLabel } from "@octant/domain/tool-kinds";
import { reviewVerdictWords } from "@octant/domain/turn-outcome-words";
import { Text } from "../../ui/Text";
import { MOBILE_COPY } from "../../copy";
import { LARGE_TEXT, radii, space, typography, useTheme } from "../../../design-system";
import { shortenHomeFolder } from "../../security/homeFolder";
import { FileMark } from "../../ui/FileMark";
import { Icon } from "../../ui/Icon";
import { ThinkingLine } from "../../ui/ReasoningPart";
import { activityLine, pressFeedback, transcriptTarget } from "../../ui/transcriptLayout";
import { mobileReplyDetailPresentation } from "../../ui/replyDetailPresentation";
import type { MobileIconName } from "../../ui/symbols";
import { ToolActivity, type ToolCall } from "../../ui/ToolActivity";
import type { ConnectorAppTurn } from "./connectorApp";
import { ConnectorAppView } from "./ConnectorAppView";
import type {
  ChangedFile,
  PlanTask,
  TurnActivity,
  TurnConnectorApp,
  TurnReview,
} from "./turnActivity";
import { useTextScale } from "../../ui/textSizes";
import { tNumber, tShared } from "../../language/translate";

const TASK_ICON: Readonly<Record<PlanTask["state"], MobileIconName>> = {
  pending: "ellipse-outline",
  running: "play-circle",
  waiting: "pause-circle-outline",
  completed: "checkmark-circle",
  failed: "close-circle",
  unfinished: "ellipse-outline",
};

const REVIEW_ICON: Readonly<Record<ReviewDecision["verdict"], MobileIconName>> = {
  allow: "shield-checkmark-outline",
  ask: "shield-outline",
  deny: "shield-outline",
};

/** Files named before the rest fold behind their count. */
const FILES_SHOWN = 5;

type ActivitySegment =
  | { readonly kind: "calls"; readonly from: number; readonly calls: ReadonlyArray<ToolCall> }
  | { readonly kind: "review"; readonly review: TurnReview };

/** The turn's calls in runs, split where a reviewer answered for the next one. */
function activitySegments(
  calls: ReadonlyArray<ToolCall>,
  reviews: ReadonlyArray<TurnReview>,
): ReadonlyArray<ActivitySegment> {
  const segments: ActivitySegment[] = [];
  let from = 0;
  const callsUntil = (end: number) => {
    if (end > from) segments.push({ kind: "calls", from, calls: calls.slice(from, end) });
    from = end;
  };
  for (const review of reviews) {
    callsUntil(review.callsBefore);
    segments.push({ kind: "review", review });
  }
  callsUntil(calls.length);
  return segments;
}

/**
 * Whether a quiet Reply detail level still shows a call. Failures only keeps a
 * call while it runs and afterwards only when it failed or never finished;
 * Answers only keeps no running call, since the working pill says the thread
 * is at work.
 */
function quietLevelKeeps(call: ToolCall, hides: "succeeded-calls" | "steps", live: boolean) {
  if (call.status === "failed") return true;
  if (call.status === "done") return false;
  return hides === "succeeded-calls" || !live;
}

/** What the person opened by hand, forgotten when the level changes. */
function useOpenedAt(level: ReplyDetailLevel) {
  const [opened, setOpened] = useState({ level, open: false });
  if (opened.level !== level) setOpened({ level, open: false });
  return [
    opened.level === level && opened.open,
    (open: boolean) => setOpened({ level, open }),
  ] as const;
}

/** "3 steps hidden" at a quiet level, and the way to put them away again. */
function HiddenLine(props: {
  readonly label: string;
  readonly open: boolean;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: props.open }}
      onPress={props.onPress}
      testID={props.testID}
      {...pressFeedback(colors.textPrimary, {
        minHeight: transcriptTarget,
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        gap: space.xs,
      })}
    >
      <Text style={{ color: colors.textSecondary, fontSize: typography.caption.fontSize }}>
        {props.label}
      </Text>
      <Icon
        color={colors.textTertiary}
        name={props.open ? "chevron-down" : "chevron-forward"}
        size={14}
      />
    </Pressable>
  );
}

/** Whether a turn did anything `TurnActivityView` may draw. */
export function turnActivityShows(input: {
  readonly activity: TurnActivity;
  readonly live: boolean;
  readonly waiting?: boolean | undefined;
  readonly workedFor?: string | undefined;
}): boolean {
  const { activity } = input;
  return (
    activity.calls.length > 0 ||
    activity.reviews.length > 0 ||
    activity.reasoningMs !== undefined ||
    input.workedFor !== undefined ||
    (input.live && input.waiting !== true)
  );
}

/** What a turn did above its reply: its thinking, its calls and what was reviewed. */
export function TurnActivityView(props: {
  readonly activity: TurnActivity;
  readonly live: boolean;
  /** The turn is held for the person or a limit, so nothing is being thought. */
  readonly waiting?: boolean | undefined;
  /** "Worked for 1m 5s", for a turn that finished. */
  readonly workedFor?: string | undefined;
  readonly replyDetail: ReplyDetailLevel;
  /** The turn and host its calls' apps are asked from; absent, no app is drawn. */
  readonly connectorApps?: ConnectorAppTurn | undefined;
  /** Lazy kept tool-call records fetch for Chat/Work turns on Full host-person sessions. */
  readonly toolRecords?:
    | {
        readonly transport: MobileRemoteTransport;
        readonly mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.folder;
        readonly threadId: string;
        readonly turnId: string;
      }
    | undefined;
  readonly testID: string;
}) {
  const { activity, connectorApps, toolRecords } = props;
  const { colors } = useTheme();
  const [recordsByCallId, setRecordsByCallId] =
    useState<ReadonlyMap<string, ThreadToolCallRecord>>();
  const [recordsLoading, setRecordsLoading] = useState(false);
  const recordsRequested = useRef(false);

  const requestRecords = useCallback(() => {
    if (toolRecords === undefined || recordsRequested.current) return;
    recordsRequested.current = true;
    setRecordsLoading(true);
    void loadMobileThreadToolCallRecords(toolRecords.transport, {
      mode: toolRecords.mode,
      threadId: toolRecords.threadId,
      turnId: toolRecords.turnId,
    })
      .then((outcome) => {
        if (outcome.status === "ready") {
          setRecordsByCallId(
            new Map(outcome.records.map((entry) => [entry.toolCallId, entry] as const)),
          );
        }
      })
      .finally(() => setRecordsLoading(false));
  }, [toolRecords]);

  const enrichedCalls = useMemo<ReadonlyArray<ToolCall>>(() => {
    if (recordsByCallId === undefined || recordsByCallId.size === 0) return activity.calls;
    return activity.calls.map((call) => {
      if (call.toolCallId === undefined) return call;
      const found = recordsByCallId.get(call.toolCallId);
      if (found === undefined) return call;
      return {
        ...call,
        record: {
          ...(found.input === undefined
            ? {}
            : { inputText: found.input.text, inputTruncated: found.input.truncated }),
          ...(found.output === undefined
            ? {}
            : { outputText: found.output.text, outputTruncated: found.output.truncated }),
          ...(found.outputWithheld === undefined ? {} : { outputWithheld: found.outputWithheld }),
        },
      };
    });
  }, [activity.calls, recordsByCallId]);
  const segments = useMemo(
    () => activitySegments(enrichedCalls, activity.reviews),
    [activity.reviews, enrichedCalls],
  );
  const styles = useMemo(
    () =>
      StyleSheet.create({
        stack: { gap: space.xs },
        quiet: { color: colors.textSecondary, fontSize: typography.caption.fontSize },
        workedFor: {
          color: colors.textTertiary,
          fontSize: typography.caption.fontSize,
          lineHeight: 24,
        },
      }),
    [colors],
  );
  const [stepsOpened, setStepsOpened] = useOpenedAt(props.replyDetail);
  if (!turnActivityShows(props)) return null;
  const nothingYet = activity.calls.length === 0 && activity.reviews.length === 0;
  const thinking =
    activity.reasoningMs !== undefined
      ? tShared(thinkingDurationLabel(activity.reasoningMs))
      : props.live && props.waiting !== true && nothingYet
        ? MOBILE_COPY.thinking
        : undefined;
  // What a quiet level leaves out is counted into one line. A running turn at
  // Answers only offers none: the working pill stands for its steps.
  const { hides } = replyDetailOpening(props.replyDetail);
  const kept =
    hides === "nothing"
      ? segments
      : segments.flatMap((segment): ReadonlyArray<ActivitySegment> => {
          if (segment.kind === "review") return [segment];
          const calls = segment.calls.filter((call) => quietLevelKeeps(call, hides, props.live));
          return calls.length === 0 ? [] : [{ ...segment, calls }];
        });
  const callCount = (of: ReadonlyArray<ActivitySegment>) =>
    of.reduce((sum, segment) => sum + (segment.kind === "calls" ? segment.calls.length : 0), 0);
  const thinkingHides = hides === "steps" && thinking !== undefined;
  const hidden = callCount(segments) - callCount(kept) + (thinkingHides ? 1 : 0);
  const offersLine = hidden > 0 && !(hides === "steps" && props.live);
  const all = offersLine && stepsOpened;
  const shown = all ? segments : kept;
  // The first run says how long the turn took; without one, a line of its own
  // does. Steps still hidden say it on their line.
  const saysTime = offersLine && !stepsOpened ? undefined : props.workedFor;
  const leading = shown.findIndex((segment) => segment.kind === "calls");
  const showsThinking = thinking !== undefined && (all || !thinkingHides);
  if (!showsThinking && shown.length === 0 && !offersLine && props.workedFor === undefined) {
    return null;
  }
  return (
    <View style={styles.stack} testID={props.testID}>
      <View style={activityLine}>
        {offersLine ? (
          <HiddenLine
            label={
              stepsOpened
                ? MOBILE_COPY.stepsHide
                : [props.workedFor, MOBILE_COPY.stepsHidden(hidden)]
                    .filter((part) => part !== undefined)
                    .join(" · ")
            }
            onPress={() => setStepsOpened(!stepsOpened)}
            open={stepsOpened}
            testID={`${props.testID}-hidden`}
          />
        ) : null}
        {!showsThinking ? null : (
          <ThinkingLine label={thinking} testID={`${props.testID}-thinking`} />
        )}
        {saysTime === undefined || leading >= 0 ? null : (
          <Text style={styles.workedFor} testID={`${props.testID}-worked`}>
            {saysTime}
          </Text>
        )}
        {shown.map((segment, index) =>
          segment.kind === "review" ? (
            // Reviews are kept in arrival order, so a place in the turn is a key.
            <ReviewLine key={`review:${index}`} review={segment.review} testID={props.testID} />
          ) : (
            <CallRun
              apps={activity.apps}
              calls={segment.calls}
              connectorApps={connectorApps}
              // The level is in the key so a change of level puts every
              // disclosure where the new level puts it.
              key={`calls:${segment.from}:${props.replyDetail}`}
              onRequestRecords={toolRecords === undefined ? undefined : requestRecords}
              recordsLoading={recordsLoading}
              replyDetail={props.replyDetail}
              testID={props.testID}
              workedFor={index === leading ? saysTime : undefined}
            />
          ),
        )}
      </View>
      {activity.callsTruncated && (hides === "nothing" || all) ? (
        <Text style={styles.quiet}>{MOBILE_COPY.toolCallsTruncated}</Text>
      ) : null}
    </View>
  );
}

/** One run of calls, with the apps its own calls opened under it. */
function CallRun(props: {
  readonly calls: ReadonlyArray<ToolCall>;
  readonly apps: ReadonlyArray<TurnConnectorApp>;
  readonly connectorApps: ConnectorAppTurn | undefined;
  readonly replyDetail: ReplyDetailLevel;
  readonly workedFor: string | undefined;
  readonly onRequestRecords: (() => void) | undefined;
  readonly recordsLoading: boolean;
  readonly testID: string;
}) {
  const { connectorApps } = props;
  // An app is drawn only while its run is open. A drawn app asks for its page
  // and starts a WebView, so with every run drawn a long thread started one
  // for each past app as it opened.
  const [open, setOpen] = useState(false);
  const presentation = mobileReplyDetailPresentation(props.replyDetail, "");
  // At a quiet level what is kept, or was opened, is always in sight.
  const flat = replyDetailOpening(props.replyDetail).hides !== "nothing";
  return (
    <>
      <ToolActivity
        calls={props.calls}
        defaultDetailOpen={presentation.toolDetailOpen}
        defaultOpen={flat || presentation.toolCallsOpen}
        onOpenChange={setOpen}
        onRequestRecords={props.onRequestRecords}
        recordsLoading={props.recordsLoading}
        testID={`${props.testID}-calls`}
        workedFor={props.workedFor}
      />
      {/* Under the calls rather than inside the rail, once the run is open. */}
      {connectorApps === undefined || !open
        ? null
        : props.apps
            .filter((app) => props.calls.some((call) => call.toolCallId === app.toolCallId))
            .map((app) => (
              <View key={app.toolCallId} style={{ width: "100%" }}>
                <ConnectorAppView
                  testID={`${props.testID}-app-${app.toolCallId}`}
                  toolCallId={app.toolCallId}
                  turn={connectorApps}
                />
              </View>
            ))}
    </>
  );
}

/** What a reviewer answered for one call. It opens nothing, so it is a line and not a button. */
function ReviewLine(props: { readonly review: TurnReview; readonly testID: string }) {
  const { decision } = props.review;
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: { width: "100%", flexDirection: "row", alignItems: "flex-start", gap: space.xs },
        // The tool rail's column, so the marks stand under one another.
        mark: { width: 20, height: 24, alignItems: "center", justifyContent: "center" },
        words: { flex: 1, minWidth: 0, paddingVertical: 3 },
        verdict: {
          color: colors.textSecondary,
          fontSize: typography.caption.fontSize,
          lineHeight: 18,
        },
        call: { color: colors.textPrimary, fontFamily: typography.mono.fontFamily },
        reason: {
          color: colors.textTertiary,
          fontSize: typography.caption.fontSize,
          lineHeight: 18,
        },
      }),
    [colors],
  );
  const verdict = tShared(reviewVerdictWords(decision));
  const call = shortenHomeFolder(props.review.summary);
  const reason = decision.reason === undefined ? undefined : shortenHomeFolder(decision.reason);
  return (
    <View
      accessibilityLabel={[`${verdict}: ${call}`, reason]
        .filter((part) => part !== undefined)
        .join(". ")}
      accessible
      style={styles.row}
      testID={`${props.testID}-review`}
    >
      <View style={styles.mark}>
        <Icon
          color={decision.verdict === "deny" ? colors.danger : colors.textSecondary}
          name={REVIEW_ICON[decision.verdict]}
          size={15}
        />
      </View>
      <View style={styles.words}>
        <Text numberOfLines={3} style={styles.verdict}>
          {verdict} <Text style={styles.call}>{call}</Text>
        </Text>
        {reason === undefined ? null : <Text style={styles.reason}>{tShared(reason)}</Text>}
      </View>
    </View>
  );
}

/**
 * The turn's own task list. It is open while the turn runs, so the step in hand
 * is read without a tap, and folds to its count once the turn is over; what the
 * person chose stands over both. At Answers only a finished turn's list waits
 * behind one line, and only a task that failed, waits on the person or is in
 * hand stays in sight.
 */
export function TurnPlanView(props: {
  readonly plan: ReadonlyArray<PlanTask>;
  readonly live: boolean;
  readonly replyDetail: ReplyDetailLevel;
  readonly testID: string;
}) {
  const { plan } = props;
  const { colors } = useTheme();
  const [choice, setChoice] = useState<boolean>();
  const [tasksOpened, setTasksOpened] = useOpenedAt(props.replyDetail);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        plan: {
          borderRadius: radii.md,
          backgroundColor: colors.surfaceSolid,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          overflow: "hidden",
        },
        header: {
          minHeight: transcriptTarget,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          paddingHorizontal: 12,
        },
        title: {
          flex: 1,
          color: colors.textSecondary,
          fontSize: typography.caption.fontSize,
          fontWeight: "600",
        },
        tasks: { paddingHorizontal: 12, paddingBottom: space.sm },
        task: { flexDirection: "row", alignItems: "flex-start", gap: space.sm, paddingVertical: 2 },
        taskText: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          lineHeight: 20,
        },
        taskDone: { color: colors.textTertiary },
      }),
    [colors],
  );
  if (plan.length === 0) return null;
  const open = choice ?? props.live;
  const count = (state: PlanTask["state"]) => plan.filter((task) => task.state === state).length;
  const failed = count("failed");
  const waiting = count("waiting");
  const title = [
    MOBILE_COPY.planProgress(count("completed"), plan.length),
    ...(failed === 0 ? [] : [MOBILE_COPY.planFailed(failed)]),
    ...(waiting === 0 ? [] : [MOBILE_COPY.planWaiting(waiting)]),
  ].join(" · ");
  const taskInk = (state: PlanTask["state"]): string =>
    state === "completed"
      ? colors.success
      : state === "failed"
        ? colors.danger
        : state === "running"
          ? colors.accent
          : colors.textTertiary;
  const taskRows = (tasks: ReadonlyArray<PlanTask>) =>
    tasks.map((task) => (
      <View
        accessibilityLabel={`${
          task.state === "unfinished"
            ? MOBILE_COPY.notFinished
            : MOBILE_COPY.planTaskState[task.state]
        }, ${shortenHomeFolder(task.text)}`}
        accessible
        key={task.id}
        style={styles.task}
      >
        <View style={{ paddingTop: 2 }}>
          <Icon color={taskInk(task.state)} name={TASK_ICON[task.state]} size={15} />
        </View>
        <Text style={[styles.taskText, task.state === "completed" ? styles.taskDone : null]}>
          {shortenHomeFolder(task.text)}
        </Text>
      </View>
    ));
  if (replyDetailOpening(props.replyDetail).hides === "steps") {
    const kept = plan.filter(
      ({ state }) =>
        state === "failed" || state === "waiting" || (props.live && state === "running"),
    );
    const hidden = plan.length - kept.length;
    const offersLine = !props.live && hidden > 0;
    if (kept.length === 0 && !offersLine) return null;
    return (
      <View testID={props.testID}>
        {offersLine ? (
          <HiddenLine
            label={tasksOpened ? MOBILE_COPY.tasksHide : MOBILE_COPY.tasksHidden(hidden)}
            onPress={() => setTasksOpened(!tasksOpened)}
            open={tasksOpened}
            testID={`${props.testID}-hidden`}
          />
        ) : null}
        {taskRows(offersLine && tasksOpened ? plan : kept)}
      </View>
    );
  }
  return (
    <View style={styles.plan} testID={props.testID}>
      <Pressable
        accessibilityLabel={title}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setChoice(!open)}
        testID={`${props.testID}-toggle`}
        {...pressFeedback(colors.textPrimary, styles.header)}
      >
        <Text style={styles.title}>{title}</Text>
        <Icon
          color={colors.textTertiary}
          name={open ? "chevron-down" : "chevron-forward"}
          size={14}
        />
      </Pressable>
      {open ? <View style={styles.tasks}>{taskRows(plan)}</View> : null}
    </View>
  );
}

/** The lines a file gained and lost. A side with none is left out: "−0" is nothing to read. */
function lineCounts(insertions: number, deletions: number) {
  return {
    added: insertions === 0 ? undefined : tNumber(insertions),
    removed: deletions === 0 ? undefined : tNumber(deletions),
  };
}

/** The files by repository in the order they arrived, under one heading where only one is named. */
function byRepository(
  files: ReadonlyArray<ChangedFile>,
): ReadonlyArray<{ readonly repository?: string; readonly files: ReadonlyArray<ChangedFile> }> {
  if (files.every((file) => file.repository === undefined)) return [{ files }];
  const groups = new Map<string, ChangedFile[]>();
  for (const file of files) {
    const repository = file.repository ?? MOBILE_COPY.filesRepository;
    const group = groups.get(repository);
    if (group === undefined) groups.set(repository, [file]);
    else group.push(file);
  }
  return [...groups].map(([repository, grouped]) => ({ repository, files: grouped }));
}

/** The files that changed while a turn ran, under its reply. */
export function TurnFilesView(props: {
  readonly files: NonNullable<TurnActivity["files"]>;
  /** Opens the changes; absent where the phone has no view of them. */
  readonly onReview?: (() => void) | undefined;
  readonly testID: string;
}) {
  const { files, total, truncated } = props.files;
  const { colors } = useTheme();
  const large = useTextScale() >= LARGE_TEXT;
  const [all, setAll] = useState(false);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        card: {
          borderRadius: radii.md,
          backgroundColor: colors.surfaceSolid,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          paddingVertical: 4,
          overflow: "hidden",
        },
        row: {
          minHeight: 28,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          paddingHorizontal: 12,
        },
        actionRow: { minHeight: transcriptTarget },
        // The counts stand beside the title, or under it once large text fills the line.
        headline: large
          ? { flex: 1, paddingVertical: space.xs }
          : { flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm },
        counts: { flexDirection: "row", gap: space.sm },
        title: {
          ...(large ? {} : { flex: 1 }),
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
        repository: {
          flex: 1,
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
          fontWeight: "600",
        },
        path: {
          flex: 1,
          color: colors.textPrimary,
          fontFamily: typography.mono.fontFamily,
          fontSize: typography.caption.fontSize,
        },
        folder: { color: colors.textTertiary },
        count: { fontSize: typography.caption.fontSize, fontVariant: ["tabular-nums"] },
        action: { color: colors.accent, fontSize: typography.detail.fontSize },
      }),
    [colors, large],
  );
  const shown = all ? files : files.slice(0, FILES_SHOWN);
  const counted = files.filter((file) => file.insertions !== undefined || file.binary === true);
  const sum = (side: "insertions" | "deletions") =>
    counted.reduce((lines, file) => lines + (file[side] ?? 0), 0);
  // A count of the files listed would pass for the whole turn's.
  const totals =
    counted.length === total && total > 0
      ? lineCounts(sum("insertions"), sum("deletions"))
      : undefined;
  const spoken = (what: string, lines: ReturnType<typeof lineCounts> | undefined) =>
    [
      what,
      ...(lines?.added === undefined ? [] : [MOBILE_COPY.linesAdded(lines.added)]),
      ...(lines?.removed === undefined ? [] : [MOBILE_COPY.linesRemoved(lines.removed)]),
    ].join(", ");
  const drawn = (lines: ReturnType<typeof lineCounts> | undefined) => (
    <>
      {lines?.added === undefined ? null : (
        <Text style={[styles.count, { color: colors.success }]}>{`+${lines.added}`}</Text>
      )}
      {lines?.removed === undefined ? null : (
        <Text style={[styles.count, { color: colors.danger }]}>{`−${lines.removed}`}</Text>
      )}
    </>
  );
  const title = MOBILE_COPY.filesChanged(total, truncated);
  return (
    <View style={styles.card} testID={props.testID}>
      <Pressable
        accessibilityLabel={spoken(title, totals)}
        accessibilityRole={props.onReview === undefined ? "text" : "button"}
        disabled={props.onReview === undefined}
        onPress={props.onReview}
        {...pressFeedback(colors.textPrimary, [
          styles.row,
          props.onReview === undefined ? null : styles.actionRow,
        ])}
      >
        <Icon color={colors.textSecondary} name="document-text-outline" size={15} />
        <View style={styles.headline}>
          <Text style={styles.title}>{title}</Text>
          {totals === undefined ? null : <View style={styles.counts}>{drawn(totals)}</View>}
        </View>
        {props.onReview === undefined ? null : (
          <Icon color={colors.textTertiary} name="chevron-forward" size={14} />
        )}
      </Pressable>
      {byRepository(shown).map((group) => (
        <Fragment key={group.repository ?? ""}>
          {group.repository === undefined ? null : (
            <View style={styles.row}>
              <Text accessibilityRole="header" style={styles.repository}>
                {group.repository}
              </Text>
            </View>
          )}
          {group.files.map((file) => {
            const path = shortenHomeFolder(file.path);
            const name = path.lastIndexOf("/") + 1;
            const lines =
              file.insertions === undefined
                ? undefined
                : lineCounts(file.insertions, file.deletions ?? 0);
            return (
              <View
                accessibilityLabel={spoken(
                  file.binary === true ? `${path}, ${MOBILE_COPY.filesBinary}` : path,
                  lines,
                )}
                accessible
                key={`${file.repository ?? ""}:${file.path}`}
                style={styles.row}
              >
                <FileMark path={file.path} size={15} />
                {/* Cut at the head, so the file's own name is what stays. */}
                <Text ellipsizeMode="head" numberOfLines={1} style={styles.path}>
                  {name === 0 ? null : <Text style={styles.folder}>{path.slice(0, name)}</Text>}
                  {path.slice(name)}
                </Text>
                {file.binary === true ? (
                  <Text style={[styles.count, { color: colors.textTertiary }]}>
                    {MOBILE_COPY.filesBinary}
                  </Text>
                ) : (
                  drawn(lines)
                )}
              </View>
            );
          })}
        </Fragment>
      ))}
      {all || files.length <= FILES_SHOWN ? null : (
        <Pressable
          accessibilityRole="button"
          onPress={() => setAll(true)}
          {...pressFeedback(colors.accent, [styles.row, styles.actionRow])}
        >
          <Text style={styles.action}>{MOBILE_COPY.filesMore(files.length - FILES_SHOWN)}</Text>
        </Pressable>
      )}
    </View>
  );
}
