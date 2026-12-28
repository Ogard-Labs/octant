import { nameTabProgram, noteBusyTerminalQuestion } from "./terminalRunningPrograms";

/**
 * What each shell of a terminal tab says runs in it, and the question a close
 * asks before it stops one. A split tab runs several shells; each says what
 * runs in it, and the tab names the one that spoke last. This loads with the
 * terminal and with the first close that stops a shell, not with the window:
 * the tab strips read only the name each tab shows (`terminalRunningPrograms`).
 */
const programsByShell = new Map<string, Map<string, string>>();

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
  nameTabProgram(tabId, [...shells.values()].at(-1));
}

/** Forgets every program a closed tab's shells named. */
export function forgetRunningPrograms(tabId: string): void {
  programsByShell.delete(tabId);
  nameTabProgram(tabId, undefined);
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
  const shells = [...(programsByShell.get(tabId) ?? new Map<string, string>())];
  const program = (
    shellIds === undefined ? shells : shells.filter(([shellId]) => shellIds.includes(shellId))
  ).at(-1)?.[1];
  if (program === undefined) return true;
  noteBusyTerminalQuestion();
  const { askBeforeClosing } = await import("./busyTerminalPrompt");
  return askBeforeClosing(program);
}
