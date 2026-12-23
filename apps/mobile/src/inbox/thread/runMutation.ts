import { MobileInboxFailure } from "@octant/client-runtime";
import type { SelectedThreadGuard } from "./selectedThreadGuard";
import type { MutationGate, ThreadUi } from "./threadTypes";

export function failureMessage(cause: unknown, fallback: string): string {
  return cause instanceof MobileInboxFailure ? cause.message : fallback;
}

/** "rejected" is the host's own clear no; "failed" may have reached it. */
export type MutationOutcome = "refused" | "stale" | "done" | "failed" | "rejected";

/**
 * One path for every phone mutation: honour the stale-host gate, show busy,
 * run the network step for this thread, and commit only if the thread is still
 * on screen. `run` does network work only; `onDone` paints.
 */
export async function runMutation<T>(input: {
  readonly guard: SelectedThreadGuard;
  readonly identity: string;
  readonly gate: MutationGate;
  readonly ui: ThreadUi;
  readonly failure: string;
  readonly run: () => Promise<T>;
  readonly onDone: (value: T) => void;
  readonly onFailed?: (message: string) => void;
}): Promise<MutationOutcome> {
  if (!input.gate.allowProductMutations) {
    input.ui.setError(input.gate.message);
    return "refused";
  }
  input.ui.setBusy(true);
  input.ui.setError(undefined);
  const result = await input.guard.guarded(input.identity, input.run);
  // A stale result must not touch busy either: the newly selected thread owns it.
  if (result.status === "stale") return "stale";
  input.ui.setBusy(false);
  if (result.status === "failed") {
    const message = failureMessage(result.cause, input.failure);
    input.ui.setError(message);
    input.onFailed?.(message);
    return result.cause instanceof MobileInboxFailure && result.cause.category === "rejected"
      ? "rejected"
      : "failed";
  }
  input.onDone(result.value);
  return "done";
}

/**
 * Send, then reload what the host now holds. Once the send resolves the host
 * has accepted the turn, so `onSent` runs before the reload and a failed reload
 * yields `undefined` instead of failing the send: retrying would submit the
 * same turn twice. The event stream catches the view up.
 */
export async function sendThenReload<T>(input: {
  readonly send: () => Promise<unknown>;
  readonly onSent: () => void;
  readonly reload: () => Promise<T>;
}): Promise<T | undefined> {
  await input.send();
  input.onSent();
  try {
    return await input.reload();
  } catch {
    return undefined;
  }
}

/**
 * Read-side twin of `runMutation`: it shows loading, never busy, since nothing
 * the person sent is in flight. A quiet reload shows neither, and no error. Any
 * read put on screen takes back what a failed one said, and nothing else: a
 * refused action's words stay, and so do a failed read's when what landed was
 * dropped for a page the reader has left. Nor does a read that fails after a
 * newer one was put on screen say anything.
 * Says how the read ended, so a live loop can back off from a host that does
 * not answer.
 */
export async function runLoad<T>(input: {
  readonly guard: SelectedThreadGuard;
  readonly identity: string;
  readonly quiet: boolean;
  readonly ui: ThreadUi;
  readonly failure: string;
  readonly load: () => Promise<T>;
  readonly onLoaded: (value: T) => "dropped" | void;
  readonly onFailed: () => "superseded" | void;
}): Promise<"loaded" | "failed" | "stale"> {
  if (!input.quiet) {
    input.ui.setLoading?.(true);
    input.ui.setError(undefined);
  }
  const result = await input.guard.guarded(input.identity, input.load);
  if (result.status === "stale") return "stale";
  if (!input.quiet) input.ui.setLoading?.(false);
  if (result.status === "done") {
    if (input.onLoaded(result.value) !== "dropped") input.ui.setLoadError?.(undefined);
    return "loaded";
  }
  if (input.quiet) {
    // A definite refusal takes a view shown from memory off the screen.
    if (result.cause instanceof MobileInboxFailure && result.cause.category === "rejected")
      input.ui.onReadRefused?.(result.cause.message);
    return "failed";
  }
  if (input.onFailed() !== "superseded")
    input.ui.setLoadError?.(failureMessage(result.cause, input.failure));
  return "failed";
}
