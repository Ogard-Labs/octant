import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { radii, typography, useTheme } from "../../design-system";
import { ComposerSurface } from "./ComposerSurface";
import { turnElapsed } from "./turnTime";

/** What the running turn is doing, floating over the end of the transcript. */
export function WorkingPill(props: {
  readonly label: string;
  /** What a screen reader hears where the label reads on into the clock. */
  readonly spoken?: string | undefined;
  /** When the turn started; absent, the pill names the state alone. */
  readonly since?: string | undefined;
}) {
  const { colors } = useTheme();
  const { label, since, spoken } = props;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (since === undefined) return;
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 1_000);
    return () => clearInterval(timer);
  }, [since]);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        place: { alignItems: "center", paddingBottom: 8 },
        content: { paddingHorizontal: 14, paddingVertical: 8 },
        text: {
          color: colors.textPrimary,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
          fontVariant: ["tabular-nums"],
        },
      }),
    [colors],
  );
  const clock = since === undefined ? "" : turnElapsed(since, now);
  return (
    <View pointerEvents="none" style={styles.place}>
      <ComposerSurface interactive={false} contentStyle={styles.content} radius={radii.pill}>
        {/* The clock ticks for the eye; a screen reader hears the state once. */}
        <Text
          accessibilityLabel={spoken ?? label}
          maxFontSizeMultiplier={1.6}
          style={styles.text}
          testID="mobile-composer-busy"
        >
          {clock === "" ? label : `${label}${spoken === undefined ? " · " : " "}${clock}`}
        </Text>
      </ComposerSurface>
    </View>
  );
}
