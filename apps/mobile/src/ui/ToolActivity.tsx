import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { callArgument, toolDisplayName, toolKind, toolPreview } from "@octant/domain/tool-kinds";
import { Text } from "./Text";
import { Icon } from "./Icon";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { shortenHomeFolder } from "../security/homeFolder";
import { pressFeedback, transcriptTarget } from "./transcriptLayout";
import { t, tShared } from "../language/translate";

/**
 * "stopped" is a call the person's Stop ended and "unfinished" one its turn
 * left behind when it ended. Neither failed, so neither counts as a failure.
 */
export type ToolCallStatus = "running" | "done" | "failed" | "denied" | "stopped" | "unfinished";

export interface ToolCallRecordDetail {
  readonly inputText?: string;
  readonly inputTruncated?: boolean;
  readonly outputText?: string;
  readonly outputTruncated?: boolean;
  readonly outputWithheld?: "protected-path";
}

export interface ToolCall {
  readonly toolCallId?: string;
  /** As the provider names the tool; the row says it in words. */
  readonly name: string;
  readonly status: ToolCallStatus;
  readonly summary: string;
  /** What the call was asked to do, where the computer kept it apart from the summary. */
  readonly argument?: string;
  /** How long the call ran, in words. */
  readonly timing?: string;
  readonly record?: ToolCallRecordDetail;
}

export interface ToolActivityProps {
  /** One run of consecutive tool calls in a reply, oldest first. */
  readonly calls: ReadonlyArray<ToolCall>;
  /** Whether a settled run starts open rather than behind "N tool calls". */
  readonly defaultOpen: boolean;
  /** Whether a finished call starts with its summary showing (Reply detail High). */
  readonly defaultDetailOpen: boolean;
  /** "Worked for 1m 5s", said before the run's count. */
  readonly workedFor?: string | undefined;
  /** Told whether the run is open: when drawn, and when the person opens it. */
  readonly onOpenChange?: (open: boolean) => void;
  /** Lazily requests full kept tool-call records when the person opens a call. */
  readonly onRequestRecords?: (() => void) | undefined;
  readonly recordsLoading?: boolean | undefined;
  readonly testID?: string;
}

/**
 * Past this many rows an open run shows only its latest ones behind "+N
 * earlier": a long agent run otherwise pushed the answer several screens
 * below the calls that produced it.
 */
const VISIBLE_ROWS = 5;
const ROW_HEIGHT = 24;
const MARK_SIZE = 20;

function statusLabel(status: ToolCallStatus): string {
  switch (status) {
    case "running":
      return MOBILE_COPY.toolStatusRunning;
    case "failed":
      return MOBILE_COPY.toolStatusFailed;
    case "denied":
      return MOBILE_COPY.toolStatusDenied;
    case "stopped":
      return MOBILE_COPY.toolStatusStopped;
    case "unfinished":
      return MOBILE_COPY.notFinished;
    case "done":
      return MOBILE_COPY.toolStatusDone;
  }
}

