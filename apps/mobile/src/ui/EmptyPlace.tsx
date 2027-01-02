import { use, useMemo } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { space, typography, useTheme } from "../../design-system";
import { PageFootContext } from "../navigation/pageFoot";

/**
 * What a place says when its list has nothing in it: one line in the middle,
 * and the way on. Over a landscape it stands in the sky, and the picture has
 * the rest of the page.
 */
export function EmptyPlace(props: {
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
  const inSky = use(PageFootContext)?.list === true;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        place: {
          ...(inSky ? {} : { flex: 1 }),
          minHeight: 240,
          alignItems: "center",
          justifyContent: "center",
          gap: space.xs,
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
    [colors, inSky],
  );
  return (
    <View style={styles.place}>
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
