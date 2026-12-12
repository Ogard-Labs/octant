// Kept apart from the delivery service, which imports the turn services, so
// those services depend on this seam alone.

/**
 * What a Work or Code turn admission asks around journaling a turn carrying
 * remote helpers' results. `owed` checks that each request is one the thread
 * sent and that its result is still owed; `claim` marks the thread as having
 * read the results, all or none, just before the turn is journaled; and
 * `delivered` settles each once the turn is journaled, in the same
 * synchronous step, so no `wait` can take a result in between and a turn
 * that fails to journal leaves every result owed.
 */
export interface DelegationResultAdmission {
  readonly owed: (parentThreadId: string, requestIds: ReadonlyArray<string>) => boolean;
  readonly claim: (parentThreadId: string, requestIds: ReadonlyArray<string>) => boolean;
  readonly delivered: (parentThreadId: string, requestIds: ReadonlyArray<string>) => void;
}

export const DELEGATION_RESULT_MARK_REFUSAL =
  "Could not record that a remote helper's result is outside content, or the result was already taken. Nothing was sent.";
