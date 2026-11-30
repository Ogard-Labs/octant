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
  const { colors, scheme } = useTheme();
  // A place with nothing in it steps back to a plain glass tile in the muted
  // ink, so the tiles that do hold something are what the eye lands on.
  const quiet = props.count === 0;
  const ink = quiet ? colors.textTertiary : props.hue;
  const stacked = props.stacked === true;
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
              minHeight: 78,
              justifyContent: "space-between",
              gap: 6,
              paddingHorizontal: 14,
              paddingVertical: 12,
            },
        top: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 7,
        },
        count: {
          fontSize: typography.large.fontSize,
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
      <LiquidGlassSurface
        contentStyle={styles.face}
        interactive
        radius={radii.md}
        tintColor={quiet ? undefined : withAlpha(props.hue, scheme === "dark" ? 0.16 : 0.12)}
      >
        {content}
      </LiquidGlassSurface>
    </Pressable>
  );
}
