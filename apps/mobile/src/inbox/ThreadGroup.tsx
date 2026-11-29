import { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Icon } from "../ui/Icon";
import type { MobileInboxRow } from "@octant/client-runtime";
import { space, typography, useTheme } from "../../design-system";
import { ThreadRow } from "./ThreadRow";

/**
 * Threads on the page itself, under a heading with a hairline to the edge. A
 * group that folds shows its count while it is closed.
 */
export function ThreadGroup(props: {
  /** Absent where the rows need no heading: the list's first group. */
  readonly label?: string | undefined;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly onOpen: (row: MobileInboxRow) => void;
  readonly folded?: boolean;
  readonly onToggle?: (() => void) | undefined;
  readonly selectedKey?: string | undefined;
  readonly inset?: boolean | undefined;
  readonly testID?: string;
}) {
  const { colors } = useTheme();
  const inset = props.inset === true;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        heading: {
          minHeight: inset ? 30 : 40,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: inset ? "space-between" : "flex-start",
          gap: 10,
          paddingHorizontal: inset ? 16 : space.md,
          marginTop: inset ? space.sm + 2 : space.sm,
        },
        label: {
          color: inset ? colors.textTertiary : colors.textSecondary,
          fontSize: inset ? 12 : typography.detail.fontSize,
          fontWeight: inset ? "500" : "400",
        },
        line: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.hairline },
      }),
    [colors, inset],
  );
  const { label, onToggle, rows } = props;
  const folded = props.folded === true;
  const shown = folded && label !== undefined ? `${label} (${rows.length})` : label;
  const heading =
    shown === undefined ? null : (
      <>
        <Text style={styles.label}>{shown}</Text>
        {inset ? null : <View style={styles.line} />}
        {onToggle === undefined ? null : (
          <Icon
            color={colors.textTertiary}
            name={folded ? "chevron-down" : "chevron-up"}
            size={inset ? 13 : 15}
          />
        )}
      </>
    );
  return (
    <View testID={props.testID}>
      {heading === null ? null : onToggle === undefined ? (
        <View accessibilityRole="header" accessible style={styles.heading}>
          {heading}
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: !folded }}
          onPress={onToggle}
          style={styles.heading}
          testID={props.testID === undefined ? undefined : `${props.testID}-toggle`}
        >
          {heading}
        </Pressable>
      )}
      {folded
        ? null
        : rows.map((row, index) => {
            const key = `${row.hostId}:${row.mode}:${row.threadId}`;
            const next = rows[index + 1];
            const nextKey =
              next === undefined ? undefined : `${next.hostId}:${next.mode}:${next.threadId}`;
            const nextSelected = props.selectedKey !== undefined && nextKey === props.selectedKey;
            return (
              <ThreadRow
                inset={props.inset}
                key={key}
                last={index === rows.length - 1 || nextSelected}
                onOpen={props.onOpen}
                row={row}
                selected={props.selectedKey !== undefined && props.selectedKey === key}
              />
            );
          })}
    </View>
  );
}
