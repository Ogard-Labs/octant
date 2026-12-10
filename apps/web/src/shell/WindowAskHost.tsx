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
 * its unsaved-edits check, and a page can open its own portals into `body`
 * while the question stands (a search overlay, say). The dialog therefore
 * mounts in an element of its own outside `body`: the page, and anything the
 * page adds later, stays inert, and the question is the only thing answerable.
 * If this host unmounts while the question is open it answers Cancel, so the
 * desktop never waits on a dialog that is gone.
 */
export function WindowAskHost(props: {
  readonly hostBridge: OctantHostBridge | undefined;
  /** Says a notice in the window's notice stack. */
  readonly onNotice: (notice: WindowNotice) => void;
  /** Takes back a notice the desktop gave up on and showed natively instead. */
  readonly onNoticeDismissed: (notice: WindowNotice) => void;
}) {
  const onNotice = useRef(props.onNotice);
  onNotice.current = props.onNotice;
  const onNoticeDismissed = useRef(props.onNoticeDismissed);
  onNoticeDismissed.current = props.onNoticeDismissed;
  // The notices drawn for the desktop, by request id, so a late acknowledgement
  // that made the desktop show its native notice too can be taken back here.
  const drawn = useRef(new Map<number, WindowNotice>());
  const subscribe = props.hostBridge?.subscribeWindowAskRequest;
  const reply = props.hostBridge?.replyWindowAsk;
  const [asked, setAsked] = useState<AskedDialog | undefined>(undefined);
  const activeId = useRef(0);
  const activeCancel = useRef(0);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (subscribe === undefined) return;
    const element = document.createElement("div");
    element.dataset.octantWindowAsk = "";
    document.documentElement.append(element);
    setContainer(element);
    return () => {
      element.remove();
      setContainer(null);
    };
  }, [subscribe]);

  const leave = (requestId: number) => {
    if (activeId.current !== requestId) return;
    activeId.current = 0;
    setAsked(undefined);
  };

  useEffect(() => {
    if (subscribe === undefined || reply === undefined) return;
    const unsubscribe = subscribe((request) => {
      if (request.kind === "dismiss") {
        const notice = drawn.current.get(request.requestId);
        if (notice !== undefined) {
          drawn.current.delete(request.requestId);
          onNoticeDismissed.current(notice);
        }
        leave(request.requestId);
        return;
      }
      if (request.kind === "notice") {
        const notice: WindowNotice = {
          title: request.notice.title,
          detail: request.notice.detail,
          tone: request.notice.tone,
        };
        drawn.current.set(request.requestId, notice);
        // Only the latest few matter: a dismissal follows its notice within seconds.
        if (drawn.current.size > 16) drawn.current.delete(drawn.current.keys().next().value ?? 0);
        onNotice.current(notice);
        void reply(request.requestId, { kind: "shown" }).catch(() => undefined);
        return;
      }
      // The desktop asks one question per window; a second never replaces the first.
      if (activeId.current !== 0) return;
      activeId.current = request.requestId;
      activeCancel.current = request.dialog.cancelId;
      // Outside `body` the dialog does not inherit the page's type, so it takes it.
      if (container !== null) {
        const type = getComputedStyle(document.body);
        container.style.fontFamily = type.fontFamily;
        container.style.fontSize = type.fontSize;
        container.style.lineHeight = type.lineHeight;
        container.style.color = type.color;
      }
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
      const open = activeId.current;
      if (open !== 0) {
        void reply(open, { kind: "choice", index: activeCancel.current }).catch(() => undefined);
        leave(open);
      }
    };
    // `leave` only reads refs and the stable state setter.
  }, [subscribe, reply, container]);

  const answer = (dialog: AskedDialog, index: number) => {
    void reply?.(dialog.requestId, { kind: "choice", index }).catch(() => undefined);
    leave(dialog.requestId);
  };

  // Native order is Cancel, then the confirming button, then an optional third.
  const confirm = 1;
  const alternate = 2;
  return (
    <OctantDialogPresence>
      {asked === undefined || container === null ? null : (
        <OctantConfirmDialog
          portalContainer={container}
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