function useActivityStyles() {
  const { colors } = useTheme();
  return useMemo(
    () => ({
      colors,
      styles: StyleSheet.create({
        folded: { maxWidth: "100%" },
        rail: { width: "100%" },
        row: { flexDirection: "row", alignItems: "stretch", gap: space.xs },
        railColumn: { width: MARK_SIZE, alignItems: "center" },
        railLine: {
          flex: 1,
          width: StyleSheet.hairlineWidth * 2,
          backgroundColor: colors.hairline,
        },
        railSpacer: { flex: 1 },
        mark: {
          width: MARK_SIZE,
          height: MARK_SIZE,
          borderRadius: MARK_SIZE / 2,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          backgroundColor: colors.glassFillThin,
        },
        body: { flex: 1, minWidth: 0 },
        top: { minHeight: ROW_HEIGHT, flexDirection: "row", alignItems: "center", gap: space.xs },
        toggle: { minHeight: transcriptTarget },
        name: {
          flexShrink: 1,
          color: colors.textSecondary,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
        },
        namePreviewed: { maxWidth: "65%" },
        preview: {
          flex: 1,
          minWidth: 0,
          color: colors.textTertiary,
          fontSize: typography.caption.fontSize,
        },
        command: { fontFamily: typography.mono.fontFamily },
        timing: { color: colors.textTertiary, fontSize: typography.meta.fontSize },
        workedFor: {
          color: colors.textTertiary,
          fontSize: typography.caption.fontSize,
          lineHeight: ROW_HEIGHT,
        },
        quiet: {
          flexShrink: 1,
          color: colors.textSecondary,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
        },
        state: {
          marginLeft: "auto",
          maxWidth: "50%",
          fontSize: typography.meta.fontSize,
          fontWeight: "500",
        },
        summary: {
          paddingBottom: space.xs,
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: 19,
        },
        recordWell: {
          marginBottom: space.xs,
          padding: space.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          borderRadius: radii.sm,
          backgroundColor: colors.instrumentWell,
          gap: 6,
        },
        recordLabel: {
          color: colors.textTertiary,
          fontSize: typography.meta.fontSize,
          fontWeight: "600",
        },
        recordText: {
          color: colors.textPrimary,
          fontFamily: typography.mono.fontFamily,
          fontSize: typography.meta.fontSize,
          lineHeight: 16,
        },
      }),
    }),
    [colors],
  );
}

type ActivityStyles = ReturnType<typeof useActivityStyles>;

/** One rung of the rail: the line above and below a round mark, then the row. */
function RailRow(props: {
  readonly look: ActivityStyles;
  readonly interactive: boolean;
  readonly first: boolean;
  readonly last: boolean;
  readonly mark: React.ReactNode;
  readonly children: React.ReactNode;
}) {
  const { styles } = props.look;
  return (
    <View style={styles.row}>
      <View style={styles.railColumn}>
        <View
          style={{ height: ((props.interactive ? transcriptTarget : ROW_HEIGHT) - MARK_SIZE) / 2 }}
        >
          {props.first ? null : <View style={styles.railLine} />}
        </View>
        <View style={styles.mark}>{props.mark}</View>
        {props.last ? <View style={styles.railSpacer} /> : <View style={styles.railLine} />}
      </View>
      <View style={styles.body}>{props.children}</View>
    </View>
  );
}

