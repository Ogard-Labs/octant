import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CodeCheckoutId, CodeTerminalId } from "@octant/contracts/checkout-threads";

/** What runs in a terminal as the host read it now, or that it could not say in time. */
export type TerminalProgramNow =
  | { readonly status: "read"; readonly program: string | undefined }
  | { readonly status: "unknown" };

/**
 * Asks the host what runs in a Code terminal now, for a close deciding
 * whether to ask first. A tab behind another stopped hearing from its shell,
 * so the name it holds may be long out of date; the host reads a shell no
 * window read lately once before it answers. Waits at most `withinMs`, under
 * half a second, so a close does not visibly wait; on "unknown" the caller
 * keeps the name it last heard.
 */
export async function readTerminalProgramNow(
  client: Pick<CheckoutThreadClient, "watchTerminal">,
  terminal: {
    readonly threadId: ThreadId;
    readonly checkoutId: CodeCheckoutId;
    readonly terminalId: CodeTerminalId;
  },
  withinMs = 450,
): Promise<TerminalProgramNow> {
  const watch = client.watchTerminal?.bind(client);
  if (watch === undefined) return { status: "unknown" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), withinMs);
  try {
    // One line of replay is the least a watch sends; only its program is read.
    for await (const frame of watch({ ...terminal, replayLines: 1 }, controller.signal)) {
      return {
        status: "read",
        program: frame.state === "running" ? frame.runningProgram : undefined,
      };
    }
    return { status: "unknown" };
  } catch {
    return { status: "unknown" };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
