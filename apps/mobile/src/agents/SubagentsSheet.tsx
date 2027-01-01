import {
  MAX_MOBILE_SUBAGENT_NOTE_CHARACTERS,
  mobileWaitingAskLine,
  type MobileInboxRow,
  type MobileLiveTask,
  type MobileProviderDirectoryEntry,
  type MobileSubagent,
} from "@octant/client-runtime";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { GOAL_COPY } from "../goal/goalCopy";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { ComposerSurface } from "../ui/ComposerSurface";
import { Icon } from "../ui/Icon";
import { DotSpinner, StateDots } from "../ui/StateDots";
import { ListRow } from "../ui/NativeChrome";
import {
  groupSubagents,
  subagentRouteLabel,
  subagentRunTime,
  subagentStatus,
  subagentTitle,
  subagentsPillLabel,
  workerRequests,
  type SubagentTone,
} from "./subagentsPresentation";
import type { ThreadSubagents } from "./useThreadSubagents";
import { t, tShared } from "../language/translate";

function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

function useToneColour(): (tone: SubagentTone) => string {
  const { colors } = useTheme();
  return (tone) =>
    tone === "working"
      ? colors.textSecondary
      : tone === "done"
        ? colors.success
        : tone === "failed"
          ? colors.danger
          : colors.textTertiary;
}

/** A task's state in dots, on its title's first line. */
function TaskMark(props: { readonly tone: SubagentTone; readonly color: string }) {
  if (props.tone === "working")
    return <DotSpinner color={props.color} size={14} style={styles.mark} />;
  return (
    <StateDots
      color={props.color}
      name={
        props.tone === "done"
          ? "state-finished"
          : props.tone === "failed"
            ? "state-failed"
            : "state-paused"
      }
      size={14}
      style={styles.mark}
    />
  );
}

/** "11 done", over the composer; it opens the thread's subagents. */
export function SubagentsPill(props: {
  readonly subagents: ReadonlyArray<MobileSubagent>;
  readonly liveTasks: ReadonlyArray<MobileLiveTask>;
  readonly onPress: () => void;
}) {
  const { colors } = useTheme();
  const tasks =
    props.liveTasks.length === 0
      ? undefined
      : MOBILE_COPY.subagentsLiveTasks(props.liveTasks.length);
  const label = [subagentsPillLabel(props.subagents), tasks]
    .filter((part): part is string => part !== undefined)
    .join(" · ");
  if (label.length === 0) return null;
  return (
    <View style={styles.pillPlace}>
      <Pressable
        accessibilityHint={MOBILE_COPY.subagentsPillHint}
        accessibilityLabel={`${MOBILE_COPY.subagentsTitle}: ${label}`}
        accessibilityRole="button"
        hitSlop={8}
        onPress={props.onPress}
        testID="mobile-subagents-pill"
      >
        <ComposerSurface contentStyle={styles.pillContent} radius={18}>
          <Icon color={colors.textSecondary} name="people-outline" size={15} />
          <Text
            maxFontSizeMultiplier={1.6}
            style={[styles.pillText, { color: colors.textPrimary }]}
          >
            {label}
          </Text>
        </ComposerSurface>
      </Pressable>
    </View>
  );
}

/**
 * Every subagent of the thread, one row each: what it was asked, how it
 * stands, how long it ran, where it runs and its latest line. A row opens the
 * subagent, with Stop while the computer offers it and, while it runs and its
 * runtime takes a note, a field that sends it one.
 */
