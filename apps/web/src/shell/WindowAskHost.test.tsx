import { act, cleanup, render, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OctantHostBridge } from "./hostBridge";
import { WindowAskHost } from "./WindowAskHost";

type Listener =
  NonNullable<OctantHostBridge["subscribeWindowAskRequest"]> extends (listener: infer L) => unknown
    ? L
    : never;

// The dialog stands outside `body`, so queries start at the document element.
const root = () => within(document.documentElement);

const dialog = {
  title: "Quit Octant?",
  message: "1 provider session is still open.",
  detail: "Quitting closes these sessions and stops any running work on this local host.",
  buttons: ["Cancel", "Quit and stop work", "Move threads first…"],
  cancelId: 0,
};

function setup(accept = true) {
  let listener: Listener | undefined;
  const replies: Array<unknown> = [];
  const bridge = {
    subscribeWindowAskRequest: (receive: Listener) => {
      listener = receive;
      return () => {
        listener = undefined;
      };
    },
    replyWindowAsk: vi.fn(async (requestId: number, answer: unknown) => {
      replies.push({ requestId, answer });
      return accept;
    }),
  } as unknown as OctantHostBridge;
  const onNotice = vi.fn();
  const onNoticeDismissed = vi.fn();
  const onQuestionShown = vi.fn();
  const { unmount } = render(
    <WindowAskHost
      hostBridge={bridge}
      onNotice={onNotice}
      onNoticeDismissed={onNoticeDismissed}
      onQuestionShown={onQuestionShown}
    />,
  );
  return {
    send: (request: Parameters<Listener>[0]) => act(() => listener?.(request)),
    replies,
    onNotice,
    onNoticeDismissed,
    onQuestionShown,
    unmount,
  };
}

afterEach(() => {
  document.body.inert = false;
});

