import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import { ThreadId } from "@octant/contracts/thread-id";
import { CodeCheckoutId, CodeTerminalId } from "@octant/contracts/checkout-threads";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { readTerminalSplits, writeTerminalSplits } from "./terminalSplits";
import { busyTerminalPromptSnapshot } from "./busyTerminalPrompt";
import { publishRunningProgram } from "./terminalShellPrograms";
import {
  closeDockTerminal,
  closeTerminalTab,
  noteShellStarted,
  stopTabShells,
} from "./terminalTabShells";

const terminalId = Schema.decodeUnknownSync(CodeTerminalId);
const checkoutId = Schema.decodeUnknownSync(CodeCheckoutId);
const threadId = Schema.decodeUnknownSync(ThreadId)("30000000-0000-4000-8000-000000000001");
const threadCheckout = checkoutId("40000000-0000-4000-8000-000000000002");

type Command = Parameters<CheckoutThreadClient["executeOperation"]>[0];

function host(answer: (command: Command) => unknown = () => undefined) {
  const sent: Array<Command> = [];
  const executeOperation = vi.fn(async (command: Command) => {
    sent.push(command);
    return (answer(command) ?? {
      kind: "terminal-state",
      operationId: command.operationId,
      terminalId: "terminalId" in command ? command.terminalId : undefined,
      state: "exited",
    }) as never;
  });
  return { client: { executeOperation } as Pick<CheckoutThreadClient, "executeOperation">, sent };
}

const refusing = (failure: { readonly category: string; readonly message: string }) =>
  host((command) => ({ kind: "operation-failed", operationId: command.operationId, failure }));

const stoppedIds = (sent: ReadonlyArray<Command>) =>
  sent.map((command) => ("terminalId" in command ? String(command.terminalId) : ""));

