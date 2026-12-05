import type { CodeClient } from "@octant/client-runtime/code-client";
import { CodeCheckoutId, CodeTerminalId, CodeThreadId } from "@octant/contracts/code";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { noteShellStarted, stopTabShells } from "./terminalTabShells";

const terminalId = Schema.decodeUnknownSync(CodeTerminalId);
const checkoutId = Schema.decodeUnknownSync(CodeCheckoutId);
const threadId = Schema.decodeUnknownSync(CodeThreadId)("30000000-0000-4000-8000-000000000001");
const firstCheckout = checkoutId("40000000-0000-4000-8000-000000000001");
const movedCheckout = checkoutId("40000000-0000-4000-8000-000000000002");

type Command = Parameters<CodeClient["executeOperation"]>[0];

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
  return { client: { executeOperation } as Pick<CodeClient, "executeOperation">, sent };
}

describe("stopping the shells a Terminal tab ran", () => {
  it("waits for a shell's start to be answered before stopping it", async () => {
    const tab = terminalId("50000000-0000-4000-8000-000000000001");
    let answerStart: (value: unknown) => void = () => undefined;
    noteShellStarted(tab, {
      terminalId: tab,
      checkoutId: firstCheckout,
      started: new Promise((resolve) => {
        answerStart = resolve;
      }),
    });
    const { client, sent } = host();
    const stopping = stopTabShells({
      client,
      tabTerminalId: tab,
      threadId,
      checkoutId: firstCheckout,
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

  it("stops every shell the tab ran, each under the checkout it started in", async () => {
    const tab = terminalId("50000000-0000-4000-8000-000000000002");
    const replacement = terminalId("50000000-0000-4000-8000-000000000003");
    // The thread moved to another checkout, where the tab's first shell is not
    // reachable, so the tab started a second shell there.
    noteShellStarted(tab, {
      terminalId: tab,
      checkoutId: firstCheckout,
      started: Promise.resolve(),
    });
    noteShellStarted(tab, {
      terminalId: replacement,
      checkoutId: movedCheckout,
      started: Promise.resolve(),
    });
    const { client, sent } = host();
    await expect(
      stopTabShells({ client, tabTerminalId: tab, threadId, checkoutId: movedCheckout }),
    ).resolves.toEqual({ status: "stopped" });
    expect(
      sent.map((command) => [
        command.kind,
        "terminalId" in command ? String(command.terminalId) : "",
        String(command.checkoutId),
      ]),
    ).toEqual([
      ["stop-terminal", String(tab), String(firstCheckout)],
      ["stop-terminal", String(replacement), String(movedCheckout)],
    ]);
  });

  it("stops the tab's own shell under the thread's checkout when this window started none", async () => {
    const tab = terminalId("50000000-0000-4000-8000-000000000004");
    const { client, sent } = host();
    await stopTabShells({ client, tabTerminalId: tab, threadId, checkoutId: movedCheckout });
    expect(sent.map((command) => String(command.checkoutId))).toEqual([String(movedCheckout)]);
  });

  it("forgets a shell whose start was refused, which left nothing to stop", async () => {
    const tab = terminalId("50000000-0000-4000-8000-000000000005");
    const refused = terminalId("50000000-0000-4000-8000-000000000006");
    noteShellStarted(tab, {
      terminalId: refused,
      checkoutId: firstCheckout,
      started: Promise.resolve({
        kind: "operation-failed",
        failure: { category: "unauthorized", message: "Code operation is unauthorized." },
      }),
    });
    const { client, sent } = host();
    await stopTabShells({ client, tabTerminalId: tab, threadId, checkoutId: firstCheckout });
    expect(
      sent.map((command) => ("terminalId" in command ? String(command.terminalId) : "")),
    ).toEqual([String(tab)]);
  });

  it("reports the host's refusal, with its reason, and keeps the shell to stop later", async () => {
    const tab = terminalId("50000000-0000-4000-8000-000000000007");
    noteShellStarted(tab, {
      terminalId: tab,
      checkoutId: firstCheckout,
      started: Promise.resolve(),
    });
    const refusing = host((command) => ({
      kind: "operation-failed",
      operationId: command.operationId,
      failure: { category: "unauthorized", message: "Code operation is unauthorized." },
    }));
    await expect(
      stopTabShells({
        client: refusing.client,
        tabTerminalId: tab,
        threadId,
        checkoutId: firstCheckout,
      }),
    ).resolves.toEqual({ status: "refused", reason: "Code operation is unauthorized." });
    // Once the host allows it, the same close reaches the same shell.
    const { client, sent } = host();
    await stopTabShells({ client, tabTerminalId: tab, threadId, checkoutId: firstCheckout });
    expect(sent.map((command) => String(command.checkoutId))).toEqual([String(firstCheckout)]);
  });

  it("counts a shell that is gone, or that another window holds, as nothing this tab can stop", async () => {
    for (const failure of [
      { category: "unavailable", message: "Terminal is unavailable." },
      { category: "unauthorized", message: "Terminal belongs to another code thread." },
    ]) {
      const { client } = host((command) => ({
        kind: "operation-failed",
        operationId: command.operationId,
        failure,
      }));
      await expect(
        stopTabShells({
          client,
          tabTerminalId: terminalId("50000000-0000-4000-8000-000000000008"),
          threadId,
          checkoutId: firstCheckout,
        }),
      ).resolves.toEqual({ status: "stopped" });
    }
  });

  it("reports a stop that could not reach the host as refused", async () => {
    const client = {
      executeOperation: vi.fn(async () => {
        throw new Error("socket closed");
      }),
    } as Pick<CodeClient, "executeOperation">;
    await expect(
      stopTabShells({
        client,
        tabTerminalId: terminalId("50000000-0000-4000-8000-000000000009"),
        threadId,
        checkoutId: firstCheckout,
      }),
    ).resolves.toEqual({ status: "refused", reason: "Octant could not reach this computer" });
  });
});
