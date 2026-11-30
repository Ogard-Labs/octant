import { useMemo } from "react";
import { Pressable, StyleSheet } from "react-native";
import { Text } from "../../ui/Text";
import { radii, typography, useTheme } from "../../../design-system";
import { MOBILE_COPY } from "../../copy";
import { ComposerSurface } from "../../ui/ComposerSurface";
import { Icon } from "../../ui/Icon";

/**
 * Offered at the foot of the transcript while the reader has scrolled away
 * from its end: one tap returns to the newest turn and follows it again
 * (docs/design/thread-view.md › Streaming and earlier messages). It was
 * offered only while a turn ran, so a long finished thread had no way down
 * but the thumb.
 */
export function JumpToLatest(props: { readonly onPress: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        target: { minHeight: 44, justifyContent: "center" },
        content: {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 14,
          paddingVertical: 8,
        },
        label: {
          color: colors.textPrimary,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
        },
      }),
    [colors],
  );
  return (
    <Pressable
      accessibilityLabel={MOBILE_COPY.threadJumpToLatest}
      accessibilityRole="button"
      onPress={props.onPress}
      style={({ pressed }) => [styles.target, pressed ? { opacity: 0.6 } : null]}
      testID="mobile-thread-jump-to-latest"
    >
      <ComposerSurface contentStyle={styles.content} radius={radii.pill}>
        <Icon color={colors.accent} name="arrow-down" size={14} />
        <Text maxFontSizeMultiplier={1.6} style={styles.label}>
          {MOBILE_COPY.threadJumpToLatest}
        </Text>
      </ComposerSurface>
    </Pressable>
  );
}
