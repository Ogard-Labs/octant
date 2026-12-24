import { useState, type KeyboardEventHandler, type ReactNode } from "react";
import { Info } from "../ui/icons";
import { OctantPopover } from "../ui/base/OctantPopover";

/**
 * A pane's one toolbar row: the pane header's height on the 12px inset with a hairline under
 * it, a name at its left and quiet status or controls at its right.
 *
 * `toolbarLabel` is for a pane whose whole bar is the control strip (the
 * device workbench): it gives the bar the toolbar role and name, and
 * `onKeyDown` carries the strip's arrow-key navigation. `lead` holds a leading
 * control that is not a plain name — a heading must not swallow a switcher.
 */
export function PaneBar(props: {
  readonly title?: ReactNode;
  readonly lead?: ReactNode;
  readonly toolbarLabel?: string;
  readonly onKeyDown?: KeyboardEventHandler<HTMLElement>;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  return (
    <header
      className={props.className === undefined ? "pane-bar" : `pane-bar ${props.className}`}
      {...(props.toolbarLabel === undefined
        ? {}
        : { "aria-label": props.toolbarLabel, role: "toolbar" })}
      {...(props.onKeyDown === undefined ? {} : { onKeyDown: props.onKeyDown })}
    >
      {props.lead === undefined ? null : <div className="pane-bar__lead">{props.lead}</div>}
      {props.title === undefined ? null : <h3 className="pane-bar__title">{props.title}</h3>}
      <div className="pane-bar__trail">{props.children}</div>
    </header>
  );
}

/** Explanation that does not need a paragraph: an info icon whose popover and tooltip carry it. */
export function InfoTip(props: { readonly text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <OctantPopover
      onOpenChange={setOpen}
      open={open}
      openOnHover
      title="Information"
      trigger={<Info aria-hidden="true" size={16} />}
      triggerClassName="info-tip"
      triggerLabel={props.text}
      triggerVariant="ghost-icon"
    >
      <p className="m-0 max-w-[16rem] text-(--oct-text-detail) leading-snug text-popover-foreground">
        {props.text}
      </p>
    </OctantPopover>
  );
}
