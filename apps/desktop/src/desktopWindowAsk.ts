import type { BrowserWindow } from "electron";
import {
  DESKTOP_IPC_CHANNELS,
  decodeWindowAskReply,
  type WindowAskDialogCopy,
  type WindowAskNoticeCopy,
} from "./ipcChannels";

/**
 * The host asking a window's own renderer to show a dialog and report the
 * person's choice, instead of a native sheet.
 *
 * One question per window is in flight at a time. The renderer acknowledges
 * with `shown` within a short bound; after that the person's choice may take
 * as long as it takes. A question that cannot be put — no acknowledgement in
 * time, a send that failed, a renderer that stopped responding, a window a
 * native sheet holds disabled, a question already open in that window —
 * resolves `unavailable`, and the caller shows its native dialog instead. A
 * window that closes, loses its render process or navigates while a dialog is
 * open, shown or not, resolves `lost`: the person never answered, and the caller
 * treats it as Cancel, because those paths also drop the holds a native answer
 * would need. A choice
 * only counts for the request the registry holds for that window and id, and
 * only after the acknowledgement, so a late, forged or out-of-order reply
 * changes nothing.
 */

/** How long a renderer has to say it put the dialog on screen. */
export const WINDOW_ASK_ACK_TIMEOUT_MS = 2_000;

export type WindowAskOutcome =
  | { readonly status: "answered"; readonly index: number }
  | { readonly status: "unavailable" }
  | { readonly status: "lost" };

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
  /** A notice has no buttons: its acknowledgement is its answer. */
  readonly notice: boolean;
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
  /**
   * Puts the notice in the window's notice stack. `true` once the window
   * acknowledged it is drawn there; `false` means nothing was shown and the
   * caller shows its native notice instead.
   */
  readonly notify: (window: BrowserWindow, notice: WindowAskNoticeCopy) => Promise<boolean>;
  /** Feeds the window's reply IPC; `true` only when it moved this window's own question. */
  readonly reply: (window: BrowserWindow, payload: unknown) => boolean;
  readonly invalidate: (window: BrowserWindow) => void;
  /** Whether any window has a dialog (not a notice) open: its page is inert until it ends. */
  readonly dialogOpen: () => boolean;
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
    if (outcome.status !== "answered") {
      send(window, { requestId: question.id, kind: "dismiss" });
    }
    question.resolve(outcome);
  }

  /**
   * A window that closes, loses its render process or navigates drops the
   * Files hold of the quit that asked, shown or not, so a native answer would
   * be thrown away: for a dialog that is `lost`, not `unavailable`.
   */
  function goneOutcome(question: Question): WindowAskOutcome {
    return { status: question.notice ? "unavailable" : "lost" };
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

  function open(
    window: BrowserWindow,
    body:
      | { readonly kind: "dialog"; readonly dialog: WindowAskDialogCopy }
      | {
          readonly kind: "notice";
          readonly notice: WindowAskNoticeCopy;
        },
    buttons: number,
    notice: boolean,
    signal?: AbortSignal,
  ): Promise<WindowAskOutcome> {
    // A window the Files check disabled sits under its own native sheet, which
    // would hide the dialog and strand the person behind it.
    if (
      window.isDestroyed() ||
      !window.isEnabled() ||
      questions.has(window) ||
      signal?.aborted === true
    )
      return Promise.resolve({ status: "unavailable" });
    const id = nextRequestId;
    nextRequestId += 1;
    return new Promise<WindowAskOutcome>((resolve) => {
      const question: Question = {
        id,
        notice,
        buttons,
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
      if (!send(window, { requestId: id, ...body }))
        end(window, question, { status: "unavailable" });
    });
  }

  return {
    install: (window) => {
      const invalidate = () => {
        const question = questions.get(window);
        if (question !== undefined) end(window, question, goneOutcome(question));
      };
      // A renderer that hangs after acknowledging would leave the quit waiting
      // forever: the person is asked natively instead, and the dismissal waits
      // in the renderer's queue to remove the dialog when it recovers.
      window.on("unresponsive", () => {
        const question = questions.get(window);
        if (question !== undefined) end(window, question, { status: "unavailable" });
      });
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
    ask: (window, dialog, signal) =>
      open(window, { kind: "dialog", dialog }, dialog.buttons.length, false, signal),
    notify: async (window, notice) =>
      (await open(window, { kind: "notice", notice }, 0, true)).status === "answered",
    reply: (window, payload) => {
      const decoded = decodeWindowAskReply(payload);
      const question = questions.get(window);
      if (decoded === undefined || question === undefined || question.id !== decoded.requestId)
        return false;
      if (decoded.answer === "shown") {
        if (question.shown) return false;
        question.shown = true;
        timer.clear(question.ackHandle);
        // A notice drawn in the stack is the whole exchange; it never raises the window.
        if (question.notice) {
          end(window, question, { status: "answered", index: 0 });
          return true;
        }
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
      if (question !== undefined) end(window, question, goneOutcome(question));
    },
    dialogOpen: () => [...questions.values()].some((question) => !question.notice),
  };
}

/**
 * Shows a notice in a window's notice stack when that window is visible and
 * can acknowledge it, and with `native` otherwise — a hidden or minimised
 * window would show it to nobody, and one that does not acknowledge in time
 * must never leave the person without the notice.
 */
export async function noticeInWindowOrNative(options: {
  readonly window: BrowserWindow | undefined;
  readonly notice: WindowAskNoticeCopy;
  readonly notify: DesktopWindowAsk["notify"];
  readonly native: () => void;
}): Promise<void> {
  const { window } = options;
  if (window === undefined || window.isDestroyed() || !window.isVisible() || window.isMinimized()) {
    options.native();
    return;
  }
  const shown = await options.notify(window, options.notice).catch(() => false);
  if (!shown) options.native();
}

interface QuestionableWindow {
  readonly isDestroyed: () => boolean;
  readonly isVisible: () => boolean;
  readonly isMinimized: () => boolean;
  readonly isEnabled: () => boolean;
}

/**
 * The window a question for the whole app goes to, or none when it should be
 * shown natively at once. Only a visible, un-minimised, enabled window is
 * asked: a hidden or occluded one may not run its renderer for the whole
 * acknowledgement bound, and an enabled check keeps the dialog out from under
 * a native sheet. A quit also needs the app to be active, so a quit from the
 * Dock or menu bar with every window in the background does not wait on a
 * throttled renderer. The focused window wins, then the main one, then the
 * first ready one; a focused window that is not ready sends the question
 * native rather than to a window the person is not looking at.
 */
export function chooseQuestionWindow<W extends QuestionableWindow>(options: {
  readonly open: ReadonlyArray<W>;
  readonly focused: W | null | undefined;
  readonly main: W | undefined;
  readonly appActive: boolean;
  readonly purpose: "quit" | "notice";
}): W | undefined {
  const ready = (window: W | null | undefined): window is W =>
    window !== null &&
    window !== undefined &&
    options.open.includes(window) &&
    !window.isDestroyed() &&
    window.isVisible() &&
    !window.isMinimized() &&
    window.isEnabled();
  if (options.purpose === "quit" && !options.appActive) return undefined;
  const { focused } = options;
  if (focused !== null && focused !== undefined && options.open.includes(focused))
    return ready(focused) ? focused : undefined;
  return ready(options.main) ? options.main : options.open.find(ready);
}
