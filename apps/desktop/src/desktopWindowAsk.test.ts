import type { BrowserWindow, WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import { createDesktopWindowAsk, noticeInWindowOrNative } from "./desktopWindowAsk";
import { DESKTOP_IPC_CHANNELS, type WindowAskDialogCopy } from "./ipcChannels";

function fakeWindow() {
  let destroyed = false;
  const handlers = new Map<string, (...args: Array<unknown>) => void>();
  const contents = {
    isDestroyed: () => destroyed,
    send: vi.fn(),
    on: vi.fn((channel: string, listener: (...args: Array<unknown>) => void) => {
      handlers.set(channel, listener);
    }),
  } as unknown as WebContents;
  return {
    isDestroyed: () => destroyed,
    isMinimized: () => false,
    isVisible: () => true,
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    webContents: contents,
    once: vi.fn((channel: string, listener: () => void) => {
      handlers.set(channel, listener);
    }),
    emit: (channel: string, ...args: Array<unknown>) => handlers.get(channel)?.(...args),
    destroy: () => {
      destroyed = true;
      handlers.get("closed")?.();
    },
  } as unknown as BrowserWindow & {
    emit: (channel: string, ...args: Array<unknown>) => void;
    destroy: () => void;
  };
}

const dialog: WindowAskDialogCopy = {
  title: "Quit Octant?",
  message: "1 provider session is still open.",
  detail: "Quitting closes these sessions.",
  buttons: ["Cancel", "Quit and stop work", "Move threads first…"],
  cancelId: 0,
};

function lastRequest(window: BrowserWindow): { requestId: number; kind: string } {
  const calls = vi
    .mocked(window.webContents.send)
    .mock.calls.filter(([channel]) => channel === DESKTOP_IPC_CHANNELS.windowAskRequest);
  return calls[calls.length - 1]?.[1] as { requestId: number; kind: string };
}

function setup(ackTimeoutMs = 1_000) {
  vi.useFakeTimers();
  const ask = createDesktopWindowAsk({ ackTimeoutMs });
  const window = fakeWindow();
  ask.install(window);
  return { ask, window };
}

describe("desktopWindowAsk", () => {
  it("sends the dialog and resolves with the button the renderer reports", async () => {
    const { ask, window } = setup();
    const outcome = ask.ask(window, dialog);
    const { requestId } = lastRequest(window);
    expect(lastRequest(window)).toMatchObject({ kind: "dialog", dialog });
    expect(ask.reply(window, { requestId, answer: "shown" })).toBe(true);
    expect(window.show).toHaveBeenCalled();
    // The answer may take longer than the acknowledgement bound.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask.reply(window, { requestId, answer: "choice", index: 2 })).toBe(true);
    await expect(outcome).resolves.toEqual({ status: "answered", index: 2 });
    vi.useRealTimers();
  });

  it("falls back when the renderer never acknowledges and takes the dialog back", async () => {
    const { ask, window } = setup();
    const outcome = ask.ask(window, dialog);
    const { requestId } = lastRequest(window);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(outcome).resolves.toEqual({ status: "unavailable" });
    expect(lastRequest(window)).toEqual({ requestId, kind: "dismiss" });
    // A late acknowledgement or choice changes nothing.
    expect(ask.reply(window, { requestId, answer: "shown" })).toBe(false);
    expect(ask.reply(window, { requestId, answer: "choice", index: 1 })).toBe(false);
    vi.useRealTimers();
  });

  it("ignores a choice before the acknowledgement, a stale id and an out-of-range button", async () => {
    const { ask, window } = setup();
    const outcome = ask.ask(window, dialog);
    const { requestId } = lastRequest(window);
    expect(ask.reply(window, { requestId, answer: "choice", index: 1 })).toBe(false);
    ask.reply(window, { requestId, answer: "shown" });
    expect(ask.reply(window, { requestId: requestId + 1, answer: "choice", index: 1 })).toBe(false);
    expect(ask.reply(window, { requestId, answer: "choice", index: 3 })).toBe(false);
    expect(ask.reply(window, { requestId, answer: "bogus" })).toBe(false);
    ask.reply(window, { requestId, answer: "choice", index: 1 });
    await expect(outcome).resolves.toEqual({ status: "answered", index: 1 });
    vi.useRealTimers();
  });

  it("is unavailable when the window closes, navigates or loses its renderer mid-question", async () => {
    for (const end of ["closed", "render-process-gone", "navigation"] as const) {
      const { ask, window } = setup();
      const outcome = ask.ask(window, dialog);
      const { requestId } = lastRequest(window);
      ask.reply(window, { requestId, answer: "shown" });
      if (end === "navigation") window.emit("did-start-navigation", {}, "x", false, true);
      else if (end === "closed") window.destroy();
      else window.emit("render-process-gone");
      await expect(outcome).resolves.toEqual({ status: "unavailable" });
      vi.useRealTimers();
    }
  });

  it("keeps the question through an in-place navigation", async () => {
    const { ask, window } = setup();
    const outcome = ask.ask(window, dialog);
    const { requestId } = lastRequest(window);
    ask.reply(window, { requestId, answer: "shown" });
    window.emit("did-start-navigation", {}, "x", true, true);
    ask.reply(window, { requestId, answer: "choice", index: 0 });
    await expect(outcome).resolves.toEqual({ status: "answered", index: 0 });
    vi.useRealTimers();
  });

  it("refuses a second question in a window that is already asking", async () => {
    const { ask, window } = setup();
    void ask.ask(window, dialog);
    await expect(ask.ask(window, dialog)).resolves.toEqual({ status: "unavailable" });
    vi.useRealTimers();
  });

  it("takes the dialog back when the caller aborts", async () => {
    const { ask, window } = setup();
    const controller = new AbortController();
    const outcome = ask.ask(window, dialog, controller.signal);
    const { requestId } = lastRequest(window);
    ask.reply(window, { requestId, answer: "shown" });
    controller.abort();
    await expect(outcome).resolves.toEqual({ status: "unavailable" });
    expect(lastRequest(window)).toEqual({ requestId, kind: "dismiss" });
    vi.useRealTimers();
  });

  it("is unavailable when the send fails", async () => {
    const { ask, window } = setup();
    vi.mocked(window.webContents.send).mockImplementation(() => {
      throw new Error("gone");
    });
    await expect(ask.ask(window, dialog)).resolves.toEqual({ status: "unavailable" });
    vi.useRealTimers();
  });

  describe("notices in the window's stack", () => {
    const notice = {
      title: "Octant could not open that thread",
      detail: "Try again.",
      tone: "warning" as const,
    };

    it("draws the notice in the window once it acknowledges, without raising the window", async () => {
      const { ask, window } = setup();
      const native = vi.fn();
      const done = noticeInWindowOrNative({ window, notice, notify: ask.notify, native });
      const request = lastRequest(window);
      expect(request).toMatchObject({ kind: "notice", notice });
      ask.reply(window, { requestId: request.requestId, answer: "shown" });
      await done;
      expect(native).not.toHaveBeenCalled();
      expect(window.show).not.toHaveBeenCalled();
      vi.useRealTimers();
    });

    it("shows the native notice when the window never acknowledges", async () => {
      const { ask, window } = setup();
      const native = vi.fn();
      const done = noticeInWindowOrNative({ window, notice, notify: ask.notify, native });
      await vi.advanceTimersByTimeAsync(1_000);
      await done;
      expect(native).toHaveBeenCalledOnce();
      vi.useRealTimers();
    });

    it("never takes a button choice for a notice", async () => {
      const { ask, window } = setup();
      void ask.notify(window, notice);
      const { requestId } = lastRequest(window);
      expect(ask.reply(window, { requestId, answer: "choice", index: 0 })).toBe(false);
      vi.useRealTimers();
    });

    it("goes native for a missing, hidden or minimised window", async () => {
      vi.useFakeTimers();
      const { ask } = setup();
      for (const window of [
        undefined,
        Object.assign(fakeWindow(), { isVisible: () => false }),
        Object.assign(fakeWindow(), { isMinimized: () => true }),
      ]) {
        const native = vi.fn();
        await noticeInWindowOrNative({ window, notice, notify: ask.notify, native });
        expect(native).toHaveBeenCalledOnce();
      }
      vi.useRealTimers();
    });
  });
});
