import { decodeAggregateVersion } from "@octant/contracts";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CheckoutThreadNavigationItem } from "../checkout/useCheckoutThreadController";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { couldNot } from "../shell/windowNotice";
import { listedThreadSettle } from "./listedThreadSettle";
import type { ThreadRestShellActions } from "./threadRestRowActions";
import { threadRestUndoStore } from "./threadRestUndoStore";

const CODE = "00000000-0000-4000-8000-0000000000c1";
const WORK = "00000000-0000-4000-8000-0000000000d1";
const OTHER = "00000000-0000-4000-8000-0000000000c2";
const accepted = { status: "ok", version: decodeAggregateVersion(4) } as const;

const codeRow = (row: Partial<CheckoutThreadNavigationItem> = {}) =>
  ({
    threadId: decodeThreadId(CODE),
    title: "Fix the parser",
    ...row,
  }) as CheckoutThreadNavigationItem;
const workRow = (row: Partial<ThreadNavigationItem> = {}): ThreadNavigationItem => ({
  threadId: WORK,
  title: "Quarterly brief",
  ...row,
});

function shell(row: { readonly title: string; readonly pinned?: boolean }) {
  const sent = {
    completeCheckoutThread: vi.fn<ThreadRestShellActions["completeCheckoutThread"]>(
      async () => accepted,
    ),
    reopenCheckoutThread: vi.fn(async () => accepted),
    setCheckoutThreadPin: vi.fn(async () => accepted),
    tryWorkRestCommand: vi.fn(async () => accepted),
    setWindowNotice: vi.fn(),
    threadRestRow: () => row,
  };
  return { sent, actions: sent as unknown as ThreadRestShellActions };
}

const unsent = shell({ title: "" }).actions;

afterEach(() => threadRestUndoStore.dismiss());

describe("Settle on a page that lists finished threads", () => {
  it("is offered on a thread at rest that this window's sidebar lists", () => {
    const settle = listedThreadSettle(
      unsent,
      // A follow-up mark keeps the row's amber dot, and the sidebar settles it all the same.
      [codeRow({ followUp: true })],
      [workRow({ activity: "unread" })],
    );
    expect(settle({ mode: "code", threadId: CODE })).toBeDefined();
    expect(settle({ mode: "work", threadId: WORK })).toBeDefined();
    // A thread the sidebar does not list lives on another computer, or is gone.
    expect(settle({ mode: "code", threadId: OTHER })).toBeUndefined();
    expect(settle({ mode: "work", threadId: CODE })).toBeUndefined();
  });

  it.each<[string, Partial<CheckoutThreadNavigationItem>]>([
    ["is working", { executing: true }],
    ["waits for the person", { awaitingInput: true }],
    ["is settled", { completedAt: "2026-07-22T10:00:00.000Z" as never }],
    ["carries an old Done mark", { markedDone: true }],
    ["is a coordinator", { coordinator: true }],
    ["is a coordinator's worker", { coordinatorThreadId: decodeThreadId(OTHER) }],
  ])("is not offered on a checkout thread that %s", (_state, row) => {
    const settle = listedThreadSettle(unsent, [codeRow(row)], []);
    expect(settle({ mode: "code", threadId: CODE })).toBeUndefined();
  });

  it.each<[string, Partial<ThreadNavigationItem>]>([
    ["is working", { activity: "working" }],
    ["waits for the person", { activity: "attention" }],
    ["is settled", { completedAt: "2026-07-22T10:00:00.000Z" }],
    ["carries an old Done mark", { workDone: true }],
    ["is a coordinator's worker", { coordinatorThreadId: OTHER }],
  ])("is not offered on a folder thread that %s", (_state, row) => {
    const settle = listedThreadSettle(unsent, [], [workRow(row)]);
    expect(settle({ mode: "work", threadId: WORK })).toBeUndefined();
  });

  it("sends the sidebar's Settle, and its Undo brings back the pin and the age and says so", async () => {
    const { sent, actions } = shell({ title: "Fix the parser", pinned: true });
    const onUndone = vi.fn();
    const settle = listedThreadSettle(actions, [codeRow()], []);

    await expect(settle({ mode: "code", threadId: CODE })?.(onUndone)).resolves.toBe(true);
    expect(sent.completeCheckoutThread).toHaveBeenCalledExactlyOnceWith(CODE);
    expect(threadRestUndoStore.current()).toMatchObject({
      title: "Settled",
      detail: "Fix the parser",
    });
    expect(onUndone).not.toHaveBeenCalled();

    threadRestUndoStore.current()?.undo();
    await vi.waitFor(() => expect(onUndone).toHaveBeenCalledOnce());
    expect(sent.reopenCheckoutThread).toHaveBeenCalledExactlyOnceWith(CODE, {
      expectedVersion: accepted.version,
      undoesSettle: true,
    });
    expect(sent.setCheckoutThreadPin).toHaveBeenCalledExactlyOnceWith(CODE, true, accepted.version);
  });

  it("says a refusal as the sidebar does, and offers no Undo", async () => {
    const { sent, actions } = shell({ title: "Fix the parser" });
    sent.completeCheckoutThread.mockResolvedValue({
      status: "refused",
      message: "This thread is still working.",
    });
    const settle = listedThreadSettle(actions, [codeRow()], []);
    await expect(settle({ mode: "code", threadId: CODE })?.(vi.fn())).resolves.toBe(false);
    expect(sent.setWindowNotice).toHaveBeenCalledExactlyOnceWith(
      couldNot("settle the thread", "This thread is still working."),
    );
    expect(threadRestUndoStore.current()).toBeUndefined();
  });
});
