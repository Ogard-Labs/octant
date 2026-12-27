import { useEffect, useMemo } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { typography, useTheme } from "../../design-system";
import { NEW_BUTTON_CLEARANCE } from "../navigation/places";
import { ComposerSurface } from "../ui/ComposerSurface";
import type { ThreadChangeNotice } from "./threadChanges";
import { t } from "../language/translate";

const SHOWN_MS = 5_000;

/** Keep refusals available to read and dismiss, alongside the one Undo. */
export function UndoNotice(props: {
  readonly notice: ThreadChangeNotice;
  readonly reasons: string | undefined;
  readonly onUndo: (() => void) | undefined;
  readonly onGone: () => void;
}) {
  const { colors } = useTheme();
  const { notice, onGone, reasons } = props;
  useEffect(() => {
    if (reasons !== undefined) return;
    const timer = setTimeout(onGone, SHOWN_MS);
    return () => clearTimeout(timer);
  }, [notice, onGone, reasons]);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        place: {
          position: "absolute",
          left: 16,
          right: 16,
          bottom: NEW_BUTTON_CLEARANCE,
          alignItems: "center",
        },
        content: { paddingHorizontal: 16, maxWidth: "100%" },
        summary: {
          minHeight: 44,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
        },
        text: { flexShrink: 1, color: colors.textPrimary, fontSize: typography.detail.fontSize },
        reasons: { maxHeight: 156, marginBottom: 12 },
        button: { minHeight: 44, justifyContent: "center" },
        undo: {
          color: colors.accent,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
        },
      }),
    [colors],
  );
  return (
    <View pointerEvents="box-none" style={styles.place}>
      <ComposerSurface contentStyle={styles.content} radius={22}>
        <View style={styles.summary}>
          <Text accessibilityLiveRegion="polite" style={styles.text}>
            {notice.text}
          </Text>
          {props.onUndo === undefined ? null : (
            <Pressable
              accessibilityRole="button"
              hitSlop={6}
              onPress={props.onUndo}
              style={styles.button}
              testID="mobile-thread-undo"
            >
              <Text style={styles.undo}>{t("Undo")}</Text>
            </Pressable>
          )}
          {reasons === undefined ? null : (
            <Pressable accessibilityRole="button" onPress={onGone} style={styles.button}>
              <Text style={styles.undo}>{t("Close")}</Text>
            </Pressable>
          )}
        </View>
        {reasons === undefined ? null : (
          <ScrollView style={styles.reasons}>
            <Text style={styles.text}>{reasons}</Text>
          </ScrollView>
        )}
      </ComposerSurface>
    </View>
  );
}
