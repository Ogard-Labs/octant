import { useMemo } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { typography, useTheme } from "../../../design-system";
import { MOBILE_COPY } from "../../copy";
import { ComposerSurface } from "../../ui/ComposerSurface";
import { Icon } from "../../ui/Icon";

/**
 * Offered at the foot of the transcript while a turn runs and the reader has
 * scrolled away from it: one tap returns to the newest output and follows it
 * again (docs/design/thread-view.md › Streaming and earlier messages).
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
      <ComposerSurface contentStyle={styles.content} radius={18}>
        <Icon color={colors.accent} name="arrow-down" size={14} />
        <Text maxFontSizeMultiplier={1.6} style={styles.label}>
          {MOBILE_COPY.threadJumpToLatest}
        </Text>
      </ComposerSurface>
    </Pressable>
  );
}
