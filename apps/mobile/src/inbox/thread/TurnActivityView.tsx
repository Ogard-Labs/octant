import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  loadMobileThreadToolCallRecords,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { Text } from "../../ui/Text";
import type { ReplyDetailLevel, ThreadToolCallRecord } from "@octant/contracts";
import { MOBILE_COPY } from "../../copy";
import { radii, space, typography, useTheme } from "../../../design-system";
import { formatScreenshotSafeLabel } from "../../security/screenshotSafeLabel";
import { Icon } from "../../ui/Icon";
import { ThinkingLine } from "../../ui/ReasoningPart";
import { activityLine, transcriptTarget } from "../../ui/transcriptLayout";
import { mobileReplyDetailPresentation } from "../../ui/replyDetailPresentation";
import type { MobileIconName } from "../../ui/symbols";
import { ToolActivity, type ToolCall } from "../../ui/ToolActivity";
import type { ConnectorAppTurn } from "./connectorApp";
import { ConnectorAppView } from "./ConnectorAppView";
import type { PlanTask, TurnActivity } from "./turnActivity";

const TASK_ICON: Readonly<Record<PlanTask["state"], MobileIconName>> = {
  pending: "ellipse-outline",
  running: "play-circle",
  waiting: "pause-circle-outline",
  completed: "checkmark-circle",
  failed: "close-circle",
};

/** Files named before the rest fold behind their count. */
const FILES_SHOWN = 4;

/** What a turn did above its reply: its thinking, calls and plan. */
export function TurnActivityView(props: {
  readonly activity: TurnActivity;
  readonly live: boolean;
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
  // An app is drawn only while its turn's calls are open. A drawn app asks
  // for its page and starts a WebView, so with every run drawn a long
  // thread started one for each past app as it opened.
  const [callsOpen, setCallsOpen] = useState(false);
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
  const presentation = mobileReplyDetailPresentation(props.replyDetail, "");
  const styles = useMemo(
    () =>
      StyleSheet.create({
        stack: { gap: space.xs },
        quiet: { color: colors.textSecondary, fontSize: typography.caption.fontSize },
        plan: {
          paddingVertical: space.sm,
          paddingHorizontal: 12,
          borderRadius: radii.md,
          backgroundColor: colors.surfaceSolid,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
        },
        planTitle: {
          color: colors.textSecondary,
          fontSize: typography.caption.fontSize,
          fontWeight: "600",
          paddingBottom: 2,
        },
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
  const taskInk = (state: PlanTask["state"]): string =>
    state === "completed"
      ? colors.success
      : state === "failed"
        ? colors.danger
        : state === "running"
          ? colors.accent
          : colors.textTertiary;
  const done = activity.plan.filter((task) => task.state === "completed").length;
  const thinking =
    activity.reasoningMs === undefined
      ? props.live && activity.calls.length === 0
        ? MOBILE_COPY.thinking
        : undefined
      : activity.reasoningMs < 1_000
        ? MOBILE_COPY.thoughtBriefly
        : MOBILE_COPY.thoughtFor(Math.round(activity.reasoningMs / 1_000));
  if (thinking === undefined && activity.calls.length === 0 && activity.plan.length === 0)
    return null;
  return (
    <View style={styles.stack} testID={props.testID}>
      {thinking !== undefined || activity.calls.length > 0 ? (
        <View style={activityLine}>
          {thinking === undefined ? null : (
            <ThinkingLine label={thinking} testID={`${props.testID}-thinking`} />
          )}
          {activity.calls.length === 0 ? null : (
            <ToolActivity
              calls={enrichedCalls}
              defaultDetailOpen={presentation.toolDetailOpen}
              defaultOpen={presentation.toolCallsOpen}
              onOpenChange={setCallsOpen}
              onRequestRecords={toolRecords === undefined ? undefined : requestRecords}
              recordsLoading={recordsLoading}
              testID={`${props.testID}-calls`}
            />
          )}
        </View>
      ) : null}
      {/* Under the calls rather than inside the rail, once the run is open. */}
      {connectorApps === undefined || !callsOpen
        ? null
        : activity.apps.map((app) => (
            <ConnectorAppView
              key={app.toolCallId}
              testID={`${props.testID}-app-${app.toolCallId}`}
              toolCallId={app.toolCallId}
              turn={connectorApps}
            />
          ))}
      {activity.callsTruncated ? (
        <Text style={styles.quiet}>{MOBILE_COPY.toolCallsTruncated}</Text>
      ) : null}
      {activity.plan.length === 0 ? null : (
        <View style={styles.plan} testID={`${props.testID}-plan`}>
          <Text style={styles.planTitle}>
            {MOBILE_COPY.planProgress(done, activity.plan.length)}
          </Text>
          {activity.plan.map((task) => (
            <View
              accessibilityLabel={`${MOBILE_COPY.planTaskState[task.state]}, ${formatScreenshotSafeLabel(task.text)}`}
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
      )}
    </View>
  );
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
        },
        row: {
          minHeight: 28,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          paddingHorizontal: 12,
        },
        actionRow: { minHeight: transcriptTarget },
        title: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
        path: {
          flex: 1,
          color: colors.textSecondary,
          fontFamily: typography.mono.fontFamily,
          fontSize: typography.caption.fontSize,
        },
        count: { fontSize: typography.caption.fontSize, fontVariant: ["tabular-nums"] },
        action: { color: colors.accent, fontSize: typography.detail.fontSize },
      }),
    [colors],
  );
  const shown = all ? files : files.slice(0, FILES_SHOWN);
  const counted = files.filter((file) => file.insertions !== undefined);
  const added = counted.reduce((sum, file) => sum + (file.insertions ?? 0), 0);
  const removed = counted.reduce((sum, file) => sum + (file.deletions ?? 0), 0);
  const lines = (insertions: number, deletions: number) => (
    <>
      <Text style={[styles.count, { color: colors.success }]}>{`+${insertions}`}</Text>
      <Text style={[styles.count, { color: colors.danger }]}>{`−${deletions}`}</Text>
    </>
  );
  return (
    <View style={styles.card} testID={props.testID}>
      <Pressable
        accessibilityRole={props.onReview === undefined ? "text" : "button"}
        disabled={props.onReview === undefined}
        onPress={props.onReview}
        style={[styles.row, props.onReview === undefined ? null : styles.actionRow]}
      >
        <Icon color={colors.textSecondary} name="document-text-outline" size={15} />
        <Text style={styles.title}>{MOBILE_COPY.filesChanged(total, truncated)}</Text>
        {/* A count of the files listed would pass for the whole turn's. */}
        {counted.length === total && total > 0 ? lines(added, removed) : null}
        {props.onReview === undefined ? null : (
          <Icon color={colors.textTertiary} name="chevron-forward" size={14} />
        )}
      </Pressable>
      {shown.map((file) => (
        <View key={file.path} style={styles.row}>
          <Text ellipsizeMode="head" numberOfLines={1} style={styles.path}>
            {formatScreenshotSafeLabel(file.path)}
          </Text>
          {file.insertions === undefined ? null : lines(file.insertions, file.deletions ?? 0)}
        </View>
      ))}
      {all || files.length <= FILES_SHOWN ? null : (
        <Pressable
          accessibilityRole="button"
          onPress={() => setAll(true)}
          style={[styles.row, styles.actionRow]}
        >
          <Text style={styles.action}>{MOBILE_COPY.filesMore(files.length - FILES_SHOWN)}</Text>
        </Pressable>
      )}
    </View>
  );
}