function CallRow(props: {
  readonly look: ActivityStyles;
  readonly call: ToolCall;
  readonly first: boolean;
  readonly last: boolean;
  readonly defaultDetailOpen: boolean;
  readonly onRevealDetail: () => void;
  readonly onRequestRecords?: (() => void) | undefined;
  readonly recordsLoading?: boolean | undefined;
}) {
  const { colors, styles } = props.look;
  const { call } = props;
  // Stop leaves the host's own sentence as the call's summary, which the
  // row's word already says; a call left unfinished has no result to give.
  const ended = call.status === "stopped" || call.status === "unfinished";
  // A finished call folds its summary so a long run stays scannable; a
  // running or failed call keeps its detail in view.
  const hasPayload =
    call.argument !== undefined ||
    call.record !== undefined ||
    (call.toolCallId !== undefined && props.onRequestRecords !== undefined);
  const collapsible = call.status === "done" && (call.summary.length > 0 || hasPayload);
  const [open, setOpen] = useState(props.defaultDetailOpen);
  // A provider can give a call's raw arguments as its summary: the row reads
  // what they ask for, and only the opened detail holds them.
  const askedInSummary =
    call.argument === undefined ? callArgument(call.name, call.summary) : undefined;
  const showSummary =
    !ended &&
    call.summary.length > 0 &&
    call.summary !== call.argument &&
    (collapsible ? open : askedInSummary === undefined);
  const showArgument = collapsible && open && call.argument !== undefined;
  const showRecord =
    (!collapsible || open) && (call.record !== undefined || props.recordsLoading === true);
  const kind = toolKind(call.name);
  const name = tShared(toolDisplayName(call.name));
  // What the row already shows in full below is not said twice.
  const previewLine =
    showArgument || (showSummary && call.argument === undefined)
      ? undefined
      : toolPreview(kind, call.argument ?? (call.status === "stopped" ? undefined : call.summary));
  const preview =
    previewLine === undefined || previewLine.startsWith("{")
      ? undefined
      : shortenHomeFolder(previewLine);
  const tone =
    call.status === "failed"
      ? colors.danger
      : call.status === "running"
        ? colors.attention
        : colors.textTertiary;
  const mark =
    call.status === "running" ? (
      <ActivityIndicator
        color={colors.attention}
        size="small"
        style={{ transform: [{ scale: 0.6 }] }}
      />
    ) : ended || call.status === "denied" ? (
      <Icon color={colors.textTertiary} name="ellipse-outline" size={12} />
    ) : (
      <Icon
        color={call.status === "failed" ? colors.danger : colors.success}
        name={call.status === "failed" ? "close" : "checkmark"}
        size={12}
      />
    );
  return (
    <RailRow
      first={props.first}
      last={props.last}
      look={props.look}
      mark={mark}
      interactive={collapsible}
    >
      <Pressable
        accessibilityLabel={[name, preview, statusLabel(call.status), call.timing]
          .filter((part) => part !== undefined)
          .join(", ")}
        accessibilityRole={collapsible ? "button" : "text"}
        accessibilityState={collapsible ? { expanded: open } : {}}
        disabled={!collapsible}
        onPress={() => {
          if (!open) {
            props.onRevealDetail();
            props.onRequestRecords?.();
          }
          setOpen(!open);
        }}
        testID="mobile-tool-part-toggle"
        {...pressFeedback(colors.textPrimary, [styles.top, collapsible ? styles.toggle : null])}
      >
        <Text
          numberOfLines={preview === undefined ? 2 : 1}
          style={[styles.name, preview === undefined ? null : styles.namePreviewed]}
        >
          {name}
        </Text>
        {preview === undefined ? null : (
          <Text
            numberOfLines={1}
            style={[styles.preview, kind === "command" ? styles.command : null]}
            testID="mobile-tool-part-preview"
          >
            {preview}
          </Text>
        )}
        {/* The check already says done, and the hollow circle not finished; words are kept
        for the states a person looks for. */}
        {call.status === "done" || call.status === "unfinished" ? null : (
          <Text style={[styles.state, { color: tone }]}>{statusLabel(call.status)}</Text>
        )}
        {call.timing === undefined ? null : (
          <Text style={[styles.timing, call.status === "done" ? { marginLeft: "auto" } : null]}>
            {call.timing}
          </Text>
        )}
        {collapsible ? (
          <Icon
            color={colors.textTertiary}
            name={open ? "chevron-down" : "chevron-forward"}
            size={14}
            style={call.timing === undefined ? { marginLeft: "auto" } : undefined}
          />
        ) : null}
      </Pressable>
      {showArgument ? (
        <Text selectable style={[styles.recordText, { paddingBottom: space.xs }]}>
          {shortenHomeFolder(call.argument ?? "", 1200)}
        </Text>
      ) : null}
      {showSummary ? (
        <Text style={styles.summary}>{shortenHomeFolder(call.summary, 600)}</Text>
      ) : null}
      {showRecord ? (
        <View style={styles.recordWell} testID="mobile-tool-call-record">
          {call.record === undefined ? (
            <Text style={styles.recordLabel}>{t("Loading tool details…")}</Text>
          ) : (
            <>
              {call.record.inputText !== undefined ? (
                <>
                  <Text style={styles.recordLabel}>
                    {call.record.inputTruncated === true ? t`Input (truncated)` : t`Input`}
                  </Text>
                  <Text selectable style={styles.recordText}>
                    {shortenHomeFolder(call.record.inputText, 1200)}
                  </Text>
                </>
              ) : null}
              {call.record.outputWithheld === "protected-path" ? (
                <Text style={styles.recordLabel}>{t("Output withheld (protected file)")}</Text>
              ) : call.record.outputText !== undefined ? (
                <>
                  <Text style={styles.recordLabel}>
                    {call.record.outputTruncated === true ? t`Output (truncated)` : t`Output`}
                  </Text>
                  <Text selectable style={styles.recordText}>
                    {shortenHomeFolder(call.record.outputText, 1600)}
                  </Text>
                </>
              ) : null}
            </>
          )}
        </View>
      ) : null}
    </RailRow>
  );
}