export function SubagentsSheet(props: {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly subagents: ReadonlyArray<MobileSubagent>;
  readonly liveTasks: ReadonlyArray<MobileLiveTask>;
  /** Only the subagents at work and the newest finished ones are listed. */
  readonly truncated?: boolean;
  /** Set until a read has answered, so an empty list is not taken for none. */
  readonly unanswered?: ThreadSubagents["unanswered"];
  readonly providerDirectory: ReadonlyArray<MobileProviderDirectoryEntry>;
  readonly goal?: { readonly detail: string; readonly onOpen: () => void } | undefined;
  readonly selectedThread?: MobileInboxRow | undefined;
  readonly threadRows?: ReadonlyArray<MobileInboxRow> | undefined;
  readonly onOpenThread?: ((row: MobileInboxRow) => void) | undefined;
  readonly onOpenRequest?: (() => void) | undefined;
  /** Absent where this device may not stop anything. */
  readonly onStop?: ((subagent: MobileSubagent) => Promise<string | undefined>) | undefined;
  readonly onStopLiveTasks?: (() => Promise<string | undefined>) | undefined;
  /** Absent where this device may not steer; resolves to the computer's refusal, if any. */
  readonly onSteer?:
    | ((subagent: MobileSubagent, message: string) => Promise<string | undefined>)
    | undefined;
}) {
  const { colors } = useTheme();
  const toneColour = useToneColour();
  const [openId, setOpenId] = useState<string>();
  const [showFinished, setShowFinished] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [notice, setNotice] = useState<string>();
  // The unsent note belongs to the subagent that is open and to this sheet's
  // visit; it is not kept for the next one.
  const [note, setNote] = useState("");
  const [noteSending, setNoteSending] = useState(false);
  const [noteSent, setNoteSent] = useState(false);
  const groups = useMemo(() => groupSubagents(props.subagents), [props.subagents]);
  const byId = useMemo(
    () => new Map(props.subagents.map((subagent) => [subagent.id, subagent])),
    [props.subagents],
  );
  const workers = useMemo(
    () =>
      props.visible && props.onOpenThread !== undefined
        ? workerRequests(props.selectedThread, props.threadRows)
        : [],
    [props.visible, props.onOpenThread, props.selectedThread, props.threadRows],
  );
  const foldFinished = props.subagents.length > 4 && groups.finished.length > 0;
  const open = openId === undefined ? undefined : byId.get(openId);
  const now = useNow(props.visible && (groups.waiting.length > 0 || groups.working.length > 0));

  useEffect(() => {
    if (!props.visible) {
      setOpenId(undefined);
      setShowFinished(false);
      setNotice(undefined);
    }
  }, [props.visible]);

  useEffect(() => {
    setNote("");
    setNoteSent(false);
  }, [openId, props.visible]);

  const sendNote = (subagent: MobileSubagent, onSteer: NonNullable<typeof props.onSteer>) => {
    const message = note.trim();
    if (message.length === 0 || note.length > MAX_MOBILE_SUBAGENT_NOTE_CHARACTERS) return;
    setNoteSending(true);
    setNotice(undefined);
    setNoteSent(false);
    void onSteer(subagent, message).then((refusal) => {
      setNoteSending(false);
      setNotice(refusal);
      // The draft stays while the computer refuses, so nothing typed is lost.
      if (refusal === undefined) {
        setNote("");
        setNoteSent(true);
      }
    });
  };

  const confirm = (title: string, action: () => Promise<string | undefined>) =>
    Alert.alert(title, MOBILE_COPY.subagentStopBody, [
      { text: MOBILE_COPY.subagentCancel, style: "cancel" },
      {
        text: MOBILE_COPY.subagentStop,
        style: "destructive",
        onPress: () => {
          setStopping(true);
          setNotice(undefined);
          void action().then((refusal) => {
            setStopping(false);
            setNotice(refusal);
          });
        },
      },
    ]);

  const owner = (subagent: MobileSubagent) => {
    const parent = subagent.parentId === undefined ? undefined : byId.get(subagent.parentId);
    return parent === undefined ? undefined : t`From ${subagentTitle(parent)}`;
  };
  const row = (subagent: MobileSubagent) => {
    const status = subagentStatus(subagent.status);
    const route = subagentRouteLabel(subagent, props.providerDirectory);
    const time = subagentRunTime(subagent, now);
    const latest = subagent.latest ?? subagent.result;
    const parent = owner(subagent);
    return (
      <Pressable
        accessibilityRole="button"
        key={subagent.id}
        onPress={() => {
          setNotice(undefined);
          setOpenId(subagent.id);
        }}
        style={({ pressed }) => [
          styles.row,
          { borderBottomColor: colors.edge },
          pressed ? { backgroundColor: colors.controlPressed } : null,
        ]}
        testID={`mobile-subagent-${subagent.id}`}
      >
        <TaskMark color={toneColour(status.tone)} tone={status.tone} />
        <View style={styles.rowBody}>
          <View style={styles.rowHead}>
            <Text
              numberOfLines={status.tone === "failed" || subagent.status === "waiting" ? 2 : 1}
              style={[styles.rowTitle, { color: colors.textPrimary }]}
            >
              {subagentTitle(subagent)}
            </Text>
            {time.length === 0 ? null : (
              <Text style={[styles.time, { color: colors.textSecondary }]}>{time}</Text>
            )}
            <Icon color={colors.textTertiary} name="chevron-forward" size={14} />
          </View>
          {/* The status leads its own line, so a long task never cuts it off. */}
          <Text numberOfLines={1} style={[styles.meta, { color: colors.textSecondary }]}>
            <Text style={status.tone === "failed" ? { color: colors.danger } : null}>
              {status.label}
            </Text>
            {route.length === 0 ? "" : ` · ${route}`}
          </Text>
          {parent === undefined ? null : (
            <Text numberOfLines={1} style={[styles.meta, { color: colors.textSecondary }]}>
              {parent}
            </Text>
          )}
          {latest === undefined ? null : (
            <Text numberOfLines={2} style={[styles.latest, { color: colors.textSecondary }]}>
              {latest}
            </Text>
          )}
        </View>
      </Pressable>
    );
  };

  const detail = (subagent: MobileSubagent) => {
    const status = subagentStatus(subagent.status);
    const route = subagentRouteLabel(subagent, props.providerDirectory);
    const time = subagentRunTime(subagent, now);
    const parent = owner(subagent);
    const onStop = props.onStop;
    const onSteer = props.onSteer;
    const over = note.length - MAX_MOBILE_SUBAGENT_NOTE_CHARACTERS;
    return (
      <View testID="mobile-subagent-detail">
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => {
            setNotice(undefined);
            setOpenId(undefined);
          }}
          style={styles.back}
          testID="mobile-subagent-back"
        >
          <Icon color={colors.accent} name="chevron-back" size={16} />
          <Text style={[typography.body, { color: colors.accent }]}>
            {MOBILE_COPY.subagentsTitle}
          </Text>
        </Pressable>
        <Text selectable style={[typography.title, { color: colors.textStrong }]}>
          {subagent.task.trim().length === 0 ? subagentTitle(subagent) : subagent.task.trim()}
        </Text>
        <Text style={[styles.meta, { color: colors.textSecondary, marginTop: space.xs }]}>
          <Text style={status.tone === "failed" ? { color: colors.danger } : null}>
            {status.label}
          </Text>
          {[time, route].filter((part) => part.length > 0).map((part) => ` · ${part}`)}
        </Text>
        {parent === undefined ? null : (
          <Text style={[styles.meta, { color: colors.textSecondary }]}>{parent}</Text>
        )}
        {subagent.result === undefined && subagent.latest === undefined ? null : (
          <>
            <Text style={[styles.section, { color: colors.textSecondary }]}>
              {subagent.result === undefined
                ? MOBILE_COPY.subagentLatest
                : MOBILE_COPY.subagentReply}
            </Text>
            <Text selectable style={[typography.body, { color: colors.textPrimary }]}>
              {(subagent.result ?? subagent.latest ?? "").trim()}
            </Text>
          </>
        )}
        {subagent.steerable && onSteer !== undefined ? (
          <View style={styles.note}>
            <TextInput
              accessibilityLabel={MOBILE_COPY.subagentNotePlaceholder}
              editable={!noteSending}
              multiline
              onChangeText={(value) => {
                setNote(value);
                setNoteSent(false);
              }}
              placeholder={MOBILE_COPY.subagentNotePlaceholder}
              placeholderTextColor={colors.textTertiary}
              style={[
                styles.noteField,
                typography.body,
                {
                  backgroundColor: colors.instrumentWell,
                  borderColor: colors.edge,
                  color: colors.textPrimary,
                },
              ]}
              testID="mobile-subagent-note"
              value={tShared(note)}
            />
            {over > 0 ? (
              <Text style={[styles.meta, { color: colors.danger }]}>
                {MOBILE_COPY.subagentNoteTooLong(over)}
              </Text>
            ) : null}
            {noteSent ? (
              <Text style={[styles.meta, { color: colors.textSecondary }]}>
                {MOBILE_COPY.subagentNoteSent}
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: noteSending || note.trim().length === 0 || over > 0 }}
              disabled={noteSending || note.trim().length === 0 || over > 0}
              onPress={() => sendNote(subagent, onSteer)}
              style={[
                styles.noteSend,
                {
                  backgroundColor: colors.send,
                  opacity: noteSending || note.trim().length === 0 || over > 0 ? 0.5 : 1,
                },
              ]}
              testID="mobile-subagent-note-send"
            >
              <Text style={[typography.body, { color: colors.sendLabel, fontWeight: "600" }]}>
                {MOBILE_COPY.subagentNoteSend}
              </Text>
            </Pressable>
          </View>
        ) : null}
        {subagent.stoppable && onStop !== undefined ? (
          <Pressable
            accessibilityRole="button"
            disabled={stopping}
            onPress={() => confirm(MOBILE_COPY.subagentStopTitle, () => onStop(subagent))}
            style={[styles.stop, { backgroundColor: colors.control, opacity: stopping ? 0.5 : 1 }]}
            testID="mobile-subagent-stop"
          >
            <Icon color={colors.danger} name="stop" size={14} />
            <Text style={[typography.body, { color: colors.danger, fontWeight: "600" }]}>
              {MOBILE_COPY.subagentStop}
            </Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  const onStopLiveTasks = props.onStopLiveTasks;
  return (
    <BottomSheet
      onClose={props.onClose}
      testID="mobile-subagents-sheet"
      title={MOBILE_COPY.subagentsTitle}
      visible={props.visible}
    >
      <ScrollView contentContainerStyle={styles.content}>
        {notice === undefined ? null : (
          <Text style={[styles.notice, { color: colors.danger }]} testID="mobile-subagent-notice">
            {tShared(notice)}
          </Text>
        )}
        {open !== undefined ? (
          detail(open)
        ) : (
          <>
            {props.onOpenRequest === undefined ? null : (
              <ListRow
                label={t("Review request")}
                detail={
                  props.selectedThread?.waitingAsk === undefined
                    ? undefined
                    : tShared(mobileWaitingAskLine(props.selectedThread.waitingAsk))
                }
                detailLines={2}
                icon="chatbubble-outline"
                iconColor={colors.warning}
                onPress={() => {
                  props.onClose();
                  props.onOpenRequest?.();
                }}
                testID="mobile-subagents-request"
              />
            )}
            {workers.map((worker) => (
              <ListRow
                key={worker.threadId}
                label={formatScreenshotSafeLabel(worker.title)}
                detail={
                  worker.waitingAsk === undefined
                    ? t("Needs you")
                    : tShared(mobileWaitingAskLine(worker.waitingAsk))
                }
                detailLines={2}
                icon="people-outline"
                iconColor={colors.warning}
                onPress={() => {
                  props.onClose();
                  props.onOpenThread?.(worker);
                }}
                testID={`mobile-subagents-worker-${worker.threadId}`}
              />
            ))}
            {groups.waiting.map(row)}
            {groups.failed.map(row)}
            {props.goal === undefined ? null : (
              <ListRow
                label={GOAL_COPY.title}
                detail={props.goal.detail}
                detailLines={2}
                icon="flag-outline"
                onPress={() => {
                  props.onClose();
                  props.goal?.onOpen();
                }}
                testID="mobile-subagents-goal"
              />
            )}
            {props.subagents.length > 0 || props.liveTasks.length > 0 ? null : props.unanswered ===
              "reading" ? (
              <ActivityIndicator color={colors.accent} style={{ marginVertical: space.lg }} />
            ) : (
              <Text style={[typography.body, { color: colors.textSecondary }]}>
                {props.unanswered === "failed"
                  ? MOBILE_COPY.subagentsUnread
                  : MOBILE_COPY.subagentsEmpty}
              </Text>
            )}
            {groups.working.map(row)}
            {foldFinished ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showFinished }}
                onPress={() => setShowFinished((previous) => !previous)}
                style={styles.disclosure}
                testID="mobile-subagents-finished"
              >
                <Text style={[styles.rowTitle, { color: colors.textSecondary }]}>
                  {t`${groups.finished.length} finished`}
                </Text>
                <Icon
                  color={colors.textSecondary}
                  name={showFinished ? "chevron-down" : "chevron-forward"}
                  size={15}
                />
              </Pressable>
            ) : null}
            {foldFinished && !showFinished ? null : groups.finished.map(row)}
            {props.truncated === true ? (
              <Text
                style={[typography.caption, { color: colors.textSecondary }]}
                testID="mobile-subagents-truncated"
              >
                {MOBILE_COPY.subagentsTruncated}
              </Text>
            ) : null}
            {props.liveTasks.length === 0 ? null : (
              <View testID="mobile-live-tasks">
                <Text style={[styles.section, { color: colors.textSecondary }]}>
                  {MOBILE_COPY.subagentsBackgroundTasks}
                </Text>
                {props.liveTasks.map((task) => (
                  <View key={task.taskId} style={[styles.row, { borderBottomColor: colors.edge }]}>
                    <TaskMark color={colors.textSecondary} tone="working" />
                    <Text
                      numberOfLines={2}
                      style={[styles.rowTitle, { color: colors.textPrimary }]}
                    >
                      {task.description ?? task.taskId}
                    </Text>
                  </View>
                ))}
                {onStopLiveTasks === undefined ? null : (
                  <Pressable
                    accessibilityRole="button"
                    disabled={stopping}
                    onPress={() => confirm(MOBILE_COPY.liveTasksStopTitle, onStopLiveTasks)}
                    style={[
                      styles.stop,
                      { backgroundColor: colors.control, opacity: stopping ? 0.5 : 1 },
                    ]}
                    testID="mobile-live-tasks-stop"
                  >
                    <Icon color={colors.danger} name="stop" size={14} />
                    <Text style={[typography.body, { color: colors.danger, fontWeight: "600" }]}>
                      {MOBILE_COPY.liveTasksStop}
                    </Text>
                  </Pressable>
                )}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  pillPlace: { alignItems: "center", paddingBottom: space.sm },
  pillContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  pillText: { fontSize: typography.caption.fontSize, fontWeight: "500" },
  content: { paddingHorizontal: space.md, paddingBottom: space.xl },
  disclosure: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: space.sm },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  mark: { marginTop: 4 },
  rowBody: { flex: 1, gap: 2 },
  rowHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  rowTitle: { ...typography.body, flex: 1, fontWeight: "500" },
  time: { ...typography.detail, fontVariant: ["tabular-nums"] },
  meta: { ...typography.detail },
  latest: { ...typography.detail },
  section: {
    ...typography.caption,
    fontWeight: "600",
    marginTop: space.md,
    marginBottom: space.xs,
  },
  back: { flexDirection: "row", alignItems: "center", gap: 2, marginBottom: space.sm },
  stop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: space.lg,
    paddingVertical: 10,
    borderRadius: radii.sm,
  },
  notice: { ...typography.detail, marginBottom: space.sm },
  note: { marginTop: space.lg, gap: space.xs },
  noteField: {
    minHeight: 72,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    textAlignVertical: "top",
  },
  noteSend: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    borderRadius: radii.sm,
  },
});
