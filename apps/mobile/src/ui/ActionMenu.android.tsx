import { View } from "react-native";
import { MenuView } from "@expo/ui/community/menu";
import { useTheme } from "../../design-system";
import type { ActionMenuProps } from "./ActionMenu";
import { Icon } from "./Icon";
import { useAndroidMenu } from "./useAndroidMenu";

/** Material dropdown anchored to the bar item. */
export function ActionMenu(props: ActionMenuProps) {
  const { colors, scheme } = useTheme();
  const actions = useAndroidMenu(props.items);
  return (
    <MenuView
      actions={actions}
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
