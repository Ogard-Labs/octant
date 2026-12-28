import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { radii, space, typography, useTheme } from "../../design-system";
import { issueStateIcon, issueStateInk } from "../ui/statusPresentation";
import { compactAge } from "../inbox/threadRowState";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import type { IssueListRow } from "./issueList";

/** One issue in the list, on the anatomy of a pull request's row. */
export function IssueRow(props: {
  readonly row: IssueListRow;
  readonly hidePlace: boolean;
  readonly last: boolean;
  readonly inset: boolean;
  readonly selected: boolean;
  readonly onOpen: (row: IssueListRow) => void;
}) {
  const { row, inset, selected } = props;
  const { colors } = useTheme();
  const stateInk = issueStateInk(row.state, colors);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: {
          minHeight: 56,
          flexDirection: "row",
          paddingLeft: inset ? 10 : space.md,
          ...(inset ? { marginHorizontal: space.sm, borderRadius: radii.sm } : null),
        },
        selected: { backgroundColor: colors.selection },
        pressed: { backgroundColor: colors.controlHover },
        glyph: { width: 20, marginTop: 10, marginRight: 10, alignItems: "center" },
        body: { flex: 1, paddingVertical: 8, paddingRight: inset ? 10 : space.md, gap: 3 },
        title: {
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          fontWeight: "500",
        },
        meta: { flexDirection: "row", alignItems: "center", gap: space.sm },
        place: { flex: 1 },
        // On a selected row the meta ink read below 4.5:1, as on a pull request's.
        metaText: {
          color: selected ? colors.textSecondary : colors.textTertiary,
          fontSize: typography.meta.fontSize,
        },
        number: { fontVariant: ["tabular-nums"] },
        separator: {
          position: "absolute",
          left: space.md + 30,
          right: 0,
          bottom: 0,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
      }),
    [colors, inset, selected],
  );
  const title = formatScreenshotSafeLabel(row.title, 256);
  const person = row.person === undefined ? undefined : formatScreenshotSafeLabel(row.person);
  const age = row.at === undefined ? "" : compactAge(row.at, new Date());
  const meta = [props.hidePlace ? undefined : row.place, person, age]
    .filter((part) => part !== undefined && part !== "")
    .join(" · ");
  return (
    <Pressable
      accessibilityLabel={[title, row.state.label, row.number, meta]
        .filter((part) => part !== "")
        .join(", ")}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => props.onOpen(row)}
      style={({ pressed }) => [
        styles.row,
        selected ? styles.selected : null,
        pressed ? styles.pressed : null,
      ]}
      testID={`mobile-issue-row-${row.number.replace("#", "")}`}
    >
      <View style={styles.glyph}>
        <Icon color={stateInk} name={issueStateIcon(row.state)} size={16} />
      </View>
      <View style={styles.body}>
        <Text numberOfLines={2} style={styles.title}>
          {title}
        </Text>
        <View style={styles.meta}>
          <Text numberOfLines={1} style={[styles.metaText, styles.place]}>
            {meta}
          </Text>
          <Text style={[styles.metaText, styles.number, { color: stateInk }]}>{row.number}</Text>
        </View>
      </View>
      {inset || props.last || selected ? null : (
        <View pointerEvents="none" style={styles.separator} />
      )}
    </Pressable>
  );
}
