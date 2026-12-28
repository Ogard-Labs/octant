import { THREAD_RESPONSE_MESSAGES } from "@octant/contracts/thread-responses";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import {
  decodeCodeTerminalId,
  type CodeCheckoutId,
  type CodeTerminalId,
} from "@octant/contracts/checkout-threads";
import { decodeCodeOperationId } from "@octant/contracts/code-operations";
import { stopWorkDockShell, type WorkDockShellPlace } from "../dockModules/workDockShells";
import {
  confirmBusyTerminalClose,
  forgetRunningPrograms,
  publishRunningProgram,
} from "./terminalShellPrograms";
import { readTerminalProgramNow } from "./terminalProgramNow";

export { confirmBusyTerminalClose } from "./terminalShellPrograms";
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
const SHELL_HELD_ELSEWHERE = THREAD_RESPONSE_MESSAGES.terminalElsewhere;

/**
 * The shells each Terminal tab started in this window, by the tab's own shell
 * id. A tab can run more than its own: after the thread moves to another
 * checkout the tab cannot reach the shell it had, and follows a new one, and
 * each split of the tab runs a shell of its own.
 */
const shellsByTab = new Map<string, ReadonlyArray<StartedShell>>();

/**
 * The shells a Terminal tab runs beside the one its identity names: its
 * splits', and one it started in that shell's place when the host gave the
 * identity to another thread. A close stops them all, so it asks about all.
 */
