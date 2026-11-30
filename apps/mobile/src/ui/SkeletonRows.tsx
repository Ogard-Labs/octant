import { useEffect, useMemo, useRef } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { radii, space, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { useReduceMotion } from "./useReduceMotion";

// Title widths that read as a list and not as a table.
const WIDTHS = ["72%", "54%", "81%", "63%", "47%", "69%"] as const;

/**
 * The shape of a list while its first read is on its way: rows of the height
 * the real ones have, breathing slowly, still under Reduce Motion. A spinner
 * in an empty page said only that something would come; these say what, and
 * the list does not jump when it does (maintainer request, 2026-11-30).
 */
export function SkeletonRows(props: {
  readonly rows?: number;
  /** Rows without the leading mark, as Pull requests draws them. */
  readonly plain?: boolean;
  readonly testID?: string;
}) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const breath = useRef(new Animated.Value(0.55)).current;
  useEffect(() => {
    if (reduceMotion) {
      breath.setValue(0.7);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breath, { toValue: 1, duration: 800, useNativeDriver: true }),
        Animated.timing(breath, { toValue: 0.55, duration: 800, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [breath, reduceMotion]);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: {
          minHeight: 60,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingHorizontal: space.md,
        },
        mark: { width: 30, height: 30, borderRadius: radii.sm, backgroundColor: colors.control },
        lines: { flex: 1, gap: 8 },
        line: { height: 12, borderRadius: radii.xs, backgroundColor: colors.control },
        second: { width: "38%", height: 10 },
      }),
    [colors],
  );
  return (
    <Animated.View
      accessibilityLabel={MOBILE_COPY.loadingList}
      accessibilityRole="progressbar"
      accessible
      style={{ opacity: breath }}
      testID={props.testID ?? "mobile-list-skeleton"}
    >
      {Array.from({ length: props.rows ?? 5 }, (_, index) => (
        <View key={index} style={styles.row}>
          {props.plain === true ? null : <View style={styles.mark} />}
          <View style={styles.lines}>
            <View style={[styles.line, { width: WIDTHS[index % WIDTHS.length] }]} />
            <View style={[styles.line, styles.second]} />
          </View>
        </View>
      ))}
    </Animated.View>
  );
}
