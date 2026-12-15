import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { Icon } from "./Icon";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { transcriptTarget } from "./transcriptLayout";

export type ToolCallStatus = "running" | "done" | "failed";

export interface ToolCallRecordDetail {
  readonly inputText?: string;
  readonly inputTruncated?: boolean;
  readonly outputText?: string;
  readonly outputTruncated?: boolean;
  readonly outputWithheld?: "protected-path";
}

export interface ToolCall {
  readonly toolCallId?: string;
  readonly name: string;
  readonly status: ToolCallStatus;
  readonly summary: string;
  readonly record?: ToolCallRecordDetail;
}

export interface ToolActivityProps {
  /** One run of consecutive tool calls in a reply, oldest first. */
  readonly calls: ReadonlyArray<ToolCall>;
  /** Whether a settled run starts open rather than behind "N tool calls". */
  readonly defaultOpen: boolean;
  /** Whether a finished call starts with its summary showing (Reply detail High). */
  readonly defaultDetailOpen: boolean;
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
          fontFamily: typography.mono.fontFamily,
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
          padding: space.xs,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          borderRadius: radii.xs,
          backgroundColor: colors.instrumentWell,
          gap: 4,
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
  // A finished call folds its summary so a long run stays scannable; a
  // running or failed call keeps its detail in view.
  const hasPayload =
    call.record !== undefined ||
    (call.toolCallId !== undefined && props.onRequestRecords !== undefined);
  const collapsible = call.status === "done" && (call.summary.length > 0 || hasPayload);
  const [open, setOpen] = useState(props.defaultDetailOpen);
  const showSummary = call.summary.length > 0 && (!collapsible || open);
  const showRecord =
    (!collapsible || open) && (call.record !== undefined || props.recordsLoading === true);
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
        accessibilityLabel={`${call.name}, ${statusLabel(call.status)}`}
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
        style={[styles.top, collapsible ? styles.toggle : null]}
        testID="mobile-tool-part-toggle"
      >
        <Text numberOfLines={2} style={styles.name}>
          {call.name}
        </Text>
        {/* The check already says done; words are kept for the states that need attention. */}
        {call.status === "done" ? null : (
          <Text style={[styles.state, { color: tone }]}>{statusLabel(call.status)}</Text>
        )}
        {collapsible ? (
          <Icon
            color={colors.textTertiary}
            name={open ? "chevron-down" : "chevron-forward"}
            size={14}
            style={call.status === "done" ? { marginLeft: "auto" } : undefined}
          />
        ) : null}
      </Pressable>
      {showSummary ? (
        <Text style={styles.summary}>{formatScreenshotSafeLabel(call.summary, 600)}</Text>
      ) : null}
      {showRecord ? (
        <View style={styles.recordWell} testID="mobile-tool-call-record">
          {call.record === undefined ? (
            <Text style={styles.recordLabel}>Loading tool details…</Text>
          ) : (
            <>
              {call.record.inputText !== undefined ? (
                <>
                  <Text style={styles.recordLabel}>
                    Input{call.record.inputTruncated === true ? " (truncated)" : ""}
                  </Text>
                  <Text selectable style={styles.recordText}>
                    {formatScreenshotSafeLabel(call.record.inputText, 1200)}
                  </Text>
                </>
              ) : null}
              {call.record.outputWithheld === "protected-path" ? (
                <Text style={styles.recordLabel}>Output withheld (protected file)</Text>
              ) : call.record.outputText !== undefined ? (
                <>
                  <Text style={styles.recordLabel}>
                    Output{call.record.outputTruncated === true ? " (truncated)" : ""}
                  </Text>
                  <Text selectable style={styles.recordText}>
                    {formatScreenshotSafeLabel(call.record.outputText, 1600)}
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
    return (
      <View style={styles.folded} testID={props.testID ?? "mobile-tool-activity"}>
        <Pressable
          accessibilityLabel={failures === "" ? label : `${label}, ${failures}`}
          accessibilityRole="button"
          accessibilityState={{ expanded: false }}
          onPress={() => setExpanded(true)}
          style={[styles.top, styles.toggle]}
          testID="mobile-tool-activity-toggle"
        >
          <View style={styles.mark}>
            <Icon color={colors.textSecondary} name="construct-outline" size={11} />
          </View>
          <Text style={styles.quiet}>
            {label}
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
            style={[styles.top, styles.toggle]}
            testID="mobile-tool-activity-earlier"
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
