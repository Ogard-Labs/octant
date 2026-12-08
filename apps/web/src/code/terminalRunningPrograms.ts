import { createContext, useSyncExternalStore } from "react";

/**
 * The program running in place of each open terminal's shell, by the
 * workspace tab that shows it. A terminal pane learns it from its host and
 * publishes it here, so the tab strip that names the tab, drawn far from the
 * pane, can name the program too, and a close from that strip can ask first.
 * Nothing here is saved: a reload learns it again from the host.
 */
let programs: ReadonlyMap<string, string> = new Map();
/**
 * A split tab runs several shells; each says what runs in it, and the tab
 * names the one that spoke last, so a close of the tab asks about it.
 */
const programsByShell = new Map<string, Map<string, string>>();
const programListeners = new Set<() => void>();

export function publishRunningProgram(
  tabId: string,
  program: string | undefined,
  shellId: string = tabId,
): void {
  const shells = programsByShell.get(tabId) ?? new Map<string, string>();
  if (shells.get(shellId) === program) return;
  // Deleted first, so the shell that spoke last is last in order.
  shells.delete(shellId);
  if (program !== undefined) shells.set(shellId, program);
  if (shells.size === 0) programsByShell.delete(tabId);
  else programsByShell.set(tabId, shells);
  const named = [...shells.values()].at(-1);
  if (programs.get(tabId) === named) return;
  const next = new Map(programs);
  if (named === undefined) next.delete(tabId);
  else next.set(tabId, named);
  programs = next;
  for (const listener of [...programListeners]) listener();
}

/** Forgets every program a closed tab's shells named. */
export function forgetRunningPrograms(tabId: string): void {
  programsByShell.delete(tabId);
  if (!programs.has(tabId)) return;
  const next = new Map(programs);
  next.delete(tabId);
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

/**
 * Whether a close from a tab strip may stop the terminal its tab shows. It
 * asks only while a program runs there and the person kept the question on;
 * a terminal at its prompt closes as before. `shellIds` names the shells the
 * close stops where it stops only some of the tab's: closing the thread's own
 * Terminal stops its splits and leaves the thread's shell running, so a
 * program there is not asked about.
 */
export async function confirmBusyTerminalClose(
  tabId: string,
  shellIds?: ReadonlyArray<string>,
): Promise<boolean> {
  const program =
    shellIds === undefined
      ? programs.get(tabId)
      : [...(programsByShell.get(tabId) ?? new Map<string, string>())]
          .filter(([shellId]) => shellIds.includes(shellId))
          .at(-1)?.[1];
  if (program === undefined) return true;
  if (!questionAsked) {
    questionAsked = true;
    for (const listener of [...askedListeners]) listener();
  }
  const { askBeforeClosing } = await import("./busyTerminalPrompt");
  return askBeforeClosing(program);
}
