import { useState } from "react";
import { IconButton } from "./IconButton";
import { MoreMenuSheet } from "./MoreMenuSheet";

export interface ComposerSendChoice {
  /** What Send does with this draft while a turn runs. */
  readonly label: string;
  readonly hint: string;
  readonly menuLabel: string;
  /** The other way the message can go; absent where there is only the one. */
  readonly other?: { readonly label: string; readonly onSend: () => void } | undefined;
}

/**
 * Send. While a turn runs it is named for what it will do, and holding it
 * offers the other way too; a screen reader has that as an action of its own.
 */
export function ComposerSendButton(props: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onSend: () => void;
  readonly choice?: ComposerSendChoice | undefined;
}) {
  const [open, setOpen] = useState(false);
  const { choice } = props;
  const other = props.disabled ? undefined : choice?.other;
  return (
    <>
      <IconButton
        accessibilityLabel={choice?.label ?? props.label}
        disabled={props.disabled}
        name="arrow-up"
        onPress={props.onSend}
        size={34}
        testID="mobile-composer-send"
        variant="send"
        {...(other === undefined
          ? {}
          : {
              onLongPress: () => setOpen(true),
              accessibilityActions: [{ name: "other-send", label: other.label }],
              onAccessibilityAction: (name: string) => {
                if (name === "other-send") other.onSend();
              },
            })}
      />
      {choice === undefined || other === undefined ? null : (
        <MoreMenuSheet
          label={choice.menuLabel}
          onClose={() => setOpen(false)}
          open={open}
          sections={[
            {
              id: "send",
              items: [
                { id: "usual", label: choice.label, checked: true, onPress: props.onSend },
                { id: "other", label: other.label, onPress: other.onSend },
              ],
            },
          ]}
          testID="mobile-composer-send-menu"
        />
      )}
    </>
  );
}
