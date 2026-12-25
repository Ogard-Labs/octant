import { Ellipsis, PanelLeft } from "../ui/icons";
import {
  OctantMenuGroup,
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuSeparator,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import type { SidebarNavigationDescriptorId } from "./navigationModel";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { secondaryIcons, type SidebarSecondaryAction } from "./SidebarProfile";

export interface SidebarMoreProps {
  /** The destinations waiting under More, in the sidebar's destination order. */
  readonly items: ReadonlyArray<SidebarSecondaryAction>;
  readonly onCustomizeSidebar: () => void;
  readonly activeDestination?: SidebarNavigationDescriptorId;
  /** A row in the sidebar, or one icon in the rail beside it. */
  readonly presentation?: "row" | "rail";
}

/**
 * The last destination row: an ellipsis that opens the destinations the
 * sidebar does not list, in a popup beside the rail instead of the account
 * menu they wait in when the More row is off.
 */
export function SidebarMore(props: SidebarMoreProps) {
  const holdsActive = props.items.some((item) => item.id === props.activeDestination);
  return (
    <OctantMenuRoot>
      {props.presentation === "rail" ? (
        // Named beside the rail on hover and keyboard focus, like every other
        // rail control; a native title shows on hover only.
        <OctantTooltip align="center" compact label="More" side="right">
          <OctantMenuTrigger
            aria-current={holdsActive ? "page" : undefined}
            aria-label="More destinations"
            className="sidebar-rail__button window-no-drag"
          >
            <span aria-hidden="true" className="sidebar-rail__face">
              <Ellipsis aria-hidden="true" size={24} weight={holdsActive ? "fill" : "regular"} />
            </span>
          </OctantMenuTrigger>
        </OctantTooltip>
      ) : (
        <OctantMenuTrigger
          aria-current={holdsActive ? "page" : undefined}
          aria-label="More destinations"
          className="sidebar-item window-no-drag justify-start"
        >
          <Ellipsis aria-hidden="true" className="icon" size={16} />
          <span className="sidebar-label">More</span>
        </OctantMenuTrigger>
      )}
      <OctantMenuPortal>
        {/* Beside the sidebar; where a phone-width window has no room there, below the row. */}
        <OctantMenuPositioner
          align="start"
          collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "end" }}
          side="right"
        >
          <OctantMenuPopup
            aria-label="More destinations"
            className="w-[min(248px,calc(100vw-24px))]"
          >
            <OctantMenuGroup aria-label="Destinations">
              {props.items.map((item) => {
                const Icon = secondaryIcons[item.id];
                return (
                  <OctantMenuItem
                    aria-current={item.id === props.activeDestination ? "page" : undefined}
                    key={item.id}
                    onClick={item.onSelect}
                  >
                    <Icon aria-hidden={true} className="icon" size={16} />
                    <span>{item.label}</span>
                  </OctantMenuItem>
                );
              })}
            </OctantMenuGroup>
            <OctantMenuSeparator />
            <OctantMenuGroup aria-label="Sidebar">
              <OctantMenuItem onClick={props.onCustomizeSidebar}>
                <PanelLeft aria-hidden={true} className="icon" size={16} />
                <span>Customize sidebar</span>
              </OctantMenuItem>
            </OctantMenuGroup>
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}
