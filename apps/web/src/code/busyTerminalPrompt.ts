/**
 * The question before a tab strip's close stops a terminal that is running a
 * program. It loads the first time such a close asks
 * (`confirmBusyTerminalClose`), or with a terminal view, whose own Stop and
 * Restart questions use the same dialog.
 */
export type BusyTerminalAction = "stop" | "close" | "restart";

export interface BusyTerminalPrompt {
  readonly program: string;
  readonly action: BusyTerminalAction;
  readonly answer: (proceed: boolean) => void;
}

/**
 * The person's "ask before stopping a busy terminal" choice, which the
 * terminal preferences keep current. A program is known only once a terminal
 * loaded them, so the choice is always told before it is needed.
 */
let askBeforeStoppingBusy = true;

export function setAskBeforeStoppingBusy(ask: boolean): void {
  askBeforeStoppingBusy = ask;
}

let pending: BusyTerminalPrompt | undefined;
const promptListeners = new Set<() => void>();

export function busyTerminalPromptSnapshot(): BusyTerminalPrompt | undefined {
  return pending;
}

export function subscribeBusyTerminalPrompt(listener: () => void): () => void {
  promptListeners.add(listener);
  return () => promptListeners.delete(listener);
}

function emitPrompt(): void {
  for (const listener of [...promptListeners]) listener();
}

/**
 * Asks before a tab strip's close stops the terminal running `program`,
 * unless the person turned the question off. A second close while one asks
 * waits for no answer of its own and is refused, so one answer never stands
 * for two closes.
 */
export function askBeforeClosing(program: string): Promise<boolean> {
  if (!askBeforeStoppingBusy) return Promise.resolve(true);
  if (pending !== undefined) return Promise.resolve(false);
  return new Promise((resolve) => {
    const prompt: BusyTerminalPrompt = {
      program,
      action: "close",
      answer: (proceed) => {
        if (pending !== prompt) return;
        pending = undefined;
        emitPrompt();
        resolve(proceed);
      },
    };
    pending = prompt;
    emitPrompt();
  });
}
