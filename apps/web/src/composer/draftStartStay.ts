import { findPickerModel, type ModelPickerSelection, type PickerGroup } from "@octant/domain";
import type { FolderThreadAccess } from "@octant/contracts";
import type { FirstSendReceipt } from "./firstSend";

/** What one start reached, as the create path reports it to a composer that stays. */
export type DraftStartOutcome =
  | { readonly status: "started"; readonly threadId?: string }
  | {
      readonly status: "refused";
      readonly reason: string;
      readonly threadId?: string;
      /** A durable first-send revision is already waiting for explicit recovery. */
      readonly pendingRecovery?: true;
    };

/** Callback passed to a create path when the start composer stays on the draft. */
export interface DraftStartStay {
  readonly queued?: FirstSendReceipt;
  readonly report: (outcome: DraftStartOutcome) => void;
  /** The level chosen for a folder thread when it was sent: the next draft may choose another. */
  readonly folderThreadAccess?: FolderThreadAccess;
}

export interface DraftStartResult {
  /** Absent for a start on the composer's own model when none was chosen. */
  readonly selection: ModelPickerSelection | undefined;
  readonly outcome: DraftStartOutcome;
}

export const DEFAULT_START_REFUSAL_REASON = "The thread could not be started.";

/**
 * The model label shown on a start-and-stay outcome row, matching the picker.
 * Absent a chosen model, names it generically.
 */
export function draftStartModelLabel(
  providerGroups: ReadonlyArray<PickerGroup>,
  selection: ModelPickerSelection | undefined,
): string {
  const found = findPickerModel(providerGroups, selection)?.model.displayName;
  return found ?? (selection === undefined ? "The chosen model" : String(selection.modelId));
}

/**
 * Invokes one create path with a `stay` reporter and normalizes the outcome.
 * A handler that reports explicitly wins; returning `false` or throwing
 * synthesizes a refusal; returning `true` or `undefined` counts as started.
 */
export async function captureDraftStartOutcome(
  invoke: (stay: DraftStartStay) => boolean | void | Promise<boolean | void>,
): Promise<DraftStartOutcome> {
  let reported: DraftStartOutcome | undefined;
  try {
    const created = await invoke({
      report: (outcome) => {
        reported = outcome;
      },
    });
    return (
      reported ??
      (created === false
        ? { status: "refused", reason: DEFAULT_START_REFUSAL_REASON }
        : { status: "started" })
    );
  } catch (error) {
    return (
      reported ?? {
        status: "refused",
        reason:
          error instanceof Error && error.message !== ""
            ? error.message
            : DEFAULT_START_REFUSAL_REASON,
      }
    );
  }
}

/**
 * True when every start in a batch was refused before creating any thread.
 * Only then should the composer restore the submitted draft onto an empty
 * next draft. Recovery already owns a submitted revision even when the
 * host has not confirmed that the requested thread exists.
 */
export function startBatchCreatedNothing(
  results: ReadonlyArray<{ readonly outcome: DraftStartOutcome }>,
): boolean {
  return (
    results.length > 0 &&
    results.every(
      (result) =>
        result.outcome.status === "refused" &&
        result.outcome.threadId === undefined &&
        !result.outcome.pendingRecovery,
    )
  );
}
