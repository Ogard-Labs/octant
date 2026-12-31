import { useMemo, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { radii, space, typography, useTheme } from "../../design-system";
import { withAlpha } from "../../design-system/tone";
import { Icon } from "./Icon";
import { SIDEBAR_ROW } from "./sidebarRow";
import { tNumber } from "../language/translate";

const BAR_HEIGHT = 36;
/** The bar is under the least a finger needs, and the room around it takes the rest. */
const BAR_SLOP = { top: 6, bottom: 4 } as const;
const HEADING_WASH = 0.045;

/**
 * The one heading over a group of rows on a page: Threads' groups and shelves,
 * Pull requests' groups, Inbox's recent notifications, Home's computers. It is
 * the desktop's slim bar: the name, its count right after it, and at the end
 * what acts on the group. In the workbench's sidebar it is words alone. A
 * group that folds is a button with a chevron.
 */
export function GroupHeading(props: {
  readonly label: string;
  /** How many the group holds, folded or open, so a fold never changes the heading. */
  readonly count?: number | undefined;
  /** Inside the workbench's sidebar, where rows stand in from the edge. */
  readonly inset?: boolean | undefined;
  /** One of the shelves at a list's foot, which stand close so the list keeps its room. */
  readonly shelf?: boolean | undefined;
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
          minHeight: BAR_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: space.sm,
          marginTop: props.shelf ? space.xs : inset ? space.sm : 12,
          ...(inset
            ? { paddingHorizontal: SIDEBAR_ROW.edge }
            : {
                // The words start on the rows' edge, and the bar reaches past them.
                marginHorizontal: space.sm,
                marginBottom: props.shelf ? 0 : space.xs,
                paddingHorizontal: space.sm,
                borderRadius: radii.sm,
                backgroundColor: withAlpha(colors.textStrong, HEADING_WASH),
              }),
        },
        label: {
          flexShrink: 1,
          color: inset ? colors.textSecondary : colors.textStrong,
          ...typography.section,
        },
        named: { flexShrink: 1, flexDirection: "row", alignItems: "baseline", gap: 6 },
        count: {
          color: colors.textTertiary,
          fontSize: typography.section.fontSize,
          fontVariant: ["tabular-nums"],
        },
        note: { flexShrink: 0, fontSize: typography.meta.fontSize, fontWeight: "600" },
        marked: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm },
        name: { flex: 1, flexDirection: "row", alignItems: "baseline", gap: 6 },
        more: { width: 44, height: BAR_HEIGHT, alignItems: "center", justifyContent: "center" },
        fold: { height: BAR_HEIGHT, justifyContent: "center" },
        grouped: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm },
        action: {
          color: colors.accent,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
      }),
    [colors, inset, props.shelf],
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
      <Icon
        color={colors.textTertiary}
        name={folded ? "chevron-forward" : "chevron-down"}
        size={15}
      />
    );
  const content = (
    <>
      <View style={styles.named}>{name}</View>
      {chevron}
    </>
  );
  if (props.mark !== undefined || props.more !== undefined) {
    return (
      <View style={styles.heading}>
        <Pressable
          accessibilityLabel={spoken}
          accessibilityRole={props.onToggle === undefined ? "header" : "button"}
          accessibilityState={props.onToggle === undefined ? {} : { expanded: !folded }}
          disabled={props.onToggle === undefined}
          onLongPress={props.more?.onPress}
          hitSlop={BAR_SLOP}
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
            hitSlop={BAR_SLOP}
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
      hitSlop={BAR_SLOP}
      onPress={props.onToggle}
      style={styles.heading}
      testID={props.testID}
    >
      {content}
    </Pressable>
  );
}
