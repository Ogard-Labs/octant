import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { MenuView, type MenuAction } from "@expo/ui/community/menu";
import { radii, typography, useTheme } from "../../design-system";
import type { ChoicePillProps } from "./ChoicePill";
import { Icon } from "./Icon";

/** No option is called this, so the menu can tell the action from a choice. */
const ACTION_ID = "choice-pill:action";

/** A filter as a Material 3 dropdown chip backed by Compose's DropdownMenu. */
export function ChoicePill<Id extends string>(props: ChoicePillProps<Id>) {
  const { colors, scheme } = useTheme();
  const chosen = props.options.find((option) => option.id === props.selected);
  const on = props.neutral !== undefined && props.selected !== props.neutral;
  const look = props.look ?? "pill";

  const setting = look === "setting";
  const styles = useMemo(
    () =>
      StyleSheet.create({
        target: { minHeight: 48, minWidth: 48, justifyContent: "center" },
        pill: {
          minHeight: 34,
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          paddingHorizontal: 13,
          paddingVertical: 6,
          borderRadius: radii.sm,
          borderWidth: 1,
          borderColor: on ? colors.accent : colors.hairlineStrong,
          backgroundColor: on ? colors.selection : colors.control,
        },
        bare: {
          backgroundColor: "transparent",
          borderWidth: 0,
          paddingHorizontal: 2,
          paddingVertical: 2,
        },
        label: {
          maxWidth: 180,
          color: on ? colors.accent : colors.textSecondary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
        setting: { minHeight: 48, paddingHorizontal: 10 },
        settingName: {
          ...typography.detail,
          color: colors.textPrimary,
          flexGrow: 1,
          flexShrink: 1,
        },
        title: {
          maxWidth: 300,
          color: colors.textStrong,
          fontSize: typography.large.fontSize,
          fontWeight: "600",
          textDecorationLine: "underline",
          textDecorationColor: colors.textTertiary,
        },
      }),
    [colors, on],
  );

  return (
    <MenuView
      actions={[
        ...props.options.map(
          (option): MenuAction => ({
            id: option.id,
            title: option.label,
            state: option.id === props.selected ? "on" : "off",
          }),
        ),
        ...(props.action === undefined ? [] : [{ id: ACTION_ID, title: props.action.label }]),
      ]}
      colorScheme={scheme}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === ACTION_ID) {
          props.action?.onPress();
          return;
        }
        const matched = props.options.find((option) => option.id === nativeEvent.event);
        if (matched !== undefined) props.onSelect(matched.id);
      }}
      testID={props.testID}
    >
      <View
        accessibilityLabel={chosen === undefined ? props.title : `${props.title}, ${chosen.label}`}
        accessibilityRole="button"
        accessible
        style={styles.target}
      >
        <View
          style={[
            styles.pill,
            look === "pill" ? null : styles.bare,
            setting ? styles.setting : null,
          ]}
        >
          {setting ? <Text style={styles.settingName}>{props.title}</Text> : null}
          <Text
            numberOfLines={setting ? undefined : 1}
            style={[
              styles.label,
              setting ? { flexShrink: 1 } : null,
              look === "title" ? styles.title : null,
            ]}
          >
            {chosen?.label ?? props.title}
          </Text>
          <Icon color={on ? colors.accent : colors.textTertiary} name="chevron-down" size={14} />
        </View>
      </View>
    </MenuView>
  );
}
