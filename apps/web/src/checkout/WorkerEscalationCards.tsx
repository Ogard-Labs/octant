import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadId } from "@octant/contracts/thread-id";
import { useContext, useEffect, useMemo, useState } from "react";
import { pendingRequestKey } from "../pendingRequests/pendingRequests";
import {
  usePendingRequestRows,
  type PendingRequestRowsSource,
} from "../pendingRequests/usePendingRequestRows";
import { useMinuteTick } from "../polling/useMinuteTick";
import { ProviderQuestionCard } from "../transcript/ProviderQuestionCard";
import { ThreadConnectionLostContext } from "../transcript/ThreadConnectionNotice";
import type { CheckoutThreadController } from "./useCheckoutThreadController";
import type { CoordinatorWorkerRequestSource } from "./CoordinatorWorkerRequests";

const CODE_MODE = [THREAD_ROUTE.checkout] as const;
const NONE: ReadonlySet<string> = new Set();

/**
 * What a coordinator's worker asked its person, in the worker's own thread
 * (docs/design/coordinator-threads.md#worker-escalation): the question card a
 * turn's own question takes, listed and answered as its Needs you row is. No
 * turn waits on it, so the thread's turn does not carry it and it is read from
 * the window's pending requests. A turn's own question is in that list too;
 * the thread draws those, so this leaves out every one it has seen the turn ask.
 */
export function WorkerEscalationCards(props: {
  /** What the thread's own turn asks, handed in so this loads without the thread's controllers. */
  readonly asked: CheckoutThreadController["providerRequests"] | undefined;
  readonly source: CoordinatorWorkerRequestSource;
  readonly threadId: ThreadId;
}) {
  const connectionLost = useContext(ThreadConnectionLostContext);
  const now = useMinuteTick().getTime();
  const source = useMemo<PendingRequestRowsSource>(
    () => ({ ...props.source, modes: CODE_MODE, now }),
    [props.source, now],
  );
  const { rows, answer } = usePendingRequestRows(source);
  const { asked } = props;
  // An answered question leaves the turn before it leaves the list, so the
  // turn's questions are remembered while this thread is open.
  const [turnsOwn, setTurnsOwn] = useState(NONE);
  useEffect(() => {
    const fresh = (asked ?? []).flatMap((request) =>
      request.kind === "input" ? [String(request.requestId)] : [],
    );
    setTurnsOwn((seen) =>
      fresh.every((id) => seen.has(id)) ? seen : new Set([...seen, ...fresh]),
    );
  }, [asked]);

  return (rows ?? []).map(({ request, unlisted }) => {
    if (
      request.mode !== THREAD_ROUTE.checkout ||
      request.kind !== "question" ||
      String(request.threadId) !== String(props.threadId) ||
      request.questionnaire !== undefined ||
      request.secret === true
    )
      return null;
    const requestId = String(request.answer.requestId);
    if (
      turnsOwn.has(requestId) ||
      asked?.some((own) => own.kind === "input" && String(own.requestId) === requestId) === true
    )
      return null;
    return (
      <ProviderQuestionCard
        disabled={connectionLost || unlisted}
        key={pendingRequestKey(request)}
        onAnswer={async (label) =>
          (await answer(request, { kind: "choice", label })).status === "answered"
        }
        options={request.options}
        prompt={request.text}
      />
    );
  });
}
