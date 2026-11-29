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
  readonly hasOpenThread: boolean;
  readonly onInspectorHide: () => void;
}

/**
 * Drawn multi-column split layout for Android tablets/foldables, iOS releases
 * before iOS 26, and the web mock. Kept in its own platform-neutral module so
 * `PlaceSplitHost.ios.tsx` can import it explicitly without Metro resolving a
 * `./PlaceSplitHost` import back to itself on iOS.
 */
export function PlaceSplitHostDrawn(props: PlaceSplitHostProps) {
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
