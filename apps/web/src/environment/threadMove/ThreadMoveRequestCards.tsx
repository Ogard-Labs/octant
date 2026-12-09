import type { MovedThreadReference, WorkAccess } from "@octant/contracts";
import {
  createThreadMoveRequestClient,
  type ThreadMoveRequestClient,
} from "@octant/client-runtime/thread-move-request-client";
import type {
  PendingComputerLinkRequest,
  PendingThreadMoveRequest,
  ThreadMoveRequestCommand,
  ThreadMoveRequestsRead,
} from "@octant/contracts/thread-move-requests";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { scheduleVisibleInterval } from "../../polling/documentVisibility";
import { AskAnswer, AskWell, OctantApprovalCard } from "../../ui/base/OctantApprovalCard";

const LEVEL: Readonly<Record<WorkAccess, string>> = {
  plan: "Plan",
  "ask-first": "Ask first",
  "auto-accept-edits": "Accept edits",
  auto: "Auto",
  "full-access": "Full access",
};

/**
 * A thread's cards about the person's computers above its composer: the
 * move its agent asks for, which moves nothing until the person accepts it
 * here, a thread that moved in limited to the computer that sent it, which
 * the person may make their own, and the agent's request to link a computer,
 * which links nothing: the person links it in Settings and says which it was. Both read and answer through the thread's own host, so a phone
 * shows the same cards.
 */
export function ThreadMoveRequestCards(props: {
  readonly serverUrl: string;
  readonly windowCapability?: string;
  readonly thread: MovedThreadReference;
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

  const request = read?.requests[0];
  const limited = read?.limited;
  const continuation = read?.continuation;
  const link = read?.link;
  if (
    request === undefined &&
    limited === undefined &&
    continuation === undefined &&
    link === undefined
  ) {
    return null;
  }
  const canAccept =
    request?.memberId !== undefined && (mode === "chat" || request.projectId !== undefined);
  return (
    <>
      {request === undefined ? null : (
        <OctantApprovalCard
          actions={
            <>
              <AskAnswer
                disabled={busy}
                onClick={() =>
                  void answer({
                    kind: "decline",
                    thread: props.thread,
                    requestId: request.requestId,
                  })
                }
                tone="way-out"
              >
                Keep here
              </AskAnswer>
              {canAccept ? (
                <AskAnswer
                  disabled={busy}
                  onClick={() =>
                    void answer({
                      kind: "accept",
                      thread: props.thread,
                      requestId: request.requestId,
                    })
                  }
                  tone="proceed"
                >
                  Move
                </AskAnswer>
              ) : null}
            </>
          }
          context={
            request.continuation === undefined ? undefined : (
              <AskWell label="What the agent continues with there" text={request.continuation} />
            )
          }
          detail={
            canAccept
              ? "It moves when this turn ends. A message you write here keeps it here."
              : "Choose where it goes with Move in Environment."
          }
          error={error}
          kind="proposal"
          label="Move this thread"
          summary={
            request.memberName === undefined
              ? "The agent asks to move this thread to another computer."
              : `Move this thread to ${destinationOf(request)}?`
          }
          {...(canAccept || request.memberName === undefined
            ? {}
            : { where: "The agent named no Project there." })}
        />
      )}
      {limited === undefined ? null : (
        <OctantApprovalCard
          actions={
            <AskAnswer
              disabled={busy}
              onClick={() => void answer({ kind: "adopt", thread: props.thread })}
              tone="proceed"
            >
              Make it mine
            </AskAnswer>
          }
          detail={`Only ${limited.memberName}'s agents act on it, at ${LEVEL[limited.level]} at most, until you make it your own.`}
          error={request === undefined ? error : undefined}
          kind="permission"
          label="Thread limited to another computer"
          summary={`This thread moved here from ${limited.memberName}.`}
        />
      )}
      {continuation === undefined ? null : (
        <OctantApprovalCard
          {...(continuation.status === "refused"
            ? {
                actions: (
                  <AskAnswer
                    disabled={busy}
                    onClick={() =>
                      void answer({ kind: "dismiss-continuation", thread: props.thread })
                    }
                    tone="way-out"
                  >
                    Dismiss
                  </AskAnswer>
                ),
              }
            : {})}
          context={
            continuation.text === undefined ? undefined : (
              <AskWell label="What the agent wrote is left to do" text={continuation.text} />
            )
          }
          detail={
            continuation.status === "waiting"
              ? "It starts when this thread's turn ends."
              : "Send it on in a message if the work should go on here."
          }
          error={request === undefined && limited === undefined ? error : undefined}
          kind="proposal"
          label="Next step from another computer"
          summary={
            continuation.status === "waiting"
              ? `The agent's next step from ${continuation.memberName} waits for this thread.`
              : `This computer did not start the agent's next step from ${continuation.memberName}.`
          }
        />
      )}
      {link === undefined ? null : (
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
              {link.joined.slice(0, 3).map((computer) => (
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
          error={
            request === undefined && limited === undefined && continuation === undefined
              ? error
              : undefined
          }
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
  const level = link.level === undefined ? "" : ` It suggests ${LEVEL[link.level]}.`;
  const next =
    link.joined.length === 0
      ? "Link it with a hub join code in Settings › Remote access, then come back to say which computer it was."
      : "Say which computer you linked.";
  return `${next}${where}${level}`;
}

/** The computer, and the Project there by its name or else its id. */
function destinationOf(request: PendingThreadMoveRequest): string {
  const project = request.projectName ?? request.projectId;
  const member = request.memberName ?? "another computer";
  return project === undefined ? member : `${project} on ${member}`;
}

function refusalMessage(reason: string): string {
  switch (reason) {
    case "no-such-request":
      return "That request is no longer waiting.";
    case "not-joined":
      return "That computer was linked before the agent asked. Choose the one you just linked.";
    case "no-suggestion":
      return "The agent named no computer and Project. Choose them with Move in Environment.";
    case "unlock-required":
      return "That computer asks for its owner's unlock. Use Move in Environment.";
    case "busy":
      return "The thread is busy with another move.";
    case "delegated":
      return "This thread works for another computer, so it stays here.";
    default:
      return "That computer refused the move.";
  }
}
