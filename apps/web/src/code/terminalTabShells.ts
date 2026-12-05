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
  const ended: Array<StartedShell> = [];
  let reason: string | undefined;
  for (const shell of shells) {
    const refusal = await stopShell(input.client, input.threadId, shell);
    if (refusal === undefined) ended.push(shell);
    else reason ??= refusal;
  }
  forget(key, ended);
  return reason === undefined ? { status: "stopped" } : { status: "refused", reason };
}

/**
 * Ends the shell a Terminal pane leaves behind when the thread moves to
 * another checkout. The host holds a shell for the checkout it started in, so
 * from the new one the pane cannot reach it and follows a new shell, and the
 * first ran on with nothing able to reach it. Only a shell this window started
 * under another checkout is ended: under the same checkout the shell is
 * another window's, and one this window did not start (before a reload, say)
 * is not known to be left behind, so both run on.
 */
export async function stopShellLeftBehind(input: {
  readonly client: Pick<CodeClient, "executeOperation">;
  readonly tabTerminalId: CodeTerminalId;
  /** The shell the pane stops following. */
  readonly terminalId: CodeTerminalId;
  readonly threadId: CodeThreadId;
  /** The thread's checkout now. */
  readonly checkoutId: CodeCheckoutId;
}): Promise<void> {
  const key = String(input.tabTerminalId);
  const shell = (shellsByTab.get(key) ?? []).find(
    (noted) => String(noted.terminalId) === String(input.terminalId),
  );
  if (shell === undefined || String(shell.checkoutId) === String(input.checkoutId)) return;
  // A refusal keeps the shell noted, so closing an added tab tries again.
  if ((await stopShell(input.client, input.threadId, shell)) === undefined) forget(key, [shell]);
}

/**
 * Stops one shell, once its start has been answered. Returns why the host
 * refused, or nothing when no shell is left to stop: its start was refused, it
 * stopped, it is gone, or another window holds it.
 */
async function stopShell(
  client: Pick<CodeClient, "executeOperation">,
  threadId: CodeThreadId,
  shell: StartedShell,
): Promise<string | undefined> {
  if (failedAnswer(await shell.started.catch(() => undefined)) !== undefined) return undefined;
  let answer: unknown;
  try {
    answer = await client.executeOperation({
      kind: "stop-terminal",
      operationId: decodeCodeOperationId(crypto.randomUUID()),
      terminalId: shell.terminalId,
      threadId,
      checkoutId: shell.checkoutId,
    });
  } catch {
    return "Octant could not reach this computer";
  }
  const failure = failedAnswer(answer);
  if (
    failure === undefined ||
    failure.category === "unavailable" ||
    failure.message === SHELL_HELD_ELSEWHERE
  ) {
    return undefined;
  }
  return failure.message;
}

/** Drops the shells that ended, and keeps any the tab started meanwhile. */
function forget(key: string, ended: ReadonlyArray<StartedShell>): void {
  const left = (shellsByTab.get(key) ?? []).filter((shell) => !ended.includes(shell));
  if (left.length === 0) shellsByTab.delete(key);
  else shellsByTab.set(key, left);
}
