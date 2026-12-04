import type { NavigatorAssistantClient } from "@octant/client-runtime";
import type { NavigatorProposal } from "@octant/contracts";
import { Fragment, useCallback, useEffect, useState } from "react";
import { ApprovalOutsideContentNote } from "../composer/ApprovalOutsideContentNote";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { samePollingData } from "../polling/samePollingData";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { OctantAlert } from "../ui/base/OctantAlert";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";

const ACTIVE_PROPOSAL_POLL_MS = 500;
const IDLE_PROPOSAL_POLL_MS = 5_000;

export type NavigatorProposalClient = Pick<
  NavigatorAssistantClient,
  "listProposals" | "decideProposal"
>;

/**
 * Something Navigator asked to do for the person, waiting on the host until
 * they answer: a message into one of their threads, a stop, threads to start,
 * or a change to a setting. The card shows each thread and the words, or the
 * value before and after, as the host resolved them; nothing happens until the
 * person confirms, and no answer here covers a later ask. The oldest waiting
 * ask is shown.
 */
export function NavigatorProposalPrompt(props: {
  readonly client: NavigatorProposalClient | undefined;
  readonly threadId: string | undefined;
  /** A running turn is polled often, because its call is waiting on the answer. */
  readonly turnActive: boolean;
  readonly className?: string;
}) {
  const { client, threadId, turnActive } = props;
  const [proposals, setProposals] = useState<ReadonlyArray<NavigatorProposal>>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const revision = useThreadActivityRevision("toolApprovals");

  useEffect(() => {
    setProposals([]);
  }, [client, threadId]);

  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (client === undefined || threadId === undefined) return;
      try {
        const listed = await client.listProposals(signal);
        if (signal.aborted) return;
        const next = listed.filter((proposal) => String(proposal.threadId) === threadId);
        setProposals((current) => (samePollingData(current, next) ? current : next));
      } catch {
        if (!signal.aborted) setProposals((current) => (current.length === 0 ? current : []));
      }
    },
    [client, threadId],
  );
  useVisibleRefresh(
    refresh,
    revision,
    turnActive
      ? ACTIVE_PROPOSAL_POLL_MS
      : revision === undefined
        ? IDLE_PROPOSAL_POLL_MS
        : THREAD_ACTIVITY_RECOVERY_MS,
  );

  const pending = proposals[0];
  if (client === undefined) return null;
  // With the card gone the failure still says why where the card was.
  if (pending === undefined) {
    return message === undefined ? null : (
      <OctantAlert
        {...(props.className === undefined ? {} : { className: props.className })}
        tone="danger"
      >
        {message}
      </OctantAlert>
    );
  }

  async function decide(decision: "confirm" | "decline") {
    if (pending === undefined || client === undefined || busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const outcome = await client.decideProposal({ proposalId: pending.proposalId, decision });
      // Every answer takes the ask off the host's list, whatever came of it;
      // one the host could not carry out still says so where the card was.
      setProposals((current) =>
        current.filter((proposal) => proposal.proposalId !== pending.proposalId),
      );
      if (outcome.kind === "navigator-proposal-not-applied") setMessage(outcome.message);
    } catch {
      setMessage("Your answer could not be sent. Navigator is still waiting; try again.");
    } finally {
      setBusy(false);
    }
  }

  const { action } = pending;
  const where =
    action.kind === "change-setting" || action.kind === "start-thread"
      ? undefined
      : action.projectTitle === undefined
        ? action.threadTitle
        : `${action.threadTitle} · ${action.projectTitle}`;
  return (
    <OctantApprovalCard
      actions={
        <>
          <AskAnswer disabled={busy} onClick={() => void decide("decline")} tone="way-out">
            Decline
          </AskAnswer>
          <AskAnswer disabled={busy} onClick={() => void decide("confirm")} tone="proceed">
            {confirmLabel(action)}
          </AskAnswer>
        </>
      }
      {...(props.className === undefined ? {} : { className: props.className })}
      context={
        <>
          {where === undefined ? null : <p className="oct-row-detail">{where}</p>}
          {action.kind === "message-thread" ? (
            <AskWell label="The message it would send" text={action.message} />
          ) : null}
          {action.kind === "start-thread"
            ? action.threads.map((thread, index) => (
                // Several threads are numbered so each first message reads with its own thread.
                <Fragment key={index}>
                  <p className="oct-row-detail">
                    {`${action.threads.length === 1 ? "" : `${String(index + 1)}. `}${thread.title} · ${thread.projectTitle}`}
                  </p>
                  <AskWell label="Its first message" text={thread.message} />
                </Fragment>
              ))
            : null}
          {action.kind === "change-setting" ? (
            <div aria-label="The change it would make" className="approval-row__well" role="group">
              <p>Now: {action.before}</p>
              <p>New: {action.after}</p>
            </div>
          ) : null}
        </>
      }
      detail={detail(action)}
      error={message}
      kind="proposal"
      label="Navigator asks"
      summary={summary(action)}
    >
      {pending.outsideContent === undefined ? null : (
        <ApprovalOutsideContentNote outsideContent={pending.outsideContent} />
      )}
    </OctantApprovalCard>
  );
}

function summary(action: NavigatorProposal["action"]): string {
  switch (action.kind) {
    case "message-thread":
      return "Send this message to a thread?";
    case "stop-thread":
      return "Stop this thread?";
    case "start-thread":
      return action.threads.length === 1
        ? "Start a thread in this Project?"
        : `Start these ${String(action.threads.length)} threads?`;
    case "change-setting":
      return `Change the setting ${action.setting}?`;
  }
}

function detail(action: NavigatorProposal["action"]): string {
  switch (action.kind) {
    case "message-thread":
      return "It is sent as your own message and starts a turn there, at that thread's own level.";
    case "stop-thread":
      return "Its running turn stops, with the agents it started.";
    case "start-thread":
      return action.threads.length === 1
        ? "It starts with the model and access level a new thread in this Project gets, and this is its first message."
        : "Each starts with the model and access level a new thread in its Project gets, and the message under it is its first.";
    case "change-setting":
      return "It changes for the whole app. You can change it back in Settings.";
  }
}

function confirmLabel(action: NavigatorProposal["action"]): string {
  switch (action.kind) {
    case "message-thread":
      return "Send";
    case "stop-thread":
      return "Stop thread";
    case "start-thread":
      return action.threads.length === 1
        ? "Start thread"
        : `Start ${String(action.threads.length)} threads`;
    case "change-setting":
      return "Change setting";
  }
}
