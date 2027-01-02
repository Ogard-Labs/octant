import {
  useCallback,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { buttonVariants } from "../shadcn/button";
import { cn } from "../shadcn/utils";
import {
  Popover,
  PopoverDescription,
  PopoverPopup,
  PopoverPortal,
  PopoverPositioner,
  PopoverTitle,
  PopoverTrigger,
} from "../shadcn/popover";
import { useSideWithRoom } from "./popupSide";
import { OctantTooltip } from "./OctantTooltip";

export interface OctantPopoverProps {
  readonly align?: "start" | "center" | "end";
  /**
   * What the popup lines up with instead of its trigger: a composer's box, for
   * the menu that is as wide as it. Asked each time the popup opens; without an
   * answer it stands by its trigger.
   */
  readonly anchor?: (() => Element | null) | undefined;
  readonly children: ReactNode;
  readonly className?: string;
  /** Keeps a tall picker on its preferred axis instead of falling back to a side rail. */
  readonly collisionAvoidance?: ComponentProps<typeof PopoverPositioner>["collisionAvoidance"];
  readonly description?: string;
  /**
   * Where focus starts when the popup opens: its first control (the default),
   * or the popup itself, for a panel of filters whose first control is a
   * choice the person has not made, so opening it draws no ring on a chip.
   * Tab then moves into the panel from its start.
   */
  readonly initialFocus?: "first-control" | "popup";
  /**
   * Keeps the popup's content mounted while it is closed, for a popup whose
   * fields hold unsaved input that closing must not discard.
   */
  readonly keepMounted?: boolean;
  /** Consume outside presses when the popup may obscure a decision behind it. */
  readonly modal?: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /**
   * Also opens while the pointer rests on the trigger, without moving focus,
   * and closes when it leaves. A press keeps it open and moves focus in, so a
   * card that describes its trigger keeps its actions within reach of touch
   * and the keyboard. The trigger then shows no native tooltip under the card.
   */
  readonly openOnHover?: boolean;
  /** The popup's own element, for a part inside it that places something by the popup's edges. */
  readonly popupRef?: RefObject<HTMLDivElement | null>;
  /** Custom properties the popup's stylesheet sizes it by. */
  readonly popupStyle?: CSSProperties | undefined;
  /** The control that opened the popup, when it was not the trigger: focus goes back to it. */
  readonly returnFocus?: RefObject<HTMLElement | null> | undefined;
  /**
   * "inline-end" opens beside the trigger, for a row inside another popup
   * that opens a list of its own, like a submenu.
   */
  readonly side?: "top" | "bottom" | "inline-end";
  /** A distance, or how to find it from the popup's own height once that is known. */
  readonly sideOffset?: ComponentProps<typeof PopoverPositioner>["sideOffset"];
  /**
   * Accessible name for the popup, rendered as an own sr-only heading. Omit
   * it and pass `titledBy` instead when the content already renders its own
   * visible heading — otherwise the two duplicate each other.
   */
  readonly title?: string;
  /** Id of an existing (usually visible) heading in `children` that already
   * names the popup; the adapter labels the popup with it instead of adding
   * its own sr-only title. */
  readonly titledBy?: string;
  /**
   * Reflects a toggleable product state the trigger represents (e.g. "a pool
   * is currently active"), distinct from the popup's own open/closed state,
   * which Base UI's trigger already exposes as `aria-expanded`.
   */
  readonly triggerAriaPressed?: boolean;
  readonly trigger: ReactNode;
  readonly triggerClassName?: string;
  /**
   * Extra `data-*` hooks for the trigger button (e.g. a non-default-state
   * marker, or a status the trigger's own styling keys off). Product state,
   * not the popover's own mechanism, so the adapter passes it through rather
   * than naming each one.
   */
  readonly triggerDataAttributes?: Readonly<Record<`data-${string}`, string | boolean>>;
  /** Points the trigger at extra descriptive text elsewhere in the DOM (e.g. a `sr-only` summary). */
  readonly triggerDescribedBy?: string;
  readonly triggerDisabled?: boolean;
  readonly triggerLabel: string;
  /** Adds a hover tooltip over the trigger, for a compact icon-only trigger the visible label alone won't identify. */
  readonly triggerTooltip?: ReactNode;
  /** Paints the trigger with the owned button recipe, so a custom-content trigger (icon, label, chevron) still reads as a button. */
  readonly triggerVariant?: "ghost" | "ghost-icon" | "secondary";
}

/** Product-facing popover adapter over the owned shadcn/Base UI recipe. */
export function OctantPopover(props: OctantPopoverProps) {
  const { anchor, onOpenChange } = props;
  const ownPopup = useRef<HTMLDivElement>(null);
  const popup = props.popupRef ?? ownPopup;
  // Base UI's Popover calls this with a second, internal event-details
  // argument; a stable wrapper keeps the adapter's `(open: boolean) => void`
  // contract honest without giving Base UI a new function identity on every
  // render, which previously reset its own mount-transition tracking.
  const besideTrigger = props.side === "inline-end";
  const {
    side: roomSide,
    area,
    trigger,
    settle,
  } = useSideWithRoom<HTMLButtonElement>(
    props.side === undefined || besideTrigger ? "bottom" : props.side,
  );
  const side = besideTrigger ? "inline-end" : roomSide;
  const handleOpenChange = useCallback(
    (open: boolean) => {
      settle(open);
      onOpenChange(open);
    },
    [onOpenChange, settle],
  );
  // An owner can also open the popover itself, without a press on the trigger.
  const isOpen = props.open;
  useLayoutEffect(() => {
    settle(isOpen);
  }, [isOpen, settle]);

  const variantClassName =
    props.triggerVariant === undefined
      ? undefined
      : buttonVariants({
          variant: props.triggerVariant === "ghost-icon" ? "ghost" : props.triggerVariant,
          size: props.triggerVariant === "ghost-icon" ? "icon" : undefined,
        });

  // A trigger painted from `buttonVariants` says which variant it wears, the
  // same way the button recipe does. Without it a ghost trigger is only
  // identifiable by the class string it happened to be given.
  const triggerButton = (
    <PopoverTrigger
      aria-label={props.triggerLabel}
      className={cn("window-no-drag", variantClassName, props.triggerClassName)}
      ref={trigger}
      {...(props.triggerVariant === undefined
        ? {}
        : {
            "data-variant": props.triggerVariant === "ghost-icon" ? "ghost" : props.triggerVariant,
          })}
      // The native tooltip names a chip whose words may be cut; while the
      // popup is open it would sit on top of the popup's first rows.
      title={
        props.triggerTooltip === undefined && !props.open && props.openOnHover !== true
          ? props.triggerLabel
          : undefined
      }
      {...(props.openOnHover === true ? { closeDelay: 150, delay: 350, openOnHover: true } : {})}
      {...props.triggerDataAttributes}
      {...(props.triggerAriaPressed === undefined
        ? {}
        : { "aria-pressed": props.triggerAriaPressed })}
      {...(props.triggerDescribedBy === undefined
        ? {}
        : { "aria-describedby": props.triggerDescribedBy })}
      {...(props.triggerDisabled === undefined ? {} : { disabled: props.triggerDisabled })}
    >
      {props.trigger}
    </PopoverTrigger>
  );

  return (
    <Popover modal={props.modal} onOpenChange={handleOpenChange} open={props.open}>
      {props.triggerTooltip === undefined ? (
        triggerButton
      ) : (
        <OctantTooltip disabled={props.open} label={props.triggerTooltip}>
          {triggerButton}
        </OctantTooltip>
      )}
      <PopoverPortal
        className={props.modal ? "relative z-[var(--oct-z-popup)] window-no-drag" : undefined}
        {...(props.keepMounted === true ? { keepMounted: true } : {})}
      >
        <PopoverPositioner
          align={props.align ?? "start"}
          className="z-[var(--oct-z-popup)] window-no-drag"
          {...(props.collisionAvoidance === undefined
            ? {}
            : { collisionAvoidance: props.collisionAvoidance })}
          {...(anchor === undefined ? {} : { anchor: () => anchor() ?? trigger.current })}
          {...(area === undefined ? {} : { collisionBoundary: area })}
          side={side}
          sideOffset={props.sideOffset ?? 4}
        >
          <PopoverPopup
            className={props.className}
            finalFocus={props.returnFocus ?? (props.modal ? trigger : undefined)}
            {...(props.initialFocus === "popup" ? { initialFocus: popup } : {})}
            ref={popup}
            {...(props.popupStyle === undefined ? {} : { style: props.popupStyle })}
            {...(props.titledBy === undefined ? {} : { "aria-labelledby": props.titledBy })}
          >
            {props.titledBy !== undefined || props.title === undefined ? null : (
              <PopoverTitle className="sr-only">{props.title}</PopoverTitle>
            )}
            {props.description === undefined ? null : (
              <PopoverDescription className="sr-only">{props.description}</PopoverDescription>
            )}
            {props.children}
          </PopoverPopup>
        </PopoverPositioner>
      </PopoverPortal>
    </Popover>
  );
}
