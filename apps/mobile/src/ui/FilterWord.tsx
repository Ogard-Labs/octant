import { useMemo } from "react";
import { Pressable, StyleSheet } from "react-native";
import { space, useTheme } from "../../design-system";
import { FILTER_WORD } from "./filterLine";
import { Icon } from "./Icon";
import type { MobileIconName } from "./symbols";
import { Text } from "./Text";

/**
 * A filter that opens its own sheet or clears itself, in the line where
 * ChoicePills name theirs: words with no fill, in the accent once they narrow.
 */
export function FilterWord(props: {
  /** Absent on a button that is its icon alone. */
  readonly label?: string;
  readonly spoken: string;
  readonly icon?: MobileIconName;
  readonly chevron?: boolean;
  readonly on?: boolean;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  const ink = props.on === true ? colors.accent : colors.textSecondary;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        word: {
          minHeight: FILTER_WORD.height,
          flexDirection: "row",
          alignItems: "center",
          gap: FILTER_WORD.gap,
        },
        pressed: { opacity: 0.6 },
        label: { maxWidth: FILTER_WORD.maxWidth, ...FILTER_WORD.text },
      }),
    [],
  );
  return (
    <Pressable
      accessibilityLabel={props.spoken}
      accessibilityRole="button"
      hitSlop={{ left: space.sm, right: space.sm }}
      onPress={props.onPress}
      style={({ pressed }) => [styles.word, pressed ? styles.pressed : null]}
      testID={props.testID}
    >
      {props.icon === undefined ? null : (
        <Icon color={ink} name={props.icon} size={props.label === undefined ? 20 : 14} />
      )}
      {props.label === undefined ? null : (
        <Text numberOfLines={1} style={[styles.label, { color: ink }]}>
          {props.label}
        </Text>
      )}
      {props.chevron === true ? (
        <Icon color={ink} name="chevron-down" size={FILTER_WORD.chevron} />
      ) : null}
    </Pressable>
  );
}