/**
 * Consecutive tool calls share a rail of round status marks.
 * A settled run folds behind "N tool calls" unless the Reply
 * detail level opens it (docs/design/thread-view.md › Transcript).
 */
export function ToolActivity(props: ToolActivityProps) {
  const look = useActivityStyles();
  const { colors, styles } = look;
  const settled = props.calls.every((call) => call.status !== "running");
  // A new call can arrive after the earlier ones have already folded. Keep
  // it visible while it runs, and retain a run the person opened by hand.
  const [expanded, setExpanded] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);
  const open = !settled || props.defaultOpen || expanded || showEarlier;
  const failed = props.calls.filter((call) => call.status === "failed").length;
  const { onOpenChange } = props;
  useEffect(() => onOpenChange?.(open), [onOpenChange, open]);

  if (!open) {
    const label =
      props.calls.length === 1
        ? MOBILE_COPY.toolCallsOne
        : MOBILE_COPY.toolCalls(props.calls.length);
    const failures = failed > 0 ? MOBILE_COPY.toolCallsFailed(failed) : "";
    const lead = props.workedFor === undefined ? [] : [props.workedFor];
    return (
      <View style={styles.folded} testID={props.testID ?? "mobile-tool-activity"}>
        <Pressable
          accessibilityLabel={[...lead, label, ...(failures === "" ? [] : [failures])].join(", ")}
          accessibilityRole="button"
          accessibilityState={{ expanded: false }}
          onPress={() => setExpanded(true)}
          testID="mobile-tool-activity-toggle"
          {...pressFeedback(colors.textPrimary, [styles.top, styles.toggle])}
        >
          <View style={styles.mark}>
            <Icon color={colors.textSecondary} name="construct-outline" size={11} />
          </View>
          <Text style={styles.quiet}>
            {[...lead, label].join(" · ")}
            {failures !== "" ? (
              <Text style={{ color: colors.danger }}>{` · ${failures}`}</Text>
            ) : null}
          </Text>
          <Icon color={colors.textTertiary} name="chevron-forward" size={14} />
        </Pressable>
      </View>
    );
  }

  const hidden = showEarlier ? 0 : Math.max(0, props.calls.length - VISIBLE_ROWS);
  const visible = props.calls.slice(hidden);
  return (
    <View style={styles.rail} testID={props.testID ?? "mobile-tool-activity"}>
      {props.workedFor === undefined ? null : (
        <Text style={styles.workedFor}>{props.workedFor}</Text>
      )}
      {hidden > 0 ? (
        <RailRow
          first
          interactive
          last={false}
          look={look}
          mark={<Icon color={colors.textSecondary} name="ellipsis-horizontal" size={11} />}
        >
          <Pressable
            accessibilityRole="button"
            onPress={() => setShowEarlier(true)}
            testID="mobile-tool-activity-earlier"
            {...pressFeedback(colors.textPrimary, [styles.top, styles.toggle])}
          >
            <Text style={styles.quiet}>{MOBILE_COPY.toolCallsEarlier(hidden)}</Text>
          </Pressable>
        </RailRow>
      ) : null}
      {visible.map((call, index) => (
        <CallRow
          call={call}
          defaultDetailOpen={props.defaultDetailOpen}
          first={hidden === 0 && index === 0}
          // Calls are append-only within a reply, so their position is stable.
          key={hidden + index}
          last={index === visible.length - 1}
          look={look}
          onRevealDetail={() => setExpanded(true)}
          onRequestRecords={props.onRequestRecords}
          recordsLoading={props.recordsLoading}
        />
      ))}
    </View>
  );
}
