/**
 * Orchestrator is the mode switch's third choice: Code again, with the thread
 * list narrowed to coordinators and the workers they direct, and New thread
 * starting a coordinator. It is a view this window keeps, never a server mode:
 * every thread it lists is a Code thread with Code's authority, and the host
 * is told nothing about it. The caller passes the window's session storage:
 * local storage is shared, so one window choosing a mode ended the view another
 * window would reload into (review, 2026-12-10). Coordinators could be started only from a Code
 * Project's own menu, which few people found (maintainer request, 2026-12-10).
 */
const ORCHESTRATOR_VIEW_KEY = "octant.shell.orchestrator-view.v1";

export const ORCHESTRATOR_LABEL = "Orchestrator";
export const ORCHESTRATOR_DESCRIPTION = "Coordinators and the workers they direct";

/** Whether this window was left on Orchestrator, so a reload returns there. */
export function readOrchestratorView(storage: Pick<Storage, "getItem"> | undefined): boolean {
  try {
    return storage?.getItem(ORCHESTRATOR_VIEW_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeOrchestratorView(
  on: boolean,
  storage: Pick<Storage, "setItem" | "removeItem"> | undefined,
): void {
  try {
    if (on) storage?.setItem(ORCHESTRATOR_VIEW_KEY, "1");
    else storage?.removeItem(ORCHESTRATOR_VIEW_KEY);
  } catch {
    // A window without storage simply reloads on Code.
  }
}
