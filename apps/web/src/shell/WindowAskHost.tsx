import { useEffect, useRef, useState } from "react";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import type { OctantHostBridge } from "./hostBridge";
import type { WindowNotice } from "./windowNotice";

interface AskedDialog {
  readonly requestId: number;
  readonly title: string;
  readonly message: string;
  readonly detail: string;
  readonly buttons: ReadonlyArray<string>;
  readonly cancelId: number;
}

/**
 * Shows, centred in this window, a dialog the desktop would otherwise show in
 * a native sheet (the quit confirmation). The desktop sends the finished copy
 * and the buttons in native order; this answers `shown` once the dialog is on
 * screen and then the index of the button the person chose. Escape and Cancel
 * answer the cancel button, so closing the dialog never confirms anything. A
 * `notice` goes to the window's notice stack instead and is acknowledged once
 * drawn there; it never opens a dialog or touches the document lock. A
 * `dismiss` for the open question, or a reply the desktop refuses, takes the
 * dialog away without answering.
 *
 * An interactive Quit has already locked every window's document inert for
 * its unsaved-edits check; the dialog lifts that lock while it is open so the
 * person can answer, and puts it back as it leaves.
 */
export function WindowAskHost(props: {
  readonly hostBridge: OctantHostBridge | undefined;
  /** Says a notice in the window's notice stack. */
  readonly onNotice: (notice: WindowNotice) => void;
}) {
  const onNotice = useRef(props.onNotice);
  onNotice.current = props.onNotice;
  const subscribe = props.hostBridge?.subscribeWindowAskRequest;
  const reply = props.hostBridge?.replyWindowAsk;
  const [asked, setAsked] = useState<AskedDialog | undefined>(undefined);
  const activeId = useRef(0);
  const priorInert = useRef<boolean | undefined>(undefined);

  const leave = (requestId: number) => {
    if (activeId.current !== requestId) return;
    activeId.current = 0;
    if (priorInert.current !== undefined) {
      document.body.inert = priorInert.current;
      priorInert.current = undefined;
    }
    setAsked(undefined);
  };

  useEffect(() => {
    if (subscribe === undefined || reply === undefined) return;
    const unsubscribe = subscribe((request) => {
      if (request.kind === "dismiss") {
        leave(request.requestId);
        return;
      }
      if (request.kind === "notice") {
        onNotice.current({
          title: request.notice.title,
          detail: request.notice.detail,
          tone: request.notice.tone,
        });
        void reply(request.requestId, { kind: "shown" }).catch(() => undefined);
        return;
      }
      // The desktop asks one question per window; a second never replaces the first.
      if (activeId.current !== 0) return;
      activeId.current = request.requestId;
      priorInert.current = document.body.inert;
      document.body.inert = false;
      setAsked({ requestId: request.requestId, ...request.dialog });
      // The dialog commits before the acknowledgement: `shown` is only true once mounted.
      requestAnimationFrame(() => {
        if (activeId.current !== request.requestId) return;
        void reply(request.requestId, { kind: "shown" }).then(
          (accepted) => {
            if (!accepted) leave(request.requestId);
          },
          () => leave(request.requestId),
        );
      });
    });
    return () => {
      unsubscribe();
      if (activeId.current !== 0) leave(activeId.current);
    };
    // `leave` only reads refs and the stable state setter.
  }, [subscribe, reply]);

  const answer = (dialog: AskedDialog, index: number) => {
    void reply?.(dialog.requestId, { kind: "choice", index }).catch(() => undefined);
    leave(dialog.requestId);
  };

  // Native order is Cancel, then the confirming button, then an optional third.
  const confirm = 1;
  const alternate = 2;
  return (
    <OctantDialogPresence>
      {asked === undefined ? null : (
        <OctantConfirmDialog
          title={asked.title}
          details={asked.detail}
          confirmLabel={asked.buttons[confirm] ?? ""}
          cancelLabel={asked.buttons[asked.cancelId] ?? "Cancel"}
          destructive
          {...(asked.buttons[alternate] === undefined
            ? {}
            : {
                alternateLabel: asked.buttons[alternate],
                onAlternate: () => answer(asked, alternate),
              })}
          onCancel={() => answer(asked, asked.cancelId)}
          onConfirm={() => answer(asked, confirm)}
        >
          {asked.message}
        </OctantConfirmDialog>
      )}
    </OctantDialogPresence>
  );
}
