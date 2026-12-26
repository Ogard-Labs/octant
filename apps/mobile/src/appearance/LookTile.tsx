import { useMemo, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { radii, typography, useTheme } from "../../design-system";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";

/** One choice shown as a small picture of itself with its name under it. */
export function LookTile(props: {
  readonly width: number;
  readonly height: number;
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly testID: string;
  /** The picture, drawn inside the tile's frame. */
  readonly children: ReactNode;
}) {
  const { colors } = useTheme();
  const { selected } = props;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        tile: { alignItems: "center", gap: 5, paddingBottom: 4 },
        pressed: { opacity: 0.72 },
        frame: { alignSelf: "stretch", borderRadius: radii.sm, borderWidth: 2, padding: 2 },
        picture: {
          flex: 1,
          overflow: "hidden",
          borderRadius: radii.sm - 4,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
        },
        check: {
          position: "absolute",
          right: 6,
          bottom: 6,
          width: 18,
          height: 18,
          borderRadius: radii.pill,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.accent,
        },
        name: {
          color: selected ? colors.textStrong : colors.textSecondary,
          fontSize: typography.caption.fontSize,
          lineHeight: typography.caption.lineHeight,
          fontWeight: selected ? "600" : "400",
          textAlign: "center",
        },
      }),
    [colors, selected],
  );
  return (
    <Pressable
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.tile,
        { width: props.width },
        pressed ? styles.pressed : null,
      ]}
      testID={props.testID}
    >
      <View
        style={[
          styles.frame,
          { height: props.height, borderColor: selected ? colors.accent : "transparent" },
        ]}
      >
        <View style={styles.picture}>{props.children}</View>
        {selected ? (
          <View style={styles.check} testID={`${props.testID}-check`}>
            <Icon color={colors.accentForeground} name="checkmark" size={12} />
          </View>
        ) : null}
      </View>
      <Text numberOfLines={2} style={styles.name}>
        {props.label}
      </Text>
    </Pressable>
  );
}
