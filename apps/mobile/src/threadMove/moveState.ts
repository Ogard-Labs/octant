import type { MobilePersonalMoveAnswer } from "@octant/client-runtime/thread-move-request-client";
import { MAX_CODE_OPERATION_TEXT_BYTES } from "@octant/contracts";
import { moveReviewDestination, type MoveComputer } from "@octant/domain/thread-move-prompt";
import type {
  PersonalMoveCommand,
  PersonalMoveResult,
} from "@octant/contracts/thread-move-requests";

export type MovePreview = Extract<PersonalMoveResult, { status: "preview" }>;
type MoveHistory = Extract<PersonalMoveResult, { status: "available" }>["history"];

/** What the phone knows of one thread's move. The computer keeps the move itself. */
export interface MoveState {
  readonly result?: PersonalMoveResult;
  readonly computers?: ReadonlyArray<MoveComputer>;
  readonly continueAt?: string;
  /** Why the last command brought nothing new. */
  readonly failure?: "update-host" | "not-allowed" | "unreachable";
  /** A lost reply to a command that changes the move; only an inspection settles it. */
  readonly uncertain: boolean;
  readonly continuation?: "accepted" | "unconfirmed";
  readonly history?: MoveHistory;
  readonly note?: string;
}

export const NO_MOVE_YET: MoveState = { uncertain: false };

const changesMove = (kind: PersonalMoveCommand["kind"]) =>
  kind === "confirm" || kind === "retry" || kind === "cancel";

/** The state after the computer's answer, or its silence, to one command. */
export function settleMove(
  previous: MoveState,
  kind: PersonalMoveCommand["kind"],
  answer: MobilePersonalMoveAnswer,
): MoveState {
  const { failure: _failure, ...kept } = previous;
  if (answer.kind === "result") {
    const { result } = answer;
    const { history = previous.history, note = previous.note } =
      result.status === "available" || result.status === "pending" || result.status === "complete"
        ? result
        : {};
    const computers = result.status === "available" ? result.computers : previous.computers;
    const reviewing = moveReviewDestination(result);
    return {
      result,
      uncertain: false,
      ...(computers === undefined ? {} : { computers }),
      ...(reviewing && previous.continueAt === reviewing ? { continueAt: reviewing } : {}),
      ...(history === undefined ? {} : { history }),
      ...(note === undefined ? {} : { note }),
      ...(previous.continuation === undefined || kind === "preview"
        ? {}
        : { continuation: previous.continuation }),
    };
  }
  if (answer.kind !== "unconfirmed") return { ...kept, failure: answer.kind };
  return changesMove(kind) ? { ...kept, uncertain: true } : { ...kept, failure: "unreachable" };
}

/** Whether the thread takes no message while its move stands like this. */
export function moveHoldsThread(state: MoveState): boolean {
  const status = state.result?.status;
  return state.uncertain || status === "pending" || status === "complete";
}

/** Whether the computer can still change its answer without the person doing anything. */
export const moveUnsettled = (state: MoveState): boolean =>
  state.uncertain || state.result?.status === "pending";

/** The one message sent with a move, held to what its mode takes. */
export function movedMessageFits(
  preview: Pick<MovePreview, "code" | "work">,
  text: string,
): boolean {
  if (preview.code)
    return new TextEncoder().encode(text).byteLength <= MAX_CODE_OPERATION_TEXT_BYTES;
  return text.length <= (preview.work ? 200_000 : 1_000_000);
}
