import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { StateDots } from "./StateDots";
import type { StateDotsName } from "./dotMarks";
import { radii, typography, useTheme } from "../../design-system";

export interface CountTileProps {
  readonly label: string;
  readonly count: number;
  readonly mark: StateDotsName;
  /** The ink its threads' rows draw their mark in (DESIGN.md › Colour roles). */
  readonly hue: string;
  /** What it counts waits for the person, so its figure takes the mark's ink too. */
  readonly held?: boolean;
  readonly onPress: () => void;
  /** At the largest text sizes the tiles stack, each a full-width row. */
  readonly stacked?: boolean;
  /** A single strip of activity counts on the phone, above the waiting threads. */
  readonly compact?: boolean;
  readonly selected?: boolean;
  readonly testID?: string;
}

/**
 * One count: the mark of the state it counts and the figure on one line, the
 * state's name under them on the same edge. It is a quiet fill with no frame
 * and no colour of its own; only what waits for the person has a coloured
 * figure. Stacked, a tile is one row: mark, name, figure.
 */
export function CountTile(props: CountTileProps) {
  const { colors, increasedContrast } = useTheme();
  // A state nothing is in steps back, so the eye lands on those that hold something.
  const quiet = props.count === 0;
  const stacked = props.stacked === true;
  const compact = props.compact === true && !stacked;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        face: {
          borderRadius: radii.md,
          ...(increasedContrast
            ? { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.hairlineStrong }
            : null),
          // Side by side the tiles share the row; stacked each takes its height.
          ...(stacked
            ? {
                minHeight: 48,
                flexDirection: "row" as const,
                alignItems: "center" as const,
                gap: 12,
                paddingHorizontal: 12,
                paddingVertical: 8,
              }
            : {
                flex: 1,
                minHeight: compact ? 56 : 64,
                justifyContent: "center" as const,
                gap: 2,
                paddingHorizontal: 12,
                paddingVertical: 8,
              }),
        },
        top: { flexDirection: "row", alignItems: "center", gap: 8 },
        count: {
          fontSize: compact ? typography.rowLabel.fontSize : typography.large.fontSize,
          lineHeight: compact ? typography.rowLabel.lineHeight : 24,
          fontWeight: "600",
          fontVariant: ["tabular-nums"],
        },
        label: {
          ...(stacked ? { flex: 1 } : null),
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
        },
      }),
    [colors, compact, increasedContrast, stacked],
  );

  const mark = (
    <StateDots color={quiet ? colors.textTertiary : props.hue} name={props.mark} size={14} />
  );
  const count = (
    <Text
      style={[
        styles.count,
        { color: quiet ? colors.textTertiary : props.held ? props.hue : colors.textStrong },
      ]}
    >
      {props.count}
    </Text>
  );
  const label = (
    <Text numberOfLines={compact ? 0 : stacked ? 3 : 2} style={styles.label}>
      {props.label}
    </Text>
  );

  return (
    <Pressable
      accessibilityLabel={`${props.label}, ${props.count}`}
      accessibilityRole="button"
      accessibilityState={props.selected === undefined ? {} : { selected: props.selected }}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.face,
        {
          backgroundColor: pressed
            ? colors.controlPressed
            : props.selected
              ? colors.selection
              : colors.control,
        },
      ]}
      testID={props.testID}
    >
      {stacked ? (
        <>
          {mark}
          {label}
          {count}
        </>
      ) : (
        <>
          <View style={styles.top}>
            {mark}
            {count}
          </View>
          {label}
        </>
      )}
    </Pressable>
  );
}
