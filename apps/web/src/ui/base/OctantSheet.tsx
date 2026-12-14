import type { ReactNode, RefObject } from "react";
import {
  Dialog,
  DialogBackdrop,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "../shadcn/dialog";
import { cn } from "../shadcn/utils";
import { useDocumentOverlayFlag } from "./documentOverlayAttributes";
import { useLeavingFocus } from "./useLeavingFocus";

export interface OctantSheetProps {
  readonly children: ReactNode;
  readonly className?: string;
  /** Keep focus and restore the workspace without drawing a floating frame. */
  readonly fullPage?: boolean;
  readonly initialFocus?: RefObject<HTMLElement | null>;
  /** Names the sheet for assistive technology; the sheet draws its own head. */
  readonly label: string;
  readonly onClose: () => void;
  readonly open: boolean;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
}

/**
 * A surface as large as a page that floats over the window instead of
 * replacing it: the window stays mounted behind a scrim, dimmed and blurred,
 * and returns as it was. It is the dialog's behaviour
 * (focus kept inside, Escape and a press outside close it, focus returns) with
 * a sheet's size and no padding of its own, because what it holds lays itself
 * out to the edges.
 */
export function OctantSheet(props: OctantSheetProps) {
  const floating = !props.fullPage;
  useDocumentOverlayFlag("octantSheetMounted", floating);
  useDocumentOverlayFlag("octantSheetOpen", floating && props.open);
  const { popup, finalFocus } = useLeavingFocus({
    open: props.open,
    restoreFocus: props.restoreFocus,
  });
  return (
    <Dialog
      modal
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      open={props.open}
    >
      <DialogPortal>
        {/* A sheet that is leaving is only there to be seen, as a dialog is:
            its scrim and its controls take no press and no key. */}
        {floating ? (
          <DialogBackdrop
            className="octant-sheet__backdrop window-no-drag"
            data-testid="octant-sheet-backdrop"
            inert={!props.open}
          />
        ) : null}
        <DialogViewport
          className={cn(
            floating ? "octant-sheet__viewport" : "octant-page__viewport",
            "window-no-drag",
          )}
        >
          <DialogPopup
            className={cn(
              floating ? "octant-sheet__popup" : "octant-page",
              "window-no-drag",
              props.className,
            )}
            finalFocus={finalFocus}
            inert={!props.open}
            initialFocus={props.initialFocus}
            ref={popup}
          >
            <DialogTitle className="sr-only">{props.label}</DialogTitle>
            {props.children}
          </DialogPopup>
        </DialogViewport>
      </DialogPortal>
    </Dialog>
  );
}
