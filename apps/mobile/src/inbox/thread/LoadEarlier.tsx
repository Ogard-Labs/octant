import { useMemo } from "react";
import { Pressable, StyleSheet } from "react-native";
import { Text } from "../../ui/Text";
import { typography, useTheme } from "../../../design-system";
import { MOBILE_COPY } from "../../copy";

export type LoadEarlierState = "idle" | "loading" | "failed";

/**
 * The top of a long thread: one tap puts the page of turns before the oldest
 * one shown above it, and the reader stays where they were
 * (docs/design/thread-view.md, Streaming and earlier messages).
 */
export function LoadEarlier(props: {
  readonly state: LoadEarlierState;
  readonly onPress: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        target: { minHeight: 44, alignItems: "center", justifyContent: "center" },
        label: { color: colors.accent, fontSize: typography.caption.fontSize, fontWeight: "500" },
      }),
    [colors],
  );
  const label =
    props.state === "loading"
      ? MOBILE_COPY.loadingEarlierTurns
      : props.state === "failed"
        ? MOBILE_COPY.loadEarlierTurnsFailed
        : MOBILE_COPY.loadEarlierTurns;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ busy: props.state === "loading" }}
      disabled={props.state === "loading"}
      onPress={props.onPress}
      style={({ pressed }) => [styles.target, pressed ? { opacity: 0.6 } : null]}
      testID="mobile-thread-load-earlier"
    >
      <Text maxFontSizeMultiplier={1.6} style={styles.label}>
        {label}
      </Text>
    </Pressable>
  );
}
