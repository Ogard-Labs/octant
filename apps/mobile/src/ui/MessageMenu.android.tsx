import { View } from "react-native";
import { MenuView } from "@expo/ui/community/menu";
import { useTheme } from "../../design-system";
import { useAndroidMenu } from "./useAndroidMenu";
import type { MessageMenuProps } from "./MessageMenu";

/**
 * A message with its actions in a Material 3 dropdown menu on long press; the
 * long press also shows the message's row of actions for one tap afterwards.
 */
export function MessageMenu(props: MessageMenuProps) {
  const { scheme } = useTheme();
  const actions = useAndroidMenu(props.actions);
  if (props.actions.length === 0) return <View style={props.style}>{props.children}</View>;
  return (
    <MenuView
      actions={actions}
      colorScheme={scheme}
      {...(props.onReveal === undefined ? {} : { onOpenMenu: props.onReveal })}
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
