import type { WindowAskOutcome } from "./desktopWindowAsk";
import { shouldConfirmQuit, workInFlight, type LocalHostSnapshot } from "./hostLifecycle";

export interface QuitConfirmationCopy {
  readonly title: "Quit Octant?";
  readonly message: string;
  readonly detail: string;
  readonly buttons: readonly ["Cancel", "Quit and stop work"];
  readonly defaultId: 0;
  readonly cancelId: 0;
}

/** The quit confirmation; Cancel stays the default. */
export function buildQuitConfirmation(snapshot: LocalHostSnapshot): QuitConfirmationCopy {
  const sessionsConfirmed = snapshot.activityUnconfirmed !== true && snapshot.activeAgentCount > 0;
  const message = !sessionsConfirmed
    ? "Active Octant work may be interrupted."
    : snapshot.activeAgentCount === 1
      ? "1 provider session is still open."
      : `${String(snapshot.activeAgentCount)} provider sessions are still open.`;
  return {
    title: "Quit Octant?",
    message,
    detail: sessionsConfirmed
      ? "Quitting closes these sessions and stops any running work on this local host."
      : "Fully quitting stops the desktop-owned local host and its running work.",
    buttons: ["Cancel", "Quit and stop work"],
    defaultId: 0,
    cancelId: 0,
  };
}

export async function evaluateQuitRequest(options: {
  readonly refreshActivity: () => Promise<void>;
  readonly snapshot: () => LocalHostSnapshot;
  readonly confirm: (snapshot: LocalHostSnapshot) => Promise<boolean>;
}): Promise<boolean> {
  const work = await workInFlight(options);
  const snapshot = options.snapshot();
  if (!shouldConfirmQuit(snapshot, work)) return true;
  return options.confirm({ ...snapshot, activityUnconfirmed: work.activityUnconfirmed });
}

/**
 * Puts the quit confirmation in a window and returns the button chosen, as
 * the native dialog numbers them. The native dialog is the fallback only when
 * no window could show the question — no window ready to ask, none that
 * acknowledged in time, or one that stopped responding — so a person always
 * gets exactly one question.
 */
export async function askQuitConfirmation(options: {
  readonly copy: QuitConfirmationCopy;
  readonly askWindow: (copy: QuitConfirmationCopy) => Promise<WindowAskOutcome>;
  readonly askNative: (copy: QuitConfirmationCopy) => Promise<number>;
  /**
   * False while an update restart or the system is quitting: a window-less
   * native box would block that exit, so the question ends as Cancel instead.
   */
  readonly nativeAllowed: () => boolean;
}): Promise<number> {
  const outcome = await options
    .askWindow(options.copy)
    .catch((): WindowAskOutcome => ({ status: "unavailable" }));
  if (outcome.status === "answered") return outcome.index;
  // A window lost after it showed the question took the quit's holds with it,
  // so a native Quit would be thrown away: it is a Cancel.
  if (outcome.status === "lost" || !options.nativeAllowed()) return options.copy.cancelId;
  return options.askNative(options.copy);
}
