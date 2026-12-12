// Keep the window's existing list preference across reloads. It affects only
// Code rows, never which kind of draft New thread starts.
const COORDINATOR_FILTER_KEY = "octant.shell.orchestrator-view.v1";

export function readCoordinatorFilter(storage: Pick<Storage, "getItem"> | undefined): boolean {
  try {
    return storage?.getItem(COORDINATOR_FILTER_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeCoordinatorFilter(
  on: boolean,
  storage: Pick<Storage, "setItem" | "removeItem"> | undefined,
): void {
  try {
    if (on) storage?.setItem(COORDINATOR_FILTER_KEY, "1");
    else storage?.removeItem(COORDINATOR_FILTER_KEY);
  } catch {
    // A window without storage reopens with the full list.
  }
}

export interface CoordinatorFilter {
  readonly active: boolean;
  readonly onChange: (active: boolean) => void;
}
