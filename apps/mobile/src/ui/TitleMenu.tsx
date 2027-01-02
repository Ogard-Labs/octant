import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type TextStyle,
} from "react-native";
import { typography, useTheme } from "../../design-system";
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
  readonly showAlternative?: boolean | undefined;
  readonly sections: ReadonlyArray<MoreMenuSection>;
  readonly maxWidth?: number | undefined;
  readonly style: StyleProp<TextStyle>;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  // Keep the full title menu in a narrow sidebar. Offer the other list directly when it fits.
  const other =
    props.showAlternative && (props.maxWidth ?? 0) >= 216
      ? props.sections[0]?.items.find((item) => item.checked === false)
      : undefined;
  const titleWidth =
    other && props.maxWidth
      ? props.maxWidth - Math.min(116, 24 + other.label.length * 8)
      : props.maxWidth;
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
        title={props.title}
      >
        <View style={[styles.title, { maxWidth: titleWidth }]}>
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
      {other ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={other.label}
          testID={props.testID + "-other-" + other.id}
          style={styles.other}
          onPress={other.onPress}
        >
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={BAR_TEXT_SCALE}
            style={[typography.detail, { color: colors.textSecondary }]}
          >
            {other.label}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  named: { flexDirection: "row", alignItems: "center" },
  other: {
    paddingHorizontal: 10,
    maxWidth: 116,
    minHeight: Platform.OS === "android" ? 48 : 44,
    justifyContent: "center",
  },
  heading: { position: "absolute", top: 0, left: 0, width: 1, height: 1 },
  title: {
    minHeight: Platform.OS === "android" ? 48 : 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  words: { flexShrink: 1 },
});
