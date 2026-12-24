import { useEffect, useRef, type ReactNode } from "react";
import { OctantPopover } from "../ui/base/OctantPopover";
import type { ComposerThreadAction } from "./ComposerAttachButton";
import { returnFocusToPlus } from "./ComposerMark";
import { useRegisterComposerMenuAction } from "./ComposerMenuActions";
import { useComposerPopupOffset } from "./composerPopupOffset";

/**
 * A panel the plus menu opens, with its mark in the strip. The mark stands
 * there only while the panel is open or what it sets is on; it holds the panel
 * in place, and opens it again.
 */
export function ComposerPanelMark(props: {
  /** The menu's key for the action. */
  readonly menuKey: string;
  readonly about?: ComposerThreadAction["about"];
  /** The action's words in the plus menu, and the mark's while nothing is set. */
  readonly action: string;
  readonly icon: ReactNode;
  /** What is set, on the strip. Absent while nothing is. */
  readonly set?: { readonly name: string; readonly label: string } | undefined;
  readonly disabled?: boolean | undefined;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly align: "start" | "end";
  readonly side: "top" | "bottom";
  readonly title: string;
  readonly panelClassName: string;
  readonly children: ReactNode;
}) {
  const { onOpenChange, open, set } = props;
  useRegisterComposerMenuAction(props.menuKey, {
    about: props.about,
    disabled: props.disabled === true,
    icon: props.icon,
    label: props.action,
    onSelect: () => onOpenChange(true),
  });
  const marked = open || set !== undefined;
  // A mark with nothing set leaves with its panel, and the keyboard was in the
  // panel: it goes back to the plus the panel was opened from.
  const place = useRef<HTMLSpanElement>(null);
  const wasOpen = useRef(false);
  const composerOffset = useComposerPopupOffset(open, place);
  useEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    if (!closed || marked) return;
    returnFocusToPlus(place.current?.closest(".thread-composer__surface"));
  }, [marked, open]);
  return (
    <span className="composer-mark-place" ref={place}>
      {marked ? (
        <OctantPopover
          align={props.align}
          className={props.panelClassName}
          onOpenChange={onOpenChange}
          open={open}
          side={props.side}
          // Above a thread's composer it stands clear of the box, as every
          // menu of the strip does.
          sideOffset={props.side === "top" ? composerOffset : 4}
          title={props.title}
          trigger={
            <>
              {props.icon}
              <span className="composer-mark__name">{set?.name ?? props.action}</span>
            </>
          }
          triggerClassName="composer-mark"
          triggerDisabled={props.disabled === true}
          triggerLabel={set?.label ?? props.action}
          triggerVariant="ghost"
        >
          {props.children}
        </OctantPopover>
      ) : null}
    </span>
  );
}
