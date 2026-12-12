// Kept apart from the delivery services, which import the turn services, so
// those services depend on this seam alone.
import type { HelperQuestionRequest, ThreadDeliveryMark } from "@octant/contracts";
import type { DelegationResultAdmission } from "../hub/delegationResultAdmission";

/**
 * What a turn admission asks before journaling a turn that wakes the parent
 * for its helpers' questions: each named question still waits on the
 * thread's session, asked by the named run.
 */
export interface HelperQuestionAdmission {
  readonly pending: (
    parentThreadId: string,
    requests: ReadonlyArray<HelperQuestionRequest>,
  ) => boolean;
  /**
   * Marks the thread as reading each named helper's words, once per question
   * however often it is told, just before the turn carrying them is
   * journaled. A mark that cannot be recorded refuses the turn, which is
   * offered again.
   */
  readonly markRead: (
    parentThreadId: string,
    requests: ReadonlyArray<HelperQuestionRequest>,
  ) => boolean;
}

export const HELPER_QUESTION_MARK_REFUSAL =
  "Could not record that a helper's question is outside content. Nothing was sent.";

/** Marks the thread for the helpers' questions a turn's mark carries; any other mark needs none. */
export function markHelperQuestionsRead(
  mark: ThreadDeliveryMark | undefined,
  threadId: string,
  admission: HelperQuestionAdmission | undefined,
): boolean {
  if (mark?.kind !== "helper-question") return true;
  return admission?.markRead(threadId, mark.requests) === true;
}

/**
 * A delivery mark only the host may claim, and only while each item it names
 * is still owed to the thread: a remote helper's result, or a helper's
 * waiting question. A window naming one would mint a turn the host never
 * scheduled.
 */
export interface HostOnlyDelivery {
  readonly kind: "delegation-result" | "helper-question";
  readonly ids: ReadonlyArray<string>;
  /** Asked only after the host scope is checked, so a window learns nothing. */
  readonly owed: () => boolean;
  /** What the mark carries, as a refusal names it. */
  readonly noun: string;
}

const markIds = (mark: ThreadDeliveryMark | undefined): ReadonlyArray<string> | undefined =>
  mark?.kind === "delegation-result"
    ? mark.requestIds.map(String)
    : mark?.kind === "helper-question"
      ? mark.requests.map((request) => String(request.requestId))
      : undefined;

export function hostOnlyDelivery(
  mark: ThreadDeliveryMark | undefined,
  threadId: string,
  admissions: {
    readonly delegationResults?: DelegationResultAdmission | undefined;
    readonly helperQuestions?: HelperQuestionAdmission | undefined;
  },
): HostOnlyDelivery | undefined {
  if (mark?.kind === "delegation-result") {
    const ids = mark.requestIds.map(String);
    return {
      kind: mark.kind,
      ids,
      owed: () => admissions.delegationResults?.owed(threadId, ids) === true,
      noun: "remote helper's result",
    };
  }
  if (mark?.kind === "helper-question") {
    return {
      kind: mark.kind,
      ids: mark.requests.map((request) => String(request.requestId)),
      owed: () => admissions.helperQuestions?.pending(threadId, mark.requests) === true,
      noun: "helper's question",
    };
  }
  return undefined;
}

/** Whether a journaled turn's mark already carries every item of this delivery. */
export function markCarries(
  journaled: ThreadDeliveryMark | undefined,
  delivery: HostOnlyDelivery,
): boolean {
  const ids = journaled?.kind === delivery.kind ? markIds(journaled) : undefined;
  return ids !== undefined && delivery.ids.every((id) => ids.includes(id));
}
