import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { MenuView, type MenuAction } from "@expo/ui/community/menu";
import { radii, typography, useTheme, withAlpha } from "../../design-system";
import type { ChoicePillProps } from "./ChoicePill";
import { Icon } from "./Icon";

/** A filter as a Material 3 dropdown chip backed by Compose's DropdownMenu. */
export function ChoicePill<Id extends string>(props: ChoicePillProps<Id>) {
  const { colors, scheme } = useTheme();
  const chosen = props.options.find((option) => option.id === props.selected);
  const on = props.neutral !== undefined && props.selected !== props.neutral;
  const look = props.look ?? "pill";

  const styles = useMemo(
    () =>
      StyleSheet.create({
        pill: {
          minHeight: 44,
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          paddingHorizontal: 13,
          paddingVertical: 6,
          borderRadius: radii.sm,
          borderWidth: 1,
          borderColor: on ? colors.accent : colors.hairlineStrong,
          backgroundColor: on
            ? withAlpha(colors.accent, scheme === "dark" ? 0.22 : 0.12)
            : colors.control,
        },
        bare: {
          backgroundColor: "transparent",
          borderWidth: 0,
          minHeight: 44,
          paddingHorizontal: 2,
          paddingVertical: 2,
        },
        label: {
          maxWidth: 180,
          color: on ? colors.accent : colors.textSecondary,
          fontSize: typography.body.fontSize,
          fontWeight: "500",
        },
        title: {
          maxWidth: 300,
          color: colors.textPrimary,
          fontSize: typography.large.fontSize,
          fontWeight: "600",
          textDecorationLine: "underline",
          textDecorationColor: colors.textTertiary,
        },
        quiet: { fontSize: typography.detail.fontSize },
      }),
    [colors, on, scheme],
  );

  return (
    <MenuView
      actions={props.options.map(
        (option): MenuAction => ({
          id: option.id,
          title: option.label,
          state: option.id === props.selected ? "on" : "off",
        }),
      )}
      colorScheme={scheme}
      onPressAction={({ nativeEvent }) => {
        const matched = props.options.find((option) => option.id === nativeEvent.event);
        if (matched !== undefined) props.onSelect(matched.id);
      }}
      testID={props.testID}
    >
      <View
        accessibilityLabel={`${props.title}, ${chosen?.label ?? ""}`}
        accessibilityRole="button"
        accessible
        style={[styles.pill, look === "pill" ? null : styles.bare]}
      >
        <Text
          numberOfLines={1}
          style={[
            styles.label,
            look === "title" ? styles.title : look === "quiet" ? styles.quiet : null,
          ]}
        >
          {chosen?.label ?? props.title}
        </Text>
        <Icon color={on ? colors.accent : colors.textTertiary} name="chevron-down" size={14} />
      </View>
    </MenuView>
  );
}
