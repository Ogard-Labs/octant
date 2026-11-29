import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useTheme } from "../../design-system";
import { inspectorColumnWidth, listColumnWidth } from "./columns";

export interface PlaceSplitHostProps {
  readonly width: number;
  readonly list: ReactNode;
  readonly thread: ReactNode;
  readonly inspector: ReactNode;
  readonly showInspector: boolean;
}

/**
 * The list, the open thread and, where it fits, the inspector, drawn side by
 * side on every platform. UIKit's split view through the experimental native
 * split in `react-native-screens` was tried on iOS 26 and later: unbuilt, its
 * native side threw as an iPad opened Threads or Inbox and took the app down,
 * and built, its columns came up empty (iPad mini Simulator, iOS 27.2,
 * 2026-11-29).
 */
export function PlaceSplitHost(props: PlaceSplitHostProps) {
  const { colors } = useTheme();
  const listWidth = listColumnWidth(props.width);
  const inspectorWidth = inspectorColumnWidth(props.width);
  return (
    <View style={styles.row} testID="mobile-place-columns">
      <View style={{ width: listWidth }}>{props.list}</View>
      <View style={[styles.divider, { backgroundColor: colors.hairline }]} />
      <View style={styles.fill}>{props.thread}</View>
      {props.showInspector ? (
        <>
          <View style={[styles.divider, { backgroundColor: colors.hairline }]} />
          <View style={{ width: inspectorWidth }} testID="mobile-thread-inspector-column">
            {props.inspector}
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: "row" },
  fill: { flex: 1 },
  divider: { width: StyleSheet.hairlineWidth },
});
