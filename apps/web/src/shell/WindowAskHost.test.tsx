import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OctantHostBridge } from "./hostBridge";
import { WindowAskHost } from "./WindowAskHost";

type Listener =
  NonNullable<OctantHostBridge["subscribeWindowAskRequest"]> extends (listener: infer L) => unknown
    ? L
    : never;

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
  render(<WindowAskHost hostBridge={bridge} onNotice={onNotice} />);
  return {
    send: (request: Parameters<Listener>[0]) => act(() => listener?.(request)),
    replies,
    onNotice,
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
      const open = await screen.findByRole("dialog", { name: "Quit Octant?" });
      expect(open).toHaveTextContent("1 provider session is still open.");
      expect(open).toHaveTextContent("Quitting closes these sessions");
      // The unsaved-edits hold must not leave the question unanswerable.
      expect(document.body.inert).toBe(false);
      await waitFor(() =>
        expect(replies).toContainEqual({ requestId: 4, answer: { kind: "shown" } }),
      );
      await userEvent.setup().click(screen.getByRole("button", { name }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(replies).toContainEqual({ requestId: 4, answer: { kind: "choice", index } });
      // The lock the Files check put on the document is back.
      expect(document.body.inert).toBe(true);
      document.body.innerHTML = "";
    }
  });

  it("answers Cancel on Escape", async () => {
    const { send, replies } = setup();
    send({ requestId: 2, kind: "dialog", dialog });
    await screen.findByRole("dialog", { name: "Quit Octant?" });
    await userEvent.setup().keyboard("{Escape}");
    await waitFor(() =>
      expect(replies).toContainEqual({ requestId: 2, answer: { kind: "choice", index: 0 } }),
    );
  });

  it("offers no third button when the dialog has two", async () => {
    const { send } = setup();
    send({
      requestId: 1,
      kind: "dialog",
      dialog: { ...dialog, buttons: ["Cancel", "Quit and stop work"] },
    });
    await screen.findByRole("dialog");
    expect(screen.queryByRole("button", { name: "Move threads first…" })).toBeNull();
  });

  it("takes the dialog away without answering when the desktop dismisses it", async () => {
    const { send, replies } = setup();
    send({ requestId: 9, kind: "dialog", dialog });
    await screen.findByRole("dialog");
    await waitFor(() => expect(replies).toHaveLength(1));
    send({ requestId: 9, kind: "dismiss" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(replies).toHaveLength(1);
  });

  it("takes the dialog away when the desktop refuses the acknowledgement", async () => {
    const { send, replies } = setup(false);
    send({ requestId: 3, kind: "dialog", dialog });
    await waitFor(() => expect(replies).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.body.inert).toBe(false);
  });

  it("draws a notice in the window's stack and acknowledges it without opening a dialog", async () => {
    const { send, replies, onNotice } = setup();
    send({
      requestId: 6,
      kind: "notice",
      notice: { title: "Octant could not open that thread", detail: "Try again.", tone: "warning" },
    });
    expect(onNotice).toHaveBeenCalledWith({
      title: "Octant could not open that thread",
      detail: "Try again.",
      tone: "warning",
    });
    await waitFor(() => expect(replies).toEqual([{ requestId: 6, answer: { kind: "shown" } }]));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
