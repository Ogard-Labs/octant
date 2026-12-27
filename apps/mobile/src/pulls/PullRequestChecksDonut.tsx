import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { radii, useTheme } from "../../design-system";
import { t } from "../language/translate";

export interface PullRequestChecksDonutProps {
  readonly passed: number;
  readonly failed: number;
  readonly pending: number;
  readonly total: number;
}

/**
 * Compact segmented checks meter using pure React Native views (no extra SVG
 * dependency). Draws proportional passed / failing / pending segments on a
 * quiet hairline track so a glance tells how far CI is along.
 */
export function PullRequestChecksDonut(props: PullRequestChecksDonutProps) {
  const { colors } = useTheme();
  const total = Math.max(1, props.total);
  const passedFlex = Math.max(0, props.passed);
  const failedFlex = Math.max(0, props.failed);
  const pendingFlex = Math.max(0, props.pending);
  const neutralFlex = Math.max(0, total - passedFlex - failedFlex - pendingFlex);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        track: {
          width: 36,
          height: 6,
          borderRadius: radii.pill,
          backgroundColor: colors.control,
          flexDirection: "row",
          overflow: "hidden",
        },
        passed: { backgroundColor: colors.success },
        failed: { backgroundColor: colors.danger },
        pending: { backgroundColor: colors.warning },
        neutral: { backgroundColor: colors.hairlineStrong },
      }),
    [colors],
  );

  return (
    <View
      accessibilityLabel={t`${String(props.passed)} of ${String(props.total)} checks passing`}
      style={styles.track}
      testID="mobile-pr-checks-donut"
    >
      {passedFlex > 0 ? <View style={[styles.passed, { flex: passedFlex }]} /> : null}
      {failedFlex > 0 ? <View style={[styles.failed, { flex: failedFlex }]} /> : null}
      {pendingFlex > 0 ? <View style={[styles.pending, { flex: pendingFlex }]} /> : null}
      {neutralFlex > 0 ? <View style={[styles.neutral, { flex: neutralFlex }]} /> : null}
    </View>
  );
}
