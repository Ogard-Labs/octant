import { createContext, useSyncExternalStore } from "react";

/**
 * The program running in place of each open terminal's shell, by the
 * workspace tab that shows it. A terminal pane learns it from its host and
 * publishes it here, so the tab strip that names the tab, drawn far from the
 * pane, can name the program too, and a close from that strip can ask first.
 * Nothing here is saved: a reload learns it again from the host.
 */
let programs: ReadonlyMap<string, string> = new Map();
const programListeners = new Set<() => void>();

/**
 * Names the program a tab's shells last said runs, or none. Terminals report
 * per shell through `terminalShellPrograms`, which loads with the terminal;
 * the tab strips here only read.
 */
export function nameTabProgram(tabId: string, program: string | undefined): void {
  if (programs.get(tabId) === program) return;
  const next = new Map(programs);
  if (program === undefined) next.delete(tabId);
  else next.set(tabId, program);
  programs = next;
  for (const listener of [...programListeners]) listener();
}

/**
 * Inside the side and bottom panels, the key a Terminal tab's program is
 * published and read under, by its tab id: the panels' own Terminal is one
 * tab id for every thread, so the key names the panel's thread as well.
 * Absent outside the panels, where a terminal tab is a workspace tab of its
 * own and its id is the key.
 */
export const DockTerminalProgramKeyContext = createContext<((tabId: string) => string) | undefined>(
  undefined,
);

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

/**
 * Whether a tab strip's close has asked about a busy terminal yet in this
 * window. The question and its state load only then, so a window that never
 * closes a busy terminal from a tab strip does not carry them.
 */
let questionAsked = false;
const askedListeners = new Set<() => void>();

function subscribeAsked(listener: () => void): () => void {
  askedListeners.add(listener);
  return () => askedListeners.delete(listener);
}

export function useBusyTerminalQuestionAsked(): boolean {
  return useSyncExternalStore(
    subscribeAsked,
    () => questionAsked,
    () => questionAsked,
  );
}

/** Notes that a close has asked, so the question's dialog mounts. */
export function noteBusyTerminalQuestion(): void {
  if (questionAsked) return;
  questionAsked = true;
  for (const listener of [...askedListeners]) listener();
}

/**
 * What closing a terminal runs: its question and its stops. It loads with the
 * first close that may stop a shell, or with the terminal, not with the window.
 */
export function loadTerminalCloses() {
  return import("./terminalTabShells");
}
