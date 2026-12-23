import { Fragment, useCallback, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import {
  loadMobileThreadToolCallRecords,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { ReplyDetailLevel, ReviewDecision, ThreadToolCallRecord } from "@octant/contracts";
import { thinkingDurationLabel } from "@octant/domain/tool-kinds";
import { reviewVerdictWords } from "@octant/domain/turn-outcome-words";
import { Text } from "../../ui/Text";
import { MOBILE_COPY } from "../../copy";
import { LARGE_TEXT, radii, space, typography, useTheme } from "../../../design-system";
import { formatScreenshotSafeLabel } from "../../security/screenshotSafeLabel";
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

/** Whether `TurnActivityView` draws anything for a turn. */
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
        readonly mode: "chat" | "work";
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
  if (!turnActivityShows(props)) return null;
  const nothingYet = activity.calls.length === 0 && activity.reviews.length === 0;
  const thinking =
    activity.reasoningMs !== undefined
      ? thinkingDurationLabel(activity.reasoningMs)
      : props.live && props.waiting !== true && nothingYet
        ? MOBILE_COPY.thinking
        : undefined;
  // The first run says how long the turn took; without one, a line of its own does.
  const leading = segments.findIndex((segment) => segment.kind === "calls");
  return (
    <View style={styles.stack} testID={props.testID}>
      <View style={activityLine}>
        {thinking === undefined ? null : (
          <ThinkingLine label={thinking} testID={`${props.testID}-thinking`} />
        )}
        {props.workedFor === undefined || leading >= 0 ? null : (
          <Text style={styles.workedFor} testID={`${props.testID}-worked`}>
            {props.workedFor}
          </Text>
        )}
        {segments.map((segment, index) =>
          segment.kind === "review" ? (
            // Reviews are kept in arrival order, so a place in the turn is a key.
            <ReviewLine key={`review:${index}`} review={segment.review} testID={props.testID} />
          ) : (
            <CallRun
              apps={activity.apps}
              calls={segment.calls}
              connectorApps={connectorApps}
              key={`calls:${segment.from}`}
              onRequestRecords={toolRecords === undefined ? undefined : requestRecords}
              recordsLoading={recordsLoading}
              replyDetail={props.replyDetail}
              testID={props.testID}
              workedFor={index === leading ? props.workedFor : undefined}
            />
          ),
        )}
      </View>
      {activity.callsTruncated ? (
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
  return (
    <>
      <ToolActivity
        calls={props.calls}
        defaultDetailOpen={presentation.toolDetailOpen}
        defaultOpen={presentation.toolCallsOpen}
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
  const verdict = reviewVerdictWords(decision);
  const call = formatScreenshotSafeLabel(props.review.summary);
  const reason =
    decision.reason === undefined ? undefined : formatScreenshotSafeLabel(decision.reason, 600);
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
        {reason === undefined ? null : <Text style={styles.reason}>{reason}</Text>}
      </View>
    </View>
  );
}

/**
 * The turn's own task list. It is open while the turn runs, so the step in hand
 * is read without a tap, and folds to its count once the turn is over; what the
 * person chose stands over both.
 */
export function TurnPlanView(props: {
  readonly plan: ReadonlyArray<PlanTask>;
  readonly live: boolean;
  readonly testID: string;
}) {
  const { plan } = props;
  const { colors } = useTheme();
  const [choice, setChoice] = useState<boolean>();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        plan: {
          borderRadius: radii.md,
          backgroundColor: colors.surfaceSolid,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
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
      {open ? (
        <View style={styles.tasks}>
          {plan.map((task) => (
            <View
              accessibilityLabel={`${
                task.state === "unfinished"
                  ? MOBILE_COPY.notFinished
                  : MOBILE_COPY.planTaskState[task.state]
              }, ${formatScreenshotSafeLabel(task.text)}`}
              accessible
              key={task.id}
              style={styles.task}
            >
              <View style={{ paddingTop: 2 }}>
                <Icon color={taskInk(task.state)} name={TASK_ICON[task.state]} size={15} />
              </View>
              <Text style={[styles.taskText, task.state === "completed" ? styles.taskDone : null]}>
                {formatScreenshotSafeLabel(task.text)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** The lines a file gained and lost. A side with none is left out: "−0" is nothing to read. */
function lineCounts(insertions: number, deletions: number) {
  return {
    added: insertions === 0 ? undefined : insertions.toLocaleString("en"),
    removed: deletions === 0 ? undefined : deletions.toLocaleString("en"),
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
  const large = useWindowDimensions().fontScale >= LARGE_TEXT;
  const [all, setAll] = useState(false);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        card: {
          borderRadius: radii.md,
          backgroundColor: colors.surfaceSolid,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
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
            const path = formatScreenshotSafeLabel(file.path);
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
