import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { space, typography, useTheme } from "../../design-system";
import { Icon } from "./Icon";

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
          paddingHorizontal: space.md,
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
  const content = (
    <>
      <Text style={styles.label}>{props.label}</Text>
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
          <View accessibilityRole="header" accessible style={styles.grouped} testID={props.testID}>
            {content}
          </View>
        ) : (
          <Pressable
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
    <View accessibilityRole="header" accessible style={styles.heading} testID={props.testID}>
      {content}
    </View>
  ) : (
    <Pressable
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
