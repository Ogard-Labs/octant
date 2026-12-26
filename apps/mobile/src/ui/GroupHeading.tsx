import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { space, typography, useTheme } from "../../design-system";
import { Icon } from "./Icon";
import { SIDEBAR_ROW } from "./sidebarRow";
import { tNumber } from "../language/translate";

/**
 * The one heading over a group of rows on a page: Threads' groups and shelves,
 * Pull requests' groups, Inbox's recent notifications, Home's computers. They
 * were three looks for one job (a plain label ruled to the edge, a semibold
 * one, and a smaller grey one), so a page with two of them read as two lists
 * (2026-11-30). A grouped list keeps the same type over its card
 * (`ListSection`). A group that folds is a button with a chevron.
 */
export function GroupHeading(props: {
  readonly label: string;
  /** How many the group holds, folded or open, so a fold never changes the heading. */
  readonly count?: number | undefined;
  /** Inside the workbench's sidebar, where rows stand in from the edge. */
  readonly inset?: boolean | undefined;
  readonly folded?: boolean | undefined;
  readonly onToggle?: (() => void) | undefined;
  /** A word at the heading's end that acts on the whole group, such as "Settle all 12". */
  readonly action?: { readonly label: string; readonly onPress: () => void } | undefined;
  readonly testID?: string | undefined;
}) {
  const { colors } = useTheme();
  const inset = props.inset === true;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        heading: {
          minHeight: inset ? 32 : 40,
          flexDirection: "row",
          alignItems: "flex-end",
          justifyContent: "space-between",
          gap: space.sm,
          paddingHorizontal: inset ? SIDEBAR_ROW.edge : space.md,
          paddingBottom: 6,
          marginTop: space.sm,
        },
        label: {
          flexShrink: 1,
          color: colors.textSecondary,
          fontSize: typography.section.fontSize,
          fontWeight: typography.section.fontWeight,
          letterSpacing: typography.section.letterSpacing,
          textTransform: typography.section.textTransform,
        },
        named: { flexShrink: 1, flexDirection: "row", alignItems: "baseline", gap: 6 },
        count: {
          color: colors.textTertiary,
          fontSize: typography.meta.fontSize,
          fontVariant: ["tabular-nums"],
        },
        grouped: { flex: 1, flexDirection: "row", alignItems: "flex-end", gap: space.sm },
        action: {
          color: colors.accent,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
          paddingVertical: 4,
        },
      }),
    [colors, inset],
  );
  const folded = props.folded === true;
  const count = props.count === undefined ? undefined : tNumber(props.count);
  const spoken = count === undefined ? undefined : `${props.label}, ${count}`;
  const content = (
    <>
      <View style={styles.named}>
        <Text style={styles.label}>{props.label}</Text>
        {count === undefined ? null : <Text style={styles.count}>{count}</Text>}
      </View>
      {props.onToggle === undefined ? null : (
        <Icon color={colors.textTertiary} name={folded ? "chevron-down" : "chevron-up"} size={15} />
      )}
    </>
  );
  if (props.action !== undefined) {
    const { label, onPress } = props.action;
    // The label and chevron toggle the fold; the action beside them is its own button.
    return (
      <View style={styles.heading}>
        {props.onToggle === undefined ? (
          <View
            accessibilityLabel={spoken}
            accessibilityRole="header"
            accessible
            style={styles.grouped}
            testID={props.testID}
          >
            {content}
          </View>
        ) : (
          <Pressable
            accessibilityLabel={spoken}
            accessibilityRole="button"
            accessibilityState={{ expanded: !folded }}
            onPress={props.onToggle}
            style={styles.grouped}
            testID={props.testID}
          >
            {content}
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={onPress}
          testID={props.testID === undefined ? undefined : `${props.testID}-action`}
        >
          <Text style={styles.action}>{label}</Text>
        </Pressable>
      </View>
    );
  }
  return props.onToggle === undefined ? (
    <View
      accessibilityLabel={spoken}
      accessibilityRole="header"
      accessible
      style={styles.heading}
      testID={props.testID}
    >
      {content}
    </View>
  ) : (
    <Pressable
      accessibilityLabel={spoken}
      accessibilityRole="button"
      accessibilityState={{ expanded: !folded }}
      onPress={props.onToggle}
      style={styles.heading}
      testID={props.testID}
    >
      {content}
    </Pressable>
  );
}
