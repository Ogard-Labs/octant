import type { ReactNode } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import type { MessageActionItem } from "./MessageActions";

export interface MessageMenuProps {
  readonly actions: ReadonlyArray<MessageActionItem>;
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  /** Heads the menu where the system draws a title: when the message was sent. */
  readonly title?: string | undefined;
  /** The person long-pressed the message, so its row of actions shows under it. */
  readonly onReveal?: (() => void) | undefined;
}

/** Where the system has no menu for a message, a long press shows its row of actions. */
export function MessageMenu(props: MessageMenuProps) {
  if (props.actions.length === 0) return <View style={props.style}>{props.children}</View>;
  return (
    <Pressable accessible={false} onLongPress={props.onReveal} style={props.style}>
      {props.children}
    </Pressable>
  );
}