export function tabShellIds(tabId: string, tabTerminalId: string): ReadonlyArray<string> {
  const started = (shellsByTab.get(tabTerminalId) ?? []).map((shell) => String(shell.terminalId));
  return [...new Set([...shellsOf(readTerminalSplits(tabId, tabTerminalId)), ...started])].filter(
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
  client: Pick<CheckoutThreadClient, "executeOperation">,
  threadId: ThreadId,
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
  readonly client: Pick<CheckoutThreadClient, "executeOperation">;
  readonly tabTerminalId: CodeTerminalId;
  readonly threadId: ThreadId;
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

/**
 * Closes a workspace Terminal tab's shells and says whether the tab may go,
 * asking first while a program runs in a shell the close stops.
 *
 * A tab that carries an identity of its own is the only thing that knows its
 * shell: the identity was minted for that view and is recorded nowhere else,
 * so closing the tab would leave the shell running with nothing able to
 * reach, watch, or stop it for the rest of the session. The stop therefore
 * has to be confirmed before the tab goes, not after: a transient failure, a
 * refused operation, or a checkout that will not resolve all mean the tab is
 * what has to stay. A tab with no identity of its own only views the thread's
 * own shell, which the thread's own Terminal still reaches, so that shell
 * runs on, unasked about. Without the thread's checkout no shell can be
 * stopped, so the tab stays and nothing is asked.
 */
export async function closeTerminalTab(input: {
  readonly client: Pick<CheckoutThreadClient, "executeOperation" | "watchTerminal">;
  readonly tab: {
    readonly id: string;
    readonly threadId: ThreadId;
    readonly terminalId?: CodeTerminalId | undefined;
  };
  /** The thread's checkout when the close goes ahead. */
  readonly checkoutId: () => CodeCheckoutId | undefined;
}): Promise<boolean> {
  const { tab } = input;
  const tabId = String(tab.id);
  const tabTerminalId = tab.terminalId ?? decodeCodeTerminalId(String(tab.threadId));
  const stopping = [
    ...(tab.terminalId === undefined ? [] : [String(tab.terminalId)]),
    ...tabShellIds(tabId, String(tabTerminalId)),
  ];
  if (stopping.length === 0) {
    forgetRunningPrograms(tabId);
    return true;
  }
  const checkoutId = input.checkoutId();
  if (checkoutId === undefined) return false;
  // Asked about as each shell runs now: a tab behind another stopped hearing
  // from its shells, and the name it holds may be long out of date.
  await Promise.all(
    stopping.map(async (shellId) => {
      const now = await readTerminalProgramNow(input.client, {
        threadId: tab.threadId,
        checkoutId,
        terminalId: decodeCodeTerminalId(shellId),
      });
      if (now.status === "read") publishRunningProgram(tabId, now.program, shellId);
    }),
  );
  if (!(await confirmBusyTerminalClose(tabId, stopping))) return false;
  if (tab.terminalId !== undefined) {
    const stopped = await input.client
      .executeOperation({
        kind: "stop-terminal",
        operationId: decodeCodeOperationId(crypto.randomUUID()),
        terminalId: tab.terminalId,
        threadId: tab.threadId,
        checkoutId,
      })
      .catch(() => undefined);
    // A shell the host no longer owns has already stopped (the person pressed
    // Stop inside it, or it exited), and one another thread holds was never
    // this tab's to strand, so the close goes on to the shells the tab did
    // start. Every other answer keeps the tab, the only thing that can retry.
    const cleaned =
      stopped?.kind === "terminal-state" ||
      (stopped?.kind === "operation-failed" &&
        (stopped.failure.category === "unavailable" ||
          (stopped.failure.category === "unauthorized" &&
            stopped.failure.message === SHELL_HELD_ELSEWHERE)));
    if (!cleaned) return false;
  }
  // Each split ran a shell of its own, which only this tab reached; a shell
  // no close can stop now may run on, as a refused one keeps the tab for the
  // next close.
  const splits = await stopTabShells({
    client: input.client,
    tabTerminalId,
    tabId,
    threadId: tab.threadId,
    checkoutId,
    onlySplits: true,
  });
  if (splits.status === "refused-for-now") return false;
  // The tab that named its programs is going, with them.
  forgetRunningPrograms(tabId);
  return true;
}

/**
 * What closing a panel Terminal tab ends besides the tab. A Terminal the +
 * added runs a shell of its own that only its tab knows, so closing the tab
 * ends the shell, or it runs on with nothing able to reach it. A Work
 * window's Terminal is its Project's own shell, which only the tab reaches.
 * The thread's own Terminal in Code is the thread's shell, which moves
 * between the panels and keeps running when its tab closes: it ends nothing.
 */
export type DockTerminalEnds =
  | ({ readonly kind: "added" } & Parameters<typeof stopTabShells>[0])
  | {
      readonly kind: "work";
      readonly client: ProjectTerminalClient;
      readonly place: WorkDockShellPlace;
    };

export type DockTerminalClosed =
  | { readonly status: "stopped" }
  /** Plan's refusal, or this computer out of reach: a later close gets past it. */
  | { readonly status: "reopened"; readonly notice: string }
  /** No close from this window can stop the shell, which may still run. */
  | { readonly status: "may-run-on"; readonly notice: string };

/**
 * Ends what a closed panel Terminal tab ran, and forgets what it named. A
 * notice is the reason alone: its title says that the shell was not stopped.
 */
export async function closeDockTerminal(input: {
  readonly programKey: string;
  readonly ends: DockTerminalEnds | undefined;
}): Promise<DockTerminalClosed> {
  forgetRunningPrograms(input.programKey);
  const ends = input.ends;
  if (ends === undefined) return { status: "stopped" };
  if (ends.kind === "work") {
    stopWorkDockShell(ends.client, ends.place);
    return { status: "stopped" };
  }
  const stop = await stopTabShells(ends);
  if (stop.status === "stopped") return stop;
  // The host's exact reply identifies a shell held elsewhere. Only change the displayed notice.
  const reason =
    stop.reason === SHELL_HELD_ELSEWHERE
      ? "Terminal belongs to another thread"
      : stop.reason.replace(/\.$/, "");
  // A tab that came back on a refusal no close can get past could never be
  // closed, so only Plan's, or this computer out of reach, brings it back.
  return stop.status === "out-of-reach"
    ? {
        status: "may-run-on",
        notice: `${reason}, so it may still be running.`,
      }
    : {
        status: "reopened",
        notice: `${reason}, so its tab is open again.`,
      };
}
