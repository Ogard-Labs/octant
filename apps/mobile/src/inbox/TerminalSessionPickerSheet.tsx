import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  listMobileTerminalSessions,
  type MobileRemoteTransport,
  type TerminalSessionSummary,
} from "@octant/client-runtime";
import { radii, useTheme } from "../../design-system";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { BottomSheet } from "../ui/BottomSheet";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { spokenLocale, t, tShared } from "../language/translate";

export interface TerminalSessionPickerSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly transport: MobileRemoteTransport | undefined;
  readonly projectId: string | undefined;
  readonly selectedSessionId: string | undefined;
  readonly onSelect: (session: TerminalSessionSummary) => void;
}

const PROVIDER_NAMES: Readonly<Record<TerminalSessionSummary["provider"], string>> = {
  claude: t("Claude Code"),
  codex: t("Codex"),
};

/**
 * Lists recent Claude Code and Codex terminal sessions in the chosen Project's
 * folder on the host so a new folder or checkout thread can start with a read-only
 * text handoff from that session.
 */
export function TerminalSessionPickerSheet(props: TerminalSessionPickerSheetProps) {
  const { colors } = useTheme("sheet");
  const [loading, setLoading] = useState(false);
  const [sessions, setSessions] = useState<ReadonlyArray<TerminalSessionSummary>>([]);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!props.visible || props.transport === undefined || props.projectId === undefined) return;
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    void listMobileTerminalSessions(props.transport, props.projectId, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        setLoading(false);
        if (result.status === "ready") {
          setSessions(result.sessions);
        } else {
          setSessions([]);
          setError(result.message);
        }
      },
    );
    return () => controller.abort();
  }, [props.projectId, props.transport, props.visible]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        body: {
          paddingHorizontal: mobileSpacing.md,
          paddingBottom: mobileSpacing.lg,
          gap: mobileSpacing.sm,
        },
        note: {
          ...mobileTypography.caption,
          color: colors.textSecondary,
        },
        list: {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          borderRadius: radii.md,
          backgroundColor: colors.surfaceSolid,
          overflow: "hidden",
        },
        row: {
          flexDirection: "row",
          alignItems: "center",
          gap: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.md,
          paddingVertical: mobileSpacing.sm,
          minHeight: 52,
        },
        rowDivided: {
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.edge,
        },
        rowSelected: {
          backgroundColor: colors.selection,
        },
        rowText: { flex: 1, gap: 2 },
        rowTitle: {
          ...mobileTypography.detail,
          color: colors.textPrimary,
          fontWeight: "500",
        },
        rowMeta: {
          ...mobileTypography.caption,
          color: colors.textSecondary,
        },
      }),
    [colors],
  );

  return (
    <BottomSheet
      onClose={props.onClose}
      testID="mobile-terminal-session-picker"
      title={t("Start from terminal session")}
      visible={props.visible}
    >
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.note}>
          {t(
            "Sessions from Claude Code and Codex in this Project's folder, continued as a read-only text handoff.",
          )}
        </Text>
        {loading ? (
          <ActivityIndicator color={colors.accent} />
        ) : error !== undefined ? (
          <Text style={styles.note}>{tShared(error)}</Text>
        ) : sessions.length === 0 ? (
          <Text style={styles.note}>{t("No recent terminal sessions found in this folder.")}</Text>
        ) : (
          <View style={styles.list}>
            {sessions.map((session, index) => {
              const selected = String(session.sessionId) === props.selectedSessionId;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  key={`${session.provider}:${String(session.sessionId)}`}
                  onPress={() => {
                    props.onSelect(session);
                    props.onClose();
                  }}
                  style={[
                    styles.row,
                    index > 0 ? styles.rowDivided : null,
                    selected ? styles.rowSelected : null,
                  ]}
                  testID={`mobile-terminal-session-${String(index)}`}
                >
                  <Icon color={colors.textSecondary} name="terminal-outline" size={16} />
                  <View style={styles.rowText}>
                    <Text numberOfLines={2} style={styles.rowTitle}>
                      {session.title}
                    </Text>
                    <Text numberOfLines={1} style={styles.rowMeta}>
                      {`${PROVIDER_NAMES[session.provider]} · ${new Date(session.updatedAt).toLocaleString(spokenLocale())}`}
                    </Text>
                  </View>
                  {selected ? <Icon color={colors.accent} name="checkmark" size={18} /> : null}
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </BottomSheet>
  );
}
