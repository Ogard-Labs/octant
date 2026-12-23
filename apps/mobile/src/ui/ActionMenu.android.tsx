import { View } from "react-native";
import { MenuView } from "@expo/ui/community/menu";
import { useTheme } from "../../design-system";
import type { ActionMenuProps } from "./ActionMenu";
import { Icon } from "./Icon";

/** Material dropdown anchored to the bar item. */
export function ActionMenu(props: ActionMenuProps) {
  const { colors, scheme } = useTheme();
  return (
    <MenuView
      actions={props.items.map((item) => ({
        id: item.id,
        title: item.label,
        attributes: { disabled: item.disabled === true },
      }))}
      colorScheme={scheme}
      testID={props.testID}
      onPressAction={({ nativeEvent }) => {
        const item = props.items.find((entry) => entry.id === nativeEvent.event);
        if (item && !item.disabled) item.onPress();
      }}
    >
      <View
        accessible
        accessibilityLabel={props.label}
        accessibilityRole="button"
        style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
      >
        <Icon
          color={props.color ?? colors.textPrimary}
          name={props.icon}
          size={props.iconSize ?? 23}
        />
      </View>
    </MenuView>
  );
}
