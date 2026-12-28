import { afterEach, describe, expect, it, vi } from "vitest";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import { readTerminalProgramNow } from "./terminalProgramNow";

const terminal = {
  threadId: "thread" as never,
  checkoutId: "checkout" as never,
  terminalId: "terminal" as never,
};

afterEach(() => {
  vi.useRealTimers();
});

function watching(
  frames: ReadonlyArray<{ readonly state: string; readonly runningProgram?: string }>,
): Pick<CheckoutThreadClient, "watchTerminal"> {
  return {
    watchTerminal: async function* (_request, signal) {
      for (const frame of frames) {
        yield {
          terminalId: terminal.terminalId,
          text: "",
          replace: true,
          characters: 0,
          ...frame,
        } as never;
      }
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
    },
  };
}

describe("what runs in a terminal now", () => {
  it("names the program the host's first frame names, and nothing at the prompt", async () => {
    await expect(
      readTerminalProgramNow(watching([{ state: "running", runningProgram: "vim" }]), terminal),
    ).resolves.toEqual({ status: "read", program: "vim" });
    await expect(
      readTerminalProgramNow(watching([{ state: "running" }]), terminal),
    ).resolves.toEqual({ status: "read", program: undefined });
  });

  it("says it does not know when the host does not answer within the time it is given", async () => {
    vi.useFakeTimers();
    const read = readTerminalProgramNow(watching([]), terminal, 450);
    await vi.advanceTimersByTimeAsync(450);
    await expect(read).resolves.toEqual({ status: "unknown" });
    await expect(readTerminalProgramNow({}, terminal)).resolves.toEqual({ status: "unknown" });
  });
});
