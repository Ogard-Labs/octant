import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { Icon } from "./Icon";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { radii, typography, useTheme, withAlpha } from "../../design-system";
import type { MobileIconName } from "./IconButton";

export interface CountTileProps {
  readonly label: string;
  readonly count: number;
  readonly icon: MobileIconName;
  /** The ink its threads' rows draw their state in (DESIGN.md › Colour roles). */
  readonly hue: string;
  readonly onPress: () => void;
  /** At the largest text sizes the tiles stack, each a full-width row. */
  readonly stacked?: boolean;
  /** A single strip of activity counts on the phone, above the waiting threads. */
  readonly compact?: boolean;
  readonly selected?: boolean;
  readonly testID?: string;
}

/**
 * One count tile: the ink of the state it counts on the count and the icon,
 * over a wash of that ink. Needs you was blue and To review purple while the
 * rows they open drew amber and green, so a state read in two colours on one
 * screen. The wash is 10%, the most the held tone takes. The icon and count
 * share the top line and the label has the tile's whole width under them: beside
 * the icon, "Needs you" was cut to "Needs y…" at the default size on a 390pt
 * screen. Stacked, a tile is one row: icon, label, count.
 */
export function CountTile(props: CountTileProps) {
  const { colors, increasedContrast } = useTheme();
  // A place with nothing in it steps back to a plain glass tile in the muted
  // ink, so the tiles that do hold something are what the eye lands on.
  const quiet = props.count === 0;
  const ink = quiet ? colors.textTertiary : props.hue;
  const stacked = props.stacked === true;
  const compact = props.compact === true && !stacked;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        // Side by side the tiles share the row; stacked each takes its height.
        pressable: stacked ? { borderRadius: radii.md } : { flex: 1, borderRadius: radii.md },
        face: stacked
          ? {
              minHeight: 54,
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingHorizontal: 14,
              paddingVertical: 10,
            }
          : {
              minHeight: compact ? 60 : 78,
              justifyContent: compact ? "center" : "space-between",
              gap: compact ? 2 : 6,
              paddingHorizontal: compact ? 4 : 14,
              paddingVertical: compact ? 6 : 12,
            },
        top: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: compact ? "center" : "space-between",
          gap: compact ? 4 : 7,
        },
        count: {
          fontSize: compact ? typography.rowLabel.fontSize : typography.large.fontSize,
          fontWeight: "700",
          letterSpacing: -0.4,
          fontVariant: ["tabular-nums"],
          lineHeight: compact ? typography.rowLabel.lineHeight : 28,
        },
        label: {
          ...(stacked ? { flex: 1 } : null),
          ...(compact ? { textAlign: "center" } : null),
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
        },
      }),
    [stacked, compact],
  );

  const icon = <Icon color={ink} name={props.icon} size={stacked ? 20 : 16} />;
  const count = <Text style={[styles.count, { color: ink }]}>{props.count}</Text>;
  const label = (
    <Text
      numberOfLines={compact ? 0 : stacked ? 3 : 2}
      style={[styles.label, { color: colors.textSecondary }]}
    >
      {props.label}
    </Text>
  );
  const content = stacked ? (
    <>
      {icon}
      {label}
      {count}
    </>
  ) : (
    <>
      <View style={styles.top}>
        {icon}
        {count}
      </View>
      {label}
    </>
  );

  return (
    <Pressable
      accessibilityLabel={`${props.label}, ${props.count}`}
      accessibilityRole="button"
      accessibilityState={props.selected === undefined ? {} : { selected: props.selected }}
      onPress={props.onPress}
      style={({ pressed }) => [styles.pressable, pressed ? { opacity: 0.82 } : null]}
      testID={props.testID}
    >
      <LiquidGlassSurface
        contentStyle={styles.face}
        interactive
        radius={radii.md}
        tintColor={quiet || increasedContrast ? undefined : withAlpha(props.hue, 0.1)}
      >
        {content}
      </LiquidGlassSurface>
      {props.selected ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { borderRadius: radii.md, borderColor: props.hue, borderWidth: 2 },
          ]}
        />
      ) : null}
    </Pressable>
  );
}
