import { useSyncExternalStore } from "react";
import { terminalPreferenceSnapshot } from "./terminalPreferences";

/**
 * The program running in place of each open terminal's shell, by the
 * workspace tab that shows it. A terminal pane learns it from its host and
 * publishes it here, so the tab strip that names the tab, drawn far from the
 * pane, can name the program too, and a close from that strip can ask first.
 * Nothing here is saved: a reload learns it again from the host.
 */
let programs: ReadonlyMap<string, string> = new Map();
const programListeners = new Set<() => void>();

export function publishRunningProgram(tabId: string, program: string | undefined): void {
  if (programs.get(tabId) === program) return;
  const next = new Map(programs);
  if (program === undefined) next.delete(tabId);
  else next.set(tabId, program);
  programs = next;
  for (const listener of [...programListeners]) listener();
}

export function runningProgramOf(tabId: string): string | undefined {
  return programs.get(tabId);
}

function subscribePrograms(listener: () => void): () => void {
  programListeners.add(listener);
  return () => programListeners.delete(listener);
}

export function useRunningPrograms(): ReadonlyMap<string, string> {
  return useSyncExternalStore(
    subscribePrograms,
    () => programs,
    () => programs,
  );
}

/** A terminal tab's label: the running program while one runs, else its own. */
export function terminalTabLabel(label: string, program: string | undefined): string {
  return program ?? label;
}

/** What a busy terminal tab's mark says to a screen reader. */
export function runningProgramMarkLabel(program: string): string {
  return `${program} is running`;
}

export type BusyTerminalAction = "stop" | "close" | "restart";

export interface BusyTerminalPrompt {
  readonly program: string;
  readonly action: BusyTerminalAction;
  readonly answer: (proceed: boolean) => void;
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
 * Whether a close from a tab strip may stop the terminal its tab shows. It
 * asks only while a program runs there and the person kept the question on;
 * a terminal at its prompt closes as before. A second close while one asks
 * waits for no answer of its own and is refused, so one answer never stands
 * for two closes.
 */
export function confirmBusyTerminalClose(tabId: string): Promise<boolean> {
  const program = programs.get(tabId);
  if (program === undefined || !terminalPreferenceSnapshot().confirmStopWhileBusy) {
    return Promise.resolve(true);
  }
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
