import { useState, type ReactNode } from "react";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import { ThreadRowActionsSheet } from "./ThreadRowActionsSheet";

export interface ThreadRowMenuProps {
  readonly row: MobileInboxRow;
  readonly transport: MobileRemoteTransport | undefined;
  readonly onChanged: () => void;
  readonly onSelect?: (() => void) | undefined;
  /** Opens or closes the row's details; absent where it has none to add. */
  readonly details?: { readonly shown: boolean; readonly toggle: () => void } | undefined;
  /** Files the thread in one of the person's folders; absent where its computer has none. */
  readonly onMoveToFolder?: (() => void) | undefined;
  /** Turns a scratch-folder folder thread into a named folder Project (host-person only). */
  readonly onPromoteScratch?: (() => void) | undefined;
  readonly children: (offer: {
    /**
     * What a long press on the row opens; absent where the system's menu answers
     * it, and the row then still claims the hold so letting go opens nothing.
     */
    readonly onLongPress?: (() => void) | undefined;
    /** Opens the actions without a press, for a screen reader. */
    readonly onOffer?: () => void;
  }) => ReactNode;
}

/** A thread row with its actions behind a long press. */
export function ThreadRowMenu(props: ThreadRowMenuProps) {
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const offer = () => setOpen(true);
  return (
    <>
      {props.children({ onLongPress: offer, onOffer: offer })}
      {open ? (
        <ThreadRowActionsSheet
          onChanged={props.onChanged}
          onSelect={props.onSelect}
          details={props.details}
          onClose={() => {
            setOpen(false);
            setRenaming(false);
          }}
          onMoveToFolder={props.onMoveToFolder}
          onPromoteScratch={props.onPromoteScratch}
          renaming={renaming}
          row={props.row}
          transport={props.transport}
        />
      ) : null}
    </>
  );
}
