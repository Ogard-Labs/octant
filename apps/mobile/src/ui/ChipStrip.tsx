import { useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useTheme, withAlpha } from "../../design-system";

/** Closer to the end than this, the row has nothing more to show. */
const END_SLACK = 4;
const FADE_WIDTH = 40;

/**
 * A row of chips that scrolls sideways, its trailing edge fading into the
 * screen while more chips lie past it. Cut off with no fade, the last chip
 * looked like the row's end, and nothing said the row scrolls.
 */
export function ChipStrip(props: {
  readonly children: ReactNode;
  readonly contentContainerStyle?: StyleProp<ViewStyle>;
  /** Stands past the row's end and never scrolls away. */
  readonly end?: ReactNode;
  /** In the workbench's sidebar, whose tone the end fades into. */
  readonly embedded?: boolean | undefined;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}) {
  const { sheet, sidebarSheet } = useTheme();
  // A strip stands at the top of its list.
  const [page = "transparent"] = props.embedded === true ? sidebarSheet : sheet;
  const [width, setWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const [offset, setOffset] = useState(0);
  const more = width > 0 && contentWidth - width - offset > END_SLACK;
  return (
    <View style={styles.strip}>
      <View style={styles.row}>
        <ScrollView
          contentContainerStyle={props.contentContainerStyle}
          horizontal
          onContentSizeChange={(next) => setContentWidth(next)}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          onScroll={(event) => setOffset(event.nativeEvent.contentOffset.x)}
          scrollEventThrottle={32}
          showsHorizontalScrollIndicator={false}
          style={props.style}
          testID={props.testID}
        >
          {props.children}
        </ScrollView>
        {more ? (
          <LinearGradient
            colors={[withAlpha(page, 0), page]}
            end={{ x: 1, y: 0.5 }}
            pointerEvents="none"
            start={{ x: 0, y: 0.5 }}
            style={styles.fade}
          />
        ) : null}
      </View>
      {props.end}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { flexGrow: 0, flexDirection: "row", alignItems: "center" },
  row: { flex: 1 },
  fade: { position: "absolute", top: 0, right: 0, bottom: 0, width: FADE_WIDTH },
});
