import { useEffect, useRef, useState } from "react";
import { asQuestion, OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import type { OctantHostBridge } from "./hostBridge";
import type { WindowNotice } from "./windowNotice";

/** The keys the dialog itself answers to; with a modifier they are page shortcuts again. */
const DIALOG_KEYS: ReadonlySet<string> = new Set([
  "Escape",
  "Tab",
  "Enter",
  " ",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
]);

/**
 * While the question is open, no page shortcut may run: the page is inert, but
 * the window's keyboard listeners (search, new thread, the sidebar, the
 * dictation key) still hear keys pressed inside the dialog, whatever phase
 * they listen in. This listens first, in the capture phase on the window, and
 * ends every key that is not the dialog's own. It is registered when the
 * module loads, before any shortcut hook registers its own, and a stopped
 * keydown still does its default action, so Enter and Space still press the
 * focused button.
 */
function keepShortcutsFromThePage(event: KeyboardEvent): void {
  if (document.documentElement.querySelector("[data-octant-window-ask] [role='dialog']") === null)
    return;
  const modified = event.metaKey || event.ctrlKey || event.altKey;
  if (event.type === "keydown" && !modified && DIALOG_KEYS.has(event.key)) return;
  event.stopImmediatePropagation();
}

if (typeof window !== "undefined") {
  for (const type of ["keydown", "keyup", "keypress"] as const)
    window.addEventListener(type, keepShortcutsFromThePage, { capture: true });
}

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
  /** Keeps a host notice in the window's notice stack until it is dismissed. */
  readonly onNotice: (id: number, notice: WindowNotice) => void;
  /** Takes back the notice drawn for this request: the desktop showed its own instead. */
  readonly onNoticeDismissed: (id: number) => void;
  /**
   * A question opened. The window takes away the "Press ⌘Q again" hint, which
   * otherwise stood over the dialog for the rest of its 1.5s (seen on the
   * packaged app, 2026-12-10).
   */
  readonly onQuestionShown?: () => void;
}) {
  const onNotice = useRef(props.onNotice);
  onNotice.current = props.onNotice;
  const onNoticeDismissed = useRef(props.onNoticeDismissed);
  onNoticeDismissed.current = props.onNoticeDismissed;
  const onQuestionShown = useRef(props.onQuestionShown);
  onQuestionShown.current = props.onQuestionShown;
  const subscribe = props.hostBridge?.subscribeWindowAskRequest;
  const reply = props.hostBridge?.replyWindowAsk;
  const [asked, setAsked] = useState<AskedDialog | undefined>(undefined);
  const activeId = useRef(0);
  const activeCancel = useRef(0);
  const acknowledged = useRef(false);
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
    acknowledged.current = false;
    setAsked(undefined);
  };

  useEffect(() => {
    // A question that arrives before the container exists would be
    // acknowledged with nothing drawn, and the next run would cancel it. Until
    // then the desktop's acknowledgement bound passes and it asks natively.
    if (subscribe === undefined || reply === undefined || container === null) return;
    const unsubscribe = subscribe((request) => {
      if (request.kind === "dismiss") {
        onNoticeDismissed.current(request.requestId);
        leave(request.requestId);
        return;
      }
      if (request.kind === "notice") {
        const notice: WindowNotice = {
          title: request.notice.title,
          detail: request.notice.detail,
          tone: request.notice.tone,
        };
        onNotice.current(request.requestId, notice);
        void reply(request.requestId, { kind: "shown" }).catch(() => undefined);
        return;
      }
      // The desktop asks one question per window; a second never replaces the first.
      if (activeId.current !== 0) return;
      activeId.current = request.requestId;
      acknowledged.current = false;
      activeCancel.current = request.dialog.cancelId;
      onQuestionShown.current?.();
      // Outside `body` the dialog does not inherit the page's type, so it takes it.
      const type = getComputedStyle(document.body);
      container.style.fontFamily = type.fontFamily;
      container.style.fontSize = type.fontSize;
      container.style.lineHeight = type.lineHeight;
      container.style.color = type.color;
      setAsked({ requestId: request.requestId, ...request.dialog });
      // The dialog commits before the acknowledgement: `shown` is only true once mounted.
      requestAnimationFrame(() => {
        if (activeId.current !== request.requestId) return;
        acknowledged.current = true;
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
        const cancel = () =>
          reply(open, { kind: "choice", index: activeCancel.current }).catch(() => undefined);
        // The desktop refuses a choice before `shown`: a host that unmounts
        // ahead of its acknowledgement sends that first, so Cancel still counts.
        if (acknowledged.current) void cancel();
        else void reply(open, { kind: "shown" }).then(cancel, () => undefined);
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
          title={asQuestion(asked.title)}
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
