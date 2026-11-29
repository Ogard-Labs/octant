import { Platform, StyleSheet, View } from "react-native";
import { Split } from "react-native-screens/experimental";
import { useTheme } from "../../design-system";
import { inspectorColumnWidth, listColumnWidth, usesNativeSplitView } from "./columns";
import { PlaceSplitHost as DrawnSplitHost, type PlaceSplitHostProps } from "./PlaceSplitHost";

/**
 * Uses UIKit's native `UISplitViewController` (via `react-native-screens`
 * `Split.Host`) on iOS 26+ when the window shows columns, with a persistent
 * `Split.Inspector` child toggled via `showInspector` so the split controller
 * never remounts and loses the open thread or composer draft. Below iOS 26 it
 * falls back cleanly to drawn columns.
 */
export function PlaceSplitHost(props: PlaceSplitHostProps) {
  const { scheme } = useTheme();
  if (!usesNativeSplitView({ os: Platform.OS, version: Platform.Version }, props.width)) {
    return <DrawnSplitHost {...props} />;
  }
  const listWidth = listColumnWidth(props.width);
  const inspectorWidth = inspectorColumnWidth(props.width);
  return (
    <View style={styles.fill} testID="mobile-place-columns">
      <Split.Host
        colorScheme={scheme}
        columnMetrics={{
          minimumPrimaryColumnWidth: 300,
          maximumPrimaryColumnWidth: 380,
          preferredPrimaryColumnWidthOrFraction: listWidth,
          minimumInspectorColumnWidth: 300,
          maximumInspectorColumnWidth: 380,
          preferredInspectorColumnWidthOrFraction: inspectorWidth,
        }}
        displayModeButtonVisibility="automatic"
        onInspectorHide={props.onInspectorHide}
        preferredDisplayMode="oneBesideSecondary"
        preferredSplitBehavior="tile"
        primaryBackgroundStyle="sidebar"
        showInspector={props.showInspector}
        topColumnForCollapsing={props.hasOpenThread ? "secondary" : "primary"}
      >
        <Split.Column>{props.list}</Split.Column>
        <Split.Column>{props.thread}</Split.Column>
        <Split.Inspector>{props.inspector}</Split.Inspector>
      </Split.Host>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
