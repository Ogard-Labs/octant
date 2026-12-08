import type { CodeClient } from "@octant/client-runtime/code-client";
import {
  decodeCodeTerminalId,
  type CodeCheckoutId,
  type CodeTerminalId,
  type CodeThreadId,
} from "@octant/contracts/code";
import { decodeCodeOperationId } from "@octant/contracts/code-operations";
import { readTerminalSplits, shellsOf, writeTerminalSplits } from "./terminalSplits";

/** A shell a Terminal tab started. */
export interface StartedShell {
  readonly terminalId: CodeTerminalId;
  /** The start as sent; stopping the shell waits for its answer. */
  readonly started: Promise<unknown>;
}

export type TabShellsStop =
  | { readonly status: "stopped" }
  /** A later close can get past the refusal: Plan's, or this computer out of reach. */
  | { readonly status: "refused-for-now"; readonly reason: string }
  /** No close from this window can stop the shell, which may still run. */
  | { readonly status: "out-of-reach"; readonly reason: string };

/**
 * The host's answers a stop is matched on. A failure carries only a category
 * and a message, and `unavailable` covers both a shell the host no longer has
 * and a checkout it could not resolve, without trying to end anything; only
 * the first means nothing is left to stop, so the exact text is what tells
 * them apart.
 */
const SHELL_ABSENT = "Terminal is unavailable.";
/** The shell is held for another window, or for a checkout the thread left. */
const SHELL_HELD_ELSEWHERE = "Terminal belongs to another code thread.";

/**
 * The shells each Terminal tab started in this window, by the tab's own shell
 * id. A tab can run more than its own: after the thread moves to another
 * checkout the tab cannot reach the shell it had, and follows a new one, and
 * each split of the tab runs a shell of its own.
 */
const shellsByTab = new Map<string, ReadonlyArray<StartedShell>>();

/** The shells a Terminal tab's splits run beside the tab's own. */
export function splitShellIds(tabId: string, tabTerminalId: string): ReadonlyArray<string> {
  return shellsOf(readTerminalSplits(tabId, tabTerminalId)).filter(
    (shellId) => shellId !== tabTerminalId,
  );
}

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

type ShellStop =
  | { readonly status: "stopped" }
  | { readonly status: "refused-for-now" | "out-of-reach"; readonly reason: string };

/**
 * Stops one shell, once its start has been answered: the host keeps no order
 * between two operations on one shell, so a stop sent while the start was
 * still on its way found nothing to stop, and the start then ran a shell no
 * tab held. The stop names the thread's checkout now, the only one the host
 * reaches a stop on; a shell started under a checkout the thread has left is
 * held there and is out of reach.
 */
async function stopShell(
  client: Pick<CodeClient, "executeOperation">,
  threadId: CodeThreadId,
  checkoutId: CodeCheckoutId,
  shell: StartedShell,
): Promise<ShellStop> {
  // A start that was refused left nothing to stop.
  if (failedAnswer(await shell.started.catch(() => undefined)) !== undefined) {
    return { status: "stopped" };
  }
  let answer: unknown;
  try {
    answer = await client.executeOperation({
      kind: "stop-terminal",
      operationId: decodeCodeOperationId(crypto.randomUUID()),
      terminalId: shell.terminalId,
      threadId,
      checkoutId,
    });
  } catch {
    return { status: "refused-for-now", reason: "Octant could not reach this computer" };
  }
  const failure = failedAnswer(answer);
  if (failure === undefined) return { status: "stopped" };
  if (failure.category === "unavailable" && failure.message === SHELL_ABSENT) {
    return { status: "stopped" };
  }
  // Plan refuses every shell operation; a close after Plan gets past it.
  if (failure.category === "unauthorized" && failure.message !== SHELL_HELD_ELSEWHERE) {
    return { status: "refused-for-now", reason: failure.message };
  }
  return { status: "out-of-reach", reason: failure.message };
}

/**
 * Ends every shell a Terminal tab ran. A shell that stopped, or that the host
 * no longer has, is forgotten; any other is kept for a later close. The tab
 * comes back when a later close can get past a refusal; when none can, the
 * shell may run on and the close says so.
 */
export async function stopTabShells(input: {
  readonly client: Pick<CodeClient, "executeOperation">;
  readonly tabTerminalId: CodeTerminalId;
  readonly threadId: CodeThreadId;
  /** The thread's checkout now. */
  readonly checkoutId: CodeCheckoutId;
  /**
   * Leaves the tab's own shell to the caller, which stops it on its own
   * terms, and ends only the shells the tab's splits started.
   */
  readonly onlySplits?: boolean;
  /**
   * The workspace tab, whose saved splits name shells this window did not
   * start in this sitting: a split restored after a reload only reattaches.
   */
  readonly tabId?: string;
}): Promise<TabShellsStop> {
  const key = String(input.tabTerminalId);
  const restored =
    input.tabId === undefined
      ? []
      : shellsOf(readTerminalSplits(input.tabId, key)).flatMap((terminalId) =>
          terminalId === key ||
          (shellsByTab.get(key) ?? []).some((shell) => String(shell.terminalId) === terminalId)
            ? []
            : [
                {
                  terminalId: decodeCodeTerminalId(terminalId),
                  started: Promise.resolve(undefined),
                },
              ],
        );
  if (restored.length > 0) shellsByTab.set(key, [...(shellsByTab.get(key) ?? []), ...restored]);
  const noted = shellsByTab.get(key) ?? [];
  // The tab's own shell may have been started before this window opened.
  const shells =
    input.onlySplits === true
      ? noted.filter((shell) => String(shell.terminalId) !== key)
      : noted.some((shell) => String(shell.terminalId) === key)
        ? noted
        : [...noted, { terminalId: input.tabTerminalId, started: Promise.resolve(undefined) }];
  const ended: Array<StartedShell> = [];
  let forNow: string | undefined;
  let outOfReach: string | undefined;
  for (const shell of shells) {
    const stop = await stopShell(input.client, input.threadId, input.checkoutId, shell);
    if (stop.status === "stopped") ended.push(shell);
    else if (stop.status === "refused-for-now") forNow ??= stop.reason;
    else outOfReach ??= stop.reason;
  }
  const left = (shellsByTab.get(key) ?? []).filter((shell) => !ended.includes(shell));
  if (left.length === 0) shellsByTab.delete(key);
  else shellsByTab.set(key, left);
  // A tab whose splits all ended opens again as one shell.
  if (input.tabId !== undefined && forNow === undefined && outOfReach === undefined) {
    writeTerminalSplits(input.tabId, key, { kind: "shell", terminalId: key });
  }
  if (forNow !== undefined) return { status: "refused-for-now", reason: forNow };
  if (outOfReach !== undefined) return { status: "out-of-reach", reason: outOfReach };
  return { status: "stopped" };
}
