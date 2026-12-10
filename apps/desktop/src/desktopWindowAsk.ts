import type { BrowserWindow } from "electron";
import {
  DESKTOP_IPC_CHANNELS,
  decodeWindowAskReply,
  type WindowAskDialogCopy,
} from "./ipcChannels";

/**
 * The host asking a window's own renderer to show a dialog and report the
 * person's choice, instead of a native sheet.
 *
 * One question per window is in flight at a time. The renderer acknowledges
 * with `shown` within a short bound; after that the person's choice may take
 * as long as it takes. A question that cannot be put — no acknowledgement in
 * time, a send that failed, a render process that died, a window that closed
 * or navigated, a question already open in that window — resolves
 * `unavailable`, and the caller shows its native dialog instead. A choice
 * only counts for the request the registry holds for that window and id, and
 * only after the acknowledgement, so a late, forged or out-of-order reply
 * changes nothing.
 */

/** How long a renderer has to say it put the dialog on screen. */
export const WINDOW_ASK_ACK_TIMEOUT_MS = 2_000;

export type WindowAskOutcome =
  | { readonly status: "answered"; readonly index: number }
  | { readonly status: "unavailable" };

interface Timer {
  readonly set: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
  readonly clear: (handle: ReturnType<typeof setTimeout> | undefined) => void;
}

const realTimer: Timer = {
  set: (callback, delay) => setTimeout(callback, delay),
  clear: (handle) => {
    if (handle !== undefined) clearTimeout(handle);
  },
};

interface Question {
  readonly id: number;
  readonly buttons: number;
  shown: boolean;
  ackHandle: ReturnType<typeof setTimeout> | undefined;
  readonly resolve: (outcome: WindowAskOutcome) => void;
}

export interface DesktopWindowAsk {
  /** Attaches the lifetime invalidation a window's question depends on. */
  readonly install: (window: BrowserWindow) => void;
  /**
   * Puts the dialog in the window and resolves with the chosen button. An
   * aborted `signal` takes the dialog back and resolves `unavailable`, so
   * a caller that moved on never shows a second dialog.
   */
  readonly ask: (
    window: BrowserWindow,
    dialog: WindowAskDialogCopy,
    signal?: AbortSignal,
  ) => Promise<WindowAskOutcome>;
  /** Feeds the window's reply IPC; `true` only when it moved this window's own question. */
  readonly reply: (window: BrowserWindow, payload: unknown) => boolean;
  readonly invalidate: (window: BrowserWindow) => void;
}

export function createDesktopWindowAsk(options?: {
  readonly timer?: Timer;
  readonly ackTimeoutMs?: number;
}): DesktopWindowAsk {
  const timer = options?.timer ?? realTimer;
  const ackTimeoutMs = options?.ackTimeoutMs ?? WINDOW_ASK_ACK_TIMEOUT_MS;
  const questions = new Map<BrowserWindow, Question>();
  let nextRequestId = 1;

  function send(window: BrowserWindow, payload: unknown): boolean {
    try {
      if (window.isDestroyed() || window.webContents.isDestroyed()) return false;
      window.webContents.send(DESKTOP_IPC_CHANNELS.windowAskRequest, payload);
      return true;
    } catch {
      return false;
    }
  }

  /** Ends the window's question; a dialog the renderer may still show is taken back. */
  function end(window: BrowserWindow, question: Question, outcome: WindowAskOutcome): void {
    if (questions.get(window) !== question) return;
    questions.delete(window);
    timer.clear(question.ackHandle);
    if (outcome.status === "unavailable") {
      send(window, { requestId: question.id, kind: "dismiss" });
    }
    question.resolve(outcome);
  }

  function reveal(window: BrowserWindow): void {
    try {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    } catch {
      // A window leaving mid-raise ends its own question elsewhere.
    }
  }

  return {
    install: (window) => {
      const invalidate = () => {
        const question = questions.get(window);
        if (question !== undefined) end(window, question, { status: "unavailable" });
      };
      window.webContents.on(
        "did-start-navigation",
        (_event, _url, isInPlace: boolean, isMainFrame: boolean) => {
          // A new document is a renderer that never saw the question.
          if (isMainFrame && !isInPlace) invalidate();
        },
      );
      window.webContents.on("render-process-gone", invalidate);
      window.once("closed", invalidate);
    },
    ask: (window, dialog, signal) => {
      if (window.isDestroyed() || questions.has(window) || signal?.aborted === true)
        return Promise.resolve({ status: "unavailable" });
      const id = nextRequestId;
      nextRequestId += 1;
      return new Promise<WindowAskOutcome>((resolve) => {
        const question: Question = {
          id,
          buttons: dialog.buttons.length,
          shown: false,
          ackHandle: undefined,
          resolve,
        };
        questions.set(window, question);
        question.ackHandle = timer.set(() => {
          if (!question.shown) end(window, question, { status: "unavailable" });
        }, ackTimeoutMs);
        signal?.addEventListener("abort", () => end(window, question, { status: "unavailable" }), {
          once: true,
        });
        if (!send(window, { requestId: id, kind: "dialog", dialog }))
          end(window, question, { status: "unavailable" });
      });
    },
    reply: (window, payload) => {
      const decoded = decodeWindowAskReply(payload);
      const question = questions.get(window);
      if (decoded === undefined || question === undefined || question.id !== decoded.requestId)
        return false;
      if (decoded.answer === "shown") {
        if (question.shown) return false;
        question.shown = true;
        timer.clear(question.ackHandle);
        // The dialog is on screen in this window: the person must be able to see it.
        reveal(window);
        return true;
      }
      // A choice before the dialog was acknowledged never answers for it.
      if (!question.shown || decoded.index >= question.buttons) return false;
      end(window, question, { status: "answered", index: decoded.index });
      return true;
    },
    invalidate: (window) => {
      const question = questions.get(window);
      if (question !== undefined) end(window, question, { status: "unavailable" });
    },
  };
}