describe("WindowAskHost", () => {
  it("shows the quit question centred in the window, acknowledges it, and replies with each button", async () => {
    for (const [name, index] of [
      ["Cancel", 0],
      ["Quit and stop work", 1],
      ["Move threads first…", 2],
    ] as const) {
      document.body.inert = true;
      const { send, replies } = setup();
      send({ requestId: 4, kind: "dialog", dialog });
      const open = await root().findByRole("dialog", { name: "Quit Octant?" });
      expect(open).toHaveTextContent("1 provider session is still open.");
      expect(open).toHaveTextContent("Quitting closes these sessions");
      // The unsaved-edits hold stays on the page; the dialog stands outside it.
      expect(document.body.inert).toBe(true);
      await waitFor(() =>
        expect(replies).toContainEqual({ requestId: 4, answer: { kind: "shown" } }),
      );
      await userEvent.setup().click(root().getByRole("button", { name }));
      await waitFor(() => expect(root().queryByRole("dialog")).toBeNull());
      expect(replies).toContainEqual({ requestId: 4, answer: { kind: "choice", index } });
      expect(document.body.inert).toBe(true);
      cleanup();
    }
  });

  it("answers Cancel on Escape", async () => {
    const { send, replies } = setup();
    send({ requestId: 2, kind: "dialog", dialog });
    await root().findByRole("dialog", { name: "Quit Octant?" });
    await userEvent.setup().keyboard("{Escape}");
    await waitFor(() =>
      expect(replies).toContainEqual({ requestId: 2, answer: { kind: "choice", index: 0 } }),
    );
  });

  it("tells the window a question opened, so the quit-again hint leaves before the dialog stands", async () => {
    const { send, onQuestionShown } = setup();
    send({
      requestId: 5,
      kind: "notice",
      notice: { title: "Octant could not open that thread", detail: "Try again.", tone: "warning" },
    });
    expect(onQuestionShown).not.toHaveBeenCalled();
    send({ requestId: 7, kind: "dialog", dialog });
    await root().findByRole("dialog", { name: "Quit Octant?" });
    expect(onQuestionShown).toHaveBeenCalledTimes(1);
  });

  it("offers no third button when the dialog has two", async () => {
    const { send } = setup();
    send({
      requestId: 1,
      kind: "dialog",
      dialog: { ...dialog, buttons: ["Cancel", "Quit and stop work"] },
    });
    await root().findByRole("dialog");
    expect(root().queryByRole("button", { name: "Move threads first…" })).toBeNull();
  });

  it("takes the dialog away without answering when the desktop dismisses it", async () => {
    const { send, replies } = setup();
    send({ requestId: 9, kind: "dialog", dialog });
    await root().findByRole("dialog");
    await waitFor(() => expect(replies).toHaveLength(1));
    send({ requestId: 9, kind: "dismiss" });
    await waitFor(() => expect(root().queryByRole("dialog")).toBeNull());
    expect(replies).toHaveLength(1);
  });

  it("takes the dialog away when the desktop refuses the acknowledgement", async () => {
    const { send, replies } = setup(false);
    send({ requestId: 3, kind: "dialog", dialog });
    await waitFor(() => expect(replies).toHaveLength(1));
    await waitFor(() => expect(root().queryByRole("dialog")).toBeNull());
    expect(document.body.inert).toBe(false);
  });

  it("draws a notice in the window's stack and acknowledges it without opening a dialog", async () => {
    const { send, replies, onNotice } = setup();
    send({
      requestId: 6,
      kind: "notice",
      notice: { title: "Octant could not open that thread", detail: "Try again.", tone: "warning" },
    });
    expect(onNotice).toHaveBeenCalledWith(6, {
      title: "Octant could not open that thread",
      detail: "Try again.",
      tone: "warning",
    });
    await waitFor(() => expect(replies).toEqual([{ requestId: 6, answer: { kind: "shown" } }]));
    expect(root().queryByRole("dialog")).toBeNull();
  });

  it("hands each host notice to the window by request id and takes back only the dismissed one", async () => {
    const { send, onNotice, onNoticeDismissed } = setup();
    const notice = (title: string) => ({ title, detail: "D", tone: "danger" as const });
    send({ requestId: 7, kind: "notice", notice: notice("First") });
    send({ requestId: 8, kind: "notice", notice: notice("Second") });
    expect(onNotice).toHaveBeenNthCalledWith(1, 7, notice("First"));
    expect(onNotice).toHaveBeenNthCalledWith(2, 8, notice("Second"));
    send({ requestId: 7, kind: "dismiss" });
    expect(onNoticeDismissed).toHaveBeenCalledExactlyOnceWith(7);
  });

  it("mounts the dialog outside the inert page, so a portal the page adds later stays inert", async () => {
    document.body.inert = true;
    const { send } = setup();
    send({ requestId: 1, kind: "dialog", dialog });
    const open = await root().findByRole("dialog");
    // The dialog stands outside `body`, which the Files check keeps inert.
    expect(document.body.contains(open)).toBe(false);
    expect(open.closest("[data-octant-window-ask]")?.parentElement).toBe(document.documentElement);
    expect(document.body.inert).toBe(true);
    // A portal the page opens while the question stands lands in the inert body.
    const late = document.createElement("div");
    document.body.append(late);
    expect(late.closest("body")?.inert).toBe(true);
    await userEvent.setup().keyboard("{Escape}");
    await waitFor(() => expect(root().queryByRole("dialog")).toBeNull());
    // Nothing here ever clears or re-applies the page's own lock.
    expect(document.body.inert).toBe(true);
    document.body.inert = false;
    expect(late.closest("body")?.inert).toBe(false);
  });

  it("answers Cancel for a dialog still open when the host unmounts", async () => {
    const { send, replies, unmount } = setup();
    send({ requestId: 11, kind: "dialog", dialog });
    await root().findByRole("dialog");
    await waitFor(() => expect(replies).toHaveLength(1));
    unmount();
    expect(replies).toContainEqual({ requestId: 11, answer: { kind: "choice", index: 0 } });
    expect(document.querySelector("[data-octant-window-ask]")).toBeNull();
  });

  it("still ends a question as Cancel when the host unmounts before it acknowledged the dialog", async () => {
    const { send, replies, unmount } = setup();
    send({ requestId: 12, kind: "dialog", dialog });
    unmount();
    await waitFor(() => expect(replies).toHaveLength(2));
    // The desktop refuses a choice before `shown`, so the acknowledgement goes first.
    expect(replies).toEqual([
      { requestId: 12, answer: { kind: "shown" } },
      { requestId: 12, answer: { kind: "choice", index: 0 } },
    ]);
  });

  it("subscribes only once the dialog's container exists, so no question is acknowledged with nothing to draw it", () => {
    const containerAtSubscribe: Array<boolean> = [];
    const bridge = {
      subscribeWindowAskRequest: () => {
        containerAtSubscribe.push(document.querySelector("[data-octant-window-ask]") !== null);
        return () => undefined;
      },
      replyWindowAsk: vi.fn(async () => true),
    } as unknown as OctantHostBridge;
    render(<WindowAskHost hostBridge={bridge} onNotice={vi.fn()} onNoticeDismissed={vi.fn()} />);
    expect(containerAtSubscribe).toEqual([true]);
  });

  it("keeps page shortcuts from running while the question is open, and lets them run again after", async () => {
    // Page shortcuts listen on the window, in the bubble or the capture phase.
    const bubble = vi.fn();
    const capture = vi.fn();
    window.addEventListener("keydown", bubble);
    window.addEventListener("keydown", capture, true);
    try {
      const { send } = setup();
      send({ requestId: 1, kind: "dialog", dialog });
      const open = await root().findByRole("dialog");
      const press = (target: EventTarget, init: KeyboardEventInit) =>
        target.dispatchEvent(
          new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
        );
      const button = root().getByRole("button", { name: "Cancel" });
      // Search, new thread and sidebar toggle, from the dialog and from a page that lost focus.
      press(button, { key: "k", metaKey: true, shiftKey: true });
      press(button, { key: "n", metaKey: true });
      press(button, { key: "b", metaKey: true });
      press(document.body, { key: "k", metaKey: true, shiftKey: true });
      press(button, { key: "x" });
      expect(bubble).not.toHaveBeenCalled();
      expect(capture).not.toHaveBeenCalled();
      expect(open).toBeTruthy();
      // The dialog's own keys still work.
      await userEvent.setup().keyboard("{Escape}");
      await waitFor(() => expect(root().queryByRole("dialog")).toBeNull());
      bubble.mockClear();
      capture.mockClear();
      press(document.body, { key: "k", metaKey: true, shiftKey: true });
      expect(bubble).toHaveBeenCalledOnce();
      expect(capture).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener("keydown", bubble);
      window.removeEventListener("keydown", capture, true);
    }
  });
});
