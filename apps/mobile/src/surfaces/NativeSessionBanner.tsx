import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  adoptMobileCodeNativeSession,
  adoptMobileWorkNativeSession,
  loadMobileCodeNativeSessions,
  loadMobileWorkNativeSessions,
  type CodeNativeSessions,
  type MobileRemoteTransport,
  type WorkNativeSessions,
} from "@octant/client-runtime";
import { radii, useTheme } from "../../design-system";
import { usePolledResource } from "../runtime/usePolledResource";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { BottomSheet } from "../ui/BottomSheet";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";

export interface NativeSessionBannerProps {
  readonly transport: MobileRemoteTransport | undefined;
  readonly mode: "work" | "code";
  readonly threadId: string;
  readonly emptyThread: boolean;
  readonly actsAsHostPerson: boolean;
  readonly watchingOnly: boolean;
  readonly onAdopted: () => void;
}

/**
 * Surfaces adopted external provider sessions (with expandable imported
 * conversation history) and, on an empty Work or Code thread for the host's
 * own person, lets them pick an earlier provider session to continue.
 */
export function NativeSessionBanner(props: NativeSessionBannerProps) {
  const { colors } = useTheme();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();

  const load = useCallback(async (): Promise<
    CodeNativeSessions | WorkNativeSessions | undefined
  > => {
    if (props.transport === undefined) return undefined;
    return props.mode === "code"
      ? loadMobileCodeNativeSessions({ transport: props.transport, threadId: props.threadId })
      : loadMobileWorkNativeSessions({ transport: props.transport, threadId: props.threadId });
  }, [props.mode, props.threadId, props.transport]);

  const resource = usePolledResource(load, {
    intervalMs: 30_000,
    enabled: props.transport !== undefined,
  });
  const data = resource.value;

  const styles = useMemo(
    () =>
      StyleSheet.create({
        banner: {
          marginHorizontal: mobileSpacing.md,
          marginBottom: mobileSpacing.xs,
          paddingHorizontal: mobileSpacing.sm,
          paddingVertical: mobileSpacing.xs,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          backgroundColor: colors.surfaceSolid,
          gap: mobileSpacing.xs,
        },
        row: {
          flexDirection: "row",
          alignItems: "center",
          gap: mobileSpacing.xs,
        },
        title: {
          ...mobileTypography.caption,
          flex: 1,
          color: colors.textSecondary,
          fontWeight: "500",
        },
        action: {
          ...mobileTypography.caption,
          color: colors.accent,
          fontWeight: "500",
        },
        historyBox: {
          maxHeight: 220,
          borderRadius: radii.sm,
          backgroundColor: colors.instrumentWell,
          padding: mobileSpacing.sm,
        },
        message: {
          marginBottom: mobileSpacing.xs,
          gap: 2,
        },
        role: {
          ...mobileTypography.meta,
          color: colors.textSecondary,
          fontWeight: "600",
        },
        messageText: {
          ...mobileTypography.caption,
          color: colors.textPrimary,
        },
        sheetBody: {
          paddingHorizontal: mobileSpacing.md,
          paddingBottom: mobileSpacing.lg,
          gap: mobileSpacing.xs,
        },
        sessionRow: {
          paddingVertical: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.sm,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          backgroundColor: colors.surfaceSolid,
          gap: 2,
        },
        sessionTitle: {
          ...mobileTypography.body,
          color: colors.textPrimary,
          fontWeight: "500",
        },
        sessionMeta: {
          ...mobileTypography.caption,
          color: colors.textSecondary,
        },
      }),
    [colors],
  );

  if (data === undefined) return null;

  const adopt = async (nativeSessionId: string) => {
    if (props.transport === undefined || busy) return;
    setBusy(true);
    setNote(undefined);
    try {
      const outcome =
        props.mode === "code"
          ? await adoptMobileCodeNativeSession({
              transport: props.transport,
              threadId: props.threadId,
              nativeSessionId,
            })
          : await adoptMobileWorkNativeSession({
              transport: props.transport,
              threadId: props.threadId,
              nativeSessionId,
            });
      if (
        outcome.kind === "code-native-session-adopted" ||
        outcome.kind === "work-native-session-adopted"
      ) {
        setPickerOpen(false);
        await resource.reload();
        props.onAdopted();
      } else {
        setNote(outcome.message);
      }
    } finally {
      setBusy(false);
    }
  };

  if (data.adopted !== undefined) {
    const history = data.adopted.history;
    const messageCount = history?.status === "imported" ? history.messages.length : 0;
    return (
      <View style={styles.banner} testID="mobile-native-session-adopted">
        <View style={styles.row}>
          <Icon color={colors.textSecondary} name="swap-horizontal-outline" size={14} />
          <Text numberOfLines={1} style={styles.title}>
            Continued from external session
            {messageCount > 0 ? ` · ${String(messageCount)} imported` : ""}
          </Text>
          {history?.status === "imported" ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => setHistoryOpen((open) => !open)}
              testID="mobile-native-session-history-toggle"
            >
              <Text style={styles.action}>{historyOpen ? "Hide history" : "Show history"}</Text>
            </Pressable>
          ) : null}
        </View>
        {historyOpen && history?.status === "imported" ? (
          <ScrollView nestedScrollEnabled style={styles.historyBox}>
            {history.omittedMessages !== undefined && history.omittedMessages > 0 ? (
              <Text style={styles.sessionMeta}>
                {`${String(history.omittedMessages)} earlier ${
                  history.omittedMessages === 1 ? "message" : "messages"
                } omitted`}
              </Text>
            ) : null}
            {history.messages.map((entry, index) => (
              <View key={index} style={styles.message}>
                <Text style={styles.role}>
                  {entry.role === "person" ? "You" : "Agent"}
                  {entry.tools !== undefined && entry.tools.length > 0
                    ? ` · ${entry.tools.join(", ")}`
                    : ""}
                </Text>
                <Text style={styles.messageText}>
                  {entry.text}
                  {entry.clipped === true ? "…" : ""}
                </Text>
              </View>
            ))}
          </ScrollView>
        ) : null}
      </View>
    );
  }

  if (
    !props.emptyThread ||
    !props.actsAsHostPerson ||
    props.watchingOnly ||
    data.sessions.length === 0
  ) {
    return null;
  }

  return (
    <>
      <View style={styles.banner} testID="mobile-native-session-offer">
        <View style={styles.row}>
          <Icon color={colors.textSecondary} name="time-outline" size={14} />
          <Text style={styles.title}>
            {`${String(data.sessions.length)} earlier provider ${
              data.sessions.length === 1 ? "session" : "sessions"
            } available`}
          </Text>
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setPickerOpen(true)}
            testID="mobile-native-session-pick"
          >
            <Text style={styles.action}>Continue session…</Text>
          </Pressable>
        </View>
      </View>
      <BottomSheet
        onClose={() => setPickerOpen(false)}
        title="Continue an earlier session"
        visible={pickerOpen}
      >
        <View style={styles.sheetBody}>
          {data.sessions.map((session) => (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              key={String(session.nativeSessionId)}
              onPress={() => void adopt(String(session.nativeSessionId))}
              style={styles.sessionRow}
              testID={`mobile-native-session-${String(session.nativeSessionId)}`}
            >
              <Text numberOfLines={2} style={styles.sessionTitle}>
                {session.title ?? String(session.nativeSessionId).slice(0, 12)}
              </Text>
              <Text style={styles.sessionMeta}>
                {new Date(session.lastModified).toLocaleString()}
                {session.gitBranch === undefined ? "" : ` · ${session.gitBranch}`}
              </Text>
            </Pressable>
          ))}
          {note === undefined ? null : <Text style={styles.sessionMeta}>{note}</Text>}
        </View>
      </BottomSheet>
    </>
  );
}
