import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useDismissOnOutsidePointer } from "../lib/useDismissOnOutsidePointer";
import { MoreHorizontal } from "../ui/icons";
import type { ResolvedSidebarMaterial } from "./hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { IconButton } from "./IconButton";
import { setPaneToolsHost } from "./paneToolsHost";
import { useMeasuredClusterWidth } from "./useMeasuredClusterWidth";

export interface WindowChromeProps {
  readonly activeSurface: string;
  readonly dockAvailable: boolean;
  readonly dockExpanded: boolean;
  readonly dockLabel: string;
  readonly isNarrow: boolean;
  readonly material: ResolvedSidebarMaterial;
  readonly onToggleDock: (opener: HTMLElement) => void;
}

/**
 * The open surface's controls at the sheet's top-right corner: the Project's
 * actions, Open in and the thread's tools. The window's own controls are
 * `WindowControls`, at the window's other corner.
 */
export function WindowChrome(props: WindowChromeProps) {
  const trailing = useMeasuredClusterWidth("--octant-window-chrome-reserved-width");
  return (
    <header
      aria-label={`Workspace actions for ${props.activeSurface}`}
      className={`window-chrome window-chrome--material-${props.material}`}
    >
      <span aria-hidden="true" className="window-chrome__drag-space" />
      <div className="window-chrome__trailing window-no-drag" ref={trailing}>
        <span className="window-chrome__open-in-action" data-octant-project-actions />
        <span className="window-chrome__open-in-action" data-octant-open-in-action />
        {props.isNarrow ? (
          <NarrowOverflow
            dockAvailable={props.dockAvailable}
            dockExpanded={props.dockExpanded}
            dockLabel={props.dockLabel}
            onToggleDock={props.onToggleDock}
          />
        ) : null}
        {/* The focused pane's tool buttons, outermost at the bar's end in a
            wide window: the pane draws them into this slot. Last, so a Project
            action that comes and goes beside them never moves them. A narrow window keeps them in the pane's own header,
            so it has no slot. */}
        {props.isNarrow ? null : (
          <span className="window-chrome__pane-tools" ref={setPaneToolsHost} />
        )}
      </div>
    </header>
  );
}

function NarrowOverflow(props: {
  readonly dockAvailable: boolean;
  readonly dockExpanded: boolean;
  readonly dockLabel: string;
  readonly onToggleDock: (opener: HTMLElement) => void;
}) {
  const [open, setOpen] = useState(false);
  const disclosureId = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const disclosure = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) disclosure.current?.querySelector("button")?.focus();
  }, [open]);

  const dismiss = useCallback(() => setOpen(false), []);
  useDismissOnOutsidePointer(open && props.dockAvailable, dismiss, container);

  // The dock is all this menu offers; Recover Zen, which it also held, stands
  // with the window's own controls at every width.
  if (!props.dockAvailable) return null;

  function close(): void {
    setOpen(false);
    trigger.current?.focus();
  }

  function select(action: () => Promise<void> | void): void {
    close();
    void action();
  }

  return (
    <div className="window-chrome__overflow window-no-drag" ref={container}>
      <IconButton
        aria-controls={disclosureId}
        aria-expanded={open}
        className="window-chrome__button"
        data-dock-opener="true"
        icon={MoreHorizontal}
        label="More window actions"
        onClick={() => setOpen((current) => !current)}
        ref={trigger}
      />
      {open ? (
        <div
          className="window-chrome__disclosure"
          id={disclosureId}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            close();
          }}
          ref={disclosure}
        >
          <DisclosureAction
            ariaControls="right-utility-dock"
            expanded={props.dockExpanded}
            label={`${props.dockExpanded ? "Close" : "Open"} ${props.dockLabel}`}
            logicalTarget="dock"
            onClick={() =>
              select(() => {
                if (trigger.current !== null) props.onToggleDock(trigger.current);
              })
            }
          />
        </div>
      ) : null}
    </div>
  );
}

function DisclosureAction(props: {
  readonly ariaControls?: string;
  readonly expanded?: boolean;
  readonly label: string;
  readonly logicalTarget?: "dock";
  readonly onClick: () => Promise<void> | void;
}) {
  return (
    <OctantButton
      {...(props.ariaControls === undefined ? {} : { "aria-controls": props.ariaControls })}
      {...(props.expanded === undefined ? {} : { "aria-expanded": props.expanded })}
      className="window-chrome__disclosure-action"
      data-dock-opener={props.logicalTarget === "dock" ? "true" : undefined}
      onClick={props.onClick}
      type="button"
      variant="bare"
    >
      {props.label}
    </OctantButton>
  );
}
