import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { onFirstPress, preventPermissionEnter } from "../ui/base/AskAnswer";
import { OctantButton } from "../ui/base/OctantButton";
import {
  answeredOnlyInThread,
  approvedOnlyInThread,
  isFindOnlyPendingRequest,
  pendingRequestChoices,
  type PendingRequestResponse,
} from "./pendingRequests";

/** One answer at a slot row's end: the way out is quiet, the answer that proceeds is the accent. */
export interface SlotAnswer {
  readonly words: string;
  readonly tone: "way-out" | "proceed";
  readonly select: () => void;
}

/** What a request that left the host's list says when this row did not answer it. */
export const NO_LONGER_WAITING = "No longer waiting";

/**
 * The longest choice a slot offers as a button. A choice is offered at the
 * row's end only when the whole label shows: a cut label would be a choice
 * the person could not read before making it.
 */
export const SLOT_CHOICE_LENGTH = 12;

/**
 * What a request in a slot offers. Only a tool call's approval and a plain
 * question of at most two short choices are answered from the row; anything
 * a slot cannot hold whole (a decision with its recommendation and second
 * opinion, a set of questions, a request only its thread or the Agents tab
 * answers, more choices than fit) offers one Answer… that opens the thread.
 */
export function requestSlotAnswers(
  request: ThreadPendingRequest,
  state: { readonly deferred: boolean; readonly questionnaire: boolean },
  act: {
    readonly answer: (response: PendingRequestResponse) => void;
    readonly openThread: () => void;
  },
): ReadonlyArray<SlotAnswer> {
  const choices = pendingRequestChoices(request);
  const inThread =
    state.deferred ||
    state.questionnaire ||
    answeredOnlyInThread(request) ||
    isFindOnlyPendingRequest(request) ||
    approvedOnlyInThread(request) ||
    request.kind === "decision";
  if (!inThread && request.kind === "approval") {
    return [
      { words: "Deny", tone: "way-out", select: () => act.answer({ kind: "deny" }) },
      { words: "Allow once", tone: "proceed", select: () => act.answer({ kind: "approve" }) },
    ];
  }
  if (
    !inThread &&
    request.kind === "question" &&
    choices.length > 0 &&
    choices.length <= 2 &&
    choices.every((choice) => choice.label.length <= SLOT_CHOICE_LENGTH)
  ) {
    return choices.map((choice) => ({
      words: choice.label,
      tone: "way-out",
      select: () => act.answer({ kind: "choice", label: choice.label }),
    }));
  }
  return [{ words: "Answer…", tone: "way-out", select: act.openThread }];
}

/**
 * A waiting request or ask as one row of Home: its mark, the
 * thread over what is asked, in up to two lines, and its answers at the row's
 * end. The words take all the room the answers leave. A refusal or how the
 * request left takes their place and keeps their height, so nothing below
 * moves. Answers are full 28px buttons at least 72px wide. Words the row still
 * has to cut get no answer here: what was cut off may be the part that decides
 * it, so the row offers Answer… and the thread says the whole of it.
 */
export function PendingRequestSlot(props: {
  readonly label: string;
  readonly kind: string;
  readonly mark: ReactNode;
  readonly title: string;
  readonly onOpenThread: () => void;
  readonly line: string;
  /** The line says a refusal or an outcome rather than what is asked. */
  readonly lineIsStatus: boolean;
  /** Empty once the request settled. */
  readonly answers: ReadonlyArray<SlotAnswer>;
  readonly busy: boolean;
}) {
  const { line, end, cut, held } = useCutLine(props.line, props.lineIsStatus);
  const answers: ReadonlyArray<SlotAnswer> =
    cut && props.answers.length > 0
      ? [{ words: "Answer…", tone: "way-out", select: props.onOpenThread }]
      : props.answers;
  return (
    <div
      aria-label={props.label}
      className="pending-request"
      data-kind={props.kind}
      data-presentation="slot"
      role="group"
    >
      {props.mark}
      <span className="pending-request__slot-text">
        <OctantButton
          className="oct-row-label pending-request__title window-no-drag"
          onClick={props.onOpenThread}
          title={props.title}
          type="button"
          variant="bare"
        >
          {props.title}
        </OctantButton>
        <span
          className="oct-meta pending-request__slot-line"
          ref={line}
          style={{ minHeight: props.lineIsStatus ? held.height : undefined }}
          title={props.line}
          {...(props.lineIsStatus ? { role: "status" } : {})}
        >
          {props.line}
        </span>
      </span>
      <span
        className="pending-request__slot-answers"
        ref={end}
        style={{ minWidth: cut ? held.width : undefined }}
      >
        {answers.map((answer) => (
          <OctantButton
            disabled={props.busy}
            key={answer.words}
            onClick={onFirstPress(answer.select)}
            onKeyDown={
              answer.tone === "proceed" &&
              (props.kind === "approval" || props.kind === "tool-approval")
                ? preventPermissionEnter
                : undefined
            }
            type="button"
            variant={answer.tone === "proceed" ? "solid" : "secondary"}
          >
            {answer.words}
          </OctantButton>
        ))}
      </span>
    </div>
  );
}

/**
 * Whether the row had to cut the words that say what is asked. A cut row keeps
 * the width its own answers had, so Answer… in their place never gives the
 * words the room that would bring the answers back. A status line leaves the
 * last finding standing and keeps the height the words had.
 */
function useCutLine(words: string, isStatus: boolean) {
  const line = useRef<HTMLSpanElement>(null);
  const end = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  const [held, setHeld] = useState<{ readonly height?: number; readonly width?: number }>({});
  useLayoutEffect(() => {
    const element = line.current;
    if (element === null || isStatus) return;
    let height = element.clientHeight;
    const measure = () => {
      height = element.clientHeight;
      const overflows = element.scrollHeight > element.clientHeight;
      if (overflows) setHeld((last) => ({ width: last.width ?? end.current?.offsetWidth ?? 0 }));
      setCut(overflows);
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      setHeld((last) => ({ ...last, height }));
    };
  }, [words, isStatus]);
  return { line, end, cut, held };
}

/** What this row's own answer did, for the line once it is given. */
export function answeredHereWords(response: PendingRequestResponse): string {
  if (response.kind === "approve") return "Allowed here";
  if (response.kind === "deny") return "Denied here";
  if (response.kind === "custom") return "Answered here";
  return `Answered here: ${response.label}`;
}
