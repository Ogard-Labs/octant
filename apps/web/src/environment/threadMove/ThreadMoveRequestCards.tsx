import type { MovedThreadReference } from "@octant/contracts";
import {
  createThreadMoveRequestClient,
  type ThreadMoveRequestClient,
} from "@octant/client-runtime/thread-move-request-client";
import type {
  PendingComputerLinkRequest,
  ThreadMoveRequestCommand,
  ThreadMoveRequestsRead,
} from "@octant/contracts/thread-move-requests";
import { accessLevelName } from "@octant/domain/access-level-names";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { scheduleVisibleInterval } from "../../polling/documentVisibility";
import { AskAnswer, AskWell, OctantApprovalCard } from "../../ui/base/OctantApprovalCard";
import { INLINE_MOVE_EVENT } from "../../shell/environmentCardHost";
import { useThreadMovePrompt } from "./ThreadMovePromptScope";

const InlineMoveCard = lazy(() => import("./InlineMoveCard"));

/**
 * A thread's computer-link card above its composer: the agent's request to
 * link a computer, which links nothing — the person links it in Settings and
 * says which computer it was. Reads and answers through the thread's own host,
 * so a phone shows the same card.
 */
export function ThreadMoveRequestCards(props: {
  readonly serverUrl: string;
  readonly windowCapability?: string;
  readonly thread: MovedThreadReference;
  readonly onReviewMove?: (() => void) | undefined;
  /** For a test; otherwise built from the host's address. */
  readonly client?: ThreadMoveRequestClient;
}) {
  const client = useMemo(
    () =>
      props.client ??
      createThreadMoveRequestClient({
        baseUrl: props.serverUrl,
        fetch: (input, init) => globalThis.fetch(input, init),
        ...(props.windowCapability === undefined
          ? {}
          : { windowCapability: props.windowCapability }),
      }),
    [props.client, props.serverUrl, props.windowCapability],
  );
  const { mode, threadId } = props.thread;
  const prompt = useThreadMovePrompt(threadId);
  const [read, setRead] = useState<ThreadMoveRequestsRead>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++generation.current;
    const answer = await client.read({ mode, threadId });
    if (mine === generation.current && answer !== "unavailable") setRead(answer);
  }, [client, mode, threadId]);
  useEffect(() => {
    setRead(undefined);
    setError(undefined);
    void reload();
    const stop = scheduleVisibleInterval(() => void reload(), 3_000);
    return () => {
      generation.current += 1;
      stop();
    };
  }, [reload]);

  const answer = async (command: ThreadMoveRequestCommand) => {
    setBusy(true);
    setError(undefined);
    const outcome = await client.answer(command);
    setBusy(false);
    if (outcome === "unavailable") setError("This computer could not answer. Try again.");
    else if (outcome.status === "refused") setError(refusalMessage(outcome.reason));
    await reload();
  };

  const open = prompt?.transfer?.openInline;
  useEffect(() => {
    if (!open || !props.onReviewMove) return;
    const ask = (event: Event) => {
      if (event.defaultPrevented || !(event instanceof CustomEvent) || event.detail !== threadId)
        return;
      event.preventDefault();
      if (!prompt?.transfer?.inline) open();
    };
    window.addEventListener(INLINE_MOVE_EVENT, ask);
    return () => window.removeEventListener(INLINE_MOVE_EVENT, ask);
  }, [open, props.onReviewMove, prompt?.transfer?.inline, threadId]);

  const link = read?.link;
  const move = read?.move;
  const inline = prompt?.transfer?.inline ? (
    <Suspense fallback={null}>
      <InlineMoveCard mode={mode} computers={prompt.computers} transfer={prompt.transfer} />
    </Suspense>
  ) : null;
  if (!inline && !move && !link) return null;
  const reviewMove = () => {
    if (move?.destination && prompt)
      prompt.review({
        target: { memberId: move.destination },
        continuing: move.suggestContinuation === true,
      });
    else if (prompt?.transfer?.openInline) prompt.transfer.openInline();
    else props.onReviewMove?.();
  };
  return (
    <>
      {inline ??
        (move && (
          <OctantApprovalCard
            kind="proposal"
            label="Move a thread"
            summary={`Move this thread to ${move.name ?? "another computer"}${move.suggestContinuation ? " and continue" : ""}?`}
            detail={
              move.destination
                ? "Finish or stop this turn, then review the move here. Nothing moves until you confirm."
                : "Finish or stop this turn, then choose a computer here. You’ll review the move before anything leaves here."
            }
            context={
              <AskWell
                label={move.fromDevice ? "Requested on a paired device" : "Why the agent asks"}
                text={move.reason}
              />
            }
            error={error}
            actions={
              <>
                <AskAnswer
                  disabled={busy}
                  tone="way-out"
                  onClick={() =>
                    void answer({
                      kind: "dismiss-move",
                      thread: props.thread,
                      requestId: move.requestId,
                    })
                  }
                >
                  Keep here
                </AskAnswer>
                {props.onReviewMove && (
                  <AskAnswer disabled={busy} tone="proceed" onClick={reviewMove}>
                    Review move
                  </AskAnswer>
                )}
              </>
            }
          />
        ))}
      {link && (
        <OctantApprovalCard
          actions={
            <>
              <AskAnswer
                disabled={busy}
                onClick={() =>
                  void answer({
                    kind: "link-answer",
                    thread: props.thread,
                    requestId: link.requestId,
                    answer: "declined",
                  })
                }
                tone="way-out"
              >
                Decline
              </AskAnswer>
              <AskAnswer
                disabled={busy}
                onClick={() =>
                  void answer({
                    kind: "link-answer",
                    thread: props.thread,
                    requestId: link.requestId,
                    answer: "failed",
                  })
                }
                tone="way-out"
              >
                It did not link
              </AskAnswer>
              {link.joined.map((computer) => (
                <AskAnswer
                  disabled={busy}
                  key={computer.memberId}
                  onClick={() =>
                    void answer({
                      kind: "link-answer",
                      thread: props.thread,
                      requestId: link.requestId,
                      answer: "linked",
                      memberId: computer.memberId,
                    })
                  }
                  tone="proceed"
                >
                  {`Linked ${computer.name}`}
                </AskAnswer>
              ))}
            </>
          }
          context={<AskWell label="Why the agent asks" text={link.reason} />}
          detail={linkDetail(link)}
          error={error}
          kind="proposal"
          label="Link a computer"
          summary={`The agent asks you to link ${link.memberName ?? link.name}.`}
        />
      )}
    </>
  );
}

/**
 * Where the person links it, and what the agent suggested. A link is made
 * only by the person, in Settings, at the level they choose there.
 */
function linkDetail(link: PendingComputerLinkRequest): string {
  const where = link.address === undefined ? "" : ` The agent says it is at ${link.address}.`;
  const level = link.level === undefined ? "" : ` It suggests ${accessLevelName(link.level)}.`;
  const next =
    link.joined.length === 0
      ? link.memberName
        ? "Review and save this computer’s link in Settings › Computers & devices on the requesting computer."
        : "In Settings › Computers & devices, pair the computer and review its link. Then confirm which computer you linked."
      : "Say which computer you linked.";
  return `${next}${where}${level}`;
}

function refusalMessage(reason: string): string {
  switch (reason) {
    case "no-such-request":
      return "That request is no longer waiting.";
    case "not-joined":
      return "Check that the link is active and was approved after the request.";
    default:
      return "This computer refused the answer.";
  }
}
