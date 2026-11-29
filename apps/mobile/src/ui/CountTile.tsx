import { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Icon } from "./Icon";
import { typography, useTheme, withAlpha } from "../../design-system";
import type { MobileIconName } from "./IconButton";

export interface CountTileProps {
  readonly label: string;
  readonly count: number;
  readonly icon: MobileIconName;
  /** The palette hue that names this place (DESIGN.md › Colour). */
  readonly hue: string;
  readonly onPress: () => void;
  /** At the largest text sizes the tiles stack, each a full-width row. */
  readonly stacked?: boolean;
  readonly testID?: string;
}

/**
 * One count tile, the desktop sidebar's tile projected to the phone: a tint of
 * its place's hue, with the hue on the count and the icon. The icon and count
 * share the top line and the label has the tile's whole width under them: beside
 * the icon, "Needs you" was cut to "Needs y…" at the default size on a 390pt
 * screen. Stacked, a tile is one row: icon, label, count.
 */
export function CountTile(props: CountTileProps) {
  const { colors } = useTheme();
  // A place with nothing in it steps back to a plain glass tile in the muted
  // ink, so the tiles that do hold something are what the eye lands on.
  const quiet = props.count === 0;
  const ink = quiet ? colors.textTertiary : props.hue;
  const stacked = props.stacked === true;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        // Side by side the tiles share the row; stacked each takes its height.
        pressable: stacked ? { borderRadius: 16 } : { flex: 1, borderRadius: 16 },
        face: stacked
          ? {
              minHeight: 52,
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: 16,
              borderWidth: StyleSheet.hairlineWidth,
              overflow: "hidden",
            }
          : {
              minHeight: 74,
              justifyContent: "space-between",
              gap: 4,
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderRadius: 16,
              borderWidth: StyleSheet.hairlineWidth,
              overflow: "hidden",
            },
        top: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 7,
        },
        count: {
          fontSize: 24,
          fontWeight: "700",
          letterSpacing: -0.4,
          fontVariant: ["tabular-nums"],
          lineHeight: 28,
        },
        label: {
          ...(stacked ? { flex: 1 } : null),
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
        },
      }),
    [stacked],
  );

  const icon = <Icon color={ink} name={props.icon} size={stacked ? 20 : 16} />;
  const count = <Text style={[styles.count, { color: ink }]}>{props.count}</Text>;
  const label = (
    <Text numberOfLines={stacked ? 3 : 2} style={[styles.label, { color: colors.textSecondary }]}>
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
      onPress={props.onPress}
      style={({ pressed }) => [styles.pressable, pressed ? { opacity: 0.82 } : null]}
      testID={props.testID}
    >
      <View
        style={[
          styles.face,
          quiet
            ? { backgroundColor: colors.glassFillThin, borderColor: colors.glassStroke }
            : {
                backgroundColor: withAlpha(props.hue, 0.12),
                borderColor: withAlpha(props.hue, 0.22),
              },
        ]}
      >
        {content}
      </View>
    </Pressable>
  );
}
