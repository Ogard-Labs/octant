import { Ellipsis } from "../ui/icons";
import { PhoneContinuationContext, type PhoneLocation } from "../continuity/PhoneContinuation";
import { useContext, type ReactNode } from "react";
import { OctantContextMenu } from "../ui/base/OctantContextMenu";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";

export type TurnAction = OctantMenuItem;

export interface TurnActionMenuProps {
  readonly location?: PhoneLocation | undefined;
  readonly actions: ReadonlyArray<TurnAction>;
  readonly children: ReactNode;
  readonly onAction: (value: string) => void;
  /** The control's name; a turn with two menus names the second one. */
  readonly label?: string;
}

/**
 * One turn's secondary actions: a More actions control that appears on hover
 * or focus, and the same items on the platform context menu. Right-click is
 * never the only route, and the control stays in the tree so revealing it
 * cannot shift the transcript.
 */
export function TurnActionMenu(props: TurnActionMenuProps) {
  const offer = useContext(PhoneContinuationContext);
  const actions =
    props.location && offer
      ? [...props.actions, { label: "Continue on phone…", value: "continue-on-phone" }]
      : props.actions;
  if (actions.length === 0) return props.children;
  const onAction = (value: string) => {
    if (value === "continue-on-phone" && props.location) offer?.(props.location);
    else props.onAction(value);
  };
  return (
    <OctantContextMenu items={actions} onValueChange={onAction} triggerClassName="turn-action-menu">
      {props.children}
      <div className="turn-action-menu__more">
        <OctantMenu
          items={actions}
          onValueChange={onAction}
          trigger={<Ellipsis aria-hidden="true" className="icon" size={16} />}
          selectionMode="action"
          triggerClassName="shell-icon-button"
          triggerLabel={props.label ?? "More actions"}
          value=""
        />
      </div>
    </OctantContextMenu>
  );
}

/**
 * Writes to the clipboard when the host exposes one. A host without clipboard
 * access is not an error the reader can act on, so it stays silent — the same
 * shape the conversation export already uses.
 */
export async function copyText(value: string): Promise<boolean> {
  const writeText = globalThis.navigator?.clipboard?.writeText;
  if (typeof writeText !== "function") return false;
  try {
    await writeText.call(globalThis.navigator.clipboard, value);
    return true;
  } catch {
    // The host refused the clipboard; nothing was copied and nothing is claimed.
    return false;
  }
}
