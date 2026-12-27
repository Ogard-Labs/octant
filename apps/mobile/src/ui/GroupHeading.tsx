import { useMemo, type ReactNode } from "react";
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
  /** A mark of the group's own ahead of its name, such as a folder's. */
  readonly mark?: ReactNode;
  /** How the group stands, at the heading's end so it does not read as its count: "Needs you". */
  readonly note?: { readonly text: string; readonly tone: string } | undefined;
  /** Opens what can be done with the group itself. */
  readonly more?: { readonly label: string; readonly onPress: () => void } | undefined;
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
        note: { flexShrink: 0, fontSize: typography.meta.fontSize, fontWeight: "600" },
        marked: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm },
        name: { flex: 1, flexDirection: "row", alignItems: "baseline", gap: 6 },
        own: { alignItems: "center", paddingBottom: 0 },
        more: { width: 44, height: 40, alignItems: "center", justifyContent: "center" },
        fold: { height: 40, justifyContent: "center" },
        grouped: { flex: 1, flexDirection: "row", alignItems: "flex-end", gap: space.sm },
        action: {
          color: colors.accent,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
          paddingTop: 4,
        },
      }),
    [colors, inset],
  );
  const folded = props.folded === true;
  const count = props.count === undefined ? undefined : tNumber(props.count);
  const spoken =
    count === undefined && props.note === undefined
      ? undefined
      : [props.label, count, props.note?.text].filter((part) => part !== undefined).join(", ");
  const name = (
    <>
      <Text style={styles.label}>{props.label}</Text>
      {count === undefined ? null : <Text style={styles.count}>{count}</Text>}
    </>
  );
  const chevron =
    props.onToggle === undefined ? null : (
      <Icon color={colors.textTertiary} name={folded ? "chevron-down" : "chevron-up"} size={15} />
    );
  const content = (
    <>
      <View style={styles.named}>{name}</View>
      {chevron}
    </>
  );
  if (props.mark !== undefined || props.more !== undefined) {
    return (
      <View style={[styles.heading, styles.own]}>
        <Pressable
          accessibilityLabel={spoken}
          accessibilityRole={props.onToggle === undefined ? "header" : "button"}
          accessibilityState={props.onToggle === undefined ? {} : { expanded: !folded }}
          disabled={props.onToggle === undefined}
          onLongPress={props.more?.onPress}
          onPress={props.onToggle}
          style={styles.marked}
          testID={props.testID}
        >
          {props.mark}
          <View style={styles.name}>{name}</View>
          {props.note === undefined ? null : (
            <Text style={[styles.note, { color: props.note.tone }]}>{props.note.text}</Text>
          )}
        </Pressable>
        {props.more === undefined ? null : (
          <Pressable
            accessibilityLabel={props.more.label}
            accessibilityRole="button"
            onPress={props.more.onPress}
            style={styles.more}
            testID={props.testID === undefined ? undefined : `${props.testID}-more`}
          >
            <Icon color={colors.textSecondary} name="ellipsis-horizontal" size={18} />
          </Pressable>
        )}
        {chevron === null ? null : (
          // In line with every other group's. The name is the button a screen reader finds.
          <Pressable
            accessibilityElementsHidden
            accessible={false}
            hitSlop={{ right: space.md }}
            importantForAccessibility="no-hide-descendants"
            onPress={props.onToggle}
            style={styles.fold}
          >
            {chevron}
          </Pressable>
        )}
      </View>
    );
  }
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
