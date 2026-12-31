import { memo, useMemo } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from "react-native";
import type { StatusPresentation } from "@octant/theme/status-presentation";
import { space, typography, useRowColors, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import { STATUS_GLYPH_ICONS, statusInk } from "../ui/statusPresentation";
import { Text } from "../ui/Text";
import { automationRowText, type MobileAutomation } from "./automationsPresentation";
import { tShared } from "../language/translate";

/** A state's mark in its own ink; a run under way turns. */
export function StateMark(props: { readonly state: StatusPresentation; readonly size?: number }) {
  const { colors } = useTheme();
  const ink = statusInk(props.state.tone, colors);
  const size = props.size ?? 14;
  return props.state.glyph === "spinner" ? (
    <ActivityIndicator color={ink} size="small" style={{ transform: [{ scale: size / 20 }] }} />
  ) : (
    <Icon color={ink} name={STATUS_GLYPH_ICONS[props.state.glyph]} size={size} />
  );
}

/**
 * One automation in the list: its name, when it runs, and the state that
 * matters now with the next run and the last result.
 */
export const AutomationRow = memo(function AutomationRow(props: {
  readonly automation: MobileAutomation;
  readonly now: string;
  /** "Weekly notes · Studio", as far as either is worth saying. */
  readonly place: string;
  readonly selected?: boolean;
  readonly last: boolean;
  readonly onOpen: (automation: MobileAutomation) => void;
}) {
  const colors = useRowColors(props.selected === true);
  const { automation, now, place } = props;
  const words = automationRowText(automation.summary, now);
  const title = formatScreenshotSafeLabel(words.title);
  const notes = [
    ...(words.state === undefined ? [] : [tShared(words.state.label)]),
    ...words.notes,
  ];
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: { minHeight: 64, paddingLeft: space.md },
        selected: { backgroundColor: colors.selection },
        pressed: { backgroundColor: colors.controlHover },
        main: {
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          paddingRight: space.md,
          paddingVertical: 10,
        },
        separator: {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        text: { flex: 1, minWidth: 0, gap: 2 },
        title: { ...typography.rowLabel, color: colors.textPrimary },
        detail: { ...typography.detail, color: colors.textSecondary },
        state: { flexDirection: "row", alignItems: "center", gap: 6 },
        notes: { ...typography.meta, color: colors.textSecondary, flex: 1 },
        place: { ...typography.meta, color: colors.textTertiary },
      }),
    [colors],
  );
  return (
    <Pressable
      accessibilityLabel={[title, words.schedule, ...notes, place]
        .filter((part) => part !== "")
        .join(", ")}
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected === true }}
      {...(Platform.OS === "android" ? { android_ripple: { color: colors.controlPressed } } : {})}
      onPress={() => props.onOpen(automation)}
      style={({ pressed }) => [
        styles.row,
        props.selected === true ? styles.selected : pressed ? styles.pressed : null,
      ]}
      testID={`mobile-automation-${String(automation.summary.id)}`}
    >
      <View style={[styles.main, props.last ? null : styles.separator]}>
        <View style={styles.text}>
          <Text numberOfLines={2} style={styles.title}>
            {title}
          </Text>
          <Text numberOfLines={2} style={styles.detail}>
            {words.schedule}
          </Text>
          <View style={styles.state}>
            {words.state === undefined ? null : <StateMark state={words.state} />}
            <Text numberOfLines={2} style={styles.notes}>
              {words.state === undefined ? null : (
                <Text style={{ color: statusInk(words.state.tone, colors) }}>
                  {tShared(words.state.label)}
                  {words.notes.length === 0 ? "" : " · "}
                </Text>
              )}
              {words.notes.join(" · ")}
            </Text>
          </View>
          {place === "" ? null : (
            <Text numberOfLines={1} style={styles.place}>
              {place}
            </Text>
          )}
        </View>
        <Icon color={colors.textTertiary} name="chevron-forward" size={17} />
      </View>
    </Pressable>
  );
});
