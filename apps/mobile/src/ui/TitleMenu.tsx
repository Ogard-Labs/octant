import { Platform, StyleSheet, View, type StyleProp, type TextStyle } from "react-native";
import { useTheme } from "../../design-system";
import { BAR_TEXT_SCALE } from "../navigation/stageBar";
import { Icon } from "./Icon";
import { MoreMenu, type MoreMenuSection } from "./MoreMenu";
import { Text } from "./Text";

/**
 * A list's name that opens what else it can list: its other list, or what
 * narrows it. Those stood in rows of their own between the name and the first
 * row. A list narrowed to less than its name says takes the accent, as a
 * narrowing word in a filter line does.
 */
export function TitleMenu(props: {
  readonly title: string;
  /** What a screen reader hears before the title. */
  readonly spoken: string;
  readonly narrowed?: boolean | undefined;
  readonly sections: ReadonlyArray<MoreMenuSection>;
  readonly maxWidth?: number | undefined;
  readonly style: StyleProp<TextStyle>;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  const ink = props.narrowed === true ? { color: colors.accent } : null;
  return (
    <View style={styles.named}>
      {/* A button cannot be a heading as well, and a screen reader moves
          between places by their headings, so the name is said as one first. */}
      <View
        accessibilityLabel={props.title}
        accessibilityRole="header"
        accessible
        pointerEvents="none"
        style={styles.heading}
      />
      <MoreMenu
        label={`${props.spoken}, ${props.title}`}
        sections={props.sections}
        testID={props.testID}
      >
        <View style={[styles.title, { maxWidth: props.maxWidth }]}>
          <Text
            maxFontSizeMultiplier={BAR_TEXT_SCALE}
            numberOfLines={1}
            style={[props.style, styles.words, ink]}
          >
            {props.title}
          </Text>
          <Icon
            color={props.narrowed === true ? colors.accent : colors.textSecondary}
            name="chevron-down"
            size={13}
          />
        </View>
      </MoreMenu>
    </View>
  );
}

const styles = StyleSheet.create({
  named: { alignItems: "flex-start" },
  heading: { position: "absolute", top: 0, left: 0, width: 1, height: 1 },
  title: {
    minHeight: Platform.OS === "android" ? 48 : 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  words: { flexShrink: 1 },
});
