import { dockToolIcon } from "./dockToolIcons";
import type { DockToolButton } from "./dockToolButtonsModel";
import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";
import { IconButton } from "./IconButton";
import { OctantContextMenu } from "../ui/base/OctantContextMenu";
import { OctantTooltip } from "../ui/base/OctantTooltip";

/**
 * Environment's button at the end of a thread's header: it opens and closes
 * the card that floats over that thread. Its context menu (right click, the
 * menu key or Shift+F10) closes Environment. A press never moves focus off
 * the button.
 */
export function EnvironmentToolButton(props: {
  readonly button: DockToolButton;
  /** A context-menu choice, by the menu item's value. */
  readonly onMenuAction?: (surface: RightUtilityDockSurfaceId, value: string) => void;
  readonly onPress: (surface: RightUtilityDockSurfaceId, opener: HTMLElement) => void;
}) {
  const { button } = props;
  const disabled = button.disabledReason !== undefined;
  const description = disabled ? button.disabledReason : button.open ? "Open" : undefined;
  return (
    // One wrapper whatever the menu holds, so a button that gains or loses
    // items is not remounted under the pointer.
    <OctantContextMenu
      items={button.menu}
      onValueChange={(value) => props.onMenuAction?.(button.id, value)}
      triggerClassName="workspace-pane__environment-button"
    >
      <OctantTooltip label={disabled ? `${button.label}. ${button.disabledReason}` : button.label}>
        <IconButton
          aria-pressed={button.pressed}
          // Disabled by aria so the tooltip can still say why.
          {...(disabled ? { "aria-disabled": true } : {})}
          {...(description === undefined ? {} : { "aria-description": description })}
          className="window-chrome__button"
          data-dock-tool={button.id}
          icon={dockToolIcon(button.id)}
          iconSize={20}
          label={button.label}
          onClick={(event) => {
            if (!disabled) props.onPress(button.id, event.currentTarget);
          }}
          onKeyDown={(event) => {
            // The menu key is the only keyboard route the browser turns into a
            // context menu, and a Mac has none: Shift+F10 asks for it too.
            if (event.key !== "F10" || !event.shiftKey) return;
            event.preventDefault();
            const bounds = event.currentTarget.getBoundingClientRect();
            event.currentTarget.dispatchEvent(
              new MouseEvent("contextmenu", {
                bubbles: true,
                cancelable: true,
                clientX: bounds.left,
                clientY: bounds.bottom,
              }),
            );
          }}
          // The tooltip names the button; a native title would say it twice.
          title=""
          type="button"
        />
      </OctantTooltip>
    </OctantContextMenu>
  );
}
