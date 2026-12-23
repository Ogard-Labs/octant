import { useMemo } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { Icon } from "./Icon";
import type { MobileIconName } from "./symbols";
import { space, typography, useTheme } from "../../design-system";

/** What a place says when its list has nothing in it, in the middle of the page. */
export function EmptyPlace(props: {
  readonly icon: MobileIconName;
  readonly text: string;
  /** Ways on from here, such as clearing what narrows the list. */
  readonly actions?:
    | ReadonlyArray<{
        readonly label: string;
        readonly onPress: () => void;
        readonly testID?: string | undefined;
      }>
    | undefined;
}) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        place: {
          flex: 1,
          minHeight: 240,
          alignItems: "center",
          justifyContent: "center",
          gap: space.md,
          paddingHorizontal: 40,
        },
        text: {
          color: colors.textSecondary,
          fontSize: typography.body.fontSize,
          lineHeight: typography.body.lineHeight,
          textAlign: "center",
        },
        action: {
          minHeight: Platform.OS === "android" ? 48 : 44,
          justifyContent: "center",
          paddingHorizontal: space.md,
        },
        actionText: {
          color: colors.accent,
          fontSize: typography.body.fontSize,
          lineHeight: typography.body.lineHeight,
          textAlign: "center",
        },
      }),
    [colors],
  );
  return (
    <View style={styles.place}>
      <Icon color={colors.textTertiary} name={props.icon} size={40} />
      <Text style={styles.text}>{props.text}</Text>
      {props.actions === undefined ? null : (
        <View>
          {props.actions.map((action) => (
            <Pressable
              accessibilityRole="button"
              key={action.label}
              onPress={action.onPress}
              style={({ pressed }) => [styles.action, pressed ? { opacity: 0.6 } : null]}
              testID={action.testID}
            >
              <Text style={styles.actionText}>{action.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}
