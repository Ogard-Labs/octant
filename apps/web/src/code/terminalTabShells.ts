import type { CodeClient } from "@octant/client-runtime/code-client";
import type { CodeCheckoutId, CodeTerminalId, CodeThreadId } from "@octant/contracts/code";
import { decodeCodeOperationId } from "@octant/contracts/code-operations";

/** A shell a Terminal tab started, and the checkout it runs under. */
export interface StartedShell {
  readonly terminalId: CodeTerminalId;
  readonly checkoutId: CodeCheckoutId;
  /** The start as sent; stopping the shell waits for its answer. */
  readonly started: Promise<unknown>;
}

export type TabShellsStop =
  | { readonly status: "stopped" }
  | { readonly status: "refused"; readonly reason: string };

/**
 * The host's answer when the shell is held by another window or checkout.
 * This tab cannot reach that shell, so a stop it sends cannot end it either.
 */
const SHELL_HELD_ELSEWHERE = "Terminal belongs to another code thread.";

/**
 * The shells each Terminal tab started in this window, by the tab's own shell
 * id. A tab can run more than its own: when the thread moves to another
 * checkout, the shell it had is not reachable there, so the tab starts
 * another. Closing the tab ends each one, under the checkout it started in.
 * Sent under the thread's new checkout, the stop was refused as another
 * thread's, and the shell ran on.
 */
const shellsByTab = new Map<string, ReadonlyArray<StartedShell>>();

export function noteShellStarted(tabTerminalId: CodeTerminalId, shell: StartedShell): void {
  const key = String(tabTerminalId);
  const others = (shellsByTab.get(key) ?? []).filter(
    (known) => String(known.terminalId) !== String(shell.terminalId),
  );
  shellsByTab.set(key, [...others, shell]);
}

function failedAnswer(
  answer: unknown,
): { readonly category: string; readonly message: string } | undefined {
  if (typeof answer !== "object" || answer === null) return undefined;
  if (!("kind" in answer) || answer.kind !== "operation-failed") return undefined;
  if (!("failure" in answer) || typeof answer.failure !== "object" || answer.failure === null) {
    return { category: "failed", message: "This computer refused it" };
  }
  const failure = answer.failure;
  return {
    category:
      "category" in failure && typeof failure.category === "string" ? failure.category : "failed",
    message:
      "message" in failure && typeof failure.message === "string"
        ? failure.message
        : "This computer refused it",
  };
}

/**
 * Ends every shell a Terminal tab ran. Each stop waits for that shell's start
 * to be answered: the host keeps no order between two operations on one
 * shell, so a stop sent while the start was still on its way found nothing to
 * stop, and the start then ran a shell no tab held. A shell that is gone, or
 * that another window holds, is nothing this tab can stop. Any other refusal
 * (Plan refuses every shell operation) leaves the shell running, so it is
 * reported, and the shell stays noted for the next close.
 */
export async function stopTabShells(input: {
  readonly client: Pick<CodeClient, "executeOperation">;
  readonly tabTerminalId: CodeTerminalId;
  readonly threadId: CodeThreadId;
  /** The thread's checkout now, for a tab shell this window did not start. */
  readonly checkoutId: CodeCheckoutId;
}): Promise<TabShellsStop> {
  const key = String(input.tabTerminalId);
  const noted = shellsByTab.get(key) ?? [];
  // The tab's own shell may have been started before this window opened.
  const shells = noted.some((shell) => String(shell.terminalId) === key)
    ? noted
    : [
        ...noted,
        {
          terminalId: input.tabTerminalId,
          checkoutId: input.checkoutId,
          started: Promise.resolve(undefined),
        },
      ];
  const running: Array<StartedShell> = [];
  let reason: string | undefined;
  for (const shell of shells) {
    // A start that was refused left nothing to stop.
    if (failedAnswer(await shell.started.catch(() => undefined)) !== undefined) continue;
    let answer: unknown;
    try {
      answer = await input.client.executeOperation({
        kind: "stop-terminal",
        operationId: decodeCodeOperationId(crypto.randomUUID()),
        terminalId: shell.terminalId,
        threadId: input.threadId,
        checkoutId: shell.checkoutId,
      });
    } catch {
      running.push(shell);
      reason ??= "Octant could not reach this computer";
      continue;
    }
    const failure = failedAnswer(answer);
    if (
      failure === undefined ||
      failure.category === "unavailable" ||
      failure.message === SHELL_HELD_ELSEWHERE
    ) {
      continue;
    }
    running.push(shell);
    reason ??= failure.message;
  }
  if (running.length === 0) shellsByTab.delete(key);
  else shellsByTab.set(key, running);
  return reason === undefined ? { status: "stopped" } : { status: "refused", reason };
}