describe("stopping the shells a Terminal tab ran", () => {
  it("stops the splits a reload restored, which this window never started", async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
      removeItem: (key: string) => void saved.delete(key),
    });
    try {
      const tab = terminalId("50000000-0000-4000-8000-0000000000a1");
      const split = terminalId("50000000-0000-4000-8000-0000000000a2");
      const tabId = "d0000000-0000-4000-8000-0000000000a1";
      writeTerminalSplits(tabId, String(tab), {
        kind: "split",
        direction: "right",
        first: { kind: "shell", terminalId: String(tab) },
        second: { kind: "shell", terminalId: String(split) },
      });
      const { client, sent } = host();

      await expect(
        stopTabShells({
          client,
          tabTerminalId: tab,
          tabId,
          threadId,
          checkoutId: threadCheckout,
          onlySplits: true,
        }),
      ).resolves.toEqual({ status: "stopped" });

      expect(stoppedIds(sent)).toEqual([String(split)]);
      expect(readTerminalSplits(tabId, String(tab))).toEqual({
        kind: "shell",
        terminalId: String(tab),
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("waits for a shell's start to be answered before stopping it", async () => {
    const tab = terminalId("50000000-0000-4000-8000-000000000001");
    let answerStart: (value: unknown) => void = () => undefined;
    noteShellStarted(tab, {
      terminalId: tab,
      started: new Promise((resolve) => {
        answerStart = resolve;
      }),
    });
    const { client, sent } = host();
    const stopping = stopTabShells({
      client,
      tabTerminalId: tab,
      threadId,
      checkoutId: threadCheckout,
    });
    await Promise.resolve();
    await Promise.resolve();
    // Sent first, the stop could find nothing to stop, and the start then ran
    // a shell no tab holds.
    expect(sent).toEqual([]);
    answerStart({ kind: "terminal-state", state: "running" });
    await expect(stopping).resolves.toEqual({ status: "stopped" });
    expect(sent.map((command) => command.kind)).toEqual(["stop-terminal"]);
  });

  it("stops every shell the tab ran, under the thread's checkout now", async () => {
    const tab = terminalId("50000000-0000-4000-8000-000000000002");
    const second = terminalId("50000000-0000-4000-8000-000000000003");
    noteShellStarted(tab, { terminalId: tab, started: Promise.resolve() });
    noteShellStarted(tab, { terminalId: second, started: Promise.resolve() });
    const { client, sent } = host();
    await expect(
      stopTabShells({ client, tabTerminalId: tab, threadId, checkoutId: threadCheckout }),
    ).resolves.toEqual({ status: "stopped" });
    // The host reaches a stop only on the thread's own checkout.
    expect(
      sent.map((command) => [
        command.kind,
        "terminalId" in command ? String(command.terminalId) : "",
        String(command.checkoutId),
      ]),
    ).toEqual([
      ["stop-terminal", String(tab), String(threadCheckout)],
      ["stop-terminal", String(second), String(threadCheckout)],
    ]);
  });

  it("forgets a shell whose start was refused, which left nothing to stop", async () => {
    const tab = terminalId("50000000-0000-4000-8000-000000000005");
    const refused = terminalId("50000000-0000-4000-8000-000000000006");
    noteShellStarted(tab, {
      terminalId: refused,
      started: Promise.resolve({
        kind: "operation-failed",
        failure: { category: "unauthorized", message: "Code operation is unauthorized." },
      }),
    });
    const { client, sent } = host();
    await stopTabShells({ client, tabTerminalId: tab, threadId, checkoutId: threadCheckout });
    expect(stoppedIds(sent)).toEqual([String(tab)]);
  });

  it("reports Plan's refusal as one a later close can get past, and keeps the shell for it", async () => {
    const tab = terminalId("50000000-0000-4000-8000-000000000007");
    noteShellStarted(tab, { terminalId: tab, started: Promise.resolve() });
    const plan = refusing({ category: "unauthorized", message: "Code operation is unauthorized." });
    await expect(
      stopTabShells({
        client: plan.client,
        tabTerminalId: tab,
        threadId,
        checkoutId: threadCheckout,
      }),
    ).resolves.toEqual({ status: "refused-for-now", reason: "Code operation is unauthorized." });
    const { client, sent } = host();
    await stopTabShells({ client, tabTerminalId: tab, threadId, checkoutId: threadCheckout });
    expect(stoppedIds(sent)).toEqual([String(tab)]);
  });

  it("reports a stop that could not reach this computer as one a later close can get past", async () => {
    const client = {
      executeOperation: vi.fn(async () => {
        throw new Error("socket closed");
      }),
    } as Pick<CheckoutThreadClient, "executeOperation">;
    await expect(
      stopTabShells({
        client,
        tabTerminalId: terminalId("50000000-0000-4000-8000-000000000009"),
        threadId,
        checkoutId: threadCheckout,
      }),
    ).resolves.toEqual({
      status: "refused-for-now",
      reason: "Octant could not reach this computer",
    });
  });

  it("counts only a shell the host no longer has as nothing to stop", async () => {
    const tab = terminalId("50000000-0000-4000-8000-00000000000a");
    const second = terminalId("50000000-0000-4000-8000-00000000000b");
    noteShellStarted(tab, { terminalId: second, started: Promise.resolve() });
    const gone = refusing({ category: "unavailable", message: "Terminal is unavailable." });
    await expect(
      stopTabShells({
        client: gone.client,
        tabTerminalId: tab,
        threadId,
        checkoutId: threadCheckout,
      }),
    ).resolves.toEqual({ status: "stopped" });
    // Forgotten: a later close asks only for the tab's own shell.
    const { client, sent } = host();
    await stopTabShells({ client, tabTerminalId: tab, threadId, checkoutId: threadCheckout });
    expect(stoppedIds(sent)).toEqual([String(tab)]);
  });

  it("keeps a shell the host answered unavailable for another reason, which it never tried to end", async () => {
    const tab = terminalId("50000000-0000-4000-8000-00000000000c");
    noteShellStarted(tab, { terminalId: tab, started: Promise.resolve() });
    const unread = refusing({
      category: "unavailable",
      message: "Code checkout authority is unavailable.",
    });
    await expect(
      stopTabShells({
        client: unread.client,
        tabTerminalId: tab,
        threadId,
        checkoutId: threadCheckout,
      }),
    ).resolves.toEqual({
      status: "out-of-reach",
      reason: "Code checkout authority is unavailable.",
    });
    const { client, sent } = host();
    await stopTabShells({ client, tabTerminalId: tab, threadId, checkoutId: threadCheckout });
    expect(stoppedIds(sent)).toEqual([String(tab)]);
  });

  it("reports a shell another window holds, or a checkout the thread left, as out of reach from here", async () => {
    for (const failure of [
      { category: "unauthorized", message: "Terminal belongs to another code thread." },
      { category: "invalid", message: "Code thread or checkout is invalid." },
    ]) {
      const { client } = refusing(failure);
      await expect(
        stopTabShells({
          client,
          tabTerminalId: terminalId("50000000-0000-4000-8000-000000000008"),
          threadId,
          checkoutId: threadCheckout,
        }),
      ).resolves.toEqual({ status: "out-of-reach", reason: failure.message });
    }
  });

  it("recognizes the host's ownership refusal and leaves the thread type out of the notice", async () => {
    const { client } = refusing({
      category: "unauthorized",
      message: "Terminal belongs to another code thread.",
    });
    const tabTerminalId = terminalId("50000000-0000-4000-8000-0000000000ff");
    await expect(
      closeDockTerminal({
        programKey: String(tabTerminalId),
        ends: { kind: "added", client, tabTerminalId, threadId, checkoutId: threadCheckout },
      }),
    ).resolves.toEqual({
      status: "may-run-on",
      notice: "Terminal belongs to another thread, so it may still be running.",
    });
  });

  it("brings the tab back when any of its shells is refused for now", async () => {
    const tab = terminalId("50000000-0000-4000-8000-00000000000d");
    const second = terminalId("50000000-0000-4000-8000-00000000000e");
    noteShellStarted(tab, { terminalId: tab, started: Promise.resolve() });
    noteShellStarted(tab, { terminalId: second, started: Promise.resolve() });
    const { client } = host((command) => ({
      kind: "operation-failed",
      operationId: command.operationId,
      failure:
        "terminalId" in command && String(command.terminalId) === String(tab)
          ? { category: "unauthorized", message: "Terminal belongs to another code thread." }
          : { category: "unauthorized", message: "Code operation is unauthorized." },
    }));
    await expect(
      stopTabShells({ client, tabTerminalId: tab, threadId, checkoutId: threadCheckout }),
    ).resolves.toEqual({ status: "refused-for-now", reason: "Code operation is unauthorized." });
  });
});

describe("closing a Terminal tab", () => {
  it("keeps a tab whose shells cannot be stopped without the thread's checkout, and asks nothing", async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
      removeItem: (key: string) => void saved.delete(key),
    });
    try {
      const own = terminalId(String(threadId));
      const split = terminalId("50000000-0000-4000-8000-0000000000c2");
      const added = terminalId("50000000-0000-4000-8000-0000000000c3");
      const ownTabId = "d0000000-0000-4000-8000-0000000000c1";
      writeTerminalSplits(ownTabId, String(own), {
        kind: "split",
        direction: "down",
        first: { kind: "shell", terminalId: String(own) },
        second: { kind: "shell", terminalId: String(split) },
      });
      publishRunningProgram("d0000000-0000-4000-8000-0000000000c4", "vim", String(added));
      const { client, sent } = host();

      // The thread's own tab, whose split would be stranded, and an added tab
      // running a program: neither closes, and the program is not asked about.
      await expect(
        closeTerminalTab({ client, tab: { id: ownTabId, threadId }, checkoutId: () => undefined }),
      ).resolves.toBe(false);
      await expect(
        closeTerminalTab({
          client,
          tab: { id: "d0000000-0000-4000-8000-0000000000c4", threadId, terminalId: added },
          checkoutId: () => undefined,
        }),
      ).resolves.toBe(false);
      expect(busyTerminalPromptSnapshot()).toBeUndefined();
      expect(sent).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("goes on to stop the tab's splits when its own shell belongs to another thread", async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
      removeItem: (key: string) => void saved.delete(key),
    });
    try {
      const held = terminalId("50000000-0000-4000-8000-0000000000e1");
      const split = terminalId("50000000-0000-4000-8000-0000000000e2");
      const tabId = "d0000000-0000-4000-8000-0000000000e3";
      writeTerminalSplits(tabId, String(held), {
        kind: "split",
        direction: "right",
        first: { kind: "shell", terminalId: String(held) },
        second: { kind: "shell", terminalId: String(split) },
      });
      const { client, sent } = host((command) =>
        "terminalId" in command && String(command.terminalId) === String(held)
          ? {
              kind: "operation-failed",
              operationId: command.operationId,
              failure: {
                category: "unauthorized",
                message: "Terminal belongs to another code thread.",
              },
            }
          : undefined,
      );

      // Nothing this window reaches is left running by the close, so it goes.
      await expect(
        closeTerminalTab({
          client,
          tab: { id: tabId, threadId, terminalId: held },
          checkoutId: () => threadCheckout,
        }),
      ).resolves.toBe(true);
      expect(stoppedIds(sent)).toEqual([String(held), String(split)]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("asks about a shell the tab started in its own shell's place before it stops it", async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
      removeItem: (key: string) => void saved.delete(key),
    });
    try {
      // The host gave the thread's own shell to another thread, so the tab
      // started one of its own under a new identity, and make runs in it.
      const own = terminalId(String(threadId));
      const replacement = terminalId("50000000-0000-4000-8000-0000000000d2");
      const tabId = "d0000000-0000-4000-8000-0000000000d1";
      noteShellStarted(own, { terminalId: replacement, started: Promise.resolve(undefined) });
      publishRunningProgram(tabId, "make", String(replacement));
      const { client, sent } = host();

      const closing = closeTerminalTab({
        client,
        tab: { id: tabId, threadId },
        checkoutId: () => threadCheckout,
      });
      await vi.waitFor(() => expect(busyTerminalPromptSnapshot()?.program).toBe("make"));
      expect(sent).toEqual([]);
      busyTerminalPromptSnapshot()?.answer(false);

      await expect(closing).resolves.toBe(false);
      expect(sent).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
