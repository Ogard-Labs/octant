import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { OctantPopover } from "../ui/base/OctantPopover";
import type { ComposerThreadAction } from "./ComposerAttachButton";
import { returnFocusToPlus } from "./ComposerMark";
import { useRegisterComposerMenuAction } from "./ComposerMenuActions";
import { useComposerPopupOffset } from "./composerPopupOffset";

/**
 * A panel the plus menu opens, with its mark in the strip. The mark stands
 * there while the panel is open or what it sets is on, or always when it is
 * `standing`; it holds the panel in place, and opens it again.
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
  /**
   * The mark stands in the strip with nothing set too, where the strip has room
   * for its name; a narrow strip leaves it to the plus menu.
   */
  readonly standing?: boolean | undefined;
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
  // Opened from the plus with nothing set at the end, the panel gives the
  // keyboard back to the plus: its mark leaves with it, or is not drawn where
  // the strip is narrow.
  const home = useRef<HTMLElement | null>(null);
  const place = useRef<HTMLSpanElement>(null);
  useRegisterComposerMenuAction(props.menuKey, {
    about: props.about,
    disabled: props.disabled === true,
    icon: props.icon,
    label: props.action,
    onSelect: () => {
      home.current =
        set !== undefined
          ? null
          : (place.current
              ?.closest(".thread-composer__surface")
              ?.querySelector<HTMLElement>(".composer-field__attach button") ?? null);
      onOpenChange(true);
    },
  });
  const marked = open || set !== undefined || props.standing === true;
  const wasOpen = useRef(false);
  const composerOffset = useComposerPopupOffset(open, place);
  useLayoutEffect(() => {
    if (set !== undefined) home.current = null;
  }, [set]);
  useEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    if (closed && !marked) returnFocusToPlus(place.current?.closest(".thread-composer__surface"));
  }, [marked, open]);
  return (
    <span className="composer-mark-place" ref={place}>
      {marked ? (
        <OctantPopover
          align={props.align}
          className={props.panelClassName}
          onOpenChange={(next) => {
            if (next) home.current = null;
            onOpenChange(next);
          }}
          open={open}
          returnFocus={home}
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
          {...(props.standing === true && !open && set === undefined
            ? { triggerDataAttributes: { "data-standing": "true" } }
            : {})}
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
