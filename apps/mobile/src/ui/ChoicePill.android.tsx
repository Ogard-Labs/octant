import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { MenuView } from "@expo/ui/community/menu";
import { radii, typography, useTheme } from "../../design-system";
import type { ChoicePillProps } from "./ChoicePill";
import { choiceMenuLabel, choicePillLabels } from "./choicePillLabels";
import { Icon } from "./Icon";
import { useAndroidMenu } from "./useAndroidMenu";

/** No option is called this, so the menu can tell the action from a choice. */
const ACTION_ID = "choice-pill:action";

/** A Material 3 dropdown backed by Compose's DropdownMenu. */
export function ChoicePill<Id extends string>(props: ChoicePillProps<Id>) {
  const { colors, increasedContrast, scheme } = useTheme();
  const { label, spoken } = choicePillLabels(props);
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
          paddingHorizontal: 12,
          paddingVertical: 6,
          borderRadius: radii.sm,
          ...(increasedContrast ? { borderWidth: 1, borderColor: colors.hairlineStrong } : null),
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
        setting: { minHeight: 48, paddingHorizontal: 16 },
        settingName: {
          ...typography.rowLabel,
          color: colors.textPrimary,
          flexGrow: 1,
          flexShrink: 1,
        },
        title: {
          maxWidth: 300,
          color: colors.accent,
          fontSize: typography.large.fontSize,
          fontWeight: "600",
        },
      }),
    [colors, increasedContrast, on],
  );

  const actions = useAndroidMenu([
    ...props.options.map((option) => ({
      id: option.id,
      label: choiceMenuLabel(option),
      checked: option.id === props.selected,
    })),
    ...(props.action === undefined
      ? []
      : [
          {
            id: ACTION_ID,
            label: props.action.label,
            icon: props.action.icon,
          },
        ]),
  ]);

  return (
    <MenuView
      actions={actions}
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
      <View accessibilityLabel={spoken} accessibilityRole="button" accessible style={styles.target}>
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
            {label}
          </Text>
          <Icon color={on ? colors.accent : colors.textTertiary} name="chevron-down" size={14} />
        </View>
      </View>
    </MenuView>
  );
}
