import { View } from "react-native";
import { MenuView, type MenuAction } from "@expo/ui/community/menu";
import { useTheme } from "../../design-system";
import type { MessageMenuProps } from "./MessageMenu";

/**
 * A message with its actions in a Material 3 dropdown menu on long press.
 * The same actions stay under the message for one tap.
 */
export function MessageMenu(props: MessageMenuProps) {
  const { scheme } = useTheme();
  if (props.actions.length === 0) return <View style={props.style}>{props.children}</View>;
  return (
    <MenuView
      actions={props.actions.map(
        (action): MenuAction => ({
          id: action.id,
          title: action.label,
        }),
      )}
      colorScheme={scheme}
      onPressAction={({ nativeEvent }) => {
        const action = props.actions.find((entry) => entry.id === nativeEvent.event);
        if (action !== undefined) void action.onPress();
      }}
      shouldOpenOnLongPress
      {...(props.style === undefined ? {} : { style: props.style })}
    >
      {props.children}
    </MenuView>
  );
}
